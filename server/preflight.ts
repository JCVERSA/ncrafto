import { spawnSync } from 'node:child_process';
import { buildChildEnvironment } from './childEnvironment.ts';
import { access, readFile, stat, statfs } from 'node:fs/promises';
import { accessSync, constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SystemCheck, SystemPreflight, TunnelProvider } from './types/backend.ts';
import { resolveTunnelProvider } from './tunnelProvider.ts';
import { DISK_HEADROOM_BYTES, getMaxArchiveBytes, MAX_UNPACKED_BYTES } from './bedrock/limits.ts';
import { inspectBundledOpenSsl11 } from './bedrock/runtimeDependencies.ts';

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const BEDROCK_MEMORY_REQUIREMENT = 4 * GIB;
const GLIBC_MINIMUM = [2, 29] as const;

export function resolveExecutable(command: string): string | null {
  const candidate = command.trim();
  if (!candidate) return null;
  const hasPath = candidate.includes(path.sep);
  const homeBin = os.homedir() ? path.join(os.homedir(), '.local', 'bin') : null;
  const searchDirs = [
    ...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean),
    ...(homeBin ? [homeBin] : []),
    '/usr/local/bin',
  ];
  const possiblePaths = hasPath
    ? [path.resolve(candidate)]
    : [...new Set(searchDirs)].map((directory) => path.join(directory, candidate));

  for (const executable of possiblePaths) {
    try {
      accessSync(executable, constants.X_OK);
      return executable;
    } catch {
      // Try the next PATH entry.
    }
  }
  return null;
}

function parseVersion(text: string): string | null {
  const match = text.match(/(?:ldd\s+\([^)]*\)\s+)?(\d+)\.(\d+)(?:\.(\d+))?/i);
  return match ? `${match[1]}.${match[2]}${match[3] ? `.${match[3]}` : ''}` : null;
}

function versionAtLeast(version: string | null, minimum: readonly [number, number]): boolean {
  if (!version) return false;
  const [major = 0, minor = 0] = version.split('.').map((part) => Number(part));
  return major > minimum[0] || (major === minimum[0] && minor >= minimum[1]);
}

async function readMemoryLimit(): Promise<number | null> {
  const candidates = [
    '/sys/fs/cgroup/memory.max',
    '/sys/fs/cgroup/memory/memory.limit_in_bytes',
  ];
  for (const file of candidates) {
    try {
      const raw = (await readFile(file, 'utf8')).trim();
      if (!raw || raw === 'max') continue;
      const value = Number(raw);
      // cgroup v1 may report an effectively-unlimited sentinel close to 2^63.
      if (Number.isFinite(value) && value > 0 && value < 2 ** 60) return value;
    } catch {
      // Try the other cgroup layout.
    }
  }
  return null;
}

async function libcurlCheck(): Promise<SystemCheck> {
  const ldconfig = spawnSync('ldconfig', ['-p'], { encoding: 'utf8', timeout: 3000, maxBuffer: 1024 * 1024, env: buildChildEnvironment() });
  if (ldconfig.status === 0 && /libcurl\.so\.4\s/.test(ldconfig.stdout)) {
    return { ok: true, detail: 'libcurl.so.4 est référencée par ldconfig.' };
  }

  const libraryPaths = [
    ...(process.env.LD_LIBRARY_PATH ?? '').split(path.delimiter).filter(Boolean),
    '/lib/x86_64-linux-gnu',
    '/usr/lib/x86_64-linux-gnu',
    '/lib/aarch64-linux-gnu',
    '/usr/lib/aarch64-linux-gnu',
    '/usr/local/lib',
  ];
  for (const directory of libraryPaths) {
    try {
      await access(path.join(directory, 'libcurl.so.4'), constants.R_OK);
      return { ok: true, detail: `libcurl.so.4 found in ${directory}.` };
    } catch {
      // Continue through known linker directories.
    }
  }
  return {
    ok: false,
    detail: 'libcurl.so.4 not found via ldconfig or standard paths; BDS may refuse to start.',
  };
}

async function legacyOpenSslCheck(dataDirectory: string): Promise<SystemCheck> {
  if (await inspectBundledOpenSsl11(dataDirectory)) {
    return { ok: true, detail: 'libssl.so.1.1 and libcrypto.so.1.1 are present in the local runtime.' };
  }

  const ldconfig = spawnSync('ldconfig', ['-p'], { encoding: 'utf8', timeout: 3000, maxBuffer: 1024 * 1024, env: buildChildEnvironment() });
  const linkerCache = `${ldconfig.stdout ?? ''}\n${ldconfig.stderr ?? ''}`;
  if (ldconfig.status === 0 && /libssl\.so\.1\.1\s/.test(linkerCache) && /libcrypto\.so\.1\.1\s/.test(linkerCache)) {
    return { ok: true, detail: 'libssl.so.1.1 and libcrypto.so.1.1 are registered in ldconfig.' };
  }

  const libraryPaths = [
    ...(process.env.LD_LIBRARY_PATH ?? '').split(path.delimiter).filter(Boolean),
    '/lib/x86_64-linux-gnu',
    '/usr/lib/x86_64-linux-gnu',
    '/usr/local/lib',
  ];
  for (const directory of libraryPaths) {
    try {
      await Promise.all([
        access(path.join(directory, 'libssl.so.1.1'), constants.R_OK),
        access(path.join(directory, 'libcrypto.so.1.1'), constants.R_OK),
      ]);
      return { ok: true, detail: `OpenSSL 1.1 is present in ${directory}.` };
    } catch {
      // Continue through known linker directories.
    }
  }
  return {
    ok: false,
    detail: 'OpenSSL 1.1 (end-of-life) is absent; it is only prepared locally from the signed Ubuntu archive if the selected BDS binary requires it.',
  };
}

async function getDiskFreeBytes(directory: string): Promise<number | null> {
  let candidate = path.resolve(directory);
  while (true) {
    try {
      const stats = await statfs(candidate, { bigint: true });
      return Number(stats.bavail * stats.bsize);
    } catch {
      const parent = path.dirname(candidate);
      if (parent === candidate) return null;
      candidate = parent;
    }
  }
}

async function filesystemDevice(directory: string): Promise<bigint | null> {
  let candidate = path.resolve(directory);
  while (true) {
    try {
      return (await stat(candidate, { bigint: true })).dev;
    } catch {
      const parent = path.dirname(candidate);
      if (parent === candidate) return null;
      candidate = parent;
    }
  }
}

export class SystemInspector {
  private lastSnapshot: SystemPreflight | null = null;
  private lastCheckedAt = 0;

  private readonly dataDirectory: string;
  private readonly serverDirectory: string;
  private readonly playitCommand: string;
  private readonly playitCliCommand: string;
  private readonly localtonetCommand: string;
  private readonly tunnelProvider: TunnelProvider;
  private readonly portwarpCommand: string;

  constructor(
    dataDirectory: string,
    serverDirectory: string,
    playitCommand: string,
    playitCliCommand = process.env.PLAYIT_CLI_BIN?.trim() || 'playit',
    localtonetCommand = process.env.LOCALTONET_BIN?.trim() || 'localtonet',
    tunnelProvider: TunnelProvider = resolveTunnelProvider(),
    portwarpCommand = process.env.PORTWARP_BIN?.trim() || 'pwrp',
  ) {
    this.dataDirectory = dataDirectory;
    this.serverDirectory = serverDirectory;
    this.playitCommand = playitCommand;
    this.playitCliCommand = playitCliCommand;
    this.localtonetCommand = localtonetCommand;
    this.tunnelProvider = tunnelProvider;
    this.portwarpCommand = portwarpCommand;
  }

  async inspect(force = false): Promise<SystemPreflight> {
    if (!force && this.lastSnapshot && Date.now() - this.lastCheckedAt < 10_000) {
      return structuredClone(this.lastSnapshot);
    }

    const ldd = spawnSync('ldd', ['--version'], { encoding: 'utf8', timeout: 3000, maxBuffer: 128 * 1024, env: buildChildEnvironment() });
    const lddOutput = `${ldd.stdout ?? ''}\n${ldd.stderr ?? ''}`;
    const runtimeReport = process.report?.getReport?.() as { header?: { glibcVersionRuntime?: string } } | undefined;
    const reportGlibc = runtimeReport?.header?.glibcVersionRuntime;
    const glibcVersion = parseVersion(lddOutput) ?? (reportGlibc ? parseVersion(reportGlibc) : null);
    const glibcOk = process.platform === 'linux' && versionAtLeast(glibcVersion, GLIBC_MINIMUM);
    const glibc: SystemCheck = {
      ok: glibcOk,
      detail: glibcVersion
        ? `glibc ${glibcVersion}${glibcOk ? '' : ' is below the minimum supported 2.29.'}`
        : 'glibc version not detected (ldd --version unavailable).',
    };
    const libcurl = process.platform === 'linux'
      ? await libcurlCheck()
      : { ok: false, detail: 'Linux BDS requires a Linux container.' };
    const legacyOpenSsl = process.platform === 'linux'
      ? await legacyOpenSslCheck(this.dataDirectory)
      : { ok: false, detail: 'OpenSSL 1.1 compatibility is reserved for the Linux Bedrock runtime.' };

    const portwarpPath = resolveExecutable(this.portwarpCommand);
    const portwarpBinary: SystemCheck = portwarpPath
      ? { ok: true, detail: `Portwarp CLI detected: ${portwarpPath}` }
      : { ok: false, detail: `Portwarp CLI "${this.portwarpCommand}" not found on PATH or ~/.local/bin.` };
    const playitPath = resolveExecutable(this.playitCommand);
    const playitBinary: SystemCheck = playitPath
      ? { ok: true, detail: `Playit daemon detected: ${playitPath}` }
      : { ok: false, detail: `Playit daemon "${this.playitCommand}" not found on PATH.` };
    const playitCliPath = resolveExecutable(this.playitCliCommand);
    const playitCliBinary: SystemCheck = playitCliPath
      ? { ok: true, detail: `Playit CLI detected: ${playitCliPath}` }
      : { ok: false, detail: `Playit CLI "${this.playitCliCommand}" not found on PATH; claim link cannot be generated.` };
    const localtonetPath = resolveExecutable(this.localtonetCommand);
    const localtonetBinary: SystemCheck = localtonetPath
      ? { ok: true, detail: `Localtonet client detected: ${localtonetPath}` }
      : { ok: false, detail: `Localtonet client "${this.localtonetCommand}" not found on PATH.` };

    let bedrockExists = false;
    try {
      await access(path.join(this.serverDirectory, 'bedrock_server'), constants.X_OK);
      bedrockExists = true;
    } catch {
      // It is expected to be absent before the first deployment.
    }
    const bedrockBinary: SystemCheck = bedrockExists
      ? { ok: true, detail: 'bedrock_server executable present.' }
      : { ok: false, detail: 'bedrock_server absent (expected before first deploy).' };

    const memoryLimitBytes = await readMemoryLimit();
    const memoryWarning = memoryLimitBytes === null || memoryLimitBytes < BEDROCK_MEMORY_REQUIREMENT;
    const dataDiskFreeBytes = await getDiskFreeBytes(this.dataDirectory);
    const serverDiskDirectory = path.dirname(this.serverDirectory);
    const serverDiskFreeBytes = await getDiskFreeBytes(serverDiskDirectory);
    const [dataDevice, serverDevice] = await Promise.all([
      filesystemDevice(this.dataDirectory),
      filesystemDevice(serverDiskDirectory),
    ]);
    const sharedDiskVolume = dataDevice !== null && serverDevice !== null
      ? dataDevice === serverDevice
      : null;

    const archiveRequired = getMaxArchiveBytes();
    const serverRequired = MAX_UNPACKED_BYTES + DISK_HEADROOM_BYTES;
    const combinedRequired = archiveRequired + MAX_UNPACKED_BYTES + DISK_HEADROOM_BYTES;
    const dataDiskRequiredBytes = sharedDiskVolume === false
      ? archiveRequired + DISK_HEADROOM_BYTES
      : combinedRequired;
    const serverDiskRequiredBytes = sharedDiskVolume === true ? 0 : serverRequired;
    const diskFreeBytes = dataDiskFreeBytes === null || serverDiskFreeBytes === null
      ? null
      : Math.min(dataDiskFreeBytes, serverDiskFreeBytes);
    const diskWarning =
      dataDiskFreeBytes === null ||
      serverDiskFreeBytes === null ||
      dataDiskFreeBytes < dataDiskRequiredBytes ||
      (serverDiskRequiredBytes > 0 && serverDiskFreeBytes < serverDiskRequiredBytes);
    const warnings: string[] = [];

    if (memoryLimitBytes === null) {
      warnings.push('Container memory limit not detected; ensure at least 4 GiB is available for BDS.');
    } else if (memoryWarning) {
      warnings.push(`Memory limited to ${(memoryLimitBytes / GIB).toFixed(1)} GiB; official BDS recommends 4 GiB. Starting is allowed, but OOM is possible.`);
    }
    if (this.tunnelProvider === 'portwarp') {
      if (!portwarpPath) warnings.push('Portwarp tunnel requires the pwrp CLI. Run ./scripts/install-portwarp.sh on your Linux host.');
    } else if (this.tunnelProvider === 'localtonet') {
      if (!localtonetPath) warnings.push('Localtonet tunnel requires the localtonet binary on PATH.');
      if (!process.env.LOCALTONET_AUTH_TOKEN?.trim()) warnings.push('LOCALTONET_AUTH_TOKEN missing: Localtonet client cannot authenticate.');
      if (!process.env.LOCALTONET_API_KEY?.trim()) warnings.push('LOCALTONET_API_KEY missing: dashboard cannot detect the public Localtonet address.');
    } else {
      if (!playitPath) warnings.push('Playit tunnel requires the playitd daemon on PATH.');
      if (!playitCliPath) warnings.push('Playit claim link requires the official playit CLI on PATH.');
    }
    if (dataDiskFreeBytes === null) {
      warnings.push('Espace libre du volume DATA_DIR non détecté.');
    } else if (dataDiskFreeBytes < dataDiskRequiredBytes) {
      warnings.push(`Volume DATA_DIR : ${(dataDiskFreeBytes / GIB).toFixed(1)} Go libres ; environ ${(dataDiskRequiredBytes / GIB).toFixed(1)} Go peuvent être nécessaires pour l’archive et l’extraction.`);
    }
    if (serverDiskFreeBytes === null) {
      warnings.push('Espace libre du volume BEDROCK_SERVER_DIR non détecté.');
    } else if (serverDiskRequiredBytes > 0 && serverDiskFreeBytes < serverDiskRequiredBytes) {
      warnings.push(`Volume BEDROCK_SERVER_DIR : ${(serverDiskFreeBytes / GIB).toFixed(1)} Go libres ; jusqu’à ${(serverDiskRequiredBytes / GIB).toFixed(1)} Go sont prévus pour l’extraction et la marge.`);
    }
    if (sharedDiskVolume === null) {
      warnings.push('Impossible de déterminer si DATA_DIR et BEDROCK_SERVER_DIR partagent le même volume ; estimation disque conservatrice affichée.');
    }
    if (!libcurl.ok) warnings.push(libcurl.detail);
    if (!glibc.ok) warnings.push(glibc.detail);

    const snapshot: SystemPreflight = {
      checkedAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
      glibcVersion,
      glibc,
      libcurl,
      legacyOpenSsl,
      memoryLimitBytes,
      memoryRequirementBytes: BEDROCK_MEMORY_REQUIREMENT,
      memoryWarning,
      diskFreeBytes,
      dataDiskFreeBytes,
      serverDiskFreeBytes,
      dataDiskRequiredBytes,
      serverDiskRequiredBytes,
      sharedDiskVolume,
      diskWarning,
      portwarpBinary,
      localtonetBinary,
      playitBinary,
      playitCliBinary,
      bedrockBinary,
      deployReady: process.platform === 'linux' && process.arch === 'x64' && glibc.ok && libcurl.ok,
      warnings,
    };

    this.lastSnapshot = snapshot;
    this.lastCheckedAt = Date.now();
    return structuredClone(snapshot);
  }
}
