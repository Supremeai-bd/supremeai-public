// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AdminChartTooltip, AdminVizTooltipCard } from './AdminChartTooltip';
import {
  DonutRingRatio,
  MiniBarChart,
  RadialHealthGauge,
  StackedProportionBar,
} from './AdminDataVizPrimitives';
import { AuditRadarChart } from './ArchitectureMap';

afterEach(cleanup);

describe('AdminChartTooltip & theme-ink-scope data visualization tooltips', () => {
  it('renders custom Recharts AdminChartTooltip with theme-ink-scope and theme-chart-tooltip classes', () => {
    render(
      <AdminChartTooltip
        active
        label="AI & Providers"
        subtitleFormatter={() => 'Manage · 3 views'}
        payload={[
          {
            name: 'Latency',
            value: 142,
            color: '#10b981',
            payload: { fullLabel: 'AI & Providers' },
          },
        ]}
        valueFormatter={(val) => [`${val} ms`, 'Probe RTT']}
        footerHint="Click bar to drill down →"
      />
    );

    const tooltip = screen.getByTestId('admin-chart-tooltip');
    expect(tooltip.className).toContain('theme-ink-scope');
    expect(tooltip.className).toContain('theme-chart-tooltip');
    expect(tooltip.textContent).toContain('AI & Providers');
    expect(tooltip.textContent).toContain('Manage · 3 views');
    expect(tooltip.textContent).toContain('Probe RTT');
    expect(tooltip.textContent).toContain('142 ms');
    expect(tooltip.textContent).toContain('Click bar to drill down →');
  });

  it('returns null when Recharts tooltip is inactive or payload is empty', () => {
    const { container } = render(<AdminChartTooltip active={false} payload={[]} label="Empty" />);
    expect(container.firstChild).toBeNull();
  });

  it('renders AdminVizTooltipCard with theme-ink-scope and structured metric rows', () => {
    render(
      <AdminVizTooltipCard
        title="Gateway Entry"
        subtitle="FastAPI · OpenAI-compatible"
        rows={[
          { label: 'Plane', value: 'Edge + Gateway', color: '#0ea5e9' },
          { label: 'Status', value: 'Healthy', color: '#10b981' },
        ]}
        hint="Click to inspect"
      />
    );

    const card = screen.getByTestId('admin-viz-tooltip');
    expect(card.className).toContain('theme-ink-scope');
    expect(card.className).toContain('theme-chart-tooltip');
    expect(card.textContent).toContain('Gateway Entry');
    expect(card.textContent).toContain('Edge + Gateway');
    expect(card.textContent).toContain('Click to inspect');
  });

  it('shows interactive theme-ink-scope tooltips on hover/focus across custom SVG & CSS primitives', () => {
    const { rerender } = render(<RadialHealthGauge score={88} status="ok" />);
    const gauge = screen.getByLabelText(/System health score 88 out of 100/i);
    fireEvent.mouseEnter(gauge);
    expect(screen.getByTestId('admin-viz-tooltip').className).toContain('theme-ink-scope');
    expect(screen.getByTestId('admin-viz-tooltip').textContent).toContain('88 / 100');
    fireEvent.mouseLeave(gauge);
    expect(screen.queryByTestId('admin-viz-tooltip')).toBeNull();

    rerender(
      <StackedProportionBar
        showLegend
        segments={[
          { id: 'ok', label: 'Healthy', value: 6, tone: 'good' },
          { id: 'warn', label: 'Warning', value: 2, tone: 'warn' },
        ]}
      />
    );
    const healthyLegend = screen.getByText('Healthy');
    fireEvent.mouseEnter(healthyLegend);
    expect(screen.getByTestId('admin-viz-tooltip').textContent).toContain('75%');
    fireEvent.mouseLeave(healthyLegend);

    rerender(
      <MiniBarChart
        bars={[{ id: 'b1', label: 'Gemini Flash', value: 220, displayValue: '220 ms', tone: 'info' }]}
      />
    );
    fireEvent.mouseEnter(screen.getByText('Gemini Flash'));
    expect(screen.getByTestId('admin-viz-tooltip').textContent).toContain('220 ms');

    rerender(<DonutRingRatio value={3} total={4} tone="good" caption="Workers active" />);
    fireEvent.mouseEnter(screen.getByText('Workers active'));
    expect(screen.getByTestId('admin-viz-tooltip').textContent).toContain('3 / 4');

    rerender(
      <AuditRadarChart
        data={[
          { label: 'security', value: 92 },
          { label: 'latency', value: 78 },
          { label: 'reliability', value: 85 },
        ]}
      />
    );
    fireEvent.mouseEnter(screen.getByLabelText('security: 92 out of 100'));
    const radarTip = screen.getByTestId('admin-viz-tooltip');
    expect(radarTip.className).toContain('theme-ink-scope');
    expect(radarTip.textContent).toContain('92 / 100');
  });
});
