-- ============================================================================
-- Migration: 20261129234500_admin_governance_rpcs.sql
-- Description: Admin Governance RPCs for AI Decision Candidate promotion,
--              Storage/Retention telemetry, and pg_cron job control.
--              All SECURITY DEFINER functions use empty search_path and
--              strictly restrict EXECUTE to service_role only.
-- Target: SupremeAI SG Prod (xtvkltzmberxekoamala)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_promote_decision_candidate(
    p_candidate_id bigint,
    p_actor text,
    p_task_family text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_cand public.ai_decision_candidates%ROWTYPE;
    v_family text;
    v_pattern jsonb;
    v_mem_id bigint;
    v_actor text := COALESCE(NULLIF(btrim(p_actor), ''), 'admin');
BEGIN
    SELECT * INTO v_cand
    FROM public.ai_decision_candidates
    WHERE id = p_candidate_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Candidate % not found', p_candidate_id;
    END IF;

    v_family := COALESCE(
        NULLIF(btrim(p_task_family), ''),
        NULLIF(btrim(v_cand.record_json #>> '{reasoning_pattern,task_family}'), ''),
        NULLIF(btrim(v_cand.task_type), ''),
        'decision'
    );

    v_pattern := COALESCE(
        v_cand.record_json -> 'reasoning_pattern',
        jsonb_build_object(
            'task_family', v_family,
            'approach', v_cand.reason,
            'steps', jsonb_build_array(v_cand.decision)
        )
    );

    INSERT INTO public.ai_verified_memories (
        candidate_id,
        task_family,
        decision,
        reasoning_pattern,
        promoted_by,
        record_sha256
    )
    VALUES (
        v_cand.id,
        v_family,
        v_cand.decision,
        v_pattern,
        v_actor,
        v_cand.record_sha256
    )
    ON CONFLICT (record_sha256) DO UPDATE SET
        candidate_id = EXCLUDED.candidate_id,
        task_family = EXCLUDED.task_family,
        decision = EXCLUDED.decision,
        reasoning_pattern = EXCLUDED.reasoning_pattern,
        promoted_by = EXCLUDED.promoted_by
    RETURNING id INTO v_mem_id;

    UPDATE public.ai_decision_candidates
    SET status = 'promoted',
        ai_reviewed_by = v_actor
    WHERE id = p_candidate_id;

    RETURN jsonb_build_object(
        'candidate_id', v_cand.id,
        'memory_id', v_mem_id,
        'status', 'promoted',
        'promoted_by', v_actor,
        'task_family', v_family
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_storage_and_cron_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_tables jsonb;
    v_jobs jsonb;
BEGIN
    SELECT jsonb_agg(row_to_json(t)) INTO v_tables
    FROM (
        SELECT
            tbl AS table_name,
            pg_total_relation_size(('public.' || tbl)::regclass) AS bytes,
            pg_size_pretty(pg_total_relation_size(('public.' || tbl)::regclass)) AS pretty_size
        FROM unnest(ARRAY[
            'evolution_logs',
            'improvement_proposals',
            'ai_decision_candidates',
            'ai_verified_memories',
            'audit_logs_default',
            'admin_incidents',
            'system_incidents'
        ]) AS tbl
        WHERE to_regclass('public.' || tbl) IS NOT NULL
        ORDER BY pg_total_relation_size(('public.' || tbl)::regclass) DESC
    ) t;

    SELECT COALESCE(jsonb_agg(row_to_json(j)), '[]'::jsonb) INTO v_jobs
    FROM (
        SELECT jobid, jobname, schedule, active, command
        FROM cron.job
        ORDER BY jobid
    ) j;

    RETURN jsonb_build_object(
        'total_db_bytes', pg_database_size(current_database()),
        'total_db_pretty', pg_size_pretty(pg_database_size(current_database())),
        'evolution_logs_count', (SELECT count(*) FROM public.evolution_logs),
        'pending_proposals_count', (SELECT count(*) FROM public.improvement_proposals WHERE status = 'PROPOSED'),
        'pending_decisions_count', (SELECT count(*) FROM public.ai_decision_candidates WHERE status = 'pending_verification'),
        'verified_memories_count', (SELECT count(*) FROM public.ai_verified_memories),
        'tables', COALESCE(v_tables, '[]'::jsonb),
        'cron_jobs', v_jobs
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_cron_job(
    p_jobid bigint,
    p_active boolean DEFAULT NULL,
    p_schedule text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_job record;
BEGIN
    IF p_schedule IS NOT NULL AND char_length(btrim(p_schedule)) NOT BETWEEN 5 AND 80 THEN
        RAISE EXCEPTION 'Invalid cron schedule expression';
    END IF;

    PERFORM cron.alter_job(
        job_id := p_jobid,
        schedule := NULLIF(btrim(p_schedule), ''),
        active := p_active
    );

    SELECT jobid, jobname, schedule, active, command
    INTO v_job
    FROM cron.job
    WHERE jobid = p_jobid;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Cron job % not found', p_jobid;
    END IF;

    RETURN row_to_json(v_job)::jsonb;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_promote_decision_candidate(bigint, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_storage_and_cron_overview() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_update_cron_job(bigint, boolean, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.admin_promote_decision_candidate(bigint, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_storage_and_cron_overview() TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_cron_job(bigint, boolean, text) TO service_role;
