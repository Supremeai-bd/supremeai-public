import { describe, expect, it } from 'vitest';
import { createIncidentStore } from '../../../api/routes/adminIncidents';

describe('createIncidentStore — Admin Incident Lifecycle', () => {
  it('creates an open incident and transitions through acknowledged -> mitigated -> resolved', () => {
    const store = createIncidentStore();
    const created = store.create(
      {
        title: 'Supabase pool exhaustion',
        description: 'Connection queue saturated',
        severity: 'critical',
        service: 'supabase-db',
        assignee: 'sre-lead',
      },
      'admin@supremeai.dev'
    );

    expect(created.status).toBe('open');
    expect(created.severity).toBe('critical');
    expect(created.timeline).toHaveLength(1);
    expect(created.timeline[0].action).toBe('created');

    const acked = store.update(created.id, { status: 'acknowledged' }, 'admin@supremeai.dev');
    expect(acked?.status).toBe('acknowledged');
    expect(acked?.acknowledgedAt).toBeTruthy();

    const mitigated = store.update(
      created.id,
      { status: 'mitigated', note: 'Increased pooler limit' },
      'admin@supremeai.dev'
    );
    expect(mitigated?.status).toBe('mitigated');
    expect(mitigated?.mitigatedAt).toBeTruthy();
    expect(mitigated?.timeline[0].note).toBe('Increased pooler limit');

    const resolved = store.update(created.id, { status: 'resolved' }, 'admin@supremeai.dev');
    expect(resolved?.status).toBe('resolved');
    expect(resolved?.resolvedAt).toBeTruthy();
    expect(resolved?.timeline).toHaveLength(4);

    const reopened = store.update(
      created.id,
      { status: 'open', severity: 'high' },
      'admin@supremeai.dev'
    );
    expect(reopened?.status).toBe('open');
    expect(reopened?.severity).toBe('high');
    expect(reopened?.resolvedAt).toBeNull();
  });

  it('removes an incident cleanly', () => {
    const store = createIncidentStore();
    const inc = store.create({ title: 'Test outage', severity: 'low' }, 'admin');
    expect(store.list()).toHaveLength(1);
    expect(store.remove(inc.id)?.id).toBe(inc.id);
    expect(store.list()).toHaveLength(0);
    expect(store.remove('missing')).toBeNull();
  });
});
