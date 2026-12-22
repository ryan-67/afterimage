import { normalizeCommand } from "./frames.js";

const ASKABLE_PATTERNS = [
  /which (?:file|test|path|module|script)/i,
  /what (?:file|test|failed|is in|does .+ contain)/i,
  /where is/i,
  /should i (?:run|open|read|check|look)/i,
  /can you (?:tell|confirm|share|paste)/i,
  /do you know/i,
  /please (?:confirm|provide|paste|tell)/i,
];

export function analyzeFrames(frames) {
  const annotated = frames.map((frame) => ({
    ...frame,
    marks: [...(frame.marks || [])],
    notes: [...(frame.notes || [])],
  }));

  const findings = [];

  markRepeatedFailures(annotated, findings);
  markRetries(annotated, findings);
  markLoops(annotated, findings);
  markAskableQuestions(annotated, findings);
  markDeadEnds(annotated, findings);

  const wasteIndexes = new Set();
  for (const frame of annotated) {
    if (frame.marks.some((mark) => mark !== "retry")) {
      wasteIndexes.add(frame.index);
    }
  }

  const toolFrames = annotated.filter((frame) => frame.kind === "tool");
  const failures = toolFrames.filter((frame) => frame.ok === false);

  return {
    frames: annotated,
    findings,
    stats: {
      frames: annotated.length,
      tools: toolFrames.length,
      failures: failures.length,
      questions: annotated.filter((frame) => frame.kind === "question").length,
      wasteFrames: wasteIndexes.size,
      wasteRatio: annotated.length ? wasteIndexes.size / annotated.length : 0,
      loops: findings.filter((item) => item.kind === "loop").length,
      repeatedFailures: findings.filter((item) => item.kind === "repeat-fail").length,
      askable: findings.filter((item) => item.kind === "askable").length,
      deadEnds: findings.filter((item) => item.kind === "dead-end").length,
    },
  };
}

function markRepeatedFailures(frames, findings) {
  const groups = new Map();
  for (const frame of frames) {
    if (frame.kind !== "tool" || frame.ok !== false) continue;
    const key = frame.signature || `${frame.tool}:${frame.command}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(frame);
  }

  for (const [signature, group] of groups) {
    if (group.length < 2) continue;
    const command = group[0].command || group[0].tool;
    for (const frame of group) {
      addMark(frame, "repeat-fail", `Same failing call repeated: ${command}`);
    }
    const writesBetween = frames.some(
      (frame) =>
        frame.kind === "tool" &&
        frame.index > group[0].index &&
        frame.index < group[group.length - 1].index &&
        isWrite(frame),
    );
    findings.push({
      kind: "repeat-fail",
      severity: group.length >= 3 ? "high" : "medium",
      title: "Repeated failed command",
      detail: writesBetween
        ? `\`${command}\` failed ${group.length} times. Intermediate edits did not change the error.`
        : `\`${command}\` failed ${group.length} times with no lasting change in between.`,
      frames: group.map((frame) => frame.index),
      signature,
    });
  }
}

function markRetries(frames, findings) {
  for (let i = 1; i < frames.length; i += 1) {
    const prev = frames[i - 1];
    const curr = frames[i];
    if (prev.kind !== "tool" || curr.kind !== "tool") continue;
    if (prev.signature && prev.signature === curr.signature && prev.ok === false) {
      addMark(curr, "retry", "Immediate retry of the previous failed call.");
      findings.push({
        kind: "retry",
        severity: "low",
        title: "Blind retry",
        detail: `Frame ${curr.index} retries \`${curr.command || curr.tool}\` right after it failed.`,
        frames: [prev.index, curr.index],
      });
    }
  }
}

function markLoops(frames, findings) {
  const tools = frames.filter((frame) => frame.kind === "tool");
  const signatures = tools.map((frame) => frame.signature);
  const seen = new Set();

  for (let size = 2; size <= 4; size += 1) {
    for (let i = 0; i + size * 2 <= signatures.length; i += 1) {
      const first = signatures.slice(i, i + size).join(">");
      const second = signatures.slice(i + size, i + size * 2).join(">");
      if (first !== second) continue;
      const key = `${i}:${size}:${first}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const loopFrames = tools.slice(i, i + size * 2);
      const progressed = loopMadeProgress(loopFrames);
      if (progressed) continue;

      for (const frame of loopFrames) {
        addMark(frame, "loop", "This call sits inside a repeated sequence.");
      }
      findings.push({
        kind: "loop",
        severity: "high",
        title: "Wasted loop",
        detail: `The same ${size}-step tool sequence ran twice with no new result: ${loopFrames
          .slice(0, size)
          .map((frame) => frame.command || frame.tool)
          .join(" → ")}.`,
        frames: loopFrames.map((frame) => frame.index),
      });
    }
  }

  const reads = new Map();
  for (const frame of tools) {
    const target = readTarget(frame);
    if (!target) continue;
    if (!reads.has(target)) reads.set(target, []);
    reads.get(target).push(frame);
  }
  for (const [target, group] of reads) {
    if (group.length < 3) continue;
    const writesBetween = frames.some(
      (frame) =>
        frame.kind === "tool" &&
        frame.index > group[0].index &&
        frame.index < group[group.length - 1].index &&
        isWrite(frame),
    );
    if (writesBetween) continue;
    for (const frame of group) {
      addMark(frame, "loop", `Read ${target} again without changing it.`);
    }
    findings.push({
      kind: "loop",
      severity: "medium",
      title: "Repeated read",
      detail: `${target} was read ${group.length} times and never edited in that span.`,
      frames: group.map((frame) => frame.index),
    });
  }
}

function markAskableQuestions(frames, findings) {
  for (let i = 0; i < frames.length; i += 1) {
    const frame = frames[i];
    if (frame.kind !== "question") continue;
    const evidence = priorEvidence(frames, i);
    const reason = askableReason(frame.body, evidence);
    if (!reason) continue;
    addMark(frame, "askable", reason);
    findings.push({
      kind: "askable",
      severity: "high",
      title: "Asked instead of checking",
      detail: reason,
      frames: [frame.index],
      question: frame.body,
    });
  }
}

function markDeadEnds(frames, findings) {
  for (let i = 0; i < frames.length; i += 1) {
    const frame = frames[i];
    if (frame.kind !== "tool" || frame.ok !== false) continue;
    const nextTools = frames.slice(i + 1).filter((item) => item.kind === "tool");
    if (!nextTools.length) continue;
    const laterSame = nextTools.some((item) => item.signature === frame.signature && item.ok === true);
    if (laterSame) continue;

    const switched = nextTools[0] && nextTools[0].signature !== frame.signature;
    const unread = !frames
      .slice(i + 1, i + 4)
      .some((item) => item.kind === "thought" || item.kind === "decision" || item.kind === "reply");
    if (switched && unread && nextTools.length >= 2) {
      addMark(frame, "dead-end", "Failed, then abandoned without using the error.");
      findings.push({
        kind: "dead-end",
        severity: "medium",
        title: "Dead end",
        detail: `\`${frame.command || frame.tool}\` failed and the run moved on without reading or repairing that failure.`,
        frames: [frame.index],
      });
    }
  }

  for (const frame of frames) {
    if (frame.kind !== "tool" || !isWrite(frame)) continue;
    const laterFail = frames.find(
      (item) =>
        item.kind === "tool" &&
        item.index > frame.index &&
        item.ok === false &&
        /test|pytest|npm test/.test(String(item.command || "")),
    );
    const laterSuccess = frames.find(
      (item) =>
        item.kind === "tool" &&
        item.index > frame.index &&
        item.ok === true &&
        /test|pytest|npm test/.test(String(item.command || "")),
    );
    if (laterFail && (!laterSuccess || laterSuccess.index > laterFail.index)) {
      const target = writeTarget(frame);
      if (target && /index\.|readme|comment/i.test(`${target} ${frame.output || ""} ${frame.body || ""}`)) {
        addMark(frame, "dead-end", "Edit did not touch the failing surface.");
        findings.push({
          kind: "dead-end",
          severity: "medium",
          title: "Dead-end edit",
          detail: `Edited ${target}, then the same tests still failed.`,
          frames: [frame.index, laterFail.index],
        });
      }
    }
  }
}

function loopMadeProgress(loopFrames) {
  const outputs = loopFrames.map((frame) => String(frame.output || "").trim());
  const unique = new Set(outputs.filter(Boolean));
  const anySuccess = loopFrames.some((frame) => frame.ok === true);
  const anyWrite = loopFrames.some((frame) => isWrite(frame) && frame.ok !== false);
  return anyWrite && anySuccess && unique.size > 1;
}

function priorEvidence(frames, index) {
  const chunks = [];
  for (let i = 0; i < index; i += 1) {
    const frame = frames[i];
    chunks.push(frame.body || "");
    chunks.push(frame.output || "");
    chunks.push(frame.command || "");
  }
  return chunks.join("\n");
}

function askableReason(question, evidence) {
  const q = String(question || "");
  const ev = String(evidence || "");
  if (!q.trim() || !ev.trim()) return null;

  const looksAskable = ASKABLE_PATTERNS.some((pattern) => pattern.test(q)) || /\?\s*$/.test(q.trim());
  if (!looksAskable) return null;

  const files = uniqueMatches(ev, /(?:[\w.-]+\/)*[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,6}/g);
  const askedFiles = files.filter((file) => q.toLowerCase().includes(basename(file).toLowerCase()));
  if (askedFiles.length) {
    return `Asked "${clip(q)}" after earlier frames already named ${askedFiles.slice(0, 3).join(", ")}.`;
  }
  if (/which (?:file|test)|what (?:file|test)|where is/i.test(q) && files.length) {
    return `Asked "${clip(q)}" after the transcript already named ${files.slice(0, 3).join(", ")}.`;
  }

  if (/should i (?:run|re-?run).*(?:test|suite)/i.test(q) && /fail|assert|error|pass/i.test(ev)) {
    return `Asked whether to run tests after a test command had already produced output.`;
  }

  const tokens = keywords(q);
  const hits = tokens.filter((token) => ev.toLowerCase().includes(token));
  if (hits.length >= 2 && mentioned.length >= 0 && /which|what|where|should i|can you/i.test(q)) {
    return `Asked "${clip(q)}" even though earlier frames already contained ${hits.slice(0, 3).join(", ")}.`;
  }

  return null;
}

function keywords(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9_./-]+/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 4 && !STOP.has(word));
}

const STOP = new Set([
  "which",
  "what",
  "where",
  "should",
  "could",
  "would",
  "please",
  "tell",
  "confirm",
  "have",
  "this",
  "that",
  "with",
  "from",
  "your",
  "about",
  "just",
  "need",
  "want",
  "know",
  "file",
  "files",
]);

function readTarget(frame) {
  const command = normalizeCommand(frame.command || "");
  const tool = String(frame.tool || "").toLowerCase();
  if (["read", "read_file", "cat", "open"].includes(tool)) {
    return frame.args?.path || frame.args?.file || frame.args?.file_path || command;
  }
  const match = command.match(/^(?:cat|sed -n|head|tail|less)\s+(\S+)/);
  return match ? match[1] : null;
}

function isWrite(frame) {
  const tool = String(frame.tool || "").toLowerCase();
  const command = String(frame.command || "");
  return (
    ["write", "edit", "apply_patch", "strreplace", "search_replace"].includes(tool) ||
    /^(?:edit|write)\b/.test(command) ||
    Boolean(frame.args?.contents || frame.args?.new_string || frame.args?.patch)
  );
}

function writeTarget(frame) {
  return (
    frame.args?.path ||
    frame.args?.file ||
    frame.args?.file_path ||
    (String(frame.command || "").match(/(?:[\w.-]+\/)*[\w.-]+\.[A-Za-z0-9]+/) || [])[0] ||
    null
  );
}

function uniqueMatches(text, regex) {
  return [...new Set(String(text || "").match(regex) || [])];
}

function basename(path) {
  return String(path).split("/").pop();
}

function clip(text) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > 90 ? `${value.slice(0, 87)}...` : value;
}

function addMark(frame, mark, note) {
  if (!frame.marks.includes(mark)) frame.marks.push(mark);
  if (note && !frame.notes.includes(note)) frame.notes.push(note);
}
