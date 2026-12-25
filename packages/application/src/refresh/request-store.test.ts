import { describe, expect, it } from "bun:test";
import { refreshRequest } from "@hhuacm-dashboard/db/schema/refresh-request";
import { createServiceTestDb } from "../services/test-db";
import {
  enqueueRefreshRequests,
  getNextRefreshRequest,
  getQueuedRefreshTargetIds,
} from "./request-store";

describe("refresh request store", () => {
  it("preserves the original order and deduplicates by both target and kind", async () => {
    const db = await createServiceTestDb();
    const kind = "luogu.accountStats";
    await enqueueRefreshRequests(db, { kind, targetIds: ["first"] });
    const first = await getNextRefreshRequest(db);
    await enqueueRefreshRequests(db, {
      kind,
      targetIds: ["second", "first", "second"],
    });
    await enqueueRefreshRequests(db, {
      kind: "user.awardsFromLuogu",
      targetIds: ["first"],
    });

    expect(await getNextRefreshRequest(db)).toEqual(first);
    const rows = await db
      .select()
      .from(refreshRequest)
      .orderBy(refreshRequest.id);
    expect(rows.map(({ kind, targetId }) => [kind, targetId])).toEqual([
      [kind, "first"],
      [kind, "second"],
      ["user.awardsFromLuogu", "first"],
    ]);
  });

  it("enqueues all targets across batches", async () => {
    const db = await createServiceTestDb();
    const targets = {
      kind: "luogu.problemDetails",
      targetIds: Array.from({ length: 701 }, (_, i) => `P${i}`),
    } as const;
    await enqueueRefreshRequests(db, targets);
    expect(await getQueuedRefreshTargetIds(db, targets)).toEqual(
      new Set(targets.targetIds)
    );
  });
});
