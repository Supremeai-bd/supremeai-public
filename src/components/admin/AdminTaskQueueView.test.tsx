import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AdminTaskQueueView } from './AdminTaskQueueView';
import type { TaskQueueJob } from '../../types';

afterEach(() => cleanup());

// বাংলা মন্তব্য: হার্ডকোডেড তারিখের বদলে আপেক্ষিক সময় ব্যবহার করা হলো যাতে সময়ের সাথে টেস্ট কখনো ভেঙে না পড়ে (#346)
const NOW_MS = Date.now();
const isoAgo = (ms: number): string => new Date(NOW_MS - ms).toISOString();

const SAMPLE_JOBS: TaskQueueJob[] = [
  {
    id: 'job-pending-1',
    queueName: 'ai-reasoning',
    taskType: 'code-synthesis',
    payloadSummary: 'Generate dashboard view',
    status: 'waiting',
    attempts: 0,
    maxAttempts: 3,
    createdAt: isoAgo(5 * 60_000),
    latencyMs: 120,
  },
  {
    id: 'job-completed-1',
    queueName: 'github-sync',
    taskType: 'sync-pr',
    payloadSummary: 'Sync PR metadata',
    status: 'completed',
    attempts: 1,
    maxAttempts: 3,
    createdAt: isoAgo(10 * 60_000),
    latencyMs: 240,
  },
  {
    id: 'job-failed-1',
    queueName: 'code-audit',
    taskType: 'lint-check',
    payloadSummary: 'Audit workspace bundle',
    status: 'failed',
    attempts: 3,
    maxAttempts: 3,
    createdAt: isoAgo(15 * 60_000),
    latencyMs: 510,
    errorDetails: 'Timeout after 5s',
  },
];

describe('AdminTaskQueueView', () => {
  it('renders the Recharts status summary bar chart and filters the list on status click', () => {
    render(
      <AdminTaskQueueView
        jobs={SAMPLE_JOBS}
        onRetryJob={vi.fn()}
        onRetryAllDlq={vi.fn()}
        onClearCompleted={vi.fn()}
      />
    );

    expect(screen.getByTestId('task-queue-status-chart')).toBeTruthy();

    const rows = () => within(screen.getByTestId('task-queue-rows'));
    expect(rows().getByText('job-pending-1')).toBeTruthy();
    expect(rows().getByText('job-completed-1')).toBeTruthy();
    expect(rows().getByText('job-failed-1')).toBeTruthy();

    // Filter to Failed
    fireEvent.click(screen.getByTestId('queue-chart-filter-failed'));
    expect(rows().getByText('job-failed-1')).toBeTruthy();
    expect(rows().queryByText('job-completed-1')).toBeNull();
    expect(rows().queryByText('job-pending-1')).toBeNull();

    // Filter to Pending
    fireEvent.click(screen.getByTestId('queue-chart-filter-pending'));
    expect(rows().getByText('job-pending-1')).toBeTruthy();
    expect(rows().queryByText('job-failed-1')).toBeNull();

    // Clicking active filter again toggles back to All
    fireEvent.click(screen.getByTestId('queue-chart-filter-pending'));
    expect(rows().getByText('job-completed-1')).toBeTruthy();
    expect(rows().getByText('job-failed-1')).toBeTruthy();
  });

  it('filters status distribution and job list by 24h, 7d, 30d, and All time ranges', () => {
    const baseMs = Date.now();
    const timedJobs: TaskQueueJob[] = [
      {
        id: 'job-recent-2h',
        queueName: 'ai-reasoning',
        taskType: 'synth',
        payloadSummary: 'Recent job inside 24h',
        status: 'completed',
        attempts: 1,
        maxAttempts: 3,
        createdAt: new Date(baseMs - 2 * 3600_000).toISOString(),
        latencyMs: 110,
      },
      {
        id: 'job-prev-day',
        queueName: 'github-sync',
        taskType: 'sync',
        payloadSummary: 'Previous 24h window job',
        status: 'failed',
        attempts: 3,
        maxAttempts: 3,
        createdAt: new Date(baseMs - 40 * 3600_000).toISOString(),
        latencyMs: 320,
      },
      {
        id: 'job-mid-12d',
        queueName: 'code-audit',
        taskType: 'audit',
        payloadSummary: 'Job inside 30d window',
        status: 'waiting',
        attempts: 0,
        maxAttempts: 3,
        createdAt: new Date(baseMs - 12 * 86_400_000).toISOString(),
        latencyMs: 180,
      },
      {
        id: 'job-old-45d',
        queueName: 'vector-embedding',
        taskType: 'embed',
        payloadSummary: 'Historical job beyond 30d',
        status: 'completed',
        attempts: 1,
        maxAttempts: 3,
        createdAt: new Date(baseMs - 45 * 86_400_000).toISOString(),
        latencyMs: 210,
      },
    ];

    render(
      <AdminTaskQueueView
        jobs={timedJobs}
        onRetryJob={vi.fn()}
        onRetryAllDlq={vi.fn()}
        onClearCompleted={vi.fn()}
      />
    );

    const rows = () => within(screen.getByTestId('task-queue-rows'));

    // Default range is 30d: excludes 45d old job, shows trend chart & delta
    expect(screen.getByTestId('task-queue-trend-chart')).toBeTruthy();
    expect(screen.getByTestId('queue-trend-delta-completed')).toBeTruthy();
    expect(rows().getByText('job-recent-2h')).toBeTruthy();
    expect(rows().getByText('job-mid-12d')).toBeTruthy();
    expect(rows().queryByText('job-old-45d')).toBeNull();

    // Switch to 24h: only the latest job remains in range
    fireEvent.click(screen.getByTestId('queue-range-24h'));
    expect(rows().getByText('job-recent-2h')).toBeTruthy();
    expect(rows().queryByText('job-prev-day')).toBeNull();
    expect(rows().queryByText('job-mid-12d')).toBeNull();

    // Switch to 7d: includes 2h and ~40h job, excludes 12d job
    fireEvent.click(screen.getByTestId('queue-range-7d'));
    expect(rows().getByText('job-recent-2h')).toBeTruthy();
    expect(rows().getByText('job-prev-day')).toBeTruthy();
    expect(rows().queryByText('job-mid-12d')).toBeNull();

    // Switch to All: includes historical 45d job and hides period delta
    fireEvent.click(screen.getByTestId('queue-range-all'));
    expect(rows().getByText('job-old-45d')).toBeTruthy();
    expect(screen.queryByTestId('task-queue-trend-chart')).toBeNull();
  });
});
