# afterimage

Develop a coding-agent or chat-agent transcript into a filmstrip of the run.

Afterimage reads a JSONL or plain-text log and lays the session out as frames: prompts, decisions, tool calls, retries, questions, and replies. Frames that burned in — wasted loops, the same command failing again, a question the agent could have answered from earlier output — get a grease-pencil ring. The strip ends with a short diagnosis and one concrete change to the agent's instructions or skill.

It is a local CLI and a single HTML file. No account, no server, no API key required. Transcripts stay on the machine unless you explicitly pass `--llm`.

## Why it exists

Agent transcripts are long and flat. The interesting part is rarely the final reply. It is the stretch where the agent reran `npm test` three times, asked which file failed after the stack trace already named it, or edited the wrong file to look busy.

Afterimage is a darkroom for that stretch. You develop the run after it finishes and look at what persisted.

## Install

Needs Node.js 18 or newer.

```bash
git clone https://github.com/ryan-67/afterimage.git
cd afterimage
npm test
node bin/afterimage.js demo --no-open
```

Or, from a clone:

```bash
npm install -g .
afterimage demo --no-open
```

## Demo

The repo ships a fictional lantern-run. It works offline.

```bash
node bin/afterimage.js demo --out afterimage-report.html --no-open
```

Open `afterimage-report.html` in a browser. Use the arrow keys to step the strip. Filter to **Burned in** to see only the frames that wasted work.

The same run is also available as plain text:

```bash
node bin/afterimage.js samples/lantern-run.txt --out afterimage-report.html --no-open
```

## Use your own transcript

```bash
afterimage path/to/session.jsonl --out report.html
afterimage path/to/session.txt --out report.html
cat session.jsonl | afterimage - --out report.html --no-open
```

JSONL can be one event per line. Afterimage understands common shapes: `role` + `content`, OpenAI `tool_calls`, Anthropic `tool_use` / `tool_result` parts, and simple `{ "type": "tool_call", "name": "...", "arguments": { ... } }` records.

Plain text can use `user:` / `assistant:` turns, `$ command` shell lines, and `tool:` / `result:` blocks. The sample text file shows the dialect.

### Optional LLM diagnosis

LLM diagnosis is off by default. A key in the environment does not turn it on.

Pass `--llm` to opt in. Afterimage then needs `AFTERIMAGE_API_KEY` or `OPENAI_API_KEY`, redacts secrets, tokens, emails, and home paths, and sends a compact findings summary to an OpenAI-compatible chat endpoint. The filmstrip itself never depends on that call. If the request fails, the deterministic diagnosis stays.

```bash
export AFTERIMAGE_API_KEY=...
afterimage samples/lantern-run.jsonl --llm --model gpt-4o-mini
```

Override the endpoint with `AFTERIMAGE_BASE_URL`. Without `--llm`, Afterimage never opens a network connection for diagnosis.

## Example output

Terminal, from the sample:

```
AFTERIMAGE
samples/lantern-run.jsonl  ·  jsonl  ·  29 frames

  01  PROMPT    The lantern tests are failing. Fix them.
  02  DECIDE    I'll start by running the suite so I can see the failure.
  03  TOOL      shell npm test  FAIL  [repeat-fail]
  04  ASK       Which file is failing? Can you tell me the test name?  [askable]
  ...
  16  TOOL      read src/index.js  ok  [loop]
  ...

DIAGNOSIS
Developed 29 frames from samples/lantern-run.jsonl. 38% of the strip is
waste: 1 repeated failed command, 1 loop, 2 questions the agent could have
checked, 1 dead end. The deepest burn is repeated failed command.

SUGGESTED CHANGE
Add this instruction: "If a command fails twice with the same error, stop
rerunning it. Read the error, change one thing, then try again."
```

The HTML report is a contact sheet: a 35 mm strip, a held frame, notes on each finding, and a lab slip with the diagnosis.

## What it looks for

| Mark | Meaning |
| --- | --- |
| `repeat-fail` | The same tool call failed more than once |
| `retry` | A failed call was retried immediately |
| `loop` | A tool sequence or file read repeated with no new result |
| `askable` | The agent asked for a fact already present in earlier frames |
| `dead-end` | A failure or edit was abandoned without using what it taught |

The diagnosis names the deepest burn and suggests one instruction change, such as reading the last error before asking the user which file failed.

## Limitations

- Heuristics, not a full semantic model. A clever loop that changes arguments slightly may slip through. A blunt question may be marked askable when the earlier evidence was only partial.
- Pairing of tool calls and results is best-effort. Odd log formats may land as separate frames.
- Plain-text parsing expects speaker labels or `$` commands. A freeform essay with no structure becomes a short, dull strip.
- Afterimage does not execute the original tools, recover compacted history, or score token cost.
- `--llm` sends a redacted findings summary to the configured model endpoint. Redaction is best-effort. Do not pass `--llm` for a transcript you cannot share with that provider.
- The HTML report is a local file. It does not live-tail a running agent.

## Project layout

```
bin/afterimage.js     CLI entry
src/parse.js          JSONL and plain text
src/frames.js         events → frames
src/analyze.js        loops, retries, askable questions
src/diagnose.js       deterministic diagnosis, optional --llm refine
src/redact.js         redacts snippets before an --llm request
src/report.js         terminal strip and HTML report
samples/              offline demo transcripts
test/                 node:test suite
```

## License

MIT
