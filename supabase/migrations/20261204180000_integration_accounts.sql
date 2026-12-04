-- ============================================================================
-- Migration: 20261204180000_integration_accounts.sql
-- Description: Universal Account Registry (Admin Control Tower Phase 1).
--              Multiple accounts per external platform (GitHub, Render, Cloudflare, ...),
--              each with its own permission tier (read / write / destructive) and live
--              verification state (identity, scopes, expiry, revoked). Tokens live encrypted
--              in Supabase Vault; SECURITY DEFINER RPCs (service_role only) save, delete
--              and decrypt them for the private edge gateway. The browser never sees a token.
-- Consumer: private supremeai edge-gateway `src/lib/integrationRegistry.ts`.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.integration_accounts (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Platform ids come from the gateway's adapter registry, so no hardcoded list here.
    platform          text NOT NULL CHECK (platform ~ '^[a-z][a-z0-9-]{1,39}$'),
    label             text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 60),
    permission_tier   text NOT NULL DEFAULT 'read' CHECK (permission_tier IN ('read', 'write', 'destructive')),
    enabled           boolean NOT NULL DEFAULT true,
    secret_id         uuid NOT NULL,
    secret_hint       text CHECK (char_length(secret_hint) <= 12),
    identity          text CHECK (char_length(identity) <= 200),
    scopes            text[] NOT NULL DEFAULT '{}',
    expires_at        timestamptz,
    last_status       text NOT NULL DEFAULT 'untested'
                      CHECK (last_status IN ('active', 'expiring', 'expired', 'revoked', 'error', 'untested')),
    last_error        text CHECK (char_length(last_error) <= 500),
    last_verified_at  timestamptz,
    created_by        text,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (platform, label)
);
CREATE INDEX IF NOT EXISTS integration_accounts_platform_idx ON public.integration_accounts (platform);

ALTER TABLE public.integration_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_accounts FROM anon, authenticated;

-- New account (p_id NULL) requires a secret; update keeps the secret unless a new one is given.
CREATE OR REPLACE FUNCTION public.integration_account_save(
    p_id           uuid,
    p_platform     text,
    p_label        text,
    p_tier         text,
    p_enabled      boolean,
    p_secret       text,
    p_secret_hint  text,
    p_actor        text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_id uuid;
    v_secret uuid;
    v_has_secret boolean := p_secret IS NOT NULL AND char_length(p_secret) > 0;
BEGIN
    IF p_id IS NULL THEN
        IF NOT v_has_secret THEN
            RAISE EXCEPTION 'secret is required for a new integration account';
        END IF;
        v_secret := vault.create_secret(
            p_secret, 'integration_account_' || gen_random_uuid()::text, 'SupremeAI integration account token'
        );
        INSERT INTO public.integration_accounts
            (platform, label, permission_tier, enabled, secret_id, secret_hint, created_by)
        VALUES
            (p_platform, p_label, COALESCE(p_tier, 'read'), COALESCE(p_enabled, true), v_secret, p_secret_hint, p_actor)
        RETURNING id INTO v_id;
        RETURN v_id;
    END IF;

    SELECT secret_id INTO v_secret FROM public.integration_accounts WHERE id = p_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'integration account not found';
    END IF;
    IF v_has_secret THEN
        PERFORM vault.update_secret(v_secret, p_secret);
    END IF;
    UPDATE public.integration_accounts SET
        label           = COALESCE(p_label, label),
        permission_tier = COALESCE(p_tier, permission_tier),
        enabled         = COALESCE(p_enabled, enabled),
        secret_hint     = CASE WHEN v_has_secret THEN p_secret_hint ELSE secret_hint END,
        last_status     = CASE WHEN v_has_secret THEN 'untested' ELSE last_status END,
        updated_at      = now()
    WHERE id = p_id
    RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.integration_account_delete(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_secret uuid;
BEGIN
    DELETE FROM public.integration_accounts WHERE id = p_id RETURNING secret_id INTO v_secret;
    IF v_secret IS NULL THEN
        RETURN false;
    END IF;
    DELETE FROM vault.secrets WHERE id = v_secret;
    RETURN true;
END;
$$;

-- Decrypted token for one account (verification, search, account-scoped actions).
CREATE OR REPLACE FUNCTION public.integration_account_secret(p_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT d.decrypted_secret
    FROM public.integration_accounts a
    JOIN vault.decrypted_secrets d ON d.id = a.secret_id
    WHERE a.id = p_id;
$$;

REVOKE ALL ON FUNCTION public.integration_account_save(uuid, text, text, text, boolean, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.integration_account_delete(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.integration_account_secret(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.integration_account_save(uuid, text, text, text, boolean, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.integration_account_delete(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.integration_account_secret(uuid) TO service_role;
