import { describe, expect, it } from "bun:test";
import { user } from "@hhuacm-dashboard/db/schema/auth";
import { codeforcesAccountStats } from "@hhuacm-dashboard/db/schema/codeforces-account-stats";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import { refreshRequest } from "@hhuacm-dashboard/db/schema/refresh-request";
import type { MemberStatus } from "@hhuacm-dashboard/domain";
import { eq } from "drizzle-orm";

import { createServiceTestDb } from "../test-db";
import {
  addOjAccount,
  deleteOjAccount,
  updateOjAccount,
  upsertOjAccount,
} from "./commands";

type TestDatabase = Awaited<ReturnType<typeof createServiceTestDb>>;

const createUser = async (
  db: TestDatabase,
  input: {
    id: string;
    memberStatus?: MemberStatus;
  }
) => {
  await db.insert(user).values({
    email: `${input.id}@example.com`,
    id: input.id,
    memberStatus: input.memberStatus,
    name: input.id,
    username: input.id,
  });
};

const createCodeforcesAccountWithStats = async (db: TestDatabase) => {
  const fetchedAt = new Date();

  await createUser(db, { id: "active-user", memberStatus: "active" });
  await db.insert(userOjAccount).values({
    externalId: "old-handle",
    handle: "old-handle",
    id: "codeforces-account",
    platform: "codeforces",
    userId: "active-user",
  });
  await db.insert(codeforcesAccountStats).values({
    accountId: "codeforces-account",
    fetchedAt,
    rating: 1200,
  });
  await db.insert(refreshRequest).values({
    kind: "codeforces.accountStats",
    targetId: "codeforces-account",
  });
};

describe("addOjAccount", () => {
  it("enqueues current-member stats refreshes", async () => {
    const db = await createServiceTestDb();

    await createUser(db, { id: "active-user", memberStatus: "active" });
    await createUser(db, { id: "active-luogu-user", memberStatus: "active" });
    await createUser(db, {
      id: "active-atcoder-user",
      memberStatus: "active",
    });
    await createUser(db, {
      id: "active-nowcoder-user",
      memberStatus: "active",
    });
    await createUser(db, { id: "retired-user", memberStatus: "retired" });
    await createUser(db, {
      id: "retired-luogu-user",
      memberStatus: "retired",
    });

    await addOjAccount(db, {
      externalId: "activeHandle",
      platform: "codeforces",
      userId: "active-user",
    });
    await addOjAccount(db, {
      externalId: "retiredHandle",
      platform: "codeforces",
      userId: "retired-user",
    });
    await addOjAccount(db, {
      externalId: "97238",
      platform: "luogu",
      userId: "active-luogu-user",
    });
    await addOjAccount(db, {
      externalId: "forlight",
      platform: "atcoder",
      userId: "active-atcoder-user",
    });
    await addOjAccount(db, {
      externalId: "660255087",
      platform: "nowcoder",
      userId: "active-nowcoder-user",
    });
    await addOjAccount(db, {
      externalId: "93247",
      platform: "luogu",
      userId: "retired-luogu-user",
    });

    const refreshRequests = await db.select().from(refreshRequest);
    const luoguAccounts = await db
      .select({
        externalId: userOjAccount.externalId,
        handle: userOjAccount.handle,
      })
      .from(userOjAccount)
      .where(eq(userOjAccount.platform, "luogu"));

    expect(refreshRequests).toHaveLength(5);
    expect(refreshRequests.map((request) => request.kind).sort()).toEqual([
      "atcoder.accountStats",
      "codeforces.accountStats",
      "luogu.accountStats",
      "nowcoder.accountStats",
      "user.awardsFromLuogu",
    ]);
    expect(luoguAccounts).toEqual(
      expect.arrayContaining([
        {
          externalId: "97238",
          handle: "97238",
        },
        {
          externalId: "93247",
          handle: "93247",
        },
      ])
    );
  });

  it("rejects the exact same external ID on the same platform", async () => {
    const db = await createServiceTestDb();

    await createUser(db, { id: "first-user" });
    await createUser(db, { id: "second-user" });

    await addOjAccount(db, {
      externalId: "same-id",
      platform: "atcoder",
      userId: "first-user",
    });

    await expect(
      addOjAccount(db, {
        externalId: "same-id",
        platform: "atcoder",
        userId: "second-user",
      })
    ).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("allows matching display handles with different external IDs", async () => {
    const db = await createServiceTestDb();

    await createUser(db, { id: "first-user" });
    await createUser(db, { id: "second-user" });

    await db.insert(userOjAccount).values({
      externalId: "first-id",
      handle: "same-handle",
      platform: "nowcoder",
      userId: "first-user",
    });

    await expect(
      addOjAccount(db, {
        externalId: "second-id",
        platform: "nowcoder",
        userId: "second-user",
      })
    ).resolves.toMatchObject({
      externalId: "second-id",
      handle: "second-id",
    });
  });
});

describe("updateOjAccount", () => {
  it("preserves synced data and pending work when saving the same binding", async () => {
    const db = await createServiceTestDb();
    await createCodeforcesAccountWithStats(db);
    await db.update(userOjAccount).set({ handle: "Old-Handle" });
    const requests = await db.select().from(refreshRequest);
    const stats = await db.select().from(codeforcesAccountStats);
    const input = {
      externalId: "old-handle",
      platform: "codeforces",
      userId: "active-user",
    } as const;

    await expect(addOjAccount(db, input)).rejects.toMatchObject({
      code: "CONFLICT",
    });
    for (const save of [updateOjAccount, upsertOjAccount]) {
      expect(await save(db, input)).toEqual({
        externalId: "old-handle",
        handle: "Old-Handle",
        platform: "codeforces",
      });
    }
    expect(await db.select().from(codeforcesAccountStats)).toEqual(stats);
    expect(await db.select().from(refreshRequest)).toEqual(requests);
  });

  it("requires a binding for update and allows an admin to create it", async () => {
    const db = await createServiceTestDb();
    await createUser(db, { id: "member" });
    const input = {
      externalId: "123",
      platform: "luogu",
      userId: "member",
    } as const;
    await expect(updateOjAccount(db, input)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(await upsertOjAccount(db, input)).toEqual({
      externalId: "123",
      handle: "123",
      platform: "luogu",
    });
    expect(await db.select().from(refreshRequest)).toHaveLength(2);
  });

  it("rejects a replacement owned by another member without clearing the current stats", async () => {
    const db = await createServiceTestDb();
    await createCodeforcesAccountWithStats(db);
    await createUser(db, { id: "other" });
    const target = { externalId: "taken", platform: "codeforces" } as const;
    await addOjAccount(db, { ...target, userId: "other" });
    const stats = await db.select().from(codeforcesAccountStats);
    for (const save of [updateOjAccount, upsertOjAccount]) {
      await expect(
        save(db, { ...target, userId: "active-user" })
      ).rejects.toMatchObject({ code: "CONFLICT" });
    }
    expect(await db.select().from(codeforcesAccountStats)).toEqual(stats);
  });

  it("updates the identity, clears old stats, and requests a refresh", async () => {
    const db = await createServiceTestDb();
    await createCodeforcesAccountWithStats(db);

    await updateOjAccount(db, {
      externalId: "new-handle",
      platform: "codeforces",
      userId: "active-user",
    });

    const [account] = await db.select().from(userOjAccount);
    const stats = await db.select().from(codeforcesAccountStats);
    const requests = await db.select().from(refreshRequest);

    expect(account).toMatchObject({
      externalId: "new-handle",
      handle: "new-handle",
      id: "codeforces-account",
      platform: "codeforces",
      userId: "active-user",
    });
    expect(stats).toEqual([]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      kind: "codeforces.accountStats",
      targetId: "codeforces-account",
    });
  });
});

describe("deleteOjAccount", () => {
  it("deletes the account, stats, and refresh request", async () => {
    const db = await createServiceTestDb();
    await createCodeforcesAccountWithStats(db);

    await deleteOjAccount(db, {
      platform: "codeforces",
      userId: "active-user",
    });

    expect(await db.select().from(userOjAccount)).toEqual([]);
    expect(await db.select().from(codeforcesAccountStats)).toEqual([]);
    expect(await db.select().from(refreshRequest)).toEqual([]);
  });
});
