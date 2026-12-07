#!/usr/bin/env node
// Blueprint MCP server: stdio JSON-RPC, no dependencies.
// Tools: blueprint_guide · blueprint_render · blueprint_screenshot · blueprint_analyze · blueprint_drift

import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guide } from './lib/guide.mjs';
import { render } from './lib/render.mjs';
import { screenshot } from './lib/screenshot.mjs';
import { analyze } from './lib/analyze.mjs';
import { drift } from './lib/drift.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(here, '../.claude-plugin/plugin.json'), 'utf8')).version;

const TYPES = ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'tree', 'class', 'timeline', 'waterfall'];

export const TOOLS = [
  {
    name: 'blueprint_guide',
    description: 'How to write a Blueprint diagram. With no type: the authoring guide (types, the render loop, citing code by symbol, composition rules). With a type: its field list and a shape example. Call before writing a first candidate.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: TYPES, description: 'Diagram type to get fields and an example for.' },
        schema: { type: 'boolean', description: 'Also return the full JSON schema (large). Only when a field is unclear.' },
      },
    },
    handler: guide,
  },
  {
    name: 'blueprint_render',
    description: 'Render a candidate JSON file to a checked interactive HTML diagram. Pins the git repo, resolves {path, symbol} citations to lines, runs schema, delivery, strict and real-browser checks, and retries grid layouts when an automatic architecture layout fails on width or crossings. Returns ok, the html path and compact diagnostics with fixes.',
    inputSchema: {
      type: 'object',
      required: ['candidate'],
      properties: {
        candidate: { type: 'string', description: 'Path to the candidate JSON (or an explainer .archify.md).' },
        repo_root: { type: 'string', description: 'Repository root. Default: the git root containing the candidate.' },
        output: { type: 'string', description: 'HTML path, relative to repo_root. Default docs/diagrams/<slug>/<slug>.html (diagrams/ when there is no docs/).' },
        quality: { type: 'string', enum: ['showcase', 'standard'], description: 'showcase (default) or standard for dense ERDs.' },
        auto_layout: { type: 'boolean', description: 'Try grid placements when automatic layout fails. Default true.' },
        pin_repository: { type: 'boolean', description: 'Pin origin + HEAD when the candidate cites code. Default true.' },
      },
    },
    handler: render,
  },
  {
    name: 'blueprint_screenshot',
    description: 'PNG of a rendered diagram via headless Chrome/Chromium. Read the returned png to look at the diagram before handing it over.',
    inputSchema: {
      type: 'object',
      required: ['html'],
      properties: {
        html: { type: 'string' },
        theme: { type: 'string', enum: ['dark', 'light'] },
        width: { type: 'number' },
        height: { type: 'number' },
        output: { type: 'string', description: 'PNG path. Default next to the html.' },
      },
    },
    handler: screenshot,
  },
  {
    name: 'blueprint_analyze',
    description: 'Architecture Diagnosis of a repository: import cycles, coupling hubs, concentration, complex functions. Detects every language with 10+ tracked files and runs them in parallel. With a diagram, findings are drawn on its components. Returns per-language counts, top findings and offline HTML pages.',
    inputSchema: {
      type: 'object',
      properties: {
        repo_root: { type: 'string', description: 'Default: current directory.' },
        diagram: { type: 'string', description: 'A rendered architecture candidate (its .resolved.json is used).' },
        languages: { type: 'array', items: { type: 'string', enum: ['py', 'ts', 'java', 'go', 'rust', 'c', 'cpp'] } },
        out: { type: 'string', description: 'Output folder. Default docs/diagrams/analysis.' },
        locale: { type: 'string', enum: ['en', 'zh-CN'] },
      },
    },
    handler: analyze,
  },
  {
    name: 'blueprint_drift',
    description: 'Which parts of a diagram no longer match the code: re-reads every cited range at the pinned commit and at HEAD (or another ref) and reports each as unchanged, moved, changed or missing.',
    inputSchema: {
      type: 'object',
      required: ['candidate'],
      properties: {
        candidate: { type: 'string', description: 'The candidate JSON (or its .resolved.json).' },
        repo_root: { type: 'string' },
        against: { type: 'string', description: 'Git ref to compare with. Default HEAD.' },
      },
    },
    handler: drift,
  },
];

const send = msg => process.stdout.write(JSON.stringify(msg) + '\n');
const result = (id, r) => send({ jsonrpc: '2.0', id, result: r });
const error = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(msg) {
  const { id, method, params } = msg;
  if (id === undefined) return; // notifications
  switch (method) {
    case 'initialize':
      return result(id, {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'blueprint', version: VERSION },
        instructions: 'Blueprint renders checked, interactive HTML diagrams (architecture, workflow, sequence, dataflow, lifecycle, ERD, tree, class, timeline, waterfall) and diagnoses repositories. Start with blueprint_guide, write a candidate JSON, then blueprint_render and blueprint_screenshot.',
      });
    case 'ping':
      return result(id, {});
    case 'tools/list':
      return result(id, { tools: TOOLS.map(({ handler, ...t }) => t) });
    case 'tools/call': {
      const tool = TOOLS.find(t => t.name === params?.name);
      if (!tool) return error(id, -32602, `Unknown tool: ${params?.name}`);
      try {
        const out = await tool.handler(params.arguments ?? {});
        const failed = out && out.ok === false;
        return result(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], isError: failed || undefined });
      } catch (e) {
        return result(id, { content: [{ type: 'text', text: `Error: ${e.message ?? e}` }], isError: true });
      }
    }
    default:
      return error(id, -32601, `Method not found: ${method}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', line => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return error(null, -32700, 'Parse error'); }
    handle(msg).catch(e => msg.id !== undefined && error(msg.id, -32603, String(e?.message ?? e)));
  });
}
