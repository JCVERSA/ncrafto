# Nebula Craft — Architecture & Security Reference

Nebula Craft (`n-craft`, repository `JCVERSA/ncrafto`) is a single-instance control panel for **Minecraft Bedrock Dedicated Server (BDS)**. It runs inside an existing Debian/Ubuntu `x86_64` container without Docker-in-Docker, an external database, or a compile step for the backend.

Everything below describes the code in this repository. Paths are authoritative: the HTTP entry point is `server.ts`, backend modules live in `server/`, and the dashboard lives in `src/`.

---

## 1. System topology

```text
Browser (React 19 SPA, self-hosted Space Grotesk & JetBrains Mono)
  │  Same-origin HTTPS + HttpOnly/SameSite=Strict session cookie
  ▼
server.ts (Express 4 + ws WebSocket server on /api/server/console)
  ├── Auth & security      server/auth.ts, server/security.ts, server/audit.ts
  ├── REST routers         server/routes/auth.routes.ts, server/routes/server.routes.ts
  ├── Persistent state     server/state.ts (atomic JSON; 5 s CPU/RAM kept in memory)
  ├── BDS core             server/bedrock/
  │   ├── deployPipeline.ts, installRelease.ts, configWriter.ts, advancedSettings.ts
  │   ├── console.ts (child stdin/stdout + BoundedLogFile + WS gateway)
  │   ├── worldManager.ts, packManager.ts, snapshots.ts, recovery.ts, scheduler.ts
  │   ├── worldSwitchJournal.ts, currentWorldPreflight.ts, extractArchive.ts
  │   ├── download.ts, runtimeDependencies.ts, processMetrics.ts, playerRoster.ts
  │   └── playerTracker.ts, welcomeMessage.ts, limits.ts
  ├── Tunnels              server/portwarp/, server/playit/, server/localtonet/
  ├── Ops                  server/preflight.ts, server/monitoring.ts, server/networkProbe.ts,
  │                        server/diagnostics.ts, server/moderation.ts, server/runtimeSettings.ts
  └── External lookup      server/mcApi/mcApiClient.ts (mc-api.io, server-side only)

src/                       React dashboard (Vite 8 + React 19 + Tailwind 4)
  ├── App.tsx              Shell: navigation, lazy tab mounting, overlays, toasts
  ├── views/               OverviewView, DeployView, WorldsView, DiagnosticsView,
  │                        OperationsView, ConsoleView (all lazy), DemoLoginView (eager)
  ├── components/          Shared UI primitives, drawers, modals, command palette
  ├── state/               usePanelSimulation.ts (client store), apiClient.ts,
  │                        ncraftAdapter.ts (DTO mapping), panelSimulationCore.ts (pure logic)
  ├── motion/              Motion tokens, presets, reduced-motion handling
  └── types/, utils/, data/, navigation/

scripts/                   Dependency-free Node tooling (no build step)
  ├── install.sh           Clone/update + launcher + optional system packages
  ├── env-*.mjs            Environment manager (schema → document → service → CLI/wizard)
  └── panel-port.mjs       Shared NCRAFT_PORT resolver used by manage.sh

manage.sh                  `ncraft` lifecycle manager (setup/start/stop/update/doctor/env)
tests/                     node:test suites, including the delivery-path guard
```

### Runtime and process model

- **Node.js 22.18+** is required. `server.ts` runs directly through Node's native TypeScript type stripping, so there is no backend build artefact: `npm run build` only produces the dashboard in `dist/`.
- `server.ts` calls `createNebulaServer({ startServices: false })`, mounts `dist/` plus the SPA fallback, attaches the WebSocket upgrade handler, and only then starts background services (metrics sampler, monitoring, snapshots, scheduler, recovery, tunnel runner).
- `SIGTERM`/`SIGINT` run one idempotent shutdown: begin pipeline shutdown, close the WebSocket gateway and every background service, then flush audit and state before the HTTP server closes.
- `manage.sh` is the process supervisor used in deployment: it serializes lifecycle operations with a lock, starts `node server.ts` with `NCRAFT_PORT` and `NODE_ENV=production`, and validates `/api/health` (HTTP 200, `ok === true`, `panelTokenConfigured === true`) against the PID's own socket before reporting success.
- **The panel outlives its launcher.** `manage.sh` starts it with `setsid node server.ts` (job control off so `setsid` execs Node in place and `$!` stays the panel's real PID), giving it a new session with no controlling terminal. A panel launched as a plain background child of a terminal session was SIGTERMed when that session ended — the journal showed a graceful shutdown after every start — while `nohup` only covers SIGHUP. Systems without `setsid` fall back to `nohup` with an explicit warning.
- Process ownership is one shared rule: `scripts/panel-entry.mjs` lists the accepted entry points (`server.ts`, plus `build/server.js` for older installs) and both `scripts/panel-port.mjs` and `scripts/uninstall-processes.mjs` read it. A `/proc` scan is only ever credited when the executable is Node, the cwd is this checkout, argv is exactly `node <accepted entry>` and the PID's own listening socket answers the health check. A PID file naming a live process that fails that rule is never signalled: when the panel port is free the record is moved aside as `panel.pid.unverified-<timestamp>`, which keeps `start`/`restart` usable after a PID reuse instead of deadlocking them.

### Dashboard port resolution and recovery

`server/panelPort.mjs` is the shared resolver, re-exported by `server/panelPort.ts` for `server.ts` and used by `scripts/panel-port.mjs` for `manage.sh`. Process `NCRAFT_PORT` wins over `.env` `NCRAFT_PORT`, otherwise the default is `3000`; explicit empty or invalid values fail. Generic system/file `PORT` is ignored by the panel and is never overwritten or exported with a replacement value. The manager passes only `NCRAFT_PORT` to its server child. A deployment that formerly relied on a custom `PORT` must explicitly set `NCRAFT_PORT`.

The narrow recovery path in `manage.sh` recognizes a would-be legacy startup conflict only when the dedicated setting is absent, a valid generic port differs from 3000, and a loopback TCP connection confirms an existing listener. Occupancy alone does not prove a previous startup failed; the manager starts the corrected default directly rather than reproducing a failing legacy start. It never binds the generic port or signals its occupant. It checks 3000 with a temporary IPv4 bind, validates configuration and local dependencies, then makes one managed start attempt. A successful `/api/health` requires HTTP 200, JSON `ok === true` and `panelTokenConfigured === true`, and `/proc` evidence that the expected Node entry point owns the socket before and after the request. Status and repeated starts use the same identity-aware health check; unverified PID files and unrelated listeners are not signalled. A lifecycle lock serializes managed starts/stops.

Only after successful health does the helper recheck the original configuration fingerprint and legacy conflict, create and sync a unique mode-0600 backup, then append `NCRAFT_PORT=3000` to the original inode. `server/envFile.mjs` mirrors the locked dotenv parser so multiline strings and colon/export syntax are not confused with standalone assignments; it verifies that all existing parsed values remain unchanged. The append retains existing bytes, owner, group, mode and inode rather than replacing `.env` and losing its ACL; symlinks, hardlinks, non-UTF-8, set-ID bits, unsafe/ambiguous syntax and concurrent edits are refused. A partial write is rolled back only when a stable snapshot exactly matches the old bytes plus a prefix of the append; otherwise the private backup may need to be restored. Fingerprint checks detect intervening edits but cannot make an in-place append atomic against non-cooperating writers. Like any pre-bind check, availability is subject to a race; an `EADDRINUSE` startup failure never takes over the new listener or writes a repair.

Missing builds/dependencies/tokens, unrelated invalid configuration, or application/network/tunnel failures do not by themselves trigger port recovery. If a confirmed conflict and a subsequent failure coexist, both are reported and no secret is printed. A healthy panel is left running if persistence fails. To avoid the existing Localtonet-default migration rewriting unrelated `.env` content during recovery or a later managed restart, managed starts defer that migration while passing the provider it would have selected. Explicit setup/update and direct server starts retain the existing migration behavior. A nonempty `DOTENV_KEY` disables automatic edits; when a vault exists, its effective configuration and inaccessible `/proc` state cannot be managed safely by this helper and require manual intervention. When no vault exists, normal managed starts follow dotenv's plaintext fallback without editing it.

---

## 2. Frontend module structure

- `src/main.tsx` — Mounts `App`.
- `src/App.tsx` — `MotionProvider` → `DialogProvider` → `DashboardShell`. Owns navigation state, lazy tab mounting, the mobile drawer, command palette, roster drawer, settings/about modals, and the toast stack.
- `src/views/`
  - `OverviewView.tsx` — Server lifecycle hero, tunnel relay state, live CPU/RAM chart, active-world summary.
  - `DeployView.tsx` — BDS version cartridge picker, world selector, gameplay properties, `admin`/`owner`-gated `adminXuids` editor.
  - `WorldsView.tsx` — Per-version world manager (import/export/rename/delete/switch) and per-world Bedrock pack manager.
  - `DiagnosticsView.tsx` — Preflight checks, deploy pipeline stepper, redacted diagnostics export.
  - `OperationsView.tsx` — Snapshots, crash recovery, resource alerts, player/XUID roster, moderation (allowlist/bans), `owner` account management, audit log.
  - `ConsoleView.tsx` — Live Bedrock `stdin`/`stdout` console over WebSocket.
  - `DemoLoginView.tsx` — Unauthenticated gate: backend sign-in, first-run owner claim, or the explicitly labelled UI demo.
- `src/state/`
  - `apiClient.ts` — `fetch` wrapper; the session token is held in JS memory only (never `localStorage`/`sessionStorage`) and also sent as `Authorization: Bearer` so cookie-less clients work.
  - `ncraftAdapter.ts` — Maps backend DTOs (`/api/server/status`, worlds, players, snapshots…) into panel types.
  - `usePanelSimulation.ts` — The client store and action surface (server control, worlds, packs, snapshots, moderation, console). Actions call the REST API when a backend session exists and otherwise exercise the labelled demo state.
  - `panelSimulationCore.ts` — Pure helpers (validation, presentation mapping, formatting, tab metadata) shared by views and tests.
- **Code splitting:** the six dashboard views are `React.lazy` imports inside a `Suspense` boundary and are only mounted once a tab is visited. `src/App.tsx` keeps the shell and login eager; Vite emits one chunk per view plus `vendor-react`, `vendor-motion`, and `vendor` chunks.
- **Motion:** `src/motion/` centralises durations, easings, variants and a reduced-motion hook; `MotionProvider` defaults to reduced motion when the OS asks for it.

---

## 3. Security & RBAC model

### Authentication & transport

- **Owner credential**: `PANEL_TOKEN` in `.env` (`0600`), verified with a SHA-256 digest and constant-time comparison, rejected if left at the example placeholder, and warned about below 32 bytes.
- **Named accounts**: `admin`, `operator`, and `viewer` stored in `data/panel-users.json` (`0600`) with random 16-byte salts and `crypto.scrypt` (64-byte derived keys, base64url).
- **Password derivation is asynchronous.** `/api/auth/login` is unauthenticated, so `scrypt` runs on the libuv pool rather than `scryptSync` on the event loop; unknown usernames derive against a fixed dummy salt so response time does not enumerate accounts.
- **Sessions**: in-memory map (12 h fixed TTL, capped at 4096 sessions with oldest-first eviction) keyed by a 32-byte random id. Cookie `nebula_panel_session`: `HttpOnly`, `SameSite=Strict`, `Path=/`, `Secure` in production or on an HTTPS request.
- **Rate limiting**: `/api/auth/login` allows 15 attempts per 5 minutes per peer address (bounded map), returning `429` beyond that. Peer addresses are taken from the socket, not `X-Forwarded-For`/`CF-Connecting-IP`; behind a tunnel every visitor therefore shares one bucket (15 failures lock sign-in for 5 minutes for everyone).
- **Transport & CSRF**: in production (`NODE_ENV=production`), `requireHttpsInProduction` rejects plain HTTP on both Express routes (except `/api/health`) and WebSocket upgrades. Its local exemption uses an **exact** loopback hostname match (`localhost`, `127.0.0.1`, `::1`) — `localhost.attacker.example` is not treated as loopback. "HTTPS" is direct TLS, `X-Forwarded-Proto: https`, or `CF-Visitor` `{"scheme":"https"}` — so a Cloudflare tunnel (`cloudflared`) or any TLS-terminating proxy works with no extra configuration. State-changing routes and WebSocket upgrades enforce `isSameOriginRequest` (`Origin`, falling back to `Referer`, with `Sec-Fetch-Site` as browser-enforced evidence) against `PANEL_ORIGIN`, the request authority, and `X-Forwarded-Host`.
- **Response headers**: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, `Permissions-Policy` (camera/microphone/geolocation denied), `Strict-Transport-Security` on HTTPS, `Cache-Control: no-store` for `/api/*`, and a `Content-Security-Policy` that allows only same-origin script/style/font/image sources (inline styles permitted for React style props) plus the exact same-host `ws://`/`wss://` origin needed by the console.
- **WebSocket auth**: `POST /api/auth/ws-ticket` issues a single-use, session-bound, 30-second ticket (max 256 outstanding). The console gateway consumes it during the upgrade, then re-resolves the principal on every message and every outbound frame.
- **Live revocation**: `PanelAuthService.onSessionChange` notifies active console sockets when a session is logged out, deleted, or re-roled; revoked sockets close with `4401` (session ended) or `4403` (permissions changed). Streamed downloads (`/worlds/:id/export`, `/snapshots/:id/download`) re-check the principal during the stream and abort if the role drops.

### Role enforcement & redaction

Least privilege is enforced server-side on every payload; the dashboard's own role switches never grant anything.

- **`viewer`**: Read-only. World `seed`s, `adminXuids`, observed admin lists (`GET /api/server/players`), and ephemeral setup/claim codes (Portwarp, Playit, Localtonet) are redacted across REST and WebSocket payloads. Cannot download `.mcworld` exports or snapshots, send console commands, or mutate moderation state.
- **`operator`**: Operational control (start/stop, deploy, gameplay settings, world import/rename/export, pack inspection, manual snapshot creation & download, tunnel/player actions) and a **strict allowlist** of console commands (`say`, `tell`, `msg`, `w`, `me`, `list`). The allowlist is used instead of a denylist because nested commands, functions, command blocks and future additions would bypass a denylist.
- **`admin`**: Full server, world, pack, snapshot, recovery, monitoring, moderation, `adminXuids`, privileged console, and audit-log access.
- **`owner`**: All `admin` privileges plus creating, re-roling, and deleting panel user accounts.

All mutations that can change hidden administrator XUIDs share one `exclusiveConfiguration` lock that re-reads the principal after the handler settles, so a demotion during a long request cannot complete a privileged write.

---

## 4. Environment manager

`ncraft env` is a dependency-free manager shipped as plain ES modules in `scripts/`; it runs directly under Node with no build step.

| Module | Responsibility |
| --- | --- |
| `env-schema.mjs` | Single metadata table: category, label, description, documented default, secret flag, required flag, restart requirement, and validation rule per variable. Exports `isSecretKey`, `validateValue`, and the category list. |
| `env-doc.mjs` | Lossless `.env` document model. `parseQuote`/`encodeValue` handle quotes, escapes, inline comments, and `export` prefixes; writes collapse duplicate keys and preserve every untouched line. `backupEnv` + `atomicWriteEnv` implement backup-then-rename. |
| `env-service.mjs` | Programmatic API (`inspect`, `setVariable`, `unsetVariable`, `importMissingDefaults`, `validateConfiguration`, `initEnvironment`). Both the CLI and the wizard use it, so tests exercise the same path users do. |
| `env-format.mjs` | Pure renderers (main menu, category table, variable card, validation report), status classification, and masking. Colors are opt-in via `colorEnabled`, which requires a TTY without `NO_COLOR`/`TERM=dumb`. |
| `env-wizard.mjs` | The interactive interface plus `readHiddenLine`, the raw-mode reader used for every masked prompt. |
| `env-manager.mjs` | CLI dispatcher: `init`, `list`, `status`, `get`, `set`, `set-stdin`, `add`, `reset`, `unset`, `validate`, `import`, `paths`, `edit`, `menu`, `migrate-tunnel-provider-default`. |

`schema → document → service → (CLI | wizard)` removes the parallel-array design that produced `descriptions[$i]: unbound variable`, and guarantees every supported variable has exactly one description and one validation rule.

### Safety invariants

1. **Secrets never render.** Listings and tables show a fixed `(masqué)` placeholder; only `get KEY --reveal` and the confirmed *Reveal* action print a value, and both are explicit. Secret values are refused as `argv` (`SECRET_KEYS` is derived from the schema) and only accepted through a masked prompt or `set-stdin`.
2. **Masked input is raw-mode.** Canonical-mode terminal echo is produced by the TTY driver, not by Node, so masking requires disabling echo: `readHiddenLine` puts the terminal in raw mode, consumes keystrokes without writing them back, and restores the previous mode.
3. **Writes are atomic and reversible.** Every mutation copies the prior file to `.env.backup-<UTC>` (mode `0600`, collision-safe) before a temp-file-plus-rename replacement. A symlinked `.env` is refused. Rolling back is `cp .env.backup-<stamp> .env`.
4. **Nothing unrelated is touched.** Comments, blank lines, unknown keys, `export` prefixes, quoting, and inline comments survive; only the targeted key's line is rewritten, and duplicates of that key collapse to one.
5. **Defaults are additive.** `import` adds only missing, non-blank template entries and never overwrites an existing value.
6. **Validation is local and honest.** No network call is made; a present API key is reported *present, not verified with the provider*. Blocking errors are limited to what the server enforces (missing `PANEL_TOKEN`, invalid port/URL/boolean/number, unknown tunnel provider, unknown timezone); provider gaps are warnings.
7. **Documented keys are real.** `.env.example` and the schema describe only variables the runtime actually reads; `tests/installer.test.ts` fails if a documented key is never referenced by `server/`, `server.ts`, `scripts/` or `manage.sh`. Deprecated keys (`PANEL_ORIGIN`, `PANEL_TRUST_PROXY`) are kept readable in existing files but are not offered as settings.
8. **No automatic restarts.** The wizard records restart-needed keys and offers a confirmed restart; the dedicated dashboard port is `NCRAFT_PORT` or 3000, independently of Railway's `ttyd`/generic `PORT`.

---

## 5. Storage & safety invariants

1. **Atomic JSON state.** `state.ts`, `audit.ts`, `monitoring.ts`, `playerRoster.ts`, `moderation.ts`, `snapshots.ts` and friends write through a temp file plus `rename`, with mode `0600`, `wx` creation, and quarantine of unreadable files instead of silent overwrite. The audit log is bounded to 1000 events.
2. **Non-destructive `BEDROCK_SERVER_DIR`**: `assertSafeServerDirectory` requires `path.basename(BEDROCK_SERVER_DIR) === 'server'`, forbids overlap with `DATA_DIR` or the repository root, and checks every ancestor against symlinks before mutating files.
3. **Version-isolated worlds**: Each managed world in `data/worlds.json` is bound to an exact BDS version and a server-generated folder (`worlds/ncraft_<hex>`), preventing accidental cross-version LevelDB corruption. World switches go through `worldSwitchJournal.ts` so an interrupted switch is recoverable.
4. **Archive safety (`extractArchive.ts`)**: absolute paths, `..`, drive letters, NUL bytes, symlink entries and unsupported file types are rejected; entry count and total uncompressed size are capped (`MAX_ARCHIVE_ENTRIES`, `MAX_UNPACKED_BYTES`) and every entry is written with `wx` so an existing file is never silently replaced. Uploads stream through a byte limiter (`BDS_MAX_ZIP_BYTES`, 256 MiB for packs) and `413` before buffering.
5. **Download allowlist (`download.ts`)**: only official Mojang BDS URLs (`minecraft.azureedge.net`, `www.minecraft.net`) with the expected `/bin-linux/bedrock-server-<version>.zip` path are fetched; redirects are followed manually and re-validated at every hop.
6. **Online snapshot consistency (`snapshots.ts`)**: sends `save hold`, polls `save query`, copies exact byte lengths for `db/*` and root world metadata, captures non-symlink root sidecar files within entry/byte/disk-headroom limits, and guarantees `save resume` in `finally` (including during `SIGTERM`/`SIGINT` shutdown).
7. **Legacy OpenSSL 1.1 isolation (`runtimeDependencies.ts`)**: inspects `bedrock_server` ELF `DT_NEEDED` entries via `ldd`. Only when `libssl.so.1.1` / `libcrypto.so.1.1` are missing does it fetch `focal-updates` metadata, verify Canonical's pinned OpenPGP signature (`InRelease` floor `2025-01-01`, max 24 h future skew, minimum patch `1.1.1f-1ubuntu2.22`) and the SHA-256 package digest, and unpack into `DATA_DIR/runtime/` scoped via `LD_LIBRARY_PATH` to that child process alone.
8. **Child-process secret scrubbing (`childEnvironment.ts`)**: strips `PANEL_TOKEN`, `LOCALTONET_*`, `PLAYIT_*`, AI keys and other panel secrets before spawning `bedrock_server` or tunnel binaries.

---

## 6. Delivery pipeline

```text
scripts/install.sh                        manage.sh (installed as `ncraft`)
  ├── system prerequisites (root+apt)     ├── setup   npm ci --ignore-scripts + vite build
  ├── clone / ff-update working branch    ├── start   node server.ts (NCRAFT_PORT, NODE_ENV=production)
  ├── optional Portwarp/Playit binaries   ├── stop    graceful shutdown, PID + socket verified
  └── symlink ncraft → manage.sh          ├── update  git pull --ff-only origin <branch> + npm ci + build
                                          ├── doctor  Node/system/tunnel/build/.env/libcurl checks
                                          └── env     delegated to scripts/env-manager.mjs
```

- **Delivery branch.** `scripts/install.sh` and `ncraft update` default to `arena/c912af56-ncrafto`
  (override with `NCRAFT_BRANCH`): the working branch is this repository's de
  facto main, and `main` may lag behind it.
- **One package manager.** `package-lock.json` is committed and every install path (`scripts/install.sh`, `ncraft setup`, `ncraft update`, CI) uses `npm ci --ignore-scripts`. There is no second lockfile, and CI fails on lockfile drift.
- **Node.js floor is 22.18.** `server.ts` relies on Node's native type stripping, so `package.json` `engines`, `manage.sh`, `scripts/install.sh` and CI all require 22.18+.
- **The version catalogue is both a seed and runtime state.** `server/versionCatalog.ts` reads `data/versions.json` as the tracked seed and writes `DATA_DIR/versions.json`; with the default `DATA_DIR=data` those are the same file, so the panel legitimately modifies a Git-tracked path. `.gitignore` ignores `data/*` and re-includes only `data/versions.json`, because the panel also writes `.ncraft-runtime-settings.json`, `welcome-message.json`, `allowlist/bans/moderation-settings.json` and a switch journal there — an explicit file list kept drifting and blocked updates. `scripts/update-guard.mjs` therefore treats any untracked file under DATA_DIR, plus a plain rewrite of the version catalogue, as runtime state (`ncraft update` parks it, restores the seed for the fast-forward, then puts the runtime copy back), while edits, deletions, renames, staged additions and untracked files still block the update and are reported by path. The same refusal also normalises permission-only changes (`chmod +x` on tracked files, which Git reports as modifications) after confirming every dirty path has a zero-line diff, so a mode change never pins an installation at an old revision.
- **No server build artefact.** Setup verifies `server.ts` and `dist/index.html`; `build/server.js` does not exist. Ownership checks still accept that path so a container created by an older release can be stopped and updated, but `server.ts` is the entry point the manager launches and the one `tests/panelEntry.test.ts` pins.
- **Tests guard delivery.** `tests/installer.test.ts` asserts the lockfile/`npm ci` contract, shell syntax of both scripts, the `node server.ts` entry point, the Node floor, the absence of removed subsystems, canonical repository and branch references, CI's install command, the "documented keys are read" rule, the documentation-layout rule, and lazy tab loading. `tests/panelEntry.test.ts` pins process ownership: the entry point extracted from `manage.sh` must be recognised by the shared identity helper, and no `/proc` consumer may hard-code a single script path.

---

## 7. Test coverage

`npm test` runs five suites with `node:test`:

| Suite | Scope |
| --- | --- |
| `backendApi.test.ts` | Health, first-run owner claim, `PANEL_TOKEN` precedence, 160-build catalog validation, RBAC across REST, moderation, tunnel provider guards, player roster + WebSocket revocation, mc-api lookups, welcome-message sanitisation, delivery hand-off. |
| `panelUi.test.ts` | Server-side rendering of every dashboard view and major component, role gating, motion presets, formatting helpers. |
| `installer.test.ts` | Delivery path: lockfile, shell syntax, entry point, Node floor, removed subsystems, repository/branch references, CI install command, documented-vs-read environment variables, documentation layout, lazy loading. |
| `metricHistory.test.ts` | Rolling metric window, de-duplication, capped history. |
| `telemetryFormat.test.ts`, `xuid.test.ts` | Threshold semantics, XUID decimal/hex conversion. |

These tests are static/offline by design. They do not prove a live BDS deploy, a real tunnel client, or a Microsoft/Xbox lookup; those require the target environment and are validated separately by the operator.
