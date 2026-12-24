import type { PanelRole } from '../types/panel.ts';

export interface BackendSessionInfo {
  authenticated: boolean;
  setupRequired: boolean;
  tokenConfigured: boolean;
  runtimeMode: 'real' | 'simulated';
  user: { id: string; username: string; role: PanelRole } | null;
  capabilities: {
    canOperate: boolean;
    canAdmin: boolean;
    isOwner: boolean;
    isViewer: boolean;
  } | null;
}

export interface LoginResponse {
  token: string;
  user: { id: string; username: string; role: PanelRole };
  runtimeMode: 'real' | 'simulated';
}

// Held strictly in JS memory (never written to localStorage or sessionStorage)
let sessionToken: string | null = null;

export function getSessionToken(): string | null {
  return sessionToken;
}

export function setSessionToken(token: string | null): void {
  sessionToken = token;
}

export async function apiRequest<T = unknown>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
  } = {},
): Promise<{ ok: true; data: T; status: number } | { ok: false; error: string; status: number }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }
  let encodedBody: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    encodedBody = JSON.stringify(options.body);
  }

  try {
    const response = await fetch(path, {
      method: options.method ?? 'GET',
      headers,
      body: encodedBody,
    });
    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: typeof parsed.error === 'string' ? parsed.error : `Request failed (${response.status}).`,
      };
    }
    return {
      ok: true,
      status: response.status,
      data: parsed as T,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Unable to reach panel backend.',
    };
  }
}

export async function fetchSessionStatus(): Promise<BackendSessionInfo | null> {
  const res = await apiRequest<BackendSessionInfo>('/api/auth/session');
  if (!res.ok) return null;
  return res.data;
}

export async function requestWsTicket(): Promise<string | null> {
  const res = await apiRequest<{ ticket: string }>('/api/auth/ws-ticket', { method: 'POST' });
  if (!res.ok || !res.data.ticket) return null;
  return res.data.ticket;
}

export function buildConsoleWsUrl(ticket: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/server/console?ticket=${encodeURIComponent(ticket)}`;
}

export async function apiUploadBinary<T = unknown>(
  path: string,
  file: Blob,
  headers: Record<string, string> = {},
): Promise<{ ok: true; data: T; status: number } | { ok: false; error: string; status: number }> {
  const reqHeaders: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/octet-stream',
    ...headers,
  };
  if (sessionToken) {
    reqHeaders.Authorization = `Bearer ${sessionToken}`;
  }
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: reqHeaders,
      body: file,
    });
    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = {};
      }
    }
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: typeof parsed.error === 'string' ? parsed.error : `Upload failed (${response.status}).`,
      };
    }
    return { ok: true, status: response.status, data: parsed as T };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Unable to upload archive.',
    };
  }
}

export async function apiDownloadFile(
  path: string,
  fallbackFileName: string,
): Promise<{ ok: true; fileName: string } | { ok: false; error: string; status: number }> {
  const headers: Record<string, string> = {};
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }
  try {
    const response = await fetch(path, { method: 'GET', headers });
    if (!response.ok) {
      const text = await response.text();
      let msg = `Download failed (${response.status}).`;
      try {
        const parsed = JSON.parse(text) as { error?: unknown };
        if (typeof parsed.error === 'string') msg = parsed.error;
      } catch {
        // ignore non-JSON body
      }
      return { ok: false, status: response.status, error: msg };
    }
    const disposition = response.headers.get('content-disposition') ?? '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    const fileName = match?.[1] || fallbackFileName;
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true, fileName };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : 'Unable to download file.',
    };
  }
}

