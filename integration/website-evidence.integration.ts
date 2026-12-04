import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Quotes from the page, against a real PostgreSQL.
 *
 * **What only a real database can answer.** The unit tests fix which quotes a
 * run keeps; they cannot say whether the column really holds an empty array
 * apart from SQL NULL, whether a run that does not quote leaves it NULL rather
 * than JSON `null`, or whether a row written before the column existed reads
 * back as "no quotes". Those are this file's questions.
 *
 * Everything that would leave the machine is stood in: the page fetch, the
 * model, the allowance and usage records, the entitlement and the email.
 *
 * Opt-in, like every file here: set `KQ_EVIDENCE=1` and see
 * `integration/README.md`.
 */

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  fetch: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("@/lib/prisma", async () => {
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const { PrismaClient } = await import("@/lib/generated/prisma/client");
  const { requireTestDatabaseUrl } = await import("@/integration/test-database");
  return {
    prisma: new PrismaClient({
      adapter: new PrismaPg({ connectionString: requireTestDatabaseUrl() }),
    }),
  };
});
vi.mock("@/lib/ai/factory", () => ({
  createAIProvider: () => ({ mode: "real", execute: mocks.execute }),
}));
vi.mock("@/lib/watcher/fetch", () => ({ fetchWatchedPage: mocks.fetch }));
vi.mock("@/lib/usage/ai-allowance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage/ai-allowance")>()),
  reserveAiProcessing: vi.fn(async () => ({ granted: true, usagePeriodId: null })),
}));
vi.mock("@/lib/usage/record", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/usage/record")>()),
  recordAIExecution: vi.fn(async () => undefined),
  recordAIFailure: vi.fn(async () => undefined),
}));
vi.mock("@/lib/entitlements/worker-execution", () => ({
  requireWorkerExecutionEntitlement: vi.fn(async () => undefined),
}));
vi.mock("@/lib/entitlements/index", () => ({
  getEffectiveEntitlement: vi.fn(async () => ({ entitled: true })),
}));
vi.mock("@/lib/notify/email-entitlement", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notify/email-entitlement")>()),
  entitlementAllowsEmail: () => true,
}));
vi.mock("@/lib/notify/run-notification", () => ({ notifyRunOutcome: mocks.notify }));

const { prisma } = await import("@/lib/prisma");
const { getRun, runRoutine } = await import("@/lib/runs");
const { normalizeWebsiteContent } = await import("@/lib/watcher/normalize");

const ENABLED = process.env.KQ_EVIDENCE === "1";
const USER = "kq3c-evidence-user";
const BEFORE = "<html><body><h1>Blue Mug</h1><p>販売価格：10,000円</p></body></html>";
const AFTER = "<html><body><h1>Blue Mug</h1><p>販売価格：8,000円</p></body></html>";

function page(markup: string) {
  const body = Uint8Array.from(Buffer.from(markup, "utf-8"));
  return {
    url: "https://shop.example/mug",
    status: 200,
    contentType: "text/html" as const,
    contentTypeHeader: "text/html; charset=utf-8",
    body,
    byteLength: body.byteLength,
  };
}

function answer(text: string) {
  return {
    text,
    provider: "anthropic" as const,
    model: "claude-sonnet-5-5",
    usage: { inputTokens: 900, outputTokens: 80, cacheReadTokens: 0, cacheWriteTokens: null },
  };
}

/** A website worker whose baseline is BEFORE, with or without a condition. */
async function hire(id: string, condition: string | null) {
  await prisma.routine.create({
    data: {
      id,
      userId: USER,
      name: `fixture ${id}`,
      prompt: "Report the price.",
      kind: "website",
      status: "active",
      frequency: "daily",
      runAtMinutes: 540,
      targetCondition: condition,
      emailNotificationsEnabled: true,
      nextRunAt: new Date(),
    },
  });
  const source = await prisma.websiteSource.create({
    data: { id: `${id}-source`, routineId: id, url: "https://shop.example/mug" },
  });
  const baseline = normalizeWebsiteContent(BEFORE, "text/html");
  await prisma.websiteSnapshot.create({
    data: {
      websiteSourceId: source.id,
      normalizedContent: baseline.normalizedContent,
      contentHash: baseline.contentHash,
      lastCheckedAt: new Date(),
    },
  });
}

/** The column as PostgreSQL holds it: SQL NULL apart from any JSON value. */
async function column(runId: string): Promise<{ isNull: boolean; json: string | null }> {
  const [row] = await prisma.$queryRaw<{ is_null: boolean; json: string | null }[]>`
    SELECT "evidence" IS NULL AS is_null, "evidence"::text AS json
    FROM "RunHistory" WHERE id = ${runId}`;
  return { isNull: row.is_null, json: row.json };
}

describe.runIf(ENABLED)("quotes from the page, in PostgreSQL", () => {
  beforeAll(async () => {
    await prisma.user.create({ data: { id: USER, email: `${USER}@example.invalid` } });
  });

  beforeEach(() => {
    mocks.execute.mockReset();
    mocks.fetch.mockReset().mockResolvedValue(page(AFTER));
    mocks.notify.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterAll(async () => {
    await prisma.runHistory.deleteMany({ where: { userId: USER } });
    await prisma.websiteSnapshot.deleteMany({ where: { websiteSource: { routine: { userId: USER } } } });
    await prisma.websiteSource.deleteMany({ where: { routine: { userId: USER } } });
    await prisma.routine.deleteMany({ where: { userId: USER } });
    await prisma.user.deleteMany({ where: { id: USER } });
    expect(await prisma.routine.count({ where: { userId: USER } })).toBe(0);
    await prisma.$disconnect();
  });

  it("keeps the quotes that are in the page, as an array, and reads them back", async () => {
    await hire("kq3c-quotes", "Notify when the price drops from before.");
    mocks.execute.mockResolvedValue(
      answer(
        JSON.stringify({
          notify: true,
          summary: "The price dropped to 8,000 yen.",
          evidence: [
            { side: "previous", quote: "販売価格：10,000円" },
            { side: "current", quote: "販売価格：8,000円" },
            { side: "current", quote: "販売価格：5,000円" },
          ],
        }),
      ),
    );

    const run = await runRoutine("kq3c-quotes");

    expect(run.status).toBe("completed");
    const stored = await column(run.id);
    expect(stored.isNull).toBe(false);
    expect(JSON.parse(stored.json!)).toEqual([
      { side: "previous", quote: "販売価格：10,000円" },
      { side: "current", quote: "販売価格：8,000円" },
    ]);
    expect((await getRun(run.id, USER))?.evidence).toEqual([
      { side: "previous", quote: "販売価格：10,000円" },
      { side: "current", quote: "販売価格：8,000円" },
    ]);
    expect(mocks.notify.mock.calls[0][0].evidence).toEqual([
      { side: "previous", quote: "販売価格：10,000円" },
      { side: "current", quote: "販売価格：8,000円" },
    ]);
  });

  it("keeps an empty array, apart from SQL NULL, when no quote checks out", async () => {
    await hire("kq3c-none", "Notify when the price drops from before.");
    mocks.execute.mockResolvedValue(
      answer(
        JSON.stringify({
          notify: true,
          summary: "The price dropped.",
          evidence: [{ side: "current", quote: "invented" }],
        }),
      ),
    );

    const run = await runRoutine("kq3c-none");

    expect(run.status).toBe("completed");
    expect(await column(run.id)).toEqual({ isNull: false, json: "[]" });
    expect((await getRun(run.id, USER))?.evidence).toEqual([]);
    // Still told: the decision is the AI's, quotes or not.
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });

  it("a worker without a condition leaves the column SQL NULL", async () => {
    await hire("kq3c-plain", null);
    mocks.execute.mockResolvedValue(answer("The price changed."));

    const run = await runRoutine("kq3c-plain");

    expect(run.status).toBe("completed");
    expect(await column(run.id)).toEqual({ isNull: true, json: null });
    expect((await getRun(run.id, USER))?.evidence).toBeNull();
  });

  it("a run written without the column reads back as no quotes", async () => {
    await hire("kq3c-old", "Notify when the price drops from before.");
    const old = await prisma.runHistory.create({
      data: { routineId: "kq3c-old", userId: USER, status: "completed", output: "Old run." },
    });

    expect(await column(old.id)).toEqual({ isNull: true, json: null });
    expect((await getRun(old.id, USER))?.evidence).toBeNull();
  });
});
