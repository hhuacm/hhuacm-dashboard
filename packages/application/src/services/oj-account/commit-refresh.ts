import type { Database, DatabaseTransaction } from "@hhuacm-dashboard/db";
import { currentMember } from "@hhuacm-dashboard/db/schema/current-member";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import { and, eq } from "drizzle-orm";
import type { OjAccountIdentity } from "./queries";

export const commitOjAccountRefresh = async (
  db: Database,
  account: OjAccountIdentity,
  write: (tx: DatabaseTransaction) => Promise<void>
) => {
  // The binding or member status can change during the external request.
  // libSQL starts a write transaction, keeping this check and the writes atomic.
  await db.transaction(async (tx) => {
    const currentAccount = await tx
      .select({ id: userOjAccount.id })
      .from(userOjAccount)
      .innerJoin(currentMember, eq(currentMember.userId, userOjAccount.userId))
      .where(
        and(
          eq(userOjAccount.id, account.id),
          eq(userOjAccount.externalId, account.externalId)
        )
      )
      .get();

    if (currentAccount) {
      await write(tx);
    }
  });
};
