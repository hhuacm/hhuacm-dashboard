import type { Database } from "@hhuacm-dashboard/db";
import {
  luoguAcceptedProblem,
  luoguAccountStats,
} from "@hhuacm-dashboard/db/schema/luogu-account-stats";
import { luoguDifficultyLabels } from "@hhuacm-dashboard/domain";
import { count, eq } from "drizzle-orm";
import { ensureAccountStatsRefresh } from "../../refresh/account-stats";
import type { RefreshSyncStatus } from "../../refresh/sync-status";
import type { OjAccountIdentity } from "../oj-account/queries";
import { parseNumericUid } from "../oj-account/uid";

interface PublicLuoguDifficultyCount {
  count: number;
  difficulty: number;
  label: string;
}

export interface PublicLuoguStats {
  acceptedProblemCount: null | number;
  acceptedWeightedScore: null | number;
  averageAcceptedDifficulty: null | number;
  difficultyCounts: PublicLuoguDifficultyCount[];
  fetchedAt: null | string;
  syncStatus: RefreshSyncStatus;
}

const getLuoguStats = async (db: Database, accountId: string) =>
  (
    await db
      .select({
        acceptedProblemCount: luoguAccountStats.acceptedProblemCount,
        acceptedWeightedScore: luoguAccountStats.acceptedWeightedScore,
        averageAcceptedDifficulty: luoguAccountStats.averageAcceptedDifficulty,
        fetchedAt: luoguAccountStats.fetchedAt,
        lastError: luoguAccountStats.lastError,
      })
      .from(luoguAccountStats)
      .where(eq(luoguAccountStats.accountId, accountId))
      .limit(1)
  )[0] ?? null;

const getDifficultyCounts = async (db: Database, accountId: string) =>
  await db
    .select({
      count: count(),
      difficulty: luoguAcceptedProblem.difficulty,
    })
    .from(luoguAcceptedProblem)
    .where(eq(luoguAcceptedProblem.accountId, accountId))
    .groupBy(luoguAcceptedProblem.difficulty);

const toDifficultyCounts = (
  rows: Awaited<ReturnType<typeof getDifficultyCounts>>
) => {
  const counts = new Map(rows.map((row) => [row.difficulty, row.count]));
  return luoguDifficultyLabels.map((label, difficulty) => ({
    count: counts.get(difficulty) ?? 0,
    difficulty,
    label,
  }));
};

const emptyStats = (syncStatus: RefreshSyncStatus): PublicLuoguStats => ({
  acceptedProblemCount: null,
  acceptedWeightedScore: null,
  averageAcceptedDifficulty: null,
  difficultyCounts: toDifficultyCounts([]),
  fetchedAt: null,
  syncStatus,
});

export const getLuoguStatsForProfile = async (
  db: Database,
  account: OjAccountIdentity
): Promise<PublicLuoguStats | null> => {
  if (parseNumericUid(account.externalId) === null) {
    return emptyStats("empty");
  }

  const currentStats = await getLuoguStats(db, account.id);
  const syncStatus = await ensureAccountStatsRefresh(db, {
    accountId: account.id,
    fetchedAt: currentStats?.fetchedAt ?? null,
    lastError: currentStats?.lastError ?? null,
    platform: "luogu",
  });

  if (!currentStats?.fetchedAt) {
    return emptyStats(syncStatus);
  }

  const difficultyCounts = toDifficultyCounts(
    await getDifficultyCounts(db, account.id)
  );

  return {
    acceptedProblemCount: currentStats.acceptedProblemCount,
    acceptedWeightedScore: currentStats.acceptedWeightedScore,
    averageAcceptedDifficulty: currentStats.averageAcceptedDifficulty,
    difficultyCounts,
    fetchedAt: currentStats.fetchedAt.toISOString(),
    syncStatus,
  };
};
