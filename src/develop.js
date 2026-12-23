import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { parseTranscript } from "./parse.js";
import { eventsToFrames } from "./frames.js";
import { analyzeFrames } from "./analyze.js";
import { diagnose, refineDiagnosis } from "./diagnose.js";
import { renderHtml, renderTerminal } from "./report.js";

export async function develop(input, options = {}) {
  const sourceName = options.sourceName || "transcript";
  const parsed = parseTranscript(input, { filename: sourceName });
  const frames = eventsToFrames(parsed.events);
  const analysis = analyzeFrames(frames);
  let diagnosis = diagnose(analysis, { source: sourceName });

  if (options.llm === true) {
    diagnosis = await refineDiagnosis(diagnosis, analysis, { ...options, llm: true });
  }

  const report = {
    source: sourceName,
    format: parsed.format,
    generatedAt: new Date().toISOString(),
    analysis,
    diagnosis,
  };

  return {
    ...report,
    html: renderHtml(report),
    terminal: renderTerminal(report),
  };
}

export async function developFile(path, options = {}) {
  const text = await readFile(path, "utf8");
  return develop(text, { ...options, sourceName: options.sourceName || basename(path) });
}
