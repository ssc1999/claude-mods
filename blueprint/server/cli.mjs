#!/usr/bin/env node
// Command-line access to the same tools, for CI and terminals.
//   node server/cli.mjs render <candidate.json> [--repo-root DIR] [--output PATH]
//   node server/cli.mjs drift  <candidate.json> [--repo-root DIR] [--against REF]   (exit 1 when code changed)
//   node server/cli.mjs analyze [--repo-root DIR] [--diagram candidate.json]
//   node server/cli.mjs shot   <diagram.html> [--theme light|dark]

import { render } from './lib/render.mjs';
import { drift } from './lib/drift.mjs';
import { analyze } from './lib/analyze.mjs';
import { screenshot } from './lib/screenshot.mjs';

const [cmd, ...rest] = process.argv.slice(2);
const opts = {}; const pos = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) { opts[rest[i].slice(2).replace(/-/g, '_')] = rest[i + 1]; i++; } else pos.push(rest[i]);
}
const print = o => console.log(JSON.stringify(o, null, 2));

try {
  if (cmd === 'render') { const r = await render({ candidate: pos[0], ...opts }); print(r); process.exit(r.ok ? 0 : 1); }
  if (cmd === 'drift') { const r = drift({ candidate: pos[0], ...opts }); print(r); process.exit(r.summary.changed + r.summary.missing ? 1 : 0); }
  if (cmd === 'analyze') { print(await analyze({ ...opts })); process.exit(0); }
  if (cmd === 'shot') { print(await screenshot({ html: pos[0], ...opts })); process.exit(0); }
  console.error('usage: cli.mjs render|drift|analyze|shot ...'); process.exit(2);
} catch (e) { console.error(e.message ?? e); process.exit(2); }
