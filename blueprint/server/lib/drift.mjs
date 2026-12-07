// Which parts of a diagram no longer match the code?
//
// A diagram pins its evidence to one commit. Drift re-reads every cited range at
// that commit and at a newer one (HEAD by default) and sorts each citation into:
//   unchanged · moved (same code, new lines: re-render fixes it) ·
//   changed (the cited code itself changed: re-read it, the box may be wrong) ·
//   missing (file or symbol gone).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { findSymbol, readAt } from './symbols.mjs';
import { git, outputFor, repoRootFor } from './render.mjs';

const hash = s => crypto.createHash('sha256').update(s.replace(/\s+$/gm, '')).digest('hex').slice(0, 12);
const slice = (text, a, b) => text.split('\n').slice(a - 1, (b ?? a)).join('\n');

function owners(candidate) {
  const out = [];
  (function walk(node) {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node.sources)) out.push({ id: node.id ?? node.label ?? '?', label: node.label, sources: node.sources });
    for (const [k, v] of Object.entries(node)) if (k !== 'sources') walk(v);
  })(candidate);
  return out;
}

export function drift({ candidate, repo_root, against = 'HEAD' }) {
  const file = path.resolve(candidate);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  // The author's file may cite symbols; the .resolved.json pins the revision and lines that were rendered.
  const resolvedFile = file.endsWith('.resolved.json') ? file : null;
  const repoRoot = path.resolve(repo_root ?? repoRootFor(file));
  let pinnedRev = data.meta?.repository?.revision;
  let rendered = null;
  if (!resolvedFile) {
    const out = outputFor(file, data, repoRoot).replace(/\.html$/, '.resolved.json');
    if (fs.existsSync(out)) { rendered = JSON.parse(fs.readFileSync(out, 'utf8')); pinnedRev ??= rendered.meta?.repository?.revision; }
  }
  if (!pinnedRev) throw new Error('No pinned revision: render the diagram first (blueprint_render pins HEAD).');
  const target = git(repoRoot, ['rev-parse', against]);
  if (!target) throw new Error(`Cannot resolve ${against}`);

  const renderedSources = new Map(rendered ? owners(rendered).map(o => [o.id, o.sources]) : []);
  const textCache = new Map();
  const read = (f, rev) => {
    const k = `${rev}:${f}`;
    if (!textCache.has(k)) { try { textCache.set(k, readAt(repoRoot, f, rev)); } catch { textCache.set(k, null); } }
    return textCache.get(k);
  };

  const rows = [];
  for (const o of owners(data)) {
    o.sources.forEach((ref, i) => {
      if (!ref?.path) return;
      const pinnedRef = renderedSources.get(o.id)?.[i] ?? ref;
      const old = read(ref.path, pinnedRev);
      const now = read(ref.path, target);
      const row = { component: o.id, path: ref.path, cite: ref.symbol ?? (ref.line ? `${ref.line}-${ref.end_line ?? ref.line}` : 'file') };
      if (now === null) { rows.push({ ...row, status: 'missing', detail: 'file no longer exists' }); return; }
      if (old === null) { rows.push({ ...row, status: 'changed', detail: 'file did not exist at the pinned revision' }); return; }
      if (!ref.symbol && !pinnedRef.line) { rows.push({ ...row, status: old === now ? 'unchanged' : 'changed', detail: old === now ? undefined : 'file changed' }); return; }
      let a, b;
      try {
        if (ref.symbol) { const h = findSymbol(old, ref.path, ref.symbol); a = h.line; b = h.end; }
        else { a = pinnedRef.line; b = pinnedRef.end_line ?? pinnedRef.line; }
      } catch (e) { rows.push({ ...row, status: 'changed', detail: e.message }); return; }
      const before = slice(old, a, b);
      if (ref.symbol) {
        let h;
        try { h = findSymbol(now, ref.path, ref.symbol); } catch (e) { rows.push({ ...row, status: 'missing', detail: e.message }); return; }
        const after = slice(now, h.line, h.end);
        if (hash(after) === hash(before)) rows.push({ ...row, status: h.line === a ? 'unchanged' : 'moved', detail: h.line === a ? undefined : `now lines ${h.line}-${h.end}` });
        else rows.push({ ...row, status: 'changed', detail: `${ref.symbol} body changed (lines ${h.line}-${h.end})` });
        return;
      }
      if (hash(slice(now, a, b)) === hash(before)) { rows.push({ ...row, status: 'unchanged' }); return; }
      // Look for the same block elsewhere in the file.
      const lines = now.split('\n'); const span = b - a + 1; const want = hash(before);
      for (let s = 1; s + span - 1 <= lines.length; s++) {
        if (hash(lines.slice(s - 1, s - 1 + span).join('\n')) === want) { rows.push({ ...row, status: 'moved', detail: `now lines ${s}-${s + span - 1}; cite by symbol to stop this` }); return; }
      }
      rows.push({ ...row, status: 'changed', detail: `lines ${a}-${b} changed` });
    });
  }
  const count = s => rows.filter(r => r.status === s).length;
  return {
    pinned: pinnedRev.slice(0, 10),
    against: `${against} (${target.slice(0, 10)})`,
    summary: { unchanged: count('unchanged'), moved: count('moved'), changed: count('changed'), missing: count('missing') },
    stale: rows.filter(r => r.status !== 'unchanged'),
    next: count('changed') + count('missing')
      ? 'Re-read the changed code, fix the affected boxes and arrows, then blueprint_render (it re-pins HEAD when meta.repository is dropped).'
      : count('moved') ? 'Only line moves: re-render to re-pin.' : 'Diagram matches the code.',
  };
}
