import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiKeyService } from './apiKeyService';
import { apiClient } from './apiClient';
import { env } from '../config/env';

const secret = 'sk-supreme-live-server-issued-once';
const dto = (overrides: Record<string, unknown> = {}) => ({
  id: 'key-1',
  name: 'Production key',
  provider: 'supremeai',
  keyPrefix: 'sk-supreme',
  secretMasked: 'sk-s••••••••once',
  createdAt: '2026-12-16',
  lastUsed: 'Never',
  expiresAt: 1_900_000_000,
  rateLimitRpm: 120,
  status: 'active',
  healthStatus: 'untested',
  permissions: ['chat:write'],
  hasSecret: true,
  ...overrides,
});

let originalMockMode = false;

beforeEach(() => {
  originalMockMode = env.isMockEnabled;
  env.isMockEnabled = false;
});

afterEach(() => {
  vi.restoreAllMocks();
  env.isMockEnabled = originalMockMode;
});

describe('apiKeyService', () => {
  it('parses expired Gateway DTOs and drops unexpected secret fields', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      keys: [dto({ status: 'expired', expiresAt: 1_700_000_000, rawSecret: 'must-not-leak' })],
    } as never);

    const [key] = await apiKeyService.fetchApiKeys();

    expect(key).toMatchObject({ status: 'expired', expiresAt: 1_700_000_000, hasSecret: true });
    expect(key).not.toHaveProperty('rawSecret');
    expect(key).not.toHaveProperty('secret');
  });

  it('keeps legacy BYOK DTOs explicitly unsupported', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      keys: [dto({ provider: 'openai', status: 'unsupported' })],
    } as never);

    const [key] = await apiKeyService.fetchApiKeys();

    expect(key).toMatchObject({ provider: 'openai', status: 'unsupported' });
  });

  it('sends creation to the server and returns only its persisted DTO plus one-time secret', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ key: dto(), secret } as never);
    const result = await apiKeyService.createApiKey({
      name: 'Production key',
      rateLimitRpm: 120,
      permissions: ['chat:write'],
    });

    expect(post).toHaveBeenCalledWith('/api/api-keys/create', {
      name: 'Production key',
      provider: 'supremeai',
      rateLimitRpm: 120,
      scopes: ['chat:write'],
    });
    const payload = post.mock.calls[0][1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty('user_id');
    expect(result).toEqual({ key: expect.objectContaining({ id: 'key-1' }), secret });
  });

  it('rejects an incomplete creation envelope without the managed provider DTO', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValue({
      key: dto({ provider: undefined }),
      secret,
    } as never);

    await expect(
      apiKeyService.createApiKey({
        name: 'Production key',
        rateLimitRpm: 120,
        permissions: ['chat:write'],
      })
    ).rejects.toThrow('unexpected provider');
  });

  it('does not accept a managed key without a server-issued one-time secret', async () => {
    vi.spyOn(apiClient, 'post').mockResolvedValue({ key: dto() } as never);

    await expect(
      apiKeyService.createApiKey({
        name: 'Production key',
        rateLimitRpm: 120,
        permissions: ['chat:write'],
      })
    ).rejects.toThrow('one-time Gateway key secret');
  });

  it('does not label mock BYOK samples as active credentials', async () => {
    env.isMockEnabled = true;

    const keys = await apiKeyService.fetchApiKeys();

    expect(
      keys.filter((key) => key.provider !== 'supremeai').every((key) => key.status !== 'active')
    ).toBe(true);
  });

  it('refuses to issue keys in mock mode without making a request', async () => {
    env.isMockEnabled = true;
    const post = vi.spyOn(apiClient, 'post');

    await expect(
      apiKeyService.createApiKey({
        name: 'Production key',
        rateLimitRpm: 120,
        permissions: ['chat:write'],
      })
    ).rejects.toThrow('mock mode');
    expect(post).not.toHaveBeenCalled();
  });
});
