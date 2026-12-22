import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { develop, developFile } from "./develop.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const HELP = `afterimage — develop an agent transcript into a filmstrip

Usage:
  afterimage demo [--out report.html]
  afterimage <transcript.jsonl|txt> [--out report.html]
  afterimage - [--out report.html]

Options:
  -o, --out <file>   HTML report path (default: afterimage-report.html)
  --json             Print the analysis as JSON
  --no-html          Skip writing the HTML report
  --no-open          Do not try to open the report
  --llm              Opt in to LLM diagnosis. Off by default, even if a key is set
  --model <name>     Model name used only with --llm (default: gpt-4o-mini)
  -h, --help         Show this help

Diagnosis stays local unless you pass --llm. A key in the environment is not
enough. With --llm, Afterimage redacts secrets, tokens, emails, and home paths
before sending a compact findings summary. AFTERIMAGE_API_KEY or OPENAI_API_KEY
is required for that call. Without --llm, the filmstrip and diagnosis still develop.
`;

export async function main(argv) {
  const args = parseArgs(argv);
  if (args.help || args._[0] === "help") {
    process.stdout.write(HELP);
    return 0;
  }

  const demo = args._[0] === "demo" || args._.length === 0;
  const outPath = resolve(args.out || "afterimage-report.html");
  const llm = Boolean(args.llm) && !args.noModel;
  if (llm && !process.env.AFTERIMAGE_API_KEY && !process.env.OPENAI_API_KEY) {
    throw new Error("LLM diagnosis requires AFTERIMAGE_API_KEY or OPENAI_API_KEY");
  }
  const developOptions = { llm, model: args.model };
  let result;

  if (demo && args._[0] !== "-" && (args._.length === 0 || args._[0] === "demo")) {
    const sample = resolve(ROOT, "samples/lantern-run.jsonl");
    result = await developFile(sample, {
      sourceName: "samples/lantern-run.jsonl",
      ...developOptions,
    });
  } else if (args._[0] === "-") {
    const text = await readStdin();
    result = await develop(text, {
      sourceName: "stdin",
      ...developOptions,
    });
  } else {
    const target = args._[0];
    if (!target) {
      process.stdout.write(HELP);
      return 1;
    }
    const path = resolve(target);
    if (!existsSync(path)) {
      throw new Error(`No transcript at ${target}`);
    }
    result = await developFile(path, developOptions);
  }

  if (args.json) {
    process.stdout.write(
      `${JSON.stringify(
        {
          source: result.source,
          format: result.format,
          stats: result.analysis.stats,
          diagnosis: result.diagnosis,
          findings: result.analysis.findings,
          frames: result.analysis.frames,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    process.stdout.write(`${result.terminal}\n`);
  }

  if (!args.noHtml) {
    await writeFile(outPath, result.html, "utf8");
    if (!args.json) {
      process.stdout.write(`\nReport  ${outPath}\n`);
    }
    if (!args.noOpen && process.stdout.isTTY) {
      openReport(outPath);
    }
  }

  return 0;
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "-h" || token === "--help") args.help = true;
    else if (token === "--json") args.json = true;
    else if (token === "--no-html") args.noHtml = true;
    else if (token === "--no-open") args.noOpen = true;
    else if (token === "--llm") args.llm = true;
    else if (token === "--no-model") args.noModel = true;
    else if (token === "-o" || token === "--out") args.out = argv[++i];
    else if (token === "--model") args.model = argv[++i];
    else if (token.startsWith("-") && token !== "-") {
      throw new Error(`Unknown option ${token}`);
    } else {
      args._.push(token);
    }
  }
  return args;
}

function readStdin() {
  return new Promise((resolvePromise, reject) => {
    const chunks = [];
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => chunks.push(chunk));
    process.stdin.on("end", () => resolvePromise(chunks.join("")));
    process.stdin.on("error", reject);
  });
}

function openReport(path) {
  const platform = process.platform;
  const command = platform === "darwin" ? "open" : platform === "win32" ? "cmd" : "xdg-open";
  const args = platform === "win32" ? ["/c", "start", "", path] : [path];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.unref();
  } catch {
    // Opening a browser is a convenience. The file is already written.
  }
}

export { HELP };
