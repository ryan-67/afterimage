/**
 * Strip secrets and identifying paths from text before it leaves the machine.
 * Used only on the optional --llm payload.
 */

const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const UNIX_HOME = /(?:\/home\/|\/Users\/)[^/\s"'`\\]+/g;
const WIN_HOME = /\b[A-Za-z]:\\Users\\[^\\\s"']+/g;
const TILDE_PATH = /(^|[\s"'`=(])~\/[^\s"'`]*/g;

const SECRET_PATTERNS = [
  /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{8,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{16,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9._-]+\.[A-Za-z0-9._-]+\b/g,
  /\bBearer\s+[A-Za-z0-9._\-+=\/]{8,}/gi,
  /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd|authorization)\s*[:=]\s*["']?[^\s"',}{]+/gi,
];

export function redactText(value) {
  let text = String(value ?? "");
  if (!text) return text;

  text = text.replace(EMAIL, "[redacted-email]");
  text = text.replace(UNIX_HOME, "[redacted-home]");
  text = text.replace(WIN_HOME, "[redacted-home]");
  text = text.replace(TILDE_PATH, "$1[redacted-home]");

  for (const pattern of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    text = text.replace(pattern, "[redacted-secret]");
  }

  return text;
}

export function redactValue(value) {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map((item) => redactValue(item));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = redactValue(item);
    }
    return out;
  }
  return value;
}
