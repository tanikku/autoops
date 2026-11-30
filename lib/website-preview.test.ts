import httpModule from "node:http";
import httpsModule from "node:https";
import { isIP } from "node:net";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AddressResolver } from "@/lib/watcher/dns";
import { isWatcherError, WatcherError } from "@/lib/watcher/errors";
import type { Hop, Transport } from "@/lib/watcher/transport";

/**
 * A page check takes the watch's own road: the same fetch with every address
 * and redirect check, the shared per-host throttle, the same decode and
 * normalize. These fix that it does, and that it stops there.
 */

// A wall, as in `lib/watcher/fetch.test.ts`: a test that forgot to inject a
// transport must fail rather than open a socket.
const realRequest = { http: httpModule.request, https: httpsModule.request };
httpModule.request = (() => {
  throw new Error("no network in tests");
}) as typeof httpModule.request;
httpsModule.request = (() => {
  throw new Error("no network in tests");
}) as typeof httpsModule.request;
afterAll(() => {
  httpModule.request = realRequest.http;
  httpsModule.request = realRequest.https;
});

const throttle = vi.hoisted(() => ({
  acquireWebsiteDomainThrottle: vi.fn(),
}));
vi.mock("@/lib/website-throttle", () => throttle);

// Nothing on this road may reach the database except through the throttle,
// which is stood in above. Any other access fails the test.
const prismaTouched = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy(
    {},
    {
      get() {
        prismaTouched.count += 1;
        throw new Error("the page check must not touch the database");
      },
    },
  ),
}));

const {
  beginWebsitePreview,
  endWebsitePreview,
  previewWebsitePage,
} = await import("@/lib/website-preview");

const PUBLIC_ADDRESS = "93.184.216.34";

function resolverWith(overrides: Record<string, string[]> = {}): AddressResolver {
  return vi.fn(async (hostname: string) =>
    isIP(hostname) !== 0 ? [hostname] : (overrides[hostname] ?? [PUBLIC_ADDRESS]),
  );
}

function transportOf(...hops: Hop[]): Transport {
  const script = [...hops];
  return vi.fn(async () => {
    const hop = script.shift();
    if (hop === undefined) {
      throw new Error("the transport was called more times than scripted");
    }
    return hop;
  });
}

function htmlPage(html: string): Hop {
  const body = Buffer.from(html, "utf-8");
  return {
    kind: "page",
    status: 200,
    contentType: "text/html",
    contentTypeHeader: "text/html; charset=utf-8",
    body,
    byteLength: body.byteLength,
  };
}

const noWait = async () => {};

async function kindOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return isWatcherError(error) ? error.kind : `not-a-watcher-error: ${String(error)}`;
  }
  return "fetched";
}

beforeEach(() => {
  throttle.acquireWebsiteDomainThrottle.mockReset();
  throttle.acquireWebsiteDomainThrottle.mockResolvedValue({ allowed: true });
  prismaTouched.count = 0;
});

describe("previewWebsitePage", () => {
  it("shows the page's text as a watch would read it, and looks for the words", async () => {
    const preview = await previewWebsitePage(
      "https://shop.example/item",
      ["Blue Mug", "large"],
      {
        resolve: resolverWith(),
        transport: transportOf(
          htmlPage(
            "<html><head><script>var stock = 'In stock';</script></head>" +
              "<body><h1>Blue mug</h1><p>Sold out</p></body></html>",
          ),
        ),
        sleep: noWait,
      },
    );

    expect(preview.excerpt).toContain("Blue mug");
    expect(preview.excerpt).toContain("Sold out");
    // A script is not the page's text, exactly as for a watch.
    expect(preview.excerpt).not.toContain("In stock");
    expect(preview.terms).toEqual([
      expect.objectContaining({ term: "Blue Mug", found: true }),
      { term: "large", found: false },
    ]);
    expect(preview.empty).toBe(false);
  });

  it("reports a page with no readable text as empty", async () => {
    const preview = await previewWebsitePage("https://app.example/", [], {
      resolve: resolverWith(),
      transport: transportOf(htmlPage("<html><body><script>render()</script></body></html>")),
      sleep: noWait,
    });

    expect(preview).toMatchObject({ empty: true, excerpt: "", truncated: false });
  });

  it("asks the shared per-host throttle for the host it fetches", async () => {
    await previewWebsitePage("https://shop.example/item", [], {
      resolve: resolverWith(),
      transport: transportOf(htmlPage("<p>x</p>")),
      sleep: noWait,
    });

    expect(throttle.acquireWebsiteDomainThrottle).toHaveBeenCalledWith(
      "shop.example",
      expect.any(Date),
    );
  });

  it("fails as throttled when the host was fetched a moment ago", async () => {
    throttle.acquireWebsiteDomainThrottle.mockResolvedValue({
      allowed: false,
      retryAfterMs: 60_000,
    });
    const transport = transportOf(htmlPage("<p>x</p>"));

    expect(
      await kindOf(
        previewWebsitePage("https://shop.example/", [], {
          resolve: resolverWith(),
          transport,
          sleep: noWait,
        }),
      ),
    ).toBe("throttled");
    expect(transport).not.toHaveBeenCalled();
  });

  /**
   * R1: a check shares the host's turn with scheduled runs, and waits for it
   * exactly as a run does — once, for as long as the throttle says, then one
   * more try. It never waits longer than that and never skips the queue.
   */
  it("waits its turn on a busy host like a run does, then fetches", async () => {
    throttle.acquireWebsiteDomainThrottle
      .mockResolvedValueOnce({ allowed: false, retryAfterMs: 9_000 })
      .mockResolvedValueOnce({ allowed: true });
    const sleep = vi.fn(async () => {});

    const preview = await previewWebsitePage("https://shop.example/", [], {
      resolve: resolverWith(),
      transport: transportOf(htmlPage("<p>ok</p>")),
      sleep,
    });

    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(9_000);
    expect(throttle.acquireWebsiteDomainThrottle).toHaveBeenCalledTimes(2);
    expect(preview.excerpt).toBe("ok");
  });

  it("asks the throttle again for each host a redirect leads to", async () => {
    await previewWebsitePage("https://a.example/", [], {
      resolve: resolverWith(),
      transport: transportOf(
        { kind: "redirect", status: 302, location: "https://b.example/" },
        htmlPage("<p>ok</p>"),
      ),
      sleep: noWait,
    });

    expect(throttle.acquireWebsiteDomainThrottle.mock.calls.map(([host]) => host)).toEqual([
      "a.example",
      "b.example",
    ]);
  });

  it("refuses a name that resolves to a private address, without connecting", async () => {
    const transport = transportOf(htmlPage("<p>internal</p>"));

    expect(
      await kindOf(
        previewWebsitePage("https://intranet.example/", [], {
          resolve: resolverWith({ "intranet.example": ["10.0.0.5"] }),
          transport,
          sleep: noWait,
        }),
      ),
    ).toBe("blocked-address");
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses a redirect to a private address, without following it", async () => {
    const transport = transportOf(
      { kind: "redirect", status: 302, location: "https://169.254.169.254/latest" },
      htmlPage("<p>metadata</p>"),
    );

    expect(
      await kindOf(
        previewWebsitePage("https://shop.example/", [], {
          resolve: resolverWith(),
          transport,
          sleep: noWait,
        }),
      ),
    ).toBe("blocked-address");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each(["http-error", "timeout", "unsupported-content-type"] as const)(
    "passes %s through",
    async (kind) => {
      const transport: Transport = vi.fn(async () => {
        throw new WatcherError(kind, "something went wrong");
      });

      expect(
        await kindOf(
          previewWebsitePage("https://shop.example/", [], {
            resolve: resolverWith(),
            transport,
            sleep: noWait,
          }),
        ),
      ).toBe(kind);
    },
  );

  it("touches no database table of its own", async () => {
    await previewWebsitePage("https://shop.example/", ["x"], {
      resolve: resolverWith(),
      transport: transportOf(htmlPage("<p>x</p>")),
      sleep: noWait,
    });

    expect(prismaTouched.count).toBe(0);
  });
});

describe("one check at a time per account", () => {
  it("refuses a second start until the first has ended", () => {
    expect(beginWebsitePreview("user-1")).toBe(true);
    expect(beginWebsitePreview("user-1")).toBe(false);
    // Another account is not held up by this one.
    expect(beginWebsitePreview("user-2")).toBe(true);

    endWebsitePreview("user-1");
    endWebsitePreview("user-2");

    expect(beginWebsitePreview("user-1")).toBe(true);
    endWebsitePreview("user-1");
  });
});
