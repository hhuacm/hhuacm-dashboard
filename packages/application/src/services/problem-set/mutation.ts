import type { Database, DatabaseTransaction } from "@hhuacm-dashboard/db";
import { insertBatches } from "@hhuacm-dashboard/db/insert-batches";
import {
  problemSet,
  problemSetProblem,
} from "@hhuacm-dashboard/db/schema/problem-set";
import { eq } from "drizzle-orm";
import { ApplicationError } from "../../errors";
import { enqueueLuoguProblemDetailsJobs } from "../../refresh/jobs/luogu-problem-details";
import {
  type ProblemDetails,
  problemFields,
  problemSetFields,
  toProblemSetSummary,
  toPublicProblem,
} from "./snapshot";

interface ProblemSetInput {
  descriptionMarkdown: string;
  pids: string[];
  title: string;
}

interface ProblemSetUpdateInput extends ProblemSetInput {
  id: string;
}

const pidPattern = /^[A-Z0-9][A-Z0-9_-]*$/i;

const normalizeProblemPids = (pids: string[]) => {
  const normalizedPids = pids.map((pid) => pid.trim()).filter(Boolean);
  const seenPids = new Set<string>();

  for (const pid of normalizedPids) {
    if (!pidPattern.test(pid)) {
      throw new ApplicationError({
        code: "BAD_REQUEST",
        message: `Invalid problem PID: ${pid}`,
      });
    }

    if (seenPids.has(pid)) {
      throw new ApplicationError({
        code: "BAD_REQUEST",
        message: `Duplicate Luogu PID: ${pid}`,
      });
    }

    seenPids.add(pid);
  }

  if (normalizedPids.length === 0) {
    throw new ApplicationError({
      code: "BAD_REQUEST",
      message: "Problem set requires at least one problem",
    });
  }

  return normalizedPids;
};

const insertProblemList = async (
  tx: DatabaseTransaction,
  item: typeof problemSet.$inferSelect,
  pids: string[],
  previous: ProblemDetails[] = []
) => {
  const details = new Map(previous.map((problem) => [problem.pid, problem]));
  const problems = pids.map((pid, sortOrder) => {
    const cached = details.get(pid);
    return {
      difficulty: cached?.difficulty ?? null,
      pid,
      problemSetId: item.id,
      sortOrder,
      title: cached?.title ?? null,
    };
  });
  for (const batch of insertBatches(problems)) {
    await tx.insert(problemSetProblem).values(batch);
  }
  await enqueueLuoguProblemDetailsJobs(tx, pids);
  return {
    ...toProblemSetSummary(item),
    problems: problems.map((problem) => ({
      ...toPublicProblem(problem),
      accepted: null,
    })),
  };
};

export const createProblemSet = async (
  db: Database,
  input: ProblemSetInput
) => {
  const pids = normalizeProblemPids(input.pids);
  return await db.transaction(async (tx) => {
    const item = await tx
      .insert(problemSet)
      .values({
        descriptionMarkdown: input.descriptionMarkdown,
        title: input.title,
      })
      .returning(problemSetFields)
      .get();

    return await insertProblemList(tx, item, pids);
  });
};

export const updateProblemSet = async (
  db: Database,
  input: ProblemSetUpdateInput
) => {
  const pids = normalizeProblemPids(input.pids);
  return await db.transaction(async (tx) => {
    const item = await tx
      .update(problemSet)
      .set({
        descriptionMarkdown: input.descriptionMarkdown,
        title: input.title,
      })
      .where(eq(problemSet.id, input.id))
      .returning(problemSetFields)
      .get();

    if (!item) {
      throw new ApplicationError({ code: "NOT_FOUND" });
    }

    const previous = await tx
      .delete(problemSetProblem)
      .where(eq(problemSetProblem.problemSetId, item.id))
      .returning(problemFields);
    return await insertProblemList(tx, item, pids, previous);
  });
};

export const deleteProblemSet = async (db: Database, id: string) => {
  const deletedProblemSet = await db
    .delete(problemSet)
    .where(eq(problemSet.id, id))
    .returning({ id: problemSet.id })
    .get();

  if (!deletedProblemSet) {
    throw new ApplicationError({ code: "NOT_FOUND" });
  }

  return deletedProblemSet;
};
