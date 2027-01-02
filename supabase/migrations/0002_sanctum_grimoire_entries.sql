-- Witchr Sanctum: Account-Owned Cloud Grimoire Persistence (Hardened Final)
--
-- Security & Concurrency Design:
-- 1. Support 'daily', 'three-card', and 'working' records with full JSONB payload preservation.
-- 2. Require opaque 64-character lowercase hex entry_id values verified server-side to match
--    SHA-256(payload->>'id') via pgcrypto (extensions.digest), so legacy working IDs containing
--    personal intention text are never stored as keys or tombstones.
-- 3. Strict owner-only RLS (ENABLE + FORCE). Direct INSERT/UPDATE/DELETE revoked from PUBLIC, anon,
--    and authenticated. Authenticated users retain owner-only SELECT access only.
-- 4. All mutations go exclusively through SECURITY DEFINER RPCs (owned by the migration role,
--    typically postgres in Supabase) that derive ownership strictly from auth.uid(), use a locked
--    search_path (pg_catalog, public, extensions, pg_temp), and perform NULL-safe validation on
--    required/optional JSONB fields matching lib/sanctum/storage.ts types (plus legacy compatibility).
-- 5. Per-account transaction-level advisory lock (pg_advisory_xact_lock) serializes save, delete,
--    and clear operations to prevent concurrent import/delete resurrection races.
-- 6. Save/import requires p_expected_clear_generation, verified AFTER acquiring the account lock.
--    sanctum_clear_grimoire() records a server-side clock_timestamp() AFTER acquiring the lock.
--    Combined with per-entry tombstones (no reading content), stale offline caches cannot resurrect
--    deleted or cleared entries even with client clock skew.
-- 7. Cascade deletes automatically when an auth.users account is deleted.
-- 8. Safe to re-run idempotently without destroying existing records.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ============================================================================
-- 1. GRIMOIRE ENTRIES TABLE (Owner-only SELECT; RPC-only mutations)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sanctum_grimoire_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entry_id CHAR(64) NOT NULL CHECK (entry_id ~ '^[a-f0-9]{64}$'),
  entry_type VARCHAR(20) NOT NULL CHECK (entry_type IN ('daily', 'three-card', 'working')),
  local_date DATE NOT NULL,
  entry_created_at TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_sanctum_grimoire_user_entry UNIQUE (user_id, entry_id)
);

CREATE INDEX IF NOT EXISTS idx_sanctum_grimoire_entries_user_created
  ON public.sanctum_grimoire_entries (user_id, entry_created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_sanctum_grimoire_entries_user_type_created
  ON public.sanctum_grimoire_entries (user_id, entry_type, entry_created_at DESC, id DESC);

ALTER TABLE public.sanctum_grimoire_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sanctum_grimoire_entries FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sanctum_grimoire_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sanctum_grimoire_entries TO authenticated;
GRANT ALL ON TABLE public.sanctum_grimoire_entries TO service_role;

DROP POLICY IF EXISTS "Users can read own grimoire entries" ON public.sanctum_grimoire_entries;
DROP POLICY IF EXISTS "Users can insert own grimoire entries" ON public.sanctum_grimoire_entries;
DROP POLICY IF EXISTS "Users can update own grimoire entries" ON public.sanctum_grimoire_entries;
DROP POLICY IF EXISTS "Users can delete own grimoire entries" ON public.sanctum_grimoire_entries;

CREATE POLICY "Users can read own grimoire entries"
  ON public.sanctum_grimoire_entries
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- ============================================================================
-- 2. DELETION TOMBSTONES TABLE (No deleted reading content; RPC-only mutations)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sanctum_grimoire_tombstones (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entry_id CHAR(64) NOT NULL CHECK (entry_id ~ '^[a-f0-9]{64}$'),
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, entry_id)
);

CREATE INDEX IF NOT EXISTS idx_sanctum_grimoire_tombstones_user_deleted
  ON public.sanctum_grimoire_tombstones (user_id, deleted_at DESC);

ALTER TABLE public.sanctum_grimoire_tombstones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sanctum_grimoire_tombstones FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sanctum_grimoire_tombstones FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sanctum_grimoire_tombstones TO authenticated;
GRANT ALL ON TABLE public.sanctum_grimoire_tombstones TO service_role;

DROP POLICY IF EXISTS "Users can read own grimoire tombstones" ON public.sanctum_grimoire_tombstones;
DROP POLICY IF EXISTS "Users can insert own grimoire tombstones" ON public.sanctum_grimoire_tombstones;
DROP POLICY IF EXISTS "Users can delete own grimoire tombstones" ON public.sanctum_grimoire_tombstones;

CREATE POLICY "Users can read own grimoire tombstones"
  ON public.sanctum_grimoire_tombstones
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- ============================================================================
-- 3. ACCOUNT-LEVEL CLEAR STATE TABLE (Blocks stale offline cache after full clear)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sanctum_grimoire_account_state (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  cleared_at TIMESTAMPTZ,
  clear_generation INT NOT NULL DEFAULT 0 CHECK (clear_generation >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.sanctum_grimoire_account_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sanctum_grimoire_account_state FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.sanctum_grimoire_account_state FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sanctum_grimoire_account_state TO authenticated;
GRANT ALL ON TABLE public.sanctum_grimoire_account_state TO service_role;

DROP POLICY IF EXISTS "Users can read own grimoire account state" ON public.sanctum_grimoire_account_state;
CREATE POLICY "Users can read own grimoire account state"
  ON public.sanctum_grimoire_account_state
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- ============================================================================
-- 4. HELPER: PER-ACCOUNT TRANSACTION-LEVEL ADVISORY LOCK
-- ============================================================================
CREATE OR REPLACE FUNCTION public.sanctum_lock_grimoire_account(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('sanctum_grimoire:' || p_user_id::text, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sanctum_lock_grimoire_account(UUID) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 5. TRIGGER: DEFENSE-IN-DEPTH BLOCK ON DIRECT TOMBSTONED/CLEARED INSERTS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.sanctum_prevent_tombstoned_grimoire_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $$
DECLARE
  v_cleared_at TIMESTAMPTZ;
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.sanctum_grimoire_tombstones t
    WHERE t.user_id = NEW.user_id
      AND t.entry_id = NEW.entry_id
  ) THEN
    RAISE EXCEPTION 'Grimoire entry has been deleted and cannot be restored from stale cache.'
      USING ERRCODE = 'check_violation';
  END IF;

  SELECT s.cleared_at INTO v_cleared_at
  FROM public.sanctum_grimoire_account_state s
  WHERE s.user_id = NEW.user_id;

  IF v_cleared_at IS NOT NULL AND NEW.entry_created_at <= v_cleared_at THEN
    RAISE EXCEPTION 'Grimoire entry predates the last full clear and cannot be restored.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sanctum_prevent_tombstoned_grimoire_insert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_tombstoned_grimoire_insert ON public.sanctum_grimoire_entries;
CREATE TRIGGER trg_prevent_tombstoned_grimoire_insert
  BEFORE INSERT ON public.sanctum_grimoire_entries
  FOR EACH ROW
  EXECUTE FUNCTION public.sanctum_prevent_tombstoned_grimoire_insert();

-- ============================================================================
-- 6. RPC: SERIALIZED, NULL-SAFE, HASH-VERIFIED, CLEAR-GENERATION-CHECKED UPSERT
-- ============================================================================
DROP FUNCTION IF EXISTS public.sanctum_upsert_grimoire_entry(CHAR, VARCHAR, DATE, TIMESTAMPTZ, JSONB);
DROP FUNCTION IF EXISTS public.sanctum_upsert_grimoire_entry(CHAR, VARCHAR, DATE, TIMESTAMPTZ, JSONB, INT);

CREATE OR REPLACE FUNCTION public.sanctum_upsert_grimoire_entry(
  p_entry_id CHAR(64),
  p_entry_type VARCHAR(20),
  p_local_date DATE,
  p_entry_created_at TIMESTAMPTZ,
  p_payload JSONB,
  p_expected_clear_generation INT,
  p_expected_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $$
DECLARE
  v_user_id UUID;
  v_expected_entry_id CHAR(64);
  v_cleared_at TIMESTAMPTZ;
  v_current_generation INT;
BEGIN
  -- Derive ownership strictly from auth.uid(); never use p_expected_user_id as authorization
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'unauthenticated');
  END IF;

  -- Verify caller's expected account matches the authenticated session before any mutation
  IF p_expected_user_id IS NULL OR p_expected_user_id <> v_user_id THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'account_mismatch');
  END IF;

  -- Require explicit expected clear generation
  IF p_expected_clear_generation IS NULL OR p_expected_clear_generation < 0 THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_clear_generation');
  END IF;

  -- Validate opaque entry identifier (lowercase 64-char SHA-256 hex digest)
  IF p_entry_id IS NULL OR p_entry_id !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_entry_id');
  END IF;

  -- Validate entry type
  IF p_entry_type IS NULL OR p_entry_type NOT IN ('daily', 'three-card', 'working') THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_entry_type');
  END IF;

  -- Validate date bounds
  IF p_local_date IS NULL OR p_local_date < DATE '2020-01-01' OR p_local_date > (CURRENT_DATE + 2) THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_local_date');
  END IF;

  -- Validate creation timestamp bounds
  IF p_entry_created_at IS NULL
     OR p_entry_created_at < TIMESTAMPTZ '2020-01-01T00:00:00Z'
     OR p_entry_created_at > (pg_catalog.clock_timestamp() + INTERVAL '2 days') THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_entry_created_at');
  END IF;

  -- Validate JSONB object shape and bounded size (max 64 KB)
  IF p_payload IS NULL OR COALESCE(pg_catalog.jsonb_typeof(p_payload), 'missing') <> 'object' THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_payload');
  END IF;

  IF pg_catalog.octet_length(p_payload::text) > 65536 THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'payload_too_large');
  END IF;

  -- NULL-safe metadata consistency checks
  IF COALESCE(pg_catalog.jsonb_typeof(p_payload->'type'), 'missing') <> 'string'
     OR (p_payload->>'type') <> p_entry_type THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'payload_type_mismatch');
  END IF;

  IF COALESCE(pg_catalog.jsonb_typeof(p_payload->'localDate'), 'missing') <> 'string'
     OR (p_payload->>'localDate') <> pg_catalog.to_char(p_local_date, 'YYYY-MM-DD') THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'payload_date_mismatch');
  END IF;

  IF COALESCE(pg_catalog.jsonb_typeof(p_payload->'id'), 'missing') <> 'string'
     OR pg_catalog.length(pg_catalog.btrim(p_payload->>'id')) = 0
     OR pg_catalog.length(p_payload->>'id') > 256 THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_payload_id');
  END IF;

  IF COALESCE(pg_catalog.jsonb_typeof(p_payload->'timestamp'), 'missing') <> 'string'
     OR pg_catalog.length(pg_catalog.btrim(p_payload->>'timestamp')) = 0 THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_payload_timestamp');
  END IF;

  -- Verify opaque entry_id matches SHA-256(payload->>'id') in lowercase hex
  v_expected_entry_id := pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(p_payload->>'id', 'UTF8'), 'sha256'),
    'hex'
  );
  IF p_entry_id <> v_expected_entry_id THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'entry_id_mismatch');
  END IF;

  -- NULL-safe record shape validation matching lib/sanctum/storage.ts
  -- (while tolerating legitimate legacy variations)
  IF p_entry_type = 'daily' THEN
    IF COALESCE(pg_catalog.jsonb_typeof(p_payload->'cardId'), 'missing') <> 'string'
       OR pg_catalog.length(pg_catalog.btrim(p_payload->>'cardId')) = 0
       OR COALESCE(pg_catalog.jsonb_typeof(p_payload->'cardName'), 'missing') <> 'string'
       OR pg_catalog.length(pg_catalog.btrim(p_payload->>'cardName')) = 0
       OR COALESCE(pg_catalog.jsonb_typeof(p_payload->'interpretation'), 'missing') <> 'object' THEN
      RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_daily_payload');
    END IF;
    -- Optional/legacy-tolerated fields validated only if present and non-null
    IF p_payload ? 'shortKeywords'
       AND COALESCE(pg_catalog.jsonb_typeof(p_payload->'shortKeywords'), 'null') NOT IN ('array', 'null') THEN
      RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_daily_payload');
    END IF;
    IF p_payload ? 'cardNumber'
       AND COALESCE(pg_catalog.jsonb_typeof(p_payload->'cardNumber'), 'null') NOT IN ('number', 'null') THEN
      RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_daily_payload');
    END IF;
  ELSIF p_entry_type = 'three-card' THEN
    -- Accept canonical 'positions' object OR legacy 'cards' object/array
    IF COALESCE(pg_catalog.jsonb_typeof(p_payload->'positions'), 'missing') <> 'object'
       AND COALESCE(pg_catalog.jsonb_typeof(p_payload->'cards'), 'missing') NOT IN ('object', 'array') THEN
      RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_three_card_payload');
    END IF;
    IF COALESCE(pg_catalog.jsonb_typeof(p_payload->'positions'), 'missing') = 'object' THEN
      IF COALESCE(pg_catalog.jsonb_typeof(p_payload->'positions'->'situation'), 'missing') <> 'object'
         OR COALESCE(pg_catalog.jsonb_typeof(p_payload->'positions'->'challenge'), 'missing') <> 'object'
         OR COALESCE(pg_catalog.jsonb_typeof(p_payload->'positions'->'guidance'), 'missing') <> 'object' THEN
        RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_three_card_payload');
      END IF;
    END IF;
    IF COALESCE(pg_catalog.jsonb_typeof(p_payload->'combinedSynthesis'), 'missing') <> 'string'
       OR pg_catalog.length(pg_catalog.btrim(p_payload->>'combinedSynthesis')) = 0 THEN
      RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_three_card_payload');
    END IF;
  ELSIF p_entry_type = 'working' THEN
    IF COALESCE(pg_catalog.jsonb_typeof(p_payload->'title'), 'missing') <> 'string'
       OR pg_catalog.length(pg_catalog.btrim(p_payload->>'title')) = 0
       OR COALESCE(pg_catalog.jsonb_typeof(p_payload->'intention'), 'missing') <> 'string'
       OR pg_catalog.length(pg_catalog.btrim(p_payload->>'intention')) = 0
       OR COALESCE(pg_catalog.jsonb_typeof(p_payload->'ritualSteps'), 'missing') <> 'array' THEN
      RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_working_payload');
    END IF;
    IF p_payload ? 'ingredientReasons'
       AND COALESCE(pg_catalog.jsonb_typeof(p_payload->'ingredientReasons'), 'null') NOT IN ('array', 'null') THEN
      RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_working_payload');
    END IF;
    IF p_payload ? 'preparationSteps'
       AND COALESCE(pg_catalog.jsonb_typeof(p_payload->'preparationSteps'), 'null') NOT IN ('array', 'null') THEN
      RETURN jsonb_build_object('inserted', false, 'reason', 'invalid_working_payload');
    END IF;
  END IF;

  -- Serialize all Grimoire mutations for this account BEFORE reading clear state
  PERFORM public.sanctum_lock_grimoire_account(v_user_id);

  SELECT s.cleared_at, s.clear_generation
    INTO v_cleared_at, v_current_generation
  FROM public.sanctum_grimoire_account_state s
  WHERE s.user_id = v_user_id;

  v_current_generation := COALESCE(v_current_generation, 0);

  -- Reject stale clear generation regardless of client clock
  IF p_expected_clear_generation <> v_current_generation THEN
    RETURN jsonb_build_object(
      'inserted', false,
      'reason', 'stale_clear_generation',
      'currentClearGeneration', v_current_generation
    );
  END IF;

  -- Defense-in-depth server-side clear timestamp barrier
  IF v_cleared_at IS NOT NULL AND p_entry_created_at <= v_cleared_at THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'cleared_before');
  END IF;

  -- Enforce per-entry tombstone barrier
  IF EXISTS (
    SELECT 1
    FROM public.sanctum_grimoire_tombstones t
    WHERE t.user_id = v_user_id
      AND t.entry_id = p_entry_id
  ) THEN
    RETURN jsonb_build_object('inserted', false, 'reason', 'tombstoned');
  END IF;

  INSERT INTO public.sanctum_grimoire_entries (
    user_id,
    entry_id,
    entry_type,
    local_date,
    entry_created_at,
    payload
  )
  VALUES (
    v_user_id,
    p_entry_id,
    p_entry_type,
    p_local_date,
    p_entry_created_at,
    p_payload
  )
  ON CONFLICT (user_id, entry_id) DO NOTHING;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'inserted', true,
      'reason', 'inserted',
      'clearGeneration', v_current_generation
    );
  END IF;

  RETURN jsonb_build_object(
    'inserted', false,
    'reason', 'duplicate',
    'clearGeneration', v_current_generation
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sanctum_upsert_grimoire_entry(CHAR, VARCHAR, DATE, TIMESTAMPTZ, JSONB, INT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sanctum_upsert_grimoire_entry(CHAR, VARCHAR, DATE, TIMESTAMPTZ, JSONB, INT, UUID) TO authenticated;

-- ============================================================================
-- 7. RPC: SERIALIZED ATOMIC DELETE WITH TOMBSTONE
-- ============================================================================
DROP FUNCTION IF EXISTS public.sanctum_delete_grimoire_entry(CHAR);

CREATE OR REPLACE FUNCTION public.sanctum_delete_grimoire_entry(
  p_entry_id CHAR(64),
  p_expected_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $$
DECLARE
  v_user_id UUID;
  v_deleted BOOLEAN;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('deleted', false, 'tombstoned', false, 'reason', 'unauthenticated');
  END IF;

  IF p_expected_user_id IS NULL OR p_expected_user_id <> v_user_id THEN
    RETURN jsonb_build_object('deleted', false, 'tombstoned', false, 'reason', 'account_mismatch');
  END IF;

  IF p_entry_id IS NULL OR p_entry_id !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('deleted', false, 'tombstoned', false, 'reason', 'invalid_entry_id');
  END IF;

  PERFORM public.sanctum_lock_grimoire_account(v_user_id);

  INSERT INTO public.sanctum_grimoire_tombstones (user_id, entry_id, deleted_at)
  VALUES (v_user_id, p_entry_id, pg_catalog.clock_timestamp())
  ON CONFLICT (user_id, entry_id) DO UPDATE
    SET deleted_at = EXCLUDED.deleted_at;

  DELETE FROM public.sanctum_grimoire_entries
  WHERE user_id = v_user_id
    AND entry_id = p_entry_id;

  v_deleted := FOUND;

  RETURN jsonb_build_object('deleted', v_deleted, 'tombstoned', true);
END;
$$;

REVOKE ALL ON FUNCTION public.sanctum_delete_grimoire_entry(CHAR, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sanctum_delete_grimoire_entry(CHAR, UUID) TO authenticated;

-- ============================================================================
-- 8. RPC: SERIALIZED ATOMIC FULL CLEAR WITH SERVER CLOCK_TIMESTAMP() & GENERATION
-- ============================================================================
DROP FUNCTION IF EXISTS public.sanctum_clear_grimoire();

CREATE OR REPLACE FUNCTION public.sanctum_clear_grimoire(
  p_expected_user_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions, pg_temp
AS $$
DECLARE
  v_user_id UUID;
  v_cleared_count INT;
  v_cleared_at TIMESTAMPTZ;
  v_clear_generation INT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('clearedCount', 0, 'reason', 'unauthenticated');
  END IF;

  IF p_expected_user_id IS NULL OR p_expected_user_id <> v_user_id THEN
    RETURN jsonb_build_object('clearedCount', 0, 'reason', 'account_mismatch');
  END IF;

  -- Serialize FIRST, then capture authoritative server-side clear timestamp
  PERFORM public.sanctum_lock_grimoire_account(v_user_id);
  v_cleared_at := pg_catalog.clock_timestamp();

  INSERT INTO public.sanctum_grimoire_tombstones (user_id, entry_id, deleted_at)
  SELECT e.user_id, e.entry_id, v_cleared_at
  FROM public.sanctum_grimoire_entries e
  WHERE e.user_id = v_user_id
  ON CONFLICT (user_id, entry_id) DO UPDATE
    SET deleted_at = EXCLUDED.deleted_at;

  DELETE FROM public.sanctum_grimoire_entries
  WHERE user_id = v_user_id;

  GET DIAGNOSTICS v_cleared_count = ROW_COUNT;

  INSERT INTO public.sanctum_grimoire_account_state (user_id, cleared_at, clear_generation, updated_at)
  VALUES (v_user_id, v_cleared_at, 1, v_cleared_at)
  ON CONFLICT (user_id) DO UPDATE
    SET cleared_at = EXCLUDED.cleared_at,
        clear_generation = public.sanctum_grimoire_account_state.clear_generation + 1,
        updated_at = EXCLUDED.updated_at
  RETURNING clear_generation INTO v_clear_generation;

  RETURN jsonb_build_object(
    'clearedCount', v_cleared_count,
    'clearedAt', v_cleared_at,
    'clearGeneration', v_clear_generation
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sanctum_clear_grimoire(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sanctum_clear_grimoire(UUID) TO authenticated;
