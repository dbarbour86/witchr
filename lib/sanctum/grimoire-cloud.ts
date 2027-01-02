/**
 * Witchr Sanctum: Account-Owned Cloud Grimoire Synchronization Helper
 *
 * Uses the authenticated browser Supabase client (publishable/anon key only —
 * never service-role credentials). All mutations go exclusively through the
 * hardened PostgreSQL RPCs defined in 0002_sanctum_grimoire_entries.sql.
 *
 * Synchronization guarantees:
 * - Every operation is explicitly scoped to `expectedUserId`.
 * - In-flight reads and writes are discarded if the active auth user changes.
 * - Failed cloud writes never report success and never alter local entries.
 * - Stale `clear_generation` responses are returned explicitly and never auto-retried.
 * - Deleted (tombstoned) entries are never resurrected.
 */

import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { getAccountScopedKey } from "./account-storage";
import type { SanctumGrimoireReading } from "./storage";

export const DEFAULT_GRIMOIRE_PAGE_SIZE = 100;
export const SANCTUM_GRIMOIRE_SYNC_META_KEY = "witchr_sanctum_grimoire_sync_meta";

export type CloudFailureStatus =
  | "not_configured"
  | "unauthenticated"
  | "account_changed"
  | "invalid_input"
  | "network_error";

export type CloudSaveResult =
  | { ok: true; status: "inserted"; entryId: string; clearGeneration: number }
  | { ok: true; status: "duplicate"; entryId: string; clearGeneration: number }
  | { ok: false; status: "tombstoned"; entryId: string; error: string }
  | {
      ok: false;
      status: "stale_clear_generation";
      entryId: string;
      currentClearGeneration: number;
      error: string;
    }
  | { ok: false; status: "cleared_before"; entryId: string; error: string }
  | { ok: false; status: CloudFailureStatus; entryId?: string; error: string };

export type CloudDeleteResult =
  | { ok: true; status: "deleted"; entryId: string; existed: boolean }
  | { ok: false; status: CloudFailureStatus; entryId?: string; error: string };

export type CloudClearResult =
  | {
      ok: true;
      status: "cleared";
      clearedCount: number;
      clearedAt: string;
      clearGeneration: number;
    }
  | { ok: false; status: CloudFailureStatus; error: string };

export type CloudFetchEntriesResult =
  | {
      ok: true;
      entries: SanctumGrimoireReading[];
      entryIds: string[];
      pagesFetched: number;
    }
  | { ok: false; status: CloudFailureStatus; error: string };

export interface CloudTombstone {
  entryId: string;
  deletedAt: string;
}

export type CloudFetchTombstonesResult =
  | { ok: true; tombstones: CloudTombstone[]; pagesFetched: number }
  | { ok: false; status: CloudFailureStatus; error: string };

export interface CloudAccountState {
  clearGeneration: number;
  clearedAt: string | null;
}

export type CloudFetchAccountStateResult =
  | { ok: true; state: CloudAccountState }
  | { ok: false; status: CloudFailureStatus; error: string };

/**
 * Minimal structural interface satisfied by the Supabase browser client.
 * Allows isolated unit testing with an in-memory fake client.
 */
export interface GrimoireSupabaseLike {
  auth: {
    getUser: () => Promise<{
      data: { user: { id: string } | null };
      error: { message: string } | null;
    }>;
  };
  from: (table: string) => any;
  rpc: (
    fn: string,
    args?: Record<string, unknown>
  ) => Promise<{ data: any; error: { message: string } | null }>;
}

export interface CloudOperationOptions {
  /** Optional override for unit tests; defaults to getSupabaseBrowserClient(). */
  client?: GrimoireSupabaseLike | null;
  /** Optional callback returning false once the UI/caller has switched accounts or unmounted. */
  isAccountStillActive?: () => boolean;
  /** Page size for paginated queries (1..500, default 100). */
  pageSize?: number;
}

/**
 * Computes the opaque 64-character lowercase SHA-256 hex entry identifier
 * matching PostgreSQL:
 *   encode(extensions.digest(convert_to(p_payload->>'id', 'UTF8'), 'sha256'), 'hex')
 */
export async function hashGrimoireEntryId(rawClientId: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto subtle.digest is unavailable in this environment.");
  }
  const encoded = new TextEncoder().encode(rawClientId);
  const digest = await subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function resolveClient(opts?: CloudOperationOptions): GrimoireSupabaseLike | null {
  if (opts && "client" in opts) {
    return opts.client ?? null;
  }
  return getSupabaseBrowserClient() as unknown as GrimoireSupabaseLike | null;
}

function normalizePageSize(pageSize?: number): number {
  if (typeof pageSize !== "number" || !Number.isFinite(pageSize)) {
    return DEFAULT_GRIMOIRE_PAGE_SIZE;
  }
  return Math.max(1, Math.min(Math.floor(pageSize), 500));
}

async function verifyActiveAccount(
  client: GrimoireSupabaseLike,
  expectedUserId: string,
  isAccountStillActive?: () => boolean
): Promise<
  | null
  | { ok: false; status: "unauthenticated" | "account_changed" | "invalid_input" | "network_error"; error: string }
> {
  if (!expectedUserId || expectedUserId.trim().length === 0) {
    return {
      ok: false,
      status: "invalid_input",
      error: "An authenticated account ID is required for cloud Grimoire operations.",
    };
  }

  if (isAccountStillActive && !isAccountStillActive()) {
    return {
      ok: false,
      status: "account_changed",
      error: "Active account changed before the cloud operation completed.",
    };
  }

  try {
    const { data, error } = await client.auth.getUser();
    if (error) {
      return { ok: false, status: "network_error", error: error.message };
    }
    if (!data?.user?.id) {
      return {
        ok: false,
        status: "unauthenticated",
        error: "You must be signed in to access cloud Grimoire storage.",
      };
    }
    if (data.user.id !== expectedUserId) {
      return {
        ok: false,
        status: "account_changed",
        error: "Authenticated account no longer matches the requested Grimoire owner.",
      };
    }
    if (isAccountStillActive && !isAccountStillActive()) {
      return {
        ok: false,
        status: "account_changed",
        error: "Active account changed during authentication verification.",
      };
    }
    return null;
  } catch (err) {
    return {
      ok: false,
      status: "network_error",
      error: err instanceof Error ? err.message : "Failed to verify authentication state.",
    };
  }
}

/**
 * Fetches all account-owned Grimoire entries in chronological order (newest first)
 * using bounded pagination. Aborts and discards partial results if the account changes.
 */
export async function fetchCloudGrimoireEntries(
  expectedUserId: string,
  opts?: CloudOperationOptions
): Promise<CloudFetchEntriesResult> {
  const client = resolveClient(opts);
  if (!client) {
    return { ok: false, status: "not_configured", error: "Supabase is not configured." };
  }

  const authError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
  if (authError) return authError;

  const pageSize = normalizePageSize(opts?.pageSize);
  const entries: SanctumGrimoireReading[] = [];
  const entryIds: string[] = [];
  let pagesFetched = 0;
  let offset = 0;

  try {
    while (true) {
      if (opts?.isAccountStillActive && !opts.isAccountStillActive()) {
        return {
          ok: false,
          status: "account_changed",
          error: "Active account changed while loading Grimoire entries.",
        };
      }

      const { data, error } = await client
        .from("sanctum_grimoire_entries")
        .select("entry_id, payload, entry_created_at")
        .eq("user_id", expectedUserId)
        .order("entry_created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + pageSize - 1);

      if (error) {
        return { ok: false, status: "network_error", error: error.message };
      }

      const postAuthError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
      if (postAuthError) return postAuthError;

      const rows = Array.isArray(data) ? data : [];
      pagesFetched += 1;

      for (const row of rows) {
        if (row && typeof row.entry_id === "string" && row.payload && typeof row.payload === "object") {
          entryIds.push(row.entry_id);
          entries.push(row.payload as SanctumGrimoireReading);
        }
      }

      if (rows.length < pageSize) {
        break;
      }

      offset += pageSize;
    }

    return { ok: true, entries, entryIds, pagesFetched };
  } catch (err) {
    return {
      ok: false,
      status: "network_error",
      error: err instanceof Error ? err.message : "Failed to fetch cloud Grimoire entries.",
    };
  }
}

/**
 * Fetches deletion tombstones (opaque entry_id + deleted_at only) with pagination.
 */
export async function fetchCloudGrimoireTombstones(
  expectedUserId: string,
  opts?: CloudOperationOptions
): Promise<CloudFetchTombstonesResult> {
  const client = resolveClient(opts);
  if (!client) {
    return { ok: false, status: "not_configured", error: "Supabase is not configured." };
  }

  const authError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
  if (authError) return authError;

  const pageSize = normalizePageSize(opts?.pageSize);
  const tombstones: CloudTombstone[] = [];
  let pagesFetched = 0;
  let offset = 0;

  try {
    while (true) {
      if (opts?.isAccountStillActive && !opts.isAccountStillActive()) {
        return {
          ok: false,
          status: "account_changed",
          error: "Active account changed while loading deletion tombstones.",
        };
      }

      const { data, error } = await client
        .from("sanctum_grimoire_tombstones")
        .select("entry_id, deleted_at")
        .eq("user_id", expectedUserId)
        .order("deleted_at", { ascending: false })
        .order("entry_id", { ascending: true })
        .range(offset, offset + pageSize - 1);

      if (error) {
        return { ok: false, status: "network_error", error: error.message };
      }

      const postAuthError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
      if (postAuthError) return postAuthError;

      const rows = Array.isArray(data) ? data : [];
      pagesFetched += 1;

      for (const row of rows) {
        if (row && typeof row.entry_id === "string" && typeof row.deleted_at === "string") {
          tombstones.push({ entryId: row.entry_id, deletedAt: row.deleted_at });
        }
      }

      if (rows.length < pageSize) {
        break;
      }

      offset += pageSize;
    }

    return { ok: true, tombstones, pagesFetched };
  } catch (err) {
    return {
      ok: false,
      status: "network_error",
      error: err instanceof Error ? err.message : "Failed to fetch cloud Grimoire tombstones.",
    };
  }
}

/**
 * Reads the account's current clear generation and server-side cleared_at timestamp.
 * Defaults to { clearGeneration: 0, clearedAt: null } if no clear has ever occurred.
 */
export async function fetchCloudAccountState(
  expectedUserId: string,
  opts?: CloudOperationOptions
): Promise<CloudFetchAccountStateResult> {
  const client = resolveClient(opts);
  if (!client) {
    return { ok: false, status: "not_configured", error: "Supabase is not configured." };
  }

  const authError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
  if (authError) return authError;

  try {
    const { data, error } = await client
      .from("sanctum_grimoire_account_state")
      .select("clear_generation, cleared_at")
      .eq("user_id", expectedUserId)
      .maybeSingle();

    if (error) {
      return { ok: false, status: "network_error", error: error.message };
    }

    const postAuthError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
    if (postAuthError) return postAuthError;

    const clearGeneration =
      typeof data?.clear_generation === "number" ? data.clear_generation : 0;
    const clearedAt = typeof data?.cleared_at === "string" ? data.cleared_at : null;

    return { ok: true, state: { clearGeneration, clearedAt } };
  } catch (err) {
    return {
      ok: false,
      status: "network_error",
      error: err instanceof Error ? err.message : "Failed to fetch Grimoire account state.",
    };
  }
}

/**
 * Saves a single Grimoire entry via `sanctum_upsert_grimoire_entry`.
 * Never automatically retries stale-generation responses with a newer generation,
 * and never reports success when a cloud write fails.
 */
export async function saveCloudGrimoireEntry(
  entry: SanctumGrimoireReading,
  expectedUserId: string,
  expectedClearGeneration: number,
  opts?: CloudOperationOptions
): Promise<CloudSaveResult> {
  const client = resolveClient(opts);
  if (!client) {
    return { ok: false, status: "not_configured", error: "Supabase is not configured." };
  }

  if (!entry || typeof entry.id !== "string" || entry.id.trim().length === 0) {
    return { ok: false, status: "invalid_input", error: "Invalid Grimoire entry payload." };
  }

  if (
    typeof expectedClearGeneration !== "number" ||
    !Number.isInteger(expectedClearGeneration) ||
    expectedClearGeneration < 0
  ) {
    return {
      ok: false,
      status: "invalid_input",
      error: "A valid non-negative expected clear generation is required.",
    };
  }

  const authError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
  if (authError) return authError;

  let entryId: string;
  try {
    entryId = await hashGrimoireEntryId(entry.id);
  } catch (err) {
    return {
      ok: false,
      status: "invalid_input",
      error: err instanceof Error ? err.message : "Failed to compute opaque entry identifier.",
    };
  }

  try {
    const { data, error } = await client.rpc("sanctum_upsert_grimoire_entry", {
      p_entry_id: entryId,
      p_entry_type: entry.type,
      p_local_date: entry.localDate,
      p_entry_created_at: entry.timestamp,
      p_payload: entry,
      p_expected_clear_generation: expectedClearGeneration,
      p_expected_user_id: expectedUserId,
    });

    if (error) {
      return { ok: false, status: "network_error", entryId, error: error.message };
    }

    const postAuthError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
    if (postAuthError) return { ...postAuthError, entryId };

    const reason = typeof data?.reason === "string" ? data.reason : "";

    if (reason === "account_mismatch") {
      return {
        ok: false,
        status: "account_changed",
        entryId,
        error: "Authenticated account did not match the expected Grimoire owner.",
      };
    }

    if (data?.inserted === true && reason === "inserted") {
      return {
        ok: true,
        status: "inserted",
        entryId,
        clearGeneration:
          typeof data.clearGeneration === "number"
            ? data.clearGeneration
            : expectedClearGeneration,
      };
    }

    if (reason === "duplicate") {
      return {
        ok: true,
        status: "duplicate",
        entryId,
        clearGeneration:
          typeof data.clearGeneration === "number"
            ? data.clearGeneration
            : expectedClearGeneration,
      };
    }

    if (reason === "tombstoned") {
      return {
        ok: false,
        status: "tombstoned",
        entryId,
        error: "This entry was previously deleted and cannot be restored.",
      };
    }

    if (reason === "stale_clear_generation") {
      return {
        ok: false,
        status: "stale_clear_generation",
        entryId,
        currentClearGeneration:
          typeof data.currentClearGeneration === "number"
            ? data.currentClearGeneration
            : expectedClearGeneration,
        error:
          "Your Grimoire was cleared on another device or session. Please review before saving again.",
      };
    }

    if (reason === "cleared_before") {
      return {
        ok: false,
        status: "cleared_before",
        entryId,
        error: "This entry predates the last full Grimoire clear and cannot be restored.",
      };
    }

    if (reason === "unauthenticated") {
      return {
        ok: false,
        status: "unauthenticated",
        entryId,
        error: "Your session expired before the save completed.",
      };
    }

    return {
      ok: false,
      status: "invalid_input",
      entryId,
      error: reason ? `Cloud save rejected: ${reason}` : "Cloud save returned an unexpected response.",
    };
  } catch (err) {
    return {
      ok: false,
      status: "network_error",
      entryId,
      error: err instanceof Error ? err.message : "Network error while saving to cloud Grimoire.",
    };
  }
}

/**
 * Deletes an entry atomically via `sanctum_delete_grimoire_entry`, recording an opaque tombstone.
 */
export async function deleteCloudGrimoireEntry(
  rawEntryId: string,
  expectedUserId: string,
  opts?: CloudOperationOptions
): Promise<CloudDeleteResult> {
  const client = resolveClient(opts);
  if (!client) {
    return { ok: false, status: "not_configured", error: "Supabase is not configured." };
  }

  if (!rawEntryId || rawEntryId.trim().length === 0) {
    return { ok: false, status: "invalid_input", error: "A valid entry identifier is required." };
  }

  const authError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
  if (authError) return authError;

  let entryId: string;
  try {
    entryId = await hashGrimoireEntryId(rawEntryId);
  } catch (err) {
    return {
      ok: false,
      status: "invalid_input",
      error: err instanceof Error ? err.message : "Failed to compute opaque entry identifier.",
    };
  }

  try {
    const { data, error } = await client.rpc("sanctum_delete_grimoire_entry", {
      p_entry_id: entryId,
      p_expected_user_id: expectedUserId,
    });

    if (error) {
      return { ok: false, status: "network_error", entryId, error: error.message };
    }

    const postAuthError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
    if (postAuthError) return { ...postAuthError, entryId };

    if (data?.reason === "account_mismatch") {
      return {
        ok: false,
        status: "account_changed",
        entryId,
        error: "Authenticated account did not match the expected Grimoire owner.",
      };
    }

    if (data?.reason === "unauthenticated") {
      return {
        ok: false,
        status: "unauthenticated",
        entryId,
        error: "Your session expired before the delete completed.",
      };
    }

    if (data?.tombstoned !== true) {
      return {
        ok: false,
        status: "invalid_input",
        entryId,
        error:
          typeof data?.reason === "string"
            ? `Cloud delete rejected: ${data.reason}`
            : "Cloud delete returned an unexpected response.",
      };
    }

    return {
      ok: true,
      status: "deleted",
      entryId,
      existed: data.deleted === true,
    };
  } catch (err) {
    return {
      ok: false,
      status: "network_error",
      entryId,
      error: err instanceof Error ? err.message : "Network error while deleting from cloud Grimoire.",
    };
  }
}

/**
 * Clears all cloud Grimoire entries for the active account via `sanctum_clear_grimoire`,
 * atomically creating tombstones and advancing the account's clear generation.
 */
export async function clearCloudGrimoire(
  expectedUserId: string,
  opts?: CloudOperationOptions
): Promise<CloudClearResult> {
  const client = resolveClient(opts);
  if (!client) {
    return { ok: false, status: "not_configured", error: "Supabase is not configured." };
  }

  const authError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
  if (authError) return authError;

  try {
    const { data, error } = await client.rpc("sanctum_clear_grimoire", {
      p_expected_user_id: expectedUserId,
    });

    if (error) {
      return { ok: false, status: "network_error", error: error.message };
    }

    const postAuthError = await verifyActiveAccount(client, expectedUserId, opts?.isAccountStillActive);
    if (postAuthError) return postAuthError;

    if (data?.reason === "account_mismatch") {
      return {
        ok: false,
        status: "account_changed",
        error: "Authenticated account did not match the expected Grimoire owner.",
      };
    }

    if (data?.reason === "unauthenticated") {
      return {
        ok: false,
        status: "unauthenticated",
        error: "Your session expired before the clear completed.",
      };
    }

    if (typeof data?.clearGeneration !== "number" || typeof data?.clearedAt !== "string") {
      return {
        ok: false,
        status: "network_error",
        error: "Cloud clear returned an unexpected response.",
      };
    }

    return {
      ok: true,
      status: "cleared",
      clearedCount: typeof data.clearedCount === "number" ? data.clearedCount : 0,
      clearedAt: data.clearedAt,
      clearGeneration: data.clearGeneration,
    };
  } catch (err) {
    return {
      ok: false,
      status: "network_error",
      error: err instanceof Error ? err.message : "Network error while clearing cloud Grimoire.",
    };
  }
}

// ============================================================================
// ACCOUNT-SCOPED PENDING SYNC METADATA & RECONCILIATION HELPERS
// ============================================================================

export type PendingSyncStatus = "pending" | "failed" | "stale";

export interface PendingEntryMeta {
  /** The account clear_generation active when this entry was originally saved locally. */
  clearGeneration: number;
  status: PendingSyncStatus;
  lastError?: string;
}

export interface GrimoireSyncMeta {
  clearGeneration: number;
  clearedAt: string | null;
  pending: Record<string, PendingEntryMeta>; // keyed by raw local entry.id
}

export type GrimoireUiSyncState =
  | "idle"
  | "saving"
  | "saved_to_account"
  | "pending_local"
  | "failed";

export function getGrimoireSyncMeta(userId: string): GrimoireSyncMeta {
  const empty: GrimoireSyncMeta = { clearGeneration: 0, clearedAt: null, pending: {} };
  if (typeof window === "undefined" || !userId) return empty;
  try {
    const key = getAccountScopedKey(SANCTUM_GRIMOIRE_SYNC_META_KEY, userId);
    const raw = localStorage.getItem(key);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    return {
      clearGeneration:
        typeof parsed?.clearGeneration === "number" && parsed.clearGeneration >= 0
          ? parsed.clearGeneration
          : 0,
      clearedAt: typeof parsed?.clearedAt === "string" ? parsed.clearedAt : null,
      pending: parsed?.pending && typeof parsed.pending === "object" ? parsed.pending : {},
    };
  } catch {
    return empty;
  }
}

export function saveGrimoireSyncMeta(userId: string, meta: GrimoireSyncMeta): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    const key = getAccountScopedKey(SANCTUM_GRIMOIRE_SYNC_META_KEY, userId);
    localStorage.setItem(key, JSON.stringify(meta));
  } catch {}
}

/**
 * High-level save helper for UI Save buttons.
 * Preserves the entry's original clear_generation in account-scoped sync metadata.
 * Never retries stale-generation entries with a newer generation.
 */
export async function syncSaveGrimoireEntry(
  entry: SanctumGrimoireReading,
  userId: string,
  opts?: CloudOperationOptions
): Promise<{ uiState: GrimoireUiSyncState; message?: string; result: CloudSaveResult }> {
  const meta = getGrimoireSyncMeta(userId);
  const existingPending = meta.pending[entry.id];

  // Preserve original clear generation if this entry already has pending metadata
  let expectedGen = existingPending ? existingPending.clearGeneration : meta.clearGeneration;

  if (!existingPending && meta.clearGeneration === 0 && !meta.clearedAt) {
    const stateRes = await fetchCloudAccountState(userId, opts);
    if (stateRes.ok) {
      expectedGen = stateRes.state.clearGeneration;
      meta.clearGeneration = stateRes.state.clearGeneration;
      meta.clearedAt = stateRes.state.clearedAt;
      saveGrimoireSyncMeta(userId, meta);
    }
  }

  const result = await saveCloudGrimoireEntry(entry, userId, expectedGen, opts);

  // Only update account-scoped metadata if the active account hasn't changed
  if (opts?.isAccountStillActive && !opts.isAccountStillActive()) {
    return { uiState: "pending_local", message: "Account changed; saved locally only.", result };
  }

  if (result.ok) {
    const updated = getGrimoireSyncMeta(userId);
    updated.clearGeneration = Math.max(updated.clearGeneration, result.clearGeneration);
    delete updated.pending[entry.id];
    saveGrimoireSyncMeta(userId, updated);
    return { uiState: "saved_to_account", result };
  }

  if (result.status === "account_changed") {
    return { uiState: "pending_local", message: result.error, result };
  }

  const updated = getGrimoireSyncMeta(userId);
  if (result.status === "stale_clear_generation" || result.status === "cleared_before") {
    updated.pending[entry.id] = {
      clearGeneration: expectedGen,
      status: "stale",
      lastError: result.error,
    };
    saveGrimoireSyncMeta(userId, updated);
    return { uiState: "failed", message: result.error, result };
  }

  if (result.status === "tombstoned") {
    delete updated.pending[entry.id];
    saveGrimoireSyncMeta(userId, updated);
    return { uiState: "failed", message: result.error, result };
  }

  // Network error / unauthenticated / not_configured: keep recoverable with original clearGeneration
  const failureError = "error" in result ? result.error : "Cloud sync failed.";
  updated.pending[entry.id] = {
    clearGeneration: expectedGen,
    status: "pending",
    lastError: failureError,
  };
  saveGrimoireSyncMeta(userId, updated);

  const uiState: GrimoireUiSyncState =
    result.status === "network_error" || result.status === "not_configured" || result.status === "unauthenticated"
      ? "pending_local"
      : "failed";

  return { uiState, message: failureError, result };
}

export interface ReconciledGrimoireState {
  mergedEntries: SanctumGrimoireReading[];
  toUpload: Array<{ entry: SanctumGrimoireReading; clearGeneration: number }>;
  removedLocalIds: string[];
  staleLocalIds: string[];
  unknownGenerationLocalIds: string[];
}

/**
 * Pure reconciliation between cloud state and account-scoped local cache.
 * - Deduplicates strictly by opaque SHA-256 entry ID.
 * - Drops local entries that are tombstoned or predate the cloud cleared_at timestamp.
 * - If a local entry has NO verified pending generation:
 *     * Automatic migration is allowed ONLY when cloud clearGeneration === 0.
 *     * When clearGeneration > 0, preserves the entry locally as recoverable without auto-uploading.
 * - Never queues stale-marked entries for automatic retry under a newer generation.
 */
export async function reconcileGrimoireEntries(params: {
  localEntries: SanctumGrimoireReading[];
  cloudEntries: SanctumGrimoireReading[];
  tombstonedEntryIds: Set<string>;
  clearGeneration: number;
  clearedAt: string | null;
  pendingMeta: Record<string, PendingEntryMeta>;
}): Promise<ReconciledGrimoireState> {
  const { localEntries, cloudEntries, tombstonedEntryIds, clearGeneration, clearedAt, pendingMeta } = params;
  const clearedAtMs = clearedAt ? new Date(clearedAt).getTime() : null;

  const cloudByHash = new Map<string, SanctumGrimoireReading>();
  for (const c of cloudEntries) {
    const hash = await hashGrimoireEntryId(c.id);
    if (!cloudByHash.has(hash)) {
      cloudByHash.set(hash, c);
    }
  }

  const mergedByHash = new Map<string, SanctumGrimoireReading>(cloudByHash);
  const toUpload: Array<{ entry: SanctumGrimoireReading; clearGeneration: number }> = [];
  const removedLocalIds: string[] = [];
  const staleLocalIds: string[] = [];
  const unknownGenerationLocalIds: string[] = [];

  for (const local of localEntries) {
    const hash = await hashGrimoireEntryId(local.id);

    // Already present in cloud: cloud copy is canonical (no duplicate)
    if (cloudByHash.has(hash)) {
      continue;
    }

    // Deleted on another device (tombstoned): do NOT resurrect
    if (tombstonedEntryIds.has(hash)) {
      removedLocalIds.push(local.id);
      continue;
    }

    // Predates server-side full clear: do NOT resurrect or silently re-upload
    const localTs = new Date(local.timestamp || local.localDate).getTime();
    if (clearedAtMs !== null && !Number.isNaN(localTs) && localTs <= clearedAtMs) {
      removedLocalIds.push(local.id);
      continue;
    }

    const meta = pendingMeta[local.id];

    // Unknown pending generation: allow auto-migration ONLY when clearGeneration === 0
    if (!meta) {
      if (clearGeneration > 0) {
        unknownGenerationLocalIds.push(local.id);
        mergedByHash.set(hash, local);
        continue;
      }
      mergedByHash.set(hash, local);
      toUpload.push({ entry: local, clearGeneration: 0 });
      continue;
    }

    // Entry previously marked stale or from an older clear generation: keep visible locally as stale, NEVER auto-retry
    if (meta.status === "stale" || meta.clearGeneration < clearGeneration) {
      staleLocalIds.push(local.id);
      mergedByHash.set(hash, local);
      continue;
    }

    // Valid unsynced local entry with verified generation eligible for idempotent cloud upload
    mergedByHash.set(hash, local);
    toUpload.push({ entry: local, clearGeneration: meta.clearGeneration });
  }

  const mergedEntries = Array.from(mergedByHash.values()).sort(
    (a, b) => new Date(b.timestamp || b.localDate).getTime() - new Date(a.timestamp || a.localDate).getTime()
  );

  return { mergedEntries, toUpload, removedLocalIds, staleLocalIds, unknownGenerationLocalIds };
}
