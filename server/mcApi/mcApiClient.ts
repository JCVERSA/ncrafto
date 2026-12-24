import { isIP } from 'node:net';

export type McApiFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;

export type AvatarRenderStyle = 'face' | 'head' | 'bust' | 'full';

export interface BedrockPlayerProfile {
  xuid: string;
  name: string | null;
  uuid: string | null;
  source: 'mc-api.io';
  cachedAt: string | null;
}

export interface BedrockExternalServerProbe {
  online: boolean;
  address: string | null;
  hostname: string | null;
  port: number | null;
  motd: string | null;
  version: string | null;
  protocol: number | null;
  onlinePlayers: number | null;
  maxPlayers: number | null;
  pingMs: number | null;
}

export class McApiError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'McApiError';
    this.statusCode = statusCode;
  }
}

const MC_API_ORIGIN = 'https://mc-api.io';
const DEFAULT_TIMEOUT_MS = 8_000;
const PROFILE_CACHE_TTL_MS = 15 * 60 * 1000;
const AVATAR_CACHE_TTL_MS = 30 * 60 * 1000;
const PROBE_CACHE_TTL_MS = 15 * 1000;
const MAX_CACHE_ENTRIES = 256;
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ALLOWED_AVATAR_STYLES = new Set<AvatarRenderStyle>(['face', 'head', 'bust', 'full']);

export function isNumericXuid(value: string): boolean {
  return /^\d{1,20}$/.test(value.trim());
}

export function isValidBedrockGamertag(value: string): boolean {
  const trimmed = value.trim();
  return /^(?!\d+$)[A-Za-z0-9_ ]{2,20}$/.test(trimmed);
}

export function isValidAvatarStyle(value: unknown): value is AvatarRenderStyle {
  return typeof value === 'string' && ALLOWED_AVATAR_STYLES.has(value as AvatarRenderStyle);
}

export function extractExactXuid(rawJsonText: string, uuidFallback?: string | null): string | null {
  const xuidMatch = /"xuid"\s*:\s*"?(\d{1,20})"?/.exec(rawJsonText);
  if (xuidMatch?.[1]) {
    return xuidMatch[1];
  }
  if (typeof uuidFallback === 'string') {
    const uuidMatch = /^00000000-0000-0000-([0-9a-f]{4})-([0-9a-f]{12})$/i.exec(uuidFallback.trim());
    if (uuidMatch) {
      return BigInt(`0x${uuidMatch[1]}${uuidMatch[2]}`).toString(10);
    }
  }
  return null;
}

function isPrivateOrLoopbackIp(address: string): boolean {
  const lower = address.toLowerCase();
  const normalized = lower.startsWith('::ffff:') ? lower.slice('::ffff:'.length) : lower;
  const family = isIP(normalized);
  if (family === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (family === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    return false;
  }
  return false;
}

export function isPublicHost(host: string): boolean {
  const clean = host.trim().toLowerCase().replace(/\.$/, '');
  if (!clean || clean.length > 253 || /[\s/@?#[\]]/.test(clean)) return false;
  if (clean === 'localhost' || clean.endsWith('.localhost') || clean.endsWith('.local') || clean.endsWith('.internal')) {
    return false;
  }
  if (isIP(clean) !== 0) {
    return !isPrivateOrLoopbackIp(clean);
  }
  return /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))+$/.test(clean);
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

function setBoundedCache<T>(map: Map<string, CacheEntry<T>>, key: string, value: T, ttlMs: number): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value as string | undefined;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

function sanitizeOptionalString(value: unknown, maxLength = 240): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\0-\x1f\x7f]/g, ' ').trim();
  return cleaned ? cleaned.slice(0, maxLength) : null;
}

function sanitizeCachedAt(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value > 1e12 ? value : value * 1000).toISOString();
  }
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
    return new Date(value).toISOString();
  }
  return null;
}

export class McApiClient {
  private readonly fetchImpl: McApiFetch;
  private readonly apiKey: string | null;
  private readonly timeoutMs: number;
  private readonly profileCache = new Map<string, CacheEntry<BedrockPlayerProfile>>();
  private readonly avatarCache = new Map<string, CacheEntry<Buffer>>();
  private readonly probeCache = new Map<string, CacheEntry<BedrockExternalServerProbe>>();

  constructor(options: { fetchImpl?: McApiFetch; apiKey?: string; timeoutMs?: number } = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    const trimmedKey = options.apiKey?.trim();
    this.apiKey = trimmedKey ? trimmedKey : null;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private buildHeaders(accept: string): Record<string, string> {
    return {
      Accept: accept,
      'User-Agent': 'NebulaCraftPanel/1.0',
      ...(this.apiKey ? { 'x-api-key': this.apiKey } : {}),
    };
  }

  private async request(urlPath: string, accept: string): Promise<Response> {
    const targetUrl = new URL(urlPath, MC_API_ORIGIN);
    if (targetUrl.origin !== MC_API_ORIGIN) {
      throw new McApiError('Invalid upstream mc-api.io path.', 400);
    }
    let response: Response;
    try {
      response = await this.fetchImpl(targetUrl.toString(), {
        method: 'GET',
        headers: this.buildHeaders(accept),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new McApiError(
        timedOut ? 'mc-api.io request timed out.' : 'Unable to reach mc-api.io upstream service.',
        503,
      );
    }
    if (response.status === 429) {
      throw new McApiError('mc-api.io rate limit reached; retry in a moment.', 429);
    }
    if (response.status === 404) {
      throw new McApiError('Player or resource not found on mc-api.io.', 404);
    }
    if (!response.ok) {
      throw new McApiError(`mc-api.io returned HTTP ${response.status}.`, response.status >= 500 ? 502 : response.status);
    }
    return response;
  }

  async lookupBedrockPlayer(rawQuery: string): Promise<BedrockPlayerProfile> {
    const query = rawQuery.trim();
    if (!isNumericXuid(query) && !isValidBedrockGamertag(query)) {
      throw new McApiError('Enter a valid Xbox XUID (digits) or Bedrock gamertag (2–20 chars).', 400);
    }

    const cacheKey = isNumericXuid(query) ? `xuid:${query}` : `name:${query.toLowerCase()}`;
    const cached = getCached(this.profileCache, cacheKey);
    if (cached) return cached;

    if (isNumericXuid(query)) {
      const profile = await this.fetchProfileByXuid(query);
      this.storeProfileCache(profile, query);
      return profile;
    }

    const response = await this.request(`/uuid/${encodeURIComponent(query)}/BEDROCK`, 'application/json');
    const rawText = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new McApiError('Invalid JSON received from mc-api.io.', 502);
    }
    const uuid = typeof parsed.uuid === 'string' && parsed.uuid.trim() ? parsed.uuid.trim() : null;
    const xuid = extractExactXuid(rawText, uuid);
    if (!xuid) {
      throw new McApiError(`Could not extract numeric XUID for "${query}" from mc-api.io.`, 502);
    }

    let resolvedName: string | null = sanitizeOptionalString(parsed.name, 20) ?? query;
    let cachedAt = sanitizeCachedAt(parsed.cachedAt);

    // Best-effort profile lookup to pick up canonical gamertag capitalization.
    try {
      const profile = await this.fetchProfileByXuid(xuid);
      if (profile.name) resolvedName = profile.name;
      if (profile.cachedAt) cachedAt = profile.cachedAt;
    } catch {
      // Keep the XUID resolved by /uuid even if /profile is temporarily unavailable.
    }

    const result: BedrockPlayerProfile = {
      xuid,
      name: resolvedName,
      uuid,
      source: 'mc-api.io',
      cachedAt,
    };
    this.storeProfileCache(result, query);
    return result;
  }

  private async fetchProfileByXuid(xuid: string): Promise<BedrockPlayerProfile> {
    const response = await this.request(`/profile/${encodeURIComponent(xuid)}`, 'application/json');
    const rawText = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new McApiError('Invalid profile JSON received from mc-api.io.', 502);
    }
    const uuid = typeof parsed.uuid === 'string' && parsed.uuid.trim() ? parsed.uuid.trim() : null;
    const extractedXuid = extractExactXuid(rawText, uuid) ?? xuid;
    return {
      xuid: extractedXuid,
      name: sanitizeOptionalString(parsed.name, 20),
      uuid,
      source: 'mc-api.io',
      cachedAt: sanitizeCachedAt(parsed.cachedAt),
    };
  }

  private storeProfileCache(profile: BedrockPlayerProfile, originalQuery: string): void {
    setBoundedCache(this.profileCache, `xuid:${profile.xuid}`, profile, PROFILE_CACHE_TTL_MS);
    if (profile.name) {
      setBoundedCache(this.profileCache, `name:${profile.name.toLowerCase()}`, profile, PROFILE_CACHE_TTL_MS);
    }
    if (!isNumericXuid(originalQuery)) {
      setBoundedCache(this.profileCache, `name:${originalQuery.toLowerCase()}`, profile, PROFILE_CACHE_TTL_MS);
    }
  }

  async fetchAvatarPng(
    identifier: string,
    style: AvatarRenderStyle = 'face',
    size = 64,
  ): Promise<Buffer> {
    const cleanId = identifier.trim();
    if (!isNumericXuid(cleanId) && !isValidBedrockGamertag(cleanId)) {
      throw new McApiError('Invalid player identifier for avatar render.', 400);
    }
    const safeStyle: AvatarRenderStyle = isValidAvatarStyle(style) ? style : 'face';
    const clampedSize = Math.max(16, Math.min(512, Math.round(Number.isFinite(size) ? size : 64)));
    const cacheKey = `${safeStyle}:${clampedSize}:${cleanId.toLowerCase()}`;
    const cached = getCached(this.avatarCache, cacheKey);
    if (cached) return cached;

    const response = await this.request(
      `/render/${safeStyle}/${encodeURIComponent(cleanId)}?size=${clampedSize}`,
      'image/png',
    );
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('image/png')) {
      throw new McApiError('Upstream avatar did not return PNG data.', 502);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength < PNG_SIGNATURE.byteLength || buffer.byteLength > MAX_AVATAR_BYTES) {
      throw new McApiError('Upstream avatar payload size is invalid.', 502);
    }
    if (!buffer.subarray(0, PNG_SIGNATURE.byteLength).equals(PNG_SIGNATURE)) {
      throw new McApiError('Upstream avatar payload failed PNG signature validation.', 502);
    }
    setBoundedCache(this.avatarCache, cacheKey, buffer, AVATAR_CACHE_TTL_MS);
    return buffer;
  }

  async probeBedrockServer(
    host: string,
    port = 19_132,
    options: { force?: boolean } = {},
  ): Promise<BedrockExternalServerProbe> {
    const cleanHost = host.trim();
    if (!isPublicHost(cleanHost)) {
      throw new McApiError('External probe requires a public tunnel hostname or IP address.', 400);
    }
    const cleanPort = Math.round(port);
    if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65_535) {
      throw new McApiError('Invalid Bedrock port number.', 400);
    }
    const cacheKey = `${cleanHost.toLowerCase()}:${cleanPort}`;
    if (!options.force) {
      const cached = getCached(this.probeCache, cacheKey);
      if (cached) return cached;
    }

    const response = await this.request(
      `/server/BEDROCK/${encodeURIComponent(cleanHost)}/${cleanPort}`,
      'application/json',
    );
    const rawText = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new McApiError('Invalid server probe response from mc-api.io.', 502);
    }

    const probe: BedrockExternalServerProbe = {
      online: parsed.online === true,
      address: sanitizeOptionalString(parsed.address, 255),
      hostname: sanitizeOptionalString(parsed.hostname, 255),
      port: typeof parsed.port === 'number' && Number.isFinite(parsed.port) ? parsed.port : cleanPort,
      motd: sanitizeOptionalString(parsed.motd, 160),
      version: sanitizeOptionalString(parsed.version, 48),
      protocol: typeof parsed.protocol === 'number' && Number.isFinite(parsed.protocol) ? parsed.protocol : null,
      onlinePlayers: typeof parsed.onlinePlayers === 'number' && Number.isFinite(parsed.onlinePlayers) ? parsed.onlinePlayers : null,
      maxPlayers: typeof parsed.maxPlayers === 'number' && Number.isFinite(parsed.maxPlayers) ? parsed.maxPlayers : null,
      pingMs: typeof parsed.ping === 'number' && Number.isFinite(parsed.ping) ? Math.max(0, Math.round(parsed.ping)) : null,
    };
    setBoundedCache(this.probeCache, cacheKey, probe, PROBE_CACHE_TTL_MS);
    return probe;
  }
}
