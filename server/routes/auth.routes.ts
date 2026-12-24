import { Router, type Request, type Response } from 'express';
import { hasMinimumRole, PanelUserInputError, type PanelAuthService } from '../auth.ts';
import type { AuditLog } from '../audit.ts';
import { requireSameOrigin } from '../security.ts';

interface LoginAttempt {
  count: number;
  resetAt: number;
}

function capabilitiesFor(role: 'owner' | 'admin' | 'operator' | 'viewer') {
  return {
    canOperate: hasMinimumRole(role, 'operator'),
    canAdmin: hasMinimumRole(role, 'admin'),
    isOwner: hasMinimumRole(role, 'owner'),
    isViewer: role === 'viewer',
  };
}

export function createAuthRouter(
  auth: PanelAuthService,
  audit?: AuditLog,
  getRuntimeMode: () => Promise<'real'> = async () => 'real',
): Router {
  const router = Router();
  const attempts = new Map<string, LoginAttempt>();
  const maxTrackedAddresses = 2048;
  const requireAuth = auth.requireAuthentication();
  const requireOwner = auth.requireRole('owner');

  const record = async (principal: ReturnType<PanelAuthService['getPrincipal']>, action: string, detail: string) => {
    if (audit) await audit.record(principal, action, detail).catch(() => undefined);
  };
  const sendAccountError = (response: Response, error: unknown) => {
    if (error instanceof PanelUserInputError) response.status(400).json({ error: error.message });
    else response.status(500).json({ error: 'Unable to update panel accounts.' });
  };
  const currentOwner = (request: Request, response: Response): boolean => {
    const principal = auth.getPrincipal(request);
    if (!principal) {
      response.status(401).json({ error: 'Authentication required.' });
      return false;
    }
    if (!hasMinimumRole(principal.role, 'owner')) {
      response.status(403).json({ error: 'Owner role required for this action.' });
      return false;
    }
    return true;
  };

  router.get('/status', async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const principal = auth.getPrincipal(request);
    response.json({
      configured: auth.configured,
      tokenConfigured: auth.tokenConfigured,
      setupRequired: auth.setupRequired,
      authenticated: principal !== null,
      role: principal?.role ?? null,
      username: principal?.username ?? null,
      runtimeMode: await getRuntimeMode(),
    });
  });

  router.get('/session', async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const principal = auth.getPrincipal(request);
    response.json({
      authenticated: principal !== null,
      setupRequired: auth.setupRequired,
      tokenConfigured: auth.tokenConfigured,
      runtimeMode: await getRuntimeMode(),
      user: principal
        ? { id: principal.userId ?? 'owner', username: principal.username, role: principal.role }
        : null,
      capabilities: principal ? capabilitiesFor(principal.role) : null,
    });
  });

  router.post('/setup', requireSameOrigin, async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    try {
      const body = request.body && typeof request.body === 'object' ? request.body as Record<string, unknown> : {};
      await auth.claimOwnerPassword(body.password);
      const principal = { username: 'owner', role: 'owner' as const, userId: null };
      const token = auth.createSession(response, request, principal);
      await record(principal, 'panel-owner-claimed', 'First-run owner password claimed.');
      response.status(201).json({
        authenticated: true,
        token,
        user: { id: 'owner', username: 'owner', role: 'owner' },
        username: 'owner',
        role: 'owner',
        runtimeMode: await getRuntimeMode(),
      });
    } catch (error) {
      if (error instanceof PanelUserInputError) {
        response.status(409).json({ error: error.message });
        return;
      }
      response.status(500).json({ error: 'Unable to claim owner account.' });
    }
  });

  router.post('/login', requireSameOrigin, async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    if (!auth.configured) {
      response.status(503).json({
        error: auth.setupRequired
          ? 'No owner password configured yet. Complete first-run setup or set PANEL_TOKEN.'
          : 'PANEL_TOKEN is not configured.',
      });
      return;
    }

    const key = request.ip || request.socket.remoteAddress || 'unknown';
    const now = Date.now();
    for (const [address, entry] of attempts) {
      if (entry.resetAt <= now) attempts.delete(address);
    }

    const prior = attempts.get(key);
    const attempt = !prior || prior.resetAt <= now ? { count: 0, resetAt: now + 5 * 60_000 } : prior;
    if (attempt.count >= 15) {
      response.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes.' });
      return;
    }
    if (!prior && attempts.size >= maxTrackedAddresses) {
      const oldestAddress = attempts.keys().next().value as string | undefined;
      if (oldestAddress) attempts.delete(oldestAddress);
    }
    attempts.delete(key);
    attempt.count += 1;
    attempts.set(key, attempt);

    const body = request.body && typeof request.body === 'object' ? request.body as Record<string, unknown> : {};
    const principal = await auth.authenticate({
      token: body.token ?? (body.username ? undefined : body.password),
      username: body.username,
      password: body.password,
    });
    if (!principal) {
      response.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    attempts.delete(key);
    const token = auth.createSession(response, request, principal);
    await record(principal, 'panel-login', 'Signed into Nebula Craft control deck.');
    response.status(200).json({
      authenticated: true,
      token,
      user: { id: principal.userId ?? 'owner', username: principal.username, role: principal.role },
      username: principal.username,
      role: principal.role,
      runtimeMode: await getRuntimeMode(),
    });
  });

  router.post('/ws-ticket', requireAuth, requireSameOrigin, (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const ticket = auth.issueWsTicket(request);
    if (!ticket) {
      response.status(401).json({ error: 'Authentication required.' });
      return;
    }
    response.json({ ticket });
  });

  router.post('/logout', requireAuth, requireSameOrigin, async (request, response) => {
    const principal = auth.getPrincipal(request);
    auth.destroySession(request, response);
    if (principal) await record(principal, 'panel-logout', 'Signed out of panel.');
    response.setHeader('Cache-Control', 'no-store');
    response.status(200).json({ authenticated: false });
  });

  router.get('/users', requireOwner, (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.json({ users: auth.listUsers() });
  });

  router.post('/users', requireOwner, requireSameOrigin, async (request, response) => {
    try {
      const user = await auth.createUser(request.body?.username, request.body?.password, request.body?.role);
      const principal = auth.getPrincipal(request);
      await record(principal, 'panel-user-created', `Account ${user.username} created with role ${user.role}.`);
      if (!currentOwner(request, response)) return;
      response.status(201).json({ user });
    } catch (error) {
      if (!currentOwner(request, response)) return;
      sendAccountError(response, error);
    }
  });

  router.patch('/users/:id', requireOwner, requireSameOrigin, async (request, response) => {
    try {
      const user = await auth.updateUserRole(request.params.id, request.body?.role);
      const principal = auth.getPrincipal(request);
      await record(principal, 'panel-user-role-changed', `Role for ${user.username} set to ${user.role}.`);
      if (!currentOwner(request, response)) return;
      response.json({ user });
    } catch (error) {
      if (!currentOwner(request, response)) return;
      sendAccountError(response, error);
    }
  });

  router.delete('/users/:id', requireOwner, requireSameOrigin, async (request, response) => {
    try {
      const user = auth.listUsers().find((candidate) => candidate.id === request.params.id);
      if (!user) throw new PanelUserInputError('Panel account not found.');
      await auth.deleteUser(user.id);
      const principal = auth.getPrincipal(request);
      await record(principal, 'panel-user-deleted', `Account ${user.username} deleted; active sessions revoked.`);
      if (!currentOwner(request, response)) return;
      response.json({ deleted: true, id: user.id });
    } catch (error) {
      if (!currentOwner(request, response)) return;
      sendAccountError(response, error);
    }
  });

  return router;
}
