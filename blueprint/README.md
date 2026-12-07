# blueprint

Checked, interactive diagrams of code and plans, for Claude Code: an MCP server
(`blueprint`) plus a short skill. A diagram is one standalone HTML file with dark
and light themes, zoom, search, a focus lens, and export to PNG, SVG or video.

Ten types: architecture, workflow, sequence, dataflow, lifecycle, ERD, tree, class,
timeline, waterfall. Every render passes schema, delivery, strict-artifact and
real-browser checks before it is handed over.

## Tools

| Tool | Does |
| --- | --- |
| `blueprint_guide` | The authoring rules, or one type's fields and a shape example. Short, so a task does not spend 35 KB of context on instructions. |
| `blueprint_render` | Candidate JSON → checked HTML. Pins the repo, resolves code cited by name, picks the layout with the fewest crossings. |
| `blueprint_screenshot` | PNG of a diagram via headless Chrome/Chromium, so Claude looks before handing over. |
| `blueprint_analyze` | Architecture Diagnosis (import cycles, hubs, concentration, complex functions) for every language in the repo at once, drawn onto the diagram. |
| `blueprint_drift` | Which boxes no longer match the code: each citation is unchanged, moved, changed or missing. |

The same jobs run from a shell or CI:

```bash
node server/cli.mjs render docs/diagrams/system.json
node server/cli.mjs drift docs/diagrams/system.json      # exit 1 when cited code changed
node server/cli.mjs analyze --diagram docs/diagrams/system.json
node server/cli.mjs shot docs/diagrams/system/system.html --theme light
```

## Changes from Archify

The engine in `engine/` is a fork of [Archify](https://github.com/tt-a1i/archify) 3.3.5
(commit `fb0725d`, Apache-2.0; its `LICENSE`, `NOTICE` and third-party notices are kept).
Blueprint changes and adds:

- **Code cited by name.** `{ "path": "worker/main.py", "symbol": "run_pipeline" }` resolves
  to the line range at the pinned commit (Python AST; TypeScript compiler for JS/TS; exact
  text for other files). Archify needs hand-written line numbers that go stale with any edit above them.
- **Repository pinned for you.** Origin (without credentials) and HEAD are filled in; cited files
  with uncommitted changes are reported.
- **Layout chosen, not just checked.** When the automatic architecture layout fails on width or
  passes with crossing arrows, Blueprint tries grid placements that snake the main journey, keep
  branches beside their owner and keep frames free of non-members, then keeps the passing one with
  the fewest crossings. Archify reports the problem and leaves the re-placement to the agent.
- **Drift check** against any git ref, usable as a CI gate.
- **Diagnosis across languages in one call**, run in parallel; Archify analyses one language per run.
- **Screenshots** without file:// restrictions (Playwright MCP blocks them, the app's browser pane
  refuses dot folders); output goes to `docs/diagrams/` instead of a hidden folder.
- **An MCP server with compact results** (diagnostics trimmed to code, message and first fix) and a
  one-page skill, instead of a long skill the agent must follow by hand.
- Engine: `code-analysis prepare` accepts `--json`; the update notice is off (a fork does not update from upstream).

## Requirements

- Node.js 18+ on the machine running Claude Code (the MCP server and engine are plain Node, no install step).
- Python 3 for Python symbol citations.
- Chrome or Chromium for the browser check and screenshots (`BLUEPRINT_CHROME` to point at one).

## Tests

```bash
node --test tests/*.test.mjs
```
