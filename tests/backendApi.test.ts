import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import { createNebulaServer, type NebulaServerInstance } from '../server/createApp.ts';
import { parsePlayerLifecycleDetails } from '../server/bedrock/playerTracker.ts';
import { BedrockRuntimeDependencies } from '../server/bedrock/runtimeDependencies.ts';
import { isHttpsRequest, isSameOriginRequest } from '../server/security.ts';
import { VersionCatalog } from '../server/versionCatalog.ts';
import { findBedrockUdpTunnel } from '../server/localtonet/localtonetApi.ts';
import { McApiClient, type McApiFetch } from '../server/mcApi/mcApiClient.ts';
import { toGroupedBdsOptions } from '../src/data/bdsVersions.ts';
import { extractNcraftServerUpdate, mapNcraftPlayers } from '../src/state/ncraftAdapter.ts';

async function startTestServer(panelToken?: string, extraOptions: { mcApiFetch?: McApiFetch } = {}): Promise<{
  baseUrl: string;
  origin: string;
  tempDir: string;
  instance: NebulaServerInstance;
  httpServer: Server;
  close: () => Promise<void>;
}> {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ncraft-test-'));
  const dataDirectory = path.join(tempDir, 'data');
  const serverDirectory = path.join(tempDir, 'bedrock', 'server');
  const instance = await createNebulaServer({
    projectDirectory: tempDir,
    dataDirectory,
    serverDirectory,
    panelToken: panelToken ?? '',
    seedVersionsPath: path.resolve(process.cwd(), 'data', 'versions.json'),
    startServices: false,
    mcApiFetch: extraOptions.mcApiFetch,
  });
  const httpServer = createServer(instance.app);
  instance.attachWebSocket(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
  const address = httpServer.address();
  assert(address && typeof address === 'object');
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl: origin,
    origin,
    tempDir,
    instance,
    httpServer,
    close: async () => {
      await instance.shutdown();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await rm(tempDir, { recursive: true, force: true });
    },
  };
}

async function apiJson(
  url: string,
  options: { method?: string; body?: unknown; token?: string; origin?: string; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.origin ? { Origin: options.origin } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers ?? {}),
  };
  let encodedBody: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    encodedBody = JSON.stringify(options.body);
  }
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: encodedBody,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data: data as Record<string, unknown> };
}

test('reverse-proxy origin guard accepts X-Forwarded-Host and Sec-Fetch-Site: same-origin, rejects cross-origin', () => {
  const okProxy = isSameOriginRequest({
    headers: {
      host: 'localhost:3000',
      'x-forwarded-host': 'ais-dev-demo.run.app',
      'x-forwarded-proto': 'https',
      origin: 'https://ais-dev-demo.run.app',
    },
  });
  assert.equal(okProxy, true);

  const okFetchMeta = isSameOriginRequest({
    headers: {
      host: 'localhost:3000',
      origin: 'https://preview.example.com',
      'sec-fetch-site': 'same-origin',
    },
  });
  assert.equal(okFetchMeta, true);

  const rejectedCrossOrigin = isSameOriginRequest({
    headers: {
      host: 'localhost:3000',
      origin: 'https://evil.example.com',
      'sec-fetch-site': 'cross-site',
    },
  });
  assert.equal(rejectedCrossOrigin, false);
});

test('tunnel/proxy scheme detection accepts X-Forwarded-Proto and CF-Visitor and rejects malformed signals', () => {
  assert.equal(isHttpsRequest({ headers: { 'x-forwarded-proto': 'https' } }), true);
  assert.equal(isHttpsRequest({ headers: { 'x-forwarded-proto': 'HTTPS' } }), true);
  assert.equal(isHttpsRequest({ headers: { 'cf-visitor': '{"scheme":"https"}' } }), true);
  assert.equal(isHttpsRequest({ headers: { 'cf-visitor': '{"scheme":"HTTPS"}' } }), true);
  // Loopback peers on a tunnel: cloudflared keeps the public Host header but the
  // TLS hint arrives in one of the two headers above, never in socket.encrypted.
  assert.equal(isHttpsRequest({ headers: { host: 'dash.example.com', 'cf-visitor': '{"scheme":"https"}' } }), true);

  assert.equal(isHttpsRequest({ headers: {} }), false);
  assert.equal(isHttpsRequest({ headers: { host: 'dash.example.com' } }), false);
  assert.equal(isHttpsRequest({ headers: { 'cf-visitor': '{"scheme":"http"}' } }), false);
  assert.equal(isHttpsRequest({ headers: { 'cf-visitor': 'not-json' } }), false);
  assert.equal(isHttpsRequest({ headers: { 'cf-visitor': '{"scheme":42}' } }), false);
  assert.equal(isHttpsRequest({ headers: { 'x-forwarded-proto': 'https,http' } }), false);
  // A duplicate header is ambiguous and must not be trusted.
  assert.equal(isHttpsRequest({ headers: { 'cf-visitor': ['{"scheme":"https"}', '{"scheme":"https"}'] } }), false);
  assert.equal(isHttpsRequest({ headers: {}, socket: { encrypted: true } }), true);
  // CF-Visitor must not become a CSRF bypass: a cross-origin mutation stays rejected.
  assert.equal(
    isSameOriginRequest({ headers: { host: 'dash.example.com', 'cf-visitor': '{"scheme":"https"}', origin: 'https://evil.example.com' } }),
    false,
  );
});

test('real n-craft backend handles health, first-run owner claim, 160-build catalog, RBAC, moderation, and WS revocation', async () => {
  const srv = await startTestServer('');
  try {
    // 1. Health endpoint reports n-craft core engine and setup required
    const health = await apiJson(`${srv.baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.equal(health.data.engine, 'n-craft-core');
    assert.equal(health.data.setupRequired, true);
    assert.equal(health.data.runtimeMode, 'real');

    // 2. Genuine cross-origin mutation rejected with 403
    const csrfFail = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: 'https://evil.example.com',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
      body: { password: 'super-secret-owner-pass' },
    });
    assert.equal(csrfFail.status, 403);

    // 3. First-run owner claim succeeds once and locks out repeat claims
    const claim = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'owner-password-12345' },
    });
    assert.equal(claim.status, 201);
    assert.equal(claim.data.role, 'owner');
    const ownerToken = String(claim.data.token);
    assert(ownerToken.length > 20);

    const repeatClaim = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'another-owner-password' },
    });
    assert.equal(repeatClaim.status, 409);

    // 4. Real 160-build BDS catalog is served from data/versions.json (including 1.12 and older)
    const versions = await apiJson(`${srv.baseUrl}/api/server/versions`, { token: ownerToken });
    assert.equal(versions.status, 200);
    const catalogList = versions.data.versions as Array<{ version: string; clientVersion: string }>;
    assert(Array.isArray(catalogList));
    assert.equal(catalogList.length, 160);
    assert(catalogList.some((v) => v.clientVersion.startsWith('1.12.')), 'Expected 1.12.x builds in catalog');
    assert(catalogList.some((v) => v.clientVersion.startsWith('1.6.')), 'Expected 1.6.x builds in catalog');

    // 5. Persistent Allowlist & Ban Manager writes Bedrock-compatible JSON files
    const allowAdd = await apiJson(`${srv.baseUrl}/api/server/moderation/allowlist`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { name: 'LyraVex', xuid: '2535412894129841' },
    });
    assert.equal(allowAdd.status, 201);

    const banAdd = await apiJson(`${srv.baseUrl}/api/server/moderation/bans`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { name: 'GrieferJoe', reason: 'TNT griefing' },
    });
    assert.equal(banAdd.status, 201);

    const allowlistFile = JSON.parse(await readFile(path.join(srv.tempDir, 'data', 'allowlist.json'), 'utf8'));
    assert.equal(allowlistFile[0].name, 'LyraVex');

    const bansFile = JSON.parse(await readFile(path.join(srv.tempDir, 'data', 'bans.json'), 'utf8'));
    assert.equal(bansFile[0].name, 'GrieferJoe');

    // 6. Real BDS start/command refuse when Bedrock binary is not installed or running
    const startRes = await apiJson(`${srv.baseUrl}/api/server/start`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: {},
    });
    assert.equal(startRes.status, 409);
    assert.match(String(startRes.data.error ?? ''), /No Bedrock server is installed/i);

    const cmdRes = await apiJson(`${srv.baseUrl}/api/server/console/command`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { command: 'say hello n-craft' },
    });
    assert.equal(cmdRes.status, 409);
    assert.match(String(cmdRes.data.error ?? ''), /not running/i);

    // 7. Create viewer account, verify RBAC restrictions, and verify immediate WS revocation on delete
    const createdUser = await apiJson(`${srv.baseUrl}/api/auth/users`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { username: 'guestviewer', password: 'viewer-password-1234', role: 'viewer' },
    });
    assert.equal(createdUser.status, 201);
    const viewerId = String((createdUser.data.user as { id: string }).id);

    const viewerLogin = await apiJson(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      origin: srv.origin,
      body: { username: 'guestviewer', password: 'viewer-password-1234' },
    });
    assert.equal(viewerLogin.status, 200);
    const viewerToken = String(viewerLogin.data.token);

    const viewerForbidden = await apiJson(`${srv.baseUrl}/api/server/moderation/allowlist`, {
      method: 'POST',
      origin: srv.origin,
      token: viewerToken,
      body: { name: 'BadActor' },
    });
    assert.equal(viewerForbidden.status, 403);

    // Issue single-use WS ticket for viewer
    const ticketRes = await apiJson(`${srv.baseUrl}/api/auth/ws-ticket`, {
      method: 'POST',
      origin: srv.origin,
      token: viewerToken,
    });
    assert.equal(ticketRes.status, 200);
    const ticket = String(ticketRes.data.ticket);

    const wsUrl = srv.origin.replace('http://', 'ws://') + `/api/server/console?ticket=${encodeURIComponent(ticket)}`;
    const closedCode = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { Origin: srv.origin } });
      ws.on('error', reject);
      ws.on('open', async () => {
        await apiJson(`${srv.baseUrl}/api/auth/users/${encodeURIComponent(viewerId)}`, {
          method: 'DELETE',
          origin: srv.origin,
          token: ownerToken,
        });
      });
      ws.on('close', (code) => resolve(code));
    });
    assert.equal(closedCode, 4401);

    // Stop preview cleanly
    const stopRes = await apiJson(`${srv.baseUrl}/api/server/stop`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: {},
    });
    assert.equal(stopRes.status, 200);
  } finally {
    await srv.close();
  }
});

test('world migration endpoint requires same-origin, an operator token, and an installed BDS build', async () => {
  const srv = await startTestServer('');
  try {
    const claim = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'owner-password-12345' },
    });
    assert.equal(claim.status, 201);
    const ownerToken = String(claim.data.token);
    const worldId = '00000000-0000-4000-8000-000000000000';
    const upgradeUrl = `${srv.baseUrl}/api/server/worlds/${worldId}/upgrade`;

    // Anonymous callers never reach the world manager.
    const anonymous = await apiJson(upgradeUrl, {
      method: 'POST',
      origin: srv.origin,
      body: { confirm: 'UPGRADE_BEDROCK_WORLD' },
    });
    assert.ok([401, 403].includes(anonymous.status), `expected an auth refusal, got ${anonymous.status}`);

    // A cross-site page cannot migrate a world with the operator's session.
    const crossSite = await apiJson(upgradeUrl, {
      method: 'POST',
      origin: 'https://evil.example.com',
      token: ownerToken,
      headers: { 'Sec-Fetch-Site': 'cross-site' },
      body: { confirm: 'UPGRADE_BEDROCK_WORLD' },
    });
    assert.equal(crossSite.status, 403);

    // The destructive step needs the explicit token, not just a click.
    const missingConfirm = await apiJson(upgradeUrl, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: {},
    });
    assert.equal(missingConfirm.status, 400);

    // Nothing installed yet: refuse instead of touching the world manifest.
    const noInstall = await apiJson(upgradeUrl, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { confirm: 'UPGRADE_BEDROCK_WORLD' },
    });
    assert.equal(noInstall.status, 409);
    assert.match(String(noInstall.data.error), /Aucune version Bedrock installée/);

    // "Start this world" is a journaled switch, not a silent start of the old world.
    const startOtherWorld = await apiJson(`${srv.baseUrl}/api/server/start`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { worldId },
    });
    assert.equal(startOtherWorld.status, 409);
    assert.match(String(startOtherWorld.data.error), /No Bedrock server is installed/);

    const startAnonymous = await apiJson(`${srv.baseUrl}/api/server/start`, {
      method: 'POST',
      origin: srv.origin,
      body: { worldId },
    });
    assert.ok([401, 403].includes(startAnonymous.status), `expected an auth refusal, got ${startAnonymous.status}`);
  } finally {
    await srv.close();
  }
});

test('PANEL_TOKEN overrides first-run setup claim', async () => {
  const token = 'this-is-a-secure-panel-token-over-32-bytes-long!!';
  const srv = await startTestServer(token);
  try {
    const health = await apiJson(`${srv.baseUrl}/api/health`);
    assert.equal(health.data.panelTokenConfigured, true);
    assert.equal(health.data.setupRequired, false);

    const claim = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'should-not-work-12345' },
    });
    assert.equal(claim.status, 409);

    const login = await apiJson(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      origin: srv.origin,
      body: { token },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.role, 'owner');
  } finally {
    await srv.close();
  }
});

test('VersionCatalog lifts 1.21.132 cap for official Mojang URLs while preserving validation guards', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ncraft-catalog-'));
  try {
    const validCatalog = {
      versions: [
        {
          version: '1.26.0.1',
          clientVersion: '1.26.0',
          channel: 'stable',
          label: 'Bedrock 1.26.0 · BDS 1.26.0.1',
          downloadUrl: 'https://www.minecraft.net/bedrockdedicatedserver/bin-linux/bedrock-server-1.26.0.1.zip',
          releaseDate: '2026-06-01',
        },
        {
          version: '1.12.1.1',
          clientVersion: '1.12.1',
          channel: 'stable',
          label: 'Bedrock 1.12.1 · BDS 1.12.1.1',
          downloadUrl: 'https://minecraft.azureedge.net/bedrockdedicatedserver/bin-linux/bedrock-server-1.12.1.1.zip',
          releaseDate: null,
        },
        {
          version: '1.9.0.15',
          clientVersion: '1.9.0',
          channel: 'stable',
          label: 'Bedrock 1.9.0 · BDS 1.9.0.15',
          downloadUrl: 'https://minecraft.net/bedrockdedicatedserver/bin-linux/bedrock-server-1.9.0.15.zip',
          releaseDate: null,
        },
      ],
    };
    await writeFile(path.join(tempDir, 'versions.json'), JSON.stringify(validCatalog), 'utf8');
    const catalog = new VersionCatalog(tempDir, path.join(tempDir, 'missing-seed.json'));
    await catalog.load();
    assert.equal(catalog.all().length, 3);
    assert.equal(catalog.get('1.26.0.1')?.clientVersion, '1.26.0');

    // Numeric descending grouping keeps 1.26 > 1.12 > 1.9
    const grouped = toGroupedBdsOptions(catalog.publicEntries());
    assert.deepEqual(grouped.map((g) => g.group), ['1.26', '1.12', '1.9']);

    // Reject non-Mojang host
    await writeFile(
      path.join(tempDir, 'versions.json'),
      JSON.stringify({
        versions: [{ ...validCatalog.versions[0], downloadUrl: 'https://evil.example.com/bedrockdedicatedserver/bin-linux/bedrock-server-1.26.0.1.zip' }],
      }),
      'utf8',
    );
    await assert.rejects(() => catalog.load(), /domaine officiel Minecraft/);

    // Reject insecure HTTP URL
    await writeFile(
      path.join(tempDir, 'versions.json'),
      JSON.stringify({
        versions: [{ ...validCatalog.versions[0], downloadUrl: 'http://www.minecraft.net/bedrockdedicatedserver/bin-linux/bedrock-server-1.26.0.1.zip' }],
      }),
      'utf8',
    );
    await assert.rejects(() => catalog.load(), /domaine officiel Minecraft/);

    // Reject duplicate version IDs
    await writeFile(
      path.join(tempDir, 'versions.json'),
      JSON.stringify({
        versions: [validCatalog.versions[0], validCatalog.versions[0]],
      }),
      'utf8',
    );
    await assert.rejects(() => catalog.load(), /en double/);

    // Reject malformed version string
    await writeFile(
      path.join(tempDir, 'versions.json'),
      JSON.stringify({
        versions: [{ ...validCatalog.versions[0], version: '1.26.bad' }],
      }),
      'utf8',
    );
    await assert.rejects(() => catalog.load(), /Identifiant de version invalide/);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('tunnel setup defaults to portwarp, enforces provider/role guards, supports GET network-check, and parses Localtonet UDP payload', async () => {
  const srv = await startTestServer();
  try {
    const setup = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'StrongOwnerPassword!123' },
    });
    assert.equal(setup.status, 201);
    const ownerToken = String(setup.data.token);

    const status = await apiJson(`${srv.baseUrl}/api/server/status`, { token: ownerToken });
    assert.equal(status.status, 200);
    assert.equal(status.data.tunnelProvider, 'portwarp');
    assert.ok(status.data.portwarpSetup);
    assert.ok(status.data.playitSetup);
    assert.ok(status.data.localtonetSetup);
    const excluded = status.data.excludedSubsystems as { tunnels?: boolean; chatbot?: boolean };
    assert.equal(excluded.tunnels, false);
    assert.equal(excluded.chatbot, true);

    // Default provider accepts portwarp retry and reports honest missing-binary status
    const retryRes = await apiJson(`${srv.baseUrl}/api/server/portwarp/retry`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: {},
    });
    assert.equal(retryRes.status, 202);
    const retryPortwarp = retryRes.data.portwarp as { status?: string; error?: string | null };
    assert.ok(retryPortwarp?.status);
    if (retryPortwarp.status === 'client_missing') {
      assert.match(String(retryPortwarp.error ?? ''), /pwrp|Portwarp/i);
      assert.doesNotMatch(String(retryPortwarp.error ?? ''), /introuvable|Relance/i);
    }

    const playitRes = await apiJson(`${srv.baseUrl}/api/server/playit/setup`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: {},
    });
    assert.equal(playitRes.status, 409);

    // Create viewer account and verify secrets/codes/URLs are redacted
    const viewerCreate = await apiJson(`${srv.baseUrl}/api/auth/users`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { username: 'viewer_audit', role: 'viewer', password: 'ViewerPassword!123' },
    });
    assert.equal(viewerCreate.status, 201);

    const viewerLogin = await apiJson(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      origin: srv.origin,
      body: { username: 'viewer_audit', password: 'ViewerPassword!123' },
    });
    assert.equal(viewerLogin.status, 200);
    const viewerToken = String(viewerLogin.data.token);

    const viewerStatus = await apiJson(`${srv.baseUrl}/api/server/status`, { token: viewerToken });
    assert.equal(viewerStatus.status, 200);
    const viewerPortwarp = viewerStatus.data.portwarpSetup as { verificationUrl?: unknown; userCode?: unknown };
    const viewerPlayit = viewerStatus.data.playitSetup as { claimUrl?: unknown };
    assert.equal(viewerPortwarp.verificationUrl, null);
    assert.equal(viewerPortwarp.userCode, null);
    assert.equal(viewerPlayit.claimUrl, null);

    // Viewer cannot trigger portwarp retry
    const viewerRetry = await apiJson(`${srv.baseUrl}/api/server/portwarp/retry`, {
      method: 'POST',
      origin: srv.origin,
      token: viewerToken,
      body: {},
    });
    assert.equal(viewerRetry.status, 403);

    // Live UDP probe responds on GET /api/server/network-check?source=local
    const probe = await apiJson(`${srv.baseUrl}/api/server/network-check?source=local`, {
      token: ownerToken,
    });
    assert.equal(probe.status, 200);
    assert.equal(probe.data.source, 'local');

    // Localtonet Bedrock UDP tunnel matcher
    const matched = findBedrockUdpTunnel([
      {
        id: 't1',
        title: 'Web',
        protocolType: 'HTTP',
        clientPort: 80,
        serverDomain: 'web.localtonet.net',
        serverPort: 80,
        connectionStatus: true,
      },
      {
        id: 't2',
        title: 'Bedrock UDP',
        protocolType: 'UDP',
        clientPort: 19132,
        serverDomain: 'eu-1.localtonet.net',
        serverPort: 41932,
        connectionStatus: true,
      },
    ], 19132);
    assert.ok(matched);
    assert.equal(matched.address, 'eu-1.localtonet.net:41932');
  } finally {
    await srv.close();
  }
});

test('live player connect/disconnect updates PlayerRoster, GET /players, adapter mapping, and WebSocket clients immediately', async () => {
  const connected = parsePlayerLifecycleDetails('[2026-12-24 02:05:29:645 INFO] Player connected: Jcexans3575, xuid: 2535408392300798');
  assert.deepEqual(connected, {
    action: 'connected',
    playerKey: 'xuid:2535408392300798',
    xuid: '2535408392300798',
    name: 'Jcexans3575',
  });

  const spawned = parsePlayerLifecycleDetails('[2026-12-24 02:05:40:654 INFO] Player Spawned: Jcexans3575 xuid: 2535408392300798, pfid: 7bdafcb3e9254e37');
  assert.deepEqual(spawned, {
    action: 'connected',
    playerKey: 'xuid:2535408392300798',
    xuid: '2535408392300798',
    name: 'Jcexans3575',
  });

  const disconnected = parsePlayerLifecycleDetails('[2026-12-24 02:10:01:000 INFO] Player disconnected: Jcexans3575, xuid: 2535408392300798');
  assert.equal(disconnected?.action, 'disconnected');

  const srv = await startTestServer();
  try {
    const setup = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'StrongOwnerPassword!123' },
    });
    assert.equal(setup.status, 201);
    const ownerToken = String(setup.data.token);

    await srv.instance.state.setActiveConfig({
      version: '1.20.80.05',
      serverName: 'Nebula Bedrock',
      levelName: 'world',
      gamemode: 'survival',
      difficulty: 'normal',
      maxPlayers: 10,
      adminXuids: ['2535408392300798'],
      seed: '',
      viewDistance: 12,
      allowCheats: false,
      eulaAccepted: true,
    });

    const ticketRes = await apiJson(`${srv.baseUrl}/api/auth/ws-ticket`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
    });
    assert.equal(ticketRes.status, 200);
    const ticket = String(ticketRes.data.ticket);
    const wsUrl = srv.origin.replace('http://', 'ws://') + `/api/server/console?ticket=${encodeURIComponent(ticket)}`;

    const receivedFrames: Array<Record<string, unknown>> = [];
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { Origin: srv.origin } });
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        receivedFrames.push(msg);
        if (msg.type === 'snapshot') {
          srv.instance.bedrockConsole.emit('players', 1);
          srv.instance.bedrockConsole.emit('player', connected);
        } else if (msg.type === 'players') {
          const playersList = msg.players as Array<{ name: string; online: boolean; isOperator?: boolean }>;
          if (playersList.some((p) => p.name === 'Jcexans3575' && p.online)) {
            ws.close(1000, 'done');
            resolve();
          }
        }
      });
    });

    const livePlayersMsg = receivedFrames.find((f) => f.type === 'players');
    assert.ok(livePlayersMsg);
    assert.equal(livePlayersMsg.playersOnline, 1);
    const wsPlayers = livePlayersMsg.players as Array<{ name: string; xuid: string | null; online: boolean; isOperator?: boolean }>;
    assert.equal(wsPlayers[0]?.name, 'Jcexans3575');
    assert.equal(wsPlayers[0]?.online, true);
    assert.equal(wsPlayers[0]?.isOperator, true);

    const restPlayers = await apiJson(`${srv.baseUrl}/api/server/players`, { token: ownerToken });
    assert.equal(restPlayers.status, 200);
    const mapped = mapNcraftPlayers(
      restPlayers.data.players as Parameters<typeof mapNcraftPlayers>[0],
      restPlayers.data.admins as string[],
    );
    assert.equal(mapped.length, 1);
    assert.equal(mapped[0]?.online, true);
    assert.equal(mapped[0]?.isOperator, true);

    const statusUpdate = extractNcraftServerUpdate({
      server: { status: 'running', playersOnline: 1, cpuPercent: 12.5, memoryBytes: 512_000_000 },
      pipeline: { step: 'running' },
    });
    assert.equal(statusUpdate.playersOnline, 1);
  } finally {
    await srv.close();
  }
});

test('mc-api.io integration resolves Bedrock gamertags to exact 64-bit XUIDs, proxies avatars with RBAC, and runs external probes', async () => {
  const fakePng = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  const mockFetch: McApiFetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/uuid/Jcexans3575/BEDROCK') {
      return new Response(
        '{"name":"Jcexans3575","uuid":"00000000-0000-0000-0009-01f8a22731ae","xuid":2535408392300798}',
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.pathname === '/profile/2535408392300798') {
      return new Response(
        '{"name":"Jcexans3575","uuid":"00000000-0000-0000-0009-01f8a22731ae","xuid":2535408392300798}',
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.pathname === '/uuid/SteveBedrock/BEDROCK') {
      return new Response(
        '{"name":"SteveBedrock","uuid":"00000000-0000-0000-0009-01f112233445","xuid":2535412894129841}',
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.pathname === '/profile/2535412894129841') {
      return new Response(
        '{"name":"SteveBedrock","uuid":"00000000-0000-0000-0009-01f112233445","xuid":2535412894129841}',
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.pathname.startsWith('/render/')) {
      return new Response(fakePng, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }
    if (url.pathname === '/server/BEDROCK/play.example.net/19132') {
      return new Response(
        JSON.stringify({
          online: true,
          address: '198.51.100.10',
          hostname: 'play.example.net',
          port: 19132,
          motd: 'Nebula Craft Live',
          version: '1.21.131.1',
          protocol: 800,
          onlinePlayers: 2,
          maxPlayers: 10,
          ping: 34,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  };

  // Unit guard checks on McApiClient (64-bit integer precision + SSRF protection)
  const standalone = new McApiClient({ fetchImpl: mockFetch });
  const lookedUp = await standalone.lookupBedrockPlayer('Jcexans3575');
  assert.equal(lookedUp.xuid, '2535408392300798');
  await assert.rejects(() => standalone.probeBedrockServer('127.0.0.1', 19132), /public tunnel/i);
  await assert.rejects(() => standalone.probeBedrockServer('192.168.1.10', 19132), /public tunnel/i);

  const srv = await startTestServer(undefined, { mcApiFetch: mockFetch });
  try {
    const setup = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'StrongOwnerPassword!123' },
    });
    assert.equal(setup.status, 201);
    const ownerToken = String(setup.data.token);

    // Create dummy server directory + activeConfig so saveConfiguration / access/admins work
    await rm(srv.instance.pipeline.serverDirectoryPath, { recursive: true, force: true }).catch(() => undefined);
    const { mkdir } = await import('node:fs/promises');
    await mkdir(srv.instance.pipeline.serverDirectoryPath, { recursive: true });
    await writeFile(path.join(srv.instance.pipeline.serverDirectoryPath, 'bedrock_server'), '');
    await srv.instance.state.setActiveConfig({
      version: '1.21.131.1',
      serverName: 'Nebula Craft Live',
      levelName: 'world',
      gamemode: 'survival',
      difficulty: 'normal',
      maxPlayers: 10,
      adminXuids: ['2535412894129841'],
      seed: '',
      viewDistance: 12,
      allowCheats: false,
      eulaAccepted: true,
    });

    // 1. PUT /access/admins accepts gamertag and writes resolved XUID to state + permissions.json
    const adminsUpdate = await apiJson(`${srv.baseUrl}/api/server/access/admins`, {
      method: 'PUT',
      origin: srv.origin,
      token: ownerToken,
      body: { adminXuids: ['Jcexans3575'] },
    });
    assert.equal(adminsUpdate.status, 200);
    assert.deepEqual(adminsUpdate.data.admins, ['2535408392300798']);
    const permissionsRaw = await readFile(path.join(srv.instance.pipeline.serverDirectoryPath, 'permissions.json'), 'utf8');
    assert.match(permissionsRaw, /2535408392300798/);

    // 2. GET /mc-api/lookup works for owner/operator and rejects viewer
    const lookupRes = await apiJson(`${srv.baseUrl}/api/server/mc-api/lookup?query=SteveBedrock`, {
      token: ownerToken,
    });
    assert.equal(lookupRes.status, 200);
    assert.equal(lookupRes.data.xuid, '2535412894129841');

    const viewerCreate = await apiJson(`${srv.baseUrl}/api/auth/users`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { username: 'viewer_mcapi', role: 'viewer', password: 'ViewerPassword!123' },
    });
    assert.equal(viewerCreate.status, 201);
    const viewerLogin = await apiJson(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      origin: srv.origin,
      body: { username: 'viewer_mcapi', password: 'ViewerPassword!123' },
    });
    const viewerToken = String(viewerLogin.data.token);

    const viewerLookup = await apiJson(`${srv.baseUrl}/api/server/mc-api/lookup?query=Jcexans3575`, {
      token: viewerToken,
    });
    assert.equal(viewerLookup.status, 403);

    // 3. Allowlist auto-resolves XUID from gamertag when xuid is omitted
    const allowRes = await apiJson(`${srv.baseUrl}/api/server/moderation/allowlist`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { name: 'SteveBedrock' },
    });
    assert.equal(allowRes.status, 201);
    assert.equal((allowRes.data.entry as { xuid?: string }).xuid, '2535412894129841');

    // 4. Avatar proxy serves PNG for both owner (raw XUID) and viewer (HMAC player ID)
    srv.instance.bedrockConsole.emit('player', {
      action: 'connected',
      playerKey: 'xuid:2535408392300798',
      xuid: '2535408392300798',
      name: 'Jcexans3575',
    });
    await new Promise((r) => setTimeout(r, 20));
    const viewerPlayers = await apiJson(`${srv.baseUrl}/api/server/players`, { token: viewerToken });
    const viewerPlayerId = String((viewerPlayers.data.players as Array<{ id: string }>)[0]!.id);
    assert.match(viewerPlayerId, /^player:/);

    const avatarResp = await fetch(`${srv.baseUrl}/api/server/players/${encodeURIComponent(viewerPlayerId)}/avatar?style=bust&size=128`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    assert.equal(avatarResp.status, 200);
    assert.equal(avatarResp.headers.get('content-type'), 'image/png');
    const avatarBytes = Buffer.from(await avatarResp.arrayBuffer());
    assert.deepEqual(avatarBytes, fakePng);

    // Viewer cannot probe arbitrary gamertags/XUIDs on avatar proxy
    const viewerArbitraryAvatar = await fetch(`${srv.baseUrl}/api/server/players/SteveBedrock/avatar`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    assert.equal(viewerArbitraryAvatar.status, 204);

    // 5. External mc-api.io network probe uses public tunnel address
    await srv.instance.state.updatePortwarp({ status: 'running', address: 'play.example.net:19132' });
    await srv.instance.state.updateServer({ status: 'running', pid: process.pid });
    // Simulate ready console state via test harness internal field override for probe test
    Object.defineProperty(srv.instance.bedrockConsole, 'isReady', { value: true, configurable: true });
    const externalProbe = await apiJson(`${srv.baseUrl}/api/server/network-check?source=external`, {
      token: ownerToken,
    });
    assert.equal(externalProbe.status, 200);
    assert.equal(externalProbe.data.status, 'reachable');
    assert.equal(externalProbe.data.source, 'external');
    assert.equal(externalProbe.data.latencyMs, 34);
    assert.equal((externalProbe.data.external as { onlinePlayers?: number }).onlinePlayers, 2);
  } finally {
    await srv.close();
  }
});

test('editable welcome message persists settings, enforces RBAC/validation, and dispatches sanitized tellraw on player join', async () => {
  const { WelcomeMessageManager, buildWelcomeTellrawCommand } = await import('../server/bedrock/welcomeMessage.ts');
  const srv = await startTestServer();
  try {
    const setup = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'owner-password-123' },
    });
    const ownerToken = String(setup.data.token);

    const viewerUser = await apiJson(`${srv.baseUrl}/api/auth/users`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { username: 'viewer1', password: 'viewer-password-123', role: 'viewer' },
    });
    assert.equal(viewerUser.status, 201);
    const viewerLogin = await apiJson(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      origin: srv.origin,
      body: { username: 'viewer1', password: 'viewer-password-123' },
    });
    const viewerToken = String(viewerLogin.data.token);

    // Viewer cannot mutate welcome message
    const viewerPut = await apiJson(`${srv.baseUrl}/api/server/welcome-message`, {
      method: 'PUT',
      origin: srv.origin,
      token: viewerToken,
      body: { enabled: true, message: 'Hacked', delivery: 'broadcast' },
    });
    assert.equal(viewerPut.status, 403);

    // Cannot enable with empty message
    const emptyPut = await apiJson(`${srv.baseUrl}/api/server/welcome-message`, {
      method: 'PUT',
      origin: srv.origin,
      token: ownerToken,
      body: { enabled: true, message: '   ', delivery: 'private' },
    });
    assert.equal(emptyPut.status, 400);

    // Owner updates welcome message (multi-line with variables)
    const updatePut = await apiJson(`${srv.baseUrl}/api/server/welcome-message`, {
      method: 'PUT',
      origin: srv.origin,
      token: ownerToken,
      body: {
        enabled: true,
        message: 'Welcome {player} to {server}!\nEnjoy worlds/{world} ({online}/{maxPlayers})',
        delivery: 'private',
      },
    });
    assert.equal(updatePut.status, 200);
    assert.equal((updatePut.data.welcomeMessage as { enabled: boolean }).enabled, true);

    // /status reflects updated welcome message
    const statusRes = await apiJson(`${srv.baseUrl}/api/server/status`, { token: ownerToken });
    assert.equal((statusRes.data.welcomeMessage as { enabled: boolean }).enabled, true);
    assert.match((statusRes.data.welcomeMessage as { message: string }).message, /Welcome \{player\}/);

    // Re-load from disk with fast test timers and spy on sendCommand
    const sentCommands: string[] = [];
    Object.defineProperty(srv.instance.bedrockConsole, 'isRunning', { value: true, configurable: true });
    Object.defineProperty(srv.instance.bedrockConsole, 'isReady', { value: true, configurable: true });
    srv.instance.bedrockConsole.sendCommand = (cmd: string) => {
      sentCommands.push(cmd);
      return true;
    };

    const fastWelcome = new WelcomeMessageManager(
      srv.instance.pipeline.serverDirectoryPath ? path.dirname(srv.instance.pipeline.serverDirectoryPath) : '',
      srv.instance.bedrockConsole,
      srv.instance.state,
      { fallbackDelayMs: 60, spawnDelayMs: 0 },
    );
    await fastWelcome.shutdown();

    // Update active config for placeholder rendering & test live controller
    await srv.instance.state.setActiveConfig({
      version: '1.21.131.1',
      serverName: 'Nebula Realm',
      levelName: 'SurvivalMain',
      gamemode: 'survival',
      difficulty: 'normal',
      maxPlayers: 12,
      adminXuids: ['2535408392300798'],
      seed: '',
      viewDistance: 10,
      allowCheats: false,
      eulaAccepted: true,
    });

    // POST /welcome-message/test dispatches tellraw to live Bedrock console
    const testSendRes = await apiJson(`${srv.baseUrl}/api/server/welcome-message/test`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { playerName: 'Jcexans3575' },
    });
    assert.equal(testSendRes.status, 200);
    assert.equal(sentCommands.length, 1);
    assert.match(sentCommands[0]!, /^tellraw "Jcexans3575" \{"rawtext":\[\{"text":".*Nebula Realm.*SurvivalMain/);
    assert.ok(!/[\r\n\0]/.test(sentCommands[0]!));

    // Player connected + spawned emits exactly one welcome message (after ~200ms spawn delay on instance manager)
    srv.instance.bedrockConsole.emit('player', {
      action: 'connected',
      playerKey: 'xuid:2535408392300798',
      xuid: '2535408392300798',
      name: 'Jcexans3575',
    });
    srv.instance.bedrockConsole.emit('playerSpawned', {
      action: 'connected',
      playerKey: 'xuid:2535408392300798',
      xuid: '2535408392300798',
      name: 'Jcexans3575',
    });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(sentCommands.length, 2);
    assert.match(sentCommands[1]!, /^tellraw "Jcexans3575" /);

    // Wait past fallback window to verify no duplicate welcome was sent
    await new Promise((r) => setTimeout(r, 1700));
    assert.equal(sentCommands.length, 2);

    // Disconnect clears session so next join welcomes again
    srv.instance.bedrockConsole.emit('player', {
      action: 'disconnected',
      playerKey: 'xuid:2535408392300798',
      xuid: '2535408392300798',
      name: 'Jcexans3575',
    });

    // Injection guard on target name & raw text
    const injectedCmd = buildWelcomeTellrawCommand('private', 'Evil"\n@a', 'Hi!\nLine2 "quoted"');
    assert.ok(injectedCmd);
    assert.ok(!/[\r\n\0]/.test(injectedCmd));
    assert.match(injectedCmd, /^tellraw "Evila" \{"rawtext":\[\{"text":"Hi!\\nLine2 \\"quoted\\""\}\]\}$/);
  } finally {
    await srv.close();
  }
});

test('live Bedrock gamerules enforce RBAC, persist overrides, dispatch live commands, and sync from Bedrock output', async () => {
  const { parseGameruleCommandOutput } = await import('../server/bedrock/gamerules.ts');
  const parsedSample = parseGameruleCommandOutput([
    'keepInventory = true, showCoordinates = false, pvp = false, mobGriefing = true, tntExplodes = false',
  ]);
  assert.equal(parsedSample.keepinventory, true);
  assert.equal(parsedSample.showcoordinates, false);
  assert.equal(parsedSample.pvp, false);
  assert.equal(parsedSample.mobgriefing, true);
  assert.equal(parsedSample.tntexplodes, false);

  const srv = await startTestServer();
  try {
    const setup = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'owner-password-123' },
    });
    const ownerToken = String(setup.data.token);

    const viewerUser = await apiJson(`${srv.baseUrl}/api/auth/users`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { username: 'viewer1', password: 'viewer-password-123', role: 'viewer' },
    });
    assert.equal(viewerUser.status, 201);
    const viewerLogin = await apiJson(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      origin: srv.origin,
      body: { username: 'viewer1', password: 'viewer-password-123' },
    });
    const viewerToken = String(viewerLogin.data.token);

    // Viewer cannot mutate or sync gamerules
    const viewerPut = await apiJson(`${srv.baseUrl}/api/server/gamerules`, {
      method: 'PUT',
      origin: srv.origin,
      token: viewerToken,
      body: { keepinventory: true },
    });
    assert.equal(viewerPut.status, 403);

    const viewerSync = await apiJson(`${srv.baseUrl}/api/server/gamerules/sync`, {
      method: 'POST',
      origin: srv.origin,
      token: viewerToken,
    });
    assert.equal(viewerSync.status, 403);

    // Unsupported gamerule fails validation
    const badPut = await apiJson(`${srv.baseUrl}/api/server/gamerules`, {
      method: 'PUT',
      origin: srv.origin,
      token: ownerToken,
      body: { notARule: true },
    });
    assert.equal(badPut.status, 400);

    // Offline update saves overrides cleanly without sending live commands
    const offlinePut = await apiJson(`${srv.baseUrl}/api/server/gamerules`, {
      method: 'PUT',
      origin: srv.origin,
      token: ownerToken,
      body: { keepinventory: true, showcoordinates: true },
    });
    assert.equal(offlinePut.status, 200);
    assert.equal(offlinePut.data.appliedLive, false);
    const offlineRules = (offlinePut.data.gamerules as { rules: Record<string, boolean> }).rules;
    assert.equal(offlineRules.keepinventory, true);
    assert.equal(offlineRules.showcoordinates, true);

    // Live server dispatches gamerule command immediately and supports syncing
    const sentCommands: string[] = [];
    Object.defineProperty(srv.instance.bedrockConsole, 'isRunning', { value: true, configurable: true });
    Object.defineProperty(srv.instance.bedrockConsole, 'isReady', { value: true, configurable: true });
    srv.instance.bedrockConsole.sendCommand = (cmd: string) => {
      sentCommands.push(cmd);
      return true;
    };
    srv.instance.bedrockConsole.waitForCommandOutput = async () => [
      'keepInventory = false, showCoordinates = true, pvp = true, mobGriefing = false',
    ];

    const livePut = await apiJson(`${srv.baseUrl}/api/server/gamerules`, {
      method: 'PUT',
      origin: srv.origin,
      token: ownerToken,
      body: { pvp: false },
    });
    assert.equal(livePut.status, 200);
    assert.equal(livePut.data.appliedLive, true);
    assert.deepEqual(sentCommands, ['gamerule pvp false']);

    const syncRes = await apiJson(`${srv.baseUrl}/api/server/gamerules/sync`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
    });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.data.synced, true);
    const syncedRules = (syncRes.data.gamerules as { rules: Record<string, boolean> }).rules;
    assert.equal(syncedRules.keepinventory, false);
    assert.equal(syncedRules.showcoordinates, true);
    assert.equal(syncedRules.pvp, true);
    assert.equal(syncedRules.mobgriefing, false);

    // GET /status includes synced gamerules
    const statusRes = await apiJson(`${srv.baseUrl}/api/server/status`, { token: ownerToken });
    assert.equal((statusRes.data.gamerules as { rules: Record<string, boolean> }).rules.mobgriefing, false);
  } finally {
    await srv.close();
  }
});

test('backupBeforeStop persists with backward compatibility, appears in diagnostics, and captures pre-stop snapshot', async () => {
  const { mkdir } = await import('node:fs/promises');
  const srv = await startTestServer();
  try {
    const setup = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'owner-password-123' },
    });
    const ownerToken = String(setup.data.token);

    // Enable backupBeforeStop
    const enableRes = await apiJson(`${srv.baseUrl}/api/server/snapshots/settings`, {
      method: 'PUT',
      origin: srv.origin,
      token: ownerToken,
      body: {
        enabled: true,
        intervalHours: 6,
        retentionPerWorld: 5,
        maxStorageBytes: 2 * 1024 ** 3,
        backupBeforeStop: true,
      },
    });
    assert.equal(enableRes.status, 200);
    assert.equal((enableRes.data.settings as { backupBeforeStop: boolean }).backupBeforeStop, true);

    // Omitting backupBeforeStop preserves existing value for legacy callers
    const legacyRes = await apiJson(`${srv.baseUrl}/api/server/snapshots/settings`, {
      method: 'PUT',
      origin: srv.origin,
      token: ownerToken,
      body: {
        enabled: false,
        intervalHours: 12,
        retentionPerWorld: 5,
        maxStorageBytes: 2 * 1024 ** 3,
      },
    });
    assert.equal(legacyRes.status, 200);
    assert.equal((legacyRes.data.settings as { backupBeforeStop: boolean }).backupBeforeStop, true);

    // Diagnostics export reflects backupBeforeStop
    const diagRes = await apiJson(`${srv.baseUrl}/api/server/diagnostics/export`, { token: ownerToken });
    assert.equal(diagRes.status, 200);
    assert.equal(
      ((diagRes.data.snapshots as { settings: { backupBeforeStop: boolean } }).settings).backupBeforeStop,
      true,
    );

    // Create an active world folder & simulate running BDS to verify POST /stop captures a before-stop snapshot
    const worldFolder = 'PreStopWorld';
    const worldDir = path.join(srv.instance.worldManager.worldsDirectory, worldFolder);
    await mkdir(path.join(worldDir, 'db'), { recursive: true });
    await writeFile(path.join(worldDir, 'levelname.txt'), 'PreStopWorld', 'utf8');
    await writeFile(path.join(worldDir, 'level.dat'), 'BEDROCK-LEVEL-DAT', 'utf8');
    await writeFile(path.join(worldDir, 'db', 'CURRENT'), 'MANIFEST-000001\n', 'utf8');
    const levelSize = Buffer.byteLength('PreStopWorld', 'utf8');
    const datSize = Buffer.byteLength('BEDROCK-LEVEL-DAT', 'utf8');
    const currentSize = Buffer.byteLength('MANIFEST-000001\n', 'utf8');

    const activeConfig = {
      version: '1.21.131.1',
      serverName: 'PreStop Test',
      levelName: worldFolder,
      gamemode: 'survival' as const,
      difficulty: 'normal' as const,
      maxPlayers: 10,
      adminXuids: [],
      seed: '',
      viewDistance: 10,
      allowCheats: false,
      eulaAccepted: true,
    };
    await srv.instance.worldManager.ensureActiveWorld(activeConfig);
    await srv.instance.state.setActiveConfig(activeConfig);
    const matchedWorld = srv.instance.worldManager.findByVersionAndFolder('1.21.131.1', worldFolder);
    assert.ok(matchedWorld);

    await srv.instance.state.updateServer({ status: 'running', pid: process.pid });
    Object.defineProperty(srv.instance.bedrockConsole, 'isRunning', { value: true, configurable: true });
    Object.defineProperty(srv.instance.bedrockConsole, 'isReady', { value: true, configurable: true });
    Object.defineProperty(srv.instance.bedrockConsole, 'pid', { value: process.pid, configurable: true });
    srv.instance.bedrockConsole.sendCommand = () => true;
    srv.instance.bedrockConsole.waitForCommandOutput = async () => [
      'Data saved. Files are now ready to be copied.',
      `${worldFolder}/levelname.txt:${levelSize}, ${worldFolder}/level.dat:${datSize}, ${worldFolder}/db/CURRENT:${currentSize}`,
    ];
    srv.instance.pipeline.stop = async (prepare) => {
      await prepare?.();
      await srv.instance.state.updateServer({ status: 'stopped', pid: null });
    };

    const stopRes = await apiJson(`${srv.baseUrl}/api/server/stop`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
    });
    assert.equal(stopRes.status, 200);
    assert.equal(stopRes.data.stopped, true);
    assert.equal(stopRes.data.backupWarning, null);
    const snap = stopRes.data.backupSnapshot as { reason?: string; worldId?: string } | null;
    assert.ok(snap);
    assert.equal(snap.reason, 'before-stop');
    assert.equal(snap.worldId, matchedWorld.id);
  } finally {
    await srv.close();
  }
});

test('player roster tracks sessionStartedAt and cumulative totalPlaytimeSeconds, and quick actions enforce RBAC/validation', async () => {
  const srv = await startTestServer();
  try {
    const setup = await apiJson(`${srv.baseUrl}/api/auth/setup`, {
      method: 'POST',
      origin: srv.origin,
      body: { password: 'owner-password-123' },
    });
    const ownerToken = String(setup.data.token);

    const viewerUser = await apiJson(`${srv.baseUrl}/api/auth/users`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { username: 'viewer1', password: 'viewer-password-123', role: 'viewer' },
    });
    assert.equal(viewerUser.status, 201);
    const viewerLogin = await apiJson(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      origin: srv.origin,
      body: { username: 'viewer1', password: 'viewer-password-123' },
    });
    const viewerToken = String(viewerLogin.data.token);

    // Connect two players & wait >1s so playtime seconds accrue
    srv.instance.bedrockConsole.emit('player', {
      action: 'connected',
      playerKey: 'xuid:2535408392300798',
      xuid: '2535408392300798',
      name: 'Jcexans3575',
    });
    srv.instance.bedrockConsole.emit('player', {
      action: 'connected',
      playerKey: 'xuid:2535408392300799',
      xuid: '2535408392300799',
      name: 'AlexBedrock',
    });
    const initialRoster = srv.instance.players.list();
    const p1Online = initialRoster.find((p) => p.name === 'Jcexans3575');
    assert.ok(p1Online?.online);
    assert.ok(p1Online?.sessionStartedAt);
    assert.equal(p1Online?.totalPlaytimeSeconds, 0);

    await new Promise((r) => setTimeout(r, 1150));

    // Disconnect one player -> session clears & totalPlaytimeSeconds increments >= 1
    srv.instance.bedrockConsole.emit('player', {
      action: 'disconnected',
      playerKey: 'xuid:2535408392300798',
      xuid: '2535408392300798',
      name: 'Jcexans3575',
    });
    const afterDisconnect = srv.instance.players.list().find((p) => p.name === 'Jcexans3575');
    assert.equal(afterDisconnect?.online, false);
    assert.equal(afterDisconnect?.sessionStartedAt, null);
    assert.ok((afterDisconnect?.totalPlaytimeSeconds ?? 0) >= 1);

    // markAllOffline credits the remaining online player
    await srv.instance.players.markAllOffline();
    const p2Offline = srv.instance.players.list().find((p) => p.name === 'AlexBedrock');
    assert.equal(p2Offline?.online, false);
    assert.equal(p2Offline?.sessionStartedAt, null);
    assert.ok((p2Offline?.totalPlaytimeSeconds ?? 0) >= 1);

    // Viewer rejected from player quick actions
    const viewerAction = await apiJson(`${srv.baseUrl}/api/server/players/action`, {
      method: 'POST',
      origin: srv.origin,
      token: viewerToken,
      body: { name: 'Jcexans3575', action: 'heal' },
    });
    assert.equal(viewerAction.status, 403);

    // Simulate ready console to test quick action command dispatch & validation
    const sentCommands: string[] = [];
    Object.defineProperty(srv.instance.bedrockConsole, 'isRunning', { value: true, configurable: true });
    Object.defineProperty(srv.instance.bedrockConsole, 'isReady', { value: true, configurable: true });
    srv.instance.bedrockConsole.sendCommand = (cmd: string) => {
      sentCommands.push(cmd);
      return true;
    };

    const gmRes = await apiJson(`${srv.baseUrl}/api/server/players/action`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { name: 'Jcexans3575', action: 'gamemode', gamemode: 'creative' },
    });
    assert.equal(gmRes.status, 200);

    const healRes = await apiJson(`${srv.baseUrl}/api/server/players/action`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { name: 'Jcexans3575', action: 'heal' },
    });
    assert.equal(healRes.status, 200);

    const clearRes = await apiJson(`${srv.baseUrl}/api/server/players/action`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { name: 'Jcexans3575', action: 'clear-effects' },
    });
    assert.equal(clearRes.status, 200);

    const tpRes = await apiJson(`${srv.baseUrl}/api/server/players/action`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { name: 'Jcexans3575', action: 'tp-player', targetName: 'AlexBedrock' },
    });
    assert.equal(tpRes.status, 200);

    assert.deepEqual(sentCommands, [
      'gamemode creative "Jcexans3575"',
      'effect "Jcexans3575" instant_health 1 10 true',
      'effect "Jcexans3575" saturation 1 10 true',
      'effect "Jcexans3575" clear',
      'tp "Jcexans3575" "AlexBedrock"',
    ]);

    // Reject self-teleport & unsupported action
    const selfTpRes = await apiJson(`${srv.baseUrl}/api/server/players/action`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { name: 'Jcexans3575', action: 'tp-player', targetName: 'Jcexans3575' },
    });
    assert.equal(selfTpRes.status, 400);

    const badActionRes = await apiJson(`${srv.baseUrl}/api/server/players/action`, {
      method: 'POST',
      origin: srv.origin,
      token: ownerToken,
      body: { name: 'Jcexans3575', action: 'op' },
    });
    assert.equal(badActionRes.status, 400);
  } finally {
    await srv.close();
  }
});

test('BedrockRuntimeDependencies includes verified workingDirectory in LD_LIBRARY_PATH for bundled libCrypto.so', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'ncraft-rtdeps-'));
  try {
    const binaryPath = path.join(tempDir, 'bedrock_server');
    await writeFile(binaryPath, Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
    const seenPaths: string[] = [];
    const deps = new BedrockRuntimeDependencies(tempDir, {
      inspectBinary: async (_bin, searchPath) => {
        seenPaths.push(searchPath);
        const dirs = searchPath.split(path.delimiter).filter(Boolean);
        const hasWorkingDir = dirs[0] === path.resolve(tempDir);
        return {
          isElf: true,
          missingLibraries: hasWorkingDir ? [] : ['libCrypto.so'],
          compatibilityIssues: [],
          output: '',
        };
      },
    });
    await deps.ensureForBinary(binaryPath, tempDir);
    assert.equal(seenPaths.length, 1);
    assert.equal(seenPaths[0].split(path.delimiter)[0], path.resolve(tempDir));
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
