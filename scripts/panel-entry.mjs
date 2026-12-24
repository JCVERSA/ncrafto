/** Canonical managed-panel entry points, shared by every /proc ownership check. */
import { lstatSync, realpathSync } from 'node:fs';
import path from 'node:path';

/**
 * `server.ts` runs directly through Node's native type stripping, so a panel
 * started by `manage.sh` (or `npm start`) is always `node server.ts`.
 * `build/server.js` only exists on installations created by older releases and
 * stays accepted so those can still be stopped and updated.
 *
 * Ownership checks must read this list instead of hard-coding one path: a
 * single hard-coded entry made the manager unable to recognise the panel it had
 * just launched, so `ncraft start` always timed out on health and `ncraft
 * restart` refused with "PID non vérifié".
 */
export const MANAGED_ENTRY_POINTS = ['server.ts', 'build/server.js'];

const missing = new Set(['ENOENT', 'ESRCH']);

/** Real path of an existing regular, non-symlink file, otherwise null. */
function existingFile(file) {
  try {
    const info = lstatSync(file);
    if (!info.isFile()) return null;
    return realpathSync(file);
  } catch (error) {
    if (missing.has(error?.code)) return null;
    throw error;
  }
}

/**
 * True when `script` is one of this checkout's managed entry points.
 * A relative `script` is resolved against `cwd`, exactly like `/proc/<pid>/cmdline`.
 */
export function isManagedEntry(root, script, cwd = root) {
  if (typeof script !== 'string' || script === '' || script.startsWith('-')) return false;
  const target = existingFile(path.isAbsolute(script) ? script : path.join(cwd, script));
  if (!target) return false;
  return MANAGED_ENTRY_POINTS.some((relative) => existingFile(path.join(root, relative)) === target);
}

/** True when an argv-like array is exactly `node <managed entry>`. */
export function isManagedInvocation(root, args, cwd = root) {
  if (!Array.isArray(args) || args.length !== 2) return false;
  return isManagedEntry(root, args[1], cwd);
}
