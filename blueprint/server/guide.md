# Blueprint authoring guide

Blueprint renders a JSON description into a checked, interactive HTML diagram
(dark/light, zoom, search, export to PNG/SVG/video). The engine is a fork of
Archify 3.3.5 (Apache-2.0); Blueprint adds name-based code citations, automatic
layout retries, screenshots, multi-language diagnosis and drift checks.

## Pick the type

| type | for |
|---|---|
| architecture | components, services, stores, providers and how they connect |
| workflow | processes, approvals, runbooks, CI/CD, step by step |
| sequence | call chains and request lifecycles between participants over time |
| dataflow | pipelines, ETL, lineage: where data goes and what transforms it |
| lifecycle | states and transitions of one thing (order, job, release) |
| erd | tables, columns, keys, relations |
| tree | single-parent containment: folders, modules, capability breakdowns |
| class | classes/interfaces, members and their relationships |
| timeline | dated events on a proportional clock |
| waterfall | span durations of one request or run on a time axis |

Call `blueprint_guide` with the type to get its example and field list.

## The loop

1. Write the candidate JSON with your file tools (any path; `candidate.json` or `<slug>.json`).
2. `blueprint_render { candidate }`. It pins the repo, resolves symbols, renders, and runs
   the engine's gates (schema → delivery → strict check → real-browser check).
3. If `ok` is false, edit the candidate per each diagnostic's `fix` and render again.
   Never edit `*.resolved.json`: it is regenerated each time.
4. `blueprint_screenshot { html }` and read the PNG before you hand the diagram over.
5. Later: `blueprint_drift { candidate }` says which boxes no longer match the code.

## Citing code (repository diagrams)

Put `sources` (1 to 3 refs) on the primary elements only: architecture components,
workflow/dataflow/tree nodes, sequence participants, lifecycle states, ERD entities,
class types, timeline events, waterfall spans. Relationships carry no sources: cite the
call or write on the element that owns it.

Prefer a symbol to a line range. Blueprint resolves it at the pinned commit:

```json
"sources": [
  { "path": "worker/main.py", "symbol": "run_pipeline" },
  { "path": "nextjs-app/src/lib/qstash.ts", "symbol": "publishPipelineJob", "label": "enqueue" },
  { "path": "bsa/report/payload.py", "symbol": "PayloadBuilder.build" },
  { "path": "supabase/schema.sql", "symbol": "CREATE TABLE IF NOT EXISTS public.reports" }
]
```

- Python: functions, classes, methods (`Class.method`), module-level constants.
- JS/TS: functions, classes, methods, `const` (incl. arrow functions), interfaces, types, enums.
- Other files: `symbol` is an exact text that must occur on exactly one line.
- A plain `{ "path", "line", "end_line" }` still works; `{ "path": "src/cli" }` cites a folder.
- Leave `meta.repository` out: Blueprint pins origin + HEAD. Commit cited files first;
  evidence is checked against committed bytes.
- Trace before you draw: an arrow states who calls whom and what crosses it. Read the
  call site; a config value or a package name is not evidence of a call.

## Composition (architecture)

- Lead with the main user journey; add only the branches that answer the question.
- Mark the main path with `"variant": "emphasis"` on its connections. Blueprint's grid
  fallback snakes that chain and puts branches beside their owner.
- Variants: `emphasis` main path · `security` auth/signature/trust · `dashed` async/queued · default otherwise.
- Component `type`: frontend · backend · database · cloud · security · messagebus · external.
- Keep `sublabel` to about 20 characters and `tag` to about 22; longer text shrinks the
  whole drawing below the 6px readability floor. Put detail in `explanation` (shown on click,
  up to 1200 chars) or in `cards`.
- Boundaries (`kind`: region | security-group) wrap members that sit together; a
  non-member inside the frame fails the check.
- Start with `"layout": {"mode": "auto"}` and no positions. If it fails on width or
  crossings, Blueprint tries grid placements itself and saves the winner as `*.placed.json`.
  To place by hand use `"layout": {"mode":"grid","cols":4,"cellW":170,"cellH":64,"gapX":120,"gapY":76}`
  and `row`/`col` on each component.
- Edge labels: short verbs or payloads ("publish job", "POST /run-pipeline"), 1 to 3 words.

## Everyday and non-code subjects

Same types, no sources. Use everyday `icon` values (calendar, clock, person, briefcase,
flag, moon) and name the legend for the reader with `meta.legend.entries.<kind>.label`.

## Language

Set `meta.locale` (en, es, zh-CN, ...). Keep product, code and API names as they are.

## Deeper reference

The engine's own references live in `engine/references/` (layout repair, delivery
contract, story/video, PR walkthroughs, explainers). Read one only when a diagnostic
points you there.
