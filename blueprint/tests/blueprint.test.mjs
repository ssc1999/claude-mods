// node --test tests/   (from the blueprint folder)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findSymbol } from '../server/lib/symbols.mjs';
import { gridCandidates, isLayoutFailure, placementIsAutomatic } from '../server/lib/layout.mjs';
import { render } from '../server/lib/render.mjs';
import { findChrome } from '../server/lib/screenshot.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PY = `import os

LIMIT = 30

@decorator
def run(job):
    if job:
        return 1
    return 0

class Worker:
    def start(self):
        pass

    def stop(self):
        pass
`;

const TS = `export const API = '/api';

export async function POST(req: Request) {
  return fetch('/api/reports', {
    method: 'POST',
  });
}

export class Queue {
  publish(job: string) {
    return job;
  }
}

const handler = async () => {
  return 1;
};
`;

test('python symbols: functions, methods, constants', () => {
  assert.deepEqual(pick(findSymbol(PY, 'a.py', 'run')), [6, 9]);
  assert.deepEqual(pick(findSymbol(PY, 'a.py', 'Worker.stop')), [15, 16]);
  assert.deepEqual(pick(findSymbol(PY, 'a.py', 'stop')), [15, 16]);
  assert.deepEqual(pick(findSymbol(PY, 'a.py', 'LIMIT')), [3, 3]);
});

test('typescript symbols: functions, classes, methods, const arrows', () => {
  assert.deepEqual(pick(findSymbol(TS, 'r.ts', 'POST')), [3, 7]);
  assert.deepEqual(pick(findSymbol(TS, 'r.ts', 'Queue.publish')), [10, 12]);
  assert.deepEqual(pick(findSymbol(TS, 'r.ts', 'handler')), [15, 17]);
  assert.deepEqual(pick(findSymbol(TS, 'r.tsx', 'API')), [1, 1]);
});

test('non-identifier symbols are exact text, in any file', () => {
  assert.deepEqual(pick(findSymbol(TS, 'r.ts', "fetch('/api/reports'")), [4, 4]);
  assert.deepEqual(pick(findSymbol('a\nCREATE TABLE x (\n', 's.sql', 'CREATE TABLE x')), [2, 2]);
});

test('missing and ambiguous symbols explain themselves', () => {
  assert.throws(() => findSymbol(PY, 'a.py', 'nope'), /not found/);
  assert.throws(() => findSymbol('x\nx\n', 'f.sql', 'x'), /occurs on 2 lines/);
});

function pick(h) { return [h.line, h.end]; }

const ARCH = {
  schema_version: 1,
  diagram_type: 'architecture',
  meta: { title: 'Test' },
  layout: { mode: 'auto' },
  components: ['user', 'web', 'api', 'pay', 'hook', 'queue', 'worker', 'db', 'store', 'mail'].map(id => ({ id, type: 'backend', label: id })),
  boundaries: [{ kind: 'region', label: 'Data', wraps: ['db', 'store'] }, { kind: 'region', label: 'Run', wraps: ['worker', 'queue'] }],
  connections: [
    ['user', 'web', 'emphasis'], ['web', 'api', 'emphasis'], ['api', 'pay', 'emphasis'], ['pay', 'hook', 'security'],
    ['hook', 'queue', 'emphasis'], ['queue', 'worker', 'dashed'], ['worker', 'mail', 'emphasis'], ['mail', 'user', 'emphasis'],
    ['api', 'db'], ['worker', 'db'], ['worker', 'store'],
  ].map(([from, to, variant]) => ({ from, to, ...(variant ? { variant } : {}) })),
};

test('grid candidates place every component once and keep frames contiguous', () => {
  const options = gridCandidates(ARCH);
  assert.equal(options.length, 3);
  for (const { candidate } of options) {
    const cells = candidate.components.map(c => `${c.row},${c.col}`);
    assert.equal(new Set(cells).size, cells.length, 'no two components share a cell');
    for (const b of candidate.boundaries) {
      const rc = b.wraps.map(id => candidate.components.find(c => c.id === id)).map(c => [c.row, c.col]);
      const [r0, c0, r1, c1] = [Math.min(...rc.map(x => x[0])), Math.min(...rc.map(x => x[1])), Math.max(...rc.map(x => x[0])), Math.max(...rc.map(x => x[1]))];
      const intruders = candidate.components.filter(c => !b.wraps.includes(c.id) && c.row >= r0 && c.row <= r1 && c.col >= c0 && c.col <= c1);
      assert.deepEqual(intruders.map(c => c.id), [], `${b.label} frame holds only its members`);
    }
  }
  // The journey through a security hop stays on the main path: user..mail occupy the first band rows.
  const first = options[0].candidate.components.filter(c => ['user', 'web', 'api', 'pay'].includes(c.id));
  assert.ok(first.every(c => c.row === 0));
});

test('layout helpers', () => {
  assert.equal(placementIsAutomatic(ARCH), true);
  assert.equal(placementIsAutomatic({ ...ARCH, layout: { mode: 'grid' } }), false);
  assert.equal(isLayoutFailure([{ code: 'composition/desktop-readability' }]), true);
  assert.equal(isLayoutFailure([{ code: 'schema/required' }]), false);
});

test('MCP server lists its five tools', async () => {
  const child = spawn(process.execPath, [path.join(root, 'server/index.mjs')]);
  const lines = [];
  child.stdout.on('data', d => lines.push(...d.toString().split('\n').filter(Boolean)));
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope' } }) + '\n');
  await new Promise(r => setTimeout(r, 800));
  child.kill();
  const byId = Object.fromEntries(lines.map(l => JSON.parse(l)).map(m => [m.id, m]));
  assert.equal(byId[1].result.serverInfo.name, 'blueprint');
  assert.deepEqual(byId[2].result.tools.map(t => t.name), ['blueprint_guide', 'blueprint_render', 'blueprint_screenshot', 'blueprint_analyze', 'blueprint_drift']);
  assert.ok(byId[3].error);
});

test('render: an everyday workflow outside any repo passes every gate', { skip: !findChrome() && 'no Chrome' , timeout: 300_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blueprint-test-'));
  const example = JSON.parse(fs.readFileSync(path.join(root, 'engine/examples/holiday-planning.workflow.json'), 'utf8'));
  delete example.meta.output;
  fs.writeFileSync(path.join(dir, 'holiday.json'), JSON.stringify(example));
  const r = await render({ candidate: path.join(dir, 'holiday.json') });
  assert.equal(r.ok, true, JSON.stringify(r.diagnostics));
  assert.ok(fs.existsSync(r.html));
  assert.match(r.html, /diagrams\/holiday\/holiday\.html$/);
  fs.rmSync(dir, { recursive: true, force: true });
});
