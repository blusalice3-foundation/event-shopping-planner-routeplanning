# 共有・連携機能 検証計画

> 状態: Test plan／機能未着手（2026-12-10 改訂）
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

2026-12-10のsource確認の結果:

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

現在存在しないもの:

- 共有機能のbrowser試験（複数のbrowser context）

導入前はこれらを自動`PASS`と記録しない。追加時は`package.json`、tool設定、本書を同じ変更で更新する。

rulesの試験（`npm run test:sharing-rules`）の動き方:

- `scripts/sharing/run-firestore-emulator.mjs`が、Firebase CLI（`firebase-tools`。版は`package.json`で
  固定）の`emulators:exec`でFirestoreのemulatorを起動し、`firebase/tests/`の試験を`node --test`で
  順に実行して、emulatorを止める。
- project IDは`demo-esp-sharing`で固定する。`demo-`で始まるIDは、実際のprojectへつながらない。
  loginも、接続設定のfileも使わない。
- emulatorは`127.0.0.1`の8085番を使う。
- 試験fileを足したときは、`package.json`の`test:sharing-rules`へpathを書き足す（書き足さないと
  実行されない）。
- `quality`、`quality:local`、通常CIには、まだ含めていない（CIにJDKがないため）。rulesまたは
  `firebase/`を変えたときは、手元で実行する。CIへ組み込むかは、公開準備（M6）までに決める。

emulatorとrules試験に必要なもの:

- Java: 現在のFirebase CLI（15系）はJDK 21以上を求める。次の版（16）はJDK 25以上を求めると予告
  されており、起動のたびに警告が出る。開発機には、既定のJava（8）とは別にJDK 21がある。CIには
  未導入である。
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

## 5. 要件trace

| 要件領域          | 主な要件ID                 | 自動試験                              | 手動試験                        |
| ----------------- | -------------------------- | ------------------------------------- | ------------------------------- |
| feature gate      | `SHR-FLG-*`、`SHR-LOC-001` | unit、existing regression、build      | gate OFF smoke                  |
| 識別子とroom link | `SHR-ID-*`                 | unit、integration                     | rename／delete／復元の確認      |
| room作成          | `SHR-ROOM-*`               | rules、payload、integration           | 作成dialog                      |
| 招待／参加        | `SHR-JOIN-*`               | rules、expiry、E2E                    | URL／QR、実機のlogin            |
| 共有data          | `SHR-DATA-*`               | projection、validation、rules         | 共有前preview                   |
| 地図とhall        | `SHR-MAP-*`                | unit、worker、rules、multi-client     | 実際の地図での配布と反映        |
| route             | `SHR-ROUTE-*`              | unit、rules、multi-client             | 他のmemberのrouteの表示         |
| 同期／競合        | `SHR-SYNC-*`               | rules、multi-client、race             | conflict dialog                 |
| offline           | `SHR-OFF-*`                | IDB、reload、timeout、multi-tab       | sleep／PWA復帰                  |
| lifecycle         | `SHR-LIFE-*`               | rules、state、expiry                  | leave／close／fallback          |
| UX／a11y          | `SHR-UX-*`                 | component、`test:a11y`                | keyboard、reader、zoom          |
| security          | `SHR-SEC-*`                | rules negative、bundle scan、CSP      | devtools／network確認           |
| non-functional    | `SHR-NFR-*`                | 性能の手動測定、read／write回数の計測 | mobile回線、停止手順のrehearsal |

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
- hostではないmemberの、商品内容の編集、追加、削除の入口が止まる。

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

| file                         | 内容                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------- |
| `config.test.mjs`            | `sharingConfig/runtime`の初期値（全gate OFF）、index定義、CLIの設定             |
| `rules-rooms.test.mjs`       | server gate、protocol versionの停止、roomの作成・read・状態遷移、`sharingUsers` |
| `rules-members.test.mjs`     | 招待、参加、join proof、member文書、退出とremove、終了後の後始末                |
| `rules-items.test.mjs`       | itemの作成・read、購入の記録、商品内容とtombstone、先着とやり直し、一括の書込   |
| `rules-maps-routes.test.mjs` | 地図の目録とpart、日ごとの設定、route、別room・退出済み・終了後のread／write    |

次の項目は、clientの処理が要るため、rulesの試験には含めていない。clientを作るmilestoneで試験する。

- 8.3のうち、書込直後の応答喪失の模擬、作成の途中で止まったroomの再開（M3、M5）。rulesの試験では、
  同じoperation IDのやり直しと、他のmemberが進めた後のやり直しを、protocol 5.4のtransactionで
  確かめている。
- 8.4のうち、room終了とitem mutationの競合、招待の再発行とjoinの競合、member退出とoutboxの送信の
  競合（M4、M5）。rulesの試験では、終了後・再発行後・退出後の書込が拒否されることを確かめている。
- 8.5のうち、test用projectで行う項目と、8.6（deploy）。これらは、確認用のpage
  （`artifacts/sharing-m2-real-check-20261211/`）を使って、手で1回行った（8.5、8.6の末尾）。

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

## 12. browser／PWA

仮の正式matrix:

- desktop Chrome current
- desktop Edge current
- Android Chrome current
- Android installed PWA

各対象で確認:

- 実際のGoogle accountでのlogin、logout、再login
- login後に、開いていた画面（招待の参加previewを含む）へ戻る
- create／join／URL fragment／QR
- normal tabとinstalled PWA
- touchとkeyboard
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

## 13. accessibility

WCAG 2.2 AAを目標に、少なくとも次を手動確認する。

- 共有入口からlogin／create／join／leave／closeまでkeyboardだけで操作できる。
- dialogの初期focus、trap、Esc、close後のfocus復帰。
- accessible name、heading、dialog title、form error関連付け。
- syncing、offline、conflict、成功、失敗、他のmemberの変更を適切なlive regionで通知する。
- 状態と、変更したmemberを色だけで表現しない。
- 他のmemberのrouteを見ていること、誰のrouteか、最終更新時刻を、色以外でも示し、screen readerで
  分かる。routeを見るmemberの選択をkeyboardで操作できる。
- QRと同値のURLをtextで利用できる。
- 200% zoomとreflow。
- contrast、touch target、reduced motion。
- timeoutや自動更新、通知で操作中のfocusを奪わない。
- screen readerでmember、未送信件数、error actionを理解できる。

自動toolの結果があってもkeyboardとscreen readerの実確認を省略しない。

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

M2で、emulatorを使って次を測った（`npm run measure:sharing-emulator`。結果は
[運用計画](./sharing-feature-operations.md) 8.6）。

- 300商品の初期登録のwrite回数（312回）。
- 5人、300商品、1日の想定利用での、read／write／delete回数と、無料枠に対する割合。
- room終了時のdelete回数（320回）。

emulatorで測った時間は、実際の回線と端末の時間を表さない。時間、memory、IDB書込、端末での反応、
通信量は、まだ測っていない（性能未確認）。買い物操作の反応（性能4群）も、M2では測っていない。
M2はclientの製品codeを変えていない。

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
- 無料枠の超過時の表示と、翌日の回復。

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
- keyboard／screen readerの主要導線blocker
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
