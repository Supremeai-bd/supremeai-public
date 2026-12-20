-- Device authorization requests for the SupremeAI VS Code extension.
-- A short-lived encrypted browser bearer is retained only until the extension
-- exchanges the approved grant for a least-scope Gateway API key.
CREATE TABLE IF NOT EXISTS public.vscode_device_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_code_hash text NOT NULL UNIQUE CHECK (device_code_hash ~ '^[0-9a-f]{64}$'),
  user_code text NOT NULL UNIQUE CHECK (user_code ~ '^[2-9A-HJ-NP-Z]{8}$'),
  device_name text NOT NULL CHECK (char_length(device_name) BETWEEN 1 AND 100),
  scopes text[] NOT NULL CHECK (
    cardinality(scopes) BETWEEN 1 AND 3 AND
    scopes <@ ARRAY['chat:write', 'models:read', 'agents:invoke']::text[]
  ),
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'denied', 'issuing', 'consumed', 'expired', 'failed')
  ),
  approved_user_id text,
  approved_email text,
  credential_ciphertext text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (expires_at > created_at),
  CHECK (
    (status = 'approved' AND credential_ciphertext IS NOT NULL AND approved_user_id IS NOT NULL)
    OR status <> 'approved'
  )
);

CREATE INDEX IF NOT EXISTS vscode_device_grants_pending_expiry_idx
  ON public.vscode_device_grants (expires_at)
  WHERE status IN ('pending', 'approved', 'issuing');

ALTER TABLE public.vscode_device_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vscode_device_grants FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vscode_device_grants TO service_role;

COMMENT ON TABLE public.vscode_device_grants IS
  'Short-lived OAuth device grants for SupremeAI VS Code. Access only through the audited server-side device authorization API.';
