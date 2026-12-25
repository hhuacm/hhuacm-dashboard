import type { Database, DatabaseTransaction } from "@hhuacm-dashboard/db";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import type { OjPlatform } from "@hhuacm-dashboard/domain";
import { asc, eq } from "drizzle-orm";

export interface OjAccountIdentity {
  externalId: string;
  handle: string;
  id: string;
}

const ojAccountFields = {
  externalId: userOjAccount.externalId,
  handle: userOjAccount.handle,
  platform: userOjAccount.platform,
} as const;

export const internalOjAccountFields = {
  id: userOjAccount.id,
  ...ojAccountFields,
} as const;

export const toPublicOjAccount = (account: {
  externalId: string;
  handle: string;
  platform: OjPlatform;
}) => ({
  externalId: account.externalId,
  handle: account.handle,
  platform: account.platform,
});

export const listOjAccountsByUserId = (db: Database, userId: string) =>
  db
    .select(ojAccountFields)
    .from(userOjAccount)
    .where(eq(userOjAccount.userId, userId))
    .orderBy(asc(userOjAccount.platform));

export const listInternalOjAccountsByUserId = (
  db: Database | DatabaseTransaction,
  userId: string
) =>
  db
    .select(internalOjAccountFields)
    .from(userOjAccount)
    .where(eq(userOjAccount.userId, userId))
    .orderBy(asc(userOjAccount.platform));
