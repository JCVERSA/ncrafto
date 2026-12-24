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
