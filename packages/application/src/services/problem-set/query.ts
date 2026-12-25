import type { Database } from "@hhuacm-dashboard/db";
import { currentMember } from "@hhuacm-dashboard/db/schema/current-member";
import {
  luoguAcceptedProblem,
  luoguAccountStats,
} from "@hhuacm-dashboard/db/schema/luogu-account-stats";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import {
  problemSet,
  problemSetProblem,
} from "@hhuacm-dashboard/db/schema/problem-set";
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { ApplicationError } from "../../errors";
import { requestAccountStatsOnRead } from "../../refresh/account-stats";
import { enqueueLuoguProblemDetailsJobs } from "../../refresh/jobs/luogu-problem-details";
import {
  problemFields,
  problemSetFields,
  toProblemSetSummary,
  toPublicProblem,
} from "./snapshot";

const getProblemSetOrThrow = async (db: Database, id: string) => {
  const [item] = await db
    .select(problemSetFields)
    .from(problemSet)
    .where(eq(problemSet.id, id))
    .limit(1);

  if (!item) {
    throw new ApplicationError({
      code: "NOT_FOUND",
      message: `Problem set does not exist: ${id}`,
    });
  }

  return item;
};

const getViewerProgressAccountId = async (
  db: Database,
  userId: string | null
) => {
  if (userId === null) {
    return null;
  }
  const account = await db
    .select({
      accountId: userOjAccount.id,
      currentMemberId: currentMember.userId,
      fetchedAt: luoguAccountStats.fetchedAt,
      lastError: luoguAccountStats.lastError,
    })
    .from(userOjAccount)
    .leftJoin(currentMember, eq(currentMember.userId, userOjAccount.userId))
    .leftJoin(
      luoguAccountStats,
      eq(luoguAccountStats.accountId, userOjAccount.id)
    )
    .where(
      and(eq(userOjAccount.userId, userId), eq(userOjAccount.platform, "luogu"))
    )
    .get();
  if (account?.currentMemberId) {
    await requestAccountStatsOnRead(db, {
      accounts: [account],
      platform: "luogu",
    });
  }
  // A missing snapshot means progress is unknown, even with a bound account.
  return account?.fetchedAt ? account.accountId : null;
};

const acceptedByViewer = (db: Database, accountId: string) =>
  inArray(
    problemSetProblem.pid,
    db
      .select({ pid: luoguAcceptedProblem.pid })
      .from(luoguAcceptedProblem)
      .where(eq(luoguAcceptedProblem.accountId, accountId))
  );

export const listProblemSets = async (
  db: Database,
  input: { currentUserId: null | string }
) => {
  const accountId = await getViewerProgressAccountId(db, input.currentUserId);
  const rows = await db
    .select({
      ...problemSetFields,
      problemCount: count(problemSetProblem.pid),
      completedProblemCount:
        accountId === null
          ? sql<null>`null`
          : sql<number>`count(*) filter (where ${acceptedByViewer(db, accountId)})`,
    })
    .from(problemSet)
    .leftJoin(
      problemSetProblem,
      eq(problemSetProblem.problemSetId, problemSet.id)
    )
    .groupBy(problemSet.id)
    .orderBy(asc(problemSet.createdAt), asc(problemSet.id));

  return rows.map((row) => ({
    ...toProblemSetSummary(row),
    problemCount: row.problemCount,
    completedProblemCount: row.completedProblemCount,
  }));
};

export const getProblemSet = async (
  db: Database,
  input: { currentUserId: null | string; id: string }
) => {
  const item = await getProblemSetOrThrow(db, input.id);
  const accountId = await getViewerProgressAccountId(db, input.currentUserId);
  const problems = await db
    .select({
      ...problemFields,
      accepted:
        accountId === null ? sql<null>`null` : acceptedByViewer(db, accountId),
    })
    .from(problemSetProblem)
    .where(eq(problemSetProblem.problemSetId, item.id))
    .orderBy(asc(problemSetProblem.sortOrder));

  const missingDetailPids = problems
    .filter((problem) => problem.title === null || problem.difficulty === null)
    .map((problem) => problem.pid);
  await enqueueLuoguProblemDetailsJobs(db, missingDetailPids);

  return {
    ...toProblemSetSummary(item),
    problems: problems.map((problem) => ({
      ...toPublicProblem(problem),
      accepted: problem.accepted === null ? null : Boolean(problem.accepted),
    })),
  };
};

export const listProblemSetCompletions = async (db: Database, id: string) => {
  await getProblemSetOrThrow(db, id);

  return await db
    .select({
      completedProblemCount: count(luoguAcceptedProblem.pid),
      grade: currentMember.grade,
      memberStatus: currentMember.memberStatus,
      realName: currentMember.realName,
      userId: currentMember.userId,
      username: currentMember.username,
    })
    .from(problemSetProblem)
    .innerJoin(
      luoguAcceptedProblem,
      eq(luoguAcceptedProblem.pid, problemSetProblem.pid)
    )
    .innerJoin(
      userOjAccount,
      and(
        eq(userOjAccount.id, luoguAcceptedProblem.accountId),
        eq(userOjAccount.platform, "luogu")
      )
    )
    .innerJoin(currentMember, eq(currentMember.userId, userOjAccount.userId))
    .where(eq(problemSetProblem.problemSetId, id))
    .groupBy(
      currentMember.userId,
      currentMember.username,
      currentMember.grade,
      currentMember.memberStatus,
      currentMember.realName
    );
};
