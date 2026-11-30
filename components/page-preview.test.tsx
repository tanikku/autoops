import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/**
 * What the page-check panel says in each state, rendered to markup.
 *
 * There is no DOM in these tests; the rules about which answer may be shown are
 * fixed in `lib/page-preview-state.test.ts`, and these fix the words and that
 * page text arrives as text.
 */

vi.mock("@/app/dashboard/new/preview-action", () => ({
  previewWebsitePageAction: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("@/app/dashboard/new/actions", () => ({ createRoutineAction: vi.fn() }));
vi.mock("@/components/notification/use-action-result", () => ({ useActionResult: vi.fn() }));

const { PagePreview, PreviewResult } = await import("@/components/page-preview");
const { WorkerFields } = await import("@/components/worker-fields");
const { TemplateWatchForm } = await import("@/components/template-watch-form");

describe("where the check is offered", () => {
  const fields = (props: { kind: "website" | "prompt"; pagePreview?: boolean }) =>
    renderToStaticMarkup(
      <WorkerFields values={{}} timezone="Asia/Tokyo" language="ja" {...props} />,
    );

  it("on the hire form, for a website worker", () => {
    expect(fields({ kind: "website", pagePreview: true })).toContain("ページを確認する");
  });

  it("not on the edit form, which does not ask for it", () => {
    expect(fields({ kind: "website" })).not.toContain("ページを確認する");
  });

  it("not for a worker that watches no page", () => {
    expect(fields({ kind: "prompt", pagePreview: true })).not.toContain("ページを確認する");
  });

  it.each(["hotel-availability", "product-restock"] as const)(
    "on the %s template form",
    (templateId) => {
      const html = renderToStaticMarkup(
        <TemplateWatchForm templateId={templateId} timezone="Asia/Tokyo" language="ja" />,
      );

      expect(html).toContain("ページを確認する");
      expect(html).toContain('data-page-preview=""');
    },
  );
});

const base = { excerpt: "Blue mug", truncated: false, empty: false, terms: [] };

describe("PagePreview", () => {
  it("offers the check, and says it judges nothing and promises nothing", () => {
    const html = renderToStaticMarkup(<PagePreview language="ja" urlField="websiteUrl" />);

    expect(html).toContain("ページを確認する");
    expect(html).toContain('type="button"');
    expect(html).toContain("条件・空室・在庫の判定は行っていません");
    expect(html).toContain("今後も同じように読み取れるとは限りません");
    expect(html).toContain("まだ確認していません。");
    expect(html).not.toMatch(/監視可能|正常に監視できる/);
  });
});

describe("PreviewResult", () => {
  it("A: not checked, and out of date after an edit", () => {
    expect(
      renderToStaticMarkup(<PreviewResult view={{ kind: "idle", stale: false }} language="ja" />),
    ).toContain("まだ確認していません。");
    expect(
      renderToStaticMarkup(<PreviewResult view={{ kind: "idle", stale: true }} language="ja" />),
    ).toContain("もう一度確認してください");
  });

  it("B: checking", () => {
    expect(renderToStaticMarkup(<PreviewResult view={{ kind: "checking" }} language="ja" />)).toContain(
      "確認中…",
    );
  });

  it("C: fetched, with the readable text", () => {
    const html = renderToStaticMarkup(
      <PreviewResult view={{ kind: "fetched", preview: { ...base, truncated: true } }} language="ja" />,
    );

    expect(html).toContain("ページを取得できました。");
    expect(html).toContain("Blue mug");
    expect(html).toContain("先頭部分だけを表示しています。");
  });

  it("D: fetched, words not found — with what was and was not", () => {
    const html = renderToStaticMarkup(
      <PreviewResult
        view={{
          kind: "missing",
          preview: {
            ...base,
            terms: [
              { term: "Blue mug", found: true, context: { before: "", match: "Blue mug", after: "" } },
              { term: "XL", found: false },
            ],
          },
        }}
        language="ja"
      />,
    );

    expect(html).toContain("入力した文字の一部が本文に見つかりませんでした");
    expect(html).toContain("見つかりました");
    expect(html).toContain("見つかりません");
    expect(html).toContain("JavaScriptで表示される文字");
  });

  it("D: fetched, but nothing readable", () => {
    const html = renderToStaticMarkup(
      <PreviewResult view={{ kind: "missing", preview: { ...base, excerpt: "", empty: true } }} language="ja" />,
    );

    expect(html).toContain("読み取れる文字がありませんでした");
  });

  it("E: failed, with the reason", () => {
    const html = renderToStaticMarkup(
      <PreviewResult view={{ kind: "failed", message: "時間内にページを取得できませんでした。" }} language="ja" />,
    );

    expect(html).toContain("ページを取得できませんでした。");
    expect(html).toContain("時間内にページを取得できませんでした。");
  });

  it("F: a wait", () => {
    expect(
      renderToStaticMarkup(<PreviewResult view={{ kind: "limited", message: "待ってください" }} language="ja" />),
    ).toContain("待ってください");
  });

  it("shows page text as text, never as markup", () => {
    const html = renderToStaticMarkup(
      <PreviewResult
        view={{
          kind: "fetched",
          preview: {
            ...base,
            excerpt: '<img src=x onerror="alert(1)"><script>alert(2)</script>',
            terms: [
              {
                term: "<b>",
                found: true,
                context: { before: "<i>", match: "<b>", after: "</b>" },
              },
            ],
          },
        }}
        language="en"
      />,
    );

    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;img");
    expect(html).toContain("&lt;script&gt;");
  });
});
