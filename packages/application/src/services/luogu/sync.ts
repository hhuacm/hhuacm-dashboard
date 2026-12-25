import type { Database, DatabaseTransaction } from "@hhuacm-dashboard/db";
import {
  luoguAcceptedProblem,
  luoguAccountStats,
} from "@hhuacm-dashboard/db/schema/luogu-account-stats";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import { eq } from "drizzle-orm";
import type { LuoguPracticePageData } from "../../external/online-judge-sources/luogu/api";
import { luoguSource } from "../../external/online-judge-sources/luogu/api";
import {
  getRefreshErrorMessage,
  truncateRefreshError,
} from "../../refresh/policy";
import { commitOjAccountRefresh } from "../oj-account/commit-refresh";
import type { OjAccountIdentity } from "../oj-account/queries";
import { parseNumericUid } from "../oj-account/uid";
import { summarizeLuoguPractice } from "./summary";

type LuoguPracticeLoader = typeof luoguSource.practice;

const acceptedProblemChunkSize = 300;

const chunks = <T>(items: T[], size: number) => {
  const result: T[][] = [];

  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }

  return result;
};

const writeAcceptedProblems = async (
  tx: DatabaseTransaction,
  account: OjAccountIdentity,
  problems: LuoguPracticePageData["passed"]
) => {
  await tx
    .delete(luoguAcceptedProblem)
    .where(eq(luoguAcceptedProblem.accountId, account.id));

  for (const chunk of chunks(problems, acceptedProblemChunkSize)) {
    await tx.insert(luoguAcceptedProblem).values(
      chunk.map((problem) => ({
        accountId: account.id,
        difficulty: problem.difficulty,
        name: problem.name,
        pid: problem.pid,
        type: problem.type,
      }))
    );
  }
};

export const syncLuoguAccountStats = async (
  db: Database,
  account: OjAccountIdentity,
  now = new Date(),
  loadPractice: LuoguPracticeLoader = luoguSource.practice
) => {
  const uid = parseNumericUid(account.externalId);

  if (uid === null) {
    throw new Error("Luogu UID is missing");
  }

  const practice = summarizeLuoguPractice(await loadPractice({ uid }));
  const stats = { ...practice.stats, fetchedAt: now, lastError: null };

  await commitOjAccountRefresh(db, account, async (tx) => {
    await writeAcceptedProblems(tx, account, practice.problems);

    if (account.handle !== practice.userName) {
      await tx
        .update(userOjAccount)
        .set({ handle: practice.userName })
        .where(eq(userOjAccount.id, account.id));
    }

    await tx
      .insert(luoguAccountStats)
      .values({ accountId: account.id, ...stats })
      .onConflictDoUpdate({
        set: stats,
        target: luoguAccountStats.accountId,
      });
  });
};

export const markLuoguAccountStatsRefreshFailed = async (
  db: Database,
  account: OjAccountIdentity,
  error: unknown
) => {
  const lastError = truncateRefreshError(getRefreshErrorMessage(error));

  await commitOjAccountRefresh(db, account, async (tx) => {
    await tx
      .insert(luoguAccountStats)
      .values({
        accountId: account.id,
        lastError,
      })
      .onConflictDoUpdate({
        set: {
          lastError,
        },
        target: luoguAccountStats.accountId,
      });
  });
};

export const deleteLuoguStats = async (
  db: Database | DatabaseTransaction,
  accountId: string
) => {
  await db
    .delete(luoguAcceptedProblem)
    .where(eq(luoguAcceptedProblem.accountId, accountId));
  await db
    .delete(luoguAccountStats)
    .where(eq(luoguAccountStats.accountId, accountId));
};
