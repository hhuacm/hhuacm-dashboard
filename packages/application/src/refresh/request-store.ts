import type { Database, DatabaseTransaction } from "@hhuacm-dashboard/db";
import type { refreshRequestKinds } from "@hhuacm-dashboard/db/schema/refresh-request";
import { refreshRequest } from "@hhuacm-dashboard/db/schema/refresh-request";
import { and, asc, eq, inArray } from "drizzle-orm";

export type RefreshRequestKind = (typeof refreshRequestKinds)[number];
export type RefreshQueueDatabase = Database | DatabaseTransaction;

const refreshRequestFields = {
  id: refreshRequest.id,
  kind: refreshRequest.kind,
  targetId: refreshRequest.targetId,
} as const;

interface RefreshTargets {
  kind: RefreshRequestKind;
  targetIds: readonly string[];
}

// Limit bound parameters per statement even when a whole ranking expires together.
const requestBatchSize = 300;

export const enqueueRefreshRequests = async (
  db: RefreshQueueDatabase,
  { kind, targetIds }: RefreshTargets
) => {
  for (let i = 0; i < targetIds.length; i += requestBatchSize) {
    const batch = targetIds.slice(i, i + requestBatchSize);
    await db
      .insert(refreshRequest)
      .values(batch.map((targetId) => ({ kind, targetId })))
      .onConflictDoNothing({
        target: [refreshRequest.kind, refreshRequest.targetId],
      });
  }
};

export const getQueuedRefreshTargetIds = async (
  db: Database,
  input: RefreshTargets
) => {
  if (input.targetIds.length === 0) {
    return new Set<string>();
  }

  const requests = await db
    .select({ targetId: refreshRequest.targetId })
    .from(refreshRequest)
    .where(
      and(
        eq(refreshRequest.kind, input.kind),
        inArray(refreshRequest.targetId, input.targetIds)
      )
    );

  return new Set(requests.map((request) => request.targetId));
};

export const getNextRefreshRequest = async (db: Database) => {
  const [request] = await db
    .select(refreshRequestFields)
    .from(refreshRequest)
    .orderBy(asc(refreshRequest.createdAt), asc(refreshRequest.id))
    .limit(1);

  return request ?? null;
};

export const deleteRefreshRequest = async (
  db: RefreshQueueDatabase,
  input: {
    kind: RefreshRequestKind;
    targetId: string;
  }
) => {
  await db
    .delete(refreshRequest)
    .where(
      and(
        eq(refreshRequest.kind, input.kind),
        eq(refreshRequest.targetId, input.targetId)
      )
    );
};

export const completeRefreshRequest = async (db: Database, id: number) => {
  await db.delete(refreshRequest).where(eq(refreshRequest.id, id));
};
