// Resolve `{ path, symbol }` source references to `{ path, line, end_line }`.
//
// Archify pins evidence to line ranges, which go stale with every edit above
// them. Blueprint lets a diagram cite a function, class, method or constant by
// name and resolves the range at render time, from the bytes at the pinned
// revision, so the engine still verifies exact committed lines.

import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
let ts = null;
function typescript() {
  if (!ts) ts = require(path.join(here, '../../engine/modules/code-analysis/vendor/typescript.cjs'));
  return ts;
}

const PY_SCRIPT = String.raw`
import ast, json, sys
src = sys.stdin.read()
out = []
try:
    tree = ast.parse(src)
except SyntaxError as e:
    print(json.dumps({"error": "syntax error line %s" % e.lineno})); sys.exit(0)
def walk(node, prefix):
    for child in ast.iter_child_nodes(node):
        if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            name = prefix + child.name
            start = min([d.lineno for d in child.decorator_list] + [child.lineno])
            out.append([name, child.lineno, child.end_lineno, start])
            walk(child, name + ".")
        elif isinstance(child, (ast.Assign, ast.AnnAssign)) and prefix == "":
            targets = child.targets if isinstance(child, ast.Assign) else [child.target]
            for t in targets:
                if isinstance(t, ast.Name):
                    out.append([t.id, child.lineno, child.end_lineno, child.lineno])
walk(tree, "")
print(json.dumps({"symbols": out}))
`;

function pythonSymbols(text) {
  const raw = execFileSync('python3', ['-I', '-c', PY_SCRIPT], { input: text, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const parsed = JSON.parse(raw);
  if (parsed.error) throw new Error(parsed.error);
  return parsed.symbols.map(([name, line, end]) => ({ name, line, end }));
}

function tsSymbols(text, file) {
  const t = typescript();
  const kind = /\.(tsx|jsx)$/.test(file) ? t.ScriptKind.TSX : /\.m?js$|\.cjs$/.test(file) ? t.ScriptKind.JS : t.ScriptKind.TS;
  const sf = t.createSourceFile(file, text, t.ScriptTarget.Latest, true, kind);
  const out = [];
  const lineOf = pos => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const add = (name, node) => out.push({ name, line: lineOf(node.getStart(sf)), end: lineOf(node.end) });
  const nameOf = n => (n && (t.isIdentifier(n) || t.isStringLiteral(n) || t.isPrivateIdentifier?.(n)) ? n.text : null);
  function visit(node, prefix) {
    if (t.isFunctionDeclaration(node) || t.isClassDeclaration(node) || t.isInterfaceDeclaration(node)
      || t.isTypeAliasDeclaration(node) || t.isEnumDeclaration(node) || t.isModuleDeclaration(node)) {
      const n = nameOf(node.name);
      if (n) { add(prefix + n, node); t.forEachChild(node, c => visit(c, prefix + n + '.')); return; }
    }
    if ((t.isMethodDeclaration(node) || t.isPropertyDeclaration(node) || t.isGetAccessor(node) || t.isSetAccessor(node)
      || t.isPropertyAssignment(node)) && nameOf(node.name)) {
      const n = nameOf(node.name);
      add(prefix + n, node);
      t.forEachChild(node, c => visit(c, prefix + n + '.'));
      return;
    }
    if (t.isVariableStatement(node)) {
      for (const d of node.declarationList.declarations) {
        const n = nameOf(d.name);
        if (n) {
          // Range covers the whole statement so `export const x = () => {…}` includes its body.
          out.push({ name: prefix + n, line: lineOf(node.getStart(sf)), end: lineOf(node.end) });
          if (d.initializer) t.forEachChild(d.initializer, c => visit(c, prefix + n + '.'));
        }
      }
      return;
    }
    t.forEachChild(node, c => visit(c, prefix));
  }
  visit(sf, '');
  return out;
}

function textSymbols(text, symbol) {
  const lines = text.split('\n');
  const hits = [];
  lines.forEach((l, i) => { if (l.includes(symbol)) hits.push({ name: symbol, line: i + 1, end: i + 1 }); });
  return hits;
}

export function symbolsIn(text, file) {
  if (/\.py$/.test(file)) return pythonSymbols(text);
  if (/\.(m?[jt]sx?|cjs|cts|mts)$/.test(file)) return tsSymbols(text, file);
  return null; // no parser: callers fall back to a text search
}

/** Find one symbol. Exact qualified name first, then a unique last-segment match. */
export function findSymbol(text, file, symbol) {
  // Anything that is not a (dotted) identifier is an exact text citation, in any file.
  const all = /^[\w$]+(\.[\w$#]+)*$/.test(symbol) ? symbolsIn(text, file) : null;
  if (all === null) {
    const hits = textSymbols(text, symbol);
    if (hits.length === 1) return hits[0];
    if (!hits.length) throw new Error(`text "${symbol}" not found in ${file}`);
    throw new Error(`text "${symbol}" occurs on ${hits.length} lines of ${file} (${hits.slice(0, 5).map(h => h.line).join(', ')}); cite a more specific string or a line`);
  }
  const exact = all.filter(s => s.name === symbol);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) throw new Error(`symbol "${symbol}" is defined ${exact.length} times in ${file} (lines ${exact.map(s => s.line).join(', ')})`);
  const tail = all.filter(s => s.name.split('.').pop() === symbol);
  if (tail.length === 1) return tail[0];
  if (tail.length > 1) throw new Error(`symbol "${symbol}" is ambiguous in ${file}: ${tail.map(s => s.name).join(', ')}`);
  const near = all.map(s => s.name).filter(n => n.toLowerCase().includes(symbol.toLowerCase().split('.').pop())).slice(0, 6);
  throw new Error(`symbol "${symbol}" not found in ${file}${near.length ? `; similar: ${near.join(', ')}` : ''}`);
}

/** File text at a revision (or the working tree when revision is null). */
export function readAt(repoRoot, file, revision) {
  if (!revision) return execFileSync('cat', [path.join(repoRoot, file)], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return execFileSync('git', ['-C', repoRoot, 'show', `${revision}:${file}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/**
 * Walk every `sources` array in a candidate and resolve symbol references in place.
 * Returns { resolved: n, errors: [{ where, message }] }.
 */
export function resolveCandidateSymbols(candidate, repoRoot, revision) {
  const cache = new Map();
  const errors = [];
  let resolved = 0;
  const text = file => {
    if (!cache.has(file)) cache.set(file, readAt(repoRoot, file, revision));
    return cache.get(file);
  };
  function fix(list, where) {
    for (const ref of list) {
      if (!ref || typeof ref !== 'object' || !ref.symbol) continue;
      try {
        const hit = findSymbol(text(ref.path), ref.path, ref.symbol);
        ref.line = hit.line;
        ref.end_line = hit.end;
        if (!ref.label) ref.label = ref.symbol.slice(0, 48);
        delete ref.symbol;
        resolved += 1;
      } catch (e) {
        errors.push({ where, path: ref.path, symbol: ref.symbol, message: String(e.message || e).split('\n')[0] });
      }
    }
  }
  (function walk(node, where) {
    if (Array.isArray(node)) { node.forEach((v, i) => walk(v, `${where}[${i}]`)); return; }
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      const at = `${where}/${k}`;
      if (k === 'sources' && Array.isArray(v)) fix(v, node.id ? `${node.id}` : at);
      else walk(v, at);
    }
  })(candidate, '');
  return { resolved, errors };
}
