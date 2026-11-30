import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Checking a page before saving: the order the action asks for things in, what
 * it refuses before spending anything, and the things it must never do — call a
 * model, write a worker, a source, a baseline or a run, or send an email.
 *
 * The session boundary runs for real; what is stood in is the session itself,
 * the account row, the allowance and the fetch.
 */

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  redirect: vi.fn((to: string) => {
    // Thrown, as the real one is, so nothing after it runs.
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
  ensureUser: vi.fn(),
  getUserLanguage: vi.fn(),
  consumeWebsitePreviewQuota: vi.fn(),
  previewWebsitePage: vi.fn(),
  aiFactory: vi.fn(),
  sendEmail: vi.fn(),
  startTrial: vi.fn(),
  grantBeta: vi.fn(),
  prismaTouched: { count: 0 },
}));

vi.mock("@/auth", () => ({ auth: mocks.auth }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/users", () => ({
  ensureUser: mocks.ensureUser,
  getUserLanguage: mocks.getUserLanguage,
}));
vi.mock("@/lib/rate-limit", () => ({
  consumeWebsitePreviewQuota: mocks.consumeWebsitePreviewQuota,
}));
// The fetch is stood in; the one-at-a-time guard beside it is the real one.
vi.mock("@/lib/website-preview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/website-preview")>()),
  previewWebsitePage: mocks.previewWebsitePage,
}));
// Tripwires: none of these may be reached by a page check.
vi.mock("@/lib/entitlements/start-trial", () => ({
  startTrialOnFirstWorkerActivation: mocks.startTrial,
}));
vi.mock("@/lib/billing/admin", () => ({ grantBetaSubscription: mocks.grantBeta }));
vi.mock("@/lib/ai/factory", () => ({ createAIProvider: mocks.aiFactory, provider: {} }));
vi.mock("@/lib/notify/email", () => ({ sendPlainTextEmail: mocks.sendEmail }));
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy(
    {},
    {
      get() {
        mocks.prismaTouched.count += 1;
        throw new Error("the page check must not touch the database directly");
      },
    },
  ),
}));

const { previewWebsitePageAction } = await import("@/app/dashboard/new/preview-action");
const { WatcherError } = await import("@/lib/watcher/errors");

const signedIn = { user: { id: "user-1", email: "a@example.com", name: null, image: null } };
const fetched = {
  excerpt: "Blue mug — sold out",
  truncated: false,
  empty: false,
  terms: [{ term: "Blue mug", found: true }],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prismaTouched.count = 0;
  mocks.auth.mockResolvedValue(signedIn);
  mocks.ensureUser.mockResolvedValue(undefined);
  mocks.getUserLanguage.mockResolvedValue("ja");
  mocks.consumeWebsitePreviewQuota.mockResolvedValue(true);
  mocks.previewWebsitePage.mockResolvedValue(fetched);
});

function expectNoSideEffects() {
  expect(mocks.aiFactory).not.toHaveBeenCalled();
  expect(mocks.sendEmail).not.toHaveBeenCalled();
  expect(mocks.startTrial).not.toHaveBeenCalled();
  expect(mocks.grantBeta).not.toHaveBeenCalled();
  expect(mocks.prismaTouched.count).toBe(0);
}

describe("R1: who it acts for, and what it grants", () => {
  it("acts for the session's account, whatever the request claims", async () => {
    await previewWebsitePageAction({
      url: "https://shop.example/",
      terms: [],
      userId: "someone-else",
    } as unknown as { url: unknown; terms: unknown });

    expect(mocks.consumeWebsitePreviewQuota).toHaveBeenCalledWith("user-1");
    expect(mocks.ensureUser).toHaveBeenCalledWith({
      id: "user-1",
      email: "a@example.com",
      name: null,
      image: null,
    });
  });

  it("writes the account row and nothing that entitles it to anything", async () => {
    await previewWebsitePageAction({ url: "https://shop.example/", terms: ["x"] });

    expect(mocks.ensureUser).toHaveBeenCalledTimes(1);
    expectNoSideEffects();
  });
});

describe("R1: what the server accepts", () => {
  const long = (length: number) => {
    const base = "https://shop.example/";
    return base + "a".repeat(length - base.length);
  };

  it("accepts an address up to the hire form's own limit", async () => {
    const result = await previewWebsitePageAction({ url: long(8_192), terms: [] });

    expect(result.status).toBe("fetched");
  });

  it("refuses an address past that limit before anything is spent", async () => {
    const result = await previewWebsitePageAction({ url: long(8_193), terms: [] });

    expect(result.status).toBe("failed");
    expect(mocks.ensureUser).not.toHaveBeenCalled();
    expect(mocks.consumeWebsitePreviewQuota).not.toHaveBeenCalled();
    expect(mocks.previewWebsitePage).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ["null", null],
    ["a string", "https://shop.example/"],
    ["an array", ["https://shop.example/"]],
  ])("refuses %s as the request", async (_name, input) => {
    const result = await previewWebsitePageAction(input as { url: unknown; terms: unknown });

    expect(result.status).toBe("failed");
    expect(mocks.consumeWebsitePreviewQuota).not.toHaveBeenCalled();
    expect(mocks.previewWebsitePage).not.toHaveBeenCalled();
  });

  it.each([
    "https://user:secret@shop.example/",
    "https://shop.example:8443/",
    "javascript:alert(1)",
    "file:///etc/passwd",
  ])("refuses %s before anything is spent", async (url) => {
    const result = await previewWebsitePageAction({ url, terms: [] });

    expect(result.status).toBe("failed");
    expect(mocks.consumeWebsitePreviewQuota).not.toHaveBeenCalled();
    expect(mocks.previewWebsitePage).not.toHaveBeenCalled();
  });

  it("reads only the first few submitted words", async () => {
    const terms = [...Array.from({ length: 10 }, () => 42), "late", ...Array(10_000).fill("x")];

    await previewWebsitePageAction({ url: "https://shop.example/", terms });

    expect(mocks.previewWebsitePage).toHaveBeenCalledWith("https://shop.example/", []);
  });

  it("treats a non-array of words as none", async () => {
    await previewWebsitePageAction({ url: "https://shop.example/", terms: "mug" });

    expect(mocks.previewWebsitePage).toHaveBeenCalledWith("https://shop.example/", []);
  });
});

describe("previewWebsitePageAction", () => {
  it("fetches the address once and returns what could be read", async () => {
    const result = await previewWebsitePageAction({
      url: " https://shop.example/item ",
      terms: ["Blue mug", ""],
    });

    expect(result).toEqual({ status: "fetched", preview: fetched });
    expect(mocks.previewWebsitePage).toHaveBeenCalledTimes(1);
    expect(mocks.previewWebsitePage).toHaveBeenCalledWith("https://shop.example/item", [
      "Blue mug",
    ]);
    expectNoSideEffects();
  });

  it("provisions, then spends the allowance, then fetches — in that order", async () => {
    await previewWebsitePageAction({ url: "https://shop.example/", terms: [] });

    const provisioned = mocks.ensureUser.mock.invocationCallOrder[0];
    const counted = mocks.consumeWebsitePreviewQuota.mock.invocationCallOrder[0];
    const fetchedAt = mocks.previewWebsitePage.mock.invocationCallOrder[0];

    expect(provisioned).toBeLessThan(counted);
    expect(counted).toBeLessThan(fetchedAt);
    expect(mocks.consumeWebsitePreviewQuota).toHaveBeenCalledWith("user-1");
  });

  it("sends somebody who is not signed in away before anything else", async () => {
    mocks.auth.mockResolvedValue(null);

    await expect(
      previewWebsitePageAction({ url: "https://shop.example/", terms: [] }),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.ensureUser).not.toHaveBeenCalled();
    expect(mocks.consumeWebsitePreviewQuota).not.toHaveBeenCalled();
    expect(mocks.previewWebsitePage).not.toHaveBeenCalled();
  });

  it("refuses a session that cannot be given an account, without fetching", async () => {
    // No email: the provisioning boundary will not make an account from this.
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });

    await expect(
      previewWebsitePageAction({ url: "https://shop.example/", terms: [] }),
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.consumeWebsitePreviewQuota).not.toHaveBeenCalled();
    expect(mocks.previewWebsitePage).not.toHaveBeenCalled();

    // The one-at-a-time guard was released on the way out.
    mocks.auth.mockResolvedValue(signedIn);
    expect((await previewWebsitePageAction({ url: "https://shop.example/", terms: [] })).status).toBe(
      "fetched",
    );
  });

  it("releases the guard when the account row cannot be written", async () => {
    mocks.ensureUser.mockRejectedValueOnce(new Error("database down"));

    await expect(
      previewWebsitePageAction({ url: "https://shop.example/", terms: [] }),
    ).rejects.toThrow();
    expect(mocks.previewWebsitePage).not.toHaveBeenCalled();

    expect((await previewWebsitePageAction({ url: "https://shop.example/", terms: [] })).status).toBe(
      "fetched",
    );
  });

  it.each<[unknown]>([[""], ["not a url"], ["ftp://files.example/"], [42]])(
    "refuses %j before counting or provisioning anything",
    async (url) => {
      const result = await previewWebsitePageAction({ url, terms: [] });

      expect(result.status).toBe("failed");
      expect(mocks.ensureUser).not.toHaveBeenCalled();
      expect(mocks.consumeWebsitePreviewQuota).not.toHaveBeenCalled();
      expect(mocks.previewWebsitePage).not.toHaveBeenCalled();
    },
  );

  it("tells a spent allowance as a wait, without fetching", async () => {
    mocks.consumeWebsitePreviewQuota.mockResolvedValue(false);

    const result = await previewWebsitePageAction({ url: "https://shop.example/", terms: [] });

    expect(result).toEqual({
      status: "limited",
      message: "直近1時間の確認回数が上限に達しました。時間をおいて再度お試しください。",
    });
    expect(mocks.previewWebsitePage).not.toHaveBeenCalled();
  });

  it("fails closed when the allowance cannot be read", async () => {
    mocks.consumeWebsitePreviewQuota.mockRejectedValue(new Error("db"));

    const result = await previewWebsitePageAction({ url: "https://shop.example/", terms: [] });

    expect(result.status).toBe("failed");
    expect(mocks.previewWebsitePage).not.toHaveBeenCalled();
  });

  it("refuses a second check from the same account while one is running", async () => {
    let finish!: (value: typeof fetched) => void;
    mocks.previewWebsitePage.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );

    const first = previewWebsitePageAction({ url: "https://a.example/", terms: [] });
    // Let the first one reach the fetch.
    await vi.waitFor(() => expect(mocks.previewWebsitePage).toHaveBeenCalledTimes(1));

    const second = await previewWebsitePageAction({ url: "https://b.example/", terms: [] });
    expect(second).toEqual({ status: "limited", message: "確認中です。終わるまでお待ちください。" });
    // The refused one spent nothing.
    expect(mocks.consumeWebsitePreviewQuota).toHaveBeenCalledTimes(1);

    finish(fetched);
    expect((await first).status).toBe("fetched");

    // And once the first is done, the next is allowed.
    expect((await previewWebsitePageAction({ url: "https://b.example/", terms: [] })).status).toBe(
      "fetched",
    );
  });

  it("tells a throttled host as a wait", async () => {
    mocks.previewWebsitePage.mockRejectedValue(new WatcherError("throttled", "x"));

    const result = await previewWebsitePageAction({ url: "https://shop.example/", terms: [] });

    expect(result).toEqual({
      status: "limited",
      message: "このサイトは少し前に確認したばかりです。少し待ってから再度お試しください。",
    });
  });

  it.each([
    ["http-error", "サイトがエラーを返しました。"],
    ["timeout", "時間内にページを取得できませんでした。"],
    ["unsupported-content-type", "PDFや画像など"],
    ["blocked-address", "接続しない宛先"],
    ["insecure-redirect", "安全でないURLへ転送"],
  ] as const)("explains %s in the account's language", async (kind, text) => {
    mocks.previewWebsitePage.mockRejectedValue(new WatcherError(kind, "internal detail"));

    const result = await previewWebsitePageAction({ url: "https://shop.example/", terms: [] });

    expect(result.status).toBe("failed");
    expect(result.status === "failed" && result.message).toContain(text);
    expect(result.status === "failed" && result.message).not.toContain("internal detail");
  });

  it("logs an unexpected failure by name only — no address, no page", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.previewWebsitePage.mockRejectedValue(
      new TypeError("boom at https://secret.example/?token=abc"),
    );

    const result = await previewWebsitePageAction({
      url: "https://secret.example/?token=abc",
      terms: [],
    });

    expect(result.status).toBe("failed");
    const logged = JSON.stringify(error.mock.calls);
    expect(logged).not.toContain("secret.example");
    expect(logged).not.toContain("token");
    expect(logged).toContain("TypeError");
    error.mockRestore();
  });
});
