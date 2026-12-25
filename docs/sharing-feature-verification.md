# 共有・連携機能 検証計画

> 状態: Test plan（2026-12-10 改訂。M4までの実装と試験の状態は、2章に段階ごとに書いてある。M6で
> 足した試験と、gateの状態は、2026-12-14に書いた。2026-12-17に、別の端末での復旧（`sharing-fs-v2`）の
> 試験を6.2dに書いた）
>
> 2026-12-17に、memberによるitemの追加と、実行列のitemの受け渡し（`sharing-fs-v3`。**未実装**）の試験の
> 計画を、6.2eと6.2fに書いた。同じ日に、rulesとrulesの試験を作り（実行計画11章の段1）、追加の
> clientの土台と、そのunit、integration、emulatorの試験を作った（段2と、その続き。6.2e）。同じ日に、
> 追加の画面と、その試験（integration、2つのbrowser）を作った（段3。6.2e）。受け渡しは、同期の
> 土台の試験（段4）と、端末の実行列を変える口の試験（段5）を作った（6.2f）。受け渡しの画面の試験
> （段6から後）は、まだ無い。要件ごとの状態は、trace matrixの17章と18章にある
>
> 旧版向け文書にあった試験件数、PASS、端末実績、migration数、commit、remote反映は継承しない。
> 本書の初期状態はすべて`NOT RUN`または`NOT AVAILABLE`である。
>
> 2026-12-10の利用者決定（基盤をFirebaseへ変更、Google login必須など）を反映した。

## 1. 判定語

| 状態            | 意味                                                   |
| --------------- | ------------------------------------------------------ |
| `PASS`          | 対象commitと環境を特定でき、期待結果を満たす証跡がある |
| `FAIL`          | 実行したが期待結果を満たさない                         |
| `NOT RUN`       | 実行可能だが、このrelease候補では未実行                |
| `NOT AVAILABLE` | 実装またはtest基盤がまだ存在しない                     |
| `N/A`           | 対象外で、理由が記録されている                         |

共有機能のrelease判定では、古いcommit、別環境、旧版repoの`PASS`を流用しない。

## 2. 現行baseline

2026-12-10のsource確認の結果（M1に着手する前の状態。その後の状態は、下に段階ごとに書く）:

- 共有UI、Auth、Firestore接続、同期runtimeは未実装。
- Firebaseの設定、rules、emulatorの構成、rules試験は存在しない。
- IndexedDBはversion 11で、共有用のdatabaseとstoreはない。
- sharing用のE2E、複数client、offlineの試験はない。
- 既存の試験基盤として、Vitest（unit／integration／worker）、Playwrightのbrowser試験、
  accessibility確認（`npm run test:a11y`）、CSP・依存・architectureの検査がある。

実装とrelease試験はGit管理下のclean working treeで行う。

M1（2026-12-10。commit `b4088bb`）の後の状態:

- 共有database（`EventShoppingPlannerSharingDB` version 1）、room link、feature gate、tabのlock、
  編集不可の仕組み、共有の入口と状態を示す画面がある。既存databaseはversion 11のままである。
- 上の各項目の試験が、unitとintegrationにある（6.1のうちroom link、item ID、上限の検出。7章のうち
  共有databaseの項目。11章のうち、lockと編集不可の項目）。
- Auth、Firestore接続、同期runtime、Firebaseの設定、rules、emulatorの構成、rules試験、sharing用のE2E、
  複数clientの試験は、まだない。
- M1の時点で通った検査は、[実行計画](./sharing-feature-plan.md) 5.2の実施結果にある。性能は
  測定していない。release gateのG1は、release候補のcommitで改めて判定する（1章）。

M2の後の状態:

- rules、index定義、`sharingConfig/runtime`の初期値、emulatorの構成が`firebase/`にある。rulesの試験が
  `firebase/tests/`にあり、`npm run test:sharing-rules`で、emulatorに対して実行する（8章）。
- emulatorでの測定のscriptが`firebase/measure/`にある（`npm run measure:sharing-emulator`。15章）。
- 実際のFirestore（test用project）で行う確認は、主要な経路の83件を行った（8.5、8.6）。確認の後、
  test用projectのrulesは全拒否へ戻した。
- Auth、Firestore接続、同期runtime、sharing用のE2E、複数clientの試験は、まだない。clientの製品codeは
  M2では変えていない。

M3の後の状態:

- login、roomの作成、招待、参加、初期取得、roomとlocal eventの紐付け、退出と終了（最小限）、
  結び付けの解除がある。同期runtimeは、まだない。
- 試験は4種類ある。
  - unit: loginの往復、招待URL、文書の形、itemの共有field、紐付け候補、error、QR、room操作
    （memory上の作り物のserverを使う）、loginの間の控え、起動時のfragmentの読み取り。
  - integration: 共有の画面（作成、招待、参加、取り込み、再開、退出、終了、解除、logoutの後の表示）、
    event一覧の1行、起動時の動き。作り物のserverを使う。
  - emulator: clientのroom操作を、実際のrulesに対して動かす（`npm run test:sharing-client`。3章）。
  - browser: 2つ以上のbrowser（端末の代わり）で、loginから作成、招待、参加、取り込みまでを、
    emulatorと実際のrulesに対して動かす（`npm run test:sharing-browser`。3章、9章）。
- 作り物のserver（`src/test/sharingFakeServer.ts`）は、rulesと同じ場面で拒否を返すように作ってある。
  rulesそのものではない。rulesを変えたときは、作り物のserverと、emulatorの試験の両方を見直す。
- 実際のGoogle loginと、test用projectでの作成、参加、取り込み、退出、終了は、手動で1回通した
  （2026-12-12。結果は[実行計画](./sharing-feature-plan.md) 5.4）。実際のGoogle loginは、自動試験に
  入れない（browserの試験は、Googleのlogin画面を、試験の中の作り物に置き換える）。
- 画面の試験（integration）は、保存の関数を作り物にしている。共有の画面と、アプリ共通の保存の確認の
  重なりは、2つを並べた試験（`SharingPanel.integration.test.tsx`）と、browserの試験（実際の保存の
  確認が出る）で確かめる。
- 共有の画面の、名前、役割、構造（読み上げに渡る内容）は、画面の試験の中で、axeで検査する
  （`SharingFlows.integration.test.tsx`。13.1）。色のcontrastは、jsdomでは測れないので外している。
- M3の時点で通った検査は、[実行計画](./sharing-feature-plan.md) 5.4の実施結果にある。性能は
  測定していない。
- M4（同期）の試験は、同じ4種類へ足した（9章の「M4の時点」）。通った検査は、実行計画5.5の実装結果に
  ある。性能は測定していない。
- M4b（地図とroute）の試験は、同じ4種類とworkerへ足した（6.2bの表）。rulesとその試験は、M2のままで
  ある。通った検査は、実行計画5.5bの実施結果にある。性能は測定していない。
- M5（offlineとlifecycle）の試験は、同じ4種類へ足した（10章の「M5の時点」）。rulesとその試験は、
  M2のままである。通った検査は、実行計画5.6の実施記録にある。性能は測定していない。
- 別の端末での復旧（`sharing-fs-v2`。2026-12-17）の試験は、同じ4種類とrulesへ足した（6.2d）。rulesを
  変え、rulesの試験を足した（8章の表）。通った検査は、実行計画10.5にある。性能は測定していない。

## 3. 現行command

| Gate                      | command                                                                | 初期状態  |
| ------------------------- | ---------------------------------------------------------------------- | --------- |
| type                      | `npm run typecheck`                                                    | `NOT RUN` |
| lint                      | `npm run lint`                                                         | `NOT RUN` |
| format                    | `npm run format:check`                                                 | `NOT RUN` |
| 文字コード                | `npm run test:encoding`                                                | `NOT RUN` |
| unit／integration／worker | `npm run test:unit`、`npm run test:integration`、`npm run test:worker` | `NOT RUN` |
| production build          | `npm run build:release-a`                                              | `NOT RUN` |
| CSP                       | `npm run verify:csp-policy`                                            | `NOT RUN` |
| 依存                      | `npm run verify:dependency-usage`                                      | `NOT RUN` |
| architecture              | `npm run verify:architecture`                                          | `NOT RUN` |
| 外部serviceの設定         | `npm run verify:provider-policy`                                       | `NOT RUN` |
| 一般機能のbrowser試験     | `npm run test:browser:functional`                                      | `NOT RUN` |
| accessibility             | `npm run test:a11y`                                                    | `NOT RUN` |
| rules（emulator）         | `npm run test:sharing-rules`                                           | `NOT RUN` |
| room操作（emulator）      | `npm run test:sharing-client`                                          | `NOT RUN` |
| 共有のbrowser試験         | `npm run test:sharing-browser`                                         | `NOT RUN` |

M6の時点（2026-12-14）: 表のcommandは、すべて実行して通った。type、lint、format、文字コード、unit／
integration／worker、production build、CSP、依存、architecture、外部serviceの設定、一般機能のbrowser
試験、accessibilityは、commit `2725f1a`の、未commitの変更が無い作業ツリーで実行した。rules、room操作、
共有のbrowser試験は、同じ内容の、commitの前の作業ツリーで実行した。件数は、
[実行計画](./sharing-feature-plan.md) 5.7の実施記録にある。これは開発中の確認である。表の「初期状態」は、
release候補のcommitでの判定を書く欄なので、`NOT RUN`のままにしてある。

release候補は、その後、commit `19abf29`に改めた（4章）。`19abf29`では、下の`d983eb8`と同じcommandを
実行し、`npm run test:browser:functional`を含めて、すべて1回で通った。

最初のrelease候補（commit `d983eb8`。2026-12-15）: 未commitの変更が無い作業ツリーで、`npm run quality:local`
（type、lint、format、文字コード、unit／integration／worker、production build、CSP、依存、architecture、
外部serviceの設定を含む）、`npm run test:coverage`、`npm run test:sharing-rules`、
`npm run test:sharing-client`、`npm run test:a11y`、`npm run test:sharing-browser`が通った。
`npm run test:browser:functional`は、3回のうち、1回目は実行できず、2回目は1件が失敗し、3回目は通った
（4章。実行計画5.7の「release候補のcommitと、その上での検査」）。

commandを足すときは、`package.json`、tool設定、本書を同じ変更で更新する。

rulesの試験（`npm run test:sharing-rules`）の動き方:

- `scripts/sharing/run-firestore-emulator.mjs`が、Firebase CLI（`firebase-tools`。版は`package.json`で
  固定）の`emulators:exec`でFirestoreのemulatorを起動し、`firebase/tests/`の試験を`node --test`で
  順に実行して、emulatorを止める。
- project IDは`demo-esp-sharing`で固定する。`demo-`で始まるIDは、実際のprojectへつながらない。
  loginも、接続設定のfileも使わない。
- emulatorは`127.0.0.1`の8085番を使う（browserの試験で起動するAuthenticationのemulatorは9099番）。
- 試験fileを足したときは、`package.json`の`test:sharing-rules`へpathを書き足す（書き足さないと
  実行されない）。
- `quality`、`quality:local`、通常CI（`quality.yml`）には含めない（JDKが要るため）。rulesまたは
  `firebase/`を変えたときは、手元で実行する。
- GitHubでは、別のworkflow（`.github/workflows/sharing-rules.yml`）で実行する（2026-12-12決定）。
  `firebase/`、`scripts/sharing/`、`src/features/sharing/data/`、`src/features/sharing/domain/`、
  このworkflowのfileのどれかが変わったPRとmainへのpush、および手動実行のときだけ動く。JDK 21を
  入れて、rulesの試験とroom操作の試験（下）を実行する。GitHub上での動作は、まだ確かめていない
  （PRを作るか、mainへ入った後に手動実行するまで動かない）。

room操作の試験（`npm run test:sharing-client`。M3で追加）の動き方:

- 同じscriptでemulatorを起動し、`src/features/sharing/data/roomService.emulator.test.ts`をVitestで
  実行する。clientのroom操作（作成、再開、招待、参加、取得、退出、終了）を、`firebase/`の実際の
  rulesに対して動かす。loginは使わず、emulatorが受け付ける作り物のaccountを使う。
- このfileは、emulatorの場所を表す環境変数がないときは、全件をskipする。そのため、
  `npm run test:unit`では実行されない（skipとして数えられる）。
- rulesの試験と同じ理由で、`quality`、`quality:local`、通常CIには含めていない。room操作、rules、
  `firebase/`を変えたときは、手元で実行する。GitHubでは、rulesの試験と同じworkflowで実行する。
- M4で、同期の試験（`src/features/sharing/data/sharingSync.emulator.test.ts`）を同じcommandへ足した。
  itemのlistener、transaction、集計の読取を、実際のrulesに対して動かす。同期のsessionを2つ作り、
  収束することも確かめる。2つのfileは、同じemulatorのdataを試験ごとに消すので、1 fileずつ順に
  実行する（`--no-file-parallelism`）。
- M4bで、地図とrouteの試験（`src/features/sharing/data/sharingMapRouteSync.emulator.test.ts`）を同じ
  commandへ足した（3 fileになった）。地図の目録とpart、日ごとの設定、routeの読み書きと削除を、実際の
  rulesに対して動かす。
- M6で、同時に走らせて競合させる試験（`src/features/sharing/data/sharingRaces.emulator.test.ts`）を
  同じcommandへ足した（4 fileになった。8.4）。途中の結果（どちらが先に届いたか）は、
  `--silent=false --reporter=verbose`を付けて実行すると、`[races]`で始まる行に出る。

共有のbrowser試験（`npm run test:sharing-browser`。2026-12-12に追加）の動き方:

- `scripts/sharing/run-sharing-browser-tests.mjs`が、次の順に行う。
  1. 共有を有効にし、emulatorへつなぐbuildを作る。接続設定は作り物で、project IDは
     `demo-esp-sharing`である。
  2. FirestoreとAuthenticationのemulatorを起動し、Playwrightで`tests/sharing-browser/`の試験を
     実行する（設定は`playwright.sharing.config.ts`。previewは4174番。1並列、再試行なし）。
  3. `dist`を消す（emulatorへつなぐbuildを、次のpreviewや検査が拾わないようにするため）。
- emulatorへつなぐ切り替えは、buildの定数`VITE_SHARING_EMULATOR`である。`true`のbuildだけが、
  emulatorへつなぐfile（`src/features/sharing/data/firebaseEmulatorRuntime.ts`）を含む。
  - 通常のbuildと、共有を有効にしたbuildは、このfileを含まない（出力に、このfileのchunkも、
    emulatorのaddressもないことを確かめた）。
  - release buildの検証（`scripts/verify-release-a-build.mjs`）は、このfileのchunkがある出力を
    不合格にする。
  - 配布物を作る経路（`scripts/lib/artifact-builder-core.mjs`）と、Vercelのcommandへ渡す環境変数の
    一覧（`scripts/provider/vercel-command-environment.mjs`）は、この定数の名前を載せていない。
    前者は、載っていない`VITE_`の名前があると止まる。
- 1つのbrowser contextを、1台の端末として扱う（保存領域が別になる）。
- Googleのlogin画面は、試験が答える。appが送った`state`と`nonce`を入れた、署名のないID tokenを
  作って、appへ戻す。Authenticationのemulatorは、署名のないtokenを受け付ける。appの側の検査
  （`state`、`nonce`、`aud`、`iss`）は、実際と同じように働く。
- 試験の間、このPCの外への通信は、すべて止めている。
- previewが付けるCSPは、emulatorのaddressを許可していないので、この試験ではCSPを外している。CSPは、
  一般機能のbrowser試験と、HTTPSの配信先での確認（12.1）で確かめる。
- この試験では、Service Workerの登録を止めている（`playwright.sharing.config.ts`の
  `serviceWorkers: "block"`）。PWAとService Workerを通る動き（offlineでの起動、更新）は、この試験では
  確かめていない。
- 各試験の前に、emulatorのdataとaccountを消し、受付の設定（`sharingConfig/runtime`）を入れ直す。
- 試験fileは、`sharing-rooms.spec.ts`（作成、招待、参加）、`sharing-sync.spec.ts`（同期。M4で追加）、
  `sharing-maps-routes.spec.ts`（地図とroute。M4bで追加）、`sharing-offline-lifecycle.spec.ts`
  （offlineとlifecycle。M5で追加）、`sharing-blocked-startup.spec.ts`（起動を止めた画面でのfragmentの
  除去。M6で追加）である。端末を作る手順と、roomへ入る手順は、
  `sharingDevices.ts`にまとめた。地図とrouteの試験は、端末の保存領域（アプリのIndexedDB）と、
  emulatorの文書（管理用の読取）を直接読んで、内容を比べる。
- offlineの試験は、「通信が切れた」を、その端末（browser context）からemulatorへのrequestを止めて
  模擬する（FirestoreとAuthenticationの2つのaddress）。Service Workerを止めているので、browserを
  offlineにしたままでは再読み込みができないためである。再読み込みの間も、emulatorへのrequestは
  止めたままにする。outboxは、共有databaseの`sharingOutbox`を直接読んで確かめる。
- `quality`、`quality:local`、通常CI、rulesの試験のworkflowには含めていない。共有の画面、room操作、
  loginの往復、rulesを変えたときに、手元で実行する。JDKが要る（下）。

emulatorとrules試験に必要なもの:

- Java: 現在のFirebase CLI（15系）はJDK 21以上を求める。次の版（16）はJDK 25以上を求めると予告
  されており、起動のたびに警告が出る。開発機には、既定のJava（8）とは別にJDK 21がある。通常CIには
  入れていない。rulesの試験のworkflowだけが、JDK 21を入れる。
- JDKは、環境変数`ESP_SHARING_JAVA_HOME`、`JAVA_HOME`、`PATH`の`java`の順に探し、21以上の最初の
  ものを使う。見つからないときは、見つけた版を示して止まる。
- rules試験の部品（`@firebase/rules-unit-testing` 6系）は、Node 24.12以上と`firebase` 13系を求める。
  このrepositoryのNodeの版は条件を満たす。
- Firebase CLIの版を固定する。版を上げるときは、求められるJavaの版を先に確かめる。

M0でemulatorを使って確かめたrulesの下書きは、M2で、repositoryのrulesと試験へ置き換えた
（[protocol](./sharing-feature-protocol.md) 6.3）。

## 4. release gate

| Gate | 内容                                                      | 初期状態        |
| ---- | --------------------------------------------------------- | --------------- |
| G0   | 要件、未決事項、脅威、上限、対応browser、login方式の確定  | `NOT RUN`       |
| G1   | room link、共有database、feature OFF回帰                  | `NOT AVAILABLE` |
| G2   | rules、状態遷移、先着、やり直し、上限のserver contract    | `NOT AVAILABLE` |
| G3   | login、room作成、参加、初期取得、online同期               | `NOT AVAILABLE` |
| G4   | offline、複数tab、lifecycle、fallback                     | `NOT AVAILABLE` |
| G5   | browser、PWA、accessibility、security、性能               | `NOT AVAILABLE` |
| G6   | test用projectでの実利用、停止手順、rollback、無料枠の実測 | `NOT AVAILABLE` |

G0から順に満たす。後続gateの一部が動いても、前段のdata lossやsecurity gateを省略しない。

M6の時点の状態（2026-12-14。M6の「承認が要らない作業」が済んだところ。G2〜G6の欄には、
2026-12-15にtest用projectで行った確認（3人の実利用、対象browserと実際の端末、停止手順のrehearsal）を
足した）:

この表は、release候補を決める前の、開発中の確認の記録である（開発中の確認は、release gateの`PASS`には
数えない）。実装と試験がそろったgateは、`NOT AVAILABLE`から`NOT RUN`へ改めた。release候補での判定は、
この表の下の「release候補での判定」に書く。

| Gate | 状態      | 開発中に確かめたこと                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 残っていること                                                                                                                                                                                                                                                                 |
| ---- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G0   | `NOT RUN` | 要件、login方式、基盤は決まっている（実行計画8.1）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 上限値と無料枠の実測（実行計画8.2）。対応browserは「仮」のまま（12章）                                                                                                                                                                                                         |
| G1   | `NOT RUN` | unit、integration、一般機能のbrowser試験（共有OFF）が、`2725f1a`で通った。共有OFFのbuildの性能は、`2725f1a`で、各5回の測定が1回合格した（その前の1回は、起動の失敗で不合格）                                                                                                                                                                                                                                                                                                                                                                                                                         | release候補での判定                                                                                                                                                                                                                                                            |
| G2   | `NOT RUN` | rulesの試験（201件）が、emulatorで通った。同時に走らせる試験を足した（8.4）。2026-12-15に、test用projectへrulesとindexをdeployし、作成、参加、購入の記録、価格、数量、route、退出、終了が受け付けられることを、3人の実利用で確かめた（実行計画5.7）                                                                                                                                                                                                                                                                                                                                                  | 実際のFirestoreで、拒否されるべき操作が拒否されること（今のcommitでは、確かめていない。2026-12-11の83件は、当時のrulesでの確認である）。8.4で見つけた点は、利用者の決定で直した（実行計画5.7）。確認の後、rulesは全拒否へ戻した（2026-12-15。同日の2回目の確認の後も、戻した） |
| G3   | `NOT RUN` | 作成、参加、初期取得、同期が、emulatorとE2Eで通った。実際のGoogle loginとtest用projectでは、2026-12-12と2026-12-13に、当時のcommitで手動で通した。2026-12-15に、commit `d4471f9`のbuildで、実際のGoogle loginとtest用projectで、3人の作成、参加、取り込み、同期、再読み込み、退出、終了を通した。同日に、HTTPSの配信先とcommit `2361f33`のbuildで、memberを外す操作、招待の作り直し、外されたmemberの参加のし直しも通した（実行計画5.7）                                                                                                                                                             | 5人での確認。招待の停止、hostの品目の追加と削除、地図の入れ替え。release候補での判定                                                                                                                                                                                           |
| G4   | `NOT RUN` | offline、複数tab、lifecycleが、unit、integration、emulator、E2Eで通った。2026-12-15に、Androidの端末で、機内モードでの操作と復帰、別のappからの復帰、installした画面を見た（利用者の報告。実行計画5.7）                                                                                                                                                                                                                                                                                                                                                                                              | 端末のsleep、長い時間の切断、5人での確認。release候補での判定                                                                                                                                                                                                                  |
| G5   | `NOT RUN` | accessibilityの自動検査、buildの出力の走査、CSPの検査、共有中のService Worker更新（emulator）。共有を有効にしたbuild（roomには入らない）の性能は、`ec50cd5`で、各5回の測定が1回合格した（その前の1回は、作業ツリーのpathの長さによる失敗で不合格。実行計画5.7）。2026-12-15に、HTTPSの配信先で、desktop Chrome、desktop Edge、Android Chrome、Androidのinstallした画面を、12章の項目で見た（不具合を1件直した。実行計画5.7）                                                                                                                                                                         | roomに入った状態の性能（性能未確認）。実際の配信先の`index.html`の`Cache-Control`（実行計画5.7の判断6）。release候補での判定                                                                                                                                                   |
| G6   | `NOT RUN` | 手順は、運用計画にある（停止、rollback、期限切れroomの削除）。read／writeの回数は、emulatorで測った（運用計画8.6）。2026-12-15に、test用projectで、3人・300商品・12分の実利用を行い、consoleの使用量を読んだ（read 1,540、write 379、片付けを含めたdelete 364。emulatorの見積もりの数え方と食い違わなかった。運用計画8.6）。同日に、test用projectで、server gateの開閉、全拒否のrulesへの切替と復帰、共有OFFのbuildの配信、共有ONのbuildへの戻しを、3人のroomでrehearsalした（16章。実行計画5.7）。その確認とrehearsalと片付けの分の使用量は、read 3,422、write 828、delete 364だった（運用計画8.6） | 5人での実利用と、1日を通した利用での使用量。rehearsalで見つけた全拒否の間の表示を直した後の、実際のprojectでの確認（実行計画5.7の判断4）。16章の、行っていない項目。release候補での判定                                                                                        |

release候補での判定（2026-12-15。release候補は、commit `d983eb8`。環境は、開発機、Firebaseの
emulator、emulatorにつないだChromium。productionは、使っていない。記録は、実行計画5.7の「release
候補のcommitと、その上での検査」）:

状態の付け方: gateの内容のすべてを、release候補で実行し、通ったときだけ、`PASS`と書く。一部だけを
release候補で実行して通ったgateは、`NOT RUN`のままにして、通った分を、右の欄に書く。実行して
通らなかったものがあるgateは、`FAIL`と書く。`PASS`と書いたgateは、無い。

| Gate | 状態      | release候補で実行して、通ったもの                                                                                                                                                                                        | release候補で通らなかったもの、実行していないもの                                                                                                                                                                                                                                                                                                                                      |
| ---- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G0   | `NOT RUN` | （文書の確定なので、実行するものは無い）                                                                                                                                                                                 | 上限値と、対応browserの確定（利用者の判断。実測値は、運用計画8.6と、実行計画5.7にある。対応browserは「仮」のまま）                                                                                                                                                                                                                                                                     |
| G1   | `FAIL`    | `npm run quality:local`（unit 4,105件、integration 1,571件、worker 307件。room link、共有database、gate OFFの試験を含む）。`npm run test:coverage`。一般機能のbrowser試験（共有OFFのbuild）の3回目（626件通過、失敗0件） | 一般機能のbrowser試験の2回目で、1件が失敗した（最初の起動が、復旧の画面になった。試験の本体には、進んでいない。3回目は通った）。1回目は、portの取り合いで、実行できなかった。3回目の通過で、2回目の失敗を取り消さない。この失敗を、G1の判定でどう扱うかは、利用者の判断を待つ。共有OFFのbuildの性能は、release候補では測っていない（性能未確認。`2725f1a`の各5回の合格は、流用しない） |
| G2   | `NOT RUN` | rulesの試験201件（emulator）。emulatorにつなぐclientの試験40件（同時に走らせる試験を含む）                                                                                                                               | 実際のFirestoreで、拒否されるべき操作が拒否されること                                                                                                                                                                                                                                                                                                                                  |
| G3   | `NOT RUN` | 作成、参加、初期取得、同期のunit、integration、emulatorの試験と、共有のbrowser試験21件（emulator）                                                                                                                       | 実際のGoogle loginとtest用projectでの確認（`d4471f9`と`2361f33`のbuildで行った。release候補のbuildでは、行っていない）。5人での確認                                                                                                                                                                                                                                                    |
| G4   | `NOT RUN` | offline、複数tab、lifecycleのunit、integration、emulatorの試験と、共有のbrowser試験                                                                                                                                      | 実際の端末での確認（`2c2501d`と`2361f33`のbuildで行った。release候補のbuildでは、行っていない）。端末のsleep、長い時間の切断                                                                                                                                                                                                                                                           |
| G5   | `NOT RUN` | `npm run test:a11y` 2件。共有のbrowser試験の中のaxeの検査。buildの出力の検証とCSPの検査（`quality:local`の中）                                                                                                           | 対象browserと実際の端末での確認（`2c2501d`と`2361f33`のbuildで行った）。実際の接続設定で作ったrelease候補のbuildの走査。性能（性能未確認。`ec50cd5`の各5回の合格は、流用しない。roomに入った状態は、どのcommitでも測っていない）                                                                                                                                                       |
| G6   | `NOT RUN` | （自動試験の対象ではない）                                                                                                                                                                                               | test用projectでの実利用、停止手順、rollback、無料枠の実測（`d4471f9`、`2c2501d`、`2361f33`のbuildで行った。release候補のbuildでは、行っていない）。全拒否の間の表示を直した後の、実際のprojectでの確認。16章の、行っていない項目                                                                                                                                                       |

test用projectでの確認に使ったbuild（`2361f33`）から、release候補（`d983eb8`）までに変わった製品のcodeは、
止まった理由を調べる処理（`sharingSync.ts`と`roomService.ts`。全拒否の間の表示の修正）だけである。
1章の決まり（古いcommitの`PASS`を流用しない）に従い、手動の確認の結果は、release候補の`PASS`には
数えていない。数えるかどうか、release候補のbuildで手動の確認をやり直すかどうかは、利用者の判断である。

release候補を改めた後の判定（2026-12-15。利用者の決定で、起動の修正とService Workerの修正を取り込み、
release候補を、commit `19abf29`に改めた。上の`d983eb8`の表は、当時の判定として残す。環境と、状態の
付け方は、上と同じ。記録は、実行計画5.7の「2つの修正の取り込みと、新しいrelease候補」）:

`19abf29`では、実行した検査は、すべて1回で通った（`npm run quality:local`、`npm run test:coverage`、
`npm run test:sharing-rules`、`npm run test:sharing-client`、`npm run test:browser:functional`、
`npm run test:a11y`、`npm run test:sharing-browser`）。その前の候補`a27c8a9`（2つの修正をmergeした
commit）は、`quality:local`の中の依存の検査が失敗し、不合格だった。`19abf29`は、その原因（取り込んだ
試験の1行）を直したcommitである。`PASS`と書いたgateは、無い。`FAIL`と書いたgateも、無い。

| Gate | 状態      | `19abf29`で実行して、通ったもの                                                                                                                                                                                                 | `19abf29`で実行していないもの                                                                                                                                                                                                                                                                                                                           |
| ---- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G0   | `NOT RUN` | （文書の確定なので、実行するものは無い）                                                                                                                                                                                        | 上限値と、対応browserの確定（利用者の判断）                                                                                                                                                                                                                                                                                                             |
| G1   | `NOT RUN` | `npm run quality:local`（unit 4,113件、integration 1,571件、worker 309件。room link、共有database、gate OFFの試験を含む）。`npm run test:coverage`。一般機能のbrowser試験（共有OFFのbuild。628件通過、skip 54件、失敗0件。1回） | 手動の確認（trace matrixの`M-FLG-001`、`M-LOC-001`。gate OFFとONのbuildでの、既存の操作とXLSXの出し入れ）。共有OFFのbuildで、共有の表示と通信が無いことは、`0b6cb97`のbuildで見た（rehearsalのR4）が、`19abf29`のbuildでは見ていない。起動の修正の後、起動の失敗は出ていないが、流したのは`a27c8a9`と`19abf29`の各1回で、出なくなったことの証明ではない |
| G2   | `NOT RUN` | rulesの試験201件（emulator）。emulatorにつなぐclientの試験40件                                                                                                                                                                  | 実際のFirestoreで、拒否されるべき操作が拒否されること                                                                                                                                                                                                                                                                                                   |
| G3   | `NOT RUN` | 作成、参加、初期取得、同期のunit、integration、emulatorの試験と、共有のbrowser試験21件（emulator）                                                                                                                              | 実際のGoogle loginとtest用projectでの確認（`2361f33`までのbuildで行った）。5人での確認                                                                                                                                                                                                                                                                  |
| G4   | `NOT RUN` | offline、複数tab、lifecycleのunit、integration、emulatorの試験と、共有のbrowser試験                                                                                                                                             | 実際の端末での確認（`2361f33`までのbuildで行った）。端末のsleep、長い時間の切断                                                                                                                                                                                                                                                                         |
| G5   | `NOT RUN` | `npm run test:a11y` 2件。共有のbrowser試験の中のaxeの検査。buildの出力の検証とCSPの検査。HTTP cacheが古いfileを持つ状態でのService Workerの更新の試験（`pwa-update-http-cache.spec.ts`。一般機能のbrowser試験の中）             | 対象browserと実際の端末での確認（`2361f33`までのbuildで行った）。実際の配信先での、Service Workerの更新（修正の後は、見ていない）。実際の接続設定で作った`19abf29`のbuildの走査。性能（性能未確認。`2725f1a`と`ec50cd5`の各5回の合格は、流用しない。起動の処理とService Workerのinstallを変えた後は、測っていない）                                     |
| G6   | `NOT RUN` | （自動試験の対象ではない）                                                                                                                                                                                                      | test用projectでの実利用、停止手順、rollback、無料枠の実測（`2361f33`までのbuildで行った）。全拒否の間の表示を直した後の、実際のprojectでの確認。16章の、行っていない項目                                                                                                                                                                                |

test用projectでの確認に使ったbuild（`2361f33`）から、`19abf29`までに変わった製品のcodeは、3つである:
止まった理由を調べる処理（全拒否の間の表示）、最初の起動の通信のやり直し
（`src/pwa/recovery/outerRecoveryAgent.ts`）、Service Workerのinstallの取り方（`src/sw.ts`）。後の2つは、
共有を使わない利用にも関わる。手動の確認を、`19abf29`のbuildでやり直すかどうかは、利用者の判断である。

release候補のbuildでの短い確認の後の判定（2026-12-15。利用者の決定で、`19abf29`のbuildを、test用projectと
HTTPSの配信先で、3人で短く確かめた。上の2つの表は、当時の判定として残す。状態の付け方は、上と同じ。
記録は、`artifacts/sharing-m6-recheck-20261215/README.md`と、実行計画5.7の「release候補のbuildでの、
短い確認」）:

確認は、どれも期待どおりで、失敗は無かった。ただし、どのgateも、内容の一部だけを確かめたものなので、
`PASS`と書いたgateは、無い。`FAIL`と書いたgateも、無い。hostのdesktop Chromeは、Claudeが操作して
見た。desktop EdgeとAndroidのChromeは、利用者の報告である。全拒否の間の表示は、`a9719a0`のbuild
（更新を確かめるための、番号だけが違うbuild。製品のcodeは、`19abf29`と同じ）で見た。

| Gate | 状態      | 短い確認で、通ったもの（自動試験の分は、上の表）                                                                                                                                                                      | release候補で実行していないもの                                                                                                                                          |
| ---- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G0   | `NOT RUN` | （文書の確定なので、実行するものは無い）                                                                                                                                                                              | 上限値と、対応browserの確定（利用者の判断）                                                                                                                              |
| G1   | `NOT RUN` | 2回の更新と、開き直しの後に、appが起動した（3台）。起動の失敗は、出ていない                                                                                                                                           | 手動の確認（`M-FLG-001`、`M-LOC-001`）。共有OFFのbuildの確認。共有OFFのbuildの性能（性能未確認）                                                                         |
| G2   | `NOT RUN` | 実際のFirestoreで、作成、参加、購入の記録、退出、終了が受け付けられた。全拒否のrulesの間は、送受信が止まった                                                                                                          | 実際のFirestoreで、拒否されるべき操作が、1つずつ拒否されること                                                                                                           |
| G3   | `NOT RUN` | 実際のGoogle loginとtest用projectで、3人の作成、招待からの参加、取り込み、同期、退出、終了                                                                                                                            | 5人での確認。memberを外す操作、招待の作り直しと停止、価格と数量とroute、hostの品目の追加と削除、地図の入れ替え                                                           |
| G4   | `NOT RUN` | 止めている間の変更が端末に残り、再開の後に送られた（3台）。更新と開き直しの後も、loginと「共有中」が残った（3台）                                                                                                     | 機内モード、別のappからの復帰、installした画面、端末のsleep、長い時間の切断、複数tab（実際の端末では、`2361f33`までのbuildで見た）                                       |
| G5   | `NOT RUN` | 実際の配信先（`index.html`が`max-age=3600`）での、1時間以内の2回のService Workerの更新（Chromeは、cacheの中身まで見た。EdgeとAndroidは、起動したことの報告）。実際の接続設定で作った`19abf29`と`a9719a0`のbuildの走査 | 12章の項目の全部（狭い幅、keyboard、cache clearなど。`2361f33`までのbuildで見た）。性能（性能未確認。起動の処理とService Workerのinstallを変えた後は、測っていない）     |
| G6   | `NOT RUN` | test用projectでの、3人・約20分の利用。全拒否のrulesへの切替と復帰（表示を直した後の確認を含む）。終了の後のmemberの表示。片付け                                                                                       | 受付設定の切替、共有OFFのbuildの配信と戻し（`2361f33`のbuildで行った）。5人、1日を通した利用、無料枠の実測（今回の分の使用量は、聞いていない）。16章の、行っていない項目 |

G0の未決事項の確定（2026-12-15。上の表の後。利用者の決定）: 未決だった6件（商品上限、正式browser、
Firestoreのregion、地図の上限、hallへの手動割り当て、routeの送信の間隔）を、仮置きの値のまま確定した
（要件定義8.2、実行計画5.7の「G0の未決事項の確定」）。地図の上限は、実際の地図と15万マスの地図で
測ってから確定した（6.2b）。G0で確定する事項は、これで、すべて確定した。ただし、確定の根拠のうち、
測っていないものが残っている（15章の「上限の確定」。5人・1日の利用の実際のFirestoreでの値、低速回線と
low-end Androidでの初回join、desktopのbrowserの幅を狭めた表示、など）。これを残したままG0を`PASS`と
書くかどうかは、利用者の判断を待つ。それまで、G0の状態は、`NOT RUN`のままにする。

決定（2026-12-15、利用者）: G0は、`PASS`と書く。測っていないものが残ることを承知のうえでの判断である。
G0は、文書の確定のgateなので、対象は、確定を記録したcommit（`ef26916`。要件定義8.2、実行計画8.2と5.7、
本書の12章と15章）である。環境は、無い（実行する検査が無い）。上の3つの表のG0の欄（`NOT RUN`）は、
当時の判定として残す。

今の状態（2026-12-16。release候補は、commit `19abf29`。G3〜G6の行は、2026-12-16のtest用projectでの
確認の後に、gateごとに分けた。それまでは、4つをまとめて`NOT RUN`と書いていた。G1の行は、同じ日の
性能の測定の1回目で、一般機能のbrowser試験が3件失敗した後に、`PASS`から`FAIL`へ改め、2回目が全部
通った後に、利用者の決定で、`PASS`へ戻した。下の「性能の測定の1回目」と「2回目」）:

| Gate | 状態      | 根拠                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G0   | `PASS`    | 未決だった6件が確定した（利用者の決定）。測っていないものは、15章の「上限の確定」に書いた                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| G1   | `PASS`    | 利用者の決定（2026-12-16）で、`PASS`へ戻した。2026-12-16の性能の測定の1回目で、一般機能のbrowser試験（共有OFFのbuild）が、3件失敗した（起動の待ちの時間切れ。開発機の全体が遅くなっていた1分ほどの間に起きた。原因は、特定していない）。同じ条件の2回目は、全部通った（628件）。1回目の失敗の記録は、残してある（下の「性能の測定の1回目」と「2回目」）。自動の検査は、2026-12-15にも、`19abf29`で通っている（一般機能のbrowser試験は、628件通過）。残っていた手動の確認（`M-FLG-001`、`M-LOC-001`）も、`19abf29`のbuildで行い、期待どおりだった。見つけた点は、直さずに記録する（利用者の決定。下の「G1の残りの手動の確認」）      |
| G2   | `PASS`    | 自動の検査（rulesの試験201件、emulatorにつなぐclientの試験40件）は、`19abf29`で通っている。残っていた、実際のFirestoreでの83件の照合も、`19abf29`のrulesで行い、83件すべてがemulatorと同じ結果だった（下の「G2の、実際のFirestoreでの照合」）                                                                                                                                                                                                                                                                                                                                                                                       |
| G3   | `NOT RUN` | 3人で行える項目は、`19abf29`のbuildと、実際のGoogle login、test用projectで行い、期待どおりだった。5人での確認を、行っていない（利用者の決定。下の「G3〜G6の、test用projectでの確認」）                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| G4   | `PASS`    | 自動の検査は、`19abf29`で通っている。残っていた、実際の端末での確認（機内モード、別のappからの復帰、sleep、長めの切断、installした画面とtabの組み合わせ）も、`19abf29`のbuildで行い、期待どおりだった。複数tabで気づいた点は、直さずに記録する（利用者の決定。上の「G2〜G6の、手元だけでできる確認」）。含まれないものは、下の「G3〜G6の、test用projectでの確認」に書いた                                                                                                                                                                                                                                                           |
| G5   | `NOT RUN` | 12章の項目の多くは、`19abf29`のbuildと、対象のbrowserと端末で行い、期待どおりだった。共有OFFのbuildの性能は、2026-12-16の測定の2回目で、各5回の測定に合格した（1回目は、一般機能の部分で止まり、性能4群は実行されなかった。下の「性能の測定の1回目」と「2回目」）。共有を有効にしたbuildと、共有中の性能は、未確認である。devtoolsでの確認（通信先、console、Cache Storage、保存場所、fragment）は、2026-12-16に行い、期待どおりだった。Androidでのkeyboardは、利用者の指定で、対象から外した。地図とrouteの画面のkeyboardだけでの操作など、行っていない項目が残る（下の「G3〜G6の、test用projectでの確認」と「devtoolsでの確認」） |
| G6   | `NOT RUN` | 受付設定の切替、共有OFFのbuildの配信と戻し、16章の3件は、`19abf29`のbuildで行った。5人、1日を通した利用、16章の残りを、行っていない。確認の後の使用量は、読んだ（3人・約2時間の確認を含む1日の枠の途中で、無料枠の2割に届かない。5人・1日の値は、測っていない。下の「devtoolsでの確認」）。期限切れroomの削除で、期待と違った点が1件ある（利用者の決定で、運用の手順で対処する。下の「G3〜G6の、test用projectでの確認」）                                                                                                                                                                                                           |

G1の残りの手動の確認（2026-12-15。上の表の根拠。記録は`artifacts/sharing-m6-g1-manual-20261215/README.md`、
実行計画5.7）:

- 対象と環境: commit `19abf29`の、共有OFFのbuildと共有ONのbuild（未commitの変更が無い一時作業ツリーで
  作った）。手元の`vite preview`。開発機のChromeと、アプリ内ブラウザ。作り物のdata。loginと、共有の
  画面を開く操作は、行っていない。
- 行って、期待どおりだったもの:
  - 共有OFFのbuild: 共有の入口、共有の語、共有のdatabaseが無い。Firebase、Googleへの通信が0件。backupの
    復元、購入状態と数量の変更、実行モード、再読み込みの後の保持、XLSXの取り込みと出力と取り込み直し、
    地図の表示、検索。
  - 共有ONのbuildを、共有を開かずに使う: Firebaseのchunkを読み込まない。Firebase、Googleへの通信が0件。
    loginの画面が出ない。backupの復元、購入状態と数量の変更、再読み込みの後の保持、XLSXの取り込みと出力、
    実行モード、地図の表示。
  - 共有ONから共有OFFへ戻す: 共有の入口が消え、eventと購入状態と数量が残る（Chrome。更新の適用の前の
    画面で見た）。更新の適用（アプリ内ブラウザ。dataなし）。
- 見つけた点（利用者の判断を待つ）: 同じcommitの、共有OFFのbuildと共有ONのbuildは、Service Workerの
  cacheの名前と、release identityのfileの名前が同じで、中身が違う。差し替えの後、新しいService Workerが
  installされた時点で、動いている古いService Workerのcacheが上書きされ、更新を適用する前から、画面が
  新しいbuildのものになる。見た範囲では、起動は止まらず、dataは残った。扱いの選択肢は、実行計画5.7に
  書いた。
- 行っていないもの: 性能（性能未確認。G5の内容）。EdgeとAndroidでの同じ確認。Chromeでの、更新の適用の
  後の状態（Chromeを操作する道具が、同じ画面をもう1つ開いたまま残したため、更新が適用されなかった。
  appの不具合ではない）。実際の配信先での、同じcommitのbuildどうしの差し替え。共有ONのbuildでの検索。
- 判定（記録した時点）: G1の内容のうち、release候補で実行していなかったものは、実行し、通った。見つけた
  点の扱いが決まるまで、`NOT RUN`のままにする。`FAIL`とは、書かない（期待した結果に反したものは、無い）。
- 決定（2026-12-15、利用者）: 見つけた点は、直さずに記録し、G1は`PASS`と書く。codeとbuildの仕組みは
  変えず、この動きを運用計画7.1へ書いた。G1の対象は、commit `19abf29`である。環境は、自動の検査が、
  開発機のunit／integration／worker、共有OFFのbuildでの一般機能のbrowser試験（上の2つ目の表）、手動の
  確認が、手元の配信と開発機のChrome、アプリ内ブラウザである。更新の案内が出ている間に、古いService
  Workerの下で新しいbuildの画面が動く状態は、手元の数回で見ただけで、実際の配信先、Edge、Android、
  roomに参加した後では、見ていない。共有OFFのbuildの性能は、測っていない（性能未確認。G5の内容）。

G2〜G6の、手元だけでできる確認（2026-12-15。上の表の根拠。記録は
`artifacts/sharing-m6-g2-g6-local-20261215/README.md`、実行計画5.7）:

- 対象と環境: commit `19abf29`の、emulator用の設定のbuild（共有ON。未commitの変更が無い一時作業ツリーで
  作った）。Firebaseのemulator、Playwrightのchromium、手元の`vite preview`。作り物のdata。test用projectと、
  実際のFirestoreには、触れていない。Google loginは、行っていない（emulatorのloginである）。実際の端末、
  Edge、Androidでは、見ていない。
- 行ったのは、G2〜G6の残りのうち、利用者の承認と操作が要らないものだけである。どれも期待どおりで、
  失敗は無かった。どのgateも、残りの一部だけなので、状態は、`NOT RUN`のままである。

| Gate | 状態      | 手元の確認で、通ったもの（emulatorとchromium）                                                                                                                                                    | release候補で実行していないもの（この確認の後）                                                                                                                                                                 |
| ---- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G2   | `NOT RUN` | 83件の照合の、emulatorの側（許可46、拒否37。想定と違うものは0件）                                                                                                                                 | 実際のFirestoreで、拒否されるべき操作が、1つずつ拒否されること（83件の、実際のFirestoreの側）                                                                                                                   |
| G3   | `NOT RUN` | （手元の確認は、無い。自動試験の分は、上の表）                                                                                                                                                    | 5人での確認。実際のGoogle loginとtest用projectでの、memberを外す操作、招待の作り直しと停止、価格と数量とroute、hostの品目の追加と削除、地図の入れ替え                                                           |
| G4   | `NOT RUN` | 1つの端末の2つのtab（担当でないtabの編集不可と理由、入力の拒否、担当のtabを閉じた後の引き継ぎ、再読み込みの後の同期）。気づいた点が1つある（下）                                                  | 機内モード、別のappからの復帰、installした画面、端末のsleep、長い時間の切断。実際の端末での複数tab（installした画面とtabの組み合わせを含む）                                                                    |
| G5   | `NOT RUN` | 共有中の、実際のService Workerを通した更新（3回）。狭い幅（320pxと375px。共有の画面の25の場面）。keyboardだけでの、login、作成、招待、退出、終了と、focusの位置。同期の状態が、語と記号で出ること | 12章の項目を、対象のbrowserと端末で（logoutと再login、QR、installした画面、縦横、background、offline、cache clear、端末での狭い幅とkeyboard）。地図とrouteの画面の、狭い幅とkeyboard。性能（性能未確認）        |
| G6   | `NOT RUN` | 終了の後の、memberの端末（停止の表示と案内、eventの変更、XLSXへの出力。16章の「explicit fallbackとXLSX退避」のうち、emulatorで見られる分）                                                        | 受付設定の切替、共有OFFのbuildの配信と戻し。5人、1日を通した利用、無料枠の実測。16章の、行っていない項目（rulesの修正のdeployと戻し、listener断からの収束、期限切れroomの削除、無料枠の超過の表示と回復、など） |

- 気づいた点（利用者の判断を待つ。11章の末尾に、詳しく書いた）: 担当でないtabが、古い表示のまま担当を
  引き継ぐと、再読み込みの前に、担当だったtabの変更が、「前回この端末で行い、まだ送っていない変更」
  として「要確認」に出る。何も選ばなければ、serverへは送られない。再読み込みすると、消える。
  「この端末の変更をもう一度送る」を選んだ場合は、試していない。codeも、仕様も、変えていない。
- 行っていないもの: 上の表の右の欄。性能（性能未確認）。
- 判定: G2〜G6は、`NOT RUN`のままにする。`FAIL`とは、書かない（期待した結果に反したものは、無い）。
- 決定（2026-12-15、利用者）: 気づいた点は、直さずに記録する。codeは変えず、この動きを、設計書11章と
  運用計画9章へ書いた。release候補は、`19abf29`のままである。gateの状態は、変わらない。

G2の、実際のFirestoreでの照合（2026-12-15〜16。上の「今の状態」の表の根拠。記録は
`artifacts/sharing-m6-g2-g6-test-project-20261215/README.md`、実行計画5.7）:

- 対象と環境: commit `19abf29`のrulesとindexを、利用者の承認を得て、test用projectへdeployした。確認用の
  page（`artifacts/sharing-m2-real-check-20261211/`。`19abf29`と同じ内容）を、開発機のChromeで開き、
  2つのGoogle account（hostと2人目。loginは利用者）で、段階A〜Dを実行した。pageの操作は、Claudeが
  行った。受付設定の文書の作成と、gateの切替は、利用者がconsoleで行った。
- 結果: 83件すべてが、`19abf29`でのemulatorの結果と同じだった（許可46件、拒否37件。段階Aが3件、Bが
  44件、Cが25件、Dが11件）。拒否されるべき37件は、どれも`permission-denied`で拒否された。確認が書いた
  作り物の文書は、段階Dで消した（品目は、消した後に0件と数えた）。
- 含まれないもの（emulatorの試験だけで確かめている）: 期限切れ、同時の参加、hostによるremove、招待の
  再発行、400件・500件のbatch、200件・300件のtransaction。
- 判定: G2の内容のうち、release候補で実行していなかったものは、これで実行し、通った。G2は、`PASS`と
  書く。対象は、commit `19abf29`である。環境は、自動の検査が、開発機とFirebaseのemulator、実際の
  Firestoreでの照合が、test用projectと開発機のChromeである。

G3〜G6の、test用projectでの確認（2026-12-16 00:12〜02:50。上の「今の状態」の表の根拠。記録は
`artifacts/sharing-m6-g2-g6-test-project-20261215/README.md`、実行計画5.7）:

- 対象と環境: commit `19abf29`のbuild（未commitの変更が無い一時作業ツリーで、test用projectの接続設定で
  作った。共有ONと、共有OFF）。test用projectのHostingのpreview channel（HTTPS）、実際のGoogle login
  （accountは3つ）、test用projectのFirestore（`19abf29`のrules）。3台: hostはdesktop Chromeで、Claudeが
  操作して画面を見た。member 1はdesktop Edge、member 2はAndroid（Chromeのtabと、installした画面）で、
  利用者が操作し、結果は利用者の回答による。hostへ届いた変更と通知は、Claudeが見た。dataは、作り物の
  event（300件、日が2つ、地図4枚）である。
- 人数と期間は、利用者の決定による（実行計画5.7）: 3人で行い、5人では行わない。1日を通した利用は
  行わない。無料枠の超過は、起こさない。

| Gate | 状態      | 行って、期待どおりだったもの                                                                                                                                                                                                                                                                            | release候補で実行していないもの、確かめていないこと                                                                                                                                                                                                                                                               |
| ---- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G3   | `NOT RUN` | login、作成（300件、地図4枚）、QRとURLからの参加、取り込み、購入の記録、価格、数量、route、hostの品目の追加と削除、地図の入れ替え、memberを外す操作、招待の作り直しと停止、新しい招待での参加し直し                                                                                                     | 5人での確認。memberの画面の文面の多く（聞いていない）。外したmemberが、1回目に参加者へ戻った経緯（どの招待で参加したか）                                                                                                                                                                                          |
| G4   | `PASS`    | Androidでの、機内モード、別のappからの復帰、sleep（2〜3分）、長めの切断（10分）、installした画面とChromeのtabの組み合わせ（tabがある間は編集できず、閉じると引き継ぐ）。切断の間の両方の側の変更が、戻した後に届く。受付を止めている間と、期限切れの後の変更が、端末に残る。期限切れの表示と案内（3台） | （含まれないもの）desktopのbrowserの2つのtabを、実際のprojectで（emulatorとchromiumでは、見た）。止まった後の、実際の端末でのXLSXへの出力（emulatorでは、見た）。10分より長い切断。memberの画面の文面（回答は、まとめて「全部期待どおり」）                                                                       |
| G5   | `NOT RUN` | 12章の項目のうち、loginとlogoutと再login（Edge）、QR（Android）、installした画面、縦と横、backgroundからの復帰、offline（Android）、cacheとstorageの消去の後の再login（Edge）、keyboardでの共有の画面の開閉（Edge）、狭い幅（Edgeの窓。共有、地図、回る順番）、Service Workerの更新（3台で2回）         | 性能（性能未確認）。Androidでのkeyboard。地図とrouteの画面の、keyboardだけでの操作。desktop Chromeでの、logoutと再login、cacheの消去。devtoolsでの、通信先、console、Cache Storage、保存場所の確認と、fragmentがaddressと履歴に残らないことの確認（`2361f33`までのbuildで見た。`19abf29`のbuildでは、見ていない） |
| G6   | `NOT RUN` | 3人・約2時間の利用。受付設定の3つの切替と戻し。共有OFFのbuildの配信と、共有ONへの戻し。16章のうち、rulesの修正のdeployと直前のrulesへの戻し、listener断からの収束、招待の作り直しとmemberのremove、outboxを残したままの停止、期限切れroomの、consoleでの削除（1回）                                     | 5人。1日を通した利用。無料枠の実測（確認の後の使用量は、まだ読んでいない）。16章の残り（無料枠の超過時の表示と回復、rulesの逸脱時の封じ込め、期限切れroomの削除の中断と再実行、実際の端末でのXLSX退避、所要時間の計測）。期待と違った点が1件ある（下）                                                            |

- 期待と違った点（利用者の判断を待つ。16章の末尾と、実行計画5.7に、詳しく書いた）: 運用者がconsoleで
  roomの文書を消すと、そのroomを作ったaccountは、appの「一覧から外す」で、そのroomを外せない（「この
  操作は許可されていません。」。見たのは1回）。運用者が、consoleで、そのaccountの文書の一覧を直すと、
  外せた。参加しただけのaccountは、外せた。codeも、rulesも、運用の文書も、変えていない。
  - 決定（2026-12-16、利用者）: 直さずに、運用の手順へ足す。codeとrulesは変えず、運用計画11章へ、
    consoleでの削除の手順を書いた。release候補は、`19abf29`のままである。gateの状態は、変わらない。
- G4の判定: G4の内容のうち、release候補で実行していなかったものは、これで実行し、期待どおりだった。
  G4は、`PASS`と書く。対象は、commit `19abf29`である。環境は、自動の検査が、開発機とFirebaseの
  emulator、emulatorにつないだChromium。複数tabは、emulatorとPlaywrightのchromium（2026-12-15）と、
  Androidの、installした画面とChromeのtab（2026-12-16）。実際の端末での確認は、test用projectと、
  Android（利用者の操作と回答）、desktop ChromeとEdgeである。上の表の「含まれないもの」は、見ていない。
  複数tabで気づいた点（古い表示のまま引き継いだtabの「要確認」）は、利用者の決定で、直さずに記録して
  ある。
- G3、G5、G6の判定: `NOT RUN`のままにする。どれも、内容の一部を、release候補で実行していない。`FAIL`
  とは、書かない。期待と違った点は、G6の内容（16章の「期限切れroomの定期削除」）の中で見つけたもので、
  扱いは、利用者の判断を待つ。G6は、残りがあるので、もともと`NOT RUN`のままである。
- 片付け: 確認の後、rulesを全拒否へ戻し、roomと招待とaccountごとの文書を消した。受付設定の文書と、
  配信先（2026-12-22に、自動で消える）は、利用者の決定で、残した。

性能の測定の1回目（2026-12-16 03:01〜03:17。上の「今の状態」の表の、G1とG5の根拠。記録は
`artifacts/sharing-m6-performance-20261216/README.md`、実行計画5.7）:

- 対象と環境: commit `19abf29`の、共有OFFのbuild。未commitの変更が無い一時作業ツリーで、
  `npm run test:browser:short`を実行した（開発機。一般機能は4並列・再試行なし。性能4群は1並列・再試行
  なし）。
- 結果: 一般機能のbrowser試験が、625件通過、3件失敗、54件skip。runnerは、性能4群（`shopping`、
  `range`、`drag`、`transfer`）を実行せずに止まった。性能は、未確認のままである。
- 失敗した3件（`shopping-placement-rules.spec.ts`の2件と、`shopping-space-addition.spec.ts`の1件）は、
  どれも、試験の最初の起動の待ちで、「読み込み中...」の画面が、5秒たっても消えなかった。復旧の画面は、
  出ていない。3件は、36秒の間に起きた。同じ1分ほどの間（03:05:45〜03:06:50ごろ）、ほかのworkerで
  通過した試験も、所要時間が、ふだんの2〜4秒から6〜14秒に伸びていた。その前後は、ふだんの時間だった。
- 分からないこと: 開発機が遅くなった原因（測定を始めたsessionは、その時刻に、commandを実行して
  いない。Windowsのevent logには、記録が無かった）。5秒より後に、appが起動したかどうか。
- G1の判定: 状態の付け方（実行して通らなかったものがあるgateは、`FAIL`）に従い、`FAIL`と書く。
  2026-12-15の通過（628件）で、今回の失敗を取り消さない。開発機の遅れが原因とみられるが、原因は
  特定していないので、製品の動きではないとは、言い切れない。この失敗をどう扱うか（やり直しの結果と
  合わせて`PASS`へ戻すか、原因を調べるか）は、利用者の判断を待つ。codeも、試験も、変えていない。
- G5の判定: `NOT RUN`のままである。性能4群は、実行されていない。

性能の測定の2回目（2026-12-16 03:22〜04:20。記録は、上と同じ場所）:

- 対象と環境: 1回目と同じ（commit `19abf29`の共有OFFのbuild、同じ一時作業ツリー、同じcommand）。
- 結果: runの`status`は`passed`。source stateは`clean`。profileは`short`（各5回、
  `completionEligible: true`）。一般機能のbrowser試験は、628件通過、54件skip、失敗0件（1回目に失敗した
  3件も、通った）。性能4群は、`shopping` 16、`range` 20、`drag` 8、`transfer` 100の全144ケースが通過し、
  証拠の検証は、4群とも`passed`だった（1並列・再試行なし）。
- 最も遅い値（runの記録から読み出した）: `shopping`が中央値49.0ms・95%点53.5ms（基準65.0／100ms）、
  `range`が76.9ms・84.5ms、`drag`が75.7ms・99.8ms、`transfer`が116.6ms・127.8ms（3群の基準は
  160.0／160.0ms）。
- 言えること: `19abf29`の共有OFFのbuildは、各5回の測定に合格した（実装完了判定の証拠に使える区分で
  ある。`AGENTS.md`）。
- 測っていないもの（性能未確認）: 共有を有効にしたbuild（`19abf29`では測っていない。`ec50cd5`の合格は、
  流用しない）。roomに入った状態（15章。利用者の決定で、行わない）。10回（`completion`）での測定。
- G1の判定（記録した時点）: `FAIL`のままにしてある。2回目の通過で、1回目の失敗を取り消さない。
  利用者の決定（2026-12-16）は、「2回目の結果で決める」であり、`PASS`へ戻すかどうかは、利用者の判断を
  待つ。
- 決定（2026-12-16、利用者。2回目の結果を見たうえで）: G1は、「PASSへ戻す」。1回目の失敗は、開発機の
  全体が遅くなっていた間の、試験の起動の待ち（5秒）の時間切れとして記録し、G1の判定の妨げには
  しない。1回目の記録（3件の失敗、その時刻のほかの試験の所要時間）は、消さずに残す。codeも、試験も、
  変えていない。
  - 承知のうえで残ること: 開発機が遅くなった原因は、特定していない。5秒より後にappが起動したか
    どうかは、見ていない。同じcommitの一般機能のbrowser試験は、3回流して、2回が全部通過、1回が3件
    失敗である（2026-12-15、2026-12-16の1回目と2回目）。
  - G1の対象は、commit `19abf29`である。環境は、開発機（unit／integration／worker、共有OFFのbuildでの
    一般機能のbrowser試験と、各5回の性能の測定）と、手元の配信、開発機のChrome、アプリ内ブラウザ
    （手動の確認）である。
- G5の判定: `NOT RUN`のままである。共有OFFのbuildの性能は、確かめた。残りは、Androidでのkeyboard、
  地図とrouteの画面のkeyboard操作、devtoolsでの確認、共有を有効にしたbuildと共有中の性能である。

devtoolsでの確認（2026-12-16 09:11〜09:21。記録は`artifacts/sharing-m6-devtools-20261216/README.md`、
実行計画5.7）:

- 対象と環境: commit `19abf29`の共有を有効にしたbuild。test用projectのHostingのpreview channel（HTTPS、
  `vercel.json`のCSPを写したheader）。開発機のdesktop Chrome（login済み）を、Claudeが操作し、画面の中の
  scriptと、道具の通信とconsoleの記録で読んだ。test用projectのFirestore（確認の間だけ、`19abf29`の
  rules）。作り物のevent（300件）で、roomを1つ作り、招待のlinkを別のtabで開き、roomを終了した。
- 結果（どれも、期待どおり）:
  - 通信先: 配信先のorigin以外は、`firestore.googleapis.com`、`identitytoolkit.googleapis.com`、
    `securetoken.googleapis.com`の3つだけだった（設計7.5）。
  - consoleへの出力は0件、CSPの違反は0件だった。
  - Cache Storageは、配信先のoriginの44件だけだった（Firebaseの応答と、招待のURLは、無い）。
  - 招待の秘密は、localStorage、sessionStorage、IndexedDB（4つのdatabase）に、無かった（hostの画面と、
    招待のlinkを開いた画面）。
  - 招待のlinkを開いた後、addressにfragmentは無く、履歴を戻って進めても、fragmentは戻らなかった。
- 気づいた点（1件）: 招待のlinkを開いたpageでは、browserの読み込みの計測記録に、開いたときのURLが、
  pageを閉じるか読み込み直すまで残る（appのcodeは読まない。保存も送信もされない）。利用者の決定
  （2026-12-16）で、記録して受け入れる。codeは変えていない。設計7.2へ、注記を足した。
- 見ていないもの: 共有中の編集（購入の記録など）の通信。Chromeの履歴の画面。logoutの後の保存場所
  （`M-SEC-011`）。EdgeとAndroidでの同じ確認。
- 片付け: rulesを全拒否へ戻し、`sharingRooms`と`sharingUsers`を消した（利用者の承認。`sharingInvites`は、
  利用者が、無いことを見た）。
- 使用量（利用者が、Firebase consoleで読んだ。2026-12-16 09時ごろ。この確認の前）: read 9,641、
  write 3,076、delete 2,697。前日からの3台での確認の前は、read 7,722、write 1,584、delete 1,422だった
  （同じ1日の枠の中の値。差は、read 1,919、write 1,492、delete 1,275）。無料枠（1日にread 50,000、
  write 20,000、delete 20,000）の、2割に届かない。5人・1日の利用での値は、測っていない。
- Androidでのkeyboard: 利用者の指定（2026-12-16。「Androidでのキーボード操作は原則しない」）で、確認の
  対象から外した（`AGENTS.md`）。行っていない。
- G5の判定: `NOT RUN`のままである。最小の道筋（実行計画5.7）で挙げた、G5の小さい残り（devtoolsでの
  確認、Androidでのkeyboard）は、これで片付いた。release候補で実行していないものとして残るのは、
  共有を有効にしたbuildの性能（`19abf29`では測っていない）、共有中の性能（行わない決定）、地図とrouteの
  画面のkeyboardだけでの操作、desktop Chromeでのlogoutと再login・cacheの消去（Edgeでは行った）である。
- G6の判定: `NOT RUN`のままである。確認の後の使用量は、読んだ（上）。5人、1日の利用、16章の残りは、
  行っていない（受け入れる決定。実行計画5.7）。

## 5. 要件trace

| 要件領域          | 主な要件ID                 | 自動試験                                | 手動試験                           |
| ----------------- | -------------------------- | --------------------------------------- | ---------------------------------- |
| feature gate      | `SHR-FLG-*`、`SHR-LOC-001` | unit、existing regression、build        | gate OFF smoke                     |
| 識別子とroom link | `SHR-ID-*`                 | unit、integration                       | rename／delete／復元の確認         |
| room作成          | `SHR-ROOM-*`               | rules、payload、integration             | 作成dialog                         |
| 招待／参加        | `SHR-JOIN-*`               | rules、expiry、E2E                      | URL／QR、実機のlogin               |
| 共有data          | `SHR-DATA-*`               | projection、validation、rules           | 共有前preview                      |
| 地図とhall        | `SHR-MAP-*`                | unit、worker、rules、multi-client       | 実際の地図での配布と反映           |
| route             | `SHR-ROUTE-*`              | unit、rules、multi-client               | 他のmemberのrouteの表示            |
| 実行列の印        | `SHR-MARK-*`               | unit、integration、rules、E2E           | 実際の地図での印の見え方           |
| 別の端末での復旧  | `SHR-DEV-*`                | unit、integration、rules、emulator、E2E | 実際のaccountの2つの端末、実際の表 |
| memberによる追加  | `SHR-ADD-*`                | unit、integration、rules、emulator、E2E | 実際のaccountの2つの端末           |
| 実行列の受け渡し  | `SHR-HAND-*`               | unit、integration、rules、emulator、E2E | 実際の地図、狭い画面、2つの端末    |
| 同期／競合        | `SHR-SYNC-*`               | rules、multi-client、race               | conflict dialog                    |
| offline           | `SHR-OFF-*`                | IDB、reload、timeout、multi-tab         | sleep／PWA復帰                     |
| lifecycle         | `SHR-LIFE-*`               | rules、state、expiry                    | leave／close／fallback             |
| UX／a11y          | `SHR-UX-*`                 | component、`test:a11y`                  | keyboard、reader、zoom             |
| security          | `SHR-SEC-*`                | rules negative、bundle scan、CSP        | devtools／network確認              |
| non-functional    | `SHR-NFR-*`                | 性能の手動測定、read／write回数の計測   | mobile回線、停止手順のrehearsal    |

この表は計画段階のroutingであり、prefix単位の`PASS`を許可しない。全要件IDを1行ずつ、自動／手動の
試験case ID、担当、状態へ対応させた表は、[要件trace matrix](./sharing-feature-trace-matrix.md)にある
（2026-12-10に追加）。release候補では要件IDごとに少なくとも1つの期待結果と実行結果へ辿れるようにする。
要件や、本書の節の番号を変えるときは、同じ変更でtrace matrixを直す。

## 6. unit test

### 6.1 identityとprojection

- room linkが、reload後も同じeventを指す。
- eventのrenameで、room linkのevent名が付け替わる。
- eventのdeleteで、送受信が止まり、利用者へ示される。
- 共有moduleが動いていない間にrenameされたeventを、item IDの一致で見つける。
- 一致するeventがない場合と、候補が複数ある場合は、自動で結び付けない。
- 候補が複数ある場合は、利用者が選び、確認したものだけを結び付ける。他のroomに結び付いているeventを
  候補にしない。
- room linkが指している名前へ別のeventをrenameしても、そのroom linkは、そのeventを拾わない。
- backupやXLSXの復元でeventが置き換わった後、item IDが一致しない場合は送受信を再開しない。
- 既存の`EventMetadata`、XLSXの出力、backupの形式が変わらない。
- 新規item IDがUUIDになる（手動の1件追加を含む）。
- 既存の非UUID item IDを破壊しない。
- Firestoreの文書IDに使えないitem IDを検出する。
- 共有fieldの上限を超えるitemを、room作成前に検出して示す。切り詰めない。
- 共有allowlist以外のfieldをpayloadへ含めない。
- `url`、`protectionLevel`、`orderIndex`、`postponed`をpayloadへ含めない。`executeModeItems`の並びは、
  本人のroute文書だけに含める。
- 日ごとのmode、地図の表示位置、拡大率、回転、blockの自動検出の設定を、どのpayloadにも含めない。
- unknown field、enum、数量、価格、文字列上限をclientでも拒否する。

### 6.2 domain state

- room、member、session、outboxの許可遷移と拒否遷移。
- `ready`と個別operationの同期完了を混同しない。
- blocked／conflict／outcome unknownのretry判断。
- purchase statusと限数購入数のvalidation。
- 拒否の原因の判定（protocol 8章）と、利用者向けactionへのmapping。
- やり直しの判定: 自分のoperation IDが残っている、versionが変わっていない、他のmemberが進めた、
  server値が自分の変更後と同じ、の各場合。

### 6.2b 地図とroute

地図（workerの試験を含む）:

- 地図を詰めた形にして圧縮し、切り分け、つなげて展開すると、元と同じ内容（hashが一致）になる。
- 実際の大きさの地図（既存のfixture）と、大きい地図（15万マス）で、圧縮後の大きさと分割数を記録する。
- 上限を超える地図を、送信の前に検出する。
- partが欠けている、順番が違う、版が目録と合わない、hashが合わない、展開後の大きさが上限を超える、
  形式が不正、の各場合に、反映しない。
- 展開は、上限を超えた時点で打ち切る（全部を展開してから判定しない）。
- 受け取った地図の反映で、hall定義がhostのIDのまま入る。表示位置と回転が保たれる。マス目の範囲が
  変わった場合だけ、表示位置を直す。
- 受け取った日ごとの設定の反映で、本人のhallの順番と訪問順に、参照先のないhallが残らない。
- 受け取った地図とhallの反映が、送信の対象（outbox、routeの未送信の印）を作らない。

route:

- 実行列、hallの順番、訪問順の確定で、対象の日だけに未送信の印が付く。
- 続けて行った変更が1回の送信にまとまり、送る内容が最後の状態になる。
- 他のmemberの回る順番から、そのmemberの端末と同じ訪問順が得られる（同じ地図とitemの場合）。
- 場所を決められないitemと、削除されたitemを、欠けているものとして扱う。
- 他のmemberのrouteを受け取っても、端末の実行列と`eventConsistency`が変わらない。

M4bで追加した試験（2026-12-14。結果は[実行計画](./sharing-feature-plan.md) 5.5bにある）:

| 種別        | file                                                            | 確かめること                                                                                                                         |
| ----------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| unit        | `domain/sharedMap.test.ts`                                      | 受け取った目録、hall、日ごとの設定、routeの検査。端末の形との変換。上限                                                              |
| unit        | `domain/mapCodec.test.ts`                                       | 詰める、圧縮、切り分け、展開。hash。partの欠け、順番、版、hash、大きさ、形式の各場合に反映しない                                     |
| unit        | `domain/mapWrites.test.ts`                                      | serverの内容と端末の内容を比べて、書くものを決める（本体の入れ替え、hallだけ、追加、削除、枚数の上限）                               |
| unit        | `domain/routeView.test.ts`                                      | 受け取ったrouteから、地図の画面へ渡す回る順番を作る。場所を決められないitemを数える                                                  |
| unit        | `domain/syncState.test.ts`                                      | 地図や回る順番が未送信、または問題がある間、同期の状態が「同期済み」にならない                                                       |
| unit        | `data/mapCodecClient.test.ts`                                   | workerの呼び出し、失敗の種類、workerが使えない場合                                                                                   |
| worker      | `worker/mapCodecProtocol.worker.test.ts`                        | workerとのやり取りの形。不正な地図を、種類の分かる失敗として返す                                                                     |
| unit        | `features/consistency/domain/externalMapLayout.test.ts`         | 反映の計画。hallのIDを保つ。本人の回る順番に参照先のないhallを残さない。同じ内容を保存し直さない                                     |
| unit        | `app/state/externalMapLayoutAdapter.test.ts`                    | 反映の依頼が、地図の再取り込みを通らず、表示位置と回転の保存内容に触れない                                                           |
| unit        | `data/roomService.test.ts`、`data/sharingRoomActions.test.ts`   | 作成の手順の地図と日ごとの設定、照合、再開。退出と終了でのrouteと地図の削除                                                          |
| unit        | `data/sharingMapRouteSync.test.ts`                              | 送受信の全体（作り物のserver）。壊れた地図、版の合わないpart、上限、未送信、まとめて送る、routeの監視                                |
| integration | `data/sharingRepository.integration.test.ts`                    | `sharingMapState`と`sharingRouteState`の保存、読めない記録、roomと一緒に消えること                                                   |
| integration | `components/SharingMapDistribution.integration.test.tsx`        | 作成の画面の地図の一覧と配らない理由、取り込みの画面の置き換えの確認                                                                 |
| integration | `components/SharingMapStatus.integration.test.tsx`              | 同期の状態のパネルの、地図と回る順番の進み具合、未送信、問題の表示                                                                   |
| integration | `components/SharingRouteViewButton.integration.test.tsx`        | 表示する人の切り替え、監視するのが選んだ1人だけであること、表示の文、一覧の開閉、focus、axe                                          |
| integration | `src/components/map/MapVisitListPanel.integration.test.tsx`     | 表示のみの一覧の見出しと、閉じるbutton                                                                                               |
| integration | `src/components/ItemEditDialog.sharedHall.integration.test.tsx` | memberの端末で、品目の編集dialogのhallの選択が止まること                                                                             |
| unit        | `domain/itemEntryRules.test.ts`、`bridge/sharingBridge.test.ts` | memberの入口の規則。監視するmemberの指定が、同期の読み込みの前後で伝わること                                                         |
| emulator    | `data/sharingMapRouteSync.emulator.test.ts`                     | 実際のrulesに対する文書の読み書き（2つに分かれる地図、memberの書込の拒否、routeの版、退出と終了の削除）                              |
| E2E         | `tests/sharing-browser/sharing-maps-routes.spec.ts`             | 2つのbrowser。配布とhash、入口の停止、hostの選択の反映、置き換えの確認、routeの閲覧と一覧（幅360pxで画面に収まること）、退出での削除 |

fileの場所は、書いていないものは`src/features/sharing/`の下である。

2026-12-16に、同期の帯はアイコンとパネルへ、地図の画面の帯は右下の隅の切り替えのbuttonへ替わった
（設計13章、10.7）。上の表の`syncState.test.ts`、`SharingMapStatus.integration.test.tsx`、
routeの閲覧の画面の試験の行は、それに合わせて直した（routeの閲覧の画面の試験のfileは、
`SharingRouteViewBar.integration.test.tsx`だった）。

上の箇条のうち、M4bで試験していないもの:

- 実際の大きさの地図（既存のfixture）と、大きい地図（15万マス）での、圧縮後の大きさと分割数の記録。
  試験は、小さい地図と、圧縮しにくい内容で2つに分かれる地図（emulator）で行った。
  - M6で記録した（2026-12-15。`artifacts/sharing-m6-map-size-20261215/`。appの圧縮の処理を、手元で
    そのまま使った）: 実際の地図（36,385マス、blockが115）は、圧縮前3.28 MB、圧縮後0.20 MB、part 1つ。
    それを15万マスまで並べた地図は、圧縮前13.5 MB、圧縮後0.82 MB、part 1つ。16回並べた地図（約58万
    マス）は、圧縮後3.20 MB、part 4つ。32回並べた地図と、圧縮が効かないように作った15万マスの地図は、
    送る前に断られた（`too-large`）。展開し直した内容は、どれも元と同じhashだった。自動試験には、
    していない（scriptを実行して記録する）。
- マス目の範囲が変わった場合に表示位置を直すこと。反映の処理は、表示位置と回転の保存内容に触れない
  （範囲が変わった場合の扱いは、既存の地図の画面の処理のままである）。
- 共有中の性能（15章）。

### 6.2c 他のmemberの実行列の印とfilter

2026-12-17に追加した（`SHR-MARK-001`〜`SHR-MARK-008`。
[別紙](./sharing-feature-member-marks-proposal-20261214.md) 13章と15章）。

索引と状態（unit）:

- 索引は、他のactive memberのrouteだけから作る。自分の`uid`のroute、active memberではない`uid`の
  route、端末にないitem（削除されたもの、届いていないもの）のIDは使わない。日が複数あっても、
  どの日の実行列に入っていても、印が付く。
- itemが1件も変わらない再計算（routeの並べ替えだけ、memberの最終確認時刻だけの変化）では、索引の
  objectが同じ参照のまま返る。
- memberを確認できた時刻が、この端末がserverと最後にやり取りできた時刻から数えて15分より古いと、
  「未確認」になる。新しい時刻が届くと、元に戻る。この端末が通信できない間は、時間がたっても
  変わらない。
- 「未確認」のmemberだけが入れているitemは、filterで隠す対象に入らない。
- 全員のrouteが届くまでは、控えから戻した印を出す。別のaccountの控え、終了したroomの控えは、
  使わない。
- 印の付いたitemを自分の実行列へ入れても、断らない。入れた後に、知らせを1件出す（まとめて入れた
  場合も1件）。

候補列と移動（unit）:

- 隠すitemは、候補列、blockの絞り込みの一覧、移動の計画に入らない。同じ集合を渡している間は、
  結果を作り直さない。共有していないeventでは、同じ参照の空の集合を渡す。
- 同じspaceのitemを一緒に移す動きは、隠れているitemを移さない。

画面（integration）:

- 行の印は、共有中のeventの行にだけ出る。誰の実行列にあるか、重なり、未確認を、名前（`aria-label`、
  `title`）と形で示す。押すと、memberの名前と時刻を示すdialogが開き、行のclickにはならない。
- filterのbuttonは、押している状態（`aria-pressed`）と件数を示す。働かない間は押せず、理由を示す。
  候補列が空になったら、理由と「表示する」を出す。
- 他のmemberの操作による候補列の増減は、drag、範囲選択の途中、dialogやmenuが開いている間は反映せず、
  終わってから、最後の内容で反映する。自分の切り替えと、room終了は、すぐに反映する。
- 読み上げ用の領域（`aria-live`、`role="status"`）を、filterの行に置いていない。
- 地図は、印のあるcellにだけ印を描く。重なりの判定は、他のmemberのrouteを表示している間も、自分の
  実行列で行う。表示しているmemberの印は除く。cellを開いた一覧の行に、行と同じ印が出る。
- privacyの文面に、印の1文がある。

rules（emulator）:

- active memberは、他のmemberの`routes`の一覧を読める。他のroomのmember、loginなし、退出または
  removeされたaccount、終了または期限切れのroomのmemberは、読めない。

2つのbrowser（E2E。`sharing-member-marks.spec.ts`）:

- 相手が実行列に入れているitemに印が出る。両方が入れているitemは、両方の端末で「重複」になる。
- filterを掛けると、印の付いた候補が消え、自分の実行列と、印のない候補は残る。再読み込みの後も
  選択が残り、控えから戻した後、受信した内容へ切り替わる。memberの色は変わらない。
- smartphoneの幅で読み込んだ画面で、filterの行、印、印を押して開く表示が、画面の中に収まる。
- 地図のcellを開いた一覧の行に、同じ印が出る。

確かめていないもの（2026-12-17）:

- 性能4群（15章）と、読み書き回数（運用計画8.6）。
- 実際の大きさの地図での、cellの印の見え方（小さいcellでの、中央の文字との重なり方、灰色の濃さ）。
- 実機、実際のFirestore。
- 2つのbrowserでの、外す、退出、remove、終了、通信断（外す、退出、終了、通信断は、unitで確かめた）。

### 6.2d 別の端末での復旧

2026-12-17に追加した（`SHR-DEV-001`〜`SHR-DEV-005`。server契約は`sharing-fs-v2`。
[protocol](./sharing-feature-protocol.md) 3.5、3.12、5.4、5.8〜5.10）。

itemの4 field（unit）:

- 共有projectionは、`url`、`protectionLevel`、`source`、`sheetIdentityFingerprint`を送る。端末のitemに
  値が無いものは、空文字列またはnullになる。受け取った空の値は、端末のitemにfieldを置かない。
  `sharing-fs-v1`のときに保存したreplica（4 fieldが無い）は、空の値として読める。
- 2,000文字を超えるURLを持つitemは、room作成前に検出される（該当するitemを示す）。
- URLをlinkにする判定: `http`／`https`はそのまま、schemeの無いものは`https://`を補う、`//`で始まる
  ものはそのまま、それ以外のscheme（`javascript:`、`data:`、`file:`、`mailto:`など）はlinkに
  しない。前後の空白、大文字のscheme、空の値。
- roomを取り込んで作ったeventのitemに、4 fieldが入る。
- memberが既にあるeventへ結び付けたとき、4 fieldがserverの値になり、要確認は出ない。hostの端末では、
  商品内容の違いと同じく、要確認として利用者に確かめる。hostが手で変えた値は、全memberへ届く。
- memberの端末は、URLと保護設定を変えられない（入口で止まり、すり抜けた変更は戻る）。購入の記録に
  伴う引き上げ（「保護なし」→「削除のみ許可」）だけが、購入の記録と同じ書込で届く。
- 同じ状態への変更と、競合で取り下げた変更では、端末の保護設定がserverの値になる。保護設定だけの
  違いは、競合にも要確認にもならない。

hostだけの文書（unit）:

- 判定（`decideHostState`）: 同じなら何もしない。記録の無い端末は、serverの値を受け取る。serverに
  無く、表から作ったeventなら、版1で作る。表から作っていないeventでは、何もしない。記録のある端末は、
  端末の値が変わっていれば次の版で送り、変わっていなければserverの値を受け取る。serverから文書が
  消えていても、作り直さない。上限を超える値は、送らない。
- 受け取った文書の検査: 版が1以上の整数でない、fieldの型や長さが合わないものは、無いものとして扱う。
- 同期: 表から作ったeventを共有すると、文書がserverへ置かれる。表から作っていないeventでは、文書を
  作らない。memberの端末は、読みも書きもしない。roomを取り込んだhostの端末は、表の場所を受け取る。
  hostの別の端末が先に書いた場合は、読み直してやり直す。終了で、文書が消える。

自分のrouteを戻す（unit）:

- 判定（`decideRouteRestore`）: 同じ、確認なしで戻す（端末の実行列が空）、尋ねる（両方にあり、違う）、
  端末の内容を送る（serverが空）、何もしない（比べたことがあり、利用者が指示していない）。
- 反映の計画（`planExternalRoutes`）: その日の実行列と、使っている地図の文脈のhallの順番と訪問順を
  書く。eventに無いitem、その日のものでないitem、端末に無いhallを除く。地図なしの日は、地図なしの
  文脈へ書く。その日に使う地図の選択が要る状態の日は、実行列だけを書く。複数の日を1回で書く。
  日ごとのmodeと、他のeventを変えない。変わらないときと、端末に無いeventでは、保存しない。
- 同期: 取り込んだ端末（実行列が空）は、確認なしで戻し、serverのrouteを上書きしない。違う実行列を
  持つ端末は、尋ね、答えるまで送らない。「サーバーの並びにする」「この端末の並びのままにする」の
  それぞれの後の、端末とserverの内容。違う日が複数あるときの、日ごとの答えと件数（2026-12-25に改めた）。再読み込みの後に、もう
  一度尋ねること。serverにrouteが無いroomでは、今までどおり送ること。つながっていない間は、比べて
  いない日の記録を作らないこと。端末への書き込みに失敗したとき、記録を進めないこと。buttonを
  押したときの5つの結果（戻した、尋ねた、同じ、無い、いまはできない）。
- hostの別の端末: roomを取り込んだhostの端末は、最初の受け取りが済むまで、地図、hall、日ごとの
  設定を送らず、roomの地図を消さない。受け取りの後は、今までどおり送る。

rules（emulator。`npm run test:sharing-rules`）:

- itemの4 fieldの型と上限、欠けたfieldの拒否。hostによる変更。memberによる`url`、`source`、
  `sheetIdentityFingerprint`の変更の拒否。
- 購入の記録の更新での`protectionLevel`: 変えない、`none`→`deletable`、null（`source`が`app`でない）→
  `deletable`は通る。`full`へ、下げる、`full`から、`source`が`app`のnullから、は拒否される。
- hostだけの文書: hostの取得、作成、更新（版が1ずつ）、終了後の削除は通る。memberと別roomの
  memberのread／write、一覧取得、`current`以外のID、未知field、上限を超える値、版を進めない更新、
  終了・期限切れ・gateがOFFのときのwrite、`open`の間の削除は拒否される。

clientとemulator（`npm run test:sharing-client`）:

- 4 fieldがitemと一緒に保存される。memberの購入の記録が、保護設定を1段だけ上げられる。
- hostだけの文書を、hostだけが読み書きし、版を1つずつ進める。

画面（integration）:

- 質問の文、違う日の表示、2つのbutton、答えた後の結果の文とfocus。質問が無いときは、パネルに何も
  出さない。roomの画面のbuttonの、押せる条件と、5つの結果の文。同期のアイコンの名前
  （「回る順番を選択」）。
- 取り込みの画面の、置き換わる値を示す文（hostとmemberで違う）。

2つのbrowser（`npm run test:sharing-browser`。`sharing-device-recovery.spec.ts`）:

- memberの別の端末（roomを見たことが無い）がroomを取り込むと、itemのURL、保護設定、取り込み元、
  地図、自分のroute（無くした端末の並び）が戻る。serverのrouteは、新しい端末の空の実行列で上書き
  されない。hostの表の場所は、memberの端末に入らない。
- memberの、既に同じeventを別の並びで持っている端末は、結び付けた後に尋ねられる。答えるまで、端末と
  serverのどちらも変わらない。「サーバーの並びにする」で、serverの並びになる。roomの画面のbuttonは、
  もう一度比べて、同じであることを示す。
- memberの購入の記録で、「保護なし」のitemが、serverとhostの端末で「削除のみ許可」になる。
  `sharing-sync.spec.ts`でも、同じことを、開いたままの2つの端末の画面で確かめる（断りの文に、URLと
  保護設定が入ることも）。
- hostの別の端末（地図を持たない）がroomを取り込んでも、roomの地図は消えない。地図、自分のroute、
  表の場所が戻り、「アイテム更新」が表のURLを尋ねずに始まる。表の行がitemと照合され（itemが増減
  しない）、変更がroomへ届く。表の応答は、試験が差し替えている。

test用projectでの確認（2026-12-17。記録は`artifacts/sharing-v2-switch-rehearsal-20261217/README.md`、
要約は実行計画10.9と運用計画14.5）:

- 実際のGoogle accountの2つ、test用projectのFirestore、PCのChromeとAndroidのChromeで、`sharing-fs-v1`
  から`sharing-fs-v2`への切り替え（運用計画14.2の2から8）を1回通した。
- v2で、作成、参加、memberの購入の記録による保護設定の引き上げ（hostの画面で「削除のみ許可」）、
  既にあるevent（URLが無い）へ結び付けたときにURLと保護設定がroomの内容になることを見た。
- memberとhostのそれぞれで、端末の結び付けを外し、新しいeventとして取り込み直して、URL、保護設定、
  地図、hall、自分の実行リスト、hostでは表の場所が戻ることを見た。

確かめていないもの（2026-12-17。上の確認の後）:

- production用のproject。
- 実際の別の端末（同じaccountで、保存内容の無いbrowser）での、loginからの復旧。hostの2台目が地図を
  送らないこと。既にあるeventへ結び付けたときの、回る順番を尋ねる画面（どれも、emulatorの試験
  だけである）。
- 実際の表（Googleのspreadsheet）での「アイテム更新」（test用の配信先に`/api`が無い）。
- 切り替えのうち、v1のroomを残したまま進めた場合の見え方と、戻し方（運用計画14.3、14.4）。
- 性能4群（15章）と、読み書き回数（運用計画8.6）。routeを戻すための読取と、hostだけの文書の読取の
  回数は、測っていない。
- 同じaccountの2つの端末を同時に使ったときの動き（後から書いた方が残る、という決まりの確認は、
  routeと表の場所について、unitだけで行った）。
- 狭い画面での、質問とbuttonの収まり方（browser試験は、desktopの幅で行った）。

### 6.2e memberによるitemの追加

2026-12-17に追加した（`SHR-ADD-001`〜`SHR-ADD-012`。server契約は`sharing-fs-v3`。
[protocol](./sharing-feature-protocol.md) 3.3、3.5、5.5。設計19.2）。rulesとrulesの試験は、2026-12-17に
作った（段1。下の「rules」の箇条は、作った試験の内容である）。clientの土台と、「unit（段2）」
「clientとemulator（段2）」の試験は、同じ日に作った（段2。それぞれの末尾の「段2で作った試験」に、
fileと内容を書いた）。画面（integration）と2つのbrowserの試験も、同じ日に作った（段3。「段3で作った
試験」に、fileと内容を書いた）。段は、実行計画11.3の段である。

rules（emulator。`npm run test:sharing-rules`。段1。`firebase/tests/rules-items.test.mjs`、
`rules-members.test.mjs`）:

- 通るもの: active memberによる、条件を満たすitemの作成（roomが`open`、`source`が`app`、
  `sheetIdentityFingerprint`がnull、`createdByUid`が本人、同じ書込で、そのIDを自分の`addedItemIds`へ
  1件足す）。50件目の作成。作成者による、自分のitemの`content`の更新と`delete`。hostによる、memberが
  追加したitemの`content`の更新と`delete`。ほかのmemberによる、そのitemの購入の記録の更新。hostの、
  今までの経路での作成（`initializing`と`open`。`addedItemIds`を使わない）。
- 拒否されるもの（protocol 6.2）: memberでない人・退出した人による作成、`createdByUid`の詐称、
  `addedItemIds`に載せない作成、51件目、1回の書込での複数の作成、`source`が`app`でない作成、
  `sheetIdentityFingerprint`を持つ作成、`initializing`のroomでのmemberの作成、他人のitemの内容の
  変更と削除、`createdByUid`の書き換え（hostによるものを含む）、作成者による`source`と
  `sheetIdentityFingerprint`の変更、`addedItemIds`を減らす更新、他人の`addedItemIds`の書き換え、
  `createdByUid`または`addedItemIds`の欠けた文書、終了・期限切れのroomとserver gateがOFFのときの作成。
- 今までの試験のうち、「memberによる商品内容、追加、削除」の拒否は、「memberによる、他人のitemの
  商品内容の変更と削除」「条件を満たさない追加」へ改める。member文書の更新（最終確認時刻、nickname、
  色）が、`addedItemIds`を変えずに通ること。
- 2026-12-17に決まった点（`SHR-DEC-057`、`SHR-DEC-058`）: 作成者による、自分のitemの`url`と
  `protectionLevel`の変更が通ること。ほかのmemberによる、そのitemの`url`と`protectionLevel`の変更は、
  今までどおり拒否されること（購入の記録に伴う1段の引き上げを除く）。退出して参加し直した人が、
  前に追加したitemを更新・削除できること。参加していない間は、できないこと。
- 段1で、上のほかに足した試験: 追加に購入の記録を付けられること。追加を、protocol 5.5のtransaction
  （itemとmember文書を読み、両方を書く）で行えること。2人のmemberが同時に追加して、両方が通ること。
  `addedItemIds`の細部（末尾への1件だけが通る。入れ替え、並べ替え、2件、重複、文字列でないID、
  1,501文字のIDは拒否。`lastSeenAt`の無い更新は拒否。参加のとき、空でない一覧は拒否。参加し直すと、
  空から始まる）。removeされた人による作成と更新の拒否。roomのprotocol versionが受け付けられて
  いないときの拒否。`sharing-fs-v2`以前の文書（`createdByUid`の無いitem、`addedItemIds`の無いmember
  文書）は、どの更新も通らないこと。hostによる100件のbatchの作成が通ること。

unit（段2）:

- 保存の時点の検査（`domain/itemChangeGuard.test.ts`）: 役割（host、member、未確認）×自分が追加した
  itemかどうか、のそれぞれで、追加、内容の変更、削除、購入の記録の変更が、通る／断られること。
  memberの追加が、1回の保存で1件までであること。1件でも断ると、保存の全部を捨てること（今までと
  同じ）。
- 入力の規則（`domain/itemEntryRules.test.ts`）: 追加の理由（まとめての追加はhostだけ、50件に
  達した、roomが300件に達した、役割を確認できていない）。itemごとの、内容の変更と削除の判定。規則の
  objectが、追加のたびに作り直されないこと。共有していないeventでは、今までと同じ参照の値を返す
  こと。
- 共有projection（`domain/sharedItem.ts`の試験）: `createdByUid`の送受信。`sharing-fs-v2`のときに
  保存したreplica（`createdByUid`が無い）の読み方。端末のitemに、fieldを足さないこと。
- 同期（`data/sharingSync.test.ts`。作り物のserver）: memberの端末が、`create`と、自分のitemの
  `content`、`delete`を送ること。他人のitemの内容の変更と、2件以上の追加は、送らずに戻すこと。
  roomの合計が300件のとき、送らないこと。つながっていない間の追加と、自分のitemの変更・削除が、
  「要確認」（種類`offline`）へ入り、outboxへ入らないこと。serverが拒否したとき、端末のitemを消し、
  「要確認」（送れなかった変更）として示すこと。追加した人が退出・removeされた後、itemが残ること。
  hostの端末の、追加・変更・削除・「アイテム更新」の動きが変わらないこと。

段2で作った試験（unitとintegration。2026-12-17）:

- `domain/itemChangeGuard.test.ts`: 役割×自分のitemかどうか、での、追加・内容の変更・削除・購入の
  記録。memberの追加は`source`が`app`のものだけ。自分のitemでも`source`と
  `sheetIdentityFingerprint`は変えられない。`sharedItemAdditionsBlockedReason`（2件以上、50件、300件、
  確認できていない）。
- `app/state/eventEditGuard.test.ts`: 保存の全体の追加を、`itemAdditionsBlockedReason`へ渡すこと。
  口が無い場合（共有を無効にしたbuild）は、今までどおりであること。
- `domain/itemEntryRules.test.ts`: `memberAdd`の値ごとの追加の理由、まとめての追加の理由、itemごとの
  内容の変更と削除、objectが同じ参照であること。
- `domain/sharedItem.test.ts`、`domain/roomDocuments.test.ts`、`data/sharingRoomActions.test.ts`:
  `createdByUid`の読み方（無い、null、文字列、それ以外）、`addedItemIds`の読み方（無い、50件、
  51件、文字列でない要素）、版の定数、控えへ`createdByUid`を保存すること。
- `bridge/sharingBridge.test.ts`: 保存の検査が、同期の状態の`ownItemIds`と`memberAdd`を使うこと。
- `data/sharingSync.memberAdd.test.ts`（新規。作り物のserver。計画の`sharingSync.test.ts`へ足す
  代わりに、fileを分けた）: memberの追加が1件だけの要求で送られ、全員へ届くこと。購入済の追加。
  同じ保存の購入の記録の変更が、次の要求になること。続けて2回の追加。同時の2件以上と、`app`で
  ない追加を、送らずに戻すこと。自分のitemの変更・削除と、serverの答えの前の変更。他人のitemの
  変更の拒否。hostによる、memberのitemの変更。開き直した後も、自分のitemであること。追加した人が
  抜けた後も、itemが残ること。50件（端末が始めない、serverが拒否したときは消して`failed`）と300件。
  止まっている間は`unready`。つながっていない間の追加・変更・削除（`offline`、outboxは空）。答えを
  失った追加の再送。結び付けた端末の余分なitemを送らないこと（`SHR-ADD-011`）。hostのまとめての
  追加が、今までどおりであること。
- `hooks/memberAddEntry.integration.test.tsx`（新規）: 自分のitemの集合の購読（値の変わった行だけが
  描き直される）、itemごとの入口の判定、`useMemberAddState`。画面そのものの試験ではない。
- 版の変更に合わせて直した既存の試験: `domain/diagnostics.test.ts`、`data/roomService.test.ts`、
  `data/sharingSync.offline.test.ts`（前の版として、`sharing-fs-v1`と`sharing-fs-v2`の両方を確かめる
  形にした）、`components/`の5つのintegrationの試験（member文書の形と、版の文字列だけ）。検査の
  内容は、弱めていない。

clientとemulator（`npm run test:sharing-client`。段2）:

- memberの作成が、itemと、自分のmember文書の`addedItemIds`を、1つの書込で置くこと。50件を超える
  作成が拒否されること。作成者の更新と削除が通り、ほかのmemberのものは拒否されること。focus modeで
  「購入済」として追加したitemが、購入の記録を持って作られること。

段2で作った試験（emulator。2026-12-17。`data/sharingMemberAdd.emulator.test.ts`を新しく作り、
`package.json`の`test:sharing-client`へ足した）:

- clientが作るroomが`sharing-fs-v3`で、member文書に空の一覧、itemに`createdByUid`があること
  （`data/roomService.emulator.test.ts`にも、fieldの検査を足した）。
- memberの作成（itemと一覧が1つの書込。`lastSeenAt`が進む）。購入済の追加の印。同じIDの再送が
  `confirmed`になること。memberの要求に2件の作成があると`invalid_request`になること。追加と購入の
  記録を、同じ要求で送れること。`app`でない`source`と、一覧へ足さない作成が、rulesで拒否される
  こと。hostの追加が今までどおりであること。
- 50件目が通り、51件目が`invalid`になること。削除しても枠が戻らないこと。別のmemberの枠は別で
  あること。
- 作成者の変更と削除。ほかのmemberの変更の拒否と、購入の記録の更新。作成者が、hostのitemを
  変えられないこと。`source`を変えられないこと。hostによる、memberのitemの変更。
- 追加した人が退出した後も、itemが残り、hostが変えられ、抜けた人は変えられないこと。
- 3台の同期（host、追加するmember、別のmember）が、追加、変更、購入の記録、削除で揃うこと。
  50件に達したaccountの端末が、追加を始めないこと。
- 段2の後の修正（実行計画11.8の「見つけた既存の問題」）で足した試験: memberの端末で、他人のitemの
  内容の変更と購入の記録の変更が1つの保存に入り、内容を戻す書込が、購入の記録の送信より先に
  終わった後も、そのitemが、hostによる内容の変更と削除に従い、同じ端末の次の購入の記録の変更も
  送られること（`data/sharingSync.test.ts`の3件。作り物のserver。端末がつながり直している間の
  保存で再現する）。上の3台の同期の試験も、別のmemberの変更を、1つの保存に入れる形にした。

段2の続きで作った試験（2026-12-17。`SHR-DEC-066`、`067`、`069`。実行計画11.9）:

- 試験の土台（`src/test/sharingSyncHarness.ts`）: 端末の`add`を、appの1件追加と同じ形にした
  （memberの端末では、保存の前に、同期の`admitMemberAdd`へ渡し、答えが`open`のときだけ保存する。
  答えを返す）。検査を通らない保存は、`replace`で表す。端末の控え（`memberAdds`）を持ち、次の端末へ
  渡すと、開き直した後の同じdatabaseになる。
- `data/sharingSync.memberAdd.test.ts`（45件。段2の29件のうち3件を改め、16件を足した）:
  - 続けての追加（`SHR-DEC-067`）: 1回で見つかった2件を、1件ずつ、2回の要求で送ること。3件の
    追加と購入の記録の変更が1回で見つかったとき、追加を先に、1件ずつ送ること。自分の追加が
    あっても、検査を通していない複数のitemは戻すこと。検査を通していない1件も送らないこと。
    通した追加を、その場で数えること（51件目を、保存の前に断る。roomの300件も同じ）。同じitemを
    2回聞かれても、2件と数えないこと。ほかのeventとhostの端末には、答えないこと。通したのに保存
    されなかった追加の枠が、60秒の後に戻ること。同期が始まる前と、roomが止まった後は、通さない
    こと。
  - 開き直した後（`SHR-DEC-066`）: つながっていない間の追加が、開き直した後に、「要確認」（`held`、
    送り直せる）に出て、自分のitemとして直せ、「送り直す」で、memberの追加として送られること。
    捨てたときに、端末から消え、控えからも外れること。serverが受け取っていた追加は、何も出さずに
    一致すること。送る前の2件が、どちらも送れ、50件に数えられること。itemが無くなっていた控えを
    捨てること。別のaccountの控えを使わないこと。
  - 改めた3件: 追加と購入の記録の変更が1回で見つかる場合（`replace`ではなく、続けた2つの保存に
    した）。50件と300件に達しているとき、保存の前に断り、何も保存しないこと（前は、保存の後に、
    同期が「要確認」へ入れる形だった）。検査を通った後で、端末が上限に先に気付いたときは、itemを
    消さず、「要確認」（`unshareable`）に示すこと（`SHR-DEC-069`。1件を足した）。
- `bridge/sharingBridge.test.ts`: 1件の追加を、同期の`admitMemberAdd`へ渡し、答えで断るかどうかを
  決めること。2件以上の追加は、渡さないこと。
- `data/sharingRepository.integration.test.ts`（6件を足した）: 控えの記録の保存、置き換え、空に
  したときの削除、別のaccountの記録を使わないこと、50件までであること、読めない記録を使わない
  こと、roomを端末から外すと消えること。databaseのversionは、変えていない。
- emulator（`data/sharingMemberAdd.emulator.test.ts`。20件。2件を足し、1件を改めた）: 続けて入った
  2件の追加が、実際のrulesで、1件ずつ書かれ、一覧に2件が並ぶこと。端末の控えにある、送る前の
  追加が、開き直した後に、「送り直す」で、memberの追加として書かれること。50件に達したaccountの
  端末は、保存の前に断ること（改めた1件）。

画面（integration。段3）:

- memberの端末で、4つの入口（listの「＋」、focus mode、地図のpopup、追加の画面の1件追加）が開く
  こと。追加の画面が、memberの端末では、1件追加だけを出すこと（貼り付け、CSV、表のURLを出さない）。
  参加日に、そのeventにある日だけが出ること。
- 断る文（理由ごと）。自分が追加したitemでは、編集と削除の入口が開き、他人のitemでは、今までどおり
  止まること。品目の編集dialogの「追加した人」の1行。listの行と地図に、追加した人の印が増えない
  こと。
- 作成のdialogとroomの画面に、設定が増えていないこと。room作成前と参加前の文面（設計16.1）。
- hostの端末と、共有していないeventの画面が、変わらないこと。

2つのbrowser（`npm run test:sharing-browser`。段3。新しいspec）: 設計19.2の「場合ごとの扱い」の表の
各行。

- memberが追加したitemが、hostとほかのmemberの端末へ届き、お知らせに出る。追加した人が内容を変え、
  削除できる。ほかのmemberは、購入の記録だけを変えられる。
- 50件の枠を超えた追加が、断られる。hostの「アイテム更新」で、memberが追加したitemが消えない。
- 追加した人が退出した後、itemが残り、hostが削除できる。

段3で作った試験（2026-12-17。実行計画11.10。上の「画面」と「2つのbrowser」の計画のうち、作ったものと、
作っていないもの）:

- `components/SharingMemberItemEntry.integration.test.tsx`（新規。36件。jsdom。規則は、`App.tsx`が
  memberの端末へ渡すものと同じ`sharedItemEntryRules("member", …)`を、contextで渡す）:
  - 行: 自分のitemの数量が開き、他人のitemは閉じたままで、押すと理由を出すこと。購入の記録は、
    どちらも開いていること。roomが追加を受け付けない間も、自分のitemは開いていること。行に、追加
    した人の印が無いこと（自分のitem、他人のitem、hostの端末）。
  - 編集のdialog: 自分のitemの内容が開き、「追加した人: 自分」が出ること。参加日が、eventにある
    日（と、そのitemの今の日）だけの選択になること。他人のitemは閉じたままで、理由と「追加した人:
    （ニックネーム）さん」が出ること。hostのdialogは、今までどおりで、「追加した人」が出ること。
    誰が追加したか分からない間と、規則が無いときは、行が出ないこと。
  - 予定数量: 限数のdialogと、限数未入力の一覧で、自分のitemだけが開くこと（行ごと）。
  - 追加の画面: memberには、1件のformだけが出ること。参加日が、eventにある日だけで、理由の文が、
    欄の説明として付くこと。開いた場所の日がeventに無いときは、最初の日になること。1件を
    `source: "app"`で渡すこと。eventに日が無いときは、「参加日を入力してください。」で止まること。
    50件、300件、`unready`のときは、formの代わりに、理由を出すこと。hostと、規則が無いときは、
    今までどおりであること。
  - listの「＋」: memberの端末で、dialogが開き、1件を渡すこと。追加を受け付けなくなったら、同じ
    一覧のまま、開かずに理由を出し、受け付けるようになったら、また開くこと（jsdomでは、行を
    使い回す形の一覧にならないので、その形は、下の2つのbrowserの2で確かめる）。
  - focus modeの追加: 通ったときだけ「追加しました」を出すこと。保存の検査が断ったときは、出さず、
    入力を残すこと。50件のときは、入口で止まること。規則が無いときは、今までどおりであること。
  - `useItemEntryGate`、`entryItemContentLocked`、`sharedItemAddedBy`。
- `components/privacyTexts.test.ts`（新規。3件）: 作成の前と参加の前の文面に、追加できること、50件、
  追加した人が残り表示されることがあり、「共有を始めたあなただけ」の古い文が無いこと。
- `src/app/commands/useMapEditorCommands.test.tsx`（3件を足した）: focus modeからの追加が、保存の
  時点の一覧へ1件を足すこと。断られた追加が、実行列を変えず、結果を返さないこと。断られたかを
  聞くときに、eventの名前と新しいitemを渡すこと。
- `domain/syncState.test.ts`（5件を足した。「追加した人」の文）、`domain/itemEntryRules.test.ts`
  （3件を足した。新しい参加日と「アイテム更新」の理由、改めた文）、
  `data/sharingSync.memberAdd.test.ts`（45件から47件。itemごとの追加した人が、どの端末にも分かる
  こと。roomが開いている間に上限に達したとき、serverの答えの前から、画面へ伝わること）。
- 2つのbrowser（`tests/sharing-browser/sharing-member-add.spec.ts`。新規。4件。emulatorと、共有を
  有効にしたbuild）:
  1. memberが、listの「＋」から1件を追加する。serverのitemに`createdByUid`、member文書の一覧に
     IDが入る。hostの端末に届き、お知らせと、「追加した人: （ニックネーム）さん」が出る。memberは、
     自分のitemの題名を変えられ（参加日の選択は、eventの日だけ）、hostへ届く。memberは、hostの
     itemの内容を変えられず、削除を断られる。3台目（別のmember）は、追加されたitemの内容を
     変えられず、削除を断られる。memberが、自分のitemを削除する（一覧のIDは残る）。
  2. member文書の一覧を49件にしておき、追加の画面から、50件目を追加する（参加日は、eventの日
     だけ）。直後に、listの「＋」が、開かずに50件の理由を出し、追加の画面が、formの代わりに理由を
     出す。hostの「＋」は、今までどおり開く。
  3. 追加したmemberが退出した後も、itemがserverとhostの端末に残り、hostのdialogに「追加した人:
     いまは参加していない人」が出て、hostが削除できる。
  4. 幅375pxで、追加の画面（参加日、理由の文）、編集のdialog（「追加した人」、参加日、閉じている
     理由）、断る文が、幅に収まり、横のscrollが出ないこと。keyboardで、入力、参加日への移動、
     「リストに追加」と「確認して保存」の実行（Enter）、dialogを閉じる（Escape）ができること。
- `tests/sharing-browser/sharing-sync.spec.ts`（既にある試験の期待を、段3の動きへ改めた）: memberの
  端末で、他人のitemの内容の変更と削除が断られるときの文（改めた文）。表からの「アイテム更新」の
  文（専用の文）。地図のpopupの「新規アイテム追加」は、memberの端末で、断られずに、dialogが開く。
- 計画にあって、作っていない試験:
  - 2つのbrowserで、hostの「アイテム更新」の後も、memberが追加したitemが消えないこと（表を読む
    口が要る）。確かめてあるのは、別々の2つである: memberの追加が、`source`が`app`、保護設定が
    `full`で作られること（emulatorの`sharingMemberAdd.emulator.test.ts`）と、「アイテム更新」が、
    `full`のitemを消さないこと（共有より前からある`src/features/events/`の`updateDiff.test.ts`、
    `updateApply.test.ts`）。2つを通して確かめた試験は、無い。
  - 地図のpopupからの追加を、最後まで行う試験（2つのbrowserでは、dialogが開くところまで。追加の
    処理は、listの「＋」、focus modeと同じ`handleAddItemFromFocusMode`を通る）。focus modeからの
    追加は、integrationだけで、2つのbrowserの試験は無い。
  - 作成のdialogとroomの画面に、設定が増えていないことの試験（その2つのcomponentは、変えて
    いない。文面だけが変わる）。地図に、追加した人の印が増えないことの試験（地図のcodeは、編集の
    入口の判定だけを変えた）。
  - 300件の拒否を、画面で確かめる試験（unitにある。画面は、50件と同じ場所で、理由の文だけが
    違う）。

確かめないもの、未確認のまま残るもの:

- 性能4群は、測らない（`SHR-DEC-056`。15章）。行の描画と、入力の規則の購読に触れるので、性能は
  未確認のままである。
- 読み書き回数は、段10で、`npm run measure:sharing-emulator`の想定へ足して測った（2026-12-19。
  emulatorの値。運用計画8.6）。
- 2人が同時に追加して、roomの合計が300件を超える場合（rulesでは守れない。要件4.14）。
- 段2の時点で、試験が無かったもの: memberの端末の画面からの追加（段3で、入口を開け、上の
  「段3で作った試験」を足した）。いまも、試験が無いもの: removeされた
  人のitem（退出だけを試した。rulesの試験には、removeがある）。つながっていない間に追加し、tabを
  開き直した場合は、段2の続きで直し、試験を足した（上の「段2の続きで作った試験」）。実際の
  browserのIndexedDBで、tabを開き直す形の試験は、無い（控えの保存は、作り物のIndexedDBで試した）。
- 実際のaccount、test用project、Androidの実機での確認は、段11で行う。
- screen readerと、browserの200% zoom、Androidでのkeyboardの操作（`AGENTS.md`により、確認の対象に
  しない）。

### 6.2f 実行列のitemの受け渡し

2026-12-17に追加した（`SHR-HAND-001`〜`SHR-HAND-018`。server契約は`sharing-fs-v3`。
[protocol](./sharing-feature-protocol.md) 3.13、4.5、5.7、5.11。設計19.3〜19.8）。rulesとrulesの試験は、
2026-12-17に作った（段1。下の「rules」の箇条は、作った試験の内容である）。clientは、同じ日の段4で、
申し出の読み書き、状態の計算、監視、端末の記録まで作り、その試験を作った（下の「段4で作った
試験」）。段5で、端末の実行列を変える口と、その試験を作った（下の「段5で作った試験」）。段6
（2026-12-18）で、申し出る・応じる画面と、その試験を作った（下の「段6で作った試験」）。段7（同じ日）で、
受託アイテムの表示、位置を決める画面と、その試験を作った（下の「段7で作った試験」）。それ以外の、
unitから後の箇条（限数、「残り」、後始末）は、作る試験の計画で、試験は、まだ無い（`NOT AVAILABLE`）。

rules（emulator。`npm run test:sharing-rules`。段1。`firebase/tests/rules-handoffs.test.mjs`。
`package.json`の`test:sharing-rules`へ、pathを書き足した）:

- 通るもの: active memberによる`give`と`take`の作成。「誰でも」（`takerUid`がnull）の`give`。
  protocol 4.5の表の各遷移（取り消す、受ける、断る、`done`、終わった申し出の開き直し）。active memberの
  read。渡す側、受け取る側、hostによる削除（hostは、roomの状態によらない）。
- 拒否されるもの（protocol 6.2）: memberでない人・退出した人・別のroomの人のread／write、IDと中身の
  不一致、他人を名乗る申し出、相手でない人による受諾、2回目の受諾（2人が同時に受けたときの、後の
  1人）、「誰でも」の申し出を断ること、終わった申し出への応答、`rowVersion`を進めない更新、未知fieldと
  未知の`status`、`take`で`takerUid`がnullのもの、`holderUid`と`takerUid`が同じもの、`closed`／
  期限切れのroomでのwrite、server gateがOFFのときのwrite、当事者でもhostでもない人による削除。
- 退出とremoveの書込に、申し出の削除を足した後も、今までの退出とremoveの試験が通ること。
- 2026-12-17に決まった点（`SHR-DEC-060`、`SHR-DEC-062`）: `accepted`の申し出の開き直しが拒否される
  こと。受諾で`takerUid`を書き換える更新が拒否されること（「誰でも」の申し出を受けた後も、`takerUid`は
  nullのままである）。開き直しで、`createdAt`がserver時刻になること。開き直し以外で`createdAt`を
  変える更新が拒否されること。`dayKey`が日ごとの設定に無い申し出が、rulesでは通ること（端末が
  使わないことは、unitで確かめる）。
- rulesが、参照する文書の数の制約に収まること（routeが10件と、申し出が30件を、退出の1つの書込で
  削除する）、`handoffId`の長さと文字（128文字のuidと、合わせて1,500 byteになるitem ID。`-`、`_`、
  空白、日本語を含むitem ID）も、ここで確かめた（protocol 6.3）。式の数は、数える手段が無いので、
  emulatorで、どの書込も上限のerrorにならないことだけを見ている。
- 段1で、上のほかに足した試験: hostも、memberの1人として、申し出て、受けられること。渡す側が、
  自分の「誰でも」の申し出を受けられないこと。受けた人、断った人を、他人の名前にする更新の拒否。
  取り消すと`done`で、`status`、`rowVersion`、`updatedAt`以外を変える更新の拒否。`open`の申し出へ、
  新しい申し出を上書きする更新の拒否。「誰でも」の申し出を受けた人（`respondedByUid`）が、`done`に
  でき、削除できること。当事者でない申し出を、退出の書込で削除する更新の拒否。退出した人が
  残した申し出を、hostと相手が削除できること。期限切れのroomからの退出で、自分の申し出を削除できる
  こと。作成の途中（`initializing`）のroomでの申し出の拒否。itemの文書が無い申し出と、実行列に無い
  itemの申し出が、rulesでは通ること（端末が使わないことは、unitで確かめる）。
- 2026-12-17に決まった点（`SHR-DEC-065`）: 相手（`give`の`takerUid`、`take`の`holderUid`）が、roomに
  いない人、別のroomの人、退出した人、removeされた人である申し出の作成が、拒否されること。hostを
  相手にした申し出と、参加し直した人を相手にした申し出が、通ること。開き直しでも、相手を確かめる
  こと（相手がいない「誰でも」への開き直しは、通る）。相手が退出した後の、取り消しと受諾は、
  rulesでは通ること。

unit（段4、5、7、8、9）:

- 申し出の状態の計算（新しい`domain/handoffs.ts`の試験。段4）: 立場（渡す側、受け取る側、当事者で
  ない人）と、`kind`と、`status`の組み合わせから、「自分宛ての申し出」「自分が出した申し出」
  「受託アイテム」「申し出中の印を出すitem」「自分の端末がこれから行う出し入れ」が求まること。
  開き直し。反映済みの記録（同じ版では1回だけ。渡した後にもう一度入れたitemを、外さないこと）。
  active memberでない人の申し出と、削除されたitemの申し出を、無視すること。受託アイテムの数。
  2026-12-17に決まった点（`SHR-DEC-059`、`SHR-DEC-060`、`SHR-DEC-062`、`SHR-DEC-063`）: 対象の日が
  日ごとの設定に無い申し出を、無視すること。「誰でも」の申し出の受け取った側を、`respondedByUid`から
  求めること。`open`または`accepted`の申し出があるitemでは、新しい申し出を出せないと判定すること。
  受託アイテムを続けて渡して成立したとき、元の申し出を`done`にする、と求まること（断られた、
  取り消した場合は、求まらないこと）。端末の控えから、同じ表示が求まること。
- 同期（`data/sharingSync.test.ts`。作り物のserver。段4）: 申し出る、受ける、断る、取り消す、`done`の
  書込。「誰でも」を2人が受けたとき、通るのは1人で、もう1人の実行列が変わらないこと。つながって
  いない間は、理由を示して断り、outboxへ入れないこと。届いていた申し出が、最後に受け取った内容で
  残ること。再読み込みの後も、反映済みの記録が残ること。その日のrouteを比べ終わっていない端末では、
  出し入れを待つこと。itemが削除されたとき、当事者の端末が申し出を消すこと。つながっていない
  まま開き直した端末が、控えから、自分宛ての申し出、受託アイテム、限数の残りを示し、書込と、
  実行列の出し入れを行わないこと（`SHR-DEC-063`。`sharingRepository.integration.test.ts`でも、
  控えの保存と、roomを外すときの削除を確かめる）。拒否の原因が、`handoff_already_settled`と
  `handoff_target_gone`に分かれること（`SHR-DEC-064`）。
- 実行列への出し入れ（`features/consistency/domain/externalRoutes.ts`の試験。段5）: IDを指定して、
  足す（仮の位置。hallの順に合う位置）、外す、入れ直す。その日のmodeを変えないこと。eventに無いitem、
  その日のものでないitemを、足さないこと。変わらないときは、保存しないこと。drag、範囲選択、
  dialogの操作中は、待つこと。
- 位置を決める計算（段7。作った。下の「段7で作った試験」）: 地図で選んだ位置への入れ直し
  （`utils/mapSmartInsert.ts`。hallまたは優先度が違う位置を断ること）。2列の画面での入れ直し。最初の
  表示位置（focus modeの記録。無ければ、実行列の最初の「残り」のスペース）。
- 限数（段8、9）: 残りの数。これまでの数と今回の購入数からの合計（`utils/purchaseQuantity.ts`）。
  合計が予定の数量になったときの扱い。引継ぎ中でないitemの入力が、変わらないこと。引継ぎ中の限数の
  itemが、受け取った側で「残り」になること（`utils/executionVisitIndex.ts`、
  `features/space-navigation/domain/statusSegments.ts`）。引継ぎ中でない限数のitemと、共有していない
  eventでは、今までどおり、済みとして数えること。

clientとemulator（`npm run test:sharing-client`。段4）:

- 申し出の作成、受諾、`done`、削除が、実際のrulesで通ること。2つのclientが同時に受けたとき、通るのは
  1つであること。退出、remove、終了で、申し出が消えること。

段4で作った試験（2026-12-17。実行計画11.11。上の「unit」の1つ目と2つ目、「clientとemulator」に
当たる）:

- `domain/handoffs.test.ts`（unit。43件）: 文書の読み取り（rulesが通す形を読み、rulesが断る形を
  読まない。`-`、`_`、空白、日本語を含むitem ID）。申し出の判定（作成、`take`のID、終わった申し出の
  開き直し、`open`／`accepted`の間は書かない、同じ申し出の2回目、できない申し出）。遷移の判定（立場と
  `kind`ごとの、受ける、断る、取り消す、`done`。「誰でも」は断れず、受けても`takerUid`はnullのまま。
  先に決着していたとき。済んだ遷移の2回目。文書が無いとき）。使う申し出（memberでない当事者、端末に
  無いitem、日ごとの設定に無い日を除く）。削除する申し出。表示の元（自分宛て、自分が出した、
  受託アイテム、申し出中の印）。出し入れ（立場と状態ごとの版。同じ版では1回。渡した後に入れ直した
  itemを外さない。渡す側が`done`まで見ていなかったとき。開き直しの後）。反映済みの記録の掃除。
  続けて渡したとき（成立で元を`done`。`open`、断られた、取り消した、では、しない。受け取る前の
  申し出に惑わされない。時刻が分からない間は待つ）。端末の記録（控えから同じ表示が求まる。自分の
  ものを先に残す。読めない形は、無いものとする）。
- `data/sharingSync.handoffs.test.ts`（unit。作り物のserver。30件。計画では`sharingSync.test.ts`へ
  足すとしていたが、fileを分けた）: 申し出が、出した人と、応じられる人に出ること。受けると、受けた
  端末の実行列へ入り、渡した端末の実行列から外れること。`done`。断る、取り消す、開き直しで、実行列が
  変わらないこと。`take`（申し出た側は、すぐ入る。応じると、渡す側から外れる。断ると、渡す側は
  変わらない）。「誰でも」を2人が受けたとき、通るのは1人で、もう1人は`handoff_already_settled`になり、
  実行列が変わらないこと。rulesの拒否の後に文書を読み直して、決着（`handoff_already_settled`）と、
  文書が無い（`handoff_target_gone`）を分けること。文書では説明できない拒否は、そのcodeのままで
  あること。`open`／`accepted`の間の2つ目の申し出を断ること。itemが渡す側の実行列に無い、日が設定に
  無い、相手がmemberでない、itemが無い、の申し出を、送らずに断ること。相手が退出していたことを、
  拒否の後に見つけること。つながっていない間は、`network`で断り、送らず、outboxへ入れず、表示は
  最後に受け取った内容で残ること。追っていないroomへの操作。反映済みの記録が、開き直しの後も残り、
  入れ直したitemを外さないこと。つながっていないまま開き直した端末が、控えから示し、書込も、
  出し入れも行わず、つながると、serverの内容に置き換えて、出し入れを行うこと。別のaccountの控えを
  使わないこと。roomが終わると、記録を消すこと。中身が変わったときだけ、記録を書き直すこと。
  memberでない当事者、知らないitem、設定に無い日の申し出を使わないこと。当事者が退出した申し出を
  使わないこと。itemが削除された申し出を、当事者の端末が消し、当事者でない端末は消さないこと。
  「後で」と答えた出し入れを、後で行うこと。routeを比べ終わっていない日は、比べ終わるまで待つこと
  （`SHR-DEV-005`）。出し入れの口が無い端末（段4のapp）では、実行列が変わらず、反映済みの記録が
  増えないこと。続けて渡して成立すると、元の申し出が`done`になり、断られた／取り消した場合は、
  変わらないこと。
- `data/sharingRepository.integration.test.ts`（足した4件。43件になった）: 端末の記録の保存、置き換え、
  削除、読めない形、roomを端末から外すときの削除。
- `data/sharingHandoff.emulator.test.ts`（emulator。実際のrules。9件。`package.json`の
  `test:sharing-client`へ、pathを書き足した）: 作成、受諾、`done`（保存された文書のfieldと時刻）。
  当事者でない人の受諾を、送らないこと。断る、別の人の`take`としての開き直し、取り消す、`take`の
  成立と`done`。memberでない人を相手にした申し出を、rulesが断ること。当事者とhostは削除でき、
  当事者でないmemberは削除できないこと。「誰でも」を2つのaccountが同時に受けたとき、通るのは1つで
  あること。listenerへ届くこと。同期のsessionどうしで、受け渡しが成立し、それぞれが自分のrouteを
  送ること。2つの端末が同時に受けたとき、負けた端末の実行列が変わらないこと。itemが削除された
  申し出が消えること。
- 計画にあって、段4では作っていない試験: 退出、remove、終了で、申し出が消えること（後始末のcodeが
  段10のため。rulesの側は、段1の試験にある。段10で作った。下の「段10で作った試験」）。限数の残りを
  控えから示すこと（段8）。受託アイテムの数
  （表示の元の一覧の件数として求まる。数そのものの表示は、段7で作った）。

段5で作った試験（2026-12-17。実行計画11.14。上の「unit」の3つ目に当たる。画面は、まだ無い）:

- `features/consistency/domain/externalRoutes.test.ts`（unit。足した23件。33件になった）: 足す
  （同じhallと優先度のitemの最後の次。実行列にそのhallのitemが無いときは、hallの順に合う位置。同じ
  スペースのitemがあれば、その並びへ入る。同じスペースのほかのitemを、連れて入らない。hallごとの
  訪問先の一覧にも入る。既に入っていれば、保存しない。eventに無いitemと、その日のものでないitemは、
  できない。実行列がまだ無い日、地図の無い日、地図を選ぶ必要がある日）。外す（1件だけ。残りの順は、
  変わらない。スペースの先頭を外すと、残ったitemが位置を引き継ぐ。hallごとの訪問先の一覧からも
  外れる。無ければ、保存しない）。入れ直す（同じhallと優先度のitemの前と後。別のhallの位置は、
  断る。2つとも実行列に無ければ、断る。既にその位置なら、保存しない）。いくつかの変更を、順に、
  1つの保存にすること。元へ戻る変更の並びは、保存しないこと。その日のmode、ほかの日、item、ほかの
  eventを変えないこと。日の書き方の違い。同じ日が2つの書き方で保存されているときは、「後で」と
  答えて、何も変えないこと。端末に無いevent。
- `app/state/externalRouteAdapter.test.ts`（unit。8件）: 保存の列へ、eventを指定して頼むこと。変更
  ごとの答え。変わらないときは、保存しないこと。列が持つ、その時点の状態から計算すること。列が
  計算をやり直したときは、最後の計算の答えを返すこと。保存できなかったときは、失敗として返ること。
  操作中の判定を、そのまま伝えること。
- `app/state/externalRouteAdapter.integration.test.tsx`（integration。appの保存の列を通す。6件）:
  保存中の数、確認、失敗のお知らせが起きず、画面の状態が、保存した内容になること。その日のmode
  （「実行」）、itemの保護設定、ほかのeventを変えないこと。利用者の編集の制限（guard）が、
  問い合わせを受けないこと。変わらないときは、保存しないこと。利用者の変更の保存の後に、その結果
  から計算すること。保存に失敗したときは、お知らせを出さずに、失敗として返ること。
- `components/SharingPlacementFilter.integration.test.tsx`（integration。足した7件。24件になった）:
  操作中の判定の関数が、何もしていないときは「いいえ」、dragの間、範囲選択の終点を選んでいる間、
  dialog／alertdialog／menuが開いている間は「はい」と答えること。関数が、描き直しの後も同じもので
  あること（appが、1回だけ渡せる）。filterの今ある試験（dragの間、範囲選択の間、dialogの間は
  待つ）は、そのまま通る。
- `data/sharingSync.handoffs.test.ts`（unit。作り物のserver。足した3件。33件になった。端末の
  実行列は、appと同じ計算で変える）: 渡す側の「外す」が、利用者の操作中は行われず、反映済みの記録も
  増えず、操作が終わると、0.25秒以内に行われること。受け取る側の「入れる」が、操作中でも、すぐ
  行われること。外すのを待っている申し出があっても、入れるほうは行われること。今ある試験（「後で」と
  答えた出し入れを、後で行う。routeを比べ終わるまで待つ。口が無ければ、変えない）は、そのまま通る。
- `data/sharingSyncStart.test.ts`（unit。4件）: appが、地図を共有しないときは、受け渡しを追わない
  こと。appが、出し入れの口と、操作中の判定を、2つとも持っているときだけ、sessionへ渡すこと。
- `tests/sharing-browser/sharing-handoff-lists.spec.ts`（2つのbrowser。emulatorと、実際のrules。
  2件。申し出る画面が無いので、成立した後の申し出の文書は、試験が、rulesを通さずに書く）:
  受け取った端末の実行列へ入り（同じhallのitemの後ろ）、渡した端末の実行列から外れること。確認の
  dialogが出ないこと。それぞれが、自分のrouteを送ること。itemの文書の版が、変わらないこと。渡した
  端末で、dialog（同期のpanel）が開いている間は外れず、閉じると外れること。その間も、受け取った
  端末へは、入ること。その日のmodeが、変わらないこと。再読み込みの後も、実行列が同じであること。
  focus modeで、表示している訪問先のitemが外れると、errorにならず、次の訪問先の表示に切り替わる
  こと。focus modeで歩いている実行列へitemが入ると、表示している訪問先はそのままで、「次」に出る
  こと。
- 計画にあって、段5では作っていない試験: 画面からの一連の動き（段6）。位置を決める画面からの
  入れ直し（段7で作った）。dragの途中と、範囲選択の途中に待つことを、実際のappで見ること（判定の
  関数は、integrationで確かめた）。

段6で作った試験（2026-12-18。実行計画11.16。下の「画面」と「2つ以上のbrowser」の計画のうち、
申し出る・応じる画面の分。受託アイテム、位置を決める画面、限数の分は、まだ無い）:

- `domain/handoffTexts.test.ts`（unit。15件）: memberの名前の出し方（nicknameと「さん」。一覧に
  いない人は「ほかのメンバー」）。一覧の行の文（「渡す」、「誰でも」、「引き受ける」）。行の印の種類
  （自分宛て、自分が出した、ほかのmemberどうし。申し出が無い間は、同じ空の値）。失敗の文（つながって
  いない、先に受けた人がいる、取り消されている、既に断られている、返事のない申し出がある、受け渡し
  済み。codeと、申し出の状態から選ぶ。2つのcodeの既定の文と、申し出る前に断る2つの文が、「アイテム」と
  書くこと。初めは「品目」で、`SHR-DEC-096`で改めた）。お知らせの計算（最初の一覧では何も出さない。届いた申し出は1回だけで、画面にも出す。
  受けられた、断られた、取り消された。同じitemで開き直された申し出）。
- `data/sharingSync.handoffNotices.test.ts`（unit。作り物のserverと、実際の同期のsession。9件）:
  応じられる人だけに「届いた」が出ること（出した人と、当事者でない人には出ない）。受けられたとき、
  出した人に「受けました」と「実行リストから外しました」が出て、受けた人に「実行リストへ入れました」が
  出ること。「引き受ける」を申し出た人に、相手が応じる前に、「入れました」が出ること。断られた、
  取り消された。端末を開いたときに既にあった申し出では、出ないこと。itemが自分の実行列にある日の
  求め方と、itemの呼び方（サークル名とタイトル）。相手が退出した申し出が、表示から消え、新しい
  申し出が、残った申し出のために断られ、その理由の文になること。断られた操作の回数を、2つのcodeに
  分けて数えること（`SHR-DEC-064`）。
- `features/map/canvas/cellHandoffMarks.test.ts`（unit。8件）: 申し出が無い間は、同じ空の値。印を
  出すcell。1つのcellに複数あるときの優先（自分宛て、自分が出した、ほか）。右下の隅（左下の四角と
  対称）。ひし形で、自分宛てだけを塗り、ほかのmemberどうしだけを破線にすること。表示（明暗）に合う
  色。
- `components/privacyTexts.test.ts`（unit。足した1件）: 受け渡しの1文が、共有を始める前と、参加する
  前の両方にあること（`SHR-DEC-061`）。
- `domain/diagnostics.test.ts`（unit。足した1件と、直した1件）: 受け渡しの行（出どころ、件数、2つの
  codeの回数）。受け渡しを扱っていないroomは「-」。
- `bridge/sharingBridge.test.ts`（unit。足した1件）: 申し出る、応じるを、sessionへ渡すこと。roomを
  追っていない間は、通信の失敗として断ること。
- `components/SharingHandoffs.integration.test.tsx`（integration。実際の同期のsessionと、作り物の
  server。36件）:
  - panelの節: 申し出が無いときの文。「受ける」「断る」と、iconの印。iconの印が、未読の印を止める
    設定に従わないこと。読み上げ用の領域が無いこと。受けると実行列が動き、断ると動かないこと。
    「誰でも」に「断る」が無いこと。取り消し。「誰でも」を2人が受けたとき、後の人に「先に受けた人が
    います。」が出ること。つながっていない間は、理由を示して断り、一覧が残ること。
  - appの通知: eventを開いている間に届いた申し出を、1回だけ渡すこと。開く前からあった申し出では、
    渡さないこと。渡したitemが外れたときは「外しました」を渡し、「受けました」は渡さないこと。
  - 行の印: 文字と名前。3種類が、色に頼らずに見分けられること（「!」、実線の枠、破線の枠）。
    申し出が終わると消えること。
  - 「メンバーへ渡す」: このtabが追っていないeventでは、入口が出ないこと。dialog（itemの一覧、相手の
    選択、「申し出る」が、相手を選ぶまで押せないこと、結果の文、focusが入口へ戻ること）。「誰でも」。
    「未確認」の印と、選べること。送れなかったitemと、その理由。つながっていない間の拒否。選んだ
    itemが自分の実行列に無いときの文。行のmenuの入口が、自分の実行列のitemにだけ出て、閉じた後の
    focusが、同期のiconへ行くこと。
  - 「このアイテムを引き受ける」: 押すと、申し出が作られ、すぐ自分の実行列へ入り、相手の実行列は
    変わらないこと。結果の文へfocusが移ること。行が別の列へ移ったとき、「入れました」が通知され、
    移った先の印がfocusを引き継ぐこと。ほかの要素がfocusを持っている間は、引き継がないこと。相手が
    panelで「任せる」を押すと、相手の実行列から外れること。申し出が開いている間は、buttonの代わりに文が
    出ること。つながっていない間の拒否。
  - 候補列のfilter: 自分宛ての申し出のitemを隠さず、ほかのmemberどうしの申し出のitemは隠すこと。
  - 地図へ渡す値: 申し出のあるitemと、その種類。
  - 名前・役割・構造のaxeの検査（panelと行の印、相手を選ぶdialog、印を押して開く表示。中程度以上の
    違反が0件）。
- `components/map/MapCanvas.handoffMarks.integration.test.tsx`（integration。4件）: 申し出が無い
  eventでは描かないこと。申し出のあるitemのcellに、cellの四角を渡して描くこと。同じcellでは、
  自分宛てを優先すること。申し出が変わると描き直し、無くなると描かないこと。
- `tests/sharing-browser/sharing-handoff-screens.spec.ts`（実際のappの2つと3つのbrowser。emulatorと、
  実際のrules。3件）:
  - 2つのbrowser（hostとmember）: 共有を始める前と、参加する前の文面に、受け渡しの1文があること。
    hostが、複数選択のbarから渡す（dialog、相手の選択、結果、focusが入口へ戻る）。memberに、通知、
    iconの印、行の印（「受渡!」）が出ること。申し出が開いている間は、どちらの実行列も変わらない
    こと。断ると、どちらも変わらず、hostに「断りました」が出ること。受けると、memberの実行列へ
    入り、hostの実行列から外れ、hostに「受けました」と「外しました」が出ること。「誰でも」の
    申し出に「断る」が無く、hostが取り消すと、memberの一覧から消え、「取り消しました」が出ること。
    memberが「引き受ける」を押すと、すぐmemberの実行列へ入り、通知が出て、行が移った先の印へ
    focusが移り、hostの実行列は変わらないこと。hostがpanelで「任せる」を押すと、panelを閉じた後に、
    hostの実行列から外れること。
  - 2つのbrowser: 画面を幅375pxで読み込み直して、スマートフォン表示で確かめる（幅を途中で
    縮めただけでは、PC表示のままになる。2026-12-18に直した。実行計画11.17）。複数選択のbarの
    「メンバーへ渡す」が、幅の中にあること。「実行」modeのfooterで、スペース一覧のbuttonが
    「ナビ」で、同期のiconが、その右に同じ行で並ぶこと。
    相手を選ぶdialogが、幅375pxで収まり、Escapeで閉じて、何も申し出ないこと。
    つながっているmemberに「未確認」が出なくなること。再読み込みの後も、自分宛ての申し出が残る
    こと。つながっていない間（browserの接続を切る）は、節が端末の控えを示し、「受ける」が理由を
    示して断られ、serverが変わらず、つながった後にも送られないこと。panelが、幅375pxで収まり、
    横にはみ出さないこと。つながり直すと、受けられること。相手（member）が退出すると、hostの
    行の印と、「あなたが出した申し出」が消え、hostの実行列が変わらないこと。
  - 3つのbrowser: 「誰でも」の申し出を、2人が同時に受けると、serverでは1人だけが受けた人になり、
    その人の実行列へだけ入り、もう1人には「先に受けた人がいます。」が出て、実行列が変わらず、
    hostの実行列からは、1回だけ外れること。
- 計画にあって、段6では作っていない試験: 「Aがつながっていない間にBが受けたとき、Aがつながった
  時に外れる」を、実際のappで見ること（同期のsessionのunitは、段4にある）。remove、終了で、表示が
  消えることを、実際のappで見ること（退出は、上にある。serverの文書を消すのは、段10）。送受信を
  担当していないtabを、2つのtabで見ること（入口が、追っているeventでだけ出ることは、integrationで
  確かめた）。スマートフォン表示の長押しのmenuを、実際のappで開くこと（PC表示のmenuは、下の
  「2026-12-18の決定で足した試験」で開く）。`test:a11y`に、受け渡しの画面の場面は足して
  いない（`test:a11y`は、共有を無効にしたbuildの検査で、受け渡しの画面は出ない。axeの検査は、
  上のintegrationで行う）。

2026-12-18の決定（`SHR-DEC-087`〜`097`。実行計画11.18）で足した試験と、直した試験:

- `domain/handoffTexts.test.ts`（unit。17件。2件を足した）: 受け渡しの画面の12の文が、「アイテム」と
  書き、「品目」と書かないこと（`SHR-DEC-096`）。引き受ける申し出に応じるbuttonが「任せる」で、
  申し出た人への文が「…が任せると、」であること（`SHR-DEC-093`）。断られたことのお知らせが、画面にも
  出る（`announce`）こと（`SHR-DEC-091`。今ある試験の期待を改めた）。応じられたことのお知らせの文。
- `domain/handoffs.test.ts`（unit。3件を足した）: `departedHandoffIds`が、相手がmemberでない`open`と
  `accepted`の申し出のうち、自分が当事者のものだけを挙げること。終わった申し出、memberどうしの申し出、
  「誰でも」の申し出、自分が当事者でない申し出は、挙げないこと。自分がmemberの一覧に無い間は、何も
  挙げないこと（`SHR-DEC-092`）。
- `data/sharingSync.handoffs.test.ts`（unit。作り物のserverと、実際の同期のsession。3件を足した）:
  相手が退出した`open`の申し出を、残った側の端末が、10秒たつ前には消さず、たった後に、1回だけ
  消すこと。当事者でないmemberの端末は、消さないこと。消えた後は、同じitemを、別のmemberへ
  申し出られること。引き受けると申し出た人が退出したときは、渡す側（holder）の端末が消し、渡す側の
  実行列は変わらないこと。memberの一覧に無い人の申し出が、10秒たつ前に無くなったときは、何も
  消さないこと。
- `app/state/useAppOverlayController.test.tsx`（unit。jsdom。1件を足した）: `notice`の通知が、成功と
  失敗の通知の時間（2秒）を過ぎても残り、5秒で消えること（`SHR-DEC-089`）。
- `features/app-shell/components/AppOverlayLayer.movePlan.integration.test.tsx`（integration。1件を
  足した）: `notice`の通知が、紫（`bg-purple-700`）で、緑でも赤でもないこと。
- `components/ShoppingItemCard.protectionMenu.integration.test.tsx`（integration。3件を足した）:
  PC表示の長押しmenuが、行の外（`document.body`）に描かれ、どのitemのmenuかを示す見出しがあり、
  buttonが「編集」「削除」だけであること（共有していないとき。「保護設定」は出ない）。中を押しても
  閉じず、「編集」「削除」が働き、外を押すと閉じること。内容確認中（読み取り専用）は、出ないこと
  （`SHR-DEC-088`）。
- `components/SharingHandoffs.integration.test.tsx`と`components/privacyTexts.test.ts`: 文の期待を、
  「アイテム」と「任せる」に改めた（件数は同じ）。
- `tests/sharing-browser/sharing-handoff-screens.spec.ts`（実際のappの2つのbrowser。件数は同じ3件）:
  - 申し出が届いたときの通知が、`notice`の通知（紫）で、成功の通知（緑）ではないこと。
  - memberが断ると、hostの画面に、「…の受け渡しを断りました。」の通知が出ること。
  - PC表示で、hostが、行の長押しmenuを開く。menuが、行の外にあり、どのitemのmenuかを示し、「編集」
    「削除」が画面の中にあって、ほかの要素に隠されず、「保護設定」が無いこと。menuの「メンバーへ渡す」
    から、dialogが開き、そのitemが入っていて、申し出を送れること。閉じた後のfocusが、同期のiconへ
    行くこと。候補列の行（自分の実行列に無いitem）のmenuには、「メンバーへ渡す」が無いこと。
  - 引き受ける申し出の行の文に「任せると、」があり、buttonが「任せる」であること。
  - memberが退出した後、hostの端末が、serverの申し出の文書を消すこと（退出の書込そのものは、まだ
    消さない）。
- 作っていない試験: 残った側の端末が消した後に、もう一度申し出ることを、実際のappで見ること
  （2つのbrowserの試験では、退出の後、ほかのmemberがいないので、申し出る相手がいない。作り物の
  serverの試験にある）。`accepted`の申し出の相手が退出したときに消すことを、同期のsessionで見ること
  （`departedHandoffIds`のunitにある）。参加したばかりの人の申し出を、誤って消さないことを、実際の
  rulesとemulatorで見ること（待つ時間の考え方は、作り物のserverの試験にある）。

共有の画面の文の「品目」を「アイテム」にそろえたとき（`SHR-DEC-098`。2026-12-18。実行計画11.19）の試験:

- 足した試験（unit。2件）: `components/privacyTexts.test.ts`（共有を始める前、参加する前、loginの前の
  文面と、印、受け渡し、追加した人の文が、「品目」と書かず、「アイテム」と書くこと）。
  `domain/itemEntryRules.test.ts`（変更を断る13の理由の文が、「品目」と書かないこと）。
- 文の期待を改めた試験（件数は同じ。試験の中の、画面の文を写した行だけを改めた。40行）:
  unit（`privacyTexts.test.ts`、`itemEntryRules.test.ts`、`shareability.test.ts`、
  `data/sharingSync.test.ts`）、integration（`SharingFlows`、`SharingMapDistribution`、`SharingPanel`、
  `SharingRouteViewButton`、`SharingSync`の各`.integration.test.tsx`）、E2E（`sharing-rooms.spec.ts`、
  `sharing-sync.spec.ts`、`sharing-member-add.spec.ts`、`sharing-device-recovery.spec.ts`）。
- 改めていないもの: 試験の中の、作り物のdata（itemのIDの「品目 1」「品目-1」、表の名前の「品目表」）と、
  説明のcomment。受け渡しの文が「品目」と書かないことを見る試験（`handoffTexts.test.ts`）。
- この文書と、設計、契約、対応表の本文は、説明の言葉として「品目」を使い続ける（画面の文を写した箇所
  だけを、「アイテム」に改めた）。

段7で作った試験（2026-12-18。実行計画11.22。下の「画面」と「2つ以上のbrowser」の計画のうち、
受託アイテムと、位置を決める画面の分。限数の分は、まだ無い。2026-12-19に、利用者の決定
`SHR-DEC-103`〜`119`で、期待を改めた所と、足した試験がある。この一覧の後の「段7の決定で改めた試験」に
書いた。この一覧の文は、決める前の試験の内容である）:

- `domain/handoffs.test.ts`（unit。5件を足した）: 「片付ける予定」の記録。受け取った`accepted`の
  申し出だけを、そのときの版で覚えること。渡した側の申し出、`open`の申し出は、覚えないこと。
  `accepted`でなくなった申し出の予定を捨てること。書くべき申し出の求め方。端末の記録の検査が、
  この項目を受け付け、形が違うものを断ること。
- `data/sharingSync.handoffs.test.ts`（unit。作り物のserverと、実際の同期のsession。8件を足した）:
  受け取った人が購入状態を変えると、その端末が`done`を書き、itemは実行列に残ること。「後回し」でも
  同じであること。限数で買った数だけを変えても、`done`になること。金額とメモだけの変更では、ならない
  こと（記録そのものは、serverへ届く）。内容の変更、渡した人の変更、別のitemの変更では、ならないこと。
  つながっていない間の変更では、書かず、一覧が控えのまま残り、端末の記録に予定が残り、つながった後に
  `done`を書いて、予定を消すこと。appを閉じてから、つながったときも、書くこと。ほかの理由で
  `accepted`でなくなった申し出の予定を、捨てること。
- `features/consistency/domain/externalRoutes.test.ts`（unit。5件を足した）: 訪問先の並びを読む関数
  （`readExternalRoutePlaces`）が、listの画面と同じ並びを、訪問先ごとに返すこと（スペース、hallと
  優先度の組、itemのID）。その日の地図とhallを返すこと。入れられる場所の計算が出した場所を、
  どれも、入れ直しの計算（`planExternalRouteItems`）が受け付けること。同じスペースにほかのitemが
  あるitemには、場所を出さないこと。eventに無いitem、その日のものでないitemは、待ちの状態になること。
  eventが無いとき、同じ日が2つの書き方で保存されているときは、何も返さないこと。
- `domain/placeSlots.test.ts`（unit。7件。新しいfile）: 入れられる間が、itemと同じhall・優先度の
  訪問先の前後だけであること（`SHR-DEC-101`）。今ある位置の印。同じ組の訪問先がほかに無いとき、
  同じスペースにほかのitemがあるとき、実行列にまだ無いときの状態。最初の表示位置（最後に購入状態を
  変えた訪問先。無ければ、最初の「残り」。それも無ければ、先頭）。
- `components/SharingEntrusted.integration.test.tsx`（integration。実際の同期のsessionと、作り物の
  server。appの計算`readExternalRoutePlaces`と`planExternalRouteItems`を、そのまま使う。21件。
  新しいfile）:
  - 受託アイテム: 無い間は、iconの印もpanelの入口も出ないこと。iconの「託1」と名前、panelの入口、
    window（dialogの名前、panelが閉じること、focusが中へ移ること、読み上げ用の領域が無いこと、行の
    3つのbuttonの名前）。windowで購入状態を変えると、`done`になり、行が消え、itemは実行列に残ること。
    「受託を終える」。つながっていない間は、理由の文と、控えの注記が出ること。windowから、別のmemberへ
    渡せること。Escapeで閉じ、focusがiconへ戻ること。
  - 位置を決める画面: panelで受けた直後に開くこと（地図がある日は、地図から）。断ったときは開かない
    こと。訪問先の行と、入れられる間、入れられない行（優先度が違う）、今の位置。「上へ」「下へ」
    「この位置に決める」で入れ直せること（端より先へは行かない。同じ位置では、押せない）。間を押して
    選べること。地図で選んだ訪問先の後へ入ること。「現在地の目安」（focus modeの記録。無ければ、
    最初の「残り」）。同じスペースにほかのitemがあるとき、同じ組の訪問先がほかに無いときの文。
    実行列に入るのを待つ表示と、開いている間に足されたitemが、一覧へ加わること。Escapeで閉じると、
    windowの「位置を決める」へfocusが戻り、itemは仮の位置のまま残ること。
  - 名前・役割・構造のaxeの検査（windowと、2列の画面。中程度以上の違反が0件）。
- `components/SharingPlaceMap.integration.test.tsx`（integration。地図の部品と、routeの計算は、
  作り物。9件。新しいfile）: 地図の部品へ渡す値（受け取ったitemを除いたrouteの点、itemのスペースの
  枠、「現在地の目安」の枠、スマート挿入と同じ計算の指定）。線と番号を押すと、その訪問先の後を
  答えること。同じ番号に訪問先が重なるときに、選ぶbuttonが出ること。優先度が違う位置を、スマート
  挿入と同じ文で断ること。保存している間は、押しても何もしないこと。itemの場所が地図に無いとき、
  routeの点が足りないとき、計算を待つ間、計算が失敗したときの文。拡大と縮小のbutton（上下の限り）。
- `src/components/map/MapCanvas.markedCell.integration.test.tsx`（integration。3件。新しいfile）:
  `markedCell`を渡さない地図では、破線の枠を描かないこと（appの地図の画面は、渡さない）。渡すと、
  そのcellに、強調の枠（実線）とは別に、紫の破線の枠を描くこと。値が変わると描き直し、無くなると
  描かないこと。
- `components/SharingHandoffs.integration.test.tsx`（integration。2件を足し、1件に期待を足した。
  38件）: 「引き受ける」を申し出た直後に、位置を決める画面を頼むこと。申し出が失敗したとき
  （つながっていない）と、画面を置く場所が無いときは、頼まないこと。
- `tests/sharing-browser/sharing-entrusted-place.spec.ts`（実際のappの2つと3つのbrowser。emulatorと、
  実際のrules。2件。新しいfile）:
  - 2つのbrowser（地図がある日。PC表示）: 受けると、位置を決める画面が、地図で開くこと。地図の番号を
    押すと、その訪問先の後へ入り、自分のrouteがserverへ届くこと。2列の画面へ切り替え、dragして
    離すと、その位置へ入ること。keyboardで「下へ」と「この位置に決める」を押して、入れ直せること
    （決めるまでは、実行列が変わらないこと）。Escapeで閉じると、focusが同期のiconへ行くこと。iconの
    「託1」と名前、panelの入口「受託アイテム（1件）」、window。windowのcardに、複数選択のcheckboxが
    無いこと。「位置を決める」で同じ画面が開き、Escapeで、そのbuttonへfocusが戻ること。windowで
    購入状態を変えると、serverの申し出が`done`になり、windowが空になり、iconの印が消え、itemは
    実行列に「購入済」で残ること。
  - 3つのbrowser（地図が無い日。受け取る側は、幅375pxのスマートフォン表示）: 受けると、2列の画面が
    開き、地図への切り替えが無いこと。画面と、2つの列、buttonが、幅の中に収まり、横にはみ出さない
    こと。「上へ」と「この位置に決める」で入れ直し、routeがserverへ届くこと。2件目を受けると、iconが
    「託2」になること。windowが、幅の中に収まること。「受託を終える」で`done`になり、「託1」になる
    こと。「別のメンバーへ渡す」から、3人目へ申し出て、3人目が受けると、3人目の実行列へ入り、渡した
    人の実行列から外れ、3人目のiconに「託1」が出ること。
- `tests/sharing-browser/sharing-handoff-screens.spec.ts`（段6の3件。試験を直した）: 受けた後と、
  「引き受ける」を申し出た後に、位置を決める画面が開くようになったので、決めずに閉じてから、今までの
  確認を続ける。今までの期待は、外していない。足した期待: 「引き受ける」の後、画面が開いている間は、
  focusがその画面の中にあり、閉じると、引き受けた行の印へfocusが行くこと。2人が同時に受けたとき、
  受け取れた人にだけ、画面が開くこと。
- 計画にあって、段7では作っていない試験: 再読み込みの後の、受託アイテムの数とwindow（控えからの
  一覧は、段4のunitにある）。itemの場所が地図に無いときに、2列の画面へ案内することを、実際のappで
  見ること（integrationにある）。地図の線を押すこと、同じ番号に重なった訪問先を選ぶことを、実際の
  appで見ること（番号を押すことは、上にある）。つながっていない間に購入状態を変え、つながった後に
  外れることを、実際のappで見ること（同期のsessionのunitにある）。`test:a11y`に、これらの画面の
  場面は足していない（共有を無効にしたbuildの検査のため。axeの検査は、上のintegrationで行う）。

段7の決定で改めた試験（2026-12-19。実行計画11.23。利用者の決定で動きが変わった所は、期待を改め、
決めた動きの試験を足した。今ある試験は、弱めていない）:

- `domain/handoffs.test.ts`（unit）: 「用が済んだ」の判断（`purchaseDealsWithItem`。`SHR-DEC-107`）。
  「購入済」「売切」「欠席」「限数」へ変えたとき、限数の買った数を変えたときは、当たること（「限数」と
  買った数の部分は、段8で、当たらない、に改めた。下の「段8で作った試験」）。「後回し」
  「遅参」「未購入」へ変えたとき、何も変わっていないときは、当たらないこと。「片付ける予定」に入った
  申し出が、そのitemの分だけ、受託アイテムから外れ、版が違う申し出は外れないこと（`SHR-DEC-108`）。
- `domain/placeSlots.test.ts`（unit）: 最初の表示位置が、最後に購入状態を変えたitemの訪問先、focus
  modeの記録の訪問先、最初の「残り」、先頭の順であること（`SHR-DEC-114`）。
- `data/sharingSync.handoffs.test.ts`（unit。作り物のserverと、実際の同期のsession）:
  - `SHR-DEC-107`: 「後回し」「遅参」「未購入」へ変えても、受託が続き、「片付ける予定」も立たない
    こと。その後で「購入済」にすると、終わること。「売切」「欠席」でも終わること。予定が3つのitemを、
    買った数1の「限数」にすると、終わること（段8で、終わらない、に改めた。`SHR-DEC-122`）。
  - `SHR-DEC-119`: 変えた後、約3秒までは受託が続き、一覧の`leaving`にそのitemが入り、約3秒で`done`に
    なること。循環クリックの順に「購入済」「売切」「欠席」「後回し」と進めたとき、途中では終わらず、
    「後回し」で落ち着いた後も終わらないこと。1周して「未購入」へ戻ったとき（つながっていない間。
    serverの持つ状態へ戻る）も、終わらないこと。「購入済」から「売切」へ進めたとき、最初の変更の
    時刻では判断されず、最後の変更から約3秒で終わること。「後回し」の間の金額の変更が、購入状態の
    変更に数えられず、その後の「購入済」で終わること。serverが断って端末が戻した変更（予定が1つの
    itemの「限数」）では、終わらないこと。
  - `SHR-DEC-118`: windowを開いている間（`keepEntrusted`）は、どれだけ待っても終わらず、`leaving`に
    入り、閉じると終わること。閉じた時の状態が「遅参」なら、終わらないこと。windowを開く直前に
    変えた分も、閉じるまで待つこと。つながっていない間に閉じると、一覧からすぐ外れ、端末の記録に
    予定が残ること。
  - `SHR-DEC-108`: つながっていない間に判断されたitemが、一覧からすぐ外れ、つながった後に`done`に
    なること。再読み込みの後、serverへ届く前でも、一覧に戻らないこと。
  - `SHR-DEC-114`: 最後に購入状態を変えたitemを答えること（尋ねたitemの中から。金額だけの変更、
    ほかのmemberの変更は数えない。別のroomは無い）。再読み込みの後は、serverの記録から答えること。
- `data/sharingSync.handoffNotices.test.ts`（unit）: 「実行リストへ入れました」のお知らせにだけ、
  入ったitemのIDが付くこと（`SHR-DEC-116`）。
- `components/SharingEntrusted.integration.test.tsx`（integration）:
  - windowで購入状態を「購入済」にしても、開いている間は行が残り、「閉じると、この一覧から
    外れます」と出て、閉じると`done`になり、iconの印とpanelの入口が消えること（`SHR-DEC-118`）。
    循環クリックで「後回し」まで進めると、途中は文が出て、「後回し」で消え、閉じても受託が続くこと。
  - windowを開かずに変えたときは、約3秒後にiconの印が消えること（`SHR-DEC-119`）。
  - 「後回し」「遅参」「未購入」では、行が残ること（`SHR-DEC-107`）。
  - つながっていない間に、「購入済」にして閉じると、serverへ届く前に、iconの印と入口が消え、
    つながった後に`done`になること（`SHR-DEC-108`）。
  - windowを閉じると、panelが開き、入口へfocusが行くこと。受託アイテムが無くなっていれば、panelへ
    行くこと。位置を決める画面からwindowへ戻るときは、panelが開かないこと（`SHR-DEC-105`）。
  - 地図で、訪問先の前へ入れられること（先頭も。`SHR-DEC-109`）。
  - 「現在地の目安」が、何も変えていないときは最初の「残り」、focus modeの記録、listでの購入状態の
    変更（「後回し」も）の順に強くなり、金額だけの変更と、ほかのmemberの変更では動かないこと
    （`SHR-DEC-114`）。
  - 受けて画面が開くとき、「実行リストへ入れました」が、appの通知へ出ず、お知らせには残ること。
    画面が開かないとき（別の端末で受けた）は、出ること（`SHR-DEC-116`）。
  - スマートフォン表示の2列の画面（`SHR-DEC-113`）: PC表示では、名前も説明も全文で、印のbuttonが
    無いこと。スマートフォン表示では、スペースは全部出て、サークル名は「ⓘ」を押した行にだけ開く
    こと（`aria-expanded`、focusが動かないこと）。「📍」と「✕」に、目に見えない文があること。
    受け取ったitemの名前が、押すと開き、選ぶbuttonの名前には残ること。「？ 使い方」で、説明が開閉
    すること。buttonで入れ直せること。地図の画面では、畳まないこと。畳んだものを開いた状態の、axeの
    検査（中程度以上の違反が0件）。
- `components/SharingPlaceMap.integration.test.tsx`（integration）: 線を押すと、その訪問先の後を
  答えること。番号を押すと、前か後かを尋ね、選んだ側を答えること。「やめる」で、何も答えずに問いが
  消えること。同じ番号に重なった訪問先を選ぶと、問いへ進むこと。優先度が違う番号は、押した時に
  断ること。保存している間は、押しても何もしないこと（`SHR-DEC-109`）。
- `tests/sharing-browser/sharing-entrusted-place.spec.ts`（実際のapp。emulatorと、実際のrules）:
  - 2つのbrowser: 受けて画面が開いている間、「実行リストへ入れました」の通知が出ないこと。地図の
    番号を押すと、「1番（東A-02a）の前と後の、どちらへ入れますか？」と出て、押しただけでは何も
    変わらないこと。「やめる」「前へ」（先頭へ入る）「後へ」。windowで「購入済」にすると、行が残り、
    文が出て、4秒待ってもserverの申し出が`accepted`のままで、閉じると`done`になること。閉じると、
    panelが開き、入口が無く、focusがpanelにあること。
  - 3つのbrowser（幅375px）: 2列の画面で、スペースは出て、サークル名は出ず、「ⓘ」で開くこと。
    受け取ったitemの名前が、押すと開き、幅の中に収まること。「？ 使い方」を、keyboardで開閉できる
    こと。開いた説明と、3つのbuttonが、幅の中に収まること。windowで、循環クリックを4回押して
    「後回し」にすると、途中は文が出て、「後回し」で消え、行が2件のまま、serverの申し出が`accepted`の
    ままであること。windowを閉じると、panelの入口へfocusが行き、入口が幅の中に収まること。
- `tests/sharing-browser/sharing-handoff-screens.spec.ts`: 「引き受ける」の直後、位置を決める画面が
  開いている間は、「実行リストへ入れました」の通知が出ず、画面を閉じた後、panelのお知らせにあること
  （`SHR-DEC-116`。今までは、通知が見えることを確かめていた）。
- 作っていない試験: windowを開いたままappを終えたときに、受託が残ること（決めた動きではなく、
  残る限りである。実行計画11.23）。listとfocus modeの、実際の画面での循環クリック（同期のsessionの
  unitと、integrationで確かめた。どの画面も、同じ経路を通る）。
  スマートフォン表示での、指でのdrag（pointerの出来事は、mouseと同じ経路である）。

画面（integration。段6、7、8）:

- 自分の実行列の行の「メンバーへ渡す」（相手の一覧、「誰でも」、「未確認」の表示。複数の行をまとめて
  渡す）。印を押して開く表示の「このアイテムを引き受ける」。
- 同期のpanelの「受け渡し」の節（受ける、断る、取り消す）。同期のiconの、自分宛ての申し出の印と、
  受託アイテムの数（今の数字と色が、変わらないこと）。appの通知が、届いたときに1回だけ出ること。
- listの行と地図のcellの、申し出中の印。候補列のfilterが、自分宛ての申し出のitemを隠さないこと。
- 受託アイテムのwindow（一覧、購入状態の変更、「位置を決める」「受託を終える」「別のメンバーへ渡す」）。
  購入状態か購入数を変えると、一覧から外れること。
- 位置を決める画面（地図と、スペース一覧を元にした2列。buttonでの切り替え。keyboardとbuttonでの操作。
  閉じても、itemが仮の位置に残ること。画面を開いている間に受けたitemが、足されること。listの画面が
  「編集」modeでなくても開けること）。
- 限数の入力の、引継ぎ中の形（これまでの数、今回の購入数）。「事後通販･頒布可否確認」の画面の「渡す」
  （共有中で、対象に、限数で自分の実行列にあるitemが含まれるときだけ出ること。売切だけのときと、
  共有していないeventでは、出ないこと）。
- 送受信を担当していないtabでは、受け渡しの操作が出ないこと。
- 新しい表示に、読み上げ用の領域（`role="status"`、`aria-live`）が無いこと。buttonとdialogの名前、
  focusの位置。`npm run test:a11y`と、画面の試験の中のaxeの検査が通ること（段6、7）。

2つ以上のbrowser（`npm run test:sharing-browser`。段6、7。新しいspec）: 設計19.8の表の各行。

- 「渡す」: Aが渡し、Bが受けると、Bの実行列へ入り、Aの実行列から外れる。Bが断ると、どちらも
  変わらない。Aが取り消せる。
- 「引き受ける」: Bが申し出ると、すぐBの実行列へ入る。Aが応じると、Aの実行列から外れる。応じ
  なければ、2人とも持ったままになり、今の印が出る。
- 「誰でも」: 2人が受けたとき、通るのは1人である（3つのbrowser）。
- Aがつながっていない間にBが受けたとき、Aがつながった時に外れる。それまで、Bの行に印が出る。
- 再読み込みの後も、自分宛ての申し出と、受託アイテムが残る。
- 退出、remove、終了で、申し出と受託アイテムの表示が消える。
- 限数のitemを渡し、受け取った側が買い足すと、合計が全員へ届き、受託アイテムから外れる（段8で作った。
  外れるのは、予定の数を買い終えたときである。`SHR-DEC-122`。下の「段8で作った試験」）。

段8で作った試験（2026-12-19。実行計画11.25。利用者の決定で動きが変わった所は、期待を改めた。今ある
試験は、弱めていない）:

- `domain/handoffMarks.test.ts`（unit。新規）: 残りの数（予定の数量から買った数を引く。買った数が
  未入力、0、予定の数量以上、整数でない、予定が1のとき、限数でない状態では、求めない）。印の文
  （「託 残り3」「受託アイテムです。予定5のうち、残りは3です」）。buttonの名前（「記録後誰かに渡す」）。
  受託アイテムかどうかの判定。
- `domain/handoffs.test.ts`（unit。期待を改めた）: 「用が済んだ」の判断（`SHR-DEC-122`）。「限数」へ
  変えたとき、限数の買った数を変えたときは、当たらないこと。限数から「購入済」になったときは、
  当たること。
- `data/sharingSync.handoffs.test.ts`（unit。期待を改めた）: 予定が3つのitemを、買った数1の「限数」に
  しても、受託が続くこと（`leaving`にも入らない）。限数の買った数を1から2へ変えても、受託が続き、
  合計はserverへ届くこと。その後で「購入済」にすると、`done`になること。
- `components/SharingLimitedCarry.integration.test.tsx`（integration。新規。作り物のserverと、実際の
  同期のsession）:
  - 残りの印: 受け取る前は無く、受けると「託 残り3」と、`title`と目に見えない文が出ること。button、
    読み上げ用の領域ではないこと。限数でない受託アイテム、買った数が未入力の限数（`SHR-DEC-126`）、
    渡す側の自分のitem、追っているroomの外では、出ないこと。買った数を変えると「託 残り2」になり、
    受託が続くこと（iconの「託1」も残る）。「購入済」にすると、印とiconの数が消え、`done`になること。
  - 限数の入力: 受託アイテムでは、「これまでの購入数 2」、「今回の購入数」（空で、focusがある）、
    「合計 - ／ 予定 5」で開き、1を入れると「合計 3 ／ 予定 5（残り 2）」になり、合計3で保存される
    こと。合計が予定と同じになると、「購入済にする」の確認へ進むこと。空、0、整数でない数の文。
    「合計で入力する」で今までの形（値は今の合計）になり、入力欄へfocusが行き、戻せること。受託
    アイテムでない自分のitem、買った数の無い受託アイテム、追っているroomの外では、今までの形で、
    切り替えのbuttonが無いこと。読み上げ用の領域が無いこと。axeの検査。
  - 「記録後誰かに渡す」: 1件の画面で出て、押すと、回答が記録され、画面が閉じ、そのitemで、相手を
    選ぶdialogが開くこと（そこから、申し出がserverへ書かれること）。複数の画面では、選んでいる
    itemのうち、限数で、この端末の実行列にあるものだけが、dialogへ渡ること。当たるitemの選択を
    外すと、消えること。売切のitem、どの実行列にも無いitem、追っているroomの外では、出ず、画面の
    buttonが「キャンセル」「記録」だけであること。axeの検査（1件の画面。複数の画面のcheckboxに名前が
    無いのは、今回より前からで、今回は直していない）。
- `tests/sharing-browser/sharing-limited-carry.spec.ts`（2つのbrowser。新規）: hostが、予定5のitemを
  限数（2）にし、「事後通販･頒布可否確認」の画面で「記録後誰かに渡す」をkeyboardで押し、memberへ
  申し出る。member（幅375px）が受けると、行に「託 残り3」が出る。行の「2/5」を押すと、「これまでの
  購入数 2」の形で開き、今回1を入れると、serverの買った数が3になり、印が「託 残り2」になる。6秒
  待っても、受託が続く（`accepted`のまま。iconは「託1」）。「合計で入力する」と戻すbuttonを、
  keyboardで使える。残り2を入れて「購入済にする」と、`done`になり、印とiconの数が消える。印、入力欄、
  buttonが、幅375pxに収まる。
- 同じspecの2つ目の試験（2026-12-19に足した。計画書11.26）: hostが、設定で、「実行」modeとfocus modeの
  headerとtabの行を隠す。「実行」modeのlist（headerが画面に無い）で、予定5のitemを限数（2）にすると、
  「事後通販･頒布可否確認」の画面に「記録後誰かに渡す」が出て、押すと、相手を選ぶdialogが開き、
  申し出がserverへ書かれる（`open`）。続けて、focus mode（headerが画面に無い）で、訪問先のitemを
  限数（2）にし、同じ画面の「記録後誰かに渡す」を押すと、相手を選ぶdialogがfocus modeの上に開き、
  申し出が書かれ、閉じた後もfocus modeが残る。
- 同じspecの3つ目と4つ目の試験（2026-12-19に足した。計画書11.27）: 同じスペースに、hostの実行列の
  itemが2つある。listの「実行」modeと、focus modeのそれぞれで、スペースの「全限数」を押し、2つの
  itemの買った数を順に入れると、「事後通販･頒布可否確認」の、複数のitemの画面が開き、「記録後誰かに
  渡す」が出る。itemを1つも選んでいない間は、出ない。押すと、相手を選ぶdialogに2つのitemが並び、
  相手を1回選ぶと、「2件の申し出を送りました。」と出て、2つの申し出がserverへ書かれる（`open`）。
  2つのitemは、serverでも、買った数2の限数である。focus modeは、閉じた後も残る。
- 同じspecの5つ目から8つ目の試験（2026-12-19に足した。計画書11.28）:
  - 複数のitemの画面で、2つ目のitemの選択を外し、1つ目だけ回答を選んで「記録後誰かに渡す」を押すと、
    相手を選ぶdialogに1つ目だけが並び、「1件の申し出を送りました。」と出て、serverの申し出が1つで
    あること（listの「実行」mode）。
  - 限数（2/5）のitemと、未購入のitemがあるスペースで「全売切」を押すと、画面には未購入だったitem
    だけが出て、「記録後誰かに渡す」が出ないこと。「記録」の後、serverで、限数のitemは限数のまま、
    もう1つは売切で、申し出が無いこと（listの「実行」modeと、focus modeの訪問先）。
  - focus modeの地図のマスから、訪問先でないスペースを一時的に開き（「一時表示・全フェーズ」）、
    「全売切」を押すと、画面に2つのitemが出て、「記録後誰かに渡す」が出ないこと。「記録」の後、
    serverで、2つとも売切で、申し出が無いこと。この試験は、直す前のcodeでは、buttonが出て、落ちる
    （修正を外して流し、確かめた）。
- `components/FocusMode.postEventHandOver.integration.test.tsx`（integration。新規。2件）: focus modeが、
  画面へ足す操作へ、itemを読み直す関数を渡すこと。地図のマスから開いたスペースの「全売切」では、
  画面が持つitemは限数のままで、読み直すと売切であること。訪問先の「全売切」では、限数のitemが
  画面に入らないこと。
- `components/SharingLimitedCarry.integration.test.tsx`へ足した2件: listとfocus modeが足す形
  （`postEventHandOverFor`）で、画面を開いたときに限数で、今は売切のitemには、buttonが出ないこと。
  開いたときの状態に関わらず、今、限数のitemには、出ること。
- 作っていない試験: listの画面そのものへ、「記録後誰かに渡す」を置いたintegration（listとfocus modeは、
  同じ1行で、同じ部品を渡している。どちらの画面も、上のbrowserの試験で通る）。
  機能フラグがOFFのbuildで、新しい部品が入らないことは、今ある`test:a11y`・`test:browser:functional`
  （共有を無効にしたbuild）が通ることで見る。

段9で作った試験（2026-12-19。`SHR-HAND-014`、`SHR-DEC-127`〜`130`。実行計画11.29）:

- `utils/carriedOverItems.test.ts`（unit。新規。7件）: 残りの数（集合にあって、限数で、買った数が
  入っているときだけ。ほかは0）。訪問先の索引（`executionVisitIndex`）の2つの数: 集合が無いときは
  今までと同じ、集合にある限数のitemは「購入済み」に数えず、単価 × 残りの数が「残りの合計」に入る、
  買い足し・買い終えで差分が合う、集合が変わったときは2つの数だけを求め直して訪問先は同じobjectの
  まま、itemと集合が同時に変わっても合う。
- `features/space-navigation/domain/statusSegments.carriedOver.test.ts`（unit。新規。7件）: 区分
  （集合にある限数は「unvisited」。買った数が未入力なら「limited」のまま。ほかの状態は今までどおり）、
  件数と帯、スペース一覧のentry。entryの差分の計算は、集合が同じなら何も作り直さず、変われば全部を
  作り直し、買い足しでは、そのentryだけを作り直す。focus modeの3つのphaseへ集合が渡る。focus modeの
  地図のマス（`summarizeFocusCell`と、差分の計算）が、「済」にせず、集合が変わると求め直す。
- `components/SharingLimitedCarry.integration.test.tsx`へ足した7件（integration。fake serverと、
  実際のsync session）: 受け取った側で、footer（`SummaryBar`）が「0 / 2 件購入済み」「残りの合計
  ¥2,000」になり、区分が「unvisited」になること。買い足しても、受託している間は変わらないこと
  （`SHR-DEC-127`）。買い終える、または「受託を終える」で、今までの数え方に戻ること。渡した側の画面、
  限数でない受託アイテム、追っているroomの外では、変わらないこと。集合は、中身が変わるまで同じobjectで、
  何も無くなると、いつもの空の集合に戻り、下の画面を作り直さないこと。
- `tests/sharing-browser/sharing-limited-carry.spec.ts`へ足した1件（2つのbrowser。specは9件）:
  hostが限数（2/5）にして渡したitemを、memberが受けた後、memberの実行列のfooterが「1 / 2 件購入済み」
  「残りの合計 ¥1,500」、スペース一覧の、そのスペースが「未1」になること。hostの画面のfooterは、
  今までどおりであること。focus modeで、cardに「託 残り3」の印が出て、footerとスペース一覧が同じ数に
  なること（`SHR-DEC-130`）。1冊買い足しても「購入済み」に数えず、「残りの合計」が¥1,000になること。
  「受託を終える」と、「2 / 2 件購入済み」「¥0」に戻り、印が消えること。
- 今ある試験（`executionVisitIndex.test.ts`、`statusSegments.test.ts`、
  `navigatorEntriesProjector.test.ts`、`focusCellState.test.ts`、`SummaryBar.integration.test.tsx`、
  focus modeとスペース一覧のintegration）は、変えていない。集合を渡さないときに、結果が今までと同じで
  あることは、これらが通ることで見る。
- 作っていない試験: focus modeの終わりの画面（`FocusModeStateViews`）と、訪問先の見出しの色
  （`FocusModePanels`）を、引継ぎ中のitemで見るintegration（同じ関数`isCarriedOverToBuy`を使っている。
  見出しの色は、上のbrowserの試験の画像で見た）。focus modeの地図のマスを、実際のappで見ること
  （unitでは、見ている）。

段10で作った試験（2026-12-19。`SHR-HAND-016`、`SHR-DEC-131`〜`133`。実行計画11.30）:

- `data/roomService.test.ts`へ足した9件（unit。fake server。fake serverは、rulesと同じく、memberに
  よる、無い申し出・当事者でない申し出の削除を断る）: 退出が、自分が当事者の申し出（自分が出したもの、
  自分宛てのもの、「誰でも」を自分が受けたもの）だけを、退出と同じ書込で消し、ほかの人どうしの申し出を
  残すこと。書込が断られたとき、一覧を読み直して、2回目で退出すること。ほかの失敗、2回目の断り、
  申し出を入れていない書込の断りでは、やり直さないこと。申し出の一覧を読めないerrorを返し、退出しない
  こと。100件を超える申し出を、退出の前に消すこと。終了が、memberの削除の前に、全部の申し出を消し、
  もう一度行えること。終了が、申し出の一覧と削除で止まった後に、やり直せること。removeが、対象の
  memberの申し出だけを、同じ書込で消すこと（もう無い申し出の名前が入っていても、hostの書込は通る）。
  removeが、申し出の一覧を読めないとき、対象を外さないこと。
  - 期待を改めた試験（仕様の変更に合わせたもの。1件）: removeの、serverへの呼び出しの並びに、
    `listHandoffs`が入った。
- `domain/handoffs.test.ts`へ足した1件（unit）: 当事者が1人も残っていない申し出を、状態を問わず
  挙げること（`abandonedHandoffIds`）。
- `domain/handoffTexts.test.ts`へ足した10件（unit）: いなくなった人のお知らせの文と、通知を出すか
  どうか（4つの場合）。渡したitemを受け取った人がいなくなったお知らせが、ほかのお知らせの後に並ぶ
  こと（画面の通知に残すため）。当事者でない人、終わっていた申し出、自分がいなくなった場合に、出さないこと。
  当事者が全員roomにいる申し出を、説明済みにしないこと。名前を知らない人の呼び方。退出の確認に足す
  文（3つの形と、無いとき）と、数え方（自分だけに宛てたものは数え、「誰でも」宛ては数えない）。
- `data/sharingSync.handoffs.test.ts`へ足した1件（unit。実際のsync session）: 当事者が1人も残って
  いない申し出を、hostの端末だけが、10秒待ってから消すこと。
- `data/sharingSync.handoffNotices.test.ts`へ足した6件（unit。実際のsync session）: 相手が退出した
  ときのお知らせが、出した人には通知つきで、答えられた人にはpanelだけに出ること。退出が申し出を
  消さなかった場合（消し残り）でも、同じお知らせが1回だけ出ること。渡したitemを受け取った人が
  いなくなったとき、実行列が自動では戻らないこと。受託アイテムを渡した人がいなくなったとき、実行列に
  残ること。全員がroomにいるまま申し出が消えたときは、出さないこと。
- `domain/diagnostics.test.ts`へ足した1件（unit）: itemの追加の状態と、自分が追加した件数
  （消したitemも数える）。hostの端末では、出さないこと。itemのIDを含まないこと。今ある1件の、文の
  期待に、足した行（「アイテムの追加: -」）を加えた。
- `components/SharingFlows.integration.test.tsx`へ足した1件（integration。実際のroomの画面）: 退出の
  確認に、件数と結果の文が出ること（両方、申し出だけ、受託アイテムだけ）。「誰でも」宛ての、ほかの人の
  申し出を数えないこと。文が、確認のgroupと「やめる」のbuttonの説明に入り、focusが「やめる」に
  あること。読み上げ用の領域でないこと。何も無いとき、roomを追っていないとき、「この端末の結び付けを
  外す」の確認では、出ないこと。
- `data/roomService.emulator.test.ts`へ足した1件（emulator。実際のrules。`test:sharing-client`）:
  5人のroomで、退出が、「誰でも」の申し出を受けた人の分も含めて、その人の申し出だけを消すこと。
  もう無い申し出を入れた退出の書込が断られ、読み直して、2回目で退出すること。removeが、対象の申し出を
  消し、そのitemをもう一度申し出られること。終了が、残りを全部消すこと。
- `tests/sharing-browser/sharing-handoff-screens.spec.ts`の、退出の場面を改めた（2つのbrowser。件数は、
  3件のまま）: 受託アイテム1件と、自分宛ての申し出1件を持つmemberが「退出する」を押すと、確認に
  「受け渡しの申し出が1件、受託アイテムが1件あります。…」と出て、幅375pxでも収まること。退出すると、
  serverの申し出が、memberの文書と同時に2件とも消えること（今までは、hostの端末が、10秒待ってから
  消していた）。hostの画面に、紫の通知（2つのうち、渡したitemを受け取った人がいなくなった、の文が
  残る）と、panelの2つのお知らせが出ること。memberの印が消え、hostの実行列が変わらないこと。
- 作っていない試験: removeされたときのお知らせを、実際のappで見ること（syncのunitでは、退出と同じ
  道筋である）。終了で、申し出の文書が消えることを、実際のappで見ること（emulatorの試験では、見て
  いる）。appを閉じていた間に相手がいなくなった場合（お知らせを出さないと決めた）。100件を超える
  申し出を、実際のrulesで消すこと（unitだけ）。

回帰（段ごとと、段10）:

- `test:unit`、`test:integration`、`test:worker`、`test:sharing-rules`、`test:sharing-client`、
  `test:sharing-browser`、`test:a11y`、`test:browser:functional`（手元は4並列）。
- 共有していないeventでの、地図のスマート挿入、スペース一覧、限数の入力、「事後通販･頒布可否確認」の
  画面、実行列の「残り」の計算、listの列の移動と並べ替えの条件（`SHR-HAND-018`）。
- 別の端末での復旧（6.2d）と、他のmemberの実行列の印とfilter（6.2c）の試験が、通ること。

確かめないもの、未確認のまま残るもの:

- 性能4群は、測らない（`SHR-DEC-056`。15章）。段9は、買い物の操作の中心の計算（実行列の「残り」）に
  触れる。測らないことで残るriskを、実装の記録（実行計画11章）に書く。新しい画面のdragは、性能
  試験群（`range`／`drag`／`transfer`）の測定の対象ではない。
- 読み書き回数は、段10で、emulatorで測った（2026-12-19。運用計画8.6）。実際のFirestoreでは、測って
  いない（段11）。
- 狭い画面（スマートフォンの幅）での、2列の画面、受託アイテムのwindow、同期のiconの印の収まり方は、
  段7で、幅375pxの実際のappで確かめた（上の「段7で作った試験」の、3つのbrowserの試験）。実際の
  大きさの地図と、実際の端末での見え方は、利用者が確かめる（`M-HAND-008`、`M-HAND-009`）。
- focus modeで、表示している場所のitemが、外からの変更で実行列を出入りしたときの動きは、段5で、
  実物で確かめた（上の「段5で作った試験」の、2つのbrowserの試験。外れると、次の訪問先の表示に
  切り替わる。入ると、「次」に出る）。外れたことのお知らせは、段6で作り、同期のsessionのunitと、
  2つのbrowserの試験（listの画面）で確かめた。focus modeの画面の上で、お知らせを見る試験は、無い。
- 同じaccountを2台で使っているときの、受け渡しの動き（設計19.8）。
- 実際のaccount、test用project、Androidの実機での確認は、段11で行う。
- screen readerと、browserの200% zoom、Androidでのkeyboardの操作（`AGENTS.md`により、確認の対象に
  しない）。

### 6.2g 中断したmemberのrouteの引き継ぎ

2026-12-23に追加した（`SHR-TAKE-001`〜`SHR-TAKE-027`。server契約は`sharing-fs-v4`。
[protocol](./sharing-feature-protocol.md) 3.13、3.14、4.6、5.12。設計20章）。rulesとrulesの試験は、
2026-12-23に作った（段1。下の「rules」の箇条は、作った試験の内容である。`npm run test:sharing-rules`は、
409件が通った。印を外すことを更新へ改めた後の数である）。unitから後の箇条は、作る試験の計画である。
段2から段4で作った試験は、この節の末尾の「段2で作った試験」「段3で作った試験」「段4で作った試験」に
書いた。それより後の段の試験は、まだ無い（`NOT AVAILABLE`）。作ったら、段ごとに、書き足す。

rules（emulator。`npm run test:sharing-rules`。段1。新しい`firebase/tests/rules-pauses.test.mjs`と
`rules-takeovers.test.mjs`。`package.json`の`test:sharing-rules`へ、pathを書き足す）:

- 中断の印: 通るもの（ほかのmember、自分、hostへの印。付けた人でないmemberによる削除。退出の書込の中での
  自分の印の削除。hostによる後始末の削除。active memberのread）と、拒否されるもの（protocol 6.2の
  `sharing-fs-v4`の箇条）。
- 引き継ぎの記録: 通るもの（新しい文書での作成、終わった申し出の開き直しでの作成、100件のbatch、同時の
  2人のうちの1人、`open`の`take`を本人が`takeover`にする、返す、返した記録を別の人が引き継ぐ、
  持ち主による`holderKept`、中断した人が受け取っていた申し出を、引き継いだ人が`done`にする）と、
  拒否されるもの（protocol 6.2）。
- 今の受け渡しの試験（`rules-handoffs.test.mjs`）が、`holderKept`を足した形で、変わらず通ること。
- rulesが、参照する文書の数の制約に収まること（引き継ぎの記録100件のbatch。退出の書込に、中断の印の
  削除を足したもの）。

unit（`npm run test:unit`）:

- 中断の印の状態の計算（`domain/pauses.ts`）: 残り（「購入済」「売切」「欠席」を除く。返された記録の
  itemを足す）、取得済み、引き継がれていない残り、表示中の日の分だけを数えること、対象の人または日が
  roomに無い印を使わないこと、付けた人がroomにいない印の表示、共有していないeventでの空の値。
- 申し出の状態の計算（`domain/handoffs.ts`）: `takeover`の受け取った側、持ち主の端末が`takeover`では
  外さないこと、尋ねる対象の数え方（控えた記録は数えない。増えた分は数える）、誰の操作で済んでも
  `done`にする判断、返された記録の入れ直しの判断（印がある間は入れ直さない）、飛ばす申し出と、
  引き継ぎの中で受ける申し出の区別、`open`の`take`を`takeover`にする判断。今の`give`と`take`の
  計算が変わらないこと。
- 入れる順の計算（`domain/takeoverOrder.ts`）: 方式A（自分の順が変わらない。引き継いだ訪問先どうしの
  前後が、中断した人の順のまま。済んだ訪問先より前へ入れない）、方式B（全部済んだ訪問先が動かない。
  並べ直した後の距離が、並べ直す前より長くならない。時間の上限で止まる）、同じスペースの訪問先へ
  加えること、hallと優先度のまとまりを越えないこと、新しいhallを最後へ足すことと、順を変えたときの
  計算し直し、始点（現在地の目安、済んでいない最初の訪問先、利用者が選んだマス、前のまとまりの最後）、
  場所が地図に無いitem、地図が無い日、経路が無い組。
- ずれの計算: 「優先」「委託無」の判定が、今の札と同じであること。これから回る順で、訪問先を単位に
  数えること。引き継いで入るitemは、入る順番だけを出すこと。
- 候補列のfilterが、印がある人の、その日の分を隠さないこと。地図の線が、引き継がれた分を、中断した人の
  線から除くこと。

emulator（`npm run test:sharing-client`。新しい`*.emulator.test.ts`を、`package.json`へ書き足す）:

- 2つのclientで、印を付ける、外す。もう一方が、listenerで知ること。
- 引き継ぐ（まとめて作る）、同時に引き継いだときに、片方が断られ、読み直すと取れる分が分かること。
- 返す、返した分を、別のclientが引き継ぐ。`holderKept`。元の受け渡しの記録を`done`にする。
- 退出、remove、終了の書込で、中断の印と引き継ぎの記録が消えること。付けた人の退出では、印が残ること。

integration（`npm run test:integration`）:

- member欄の印のmenu（keyboardで開ける、focusが戻る）、確認、付けた後の表示、「退出する」の確認の
  「中断する」。つながっていないとき、送受信を担当していないtabで、押せない形になること。
- 本人の画面の1行の表示と「中断を外す」。操作の後の確認が、1回だけ出ること。印が付いた日以外では、
  出ないこと。
- 引き継ぐ画面（一覧と地図の切り替え、全部・hall・itemの選択、取得済みと飛ばすitemの表示、注意書き）、
  方式を選ぶ画面（距離、ずれの要約と一覧、hallの順、始点、地図が無い日は出ない）、確定で断られたときの
  確認、「元に戻す」。
- 本人が戻ったときの確認（一覧、「全部外す」「全部残す」、印を外す、増えた分をもう一度）、
  「まとめて返す」（初めは全部、一部だけ）、外す・「受託を終える」の確認。
- 新しい表示に、読み上げ用の領域（`role="status"`、`aria-live`）が無いこと。axeの検査。

E2E（`npm run test:sharing-browser`。新しい`tests/sharing-browser/sharing-route-takeover.spec.ts`）:

- 3つのbrowser（中断する人、引き継ぐ人、もう1人）で、印を付ける → 引き継ぐ → もう1人の画面の通知と
  「取得済み」 → 中断した人が戻る → 「全部外す」 → 印を外す、を通す。
- 返す → 別の人が引き継ぎ直す。スマートフォンの幅で、引き継ぐ画面が収まること。

回帰として確かめるもの（設計20.10）: 今の受け渡しの試験（6.2f）が、全部通ること。共有していないeventと、
共有を無効にしたbuildの試験が、全部通ること。

診断（合格の判定ではない。`SHR-DEC-206`）: 距離の表を作る時間と、方式A、Bの計算の時間を、自分の残り50件と
引き継ぎ50件、地図ありの例で測り、記録する。既存の性能4群は、流さない（性能未確認）。

確かめないもの: screen reader、browserの200% zoom、Androidでのkeyboardの操作（`AGENTS.md`）。実際の
account、test用project、Androidの実機での確認は、段8で、別の承認を得て行う。

段2で作った試験（2026-12-23。中断の印を付ける、外すまで）:

- unit `src/features/sharing/domain/pauses.test.ts`: 文書を読む（形が違う文書、IDが合わない文書を
  使わない）。使う印を選ぶ（roomにいない人、roomに無い日、IDが日と合わない印を除く。付けた人がroomに
  いない印は使う）。memberごとの一覧。付ける、外す、付け直すの書込の判断。
- unit `src/features/sharing/domain/pauseTexts.test.ts`: member欄の文（付けた人、自分、退出した人）。
  確認の文。一覧の差からの通知（付けた、自分で中断した、外した、付け直した。最初の一覧からは言わない。
  自分の操作は、画面には言わず、panelにだけ残す。設計20.12）。
- unit `src/features/sharing/data/sharingSync.pauses.test.ts`（偽のserver）: 付けた印が全員に出る。
  印がある間は書き直さない。誰でも外せて、誰が外したかが残る。付け直せる。通知。つながっていないとき、
  roomに無い日、roomにいない人は断る。退出した人の印が消える。候補列のfilterが、中断した人の分を
  隠さない。roomが終わると、印を出さない。
- unit `otherMemberPlacements.test.ts`、`cellMemberPlacements.test.ts`へ足した場合: 行の印の名前
  （「（中断中）」）、filterの例外、地図のマスの印（「止」、中断した人だけの分は「持たれている」に
  数えない）。
- integration `src/features/sharing/components/SharingPauses.integration.test.tsx`: member欄のbuttonと
  開閉、確認のdialog（focus、Escape、「やめる」、結果、focusが戻る）、自分の中断、「中断を外す」と通知、
  表示中の日が無いとき、つながっていないとき（押せない形と理由）、本人の画面の1行（詳細、外す）、
  行の印、読み上げ用の領域が無いこと、axeの検査3件。
- emulator `src/features/sharing/data/sharingPause.emulator.test.ts`（本物のrules）: clientの書込で、
  付ける、外す、付け直す。roomにいない人、roomに無い日は、rulesが断る。削除は、本人とhostだけ。
  listener。3つの端末の同期（表示、通知、filter）。2つの端末が同時に付けても、印は1つ。
- E2E `tests/sharing-browser/sharing-pause.spec.ts`（3つのbrowser）: member欄から付ける → 本人への
  通知と1行の表示 → ほかの人への通知と行の印 → スマートフォンの幅 → 本人が外す → 自分で中断する →
  ほかの人が外す。serverの文書も見る。
- まだ無いもの（後の段）: 残りの件数、同期のiconの印、「残りを引き継ぐ」、操作の後の確認、「退出する」の
  確認の「中断する」、退出、remove、終了での印の片付け。

段3で作った試験（2026-12-23。引き継ぎの記録の読み書きと、端末の出し入れ。引き継ぐ画面は、まだ無い）:

- unit `src/features/sharing/domain/takeovers.test.ts`（43件）: 記録を読む（`holderKept`は`takeover`
  だけ）。引き継ぐ書込の判断（新しい文書、終わった申し出の開き直し、自分の`take`を変える、答えられる
  `give`を受ける、ほかの`open`の申し出は当事者に任せる、自分の分は引き継げない）。返す、「全部残す」、
  `done`、`finish`の判断。端末の出し入れ（引き継いだ人は入れる、持ち主は外さない）。受託アイテムの一覧。
  持ち主ごとの、引き継がれているitem。中断した人が受託中だった申し出を終える対象。残りの計算（済んだ
  itemを除く、取得済み、返された分を足す、飛ばす申し出）。100件ずつに分ける。通知（最初の一覧からは
  言わない、人と持ち主と日ごとに1つ、返した、「全部残す」、`take`が変わった）。件数の文。
- unit `src/features/sharing/data/sharingSync.takeovers.test.ts`（偽のserver。16件）: 残りの件数が、全部の
  端末に出る（持ち主が買うと減る、印が外れると出ない、つながっていないと分からない）。引き継ぐと、記録が
  でき、自分の実行列へ入る。ほかの人へ、1回、残りと一緒に通知する。先に取られた、印が外れたときは、
  何も取らない。つながっていないときは断り、貯めない。自分の分は断る。`open`の申し出の扱い。印が
  付いたら、自分の`take`が`takeover`になる。誰が済ませても`done`になる。中断した人が受託中だった
  申し出を終える。返す（記録が終わり、実行列から外れ、もう一度引き継げる。前からあったitemは残る。
  印が外れた後も返せる。ほかの人は返せない）。
- unit `src/features/sharing/domain/routeView.test.ts`へ足した場合（2件）: 引き継がれたitemを、線と
  訪問先から除き、「場所を決められない」には数えない。routeは変えない。
- integration `src/features/sharing/components/SharingPauses.integration.test.tsx`へ足した場合（5件）:
  確認のdialogの残りの件数（ほかの人、自分、0件）、member欄の印の行の件数、同期のiconの印（表示中の
  日だけ。日のtabでないときは、どの日でも）。
- integration `src/features/sharing/components/SharingRouteViewButton.integration.test.tsx`へ足した場合
  （1件）: ほかの人が引き継いだ分を、その人の回る順番から除き、件数を説明に出す。返されたら、戻る。
- emulator `src/features/sharing/data/sharingTakeover.emulator.test.ts`（本物のrules。11件。
  `package.json`の`test:sharing-client`へ、pathを書き足した）: clientの書込で、まとめて引き継ぐ。印が
  無い、1件でも取られているときは、何も書かない。終わった文書、自分の`take`、答えられる`give`。
  「全部残す」、返す、引き継ぎ直す。印が外れた後の、返す、`done`。中断した人が受託中だった申し出を
  終えられるのは、引き継いだ後だけ。100件は通り、101件は断る。同期（実行列へ入る、通知、`done`、返す。
  2つの端末が同時に引き継いでも、1人だけ。`take`が`takeover`になる。元の申し出が終わる）。
- E2E `tests/sharing-browser/sharing-pause.spec.ts`へ足した確認: 確認のdialogの残りの件数、member欄の
  件数、3つの画面の同期のiconの印（スマートフォンの幅で、切れずに見える）、印を外すと消える。
- まだ無いもの（後の段）: 引き継ぐ画面のE2E、同時に引き継いだときの画面（どちらも、段4で作った。下）、
  方式A・B、本人が戻ったときの確認、「まとめて返す」の画面、退出、remove、終了での片付け。

段4で作った試験（2026-12-23。引き継ぐ画面。範囲を選ぶ、確定、同時の扱い、「元に戻す」）:

- unit `src/features/sharing/domain/takeoverChoice.test.ts`（12件）: 残りを、hallごとに分ける（中断した
  人の順、hallの無いitem、取得済みと申し出のある行の区別と件数）。選ばれているitem（初めは全部。取れなく
  なった分は、選択から落ちる）。checkの3つの状態。まとめて選ぶ、外す。「元に戻す」の判定に使う値
  （引き継いだitemを除いた並びと、購入状態で変わる。引き継いだitemの位置では変わらない）。
- integration `src/features/sharing/components/SharingTakeover.integration.test.tsx`（偽のserverと、
  同期のicon、受託アイテムのhostを、実際の組み合わせで描く。19件）:
  - 入口: member欄の「このルートを引き継ぐ」（残りがある間だけ。自分の印と、全部が引き継がれた後には
    出ない）。中断にした直後の「残りを引き継ぐ」（自分を中断にしたとき、残りが無いときは出ない）。開くと、
    同期のpanelが閉じる。
  - 選ぶ: 初めは全部が選ばれ、時刻と注意書きが出て、見出しへfocusが移る。hallを開く、1件を外す、hallの
    check、「全部」のcheck、0件では確定できない。取得済みの行（名前、checkなし）。申し出のある行（理由、
    checkなし。全部を引き継いでも、その申し出は、当事者のまま）。地図への切り替えと、マスでの選択。
  - 引き継ぐ: 選んだitemが、自分の実行列へ入り、結果の文が出る。確定を押した後に、先に取られていたと
    分かったときは、何も引き継がず、取れる分を示す。もう一度押すと、その分を引き継ぐ。印が外れた、
    つながっていない、残りが無いときは、理由を出し、確定のbuttonが、押せない形になる。
  - 「元に戻す」: 引き継いだ分が返り、実行列が前のとおりになり、範囲を選ぶ画面へ戻る。購入状態が
    変わった後、実行列の並びが変わった後は、buttonが出ない。
  - 名前と役割: dialogの名前、読み上げ用の領域が無いこと、axeの検査（選ぶ画面、hallを開いた状態、確定の
    後）。Escapeと「閉じる」で閉じること。
- integration `src/features/sharing/components/SharingTakeoverMap.integration.test.tsx`（地図の部品。
  appの地図（`MapCanvas`）は、渡された値を取っておく作り物に置き換える。11件）: 地図へ渡すitem（残り
  だけ）と、選んだitem。選んだマスごとに1つの番号（中断した人の順。同じマスは、1つ）。番号を描かせる
  ための、1マスだけの区間（線は出ない）。場所が地図に無いitemの件数。拡大と縮小。マスを押すと、引き継げる
  itemだけを、まとめて選ぶ・外す。取得済みのitemを含むマス、引き継げるitemが無いマス（理由の文）、
  itemの無いマス、処理中。
- E2E `tests/sharing-browser/sharing-takeover.spec.ts`（新しいspec。3つのbrowser、emulator、本物のrules。
  1件）: 中断にした直後の表示から開く。dialogの名前、focus、時刻と注意書き。hallを開き、keyboardで
  1件を外す。地図へ切り替えると、地図が描かれ、選んだマスに番号が出る（canvasの色を数えて確かめる）。
  地図のマスを押して、選ぶ、外す。1件を引き継ぐ（serverの記録、自分の実行列、ほかの人への通知）。「元に
  戻す」（記録が`cancelled`になり、実行列から外れる）。Escapeで閉じる。スマートフォンの幅（375×700）で、
  member欄の入口から開き、一覧と地図と確定のbuttonが、幅と高さに収まる。全部を引き継ぐと、同期のiconの
  印が消え、member欄に「全部、引き継がれています」と出て、入口が消える。
- 試験の作りの変更: 3つのbrowserのroomを作る手順を、`tests/sharing-browser/sharingRoomOfThree.ts`へ
  取り出した（`sharing-pause.spec.ts`と共用。試験の内容は、変えていない）。試験用の地図は、マスの中身が
  空で、appの地図が何も描かないので、マスのある地図を選べるようにした（`sharingDevices.ts`の
  `mapCells`。指定しない既存のspecの地図は、変わらない）。
- 既存の試験の期待の変更（1件）: `SharingEntrusted.integration.test.tsx`の「何も開いていない」の値に、
  引き継ぐ画面の求め（`takeover: null`）が増えた。動きは、同じである。
- まだ無いもの（後の段）: 方式A・Bと、方式を選ぶ画面。「元に戻す」で、並びを前へ戻すこと（どちらも、
  段5で作った。下）。本人が戻ったときの確認、「まとめて返す」の画面（どちらも、段6で作った。下の
  「段6で作った試験」）。退出、remove、終了での片付け（段7で作った。下の「段7で作った試験」）。
  送受信を担当していないtabでの、引き継ぐ画面。

段5で作った試験（2026-12-23。実行列へ入れる順の計算、方式を選ぶ段、「元に戻す」で並びを戻すこと）:

- unit `src/features/sharing/domain/takeoverDistances.test.ts`（9件）: スペースからスペースへの歩数。
  壁を回る。スペースは通り抜けない。壁で道が無い組と、地図の外のマス。どちら向きでも同じ歩数で、
  自分自身へは0。通路のマスからも始められる。道が無い組を、遠いものとして表す。地図のマスの読み方が、
  今の経路の計算と同じであること。
- unit `src/features/sharing/domain/takeoverOrder.test.ts`（21件）: 方式A（自分の順と、中断した人の順の
  両方を保つ混ぜ方のうち、最も短いもの。同じ歩数なら、引き継いだ訪問先が前）。方式B（近い順と、区間の
  入れ替え。時間の上限に来たら、そこまでの順と、終わっていない印）。済んだ訪問先が位置を保つこと。
  同じスペースの訪問先へ加えること。まとまりごとに並べ、次のまとまりは、前のまとまりの最後の所から
  始めること。始点が無いとき。場所の無い訪問先。道が無い区間の数。「優先」「委託無」のずれ（これから
  回る順、訪問先を単位、引き継いで入るitem）。入れる順のitemの並び。
- unit `src/features/sharing/domain/takeoverPlan.test.ts`（14件）: 画面の状態から、計算の入力を作る
  （同じスペースの訪問先へ加える、済んだ訪問先、既に実行列にあるitemと、置けないitemを飛ばす）。
  始点の目安（最後に購入状態を変えたitem、focus modeの記録、済んでいない最初の訪問先、分からない）。
  新しいhallを、hallの順の最後へ足し、1つ前後へ動かすこと（元からあるhallは、動かせない）。方式の
  保存と読み出し（保存できなかったときは、そう答える）。
- unit `src/features/sharing/data/takeoverOrderClient.test.ts`（6件）と、worker
  `src/features/sharing/worker/takeoverOrderProtocol.worker.test.ts`（4件）: workerへ頼む、答えを受ける。
  新しい計算を頼むと、前の計算を止める。workerを作れない、workerが失敗したときは、同じthreadで計算する。
- unit `src/features/consistency/domain/externalRoutes.test.ts`へ足した場合（7件）: 並べ直す口
  （`order`）。名指したitemが、占めている位置へ、渡した順に入る。実行列に無いitemは飛ばし、名指さない
  itemは動かさない。既にその順なら、保存しない。同じ計画で足したitemも、並べる。まとまりを名指さない
  ときは、hallの順に触れない。名指したまとまり（新しいものを含む）が、渡した順に入る。hallの順だけを
  変える。
- unit `src/features/sharing/data/sharingSync.takeovers.test.ts`へ足した場合（2件）: 渡した順で、実行列へ
  入る。返すときに、前の順へ戻る。
- integration `src/features/sharing/components/SharingTakeoverMethod.integration.test.tsx`（方式を選ぶ段。
  計算は、試験が答える。9件）: 計算の間は「計算中…」と出て、確定を押せない。引き継げない状態では、
  確定を押せず、選び直すことはできる。計算できなかったときの文と、順なしの確定。道が無い区間の件数と、
  時間切れの文（方式ごとに出る）。新しいhallの順（「前へ」「後ろへ」で計算し直し、押したbuttonにfocusが
  残る。まとまりが1つのときは、出ない）。方式を変えると、端末に保存され、次に開いたときに選ばれている。
- integration `src/features/sharing/components/SharingTakeoverRouteMap.integration.test.tsx`（順を
  確かめる地図。appの地図は、渡された値を取っておく作り物に置き換える。8件）: これから回る、場所の
  ある訪問先にだけ番号が付く。始点から順に、線の計算を頼む。始点の枠。始点を選ぶ間だけ、マスを押すと
  始点になる（それ以外のとき、押しても何も起きない）。取り消し。線を描けないときは、線なしで番号だけを
  出す。始点が最初の訪問先のとき、線を2度始めない。計算中の表示。拡大と縮小。
- integration `src/features/sharing/components/SharingTakeover.integration.test.tsx`（29件。段4の19件を、
  新しい流れに合わせ、10件を足した）: 「次へ」で方式を選ぶ段へ進む。2つの方式の歩く距離の目安、始点と
  その理由、場所の無い件数、「優先」「委託無」の要約。ずれの一覧。地図で、方式ごとの順を確かめる。選んだ
  方式の順で、実行列へ入り、方式が保存される。始点を地図で変えると、計算し直す。「選び直す」。地図に
  場所の無いitemだけのときと、地図が無い日は、方式を尋ねない（`SHR-DEC-208`）。「元に戻す」で、前の
  並びへ戻る（引き継ぐ前から持っていたitemは、前の位置に残る）。
- emulator `src/features/sharing/data/sharingTakeover.emulator.test.ts`: 結果の値に、順が反映されたかの
  項目（`ordered`）が増えた分の、期待の変更だけである（順は、端末の中の処理で、serverへは、今までどおり
  routeとして送られる）。
- E2E `tests/sharing-browser/sharing-takeover.spec.ts`（段4の1件を広げた）: 地図のある日は、「次へ」で
  方式を選ぶ段へ進む。2つの方式と、歩く距離の目安、始点とその理由。keyboardで方式を変える。地図で
  確かめる（番号が、実際に描かれる。地図を押しても、何も選ばれない）。始点を、地図で変える。確定すると、
  引き継いだitemが、示した順（自分のitemの前）で、実行列へ入る。「元に戻す」で、前の並びへ戻る。
  スマートフォンの幅（375×700）で、方式を選ぶ段と地図、「選び直す」、確定のbuttonが、幅と高さに収まる
  （まとまりが1つなので、「ホールを回る順」は出ない）。
- 診断 `src/features/sharing/domain/takeoverOrder.diagnostic.test.ts`（`SHR-DEC-206`。合格の基準は無い。
  環境変数`ESP_TAKEOVER_ORDER_DIAGNOSTIC`へ、結果を書くfileのpathを渡したときだけ動く。渡さなければ、
  skipになる）: 4万マスの地図と、訪問先100か所（自分の残り50、引き継ぎ50）で、距離の表と、2つの順を
  求める時間を、5回測る。
- 既存の試験の期待の変更: 段4の結合試験とE2Eの、確定のbuttonを押す所（地図のある日は、方式を選ぶ段を
  通る）。`sharingSync.takeovers.test.ts`の結果の値（`ordered`が増えた）。
- まだ無いもの（後の段）: 本人が戻ったときの確認、「まとめて返す」の画面（段6で作った。下）。退出、
  remove、終了での片付け（段7）。送受信を担当していないtabでの、引き継ぐ画面。実際の地図での確認
  （`M-TAKE-013`）。

段6で作った試験（2026-12-23。本人が戻ったときの確認、中断中の操作の後の確認、「まとめて返す」、
引き継いだitemを外したとき、返された分の入れ直し。`SHR-TAKE-005`、`018`、`020`、`021`）:

- unit `src/features/sharing/domain/takeovers.test.ts`（46件。3件を足し、1件を改めた）: 返された
  `takeover`は、持ち主の実行列へ、1回、入れ直す対象になる。尋ねる対象（成立していて、持ち主が自分で、
  「残す」と答えておらず、控えに無いもの。`rowVersion`が進んだら、もう一度）。尋ねた記録の控えの
  読み書き。改めた1件は、段3の「返された引き継ぎは、持ち主に何も求めない」で、段6の決まり（入れ直す）に
  合わせた。
- unit `src/features/sharing/data/sharingSync.takeovers.test.ts`（35件。17件を足した）:
  - 持ち主の端末（8件）: 尋ねる対象が、持ち主の端末だけに出る。「全部外す」で、実行列から外れ、serverの
    記録は変わらない。「全部残す」で、`holderKept`がtrueになり、引き継いだ人へ、件数をまとめた通知が、
    1回出る。つながっていなくても、控える。後から増えた分を、もう一度尋ねる。返された分は、印がある間は
    入れ直さず、印が外れたら入れ直す。印が外れた後に返されたら、すぐ入れ直す。実行列に、まだあるitemは、
    入れ直さず、何も言わない。
  - 手で外した引き継ぎ（6件）: 外すと、対象に出る。「返す」で、記録が`cancelled`になる。「戻す」で、
    外す前の位置へ入る。つながっていなくても出て、済んだitemは出ない。同期が自分で外した分（返す、
    用が済む）は出ない。2件を返したとき、ほかの人への通知が「2件」で1回である。
  - 中断中の本人の操作（3件）: 購入状態の変更、実行列の変更、受け渡しの操作を数える。端末が自分で
    行った出し入れは、数えない。印が付け直されたら、0から数える。
- integration `src/features/sharing/components/SharingReturnHost.integration.test.tsx`（新しいfile。
  15件。同期は本物で、serverは作り物）:
  - ほかの日を表示している間（1件。`SHR-DEC-200`、`SHR-DEC-216`）: 引き継がれた分も、印のことも、
    尋ねない。
  - 引き継がれた分（4件）: 件数、引き継いだ人ごとの一覧、印を外すcheck。「全部外す」で、実行列から
    外れる（印は、checkを入れたときだけ外れる。初めは、入っていない。設計20.12で改めた。段6では、
    初めから入っていた）。「全部残す」で、記録に残り、checkを入れていなければ、印は残る（その後に
    操作しても、「戻りましたか？」は出ない）。「後で決める」の後、増えた分で、もう一度出る。操作の途中では出ず、
    終わると出る。axeの検査と、読み上げ用の領域が無いこと。
  - 中断中の操作の後（2件）: 操作するまで出ない。1回出て、「中断を外す」で外れる。「中断のままにする」の
    後は、出ない。印が付け直され、もう一度操作すると、出る。
  - 手で外した引き継ぎ（3件）: 「返す」、「返さずに、実行リストへ戻す」（外す前の位置へ入る）。
    つながっていないときは、「返す」を押せず、Escapeで戻る。
  - 受託アイテムの一覧（5件）: 「まとめて返す」で、初めは全部が選ばれ、checkを外した分は返らない。
    「受託を終える」は、確かめてから返す。「返さない」では、何も変わらない。つながっていないときは、
    確定を押せない。購入状態を変えて、用が済むのを待っているitemは、数に入らない。
- emulator `src/features/sharing/data/sharingTakeover.emulator.test.ts`（12件。1件を足した）: 実際の
  rulesで、持ち主の端末だけが尋ねる対象を持つ。「残す」が記録に残り、引き継いだ人へ通知される。
  「外す」は、serverの記録を変えず、持ち主のrouteから消える。印が外れた後に返された分が、持ち主の
  実行列とrouteへ入り直し、通知される。
- E2E `tests/sharing-browser/sharing-takeover-return.spec.ts`（新しいspec。1件。3つのbrowser、
  マスのある地図）: 中断中の本人が購入状態を変えると、「戻りましたか？」が出て、Escapeで印は残る。
  ほかの人が残りを引き継ぐと、持ち主の画面（スマートフォンの幅）に「引き継がれたアイテム」が出て、
  buttonとcheckが幅と高さに収まり、keyboardでcheckを変えられる。「全部外す」で、実行列から外れ、印も
  外れる。引き継いだ人が、受託アイテムの一覧で、1件を選んで返すと、持ち主の実行列へ入り直し、持ち主に
  通知が出る。「受託を終える」は、確認が出て、Escapeでは返らない。編集modeで、引き継いだitemを実行列
  から戻すと、「引き継いだアイテムを返します」が出て、「戻す」で実行列へ戻り、もう一度外して「返す」で、
  持ち主へ返る。どのdialogにも、読み上げ用の領域が無い。
- 計画にあって、段6では作っていない試験: 地図のpopupから外したとき（同期の検出は、外す道によらないが、
  画面の試験は、編集modeの列の移動だけである）。同じaccountの2台で、それぞれ尋ねること（控えが端末
  ごとであることは、unitで確かめた）。複数の日に印があるときの、日ごとの確認（表示中の日で絞ることは、
  画面の作りにあるが、2日のeventでの試験は無い）。「全部残す」と、印を外せなかったときの文の、実際の
  画面での表示。送受信を担当していないtabでの表示。
- まだ無いもの（後の段）: 退出、remove、終了での片付けと、確認の文（段7で作った。下）。

段7で作った試験（2026-12-23。退出、remove、終了での片付けと、確認の文。`SHR-TAKE-024`、`SHR-TAKE-002`の
「退出する」の確認の「中断する」）:

- unit `src/features/sharing/data/roomService.test.ts`（83件。7件を足し、2件の期待を改めた）: 退出で、
  自分が対象の印（外してあるものを含む）が、退出の書込で消え、自分が付けた印は残る。書込が断られたら、
  印を読み直して、もう一度退出する。印を読めなかったら、退出しない。removeで、その人が対象の印が、同じ
  書込で消える。終了で、印が全部消えてから、memberが消える。`listPauses`、`deletePauses`で止まった
  終了は、もう一度行うと終わる。改めた2件は、退出とremoveが呼ぶ口の並びに、`listPauses`が増えたもの。
- unit `src/features/sharing/data/sharingSync.takeovers.test.ts`（40件。5件を足した）: 中断した人が、
  退出した、またはremoveされたとき、印と記録が消え、引き継いだitemは、引き継いだ人の実行列に残り、
  受託アイテムの一覧から消え、「返しますか」は尋ねない。引き継いだ人が退出すると、持ち主の残りを、
  ほかの人が、もう一度引き継げる。印を付けた人が退出しても、印は残り、引き継ぎと、印を外すことが
  できる。終了で、印と記録が全部消え、実行列は残る。
- emulator `src/features/sharing/data/roomService.emulator.test.ts`（1件を足した）: 実際のrulesで、退出が、
  自分が対象の印を消し、自分が付けた印を残す。memberが、ほかの人が対象の印を、退出の書込で消そうと
  すると、拒否される。removeが、その人が対象の印を消す。終了が、全部を消す。
- integration `src/features/sharing/components/SharingFlows.integration.test.tsx`（54件。3件を足した。
  serverと同期は作り物）: 退出の確認に、件数（日が2つのときは、日ごと）と、「中断する」が出る。押すと、
  表示中の日の印が付き、退出はしない。印がある日、別のevent、残りの無い日、印を変えられないときは、
  件数だけが出る。残りが無いときと、「結び付けを外す」の確認には、出ない。印を付けられなかったときは、
  理由が出て、確認に残る。removeの確認に、その人の件数が出る（残りが無ければ、出ない）。
- E2E `tests/sharing-browser/sharing-takeover-leave.spec.ts`（新しいspec。1件。3つのbrowser、マスのある
  地図）: 残りが2件あるmemberの退出の確認に、件数と「中断する」が出て、スマートフォンの幅に収まる。
  keyboardで「中断する」を押すと、serverに印が付き、memberは3人のまま。印がある間は、buttonが出ない。
  hostのremoveの確認に、その人の件数が出る。もう1人が残りを引き継いだ後は、件数が出ない。removeすると、
  印と引き継ぎの記録が、serverから消え、引き継いだitemは、引き継いだ人の実行列に残る。
- 既存の試験の期待の変更（1件）: E2E `tests/sharing-browser/sharing-handoff-screens.spec.ts`の、退出の
  確認の文。受け渡しの文の後ろに、引き継がれていない残りの文が続く（そのmemberに、残りが2件あるため）。
- 計画にあって、段7では作っていない試験（段8でも、作っていない）: 日が2つ以上あるeventでの、実際の画面（日ごとの件数は、
  integrationで見た）。removeの確認の、スマートフォンの幅での表示。roomの終了の、実際の画面での確認
  （終了での削除は、unitとemulatorで見た）。

段8で作った試験（2026-12-23。対応表19章で、試験がそろっていなかった行の残り。製品のcodeは、変えて
いない）:

- integration `src/features/sharing/components/SharingLimitedCarry.integration.test.tsx`（1件を足した。
  `SHR-TAKE-016`）: 中断した人から引き継いだ、一部だけ買ってあるitemに、「託 残り3」が出る。同期の
  iconの受託の数に入る。持ち主が買い終えると、印が消え、記録は`done`になる。
- integration `src/features/sharing/components/SharingPauses.integration.test.tsx`（25件。3件を足した）:
  - `SHR-TAKE-022`: 2件を引き継ぐと、ほかの人の画面に、件数を入れた通知が1回出て、panelに残る。1件を
    返したときも、同じ。
  - `SHR-TAKE-026`: 別のtabが送受信を担当しているtab（roomを追っていない）では、行の印、iconの印、
    member欄の「中断する」「中断を外す」「残りを引き継ぐ」、残りの件数が出ず、印と申し出のhookはnullを
    返す。
  - `SHR-TAKE-027`: roomを追っている端末でも、共有していないevent（roomが無い）では、印と申し出の
    hookはnullを返し、行に印が出ない。
- integration `src/features/sharing/components/SharingFlows.integration.test.tsx`（55件。1件を足した。
  `SHR-TAKE-025`）: hostが中断していて、その残りを引き継いだmemberの共有の画面に、参加者を外す、
  終了する、招待が出ない（「退出する」は出る）。
- 回帰として流したもの: 一般機能の画面の試験（`npm run test:browser:functional`。共有を無効にした
  build。axeの検査を含む）、`npm run test:sharing-rules`、`npm run test:sharing-client`、
  `npm run test:sharing-browser`の全体。結果は、実行計画11.40の「段8」にある。
- 段8でも作っていない試験（自動では確かめていないこと）: 同じaccountの2台。2日以上あるeventでの、実際の
  画面。地図のpopupから、引き継いだitemを外したとき。送受信を担当していないtabを、実際の2つのtabで
  開いたとき（結合試験は、roomを追っていない状態を作って見ている）。実際の地図（数万マス）での、
  引き継ぐ画面。手動の確認（`M-TAKE-001`、`004`、`007`、`009`、`013`、`020`）は、利用者が行う。

決定と突き合わせて直した後の試験（2026-12-23。設計20.12、`SHR-DEC-234`〜`247`。足した数は、試験の
`it`の数。期待を改めた既存の試験は、数えていない）:

- unit `src/features/sharing/domain/takeovers.test.ts`（3件を足した）: 同じaccountの別の端末が「全部残す」を
  選んだ記録を、答えていない端末では尋ねること。中断の印が立っている持ち主の、成立している受け渡しの
  分を、線から除く対象に入れること。引き継ぎと「残す」を同じ差で知ったとき、引き継いだ人に、両方を
  伝えること。自分の引き継ぎ、返しは、画面に言わない通知（`own`）になること（期待を改めた）。
- unit `src/features/sharing/domain/pauseTexts.test.ts`（1件を足した）: 付けた本人、外した本人の通知が、
  `own`になること（期待を改めた）。ほかの人に付けられた本人の通知だけが、日（`pauseDayKey`）を持つこと。
- unit `src/features/sharing/domain/takeoverPlan.test.ts`（4件を足した）: optionがonのとき、引き継ぎの前と
  後で、地図に場所が無い訪問先の順番を、同じ数え方で数えること。optionがoffのときは、listの順のまま。
- unit `src/features/sharing/data/sharingSync.takeovers.test.ts`（4件を足した。偽のserver）: 同じaccountの
  2台で、1台が「全部残す」を選んでも、もう1台で尋ねること。中断した人が普通の受け渡しで渡した分が、
  印がある間、線から除く対象に入ること。実行列に無い、その日のitemの購入状態の変更を数えること。
  自分が引き継いだ、返したときを数えること。
- unit `src/features/sharing/data/sharingSync.pauses.test.ts`（期待を改めた）: 付けた本人、外した本人の
  お知らせ。
- integration `src/features/sharing/components/SharingPauses.integration.test.tsx`（4件を足した）: ほかの人に
  中断にされたときのcard（appの通知では言わない。読み上げ用の領域が無い）。ほかの日を表示していても、
  cardの「中断を外す」で印が外れ、cardが消えること。cardを閉じても、panelのお知らせの行のbuttonで
  外せて、外した後は、行のbuttonが消えること。つながっていないときは、押せない形になり、理由が出ること。
  自分の操作が、panelにだけ残り、未読の印を付けないこと。
- integration `src/features/sharing/components/SharingReturnHost.integration.test.tsx`（4件を足した）:
  印を外すcheckが、初めは入っていないこと（確認を出すたびに）。checkを入れて答えると、印も外れること。
  「戻りましたか？」の「中断を外す」が、つながっていないときに押せず、理由が出ること。「中断のままに
  する」は、つながっていなくても押せること。
- integration `src/features/sharing/components/SharingTakeover.integration.test.tsx`（1件を足した）: 飛ばす
  分があるときの1行と、その位置。hallの見出しに、引継済と申し出ありの数が並ぶこと。
- integration `src/features/sharing/components/SharingTakeoverMethod.integration.test.tsx`（5件を足した）:
  方式とoptionを、選んだだけでは覚えず、確定を押したときに覚えること。何も引き継がない押し方では、
  覚えないこと。optionを出していないときは、optionの値を書き換えないこと。
- integration `src/components/FocusMode.deferredPhaseWalkOrder.integration.test.tsx`（1件を足した）: 遅参の
  phaseから、後回しのphaseへ「最初から開始」で入ると、近い順に並ぶこと。
- emulator `sharingPause.emulator.test.ts`、`sharingTakeover.emulator.test.ts`（期待を改めた。3件）: 実際の
  rulesで、操作した本人の端末に、`own`の通知が残ること。
- E2E `tests/sharing-browser/sharing-takeover-return.spec.ts`、`sharing-takeover.spec.ts`（期待を改めた）:
  印を外すcheckが、初めは入っていないこと。optionの値は、変えただけでは端末に残らず、確定の後に残ること。
- E2E `tests/sharing-browser/sharing-pause.spec.ts`（期待を改めた）: ほかの人に中断にされた本人の画面に、
  appの通知ではなく、cardが出ること（文、「中断を外す」、読み上げ用の領域が無いこと）。「閉じる」で
  cardが消えること。
- 流した結果（2026-12-23。commitの前の作業tree）: 型、Lint、整形、文字code、architectureの検査は、通過。
  unit 5028、integration 2132、worker 313、rules 409、client 92が通過。E2Eは、初めの通しで、49が通過し、
  1件（上の`sharing-pause.spec.ts`の、通知を待つ所）が落ちた。期待を改めて、通しで流し直し、50が通過した。
  `quality:local`、`test:a11y`、一般機能のbrowser test、性能4群は、流していない（性能未確認）。
- 作っていない試験: cardの「中断を外す」と、panelのお知らせの行のbuttonを、実際の画面（E2E）で押すこと
  （integrationで見た）。同じaccountの2台のE2E。地図の線から除く分（`SHR-DEC-243`）の、画面の試験
  （同期の出力までを、unitで見た）。地図のセルの印（`SHR-DEC-238`）は、実際の地図の画面写真を撮った
  （自動の試験ではない。見えたことは、
  [引き継ぎの計画](./sharing-feature-route-takeover-plan-20261222.md)の5.7）。

地図のセルの印を直した後の試験（`SHR-DEC-238`。2026-12-23）:

- unit `src/features/map/canvas/cellMemberPlacements.test.ts`（3件を足した）: 中断の人の印に、斜めの線が
  1本出て、中断の人がいない印（通常、未確認、2人）には出ないこと。線が、破線ではなく、印の色で、四角の
  中に、左下から右上へ引かれること。動いている人と混ざる印にも線が出て、塗りの印では、地の色で引かれる
  こと。重なりの二重の枠では、内側に引かれること。文字は、全部が入れば頭文字と「止」、入らなければ「止」
  だけ、それも入らなければ何も添えず、中断の人がいなければ「止」を添えないこと。
- 流した結果（commitの前の作業tree）: 型、Lint、整形、文字code、architectureの検査は、通過。unit 5031、
  integration 2132が通過。worker、rules、client、E2E、`quality:local`、`test:a11y`、一般機能の
  browser test、性能4群は、流していない（性能未確認。変えたのは、地図のcanvasに印を描く所だけで、共有の
  同期、rules、画面の部品は、変えていない）。
- 実際の地図の画面写真（自動の試験ではない）: 手元のemulatorと、確認用のevent（2日目）で、通常、中断、
  未確認の印を、表示倍率100%と200%で撮り、混ざるセルも撮った。見えたことは、引き継ぎの計画の5.7の
  「地図のセルの印を直した結果」。暗い表示、スマートフォンの幅、地図を回したときは、撮っていない。

決め直した点と、地図の印を直した後の、全部の検査（2026-12-23。commit `13daf07`、作業treeはclean）:

- 元の作業treeで流したもの: 型（`typecheck`）、Lint（`npx eslint src tests --max-warnings 0`）、
  architectureの検査は、通過。unit 5031、integration 2132、worker 313が通過。`test:sharing-rules` 409、
  `test:sharing-client` 92、`test:sharing-browser` 50が通過。
- cleanな一時作業tree（`D:\`の直下）で流したもの: `quality:local`は、exit 0。`test:a11y`は、2件が通過。
- `npm run test:browser:short`（一般機能と、性能4群の`short`）は、2回流した。
  - 1回目のrun `2026-12-23T14-08-43-228Z-dacd564a-df16-4d7b-a11e-67ce43a251d5`は、不合格の記録として残す。
    一般機能の1件（`cross-feature-consistency.spec.ts`の「stale block edit never recreates maps removed by
    another tab's replacement: confirmation, all maps」）が、初めに画面を開く`page.goto`の
    `net::ERR_NO_BUFFER_SPACE`で失敗した（669件が通過、54件がskip）。性能4群は、実行されなかった。試験の
    中身へ入る前の失敗で、OSのnetworkの資源が足りなくなったときのerrorである。足りなくなった原因は、
    確かめていない。直前に、同じPCで、共有の試験と`quality:local`と`test:a11y`を続けて流していた。
    この記録を、合格へ読み替えない。
  - 2回目のrun `2026-12-23T14-23-06-555Z-b199b018-2d37-4bf2-9757-d0c287ea2d39`は、合格。何も変えずに、
    単独で流し直した。一般機能670件が通過（54件はskip）、`shopping` 8件、`range` 8件、`drag` 4件、
    `transfer` 84件が通過で、記録の検証も、全群で通った。値は、引き継ぎの計画の12章。
- 流していないもの: `completion`（各10回）の測定、変更前後の比較、実機での確認。

### 6.2h itemを持っている人による、内容の変更

2026-12-24に追加した（要件8.1の`SHR-DEC-262`、`264`〜`268`。server契約は`sharing-fs-v4`のまま。
[protocol](./sharing-feature-protocol.md) 3.5、5.5、6.2、6.3。設計20.13）。新しい要件の行は無い
（`SHR-ADD-004`と、4.16の1点を改めた）。下は、作った試験の内容である。

rules（emulator。`npm run test:sharing-rules`。新しい`firebase/tests/rules-item-holders.test.mjs`。
`package.json`へ、pathを書き足した）:

- 通るもの: `give`で受け取った人（名指し、「誰でも」）、`take`で受け取った人、`takeover`で引き継いだ人
  （表から登録したitem、持ち主が「残す」と答えた記録を含む）、受け取った人からさらに引き継いだ人。
  購入の記録と、それに伴う保護設定の引き上げ。次に持った人の書込で、`heldFromUid`が置き換わること。
- 拒否されるもの: protocol 6.2の「その2」の箇条。
- `heldFromUid`が残った文書: hostと作成者の更新が通ること。残った値が、誰にも権利を与えないこと。作成、
  hostの更新、作成者の更新、購入の記録の更新で、書けない・変えられないこと。
- 参照する文書の数: 持っている人の変更10件を、1つの書込で送ると通ること。20件では、拒否されること。

unit（`npm run test:unit`）:

- 「持っている」の計算（`domain/handoffs.test.ts`）: 端末の判定（受託アイテムにあり、用を済ませる変更が
  判定待ちでない）と、送るときの判定（serverが`accepted`として持つ記録の持ち主）。
- 保存の前の検査（`domain/itemChangeGuard.test.ts`、`bridge/sharingBridge.test.ts`）と、入力の規則
  （`domain/itemEntryRules.test.ts`）: 内容は通る、参加日と保護設定は専用の文で断る、削除は断る、取り込み
  元の変更は断る、購入の記録と自動の引き上げと一緒の変更は通る、自分のitemは今までどおり。文の固定。
- 同期（新しい`data/sharingSync.heldItems.test.ts`。試験用のserver）: `give`で受け取った人と、引き継いだ
  人の変更が送られる。引き継いでいないitemは戻る。内容と購入済が一緒に通る。参加日は、お知らせを出して
  戻る。保護設定だけの変更は、何も言わずに戻る。削除はできない。用を済ませた後は戻る。13件の変更は、
  10件と3件の、2回の要求になる。
- 送る操作（`domain/syncOperations.test.ts`）: 持っているitemでは、URLが端末の内容になる。
- privacyの文面（`components/privacyTexts.test.ts`）: 足した文と、並び。

integration（`npm run test:integration`）:

- `components/SharingMemberItemEntry.integration.test.tsx`: listのcard（内容の操作が開く、保護設定の
  buttonは文で断る）、編集のdialog（説明、内容の欄が開く、参加日は変えられない、保存で届く）、限数の
  dialog、立場ごとの値。
- `hooks/memberAddEntry.integration.test.tsx`: 持っているitemの集まり、立場が変わった行だけを描き直す
  こと。

emulator（`npm run test:sharing-client`。新しい`data/sharingHeldItems.emulator.test.ts`。`package.json`へ、
pathを書き足した）:

- clientの書込: 引き継いだ人が、`heldFromUid`を付けて内容を変える。名前なし、誤った名前、別のitem、別の
  accountは、`not_authorized`。参加日と保護設定は、`not_authorized`。`done`と、返した後は、
  `not_authorized`。`give`で受け取った人。hostの更新の後も`heldFromUid`が残り、権利を与えない。
- 同期のsession: 引き継いだ人の変更が、もう1人へ届く。参加日は戻る。持っていない人の変更は戻る。内容と
  購入済が一緒に通り、記録が`done`になる。その後の変更は戻る。

E2E（`npm run test:sharing-browser`。新しい`tests/sharing-browser/sharing-held-item-edit.spec.ts`。
3つのbrowser）:

- 引き継ぐ前は、編集の画面が閉じている。引き継いだ後は、説明が出て、内容の欄が開き、参加日は
  変えられない（PCの幅と、スマートフォンの幅で、説明が切れない）。titleを直して保存すると、serverの
  itemに`heldFromUid`が付き、hostと、中断した人の画面に届く。hostのお知らせに、「…の内容を変更
  しました。」が出る。保護設定のbuttonと、削除は、文で断る。引き継いでいないitemと、中断した人の
  端末の同じitemは、閉じたままである。購入済にした後は、閉じる。もう1件は、開いたままである。

結果（2026-12-24。未commitの作業ツリー。commitの後に流し直した分は、その旨を書く）:

- `npm run typecheck`、`npx eslint src tests --max-warnings 0`、`npm run verify:architecture`、
  `npm run test:encoding`: 通った。
- `npm run test:unit`: 5,078件が通った（99件はskip。emulatorの試験は、ここではskipになる）。
- `npm run test:integration`: 2,153件が通った（88件はskip）。
- `npm run test:sharing-rules`: 429件が通った（変える前は409件。足したfileの20件）。
- `npm run test:sharing-client`: 9 file、98件が通った。
- `npm run test:sharing-browser`: 53件が通った（足したspecの1件を含む。1回）。
- 一般機能のブラウザテスト（性能4群と1,500アイテムの任意診断を除く。4並列）: 670件が通った（54件は
  skip。1回）。
- 画面の文を直した後（`SHR-DEC-269`。同じ日。変えたのは、文と、文を固定している試験だけ）: 型、Lint、
  `src/features/sharing`と`src/app`のunit・integration（3,271件）、文を固定している3つのspec
  （`sharing-held-item-edit`、`sharing-member-add`、`sharing-sync`。11件）が通った。上の全体の検査
  （rules、client、共有の画面の全体、一般機能）は、文を直した後には、流し直していない。
- 説明と断りの文を分けた後（`SHR-DEC-270`。同じ日。変えたのは、入力の規則の口、編集のdialogの説明、
  文と、その試験）: 型、Lint、構成、`src/features/sharing`・`src/app`・`src/components`のunit・
  integration（4,401件）、同じ3つのspec（11件）が通った。全体の検査は、流し直していない。
- 流していないもの: 性能4群（性能は未確認）、実際のFirestore、実機での確認。

### 6.3 feature gate

- flag未設定、false、Firebase設定の欠落。
- gate OFF時にFirebase SDKの読み込み、Auth、listener、書込が0回。
- gate OFFでも既存local保存が動く。
- 共有の入口を開くまで、Firebaseへの通信が0回。
- `sharingConfig/runtime`の取得失敗時にfail closedする。
- SDK管理以外のAuth token copyを作らず、logout後にsessionを復元しない。

### 6.4 sharing bridge

- 全購入状態mutation入口（edit、execute、focus、map popup、bulk）の変更が拾われる。
- 受信した変更の反映で、`protectionLevel`の自動変更、確認dialog、価格の必須検査が起きない。
- 受信した変更の反映で、outbox entryが作られない（送り返さない）。
- 未確定の端末変更があるitemは、受信で上書きされない。
- hostではないmemberの、商品内容の編集、追加、削除の入口が止まる（`sharing-fs-v3`では、1件ずつの
  追加と、自分が追加したitemの編集と削除は、開く。6.2e。2026-12-17に作った）。

## 7. local永続化

既存databaseの実データfixtureを使う。

- 共有databaseの追加と共有の利用の前後で、既存の全storeの内容を保持する（共有の対象fieldの変更を除く）。
- 大容量のmap dataを破損しない。
- `syncQueue`（永続化の制御情報）を変更しない。
- 既存databaseのversionが変わらない。
- 共有databaseを新規に作成できる。作成途中の失敗後に再試行できる。
- 共有databaseを開けない場合、共有だけを無効化し、既存storeを初期化しない。
- quota不足ではlocal storeを初期化せず共有を無効化する。
- 共有databaseをlocalStorageへfallbackしない。
- reload後にreplicaとoutboxを復元する。
- unknown schema versionのoutboxを送信せず隔離する。
- outbox保存の前にtabが終了した場合の差を、次の開始時に検出する。

## 8. server contractとsecurity

少なくとも次を自動化する。期待結果の一覧は[protocol](./sharing-feature-protocol.md) 6.2を正本とする。

rulesだけで確かめられる項目は、M2で`firebase/tests/`へ実装した（`npm run test:sharing-rules`）。

| file                         | 内容                                                                                                                                                                                                           |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config.test.mjs`            | `sharingConfig/runtime`の初期値（全gate OFF）、index定義、CLIの設定                                                                                                                                            |
| `rules-rooms.test.mjs`       | server gate、protocol versionの停止、roomの作成・read・状態遷移、`sharingUsers`                                                                                                                                |
| `rules-members.test.mjs`     | 招待、参加、join proof、member文書、退出とremove、終了後の後始末。`sharing-fs-v3`の、追加したitemの一覧（`addedItemIds`）                                                                                      |
| `rules-items.test.mjs`       | itemの作成・read、購入の記録、商品内容とtombstone、先着とやり直し、一括の書込。`sharing-fs-v2`の4 fieldと、保護設定の引き上げ。`sharing-fs-v3`の、memberによる作成と、作成者による変更・削除（`createdByUid`） |
| `rules-maps-routes.test.mjs` | 地図の目録とpart、日ごとの設定、route、別room・退出済み・終了後のread／write                                                                                                                                   |
| `rules-host-state.test.mjs`  | hostだけの文書（eventの表の場所）のread／write（`sharing-fs-v2`。2026-12-17）                                                                                                                                  |
| `rules-handoffs.test.mjs`    | 実行列のitemの受け渡しの申し出の作成・read・遷移・削除、先着、退出とremoveでの削除（`sharing-fs-v3`。2026-12-17）                                                                                              |

次の項目は、clientの処理が要るため、rulesの試験には含めていない。clientを作るmilestoneで試験する。

- 8.3のうち、書込直後の応答喪失の模擬、作成の途中で止まったroomの再開（M3、M5）。rulesの試験では、
  同じoperation IDのやり直しと、他のmemberが進めた後のやり直しを、protocol 5.4のtransactionで
  確かめている。応答喪失の後のやり直しは、M5で、clientの試験へ足した（10章の「M5の時点」。
  emulatorでは、適用済みの操作と、未適用の操作を、再読み込みの後に同じoperation IDで送る）。
- 8.4のうち、room終了とitem mutationの競合、招待の再発行とjoinの競合、member退出とoutboxの送信の
  競合（M4、M5）。rulesの試験では、終了後・再発行後・退出後の書込が拒否されることを確かめている。
  M5では、removeされたmemberの端末が、残っていたoutboxを送らずに止まることを、emulatorとE2Eで
  確かめた。同時に走らせて競合させる試験は、足していない。
- 8.5のうち、test用projectで行う項目と、8.6（deploy）。これらは、確認用のpage
  （`artifacts/sharing-m2-real-check-20261211/`）を使って、手で1回行った（8.5、8.6の末尾）。

M3で、clientのroom操作の試験を足した（`roomService.test.ts`と、emulatorの
`roomService.emulator.test.ts`）。次を確かめている。

- 8.2のうち、clientが原因を判定して示す部分。存在しない招待、期限切れの招待、満員、serverでの
  受付停止を、別のcodeにする。満員と、hostによる受付停止（`acceptingMembers`）は、同じcode
  （`room_full`）になる（[実行計画](./sharing-feature-plan.md) 5.4）。作成の途中のroomには、招待を
  作れず、参加もできない（参加の書込が断られた場合は、同じく`room_full`になる）。
- 8.3のうち、作成の途中で止まったroomの再開と終了。再開では、serverにないitemだけを書く。件数が
  一致するまで、roomを`open`にしない。作成の応答を失った場合を、書込の途中で失敗を起こして
  模擬している。
- 8.3のうち、作成、参加、退出、終了のやり直し。既に参加しているaccountの参加は、書込をせずに
  取り込みへ進む。
- 8.5のうち、accountごとのroom数の上限と、serverのgateを、書込の前にclientが確かめること。

### 8.1 Auth／rules

- 未認証read／writeを拒否。
- 別room read／writeを拒否。
- 退出・removeされたmemberを拒否。
- closed／期限切れroomのitem、memberのread、writeを拒否。
- `hostUid`、`role`、`updatedByUid`、`purchaseUpdatedByUid`の詐称を拒否。
- 本書に列挙していない文書pathへのaccessを拒否。
- `sharingConfig`へのclientからのwriteを拒否。
- 他人の`sharingUsers`、他人のjoin proofのreadを拒否。
- member文書に、Google accountの氏名やmail addressのfieldを書けない。
- memberによる、地図の目録、part、日ごとの設定の書込を拒否。
- 他のmemberのrouteの書込を拒否。本人のrouteの書込は通る。
- 日ごとの設定にない日のroute、`dayId`が`dayKey`と合わないrouteを拒否。
- 別room、退出・remove済み、closed／期限切れの、地図、日ごとの設定、routeのreadを拒否（hostの
  後始末を除く）。

### 8.2 invite

- 文書IDを知らない利用者が招待を取得できない。他人が作った招待を一覧できない。
- 期限切れ、削除済み、別roomの招待で参加できない。
- `initializing`、`closed`、期限切れ、受付停止、満員のroomへ参加できない。
- 同じ招待の並行joinでmember上限を超えない。
- 招待文書とjoin proofが、他のmemberへ招待秘密を見せない。
- 再発行後、旧招待で参加できない。

### 8.3 やり直し

- 同じoperation IDのやり直しで、`rowVersion`が2回進まない。
- 書込直後の応答喪失を模擬し、やり直しで`confirmed`になる。
- 他のmemberが進めた後のやり直しで、上書きせず競合になる。
- 作成、参加、退出、終了を繰り返しても、結果が変わらない。
- 作成の途中で止まったroomを、再開または終了できる。

### 8.4 concurrency

- 同じitemへの同時purchase変更で、1件だけが確定する。
- hostの内容変更とmemberのpurchase変更の競合。
- room終了とitem mutationの競合。
- 招待の再発行とjoinの競合。
- member退出とoutboxの送信の競合。
- hostによるremove後、対象memberのread、writeが失効する。
- 一括変更の1 transactionが、全件通るか全件通らないかのどちらかになる。

M6の時点（2026-12-14）: 上のうち、順番に行う形の試験しか無かった4つを、2つの操作を同時に走らせる
試験にした（`src/features/sharing/data/sharingRaces.emulator.test.ts`。`npm run test:sharing-client`）。
どちらが先に届くかは決められないので、始める時刻の差を変えて繰り返し、起きてよい結果のどれかに
なることと、どの結果でも半端な状態が残らないことを確かめる。

- room終了とmemberのpurchase変更: purchaseは、反映されるか、拒否されるかのどちらかになる。終了の
  後、roomのitemは残らない。
- 招待の再発行と、古い招待でのjoin: joinは、全部済むか、何も残さないかのどちらかになる。古い招待は
  残らない。emulatorでは、joinの書込と同時になったhostの再発行が、権限のerror（`not_authorized`）で
  拒否されることがある（rulesの中のroomの読取が失敗する）。そのときも、古い招待は消えており、
  もう一度行うと再発行できる。実際のprojectで同じことが起きるかは、確かめていない（実行計画5.7）。
  - 2026-12-15の変更の後: clientは、拒否された招待の作成を、roomを読み直してから1回だけ送り直す
    （protocol 5.2）。変更の前は、この試験を6回流したうちの5回で、hostの側の拒否が出た。変更の後は、
    6回（1回につき、始める時刻の差を6通り）流して、hostの側の拒否は1回も出なかった。試験は、
    2回目も拒否された場合（招待が無い状態になり、もう一度行うと作れる）も、通る結果として残して
    ある。送り直しそのものの動き（1回だけ送り直す、roomが終わっていたら送らない、ほかの失敗では
    送り直さない）は、`roomService.test.ts`で確かめる。
- memberの退出と送信、hostによるremoveと送信: purchaseは、高々1回だけ反映される。

「同じitemへの同時purchase変更」「hostの内容変更とmemberのpurchase変更」「一括変更の1 transaction」は、
M4の試験（`rules-items.test.mjs`、`sharingSync.emulator.test.ts`）のままである。

### 8.5 上限とrulesの制約

- memberの人数、accountごとのroom数、fieldの長さ、数量、価格の上限を超える書込を拒否。
- 1 batch／1 transactionに含められる件数を、emulatorとtest用projectの両方で測る。
- write 1件あたりの、rulesによる文書参照の回数を記録する。
- emulatorと実projectでrulesの挙動が違う点がないかを、test用projectで主要な経路を通して確認する。
- 上限を超える大きさのpart、範囲外の`partIndex`、目録と版の合わないpart、枚数の上限を超える地図の
  追加を拒否。
- 地図の入れ替えのbatch（目録と最大数のpart）が、emulatorとtest用projectで通る。目録とpartの一部
  だけが書かれた状態にならない。

M2でemulatorを使って確かめた結果は、protocol 6.3にある（件数、byte列、hash、文字数の数え方）。
rulesによる文書参照の回数は、emulatorでは数えられない。emulatorは参照回数の上限を適用するので、
試験が通ることで、各操作が上限に収まることを確かめている。

test用projectでの確認（2026-12-11。結果はprotocol 6.3）は、同じ83件をemulatorと実際のFirestoreの
両方で実行し、1件ずつ結果を比べる方法で行った。83件すべてが同じ結果だった。含まれるのは、
protocolどおりのrulesを置いた主要な経路（hostと2人目のaccount）、100件と300件のbatch、100件の
transaction、文字数の数え方、地図のbatch、上限を超えるpartと7枚目の地図の拒否である。`firebase/tests/`の
200件の試験は、emulatorだけで実行している。

release候補のrulesでの、同じ確認（2026-12-16。commit `19abf29`のrulesを、test用projectへdeployした
状態。記録は、`artifacts/sharing-m6-g2-g6-test-project-20261215/README.md`）: 同じ83件を、emulatorと
実際のFirestoreの両方で実行し、1件ずつ比べた。83件すべてが同じ結果だった（許可46件、拒否37件）。
含まれないものは、2026-12-11と同じである（期限切れ、同時の参加、hostによるremove、招待の再発行、
400件・500件のbatch。これらは、emulatorの試験にある）。

### 8.6 deploy

- 空のprojectへrulesとindexをdeployできる。
- rulesの構文errorや、indexの不足をdeploy前に検出する。
- `sharingConfig/runtime`の初期値が全gate OFFである。

M2で、test用projectへrulesとindex定義をdeployできることを確かめた（2026-12-11。deployの前は、全拒否の
rulesだけがあり、indexの指定はなかった）。deployの前の構文の検査は、CLIが行う。`sharingConfig/runtime`を
初期値（全gate OFF）で置いた状態では、roomの作成が拒否され、gateを開くと通った。productionへの
deployは、まだ行っていない。

## 9. client integration

2つ以上の独立browser contextで試験する。Google loginは、自動試験ではemulatorのAuthを使い、実際の
Google loginは手動試験（12章）で確認する。

- hostがroomを作成し、memberがURLで参加する。
- QRの内容とcopy URLが一致する。
- 同名eventを自動mergeしない。item IDが一致するeventだけを紐付け候補に出す。
- 初期取得の件数とfield mappingが一致する。
- hostの商品編集、追加、削除がmemberへ反映される。
- memberの購入の記録（購入状態、限数購入数、価格、remarks）がhostへ反映される。
- edit、execute、focus、map popup、bulkの全purchase mutationが共有される。
- 購入の記録を最後に変えたmemberが表示される。hostが後から商品内容を変えても、表示が変わらない。
- 他のmemberの変更、参加、退出が通知される。続けて届いた通知が失われない。
- 一般memberは退出できるが、hostの退出は`host_must_close_room`で止まり終了導線へ移る。
- listenerの切断、重複、順序の入れ替わりの後に収束する。
- stale versionでconflict dialogを表示する。
- optimistic update拒否後にserver確定値へ戻る。
- reload後にroom linkとserver replicaを復元する。
- 招待秘密を永続化していない。
- 別の端末（別のbrowser context）で同じaccountへloginし、参加中のroomを取り直せる。
- hostの地図とhallが、参加したmemberの端末で同じ内容になる。地図を持たないeventも共有できる。
- 同じ名前の地図がmemberの端末に既にある場合、確認の後に置き換わる。断った場合の扱いが示される。
- hostがblockとhallを変えると、memberの端末へ届く。地図の入れ替えの途中の状態が、memberの端末に
  反映されない。
- memberの端末で、共有中のeventの地図、block、hallの編集と、地図の再取り込みが止まる。
- memberが実行列を並べ替えると、他のmemberが選んで見ているrouteに反映される。
- 他のmemberのrouteを見ている間も、自分の実行列の操作と保存が今までどおり働く。
- 退出、remove、終了の後、そのmemberのrouteがserverに残らない。受け取った地図は端末に残る。

M3の時点（2026-12-12）:

- 複数のbrowser contextを使う試験（`tests/sharing-browser/sharing-rooms.spec.ts`。3章）は、3件ある。
  emulatorと実際のrulesに対して、次を確かめる。
  - hostがloginし、eventを共有する。memberが、別のbrowserで招待のURLを開き、loginして、previewを
    見て参加し、新しいeventとして取り込む。hostが、serverから読み直して、memberを見る。
  - 招待の秘密が、開いた直後にaddress barから消える。loginの往復の後も引き継がれる。
    localStorageとsessionStorageに残らない。loginから戻った後、ID tokenがaddress barに残らない。
  - 取り込みで出る保存の確認を、共有の画面の上で押せる。
  - 同じ名前で品目の違うeventを持つ端末は、別の名前のeventとして取り込む（結び付けの候補を出さない）。
  - 同じaccountでloginした2台目の端末が、roomを見つけ、招待を読み、取り込める。
  - 招待を作り直すと、古いURLは「無効」と表示される。
- 上の箇条のうち、次のものは、jsdomの画面の試験（`SharingFlows.integration.test.tsx`、
  `SharingEntry.integration.test.tsx`。作り物のserver）でも確かめている。hostの作成とmemberの参加は、
  1つの作り物のserverへ、accountを替えてつなぐ形で行う。
  - hostがroomを作成し、memberがURLで参加する。
  - QRの内容とcopy URLが一致する（QRの読み戻しは`encodeQr.test.ts`）。
  - 同名eventを自動mergeしない。item IDが一致するeventだけを紐付け候補に出す。
  - 初期取得の件数とfield mappingが一致する（`sharedItem.test.ts`、`roomService.test.ts`）。
  - 一般memberは退出できるが、hostの退出は`host_must_close_room`で止まり終了導線へ移る。
  - reload後にroom linkとserver replicaを復元する。
  - 招待秘密を永続化していない。
  - 別の端末で同じaccountへloginし、参加中のroomを取り直せる。
- browserの試験が扱っていないもの: 期限切れの招待、満員、受付停止、作成途中のroomへの参加、退出、
  終了、QRの読み取り。これらは、画面の試験とemulatorの試験（room操作、rules）で確かめている。
- 実際のbrowserでの手動の確認（test用project）の結果は、実行計画5.4にある。

M4の時点（2026-12-12）:

- 複数のbrowser contextを使う同期の試験（`tests/sharing-browser/sharing-sync.spec.ts`）は、2件ある。
  どちらも、hostとmemberが、同じ品目のeventを先に持ち、memberは招待から参加して、そのeventへ
  結び付ける。1件目は、emulatorと実際のrulesに対して、次を確かめる。
  - 両方の端末のheaderに、同期済みであることが文で出る。memberの帯に2人が並ぶ（2026-12-16から、
    同期の状態のアイコンと、開いたパネルで確かめる。この章の末尾の「2026-12-16の画面の変更」）。
  - memberの購入状態の変更が、hostの画面へ届く。「誰が」の印と通知が出る。hostの画面にdialogが
    出ず、その品目の保護の表示が変わらない。
  - hostの購入状態（売切）と備考の変更が、memberの画面へ届く。売切にしたhostの端末には、既存の確認
    （事後通販･頒布可否確認）が出る。受信したmemberの端末には出ない。
  - memberの端末の行には、数量を選ぶ部品がなく、数量の表示がある。押すと理由が表示され、同じ文が
    読み上げ用の領域へ入る。hostの数量の変更は、memberの表示へ届く。
  - memberの通信を切った間に、両方が同じ品目を別の状態にする。通信が戻ると、memberの画面は
    serverの確定値になり、要確認の一覧に、この端末の変更とserverの確定値が並ぶ。「もう一度送る」を
    選ぶと、両方の端末がその値になる。一覧が閉じた後、focusは「再確認」にある。keyboardで
    「再確認」を押しても、focusはそのbuttonに残る。
  - memberが再読み込みした後も、同期済みになり、値が保たれている。
  - memberが「通知を止める」を選ぶと、他のmemberの通知が消え、設定が共有専用のdatabaseへ保存
    される。再読み込みの後も止まったままで、hostの変更は、通知なしで届く。通知が無い状態で、
    keyboardで外しても、欄は残り、focusもそこに残る（2026-12-16から、この設定は未読の印だけを止め、
    通知は残る。この章の末尾）。
- 2件目は、地図のあるeventで、focus modeと地図のpopupを操作する。
  - memberがfocus modeで購入状態を変えると、hostの画面へ届き、「誰が」の印が出る。
  - memberが地図のspaceを開き、popupからitemの編集を開く。内容の欄（サークル名、数量）は変更
    できず、理由が示される。購入状態を変えて保存すると、hostの画面へ届く。
  - memberがpopupの「新規アイテム追加」と「削除」を押すと、理由が表示され、追加の画面も削除の
    確認も開かない。
  - hostがfocus modeで購入状態を変えると、memberのlistへ届く。memberの画面にdialogは出ない。
  - hostがfocus modeで品目を売切にして、確認（事後通販･頒布可否確認）が開いている間に、memberが
    その品目を購入済にすると、確認が閉じて理由が出る。hostはfocus modeのままで、備考へは何も
    書かれない（2026-12-13に足した）。
- 参加previewの試験（`tests/sharing-browser/sharing-rooms.spec.ts`）を1件足した（この fileは4件に
  なった）。幅320と、幅512・高さ384（200% zoomに当たる大きさ）で、pageが横へscrollせず、preview、
  nicknameの欄、「参加する」が画面の幅に収まる。keyboardだけで、nicknameを入れ、参加し、新しいevent
  として取り込む。その間、focusは共有のdialogの中にあり、focusのある部品は画面の中にある。
- emulatorの試験（`sharingSync.emulator.test.ts`。12件）は、Firebaseへつなぐ部品を、実際のrulesに
  対して動かす。
  - listenerは、最初にroomの全件を渡し、その後は変わった分だけを渡す。時刻を指定すると、その時刻
    より後に変わった分だけを渡す（同じ書込に入っていたitemは、届き直さない）。
  - 集計の読取が、件数と`rowVersion`の合計を返す。
  - 古い版に基づく変更を含む1回分は、1件も書かれない（`conflict`と`not-attempted`）。
  - memberの商品内容の変更、追加、削除と、roomにいないaccountの書込が、拒否される。
  - hostの編集、追加、削除が書かれる（削除はtombstone）。
  - roomとmemberのlistenerが届く。`lastSeenAt`を更新できるのは、自分の分だけである。
  - 同期のsessionを2つ作る。購入の記録と、hostの編集・追加・削除が収束する。同時の別々の変更は、
    片方が要確認になり、もう一度送ると両方がその値になる。memberの商品内容の変更は、元へ戻る。
    serverが書込を止めると、sessionは止まり、理由を示す。
- 作り物のserverを使う試験:
  - 同期のsession（`sharingSync.test.ts`。50件）: 収束、競合と再適用・破棄、同じ状態への変更の成功
    扱い、重複と逆順の配信、listenerがcacheだけを持つ間は同期済みにしないこと、切断の後の付け直し、集計が合わないときの全件の取り直し、応答を失った
    操作の同じIDでの再送、100件ごとの分割、一括の結果、memberの商品内容の変更の取り消し、理由の
    ない拒否の扱い、上限を超える値、再起動の後の未送信の変更、受信の起点、loginとaccount、roomの
    終了と退出、書込の停止、`lastSeenAt`、通知、applicationが反映を断ったときの再試行。
  - 画面（`SharingSync.integration.test.tsx`。17件）: 帯の状態の文、接続待ちと未送信の件数、追って
    いないときの理由、止まったroomの理由、要確認の一覧（両方の値、送り直し、破棄、Escape、focus）、
    通知（閉じる、止める、新しい2件だけを並べる）、「誰が」の印（行を描き直さない。共有していない
    eventでは購読しない）、keyboardのfocus（「再確認」の間、通知を閉じた後、「通知を止める」を
    外した後、要確認の最後の1件を決めた後、一覧をEscapeで閉じた後）。帯、通知の並べ方、「通知を
    止める」は、2026-12-16に変わった（この章の末尾）。
  - 入口で断った理由の読み上げ用の領域（`ItemEntryNotice.integration.test.tsx`）: 領域が先に文書に
    あること、同じ理由が続いても入れ直すこと、数秒で空に戻ること。
  - 受信した変更の反映（`externalItemChanges.test.ts`）と、application stateの検査と受け渡し
    （`useApplicationSnapshot.sharedItemChanges.test.tsx`）、bridge（`sharingBridge.test.ts`）。
- Firebaseへつなぐ部品のlistener（`firebaseSharingApi.test.ts`。9件。SDKを作り物に替える）:
  cache由来のsnapshotと、この端末の書込が確定していないsnapshotを、共有moduleへ渡さない。cacheの
  後の最初のserverのsnapshotは全件として読み、その後は変わった分だけを読む。roomとmemberの
  listenerも、cache由来のsnapshotを渡さない。
- 「通知を止める」の設定の保存（`SHR-UX-008`。2026-12-16から、未読の印を付けない設定である。保存の
  動きは変わらない）: 同期のsession（`sharingSync.test.ts`。保存した
  設定で始まること、tabで選んだ値が保存済みの値より優先されること、保存できないときはそのtabだけで
  有効なこと）、保存領域（`sharingRepository.integration.test.ts`。初期値、保存と読み込み、roomを
  削除しても残ること、読めない記録を書き換えないこと）、tabをまたぐ読み込み
  （`sharingRuntime.integration.test.ts`）。
- 2026-12-13の決定による変更（[実装計画](./sharing-feature-plan.md) 5.5）の試験:
  - 再送の対象（protocol 4.3）:
    - 規則（`syncOperations.test.ts`の`touchedItemChanges`。5件）: 変えた項目だけを返す。商品内容と
      購入の記録を分ける。変えていなければ空。組でしか成り立たない値と、itemが無い場合は、分けない。
    - 同期のsession（`sharingSync.test.ts`）: 備考だけを変えた端末の再送で、相手の購入の状態が残る。
      serverが同じ値を持っていれば要確認にしない。分けられないときは全項目を送る。再起動の後の
      未送信の変更でも、同じである。端末に保存した内容が無いときは、差の全体を示す。
    - 画面（`SharingSync.integration.test.tsx`）: 一覧に、変えた項目だけが並ぶ。
    - 2つのbrowser（`sharing-sync.spec.ts`。この fileは3件になった）: memberが通信の切れている間に
      備考だけを書き、hostが同じ品目を購入済にする。要確認には備考だけが並び、送り直すと、備考が
      hostへ届き、購入済が両方に残る。
  - 売切・限定購入の確認を閉じる:
    - 部品（`usePostEventCheckStaleTargets.integration.test.tsx`。6件）: 対象が売切でなくなると知らせる。
      確認を開いた変更がまだlistに出ていない間は待つ。複数の対象のうち1件でも残れば開いたままにする。
      売切と限定購入の間の変更では閉じない。listから消えたら閉じる。次の確認ではやり直す。
    - 2つのbrowser（同じ試験の前半）: hostの確認が開いている間に、memberがその品目を購入済にする。
      確認が閉じ、理由が表示され、hostの備考は空のままである。
  - 招待を開いたtabへ担当を移す:
    - lock（`sharingTabLock.test.ts`。15件のうち6件）: 取ったtabが担当になり、元のtabは待つ側へ戻る。
      取ったtabが閉じると、元のtabが引き継ぐ。取ったtabは、待ちの列に残らない。担当のtabと、役割が
      決まる前のtabでは、何もしない。browserが断ると、待つ側のままになる。
    - runtime、bridge、同期のsession（`sharingRuntime.integration.test.ts`、`sharingBridge.test.ts`、
      `sharingSync.test.ts`）: 担当が移ると、元のtabでは共有中のeventが編集不可になり、送受信が止まる。
      送っていなかった変更は、担当が戻ったときに要確認に出る。
    - 画面（`SharingPanel.integration.test.tsx`）: 招待を開いていて担当でないtabは、担当を求める
      （1回だけ）。招待が無いtab、担当のtab、担当を取られたtabは、求めない。担当を取られたtabに、
      案内が出る。
    - 2つのbrowser（`sharing-rooms.spec.ts`。この fileは5件になった）: 1つの端末で、先にアプリを開いた
      tabがある状態で、2つ目のtabで招待を開く。loginの往復の後も2つ目のtabが担当になり、参加と
      取り込みが終わる。1つ目のtabに「担当が別のタブへ移りました」と出る。hostが共有ルームの画面を
      開いたままでも、memberの参加が「人数」と「参加者」へ出る。
  - 共有ルームの画面の参加者（`SharingFlows.integration.test.tsx`。1件）: 同期が受け取った一覧で、
    参加と退出が表示へ出る。一覧が届いていない間と、同期がroomを追っていないtabでは、画面を開いた
    ときに読んだ内容を表示する。この間、serverへは何も求めない。
- 2026-12-14の決定による修正（[実装計画](./sharing-feature-plan.md) 9.3のNo. 1、9、10、12）の試験:
  - 結び付け先のeventが、roomのitemを1件も含まない場合（設計5.1）:
    - 同期のsession（`sharingSync.test.ts`。11件）: そのeventで始めると、serverへ何も問い合わせずに
      止まり、その後の追加も送らない。追っている間にeventが置き換わると止まり、置き換えた内容は
      1件も送られず、相手の変更も反映されない。「もう一度つなぐ」は、一致しない間は接続しない。
      roomのitemを含む内容へ戻ると、最初から始め直し、違う内容は要確認に出て、送られない。memberの
      端末でも止まり、roomの内容を別のeventへ入れない。memberが置き換えたeventは、そのまま残る。
      端末にreplicaが無いときは、serverのitemで判定する。eventが無いときは接続の前に止まり、戻ると
      始まる。roomのitemが1件でも残るevent、送っている途中の追加だけが重なるevent、itemが無い
      roomは、止めない。hostが最後の1件を削除すると、その削除を送らずに止まる。
    - 2つのbrowser（`sharing-sync.spec.ts`）: hostが、同じ名前で別の品目のbackupを復元すると、帯が
      「共有停止中」と理由を表示する（2026-12-16から、アイコンが「共有停止中」になり、パネルに理由が
      出る）。memberの品目は変わらず、memberの記録はhostの別の品目へ
      入らない。「もう一度つなぐ」を押しても止まったままである。元の品目のbackupを復元すると、
      同期済みに戻り、その間のmemberの記録が届く。
  - 担当でないtabのroomの画面（`SharingFlows.integration.test.tsx`。2件）: 理由が表示され、loginを
    求める文は出ない。「この端末の結び付けを外す」は押せず、理由がその説明になる。serverへは何も
    求めない。開いている間に担当が移ると、開いていた確認が閉じ、招待と終了の操作が消える。担当が
    戻ると、読み直して、押せるようになる。
  - 「表からのeventの更新」を断った理由（`sharing-sync.spec.ts`。2つのbrowser）: memberがevent一覧の
    「アイテム更新」を押すと、理由が通知と読み上げ用の領域に出て、更新の画面は開かない。hostでは、
    更新の画面が開く。
  - room数の上限のcode（`roomService.test.ts`、`roomService.emulator.test.ts`、`sharingSync.test.ts`）:
    作成と参加の上限は`room_limit`を返す。同期のsessionは、`quota_exceeded`では10分後に送り直し、
    `room_limit`ではこの待ちに入らない。
  - `sharing-sync.spec.ts`は5件、`sharingSync.test.ts`は63件、`SharingFlows.integration.test.tsx`は
    28件になった。
- 2026-12-14の決定による、読取を減らす変更（[実装計画](./sharing-feature-plan.md) 9.5、protocol 5.3）の
  試験:
  - 参加で保存するreplica（`sharingRoomActions.test.ts`。2件）: 取り込みで保存する記録が、serverの
    時刻、購入の記録を最後に変えたmember、削除済みのitemを持つ。取り込みの画面に出るのは、いまある
    itemだけである。itemを読まずに得たroomの内容では、取り込めない。
  - roomの読取（`roomService.test.ts`。2件。emulatorの`roomService.emulator.test.ts`にも確認を足した）:
    削除済みを含む全件を、serverの時刻と一緒に返す。itemを求めない読取は、room文書とmemberの一覧
    だけを読む。
  - 同期のsession（`sharingSync.test.ts`。1件）: 参加で保存した記録から始めた端末は、最初の同期で、
    保存した時刻の最大値を起点にlistenerを付ける。全件を読み直さず、eventへ何も反映しない。削除済みの
    itemは戻らない。その後の相手の変更は届く。
  - 画面（`SharingFlows.integration.test.tsx`。1件を足し、2件に確認を足した）: 作成の後のroomの画面は、
    itemを読まない。別の端末でroomを取り直すときと、参加のときに、itemを読むのは、取り込みの1回
    だけである。
  - `sharingSync.test.ts`は64件、`SharingFlows.integration.test.tsx`は29件になった。
- 入口と入力の規則:
  - 規則（`itemEntryRules.test.ts`。12件）: host、member、役割が分からない端末の規則。文字数、
    数量、金額の、上限ちょうどと1つ超え。
  - 画面（`SharingItemEntry.integration.test.tsx`。12件）: 行（規則がないときとhostでは数量を
    選べる。memberでは数量の表示になり、押すと理由が出る。上限を超える備考を断る）、編集dialog
    （memberでは内容の欄が無効で、理由が出る。購入の記録の欄は使える。hostの上限を超える入力を
    断り、理由を示す）、限数の入力（memberは購入予定量を変えられず、実購入数は変えられる）、追加の
    画面（memberには入力欄の代わりに理由を示す。hostの上限を超える入力を断る）。
- この章の箇条のうち、M4でまだ試験がないもの: 一括の操作と、editのlistからの変更を、画面を操作して
  確かめるbrowserの試験（入口の一覧と、拾う場所が1つであることは、実行計画5.5にある。browserの
  試験が操作するのは、executeの行、focus mode、地図のpopupである）。地図のpopupとfocus modeの
  追加のdialog、限数の未入力の一覧の、入力の規則の画面の試験（型と手順は、試験のある画面と同じ
  である）。hostが後から商品内容を変えても「誰が」の表示が変わらない
  ことの、画面での確認（同期のsessionの試験では確かめている）。地図とrouteの箇条（M4b）。

2026-12-16の画面の変更（設計13章の「2026-12-16に変えた画面」と、10.7の「2026-12-16に変えたもの」）:
上の「M4の時点」より後の箇条のうち、同期の帯、帯の下の通知、「通知を止める」、地図の画面の帯に
ついての部分は、変更の前の画面で書いてある。確かめることは、次のように変わる。

- 同期の状態: headerの文ではなく、同期の状態のアイコン（状態ごとの形と、buttonの名前）と、アイコンを
  押して開くパネルの文で確かめる。memberは、パネルの中の一覧に並ぶ。「再確認」「もう一度つなぐ」
  「要確認を開く」は、パネルの中にある。
- アイコンの場所: 編集modeではheader、実行modeとfocus modeではfooter、どちらも無い画面では左下の隅。
  狭い画面（スマートフォンの幅）で、アイコンとパネルが画面に収まる。
- 通知: パネルの中の「注意」と「お知らせ」に、新しい順で並ぶ。1件ずつ閉じられ、「お知らせをすべて
  閉じる」は、お知らせだけを閉じる。新しい2件だけを並べることと、「前の通知を表示」は、無い。
  アイコンの印（右上の未読、左上の注意、右下の件数）が、内容に合っている。
- 設定: 「ほかの人の変更・参加・退出では、未読の印を付けない」を選んでも、通知は残り、未読の印だけが
  付かない。注意の印は付く。設定の保存と読み込みは、変わらない。
- roomが止まったとき: eventを開いている間に止まると、アプリの通知が1回出る。開いた時点で既に
  止まっていたroomでは、出ない。お知らせ、注意、要確認では、アプリの通知は出ない。
- routeの閲覧: 右下の隅のbuttonを押すたびに、自分、他のmember、自分、と替わる。buttonには、誰の回る
  順番かが、色と頭文字で出る（名前は出さない。名前と「表示のみ」の文は、buttonの名前に入る）。他の
  memberの間は、破線の枠と、隅の件数が出て、「一覧」のbuttonが出る。件数、最後の更新の時刻、場所を
  決められない品目の件数は、一覧の見出しの下に出る。保存状態の表示と重ならない。
- lockを持たないtabの表示（「別のタブで共有中」「再読み込みが必要」）: 1行で出て、説明は「詳細」で
  開く。
- focus: パネルをEscapeまたは「閉じる」で閉じると、アイコンへ戻る。通知を閉じた後は、残っている
  通知の閉じるbuttonへ、無ければ「再確認」へ移る。要確認の最後の1件を決めた後は、「再確認」へ移る。
  「一覧」のbuttonが消えるときは、切り替えのbuttonへ移る。
- 読み上げ用の領域（`role="status"`、`aria-live`）は、この3つの表示には置かないので、確かめない
  （13章）。buttonの名前、`aria-expanded`、dialogの名前と、axeの検査は、残す。

2026-12-16の画面の変更で確かめたこと（branch `claude/sharing-sync-icon`。commitの前の作業treeで実行した）:

- 画面の試験（jsdom）: `SharingSync.integration.test.tsx`は61件（アイコンの状態と印、置き場所、パネルの
  文、通知の2つの組、未読の印と設定、止まったときの1回の通知、既読の位置、パネルをheaderへ付けること、
  focus）、`SharingMapStatus.integration.test.tsx`は16件、
  `SharingRouteViewButton.integration.test.tsx`は37件（押す順、色と頭文字、隅の印、buttonの名前、
  一覧へ渡す説明、focus）、`SharingStatus.integration.test.tsx`は7件（新規）である。
  `AppHeaderShell`、`SummaryBar`、`MapVisitListPanel`の試験に、空きと説明の行の確認を足した。
- `npm run test:unit`は4113件、`npm run test:integration`は1631件、`npm run test:worker`は309件が
  通った（失敗0件）。`npm run typecheck`、`npm run lint`、`npm run format:check`、
  `npm run test:encoding`、`verify:architecture`、`verify:test-project-membership`、
  `verify:coverage-policy`、`verify:dependency-usage`も通った。
- 2つのbrowser（`npm run test:sharing-browser`）: 22件が通った（失敗0件）。`sharing-sync.spec.ts`に、
  アイコンの置き場所（編集modeはheader、実行modeとfocus modeはfooter）、未読の印、幅360pxでアイコンと
  パネルが画面に収まることを足した。`sharing-maps-routes.spec.ts`に、切り替えのbuttonの大きさ
  （44〜48px）と場所（右下。保存状態の表示より上）、スマートフォンのlayout（幅390pxで読み込んだ画面）
  での同じ確認、「利用するマップ」の行がheaderの上にある画面で、開いたパネルがheaderとアイコンを
  覆わないこと（1件の試験を新しく足した）を入れた。
- 見つけて直したもの: 「利用するマップ」の行がheaderの上にある画面で、開いたパネルがheaderと
  アイコンを覆った（パネルを画面の上から置いていた）。パネルをheaderに付けて直した（設計13章の
  「パネルの場所」）。パネルにfocusがある間にheaderが画面から無くなると、focusが失われた。パネルが
  新しい場所へ描かれた後に、focusを戻すようにした。
- gateが閉じているbuild: `npm run build:app`でbuildし、一般機能のbrowserの試験
  （`playwright test --grep-invert "@shopping-performance|@shopping-large-list-diagnostic" --workers=4`）
  は628件が通り（失敗0件。54件は対象外）、`@a11y`の2件も通った。buildの出力には、アイコン、パネル、
  切り替えのbuttonの印（`sharing-sync-icon`、`sharing-sync-panel`、`sharing-route-toggle`）と、
  止まったときの通知の文が無く、空きの印（`data-status-slot`）だけがある。`npm run build:release-a`の検証の段
  （`verify-release-a-build.mjs`）は、commitしていないsourceでは「dirty」として止まるので、commitの
  後に確かめた（次の箇条）。
- release buildの検証（commit `019a271`。2026-12-16）: commitをcleanな一時の作業treeへ取り出し、
  `npm ci`の後に`npm run build:release-a`を実行して、通った（sourceは「clean」、`buildId`と
  `sourceSha`は`019a271c19a7950bf6afdcac92ebfdd1dca18f4e`、`legacyLocalStorageCleanup`は
  `forced-off`。PWAの成果物と`/sw.js`のheaderがある）。このbuildでのbrowserの試験は、実行していない
  （上のbrowserの試験は、commitの前の、同じ内容の作業treeで実行した）。
- 確かめていないこと: 性能（性能4群は測っていない。性能未確認）。実機（Android、iOS）での表示。
  隅に単独で出るアイコン（headerもfooterも無い画面）のbrowserでの確認（画面の試験では確かめた）。
  lockを持たないtabの1行の表示のbrowserでの確認（画面の試験では確かめた）。
- 前からあり、この変更では変えていないもの: 幅の狭い画面で、他のmemberの回る順番の一覧
  （`MapVisitListPanel`）を開いている間、保存状態の表示が一覧の上に出たままになる（自分の訪問リストの
  画面では隠れる）。

## 10. offlineと回復matrix

各caseで、local表示、outbox状態、server副作用、復旧後の収束、利用者表示を確認する。

| case                         | 必須確認                               |
| ---------------------------- | -------------------------------------- |
| 操作前offline                | 購入の記録以外をqueueしない            |
| offline中の実行列の変更      | 復帰後に、routeの最後の状態だけを送る  |
| offline中のhostの地図の変更  | 未送信と表示し、復帰後に送る           |
| 地図の受信の途中で切断       | 途中の地図を反映せず、復帰後に取り直す |
| 送信前切断                   | operationをqueuedで保持                |
| 送信中切断                   | outcome unknownと、やり直しによる確定  |
| 書込成功、listener断         | 書込の結果で確定                       |
| listenerだけ切断             | 再接続と取り直しで収束                 |
| tab reload                   | operation IDとpayloadを維持            |
| outbox保存前のtab終了        | 次の開始時に差を検出して示す           |
| device sleep／PWA background | 復帰後に重複送信しない                 |
| Auth tokenの期限切れ         | 更新後に同じoperationをやり直す        |
| logout                       | 送信を止め、決めた扱いどおりになる     |
| room終了後                   | outboxを送信しない                     |
| member退出後                 | outboxをblockedにする                  |
| protocol mismatch            | update／local利用を案内                |
| server write gate OFF        | 自動retryを停止                        |
| 無料枠の超過                 | 失敗を区別して表示し、local dataを保つ |
| storage quota                | local dataを削除しない                 |

M5の時点（2026-12-14）の試験。fileの場所は、書いていないものは`src/features/sharing/`の下である。

| case                         | 試験                                                                                                                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 操作前offline                | `data/sharingSync.offline.test.ts`（outboxへ入るのは購入の記録だけ。つながっていない間の商品内容の変更は、自動では送らない）、`components/SharingSync.integration.test.tsx` |
| offline中の実行列の変更      | `data/sharingMapRouteSync.test.ts`（再読み込みを挟む場合を含む）                                                                                                            |
| offline中のhostの地図の変更  | `data/sharingMapRouteSync.test.ts`、`components/SharingMapStatus.integration.test.tsx`（M4b）                                                                               |
| 地図の受信の途中で切断       | `data/sharingMapRouteSync.test.ts`（M4b。版の合わないpartを反映しない）。切断そのものの模擬は、まだない                                                                     |
| 送信前切断                   | `data/sharingSync.offline.test.ts`、E2E（`sharing-offline-lifecycle.spec.ts`）                                                                                              |
| 送信中切断                   | `data/sharingSync.offline.test.ts`（応答が無い、送った後の失敗、20秒のtimeout、遅れて届いた応答）、`data/sharingSync.emulator.test.ts`（適用済みと未適用）                  |
| 書込成功、listener断         | `data/sharingSync.test.ts`（M4。応答で確定する）                                                                                                                            |
| listenerだけ切断             | `data/sharingSync.test.ts`（M4）、`data/sharingSync.offline.test.ts`（無料枠の超過の後の10分待ち）                                                                          |
| tab reload                   | `data/sharingSync.offline.test.ts`、`data/sharingSync.emulator.test.ts`、E2E（`sharing-offline-lifecycle.spec.ts`。つながらないままの再読み込みと、その後の購入の記録）     |
| outbox保存前のtab終了        | `data/sharingSync.offline.test.ts`（outboxで説明が付かない違いを「要確認」に示す。outboxを書けない場合）                                                                    |
| device sleep／PWA background | `data/sharingSync.offline.test.ts`（timerが遅れた後に画面へ戻る場合の模擬）。実際のsleepとPWAは、手動（12章）                                                               |
| Auth tokenの期限切れ         | `data/sharingSync.offline.test.ts`（同じoperation IDでやり直す。3回断られたら止める）                                                                                       |
| logout                       | `data/sharingSync.offline.test.ts`（端末に残し、同じaccountが戻ったら送る。別のaccountの記録は送らない）                                                                    |
| room終了後                   | `data/sharingSync.offline.test.ts`（どれだけ待っても送らない。「もう一度つなぐ」では違いを先に示す）                                                                        |
| member退出後                 | `data/sharingSync.offline.test.ts`、`data/sharingSync.emulator.test.ts`、E2E（`sharing-offline-lifecycle.spec.ts`。removeされた端末）                                       |
| protocol mismatch            | `data/sharingSync.offline.test.ts`（止まる）。表示は`domain/syncState.test.ts`                                                                                              |
| server write gate OFF        | `data/sharingSync.offline.test.ts`、`data/sharingSync.emulator.test.ts`（始めるときに1回読み、閉じていれば受信もしない。開いた後に続きから送る）                            |
| 無料枠の超過                 | `data/sharingSync.offline.test.ts`、`domain/syncState.test.ts`、`components/SharingSync.integration.test.tsx`（「上限のため待機中」と「再確認」）                           |
| storage quota                | `data/sharingSync.offline.test.ts`（outboxを書けない場合に、memoryの中で続ける）。local dataを消さないことは、7章の既存の試験                                               |

ほかにM5で足した試験:

- outboxの記録の読み取りと集計（`domain/outbox.test.ts`）、共有databaseへの保存（`data/sharingRepository.integration.test.ts`）。
- 再試行の待ち時間の±20%（`data/sharingSync.offline.test.ts`、`data/sharingMapRouteSync.test.ts`）。
- 切断に気づく合図（browserの`offline`と`online`、画面へ戻ったとき、最終確認時刻の更新の失敗。
  `data/sharingSync.offline.test.ts`）。
- 90秒ごとの確認（2026-12-14の決定。`data/sharingSync.offline.test.ts`。90秒に1回だけ読む。90秒と
  15秒の内に気づく。画面を開いていない間、止まったroom、無料枠の超過の後の待ちの間は、読まない）。
- 招待の停止とmemberのremove（`data/roomService.test.ts`、`data/sharingRoomActions.test.ts`、
  `data/sharingMapRouteSync.emulator.test.ts`、`components/SharingFlows.integration.test.tsx`。画面は、
  axeの検査を含む。E2Eは`sharing-offline-lifecycle.spec.ts`）。
- 終了の削除を、止まった場所ごとにやり直す（`data/roomService.test.ts`）。
- 退出、終了、結び付けの解除の確認に出す件数と、通信の失敗の後の案内
  （`components/SharingFlows.integration.test.tsx`）。
- 退出と結び付けの解除の前に、送れる場面では未送信を送ること（2026-12-14の決定）。待つ処理は
  `domain/syncState.test.ts`（送り終わった、接続待ちになった、止まった、「要確認」になった、20秒の
  時間切れ）。画面は`components/SharingFlows.integration.test.tsx`（送ってから外す。送り切れなければ
  行わず、「送らずに…」を選べる。接続待ちと、終わったroomでは、待たずに確認する。hostの終了も
  同じ。「要確認」が残っているときは、先にそれを示し、「確かめずに進む」の後に確認へ進む。接続待ちの
  ときは、その段を挟まない）。E2Eは
  `sharing-offline-lifecycle.spec.ts`（書込の応答を止めた端末で、結び付けを外す。応答が届くまで
  外れず、変更は1回だけ適用される）。退出と、送り切れなかった場合のE2Eは、足していない。

M5で試験していないもの:

- 実際の回線の切断、実際のsleep、PWAのbackgroundからの復帰、実機（手動。12章）。
- Service Workerを通る動き（E2Eでは止めている。3章）。
- 終了の後にXLSXへ出力する操作そのもの（案内の表示は試験した。出力は、既存の試験のままである）。
- 退出とremoveの後に、受け取った地図が端末に残ること（`SHR-MAP-008`。終了の後の分は、M4bの試験にある）。
  → M6で足した（`sharing-maps-routes.spec.ts`。退出の後と、removeの後。受け取った地図とhallが端末の
  保存領域に残り、再読み込みの後も同じで、地図の画面で開ける）。
- 共有中の性能（15章）。
- 90秒ごとの確認で、実際の切断に気づくまでの時間（実機。計算では最長105秒ほど）。
- 退出・終了の前の送信、送り切れなかった場合、「要確認」を先に示す段を、実際の同期と通した動き
  （E2Eは、結び付けの解除で送り切れた場合の1件だけである）。実機。

## 11. 複数tab

- 2 tabが同じroomを開く。
- 共有の送受信を行うtabが1つだけである。
- 送受信を行うtabの終了後に、別tabが安全に引き継ぐ。
- stale lockを回収する。
- 同じentryの並行送信がない。
- lockを持たないtabでは、共有中のeventが編集不可で、理由が表示される。
- lockを持たないtabで他のeventを編集しても、共有中のeventの保存内容が変わらない。
- lockを持たないtabで拒否された入力が、行の表示に残らない（保存済みの値へ戻る）。
- lockを持たないtabでも、表示の状態（日ごとのmode、地図の回転と表示位置）は変えられる。そのとき、
  共有中のeventの内容は変わらない。
- lockを持つtabが共有中のeventをrenameまたはdeleteした後、古い名前を表示しているtabでは、その名前が
  再読み込みまで編集不可で、再読み込みを求める表示が出る。
- そのtabがlockを引き継いでも、room linkから外れた名前は編集不可のままである。
- 共有databaseを読めない間、編集不可にした名前を解放しない。
- 再読み込みが必要なtabでは、共有の画面で結び直しを示さない。
- 安全なexclusive lockを利用できない場合は共有sessionを開始しない。

2026-12-15の、release候補のbuildでの確認（commit `19abf29`のemulator用のbuild。emulatorとPlaywrightの
chromium。1つのbrowserの中の2つのtab。実際の端末では、見ていない。記録は、
`artifacts/sharing-m6-g2-g6-local-20261215/README.md`）:

- 上の項目のうち、見て、期待どおりだったもの: 2つのtabが同じroomを開く。送受信を行うtabが1つだけで
  ある。lockを持たないtabでは、共有中のeventが編集不可で、理由が表示される。拒否された入力が、行の
  表示に残らない。拒否された入力で、serverの品目が変わらない。送受信を行うtabを閉じた後に、別のtabが
  引き継ぎ、共有の画面が、担当が移ったことと、再読み込みを示す。再読み込みの後は、同期済みになり、
  その後の入力がserverへ届く。
- 気づいた点（利用者の判断を待つ。実行計画5.7に、選択肢を書いた）: lockを持たないtabは、lockを持つ
  tabの変更を表示しない。その古い表示のままlockを引き継ぐと、再読み込みの前に、同期の表示が
  「要確認 1件」になり、lockを持っていたtabが変えた品目が、「前回この端末で行い、まだ送っていない
  変更」として出る（「この端末の変更」の欄は、引き継いだtabの古い表示の値である）。
  - 何も選ばなければ、serverへは、何も送られなかった。再読み込みすると、要確認は消えた。
  - 「この端末の変更をもう一度送る」を選んだ場合は、試していない。codeを読んだ限りでは、古い値が
    送られ、lockを持っていたtabの変更が、取り消される。
  - eventの画面には、再読み込みを求める表示は、出なかった（共有の画面の中にだけ、出る）。
  - 「別tabが安全に引き継ぐ」を満たすと見るかどうかは、利用者の判断を待つ。
  - 決定（2026-12-15、利用者）: 直さずに記録する。利用者が選ぶまで何も送られないことと、再読み込みで
    消えることを確かめたうえで、この動きを、設計書11章と運用計画9章へ書いた。「この端末の変更を
    もう一度送る」を選ぶと、古い値が送られることは、承知のうえで残る。
- 見ていないもの: stale lockの回収。同じentryの並行送信がないこと。他のeventの編集。表示の状態の変更。
  renameとdeleteの後の表示。共有databaseを読めない間。lockを利用できない場合（これらは、自動試験に
  ある。`19abf29`で通っている）。installした画面とtabの組み合わせ。lockを持つtabに未送信の変更が
  残ったまま閉じた場合。

2026-12-16の、release候補のbuildでの確認（commit `19abf29`。test用project、Android。利用者の操作と
回答。記録は、`artifacts/sharing-m6-g2-g6-test-project-20261215/README.md`）:

- 見て、期待どおりだったもの: installした画面と、Chromeのtabの組み合わせ。tabを開いたまま、installした
  画面を開くと、installした画面では編集できない。tabを閉じると、installした画面が引き継ぎ、そこで
  行った購入の記録が、hostへ届いた（hostの画面で、Claudeが見た）。
- 見ていないもの: desktopのbrowserの2つのtabを、実際のprojectで。上の「見ていないもの」の残り。

## 12. browser／PWA

正式matrix（2026-12-15に、利用者の決定で確定した。それまでは、仮のmatrixだった。iOSは、対象外のまま）:

- desktop Chrome current
- desktop Edge current
- Android Chrome current
- Android installed PWA

各対象で確認:

- 実際のGoogle accountでのlogin、logout、再login
- login後に、開いていた画面（招待の参加previewを含む）へ戻る
- create／join／URL fragment／QR
- normal tabとinstalled PWA
- touchとkeyboard（Androidでは、keyboardの操作は確かめない。2026-12-16の利用者の指定。`AGENTS.md`）
- 縦画面／横画面
- narrow viewport
- background／resume
- offline／online
- Service Worker更新
- Firebaseの通信がcacheされない
- deep linkを開いた後にfragmentが不要な場所へ残らない
- fragment読取直後の`history.replaceState`とback／forward履歴
- cache clear後も、再loginでroomへ戻れる

Firefox、Safari、iPhone、iPadは実測なしに正式対応と記載しない。

M6の時点（2026-12-14）: 対象browserと実際の端末での確認は、まだ行っていない（利用者の承認と操作が
要る）。手元で行ったのは、次の2つだけである（Playwrightのchromiumとemulator。結果は、実行計画5.7の
実施記録）。

- 「Service Worker更新」「Firebaseの通信がcacheされない」のうち、共有中に、実際のService Workerを
  通してappが更新された場合（`artifacts/sharing-m6-release-prep-20261214/pwa-update/`）。相手は
  emulatorで、installしたPWAではない。
- 「deep linkを開いた後にfragmentが不要な場所へ残らない」のうち、起動を止めた画面が出た場合
  （`sharing-blocked-startup.spec.ts`）。

2026-12-15の確認（test用projectのHostingのpreview channel。commit `2c2501d`と`2361f33`のbuild。
開発中の確認で、release候補での判定ではない。記録は、
`artifacts/sharing-m6-device-check-20261215/README.md`と、実行計画5.7）:

- 対象: desktop Chrome（Claudeが、拡張機能を通して操作した）、desktop Edge、Android Chrome、Androidの
  installした画面（この3つは、利用者が操作し、結果は利用者の報告による）。
- 上の項目のうち、見たもの: login、logout、再login。login後に元の画面へ戻ること。create、join、
  URL fragment、QR。normal tabとinstallした画面。touch（Android）とkeyboard（Edge）。縦画面と横画面
  （Android）。background／resume（Android）。offline／online（Androidの機内モード）。Service Worker
  更新（3つの端末で、3回）。Firebaseの通信がcacheされないこと（Chrome）。fragmentがaddressと履歴に
  残らないこと（Chrome）。cache clearの後に、再loginでroomへ戻れること（Edge）。
- narrow viewportは、Androidの端末の幅で見ただけである。desktopのbrowserの幅を狭めた確認は、
  行っていない。
- 見つけたもの: hostに外されたmemberが参加し直せない不具合（直した。`2361f33`）。配信先が
  `index.html`をcacheさせると、更新の後に起動しない点（配信の設定で避けた。実行計画5.7の判断6）。
  installした画面は、同じ端末のChromeのtabを閉じるまで同期しない（送受信の担当は、端末の中で1つ）。

2026-12-15の、release候補のbuildでの短い確認（commit `19abf29`と、番号だけが違う`a9719a0`のbuild。
記録は、`artifacts/sharing-m6-recheck-20261215/README.md`）:

- 対象: desktop Chrome（Claudeが操作した）、desktop Edge、AndroidのChrome（利用者の報告）。
- 上の項目のうち、見たもの: login。create、join。Service Worker更新（3つの端末で、2回。配信先が
  `index.html`を`max-age=3600`で返す状態で、10分後と、その9分後に置き換えた）。Chromeでは、2回とも、
  新しいService Workerのcacheの中の`index.html`が、新しいbuildのものだった。3つの端末とも、更新の後に
  起動した。
- 見ていないもの: 上の項目の残り（logoutと再login、QR、installした画面、keyboard、縦横、background、
  offline、cache clear、narrow viewport）。
- Claudeのdesktop appの中のbrowserは、Service Workerを登録できず、appが起動しなかった。対象の
  browserではない。

2026-12-15の、release候補のbuildでの、手元の確認（commit `19abf29`のemulator用のbuild。emulatorと
Playwrightのchromium。対象のbrowserと端末での確認ではない。記録は、
`artifacts/sharing-m6-g2-g6-local-20261215/README.md`）:

- 上の項目のうち、見たもの: 「Service Worker更新」「Firebaseの通信がcacheされない」のうち、共有中に、
  実際のService Workerを通してappが更新された場合（`19abf29`から`a9719a0`へ。3回実行して、3回通過。
  cacheに、ほかの配信元のURLは、入っていなかった）。「narrow viewport」のうち、共有の画面の、幅320pxと
  375pxでの表示（25の場面。横scrollと、はみ出す要素は、0件）。「touchとkeyboard」のうち、keyboard
  だけでの、login、作成、招待、退出、終了（13章）。
- 見ていないもの: 対象のbrowserと端末での、上の項目の全部（logoutと再login、QR、installした画面、
  touch、縦横、background、offline、cache clear、端末の幅での表示）。desktopのbrowserの窓を狭めた表示
  （見たのは、Playwrightのviewportである）。

2026-12-16の、release候補のbuildでの確認（commit `19abf29`のbuild。test用projectのHostingのpreview
channelと、実際のGoogle login。記録は、`artifacts/sharing-m6-g2-g6-test-project-20261215/README.md`）:

- 対象: desktop Chrome（Claudeが、拡張機能を通して操作した）、desktop Edge、Android Chrome、Androidの
  installした画面（この3つは、利用者が操作し、結果は利用者の回答による）。
- 上の項目のうち、見て、期待どおりだったもの: login（3つとも）。logoutと再login（Edge）。create
  （Chrome）、join（EdgeはURL、AndroidはQR）。normal tabとinstallした画面（Android）。touch（Android）と
  keyboard（Edge。Tab、Enter、Escで、共有の画面を開いて閉じる）。縦画面と横画面（Android）。narrow
  viewport（Edgeの窓を、スマートフォンほどの幅に狭めた。共有の画面、地図の画面、回る順番の表示）。
  background／resume（Android。別のappからの復帰と、sleep）。offline／online（Androidの機内モード。
  短いものと、10分）。Service Worker更新（3つの端末で、2回。共有OFFのbuildへの差し替えと、共有ONへの
  戻し）。cache clearの後に、再loginでroomへ戻れること（Edge）。
- 見ていないもの: Androidでのkeyboard。地図とrouteの画面の、keyboardだけでの操作。desktop Chromeでの、
  logoutと再login、cache clear。login後に、開いていた画面（招待の参加preview）へ戻ること。Firebaseの
  通信がcacheされないこと、fragmentがaddressと履歴に残らないことを、devtoolsで見る確認（`2361f33`
  までのbuildと、emulatorでは、見た）。Androidの端末の幅での表示は、利用者が、その幅で操作しただけで、
  はみ出しの有無を、個別には聞いていない。
- 後で行ったもの（2026-12-16 09時台。`19abf29`のbuild、desktop Chrome、test用project。記録は
  `artifacts/sharing-m6-devtools-20261216/README.md`、4章の「devtoolsでの確認」）: 通信先が設計7.5の
  3つだけであること、consoleとCSPの違反が0件であること、Cache StorageにFirebaseの応答が無いこと、
  招待の秘密が保存場所に無いこと、fragmentがaddressと履歴に残らないこと。
- 行わないと決めたもの（2026-12-16、利用者）: Androidでのkeyboard（「Androidでのキーボード操作は原則
  しない」。`AGENTS.md`へ、利用の前提として書いた）。
- 更新の案内が出ている間の画面は、Chromeでは、2回とも、古いbuildのままだった（4章の「G1の残りの手動の
  確認」で見た、更新を適用する前から画面が新しいbuildになる動きは、ここでは起きなかった）。

### 12.1 HTTPSの配信先でのloginの確認手順

状態: 2026-12-12に、test用projectのFirebase Hostingのpreview channelで実施した（PCのChromeと、
AndroidのChrome、installした画面）。結果は設計7.1と、`artifacts/sharing-m3-https-check-20261212/`に
ある。installした画面への戻り方は、`http://localhost`でのM0の実機確認と同じだった。実際の配信先
（Vercel）では、実施していない。

配信先について（2026-12-12に確かめたこと）: このrepositoryは、branchをpushしただけでは、Vercelへ
deployされない（deployは、mainを対象にした手動のworkflowだけが行う）。そのため、この確認には、
確認用の配信先を別に用意する必要がある。productionの配信先は使わない。

2026-12-16の注記: 上の「deployは、mainを対象にした手動のworkflowだけが行う」は、ほかの文書と食い違う。
`docs/各フェーズのFormal Exit達成.md`の16-2は、mainへのpushでVercelが自動で配布するのが従来の運用だ、と
書いている。手動のworkflow（`Foundation release`）は、productionへの配布を、まだ実行していない
（`docs/web-app-foundation-implementation-status.md`）。どちらが今の設定かは、利用者がVercelの画面で
見るまで、分からない（運用計画13.1）。同じ日の、利用者の回答: Git連携の自動deployは、無効である。
手動のworkflowは、1回も実行されていない（GitHubの実行の一覧を読んだ）。今のproductionへの配信は、
Vercelの画面からの、手動の配信である（利用者の回答。最新は、2026-12-09のcommit `5f6cb9a`）。共有の
公開も、この方法で行うと決まった（運用計画13.5）。

配信先は、test用projectのFirebase Hostingのpreview channelにする（2026-12-12に利用者が決めた）。
Vercel CLIからdeployする案は、Vercelへのloginとdeploy先の指定が要り、previewのURLがdeployのたびに
変わるので、採らなかった。

- 配信するもの: 対象のcommitを、一時作業ツリーで、test用projectの設定（運用計画2.1の定数）を使って
  buildした出力。emulatorへつなぐbuildは使わない。
- 配信の仕方: `artifacts/sharing-m3-https-check-20261212/hosting-cli.mjs`の`deploy`。channelの名前は
  `m3-login-check`で、7日で自動的に消える。Hostingの本番のchannel（`live`）は変えない。
- header: `vercel.json`のCSPなどのheaderを、Hostingの設定へ写して配信する（scriptが`vercel.json`から
  作る）。実際の配信（Vercel）とは別の仕組みなので、Vercelの上での動作の確認にはならない。`/api`が
  ないので、CSPの違反の報告先は404になる。
- URL: channelのURLは、test用projectのIDを含む。repository、報告へ書かない。scriptは、URLを
  repositoryの外のfileへ書く。

この確認で行う、実際のprojectへの操作は次のとおりである。どれも、利用者の了承の後に行う。

- preview channelへのdeploy（開発機のFirebase CLIから行う）。
- Google側のclientへ、戻り先のURL（`https://<配信先のhost>/`。末尾の`/`まで完全一致）を登録する
  （利用者が、Google Cloud consoleで行う）。
- loginすると、test用projectのFirebase Authenticationに、userが1件できる。Firestoreへは書かない。
  rulesは全拒否のままでよい（loginの成否は、rulesに関係しない）。
- 戻し方: preview channelを消す（scriptの`delete`）。登録した戻り先のURLを、Google側のclientから
  消す。Firebase consoleで、できたuserを削除する（残す場合は、そのままでよい）。

rulesが全拒否の間は、loginの後に、roomの一覧と招待のpreviewがerrorになる。これは、この確認では
正常である。作成と参加まで確かめる場合は、rulesのdeployと、作り物のdataの書込が要るので、対象と
戻し方を示して、別に了承を得る。

手順（各環境で行い、結果を環境ごとに記録する）:

1. PCのChrome: 配信先を開く。event一覧の1行の「共有を開く」から共有の画面を開き、
   「Googleでログイン」を押す。accountを選んで戻る。
   - 「ログイン中」と表示される。address barに`#id_token`が残っていない。
   - reloadの後も「ログイン中」のままである。
   - devtoolsのnetworkで、通信先が設計7.5の3つだけである。consoleに、CSPで止まった通信がない
     （HTTPSの配信先では、実際のCSPが付く。`localhost`のpreviewでは付かない）。
   - 「ログアウト」の後、「ログインしていません」と表示される。reloadの後も戻らない。
2. AndroidのChrome（installしていない状態）: 1と同じ。
3. Androidで、appをinstallする。installした画面の中でloginする。installした画面へ戻り、
   「ログイン中」と表示される。
4. Androidで、installしたまま、Chromeのtabで配信先を開いてloginする。どちらへ戻ったか（Chromeの
   tabか、installした画面か）を記録する。戻った先で「ログイン中」と表示される。
5. logoutした状態で、`https://<配信先のhost>/#join=`の後ろに、英数字32文字（作り物）を付けたURLを
   開く。共有の画面が開き、address barから`#join`が消える。loginして戻る。
   - 同じtabへ戻った場合: 招待が引き継がれ、参加のpreviewへ進む（rulesが全拒否の間は、errorの
     表示になる）。
   - installした画面へ戻った場合: 「招待のURLをもう一度開いてください」という案内が出る。
6. 同時に2つのtabでloginを始め、先に始めた方を後から完了させる。先に始めた方は、loginが成立せず、
   案内が出る。

結果は、環境（browserの版、端末、配信先）と一緒に`artifacts/`の下へ置き、設計7.1の
「確認していないこと」を書き換える。

## 13. accessibility

利用の前提（2026-12-13、利用者の決定。`AGENTS.md`の「screen reader と 200% zoom を利用の前提に
しない」）: このアプリは、screen readerでの運用と、browserの200% zoomでの運用を前提にしない。
実際のscreen readerで音声を聞く確認と、200% zoomでのreflowの確認は、行わない。下の一覧と13.1の
手順のうち、この2つに当たる項目は、対象外である（記録として残す）。既存の自動検査（axe、
`npm run test:a11y`）と、名前・役割・読み上げ用の領域の実装は、取り除かず、通る状態を保つ。keyboard、
focus、狭い画面、色以外の状態表現は、引き続き確かめる。

2026-12-16の利用者の決定（`AGENTS.md`の「共有の同期の表示には、読み上げ用の領域を置かない」）: 同期の
状態のアイコンとパネル、地図の画面の回る順番を表示する人の切り替え、「別のタブで共有中」「再読み込みが
必要」の表示には、読み上げ用の領域（`role="status"`、`aria-live`）を置かない。上の「取り除かず」の
うち、無くした帯と、この表示にあった領域の部分だけを改める。buttonの名前（`aria-label`）、開閉の状態
（`aria-expanded`）、パネルとdialogの名前は付け、自動検査は通る状態を保つ。入口で断った理由の領域
（`role="alert"`）など、ほかの読み上げ用の領域は、取り除かない。

WCAG 2.2 AAを目標に、少なくとも次を手動確認する。

- 共有入口からlogin／create／join／leave／closeまでkeyboardだけで操作できる。
- dialogの初期focus、trap、Esc、close後のfocus復帰。
- accessible name、heading、dialog title、form error関連付け。
- syncing、offline、conflict、成功、失敗、他のmemberの変更を適切なlive regionで通知する（同期の状態と、
  他のmemberの変更は、対象外。2026-12-16の決定で、アイコンとパネルにはlive regionを置かない）。
- 状態と、変更したmemberを色だけで表現しない。
- 他のmemberのrouteを見ていること、誰のrouteか、最終更新時刻を、色以外でも示し、screen readerで
  分かる。routeを見るmemberの選択をkeyboardで操作できる（2026-12-16から、選択は、右下の隅の
  切り替えのbuttonで行う。最終更新時刻は、一覧の見出しの下に出る）。
- QRと同値のURLをtextで利用できる。
- 200% zoomとreflow（対象外。2026-12-13の決定）。狭い画面（スマートフォンの幅）での表示は、確かめる。
- contrast、touch target、reduced motion。
- timeoutや自動更新、通知で操作中のfocusを奪わない。
- screen readerでmember、未送信件数、error actionを理解できる（実際のscreen readerでの確認は対象外。
  2026-12-13の決定。名前と役割が付いていることは、自動検査で確かめる）。

自動toolの結果があってもkeyboardの実確認を省略しない。screen readerの実確認は、行わない
（2026-12-13の決定）。

2026-12-15の、release候補のbuildでの確認（commit `19abf29`のemulator用のbuild。emulatorとPlaywrightの
chromium。scriptがkeyを押し、focusの位置と画面を記録した。人が端末で操作した確認ではない。記録は、
`artifacts/sharing-m6-g2-g6-local-20261215/README.md`）:

- 上の項目のうち、見て、期待どおりだったもの:
  - 共有の入口から、login、create、leave、closeまで、keyboardだけで操作できる（Tab、Enter、Space、
    Esc）。joinをkeyboardだけで行う確認は、既存の試験（`sharing-rooms.spec.ts`）にある。
  - dialogの初期focus（見出し）、trap（Tabで外へ出ない）、Esc、close後のfocus復帰（開いたbuttonへ
    戻る）。確認では、何も変えない答え（「やめる」）へfocusが置かれ、やめた後は、確認を出したbuttonへ
    戻る。loginの往復の直後にEscで閉じたときは、focusは、pageになる（戻る先のbuttonが無い）。
  - 状態を色だけで表現しない（同期の表示が、語と記号で出る。同期済み、接続待ちと未送信の件数、
    要確認の件数、共有停止中）。
  - QRと同値のURLをtextで利用できる（招待のURLの欄と「URLをコピー」）。
  - 狭い画面（幅320pxと375px）での表示。touch target（主な操作の部品は、高さ44px以上。同期の表示の
    中の「要確認を開く」だけ、90×32）。
- 見ていないもの: 変更したmemberの表示、routeを見るmemberの選択、取り込みと地図の画面の、keyboardでの
  操作と狭い幅。live regionの通知。contrast、reduced motion。通知がfocusを奪わないこと。結果不明と、
  上限のための待機の表示。Edgeと、実際の端末。
- この確認は、2026-12-16の画面の変更（設計13章）の前のbuildで行った。同期の表示についての結果
  （語と記号、「要確認を開く」の大きさ）は、headerの帯のものである。

### 13.1 M3の画面のscreen readerでの確認

状態: 音声での確認は、行っていない。2026-12-13の利用者の決定で、行わないことにした（このアプリは、
screen readerでの運用を前提にしない）。下の手順と表は、記録として残す。2026-12-12までに行ったのは、
次の2つである。

- 名前、役割、構造の自動検査: 共有の画面の8つの状態（loginの前、一覧、作成の確認、room、確認の問い、
  参加のpreview、取り込み、断られた招待）をaxeで検査し、中程度以上の違反は0件だった
  （`SharingFlows.integration.test.tsx`。色のcontrastは対象外）。
- この検査と、読み上げに渡る内容の点検で見つけて直したもの:
  - 参加者の一覧に名前がなかった。「参加者」と付けた。
  - 「コピーしました。」と、作成、終了などの途中経過の文は、文と同時に通知用の場所を作っていた。
    この形は、screen readerによっては読まれない。場所を先に置き、後から文を入れる形にした。

自動検査で分かるのは、名前と役割が付いていることまでである。実際に何が、どの順で読まれるかは、
次の手順で確かめる。Windowsのナレーター（Ctrl＋Windows＋Enterで開始）とChrome、または
AndroidのTalkBackとChromeで行う。作成と参加まで進むには、test用projectが要る（実行計画5.4の
確認と同じ準備）。loginの前の画面（1〜3）は、flag ONのbuildだけで確かめられる。

| 番号 | 操作                                                    | 読まれること                                                                                    |
| ---- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1    | event一覧の「共有を開く」を押す                         | dialogであることと、名前「共有」。続けて見出し「共有」                                          |
| 2    | Tabで進む                                               | 「Googleでログイン」、招待のURLの入力欄、「招待を開く」（入力するまで無効）、「閉じる」へ進める |
| 3    | 招待のURLの欄へ、招待ではない文字を入れて「招待を開く」 | 「招待のURLとして読み取れませんでした。」の警告（押した直後に、自動で読まれる）                 |
| 4    | loginの後、eventの「共有」を開く                        | 見出し「共有」。先へ進むと、品目の件数、人数の上限、期限、共有されるもの                        |
| 5    | ニックネームを入れずに「共有を始める」へ進む            | buttonが使えない（無効）と読まれる                                                              |
| 6    | 「共有を始める」を押す                                  | 途中経過の文（「…しています」）。終わると見出し「共有」                                         |
| 7    | roomの画面を先へ進む                                    | 状態、期限、人数。「参加者」という名前の一覧と、その件数。招待のURLの入力欄                     |
| 8    | 「URLをコピー」を押す                                   | 「コピーしました。」（押した直後に、自動で読まれる）                                            |
| 9    | QRへ進む                                                | 画像であることと、名前「招待のQRコード」                                                        |
| 10   | 「招待を作り直す」を押す                                | focusが「やめる」へ移り、問いの文（今までの招待が使えなくなる旨）が読まれる                     |
| 11   | 「共有を終了する」を押す                                | focusが「やめる」へ移り、問いの文が読まれる。「やめる」で、元のbuttonへ戻る                     |
| 12   | 招待のURLを開く（別のaccount）                          | 見出し「共有」。先へ進むと、event名、招待した人、品目の件数、期限、人数の上限                   |
| 13   | 無効な招待のURLを開く                                   | 「この招待は無効です」の警告（自動で読まれる）                                                  |
| 14   | 参加の後、取り込みの画面へ進む                          | 品目の件数と、取り込み先の選択肢（buttonの名前にevent名が入っている）                           |

確かめる点と、分かっている弱い点:

- 画面が切り替わった後は、focusが見出し「共有」へ移る。読まれるのは見出しだけで、新しい画面の内容は、
  利用者が先へ進んで読む。切り替わったことが伝わるかどうかを確かめる。
- 「…を確かめています…」などの、読み込みの間だけ出る文は、文と同時に通知用の場所を作っている。
  読まれない場合がある（内容は、読み込みの後の画面で分かる）。
- 結果は、使ったscreen reader、browser、端末と一緒に`artifacts/`の下へ置く。読まれなかったもの、
  順序が分かりにくかったものを記録する。

## 14. privacy／secret検査

- production bundleにservice accountのkeyや管理用credentialがない。
- source mapとbuild時の定数の注入を確認する。
- console、network error、analyticsへ招待秘密、QR payload、Auth tokenが出ない。
- URL query、Referer、browser historyに招待秘密が出ない。
- IndexedDB、localStorage、Cache Storageに招待秘密がない（login中の一時保存を採る場合は、戻った直後に
  消えている）。
- Auth sessionはFirebase SDK管理の場所だけに存在し、application独自copyがなく、logoutで削除される。
- 共有の文書に、Google accountの氏名、mail address、画像が保存されていない。
- XLSXと診断exportに秘密、uid、商品payloadが不必要に含まれない。
- CSPが必要なoriginだけを許可し、`script-src`が緩んでいない。
- Service WorkerがFirebaseの応答をcacheしない。

M3の時点（2026-12-11）で、自動で確かめているもの:

- 招待秘密が、URL、履歴のentry、`localStorage`、共有databaseへ出ない（`sharingLaunch.test.ts`、
  `sharingClient.test.ts`、`sharingRoomActions.test.ts`、`SharingFlows.integration.test.tsx`）。loginの
  間だけ`sessionStorage`へ置き、戻った直後に消す（`signInHandoffStorage.test.ts`）。
- 共有moduleで`localStorage`に触れるのが、loginの間の控えを扱う1 fileだけである
  （`npm run verify:architecture`）。
- CSPの`connect-src`が、設計7.5の3つと`'self'`だけである。`script-src`は`'self'`だけで、`frame-src`を
  足していない（`cspPolicy.test.ts`、`npm run verify:csp-policy`）。
- logoutの後に、roomの内容と招待URLを画面に表示しない（`SharingFlows.integration.test.tsx`）。

まだ確かめていないもの: 実際のbrowserでのconsoleとnetwork（HTTPSの配信先。12.1）、Cache Storage、
Service WorkerがFirebaseの応答をcacheしないこと、buildの成果物の走査の自動化、XLSXと診断の出力。

M6の時点（2026-12-14）で足したもの（結果は、実行計画5.7の実施記録）:

- buildの出力の走査: `artifacts/sharing-m6-release-prep-20261214/bundle-scan/scan-dist.mjs`。秘密鍵、
  service accountのkeyらしい文字列、emulatorへつなぐcodeとaddress、source mapが無いこと、共有を
  無効にしたbuildにFirebaseのaddressとSDKが無いことを見る。手で実行する道具で、`quality`には
  入れていない。
- Cache Storage: 実際のService Workerを通した確認（同じ場所の`pwa-update/`）で、appのorigin以外の
  応答がCache Storageに無いことを見る。相手はemulatorである。実際のFirebaseの応答では、まだ
  確かめていない。
- 診断の出力: 出す値と、出さない値を、unitで確かめる（`diagnostics.test.ts`。uid、nickname、event名、
  itemのIDと内容、operation ID、room IDの全体が、出力に無い）。
- 起動を止めた画面で、loginの戻りと招待のfragmentが、address barに残らない
  （`sharing-blocked-startup.spec.ts`）。

M6でも確かめていないもの: 実際のbrowserでのconsoleとnetwork、実際のFirebaseの応答とCache Storage、
実際の接続設定で作ったbuildの走査、XLSXの出力。

## 15. performanceと上限

仮上限をそのままrelease値にせず、次を実測する。

- 300商品の初期登録の時間、write回数、失敗時の再開。
- 300商品の初期取得の時間、read回数、memory、IDB書込時間。
- low-end Androidと低速回線での初回join。
- 同時5 memberの通常mutationとlistener。
- 5人、300商品、1日の想定利用での、read／write／delete回数と、無料枠に対する割合。
- outbox滞留時のUI responsiveness。
- room終了時の削除の時間とdelete回数。
- 共有OFFと共有中のそれぞれで、買い物操作の反応（`AGENTS.md`の基準と手順による手動測定）。
- 地図1枚の圧縮、送信、受信、展開、反映の時間と、その間の画面の反応（PCとlow-end Android）。
- 地図の送信と受信の通信量、保存量、read／write回数。
- 実行列の操作を続けたときの、routeの送信の回数。
- 共有中の、実行列の並べ替えと列の間の移動の反応（`range`、`drag`、`transfer`の手動測定）。

結果に基づき商品上限、accountごとのroom数、1回の書込の件数、最終確認時刻の間隔、地図の上限、
routeの送信の間隔を固定する。
測定していない項目は「性能未確認」と書く。

上限の確定（2026-12-15、利用者の決定。実行計画5.7の「G0の未決事項の確定」）: 商品上限は300件、
accountごとのroom数は作成2・参加を含めて5、1回の書込の件数は100件、最終確認時刻の間隔は2分、
地図の上限は1 roomに6枚・1枚は圧縮後で3.6 MBまで、routeの送信の間隔は3秒。どれも、仮置きの値
または決定済みの値のままである。上の項目のうち、測っていないものは、次のとおりで、確定の後も
残っている: low-end Androidと低速回線での初回join。同時5 memberと、5人・300商品・1日の利用の、
実際のFirestoreでの値（emulatorの想定と、3人での実測はある。運用計画8.6）。outbox滞留時の反応。
共有中（roomに入った状態）の買い物操作と`range`、`drag`、`transfer`（性能未確認）。地図の圧縮、送信、
受信、展開の、端末での時間と画面の反応（開発機での圧縮と展開の時間だけ、記録した）。

2026-12-20の追記（商品上限を600件へ変えた。利用者の決定。`SHR-DEC-158`。実行計画11.37）: 上の「商品上限は
300件」は、その時点の値である。今の値は、600件。確かめたのは、unit（600件は通り、601件は断る）、rulesの
試験（600は通り、601は拒否）、emulatorへつなぐclientの試験（600件のroomを作り、memberが全件を読む。
601件は、何も書かずに断る）、emulatorでの5人・600商品・1日の想定の読み書き回数（運用計画8.6）である。
確かめていないのは、実際のFirestoreでの600件のroom（作成、最初の取得、終了）、実際の回線と端末での
600件の初期登録と初期取得の時間、memory、IDB書込時間、600件のeventを共有している間の画面の反応である
（性能未確認）。

共有中の買い物操作の反応と、共有中の`range`、`drag`、`transfer`について（M6。2026-12-15）: 上の
2つの項目は、`AGENTS.md`の手順（150件と500件のevent、全144ケース）のままでは、測れない。

- 共有できるeventは300件までなので、500件の条件は、共有中にはできない（2026-12-20の追記: 上限は600件に変わったので、この理由は無くなった。下の、計測器の理由は残る）。
- 既存の計測器（`tests/browser/`の性能のspecと、`scripts/run-shopping-browser-evidence.mjs`）は、共有して
  いないbuildとeventを前提にしており、roomを作る手順と、emulatorへつなぐ手順を持たない。

利用者の決定（2026-12-15）: 共有を有効にしたbuild（roomには入らない）で、既存の全144ケースを測る。
roomに入った状態での測定（新しい計測のcodeが要る）は、行わない。このため、共有中（roomに入った
状態）の買い物操作の反応と、`range`、`drag`、`transfer`は、**性能未確認**である。共有を有効にした
buildでの測定の結果は、実行計画5.7にある（commit `ec50cd5`で、各5回の測定が1回合格した）。

release候補`19abf29`での測定（2026-12-16。4章の「性能の測定の1回目」と「2回目」）: 共有OFFのbuildで、
各5回の測定が、2回目に合格した（1回目は、一般機能の部分の失敗で止まり、性能4群は実行されなかった）。
共有を有効にしたbuildは、`19abf29`では、測っていない（性能未確認）。

memberによるitemの追加と、実行列のitemの受け渡し（`sharing-fs-v3`。未実装）について（2026-12-17、
利用者の決定。`SHR-DEC-056`）: 性能の手動測定は、行わない。実装の記録には「性能未確認」と書き、通常の
検査の通過を、性能の合格に読み替えない。既存の経路に触れる見込みの箇所は、設計17章と19章にある
（行の印、入力の規則の購読、限数の入力、実行列の「残り」の計算）。読み書き回数は、実装のときに、
`npm run measure:sharing-emulator`の想定へ足して測る（運用計画8.6に、見積もりだけがある）。

emulatorを使って次を測った（`npm run measure:sharing-emulator`。M2で測り、itemの受信の方式をM4までの
実装へ合わせて、2026-12-14に測り直した。同じ日に、読取を減らす変更の後で、もう一度測り直した。
結果は[運用計画](./sharing-feature-operations.md) 8.6）。

- 300商品の初期登録のwrite回数（312回）。
- 5人、300商品、1日の想定利用での、read／write／delete回数と、無料枠に対する割合。
- room終了時のdelete回数（320回）。

emulatorで測った時間は、実際の回線と端末の時間を表さない。時間、memory、IDB書込、端末での反応、
通信量は、まだ測っていない（性能未確認）。買い物操作の反応（性能4群）も、M2では測っていない。
M2はclientの製品codeを変えていない。

測定のscript（`firebase/measure/measure-emulator.mjs`）は、itemの受信を、現行の実装の方式で行う
（監視の起点は、端末が持つ最大値より後。listenerの最初の結果の後に、件数と`rowVersion`の合計を照合
する。memberは、参加で読んだitemの時刻を持つ。hostは、最初にappを開くまで時刻を持たず、その間は
全itemを監視する。protocol 5.3）。roomの画面を開くたびの読取（room文書とmemberの一覧。1人3回の
想定）も数える。appの製品codeを呼ぶのではなく、
同じ問い合わせを、scriptの中でSDKへ出す。集計の読取は、1回を1 readと数える（実際の請求の数は、
emulatorでは分からない。M6で確かめる）。結果は、`ESP_SHARING_MEASURE_OUT`のdirectory（指定が
なければ`artifacts/sharing-emulator-measurement`）へ出る。

## 16. rollback／incident rehearsal

- server通常write gate OFF。
- join／create gate OFF。
- client gate OFF版deploy。
- 直前の互換clientへrollback。
- rulesの修正のdeployと、直前のrulesへの戻し。
- 全拒否のrulesへの切替（緊急停止）。
- listener断からの収束。
- 招待漏えい時の再発行とmemberのremove。
- rulesの逸脱時の封じ込め。
- outboxを残したまま共有を停止。
- explicit fallbackとXLSX退避。
- 期限切れroomの定期削除の実行、中断、再実行。
- 無料枠の超過時の表示と、10分ごとの再試行による回復。

2026-12-15のrehearsal（test用project、3人のroom、commit `2361f33`のbuild。開発中の確認で、release
候補での判定ではない。結果は、実行計画5.7の「承認の後に行った作業」の7）:

- 行ったもの: server通常write gate OFF。join／create gate OFF。全拒否のrulesへの切替と復帰。
  client gate OFF版deploy。直前の互換clientへrollback（共有OFFのbuildから、共有ONのbuildへ戻した）。
  outboxを残したままの停止（止めている間の変更が、端末に残り、再開の後に送られるか、「要確認」
  として出ること）。招待の再発行とmemberのremove（12章の確認の中で行った）。
- 行っていないもの: rulesの修正のdeployと、直前のrulesへの戻し。listener断からの収束。rulesの
  逸脱時の封じ込め。explicit fallbackとXLSX退避。期限切れroomの定期削除。無料枠の超過時の表示と
  回復。所要時間の計測。

2026-12-15の、release候補のbuildでの短い確認（test用project、3人のroom。全拒否の間は、`a9719a0`の
build。製品のcodeは、release候補の`19abf29`と同じ。記録は、
`artifacts/sharing-m6-recheck-20261215/README.md`）:

- 行ったもの: 全拒否のrulesへの切替と復帰。全拒否の間、3つの端末は「共有の受付を、運用側で止めて
  います」と表示し、一覧から外す案内は出なかった（rehearsalで見つけた表示を直した後の確認。hostは
  Claudeが見た。ほかの2つは、利用者の報告）。outboxを残したままの停止（止めている間の変更が、3つの
  端末に残り、戻した後に「もう一度つなぐ」で送られた）。buildの置き換え（2回）。
- 行っていないもの: server通常write gate OFF、join／create gate OFF、client gate OFF版deployと
  戻し（`2361f33`のbuildでのrehearsalのまま）。上の「行っていないもの」の全部。

2026-12-15の、release候補のbuildでの、手元の確認（commit `19abf29`のemulator用のbuild。emulatorと
Playwrightのchromium。test用projectではない。記録は、
`artifacts/sharing-m6-g2-g6-local-20261215/README.md`）:

- 行ったもの: 「explicit fallbackとXLSX退避」のうち、hostが共有を終了した後の、memberの端末。端末は、
  自分で気づいて、「共有停止中」と、eventをそのまま使えること、一覧から外す方法、「Excel形式で出力」で
  残せることを出した。その後、eventを変更でき、event一覧のメニューから、XLSXを出力できた。
- 行っていないもの: 出力したXLSXの中身の確認（大きさだけを見た）。実際の端末でのfileの保存。外された
  memberと、全拒否の間の、XLSXへの出力。上の「行っていないもの」の残り（rulesの修正のdeployと戻し、
  listener断からの収束、rulesの逸脱時の封じ込め、期限切れroomの定期削除、無料枠の超過時の表示と回復、
  所要時間の計測）。

2026-12-16の、release候補のbuildでの確認（commit `19abf29`のbuild。test用project、3人のroom、3台。
hostはClaudeが見た。ほかの2台は、利用者の回答。consoleの操作は、利用者。記録は、
`artifacts/sharing-m6-g2-g6-test-project-20261215/README.md`、実行計画5.7）:

- 行って、期待どおりだったもの:
  - server通常write gate OFF: hostの変更は、端末に残り、「共有停止中」と、運用側で止めていることが
    出た。戻して「もう一度つなぐ」を押すと、送られた。
  - join／create gate OFF: hostの作成は、理由を示して断られた。退出したmemberの参加は、受け付けられ
    なかった（利用者の回答。画面の文面は、聞いていない）。戻した後、参加し直せ、新しいroomも作れた。
  - client gate OFF版deployと、直前の互換clientへのrollback: 同じ配信先を、`19abf29`の共有OFFのbuildへ
    差し替え、共有ONのbuildへ戻した。OFFの間、3台とも、共有の入口が消え、eventと内容が残った。戻した
    後、OFFの間の変更は、黙って送られず、「要確認」に出て、選んでから送られた（outboxを残したままの
    停止に当たる）。
  - rulesの修正のdeployと、直前のrulesへの戻し: repositoryのrulesは変えず、招待の作成だけを拒否する
    確認用のrulesを一時folderに作って、deployした（`rules-rehearsal.mjs`）。hostで、招待の作成が断られ、
    品目の変更は送られた。repositoryのrulesをdeployし直すと、招待を作れた。置いていたのは、約3分。
    memberの端末の表示と、consoleのrulesの履歴は、見ていない。
  - listener断からの収束: Androidの機内モード（短いものと、10分）、sleep、別のappからの復帰の間に、
    両方の側で変更し、戻した後に、どちらも届いた。
  - 招待漏えい時の再発行とmemberのremove: memberを外し、招待を作り直した。作り直す前の招待と、止めた
    招待では、参加できなかった（利用者の回答）。
  - 期限切れroomの削除（consoleでの手順。1回）: 利用者が、consoleで、roomの期限を過去へ書き換えた。
    3台とも、自分で「共有停止中」と、期限切れの文と、一覧から外す方法とXLSXへの出力の案内を出した。
    hostでは、その後の変更が端末に残り、送る列へは入らなかった。利用者が、consoleで、roomの文書を
    「ドキュメントを削除」で消した（下の階層も消える、と表示された。数クリック）。
  - 全拒否のrulesへの切替: 片付けとして行った（deployは成功）。その間の端末の表示は、今回は見て
    いない（上の、2026-12-15の短い確認で見た）。
- 期待と違った点（1件。利用者の判断を待つ）: roomの文書を消した後、そのroomを作ったaccount（host）は、
  「一覧から外す」が「この操作は許可されていません。」で断られ、外せなかった。出た文（「メンバーでは
  なくなっています（退出したか、作成した人が外しました）」）も、この場合の事実と合わない。参加した
  だけの2台は、外せた。利用者が、consoleで、hostのaccountの文書（`sharingUsers`）の`hostedRoomIds`と
  `joinedRoomIds`を空にした後は、hostでも外せた。
  - 原因（codeを読んで。実行で見たのは、上の1回）: 「一覧から外す」（`leaveRoom`）は、roomの文書が
    読めないとき、`joinedRoomIds`からだけroomを除く。rulesは、`joinedRoomIds`が`hostedRoomIds`を
    すべて含むことを求めるので、作ったaccountの書込は、断られる。
  - 起こりうること（確かめていない）: 作成の枠（同時に2つ）が戻らず、2つたまると、そのaccountは、
    新しいroomを作れなくなる。
  - 運用計画11章の後始末の手順には、作ったaccountの文書を直すことが、書かれていない。
  - 決定（2026-12-16、利用者）: 直さずに、運用の手順へ足す（実行計画5.7）。codeとrulesは、変えない。
    運用計画11章へ、consoleでの削除の手順（作ったaccountの文書を直すことを含む）を書いた。作った
    accountが、運用者が直すまで外せないことと、文が事実と合わないことは、承知のうえで残る。
- そのほかに分かったこと: hostが「共有を終了する」で終えたroomの文書は、`closed`の状態で、serverに
  残る（今回、G2の照合で終了したroomの文書が、1つ残っていた）。運用計画11章は、これを消すことを、
  はっきりとは書いていない（上の決定で、運用計画11章へ足した）。
- 行っていないもの: rulesの逸脱時の封じ込め。期限切れroomの削除の、中断と再実行。運用者用のscriptでの
  削除（scriptは、作っていない。consoleで行った）。無料枠の超過時の表示と、10分ごとの再試行による回復
  （利用者の決定で、行わない。emulatorの自動試験にある）。止まった後の、実際の端末でのXLSXへの出力。
  所要時間の計測。5人。1日を通した利用。

## 17. release不可条件

次が1件でもあればreleaseしない。

- local data lossまたは誤merge
- cross-room access
- 未認証／失効memberのaccess
- 重複副作用またはoutbox消失
- purchase状態のserver不整合
- secret漏えい
- rollbackまたは停止手順が未検証
- 対象browserの再現性あるcrash
- 対象browserでloginできない
- keyboardの主要導線blocker（screen readerは対象外。2026-12-13の決定）
- rules試験が`NOT AVAILABLE`
- 仮上限と無料枠の実測がない
- 共有OFFの既存機能の回帰

## 18. 証跡の扱い

release証跡には次を含める。

- Gate ID
- date／time
- commit SHA
- build ID
- environment（emulator／test用project／production）とprotocol version
- feature gate状態
- browser／device／OS
- commandまたは再現手順
- expected／actual
- `PASS | FAIL | NOT RUN`
- artifact link
- reviewer

商品内容、nickname、招待秘密、uid、Google accountの情報、sessionを証跡へ貼らない。canonical文書へ
日々の長大な進捗を追記せず、issue、CI artifact、release recordへ分離する。
