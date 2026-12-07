import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveCandidateSymbols } from './symbols.mjs';
import { gridCandidates, isLayoutFailure, placementIsAutomatic } from './layout.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ENGINE = path.resolve(here, '../../engine/bin/archify.mjs');

export function git(repoRoot, args) {
  try { return execFileSync('git', ['-C', repoRoot, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
}

export function repoRootFor(start) {
  return git(fs.statSync(start).isDirectory() ? start : path.dirname(start), ['rev-parse', '--show-toplevel']);
}

/** Credential-free origin + HEAD, in the shape Archify's meta.repository expects. */
export function repositoryMeta(repoRoot) {
  const revision = git(repoRoot, ['rev-parse', 'HEAD']);
  let url = git(repoRoot, ['remote', 'get-url', 'origin']);
  if (!revision || !url) return null;
  url = url.replace(/^(https?:\/\/)[^@/]*@/, '$1');
  const web = /^https:\/\/(github\.com|gitlab\.com|gitee\.com)\//.exec(url);
  const meta = { url, revision, link_mode: web ? 'web' : 'local-only' };
  if (web) meta.provider = web[1].split('.')[0];
  else if (/^git@github\.com:/.test(url)) meta.provider = 'github';
  return meta;
}

function slugify(s) {
  return String(s || 'diagram').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'diagram';
}

/** Where a candidate renders: explicit output, then meta.output, then docs/diagrams/<slug>/<slug>.html. */
export function outputFor(candidatePath, candidate, repoRoot, explicit) {
  const base = path.basename(candidatePath, '.json');
  const slug = slugify(base === 'candidate' ? candidate.meta?.title : base);
  const defaultDir = fs.existsSync(path.join(repoRoot, 'docs')) ? 'docs/diagrams' : 'diagrams';
  return path.resolve(repoRoot, explicit ?? candidate.meta?.output ?? `${defaultDir}/${slug}/${slug}.html`);
}

function citedPaths(node, acc = new Set()) {
  if (Array.isArray(node)) node.forEach(v => citedPaths(v, acc));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'sources' && Array.isArray(v)) v.forEach(r => r?.path && acc.add(r.path));
      else citedPaths(v, acc);
    }
  }
  return acc;
}

function runFinalize({ type, input, output, repoRoot, quality, outDir, withRepo }) {
  const args = [ENGINE, 'finalize', type, input, output];
  if (withRepo) args.push('--repo-root', repoRoot);
  args.push('--quality', quality, '--json', '--no-update-notice');
  if (outDir) args.push('--out-dir', outDir);
  return new Promise(resolve => {
    execFile(process.execPath, args, { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024, timeout: 600_000 }, (err, stdout, stderr) => {
      let receipt = null;
      try { receipt = JSON.parse(stdout.trim().split('\n').filter(Boolean).pop()); } catch { /* not JSON */ }
      if (!receipt) receipt = { ok: false, status: 'error', diagnostics: [{ code: 'blueprint/engine-output', message: (stderr || stdout || String(err)).slice(0, 2000) }] };
      resolve(receipt);
    });
  });
}

function compactReview(r) {
  if (!r) return undefined;
  const crossings = (r.affectedRoutes?.crossings ?? []).map(c => `${c.left?.id} × ${c.right?.id}`);
  const detours = (r.affectedRoutes?.detours ?? []).map(d => d.id ?? d.relationship?.id).filter(Boolean);
  return { action: r.action, reason: r.reason, crossings: crossings.length ? crossings : undefined, detours: detours.length ? detours : undefined };
}

function compactDiagnostics(list = []) {
  return list.slice(0, 8).map(d => ({
    code: d.code,
    message: d.message,
    subject: d.subject && Object.keys(d.subject).length ? d.subject : undefined,
    fix: d.supportedFixes?.[0],
  }));
}

/**
 * Render a candidate JSON to a checked HTML diagram.
 * @param {{candidate: string, repo_root?: string, output?: string, quality?: string, auto_layout?: boolean, pin_repository?: boolean}} p
 */
export async function render(p) {
  const candidatePath = path.resolve(p.candidate);
  if (!fs.existsSync(candidatePath)) throw new Error(`candidate not found: ${candidatePath}`);
  const repoRoot = path.resolve(p.repo_root ?? repoRootFor(candidatePath) ?? path.dirname(candidatePath));
  const raw = fs.readFileSync(candidatePath, 'utf8');
  const warnings = [];
  const auto = {};

  // Explainers are Markdown: hand them to the engine unchanged.
  if (candidatePath.endsWith('.md')) {
    const output = path.resolve(repoRoot, p.output ?? `docs/diagrams/${slugify(path.basename(candidatePath, '.archify.md'))}.html`);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const receipt = await new Promise(resolve => execFile(process.execPath, [ENGINE, 'finalize', 'explainer', candidatePath, output, '--json'], { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024 }, (e, so, se) => {
      try { resolve(JSON.parse(so.trim().split('\n').pop())); } catch { resolve({ ok: false, diagnostics: [{ code: 'blueprint/engine-output', message: (se || so).slice(0, 2000) }] }); }
    }));
    return { ok: !!receipt.ok, html: output, type: 'explainer', diagnostics: compactDiagnostics(receipt.diagnostics), receipt: receipt.evidence?.summaryReceipt };
  }

  const candidate = JSON.parse(raw);
  const type = p.type ?? candidate.diagram_type;
  if (!type) throw new Error('candidate has no diagram_type');
  candidate.meta ??= {};
  const cited = [...citedPaths(candidate)];

  // 1. Pin the repository when the diagram cites code and does not pin it itself.
  const isGit = !!git(repoRoot, ['rev-parse', '--git-dir']);
  if (cited.length && isGit && !candidate.meta.repository && p.pin_repository !== false) {
    const meta = repositoryMeta(repoRoot);
    if (meta) { candidate.meta.repository = meta; auto.repository = `pinned ${meta.revision.slice(0, 10)} (${meta.link_mode})`; }
  }
  const revision = candidate.meta.repository?.revision ?? null;
  if (revision && cited.length) {
    const dirty = git(repoRoot, ['status', '--porcelain', '--', ...cited]);
    if (dirty) warnings.push(`Cited files have uncommitted changes; evidence is checked against ${revision.slice(0, 10)}, not your working tree: ${dirty.split('\n').map(l => l.slice(3)).join(', ')}`);
    const head = git(repoRoot, ['rev-parse', 'HEAD']);
    if (head && head !== revision) warnings.push(`meta.repository.revision is ${revision.slice(0, 10)} but HEAD is ${head.slice(0, 10)}; drop meta.repository to re-pin to HEAD.`);
  }

  // 2. Resolve symbol citations to line ranges at the pinned revision.
  const sym = resolveCandidateSymbols(candidate, repoRoot, revision);
  if (sym.resolved) auto.symbols = `${sym.resolved} symbol citations resolved to lines`;
  if (sym.errors.length) {
    return { ok: false, stage: 'symbols', type, diagnostics: sym.errors.map(e => ({ code: 'blueprint/symbol', message: `${e.where}: ${e.message}` })), warnings };
  }

  // 3. Output where people (and the app's browser pane) can open it: never a dot folder.
  const output = outputFor(candidatePath, candidate, repoRoot, p.output);
  if (path.relative(repoRoot, output).startsWith('..')) {
    return { ok: false, stage: 'output', type, diagnostics: [{ code: 'blueprint/output-outside-repo', message: `The engine writes only inside repo_root (${repoRoot}); ${output} is outside. Use a path under it.` }] };
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  candidate.meta.output = path.relative(repoRoot, output).split(path.sep).join('/');
  candidate.meta.quality_profile ??= 'showcase';
  const quality = p.quality ?? candidate.meta.quality_profile;
  const stem = output.replace(/\.html$/, '');
  const resolvedPath = `${stem}.resolved.json`;
  fs.writeFileSync(resolvedPath, JSON.stringify(candidate, null, 2) + '\n');

  // 4. Finalize. For an automatic architecture, Blueprint also tries grid placements when the
  //    automatic layout fails on layout grounds or passes with crossing arrows, and keeps the
  //    passing layout with the fewest crossings.
  const crossings = r => r?.visualReviewRecommendation?.signals?.resolvedCrossovers ?? 0;
  // Browser evidence of every run goes to its own folder; Blueprint owns <stem>.runs and clears it.
  const runs = `${stem}.runs`;
  fs.rmSync(runs, { recursive: true, force: true });
  let receipt = await runFinalize({ type, input: resolvedPath, output, repoRoot, quality, withRepo: !!revision, outDir: path.join(runs, 'auto') });
  const attempts = [{ layout: 'auto', ok: !!receipt.ok, crossings: crossings(receipt), codes: (receipt.diagnostics ?? []).map(d => d.code) }];
  const wantsGrid = !receipt.ok ? isLayoutFailure(receipt.diagnostics) : crossings(receipt) > 0;
  if (p.auto_layout !== false && placementIsAutomatic(candidate) && wantsGrid) {
    let best = receipt.ok ? { input: resolvedPath, label: 'auto', crossings: crossings(receipt) } : null;
    let n = 0;
    for (const option of gridCandidates(candidate)) {
      n += 1;
      const tryPath = path.join(runs, `grid-${n}.json`);
      fs.mkdirSync(runs, { recursive: true });
      fs.writeFileSync(tryPath, JSON.stringify(option.candidate, null, 2) + '\n');
      const r = await runFinalize({ type, input: tryPath, output, repoRoot, quality, withRepo: !!revision, outDir: path.join(runs, `grid-${n}`) });
      attempts.push({ layout: option.label, ok: !!r.ok, crossings: crossings(r), codes: (r.diagnostics ?? []).map(d => d.code) });
      if (r.ok && (!best || crossings(r) < best.crossings)) best = { input: tryPath, label: option.label, crossings: crossings(r) };
      if (best?.crossings === 0) break;
    }
    if (best) {
      // Each attempt rewrote the output; render the winner last so the html on disk is the one reported.
      receipt = await runFinalize({ type, input: best.input, output, repoRoot, quality, withRepo: !!revision, outDir: path.join(runs, 'final') });
      if (best.input !== resolvedPath) {
        fs.copyFileSync(best.input, `${stem}.placed.json`);
        auto.layout = `${attempts[0].ok ? `automatic layout passed with ${attempts[0].crossings} crossing(s)` : `automatic layout failed (${attempts[0].codes.join(', ')})`}; ${best.label} chosen with ${best.crossings}. Its placement is saved as ${path.basename(stem)}.placed.json: copy its layout and row/col into the candidate to keep it.`;
      } else auto.layout = `kept the automatic layout (${best.crossings} crossing(s)); no grid placement did better`;
    } else auto.layout = `automatic layout and ${n} grid placements failed; place components with row/col (layout.mode "grid") yourself`;
  }

  const result = {
    ok: !!receipt.ok,
    type,
    html: receipt.ok ? output : undefined,
    gates: receipt.gates,
    failed_stage: receipt.failedStage,
    diagnostics: compactDiagnostics(receipt.diagnostics),
    repository_references: receipt.repositoryReferences,
    automatic: Object.keys(auto).length ? auto : undefined,
    attempts: attempts.length > 1 ? attempts : undefined,
    warnings: warnings.length ? warnings : undefined,
    review: compactReview(receipt.visualReviewRecommendation ?? receipt.layoutReviewRecommendation),
    receipt: receipt.evidence?.summaryReceipt,
    next: receipt.ok
      ? 'Call blueprint_screenshot on the html to look at it before handing it over.'
      : 'Edit the candidate (not the .resolved.json) to apply each fix, then call blueprint_render again.',
  };
  return JSON.parse(JSON.stringify(result));
}
