// Architecture Diagnosis over every language the repo uses, in one call.
// Archify analyses one adapter per run; Blueprint counts tracked files per
// language, runs one prepare per language in parallel and merges the result.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ENGINE, git } from './render.mjs';

const LANGS = {
  py: /\.py$/, ts: /\.(m?[jt]sx?|cjs|cts|mts)$/, java: /\.java$/, go: /\.go$/, rust: /\.rs$/, c: /\.[ch]$/, cpp: /\.(cc|cpp|cxx|hpp|hh)$/,
};
const SKIP = /(^|\/)(node_modules|dist|build|vendor|\.venv|venv|__pycache__|_archive|tests?|__tests__)\//;

export function detectLanguages(repoRoot, minFiles = 10) {
  const files = (git(repoRoot, ['ls-files']) ?? '').split('\n').filter(f => f && !SKIP.test(f));
  const counts = {};
  for (const f of files) for (const [lang, re] of Object.entries(LANGS)) if (re.test(f)) counts[lang] = (counts[lang] ?? 0) + 1;
  return Object.entries(counts).filter(([, n]) => n >= minFiles).sort((a, b) => b[1] - a[1]).map(([lang, files]) => ({ lang, files }));
}

function prepare({ repoRoot, lang, out, ir, locale }) {
  const args = [ENGINE, 'code-analysis', 'prepare', repoRoot, '--out', out, '--language', lang, '--locale', locale];
  if (ir) args.push('--ir', ir);
  const t0 = Date.now();
  return new Promise(resolve => execFile(process.execPath, args, { cwd: repoRoot, maxBuffer: 64 * 1024 * 1024, timeout: 900_000 }, (err, stdout, stderr) => {
    let r = null;
    try { r = JSON.parse(stdout.trim().split('\n').pop()); } catch { /* fallthrough */ }
    resolve({ lang, seconds: Math.round((Date.now() - t0) / 100) / 10, receipt: r, error: r ? null : (stderr || stdout || String(err)).slice(0, 1500) });
  }));
}

export async function analyze({ repo_root, diagram, languages, out, locale = 'en' }) {
  const repoRoot = path.resolve(repo_root ?? '.');
  const langs = languages?.length ? languages.map(lang => ({ lang })) : detectLanguages(repoRoot);
  if (!langs.length) throw new Error('No supported source language with 10+ tracked files.');
  const base = path.resolve(repoRoot, out ?? (fs.existsSync(path.join(repoRoot, 'docs')) ? 'docs/diagrams/analysis' : 'diagrams/analysis'));
  // A diagram given as the author's candidate is resolved first by blueprint_render; use its .resolved.json.
  let ir = diagram ? path.resolve(diagram) : null;
  if (ir && !ir.endsWith('.resolved.json')) {
    const sibling = ir.replace(/\.json$/, '.resolved.json');
    if (fs.existsSync(sibling)) ir = sibling;
  }
  const runs = await Promise.all(langs.map(({ lang }) => prepare({ repoRoot, lang, out: path.join(base, lang), ir, locale })));
  return {
    languages: runs.map(r => {
      const s = r.receipt?.summary;
      if (!s) return { lang: r.lang, ok: false, error: r.error ?? JSON.stringify(r.receipt?.diagnostics ?? '').slice(0, 1500) };
      return {
        lang: r.lang,
        ok: true,
        seconds: r.seconds,
        html: r.receipt.html,
        files: s.coverage?.files?.analyzed,
        findings: s.counts,
        top: (s.leads ?? []).map(l => ({ rule: l.code, where: l.where, what: l.message.split('. ')[0] })),
        unmapped_modules: s.coverage?.unmappedModules,
        ambiguous_modules: s.coverage?.ambiguousModules?.map(m => `${m.id} → ${m.components.join(', ')}`),
      };
    }),
    note: 'Findings are static structure signals, not proof of runtime bugs. Each html opens offline.',
  };
}
