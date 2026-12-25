import type { Database } from "@hhuacm-dashboard/db";
import { atcoderAccountStats } from "@hhuacm-dashboard/db/schema/atcoder-account-stats";
import type { AtCoderUserHistory } from "../../external/online-judge-sources/atcoder/api";
import { atcoderSource } from "../../external/online-judge-sources/atcoder/api";
import { commitOjAccountRefresh } from "../oj-account/commit-refresh";
import type { OjAccountIdentity } from "../oj-account/queries";

type AtcoderHistoryLoader = typeof atcoderSource.userHistory;
type AtcoderHistoryItem = AtCoderUserHistory[number];

const compareByEndTimeDesc = (
  left: AtcoderHistoryItem,
  right: AtcoderHistoryItem
) => Date.parse(right.EndTime) - Date.parse(left.EndTime);

const summarizeRatedHistory = (history: AtCoderUserHistory) => {
  const recentRatedHistory = history
    .filter((item) => item.IsRated)
    .toSorted(compareByEndTimeDesc);
  const [latestRatedContest] = recentRatedHistory;
  const recentPerformances = recentRatedHistory
    .slice(0, 3)
    .map((item) => item.Performance);

  return {
    rating: latestRatedContest?.NewRating ?? null,
    recentPerformanceAverage:
      recentPerformances.length === 0
        ? null
        : Math.floor(
            recentPerformances.reduce(
              (sum, performance) => sum + performance,
              0
            ) / recentPerformances.length
          ),
  };
};

export const syncAtcoderAccountStats = async (
  db: Database,
  account: OjAccountIdentity,
  now = new Date(),
  loadHistory: AtcoderHistoryLoader = atcoderSource.userHistory
) => {
  const summary = summarizeRatedHistory(
    await loadHistory({ userId: account.externalId })
  );
  const stats = { ...summary, fetchedAt: now, lastError: null };

  await commitOjAccountRefresh(db, account, async (tx) => {
    await tx
      .insert(atcoderAccountStats)
      .values({ accountId: account.id, ...stats })
      .onConflictDoUpdate({
        set: stats,
        target: atcoderAccountStats.accountId,
      });
  });
};
