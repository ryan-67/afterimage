import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseTranscript } from "../src/parse.js";
import { eventsToFrames } from "../src/frames.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("parseTranscript", () => {
  it("reads the JSONL sample into tool calls and messages", async () => {
    const text = await readFile(resolve(ROOT, "samples/lantern-run.jsonl"), "utf8");
    const parsed = parseTranscript(text, { filename: "lantern-run.jsonl" });
    assert.equal(parsed.format, "jsonl");
    assert.ok(parsed.events.some((event) => event.type === "tool_call" && event.tool === "shell"));
    assert.ok(parsed.events.some((event) => event.type === "message" && event.role === "user"));
    const frames = eventsToFrames(parsed.events);
    assert.ok(frames.length >= 15);
    assert.ok(frames.some((frame) => frame.kind === "tool" && frame.ok === false));
    assert.ok(frames.some((frame) => frame.kind === "question"));
  });

  it("reads the plain-text sample", async () => {
    const text = await readFile(resolve(ROOT, "samples/lantern-run.txt"), "utf8");
    const parsed = parseTranscript(text);
    assert.equal(parsed.format, "text");
    const frames = eventsToFrames(parsed.events);
    assert.ok(frames.some((frame) => frame.kind === "prompt"));
    assert.ok(frames.some((frame) => frame.kind === "tool" && /npm test/.test(frame.command || "")));
    assert.ok(frames.filter((frame) => frame.kind === "tool" && frame.ok === false).length >= 3);
  });

  it("accepts OpenAI-style tool_calls and Anthropic content parts", () => {
    const openai = parseTranscript(
      JSON.stringify({
        messages: [
          { role: "user", content: "Fix the test" },
          {
            role: "assistant",
            content: "Running tests",
            tool_calls: [
              { id: "c1", function: { name: "shell", arguments: "{\"command\":\"npm test\"}" } },
            ],
          },
          { role: "tool", tool_call_id: "c1", content: "FAIL assertion", ok: false },
        ],
      }),
    );
    assert.equal(openai.format, "json");
    const openaiFrames = eventsToFrames(openai.events);
    assert.equal(openaiFrames.filter((frame) => frame.kind === "tool").length, 1);
    assert.equal(openaiFrames.find((frame) => frame.kind === "tool").ok, false);

    const anthropic = parseTranscript(
      [
        JSON.stringify({
          role: "assistant",
          content: [
            { type: "text", text: "Checking the file" },
            { type: "tool_use", id: "t1", name: "read", input: { path: "src/color.js" } },
          ],
        }),
        JSON.stringify({
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "t1", content: "return '#000'" }],
        }),
      ].join("\n"),
    );
    const frames = eventsToFrames(anthropic.events);
    assert.ok(frames.some((frame) => frame.tool === "read" && /color\.js/.test(frame.command || "")));
  });

  it("rejects an empty transcript", () => {
    assert.throws(() => parseTranscript("   "), /empty/i);
  });
});
