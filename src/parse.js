/**
 * Turn JSONL, a JSON chat dump, or plain text into a flat event list.
 * Events are intentionally small: message, thought, tool_call, tool_result.
 */

const ROLE_LINE =
  /^(user|human|assistant|agent|ai|model|system|tool|result|observation)\s*[:\-–]\s*(.*)$/i;
const TOOL_LINE =
  /^(?:\[(?:tool|call)\]|tool(?:_call)?|call)\s*[:\-]?\s*([A-Za-z0-9_.:-]+)\s*(.*)$/i;
const RESULT_LINE =
  /^(?:\[(?:result|output|observation)\]|result|output|observation)\s*[:\-]?\s*(.*)$/i;
const SHELL_LINE = /^\$\s+(.+)$/;
const EXIT_LINE = /^(?:exit(?:\s+code)?|status)\s*[:=]?\s*(-?\d+)\s*$/i;

export function parseTranscript(text, { filename = "" } = {}) {
  const raw = String(text ?? "");
  if (!raw.trim()) {
    throw new Error("Transcript is empty.");
  }

  const jsonEvents = tryParseJson(raw);
  if (jsonEvents) {
    return { format: jsonEvents.format, events: jsonEvents.events, filename };
  }

  return { format: "text", events: parsePlainText(raw), filename };
}

function tryParseJson(raw) {
  const trimmed = raw.trim();
  const lines = trimmed.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);

  if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && lines.length === 1) {
    try {
      const data = JSON.parse(trimmed);
      const records = unwrapJson(data);
      if (records.length) {
        return { format: "json", events: records.flatMap(normalizeRecord) };
      }
    } catch {
      // Fall through to JSONL / text.
    }
  }

  if (lines.length > 1) {
    const parsed = [];
    let jsonCount = 0;
    for (const line of lines) {
      try {
        parsed.push(JSON.parse(line));
        jsonCount += 1;
      } catch {
        parsed.push(null);
      }
    }
    if (jsonCount >= Math.max(1, Math.ceil(lines.length * 0.6))) {
      const records = parsed.filter((item) => item !== null);
      return { format: "jsonl", events: records.flatMap(normalizeRecord) };
    }
  }

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const data = JSON.parse(trimmed);
      const records = unwrapJson(data);
      if (records.length) {
        return { format: "json", events: records.flatMap(normalizeRecord) };
      }
    } catch {
      // Fall through to plain text.
    }
  }

  return null;
}

function unwrapJson(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  for (const key of ["messages", "events", "steps", "transcript", "turns", "items"]) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [data];
}

export function normalizeRecord(record) {
  if (record == null) return [];
  if (typeof record === "string") {
    return [{ type: "message", role: "assistant", text: record }];
  }
  if (typeof record !== "object") return [];

  const ts = record.ts || record.timestamp || record.time || record.created_at || null;
  const events = [];

  if (Array.isArray(record.tool_calls) && record.tool_calls.length) {
    const text = contentToText(record.content);
    if (text) {
      events.push({
        type: "message",
        role: normalizeRole(record.role || "assistant"),
        text,
        ts,
      });
    }
    for (const call of record.tool_calls) {
      events.push(normalizeToolCall(call, ts));
    }
    return events;
  }

  if (Array.isArray(record.content)) {
    const role = normalizeRole(record.role || record.type || "assistant");
    for (const part of record.content) {
      events.push(...normalizeContentPart(part, role, ts));
    }
    if (events.length) return events;
  }

  const type = String(record.type || record.kind || record.event || "").toLowerCase();

  if (
    type === "tool_call" ||
    type === "tool_use" ||
    type === "function_call" ||
    type === "call"
  ) {
    return [normalizeToolCall(record, ts)];
  }

  if (
    type === "tool_result" ||
    type === "tool_output" ||
    type === "function_result" ||
    type === "observation" ||
    type === "result"
  ) {
    return [normalizeToolResult(record, ts)];
  }

  if (type === "thought" || type === "thinking" || type === "reasoning") {
    const text = contentToText(record.text || record.content || record.thinking);
    return text ? [{ type: "thought", text, ts }] : [];
  }

  const role = normalizeRole(record.role || type || "assistant");
  if (role === "tool") {
    return [normalizeToolResult(record, ts)];
  }

  const text = contentToText(
    record.content ?? record.text ?? record.message ?? record.body ?? "",
  );
  if (!text && record.name && (record.arguments || record.input || record.args)) {
    return [normalizeToolCall(record, ts)];
  }
  if (!text) return [];
  return [{ type: "message", role, text, ts }];
}

function normalizeContentPart(part, role, ts) {
  if (typeof part === "string") {
    return part.trim() ? [{ type: "message", role, text: part, ts }] : [];
  }
  if (!part || typeof part !== "object") return [];
  const type = String(part.type || "").toLowerCase();
  if (type === "tool_use" || type === "tool_call" || type === "function_call") {
    return [normalizeToolCall(part, ts)];
  }
  if (type === "tool_result" || type === "function_result") {
    return [normalizeToolResult(part, ts)];
  }
  if (type === "thinking" || type === "reasoning") {
    const text = contentToText(part.thinking || part.text || part.content);
    return text ? [{ type: "thought", text, ts }] : [];
  }
  const text = contentToText(part.text || part.content || "");
  return text ? [{ type: "message", role, text, ts }] : [];
}

function normalizeToolCall(record, ts) {
  const fn = record.function && typeof record.function === "object" ? record.function : record;
  const tool = String(fn.name || record.name || record.tool || record.tool_name || "tool");
  const args = parseMaybeJson(fn.arguments ?? record.arguments ?? record.input ?? record.args ?? record.params ?? {});
  return {
    type: "tool_call",
    id: record.id || record.tool_call_id || record.call_id || null,
    tool,
    args,
    text: summarizeArgs(tool, args),
    ts,
  };
}

function normalizeToolResult(record, ts) {
  const output = contentToText(
    record.output ?? record.result ?? record.content ?? record.text ?? record.message ?? "",
  );
  const ok = inferOk(record, output);
  return {
    type: "tool_result",
    id: record.id || record.tool_call_id || record.call_id || null,
    tool: record.name || record.tool || record.tool_name || null,
    output,
    ok,
    ts,
  };
}

function inferOk(record, output) {
  if (typeof record.ok === "boolean") return record.ok;
  if (typeof record.success === "boolean") return record.success;
  if (record.is_error === true || record.error === true) return false;
  if (typeof record.exit_code === "number") return record.exit_code === 0;
  if (typeof record.exitCode === "number") return record.exitCode === 0;
  if (typeof record.status === "string") {
    const status = record.status.toLowerCase();
    if (["ok", "success", "passed", "pass"].includes(status)) return true;
    if (["fail", "failed", "error", "failure"].includes(status)) return false;
  }
  return !looksFailed(output);
}

export function looksFailed(text) {
  const value = String(text || "");
  if (!value.trim()) return false;
  return /(?:^|\b)(?:error|failed|failure|exception|traceback|enoent|eacces|command not found|assertionerror|exit(?:ed)?(?: with)?(?: code)?\s*[1-9]|npm err|fatal:|cannot find|no such file)/i.test(
    value,
  );
}

function parsePlainText(raw) {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const events = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    const text = current.lines.join("\n").trim();
    if (current.kind === "tool_call") {
      events.push({
        type: "tool_call",
        tool: current.tool,
        args: current.args,
        text: summarizeArgs(current.tool, current.args),
      });
    } else if (current.kind === "tool_result") {
      const ok = current.ok ?? !looksFailed(text);
      events.push({
        type: "tool_result",
        tool: current.tool || null,
        output: text,
        ok,
      });
    } else if (text) {
      events.push({
        type: current.kind === "thought" ? "thought" : "message",
        role: current.role || "assistant",
        text,
      });
    }
    current = null;
  };

  for (const line of lines) {
    const trimmed = line.trim();

    const roleMatch = trimmed.match(ROLE_LINE);
    if (roleMatch) {
      flush();
      const label = roleMatch[1].toLowerCase();
      const rest = roleMatch[2] || "";
      if (label === "tool") {
        const toolBits = rest.match(/^([A-Za-z0-9_.:-]+)\s*(.*)$/);
        current = {
          kind: "tool_call",
          tool: toolBits ? toolBits[1] : "tool",
          args: parseArgText(toolBits ? toolBits[2] : rest),
          lines: [],
        };
      } else if (label === "result" || label === "observation") {
        current = { kind: "tool_result", lines: rest ? [rest] : [], ok: undefined };
      } else {
        current = {
          kind: "message",
          role: normalizeRole(label),
          lines: rest ? [rest] : [],
        };
      }
      continue;
    }

    const toolMatch = trimmed.match(TOOL_LINE);
    if (toolMatch && !ROLE_LINE.test(trimmed)) {
      flush();
      current = {
        kind: "tool_call",
        tool: toolMatch[1],
        args: parseArgText(toolMatch[2]),
        lines: [],
      };
      continue;
    }

    const resultMatch = trimmed.match(RESULT_LINE);
    if (resultMatch) {
      flush();
      current = {
        kind: "tool_result",
        lines: resultMatch[1] ? [resultMatch[1]] : [],
        ok: undefined,
      };
      continue;
    }

    const shellMatch = trimmed.match(SHELL_LINE);
    if (shellMatch) {
      flush();
      events.push({
        type: "tool_call",
        tool: "shell",
        args: { command: shellMatch[1] },
        text: shellMatch[1],
      });
      current = { kind: "tool_result", tool: "shell", lines: [], ok: undefined };
      continue;
    }

    const exitMatch = trimmed.match(EXIT_LINE);
    if (exitMatch && current && current.kind === "tool_result") {
      current.ok = Number(exitMatch[1]) === 0;
      current.lines.push(trimmed);
      continue;
    }

    if (/^fail(?:ed)?\s*[:\-]/i.test(trimmed) && current && current.kind === "tool_result") {
      current.ok = false;
      current.lines.push(trimmed);
      continue;
    }
    if (/^(?:ok|pass(?:ed)?|success)\s*[:\-]/i.test(trimmed) && current && current.kind === "tool_result") {
      current.ok = true;
      current.lines.push(trimmed);
      continue;
    }

    if (!current) {
      if (!trimmed) continue;
      current = { kind: "message", role: "assistant", lines: [line] };
    } else {
      current.lines.push(line);
    }
  }

  flush();
  return events.filter((event) => {
    if (event.type === "tool_result") return true;
    if (event.type === "tool_call") return true;
    return Boolean(event.text && event.text.trim());
  });
}

function normalizeRole(role) {
  const value = String(role || "").toLowerCase();
  if (["user", "human"].includes(value)) return "user";
  if (["system"].includes(value)) return "system";
  if (["tool", "function", "observation", "result"].includes(value)) return "tool";
  return "assistant";
}

function contentToText(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (typeof content === "number" || typeof content === "boolean") return String(content);
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (!part || typeof part !== "object") return "";
        return part.text || part.content || part.output || "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (typeof content === "object") {
    if (typeof content.text === "string") return content.text;
    try {
      return JSON.stringify(content, null, 2);
    } catch {
      return String(content);
    }
  }
  return String(content);
}

function parseMaybeJson(value) {
  if (value == null) return {};
  if (typeof value === "object") return value;
  if (typeof value !== "string") return { value };
  const trimmed = value.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" ? parsed : { value: parsed };
  } catch {
    return parseArgText(trimmed);
  }
}

function parseArgText(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return {};
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      return parsed && typeof parsed === "object" ? parsed : { value: parsed };
    } catch {
      // keep going
    }
  }
  if (trimmed.startsWith("(") && trimmed.endsWith(")")) {
    return parseArgText(trimmed.slice(1, -1));
  }
  return { command: trimmed.replace(/^["']|["']$/g, "") };
}

export function summarizeArgs(tool, args) {
  if (!args || typeof args !== "object") return String(tool);
  if (typeof args.command === "string") return args.command;
  if (typeof args.cmd === "string") return args.cmd;
  if (typeof args.path === "string") return args.path;
  if (typeof args.file === "string") return args.file;
  if (typeof args.file_path === "string") return args.file_path;
  if (typeof args.pattern === "string") return args.pattern;
  const keys = Object.keys(args);
  if (!keys.length) return String(tool);
  try {
    const compact = JSON.stringify(args);
    return compact.length > 140 ? `${compact.slice(0, 137)}...` : compact;
  } catch {
    return String(tool);
  }
}
