#!/usr/bin/env node
/**
 * Classifies local changes for `ncraft update`.
 *
 * The panel keeps its version catalogue in `DATA_DIR`, and with the default
 * `DATA_DIR` that path is the tracked seed `data/versions.json`. The panel
 * therefore rewrites a Git-tracked file at runtime, which made `ncraft update`
 * refuse every installation after its first start with an opaque
 * "Modifications locales détectées" message. Those rewrites are runtime state,
 * not local edits, so the manager parks the file, restores the tracked seed for
 * the fast-forward, and puts the runtime copy back afterwards. Everything else
 * — real edits, deletions, renames, untracked files — still blocks the update.
 *
 * CLI: reads `git status --porcelain` on stdin. Prints `runtime` (exit 0) when
 * every change is a runtime rewrite, or `blocked` (exit 1) followed by the
 * offending paths.
 */
import { fileURLToPath } from 'node:url';

/** Tracked files the running panel legitimately rewrites. */
export const RUNTIME_PATHS = new Set(['data/versions.json']);

/** Status codes that describe a rewritten file; anything else is a real edit. */
const REWRITE_STATUSES = new Set([' M', 'M ', 'MM']);

/**
 * @param {string} text `git status --porcelain --untracked-files=normal` output
 * @returns {{ runtime: string[], blocked: string[], classification: 'clean'|'runtime'|'blocked' }}
 */
export function classifyChanges(text) {
  const runtime = [];
  const blocked = [];
  for (const raw of String(text ?? '').split('\n')) {
    if (raw.trim() === '') continue;
    const status = raw.slice(0, 2);
    const path = raw.slice(3).trim();
    if (RUNTIME_PATHS.has(path) && REWRITE_STATUSES.has(status)) runtime.push(path);
    else blocked.push(path || raw.trim());
  }
  return { runtime, blocked, classification: !runtime.length && !blocked.length ? 'clean' : blocked.length ? 'blocked' : 'runtime' };
}

async function readStdin() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk.toString();
  return text;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = classifyChanges(await readStdin());
  console.log(result.classification);
  for (const path of result.classification === 'blocked' ? result.blocked : result.runtime) console.log(path);
  if (result.classification === 'blocked') process.exitCode = 1;
}
