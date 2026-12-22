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

  it("does not call a model when no key is present", async () => {
    const analysis = await analyzeSample("lantern-run.jsonl");
    const diagnosis = diagnose(analysis);
    const previousAfter = process.env.AFTERIMAGE_API_KEY;
    const previousOpen = process.env.OPENAI_API_KEY;
    delete process.env.AFTERIMAGE_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const refined = await refineDiagnosis(diagnosis, analysis, { apiKey: "" });
      assert.equal(refined.refined, false);
      assert.equal(refined.summary, diagnosis.summary);
    } finally {
      if (previousAfter !== undefined) process.env.AFTERIMAGE_API_KEY = previousAfter;
      if (previousOpen !== undefined) process.env.OPENAI_API_KEY = previousOpen;
    }
  });
});
