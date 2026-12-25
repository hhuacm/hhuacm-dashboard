import {
  problemSet,
  problemSetProblem,
} from "@hhuacm-dashboard/db/schema/problem-set";

export const problemSetFields = {
  createdAt: problemSet.createdAt,
  descriptionMarkdown: problemSet.descriptionMarkdown,
  id: problemSet.id,
  title: problemSet.title,
  updatedAt: problemSet.updatedAt,
} as const;

export const problemFields = {
  difficulty: problemSetProblem.difficulty,
  pid: problemSetProblem.pid,
  title: problemSetProblem.title,
} as const;

export const toProblemSetSummary = (item: typeof problemSet.$inferSelect) => ({
  createdAt: item.createdAt.toISOString(),
  descriptionMarkdown: item.descriptionMarkdown,
  id: item.id,
  title: item.title,
  updatedAt: item.updatedAt.toISOString(),
});

export type ProblemDetails = Pick<
  typeof problemSetProblem.$inferSelect,
  keyof typeof problemFields
>;

export const toPublicProblem = (problem: ProblemDetails) => ({
  difficulty: problem.difficulty,
  pid: problem.pid,
  title: problem.title ?? problem.pid,
});
