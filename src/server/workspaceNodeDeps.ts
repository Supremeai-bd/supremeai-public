/**
 * Node deps for the shared workspace Hono routes (`src/api/routes/workspace.ts`)।
 *
 * WHY এখানে (Public-Thin): session auth (`requireAuthMiddleware`), `resolveAuthenticatedEmail`
 * এবং gmail secret-এর tmpfile ফলব্যাক — সব Node-only (fs, JWT/session closure)। Edge এগুলো
 * ছাড়াই চলে (তার নিজের bearer/cookie যাচাই route-এ default হিসেবে থাকে)।
 *
 * WIRING: `server.ts` mount-এর অনেক আগে (`mountApiOnExpress` L164) কিন্তু identity manager
 * তৈরির পরে — তাই chat/syncHub-এর মতো late binding: mount সবসময় `nodeWorkspaceDeps`
 * object reference পায়, `installWorkspaceNodeDeps` পরে তার ফিল্ড ভরে। listen-এর আগে install
 * বাধ্যতামূলক (startServer-এর ভেতরেই), তাই অনুপস্থিত উইন্ডো নেই।
 */
import type { NextFunction, Request as ExpressRequest, Response as ExpressResponse } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { BrowserVaultStore, VaultRecord, WorkspaceDeps } from '../api/routes/workspace';

type ExpressGuard = (
  req: ExpressRequest,
  res: ExpressResponse,
  next: NextFunction
) => void | Promise<void>;
type ExpressEmailResolver = (req: ExpressRequest) => Promise<string | null>;

/**
 * `requireAuthMiddleware` (Bearer / X-SupremeAI-Key → verifyBearerIdentity) চালানো
 * Web Request-এর উপরে — headers-only shim; middleware যা response দিল সেটাই ফেরত।
 */
function adaptExpressGuard(
  middleware: ExpressGuard
): (request: Request) => Promise<Response | null> {
  return (request) =>
    new Promise<Response | null>((resolve) => {
      const headers: Record<string, string> = {};
      request.headers.forEach((value, key) => {
        headers[key] = value;
      });
      const req = { headers } as unknown as ExpressRequest;
      let settled = false;
      const finish = (result: Response | null): void => {
        if (!settled) {
          settled = true;
          resolve(result);
        }
      };
      let status = 200;
      const res = {
        status(code: number) {
          status = code;
          return this;
        },
        json(body: unknown) {
          finish(Response.json(body, { status }));
          return this;
        },
      } as unknown as ExpressResponse;
      Promise.resolve()
        .then(() => middleware(req, res, () => finish(null)))
        .catch(() => finish(Response.json({ error: 'Authentication failed.' }, { status: 500 })));
    });
}

/** `resolveAuthenticatedEmail` — Express headers-only shim (সেটিই সে পড়ে)। */
function adaptEmailResolver(
  resolve: ExpressEmailResolver
): (request: Request) => Promise<string | null> {
  return async (request) => {
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key] = value;
    });
    return resolve({ headers } as unknown as ExpressRequest);
  };
}

/**
 * gmail sealing secret — পুরোনো `registerWorkspaceGmailSessionRoutes` থেকে হুবহু:
 * env chain, নইলে tmpfile (0600, wx — atomic), নইলে ephemeral।
 */
function createGmailSealingSecret(): () => string {
  const fromEnv =
    process.env.GMAIL_SESSION_SECRET?.trim() ||
    process.env.ADMIN_JWT_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim();
  if (fromEnv) return () => fromEnv;
  const keyFilePath = path.join(os.tmpdir(), 'supremeai_gmail_session_seal.key');
  return () => {
    try {
      const existing = fs.readFileSync(keyFilePath, 'utf8').trim();
      if (existing.length >= 32) return existing;
    } catch {
      // File does not exist yet or is unreadable — create atomically below
    }
    const generated = crypto.randomBytes(32).toString('hex');
    try {
      fs.writeFileSync(keyFilePath, generated, { mode: 0o600, flag: 'wx' });
      return generated;
    } catch {
      try {
        const winner = fs.readFileSync(keyFilePath, 'utf8').trim();
        if (winner.length >= 32) return winner;
      } catch {
        // Fallback to ephemeral in-memory secret
      }
      return generated;
    }
  };
}

/** পুরোনো `expressVaultStore` — owner-keyed in-memory Map, cross-owner 403, missing 404। */
function createInMemoryVaultStore(): BrowserVaultStore {
  const store = new Map<string, VaultRecord>();
  return {
    load: async (identity) => {
      const entries = Array.from(store.values()).filter((r) => (r.ownerEmail || '') === identity);
      return { ok: true, status: 200, entries };
    },
    upsert: async (identity, record) => {
      const existing = store.get(record.id);
      if (existing && existing.ownerEmail && existing.ownerEmail !== identity) {
        return {
          ok: false,
          status: 403,
          error: 'Cannot overwrite another user vault entry.',
        };
      }
      const stamped: VaultRecord = { ...record, ownerEmail: identity };
      store.set(record.id, stamped);
      const safeId = stamped.id.replace(/[\r\n]/g, '').slice(0, 80);
      const safeDomain = stamped.domain.replace(/[\r\n]/g, '').slice(0, 120);
      console.info(
        '[BROWSER_VAULT_SAVE] id=%s domain=%s mode=%s',
        safeId,
        safeDomain,
        stamped.mode
      );
      const entries = Array.from(store.values()).filter((r) => (r.ownerEmail || '') === identity);
      return { ok: true, status: 200, entries };
    },
    remove: async (identity, id) => {
      const existing = store.get(id);
      if (!existing || (existing.ownerEmail || '') !== identity) {
        return { ok: false, status: 404, error: 'Vault entry not found.' };
      }
      store.delete(id);
      return { ok: true, status: 200 };
    },
  };
}

export interface WorkspaceNodeInstall {
  requireAuthMiddleware: ExpressGuard;
  resolveAuthenticatedEmail: ExpressEmailResolver;
}

/**
 * `server.ts` startServer-এ ডাকে (পুরোনো gmail/vault register কলগুলোর জায়গায়)।
 * mount আগেই `nodeWorkspaceDeps` reference পায় — এখানে সেই reference-এই ফিল্ড ভরা হয়।
 */
export function installWorkspaceNodeDeps(install: WorkspaceNodeInstall): void {
  Object.assign(nodeWorkspaceDeps, {
    requireWorkspaceAuth: adaptExpressGuard(install.requireAuthMiddleware),
    gmailSealingSecret: createGmailSealingSecret(),
    resolveVaultIdentity: adaptEmailResolver(install.resolveAuthenticatedEmail),
    browserVaultStore: createInMemoryVaultStore(),
  });
}

/**
 * `mountApiOnExpress`-এর default `workspace` deps — reference সবসময় এক, ফিল্ডগুলো
 * install-এর পরে দৃশ্যমান (route প্রতি request-এ `deps.X` পড়ে, তাই late binding সঠিক)।
 */
export const nodeWorkspaceDeps: WorkspaceDeps = {};
