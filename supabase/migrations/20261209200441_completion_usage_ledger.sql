-- ═══════════════════════════════════════════════════════════════════════════
-- Phase 0 → 1, Step 1: completion_usage ledger
--
-- বাংলা মন্তব্য: `tokenUsage` প্রতিটা completion-এ আগেই মাপা হচ্ছিল, তারপর ফেলে দেওয়া হচ্ছিল
-- (src/server/chatNodeBackend.ts-এ `latestUsage` / `tokenUsage`)। ফলে খরচ, tier-wise তুলনা
-- আর ভবিষ্যতের fine-tune-এর খরচ — কিছুই হিসাব করা যেত না। এই টেবিল সেটাই ধরে রাখে।
--
-- নকশার সিদ্ধান্ত:
--  * টোকেন অজানা হলে NULL, কখনো 0 নয় — এখানে ডিফল্ট বসানো হয়নি, কারণ 0 একটা পরিমাপ।
--  * একটি row = একটি Node-side provider attempt; vision cascade-এর retry আলাদা row।
--    request_id + attempt_index এক user request-এর retries/critic call একত্রে চেনায়।
--  * requested_brand আর served_engine আলাদা কলাম: "কোন brand চাওয়া হলো" বনাম "কী সত্যিই
--    উত্তর দিল" — G2/G6 fix-এর পুরো বিন্দুটা এখানে ডেটায় ধরা থাকে।
--  * ব্যর্থ provider attempt-ও রাখা হয় (`outcome = 'error:<class>'`), নাহলে attempt rate
--    বানানো যায় না।
--  * RLS on, anon/authenticated-এর সব অধিকার কেড়ে নেওয়া — এটা operator/analytics ডেটা,
--    কোনো ক্লায়েন্টের পড়ার/লেখার জিনিস নয়। ইনসার্ট হয় service_role দিয়ে (backend)।
--  * 90 দিন রিটেনশন: খরচ-বিশ্লেষণ মাসিক হলে 90 দিন যথেষ্ট, আর টেবিল ফুলে না ওঠে।
--
-- Supabase migration history: 20261209200441_completion_usage_ledger (applied 2026-12-09
-- to project supremeai-sg-prod / xtvkltzmberxekoamala). Table, function, grants, and cron
-- schedule were confirmed after apply. A transaction-scoped SQL INSERT as service_role was
-- smoke-tested and rolled back. As service_role, the retention function was tested against one
-- synthetic 91-day-old row inside a transaction, asserted to prune it, and rolled back with zero residue.
-- The scheduled cron execution and live PostgREST HTTP adapter were not exercised.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.completion_usage (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id       uuid NOT NULL DEFAULT gen_random_uuid(),
  attempt_index    integer NOT NULL DEFAULT 1,
  attempt_kind     text NOT NULL DEFAULT 'completion',
  created_at       timestamptz NOT NULL DEFAULT now(),
  user_id          text,
  conversation_id  text,
  tier             text,
  requested_brand  text NOT NULL,
  served_engine    text NOT NULL,
  prompt_tokens    integer,
  candidate_tokens integer,
  thought_tokens   integer,
  first_token_ms   integer,
  total_ms         integer,
  outcome          text NOT NULL DEFAULT 'ok',
  CONSTRAINT completion_usage_attempt_index_positive
    CHECK (attempt_index > 0),
  CONSTRAINT completion_usage_attempt_kind_length
    CHECK (length(attempt_kind) BETWEEN 1 AND 64),
  CONSTRAINT completion_usage_prompt_tokens_non_negative
    CHECK (prompt_tokens IS NULL OR prompt_tokens >= 0),
  CONSTRAINT completion_usage_candidate_tokens_non_negative
    CHECK (candidate_tokens IS NULL OR candidate_tokens >= 0),
  CONSTRAINT completion_usage_thought_tokens_non_negative
    CHECK (thought_tokens IS NULL OR thought_tokens >= 0),
  CONSTRAINT completion_usage_first_token_ms_non_negative
    CHECK (first_token_ms IS NULL OR first_token_ms >= 0),
  CONSTRAINT completion_usage_total_ms_non_negative
    CHECK (total_ms IS NULL OR total_ms >= 0)
);

-- সবচেয়ে বেশি ব্যবহৃত প্রশ্ন: "গত ৩০ দিনে প্রতি brand/engine-এ কত টোকেন?"
CREATE UNIQUE INDEX IF NOT EXISTS completion_usage_request_attempt_idx
  ON public.completion_usage (request_id, attempt_index);

CREATE INDEX IF NOT EXISTS completion_usage_created_at_idx
  ON public.completion_usage (created_at DESC);

CREATE INDEX IF NOT EXISTS completion_usage_brand_engine_idx
  ON public.completion_usage (requested_brand, served_engine, created_at DESC);

ALTER TABLE public.completion_usage ENABLE ROW LEVEL SECURITY;

-- ক্লায়েন্ট কখনো পড়বে/লিখবে না। পলিসি নেই = deny all; তারপরও স্পষ্ট করে revoke।
-- Node service-role কেবল insert করে; retention DELETE করে SECURITY DEFINER function।
REVOKE ALL ON public.completion_usage FROM PUBLIC, anon, authenticated;
GRANT INSERT ON public.completion_usage TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- রিটেনশন: ৯০ দিনের পুরনো row মুছে ফেলা। SECURITY DEFINER + pinned search_path
-- (একই প্যাটার্ন যা 20261128044222-এ retention RPC-গুলোর জন্য 적용 করা হয়েছে)।
-- ═══════════════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.prune_completion_usage(retention_days integer DEFAULT 90)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    cutoff timestamptz := now() - make_interval(days => greatest(retention_days, 1));
    n integer;
BEGIN
    DELETE FROM public.completion_usage WHERE created_at < cutoff;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END;
$function$;

REVOKE ALL ON FUNCTION public.prune_completion_usage(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_completion_usage(integer) TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- দৈনিক রিটেনশন জব — Supabase migration role-এর মাধ্যমে pg_cron চালু করে schedule idempotent রাখা।
-- ═══════════════════════════════════════════════════════════════════════════
CREATE EXTENSION IF NOT EXISTS pg_cron;

SELECT cron.unschedule(jobid)
FROM cron.job
WHERE jobname = 'completion_usage_retention_90d';

SELECT cron.schedule(
  'completion_usage_retention_90d',
  '23 3 * * *',
  $cron$SELECT public.prune_completion_usage(90)$cron$
);
