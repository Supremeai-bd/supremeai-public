-- ============================================================================
-- Migration: 20261129233000_admin_incidents.sql
-- Description: Admin Incident Lifecycle Management (Open, Acknowledged, Mitigated, Resolved)
--              with JSONB audit timeline and strict service_role-only RLS posture.
-- Target: SupremeAI SG Prod (xtvkltzmberxekoamala)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.admin_incidents (
    id                text PRIMARY KEY CHECK (char_length(id) BETWEEN 3 AND 80),
    title             text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    description       text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
    status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'mitigated', 'resolved')),
    severity          text NOT NULL DEFAULT 'high' CHECK (severity IN ('critical', 'high', 'medium', 'low')),
    service           text NOT NULL DEFAULT 'platform' CHECK (char_length(service) BETWEEN 1 AND 80),
    assignee          text CHECK (assignee IS NULL OR char_length(assignee) <= 120),
    source_alert_id   text CHECK (source_alert_id IS NULL OR char_length(source_alert_id) <= 120),
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    acknowledged_at   timestamptz,
    acknowledged_by   text,
    mitigated_at      timestamptz,
    mitigated_by      text,
    resolved_at       timestamptz,
    resolved_by       text,
    resolution_notes  text CHECK (resolution_notes IS NULL OR char_length(resolution_notes) <= 2000),
    timeline          jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS admin_incidents_updated_idx
    ON public.admin_incidents (updated_at DESC);

CREATE INDEX IF NOT EXISTS admin_incidents_status_severity_idx
    ON public.admin_incidents (status, severity, updated_at DESC);

ALTER TABLE public.admin_incidents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_incidents FROM anon, authenticated;
GRANT ALL ON public.admin_incidents TO service_role;
