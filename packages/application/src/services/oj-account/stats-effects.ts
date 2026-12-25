import type { Database, DatabaseTransaction } from "@hhuacm-dashboard/db";
import { currentMember } from "@hhuacm-dashboard/db/schema/current-member";
import { luoguAcceptedProblem } from "@hhuacm-dashboard/db/schema/luogu-account-stats";
import type { OjPlatform } from "@hhuacm-dashboard/domain";
import { eq } from "drizzle-orm";
import { accountStatsByPlatform } from "../../refresh/account-stats";
import {
  deleteRefreshRequest,
  enqueueRefreshRequests,
  type RefreshQueueDatabase,
  type RefreshRequestKind,
} from "../../refresh/request-store";
import { userAwardsFromLuoguRefreshKind } from "../../refresh/user-awards";
import { deleteLuoguUserAwards } from "../profile-awards";
import { listInternalOjAccountsByUserId } from "./queries";

export interface AccountStatsEffectTarget {
  id: string;
  platform: OjPlatform;
}

const refreshKinds = (platform: OjPlatform): RefreshRequestKind[] => {
  const { kind } = accountStatsByPlatform[platform];
  return platform === "luogu" ? [kind, userAwardsFromLuoguRefreshKind] : [kind];
};

const clearOjAccountRefreshRequests = async (
  db: RefreshQueueDatabase,
  account: AccountStatsEffectTarget
) => {
  for (const kind of refreshKinds(account.platform)) {
    await deleteRefreshRequest(db, {
      kind,
      targetId: account.id,
    });
  }
};

export const resetOjAccountStatsEffects = async (
  db: Database | DatabaseTransaction,
  account: AccountStatsEffectTarget,
  userId: string
) => {
  const { table } = accountStatsByPlatform[account.platform];
  await db.delete(table).where(eq(table.accountId, account.id));

  if (account.platform === "luogu") {
    await db
      .delete(luoguAcceptedProblem)
      .where(eq(luoguAcceptedProblem.accountId, account.id));
    await deleteLuoguUserAwards(db, userId);
  }

  await clearOjAccountRefreshRequests(db, account);
};

export const clearOjAccountRefreshRequestsForUser = async (
  db: Database | DatabaseTransaction,
  userId: string
) => {
  const accounts = await listInternalOjAccountsByUserId(db, userId);

  for (const account of accounts) {
    await clearOjAccountRefreshRequests(db, account);
  }
};

const isCurrentMember = async (db: RefreshQueueDatabase, userId: string) => {
  const [currentMemberRow] = await db
    .select({ userId: currentMember.userId })
    .from(currentMember)
    .where(eq(currentMember.userId, userId))
    .limit(1);

  return Boolean(currentMemberRow);
};

export const requestOjAccountRefreshEffectsIfNeeded = async (
  db: RefreshQueueDatabase,
  account: AccountStatsEffectTarget,
  userId: string
) => {
  if (!(await isCurrentMember(db, userId))) {
    return;
  }

  for (const kind of refreshKinds(account.platform)) {
    await enqueueRefreshRequests(db, {
      kind,
      targetIds: [account.id],
    });
  }
};
