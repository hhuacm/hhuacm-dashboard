import { describe, expect, it } from "bun:test";
import { atcoderAccountStats } from "@hhuacm-dashboard/db/schema/atcoder-account-stats";
import { user } from "@hhuacm-dashboard/db/schema/auth";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import type { AtCoderUserHistory } from "../../external/online-judge-sources/atcoder/api";
import { markAccountStatsRefreshFailed } from "../../refresh/account-stats";
import { deleteOjAccount, updateOjAccount } from "../oj-account/commands";
import { updateUserProfile } from "../profile";
import { createServiceTestDb } from "../test-db";
import { syncAtcoderAccountStats } from "./sync";

const createHistoryItem = (
  input: Partial<AtCoderUserHistory[number]>
): AtCoderUserHistory[number] => ({
  EndTime: input.EndTime ?? "2026-01-01T22:40:00+09:00",
  IsRated: input.IsRated ?? true,
  NewRating: input.NewRating ?? 0,
  Performance: input.Performance ?? 0,
});

const createAtcoderAccount = async (
  db: Awaited<ReturnType<typeof createServiceTestDb>>
) => {
  await db.insert(user).values({
    email: "atcoder@example.com",
    id: "user-atcoder",
    name: "atcoder",
    username: "atcoder",
  });
  await db.insert(userOjAccount).values({
    externalId: "forlight",
    handle: "forlight",
    id: "account-atcoder",
    platform: "atcoder",
    userId: "user-atcoder",
  });

  return {
    externalId: "forlight",
    handle: "forlight",
    id: "account-atcoder",
  };
};

describe("AtCoder sync", () => {
  for (const change of [updateOjAccount, deleteOjAccount]) {
    it(`discards outdated success and failure results after ${change.name}`, async () => {
      const db = await createServiceTestDb();
      const account = await createAtcoderAccount(db);

      await syncAtcoderAccountStats(db, account, new Date(), async () => {
        await change(db, {
          externalId: "replacement",
          platform: "atcoder",
          userId: "user-atcoder",
        });
        return [createHistoryItem({ NewRating: 1000 })];
      });
      await markAccountStatsRefreshFailed(
        db,
        "atcoder",
        account,
        new Error("old request failed")
      );

      expect(await db.select().from(atcoderAccountStats)).toEqual([]);
    });
  }

  for (const memberStatus of ["frozen", "retired"] as const) {
    it(`preserves cached stats when a member becomes ${memberStatus} during refresh`, async () => {
      const db = await createServiceTestDb();
      const account = await createAtcoderAccount(db);
      await db.insert(atcoderAccountStats).values({
        accountId: account.id,
        fetchedAt: new Date("2026-01-01T00:00:00Z"),
        rating: 1000,
      });
      const cached = await db.select().from(atcoderAccountStats);

      await syncAtcoderAccountStats(db, account, new Date(), async () => {
        await updateUserProfile(db, {
          userId: "user-atcoder",
          values: { memberStatus },
        });
        return [createHistoryItem({ NewRating: 2000 })];
      });
      await markAccountStatsRefreshFailed(
        db,
        "atcoder",
        account,
        new Error("late failure")
      );

      expect(await db.select().from(atcoderAccountStats)).toEqual(cached);
    });
  }

  it("writes latest rated rating and recent rated performance average", async () => {
    const db = await createServiceTestDb();
    const account = await createAtcoderAccount(db);
    const now = new Date("2026-01-04T00:00:00.000Z");

    await syncAtcoderAccountStats(db, account, now, async () => [
      createHistoryItem({
        EndTime: "2026-01-01T22:40:00+09:00",
        NewRating: 300,
        Performance: 300,
      }),
      createHistoryItem({
        EndTime: "2026-01-04T22:40:00+09:00",
        IsRated: false,
        NewRating: 999,
        Performance: 999,
      }),
      createHistoryItem({
        EndTime: "2026-01-02T22:40:00+09:00",
        NewRating: 450,
        Performance: 451,
      }),
      createHistoryItem({
        EndTime: "2026-01-03T22:40:00+09:00",
        NewRating: 584,
        Performance: 711,
      }),
      createHistoryItem({
        EndTime: "2025-12-31T22:40:00+09:00",
        NewRating: 200,
        Performance: 200,
      }),
    ]);

    const [stats] = await db.select().from(atcoderAccountStats);

    expect(stats?.rating).toBe(584);
    expect(stats?.recentPerformanceAverage).toBe(
      Math.floor((711 + 451 + 300) / 3)
    );
    expect(stats?.fetchedAt?.toISOString()).toBe(now.toISOString());
    expect(stats?.lastError).toBeNull();
  });

  it("writes null stats when there are no rated contests", async () => {
    const db = await createServiceTestDb();
    const account = await createAtcoderAccount(db);

    await syncAtcoderAccountStats(
      db,
      account,
      new Date("2026-01-01T00:00:00.000Z"),
      async () => [
        createHistoryItem({
          IsRated: false,
          NewRating: 999,
          Performance: 999,
        }),
      ]
    );

    const [stats] = await db.select().from(atcoderAccountStats);

    expect(stats?.rating).toBeNull();
    expect(stats?.recentPerformanceAverage).toBeNull();
  });

  it("records failures without overwriting fetched stats", async () => {
    const db = await createServiceTestDb();
    const account = await createAtcoderAccount(db);
    const fetchedAt = new Date("2026-01-01T00:00:00.000Z");

    await syncAtcoderAccountStats(db, account, fetchedAt, async () => [
      createHistoryItem({ NewRating: 584, Performance: 711 }),
    ]);
    await markAccountStatsRefreshFailed(
      db,
      "atcoder",
      account,
      new Error("network failed")
    );

    const [stats] = await db.select().from(atcoderAccountStats);

    expect(stats?.rating).toBe(584);
    expect(stats?.fetchedAt?.toISOString()).toBe(fetchedAt.toISOString());
    expect(stats?.lastError).toBe("network failed");
  });
});
