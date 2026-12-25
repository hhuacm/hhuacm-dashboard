import type { Database } from "@hhuacm-dashboard/db";
import { atcoderAccountStats } from "@hhuacm-dashboard/db/schema/atcoder-account-stats";
import { codeforcesAccountStats } from "@hhuacm-dashboard/db/schema/codeforces-account-stats";
import { currentMember } from "@hhuacm-dashboard/db/schema/current-member";
import { luoguAccountStats } from "@hhuacm-dashboard/db/schema/luogu-account-stats";
import { nowcoderAccountStats } from "@hhuacm-dashboard/db/schema/nowcoder-account-stats";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import {
  type OjPlatform,
  ojPlatforms,
  type RefreshSyncStatus,
} from "@hhuacm-dashboard/domain";
import { and, eq, isNull, lte, or } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { syncAtcoderAccountStats } from "../services/atcoder/sync";
import { syncCodeforcesAccountStats } from "../services/codeforces/sync";
import { syncLuoguAccountStats } from "../services/luogu/sync";
import { syncNowcoderAccountStats } from "../services/nowcoder/sync";
import { commitOjAccountRefresh } from "../services/oj-account/commit-refresh";
import type { OjAccountIdentity } from "../services/oj-account/queries";
import {
  getRefreshErrorMessage,
  refreshDefaults,
  shouldRefreshOnRead,
  truncateRefreshError,
} from "./policy";
import {
  enqueueRefreshRequests,
  getQueuedRefreshTargetIds,
  type RefreshRequestKind,
} from "./request-store";
import { getRefreshSyncStatus } from "./sync-status";

export const accountStatsByPlatform = {
  atcoder: {
    kind: "atcoder.accountStats",
    table: atcoderAccountStats,
    sync: syncAtcoderAccountStats,
  },
  codeforces: {
    kind: "codeforces.accountStats",
    table: codeforcesAccountStats,
    sync: syncCodeforcesAccountStats,
  },
  luogu: {
    kind: "luogu.accountStats",
    table: luoguAccountStats,
    sync: syncLuoguAccountStats,
  },
  nowcoder: {
    kind: "nowcoder.accountStats",
    table: nowcoderAccountStats,
    sync: syncNowcoderAccountStats,
  },
} as const satisfies Record<
  OjPlatform,
  {
    kind: RefreshRequestKind;
    table: SQLiteTable;
    sync: (db: Database, account: OjAccountIdentity) => Promise<void>;
  }
>;

interface AccountStatsRefreshSnapshot {
  accountId: string;
  fetchedAt: Date | null;
  lastError: null | string;
}

interface AccountStatsRefreshStatuses {
  syncStatusOf: (account: AccountStatsRefreshSnapshot) => RefreshSyncStatus;
}

export const ensureAccountStatsRefresh = async (
  db: Database,
  input: AccountStatsRefreshSnapshot & {
    now?: Date;
    platform: OjPlatform;
  }
): Promise<RefreshSyncStatus> =>
  (
    await ensureAccountStatsRefreshes(db, {
      accounts: [input],
      now: input.now,
      platform: input.platform,
    })
  ).syncStatusOf(input);

interface AccountStatsRefreshInput {
  accounts: readonly AccountStatsRefreshSnapshot[];
  now?: Date;
  platform: OjPlatform;
}

export const requestAccountStatsOnRead = (
  db: Database,
  { accounts, platform, now = new Date() }: AccountStatsRefreshInput
) =>
  enqueueRefreshRequests(db, {
    kind: accountStatsByPlatform[platform].kind,
    targetIds: accounts
      .filter((account) =>
        shouldRefreshOnRead(account, now, refreshDefaults.accountStatsTtlMs)
      )
      .map((account) => account.accountId),
  });

export const ensureAccountStatsRefreshes = async (
  db: Database,
  input: AccountStatsRefreshInput
): Promise<AccountStatsRefreshStatuses> => {
  await requestAccountStatsOnRead(db, input);
  const queuedAccountIds = await getQueuedRefreshTargetIds(db, {
    kind: accountStatsByPlatform[input.platform].kind,
    targetIds: input.accounts.map((account) => account.accountId),
  });
  return {
    syncStatusOf: (account) =>
      getRefreshSyncStatus({
        fetchedAt: account.fetchedAt,
        isQueued: queuedAccountIds.has(account.accountId),
        lastError: account.lastError,
      }),
  };
};

export const markAccountStatsRefreshFailed = async (
  db: Database,
  platform: OjPlatform,
  account: OjAccountIdentity,
  error: unknown
) => {
  const { table } = accountStatsByPlatform[platform];
  const lastError = truncateRefreshError(getRefreshErrorMessage(error));
  await commitOjAccountRefresh(db, account, async (tx) => {
    await tx
      .insert(table)
      .values({ accountId: account.id, lastError })
      .onConflictDoUpdate({ target: table.accountId, set: { lastError } });
  });
};

const accountFields = {
  externalId: userOjAccount.externalId,
  handle: userOjAccount.handle,
  id: userOjAccount.id,
} as const;

const createAccountStatsRefreshHandler =
  (platform: OjPlatform) => async (db: Database, targetId: string) => {
    const [account] = await db
      .select(accountFields)
      .from(userOjAccount)
      .innerJoin(currentMember, eq(currentMember.userId, userOjAccount.userId))
      .where(
        and(
          eq(userOjAccount.id, targetId),
          eq(userOjAccount.platform, platform)
        )
      )
      .limit(1);

    if (!account) {
      return;
    }

    try {
      await accountStatsByPlatform[platform].sync(db, account);
    } catch (error) {
      await markAccountStatsRefreshFailed(db, platform, account, error);
    }
  };

export const accountStatsRefreshHandlers = {
  [accountStatsByPlatform.atcoder.kind]:
    createAccountStatsRefreshHandler("atcoder"),
  [accountStatsByPlatform.codeforces.kind]:
    createAccountStatsRefreshHandler("codeforces"),
  [accountStatsByPlatform.luogu.kind]:
    createAccountStatsRefreshHandler("luogu"),
  [accountStatsByPlatform.nowcoder.kind]:
    createAccountStatsRefreshHandler("nowcoder"),
};

export const enqueueDueAccountStatsRequests = async (
  db: Database,
  now: Date
) => {
  const dueBefore = new Date(now.getTime() - refreshDefaults.accountStatsTtlMs);
  for (const platform of ojPlatforms.toSorted()) {
    const { table, kind } = accountStatsByPlatform[platform];
    const dueAccounts = await db
      .select({ id: userOjAccount.id })
      .from(userOjAccount)
      .innerJoin(currentMember, eq(currentMember.userId, userOjAccount.userId))
      .leftJoin(table, eq(table.accountId, userOjAccount.id))
      .where(
        and(
          eq(userOjAccount.platform, platform),
          or(isNull(table.fetchedAt), lte(table.fetchedAt, dueBefore))
        )
      );

    await enqueueRefreshRequests(db, {
      kind,
      targetIds: dueAccounts.map((account) => account.id),
    });
  }
};
