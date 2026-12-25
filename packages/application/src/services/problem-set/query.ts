import type { Database } from "@hhuacm-dashboard/db";
import { currentMember } from "@hhuacm-dashboard/db/schema/current-member";
import { luoguAcceptedProblem } from "@hhuacm-dashboard/db/schema/luogu-account-stats";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import {
  problemSet,
  problemSetProblem,
} from "@hhuacm-dashboard/db/schema/problem-set";
import { and, asc, count, eq } from "drizzle-orm";
import { ApplicationError } from "../../errors";
import { enqueueLuoguProblemDetailsJobs } from "../../refresh/jobs/luogu-problem-details";
import {
  attachAcceptedStatus,
  getCurrentLuoguCompletionSource,
} from "./completion";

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

const getProblemSetProblems = (db: Database, problemSetId: string) =>
  db
    .select(problemFields)
    .from(problemSetProblem)
    .where(eq(problemSetProblem.problemSetId, problemSetId))
    .orderBy(asc(problemSetProblem.sortOrder));

const requestMissingProblemDetailsRefreshes = async (
  db: Database,
  problems: Awaited<ReturnType<typeof getProblemSetProblems>>
) => {
  const missingDetailPids = problems
    .filter((problem) => problem.title === null || problem.difficulty === null)
    .map((problem) => problem.pid);

  await enqueueLuoguProblemDetailsJobs(db, missingDetailPids);
};

export const listProblemSets = async (
  db: Database,
  input: { currentUserId: null | string }
) => {
  const rows = await db
    .select({
      ...problemSetFields,
      problemCount: count(problemSetProblem.pid),
    })
    .from(problemSet)
    .leftJoin(
      problemSetProblem,
      eq(problemSetProblem.problemSetId, problemSet.id)
    )
    .groupBy(problemSet.id)
    .orderBy(asc(problemSet.createdAt), asc(problemSet.id));

  const completionSource = await getCurrentLuoguCompletionSource(
    db,
    input.currentUserId
  );

  if (!completionSource) {
    return rows.map((row) => ({
      completedProblemCount: null,
      ...toProblemSetSummary(row),
      problemCount: row.problemCount,
    }));
  }

  const acceptedRows = await db
    .select({
      problemSetId: problemSetProblem.problemSetId,
    })
    .from(problemSetProblem)
    .innerJoin(
      luoguAcceptedProblem,
      and(
        eq(luoguAcceptedProblem.pid, problemSetProblem.pid),
        eq(luoguAcceptedProblem.accountId, completionSource.accountId)
      )
    );
  const completedCounts = new Map<string, number>();

  for (const row of acceptedRows) {
    completedCounts.set(
      row.problemSetId,
      (completedCounts.get(row.problemSetId) ?? 0) + 1
    );
  }

  return rows.map((row) => ({
    completedProblemCount: completedCounts.get(row.id) ?? 0,
    ...toProblemSetSummary(row),
    problemCount: row.problemCount,
  }));
};

export const getProblemSet = async (
  db: Database,
  input: { currentUserId: null | string; id: string }
) => {
  const item = await getProblemSetOrThrow(db, input.id);
  const problems = await getProblemSetProblems(db, input.id);
  await requestMissingProblemDetailsRefreshes(db, problems);
  const publicProblems = await attachAcceptedStatus(db, {
    currentUserId: input.currentUserId,
    problems: problems.map(toPublicProblem),
  });

  return { ...toProblemSetSummary(item), problems: publicProblems };
};

export const listProblemSetCompletions = async (db: Database, id: string) => {
  await getProblemSetOrThrow(db, id);

  const rows = await db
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

  return rows
    .filter((row) => row.completedProblemCount > 0)
    .map((row) => ({
      completedProblemCount: row.completedProblemCount,
      grade: row.grade,
      memberStatus: row.memberStatus,
      realName: row.realName,
      userId: row.userId,
      username: row.username,
    }));
};
