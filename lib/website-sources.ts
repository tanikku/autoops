import "server-only";

import { type DbClient, prisma } from "@/lib/prisma";
import type { ConditionCheckState } from "@/lib/condition-check";
import type { WebsiteSource } from "@/types";

type WebsiteSourceRecord = Awaited<
  ReturnType<typeof prisma.websiteSource.findFirstOrThrow>
>;

/**
 * Turns a stored row into the source the rest of the application sees.
 *
 * Named field by field for the same reason `toRoutine` and `toRun` are: a
 * source can reach a client component, so what a column carries outwards is
 * something it opts into rather than something a spread grants it.
 */
function toWebsiteSource(record: WebsiteSourceRecord): WebsiteSource {
  return {
    id: record.id,
    routineId: record.routineId,
    url: record.url,
    // **Passed through as stored.** Whether it is a state at all is
    // `readStoredConditionCheck`'s question: reading it here would turn a
    // value this version did not write into "no check", silently.
    conditionCheckState: record.conditionCheckState,
    conditionCheckedHash: record.conditionCheckedHash,
    conditionCheckedAt: record.conditionCheckedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/**
 * The page a worker watches, for the person who owns it.
 *
 * **Scoped to the owner, and the owner is the routine's.** A source has no
 * owner column: `Routine.userId` is the only place that says who anything
 * belongs to, so the tenant condition is a filter through the relation rather
 * than a column on the row. Two places saying it would eventually disagree, and
 * a source pointing at one account while its worker points at another is a
 * state worth making unrepresentable.
 *
 * A worker id is a `cuid` rather than a secret, so an API that answered on the
 * id alone would hand one account's configuration to whoever guessed one.
 *
 * Returns null for both "no source" and "someone else's" — the caller has no
 * business telling those apart, and a `prompt` worker legitimately has none.
 */
export async function getWebsiteSource(
  routineId: string,
  userId: string,
): Promise<WebsiteSource | null> {
  const record = await prisma.websiteSource.findFirst({
    where: { routineId, routine: { userId } },
  });

  return record ? toWebsiteSource(record) : null;
}

/**
 * Attaches a page to a worker that has just been hired.
 *
 * **Create-only, and separate from `saveWebsiteSource` for that reason.** An
 * upsert is the right shape for editing an existing watcher, where "there is
 * already a row" is the ordinary case. Here it would be a bug going quiet: a
 * worker being created has no source yet, so a row already sitting on that
 * `routineId` means something is wrong with how we got here, and a `create`
 * lets the unique constraint say so instead of overwriting whatever was there.
 *
 * **No ownership check, unlike its neighbour, because there is nothing yet to
 * own.** `saveWebsiteSource` is reached from a request naming a worker the
 * caller may not have, so it proves ownership before writing. This is reached
 * only from creation, inside the transaction that is making the routine, with
 * a `routineId` the caller just produced under its own `userId` — re-reading
 * the row to ask who owns it would be asking the question of a row we wrote a
 * statement ago. **That makes the caller responsible for it**: this must not be
 * given a `routineId` that arrived from a form.
 *
 * **The URL is not validated here**, the same as `saveWebsiteSource` — whether
 * an address may be fetched is `lib/watcher`'s question, asked again before
 * every request. What is stored is expected to be canonical already.
 *
 * Takes a client because the routine and its source have to land together or
 * not at all; a routine of kind `website` with nothing to watch is a worker
 * that can only fail.
 */
export async function createWebsiteSource(
  routineId: string,
  url: string,
  client: DbClient = prisma,
  options: { conditionCheck?: boolean } = {},
): Promise<WebsiteSource> {
  const record = await client.websiteSource.create({
    data: {
      routineId,
      url,
      // Only a worker hired with a condition owes an initial check; every other
      // source starts, and stays, on the old behaviour.
      ...(options.conditionCheck ? { conditionCheckState: "pending" } : {}),
    },
  });
  return toWebsiteSource(record);
}

/**
 * Points an existing watcher at a different page.
 *
 * **An update, never an upsert.** A website worker with no source is not a
 * worker missing a setting — it is a state that should not exist, and creating
 * the row here would repair it silently at exactly the moment the caller is
 * also throwing away the baseline. Reporting `false` instead lets the caller
 * abandon the whole change, which is what it does.
 *
 * **Scoped to the owner through the routine**, as every read of a source is:
 * the worker's `userId` is the only place that says who anything belongs to.
 * The caller has usually established that already; saying it again costs one
 * condition and removes the question of whether it did.
 *
 * Reports whether a row moved. `false` means the worker is not this owner's, or
 * has no source — the caller cannot tell those apart, and neither may act on
 * the address it was given.
 *
 * **The URL is not validated here**, the same as everywhere else in this file:
 * what arrives is expected to be canonical already.
 */
export async function updateWebsiteSourceUrl(
  routineId: string,
  userId: string,
  url: string,
  client: DbClient = prisma,
): Promise<boolean> {
  const { count } = await client.websiteSource.updateMany({
    where: { routineId, routine: { userId } },
    data: { url },
  });

  return count === 1;
}

/**
 * Records which page a worker watches, creating the source or replacing its URL.
 *
 * **An upsert on the worker, because a worker watches one page.** Editing a
 * watcher's address is changing where an existing one points rather than adding
 * a second, which is what the unique constraint on `routineId` says in the
 * database and what this says in the application.
 *
 * **The URL is not validated here.** Whether an address may be fetched is
 * `lib/watcher`'s question and is asked again before every request; a
 * repository that also decided it would put that rule in two places and let
 * them drift.
 *
 * Returns null when the worker does not exist or belongs to somebody else,
 * matching `updateRoutine` — the caller reports "not found" either way.
 */
export async function saveWebsiteSource(
  routineId: string,
  userId: string,
  url: string,
): Promise<WebsiteSource | null> {
  // **Ownership is established before anything is written.** `upsert` matches
  // on the unique `routineId` alone — it takes no relation filter — so without
  // this, a request naming someone else's worker would attach a watched page to
  // it. Two statements rather than one is the cost of the owner living in one
  // place.
  const routine = await prisma.routine.findFirst({
    where: { id: routineId, userId },
    select: { id: true },
  });

  if (!routine) {
    return null;
  }

  const record = await prisma.websiteSource.upsert({
    where: { routineId },
    create: { routineId, url },
    update: { url },
  });

  return toWebsiteSource(record);
}

/**
 * Makes a source owe its initial check again, after an edit changed what the
 * check was about.
 *
 * **Only a source already on the check.** The `NOT null` in the `WHERE` is what
 * stops an edit from moving a worker on the old behaviour onto the new one.
 * Clearing the hash and the time is what stops a judgement about the old page
 * or the old condition from being read as one about the new.
 */
export async function resetConditionCheck(
  sourceId: string,
  client: DbClient = prisma,
): Promise<void> {
  await client.websiteSource.updateMany({
    where: { id: sourceId, conditionCheckState: { not: null } },
    data: {
      conditionCheckState: "pending",
      conditionCheckedHash: null,
      conditionCheckedAt: null,
    },
  });
}

/**
 * Writes an initial judgement, but only onto the source it was made about.
 *
 * **Every input the judgement depended on is in the `WHERE`**: the address, the
 * state and hash it started from, the worker's condition text, and the source's
 * `updatedAt` as read when the run began. The last is what makes an edit that
 * was undone (a condition changed and changed back) still count as an edit:
 * every reset and every address change writes the row, and moves it. An edit that
 * changed any of them while the model was being asked leaves this matching
 * nothing, so a judgement about the old page or the old condition can never land
 * on the new one. A false answer means the run's conclusion is about a state that
 * no longer exists, and nothing of it is kept.
 */
export async function recordConditionJudgement(
  client: DbClient,
  input: {
    sourceId: string;
    expected: {
      url: string;
      state: ConditionCheckState;
      hash: string | null;
      targetCondition: string;
      version: Date;
    };
    next: { state: ConditionCheckState; hash: string; at: Date };
  },
): Promise<boolean> {
  const { count } = await client.websiteSource.updateMany({
    where: {
      id: input.sourceId,
      url: input.expected.url,
      conditionCheckState: input.expected.state,
      conditionCheckedHash: input.expected.hash,
      updatedAt: input.expected.version,
      routine: { is: { targetCondition: input.expected.targetCondition } },
    },
    data: {
      conditionCheckState: input.next.state,
      conditionCheckedHash: input.next.hash,
      conditionCheckedAt: input.next.at,
    },
  });

  return count === 1;
}

/**
 * The account's workers whose initial check is still owed, with when their
 * page was last written — what the dashboard needs to tell the ordinary wait
 * for the next cron tick from a delay. One read, scoped to the owner.
 */
export async function listOwedInitialChecks(
  userId: string,
): Promise<Map<string, Date>> {
  const rows = await prisma.websiteSource.findMany({
    where: {
      conditionCheckState: "pending",
      routine: { is: { userId, targetCondition: { not: null } } },
    },
    select: { routineId: true, updatedAt: true },
  });

  return new Map(rows.map((row) => [row.routineId, row.updatedAt]));
}
