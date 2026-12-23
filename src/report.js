export function renderTerminal(report) {
  const { analysis, diagnosis, source, format } = report;
  const { frames, stats } = analysis;
  const lines = [];
  lines.push("AFTERIMAGE");
  lines.push(`${source}  ·  ${format}  ·  ${stats.frames} frames`);
  lines.push("");

  for (const frame of frames) {
    const num = String(frame.index).padStart(2, "0");
    const kind = labelFor(frame).padEnd(8, " ");
    const mark = frame.marks.length ? `  [${frame.marks.join(", ")}]` : "";
    const status =
      frame.kind === "tool" ? (frame.ok === false ? "  FAIL" : frame.ok === true ? "  ok" : "") : "";
    lines.push(`  ${num}  ${kind}  ${clip(headline(frame), 64)}${status}${mark}`);
  }

  lines.push("");
  lines.push("DIAGNOSIS");
  lines.push(wrap(diagnosis.summary, 76));
  lines.push("");
  lines.push("SUGGESTED CHANGE");
  lines.push(wrap(diagnosis.suggestion, 76));
  if (diagnosis.refined) {
    lines.push("");
    lines.push(`Refined with ${diagnosis.model}.`);
  } else if (diagnosis.refineError) {
    lines.push("");
    lines.push(`Model refine skipped: ${diagnosis.refineError}. Deterministic diagnosis kept.`);
  } else {
    lines.push("");
    lines.push("Developed locally. LLM diagnosis was not requested.");
  }
  return lines.join("\n");
}

export function renderHtml(report) {
  const data = JSON.stringify(safeReport(report)).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Afterimage · ${escapeHtml(report.source)}</title>
  <style>${CSS}</style>
</head>
<body>
  <div class="grain" aria-hidden="true"></div>
  <header class="mast">
    <div class="brand">
      <span class="mark">◉</span>
      <div>
        <h1>Afterimage</h1>
        <p>The run, developed. What burned in stays visible.</p>
      </div>
    </div>
    <dl class="meta" id="meta"></dl>
  </header>

  <section class="strip-wrap" aria-label="Filmstrip">
    <div class="sprocket" aria-hidden="true"></div>
    <div class="strip" id="strip"></div>
    <div class="sprocket" aria-hidden="true"></div>
  </section>

  <nav class="controls">
    <button type="button" id="prev">Previous</button>
    <button type="button" id="next">Next</button>
    <div class="filters" id="filters">
      <button type="button" data-filter="all" class="on">All frames</button>
      <button type="button" data-filter="waste">Burned in</button>
      <button type="button" data-filter="tool">Tools</button>
      <button type="button" data-filter="question">Questions</button>
    </div>
    <p class="hint">Arrow keys step the strip. Click a frame to hold it.</p>
  </nav>

  <section class="ribbon" id="ribbon"></section>

  <main class="stage">
    <article class="exposure" id="exposure"></article>
    <aside class="sheet">
      <h2>Contact notes</h2>
      <ol id="findings"></ol>
    </aside>
  </main>

  <section class="lab">
    <div class="stamp" id="stamp"></div>
    <h2>Diagnosis</h2>
    <p id="summary"></p>
    <h3>One change</h3>
    <blockquote id="suggestion"></blockquote>
    <p class="closing" id="closing"></p>
  </section>

  <footer>
    Afterimage keeps the transcript on this machine unless you pass --llm. The report is a single HTML file.
  </footer>

  <script id="afterimage-data" type="application/json">${data}</script>
  <script>${JS}</script>
</body>
</html>`;
}

function safeReport(report) {
  return {
    source: report.source,
    format: report.format,
    generatedAt: report.generatedAt,
    stats: report.analysis.stats,
    findings: report.analysis.findings,
    frames: report.analysis.frames,
    diagnosis: {
      summary: report.diagnosis.summary,
      suggestion: report.diagnosis.suggestion,
      closing: report.diagnosis.closing,
      refined: report.diagnosis.refined,
      model: report.diagnosis.model,
      wastePct: report.diagnosis.wastePct,
      primary: report.diagnosis.primary,
    },
  };
}

function labelFor(frame) {
  if (frame.kind === "tool") return "TOOL";
  if (frame.kind === "question") return "ASK";
  if (frame.kind === "decision") return "DECIDE";
  if (frame.kind === "prompt") return "PROMPT";
  if (frame.kind === "thought") return "THINK";
  if (frame.kind === "system") return "SYSTEM";
  return "REPLY";
}

function headline(frame) {
  if (frame.kind === "tool") return `${frame.tool}  ${frame.command || frame.body || ""}`.trim();
  return frame.body || frame.title;
}

function clip(text, max) {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function wrap(text, width) {
  const words = String(text || "").split(/\s+/);
  const lines = [];
  let current = "";
  for (const word of words) {
    if ((current + " " + word).trim().length > width) {
      if (current) lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) lines.push(current);
  return lines.join("\n");
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const CSS = `
:root {
  --bg: #100e0c;
  --bg-2: #1a1612;
  --paper: #efe4cf;
  --paper-2: #e4d3b4;
  --ink: #241c14;
  --muted: #8d7d68;
  --line: #3a3128;
  --burn: #d4652f;
  --burn-2: #f0b15a;
  --ok: #7f9a72;
  --fail: #b23a32;
  --ask: #c9a227;
  --film: #0a0908;
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--paper); }
body {
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, "Times New Roman", serif;
  min-height: 100vh;
}
.grain {
  pointer-events: none;
  position: fixed;
  inset: 0;
  opacity: 0.08;
  background-image: radial-gradient(rgba(255,255,255,0.35) 0.5px, transparent 0.5px);
  background-size: 3px 3px;
  z-index: 0;
}
header, .strip-wrap, .controls, .stage, .lab, footer { position: relative; z-index: 1; }
.mast {
  display: flex;
  justify-content: space-between;
  gap: 24px;
  padding: 28px 32px 12px;
  align-items: flex-end;
  flex-wrap: wrap;
}
.brand { display: flex; gap: 14px; align-items: center; }
.mark {
  width: 42px; height: 42px; border-radius: 50%;
  display: grid; place-items: center;
  border: 1px solid var(--burn-2);
  color: var(--burn-2);
  font-size: 20px;
}
h1 { margin: 0; font-weight: 600; letter-spacing: 0.04em; font-size: 28px; }
.brand p { margin: 4px 0 0; color: var(--muted); font-size: 14px; }
.meta {
  display: grid;
  grid-template-columns: auto auto;
  gap: 4px 16px;
  margin: 0;
  font-family: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--muted);
}
.meta dt { color: #cbb89a; }
.meta dd { margin: 0; }
.strip-wrap { padding: 8px 0 0; background: linear-gradient(#14110e, #0c0b09); }
.sprocket {
  height: 18px;
  background-color: var(--film);
  background-image: radial-gradient(circle, #2a241c 5px, transparent 6px);
  background-size: 28px 18px;
  background-position: 8px 0;
}
.strip {
  display: flex;
  gap: 10px;
  overflow-x: auto;
  padding: 14px 24px 16px;
  background:
    linear-gradient(90deg, rgba(212,101,47,0.08), transparent 12%, transparent 88%, rgba(212,101,47,0.08)),
    #14110e;
  scroll-snap-type: x proximity;
}
.ribbon {
  margin: 0 32px 8px;
  padding: 12px 16px;
  border: 1px solid var(--line);
  background: #16120e;
  color: #e6d7bf;
  font-size: 15px;
  line-height: 1.45;
}
.ribbon strong { color: var(--burn-2); font-weight: 600; }
.frame {
  flex: 0 0 168px;
  height: 124px;
  border: 0;
  padding: 8px;
  text-align: left;
  cursor: pointer;
  scroll-snap-align: center;
  background: var(--paper);
  color: var(--ink);
  position: relative;
  box-shadow: 0 0 0 1px #000, 0 8px 18px rgba(0,0,0,0.35);
}
.frame .n {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 10px;
  letter-spacing: 0.08em;
  color: #6d5c48;
}
.frame .k {
  display: block;
  margin-top: 6px;
  font-size: 11px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}
.frame .h {
  display: block;
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.3;
  max-height: 48px;
  overflow: hidden;
}
.frame.active { outline: 2px solid var(--burn-2); outline-offset: 2px; }
.frame.waste { background: #f3d2b0; }
.frame.waste::after {
  content: "";
  position: absolute;
  inset: 6px;
  border: 2px solid rgba(178, 58, 50, 0.7);
  border-radius: 40% 60% 55% 45%;
  pointer-events: none;
  transform: rotate(-8deg);
}
.frame.fail { box-shadow: inset 0 -4px 0 var(--fail), 0 0 0 1px #000; }
.frame.ok { box-shadow: inset 0 -4px 0 var(--ok), 0 0 0 1px #000; }
.controls {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  padding: 14px 32px;
}
button {
  font: inherit;
  background: transparent;
  color: var(--paper);
  border: 1px solid var(--line);
  padding: 6px 12px;
  cursor: pointer;
}
button.on, button:hover { border-color: var(--burn-2); color: var(--burn-2); }
.filters { display: flex; gap: 8px; flex-wrap: wrap; }
.hint { margin: 0 0 0 auto; color: var(--muted); font-size: 13px; }
.stage {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(260px, 0.8fr);
  gap: 20px;
  padding: 8px 32px 24px;
}
.exposure, .sheet, .lab {
  background: var(--bg-2);
  border: 1px solid var(--line);
  padding: 20px 22px;
}
.exposure h2 { margin: 0 0 8px; font-size: 22px; }
.kicker {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--burn-2);
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.exposure pre, .exposure p.body {
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 13px;
  line-height: 1.45;
  background: #120f0c;
  padding: 12px;
  border: 1px solid #2b241c;
}
.marks { display: flex; gap: 8px; flex-wrap: wrap; margin: 10px 0; }
.pill {
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 11px;
  border: 1px solid var(--burn);
  color: var(--burn-2);
  padding: 2px 8px;
}
.sheet h2, .lab h2 { margin-top: 0; }
.sheet ol { padding-left: 18px; }
.sheet li { margin: 0 0 12px; color: #e6d7bf; }
.sheet strong { color: var(--paper); }
.lab { margin: 0 32px 24px; position: relative; }
.lab h3 { margin-bottom: 8px; color: var(--burn-2); font-weight: 600; }
.lab blockquote {
  margin: 0;
  padding: 12px 14px;
  border-left: 3px solid var(--burn);
  background: #16120e;
  font-size: 18px;
}
.stamp {
  position: absolute;
  top: 16px;
  right: 18px;
  border: 2px solid var(--burn);
  color: var(--burn);
  padding: 4px 8px;
  transform: rotate(8deg);
  font-family: ui-monospace, Menlo, Consolas, monospace;
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.closing { color: var(--muted); }
footer { padding: 0 32px 32px; color: var(--muted); font-size: 13px; }
@media (max-width: 860px) {
  .mast { flex-direction: column; align-items: flex-start; }
  .stage { display: block; }
  .stage { padding: 8px 16px 24px; }
  .lab, .controls, .mast { padding-left: 16px; padding-right: 16px; }
  .hint { margin-left: 0; width: 100%; }
  .ribbon { margin-left: 16px; margin-right: 16px; }
  .meta { margin-top: 8px; }
}
`;

const JS = `
const report = JSON.parse(document.getElementById("afterimage-data").textContent);
const strip = document.getElementById("strip");
const exposure = document.getElementById("exposure");
const findingsEl = document.getElementById("findings");
let filter = "all";
let current = 0;

function visibleFrames() {
  return report.frames.filter((frame) => {
    if (filter === "all") return true;
    if (filter === "waste") return frame.marks.some((mark) => mark !== "retry");
    if (filter === "tool") return frame.kind === "tool";
    if (filter === "question") return frame.kind === "question";
    return true;
  });
}

function label(frame) {
  if (frame.kind === "tool") return frame.ok === false ? "tool fail" : "tool";
  return frame.kind;
}

function headline(frame) {
  if (frame.kind === "tool") return (frame.tool + " " + (frame.command || "")).trim();
  return frame.body || frame.title;
}

function renderMeta() {
  const meta = document.getElementById("meta");
  const rows = [
    ["source", report.source],
    ["format", report.format],
    ["frames", String(report.stats.frames)],
    ["waste", report.diagnosis.wastePct + "%"],
    ["tools", String(report.stats.tools)],
    ["failures", String(report.stats.failures)],
  ];
  meta.innerHTML = rows.map(([k, v]) => "<dt>" + k + "</dt><dd>" + escapeHtml(v) + "</dd>").join("");
}

function renderStrip() {
  const frames = visibleFrames();
  strip.innerHTML = frames.map((frame) => {
    const waste = frame.marks.some((mark) => mark !== "retry") ? " waste" : "";
    const state = frame.kind === "tool" ? (frame.ok === false ? " fail" : frame.ok === true ? " ok" : "") : "";
    const active = report.frames[current] && report.frames[current].index === frame.index ? " active" : "";
    return '<button type="button" class="frame' + waste + state + active + '" data-index="' + frame.index + '">' +
      '<span class="n">#' + String(frame.index).padStart(2, "0") + "</span>" +
      '<span class="k">' + escapeHtml(label(frame)) + "</span>" +
      '<span class="h">' + escapeHtml(clip(headline(frame), 72)) + "</span>" +
      "</button>";
  }).join("");
  for (const button of strip.querySelectorAll(".frame")) {
    button.addEventListener("click", () => {
      const index = Number(button.dataset.index);
      current = report.frames.findIndex((frame) => frame.index === index);
      render();
    });
  }
}

function renderExposure() {
  const frame = report.frames[current] || report.frames[0];
  if (!frame) {
    exposure.innerHTML = "<p>No frames developed.</p>";
    return;
  }
  const marks = (frame.marks || []).map((mark) => '<span class="pill">' + escapeHtml(mark) + "</span>").join("");
  const notes = (frame.notes || []).map((note) => "<li>" + escapeHtml(note) + "</li>").join("");
  exposure.innerHTML =
    '<div class="kicker">Frame ' + String(frame.index).padStart(2, "0") + " · " + escapeHtml(label(frame)) + "</div>" +
    "<h2>" + escapeHtml(headline(frame)) + "</h2>" +
    '<div class="marks">' + marks + "</div>" +
    (frame.kind === "tool" && frame.body && frame.body !== frame.command && frame.body !== headline(frame)
      ? '<p class="body">' + escapeHtml(frame.body) + "</p>"
      : "") +
    (frame.output ? "<pre>" + escapeHtml(frame.output) + "</pre>" : "") +
    (notes ? "<ul>" + notes + "</ul>" : "");
}

function renderFindings() {
  if (!report.findings.length) {
    findingsEl.innerHTML = "<li>No burned-in findings. The strip is quiet.</li>";
    return;
  }
  findingsEl.innerHTML = report.findings.map((finding) => {
    return "<li><strong>" + escapeHtml(finding.title) + "</strong><br>" +
      escapeHtml(finding.detail) + "<br><em>frames " + finding.frames.join(", ") + "</em></li>";
  }).join("");
}

function renderLab() {
  document.getElementById("summary").textContent = report.diagnosis.summary;
  document.getElementById("suggestion").textContent = report.diagnosis.suggestion;
  document.getElementById("closing").textContent = report.diagnosis.closing;
  document.getElementById("stamp").textContent = report.diagnosis.refined
    ? "model refined"
    : "dry process";
  document.getElementById("ribbon").innerHTML =
    "<strong>Diagnosis.</strong> " + escapeHtml(report.diagnosis.summary) +
    " <strong>One change.</strong> " + escapeHtml(report.diagnosis.suggestion);
}

function render() {
  renderStrip();
  renderExposure();
  const active = strip.querySelector(".frame.active");
  if (active) active.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
}

function step(delta) {
  const frames = visibleFrames();
  if (!frames.length) return;
  const visibleIndex = frames.findIndex((frame) => frame.index === report.frames[current].index);
  const next = frames[Math.max(0, Math.min(frames.length - 1, (visibleIndex < 0 ? 0 : visibleIndex) + delta))];
  current = report.frames.findIndex((frame) => frame.index === next.index);
  render();
}

document.getElementById("prev").addEventListener("click", () => step(-1));
document.getElementById("next").addEventListener("click", () => step(1));
document.getElementById("filters").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-filter]");
  if (!button) return;
  filter = button.dataset.filter;
  for (const item of document.querySelectorAll("#filters button")) item.classList.toggle("on", item === button);
  const frames = visibleFrames();
  if (frames.length && !frames.some((frame) => frame.index === report.frames[current].index)) {
    current = report.frames.findIndex((frame) => frame.index === frames[0].index);
  }
  render();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "ArrowRight") step(1);
  if (event.key === "ArrowLeft") step(-1);
});

function clip(text, max) {
  const value = String(text || "").replace(/\\s+/g, " ").trim();
  return value.length > max ? value.slice(0, max - 1) + "…" : value;
}
function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

renderMeta();
renderFindings();
renderLab();
const firstWaste = report.frames.findIndex((frame) => frame.marks.some((mark) => mark !== "retry"));
current = firstWaste >= 0 ? firstWaste : 0;
render();
`;
