import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { classifyChanges } from '../scripts/update-guard.mjs';

// Regression guard for `ncraft update`. The panel writes its version catalogue
// to DATA_DIR, and the default DATA_DIR is the tracked seed `data/versions.json`,
// so every installation ended up with a Git-tracked file modified by the runtime
// and `ncraft update` refused with "Modifications locales détectées". That
// rewrite must not block updates; real local edits still must.

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('a clean worktree needs no special handling', () => {
  assert.deepEqual(classifyChanges(''), { runtime: [], blocked: [], classification: 'clean' });
  assert.deepEqual(classifyChanges('\n\n'), { runtime: [], blocked: [], classification: 'clean' });
});

test('the runtime version catalogue is recognised as a rewrite, not an edit', () => {
  for (const line of [' M data/versions.json', 'M  data/versions.json', 'MM data/versions.json']) {
    assert.deepEqual(classifyChanges(line), {
      runtime: ['data/versions.json'],
      blocked: [],
      classification: 'runtime',
    });
  }
});

test('deleting or replacing the version catalogue still blocks the update', () => {
  for (const line of [' D data/versions.json', 'D  data/versions.json', 'A  data/versions.json', 'R  data/versions.json -> data/other.json']) {
    assert.equal(classifyChanges(line).classification, 'blocked');
  }
});

test('real edits and untracked files block the update and are reported by path', () => {
  const result = classifyChanges(' M server.ts\n?? scripts/notes.md\n M data/versions.json');
  assert.equal(result.classification, 'blocked');
  assert.deepEqual(result.runtime, ['data/versions.json']);
  assert.deepEqual(result.blocked, ['server.ts', 'scripts/notes.md']);
});

test('paths are reported verbatim, including nested and generated ones', () => {
  const result = classifyChanges('?? data/panel.pid.unverified-20261224T042339\n M docs/ARCHITECTURE.md');
  assert.deepEqual(result.blocked, ['data/panel.pid.unverified-20261224T042339', 'docs/ARCHITECTURE.md']);
});

test('untracked runtime files inside DATA_DIR never block an update', () => {
  const dirty = '?? data/.ncraft-runtime-settings.json\n?? data/welcome-message.json\n?? data/allowlist.json';
  const result = classifyChanges(dirty, { runtimeDirectory: 'data' });
  assert.equal(result.classification, 'runtime');
  assert.deepEqual(result.runtime, ['data/.ncraft-runtime-settings.json', 'data/welcome-message.json', 'data/allowlist.json']);

  // An untracked file outside the runtime directory is a real change.
  const outside = classifyChanges('?? scripts/notes.md', { runtimeDirectory: 'data' });
  assert.equal(outside.classification, 'blocked');

  // Without a runtime directory nothing untracked is excused.
  assert.equal(classifyChanges('?? data/welcome-message.json').classification, 'blocked');
  // A custom in-repo DATA_DIR is honoured, and a prefix match must be a path segment.
  assert.equal(classifyChanges('?? storage/x.json', { runtimeDirectory: 'storage' }).classification, 'runtime');
  assert.equal(classifyChanges('?? storage2/x.json', { runtimeDirectory: 'storage' }).classification, 'blocked');
});

test('only the tracked catalogue is parked before the fast-forward', async () => {
  const manager = await readFile(path.join(projectDirectory, 'manage.sh'), 'utf8');
  assert.match(manager, /grep -qx 'data\/versions\.json'/);
  assert.match(manager, /node "\$UPDATE_GUARD" "\$runtime_prefix"/);
  assert.match(manager, /realpath --relative-to="\$APP_DIR" "\$PANEL_DATA_DIR"/);
});

test('manage.sh normalises mode-only permissions instead of refusing', async () => {
  const manager = await readFile(path.join(projectDirectory, 'manage.sh'), 'utf8');
  assert.match(manager, /restore_mode_only_changes\(\)/);
  // Only files whose diff has no line change may be normalised.
  assert.match(manager, /git -C "\$APP_DIR" diff --summary HEAD -- "\$path"\)" == " mode change "/);
  assert.match(manager, /diff --numstat HEAD -- "\$path" \| awk '\$1 != 0 \|\| \$2 != 0'/);
  assert.match(manager, /git -C "\$APP_DIR" checkout HEAD -- "\$\{restored\[@\]\}"/);
});

test('manage.sh consults the classifier and reports the paths it refuses on', async () => {
  const manager = await readFile(path.join(projectDirectory, 'manage.sh'), 'utf8');
  assert.match(manager, /UPDATE_GUARD="\$APP_DIR\/scripts\/update-guard\.mjs"/);
  assert.match(manager, /node "\$UPDATE_GUARD"/);
  assert.match(manager, /Modifications locales détectées ; update annulé sans toucher aux fichiers\. Chemins : /);
  assert.match(manager, /git -C "\$APP_DIR" checkout HEAD -- data\/versions\.json/);
  assert.match(manager, /restore_runtime_versions \|\| true/);
});
