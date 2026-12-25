import type { Database } from "@hhuacm-dashboard/db";
import { codeforcesAccountStats } from "@hhuacm-dashboard/db/schema/codeforces-account-stats";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import { eq } from "drizzle-orm";
import type {
  CodeforcesSubmissionResult,
  CodeforcesUserInfoResult,
} from "../../external/online-judge-sources/codeforces/api";
import { codeforcesSource } from "../../external/online-judge-sources/codeforces/api";
import { commitOjAccountRefresh } from "../oj-account/commit-refresh";
import { summarizeAcceptedProblems } from "./summary";
import type { CodeforcesAccount } from "./types";

const oneMonthSeconds = 30 * 24 * 60 * 60;

const selectCodeforcesUserInfo = (
  userInfoList: CodeforcesUserInfoResult,
  externalId: string
) => {
  const [userInfo] = userInfoList;

  if (!userInfo) {
    throw new Error(`Codeforces user.info ${externalId} result is empty`);
  }

  return userInfo;
};

export const syncCodeforcesAccountStats = async (
  db: Database,
  account: CodeforcesAccount,
  now = new Date(),
  loaders: {
    loadUserInfo?: typeof codeforcesSource.userInfo;
    loadUserStatus?: typeof codeforcesSource.userStatus;
  } = {}
) => {
  const loadUserInfo = loaders.loadUserInfo ?? codeforcesSource.userInfo;
  const loadUserStatus = loaders.loadUserStatus ?? codeforcesSource.userStatus;
  const userInfo = selectCodeforcesUserInfo(
    await loadUserInfo({
      handles: account.externalId,
    }),
    account.externalId
  );

  const submissions: CodeforcesSubmissionResult = await loadUserStatus({
    handle: userInfo.handle,
  });
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const summary = summarizeAcceptedProblems(submissions, {
    acceptedSinceSeconds: nowSeconds - oneMonthSeconds,
  });
  const lastOnlineAt =
    userInfo.lastOnlineTimeSeconds === undefined
      ? null
      : new Date(userInfo.lastOnlineTimeSeconds * 1000);

  const stats = {
    acceptedProblemCount: summary.acceptedProblemCount,
    acceptedProblemCountInMonth: summary.acceptedProblemCountSince,
    fetchedAt: new Date(),
    lastError: null,
    lastOnlineAt,
    maxRating: userInfo.maxRating ?? null,
    rating: userInfo.rating ?? null,
  };

  await commitOjAccountRefresh(db, account, async (tx) => {
    await tx
      .insert(codeforcesAccountStats)
      .values({ accountId: account.id, ...stats })
      .onConflictDoUpdate({
        set: stats,
        target: codeforcesAccountStats.accountId,
      });

    if (account.handle !== userInfo.handle) {
      await tx
        .update(userOjAccount)
        .set({ handle: userInfo.handle })
        .where(eq(userOjAccount.id, account.id));
    }
  });
};
