import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { redactText, redactValue } from "../src/redact.js";

describe("redact", () => {
  it("redacts emails, home paths, and common secrets", () => {
    const input = [
      "mail me at dev@examplecorp.com",
      "open /home/alice/project/app.js",
      "also /Users/alice/project/app.js",
      "windows C:\\Users\\alice\\project\\app.js",
      "token sk-test-abc123456789",
      "github ghp_abcdefghijklmnopqrstuv",
      "Authorization: Bearer super-secret-token",
      "api_key=abcd1234secret",
    ].join("\n");

    const out = redactText(input);
    assert.match(out, /\[redacted-email\]/);
    assert.match(out, /\[redacted-home\]/);
    assert.match(out, /\[redacted-secret\]/);
    assert.doesNotMatch(out, /dev@examplecorp\.com/);
    assert.doesNotMatch(out, /\/home\/alice/);
    assert.doesNotMatch(out, /\/Users\/alice/);
    assert.doesNotMatch(out, /C:\\Users\\alice/);
    assert.doesNotMatch(out, /sk-test-abc123456789/);
    assert.doesNotMatch(out, /ghp_abcdefghijklmnopqrstuv/);
    assert.doesNotMatch(out, /super-secret-token/);
    assert.doesNotMatch(out, /abcd1234secret/);
  });

  it("walks nested objects used in the LLM payload", () => {
    const out = redactValue({
      body: "ping ops@examplecorp.com",
      nested: [{ path: "/home/bob/.ssh/id_rsa" }],
    });
    assert.equal(out.body, "ping [redacted-email]");
    assert.equal(out.nested[0].path, "[redacted-home]/.ssh/id_rsa");
  });

  it("leaves ordinary project paths alone", () => {
    assert.equal(redactText("read src/color.js"), "read src/color.js");
  });
});
