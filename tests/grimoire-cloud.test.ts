import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  hashGrimoireEntryId,
  fetchCloudGrimoireEntries,
  fetchCloudGrimoireTombstones,
  fetchCloudAccountState,
  saveCloudGrimoireEntry,
  deleteCloudGrimoireEntry,
  clearCloudGrimoire,
  type GrimoireSupabaseLike,
} from "../lib/sanctum/grimoire-cloud";
import type { SanctumDailyReading } from "../lib/sanctum/storage";

function makeDaily(id: string, localDate = "2027-01-01", timestamp = "2027-01-01T10:00:00Z"): SanctumDailyReading {
  return {
    id,
    type: "daily",
    timestamp,
    localDate,
    cardId: "card_17",
    cardName: "The Star",
    cardSlug: "the-star",
    cardNumber: 17,
    cardNumeral: "XVII",
    shortKeywords: ["hope"],
    interpretation: {
      theCard: "Hope and calm focus.",
      whatThisMayReflectToday: "Renewal.",
      reflectionPrompt: "What feels steadier today?",
      practicalTakeaway: "Take one quiet pause.",
    },
    savedToGrimoire: true,
  };
}

function makeFakeClient(config: {
  getUser?: () => Promise<{ data: { user: { id: string } | null }; error: { message: string } | null }>;
  fromHandler?: (table: string, state: { eqs: Record<string, unknown>; range?: [number, number] }) => Promise<{ data: any; error: { message: string } | null }>;
  rpcHandler?: (fn: string, args?: Record<string, unknown>) => Promise<{ data: any; error: { message: string } | null }>;
}): GrimoireSupabaseLike {
  return {
    auth: {
      getUser:
        config.getUser ||
        (async () => ({ data: { user: { id: "user-a" } }, error: null })),
    },
    from(table: string) {
      const state: { eqs: Record<string, unknown>; range?: [number, number] } = { eqs: {} };
      const builder: any = {
        select: () => builder,
        eq: (col: string, val: unknown) => {
          state.eqs[col] = val;
          return builder;
        },
        order: () => builder,
        maybeSingle: async () =>
          config.fromHandler ? config.fromHandler(table, state) : { data: null, error: null },
        range: async (from: number, to: number) => {
          state.range = [from, to];
          return config.fromHandler
            ? config.fromHandler(table, state)
            : { data: [], error: null };
        },
      };
      return builder;
    },
    rpc: async (fn: string, args?: Record<string, unknown>) =>
      config.rpcHandler ? config.rpcHandler(fn, args) : { data: null, error: null },
  };
}

async function main() {
  const results: string[] = [];
  const run = async (name: string, fn: () => Promise<void>) => {
    await fn();
    results.push(`PASS: ${name}`);
  };

  // 1. SHA-256 entry ID matches Node crypto digest (same as PostgreSQL pgcrypto)
  await run("hashGrimoireEntryId matches SHA-256 lowercase hex", async () => {
    const raw = "working_private_intention_1700000000";
    const expected = crypto.createHash("sha256").update(raw, "utf8").digest("hex");
    const actual = await hashGrimoireEntryId(raw);
    assert.equal(actual, expected);
    assert.match(actual, /^[a-f0-9]{64}$/);
  });

  // 2. Successful sync (save, delete, clear, account state)
  await run("Successful save, delete, clear, and account state reads", async () => {
    const entry = makeDaily("reading_daily_2027-01-01_the-star");
    const expectedHash = await hashGrimoireEntryId(entry.id);
    const rpcCalls: Array<{ fn: string; args?: Record<string, unknown> }> = [];

    const client = makeFakeClient({
      fromHandler: async (table, state) => {
        assert.equal(state.eqs.user_id, "user-a");
        if (table === "sanctum_grimoire_account_state") {
          return { data: { clear_generation: 2, cleared_at: "2027-01-01T09:00:00Z" }, error: null };
        }
        return { data: [], error: null };
      },
      rpcHandler: async (fn, args) => {
        rpcCalls.push({ fn, args });
        if (fn === "sanctum_upsert_grimoire_entry") {
          return { data: { inserted: true, reason: "inserted", clearGeneration: 2 }, error: null };
        }
        if (fn === "sanctum_delete_grimoire_entry") {
          return { data: { deleted: true, tombstoned: true }, error: null };
        }
        if (fn === "sanctum_clear_grimoire") {
          return { data: { clearedCount: 3, clearedAt: "2027-01-01T12:00:00Z", clearGeneration: 3 }, error: null };
        }
        return { data: null, error: null };
      },
    });

    const stateRes = await fetchCloudAccountState("user-a", { client });
    assert.deepEqual(stateRes, {
      ok: true,
      state: { clearGeneration: 2, clearedAt: "2027-01-01T09:00:00Z" },
    });

    const saveRes = await saveCloudGrimoireEntry(entry, "user-a", 2, { client });
    assert.deepEqual(saveRes, { ok: true, status: "inserted", entryId: expectedHash, clearGeneration: 2 });
    assert.equal(rpcCalls[0].args?.p_entry_id, expectedHash);
    assert.equal(rpcCalls[0].args?.p_expected_clear_generation, 2);
    assert.equal(rpcCalls[0].args?.p_expected_user_id, "user-a");

    const delRes = await deleteCloudGrimoireEntry(entry.id, "user-a", { client });
    assert.deepEqual(delRes, { ok: true, status: "deleted", entryId: expectedHash, existed: true });
    assert.equal(rpcCalls[1].args?.p_expected_user_id, "user-a");

    const clearRes = await clearCloudGrimoire("user-a", { client });
    assert.deepEqual(clearRes, {
      ok: true,
      status: "cleared",
      clearedCount: 3,
      clearedAt: "2027-01-01T12:00:00Z",
      clearGeneration: 3,
    });
    assert.equal(rpcCalls[2].args?.p_expected_user_id, "user-a");
  });

  // 3. Duplicate and tombstoned handling
  await run("Handles duplicate and tombstoned responses accurately", async () => {
    const entry = makeDaily("reading_daily_2027-01-01_dup");
    const dupClient = makeFakeClient({
      rpcHandler: async () => ({
        data: { inserted: false, reason: "duplicate", clearGeneration: 0 },
        error: null,
      }),
    });
    const dupRes = await saveCloudGrimoireEntry(entry, "user-a", 0, { client: dupClient });
    assert.equal(dupRes.ok, true);
    assert.equal(dupRes.status, "duplicate");

    const tombClient = makeFakeClient({
      rpcHandler: async () => ({
        data: { inserted: false, reason: "tombstoned" },
        error: null,
      }),
    });
    const tombRes = await saveCloudGrimoireEntry(entry, "user-a", 0, { client: tombClient });
    assert.equal(tombRes.ok, false);
    assert.equal(tombRes.status, "tombstoned");
  });

  // 4. Network failures never report success
  await run("Network failures return ok: false without throwing", async () => {
    const entry = makeDaily("reading_daily_2027-01-01_neterr");
    const failClient = makeFakeClient({
      rpcHandler: async () => {
        throw new Error("Network disconnected");
      },
      fromHandler: async () => ({ data: null, error: { message: "Connection timed out" } }),
    });

    const saveRes = await saveCloudGrimoireEntry(entry, "user-a", 0, { client: failClient });
    assert.equal(saveRes.ok, false);
    assert.equal(saveRes.status, "network_error");

    const fetchRes = await fetchCloudGrimoireEntries("user-a", { client: failClient });
    assert.equal(fetchRes.ok, false);
    assert.equal(fetchRes.status, "network_error");
  });

  // 5. Pagination across multiple pages (entries + tombstones)
  await run("Paginates entries and tombstones cleanly", async () => {
    const allRows = [0, 1, 2, 3, 4].map((i) => ({
      entry_id: crypto.createHash("sha256").update(`id_${i}`).digest("hex"),
      payload: makeDaily(`id_${i}`),
      entry_created_at: `2027-01-01T1${i}:00:00Z`,
    }));
    const allTombs = [0, 1, 2].map((i) => ({
      entry_id: crypto.createHash("sha256").update(`del_${i}`).digest("hex"),
      deleted_at: `2027-01-01T0${i}:00:00Z`,
    }));

    const client = makeFakeClient({
      fromHandler: async (table, state) => {
        const [from, to] = state.range || [0, 99];
        const source = table === "sanctum_grimoire_entries" ? allRows : allTombs;
        return { data: source.slice(from, to + 1), error: null };
      },
    });

    const entriesRes = await fetchCloudGrimoireEntries("user-a", { client, pageSize: 2 });
    assert.equal(entriesRes.ok, true);
    if (entriesRes.ok) {
      assert.equal(entriesRes.entries.length, 5);
      assert.equal(entriesRes.pagesFetched, 3);
    }

    const tombsRes = await fetchCloudGrimoireTombstones("user-a", { client, pageSize: 2 });
    assert.equal(tombsRes.ok, true);
    if (tombsRes.ok) {
      assert.equal(tombsRes.tombstones.length, 3);
      assert.equal(tombsRes.pagesFetched, 2);
    }
  });

  // 6. Account switching aborts/discards results
  await run("Account switch mid-flight discards results and aborts pagination", async () => {
    let activeUser = "user-a";
    let fetchCalls = 0;

    const client = makeFakeClient({
      getUser: async () => ({ data: { user: { id: activeUser } }, error: null }),
      fromHandler: async (_table, state) => {
        fetchCalls += 1;
        // Simulate account switching to user-b while page 1 is in flight
        if (state.range && state.range[0] === 0) {
          activeUser = "user-b";
        }
        return {
          data: [
            {
              entry_id: crypto.createHash("sha256").update("a1").digest("hex"),
              payload: makeDaily("a1"),
              entry_created_at: "2027-01-01T10:00:00Z",
            },
            {
              entry_id: crypto.createHash("sha256").update("a2").digest("hex"),
              payload: makeDaily("a2"),
              entry_created_at: "2027-01-01T09:00:00Z",
            },
          ],
          error: null,
        };
      },
    });

    const res = await fetchCloudGrimoireEntries("user-a", { client, pageSize: 2 });
    assert.equal(res.ok, false);
    assert.equal(res.status, "account_changed");
    assert.equal(fetchCalls, 1, "Must stop immediately after detecting account switch");
  });

  // 7. Stale clear_generation is never automatically retried
  await run("Stale clear_generation returns conflict and never auto-retries", async () => {
    const entry = makeDaily("reading_daily_2027-01-01_stale");
    let rpcCallCount = 0;

    const client = makeFakeClient({
      rpcHandler: async () => {
        rpcCallCount += 1;
        return {
          data: {
            inserted: false,
            reason: "stale_clear_generation",
            currentClearGeneration: 4,
          },
          error: null,
        };
      },
    });

    const res = await saveCloudGrimoireEntry(entry, "user-a", 1, { client });
    assert.equal(res.ok, false);
    assert.equal(res.status, "stale_clear_generation");
    if (!res.ok && res.status === "stale_clear_generation") {
      assert.equal(res.currentClearGeneration, 4);
    }
    assert.equal(rpcCallCount, 1, "Must NEVER auto-retry stale_clear_generation with newer generation");
  });

  for (const line of results) console.log(line);
  console.log(`\nTotal: ${results.length} passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
