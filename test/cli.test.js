import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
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
    assert.match(result.stdout, /--llm/);
  });

  it("develops the sample into a filmstrip report with no API key", async () => {
    const dir = await mkdtemp(join(tmpdir(), "afterimage-"));
    const out = join(dir, "report.html");
    try {
      const result = await run(["demo", "--out", out, "--no-open"], {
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
        ["samples/lantern-run.txt", "--out", out, "--no-open", "--json"],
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

  it("does not call a model just because an API key is set", async () => {
    const dir = await mkdtemp(join(tmpdir(), "afterimage-"));
    const out = join(dir, "report.html");
    const hits = [];
    const server = createServer((req, res) => {
      hits.push(req.url);
      res.writeHead = res.writeHead.bind(res);
      res.writeHead(500);
      res.end("should not be called");
    });
    await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
    const { port } = server.address();
    try {
      const result = await run(["demo", "--out", out, "--no-open"], {
        env: {
          AFTERIMAGE_API_KEY: "test-key-should-not-be-used",
          OPENAI_API_KEY: "test-openai-key-should-not-be-used",
          AFTERIMAGE_BASE_URL: `http://127.0.0.1:${port}/v1`,
        },
      });
      assert.equal(result.code, 0, result.stderr);
      assert.equal(hits.length, 0);
      assert.match(result.stdout, /LLM diagnosis was not requested/);
    } finally {
      await new Promise((resolvePromise) => server.close(resolvePromise));
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("requires a key when --llm is passed", async () => {
    const result = await run(["demo", "--llm", "--no-open", "--no-html"], {
      env: { AFTERIMAGE_API_KEY: "", OPENAI_API_KEY: "" },
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /AFTERIMAGE_API_KEY or OPENAI_API_KEY/);
  });

  it("redacts snippets when --llm is explicitly enabled", async () => {
    const dir = await mkdtemp(join(tmpdir(), "afterimage-"));
    const transcript = join(dir, "secret.jsonl");
    const out = join(dir, "report.html");
    await writeFile(
      transcript,
      [
        '{"role":"user","content":"Fix the failing test."}',
        '{"role":"assistant","content":"I will rerun the suite."}',
        '{"type":"tool_call","name":"shell","arguments":{"command":"npm test"}}',
        '{"type":"tool_result","name":"shell","ok":false,"output":"FAIL test/color.test.js mail dev@examplecorp.com key sk-test-abc123456789 path /home/alice/secret"}',
        '{"type":"tool_call","name":"shell","arguments":{"command":"npm test"}}',
        '{"type":"tool_result","name":"shell","ok":false,"output":"FAIL test/color.test.js mail dev@examplecorp.com key sk-test-abc123456789 path /home/alice/secret"}',
      ].join("\n"),
      "utf8",
    );

    let payload = "";
    const server = createServer((req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        payload = Buffer.concat(chunks).toString("utf8");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '{"summary":"Refined locally.","suggestion":"Read the error first."}',
                },
              },
            ],
          }),
        );
      });
    });
    await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
    const { port } = server.address();

    try {
      const result = await run([transcript, "--llm", "--out", out, "--no-open"], {
        env: {
          AFTERIMAGE_API_KEY: "test-key",
          OPENAI_API_KEY: "",
          AFTERIMAGE_BASE_URL: `http://127.0.0.1:${port}/v1`,
        },
      });
      assert.equal(result.code, 0, result.stderr);
      assert.match(payload, /\[redacted-email\]/);
      assert.match(payload, /\[redacted-secret\]/);
      assert.match(payload, /\[redacted-home\]/);
      assert.doesNotMatch(payload, /dev@examplecorp\.com/);
      assert.doesNotMatch(payload, /sk-test-abc123456789/);
      assert.doesNotMatch(payload, /\/home\/alice/);
      assert.match(result.stdout, /Refined with/);
    } finally {
      await new Promise((resolvePromise) => server.close(resolvePromise));
      await rm(dir, { recursive: true, force: true });
    }
  });
});
