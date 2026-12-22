import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = resolve(ROOT, "bin/afterimage.js");

function run(args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      cwd: options.cwd || ROOT,
      env: { ...process.env, ...(options.env || {}) },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolvePromise({ code, stdout, stderr }));
  });
}

describe("CLI", () => {
  it("prints help", async () => {
    const result = await run(["--help"]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /filmstrip/i);
    assert.match(result.stdout, /demo/);
  });

  it("develops the sample into a filmstrip report with no API key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "afterimage-"));
    const out = join(dir, "report.html");
    try {
      const result = await run(["demo", "--out", out, "--no-open", "--no-model"], {
        env: { AFTERIMAGE_API_KEY: "", OPENAI_API_KEY: "" },
      });
      assert.equal(result.code, 0, result.stderr);
      assert.match(result.stdout, /AFTERIMAGE/);
      assert.match(result.stdout, /DIAGNOSIS/);
      assert.match(result.stdout, /SUGGESTED CHANGE/);
      const html = await readFile(out, "utf8");
      assert.match(html, /Afterimage/);
      assert.match(html, /Filmstrip|filmstrip|id="strip"/);
      assert.match(html, /Diagnosis/);
      assert.match(html, /lantern-run\.jsonl/);
      assert.match(html, /repeat-fail|askable|loop/);
      assert.doesNotMatch(html, /sk-[A-Za-z0-9]/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("accepts a plain-text transcript path", async () => {
    const dir = await mkdtemp(join(tmpdir(), "afterimage-"));
    const out = join(dir, "text.html");
    try {
      const result = await run(
        ["samples/lantern-run.txt", "--out", out, "--no-open", "--no-model", "--json"],
        { env: { AFTERIMAGE_API_KEY: "", OPENAI_API_KEY: "" } },
      );
      assert.equal(result.code, 0, result.stderr);
      const payload = JSON.parse(result.stdout);
      assert.equal(payload.format, "text");
      assert.ok(payload.stats.frames > 10);
      const html = await readFile(out, "utf8");
      assert.match(html, /id="strip"/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("fails clearly when the transcript is missing", async () => {
    const result = await run(["missing-transcript.jsonl", "--no-open", "--no-html"]);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /No transcript/);
  });
});
