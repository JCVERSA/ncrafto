import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Delivery-path guard. Every assertion here maps to a defect that made
// `bash scripts/install.sh`, `ncraft setup`, `ncraft update` or `ncraft start`
// fail on a clean clone, or to documentation that described a different
// codebase. These checks are static and offline on purpose: they must run in
// the same CI job that typechecks and builds.

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const read = (relativePath: string) => readFile(path.join(projectDirectory, relativePath), 'utf8');

async function collectText(directory: string): Promise<string> {
  const entries = await readdir(path.join(projectDirectory, directory), { withFileTypes: true });
  const parts: string[] = [];
  for (const entry of entries) {
    const relative = path.posix.join(directory, entry.name);
    if (entry.isDirectory()) {
      parts.push(await collectText(relative));
      continue;
    }
    if (!/\.(?:ts|tsx|mjs|js|sh)$/.test(entry.name)) continue;
    parts.push(await read(relative));
  }
  return parts.join('\n');
}

const shellAvailable = process.platform !== 'win32';

test('the repository ships exactly one package manager lockfile that npm ci accepts', async () => {
  const packageJson = JSON.parse(await read('package.json')) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
    engines: { node: string };
  };
  const lockfile = JSON.parse(await read('package-lock.json')) as {
    lockfileVersion: number;
    packages: Record<string, { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>;
  };

  // npm ci refuses to run without a lockfile, so manage.sh/install.sh/CI all
  // depend on this file existing and matching package.json.
  assert.ok(lockfile.lockfileVersion >= 2, `package-lock.json uses lockfileVersion ${lockfile.lockfileVersion}`);
  const root = lockfile.packages[''];
  assert.ok(root, 'package-lock.json has no root package entry');
  assert.deepEqual(root.dependencies ?? {}, packageJson.dependencies, 'lockfile dependencies drifted from package.json');
  assert.deepEqual(root.devDependencies ?? {}, packageJson.devDependencies, 'lockfile devDependencies drifted from package.json');

  const lockfiles = (await readdir(projectDirectory)).filter((name) => /^(?:bun\.lock|bun\.lockb|yarn\.lock|pnpm-lock\.yaml)$/.test(name));
  assert.deepEqual(lockfiles, [], 'a second package manager lockfile is present');
});

test('the curated catalogue is tracked while runtime state stays out of Git', async () => {
  // Rule 6 of ARENA_RULES.md. A consolidation of this repository dropped
  // data/versions.json: `/api/server/versions` then served an empty catalogue and
  // no build could be deployed. The counterpart is that the panel writes state
  // into DATA_DIR, which defaults to this same `data/` directory.
  const ignore = await read('.gitignore');
  assert.match(ignore, /^data\/\*$/m, '.gitignore must ignore runtime state under data/');
  assert.match(ignore, /^!data\/versions\.json$/m, 'the curated catalogue must be re-included in Git');

  const catalogue = JSON.parse(await read('data/versions.json')) as { versions?: Array<{ clientVersion?: string }> };
  assert.ok(Array.isArray(catalogue.versions) && catalogue.versions.length > 0, 'data/versions.json must ship a non-empty catalogue');
  assert.ok(catalogue.versions.some((entry) => typeof entry.clientVersion === 'string'), 'catalogue entries must carry a clientVersion');
});

test('the manager and the installer stay syntactically valid', { skip: !shellAvailable && 'POSIX shell unavailable' }, async () => {
  execFileSync('bash', ['-n', path.join(projectDirectory, 'manage.sh')], { stdio: 'pipe' });
  execFileSync('sh', ['-n', path.join(projectDirectory, 'scripts/install.sh')], { stdio: 'pipe' });
});

test('ncraft starts the real server entry point instead of a removed build artefact', async () => {
  const manage = await read('manage.sh');
  const packageJson = JSON.parse(await read('package.json')) as { scripts: { start: string; build: string } };

  assert.equal(packageJson.scripts.start, 'node server.ts', 'package.json start script must run server.ts');
  assert.match(packageJson.scripts.build, /^vite build$/, 'the build only produces dist/');
  assert.ok(await read('server.ts'), 'server.ts is the runtime entry point');
  assert.doesNotMatch(manage, /build\/server\.js/, 'manage.sh still references the removed server build artefact');
  assert.match(manage, /nohup node server\.ts/, 'the manager must launch server.ts');
  assert.match(manage, /\[\[ -f "\$APP_DIR\/server\.ts" && -f "\$APP_DIR\/dist\/index\.html" \]\]/, 'prepare_start must gate on server.ts + dist/index.html');
});

test('Node.js floor matches the type-stripping runtime requirement', async () => {
  const packageJson = JSON.parse(await read('package.json')) as { engines: { node: string } };
  const manage = await read('manage.sh');
  const install = await read('scripts/install.sh');

  // server.ts runs without a compile step, which needs Node's default type
  // stripping (22.18+). A lower floor silently breaks `ncraft start`.
  assert.equal(packageJson.engines.node, '>=22.18.0');
  for (const [name, script] of [['manage.sh', manage], ['scripts/install.sh', install]] as const) {
    assert.match(script, /a===22&&b>=18/, `${name} must require Node 22.18+`);
  }
});

test('no command depends on the removed in-game chatbot binding', async () => {
  const manage = await read('manage.sh');
  const packageJson = await read('package.json');
  for (const [name, text] of [['manage.sh', manage], ['package.json', packageJson]] as const) {
    assert.doesNotMatch(text, /raknet/i, `${name} still references the removed raknet-node binding`);
  }
});

test('installer, updater and documentation target the canonical repository and branch', async () => {
  // The working branch is this repository's de facto main: install and update
  // must deliver from it, and every documented command must agree.
  const workingBranch = 'arena/c912af56-ncrafto';
  const install = await read('scripts/install.sh');
  const manage = await read('manage.sh');
  const readme = await read('README.md');
  const architecture = await read('docs/ARCHITECTURE.md');

  assert.match(install, /REPO_URL='https:\/\/github\.com\/JCVERSA\/ncrafto\.git'/, 'installer must clone JCVERSA/ncrafto');

  const installBranch = /^BRANCH="\$\{NCRAFT_BRANCH:-([^}]+)\}"/m.exec(install)?.[1];
  const updateBranch = /^UPDATE_BRANCH="\$\{NCRAFT_BRANCH:-([^}]+)\}"/m.exec(manage)?.[1];
  assert.equal(installBranch, workingBranch, 'installer must default to the working branch');
  assert.equal(updateBranch, workingBranch, 'ncraft update must default to the working branch');

  // Documented install commands must resolve to the same ref, not to a stale one.
  assert.ok(readme.includes(`raw.githubusercontent.com/JCVERSA/ncrafto/${workingBranch}/scripts/install.sh`),
    'README install URL must target the working branch');
  assert.ok(readme.includes(`badge.svg?branch=${encodeURIComponent(workingBranch)}`),
    'CI badge must report the working branch');
  assert.ok(architecture.includes(workingBranch), 'architecture doc must name the delivery branch');

  const scanned = await Promise.all(['README.md', 'manage.sh', 'scripts/install.sh', 'src/components/AboutModal.tsx', 'docs/ARCHITECTURE.md'].map((file) => read(file)));
  for (const [index, text] of scanned.entries()) {
    assert.doesNotMatch(text, /JCVERSA\/n-craft(?!o)/, `document ${index} still points at the previous repository`);
    assert.doesNotMatch(text, /arena\/(?!c912af56-ncrafto)/, `document ${index} still references a stale agent branch`);
  }
  assert.match(readme, /github\.com\/JCVERSA\/ncrafto/, 'README must reference the canonical repository');
});

test('continuous integration exercises the production install path', async () => {
  const workflow = await read('.github/workflows/ci.yml');
  assert.match(workflow, /npm ci/, 'CI must install with npm ci so lockfile drift fails the build');
  assert.doesNotMatch(workflow, /npm install/, 'CI must not fall back to a lockfile-less install');
});

test('every documented environment variable is consumed by the code', async () => {
  const example = await read('.env.example');
  const keys = [...example.matchAll(/^([A-Z_][A-Z0-9_]*)=/gm)].map((match) => match[1]!);
  assert.ok(keys.length > 20, 'environment template should document the runtime settings');

  const runtimeText = [
    await collectText('server'),
    await read('server.ts'),
    await collectText('scripts'),
    await read('manage.sh'),
  ].join('\n');

  // A key that no code reads is a lie in `.env.example`: it implies control
  // the panel does not implement (this is how PANEL_TRUST_PROXY/ENABLE_REAL_BDS
  // drifted). Either wire the key or delete it.
  const ignored = keys.filter((key) => !new RegExp(`\\b${key}\\b`).test(runtimeText));
  assert.deepEqual(ignored, [], `documented but never read: ${ignored.join(', ')}`);
});

test('documentation describes this codebase, not the previous layout', async () => {
  const architecture = await read('docs/ARCHITECTURE.md');
  const readme = await read('README.md');

  for (const stale of ['LivePanelView', 'views/panel/', 'src/auth.ts', 'src/security.ts', 'src/state.ts', 'pixelStudio', 'bedrock/chatbot']) {
    assert.ok(!architecture.includes(stale), `docs/ARCHITECTURE.md still describes removed path ${stale}`);
  }
  for (const removed of ['In-Game Chat Assistant', 'Pixel Studio', 'raknet', 'PANEL_TRUST_PROXY', 'ENABLE_REAL_BDS']) {
    assert.ok(!readme.includes(removed), `README.md still advertises ${removed}`);
  }
  assert.match(architecture, /server\/auth\.ts/, 'architecture doc must describe the current server/ layout');
  assert.match(architecture, /src\/views\//, 'architecture doc must describe the current view layout');
});

test('the frontend stays lazy-loaded per dashboard tab', async () => {
  const app = await read('src/App.tsx');
  for (const view of ['OverviewView', 'DeployView', 'WorldsView', 'DiagnosticsView', 'OperationsView', 'ConsoleView']) {
    assert.match(app, new RegExp(`const ${view} = lazy\\(\\(\\) => import\\('\\./views/${view}\\.tsx'\\)`), `${view} must be lazily imported`);
    assert.ok(!app.includes(`import { ${view} } from`), `${view} must not be imported eagerly`);
  }
  assert.match(app, /<Suspense fallback=/, 'lazy views need a suspense boundary');
});
