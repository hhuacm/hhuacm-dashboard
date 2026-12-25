import type { LuoguPracticePageData } from "../../external/online-judge-sources/luogu/api";

export const summarizeLuoguPractice = (practice: LuoguPracticePageData) => {
  const problemsByPid = new Map(
    practice.passed.map((problem) => [problem.pid, problem])
  );
  const problems = [...problemsByPid.values()];
  const acceptedWeightedScore = problems.reduce(
    (sum, problem) => sum + problem.difficulty,
    0
  );

  return {
    problems,
    stats: {
      acceptedProblemCount: practice.user.passedProblemCount ?? problems.length,
      acceptedWeightedScore,
      averageAcceptedDifficulty:
        problems.length === 0 ? null : acceptedWeightedScore / problems.length,
    },
    userName: practice.user.name,
  };
};
