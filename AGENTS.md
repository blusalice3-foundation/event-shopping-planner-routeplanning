# AGENTS.md

## 文字コード方針（最優先）

この作業では文字コード事故を最優先で避けてください。

### 読み込み時

- 日本語を含む既存ファイルは、読む前に encoding 候補、BOM 有無、改行コードを確認すること
- ソースコードは原則として **UTF-8 (BOM なし)** として読み込むこと
- 文字化けが疑われるファイルは、推測のまま保存しないこと
- 既存ファイルは元の encoding / BOM / 改行コードを維持すること

### 書き込み時（PowerShell）

- ファイル書き込みは encoding を明示する方法のみ使用すること
  - `Out-File -Encoding utf8`
  - `Set-Content -Encoding utf8`
  - `Add-Content -Encoding utf8`
- リダイレクト（`>` / `>>`）でのファイル保存は禁止
- PowerShell 5.1 のデフォルト UTF-16LE 書き出しを避けるため、必ず `-Encoding utf8` を付けること

### コマンド実行時の UTF-8 ラッパ

PowerShell コマンドを実行する際は、先頭に以下を付けてコンソールを UTF-8 にすること:

\`\`\`powershell
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding           = [Text.UTF8Encoding]::new($false)
chcp 65001 > $null
\`\`\`

### 検証（保存後の必須チェック）

- 保存後は再読込し、日本語の代表行が壊れていないことを確認すること
- 保存後に `npm run test:encoding` を実行すること（BOM・改行・文字化け・代表文字列を検査する）
- Markdown・JSON・YAML・ソースを変えたら `npx prettier --check <ファイル>` も実行すること
- 改行の既定は LF。CRLF は `AGENTS.md` など `config/encoding-policy.json` の `eolExceptions` にある3ファイルだけ
- `Get-Content` で読んで `Set-Content` で書き戻すと LF が CRLF に変わる。元の改行を保つこと
- PowerShell 5.1 の `-Encoding utf8` は BOM を付ける。5.1 では `[IO.File]::WriteAllText($path, $text, [Text.UTF8Encoding]::new($false))` を使うこと
- 以下のいずれかが検出されたら **異常として停止し報告すること**:
  - U+FFFD（` `）の出現または増加
  - `?` の不自然な増加
  - BOM の意図しない変化
  - 改行コードだけの大量差分

### 監視対象（日本語が壊れてはいけない代表箇所）

- ファイル: `src/**/*.ts`, `README.md`, `docs/**/*.md`
- 代表文字列: "ユーザー登録", "エラーが発生しました"

## 作業前後のルール

- ファイル修正の前に必ず `git status` を確認し、追跡ファイルに未コミットの変更が無い状態にすること（未追跡の `artifacts/` は対象外）
- 修正前に「これから何を変えるか」を1〜3行で宣言してから着手すること
- 修正後は差分を要約し、文字コード関連の変化があれば明示すること

## シェルとプラットフォーム

- OS: Windows 11
- Shell: PowerShell 7（無ければ 5.1）
- すべてのファイル操作は **PowerShell で実行**すること（bash 系コマンドは使わない）

## 開発コマンドと構成

- 必要環境：Node.js 24.19.0・npm 11.19.0（`engines` で固定）。`npm ci` の postinstall が zip.js の補正を適用する。
- `npm run dev`：開発サーバー（`http://localhost:3000`）。Service Worker は無効。PWA の確認は `npm run build:release-a` の後に `npm run preview`。
- `npm run typecheck`／`npm run lint`（warning も0件）／`npm run format:check`／`npm run test:encoding`
- `npm run test:unit`／`test:integration`／`test:worker`。1ファイルだけなら `npx vitest run --project unit <パス>`。
- ファイル名で project が決まる：`*.integration.test.ts(x)` は integration（jsdom）、`*.worker.test.ts(x)` は worker、それ以外の `*.test.ts(x)` は unit（node）。
- テストの置き場所：Vitest は `src/**` だけを拾う（対象の隣に置く）。Playwright は `tests/browser/*.spec.ts`。`scripts/`・`api/` の `*.test.mjs` は `node --test` で、`package.json` の `test:foundation`／`test:api` などへパスを書き足さないと実行されない。
- ブラウザテストは4173番で専用の preview を起動し、起動済みのサーバーを再利用しない。4173番を他の用途で塞がない。
- 共有機能の試験は Firebase の emulator を使う（JDK 21 以上が必要。Firestore は8085番、Auth は9099番）。`quality`・`quality:local`・`test:browser:functional` には含まれないので、共有機能（`src/features/sharing/`・`firebase/`）を変えたら別に実行する。
  - `npm run test:sharing-rules`：Security Rules の試験（`firebase/tests/*.test.mjs`）。
  - `npm run test:sharing-client`：共有の client を emulator へつなぐ試験（`src/features/sharing/data/*.emulator.test.ts`）。emulator が無いと skip になるので、`test:unit` の通過を、この試験の通過へ読み替えない。
  - `npm run test:sharing-browser`：共有を有効にした build での画面の試験（`tests/sharing-browser/*.spec.ts`、`playwright.sharing.config.ts`、4174番）。1ファイルだけなら `npm run test:sharing-browser -- <spec のパス>`。
  - `test:sharing-rules`・`test:sharing-client` は、`package.json` へファイルのパスを書き足さないと実行されない。
- `npm run quality:local`：手元用の一括検査。`quality` は Node の版が一致しないと止まり、カバレッジ検査も含む。
- コマンドの一覧と実装場所の表は `README.md` の「開発者向けセットアップ」にある。

## 現行の性能・テスト実行ルール（要約・2026-12-24 時点）

以下の日付付きの各節を順に適用した結果の要約。食い違う場合は日付付きの節を優先し、本節を直す。

- 通常CI（PR・main への push）と日常の確認：性能4群は実行しない。`npm run test:browser:functional`（`test:browser:pr` も同じ）で一般機能だけを実行する。手元は4並列、GitHub Actions は1並列。
- 性能測定：必要時だけ手動。実装完了判定の標準は `npm run test:browser:short`（`short` 各5回）。`npm run test:browser:completion` または Actions の `Shopping and D&D performance (manual)`（どちらも `completion` 各10回）の合格も完了判定に使える。変更前後比較は `completion` 各10回の記録どうしで行う。どれも全104ケース（shopping8・range8・drag4・transfer84）・全群1並列・retry 0。
- 測る一覧のアイテム数：`shopping`／`range`／`drag` は50、`transfer` は100（2026-12-21 の節「性能4群のアイテム数を固定する」。それより前は、150と500で、全144ケース）。
- 時間基準：`shopping` は中央値65.0ms以下・95%点100ms以下。`range`／`drag`／`transfer` は中央値・95%点とも160.0ms以下（`dnd-selection-rendering-160-160-2026-10-28`）。
- 1,500品目：任意診断（`npm run test:shopping-large-list-diagnostic:run`）。合格の証拠に使わない。
- `shopping` の測定用の data：`concentrated=true` の条件で、1つの訪問先へ集めるアイテムは、多くても50（2026-12-21 の節。それより前は、150アイテムで140、500アイテムで490）。測定の一覧は50アイテムなので、40を1つの訪問先へ集め、残りの10は1アイテムずつ別の訪問先にする。
- 編集モードの画面：実行列と候補列は、列ごとの入れ物の中でスクロールする。`range`／`drag`／`transfer` の計測器は、window ではなく、列の入れ物のスクロールを見る（2026-12-20 の節）。
- 測定していない変更は「性能未確認」と書く。通常CI・`test:performance:quick`・部分実行・`pr` profile の通過を性能合格へ読み替えない。
- 画面試験の初めの設定：巡回のサマリー（実行モード・集中モードへ切り替えたときに前面に出るダイアログ）を、自動では出さない設定にして始める。性能4群も、この設定で測る（2026-12-24 の節）。
- 過去のraw・当初合否・元artifactは書き換えない。基準や計測器が変わったら別記録にする。

## レビュー対象の利用前提（2026-10-16 ユーザー指定）

- 本アプリはPWAの単一画面で利用し、別タブ・別ウィンドウで同じデータを同時編集しないことを通常運用の前提とする。
- N7・N11の「予定数量を再確認なしで上書きできる」という指摘のうち、別タブでの同時編集だけを再現条件とするケースは、次回以降の通常レビューでは対象外とする。このケースを未完了判定や修正必須の根拠にしない。
- 同一画面内の操作、保存待ち、再試行、確認の再開によって生じる数量変更・競合・入力の消失は、引き続き確認対象とする。

## screen reader と 200% zoom を利用の前提にしない（2026-12-13 ユーザー指定）

- 本アプリは、screen reader（Windows のナレーター、Android の TalkBack、iOS の VoiceOver など）での運用を前提にしない。実際の screen reader で音声を聞く確認は行わない。読み上げの内容・順序・読まれないことについての指摘を、未完了判定や修正必須の根拠にしない。
- browser の 200% zoom での運用も前提にしない（表示の大きさは、アプリ内の表示設定で変えるため）。200% zoom と、それに当たる画面の大きさでの reflow の確認は行わない。この条件だけで起きる表示の崩れを、未完了判定や修正必須の根拠にしない。
- 既存の自動検査（`npm run test:a11y`、画面の試験の中の axe の検査）と、既存の名前・役割・読み上げ用の領域の実装は、取り除かない。自動検査は、引き続き通る状態を保つ。
- keyboard での操作、focus の位置、狭い画面（スマートフォンの幅）での表示、色だけに頼らない状態の表示は、引き続き確認対象とする。
- 本節は、アプリ全体（共有機能を含む）に適用する。設計文書や検証計画に、screen reader の実確認や 200% zoom の確認を求める記述が残っている場合は、本節を優先し、その文書を直す。

## Android での keyboard の操作を利用の前提にしない（2026-12-16 ユーザー指定）

- 本アプリは、Android の端末へ外付けの keyboard をつないで操作する運用を前提にしない（Android では、原則として keyboard で操作しない）。Android での keyboard の操作の確認は行わない。Android で keyboard を使ったときだけに起きる不具合を、未完了判定や修正必須の根拠にしない。
- desktop の browser での keyboard の操作と focus の位置、Android での touch の操作、狭い画面での表示は、引き続き確認対象とする。
- 本節は、アプリ全体（共有機能を含む）に適用する。設計文書や検証計画に、Android での keyboard の確認を求める記述が残っている場合は、本節を優先し、その文書を直す。

## 共有の同期の表示には、読み上げ用の領域を置かない（2026-12-16 ユーザー指定）

- 共有の同期の状態は、状態によって変わるアイコンと、アイコンから開くパネルで示す（ヘッダーの上の帯は廃止した）。地図の画面の「回る順番を表示する人」は、右下の隅の切り替えボタンで選ぶ（地図の画面の上の帯は廃止した）。「別のタブで共有中」「再読み込みが必要」の表示は、1行に畳み、「詳細」で説明を開く。
- この3つには、読み上げ用の領域（`role="status"`、`aria-live`）を置かない。本節は、上の節の「既存の名前・役割・読み上げ用の領域の実装は、取り除かない」のうち、廃止した帯（`SharingSyncStrip`、`SharingRouteViewBar`）と `SharingStatus` にあった読み上げ用の領域の部分だけを上書きする。
- ボタンの名前（`aria-label`）、開閉の状態（`aria-expanded`）、パネルと dialog の名前は付ける。既存の自動検査（`npm run test:a11y`、画面の試験の中の axe の検査）は、引き続き通る状態を保つ。
- それ以外の既存の読み上げ用の領域（入口で断った理由を入れる `role="alert"` の領域、保存状態の表示など）は、取り除かない。
- keyboard での操作、focus の位置、狭い画面での表示、色だけに頼らない状態の表示は、引き続き確認対象とする。

## 編集モードでは 125% 以上の表示倍率を利用の前提にしない（2026-12-20 ユーザー指定）

- 本アプリの編集モードは、アプリ内の表示設定の表示倍率 125%・150% での運用を前提にしない（編集モードでは、125% 以上を使わない）。編集モードで 125% 以上のときの表示の確認は行わない。編集モードで 125% 以上のときだけ起きる表示の崩れ（例：スマートフォンの幅で、列の一覧の見える高さが小さくなる。スペースの見出しの文字が重なる）を、未完了判定や修正必須の根拠にしない。
- 本節は、編集モードだけに適用する。実行モード・集中モード・地図での表示倍率の扱いと、編集モードの 100% 以下の表示倍率の扱いは、変えない。実行モードの 125%・150%（開いたスペースを画面の真ん中へ送る動き、アプリ上部のヘッダー、見出しの位置）は、引き続き確認対象とする。
- 既存の自動検査（編集モードを 125%・150% で開く画面の試験を含む）は、取り除かない。引き続き通る状態を保つ。
- 経緯と測った値は `docs/execute-space-advance-scroll-plan-20261220.md`（`ESS-DEC-7`、15.1）。

## 買い物操作の性能通過基準（2026-10-16 ユーザー指定）

- 全品目数の全条件・全操作（現行は150／500品目・全16条件・各6操作）は、中央値65.0ms以下、95%点100ms以下、各操作20サンプル以上を通過基準とする。以後の実装・通常レビュー・再測定にも同じ基準を適用する。
- 保存完了時間は操作反応と分ける。過去の50ms基準の記録と当初の合否は改変せず、新基準による再判定を区別して記録する。

## D&D・選択・描画改善プランに限る性能通過基準（2026-10-24 ユーザー指定）

- 対象プランは `D:/esp-dnd-plan-20261021/docs/dnd-selection-rendering-remediation-plan-20261021.md` とする。
- 本プランに直接関連するD&D・範囲選択・描画・移動後の次操作（性能試験群 `range` / `drag` / `transfer`）は、中央値110.0ms以下、95%点110.0ms以下、各操作20サンプル以上を通過基準とする。
- 通常の買い物6操作とその他の本プラン対象外の動作（性能試験群 `shopping` を含む）は、既存の中央値65.0ms以下・95%点100ms以下の基準を維持する。計画書に回帰確認として掲載されているだけの操作へ110msを広げない。
- 入力・DOM反映・実フレーム・次操作の終了点、測定条件、サンプル数、保存の原子性や整合性検証は変更しない。保存完了時間は引き続き別指標とする。
- 過去の50ms・55ms・65ms基準の測定値、当初の合否、元artifactは保持し、110ms基準での再判定は別の記録として保存する。診断・部分実行を全条件の合格としない。

## 買い物操作の品目数の対象変更（2026-10-25 ユーザー指定）

- 1,500品目は通常利用の範疇ではないため修正対象外とし、通常runner／CIの必須性能判定や未完了判定の根拠にしない。
- 通常の買い物6操作（性能試験群 `shopping`）は150／500品目・全16条件を必須対象とする。中央値65.0ms以下・95%点100ms以下・各操作20サンプル以上を維持する。
- 既存の1,500品目の買い物8条件とbounded DOM 1件は、`npm run test:shopping-large-list-diagnostic:run` による明示実行の任意診断として保持する。新規の任意診断記録は `diagnosticOnly: true`／`acceptanceMeasurement: false` とし、150／500品目の不足条件や失敗を補う合格証拠へ使わない。
- 計測終了点、既存の地図・過去10,000品目の負荷、保存・整合性検証、`range`／`drag`／`transfer` の基準と対象条件は変更しない。
- 過去の1,500品目の測定値・当初の合否・元artifactは保持する。2026-10-25の対象変更に基づく新しい必須範囲の判定・比較は別記録とし、過去の失敗を成功へ書き換えない。

## 性能測定回数の用途別変更（2026-10-26 ユーザー指定）

- 性能試験群 `shopping`／`range`／`drag`／`transfer` の測定回数だけを、PR確認では各操作・指標2回、実装完了判定では各操作・指標10回へ変更する。本節は上記2026-10-16・2026-10-24・2026-10-25の「各20サンプル以上」と「サンプル数を変更しない」の部分だけを上書きする。
- profileは `pr`／`completion` とし、`ESP_PERFORMANCE_PROFILE` またはrunnerの `--profile` で指定する。指定なしは `completion`（10回）。PR確認は `npm run test:browser:pr`、実装完了判定は `npm run test:browser:completion` を使用する。
- PRの2回の `passed` は実装完了の証拠へ流用しない。完了判定・変更前後比較には、同じ `completion` profileで採取した10回の記録を用いる。profile、測定回数、sampling policy、source、run IDをartifactへ記録する。
- 必須条件は `shopping` 150／500品目の16条件・各6操作、`range` 20条件、`drag` 8条件、`transfer` 100条件を維持する。時間基準は `shopping` が中央値65.0ms以下・95%点100ms以下、対象3群が中央値・95%点とも110.0ms以下。fixture、地図・過去品目の負荷、ウォームアップ、ジェスチャー、入力・DOM・実フレーム・次操作の終了点、保存の原子性・整合性検証、retry 0は変更しない。
- GitHubのPR eventは `pr`、非PRの通常受入は `completion` を選ぶ。個別の性能群を直接実行する場合も同じprofileを指定し、部分実行の成功で全条件完了と判定しない。
- 過去20回のraw・当初の合否・元artifactと中断した採取は保持する。新しい回数のrunは独立した記録にし、旧runの切り詰め、成功分だけの補充、PR／完了profileの混在で合格を作らない。後続作業者も本節を適用し、README・現行性能基準・通常runner／CIの指定を揃える。

## D&D計画の対象3群を150msへ変更（2026-10-26 ユーザー指定・履歴。下の「160msへ変更」で上書き）

- 対象プランに直接関連する性能試験群 `range`／`drag`／`transfer` は、中央値150.0ms以下・95%点150.0ms以下を現行の通過基準とする。本節は上記の当時の110ms／110msだけを上書きする。通常の買い物6操作（`shopping`）と対象外動作は中央値65.0ms以下・95%点100ms以下を維持し、150msを適用しない。
- 回数はPR確認の各2回・実装完了判定の各10回、既定は `completion` のままとする。shopping150／500品目16条件・range20・drag8・transfer100の全144ケース、全操作・終了点・fixture・ウォームアップ・ジェスチャー・保存の原子性と整合性・retry 0は変更しない。1,500品目は引き続き通常の修正・必須受入対象外とする。
- 対象3群の基準識別子は `dnd-selection-rendering-150-150-2026-10-26`、基準日は2026-10-26とする。shoppingの基準識別子・基準日と `performance-samples-2026-10-26` は変更しない。
- 過去の50ms・55ms・65ms・110ms基準のraw、当初合否、元artifactと途中中断runは保持する。150msでの再判定は元run・source・旧基準と新基準を併記した別記録へ保存し、旧artifactの閾値・合否を変更しない。ユーザーの基準変更による中断と製品の機能失敗を区別し、欠測・失敗・診断・部分実行を全条件成功へ変えない。

## D&D計画の対象3群を160msへ変更（2026-10-28 ユーザー指定・最新版）

- 対象プランに直接関連する `range`／`drag`／`transfer` は、中央値160.0ms以下・95%点160.0ms以下を現行の通過基準とする。本節は上記2026-10-26の150ms／150msだけを上書きする。通常の買い物6操作（`shopping`）と対象外動作は中央値65.0ms以下・95%点100ms以下を維持し、160msを適用しない。
- 対象3群の基準識別子は `dnd-selection-rendering-160-160-2026-10-28`、基準日は2026-10-28とする。shoppingの識別子・基準日、`performance-samples-2026-10-26`、PR各2回・completion各10回・既定completionは変更しない。
- shopping150／500品目16条件・range20・drag8・transfer100の全144ケース・530主指標と46保存補助、fixture、地図と過去10,000品目の負荷、ウォームアップ、ジェスチャー、入力・DOM・実フレーム・次操作の終了点、保存の原子性・整合性、retry 0は変更しない。1,500品目shoppingは引き続き任意診断とする。
- 正常500品目touch同列移動の変更前75.65／77.50ms→今回77.60／82.40ms（中央値+1.95ms・95%点+4.90ms）は、2026-10-28のユーザー回答により受容し、追加の製品修正を行わない。改善・解消したとは記載せず、対応するrun・source・元値を残す。この受容を、その他の相対差の包括的な受容・解消の証明へ拡張しない。
- 過去50／55／65／110／150msのraw・当初合否・元artifact・中断runを保持する。160msでの再判定は、元run・測定source・旧基準150msと新基準160ms・新policy sourceを併記した別記録へ保存する。元artifactの閾値・criteria ID・合否を変更せず、150msで測定したrunを160msで新規採取したrunへ読み替えない。欠測・機能失敗・診断・部分実行を全条件成功へ変えない。

## PRでは性能測定を実行しない（2026-10-30 ユーザー指定・履歴）

- GitHubのPRでは、性能試験群 `shopping`／`range`／`drag`／`transfer` を実行しない。`npm run test:browser:pr` は、既存の一般機能ブラウザテストと同じ除外条件で機能テストだけを実行する。型チェック・Lint・単体テスト・ビルド・PWA確認・アクセシビリティ確認は維持する。
- mainへのpushと `npm run test:browser:completion` は、既存の全144ケース・各10回の性能測定と整合性検証を維持する。基準・fixture・操作・終了点・ウォームアップ・retry 0は変更しない。
- PR用成果物は機能テストの結果として別名で保存し、性能用のcanonical `run-result.json` を生成しない。PR通過を性能4群や実装完了の合格証拠にしない。
- `pr` profileの各2回という定義は、過去の記録と明示実行用に保持する。本節は以前の「PRで性能を各2回測定する」という実行要件だけを上書きし、旧raw・当初合否・元artifactを変更しない。今回の実行対象変更を、DOM走査停止の原因解消として扱わない。

## 性能測定は必要時の手動実行とする（2026-10-30 ユーザー指定・最新版）

- PRとmainへのpushの通常CIでは、性能4群 `shopping`／`range`／`drag`／`transfer` を実行しない。`npm run test:browser:functional` で既存の一般機能ブラウザテストを実行し、型チェック・Lint・単体テスト・ビルド・PWA・アクセシビリティ確認を維持する。`test:browser:pr` も同じ機能テストである。
- 実装完了のたびに性能測定を必須とはしない。必要と判断したときに、GitHub Actionsの `Shopping and D&D performance (manual)` または `npm run test:browser:completion` を手動で実行する。測定しなかった場合は性能未確認とし、通常CI通過を性能合格へ読み替えない。
- 手動測定は既存の一般機能＋性能4群・全144ケース・`completion`各10回を使用する。shopping65／100msと対象3群160／160ms、全操作・終了点・fixture・ウォームアップ・保存整合性・性能retry 0を維持する。性能判定・前後比較を行うときの証拠条件は緩和しない。
- 通常CIは機能テストの成果物だけを保存し、性能用canonical `run-result.json` は手動測定で生成・保存する。過去のraw・当初合否・元artifact・中断run・各2回の `pr` profile定義を保持する。DOM走査停止の原因は未解消として扱う。
- 本節は、以前のPR・main・毎回の実装完了で性能測定を必須とする実行要件を上書きする。Foundationの物理性能30サンプルの別契約と既存の専用workflowは変更しない。

## 候補列へ戻すドラッグの保存順の検証を変更（2026-12-02 ユーザー指定）

- 実行列から候補列へドラッグで戻すとき、落とした位置で候補列の内部順（品目リストの保存順）を決める動作を廃止する。保存順はボタンで戻す場合と同じにする。候補列の表示順（ブロック→番号）は変わらない。
- 性能試験群 `transfer` のうち「実行列→候補列」方向の保存順の期待値だけを、新しい保存順へ改める。本節は、以前の各節の「保存の整合性検証は変更しない」のうち、この期待値の部分だけを上書きする。
- 性能証拠の検証スクリプト（`scripts/verify-shopping-performance-evidence.mjs`）は、「実行列→候補列」方向の保存順について、新しい契約 `candidate-stored-slot-and-default-display` を受け付ける。過去の証拠を検証できるよう、旧契約 `candidate-raw-boundary-and-default-display` も従来の規則のまま受け付ける。
- 対象条件（transfer100）、fixture、操作、ジェスチャー、ウォームアップ、終了点、時間基準（160／160ms）、サンプル数、retry 0、保存の原子性の検証は変更しない。
- 過去のraw・当初合否・元artifactは保持する。変更前の記録を変更後の合格証拠へ読み替えない。変更後の性能は、手動測定を行うまで性能未確認とする。

## drag の rejected の準備で補正スクロールが落ち着くのを待つ（2026-12-02 ユーザー指定）

- 性能試験群 `drag` の `rejected` の場面（grouping OFF の条件）では、準備の hover（拒否される位置への最初の hover）で発生する、正しい挿入先への補正スクロールが落ち着くのを待ってから、測定前の描画の状態を記録する。待つ間に入力・スクロールは追加しない。本節は、以前の各節の「ウォームアップ・ジェスチャーは変更しない」のうち、この準備の待ちの部分だけを上書きする。
- 理由：補正スクロールは非同期で、測定前の状態の記録より後に終わると、末尾付近の行が測定中に初めて描かれ、局所性の期待（測定中の新規マウントなし）に間欠的に違反していた。段階1より前のコミットでも起きていた（計画書 `docs/cross-feature-consistency-audit-remediation-plan-20261201.md` の 9.12・9.13）。
- 待ちの条件：案内線が画面内に来るまで（最大60フレーム）、`window.scrollY` が3フレーム続けて変わらなくなるまで（最大60フレーム）、その後2フレーム。落ち着かない場合は試験の失敗とする。`ESP_EVIDENCE_PHASE` が `before` の場合は適用しない。
- 測定する操作（10回の往復）、入力の位置、時計、終了点、回数、時間基準（160／160ms）、局所性の期待、保存の検証、retry 0、対象条件（drag8）、fixture は変更しない。
- 計測器（`tests/browser/shopping-cross-column-drag.spec.ts`）の hash が変わる。過去のraw・当初合否・元artifactは保持し、変更前の記録を変更後の合格証拠へ読み替えない。変更後の性能は、手動測定を行うまで性能未確認とする。

## transfer の測定を2並列にする（2026-12-04 ユーザー指定・履歴。下の「1並列へ戻す」で上書き）

- 性能試験群 `transfer`（テストファイルが3つ）だけを、Playwright の2並列（`--workers=2`）で測定する。`shopping`／`range`／`drag` はテストファイルが1つで並列の差が出ないため、1並列のままとする。本節は、以前の各節の「測定条件は変更しない」のうち、`transfer` の並列数の部分だけを上書きする。
- 根拠：同じコミット・同じビルドの診断で、2並列は全100ケースが基準（160／160ms）を満たし、所要時間は約30分から約20分になった。同じケースどうしの1並列との差の平均は、中央値で+2～5ms、95%点で+4～11msで、2並列のほうが遅い傾向がある（計画書 `docs/save-latency-remediation-plan-20261203.md` の 19.4・19.5）。この差を承知のうえで採用する。診断は合格の証拠ではない。
- 対象条件（transfer100）、fixture、操作、ジェスチャー、ウォームアップ、終了点、時間基準（160／160ms）、回数（`completion` 各10回）、retry 0、保存の原子性・整合性の検証は変更しない。3並列以上は使わない。
- 並列数は、runner（`scripts/run-shopping-browser-evidence.mjs`）と `npm run test:shopping-transfer-rendering-performance:run` が指定する。測定の記録の `environment.workers` と `run-result.json` の `environment.workerCountByGroup` に実際の値を記録する。検証・比較のスクリプトは、`transfer` に限り1並列と2並列の記録を受け付ける（過去の1並列の記録を検証できるようにするため）。並列数が異なる記録どうしは、前後比較に使わない。
- GitHub Actions の手動測定も同じ runner を使うため、`transfer` は2並列になる。GitHub のマシンでの2並列は未確認である。
- 計測器（`transfer` の3つの spec）の hash が変わる。過去の1並列のraw・当初合否・元artifactと診断の記録は保持し、変更前の記録を変更後の合格証拠へ読み替えない。変更後の `transfer` の性能は、2並列の手動測定を行うまで性能未確認とする。

## 一般機能のブラウザテストを4並列にする（2026-12-04 ユーザー指定。transfer の並列数と GitHub 上の並列数は下の2節で上書き）

- 一般機能のブラウザテスト（性能4群と1,500品目の任意診断を除いたもの）は、Playwright の4並列（`--workers=4`）で実行する。対象は `npm run test:browser:functional`、`npm run test:browser:pr`、および runner（`npm run test:browser`／`npm run test:browser:completion`）の一般機能の部分である。GitHub の PR・main の通常CIと手動測定にも適用される。
- runner の一般機能の部分に限り、環境変数 `ESP_FUNCTIONAL_WORKERS`（1～99）で、その実行の並列数を変えられる。`test:browser:functional`／`test:browser:pr` は4で固定する。
- 根拠：この PC では、4並列・再試行2回（`CI=true`）で619件通過・失敗0件・再試行で通ったもの0件、約14分だった（1回。計画書 `docs/save-latency-remediation-plan-20261203.md` の 19.2）。既定の12並列・再試行なしでは、負荷で3件失敗した。GitHub のマシンでの4並列は未確認である。
- 再試行の回数（`CI` があれば2回、無ければ0回）、テストの対象と除外条件、性能4群の並列数（`shopping`／`range`／`drag` は1、`transfer` は2）と再試行なしは変更しない。`--workers` を付けないその他の Playwright の実行（アクセシビリティ確認など）と、Foundation の専用 workflow は変更しない。
- 一般機能の通過を、性能4群の合格へ読み替えない。

## transfer の測定を1並列へ戻す（2026-12-04 ユーザー指定・最新版）

- 性能試験群 `transfer` の測定を、1並列（`--workers=1`）へ戻す。性能4群は、すべて1並列・retry 0 で測定する。本節は、上記「transfer の測定を2並列にする」の並列数の部分を上書きする。一般機能のブラウザテストの4並列は変更しない。
- 理由：2並列での最初の手動測定（コミット `67143c3`）で、`transfer` の1ケース（500品目・touch・grouping on・light・候補列→実行列の描画フレーム）が95%点162.9msとなり、基準160.0msを超えて不合格だった。同じケースは、1並列の2回では95%点81～100ms、2並列の3回では102～163msだった（計画書 `docs/save-latency-remediation-plan-20261203.md` の 22章）。
- 検証・比較のスクリプトは、全群で1並列の記録だけを受け付ける。2並列で採取した記録は、合格の証拠にも前後比較にも使わない。
- 測定の記録の `environment.workers` へ実際の並列数を書くことと、`run-result.json` の `environment.workerCountByGroup` は残す。
- 2並列の不合格の記録（run `2026-12-03T18-13-08-167Z-8efb0e7b-615d-412c-b687-3ca7ec2e8aef`）と診断の記録は保持し、合格へ書き換えない。1並列へ戻した後の `transfer` の性能は、手動測定を行うまで性能未確認とする。過去の1並列の合格（コミット `d11e965`）は、計測器の hash が異なるため、変更後の合格証拠へ読み替えない。
- 対象条件（transfer100）、fixture、操作、終了点、時間基準（160／160ms）、回数、保存の検証は変更しない。

## GitHub 上の一般機能のブラウザテストは1並列とする（2026-12-04 ユーザー指定に基づく修正）

- GitHub Actions では、一般機能のブラウザテストを1並列で実行する。`quality.yml` は `npm run test:browser:functional -- --workers=1`、手動測定の workflow は `ESP_FUNCTIONAL_WORKERS: "1"` を指定する。本節は、上記「一般機能のブラウザテストを4並列にする」のうち、GitHub の通常CIと手動測定にも4並列を適用するとした部分だけを上書きする。
- 手元（GitHub Actions 以外）の4並列は変更しない。`npm run test:browser:functional`／`test:browser:pr` の `--workers=4` と、runner の既定の4も変更しない。
- 理由：PR（`blusalice3-foundation/event-shopping-planner-routeplanning#42`）の最初の4並列の実行で、時間切れにより1件が失敗し、2件が再試行で通過した（計画書 `docs/save-latency-remediation-plan-20261203.md` の 25章）。利用者の指示（2026-12-04）は、マージ前チェックを通せなかった場合は動作内容を変更せずに通るようにする、である。
- テストの内容・待ち時間・再試行の回数・対象と除外条件、製品のコードは変更しない。

## 5回の短縮測定の区分を追加（2026-12-08 ユーザー指定・履歴。完了判定の扱いは下の「5回の測定を標準の完了判定とする」で上書き）

- 性能4群 `shopping`／`range`／`drag`／`transfer` の手動測定に、各操作・指標5回の profile `short` を追加する。`ESP_PERFORMANCE_PROFILE=short`、runner の `--profile short`、または `npm run test:browser:short` で指定する。指定なしは `completion`（各10回）のままとする。本節は、以前の各節のうち、選べる profile が `pr`（各2回）と `completion`（各10回）の2つであるという部分だけを上書きする。
- `short` の合格は「短縮測定の合格」として記録し、実装完了判定の証拠にしない（`completionEligible: false`）。完了判定・変更前後比較には、引き続き `completion` 各10回の記録を使う。5回の記録を、10回・2回の記録と混ぜない。比較スクリプト（`scripts/compare-shopping-browser-evidence.mjs`）は `short` を受け付けない。
- 対象条件（shopping150／500品目16・range20・drag8・transfer100 の全144ケース）、全操作、時間基準（`shopping` は中央値65.0ms以下・95%点100ms以下、対象3群は160／160ms）、fixture、ウォームアップ、ジェスチャー、終了点、1並列、retry 0、保存の原子性・整合性の検証は変更しない。
- 95%点は、5回では5回のうちの最大値になる（10回では10回のうちの最大値）。回数が少ない分、まれに起きる遅れを拾いにくい。これを承知のうえで採用する。
- 区分の定義は `scripts/shopping-performance-sampling-profiles.mjs` に置く。`scripts/shopping-performance-evidence-contract.mjs` は、過去の基準変更（110ms→150ms・160ms）の再判定の検証が、このファイルの内容の一致（SHA-256）を前提にしているため変更しない。`pr`／`completion` の定義、基準識別子、`performance-samples-2026-10-26` は変更しない。`short` の `policyDate` は 2026-12-08 とする。
- 買い物操作の `short` では、記録の回答（2種類を交互に選ぶ）が、2回・10回と同じく2番目の選択肢で終わるよう、1回目を2番目の選択肢から始める。2回・10回の並びは変更しない。
- 計測器の hash が変わる（runner・検証スクリプト・spec の読み込み先、買い物操作の割り当て）。過去のraw・当初合否・元artifactは保持し、変更前の記録を変更後の合格証拠へ読み替えない。変更後の `completion` の性能は、`completion` の手動測定を行うまで性能未確認とする。
- GitHub Actions の手動測定の workflow は `completion` 固定のまま変更しない。

## 5回の測定を標準の完了判定とする（2026-12-08 ユーザー指定・最新版）

- 性能4群の実装完了判定は、`short`（各操作・指標5回）の手動測定を標準とする。`npm run test:browser:short` を使う。`short` の合格は、実装完了判定の証拠として使える（`completionEligible: true`）。本節は、上記「5回の短縮測定の区分を追加」のうち `short` の合格を実装完了判定の証拠にしないとした部分と、以前の各節のうち実装完了判定に `completion` 各10回の記録を求めた部分を上書きする。
- 理由：個人利用の範囲では5回で足りる、と利用者が判断した（2026-12-08）。5回は、10回より、まれに起きる遅れを拾いにくい（95%点は5回のうちの最大値になる）。これを承知のうえで採用する。
- `completion`（各10回）は残す。10回の合格も、引き続き実装完了判定の証拠として使える。操作の反応そのものを変えた修正の後や、5回の値が基準に近いときは、10回で測ることを検討する。
- 変更前後比較は、これまでどおり `completion` 各10回の記録どうしで行う。比較スクリプト（`scripts/compare-shopping-browser-evidence.mjs`）は `short` を受け付けない。5回・10回・2回の記録を混ぜない。
- runner と環境変数の指定なしの既定は `completion`（各10回）のまま変更しない。GitHub Actions の手動測定の workflow も `completion` 固定のまま変更しない。`pr`（各2回）の定義と、PR の通過を実装完了の証拠にしないことも変更しない。
- 対象条件（全144ケース）、全操作、時間基準（`shopping` は65／100ms、対象3群は160／160ms）、fixture、ウォームアップ、ジェスチャー、終了点、1並列、retry 0、保存の原子性・整合性の検証は変更しない。実装完了のたびに性能測定を必須とはしないことも変更しない。測定しなかった場合は、性能未確認とする。
- 定義の変更は、`scripts/shopping-performance-sampling-profiles.mjs` の `short` の `completionEligible`（`false`→`true`）と、買い物操作の割り当ての用途の名前（`short-completion`）だけである。回数、`policyDate`（2026-12-08）、基準は変更しない。
- 計測器の hash が変わる。変更前に `completionEligible: false` で採取した記録（run `2026-12-08T11-54-29-820Z-c959cac7-1eab-425c-8272-c1a11e79eb8a`、コミット `194d994`）は「短縮測定の合格」のまま保持し、実装完了判定の証拠へ読み替えない。現行の検証スクリプトは、この記録を `short` の記録として受け付けない（当時の検証は、コミット `194d994` のスクリプトで行える）。変更後の性能は、手動測定を行うまで性能未確認とする。

## 編集モードの計測器は、列ごとのスクロールを見る（2026-12-20 ユーザー指定）

- 編集モードは、実行列と候補列を、列ごとの入れ物の中でスクロールする作りへ変える（列の見出しは、いつも表示する）。編集モードでは、画面全体（window）はスクロールしない。実行モード・集中モード・地図は、変えない。計画と決定は `docs/edit-mode-column-scroll-plan-20261220.md`（`ECS-DEC-1`）。
- 性能試験群 `range`／`drag`／`transfer` の計測器（spec と helper）のうち、window のスクロールを見る・動かす所を、列の入れ物（`[data-list-scroll-container]`）を見る・動かすように改める。本節は、以前の各節の「fixture・操作・ジェスチャー・ウォームアップ・終了点・待ちの条件は変更しない」のうち、スクロールの対象（window から列の入れ物へ）の部分だけを上書きする。`shopping` は実行モード・集中モードだけを測るので、変えない。
- 改める所：`drag` は、測定の前に位置を先頭へ戻す所、準備で 200px 送る所、hover の前後で読むスクロールの位置、`rejected` の準備で補正スクロールが落ち着くのを待つ所（2026-12-02 の節。見る値を、`window.scrollY` から列の入れ物の `scrollTop` へ変える。フレーム数の条件は変えない）、補正スクロールの向きの確認と案内線が見える範囲、自動スクロールの確認。`range` は、行を見て回る走査と、行を画面へ出す準備。`transfer` は、自動スクロールの確認、画面の外にある行の準備、見えているかの判定、記録するスクロールの位置。記録の項目の名前（`scrollY` など）は変えず、入れる値を、列の入れ物の `scrollTop` にする。
- `transfer` の準備の送りをやめる（2026-12-20 ユーザー指定。`ECS-DEC-7`）：範囲の枠の準備で window を 180px 送る所と、`terminal` の準備で window を 100px へ送る所は、列の入れ物を送らず、先頭のままにする。本節は、以前の各節の「ウォームアップ・準備は変更しない」のうち、この2か所の送りだけを上書きする。理由：この送りは、列の見出しを画面の外へ出して、対象のカードを画面に収めるためのものだった。新しい作りでは、見出しは一覧の外にあり、対象のカードは列の先頭にあるので、送ると対象が列の上へ隠れ、16ケースが測れない。準備の後の確認（対象の3枚と操作が全部見えていること、落とす先に当たること）は変えない。範囲の枠の準備の記録は、`method` を `column-container-no-scroll-preclock`、`requestedDeltaY` を 0 とする。
- 測定する操作、時計、終了点、回数（`short` 各5回・`completion` 各10回）、時間基準（`shopping` は65／100ms、対象3群は160／160ms）、対象条件（全144ケース）、fixture の data、局所性の期待、保存の原子性・整合性の検証、1並列、retry 0 は変更しない。
- 計測器の hash が変わる。過去のraw・当初合否・元artifactは保持し、変更前の記録を変更後の合格証拠へ読み替えない。画面の作りが違うため、変更前の記録を、変更前後比較の「前」に使わない。変更後の性能は、手動測定を行うまで性能未確認とする。

## shopping の測定用の data で、1つの訪問先のアイテムを最大50にする（2026-12-21 ユーザー指定）

- 性能試験群 `shopping` の `concentrated=true` の条件（16条件のうちの8条件）で使う測定用の data（fixture）を変える。1つの訪問先（同じスペース）へ集めるアイテムの数を、「全体から10を引いた数」（150アイテムで140、500アイテムで490）から、50にする。残りのアイテムは、これまでの残りの10アイテムと同じく、1アイテムずつ別の訪問先にする。本節は、以前の各節の「fixture は変更しない」のうち、この数の部分だけを上書きする。
- 理由：1つの訪問先に140や490のアイテムがあることは、実際の運用では起きない。1つの訪問先のアイテムは、多くても50とする（利用者の判断。2026-12-21）。
- 同じ data を使う、1,500アイテムの任意診断（1,490から50へ）と、一般機能の試験「mode transitions … concentrated=true」（490から50へ）も、同じ数になる。
- 測る操作（集中モードの「戻る」は、50アイテムの訪問先へ戻る操作になる）、測定で押すアイテム（`perf-0`〜`perf-39`。どれも、50アイテムの訪問先の中にある）、入力、時計、終了点、ウォームアップ、回数（`short` 各5回・`completion` 各10回）、時間基準（65／100ms）、対象条件（shopping 150／500アイテム・16条件。全144ケース）、保存の原子性・整合性の検証、1並列、retry 0 は変更しない。`concentrated=false` の8条件と、`range`／`drag`／`transfer` は変更しない。
- 性能の測定が通らなくなる所：集中モードの「次へ進んだ後も、前の訪問先の行を保持して、戻るときの作り直しを減らす」作りは、80アイテム以上の訪問先だけで働く（`src/components/focus/FocusModePanels.tsx` の `PARKED_FOCUS_VISIT_MINIMUM_ITEM_COUNT`）。50アイテムの訪問先では働かないので、この作りの時間は、性能の測定の対象から外れる。作りそのものと、その機能の試験（`FocusModePanels.visitReuse.integration.test.tsx` など）は、取り除かない。
- 「画面の外のカードを後から描く」作りは、同じ日に、働く境を80アイテムから16アイテムへ下げた（同じ file の `DEFERRED_FOCUS_VISIT_MINIMUM_ITEM_COUNT`。利用者の「直す」の指定。2026-12-21）。50アイテムの訪問先でも働き、測定の対象に入る。下げる前は、50アイテムの訪問先へ「戻る」ときに、50枚のカードを一度に作っていた。
- 数の定義は `tests/browser/shopping-operation-sampling.ts` の `concentratedVisitItemCount` に置く。測定で押すアイテムが、この数の中に収まることを、`scripts/shopping-operation-sampling.test.mjs` で確かめる。
- 計測器と fixture の hash が変わる。過去のraw・当初合否・元artifactは保持し、変更前の記録（140／490 アイテムの訪問先）を変更後の合格証拠へ読み替えない。data が違うため、変更前の記録を、変更前後比較の「前」に使わない。変更後の性能は、手動測定を行うまで性能未確認とする。
- 経緯と測った値は `docs/execute-space-advance-scroll-plan-20261220.md`（17.7、17.9、17.10、17.11）。変更後の最初の合格の記録は、run `2026-12-21T01-57-41-787Z-adeacf17-0253-4870-b860-065d9ebf47d5`（`short`、コミット `776745d`）。

## 性能4群のアイテム数を固定する（2026-12-21 ユーザー指定）

- 性能試験群 `shopping`／`range`／`drag` で測る一覧のアイテム数を50に、`transfer` で測る一覧のアイテム数を100に固定する。150アイテムと500アイテムの条件は、測定から外す。本節は、以前の各節の「対象条件（shopping 150／500アイテム16条件・range20・drag8・transfer100 の全144ケース）は変更しない」「fixture は変更しない」のうち、アイテム数と、それで決まる件数の部分だけを上書きする。
- 件数：全104ケース（それより前は全144ケース）。主指標324・保存の補助38（それより前は530・46）。
  - `shopping` 8：50アイテム × `concentrated`（2通り）× 地図の表示（2通り）× PC／スマートフォン。各6操作。
  - `range` 8：50アイテム × 一覧の描き方（`auto`／`full`）× PC／スマートフォン × 範囲の長さ（`short` は3アイテム、`long` は全50アイテム）。
  - `drag` 4：50アイテム × マウス／指 × スペース別の表示（2通り）。
  - `transfer` 84：100アイテム。基本の移動32（軽い data 16、地図40,000マスと過去10,000アイテムを足した data 16）、込み入った移動40、移さずに終わる操作12。
- 同じ日に、利用者が決めた点：
  - `shopping` の `concentrated=true` の data は、50アイテムのうち40を1つの訪問先へ集め、残りの10は1アイテムずつ別の訪問先にする（「次へ」「戻る」を測るには、次の訪問先が要るため）。集中モードの「戻る」は、40アイテムの訪問先へ戻る操作になる。上の節の「1つの訪問先は最大50」は、60アイテム以上の一覧（1,500アイテムの任意診断、一般機能の試験）で、そのまま働く。
  - `range` の「スマートフォンの1列の一覧」（`virtual`）は、80行以上の一覧だけで働く作りなので、50アイテムでは測れない。この条件は、測定から外す。作りそのものと、その機能の試験（`@range-selection-regression`。150／500アイテム）は、取り除かない。
  - 150／500アイテムの測定は、任意診断としても残さない。1,500アイテムの `shopping` の任意診断（`npm run test:shopping-large-list-diagnostic:run`）は、残す。
- `transfer` の「画面の外」の場面の合流先は、列の最後のアイテムとする（500アイテムの一覧では249番、100アイテムの一覧では49番）。
- 測る操作、入力、時計、終了点、ウォームアップ、回数（`short` 各5回・`completion` 各10回）、時間基準（`shopping` は65／100ms、対象3群は160／160ms）、基準識別子、保存の原子性・整合性の検証、1並列、retry 0、地図40,000マスと過去10,000アイテムの負荷、製品のコードは変更しない。`shopping` の基準識別子 `shopping-operations-150-500-65-100-2026-10-25` は、時間基準が同じなので変えない（名前の 150-500 は、当時の対象を示す）。
- 測定の対象から外れるもの：150アイテム・500アイテムの一覧での速さ。80行以上の一覧だけで働く作り（`src/components/ShoppingList.tsx` の `VIRTUAL_LIST_MINIMUM_ROW_COUNT`）の時間も、測定の対象から外れる。32行以上で働く作り（同じ file の `RETAINED_VIEWPORT_MINIMUM_ROW_COUNT`）は、対象に残る。
- 件の一覧の定義は `scripts/shopping-performance-case-inventory.mjs` に置く。spec の側の数は `tests/browser/performance-item-counts.ts` に置き、2つが同じであることを `scripts/shopping-performance-case-inventory.test.mjs` で確かめる。`scripts/shopping-performance-evidence-contract.mjs` は、過去の基準変更の再判定の検証がこのファイルの内容の一致を前提にしているため変更しない（144件の一覧を持ったままになる。現行の検証・比較は、新しい一覧を使う）。
- 検証・比較のスクリプトは、新しい一覧の記録だけを受け付ける。144件の記録は、当時のコミット（`eb7b7d1`）のスクリプトで検証できる。短い確認（`npm run test:performance:quick`）の代表5ケースも、50／100アイテムの件へ改めた。
- 計測器と fixture の hash が変わる。過去のraw・当初合否・元artifactは保持し、変更前の記録（150／500アイテム・144件）を変更後の合格証拠へ読み替えない。一覧の大きさが違うため、変更前の記録を、変更前後比較の「前」に使わない。変更後の性能は、手動測定を行うまで性能未確認とする。
- 経緯と測った値は `docs/execute-space-advance-scroll-plan-20261220.md`（17.12）。変更後の最初の合格の記録は、run `2026-12-21T04-19-49-643Z-b84f6d99-ae53-4de3-a8a9-78b3d3aafefe`（`short`、コミット `4583636`）。

## 画面試験は、巡回のサマリーを自動で出さない設定で始める（2026-12-24 ユーザー指定）

- 実行モード・集中モードへ切り替えたときに、巡回のサマリー（残りの冊数・スペース数・必要な金額と、用意する紙幣・硬貨の枚数）のダイアログを前面に出す機能を足した。実装は `src/features/tour-summary/`（集計の定義は `domain/tourSummary.ts`、出す場面は `TourSummaryContext.tsx`）。利用者向けの説明は `README.md` の「巡回のサマリー」。
- 画面試験は、localStorage の `tourSummaryAutoShow` を `false` にして始める。設定は `playwright.config.ts`（`playwright.ios-compat.config.ts`・`playwright.map-pinch.config.ts` は、これを引き継ぐ）と `playwright.sharing.config.ts` の `storageState` に置く。理由：モードのボタンを押した直後に次の操作をする既存の試験（17ファイル）が、ダイアログで止まるため（利用者の判断。2026-12-24）。本節は、以前の各節の「fixture・ウォームアップ・準備は変更しない」のうち、この初めの設定の部分だけを上書きする。
- 性能試験群 `shopping` の計測器（`tests/browser/responsive-performance.spec.ts`。モードのボタンを押した直後に、測定の操作をする）も、この設定で測る。サマリーを出す時間・閉じる時間は、性能の測定の対象に入らない。`range`／`drag`／`transfer` は編集モードだけを測るので、サマリーは出ない。
- サマリーそのものの試験（`tests/browser/tour-summary.spec.ts`、`src/features/tour-summary/` の `*.test.ts(x)`）は、アプリの初めの設定（自動で出す）で確かめる。画面試験の中では、`test.use({ storageState: ... })` で、上の設定を外す。
- 新しい画面試験を足すとき：モードを切り替えた後にサマリーが出ることを前提にしない（出すなら、その試験の中で設定を外す）。`browser.newContext()` へ自分の `storageState` を渡す試験は、上の設定が外れるので、`tourSummaryAutoShow` を自分で入れる。
- 製品の側で変わった所：実行モードと集中モードのフッターの「残りの合計」が、押すとサマリーを開くボタンになった（見た目と並びは変えていない）。集中モードの再開の選択は、サマリーを閉じた後に出る。「残りの合計」の金額の定義は変えていない（限数の残りは、引継ぎ中のものだけを足す）。サマリーの「必要な金額」は限数の残りを常に足すので、限数のアイテムがあると、2つの金額は一致しない（利用者の決定。2026-12-24）。
- 測る操作、入力、時計、終了点、ウォームアップ、回数（`short` 各5回・`completion` 各10回）、時間基準（`shopping` は65／100ms、対象3群は160／160ms）、対象条件（全104ケース）、fixture の data、保存の原子性・整合性の検証、1並列、retry 0 は変更しない。
- 計測器の hash が変わる（`playwright.config.ts`）。過去のraw・当初合否・元artifactは保持し、変更前の記録を変更後の合格証拠へ読み替えない。変更後の性能は、手動測定を行うまで性能未確認とする。
- 変更後の最初の合格の記録は、run `2026-12-24T16-03-26-659Z-29bdabf4-c455-4346-9fc9-8c7178cfe24e`（`short`、コミット `d64cdcd`）。
