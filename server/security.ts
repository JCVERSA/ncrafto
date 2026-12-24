import type { Request, RequestHandler } from 'express';
import type { IncomingHttpHeaders } from 'node:http';

interface OriginRequest {
  headers?: IncomingHttpHeaders;
  socket?: { encrypted?: boolean };
  get?: (name: string) => string | undefined;
}

function header(request: OriginRequest, name: string): string | undefined {
  const fromExpress = request.get?.(name);
  if (fromExpress) return fromExpress;
  const value = request.headers?.[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function normalizedOrigin(value: string | undefined, originOnly = false): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) return null;
    if (originOnly && (url.pathname !== '/' || url.search || url.hash)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function forwardedProtocol(request: OriginRequest): string | null | undefined {
  const raw = request.headers?.['x-forwarded-proto'];
  if (Array.isArray(raw) && raw.length !== 1) return null;
  const value = header(request, 'x-forwarded-proto');
  if (value === undefined) return undefined;
  // HTTPS-terminating proxies must replace, not append to, this header.
  if (value.includes(',') || !value.trim()) return null;
  return value.trim();
}

/**
 * Direct TLS or the scheme supplied by an external TLS terminator. A forwarded
 * header does not authenticate its sender: the HTTP listener must not be
 * exposed to untrusted clients when HTTPS terminates in a reverse proxy.
 */
export function isHttpsRequest(request: OriginRequest | Request): boolean {
  const originRequest = request as OriginRequest;
  if (originRequest.socket?.encrypted === true) return true;
  return forwardedProtocol(originRequest)?.toLowerCase() === 'https';
}

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Exact loopback host check. A prefix/suffix match would accept
 * `localhost.attacker.example`, which is a resolvable public name and must not
 * be treated as a local request.
 */
export function isLoopbackHost(authority: string | undefined | null): boolean {
  if (!authority) return false;
  const trimmed = authority.trim().toLowerCase();
  if (!trimmed) return false;
  let hostname = trimmed;
  if (trimmed.startsWith('[')) {
    const closing = trimmed.indexOf(']');
    if (closing === -1) return false;
    hostname = trimmed.slice(0, closing + 1);
  } else if (trimmed.indexOf(':') === trimmed.lastIndexOf(':')) {
    const colon = trimmed.indexOf(':');
    if (colon !== -1) hostname = trimmed.slice(0, colon);
  }
  return LOOPBACK_HOSTNAMES.has(hostname);
}

export function isSameOriginRequest(request: OriginRequest | Request): boolean {
  const originRequest = request as OriginRequest;
  const forwardedProto = forwardedProtocol(originRequest);
  if (forwardedProto === null || (forwardedProto && !/^(?:http|https)$/i.test(forwardedProto))) return false;

  const originHeader = header(originRequest, 'origin');
  const candidate = originHeader !== undefined
    ? normalizedOrigin(originHeader, true)
    : normalizedOrigin(header(originRequest, 'referer'));
  if (!candidate) return false;

  const protocol = isHttpsRequest(request) ? 'https' : 'http';
  const expectedOrigins = new Set<string>();

  const configured = process.env.PANEL_ORIGIN?.trim();
  if (configured) {
    const normalizedConfigured = normalizedOrigin(configured, true);
    if (normalizedConfigured) expectedOrigins.add(normalizedConfigured);
  }

  const host = header(originRequest, 'host')?.trim();
  if (host) {
    const hostOrigin = normalizedOrigin(`${protocol}://${host}`, true);
    if (hostOrigin) expectedOrigins.add(hostOrigin);
    const httpOrigin = normalizedOrigin(`http://${host}`, true);
    if (httpOrigin) expectedOrigins.add(httpOrigin);
    const httpsOrigin = normalizedOrigin(`https://${host}`, true);
    if (httpsOrigin) expectedOrigins.add(httpsOrigin);
  }

  const forwardedHostRaw = header(originRequest, 'x-forwarded-host');
  const forwardedHost = forwardedHostRaw?.split(',')[0]?.trim();
  if (forwardedHost) {
    const fwdOrigin = normalizedOrigin(`${protocol}://${forwardedHost}`, true);
    if (fwdOrigin) expectedOrigins.add(fwdOrigin);
    const fwdHttps = normalizedOrigin(`https://${forwardedHost}`, true);
    if (fwdHttps) expectedOrigins.add(fwdHttps);
  }

  if (expectedOrigins.has(candidate)) return true;

  // Browser-enforced Fetch Metadata header: cannot be forged by cross-origin pages.
  const secFetchSite = header(originRequest, 'sec-fetch-site')?.trim().toLowerCase();
  if (secFetchSite === 'same-origin') return true;

  return false;
}

/** In production, interactive requests require direct TLS or a proxy's HTTPS scheme (allowing loopback for self-hosted/local checks). */
export const requireHttpsInProduction: RequestHandler = (request, response, next) => {
  if (process.env.NODE_ENV === 'production' && !isHttpsRequest(request)) {
    if (!isLoopbackHost(request.get('host'))) {
      response.status(400).type('text/plain').send('HTTPS required: open the dashboard over an HTTPS URL.');
      return;
    }
  }
  next();
};

export const requireSameOrigin: RequestHandler = (request, response, next) => {
  if (!isSameOriginRequest(request)) {
    response.status(403).json({ error: 'Cross-origin request rejected.' });
    return;
  }
  next();
};
