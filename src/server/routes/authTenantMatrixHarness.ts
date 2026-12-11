import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  createServerIdentityManager,
  type ServerCustomerRecord,
  type ServerUser,
} from '../userDirectory';

export type MatrixRequestOptions = {
  method?: string;
  token?: string;
  headers?: Record<string, string>;
  body?: unknown;
};

export type MatrixJsonResponse = {
  status: number;
  text: string;
  body: Record<string, unknown>;
};

export function makeUser(id: string, email: string, isAdminEligible = false): ServerUser {
  return {
    id,
    name: email.split('@')[0],
    email,
    passwordHash: 'test-only-not-a-password-hash',
    role: isAdminEligible ? 'admin' : 'user',
    isAdminEligible,
    isDeveloperEligible: false,
    plan: isAdminEligible ? 'Enterprise' : 'Pro',
    createdAt: '2026-01-01',
  };
}

export function makeIdentityManager(
  users: ServerUser[] = [
    makeUser('tenant-a-user', 'tenant-a@example.test'),
    makeUser('tenant-b-user', 'tenant-b@example.test'),
    makeUser('admin-user', 'security-admin@example.test', true),
  ],
  customers: ServerCustomerRecord[] = []
) {
  return createServerIdentityManager({
    getUsersDb: () => users,
    getCustomerDirectory: () => customers,
    isHttpsRequest: () => false,
  });
}

export function makeTenantSessionPair(customers: ServerCustomerRecord[] = []) {
  const users = [
    makeUser('tenant-a-user', 'tenant-a@example.test'),
    makeUser('tenant-b-user', 'tenant-b@example.test'),
  ];
  const identity = makeIdentityManager(users, customers);
  const tokenA = identity.signLocalSessionToken({
    sub: 'tenant-a-user',
    email: 'tenant-a@example.test',
    iat: Date.now(),
    role: 'user',
  });
  const tokenB = identity.signLocalSessionToken({
    sub: 'tenant-b-user',
    email: 'tenant-b@example.test',
    iat: Date.now(),
    role: 'user',
  });
  return { identity, tokenA, tokenB, users };
}

export async function withServer(
  setup: (app: express.Express) => void,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  setup(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const originalFetch = globalThis.fetch;

export async function requestJson(
  url: string,
  options: MatrixRequestOptions = {}
): Promise<MatrixJsonResponse> {
  const response = await originalFetch(url, {
    method: options.method || 'GET',
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await response.text();
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // Keep the raw response text for readable assertion failures from non-JSON handlers.
  }
  return { status: response.status, text, body };
}

export function requestTenantJson(
  baseUrl: string,
  route: string,
  options: MatrixRequestOptions = {}
): Promise<MatrixJsonResponse> {
  return requestJson(new URL(route, baseUrl).toString(), options);
}
