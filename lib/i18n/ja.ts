import type { TranslationKey } from "@/lib/i18n/en";

/**
 * The Japanese copy.
 *
 * **`Record<TranslationKey, string>` is what keeps the two in step.** Leaving a
 * key out fails to compile, and inventing one that English does not have fails
 * too — so "the Japanese file is missing a line" cannot reach a screen, and
 * cannot reach a test either. It is caught where it is cheapest.
 *
 * **`Worker` stays `Worker`.** It is what the product calls the thing it makes,
 * on both sides of the switch;「作業員」would be a different noun about a
 * different subject. `Koqentra` is a name and is never translated either.
 *
 * **The language names are not both translated.** English readers choosing
 * between languages read "Japanese"; Japanese readers read「日本語」, because
 * that is what the language calls itself and what somebody looking for it will
 * scan for.
 */
export const ja: Record<TranslationKey, string> = {
  "nav.dashboard": "ダッシュボード",
  "nav.creator": "クリエイター",
  "nav.settings": "設定",
  /** /dashboard が何を持つ画面かを名前で示す。nav.dashboard は据え置き。 */
  "nav.workers": "ワーカー",
  "nav.plans": "プラン",
  "nav.signOut": "サインアウト",
  "nav.signedIn": "サインイン中",

  "dashboard.home.title": "ホーム",
  "dashboard.home.welcome": "おかえりなさい",
  "dashboard.home.subtitle":
    "Koqentra の作業をここから始めたり、状況を確認できます。",
  "dashboard.home.openCreator": "Creator を開く",
  "dashboard.home.createWorker": "Worker を作成",
  "dashboard.home.overview": "概要",
  "dashboard.home.activeWorkers": "同時に稼働できるWorker数",
  "dashboard.home.aiRuns": "AI処理",
  "dashboard.home.currentUsagePeriod": "現在の利用期間",
  "dashboard.home.currentPlan": "現在のプラン",
  "dashboard.home.noPlan": "プランなし",
  "dashboard.home.recentActivity": "最近の動き",
  "dashboard.home.noRuns": "まだ実行履歴はありません。",
  "dashboard.home.emailSelectionNeeded":
    "Liteではメール通知に使うWorkerを1つ選んでください。いまはどのWorkerも選ばれていないため、メールは送られていません。使いたいWorkerの編集画面でメール通知をオンにして保存すると選ばれます。",
  "dashboard.title": "私の AI チーム",
  "dashboard.description": "AI Worker を管理し、状況を確認します。",
  "dashboard.hireWorker": "Worker を作成",
  "dashboard.overview": "概要",
  "dashboard.workers": "Worker 一覧",
  "dashboard.empty": "Worker がまだありません。",
  "dashboard.hireFirstWorker": "最初の Worker を作成",
  "dashboard.activity": "実行履歴",
  "dashboard.activityEmpty":
    "実行履歴はまだありません。Worker の「実行」から動かせます。",

  "overview.total": "Worker 総数",
  "overview.active": "稼働中",
  "overview.paused": "一時停止",
  "overview.nextScheduledRun": "次回の予定実行",
  "overview.noneScheduled": "予定なし",
  "overview.overdue": "予定時刻を過ぎています",
  "overview.lastExecution": "最終実行",
  "overview.neverExecuted": "未実行",

  "worker.nextRun": "次回実行",
  "worker.manual": "手動",
  "worker.view": "詳細",
  "worker.run": "実行",
  "worker.running": "実行中…",

  "common.status.active": "稼働中",
  "common.status.paused": "一時停止",
  "common.status.draft": "下書き",

  "common.runStatus.running": "実行中",
  "common.runStatus.completed": "完了",
  "common.runStatus.failed": "失敗",

  "health.title": "状態",
  "health.success": "成功",
  "health.failed": "失敗",
  "health.running": "実行中",
  "health.neverRun": "未実行",
  "health.stuck": "想定より長く実行が続いています",
  // Japanese does not inflect for number, so both forms are the same sentence.
  // They stay two keys because English needs two, and the shape of a dictionary
  // is decided by the language that needs the most from it.
  "health.runs.one": "実行 {count} 回",
  "health.runs.other": "実行 {count} 回",
  "health.failures.one": "失敗 {count} 回",
  "health.failures.other": "失敗 {count} 回",

  "schedule.manual": "手動実行",
  "schedule.daily": "毎日",
  "schedule.weekly": "毎週",
  "schedule.monthly": "毎月",
  "schedule.everyWeekday": "毎週{day}",
  // The plain number, not the ordinal: 「毎月3日」rather than「毎月3rd」.
  "schedule.onDay": "毎月{day}日",
  "schedule.atTime": "{cadence} {time}",
  "schedule.every3Hours": "3時間ごと",
  "schedule.every6Hours": "6時間ごと",
  "schedule.intervalFrom": "{cadence}({time} 起点)",

  "common.weekday.sunday": "日曜日",
  "common.weekday.monday": "月曜日",
  "common.weekday.tuesday": "火曜日",
  "common.weekday.wednesday": "水曜日",
  "common.weekday.thursday": "木曜日",
  "common.weekday.friday": "金曜日",
  "common.weekday.saturday": "土曜日",

  "common.save": "保存",
  "common.saving": "保存中\u2026",
  "common.cancel": "キャンセル",
  "common.edit": "編集",
  "common.statusLabel": "ステータス",

  "worker.kind.prompt": "プロンプト",
  "worker.kind.website": "Web ページ監視",
  /** 内部名は discovery。利用者が受け取るのは「おすすめ」なので、そう呼ぶ。 */
  "worker.kind.discovery": "YouTubeおすすめ探し",
  "worker.kind.promptOption": "AI に依頼する",
  "worker.kind.promptOptionDescription":
    "スケジュールに沿って、あなたの指示を AI に送ります。",
  "worker.kind.websiteOption": "Web ページを監視する",
  "worker.kind.websiteOptionDescription":
    "ページを確認し、変更があったときだけ AI を使います。",
  /** 提供元(YouTube)ではなく、利用者がやりたいことで名前を付ける。 */
  "worker.kind.discoveryOption": "YouTubeでおすすめ動画を探す",
  "worker.kind.discoveryOptionDescription":
    "テーマに合うYouTube動画を探し、理由を添えておすすめします。",

  "worker.frequency.daily": "毎日",
  "worker.frequency.weekly": "毎週",
  "worker.frequency.monthly": "毎月",
  "worker.frequency.every3Hours": "3時間ごと",
  "worker.frequency.every6Hours": "6時間ごと",

  "worker.status.draftDescription":
    "下書きの Worker は自動実行されません。自動で動かすには、ステータスを「稼働中」にしてください。",
  "worker.status.activeDescription": "スケジュールに沿って自動的に実行されます。",
  "worker.status.pausedDescription":
    "予定された実行を停止しています。手動実行はできます。",

  "worker.prompt": "AI に頼むこと",
  "worker.changeInstructions": "変更時の指示",

  "worker.field.name": "名前",
  "worker.field.namePlaceholder": "毎日のサイト更新チェック",
  "worker.field.description": "説明",
  "worker.field.descriptionPlaceholder": "この Worker の役割は?",
  "worker.field.websiteUrl": "Web ページのアドレス",
  "worker.field.discoveryQuery": "探したい内容",
  "worker.field.discoveryQueryPlaceholder": "ハリネズミ",
  "worker.field.discoveryMaxResults": "おすすめする最大件数",
  /** 英語版が Koqentra を主語にしているので、日本語も主語を落とさない。 */
  "worker.field.discoveryMaxResultsHelp":
    "条件に合うものが少ない場合は、Koqentra がおすすめする数が指定した件数より少なくなることがあります。",
  "worker.field.discoveryDedupNote": "前におすすめしたものは除きます。",
  "worker.field.discoveryDiversityNote": "同じ投稿者からは1件まで選びます。",
  "worker.field.discoveryInstruction": "AI への選び方の指示",
  "worker.field.discoveryInstructionHelp":
    "AI が見るのはタイトル・投稿者・公開日だけです。動画そのものは見ていません。",
  "worker.field.promptPlaceholder":
    "この Worker にしてほしいことを書いてください。",
  /**
   * Prompt Worker の欄にだけ添える。テンプレートを使った人と、白紙から
   * 書く人の両方が同じ欄を見るので、両方に一言ずつ。
   *
   * Website Worker には出さない。あちらの欄は完成した指示が入っていて、
   * 書き足す場所ではない。
   */
  "worker.field.promptHelp":
    "テンプレートを使った場合は、この欄の最後にご自身の内容を書いてください。自分で作る場合は、AI にしてほしいことをそのまま書けます。",
  "worker.field.changePrompt": "ページが変わったとき",
  "worker.field.changePromptPlaceholder":
    "このページが変わったら、AI に何をさせますか?",
  "worker.field.frequency": "実行頻度",
  "worker.field.weekday": "曜日",
  "worker.field.sameWeekday": "保存した曜日と同じ",
  "worker.field.monthDay": "日付",
  "worker.field.sameMonthDay": "保存した日と同じ",
  /** 「3rd」は英語の規則なので、日本語は素の数字を受け取る。 */
  "worker.field.monthDayOption": "{day}日",
  "worker.field.monthDayNote": "月末を超える日は、その月の最終日に実行されます。",
  "worker.field.emailNotifications": "メール通知",
  "worker.field.emailNotificationsWebsite":
    "このページの変更を検出したときにメールで通知します。",
  "worker.field.emailNotificationsPrompt":
    "この Worker の実行が完了したときにメールで通知します。",
  "worker.field.emailNotificationsFailure": "実行に失敗した場合も通知します。",
  "worker.field.targetCondition": "通知したい変化",
  "worker.field.targetConditionPlaceholder":
    "例: 5月2日に宿泊できる部屋が予約可能になったとき",
  "worker.field.targetConditionNote":
    "この条件に当てはまる変化だけメール通知します。空欄の場合は、ページに変化があれば従来どおり通知します。",
  "worker.field.emailOneWorker":
    "このプランでは、メール通知は1つのWorkerで利用できます。",
  "worker.field.emailSwitchConfirm":
    "メール通知をこのWorkerに切り替える（現在の通知対象のメール通知はオフになります）",
  "worker.validation.emailSwitchRequired":
    "メール通知は1つのWorkerで利用できます。現在は「{name}」が通知対象です。このWorkerに切り替える場合は、下の確認にチェックを入れて保存してください。",
  "worker.field.runAt": "実行時刻",
  "worker.field.timezoneNote":
    "時刻はアカウントのタイムゾーン({timezone})で扱われます。空欄にすると、保存したときの時刻に実行されます。",
  /** 「未設定です」とは言わない — DB は既定の UTC と明示的な UTC を区別できない。 */
  "worker.field.timezoneSettingsLink": "設定から変更できます",
  "worker.field.intervalRunAt": "基準時刻",
  "worker.field.frequencyAllowanceNote":
    "確認頻度を高くすると、ページに変更が多い場合はAI利用枠を早く消費することがあります。変更がない確認ではAI利用枠は消費しません。",
  "worker.field.intervalNote":
    "この時刻を起点に一定の間隔で確認します(例: 9:00 起点の3時間ごとなら 9:00・12:00・15:00…)。確認時刻は数分ずれることがあります。",
  "worker.field.intervalTimezoneNote": "時刻はアカウントのタイムゾーン({timezone})で扱われます。",

  "worker.create.description":
    "Worker は一度定義すれば、あとは Koqentra がスケジュールどおりに実行します。",
  "worker.create.metadataDescription":
    "新しい AI Worker をチームに追加します。",
  "worker.create.draftHeading": "Koqentra に何を任せますか?",
  "worker.create.draftPlaceholder":
    "このページを毎日チェックして、重要な変更があれば要約して。",
  "worker.create.createDraft": "下書きを作成",
  "worker.create.drafting": "作成中\u2026",
  "worker.create.draftWatches": "{url} を監視します",
  "worker.create.draftSendsPrompt": "指示を AI に送信します",
  "worker.create.draftManual": "依頼したときに実行",
  /** 中黒は日本語の並記記号。値そのものは英語版と同じものが入る。 */
  "worker.create.draftSummary": "{what}\u30fb{cadence}",
  "worker.create.applyToForm": "フォームに反映",
  "worker.create.kindHeading": "この Worker は何をしますか?",
  /**
   * 初回チェックは成功していて、しかも「何も起きていない」ように見える。
   * baseline / snapshot / hash などの内部用語は使わず、
   * 「最初は記録するだけ」「そのときは通知しない」「次回から比べる」の3点だけを言う。
   */
  "worker.create.websiteFirstRunNote":
    "通知条件を設定しない場合、最初のチェックでは、いまのページの状態を記録するだけで通知は送りません。比べる相手がまだないためです。次回以降は記録した状態と比べて、変わったところがあればお知らせします。",

  "worker.create.discoveryHumanNote":
    "Koqentra が候補を探しておすすめします。視聴・フォロー・コメントなどの操作は自分で行います。",

  "worker.create.templatesHeading": "テンプレートを選ぶ",
  "worker.create.templatesHelp":
    "テンプレートを選ぶと、下のフォームに例が入ります。空いているところに、ご自身の内容を加えてください。",

  "template.group.website": "Web を見ておいてもらう",
  "template.group.prompt": "AI に定期的に仕事をしてもらう",
  "template.group.discovery": "YouTubeから探してきてもらう",
  "template.recommendationFinder.name": "おすすめを毎日さがす",
  "template.recommendationFinder.description":
    "テーマに沿って毎日新しいYouTube動画を探し、いくつかおすすめします。",
  "template.recommendationFinder.prompt":
    "最近のものを優先して、興味を持ちやすいものを選んでください。",

  /**
   * テンプレートは名前・説明・指示の3つとも訳す。**適用した後に人が書いたものは
   * 訳さない** — 訳す対象は「AutoOps が例として差し出す文言」であって、
   * 利用者の素材ではない。
   *
   * `{{today}}` / `{{now}}` は**そのまま残す**。`t()` は values を渡したときしか
   * 置換せず、これらは values なしで呼ばれる。解決するのは `lib/prompt.ts`。
   *
   * Website の説明は「指定した1ページを見に行く」以上のことを示唆しないこと。
   * 検索・収集・巡回はどれも実装に無い。
   */
  "template.municipalNotices.name": "自治体のお知らせをチェック",
  "template.municipalNotices.description":
    "自治体のページを定期的に確認します。募集・イベント・手続きなどに変更があれば、AI が変更点を分かりやすくまとめます。",
  "template.municipalNotices.prompt": `このページで変わったところを、簡潔に分かりやすくまとめてください。

特に次の点に注目します。
- 募集の開始・終了
- 開催日時と場所
- 対象者
- 申込期限と手続き
- 追加・差し替え・削除された資料

変わっていない項目には触れないでください。ページに書かれていないことを補わないでください。`,

  "template.productPage.name": "商品価格・内容をチェック",
  "template.productPage.description":
    "商品ページを定期的に確認します。価格や商品内容が変わったら、AI が何が変わったかを分かりやすくまとめます。",
  "template.productPage.prompt": `この商品ページで変わったところを、簡潔に分かりやすくまとめてください。

特に次の点に注目します。
- 価格と、その変動幅
- 在庫や取り扱いの表示
- 仕様・内容・同梱物
- キャンペーンや割引と、その終了日
- 送料・保証などの販売条件

変わっていない項目には触れないでください。ページに書かれていないことを補わないでください。`,

  "template.careersPage.name": "会社の採用情報をチェック",
  "template.careersPage.description":
    "採用ページを定期的に確認します。新しい求人や募集内容に変更があれば、AI が職種・勤務地・条件などをまとめます。",
  "template.careersPage.prompt": `この採用ページで変わったところを、簡潔に分かりやすくまとめてください。

特に次の点に注目します。
- 追加された求人と、取り下げられた求人
- 職種と配属先
- 勤務地と、リモート可否
- 雇用形態・給与・応募条件
- 募集期間と応募締切

変わっていない項目には触れないでください。ページに書かれていないことを補わないでください。`,

  "template.newsPage.name": "ニュースページの更新をチェック",
  "template.newsPage.description":
    "指定したニュースページを定期的に確認します。新しい内容が追加されたら、AI が変更内容を簡潔にまとめます。",
  "template.newsPage.prompt": `このページで変わったところを、簡潔に分かりやすくまとめてください。

特に次の点に注目します。
- 追加された項目と、その内容
- 削除された項目
- 残っているが、文面や日付が変わった項目

新しく追加されたものから先に挙げてください。変わっていない項目には触れず、ページに書かれていないことを補わないでください。`,

  "template.grantInfo.name": "補助金・助成金情報をチェック",
  "template.grantInfo.description":
    "補助金などのページを定期的に確認します。募集開始や内容変更があれば、AI が対象・期限・変更点などをまとめます。",
  "template.grantInfo.prompt": `このページで変わったところを、簡潔に分かりやすくまとめてください。

特に次の点に注目します。
- 募集の開始・終了
- 対象者
- 対象経費
- 補助額や補助率
- 申請期限と必要書類

変わっていない項目には触れないでください。ページに書かれていないことを補わないでください。`,

  "template.dailyWorkPlan.name": "毎日の仕事を整理",
  "template.dailyWorkPlan.description":
    "今日の予定や依頼、気になっていることを書くだけで、AI が今日やることを整理します。",
  "template.dailyWorkPlan.prompt": `今日は {{today}} です。
下に書いた内容をもとに、今日やることを大事な順に並べてください。
それぞれ、なぜその順番なのかを1行で書いてください。
最後に、自分だけでは決められないことをまとめてください。
書いていないことは決めつけないでください。

今日の予定・依頼・気になっていること:
`,

  "template.ideaGenerator.name": "定期的にアイデアを考える",
  "template.ideaGenerator.description":
    "アイデアが欲しいテーマを1つ書くと、AI が違う方向から5つの案を考えます。",
  "template.ideaGenerator.prompt": `下のテーマについて、新しいアイデアを5つ考えてください。
それぞれに「どんなアイデアか」と「最初にやること」を1行ずつ書いてください。
5つはできるだけ違う内容にしてください。
書いていないことは決めつけないでください。

アイデアがほしいテーマ:
`,

  "template.recurringReport.name": "定期レポートを作成",
  "template.recurringReport.description":
    "レポートに使いたい内容を書くだけで、AI が毎回同じ形式に整理します。",
  "template.recurringReport.prompt": `作成日時: {{now}}
下に書いた内容をもとに、次の4つに分けてレポートを作ってください。

1. まとめ（3行）
2. 分かったこと
3. 気になること
4. 次にやること

書いていないことは決めつけないでください。

レポートに使う内容:
`,

  "worker.draft.notConfigured":
    "Koqentra に AI が設定されていないため、下書きを作成できません。",
  "worker.draft.empty": "Koqentra に任せたい内容を入力してください。",
  "worker.draft.tooLong": "内容は {limit} 文字以内にしてください。",
  "worker.draft.timeout":
    "下書きの作成に時間がかかりすぎました。もう一度お試しください。",
  "worker.draft.unavailable":
    "AI サービスに接続できませんでした。もう一度お試しください。",
  "worker.draft.unreadable":
    "Koqentra が回答を読み取れませんでした。内容を書き直してお試しください。",
  "worker.draft.limitReached":
    "AI 下書きの利用上限に達しました。しばらくしてからもう一度お試しください。",
  "worker.draft.failed":
    "現在、AI 下書きを作成できません。しばらくしてからもう一度お試しください。",

  // Creator 側では「下書き」を使わない。Worker の設定案を指す語として既に
  // 使われており、投稿本文を同じ語で呼ぶと、どちらの話か読み手に分からなく
  // なる。こちらが作るのは「投稿文」。
  "creator.analysis.notConfigured":
    "Koqentra に AI が設定されていないため、文章を読み取れません。",
  "creator.analysis.empty": "読み取りたい文章を貼り付けてください。",
  "creator.analysis.tooLong": "文章が長すぎるため、一度に読み取れません。",
  "creator.analysis.limitReached":
    "1 時間あたりの上限に達しました。しばらくしてからもう一度お試しください。",
  "creator.analysis.timeout":
    "読み取りに時間がかかりすぎました。もう一度お試しください。",
  "creator.analysis.unavailable":
    "AI サービスに接続できませんでした。もう一度お試しください。",
  "creator.analysis.unreadable":
    "AI の回答を読み取れませんでした。もう一度お試しください。",
  "creator.analysis.failed":
    "現在この処理を実行できません。しばらくしてからもう一度お試しください。",
  "creator.analysis.done": "文章を読み取りました。",

  /**
   * URLを読み取れなかった理由。利用者が次に取れる行動ごとに6種類。
   * ホスト名・ステータス・charset等はログに留め、画面には出さない。
   */
  "creator.analysis.urlInvalid":
    "アドレスを確認してください。Koqentra が読み取れるのは、通常のポートで公開されている http / https のページです。",
  "creator.analysis.urlBlocked": "このアドレスは取得できません。",
  "creator.analysis.urlUnavailable":
    "ページを取得できませんでした。しばらくしてからもう一度お試しください。",
  "creator.analysis.urlUnreadable":
    "このページを HTML として読み取れませんでした。PDF や、本文をブラウザ側で組み立てるページには対応していません。文章を貼り付けてください。",
  "creator.analysis.urlTooLarge":
    "このページは一度に読み取るには大きすぎます。必要な部分を文章として貼り付けてください。",
  "creator.analysis.urlEmpty":
    "このページから分析できる本文を読み取れませんでした。文章を貼り付けてください。",

  "creator.feedback.saved": "ご回答を記録しました。",
  "creator.feedback.alreadyRecorded": "この提案にはすでに回答済みです。",
  "creator.feedback.invalid": "この提案に対しては、その回答を記録できません。",
  "creator.feedback.failed":
    "現在は保存できませんでした。もう一度お試しください。",

  // Creator 画面。「下書き」と「実行」はここでは使わない — 前者は Worker の
  // 設定案、後者は Worker の1回の実行を既に指しており、同じ語を二重に使うと
  // どちらの話か読み手に分からなくなる。ここで作るのは「投稿文」、行うのは
  // 「分析」。
  "creator.inbox.title": "レビュー待ち",
  "creator.inbox.metadataDescription":
    "Koqentra の提案のうち、あなたの回答を待っているものを表示します。",
  "creator.inbox.description":
    "Koqentra からの提案です。このまま使うか、書き直すか、見送るかを選んでください。",
  "creator.inbox.analyzeCta": "コンテンツを分析",
  "creator.inbox.emptyTitle": "レビュー待ちはありません",
  "creator.inbox.emptyBody":
    "コンテンツを分析すると、X・Reddit・長文向けの提案がここに届きます。",
  "creator.inbox.untitled": "タイトルなし",
  "creator.inbox.pending": "{count} 件待ち",

  /**
   * 同じタイトルの分析を見分けるための絶対時刻。
   * 「3分前」のような相対表現は、識別の役に立たないため使わない。
   */
  "creator.inbox.analyzedAt": "分析: {at}",
  "creator.inbox.historyCta": "履歴",

  /**
   * 分析の材料をどこから取得したか。URL 指定のときだけ表示する。
   * 表示するのは redirect 後に実際に読み取ったアドレス。
   */
  "creator.source.page": "元ページ",

  /** 回答済みの判断を見るだけの画面。書き換えの導線は置かない。 */
  "creator.history.title": "回答履歴",
  "creator.history.olderAnswers": "過去の回答を見る",
  "creator.history.backToLatest": "最新の回答に戻る",
  "creator.history.metadataDescription": "すでに回答した判断を表示します。",
  "creator.history.description":
    "すでに回答した Koqentra の判断を、新しい分析から順に確認できます。",
  "creator.history.pendingNote":
    "未回答が残っている分析は、レビュー待ちにも表示されます。",
  "creator.history.answeredCount": "回答済み {count} 件",
  "creator.history.answeredAt": "回答: {at}",
  "creator.history.yourPostText": "あなたの投稿文",
  "creator.history.emptyTitle": "まだ回答履歴はありません",
  "creator.history.emptyBody":
    "レビュー待ちで回答すると、ここで確認できます。",

  "creator.channel.x": "X",
  "creator.channel.reddit": "Reddit",
  "creator.channel.longform": "長文",

  "creator.verdict.recommend": "おすすめ",
  "creator.verdict.skip": "見送り",

  "creator.postText": "投稿文",

  /**
   * 「コピーして採用」は、clipboard へのコピーと採用の記録を1操作にしたもの。
   * Koqentra は投稿を行わないので、「投稿しました」とは書かない。
   */
  "creator.feedback.copyAndUse": "コピーして採用",
  "creator.feedback.copyFailed":
    "投稿文をコピーできませんでした。もう一度お試しください。",
  "creator.feedback.useAsIs": "このまま採用",
  "creator.feedback.editAndUse": "編集して採用",
  "creator.feedback.reject": "却下",
  "creator.feedback.agreeWithSkip": "見送りに同意",
  "creator.feedback.wouldPost": "投稿したい",
  "creator.feedback.save": "保存",
  "creator.feedback.cancel": "キャンセル",
  "creator.feedback.editLabel": "あなたの文章",
  "creator.feedback.sending": "保存中…",

  "creator.new.title": "コンテンツを分析",
  "creator.new.metadataDescription":
    "文章を Koqentra に読ませ、どこに向いているか判断してもらいます。",
  "creator.new.description":
    "Koqentra が貼り付けた文章を読み、X・Reddit・長文それぞれについて投稿する価値があるかを判断し、ある場合は投稿文を作ります。見送りという答えも正常な結果です。",
  "creator.new.titleLabel": "タイトル",
  "creator.new.titleOptional": "任意",
  "creator.new.bodyLabel": "本文",
  "creator.new.bodyPlaceholder": "読み取ってほしい文章を貼り付けてください。",
  "creator.new.submit": "分析する",
  "creator.new.submitting": "分析中…",
  "creator.new.learningNote":
    "過去の採用・編集・却下は、次回以降の分析の参考として使われます。",
  "creator.new.privacyNote":
    "入力した内容は、分析のため Anthropic に送信されます。",
  "creator.new.privacyLink": "プライバシー",

  /**
   * まだ何も設定していない人にだけ表示する案内。
   *
   * 3項目すべてが空のときだけ出す。1項目でも書いた人は伝えたいことを
   * 伝え終わっている可能性があり、それを「未完了」とは呼ばない。
   *
   * Koqentra は利用者について何も推論しないので、「学習」「記憶」「好み」
   * とは書かない。設定しなくても分析できることを併記して、
   * 案内が関門に見えないようにする。
   */
  "creator.new.preferencesPrompt":
    "届けたい相手、発信の目的、文体を設定しておくと、Koqentra はその前提で投稿先と投稿文を判断します。",
  "creator.new.preferencesAction": "クリエイター設定を開く",
  "creator.new.preferencesOptional": "設定しなくても分析できます。",

  /**
   * 貼り付けと URL 指定の切り替え。
   * 「どんな URL でも読める」と誤解させないため、対応していないものを明記する。
   * privacy note は貼り付け時と別文 — URL では Koqentra のサーバーが
   * 第三者のサイトへリクエストするという、貼り付けには無い事実が増えるため。
   */
  "creator.new.sourceText": "文章",
  "creator.new.sourceUrl": "URLを指定",
  "creator.new.sourceLabel": "何を読み取りますか",
  "creator.new.urlLabel": "ページのアドレス",
  "creator.new.urlPlaceholder": "https://example.com/blog/post",
  "creator.new.urlHelp":
    "Koqentra が読み取れるのは、公開されている HTML ページだけです。ログインが必要なページや PDF には対応していません。",
  "creator.new.urlPrivacyNote":
    "指定したページは Koqentra のサーバーから取得され、アドレスと読み取った本文が分析のため Anthropic に送信されます。",

  // 次の分析に渡るものを、渡る前に見せる。ここに出るのは本人が設定した内容と
  // 本人が実際に選んだ結果だけで、「AI が学習したあなたの好み」ではない —
  // Koqentra はそういう要約をまだ作っていないので、作ったように書かない。
  "creator.learning.title": "今回の分析で参考にする内容",
  "creator.learning.description":
    "あなたが設定した発信の前提と、最近の回答を参考にします。",
  "creator.learning.profileHeading": "発信の前提",

  /**
   * 個別表示されなくなった過去の回答から AI が導いた要約。
   * 事実としてではなく推論として述べる。件数は「反映済みの件数」であって
   * 「古い回答の総数」ではない — 追いつきは分割して進むため、途中では両者が異なる。
   */
  "creator.learning.memoryHeading": "過去の回答からの要約",
  "creator.learning.memoryNote":
    "下に個別表示されない過去の回答を AI が要約したものです。正確でない場合があります。明示した設定と新しい回答が優先されます。",
  "creator.learning.memoryCount": "過去の回答 {count} 件を反映",
  "creator.learning.audience": "届けたい相手",
  "creator.learning.goals": "発信の目的",
  "creator.learning.voice": "文体・書き方",
  "creator.learning.notSet": "未設定",
  "creator.learning.answersHeading": "最近の回答",
  "creator.learning.answerCount": "{count} 件 / 最大 {limit} 件",
  "creator.learning.noAnswers": "まだ回答履歴はありません。",
  "creator.learning.youLabel": "あなた",
  "creator.learning.untitled": "タイトルなし",
  "creator.learning.detailNote":
    "分析時には、過去の判断理由・提案された投稿文・あなたが編集した文章・元のコンテンツの短い抜粋も参考にすることがあります。",

  // 保存値（approve / edit / reject）をそのまま出さない。同じ approve でも
  // 「おすすめに従って投稿する」と「見送りに同意する」では意味が違い、
  // 内部語を読み手に翻訳させることになる。skip + edit は repository が
  // 弾くので存在しない。
  "creator.learning.action.usedAsIs": "このまま採用",
  "creator.learning.action.editedAndUsed": "編集して採用",
  "creator.learning.action.rejected": "却下",
  "creator.learning.action.agreedWithSkip": "見送りに同意",
  "creator.learning.action.wouldPost": "投稿したい",

  "worker.detail.noDescription": "説明はありません。",
  "worker.detail.workerType": "Worker の種類",
  "worker.detail.metadataDescription":
    "Worker とそのスケジュールの詳細です。",
  "worker.detail.unrecognised": "不明",
  "worker.detail.lastRun": "前回の実行",
  "worker.detail.createdAt": "作成日時",
  "worker.detail.updatedAt": "更新日時",
  "worker.detail.watchedPage": "監視中のページ",
  "worker.detail.discoverySource": "探す場所",
  "worker.detail.discoveryQuery": "探したい内容",
  "worker.detail.discoveryMaxResults": "おすすめする最大件数",
  "worker.detail.runHistory": "実行履歴",
  "worker.detail.olderRuns": "過去の実行を見る",
  "worker.detail.backToLatestRuns": "最新の実行に戻る",
  "worker.detail.runHistoryEmpty": "この Worker はまだ実行されていません。",
  "worker.detail.dangerZone": "危険な操作",
  "worker.detail.deleteWarning":
    "この Worker を削除すると、実行履歴も削除されます。元に戻せません。",

  "worker.delete.button": "削除",
  "worker.delete.deleting": "削除中\u2026",
  "worker.delete.confirmTitle": "「{name}」を削除しますか?",
  "worker.delete.confirmBody": "実行履歴も削除されます。元に戻せません。",

  "worker.edit.title": "Worker を編集",
  "worker.edit.metadataDescription": "AI Worker を更新します。",
  "worker.edit.description": "変更は次回の実行から反映されます。",
  /**
   * 英語版と同じ3点を保つこと。弱めると、目に見えない仕組みについて
   * 事実と違うことを言うことになる。
   *
   * - 「次にチェックが成功した時点で」— 「次回のチェック」ではない。
   *   取得に失敗したチェックは基準を作らない。
   * - 「変更が検出された」として扱わない — 「変更なし」ではない。
   * - 過去の実行履歴は残る — 捨てられるのは比較の基準だけ。
   */
  "worker.edit.emailNotChosen":
    "このWorkerはメール通知に使うWorkerとして選ばれていないため、メールは送られていません。メール通知をオンにして保存すると、このWorkerでメール通知を受け取れます。",
  "worker.edit.baselineReset":
    "アドレスを変更すると、比較の基準はリセットされます。次にチェックが成功した" +
    "時点で、Koqentra は新しいページを「変更が検出された」として扱わず、新しい" +
    "基準を作り直します。過去の実行履歴はそのまま残ります。",

  "run.detail.title": "実行の詳細",
  "run.detail.metadataDescription": "1 回の Worker 実行の詳細です。",
  "run.detail.back": "ワーカーへ戻る",
  /** 製品固有の語なので、日本語でもそのまま。 */
  "run.detail.worker": "Worker",
  "run.detail.executionTime": "実行時間",
  "run.detail.startedAt": "開始日時",
  "run.detail.finishedAt": "終了日時",
  "run.detail.renderedPrompt": "展開後のプロンプト",
  "run.detail.output": "出力",
  "run.detail.error": "エラー",

  "worker.validation.nameRequired": "名前は必須です。",
  "worker.validation.promptRequiredForScheduled":
    "稼働中で定期実行する Worker にはプロンプトが必要です。",
  "worker.validation.tooLong": "{label}は{limit}文字以内で入力してください。",
  "worker.validation.websiteUrlRequired":
    "Web ページのアドレスは必須です。",
  "worker.validation.discoverySourceRequired": "どこから探すかを選んでください。",
  "worker.validation.discoverySourceUnknown":
    "Koqentra はその提供元を検索できません。",
  "worker.validation.discoveryQueryRequired": "何を探すかを入力してください。",
  "worker.validation.discoveryMaxResultsRange":
    "おすすめする件数を 1〜{limit} の範囲で選んでください。",
  "worker.validation.discoveryUnavailable":
    "この環境ではその提供元を検索できません。",
  "worker.validation.changePromptRequired":
    "ページが変わったときに何をするかを入力してください。",
  /** 例に出すアドレスは URL なので、日本語版でもそのまま。 */
  "worker.validation.websiteUrlInvalid":
    "https://example.com/news のような完全なアドレスを入力してください。",
  "worker.validation.summary": "{count} 件の入力を確認してください。",
  "worker.validation.frequencyInvalid": "実行頻度を一覧から選んでください。",
  "worker.validation.runAtRequiredForInterval":
    "3時間ごと・6時間ごとの場合は基準時刻を指定してください。",

  "worker.validation.totalLimitReached":
    "Worker の数が上限（{limit}）に達しています。追加するには既存の Worker を削除してください。",
  "worker.validation.activeLimitReached":
    "同時に Active にできる Worker は {limit} 個までです。別の Worker を Active にするには、どれかを一時停止してください。",

  "worker.action.kindRequired":
    "この Worker がプロンプトを実行するのか、ページを監視するのかを選んでください。",
  "worker.action.notFound": "Worker が見つかりません。",
  "worker.action.createFailed": "Worker を作成できませんでした。",
  "worker.action.created": "Worker「{name}」を作成しました。",
  "worker.action.noWatchedPage":
    "この Worker には監視するページがないため、保存できません。",
  "worker.action.noSearchConfigured":
    "この Worker には検索条件がないため、保存できません。",
  "worker.action.saveFailed": "Worker を保存できませんでした。",
  "worker.action.saved": "Worker「{name}」を保存しました。",
  "worker.action.deleteFailed": "Worker を削除できませんでした。",
  "worker.action.deleted": "Worker を削除しました。",

  "run.system.websiteBaseline": "サイトの初回状態を記録しました。",
  "run.system.websiteUnchanged": "サイトの内容に変更はありませんでした。",
  "run.system.websiteNotTarget":
    "ページは変化しましたが、待っている条件には該当しませんでした。",
  "run.system.discoveryNoSelection":
    "今回の条件では、おすすめは見つかりませんでした。",
  "run.error.websiteForbidden":
    "このサイトからアクセスを拒否されました（403）。\nサイトによっては自動アクセスを制限している場合があります。\n監視したい情報が掲載されている別の公開ページをお試しください。",

  /**
   * 括弧は日本語の引用記号。`{name}` は利用者が入力した名前がそのまま入り、
   * 本文に載る AI の要約や出力も翻訳しない。訳すのは AutoOps 自身の文言だけ。
   */
  "notify.email.changedSubject": "[Koqentra]「{name}」で変更を検出しました",
  "notify.email.completedSubject": "[Koqentra]「{name}」が完了しました",
  "notify.email.failedSubject": "[Koqentra]「{name}」の実行に失敗しました",
  "notify.email.worker": "Worker: {name}",
  "notify.email.detectedAt": "検出日時: {time}",
  "notify.email.executedAt": "実行日時: {time}",
  "notify.email.failedBody":
    "実行に失敗しました。詳しい内容は Koqentra で確認してください。",
  "notify.email.truncated": "続きは Koqentra で確認できます。",
  "notify.email.viewRun": "この実行の詳細は Koqentra で確認できます:",

  "run.action.noWorkerSelected": "Worker が選択されていません。",
  "run.action.alreadyRunning": "「{name}」は実行中です。",
  "run.action.entitlementBlocked":
    "現在の利用状態では実行できません。Plansでプランの状態を確認してください。",
  "run.action.manualRunLimitReached":
    "この期間の手動実行の上限に達しました。Plansで利用枠を確認してください。",
  "run.action.discoveryLimitReached":
    "この期間のYouTubeおすすめ探しの上限に達しました。Plansで利用枠を確認してください。",
  "ai.allowance.exhausted":
    "AI 処理の利用上限に達しました。Plansで利用枠を確認してください。",
  "ai.allowance.unavailable":
    "現在の利用状態では AI 処理を利用できません。Plansでプランの状態を確認してください。",
  "run.action.userBusy":
    "別の実行がまだ進行中です。完了してからもう一度お試しください。",
  "run.action.rateLimited":
    "手動実行の利用上限に達しました。しばらくしてからもう一度お試しください。",
  "run.action.discoveryRateLimited":
    "YouTubeおすすめ探しの利用上限に達しました。しばらくしてからもう一度お試しください。",
  "run.action.couldNotStart":
    "「{name}」を開始できませんでした。しばらくしてからもう一度お試しください。",
  "run.action.outcomeNotRecorded":
    "「{name}」は開始しましたが、結果を記録できませんでした。",
  "run.action.failed": "「{name}」の実行に失敗しました。",
  "run.action.succeeded": "「{name}」を実行しました。",

  "settings.title": "設定",
  "settings.metadataDescription": "アカウント設定です。",
  "settings.description":
    "Koqentra がこのアカウントの時刻をどう読み、いつ実行するか。",
  "settings.timezone.title": "タイムゾーン",
  /**
   * 英語版と同じ2点だけを言うこと。
   *
   * - 表示と「09:00 に実行」がこのタイムゾーンで読まれる
   * - すでに予定されている次回実行は変わらない
   *
   * その次の実行がどうなるかは、Run at の有無で挙動が分かれるため
   * 英語版と同じく**書かない**。
   */
  "settings.timezone.note":
    "タイムスタンプはこのタイムゾーンで表示され、09:00 に実行する Worker は" +
    "ここでの 09:00 に実行されます。タイムゾーンを変更しても、すでに予定されて" +
    "いる次回実行は変わりません。",
  "settings.timezone.invalid": "一覧からタイムゾーンを選んでください。",
  "settings.timezone.failed": "タイムゾーンを保存できませんでした。",
  "settings.timezone.saved": "タイムゾーンを保存しました。",

  "settings.language.title": "言語",
  "settings.language.description":
    "Koqentra の画面に使う言語です。Worker と、その出力には影響しません。",
  "settings.language.label": "言語",
  "settings.language.english": "English",
  "settings.language.japanese": "日本語",
  "settings.language.saved": "言語を保存しました。",
  "settings.language.invalid": "一覧から言語を選んでください。",
  "settings.language.failed": "言語を保存できませんでした。",

  /**
   * 本人が明示する発信の前提。
   *
   * 推測して保存されるものは一つもない。`settings.creator.priorityNote` は
   * 現在の Analyzer contract(明示した内容が過去の回答より優先される)を
   * そのまま述べるだけで、**「必ず従う」「結果を保証する」とは書かない**。
   */
  "settings.creator.title": "クリエイター設定",
  "settings.creator.description":
    "Koqentra が投稿先や投稿文を判断するときの前提を設定します。",
  "settings.creator.audience": "届けたい相手",
  "settings.creator.audiencePlaceholder": "例：地域の子育て世代",
  "settings.creator.goals": "発信の目的",
  "settings.creator.goalsPlaceholder": "例：必要な情報をわかりやすく届ける",
  "settings.creator.voice": "文体・書き方",
  "settings.creator.voicePlaceholder": "例：簡潔で事実中心。煽らない。",
  "settings.creator.priorityNote":
    "ここで設定した内容は、過去の回答より優先して、Koqentra が分析するときの前提として使われます。",
  "settings.creator.saved": "クリエイター設定を保存しました。",
  "settings.creator.failed": "クリエイター設定を保存できませんでした。",
  "settings.creator.tooLong":
    "「{field}」が長すぎます。{limit} 文字以内にしてください。",

  /** 問い合わせ先が未設定の deployment では、この節ごと表示されない。 */
  "settings.support.title": "サポート",
  "settings.support.description":
    "Koqentra は Closed Beta です。思ったとおりに動かないとき、そもそも動いているのか分からないときは、お気軽にご連絡ください。ベータはそのためのものです。",
  "settings.support.action": "メールで問い合わせる",
  "settings.support.subject": "Koqentra サポート",
  "trial.title": "トライアル",
  "trial.daysRemaining": "残り {days}日",
  "trial.usage.aiProcessing": "AI処理",
  "trial.usage.activeWorkers": "同時に稼働できるWorker数",
  "trial.usage.manualRun": "手動実行",
  "trial.usage.discovery": "YouTubeおすすめ探し",
  "trial.status.approaching": "上限に近づいています",
  "trial.status.reached": "上限に達しています",
  "trial.status.over": "上限を超えています",
  "trial.carriedIn": "トライアル開始前に使った AI処理 が引き継がれています。",
  "trial.started": "トライアルを開始しました",
  "trial.expired.title": "トライアルが終了しました",
  "trial.expired.retained":
    "Worker、履歴、設定はそのまま保存されています。削除されたものはありません。料金は発生していません。",
  "trial.preStart.explanation":
    "最初の Worker を「有効」にすると、14日間の無料トライアルが始まります。",
  "trial.preStart.carryIn":
    "これまでに使った AI処理 {used}回 は、トライアル開始時に引き継がれます（{used}/{limit} から開始）。",

  "worker.action.createdWithTrial":
    "Worker「{name}」を作成しました。トライアルを開始しました。",
  "worker.action.savedWithTrial":
    "Worker「{name}」を保存しました。トライアルを開始しました。",

  "notify.email.openMonitored": "監視先を開く:",
  "run.detail.openMonitored": "現在の監視先を開く",

  "pricing.title": "プラン",
  "pricing.description": "各プランでできること。金額は月額です。",
  "pricing.current.heading": "現在のプラン",
  "pricing.current.none": "まだプランに加入していません。",
  "pricing.current.trialing": "トライアル期間中です。",
  "pricing.current.trialExpired": "トライアル期間は終了しました。",
  "pricing.current.activeGranted": "{plan} の利用枠が有効です。",
  "pricing.current.activePurchased": "{plan} を契約中です。",
  "pricing.current.grace":
    "{plan} は有効ですが、お支払い状況の確認が必要です。",
  "pricing.current.cancelledActive":
    "{plan} は解約済みですが、現在の請求期間が終了するまでは利用できます。",
  "pricing.current.inactive":
    "現在プランはありません。{plan} の契約は終了しています。",
  "pricing.current.expired": "{plan} の利用枠は終了しました。",
  "pricing.current.unreadable":
    "現在のプランを表示できませんでした。設定は変更されていません。",
  "pricing.current.activeWorkers": "現在 Active な Worker は {count} 件です。",
  "pricing.managed.heading": "契約の管理",
  "pricing.managed.description":
    "お支払い中のプランの変更・解約は、まだ画面からは行えません。サポートへご連絡いただければ対応します。",
  "pricing.managed.portalDescription":
    "お支払い方法や契約内容は、安全な Stripe の画面で管理できます。",
  "pricing.portal.manage": "契約を管理",
  "pricing.portal.pending": "開いています...",
  "pricing.portal.message.notEligible": "ここで管理できる契約はありません。",
  "pricing.portal.message.unavailable":
    "現在、契約の管理画面を開けません。設定は変更されていません。",
  "pricing.plan.trial": "Trial",
  "pricing.plan.lite": "Lite",
  "pricing.plan.standard": "Standard",
  "pricing.plan.pro": "Pro",
  "pricing.plan.beta": "Beta",
  "pricing.price.monthly": "月額 {amount} 円（税込）",
  "pricing.allowance.activeWorkers": "同時に稼働できるWorker数 {limit} 件",
  "pricing.allowance.aiProcessing": "AI処理 月 {limit} 回",
  "pricing.allowance.manualRun": "手動実行 月 {limit} 回",
  "pricing.allowance.discovery": "YouTubeおすすめ探し 月 {limit} 回",
  "pricing.allowance.emailOneWorker": "1 つの Worker からメール通知",
  "pricing.allowance.emailAllWorkers": "すべての Worker からメール通知",
  "pricing.allowance.historyDays": "実行履歴 {days} 日分",
  "pricing.cta.comingSoon": "まだ利用できません",
  "pricing.standing.atLimit": "現在の利用数とちょうど同じです",
  "pricing.standing.overLimit": "現在の Active 数より少ない上限です",
  "pricing.cta.choose": "{plan} を選ぶ",
  "checkout.pending": "お支払い画面を準備しています…",
  "checkout.confirm.heading": "続ける前に確認してください",
  "checkout.confirm.accept": "理解しました。続ける",
  "checkout.confirm.cancel": "キャンセル",
  "checkout.terms.heading": "購入内容の確認",
  "checkout.terms.plan.term": "プラン",
  "checkout.terms.plan.detail": "{plan}（{price}）",
  "checkout.terms.contract.term": "契約期間",
  "checkout.terms.contract.detail":
    "月単位の継続契約です。契約開始日を基準に1か月ごとに自動更新されます。",
  "checkout.terms.paymentTiming.term": "支払時期",
  "checkout.terms.paymentTiming.detail":
    "初回は有料プランの開始時、以後は契約開始日を基準に1か月ごとです。",
  "checkout.terms.paymentMethod.term": "支払方法",
  "checkout.terms.paymentMethod.detail":
    "Stripe Checkout 上で利用可能として表示される決済方法",
  "checkout.terms.delivery.term": "提供時期",
  "checkout.terms.delivery.detail": "決済が正常に反映された後、ご利用いただけます。",
  "checkout.terms.cancellation.term": "解約",
  "checkout.terms.cancellation.detail": "Stripe Billing Portal から解約できます。",
  "checkout.terms.afterCancellation.term": "解約後",
  "checkout.terms.afterCancellation.detail":
    "解約後も、現在の請求期間の終了までは利用できます。",
  "checkout.terms.refunds.term": "返金",
  "checkout.terms.refunds.detail":
    "原則として返金は行いません。ただし、重複請求、明らかな決済上の誤り、法令上返金が必要となる場合その他当方が必要と判断した場合は、個別に対応します。",
  "checkout.terms.proceed": "内容を確認してStripeへ進む",
  "checkout.terms.back": "戻る",
  "checkout.message.planSwitch":
    "別のプランのお支払い手続きが進行中です。完了するか閉じたあと、しばらくしてからもう一度お選びください。",
  "checkout.message.billingManagement":
    "現在のご契約は、新規のお申し込みではなく変更が必要な状態です。この画面からの変更はまだご利用いただけません。",
  "checkout.message.paymentProcessing":
    "お支払いの確認中です。新しい手続きは開始していません。数分後にもう一度ご確認ください。",
  "checkout.message.providerUnavailable":
    "ご契約状況を確認できませんでした。請求は発生しておらず、何も開始されていません。もう一度お試しください。",
  "checkout.message.unavailable":
    "現在お支払い手続きをご利用いただけません。請求は発生しておらず、変更もありません。",
  "checkout.message.invalidRequest":
    "リクエストを読み取れませんでした。請求は発生しておらず、変更もありません。",
  "checkout.return.title": "お支払い",
  "checkout.return.description":
    "お支払いからプラン反映までの状況をお知らせします。",
  "checkout.return.pending.heading": "お支払いを受け付けました。",
  "checkout.return.pending.body": "プランへの反映を確認しています…",
  "checkout.return.pending.patience": "数分かかる場合があります。",
  "checkout.return.active.heading": "{plan} をご利用いただけます。",
  "checkout.return.active.body":
    "追加の操作は不要です。ただ今より各上限が適用されます。",
  "checkout.return.notEntitled.heading": "有効なプランをまだ確認できません",
  "checkout.return.notEntitled.body":
    "このお支払いから有効なプランを確認できませんでした。現在のご契約状況はプラン画面でご確認ください。",
  "checkout.return.timedOut.heading": "お支払い状況を確認中です",
  "checkout.return.timedOut.body":
    "お支払い状況を確認中です。数分後にもう一度プラン画面をご確認ください。反映されない場合はサポートへお問い合わせください。",
  "checkout.return.goToPlans": "プランを確認",
  "pricing.checkoutInProgress":
    "お支払い手続きが進行中です。お支払いが完了している場合、この画面への反映まで数分かかることがあります。",
  "pricing.allowanceGuide.heading": "利用枠について",
  "pricing.allowanceGuide.activeWorkers.title": "同時に稼働できるWorker数",
  "pricing.allowanceGuide.activeWorkers.body":
    "同時に有効化できるWorkerの数です。停止中・下書きのWorkerは含みません。保存できるWorkerは合計20件までです。",
  "pricing.allowanceGuide.aiProcessing.title": "AI処理",
  "pricing.allowanceGuide.aiProcessing.body":
    "AIへの生成・要約・分析などの依頼回数です。Workerの実行回数とは一致しません。Web監視は変化があった場合、YouTubeおすすめ探しは新しい候補があった場合など、実際にAI処理が必要なときに消費します。Creatorなど一部の操作では、1回の操作で複数回分を使用する場合があります。",
  "pricing.allowanceGuide.manualRun.title": "手動実行",
  "pricing.allowanceGuide.manualRun.body":
    "Workerを手動で実行できる回数です。定期実行による実行はこの枠には含みません。",
  "pricing.allowanceGuide.discovery.title": "YouTubeおすすめ探し",
  "pricing.allowanceGuide.discovery.body":
    "YouTubeでおすすめ動画を探すWorkerを実行できる回数です。手動実行した場合は『手動実行』の枠も使用します。また、新しい候補についてAIによる選定を行った場合は『AI処理』の枠も使用します。",
  "pricing.legal.terms": "利用規約",
  "pricing.legal.notice": "特定商取引法に基づく表記",
  "pricing.trialPurchaseNotice":
    "トライアル期間中に有料プランを始めると、その時点で無料トライアルは終了します。残りのトライアル期間は引き継がれず、有料プランの利用枠は 0 から始まります。",
  "pricing.guardrail.atLimit.title": "このプランの上限ちょうどになります",
  "pricing.guardrail.atLimit.body":
    "現在 Active な Worker は {active} 件で、このプランの上限は {limit} 件です。いま動いている Worker はそのまま動き続けます。新しく Active にする場合（一時停止中のものを戻す場合も含みます）は、先にどれかを一時停止する必要があります。",
  "pricing.guardrail.overLimit.title": "このプランの上限は現在より少なくなります",
  "pricing.guardrail.overLimit.keepsRunning":
    "現在 Active な Worker は {active} 件で、このプランの上限は {limit} 件です。いま動いている Worker は止まりません。Koqentra が止める Worker を選ぶことはありません。",
  "pricing.guardrail.overLimit.restricted":
    "Active が {limit} 件未満になるまでは、新しい Worker の Active 化、下書きの Active 化、一時停止中の Worker の再開はできません。",
  "pricing.guardrail.overLimit.recovery":
    "一時停止と削除はいつでもできます。Active が {limit} 件未満になれば、また増やせるようになります。",

  // Public Beta の目的別作成と、その監視テンプレート。
  "create.purpose.heading": "どんなことをKoqentraに任せますか？",
  "create.purpose.ai.title": "AIに定期的な仕事を任せる",
  "create.purpose.ai.description":
    "登録した指示に沿って、AIが文章作成や分析を定期的に実行します。",
  "create.purpose.web.title": "Webページの変化を知らせる",
  "create.purpose.web.description":
    "指定したWebページを定期的に確認し、前回からの変化を検知します。",
  "create.purpose.recommended.heading": "Web監視のおすすめ",
  "create.purpose.municipal.title": "自治体のお知らせ",
  "create.purpose.municipal.description": "募集・イベント・手続きの変更",
  "create.purpose.careers.title": "採用・募集情報",
  "create.purpose.careers.description": "求人情報や応募条件の変更",
  "create.purpose.others.toggle": "その他の用途・テンプレートを表示",
  "create.purpose.guide.draft":
    "下書きとして保存した Worker は自動では実行されません。",
  "create.purpose.guide.firstCheck":
    "Webページの初回チェックは、比較の基準を記録するためのものです。変化の検知は2回目以降のチェックで行われます。",
  "create.purpose.guide.nextRun":
    "次回の実行予定は、Worker の一覧と詳細画面で確認できます。",
  "create.purpose.youtube.title": "YouTubeでおすすめ動画を探す",
  "create.purpose.youtube.description": "テーマに合う新しいYouTube動画を定期的に探して、おすすめします。",
  "create.purpose.youtube.note": "YouTubeの動画だけを探します。Web全体は探しません。",
  "create.purpose.web.heading": "何を見ておいてもらいますか？",
  "create.purpose.price.title": "商品価格・再入荷",
  "create.purpose.price.description": "価格や在庫表示の変化",
  "create.purpose.backToWeb": "Webの用途を選び直す",
  "create.purpose.hotel.title": "ホテルの空室",
  "create.purpose.hotel.description": "希望の日に空室が出たらお知らせします。",
  "create.purpose.restock.title": "商品の再入荷",
  "create.purpose.restock.description": "売り切れの商品が買えるようになったらお知らせします。",
  "create.purpose.website.title": "その他のページ変化",
  "create.purpose.website.description": "指定したページを見張り、変化があればお知らせします。",
  "create.purpose.free.title": "自由に作る",
  "create.purpose.free.description": "AIへの依頼文から作る、Worker の種類を選ぶ、例から始める。",
  "create.purpose.back": "目的を選び直す",
  "template.hotel.title": "ホテルの空室をチェック",
  "template.hotel.helper": "ホテルサイトで希望条件を検索し、その結果ページのURLを貼り付けてください。",
  "template.hotel.limitation": "Koqentraはページを定期的に確認します。予約操作やログインは行いません。",
  "template.hotel.field.url": "空室照会ページのURL",
  "template.hotel.field.stayDate": "宿泊日",
  "template.hotel.field.room": "部屋タイプ・プラン(任意)",
  "template.hotel.field.roomPlaceholder": "例: ツイン・禁煙",
  "template.hotel.field.maxPrice": "料金上限(任意・円)",
  "template.restock.title": "商品の再入荷をチェック",
  "template.restock.helper": "ページを開いた時点で在庫情報が表示される商品ページに向いています。",
  "template.restock.limitation": "ログインや画面操作が必要なサイトでは確認できない場合があります。",
  "template.restock.field.url": "商品ページのURL",
  "template.restock.field.product": "商品名",
  "template.restock.field.variant": "バリエーション(任意)",
  "template.restock.field.variantPlaceholder": "例: ブラック M",
  "template.restock.field.includePreorder": "予約販売も購入可能として扱う",
  "template.field.notes": "補足(任意)",
  "template.field.name": "Worker名(任意)",
  "template.field.nameHelp": "空欄の場合は、入力内容から自動で名前を付けます。",
  "template.common.emailLabel": "条件に合う変化があったらメールで知らせる",
  "template.common.start": "この監視を開始する",
  "template.common.saveDraft": "下書き保存",
  "template.edit.note": "このWorkerはテンプレートから作成されています。条件を大きく変更する場合は、新しく作り直すこともできます。",
  "template.validation.stayDateRequired": "宿泊日を入力してください。",
  "template.validation.stayDateInvalid": "宿泊日を正しい日付で入力してください。",
  "template.validation.stayDatePast": "宿泊日は今日以降の日付を指定してください。",
  "template.validation.maxPriceInvalid": "料金上限は1〜99,999,999の整数で入力してください。",
  "template.validation.productRequired": "商品名を入力してください。",
  "template.validation.includePreorderInvalid": "予約販売の指定を読み取れませんでした。",
  "template.validation.unknownTemplate": "このテンプレートは利用できません。",
  "template.validation.frequencyNotOffered": "確認頻度は、3時間ごと・6時間ごと・1日1回から選んでください。",
  "template.date": "{month}月{day}日",
  "template.price": "{amount}円",
  "template.prompt.notes": "補足: {notes}",
  "template.hotel.defaultName": "{date}のホテル空室をチェック",
  "template.hotel.prompt.base":
    "このページは、ホテルの空室照会ページです。{date}の空室状況を確認してください。新たに予約可能になった部屋タイプやプラン、料金、残室数を簡潔に報告してください。満室になった、料金が変わったなどの変化は分けて書いてください。{date}以外の日付の変化は、{date}の変化と混同しないでください。",
  "template.hotel.prompt.room": "希望の部屋タイプ: {room}。該当するかどうかを明記してください。",
  "template.hotel.prompt.price": "料金上限: {price}。料金が分かる場合は上限以下かどうかを明記してください。",
  "template.hotel.condition.date": "{date}に宿泊できる部屋またはプランが新たに予約可能になったら通知する。",
  "template.hotel.condition.room":
    "{date}に{room}の部屋またはプランが新たに予約可能になったら通知する。それ以外の部屋タイプの空室は通知対象にしない。",
  "template.hotel.condition.roomPrice":
    "{date}に{room}で{price}以下の部屋またはプランが新たに予約可能になったら通知する。料金が表示されていない場合は、予約可能になった時点で通知する。",
  "template.hotel.condition.price":
    "{date}に{price}以下で宿泊できる部屋またはプランが新たに予約可能になったら通知する。料金が表示されていない場合は、予約可能になった時点で通知する。",
  "template.restock.defaultName": "{product}の再入荷をチェック",
  "template.restock.prompt.base":
    "このページは「{product}」の商品ページです。在庫状況と購入可否の変化を、価格とあわせて簡潔に報告してください。「在庫あり」「カートに入れる」「購入する」などは購入可能の強い手がかりです。「近日再入荷予定」「再入荷通知を受け取る」だけの場合は、購入可能とは扱わないでください。",
  "template.restock.prompt.variant": "対象のバリエーション: {variant}。他の色やサイズの在庫と区別してください。",
  "template.restock.prompt.preorderExcluded": "予約販売・予約注文は購入可能に含めません。",
  "template.restock.prompt.preorderIncluded": "予約販売・予約注文も購入可能に含めます。",
  "template.restock.condition.basic":
    "この商品が売り切れ・在庫なしの状態から、実際に購入可能な状態になったら通知する。",
  "template.restock.condition.variant":
    "{product}の{variant}が実際に購入可能になったら通知する。他の色やサイズの在庫変化は通知対象にしない。",
  "template.restock.condition.variantNoPreorder":
    "{product}の{variant}が、予約販売ではなく通常購入できる状態になったら通知する。他の色やサイズ、予約受付の開始は通知対象にしない。",
  "template.restock.condition.noPreorder":
    "{product}が、予約販売ではなく通常購入できる状態になったら通知する。予約受付の開始だけでは通知しない。",
  "template.restock.condition.preorderIncluded": "予約注文できる状態になった場合も通知する。",

  "preview.title": "ページを確認",
  "preview.description":
    "保存する前に、このURLのページを1回取得して、Koqentraが読み取れる文字を表示します。確認は任意です。",
  "preview.notJudged":
    "読み取れた内容を表示するだけです。条件・空室・在庫の判定は行っていません。また、今読み取れたページが今後も同じように読み取れるとは限りません。",
  "preview.button": "ページを確認する",
  "preview.checking": "確認中…",
  "preview.idle": "まだ確認していません。",
  "preview.fetched": "ページを取得できました。",
  "preview.termsMissing": "ページは取得できましたが、入力した文字の一部が本文に見つかりませんでした。",
  "preview.termsMissingHint":
    "JavaScriptで表示される文字、画像の中の文字、ログイン後にだけ表示される文字は読み取れません。ページ上で別の書き方をしている可能性もあります。",
  "preview.empty":
    "ページは取得できましたが、読み取れる文字がありませんでした。JavaScriptで表示されるページの可能性があります（KoqentraはJavaScriptを実行しません）。",
  "preview.excerptLabel": "読み取れた文字（先頭部分）",
  "preview.truncated": "先頭部分だけを表示しています。",
  "preview.termsLabel": "入力した文字",
  "preview.termFound": "見つかりました",
  "preview.termMissing": "見つかりません",
  "preview.failed": "ページを取得できませんでした。",
  "preview.error.invalid-url": "このURLは確認できません。http:// または https:// から始まるURLを入力してください。",
  "preview.error.blocked-address": "このURLは、Koqentraが接続しない宛先を指しています。",
  "preview.error.unreachable": "サイトに接続できませんでした。URLを確認してください。",
  "preview.error.timeout": "時間内にページを取得できませんでした。",
  "preview.error.http-error":
    "サイトがエラーを返しました。ログインが必要なページか、自動でのアクセスが制限されている可能性があります。",
  "preview.error.redirect": "転送が多すぎるか、安全でないURLへ転送されました。",
  "preview.error.too-large": "ページが大きすぎるため、Koqentraでは読み取れません。",
  "preview.error.unsupported-content": "PDFや画像など、Koqentraが読み取れない形式です。",
  "preview.error.unreadable": "ページの文字を読み取れませんでした。",
  "preview.error.unknown": "確認中に問題が発生しました。時間をおいて再度お試しください。",
  "preview.limited.quota": "直近1時間の確認回数が上限に達しました。時間をおいて再度お試しください。",
  "preview.limited.throttled": "このサイトは少し前に確認したばかりです。少し待ってから再度お試しください。",
  "preview.limited.busy": "確認中です。終わるまでお待ちください。",
  "notify.email.conditionMetSubject": "[Koqentra]「{name}」で、待っている条件に一致しました",
  "run.system.websiteConditionUnknownSameText":
    "前回は条件を判断できず、その後ページの本文に変化がないため、再判定は行いませんでした。",
  "run.system.websiteConditionUnknownTooSoon":
    "前回は条件を判断できず、その判定から6時間たっていないため、再判定は行いませんでした。",
  "condition.state.match": "条件に一致",
  "condition.state.no_match": "条件に不一致",
  "condition.state.unknown": "判定不能",
  "condition.state.comparison_required": "比較のための初回記録が完了しました",
  "condition.state.comparisonRequiredNote":
    "初回のページ内容を記録しました。次回以降、ページの変化が指定した条件を満たすか確認します。",
  "condition.state.invalid": "記録された判定結果を読み取れません",
  "condition.state.heading": "初回の条件判定",
  "condition.state.reason": "理由（ページの文字からAIが作成。Koqentraは内容を検証していません）",
  "condition.check.waiting": "初回確認待ち",
  "condition.check.waitingNote":
    "次の定期確認で、ページが条件に合うかを判定します。通常は数分以内ですが、時刻は保証されません。",
  "condition.check.awaitingActivation": "初回確認待ち",
  "condition.check.awaitingActivationNote": "Workerを有効にした後に確認します。",
  "condition.check.awaitingManual": "初回確認待ち",
  "condition.check.awaitingManualNote":
    "このWorkerは手動実行のみのため、次に手動で実行したときに確認します。",
  "condition.check.checking": "ページを条件と照らし合わせています",
  "condition.check.delayed": "初回確認が遅れています",
  "condition.check.delayedNote":
    "定期確認を通常より長く待っています。次の定期確認がこのWorkerに回ってきたときに実行されます。",
  "condition.check.retrying": "初回確認が完了していません",
  "condition.check.retryingNote":
    "前回の試行は失敗しました（理由は実行結果をご覧ください）。次の確認で再試行し、そのたびにAI利用枠を使います。",
  "condition.check.undecided": "判定不能",
  "condition.check.undecidedNote":
    "前回の確認（{time}）では判定できませんでした。ページの本文が変化し、かつ6時間以上たった場合にだけ再判定します。定期実行でも手動実行でも同じです。6時間は最短の間隔で、その時刻に実行されることを保証するものではありません。",
  "condition.check.resolved": "初回確認済み",
  "condition.check.comparisonRecorded": "比較のための初回記録が完了しました",
  "condition.check.comparisonRecordedNote":
    "初回のページ内容を記録しました。次回以降、ページの変化が指定した条件を満たすか確認します。",
  "condition.check.invalid": "条件判定の状態を読み取れません",
  "condition.check.invalidNote":
    "解消されるまで、このWorkerの実行はページを確認する前に停止します。ページのURLまたは条件を変更すると、確認をやり直します。",
  "condition.create.note":
    "条件を設定すると、最初の確認でページの現在の内容を読み、条件をすでに満たしているかをAIが判定します。AI利用枠を1回使い、やり直しが必要な場合はそのたびに使います。「前回より値下がりしたら」のような以前との比較が必要な条件は、最初の確認でページを記録し、次回以降はページの変化が条件を満たすかを確認します。情報が足りずAIが判定できなかった場合は、ページの本文が変化し、かつ6時間以上たってから再判定します。手動で実行しても早まりません。ページのURLまたは条件を変更すると、次の定期確認で改めて確認します。条件に一致し、このWorkerのメール通知がオンで、プランがメール通知を許す場合は、メールでお知らせします。ページを読み取れること、AIの判定が正しいことは保証されません。",
  "preview.stale": "確認後にURLまたは文字が変更されました。現在の内容を見るには、もう一度確認してください。",
};
