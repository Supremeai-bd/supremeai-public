// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { AdminLlmGatewayView } from './AdminLlmGatewayView';
import type { LlmGatewayRoute, ModelDetail } from '../../types';

vi.mock('../../hooks/useAdminHealthSummary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useAdminHealthSummary')>();
  return { ...actual, useAdminAutoRefresh: () => {} };
});

const route = (over: Partial<LlmGatewayRoute>): LlmGatewayRoute => ({
  id: 'r1',
  modelId: 'supreme-core',
  displayName: 'SupremeAI Core',
  primaryProvider: 'Mesh',
  fallbackProvider: 'Edge',
  autoFailoverActive: true,
  requestsPerMin: 10,
  currentLatencyMs: 100,
  errorRatePercent: 0.1,
  costPer1MIn: 0.1,
  costPer1MOut: 0.4,
  customerPricePer1M: 0.75,
  ...over,
});

const model = { id: 'supreme-core', name: 'Core' } as unknown as ModelDetail;

const renderWith = (routes: LlmGatewayRoute[]) =>
  render(
    <AdminLlmGatewayView
      routes={routes}
      onToggleFailover={vi.fn()}
      onUpdatePrice={vi.fn()}
      activeModel={model}
      onSelectModel={vi.fn()}
      onNavigateToChat={vi.fn()}
    />
  );

afterEach(cleanup);

describe('gross margin must not be invented from unverified prices', () => {
  it('shows a dash, not 0% or a fake percentage, when prices are missing', () => {
    // বাংলা মন্তব্য: আগে `|| 0` ফলব্যাক ছিল, তাই দাম না থাকলেও margin 0% ছাপা হতো —
    // যা "আমরা কিছুই কামাই না" দাবি করে, যদিও আসলে দামই জানা নেই।
    renderWith([
      route({
        costPer1MIn: Number.NaN,
        costPer1MOut: Number.NaN,
        customerPricePer1M: Number.NaN,
      }),
    ]);
    expect(screen.queryByText('+0%')).toBeNull();
    expect(screen.queryByText('0%')).toBeNull();
  });

  it('still computes the margin when real numbers are present', () => {
    // retail 1.00, cost avg (0.1+0.4)/2 = 0.25 -> margin 75%
    renderWith([route({ customerPricePer1M: 1.0 })]);
    expect(screen.getByText('+75%')).toBeTruthy();
  });
});
