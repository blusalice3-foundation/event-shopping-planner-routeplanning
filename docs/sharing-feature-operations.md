# 共有・連携機能 運用計画

> 状態: Draft（2026-12-10 改訂。2026-12-14に、M4までの実装の状態と、M5の実装を反映した）
>
> 本書は有効化、監視、停止、rollback、保持のrunbookである。M4までに、rules、index定義、rulesの試験、
> room操作の試験、共有のbrowser試験を作り、test用のFirebase projectで確認した（6章、8.6）。
> production用のprojectへのdeploy、有効化、公開は、まだ行っていない（M6）。本書の手順のうち、
> 実行したと書いていないものは、実行していない。
>
> 2026-12-10の利用者決定（Firebaseのtest用とproduction用の2 project、無料plan、Cloud Functionsなし）を
> 反映した。
>
> 2026-12-16に、productionの準備と最初の有効化の手順の案を、13章へ足した。案であり、13章の手順は、
> 1つも実行していない。
>
> 2026-12-17に、server契約を`sharing-fs-v2`へ切り替える手順の案を、14章へ足した。同じ日に、test用
> projectで、14.2の2から8を1回通した（14.5）。production用projectでは、同じ日に、14.2の3（利用者）と
> 4（rulesのdeploy）までを行った（14.6）。5より後は、行っていない。
>
> 2026-12-17に、memberによるitemの追加と、実行列のitemの受け渡し（server契約`sharing-fs-v3`）を作ると
> 決めた。productionは、`sharing-fs-v1`から`sharing-fs-v3`へ、1回で切り替える（`sharing-fs-v2`だけの
> 切り替えは、行わない）。方針を14.7へ足した。`sharing-fs-v3`は、未実装で、手順も、まだ書いていない
> （2026-12-17に、repositoryのrulesだけを`sharing-fs-v3`にした。どのprojectへも、deployしていない）。
>
> 2026-12-20に、`sharing-fs-v3`への切り替えの手順の案と、test用projectでのrehearsalの計画を、15章へ
> 足した。案であり、15章の手順は、1つも実行していない。同じ日の利用者の報告では、productionは、
> `sharing-fs-v2`への切り替えを済ませている（15.1）。切り替えは、`sharing-fs-v2`から`sharing-fs-v3`に
> なる（上の「`sharing-fs-v1`から、1回で」は、当てはまらなくなった）。`sharing-fs-v3`のclientは、
> 作業branchにある（mainへは、入っていない）。

## 1. 運用原則

- local-first: 共有障害や無効化で既存local eventを失わせない。
- default off: clientとserverのgateを明示的に開くまで共有を起動しない。
- default deny: rulesで許可されていないaccessを拒否する。
- rules as code: rulesとindexはrepositoryで管理し、consoleでの直接編集を正本にしない。
- secret minimization: client、log、診断、XLSXへ秘密を残さない。
- staged rollout: emulator、test用project、productionの順に開放する。
- evidence separation: 日々のconsole出力や長い作業記録をこの規範文書へ追記しない。

## 2. feature gate

### 2.1 client gate

client向けの設定は、build時の定数として注入する（環境変数が自動ではclientへ渡らない構成のため）。
定数名はM1で固定し、`vite.config.ts`の`define`と、buildへ渡せる環境変数の名前の一覧
（`scripts/lib/artifact-builder-core.mjs`、`scripts/provider/vercel-command-environment.mjs`）へ
登録する。`config/provider-policy.json`はserver側の環境変数の名前を固定するものであり、client向けの
定数は対象ではない。

- 共有の有効／無効
- Firebaseのweb app用の接続設定（project ID、API key、app IDなど）

定数名は、M1で次の6つに固定した（2026-12-10）。有効にするには、6つすべてが要る。

| 定数名                          | 内容                                                             |
| ------------------------------- | ---------------------------------------------------------------- |
| `VITE_SHARING_ENABLED`          | 共有の有効／無効。`true`との厳密一致だけを有効とする             |
| `VITE_FIREBASE_API_KEY`         | Firebaseのweb app用のAPI key                                     |
| `VITE_FIREBASE_AUTH_DOMAIN`     | FirebaseのAuth domain                                            |
| `VITE_FIREBASE_PROJECT_ID`      | Firebaseのproject ID                                             |
| `VITE_FIREBASE_APP_ID`          | Firebaseのweb appのID                                            |
| `VITE_SHARING_GOOGLE_CLIENT_ID` | Googleのlogin画面へ移るときに使うclient ID（login方式は設計7.1） |

`VITE_SHARING_GOOGLE_CLIENT_ID`は、appが自分でGoogleのlogin画面へ移る方式（`SHR-DEC-015`）に要るため、
M1で必須の設定に加えた。どれも秘密の値ではない（clientへ配る値である）が、実値はcommitしない。
接続設定の5つは、値の形も検査する。欠けている、または形が合わない設定が1つでもあれば、共有は
無効のままになる（`src/features/sharing/domain/featureGate.ts`）。

M3で、CSPの`connect-src`へ、Firebaseの3つの通信先を足した（設計7.5。`config/csp-policy.json`、
`vercel.json`）。CSPはbuildの定数ではなく配信の設定なので、共有が無効のbuildにも同じCSPが付く。
共有が無効のbuildは、この3つへ通信するcodeを含まない。

試験用の定数が1つある（2026-12-12に追加）。`VITE_SHARING_EMULATOR`が`true`のbuildは、Firebaseの
projectではなく、このPCのemulatorへつなぐ。共有のbrowser試験（`npm run test:sharing-browser`）だけが
使う。配布するbuildには使わない。

- この定数は、名前の一覧（上の2つのfile）へ登録していない。配布物を作る経路
  （`artifact-builder-core.mjs`）は、一覧にない`VITE_`の名前があると止まる。Vercelのcommandへは、
  一覧にない名前は渡らない。
- release buildの検証は、emulatorへつなぐcodeを含む出力を不合格にする。
- 共有が無効のbuildでは、この定数を指定しても、何も変わらない。

規則:

- 共有の有効は、明示的に有効を表す値との厳密一致だけとする。
- 未設定、無効、接続設定の欠落時は、共有入口、Firebase SDKの読み込み、Auth、listener、outbox senderを
  起動しない。
- 接続設定があるだけでrelease可と判定しない。
- service accountのkey、管理用credentialをclient向けの設定とrepositoryへ入れない。
- 設定の実値をcommitしない（配信先の環境設定で与える）。
- Auth sessionはFirebase SDK管理storageだけを使い、独自copyを作らない。
- logout時にSDK sessionを削除し、共有端末でsessionが残るriskを利用者へ案内する。未送信の変更と
  room linkは端末に残る（`SHR-DEC-020`）ことも案内する。

### 2.2 server gate

`sharingConfig/runtime`文書で、次を独立して停止できるようにする。

- room作成
- 新規参加
- 通常業務write

この文書は、運用者がFirebase consoleまたは管理toolで書き換える（clientからのwriteはrulesで拒否）。
反映は、clientが次に書込を試みたときからである（rulesが書込のたびにこの文書を参照する）。
参加済みのmemberの受信（read）は、gateを閉じても止まらない。readも止める場合は、2.3の緊急停止を
使う。

M5の実装（2026-12-14。実行計画9.3のNo. 2）: clientは、同期を始めるときに、この文書を1回読む。文書が
無い、または通常業務writeのgate（`writesEnabled`）が閉じていれば、そのroomの送信も受信も始めず、
「共有の受付を、運用側で止めています」と示す（未送信の変更は、端末に残る）。受け付けるprotocol versionに
端末の版が無ければ、同じく始めず、アプリの更新を案内する。読むのは始めるときの1回だけなので、同期の
途中でgateを閉じた場合、開いたままの端末は、受信を続ける（送信は、rulesが拒否する）。その端末も、
再読み込みをするか、止まった後に「もう一度つなぐ」を押すと、読み直す。gateを開いた後は、利用者が
「もう一度つなぐ」を押すか、再読み込みをすると、続きから送る（自動では読み直さない）。

最初に置く値は`firebase/sharing-runtime.initial.json`にある（3つのgateがすべてOFF。受け付ける
protocol versionは、2026-12-17の実行計画11章の段1から`sharing-fs-v3`。その前は、同じ日から
`sharing-fs-v2`、それまでは`sharing-fs-v1`。productionとtest用projectの文書は、このfileを変えても
変わらない）。rulesをdeployしたら、gateを開く前に、この値で文書を作る。
この文書がない間は、作成、参加、業務writeがすべて拒否される。`protocolVersions`から版を外すと、
その版のroomへの参加と業務writeが拒否される（旧いclientの停止に使う）。

client gateを閉じても旧clientが動く可能性があるため、incident時はserver gateを先に閉じる。

### 2.3 緊急停止

server gateで足りない場合（rulesの欠陥など）は、共有の全文書を拒否するrulesをdeployする。deployには
管理者の権限とFirebase CLIが要る。手順と所要時間はM6でrehearsalして記録する。

## 3. 環境

| 環境          | 用途                            | data                  |
| ------------- | ------------------------------- | --------------------- |
| emulator      | rules、状態遷移、破壊試験       | fixtureだけ           |
| test用project | browser、PWA、実機のlogin、実測 | synthetic dataだけ    |
| production    | 正式利用                        | retentionと監視を適用 |

要件:

- test用とproductionは別のFirebase project、別の接続設定を使う。
- 配信先（Vercel）のpreviewはtest用project、productionはproduction用projectへ接続する。
- deploy前に、project ID、環境名、gate状態を順番に二回確認し、確認記録を残す。
- emulatorのdata、負荷fixture、破壊的試験を実projectで実行しない。
- productionをtest用の代わりに使わない。

2026-12-16の注記: 上の「配信先（Vercel）のpreviewはtest用project」は、実際には使っていない。M3からM6の
確認で使った配信先は、test用projectのFirebase Hostingのpreview channelである（検証計画12.1）。Vercelの
previewを使うかどうかと、productionへbuildが届く経路は、決まっていない（13.1）。

projectの準備（利用者の作業。M0）:

- Firebase projectを2つ作成する（無料plan。課金を有効にしない）。
- Firestoreを作成する。regionは東京（`asia-northeast1`）を仮置きとする。regionは作成後に変更できない
  （`SHR-DEC-023`）。無料枠の対象になるdatabaseは、1 projectにつき1つだけである。
- Authenticationで、loginの提供元としてGoogleを有効にする。
- web appを登録し、接続設定を取得する。
- Google側のclient（Googleを有効にしたときに、そのprojectに作られるweb用のclient）へ、appの配信先を
  登録する。戻り先のURLは完全一致で登録する（productionの配信先、test用の配信先、開発用の
  `http://localhost`の各port）。別のprojectで作ったclientを使う場合は、Firebase側の許可一覧へ
  そのclient IDを登録する。appが使う戻り先は、配信元の直下（`<origin>/`。末尾の`/`を含む）である
  （M3で確定。設計7.1）。
- Firestoreのrulesは、最初は全拒否にしておく（M2でrulesをdeployするまで）。

接続設定（API keyを含む）は、clientへ配る前提の公開値である。守りは、rules、Google側のclientの
戻り先の制限、API keyの利用元の制限で行う。管理用のkey（service account）は別物であり、clientと
repositoryへ入れない。

Firebase CLI（`firebase-tools`）は、版を`package.json`で固定してある。CLIの設定は
`firebase/firebase.json`、rulesは`firebase/firestore.rules`、index定義は`firebase/firestore.indexes.json`に
ある。project IDを書くfile（`.firebaserc`）はrepositoryへ置かない。

repositoryにあるnpm scriptは、emulatorを使う試験と測定だけで、実際のprojectへは接続しない。CLIの
loginは運用者が行う。存在しないcommandを本書へ実行済みとして記録しない。

test用projectへのdeployは、M2の確認で1回行った（2026-12-11）。project IDは、repositoryの外の接続設定の
fileから読み、本書とrepositoryへは書かない。

```text
firebase deploy --only firestore:rules,firestore:indexes --project <project ID> --config firebase/firebase.json --non-interactive
firebase deploy --only firestore:rules --project <project ID> --config <全拒否のrulesだけを指す設定> --non-interactive
firebase firestore:delete <path> --project <project ID> --recursive --force
```

- 1行目がdeployである。rulesの構文の検査とindex定義の反映まで成功した。
- 2行目が戻し方である。確認の後、この方法で全拒否へ戻した。
- 3行目が文書の削除である。CLIは、削除した件数を表示しない。削除の後の状態は、consoleで見る。
- この3つを、project IDを表示せずに実行するscriptが、`artifacts/sharing-m2-real-check-20261211/`に
  ある（確認用。npm scriptにはしていない）。
- index定義の、索引から外す指定は、rulesを全拒否へ戻した後も、test用projectに残っている。

productionへのdeploy手順は「未整備」とする。production用のprojectを作るときに、対象、command、
戻し方を決めて、本書へ記録する。手順の案を、13章に書いた（2026-12-16。案であり、決まっていない点が
残る。実行していない）。

## 4. secretとprivacy

clientへ配布可能:

- Firebaseのweb app用の接続設定（公開を前提とした値。accessはrulesで守る）

clientへ配布禁止:

- service accountのkey
- Firebase CLIのlogin情報、管理用token
- operator credential

Firebaseのweb API keyは秘密ではないが、他の用途に使われないよう、使えるAPIと呼び出し元を制限する
設定を検討する（M0）。

log、analytics、diagnosticへ記録禁止:

- 招待URL、fragment、QR payload
- Auth token
- 商品名、remarks、価格などの業務payload
- nickname、uid、Google accountの氏名とmail address

error code、app／protocol version、件数、遅延、gate状態など、運用に必要な非秘密metadataだけを記録する。

運用者に見えるもの（利用者への説明に含める）:

- Firebase consoleから、loginしたaccountを識別する番号、共有中の商品内容、nickname、招待文書が見える。
- loginしたaccountのmail addressと氏名は、Firebaseの認証に保存されない（Googleへ求める情報を本人の識別
  だけにしているため。2026-12-10に実機で確認し、consoleのuserの一覧にも出ないことを利用者が確認した）。
- 共有中の地図（圧縮したbyte列）、hall定義、各memberの回る順番も、Firebase consoleから見える。
- `sharing-fs-v2`から: itemのURLと保護設定、hostが表から作ったeventの、表のURL、sheet名、最後に
  取り込んだ日時（`hostState/current`。他のmemberには見えない）も、Firebase consoleから見える。表の
  URLを知っていても、表を開けるかどうかは、その表の共有の設定による。room作成の前の文面に書いて
  ある（設計16.1）。

地図は、利用者がXLSXから取り込んだdataである。共有を始めると、その地図が全memberの端末へ配られ、
退出や終了の後も各端末に残る。このことを、共有開始前にhostへ表示する（`SHR-MAP-009`）。

## 5. 通常deploy

共有資材が実装された後の順序:

1. Git管理下のclean working tree、対象commit、環境、責任者を確認する。
2. [検証計画](./sharing-feature-verification.md)のcode gateとrules試験を実行する。
3. 直前のrulesへ戻す手順と、client rollbackの手順を確認する。
4. server gate OFFのまま、互換的なrulesとindexをdeployする。
5. clientをgate OFFでdeployする。
6. local-only機能と共有入口非表示をsmoke testする。
7. test用projectでserver gateを開き、login、作成、参加、同期、退出、終了、fallbackを確認する。
8. productionのclient gateを開く。
9. error、outbox、Auth、無料枠の消費、後始末を観測する。
10. 中止条件（7.3）を満たさないことを確認する。

rulesとclientを同時に非互換変更しない。rulesは少なくとも直前clientを安全に拒否できること、または
動かし続けられることを確認してからdeployする。

## 6. quality command

現行repoで利用できるcommand:

- `npm run typecheck`
- `npm run lint`
- `npm run format:check`
- `npm run test:encoding`
- `npm run test:unit`／`npm run test:integration`／`npm run test:worker`
- `npm run build:release-a`
- `npm run verify:csp-policy`／`npm run verify:dependency-usage`／`npm run verify:architecture`／
  `npm run verify:provider-policy`
- `npm run test:browser:functional`
- `npm run test:a11y`
- `npm run test:sharing-rules`（emulatorでのrules試験。JDK 21以上が要る。
  [検証計画](./sharing-feature-verification.md) 3章。GitHubでは、rulesと共有のserver操作のcodeが
  変わったときだけ、`sharing-rules`のworkflowが実行する）
- `npm run measure:sharing-emulator`（emulatorでの件数とread／writeの測定）
- `npm run test:sharing-client`（emulatorで、clientのroom操作を実際のrulesに対して動かす試験。
  JDK 21以上が要る。検証計画3章）
- `npm run test:sharing-browser`（複数のbrowserで、loginから作成、招待、参加、取り込みまでと、
  同期（M4で追加。購入の記録、商品内容、競合）、地図とroute（M4bで追加）、offlineとlifecycle（M5で
  追加）を、emulatorに対して動かす試験。JDK 21以上が要る。emulatorへつなぐbuildを作り、終わると
  `dist`を消す。検証計画3章、9章、10章）

将来追加するもの:

- rulesとindexのdeploy
- 期限切れroomの削除（運用者用のscript）

追加後は`package.json`または再現可能なtool設定を正本とする。手作業だけの秘密値付きcommandを
文書へ貼り付けない。

## 7. 即時停止とrollback

### 7.1 停止順序

1. `sharingConfig/runtime`の通常業務writeをOFFにする。
2. 必要に応じてjoinとroom作成もOFFにする。
3. 足りない場合は、全拒否のrulesをdeployする。
4. client gate OFF版をdeployし、SDKの読み込み、Auth、listener、senderの新規起動を止める。
5. 必要なら直前の互換clientへrollbackする。
6. outboxを削除せず`blocked`または隔離状態で保持する。
7. 影響、復旧、再開条件を秘密なしで記録する。

2026-12-15のrehearsal（test用project。実行計画5.7）で分かった、手順の上の注意:

- 1と2で止めている間、端末は「共有の受付を、運用側で止めています」と表示する。変更は、端末に残る。
- 3の全拒否の間、rehearsalのときのbuild（commit `2361f33`）は、「この共有ルームのメンバーでは
  なくなっています」と表示し、一覧から外す操作を案内した（hostにも出た）。その後、1と2のときと同じ
  「共有の受付を、運用側で止めています」になるよう、clientを直した（実行計画5.7の判断4。直した後の
  表示は、2026-12-15に、test用projectと3つの端末で確かめた。一覧から外す案内は、出なかった）。
  直す前のbuildを使っている参加者には、一覧から外さずに待つよう伝える。
- 受付やrulesを戻しても、止まった端末は、自動では再開しない（実行計画5.7の判断5。そのままにすると
  決めた）。参加者へ、同期の表示の「もう一度つなぐ」を押すか、再読み込みをするよう伝える。止めている
  間の変更は、送られるか、「要確認」として出る（捨てられない）。
- 4と5でbuildを置き換えるときは、配信先が`index.html`を、毎回確かめ直させるheader（`max-age=0`
  など）で返していることを、先に確かめる。`index.html`がcacheされる配信先で、短い間に2回置き換える
  と、更新の後にappが起動しないことがある（実行計画5.7の判断6）。その後、Service Workerが、
  browserのHTTP cacheを使わずにfileを取るよう直した（commit `a27c8a9`で取り込んだ。自動の試験で
  確かめた。2026-12-15に、`index.html`を`max-age=3600`で返すtest用projectの配信先で、10分後と、その
  9分後の2回の置き換えを行い、3つの端末が、2回とも更新の後に起動した。Vercelなど、ほかの配信先では
  確かめていない）。直す前のbuildが端末に残っている間は、この注意が要る。
- 4で、同じcommitのまま、共有の設定だけを変えたbuildへ置き換えると、端末は、更新を適用する前に、
  新しいbuildの画面になる（2026-12-15に、commit `19abf29`の共有ONのbuildと共有OFFのbuildで見た。
  実行計画5.7、`artifacts/sharing-m6-g1-manual-20261215/README.md`）。
  - 理由: Service Workerのcacheの名前は、commitと`variantId`で決まり、共有の設定を含まない。2つのbuildが、
    同じ名前のcacheを使うので、新しいService Workerが入った時点で、動いている古いService Workerのcacheが、
    新しいbuildのfileで上書きされる。
  - 共有OFFのbuildへ置き換えたとき: 新しいService Workerが入った後の再読み込みで、共有の入口が消える
    （すべてのtabを閉じるのを、待たない）。event、購入状態、数量は、残る。更新の案内（「すべてのタブと
    PWAウィンドウを閉じてください」）は、すべてのtabを閉じるまで出る。
  - 更新の後も、古いbuildだけにあるfile（共有のchunk）が、端末のcacheに残る。使われない。commitが違う
    buildへ更新すると、消える。
  - 見たのは、手元の配信での数回（ChromeでON→OFF、アプリ内ブラウザで両方向）である。起動は、
    止まらなかった。実際の配信先、Edge、Android、roomに参加した後では、見ていない。
  - commitが違うbuildどうしでは、cacheは別の名前になり、この動きは起きない（2026-12-15の短い確認の、
    `a9719a0`と`19abf29`）。予定した切替で、この動きを避けたいときは、番号だけを変えた別のcommitで
    buildを作る方法がある（そうするかどうかは、決めていない）。
  - 利用者の決定（2026-12-15）で、codeとbuildの仕組みは、変えていない。

### 7.2 禁止するrollback

- local eventや既存storeの削除
- 既存IndexedDBのversion変更、downgrade
- 未送信outboxの無条件削除
- 試験を通していないrulesのdeploy
- gate OFFだけでcross-room accessを修復済みと判断すること

rulesの不具合はgate OFFとclient停止を先に行い、修正したrulesを試験してからdeployする。

### 7.3 即時停止条件

- cross-room read／write
- 未認証または退出済みmemberのaccess
- local dataの消失または別eventへの誤merge
- 同じoperationの重複副作用
- 購入状態と限数購入数の不整合
- 招待秘密／Auth／管理用credentialの漏えい
- offline復帰でoutboxが消失または無限再送
- 対象browserで繰り返すcrash
- keyboardだけでは終了できない重大なaccessibility blocker
- 見知らぬaccountによる大量のroom作成（無料枠の急な消費）

## 8. 障害別の初動

### 8.1 Auth障害

- 新規create／joinを停止する。
- 既存sessionのwrite成功を推測しない。
- Auth errorのoperationは、同一operation IDを保ったまま、token更新後にやり直す。
- 更新不能ならoutboxをblockedにしてlocal継続を案内する。

### 8.2 Firestore障害

- timeoutを失敗確定とみなさず`outcome_unknown`にする。
- 同じoperationのやり直し（先に読む手順）で結果を確定する。
- error率とFirebaseの稼働状況を確認し、必要なら通常write gateを閉じる。
- 復旧後に別operation IDで同じ副作用を自動作成しない。

### 8.3 listener障害

- 書込の成否とlistenerの接続を分けて表示する。
- 再接続後に、確定済みの時刻以降を取り直して収束させる。
- listenerの復旧だけで未送信operationをconfirmedにしない。

### 8.4 invite漏えい

- hostが招待を再発行する（旧招待を削除する）。
- hostがmember一覧を確認し、見知らぬmemberをremoveする。
- 必要なら新規joinを一時停止する。
- 招待秘密そのものをincident記録へ貼らない。

### 8.5 rulesの逸脱

- 全通常writeとjoinを即時停止する。必要なら全拒否のrulesへ切り替える。
- 影響する文書とroom境界を特定する。
- client rollbackだけで直さず、rulesの修正とnegative testを行う。
- 影響範囲、通知、招待の失効、再開条件を判断する。

### 8.6 無料枠の超過

無料planの1日の上限は、read 50,000、write 20,000、delete 20,000である（ほかに保存量1 GiB、月の
送信量10 GiB。2026-12-10に公式文書で確認）。上限を超えると、その日の残りは対象の操作が失敗する。
課金は発生しない。上限は、太平洋時間の午前0時ごろ（日本時間の夕方）に戻る。イベント当日の日中に
上限へ達すると、その日の夕方まで戻らない。

emulatorを使って測った値（`npm run measure:sharing-emulator`。5人、300商品、日が2つ、地図2枚で、
1 roomを作ってから終了するまで）。itemの受信は、現行の実装の方式（protocol 5.3。`updatedAt`が端末の
持つ最大値より後のitemの監視と、件数と`rowVersion`の合計の照合。参加した端末は、参加で読んだitemの
時刻を持つ）で測った（2026-12-14。生の結果は`artifacts/sharing-read-reduction-measurement-20261214/`）:

| 内容                                  | read  | write | delete |
| ------------------------------------- | ----- | ----- | ------ |
| hostの初期登録（1 batchは100件）      | 3     | 312   | 0      |
| 4人の参加                             | 4     | 16    | 0      |
| 5人の最初の取得                       | 1,587 | 0     | 0      |
| 購入の記録の更新 330回                | 1,955 | 330   | 0      |
| hostの商品内容の変更10回と削除3回     | 78    | 13    | 0      |
| 最終確認時刻の更新（1人180回）        | 4,520 | 900   | 0      |
| routeの送信（1人40回）                | 180   | 200   | 0      |
| 地図の入れ替え2回                     | 43    | 4     | 0      |
| appの開き直し（1人あたり、さらに4回） | 240   | 0     | 0      |
| roomの画面を開く（1人3回）            | 90    | 0     | 0      |
| 終了と削除                            | 0     | 6     | 320    |
| 合計                                  | 8,700 | 1,781 | 320    |
| 無料枠に対する割合                    | 17.4% | 8.9%  | 1.6%   |

- readは、serverがclientへ送った文書の数を数えた（取得と、listenerが受け取った追加・変更）。集計の
  読取（件数と`rowVersion`の合計）は、1回を1 readと数えた。emulatorは、実際の請求の数を返さない。
- rulesが参照する文書のread（2,779）は、測った値ではない。要求の回数に、その要求でrulesが参照する
  文書の数を掛けて求めた。これを足すと、readは11,479（無料枠の23.0%）になる。
- 回数（購入330回、最終確認時刻は1人180回、routeは1人40回、appを開くのは1人5回、roomの画面を
  開くのは1人3回）は、想定である。
- 最も多いのは、最終確認時刻の更新である（readの約半分、writeの約半分）。1人の更新が、roomを
  開いている全員へ届く。間隔（`SHR-DEC-018`）を延ばすと、その分だけ減る。
- 「5人の最初の取得」の内訳は、memberが参加の後にroomの内容を読む分（4人で1,224。room文書、
  全item、memberの一覧）、hostが最初にappを開いたときにlistenerが全itemを受け取る分（300）、
  room文書の取得と集計の照合（5人で10）、memberの一覧・日ごとの設定・地図・routeの分である。
  memberの最初のlistenerは、参加で読んだ時刻より後のitemだけを監視するので、変更が無ければ、
  itemを1件も受け取らない。hostのreplicaは、serverの時刻を持たないので、最初の1回だけ全itemを
  受け取る（protocol 5.3）。
- 「appの開き直し」は、1回につき12である（room文書の取得1、集計の照合1、listenerが受け取る
  room文書・memberの一覧・日ごとの設定・地図・routeの10）。変更のないitemは、1件も届かない。
  照合が合わずに全件を読み直すことは、この測定では起きなかった。
- 「roomの画面を開く」は、1回につき6である（room文書1、memberの一覧5）。itemは読まない。
- 上の表は、他のmemberの実行列の印（2026-12-17実装。`SHR-MARK-002`）の分を含まない。表の
  「routeの送信」は、memberのrouteを、選んだ1人だけが監視する想定で測った。印のために、共有中は、
  自分以外の全員のrouteを常に監視するので、1回のrouteの送信が、ほかの全員へ1 readずつ届く
  （5人なら4 read）。writeは増えない。見積もりは、1人40回の送信で、routeのreadが5人の合計800
  （無料枠の1.6%）、100回で2,000、300回で6,000である。このほかに、appを開くたびに、ほかのmemberの
  routeの文書（最大4人 × 日の数）を読む
  （[別紙](./sharing-feature-member-marks-proposal-20261214.md) 12章）。これは見積もりで、測った値では
  ない。`measure-emulator.mjs`の想定も、まだ直していない（2026-12-19に、想定を直して測った。下の
  「`sharing-fs-v3`の作りで測った値」。routeの送信1人40回で、readは785だった）。routeのreadが1日1万回を
  超える見込みなら、同じ別紙の4.1の案Bへ切り替える。
- 以前の測定との違い:
  - M2の方式（全件の取得と、`updatedAt`が最大値以上のitemの監視）で測った値は、readの合計が9,056
    （「5人の最初の取得」2,053、「appの開き直し」220）、rulesの参照を足して11,792だった
    （`artifacts/sharing-m2-server-contract-20261210/`）。
  - 参加で保存するreplicaがserverの時刻を持たなかった時点（M4まで）の実装を測った値は、readの合計が
    9,810（「5人の最初の取得」2,787）、rulesの参照を足して12,574だった
    （`artifacts/sharing-pre-m4b-measurement-20261214/`）。memberの最初のlistenerも、全itemを受け取って
    いた（4人で1,200）。
  - どちらの測定にも、roomの画面を開く分は入っていない。当時の実装は、roomの画面を開くたびに、
    全itemも読んでいた（1回につき最大306。1人3回なら、5人で約4,590。測った値ではない）。
- 次は、この測定に含めていない。参加の前後の小さな読取（server側の受付設定、accountのroomの一覧、
  色を決めるためのmemberの一覧）、hostのroomの画面が読む招待、別の端末でroomを取り直すときの読取で
  ある。
- 測定の結果は、`ESP_SHARING_MEASURE_OUT`のdirectory（指定がなければ
  `artifacts/sharing-emulator-measurement`）へ出る。
- emulatorの値である。実際のFirestoreでは、数え方が違うことがある（30分以内につなぎ直した
  listenerは、変わった文書だけを数える、など）。
- 実際のFirestoreでの値（M6。2026-12-15、test用project。記録は
  `artifacts/sharing-m6-real-check-20261215/README.md`）: 3人、300商品、地図4枚で、作成から終了まで
  12分の利用（購入の記録26回、価格の変更4回、数量の変更2回、routeの送信、再読み込み、退出、終了）を
  行い、consoleの使用量は、read 1,540（無料枠の3.1%）、write 379（1.9%）だった。deleteは、
  確認の後の片付け（CLIでの削除）も含めて、364（1.8%）だった。上の表の、操作1回あたりの値を当てはめた計算（read約1,130、write約367）との差は、
  rulesが参照する文書のread（書込1回につき約1）と、最終確認時刻の更新を足すと、ほぼ合う。5人での
  利用と、1日を通した利用は、実際のFirestoreでは測っていない。
- 同じ日の2回目の値（対象browserと実際の端末での確認と、停止手順のrehearsal。11:44〜14:23、3人、
  300商品、地図4枚、roomは1つ。記録は`artifacts/sharing-m6-device-check-20261215/README.md`）:
  consoleの1日の合計（read 4,962、write 1,207、delete 728）から、1回目の値を引くと、read 3,422
  （無料枠の6.8%）、write 828（4.1%）、delete 364（1.8%）になる。この間に、参加を5回、取り込みを
  数回、memberを外す操作を3回、受付の停止と全拒否のrulesによる中断と再開、appの更新を3回、
  行っている。roomの終了と、片付けのCLIでの削除も含む。利用者がconsoleの「データ」の画面を開いた
  分のreadも、含まれる。操作ごとの内訳は、測っていない。1日の合計は、無料枠のread 9.9%、write
  6.0%、delete 3.6%だった。
- この想定では、1日に同じ規模のroomが4つまでなら、readが無料枠に収まる（rulesの参照を足した値で、
  4 roomは約45,900）。5つでは、約57,400になり、上限の50,000を超える。`sharing-fs-v3`の作りで測った値
  （下）では、3つまでである。

M0の見積もり（実測ではない）は、read約11,000、write約2,100、delete約310だった。listenerのつなぎ直しは、
新しい取得として数えられる。rulesが参照する文書もreadに数えられる。

地図とrouteを加えた分の見積もり（実測ではない。地図2枚、各1 partの場合）:

- 保存量: 1 roomあたり約0.5 MB（圧縮後の地図2枚）。無料枠の1 GiBに対して小さい。
- 通信量: 地図の受信が、memberごとに約0.5 MB。hostがblockを変えるたびに、同じ量を全memberが
  受け取り直す。月の送信量の上限は10 GiBである。
- read: 参加時と地図の入れ替えのたびに、memberごとに数回。write: 地図1枚の送信で2回。
- route: 実行列の変更をまとめて送るため、1人あたり1日に数十〜数百write。見ている側は、選んだ
  memberの変更のたびに1 read。

実際の値はM6で測る。blockの編集を短い間隔で繰り返すと、地図の送り直しで通信量が増える。送信を
まとめる間隔で抑える。

切断に気づくための90秒ごとの確認（9章。2026-12-14の決定）の分の見積もり（実測ではない）:

- read: 画面を開いていて、つながっている間、1台あたり1時間に40回。5人が8時間、画面を開いたままに
  した場合で、1,600 read（1日の無料枠50,000の約3%）。画面を閉じている間と、接続待ちの間は、増えない。
- write、保存量: 増えない。

memberによるitemの追加と、実行列のitemの受け渡し（`sharing-fs-v3`。2026-12-17決定）の分の、実装の前の
見積もり（実測ではない。5人、1日の想定。
[実装計画](./sharing-feature-member-add-and-handoff-plan-20261217.md) 10章。実装の後に測った値は、
下の「`sharing-fs-v3`の作りで測った値」）:

| 対象                      | 想定                  | write | read                                           |
| ------------------------- | --------------------- | ----- | ---------------------------------------------- |
| memberの追加              | 4人が50件ずつ（上限） | 400   | 約1,600（itemとmember文書が、ほかの4人へ届く） |
| 受け渡し                  | 50件                  | 約150 | 約750（作成、受諾、`done`が、5人へ届く）       |
| 受け渡しに伴うrouteの送信 | 150回                 | 150   | 600（今ある、全員のrouteの監視）               |
| 申し出の監視の開始        | 5人が5回ずつ開く      | 0     | 開いた時に残っている申し出の数×25              |

- rulesが参照する文書のread（room、受付設定、member文書）は、含めていない。
- routeの送信は、受け取った後に位置を直す分を足した（1件の受け渡しで、渡す側1回、受け取る側2回）。
- hostのitemと合わせてroomの上限（この表の時点は300件。2026-12-20から600件）を超える分は、端末が断るので、追加の上限は、これより小さくなることがある。
- どれも、無料枠に対して小さい見込みである。実装のとき（実行計画11章の段10）に、
  `npm run measure:sharing-emulator`の想定へ足して測る。それまでは、上の表（合計8,700 read）に、
  この分は入っていない。

`sharing-fs-v3`の作りで測った値（2026-12-19。実行計画11章の段10。emulator。
`npm run measure:sharing-emulator`の想定を直して測った。生の結果は
`artifacts/sharing-v3-measurement-20261219/`。5人、300商品、日が2つ、地図2枚で、1 roomを作ってから
終了するまで）:

| 内容                                      | read   | write | delete |
| ----------------------------------------- | ------ | ----- | ------ |
| hostの初期登録（260件。1 batchは100件）   | 3      | 272   | 0      |
| 4人の参加                                 | 4      | 16    | 0      |
| 5人の最初の取得                           | 1,387  | 0     | 0      |
| memberによるitemの追加（4人が10件ずつ）   | 480    | 80    | 0      |
| 購入の記録の更新 330回                    | 1,955  | 330   | 0      |
| hostの商品内容の変更10回と削除3回         | 78     | 13    | 0      |
| 最終確認時刻の更新（1人180回）            | 4,520  | 900   | 0      |
| routeの送信（1人40回）                    | 785    | 200   | 0      |
| 受け渡し50件（申し出、受諾、`done`）      | 845    | 150   | 0      |
| 受け渡しに伴うrouteの送信150回            | 650    | 150   | 0      |
| 地図の入れ替え2回                         | 43     | 4     | 0      |
| appの開き直し（1人あたり、さらに4回）     | 800    | 0     | 0      |
| roomの画面を開く（1人3回）                | 90     | 0     | 0      |
| 1人の退出（申し出20件を、同じ書込で消す） | 51     | 2     | 23     |
| 終了と削除（残りの申し出30件を含む）      | 336    | 5     | 347    |
| 合計                                      | 12,027 | 2,122 | 370    |
| 無料枠に対する割合                        | 24.1%  | 10.6% | 1.9%   |

- 数え方は、上の2026-12-14の表と同じである（serverがclientへ送った文書の数。集計の読取は、1回を
  1 read）。rulesが参照する文書のread（3,950）は、測った値ではなく、要求の回数から計算した値である。
  これを足すと、readは15,977（無料枠の32.0%）になる。
- 想定（測った値ではない）: hostが260件を登録し、4人のmemberが10件ずつ追加する（roomの合計は300件で、
  appが1つのroomに入れる上限と同じ）。受け渡しは50件で、1件につき、渡す人がrouteを1回、受け取る人が
  2回送る（実行列へ入れた時と、位置を決めた時）。1人のmemberが、1日の終わり（最後にappを閉じた後、
  終了の前）に退出する。ほかの回数は、2026-12-14の表と同じである。
- 2026-12-14の表（合計8,700）との差（+3,327）の内訳:
  - memberによるitemの追加: +480。1件につき、書込2（itemと、自分のmember文書）、read 12（取引の中の
    読取2と、itemとmember文書が5人へ届く分10）。
  - 受け渡し: +845。1件につき、書込3、read約17（取引の中の読取3と、5人のlistenerへ届く分）。
  - 受け渡しに伴うrouteの送信: +650。
  - routeの送信: 180から785へ（+605）。共有中は、自分以外の全員のrouteを常に監視する（2026-12-17の
    実装。`SHR-MARK-002`）ので、1回の送信が、ほかの4人へ届く。以前の測定は、選んだ1人だけが監視する
    想定だった。
  - appの開き直し: 240から800へ（+560）。1回につき、15（room文書の取得1、集計の照合1、listenerが
    受け取るroom文書1・memberの一覧5・日ごとの設定1・地図2・ほかの4人のroute 4）と、その時にserverに
    残っている申し出の数である。
  - 1人の退出: +51（自分のrouteの一覧1と、roomの申し出の一覧50）。
  - 終了の前の一覧の読取: +336（item 300、地図2、routeが4、申し出30）。申し出を除く分は、以前の実装にも
    あったが、以前の測定は、数えていなかった。
  - 5人の最初の取得: 1,587から1,387へ（−200）。memberが参加の後に読むitemが、260件になった分である。
- 終わった申し出（`done`、`declined`、`cancelled`）の文書は、同じ人が同じitemをもう一度渡すか、当事者が
  退出するか、roomが終了するまで、serverに残る。appを開くたびに、全員が、残っている申し出を全部
  受け取る（50件残っていれば、5人が1回ずつ開くと、250 read）。受け渡しの件数が多いroomでは、
  「appの開き直し」のreadが、その分だけ増える。終わった申し出を、途中で消す処理は、無い（足さないと
  決めた。`SHR-DEC-136`。2026-12-20）。
- 「1人の退出」は、最後のappを閉じた後に行う想定なので、ほかの人の端末へ届く分（room文書の変更が、
  開いている端末1台につき1 read）を含まない。
- この想定では、1日に同じ規模のroomが3つまでなら、readが無料枠に収まる（rulesの参照を足した値で、
  3 roomは約47,900）。4つでは、約63,900になり、上限の50,000を超える（rulesの参照を足さない値では、
  4 roomで約48,100）。最も多いのは、今までと同じく、最終確認時刻の更新である（readの約4割）。
  最終確認時刻を書く間隔（`SHR-DEC-018`。2分）を延ばすかどうかは、実際のprojectで使った数を見てから
  決める（`SHR-DEC-137`。2026-12-20。間隔を5分にすると、この想定では、1 roomあたりのreadが約2,700
  減る見込みである。測った値ではない）。
- 実装の前の見積もり（上の表）との違い: 追加は、1件あたりのreadを8と見積もったが、測った値は12だった
  （取引の中の読取と、書いた本人のlistenerへ届く分を、見積もりは数えていなかった）。受け渡しは、
  見積もり約750に対して845、routeの送信は、600に対して650だった。
- emulatorの値である。実際のFirestoreでは、測っていない（実行計画11章の段11）。

上限を600件へ変えた後の値（2026-12-20。`SHR-DEC-158`。実行計画11.37。emulator。同じscriptの想定を、
600件へ直して測った。生の結果は`artifacts/sharing-item-limit-600-measurement-20261220/`。5人、600商品、
日が2つ、地図2枚で、1 roomを作ってから終了するまで。右端は、上の300件の表のread）:

| 内容                                      | read   | write | delete | 300件のときのread |
| ----------------------------------------- | ------ | ----- | ------ | ----------------- |
| hostの初期登録（560件。1 batchは100件）   | 3      | 572   | 0      | 3                 |
| 4人の参加                                 | 4      | 16    | 0      | 4                 |
| 5人の最初の取得                           | 2,887  | 0     | 0      | 1,387             |
| memberによるitemの追加（4人が10件ずつ）   | 480    | 80    | 0      | 480               |
| 購入の記録の更新 660回                    | 3,935  | 660   | 0      | 1,955             |
| hostの商品内容の変更10回と削除3回         | 78     | 13    | 0      | 78                |
| 最終確認時刻の更新（1人180回）            | 4,518  | 900   | 0      | 4,520             |
| routeの送信（1人40回）                    | 787    | 200   | 0      | 785               |
| 受け渡し50件（申し出、受諾、`done`）      | 845    | 150   | 0      | 845               |
| 受け渡しに伴うrouteの送信150回            | 650    | 150   | 0      | 650               |
| 地図の入れ替え2回                         | 43     | 4     | 0      | 43                |
| appの開き直し（1人あたり、さらに4回）     | 800    | 0     | 0      | 800               |
| roomの画面を開く（1人3回）                | 90     | 0     | 0      | 90                |
| 1人の退出（申し出20件を、同じ書込で消す） | 51     | 2     | 23     | 51                |
| 終了と削除（残りの申し出30件を含む）      | 636    | 5     | 647    | 336               |
| 合計                                      | 15,807 | 2,752 | 670    | 12,027            |
| 無料枠に対する割合                        | 31.6%  | 13.8% | 3.4%   | 24.1%             |

- 数え方は、上の表と同じである。rulesが参照する文書のread（4,949）は、測った値ではなく、要求の回数から
  計算した値である。これを足すと、readは20,756（無料枠の41.5%）になる。
- 想定（測った値ではない）: hostが560件を登録し、4人のmemberが10件ずつ追加する（roomの合計は600件で、
  appが1つのroomに入れる上限と同じ）。購入の記録の更新は、660回（全部のitemを1回、60件をもう1回）。
  人数と時間で決まる回数（最終確認時刻の更新、routeの送信、appの開き直し、受け渡しの50件、追加の
  40件）は、300件の表と同じにした。件数が増えると、受け渡しや追加も増える使い方はありうるが、
  この想定には入れていない。
- 300件の表との差（read +3,780）の内訳: 5人の最初の取得 +1,500（1人が読むitemが300件増える）、購入の
  記録の更新 +1,980（回数が2倍）、終了の前の一覧の読取 +300。writeは +630（登録 +300、購入の記録
  +330）、deleteは +300。
- この想定では、1日に同じ規模のroomが2つまでなら、readが無料枠に収まる（rulesの参照を足した値で、
  2 roomは約41,500）。3つでは、約62,300になり、上限の50,000を超える（rulesの参照を足さない値では、
  3 roomで約47,400、4 roomで約63,200）。300件のときは、3つまでだった。
- 1つのbatchでの600件のitemの作成と、1つのtransactionでの600件の購入の記録の更新は、emulatorで通った
  （appは、どちらも100件ずつ送る）。600商品の初期登録は、612 write（1 batchが50件、100件、300件の
  どれでも、emulatorでは2秒未満。emulatorの時間は、実際の回線の時間を表さない）。
- 集計の照合（protocol 5.3）は、対象の1,000件までを1 readと数える見込みである。roomのitemの文書は、
  削除の跡を含めても、ふつうは1,000件に届かない（600件の上限と、memberの追加の同時の超過、削除の跡）。
- emulatorの値である。600件のroomは、実際のFirestoreでは、作っていない。実際のFirestoreで確かめたのは、
  300件までである（3人・300商品。2026-12-15）。

- room作成を先に停止する。
- 増加源（特定のaccount、listenerの取り直し、最終確認時刻の更新）を確認する。
- clientは失敗を区別して表示し、local運用を案内する。outboxは保持する。M5の実装では、上限へ達した
  端末は、送信も、受信のつなぎ直しも、10分ごとに1回だけ試す（その間、同期の状態のアイコンから開く
  パネルに「上限のため待機中」と出る。実行計画9.3のNo. 3）。上限が戻るまで、1台あたり、1時間に6回ほどの試行が続く。
- 上限に近い日が続く場合は、最終確認時刻の間隔、accountごとのroom数、商品上限を見直す。
- 有料planへの切替は、利用者の判断とする（本書の前提を改める）。

### 8.7 悪用（見知らぬaccountによる作成）

serverでの回数制限はない。

- room作成のgateを閉じる。
- 対象accountをAuthenticationで無効化する。
- 対象accountのroomを削除する。
- 続く場合は、作成を許可するaccountを限定するrulesへの変更を検討する（決定を改める）。

## 9. offlineとfallback

- `navigator.onLine`は参考表示にだけ使い、実際のrequest結果で接続状態を判断する。
- 自動retryはbackoffとjitterを使い、永久errorを繰り返さない。
- create／招待の再発行はoffline queueへ入れない。応答喪失後は、loginし直してroomを見つけ、再開または
  終了する。
- 共有の送受信は1 tabに限定し、他のtabでは共有中のeventだけを編集不可にする。
- `blocked`と`outcome_unknown`を利用者が確認できるようにする。
- MVPのfallbackは端末単位とし、他memberやserver roomを一括変更しない。
- fallback開始前に未送信件数と結果不明operationを表示する。
- onlineの一般memberは退出、hostはroom終了を試みる。hostはopen roomから直接退出しない。
- offlineならserver資格を変更できないことと、送られない件数を表示し、確認のうえ、senderを停止して、
  そのroomのoutboxを消す（2026-12-14の決定で改めた。前は「blockedとして隔離して」だった）。
- onlineで、roomが開いている場合の退出、hostの終了、端末単位のfallbackは、未送信の変更を送ってから
  行う（2026-12-14の決定。下の「M5の実装」）。
- fallback後はsenderを停止し、local変更を旧roomへ戻さない。
- 必要に応じて既存XLSX exportでlocal copyを退避する。
- serverが復旧しても自動的に旧room共有へ戻さない。再共有は別の明示操作とする。

M5の実装（2026-12-14。上と違う点を含む。詳しくは設計10.2と11章、protocol 4.3と4.4）:

- browserの`offline`、`online`、画面へ戻った合図は、serverへ確かめる通信を1回行うきっかけにだけ
  使う。接続の状態は、その結果で決める。
- 画面を開いていて、roomがつながっている間は、90秒ごとに、room文書を1回読んで確かめる（2026-12-14、
  利用者の決定。実行計画5.6）。操作が無くても、切断に、最長105秒ほどで気づく。画面を開いていない
  間、接続待ちの間、止まったroomでは、読まない。readの量は8.6に書いた。
- 自動retryの間隔は、2秒から倍にして60秒までで、毎回±20%ずらす。無料枠の超過の後は、送信も受信も
  10分待つ（8.6）。
- `outcome_unknown`は、同期の状態のアイコンから開くパネルに「結果不明 N件」と出る。`blocked`は、
  同じパネルの、止まった理由の文に、送っていない件数として出る（帯は、2026-12-16に、アイコンと
  パネルへ置き換えた。設計13章）。
- 端末単位のfallbackは、roomの画面の「この端末の結び付けを外す」である。確認の文に、送っていない
  変更と、結果が分からない変更の件数が出る。退出または終了が通信の失敗でできなかったときに、この
  操作と、「Excel形式で出力」（event一覧の、eventのmenu）を案内する。
- 退出、hostの終了、この操作は、未送信の変更があって、roomがつながっていれば、先にそれを送る
  （最長20秒待つ）。送り切れなければ、行わずにそのことを示し、利用者が「送らずに退出する」「送らずに
  終了する」「送らずに結び付けを外す」を選んだときだけ行う。つながっていない場合と、roomが終わって
  いる場合は、送れないので、件数を示して確認する。つながっていない場合のこの操作では、外さずに
  待てば、通信が戻ったときに自動で送られることも示す。待つ対象は、商品の変更だけである（地図・
  hall・回る順番は待たない）。
- roomがつながっていて、「要確認」に変更が残っている間は、退出・終了・この操作の確認の前に、先に
  「要確認」を確かめるよう示す。「確かめずに進む」を押すと、確認へ進む。
- この操作と退出は、そのroomのoutboxを消す（`blocked`として隔離して残さない）。変更そのものは、
  端末のeventに残る。
- 終了、期限切れ、remove、で止まったroomは、つなぎ直しも送信もしない。利用者が「もう一度つなぐ」を
  押しても、前の操作は送らず、端末とserverの違いを「要確認」に示す。
- hostがmemberを外した（remove）後、そのmemberが招待のURLを持っていれば、入り直せる。入れない
  ようにするには、hostが「招待を作り直す」または「招待を止める」を行う（8.4）。
  - 同じ端末で入り直すと、その端末の同期は、「もう一度つなぐ」を押さなくても始め直す（2026-12-26。
    設計11章）。外されていた間の端末の変更は、そのままは送らず、「要確認」に示す。
- 終わったroom（終了、期限切れ、roomが無い、remove）のeventを、その端末で変えた内容は、通信が
  無いままappを開き直しても、端末に残る（2026-12-26。設計11章）。そのeventへ、別のroomを結び付ける
  か、そのeventでroomを作ると、終わったroomの結び付けは、その端末から外れる（設計5.1）。

同じ端末で、共有中のeventを2つの画面（tab、または、installした画面とtab）で開いている場合の注意
（2026-12-15。commit `19abf29`のbuildとemulatorで見た動き。利用者の決定で、直さずに記録する。設計11章、
実行計画5.7）:

- 送受信を担当する画面は、1つである。担当でない画面は、共有中のeventを編集できず、担当の画面の変更も
  表示しない。
- 担当の画面を閉じると、残った画面が担当を引き継ぐ。その画面の表示が古いままだと、担当だった画面で
  行った変更が、「前回この端末で行い、まだ送っていない変更」として「要確認」に出る。
- このときは、「要確認」で何も選ばずに、その画面を再読み込みする。再読み込みすると、表示が新しく
  なり、「要確認」は消える。選ばない限り、serverへは、何も送られない。
- 「この端末の変更をもう一度送る」を選ぶと、古い表示の値が送られ、担当だった画面で行った変更
  （購入の記録など）が、取り消される（codeを読んだ限り。動かしては、確かめていない）。
- 再読み込みを求める案内は、共有の画面（「共有を開く」）の中にだけ出る。eventの画面には、出ない。
- 避け方: 共有中のeventは、1つの画面だけで開く（このアプリの、通常の利用の前提である）。
- 見たのは、1つのbrowserの中の2つのtabである。installした画面とtabの組み合わせでは、この動きは、
  見ていない（送受信の担当が、端末の中で1つであることは、2026-12-15の端末での確認で見た）。

## 10. 監視

無料planで見られるものを使う。

- Firebase consoleの使用量（Firestoreのread／write／delete、保存量、Authenticationのuser数）
- Firebase consoleのrulesの評価（許可、拒否、errorの件数。無料planで見られるかは公式文書からは
  確かめられなかった。test用projectで確認する）
- open／closed／期限切れのroom件数（運用者用のscriptまたはconsole）
- clientの診断表示: outbox件数、最古entry時刻、`outcome_unknown`件数、競合の件数、
  app／protocol versionの不一致

個人や商品内容を記録のlabelへ使わない。room IDを扱う場合もaccessを制限する。

確認の頻度と、上限に対する警戒の目安は、M6の実測後に決める。予算alertは無料planでは使えない
（課金の有効化が要る）。上限を超えたときは、Firebaseからmailが届く。上限に近づいた時点での自動の
通知はないため、利用のある日は運用者がconsoleの使用量を見る。consoleの使用量は概算である。

## 11. retentionと削除

文書の種類ごとの保存目的と削除の契機は、[protocol](./sharing-feature-protocol.md) 9章を正本とする。

後始末の手順:

- hostがroomを終了すると、hostのclientがitem、地図（目録とpart）、日ごとの設定、hostだけの文書
  （`hostState/current`。`sharing-fs-v2`から）、全memberのroute、member、join proof、招待を削除する。roomの文書そのものは、`closed`の状態で、server上に残る（rulesは、
  roomの文書の削除を、clientに許していない）。
- 途中で止まった削除と、hostが終了しないまま期限切れになったroomは、server上に残る。
- 運用者は月1回、期限切れのroomと、`closed`のroomの文書と、それに属するitem、地図、日ごとの設定、route、
  member、join proof、招待を、Firebase consoleから
  手で削除する（`SHR-DEC-008`。2026-12-10決定）。consoleでの具体的な手順は、下の「consoleでの削除の
  手順」のとおりである（2026-12-16に、test用projectで、1回行って確かめた）。
- 期限による自動削除の機能は、無料planでは使えない（課金の有効化が要る）。
- 件数が増えて手作業で追いつかなくなった場合は、運用者のPCで管理者の権限を使う削除scriptへ切り替える
  （credentialはrepositoryへ置かない）。切り替えるときは本書を改める。
- `sharing-fs-v3`（2026-12-17決定。clientは、2026-12-19の段10まで実装した。deployは、していない）では、
  roomの下に、申し出の文書（`handoffs`。protocol 3.13）が増える。hostの終了の後始末と、退出・removeの
  書込が、申し出を消す（protocol 5.7。emulatorで確かめた）。hostが終了しないまま期限切れになったroomと、
  終了の途中で止まったroomには、申し出が残ることがある。下の「consoleでの削除の手順」では、roomの
  文書と一緒に消える階層に、申し出が加わる（手順の3に書き足した）。consoleでの確認は、まだ行って
  いない（実行計画11章の段11で行う）。

consoleでの削除の手順（Firebase consoleのFirestoreの画面。2026-12-16に、test用projectで、期限切れの
roomを1つと、`closed`のroomを1つ消して確かめた。記録は、
`artifacts/sharing-m6-g2-g6-test-project-20261215/README.md`）:

1. `sharingRooms`を開き、消すroomの文書を選ぶ。`status`が`closed`であるか、`expiresAt`が過去の日時で
   あることを確かめる。`open`で期限内のroomは、消さない。
2. その文書の`status`と、`hostUid`（roomを作ったaccount）と、文書のID（roomのID）を控える。
3. 文書のメニューの「ドキュメントを削除」で消す。確認の画面に、下の階層のdataも消える、と出る。下の
   階層（item、地図、日ごとの設定、route、member、join proof）も、一緒に消える。`sharing-fs-v2`の
   roomでは、hostだけの文書（`hostState`。表のURLを含む）も、同じ階層にあり、一緒に消える。消した
   後に、`sharingRooms/{roomのID}/hostState`が残っていないことを確かめる（`sharing-fs-v2`のroomでの
   consoleの削除は、まだ行っていない）。`sharing-fs-v3`のroomでは、申し出（`handoffs`）も、同じ階層に
   あり、一緒に消える見込みである。消した後に、`sharingRooms/{roomのID}/handoffs`が残っていないことを
   確かめる（`sharing-fs-v3`のroomでのconsoleの削除は、まだ行っていない）。`sharing-fs-v4`のroomでは、
   中断の印（`pauses`。protocol 3.14）も、同じ階層にあり、一緒に消える見込みである。消した後に、
   `sharingRooms/{roomのID}/pauses`が残っていないことを確かめる（`sharing-fs-v4`のroomは、実際のprojectに、
   まだ1つも作っていない。2026-12-24）。
4. `sharingInvites`に、`roomId`がそのroomのIDである文書が残っていれば、消す。
5. 2で控えた`status`が`closed`でなかった場合（hostが終了しないまま、期限切れになったroom）は、
   `sharingUsers`の、2で控えた`hostUid`の文書を開き、`hostedRoomIds`と`joinedRoomIds`の両方から、
   そのroomのIDを除く。hostが終了したroom（`closed`）では、終了のときに、appが除いているので、
   要らない。
6. 参加しただけのaccountの文書は、直さなくてよい。その人は、appの「一覧から外す」で、自分で外せる。

- 5を行わないと、roomを作ったaccountは、appの「一覧から外す」で、そのroomを外せない（「この操作は
  許可されていません。」と出る。appは、roomの文書が無いとき、`joinedRoomIds`からだけ除こうとし、
  rulesは、`joinedRoomIds`が`hostedRoomIds`をすべて含むことを求める）。その人の画面には、「この共有
  ルームのメンバーではなくなっています（退出したか、作成した人が外しました）。」と出るが、この場合の
  事実とは合わない。同時に作成できるroomは2つまでで、`hostedRoomIds`の件数で数えるので、5を行わないと、
  その分の枠が戻らないとみられる（動かしては、確かめていない）。直さずに、この手順で対処する
  （2026-12-16、利用者の決定。実行計画5.7）。
- 今回の手間は、roomの文書2つで、数クリックだった。確かめていないこと: roomが多いときの手間。削除の
  件数が、1日のdeleteの無料枠に与える影響。途中で止めた場合と、やり直した場合。5で、`hostUid`から
  文書を引く手順（今回は、`hostedRoomIds`が空でない文書を探して、直した）。

削除の要件:

- `open`で期限内のroomを削除しない。
- 冪等で、部分失敗後に再実行できる。
- 削除の実行と失敗を記録する。
- 1日のdeleteの上限（無料枠）を超えない件数に分ける。
- 利用者に保存期間とlocal退避方法を表示する。

accountの削除:

- 利用者から求めがあった場合、運用者がAuthenticationのuserと、そのaccountの`sharingUsers`、
  member文書を削除する。手順をM6で確認する。

## 12. 定期rehearsal

公開前と重要変更後に次を行う。

- server gate停止と再開
- 全拒否のrulesへの切替と復帰
- client gate OFF deploy
- 直前clientへのrollback
- rulesの修正のdeployと、直前のrulesへの戻し
- 招待の再発行とmemberのremove
- listener断と取り直しによる収束
- outbox timeout／結果不明
- room終了とfallback
- 期限切れroomの削除
- rules negative test
- CSPとService Worker cache確認

実施結果は対象commit、環境、日時、reviewerを持つrelease証跡へ保存し、本書へ長い時系列を追記しない。

## 13. productionの準備と、最初の有効化（案。2026-12-16）

状態: 案である。本章の手順は、1つも実行していない。利用者が進めると決めた手順だけを、1件ずつ承認を
得て行い、行ったことと行っていないことを、[実行計画](./sharing-feature-plan.md) 5.8へ書く。承認は、
その1回の操作だけのものとして扱う。project ID、account、接続設定の値、配信先のaddressは、本書と
repositoryへ書かない。

### 13.1 前提と、決まっていないこと

- 公開するcodeは、mainへmergeした後の、mainの先頭のcommitである。release候補の`19abf29`とは、別の
  commitになる（PRのmergeは、新しいcommitを作る）。`19abf29`の後に足したcommitは、文書、証跡、
  `AGENTS.md`だけである（2026-12-16に、`git diff 19abf29 HEAD`で、製品のcode、rules、index、試験、
  設定、workflowに差が無いことを見た）。gateの判定（検証計画4章）は、`19abf29`に対するものである。
  mainのcommitへ、その判定をどう引き継ぐかは、決まっていない（13.8の1）。
- productionへbuildが届く経路は、決まっていない。文書が食い違っている。
  - 検証計画12.1（2026-12-12）は、branchをpushしただけではVercelへdeployされず、deployは、mainを
    対象にした手動のworkflowだけが行う、と書いている。
  - `docs/各フェーズのFormal Exit達成.md`の16-2は、「mainへpushするとVercelが自動配布する」のが従来の
    運用で、それを無効にするのは、正式なrelease workflowを立ち上げる手順の中の作業だ、と書いている。
  - 正式なrelease workflow（`.github/workflows/release.yml`の`Foundation release`）は、使える状態では
    ない。`config/provider-policy.json`は`bindingStatus`が`unconfigured`で、
    `docs/web-app-foundation-implementation-status.md`は、productionへの配布を実行していない
    （formal phase exitは`0/16`）と書いている。このworkflowのbuildのstepは、2.1の6つの値を1つも
    受け取らない（`.github/`の中に、`VITE_`の名前は無い）。今のままでは、この経路のbuildは、共有が
    無効になる。
  - どちらが今の設定かは、利用者がVercelの画面で見るまで、分からない（13.2の0-1）。
  - 2026-12-16の回答（利用者）: Git連携の自動deployは、無効である。その帰結は、本節の末尾に書いた。
- Vercelが`npm run build`でbuildする経路であれば、`vite.config.ts`が、buildの環境から2.1の6つの値を
  直接読む。VercelのProductionの環境変数へ6つを置くと、共有が有効なbuildになる、とみられる（codeを
  読んだだけである。Vercelでは、確かめていない）。
- Git連携の自動deployが有効なら、mainへのmergeそのものが、productionへの配信になる（6つの値を置く
  前なら、共有が無効のbuild）。共有が無効のbuildでも、次の変更は、今の利用者へ届く。
  - CSPの`connect-src`への、Firebaseの3つの通信先の追加（`vercel.json`。2.1）。
  - Service Workerが、browserのHTTP cacheを使わずにfileを取る変更（7.1の4つ目の注意）。
  - 最初の起動で、識別情報の通信をやり直す変更（実行計画5.7）。
  - 既存のIndexedDBの定義は、変えていない（共有は、専用のdatabaseを使う）。
- mainは、2026-12-16の時点で、branchを切った位置（`d239eb5`）から動いていない（`git fetch`で見た）。
- Vercelの配信先では、次を確かめていない（確かめたのは、test用projectのFirebase Hostingである）:
  Google loginからの戻り、実際に付くCSP、`index.html`の`Cache-Control`、Service Workerの更新、
  CSPの違反の報告先（`/api/csp-report`）。

自動deployが無効であることの帰結（2026-12-16。利用者の回答の後に、GitHubの記録を読んで分かったこと。
読んだだけで、何も変えていない）:

- mainへのmerge（13.2の2-3）は、productionへの配信にならない。branchのpush（2-1）でも、Vercelへは
  届かない、とみられる（previewの自動deployの設定は、聞いていない）。
- GitHubのdeploymentの記録では、Vercelがproductionへ配信した最後の記録は、2026-08-04の、commit
  `806794d`である。`docs/web-app-foundation-implementation-plan.md`も、このcommitを、現状の説明の基準に
  している。mainは、そこから598 commit進んでいる。共有のbranchは、さらに120 commit余り先である。
- 正式なrelease workflow（`Foundation release`）は、1回も実行されていない（GitHubの実行の一覧が、空
  だった）。
- Vercelの画面やCLIからの手動の配信は、GitHubの記録に残らない。今のproductionが、どのcommitのbuildを
  配信しているかは、利用者がVercelの画面で見るまで、分からない。
- 上のとおりなら、いま、mainのbuildをproductionへ届ける、動いている経路が無い。共有を公開するには、
  先に、配信の経路を決める必要がある（13.5、13.8の11）。
- productionへの最初の配信は、共有だけでなく、前に配信したbuildより後の、mainのすべての変更を運ぶ。
  M6の確認（検証計画4章）は、共有の機能と、共有が無効のbuildでの回帰を、新しい保存領域（`localhost`と、
  test用の配信先）で見たものである。前に配信したbuildを使っている端末が、実際のdataを持ったまま、
  mainのbuildへ更新される場合は、この作業では、確かめていない（基盤の計画
  `docs/web-app-foundation-implementation-plan.md`の対象である）。

利用者がVercelの画面で見た結果（2026-12-16。上の「帰結」の後の回答。上の推定のうち、違っていたものを
改める）:

- Vercelでは、手動の配信が使われている。最新の配信は、2026-12-09の、commit `5f6cb9a`である（GitHubの
  記録が2026-08-04で止まっているのは、手動の配信が、GitHubの記録に残らないためである）。Vercelの
  画面から、commitを選んで配信できる。
- 上の「動いている経路が無い」は、違っていた。Vercelからの手動の配信が、今の経路である。
- 上の「最初の配信は、mainのすべての変更を運ぶ」も、当てはまらない。`5f6cb9a`は、mainの先頭
  （`d239eb5`）の2 commit前で、その間の差は、`README.md`だけである（`git diff 5f6cb9a main`で見た）。
  今のproductionは、mainの製品のcodeと同じである。次の配信が運ぶのは、共有のbranchの変更（製品の
  code、設定、試験など、文書と証跡を除いて225 file）である。
- `5f6cb9a`と、共有のbranchの`package.json`は、Nodeの版（24.19.0）と、buildのcommand
  （`npm run build`から`build:release-a`）が、同じである。Vercelは、`5f6cb9a`をbuildできているので、
  buildの設定は、共有のbranchにも合っている、とみられる（共有のbranchのbuildそのものは、Vercelでは
  作っていない）。
- 聞いていないもの: Vercelのbuildのcommandと、Nodeの版の設定の実際の値。Productionの環境変数に、
  `VITE_`で始まる名前があるか（確認の方法を、利用者へ伝えた）。
- その後の回答（同じ日。利用者が、画面の写しで示した。値は、伏せられていた）:
  - Nodeの版の設定は、`24.x`である。buildのcommandの設定は、聞いていない（`5f6cb9a`がbuildできて
    いるので、止める理由にはしない）。
  - 環境変数に、`VITE_`で始まる名前が、6つある: `VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`、
    `VITE_SUPABASE_PUBLISHABLE_KEY`（対象は、すべての環境）、`VITE_SHARING_EDGE_GUARD_URL`、
    `VITE_SHARING_PUBLIC_GATE_ENABLED`、`VITE_SHARING_CONTRACT_VERSION`（対象は、ProductionとPreview）。
    ほかに、`SHARING_PUBLIC_GUARD_`で始まる名前が、2つある（ProductionとPreview）。どれも、6月から
    7月に置かれたもので、Firebaseへ書き直す前の、古い共有の試作のものとみられる。
  - この8つの名前は、今のproductionのcommit（`5f6cb9a`）でも、共有のbranchでも、code、script、設定の
    どこからも読まれていない（`git grep`で見た。`5f6cb9a`では、当時の本書に名前が出るだけである）。
    通常のbuild（`npm run build`）は、知らない`VITE_`の名前があっても止まらない
    （`scripts/build-release-vite.mjs`。`5f6cb9a`から変わっていない）。止まるのは、正式なworkflowが使う
    配布物のbuild（`scripts/lib/artifact-builder-core.mjs`）だけである。
  - 写しに出ていた範囲には、2.1の6つの名前（`VITE_SHARING_ENABLED`、`VITE_FIREBASE_`で始まる4つ、
    `VITE_SHARING_GOOGLE_CLIENT_ID`）は、無かった。写しは一覧の一部なので、一覧の全体に無いことは、
    利用者に確かめてもらう。
  - 注意: 古い`VITE_SHARING_PUBLIC_GATE_ENABLED`は、今の`VITE_SHARING_ENABLED`とは、別の名前である。
    13.2の5-2で6つを置くときに、取り違えない。古い8つを消すかどうかは、決めていない（消さなくても、
    buildと動作には、影響しない）。

### 13.2 手順の一覧

区分: 「手元」は、承認なしで、開発機の中だけでできる。「承認」は、1件ずつ、利用者の承認が要る。
「利用者」は、利用者自身の操作が要る（Google login、Firebase／Google Cloud／Vercelの画面）。

| No. | 作業                                                                                        | 区分           | 戻し方                                                            |
| --- | ------------------------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------- |
| 0-1 | Vercelの設定を見る（Git連携の自動deploy、Productionの環境変数、productionのaddress）        | 利用者         | 見るだけ                                                          |
| 0-2 | mainの最新を取る（`git fetch`）                                                             | 手元           | 不要（2026-12-16に行った）                                        |
| 1-1 | productionの手順の案を、本章へ書く                                                          | 手元           | commitを取り消す（2026-12-16に行った）                            |
| 1-2 | 着手の記録と、判断を求める点を、実行計画5.8へ書く                                           | 手元           | 同上（2026-12-16に行った）                                        |
| 2-1 | 作業branchをpushする                                                                        | 承認           | remoteのbranchを消す                                              |
| 2-2 | mainへのPRを作る（CIは`foundation-quality`と`sharing-rules`）                               | 承認           | PRを閉じる                                                        |
| 2-3 | mainへmergeする                                                                             | 承認           | 取り消しのPRをmergeする                                           |
| 3-1 | production用のFirebase projectを作る（無料plan。課金を有効にしない）                        | 利用者         | projectを消す                                                     |
| 3-2 | Firestoreを、東京（`asia-northeast1`）で作る。rulesは、全拒否で始める                       | 利用者         | regionは、変えられない。作り直すには、projectを作り直す           |
| 3-3 | Authenticationで、Googleを有効にする                                                        | 利用者         | 無効にする                                                        |
| 3-4 | web appを登録し、接続設定を、repositoryの外のfileへ置く（test用のfileとは別のfile）         | 利用者         | fileを消す                                                        |
| 3-5 | Google側のclientへ、productionの戻り先（`<origin>/`。完全一致）を登録する                   | 利用者         | 登録を消す                                                        |
| 4-1 | Firebase CLIのaccountが、production用projectを扱えることを確かめる                          | 承認           | 見るだけ                                                          |
| 4-2 | productionへ、rulesとindexをdeployする（13.4）                                              | 承認           | 全拒否のrulesをdeployする                                         |
| 4-3 | `sharingConfig/runtime`を、初期値（3つのgateが`false`）で作る                               | 利用者         | 文書を消す                                                        |
| 5-1 | 共有が無効のbuildをproductionへ出し、既存の機能と、共有の入口が無いことを見る               | 承認           | 直前のdeploymentへ戻す（13.7）                                    |
| 5-2 | VercelのProductionの環境変数へ、2.1の6つを置く                                              | 利用者         | 値を消す                                                          |
| 5-3 | 共有が有効なbuildを配信する（client gateを開く）                                            | 承認           | `VITE_SHARING_ENABLED`を外して配信し直す。または、直前へ戻す      |
| 5-4 | productionの配信先で、login、CSP、`index.html`のcache、Service Workerの更新を見る           | 承認と、利用者 | Authenticationにできたuserを消す（残してもよい）                  |
| 6-1 | server gateを開く（`sharingConfig/runtime`の3つを`true`にする）                             | 利用者         | `false`へ戻す                                                     |
| 6-2 | productionで、作成、参加、終了を、1回だけ通す                                               | 承認と、利用者 | roomを終了し、残った文書を、11章の「consoleでの削除の手順」で消す |
| 7-1 | 利用のある日の使用量の確認（10章）と、月1回の削除（11章）                                   | 利用者         | ―                                                                 |
| 7-2 | test用projectの片付け（配信先は2026-12-22に自動で消える。Google側の戻り先は、利用者が消す） | 利用者         | ―                                                                 |

- 2-1の注意: Vercelのpreviewの自動deployが有効なら、pushで、previewのdeploymentができる。
- 2-2の注意: CIが作るbuildは、共有が無効のbuildだけである。共有を有効にしたbuildと、共有のbrowser試験
  （`npm run test:sharing-browser`）は、CIには無い。
- 2-3の注意: Git連携の自動deployが有効なら、2-3と5-1は、同じ1回の操作になる。2026-12-16の回答では、
  無効なので、2-3と5-1は、別の操作である。5-1の方法は、決まっていない（13.5）。
- 3と4は、2と並べて進められる（rulesは、mergeの前でも後でも、同じ内容である）。ただし、5-3より前に、
  4-3まで済ませる。
- 5-3の注意: 同じcommitのまま、共有が無効のbuildから有効なbuildへ置き換えると、端末は、更新を適用する
  前に、新しいbuildの画面になる（7.1の最後の注意。直さずに記録すると決めた動きである）。

### 13.3 production用projectの準備（利用者の作業）

3章の「projectの準備」に従う。productionに固有の点:

- 接続設定のfileは、test用のfile（`%USERPROFILE%\esp-sharing-test-firebase.env`）とは別のfileにする
  （名前の案: `%USERPROFILE%\esp-sharing-production-firebase.env`）。test用のfileを書き換えて使わない。
  test用の値を、productionへ流用しない。
- Google側のclientへ登録する戻り先は、productionの配信先の直下だけにする。開発用の`http://localhost`と、
  test用の配信先は、production用のclientへ登録しない（test用のclientに登録してある）。
- Firestoreを作るときに、rulesが全拒否で始まる方を選ぶ。4-2まで、そのままにする。
- service accountのkeyは、作らない。作った場合も、開発機のClaudeへは渡さない。

進み具合（利用者の報告による。開発機からは、production用projectを見ていない）:

- 2026-12-16: 13.2の3-1（projectの作成）、3-2（Firestoreの作成）、3-3（Googleのloginの有効化）が
  終わった、と利用者から報告を受けた。案内した内容は、次のとおりである。Google Analyticsは無効。料金
  planは無料のまま。Firestoreは、Standard、既定のdatabase、東京（`asia-northeast1`）、rulesは全拒否で
  始まる方。loginの提供元は、Googleだけ。案内と違う画面があった、という報告は、無かった。
- 3-4（web appの登録と、接続設定のfile）と、3-5（戻り先の登録）は、案内したところである。
- 同じ日: 3-4と3-5が終わった、と利用者から報告を受けた。戻り先は、利用者が実際にappを開いている、
  productionのaddressの直下（末尾の`/`まで）を登録するよう、案内した（配信のたびに変わるaddressは、
  使わない）。
- 接続設定のfile（`%USERPROFILE%\esp-sharing-production-firebase.env`）は、開発機で、形だけを確かめた
  （値は、表示していない）。項目は、2.1の6つのうち、`VITE_SHARING_ENABLED`を除く5つで、余分な行は
  無い。どの値も、空でなく、引用符と空白を含まず、test用のfileの値と違う。API key、project ID、
  `authDomain`（project IDに`.firebaseapp.com`を付けたもの）、app ID、client IDは、それぞれの形に合って
  いる。app IDとclient IDに入っているprojectの番号は、同じで、test用projectの番号とは違う。test用の
  fileは、書き換えられていない。
- 確かめていないもの: Firebaseの画面の設定そのもの（region、rulesの初期の状態、loginの提供元）と、
  Google側のclientに登録された戻り先。loginが通るかどうかは、共有が有効なbuildを配信するまで、
  分からない（13.5）。

### 13.4 productionへの、rulesとindexのdeploy

- 対象: `firebase/firestore.rules`と`firebase/firestore.indexes.json`。mainへ入れるcommitのもの
  （`19abf29`と同じ内容）。未commitの変更が無い作業ツリーから行う。
- 前提: 4-1が済んでいる。`sharingConfig/runtime`が無いか、3つのgateが`false`である（rulesを置いた
  だけでは、作成、参加、業務writeは、どれも通らない。2.2）。
- deployの前の確認（3章の「二回確認」。記録に残す）:
  1. 環境の名前（production）を、声に出すか、書いて確かめる。
  2. 接続設定のfileのproject IDと、Firebaseの画面に出ているproject IDが、同じである（1回目）。
  3. commandが使うproject IDが、同じである。test用のproject IDでは、ない（2回目）。
  4. `sharingConfig/runtime`の今の値。
  5. deployするcommitと、作業ツリーに未commitの変更が無いこと。
- command（3章の1行目と同じ。project IDは、repositoryの外のfileから読む）:

  ```text
  firebase deploy --only firestore:rules,firestore:indexes --project <production用のproject ID> --config firebase/firebase.json --non-interactive
  ```

- deployの後の確かめ方（案）: CLIの成功の表示。index定義は、CLIで読み戻して、repositoryの定義と
  比べる（test用projectで行った方法）。rulesは、利用者が、Firebaseの画面のrulesの表示を、repositoryの
  fileと見比べる（行数、先頭、末尾）。拒否の83件の照合（検証計画4章のG2）は、作り物の文書を書くので、
  productionでは行わない（3章）。置いたrulesを読み戻すcommandがCLIにあるかは、確かめていない。
- 戻し方: 全拒否のrulesをdeployする（3章の2行目）。index定義は、戻さなくてよい（rulesが全拒否なら、
  使われない）。
- 記録するもの: 日時、行った人、commit、環境の名前、上の確認の結果、commandの結果、所要時間。
  project IDは、記録へ書かない。
- 実行の方法は、決まっていない（13.8の2）。今あるscript
  （`artifacts/sharing-m2-real-check-20261211/project-cli.mjs`）は、test用の設定fileを既定で読む。
- 決定（2026-12-16、利用者）: production専用のscriptを作り、開発機のClaudeが、1件ずつ承認を得て
  実行する。scriptは、`artifacts/sharing-production-prep-20261216/production-cli.mjs`である。
  - project IDは、production用の設定file（`%USERPROFILE%\esp-sharing-production-firebase.env`）からだけ
    読む。別のfileへ向ける指定は、無い。そのproject IDが、test用の設定fileのものと同じなら、止まる。
  - 文書を消すcommandは、無い。project ID、projectの番号、accountは、出力から伏せる。
  - command: `check`（手元のfileだけを見る）、`whoami`（CLIのloginの一覧）、`access`（databaseの一覧と、
    既定のdatabaseの情報を読む。4-1に使う）、`read-indexes`（index定義を読み戻し、repositoryの定義と
    比べる）、`deploy-rules`（4-2）、`deploy-deny-all`（戻し方）。あとの2つは、`--confirm production`を
    付けないと、止まる。
  - `deploy-rules`は、追跡しているfileに未commitの変更があるとき、`firebase/`が`19abf29`と違うとき、
    CLIの版が`package.json`の固定の版と違うときは、止まる。
  - 手元で試したこと: `check`は、妨げが無い、と表示した。`--confirm`の無い`deploy-rules`と、
    `--confirm`の値が違う`deploy-deny-all`は、CLIを呼ぶ前に止まった。productionへは、まだ、1回も
    つないでいない（`whoami`、`access`、`read-indexes`、2つのdeployは、実行していない）。
- 4-1の実施（2026-12-16、利用者の承認「読むだけで確かめる」の後。開発機のClaudeが、scriptで実行した）:
  - `whoami`: CLIには、accountが1つ、loginしていた（0.8秒）。
  - `access`: そのaccountで、production用projectのdatabaseの一覧と、既定のdatabaseの情報を読めた
    （5.7秒）。databaseは、既定の1つだけで、種類は`FIRESTORE_NATIVE`、editionは`STANDARD`、場所は
    `asia-northeast1`、作成は2026-12-16（この日の、利用者の操作の時刻）だった。削除の保護と、過去の
    時点への復旧は、無効（既定のまま）である。
  - 読んだだけで、何も変えていない。rulesの今の状態と、文書の有無は、この2つのcommandでは、読めない。
- 4-2の実施（2026-12-16、利用者の承認「deployする」の後。開発機のClaudeが、scriptの
  `deploy-rules --confirm production`で実行した）:
  - 記録: 環境は、production。開始は2026-12-16 11:45（日本時間。02:45:42Z）、所要は12.0秒。commitは、
    `8d21016`（未commitの変更は、無かった。`firebase/`は、`19abf29`と同じ）。`firestore.rules`の
    SHA-256は`36a79a75…`、`firestore.indexes.json`のSHA-256は`3819673e…`（全体は、scriptの`check`の
    出力）。CLIは、15.39.0。
  - deployの前の確認: 環境の名前、commandが使うproject ID（production用の設定fileから読み、test用とは
    違う）、commitと作業ツリーは、scriptの`check`で見た。設定fileのproject IDと画面のproject IDの
    見比べ、`sharingConfig/runtime`がまだ無いことは、利用者へ見るよう頼み、利用者は、その後に、deployを
    承認した（見た結果を、言葉では、受け取っていない）。
  - commandの結果: 成功。rulesは、構文の検査を通り、置かれた。index定義は、既定のdatabaseへ反映された。
  - 確かめたこと: index定義を読み戻し（`read-indexes`）、repositoryの定義と同じだった（索引から外す
    指定が6つ、索引は0個）。1回目の比較は「違う」と出た。projectが返す定義には、各指定に、既定の値
    （`ttl: false`）が付くためで、scriptの比較を直して、同じと出た。
  - 確かめていないこと: 置かれたrulesの中身の読み戻し（CLIの成功の表示だけである。利用者に、画面で
    見てもらう）。rulesが、実際に拒否と許可を正しく行うこと（productionでは、照合の文書を書かない）。
  - この時点の状態: rulesは置かれたが、`sharingConfig/runtime`が無いので、作成、参加、業務writeは、
    どれも通らない（2.2）。
- rulesの見比べと、4-3（利用者の報告による。2026-12-16）:
  - 利用者へ、Firebaseの画面でrulesを見るよう頼んだ（494行、1行目、3行目の注釈、公開の日時）。
    利用者から、終わった、と報告を受けた。表示が違った、という報告は、無かった。
  - 利用者へ、`sharingConfig/runtime`を、`firebase/sharing-runtime.initial.json`の値（`protocolVersions`は
    `sharing-fs-v1`の1つ、3つのgateは`false`、`reason`、`updatedAt`）で作るよう頼んだ。利用者から、
    終わった、と報告を受けた。開発機からは、この文書を読んでいない。
  - これで、13.2の4-1〜4-3は、終わった。server gateは、3つとも閉じている（報告のうえでは）。作成、
    参加、業務writeは、通らない。

4-3の文書は、利用者が、Firebaseの画面で作る（clientからは書けない。test用projectでも、利用者が
画面で作った）。値は、`firebase/sharing-runtime.initial.json`のとおりにする（`protocolVersions`は
`sharing-fs-v1`の1つ、`createEnabled`・`joinEnabled`・`writesEnabled`は`false`、`reason`、`updatedAt`）。

### 13.5 clientの配信

経路は、0-1の結果で決まる。

2026-12-16の回答（Git連携の自動deployは、無効）で、下の経路Aは、今の設定ではない。経路Bは、今は
使えない。productionへ配信する方法は、次の中から、利用者が決める（13.8の11。どれも、決めていない）。

- (ア) 正式なrelease workflowを立ち上げてから、配信する（経路B）。基盤の計画の、外部の設定と承認の
  作業（`docs/各フェーズのFormal Exit達成.md`）が、先に要る。共有の6つの値を渡す変更も要る。
- (イ) Vercelの画面かCLIから、mainのcommitを、手動でproductionへ配信する。正式なworkflowを通らない
  （基盤の計画は、正式な配布をworkflowから行う、としている）。buildへ6つの値が渡る形は、経路Aと同じに
  なる、とみられる（確かめていない）。
- (ウ) Git連携の自動deployを、有効に戻す（経路A）。`config/provider-policy.json`の
  `gitProductionAutoDeploy: false`と、食い違う。
- (エ) 今のproductionとは別の配信先（例: production用projectのFirebase Hosting）から、配信する。
  addressが変わるので、今のproductionの端末のdataは、引き継がれない（XLSXやbackupで移す）。`/api`が
  無いので、CSPの違反の報告先と、`api/`の機能（Googleスプレッドシートの取り込みなど）は、動かない。
  M3からM6の確認で使った配信先と、同じ仕組みである。
- (ア)〜(ウ)は、どれも、今のproductionのaddressへ、mainのすべての変更を届ける（13.1の末尾）。

決定（2026-12-16、利用者）: (イ)にする。Vercelから、手動で、productionへ配信する。決まったのは、方法で
ある。配信そのものと、その前のpush、PR、mergeは、まだ承認されていない。

- 手動の配信は、利用者が、Vercelの画面（またはCLI）で行う。開発機のClaudeは、Vercelへloginせず、
  Vercelのtokenを扱わない。
- 承知のうえで残ること: この方法は、基盤の計画の正式なworkflowと、その段階ごとの確認を通らない
  （formal phase exitは`0/16`のままである）。前に配信したbuildが2026-08-04のものであれば、その後の
  基盤の変更（Service Workerの更新の方式、CSP、buildの構成、保存の処理の分割、Nodeの版など。
  `docs/web-app-foundation-implementation-plan.md`の1章）が、共有と一緒に、1回で、今の利用者へ届く。
- mainのbuildが、Vercelのbuildの環境で通るかは、確かめられていない（Vercelは、2026-08-04より後の
  commitをbuildした記録が無い）。buildの検証は、providerがbuildする場合の状態（`provider-immutable`）を
  受け付ける作りになっている（`scripts/verify-release-a-build.mjs`。codeを読んだだけである）。buildが
  失敗した場合、productionは、前のbuildのままになる、とみられる。

同じ日の、利用者の回答の後の訂正（13.1の末尾）: 今のproductionは、2026-12-09に手動で配信した、commit
`5f6cb9a`である。上の「2026-08-04のものであれば」は、当てはまらない。基盤の変更は、すでにproductionへ
届いている。次の配信が運ぶのは、共有のbranchの変更である。共有が無効のbuildでも届く変更は、13.1に
書いた3つ（CSPの通信先の追加、Service Workerのfileの取り方、最初の起動の通信のやり直し）と、共有の
ために既存の画面へ足したcodeである（共有が無効のbuildでは、動かない。検証計画4章のG1）。Vercelが
`5f6cb9a`をbuildできているので、下の順の2で比べる相手は、`5f6cb9a`のbuildになる。

手動の配信で進める順（案。13.2の番号との対応を、括弧に書いた）:

1. 利用者が、Vercelの画面で見る（0-1の残り）: 今のProductionのdeploymentのcommitと日付。画面から、
   commitを選んで配信できるか（repositoryが、projectにつながっているか）。buildのcommandと、Nodeの版の
   設定（mainは、Node 24.19.0と`npm run build`を前提にしている）。Productionの環境変数に、`VITE_`で
   始まる名前があるか。
2. 今のproductionのbuildから、mainへ入れるbuildへの更新を、手元で確かめる（手元。productionは、
   使わない）。同じaddress（開発機の同じport）で、前のbuildを配信してdataを入れ、新しいbuildへ差し替え、
   更新の適用、起動、dataが残ることを見る。前のcommitが、今の開発機でbuildできるかは、やってみないと
   分からない。
3. push、PR、CI、merge（2-1〜2-3。各承認）。
4. できれば、productionでない配信（Vercelのpreview）で、mainのcommitのbuildが通ることと、起動を、先に
   見る（利用者。Vercelの画面でできるかは、1で見る）。previewのaddressは、戻り先に登録しないので、
   loginは、見ない。
5. 共有が無効のまま、mainのcommitを、productionへ手動で配信する（5-1。承認と、利用者の操作）。既存の
   機能と、dataを持った端末での更新を見る。戻し方は、Vercelの画面で、直前のdeploymentへ戻す。
6. その後は、13.2の3-1〜6-2（production用project、rules、環境変数、共有が有効なbuild、server gate）。
   5-3は、環境変数を置いた後の、手動の配信し直しになる。

方針（2026-12-16、利用者）: pushとPRは、最後に、製品版として行う。上の順の3（push、PR、CI、merge）を
後ろへ移し、GitHubを使わずにできる準備を、先に済ませる。

- pushの前にできるもの: 手元の確認、production用projectの準備、rulesとindexのdeploy、受付設定の文書
  （どれも、GitHubを使わない）。
- pushの後にしかできないもの: Vercelの画面からの配信は、GitHubにあるcommitを選ぶので、productionと
  previewへの配信、productionでの確認、productionでserver gateを開いての確認は、どれも、pushの後に
  なる。
- 承知のうえで残ること:
  - GitHubのCIが動くのは、最後になる。共有のcodeで、GitHubのCIが動いたことは、無い（共有のbranchの
    PRは、作られていない。CIは、PRと、mainへのpushでだけ動く。`gh`で見た）。CIで直すものが出ると、
    release候補が変わり、検査のやり直しが要る。手元では、検証計画4章のG0、G1、G2、G4の検査が、
    commit `19abf29`で通っている。
  - GitHubにある共有の作業は、M4bまで（`c4bea7e`、2026-12-14）である。その後の74 commit（M5、M6、
    productionの準備の文書）は、開発機にだけある。pushを最後にすると、その間、開発機の外に控えが無い。
- 新しい順（案。13.2の番号との対応を、括弧に書いた）:
  1. 手元: 今のproductionのbuild（`5f6cb9a`）から、共有のbranchのbuildへの更新を確かめる。
     - 実施（2026-12-16、利用者の承認の後）: 開発機の同じaddressで、`5f6cb9a`のbuildへ、完全版のExcel
       からeventを1つ復元し（品目150件、地図2枚）、配信を、共有のbranchのbuild（`9b99f26`、共有は
       無効）へ差し替えた。2回行い（案内を使わずに閉じる場合と、案内の「保存して更新準備」を押して
       から閉じる場合）、2回とも、閉じて開き直すと新しいbuildが動き、保存してあるdataは、すべての
       保存先で、変わらなかった。復旧の画面、consoleのerror、CSPの違反は、無かった。更新の後の編集も、
       保存された。
     - 限界: 開発機のChromium（Playwright）での確認で、installしたPWAと実機では、見ていない。Vercelの
       buildと配信そのものではない。dataは、復元した1 eventである。共有が有効なbuildへの更新は、
       見ていない。各1回。性能は、測っていない（性能未確認）。
     - 記録: `artifacts/sharing-production-prep-20261216/update-check/README.md`。
  2. production用Firebase projectを準備する（3-1〜3-5。利用者の操作と、各承認）。
  3. rulesとindexをdeployし、受付設定の文書を、初期値（3つとも`false`）で作る（4-1〜4-3。各承認）。
  4. 利用者が、Vercelの環境変数の一覧の全体に、2.1の6つの名前が無いことを見る（13.1の末尾）。
  5. 最後に、製品版として: push、PR、CI、merge（2-1〜2-3）→ 共有が無効のまま、手動で配信（5-1）→
     環境変数を置く（5-2）→ 配信し直す（5-3）→ productionでの確認（5-4）→ server gateを開いて、最小の
     確認（6-1、6-2）。各承認と、利用者の操作。
- 5の中で、共有が無効の配信と、有効の配信を分ける2段は、残している（既存の機能の問題と、共有の問題を
  分けて見られ、戻しやすい）。1回にまとめるかどうかは、決めていない。
- pushの前に、production用projectへ、clientをつないで確かめる方法（M3からM6でtest用projectに使った、
  Firebase Hostingのpreview channelを、production用projectで使う、など）は、決めていない。行わない
  場合、production用projectへのclientの接続（login、rules、受付設定の読み取り）は、最後の配信で、初めて
  確かめることになる。

経路ごとの手順（回答の前に書いたもの。(イ)と(ウ)は経路A、(ア)は経路Bの形になる）:

- 経路A（VercelのGit連携が、mainをbuildして配信する場合）:
  - 5-1は、2-3のmergeで起きる。mergeの前に、Productionの環境変数に`VITE_SHARING_ENABLED`が無いことを
    見る（あれば、mergeで、共有が有効なbuildが出る）。
  - 5-2で、利用者が、VercelのProductionの環境変数へ、2.1の6つを置く。Previewの環境変数へは、置かない
    （置く場合は、test用の値だけにする）。
  - 5-3は、Vercelの画面からの配信し直し、または、次のmainへのpushで起きる。
  - 確かめていないこと: Vercelのbuildが、6つの値を受け取って、共有が有効なbuildを作ること。そのbuildが、
    buildの検証（`scripts/verify-release-a-build.mjs`）を通ること。
- 経路B（正式なrelease workflowだけが配信する場合）:
  - 今は、使えない（13.1）。使うには、workflowの立ち上げ（別の文書の作業）と、buildのstepへ6つの値を
    渡す変更（workflowの変更）が要る。この変更は、決めていない。
- どちらの経路でも、配信した後に、5-4を行う。5-4で見るもの（検証計画12.1の手順の1と、12章）:
  - 応答に付くCSPが、`vercel.json`のとおりである。consoleに、CSPで止まった通信が無い。
  - `index.html`の`Cache-Control`（毎回確かめ直させる値であること。7.1の4つ目の注意）。
  - 共有が有効なbuildで、Google loginから戻り、「ログイン中」と出る。addressに`#id_token`が残らない。
    通信先が、設計7.5の3つだけである。
  - server gateが閉じている間、作成が、理由を示して断られる（Firestoreへは、何も書かれない）。
  - 次の配信で、Service Workerの更新が適用され、appが起動する。
- 5-4でloginすると、productionのAuthenticationに、userが1件できる。

### 13.6 gateを開く順（案）

5章の「通常deploy」には、productionのserver gateをいつ開くかが、書かれていない。次の順を案とする。

1. rulesとindexを置く（4-2）。受付設定の文書を、3つとも`false`で作る（4-3）。
2. 共有が無効のbuildを配信し、既存の機能を見る（5-1）。
3. 共有が有効なbuildを配信し、loginと、作成が断られることを見る（5-3、5-4）。ここまで、Firestoreへの
   書込は、起きない。
4. server gateの3つを開く（6-1）。productionで、作成、参加、終了を1回通す（6-2）。
5. 使用量を読み、記録する。

- 3と4を逆にしない理由: server gateを先に開くと、共有が有効なbuildが出た時点で、見知らぬaccountも、
  roomを作れる。client gateを先に開いた状態（server gateは閉）は、2026-12-15と2026-12-16に、test用
  projectで見た状態である（7.1）。
- ふだん、`createEnabled`を`false`にしておき、roomを作るときだけ`true`にする運用もできる（今ある
  gateだけで足りる。codeは変えない）。見知らぬaccountによる作成（8.7）を、避けられる。作るたびに、
  運用者の操作が要る。採るかどうかは、決めていない（13.8の5）。

### 13.7 戻し方のまとめ

- server側（速い順）: 受付設定の3つを`false`にする（利用者が、画面で）。足りなければ、全拒否のrulesを
  deployする（7.1）。
- client側:
  - 共有だけを止める: `VITE_SHARING_ENABLED`を外して、配信し直す。端末のeventと、未送信の変更は、
    残る（7.1）。
  - buildごと戻す: Vercelの画面で、直前のdeploymentをproductionへ戻す（Vercelの機能である。この
    repositoryの手順としては、確かめていない）。mainを戻す場合は、取り消しのPRをmergeする。
  - mergeの前のbuildまで戻すと、Service Workerは、直す前のものになる（7.1の4つ目の注意が、また
    当てはまる）。
- project側: 置いたrules、受付設定の文書、登録した戻り先、環境変数は、それぞれ消せる。Firestoreの
  regionだけは、変えられない。
- 7.2の禁止（local eventや既存storeの削除、IndexedDBのversion変更、未送信outboxの無条件削除、など）は、
  productionでも同じである。

### 13.8 決まっていない点と、案

どれも、決めていない。利用者が決める。

1. mainのcommitへの、gateの判定の引き継ぎ。
   - 案(a): mergeの後、`19abf29`とmainの先頭の間で、製品のcode、rules、試験、設定に差が無いことを差分で
     確かめ、PRとmainのCIの通過と合わせて、判定を引き継ぐと記録する。性能は、mainのcommitでは
     「性能未確認」と書く。
   - 案(b): (a)に加えて、mainの先頭で、CIに無い検査（`npm run test:sharing-browser`、
     `npm run test:sharing-client`）を、開発機で流す。
   - 案(c): (b)に加えて、mainの先頭で、性能を測る（`npm run test:browser:short`）。
2. 4-2の実行の方法。
   - 案(ア): 今あるscriptを、環境変数（`ESP_SHARING_TEST_CONFIG`）でproduction用のfileへ向けて使う。
     codeは足さない。名前がtestのままで、取り違えを止める仕組みが無い。
   - 案(イ): production用のscriptを足す（環境の名前の指定を必須にし、test用のproject IDと同じなら
     止まり、13.4の確認を表示して、記録を残す）。製品のcodeではないが、repositoryの検査（lintなど）の
     やり直しが要る。
   - 案(ウ): 利用者が、自分で、13.4のcommandを打つ。
3. productionへ置いたrulesの確かめ方（13.4の案でよいか）。
4. API keyの利用元の制限（4章で「検討する」のままである）。
   - 案(a): 最初の公開では、制限しない（守りは、rulesと、戻り先の制限で行う）。
   - 案(b): 呼び出し元（productionの配信先）と、使えるAPIを制限する。設定を誤ると、loginと同期が
     止まる。test用projectでも、試していない。先にtest用projectで試す。
5. server gateを、ふだん開けておくか（13.6）。
6. 監視の頻度と、警戒の目安（10章で「M6の実測後に決める」のままである）。
   - 案: roomが開いている日は、朝と、昼過ぎに、使用量を見る。readが1日の枠の6割（30,000）を超えたら、
     `createEnabled`を`false`にする。8割（40,000）を超えたら、参加者へ、夕方（日本時間の17時ごろ）まで
     同期が止まりうることを知らせる。数字は、仮である（実測は、3人・約2時間で、枠の2割に届かなかった。
     5人・1日の値は、無い。8.6）。
7. accountの削除の手順（11章で「M6で確認する」のままである。確かめていない）。
   - 分かっていること: Authenticationには、mail addressと氏名が保存されない（4章）。求めた人の
     accountを、運用者が、mail addressから探すことは、できない。
   - 案: 本人が参加しているroomとnicknameから、member文書のuidを引く。roomが無い場合の探し方は、
     決めていない。
8. 緊急停止（2.3）の所要時間（測っていない）。
   - 案: 4-2のdeployのときに、所要時間を記録し、それを目安にする。
9. Vercelのpreviewを使うか（3章の注記）。
10. 正式なrelease workflowへ、共有の値を渡すか（13.5の経路B）。
11. productionへ配信する方法（13.5の(ア)〜(エ)）。2026-12-16の回答で、自動deployが無効と分かり、これが、
    ほかの点より先に要る判断になった。あわせて、今のproductionが配信しているbuildのcommitを、利用者が
    Vercelの画面で見る。
    - 決定（2026-12-16、利用者）: (イ)の、Vercelからの手動の配信にする（13.5）。今のproductionのbuildの
      commitは、`5f6cb9a`（2026-12-09の手動の配信）である（同じ日の、利用者の回答。13.1の末尾）。
12. 今のproductionのbuildからの更新を、配信の前に、手元で確かめるか（13.5の「手動の配信で進める順」の
    2）。
    - 決定と実施（2026-12-16、利用者）: 確かめる。手元で行い、更新は適用され、dataは変わらなかった
      （13.5の「新しい順」の1）。
13. pushとPRを、最後に、製品版として行う（2026-12-16の、利用者の方針。13.5）。これに伴って、決まって
    いない点が、2つある。pushの前に、production用projectへ、clientをつないで確かめるか。最後の配信で、
    共有が無効の配信と、有効の配信を、1回にまとめるか。
    - pushの前の確認の案（2026-12-16。production用projectの準備と、rulesのdeployが終わった後に、
      利用者へ示した。決まっていない）:
      - (a) 開発機で確かめる。production用のGoogle側のclientへ、開発用の戻り先
        （`http://localhost`の、1つのport）を、一時的に足す。共有が有効なbuildを、production用の設定で、
        開発機で作り、同じportで開いて、loginと、受付設定の読み取り（「受付を止めています」の表示）を
        見る。終わったら、足した戻り先を消す。13.3の「開発用の戻り先は、登録しない」から、一時的に
        外れる。productionのAuthenticationに、確認に使ったaccountのuserが、1つできる。
      - (b) Firebase Hostingのpreview channelを、production用projectで使う（M3からM6と同じ仕組み）。
        production用projectへの配信と、戻り先の登録が要る。
      - (c) 行わない。production用projectへのclientの接続は、最後の、共有が有効なbuildの配信（5-3、
        5-4）で、初めて確かめる。server gateが閉じているあいだは、共有の入口が見えても、作成と参加は
        通らない。合わなければ、環境変数を外して配信し直す。
    - 決定（2026-12-16、利用者）: (a)の、開発機で確かめる。
    - (a)の準備（同じ日。開発機のClaudeが行った）: commit `9e58307`を、`D:\`の一時作業ツリーで、
      production用の設定fileの5つの値と`VITE_SHARING_ENABLED=true`でbuildした（`build:release-a`の
      検証は通過。source clean）。buildの中に、production用のproject IDとclient IDがあり、test用の
      project IDと、emulatorの通信先は無いことを見た（値は、表示していない）。このbuildを、開発機の
      `http://localhost:4195`で配信した（`vite preview`。外へは公開していない）。共有の画面を開くと、
      「ログインしていません」と「Googleでログイン」が出た。そこまでに、`localhost`以外への通信は
      無かった。consoleのerrorは、`/api/persistence-release-a-metrics`の404だけである（手元の配信には、
      `/api`の関数が無い）。loginは、まだ試していない（戻り先の登録と、loginの操作は、利用者が行う）。
    - loginの結果（同じ日。利用者の報告）: 利用者が、Google側のclientへ、開発用の戻り先を一時的に足し、
      自分のChromeで、`http://localhost:4195/`から「Googleでログイン」を行った。loginできた、と報告を
      受けた（戻り先の不一致のerrorや、Chromeの警告の報告は、無かった）。これで、production用projectの
      client ID、loginの提供元の設定、appの接続設定の組が、loginの往復で通ることが分かった。
      分かっていないこと: Vercelの配信先のURLを戻り先にしたlogin（登録は済んでいるが、試すのは、共有が
      有効なbuildを配信した後である）。Android、installしたPWA。loginの後の画面の細部（開発機からは、
      利用者のbrowserを見ていない）。
    - 受付を止めている表示の確かめ方（codeを読んだ結果）: roomの作成は、何かを書く前に、受付設定の文書を
      読み、`createEnabled`が`true`でなければ、「共有の受付を、運用側で止めています」と示して止まる
      （`src/features/sharing/data/roomService.ts`の`requireGate`）。この確かめでは、productionへ何も
      書かれない。文書が無い場合も、同じ表示になるので、この表示だけでは、文書の値までは分からない。
    - 受付を止めている表示の結果（同じ日。利用者の報告）: 利用者が、loginした状態で、仮のeventを作り、
      「共有を始める」を押した。「共有の受付を、運用側で止めています」と出た、と報告を受けた。roomの
      作成は、通らなかった。これで、loginしたclientが、production用projectのFirestoreへつながり、
      作成が受付の段階で止まることが分かった。
    - 片付け（同じ日）: 開発機の配信を止め、一時作業ツリー（`D:\esp-prod-login`）と、配信の設定を
      消した（Claude）。足した戻り先を消すことと、Chromeの`localhost:4195`のdataを消すことは、利用者へ
      頼んだ（この記録の時点では、済んだという報告を、受けていない）。Authenticationにできたuserの
      扱いは、決まっていない。
    - push（同じ日。利用者の承認の後）: branchを、GitHubへpushした（先頭は`e2b6af2`）。接続設定の値、
      projectの番号、mail addressが、commitに無いことを、pushの前に確かめた。PRは、まだ作っていない
      （実行計画5.8）。
    - 確認の後に戻すもの: 足した戻り先（利用者）。一時作業ツリーと、配信のprocess（Claude）。確認に
      使ったbrowserの、`localhost:4195`のdata。Authenticationにできるuserを消すかどうかは、利用者が
      決める。

## 14. `sharing-fs-v2`への切り替え（案。2026-12-17）

状態: 案。2026-12-17に、test用projectで、14.2の2から8を1回通した（14.5。v1のroomを残す場合と、
14.3の戻し方は、通していない）。production用projectでは、同じ日に、14.2の3（gateを閉じる。利用者）と
4（v2のrulesのdeploy）までを行った（14.6）。5（`protocolVersions`の書き換え）、6（clientの配信）、
7（gateを開く）、8、9は、行っていない。この間、productionの共有は、止まっている。codeとrulesは、
branch `claude/sharing-multi-device-recovery`にある（mainへは、入っていない。試験は、検証計画6.2d）。
残りの手順は、それぞれ、利用者の承認の後に行う。

2026-12-20の追記: 上の段落は、2026-12-17の15時ごろの状態である。その後、同じ日に、branchは、mainへ
入った（`f624662`）。利用者の報告（2026-12-20）では、5から7（受け付ける版の書き換え、clientの配信、
gateを開く）も済み、productionは、`sharing-fs-v2`で共有を使える。行った日時、配信したcommit、8と9を
どこまで行ったかは、記録が無い（15.1）。

2026-12-17の決定による注: productionでは、`sharing-fs-v2`だけの切り替えは、行わない。`sharing-fs-v1`
から`sharing-fs-v3`へ、1回で切り替える（14.7）。14.1から14.4は、`sharing-fs-v2`への切り替えの案として
書いたもので、`sharing-fs-v3`用に書き直すまでは、productionで、そのまま使わない。14.5（test用projectでの
rehearsalの記録）は、そのまま残す。この注のうち、「`sharing-fs-v2`だけの切り替えは、行わない」は、
実際には行われた（上の追記）。`sharing-fs-v3`用の手順は、15章に書いた（2026-12-20）。

### 14.1 何が変わるか

- rules: itemの文書に、4 field（`url`、`protectionLevel`、`source`、`sheetIdentityFingerprint`）を
  必須にした。hostだけの文書（`hostState/current`）を足した（protocol 3.5、3.12）。index定義は、
  変えていない。
- client: protocol versionが`sharing-fs-v2`になった。作るroomは`sharing-fs-v2`になる。
- `sharing-fs-v1`のroomは、移行しない（`SHR-DEC-037`）。`sharing-fs-v2`のrulesでは、4 fieldの無い
  itemの文書を更新できないので、v1のroomは、切り替えの後は続けられない。
- 版が合わないときの動き（unitで確かめた。実機では確かめていない）:
  - `protocolVersions`にv1が無いとき、v1のclientは、同期を始めず、「このアプリの版では、この共有を
    扱えません。アプリを更新してから、もう一度お試しください。」と示す。
  - v2のclientは、v1のroomを追わない（送りも受け取りもしない）。`protocolVersions`がv1だけの間は、
    roomを作らない。
  - どちらの場合も、端末のevent（買い物リスト、地図）は残り、そのまま使える。

### 14.2 手順（案）

rulesとclientを同時に非互換にする変更なので（5章の原則の例外）、gateを閉じた状態で行う。

1. 連絡: 参加者へ、切り替えの日時と、次のことを伝える。共有中のroomは、切り替えの前に、作った人が
   終了すること。終了しても、各端末のeventは残ること。切り替えの後に、appを更新して、roomを作り
   直すこと。
2. 開いているroomの確認: Firebase consoleの`sharingRooms`で、`status`が`open`で期限内のroomを
   数える。残っている場合は、作った人に終了してもらうか、期限切れを待つ。残したまま進めると、
   そのroomは、切り替えの後、読めるが書けない状態になる（14.4）。
3. gateを閉じる: `sharingConfig/runtime`の`createEnabled`、`joinEnabled`、`writesEnabled`を、3つとも
   `false`にする（2.2。`reason`に、切り替えであることを書く）。
4. rulesのdeploy: 13.4の「deployの前の確認」（二回確認）を行い、同じcommandで、`sharing-fs-v2`の
   `firebase/firestore.rules`をdeployする。mainへ入れたcommitの、未commitの変更が無い作業ツリーから
   行う。先にtest用projectで行い、6の確認まで済ませてから、productionで行う。
5. 受け付ける版の書き換え: `sharingConfig/runtime`の`protocolVersions`を、`["sharing-fs-v2"]`にする
   （v1を外す）。gateは閉じたままにする。
6. clientの配信: `sharing-fs-v2`のbuildを配信する（13.5と同じ方法）。端末が新しいbuildになったことを、
   アプリの版の表示で確かめる。gateを閉じたまま、loginと、作成が「共有の受付を、運用側で止めて
   います」で止まることを確かめる。
7. gateを開く: 13.6の順で開く。
8. 確認: 作成、参加、同期（購入の記録で保護設定が上がること）、別の端末での取り込み（URL、保護設定、
   地図、自分の回る順番、hostでは表の場所）を、実際のaccountで確かめる（検証計画6.2dの「確かめて
   いないもの」）。
9. 後始末: 残った`sharing-fs-v1`のroomを、11章の「consoleでの削除の手順」で削除する。

### 14.3 戻し方

- 4より前: 何も変わっていない。gateを開き直せば、元に戻る。
- 4から6の間（gateは閉じている）: 直前のcommitのrulesをdeployし直し、`protocolVersions`を
  `["sharing-fs-v1"]`へ戻し、直前のclientを配信し直してから、gateを開く。この間に作られたroomは
  無いので、dataの不整合は起きない。
- 7より後（v2のroomが作られた後）: v1のrulesは、4 fieldを持つitemの文書の更新を拒否する。戻す前に、
  gateを閉じ、v2のroomを終了してもらう。終了できないroomは、v1へ戻した後、読めるが書けない。
- どの場合も、outboxと端末のeventは消さない（7.2）。

### 14.4 決まっていない点と、確かめていないこと

- 切り替えの日時と、参加者への連絡の方法。
- 終了されないまま残ったv1のroomの扱い（期限切れを待つか、残したまま進めるか）。残したまま進めた
  場合、memberの端末は、v1のclientなら「アプリを更新してから」の表示で止まり、v2のclientなら
  そのroomを追わない。hostが、v2のclientからv1のroomを終了できるかは、確かめていない（rulesは、
  hostによる終了と後始末の削除を、版によらず通す。画面の操作は、試していない）。
- Service Workerの更新で、v1のbuildが端末に残る時間（7.1の注意）。その間の端末は、上の表示で
  止まる。rehearsalの2台は、開き直して「保存して更新準備」を押し、tabを閉じて開き直すと、すぐに
  新しいbuildになった（14.5）。tabを開いたままの端末と、installしたPWAでは、確かめていない。
- 14.3の戻し方。rehearsalでは、通していない。
- `protocolVersions`にv1が無い状態での、v1のclientの「アプリを更新してから」の表示。rehearsalでは、
  v1のroomを残さなかったので、出る場面が無かった（unitの結果だけである）。
- 1日の無料枠への影響（routeを戻すための読取、hostだけの文書の読取。8.6に足していない。測って
  いない）。

### 14.5 test用projectでのrehearsal（2026-12-17）

記録は、`artifacts/sharing-v2-switch-rehearsal-20261217/README.md`にある（時刻ごとの操作と結果。
project ID、account、room ID、招待の秘密、配信先のaddressは、書いていない）。production用projectには、
触れていない。

- 範囲（利用者の決定）: 最小。v1のroomは、切り替えの前に終了した。v1のroomを残す場合と、14.3の
  戻し方は、通していない。
- 端末: hostはPCのChrome、memberはUSBでつないだAndroidのChrome（別のGoogle account）。dataは、
  作り物のevent（60件。全itemにURL、表から取り込んだ印、作り物の表のaddress）。
- 切り替え前のclientは、mainの`65b49b3`（v1）、切り替え後は、`5703232`（v2）。rulesは、それぞれの
  `firebase/firestore.rules`を、rulesだけdeployした（index定義は、同じである）。受付設定の文書の
  書き換えは、利用者がconsoleで行った。
- 通った手順: v1で、作成、参加、同期を確かめた後、14.2の2（hostがroomを終了）、3（gateを閉じる）、
  4（v2のrules）、5（`protocolVersions`を`["sharing-fs-v2"]`に）、6（v2のclientの配信と、2台の更新）、
  7（gateを開く）、8（確認）を、この順で行った。gateを閉じてから開くまでは、8分ほどだった。
- 分かったこと:
  - gateを閉じている間、v1のclientも、v2のclientも、作成は「共有の受付を、運用側で止めています。
    時間をおいて、もう一度お試しください。」で止まった。4の直後（rulesだけがv2）のv1のclientも、同じ
    表示だった（14.4に見込みとして書いていた点）。
  - 8の確認: v2で、作成と参加ができた。memberの購入の記録で、hostの画面の保護設定が「保護なし」から
    「削除のみ許可」になった。memberとhostのそれぞれで、端末の結び付けを外し、新しいeventとして
    取り込み直すと、URL、保護設定、地図、hall、自分の実行リストが戻った。hostでは、表のURL、シート名、
    最後に取り込んだ日時も戻り、「アイテム更新」が、表のURLを尋ねずに取得を始めた（配信先に`/api`が
    無いので、取得そのものは失敗する）。
  - 切り替えの前に取り込んだevent（v1。端末のitemにURLが無い）を、v2のroomへ結び付けると、URLと
    保護設定が、roomの内容になった。
- 手順の上の注意（productionで行うときに、参加者へ伝えること）:
  - appの更新は、開き直して出る「保存して更新準備」を押し、そのappのtabとwindowをすべて閉じてから、
    開き直す。
  - 切り替えの前に終了したroomは、memberの端末の一覧に「共有中」と出たまま残る。開くと「終了して
    います」と出る。「一覧から外す」で外す（eventは残る）。
  - 新しいroomへ参加するとき、前のroomで取り込んだeventがあれば、「結び付ける」を選ぶと、eventが
    増えない（同じ名前の地図は、roomの内容に置き換わる）。
- 確かめていないもの: 実際の別の端末（同じaccountで、保存内容の無いbrowser）でのloginからの復旧と、
  hostの2台目が地図を送らないこと。既にあるeventへ結び付けたときの、回る順番を尋ねる画面。実際の
  表での「アイテム更新」。読取と書込の回数。
- 終わった後のtest用project: rulesは全拒否。Firestoreは、受付設定の文書だけ（`protocolVersions`は
  `["sharing-fs-v2"]`のまま）。配信先には、`5703232`の共有ONのbuildがある（期限は2026-12-24）。

### 14.6 productionでの実施（2026-12-17。14.2の4まで）

利用者の指示（「v2のrulesをdeployしてください」。gateについての問いへ「閉じた、deployして」）で、
開発機のClaudeが、14.2の4だけを行った。project ID、accountは、書いていない。

- 使ったscript: `artifacts/sharing-v2-switch-production-20261217/production-v2-cli.mjs`。2026-12-16の
  script（13.4）は、`firebase/`がv1の契約でないと止まるので、同じ制限のまま、v2用を別に作った。
  `deploy-rules`は、`firebase/`が`f5227f3`（契約をv2にしたcommit）と同じで、index定義が`19abf29`と
  同じで、rulesの3行目が`sharing-fs-v2`で、`hostState`のmatchがあるときだけ進む。戻し方として、
  `deploy-v1-rules`（`19abf29`のrulesを置く。14.3）と、`deploy-deny-all`がある。
- deployの前の確認（13.4の「二回確認」）:
  - 環境の名前、commandが使うproject ID（production用の設定fileから読み、test用とは違う）、commitと
    作業ツリーは、scriptの`check`で見た。妨げは、無かった。
  - 設定fileのproject IDと画面のproject IDの見比べ、3つのgateが`false`であること、開いているroomが
    残っていないことは、利用者へ見るよう頼んだ。利用者は、「閉じた、deployして」と答えた（project IDと
    roomについての結果は、言葉では、受け取っていない）。開発機からは、受付設定の文書を読んでいない。
  - deployの前のproductionのrulesは、利用者が画面で見て、3行目が`sharing-fs-v1`だった。
- 記録: 環境は、production。開始は2026-12-17 15:17（日本時間。06:17:10Z）、所要は35.9秒。commitは、
  `8c07d02`（未commitの変更は、無かった）。`firestore.rules`は541行、SHA-256は`5bcc7227…`、
  `firestore.indexes.json`のSHA-256は`3819673e…`（2026-12-16に置いたものと同じ）。CLIは、15.39.0。
  commandは、13.4と同じである（rulesとindex）。
- commandの結果: 成功。rulesは、構文の検査を通り、置かれた。index定義は、変わっていない。
- 手順との違い: 14.2の4は、「mainへ入れたcommitの作業ツリーから」としている。今回は、mainへ入る前の
  commitから行った（PRは、開いたままである）。置いたrulesの内容は、branchのものと同じである。
- 確かめていないこと: 置かれたrulesの中身の読み戻し（CLIの成功の表示だけである。利用者に、画面で
  見てもらう。541行、3行目の注釈、`match /hostState/`、公開の日時）。rulesが、実際に拒否と許可を
  正しく行うこと（productionでは、照合の文書を書かない）。gateを閉じている間の、productionの
  clientの表示。
- この時点の状態（報告と、手順のうえでは）: rulesはv2。`sharingConfig/runtime`は、3つのgateが
  `false`、`protocolVersions`は`["sharing-fs-v1"]`。配信中のclientは、v1。作成、参加、業務writeは、
  どれも通らない。端末のevent（買い物リスト、地図）は、そのまま使える。
- 残り: 14.2の5（利用者がconsoleで行う）、6（v2のclientの配信）、7（gateを開く）、8、9。6は、
  branchがmainへ入っていないので、まだ行えない。PRの`quality`の検査は、`verify:audit`で失敗している
  （`vite`に、重大度criticalの報告がある。今回の変更によるものでは、ない。手元でも同じ失敗が出る）。
- 戻すとき: gateを閉じたまま、`deploy-v1-rules --confirm production`でv1のrulesを置き、gateを開く
  （14.3の「4から6の間」。`protocolVersions`とclientは、まだ変えていないので、戻すものは無い）。

### 14.7 `sharing-fs-v3`への切り替えの方針（2026-12-17決定）

状態: 方針だけである。`sharing-fs-v3`（memberによるitemの追加と、実行列のitemの受け渡し。要件4.14、
4.15、protocol 3.3、3.5、3.13）は、未実装で、rulesもclientも無い。手順は、まだ書いていない。この節の
内容は、1つも実行していない。

2026-12-20の追記: この節は、2026-12-17に書いたままである。その後、rulesとclientは、作業branchで
作り終えた（実行計画11章の段1から段10）。手順は、15章に書いた。下の「`sharing-fs-v1`から、1回で
切り替える」は、productionが`sharing-fs-v2`になったので、当てはまらない（15.1）。

- productionの切り替えは、`sharing-fs-v1`から`sharing-fs-v3`への1回とする。`sharing-fs-v2`だけの
  切り替えは、productionでは行わない（`SHR-DEC-042`）。roomを終了してもらう作業を、1回で済ませる
  ためである。
- `sharing-fs-v3`は、`sharing-fs-v2`の内容（itemの4 field、hostだけの文書）を含む。前の版
  （`sharing-fs-v1`、`sharing-fs-v2`）のroomは、移行しない（`SHR-DEC-037`と同じ考え方）。切り替えの
  前に、roomを終了してもらう。
- 切り替えは、追加と受け渡しの両方のclientが、emulatorとtest用projectで通った後にする（片方の
  clientだけの段階では、切り替えない）。
- 手順は、14.2と同じ形（連絡、開いているroomの確認、gateを閉じる、rulesのdeploy、
  `protocolVersions`の書き換え、clientの配信、gateを開く、確認、後始末）で、`sharing-fs-v3`用に
  書き直す。書き直すのは、実装が済んだ後（実行計画11章の段11）である。書き直すときに変わる見込みの
  点:
  - 14.1の「何が変わるか」に、member文書の`addedItemIds`、itemの`createdByUid`、申し出の文書
    （`handoffs`）が加わる。index定義を変えるかどうかは、rulesとclientを作るときに決まる（未定。
    rulesを作った段1では、`firebase/firestore.indexes.json`を変えていない。申し出の一覧の読み方は、
    clientを作る段4で決まる）。
  - 14.2の5で、`protocolVersions`を`["sharing-fs-v3"]`にする。
  - 14.2の8の確認に、memberによる追加（追加、自分のitemの変更と削除、50件の枠）と、受け渡し
    （渡す、引き受ける、「誰でも」、受託アイテム、位置を決める画面、限数の引継ぎ）が加わる。
  - 14.3の戻し方は、戻す先が`sharing-fs-v1`になる。
  - 14.2の9と、11章の「consoleでの削除の手順」に、申し出の文書が加わる。
- productionの切り替えの前に、test用projectで、`sharing-fs-v3`のrehearsalを行う（実行計画11章の
  段11）。test用projectの受付設定の文書は、今、`protocolVersions`が`["sharing-fs-v2"]`である（14.5）。
  rehearsalで`sharing-fs-v1`のclientから始める場合は、先に書き換えが要る。
- 14.5のrehearsalは、`sharing-fs-v2`への切り替えを、test用projectで確かめた記録である。
  `sharing-fs-v3`の切り替えの確認には、読み替えない。14.4の「決まっていない点と、確かめていない
  こと」（残ったroomの扱い、戻し方、Service Workerの更新）は、`sharing-fs-v3`の切り替えでも残る。
- 決まっていない点: 切り替えの日時と、参加者への連絡の方法（14.4と同じ）。

## 15. `sharing-fs-v3`への切り替え（案。2026-12-20）

状態: 案である。この章の手順は、test用projectでも、production用projectでも、1つも実行していない。
実行は、1件ずつ、利用者の承認の後に行う。project ID、account、接続設定の値、配信先のaddressは、本書と
repositoryへ書かない。14.7（2026-12-17の方針）のうち、「`sharing-fs-v1`から`sharing-fs-v3`へ、1回で
切り替える」は、下の15.1の報告で、当てはまらなくなった。切り替えは、`sharing-fs-v2`から
`sharing-fs-v3`になる。14.7の、そのほかの方針（前の版のroomは移行しない、test用projectでのrehearsalを
先に行う、手順は14.2と同じ形にする）は、そのまま使う。

2026-12-20の追記（同じ日の後の時刻）: test用projectでのrehearsal（15.3の0-1）は、利用者の承認の後に、
1回通した（結果は15.7）。production用projectでは、今も、1つも実行していない。上の「test用projectでも
…実行していない」は、この追記より前の状態である。

2026-12-21の追記: production用projectで、15.3の1から8を行った（結果は15.8）。productionは、
`sharing-fs-v3`になった。15.3の9（後始末）と10（使用量）は、記録の時点で、残っている。章の題の「案」と、
上の「状態」は、この追記より前のものである。

### 15.1 前提（今の状態）

- production（利用者の報告。2026-12-20。開発機からは、production用projectを見ていない）:
  `sharing-fs-v2`への切り替え（14.2の5から7）は、済んでいる。受け付ける版は`sharing-fs-v2`、配信中の
  clientは`sharing-fs-v2`、3つのgateは開いていて、共有を使える。rulesは、2026-12-17に置いた
  `sharing-fs-v2`のものである（14.6）。
  - 2026-12-20の追記: productionで共有を使っているのは、利用者だけである（利用者の報告。同じ日）。
  - 記録が無いもの: 14.2の5から7を行った日時、配信したcommit（mainの`f624662`とみられる）、14.2の8
    （確認）と9（残ったv1のroomの後始末）をどこまで行ったか、今、開いているroomがあるか。切り替えの
    前に、利用者に確かめる（15.5の1）。
- main: 先頭は`f624662`（`sharing-fs-v2`。2026-12-17に、`claude/sharing-multi-device-recovery`が入った）。
- 作業branch（`claude/sharing-v3-add-client-306aef`）: `sharing-fs-v3`。2026-12-20に、mainを、手元で
  取り込んだ（`46136c4`。pushしていない）。mainへ入れるには、push、PR、CI、mergeが要る（各承認）。
- test用project（14.5の終わりの状態のままなら）: rulesは全拒否。Firestoreは、受付設定の文書だけ（3つの
  gateは`true`、`protocolVersions`は`["sharing-fs-v2"]`）。配信先には、`5703232`（v2）のbuildがある
  （期限は2026-12-24）。2026-12-20の時点では、見ていない。

### 15.2 何が変わるか（`sharing-fs-v2`から）

- rules（`firebase/firestore.rules`。542行から689行）:
  - member文書に、`addedItemIds`（そのmemberが足したitemのID。50件まで）が、必須になった。
  - itemの文書に、`createdByUid`（足した人）が、必須になった。
  - 共有中のmemberが、itemを1件ずつ作れる。足した人は、自分のitemを、変え、消せる（protocol 3.3、3.5）。
  - 申し出の文書（`sharingRooms/{roomId}/handoffs/{holderUid}_{itemId}`）が加わった（protocol 3.13）。
  - index定義（`firebase/firestore.indexes.json`）は、変えていない（2026-12-20に、
    `artifacts/sharing-v3-switch-rehearsal-20261220/rules-cli.mjs check`で、mainのものと同じと見た）。
- client: protocol versionが`sharing-fs-v3`になった。作るroomは`sharing-fs-v3`になる。作成と参加の
  画面の説明に、memberによる追加と、受け渡しの申し出が、参加者全員に見えることが加わった。
- `sharing-fs-v2`のroomは、移行しない。`sharing-fs-v3`のrulesでは、`addedItemIds`の無いmember文書の
  更新（最終確認時刻）と、`createdByUid`の無いitemの文書の更新（購入の記録を含む）が通らないので、v2の
  roomは、切り替えの後は続けられない。
- 版が合わないときの動き（codeと、unitの結果。`sharing-fs-v3`では、実機で確かめていない）:
  - `protocolVersions`にv2が無いとき、v2のclientは、同期を始めず、「このアプリの版では、この共有を
    扱えません。アプリを更新してから、もう一度お試しください。」と示す。
  - v3のclientは、v2のroomを追わない（送りも受け取りもしない）。同じ文を示す見込みである（v3の
    clientには、合わない文である。更新しても、そのroomは扱えない。rehearsalで見て、直すかどうかを、
    利用者に尋ねる。15.5の3）。`protocolVersions`がv2だけの間は、roomを作らない。
  - どちらの場合も、端末のevent（買い物リスト、地図）は残り、そのまま使える。
- 端末: 共有専用のdatabaseのversionは、変えていない。`sharing-fs-v3`のclientは、同じdatabaseに、
  申し出の控え（roomごとに1件）を足す。
- 無料枠: 5人・300 item・受け渡し50件の1日で、readは、無料枠の約32%である（rulesが参照する分を含む
  計算。8.6）。同じ規模のroomは、1日に3つまでの見込みである（`sharing-fs-v1`のときの測定では、4つまで）。

### 15.3 手順（案）

rulesとclientを同時に非互換にする変更なので（5章の原則の例外）、gateを閉じた状態で行う。14.2と同じ形で
ある。「承認」は、1件ずつ、利用者の承認が要る。「利用者」は、利用者自身の操作が要る。

| No. | 作業                                                                                                                              | 区分           |
| --- | --------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 0-1 | test用projectでのrehearsal（15.6）                                                                                                | 承認と、利用者 |
| 0-2 | 作業branchを、mainへ入れる（push、PR、CI、merge）                                                                                 | 承認（各1件）  |
| 0-3 | production用のscriptを作る（14.6のscriptと同じ制限。`sharing-fs-v3`のrulesを置く。戻し用に、`sharing-fs-v2`のrulesを置く）        | 手元           |
| 1   | 連絡: 参加者へ、切り替えの日時と、共有中のroomを、作った人が先に終了することを伝える                                              | 利用者         |
| 2   | 開いているroomの確認: consoleの`sharingRooms`で、`status`が`open`で期限内のroomを数える                                           | 利用者         |
| 3   | gateを閉じる: `sharingConfig/runtime`の3つを`false`にする（`reason`に、切り替えであることを書く）                                 | 利用者         |
| 4   | rulesのdeploy: 13.4の「deployの前の確認」（二回確認）を行い、`sharing-fs-v3`のrulesをdeployする                                   | 承認           |
| 5   | 受け付ける版の書き換え: `protocolVersions`を、`["sharing-fs-v3"]`にする（gateは閉じたまま）                                       | 利用者         |
| 6   | clientの配信: mainのcommitを、Vercelから手動で配信する（13.5の(イ)）。端末が新しいbuildになったことを、アプリの版の表示で確かめる | 承認と、利用者 |
| 7   | gateを開く（13.6の順）                                                                                                            | 利用者         |
| 8   | 確認: 作成、参加、同期、memberによる追加、受け渡し（渡す、受ける、位置を決める）、終了を、実際のaccountで、1回だけ通す            | 承認と、利用者 |
| 9   | 後始末: 残った`sharing-fs-v2`のroomと、確認に使ったroomの残りを、11章の「consoleでの削除の手順」で削除する                        | 利用者         |
| 10  | 使用量を読み、記録する（10章）。利用のある日の値を見てから、最終確認時刻を書く間隔を決める（`SHR-DEC-137`）                       | 利用者         |

- 0-2と4の順: 14.2の4は、「mainへ入れたcommitの作業ツリーから」としている。`sharing-fs-v2`のときは、
  mainへ入る前のcommitから置いた（14.6）。今回は、0-2を先に済ませ、mainのcommitから置く案とする
  （決まっていない。15.5の2）。
- 2の注意: productionは、今、共有を使える。開いているroomが、ありうる。残したまま進めると、そのroomは、
  切り替えの後、読めるが書けない状態になる（15.2）。
- 6の注意: gateを閉じたまま、loginと、作成が「共有の受付を、運用側で止めています」で止まることを
  確かめる。appの更新は、開き直して出る「保存して更新準備」を押し、そのappのtabとwindowをすべて
  閉じてから、開き直す（14.5の注意）。
- 8は、productionへ、確認用のroomの文書を書く。終わったら、roomを終了し、残りを9で消す。
- 9の注意: `sharing-fs-v3`のroomには、申し出の文書（`handoffs`）がある。終了の途中で止まったroomには、
  残ることがある（11章）。- 2026-12-20の追記（0-3）: production用のscriptを作った
  （`artifacts/sharing-v3-switch-production-20261220/production-v3-cli.mjs`）。14.6のscriptと同じ制限で
  ある（project IDは、production用の設定fileからだけ読む。test用と同じなら止まる。文書を消すcommandは
  無い。project ID、projectの番号、accountは、出力から伏せる）。
  - `deploy-rules`（上の4）は、追跡しているfileに未commitの変更が無く、rules、index定義、
    `firebase.json`が`470de62`（rulesを最後に変えたcommit）と同じで、index定義が`19abf29`と同じで、
    rulesの3行目が`sharing-fs-v3`で、`hostState`と`handoffs`のmatchと、`addedItemIds`、`createdByUid`が
    あり、CLIの版が固定の版と同じときだけ進む。
  - 置くのは、rulesだけである（repositoryの外のfolderから置く。rehearsalと同じ方法）。index定義は、
    変えていないので、置き直さない（14.6では、index定義も一緒に置いた）。
  - 戻し方（15.4）として、`deploy-v2-rules`（`f5227f3`のrules。3行目が`sharing-fs-v2`で、SHA-256が、
    14.6の記録の`5bcc7227…`で始まるときだけ進む）と、`deploy-deny-all`がある。どれも、
    `--confirm production`を付けないと、止まる。
  - `check`は、commitが`origin/main`に入っているかどうかも表示する（妨げには、しない。上の「0-2と4の
    順」が、決まっていないため）。
  - 手元で試したこと: `check`は、妨げが無い、と表示した（rulesは、scriptの数え方で688行、SHA-256は
    `c0dd7a46…`。戻し先は541行、`5bcc7227…`。index定義は`3819673e…`で、14.6と同じ）。`--confirm`の無い
    `deploy-rules`と`deploy-deny-all`、`--confirm`の値が違う`deploy-v2-rules`は、CLIを呼ぶ前に止まった。
    productionへは、つないでいない（`whoami`と、3つのdeployは、実行していない）。
- 2026-12-21の追記（0-3）: scriptが比べるrulesのcommitを、`470de62`から`2478fdd`（1つのroomのitemの上限を
  600件へ変えたcommit。`SHR-DEC-158`）へ改めた（commit `2d04d1e`）。改める前は、`check`が、今のrulesで
  「rules, indexes or firebase.json differ from 470de62」と止まっていた。改めた後の`check`（作業branchの
  `2d04d1e`）は、妨げが無い、と表示した（rulesは688行、SHA-256は`a621be98…`。戻し先は541行、`5bcc7227…`。
  index定義は`3819673e…`で、14.6と同じ。CLIは固定の版と同じ）。productionへは、つないでいない（`whoami`と、
  3つのdeployは、実行していない）。
- 2026-12-21の追記（rehearsalとの違い）: 15.7のrehearsalで置いたrulesは、上限が300件のものである
  （`470de62`）。上限が600件のrules（`2478fdd`）は、emulatorの試験だけで確かめていて、実際のprojectへは、
  まだ置いていない。違いは、3つの数（room文書と招待の`itemCount`、routeの`itemIds`の上限）だけである。

### 15.4 戻し方

- 4より前: 何も変わっていない。gateを開き直せば、元に戻る。
- 4から6の間（gateは閉じている）: `sharing-fs-v2`のrules（mainの`f624662`のもの。2026-12-17に置いた
  ものと同じ）をdeployし直し、`protocolVersions`を`["sharing-fs-v2"]`へ戻し、直前のclientを配信し直して
  （Vercelの画面で、直前のdeploymentへ戻す）から、gateを開く。この間に作られたroomは無いので、dataの
  不整合は起きない。
- 7より後（v3のroomが作られた後）: v2のrulesは、`addedItemIds`を持つmember文書と、`createdByUid`を持つ
  itemの文書の更新を拒否し、申し出の文書は、読み書きとも通さない。戻す前に、gateを閉じ、v3のroomを
  終了してもらう。終了できないroomは、v2へ戻した後、読めるが書けない。
- 端末: v2のclientへ戻した端末には、v3のclientが足した、申し出の控えが残る。v2のclientが、それを
  持った端末で起動することは、確かめていない（共有専用のdatabaseのversionは同じである）。
- どの場合も、outboxと端末のeventは消さない（7.2）。
- この戻し方は、test用projectでも、通さない（`SHR-DEC-139`）。

### 15.5 決まっていない点と、確かめていないこと

1. productionの今の状態の細部（15.1の「記録が無いもの」）。
2. 切り替えの日時と、参加者への連絡の方法。mainへ入れる時期（rehearsalの後、rulesのdeployの前、とする
   案）。
3. 終了されないまま残ったv2のroomの見え方と、v3のclientからの終了。rehearsalで見る（15.6）。v3の
   clientが示す文（「アプリを更新してから」）を直すかどうかは、見た後に、利用者に尋ねる。
   - 2026-12-20の追記: rehearsalで見た（15.7）。見え方は、見込みどおりだった（eventを開くと「共有
     停止中」で、「このアプリの版では、この共有を扱えません。アプリを更新してから、もう一度お試し
     ください。」）。v3のclientのhostからは、終了できた。文を直すかどうかは、まだ決まっていない
     （利用者に尋ねる）。
   - 2026-12-20の追記（その後）: 決まった（`SHR-DEC-143`）。前の版で作られたroomには、「この共有
     ルームは、前の版のアプリで作られたため、いまのアプリでは続けられません。作成した人が「共有を終了
     する」で終了してから、新しく共有を始めてください。この端末のイベントは、そのまま残ります。」と示す
     （同期のpanelと、roomの画面の「状態」）。rehearsalの後に直したので、実際のserverでは、見ていない。
4. Service Workerの更新で、v2のbuildが端末に残る時間（7.1の注意）。tabを開いたままの端末と、installした
   PWAでは、確かめていない。
5. 15.4の戻し方。通さない。
6. 「誰でも」宛ての申し出を、2人が同時に受けたときの動きは、実際のserverでは確かめない
   （`SHR-DEC-141`。emulatorと、2つのbrowserの試験の結果だけである）。
7. 最終確認時刻を書く間隔（`SHR-DEC-137`。15.3の10の後に決める）。
8. 性能（性能未確認）。
   - 2026-12-21の追記: 測った。作業branchの`0f65187`で、`npm run test:browser:short`（各5回）が合格した
     （run `2026-12-21T06-05-15-778Z-39ea75f9-383f-4314-ad50-0bb904276270`。実行計画11.39）。測ったのは、
     共有していないeventの、買い物の6操作と、編集モードの範囲選択・drag・移動である。共有中の操作の時間は、
     測る試験が無い（測っていない）。
9. 切り替えを始める時（2026-12-21の追記）。作業branchは、2026-12-21にmainへ入った（PR `#51`。mainは
   `1259967`）。その日には、始めない。利用者の「始める」の指示で始める（`SHR-DEC-160`。`SHR-DEC-152`の
   「同じ日」を改める）。それまで、productionは`sharing-fs-v2`のまま動く。
10. 600件のrules（`2478fdd`）と、rehearsalの後のclientは、test用projectでは通さない（`SHR-DEC-161`）。
    15.3の8で、はじめて実際のserverで動かす。問題が出たら、15.4で戻す。
11. 15.3の8の確認へ足すこと（`SHR-DEC-162`）: itemが300件を超えるeventを1回共有し、もう1台で参加して、
    全部届くことを見る。終わったら、そのroomを終了して消す。使うevent（利用者の手持ちのもの、または
    確認用に用意したもの）は、始めるときに決める。
12. 2026-12-21の追記: 9から11のとおりに、productionで行った（15.8）。3の文（前の版で作られたroomに
    出る文）は、利用者が見たはずだが、文の報告は受けていない。4、5、6、7は、変わらない（確かめていない、
    または、決まっていない）。残った`sharing-fs-v2`のroomを切り替えの後に終了したのは、`SHR-DEC-163`で
    ある。

### 15.6 test用projectでのrehearsalの計画（2026-12-20。同じ日に実施した。結果は15.7）

計画と、記録の用紙は、`artifacts/sharing-v3-switch-rehearsal-20261220/README.md`にある（手順の表、
見込み、承認が要る操作、確かめないもの）。productionには、触れない。

- 範囲（`SHR-DEC-139`）: 最小（15.3の3から8に当たる操作と、`sharing-fs-v3`の機能の確認）に、終了しない
  まま残った`sharing-fs-v2`のroomの見え方を足す。15.4の戻し方は、通さない。
- 端末（`SHR-DEC-140`）: hostは、開発機のChrome。memberは、USBでつないだAndroidのChrome（別のGoogle
  account）。loginは、利用者が行う。
- 「誰でも」宛て（`SHR-DEC-141`）: 2人で確かめる（申し出て、もう1人が受ける所まで）。
- 切り替え前のclientは、mainの`f624662`（v2）、切り替え後は、作業branchの先頭（v3）。rulesは、
  `rules-cli.mjs`で置く（`deploy-v2`は`origin/main`のもの、`deploy-v3`は作業ツリーのもの。rulesだけ）。
- 確かめること（README の表のA〜F）: v2で共有中の状態を作る（1つは終了し、1つは、わざと残す）。gateを
  閉じ、rules、受け付ける版、clientの順に切り替える。gateを開き、残ったv2のroomの見え方を見る。v3で、
  作成、参加、同期、memberによる追加、受け渡し（渡す、受ける、断る、取り消す、引き受ける、「誰でも」、
  受託アイテム、位置を決める画面、限数の引継ぎ）、診断情報、退出と終了での申し出の削除、別の端末での
  復旧を見る。終わりに、使用量を読み、片付ける。
- 承認が要る操作: test用projectへの、rulesのdeploy（3回）、配信先へのbuildの配置（2回）、最後の文書の
  削除。受付設定の文書の書き換え（3回）と、使用量の読み取りは、利用者が、consoleで行う。

### 15.7 test用projectでのrehearsalの結果（2026-12-20）

2026-12-20の01:15から02:51（日本時間）に、15.6の計画を、test用projectで1回通した。利用者の承認
（「確認を始める」）の後に行った。productionには、触れていない。手順ごとの時刻と結果、見つけた点、
確かめられなかったもの、終わった後の状態は、`artifacts/sharing-v3-switch-rehearsal-20261220/README.md`の
表と「記録」にある。clientは、v2が`f624662`、v3が`0ca7087`である。

通ったもの:

- 切り替えの順（15.3の3から7。gateを閉じる、`sharing-fs-v3`のrules、受け付ける版、clientの配置と更新、
  gateを開く）。gateを閉じている間は、v2のclientでも、v3のclientでも、作成が「共有の受付を、運用側で
  止めています。時間をおいて、もう一度お試しください。」で止まった。受け付ける版を書き換えた後も、
  gateが閉じている間は、v2のclientに出るのは、この文である（「アプリを更新してから」は、出ない）。
- 終了しないまま残った`sharing-fs-v2`のroom（15.5の3）: v3のclientでは、一覧とroomの画面は「共有中」の
  まま、eventを開くと「共有停止中」になり、「このアプリの版では、この共有を扱えません。アプリを更新
  してから、もう一度お試しください。」と出た。eventは、2台とも残った。v3のclientのhostから、「共有を
  終了する」で終了でき、中身も消えた（利用者が、consoleで見た）。memberは、終了の後に「一覧から外す」で
  外せた。
- `sharing-fs-v3`の機能（15.3の8に当たるものと、その先）: 作成、参加、同期、memberによる追加と、自分の
  itemの変更・削除、受け渡し（渡す、受ける、断る、取り消す、引き受けると任せる、「誰でも」）、位置を
  決める画面（スペース一覧のドラッグ、地図の線と番号）、受託アイテムの一覧、限数の引継ぎ、診断情報、
  退出（確認の文、残った人への通知とお知らせ、申し出の削除）、参加し直し、結び付けを外した後の
  取り込み直し、申し出が開いたままの終了。
- clientの更新: 配置の後、再読み込みしてから「保存して更新準備」が出るまでに、hostで15秒ほどかかった
  （1回見た値）。押して、appのtabを閉じ、開き直すと、新しいbuildになった。loginと、端末のeventは、
  残った。

手順（15.3）へ返すこと（案のままである。手順の表は、変えていない）:

- 15.3の2の、開いているroomの`status`の値は、`open`である（`closed`でないもの）。rehearsalでは、
  利用者に、誤って`active`と伝えた。
- 終了したroomは、`sharingRooms`に、`status`が`closed`の文書が1つ残る（中のcollectionは、消える）。
  15.3の9の後始末では、これも削除の対象になる。
- 15.3の6で、端末が新しいbuildになるまでの時間は、端末ごとに違う（上の15秒は、tabを開き直した場合の
  値である。installしたPWAと、tabを開いたままの端末では、確かめていない。15.5の4）。
- 15.3の8の確認で、memberが「アイテム追加」の画面からitemを足すと、appが「1 items added.」という`alert`を出し、OKを押すまで
  画面が止まる（共有より前からある作り。README の「見つけた点」1）。確認のときは、OKを押す。
  - 2026-12-20の追記（その後）: 直した（`SHR-DEC-142`）。既存のeventへの追加は、操作を止めない通知
    「アイテムを1件追加しました。」になり、OKは要らない。新しいeventへの取り込みの後の箱は、残っている（そのままにすると、利用者が決めた。`SHR-DEC-150`）。

確かめられなかったもの（README の「確かめなかったもの」）: 15.4の戻し方、「誰でも」宛ての同時の受け、
追加の枠（50件、300件）、hostによるremove、実際の表での「アイテム更新」、installしたPWA、実際の指での
操作（タッチは、browserのタッチ入力と、scriptで行った）、性能（性能未確認）。

使用量（利用者が、consoleで読んだ。10章）: 始める前は、読取0、書込0、削除0。終わりは、読取746、
書込289、削除182（最後の文書の削除の前。2台、約1時間半、room 3つ）。1日の利用の値ではない
（`SHR-DEC-137`の材料には、ならない）。

終わった後のtest用project: rulesは全拒否。`sharingConfig/runtime`は、3つのgateが`true`、
`protocolVersions`が`["sharing-fs-v3"]`（始める前は`["sharing-fs-v2"]`）。`sharingRooms`、
`sharingInvites`、`sharingUsers`は、CLIで削除した（削除の後のconsoleは、見ていない）。配信先は、v3の
build（期限は2026-12-27）。

### 15.8 productionでの切り替えの結果（2026-12-21）

2026-12-21の18:42から19:51（日本時間）に、15.3の1から8を、production用projectで行った。利用者の指示
（「切り替えを始める」）で始め、各段は、その段の承認または利用者自身の操作で進めた。project ID、
account、接続設定の値、配信先のaddress、roomのID、招待の値は、ここにも、作業の記録にも、書いていない。

行ったこと（時刻は日本時間。「利用者」は、利用者自身が、consoleまたはVercelの画面で行ったもの）:

| 15.3のNo. | 行ったこと                                                                                                         | 誰が   | 時刻          |
| --------- | ------------------------------------------------------------------------------------------------------------------ | ------ | ------------- |
| 1         | 連絡は、無い（productionで共有を使っているのは、利用者だけ。2026-12-20の答え「自分だけ」）                         | -      | -             |
| 2         | 始める前の報告: 使用量は、読取・書込・削除とも0。`status`が`open`のroomは2つ。Vercelの配信は`f624662`              | 利用者 | 18:42の後     |
| 2         | 残った2つのroomは、先に終了せず、切り替えの後に終了する、と利用者が決めた（`SHR-DEC-163`）                         | 利用者 | 同じ          |
| 3         | gateの3つを`false`にした。`protocolVersions`は`sharing-fs-v2`、consoleのproject IDは設定fileと同じ、と報告があった | 利用者 | 18:57ごろ     |
| 4         | 13.4の二回確認の後、利用者の承認（「置く」）で、scriptの`deploy-rules --confirm production`を実行した              | 承認   | 19:00〜19:01  |
| 5、6      | `protocolVersions`を`["sharing-fs-v3"]`へ書き換え、mainの`1259967`をVercelから配信した（報告は「配信した」）       | 利用者 | 19:11ごろまで |
| 7         | gateの3つを`true`にした                                                                                            | 利用者 | 19:20ごろまで |
| 2の続き   | 残った2つの`sharing-fs-v2`のroomを、`sharing-fs-v3`のclientから終了した（報告は「終了できた」）                    | 利用者 | 同じ          |
| 8         | 2台で通す確認（下の表）。利用者の指示で、PCのChromeと、USBでつないだAndroidのChromeを、作業者が操作した            | 作業者 | 19:23〜19:51  |

- 4の中身: 置いたのは、rulesだけである（688行。SHA-256は`a621be98…`で、mainの`1259967`のrulesと同じ。
  index定義は、置き直していない）。scriptを動かした作業ツリーは、mainに記録のcommitを1つ足したもの
  （`bd346b7`。docsだけ）で、追跡しているfileに未commitの変更は無かった。CLIは「Deploy complete」と表示した
  （32.8秒）。
- 5と6で頼んだ確認（consoleのrulesの表示が688行で3行目が`sharing-fs-v3`であること、gateを閉じている間は
  作成が止まること、端末の更新）と、残ったroomに出た文は、細部の報告を受けていない。2台のbuildが
  `1259967`であることは、作業者が、pageの`event-shopping-planner-source-sha`で見た。Androidの診断情報は、
  「アプリの版: `1259967…`」「protocol: sharing-fs-v3」だった。

8の確認（確認用に作ったevent「本番切り替え確認用（小）」60件と、「本番切り替え確認用（350件）」350件を、
「JSONバックアップ復元」の「別名で復元」で、PCへ足して使った。利用者の実際のeventには、触れていない。
host（PC）のニックネームは「ほすと」、member（Android）は「げすと」。2台は、利用者の別々のaccountで、
はじめからlogin済みだった）:

| No. | 確かめたこと                  | 結果                                                                                                                                                                                                                                                            | 時刻      |
| --- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| 1   | 作成（60件）                  | 通過。作成の画面は「60件（上限600件）」。約8秒で「共有中です。」                                                                                                                                                                                                | 19:25     |
| 2   | 参加と取り込み                | 通過。招待のURLをAndroidで開き、参加、新しいeventとして取り込み。2台とも「2人（上限5人）」                                                                                                                                                                      | 19:27〜28 |
| 3   | 同期                          | 通過。PCで1件を「購入済」にすると、Androidのcardに「購入記録を最後に変えたのはほすとさん」、お知らせに「…を「購入済」にしました。」                                                                                                                             | 19:29〜30 |
| 4   | memberによる追加              | 通過。Androidで1件足すと、緑の通知「アイテムを1件追加しました。」が出て、OKの箱は出なかった（`SHR-DEC-142`）。PCにitemと、お知らせ「げすとさんが「…」を追加しました。」                                                                                         | 19:32〜33 |
| 5   | 受け渡し（渡す、受ける）      | 通過。PCの長押しのmenu「メンバーへ渡す」から、げすとさんへ申し出た。Androidに通知とpanelの「受ける」「断る」。受けると、位置を決める画面が開いた。PCでは実行リストから外れ、お知らせ2件（「…を渡したので…外しました。」「…を受けました。」）                    | 19:34〜35 |
| 6-a | 位置を決める（スペース一覧）  | 通過。行の下半分を押すと、その後ろが「▶ ここへ入れる」になり、「この位置に決める」で決まった。「…の位置を決めました。」は、一覧の下に出た                                                                                                                       | 19:36〜37 |
| 6-b | 位置を決める（地図）          | 通過。順路に、受け取ったitemが番号つきで入り、紫の破線の枠が付いた。番号を押すと「3番（東B-02a）の前と後の、どちらへ入れますか？」が地図の下に出て（地図の上の端は動かなかった）、「後へ」で、線と番号が描き直された                                            | 19:37〜39 |
| 7   | お知らせを1件にまとめる       | 通過。PCで同じitemを「購入済」「売切」「欠席」と続けて変えると、Androidのお知らせは「…を「欠席」にしました。」の1件だけだった（`SHR-DEC-146`）                                                                                                                  | 19:40     |
| 8   | 限数の購入数の文              | 通過。数量3のitemを限数（2/3）にし、1/3へ変えると、Androidに「…の購入数を 1/3 に変更しました。」（`SHR-DEC-145`） 19:41〜42                                                                                                                                     |
| 9   | 終了と、一覧から外す          | 通過。PCで「共有を終了する」。Androidは「共有停止中」になり、panelに「この共有ルームは終了しています。…」。roomの画面の「一覧から外す」の確認は「この共有ルームを、このアカウントの共有ルームの一覧から外します。…」、buttonも「一覧から外す」（`SHR-DEC-148`） | 19:43〜44 |
| 10  | 350件のevent（`SHR-DEC-162`） | 通過。作成の画面は「350件（上限600件）」。約5秒で「共有中です。」。Androidで参加し、取り込みの確認に350行、取り込みの後は1日目175件・2日目175件で「同期済み」。PCの変更1件が届いた。終了し、Androidの一覧から外した                                             | 19:45〜50 |

見た点（直すかどうかは、決めていない）:

- 5で受けた直後、Androidのお知らせに「「…」は、ほすとさんの実行リストにも入っています。」が1件残った。
  PCでは、そのitemは実行リストから外れていた（渡した側の端末が外す前の状態を、受けた側が1度見たもの、と
  見ている。codeでは確かめていない）。

確かめていないこと:

- consoleのrulesの表示と、残った`sharing-fs-v2`のroomに出た文（利用者の報告は、「配信した」「終了できた」
  だけである）。
- 15.4の戻し方（通していない）。600件ちょうど、601件、追加の枠（50件）、「誰でも」宛ての同時の受け、
  断る・取り消す・引き受ける・任せる、退出、hostによるremove、受託アイテムの一覧（productionでは、
  通していない。emulatorの試験と、15.7のrehearsalの結果だけである）。
- 実際の指での操作（Androidのtouchは、browserのtouch入力で行い、一部のbuttonは、scriptで押した）。
  installしたPWA。tabを開いたままの端末の更新。
- 共有中の操作の時間（測る試験が無い）。性能は、15.5の8のとおりで、この確認では測っていない。

残り（記録の時点で、まだ行っていない）:

- 15.3の9（後始末）: `sharingRooms`に、`status`が`closed`の文書が残っている見込みである（残っていた
  `sharing-fs-v2`のroom 2つと、確認用のroom 2つ）。利用者が、consoleで、11章の手順で削除する。確認用の
  eventは、2台の端末に残っている（PCに2つ、Androidに2つ。消す前に、利用者に尋ねる）。
  - 2026-12-21の追記（20:04）: 利用者の答え（「消す」）で、確認用のevent 2つを、PCとAndroidから削除した
    （作業者が操作した。削除の確認の箱には、この2つのeventの名前のときだけ、はいと答えた）。削除の後、
    PCのeventは5つ、Androidのeventは2つで、どれも利用者の実際のeventである。consoleの文書の削除は、
    残っている。
- 15.3の10（使用量）: 切り替えの後の値は、まだ読んでいない。最終確認時刻を書く間隔（`SHR-DEC-137`）は、
  利用のある日の値を見てから決める。
  - 2026-12-21の追記（20:00ごろ。確認が終わった約10分後）: 利用者が、consoleの使用量の画面を読んだ。
    読取50、書込4、削除は表示なし（画像での報告。表示の期間は、画像からは分からない）。
  - この値は、確認で行った読み書きを、まだ含んでいない、と見ている（確かめていない）。確認では、60件と
    350件のroomを作って終了したので、itemの文書だけで、書込も削除も400件を超えるはずである（15.7の
    rehearsalは、room 3つで、読取746、書込289、削除182だった）。画面の集計が遅れているか、表示の期間が
    違う見込みである。確認の分を含む値は、時間をおいて（翌日など）、利用者が読み直す。
  - 無料枠（1日に、読取50,000、書込20,000、削除20,000）に対しては、どちらの値でも、小さい。

## 16. `sharing-fs-v4`への切り替え（案。2026-12-23）

中断したmemberのrouteの引き継ぎ（要件4.16）は、server契約を`sharing-fs-v4`にする
（[protocol](./sharing-feature-protocol.md)の冒頭）。この章は、案であり、ここに書いた手順は、どれも
実行していない。rulesもclientも、まだ`sharing-fs-v3`のままである（2026-12-23）。

2026-12-24の追記: 実装が済み、mainへ入った（PR `#52`。mainは`bc22e98`）。上の「rulesもclientも、まだ
`sharing-fs-v3`のままである」は、repositoryについては、この追記より前の状態である。productionは、今も
`sharing-fs-v3`のはずである（15.8の後に変えた記録は、無い。開発機からは、見ていない）。今の状態に
合わせた手順の案を、16.6から16.9に書いた。16.2から16.5と食い違う所は、16.6から16.9を優先する。16.6から
16.9の手順も、どれも実行していない。

### 16.1 前提と、決まっていること

- productionは、`sharing-fs-v3`で動いている（15.8）。
- 切り替えの手順は、15章（`sharing-fs-v2`から`sharing-fs-v3`へ）の手順を元にする。時期は、実装と確認が
  終わった後に、共有を使っていない時を、利用者が決める（`SHR-DEC-205`）。
- 公開は、引き継ぎの全部（距離の計算まで）がそろってから、1回で行う（`SHR-DEC-224`）。
- 15章の、その回だけの決定（test用projectで先に通さない`SHR-DEC-161`、残ったroomを切り替えの後に終了する
  `SHR-DEC-163`）を、今回も同じにするかは、切り替えの時に、利用者が決める。

### 16.2 何が変わるか（`sharing-fs-v3`から）

- rules: 中断の印の文書（`pauses`）のmatchを足す。申し出の文書（`handoffs`）に、`kind`の値`takeover`と、
  field `holderKept`を足し、遷移を広げる（protocol 3.13、3.14、4.6）。index定義は、変えない見込みである
  （段1で確かめる）。
- 古いclient（`sharing-fs-v3`）: `protocolVersions`から外れるので、共有が止まり、appの更新を求められる。
- 開いている`sharing-fs-v3`のroom: 切り替えの後、新しいclientからは、続けられない（読めるが、書けない。
  申し出の文書に`holderKept`が無いので、申し出の更新も通らない）。roomは、移行しない。
- 端末: 共有専用のdatabaseに、尋ねた記録の控えを足す（設計20.7）。databaseのversionを上げるかどうかは、
  段3で決める。

### 16.3 手順（案）

15.3の表と同じ順で行う。違う所だけを書く。

- 0-3: production用のscript（15.3の追記）を、`sharing-fs-v4`のrulesを置く形へ改める（比べるcommit、3行目の
  版、あるべきmatchの名前に、`pauses`を足す）。戻し用に、`sharing-fs-v3`のrules（15.8で置いたもの。688行、
  SHA-256が`a621be98`で始まる）を置くcommandを足す。
- 4: `sharing-fs-v4`のrulesを置く。5: `protocolVersions`を、`["sharing-fs-v4"]`にする。
- 8の確認に、足すもの: 中断の印を付ける・外す、引き継ぐ（方式AとB）、もう1台の通知と「取得済み」、
  本人が戻ったときの確認、「まとめて返す」。
- 9の注意: `sharing-fs-v4`のroomには、中断の印の文書（`pauses`）がある。終了の途中で止まったroomには、
  残ることがある（11章の「consoleでの削除の手順」に、`pauses`を足す）。

### 16.4 戻し方

15.4と同じ考え方である。

- rulesを置く前: 何も変わっていない。
- rulesを置いてから、gateを開くまで: `sharing-fs-v3`のrulesを置き直し、`protocolVersions`を
  `["sharing-fs-v3"]`へ戻し、直前のclientを配信し直してから、gateを開く。
- gateを開いた後（v4のroomが作られた後）: v3のrulesは、`holderKept`を持つ申し出の文書の更新を拒否し、
  中断の印の文書は、読み書きとも通さない。戻す前に、gateを閉じ、v4のroomを終了してもらう。
- どの場合も、outboxと端末のeventは消さない（7.2）。

### 16.5 決まっていない点と、確かめていないこと

- 切り替えの日時（利用者が決める）。test用projectで、先に通すかどうか（利用者が決める）。
- `sharing-fs-v4`のrulesは、まだ書いていない。emulatorでも、実際のFirestoreでも、確かめていない。
- 読み書きの回数（中断の印の監視、引き継ぎの記録のbatch）は、測っていない。段8で、emulatorで測り、
  8.6へ足す。

### 16.6 今の状態と、確かめた値（2026-12-24）

repositoryの値は、mainの`bc22e98`の作業ツリーで、sourceを読み、計算して確かめた。productionと
test用projectは、見ていない（前の記録のまま、と見ている）。

- main: 先頭は`bc22e98`（PR `#52`。2026-12-24）。rulesもclientも、`sharing-fs-v4`である。
- rules（`firebase/firestore.rules`）: 794行（改行の数。15.3のscriptと同じ数え方）、SHA-256は
  `aa7ece51…`、3行目は`sharing-fs-v4`。最後に変えたcommitは、`c340115`である。`pauses`のmatchが加わり、
  `handoffs`に、`takeover`と`holderKept`が加わった。同じ方法で計算した`1259967`のrulesは、688行、
  `a621be98…`で、15.8の記録と合う。emulatorの試験（`npm run test:sharing-rules`）は、409件が通っている
  （commit `13daf07`。検証計画6.2g）。
- index定義（`firebase/firestore.indexes.json`）: 変えていない（`19abf29`と同じ。SHA-256は`3819673e…`で、
  14.6と同じ）。置き直さない。
- 端末: 共有専用のdatabaseのversionは、上げていない（`src/features/sharing/data/sharingDb.ts`の
  `SHARING_DB_VERSION`は、1のまま）。16.2の「段3で決める」は、これで済んだ。
- CLI: `package.json`が固定する`firebase-tools`は、15.39.0である。
- 版が合わないときの動き（codeを読んだだけである。`sharing-fs-v4`では、実機で確かめていない）:
  - `protocolVersions`に`sharing-fs-v4`が無い間、`sharing-fs-v4`のclientは、作成と参加を
    `protocol_mismatch`で断り、同期も始めない（`roomService.ts`、`sharingSync.ts`）。
  - `sharing-fs-v4`のclientは、`sharing-fs-v3`のroomを追わない。`SHR-DEC-143`の文（「この共有ルームは、
    前の版のアプリで作られたため、いまのアプリでは続けられません。…」）を示す見込みである。
- production（15.8の記録のまま、と見ている）: rulesは`sharing-fs-v3`（`a621be98…`）、配信中のclientは
  `1259967`、受け付ける版は`sharing-fs-v3`。gateの今の値と、開いているroomの数は、分からない。
- test用project（15.7の終わりの状態のままなら）: rulesは全拒否。受付設定は、3つのgateが`true`で、
  受け付ける版は`sharing-fs-v3`。配信先は、`sharing-fs-v3`のbuild（期限は2026-12-27）。
- 15章のときと違う点: 今回は、切り替えより先に、mainが`sharing-fs-v4`になった。下の16.7の4と5より前に、
  mainをproductionへ配信すると、clientと、受け付ける版・rulesが合わず、共有が止まる（上の「版が
  合わないときの動き」）。共有と関係の無い修正だけを、mainから先に配信することも、できない。
  切り替えまで、productionの配信は、`1259967`のままにする。
- 16.7の6の配信で、一緒にproductionへ出る、引き継ぎのほかの変更（PR `#52`の説明の「引き継ぎのほかに
  入っているもの」）: member全員の回る順を地図に出す表示、後回しと遅参の回る順（設定で切り替えられる。
  共有していないeventでも変わる）、地図モードでの挿入の尋ね方、footerの「すべて表示」、スマートフォンの
  幅でのスペースの見出し。

### 16.7 手順（案。2026-12-24）

15.3と同じ形である。「承認」は、1件ずつ、利用者の承認が要る。「利用者」は、利用者自身の操作が要る。
project ID、account、接続設定の値、配信先のaddress、roomのID、招待の値は、本書とrepositoryへ書かない。

| No. | 作業                                                                                                                                                | 区分           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 0-1 | test用projectで、先に通す（行うかどうかは、決まっていない。16.9の2）                                                                                | 承認と、利用者 |
| 0-2 | mainへ入れる（済んだ。PR `#52`、`bc22e98`）                                                                                                         | -              |
| 0-3 | production用のscriptを作り、手元で`check`を流す（下の注。productionへは、つながない）                                                               | 手元           |
| 1   | 連絡: 共有を使っているのが利用者だけなら、無い（15.8と同じ）。ほかにいれば、日時と、共有中のroomを、作った人が先に終了することを伝える              | 利用者         |
| 2   | 始める前の確認: 使用量、`status`が`open`で期限内のroomの数、Vercelで配信中のcommit（`1259967`のはず）、gateの今の値                                 | 利用者         |
| 3   | gateを閉じる: `sharingConfig/runtime`の3つを`false`にする（`reason`に、切り替えであることを書く）                                                   | 利用者         |
| 4   | rulesのdeploy: 13.4の「deployの前の確認」（二回確認）を行い、scriptの`deploy-rules --confirm production`で、`sharing-fs-v4`のrulesを置く            | 承認           |
| 5   | 受け付ける版の書き換え: `protocolVersions`を、`["sharing-fs-v4"]`にする（gateは閉じたまま）                                                         | 利用者         |
| 6   | clientの配信: mainのcommit（`bc22e98`か、その時のmainの先頭）を、Vercelから手動で配信する。端末の診断情報で、アプリの版と、protocolの表示を確かめる | 承認と、利用者 |
| 7   | gateを開く（13.6の順）                                                                                                                              | 利用者         |
| 8   | 確認: 下の注の項目を、実際のaccountで、1回だけ通す                                                                                                  | 承認と、利用者 |
| 9   | 後始末: 残った`sharing-fs-v3`のroomと、確認に使ったroomの残りを、11章の「consoleでの削除の手順」で削除する                                          | 利用者         |
| 10  | 使用量を読み、記録する（10章）                                                                                                                      | 利用者         |

- 0-3の注: 新しいscriptとして作る（例: `artifacts/sharing-v4-switch-production-<日付>/production-v4-cli.mjs`）。
  `sharing-fs-v3`のscript（`artifacts/sharing-v3-switch-production-20261220/production-v3-cli.mjs`）は、15.8の
  記録が指しているので、書き換えない。制限は、同じにする（project IDは、production用の設定fileからだけ
  読む。test用と同じなら止まる。文書を消すcommandは無い。project ID、projectの番号、accountは、出力から
  伏せる。どのdeployも、`--confirm production`を付けないと止まる）。
  - `deploy-rules`が進む条件: 追跡しているfileに未commitの変更が無い。rules、index定義、`firebase.json`が
    `c340115`と同じ。index定義が`19abf29`と同じ。rulesの3行目が`sharing-fs-v4`。`hostState`、`handoffs`、
    `pauses`のmatchと、`addedItemIds`、`createdByUid`、`holderKept`がある。CLIが、固定の版と同じ。
    **追記（2026-12-24）**: rulesをもう1度変えたので、比べるcommitを`b91a3cb`へ変え、`heldFromUid`と
    `holderContentUpdate`があることを、条件に足した（16.12）。
  - 置くのは、rulesだけである（index定義は、変えていないので、置き直さない。15.8と同じ）。
  - 戻し用のcommand: `deploy-v3-rules`（`1259967`のrules。3行目が`sharing-fs-v3`で、SHA-256が`a621be98`で
    始まるときだけ進む）と、`deploy-deny-all`。
- 2の注意: 開いている`sharing-fs-v3`のroomは、切り替えの後は続けられない（16.2）。先に終了するか、
  切り替えの後に終了するかは、決まっていない（16.9の3）。`sharing-fs-v4`のclientのhostから、
  `sharing-fs-v3`のroomを終了できるかどうかは、この案を書くときには、確かめていない（15.7では、
  `sharing-fs-v3`のclientから、`sharing-fs-v2`のroomを終了できた）。
- 6の注意: 15.3の6と同じである（gateを閉じたまま、loginと、作成が「共有の受付を、運用側で止めています」で
  止まることを確かめる。appの更新は、「保存して更新準備」を押し、そのappのtabとwindowをすべて閉じてから、
  開き直す）。診断情報は、「protocol: sharing-fs-v4」になる見込みである。
- 8の確認の項目（2台で通せる。hostはPC、memberはAndroid。15.8と同じ組み合わせ）:
  1. 前からある動き: 作成、参加と取り込み、同期、memberによる追加、受け渡し（渡す、受ける、位置を決める）。
  2. 中断の印: 本人が付けて、外す。ほかのmemberが付けると、本人に、カードとお知らせが出て、「中断を外す」で
     外せる。
  3. 印の表示: 同期のpanelのmember欄、一覧の行、地図のセル（斜めの線）、同期のアイコン。
  4. 引き継ぐ: ホールを選ぶ。入れ方は、「自分の順を保つ」と「並べ直す」を、1回ずつ。引き継がれた側の端末の、
     「引継済」の印と通知。
  5. 返す: 1件を返す。「まとめて返す」。引き継いだitemを実行リストから外したときの確認。
  6. 本人が戻ったとき: 確認の画面（「全部残す」または「全部外す」）と、印を外す操作。
  7. 終了: 印と、引き継ぎの記録が残ったまま、hostが終了する。終了の後、consoleで、そのroomの`pauses`と
     `handoffs`が残っていないことを見る。
  8. 100件の引き継ぎ（入れるかどうかは、決まっていない。16.9の4）。
  - 通さない案のもの: 2人が同時に同じitemを引き継ぐ場合（3台目のaccountが要る）、100件を超える引き継ぎ、
    hostの中断、remove、退出。emulatorの試験と、2つのbrowserの試験の結果だけになる。
- 8は、productionへ、確認用のroomの文書を書く。確認用のeventは、15.8と同じく、用意したものを「別名で復元」で
  足して使い、利用者の実際のeventには触れない。終わったら、roomを終了し、残りを9で消す。
- 9の注意: `sharing-fs-v4`のroomには、中断の印の文書（`pauses`）がある（11章の手順の3に、足した）。
- 10の注意: `sharing-fs-v4`で足した読み書き（中断の印の監視、引き継ぎの記録のbatch）の回数は、8.6へ
  足されていない。測った記録は、この案を書くときには、見つけていない。

### 16.8 戻し方（2026-12-24）

16.4のとおりである。値と、足すことだけを書く。

- 戻し用のrulesは、`1259967`のもの（688行、SHA-256は`a621be98…`。15.8で置いたもの）である。
- 直前のclientは、Vercelの画面で、直前のdeployment（`1259967`）へ戻す。
- 端末: `sharing-fs-v3`のclientへ戻した端末には、`sharing-fs-v4`のclientが足した控え（共有専用のdatabaseの、
  尋ねた記録。`localStorage`の、入れ方の選択と、後回しと遅参の回る順の設定）が残る。`sharing-fs-v3`の
  clientが、それを持った端末で起動することは、確かめていない（databaseのversionは、同じである）。
- この戻し方を、test用projectでも、productionでも、通すかどうかは、決まっていない（16.9の5。15章では、
  通さなかった。`SHR-DEC-139`）。

### 16.9 決まっていない点と、確かめていないこと（2026-12-24）

決まっていない点（利用者が決める）:

1. 切り替えの日時（共有を使っていない時。`SHR-DEC-205`）。
2. test用projectで、先に通すかどうか（`SHR-DEC-161`を、今回も同じにするか）。案: 通す。理由は、
   `sharing-fs-v4`のrulesと、引き継ぎの動きを、実際のFirestoreでは、1度も動かしていないためである
   （確かめたのは、emulatorと、手元のbrowserだけである）。15章のときは、2026-12-20に、rehearsalを1回
   通してから、productionで行った。通す場合は、test用projectへの、rulesのdeploy、配信先へのbuildの配置、
   最後の文書の削除に、承認が要る。受付設定の書き換えは、利用者が、consoleで行う（15.6と同じ）。
3. 開いている`sharing-fs-v3`のroomを、先に終了するか、切り替えの後に終了するか（`SHR-DEC-163`を、今回も
   同じにするか）。案: 先に終了する。理由は、`sharing-fs-v4`のclientからの終了を、確かめていないためで
   ある（16.7の2の注意）。
4. 16.7の8の確認に、100件の引き継ぎを入れるかどうか。rulesが、実際のFirestoreの制約（1回の書込で
   参照できる文書の数）に収まることは、emulatorでしか見ていない（設計20.11）。入れる場合は、100件以上を
   実行リストに持つ確認用のeventを用意する。test用projectで先に通すなら、そこで見る案もある。
5. 戻し方（16.8）を、通すかどうか。案: 通さない（15章と同じ）。
6. 0-3のscriptを、いつ作るか（手元の作業で、productionへは、つながない）。

確かめていないこと:

- `sharing-fs-v4`のrulesとclientの、実際のserverと、実際の端末での動き（全部）。
- `sharing-fs-v4`のclientからの、`sharing-fs-v3`のroomの見え方と、終了。
- Service Workerの更新で、`sharing-fs-v3`のbuildが端末に残る時間（15.5の4と同じ。tabを開いたままの端末と、
  installしたPWAでは、確かめていない）。
- 読み書きの回数と、無料枠に対する割合（16.7の10の注意）。
- 共有中の操作の時間（測る試験が無い）。性能4群は、`short`（各5回）で合格している（commit `13daf07`。
  `docs/sharing-feature-route-takeover-plan-20261222.md`の12章）。`completion`（各10回）では、測っていない。

2026-12-24の追記: 上の1から6は、同じ日に、利用者が決めた（16.10）。

### 16.10 決定（2026-12-24）と、test用projectで100件の引き継ぎを見る手順（案）

16.9の1から6と、確認の操作を行う人を、利用者が決めた（要件8.1の`SHR-DEC-249`〜`255`）。

| 点                                        | 決定                                                                                                    | 番号          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------- |
| test用projectで、切り替えの順を先に通すか | 通さない。切り替えの順と、引き継ぎの確認は、productionの確認（16.7の8）で、はじめて実際のserverで動かす | `SHR-DEC-249` |
| 100件の引き継ぎを、実際のserverで見るか   | test用projectで、100件の引き継ぎだけを、1回見る。productionの切り替えの前に行う                         | `SHR-DEC-250` |
| 開いている`sharing-fs-v3`のroom           | 切り替えの前に、作成した人が、今のclientから終了する（`SHR-DEC-163`は、今回は使わない）                 | `SHR-DEC-251` |
| 戻し方（16.8）を、通すか                  | 通さない。確かめていないこととして残す                                                                  | `SHR-DEC-252` |
| 切り替えを始める時                        | 準備が済んでも、始めない。利用者の「始める」の指示で始める。それまで、mainは、productionへ配信しない    | `SHR-DEC-253` |
| production用のscriptを作る時              | 決めた日に作り、手元で`check`と、止まるべき場合を試す                                                   | `SHR-DEC-254` |
| productionの確認（16.7の8）の操作を行う人 | 作業者が、PCのChromeと、USBでつないだAndroidのChromeを操作する。loginは、利用者が済ませておく           | `SHR-DEC-255` |

決定で、16.7の手順が変わる所:

- 0-1は、切り替えの順を通すrehearsalではなく、下の「100件の引き継ぎを見る手順」になる。
- 2に、「開いている`sharing-fs-v3`のroomを、作成した人が、今のclientから終了する」を足す。3（gateを閉じる）は、
  終了の後に行う。16.7の9の後始末で消す`sharing-fs-v3`のroomは、`status`が`closed`のものだけになる見込みで
  ある。
- 8の確認の項目の8（100件の引き継ぎ）は、productionでは行わない。
- 8は、作業者が2台を操作する。確認用のeventを、「JSONバックアップ復元」の「別名で復元」で足して使う。
- 0-3（`SHR-DEC-254`）: production用のscriptを作った
  （`artifacts/sharing-v4-switch-production-20261224/production-v4-cli.mjs`）。条件と、戻し用のcommandは、
  16.7の0-3の注のとおりである。比べるcommitは`c340115`。戻し用は`2478fdd`のrulesで、`1259967`のrulesと
  同じものである。注に無い条件を、1つ足した（rulesに、`takeover`の語があること）。
  - 手元で試したこと: `check`は、rulesが794行でSHA-256が`aa7ece51…`、戻し先が688行で`a621be98…`、index定義が
    `3819673e…`、CLIが固定の版と同じ、と表示した。妨げは、1つだけ出た（追跡しているfileに、未commitの
    変更がある。この記録を書いている途中の、文書の変更である）。commitの後の`check`は、この記録の時点では、
    流していない（16.7の4で、置く前に、もう一度流れる）。**追記（同じ日）**: commit（`338b166`）の後に`check`を
    流し、妨げは無かった（表示した値は、上と同じ）。`--confirm`の無い`deploy-rules`と`deploy-deny-all`、
    `--confirm`の値が違う`deploy-v3-rules`は、CLIを呼ぶ前に止まった。productionへは、つないでいない
    （`whoami`と、3つのdeployは、実行していない）。

test用projectで、100件の引き継ぎを見る手順（案。1つも実行していない）:

| No. | 作業                                                                                                                   | 区分          |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ------------- |
| T-0 | 確認用のeventを用意する（1日の実行リストに、未購入のitemを100件以上持つもの。利用者の実際のeventは、使わない）         | 手元          |
| T-1 | test用projectの今の状態を見る（rulesは全拒否、受付設定、配信先のbuildと期限。15.7の終わりの状態のはず）                | 利用者        |
| T-2 | test用projectへ、`sharing-fs-v4`のrulesを置く（15.6の`rules-cli.mjs`と同じ方法。rulesだけ）                            | 承認          |
| T-3 | 受付設定の`protocolVersions`を、`["sharing-fs-v4"]`にする（3つのgateは`true`）                                         | 利用者        |
| T-4 | 配信先（test用projectのFirebase Hostingのpreview channel）へ、mainのcommitを、test用の設定でbuildして置く              | 承認          |
| T-5 | 2台（PCのChromeと、AndroidのChrome。別々のaccount）で、roomを作り、参加する。100件を持つ人に、その日の中断の印を付ける | 作業者        |
| T-6 | もう1人が、引き継ぐ画面で「全部（100件）」を選び、確定する。入った件数、出た文、相手の端末の「引継済」を記録する       | 作業者        |
| T-7 | 片付け: roomを終了する。残った文書を削除する。rulesを、全拒否へ戻す                                                    | 承認（各1件） |
| T-8 | 使用量を読み、記録する                                                                                                 | 利用者        |

- 見ること: 100件の記録を1回で書くbatchが、実際のFirestoreで通るか（設計20.11の、rulesの制約）。あわせて、
  `sharing-fs-v4`のrulesが、実際のprojectへ置けること（構文と、置くときの検査）が分かる。
- 断られたとき: 出た文と、browserのconsoleのerrorを記録し、productionの切り替えは、始めない。直し方
  （1回に書く件数を減らす、など）は、その後に決める。
- 見ないこと: 切り替えの順（gateを閉じる、版を書き換える）、`sharing-fs-v3`のroomの見え方、16.7の8の、ほかの
  項目。これらは、productionで、はじめて行う（`SHR-DEC-249`）。
- T-5の、100件を持つ人は、hostにする案である（確認用のeventを足した端末が、はじめから100件を実行リストに
  持つため。memberは、参加して取り込んだ後、自分の実行リストは空である）。hostに印を付けるのは、host本人でも、
  memberでもよい。
- T-2とT-4に使う道具は、行うときに、15.6のもの（`artifacts/sharing-v3-switch-rehearsal-20261220/`）を元に
  用意する。project ID、account、接続設定の値、配信先のaddressは、本書とrepositoryへ書かない。
- 承認が要る操作: T-2、T-4、T-7の文書の削除と、全拒否のrulesのdeploy。受付設定の書き換え（T-3）と、使用量の
  読み取り（T-8）は、利用者が、consoleで行う。

### 16.11 100件の引き継ぎを見る準備の記録（2026-12-24。手元だけ）

16.10のT-0と、T-2・T-4に使う道具を、用意した。**test用projectとproductionには、つないでいない**（T-1から
T-8は、1つも実行していない）。計画と、記録の用紙は、
`artifacts/sharing-v4-takeover-100-check-20261224/README.md`にある。手順は、そこで、T-5をT-5aからT-5dへ、
T-6をT-6aからT-6cへ、T-7をT-7aからT-7cへ分けた。

- T-0（確認用のevent）: `make-event.mjs`（上のfolder）が、作り物のevent「引き継ぎ100件確認用」のbackupを
  作る。1日目だけで、120件（6つのblockに20件ずつ。館は1つ。全部、未購入）。復元した端末の、1日目の実行
  リストに、はじめの100件が入る。出力のJSONは、commitしない（作り直せる）。
- T-2の道具: `rules-cli.mjs`（上のfolder）。15.6のものを元にした、新しいfileである（元のfileは、書き換えて
  いない）。`check`と`deploy-v4`だけを持つ。置く前に、production用のscript（16.10の0-3）と同じ条件を調べる。
  接続設定のproject IDが、production用のfileのものと同じなら、止まる。`check`は、妨げ無しで終わった（794行、
  SHA-256の先頭は`aa7ece51e102`）。`deploy-v4`は、実行していない。
- T-4のbuild: `D:\esp-v4-t100`（`bc22e98`の一時作業ツリー）で、test用projectの接続設定と
  `VITE_SHARING_ENABLED=true`を使って、`npm run build:release-a`で作った（終了codeは0）。`dist`の中には、
  test用のproject IDを含むfileが1つあり、production用のproject IDを含むfileは無い。protocolの名前は、
  `sharing-fs-v4`だけである。emulatorへつなぐchunkは無い。置く道具は、前からある`hosting-cli.mjs`
  （`artifacts/sharing-m3-https-check-20261212/`）を、そのまま使う。buildは、まだ、どこにも置いていない。
- T-7の道具: 前からある`project-cli.mjs`（`artifacts/sharing-m2-real-check-20261211/`）の`deploy-deny-all`と
  `delete`を、そのまま使う。
- 手元の通し（emulator。headlessのbrowser2つ。作り物のaccount）: 確認用のeventを復元して共有し、もう1人が
  参加して取り込み、hostを1日目の中断にして、100件を1回で引き継いだ。中断の確認は「…この日の残りは、
  100件です。」、引き継ぐ画面は「選択中 100件」、回る順は0.3秒で出て、確定から0.9秒で「ほすとさんの残り
  100件を引き継ぎ、あなたの実行リストへ入れました。」と出た。emulatorの中の`handoffs`は、`takeover`で
  `accepted`のものが100だった。**これは、emulatorでの結果で、実際のFirestoreで通ることの証拠には、ならない**
  （それを見るのが、T-6である）。
- 手元の通しで気づいた点（直していない）: 中断にされた人の端末が、そのままつながっていると、確認
  「引き継がれたアイテム」の上に、中断のカードと通知が重なる（1280×900と、390×844の、2つの幅で見た）。
  通知が出ている数秒の間は、確認の見出しが隠れる。通知が消えた後も、カードが、閉じるまで残り、説明の文の
  2行目と、「…が引き継いだもの（100件）」の行と、一覧のはじめの2件ほどを隠す（見出しと、下の3つのボタンは、
  見える）。カードの「閉じる」を押すと、全部が見える。直すかどうかは、決めていない。
  - **追記（同じ日）**: 直した（`SHR-DEC-256`。設計20.12の`SHR-DEC-235`の項）。戻った人への3つの確認の
    どれかが開いている間は、カードを出さない。確認を閉じた後、印がまだ付いていれば、カードが出る。
    数秒で消える通知は、変えていない。手元の通し（emulator）を流し直して、確認が開いている間はカードが
    無いこと（1280×900と390×844）、「後で決める」で閉じるとカードが出ることを見た。この直しは、T-4の
    build（`bc22e98`）には入っていない。100件の引き継ぎの書込には、関係しない（clientの表示だけの
    変更で、rulesと、serverへ書く内容は、変えていない）。
  - 流した検査（未commitの作業ツリー）: 型、`npx eslint src tests`、`verify:architecture`、共有の画面
    （jsdom）の試験（28 files、690件）、文字コードは、通った。`test:sharing-browser`の全体は、2回流した。
    1回目は、50件のうち2件が落ちた（`sharing-limited-carry`の1件は、roomを作る所の時間切れ。
    `sharing-takeover-return`は、返された分を入れ直した通知を見る行で、別の通知が出ていた）。2回目は、
    50件とも通った。`sharing-takeover-return`は、ほかに25回流した。直した後は、18回のうち1回落ち（同じ行）、
    直す前（`42c85d6`）は、7回とも通った。落ちた2回は、どちらも、`sharing-limited-carry`に続けて流した
    回で、ふだん15秒ほどの試験に、40秒かかっていた。単独では、直した後の14回とも通った。落ちる行は、
    dataの層の通知を見る所で、今回変えた表示の部品は通らないが、直しと無関係だとは、確かめきれて
    いない（落ちたときの画面の記録は、残っていない）。原因は、調べない（利用者の判断。同じ日）。
- 次に要るもの: T-1（利用者が、consoleで、test用projectの今の状態と使用量を見る）。その後、T-2（rulesの
  deploy）の承認。
  - **追記（同じ日）**: rulesが変わったので、T-1より先に、16.12の作り直しが要る。

### 16.12 rulesを変えた後の、準備の作り直し（2026-12-24。手元だけ）

切り替えの前に、`sharing-fs-v4`のrulesを、もう1度変えた（itemを持っている人による内容の変更。要件8.1の
`SHR-DEC-262`、`264`〜`268`。設計20.13、protocol 3.5）。productionは`sharing-fs-v3`のままで、
`sharing-fs-v4`のrulesは、まだ、どこにも置いていないので、版の名前は変えていない。**test用projectと
productionには、つないでいない。**

変わった値（未commitの作業ツリーで、16.6と同じ方法で計算した）:

- rules（`firebase/firestore.rules`）: 819行、SHA-256は`af9c2afd…`、3行目は`sharing-fs-v4`のまま。
  itemの文書の任意のkey `heldFromUid`と、`holderContentUpdate()`が加わった。16.6の値（794行、
  `aa7ece51…`、最後に変えたcommitは`c340115`）は、変える前のものである。
- index定義、`firebase.json`、共有専用のdatabaseのversion、CLIの版: 変えていない。
- emulatorの試験（`npm run test:sharing-rules`）: 429件が通った（変える前は409件。足したのは、
  `firebase/tests/rules-item-holders.test.mjs`の20件）。

作り直すもの（このrulesの変更をcommitした後に行う。置くrulesを、commitで固定しているため）:

1. production用のscript（`artifacts/sharing-v4-switch-production-20261224/production-v4-cli.mjs`）: 比べる
   commit（`V4_RULES_COMMIT`）を、このrulesのcommitへ変える。進む条件に、rulesが`heldFromUid`と
   `holderContentUpdate`を持つことを足す。手元で`check`と、止まるべき場合を、もう1度試す（productionへは、
   つながない）。それまでは、`deploy-rules`は、rulesが`c340115`と違うので、止まる（古いrulesを置くことは
   無い）。
2. test用projectの道具（`artifacts/sharing-v4-takeover-100-check-20261224/rules-cli.mjs`）: 同じ2点を変える。
3. T-4のbuild（`D:\esp-v4-t100`。`bc22e98`のもの）: 新しいcommitの一時作業ツリーで、作り直す。古いbuildは、
   `heldFromUid`を送らないclientで、今回の変更を含まない。
4. 16.7の4（productionへのrulesのdeploy）の「置くrules」は、上の値のものになる。戻し用のrules
   （`a621be98…`）は、変わらない。

1と2は、同じ日に行った（rulesの変更のcommitは`b91a3cb`。3は、この記録の時点では、まだ行っていない。
下に、3の記録がある）:

- 2つのscriptとも、比べるcommitを`b91a3cb`にし、rulesに`heldFromUid`と`holderContentUpdate`の語があることを、
  進む条件に足した。この2つの語は、`c340115`のrulesには無く、`b91a3cb`のrulesにはある（`git show`で
  確かめた）。index定義と`firebase.json`は、`c340115`から変わっていない。
- production用のscriptの`check`（手元のfileだけを見る）: rulesは819行、SHA-256は`af9c2afd…`、語の条件は
  すべて「yes」、置くfileは`b91a3cb`と同じ、戻し先は688行で`a621be98…`、index定義は`3819673e…`、CLIは
  固定の版と同じ、と表示した。妨げは、1つだけ出た（追跡しているfileに、未commitの変更がある。scriptと、
  この記録の変更である）。commitの後の`check`は、この記録の時点では、流していない。**追記（同じ日）**:
  commit（`b6432ee`）の後に`check`を流し、妨げは無かった（表示した値は、上と同じ）。test用projectの道具の
  `check`も、妨げ無しで終わった。
- `--confirm`の無い`deploy-rules`と`deploy-deny-all`、`--confirm`の値が違う`deploy-v3-rules`は、CLIを呼ぶ前に
  止まった（終了codeは2）。
- test用projectの道具の`check`: 妨げ無しで終わった（819行、SHA-256の先頭は`af9c2afd074f`）。知らない
  commandは、使い方を出して終わった。`deploy-v4`は、実行していない。
- productionとtest用projectへは、つないでいない（`whoami`と、どのdeployも、実行していない）。

3も、同じ日に行った（利用者の指示。手元だけ。test用projectへは、つないでいない）:

- `D:\esp-v4-t100`を、`37af73f`（branch `claude/sharing-item-rules-followup`の先頭。`b91a3cb`を含む。pushして
  いないcommitで、mainには無い）へ切り替え、test用projectの接続設定と`VITE_SHARING_ENABLED=true`を
  環境変数に入れて、`npm run build:release-a`を流した。依存は、`bc22e98`から変わっていない
  （`package-lock.json`に差が無い）ので、`npm ci`は、やり直していない。終了codeは0（「exact source」と出た）。
- `dist`の中を調べた結果: test用のproject IDを含むfileが1つ、production用のproject IDを含むfileは0。
  `sharing-fs-v4`を含むfileが3つ、`sharing-fs-v1`から`v3`を含むfileは0。`firebaseRuntime`のchunkがあり、
  `firebaseEmulatorRuntime`のchunkは無い。`heldFromUid`を含むfileが2つ、断りの文（`SHR-DEC-270`）を含むfileが
  1つ（値は、表示していない）。
- このbuildは、まだ、どこにも置いていない（T-4は、承認の後）。mainに無いcommitのbuildなので、置くbuildを
  このままにするか、mainへ入った後のcommitで作り直すかは、T-4の承認のときに決める。

同じcommit（`37af73f`）で、全体の検査を流し直した（手元。作業ツリーは、追跡しているfileに変更が無い状態）:

- 型（`npm run typecheck`）、Lint（`npx eslint src tests --max-warnings 0`）、構成（539 production files）: 通過。
- `npm run test:unit`: 5,078件が通過（99件はskip）。`npm run test:integration`: 2,154件が通過（88件はskip）。
- `npm run test:sharing-rules`: 429件が通過、失敗0（2回流して、2回とも）。`npm run test:sharing-client`: 98件が通過。
  `npm run test:sharing-browser`: 53件が通過（8.3分）。
- 一般機能のブラウザテスト（性能4群と1,500アイテムの任意診断を除く。4並列）: 670件が通過、54件はskip、
  失敗0（13.9分）。この作業ツリーの`npm run build:release-a`は、未追跡のfileがあるので、最後の検証で止まる
  （`sourceState`が`dirty`。`dist`はできる）。試験は、その`dist`で流した。
- 流していないもの: 性能4群（性能未確認）、実際のFirestore、実機。

同じ日に、clientを、もう1度変えた（appを閉じていた間の削除の知らせ。要件8.1の`SHR-DEC-272`）。rules、
index定義、protocolは、変えていない（2つのscriptの、置くrulesの条件は、そのまま使える）。上のbuild
（`37af73f`）には、この変更は入っていない。100件の引き継ぎの確認には、関係しない。この変更の後に
流した検査（手元。未commitの作業ツリー）: 型、Lint、構成は通過。`npm run test:unit`は5,081件、
`npm run test:integration`は2,154件、`npm run test:sharing-client`は98件、`npm run test:sharing-browser`は
54件が通った（8.5分。足したのは、appを閉じていた間の削除の1件）。rulesの試験と、一般機能のブラウザテストは、
流し直していない（rulesは変えていない。一般機能の試験は、共有を無効にしたbuildで流すもので、変えた所を
通らない）。

確認の項目へ足すもの（案）:

- 16.7の8（productionの確認）へ、9を足す: 引き継いだ人が、引き継いだitemのtitleを直し、もう1台に届く。
  編集の画面で、参加日が変えられない。用を済ませた後は、内容を変えられない。
- 16.10のT-6（test用projectの100件の確認）の後に、同じ確認を1回足す（引き継いだ100件のうちの1件の
  titleを直す）。rulesが、内容を変える書込から受け渡しの記録を読む所を、実際のFirestoreで、はじめて
  動かすことになる。行うかどうかは、T-2の承認のときに決める。

確かめていないこと:

- このrulesが、実際のprojectへ置けること（構文と、置くときの検査）と、実際のFirestoreでの動き。
- 持っている人の変更を、1回の要求に10件入れた書込の、実際のFirestoreでの動き（emulatorでは、通った。
  protocol 6.3）。
