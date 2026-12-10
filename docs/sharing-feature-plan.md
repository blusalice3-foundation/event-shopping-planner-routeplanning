# 共有・連携機能 新規実装プラン

> 状態: 未着手（2026-12-10 改訂）
>
> 対象: `event-shopping-planner-routeplanning-1.9.6.7`
>
> この文書は、現行ソースへ共有・連携機能を新規実装するための正本である。旧版向け文書にあった
> migration、RPC、試験結果、工数、commit、承認、完了状態は引き継がない。
>
> 2026-12-10の利用者決定を反映した。決定の経緯と、参考にした2つのserviceの調査は
> [改訂案](./sharing-feature-revision-proposal-20261210.md)にある。

## 1. 文書セット

実装時は次の順で参照する。

1. 本書で現在地、実装順、完了条件を確認する。
2. [要件](./sharing-feature-requirements.md)でMVPの範囲と受入条件を確認する。
3. [設計](./sharing-feature-design.md)で現行コードとの統合方法を確認する。
4. [protocol](./sharing-feature-protocol.md)でFirestoreの文書構成、rules、同期契約を確認する。
5. [検証計画](./sharing-feature-verification.md)で必要な試験を確認する。
6. [運用計画](./sharing-feature-operations.md)で有効化、停止、rollbackを確認する。

この6文書に日々の作業ログ、試験出力、SHA、工数実績は追記しない。実装後の証跡はCI、issue、
release記録など、対象commitと環境を特定できる場所に分離する。

関連する文書（正本ではない）:

- [改訂案（2026-12-10）](./sharing-feature-revision-proposal-20261210.md): 決定の経緯と調査の記録。
- `sharing-feature-comparison-and-outline-spec-20261112.md`: 各自のlistの相互閲覧、担当、精算などを含む
  概略仕様。MVPの後の版を検討するときの材料とする。

## 2. 現行ソースの開始地点

2026-12-10時点のソースで確認できた事実は次のとおりである。

| 領域           | 現在の状態                                                                                                                             |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| フロントエンド | React 18、TypeScript、Vite、PWA。主状態はapplication snapshotで、変更はmutation coordinatorを通る                                      |
| ローカル永続化 | IndexedDB `EventShoppingPlannerDB` version 11。保存はworker。eventごとに1 record。`syncQueue`は永続化の制御用                          |
| Firebase       | SDK依存、設定、rules、projectは存在しない                                                                                              |
| Supabase       | 計測とCSP reportの受け口として`api/`のserver側だけで使用。共有には使わない                                                             |
| 共有機能       | `src/features/sharing/`、共有UI、Auth、同期処理は存在しない                                                                            |
| CSP            | `config/csp-policy.json`が正本。`connect-src 'self'`、`script-src 'self'`。`vercel.json`と単体試験が同じ値に固定されている             |
| 環境変数       | 自動ではclientへ渡らない。`vite.config.ts`の`define`へ書いた定数だけが渡る。buildへ渡せる名前は一覧で制限されている                    |
| 複数tab        | tabの間で調整する仕組みはない。保存は版の比較で守られ、後から保存するtabは自分の変更だけを重ね直す                                     |
| 入力の上限     | 商品の文字列、価格、event名に上限がない（数量だけ、画面と取り込みの一部が1〜20に限る）                                                 |
| 依存の管理     | 依存の追加は`config/direct-dependency-usage.json`への登録が要る                                                                        |
| QR             | QR生成runtimeと直接依存は存在しない                                                                                                    |
| テスト         | Vitest（unit／integration／worker）とPlaywrightがある。共有、Auth、rules、複数clientの試験はない                                       |
| 識別子         | eventは変更可能な`eventName`をkeyにする。eventの安定IDはない。item IDは主にUUID（手動の1件追加だけ別の形式。XLSXのID列は任意の文字列） |
| README         | cloud同期と共有がないことを前提にした記述がある                                                                                        |

したがって、共有機能の実装状態は「未着手」とする。

実装とrelease証跡は、変更履歴を追跡できるGit管理下のworking treeで行う。

## 3. MVPの目的と範囲

### 3.1 目的

- 2〜5人の小規模グループが、同じイベントの1つのlistと購入状況を共有できるようにする。
- 誰かが購入済みにしたら、全員の画面で分かり、同じものを重ねて買わないようにする。
- 通信断や同時操作があっても、二重反映、誤った「同期済み」表示、ローカルデータ消失を防ぐ。
- 共有を利用しない既存ユーザーの操作、保存、export／importを変えず、loginも求めない。
- 共有を停止した後も、各端末がローカル運用へ明示的に移行できるようにする。

### 3.2 MVPに含める

- Google accountでloginする。
- 選択したローカルeventから共有roomを作成する。
- 招待URLとQRでroomへ参加する。
- nicknameでmemberを表示する。
- 初期商品を取得し、同名eventへ黙って統合しない。
- 購入の記録（購入状態、限数購入数、価格、remarks）を全memberが更新し、同期する。
- 商品内容の編集、追加、削除をhostが行い、同期する。
- 購入の記録を最後に変えたmemberを表示し、他のmemberの変更を通知する。
- `rowVersion`とoperation IDによる、先着の確定と安全な再送を行う。
- 共有専用IndexedDBへoutboxとserver replicaを保存する。
- 未送信、送信中、競合、権限失効、結果不明、offlineを区別して表示する。
- 退出、hostによるroom終了、期限切れ、server側緊急停止を扱う。
- PC Chrome／EdgeとAndroid Chrome／PWAの主要導線を検証する。

### 3.3 MVPに含めない

- 手入力の短い合言葉
- 「向かっています」などの作業状況、現在地
- 各自のlistの相互閲覧、自分のdataのaccountへの保存
- map、hall、route、viewport、表示設定の共有
- 担当者、委託、代理購入、再配分、個人予算、精算
- host引継ぎ
- push通知、メール通知、一般公開room
- fallback後に分岐したデータの自動merge
- iPhone／iPadの正式サポート
- Cloud Functionsなどserver側programを前提にする機能

詳細な共有項目と権限は[要件](./sharing-feature-requirements.md)を正本とする。

## 4. 実装原則

- 共有機能は既定OFFとし、clientのfeature flagとserver gateの両方で有効化する。
- 共有を使わない利用者の起動時に、Firebase SDKを読み込まず、通信もしない。
- local stateをserver stateで直接置き換えない。server replicaと楽観的変更を分離する。
- serverへの書込は、rulesが許可した文書、field、状態遷移だけに限る。rulesは既定で拒否する。
- listenerが接続中であることを、同期完了の証明に使わない。
- client時刻を認可、期限、競合の最終判断に使わない。
- rulesとindexはrepositoryで管理し、emulatorの試験を通してからdeployする。
- 生の招待秘密と管理用credentialをIndexedDB、localStorage、log、診断、XLSXへ保存しない。
- Auth sessionはFirebase SDKの管理下だけで永続化し、application独自のcopyを作らない。
- server確定前、outbox残存、結果不明の状態を「同期済み」と表示しない。
- 資格失効、protocol不一致、緊急停止、結果不明の操作を無条件に自動再送しない。
- 既存の買い物操作の反応の中で、送信やoutbox保存を待たない。
- 既存IndexedDBのversion、`syncQueue`、既存のSupabase（計測用）に手を加えない。
- 各milestoneはclient、rules、UI、試験、文書を同じ変更単位で完成させる。

## 5. 実装milestone

すべて未着手から開始する。後続milestoneの作業は、直前の完了条件を満たすまでrelease対象に
含めない。

| ID  | 状態     | 内容               | 主な完了条件                                                                     |
| --- | -------- | ------------------ | -------------------------------------------------------------------------------- |
| M0  | 一部完了 | 要件と制約の確定   | 未決事項を決定し、login方式を実機で確認し、要件IDと設計・試験の参照が一致する    |
| M1  | 未着手   | local基盤          | 共有database、room link、feature gate、共有module骨格が既存データを壊さず動く    |
| M2  | 未着手   | server contract    | emulatorでrules、状態遷移、先着、negative testが合格し、件数の上限が実測で決まる |
| M3  | 未着手   | login・作成・参加  | login、作成、招待、参加、初期取得、roomとlocal eventの紐付けが動く               |
| M4  | 未着手   | online同期         | 購入の記録と商品内容の同期、「誰が」表示、通知、競合表示が動く                   |
| M5  | 未着手   | offline・lifecycle | outbox、再接続、退出、終了、期限切れ、fallback、PWA更新を安全に扱う              |
| M6  | 未着手   | 公開準備           | 自動試験、実browser、accessibility、停止手順、無料枠の実測が完了する             |

最初のend-to-end sliceは、feature gate OFF回帰、login、URL／QR参加、初期取得、onlineでの購入状態の
同期までとする。価格とremarksの同期、hostの商品内容編集は、この基本経路とrulesの試験が通った後に
同じMVPへ追加する。

### 5.1 M0 — 要件と制約の確定

済んだ項目（2026-12-10。内容は要件8.1、protocol 6.3、設計7.1・7.5）:

- login方式の決定（appが自分でloginし、結果をFirebaseへ渡す）と、CSPへ追加する通信先の洗い出し。
- 無料planで使えるもの、使えないものの確認（自動削除は使えない、など）。
- protocolどおりのrulesが制限の中で書けることの、emulatorでの確認。
- accountごとのroom数、最終確認時刻の間隔、後始末の方法と頻度、logout時の扱い、room linkの持ち方の決定。
- 現行ソースの前提（item IDの発番、入力の上限、複数tabの動作、buildの定数、CSPの固定箇所）の確認。

残っている項目:

- test用とproduction用のFirebase projectを用意する（利用者の作業。手順は運用計画3章）。
- login方式を、PC ChromeとAndroidのinstall済みPWAで実機確認する。実際の通信先を確かめる。
- 実際のFirestoreで、rulesの参照回数の数え方がemulatorと同じであることを確かめる。
- 共有対象fieldの最大長を、実際のdataと照合して決める。
- privacy表示の文面を決める。
- 全要件IDを試験へ対応させる表（trace matrix）を作る。

完了条件:

- [要件](./sharing-feature-requirements.md) 8.2の未決事項に、未決のまま実装を分岐させる項目がない。
- [protocol](./sharing-feature-protocol.md)の仮契約がreviewされている。
- [検証計画](./sharing-feature-verification.md)に全要件IDの受入方法がある。

### 5.2 M1 — local基盤

実施項目:

- 共有専用のIndexedDB databaseを追加する。既存databaseのversionとevent dataの形式は変えない。
- room link（roomとevent名の結び付け）を共有databaseに持ち、eventのrenameとdeleteに追従させる。
  見つからないeventを、item IDの一致で探して結び直す処理を作る。
- 手動の1件追加の発番を`crypto.randomUUID()`へ変える（`src/features/events/itemOps/crud.ts`）。
- 共有fieldの上限と、Firestoreの文書IDに使えないitem IDを検出する処理を作る。
- `src/features/sharing/`にdomain、data、bridge、hooks、componentsの境界を作る。
- feature flagとFirebaseの接続設定をbuild時の定数として追加し（`vite.config.ts`の`define`と、buildへ
  渡せる名前の一覧）、有効なときだけ共有の入口を表示する。
- Firebase SDKを依存へ追加し、依存の登録、architectureの規則（起動経路から到達しない）を追加する。
- 共有の送受信を1 tabに限るlockと、他のtabで共有中のeventだけを編集不可にする仕組みを作る。

完了条件:

- 共有databaseの追加の前後で、既存databaseの全storeの内容とversionが変わらない。
- feature flag OFFまたはFirebase設定欠落時に、SDKの読み込み、Auth、Firestore接続が起きない。
- event rename後もroom linkが同じeventを指す。共有moduleが動いていない間のrenameの後は、item IDの
  一致で結び直せる。候補が複数あるときは自動で結び付けない。
- 共有databaseはlocalStorageへfallbackしない。
- 別tabで他のeventを編集しても、共有中のeventの保存内容が変わらない。
- 共有OFFの状態で、既存の品質検査（7章）が通る。

### 5.3 M2 — server contract

実施項目:

- Firebase CLIとemulator、rulesの試験の構成を追加する。
- rules、index、`sharingConfig/runtime`の初期値を実装する。
- protocolの必須negative testを実装する。
- 1 batch／1 transactionに含められる件数を、emulatorとtest用projectの両方で測って固定する。
- 300商品の初期登録と、1日の想定利用のread／write回数を測り、無料枠に対する余裕を記録する。

完了条件:

- 別room、未認証、退出済み、期限切れ、詐称による、read／writeが拒否される。
- 同じitemへの同時更新で、先着の1件だけが確定する。
- 同じoperationのやり直しで、変更が二重に反映されない。
- server gate OFF時は、clientの状態に関係なく、作成、参加、業務writeが拒否される。
- 人数、room数、field、値の範囲の上限を超える書込が拒否される。

### 5.4 M3 — login・作成・参加

実施項目:

- event一覧の上部へlogin状態の1行とlogin／logoutを追加する。
- event一覧のeventごとのmenuとside menuへ「共有」の入口を追加する。招待URLを開いたときは参加previewを
  表示する。
- 作成前に共有項目、member上限、期限、残余リスクを表示する。
- 初期itemをbatchで登録し、件数の照合が済むまでroomを公開しない。
- 招待URLは秘密をURL fragmentへ格納し、query、履歴用log、analyticsへ出さない。
- fragmentは読み取り直後にmemoryへ移し、`history.replaceState`でaddress barと履歴entryから除去する。
- QRは招待URLを表し、同値のcopy可能な文字列も提供する。
- 参加previewでevent名、host nickname、商品数、期限、人数の上限を表示する。
- item IDが一致するlocal eventがあれば紐付け候補を出し、なければ別copyを作る。
- CSPへ、確定したoriginだけを追加し、関連する検査を同じ変更で更新する。

完了条件:

- 作成途中のroomへ参加できない。
- 招待の無効、期限切れ、満員、受付停止を区別して表示できる。
- 同名eventをID確認なしにmergeしない。
- reload後も招待秘密を永続化せず、成立済みroomとの非秘密linkだけを復元できる。
- 作成や招待の応答を失っても、loginし直せばroomを見つけて再開または終了できる。
- 別の端末で同じaccountへloginすると、参加中のroomを取り直せる。

### 5.5 M4 — online同期

実施項目:

- 購入の記録の変更を、既存の経路で確定した後にsharing bridgeで拾い、commandにする。
- edit、execute、focus、map popup、bulk操作を含む全購入状態mutation入口をinventory化し、共有中は
  全入口の変更が拾われることを確認する。
- 受信した変更を、専用の依頼としてlocal eventへ反映する。利用者の操作に付随する処理を起こさない。
- hostの商品内容の編集、追加、削除をcommand化する。hostではないmemberの入口を止める。
- local optimistic overlay、server replica、送信中commandを別管理する。
- 確定したときだけserver replicaを更新し、拒否時はserver replicaの値へ戻す。
- 購入の記録を最後に変えたmemberの表示と、変更・参加・退出の通知を追加する。
- 競合時はserver確定値、端末変更、再適用／破棄の選択を表示する。
- 一括変更を、件数の上限ごとに分けて送り、対象別の結果を表示する。

完了条件:

- 2つ以上のbrowser contextで同じ結果へ収束する。
- listenerの切断、重複、順序の入れ替わりがあっても、取り直しで収束する。
- 古いversionからの上書き、別roomの更新、権限外の商品構造変更が拒否される。
- purchase statusと限数購入数の不変条件がrulesで守られる。
- 受信した変更で、`protectionLevel`の自動変更や確認dialogが起きない。

### 5.6 M5 — offline・lifecycle

実施項目:

- 購入の記録のcommandを共有databaseのoutboxへ保存する。
- timeout、応答喪失、Auth token更新、再接続、reloadを処理する。
- 共有sessionの開始時に、local eventと（server replica＋outbox）の差を検出して示す。
- 一般memberの退出、hostの終了必須規則、期限切れ、招待失効、全write停止を処理する。
- hostの終了時にserver上のdataを削除し、途中で止まった削除を再開できるようにする。
- 端末単位の明示的fallback後はsenderを停止し、local変更を旧roomへ自動再投入しない。
- 既存XLSX exportをfallback時の退避手段として案内する。

完了条件:

- offline、sleep、reload後もoutboxが失われず、重複副作用がない。
- `outcome_unknown`を成功または通常pendingとして誤表示しない。
- 退出／終了／失効後のoutboxを自動送信しない。
- 共有障害時も既存local eventを閲覧・編集・exportできる。

### 5.7 M6 — 公開準備

実施項目:

- [検証計画](./sharing-feature-verification.md)のrelease gateを実行する。
- CSP、PWA cache、Service Worker更新、依存脆弱性を確認する。
- [運用計画](./sharing-feature-operations.md)の停止手順とrollbackをrehearsalする。
- test用projectで実際の人数と件数で使い、上限値と無料枠の消費を実測で確定する。
- 共有OFFと共有中のそれぞれで、性能の手動測定を行う（`AGENTS.md`の基準）。
- READMEの、cloud同期と共有がないことを前提にした記述を改める。

完了条件:

- 重大なdata loss、cross-room access、秘密漏えい、購入状態の不整合が0件である。
- 対象browserとaccessibilityのblockerがない。
- gate OFFへ戻したとき既存local運用が継続する。
- production有効化の判断材料が実測値と再現可能な証跡で揃っている。

## 6. 主な変更予定箇所

| 現行path                                                                                   | 予定する変更                                                |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `src/features/sharing/`                                                                    | domain、Firebase adapter、bridge、sync、hooks、UI（新規）   |
| `firebase/`                                                                                | Firestore rules、index、emulatorの設定（新規）              |
| `src/app/commands/applicationMutationCoordinator.ts`                                       | 受信した変更を反映する専用の依頼。確定した変更の通知        |
| `src/app/commands/useShoppingItemMutationCommands.ts`                                      | 共有中の権限による入口の制御                                |
| `src/app/state/useApplicationSnapshot.ts`                                                  | sharing bridgeとの接続                                      |
| `src/App.tsx`                                                                              | 共有sessionの最小の接続。品目編集dialogの経路の扱い         |
| `src/components/EventListScreen.tsx`                                                       | login状態の1行、eventごとの「共有」、参加中のroom           |
| `src/features/app-shell/components/AppSideMenu.tsx`                                        | 開いているeventの「共有」                                   |
| `src/features/app-shell/components/AppHeaderShell.tsx`                                     | 共有中・offline・未送信状態                                 |
| `src/features/app-shell/components/AppOverlayLayer.tsx`                                    | 作成、参加、member、競合、終了dialog                        |
| `src/features/consistency/domain/eventMutations.ts`                                        | renameとdeleteの確定をsharing bridgeへ知らせる接続          |
| `src/features/events/itemOps/crud.ts`                                                      | 手動の1件追加の発番を`crypto.randomUUID()`へ                |
| `vite.config.ts`                                                                           | feature flagとFirebase接続設定の注入（`define`）、SDKの分割 |
| `scripts/lib/artifact-builder-core.mjs`、`scripts/provider/vercel-command-environment.mjs` | buildへ渡せる環境変数の名前の一覧へ追加                     |
| `config/csp-policy.json`、`vercel.json`、`src/pwa/cspPolicy.test.ts`                       | `connect-src`へFirebaseの通信先を追加（3つを同じ変更で）    |
| `config/direct-dependency-usage.json`                                                      | 追加する依存の登録                                          |
| `config/architecture-policy.json`                                                          | 起動経路からFirebase SDKへ到達しない規則                    |
| `package.json`                                                                             | emulatorとrules試験のcommand                                |
| `README.md`                                                                                | 共有機能の説明と、cloud同期がない前提の記述の修正（公開時） |

既存IndexedDB（`src/persistence/`）のversionとstore、`EventMetadata`、XLSX、backupの形式は変更しない。
Googleの秘密の値をserver側で扱う方式へ切り替えた場合だけ、`api/`と`config/provider-policy.json`が
変更の対象に加わる。

## 7. 共通quality gate

各milestoneで影響範囲に応じて次を実行する。

- `npm run typecheck`
- `npm run lint`
- `npm run format:check`
- `npm run test:encoding`
- `npm run test:unit`／`npm run test:integration`／`npm run test:worker`
- `npm run build:release-a`
- `npm run verify:csp-policy`／`npm run verify:dependency-usage`／`npm run verify:architecture`／
  `npm run verify:provider-policy`
- `npm run test:browser:functional`
- emulatorでのrules試験（M2で追加するcommand）
- 複数client、offline、reload、PWA更新の統合試験
- keyboard、focus、live region、200% zoom、色以外の状態表現の確認

操作の反応に関わる変更の後は、`AGENTS.md`の規則に従って性能を手動で測る。測定していない変更は
「性能未確認」と書く。

存在しないtest runnerやscriptを実行済みとして記載しない。導入したcommandは`package.json`と
[検証計画](./sharing-feature-verification.md)を同じ変更で更新する。

## 8. 決定済みの事項と、実装前に確定する事項

### 8.1 決定済み（2026-12-10）

| 項目                   | 決定                                                                                          |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| 本人確認               | 全員Google login必須                                                                          |
| 基盤                   | Firebase（test用とproduction用）、Firestore、無料plan、rulesだけ                              |
| 入り口                 | 招待URLとQRを先に作る。手入力の合言葉は後の版                                                 |
| 人数と期限             | hostを含め5人。既定72時間、最大7日                                                            |
| 価格とremarks          | 全memberが更新できる                                                                          |
| 商品の追加・編集・削除 | hostだけ                                                                                      |
| 「向かっています」     | 後の版                                                                                        |
| 複数tab                | 送受信は1 tab。他のtabは共有中のeventだけ編集不可                                             |
| roomを作れる人         | loginした人なら誰でも。accountごとに同時room数を制限                                          |
| 実装順                 | 共通listの購入状態の共有を先に作る                                                            |
| offline queue          | 購入の記録だけ                                                                                |
| login方式              | appが自分でGoogleのlogin画面へ移り、結果をFirebaseへ渡す。browserだけで受け取る方式を先に試す |
| accountごとのroom数    | 作成2、参加を含めて5                                                                          |
| 最終確認時刻の間隔     | 画面を開いている間だけ2分ごと                                                                 |
| 後始末                 | host終了時に削除。残りは運用者が月1回、Firebase consoleから手で削除                           |
| logout時の扱い         | 未送信の変更とroom linkを端末に残す。同じaccountで再開                                        |
| room linkの持ち方      | 共有専用databaseで持つ。eventへ固定IDを追加しない                                             |

### 8.2 実装前に確定する事項

括弧内は設計を進めるための仮置きである。

| 項目                | 仮置き                          | 確定に必要な確認                                          |
| ------------------- | ------------------------------- | --------------------------------------------------------- |
| login方式の実機確認 | browserだけで受け取る方式       | PC ChromeとAndroid PWAでの実機確認（test用projectが要る） |
| CSPへ追加するorigin | `connect-src`へ3つ              | 実機確認のときの実際の通信                                |
| 商品上限            | 300件                           | 初期登録、取得、低速回線、無料枠の実測                    |
| 1回の書込の件数     | 100件                           | 実際のFirestoreでの確認（emulatorでは400件まで通った）    |
| 共有fieldの上限     | protocol 2章の値                | 実際のdataとの照合                                        |
| Firestoreのregion   | 東京                            | project作成時に決定（変更できない）                       |
| QRの描画            | 未確定                          | 依存の追加か自前かの比較                                  |
| 正式browser         | PC Chrome／Edge、Android Chrome | PWAと実機試験                                             |
| iOS                 | MVP対象外                       | 保存、PWA、loginの実測                                    |

これらの変更がMVPのscope、data model、運用費用を大きく変える場合は、M1以降へ進む前に本書、
要件、protocol、検証計画を更新する。
