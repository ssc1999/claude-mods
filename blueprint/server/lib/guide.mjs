import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = path.resolve(here, '../../engine');
const TYPES = ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'tree', 'class', 'timeline', 'waterfall'];
const EXAMPLES = {
  architecture: 'web-app.architecture.json', workflow: 'agent-tool-call.workflow.json', sequence: 'cache-miss-request.sequence.json',
  dataflow: 'product-analytics.dataflow.json', lifecycle: 'deployment-release.lifecycle.json', erd: 'orders.erd.json',
  tree: 'payment-platform.tree.json', class: 'payments.class.json', timeline: 'payment-incident.timeline.json', waterfall: 'checkout-request.waterfall.json',
};

function loadSchema(name) { return JSON.parse(fs.readFileSync(path.join(ENGINE, 'schemas', `${name}.schema.json`), 'utf8')); }

/** One line per field: name, enum or type, required marker. Follows local and common $refs one level. */
function fieldList(schema, common) {
  const lines = [];
  const deref = node => {
    if (node?.$ref?.startsWith('common.schema.json#/$defs/')) return common.$defs[node.$ref.split('/').pop()] ?? node;
    if (node?.$ref?.startsWith('#/')) return node.$ref.slice(2).split('/').reduce((o, k) => o?.[k], schema) ?? node;
    return node;
  };
  const describe = n => {
    n = deref(n);
    if (!n) return '?';
    if (n.enum) return n.enum.join(' | ');
    if (n.type === 'array') { const it = deref(n.items); return `array of ${it?.type === 'object' ? 'objects' : describe(it)}`; }
    if (n.anyOf || n.oneOf) return (n.anyOf ?? n.oneOf).map(describe).join(' or ');
    return n.type ?? (n.properties ? 'object' : 'value');
  };
  const section = (title, obj) => {
    obj = deref(obj);
    if (obj?.type === 'array') obj = deref(obj.items);
    if (!obj?.properties) return;
    const req = new Set(obj.required ?? []);
    lines.push(`${title}:`);
    for (const [k, v] of Object.entries(obj.properties)) lines.push(`  ${k}${req.has(k) ? '*' : ''}: ${describe(v)}`);
  };
  const top = deref(schema);
  for (const [k, v] of Object.entries(top.properties ?? {})) {
    if (['schema_version', 'diagram_type'].includes(k)) continue;
    section(k, v);
  }
  return lines.join('\n');
}

export function guide({ type, schema = false } = {}) {
  const text = fs.readFileSync(path.join(here, '../guide.md'), 'utf8');
  if (!type) return { guide: text };
  if (!TYPES.includes(type)) throw new Error(`type must be one of ${TYPES.join(', ')}`);
  const s = loadSchema(type);
  const common = loadSchema('common');
  const out = {
    type,
    fields: `${fieldList(s, common)}\n(* = required; blueprint_render fills meta.output and meta.repository, leave them out)`,
    example: JSON.parse(fs.readFileSync(path.join(ENGINE, 'examples', EXAMPLES[type]), 'utf8')),
    example_note: 'The example shows field shape only. Do not copy its facts, coordinates, viewBox or subtitle.',
  };
  if (type !== 'architecture') out.type_rules = 'See engine/references/authoring-defaults.md, section "Presentation and modes", for this type\'s layout rules.';
  if (schema) out.schema = s;
  return out;
}
