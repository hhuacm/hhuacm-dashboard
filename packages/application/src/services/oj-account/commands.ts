import type { Database } from "@hhuacm-dashboard/db";
import { userOjAccount } from "@hhuacm-dashboard/db/schema/oj-account";
import type { OjPlatform } from "@hhuacm-dashboard/domain";
import { and, eq, or } from "drizzle-orm";
import { ApplicationError } from "../../errors";
import { internalOjAccountFields, toPublicOjAccount } from "./queries";
import {
  requestOjAccountRefreshEffectsIfNeeded,
  resetOjAccountStatsEffects,
} from "./stats-effects";

export interface OjAccountInput {
  externalId: string;
  platform: OjPlatform;
  userId: string;
}

interface OjAccountDeleteInput {
  platform: OjPlatform;
  userId: string;
}

const saveOjAccount = (
  db: Database,
  { externalId, platform, userId }: OjAccountInput,
  mode: "add" | "update" | "upsert"
) =>
  db.transaction(async (tx) => {
    // The two unique keys identify the member's binding and the requested ID's owner.
    const bindings = await tx
      .select()
      .from(userOjAccount)
      .where(
        and(
          eq(userOjAccount.platform, platform),
          or(
            eq(userOjAccount.userId, userId),
            eq(userOjAccount.externalId, externalId)
          )
        )
      );
    const current = bindings.find((account) => account.userId === userId);

    if (mode === "add" && current) {
      throw new ApplicationError({
        code: "CONFLICT",
        message: `OJ account already exists: ${platform} ${current.handle}`,
      });
    }
    if (mode === "update" && !current) {
      throw new ApplicationError({
        code: "NOT_FOUND",
        message: `OJ account does not exist: ${platform}`,
      });
    }
    if (current?.externalId === externalId) {
      return toPublicOjAccount(current);
    }
    if (bindings.some((account) => account.userId !== userId)) {
      throw new ApplicationError({
        code: "CONFLICT",
        message: `OJ external ID already exists: ${platform} ${externalId}`,
      });
    }

    const identity = { externalId, handle: externalId };
    const account = current
      ? await tx
          .update(userOjAccount)
          .set(identity)
          .where(eq(userOjAccount.id, current.id))
          .returning(internalOjAccountFields)
          .get()
      : await tx
          .insert(userOjAccount)
          .values({ ...identity, platform, userId })
          .returning(internalOjAccountFields)
          .get();

    if (current) {
      await resetOjAccountStatsEffects(tx, current, userId);
    }
    await requestOjAccountRefreshEffectsIfNeeded(tx, account, userId);
    return toPublicOjAccount(account);
  });

export const addOjAccount = (db: Database, input: OjAccountInput) =>
  saveOjAccount(db, input, "add");

export const updateOjAccount = (db: Database, input: OjAccountInput) =>
  saveOjAccount(db, input, "update");

export const upsertOjAccount = (db: Database, input: OjAccountInput) =>
  saveOjAccount(db, input, "upsert");

export const deleteOjAccount = async (
  db: Database,
  input: OjAccountDeleteInput
) =>
  await db.transaction(async (tx) => {
    const [account] = await tx
      .delete(userOjAccount)
      .where(
        and(
          eq(userOjAccount.userId, input.userId),
          eq(userOjAccount.platform, input.platform)
        )
      )
      .returning(internalOjAccountFields);

    if (!account) {
      throw new ApplicationError({
        code: "NOT_FOUND",
        message: `OJ account does not exist: ${input.platform}`,
      });
    }

    await resetOjAccountStatsEffects(tx, account, input.userId);

    return toPublicOjAccount(account);
  });
