-- Edit Finished Match: Force-merge identity fields
-- Run this in Supabase SQL Editor. Safe to re-run.
-- This migration updates the edit_finished_match function to:
-- 1. Force-merge old matchId, ownerId, scorerTokenHash into new_config
-- 2. Only reject when client sends a DIFFERENT non-null value for these fields

BEGIN;

-- ============================================================================
-- UPDATE: edit_finished_match - force-merge identity fields
-- ============================================================================
create or replace function public.edit_finished_match(
  p_match_id uuid,
  p_new_config jsonb,
  p_new_events jsonb,
  p_reason text,
  p_expected_updated_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_old_config jsonb;
  v_old_events jsonb;
  v_is_admin boolean;
  v_is_owner boolean;
  v_current_updated_at timestamptz;
  v_merged_config jsonb;
begin
  -- 1. Authorization: only signed-in owner or admin
  v_is_admin := (auth.jwt() ->> 'email') = public.admin_email();
  v_is_owner := public.is_match_owner(p_match_id);

  if not (v_is_admin or v_is_owner) then
    raise exception 'FORBIDDEN: only match owner or admin can edit finished matches'
      using errcode = '42501';
  end if;

  -- 2. Validate match exists, is finished, and fetch current updated_at for optimistic locking
  select config, events, updated_at
  into v_old_config, v_old_events, v_current_updated_at
  from public.matches
  where id = p_match_id
  for update;  -- row lock to prevent concurrent edits

  if v_old_config is null then
    raise exception 'NOT_FOUND: match does not exist'
      using errcode = 'P0002';
  end if;

  if v_current_updated_at is distinct from p_expected_updated_at then
    raise exception 'STALE_VERSION: match was modified by another request; reload and retry'
      using errcode = '55000';
  end if;

  if not public.is_match_finished(p_match_id) then
    raise exception 'PRECONDITION_FAILED: match is not finished; use normal scoring API'
      using errcode = '55000';
  end if;

  if p_reason is null or trim(p_reason) = '' then
    raise exception 'INVALID_ARGUMENT: reason is required'
      using errcode = '22023';
  end if;

  -- 3. Validate new_events is an array with reasonable size cap (e.g., 10000 events)
  if jsonb_typeof(p_new_events) <> 'array' then
    raise exception 'INVALID_ARGUMENT: new_events must be a JSON array'
      using errcode = '22023';
  end if;
  if jsonb_array_length(p_new_events) > 10000 then
    raise exception 'INVALID_ARGUMENT: new_events exceeds maximum size (10000)'
      using errcode = '22023';
  end if;

  -- 4. Validate new_config is an object with reasonable size cap
  if jsonb_typeof(p_new_config) <> 'object' then
    raise exception 'INVALID_ARGUMENT: new_config must be a JSON object'
      using errcode = '22023';
  end if;
  if octet_length(p_new_config::text) > 100000 then
    raise exception 'INVALID_ARGUMENT: new_config exceeds maximum size (100KB)'
      using errcode = '22023';
  end if;

  -- 5. Check identity fields: reject only if client sends DIFFERENT non-null value
  -- Force-merge old identity fields into new config regardless
  if (p_new_config->>'matchId') is not null and (p_new_config->>'matchId') <> (v_old_config->>'matchId') then
    raise exception 'INVALID_ARGUMENT: matchId cannot be changed'
      using errcode = '22023';
  end if;
  if (p_new_config->>'ownerId') is not null and (p_new_config->>'ownerId') <> (v_old_config->>'ownerId') then
    raise exception 'INVALID_ARGUMENT: ownerId cannot be changed'
      using errcode = '22023';
  end if;
  if (p_new_config->>'scorerTokenHash') is not null and (p_new_config->>'scorerTokenHash') <> (v_old_config->>'scorerTokenHash') then
    raise exception 'INVALID_ARGUMENT: scorerTokenHash cannot be changed'
      using errcode = '22023';
  end if;

  -- 6. Force-merge identity fields from old config into new config
  v_merged_config := p_new_config
    || jsonb_build_object('matchId', v_old_config->>'matchId')
    || jsonb_build_object('ownerId', v_old_config->>'ownerId')
    || jsonb_build_object('scorerTokenHash', v_old_config->>'scorerTokenHash');

  -- 7. Set transaction-local flag so the BEFORE UPDATE trigger allows this write
  perform set_config('app.edit_finished_match', p_match_id::text, true);

  -- 8. Insert audit record (append-only, no client access)
  insert into public.match_edit_history (match_id, edited_by, old_config, old_events, reason)
  values (p_match_id, auth.uid(), v_old_config, v_old_events, trim(p_reason));

  -- 9. Update the match with merged config
  update public.matches
  set config = v_merged_config,
      events = p_new_events,
      updated_at = now()
  where id = p_match_id;
end;
$$;

revoke execute on function public.edit_finished_match(uuid, jsonb, jsonb, text, timestamptz) from public, anon;
grant execute on function public.edit_finished_match(uuid, jsonb, jsonb, text, timestamptz) to authenticated;

COMMIT;

-- ============================================================================
-- ROLLBACK
-- ============================================================================
/*
-- To rollback, run in order:
BEGIN;

DROP FUNCTION IF EXISTS public.edit_finished_match(uuid, jsonb, jsonb, text, timestamptz);

-- Restore original function from 20261124065721_match_edit_history.sql
CREATE OR REPLACE FUNCTION public.edit_finished_match(
  p_match_id uuid,
  p_new_config jsonb,
  p_new_events jsonb,
  p_reason text,
  p_expected_updated_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_old_config jsonb;
  v_old_events jsonb;
  v_is_admin boolean;
  v_is_owner boolean;
  v_current_updated_at timestamptz;
BEGIN
  v_is_admin := (auth.jwt() ->> 'email') = public.admin_email();
  v_is_owner := public.is_match_owner(p_match_id);

  IF NOT (v_is_admin OR v_is_owner) THEN
    RAISE EXCEPTION 'FORBIDDEN: only match owner or admin can edit finished matches'
      USING ERRCODE = '42501';
  END IF;

  SELECT config, events, updated_at
  INTO v_old_config, v_old_events, v_current_updated_at
  FROM public.matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF v_old_config IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: match does not exist'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_current_updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'STALE_VERSION: match was modified by another request; reload and retry'
      USING ERRCODE = '55000';
  END IF;

  IF NOT public.is_match_finished(p_match_id) THEN
    RAISE EXCEPTION 'PRECONDITION_FAILED: match is not finished; use normal scoring API'
      USING ERRCODE = '55000';
  END IF;

  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RAISE EXCEPTION 'INVALID_ARGUMENT: reason is required'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_new_events) <> 'array' THEN
    RAISE EXCEPTION 'INVALID_ARGUMENT: new_events must be a JSON array'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_new_events) > 10000 THEN
    RAISE EXCEPTION 'INVALID_ARGUMENT: new_events exceeds maximum size (10000)'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_new_config) <> 'object' THEN
    RAISE EXCEPTION 'INVALID_ARGUMENT: new_config must be a JSON object'
      USING ERRCODE = '22023';
  END IF;
  IF octet_length(p_new_config::text) > 100000 THEN
    RAISE EXCEPTION 'INVALID_ARGUMENT: new_config exceeds maximum size (100KB)'
      USING ERRCODE = '22023';
  END IF;

  -- Original strict checks (reject even if null/missing)
  IF (p_new_config->>'matchId') IS DISTINCT FROM (v_old_config->>'matchId') THEN
    RAISE EXCEPTION 'INVALID_ARGUMENT: matchId cannot be changed'
      USING ERRCODE = '22023';
  END IF;
  IF (p_new_config->>'ownerId') IS DISTINCT FROM (v_old_config->>'ownerId') THEN
    RAISE EXCEPTION 'INVALID_ARGUMENT: ownerId cannot be changed'
      USING ERRCODE = '22023';
  END IF;
  IF (p_new_config->>'scorerTokenHash') IS DISTINCT FROM (v_old_config->>'scorerTokenHash') THEN
    RAISE EXCEPTION 'INVALID_ARGUMENT: scorerTokenHash cannot be changed'
      USING ERRCODE = '22023';
  END IF;

  PERFORM set_config('app.edit_finished_match', p_match_id::text, true);

  INSERT INTO public.match_edit_history (match_id, edited_by, old_config, old_events, reason)
  VALUES (p_match_id, auth.uid(), v_old_config, v_old_events, trim(p_reason));

  UPDATE public.matches
  SET config = p_new_config,
      events = p_new_events,
      updated_at = now()
  WHERE id = p_match_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.edit_finished_match(uuid, jsonb, jsonb, text, timestamptz) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.edit_finished_match(uuid, jsonb, jsonb, text, timestamptz) TO authenticated;

COMMIT;
*/