import assert from "node:assert/strict";
import {
  hashGrimoireEntryId,
  saveCloudGrimoireEntry,
  reconcileGrimoireEntries,
  syncSaveGrimoireEntry,
  getGrimoireSyncMeta,
  saveGrimoireSyncMeta,
  type GrimoireSupabaseLike,
} from "../lib/sanctum/grimoire-cloud";
import type {
  SanctumDailyReading,
  SanctumThreeCardReading,
  SanctumWorkingRecord,
  SanctumGrimoireReading,
} from "../lib/sanctum/storage";

// Minimal localStorage polyfill for Node execution
const storageMap = new Map<string, string>();
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = {
  getItem: (k: string) => storageMap.get(k) ?? null,
  setItem: (k: string, v: string) => storageMap.set(k, v),
  removeItem: (k: string) => storageMap.delete(k),
  clear: () => storageMap.clear(),
};

function makeDaily(id: string, ts = "2027-01-01T10:00:00Z"): SanctumDailyReading {
  return {
    id,
    type: "daily",
    timestamp: ts,
    localDate: ts.slice(0, 10),
    cardId: "card_17",
    cardName: "The Star",
    cardSlug: "the-star",
    cardNumber: 17,
    cardNumeral: "XVII",
    shortKeywords: ["hope"],
    interpretation: {
      theCard: "Hope",
      whatThisMayReflectToday: "Calm",
      reflectionPrompt: "What matters?",
      practicalTakeaway: "Pause",
    },
    savedToGrimoire: true,
  };
}

function makeThreeCard(id: string, ts = "2027-01-01T11:00:00Z"): SanctumThreeCardReading {
  const pos = (positionKey: "situation" | "challenge" | "guidance") => ({
    positionKey,
    positionLabel: positionKey,
    positionQuestion: "?",
    cardId: "card_0",
    cardName: "The Fool",
    cardSlug: "the-fool",
    cardNumber: 0,
    cardNumeral: "0",
    shortKeywords: ["start"],
    contextualMeaning: "Beginning",
  });
  return {
    id,
    type: "three-card",
    timestamp: ts,
    localDate: ts.slice(0, 10),
    spreadName: "Three-Card Reading",
    positions: { situation: pos("situation"), challenge: pos("challenge"), guidance: pos("guidance") },
    combinedSynthesis: "Step forward steadily.",
    reflectionPrompt: "Where next?",
    practicalTakeaway: "Act simply.",
    savedToGrimoire: true,
  };
}

function makeWorking(id: string, ts = "2027-01-01T12:00:00Z"): SanctumWorkingRecord {
  return {
    id,
    type: "working",
    timestamp: ts,
    localDate: ts.slice(0, 10),
    intention: "Calm",
    selectedIngredients: ["Paper", "Pen"],
    usedIngredients: ["Paper", "Pen"],
    ingredientReasons: [{ name: "Paper", correspondence: "Writing", reason: "Clarity" }],
    title: "RITUAL FOR CALM",
    intentionDescription: "A grounded writing ritual.",
    preparationSteps: ["Clear table."],
    ritualSteps: [{ step: 1, title: "Write", instruction: "Write with your Pen on your Paper." }],
    closing: "Put away tools.",
    reflectionPrompt: "What matters?",
    practicalTakeaway: "Begin calmly.",
    savedToGrimoire: true,
  };
}

function makeFakeClient(config: {
  activeUser?: () => string | null;
  accountState?: { clear_generation: number; cleared_at: string | null };
  rpcHandler: (fn: string, args?: Record<string, unknown>) => Promise<{ data: any; error: { message: string } | null }>;
}): GrimoireSupabaseLike {
  return {
    auth: {
      getUser: async () => {
        const uid = config.activeUser ? config.activeUser() : "user-a";
        return { data: { user: uid ? { id: uid } : null }, error: null };
      },
    },
    from: () => {
      const b: any = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({ data: config.accountState ?? { clear_generation: 0, cleared_at: null }, error: null }),
      };
      return b;
    },
    rpc: config.rpcHandler,
  };
}

async function main() {
  const results: string[] = [];
  const run = async (name: string, fn: () => Promise<void>) => {
    storageMap.clear();
    await fn();
    results.push(`PASS: ${name}`);
  };

  // 1. Saving all three record types
  await run("Saves daily, three-card, and working records with p_expected_user_id", async () => {
    const entries: SanctumGrimoireReading[] = [
      makeDaily("reading_daily_2027-01-01_the-star"),
      makeThreeCard("reading_three_card_2027-01-01_1"),
      makeWorking("working_calm_1"),
    ];
    const savedTypes: string[] = [];
    const client = makeFakeClient({
      rpcHandler: async (fn, args) => {
        assert.equal(fn, "sanctum_upsert_grimoire_entry");
        assert.equal(args?.p_expected_user_id, "user-a");
        savedTypes.push(String(args?.p_entry_type));
        return { data: { inserted: true, reason: "inserted", clearGeneration: 0 }, error: null };
      },
    });

    for (const entry of entries) {
      const res = await syncSaveGrimoireEntry(entry, "user-a", { client });
      assert.equal(res.uiState, "saved_to_account");
    }
    assert.deepEqual(savedTypes, ["daily", "three-card", "working"]);
  });

  // 2. Migration without duplicates
  await run("Reconciles cloud and local entries without duplicates", async () => {
    const shared = makeDaily("reading_daily_2027-01-01_shared");
    const localOnly = makeWorking("working_local_only");
    const reconciled = await reconcileGrimoireEntries({
      localEntries: [shared, localOnly],
      cloudEntries: [shared],
      tombstonedEntryIds: new Set(),
      clearGeneration: 0,
      clearedAt: null,
      pendingMeta: {},
    });
    assert.equal(reconciled.mergedEntries.length, 2);
    assert.equal(reconciled.toUpload.length, 1);
    assert.equal(reconciled.toUpload[0].entry.id, localOnly.id);
  });

  // 3. Account switching during network activity
  await run("Discards save result if account switches mid-request", async () => {
    let activeUid: string | null = "user-a";
    const entry = makeDaily("reading_daily_2027-01-01_switch");
    const client = makeFakeClient({
      activeUser: () => activeUid,
      rpcHandler: async () => {
        // Switch user while RPC is in flight
        activeUid = "user-b";
        return { data: { inserted: true, reason: "inserted", clearGeneration: 0 }, error: null };
      },
    });

    const res = await syncSaveGrimoireEntry(entry, "user-a", {
      client,
      isAccountStillActive: () => activeUid === "user-a",
    });
    assert.equal(res.result.ok, false);
    assert.equal(res.result.status, "account_changed");
    assert.equal(Object.keys(getGrimoireSyncMeta("user-a").pending).length, 0);
  });

  // 4. Network failure and recovery preserving original clear generation
  await run("Network failure preserves original clear generation and recovers cleanly", async () => {
    const entry = makeDaily("reading_daily_2027-01-01_recover");
    saveGrimoireSyncMeta("user-a", { clearGeneration: 2, clearedAt: null, pending: {} });

    const offlineClient = makeFakeClient({
      rpcHandler: async () => {
        throw new Error("Offline");
      },
    });
    const failRes = await syncSaveGrimoireEntry(entry, "user-a", { client: offlineClient });
    assert.equal(failRes.uiState, "pending_local");
    assert.equal(getGrimoireSyncMeta("user-a").pending[entry.id].clearGeneration, 2);

    // Retry later when online — must still send original clearGeneration=2
    let sentGen: unknown = null;
    const onlineClient = makeFakeClient({
      rpcHandler: async (_fn, args) => {
        sentGen = args?.p_expected_clear_generation;
        return { data: { inserted: true, reason: "inserted", clearGeneration: 2 }, error: null };
      },
    });
    const okRes = await syncSaveGrimoireEntry(entry, "user-a", { client: onlineClient });
    assert.equal(okRes.uiState, "saved_to_account");
    assert.equal(sentGen, 2);
    assert.equal(getGrimoireSyncMeta("user-a").pending[entry.id], undefined);
  });

  // 5. Deletion across devices (tombstones remove stale local entries)
  await run("Tombstoned entry deleted on another device is excluded from merge and upload", async () => {
    const deleted = makeDaily("reading_daily_2027-01-01_deleted");
    const deletedHash = await hashGrimoireEntryId(deleted.id);
    const kept = makeWorking("working_kept");

    const reconciled = await reconcileGrimoireEntries({
      localEntries: [deleted, kept],
      cloudEntries: [kept],
      tombstonedEntryIds: new Set([deletedHash]),
      clearGeneration: 0,
      clearedAt: null,
      pendingMeta: {},
    });
    assert.equal(reconciled.mergedEntries.length, 1);
    assert.equal(reconciled.mergedEntries[0].id, kept.id);
    assert.deepEqual(reconciled.removedLocalIds, [deleted.id]);
    assert.equal(reconciled.toUpload.length, 0);
  });

  // 6. Stale cache handling (cleared entries never re-upload, stale generation never auto-retried)
  await run("Stale cache entries are never silently re-uploaded under a newer clear generation", async () => {
    const beforeClear = makeDaily("reading_daily_2027-01-01_old", "2027-01-01T08:00:00Z");
    const staleGenEntry = makeDaily("reading_daily_2027-01-01_stale_gen", "2027-01-01T14:00:00Z");

    const reconciled = await reconcileGrimoireEntries({
      localEntries: [beforeClear, staleGenEntry],
      cloudEntries: [],
      tombstonedEntryIds: new Set(),
      clearGeneration: 2,
      clearedAt: "2027-01-01T12:00:00Z",
      pendingMeta: {
        [staleGenEntry.id]: { clearGeneration: 1, status: "stale" },
      },
    });
    assert.deepEqual(reconciled.removedLocalIds, [beforeClear.id]);
    assert.deepEqual(reconciled.staleLocalIds, [staleGenEntry.id]);
    assert.equal(reconciled.toUpload.length, 0, "Stale entries must NEVER be queued for auto-retry");

    // Verify account_mismatch from RPC is mapped to account_changed
    const mismatchClient = makeFakeClient({
      rpcHandler: async () => ({ data: { inserted: false, reason: "account_mismatch" }, error: null }),
    });
    const res = await saveCloudGrimoireEntry(staleGenEntry, "user-a", 2, { client: mismatchClient });
    assert.equal(res.ok, false);
    assert.equal(res.status, "account_changed");
  });

  // 7. Regression: unknown-generation offline entry with future-skewed timestamp after a clear
  await run("Unknown-generation offline entry with future-skewed timestamp is preserved locally and never auto-uploaded after clear", async () => {
    const unknownFutureSkewed = makeDaily(
      "reading_daily_2027-01-01_unknown_skewed",
      "2027-01-01T15:00:00Z" // +3 hours ahead of server cleared_at!
    );

    const reconciledAfterClear = await reconcileGrimoireEntries({
      localEntries: [unknownFutureSkewed],
      cloudEntries: [],
      tombstonedEntryIds: new Set(),
      clearGeneration: 1,
      clearedAt: "2027-01-01T12:00:00Z",
      pendingMeta: {}, // No verified pending generation!
    });

    assert.equal(reconciledAfterClear.toUpload.length, 0, "Must NEVER auto-upload unknown-generation entry when clearGeneration > 0");
    assert.deepEqual(reconciledAfterClear.removedLocalIds, [], "Must NOT silently discard");
    assert.deepEqual(reconciledAfterClear.unknownGenerationLocalIds, [unknownFutureSkewed.id]);
    assert.equal(reconciledAfterClear.mergedEntries.length, 1, "Must preserve locally as recoverable");
    assert.equal(reconciledAfterClear.mergedEntries[0].id, unknownFutureSkewed.id);

    // Contrast: when clearGeneration === 0, automatic migration IS allowed
    const reconciledNeverCleared = await reconcileGrimoireEntries({
      localEntries: [unknownFutureSkewed],
      cloudEntries: [],
      tombstonedEntryIds: new Set(),
      clearGeneration: 0,
      clearedAt: null,
      pendingMeta: {},
    });
    assert.equal(reconciledNeverCleared.toUpload.length, 1);
    assert.equal(reconciledNeverCleared.toUpload[0].clearGeneration, 0);
    assert.deepEqual(reconciledNeverCleared.unknownGenerationLocalIds, []);
  });

  for (const line of results) console.log(line);
  console.log(`\nTotal: ${results.length} passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
