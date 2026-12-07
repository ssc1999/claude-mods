// PNG of a rendered diagram with headless Chrome/Chromium, so the agent can look
// at what it built even where file:// pages are blocked (Playwright MCP) or the
// app's browser pane refuses dot folders.

import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CANDIDATES = [
  process.env.BLUEPRINT_CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser',
].filter(Boolean);

export function findChrome() {
  for (const c of CANDIDATES) {
    if (c.includes('/')) { if (fs.existsSync(c)) return c; continue; }
    try { return execFileSync('which', [c], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* next */ }
  }
  return null;
}

export async function screenshot({ html, output, theme = 'dark', width = 1600, height = 1000 }) {
  const file = path.resolve(html);
  if (!fs.existsSync(file)) throw new Error(`not found: ${file}`);
  const chrome = findChrome();
  if (!chrome) throw new Error('No Chrome or Chromium found. Set BLUEPRINT_CHROME to its executable.');
  const png = path.resolve(output ?? file.replace(/\.html$/, `.${theme}.png`));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'blueprint-chrome-'));
  const args = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`, '--virtual-time-budget=8000', `--screenshot=${png}`];
  if (theme === 'dark') args.push('--force-dark-mode', '--blink-settings=preferredColorScheme=0');
  else args.push('--blink-settings=preferredColorScheme=1');
  args.push(`file://${file}`);
  await new Promise((resolve, reject) => execFile(chrome, args, { timeout: 90_000 }, err => (fs.existsSync(png) ? resolve() : reject(err ?? new Error('no screenshot written')))));
  fs.rmSync(profile, { recursive: true, force: true });
  return { png, theme, width, height, next: 'Read the png to look at it.' };
}
