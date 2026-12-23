import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTranscript } from "../src/parse.js";
import { eventsToFrames } from "../src/frames.js";
import { analyzeFrames } from "../src/analyze.js";
import { diagnose, refineDiagnosis } from "../src/diagnose.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function analyzeSample(name) {
  const text = await readFile(resolve(ROOT, "samples", name), "utf8");
  const parsed = parseTranscript(text);
  return analyzeFrames(eventsToFrames(parsed.events));
}

describe("analyzeFrames", () => {
  it("finds wasted loops, repeated failures, and askable questions in the sample", async () => {
    const analysis = await analyzeSample("lantern-run.jsonl");
    const kinds = new Set(analysis.findings.map((finding) => finding.kind));
    assert.ok(kinds.has("repeat-fail"), "expected a repeated failed command");
    assert.ok(kinds.has("askable"), "expected an askable question");
    assert.ok(kinds.has("loop"), "expected a wasted loop");
    assert.ok(analysis.stats.wasteFrames > 0);
    assert.ok(analysis.frames.some((frame) => frame.marks.includes("repeat-fail")));
    assert.ok(
      analysis.frames.some(
        (frame) => frame.kind === "question" && /which file/i.test(frame.body) && frame.marks.includes("askable"),
      ),
    );
  });

  it("marks the same patterns in the plain-text sample", async () => {
    const analysis = await analyzeSample("lantern-run.txt");
    const kinds = new Set(analysis.findings.map((finding) => finding.kind));
    assert.ok(kinds.has("repeat-fail"));
    assert.ok(kinds.has("askable"));
  });

  it("stays quiet on a short clean run", () => {
    const parsed = parseTranscript(
      [
        '{"role":"user","content":"Add a README title."}',
        '{"role":"assistant","content":"I will write the title."}',
        '{"type":"tool_call","name":"write","arguments":{"path":"README.md","contents":"# lantern"}}',
        '{"type":"tool_result","name":"write","ok":true,"output":"wrote README.md"}',
        '{"role":"assistant","content":"Done. README.md now has a title."}',
      ].join("\n"),
    );
    const analysis = analyzeFrames(eventsToFrames(parsed.events));
    assert.equal(analysis.stats.repeatedFailures, 0);
    assert.equal(analysis.stats.askable, 0);
    assert.equal(analysis.findings.filter((finding) => finding.kind === "loop").length, 0);
  });
});

describe("diagnose", () => {
  it("returns a deterministic summary and one suggested instruction change", async () => {
    const analysis = await analyzeSample("lantern-run.jsonl");
    const diagnosis = diagnose(analysis, { source: "lantern-run.jsonl" });
    assert.match(diagnosis.summary, /frame/i);
    assert.match(diagnosis.suggestion, /instruction/i);
    assert.equal(diagnosis.refined, false);
    assert.ok(diagnosis.wastePct > 0);
  });

  it("does not call a model when --llm is not set, even if a key is present", async () => {
    const analysis = await analyzeSample("lantern-run.jsonl");
    const diagnosis = diagnose(analysis);
    const previousAfter = process.env.AFTERIMAGE_API_KEY;
    const previousOpen = process.env.OPENAI_API_KEY;
    const previousFetch = globalThis.fetch;
    let called = 0;
    process.env.AFTERIMAGE_API_KEY = "test-afterimage-key";
    process.env.OPENAI_API_KEY = "test-openai-key";
    globalThis.fetch = async () => {
      called += 1;
      throw new Error("fetch should not run without --llm");
    };
    try {
      const refined = await refineDiagnosis(diagnosis, analysis, {
        apiKey: "explicit-key",
      });
      assert.equal(called, 0);
      assert.equal(refined.refined, false);
      assert.equal(refined.summary, diagnosis.summary);
    } finally {
      globalThis.fetch = previousFetch;
      if (previousAfter !== undefined) process.env.AFTERIMAGE_API_KEY = previousAfter;
      else delete process.env.AFTERIMAGE_API_KEY;
      if (previousOpen !== undefined) process.env.OPENAI_API_KEY = previousOpen;
      else delete process.env.OPENAI_API_KEY;
    }
  });

  it("redacts secrets, tokens, emails, and home paths before an --llm request", async () => {
    const analysis = await analyzeSample("lantern-run.jsonl");
    analysis.frames[0].marks = ["askable"];
    analysis.frames[0].body =
      "Contact dev@examplecorp.com about /home/alice/secret and token sk-test-abc123456789";
    analysis.frames[0].output = "Authorization: Bearer super-secret-token C:\\Users\\alice\\notes.txt";
    const diagnosis = diagnose(analysis);
    diagnosis.findings.unshift({
      kind: "askable",
      severity: "high",
      title: "Asked instead of checking",
      detail: "Asked about ghp_abcdefghijklmnopqrstuv and /Users/alice/project",
      frames: [1],
    });

    const previousFetch = globalThis.fetch;
    let payload = "";
    globalThis.fetch = async (_url, init) => {
      payload = String(init.body || "");
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: '{"summary":"Refined.","suggestion":"Change one line."}' } }],
        }),
      };
    };

    try {
      const refined = await refineDiagnosis(diagnosis, analysis, {
        llm: true,
        apiKey: "test-key",
        baseUrl: "https://example.invalid/v1",
      });
      assert.equal(refined.refined, true);
      assert.match(payload, /\[redacted-email\]/);
      assert.match(payload, /\[redacted-home\]/);
      assert.match(payload, /\[redacted-secret\]/);
      assert.doesNotMatch(payload, /dev@examplecorp\.com/);
      assert.doesNotMatch(payload, /\/home\/alice/);
      assert.doesNotMatch(payload, /\/Users\/alice/);
      assert.doesNotMatch(payload, /C:\\\\Users\\\\alice/);
      assert.doesNotMatch(payload, /sk-test-abc123456789/);
      assert.doesNotMatch(payload, /ghp_abcdefghijklmnopqrstuv/);
      assert.doesNotMatch(payload, /super-secret-token/);
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
});
