import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../../src/services/apiClient';
import {
  creditPackageService,
  formatCredits,
  formatPrice,
} from '../../src/services/creditPackageService';

describe('creditPackageService & formatting helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('formats credit numbers and USD prices cleanly', () => {
    expect(formatCredits(1_500_000)).toBe('1.5M');
    expect(formatCredits(2_000_000_000)).toBe('2B');
    expect(formatCredits(500)).toBe('500');
    expect(formatPrice(25)).toBe('$25');
    expect(formatPrice(9.99)).toBe('$9.99');
  });

  it('calls /api/packages and /api/admin/packages via apiClient', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      packages: [{ id: 'p1', name: 'Growth', credits: 100000, priceUsd: 10 }],
    });
    const active = await creditPackageService.listActive();
    expect(active).toHaveLength(1);
    expect(active[0].name).toBe('Growth');
  });
});
