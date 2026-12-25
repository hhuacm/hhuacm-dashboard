import { describe, expect, it } from "bun:test";
import { user } from "@hhuacm-dashboard/db/schema/auth";
import {
  luoguAcceptedProblem,
  luoguAccountStats,
} from "@hhuacm-dashboard/db/schema/luogu-account-stats";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import { eq } from "drizzle-orm";
import type { LuoguPracticePageData } from "../../external/online-judge-sources/luogu/api";
import { markAccountStatsRefreshFailed } from "../../refresh/account-stats";
import { deleteOjAccount, updateOjAccount } from "../oj-account/commands";
import { createServiceTestDb } from "../test-db";
import { syncLuoguAccountStats } from "./sync";

const createPractice = (
  passed: LuoguPracticePageData["passed"],
  passedProblemCount: null | number = passed.length
): LuoguPracticePageData => ({
  passed,
  user: {
    name: "forlight",
    passedProblemCount,
  },
});

const createLuoguAccount = async (
  db: Awaited<ReturnType<typeof createServiceTestDb>>
) => {
  await db.insert(user).values({
    email: "luogu@example.com",
    id: "user-luogu",
    name: "luogu",
    username: "luogu",
  });
  await db.insert(userOjAccount).values({
    externalId: "97238",
    handle: "97238",
    id: "account-luogu",
    platform: "luogu",
    userId: "user-luogu",
  });

  return {
    externalId: "97238",
    handle: "97238",
    id: "account-luogu",
  };
};

describe("Luogu sync", () => {
  for (const change of [updateOjAccount, deleteOjAccount]) {
    it(`discards outdated problems, stats, handle, and failure after ${change.name}`, async () => {
      const db = await createServiceTestDb();
      const account = await createLuoguAccount(db);

      await syncLuoguAccountStats(db, account, new Date(), async () => {
        await change(db, {
          externalId: "12345",
          platform: "luogu",
          userId: "user-luogu",
        });
        return createPractice([
          { difficulty: 1, name: "Old problem", pid: "P1001", type: "P" },
        ]);
      });
      await markAccountStatsRefreshFailed(
        db,
        "luogu",
        account,
        new Error("old request failed")
      );

      expect(await db.select().from(luoguAccountStats)).toEqual([]);
      expect(await db.select().from(luoguAcceptedProblem)).toEqual([]);
      const [currentAccount] = await db.select().from(userOjAccount);
      expect(currentAccount?.handle).toBe(
        change === updateOjAccount ? "12345" : undefined
      );
    });
  }

  it("writes stats and accepted problems from practice data", async () => {
    const db = await createServiceTestDb();
    const account = await createLuoguAccount(db);
    const now = new Date("2026-01-01T00:00:00.000Z");

    await syncLuoguAccountStats(db, account, now, async () =>
      createPractice(
        [
          { difficulty: 1, name: "A+B Problem", pid: "P1001", type: "P" },
          { difficulty: 7, name: "Hard Problem", pid: "P9999", type: "P" },
          {
            difficulty: 0,
            name: "Unrated Problem",
            pid: "P0000",
            type: "P",
          },
        ],
        4
      )
    );

    const [stats] = await db.select().from(luoguAccountStats);
    const [ojAccount] = await db
      .select()
      .from(userOjAccount)
      .where(eq(userOjAccount.id, account.id));
    const problems = await db
      .select()
      .from(luoguAcceptedProblem)
      .where(eq(luoguAcceptedProblem.accountId, account.id));

    expect(stats?.acceptedProblemCount).toBe(4);
    expect(stats?.acceptedWeightedScore).toBe(8);
    expect(stats?.averageAcceptedDifficulty).toBeCloseTo(8 / 3);
    expect(stats?.fetchedAt?.toISOString()).toBe(now.toISOString());
    expect(stats?.lastError).toBeNull();
    expect(ojAccount?.handle).toBe("forlight");
    expect(problems).toHaveLength(3);
  });

  it("uses the last entry for each PID in both details and stats", async () => {
    const db = await createServiceTestDb();
    const account = await createLuoguAccount(db);

    await syncLuoguAccountStats(db, account, new Date(), async () =>
      createPractice(
        [
          { difficulty: 1, name: "Old title", pid: "P1001", type: "P" },
          { difficulty: 2, name: "Another", pid: "P1002", type: "P" },
          { difficulty: 5, name: "New title", pid: "P1001", type: "P" },
        ],
        null
      )
    );

    const problems = await db.select().from(luoguAcceptedProblem);
    expect(problems).toHaveLength(2);
    expect(problems.find((problem) => problem.pid === "P1001")).toMatchObject({
      difficulty: 5,
      name: "New title",
    });
    const [stats] = await db.select().from(luoguAccountStats);
    expect(stats).toMatchObject({
      acceptedProblemCount: 2,
      acceptedWeightedScore: 7,
      averageAcceptedDifficulty: 3.5,
    });
  });

  it("replaces accepted problem snapshots on successful sync", async () => {
    const db = await createServiceTestDb();
    const account = await createLuoguAccount(db);
    const firstFetchedAt = new Date("2026-01-01T00:00:00.000Z");
    const secondFetchedAt = new Date("2026-01-02T00:00:00.000Z");

    await syncLuoguAccountStats(db, account, firstFetchedAt, async () =>
      createPractice([
        { difficulty: 1, name: "A+B Problem", pid: "P1001", type: "P" },
        { difficulty: 2, name: "Old Problem", pid: "P1002", type: "P" },
      ])
    );
    await syncLuoguAccountStats(db, account, secondFetchedAt, async () =>
      createPractice([
        {
          difficulty: 3,
          name: "A+B Problem Updated",
          pid: "P1001",
          type: "P",
        },
      ])
    );

    const problems = await db
      .select()
      .from(luoguAcceptedProblem)
      .where(eq(luoguAcceptedProblem.accountId, account.id));

    expect(problems).toHaveLength(1);
    expect(problems[0]?.pid).toBe("P1001");
    expect(problems[0]?.name).toBe("A+B Problem Updated");
    expect(problems[0]?.difficulty).toBe(3);
  });

  it("records failures without deleting existing accepted problems", async () => {
    const db = await createServiceTestDb();
    const account = await createLuoguAccount(db);
    const fetchedAt = new Date("2026-01-01T00:00:00.000Z");

    await syncLuoguAccountStats(db, account, fetchedAt, async () =>
      createPractice([
        { difficulty: 1, name: "A+B Problem", pid: "P1001", type: "P" },
      ])
    );
    await markAccountStatsRefreshFailed(
      db,
      "luogu",
      account,
      new Error("network failed")
    );

    const [stats] = await db.select().from(luoguAccountStats);
    const problems = await db.select().from(luoguAcceptedProblem);

    expect(stats?.fetchedAt?.toISOString()).toBe(fetchedAt.toISOString());
    expect(stats?.lastError).toBe("network failed");
    expect(problems).toHaveLength(1);
  });
});
