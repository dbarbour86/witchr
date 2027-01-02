import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * NOTE: These are SOURCE-LEVEL static SQL assertions and IN-MEMORY behavioral
 * simulation tests mirroring 0002_sanctum_grimoire_entries.sql.
 * They do NOT execute against a live PostgreSQL / Supabase database.
 */

const MIGRATION_PATH = path.resolve(
  __dirname,
  "../supabase/migrations/0002_sanctum_grimoire_entries.sql"
);
const sql = fs.readFileSync(MIGRATION_PATH, "utf8");

function toOpaqueEntryId(rawClientId: string): string {
  return crypto.createHash("sha256").update(rawClientId, "utf8").digest("hex");
}

type EntryType = "daily" | "three-card" | "working";
type Role = "anon" | "authenticated";

interface StoredEntry {
  user_id: string;
  entry_id: string;
  entry_type: EntryType;
  local_date: string;
  entry_created_at: string;
  payload: Record<string, unknown>;
}

interface StoredTombstone {
  user_id: string;
  entry_id: string;
  deleted_at: string;
}

interface AccountState {
  user_id: string;
  cleared_at: string | null;
  clear_generation: number;
}

function typeOf(val: unknown): string {
  if (val === undefined) return "missing";
  if (val === null) return "null";
  if (Array.isArray(val)) return "array";
  return typeof val;
}

class GrimoireDbModel {
  private entries: StoredEntry[] = [];
  private tombstones: StoredTombstone[] = [];
  private accountStates = new Map<string, AccountState>();

  selectEntries(role: Role, authUid: string | null): StoredEntry[] {
    if (role !== "authenticated" || !authUid) {
      throw new Error("permission denied for table sanctum_grimoire_entries");
    }
    return this.entries
      .filter((e) => e.user_id === authUid)
      .sort((a, b) => b.entry_created_at.localeCompare(a.entry_created_at));
  }

  upsertEntry(
    role: Role,
    authUid: string | null,
    entry: {
      entry_id: string;
      entry_type: EntryType;
      local_date: string;
      entry_created_at: string;
      payload: Record<string, unknown>;
      expected_clear_generation: number | null;
    }
  ): { inserted: boolean; reason: string; currentClearGeneration?: number } {
    if (role !== "authenticated" || !authUid) {
      throw new Error("permission denied for function sanctum_upsert_grimoire_entry");
    }
    if (entry.expected_clear_generation === null || entry.expected_clear_generation < 0) {
      return { inserted: false, reason: "invalid_clear_generation" };
    }
    if (!/^[a-f0-9]{64}$/.test(entry.entry_id)) {
      return { inserted: false, reason: "invalid_entry_id" };
    }
    if (typeOf(entry.payload.type) !== "string" || entry.payload.type !== entry.entry_type) {
      return { inserted: false, reason: "payload_type_mismatch" };
    }
    if (typeOf(entry.payload.localDate) !== "string" || entry.payload.localDate !== entry.local_date) {
      return { inserted: false, reason: "payload_date_mismatch" };
    }
    if (typeOf(entry.payload.id) !== "string" || String(entry.payload.id).trim().length === 0) {
      return { inserted: false, reason: "invalid_payload_id" };
    }
    if (typeOf(entry.payload.timestamp) !== "string" || String(entry.payload.timestamp).trim().length === 0) {
      return { inserted: false, reason: "invalid_payload_timestamp" };
    }
    // Verify opaque entry_id == SHA-256(payload.id)
    if (entry.entry_id !== toOpaqueEntryId(String(entry.payload.id))) {
      return { inserted: false, reason: "entry_id_mismatch" };
    }

    if (entry.entry_type === "daily") {
      if (
        typeOf(entry.payload.cardId) !== "string" ||
        typeOf(entry.payload.cardName) !== "string" ||
        typeOf(entry.payload.interpretation) !== "object"
      ) {
        return { inserted: false, reason: "invalid_daily_payload" };
      }
    } else if (entry.entry_type === "three-card") {
      const hasPositions = typeOf(entry.payload.positions) === "object";
      const hasLegacyCards = typeOf(entry.payload.cards) === "object" || typeOf(entry.payload.cards) === "array";
      if (!hasPositions && !hasLegacyCards) {
        return { inserted: false, reason: "invalid_three_card_payload" };
      }
      if (hasPositions) {
        const pos = entry.payload.positions as Record<string, unknown>;
        if (
          typeOf(pos.situation) !== "object" ||
          typeOf(pos.challenge) !== "object" ||
          typeOf(pos.guidance) !== "object"
        ) {
          return { inserted: false, reason: "invalid_three_card_payload" };
        }
      }
      if (typeOf(entry.payload.combinedSynthesis) !== "string") {
        return { inserted: false, reason: "invalid_three_card_payload" };
      }
    } else if (entry.entry_type === "working") {
      if (
        typeOf(entry.payload.title) !== "string" ||
        typeOf(entry.payload.intention) !== "string" ||
        typeOf(entry.payload.ritualSteps) !== "array"
      ) {
        return { inserted: false, reason: "invalid_working_payload" };
      }
    }

    const state = this.accountStates.get(authUid);
    const currentGen = state?.clear_generation || 0;
    if (entry.expected_clear_generation !== currentGen) {
      return { inserted: false, reason: "stale_clear_generation", currentClearGeneration: currentGen };
    }
    if (state?.cleared_at && entry.entry_created_at <= state.cleared_at) {
      return { inserted: false, reason: "cleared_before" };
    }
    if (this.tombstones.some((t) => t.user_id === authUid && t.entry_id === entry.entry_id)) {
      return { inserted: false, reason: "tombstoned" };
    }
    if (this.entries.some((e) => e.user_id === authUid && e.entry_id === entry.entry_id)) {
      return { inserted: false, reason: "duplicate", currentClearGeneration: currentGen };
    }

    this.entries.push({
      user_id: authUid,
      entry_id: entry.entry_id,
      entry_type: entry.entry_type,
      local_date: entry.local_date,
      entry_created_at: entry.entry_created_at,
      payload: entry.payload,
    });
    return { inserted: true, reason: "inserted", currentClearGeneration: currentGen };
  }

  deleteEntry(role: Role, authUid: string | null, entryId: string, deletedAt = new Date().toISOString()) {
    if (role !== "authenticated" || !authUid) {
      throw new Error("permission denied for function sanctum_delete_grimoire_entry");
    }
    const existing = this.tombstones.find((t) => t.user_id === authUid && t.entry_id === entryId);
    if (existing) existing.deleted_at = deletedAt;
    else this.tombstones.push({ user_id: authUid, entry_id: entryId, deleted_at: deletedAt });

    const idx = this.entries.findIndex((e) => e.user_id === authUid && e.entry_id === entryId);
    if (idx === -1) return { deleted: false, tombstoned: true };
    this.entries.splice(idx, 1);
    return { deleted: true, tombstoned: true };
  }

  clearGrimoire(role: Role, authUid: string | null, clearedAt = new Date().toISOString()) {
    if (role !== "authenticated" || !authUid) {
      throw new Error("permission denied for function sanctum_clear_grimoire");
    }
    const userEntries = this.entries.filter((e) => e.user_id === authUid);
    for (const e of userEntries) {
      this.deleteEntry(role, authUid, e.entry_id, clearedAt);
    }
    const prev = this.accountStates.get(authUid);
    const nextGen = (prev?.clear_generation || 0) + 1;
    this.accountStates.set(authUid, { user_id: authUid, cleared_at: clearedAt, clear_generation: nextGen });
    return { clearedCount: userEntries.length, clearedAt, clearGeneration: nextGen };
  }
}

const results: string[] = [];
function runTest(name: string, fn: () => void) {
  fn();
  results.push(`PASS: ${name}`);
}

runTest("[SOURCE] NULL-safe jsonb_typeof checks, hash verification, clock_timestamp, and clear_generation", () => {
  // Every jsonb_typeof check in sanctum_upsert_grimoire_entry uses COALESCE(..., 'missing' | 'null')
  assert.doesNotMatch(sql, /IF\s+jsonb_typeof\(/i);
  assert.match(sql, /extensions\.digest\(pg_catalog\.convert_to\(p_payload->>'id',\s*'UTF8'\),\s*'sha256'\)/i);
  assert.match(sql, /entry_id_mismatch/i);
  assert.match(sql, /p_expected_clear_generation\s+INT/i);
  assert.match(sql, /stale_clear_generation/i);
  assert.match(sql, /pg_catalog\.clock_timestamp\(\)/i);

  // Security definer search_path locked across all 5 functions
  const secDefCount = (sql.match(/^\s*SECURITY DEFINER\s*$/gim) || []).length;
  const searchPathCount = (sql.match(/^\s*SET search_path = pg_catalog, public, extensions, pg_temp\s*$/gim) || []).length;
  assert.equal(secDefCount, 5);
  assert.equal(searchPathCount, 5);

  // All 3 mutation RPCs require p_expected_user_id and verify equality with auth.uid()
  assert.equal((sql.match(/p_expected_user_id\s+UUID/gi) || []).length, 3);
  assert.equal((sql.match(/account_mismatch/gi) || []).length, 3);

  // Read-only direct grants for authenticated; no anon grants or write policies
  for (const t of ["sanctum_grimoire_entries", "sanctum_grimoire_tombstones", "sanctum_grimoire_account_state"]) {
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+TABLE\\s+public\\.${t}\\s+FROM\\s+PUBLIC,\\s*anon,\\s*authenticated`, "i"));
    assert.match(sql, new RegExp(`GRANT\\s+SELECT\\s+ON\\s+TABLE\\s+public\\.${t}\\s+TO\\s+authenticated`, "i"));
  }
  assert.doesNotMatch(sql, /TO\s+anon\b/i);
  assert.doesNotMatch(sql, /CREATE\s+POLICY\s+[^;]+FOR\s+(INSERT|UPDATE|DELETE)/i);

  // Legacy three-card 'cards' compatibility preserved
  assert.match(sql, /p_payload->'cards'/i);
});

runTest("[SIM] Rejects absent/null fields, wrong types, and entry_id hash mismatches", () => {
  const db = new GrimoireDbModel();
  const userA = "00000000-0000-0000-0000-00000000000a";
  const rawId = "reading_daily_2027-01-01_the-star";
  const validHash = toOpaqueEntryId(rawId);

  // Missing cardId / null interpretation rejected
  assert.deepEqual(
    db.upsertEntry("authenticated", userA, {
      entry_id: validHash,
      entry_type: "daily",
      local_date: "2027-01-01",
      entry_created_at: "2027-01-01T08:00:00Z",
      expected_clear_generation: 0,
      payload: { id: rawId, type: "daily", localDate: "2027-01-01", timestamp: "2027-01-01T08:00:00Z", cardName: "The Star", interpretation: null },
    }),
    { inserted: false, reason: "invalid_daily_payload" }
  );

  // Mismatched SHA-256 entry_id rejected
  assert.deepEqual(
    db.upsertEntry("authenticated", userA, {
      entry_id: toOpaqueEntryId("different_id"),
      entry_type: "daily",
      local_date: "2027-01-01",
      entry_created_at: "2027-01-01T08:00:00Z",
      expected_clear_generation: 0,
      payload: { id: rawId, type: "daily", localDate: "2027-01-01", timestamp: "2027-01-01T08:00:00Z", cardId: "the-star", cardName: "The Star", interpretation: {} },
    }),
    { inserted: false, reason: "entry_id_mismatch" }
  );

  // Legacy three-card entry with 'cards' instead of 'positions' remains importable
  const legacyId = "reading_three_card_legacy_1";
  assert.equal(
    db.upsertEntry("authenticated", userA, {
      entry_id: toOpaqueEntryId(legacyId),
      entry_type: "three-card",
      local_date: "2027-01-01",
      entry_created_at: "2027-01-01T08:00:00Z",
      expected_clear_generation: 0,
      payload: { id: legacyId, type: "three-card", localDate: "2027-01-01", timestamp: "2027-01-01T08:00:00Z", cards: [], combinedSynthesis: "Legacy synthesis" },
    }).inserted,
    true
  );
});

runTest("[SIM] Stale clear_generation rejected even with future-skewed client timestamp", () => {
  const db = new GrimoireDbModel();
  const userA = "00000000-0000-0000-0000-00000000000a";

  // Clear advances generation from 0 -> 1
  const cleared = db.clearGrimoire("authenticated", userA, "2027-01-01T12:00:00Z");
  assert.equal(cleared.clearGeneration, 1);

  // Stale device with generation 0 and clock skewed ahead (+1 hour) is still rejected
  const skewedId = "reading_daily_2027-01-01_skewed";
  assert.deepEqual(
    db.upsertEntry("authenticated", userA, {
      entry_id: toOpaqueEntryId(skewedId),
      entry_type: "daily",
      local_date: "2027-01-01",
      entry_created_at: "2027-01-01T13:00:00Z",
      expected_clear_generation: 0,
      payload: { id: skewedId, type: "daily", localDate: "2027-01-01", timestamp: "2027-01-01T13:00:00Z", cardId: "the-sun", cardName: "The Sun", interpretation: {} },
    }),
    { inserted: false, reason: "stale_clear_generation", currentClearGeneration: 1 }
  );

  // Refreshed device sending generation 1 and post-clear timestamp succeeds
  const freshId = "reading_daily_2027-01-01_fresh";
  assert.deepEqual(
    db.upsertEntry("authenticated", userA, {
      entry_id: toOpaqueEntryId(freshId),
      entry_type: "daily",
      local_date: "2027-01-01",
      entry_created_at: "2027-01-01T12:05:00Z",
      expected_clear_generation: 1,
      payload: { id: freshId, type: "daily", localDate: "2027-01-01", timestamp: "2027-01-01T12:05:00Z", cardId: "the-moon", cardName: "The Moon", interpretation: {} },
    }),
    { inserted: true, reason: "inserted", currentClearGeneration: 1 }
  );
});

for (const line of results) {
  console.log(line);
}
console.log(`\nTotal: ${results.length} passed (source-level + in-memory simulation; no live PostgreSQL instance available).`);
