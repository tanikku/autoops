import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

/**
 * What Koqentra says about itself to somebody who has not signed in.
 *
 * **This is the page an overclaim does the most damage on.** It is the one
 * somebody reads before they can check anything, and until this checkpoint it
 * described a different product — recurring workflow automation — while the
 * thing behind the sign-in button reads a piece of writing and says where it
 * belongs. What is fixed here is the promise, and the two halves that make it
 * honest: what Koqentra does, and what it does not do with the result.
 *
 * **The sign-in destination is checked by calling the action, not by reading
 * the source.** The form's `action` is an ordinary function on the element the
 * page returns, so a test can invoke it with `signIn` replaced — no hook in
 * production code, and no assertion about how the file happens to be written.
 */

/**
 * **`redirect` is replaced with something that throws, because the real one
 * does.** Next.js implements it by throwing a control-flow error the framework
 * catches, and everything after the call is unreachable. A mock that merely
 * recorded the call would let the page carry on rendering the English landing
 * underneath it — and the test would pass while the very thing it exists to
 * prevent still happened.
 */
class RedirectSignal extends Error {
  constructor(readonly to: string) {
    super(`redirect(${to})`);
    this.name = "RedirectSignal";
  }
}

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  auth: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("@/auth", () => ({
  signIn: mocks.signIn,
  auth: mocks.auth,
  signOut: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

const Home = (await import("@/app/page")).default;

beforeEach(() => {
  mocks.signIn.mockReset();
  // Signed out unless a test says otherwise: the landing page's own audience.
  mocks.auth.mockReset().mockResolvedValue(null);
  mocks.redirect.mockReset().mockImplementation((to: string) => {
    throw new RedirectSignal(to);
  });
});

type Query = { error?: string | string[]; signup?: string | string[] };

const tree = async (query: Query = {}) =>
  await Home({ searchParams: Promise.resolve(query) });

const render = async (query: Query = {}) =>
  renderToStaticMarkup(await tree(query));

/** The page as a reader sees it, with the markup taken out. */
const text = async (query: Query = {}) =>
  (await render(query)).replace(/<!-- -->|<wbr\/>/g, "").replace(/<[^>]*>/g, " ");

/** The first `<form>` in the returned element tree, or null. */
function findForm(node: unknown): ReactElement | null {
  if (!node || typeof node !== "object") {
    return null;
  }

  const element = node as ReactElement & { props?: Record<string, unknown> };

  if (element.type === "form") {
    return element;
  }

  const children = element.props?.children;

  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findForm(child);

    if (found !== null) {
      return found;
    }
  }

  return null;
}

type FullQuery = Query & { lang?: string };
const textIn = async (query: FullQuery) =>
  renderToStaticMarkup(await Home({ searchParams: Promise.resolve(query) }))
    .replace(/<!-- -->|<wbr\/>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ");
const flat = async (query: Query = {}) => (await text(query)).replace(/\s+/g, " ");

const { getPlanDefinition } = await import("@/lib/plans");
const { MONTHLY_YEN } = await import("@/lib/billing/pricing");
const { generateMetadata } = await import("@/app/page");

describe("what the product says it is", () => {
  it("leads with the promise and what Koqentra does", async () => {
    const page = await flat();

    expect(page).toContain("もう、何度も確認しなくていい。");
    expect(page).toContain(
      "気になるページをKoqentraが定期的に確認し、あなたが指定した条件に関係する変化をAIが判定して知らせます。",
    );
  });

  it("lets the headline wrap only after the comma", async () => {
    expect(await render()).toContain("もう、<wbr/>何度も確認しなくていい。");
  });

  it("names the six uses, each with an example condition", async () => {
    const html = await render();
    const page = await flat();

    expect(html.match(/data-use-case="/g)).toHaveLength(6);
    for (const title of [
      "ホテルの空室",
      "商品の再入荷",
      "価格の変化",
      "求人・募集情報",
      "補助金・自治体の情報",
      "その他のWebページ",
    ]) {
      expect(page).toContain(title);
    }
    expect(page).toContain("希望日にホテルの空室が出たら");
    expect(page).toContain("すべてのページで同じように監視できることを保証するものではありません");
  });

  it("explains how to start in three steps", async () => {
    const html = await render();

    expect(html.match(/data-step="/g)).toHaveLength(3);
    const steps = html.slice(html.indexOf('id="steps-heading"'), html.indexOf('id="pricing"'));
    expect(steps.indexOf("URLを入力")).toBeGreaterThan(-1);
    expect(steps.indexOf("URLを入力")).toBeLessThan(steps.indexOf("条件を入力"));
    expect(steps.indexOf("条件を入力")).toBeLessThan(steps.indexOf("監視を開始"));
  });

  /** The product's focus is watching pages; Creator is not presented here. */
  it("does not present Creator or social posting", async () => {
    for (const language of ["ja", "en"]) {
      const page = await textIn({ lang: language });

      for (const word of ["Creator", "SNS", "投稿", "social", "post drafts"]) {
        expect(page, `${language}: ${word}`).not.toContain(word);
      }
    }
  });

  it("says what to know before starting, below the first view", async () => {
    const page = await flat();

    for (const note of [
      "ログインが必要なページは確認できません。",
      "リアルタイムの監視ではありません。",
      "最初の確認ではページの内容を記録します。その後の変化が条件に関係するかをAIが判定します。",
      "最初から条件を満たしている場合、初回の確認では通知されません。",
      "メールで知らせるには、Workerごとの通知設定と、ご利用のプランでの利用権限が必要です。",
      "AIの判定は正確さを保証するものではありません。",
    ]) {
      expect(page).toContain(note);
    }
    expect(page.indexOf("ご利用前に知っておいていただきたいこと")).toBeGreaterThan(
      page.indexOf("料金プラン"),
    );
  });

  it("answers the six questions", async () => {
    const html = await render();
    const page = await flat();

    expect(html.match(/data-faq="/g)).toHaveLength(6);
    for (const question of [
      "登録だけで料金はかかりますか?",
      "無料トライアルはいつ始まりますか?",
      "トライアル終了後はどうなりますか?",
      "どんなページを監視できますか?",
      "通知はどのように届きますか?",
      "有料プランは購入できますか?",
    ]) {
      expect(page).toContain(question);
    }
    expect(page).toContain("自動で料金が発生することはありません");
  });
});

describe("what it must not promise", () => {
  it.each(["ja", "en"])("makes none of the forbidden promises, in %s", async (language) => {
    const page = (await textIn({ lang: language })).toLowerCase();

    for (const promise of [
      "必ず通知",
      "すべてのサイト",
      "あらゆる",
      "即座",
      "精度を保証",
      "根拠",
      "人気",
      "no.1",
      "always notif",
      "every site",
      "any website",
      "instantly",
      "guaranteed accuracy",
      "most popular",
    ]) {
      expect(page, promise).not.toContain(promise);
    }
    // "real-time" appears only as what the product is not.
    expect(page.match(/リアルタイム|real-time/g)?.length ?? 0).toBe(1);
  });
});

/**
 * **Prices and allowances come from the catalogue**, so a change there is a
 * change here and nothing is written twice.
 */
describe("the pricing", () => {
  it("shows the trial and the three plans, with Standard recommended", async () => {
    const html = await render();

    for (const id of ["trial", "lite", "standard", "pro"]) {
      expect(html).toContain(`data-plan="${id}"`);
    }
    const standard = html.slice(html.indexOf('data-plan="standard"'), html.indexOf('data-plan="pro"'));
    expect(standard).toContain("おすすめ");
    expect(html.match(/おすすめ/g)).toHaveLength(1);
  });

  it.each(["lite", "standard", "pro"] as const)("shows %s as it is defined", async (id) => {
    const html = await render();
    const start = html.indexOf(`data-plan="${id}"`);
    const next = html.indexOf("data-plan=", start + 10);
    const card = html.slice(start, next < 0 ? undefined : next).replace(/<!-- -->/g, "");
    const plan = getPlanDefinition(id);

    expect(card).toContain(`月額 ${MONTHLY_YEN[id].toLocaleString("en-US")} 円`);
    expect(card).toContain(`同時に稼働できるWorker数 ${plan.activeWorkerLimit} 件`);
    expect(card).toContain(`AI処理 月 ${plan.aiProcessingLimit} 回`);
    expect(card).toContain(`手動実行 月 ${plan.manualRunLimit} 回`);
    expect(card).toContain(
      plan.email === "one-worker" ? "1 つの Worker からメール通知" : "すべての Worker からメール通知",
    );
    expect(card).toContain(
      plan.history.kind === "days" ? `実行履歴 ${plan.history.days} 日分` : "",
    );
    expect(card).not.toContain("YouTube");
  });

  it("matches the agreed numbers", async () => {
    const page = await flat();

    expect(page).toContain("月額 780 円");
    expect(page).toContain("月額 1,480 円");
    expect(page).toContain("月額 2,480 円");
  });

  it("shows the trial from its definition, counted over the trial", async () => {
    const html = (await render()).replace(/<!-- -->/g, "");
    const trial = getPlanDefinition("trial");
    const card = html.slice(html.indexOf('data-plan="trial"'), html.indexOf('data-plan="lite"'));

    expect(card).toContain("14日間 無料");
    expect(card).toContain("最初のWorkerを「有効」にした時点で始まります");
    expect(card).toContain(`同時に稼働できるWorker数 ${trial.activeWorkerLimit} 件`);
    expect(card).toContain(`AI処理 ${trial.aiProcessingLimit} 回(トライアル期間中)`);
    expect(card).toContain(`手動実行 ${trial.manualRunLimit} 回(トライアル期間中)`);
    expect(card).toContain("すべての Worker からメール通知");
  });

  it("says plainly that purchase is limited, and offers no way to buy", async () => {
    const html = await render();

    expect(await flat()).toContain(
      "有料プランは順次受付しています。現在、購入できるアカウントは限定されています。",
    );
    expect(html).not.toContain("/dashboard/billing");
    expect(html).not.toContain("checkout");
  });

  it("tells AI processing apart from checking a page, and email entitlement from delivery", async () => {
    const page = await flat();

    expect(page).toContain("変更がない確認ではAI処理を使いません。");
    expect(page).toContain("メール通知は、Workerごとに通知をONにした場合に届きます。");
  });
});

describe("the call to action", () => {
  const publicBeta = (limit = "10", enabled = "true") => {
    vi.stubEnv("AUTH_ACCESS_MODE", "public-beta");
    vi.stubEnv("PUBLIC_BETA_SIGNUP_ENABLED", enabled);
    vi.stubEnv("PUBLIC_BETA_SIGNUP_LIMIT", limit);
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("offers to sign up and start monitoring while signups are open", async () => {
    publicBeta();
    const page = await flat();

    expect(page).toContain("Googleで無料登録して監視を始める");
    expect(page).toContain("Public Beta 受付中(受付上限 10 名)");
    expect(page).toContain("料金を見る");
    expect(page).toContain("14日間の無料トライアルは、最初の監視を開始した時点から始まります。登録しただけでは始まりません。");
  });

  it.each([
    ["signups are stopped", () => publicBeta("10", "false"), "現在、新規受付は停止しています。登録済みの方はログインできます。"],
    ["the beta is invitation-only", () => vi.stubEnv("AUTH_ACCESS_MODE", ""), "現在は招待制です。招待されたGoogleアカウントでログインできます。"],
  ])("does not offer to sign up when %s", async (_name, setUp, said) => {
    setUp();
    const page = await flat();

    expect(page).not.toContain("Googleで無料登録して監視を始める");
    expect(page).toContain("Googleでログイン");
    expect(page).toContain(said);
  });

  it("links to the pricing on the same page", async () => {
    const html = await render();

    expect(html.match(/href="#pricing"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('id="pricing"');
  });

  /**
   * **Where sign-in lands, proved by running the action.** A new member's first
   * task is starting a watch, so the landing page sends them straight to it.
   * Other ways in are not this page's to change.
   */
  it("sends somebody who signs in from here to Quick Web Monitoring", async () => {
    mocks.signIn.mockClear();

    const form = findForm(await tree());
    const action = (form?.props as { action?: () => Promise<void> })?.action;

    await action?.();

    expect(mocks.signIn).toHaveBeenCalledTimes(1);
    expect(mocks.signIn).toHaveBeenCalledWith("google", { redirectTo: "/dashboard/new" });
  });
});

describe("in English", () => {
  it("says the same things", async () => {
    vi.stubEnv("AUTH_ACCESS_MODE", "public-beta");
    vi.stubEnv("PUBLIC_BETA_SIGNUP_ENABLED", "true");
    vi.stubEnv("PUBLIC_BETA_SIGNUP_LIMIT", "10");
    const page = await textIn({ lang: "en" });
    vi.unstubAllEnvs();

    expect(page).toContain("Stop checking the same pages over and over.");
    expect(page).toContain("Sign up with Google and start monitoring");
    expect(page).toContain("Paid plans are opening gradually. For now, only some accounts can purchase.");
    expect(page).toContain("If the condition is already met at the start, the first check sends no notification.");
    expect(page).toContain("780");
  });

  it("declares its language, Japanese by default", async () => {
    expect(await render()).toMatch(/^<div lang="ja"/);
    expect(renderToStaticMarkup(await Home({ searchParams: Promise.resolve({ lang: "en" }) }))).toMatch(
      /^<div lang="en"/,
    );
  });

  it("offers the language switch, and keeps the language on the legal links", async () => {
    const ja = await render();
    const en = renderToStaticMarkup(await Home({ searchParams: Promise.resolve({ lang: "en" }) }));

    expect(ja).toContain('href="/?lang=en"');
    expect(en).toContain('href="/?lang=ja"');
    expect(en).toContain('href="/privacy?lang=en"');
    expect(en).toContain('href="/terms?lang=en"');
    expect(en).toContain('href="/legal?lang=en"');
  });

  it("titles the page for what it offers, in either language", async () => {
    const ja = await generateMetadata({ searchParams: Promise.resolve({}) });
    const en = await generateMetadata({ searchParams: Promise.resolve({ lang: "en" }) });

    expect(ja.title).toBe("Koqentra — もう、何度も確認しなくていい。");
    expect(String(ja.description)).toContain("AIが判定");
    expect(String(ja.description)).not.toContain("Creator");
    expect(en.title).toBe("Koqentra — Stop checking the same pages over and over.");
  });
});

describe("the beta section", () => {
  const publicBeta = (limit = "10", enabled = "true") => {
    vi.stubEnv("AUTH_ACCESS_MODE", "public-beta");
    vi.stubEnv("PUBLIC_BETA_SIGNUP_ENABLED", enabled);
    vi.stubEnv("PUBLIC_BETA_SIGNUP_LIMIT", limit);
  };

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("states the configured cap, and no remaining count", async () => {
    publicBeta("10");
    const page = await text();

    expect(page).toContain("受付上限は10名です。");
    expect(page).not.toContain("残り");
  });

  it("follows the configured cap rather than a written number", async () => {
    publicBeta("25");

    expect(await text()).toContain("受付上限は25名です。");
  });

  it.each([
    ["switched off", "10", "false"],
    ["with no usable limit", "ten", "true"],
  ])("says signup is stopped when %s", async (_label, limit, enabled) => {
    publicBeta(limit, enabled);
    const page = await text();

    expect(page).toContain("現在、新規受付は停止しています。");
    expect(page).not.toContain("受付上限は");
  });

  it("says the trial starts on the first activated worker, with the plan's numbers", async () => {
    publicBeta();
    const page = (await text()).replace(/\s+/g, " ");

    expect(page).toContain("Googleアカウントでログインして参加します。");
    expect(page).toContain("最初のWorkerを「有効」にした時点で、14日間の無料トライアルが始まります。");
    expect(page).toContain("登録しただけでは始まりません。");
  });

  it("says what happens after the trial, as the entitlement code does it", async () => {
    publicBeta();

    expect(await text()).toContain(
      "トライアル終了後、Workerは実行されなくなります。Worker・履歴・設定は保存されたままで、自動で料金が発生することはありません。",
    );
  });

  it("calls itself Public Beta in Public Beta", async () => {
    publicBeta();
    const page = await text();

    expect(page).toContain("Public Betaについて");
    expect(page).not.toContain("Closed Beta");
  });

  it("calls itself an invitation-only Closed Beta otherwise", async () => {
    vi.stubEnv("AUTH_ACCESS_MODE", "");
    const page = await text();

    expect(page).toContain("Closed Betaについて");
    expect(page).toContain("現在は招待制です。");
    expect(page).not.toContain("受付上限は");
  });
});

/**
 * **A refusal says signup is closed, in both languages, and nothing else.**
 * Naming the account would confirm to whoever holds it that it exists, and the
 * query Auth.js appends carries the error's type alone.
 */
describe("when sign-in was refused", () => {
  const REFUSED_JA = "Public Betaの新規受付は現在停止しています。受付再開までお待ちください。";
  const REFUSED_EN =
    "Public Beta signup is currently closed. Please check back when registration reopens.";

  it("says signup is closed, in Japanese and English", async () => {
    const page = await text({ error: "AccessDenied" });

    expect(page).toContain(REFUSED_JA);
    expect(page).toContain(REFUSED_EN);
  });

  it("says nothing of the kind to an ordinary visitor", async () => {
    const page = await text();

    expect(page).not.toContain(REFUSED_JA);
    expect(page).not.toContain(REFUSED_EN);
  });

  it("shows no generic Auth.js wording", async () => {
    const page = await text({ error: "AccessDenied" });

    for (const generic of ["AccessDenied", "Access denied", "Authentication error", "Sign in failed"]) {
      expect(page).not.toContain(generic);
    }
  });

  it.each(["@", "allowlist", "invited accounts:"])(
    "names no address or list — %o",
    async (leak) => {
      expect(await text({ error: "AccessDenied" })).not.toContain(leak);
    },
  );
});

describe("what the page keeps", () => {
  it("keeps the name", async () => {
    expect(await render()).toContain("Koqentra");
  });

  it("keeps the privacy notice one click away", async () => {
    expect(await render()).toContain('href="/privacy"');
  });

  /** The repository link is unchanged here; renaming it is not this change. */
  it("keeps the source link where it was", async () => {
    expect(await render()).toContain('href="https://github.com/tanikku/autoops"');
  });

  it("keeps the beta footer", async () => {
    expect(await text()).toContain("Closed Beta");
  });

  /** The three documents a visitor may need before signing in or buying. */
  it("links the privacy policy, the terms and the legal notice", async () => {
    const html = await render();

    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
    expect(html).toContain('href="/legal"');
    expect(await text()).toContain("利用規約");
    expect(await text()).toContain("特定商取引法に基づく表記");
  });
});

/**
 * A headline that wraps is a headline that fits. Nothing here is measured —
 * what is fixed is that no width is written into the markup, which is how a
 * landing page starts overflowing on a phone.
 */
describe("on a narrow screen", () => {
  it("writes no fixed width", async () => {
    const html = await render();

    expect(html).not.toMatch(/style="[^"]*width/);
    expect(html).not.toMatch(/w-\[\d/);
  });

  it("lets the long sentences balance rather than run off", async () => {
    expect(await render()).toContain("text-balance");
  });
});

/**
 * Who this page is for, and who is sent past it.
 *
 * **The regression this closes is a document-language one.** The root layout
 * now declares the account's language on `<html>`, and everything on this page
 * is written in English only. A Japanese account opening `/` would therefore
 * be handed English copy inside a document claiming to be Japanese — worse
 * than the plain English page it replaced, because the markup is now
 * confidently wrong. Not rendering it for them is what removes the state
 * rather than making it rarer.
 */
describe("who the landing page is for", () => {
  it("shows a visitor with no session the page, as before", async () => {
    mocks.auth.mockResolvedValue(null);

    expect(await text()).toContain("もう、何度も確認しなくていい。");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("sends a signed-in reader to the home screen", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "test-user" } });

    await expect(tree()).rejects.toBeInstanceOf(RedirectSignal);
    expect(mocks.redirect).toHaveBeenCalledWith("/dashboard");
  });

  /**
   * **The English landing must not be rendered underneath the redirect.** This
   * is the assertion that would fail if `redirect` were ever called without
   * leaving the function — the whole point of the change.
   */
  it("renders none of the English landing for them", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "test-user" } });

    const thrown = await tree().catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(RedirectSignal);
    expect((thrown as RedirectSignal).to).toBe("/dashboard");
  });

  /**
   * A session object without a usable id is not somebody signed in — the shape
   * an expired or half-established session can arrive in. Treating it as an
   * account would send a visitor to a screen that would only bounce them back.
   */
  it.each([
    ["a session with no user", {}],
    ["a user with no id", { user: {} }],
  ])("treats %s as signed out", async (_name, session) => {
    mocks.auth.mockResolvedValue(session);

    expect(await text()).toContain("もう、何度も確認しなくていい。");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  /**
   * **A refused sign-in leaves no session**, so the message it comes back for
   * is still reachable. The allowlist rejects before a token is minted — there
   * is nothing to redirect on — and this is the case that would break if the
   * boundary above were ever widened past "is there a session".
   */
  it("still shows a refused visitor why they were turned away", async () => {
    mocks.auth.mockResolvedValue(null);

    expect(await text({ error: "AccessDenied" })).toContain(
      "Public Beta signup is currently closed.",
    );
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

/**
 * A new participant the Public Beta could not take in. There is no account
 * language before sign-in, so the notice is given in both.
 */
describe("a Public Beta signup that could not be taken", () => {
  it("says the cap is reached, in Japanese and English", async () => {
    const page = await text({ signup: "full" });

    expect(page).toContain("Public Betaの受付上限に達しました。受付再開までお待ちください。");
    expect(page).toContain(
      "Public Beta has reached its current signup limit. Please check back when registration reopens.",
    );
    expect(page).not.toContain("invited accounts");
  });

  it("says signup is closed, in Japanese and English", async () => {
    const page = await text({ signup: "closed" });

    expect(page).toContain("Public Betaの新規受付は現在停止しています。");
    expect(page).toContain("Public Beta signup is currently closed.");
  });

  it("says nothing for any other value, or none", async () => {
    for (const query of [{}, { signup: "other" }, { error: "Configuration" }]) {
      const page = await text(query);

      expect(page).not.toContain("Public Beta");
    }
  });

  it("leaves the signed-in visitor going home, not to the notice", async () => {
    mocks.auth.mockResolvedValue({ user: { id: "user-1" } });

    await expect(tree({ signup: "full" })).rejects.toThrow("redirect(/dashboard)");
  });
});

/**
 * What signing in with Google shares, said before the Google screen.
 *
 * **Every sentence here is a claim about the implementation.** The provider is
 * Auth.js's stock Google provider with no extra scope, no adapter and no token
 * stored; the account row keeps the Google id, email, name and image URL —
 * the same four the privacy notice lists. A change to any of those makes this
 * panel wrong, and the panel is read before anything can be checked.
 */
describe("what signing in with Google shares", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("says what is received and what is not, in Japanese", async () => {
    const page = await flat();

    expect(page).toContain("Googleログインについて");
    expect(page).toContain(
      "取得する情報は、メールアドレス・表示名・プロフィール画像URL・ユーザー識別IDなど、本人確認に必要な基本情報です。Gmailの内容やGoogleドライブのファイル、パスワードにはアクセスしません。",
    );
  });

  it("says the same in English", async () => {
    const page = await textIn({ lang: "en" });

    expect(page).toContain("About Google sign-in");
    expect(page).toContain(
      "We receive basic account information needed to identify you, such as your email address, display name, profile picture URL, and user ID. We do not access your Gmail messages, Google Drive files, or password.",
    );
  });

  it("sits under the sign-in button, before anything else on the page", async () => {
    const html = await render();
    const button = html.indexOf("Googleでログイン");
    const panel = html.indexOf("data-signin-info");

    expect(button).toBeGreaterThan(-1);
    expect(panel).toBeGreaterThan(button);
    expect(panel).toBeLessThan(html.indexOf('id="use-cases-heading"'));
  });

  it("links the privacy policy from the panel, keeping the language", async () => {
    const panelOf = (html: string) =>
      html.slice(html.indexOf("data-signin-info"), html.indexOf("</section>", html.indexOf("data-signin-info")));

    expect(panelOf(await render())).toContain('href="/privacy"');
    expect(panelOf(await render())).toContain("プライバシーポリシーを見る");

    const en = renderToStaticMarkup(await Home({ searchParams: Promise.resolve({ lang: "en" }) }));
    expect(panelOf(en)).toContain('href="/privacy?lang=en"');
    expect(panelOf(en)).toContain("Read the Privacy Policy");
  });

  it.each([
    ["signups are open", { mode: "public-beta", enabled: "true" }],
    ["signups are stopped", { mode: "public-beta", enabled: "false" }],
    ["the beta is invitation-only", { mode: "", enabled: "" }],
  ])("is shown once when %s", async (_name, { mode, enabled }) => {
    vi.stubEnv("AUTH_ACCESS_MODE", mode);
    vi.stubEnv("PUBLIC_BETA_SIGNUP_ENABLED", enabled);
    vi.stubEnv("PUBLIC_BETA_SIGNUP_LIMIT", "10");
    const html = await render();

    expect(html.match(/data-signin-info/g)?.length).toBe(1);
    expect(html.match(/Googleログインについて/g)?.length).toBe(1);
  });

  it("is shown beside a refused-signup notice too", async () => {
    expect(await flat({ signup: "full" })).toContain("Googleログインについて");
  });

  /** An explanation, not a hurdle: nothing to tick, open or agree to. */
  it("adds no checkbox, dialog or second step to signing in", async () => {
    const html = await render();

    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("<dialog");
    expect(html.match(/<form/g)?.length).toBe(1);
  });

  it("does not repeat the free-signup answer", async () => {
    const page = await flat();

    expect(page.match(/かかりません。登録しただけでは/g)?.length).toBe(1);
  });
});
