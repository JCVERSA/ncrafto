<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/assets/nebula-craft-lockup-horizontal-white.svg">
    <img src="public/assets/nebula-craft-lockup-horizontal-black.svg" alt="Nebula Craft" width="560">
  </picture>
</h1>

<strong>A private, single-instance control panel for Minecraft Bedrock Dedicated Server.</strong><br>
Deploy and operate Bedrock from the Linux container you already have — without Docker-in-Docker or a database.

[![CI](https://github.com/JCVERSA/ncrafto/actions/workflows/ci.yml/badge.svg?branch=arena%2Fc912af56-ncrafto)](https://github.com/JCVERSA/ncrafto/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-22.18%2B-339933.svg?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/Platform-Linux%20x86_64-5E6AD2.svg?style=for-the-badge&logo=linux&logoColor=white)](#runtime-requirements)
[![Target](https://img.shields.io/badge/Target-Bedrock%20Dedicated%20Server-65449B.svg?style=for-the-badge)](https://www.minecraft.net/en-us/download/server/bedrock)
[![No Docker](https://img.shields.io/badge/No-Docker%20or%20database-2E7D32.svg?style=for-the-badge)](#what-you-get)

[What You Get](#what-you-get) · [Quick Start](#quick-start) · [Install & Requirements](#installation-and-runtime-requirements) · [RBAC & Operations](#access-control-snapshots-and-operations) · [Tunnels](#network-https-and-tunnels) · [Bedrock Packs](#bedrock-world-packs) · [Data & Safety](#persistent-data-and-security) · [Development](#development-and-validation)

</div>

<p align="center">
  <em>Nebula Craft is an independent community project. It is not affiliated with or endorsed by Microsoft or Mojang. Minecraft is a trademark of Microsoft.</em>
</p>

## What You Get

- **One control panel for one Bedrock instance.** Manage deployment, settings, server lifecycle, diagnostics, logs, and tunnel status from a browser dashboard.
- **Runs in your existing Linux container.** No Docker daemon, nested container, Dockerfile, or database is added. Configuration, state, logs, and tunnel data use local files; persist `DATA_DIR`.
- **Non-destructive deployment.** Deploy verifies and stages the server archive before applying it. Worlds, backups, custom packs, structures, and files not supplied by the archive are preserved.
- **A public UDP tunnel is optional.** Portwarp is the default provider; Localtonet and Playit remain explicit alternatives. Tunnels are created and approved by the operator, not silently provisioned by Nebula Craft.
- **Explicit security boundaries & role-based access control.** `PANEL_TOKEN` authenticates the `owner`, who can create scoped `admin`, `operator`, and `viewer` accounts. Secrets stay on the server, sensitive flows require operator/admin action, HTTPS is enforced in production (including WebSocket console upgrades), revoked sessions close active WebSockets immediately, and fonts (`Space Grotesk` and `JetBrains Mono`) are self-hosted locally with zero external CDN requests.
- **Snapshots, crash recovery, and auditability.** Capture online (`save hold` / `save query` / `save resume`, preserving active world pack bindings and root sidecars) or offline `.mcworld` snapshots, configure bounded crash-restart policies and resource alerts, test RakNet UDP reachability, export redacted diagnostics, and inspect a 1,000-event local audit log.

## Quick Start

These steps install Nebula Craft into an **existing Debian/Ubuntu Linux x86_64 container**. They do not install or start Bedrock automatically. Run the installer as root if you want it to install missing system packages; non-root containers must already have the prerequisites below.

### 1. Download and inspect the installer

```bash
curl -fsSL https://raw.githubusercontent.com/JCVERSA/ncrafto/arena/c912af56-ncrafto/scripts/install.sh -o /tmp/ncraft-install.sh
less /tmp/ncraft-install.sh
bash /tmp/ncraft-install.sh
```

The script installs or fast-forward updates the `arena/c912af56-ncrafto` branch of `JCVERSA/ncrafto` — this repository's de facto main, which carries the delivered code. Set `NCRAFT_BRANCH` to install another ref. Review the script before running it, especially as root. It does not start the panel or Bedrock when installation finishes.

### 2. Start the panel and retrieve its token

```bash
ncraft start
ncraft env get PANEL_TOKEN --reveal
```

Open the public **HTTPS URL** configured for your container and sign in with the token. Run the second command locally in the container only: never paste the token into chat, a dashboard field, Git, or a public issue.

### 3. Deploy and operate Bedrock

Use the authenticated dashboard to select and deploy a Bedrock build, then manage the server with **Start** and **Stop**. A successful Deploy starts Bedrock again after applying the update. Starting the panel alone does not start the game server.

Check the installation from the container with:

```bash
ncraft status
ncraft doctor
ncraft logs
```

## Installation and Runtime Requirements

### Existing-container installer

On Debian/Ubuntu amd64, the installer checks prerequisites and, when run as root with `apt`, can install missing system packages and Node.js 22. It clones or fast-forward-updates the repository, runs `npm ci --ignore-scripts`, checks the `server.ts` entry point, and builds the dashboard. Install scripts are skipped, so no package compiles native code during installation. OpenPGP.js verifies Ubuntu metadata; a separate `gpgv` package is not required.

The installer installs the official Portwarp `pwrp` CLI v0.3.7 only after its pinned SHA-256 is verified. It also offers the official Playit v1.0.10 binaries as a fallback, verified by SHA-256. Localtonet is retained as an inactive alternative. The installer does not run an unreviewed Portwarp script as root.

By default, the installer reuses the current directory if it is already a clone of `JCVERSA/ncrafto`; otherwise it uses `/root/ncrafto` as root or `~/ncrafto` as a regular user. Choose another location with:

```bash
bash /tmp/ncraft-install.sh --dir /opt/ncrafto
```

The installer and `ncraft update` follow `arena/c912af56-ncrafto` (override with `NCRAFT_BRANCH`). They use `git pull --ff-only`, refuse a dirty clone or a non-empty unrelated directory, and never replace `.env` secrets, the version catalog, or Bedrock data. The first setup creates `.env` with a random `PANEL_TOKEN` and mode `0600`; if a regular `.env` exists without a token, only that missing token is added. Migration changes the old default `TUNNEL_PROVIDER=localtonet` to `portwarp` once, recording a marker so a later explicit Localtonet choice is respected. A symlinked `.env` is never rewritten automatically: configure its target manually. A build or dependency failure does not delete the world. The installer does not start the panel or Bedrock.

For a manual installation into a clean clone:

```bash
bash scripts/install.sh --dir /path/to/ncrafto
# or, from the clone:
ncraft setup
ncraft start
```

### Runtime requirements

- Linux x86_64 / amd64; the Bedrock binary used by this project does not support ARM.
- glibc 2.29 or newer, `libcurl.so.4`, `dpkg-deb`, and `ldd`.
- Node.js 20.19+ or 22.12+; Node.js 22 LTS is recommended; npm is required.

When run as root with `apt`, `scripts/install.sh` installs Node.js 22, `libcurl4`, and basic system tools when needed. `ncraft setup` can install `dpkg` and `libc-bin` if `dpkg-deb` or `ldd` is missing and it has root privileges plus `apt`. In a non-root container, Node/npm and the system packages must already be available; otherwise setup reports the missing prerequisite and stops without touching worlds. `npm ci --ignore-scripts` installs and verifies OpenPGP.js; a separate `gpgv` package is not required for installation.

### Legacy OpenSSL runtime

Some older BDS releases require OpenSSL 1.1, which is end-of-life. Before starting or stopping an existing server, Nebula Craft inspects the binary. If those libraries are missing, it prepares them only for that BDS version in `DATA_DIR/runtime/`, after verifying the Ubuntu `InRelease` signature, index hash, and focal package. It does not install a global package, link to OpenSSL 3, or overwrite an incomplete local runtime. Checks and downloads happen before the currently running server is stopped.

### Memory and disk

Available memory below **4 GiB** is a warning, not a hard block. The build, tunnel client, and Bedrock share the container memory limit, so an out-of-memory termination is possible. Check free disk space before Deploy as well.

## `ncraft` Command Reference

The installer creates an `ncraft` link to `manage.sh`: `/usr/local/bin` for root or `~/.local/bin` for a regular user.

| Command | Behavior |
| --- | --- |
| `ncraft setup` | Runs `npm ci --ignore-scripts`, checks `server.ts`, and builds the dashboard. |
| `ncraft start` | Starts the panel in the background, detached into its own session (`setsid`), so ending the SSH/`ttyd` session that started it does not stop it. |
| `ncraft stop` | Gracefully stops the panel and its child processes. |
| `ncraft restart` | Restarts the panel. |
| `ncraft status` | Shows panel state, HTTP health, memory, and masked variables; when the panel is stopped it also reports the journal's last write time and any kernel OOM kills recorded by the container. |
| `ncraft logs` | Follows panel logs. |
| `ncraft update` | Fast-forward-updates `arena/c912af56-ncrafto`, runs `npm ci --ignore-scripts`, and builds without deploying Bedrock. Local edits block the update and are listed by path. Two harmless classes never block it: the panel's own rewrite of `data/versions.json` (the runtime copy is parked, the tracked seed restored for the fast-forward, then the runtime copy is put back) and `chmod +x` permission-only changes, which are restored when their diff contains no line change at all. |
| `ncraft doctor` | Checks Node, OpenPGP, system tools, selected tunnel, build, `.env`, `libcurl`, and memory. |
| `ncraft env` | Opens the interactive configuration manager (categories, validation, backups); secrets are masked. |
| `ncraft env list` | Lists every variable with its description, without revealing secrets. |
| `ncraft env status` | One-line-per-variable summary: configured, missing, or custom. |
| `ncraft env get KEY` | Reads a value; `--reveal` is required for a secret. |
| `ncraft env set KEY VALUE` | Updates one value without replacing unrelated lines or comments. |
| `ncraft env set PANEL_TOKEN` | Opens a masked prompt; the value is not placed in shell history. |
| `ncraft env add KEY VALUE` | Adds a custom variable; refuses to silently overwrite an existing key. |
| `ncraft env reset KEY` | Restores the documented default for a known variable. |
| `ncraft env unset KEY` | Removes one key. |
| `ncraft env validate [--json]` | Checks ports, URLs, booleans, ranges, and tunnel consistency; exits non-zero on blocking errors. |
| `ncraft env import` | Adds only the documented defaults that are missing; never overwrites a value. |
| `ncraft env edit` | Opens `.env` with `$EDITOR` or `vi`. |

`ncraft start` starts only the dashboard. Start Bedrock with **Start** in the dashboard. Closing a browser tab does not stop the panel; stopping the container stops the panel and its children. Bedrock does not automatically start after a container restart: open the dashboard and start it yourself.

The panel token is never printed by `setup`, `status`, `doctor`, or `env list`. To reveal it locally in the container:

```bash
ncraft env get PANEL_TOKEN --reveal
```

Do not publish or share that output. `ncraft env set` preserves unrelated `.env` values; remove an old `PLAYIT_SECRET_KEY` with `ncraft env unset PLAYIT_SECRET_KEY` if needed.

### Interactive environment manager

`ncraft env` with no argument opens a wizard on any real terminal. It reads a single metadata table (`scripts/env-schema.mjs`), so every value has exactly one category, description, default, and validation rule — the old parallel Bash arrays are gone, and with them the `descriptions[$i]: unbound variable` crash.

- **Categories:** General, Dashboard & security, Cloudflare & tunnels, Storage & data, Network & services, Advanced. Every supported variable is reachable, plus **View all variables**, **Add custom variable**, **Import missing defaults**, **Validate configuration**, **Open full editor**, and **Restart panel**.
- **Variable browser:** shows the name, the value (or a fixed `(masqué)` placeholder for secrets), whether it is configured, the documented default, a description, and whether a restart is required.
- **Per-variable actions:** edit, reveal a secret (explicit `o/N` confirmation), reset to the documented default, delete (explicit confirmation), and back.
- **Secrets:** masked entry reads the terminal in raw mode with echo disabled, so the value never appears on screen, in scrollback, or in a log. Short values are fully hidden and long ones never show more than the historical `abc…yz` shape in `list`/`get`. An empty answer never deletes anything: removal is always a separate, confirmed action.
- **Custom variables:** names must match `A-Z`, `0-9`, `_` (starting with a letter); an existing key asks before replacement, and any custom key is preserved and managed in later sessions.
- **Non-TTY:** without a terminal the manager prints the supported subcommands and exits with code `2` instead of starting a broken menu.

**Validation** distinguishes `VALIDE`, `AVERTISSEMENT`, `ERREUR`, and `OPTIONNEL` (not configured). A missing optional AI key is never blocking, and a present key is reported as *present, not verified with the provider* — Nebula Craft makes no network call during validation. Blocking scope is limited to what the server enforces: a missing `PANEL_TOKEN`, an out-of-range port, a malformed URL/boolean/number, an unknown tunnel provider, or an invalid timezone value. Tunnel gaps (`LOCALTONET_AUTH_TOKEN` missing while `TUNNEL_PROVIDER=localtonet`) are warnings, not errors.

**Backups and recovery:** every write copies the previous file to `.env.backup-<UTC timestamp>` (mode `0600`, unique even within the same second) and replaces `.env` atomically via a temporary file plus rename. Comments, blank lines, unknown keys, `export` prefixes, quoting, and inline comments on untouched lines are preserved verbatim; duplicate definitions of a key collapse to one line only when that key is written. A symlinked `.env` is refused rather than followed. To roll back: `cp .env.backup-<timestamp> .env && chmod 600 .env`.

**Restart requirements:** changes are saved immediately but never restart the panel automatically. The wizard records which keys need a restart and offers a confirmed **Restart panel** action; otherwise run `ncraft restart`. `NCRAFT_PORT` is the dedicated dashboard port; generic `PORT` is ignored (see below). The manager never stops Railway's `ttyd` on port 8080.

## Network, HTTPS, and Tunnels

The panel listens on `0.0.0.0:<port>`. Both `ncraft` and the Node.js server use the same rules:

1. `NCRAFT_PORT` from the process environment, if present;
2. otherwise `NCRAFT_PORT` from `.env`, if present;
3. otherwise `3000`.

An explicitly empty, non-decimal, or out-of-range `NCRAFT_PORT` is an error, not permission to fall back. Values must be decimal integers in `1–65535`. **The generic `PORT` is never used for the dashboard and is not overwritten.** If you previously set only `PORT` to host the panel on a custom port, set that value as `NCRAFT_PORT` instead. `ncraft start` passes only the dedicated resolved port to the child and checks that the managed process owns the listening socket and that `/api/health` returns HTTP 200 with both `ok: true` and `panelTokenConfigured: true`.

In production, publish the panel behind TLS: interactive routes reject plain HTTP and session cookies are `Secure`. If a reverse proxy is used, set `PANEL_ORIGIN` to the exact public origin when it cannot be inferred from the request. The frontend and API use the same origin.

<details>
<summary><strong>Railway — Auto Port Recovery and the Web Terminal</strong></summary>

Railway may inject `PORT=8080` for its Web Terminal (`ttyd`), which can answer HTTP 401. Older n-craft versions used that generic variable for the dashboard and consequently refused to start on the occupied port. The current panel defaults to **3000**, regardless of `PORT`; leave Railway's variable and `ttyd` alone, and keep the dashboard's Cloudflare Tunnel pointing at `localhost:3000`.

On `ncraft start`, Auto Port Recovery is deliberately narrow:

1. It detects an absent `NCRAFT_PORT` and an occupied loopback TCP `PORT` different from 3000: this establishes that the old selection would conflict now, **not** that a previous startup actually failed or why. It only connects to the generic port to diagnose it; it never binds to or stops that service.
2. It checks that 3000 is free and validates the existing configuration, token, build, dependencies, and whether `.env` can be edited safely. An explicit custom `NCRAFT_PORT`, even an invalid one, is never replaced.
3. It makes **one** dashboard start attempt on 3000. Only after the actual managed process owns that port and the health JSON passes both checks does it create a private `.env.backup-<UTC timestamp>` (mode `0600`) and append `NCRAFT_PORT=3000`. This ordering avoids changing `.env` when the application itself fails. The existing file's bytes, owner, group, mode and inode are retained; multiline values and line endings are not rewritten.
4. Later starts are idempotent. A missing `.env`, invalid unrelated configuration, absent build/dependencies, bad authentication or failed application health does not cause a configuration write. If 3000 is occupied, startup fails without taking over any service. The initial conflict and any recovery failure are both reported without printing secret values. If health succeeds but saving fails, the panel is left running; inspect `.env` and the private backup before deciding what to do.

To keep unrelated settings intact, managed starts defer the old Localtonet-to-Portwarp `.env` migration while using the same runtime provider it would choose. Explicit `ncraft setup`/`update` and direct server starts retain that migration.

The safety checks require Linux `/proc`, a regular non-hardlinked UTF-8 `.env`, a writable directory, and unambiguous dotenv syntax. Automatic repair refuses symlinks, shared hardlinks, special set-ID mode bits and malformed/ambiguous files; configure those manually. With a nonempty `DOTENV_KEY`, automatic edits are disabled: the lifecycle manager uses dotenv's plaintext fallback when no vault exists, but refuses to manage an existing `.env.vault` because it cannot safely infer its effective port or data path. Availability is checked before launching, but another process can acquire 3000 in the meantime: in that case the start fails, no takeover is attempted, and no repair is saved. If the generic service cannot be confirmed on loopback, no repair is saved; the normal default is still 3000. Backup files contain your secrets and must remain private. An interrupted or partial filesystem write can require manual restoration from the backup.

To configure explicitly instead, use `ncraft env set NCRAFT_PORT 3000` or the Railway service variables. For a different free port, set your chosen `NCRAFT_PORT` and update your reverse proxy/tunnel accordingly. `ncraft status` reports the selected port and only calls it healthy when the PID, listening socket and health JSON match; a bare HTTP 200 from another service is not proof. Process ownership is read from `scripts/panel-entry.mjs`, which accepts the entry point the manager actually launches (`node server.ts`) plus `build/server.js` for installs created by older releases. A PID file naming a live process that cannot be identified — typically a PID reused after a reboot — is never signalled: when the panel port is free the record is moved aside to `DATA_DIR/panel.pid.unverified-<timestamp>` so `start` and `restart` can proceed. A stale lifecycle lock after a forced termination must be inspected and removed manually from `DATA_DIR/.panel-lifecycle.lock` before another start/stop.

</details>

<details>
<summary><strong>Portwarp — default provider</strong></summary>

At setup, Nebula Craft installs `pwrp` from `https://portwarp.com/download/` and checks the official pinned SHA-256 before extracting it. It does not run `curl | bash` as root. A working existing CLI is kept. Credentials stay in the private Portwarp profile of the Linux user running the panel (`~/.portwarp`), never in `.env`, Git, logs, or `data/state.json`.

On panel start or restart, Nebula Craft checks CLI authentication. If the container is not linked, it runs `pwrp login` and shows the official link and temporary device code in the dashboard tunnel section. Approve the link yourself from your authenticated Portwarp session. The code exists only in runner memory and the protected dashboard response, and is cleared when the flow ends. Do not copy it into chat or `.env`.

The tunnel must already exist in your account and have the exact name `Minecraft Bedrock` (change it with `PORTWARP_TUNNEL_NAME`). If it is missing or disabled, create or enable it **manually** in [Portwarp Tunnels](https://portwarp.com/tunnels): UDP, local target `127.0.0.1:19132`. Nebula Craft does not create, modify, or delete it. Once available, the panel detects it and runs `pwrp connect "Minecraft Bedrock" --save --detach`; the CLI saves the selection, and Nebula Craft checks/reconnects it whenever the panel starts or restarts. Bedrock Stop/Start, Deploy, and graceful panel shutdown never run `pwrp stop` or disconnect the tunnel. Nebula Craft does not configure the container to start automatically after a full host reboot.

The dashboard shows the public address and relay session status. This **does not prove** that Bedrock UDP is reachable: Portwarp's local check uses TCP, while Bedrock uses UDP. Validate the connection from a Bedrock client. Portwarp's Free plan currently advertises one active tunnel and UDP without an SLA; terms, availability, and limits may change, so no uptime is guaranteed.

</details>

<details>
<summary><strong>Localtonet — inactive alternative</strong></summary>

Localtonet code is retained, but Portwarp is the default. To deliberately enable Localtonet, set `TUNNEL_PROVIDER=localtonet` in `.env` and restart the panel. Nebula Craft does not download or replace its binary: install the official Linux client from the [Linux documentation](https://localtonet.com/documents/linux) or [downloads page](https://localtonet.com/download), then check it with `ncraft doctor`. The runner uses `--headless --authtoken-file <file>`.

If enabled, configure `LOCALTONET_AUTH_TOKEN` and `LOCALTONET_API_KEY` through `ncraft env`. Input is masked. Localtonet secrets are not returned to the browser, written to application logs, or persisted in `data/state.json`. Create the UDP `19132` tunnel manually. API status does not claim that the tunnel is reachable from the Internet.

</details>

<details>
<summary><strong>Playit — fallback option</strong></summary>

Portwarp is the default. To select Playit, set `TUNNEL_PROVIDER=playit` in `.env` and restart the panel. The installer provides official Playit v1.0.10 binaries verified by SHA-256; an existing binary is not automatically replaced.

When selected, the dashboard launches the official `playit` CLI (`PLAYIT_CLI_BIN`) to generate a claim link; the configured daemon in `PLAYIT_BIN` is attached or started without blindly launching a second daemon. Then:

1. Open the claim link and approve the agent on the Playit website.
2. Manually create/configure a **Minecraft Bedrock / UDP / local port 19132** tunnel in Playit.
3. Wait for the public address to be detected and shown in the dashboard.

`PLAYIT_SECRET_KEY` is not required in `.env` for this flow. The daemon stores its secret in a private local file; it is not exposed through the API or stored in JSON state. If the claim or tunnel is not ready, the dashboard allows Bedrock to start with a warning by default. Availability depends on the installed binary, approved claim, and manual tunnel configuration; validate every step in your environment. An incompatible older agent/CLI (for example, Playit 0.17.x) must be replaced or manually configured with a v1.x build compatible with IPC v2. The local test simulates the IPC protocol and does not prove access to the real Playit service.

</details>

## Server Lifecycle and Non-Destructive Deploy

- **Deploy requires Bedrock to be stopped.** The ZIP is verified and extracted to a temporary directory, then merged without deleting `BEDROCK_SERVER_DIR`. After an update, Bedrock starts again automatically. The tunnel is not interrupted.
- While Bedrock is online, settings and version selection are locked. After Bedrock stops, settings can be edited. **Save Settings** writes only changed values to `server.properties`/`permissions.json`, without downloading a ZIP or starting Bedrock; the server remains stopped until manually started. If the version changes, **Update & Start** applies edited settings and deploys.
- Updates preserve worlds (`worlds`), backups, custom packs, structures, and files not provided by the archive — including permissions and settings. Official global packs in the archive are refreshed only when manifest UUIDs match; a custom pack with the same name but a different UUID is not replaced. Bedrock permissions outside the panel's admin list remain intact. Changing the world name selects another directory or creates it if absent; the previous world remains untouched. The seed applies only when a new world is generated.
- If preflight, download, extraction, or dependency verification fails before shutdown, an already-running server keeps running and a stopped server stays stopped. Worlds and packs are not deleted. Copy failures are reported so the operator can retry Deploy.
- **Start** launches the installed binary without deleting or rewriting the world. **Stop** requests a graceful server shutdown. These actions do not start, stop, or delete Portwarp, Localtonet, or Playit tunnels.
- The dashboard reports player counts from Bedrock join/leave events, uptime since the last server start, and CPU/RAM for the Bedrock child process inside the container. CPU/RAM readings do not include the panel or host.
- By default, Bedrock announces a countdown from **03:55 to 04:00** and gracefully restarts every day at **04:00 Africa/Douala**. It announces once per minute and restarts even if players are connected. Configure time, timezone, warning duration, and enablement with `BDS_RESTART_TIME`, `BDS_RESTART_TIMEZONE`, `BDS_RESTART_WARNING_MINUTES`, and `BDS_RESTART_ENABLED` in `.env`, then restart the panel. After a container stop/restart, Bedrock itself remains stopped until Start; the schedule only restarts an instance that is already running.
- Nebula Craft keeps `server-port=19132`, `server-portv6=19133`, `online-mode=false`, and `allow-list=false` under panel control. Saving settings changes only requested keys and preserves unknown properties, unmanaged permissions, and world data.

### Bedrock world packs

The **Packs** panel imports a single Bedrock resource or behavior pack and lets an admin activate it separately for each ready world. Stop Bedrock before importing or changing activation. Upload one `.mcpack`, or a `.zip`/`.mcaddon` archive containing exactly one `manifest.json`; multi-pack archives are rejected. Archives are limited to **256 MiB**, **10,000 entries**, and **1 GiB** extracted data. Path traversal, symbolic links, malformed manifests, unsupported module types, and UUID collisions are refused. Existing pack files are never overwritten.

Imported files go into the server-wide `resource_packs/ncraft-<uuid>` or `behavior_packs/ncraft-<uuid>` directory. Activation updates only that world's `world_resource_packs.json` or `world_behavior_packs.json`; disabling a pack leaves its installed files intact. UUID-based pack dependencies must be installed at the requested version and active first, and a pack used by another active pack cannot be disabled. Script API `module_name` requirements are retained in the manifest but are not checked against the BDS runtime. Viewer accounts can inspect packs; import and activation require an admin/owner session and same-origin requests.

Nebula Craft does **not** change `texturepack-required`, permissions, or other server settings. Check each pack's compatibility with the selected BDS build yourself before activating it; the panel validates the Bedrock manifest and dependencies but does not certify pack/runtime compatibility. Packs are global to the server installation while activation is per world.

## Access Control, Snapshots, and Operations

### Role-based access control (RBAC)

Sign in with an empty username and `PANEL_TOKEN` for the `owner` session, or create named `scrypt`-hashed accounts in **Operations** (`data/panel-users.json`, mode `0600`). Sessions use `HttpOnly`, `SameSite=Strict` cookies (`Secure` in production), bounded in memory, with immediate WebSocket termination (`4401`) when a session is logged out, deleted, or downgraded.

| Capability | `viewer` | `operator` | `admin` | `owner` (`PANEL_TOKEN`) |
| --- | :---: | :---: | :---: | :---: |
| View server status, worlds, packs, metrics, RakNet UDP probe, redacted diagnostics | Yes (seeds, `adminXuids`, and setup codes redacted) | Yes | Yes | Yes |
| Start / Stop Bedrock, deploy builds, import/rename worlds, edit gameplay settings | No | Yes | Yes | Yes |
| Export `.mcworld` worlds, create & download snapshots, link tunnels | No | Yes | Yes | Yes |
| Send standard Bedrock console commands over `/api/server/console` | No | Yes | Yes | Yes |
| Modify `adminXuids`, send `op` / `deop` / `allowlist` / `permission` / `reload` console commands | No | No | Yes | Yes |
| Delete worlds, restore/delete/schedule snapshots, import/toggle packs, edit recovery & monitoring, view audit log | No | No | Yes | Yes |
| Create, re-role, or revoke panel user accounts | No | No | No | Yes |

### World snapshots, crash recovery, and audit log

- **Snapshots (`data/snapshots/`):** Create `.mcworld` archives while Bedrock is stopped or online. Online snapshots issue `save hold`, poll `save query`, copy the exact byte lengths reported by BDS plus validated root sidecar files (`world_resource_packs.json`, `world_behavior_packs.json`, pack history, `levelname.txt`, and world icon), and always issue `save resume` in a `finally` path (including graceful shutdown). Restoring requires Bedrock to be stopped and automatically creates a `before-restore` snapshot first. Scheduled snapshots are opt-in (disabled by default).
- **Crash recovery & monitoring (`data/recovery.json`, `data/monitoring.json`):** Configure bounded restart attempts and backoff after unexpected `bedrock_server` exits, optional resume-after-panel-restart, and configurable disk/CPU/RAM alert thresholds. Live 5-second CPU/RAM process metrics stay in memory and broadcast over WebSocket without rewriting `data/state.json`.
- **RakNet UDP probe & redacted diagnostics:** Test real Bedrock `Unconnected Ping` / `Unconnected Pong` responses locally (`127.0.0.1:19132`) or against the detected public tunnel endpoint, and download a redacted JSON diagnostic bundle containing zero `.env` secrets, tokens, XUIDs, seeds, tunnel endpoints, or console history.
- **Audit trail (`data/audit.json`):** Records up to 1,000 recent attributed events (`actor`, `role`, `action`, `detail`) across authentication, server lifecycle, world/pack/snapshot mutations, tunnel setup, and console commands.

## Persistent Data and Security

Mount `DATA_DIR` and, if needed, `BEDROCK_SERVER_DIR` as persistent volumes for your hosting environment. A forced container stop can still interrupt an in-progress save; allow graceful shutdown to finish.

| Path | Purpose and lifetime |
| --- | --- |
| `.env` | Secrets and configuration. Kept by the installer; regular files use mode `0600`. |
| `data/state.json` | Panel, pipeline, server lifecycle, and selected-tunnel state (address/status only). Volatile 5-second CPU/RAM metrics remain in memory. No Portwarp code or tunnel secret. |
| `data/panel-users.json` | Named panel accounts (`admin`, `operator`, `viewer`) with `scrypt` password hashes (`0600` atomic writes). |
| `data/audit.json` | Bounded 1,000-entry local audit trail (`0600` atomic writes); never logs passwords, tokens, or secrets. |
| `data/worlds.json` | Managed Bedrock world registry mapping friendly world names and BDS versions to isolated `worlds/` folders. |
| `data/snapshots/` | Restorable `.mcworld` snapshot archives and `index.json` retention/schedule metadata. |
| `data/recovery.json`, `data/monitoring.json`, `data/players.json` | Crash-recovery policy, 30s resource alert thresholds/history, and observed XUID roster metadata. |
| `~/.portwarp/` | Private Portwarp CLI profile for the current Linux user; managed only by `pwrp`, never copied to `.env` or moved by Nebula Craft. |
| `data/server.log` | Rotating Bedrock log, limited to 10 MiB with a `.1` copy. |
| `data/panel.log`, `data/panel.pid` | `ncraft` manager log and PID. Everything under `data/` is runtime state and Git-ignored, except the curated `data/versions.json` catalogue. |
| `data/playit/` | Private default agent secret file; an existing Playit configuration at `~/.local/share/playit/secret.toml` may also be reused. |
| `data/versions.json` | Manually maintained catalog; never replaced by `.env` or a Deploy operation. |
| `data/runtime/` | Local OpenSSL 1.1 dependencies for older BDS versions; ignored by Git. |
| `bedrock/server/` | Persistent server binary, worlds, global resource/behavior packs, and Bedrock configuration; Deploy updates it without deleting custom packs. Per-world `world_resource_packs.json` and `world_behavior_packs.json` files store pack activation. |

## Development and Validation

```bash
npm ci
npm run lint
npm test
npm run build
npm start
```

Dependencies are installed from the committed `package-lock.json` (`npm ci`), which is also what the installer, `ncraft update`, and CI run. Repository `.npmrc` sets `ignore-scripts=true`, so no dependency can execute lifecycle scripts during installation. `server.ts` runs directly on Node.js 22.18+ (native type stripping): `npm run build` only produces the dashboard in `dist/`.

`data/versions.json` is a manually maintained catalog of **160 stable builds**, from BDS `1.6.1.0` through `1.21.131.1` (client versions strictly below `1.21.132`), including `1.19.50.02`. URLs use the official Minecraft HTTPS format, though historical archives may become unavailable. During Deploy, the backend rejects unapproved hosts, checks the response, size, and ZIP format, then extracts without zip-slip or symbolic links. An unavailable URL fails before stopping a running server; the catalog is not automatically trimmed.

The automated suite (`tests/*.test.ts`) covers strict RBAC and role-based redaction across REST and WebSocket channels, immediate WebSocket session revocation, online/offline `.mcworld` snapshots with pack-binding sidecars, bounded crash recovery, non-destructive startup and deploy, conditional ELF/OpenSSL 1.1 runtime verification, global-pack refresh and per-world pack activation, simulated Portwarp/Localtonet/Playit runners, child-process environment filtering, and every React panel view. `tests/installer.test.ts` additionally guards the delivery path: the lockfile `npm ci` needs, the `server.ts` entry point, the Node.js floor, the absence of removed subsystems, canonical repository/branch references, CI using `npm ci`, and the rule that every documented `.env` key is actually read by the code. These tests do not replace testing against the official BDS binary, real tunnel clients, live BDS archives, or Ubuntu download/signature verification in the target environment.

The GitHub Actions workflow installs with `npm ci --ignore-scripts`, then runs TypeScript typechecking, the test suite, and the production build on Ubuntu with Node.js 22.18.

## Project Links

- [Session rules for this repository](ARENA_RULES.md) — permanent owner instructions (no pull requests, no merges, work is pushed directly to the working branch)
- [Architecture & security reference](docs/ARCHITECTURE.md)
- [Nebula Craft brand guidelines](docs/branding/nebula-craft-guidelines.md)
- [Install script](scripts/install.sh)
- [CI workflow](https://github.com/JCVERSA/ncrafto/actions/workflows/ci.yml)
- [Report a bug or request a feature](https://github.com/JCVERSA/ncrafto/issues)

No `LICENSE` file is currently included in this repository, so no license badge is shown.
