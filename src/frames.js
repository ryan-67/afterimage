import { looksFailed, summarizeArgs } from "./parse.js";

const QUESTION_HINT =
  /\?|which (?:file|test|command|path)|what (?:file|is|should)|where (?:is|are)|should i|can you (?:tell|confirm|share)|do you want|could you|please (?:confirm|provide|tell)|let me know/i;

export function eventsToFrames(events) {
  const frames = [];
  let pendingCall = null;

  const push = (frame) => {
    frames.push({
      index: frames.length + 1,
      marks: [],
      notes: [],
      ...frame,
    });
  };

  const flushCall = (result) => {
    if (!pendingCall) return;
    const output = result ? result.output : "";
    const ok = result ? result.ok : !looksFailed(output);
    push({
      kind: "tool",
      role: "assistant",
      tool: pendingCall.tool,
      args: pendingCall.args || {},
      command: commandOf(pendingCall),
      title: pendingCall.tool,
      body: pendingCall.text || summarizeArgs(pendingCall.tool, pendingCall.args),
      output,
      ok: result ? ok : null,
      signature: signatureOf(pendingCall.tool, pendingCall.args),
    });
    pendingCall = null;
  };

  for (const event of events) {
    if (event.type === "tool_call") {
      flushCall(null);
      pendingCall = event;
      continue;
    }
    if (event.type === "tool_result") {
      if (pendingCall) {
        flushCall(event);
      } else {
        push({
          kind: "tool",
          role: "assistant",
          tool: event.tool || "tool",
          args: {},
          command: event.tool || "tool",
          title: event.tool || "result",
          body: "",
          output: event.output || "",
          ok: event.ok,
          signature: signatureOf(event.tool || "tool", { output: event.output }),
        });
      }
      continue;
    }

    flushCall(null);

    if (event.type === "thought") {
      push({
        kind: "thought",
        role: "assistant",
        title: "Thought",
        body: event.text,
      });
      continue;
    }

    const role = event.role || "assistant";
    const text = event.text || "";
    if (role === "user") {
      push({ kind: "prompt", role, title: "Prompt", body: text });
      continue;
    }
    if (role === "system") {
      push({ kind: "system", role, title: "System", body: text });
      continue;
    }

    const kind = classifyAssistant(text);
    push({
      kind,
      role: "assistant",
      title: titleFor(kind),
      body: text,
    });
  }

  flushCall(null);
  return frames;
}

function classifyAssistant(text) {
  const value = String(text || "").trim();
  if (!value) return "reply";
  if (QUESTION_HINT.test(value) && value.length < 600) return "question";
  if (
    /^(?:i(?:'ll| will| am going to)|let me|next[, ]|first[, ]|i need to|i should|going to)\b/i.test(
      value,
    ) ||
    value.length < 180
  ) {
    return "decision";
  }
  return "reply";
}

function titleFor(kind) {
  if (kind === "question") return "Question";
  if (kind === "decision") return "Decision";
  return "Reply";
}

function commandOf(call) {
  const args = call.args || {};
  return (
    args.command ||
    args.cmd ||
    args.path ||
    args.file ||
    args.file_path ||
    call.text ||
    call.tool
  );
}

export function signatureOf(tool, args) {
  const name = String(tool || "tool").toLowerCase();
  const payload = stableArgs(args);
  return `${name}:${payload}`;
}

function stableArgs(args) {
  if (!args || typeof args !== "object") return String(args || "");
  if (typeof args.command === "string") return normalizeCommand(args.command);
  if (typeof args.cmd === "string") return normalizeCommand(args.cmd);
  const keys = Object.keys(args).sort();
  const slim = {};
  for (const key of keys) {
    const value = args[key];
    slim[key] = typeof value === "string" ? value.trim() : value;
  }
  try {
    return JSON.stringify(slim);
  } catch {
    return String(args);
  }
}

export function normalizeCommand(command) {
  return String(command || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/['"]/g, "");
}
