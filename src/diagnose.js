import { redactValue } from "./redact.js";

const SUGGESTIONS = {
  "repeat-fail":
    "Add this instruction: \"If a command fails twice with the same error, stop rerunning it. Read the error, change one thing, then try again.\"",
  loop:
    "Add this instruction: \"If the same tool sequence repeats and the outputs do not change, abandon that loop and inspect a file you have not opened yet.\"",
  askable:
    "Add this instruction: \"Before asking the user a factual question, check the last error, the files already listed, and any path named in the prompt.\"",
  "dead-end":
    "Add this instruction: \"When a command fails, quote the failing path in your next step. Do not edit an unrelated file to look busy.\"",
  retry:
    "Add this instruction: \"Never retry a failed command until you can name what will be different on the next attempt.\"",
};

export function diagnose(analysis, { source = "transcript" } = {}) {
  const { stats, findings, frames } = analysis;
  const ranked = rankFindings(findings);
  const primary = ranked[0] || null;
  const wastePct = Math.round((stats.wasteRatio || 0) * 100);

  let summary;
  if (!stats.frames) {
    summary = "The transcript developed into an empty strip. There were no readable frames.";
  } else if (!primary) {
    summary = `The run stayed mostly clean across ${stats.frames} frames. ${stats.tools} tool calls, ${stats.failures} failures, and no burned-in loops.`;
  } else {
    const bits = [];
    if (stats.repeatedFailures) {
      bits.push(
        `${stats.repeatedFailures} repeated failed command${stats.repeatedFailures === 1 ? "" : "s"}`,
      );
    }
    if (stats.loops) bits.push(`${stats.loops} loop${stats.loops === 1 ? "" : "s"}`);
    if (stats.askable) {
      bits.push(
        `${stats.askable} question${stats.askable === 1 ? "" : "s"} the agent could have checked`,
      );
    }
    if (stats.deadEnds) bits.push(`${stats.deadEnds} dead end${stats.deadEnds === 1 ? "" : "s"}`);
    summary = `Developed ${stats.frames} frames from ${source}. ${wastePct}% of the strip is waste: ${bits.join(", ") || "scattered retries"}. The deepest burn is ${primary.title.toLowerCase()}.`;
  }

  const suggestion = primary
    ? SUGGESTIONS[primary.kind] || SUGGESTIONS.loop
    : "Keep the current instructions. If you change one line, add: \"After each tool result, state what new fact you learned before choosing the next call.\"";

  return {
    summary,
    suggestion,
    primary: primary ? primary.kind : "clean",
    wastePct,
    findings: ranked,
    closing: closingLine(frames, stats),
    refined: false,
    model: null,
  };
}

export async function refineDiagnosis(diagnosis, analysis, options = {}) {
  if (options.llm !== true) return diagnosis;

  const key =
    options.apiKey ||
    process.env.AFTERIMAGE_API_KEY ||
    process.env.OPENAI_API_KEY ||
    "";
  if (!key) {
    return {
      ...diagnosis,
      refineError: "LLM diagnosis requires AFTERIMAGE_API_KEY or OPENAI_API_KEY",
    };
  }

  const baseUrl = (
    options.baseUrl ||
    process.env.AFTERIMAGE_BASE_URL ||
    "https://api.openai.com/v1"
  ).replace(/\/$/, "");
  const model = options.model || process.env.AFTERIMAGE_MODEL || "gpt-4o-mini";

  const payload = {
    model,
    temperature: 0.2,
    messages: [
      {
        role: "system",
        content:
          "You refine a short diagnosis of a coding-agent run. Reply with JSON only: {\"summary\":\"...\",\"suggestion\":\"...\"}. Keep the summary under 80 words. Give exactly one concrete instruction or skill change. Do not invent frames that are not in the findings.",
      },
      {
        role: "user",
        content: JSON.stringify(
          redactValue({
            deterministic: {
              summary: diagnosis.summary,
              suggestion: diagnosis.suggestion,
            },
            stats: analysis.stats,
            findings: diagnosis.findings.slice(0, 8),
            markedFrames: analysis.frames
              .filter((frame) => frame.marks.length)
              .slice(0, 12)
              .map((frame) => ({
                index: frame.index,
                kind: frame.kind,
                title: frame.title,
                command: frame.command,
                marks: frame.marks,
                body: clip(frame.body, 180),
                output: clip(frame.output, 180),
              })),
          }),
        ),
      },
    ],
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 12000);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ...diagnosis, refineError: `model HTTP ${response.status}` };
    }
    const data = await response.json();
    const text = data?.choices?.[0]?.message?.content || "";
    const parsed = parseModelJson(text);
    if (!parsed?.summary || !parsed?.suggestion) {
      return { ...diagnosis, refineError: "model returned an unreadable diagnosis" };
    }
    return {
      ...diagnosis,
      summary: String(parsed.summary).trim(),
      suggestion: String(parsed.suggestion).trim(),
      refined: true,
      model,
    };
  } catch (err) {
    return {
      ...diagnosis,
      refineError: err && err.name === "AbortError" ? "model timed out" : "model request failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

function rankFindings(findings) {
  const weight = { high: 3, medium: 2, low: 1 };
  const kindWeight = {
    "repeat-fail": 5,
    loop: 4,
    askable: 4,
    "dead-end": 3,
    retry: 1,
  };
  const collapsed = [];
  const seen = new Set();
  for (const finding of findings) {
    const key = `${finding.kind}:${(finding.frames || []).join(",")}:${finding.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    collapsed.push(finding);
  }
  return collapsed.sort((a, b) => {
    const score = (item) => (weight[item.severity] || 0) * 10 + (kindWeight[item.kind] || 0);
    return score(b) - score(a);
  });
}

function closingLine(frames, stats) {
  const last = [...frames]
    .reverse()
    .find((frame) => frame.kind === "reply" || frame.kind === "decision" || frame.kind === "tool");
  if (!last) return "No closing frame.";
  if (last.kind === "tool" && last.ok === true) {
    return `The strip ends on a successful ${last.tool} call.`;
  }
  if (stats.failures && last.kind === "tool" && last.ok === false) {
    return "The strip ends on a failed tool call.";
  }
  return "The strip ends on the agent's last reply.";
}

function parseModelJson(text) {
  const trimmed = String(text || "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

function clip(text, max) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max - 3)}...` : value;
}
