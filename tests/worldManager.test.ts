import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { WorldManager, WorldManagerError, compareBdsVersions } from '../server/bedrock/worldManager.ts';
import { createInitialDeployConfig } from '../src/data/mockPanelData.ts';

test('compareBdsVersions orders BDS builds numerically instead of lexically', () => {
  assert.equal(compareBdsVersions('1.20.80.05', '1.21.131.1'), -1);
  assert.equal(compareBdsVersions('1.21.131.1', '1.20.80.05'), 1);
  assert.equal(compareBdsVersions('1.21.131.1', '1.21.131.1'), 0);
  assert.equal(compareBdsVersions('1.9.0', '1.10.0'), -1);
  assert.equal(compareBdsVersions('1.20.80.05', '1.20.80.5'), 0);
  assert.throws(() => compareBdsVersions('latest', '1.21.131.1'), WorldManagerError);
});

test('a registered world migrates forward to the installed build and refuses downgrades', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ncraft-worlds-'));
  const serverDirectory = path.join(tempDir, 'server');
  const dataDirectory = path.join(tempDir, 'data');
  const worldRoot = path.join(serverDirectory, 'worlds', 'alpha');
  await mkdir(path.join(worldRoot, 'db'), { recursive: true });
  await writeFile(path.join(worldRoot, 'level.dat'), 'level');
  await writeFile(path.join(worldRoot, 'db', 'chunk.bin'), 'chunk');

  try {
    const manager = new WorldManager(dataDirectory, serverDirectory);
    await manager.initialize(null);
    const listed = await manager.listWorlds();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].version, null, 'a scanned folder starts unassigned');
    const bound = await manager.assignVersion(listed[0].id, '1.20.80.05');
    assert.equal(bound.version, '1.20.80.05');

    const active = { ...createInitialDeployConfig(), version: '1.21.131.1', levelName: 'beta' };

    // Same build: nothing to migrate.
    await assert.rejects(
      manager.prepareVersionUpgrade(bound.id, { ...active, version: '1.20.80.05' }),
      /déjà la version BDS installée/,
    );

    const plan = await manager.prepareVersionUpgrade(bound.id, active);
    assert.deepEqual([plan.fromVersion, plan.toVersion], ['1.20.80.05', '1.21.131.1']);

    const migrated = await manager.applyVersionUpgrade(bound.id, {
      fromVersion: plan.fromVersion,
      toVersion: plan.toVersion,
    });
    assert.equal(migrated.version, '1.21.131.1');
    assert.equal(migrated.folder, 'alpha');

    const after = await manager.listWorlds();
    assert.equal(after[0].version, '1.21.131.1');
    const manifest = JSON.parse(await readFile(path.join(dataDirectory, 'worlds.json'), 'utf8'));
    assert.equal(manifest.worlds[0].version, '1.21.131.1');

    // Replaying a stale plan cannot re-point the world a second time.
    await assert.rejects(
      manager.applyVersionUpgrade(bound.id, { fromVersion: '1.20.80.05', toVersion: '1.21.131.1' }),
      /changé pendant l’opération/,
    );

    // An older installed build must be refused, never silently accepted.
    const downgraded = await manager.listWorlds();
    await assert.rejects(
      manager.prepareVersionUpgrade(downgraded[0].id, { ...active, version: '1.20.80.05' }),
      /rétrogradation/,
    );

    // Incomplete worlds cannot be migrated.
    await rm(path.join(worldRoot, 'level.dat'));
    await assert.rejects(manager.prepareVersionUpgrade(bound.id, { ...active, version: '1.22.0.1' }), /incomplet/);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
