export const refreshDefaults = {
  accountStatsTtlMs: 60 * 60 * 1000,
  dueScanIntervalMs: 10 * 60 * 1000,
  jobCooldownMs: 2 * 1000,
  maxErrorLength: 500,
  userAwardsTtlMs: 24 * 60 * 60 * 1000,
  workerPollIntervalMs: 5 * 1000,
} as const;

export const getRefreshErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Unknown refresh error";

export const truncateRefreshError = (message: string) =>
  message.slice(0, refreshDefaults.maxErrorLength);

// The scheduler retries failures. Reading a page should not hide an error
// behind another immediate retry.
export const shouldRefreshOnRead = (
  snapshot: { fetchedAt: Date | null; lastError: string | null },
  now: Date,
  ttlMs: number
) =>
  snapshot.lastError === null &&
  (snapshot.fetchedAt === null ||
    now.getTime() - snapshot.fetchedAt.getTime() >= ttlMs);
