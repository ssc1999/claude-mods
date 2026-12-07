// Grid placements to try when Archify's automatic architecture layout fails a
// readability gate (usually: canvas too wide, so text shrinks below 6px).
//
// The main path snakes left-to-right then right-to-left over even rows, so each
// step stays next to the one before it. Branches (stores, providers, side
// services) go in the odd row right below or above the main-path node they
// connect to, which keeps their edge one short straight segment.

function mainPath(components, connections) {
  const ids = components.map(c => c.id);
  const out = new Map(ids.map(id => [id, []]));
  const indeg = new Map(ids.map(id => [id, 0]));
  for (const e of connections) {
    if (!out.has(e.from) || !out.has(e.to)) continue;
    out.get(e.from).push(e);
    indeg.set(e.to, indeg.get(e.to) + 1);
  }
  const weight = e => (e.variant === 'emphasis' ? 0 : 1);
  for (const list of out.values()) list.sort((a, b) => weight(a) - weight(b));
  const type = new Map(components.map(c => [c.id, c.type]));
  // Start where the journey starts: an external actor with outgoing emphasis, else a zero in-degree node.
  const starts = ids.filter(id => out.get(id).some(e => e.variant === 'emphasis'));
  const start = starts.find(id => type.get(id) === 'external' && indeg.get(id) === 0)
    ?? starts.find(id => indeg.get(id) === 0) ?? starts[0] ?? ids[0];
  // Longest chain from the start, scored by nodes plus a bonus per emphasis edge, so the
  // journey keeps going through security/dashed hops. Exhaustive DFS on small graphs, greedy otherwise.
  let best = [start]; let bestScore = 1;
  const exhaustive = ids.length <= 24;
  let budget = 200000;
  (function dfs(id, pathSoFar, seen, score) {
    if (score > bestScore) { best = pathSoFar.slice(); bestScore = score; }
    if (--budget < 0) return;
    const next = out.get(id).filter(e => !seen.has(e.to));
    for (const e of exhaustive ? next : next.slice(0, 1)) {
      seen.add(e.to); pathSoFar.push(e.to);
      dfs(e.to, pathSoFar, seen, score + 1 + (e.variant === 'emphasis' ? 0.5 : 0));
      pathSoFar.pop(); seen.delete(e.to);
    }
  })(start, [start], new Set([start]), 1);
  return best;
}

// Frames (boundaries) are drawn around all their members; a non-member inside the
// frame fails the engine's check. Pull members together, then move intruders out.
function repairBoundaries(cell, boundaries, neighbors, cols) {
  if (!boundaries.length) return;
  const key = ([r, c]) => `${r},${c}`;
  const occupied = () => new Map([...cell].map(([id, rc]) => [key(rc), id]));
  const bbox = ids => {
    const rcs = ids.filter(id => cell.has(id)).map(id => cell.get(id));
    return [Math.min(...rcs.map(x => x[0])), Math.min(...rcs.map(x => x[1])), Math.max(...rcs.map(x => x[0])), Math.max(...rcs.map(x => x[1]))];
  };
  const inside = ([r, c], [r0, c0, r1, c1]) => r >= r0 && r <= r1 && c >= c0 && c <= c1;
  const memberOf = new Map();
  for (const b of boundaries) for (const id of b.wraps) (memberOf.get(id) ?? memberOf.set(id, new Set()).get(id)).add(b);
  const freeCells = (maxRow) => {
    const occ = occupied(); const out = [];
    for (let r = 0; r <= maxRow; r++) for (let c = 0; c < cols; c++) if (!occ.has(key([r, c]))) out.push([r, c]);
    return out;
  };
  const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
  const maxRow = () => Math.max(...[...cell.values()].map(x => x[0])) + 2;
  const blocked = (rc, id) => boundaries.some(b => !b.wraps.includes(id) && b.wraps.some(m => cell.has(m)) && inside(rc, bbox(b.wraps)));

  // 1. Compact each frame: grow a cluster from its member with the most placed neighbors.
  for (const b of boundaries) {
    const members = b.wraps.filter(id => cell.has(id));
    if (members.length < 2) continue;
    const cluster = [members[0]];
    for (const id of members.slice(1)) {
      const adjacent = cluster.some(m => dist(cell.get(m), cell.get(id)) === 1);
      if (adjacent) { cluster.push(id); continue; }
      const spots = freeCells(maxRow())
        .filter(rc => cluster.some(m => dist(cell.get(m), rc) === 1))
        .sort((a, b2) => {
          const score = rc => Math.min(...[...neighbors.get(id)].filter(n => cell.has(n)).map(n => dist(cell.get(n), rc)), 99);
          return score(a) - score(b2);
        });
      if (spots.length) cell.set(id, spots[0]);
      cluster.push(id);
    }
  }
  // 2. Evict non-members from each frame's box.
  for (let round = 0; round < 6; round++) {
    let moved = false;
    for (const b of boundaries) {
      if (b.wraps.filter(id => cell.has(id)).length === 0) continue;
      const box = bbox(b.wraps);
      for (const [id, rc] of [...cell]) {
        if (b.wraps.includes(id) || !inside(rc, box)) continue;
        if ([...(memberOf.get(id) ?? [])].some(other => other !== b && other.wraps.some(m => b.wraps.includes(m)))) continue; // nested
        const anchors = [...neighbors.get(id)].filter(n => cell.has(n)).map(n => cell.get(n));
        const spots = freeCells(maxRow()).filter(s => !blocked(s, id))
          .sort((a, c) => Math.min(...anchors.map(x => dist(x, a)), 99) - Math.min(...anchors.map(x => dist(x, c)), 99));
        if (spots.length) { cell.set(id, spots[0]); moved = true; }
      }
    }
    if (!moved) break;
  }
}

export function gridCandidates(arch) {
  const components = arch.components ?? [];
  const connections = arch.connections ?? [];
  if (components.length < 3) return [];
  const main = mainPath(components, connections);
  const neighbors = new Map(components.map(c => [c.id, new Set()]));
  for (const e of connections) {
    neighbors.get(e.from)?.add(e.to);
    neighbors.get(e.to)?.add(e.from);
  }
  const results = [];
  for (const cols of [4, 3, 5]) {
    const cell = new Map();
    const taken = new Set();
    const key = (r, c) => `${r},${c}`;
    main.forEach((id, i) => {
      const band = Math.floor(i / cols);
      const k = i % cols;
      const col = band % 2 === 0 ? k : cols - 1 - k;
      const row = band * 2;
      cell.set(id, [row, col]); taken.add(key(row, col));
    });
    // Columns where the snake turns use the odd row between bands: keep them free.
    const maxBand = Math.floor((main.length - 1) / cols);
    for (let b = 0; b < maxBand; b++) taken.add(key(b * 2 + 1, b % 2 === 0 ? cols - 1 : 0));
    const rest = components.map(c => c.id).filter(id => !cell.has(id));
    // Place nodes whose neighbors are already placed first, so chains of branches stay together.
    let pending = rest.slice();
    let guard = 0;
    while (pending.length && guard++ < 1000) {
      const id = pending.find(x => [...neighbors.get(x)].some(n => cell.has(n))) ?? pending[0];
      pending = pending.filter(x => x !== id);
      const anchors = [...neighbors.get(id)].filter(n => cell.has(n)).map(n => cell.get(n));
      const options = [];
      for (const [r, c] of anchors.length ? anchors : [[0, 0]]) {
        options.push([r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1], [r + 1, c + 1], [r + 1, c - 1], [r + 2, c]);
      }
      let spot = options.find(([r, c]) => r >= 0 && c >= 0 && c < cols && !taken.has(key(r, c)));
      if (!spot) {
        for (let r = 0; !spot; r++) for (let c = 0; c < cols && !spot; c++) if (!taken.has(key(r, c))) spot = [r, c];
      }
      cell.set(id, spot); taken.add(key(...spot));
    }
    repairBoundaries(cell, arch.boundaries ?? [], neighbors, cols);
    // Drop empty rows.
    const rows = [...new Set([...cell.values()].map(([r]) => r))].sort((a, b) => a - b);
    const remap = new Map(rows.map((r, i) => [r, i]));
    const placed = structuredClone(arch);
    placed.layout = { mode: 'grid', cols, cellW: 170, cellH: 64, gapX: 120, gapY: 76 };
    for (const c of placed.components) {
      const [r, col] = cell.get(c.id);
      c.row = remap.get(r); c.col = col;
      delete c.pos; delete c.size;
    }
    results.push({ label: `grid ${cols} columns`, candidate: placed });
  }
  return results;
}

/** True when the author left placement to the renderer, so Blueprint may try grids. */
export function placementIsAutomatic(arch) {
  if (arch.diagram_type !== 'architecture') return false;
  if (arch.layout && arch.layout.mode !== 'auto') return false;
  return !(arch.components ?? []).some(c => c.pos || c.row !== undefined || c.col !== undefined);
}

const LAYOUT_CODES = /^(composition\/|architecture\/(route|overlap|crossing|label|frame|boundary)|layout\/|browser\/(overflow|readability))/;
export function isLayoutFailure(diagnostics = []) {
  return diagnostics.length > 0 && diagnostics.every(d => LAYOUT_CODES.test(d.code ?? ''));
}
