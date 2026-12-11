import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Hiring a worker by purpose.
 *
 * Rendered to static markup like the other form suites: each purpose is opened
 * through `initialPurpose`, which is the same state a card click sets.
 */

vi.mock("@/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
const actions = vi.hoisted(() => ({
  createRoutineAction: vi.fn(),
  generateWorkerDraftAction: vi.fn(),
}));
vi.mock("@/app/dashboard/new/actions", () => actions);
vi.mock("@/components/notification/use-action-result", () => ({
  useActionResult: () => {},
}));

const { CreateWorkerFlow } = await import("@/components/create-worker-flow");
type Purpose = Parameters<typeof CreateWorkerFlow>[0]["initialPurpose"];
const { t } = await import("@/lib/i18n");
type TranslationKey = Parameters<typeof t>[1];

function render(
  initialPurpose: Purpose = null,
  language = "ja",
  extra: Partial<Parameters<typeof CreateWorkerFlow>[0]> = {},
) {
  return renderToStaticMarkup(
    <CreateWorkerFlow
      timezone="Asia/Tokyo"
      language={language}
      initialPurpose={initialPurpose}
      {...extra}
    />,
  );
}

/** The opening tag of the element with this id. */
function tag(html: string, id: string): string {
  return new RegExp(`<[a-z]+ id="${id}"[^>]*>`).exec(html)?.[0] ?? "";
}

/** The options of the frequency select, in order. */
function frequencyOptions(html: string): string[] {
  const select = /<select[^>]*name="frequency"[^>]*>([\s\S]*?)<\/select>/.exec(html)?.[1] ?? "";
  return [...select.matchAll(/value="([^"]+)"/g)].map((match) => match[1]);
}

/** The value of the hidden input with this name, or null when there is none. */
function hidden(html: string, name: string): string | null {
  return new RegExp(`<input type="hidden" name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? null;
}

/** The purpose choice, after Quick Web Monitoring at the top of the first screen. */
function choice(html: string, language = "ja"): string {
  return html.slice(html.indexOf(t(language, "create.purpose.heading")));
}

const PRIMARY = ["create.purpose.web.title", "create.purpose.ai.title"] as const;

const RECOMMENDED = [
  "create.purpose.municipal.title",
  "create.purpose.price.title",
  "create.purpose.careers.title",
] as const;

const OTHERS = [
  "create.purpose.hotel.title",
  "create.purpose.restock.title",
  "create.purpose.website.title",
  "create.purpose.youtube.title",
  "create.purpose.free.title",
] as const;

const WEB_CHOICES = [
  ...RECOMMENDED,
  "create.purpose.hotel.title",
  "create.purpose.restock.title",
  "create.purpose.website.title",
] as const;

/** Where each key's words first appear, as rendered (apostrophes escaped). */
function positions(html: string, language: string, keys: readonly TranslationKey[]): number[] {
  return keys.map((key) => html.indexOf(t(language, key).replaceAll("'", "&#x27;")));
}

function inOrder(found: number[]): boolean {
  return found.every((position) => position > -1) &&
    [...found].sort((a, b) => a - b).every((position, index) => position === found[index]);
}

describe("the first screen", () => {
  it.each(["ja", "en"])(
    "leads with web watching, then AI work, then three recommended watches, in %s",
    (language) => {
      const html = render(null, language);

      expect(html).toContain(t(language, "create.purpose.heading"));
      expect(html).toContain(t(language, "create.purpose.recommended.heading"));
      expect(inOrder(positions(html, language, [...PRIMARY, ...RECOMMENDED]))).toBe(true);
    },
  );

  it("words the two main cards and the three recommendations as agreed", () => {
    const html = render(null, "ja");

    expect(html).toContain("Webページの変化を知らせる");
    expect(html).toContain("指定したWebページを定期的に確認し、前回からの変化を検知します。");
    expect(html).toContain("AIに定期的な仕事を任せる");
    expect(html).toContain("登録した指示に沿って、AIが文章作成や分析を定期的に実行します。");
    for (const [title, detail] of [
      ["自治体のお知らせ", "募集・イベント・手続きの変更"],
      ["商品価格・再入荷", "価格や在庫表示の変化"],
      ["採用・募集情報", "求人情報や応募条件の変更"],
    ]) {
      expect(html).toContain(title);
      expect(html).toContain(detail);
    }
  });

  /** Reordered, not removed: every earlier way in is still one click away. */
  it.each(["ja", "en"])("keeps every other use under a toggle, in %s", (language) => {
    const html = choice(render(null, language), language);
    const details = /<details[^>]*>([\s\S]*?)<\/details>/.exec(html)?.[1] ?? "";

    expect(details).toMatch(/^<summary/);
    expect(details).toContain(t(language, "create.purpose.others.toggle"));
    expect(inOrder(positions(details, language, OTHERS))).toBe(true);
    expect(html.indexOf("<details")).toBeGreaterThan(
      Math.max(...positions(html, language, RECOMMENDED)),
    );
  });

  it("makes every card one button", () => {
    const html = choice(render());
    const buttons = html.match(/<button type="button"/g) ?? [];

    expect(buttons).toHaveLength(PRIMARY.length + RECOMMENDED.length + OTHERS.length);
    expect(html).toContain("focus-visible:ring-3");
  });

  it("says what a draft, a first check and the next run mean", () => {
    const html = render();

    expect(html).toContain(t("ja", "create.purpose.guide.draft"));
    expect(html).toContain(t("ja", "create.purpose.guide.firstCheck"));
    expect(html).toContain(t("ja", "create.purpose.guide.nextRun"));
  });

  it("offers no price-drop card, and Quick Web Monitoring is its only form", () => {
    const html = render();

    expect(html).not.toContain("値下がり");
    expect(html.match(/<form/g)).toHaveLength(1);
    expect(html.indexOf("<form")).toBeGreaterThan(html.indexOf("data-quick-watch"));
    expect(choice(html)).not.toContain("<form");
  });

  it("puts the AI draft away until the person builds their own", () => {
    expect(render()).not.toContain(t("ja", "worker.create.draftHeading"));
  });

  it("says the video search is YouTube's", () => {
    expect(t("ja", "create.purpose.youtube.description")).toContain("YouTube");
    expect(t("en", "create.purpose.youtube.description")).toContain("YouTube");
  });
});

describe("watching a web page", () => {
  it.each(["ja", "en"])("offers the six watches, recommended first, in %s", (language) => {
    const html = render("web", language);

    expect(html).toContain(t(language, "create.purpose.web.heading"));
    expect(inOrder(positions(html, language, WEB_CHOICES))).toBe(true);
    expect(html).not.toContain("<form");
  });

  it("goes back to the first choice from here", () => {
    expect(render("web")).toContain(t("ja", "create.purpose.back"));
  });

  it.each(["municipal", "price", "careers", "hotel", "restock", "website"] as const)(
    "goes back to the web choices from %s",
    (purpose) => {
      const html = render(purpose);

      expect(html).toContain(t("ja", "create.purpose.backToWeb"));
      expect(html).not.toContain(t("ja", "create.purpose.back"));
    },
  );
});

describe("checking a product's price", () => {
  const html = render("price");

  it("is the generic website form with the existing product-page example applied", () => {
    expect(hidden(html, "kind")).toBe("website");
    expect(html).toContain(`value="${t("ja", "template.productPage.name")}"`);
    expect(html).toContain("この商品ページで変わったところを、簡潔に分かりやすくまとめてください。");
    expect(html).toContain('name="websiteUrl"');
  });

  it("adds no condition, no template origin and no draft", () => {
    expect(tag(html, "targetCondition")).not.toContain("value=");
    expect(html).not.toContain('name="templateId"');
    expect(html).not.toContain(t("ja", "worker.create.draftHeading"));
  });
});

describe.each([
  ["municipal", "template.municipalNotices.name"],
  ["careers", "template.careersPage.name"],
] as const)("the recommended %s watch", (purpose, nameKey) => {
  const html = render(purpose);

  it("is the generic website form with its existing example applied", () => {
    expect(hidden(html, "kind")).toBe("website");
    expect(html).toContain(`value="${t("ja", nameKey)}"`);
    expect(html).toContain('name="websiteUrl"');
  });

  it("adds no template origin, no draft and no kind picker", () => {
    expect(html).not.toContain('name="templateId"');
    expect(html).not.toContain(t("ja", "worker.create.draftHeading"));
    expect(html).not.toContain(t("ja", "worker.create.kindHeading"));
  });
});

describe("recurring AI work", () => {
  const html = render("ai");

  it("is the generic prompt form with the existing idea example applied", () => {
    expect(hidden(html, "kind")).toBe("prompt");
    expect(html).toContain(`value="${t("ja", "template.ideaGenerator.name")}"`);
    expect(html).toContain("下のテーマについて、新しいアイデアを5つ考えてください。");
  });

  it("drafts nothing, records no template origin, and shows no kind picker", () => {
    expect(actions.generateWorkerDraftAction).not.toHaveBeenCalled();
    expect(actions.createRoutineAction).not.toHaveBeenCalled();
    expect(html).not.toContain('name="templateId"');
    expect(html).not.toContain(t("ja", "worker.create.draftHeading"));
    expect(html).not.toContain(t("ja", "worker.create.kindHeading"));
  });
});

describe("finding YouTube videos", () => {
  const html = render("youtube");

  it("is the generic discovery form with the existing recommendation example applied", () => {
    expect(hidden(html, "kind")).toBe("discovery");
    expect(hidden(html, "discoverySource")).toBe("youtube");
    expect(html).toContain(`value="${t("ja", "template.recommendationFinder.name")}"`);
    expect(html).toContain('name="discoveryQuery"');
    expect(html).not.toContain('name="templateId"');
  });

  it("says it searches YouTube only, not the whole web", () => {
    expect(html).toContain(t("ja", "create.purpose.youtube.note"));
    expect(t("ja", "create.purpose.youtube.note")).toContain("YouTube");
  });
});

describe("a hotel vacancy", () => {
  const html = render("hotel");

  it("shows its own fields, helper and limits", () => {
    expect(html).toContain(t("ja", "template.hotel.title"));
    expect(html).toContain(t("ja", "template.hotel.helper"));
    expect(html).toContain(t("ja", "template.hotel.limitation"));
    expect(html).toContain('name="stayDate"');
    expect(html).toContain('name="room"');
    expect(html).toContain('name="maxPrice"');
    expect(html).toContain('name="notes"');
    expect(html).toContain('name="websiteUrl"');
    expect(html).toContain('name="templateId" value="hotel-availability"');
  });

  it("sends no prompt, condition or kind of its own", () => {
    expect(html).not.toContain('name="prompt"');
    expect(html).not.toContain('name="targetCondition"');
    expect(html).not.toContain('name="kind"');
  });

  it("offers every 6 hours, every 3 hours and daily, defaulting to 6 hours", () => {
    expect(frequencyOptions(html)).toEqual(["every-6-hours", "every-3-hours", "daily"]);
    expect(html).toMatch(/<option value="every-6-hours" selected="">/);
  });

  it("asks for a starting time, and says what checking more often costs", () => {
    expect(html).toContain(t("ja", "worker.field.intervalRunAt"));
    expect(tag(html, "runAt")).toContain('required=""');
    expect(html).toContain(t("ja", "worker.field.frequencyAllowanceNote"));
  });

  it("offers email off, in its own words", () => {
    expect(html).toContain(t("ja", "template.common.emailLabel"));
    expect(tag(html, "emailNotificationsEnabled")).toContain('type="checkbox"');
    expect(tag(html, "emailNotificationsEnabled")).not.toContain("checked");
  });

  it("starts or drafts with two buttons, draft first in the document", () => {
    const draft = html.indexOf('value="draft"');
    const active = html.indexOf('value="active"');

    expect(html).toContain(t("ja", "template.common.start"));
    expect(html).toContain(t("ja", "template.common.saveDraft"));
    expect(draft).toBeGreaterThan(-1);
    expect(active).toBeGreaterThan(draft);
    expect(html).not.toContain('name="status" class');
    expect(html).not.toMatch(/<select[^>]*name="status"/);
  });
});

describe("a product restock", () => {
  const html = render("restock");

  it("shows its own fields, helper and limits", () => {
    expect(html).toContain(t("ja", "template.restock.title"));
    expect(html).toContain(t("ja", "template.restock.helper"));
    expect(html).toContain(t("ja", "template.restock.limitation"));
    expect(html).toContain('name="product"');
    expect(html).toContain('name="variant"');
    expect(tag(html, "includePreorder")).toContain('value="true"');
    expect(tag(html, "includePreorder")).not.toContain("checked");
    expect(html).toContain('name="templateId" value="product-restock"');
    expect(html).not.toContain('name="stayDate"');
  });

  it("offers the same three cadences and the allowance note", () => {
    expect(frequencyOptions(html)).toEqual(["every-6-hours", "every-3-hours", "daily"]);
    expect(html).toContain(t("ja", "worker.field.frequencyAllowanceNote"));
  });
});

describe("the trial note", () => {
  const note = "TRIAL-NOTE";

  it("sits beside a template's start button", () => {
    const html = render("hotel", "ja", { trialNote: note });

    expect(html.indexOf(note)).toBeGreaterThan(html.indexOf('name="emailNotificationsEnabled"'));
    expect(html.indexOf(note)).toBeLessThan(html.indexOf('value="active"'));
  });

  it("sits above the other forms and the choice", () => {
    expect(render(null, "ja", { trialNote: note })).toContain(note);
    const html = render("free", "ja", { trialNote: note });

    expect(html.indexOf(note)).toBeLessThan(html.indexOf("<form"));
  });
});

describe("other page changes", () => {
  const html = render("website");

  it("is the website form on its own", () => {
    expect(hidden(html, "kind")).toBe("website");
    expect(tag(html, "name")).not.toContain("value=");
    expect(html).toContain('name="websiteUrl"');
    expect(html).toContain('name="targetCondition"');
    expect(html).not.toContain(t("ja", "worker.create.draftHeading"));
    expect(html).not.toContain(t("ja", "worker.create.kindHeading"));
    expect(html).not.toContain('name="templateId"');
  });

  it("keeps every cadence the generic form offers", () => {
    expect(frequencyOptions(html)).toEqual([
      "manual",
      "daily",
      "weekly",
      "monthly",
      "every-3-hours",
      "every-6-hours",
    ]);
  });
});

describe("building your own", () => {
  const html = render("free");

  it("is the previous screen: the draft, the kinds and the examples", () => {
    expect(html).toContain(t("ja", "worker.create.draftHeading"));
    expect(html).toContain(t("ja", "worker.create.kindHeading"));
    expect(html).toContain(t("ja", "worker.create.templatesHeading"));
    expect(html).toContain('value="discovery"');
    expect(html).not.toContain('name="templateId"');
  });

  it("keeps discovery as the YouTube recommendation it is", () => {
    expect(html).toContain(t("ja", "worker.kind.discoveryOption"));
  });
});

/**
 * Quick Web Monitoring: a page and when to be told, at the top of the first
 * screen. Everything it fills in goes through the same action as every hire.
 */
describe("quick web monitoring", () => {
  /** The opening tag of the element with this id, wherever the id sits in it. */
  const el = (html: string, id: string) =>
    new RegExp(`<[a-z]+[^>]* id="${id}"[^>]*>`).exec(html)?.[0] ?? "";

  it.each(["ja", "en"])("leads the first screen, before every other way in, in %s", (language) => {
    const html = render(null, language);

    expect(html).toContain(t(language, "quick.heading"));
    expect(html).toContain(t(language, "quick.description"));
    expect(html.indexOf("data-quick-watch")).toBeLessThan(
      html.indexOf(t(language, "create.purpose.heading")),
    );
  });

  it("asks for two things, both required", () => {
    const html = render();

    expect(el(html, "quick-websiteUrl")).toContain("required");
    expect(el(html, "quick-websiteUrl")).toContain('type="url"');
    expect(el(html, "quick-targetCondition")).toContain("required");
    expect(el(html, "quick-targetCondition")).toContain('maxLength="1000"');
    expect(html).toContain("監視したいページのURL");
    expect(html).toContain("どんな変化を見つけたいですか？");
  });

  it("sends a website worker with the fixed instruction, and no name until one is given", () => {
    const ja = render();
    const en = render(null, "en");

    expect(hidden(ja, "kind")).toBe("website");
    expect(hidden(ja, "prompt")).toBe("監視条件に関係するページの変化を簡潔に報告してください。");
    expect(hidden(en, "prompt")).toBe("Briefly report page changes relevant to the monitoring condition.");
    expect(el(ja, "quick-name")).not.toContain("required");
    expect(el(ja, "quick-name")).toContain('value=""');
  });

  it("offers the examples as buttons that fill an empty box", () => {
    const html = render();

    for (const example of [
      "この商品のブラックが再入荷したら",
      "価格が5,000円以下になったら",
      "新しい募集情報が掲載されたら",
      "希望日にホテルの空室が出たら",
    ]) {
      expect(html).toContain(example);
    }
    expect(html).toContain("監視がうまくいくことを保証するものではありません");
  });

  it("checks every 6 hours by default, says so outside the advanced settings, and folds those away", () => {
    const html = render();
    const quick = html.slice(html.indexOf("data-quick-watch"), html.indexOf(t("ja", "create.purpose.heading")));
    const select = /<select[^>]*id="quick-frequency"[^>]*>([\s\S]*?)<\/select>/.exec(quick)?.[1] ?? "";

    expect([...select.matchAll(/value="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "every-6-hours",
      "every-3-hours",
      "daily",
    ]);
    expect(select).toMatch(/<option value="every-6-hours" selected="">/);
    expect(quick).toContain("確認頻度: 6時間ごと");
    expect(quick.indexOf("確認頻度: 6時間ごと")).toBeLessThan(quick.indexOf("<details"));
    expect(/<details[^>]*>/.exec(quick)?.[0]).not.toContain("open");
    expect(quick).not.toContain('value="manual"');
  });

  it("leaves email off, and says what that means", () => {
    const html = render();

    expect(el(html, "emailNotificationsEnabled")).not.toContain("checked");
    expect(html).toContain("メール通知をONにしない場合、メールは届きません。結果はKoqentraの画面で確認できます。");
  });

  it("says the first check only records the page, before the buttons", () => {
    const html = render();
    const note = html.indexOf("最初の確認でページの内容を基準として記録します。変化の検知は2回目の確認から始まり、AIが判定します。");

    expect(note).toBeGreaterThan(-1);
    expect(html).toContain("すでに条件を満たしている場合でも、初回の確認では通知されません。");
    expect(note).toBeLessThan(html.indexOf('value="active"'));
    for (const promise of ["今すぐ", "すぐ通知", "必ず通知", "現在の在庫状況をAIが判定"]) {
      expect(html).not.toContain(promise);
    }
  });

  it("starts or drafts with two buttons, draft first in the document", () => {
    const html = render();
    const quick = html.slice(html.indexOf("data-quick-watch"), html.indexOf(t("ja", "create.purpose.heading")));

    expect(quick.indexOf('value="draft"')).toBeLessThan(quick.indexOf('value="active"'));
    expect(quick).toContain("監視を開始");
    expect(quick).toContain("下書き保存");
  });

  it.each(["ja", "en"])("says a manual run is possible, what it spends, and that it may not be, in %s", (language) => {
    expect(render(null, language)).toContain(t(language, "quick.firstRunManual"));
    expect(t("ja", "quick.firstRunManual")).toContain("利用枠を1回使い");
    expect(t("ja", "quick.firstRunManual")).toContain("実行できない場合があります");
  });

  /**
   * Both sentences are in the page and the checkbox chooses between them, so
   * what is checked here is which one is hidden until it is ticked.
   */
  it.each([
    ["ja", "メール通知：オフ", "監視結果は画面で確認できます。", "メール通知：オン"],
    ["en", "Email notifications: Off", "You can see the results on screen.", "Email notifications: On"],
  ])("sums up the email setting by the buttons, off until ticked, in %s", (language, off, offNote, on) => {
    const html = render(null, language);
    const start = html.indexOf("data-quick-email-summary");
    const summary = html.slice(start, html.indexOf('value="draft"', start));
    const [offLine, onLine] = summary.split("<p ").slice(1);
    const ticked = "group-has-[#emailNotificationsEnabled:checked]/quick";

    expect(start).toBeGreaterThan(html.indexOf('id="emailNotificationsEnabled"'));
    expect(offLine).toContain(off);
    expect(offLine).toContain(offNote);
    expect(offLine).toContain(`class="${ticked}:hidden"`);
    expect(onLine).toContain(on);
    expect(onLine).toContain(`class="hidden ${ticked}:block"`);
    expect(html).toContain("group/quick");
  });

  it("puts the trial note before the start button, once", () => {
    const html = render(null, "ja", { trialNote: "TRIAL-NOTE" });

    expect(html.match(/TRIAL-NOTE/g)).toHaveLength(1);
    expect(html.indexOf("TRIAL-NOTE")).toBeLessThan(html.indexOf('value="active"'));
    expect(html.indexOf("TRIAL-NOTE")).toBeGreaterThan(html.indexOf("data-quick-first-run"));
  });

  it("is in English too", () => {
    const html = render(null, "en");

    expect(html).toContain("Quick Web Monitoring");
    expect(html).toContain("Start monitoring");
    expect(html).toContain("Checked: Every 6 hours");
    expect(html).toContain("Even if the condition is already met, the first check sends no notification.");
  });

  it("is not on any other screen", () => {
    for (const purpose of ["web", "hotel", "restock", "website", "ai", "free"] as const) {
      expect(render(purpose)).not.toContain("data-quick-watch");
    }
  });
});

const { quickWatchName } = await import("@/components/quick-watch-form");

describe("the name a quick watch gets", () => {

  it("is the page's host", () => {
    expect(quickWatchName("https://shop.example.com/items/42?x=1", "ja")).toBe("shop.example.com の監視");
    expect(quickWatchName("https://shop.example.com/items/42", "en")).toBe("Monitor shop.example.com");
  });

  it("never throws on an address that does not parse, and is empty for nothing", () => {
    expect(quickWatchName("not a url", "ja")).toBe("not a url の監視");
    expect(quickWatchName("   ", "ja")).toBe("");
  });

  it("stays within the name's limit", () => {
    const long = `https://${"a".repeat(60)}.${"b".repeat(60)}.example`;

    expect(quickWatchName(long, "ja").length).toBeLessThanOrEqual(100);
    expect(quickWatchName(long, "ja").endsWith(" の監視")).toBe(true);
  });
});
