#!/usr/bin/env node
// Reproduce the "State of mobile app preflight 2027" scans.
//
// Zero dependencies, Node 18+, needs `git` on PATH.
//
//   node reproduce.mjs --list sample.json --work /tmp/study-repos --out /tmp/study-raw [--scanner path] [--keep]
//
// sample.json is a private list: [{ "id": "expo-01", "url": "https://github.com/owner/repo", "sha": "<40 hex>" }, ...]
// (or a text file with one "id url sha" per line). The public study does not
// publish it; ask the authors if you want to audit the sample.
//
// Safety: each repository is fetched at exactly one commit, depth 1, into its
// own folder. Git hooks, LFS smudge filters, fsmonitor and submodules are
// turned off. Nothing from the cloned project is ever executed: no install, no
// build, no scripts. The only program run on the files is the scanner, which
// reads them. Clones are deleted afterwards unless --keep is given.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = { list: null, work: null, out: null, scanner: resolve(here, '../../plugins/mavenhandle/skills/app-store-precheck/scripts/precheck.mjs'), keep: false };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--keep') args.keep = true;
  else if (['--list', '--work', '--out', '--scanner'].includes(a)) args[a.slice(2)] = process.argv[++i];
  else { console.error(`Unknown argument ${a}`); process.exit(2); }
}
if (!args.list || !args.work || !args.out) {
  console.error('Usage: node reproduce.mjs --list sample.json --work <clone dir> --out <results dir> [--scanner precheck.mjs] [--keep]');
  process.exit(2);
}

function readList(file) {
  const text = readFileSync(file, 'utf8');
  if (text.trim().startsWith('[')) return JSON.parse(text);
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => {
    const [id, url, sha] = l.split(/\s+/);
    return { id, url, sha };
  });
}

// Git with everything that could run or fetch extra code switched off.
const SAFE_GIT = Object.entries({
  'core.hooksPath': '/dev/null',
  'core.fsmonitor': 'false',
  'filter.lfs.smudge': '',
  'filter.lfs.process': '',
  'filter.lfs.required': 'false',
  'submodule.recurse': 'false',
  'protocol.file.allow': 'never',
  'advice.detachedHead': 'false',
}).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
const git = (cwd, ...a) => execFileSync('git', [...SAFE_GIT, ...a], {
  cwd, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1', GIT_TERMINAL_PROMPT: '0' },
});

const SAFE_ID = /^[a-z]+-\d{2}$/;
const SHA = /^[0-9a-f]{40}$/;
mkdirSync(args.out, { recursive: true });
mkdirSync(args.work, { recursive: true });
const summary = [];
for (const r of readList(args.list)) {
  if (!SAFE_ID.test(r.id || '') || !SHA.test(r.sha || '') || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(r.url || '')) {
    console.error(`Skipping malformed entry ${JSON.stringify(r)}`); continue;
  }
  const dir = join(resolve(args.work), r.id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  try {
    git(dir, 'init', '-q');
    git(dir, 'remote', 'add', 'origin', `${r.url}.git`);
    git(dir, 'fetch', '-q', '--depth', '1', '--no-tags', '--no-recurse-submodules', 'origin', r.sha);
    git(dir, 'checkout', '-q', '--no-recurse-submodules', 'FETCH_HEAD');
  } catch (e) {
    console.error(`${r.id}: fetch failed: ${String(e.stderr || e.message).trim().split('\n')[0]}`);
    summary.push({ id: r.id, error: 'fetch failed' });
    continue;
  }
  // The scanner exits 1 when it reports blockers; that is a result, not an error.
  const run = spawnSync(process.execPath, [args.scanner, dir, '--json'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (run.status !== 0 && run.status !== 1) {
    console.error(`${r.id}: scanner failed (${run.status}): ${run.stderr.trim().split('\n')[0]}`);
    summary.push({ id: r.id, error: 'scan failed' });
  } else {
    const report = JSON.parse(run.stdout);
    writeFileSync(join(args.out, `${r.id}.json`), JSON.stringify(report, null, 2));
    summary.push({ id: r.id, sha: r.sha, ...report.summary, apps: report.apps.length });
    console.log(`${r.id}: ${report.summary.blockers} blocker, ${report.summary.warnings} warning, ${report.summary.info} info, ${report.apps.length} app(s)`);
  }
  if (!args.keep) rmSync(dir, { recursive: true, force: true });
}
writeFileSync(join(args.out, 'summary.json'), JSON.stringify(summary, null, 2));
if (!args.keep && existsSync(args.work)) console.log(`Clones removed from ${args.work}.`);
