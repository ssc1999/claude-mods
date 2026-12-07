---
name: blueprint
description: "Draw a checked, interactive diagram (opens as one HTML file, dark/light, zoom, export) of a codebase, a request flow, a pipeline, a schema, a state machine, a timeline or an everyday plan, using the blueprint MCP tools. Use when asked to diagram, map, visualize or explain how a system or repo fits together, to draw a flow/sequence/ERD/state diagram, to check whether an existing diagram still matches the code, or to diagnose a repo's architecture (cycles, coupling, complex functions). Also 'diagrama', 'dibújame', 'mapa del repo', 'cómo encaja'. Not for dashboards or data charts."
---

# Blueprint

Diagrams come from the `blueprint` MCP server. The tools do the heavy lifting;
this skill is the order to call them in.

1. **Learn the format once per task**: `blueprint_guide` (no args) for the rules, then
   `blueprint_guide { type }` for the fields and an example of the type you chose.
2. **Read the code before drawing it** (repo diagrams). Each box and arrow states a fact:
   who calls whom, who writes where, what condition picks a branch. Find the call site,
   then cite it by name: `{ "path": "worker/main.py", "symbol": "run_pipeline" }`.
   Do not write line numbers or `meta.repository`; Blueprint pins and resolves them.
3. **Write the candidate** with your file tools, e.g. `docs/diagrams/<slug>.json`.
   Architecture: `"layout": {"mode":"auto"}`, no positions, `"variant":"emphasis"` on the
   main path, short sublabels, detail in `explanation`.
4. **`blueprint_render { candidate }`**. If `ok` is false, apply each diagnostic's `fix`
   to the candidate and render again. Stop after three rounds on the same diagnostic and
   say what is left.
5. **`blueprint_screenshot { html }`, then Read the PNG.** Follow the main path with your
   eyes. Fix anything a reader would misread before handing it over.
6. **Hand over**: one line with a link to the HTML and the one or two things the diagram
   shows that the reader did not know. Say what you left out on purpose.

Other jobs:

- "Is this diagram still right?" → `blueprint_drift { candidate }`; re-read what changed.
- "What's wrong with this repo's structure?" → `blueprint_analyze { diagram? }`. Report the
  top findings in plain words; they are maintenance signals, not bugs.
- CI: `node <plugin>/server/cli.mjs drift <candidate.json>` exits 1 when cited code changed.

Without the MCP server (tools missing), run the same commands through
`node "${CLAUDE_PLUGIN_ROOT}/server/cli.mjs"`.
