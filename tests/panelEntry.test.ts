import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isManagedEntry, isManagedInvocation } from '../scripts/panel-entry.mjs';

// Regression guard for process ownership. `manage.sh` launches `node server.ts`
// and the panel has no build artefact, but the /proc checks used to accept only
// `build/server.js`. Every managed start therefore failed its own health check
// ("la santé ou l’identité ne sont pas vérifiées dans le délai") while the panel
// was in fact running and healthy, and the following `ncraft restart` refused
// with "PID non vérifié". These assertions keep the accepted entry points and
// the launched entry point in agreement.

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath: string) => readFile(path.join(projectDirectory, relativePath), 'utf8');

async function fixture(files: string[]): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'ncraft-entry-'));
  for (const file of files) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), '// fixture\n');
  }
  return root;
}

test('the entry point manage.sh launches is a recognised managed panel entry', async () => {
  const manager = await read('manage.sh');
  const launched = /nohup node ([^\s>]+) /.exec(manager);
  assert.ok(launched, 'manage.sh no longer starts the panel with `nohup node <entry>`.');
  const entry = launched[1];
  assert.equal(entry, 'server.ts');
  assert.equal(isManagedEntry(projectDirectory, entry), true);
  assert.equal(isManagedInvocation(projectDirectory, ['node', entry], projectDirectory), true);
  // The same entry resolved to an absolute path must be accepted too.
  assert.equal(isManagedInvocation(projectDirectory, ['node', path.join(projectDirectory, entry)], projectDirectory), true);
});

test('the panel is detached from the session that starts it', async () => {
  // A panel launched as a child of an SSH/`ttyd` session received SIGTERM when
  // that session ended ("SIGTERM received; shutting down gracefully" after every
  // start), so `ncraft status` showed a stopped panel minutes later. `nohup`
  // only ignores SIGHUP, which is not what a terminal supervisor sends.
  const manager = await readFile(path.join(projectDirectory, 'manage.sh'), 'utf8');
  assert.match(manager, /set \+m\n/);
  assert.match(manager, /setsid node server\.ts /);
  assert.match(manager, /nohup node server\.ts /, 'the nohup fallback must remain for systems without setsid');
});

test('ownership checks accept the shipped server.ts and reject unrelated scripts', async () => {
  const root = await fixture(['server.ts', 'manage.sh']);
  try {
    assert.equal(isManagedEntry(root, 'server.ts'), true);
    assert.equal(isManagedEntry(root, path.join(root, 'server.ts'), '/'), true);
    assert.equal(isManagedEntry(root, 'manage.sh'), false);
    assert.equal(isManagedEntry(root, 'server.js'), false);
    assert.equal(isManagedEntry(root, '-e'), false);
    assert.equal(isManagedEntry(root, ''), false);
    assert.equal(isManagedEntry(root, undefined as unknown as string), false);
    // A relative script argument resolves against the process cwd, never the checkout.
    assert.equal(isManagedEntry(root, 'server.ts', '/'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ownership checks still accept installations with the legacy build/server.js', async () => {
  const root = await fixture(['build/server.js']);
  try {
    assert.equal(isManagedEntry(root, 'build/server.js'), true);
    assert.equal(isManagedInvocation(root, ['node', 'build/server.js'], root), true);
    // The legacy path is only accepted when that file is actually present.
    const modern = await fixture(['server.ts']);
    try {
      assert.equal(isManagedEntry(modern, 'build/server.js'), false);
    } finally {
      await rm(modern, { recursive: true, force: true });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ownership checks require exactly `node <entry>` with two arguments', async () => {
  const root = await fixture(['server.ts']);
  try {
    assert.equal(isManagedInvocation(root, ['node', 'server.ts'], root), true);
    assert.equal(isManagedInvocation(root, ['node'], root), false);
    assert.equal(isManagedInvocation(root, ['node', 'server.ts', '--watch'], root), false);
    assert.equal(isManagedInvocation(root, ['node', '--import', 'server.ts'], root), false);
    assert.equal(isManagedInvocation(root, ['node', '-e', 'server.ts'], root), false);
    assert.equal(isManagedInvocation(root, [] as string[], root), false);
    assert.equal(isManagedInvocation(root, undefined as unknown as string[], root), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('every /proc ownership check reads the shared entry-point list', async () => {
  for (const file of ['scripts/panel-port.mjs', 'scripts/uninstall-processes.mjs']) {
    const source = await read(file);
    assert.match(source, /import \{[^}]*isManaged(?:Entry|Invocation)[^}]*\} from '\.\/panel-entry\.mjs';/, `${file} must use scripts/panel-entry.mjs`);
  }
  // The accepted entry points live in one place only: no consumer may compare
  // against a single hard-coded script path.
  const panelPort = await read('scripts/panel-port.mjs');
  assert.doesNotMatch(panelPort, /'build\/server\.js'/);
  assert.doesNotMatch(panelPort, /'server\.ts'/);
});
