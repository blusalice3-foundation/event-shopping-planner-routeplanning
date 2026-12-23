# 共有・連携機能 新規実装プラン

> 状態: M5まで実装済み（M6は進行中。5章の表と、5.7の実施記録）。2026-12-10 改訂。2026-12-14に、M4までの
> 実装と文書を照合した（9章）。M5で利用者の判断を求めた5点は、同日に決まった（5.6）
>
> 2026-12-17に、別の端末での復旧（server契約`sharing-fs-v2`）を実装した記録を、10章へ足した。
> productionへは、入れていない
>
> 2026-12-17に、hostではないmemberによるitemの追加と、member同士（hostを含む）による実行列のitemの
> 受け渡しを作ると決め（server契約`sharing-fs-v3`）、段取りを11章へ足した。**未実装**である（文書への
> 反映と、rulesを`sharing-fs-v3`にする段1だけを行った。11.7）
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
5. [検証計画](./sharing-feature-verification.md)で必要な試験を確認する。要件IDごとの受入方法は、付表の
   [要件trace matrix](./sharing-feature-trace-matrix.md)にある。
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

したがって、共有機能の実装状態は「未着手」とする（上の表は、M1に着手する前の状態である）。

M1（2026-12-10）で、上の表のうち次が変わった。

- Firebase: SDK（`firebase` 13.5.0）を依存へ追加した。使っているのは`firebase/app`だけで、通信は
  しない。設定の名前は固定した（[運用計画](./sharing-feature-operations.md) 2.1）。rulesとprojectは、まだない。
- 共有機能: `src/features/sharing/`に、共有database、room link、feature gate、tabのlock、共有の入口と
  状態を示す画面がある。login、roomの作成と参加、同期は、まだない。
- 複数tab: 共有の送受信を1 tabに限るlockと、他のtabで共有中のeventだけを編集不可にする仕組みがある。
  共有以外のdataについては、変わらない。
- 入力の上限: 共有では上限を設け、超えるitemを検出する処理がある（[protocol](./sharing-feature-protocol.md)
  2章）。共有を使わない入力の上限は、変わらない。
- QR: 描画方法を決めた（[設計](./sharing-feature-design.md) 7.2）。依存の追加はM3で行う。
- テスト: 共有database、room link、feature gate、lock、編集不可、共有の画面の試験がある。Auth、rules、
  複数clientの試験は、まだない。
- 識別子: 手動の1件追加のitem IDもUUIDになった。それより前に追加したitemのIDは変わらない。

M3（2026-12-11）で、次が変わった（内容は5.4）。

- Firebase: `firebase/auth`と`firebase/firestore`を使い始めた。flagがONで、設定が揃ったbuildだけが、
  共有を開いたときに通信する。
- 共有機能: login、roomの作成、招待（URLとQR）、参加、初期取得、roomとlocal eventの紐付けがある。
  同期は、まだない。
- CSP: `connect-src`へ3つの通信先を足した（設計7.5）。flag OFFのbuildにも同じCSPが付く。
- QR: 符号化のlibrary（`uqr` 0.1.3）を依存へ足した。
- テスト: loginの往復、room操作（memory上の作り物のserverと、emulatorの実際のrules）、共有の画面の
  試験がある。複数のbrowser contextを使う試験は、まだない。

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
- 地図、block、hall、日ごとの設定をhostが配り、memberの端末へ反映する（2026-12-10決定）。
- memberごとのroute（回る順番）を共有する。変更できるのは本人だけで、他のmemberは見るだけとする
  （2026-12-10決定）。
- `rowVersion`とoperation IDによる、先着の確定と安全な再送を行う。
- 共有専用IndexedDBへoutboxとserver replicaを保存する。
- 未送信、送信中、競合、権限失効、結果不明、offlineを区別して表示する。
- 退出、hostによるroom終了、期限切れ、server側緊急停止を扱う。
- PC Chrome／EdgeとAndroid Chrome／PWAの主要導線を検証する。

### 3.3 MVPに含めない

- 手入力の短い合言葉
- 「向かっています」などの作業状況、現在地
- 各自のlistの相互閲覧、自分のdataのaccountへの保存
- 地図の表示位置・拡大率・回転、日ごとのmode、表示設定の共有
- hostではないmemberによる商品の追加（最初の版には含めなかった。2026-12-17に、`sharing-fs-v3`で
  作ると決めた。未実装。11章）
- member同士（hostを含む）による、実行列のitemの受け渡し（最初の版には含めなかった。2026-12-17に、
  `sharing-fs-v3`で作ると決めた。未実装。11章）
- 他のmemberの実行列に入っているitemの印と、候補列でそれを隠すfilter（後の版で追加する予定）
- 全員で1本のrouteの共同編集、hostではないmemberによる地図・hallの編集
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

すべて未着手から開始した（進み具合は、下の表の「状態」にある）。後続milestoneの作業は、直前の完了条件を満たすまでrelease対象に
含めない。

| ID  | 状態                         | 内容               | 主な完了条件                                                                         |
| --- | ---------------------------- | ------------------ | ------------------------------------------------------------------------------------ |
| M0  | 完了                         | 要件と制約の確定   | 未決事項を決定し、login方式を実機で確認し、要件IDと設計・試験の参照が一致する        |
| M1  | 完了                         | local基盤          | 共有database、room link、feature gate、共有module骨格が既存データを壊さず動く        |
| M2  | 完了                         | server contract    | emulatorでrules、状態遷移、先着、negative testが合格し、件数の上限が実測で決まる     |
| M3  | 実装済み（確認の残りは5.4）  | login・作成・参加  | login、作成、招待、参加、初期取得、roomとlocal eventの紐付けが動く                   |
| M4  | 実装済み（確認の残りは5.5）  | online同期         | 購入の記録と商品内容の同期、「誰が」表示、通知、競合表示が動く                       |
| M4b | 実装済み（確認の残りは5.5b） | 地図とrouteの共有  | 地図とhallの配布と反映、memberごとのrouteの送信と閲覧が動く                          |
| M5  | 実装済み（確認の残りは5.6）  | offline・lifecycle | outbox、再接続、退出、終了、期限切れ、fallbackを安全に扱う（PWA更新はM6。5.6の決定） |
| M6  | 進行中（5.7の実施記録）      | 公開準備           | 自動試験、実browser、accessibility、停止手順、無料枠の実測が完了する                 |

最初のend-to-end sliceは、feature gate OFF回帰、login、URL／QR参加、初期取得、onlineでの購入状態の
同期までとする。価格とremarksの同期、hostの商品内容編集は、この基本経路とrulesの試験が通った後に
同じMVPへ追加する。その後に、地図の配布、routeの共有の順で追加し、最初の公開にすべて含める
（2026-12-10決定）。地図とrouteのrulesは、M2でitemのrulesと一緒に作る。

M6の後の、productionの準備は、milestoneには数えず、別の作業として、5.8に記録する（2026-12-16）。

### 5.1 M0 — 要件と制約の確定

済んだ項目（2026-12-10。内容は要件8.1、protocol 6.3、設計7.1・7.5）:

- login方式の決定（appが自分でloginし、結果をFirebaseへ渡す）と、CSPへ追加する通信先の洗い出し。
- 無料planで使えるもの、使えないものの確認（自動削除は使えない、など）。
- protocolどおりのrulesが制限の中で書けることの、emulatorでの確認。
- accountごとのroom数、最終確認時刻の間隔、後始末の方法と頻度、logout時の扱い、room linkの持ち方の決定。
- 現行ソースの前提（item IDの発番、入力の上限、複数tabの動作、buildの定数、CSPの固定箇所）の確認。
- 共有対象fieldの最大長と値の上限の確定（M1で実際のdataと照合した。`SHR-DEC-022`）。
- QRの描画方法の決定（`SHR-DEC-019`）と、rulesとindex定義の置き場所の決定（`firebase/`）。
- 全要件IDを試験へ対応させる表の作成（[要件trace matrix](./sharing-feature-trace-matrix.md)。122件。
  2026-12-17に、`SHR-MARK-*`の8件を足して、130件になった）。
- privacy表示の文面の確定（[設計](./sharing-feature-design.md) 16.1）。loginの実機確認の結果を受けて、
  mail addressと名前の記述を改めた。
- test用のFirebase projectの用意（利用者が作成した。Firestore、Googleのlogin、web appの登録まで）。
- login方式の実機確認（PCのChromeと、AndroidのChromeのbrowser・installした画面）と、実際の通信先の確認
  （`SHR-DEC-024`、`SHR-DEC-016`。結果は設計7.1）。確認の中で、loginの間の控えの置き場所を決めた
  （`SHR-DEC-033`）。確認用のpageと結果は`artifacts/sharing-m0-login-spike-20261210/`にある。
- 実際のFirestoreで、rulesの参照回数の数え方がemulatorと同じであることの確認（protocol 6.3）。
  確認の後、test用projectのrulesは、利用者が全拒否へ戻した。
- Firebase consoleのuserの一覧に、mail addressが出ないことの確認（利用者が確認した。設計7.1）。

残っている項目（利用者の作業。M1以降の実装は、これを待たずに進められる）:

- production用のFirebase projectを用意する（手順は運用計画3章）。公開の前までに要る。

M3へ送った確認:

- productionの配信先（HTTPS）での、loginとinstallした画面への戻り方の確認。M3で手順を用意した
  （[検証計画](./sharing-feature-verification.md) 12章）。実施は、まだである（5.4）。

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

実施結果（2026-12-10。commit `abb8ed2`、`79f2988`、`b4088bb`）:

- 実施項目の8つを実装し、完了条件の6つを試験で確かめた。
- 7章の検査のうち、commit `b4088bb`で通ったもの: `typecheck`、`lint`、`test:encoding`、`test:unit`、
  `test:integration`、`test:worker`、`build:release-a`、`verify:architecture`、`verify:dependency-usage`、
  `verify:csp-policy`、`verify:provider-policy`、`test:browser:functional`（623件通過、失敗0件、
  skip 54件）。
- `format:check`は、追跡しているfileについては通る。作業用の未追跡の設定file（`.claude/launch.json`）が
  あるworking treeでは、そのfileの1件で失敗する。
- 性能は測定していない（性能未確認）。買い物listの行と並べ替えの部品は変えていないが、保存の入口
  （`src/app/state/useApplicationSnapshot.ts`）に、編集不可の判定を追加している。
- 共有の画面の、keyboard、focus、200% zoomなどの手動の確認は、行っていない。
- flag ONの画面の確認は、架空の設定値を使ったbuildで行った。実際のprojectへは接続していない。

実施項目から変えた点、足した点:

- 必須の設定に、Googleのlogin用のclient ID（`VITE_SHARING_GOOGLE_CLIENT_ID`）を加えた。
- 共有databaseの、2つの値を組にしたkeyは、配列にした（[設計](./sharing-feature-design.md) 5.2）。
- room linkの保存する状態に`event-missing`を足した（設計5.1）。
- renameとdeleteの保存と、room linkの付け替えは、1つのtransactionではない（設計5.1）。
- 編集不可の対象から、表示の状態を外した。lockを持たないtabは、一度編集不可にしたevent名を、
  再読み込みまで編集不可のままにする（設計11章）。
- 候補が複数あるときは、利用者が選んで結び直せる。結び付けの解除の画面はM3で作る（設計5.1）。
- 依存の版を固定する一覧（`config/toolchain-versions.json`）と、architectureの検査
  （`scripts/verify-architecture.mjs`。静的importだけを辿る指定）を変更した（6章）。
- 共有fieldの上限、QRの描画方法、rulesの置き場所を決めた（8.1）。

### 5.3 M2 — server contract

実施項目:

- Firebase CLIとemulator、rulesの試験の構成を追加する。
- rules、index、`sharingConfig/runtime`の初期値を実装する。
- protocolの必須negative testを実装する。
- 地図（目録とpart）、日ごとの設定、routeのrulesを実装し、byte列の大きさの検査、`dayKey`のhashの照合、
  枚数の制限が期待どおりに働くことを確かめる（M0の下書きには含まれていない）。
- 1 batch／1 transactionに含められる件数を、emulatorとtest用projectの両方で測って固定する。
- 300商品の初期登録と、1日の想定利用のread／write回数を測り、無料枠に対する余裕を記録する。

完了条件:

- 別room、未認証、退出済み、期限切れ、詐称による、read／writeが拒否される。
- 同じitemへの同時更新で、先着の1件だけが確定する。
- 同じoperationのやり直しで、変更が二重に反映されない。
- server gate OFF時は、clientの状態に関係なく、作成、参加、業務writeが拒否される。
- 人数、room数、field、値の範囲の上限を超える書込が拒否される。
- memberによる地図・hall・日ごとの設定の書込、他のmemberのrouteの書込、上限を超えるpartが拒否される。

実施結果（emulatorの範囲）:

- 実施項目の1〜4を実装した。`firebase/`にrules、index定義、`sharingConfig/runtime`の初期値、emulatorの
  設定、試験がある。試験は`npm run test:sharing-rules`で実行する（200件。emulatorですべて通る）。
- 完了条件の6つを、emulatorの試験で確かめた。
- 実施項目の5（件数）と6（read／write回数）は、emulatorで測った（`npm run measure:sharing-emulator`。
  結果は[protocol](./sharing-feature-protocol.md) 6.3と[運用計画](./sharing-feature-operations.md) 8.6）。
  1つのbatchは500件まで、1つのtransactionは300件まで通った。1 batchの件数は100件のままとする。
- clientの製品code（`src/`）は変えていない。性能は測定していない（性能未確認）。
- rulesの試験は、`quality`と通常CIには含めていない（CIにJDK 21がない。検証計画3章）。

実施結果（実際のFirestore。2026-12-11。test用projectへrulesとindex定義をdeployし、作り物のdataで
確かめた。内容は[protocol](./sharing-feature-protocol.md) 6.3）:

- 主要な経路の83件が、emulatorと同じ結果になった。2人目のaccountでの参加、memberの操作、退出を含む。
- 100件のbatch、300件のbatch、100件のtransaction、地図のbatch（約3.6 MB）が通った。文字数の数え方は
  emulatorと同じだった。index定義はdeployできた。
- 1 batchと1 transactionの件数は、100件で確定した（8.2）。
- 確認の後、書いた文書を削除し、test用projectのrulesを全拒否へ戻した。index定義の、索引から外す
  指定は、test用projectに残っている。

残っている項目:

- read／write回数と時間の、実際のFirestoreでの実測（M6）。
- 上の83件に含まれない経路は、emulatorの試験だけで確かめている。

M2を完了とした後に残っていた3点は、利用者が決めた（2026-12-12）:

- 期限切れの後の延長は、認めない。hostが`expiresAt`を変えられるのは、期限が切れる前だけとした
  （rulesと試験を変えた。protocol 3.2。rulesの試験は201件になり、emulatorですべて通る）。延長の
  画面は、まだない（M5）。変えたrulesは、test用projectへはdeployしていない（test用projectのrulesは
  全拒否のままである）。
- 下の「足した点」のrulesで足した検査は、そのまま採用する。地図の件数の上限（仮置き）は、M4bで
  確定するままとする。
- rulesの試験は、通常CIへは入れず、別のworkflow（`.github/workflows/sharing-rules.yml`）で、rulesと
  共有のserver操作のcodeが変わったときと、手動実行のときだけ流す（検証計画3章）。GitHub上での動作は、
  まだ確かめていない。

実施項目から変えた点、足した点（rulesで足した検査。protocol 3章へ反映した）:

- roomのprotocol versionが`sharingConfig/runtime`で受け付けられていることを、参加と業務writeでも
  検査する（`SHR-NFR-004`。旧いprotocolのroomをserver側で止められる）。
- join proofは、参加の書込の中でだけ作れる。hostによるremoveと本人の退出は、member文書とjoin proofを
  同じ書込で削除する場合だけ通る。
- roomの`mapIds`と地図の目録は、同じ書込で1枚ずつ追加・削除する。目録だけ、`mapIds`だけの変更は
  通らない。
- 地図の`contentVersion`を進めない更新では、本体を表すfieldを変えられない。
- hostの後始末の削除は、roomが`closed`のときに加えて、期限切れのときも通る。
- member文書の`color`の候補は`c1`〜`c5`。routeの`hallOrder`と`hallVisitLists`の上限は各200件
  （仮置き。M4bで確定）。
- 文字数は、rulesでもUTF-16の単位で数える（emulatorで確認）。routeの文書IDは、小文字の16進とする。
- 依存に`firebase-tools`と`@firebase/rules-unit-testing`（どちらも開発用）を足した。依存の登録
  （`config/direct-dependency-usage.json`）、版を固定する一覧（`config/toolchain-versions.json`。重複する
  packageの数の基準が84から159へ増えた）、文字コードの検査の対象（`config/encoding-policy.json`へ
  `firebase/`と`.rules`）、lintの設定（`eslint.config.js`）を変更した。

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
- 招待の無効、期限切れ、満員、受付停止を区別して表示できる。ただし、満員と、hostによる受付停止は、
  1つの文で示す（区別しない。2026-12-12決定。下の「利用者が決めた点」）。
- 同名eventをID確認なしにmergeしない。
- reload後も招待秘密を永続化せず、成立済みroomとの非秘密linkだけを復元できる。
- 作成や招待の応答を失っても、loginし直せばroomを見つけて再開または終了できる。
- 別の端末で同じaccountへloginすると、参加中のroomを取り直せる。

実施結果（2026-12-11。自動試験と、架空の設定値でのbuildの範囲）:

- 実施項目の10個を実装した。画面と部品は[設計](./sharing-feature-design.md) 4章・13章、loginの往復は
  設計7.1、招待は設計7.2にある。
- 完了条件の6つを、自動試験で確かめた。room操作の試験は2種類ある。memory上の作り物のserver
  （rulesと同じ拒否を返す）を使うものと、emulatorの実際のrulesに対して動かすもの
  （`npm run test:sharing-client`）である。画面の試験は、作り物のserverを使う。
- M1・M2から送られた3点のうち、結び付けの解除の画面と、QR libraryの版の固定を行った。
- 通った検査: `typecheck`、`lint`、`test:encoding`、`test:unit`、`test:integration`、`test:worker`、
  `test:sharing-client`、`verify:csp-policy`、`verify:architecture`、`verify:dependency-usage`、
  `verify:provider-policy`、`verify:toolchain:policy`、`verify:test-project-membership`、
  `verify:coverage-policy`。`format:check`は、repositoryのfileについては通る（管理外の
  `.claude/launch.json`があるworking treeでは、そのfileの1件で失敗する。M1と同じ）。
- commitした後のclean working treeで、`build:release-a`（flag OFF）の検証が通った。
  `test:browser:functional`（flag OFF。4並列）は、622件が通り、1件が失敗した。失敗は
  `csp-full-flows.spec.ts`の1件で、pageを開く時点の通信のerror（`net::ERR_NO_BUFFER_SPACE`）だった。
  そのfileだけを1並列で実行し直すと、6件すべてが通った。全体の実行し直しは、行っていない。
- flag OFFのbuildの出力には、Firebase SDK、共有の画面、room操作、QRのchunkが入らない。flag ONのbuild
  では、それぞれ別のchunkになり、共有の画面を開いたときに読み込まれる（設計4章）。
- flag ONのbuild（架空の設定値）のpreviewで、次を見た。event一覧の1行と共有の画面が出る。共有の
  画面を開いても、外部への通信が起きない。招待URLを開くと、address barからfragmentが消え、
  招待秘密が保存場所（localStorage、sessionStorage、IndexedDB）に残らない。
- 同じpreviewへ、利用者のeventのbackup（150件）を取り込んで、loginの前まで（共有の入口、loginの
  案内、招待URLの入力）を見た。loginはしていない。
  - eventごとのmenuの「共有」と、side menuの「共有」から、共有の画面が開く。loginの前は、loginの
    案内を表示する。loginの後は、「イベントの共有を始める」の一覧からeventを選ぶ。
  - Tabとshift+Tabは、dialogの中だけを回る。Escで閉じる。event一覧の1行とeventのmenuから開いた
    場合は、閉じると、開いたbuttonへfocusが戻る。side menuから開いた場合は、menuが閉じてbuttonが
    なくなるので、focusの戻り先がない。
  - 幅320pxと、200% zoomに当たる幅512pxで、横のscrollが出ない。「閉じる」が画面の中にあり、buttonの
    高さは44px以上である。dialogの名前は「共有」で、`aria-modal`が付く。
  - 150件のitemの値（ID、文字数、数量、価格、購入状態、優先度）は、作成前の検査の規則に掛からない。
    これは、保存されたitemを規則と照らした結果である。作成の確認の画面は、loginが要るので見ていない。
- この確認で、開いた直後のfocusが、読み込みの順によって招待URLの入力欄へ入る場合があることが
  分かった。開いた直後のfocusを、見出し「共有」へ置くように直した。

test用projectでの確認（2026-12-12。利用者の了承を得て行った）:

- 条件: この実装を、test用projectの設定でbuildし、`http://localhost:4195`で配信した。rulesとindex定義を
  test用projectへdeployし、利用者がconsoleで`sharingConfig/runtime`を作って3つのgateをtrueにした。
  hostはChrome、参加者は別のbrowserで、利用者が別々のGoogle accountでloginした。書いたのは、作り物の
  event（5件）から作ったroomだけである。
- loginの往復が、どちらのbrowserでも通った。参加者は、招待を開いたままloginし、戻った後に参加preview
  が出た。loginの後、address barにfragmentが残らず、loginの間の控えも残らない。
- 作成: 確認の画面に、件数、上限、期限、共有されるものの説明が出る。作成の後、状態、期限、人数、
  参加者、招待のURLとQRが出る。招待秘密は、localStorage、sessionStorage、IndexedDBのどこにも残らない。
  通信先は、`identitytoolkit.googleapis.com`と`firestore.googleapis.com`だけだった。
- reloadの後、event一覧の1行に「共有中」のeventが出て、roomと招待をserverから読み直せる。
- 参加: previewに、event名、招待した人、件数、期限、人数の上限が出る。参加の後、同じ名前のeventが
  手元にあっても、品目のIDが一致しないので、別のeventとして取り込む案内になる。hostの画面でも、
  参加者が2人になる。
- 完了条件のうち、次を実際のserverで見た。
  - 同名eventをID確認なしにmergeしない（上のとおり）。
  - reload後に、非秘密のlinkだけからroomを復元できる。
  - 端末の結び付けを外した後、accountからroomを見つけて、同じ品目を持つeventへ結び付け直せる
    （hostと参加者の両方。応答を失った場合と、別の端末でloginした場合に当たる経路）。hostは、
    そこから終了もできる。
  - 無効な招待（作り物の秘密、作り直す前の招待、終了したroomの招待）は、「この招待は無効です」と
    表示する。
- 招待の作り直し、参加者の退出（手元のeventは残り、hostの画面の人数が1人へ戻る）、hostの終了が通った。
- 見ていないもの: 期限切れの招待、満員、受付停止、作成途中のroomへの参加。これらは、emulatorと
  作り物のserverの試験だけで確かめている。
- 確認の後、rulesを全拒否へ戻し、4つのpath（`sharingRooms`、`sharingInvites`、`sharingUsers`、
  `sharingConfig`）を削除するcommandを実行した。CLIは削除した件数を表示しないので、削除の後の状態は
  consoleで見る。利用者がconsoleで、collectionが1つも残っていないことを確かめた（2026-12-12）。
  両方のbrowserの`localhost:4195`の保存領域と、buildの出力を消した。Firebase
  Authenticationには、loginした2つのaccountのuserが残る（consoleで消せる）。
- 記録は`artifacts/sharing-m3-real-check-20261212/README.md`にある。

この確認で見つけて直した不具合（2件）:

- 取り込みで出る保存の確認（アプリ共通のdialog）が、共有の画面の後ろに出て、押せなかった。取り込みが
  そこで止まっていた。共有の画面を、保存の確認より1段下の層へ移し、画面の並びも変えた。画面の試験
  （jsdom）は、保存の関数を作り物にしていたので、これを見つけられなかった。2つのdialogを並べた試験を
  足した。直したbuildで、確認が共有の画面の上に出て、取り込みが終わることを見た。
- アプリを開いたままのtabで招待URLを開くと（pageは読み込み直されず、fragmentだけが変わる）、招待を
  取り込まず、秘密がaddress barに残った。fragmentの変化を見張り、起動時と同じように取り込んで
  address barから除くようにした（設計7.2）。直したbuildで、両方のbrowserで見た。
- 2件を直した後に通った検査: `typecheck`、`lint`、`test:encoding`、`test:unit`、`test:integration`、
  `test:worker`、`verify:architecture`、`verify:csp-policy`、`verify:dependency-usage`、
  `verify:test-project-membership`、`verify:coverage-policy`。
- 2件の修正をcommitした後のclean working treeで、次が通った。`build:release-a`（flag OFF）の検証。
  `test:browser:functional`（flag OFF。4並列。623件が通り、失敗は0件）。`test:a11y`（2件）。
  `test:sharing-client`（7件）。`test:sharing-rules`（200件）。`test:coverage`。

loginの後の画面の操作性の確認（2026-12-12。test用project、2回目）:

- 同じ手順でtest用projectをもう一度使い、hostの1人だけで、作成の確認、room、招待とQR、結び付けの
  解除、accountから見つけたroom、取り込み、終了の各画面を、keyboardだけで操作した。幅320pxと、
  200% zoomに当たる幅（512×384）でも見た。参加previewは、2つ目のaccountが要るので見ていない。
- 通ったもの: Tabとshift+Tabがdialogの中だけを回る。Enterで各buttonを押せる。どの画面も横scrollが
  出ず、buttonの高さは44px以上で、「閉じる」が見えている。QRには名前（「招待のQRコード」）が付き、
  招待のURLの欄にはlabelが付いている。consoleにCSPの違反とerrorは出なかった。
- 見つけて直した不具合（3件）:
  - 画面が切り替わるたびに（一覧→作成の確認→room→取り込み、「戻る」など）、focusがdialogの外
    （page）へ落ちていた。押したbuttonが画面から消えるためである。その状態ではEscが効かず、読み上げる
    ものもない。focusがpageへ落ちたら、見出し「共有」へ戻すようにした。入力中の欄からfocusを奪う
    ことはない。
  - 確認（「終了する／やめる」など）を開いたときも、同じ理由でfocusがpageへ落ち、200% zoomに当たる
    幅では、確認のbuttonがscrollの外に隠れていた。確認を開いたら、何も変えない答え（「やめる」）へ
    focusを置き、確認を見える位置へ出すようにした。問いの文は、そのbuttonの説明として読まれる。
    「やめる」を押すと、確認を開いたbuttonへfocusが戻る。
  - 画面が切り替わっても、前の画面のscrollの位置が残り、次の画面が途中から表示されていた。次の画面は
    先頭から表示するようにした。
- 3件とも、直したbuildで、実際の画面で見た。画面の試験（jsdom）を3件足した。
- 3件を直した後に通った検査: `typecheck`、`lint`、`test:encoding`、`test:unit`、`test:integration`、
  `test:worker`、`verify:architecture`、`verify:test-project-membership`、`verify:coverage-policy`。
- 3件の修正をcommitした後のclean working treeで、`build:release-a`（flag OFF）の検証と、
  `test:browser:functional`（flag OFF。4並列。623件が通り、失敗は0件）が通った。
- 200% zoomに当たる幅では、内容の見える高さが170pxほどになり、QR（224px）の全体が一度に見えない。
  URLのcopyで代わりになるので、直していない。
- 確認の後、roomを終了し、rulesを全拒否へ戻し、4つのpathを削除するcommandを実行した。利用者が
  consoleで、collectionが1つも残っていないことを確かめた（2026-12-12）。browserの
  `localhost:4195`の保存領域と、buildの出力を消した。

共有の画面のbrowser試験と、読み上げに渡る内容の点検（2026-12-12）:

- 複数のbrowserを使う自動試験を足した（`npm run test:sharing-browser`。3件。
  [検証計画](./sharing-feature-verification.md) 3章、9章）。FirestoreとAuthenticationのemulatorと、
  実際のrulesに対して、loginから作成、招待、参加、取り込み、別の端末での取り直し、招待の作り直しまでを
  動かす。上の「取り込みで出る保存の確認が押せない」不具合は、この試験で見つかる種類のものである
  （試験は、実際の保存の確認を押して進む）。
- この試験のために、emulatorへつなぐ切り替えを、製品のcodeへ入れた（利用者の了承。2026-12-12）。
  buildの定数`VITE_SHARING_EMULATOR`が`true`のbuildだけが、emulatorへつなぐfileを含む。通常のbuildと、
  共有を有効にしたbuildの出力に、このfileのchunkも、emulatorのaddressもないことを確かめた。release
  buildの検証は、このfileを含む出力を不合格にする（運用計画2.1）。
- Googleのlogin画面は、試験の中の作り物が答える。試験の間、このPCの外への通信は止めている。
- 読み上げ（screen reader）に渡る内容を、画面の試験の中で、axeで検査した（8つの状態。中程度以上の
  違反は0件）。見つけて直したものが2つある。参加者の一覧に名前がなかった。「コピーしました。」と
  途中経過の文は、screen readerによっては読まれない形で出していた（検証計画13.1）。
- 音声での確認（人が聞いて確かめる）は、行っていない。手順を検証計画13.1に用意した。
- 上の変更（利用者が決めた点によるrulesの変更を含む）の後に、未commitの作業ツリーで通った検査:
  `typecheck`、`lint`、`test:encoding`、`test:unit`（3,444件）、`test:integration`（1,416件）、
  `test:worker`（294件）、`test:sharing-rules`（201件）、`test:sharing-client`（7件）、
  `test:sharing-browser`（3件）、`verify:architecture`、`verify:csp-policy`、
  `verify:dependency-usage`、`verify:test-project-membership`、`verify:coverage-policy`、
  `verify:toolchain:policy`、`verify:provider-policy`、`verify:baseline`、`verify:foundation`、
  `verify:release-state`。
- 上の変更をcommitした後のclean working treeで、`build:release-a`（flag OFF）の検証と、
  `test:browser:functional`（flag OFF。4並列。623件が通り、失敗は0件）が通った。
- 同じclean working treeで、emulatorへつなぐbuildを作り、release buildの検証へかけた。検証は、
  emulatorへつなぐbuildであることを理由に、不合格にした（足した検査が、実際の出力で働く）。

残っている項目:

- HTTPSの配信先でのloginと、installした画面への戻り方の確認は、まだである。手順は検証計画12.1に
  ある。このrepositoryは、branchをpushしただけではdeployされないので、確認用の配信先を別に用意する
  必要がある。配信先は、test用projectのFirebase Hostingのpreview channelにする（2026-12-12に利用者が
  決めた）。PCのChromeの分（検証計画12.1の手順1、5、6）は、確かめた。login、reloadの後の保持、
  logout、招待を開いたままのlogin、2つのtabで始めたloginが、期待どおりに動いた。通信先は、
  配信先のほかは2つのhostだけで、実際のCSPのheaderの下で、違反は起きなかった。Androidの分
  （手順2〜4）も、利用者が行った。Chromeのtabでloginが成立し、installした画面の中で始めたloginは
  installした画面へ戻って成立し、install済みの端末のChromeのtabで始めたloginはinstallした画面へ
  戻って成立した（`localhost`でのM0の結果と同じ。設計7.1）。実際の配信先（Vercel）では、確かめていない。
- 上の確認で、loginの1回目の試行のときだけ、Googleから戻る先のURLを、Chromeが「危険なサイト」と
  して止め、loginが成立しなかった。PCでは、時間をおいた2回目からは、警告は出ていない。Androidでも、
  accountを選んだときに同じ警告が出て、利用者が警告を越えて確かめた。2つの端末で出たので、
  PCだけの一時的な判定ではない。理由は切り分けていない（できたばかりのpreview channelのhostで
  あることによるのか、Googleから戻る方式やpageの内容によるのか）。利用者の見立ては、Google側へ
  登録した戻り先の設定が反映される前にloginを試したため、である（時間をおいた後は出ていない）。
  一方で、警告が出ていた間は、配信先のURLを直接開いても止められた。また、channelを消した後、
  端末のAdGuardは、このhostへの通信をすべて止めていた。どちらの説明が正しいかは、確かめていない。
  実際の配信先でも起きるかどうかは、公開の前に確かめる必要がある。記録は
  `artifacts/sharing-m3-https-check-20261212/README.md`にある。
- 同じ確認で、AndroidのChromeでは、Googleから戻ったときに、appが起動を止めた（「安全のためアプリを
  起動できませんでした」。診断codeは`active-worker-identity-mismatch`）。loginは成立していない。
  reloadしても同じ画面のままである。端末のAdGuardを無効にすると、同じ端末でappが起動し、
  loginできた。原因は、USBでつないだ端末で確かめた（2026-12-12）。AdGuardのHTTPS filteringは、
  `sw.js`の先頭へ自分のcodeを足す。そのcodeは、Service Workerが有効になったときと、AdGuardが
  再起動したときに、そのoriginのCache Storageをすべて消す。Service Workerは登録されたまま、
  precacheだけが無くなるので、Service Workerは識別fileを返せず（`IDENTITY_NOT_PRECACHED`）、
  pageは起動を止める。`sw.js`の中身が変わるまで入れ直しが起きないので、reloadでも「更新を再確認」
  でも直らない。loginは関係がなく、2回目以降の訪問で必ず起きる。AdGuardが無くても、Cache Storageを
  消すだけで同じ画面になる（共有より前からある弱点）。
- 上の件の修正として、Service Workerは、precacheが無くなっていたら、networkから入れ直す
  （installと同じ、全部そろうか何も入れないかの要求）。入れ直しは、shellが無いnavigationで始め、
  識別fileの問い合わせは、入れ直しの完了を待ってから答える。入れ直せないとき（offline、配信先が
  別のreleaseへ変わった後）は、今までどおり起動を止める。単体試験と、Cache Storageを消してから
  reloadするbrowser試験を足した（browser試験は、修正前のcodeでは失敗する）。残る制約は2つある。
  AdGuardが有効な端末では、AdGuardが再起動するたびにoffline用の保存が消えるので、その後に
  onlineで一度開くまで、offlineでは起動できない。また、識別fileの問い合わせは2秒で打ち切るので、
  通信が遅いと、入れ直しが間に合わず、1回目だけ起動を止めた画面になることがある（reloadで直る）。
  修正後のbuildは、AdGuardが有効な実際の端末で確かめた。最初の訪問の後にprecacheが消されても、
  reloadで起動し、precacheが戻った。AdGuardを再起動した後のreloadでも、起動した（記録は
  `artifacts/sharing-m3-https-check-20261212/adguard-investigation.md`）。
- 起動を止めた画面がloginの途中で出ると、Googleから受け取った`#id_token`がaddress barに残る。
  この点は、今は変えない（2026-12-12に利用者が決めた）。公開の準備（M6）で改めて決める。
  → 2026-12-14に、起動を止めた画面で取り除く、と利用者が決め、M6で実装した（5.7の実施記録）。
- branchは、pushしてある（PRは作っていない）。
- screen readerでの音声の確認は、行っていない。2026-12-13の利用者の決定で、行わないことにした
  （検証計画13章）。
- 性能は、共有を無効にしたbuild（release-a）で、`npm run test:browser:short`（`short`、各5回、
  全144ケース、全群1並列、retry 0）を流して合格した（2026-12-12。Service Workerの修正の後の、
  cleanな作業ツリー）。run
  `2026-12-12T06-42-23-651Z-859f16f0-b4fd-4805-a2bb-e88422845e24`。一般機能は624件通過・失敗0件・
  skip 54件、`shopping` 16、`range` 20、`drag` 8、`transfer` 100が通過し、4群とも証拠の検証が
  `passed`である。10回（`completion`）では測っていない。共有を有効にしたbuildと、共有中の性能は、
  測っていない（M6で測る）。買い物listの行と並べ替えの部品は変えていない。保存の経路は、参加で
  受け取ったitemをeventとして足すときに、既存のcommitの関数を1回呼ぶだけである。
- 上の測定の前に、同じcommandが2回、性能4群へ進む前に止まった（run
  `2026-12-12T05-16-19-009Z-31545a23-48ad-4fd3-a041-ee14d68d5d44`と
  `2026-12-12T06-13-37-368Z-add01940-6432-4331-9040-4daaf642783e`。一般機能の部分で、fileのdownloadを
  待つ同じ8件が失敗）。2回とも、pathの長い作業ツリー（`.claude/worktrees/`の下）で流していた。
  測定の出力先が深く、試験ごとのfolderのpathが260文字を超えていた。同じcommitを、pathの短い
  作業ツリー（`D:\`の直下）で流すと、8件を含めて通った。pathの長さが原因と考えてよいが、
  Windowsのどの制限に当たったかまでは確かめていない。2回の記録は、失敗のまま残してある。
  性能の測定は、pathの短い作業ツリーで行うこと。
- 同じcommitで、`npm run test:a11y`（2件）と`npm run test:coverage`（mainとの比較でも）が通った。
- 参加previewの画面のkeyboard、focus、zoomの、実際のbrowserでの手動の確認は、行っていない
  （自動試験は、この画面を操作して通っている）。
- side menuから共有を開いた場合の、閉じた後のfocusの戻り先がない。
- loginの前にeventの「共有」を選ぶと、loginの案内になる。loginの後は、一覧からeventを選び直す。
- rulesの試験のworkflow（`sharing-rules`）は、GitHub上では、まだ動かしていない。
- 期限切れの後の延長を止めたrulesは、test用projectへdeployしていない（test用projectのrulesは、
  全拒否のままである）。

利用者が決めた点（2026-12-12。M3の間、判断を待っていた3点）:

- 参加を断られたとき、「満員」と「hostが参加の受付を止めている（`acceptingMembers`がfalse）」は、
  区別しない。今のまま、どちらも`room_full`として、両方の可能性を書いた1つの文で表示する。clientは
  2つを区別できない（参加前の利用者はroom文書を読めず、招待文書にも人数と受付の状態がない）。
  区別するには、rulesかdata modelの変更が要る。M3には、hostが受付を止める画面がないので、その画面を
  作る段階（M5）で、改めて決める。要件の`SHR-JOIN-006`と、上の完了条件へ、この旨を書いた。serverの
  `joinEnabled`がfalseの場合は、今までどおり、`sharing_disabled`として別の文で表示する。
- 参加previewには、人数の上限だけを表示する。現在の人数は表示しない（protocol 3.6のとおり、招待文書に
  現在人数を持たない）。要件の`SHR-JOIN-004`の文を、「人数の上限」へ直した。
- 「共有を始める前」の文面（設計16.1）は、確定済みのまま変えない。文面はマップとホールの設定が共有
  されると書いているが、M3は地図を送らない。M4bで地図が入ると、文面と実際が揃う。それまでの間、
  共有は公開していない（productionでは無効）。

実施項目から変えた点、足した点:

- hostによる終了（終了と、item・member・招待の削除）と、memberの退出を、最小限だけ作った。完了条件の
  「再開または終了」と、結び付けの解除の画面に要るためである。未送信の確認、期限切れの扱いの全体、
  削除の中断と再開は、M5で作る。
- room作成の手順（[protocol](./sharing-feature-protocol.md) 5.1）のうち、日ごとの設定と地図の登録
  （手順4・5）は行わない。M4bで足す。
- loginしているaccountの表示は「ログイン中」だけとした。Googleへ求める情報が本人の識別だけ
  （`SHR-DEC-024`）なので、名前とmail addressは手元にない。
- event一覧の1行は、SDKを読み込むまで、loginの状態を表示しない（「共有を開くと確かめます」と
  表示する）。起動時にSDKを読み込むのは、loginから戻ったとき、招待URLを開いたとき、room linkのある
  端末でlockを持つtabを開いたときだけである。共有を使わない端末では、起動時に通信しない。
- serverへの接続、作成、参加は、lockを持つtabだけで行う。
- 作成前の検査（`domain/shareability.ts`。M1で作った）へ、購入状態と優先度の値の検査を足した。rulesが
  拒否する値を、作成の前に示すためである。
- 同時に2つのloginを始めた場合は、後から始めたものだけが通る（設計7.1）。
- 依存に`uqr`（QRの符号化）と`jsqr`（開発用。QRを読み戻す試験だけで使う）を足した。依存の登録
  （`config/direct-dependency-usage.json`）を変更した。
- architectureの検査（`config/architecture-policy.json`）を2か所変更した。共有moduleで
  `localStorage`を禁じる規則から、loginの間の控えを扱う1 file（`data/signInHandoffStorage.ts`）を
  除いた（`SHR-DEC-033`）。共有の画面、room操作、QRが起動経路から到達しない規則を足した。
- emulatorでclientのroom操作を試験するcommand（`npm run test:sharing-client`）を足した。
  `quality`と通常CIには含めていない（rulesの試験と同じ理由）。
- 複数のbrowserとemulatorで共有を試験するcommand（`npm run test:sharing-browser`）を足した。
  `quality`と通常CIには含めていない。Firebase SDKを読み込めるfileの一覧
  （`config/architecture-policy.json`）へ、emulatorへつなぐ1 file
  （`data/firebaseEmulatorRuntime.ts`）を足した。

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

M4の実装結果（2026-12-12）。作ったものの場所と動きは、[設計](./sharing-feature-design.md) 4章、10章、
13章、17章にある。

購入の記録を変える入口の一覧（実施項目の2番目）:

- 買い物listの行（edit、execute）: 金額、数量、備考、購入状態のmenu、限数の入力、保護の切り替え
- executeの一括の購入状態
- focus mode: 行、一括の購入状態、限数の取り消し
- 限数の未入力の一覧
- 地図のpopup
- 品目の編集dialog
- 追加（1件、一括、spreadsheetの取り込み、重複の解決）、削除、並べ替え、列の間の移動
- eventの更新と再取り込み、優先度とblockの変更、地図の取り込み
- backupとXLSXからの復元、eventの削除と名前の変更、旧dataの整理、日の統合
- 共有roomからのeventの作成、受信した変更の反映、未保存の変更の再開
- 起動時の移行と正規化（保存領域へ直接書いた後、起動時の読み込みで反映する）

「取り込みの画面からの編集」は、2026-12-14に、この一覧から外した。取り込みの画面には編集のための
分岐があるが、その画面を編集のために開く経路が、製品のcodeに無い（編集する品目を渡す呼び出しが
無い）。

どの入口も、保存後の状態を書き換える場所は2つだけである（coordinatorの確定の口と、起動時の
読み込み。`useApplicationSnapshot.ts`）。この2つで保存後の品目をsharing bridgeへ渡すので、入口ごとの
接続は持たない。品目単位の取り消し（undo）は、appにない。

完了条件の確認:

| 完了条件                                        | 確かめた試験                                                                                                                                                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2つ以上のbrowser contextで収束する              | browser（`sharing-sync.spec.ts`。emulatorと実際のrules。executeの行、focus mode、地図のpopup）。emulator（`sharingSync.emulator.test.ts`の「two sync sessions」）。unit（`sharingSync.test.ts`）        |
| 切断、重複、順序の入れ替わりの後に収束する      | unit（`sharingSync.test.ts`の「an unreliable listener」。作り物のserver）。browserの試験は、片方の通信を切って戻す場合だけを扱う                                                                        |
| 古いversion、別room、権限外の構造変更を拒否する | emulator（`sharingSync.emulator.test.ts`。clientの書込がrulesに拒否されること）。rules（`rules-items.test.mjs`。M2）                                                                                    |
| 購入状態と限数購入数の不変条件をrulesで守る     | rules（`rules-items.test.mjs`。M2で作成。M4でrulesは変えていない）。clientは、送る前に同じ条件で止める（`syncOperations.test.ts`）                                                                      |
| 受信で`protectionLevel`の変更と確認dialogがない | unit（`externalItemChanges.test.ts`、`useApplicationSnapshot.sharedItemChanges.test.tsx`）。browser（受信した端末で、保護の表示が変わらず、dialogが出ない。売切にした本人の端末には、既存の確認が出る） |

実施項目から変えた点、足した点:

- 受信の起点を変えた（[protocol](./sharing-feature-protocol.md) 5.3）。「確定済みの最大の`updatedAt`
  以上」を「より後」にし、照合する値を、件数から、件数と`rowVersion`の合計にした。理由は、listenerを
  付けるたびに届き直す件数を0にするためと、更新と削除の取りこぼしも検出するためである。この変更を、
  利用者が承認した（2026-12-13）。
- outboxは作っていない（M5）。送信中の操作は、memoryの中だけにある。送信の途中でtabを閉じた変更は、
  次の起動で「この端末の未送信の変更」として示し、利用者が選んでから送る（設計10.2の末尾の規則）。
- memberの商品内容の変更・追加・削除は、操作の入口で止めて理由を表示する（`SHR-DATA-008`）。
  共有fieldの上限を超える入力は、入力の時点で断って理由を表示する（`SHR-DATA-010`）。画面ごとの
  動きは、設計10.3にある。編集dialogは、memberの端末でも開く（購入状態、金額、備考は変更できる
  ため）。内容の欄だけを、変更できない状態にする。入口で止めるのは、品目を1件ずつ入力・変更・追加・
  削除する画面と、表からの更新である。backupやXLSXからの復元、日の統合、blockの定義の変更のように、
  eventをまとめて書き換える操作は、保存の時点の検査で止まる。
- 通信できない間のhostの商品内容の変更は、購入の記録と同じく、memoryの中で送信を待つ。offlineで
  queueしてよい操作を購入の記録だけに限る規則（`SHR-OFF-001`）は、M5でoutboxと一緒に作る
  （2026-12-13、利用者の決定。それまで、この要件は満たしていない）。
- 「通知を止める」の設定を、端末ごとに、共有専用のdatabaseへ保存する（`SHR-UX-008`。2026-12-13、
  利用者の決定）。次に開いたときも、roomが変わっても、止まったままになる。置き場所は、設計5.2に
  ある（`sharingRoomState`の1件。databaseのversionとstoreの構成は変えていない）。
- memberの`lastSeenAt`を2分ごとに更新する処理（protocol 5.6）を、同期のsessionへ入れた。画面が
  見えている間だけ更新する。
- architectureの検査（`config/architecture-policy.json`）を2か所変更した。同期のsessionが起動経路から
  到達しない規則（`application-startup-no-sharing-sync`）を足した。起動経路に入ってよい共有の部品へ、
  itemの印（`SharingPurchaseMark.tsx`）を足した。
- `npm run test:sharing-client`へ、同期の試験を足した。2つのfileを順に実行する指定を付けた。
- browserの試験の共通の手順を、1つのfile（`tests/sharing-browser/sharingDevices.ts`）へ移した。

通った検査（入口と入力の規則、通知の設定の保存、足した試験を含む。最後のcommitの内容）:
`typecheck`、`lint`、`test:encoding`、`test:unit`（3,558件）、`test:integration`（1,444件）、
`test:worker`（299件）、`test:sharing-rules`（201件）、`test:sharing-client`（19件）、
`test:sharing-browser`（6件）、`test:coverage`、`verify:architecture`、`verify:csp-policy`、
`verify:dependency-usage`、`verify:test-project-membership`、`verify:coverage-policy`、
`verify:provider-policy`。`format:check`は、repositoryのfileについては通る（管理外の
`.claude/launch.json`の1件で失敗する。M1、M3と同じ）。gateを閉じたbuildの出力に、同期の部品、入口の
表示、Firebaseの通信先が入っていないことを確かめた（規則と保存の時点の検査の文は入るが、
呼ばれない。確かめたのは、入口と入力の規則を足した時点である）。

通知の設定の保存を足したcommitの後のclean working treeで、`build:release-a`（flag OFF）の検証と、
`test:browser:functional`（flag OFF。4並列。再試行なし。624件が通り、失敗は0件、skipは54件）が
通った。最初のM4のcommitの後と、入口と入力の規則を足したcommitの後にも、同じ2つが、同じ件数で
通っている。これは機能の確認であり、性能の合格ではない。

accessibilityの試験（`@a11y`の2件）は、同じclean working treeのrelease build（flag OFF）に対して
通った。共有がONの画面を対象にしたaccessibilityの自動検査は、ない。

test用projectでの確認（2026-12-13。利用者の了承を得て行った）:

- rulesとindex定義をtest用projectへdeployし、利用者が別々のGoogle accountでloginした2つのbrowser
  （hostはChrome、memberはアプリ内のbrowser）で、作り物のevent（5件）を共有した。記録は
  `artifacts/sharing-m4-real-check-20261213/README.md`にある。確認の後、rulesを全拒否へ戻し、dataを
  削除した。M4のすべての確認（下の、通信を切った状態の確認と、実際の端末での確認を含む）が終わった
  後に、利用者がconsoleで、collectionが1つも残っていないことを確かめた（2026-12-13）。
- 通った確認: 購入状態の往復と「誰が」の印、通知、hostの数量の変更とmemberのメモの変更、memberの
  入口の停止（数量、追加）、再読み込みの後の一致、「通知を止める」の保存、同時の変更による競合と
  要確認の一覧からの再送、hostの終了の後のmemberの表示。狭い幅（429px、320×640、512×384）で、帯、
  通知、印、要確認の一覧が横にはみ出さない。要確認の一覧は、keyboardで開き、focusが中を巡り、Escで
  閉じて元へ戻る。
- listenerの通信は、`firestore.googleapis.com`への長い接続（SDKのWebChannel）だった。listenerを
  つないだままの約5分で、通信先は`firestore.googleapis.com`と`identitytoolkit.googleapis.com`だけで、
  CSPの違反とconsoleのerrorは出なかった（`SHR-DEC-016`の3つに収まる）。
- 見つけたこと（確認の後に直した。下の「確認で見つけた4件の修正」）:
  1. 「再確認」をkeyboardで押すと、確認の間buttonが無効になり、focusが文書の先頭へ外れる。
  2. 「通知を止める」は、通知が無いときに外すと、欄が消え、focusも外れる。次の通知まで止め直せない。
  3. 要確認の最後の1件を解決すると、一覧と、開いたbuttonが消え、focusが文書の先頭へ外れる。
  4. memberの入口で出る理由のうち、アプリの通知で出すもの（数量、追加、削除、優先度など）は、
     読み上げの対象の場所に出ていない。

確認で見つけた4件の修正（2026-12-13。設計13章）:

- 1: 「再確認」を、確認の間も無効にしない（`aria-disabled`で示し、確認の間の2回目の操作は無視する）。
- 2: 「通知を止める」の欄は、その画面で一度操作したら、通知が無くても消さない。再読み込みの後は、
  これまでどおり、通知が出るか、止めているときに出る。
- 3: 要確認の一覧が閉じたとき、開いたbuttonが無ければ、focusを「再確認」へ移す。同じ原因の
  もう1つの場所（通知を閉じると、閉じるbuttonが通知と一緒に消える）も直した。focusは次の通知の
  閉じるbuttonへ、無ければ「再確認」へ移る。
- 4: 入口で断った理由と、保存の時点で断った理由を、アプリの通知に出すのと同時に、読み上げ用の領域
  （`role="alert"`。画面には描かない）へ入れる。アプリの通知の部品（共有がOFFのbuildでも使う）は
  変えていない。アプリの通知そのものが読み上げられないこと（共有に関係しない通知を含む）は、
  残っている。modalのdialogを開いている間に出た理由が、dialogの外にあるこの領域から読み上げ
  られるかは、screen readerによる（未確認）。
- 試験: 画面（`SharingSync.integration.test.tsx`。focusの5件）、読み上げ用の領域
  （`ItemEntryNotice.integration.test.tsx`）、2つのbrowser（要確認を決めた後のfocus、keyboardでの
  「再確認」、通知が無いときに「通知を止める」を外す、入口の理由が領域に入る）。実際のscreen readerでは
  確かめていない。
- 修正の後に通った検査: `typecheck`、`lint`、`test:encoding`、`test:unit`（3,558件）、
  `test:integration`（1,450件）、`test:worker`（299件）、`test:sharing-browser`（6件）、
  `test:coverage`、`verify:architecture`、`verify:csp-policy`、`verify:dependency-usage`、
  `verify:test-project-membership`、`verify:coverage-policy`、`verify:provider-policy`。gateを閉じた
  buildの出力に、読み上げ用の領域と同期の帯が入っていないことを確かめた。`test:sharing-rules`と
  `test:sharing-client`は、修正の後には実行していない（どちらも、対象のcodeを変えていない）。
- 修正のcommitの後のclean working treeで、`build:release-a`（flag OFF）の検証、
  `test:browser:functional`（flag OFF。4並列。再試行なし。624件が通り、失敗は0件、skipは54件）、
  accessibilityの試験（`@a11y`の2件。同じbuild）が通った。件数は、修正の前と同じである。これは機能の
  確認であり、性能の合格ではない。

確認で気づいた動きについての決定と変更（2026-12-13、利用者の決定。下の「残っていること」に記録した
4つの動きについて）:

- 1（変えた）: 要確認の一覧と「もう一度送る」は、端末が実際に変えた項目だけを対象にする。変えて
  いない項目は、serverの値のままにする。備考だけを書いた端末の再送で、相手が変えた購入の状態が
  戻ることは、なくなった。規則はprotocol 4.3、作りは設計10.4にある。
  - 端末が変えた項目の値を、serverがすでに持っている場合は、要確認にしない。
  - 項目ごとに分けられない場合（限定購入の購入数。端末に「serverと最後に一致した内容」が無い場合）は、
    これまでどおり、その種類の全項目を示して送る。
  - tabを閉じて開き直した後の「前回この端末で行い、まだ送っていない変更」にも、同じ規則を使う
    （端末に保存した「serverと最後に一致した内容」から、変えた項目が分かるため）。
  - operationが運ぶ項目とrulesは、変えていない。
- 2（変えた）: 売切・限定購入にしたときに開く確認（事後通販･頒布可否確認）は、開いている間に、他の人の
  変更で対象の品目が売切でも限定購入でもなくなったら、閉じて、理由をアプリの通知で知らせる。備考へは
  何も書かない。複数の品目が対象のときは、対象でなくなった品目へは書かず、その件数を知らせる
  （設計10.3）。共有していないeventでは、開いている間にlistが外から変わることがないので、動きは
  変わらない。この部品は、共有がOFFのbuildにも入る。
- 3（変えない）: 何も操作しないと、端末が切断に気づくまで1分以上かかることがある動きは、M4では
  変えない。M5で、未送信の変更の保存（outbox）と合わせて見直す（5.6の実施項目へ足した）。
- 4（変えた）: 招待を開いたtabが共有の送受信の担当でない場合、そのtabが担当を取る。担当だったtabは、
  閉じたときと同じ扱いになり（送受信を止め、共有中のeventを編集不可にする）、共有の画面に
  「担当が別のタブへ移りました」と示す（設計11章）。担当を取られたtabは、自分からは取り返さない。
- 試験:
  - 1: unit（`syncOperations.test.ts`の`touchedItemChanges`、`sharingSync.test.ts`の競合と再起動後の
    6件）、画面（`SharingSync.integration.test.tsx`。一覧に並ぶ項目と再送）、2つのbrowser（memberが
    備考だけ、hostが購入の状態を変えた後の再送で、両方が残る）。
  - 2: 画面の部品（`usePostEventCheckStaleTargets.integration.test.tsx`）、2つのbrowser（hostの確認が
    開いている間にmemberが購入済にすると、閉じて理由が出て、備考は空のまま）。listの画面と、focus modeの
    画面（hostが集中モードで売切にして確認が開いている間に、memberが購入済にする）での動きを、browserで
    確かめた。
  - 4: unit（`sharingTabLock.test.ts`。lockの移動、元のtabの復帰、拒否されたとき）、統合
    （`sharingRuntime.integration.test.ts`、`SharingPanel.integration.test.tsx`、`sharingBridge.test.ts`、
    `sharingSync.test.ts`。担当が移ったtabが送受信を止め、未送信の変更を要確認に出す）、2つのbrowser
    （1つの端末の2つのtab。2つ目のtabで招待を開き、loginして参加できる。1つ目のtabに案内が出る）。
- 見ていないもの: iOSでの4の動き（Androidの実際の端末では、下のemulatorでの確認で見た）。
  `steal`を使えないbrowser。担当を取られた
  tabに未送信の変更がある場合の、browserでの動き（unitの試験だけ）。実際のscreen readerでの、2の通知の
  読み上げ（アプリの通知そのものは読み上げられない。既存の制限）。
- 変更の後に通った検査（commitの前の作業ツリー）: `typecheck`、`lint`、`format:check`、`test:encoding`、
  `test:unit`（3,577件）、`test:integration`（1,461件）、`test:worker`（299件）、`test:sharing-browser`
  （8件）、`test:sharing-client`（19件）、`test:coverage`、`verify:architecture`、`verify:csp-policy`、
  `verify:dependency-usage`、`verify:test-project-membership`、`verify:coverage-policy`、
  `verify:provider-policy`。`test:sharing-rules`は実行していない（rulesを変えていない）。
- commitの後のclean working treeで行った検査（flag OFF。2026-12-13）:
  - `build:release-a`の検証は、通った。
  - `test:browser:functional`（4並列。再試行なし）は、3回流した。1回目と2回目は、623件が通り、1件が
    失敗した（skipは54件）。失敗したのは別々の試験で、どちらも、試験の最初にpageを読み込むところで
    止まった（1回目は`edit-execute-range-selection.spec.ts`の1件で、browserが`ERR_NO_BUFFER_SPACE`を
    返した。2回目は`cross-feature-consistency.spec.ts`の1件で、画面が「読み込み中...」のまま時間切れに
    なった）。3回目は、624件が通り、失敗は0件だった（skipは54件）。
  - 失敗した2件を、同じbuildに対して5回ずつ流すと、すべて通った。所要時間は、これまでのcommitでの
    実行と同じ範囲だった。失敗の原因は、特定していない。この変更が原因である証拠は見つかって
    いないが、PCの一時的な状態であると確かめてもいない。
  - accessibilityの試験（`@a11y`の2件）は、3回目のbuildに対して通った。
  - これは機能の確認であり、性能の合格ではない。
- 性能は、この変更の後に測り、合格した（下の「残っていること」の性能の項にある）。2の部品は、listと
  focus modeの画面に、対象の品目とlistを見比べる処理を1つ足す（確認を開いていない間は、何も
  比べない）。

M4の時点で残っていること:

- 性能は、共有を無効にしたbuild（release-a）で、`npm run test:browser:short`（`short`、各5回、
  全144ケース、全群1並列、retry 0）を流して合格した（2026-12-13。test用projectでの確認の記録までを
  含む、cleanな作業ツリー）。run
  `2026-12-12T23-56-21-180Z-8d5e0bd2-0dda-4de4-a957-f7938be795b0`。一般機能は624件通過、`shopping` 16、
  `range` 20、`drag` 8、`transfer` 100が通過し、4群とも証拠の検証が`passed`である。最も遅い値は、
  `shopping`が中央値37.7ms・95%点46.8ms（基準65／100ms）、`range`が72.3ms・82.8ms、`drag`が
  64.7ms・78.7ms、`transfer`が96.7ms・102.4ms（3群の基準は160／160ms）だった。10回（`completion`）
  では測っていない。共有を有効にしたbuildと、共有中の性能（行ごとの「誰が」の印の購読、保存前の
  検査）は、測っていない（M6で測る）。
- 上の性能の測定は、確認で見つけた4件を直す前のものである。4件の修正は、共有を無効にしたbuildの
  出力には入らない（同期の帯と読み上げ用の領域は、共有がONのbuildだけにある）。
- 4件の修正の後にも、同じ条件（共有を無効にしたbuild、`npm run test:browser:short`、各5回、
  全144ケース、全群1並列、retry 0、`D:\`の直下の作業ツリー）で測り、合格した（2026-12-13。修正と
  その後の検査の記録までを含む、cleanな作業ツリー）。run
  `2026-12-13T08-19-35-498Z-c3298f58-c225-49c9-b560-942b06e49fec`。一般機能は624件通過・失敗0件・
  skip 54件、`shopping` 16、`range` 20、`drag` 8、`transfer` 100が通過し、4群とも証拠の検証が
  `passed`である。最も遅い値は、`shopping`が中央値32.7ms・95%点38.8ms（基準65／100ms）、`range`が
  68.9ms・72.6ms、`drag`が64.6ms・77.2ms、`transfer`が109.3ms・114.7ms（3群の基準は160／160ms）
  だった。上の測定とは別の記録である。各5回の記録どうしは、変更前後の比較には使わない。10回
  （`completion`）では測っていない。共有を有効にしたbuildと、共有中の性能は、測っていない（M6で
  測る）。
- 2026-12-13の決定による変更（上の決定1・2・4）の後にも、同じ条件で測り、合格した（2026-12-13。
  変更とその後の検査の記録までを含む、cleanな作業ツリー）。決定2の部品が、共有を無効にしたbuildの
  listとfocus modeに入るためである。run
  `2026-12-13T12-49-12-150Z-887211b0-50ae-44d6-a017-6ccdc593ee06`。一般機能は624件通過・失敗0件・
  skip 54件、`shopping` 16、`range` 20、`drag` 8、`transfer` 100が通過し、4群とも証拠の検証が
  `passed`である。最も遅い値は、`shopping`が中央値36.7ms・95%点53.7ms（基準65／100ms）、`range`が
  72.1ms・73.8ms、`drag`が71.3ms・89.3ms、`transfer`が111.7ms・130.9ms（3群の基準は160／160ms）
  だった。上の2つの測定とは別の記録である。各5回の記録どうしは、変更前後の比較には使わないので、
  前の測定との値の差が何によるかは、判断していない。10回（`completion`）では測っていない。共有を
  有効にしたbuildと、共有中の性能は、測っていない（M6で測る）。
- 実際のscreen readerと、200% zoomでの確認は、行っていない。2026-12-13の利用者の決定で、どちらも
  行わないことにした（このアプリは、screen readerでの運用と、browserの200% zoomでの運用を前提に
  しない。表示の大きさは、アプリ内の表示設定で変える。`AGENTS.md`と検証計画13章に書いた）。この
  節と、M3までの節にある「screen readerでは未確認」「200% zoomに当たる幅」の記述は、当時の記録
  として残す。既存の自動検査と、読み上げ用の領域の実装は、取り除かない。
- iOSでの確認は、行っていない。2026-12-13に利用者が、今回は行わないと決めた（iOSは、MVPの対象外で
  ある）。別の端末は、Androidの端末1台で、下の機内モードの確認だけを行った（HTTPSの配信先からの
  確認は、M4では行っていない）。
- 通信を切った状態での変更と再接続は、test用projectで確かめた（2026-12-13。利用者の了承を得て
  行った。4件の修正の後のcommit。hostはアプリ内のbrowser、memberはChromeで、利用者がDevToolsで
  memberのtabだけを切った。記録は`artifacts/sharing-m4-real-check-20261213/offline-reconnect.md`）。
  - 通った確認: 切っている間の帯の表示（接続待ち、未送信の件数）と操作。互いの変更が届かないこと。
    戻すと、操作なしで続きが行われ、重なっていない変更は自動で送られ、重なった変更は、serverの値に
    なって要確認に出ること。要確認の一覧からの再送と破棄。切ったままの再読み込みの後、端末の変更が
    残り、再接続の後に「前回この端末で行い、まだ送っていない変更」として要確認に出ること。
  - 気づいた点（直していない）: 通信が切れている間、FirestoreのSDKが`www.google.com`の画像
    （接続の診断用）を読もうとし、CSPの`img-src`が止める（設計7.5）。再読み込みの後は、再接続まで、
    帯に未送信の件数が出ない（outboxはM5）。hostで売切にしたときに開く確認のdialogは、他の人の変更で
    その品目が売切でなくなっても、開いたままになる（「記録」を押したときの動きは未確認）。この動きは、
    上の決定2で変えた。
  - 1回目の確認の「CSPの違反は出なかった」のうち、Chromeの分は、根拠が足りていなかった（拡張機能
    経由のconsoleの読み取りは、CSPの違反を拾わない）。アプリ内のbrowserの分は有効である。今回は、
    違反のeventを受け取る形で確かめ、`connect-src`の違反が無いことを見た。
  - test用projectでは見ていないもの: hostの側を切る場合（`SHR-OFF-001`）、金額やメモどうしの競合、
    切っている間のtabの終了、1時間を超える切断、実際の端末の圏外。前の3つは、下のemulatorでの確認で見た。
    実際の端末は、下の機内モードの確認で見た。
- test用projectで見ていなかった場面を、emulatorと2つのbrowserで動かして、動きを見た（2026-12-13。
  一時的な試験で、repositoryには残していない。通信は`setOffline`で切った。合否の試験ではない）。
  - hostの側を切る: 購入の記録と数量の変更は、どちらも「未送信」として待ち、戻すと自動で送られる
    （`SHR-OFF-001`が未達である今の動き）。同じ品目でmemberが購入の状態を変えていた場合、hostの数量の
    変更は要確認になる（項目は数量だけ）。「もう一度送る」で数量が確定し、memberの購入の状態は残る。
  - hostが切れている間に数量を変えてtabを閉じる: 開き直すと「前回この端末で行い、まだ送っていない変更」
    として要確認に出る。決めるまで、hostの画面は端末の値、memberの画面はserverの値を表示する。
  - memberが切れている間に変えてtabを閉じる: 開き直すと、変えた品目が同じ形で要確認に出る。
  - 備考どうし、金額どうしの競合: 要確認に、項目（備考、金額）ごとに端末の値とserverの値が並ぶ。
    「もう一度送る」と「サーバーの内容にする」は、どちらも両方の端末が一致して終わる。
  - 同じ品目の別の項目（memberが備考、相手が購入の状態）: 競合になる。購入の記録は4 fieldを1つの単位
    として送るためである。要確認には、memberが変えていない購入の状態も「この端末の変更」として並び、
    「もう一度送る」を選ぶと、相手の購入の状態（購入済、欠席）が、memberの端末の値（未購入）へ戻る。
    今の作りどおりの動きだが、利用者には分かりにくい。この動きは、上の決定1で変えた。
  - 売切にしたときの確認のdialog（事後通販･頒布可否確認）: 開いている間に相手がその品目を売切で
    なくしても、開いたままになる。「記録」を押すと、回答が備考へ書き足されて相手へ届き、購入の状態は
    相手の値のまま変わらない（errorも要確認も出ない）。売切でない品目の備考に、回答が残る。
    memberが売切にして回答する場合は、通常どおり届く。この動きは、上の決定2で変えた。
- 実際の端末の機内モードでの変更と再接続を、test用projectで確かめた（2026-12-13。利用者の了承を得て
  行った。hostはPCのアプリ内のbrowser、memberは利用者のAndroidの端末のChromeで、USBの転送で
  `localhost:4195`を開いた。利用者が機内モードを切り替え、端末の操作はUSB経由のscriptのclickで行った。
  記録は`artifacts/sharing-m4-real-check-20261213/real-device-airplane-mode.md`）。
  - 通った確認: 端末での参加と取り込み。機内モードの間の帯の表示（接続待ち、未送信の件数）と操作。
    戻すと、操作なしで続きが行われ、重なっていない変更は自動で送られ、重なった変更は要確認に出ること。
    要確認の一覧（幅360pxに収まる）からの再送。機内モードの間に変更してtabを閉じ、戻して開き直すと、
    「前回この端末で行い、まだ送っていない変更」として要確認に出ること。
  - 気づいた点（直していない）: 何も操作しないと、端末が切断に気づくまで1分以上かかり、その間、帯は
    「同期済み」のままになる（変更を送ろうとした場合は16秒）。端末は、機内モードの間も
    `navigator.onLine`で「通信あり」と報告した（VPNのアプリが動いていた。原因は切り分けていない）。
    招待が新しいtabで開くと、先に開いたtabが共有の送受信の担当を持っているため、先のtabを閉じるまで
    参加の欄が出ない（案内は出る）。切断に気づくまでの時間は、上の決定3（M5で見直す）、招待とtabは、
    上の決定4で変えた。
  - 見ていないもの: 指での操作、TalkBack、電波が弱い場所での圏外、mobile dataだけの接続、端末をhostに
    する場合、installしたPWA、iOS。
- 実際の端末で、招待を開いたtabへ担当が移る動き（決定4）を、emulatorで確かめた（2026-12-13。利用者の
  選択で、test用projectではなく、PCのemulatorを使った。PCで、AuthenticationとFirestoreのemulator、
  emulator用のbuildの配信、hostのbrowserを動かし、利用者のAndroidの端末のChromeを、USBの転送で
  つないだ。loginは、自動試験と同じ作り物のloginで、端末のアプリのtabから出るGoogleのloginの画面への
  要求にだけ、PCから答えた。配信には、自動試験と同じく、本番のCSPを付けていない。端末では、
  service workerが動いていた。test用projectへは、何もdeployせず、何も書いていない）。
  - 通った確認: 端末の1つ目のtabでアプリを開くと、そのtabが担当になる。利用者が、PCの画面のQRコードを
    端末のカメラで読み取ると、招待が新しいtabで開き、そのtabが担当を取った。1つ目のtabには、
    「担当が別のタブへ移りました」と出た。loginの往復の後も2つ目のtabが担当のままで、参加のpreviewが
    出て、参加と取り込みが終わった（幅360pxで、横のはみ出しはない）。2つ目のtabへ、hostの購入の記録が
    届き（「誰が」の印が出る）、端末で書いた備考がhostへ届いた。1つ目のtabを前面にしても、担当を
    取り返さず、その後も2つ目のtabが受信した。
  - 気づいた点: hostが共有ルームの画面を開いたままにしていると、memberが参加しても、その画面の
    「人数」と「参加者」は変わらなかった（開き直すと、2人になる。同期の帯には、参加の通知が出る）。
    この動きは、下の決定（共有ルームの画面の参加者）で変えた。
  - 見ていないもの: 本物のGoogleのloginの画面との往復、HTTPSの配信先、本番のCSP、指での操作（QRコードを
    読み取った後の操作は、USB経由のscriptのclickで行った）、担当を取られたtabに未送信の変更がある場合、
    iOS。
  - 後始末: 端末のChromeの、確認用のorigin（`127.0.0.1:4174`）の保存領域とservice workerを消し、残りが
    無いことを確かめて、アプリのtabを閉じた。USBの転送を外し、emulatorと配信を止め、emulator用の
    buildを消した。
- 共有ルームの画面の参加者（2026-12-13の利用者の決定。上の確認で気づいた点）: 開いたままの
  共有ルームの画面でも、参加者の増減が分かるようにした。利用者が選んだのは「参加者が変わったら
  読み直す」である。roomを読み直すと、品目（最大300件）も読み直すことになるので、読み直さず、この
  tabの同期がすでに受け取っている参加者の一覧を、その画面の「人数」と「参加者」へ表示する形にした
  （serverの読取は増えない。設計13章）。同期がそのroomを追っていないtab（担当でないtab、取り込む前の
  room、loginしていない端末）と、一覧がまだ届いていない間は、画面を開いたときに読んだ内容を表示する
  （今までと同じ）。期限、状態、招待は、今までどおり、開いたときに読んだ内容である。
  - 試験: 画面（`SharingFlows.integration.test.tsx`。参加と退出が表示へ出ること、一覧が届いていない間と
    追っていないtabでは読んだ内容を表示すること、serverへ何も求めないこと）、2つのbrowser
    （`sharing-rooms.spec.ts`。hostが画面を開いたままで、memberの参加が表示へ出る）。
  - 変更の後に通った検査（commitの前の作業ツリー）: `typecheck`、`lint`、`format:check`、`test:encoding`、
    `test:unit`（3,577件）、`test:integration`（1,462件）、`test:worker`（299件）、`test:sharing-browser`
    （8件）、`test:coverage`、`verify:architecture`、`verify:csp-policy`、`verify:dependency-usage`、
    `verify:test-project-membership`、`verify:coverage-policy`、`verify:provider-policy`。
  - clean working treeで行った検査（flag OFF。2026-12-14）: `build:release-a`の検証（source clean、
    exact source）、一般機能のbrowser試験（4並列・再試行なし。624件通過・失敗0件・skip 54件）、a11y
    （2件通過）。commitの前だったので、作業ツリーと同じ内容を`D:\`の直下の一時作業ツリーへ取り出して
    流した（branchへはcommitしていない。buildの識別子は、その一時的な内容のものである）。機能の確認で
    あって、性能の合格ではない。
  - 性能の測定は、この変更の後には実行していない（性能未確認。変えたのは、共有の画面の中の部品で
    ある）。実際の端末でも確かめていない。
- `AGENTS.md`の「screen reader と 200% zoom を利用の前提にしない」の節は、利用者の指示（screen readerの
  分）より広く書いた（200% zoomの前提と、自動検査・keyboardなどの確認を残す行）。利用者は、今のまま
  残すと決めた（2026-12-13）。
- 一括の操作と、editのlistからの購入の記録の変更は、browserの試験では操作していない（拾う場所が
  1つであることは、unitの試験で確かめている）。
- 既存の「別のタブで共有中」の表示（`SharingStatus`）は、executeの画面で、左端の縦の帯に文字の
  先頭が隠れる。同期の帯は、左の余白を広げて避けた。`SharingStatus`は直していない。

### 5.5b M4b — 地図とrouteの共有

地図の配布を先に作り、routeの共有を後に作る。

M4bを始める前に行うと決めた、M4までの実装の修正（9.3のNo. 1、9、10、12、14）は、済んでいる
（9.5）。その測定で分かった、readの多い2か所も直した（9.5の「読取を減らす変更」）。

実施項目（地図）:

- 地図を詰めた形のJSONにして圧縮し、切り分けて送る処理と、受け取って検査・展開する処理を、workerで
  作る。browserの標準の圧縮機能を使い、依存を追加しない。
- room作成の手順へ、日ごとの設定と地図の送信、送信後の照合を加える。上限を超える地図を作成前に示す。
- 参加の手順へ、地図の受信と、同じ名前の地図を置き換える確認を加える。
- 受け取った地図、hall定義、日ごとの設定を、専用の依頼でlocal eventへ反映する。地図の再取り込みの
  処理を使わず、表示位置と回転を保つ。
- hostの、block定義とhall定義の編集、地図の再取り込み、地図の選択、hallへの手動割り当ての変更を拾い、
  まとめて送る。memberの端末では、これらの入口を止める。

実施項目（route）:

- routeを別の端末で再現するのに必要な値を、routeの計算の入力から確定し、protocolへ反映する。
- 実行列、hallの順番、訪問順の確定を拾い、対象の日のrouteに未送信の印を付ける。まとめて、最後の
  状態だけを送る。
- 地図の画面へ、routeを見るmemberの選択を加える。選んだmemberの回る順番を既存のrouteの計算へ渡して
  描く。端末の実行列へは書き込まない。
- routeの受信は、1人分に限らず、複数のmemberを同時に監視できる形で作る（後の版の、他のmemberの
  実行列の印のため。`SHR-DEC-034`、
  [設計案](./sharing-feature-member-marks-proposal-20261214.md) 11章）。最初の版で監視するのは、
  選んだmemberだけのままとする。
  - 次の版で、全員の監視と、印とfilterを作った（2026-12-17。要件4.12の`SHR-MARK-001`〜
    `SHR-MARK-008`。段ごとのcommit、案と違う点、実行した検査、確かめていないことは、同じ別紙の
    15章にある）。性能と、読み書き回数は、測っていない。
- 退出、remove、終了のときに、routeをserverから削除する。

完了条件:

- hostの地図とhallが、memberの端末で同じ内容（hashが一致）になる。hallのIDがhostと一致する。
- 壊れた地図、上限を超える地図、版の合わないpartを反映しない。その場合も購入の記録の共有が続く。
- hostがblockやhallを変えると、memberの端末へ届く。memberの表示位置と回転が保たれる。
- memberの端末で、共有中のeventの地図、block、hallを変更できない。
- 2つ以上のbrowser contextで、他のmemberのrouteが、そのmemberの端末と同じ訪問順で表示される。
- 他のmemberのrouteを見ても、自分の実行列と保存内容が変わらない。
- 実行列の操作の性能が、共有中も基準を満たす（手動測定。測るまでは性能未確認）。

実施記録（2026-12-14。commitの前の作業ツリー。起点は`f892311`）:

作ったもの（fileの一覧は設計4章、動きは設計10.6・10.7・13章、文書の形はprotocol 3.8〜3.11・5.1・
5.7〜5.9）:

- 地図: 詰める・圧縮・切り分け・展開・検査のworker、作成の手順の日ごとの設定と地図の送信と照合、
  作成の前の「配る地図」「配らない地図と理由」の表示、取り込みのときの置き換えの確認、専用の依頼に
  よる反映、hostの変更をまとめて送る処理、memberの受信、memberの入口の停止。
- route: 送る値の確定（実行列の並び、hallの順番、hallごとの訪問順）、まとめて最後の状態だけを送る
  処理、地図の画面のmemberの選択と一覧、memberのUIDの集合で指定する監視（画面が指定するのは選んだ
  1人）、退出と終了でのserverからの削除。
- `firebase/firestore.rules`とindexは、変えていない（M2で作ったrulesが、protocolの定義どおりで
  あることを、emulatorの試験で確かめた）。追加した依存はない。

完了条件ごとの確認:

| 完了条件                                                                           | 確かめた試験                                                                                                                                           |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 地図とhallが同じ内容（hashが一致）、hallのIDが一致                                 | `sharingMapRouteSync.test.ts`、`sharingMapRouteSync.emulator.test.ts`、`sharing-maps-routes.spec.ts`                                                   |
| 壊れた地図、上限を超える地図、版の合わないpartを反映しない。購入の記録の共有が続く | `mapCodec.test.ts`、`sharingMapRouteSync.test.ts`、`sharingMapRouteSync.emulator.test.ts`（壊れたpart）                                                |
| hostの変更がmemberへ届く。表示位置と回転が保たれる                                 | `externalMapLayoutAdapter.test.ts`、`sharingMapRouteSync.test.ts`、`sharingMapRouteSync.emulator.test.ts`、`sharing-maps-routes.spec.ts`（地図の選択） |
| memberの端末で、地図、block、hallを変更できない                                    | `sharing-maps-routes.spec.ts`（取り込み、block定義、hall定義、地図の選択）、`ItemEditDialog.sharedHall.integration.test.tsx`、emulator（書込の拒否）   |
| 2つ以上のbrowser contextで、同じ訪問順で表示される                                 | `sharing-maps-routes.spec.ts`（一覧の並びを、memberの端末の訪問先リストと比べる）                                                                      |
| 他のmemberのrouteを見ても、実行列と保存内容が変わらない                            | `sharing-maps-routes.spec.ts`（`executeModeItems`、`eventLists`、`eventConsistency`の保存内容を前後で比べる）、`sharingMapRouteSync.test.ts`           |
| 実行列の操作の性能                                                                 | 共有を無効にしたbuildで測った（下の「性能の測定」。3回のうち2回が不合格、1回が合格）。共有中の性能は、測っていない                                     |

文書に無く、実装で決めた点（2026-12-14に、利用者が13点とも今の実装のままとすると決めた。変える
場合は、codeと文書を一緒に直す）:

1. hallの形と、clientの上限（protocol 3.8。hall 50件、頂点200点、名前100文字など）。
2. 日ごとの設定の中身（protocol 3.10）。対象の日は名前の順に10日まで。11日目以降と、名前が40文字を
   超える日は配らず、その日のrouteも送れない。
3. routeの文書の中身（protocol 3.11）。経路の設定（始点など）は、今の計算が使っていないので送らない。
   実行列が空で、まだ送っていない日は、文書を作らない。
4. 配る地図の選び方（日が使っている地図を先に、残りを名前の順に、6枚まで）と、配らない場合
   （名前が40文字を超える、hallが範囲に収まらない、圧縮後に上限を超える、7枚目以降）。
5. hostが消した地図は、roomから外れるが、memberの端末には残る。
6. まとめる間隔は、地図もrouteも、最後の変更から3秒（`SHR-DEC-031`は「数秒」）。
7. 参加の手順の中では地図を受け取らず、取り込みの後に同期が受け取る。置き換えの確認は、結び付ける
   先のeventに同じ名前の地図がある場合だけ出す。
8. `SHR-ROUTE-002`の「一覧」は、地図の横に出す、表示のみの訪問先の一覧とした（既存の部品
   `MapVisitListPanel`。これまで、開く入口が無かった）。memberを選んでいる間は、headerの
   「訪問リスト」もこの一覧を開き、自分の訪問先リストは開かない。
9. memberを選んでいる間、地図からの実行列の変更とhallの順番の変更は行わない（理由を示す）。受け取る
   前と、そのmemberが共有していない日は、routeを描かない。
10. memberの入口で止めたのは、地図の取り込み、block定義・hall定義・簡易hallの編集、その日に使う
    地図の選択、品目の編集dialogのhallの選択である。日の統合と、旧形式の解決のdialogは止めていない。
    保存の時点の検査は足していない（入口を通らない変更は、同期がhostの内容へ戻す）。
11. 同期の帯の1行目は、地図や回る順番に未送信や問題がある間、「同期済み」と出さない（設計13章の
    文言）。
12. 目録、日ごとの設定、routeの文書の最上位にある、知らないfieldは、読み飛ばす（拒否しない）。
    その下の値（hall、日、hallの参照）は、知らないfieldがあれば読めないものとして扱う。
13. 日ごとの設定の文書が読めない形の場合、hostの端末は、その文書を書き直さずに止める。

10については、止めていない2つのdialog（日の統合、旧形式の解決）も止める案を示したうえで、止めない
ままと決めた。完了条件の「memberの端末で変更できない」のうち、この2つの入口は対象に入っていない。

文書と違う点、作っていないもの:

- removeのときのrouteの削除（実施項目）は、M4bでは作っていない。hostがmemberを外す操作が、clientに
  無かったためである（9.3のNo. 8）。退出と終了での削除は作った。removeの操作と、そのときのrouteの
  削除は、M5で作った（5.6）。
- 「地図の受信の進み具合」は、参加の画面ではなく、同期の帯に出る（上の7）。
- 設計10.7の「routeの計算のcacheへの影響を測る」は、測っていない。
- 検証計画6.2bのうち、実際の大きさの地図と15万マスの地図での記録、マス目の範囲が変わった場合の
  表示位置は、試験していない（検証計画6.2bの末尾）。
- 6章の表にあった`useMapEditorCommands.ts`、`useMapRouteCommands.ts`、`mapDataPersistence.ts`は、
  変更していない（6章の末尾）。

実行した検査（2026-12-14。この作業ツリーで実行した）:

| 検査                           | 結果                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| `npm run typecheck`            | 通過                                                                               |
| `npm run lint`                 | 通過（warning 0件）                                                                |
| `npm run format:check`         | repositoryのfileは通過。git管理外の`.claude/launch.json`だけがwarnで、exit 1になる |
| `npm run test:encoding`        | 通過（1413 file）。未追跡のfileは、BOM、改行、文字化けを別に確かめた               |
| `npm run verify:architecture`  | 通過（458 file、例外0件）                                                          |
| `npm run test:unit`            | 3950件通過（skip 29件）                                                            |
| `npm run test:integration`     | 1538件通過（skip 88件）                                                            |
| `npm run test:worker`          | 307件通過                                                                          |
| `npm run test:sharing-rules`   | 通過（rulesは変えていない）                                                        |
| `npm run test:sharing-client`  | 29件通過（3 file。うち地図とrouteは10件）                                          |
| `npm run test:sharing-browser` | 12件通過（3 file。うち地図とrouteは2件）                                           |

`sharing-sync.spec.ts`の準備の手順へ、地図の置き換えの確認の操作を足した（地図を持つ2台の試験が、
足した確認で止まったため。製品の動きは、上の7のとおりである）。

確かめていないこと:

- 共有を有効にしたbuildと、共有中の性能（完了条件の「共有中も基準を満たす」）は、測っていない
  （M6で測る。5.5と同じ扱い）。下の測定は、共有を無効にしたbuildのものである。
- a11yとcoverageは、実行していない。

性能の測定（2026-12-14。commit `9063f2b`。利用者の指示で実行した）:

- 条件は、5.5の測定と同じである。共有を無効にしたbuild（release-a）、`npm run test:browser:short`
  （`short`、各5回、全144ケース、全群1並列、retry 0）、`D:\`の直下の一時作業ツリー（clean）。
- 3回流した。1回目と2回目は**不合格**で、3回目が合格した。どれも独立したrunで、成功した分だけを
  補ってはいない。不合格の2回を、合格へ読み替えない。

| run                                                             | 結果   | 内容                                                                                                                          |
| --------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `2026-12-14T04-36-54-019Z-d1776b71-2c42-4774-a0b9-71130e06254d` | 不合格 | 一般機能624、`shopping` 16、`range` 20、`drag` 8は通過。`transfer`は99件通過、1件が失敗                                       |
| `2026-12-14T05-30-30-588Z-8bf6e3a0-556d-4e1b-839c-2d31bbf1e737` | 不合格 | 同上。`transfer`は99件通過、1件（1回目とは別の件）が失敗                                                                      |
| `2026-12-14T06-55-19-334Z-8bb2b195-281f-4f99-b4f3-0910d2e0ec71` | 合格   | 一般機能624件通過・失敗0件・skip 54件。`shopping` 16、`range` 20、`drag` 8、`transfer` 100が通過。4群とも証拠の検証が`passed` |

- 合格したrunの最も遅い値は、`shopping`が中央値43.3ms・95%点44.1ms（基準65／100ms）、`range`が
  70.5ms・75.6ms、`drag`が64.3ms・80.2ms、`transfer`が98.3ms・100.7ms（3群の基準は160／160ms）
  だった。`transfer`の保存の補助は51.2ms・55.9msだった。`shopping`の値は、2種類の時計（`summary`と
  `uiSummary`）のうち、遅い方である。
- 不合格の2件は、時間の基準を超えたのではない。どちらも`shopping-transfer-terminal.performance.spec.ts`
  の1件（1回目は「terminal native same-column frame」の4回目の採取、2回目は「terminal touch cancel
  response」の3回目の採取）で、測定の前の準備（新しいbrowser contextでアプリを開き、backupを復元する
  ところ）で、アプリが15秒以内に起動しなかった。1回目は、復旧の画面（診断code
  `first-install-identity-unavailable`。最初の起動で、release identityを通信で取れなかった）が出て
  いた。2回目は、`index.html`の「読み込み中...」のままだった。その件は、採取が欠けた。
- 原因は、特定していない。分かっていることは、次のとおりである。
  - M4bは、起動の経路（`src/pwa`、`public`、`scripts`、`vite.config.ts`）を変えていない。失敗は、
    Reactの画面が出る前（M4bで変えたcodeが動く前）に起きている。
  - 同じ種類の失敗（試験の最初のpageの読み込みで止まる。`ERR_NO_BUFFER_SPACE`、「読み込み中...」の
    まま時間切れ）は、M4bより前のcommitでも、このPCで起きている（5.5の2026-12-13の記録）。
  - 診断として、同じbuildで、失敗したspecだけを4回（各12件）、`transfer`の群だけを1回（100件）流すと、
    すべて通った。診断は、合格の証拠ではない。
  - M4bが原因である証拠は見つかっていないが、PCの一時的な状態であると確かめてもいない。
- 各5回の記録どうしは、変更前後の比較には使わない。10回（`completion`）では測っていない。
- 3回のrunの記録は、作業ツリーの`artifacts/dnd-selection-rendering/after/<run>`（git管理外）に写した。
  診断の記録は、`artifacts/dnd-selection-rendering/diagnostic/sharing-m4b-transfer-20261214/`にある。
- 実際の端末、実際のGoogle login、test用projectでの確認は、行っていない（emulatorだけを使った）。
  画面確認用のevent data（実際の大きさの地図）での配布も、行っていない。
- 狭い画面（幅360px）では、帯と一覧が画面の幅に収まることと、一覧を閉じると帯の操作へ届くことを、
  browserの試験で確かめた。画面を目で見る確認は、行っていない。

### 5.6 M5 — offline・lifecycle

実施項目:

- 購入の記録のcommandを共有databaseのoutboxへ保存する。
- timeout、応答喪失、Auth token更新、再接続、reloadを処理する。
- 通信が切れたことを、操作が無くても早く示す方法を見直す（M4の実際の端末での確認で、気づくまで
  1分以上かかった。2026-12-13の決定で、M5へ送った）。通信量と電池への影響を見て決める。
- 共有sessionの開始時に、local eventと（server replica＋outbox）の差を検出して示す。
- 一般memberの退出、hostの終了必須規則、期限切れ、招待失効、全write停止を処理する。
- 2026-12-14の決定で加えた項目（9.3）:
  - 同期を始めるときにserver gate（`sharingConfig/runtime`）を1回読み、閉じていれば受信も止めて、
    理由を示す。
  - 無料枠の超過の後は、受信のつなぎ直しも10分待ちにし、同期の帯に、上限へ達したことを示す。
  - 再試行の待ち時間に、jitter（±20%）を足す。
  - 招待を削除するだけの操作（「招待を止める」）を作る。
  - hostによるmemberのremoveの操作と画面を作る（memberの一覧の「外す」と、確認）。外したmemberが
    招待URLを持っていれば入り直せるので、招待の作り直しを案内する。
- offline中に変わった自分のrouteと、hostの未送信の地図・hallの変更を、再接続後に最後の状態で送る。
- hostの終了時にserver上のdataを削除し、途中で止まった削除を再開できるようにする。
- 端末単位の明示的fallback後はsenderを停止し、local変更を旧roomへ自動再投入しない。
- 既存XLSX exportをfallback時の退避手段として案内する。

完了条件:

- offline、sleep、reload後もoutboxが失われず、重複副作用がない。
- `outcome_unknown`を成功または通常pendingとして誤表示しない。
- 退出／終了／失効後のoutboxを自動送信しない。
- 共有障害時も既存local eventを閲覧・編集・exportできる。

実施記録（2026-12-14。branch `claude/sharing-m5-offline-lifecycle-d26ae3`。起点はM4bの`c4bea7e`）:

作ったもの:

- outbox（共有databaseの`sharingOutbox`。databaseのversionとstoreは変えていない）。記録の形と状態は
  `domain/outbox.ts`、保存と復元は`data/sharingSync.ts`、読み書きは`data/sharingRepository.ts`と
  `data/sharingRuntime.ts`にある（設計10.2の「M5の実装」）。
- 結果不明（`outcome_unknown`）の扱い、送信のtimeout、Auth errorのやり直し、止まったroomの扱い、
  logoutと再loginの扱い（設計11章の「M5の実装」）。
- 切断に気づく合図と、90秒ごとの確認（下の「利用者の決定」のNo. 1）。
- 退出と結び付けの解除の前に、送れる場面では未送信を送ること（下の「利用者の決定」のNo. 3）。
- 開始時の、local eventと（server replica＋outbox）の比較。serverへつながる前に行う。
- 9.3のNo. 2（server gate）、No. 3（無料枠の超過の後の10分待ちと、帯の表示）、No. 4（jitter）、
  No. 7（招待を止める）、No. 8（memberを外す）。
- removeのときの、そのmemberのrouteの削除（M4bの残り）。
- 退出、終了、結び付けの解除の確認に、送っていない変更と結果不明の変更の件数を示すこと。通信の
  失敗で退出・終了ができなかったときの、端末単位のfallbackと「Excel形式で出力」の案内。終了、期限
  切れ、remove、で止まったroomの案内。
- 決定の後に足した試験: 90秒ごとの確認（`sharingSync.offline.test.ts`。5件）、送り終わりを待つ処理
  （`syncState.test.ts`。6件）、退出・結び付けの解除・終了の画面（`SharingFlows.integration.test.tsx`。
  10件。「要確認」を先に示す段と、hostの終了を含む）、
  E2E（`sharing-offline-lifecycle.spec.ts`。1件）。
- 新しいfile: `src/features/sharing/domain/outbox.ts`、`domain/outbox.test.ts`、
  `data/sharingSync.offline.test.ts`、`tests/sharing-browser/sharing-offline-lifecycle.spec.ts`。
- rulesとindexは、変えていない（removeと、そのときのrouteの削除は、M2とM4bのrulesが通し、その試験も
  既にある）。test用projectへのdeploy、実際のFirestoreへの書込は、行っていない（emulatorだけを
  使った）。

実施項目のうち、既にあって、試験だけを足したもの:

- offlineの間に変わった自分のrouteと、hostの未送信の地図・hallを、最後の状態で送ること（M4bの
  未送信の印の仕組み。再読み込みを挟む場合の試験を足した。待ち時間のjitterは足した）。
- hostの終了時の削除と、途中で止まった削除のやり直し（M4bまでの実装。止まる場所ごとの試験を足した）。

完了条件と試験:

| 完了条件                                                     | 試験                                                                                                                                                                                                                        |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| offline、sleep、reload後もoutboxが失われず、重複副作用がない | `sharingSync.offline.test.ts`、`sharingSync.emulator.test.ts`（実際のrulesで、適用済み・未適用のどちらも1回だけ）、`sharingRepository.integration.test.ts`、`sharing-offline-lifecycle.spec.ts`。sleepは、timerの遅れの模擬 |
| `outcome_unknown`を成功または通常pendingとして誤表示しない   | `syncState.test.ts`、`sharingSync.offline.test.ts`、`SharingSync.integration.test.tsx`                                                                                                                                      |
| 退出／終了／失効後のoutboxを自動送信しない                   | `sharingSync.offline.test.ts`（終了、期限切れ、remove、前のsessionが残した記録）、`sharingSync.emulator.test.ts`、`sharing-offline-lifecycle.spec.ts`（remove）                                                             |
| 共有障害時も既存local eventを閲覧・編集・exportできる        | `sharing-offline-lifecycle.spec.ts`（切れている間と、removeの後に、購入の記録を変えられる）、`SharingFlows.integration.test.tsx`（案内）。exportそのものは、共有のcodeが関わらないので、既存の試験のままである              |

文書に無く、実装で決めた点（利用者の確認を求める。変える場合は、codeと文書を一緒に直す。このうち、
下の「利用者の決定」で扱いが決まったものは、そちらに従う）:

1. outboxへ保存する状態は、`queued`、`sending`、`outcome_unknown`、`blocked`の4つとした。`confirmed`と
   `discarded`は、記録を消すことで表す。`conflict`と`failed`は、記録を消して、memoryの中の「要確認」へ
   移す（protocol 4.3の図と違う点。下の「利用者の決定」のNo. 4で、このままと決まった）。
2. outboxの保存は、同期の状態が変わるたびに、違う分だけを1つのtransactionで書く。送る直前には、
   書き終わるのを待つ。書けなかった場合は、memoryの中で続ける（再起動の後は、違いとして見つかる）。
3. 開始時の復元の規則（設計10.2）。読めない記録と、別のaccountの記録は、送らず、消さない。この端末が
   roomを結び付けた時刻より前の記録は、消す。待っても解けない理由で`blocked`になった記録は、送らず、
   端末とserverの比較が済んでから消す。
4. 開始時の比較は、serverへつながる前に、保存してあるserver replicaとoutboxで行う。そのため、
   つながらないまま再読み込みした後の購入の記録も、outboxへ入り、つながった後に自動で送る。replicaが
   1件も無い場合と、読めない記録がある場合は、serverの最初の応答を待つ（その間の変更は、つながった
   後に「要確認」に出る）。
5. 結果不明にするのは、requestを出した後に20秒応答が無い場合と、通信の失敗が返った場合とした。
   transactionの読取の段階で失敗した場合は、未送信のままにする。
6. 止まった理由のうち、`not_authenticated`、`sharing_disabled`、`room_initializing`だけを、「待てば
   解ける」とした。それ以外で止まったroomは、つなぎ直しも送信もせず、その後の端末の変更を集めない。
   利用者が「もう一度つなぐ」を押すと、最初から始め、前の操作は送らず、違いを「要確認」に示す。
7. Auth errorは、同じaccountでloginしている間、3回まで試してから止める。
8. server gateを読むのは、同期を始めるときの1回だけである（9.3のNo. 2のとおり）。同期の途中でgateを
   閉じても、開いたままの端末は受信を続ける。止まった後に「もう一度つなぐ」を押すと、読み直す。
9. 無料枠の超過の後の10分には、jitterを付けない。画面へ戻った、通信が戻った、という合図でも、待ちを
   切り上げない。「再確認」を押すと、1回だけ試す。
10. jitterは、倍にしていく元の値には掛けず、毎回の待ち時間にだけ掛ける。地図・hall・routeの送信の
    待ちにも掛ける。
11. removeは、room文書とそのmemberのrouteの一覧を読んでから、1つの書込で行う。対象がもうmemberで
    なければ、何も書かずに成功とする。host自身は対象にできない。
12. 「招待を止める」は、招待の作り直しと同じ削除の処理で、新しい招待を作らないだけである。止めた後は
    「使える招待がありません。」と出す。
13. 画面の文言とbuttonの名前（設計13章の「M5で作った画面」）。帯の`結果不明 N件`、`上限のため待機中`、
    止まったroomの案内、「○○さんを外す」、要確認の「この端末の変更を送る」など。
14. 退出または終了が通信の失敗でできなかったときは、確認を閉じて、案内と「この端末の結び付けを外す」を
    押せる状態へ戻す（確認を開いたままだと、案内したbuttonが画面に無いため）。
15. focusの移動先。memberを外した後は、案内の文へ移す。招待を止めた後と作り直した後は、共有の画面の
    見出しへ移る（招待の欄が読み直されるため。画面のほかのbuttonと同じ動き）。
16. 送信待ちが空になったとき、受信が続いていれば、「接続待ち」から通常の状態へ戻す。
17. E2Eの「通信が切れた」は、emulatorへのrequestを止めて模擬する（検証計画3章）。

利用者の決定（2026-12-14。上の実施の後に、案を示して1件ずつ決めた）:

1. 切断に早く気づく方法（実施項目の3つ目）: 画面を開いていて、roomがつながっている間、90秒ごとに
   room文書を1回読んで確かめる。示した案は、次の3つだった。利用者は、間隔を90秒と決めた。

   | 案                                       | 気づくまでの時間（操作が無い場合）                                                                                                                          | 通信量                                                                       | 電池                                     |
   | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------- |
   | A. 合図だけ（決定の前の実装）            | browserが切断を知らせた場合は、15秒以内。知らせない場合は、2分ごとの最終確認時刻の更新が失敗するまで（最長で2分15秒ほど）。画面へ戻ったときは、すぐ確かめる | 増えない                                                                     | 増えない                                 |
   | B. 画面を開いている間、30秒ごとに1回読む | 最長45秒ほど                                                                                                                                                | 1台あたり1時間に120 read。5人が8時間で4,800 read（1日の無料枠50,000の約10%） | 30秒ごとに通信が起きる。小さいが、増える |
   | C. 画面を開いている間、60秒ごとに1回読む | 最長75秒ほど                                                                                                                                                | 1台あたり1時間に60 read。5人が8時間で2,400 read（約5%）                      | 60秒ごとに通信が起きる。Bの半分          |

   決めた90秒では、気づくまで最長105秒ほど（90秒と、読取を打ち切るまでの15秒）、通信量は1台あたり
   1時間に40 read、5人が8時間で1,600 read（約3%）になる。数字は計算で、測ってはいない。実機では
   確かめていない。Aの合図（browserの知らせ、画面へ戻ったとき、最終確認時刻の更新の失敗）は、
   そのまま残した。どの場合も、利用者が操作して送信が20秒応答しなければ、接続待ちへ移る。
   実装: `data/sharingSync.ts`の`PROBE_INTERVAL_MS`。画面を開いていない間、接続待ちの間、止まった
   roomでは、読まない。

2. つながっていない間の、hostの商品内容の変更・追加・削除（`SHR-OFF-001`）: 今の実装のままとする。
   変更を受け付け、自動では送らず、つながった後に「要確認」で、hostが確かめて送る。outboxへは保存
   しない。入口を止める案は、採らない。
3. 退出と「この端末の結び付けを外す」のときの、未送信の変更: 送れる場面では、送ってから行う。
   - 通信でき、roomも開いている場合: 外す・退出する前に、未送信を送り切るのを待つ（最長20秒）。
     送り切れたら、続ける。送り切れなかった場合（時間切れ、途中で通信が切れた、途中で変更が
     「要確認」になった）は、そのことを示し、利用者が「送らずに退出する」「送らずに結び付けを外す」を
     選べる。
   - 通信できない場合と、roomがもう終わっている場合（終了、期限切れ、remove）: 送れないので、件数を
     示して確認し、そのroomのoutboxを消す。通信できない場合の結び付けの解除では、「外さずに待てば、
     通信が戻ったときに自動で送られる」ことも示す。
   - 変更そのものは、どの場合も、local eventに残る。outboxを`blocked`として残す（隔離する）ことは、
     しない。protocol 4.4と運用計画9章を、この内容へ直した。
   - hostの終了も、同じ扱いにする（下の「決定の3について、続けて決まった点」のNo. 4。最初は対象に
     しなかった）。
4. 競合・無効になった操作の「要確認」: 今の実装のままとする。種類は保存しない。再読み込みの後は、
   端末とserverの違いが残っていれば、「未送信の端末変更」として出直す（内容と、選べる操作は同じ）。
5. 5章の表のM5の完了条件にあった「PWA更新を安全に扱う」: M6で扱う。表のM5の行から外し、5.7の
   実施項目（Service Worker更新の確認）へ、共有中の更新を加えた。

決定の3について、続けて決まった点（2026-12-14。決定の3を作るときに実装で決めた点を、利用者へ
1件ずつ示して決めた）:

1. 送り切るのを待つ時間: 20秒のままとする（送信のtimeoutと同じ。20秒を過ぎると、送信の側が結果不明と
   して接続待ちへ移るので、長く待っても、送り切れる見込みは増えない）。待っている間は、「送って
   いない変更を、サーバーへ送っています…」と出し、buttonは押せない。
2. 「送れる」とする範囲: 今の実装のままとする。同期が`live`または開始の途中（`starting`）のときだけ、
   先に送る。接続待ち（通信できない。無料枠の超過の後の待ちを含む）と、止まったroomでは、待たずに、
   送られない件数を示して確認する。接続待ちのときに、つなぎ直しを1回試す案は、採らない。
3. 「要確認」に残っている変更: つながっていて、「要確認」が1件でもある間は、退出・結び付けの解除・
   終了を、そのままは進めない。先に、「「要確認」に、確認待ちの変更がN件あります。…前に、確かめて
   ください」と示す。利用者が「確かめずに進む」を押したときだけ、通常の確認へ進む（そこでは、
   「確認待ちの変更がN件あります。これらはサーバーへ送られません」と示す）。つながっていない場合と、
   止まったroomでは、確かめても送れないので、この段を挟まず、件数だけを示す。この版では読めない
   記録は、利用者が片付けられないので、件数だけを示す。
4. hostの終了: 退出・結び付けの解除と同じ扱いにする。つながっていて未送信があれば、先に送り切るのを
   待ち、送り切れなければ「送らずに終了する」を選べる。No. 3の「要確認」の段も、同じに挟む。理由:
   終了するとserverの内容は削除されるが、memberの端末には、それまでに受け取った内容がeventとして
   残る。hostの最後の変更を届けてから終了すれば、そのときつながっているmemberの端末に入る（つながって
   いないmemberには入らない）。最初の実装と報告の「先に送る意味が無い」は、この点を見落としていた。
5. 先に送る対象: 商品の変更（購入の記録と、hostの商品内容）だけとする（上の4点の後に、利用者が
   決めた）。地図・hall・日ごとの設定・回る順番（route）の未送信は、待つ対象に入れない。そのため、
   hostが地図を直した直後に終了すると、その地図がmemberへ届かないことがある（`SHR-MAP-008`の
   とおり、memberの端末には、それまでに受け取った地図が残る）。地図などの未送信は、同期の帯の表示で
   確かめる。

実装で決めた点のうち、利用者へ報告だけをしたもの:

- 待つのは、この画面のtabが同期を担当している場合だけである（担当でないtabでは、これらのbuttonを
  押せない。9.3のNo. 9）。
- 「確かめずに進む」を押した後の通常の確認で「やめる」を押すと、次に開いたときは、「要確認」の段から
  出直す。

文書と違う点、作っていないもの:

- protocol 4.3の図の`confirmed`、`discarded`、`conflict`、`failed`は、記録として保存しない（上の
  「実装で決めた点」のNo. 1）。protocol 4.3と4.4へ、「M5の実装」として書いた。
- 診断の出力（`SHR-NFR-005`）は、本節の実施項目に無く、作っていない。
- 退出とremoveの後に、受け取った地図が端末に残ること（`SHR-MAP-008`）の試験は、足していない
  （removeと退出は、端末の地図に触れない）。
- 同時に走らせて競合させる試験（退出とoutboxの送信など。検証計画8.4）は、足していない。

実行した検査（2026-12-14。この作業ツリーで実行した。commitの前。上の「利用者の決定」を反映した後に、
すべてをもう一度実行した結果である）:

| 検査                           | 結果                                                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------------------- |
| `npm run typecheck`            | 通過                                                                                            |
| `npm run lint`                 | 通過（warning 0件）                                                                             |
| `npm run format:check`         | repositoryのfileは通過。git管理外の`.claude/launch.json`だけがwarnで、exit 1になる（M4bと同じ） |
| `npm run test:encoding`        | 通過（1416 file）。未追跡の4 fileは、BOM、改行、文字化けを別に確かめた                          |
| `npm run verify:architecture`  | 通過（459 file、例外0件）                                                                       |
| `npm run test:unit`            | 4068件通過（skip 35件）                                                                         |
| `npm run test:integration`     | 1563件通過（skip 88件）                                                                         |
| `npm run test:worker`          | 307件通過                                                                                       |
| `npm run test:sharing-rules`   | 通過（rulesは変えていない）                                                                     |
| `npm run test:sharing-client`  | 35件通過（3 file。M5で6件を足した）                                                             |
| `npm run test:sharing-browser` | 15件通過（4 file。M5で3件を足した）                                                             |

`docs/sharing-feature-trace-matrix.md`の差分が大きいのは、行を書き換えた表を、prettierが列の幅ごと
そろえ直したためである（改行と文字コードは変えていない）。

確かめていないこと:

- 性能（性能未確認）。変えたのは共有のcode（`src/features/sharing/`）と試験の道具だけで、共有を
  無効にしたbuildが読み込むcodeは変えていないが、測っていない。共有中の性能も、測っていない
  （M6で測る）。`npm run test:browser:short`を行うかどうかは、利用者へ確認する。
- 実際の端末、実際の回線の切断、sleep、PWAのbackgroundからの復帰、実際のGoogle login、test用project
  での確認は、行っていない（emulatorだけを使った）。
- a11yとcoverage、一般機能のbrowser試験（`test:browser:functional`）は、実行していない。
- 画面を目で見る確認は、行っていない（画面の試験とE2Eだけである）。
- M4までの確認で分かっていた点のうち、`JoinRoomDialog.tsx`の、「置き換えて結び付ける」の後に
  結び付けが失敗した場合のfocus（bodyに残る可能性が高い）は、M5では触れておらず、状態は変わって
  いない。M4bの後の性能の測定で2回起きた、起動の時間切れの原因も、分かっていないままである。

### 5.7 M6 — 公開準備

実施項目:

- [検証計画](./sharing-feature-verification.md)のrelease gateを実行する。
- CSP、PWA cache、Service Worker更新、依存脆弱性を確認する。Service Worker更新は、共有中（未送信や
  結果不明の変更がある状態）にアプリが更新された場合を含む（2026-12-14の決定で、M5から移した。
  再読み込みをまたぐoutboxの扱いと、古い版の停止は、M5で試験した。確かめていないのは、実際の
  Service Workerを通した動きである）。
- [運用計画](./sharing-feature-operations.md)の停止手順とrollbackをrehearsalする。
- test用projectで実際の人数と件数で使い、上限値と無料枠の消費を実測で確定する。
- 共有OFFと共有中のそれぞれで、性能の手動測定を行う（`AGENTS.md`の基準）。
- READMEの、cloud同期と共有がないことを前提にした記述を改める。

完了条件:

- 重大なdata loss、cross-room access、秘密漏えい、購入状態の不整合が0件である。
- 対象browserとaccessibilityのblockerがない。
- gate OFFへ戻したとき既存local運用が継続する。
- production有効化の判断材料が実測値と再現可能な証跡で揃っている。

着手の確認（2026-12-14。M5のcommit `11c3b22`。branch `claude/sharing-m5-offline-lifecycle-d26ae3`）:

- M5の完了条件の4つには、それぞれ試験がある（5.6の表）。M5で利用者の判断を求めた点は、すべて
  決まっている（5.6の「利用者の決定」）。決まっていない点は、残っていない。
- M5のcommitは1つで、M4bの`c4bea7e`の上にある。作業ツリーに、未commitの変更は無い。rules、index、
  `package.json`、lock fileは、M4bから変わっていない。差分に、keyや接続設定らしい文字列は無い。
- commitの後に、M5を実装したsessionとは別のsessionで、次を実行して通った: `npm run typecheck`、
  共有のunit（820件通過、skip 35件）、共有のintegration（235件通過）、`npm run test:encoding`
  （1416 file）。lint、全体のunit・integration・worker、rules、emulatorを使う試験、共有のbrowser
  試験は、commitの後には実行していない（commitの前の結果は、5.6の表にある）。
- 以上から、M6へ進める。下の「M5までから引き継ぐ確認」は、M6の中で扱うもので、着手を止める理由
  にはしない。
- M5のbranchは、pushしていない（PRも作っていない）。

進める順序（2026-12-14）:

1. 利用者の承認が要らない作業（作業ツリーとemulatorだけで行える）を、先に行う。
   - M5までを含むcommitでの共通quality gate（7章）。M5で実行していない、一般機能のbrowser試験
     （`npm run test:browser:functional`）、a11y、coverageを含む。
   - 共有OFFのbuildでの性能の手動測定（`npm run test:browser:short`。`D:\`の直下の、cleanな
     作業ツリーで行う）。
   - CSP、PWA cache、Service Worker更新、依存脆弱性の確認のうち、localのpreviewとemulatorで行える分。
   - 5.6で足していない試験（検証計画8.4の、同時に走らせて競合させる試験と、`SHR-MAP-008`の試験）。
   - READMEの記述の改め。
2. 利用者の承認が要る作業は、1件ずつ、対象と内容を示し、承認を得てから行う。test用projectへの
   rulesとindexのdeploy、実際のFirestoreへの書込と削除、Firebase CLIのlogin、FirebaseとGoogle Cloudの
   consoleでの変更、Hostingのpreview channelの作成が、これに当たる。Google login、consoleでの操作、
   実際の端末での操作は、利用者が行う。
3. 2の承認の後に行うもの: test用projectでの、実際の人数と件数での利用と、無料枠の実測。共有中の
   性能の測定。停止手順とrollbackのrehearsal。対象browserと実際の端末での確認（検証計画12章）。
4. production用のprojectの準備、productionへのdeploy、productionのclient gateを開くことは、M6の
   作業の中では行わない。M6は判断材料をそろえるところまでで、有効にするかどうかは、利用者が決める
   （productionへのdeploy手順は、運用計画3章で「未整備」のままである）。

M5までから引き継ぐ確認（まだ確かめていないもの、直していないもの）:

- 共有を有効にしたbuildと、共有中の性能（5.4、5.5、5.5b、5.6）。M5の後の、共有OFFのbuildの性能も、
  測っていない（性能未確認）。
- M4bの後の性能の測定で2回起きた、起動の時間切れの原因（5.5b）。
- `JoinRoomDialog.tsx`の、「置き換えて結び付ける」の後に結び付けが失敗した場合のfocus（5.6。試験も
  修正も、していない）。
- 起動を止めた画面がloginの途中で出たときに、`#id_token`がaddress barに残る点（5.4。公開の準備で
  改めて決める、と2026-12-12に決めた）。
- 実際の端末、実際の回線の切断、sleep、PWAのbackgroundからの復帰、実際のGoogle loginでの、M4bとM5の
  動き（5.5b、5.6。emulatorだけで確かめた）。90秒ごとの確認で、切断に気づくまでの時間と、通信量
  （5.6の決定1。計算だけである）。
- 実際の大きさの地図と15万マスの地図での記録と配布、routeの計算のcacheへの影響（5.5b）。
- read／write回数、時間、通信量の、test用projectでの実測と、仮置きの上限の確定（8.2）。
- 期限切れroomの削除と、緊急停止の、consoleでの具体的な手順（運用計画2.3、11章）。
- 診断の出力（`SHR-NFR-005`。作っていない）。作るかどうかを含めて、M6で決める。
- `AGENTS.md`の「開発コマンドと構成」に、共有の試験の説明が無い点（9.4）。

実施記録（2026-12-14。branch `claude/sharing-m6-release-prep-b5a71d`。開始点は`87ca1c4`）:

この記録は、「進める順序」の1（承認が要らない作業）の分である。2と3（test用projectと実際の端末を
使う作業）は、まだ行っていない。production用のprojectには、触れていない。

利用者の決定（2026-12-14）:

1. commitは、区切りごとに、このbranchへ行ってよい。pushとPRは、求められるまで行わない。
2. 診断の出力（`SHR-NFR-005`）は、作る。
3. `AGENTS.md`の「開発コマンドと構成」へ、共有の試験の説明を足す。
4. 起動を止めた画面がloginの途中で出たときにaddress barへ残る`#id_token`は、起動を止めた画面で
   取り除く（5.4の、2026-12-12の保留への答え）。
5. Firebase CLIは、利用者がlogin済みである（`project-cli.mjs whoami`で、login中であることだけを
   確かめた。deployは、していない）。
6. test用projectの、この日の使用量は0である（利用者の報告。こちらでは確かめていない）。
7. 実利用の確認に使えるGoogle accountは、3つである（1つは、大学が発行したaccount）。
8. 性能の測定は、夜の間に流してよい。

M5までを含むcommit（`87ca1c4`）での共通quality gate（7章）:

- 場所は、`D:\`の直下の一時作業ツリー（`D:\esp-m6-check`。`87ca1c4`をcheckoutし、`npm ci`を行った。
  未commitの変更は無い）。Node 24.19.0、npm 11.19.0。
- `npm run quality:local`: 通過（文字コード1416 file、format、`verify:*`（`verify:audit`、
  `verify:csp-policy`、`verify:architecture`、`verify:dependency-usage`、`verify:provider-policy`を
  含む）、typecheck、lint、unit 4068件通過・skip 35件、integration 1563件通過・skip 88件、worker
  307件通過、`test:foundation`、`test:api`）。
- `npm run test:coverage`: 通過。
- `npm run test:browser:functional`（共有OFFのbuild。4並列、再試行なし）: 624件通過、skip 54件、
  失敗0件。
- `npm run test:a11y`: 2件通過。
- rules、emulatorを使う試験、共有のbrowser試験は、`87ca1c4`では実行していない。下の「変更後の
  検査」で、M6の変更を含む作業ツリーに対して実行した。

M6で足した試験:

- 同時に走らせて競合させる試験（検証計画8.4）: `src/features/sharing/data/sharingRaces.emulator.test.ts`
  （4件。`npm run test:sharing-client`へ足した）。終了とpurchase、招待の再発行と古い招待でのjoin、
  退出と送信、removeと送信を、始める時刻の差を変えながら同時に走らせる。6回続けて実行して、
  毎回4件とも通った。途中で見えた結果は、次のとおりである。
  - 終了とpurchase: purchaseは、反映（その後、終了で消える）か、拒否（`not_authorized`）。
  - 退出・removeとpurchase: 同じく、反映か拒否。反映は1回だけで、送り直しは拒否される。
  - 再発行とjoin: joinは、成立か`invite_invalid`。**6回のうち5回で、hostの側の新しい招待の作成が
    `not_authorized`で拒否された**（下の「利用者の判断を求める点」の1）。
- `SHR-MAP-008`の、退出の後とremoveの後の分: `tests/sharing-browser/sharing-maps-routes.spec.ts`へ
  2件。memberが受け取った地図、hall、日ごとの設定が、退出またはremoveの後も端末の保存領域に
  残り、再読み込みの後も同じで、地図の画面で開ける。
- 「置き換えて結び付ける」の後に結び付けが失敗した場合のfocus（引き継ぎの3つ目）:
  `SharingMapDistribution.integration.test.tsx`へ1件。共有の画面全体（`SharingPanel`）で確かめた。
  失敗の後、focusはpageの本体へ落ちず、共有の画面の見出し「共有」へ移る（画面の中身が入れ替わった
  ときにfocusを見出しへ戻す、`SharingPanel`の既存の処理が働く）。errorは表示され、もう一度
  結び付けられる。codeは変えていない。

起動を止めた画面でのfragmentの除去（決定4）:

- 起動を止めた画面（`src/pwa/recovery/recoveryRoot.ts`）は、表示のときに、addressのfragmentが
  loginの戻り（`id_token`、`error`）または招待（`join`）であれば取り除く（pathとqueryは残す）。
  共有を無効にしたbuildでは、addressを読まず、変えない。設計15章。
- 取り除いたloginと招待は、引き継がない。appが起動した後に、利用者がやり直す。
- 変えていない点: loginを始めたときの控えは、起動を止めた画面では消さない。`localStorage`の控え
  （`state`、`nonce`、開始時刻。credentialは無い）は、次の起動で10分を過ぎていれば消え、次のloginで
  上書きされる。招待を開いたままloginを始めた場合の、`sessionStorage`の招待の控えは、そのtabを
  閉じるまで、または次にloginから戻るまで残る（次にloginから戻ったときに、その招待の参加の画面が
  開く）。この動きは、browserでは確かめていない（codeを読んだだけである）。
- 試験:
  - unit: `launchFragment.test.ts`、`recoveryRoot.test.ts`。
  - 起動を止める部分のbuildの試験: `scripts/build-pwa-recovery-agent.test.mjs`（共有の有無でbuildの
    内容が変わり、定数の名前が出力に残らない）。
  - 共有を有効にしたbuildのbrowser試験: `sharing-blocked-startup.spec.ts`（`tests/sharing-browser/`）。
    識別fileの取得を止めて、起動を止めた画面を出す。loginの戻り、Googleが拒否した戻り、招待の
    3つでfragmentが消え、その後は秘密なしでappが起動する。共有と関係の無いfragmentは残る。
  - 共有を無効にしたbuildのbrowser試験: `recovery-launch-fragment.spec.ts`（`tests/browser/`）。
    fragmentが残る。

診断の出力（決定2。`SHR-NFR-005`）:

- 共有の画面の一番下に「診断情報」の節を作った。利用者が押したときに作って表示し、押したときだけ
  clipboardへ写す。どこへも送らない。出す値と、出さない値は、設計16章に書いた。
- 実装で決めた点（設計16章の「含めてよい候補」の範囲の中で決めた）:
  - 置き場所は、共有の画面の一番下とした。共有の部品を読み込めない画面と、共有用の保存領域を
    使えない画面にも出す（こういうときに要るため）。
  - room IDは、先頭6文字だけを出す。
  - 地図とrouteの問題は、文面にevent名や地図名が入ることがあるので、件数と有無だけを出す。
  - fileへの書き出しは作らず、画面の表示とclipboardだけにした。
- 試験: `domain/diagnostics.test.ts`（7件）、`SharingPanel.integration.test.tsx`（4件）。
- 画面での確認（`2725f1a`の、共有を有効にしたbuildのpreview。作り物の接続設定で、loginしていない
  状態）: 「診断情報を表示」を押すと、診断の文字が出て、focusがそこへ移った。版には、commitのSHAが
  出た。幅375pxでも、横へはみ出さなかった。roomがある状態の表示は、画面では見ていない（integrationの
  試験で確かめた）。

READMEと`AGENTS.md`:

- READMEの、cloud同期と共有が無いことを前提にした記述を改めた（保存先の説明、通信先の一覧、
  「現行機能ではないもの」の行、困ったときの表）。「共有機能（既定では無効）」の節を足した。
- `AGENTS.md`の「開発コマンドと構成」へ、共有の3つの試験の説明を足した（決定3）。

変更後の検査（M6の変更を含む作業ツリー。commitの前。2026-12-14）:

- `npm run test:encoding`（1422 file）、`npm run typecheck`、`npm run lint`: 通過。
- `npm run format:check`: 追跡しているfileは、すべて通過。この作業ツリーでは、追跡していない
  `.claude/launch.json`（手元の設定）だけが警告になる。
- `npm run test:unit`: 4096件通過、skip 39件。`npm run test:integration`: 1568件通過、skip 88件。
  `npm run test:worker`: 307件通過。
- `npm run verify:architecture`、`verify:dependency-usage`、`verify:csp-policy`、
  `verify:provider-policy`、`npm run test:foundation`（1569件）: 通過。
- `npm run test:sharing-rules`: 201件通過。`npm run test:sharing-client`: 4 file、39件通過。
  `npm run test:sharing-browser`: 21件通過（5 file）。
- 共有を無効にしたbuildでの`recovery-launch-fragment.spec.ts`: 2件通過。このときのbuildは、
  未commitの変更がある作業ツリーで作ったので、`build:release-a`の最後の検証（sourceがcleanで
  あること）は通らない。cleanな作業ツリーでの実行は、下の「commitの後の検査」に書く。

commitの後の検査（commit `2725f1a`。`D:\esp-m6-check`へcheckoutした、未commitの変更が無い
作業ツリー。2026-12-14）:

- `npm run quality:local`: 通過（文字コード1422 file、unit 4096件通過・skip 39件、integration
  1568件通過・skip 88件、worker 307件通過、`test:foundation` 1569件、ほか`87ca1c4`のときと同じ項目）。
- `npm run test:coverage`: 通過。
- `npm run test:browser:functional`（共有OFFのbuild。4並列、再試行なし）: 626件通過、skip 54件、
  失敗0件（`87ca1c4`より2件多いのは、`recovery-launch-fragment.spec.ts`の2件である）。
- `npm run test:a11y`: 2件通過。
- rules、emulatorを使う試験、共有のbrowser試験は、commitの前の作業ツリーで実行した（上）。その後に
  変えたのは、文書と、`artifacts/`の下の道具だけである。

共有OFFのbuildでの性能の手動測定（commit `2725f1a`。`D:\esp-m6-check`。`npm run test:browser:short`。
各5回、全群1並列、retry 0。2026-12-14）:

- 失敗したrunは、失敗のまま記録する。成功した分だけを補ってはいない。不合格のrunを、合格へ
  読み替えない。runの記録は、作業ツリーの`artifacts/dnd-selection-rendering/after/<run>`（git管理外）
  に写した。

| run                                                             | 結果   | 内容                                                                                                                          |
| --------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `2026-12-14T13-24-30-105Z-b6735ce3-db82-42b9-aa65-b3e8e0848219` | 不合格 | 一般機能の部分で1件が失敗（625件通過、skip 54件）。runnerはそこで止まり、性能4群は実行されなかった（測定値は無い）            |
| `2026-12-14T14-22-54-809Z-9e6c5a7c-e074-4c19-831e-185be739007d` | 合格   | 一般機能626件通過・失敗0件・skip 54件。`shopping` 16、`range` 20、`drag` 8、`transfer` 100が通過。4群とも証拠の検証が`passed` |

- 合格したrunは、1回目とは別の、最初からやり直したrunである（1回目の通った分を使っていない）。
  `samplingProfile`は`short`（各5回、`completionEligible: true`）、source stateは`clean`、全群1並列
  だった。
- 合格したrunの最も遅い値は、`shopping`が中央値44.6ms・95%点48.4ms（基準65／100ms）、`range`が
  72.4ms・78.9ms、`drag`が73.7ms・94.8ms、`transfer`が109.0ms・119.1ms（3群の基準は160／160ms）
  だった。`transfer`の保存の補助は60.6ms・75.0msだった。`shopping`の値は、2種類の時計（`summary`と
  `uiSummary`）のうち、遅い方である。値は、runの記録のfileから、手元のscriptで読み出した。
- これは、共有を無効にしたbuildの性能である。共有中の性能は、測っていない（性能未確認。承認の後の
  作業）。各5回の記録どうしは、変更前後の比較には使わない。10回（`completion`）では測っていない。
- 1回目の失敗は、`priority-manual-item-consistency.spec.ts`の1件（「reopens an empty event from
  empty-backup」）で、試験の最初に開いたpageが、復旧の画面（診断code
  `first-install-identity-unavailable`）になり、30秒の時間切れになった。M4bの後の測定で起きた
  ものと、同じ種類である（5.5b）。同じ試験は、同じcommitの直前の`npm run test:browser:functional`
  （上の「commitの後の検査」）では通っている。

起動の時間切れの原因の診断（5.5bから引き継いだ確認。2026-12-14。診断であり、合格の証拠ではない）:

- 原因は、特定できなかった。分かったことと、確かめていないことを分けて書く。
- codeを読んで分かったこと: Service Workerがまだ無い最初の起動では、外側の起動部品
  （`src/pwa/recovery/outerRecoveryAgent.ts`）が、`/release-identity.json`と、版ごとの同じ内容の
  fileを、通信で1回ずつ取る。どちらかの通信が失敗すると、やり直さずに、復旧の画面（診断code
  `first-install-identity-unavailable`）を出す。この通信には、時間切れの指定が無い。性能の試験と
  一般機能の試験は、試験ごとに新しいbrowser contextで開くので、毎回この「最初の起動」になる。
  つまり、試験の中の1回の通信の失敗が、そのまま試験の失敗になる。
- 実行して確かめたこと（`artifacts/sharing-m6-release-prep-20261214/startup-timeout/`。結果は、同じ
  場所の`result-2725f1a.json`。`2725f1a`の、共有を無効にしたbuild）:
  - 新しいbrowser contextでの起動を、1並列で2000回繰り返した（`startup-loop.spec.ts`。Service
    Workerを許し、installが済むのを待ってから閉じる）。2000回とも起動した。復旧の画面と、
    「読み込み中...」のままの時間切れは、0回だった。起動までの時間は、中央値684ms、最大748ms、
    `/release-identity.json`の応答は、中央値5ms、最大10msだった。
  - 続けて、`npm run test:browser:functional`（4並列。今回の失敗と同じ条件）を1回流した。626件
    通過、失敗0件だった（今回失敗した試験も通った）。
  - その間、このPCのTCP接続の数を、2秒ごとに記録した（`sample-tcp.ps1`。読むだけで、設定は変えて
    いない）。使用中の動的portは、どちらの間も最大1,930（このPCの動的portは16,384個）、TimeWaitの
    接続は、最大1,549（起動の繰り返し）と1,751（一般機能の試験）だった。
- 言えること: 起動を繰り返すだけ、または4並列で一般機能の試験を流すだけでは、動的portは尽きない。
  以前の失敗で出ていた`ERR_NO_BUFFER_SPACE`を、「このPCのportが尽きた」で説明する見立ては、今回の
  記録では裏付けられなかった（失敗が起きた回の記録ではないので、否定もできていない）。
- 確かめていないこと: 失敗が起きた瞬間のTCPの状態と、失敗した通信のerror（失敗は、診断の間には
  1回も起きなかった）。性能の測定そのものの間の記録（測定の条件を変えないため、測定の間は記録を
  取っていない）。このPCで動いている、通信に割り込む種類の常駐program（広告を止めるprogramなど）の
  影響（設定には触れていない）。製品の側で、最初の起動の通信をやり直すべきかどうか（実際の利用では、
  最初の起動で通信が1回失敗すると、復旧の画面になる。そこから先の動きは、確かめていない。今回は、
  codeを変えていない）。
- 記録に使ったsamplerの、port別の列（4173番と4176番への接続の数）は、portの指定が数として渡らず、
  0のままである。他の列は、正しく記録されている。

CSP、PWA cache、Service Worker更新、依存脆弱性（手元とemulatorで行える分。2026-12-14）:

- Service Worker更新（共有中）: 実際のService Workerを通した確認を作り、3回実行して3回とも通った
  （`artifacts/sharing-m6-release-prep-20261214/pwa-update/`。結果は、同じ場所の
  `result-87ca1c4-to-2725f1a.json`）。古い版は`87ca1c4`、新しい版は`2725f1a`のbuildで、どちらも
  共有を有効にしてemulatorへつないだ。確かめた内容:
  - memberの端末が、結果不明の変更1件（serverへは届いたが、応答が届かなかった）と、未送信の変更
    1件を持った状態で、配信先を新しい版へ切り替えた。
  - 新しいService Workerは、installされて待機した。その間、古い版の画面はそのまま動き、2件の
    変更を持ち続けた（outboxの内容は変わらない）。
  - appを閉じて開き直すと、新しい版になった（古い版のprecacheは消え、新しい版のprecacheだけに
    なった）。2件の変更は、同じoperation IDのまま残り、「同期済み」とは表示されなかった。
  - serverへつながると、結果不明の変更は二重に反映されず（`rowVersion`は2のまま、
    `lastOperationId`はそのoperation）、未送信の変更は1回だけ反映され、outboxは空になった。
    「要確認」は出なかった。
  - 古い版のままのhostと、新しい版のmemberの間で、その後の変更が届いた。
  - どちらの端末のCache Storageにも、appのorigin以外の応答（emulatorの応答）は入っていなかった。
  - 確かめていないこと: 実際の配信先（HTTPS）と実際のprojectでの更新、installしたPWAでの更新、
    protocol versionが変わる更新（今回の2つの版は、同じprotocolである）、rulesが変わる更新。更新の
    直後に、installingのworkerが一時的に見えた（最後には無い）。理由は、調べていない。
- PWA cache: Service Worker（`src/sw.ts`）は、GET以外と、別originへのrequestを、cacheせずにそのまま
  通す。上の確認で、Cache Storageに別originの応答が無いことを確かめた。実際のFirebaseの応答に
  ついては、承認の後の確認で確かめる（検証計画12.1、14章）。
- CSP: `npm run verify:csp-policy`と`cspPolicy.test.ts`は通った（`connect-src`は、設計7.5の3つと
  `'self'`だけ）。一般機能のbrowser試験は、CSPを付けたpreviewで通った。共有を有効にしたbuildで、
  実際の通信がCSPに止められないことは、実際のprojectが要るので、承認の後の確認で確かめる。
- 依存脆弱性: `npm run verify:audit`、`verify:dependency-usage`は通った（`quality:local`の中）。
  M6では、依存を足していない（`package.json`の変更は、`test:sharing-client`へ試験fileを足した
  1行だけである）。
- buildの出力の走査（検証計画14章。`artifacts/sharing-m6-release-prep-20261214/bundle-scan/`。
  `2725f1a`のcleanな作業ツリーで作ったbuild）:
  - 共有を無効にしたbuild（32 file）: 秘密鍵、service accountのkeyらしい文字列、emulatorへつなぐ
    code、source map、Firebaseのaddress、Firebase SDKは、無い。Googleのlogin画面のaddressが、
    定数として`assets/release-role.js`に1か所ある（`domain/signInHandoff.ts`の定数。共有の入口の
    codeは、共有を無効にしたbuildにも入っているため。無効のbuildでは使われない）。
  - 共有を有効にしたbuild（47 file。接続設定は作り物）: 秘密鍵、service accountのkeyらしい文字列、
    emulatorへつなぐcodeとaddress、source mapは、無い。Firebaseのaddressは、
    `assets/firebaseRuntime-*.js`だけにある。
  - 実際の接続設定で作ったbuildは、走査していない。

利用者の判断を求める点（M6の作業で見つけたもの。この記録の時点では、codeは変えていない。
2026-12-15の決定を、各項の末尾へ足した）:

1. 招待の再発行と、参加が重なったときの、hostの側の拒否。
   - 起きること: hostが「招待を作り直す」を行うのと同じ瞬間に、だれかが古い招待で参加の書込を
     すると、hostの側の新しい招待の作成が「この操作は許可されていません。」（`not_authorized`）で
     終わることがある。emulatorでは、時刻をそろえると高い割合で起きた（6回のうち5回）。
   - そのときの状態: 古い招待は、消えている（古い招待では、もう参加できない）。新しい招待は、
     できていない。半端な文書は残らない。hostがもう一度「招待を作り直す」を行うと、作れる。
   - 原因（emulatorでの観察）: 招待を作るrulesは、roomの文書を読む。その読取が、参加の書込と
     重なると失敗し、serverは権限のerrorとして返す。itemの送信（`sharingSync.ts`の`sendFailed`）は、
     同じ理由で2回まで送り直すが、room操作（`roomService.ts`の`issueInvite`）は送り直さない。
   - 実際のprojectで同じことが起きるかは、確かめていない。
   - 選択肢: (a) そのままにする（文面は実際と合わないが、やり直せば済む）。(b) 招待の作成だけ、
     権限のerrorのときに1回から2回、送り直す（itemの送信と同じ考え方。rulesは変えない）。
     (c) test用projectで再現するかを先に確かめてから決める。
   - 決定（2026-12-15、利用者）: (b)。1回だけ送り直す。行った変更は、下の「利用者の決定の後に
     行った変更」にある。
2. 実利用の確認の人数。計画は「実際の人数（最大5人）」での利用を求めているが、使えるGoogle
   accountは3つで、1つは大学が発行したaccountである（組織の設定で、外部のappへのloginが
   止められていることがある）。
   - 選択肢: (a) 3つのaccount（3人分）で行い、5人の場合の数字は、emulatorの測定（運用計画8.6）と
     3人の実測からの計算で示す。(b) 協力者のaccountを足して5人で行う。(c) 大学のaccountを
     使わず、2つのaccountで行う。
3. 最初の起動で、識別情報の通信が1回失敗すると、やり直さずに復旧の画面になる点（上の「起動の
   時間切れの原因の診断」）。共有機能のcodeではなく、既存の起動の部品の動きである。試験が、まれに
   これで失敗する（今回の性能の測定の1回目）。
   - 選択肢: (a) そのままにする（失敗したrunは、最初からやり直す）。(b) 共有機能とは別の作業
     として、最初の起動の通信を、短い間隔で数回やり直すようにする（起動の安全の検査は変えない）。
     M6の作業の範囲の外なので、今回は、何も変えていない。
   - 決定（2026-12-15、利用者）: (b)。M6とは別のsessionの作業にした（mainから切った、別のbranch。
     このbranchには入らない）。M6の完了の条件には入れない。
4. 全拒否のrulesの間の表示（停止手順のrehearsalで見つけた。下の「承認の後に行った作業」の7）。
   - 起きること: 全拒否のrulesの間、端末は、止まった理由を「この共有ルームのメンバーではなくなって
     います（退出したか、作成した人が外しました）」と表示し、「共有を開く」から一覧から外せる、と
     案内する。hostにも出る。運用側の停止とは、表示しない。
   - 原因（codeを読んだ）: 止まった理由を調べる処理（`sharingSync.ts`の`findStopCause`）は、受付設定の
     文書とroom文書を読み、権限で拒否されると、どちらの読取でも`member_inactive`にする。共有のrulesは、
     受付設定の文書を、loginしていれば読めるようにしている。そのため、受付設定の文書を読めない
     のは、全拒否のとき（か、rulesが壊れたとき）である。
   - dataは、失われない（rehearsalで確かめた）。全拒否の間に、案内のとおり「一覧から外す」を押した
     場合の動きは、確かめていない。
   - 選択肢: (a) 受付設定の文書の読取が権限で拒否されたときは、理由を「共有の受付を、運用側で止めて
     います」（`sharing_disabled`）にする（clientだけの変更。rulesは変えない）。(b) そのままにして、
     運用計画へ、「全拒否の間は、この表示になる。一覧から外さずに待つよう、参加者へ伝える」と書く。
   - 決定（2026-12-15、利用者）: (a)。行った変更は、下の「利用者の決定の後に行った変更」の5にある。
5. 受付やrulesを戻した後の再開（同じrehearsalで見つけた）。
   - 起きること: 通常の書込の受付を戻した後、端末は、再読み込みをするまで「同期済み」へ戻らなかった
     （利用者の報告。再読み込みをしないまま待った場合は、確かめていない）。全拒否のrulesを戻した
     後は、35秒待っても戻らず、同期の表示の「もう一度つなぐ」を押すと、約2秒で再開した（host）。
   - codeを読んだ範囲では、止まった後に自動でやり直すのは、通信の失敗と、無料枠の上限のときだけ
     である。受付の停止の文面は、「時間をおいて、もう一度お試しください」である。
   - 選択肢: (a) そのままにして、運用計画の再開の手順へ、「参加者に、『もう一度つなぐ』か再読み込みを
     頼む」と書く。(b) 受付の停止で止まった端末が、一定の間隔（たとえば10分ごと）で、自動で
     確かめ直すようにする（clientの変更。readが増える）。
   - 決定（2026-12-15、利用者）: (a)。codeは変えない。運用計画7.1へ書いた。protocol 8章も、同期の
     途中では受付設定を読み直さず、「もう一度つなぐ」で読み直す、としている。
6. 配信先が`index.html`をcacheさせると、更新の後にappが起動しない点（同じrehearsalで見つけた）。
   - 起きたこと: Firebase Hostingのpreview channelは、指定が無いと、`index.html`を
     `Cache-Control: max-age=3600`で配信する。1時間以内に2回buildを置き換えたとき、新しいService Worker
     が、browserのHTTPのcacheにあった1つ前の`index.html`を、自分のcacheへ入れた。起動のときの照合が
     合わず、「安全のためアプリを起動できませんでした」（`active-worker-identity-mismatch`）で止まり、
     「更新を再確認」でも戻らなかった。保存dataは、変わっていない。配信の設定で`index.html`を
     `max-age=0, must-revalidate`にし、古いcacheの期限が切れた後に、新しいbuildを置くと、戻った。
   - 共有機能のcodeではなく、既存の更新の部品と、配信の設定の組み合わせである。実際の配信の設定
     （`vercel.json`）は、pageに`Cache-Control`を指定していない。実際の配信先が、どのheaderを返すかは、
     確かめていない。
   - 選択肢: (a) M6の完了の条件には入れず、公開前に確かめる項目へ、「実際の配信先の`index.html`の
     `Cache-Control`」を足す。Service Workerが、自分のcacheへ入れるfileを、HTTPのcacheを通さずに取る
     ようにする修正は、共有機能とは別の作業にする。(b) このbranchで、Service Workerを直す（既存の
     更新の動きが変わるので、一般機能の試験をやり直す）。
   - 決定（2026-12-15、利用者）: (a)。このbranchのcodeは、変えていない。Service Workerの修正
     （`src/sw.ts`の`cache.addAll`が、URLの文字列をそのまま渡していて、HTTPのcacheが使われる）は、
     別のsessionの作業として提案した（始めるかどうかは、利用者が決める）。公開前に確かめる項目は、
     運用計画7.1と、検証計画4章のG5の欄に書いた。

引き継いだ確認（上の「M5までから引き継ぐ確認」）の、この記録の時点の状態:

- 済んだもの: 共有OFFのbuildの性能（合格のrunが1つ。上）。`JoinRoomDialog.tsx`のfocus（M6で足した
  試験）。起動を止めた画面の`#id_token`（決定4）。診断の出力（決定2）。`AGENTS.md`（決定3）。
- 行ったが、答えが出ていないもの: 起動の時間切れの原因（未特定）。
- 行っていないもの（承認の後の作業、または利用者の操作が要るもの）: 共有を有効にしたbuildと
  共有中の性能。実際の端末、実際の回線の切断、sleep、PWAのbackgroundからの復帰、実際のGoogle
  loginでの、M4bとM5の動き。実際の大きさの地図と15万マスの地図。test用projectでの実測と、仮置きの
  上限の確定。期限切れroomの削除と、緊急停止の、consoleでの具体的な手順。

確かめていないこと（この記録の時点）:

- M6で足したcodeと試験を、実際のFirebase projectに対して動かすこと（すべて、emulatorと作り物の
  接続設定だけで確かめた）。
- rules、emulatorを使う試験、共有のbrowser試験を、commit `2725f1a`そのものの上で流し直すこと
  （commitの前の、同じ内容の作業ツリーで流した）。
- 共有中の性能（性能未確認）。10回（`completion`）の測定。
- 対象browser（desktop Chrome、desktop Edge、Android Chrome、Androidのinstalled PWA）と、実際の端末。
  今回のbrowserの確認は、すべてPlaywrightのchromiumである。
- 実際の配信先（HTTPS）でのService Worker更新、installしたPWAでの更新、protocol versionやrulesが
  変わる更新。
- 起動を止めた画面が出たときに、session storageに残る招待と、local storageに残るloginの途中の
  記録の扱い（上の「変えていない点」。codeを読んだだけである）。
- 停止手順、rollback、期限切れroomの削除（どれも、実行していない）。

2026-12-15の追記: 上の一覧のうち、対象browserと実際の端末、実際の配信先（HTTPS）でのService Worker
更新とinstallした画面での更新、停止手順とrollbackは、同日に行った（下の「承認の後に行った作業」の
6と7）。共有中の性能、10回の測定、protocol versionやrulesが変わる更新、期限切れroomの削除は、
確かめていないままである。

次に行う、利用者の承認が要る作業（1件ずつ、対象と内容を示して、承認を得てから行う。1、2、6は、
2026-12-15に行った。結果は、下の「承認の後に行った作業」にある。3は、利用者の決定で測り方を変えて
行った（下の「利用者の決定の後に行った変更」の2。roomに入った状態は、測っていない）。4と5も、
2026-12-15に行い、もう一度、片付けた。結果は、下の「承認の後に行った作業」の4〜8にある）:

1. test用projectへの、rulesとindexのdeploy（Firebase CLI。今のrulesは、確認のたびに全拒否へ戻して
   あるはずだが、こちらでは確かめていない）。
2. test用projectでの実利用と、無料枠の実測（実際のFirestoreへの書込と削除。loginと端末の操作は、
   利用者が行う。人数は、上の判断2で決まる）。
3. 共有中の性能の測定（共有を有効にしたbuild。相手をemulatorにするか、test用projectにするかも、
   そのときに決める）。
4. 停止手順とrollbackのrehearsal（test用projectで、全拒否のrulesへの切替と復帰、server gateの
   開閉、gate OFFのbuildへ戻したときに既存の運用が続くこと）。
5. 対象browserと実際の端末での確認（検証計画12章。HTTPSの配信先が要るので、Hostingのpreview
   channelの作成を含む）。
6. 確認の後の片付け（書いた文書の削除、rulesを全拒否へ戻す）。

承認の後に行った作業（「進める順序」の2と3。1件ずつ、承認を得てから行う）:

1. test用projectへの、rulesとindexのdeploy（2026-12-15。利用者の承認: 同日）。
   - 行ったこと: commit `4ce36d8`の`firebase/firestore.rules`と`firebase/firestore.indexes.json`を、
     Firebase CLIで、test用projectへdeployした（`artifacts/sharing-m2-real-check-20261211/project-cli.mjs`
     の`deploy-rules`。project IDは表示しない）。rulesとindex定義は、2026-12-12のcommit `72e2913`から
     変わっていない（M4の実機確認で使ったものと同じである）。
   - 結果: CLIは、rulesの構文の検査、rulesの反映、index定義の反映を、成功と表示した。index定義は、
     deployの後にCLIで読み戻し、repositoryの定義と同じであること（複合indexは0、索引から外す指定は
     6つ）を確かめた。
   - 確かめていないこと: 反映されたrulesの内容の読み戻し（CLIに、読み戻すcommandが無い）。rulesが
     実際に受け付ける／拒否すること（実際のFirestoreへの書込が要るので、次の作業で確かめる）。
   - 今の状態: **test用projectのrulesは、全拒否ではなく、共有のrulesである**。dataは、書いても
     消してもいない。serverの受付設定の文書（`sharingConfig/runtime`）は、以前の確認の片付けで
     消してあるはずである（こちらでは確かめていない）。無い間は、roomの作成、参加、書込は、rulesに
     拒否される。次の作業の前に、これまでと同じく、利用者がconsoleでこの文書を作り、3つのgateを
     trueにする。
   - 戻し方: `project-cli.mjs`の`deploy-deny-all`（全拒否のrulesをdeployする）。確認が済んだら戻す。
2. test用projectでの実利用と、無料枠の実測（2026-12-15 01:35〜01:47。利用者の承認: 同日。人数は、
   上の判断2への回答で、3人にした）。記録は`artifacts/sharing-m6-real-check-20261215/README.md`。
   - 条件: commit `d4471f9`（source clean）の、共有ON・test用projectの接続設定のbuildを、手元の
     `http://localhost:4195`で配信した（HTTPSではない。deployはしていない）。buildの出力の走査
     （`bundle-scan/scan-dist.mjs`）は通った（実際の接続設定のbuildでも、秘密鍵、emulatorへつなぐ
     code、source mapは無い）。dataは、作り物のevent（300件、日が2つ、地図4枚）である。serverの
     受付設定の文書は、利用者がconsoleで作った。hostはdesktop Chrome、member 1はdesktop Edge、
     member 2はClaudeのdesktop appの中のbrowserである。loginとEdgeの操作は利用者が、ほかの操作は
     Claudeが行った。
   - 行ったこと: hostのroomの作成、2人の参加と取り込み、3人の購入の記録（10件、10件、6件）、member
     の価格の変更4件、hostの購入予定数量の変更2件、memberの実行列への移動（routeの送信）、hostと
     member 2の再読み込み、member 2の退出、hostのroomの終了。
   - 結果: どの操作も、rulesに拒否されず、相手の画面へ届いた。再読み込みの後は「同期済み」へ戻り、
     内容が一致した。退出と終了の後も、それぞれの端末のeventは残った。終了の後、member 1の画面は
     「共有停止中」と、終了の説明を出した。不具合は、見つからなかった。
   - 使用量（consoleの値。利用者が読んだ）: 確認の前は、read 0、write 0。終了の後は、read 1,540
     （1日の無料枠50,000の3.1%）、write 379（20,000の1.9%）。deleteは、片付け（次の項）の後に
     読んだ値で、364（20,000の1.8%）。clientが退出と終了で消した分と、片付けでCLIが消した分の合計で、
     内訳は分からない（emulatorの測定では、300商品・地図2枚のroomの終了で320）。
   - 見積もりとの照らし合わせ（計算。内訳は測っていない）: emulatorの測定の、操作1回あたりの値を
     今回の操作の回数へ当てはめると、read約1,130、write約367になる。実測との差（read約410、write
     約12）は、rulesが参照する文書のread（書込1回につき約1）と、最終確認時刻の更新を足すと、ほぼ
     合う。実測は、見積もりの数え方と食い違わなかった。5人では行っていないので、5人・300商品・
     1日の値は、運用計画8.6の見積もり（read 11,479＝23.0%、write 1,781＝8.9%、delete 320＝1.6%）を
     判断の材料にする。
   - 予定から変えた点: hostの品目の削除は、行っていない（browserの標準のdialogで、拡張機能経由の
     操作が止まるおそれがあるため）。地図は、予定の2枚ではなく、4枚になった（作り物のbackupの
     作りによる。上限の中である）。
   - 確かめていないこと: 5人での動き。1日を通した利用での使用量（今回は12分で、見積もりで最も多い
     最終確認時刻の更新を、ほとんど含まない）。deleteの内訳。終了の直後に、
     roomの文書が消えていたこと（consoleは、片付けの後に見た。次の項）。招待の作り直しと停止、memberを外す操作、hostの品目の追加と削除、地図の入れ替え。
     実際の端末（Android）、installしたPWA、HTTPSの配信先、回線の切断、sleep。無料枠の超過の動き。
     上の判断1（招待の作り直しと参加が重なったとき）は、今回の操作では試していない。
   - 今の状態: roomは、hostが終了した。**test用projectのrulesは、共有のrulesのままである**。
     `sharingConfig/runtime`も残っている。accountごとの文書が残っていることがある。各browserの
     `localhost:4195`の保存領域（作り物のeventと、loginの状態）も残っている。片付け（下の6）は、
     利用者の承認の後に行う（同じ日に行った。次の項）。
3. 確認の後の片付け（上の一覧の6。2026-12-15 01:55。利用者の承認: 同日）。
   - 行ったこと: 先に、test用projectのrulesを全拒否へ戻した（`project-cli.mjs`の`deploy-deny-all`。
     CLIは、構文の検査とrulesの反映を、成功と表示した）。次に、`sharingRooms`、`sharingInvites`、
     `sharingUsers`、`sharingConfig`を、CLIで再帰的に削除した（`project-cli.mjs`の`delete`。4つとも、
     終了codeは0。CLIは、消した件数を表示しなかった）。手元の配信（4195番）を止め、test用projectの
     接続設定で作った`dist`を消し、確認に使ったChromeのtabを閉じた。
   - 今の状態: **test用projectのrulesは、全拒否である**。serverの受付設定の文書も消したので、次に
     test用projectで確認するときは、rulesのdeployと、consoleでの受付設定の作成から、やり直す。
   - 片付けの後の確認: 利用者が、consoleのFirestoreの「データ」で、コレクションが1つも残って
     いないことを確かめた（2026-12-15）。
   - 確かめていないこと: 全拒否のrulesが、実際に読み書きを拒否すること。
   - 残っているもの: 各browser（Chrome、Edge、Claudeのdesktop appの中のbrowser）の`localhost:4195`の
     保存領域にある、作り物のeventと、loginの状態（利用者の側で消す。消さなくても、実dataには
     影響しない）。Edgeの端末は、終了したroomとの結び付けを持ったままである。
4. test用projectへの、rulesとindexのdeploy（2回目。2026-12-15 11:31。利用者の承認: 同日。上の一覧の
   4と5の確認のため）。
   - 行ったこと: commit `83d1f4e`の`firebase/firestore.rules`と`firebase/firestore.indexes.json`を、
     1回目と同じ方法（`project-cli.mjs`の`deploy-rules`）で、test用projectへdeployした。2つのfileは、
     1回目にdeployしたもの（commit `4ce36d8`）と同じである。
   - 結果: CLIは、rulesの構文の検査、rulesの反映、index定義の反映を、成功と表示した。index定義は、
     deployの後にCLIで読み戻し、repositoryの定義と同じであること（複合indexは0、索引から外す指定は
     6つ）を確かめた。
   - 確かめていないこと: 反映されたrulesの内容の読み戻し。rulesが実際に受け付ける／拒否すること。
   - 今の状態: **test用projectのrulesは、全拒否ではなく、共有のrulesである**。dataは、書いても
     消してもいない。serverの受付設定の文書（`sharingConfig/runtime`）は、片付けで消してあるので、
     利用者がconsoleで作るまで、roomの作成、参加、書込は、rulesに拒否される。
   - 戻し方: `project-cli.mjs`の`deploy-deny-all`。確認が済んだら戻す。
5. Hostingのpreview channelの作成（2026-12-15 11:34。利用者の承認: 同日。上の一覧の5の確認のため）。
   - 配信したもの: commit `2c2501d`を、この作業ツリーで、共有を有効にして、test用projectの接続設定で
     buildした出力（`npm run build:release-a`。source clean）。出力を走査し、source map、秘密鍵の印、
     emulatorのhostが無いことを確かめた。
   - 行ったこと: `artifacts/sharing-m3-https-check-20261212/hosting-cli.mjs`の`deploy`で、test用projectの
     Hostingに、preview channel（名前は`m3-login-check`。2026-12-22に自動的に消える）を作り、buildを
     置いた。Hostingの本番のchannel（`live`）と、Firestoreには、触れていない。URLは、repositoryの
     外のfileへ書いた（project IDを含むので、ここへは書かない）。前回のchannelは消してあったので、
     URLは新しい。
   - 確かめたこと: channelの一覧に、`m3-login-check`と`live`がある。配信先の`/`、
     `/release-identity.json`、`/sw.js`、`/manifest.webmanifest`が200を返し、CSPのheaderが付いている。
     `/release-identity.json`のbuild IDは、`2c2501d`である。
   - scriptが作業ツリーへ残した2つ（`firebase.hosting.json`と`.firebase/`）は、消した。
   - 確かめていないこと: browserで開いたときの動き、login（利用者が、Google Cloud consoleで、戻り先の
     URLを登録した後に確かめる）。
   - 戻し方: scriptの`delete`でchannelを消す。登録した戻り先のURLを、Google側のclientから消す
     （利用者）。
6. 対象browserと実際の端末での確認（2026-12-15 11:44〜13:08と、14:21まで。利用者の承認: 同日。上の
   一覧の5）。記録の全文は、`artifacts/sharing-m6-device-check-20261215/README.md`にある。
   - 条件: 上の5のpreview channel（HTTPS）。buildは、commit `2c2501d`、12:57からは`2361f33`（下の
     「利用者の決定の後に行った変更」の4の修正を入れたもの。同じchannelへ置き直した。利用者の承認:
     同日）。hostはdesktop Chrome（Claudeが、拡張機能を通して操作した。loginは利用者）、member 1は
     desktop Edge、member 2はAndroidのChromeと、installした画面（どちらも利用者が操作した。結果は、
     利用者の報告による）。dataは、作り物のevent（300件、地図4枚）。serverの受付設定と、loginの
     戻り先の登録は、利用者がconsoleで行った。
   - 期待どおりだったこと（検証計画12章の項目）: 3つの端末とinstallした画面でのlogin、logout、
     もう一度のlogin。roomの作成、URLでの参加（Edge）、QRでの参加（Android）。招待を開いた後、
     addressと履歴に`#…`が残らないこと（Chrome）。購入の記録の同期。機内モードでの操作と、戻した
     後の送信（Android）。別のappへ切り替えている間の変更が、戻ったときに届くこと（Android）。
     横向きと縦向き（Android）。keyboardだけでの共有の画面の開閉とfocus（Edge）。memberを外す操作、
     招待の作り直し、古い招待が使えないこと。appの更新（Service Workerの更新。共有中に、3つの端末で）。
     Service Workerのcacheに、Firebaseの通信が無いこと（Chrome。42件とも配信先のfile）。サイトデータを
     消した後に、loginし直してroomへ戻ること（Edge）。退出（Android）。roomの終了（host）。Chromeの
     consoleに、CSPの違反とerrorは無かった。通信先は、配信先と`googleapis.com`だけだった。
   - 見つかった不具合: hostに外されたmemberが、参加し直せず、一覧からも外せなかった（下の「利用者の
     決定の後に行った変更」の4）。直したbuild（`2361f33`）で、一覧から外す操作、新しい招待での参加の
     し直し、一覧から外さないままの参加のし直しが、期待どおりになった。
   - 観察（不具合には数えない）: Androidでinstallした画面は、元から開いていたChromeのtabを閉じる
     まで、同期しなかった。共有の送受信は、1つの端末の中で、1つの画面だけが担当する作りで、Androidの
     Chromeのtabとinstallした画面は、同じ保存領域を使う。
   - 確かめていないこと: 終了の後の、member 1の画面の表示（聞いていない）。機内モードの間の、同期の
     表示の文面。端末のsleep。5人での動き。desktop Chromeの、拡張機能を通さない操作。desktopの
     browserでの、狭い幅の表示（狭い画面は、Androidの端末で見ただけである）。終了の後のmember 1の
     表示は、利用者も覚えていなかった。
   - 使用量（consoleの値。利用者が読んだ）: この確認、下の7のrehearsal、8の片付けを合わせて、
     read 3,422（1日の無料枠の6.8%）、write 828（4.1%）、delete 364（1.8%）。1日の合計（上の2の
     確認を含む）は、read 4,962、write 1,207、delete 728だった。操作ごとの内訳は、測っていない
     （運用計画8.6）。
7. 停止手順とrollbackのrehearsal（2026-12-15 13:16〜14:16。利用者の承認: 同日。上の一覧の4）。
   roomに3人が入っている状態で、運用計画7.1の順に行った。buildは`2361f33`。記録の全文は、上の6と
   同じfileにある。
   - 通常の書込の受付を止めて、戻す（利用者がconsoleで`writesEnabled`を切り替えた）: 止めている間、
     3つの端末とも、変更は端末に残り、同期の表示は「共有停止中。共有の受付を、運用側で止めて
     います。…送っていない変更が1件あります（この端末のイベントには残っています）」になった。
     戻した後、再読み込みをすると「同期済み」になり、止めている間の3つの端末の変更が、そろった。
   - 参加と作成の受付を止めて、戻す（利用者がconsoleで`joinEnabled`と`createEnabled`を切り替えた）:
     止めている間、招待を開いた端末と、roomを作ろうとしたhostに、「共有の受付を、運用側で止めて
     います。…」と出て、参加も作成も始まらなかった。参加済みのmemberの変更は、届いた。戻した後、
     参加できた。
   - 全拒否のrulesへ切り替えて、戻す（Claudeが、Firebase CLIで行った。13:35と13:42）: 全拒否の間、
     3つの端末とも、操作しないうちに「共有停止中」になった。その間に変えた内容は、端末に残った。
     共有のrulesへ戻した後、同期の表示の「もう一度つなぐ」を押すと、その内容が「要確認」として
     出て、「この端末の変更をもう一度送る」で「同期済み」になった（捨てられず、黙って送られる
     こともなかった）。
   - 共有OFFのbuildを配信する（Claudeが、同じpreview channelへ置いた。commit `0b6cb97`）: 更新を
     適用すると、3つの端末とも、appが起動し、eventが残り、共有の表示とbuttonが消え、品目の状態を
     変えられた。hostでは、通信先は配信先だけで、IndexedDBのdatabaseは4つとも残っていた。
   - 共有ONのbuildへ戻す（`2361f33`。番号の古いbuildへ戻す更新になる）: 更新を適用すると、3つの
     端末とも、loginと「共有中」が戻った。共有OFFの間に変えた内容は、「要確認」として出て、
     送り直すと「同期済み」になった。
   - 見つかった点（上の「利用者の判断を求める点」の4〜6）: 全拒否の間の表示が、「メンバーでは
     なくなっています」になること。受付やrulesを戻しても、自動では再開しないこと。配信先が
     `index.html`をcacheさせると、更新の後にappが起動しないこと（共有OFFのbuildの1回目。commit
     `8780520`。配信の設定を直し、古いcacheの期限が切れるのを待って、`0b6cb97`でやり直した）。
   - 行っていないもの（検証計画16章の項目）: rulesの修正のdeployと、直前のrulesへの戻し（全拒否との
     切り替えだけを行った）。listenerが切れた後の収束。rulesの逸脱のときの封じ込め。期限切れroomの
     削除。無料枠の超過のときの表示と回復。所要時間の計測（運用計画2.3。CLIでの全拒否のdeployは、
     片付けのときに約8秒だった。それ以外は、測っていない）。
8. 確認の後の片付け（2026-12-15 14:23。利用者の承認: 同日）。
   - 行ったこと: `project-cli.mjs`の`deploy-deny-all`で、rulesを全拒否へ戻した。`delete`で、
     `sharingRooms`、`sharingInvites`、`sharingUsers`、`sharingConfig`を、再帰的に削除した。
     `hosting-cli.mjs`の`delete`で、preview channelを消した（channelの一覧に、`live`だけが残って
     いることを確かめた）。手元のbuild、URLを書いたfile、確認に使ったChromeのtabを、消した。
   - 確かめていないこと: consoleで、文書が残っていないこと。全拒否のrulesが、実際に読み書きを拒否
     すること（rehearsalでは、全拒否の間に、3つの端末が止まることを見た）。
   - 利用者の側の片付け（Google側のclientに登録した戻り先のURL、Androidへinstallしたapp、各browserの
     配信先のサイトデータ）: 利用者が、同日に「完了しました」と報告した。

利用者の決定の後に行った変更（2026-12-15）:

1. 招待の作成の送り直し（上の「利用者の判断を求める点」の1の決定）。
   - 変えたもの: `src/features/sharing/data/roomService.ts`の`issueInvite`。新しい招待の作成が
     `not_authorized`で拒否されたら、roomを読み直し、まだ招待を作れる状態（自分がhostで、公開中で、
     期限内）なら、同じ招待を1回だけ送り直す。roomが終了または期限切れになっていたら、その理由を
     返す。2回目も拒否されたら、今までどおり、拒否を返す。ほかの失敗（通信の失敗など）では、送り
     直さない。rulesと画面は、変えていない。protocol 5.2と検証計画8.4へ書いた。
   - 試験: `roomService.test.ts`へ3件を足した（1回だけ送り直す。2回目も拒否なら知らせる。roomが
     終わっていたら送らず、ほかの失敗でも送り直さない）。`sharingRaces.emulator.test.ts`は、説明だけを
     直した（2回目も拒否された場合も、通る結果として残してある）。
   - 実行した検査（commitの前の作業ツリー）: `roomService.test.ts` 60件、`npm run typecheck`、
     `npm run lint`、`npm run format:check`、`npm run test:sharing-client` 39件、
     `npm run test:sharing-browser` 21件、共有のintegration 240件。どれも通った。rulesは変えて
     いないので、`npm run test:sharing-rules`は、流していない。
   - 競合の試験の繰り返し（emulator）: 変更の前は、6回のうち5回で、hostの側の拒否が出た。変更の
     後は、6回（1回につき、始める時刻の差を6通り。計36通り）流して、hostの側の拒否は、1回も
     出なかった。繰り返しのcommandの指定を誤り、unitの試験の全体が毎回流れた。6回のうち1回目は、
     試験は全部通ったが（4,034件）、別の試験file（`useApplicationSnapshot.test.tsx`）の実行用processの
     起動に失敗し、終了codeが1だった（2回目から6回目は、4,138件が通った）。原因は、確かめていない。
   - 確かめていないこと: 実際のprojectで、この拒否が起きるか、送り直しで作れるか。
2. 共有中の性能の測り方（上の「次に行う、利用者の承認が要る作業」の3）。
   - 文書どおりに測れない点: 検証計画15章は、共有中も`AGENTS.md`の手順で測る、と書いていた。共有
     できるeventは300件までなので、500件の条件は、共有中にはできない。既存の計測器は、roomを作る
     手順と、emulatorへつなぐ手順を持たない（検証計画15章へ書いた）。
   - 決定（利用者）: 共有を有効にしたbuild（roomには入らない）で、既存の全144ケースを、各5回
     （`short`）で測る。roomに入った状態での測定は、行わない。共有中（roomに入った状態）の性能は、
     **性能未確認**のままである。
   - buildの条件: `VITE_SHARING_ENABLED=true`と、作り物の接続設定（実在しないproject）。
     `VITE_SHARING_EMULATOR`は付けない（付けると、release用のbuildの検査が拒否する）。loginして
     いないので、Firestoreへはつながらない。buildの出力に、共有のprotocolの文字列（`sharing-fs-v1`）が
     あることを確かめた。
   - 測定の前に、一般機能のbrowser試験を、このbuildで流した（commit `26bc824`。4並列）: 623件通過、
     3件失敗、skip 54件。失敗は、どれも試験の側の前提によるもので、製品のcodeは変えていない。
     - `recovery-launch-fragment.spec.ts`の2件: 共有を無効にしたbuildが、addressのfragmentを残すことを
       確かめる試験である。共有を有効にしたbuildは、設計どおり取り除く。`VITE_SHARING_ENABLED`が
       `true`のときは、skipする条件を足した（共有を有効にしたbuildの動きは、
       `tests/sharing-browser/sharing-blocked-startup.spec.ts`が確かめている）。
     - `cross-feature-consistency.spec.ts`の1件（長押しでの保存の失敗）: 画面にある`role="alert"`の
       領域が1つだけ、という前提で探していた。共有を有効にしたbuildには、`ItemEntryNotice`の、
       読み上げ用の領域（中身は空）がもう1つある。警告を、文面で探すように直した。確かめる内容
       （失敗の文面が表示される）は、同じである。
     - 直した後（commit `ec50cd5`）: 共有を有効にしたbuildで、この3件は、2件skip・1件通過だった。
       共有を無効にしたbuild（`ec50cd5`、source clean）では、3件とも通った。
   - 測定（commit `ec50cd5`。共有を有効にしたbuild。`npm run test:browser:short`。各5回、全群1並列、
     retry 0。2026-12-15）。失敗したrunは、失敗のまま記録する。成功した分だけを補ってはいない。
     runの記録は、作業ツリーの`artifacts/dnd-selection-rendering/after/<run>`（git管理外）にある。

     | run                                                             | 場所              | 結果   | 内容                                                                                                                          |
     | --------------------------------------------------------------- | ----------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
     | `2026-12-15T00-54-45-448Z-d3c92b78-ddb8-4059-9f65-6e16067975a7` | この作業ツリー    | 不合格 | 一般機能の部分で8件が失敗（616件通過、skip 56件）。runnerはそこで止まり、性能4群は実行されなかった（測定値は無い）            |
     | `2026-12-15T01-27-44-223Z-96bacfcf-520b-4d80-adad-1947e963ba03` | `D:\esp-m6-check` | 合格   | 一般機能624件通過・失敗0件・skip 56件。`shopping` 16、`range` 20、`drag` 8、`transfer` 100が通過。4群とも証拠の検証が`passed` |
     - 1回目の失敗の8件は、どれも、試験が受け取るdownloadが取り消し（`canceled`）になる失敗だった
       （`ios-file-transfer.spec.ts`の2件、`integrated-block-remediation.spec.ts`の2件、
       `responsive-performance.spec.ts`の4件）。原因は、この作業ツリーのpathの長さである。同じbuildと、
       このうちの2件の試験で、次を確かめた。共有の有無と、この日の変更は、関係がない。

       | 条件                                                          | 結果                      |
       | ------------------------------------------------------------- | ------------------------- |
       | 直接実行（出力先は既定）                                      | 2件通過                   |
       | runnerが渡す環境変数を付けて、直接実行                        | 2件通過                   |
       | 出力先を、runnerと同じ長さ（222文字）のfolderにして、直接実行 | 2件失敗（同じ`canceled`） |

       前日の合格したrunは、pathの短い一時作業ツリー（`D:\esp-m6-check`）で流していた。1回目を
       この作業ツリーで流したのは、手順の誤りである。性能の測定は、pathの短い作業ツリーで流す。

     - 合格したrunは、1回目とは別の、最初からやり直したrunである（`npm ci`からやり直した、新しい
       一時作業ツリー）。`samplingProfile`は`short`（各5回、`completionEligible: true`）、source stateは
       `clean`、全群1並列だった。
     - 合格したrunの最も遅い値は、`shopping`が中央値43.8ms・95%点46.1ms（基準65／100ms）、`range`が
       71.1ms・71.6ms、`drag`が64.1ms・81.9ms、`transfer`が97.9ms・103.3ms（3群の基準は160／160ms）
       だった。`transfer`の保存の補助は50.7ms・52.5msだった。値の読み出し方は、共有を無効にした
       buildのrun（上の「共有OFFのbuildでの性能の手動測定」）と同じである。
     - 読み方: これは、共有のcodeを入れたbuildで、共有していないeventを操作したときの値である。
       共有を無効にしたbuildの合格（commit `2725f1a`のrun）とは、別の記録である。commitが違い、
       各5回の記録どうしは、変更前後の比較に使わないので、2つのrunの値の差を、速くなった、
       遅くなった、の証拠にしない。runの記録（`run-result.json`）は、buildの共有の設定を持たない。
       共有を有効にしたbuildだったことは、このrunのlog（buildの出力の走査の行）と、この文書だけが
       示す。
     - 確かめていないこと: roomに入った状態の性能（**性能未確認**）。10回（`completion`）の測定。
       実際の通信がある状態の性能。

3. 最初の起動の通信（上の「利用者の判断を求める点」の3の決定）: M6とは別のsessionの作業にした。
   このbranchのcodeは、変えていない。
4. hostに外されたmemberが、参加し直せず、一覧からも外せない不具合の修正（2026-12-15。対象browserと
   実際の端末での確認の途中で、利用者が見つけた。直すことは、同日に利用者が決めた）。
   - 起きていたこと（test用project、commit `2c2501d`のbuild、desktop Edge）: hostがmemberを外した後、
     そのmemberが、作り直した招待を開くと、「このアカウントは、この共有に既に参加しています」と出て、
     参加の入力欄が出なかった。roomの画面を開いても、「この共有ルームのメンバーではなくなって
     います」と、「もう一度確かめる」「戻る」しか出なかった。hostの画面では、人数は減っていた。
   - 原因（codeを読んだ）: 招待を開いたときの「参加済み」の判定が、account自身の一覧
     （`sharingUsers`の`joinedRoomIds`）だけを見ていた。外された人の一覧は、本人が直すまで残る。
     その一覧を直す操作（「一覧から外す」）は、room文書を読めたときにしか出ず、外された人は
     room文書を読めない。このため、外された人は、参加し直すことも、一覧からroomを消すことも
     できなかった（一覧の枠は5つ）。これまでの試験は、外された後に、一覧を直す処理を直接呼んで
     いたので、この順を通っていなかった。前日の3人の実利用では、memberを外す操作を試していない。
   - 変えたもの: `roomService.ts`の`previewInvite`と`joinRoom`（一覧にroomがあるときは、room文書を
     読んで、memberかどうかを確かめる。memberでなければ、通常の参加へ進む。一覧にroomを重ねて
     足さず、room数の上限にも数えない）。`RoomDetail.tsx`（room文書を`member_inactive`で読めなかった
     ときに、案内の文と「一覧から外す」を出す。押すと、自分の一覧からroomを外し、この端末の
     結び付けを消す）。rulesは、変えていない。protocol 5.2と5.7へ書いた。
   - 読取の回数: 既に参加しているaccountが招待を開いたとき、room文書の読取が1回増える（ほかの場合は、
     変わらない）。運用計画8.6の見積もりには、入れていない（1回の操作につき1回で、無料枠の見積もりに
     影響する大きさではない）。
   - 試験: unit 3件（`roomService.test.ts`。一覧に残ったままの参加し直し、room数の上限に数えない
     こと、room文書の読取の失敗を返すこと）、画面のintegration 2件
     （`SharingFlows.integration.test.tsx`。「一覧から外す」が一覧だけを直すこと、招待を開くと参加の
     入力欄が出て参加し直せること）、emulator 1件（`roomService.emulator.test.ts`。実際のrulesで、
     一覧に残ったままの参加し直しと、一覧だけの修正が通ること）を足した。
   - 実行した検査（commitの前の作業ツリー）: `npm run typecheck`、`npm run lint`、
     `npm run format:check`、共有のunit 833件（skip 40件は、emulatorが要る試験）、共有のintegration
     242件、`npm run test:sharing-client` 40件、`npm run test:sharing-browser` 21件。どれも通った。
     rulesは変えていないので、`npm run test:sharing-rules`は、流していない。
   - 実際のprojectでの動き: 直したbuildを置き直した後、desktop Edgeで確かめた（上の「承認の後に
     行った作業」の6。利用者の報告）。
   - 確かめていないこと: 自動の試験での、browserの画面のこの順（E2Eの試験は、足していない）。性能
     （性能未確認。変えたのは、共有の画面と参加の処理だけで、買い物listの部品は変えていない）。
5. 全拒否のrulesの間の表示の修正（2026-12-15。上の「利用者の判断を求める点」の4の決定）。
   - 変えたもの: `sharingSync.ts`の`findStopCause`（受付設定の文書の読取が権限で拒否されたときは、
     `sharing_disabled`にする。room文書だけが拒否されたときは、これまでどおり`member_inactive`）。
     `roomService.ts`の`requireGate`（同じ）、`requireRoom`（room文書を権限で拒否されたとき、受付設定の
     文書を読んで、それも拒否されるなら`sharing_disabled`にする。通信の失敗などで読めなかった場合は、
     これまでどおり`member_inactive`）、`previewInvite`（招待の読取が拒否されたときも、同じ）。rulesは、
     変えていない。protocol 8章へ書いた。
   - 変わる動き: 全拒否の間、同期の表示は「共有停止中。共有の受付を、運用側で止めています。…」に
     なり、一覧から外す操作を案内しない。roomの画面も、同じ文面と「もう一度確かめる」になり、
     「一覧から外す」は出ない。止めている間の変更は、`sharing_disabled`で止まったときと同じ扱いに
     なる（端末に残り、「もう一度つなぐ」の後に、同じ変更が送られる。直す前は、「要確認」として
     出ていた）。
   - 読取の回数: room文書を権限で拒否されたとき（外されたmemberが、roomの画面を開いたときなど）に、
     受付設定の文書の読取が1回増える。
   - 試験: unit 3件（`sharingSync.offline.test.ts`の1件: 全拒否の間は`sharing_disabled`で止まり、
     戻した後に同じ変更が送られること。`roomService.test.ts`の2件: 全拒否の間は、roomの読取、招待の
     読取、作成が`sharing_disabled`になり、戻した後は、roomにいないaccountが`member_inactive`になる
     こと。受付設定の読取が通信で失敗した場合は、`member_inactive`のままであること）、画面の
     integration 1件（`SharingFlows.integration.test.tsx`: 全拒否の間、roomの画面に「一覧から外す」が
     出ないこと）。作り物のserverの「何も通さない」状態（`world.down`）で確かめた。
   - 実行した検査（commitの前の作業ツリー）: `npm run typecheck`、`npm run lint`、
     `npm run format:check`、共有のunit 836件（skip 40件は、emulatorが要る試験）、共有のintegration
     243件、`npm run test:sharing-client` 40件、`npm run test:sharing-browser` 21件。どれも通った。
     rulesは変えていないので、`npm run test:sharing-rules`は、流していない。
   - 確かめていないこと: 実際のFirestoreの全拒否のrulesでの、直した後の表示（直す前の表示は、
     rehearsalで見た。受付設定の読取は`getDocFromServer`で、cacheを使わないことを、codeで確かめた）。
     emulatorでの、全拒否のrulesとの組み合わせ（emulatorの試験は、rulesを入れ替えない）。足した試験が、
     直す前のcodeで失敗すること。性能（性能未確認。変えたのは、止まった理由を調べる処理だけである）。

release候補のcommitと、その上での検査（2026-12-15）:

- release候補は、commit `d983eb8`にした（M6のcodeの変更が、すべて入った最初のcommit。その後の
  commitは、文書と記録だけである）。productionへのdeployと、productionのclient gateを開くことは、
  行っていない。
- 検査は、`D:\`の直下の一時作業ツリー（`D:\esp-m6-check`。`d983eb8`をcheckoutし、`npm ci`を行った。
  未commitの変更は無い）で流した。logは、
  `artifacts/sharing-m6-release-prep-20261214/logs/candidate-d983eb8-*.log`にある（git管理外）。

| 検査                                                      | 結果                                                                                                                                                  |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run quality:local`                                   | 通過（unit 4,105件通過・skip 40件、integration 1,571件通過・skip 88件、worker 307件通過、ほか`2725f1a`のときと同じ項目）                              |
| `npm run test:coverage`                                   | 通過                                                                                                                                                  |
| `npm run test:sharing-rules`                              | 201件通過、失敗0件（emulator）                                                                                                                        |
| `npm run test:sharing-client`                             | 40件通過（emulator）                                                                                                                                  |
| `npm run test:browser:functional`（共有OFFのbuild）1回目  | **実行できなかった**（終了code 1）。buildは通ったが、4173番を別のsessionの試験が使っていて、試験用のserverを起動できなかった。試験は1件も走っていない |
| `npm run test:browser:functional` 2回目                   | **不合格**。680件のうち、625件通過、skip 54件、失敗1件                                                                                                |
| `npm run test:browser:functional` 3回目                   | 通過。626件通過、skip 54件、失敗0件（4並列、再試行なし、12.9分）                                                                                      |
| `npm run test:a11y`                                       | 2件通過                                                                                                                                               |
| `npm run test:sharing-browser`（共有ONのbuildとemulator） | 21件通過                                                                                                                                              |

- 2回目の失敗の1件は、`shopping-cross-column-drag.spec.ts`の「OFF selection rejects reversed hall
  buckets before drop: native」である。最初の起動が、復旧の画面（診断code
  `first-install-identity-unavailable`）になり、30秒で時間切れになった。試験の本体には、進んでいない。
  上の「利用者の判断を求める点」の3（最初の起動の通信を、やり直さない点）と、同じ症状である。その
  修正は、別のsessionのbranchにあり、このbranchには入っていない。この失敗の原因を、このrunで
  確かめたわけではない。失敗のときの画面の写しは、
  `artifacts/sharing-m6-release-prep-20261214/logs/candidate-d983eb8-browser-functional-failed-test/`に
  ある。
- 1回目と2回目は、失敗のまま記録する。3回目の通過を、2回目の失敗の取り消しには使わない。
- `d983eb8`では行っていないもの: 性能の測定（性能未確認。合格した測定は、`2725f1a`の共有OFFの
  buildと、`ec50cd5`の共有ONのbuildの、各5回である）。test用projectでの手動の確認と、停止手順の
  rehearsal（commit `2c2501d`と`2361f33`のbuildで行った。`2361f33`から`d983eb8`までに変わった製品の
  codeは、止まった理由を調べる処理（`sharingSync.ts`の10行と、`roomService.ts`の38行）だけである）。
  実際の接続設定で作った`d983eb8`のbuildの走査。
- gateの判定（検証計画4章の「release候補での判定」）: `PASS`と書いたgateは、無い。G1は`FAIL`
  （一般機能のbrowser試験の2回目の1件）、G0とG2〜G6は`NOT RUN`（自動試験の分は、release候補で
  通った。手動の確認は、release候補のbuildでは行っていない）。trace matrixは、自動試験だけで
  確かめる50行を`PASS`へ変えた。
- 利用者の判断が要る点（release候補での判定について）:
  1. G1の、起動の失敗の1件の扱い。(a) 起動の通信をやり直す修正（別のsessionのbranch）を取り込んだ
     後のcommitを、新しいrelease候補にして、検査を流し直す。(b) 3回目の通過を、G1の証跡として
     受け入れる（2回目の失敗は、記録に残す）。
  2. 手動の確認（test用project、実際の端末、停止手順）の扱い。(a) release候補のbuildで、短い確認を
     やり直す（test用projectへのdeployと書込の承認が要る）。(b) `2361f33`までのbuildでの確認を、
     差分（止まった理由を調べる処理だけ）を確かめたうえで、受け入れる。
  3. G0の、上限値と対応browserの確定。

決定（2026-12-15、利用者）: 上の1は、(a)「修正を入れて流し直す」。2と3は、まだ決まっていない。

2つの修正の取り込みと、新しいrelease候補（2026-12-15）:

- このbranchへ、次の2つのbranchをmergeした（どちらも、mainから切ったbranchで、別のsessionが作った。
  mergeの前に、製品のcodeの差分を読んだ。pushはしていない）。
  - `fix/first-install-identity-fetch-retry`（commit `bd571fe`）: 最初の起動の、release identityの
    通信が終わらなかったとき（通信の失敗、5xx、15秒の時間切れ、本文を読めない）に、300msと
    1,000msの後の2回まで、やり直す。届いた応答の判定（4xx、形の崩れ、内容の不一致）は、1回の
    ままで、起動の安全の検査は変えていない。変わるのは、`src/pwa/recovery/outerRecoveryAgent.ts`と、
    その試験、`tests/browser/csp-full-flows.spec.ts`である。merge commitは`a28f38e`。
  - `fix/sw-precache-bypass-http-cache`（commit `a6f0bbe`）: Service Workerのinstallが、precacheの
    fileを、browserのHTTP cacheを使わずに取る（`cache: "reload"`）。上の「利用者の判断を求める点」の
    6（rehearsalのR4で起きた`active-worker-identity-mismatch`）の修正である。変わるのは、`src/sw.ts`、
    `src/sw.worker.test.ts`、`README.md`と、新しい試験`tests/browser/pwa-update-http-cache.spec.ts`で
    ある。merge commitは`a27c8a9`。
- mergeの競合: `src/sw.worker.test.ts`の1か所。両方のbranchが、同じ場所に試験の組を足していた。両方を
  残した。このbranchの「消されたprecacheの入れ直し」（M6で足した）は、installと同じ処理を通るので、
  入れ直しも`cache: "reload"`で取るようになった。その試験4件は、URLの文字列ではなくrequestを受ける
  形へ直し、`cache: "reload"`であることを確かめるようにした。製品のcodeは、mergeの結果のままで、
  手では変えていない。
- 新しいrelease候補は、commit `a27c8a9`にした。`d983eb8`での判定（上）は、そのまま残す。
- `a27c8a9`での検査（一時作業ツリー`D:\esp-m6-check`。未commitの変更は無い）: `npm run quality:local`が
  **失敗した**。`verify:dependency-usage`が、取り込んだ試験`tests/browser/pwa-update-http-cache.spec.ts`の
  `new URL("../../dist/", import.meta.url)`を、解決できない依存と判定した（こちらで見たのは、
  `dist`が無い作業ツリーでの失敗である。修正を作ったsessionの報告では、`dist`があっても失敗し、
  そのsessionは、この検査を流していなかった。commit `19abf29`のmessageの「`dist`をbuildした
  ときだけ解決できる」は、確かめていない推測で、正しくない）。`quality:local`は、そこで止まったので、その後ろのtype、lint、unit、integration、
  workerなどは、この実行では走っていない。同じ`a27c8a9`で、`npm run test:coverage`（5,993件通過）、
  `test:sharing-rules` 201件、`test:sharing-client` 40件、`test:browser:functional`（628件通過、skip
  54件、失敗0件）、`test:a11y` 2件、`test:sharing-browser` 21件は、通った。`a27c8a9`は、release
  候補として不合格である。
- 直し: commit `19abf29`で、その試験の1行を変え、`dist`の場所を、fileの場所からのpathとして求める
  ようにした（製品のcodeは、変えていない）。`dist`が無い作業ツリーで、`verify:dependency-usage`が
  通ることを確かめた。release候補は、`19abf29`に改めた。
- `19abf29`での検査（同じ一時作業ツリー。`dist`を消してから流した。未commitの変更は無い。logは、
  `artifacts/sharing-m6-release-prep-20261214/logs/candidate-19abf29-*.log`）。どれも、1回で通った。

| 検査                                                      | 結果                                                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `npm run quality:local`                                   | 通過（unit 4,113件通過・skip 40件、integration 1,571件通過・skip 88件、worker 309件通過、ほか） |
| `npm run test:coverage`                                   | 通過                                                                                            |
| `npm run test:sharing-rules`                              | 201件通過、失敗0件（emulator）                                                                  |
| `npm run test:sharing-client`                             | 40件通過（emulator）                                                                            |
| `npm run test:browser:functional`（共有OFFのbuild）       | 通過。682件のうち、628件通過、skip 54件、失敗0件（4並列、再試行なし、13.0分）                   |
| `npm run test:a11y`                                       | 2件通過                                                                                         |
| `npm run test:sharing-browser`（共有ONのbuildとemulator） | 21件通過                                                                                        |

- gateの判定（検証計画4章の「release候補を改めた後の判定」）: `19abf29`では、`FAIL`のgateは無い。
  `PASS`のgateも無い。G0〜G6は、`NOT RUN`である（自動試験の分は、通った。手動の確認は、`19abf29`の
  buildでは行っていない）。
- `19abf29`で行っていないもの: 性能の測定（性能未確認。起動の処理と、Service Workerのinstallを
  変えた後は、測っていない）。`npm run test:release-a-browser`（Service Workerの修正を作ったsessionは、
  自分のbranchで流した、と報告している。こちらでは流していない）。test用projectでの手動の確認と、
  停止手順のrehearsal。実際の配信先での、Service Workerの更新。実際の接続設定で作ったbuildの走査。
- 起動の失敗（`first-install-identity-unavailable`）は、修正を取り込んだ後の2回（`a27c8a9`と
  `19abf29`の、一般機能のbrowser試験）では、出ていない。もともと、まれに起きる失敗なので、2回で
  出なかったことは、直ったことの証明ではない。失敗した通信の原因は、分かっていない（修正は、
  1回の失敗で起動が止まらないようにするものである）。
- 残っている、利用者の判断: 上の2（手動の確認を、release候補のbuildでやり直すか）と、3（G0の、
  上限値と対応browserの確定）。

決定（2026-12-15、利用者）: 上の2は、(a)「短い確認をやり直す」。

release候補のbuildでの、短い確認（2026-12-15 17:17〜18:00。test用project。記録は、
`artifacts/sharing-m6-recheck-20261215/README.md`）:

- 承認（利用者。その都度）: rulesとindexのdeployと、Hostingのpreview channelの作成。roomの作成。
  buildの置き換え（2回）。全拒否のrulesへの切替と復帰。終了。片付け。
- build: commit `19abf29`（release候補）と、commit `a9719a0`（更新を確かめるための、番号だけが違う
  build。`19abf29`との差分は、配信用のscript 1 fileで、製品のcodeは同じ）。どちらも、source clean、
  共有ON、test用projectの接続設定で作り、出力の走査が通った（実際の接続設定で作ったbuildの走査は、
  これで行った）。
- 配信: 配信用のscriptへ`--host-default-cache`を足し（commit `a9719a0`）、`index.html`が
  `Cache-Control: max-age=3600`で返る状態にした。判断6の不具合（rehearsalのR4）が起きた条件と同じである。
- 端末: desktop Chrome（host。Claudeが操作した）、desktop Edge（member）、AndroidのChrome（member）。
  EdgeとAndroidは、利用者が操作し、結果は、利用者の報告である。
- 結果（どれも、期待どおり。失敗は無い）:
  1. 3人での、作成、招待からの参加、取り込み、購入の記録の同期（3台で1件ずつ）、退出、終了。終了の
     後、hostとEdgeのeventは、端末に残った。
  2. buildの置き換えと更新を、2回（`19abf29`→`a9719a0`→`19abf29`。最初に開いてから10分後と、その
     9分後）。hostのChromeでは、2回とも、新しいService Workerのcacheの中の`index.html`が、新しい
     buildのもので、更新の後にappが起動し、loginと「共有中」が残った。EdgeとAndroidも、2回とも
     更新できた（利用者の報告）。
  3. 全拒否のrulesの間、hostは「共有の受付を、運用側で止めています」と表示し、memberではなくなった
     という文面と、一覧から外す案内は、出なかった（判断4の修正の確認。このときのbuildは`a9719a0`）。
     EdgeとAndroidも、期待どおりだった（利用者の報告）。止めている間の変更（3台で1件ずつ）は、端末に
     残った。
  4. rulesを戻した後、hostは、自動では再開せず（判断5のとおり）、「もう一度つなぐ」で「同期済み」に
     なり、止めている間の変更が送られた。EdgeとAndroidの分も、hostへ届いた。「要確認」は、出ていない。
  5. 終了の後のEdge（前回は「不明」）: 「この共有ルームは終了しています」と、一覧から外す案内が出た
     （利用者が、画像で示した）。
- 行っていないもの: 検証計画12章の項目の全部（狭い幅、keyboard、機内モード、installした画面、
  サイトデータを消した後の復帰）。受付設定の切替と、共有OFFのbuildの配信と戻し。memberを外す操作、
  招待の作り直し、価格と数量とroute。5人での確認、1日を通した利用、端末のsleep。gate OFFとONの
  buildでの、既存の操作とXLSXの出し入れ（`M-FLG-001`、`M-LOC-001`）。性能の測定（性能未確認）。
- このappの中のbrowser（Claudeのdesktop appのbrowser pane）は、Service Workerを登録できず、appが
  起動しなかったので、3台目には使えなかった。対象のbrowserではないので、製品の不具合としては
  扱っていない。原因は、調べていない。
- 片付け（17:59〜18:00。利用者の承認）: rulesを全拒否へ戻し、`sharingRooms`、`sharingInvites`、
  `sharingUsers`、`sharingConfig`の文書をCLIで削除し、preview channelを削除した（channelの一覧は、
  `live`だけ）。手元のbuildと、URLを書いたfileと、一時作業ツリーも消した。この確認の分の使用量は、
  聞いていない。
- gateの判定（検証計画4章の「release候補のbuildでの短い確認の後の判定」）: `PASS`のgateは、無い。
  `FAIL`のgateも、無い。G0〜G6は、`NOT RUN`のままである（どのgateも、内容の一部しか、release候補で
  実行していない）。
- 残っている、利用者の判断: 3（G0の、上限値と対応browserの確定）。

決定（2026-12-15、利用者）: 上の3は、「この案で確定」。未決だった6件（要件定義8.2）を、仮置きの値のまま
確定する。地図の上限だけは、手元で測ってから確定する。

G0の未決事項の確定（2026-12-15）:

| ID            | 事項                 | 確定した値                                                      |
| ------------- | -------------------- | --------------------------------------------------------------- |
| `SHR-DEC-002` | 商品上限             | 600件（2026-12-20に、300件から変えた。`SHR-DEC-158`。11.37）    |
| `SHR-DEC-007` | 正式browser          | PCのChrome、PCのEdge、AndroidのChrome、Androidのinstallした画面 |
| `SHR-DEC-023` | Firestoreのregion    | 東京（production用projectを作るときに決まる）                   |
| `SHR-DEC-029` | 地図の上限           | 1 roomに6枚、1枚は圧縮後で3.6 MBまで                            |
| `SHR-DEC-030` | hallへの手動割り当て | hostが管理する共有data                                          |
| `SHR-DEC-031` | routeの送信の間隔    | 最後の変更から3秒                                               |

- 地図の上限の測定（手元だけ。Firestoreも、emulatorも使っていない。appの圧縮の処理をそのまま使った。
  記録とscriptは、`artifacts/sharing-m6-map-size-20261215/`）:

| 地図                                                       | マス      | 圧縮前   | 圧縮後  | part | 上限に対する割合 |
| ---------------------------------------------------------- | --------- | -------- | ------- | ---- | ---------------- |
| 実際の地図（既存のfixture。1日分、blockが115）             | 36,385    | 3.28 MB  | 0.20 MB | 1    | 5.6%             |
| 実際の地図を、15万マスまで並べたもの                       | 150,000   | 13.5 MB  | 0.82 MB | 1    | 22.7%            |
| 15万マスの全部に、数字、8色のどれか、4辺の線を入れたもの   | 150,000   | 39.1 MB  | 0.82 MB | 1    | 22.7%            |
| 空の15万マス                                               | 150,000   | 67 byte  | 69 byte | 1    | 0.0%             |
| 実際の地図を、16回並べたもの                               | 582,160   | 53.2 MB  | 3.20 MB | 4    | 88.8%            |
| 15万マスの全部に、違う数字、違う色、違う色の線を入れたもの | 150,000   | 40.1 MB  | 6.16 MB | ―    | 送る前に断る     |
| 実際の地図を、32回並べたもの                               | 1,164,320 | 106.6 MB | 6.40 MB | ―    | 送る前に断る     |

- 実際の地図と、15万マスの地図は、どちらも、part 1つ（90万byte）に収まった。実際の地図を16回
  並べたもの（約58万マス）は、上限（3.6 MB）に収まり、32回並べたものは、収まらなかった。上限を
  超える地図は、圧縮の処理が、送る前に断った（`too-large`）。圧縮して、展開し直した内容は、どれも、
  元と同じhashだった。
- 「違う数字、違う色」の地図は、圧縮が効かないように作ったもので、実際の地図の形ではない。
- 圧縮と展開の時間は、開発機で、実際の地図が約0.3秒と約0.1秒、15万マスが約1〜2秒と約0.5〜1秒だった
  （各1回。記録の中にある）。Androidの端末では、測っていない。
- 画面確認用のevent dataは、使っていない（実際の配置図から取り出した、既存のfixtureで測った）。
- `SHR-DEC-030`は、codeとrulesを読んで確かめた: 手動割り当ては、日ごとの設定の文書
  （`layout/current`の`assignments`）にあり、書けるのは、hostだけである（rules）。memberの端末では、
  品目の編集dialogのhallの選択を止める（その試験がある）。appを動かしては、確かめていない。
- `SHR-DEC-031`は、実装の値（`SHARED_SEND_DELAY_MS`、3秒）を、そのまま確定した。
- 確定しても、確かめていないまま残ること: 5人での利用と、1日を通した利用の、実際のFirestoreでの
  使用量。低速回線と、性能の低いAndroidでの、最初の参加の時間。desktopのbrowserの幅を狭めた表示。
  routeの送信の間隔の操作感。Androidの端末での、地図の圧縮と展開の時間。iOS。
- G0の判定: 確定する事項は、すべて確定した。上の「確かめていないこと」を残したまま、G0を`PASS`と
  書くかどうかは、利用者の判断を待つ（それまでは、`NOT RUN`のままにする）。

決定（2026-12-15、利用者）: G0は、「`PASS`と書く」。上の「確かめていないこと」が残ることを承知のうえでの
判断である。検証計画4章へ、G0を`PASS`、G1〜G6を`NOT RUN`と書いた。残っている、利用者の判断は、無い。
G1〜G6を`PASS`にするには、release候補のbuildで、それぞれのgateの残り（検証計画4章の「release候補で
実行していないもの」）を行う必要がある。

決定（2026-12-15、利用者）: G1の残りの手動の確認を、「続けて行う」。共有OFFのbuildと共有ONのbuildを、
手元で動かして確かめる。

G1の残りの手動の確認（2026-12-15。記録は`artifacts/sharing-m6-g1-manual-20261215/README.md`）:

- 条件: commit `19abf29`の、共有OFFのbuildと共有ONのbuild（一時作業ツリーで、未commitの変更が無い
  状態から作った。buildの出力の検査は、どちらも通過）。手元の`vite preview`。開発機のChrome（Claudeが
  操作）と、アプリ内ブラウザ（更新の確認だけ）。dataは、作り物のevent（300品目）、既存の作り物のXLSX
  （150品目）、repositoryにある地図のfixture。loginと、共有の画面を開く操作と、test用projectへの書込は、
  行っていない。画面確認用のevent dataは、使っていない。
- 共有OFFのbuild（`M-FLG-001`、`M-LOC-001`、`M-NFR-001`）: 共有の入口と、共有の語は、出なかった。
  共有のdatabaseは、作られなかった。通信は、同じ配信元と、開発機のfiltering softwareがpageへ足すもの
  だけで、Firebase、Googleへの通信は、0件だった。backupの復元、購入状態と数量の変更、売切の回答の記録、
  実行モード、再読み込みの後の保持、XLSXの取り込み（150件）、XLSXの出力、出力したXLSXの取り込み直し
  （300件。内容は元と同じ）、地図の表示、検索は、どれも期待どおりだった。
- 共有ONのbuildを、共有を開かずに使う（`M-FLG-004`、`M-LOC-001`）: 入口（「共有を開く」）は出る。
  開かない間、Firebaseのchunkは読み込まれず、Firebase、Googleへの通信は0件で、loginの画面は出なかった。
  backupの復元、購入状態と数量の変更、再読み込みの後の保持、XLSXの取り込みと出力、実行モード、地図の
  表示は、共有OFFのbuildと同じ結果だった。出力したXLSXは、共有OFFのbuildの出力と、出力の時刻の1か所
  だけが違った。
- 共有ONから共有OFFへ戻す（同じaddressで、配信するbuildを差し替える）: 更新の案内が出た時点で、共有の
  入口が消え、eventと、購入状態、数量は、そのまま残った（Chrome）。更新の適用は、アプリ内ブラウザで
  見た（tabを閉じて約25秒の後に開き直すと、適用されていた。dataなし）。共有OFFから共有ONへ戻す向きも、
  アプリ内ブラウザで見た（約50秒の後に適用。起動は止まらなかった）。
- 分かったこと1（判断が要る）: 同じcommitの、共有OFFのbuildと共有ONのbuildは、Service Workerのcacheの
  名前と、release identityのfileの名前が、同じである。名前を決める`variantId`が、共有の設定を含まない
  ためである（2つのbuildで、同じ値だった）。中身は違う（`sw.js`など7 file）。そのため、差し替えの後、
  新しいService Workerがinstallされた時点で、動いている古いService Workerのcacheが、新しいbuildのfileで
  上書きされ、更新を適用する前から、画面が新しいbuildのものになる。更新の後も、古いbuildだけにあるfile
  （共有のchunk 7つ）が、cacheに残る。見た範囲では、起動は止まらず、dataは残った。ただし、`src/sw.ts`の
  作り（更新の間は、1つのbuildのfileだけを使う）とは、違う動きである。運用計画7.1の4（client gate
  OFF版の配信）は、同じcommitで設定だけを変えたbuildになるので、この動きになる。commitが違うbuild
  どうしでは、起きない。
  - 選択肢: (a) codeとbuildの仕組みは変えず、この動きを運用計画7.1へ書く。(b) cacheの名前と、release
    identityのfileの名前が、buildの中身で変わるように直す（buildの仕組みの変更。共有機能とは別の部品。
    既存の更新の試験と、証跡の検証scriptに影響する）。(c) gateを切り替えるbuildは、必ず、別のcommitで
    作る、と運用で決める。
  - 利用者の判断を待つ。それまで、codeも、運用計画も、変えていない。
- 分かったこと2（appの不具合ではない）: Chromeでは、tabを閉じて開き直しても、更新が「待ち」のままだった
  （10秒、45秒、6分の後）。Chromeを操作する道具で「新しいtabで開く」を使うたびに、同じ画面がもう1つ、
  道具のtab groupの外に開いたまま残っていたためである（Service Workerから見える画面の数と、同期のlockを
  持つ画面で確かめた。新しいportで、開いた直後から2つあった）。appの更新は、同じaddressの画面がすべて
  閉じるまで適用されない。残った画面は、道具からは閉じられないので、利用者に、閉じてもらう。
- 確かめていないこと: 性能（性能未確認）。EdgeとAndroidでの同じ確認。Chromeでの、更新の適用の後の状態。
  実際の配信先（HTTPS）での、同じcommitのbuildどうしの差し替え。共有を開いた後、roomに参加した後に、
  共有OFFのbuildへ戻したときの動き（release候補では、行っていない）。共有ONのbuildでの検索。
- 最初に復元した作り物のeventは、地図の画面が白紙だった。作り物の地図が、マスを1つも持たないためで
  ある（backupの中を読んで確かめた）。不具合ではない。
- G1の判定: G1の内容（room link、共有database、feature OFF回帰）のうち、release候補で実行していなかった
  手動の確認（`M-FLG-001`、`M-LOC-001`）は、行い、期待どおりだった。ただし、上の「分かったこと1」の扱いが
  決まっていない。これをG1の判定でどう扱うかは、利用者の判断を待つ（それまで、`NOT RUN`のままにする）。

決定（2026-12-15、利用者）: 上の「分かったこと1」は、「直さず記録、G1 `PASS`」。選択肢の(a)である。

- codeと、buildの仕組みは、変えない。release候補は、commit `19abf29`のままである。
- この動きを、運用計画7.1へ書いた（同じcommitで設定だけを変えたbuildへ置き換えると、更新を適用する前に、
  画面が新しいbuildのものになる。古いbuildだけにあるfileが、cacheに残る）。
- 直す場合の案（cacheの名前を、buildの中身で変わるようにする。または、`variantId`に共有の設定を含める）は、
  M6では行わない。行うかどうかは、決めていない。
- 承知のうえで残ること: 更新の案内が出ている間、古いService Workerの下で、新しいbuildの画面が動く。
  この状態で起動が止まらないことは、今回の数回（ChromeでON→OFF、アプリ内ブラウザで両方向。手元の
  配信）で見ただけである。実際の配信先、Edge、Android、roomに参加した後では、見ていない。
- G1の判定: `PASS`（検証計画4章）。G1の内容は、すべて、release候補`19abf29`で実行し、通った。性能は、
  G5の内容で、測っていない（性能未確認）。残っている、利用者の判断は、無い。

G2〜G6の残りのうち、手元だけでできる確認（2026-12-15。G1の決定の後。記録は
`artifacts/sharing-m6-g2-g6-local-20261215/README.md`）:

- 残りの項目（検証計画4章の「release候補で実行していないもの」）を、3つに分けた。
  - 承認なしで、手元だけでできるもの: G2の83件の照合のemulatorの側。G4の複数tab。G5の、共有中の
    Service Workerの更新、狭い幅、keyboardとfocus、色以外の状態の表示。G6（検証計画16章）の
    「explicit fallbackとXLSX退避」のうち、emulatorで見られる分。今回、行った（下）。
  - 利用者の承認が要るもの（test用projectへの操作）: rulesとindexのdeploy、Hostingのpreview channelの
    作成とbuildの配置、実際のFirestoreへの書込と削除（G2の83件、G3、G4、G6）、終わった後の片付け
    （全拒否のrulesのdeploy、文書の削除、channelの削除）。行っていない。
  - 利用者の操作が要るもの: Google login、consoleでの受付設定の文書の変更と使用量の読み取り、Google
    Cloud consoleでの戻り先の登録、EdgeとAndroidの端末の操作。行っていない。
- 条件: commit `19abf29`の一時作業ツリー（未commitの変更が無い状態。`npm ci`）で、emulator用の設定の
  build（共有ON）を作った。Firebaseのemulator、Playwrightのchromium、1並列、再試行なし。dataは、既存の
  作り物のevent（3品目）。test用projectと実際のFirestoreには、触れていない。Google loginも、行って
  いない。画面確認用のevent dataは、使っていない。
- 行った検査と結果（どれも、`19abf29`のbuild）:
  1. rulesの83件の照合のemulatorの側（`artifacts/sharing-m2-real-check-20261211/emulator-run.mjs`を、
     そのまま実行）: 83件すべて想定どおり（許可46、拒否37）。実際のFirestoreの側は、行っていない。
     2026-12-11の実際のprojectでの83件は、今のrulesより前のrulesでのものである（rulesの最後の変更は
     `72e2913`）。
  2. 共有中に、実際のService Workerを通してappが更新された場合
     （`artifacts/sharing-m6-release-prep-20261214/pwa-update/`を、そのまま、`19abf29`から`a9719a0`への
     更新で実行）: 3回実行して、3回通過。
  3. 狭い幅（320×568と375×812。新しい確認用のscript）: hostとmemberの共有の画面を、25の場面で写した
     （50枚）。横scrollと、左右からはみ出す要素は、0件。主な操作の部品（12種類）は、画面の中にあり、
     高さは44px以上だった（同期の表示の中の「要確認を開く」だけ、90×32）。状態は、語と記号で出る
     （「✓ 共有：同期済み」「× 共有：接続待ち（未送信 1件）」「！ 共有：要確認 1件」「！ 共有：
     共有停止中」）。
  4. keyboardだけの操作（同じscript）: 共有を開く、login、作成、URLのcopy、招待の作り直しと停止の確認、
     memberの退出、hostの終了を、Tab、Enter、Space、Escだけで行えた。focusは、dialogを開いた直後と、
     画面が切り替わった後は見出し、確認では「やめる」、やめた後と、Escで閉じた後は、開いたbuttonへ
     戻った。Tabで、dialogの外へは出なかった。loginの往復の直後にEscで閉じたときだけ、focusは、pageに
     なる（dialogが、loginから戻ったときに自動で開くので、戻る先のbuttonが無い）。
  5. 1つの端末の2つのtab（同じscript）: 2つ目のtabは、共有中のeventが編集不可で、理由が出る。入力は
     拒否され、行の表示は戻り、serverは変わらない。1つ目のtabを閉じると、2つ目のtabが引き継ぐ。
     再読み込みの後は、同期済みになり、その後の入力がserverへ届く。
  6. 終了の後の、memberの端末（同じscript）: 自分で気づいて「共有停止中」と案内を出し、その後も、
     eventを変更でき、XLSXを出力できた。
- 実行の回数: 1は1回、2は3回。3〜6のscriptは、有効な実行が2回。1回目は、狭い幅だけが通過し、ほかの
  3件は失敗した。3件とも、scriptの誤り（期待の取り違えと、その画面に無い部品を待ったこと）で、製品の
  動きは、期待どおりだった。scriptを直した2回目は、4件すべて通過した。その前に、configの誤りで
  起動しなかった実行が、1回ある。
- 気づいた点（利用者の判断を待つ。5の中）: 担当でないtabは、担当のtabの変更を表示しない（設計どおり）。
  その古い表示のまま担当を引き継ぐと、再読み込みの前に、同期の表示が「要確認 1件」になる。要確認の
  dialogは、1つ目のtabが購入済にした品目について、「前回この端末で行い、まだ送っていない変更です」
  「この端末の変更: 未購入」「サーバーが確定した内容: 購入済」と出す。この「この端末の変更」は、
  2つ目のtabで行った変更ではなく、古い表示とserverの内容との違いである。
  - 何も選ばなければ、serverへは、何も送られなかった。再読み込みすると、要確認は消え、品目は「購入済」に
    なった。
  - 「この端末の変更をもう一度送る」を選んだ場合は、試していない。codeを読んだ限りでは、古い値が
    送られ、1つ目のtabの購入の記録が取り消される（`src/features/sharing/data/sharingSync.ts`の、起動の
    ときの判定は、端末の内容とserverの内容が違い、送信待ちの記録も無いとき、「前回この端末で行い、
    まだ送っていない変更」として扱う）。
  - eventの画面には、再読み込みを求める表示は出ない（共有の画面の中にだけ、出る）。
  - 設計書11章は、引き継いだtabへ再読み込みを示す、と書いている。古い表示が「要確認」として出ることは、
    書いていない。同じ端末の別のtabでの同時の編集は、通常の利用の前提ではない（`AGENTS.md`）。
    ただし、この場面は、tabを閉じただけで起きる。
  - 選択肢: (a) codeは変えず、この動きを、設計書11章と運用計画へ書く。(b) 引き継いだtabが、古い
    表示のまま送受信を始めないように直す（例: 引き継いだときに、保存済みのeventを読み直す。または、
    再読み込みまで、編集不可のままにする）。release候補のcommitが変わり、検査のやり直しが要る。
    (c) M6では扱わず、公開の後の課題として記録する。
  - codeも、文書の仕様も、変えていない。
- 行っていない検査（どれも、利用者の承認か操作が要る）: G2の、実際のFirestoreでの83件。G3の、実際の
  Google loginとtest用projectでの、memberを外す操作、招待の作り直しと停止、価格と数量とroute、hostの
  品目の追加と削除、地図の入れ替え、5人での確認。G4の、機内モード、別のappからの復帰、installした
  画面、sleep、長い時間の切断、実際の端末での複数tab。G5の、検証計画12章の項目の、対象のbrowserと
  端末での確認。G6の、受付設定の切替、共有OFFのbuildの配信と戻し、5人での利用、1日を通した利用、
  無料枠の実測、16章の残り。
- 確かめていないこと: 性能（性能未確認。`npm run test:browser:short`は、実行していない）。実際の端末の
  幅と向き、desktopのbrowserの窓を狭めた表示（見たのは、Playwrightのviewportである）。地図とrouteの
  画面の、狭い幅とkeyboard。出力したXLSXの中身（大きさだけを見た）。installした画面とChromeのtabの
  組み合わせ。担当のtabに未送信の変更が残ったまま閉じた場合。EdgeとAndroid。
- gateの判定: G2〜G6は、`NOT RUN`のままにする。どのgateも、内容の一部を、emulatorと手元で確かめた
  だけである。期待した結果に反したものは、無い（`FAIL`は、無い）。trace matrixの行の状態も、
  変えていない。

決定（2026-12-15、利用者）: 上の「気づいた点」は、「直さず記録」。選択肢の(a)である。

- codeは、変えない。release候補は、commit `19abf29`のままである。
- この動きを、設計書11章（「M1の実装で決まった点」の、lockの引き継ぎ）と、運用計画9章（同じ端末で、
  2つの画面で開いている場合の注意）へ書いた。この場面では、「要確認」で選ばずに、再読み込みする。
- 直す場合の案（引き継いだときに、保存済みのeventを読み直す。または、再読み込みまで編集不可のままに
  する）は、M6では行わない。行うかどうかは、決めていない。
- 承知のうえで残ること: 古い表示のまま引き継いだ画面で、「この端末の変更をもう一度送る」を選ぶと、
  担当だった画面で行った変更が、取り消される（codeを読んだ限り。動かしては、確かめていない）。
  再読み込みを求める案内は、eventの画面には出ない。installした画面とtabの組み合わせ、実際の端末、
  担当の画面に未送信の変更が残ったまま閉じた場合は、見ていない。
- gateの判定は、変わらない（G4は、残りの確認が済んでいないので、`NOT RUN`のまま）。

決定（2026-12-15、利用者）: G2〜G6の残りの、進め方の4点。

1. 5人での確認（G3、G6）: 「3人で行う」。今あるGoogle account 3つと、3台で行う。5人での確認は、
   行っていないものとして書く。
2. 1日を通した利用と、無料枠の実測（G6）: 「今回の分だけ読む」。test用projectでの確認の後に、その日の
   使用量を、利用者がconsoleで読み、記録する。1日を通した利用は、行っていないものとして書く。
3. 性能の測定（G5）: 「確認の後に行う」。test用projectでの確認が終わった後に、`19abf29`で、
   `npm run test:browser:short`を実行する。それまでは、性能未確認である。
4. 検証計画16章の残り: 「rulesの修正のdeployと戻し」「listener断からの収束」「期限切れroomの削除」を、
   test用projectで行う。「無料枠の超過時の表示と回復」は、行わない（実際に超過させるのが難しい。
   表示と回復は、emulatorの自動試験にある）。

この決定の時点で、test用projectへの操作は、まだ、1つも承認されていない。操作ごとに、承認を得てから行う。
1と2で「行っていない」と書くものが残るので、G3とG6は、今回の確認が済んでも、`PASS`にはならない。

G2〜G6の残りの、test用projectでの確認（2026-12-15 23:54〜2026-12-16 02:50。記録は
`artifacts/sharing-m6-g2-g6-test-project-20261215/README.md`）:

1. rulesとindexのdeploy（2026-12-15 23:54。承認は「deployしてよい」）: `19abf29`と同じrulesとindexを、
   test用projectへdeployした。成功。
2. G2の、実際のFirestoreでの83件の照合（2026-12-16 00:01〜00:09。承認は「実行してよい」）: 確認用のpageを
   開発機のChromeで開き、hostと2人目のaccountで、段階A〜Dを実行した。83件すべてが、`19abf29`での
   emulatorの結果と同じだった（許可46、拒否37）。確認が書いた作り物の文書は、段階Dで消した。
   - loginと、受付設定の文書（`sharingConfig/runtime`）の作成と、gateの切替は、利用者が行った。pageの
     操作は、Claudeが行った。
   - 準備の中で行ったこと: `http://localhost:4195`に、以前の確認（`d4471f9`のbuild）のappのService Workerが
     残っていて、確認用のpageの代わりにappが表示されたので、その登録を外した（そのaddressのappのdataと
     cacheは、消していない）。pageの配信は、backgroundのcommandで行い、終わった後に止めた
     （`.claude/launch.json`は、このsessionからは編集できなかった。変えていない）。
   - G2の判定: `PASS`（検証計画4章）。G2の内容は、すべて、release候補`19abf29`で実行し、通った。
     期限切れ、同時の参加、remove、招待の再発行、大きいbatchは、実際のFirestoreでは行っていない
     （emulatorの試験にある）。
3. 配信するbuild（手元の準備。test用projectへの操作ではない）: `19abf29`を、未commitの変更が無い一時作業
   ツリーで、共有ON、test用projectの接続設定で作った（`npm run build:release-a`。build IDは`19abf29`、
   source clean）。`scan-dist.mjs`での走査は、通った（秘密鍵、emulatorのaddress、source mapは無い）。
   この時点では、配信先へは、まだ置いていない。

この時点で、test用projectのrulesは、release候補のrulesで、受付設定の3つのgateは、開いている。確認が
終わったら、全拒否へ戻し、文書を消す（承認が要る）。

続き（2026-12-16 00:12〜02:50。どれも、release候補`19abf29`のbuild。3台: hostはdesktop Chromeで、Claudeが
操作して画面を見た。member 1はdesktop Edge、member 2はAndroidで、利用者が操作し、結果は利用者の回答に
よる。hostへ届いた変更と通知は、Claudeが見た。dataは、作り物のevent（300件、地図4枚）である）:

4. 配信先の作成（00:12。承認は「作ってよい」）: test用projectのHostingのpreview channelへ、3のbuildを
   置いた。配信先のbuild IDは、手元のbuildと同じだった。
5. G3の、3人での確認（00:17〜01:0x）: login、作成、QRとURLからの参加、取り込み、購入の記録、価格、数量、
   route、hostの品目の追加と削除、地図の入れ替え、memberを外す操作、招待の作り直しと停止、新しい招待での
   参加し直しを行い、期待に反した結果は、無かった。
   - 行っていないもの: 5人での確認（上の決定の1）。
   - 確かめていないこと: memberの画面の文面の多く（止めた招待を開いたときの文だけ、写しで見た）。
     00:44に、外したmemberが参加者へ戻っていた経緯（どの招待で参加したか。作り直す前の招待が使えなかった
     ことは、利用者が見ている）。
6. G4とG5の、端末での確認（01:1x〜01:27）: Androidで、機内モード、別のappからの復帰、sleep（2〜3分）、
   縦と横、installした画面とChromeのtabの組み合わせ、長めの切断（10分）。Edgeで、logoutと再login、
   keyboardでの共有の画面の開閉、狭い幅（共有、地図、回る順番）、cacheとstorageの消去の後の再login。
   利用者の回答は、まとめて「全部期待どおり」。切断やsleepの間にもう一方の端末で行った変更と、戻した後の
   変更は、hostへ届いた（6件。印は、それぞれ行った人のものだった）。
   - 行っていないもの: Androidでのkeyboard。地図とrouteの画面の、keyboardだけでの操作。desktop Chromeでの、
     logoutと再login、cacheの消去。desktopのbrowserの2つのtabを、実際のprojectで（emulatorでは、上の
     「手元だけでできる確認」の5で見た）。devtoolsでの、通信先とCache Storageと保存場所の確認。
7. G6の、受付設定の切替（01:3x〜01:50。consoleの操作は、利用者）: `writesEnabled`を`false`にすると、
   hostの変更は端末に残り、「共有停止中」と理由が出た。`true`へ戻して「もう一度つなぐ」を押すと、
   送られた。`createEnabled`が`false`の間、hostの作成は、理由を示して断られた。`joinEnabled`が`false`の
   間、退出したmember 1の参加は、受け付けられなかった（利用者の回答。画面の文面は、聞いていない）。
   戻した後、member 1は参加し直せた。作成は、02:44に、2つ目のeventで行えた（その後、すぐ終了した）。
8. G6の、共有OFFのbuildの配信と戻し（01:52〜02:08。承認は「置いてよい」「置き直してよい」）: 同じ
   配信先のbuildを、`19abf29`の共有OFFのbuildへ差し替えた。3台とも、更新の適用の後に、appが起動し、
   共有の入口が消え、eventと内容が残った（hostでは、Firebaseのchunkを読み込まないことと、変更を保存
   できることも見た）。共有ONのbuildへ置き直すと、3台とも、共有が戻り、OFFの間の変更は、黙って送られず、
   「要確認」に出て、選んでから送られた。
   - 更新の案内が出ている間の画面は、hostでは、2回とも、古いbuildのままだった（G1の確認で見た、
     「更新を適用する前から、画面が新しいbuildになる」動きは、ここでは起きなかった）。
9. 検証計画16章の3件:
   - rulesの修正のdeployと、直前のrulesへの戻し（02:11〜02:15。承認は「deployしてよい」「deployし直して
     よい」）: repositoryのrulesは変えず、確認用のscript（`rules-rehearsal.mjs`）が、招待の作成だけを
     拒否するrulesを一時folderに作り、deployした。hostで、招待の作成が断られ、品目の変更は送られた。
     repositoryのrulesをdeployし直すと、招待を作れた。確認用のrulesを置いていたのは、約3分である。
   - listener断からの収束: 6の、機内モードと、長めの切断で見た。
   - 期限切れroomの削除（02:2x〜02:40）: 利用者が、consoleで、roomの期限を過去へ書き換えた。3台とも、
     「共有停止中」と、期限切れの文と、案内を出した。hostでは、その後の変更が端末に残り、送る列へは
     入らなかった。利用者が、consoleで、roomの文書2つ（期限切れのものと、G2の照合で終了したもの）を
     消した（下の階層も消える、と表示された。手間は、数クリック）。
10. 片付け（02:46〜02:5x）: rulesを全拒否へ戻した（承認は「戻してよい」）。`sharingRooms`、
    `sharingInvites`、`sharingUsers`を消した（承認は「3つを削除してよい」。消えた文書の数は、分からない。
    consoleでは、見ていない）。
    - 利用者の決定で残したもの: 受付設定の文書（`sharingConfig`。次の確認で使い回す）。配信先（2026-12-22に
      自動で消える。`19abf29`の共有ONのbuild）。
    - ほかに残っているもの: indexの定義、Authenticationのuser、Google側のclientへ登録した戻り先のaddress
      （期限の後に、利用者が消す）。手元の一時作業ツリー（性能の測定のため。その後に消す）。

期待と違った点（1件。利用者の判断を待つ）: 運用者がconsoleでroomの文書を消すと、そのroomを作った
accountは、appの「一覧から外す」で、そのroomを外せない。

- 見たこと（1回）: 9の削除の後、hostで「もう一度つなぐ」を押すと、「この共有ルームのメンバーではなく
  なっています（退出したか、作成した人が外しました）。」と出た。「一覧から外す」は、「この操作は許可されて
  いません。」で断られた。参加しただけの2台は、外せた（利用者の回答）。利用者が、consoleで、hostの
  accountの文書（`sharingUsers`）の`hostedRoomIds`と`joinedRoomIds`を空にした後は、hostでも外せた。
- codeを読んで分かったこと: 「一覧から外す」は、`roomService.ts`の`leaveRoom`を呼ぶ。roomの文書が
  読めないとき、`leaveRoom`は、`joinedRoomIds`からだけroomを除く。rulesは、`joinedRoomIds`が
  `hostedRoomIds`をすべて含むことを求めるので、作ったaccountの書込は、断られる。`hostedRoomIds`から除く
  のは、`closeRoom`（「共有を終了する」）だけで、roomの文書があるときにしか使えない。
- 起こりうること（確かめていない）: 作成できるroomは、同時に2つまでで、`hostedRoomIds`の件数で数える。
  作った人が終了しないまま、運用者がroomを消すと、その枠が戻らず、2つたまると、新しく作れなくなる。
  出る文面も、この場合の事実と合わない。
- 運用計画11章の後始末の手順には、作ったaccountの文書を直すことが、書かれていない。hostが終了した
  roomの文書が、`closed`の状態でserverに残ること（今回、1つ残っていた）と、それを消すことも、
  はっきりとは書かれていない。
- 選択肢: (a) codeは変えず、運用の手順へ、作ったaccountの文書を直すことと、`closed`のroomの文書を消す
  ことを足す。(b) roomの文書が無いときに、作ったaccountが`hostedRoomIds`からも除けるように直す（clientと、
  場合によってrules。release候補のcommitが変わり、検査のやり直しが要る）。(c) M6では扱わず、公開の後の
  課題として記録する。
- codeも、rulesも、運用の文書も、変えていない。

行っていないもの（この確認の後も残る）: 5人での確認。1日を通した利用。無料枠の超過時の表示と回復。
rulesの逸脱時の封じ込め。期限切れroomの削除の、中断と再実行。止まった後の、実際の端末でのXLSXへの出力。
所要時間の計測。性能（性能未確認。`npm run test:browser:short`は、実行していない）。確認の後の使用量の
読み取り（確認の前の値は、read 7,722、write 1,584、delete 1,422。無料枠の1日の途中の値である。確認の後の値は、2026-12-16の09時ごろに読んだ。下の「G5の小さい残り」）。

gateの判定（検証計画4章）: G3、G5、G6は、`NOT RUN`のままにする（G3は5人、G5は性能など、G6は5人・1日の
利用・無料枠の実測・16章の残りを、release候補で実行していない）。G4は、残りとして挙げていた項目を、
すべて、release候補で実行し、期待どおりだったので、`PASS`と書く（含まれないものは、検証計画4章に
書いた）。`FAIL`と書いたgateは、無い。期待と違った点は、運用者がconsoleで行う削除の後の動きで、G6の
内容（16章の「期限切れroomの定期削除」）に当たる。G6は、もともと`NOT RUN`のままである。

決定（2026-12-16、利用者）: 正式なreleaseまでの残りは、「最小の道筋で進む」。Claudeが示した、次の案で
ある。

1. 共有OFFのbuildの性能の測定（`npm run test:browser:short`。承認は「行ってよい」）の結果を待つ。
2. 上の「期待と違った点」は、選択肢の(a)にする。codeとrulesは変えず、運用の手順（運用計画11章）へ、
   roomを作ったaccountの文書を直すことと、`closed`のroomの文書を消すことを足す。release候補は、commit
   `19abf29`のままである。確認の後の使用量は、利用者が読む。
3. G5の小さい残り（Androidでのkeyboard、devtoolsでの確認）を行う。
4. G3とG6の残り（5人での確認、1日を通した利用、無料枠の超過）と、共有中（roomに入った状態）の性能は、
   行っていないものとして明記したまま、受け入れる。G3とG6は、`NOT RUN`のままになる。
5. productionの準備は、その後に、別の作業として立てる（M6の中では、行わない）。

- 承知のうえで残ること: roomを作ったaccountは、運用者がroomを消した後、運用者がそのaccountの文書を直す
  まで、appの「一覧から外す」でroomを外せない。出る文（「メンバーではなくなっています（退出したか、
  作成した人が外しました）」）は、この場合の事実と合わない。作成の枠が戻らないことは、起こりうることと
  して書いただけで、動かしては、確かめていない。直す場合の案（選択肢の(b)）は、M6では行わない。
- 4で受け入れるもののうち、検証計画17章の「仮上限と無料枠の実測がない」に関わる実測は、短い利用の分
  だけである（2026-12-15の12分の利用と、2026-12-16の約2時間の利用）。5人・1日の値は、無い。

共有OFFのbuildの性能の測定（2026-12-16。記録は`artifacts/sharing-m6-performance-20261216/README.md`）:

- 対象と環境: commit `19abf29`。未commitの変更が無い一時作業ツリーで、`npm run test:browser:short`を
  実行した（共有の設定なし。一般機能は4並列・再試行なし、性能4群は1並列・再試行なし）。
- 1回目（03:01〜03:17）: 一般機能のbrowser試験が、625件通過、3件失敗、54件skipで、runnerは、性能4群を
  実行せずに止まった。性能は、未確認のままである。
  - 失敗した3件は、どれも、試験の最初の起動の待ちで、「読み込み中...」の画面が、5秒たっても消え
    なかった（復旧の画面ではない）。3件は、36秒の間に起きた。同じ1分ほどの間、ほかのworkerで通過した
    試験も、所要時間が、ふだんの2〜4秒から6〜14秒に伸びていた。開発機の全体が、遅くなっていたと
    みられる。
  - 遅くなった原因は、分かっていない。このsessionは、その時刻に、commandを実行していない。Windowsの
    event logには、その時刻の記録は無かった。5秒より後にappが起動したかどうかは、見ていない。
  - 同じcommitの一般機能のbrowser試験は、2026-12-15に、1回で通っている（628件）。今回の失敗は、その
    通過で取り消さない。検証計画4章の状態の付け方に従い、G1の状態を、`FAIL`と書いた。扱いは、利用者の
    判断を待つ（最初のrelease候補`d983eb8`のときと、同じ扱いである）。codeも、試験も、変えていない。
  - M4bの後と、2026-12-14の測定で起きた起動の失敗（5.5b。最初の起動の通信が失敗して、復旧の画面に
    なり、30秒の時間切れになった）とは、症状が違う。今回は、復旧の画面は出ておらず、「読み込み中...」の
    まま、試験の5秒の待ちを超えた。最初の起動の通信をやり直す修正（`19abf29`に入っている）の後に、
    復旧の画面になる失敗は、今回も出ていない。
  - 決定（2026-12-16、利用者）: この失敗の扱いは、「2回目の結果で決める」。同じ条件でのやり直し
    （2回目。別のrunとして記録する）の結果を見てから、G1の状態を決める。それまで、G1は`FAIL`のままに
    する。
- 2回目（03:22〜04:20。1回目と同じ作業ツリー、同じcommit、同じcommand）: 全部通過した。runの`status`は
  `passed`、source stateは`clean`、profileは`short`（各5回、`completionEligible: true`）、性能4群は
  1並列・再試行なしである。
  - 一般機能のbrowser試験: 628件通過、54件skip、失敗0件。1回目に失敗した3件も、通った。
  - 性能4群: `shopping` 16ケース、`range` 20ケース、`drag` 8ケース、`transfer` 100ケースが通過し、
    証拠の検証は、4群とも`passed`だった（全144ケース）。
  - 最も遅い値（runの記録から、手元のscriptで読み出した）: `shopping`が中央値49.0ms・95%点53.5ms
    （基準65／100ms）、`range`が76.9ms・84.5ms、`drag`が75.7ms・99.8ms、`transfer`が116.6ms・127.8ms
    （3群の基準は160／160ms）。`transfer`の保存の補助は、51.1ms・53.2msだった。
  - これは、`19abf29`の、共有OFFのbuildの、各5回の測定の合格である。共有を有効にしたbuildは、
    `19abf29`では、測っていない（`ec50cd5`での合格は、流用しない）。roomに入った状態は、どのcommitでも、
    測っていない（性能未確認）。10回（`completion`）では、測っていない。
  - 1回目の失敗は、2回目では起きなかった。1回目の記録は、そのまま残す。G1を`PASS`へ戻すかどうかは、
    利用者の判断を待つ（それまで、`FAIL`のままにする）。
  - 決定（2026-12-16、利用者。2回目の結果を見たうえで）: G1は、「PASSへ戻す」。1回目の失敗は、開発機の
    全体が遅くなっていた間の、試験の起動の待ちの時間切れとして記録し、G1の判定の妨げにはしない。
    検証計画4章のG1を`PASS`へ戻し、trace matrixの`SHR-NFR-001`を`PASS`にした。承知のうえで残ること:
    開発機が遅くなった原因は、特定していない。5秒より後にappが起動したかどうかは、見ていない。
  - 元のrunの全体は、2つとも、作業ツリーの`artifacts/dnd-selection-rendering/after/`に写した（gitの
    管理の外）。一時作業ツリーは、その後に消した。

G5の小さい残り（最小の道筋の3。2026-12-16 09時台。記録は`artifacts/sharing-m6-devtools-20261216/README.md`、
検証計画4章の「devtoolsでの確認」）:

- 利用者の承認と回答（2026-12-16）: test用projectへの`19abf29`のrulesとindexのdeployは、「deployしてよい」。
  roomを1つ作って終了する操作は、「作って終了してよい」。全拒否へ戻す操作は、「戻してよい」。文書の削除は、
  「sharingRooms、sharingUsersを削除して良い（sharingInvitesはそもそも存在しない為）」。使用量は、
  「読み取り9641書き込み3076削除2697」。Androidの外付けのkeyboardは、「Androidでのキーボード操作は原則
  しない」。
- devtoolsでの確認（`19abf29`の共有を有効にしたbuild、test用projectの配信先、開発機のdesktop Chrome。
  Claudeが操作して読んだ）: 作り物のevent（300件）でroomを1つ作り、招待のlinkを別のtabで開き、roomを
  終了した。次のことを見て、どれも期待どおりだった。
  - 配信先のorigin以外の通信先は、設計7.5の3つだけである。
  - consoleへの出力と、CSPの違反は、0件である。
  - Cache Storageは、配信先のoriginの44件だけである。
  - 招待の秘密は、localStorage、sessionStorage、IndexedDBに、無い（hostの画面と、招待のlinkを開いた画面）。
  - 招待のlinkを開いた後、addressにfragmentは無く、履歴を戻って進めても、戻らない。
- 気づいた点（1件）: 招待のlinkを開いたpageでは、browserの読み込みの計測記録
  （`performance.getEntriesByType("navigation")`）に、開いたときのURLが、pageを閉じるか読み込み直すまで
  残る。appのcodeは、これを読まず、保存も送信もしない（`src/`と`public/`を検索して見た）。
  - 決定（2026-12-16、利用者）: 「記録して受け入れる」。codeは変えず、設計7.2へ注記を足した。release
    候補は、`19abf29`のままである。
- Androidでのkeyboard: 行っていない。利用者の指定で、確認の対象から外した。
  - 決定（2026-12-16、利用者）: `AGENTS.md`へ、利用の前提として「書き足す」。`AGENTS.md`へ、節を1つ足し、
    検証計画12章の項目へ、注記を足した。
- 使用量: 確認の前（09時ごろ）の値は、read 9,641、write 3,076、delete 2,697だった。前日からの3台での
  確認の前の値（read 7,722、write 1,584、delete 1,422）と、同じ1日の枠の中である。無料枠の2割に
  届かない。devtoolsでの確認の後の値は、読んでいない。
- 片付け: rulesを全拒否へ戻し（exit 0）、`sharingRooms`と`sharingUsers`を消した（どちらもexit 0。消えた
  ことは、読んでいない）。`sharingConfig`と、配信先（2026-12-22に、自動で消える）は、残してある。
- 見ていないもの: 共有中の編集の通信。Chromeの履歴の画面。logoutの後の保存場所。EdgeとAndroidでの、
  同じ確認。
- 見込みの誤り（Claude）: 承認を伺うときに、書込を「数十件の見込み」と書いたが、eventは300件で、作成の
  書込は300件を超える。
- gateの状態（検証計画4章）: 変わらない。G0、G1、G2、G4が`PASS`、G3、G5、G6が`NOT RUN`である。G5に
  残るのは、共有を有効にしたbuildの性能（`19abf29`では測っていない）、共有中の性能（行わない決定）、
  地図とrouteの画面のkeyboardだけでの操作、desktop Chromeでのlogoutと再login・cacheの消去である。
- 最小の道筋の1〜4は、これで終わった。残るのは、5（productionの準備を、別の作業として立てる）である。
  M6では、production用projectの準備、productionへのdeploy、productionのclient gateを開くことは、
  行っていない。

### 5.8 productionの準備（M6の後の、別の作業）

5.7の「最小の道筋」の5に当たる。M6とは別のsessionで行う。手順の案と、決まっていない点は、
[運用計画](./sharing-feature-operations.md) 13章にある。本節には、行ったこと、行っていないこと、
利用者の決定を書く。

守ること（着手のときの指示）:

- production用projectの作成と設定、rulesとindexのdeploy、Firestoreへの書込と削除、Firebase CLIの
  login、consoleでの変更、Vercelへのdeploy、client gateを開くこと、push、PRの作成、mergeは、利用者の
  承認を得るまで行わない。承認は、その1回の操作だけのものとして扱う。
- project ID、account、接続設定の値、addressは、repository、commit、報告へ書かない。test用projectの
  接続設定は、読むだけにし、productionへ流用しない。service accountのkeyは、扱わない。
- rules、index、製品のcodeを変える必要が出たら、変える前に、理由と案を利用者へ示す。
- 測っていない性能は、「性能未確認」と書く。過去の記録と合否は、書き換えない。

着手（2026-12-16。branch `claude/vigilant-nobel-fa9d56`。開始点は、M6のbranchの先頭`881bf16`）:

- 行ったこと（読むだけ）: `AGENTS.md`、`CLAUDE.md`、運用計画、本書の5.7、検証計画の4章・12.1・16章・
  17章、trace matrixの1章、M6の引き継ぎnoteを読んだ。`.github/workflows/`、`vercel.json`、
  `vite.config.ts`、`config/provider-policy.json`、buildと配布のscript、releaseの文書を読んだ（一部は、
  読むだけの補助のagentに調べさせ、要点を自分で読み直した）。
- 行ったこと（手元の操作）: 自分のbranchを、M6のbranchの先頭へ進めた（fast-forward）。利用者の決定の
  後に、`git fetch origin main`を1回行った（mainは、`d239eb5`のままで、branchを切った位置から動いて
  いない）。
- 行っていないこと: production、test用project、Vercelへの操作。push、PR、merge。Firebase CLIの実行。
  build、試験、測定の実行。

調べて分かったこと（文書とcodeを読んだ結果。動かしては、いない）:

1. productionへbuildが届く経路が、文書の間で食い違っている（運用計画13.1）。検証計画12.1は、deployは
   手動のworkflowだけが行う、と書き、`docs/各フェーズのFormal Exit達成.md`は、mainへのpushでVercelが
   自動で配布するのが従来の運用だ、と書いている。手動のworkflow（`Foundation release`）は、productionへの
   配布を実行しておらず、共有の6つの値を受け取るstepも無い。
2. Git連携の自動deployが有効なら、mainへのmergeそのものが、productionへの配信になる。共有が無効の
   buildでも、CSPの通信先の追加、Service Workerのfileの取り方、最初の起動の通信のやり直しは、今の
   利用者へ届く。既存のIndexedDBの定義は、変えていない。
3. 公開されるcommitは、release候補の`19abf29`ではなく、mainのmerge commitになる。`19abf29`の後の
   commitは、文書、証跡、`AGENTS.md`だけである（`git diff 19abf29 HEAD`で、製品のcode、rules、index、
   試験、設定、workflowに差が無いことを見た）。
4. mainとの差は、124 commitである。PRでは、`foundation-quality`（共有が無効のbuildでの検査一式）と、
   `sharing-rules`（emulatorでのrulesとroom操作の試験）が走る。共有を有効にしたbuildと、共有のbrowser
   試験は、CIに無い。
5. 実際のprojectへdeployするscript（`artifacts/sharing-m2-real-check-20261211/project-cli.mjs`）は、
   test用の設定fileを既定で読む。production用の手順は、運用計画3章で「未整備」だった。
6. 運用計画に、決まっていない点が残っている: productionのserver gateを開く順、API keyの制限、置いた
   rulesの確かめ方、監視の頻度、accountの削除の手順、緊急停止の所要時間（運用計画13.8）。

利用者への報告と、決定（2026-12-16）:

- 公開までの手順の一覧（運用計画13.2の形）、gateの状態、判断材料、文書の食い違いを報告し、どこまで
  進めるかを伺った。
- 決定: 「手元の準備を進める」。対象は、文書の下書きとcommitだけである。pushは、しない。
- この決定で行ったこと: 運用計画へ13章（productionの準備と、最初の有効化の案）を足し、3章と冒頭から
  参照した。検証計画12.1へ、配信の経路の食い違いの注記を足した。本節を書いた。製品のcode、rules、
  index、試験、設定は、変えていない。

Vercelの自動deployについての回答と、その後に分かったこと（2026-12-16。上のcommit `6bcfeb8`の後）:

- 利用者の回答: Git連携の自動deployは、「無効」。
- 回答の後に行ったこと（GitHubから読むだけ。何も変えていない）: `gh`で、release用のworkflowの実行の
  一覧と、deploymentの記録を読んだ。
  - `Foundation release`のworkflowは、1回も実行されていない（一覧が空だった）。
  - Vercelがproductionへ配信した最後の記録は、2026-08-04の、commit `806794d`である（基盤の計画書が、
    現状の説明の基準にしているcommitと同じ）。mainは、そこから598 commit進んでいる。
  - Vercelの画面やCLIからの手動の配信は、この記録に残らない。今のproductionが配信しているbuildの
    commitは、利用者がVercelの画面で見るまで、分からない。
- 帰結（運用計画13.1の末尾、13.5）:
  - mainへmergeしても、productionへは届かない。いま、mainのbuildをproductionへ届ける、動いている経路が
    無い。共有を公開するには、先に、配信の方法を決める必要がある（運用計画13.5の(ア)〜(エ)）。
  - productionへの最初の配信は、共有だけでなく、前に配信したbuildより後の、mainのすべての変更を運ぶ。
    前に配信したbuildを使っている端末が、実際のdataを持ったままmainのbuildへ更新される場合は、M6でも、
    この作業でも、確かめていない（基盤の計画の対象である）。
- この回答で行ったこと: 運用計画13.1、13.2、13.5、13.8と、検証計画12.1の注記へ、上を書き足した。
  製品のcode、rules、index、試験、設定は、変えていない。productionとVercelには、触れていない。

配信の方法の決定（2026-12-16。上のcommit `346d812`の後）:

- 利用者へ、配信の方法の4つの案（運用計画13.5の(ア)〜(エ)）と、それぞれの注意を示した。
- 決定（利用者）: 「Vercelで手動配信」（(イ)）。決まったのは、方法である。配信、push、PR、mergeは、
  まだ承認されていない。
- 承知のうえで残ること（利用者へ伝えた。運用計画13.5）: 正式なworkflowと、その段階ごとの確認を通ら
  ない。前に配信したbuildが2026-08-04のものであれば、その後の基盤の変更（Service Workerの更新の方式、
  CSP、保存の処理の分割など）が、共有と一緒に、1回で、今の利用者へ届く。mainのbuildが、Vercelのbuildの
  環境で通るかは、確かめられていない。
- この決定で行ったこと: 運用計画13.5へ、決定と、手動の配信で進める順（案）を書き、13.8の11へ決定を、
  12へ新しい判断の点を足した。buildの検証が、providerがbuildする場合の状態を受け付けることを、codeで
  読んだ（`scripts/verify-release-a-build.mjs`、`scripts/lib/release-build-input.mjs`）。製品のcode、
  rules、index、試験、設定は、変えていない。productionとVercelには、触れていない。

利用者がVercelの画面で見た結果（2026-12-16。上のcommit `490d3b9`の後）:

- 利用者の回答: Vercelでは、手動の配信で、2026-12-09が最新になっている（commit `5f6cb9a`。GitHubの記録は
  2026-08-04のままである）。画面から、commitを選んで配信できる。buildのcommandとNodeの版、Productionの
  環境変数は、確認の方法を尋ねられたので、伝えた（まだ、結果は聞いていない）。
- この回答で改めた、こちらの推定（運用計画13.1の末尾）:
  - 「mainのbuildをproductionへ届ける、動いている経路が無い」は、違っていた。Vercelからの手動の配信が、
    今の経路である。GitHubの記録だけから推定したのが、誤りのもとである（手動の配信が記録に残らない
    ことは、そのときに書いていた）。
  - 「最初の配信は、8月からのmainのすべての変更を運ぶ」も、当てはまらない。`5f6cb9a`とmainの先頭の
    差は、`README.md`だけである（`git diff 5f6cb9a main`で見た）。次の配信が運ぶのは、共有のbranchの
    変更である。
- 手元で見たこと: `5f6cb9a`と共有のbranchは、Nodeの版とbuildのcommandが、同じである（`package.json`）。
- 行ったこと: 運用計画13.1、13.5、13.8へ、上を書き足した。製品のcode、rules、index、試験、設定は、
  変えていない。productionとVercelには、触れていない。

Vercelの設定の回答（2026-12-16。上のcommit `35e1c74`の後）:

- 利用者の回答: Nodeの版の設定は、`24.x`。環境変数に、`VITE_`で始まる名前が「ある」（画面の写しで
  示された。値は、伏せられていた）。
- 写しにあったのは、古い共有の試作のものとみられる8つの名前（`VITE_SUPABASE_`で始まる3つ、
  `VITE_SHARING_EDGE_GUARD_URL`、`VITE_SHARING_PUBLIC_GATE_ENABLED`、`VITE_SHARING_CONTRACT_VERSION`、
  `SHARING_PUBLIC_GUARD_`で始まる2つ）である。今の6つの名前（運用計画2.1）は、写しの範囲には、無かった。
- 手元で確かめたこと: この8つは、今のproductionのcommitでも、共有のbranchでも、どこからも読まれて
  いない。通常のbuildは、知らない`VITE_`の名前で止まらない（運用計画13.1の末尾）。
- 残っていること: 一覧の全体に、今の6つの名前が無いことの確認（利用者）。古い8つを消すかどうか
  （決めていない。消さなくても、影響しない）。
- 行ったこと: 運用計画13.1へ、上を書き足した。製品のcode、rules、index、試験、設定は、変えていない。
  productionとVercelには、触れていない。

pushとPRの順についての方針（2026-12-16。上のcommit `e26fdd9`の後）:

- こちらは、pushとPRを先に進め、CIを待つ間にほかの準備を並べる順を勧めて、承認を伺った。
- 利用者の方針: pushとPRは、最後に、製品版として行う。
- 帰結（運用計画13.5）: production用projectの準備、rulesとindexのdeploy、受付設定の文書、手元の確認は、
  pushの前にできる。Vercelからの配信と、productionでの確認は、pushの後にしかできない（Vercelの画面は、
  GitHubにあるcommitを選ぶ）。
- 承知のうえで残ること（利用者へ伝えた）: GitHubのCIが動くのは、最後になる（共有のcodeで、GitHubのCIが
  動いたことは、無い）。GitHubにある共有の作業は、M4bまで（`c4bea7e`）で、その後の74 commitは、開発機に
  だけある（`git ls-remote`と`gh`で見た）。
- 行ったこと: 運用計画13.5へ、方針と、新しい順（案）を書き、13.8へ13を足した。push、PRの作成は、
  行っていない。製品のcode、rules、index、試験、設定は、変えていない。productionとVercelには、触れて
  いない。

今のproductionのbuildからの更新の、手元の確認（2026-12-16。上のcommit `9b99f26`の後）:

- 利用者の承認: 「手元で確かめる」。
- 行ったこと: `D:\`の直下の一時作業ツリー2つで、`5f6cb9a`（今のproduction）と、`9b99f26`（作業branchの
  先頭。共有は無効）を、`npm ci`と`npm run build:release-a`でbuildした（どちらも、buildの検証を通った）。
  開発機の同じaddressで、前者へ、完全版のExcelからeventを1つ復元し、配信を後者へ差し替えた。browserは、
  Playwrightのchromiumで、profileを残したまま、開く、閉じる、を繰り返した。
- 結果: 2回行い（案内を使わずに閉じる場合と、案内の「保存して更新準備」を押してから閉じる場合）、
  2回とも、閉じて開き直すと、新しいbuildが動いた。IndexedDBの12個の保存先は、記録の数も、中身の
  SHA-256も、差し替えの前と同じだった。databaseの版は、11のままだった。復旧の画面、consoleのerror、
  CSPの違反は、無かった。更新の後に、品目の購入の状態を1回変え、開き直しても、変えた後のままだった。
- 行っていないこと: installしたPWAと実機での確認。Vercelでのbuildと配信。共有が有効なbuildへの更新。
  2回目以降の繰り返し。性能の測定（性能未確認）。push、PRの作成。
- 片付け: 一時作業ツリー、browserのprofile、画面の写しは、消した。
- 記録: `artifacts/sharing-production-prep-20261216/update-check/`（script、結果、README）。製品のcode、
  rules、index、試験、設定は、変えていない。production、Vercel、Firebaseには、触れていない。
- 気づいたこと（直していない）: 更新の案内は、飾りの無い文字で、画面の上の端に出る。今のproductionの
  buildでの表示で、共有の変更によるものではない。

production用projectの準備（2026-12-16。上のcommit `54f9101`の後）:

- 利用者の承認: 「projectの準備へ進む」。操作は、利用者が、Firebaseの画面で行う。開発機のClaudeは、
  画面を操作せず、production用projectを見ていない。
- 利用者の報告: projectの作成、Firestoreの作成、Googleのloginの有効化の3つが、終わった（運用計画13.2の
  3-1〜3-3）。案内した設定は、運用計画13.3に書いた。
- 残り: web appの登録と、接続設定のfile（3-4）、Google側のclientへの戻り先の登録（3-5）。案内した
  ところである。rulesとindexのdeploy（4-1〜4-3）は、まだ承認されていない。
- 同じ日の、利用者の報告: 3-4と3-5が、終わった。これで、運用計画13.2の3-1〜3-5は、利用者の報告の
  うえでは、すべて終わった。
- 開発機で確かめたこと: production用の接続設定のfileの形（5つの項目、値の形、test用の値と違うこと、
  app IDとclient IDのprojectの番号が同じで、test用とは違うこと）。値は、表示していない（運用計画13.3）。
- 確かめていないこと: Firebaseの画面の設定そのものと、登録された戻り先。
- deployの実行の方法の決定（同じ日、利用者）: 「専用scriptで進める」。production専用のscript
  （`artifacts/sharing-production-prep-20261216/production-cli.mjs`）を書いた。production用の設定fileから
  だけproject IDを読み、test用と同じなら止まり、削除のcommandを持たず、deployには`--confirm production`が
  要る（運用計画13.4）。手元の検査（`check`）と、確認の無いdeployが止まることだけを、試した。
  productionへは、まだ、1回もつないでいない。4-1（accountの確認）と4-2（deploy）は、それぞれ、承認を
  得てから行う。
- 4-1の実施（同じ日。利用者の承認「読むだけで確かめる」の後）: scriptの`whoami`と`access`を実行した。
  CLIにloginしているaccountで、production用projectを読めた。databaseは、既定の1つで、`STANDARD`、
  `asia-northeast1`、この日の作成だった（運用計画13.4）。productionへつないだのは、この読み取りが
  初めてである。何も変えていない。4-2（deploy）は、まだ行っていない。
- 4-2の実施（同じ日。利用者の承認「deployする」の後）: scriptの`deploy-rules --confirm production`で、
  production用projectへ、`firebase/firestore.rules`と`firebase/firestore.indexes.json`をdeployした
  （commit `8d21016`、12.0秒、成功）。productionを変えたのは、これが初めてである。index定義は、読み戻して、
  repositoryの定義と同じだった。rulesの中身の読み戻しは、していない（利用者に、画面で見てもらう）。
  受付設定の文書（4-3）は、まだ無いので、作成、参加、業務writeは、どれも通らない。記録は、運用計画13.4。
- scriptの直し: index定義の比較が、projectの返す既定の値（`ttl: false`）で「違う」と出たので、比較を
  直した。deployのcommandは、変えていない。
- 4-3と、rulesの見比べ（同じ日。利用者の報告）: 利用者が、Firebaseの画面で、置かれたrulesを見て、
  受付設定の文書（`sharingConfig/runtime`）を、3つのgateを`false`にして作った、と報告した。開発機からは、
  どちらも読んでいない。これで、運用計画13.2の3-1〜4-3（production用projectの準備と、rules、index、
  受付設定）は、終わった。pushの前に残るのは、Vercelの環境変数の一覧の確認（利用者）と、pushの前に
  clientをつないで確かめるかどうかの判断（運用計画13.8の13）である。
- pushの前のloginの確認（同じ日。利用者の決定「開発機で確かめる」）: commit `9e58307`を、production用の
  設定で、共有を有効にしてbuildし、開発機の`http://localhost:4195`で配信した。共有の画面が、loginの前の
  表示まで出ることを見た。loginは、まだ試していない（Google側への、開発用の戻り先の一時的な登録と、
  loginの操作は、利用者が行う）。productionのappと、Vercelは、変えていない。記録は、運用計画13.8の13。
- loginの結果（同じ日。利用者の報告）: 開発機の配信から、production用projectへ、loginできた。Vercelの
  配信先からのlogin、Android、installしたPWAは、まだ確かめていない。一時的に足した戻り先と、開発機の
  配信は、この時点では、まだ残っている。
- 受付を止めている表示（同じ日。利用者の報告）: loginした状態で、仮のeventの「共有を始める」を押すと、
  「共有の受付を、運用側で止めています」と出た。roomは、作られていない。その後、開発機の配信を止め、
  一時作業ツリーを消した。足した戻り先を消すことと、確認に使ったbrowserのdataを消すことは、利用者へ
  頼んだ。これで、pushの前の確認（運用計画13.8の13の(a)）は、終わった。pushの前に残るのは、Vercelの
  環境変数の一覧の確認（利用者）と、最後の段の前に決める点である。
- push（同じ日。利用者の承認「pushする」の後）: branch `claude/vigilant-nobel-fa9d56`を、GitHubへpushした
  （先頭は`e2b6af2`。GitHubの側の先頭が同じであることを、読み戻して確かめた）。それまでGitHubに無かった
  commitは、85個である。mainとの差は、140 commit、329 fileである。pushの前に、production用とtest用の
  接続設定の値（5項目ずつ）、projectの番号、gitのmail addressが、先頭のfileにも、GitHubに無かった
  85個のcommitの変更にも、無いことを確かめた（どれも0件。値は、表示していない）。mainは、変わって
  いない（`d239eb5`）。Vercelの自動deployは無効なので、productionのappは、変わっていない。pushだけでは、
  CIは動かない（`quality.yml`は、PRと、mainへのpushで動く）。PRは、まだ作っていない。
- 気づいたこと（同じ日）: GitHubに、tag `1.9.9.2`があった（mainの先頭`d239eb5`を指す。この作業で
  作ったものではない）。
- 行ったこと: 運用計画13.3へ、進み具合を書いた。test用の接続設定のfileは、項目の名前と形だけを読んだ
  （値は、表示していない）。製品のcode、rules、index、試験、設定は、変えていない。

gateの状態（検証計画4章）: 変わらない。G0、G1、G2、G4が`PASS`、G3、G5、G6が`NOT RUN`である。対象は、
commit `19abf29`である。mainのcommitでは、検査も、性能の測定も、行っていない（性能未確認）。

利用者の判断を求める点（1の方法のほかは、どれも、決まっていない。案は、運用計画13.8）:

1. productionへ配信する方法は、Vercelからの手動の配信に決まった（上）。今のproductionのbuildは、
   `5f6cb9a`である（上）。そのbuildからの更新は、手元で確かめた（上）。残るのは、利用者がVercelの
   環境変数の一覧の全体に、運用計画2.1の6つの名前が無いことを見ることである。
2. `NOT RUN`のgateが3つ残る状態で、productionを有効にするかどうか。「行っていないものとして明記した
   まま受け入れる」という決定（5.7）はあるが、有効にするという決定は、記録に無い。検証計画17章の
   「releaseしない条件」のうち、「仮上限と無料枠の実測」は短い利用の分だけ、「rollbackまたは停止手順の
   検証」はtest用projectとFirebase Hostingでの分だけである。
3. mainのcommitへ、gateの判定をどう引き継ぐか（運用計画13.8の1）。
4. productionへのdeployの実行の方法（運用計画13.8の2）と、置いたrulesの確かめ方（同3）。
5. API keyの制限、server gateをふだん開けておくか、監視の頻度と目安、accountの削除の手順、緊急停止の
   所要時間（運用計画13.8の4〜8）。
6. どの手順まで進めるか（運用計画13.2の2-1以降は、どれも、まだ承認されていない）。

## 6. 主な変更予定箇所

| 現行path                                                                                   | 予定する変更                                                                  |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `src/features/sharing/`                                                                    | domain、Firebase adapter、bridge、sync、hooks、UI（新規）                     |
| `firebase/`                                                                                | Firestore rules、index、emulatorの設定（新規）                                |
| `src/app/commands/applicationMutationCoordinator.ts`                                       | 受信した変更を反映する専用の依頼。確定した変更の通知                          |
| `src/app/ports/ItemEntryRulesPort.ts`、`src/app/state/itemEntryRules.ts`                   | 入力の規則を画面へ渡す境界（M4で新規）                                        |
| `src/app/state/useApplicationSnapshot.ts`                                                  | sharing bridgeとの接続                                                        |
| `src/App.tsx`                                                                              | 共有sessionの最小の接続。品目編集dialogの経路の扱い                           |
| `src/components/EventListScreen.tsx`                                                       | login状態の1行、eventごとの「共有」、参加中のroom                             |
| `src/features/app-shell/components/AppSideMenu.tsx`                                        | 開いているeventの「共有」                                                     |
| `src/features/app-shell/components/AppHeaderShell.tsx`                                     | 共有中・offline・未送信状態                                                   |
| `src/app/ports/ExternalItemChangePort.ts`、`src/app/state/externalItemChangeAdapter.ts`    | 受信した変更を反映する境界（M4で新規）                                        |
| `src/features/consistency/domain/eventMutations.ts`                                        | renameとdeleteの確定をsharing bridgeへ知らせる接続                            |
| `src/features/events/itemOps/crud.ts`                                                      | 手動の1件追加の発番を`crypto.randomUUID()`へ                                  |
| `src/app/commands/useMapEditorCommands.ts`、`src/app/commands/useMapRouteCommands.ts`      | 共有中のmemberの入口の制御、hostの変更をsharing bridgeへ知らせる接続          |
| `src/features/consistency/domain/`                                                         | 受け取った地図、hall、日ごとの設定を反映する専用の計画（再取り込みとは別）    |
| `src/utils/mapDataPersistence.ts`                                                          | 地図の詰めた形を、送信用にも使う（形を変えない）                              |
| `src/components/map/MapView.tsx`、`src/features/map/routing/`                              | 他のmemberのrouteの表示（回る順番を外から渡す入口）                           |
| `vite.config.ts`                                                                           | feature flagとFirebase接続設定の注入（`define`）、SDKの分割                   |
| `scripts/lib/artifact-builder-core.mjs`、`scripts/provider/vercel-command-environment.mjs` | buildへ渡せる環境変数の名前の一覧へ追加                                       |
| `config/csp-policy.json`、`vercel.json`、`src/pwa/cspPolicy.test.ts`                       | `connect-src`へFirebaseの通信先を追加（3つを同じ変更で）                      |
| `config/direct-dependency-usage.json`                                                      | 追加する依存の登録                                                            |
| `config/architecture-policy.json`                                                          | 起動経路からFirebase SDKへ到達しない規則                                      |
| `scripts/verify-architecture.mjs`                                                          | 起動経路の検査で、静的importだけを辿る指定（M1で追加）                        |
| `config/toolchain-versions.json`                                                           | 追加する依存の版の固定と、重複packageの基準値（M1で`firebase`を追加）         |
| `src/app/ports/EventEditGuardPort.ts`、`src/app/state/eventEditGuard.ts`                   | このtabで編集してはいけないeventを、application stateへ伝える境界（M1で新規） |
| `src/vite-env.d.ts`                                                                        | 注入する定数の型（M1で追加）                                                  |
| `package.json`                                                                             | emulatorとrules試験のcommand                                                  |
| `README.md`                                                                                | 共有機能の説明と、cloud同期がない前提の記述の修正（公開時）                   |

2026-12-14に、M4までの実装と照合して、上の表を直した。

- 当初の表にあった`src/app/commands/useShoppingItemMutationCommands.ts`（入口の制御）と
  `src/features/app-shell/components/AppOverlayLayer.tsx`（作成、参加、競合、終了のdialog）は、
  変更していない。入口の制御は、入力の規則（上の表）を読む各画面と、`src/App.tsx`にある。共有の
  dialogは、`src/App.tsx`が置く共有の画面（`SharingPanel`）と、同期の帯にある。
- 表に無かった変更: 品目を入力する画面（`src/components/`の`ShoppingItemCard.tsx`、
  `ShoppingList.tsx`、`ItemEditDialog.tsx`、`LimitedPurchaseDialog.tsx`、`ImportScreen.tsx`、
  `FocusMode.tsx`、`focus/FocusModeDialogs.tsx`、`focus/LimitedPurchaseMissingListView.tsx`、
  `map/CellItemsPopup.tsx`）、`src/components/ItemEntryNotice.tsx`（新規）、
  `src/hooks/usePostEventCheckStaleTargets.ts`、`src/features/app-shell/components/AppMainContent.tsx`、
  `src/index.tsx`（起動時のfragmentの読み取り）、`src/sw.ts`（precacheの入れ直し）。
- 地図とrouteの行（`useMapEditorCommands.ts`など）は、M4bの予定であり、まだ変更していない。

2026-12-14に、M4bの実装と照合して、次を足す。

- `src/app/commands/useMapEditorCommands.ts`、`src/app/commands/useMapRouteCommands.ts`、
  `src/utils/mapDataPersistence.ts`、`src/features/map/routing/`は、変更していない。memberの入口は
  `src/App.tsx`（地図の取り込み、編集の画面を開く入口、その日に使う地図の選択）と、入力の規則
  （`ItemEntryRulesPort`。品目の編集dialogのhallの選択）で止めた。hostの変更は、入口ごとに知らせる
  接続を作らず、保存が終わった後の通知（M4の`notifyCommitted`と同じ場所）で、保存内容が変わったか
  どうかを見て拾う。地図の詰めた形は、既存の保存の処理（`src/persistence/internal/persistenceCore`）の
  ものを使った。
- 新しい境界: `src/app/ports/ExternalMapLayoutPort.ts`と`src/app/state/externalMapLayoutAdapter.ts`
  （受け取った地図、hall、日ごとの設定の反映）、`src/app/ports/RouteViewPort.ts`（自分のものでない
  routeを地図の画面へ渡す）。反映の計画は`src/features/consistency/domain/externalMapLayout.ts`にある。
- 他のmemberのrouteの表示では、`src/components/map/MapView.tsx`の計算は変えず、
  `src/features/app-shell/components/AppMainContent.tsx`が、`MapView`へ渡す実行列、hallの順番、訪問順を
  差し替える。`MapView.tsx`と`src/components/map/MapVisitListPanel.tsx`へは、表示のみの一覧を外から
  開く入口を足した。
- 追加した依存はない。`firebase/`（rules、index）は変えていない。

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
- `npm run test:sharing-rules`（emulatorでのrules試験。rulesまたは`firebase/`を変えたとき）
- 複数client、offline、reload、PWA更新の統合試験
- keyboard、focus、色以外の状態表現の確認（live regionは自動検査まで。実際のscreen readerと200% zoomは、
  2026-12-13の決定で対象外）

操作の反応に関わる変更の後は、`AGENTS.md`の規則に従って性能を手動で測る。測定していない変更は
「性能未確認」と書く。

存在しないtest runnerやscriptを実行済みとして記載しない。導入したcommandは`package.json`と
[検証計画](./sharing-feature-verification.md)を同じ変更で更新する。

## 8. 決定済みの事項と、実装前に確定する事項

### 8.1 決定済み（2026-12-10）

| 項目                       | 決定                                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------- |
| 本人確認                   | 全員Google login必須                                                                               |
| 基盤                       | Firebase（test用とproduction用）、Firestore、無料plan、rulesだけ                                   |
| 入り口                     | 招待URLとQRを先に作る。手入力の合言葉は後の版                                                      |
| 人数と期限                 | hostを含め5人。既定72時間、最大7日                                                                 |
| 価格とremarks              | 全memberが更新できる                                                                               |
| 商品の追加・編集・削除     | hostだけ                                                                                           |
| 「向かっています」         | 後の版                                                                                             |
| 複数tab                    | 送受信は1 tab。他のtabは共有中のeventだけ編集不可                                                  |
| roomを作れる人             | loginした人なら誰でも。accountごとに同時room数を制限                                               |
| 実装順                     | 共通listの購入状態の共有を先に作る                                                                 |
| offline queue              | 購入の記録だけ                                                                                     |
| login方式                  | appが自分でGoogleのlogin画面へ移り、結果をFirebaseへ渡す。browserだけで受け取る方式を先に試す      |
| accountごとのroom数        | 作成2、参加を含めて5                                                                               |
| 最終確認時刻の間隔         | 画面を開いている間だけ2分ごと                                                                      |
| 後始末                     | host終了時に削除。残りは運用者が月1回、Firebase consoleから手で削除                                |
| logout時の扱い             | 未送信の変更とroom linkを端末に残す。同じaccountで再開                                             |
| room linkの持ち方          | 共有専用databaseで持つ。eventへ固定IDを追加しない                                                  |
| 地図とhall                 | 共有する。変更できるのはhostだけ                                                                   |
| route                      | memberごとに1本。変更できるのは本人だけ。他のmemberは見るだけ                                      |
| 地図とrouteを作る順番      | 購入状態の共有、地図の配布、routeの共有の順。最初の公開にすべて含める                              |
| memberによる商品の追加     | 後の版で追加する予定                                                                               |
| 実行列のitemの受け渡し     | 後の版で追加する予定。member同士（hostを含む）が、その場の判断で受け渡せるようにする               |
| 他のmemberの実行列の印     | 後の版で追加する予定。listの行と地図のcellの印、候補列のfilter。排他にはしない（別紙の設計案）     |
| 共有fieldの上限            | protocol 2章の値で確定（M1で実際のdataと照合した。件数と地図の上限は対象外）                       |
| QRの描画                   | 符号化は`uqr` 0.1.3（依存なし）で行い、描画は自前でSVGに描く（M3で版を固定した。設計7.2）          |
| rulesとindex定義の置き場所 | `firebase/`（`firestore.rules`、`firestore.indexes.json`、`firebase.json`、`tests/`。作るのはM2）  |
| login方式の実機確認        | browserだけで受け取る方式で確定。Googleへ求める情報は本人の識別だけ。HTTPSの配信先での確認は未実施 |
| CSPへ追加するorigin        | `connect-src`へ3つで確定（実際の通信で確かめた。listenerの通信もM4で確かめた）                     |
| loginの間の控えの置き場所  | 照合用の値は端末で共通の置き場へ短時間だけ。招待秘密はtabごとの置き場だけ（設計7.1、7.2）          |

2026-12-17の決定による注（上の表は、2026-12-10の決定の記録なので、書き換えない）:

- 「商品の追加・編集・削除」は、`sharing-fs-v3`で改める。active memberは、itemを1件ずつ追加でき、
  自分が追加したitemを編集・削除できる（要件4.14、`SHR-DEC-043`、`SHR-DEC-044`）。
- 「memberによる商品の追加」と「実行列のitemの受け渡し」は、`sharing-fs-v3`で作ると決めた（要件4.14、
  4.15、`SHR-DEC-042`〜`056`）。
- どれも未実装である。段取りは、11章にある。

### 8.2 実装前に確定する事項

設計を進めるための仮置きだった値である。2026-12-15に、どれも、仮置きの値のまま確定した（利用者の決定。
実測値と、確かめていないことは、5.7の「G0の未決事項の確定」）。

| 項目                 | 確定した値                                                      | 行った確認と、行っていない確認                                                                                 |
| -------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 商品上限             | 600件（2026-12-20に、300件から変えた。11.37）                   | 初期登録、取得、無料枠は、emulatorと、test用project（3人）で測った。低速回線と、5人・1日の利用は、測っていない |
| 1回の書込の件数      | 100件（M2で確定）                                               | 確認済み（rulesの上限ではない。emulatorでは500件、実際のFirestoreでは300件まで通った）                         |
| Firestoreのregion    | 東京                                                            | production用projectを作るときに決まる（変更できない。M6では作らない）                                          |
| 地図の上限           | 1 roomに6枚、1枚は圧縮後で3.6 MBまで                            | 実際の地図と、それを15万マスまで並べた地図で測った（どちらもpart 1つ）。端末での時間は、測っていない           |
| hallへの手動割り当て | hostが管理する共有data                                          | 実装とrulesが、このとおりであることを読んで確かめた                                                            |
| routeの送信の間隔    | 最後の変更から3秒                                               | 実装の値。無料枠は、emulatorの想定で見た。操作感は、測っていない                                               |
| 正式browser          | PCのChrome、PCのEdge、AndroidのChrome、Androidのinstallした画面 | 4つの対象で、検証計画12章の項目を見た（`2361f33`までのbuild）。desktopのbrowserの幅を狭めた表示は、見ていない  |
| iOS                  | MVP対象外                                                       | 保存、PWA、loginの実測は、行っていない                                                                         |

これらの変更がMVPのscope、data model、運用費用を大きく変える場合は、M1以降へ進む前に本書、
要件、protocol、検証計画を更新する。

## 9. M4までの実装と文書の照合（2026-12-14）

M4までに実装した内容が文書へ記録されているかを確かめた。対象は、`main`からM4の先頭（commit
`388b6ce`）までの差分である（`artifacts/`、`docs/`、`package-lock.json`を除いて171 file）。codeと文書を
読んで比べた結果であり、appを動かして確かめたものではない。

### 9.1 文書を直した点

- 6つの文書の冒頭の状態（「未着手」）を、M4までの実装の状態へ直した。
- 設計: fileの一覧に無かったfile、Firebase SDKをimportしてよいfileの数（4つ）、architectureの規則の
  一覧、共有databaseのreplicaの形、実装の状態の名前、同期の細部、画面の細部（2.4、4章、5章、7章、
  8章、10.3、11章、13章、14章）。
- protocol: room IDとoperation IDの作り方、rulesが検査していて書いていなかった条件、終了の順序、
  受信の方式の古い記述、errorの扱い（2章、3.2、3.5、3.6、3.7、5.4、5.7、6.1、6.3、8章）。
- 検証計画、運用計画、要件trace matrix、README: 実装済みの試験を「将来」としていた記述、測定の
  commandと出力先、共有のbrowser試験がService Workerを止めていること、測定が今の受信の方式を
  反映していないこと。
- 本書: 冒頭の状態、6章の表。

### 9.2 実装が文書と違う点

照合の時点の差である。「文書」の列は、照合の時点の文書の内容で、9.3の決定で直す前のものである。
項目ごとの扱いは、2026-12-14に決めた（9.3）。

| No. | 事項                                                  | 文書                                                                                  | M4までの実装                                                                                              |
| --- | ----------------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1   | 結び付け先のeventが、roomのitemを1件も含まない場合    | 設計5.1: 送受信を止める。置き換え（復元）の後は、item IDを確かめてから再開する        | 共有の画面は「止めています」と表示するが、同期のsessionは追い続ける。item IDの確認は無い                  |
| 2   | serverの受付設定（`sharingConfig/runtime`）を読む時点 | 設計2.4: 共有の入口を開いたとき                                                       | 作成、招待のpreviewと参加、書込が拒否された後だけ。参加済みのmemberの受信は、設定が閉じていても続く       |
| 3   | 無料枠の超過の後の待ち                                | 設計10.3: 10分。protocol 8章: 翌日まで                                                | 送信は10分。受信のつなぎ直しは、2秒から60秒の間隔                                                         |
| 4   | 再試行のjitter                                        | 設計11章: 使う                                                                        | 無い                                                                                                      |
| 5   | 文字列のUnicode正規化と制御文字の除去                 | protocol 2章: clientで行う                                                            | 行っていない                                                                                              |
| 6   | 期限の表示の、server時刻との差の補正                  | protocol 8章: 補正する                                                                | 端末の時計をそのまま使う                                                                                  |
| 7   | 招待の操作                                            | `SHR-JOIN-001`: 表示、copy、失効、再発行。設計7.4: 一覧、削除、結果が不明な場合の確認 | 「作る」と「作り直す」だけ。失効だけの操作、一覧、結果の確認は無い                                        |
| 8   | hostによるmemberのremove                              | protocol 4.2、5.7。設計8章                                                            | rulesだけにある。clientの操作と画面は無い。作るmilestoneも決めていない                                    |
| 9   | 担当でないtabの、roomの画面                           | 設計11章: 共有中のeventは、読み取りだけ                                               | roomの画面を開けて、結び付けを外せる。loginを求める文が出るが、loginの操作は無い                          |
| 10  | 「表からのeventの更新」を断った理由                   | 設計13章: 読み上げ用の領域へも入れる                                                  | アプリの通知だけに出る                                                                                    |
| 11  | 「誰が」の印                                          | `SHR-UX-007`: memberのnicknameを表示する                                              | 色と頭文字を表示する。買い物listの行だけに出る。そのmemberが退出すると消える                              |
| 12  | errorのcode                                           | protocol 8章の表                                                                      | room数の上限に`quota_exceeded`を使う。読めないroomは`member_inactive`。対応を決めていないerrorは`network` |
| 13  | 終了の順序                                            | protocol 5.7: `closed`にしてから、招待を削除する                                      | 招待を先に削除する                                                                                        |
| 14  | read／writeの測定                                     | 運用計画8.6の表                                                                       | 測定のscriptが、M4で変えた受信の方式を反映していない。M4までの実装の回数は、測っていない                  |
| 15  | 入口の一覧の「取り込みの画面からの編集」              | 本書5.5                                                                               | その画面を編集のために開く経路が、製品のcodeに無い                                                        |

### 9.3 決定（2026-12-14）

| No. | 決定                                                                                                                                                                                             | 時期       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| 1   | codeを直す。同期を始める前と、eventが置き換わったとき（復元）に、共有の画面と同じ判定（`domain/roomLink.ts`）を通す。itemが1件も一致しなければ、そのroomの送受信を止めて、理由を示す。試験を足す | 済         |
| 2   | 同期を始めるときに、server gateを1回読む。閉じていれば、受信も止めて、理由を示す。設計2.4の「入口を開いたとき」を直した                                                                          | 済（M5）   |
| 3   | 受信のつなぎ直しも10分待ちにそろえ、同期の帯に、上限へ達したことを示す。protocol 8章の「翌日まで待つ」を「10分ごとに試す」へ直した                                                               | 済（M5）   |
| 4   | jitterを足す（待ち時間の±20%）                                                                                                                                                                   | 済（M5）   |
| 5   | 文書を実装へ合わせた。Unicode正規化と制御文字の除去は、行わない（商品の文字列を変えると、端末の元の値と食い違うため）                                                                            | 済（文書） |
| 6   | 文書を実装へ合わせた。期限の表示は、端末の時計で計算する（期限の判定は、rulesがserver時刻で行う）                                                                                                | 済（文書） |
| 7   | 「招待を止める」（削除するだけの操作）を足す。招待はroomごとに同時に1つとし、一覧と、作成結果の確認は作らない。設計7.4を直した                                                                   | 済（M5）   |
| 8   | 作る（memberの一覧の「外す」と、確認）。招待の作り直しを案内する                                                                                                                                 | 済（M5）   |
| 9   | codeを直す。担当でないtabでは、「この端末の結び付けを外す」を押せなくし、「別のタブが共有を担当しています」と示す。loginを求める文も、この理由へ替える。roomの画面を見ることは許す               | 済         |
| 10  | codeを直す（ほかの入口と同じ関数を呼ぶ）。試験を1件足す                                                                                                                                          | 済         |
| 11  | 要件を実装へ合わせた（`SHR-UX-007`: 色と頭文字の印。nicknameは、印の補足と、読み上げ用の文）。退出したmemberの印は出さない                                                                       | 済（文書） |
| 12  | room数の上限に、専用のcode（`room_limit`）を足す。読めないroom（`member_inactive`）と、対応を決めていないerror（`network`）は、文書を実装へ合わせた                                              | 済         |
| 13  | 文書を実装へ合わせた（招待を先に削除してから、`closed`にする）                                                                                                                                   | 済（文書） |
| 14  | 測定のscriptを、M4の受信の方式へ直し、emulatorで測り直す。運用計画8.6の表を更新する                                                                                                              | 済         |
| 15  | 本書5.5の一覧から外した                                                                                                                                                                          | 済（文書） |

- 「済」の5件（1、9、10、12、14）は、M4bを始める前に行うと決めたもので、codeを直した（9.5）。
  1と9は、利用者のdataに関わる（結び付けを間違えたeventの変更が送られる、担当でないtabから
  結び付けを外せる）。
- 「済（M5）」の5件（2、3、4、7、8）は、5.6の実施項目へ加え、M5で作った（2026-12-14。5.6の
  実施記録）。該当する節の「M4までの実装」の注記は、「M5の実装」へ書き換えた（設計2.4、7.4、8章、
  10.3、11章。protocol 5.7、8章。運用計画2.2）。
- 「済（文書）」の5件は、規則の文を直した。codeは変えていない。
- どの決定も、codeを読んだ結果に基づく。動かして確かめるのは、修正のときである。

### 9.4 確かめていないこと、直していない文書

- 動作。試験、build、emulatorは、この照合では実行していない。上の「M4までの実装」は、codeを読んだ
  結果である。
- test用projectの設定、GitHubのworkflowの実行結果、production用のproject。
- 性能（性能未確認）。
- `AGENTS.md`の「開発コマンドと構成」は、共有の試験（`tests/sharing-browser/`と
  `playwright.sharing.config.ts`、`firebase/tests/`、emulatorを使う試験、4174番と8085番、JDK 21）に
  触れていない。`AGENTS.md`は、この照合では変えていない。
- `README.md`の利用者向けの説明は、共有が無い前提のままである（公開のときに直す。6章の表）。

### 9.5 codeを直した5件（No. 1、9、10、12、14）

No. 1は、直す前の動作を、作り物のserverと同期のsessionを動かして確かめた。9.2の記述（起動時の
差は「要確認」へ入り、その後の変更は送られる）のとおりだった。次も確かめた。hostが、roomのitemを
含まないeventへ品目を追加すると、その追加がroomへ送られる。hostがeventを別の内容へ置き換えると、
roomの全itemが削除され、置き換えた内容が登録される（memberの端末のeventも、その内容へ入れ替わる）。
memberの端末では、roomで追加されたitemが、roomのitemを含まないeventへ足される。No. 9、10、12の
直す前の動作は、動かしていない（codeを読んだ結果のままである）。直した後の動作は、5件とも試験で
確かめた。

直した後の動作は、次の節に書いた。

| No. | 直した後の動作を書いた節  | 試験                                                                                             |
| --- | ------------------------- | ------------------------------------------------------------------------------------------------ |
| 1   | 設計5.1                   | `sharingSync.test.ts`、`sharing-sync.spec.ts`                                                    |
| 9   | 設計13章                  | `SharingFlows.integration.test.tsx`                                                              |
| 10  | 設計13章                  | `sharing-sync.spec.ts`                                                                           |
| 12  | protocol 8章              | `roomService.test.ts`、`roomService.emulator.test.ts`、`sharingSync.test.ts`                     |
| 14  | 運用計画8.6、検証計画15章 | 測定の結果は`artifacts/sharing-pre-m4b-measurement-20261214/`（emulator。実際のprojectではない） |

試験の内容は、検証計画（「2026-12-14の決定による修正」の箇条）にある。`firebase/firestore.rules`は
変えていない。買い物操作の反応（性能4群）は測っていない（性能未確認）。No. 1の判定は、共有中の
eventの保存内容が変わるたびに、そのeventのitem IDをroomのitem IDと比べる。

決まったこと（2026-12-14決定）:

- No. 1: 規則（設計5.1）のとおりに作ったので、品目が1件も無くなったeventも止まる。hostが最後の
  1件を削除した場合と、全件をまとめて削除した場合である。その削除は送られず、roomのitemを含む
  内容へ戻す（backupの復元など）か、roomを終了するまで、再開しない。直す前は、この削除はroomへ
  送られていた。この動作のままにする。品目が無くなったeventを止める対象から外すと、空のbackupを
  復元した場合にも、roomの全itemの削除が送られるためである。

- No. 14の測定で分かった、readの多い2か所を直す（下の「読取を減らす変更」）。

#### 読取を減らす変更（2026-12-14決定）

No. 14で測り直した結果、readの合計は、M2の方式で測った値より多かった（9,056から9,810。rulesの
参照を足して11,792から12,574）。同じ規模のroomは、1日に4つで無料枠をわずかに超えた。増えた分は、
最初にappを開いたときに、listenerが全itemを受け取り直す分（5人で1,500）だった。作成と参加で保存する
replicaが、serverの時刻を持たなかったためである。このほかに、roomの画面が、開くたびに全itemを
読んでいた（測定には含めていなかった）。次の2点を直した。

- 参加で保存するreplicaへ、serverの時刻と、削除済みのitemを入れる。参加した端末と、別の端末で
  roomを取り直す端末は、取り込みで読んだ全件を、そのまま保存する。最初の同期は、その時刻より後の
  itemだけを受け取る。roomを作ったhostの端末は、そのままにする（最初の同期で、1回だけ全itemを
  受け取る。読まずにserverの時刻を得る方法が無く、起点の規則を変えないためである）。
- roomの画面は、itemを読まない（room文書とmemberの一覧だけを読む）。まだ結び付いていないroomの
  画面も同じで、itemは、取り込みの画面が1回読む（それまでは、roomの画面と取り込みの画面が、1回ずつ
  読んでいた）。画面の表示と操作は変わらない。

動作はprotocol 5.3と設計13章に、試験は検証計画（「読取を減らす変更」の箇条）に書いた。
`firebase/firestore.rules`は変えていない。買い物操作の反応（性能4群）は測っていない（性能未確認）。

測り直した結果（emulator。`artifacts/sharing-read-reduction-measurement-20261214/`。運用計画8.6）:
readの合計は8,700（無料枠の17.4%）、rulesの参照を足して11,479（23.0%）になった。「5人の最初の
取得」は、2,787から1,587へ減った。roomの画面を開く分（1人3回の想定で90）を、新しく数えている。
同じ規模のroomは、1日に4つまで無料枠に収まる（約45,900）。

## 10. 別の端末での復旧（`sharing-fs-v2`。2026-12-17）

端末を無くしたり壊したりした後、同じGoogle accountで別の端末からloginすれば、roomが続いている間は、
続きから使えるようにする変更である。利用者が示した修正プラン（「共有機能: 端末の事故からの復旧を
速くする修正プラン」。repositoryの外のfile）に沿って、2026-12-17に実装した。

- branch: `claude/sharing-multi-device-recovery`。`claude/sharing-member-marks-impl`の`58efd93`から
  作った。pushしていない。
- productionへの操作（rulesのdeploy、`sharingConfig/runtime`の書き換え、clientの配信）は、行って
  いない。切り替えの手順は、案として運用計画14章に書いた。
- 記録用のbranch（`claude/sharing-production-records`）には、触れていない。そのbranchは、運用計画
  13.9と、この文書の5.8へ記録を足しているので、mainへ入れるときに、運用計画とこの文書で、手で
  合わせる箇所が出る見込みである（この章を末尾に置いたのは、重なりを減らすためである）。

### 10.1 戻るもの

| 対象                                                   | 誰の端末へ | 置き場所                                               |
| ------------------------------------------------------ | ---------- | ------------------------------------------------------ |
| itemのURL、保護設定、取り込み元、表との照合用の値      | 全member   | itemの文書（protocol 3.5）                             |
| 自分の回る順番（実行列、hallの順番、hallごとの訪問順） | 本人       | 自分のrouteの文書（今までと同じ文書。protocol 5.9）    |
| 地図、hall定義、日ごとの設定                           | 全member   | 今までと同じ文書（hostの別の端末が消さないよう直した） |
| eventの表のURL、sheet名、最後に取り込んだ日時          | hostだけ   | `hostState/current`（protocol 3.12）                   |

戻らないもの: 端末だけの表示の設定、日ごとのmode（編集／実行）、未送信のまま無くした端末に残って
いた変更、roomが終わった後のdata。

### 10.2 実装の前に決めたこと

実装の前に、不明な点と、ぶつかりそうな点を11点挙げ、利用者が、推奨案で進めると決めた（2026-12-17）。

1. server契約を`sharing-fs-v2`へ上げる。v1のroomは、移行しない。productionの切り替えは、手順を
   書くだけにする（`SHR-DEC-037`）。
2. `claude/sharing-member-marks-impl`の先頭から、新しいbranchで作る。
3. 修正プランの最後の段（確認のやり直し）は、rulesの試験、emulatorの試験、共有のbrowser試験の
   やり直しとする。productionへのdeployは、含めない。
4. URLは、rulesでは文字列と長さ（2,000文字まで）だけを確かめる。linkにするかどうかは、表示の側で
   決める（`http`／`https`はそのまま。schemeの無いものは`https://`を補う。それ以外のschemeは、linkに
   しない）。linkを出す5か所は、1つの関数を使う。共有を使わない場合にも、当てはまる（`SHR-DEC-038`）。
5. memberが、既にあるeventをroomへ結び付けると、そのeventのURLと保護設定は、roomの値に置き換わる。
   取り込みの画面に、その文を足す。
6. 保護設定の引き上げは、端末の条件を変えない。rulesは、購入の記録の書込の中で、1段の引き上げだけを
   通す。手で変えられるのは、hostだけである。保護設定だけの違いは、要確認にしない（`SHR-DEC-039`）。
7. eventの表の場所は、hostだけが読み書きできる文書に置く。表から作っていないeventでは、作らない。
   終了で消す（`SHR-DEC-040`）。
8. 回る順番を戻すときに尋ねるのは、既にあるeventへ結び付けた直後と、buttonを押したときだけにする。
   起動のときは、その日の実行列が空で、一度も送っていない端末だけが、尋ねずに戻す。違う日が複数
   あっても、質問は1つで、選ぶのも1回である（`SHR-DEC-041`）。
9. roomを取り込んだhostの端末は、最初の受け取りが済むまで、地図と日ごとの設定を送らない。
10. 要件IDは`SHR-DEV-001`から、決定は`SHR-DEC-037`から振る。要件7章の「端末間で引き継ぐ機能」は、
    残りの範囲へ狭める。`AGENTS.md`は、変えない。
11. room作成前と参加前の文面（設計16.1）を、送るものが増えた分だけ直す。

### 10.3 段ごとのcommit

| 段  | commit         | 内容                                                                                   |
| --- | -------------- | -------------------------------------------------------------------------------------- |
| 1   | `2d41352`      | hostの別の端末が、roomの地図を消さないようにする（不具合の修正）                       |
| 2   | `f5227f3`      | rulesとprotocolを`sharing-fs-v2`にする（itemの4 field、保護設定の引き上げ）            |
| 3   | `ff2420e`      | itemのURL、保護設定、取り込み元、照合用の値を、clientで送受信する。URLのlinkの判定     |
| 3   | `68fd05c`      | hostだけの文書（eventの表の場所）                                                      |
| 4   | `8bea68e`      | 自分の回る順番を、別の端末へ戻す（判定、質問、button）                                 |
| 5   | `ff3e7b0`      | 2つのbrowserでの試験（`sharing-device-recovery.spec.ts`）                              |
| 5   | `7e6839c`      | 既にあるbrowser試験（`sharing-sync.spec.ts`）の期待値を、変えた動作に合わせる          |
| 6   | `3199033`      | 6つの文書（要件、protocol、設計、検証計画、trace matrix、運用計画）、README、この章    |
| 7   | その次のcommit | 10.5へ、release buildを使う検査（アクセシビリティ、一般機能のbrowser試験）の結果を足す |

`58efd93`からの差分は、文書を除いて93 file（6,646行の追加、288行の削除）である。
`firebase/firestore.rules`は49行を足した。`firebase/firestore.indexes.json`は、変えていない。

### 10.4 今までの動作から変わる点

意図して変えた動作は、次の6点である。

1. `sharing-fs-v1`のroomとclientは、`sharing-fs-v2`のrulesとclientでは、続けられない（切り替えの前に、
   roomを終了してもらう。運用計画14章）。
2. memberが、既にあるeventをroomへ結び付けると、そのeventのitemのURLと保護設定が、roomの値に置き
   換わる（今までは、端末の値が残った）。hostの端末では、今までの商品内容の違いと同じく、要確認として
   利用者に確かめる。
3. memberの端末では、itemのURLと保護設定を、手で変えられない（商品内容と同じ扱い）。購入の記録に
   伴う「保護なし」→「削除のみ許可」の引き上げは、今までどおり起き、roomの全員の端末へ届く。
4. URLのlinkの判定が変わる。共有を使わない場合も同じである。schemeの無いURL（`example.com/a`）は、
   `https://`を補ってlinkになる。`http`／`https`以外のscheme（`javascript:`など）は、linkにならず、
   文字として出る。
5. 同じaccountの2台目の端末は、空の実行列でserverの回る順番を上書きしない。違う並びを持つ端末は、
   結び付けた直後に、どちらにするかを尋ねられ、答えるまで、その日の回る順番を送らない。
6. roomを取り込んだhostの端末は、最初の受け取りが済むまで、地図と日ごとの設定を送らない。その間の
   編集は、未送信として残り、受け取りの後に送られる。

このほかの、共有を使わない場合の動作と、既にある共有の動作（同期、競合、offline、lifecycle、他の
memberの印）は、変えていない（下の検査で確かめた範囲で）。

### 10.5 検査の結果（2026-12-17。開発機）

対象は、commit `ff3e7b0`のcodeと、`7e6839c`の試験である（その後のcommitは、文書だけを変えた）。
Node.js 24.19.0、npm 11.19.0。

| 検査                                                                                                                              | 結果                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `npm run typecheck`                                                                                                               | 通過                                                                             |
| `npm run lint`（warningも0件）                                                                                                    | 通過                                                                             |
| `npm run format:check`                                                                                                            | 通過                                                                             |
| `npm run test:encoding`                                                                                                           | 通過（1,460 file。LFが1,456、CRLFが3、改行なしが1。BOMなし）                     |
| `verify:architecture`、`verify:test-project-membership`、`verify:dependency-usage`、`verify:csp-policy`、`verify:provider-policy` | 通過                                                                             |
| `npm run test:unit`                                                                                                               | 289 file、4,308件が通過（41件はskip。emulatorの試験は、ここでは動かない）        |
| `npm run test:integration`                                                                                                        | 98 file、1,702件が通過（88件はskip）                                             |
| `npm run test:worker`                                                                                                             | 11 file、309件が通過                                                             |
| `npm run test:sharing-rules`（emulator）                                                                                          | 231件が通過                                                                      |
| `npm run test:sharing-client`（emulator）                                                                                         | 4 file、41件が通過                                                               |
| `npm run test:sharing-browser`（emulator、Chromium）                                                                              | 25件が通過（下の注）                                                             |
| `npm run test:a11y`（release build、Chromium）                                                                                    | 2件が通過（commit `3199033`のbuild）                                             |
| `npm run test:browser:functional`（release build、Chromium、4並列）                                                               | 628件が通過、54件はskip（13.4分。commit `3199033`のbuild。失敗と、再試行は無い） |

- 共有のbrowser試験は、最初の全体の実行で、`sharing-sync.spec.ts`の3件が失敗した（22件は通過）。
  3件とも、意図して変えた動作を、前の期待値で確かめていた: memberへの断りの文に「URL、保護設定」が
  加わったこと（2件）と、memberの購入の記録で上がった保護設定が、hostの端末にも届くこと（1件。
  前は、受け取った端末では「保護なし」のままだった）。期待値だけを直し（`7e6839c`）、全体を
  流し直して、25件が通った。製品のcodeは、変えていない。
- 段3と段4のcommitの時点では、共有のbrowser試験の全体を流していなかった（新しいspecだけを
  流していた）。上の3件は、この最後の検査で見つかった。
- release buildを使う2つの検査は、この作業ツリー（pathが長い）では、そのままでは「source dirty」で
  止まった。gitが、long pathの設定なしでは、`artifacts/`の追跡fileを読めず、変更ありと返すためで
  ある（追跡fileに、未commitの変更は無かった）。検査のprocessだけに`core.longpaths`を渡して
  流した（設定fileと、検査の内容は、変えていない）。
- 性能4群は、測っていない（性能未確認）。`npm run test:coverage`、`npm run verify:audit`、
  `npm run quality:local`の残りの検査は、流していない。

### 10.6 確かめていないこと

2026-12-17のrehearsal（10.9）で、実際のGoogle account、test用projectのFirestore、Androidの実機での
動作の一部と、切り替えの手順を確かめた。下は、その後も残っているものである。

- 実際の別の端末（同じaccountで、保存内容の無いbrowser）での、loginからの復旧。rehearsalでは、同じ
  端末で、結び付けを外して取り込み直した。hostの2台目が地図を送らないこと（`SHR-DEV-001`）と、既に
  あるeventへ結び付けたときの、回る順番を尋ねる画面は、実物では見ていない（emulatorの試験だけで
  ある）。
- 実際の表（Googleのspreadsheet）での、別の端末からの「アイテム更新」。browser試験は、表の応答を
  差し替えている。rehearsalでは、表の場所が戻り、表のURLを尋ねずに取得を始めることまでを見た
  （test用の配信先に`/api`が無いので、取得は失敗する）。修正プランの目的のうち、この1点は、実物で
  確かめていない。
- `sharing-fs-v2`への切り替えのうち、v1のroomを残したまま進めた場合の見え方と、戻し方（運用計画
  14.3、14.4）。productionでの切り替え。
- 性能4群。測っていない（性能未確認）。共有を使わないときの経路では、itemのlinkの判定（文字列の
  検査）を足した。
- 読み書き回数（運用計画8.6）。測り直していない。増える読取: 自分のrouteを比べるための一覧の取得
  （端末とroomごとに、比べたことの無い日があるときに1回。buttonを押すたびに1回。質問に答えて
  いない間は、起動のたびに1回）。hostだけの文書の取得（hostの端末で、起動のたびに1回と、値が
  変わったとき）。
- screen readerと、browserの200% zoom（`AGENTS.md`により、確認の対象にしていない）。
- 狭い画面での、質問とbuttonの収まり方（browser試験は、desktopの幅で行った）。

### 10.7 知っている制約

- 同じaccountの2つの端末を同時に使うと、回る順番は、後から送った方が残る。別の端末が後から送った
  回る順番は、自動では取り込まない（roomの画面の「サーバーの回る順番を取り込む」で取り込む）。
- hostの2つの端末を同時に使うと、地図、日ごとの設定、表の場所は、後から送った方が残る。
- 回る順番を戻した後、端末は、整えた内容（端末に無いitemやhallを除いたもの）を、次の版として送る
  ことがある。
- 質問に答えていない間は、その日の回る順番を送らない。同期の表示は「回る順番を選択」になる。
  ただし、結び付けたeventの購入状態がroomと違うと、今までどおり「要確認」が出て、その表示が先に
  出る。
- buttonは、つながっていないときと、地図の取り込みが済んでいないときは、「いまはできない」と示す。
- hostだけの文書を送れなかった場合、画面には何も出ない（次の保存か、次の起動で、送り直す）。
- 日ごとのmode（編集／実行）は、戻さない。戻した実行列は、実行modeへ切り替えると使える（戻した
  ときに、その文を出す）。
- 運用者は、Firebase consoleで、itemのURLと、hostの表のURLを見ることができる（文面に書いた。
  設計16.1、運用計画4章）。

### 10.8 productionへ入れるまでに残る作業

1. 利用者による、差分と文面（設計16.1）の確認。
2. mainへ入れる（記録用のbranchとの、文書の合わせを含む）。pushとPRは、利用者の承認の後に行う。
3. test用projectでの確認と、切り替えのrehearsal。2026-12-17に、最小の範囲で1回行った（10.9）。
   残り: 実際の別の端末でのloginからの復旧、実際の表での「アイテム更新」。
4. 運用計画14章の手順での、productionの切り替え（利用者の承認の後）。2026-12-17に、14.2の3（gateを
   閉じる。利用者）と4（v2のrulesのdeploy）までを行った（運用計画14.6）。残り: 5（受け付ける版の
   書き換え）、6（clientの配信。mainへ入れた後）、7（gateを開く）、8、9。
5. release候補のcommitでの判定（trace matrix 16章の状態は、`NOT RUN`である）。

### 10.9 test用projectでの切り替えのrehearsal（2026-12-17）

利用者の指示（productionの前に、test用projectでrehearsalする）で行った。時刻ごとの記録は、
`artifacts/sharing-v2-switch-rehearsal-20261217/README.md`、手順の上の注意は、運用計画14.5にある。
production用projectには、触れていない。pushもしていない。

- 利用者の決定: 範囲は最小（v1のroomは切り替えの前に終了する。v1のroomを残す場合と、戻し方は
  行わない）。端末は、hostがPCのChrome、もう1台がUSBでつないだAndroid。test用projectへの操作
  （rulesのdeploy、配信先へのbuildの配置、最後の文書の削除）は、まとめて承認を得た。受付設定の文書の
  書き換え（4回）は、利用者がconsoleで行った。loginは、2台とも前回のものが残っていた。
- 使ったもの: v1のclientはmainの`65b49b3`、v2のclientは`5703232`（どちらも、`D:\`の一時作業ツリーで、
  test用projectの接続設定を使って`npm run build:release-a`で作った）。dataは、作り物のevent（60件）。
- 結果: 運用計画14.2の2から8が、書いてある順で通った。
  - v1: 作成、参加、取り込み、hostの購入の記録がAndroidへ届くこと、終了。
  - 切り替え: gateを閉じた後は、v1のclientでも、v2のrulesを置いた後のv1のclientでも、v2のclientでも、
    作成が「共有の受付を、運用側で止めています。…」で止まった。2台は、「保存して更新準備」の後に
    tabを閉じて開き直すと、v2のbuildになった。
  - v2: 作成、参加（v1のときのeventへ結び付けると、URLと保護設定がroomの内容になった）、memberの
    購入の記録でhostの保護設定が「削除のみ許可」になること。memberとhostのそれぞれで、結び付けを
    外して新しいeventとして取り込み直すと、URL、保護設定、地図、hall、自分の実行リストが戻った。
    hostでは、表のURL、シート名、最後に取り込んだ日時も戻った（端末の保存内容と、「アイテム更新」が
    表のURLを尋ねないことで確かめた）。
- 見つけた不具合: 無い。codeは、変えていない。
- 片付け: roomを終了し、rulesを全拒否へ戻し、`sharingRooms`、`sharingInvites`、`sharingUsers`を
  削除した。一時作業ツリーとbuildは、消した（空のfolder `D:\esp-v2-rehearsal-builds`だけ、道具の
  保護で消せずに残った）。受付設定の文書の`protocolVersions`は、`["sharing-fs-v2"]`のままである。
  2台の端末には、v2のbuildと、作り物のeventが残っている。
- 性能は、測っていない（性能未確認）。読取と書込の回数も、測っていない。

## 11. memberによるitemの追加と、実行列のitemの受け渡し（`sharing-fs-v3`。2026-12-17決定）

最初の版に含めなかった2つの機能（3.3）を作る。段10まで（rules、追加のclientの土台、追加の画面、
受け渡しの同期の土台、端末の実行列を変える口、受け渡しを申し出る・応じる画面、受託アイテムの表示と
位置を決める画面、限数の引継ぎの画面、「残り」の扱い、退出・remove・終了の後始末、診断、読み書き
回数の実測）を作った（11.3の表の
「状態」。段2の後に決まった点と、その実装は、11.9。段3は、11.10。段4は、11.11。段3の画面の文の
確定は、11.12。段4の判断が要る点への答えは、11.13。段5は、11.14。段5の判断が要る点への答えは、
11.15。段6は、11.16。段6の後の、スマートフォン表示での確認は、11.17。段7は、11.22と11.23。段8は、
11.25から11.28。段9は、11.29。段10は、11.30と11.31）。
test用projectでの確認と、productionの切り替え（段11）は、**行っていない**（別の承認が要る）。段11の
準備（mainの取り込み、`sharing-fs-v3`用の手順、rehearsalの計画と道具）は、2026-12-20に行った（11.32）。
段6の画面の文は、2026-12-18に、利用者が確かめて確定した（11.21、`SHR-DEC-100`）。
段7の画面の文は、2026-12-19に、利用者が確かめて確定した（`SHR-DEC-103`）。段7の、利用者の判断が
要る点も、同じ日に決まり、実装へ反映した（`SHR-DEC-104`〜`119`。11.23）。
この章は、段取りと、進み具合の記録を置く場所である。決定の経緯、
現状の調べ（fileの場所と行番号）、決定の一覧は、
[実装計画（2026-12-17）](./sharing-feature-member-add-and-handoff-plan-20261217.md)（以下「計画書」）に
ある。

- branch: `claude/sharing-member-add-handoff-6928b7`。`claude/sharing-multi-device-recovery`の先頭
  （`8ce3149`）から作った（`SHR-DEC-056`）。pushしていない。
- productionへの操作（rulesのdeploy、`sharingConfig/runtime`の書き換え、clientの配信）は、行って
  いない。push、PR、mergeも、利用者の承認の後に、別に行う。
- 記録用のbranch（`claude/sharing-production-records`）には、触れていない。mainへ入れるときに、
  6文書で、手で合わせる箇所が出る見込みである（10章の冒頭と同じ事情）。

### 11.1 作るもの

| 機能                   | 要件                          | 決定                                | protocol                  | 設計       |
| ---------------------- | ----------------------------- | ----------------------------------- | ------------------------- | ---------- |
| memberによるitemの追加 | 4.14（`SHR-ADD-001`〜`012`）  | `SHR-DEC-042`〜`048`、`SHR-DEC-056` | 3.3、3.5、5.5、5.7        | 19.2       |
| 実行列のitemの受け渡し | 4.15（`SHR-HAND-001`〜`018`） | `SHR-DEC-042`、`SHR-DEC-049`〜`056` | 3.13、4.5、5.7、5.9、5.11 | 19.3〜19.8 |

検証は、検証計画6.2eと6.2f、trace matrix 17章と18章にある。運用（切り替えの方針）は、運用計画
14.7にある。文書へ落とすときに残った10点の決定（`SHR-DEC-057`〜`064`）は、11.5にある。作る途中で
決まった点は、`SHR-DEC-065`（11.7）、`SHR-DEC-066`〜`070`（11.9）、`SHR-DEC-071`（11.12）、
`SHR-DEC-072`〜`078`（11.13）、`SHR-DEC-079`〜`086`（11.15）である。

### 11.2 実装の前に決めたこと

利用者が、2026-12-17に、24件（追加のA-1〜A-8、受け渡しのB-1〜B-11、進め方のC-1〜C-5）と、決定から
生じた9点（D-1〜D-9）を決めた（計画書12章）。要件8.1の`SHR-DEC-042`〜`056`に、対応を書いた。
段取りに関わるものは、次のとおりである。

1. 2つの機能のserver契約を、`sharing-fs-v3`の1つにまとめる。productionは、`sharing-fs-v1`から
   `sharing-fs-v3`へ、1回で切り替える。`sharing-fs-v2`だけの切り替えは、行わない（C-1。
   `SHR-DEC-042`）。
2. 前の版のroomは、移行しない。切り替えの前に、roomを終了してもらう（`SHR-DEC-037`と同じ考え方）。
3. productionの切り替えは、追加と受け渡しの両方のclientが、emulatorとtest用projectで通った後に
   する（受け渡しのclientを作る途中で、契約を直したくなった場合に備える）。
4. 基準は、`claude/sharing-multi-device-recovery`の先頭（`8ce3149`）とする。mainへは、未mergeの
   branchの鎖の順に入れる（C-2）。
5. 作る順は、追加（段1〜3）が先、受け渡し（段4〜9）が後である（C-4）。
6. 性能の手動測定は、行わない。実装の記録には「性能未確認」と書く。通常の検査の通過を、性能の
   合格に読み替えない（C-3）。
7. 要件IDは、追加が`SHR-ADD-001`から、受け渡しが`SHR-HAND-001`から、決定が`SHR-DEC-042`から
   である（C-5）。

### 11.3 段取り

段ごとにcommitする。fileの名前は、`src/features/sharing/`からの相対のもの（`domain/`、`data/`）と、
`src/`からの相対のものが混じる（計画書8章の表のまま）。新しいfileの名前は、案である。

| 段  | 内容                                                                                                                         | 主なfile                                                                                                                                                    | 段の検査                                               | 状態             |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------- |
| 0   | 決定を、要件（ID、決定）、protocol（文書、遷移、rulesの条文）、設計、検証計画、trace matrix、運用計画、この文書へ反映する    | `docs/sharing-feature-*.md`                                                                                                                                 | `test:encoding`、`prettier --check`                    | 済（11.6）       |
| 1   | rulesをv3にする（memberとitemのfield、memberの作成、作成者の更新、申し出の文書）。rulesの試験                                | `firebase/firestore.rules`、`firebase/tests/`（`rules-items`、`rules-members`、新規`rules-handoffs`）                                                       | `test:sharing-rules`                                   | 済（11.7）       |
| 2   | 追加: 作成者の値、保存の検査、入力の規則、同期の`generate`、作成の書込                                                       | `domain/sharedItem.ts`、`itemChangeGuard.ts`、`itemEntryRules.ts`、`data/sharingSync.ts`、`firebaseSharingApi.ts`、`src/test/sharingFakeServer.ts`          | unit、integration、`test:sharing-client`               | 済（11.8、11.9） |
| 3   | 追加: 画面（4つの入口、追加の画面のmember用の形、断る文、編集のdialogの「追加した人」、privacyの文面）。2つのbrowserでの試験 | `ShoppingList.tsx`、`FocusMode.tsx`、`CellItemsPopup.tsx`、`ImportScreen.tsx`                                                                               | integration、`test:sharing-browser`                    | 済（11.10）      |
| 4   | 受け渡し: 申し出の読み書き、状態の計算（純粋な関数）、監視、反映済みの記録                                                   | `domain/handoffs.ts`（新規）、`data/sharingSync.ts`、`sharingServerApi.ts`、`firebaseSharingApi.ts`、`sharingRepository.ts`                                 | unit、`test:sharing-client`                            | 済（11.11）      |
| 5   | 受け渡し: 実行列へIDを指定して足す／外す／入れ直す口と、その計算。操作中は待つ判定の共用                                     | `src/app/ports/ExternalRoutePort.ts`、`app/state/externalRouteAdapter.ts`、`features/consistency/domain/externalRoutes.ts`                                  | unit、integration                                      | 済（11.14）      |
| 6   | 受け渡し: 画面（渡す、引き受ける、panelの節、iconの印、行と地図の印、filterの例外）。2つのbrowserでの試験                    | `SharingPlacementMark.tsx`、`SharingSyncIndicator.tsx`、`ShoppingItemCard.tsx`、`MapCanvas.tsx`、`useCandidatePlacementFilter.ts`                           | integration、`test:sharing-browser`、`test:a11y`       | 済（11.16）      |
| 7   | 受け渡し: 受託アイテム（iconの数、panelの印、window）と、位置を決める画面（地図、スペース一覧を元にした2列）                 | `SharingSyncIndicator.tsx`、新しいcomponentとport、`components/map/MapView.tsx`、`utils/mapSmartInsert.ts`、`features/space-navigation/components/`         | unit、integration、`test:sharing-browser`、`test:a11y` | 済（11.22）      |
| 8   | 限数の引継ぎ（残りの印、今回の購入数の入力、`done`、「事後通販･頒布可否確認」の画面の「渡す」）                              | `LimitedPurchaseDialog.tsx`、`utils/purchaseQuantity.ts`、`PostEventDistributionCheckDialog.tsx`（開くのは`FocusMode.tsx`と`ShoppingList.tsx`）、新しいport | unit、integration                                      | 済（11.25）      |
| 9   | 引継ぎ中のitemを、受け取った側のfocus modeと実行列で「残り」にする                                                           | `utils/executionVisitIndex.ts`、`features/space-navigation/domain/statusSegments.ts`、`SummaryBar.tsx`                                                      | unit、integration、`test:browser:functional`           | 済（11.29）      |
| 10  | 退出・remove・終了の後始末、診断、読み書き回数の実測、6文書とこの章への実装の記録                                            | `data/sharingRoomActions.ts`、`roomService.ts`、`firebase/measure/`、`docs/`                                                                                | 検証計画6.2eと6.2fの全部                               | 済（11.30）      |
| 11  | test用projectでの確認と切り替えのrehearsal、productionの切り替え（v2からv3。別の承認）                                       | 運用計画14章と同じ形の手順を、v3用に書く（運用計画14.7）                                                                                                    | 運用計画の手順                                         | 未着手           |

- 段1から段3（追加）と、段4から段6（受け渡し）は、段1のrulesを除けば、互いに独立している。
- 段7から段9は、段6の後でないと作れない。段9は、買い物の操作の中心の計算（実行列の「残り」）に
  触れる。
- 段7の画面（地図のスマート挿入の流用と、スペース一覧を元にした2列の画面）は、共有していない
  利用者も使う画面に触れるので、共有していない場合の動きを変えないことを、段の検査で確かめる
  （段7では、表の「主に変えるfile」のうち、`MapView.tsx`、`utils/mapSmartInsert.ts`、
  `features/space-navigation/components/`は、変えずに済んだ。変えたのは、地図の部品
  `MapCanvas.tsx`への、任意の値1つである。11.22）。
- 購入状態か購入数を変えたときの自動の`done`は、表では段8に入っていたが、段7で作った
  （`SHR-DEC-102`。11.22）。段8に残るのは、限数の残りの印、今回の購入数の入力、合計が予定の数量に
  なったときの扱い、「事後通販･頒布可否確認」の画面の「渡す」である（2026-12-19に作った。11.25。
  表の「主に変えるfile」のうち、`utils/purchaseQuantity.ts`は、変えずに済んだ）。
- 段9（2026-12-19に作った。11.29）は、表の3つのfileのほかに、集合を渡すための新しいfile2つと、
  スペース一覧・focus modeの地図・focus modeの画面の、集合を受け取る所を変えた（一覧は、11.29）。
- 段ごとに、`npm run typecheck`、`npm run lint`、`npm run format:check`、`npm run test:encoding`、
  `verify:architecture`、`verify:test-project-membership`を流す。共有の3つの試験
  （`test:sharing-rules`、`test:sharing-client`、`test:sharing-browser`）は、`quality`に含まれない
  ので、別に流す。`firebase/tests/`と`*.emulator.test.ts`の新しいfileは、`package.json`の
  `test:sharing-rules`、`test:sharing-client`へpathを書き足さないと、実行されない。
- 性能4群は、測らない（上の6）。段10まで作っても、性能は未確認のままである。測らないことで残る
  riskは、段9と段10の記録に書く（11.29、11.30）。
- 段10（2026-12-19に作った。11.30）は、表のfileのうち、`data/sharingRoomActions.ts`を、変えずに済んだ
  （退出・remove・終了の本体は、`roomService.ts`にある）。ほかに、お知らせ（`sharingHandoffSync.ts`、
  `domain/handoffTexts.ts`）、退出の確認の文（`RoomDetail.tsx`、`sharingUi.tsx`）、診断情報
  （`domain/diagnostics.ts`）を変えた。

### 11.4 productionの切り替えの方針

- 2026-12-20の訂正: この節は、2026-12-17に書いたままである。その後、`sharing-fs-v2`は、mainへ入り
  （`f624662`）、利用者の報告（2026-12-20）では、productionも、`sharing-fs-v2`への切り替えを済ませて
  いる。切り替えは、`sharing-fs-v2`から`sharing-fs-v3`になる。手順は、運用計画15章に書いた（11.32）。
- productionは、`sharing-fs-v1`のままである（2026-12-16に公開した版）。`sharing-fs-v2`（10章）は、
  mainへ入れていない。
- productionの切り替えは、`sharing-fs-v1`から`sharing-fs-v3`への1回とする。運用計画14章の、
  `sharing-fs-v2`への切り替えの手順の案は、段11で、v3用に書き直す。test用projectでの
  `sharing-fs-v2`のrehearsalの記録（10.9、運用計画14.5）は、そのまま残す。
- 切り替えの前に、v3で、test用projectでのrehearsalを行う（段11）。10.8の3と4（v2の、残りの確認と、
  productionの切り替え）は、v3の切り替えの中で扱う。`sharing-fs-v2`で足した動作（別の端末での
  復旧）は、v3にも含まれるので、10.6の「確かめていないこと」は、そのまま残る。

### 11.5 未決だった10点と、決定（2026-12-17）

決定の一覧（計画書12章）から決められず、段0の文書に「未決」と書いた10点である。同じ日に、利用者が、
推奨案と別案から、1点ずつ選んで決めた。10点とも、推奨案になった。7は、利用者の求めで、技術の言葉を
使わない説明を足してから、選んでもらった。決定は、要件8.1の`SHR-DEC-057`〜`064`に記録した。
未決の点は、残っていない。

| No. | 点                                                                               | 決定                                                                                                                     | 選ばなかった案                                            | 決定のID      | 書いてある場所                          | 関わる段 |
| --- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- | ------------- | --------------------------------------- | -------- |
| 1   | 追加した人が、自分のitemのURLと保護設定を変えられるか                            | どちらも変えられる（自分のitemに限り、hostと同じ範囲）                                                                   | URLだけ変えられる。どちらもhostだけ                       | `SHR-DEC-057` | 要件4.14、protocol 3.5、設計19.2        | 1、2     |
| 2   | 退出して参加し直した人が、前に自分が追加したitemを、また変更・削除できるか       | できる（rulesは、追加した人の`uid`が本人であることだけを見る）                                                           | できない（参加した時刻と比べる）                          | `SHR-DEC-058` | 要件4.14、protocol 3.5                  | 1        |
| 3   | 受託アイテムを別のmemberへ渡して成立したときの、元の申し出                       | `done`にする。渡した人の端末が、自分の実行列から外すときに書く                                                           | 何もしない（本人が「受託を終える」を押す）                | `SHR-DEC-059` | 要件4.15、protocol 3.13、5.11、設計19.6 | 4、7     |
| 4   | 成立して用が済んでいない申し出がある間に、同じ持ち主・同じitemの申し出を出せるか | 出せない（理由を示して断る。受け取った人が用を済ませると、出せる）                                                       | 出せる（前に受け取った人の受託は、その時点で終わる）      | `SHR-DEC-060` | 要件4.15、protocol 3.13、4.5            | 1、4     |
| 5   | 申し出が、当事者でないmemberにも読めることを、privacyの文面へ書くか              | 書く（文の案は、画面を作る段で作り、利用者に確認を求める）                                                               | 書かない                                                  | `SHR-DEC-061` | 要件4.15、5章、設計16.1                 | 3、6     |
| 6   | 「誰でも」の申し出を受けた人の`uid`を、`takerUid`へ書くか                        | 書かない（`respondedByUid`で表す）                                                                                       | 書く                                                      | `SHR-DEC-062` | protocol 3.13                           | 1        |
| 7   | rulesで、申し出の`dayKey`が、日ごとの設定にあることを確かめるか                  | rulesでは確かめない（端末が、申し出るときと、受け取ったときに確かめる）                                                  | rulesでも確かめる（writeごとに、参照する文書が1つ増える） | `SHR-DEC-062` | protocol 3.13、5.11                     | 1、4     |
| 8   | 終わった申し出を開き直すときの、`createdAt`の扱い                                | 開き直した時刻に改める                                                                                                   | 変えない                                                  | `SHR-DEC-062` | protocol 3.13、4.5                      | 1        |
| 9   | 反映済みの記録の置き場所と、申し出の控えを端末に持つか                           | 控えを持つ。`sharingRoomState`に、roomごとに1件（key `handoffs/{roomId}`）。開き直した後、つながる前も、表示を出し続ける | 反映済みの記録だけを置き、つながるまで出さない            | `SHR-DEC-063` | 設計5.2、19.3、protocol 5.11            | 4        |
| 10  | 受け渡しの拒否の、error codeの割り当て                                           | codeを2つ足す（`handoff_already_settled`、`handoff_target_gone`）                                                        | 足さず、`invalid_request`にまとめる                       | `SHR-DEC-064` | protocol 5.11、8章                      | 4        |

- 1の帰結: 追加した人が保護設定を下げたitemは、hostの表からの「アイテム更新」で消えることがある。
  `SHR-DATA-008`と`SHR-DEV-003`（URLの編集と、保護設定を手で変える操作は、hostだけ）を、「host、
  または、そのitemを追加した人」に改めた。
- 4の帰結: 受け取った人が用を済ませないままにすると、渡した側は、そのitemの申し出を出し直せない。
  受け渡しは鍵ではないので、その間も、誰でも、自分の実行列へ直接入れることはできる。
- 7の帰結: 設定に無い日を指す申し出が、serverに残ることがある（端末は、使わない）。
- 9の帰結: 控えは、表示にだけ使う。控えを元にした書込と、実行列の出し入れは、行わない。
- 決定は、文書と、sourceを読んだ結果に基づく。appを動かして確かめたものではない。

### 11.6 段0の記録（2026-12-17）

- 行ったこと: 計画書を`docs/`へ置き、決定を、要件（4.14、4.15、`SHR-DEC-042`〜`056`、
  `SHR-DATA-002`、`SHR-DATA-008`、`SHR-DEC-010`、`SHR-DEC-028`、`SHR-DEC-032`、7章）、protocol
  （3.3、3.5、3.13、4.5、5.5、5.7、5.9、5.11、6.2、6.3）、設計（19章ほか）、検証計画（6.2e、6.2f）、
  trace matrix（17章、18章）、運用計画（14.7）、他のmemberの実行列の印の別紙（10章）、この文書へ
  反映した。
- 変えていないもの: `src/`、`firebase/`、`scripts/`、`tests/`。既にある記録（rehearsalの結果、
  公開の記録、過去の検査の結果）。
- 決定から直接は出てこないが、文書へ書いた帰結（実装の段で、違っていれば直す）:
  - 自分が追加したitemを削除しても、50件の枠は戻らない（`addedItemIds`は減らせないため）。
  - 2人が同時に追加すると、roomの合計が300件を超えることがある（合計は端末が確かめ、rulesでは
    守れないため）。
  - hostの`addedItemIds`は、空のままである（hostの作成は、今の経路のままで、枠を使わない）。
  - rulesの必須の拒否の一覧を、計画書9章より少し広げた（protocol 6.2）。
- 検査: `npm run test:encoding`と、変えたfileの`npx prettier --check`。codeを変えていないので、
  ほかの検査は流していない。性能は、測っていない（性能未確認）。
- 文書の内容は、sourceと文書を読んで書いたもので、appを動かして確かめたものは無い（設計19.10）。
- 段0のcommit（`244e267`）の後、同じ日に、未決だった10点が決まった（11.5）。その次のcommitで、
  要件（`SHR-DEC-057`〜`064`、`SHR-DATA-008`、`SHR-DEV-003`、`SHR-ADD-004`、`SHR-ADD-010`、
  `SHR-HAND-010`、`SHR-HAND-015`、4.14と4.15の末尾、5章、8.2）、protocol（3.5、3.13、4.5、5.11、6.2、
  8章、10章）、設計（5.2、16.1、19.2、19.3、19.6、19.8、19.10）、検証計画（6.2e、6.2f）、trace matrix
  （17章、18章）、この章の「未決」を、決定の内容へ直した。codeは、変えていない。検査は、上と同じ
  2つである。

### 11.7 段1の記録（2026-12-17）

- 行ったこと: `firebase/firestore.rules`を`sharing-fs-v3`にし、rulesの試験を足した。どのprojectへも
  deployしていない。`sharingConfig/runtime`も、書き換えていない。確認は、手元のemulatorだけで行った。
  - member文書: `addedItemIds`（文字列のlist、50件まで）を必須にした。参加のときは空。更新では、
    同じか、末尾へ1件足したものだけが通る。
  - itemの文書: `createdByUid`を必須にした（作成では本人、更新では変えられない）。memberによる
    作成（active member、roomが`open`で期限の前、`source`が`app`、`sheetIdentityFingerprint`がnull、
    同じ書込で、そのIDが本人の`addedItemIds`へ新しく入る）。作成者による内容の変更と削除（購入の
    記録、`source`、`sheetIdentityFingerprint`は変えられない）。
  - 申し出の文書（`sharingRooms/{roomId}/handoffs/{holderUid}_{itemId}`）: fieldの検査、作成、
    protocol 4.5の遷移（取り消す、受ける、断る、`done`、開き直し）、`rowVersion`が1ずつ進むこと、
    read、削除。
- 変えたfile:
  - `firebase/firestore.rules`
  - `firebase/tests/rules-items.test.mjs`、`rules-members.test.mjs`、`rules-handoffs.test.mjs`（新規）、
    `support/harness.mjs`（文書の形をv3にし、memberの追加と申し出のhelperを足した）
  - `firebase/tests/rules-host-state.test.mjs`、`rules-rooms.test.mjs`（版の文字列を、1つずつ進めた
    だけである。検査の内容は、変えていない）
  - `firebase/sharing-runtime.initial.json`（`protocolVersions`を`["sharing-fs-v3"]`にした。
    `config.test.mjs`が、rulesの試験の版と同じであることを検査するため）
  - `package.json`（`test:sharing-rules`へ、`rules-handoffs.test.mjs`を書き足した）
  - 文書: protocol（冒頭、2章の表、3.3、3.5、3.13、4.5、5.5、5.7、6.2、6.3、10章）、検証計画
    （冒頭、6.2e、6.2f、8章の表）、trace matrix（冒頭、17章、18章）、要件（冒頭）、運用計画
    （冒頭、2章のgateの初期値、14.7）、この文書。
- 変えていないもの: `src/`、`tests/`、`scripts/`、`firebase/firestore.indexes.json`、
  `firebase/measure/`。
- rulesを書いて確定した細部（protocol 3.3、3.5、3.13の「段1で確定した細部」に書いた）:
  - `addedItemIds`は、末尾への1件の追加だけが通る（並べ替えも通らない）。要素は、1〜1,500文字の
    文字列。itemを作らずにIDだけを足す更新は、通る（自分の枠を使うだけである）。hostの一覧を空に
    保つことは、rulesでは強制しない。
  - memberの作成で、`protectionLevel`の値は、rulesでは決めない（`full`にするのは、clientである）。
  - 「誰でも」の申し出を、渡す側は受けられない。受けた人（`respondedByUid`）も、`done`にでき、
    削除できる。渡す側と受け取る側による削除は、`memberUids`に含まれている間だけ通り、roomの
    状態は問わない（期限切れの後の退出で、自分の申し出を消せるようにするため）。
  - `handoffId`は、128文字のuidと、合わせて1,500 byteになるitem IDまで通る。
- 検査と結果:
  - `npm run test:sharing-rules`（emulator）: 353件が通過、失敗0件、skip 0件（段1の前は231件。
    122件を足した）。
  - `npm run typecheck`、`npm run lint`、`npm run test:encoding`、`npm run verify:architecture`、
    `npm run verify:test-project-membership`: 通過。
  - `npm run format:check`: 作業ツリーでは、未追跡の`.claude/launch.json`（appが置く設定。commitに
    含まれない）の1件だけで止まった。同じ指定から`.claude/`を除いた`prettier --check`は、通過した
    （追跡しているfileは、すべて通る）。`.claude/launch.json`は、変えていない。
  - `npm run measure:sharing-emulator`（測定用。合格の判定ではない）を、v3のrulesで1回流した。
    hostの500件までのbatchの作成、300件までの購入の記録のtransaction、退出が、今までどおり通った。
    結果のfile（`artifacts/`）は、commitしていない。運用計画8.6の数値は、書き換えていない。
  - `npm run test:sharing-client`（emulator）: 4 file、41件が、すべて失敗した。roomの作成が
    `permission-denied`で拒否されるためで、見込みどおりである（下の「段2へ送ったもの」）。
- 流していない検査: `test:unit`、`test:integration`、`test:worker`（`src/`を変えていないため）、
  `test:sharing-browser`（clientがroomを作れないので、通らない見込み）、`test:browser:functional`、
  `test:a11y`、`quality:local`。性能4群は、測っていない（性能未確認）。上の検査の通過を、性能の
  合格に読み替えない。
- 確かめていないこと:
  - 実際のFirestoreでの、v3のrulesの動作（deployしていない。段11）。式の数は、数える手段が無く、
    emulatorで上限のerrorが出ないことだけを見た。
  - clientからの読み書き（段2から後）。rulesの試験は、試験用のhelperが作った文書の形で行って
    いる。clientが実際に送る形と合うことは、段2と段4の`test:sharing-client`で確かめる。
  - 申し出の一覧の読み方（queryとindex）。rulesの試験は、roomの申し出を全部読む形と、1件ずつ読む
    形だけを確かめた。
- 段2へ送ったもの（このcommitだけでは、clientは、このrepositoryのrulesで動かない）:
  - clientの版の定数（`domain/roomDocuments.ts`の`SHARING_PROTOCOL_VERSION`）は、`sharing-fs-v2`の
    ままである。`sharing-fs-v2`のとき（`f5227f3`）は、rulesのcommitで定数も変えたが、今回は、
    定数だけを変えても、文書の形が合わず、試験は通らない。clientがv3の形で書く段2で、一緒に変える。
  - clientが書くmember文書（`data/firebaseSharingApi.ts`の、roomの作成と参加）に、`addedItemIds`が
    無い。itemの文書（`domain/sharedItem.ts`）に、`createdByUid`が無い。このため、roomの作成、参加、
    itemの書込が、v3のrulesで拒否される。
  - 作り物のserver（`src/test/sharingFakeServer.ts`、`sharingSyncHarness.ts`）と、browser試験の
    helper（`tests/sharing-browser/sharingDevices.ts`）は、v2のままである。unitとintegrationは、
    rulesを使わないので、このcommitでは影響を受けない。
  - `firebase/measure/measure-emulator.mjs`は、rulesの試験のhelperを使うので、変えずにv3の形で
    動く。memberの追加と申し出の読み書きを想定へ足すのは、段10である。
- 段4、段10へ送ったもの: 退出のとき、「誰でも」の申し出を受けた人は、`takerUid`に書かれないので、
  `holderUid`、`takerUid`のほかに、`respondedByUid`が自分の申し出も読んで削除するかどうか
  （protocol 5.7は、`holderUid`と`takerUid`だけを挙げている。rulesは、どちらの形も通す）。
- 段1のcommit（`ec6b658`）の時点で、利用者の判断が要る点として挙げたもの:
  - rulesは、申し出の当事者（`give`の`takerUid`、`take`の`holderUid`）がroomのmemberであることと、
    対象のitemの文書があることを、確かめていなかった（protocol 5.11は、端末が確かめる、として
    いる）。このため、手を加えたclientを使うmemberは、実在しない人やitemを指す申し出を、いくつでも
    作れた。→ 下の「段1の後の決定」で、相手がmemberであることだけを、rulesへ足した。itemの文書が
    あることは、確かめないままである（確かめると、writeごとに、参照する文書が1つ増える）。
  - uidが`_`を含むと、`{holderUid}_{itemId}`の文書IDから、2つを一意には分けられない（rulesは、
    分けずに比べるだけなので、困らない。Firebase Authenticationが発行するuidは、`_`を含まない）。
    決めることは、残っていない。
- 段1の後の決定（2026-12-17。`SHR-DEC-065`。段1のcommitの次のcommit）: 利用者が、申し出の相手が
  roomのmemberであることを、rulesでも確かめる、と決めた。
  - rules: 申し出を開く書込（作成と、開き直し）で、`give`で名指しした`takerUid`、または`take`の
    `holderUid`が、room文書の`memberUids`に含まれることを求める。参照する文書は、増えない。
    取り消す、受ける、断る、`done`では、確かめない（相手が退出した後も、残った人が取り消せる
    ようにするため）。
  - 変えたfile: `firebase/firestore.rules`、`firebase/tests/rules-handoffs.test.mjs`（5件を足した）、
    要件（8.1の`SHR-DEC-065`）、protocol（3.13、6.2）、検証計画（6.2f）、この文書。
  - 検査: `npm run test:sharing-rules`（emulator）は、358件が通過、失敗0件、skip 0件。
    `npm run typecheck`、`npm run lint`、`npm run test:encoding`、変えたfileの`npx prettier --check`は、
    通過。`test:sharing-client`は、流し直していない（段2までは、roomの作成で失敗する）。性能は、
    測っていない（性能未確認）。
  - 段4へ送ったもの: clientは、相手がmemberでない申し出を、書く前に断る（protocol 5.11の
    `handoff_target_gone`）。rulesが拒否した場合の扱いも、段4で決める。

### 11.8 段2の記録（2026-12-17）

- 行ったこと: clientを`sharing-fs-v3`に合わせ、memberによるitemの追加の、画面を除く土台を作った。
  画面は作っていない。memberの端末の入口は、今までどおり閉じている（`App.tsx`のscopeを変えて
  いないため）。rulesは、変えていない。どのprojectへもdeployしていない。`sharingConfig/runtime`も、
  書き換えていない。確認は、手元とemulatorだけで行った。作業は、段1の後の決定のcommit
  （`470de62`）から作ったbranch `claude/sharing-v3-add-client-306aef`で行った。pushしていない。
  - 版: `SHARING_PROTOCOL_VERSION`を`sharing-fs-v3`にした。member文書の作成と参加で`addedItemIds`
    （空）を書き、itemの作成で`createdByUid`を書く。
  - 追加の土台: 作成者の値、保存の時点の検査、入力の規則、同期、serverとの境界、作り物のserver。
    内容は、設計19.2の「段2で作ったもの」と、protocol 3.3、3.5、5.5の「段2で確定した細部」に書いた。
- 変えたfile（`src/features/sharing/`からの相対のものは、`domain/`、`data/`などで始まる）:
  - 版とfield: `domain/roomDocuments.ts`、`domain/sharedItem.ts`、`domain/shareability.ts`、
    `domain/syncState.ts`、`types.ts`、`data/sharingRoomActions.ts`
  - 保存の検査と入力の規則: `domain/itemChangeGuard.ts`、`domain/itemEntryRules.ts`、
    `bridge/sharingBridge.ts`、`hooks/useSharingBridgeState.ts`、`src/app/ports/EventEditGuardPort.ts`、
    `src/app/ports/ItemEntryRulesPort.ts`、`src/app/state/eventEditGuard.ts`、
    `src/app/state/itemEntryRules.ts`
  - 同期とserverとの境界: `data/sharingSync.ts`、`data/sharingServerApi.ts`、
    `data/firebaseSharingApi.ts`
  - 試験の土台: `src/test/sharingFakeServer.ts`、`src/test/sharingSyncHarness.ts`、
    `tests/sharing-browser/sharingDevices.ts`（版の文字列だけ）
  - 新しい試験: `data/sharingSync.memberAdd.test.ts`（29件）、
    `hooks/memberAddEntry.integration.test.tsx`（7件）、`data/sharingMemberAdd.emulator.test.ts`
    （18件。`package.json`の`test:sharing-client`へ足した）
  - 直した試験: `domain/itemChangeGuard.test.ts`、`domain/itemEntryRules.test.ts`、
    `domain/sharedItem.test.ts`、`domain/roomDocuments.test.ts`、`domain/diagnostics.test.ts`、
    `bridge/sharingBridge.test.ts`、`src/app/state/eventEditGuard.test.ts`、
    `data/sharingRoomActions.test.ts`、`data/roomService.test.ts`、`data/sharingSync.offline.test.ts`、
    emulatorの4 file（`roomService`、`sharingSync`、`sharingMapRouteSync`、`sharingRaces`）、
    `data/sharingSync.test.ts`（段2の後の修正で、3件を足した。下の「見つけた既存の問題」）、
    `components/`のintegrationの5 file（member文書の形と、版の文字列だけ）
  - 文書: 設計（19章の冒頭、19.2）、protocol（冒頭、2章、3.3、3.5、5.5、6章の末尾）、検証計画
    （冒頭、6.2e）、trace matrix（冒頭、17章）、この文書。
- 変えていないもの: `firebase/`（rules、rulesの試験、`firebase/measure/`。測定のscriptは、rulesの
  試験のhelperを使うので、変えずにv3の形で動く）、`scripts/`、`App.tsx`と画面のcomponent、共有専用の
  IndexedDBの版（上げていない。控えの`createdByUid`は、今あるrecordへ足した任意のfieldである）、
  outbox（購入の記録だけのまま）、`ShoppingItem`・XLSX・backupの形。`firebase/tests/`に残る
  `sharing-fs-v2`の文字列は、版の不一致の試験のもので、そのままでよい。
- 既存の試験で、期待を変えたもの（弱めてはいない）:
  - memberの追加を断る、としていた`itemChangeGuard.test.ts`の1件を、「`app`の追加は通り、`app`で
    ない追加は断る」に改めた（決定のとおり）。
  - 版を1つ進めた試験（`roomService.test.ts`、`diagnostics.test.ts`、`SharingPanel`のintegration、
    emulatorの4 file）。前の版のroomを追わない試験（`sharingSync.offline.test.ts`、
    `roomService.test.ts`）は、`sharing-fs-v1`と`sharing-fs-v2`の両方を確かめる形に広げた。
  - 控えとserverの文書の形の試験へ、`createdByUid`と`addedItemIds`を足した
    （`sharingRoomActions.test.ts`、`roomDocuments.test.ts`、`roomService.emulator.test.ts`）。
  - 作り物のserverは、hostでない人の、購入の記録以外の操作を、入口で一律に断るのをやめ、rulesと
    同じ判定（作成者かどうか）で答える。これに依存していた既存の試験は、無かった。
- 計画書13章の確認（memberの1件追加の保存に、追加と、ほかの変更が同時に入る経路があるか）:
  sourceを読んだ結果、通常の操作では、無い。
  - 1件追加の保存の経路は2つである。listの「＋」・focus mode・地図のpopupは
    `computeAddItemFromFocusMode`（`src/features/events/itemOps/crud.ts`）を、追加の画面の1件追加は
    `applyBulkAdd`（`source`は`app`）を通る。どちらも、新しいitemを1件足すだけで、ほかのitemを
    変えず、並べ替えや正規化もしない。新しいitemは、`source`が`app`、保護設定が「完全保護」、
    `sheetIdentityFingerprint`が無い。
  - 注意が要る点（今ある動きで、段2では変えていない）:
    - 1つ目の経路は、描画の時点のitemの一覧に1件を足した配列で、全体を置き換える。直前の保存が
      まだ描画に届いていないと、古い写しを書き戻すことがある（保存の検査は、それを、ほかのitemの
      変更や削除として断る）。
    - 保存の検査が追加を断ったとき、focus modeは、実行列への追加と「追加しました」の表示を、
      そのまま行う（itemは保存されない）。段3で入口を開くときに、扱いを決める必要がある。
    - 同じ名前のeventの確認のdialogからの追加と、表からの「アイテム更新」、fileからの復元は、
      1回の保存に複数のitemが入ることがある（memberの端末では、今までどおり断る）。
  - appを動かして確かめたものではない。
- 検査と結果（2026-12-17。開発機。Node 24.19.0、npm 11.19.0）:
  - `npm run test:sharing-client`（emulator）: 5 file、59件が通過、失敗0件（段1の後は、41件が
    すべて失敗していた）。
  - `npm run test:sharing-rules`（emulator）: 358件が通過、失敗0件、skip 0件（段1の後と同じ件数）。
  - `npm run test:unit`: 290 fileが通過、5 fileがskip。4,376件が通過、59件がskip（skipは、emulatorが
    要る5 fileの59件で、上の`test:sharing-client`で流した）。
  - `npm run test:integration`: 99 fileが通過、1 fileがskip。1,709件が通過、88件がskip（skipは、
    段2より前からあるもので、段2では足していない）。
  - `npm run test:worker`: 11 file、309件が通過。
  - `npm run typecheck`、`npm run lint`、`npm run test:encoding`、`npm run verify:architecture`、
    `npm run verify:test-project-membership`: 通過。
  - `npm run format:check`: 未追跡の`.claude/launch.json`（appが置く設定。commitに含まれない）の
    1件だけで止まった。同じ指定から`.claude/`を除いた`prettier --check`は、通過した。
  - `npm run test:sharing-browser`（共有を有効にしたbuild、emulator、4174番）: 7 spec、25件が通過、
    失敗0件。既にある試験だけである（memberの追加の画面の試験は、段3で足す）。hostの端末の追加・
    変更・削除と、購入の記録の同期、別の端末での復旧が、v3のclientとrulesで、今までどおり通る
    ことを見た。
- 流していない検査: `test:browser:functional`、`test:a11y`、`quality:local`、
  `measure:sharing-emulator`。性能4群は、測っていない（性能未確認）。上の検査の通過を、性能の合格に
  読み替えない。段2は、同期の、保存してあるitemを見る処理（`scan`、`generate`）と、保存の時点の
  検査に、memberの端末でだけ通る枝を足した。hostの端末と、共有していないeventでは、足した枝は
  通らないが、測ってはいない。
- 確かめていないこと:
  - 実際のFirestoreでの動作（deployしていない。段11）。
  - memberの端末の画面からの追加（入口は閉じている。段2の試験は、保存してあるitemを直接変える
    形と、serverとの境界を直接呼ぶ形で行った）。段3で入口を開いたときに、保存の検査と同期が、
    画面の保存の順序で、試験と同じに動くこと。
  - removeされた人のitemを、clientで扱う場合（退出だけを試した。rulesの試験には、removeがある）。
  - 2人が同時に追加して、roomの合計が300件を超える場合（rulesでは守れない）。
  - 読み書きの回数（memberの追加は、読取が1件、書込が1件、今のitemの書込より多い。段10で測る）。
- 見つけた既存の問題（段2の変更によるものではない。段2のcommit（`67ef2b2`）では直さず、利用者の
  指示（2026-12-17）で、次のcommitで直した）:
  - 問題: memberの端末で、他人のitemの内容の変更と、購入の記録の変更が、1つの保存に入り、内容を
    戻す書込が、購入の記録の送信が始まる前に終わると、そのitemは、tabを開き直すまで、serverの
    変更（ほかの人の内容の変更、削除）に従わなくなっていた（同期の、内容を戻す印が、立ったままに
    なり、その後は、serverではなく、端末が最後に確かめた内容へ合わせ続けた）。
  - 見つけた経緯: emulatorの試験を書いていて見つけた。作り物のserverでも、hostが登録したitemで、
    memberの端末がつながり直している間にこの保存を行うと、再現した。この枝のcodeは、段2で変えて
    いないが、段2より前のcommitでは、実行して確かめていない。
  - 通常の操作では、保存の時点の検査が、memberによる他人のitemの内容の変更を先に断るので、同期の
    この枝へは届かない見込みである（届く経路があるかは、確かめていない）。
  - 直した内容（`data/sharingSync.ts`の`generate`の1か所）: hostでない端末の、自分のものでない
    itemで、端末とserverの違いが購入の記録だけになったとき（戻す内容が、もう無いとき）、内容を
    戻す印を下ろす。送る操作、「要確認」、outbox、お知らせは、変えていない。hostの端末と、自分が
    追加したitemは、この枝を通らない。
  - 足した試験: `data/sharingSync.test.ts`の3件（その後の、hostによる内容の変更と削除に従うこと、
    同じ端末の次の購入の記録の変更が送られること。直す前は、前の2件が失敗した）。段2のemulatorの
    試験（3台の同期）は、この経路を避けて2つの保存に分けていたのを、1つの保存へ戻した（直す前は、
    この形で、2回とも失敗した）。
  - 検査と結果（直した後。開発機）: `npm run test:sharing-client`（emulator）は、5 file、59件が通過。
    `npm run test:unit`は、4,379件が通過、59件がskip（emulatorの5 file）。`npm run test:integration`
    は、1,709件が通過、88件がskip。`npm run test:sharing-browser`は、25件が通過。
    `npm run typecheck`、`npm run lint`、`npm run test:encoding`、`.claude/`を除いた
    `prettier --check`は、通過。`test:sharing-rules`と`test:worker`は、流し直していない（rulesと
    workerのcodeを変えていないため）。性能は、測っていない（性能未確認）。
  - 確かめていないこと: 実際のappの画面で、この順序（内容を戻す保存が、送信の開始より先に終わる）
    が起きるかどうか。
- 利用者の判断が要る点、仕様の文書と食い違った点:
  1. 購入状態を付けた追加の「誰が」の印: protocol 5.5は「今のhostの追加と同じ」で
     `purchaseUpdatedByUid`は本人、としていたが、今のhostの追加は、`purchaseUpdatedByUid`をnullで
     書く。段2は、memberの追加だけ、本人のuidと時刻を書き、hostの追加は変えなかった（protocol 5.5の
     「段2で確定した細部」）。hostの追加も揃えるかどうかは、決めていない。
  2. つながっていない間（または、serverの答えを失ったまま）にmemberが追加し、tabを開き直した
     場合、そのitemは、既にあるeventの余分なitem（`SHR-ADD-011`）と区別が付かず、送れなくなる
     （「要確認」の種類`held`。捨てて、追加し直すことになる）。区別するには、端末へ印を保存する
     必要がある。`SHR-ADD-007`の「つながった後に利用者が確かめて送る」は、tabを開いたままの場合に
     だけ満たす。
  3. 「2件以上の追加は送らない」の判定は、「保存してあるitemを1回見たときに、新しいitemが2件以上
     あった」である。1件ずつの追加が、続けて2回、同じ1回の中に入ると、2件とも戻る。保存の時点の
     検査の`memberAdd`も、保存の1回分だけ遅れるので、50件目の直後に、続けて51件目を追加すると、
     51件目が保存の検査を通り、同期が「要確認」（`unshareable`）へ入れる。
  4. 自分の50件、またはroomの300件に、端末が気付いて追加を始めなかった場合、itemは端末に残り、
     「要確認」（`unshareable`）になる（hostの300件のときと同じ）。端末のitemを消して`failed`として
     示すのは、serverが拒否した場合だけである。設計19.2の表の「追加が拒否された（50件の枠を
     超えた、など）」は、serverが拒否した場合を指す、と読んだ。段3で入口を開くと、通常は、入口と
     保存の検査が先に断るので、この状態には、ならない見込みである。
  5. 断る文と、お知らせの文は、案である: `MEMBER_BULK_ADD_REASON`、
     `MEMBER_ADD_OWN_LIMIT_REASON`、`MEMBER_ADD_ROOM_LIMIT_REASON`、`MEMBER_ADD_UNREADY_REASON`
     （`domain/itemChangeGuard.ts`）と、言い回しを改めた`MEMBER_CONTENT_NOTICE`
     （`data/sharingSync.ts`）。今ある`MEMBER_ADD_REASON`、`MEMBER_DELETE_REASON`、
     `MEMBER_CONTENT_REASON`の文は、変えていない（「共有を作成した人だけ」のままで、自分のitemに
     ついては、もう正しくない。入口を開く段3で直す）。
  6. rulesを直さないと実現できない点は、無かった。
- 段3へ送ったもの:
  - `App.tsx`のscopeへ、`sharedItemEntryRules(role, useMemberAddState(eventName))`と
    `ownItems: sharedOwnItems(eventName)`を渡す。行と編集の入口は、`useItemEntryOwned(itemId)`と
    `entryItemRefused(scope, "content" | "delete", own)`で判定する。
  - 4つの入口を開くこと、追加の画面のmember用の形（`bulkAddBlockedReason`で、まとめての追加を
    出さない）、参加日の選択肢、断る文の表示と文面の確定、編集dialogの「追加した人」、privacyの
    文面、画面のintegrationの試験、2つのbrowserの試験。
  - 上の「計画書13章の確認」の注意が要る点（追加を断ったときのfocus modeの表示）と、
    「利用者の判断が要る点」の2と3。

### 11.9 段2の続きの記録（2026-12-17）

11.8の「利用者の判断が要る点」と「見つけた既存の問題」について、利用者が、2026-12-17に決めた。
決定を要件8.1の`SHR-DEC-066`〜`070`へ書き、2と3を直し、6を調べた。画面は、作っていない（段3）。
rulesは、変えていない。どのprojectへもdeployしていない。`sharingConfig/runtime`も、書き換えて
いない。確認は、手元とemulatorだけで行った。pushしていない。

- 利用者の決定（11.8の番号のまま）:
  1. 購入済で追加したときの「誰が」の印は、今のままとする（memberの追加は本人のuidと時刻、hostの
     追加は付けない）。protocol 5.5の記述を、実際の動きに合わせて直した（`SHR-DEC-068`）。
  2. つながっていない間に追加したitemが、tabを開き直すと送れなくなる点は、直す。端末に印を保存
     する。共有専用databaseのversionは、上げない。既にあるeventを結び付けた端末の余分なitemは、
     今までどおり、送れないままにする（`SHR-DEC-066`）。
  3. 1件ずつの追加が、続けて2回入ると、2件とも戻る点は、直す。1件ずつ順に送る。まとめての追加は、
     memberには、今までどおり通さない（`SHR-DEC-067`）。
  4. 端末が50件・300件に先に気付いた場合は、今のままとする（itemを消さず、「要確認」。
     `SHR-DEC-069`）。
  5. 断る文とお知らせの文は、案のまま、段3で画面へ入れ、文の一覧を利用者が確かめる
     （`SHR-DEC-070`）。
  6. 見つけた既存の同期の問題は、通常の操作から届く経路があるかを調べ、あれば直す。段2より前の
     commit（`8ce3149`）でも再現するかを、試験で確かめる（下の「6の調査」）。
- 設計（2と3。設計19.2の「段2の続きで作ったもの」、protocol 5.5の「段2の続きで確定した細部」）:
  - 1件ずつの追加と、まとめての追加は、保存の前の検査が見分ける。検査は、memberの端末で、1回の
    保存が増やすitemを1件と数えたとき、そのIDを、同期の`admitMemberAdd`へ渡す。同期は、50件と
    300件を、その場で数えて答え、通したIDを覚える。同期は、覚えているIDの新しいitemだけを、
    `create`として、1件ずつ順に送る。覚えていない新しいitemは、1件でも送らない。
  - 覚えたIDの一覧は、共有専用databaseの`sharingRoomState`へ控える（key `memberAdds/{roomId}`）。
    開き直した後、控えにあるitemは、自分の追加として扱い、「要確認」（`held`）から「送り直す」で
    送る。自動では送らない（前のsessionの変更と同じ扱い）。
  - 2と3を、同じ1つの仕組みで直した。段2の「1回見たときの新しいitemが1件」という判定と、その
    ための値（`ItemSync.added`、`Room.arrivals`）は、取り除いた。
- 変えたfile（`src/features/sharing/`からの相対）:
  - `types.ts`（`memberAddsKey`、`MemberAddsRecord`、`MEMBER_ADDS_RECORD_LIMIT`、`SharingRuntime`の
    2つの口）、`data/sharingRepository.ts`（`readMemberAdds`、`saveMemberAdds`、roomを外すときの
    削除）、`data/sharingRuntime.ts`、`domain/syncState.ts`（`SharingSync.admitMemberAdd`）、
    `data/sharingSync.ts`、`bridge/sharingBridge.ts`
  - 試験の土台: `src/test/sharingSyncHarness.ts`（`add`を、appの1件追加と同じ形にした。端末の控え）
  - 試験: `data/sharingSync.memberAdd.test.ts`（29件から45件）、`bridge/sharingBridge.test.ts`、
    `data/sharingRepository.integration.test.ts`（6件を足した）、
    `data/sharingMemberAdd.emulator.test.ts`（18件から20件）、
    `hooks/useSharingSession.integration.test.tsx`（作り物のruntimeへ、2つの口を足しただけ）
  - 文書: 要件（冒頭、4.14、8.1）、protocol（冒頭、5.5）、設計（19章の冒頭、19.2）、検証計画
    （冒頭、6.2e）、trace matrix（冒頭、17章）、この文書。
- 変えていないもの: `firebase/`（rulesとrulesの試験）、`scripts/`、`package.json`、`App.tsx`と画面の
  component、共有専用のIndexedDBの版、outbox（購入の記録だけのまま）、`ShoppingItem`・XLSX・backupの
  形、hostの端末の動き（`admitMemberAdd`は、hostの端末には`unready`と答えるだけで、hostの保存の
  検査は、これを呼ばない）。
- 既存の試験で、期待を変えたもの（`data/sharingSync.memberAdd.test.ts`の3件と、emulatorの1件。
  検証計画6.2eの「改めた3件」）:
  - 50件、300件に達しているときの追加は、「保存の後に、同期が『要確認』へ入れる」から、「保存の
    前に断り、何も保存しない」へ変わった（検査が、その場で数えるようになったため）。「itemを
    消さず、『要確認』」（決定の4）は、検査を通った後で上限を知った場合の試験として、残した。
  - 追加と購入の記録の変更が1回で見つかる場合の試験は、検査を通らない書込（`replace`）で作って
    いたのを、続けた2つの保存に改めた（検査を通らない追加は、送らなくなったため）。
- 動きが変わった点（memberの端末だけ）:
  - 検査を通っていない新しいitemは、1件でも送らない（段2は、1回見たときに1件だけなら、送って
    いた）。通常の1件追加は、どれも検査を通る。検査を通らない保存（fileからの復元、`requestExternal`
    を使う外からの反映）は、memberの追加として送られず、今までどおり、端末から消して、お知らせを
    出す。
  - 開き直した後の、送る前の追加は、「送り直す」を選べる（段2は、選べなかった）。
- 6の調査（見つけた既存の同期の問題。11.8）:
  - 段2より前のcommitでの再現: `8ce3149`のsource（`git archive`で取り出した写し。作業ツリーの
    外に置き、確かめた後に消した）で、再現の試験を流し、**再現した**（memberの端末がつながり直して
    いる間に、hostのitemの題名と購入状態を1つの保存で変えると、その後のhostによる題名の変更に
    従わない。期待「hostの改題」に対し、端末は「新刊a」のままだった）。この問題は、段2より前
    （`sharing-fs-v2`）からあった。
  - 通常の操作から届く経路（sourceを読んで調べた。appを動かして再現したものではない）: memberの
    端末で、他人のitemの内容の変更と、購入の記録の変更が、1つの保存に入る経路は、通常の1回の
    操作には、無い。保存の前の検査と同期は、同じ規則で、購入の記録と内容を分けていて、購入の
    操作は、購入の記録と、それに伴う保護設定の1段の引き上げだけを変える。ただし、次の、まれな
    順序では、届く。
    1. 購入に伴う保護設定の引き上げが、古い表示を元に受け付けられ、保存の計画までの間に、hostが
       保護設定を変え、利用者が「競合する更新を確認」で続行した場合（引き上げが、hostの値を
       上書きする変更として、購入と同じ保存に入る）。復旧の確認の後の、未保存の変更の再開でも、
       同じ形になる。
    2. 限数の購入のdialogで、予定数量の欄に触れて変えなかった場合に、hostによる数量の変更と
       重なったとき（数量が、購入と同じ保存で、古い値に戻る）。
    3. 同期の中: 「要確認」（競合）で「送り直す」を選んだ時点で、serverの内容が、まだ端末へ
       書かれていなかった場合。
    4. 上の1〜3の後、内容を戻す書込を待っている間に、次の購入の操作が入った場合。
  - 届かないことを確かめた経路: 外からの反映と利用者の保存が、同じ1回に重なる場合。fileからの
    復元、XLSX、表からの「アイテム更新」、まとめての追加、優先度、移動（どれも、保存の計画の
    時点で検査を受けるか、共有する値を変えない）。
  - 段3で入口を開けた後: 自分が追加したitemは、内容も送れる道を通るので、この枝へ入らない。
    追加が拒否された直後の短い間だけ、検査が自分のitemとして通し、同期は自分のitemとして
    扱わない、という食い違いが起こり得る（端末のitemが消えるまで）。
  - 調べ切れていない点: 地図の配置と回る順番の、外からの反映が、itemの共有する値を変えることが
    あるか（無い見込み）。「事後通販･頒布可否確認」のdialogの書き込み方。
  - 結論: 届く経路は、まれだが、ある。直し（commit `aedd4b4`。内容を戻す印を、戻す内容が無く
    なったときに下ろす）は、既に入っていて、上の1〜4のどれでも、その後のserverの変更に従う
    ようになる。追加の修正は、していない。上の1と2で、hostの値が、利用者の気付かないうちに
    一度上書きされかけて戻る動き（同期が内容を戻す）は、今までと同じで、変えていない。
- 検査と結果（2026-12-17。開発機。Node 24.19.0、npm 11.19.0）:
  - `npm run test:sharing-client`（emulator）: 5 file、61件が通過、失敗0件。
  - `npm run test:sharing-rules`（emulator）: 358件が通過、失敗0件、skip 0件（rulesは変えていない）。
  - `npm run test:unit`: 290 fileが通過、5 fileがskip。4,395件が通過、61件がskip（skipは、emulatorが
    要る5 fileの61件で、上の`test:sharing-client`で流した）。
  - `npm run test:integration`: 99 fileが通過、1 fileがskip。1,715件が通過、88件がskip。
  - `npm run test:worker`: 11 file、309件が通過。
  - `npm run test:sharing-browser`: 7 spec、25件が通過、失敗0件（既にある試験だけである）。
  - `npm run typecheck`、`npm run lint`、`npm run test:encoding`、`npm run verify:architecture`、
    `npm run verify:test-project-membership`: 通過。
  - `npm run format:check`と同じ指定から`.claude/`を除いた`prettier --check`: 通過（11.8と同じ事情）。
- 流していない検査: `test:browser:functional`、`test:a11y`（画面を変えていない。段3で流す）、
  `quality:local`、`measure:sharing-emulator`。性能4群は、測っていない（性能未確認）。
- 確かめていないこと:
  - 実際のbrowserで、tabを開き直した後に、控えから送り直せること（控えの保存は、作り物の
    IndexedDBで、送り直しは、作り物のserverとemulatorで、端末を作り直す形で試した）。段3の
    2つのbrowserの試験で、画面からの追加を確かめる。
  - 控えの保存が終わる前にtabが閉じた場合（そのitemは、今までどおり、送れなくなる）。
  - 実際のFirestoreでの動作（deployしていない。段11）。
  - 性能（測っていない。性能未確認）。同期の、保存してあるitemを見る処理に、memberの端末でだけ
    通る枝（控えの整理）を足した。hostの端末と、共有していないeventでは、通らない。
- 段3へ送ったもの（11.8のものに加えて）:
  - 画面からの1件追加が、検査（`admitMemberAdd`）を通って送られることの、integrationと
    2つのbrowserの試験。続けての追加。50件の拒否が、保存の前に出ること。
  - 開き直した後の「要確認」の文（今ある`held`の文のまま。送る前の追加にも、同じ文が出る）。
- 利用者の判断が要る点:
  1. 開き直した後の、送る前の追加を、自動では送らず、「要確認」から「送り直す」で送る形にした
     （`SHR-ADD-007`と、前のsessionの変更の扱いに合わせた）。自動で送る形がよいかどうか。
  2. 検査を通ったのに保存されなかった追加の枠は、60秒の後に戻る。その間、50件と300件に数える。

### 11.10 段3の記録（2026-12-17）

- 行ったこと: memberの端末の画面で、1件ずつの追加の4つの入口と、自分が追加したitemの入口を開けた。
  断る文、編集のdialogの「追加した人」、privacyの文面、参加日の選択を作った。内容は、設計19.2の
  「段3で作ったもの」と、設計16.1に書いた。rulesは、変えていない。どのprojectへもdeployしていない。
  `sharingConfig/runtime`も、書き換えていない。確認は、手元とemulatorだけで行った。pushしていない。
- 段2の報告にあった2点（11.8の「注意が要る点」）:
  - (a) 保存の検査が追加を断っても、focus modeが、実行列への追加と「追加しました」の表示を行う点:
    直した。`handleAddItemFromFocusMode`は、追加を渡した直後に、受け付け済みの一覧にそのitemが
    あるかを確かめ（`App.tsx`の`isItemAddRefused`）、無ければ、実行列を変えず、結果を返さない。
    focus modeは、結果が無いとき、「追加しました」を出さず、dialogと入力を残す。この確かめは、
    共有中のeventを開いている端末（hostを含む）でだけ行う。共有していないeventでは、渡さないので、
    今までと同じである。
  - (b) listの「＋」・focus mode・地図のpopupの経路が、描画の時点の一覧で全体を置き換える点:
    sourceを読んだ限り、memberの端末で、害になり得る（描画に届く前の変更があると、古い写しを
    書き戻す。保存の検査は、それを、ほかのitemの変更や削除として断るので、追加そのものが通らなく
    なる。直前の追加や、受け取ったばかりの変更の直後に、起こり得る）。appで再現したものではない。
    保存の時点の一覧へ1件を足す形に直した（`useMapEditorCommands.ts`。setterの`previous`へ足す。
    unitの試験を足した）。追加の画面の1件追加（`applyBulkAdd`）は、保存の計画の時点で検査を受ける
    別の経路で、変えていない。
- 試験の中で見つけて直したもの: memberが50件目を追加した直後、listの「＋」が、断らずにdialogを
  開いた（2つのbrowserの試験で見つけた。追加の画面は、同じ時点で、理由を出していた）。原因は、
  listの行が、変わったときだけ描き直されること（`RetainedViewportListRenderer`の
  `renderDependencies`）で、描いたままの行が、古い規則を持っていた。規則を、その依存へ足した
  （`ShoppingList.tsx`の2か所）。直す前でも、dialogから追加を進めると、保存の検査が断るので、51件目は
  保存されない。jsdomでは、この形の一覧にならないので、再現の試験は、2つのbrowserの試験だけで
  ある（直す前は失敗し、直した後は通る）。
- 変えたfile:
  - 規則とつなぎ: `src/app/ports/ItemEntryRulesPort.ts`、`src/app/state/itemEntryRules.ts`、
    `src/features/sharing/domain/itemEntryRules.ts`、`domain/itemChangeGuard.ts`（文）、
    `domain/syncState.ts`（`creators`、「追加した人」の文）、`data/sharingSync.ts`（`creators`）、
    `hooks/useSharingBridgeState.ts`（`sharedItemAddedBy`）、`src/App.tsx`
  - 画面: `src/components/ShoppingList.tsx`、`ShoppingItemCard.tsx`、`FocusMode.tsx`、
    `ImportScreen.tsx`、`ItemEditDialog.tsx`、`LimitedPurchaseDialog.tsx`、
    `focus/LimitedPurchaseMissingListView.tsx`、`map/CellItemsPopup.tsx`、
    `src/app/commands/useMapEditorCommands.ts`、`src/features/sharing/components/privacyTexts.ts`
  - 新しい試験: `src/features/sharing/components/SharingMemberItemEntry.integration.test.tsx`（36件）、
    `components/privacyTexts.test.ts`（3件）、`tests/sharing-browser/sharing-member-add.spec.ts`（4件）
  - 足した試験: `src/app/commands/useMapEditorCommands.test.tsx`（3件）、`domain/syncState.test.ts`
    （5件）、`domain/itemEntryRules.test.ts`（3件）、`data/sharingSync.memberAdd.test.ts`（2件。47件に
    なった）
  - 直した試験: `tests/sharing-browser/sharing-sync.spec.ts`（下の「期待を変えたもの」）、
    `tests/sharing-browser/sharingDevices.ts`（emulatorの文書の一部を書き換える`patchServerDocument`を
    足した）、`hooks/memberAddEntry.integration.test.tsx`（冒頭の説明だけ）
  - 文書: 要件（冒頭）、protocol（冒頭）、設計（冒頭、5.2と6章と8章と17章の`sharing-fs-v3`の段落の
    「未実装」の書き方、16.1、19章の冒頭、19.2）、検証計画（冒頭、6.2e、6.4の1行）、trace matrix
    （冒頭、17章）、この文書。
- 変えていないもの: `firebase/`（rulesとrulesの試験）、`scripts/`、`package.json`、共有専用の
  IndexedDBの版、outbox、`ShoppingItem`・XLSX・backupの形、共有の作成のdialogとroomの画面（文面を
  除く）、listの行と地図の印。
- 既存の試験で、期待を変えたもの（`sharing-sync.spec.ts`。弱めてはいない）:
  - memberの端末で、他人のitemの内容の変更と削除が断られるときの文を、改めた文にした。
  - 表からの「アイテム更新」が断られるときの文を、専用の文にした。
  - 地図のpopupの「新規アイテム追加」は、memberの端末で、断られる、としていたのを、dialogが開く、に
    改めた（決定のとおり）。hostのitemの削除が断られる検査は、そのまま残した。
- 動きが変わった点:
  - memberの端末（共有中のevent）: 4つの入口が開く。自分のitemの内容の変更と削除ができる。参加日は、
    eventにある日から選ぶ。断る文が変わった。
  - hostの端末（共有中のevent）: 編集のdialogに、「追加した人」の1行が出る（memberが追加したitemと、
    分かる範囲で、host自身のitem）。追加が保存の検査で断られたとき（別のtabで共有中、など）、
    focus modeが「追加しました」を出さない。ほかは、変えていない。
  - 共有していないeventと、共有を無効にしたbuild: 変えていない（規則が`null`のままで、足した分岐へ
    入らない。listの「＋」・focus mode・地図のpopupの追加が、保存の時点の一覧へ足す形になった点
    だけは、どのeventでも同じである。結果の一覧は、直前の変更が描画に届いている限り、今までと
    同じである）。
- 画面の文の一覧（実装した者の案。2026-12-17に、利用者が確かめ、下の印の2つを直し、ほかを確定
  した。11.12。`SHR-DEC-070`）:
  - 断る文（`domain/itemChangeGuard.ts`）:
    - 他人のitemの内容（改めた。利用者が直した。11.12）: 「共有中のイベントでは、ほかの人が追加した
      品目の内容の変更は、共有を作成した人と、その品目を追加した人だけができます。購入の状態、
      金額、備考は変更できます。」
    - 他人のitemの削除（改めた）: 「共有中のイベントでは、ほかの人が追加した品目の削除は、共有を
      作成した人と、その品目を追加した人だけができます。」
    - 表からの「アイテム更新」（新しい）: 「共有中のイベントでは、表からの「アイテム更新」は、共有を
      作成した人だけができます。」
    - 新しい参加日（新しい。追加の画面では、参加日の欄の下に、常に出る）: 「共有中のイベントでは、
      新しい参加日を作れるのは、共有を作成した人だけです。参加日は、このイベントに既にある日から
      選んでください。」
    - まとめての追加（段2の案のまま）: 「共有中のイベントでは、まとめての追加（表やファイルからの
      取り込み、複数の品目の追加）は、共有を作成した人だけができます。品目は、1件ずつ追加
      できます。」
    - 50件（段2の案のまま）: 「この共有には、1人が50件まで品目を追加できます（削除した品目も
      数えます）。上限に達したため、これ以上は追加できません。」
    - 300件（段2の案のまま）: 「この共有の品目が、上限の300件に達しているため、追加できません。」
    - 状態を確認できない（段2の案のまま）: 「共有の状態を確認できていないため、いまは品目を追加
      できません。共有の画面で状態を確かめてから、もう一度お試しください。」
  - お知らせ（`data/sharingSync.ts`。段2のまま）:
    - 「（ニックネーム）さんが「（サークル名 / タイトル）」を追加しました。」
    - （利用者が直した。11.12）「共有中のイベントでは、ほかの人が追加した品目の内容の変更・削除は、
      共有を作成した人と、その品目を追加した人だけができます。まとめての追加は、共有を作成した
      人だけができます。この端末の変更を元へ戻しました。」
  - 「追加した人」（編集のdialog。`domain/syncState.ts`）: 「追加した人: 自分」「追加した人:
    （ニックネーム）さん」「追加した人: いまは参加していない人」。
  - privacy（`components/privacyTexts.ts`。設計16.1に全文）:
    - 共有を始める前（改めた1点）: 「参加者は全員、購入状態、価格、備考を書き換えられます。参加者は、
      品目を 1 件ずつ追加でき（1 人 50 件まで）、自分が追加した品目の内容（URL と保護設定を含む）の
      変更と削除ができます。それ以外の、まとめての追加、ほかの人が追加した品目の削除と内容（URL と
      保護設定を含む）の変更ができるのは、共有を始めたあなただけです。保護設定が「保護なし」の
      品目は、誰かが購入を記録すると、自動で「削除のみ許可」になります。」
    - 参加する前（足した1点）: 「あなたは、品目を 1 件ずつ追加できます（50 件まで）。追加した品目は、
      参加者全員に届き、あなたが退出した後も共有に残ります。自分が追加した品目は、内容（URL と
      保護設定を含む）の変更と削除ができます。」
    - 両方（足した1点）: 「品目には、追加した人を区別する値が残ります。誰が追加したかは、参加者
      全員に、ニックネームで表示されます。」
- 検査と結果（2026-12-17。開発機。Node 24.19.0、npm 11.19.0。段3のcommit `e08a479`の内容で流した）:
  - `npm run test:sharing-browser`: 8 spec、29件が通過、失敗0件（既にある25件と、新しい4件）。
  - `npm run test:sharing-client`（emulator）: 5 file、61件が通過、失敗0件。
  - `npm run test:sharing-rules`（emulator）: 358件が通過、失敗0件、skip 0件（rulesは変えていない）。
  - `npm run test:unit`: 291 fileが通過、5 fileがskip。4,410件が通過、61件がskip（skipは、emulatorが
    要る5 fileの61件で、上の`test:sharing-client`で流した）。1回目は、1件が失敗した
    （`src/app/state/useApplicationSnapshot.test.tsx`の「keeps the initially known duplicate-day
    review on the frozen save queue: confirm」。共有と関係の無い、保存の待ち行列の試験で、同じ時刻に、
    別のvitestを並べて流していた）。そのfileだけを3回流して3回とも通り、全体を、ほかに何も流さずに
    流し直して、上の結果になった。原因は、確かめていない。
  - `npm run test:integration`: 100 fileが通過、1 fileがskip。1,751件が通過、88件がskip。
  - `npm run test:worker`: 11 file、309件が通過。
  - `npm run typecheck`、`npm run lint`、`npm run test:encoding`、`npm run verify:architecture`、
    `npm run verify:test-project-membership`: 通過。
  - `npm run format:check`と同じ指定から`.claude/`を除いた`prettier --check`: 通過（11.8と同じ事情）。
  - `npm run test:a11y`と`npm run test:browser:functional`: 段3のcommit（`e08a479`）の前には、
    流せなかった（どちらも`build:release-a`から始まり、commitしていない変更があると、buildの検証が
    「source dirty」で止まる）。commitの後、変更の無い作業ツリーで流した（buildが呼ぶgitに、長いpathを
    読む設定を、環境変数で渡した。設定fileは、変えていない）。
    - `npm run test:a11y`: 2件が通過、失敗0件（build `e08a479`）。
    - `npm run test:browser:functional`（4並列、再試行なし）: 628件が通過、54件がskip、失敗0件
      （build `e08a479`。共有を無効にしたbuildでの、一般機能の試験である）。
- 流していない検査: `quality:local`、`measure:sharing-emulator`。性能4群は、測っていない
  （性能未確認）。
- 確かめたこと（画面。2つのbrowserの試験の4件目と、integration）: 幅375pxで、追加の画面、編集の
  dialog、断る文が幅に収まり、横のscrollが出ない。keyboardで、入力、参加日への移動、追加の実行
  （Enter）、確認のdialogの実行（Enter）、編集のdialogを閉じる（Escape）ができる。閉じている理由と
  「追加した人」は、文で示す（色だけに頼らない）。
- 確かめていないこと:
  - 実際のappを、人が操作しての確認（確認は、自動の試験だけで行った）。Androidの実機と、touchでの
    操作。focus modeと、地図のpopupからの追加を、browserで最後まで行う確認（integrationと、dialogが
    開くところまで）。
  - focusの位置のうち、追加の後、どこへfocusが戻るか（確かめていない。今ある動きを変えていない）。
  - hostの「アイテム更新」の後も、memberが追加したitemが消えないことを、通して確かめる試験
    （検証計画6.2eの「計画にあって、作っていない試験」）。
  - 実際のFirestoreでの動作（deployしていない。段11）。
  - 性能（測っていない。性能未確認）。共有を有効にしたbuildでは、listの行ごとに、自分のitemか
    どうかの購読が1つ増えた。規則が変わると、listの行を描き直す（規則は、eventを開き直したときと、
    追加できるかどうかが変わったときにだけ変わる）。
  - screen reader、browserの200% zoom、Androidでのkeyboardの操作（`AGENTS.md`により、対象外）。
- 段4へ送ったもの:
  - privacyの文面のうち、受け渡しの申し出が参加者全員に見えることの1文（`SHR-DEC-061`。設計16.1の
    3つ目）。
  - 受け渡しのclient（段4から後）。段3では、触れていない。
- 利用者の判断が要る点:
  1. 上の「画面の文の一覧」の文（改めた2つ、新しい2つ、「追加した人」の3つ、privacyの3つ）。
  2. 「追加した人」を、hostの端末にも出した。誰が追加したか分からない間は、行そのものを出さない。
     退出した人は、名前を出さず、「いまは参加していない人」とした（退出した人の名前は、端末に
     残らないため）。
  3. 参加日の制限を、追加の画面だけでなく、自分のitemの編集のdialogにも入れた（そこからも、新しい
     日を作れてしまうため）。保存の検査とrulesは、参加日を確かめていないので、画面を通らない
     変更では、守られない。
  4. eventに日が1つも無いとき、memberは、追加の画面で参加日を選べず、追加できない（「参加日を入力
     してください。」で止まる）。
  5. 共有中のeventと同じ名前を指定した「新規リスト作成」からの取り込みは、入口ではなく、保存の
     時点で、「まとめての追加」として断る（入口は、共有していないeventを作る画面と同じで、閉じて
     いない）。
  6. focus modeの「追加しました」の直し（(a)）は、hostの端末にも効く。
  7. 追加の画面の1件追加（`applyBulkAdd`）は、描画の時点の一覧を使う形のままである（(b)の直しを
     入れていない。保存の計画の時点で検査を受ける、別の経路のため）。
  8. 11.9の「利用者の判断が要る点」の1と2は、そのまま残っている。

### 11.11 段4の記録（2026-12-17）

- 行ったこと: 受け渡しの同期の土台を作った。申し出の文書の読み書き、状態の計算（純粋な関数）、
  申し出の監視、端末の控えと反映済みの記録である。内容は、設計19.3の「段4で作ったもの」、設計5.2の
  「段4で決めた形」、protocol 5.11の「段4で確定した細部」に書いた。画面と、端末の実行列を実際に
  変える口は、作っていない（段5から後）。rulesは、変えていない（変える必要は、出なかった）。
  どのprojectへもdeployしていない。`sharingConfig/runtime`も、書き換えていない。確認は、手元と
  emulatorだけで行った。pushしていない。
- 新しいfile:
  - `src/features/sharing/domain/handoffs.ts`（文書の読み取り、判定、表示の元、出し入れの計算、
    端末の記録の形）と、`domain/handoffs.test.ts`（43件）
  - `src/features/sharing/data/sharingHandoffSync.ts`（roomごとの受け渡しのsession）と、
    `data/sharingSync.handoffs.test.ts`（作り物のserver。30件）
  - `src/features/sharing/data/sharingHandoff.emulator.test.ts`（実際のrules。9件）
- 変えたfile:
  - server境界: `data/sharingServerApi.ts`、`data/firebaseSharingApi.ts`（申し出の監視、一覧、1件の
    読み取り、申し出る、遷移、削除）、`domain/serverErrors.ts`（codeを2つ）
  - 同期: `data/sharingSync.ts`（sessionの組み込み、`RoomSyncView.handoffs`、`proposeHandoff`、
    `answerHandoff`、拒否の原因を探す処理）、`data/sharingMapRouteSync.ts`（日ごとの設定の日と、
    routeを比べ終わったかどうかを、外へ出す口。中の動きは、変えていない）、`domain/syncState.ts`、
    `data/sharingSyncStart.ts`（appで、申し出のlistenerを付ける）
  - 端末の記録: `types.ts`、`data/sharingRepository.ts`、`data/sharingRuntime.ts`
  - 試験の道具: `src/test/sharingFakeServer.ts`（申し出）、`src/test/sharingSyncHarness.ts`（端末の
    記録と、実行列の1件を足す／外す代わりの口）、`src/test/sharingFixtures.ts`
  - 足した試験: `data/sharingRepository.integration.test.ts`（4件。43件になった）
  - 新しいfieldに合わせただけの試験: `bridge/sharingBridge.test.ts`、
    `hooks/useSharingSession.integration.test.tsx`（作り物のruntimeとsyncへ、口を足した）
  - `package.json`（`test:sharing-client`へ、新しいemulatorの試験のpathを足した）
  - 文書: 要件（冒頭）、protocol（冒頭、2章の上限、3.13、4.5、5.11、6章の「確かめていないもの」、8章）、設計
    （冒頭、5.2、6章と8章の`sharing-fs-v3`の段落、19章の冒頭、19.3）、検証計画（6.2f）、trace matrix
    （冒頭、18章）、この文書。
- 変えていないもの: `firebase/`（rulesとrulesの試験）、`scripts/`、共有専用のIndexedDBの版と
  storeの構成、outbox（申し出は、入れない）、`ShoppingItem`・XLSX・backupの形、画面のcomponent、
  bridge（画面へつなぐ口）、app側のport（`src/app/`）、退出・remove・終了の書込。
- 計画の表との違い: 表は、主なfileに`data/sharingSync.ts`を挙げていたが、受け渡しのsessionは、
  新しいfile（`data/sharingHandoffSync.ts`）に分けた（地図とroute、hostだけの文書のsessionと同じ
  分け方）。同期の試験も、`sharingSync.test.ts`へ足さず、新しいfileにした。
- 動きが変わった点:
  - 地図とrouteを共有するroomを追っている端末（共有を有効にしたbuild）: 申し出のcollectionの
    listenerが、roomごとに1つ増える（つないだときに、申し出の件数ぶんのread。今は、申し出を作る
    画面が無いので、0件）。listenerが切れたときの扱いは、ほかのlistenerと同じである。
  - 申し出の文書がある場合（今は、画面からは作れない）: 対象のitemが削除されていれば、当事者の
    端末が、その文書を削除する。続けて渡して成立していれば、元の申し出を`done`にする。端末の
    実行列は、変わらない（appが、出し入れの口を渡していないため）。
  - 端末の共有専用databaseに、roomごとに1件、記録が増える（`sharingRoomState`のkey
    `handoffs/{roomId}`）。roomを端末から外すときと、roomが終わったときに消える。
  - 共有していないevent、共有を無効にしたbuild、itemだけを共有する端末（地図とrouteを共有しない
    端末）、hostの追加・変更・削除・「アイテム更新」、購入の記録の同期、別の端末での復旧、段3までの
    memberの追加: 変えていない。
- 画面の文（実装した者の案。利用者の確認は、まだである。画面へ出すのは、段6から）:
  - `handoff_already_settled`の既定の文: 「この受け渡しは、すでに決まっています（ほかの人が先に
    受けた、取り消された、断られた、または、まだ終わっていない受け渡しがあります）。」（画面では、
    読み直した申し出の状態と立場に合わせて、文を分ける見込みである。protocol 8章）
  - `handoff_target_gone`の既定の文: 「受け渡しの相手、アイテム、または申し出が、見つかりません
    （退出した、削除された、などの場合です）。」
  - 対象の日が設定に無いとき: 「この日は、共有している日ごとの設定に無いため、受け渡しできません。」
  - 渡す側の実行列にあることを確かめられないとき: 「このアイテムが、渡す人の実行リストに入っている
    ことを、確かめられませんでした。」
- 検査と結果（2026-12-17。開発機。Node 24.19.0、npm 11.19.0）:
  - `npm run test:unit`: 293 fileが通過、6 fileがskip。4,483件が通過、70件がskip（skipは、emulatorが
    要る6 fileの70件で、下の`test:sharing-client`で流した）。
  - `npm run test:integration`: 100 fileが通過、1 fileがskip。1,755件が通過、88件がskip。
  - `npm run test:worker`: 11 file、309件が通過。
  - `npm run test:sharing-rules`（emulator）: 358件が通過、失敗0件、skip 0件（rulesは変えていない）。
  - `npm run test:sharing-client`（emulator）: 6 file、70件が通過、失敗0件（既にある61件と、新しい
    9件）。
  - `npm run test:sharing-browser`: 8 spec、29件が通過、失敗0件（段4で足したspecは無い。共有を
    有効にしたbuildのappが、申し出のlistenerを付けた状態で、今までの29件が通ることを確かめた）。
  - `npm run typecheck`、`npm run lint`、`npm run test:encoding`、`npm run verify:architecture`、
    `npm run verify:test-project-membership`: 通過。
  - `npm run format:check`と同じ指定から`.claude/`を除いた`prettier --check`: 通過（11.8と同じ事情）。
  - `npm run test:a11y`と`npm run test:browser:functional`: 段4のcommit（`4b3b7ac`）の後、変更の無い
    作業ツリーで流した（11.10と同じ事情と、同じやり方）。
    - `npm run test:a11y`: 2件が通過、失敗0件（build `4b3b7ac`）。
    - `npm run test:browser:functional`（4並列、再試行なし）: 628件が通過、54件がskip、失敗0件
      （build `4b3b7ac`。共有を無効にしたbuildでの、一般機能の試験である）。
- 流していない検査: `quality:local`、`measure:sharing-emulator`。性能4群は、測っていない
  （性能未確認）。
- 確かめていないこと:
  - 実際のappでの、受け渡しの一連の動き（画面と、実行列の口が、まだ無い）。段4の試験で、実行列が
    変わることを確かめたのは、試験用の代わりの口（その日の実行列の末尾へ1件足す／1件外す）で
    ある。仮の位置、modeを変えないこと、操作中は待つことは、段5で作り、そこで確かめる。
  - 同じaccountを2台で使っているときの動き（下の「利用者の判断が要る点」の3）。
  - 実際のFirestoreでの動作（deployしていない。段11）。emulatorでは、2つのaccountが同時に受けた
    とき、通るのは1つだった。負けた側へ返るerrorの種類（rulesの拒否か、transactionの競合か）は、
    確かめていない（端末は、どちらでも、文書を読み直して決める）。
  - 読み書きの回数（測っていない。段10）。listenerが1つ増えた分のreadは、測っていない。
  - 性能（測っていない。性能未確認）。申し出の一覧、memberの一覧、itemの一覧、routeのどれかが
    変わるたびに、受け渡しの状態を計算し直す（申し出の件数に比例する。今は、0件）。
  - screen reader、browserの200% zoom、Androidでのkeyboardの操作（`AGENTS.md`により、対象外）。
    段4は、画面を変えていない。
- 段5から後へ送ったもの:
  - 端末の実行列へ、IDを指定して、足す、外す、入れ直す口と、操作中は待つ判定（段5）。段4で置いた
    仮の口（`HandoffRoutePort.moveItem`。答えは、変えた、変わらない、できない、後で、の4つ）は、
    そのときに、実際の口に合わせて直す。
  - 画面へつなぐ口（bridge）、お知らせ、panelの節、印、privacyの文面の1文（`SHR-DEC-061`）、
    診断情報での2つのcodeの区別（段6）。
  - 受託アイテムの数とwindow、位置を決める画面（段7。作った。11.22）。
  - 購入状態か購入数を変えたときの自動の`done`と、つながっていない間の分の後送り（段7で作った。
    `SHR-DEC-102`）、限数の残り（段8）。
  - 退出、remove、終了の書込へ、申し出の削除を入れること。それを確かめるemulatorの試験（検証計画
    6.2fの「退出、remove、終了で、申し出が消えること」）。読み書き回数の実測（段10）。
- 利用者の判断が要る点（仕様から決められず、実装した者が仮に決めた。違う決定なら、直す。
  2026-12-17に、利用者が、2の(a)と(c)、3、4、6、7、8に答えた。答えは、11.13）:
  1. 端末の記録の形（設計5.2の「段4で決めた形」）。控えには、その時点で使う申し出だけを入れ、
     memberの名前と色も一緒に控える（つながる前の表示で、相手の名前を出すため）。上限は、申し出
     1,500件、反映済みの記録3,000件、memberの20人とした。
  2. 出し入れを行う版の決まり（protocol 5.11の「段4で確定した細部」の表）。特に、次の3つ。
     (a) `take`を申し出た側は、申し出た版で入れ、成立のときには入れ直さない（成立の前に自分で
     外していたら、外したままになる）。(b) 渡す側は、成立を見ないまま`done`まで進んでいても、
     つながった時に外す。(c) `give`を受けた側は、`done`になった後は、入れない（別の端末で受けて、
     そこで用を済ませた場合、この端末の実行列には入らない）。
  3. 同じaccountの2つの端末。protocol 5.11は「出し入れを行うのは、先に見つけた端末である」と
     書くが、もう1台が済ませたかどうかを、端末は知る手段が無い（反映済みの記録は、端末ごとで
     ある）。段4は、2台とも、それぞれ、自分の側の出し入れを行う作りにした。受け取る側では、
     2台とも入れる（同じitemなので、routeは同じ内容へ寄る）。渡す側では、2台とも外す。片方で
     入れ直した後に、もう片方が外すと、後から送ったrouteが残る（5.9の今の決まり）。
  4. 申し出る前の、端末での確かめ。itemが渡す側の実行列にあることを、確かめられないとき（`take`で、
     相手のrouteをまだ受け取っていないとき、を含む）は、送らずに断る。`open`／`accepted`の申し出が
     既にあるかどうかは、端末では先に調べず、serverの文書で決める（画面は、申し出中の印から、
     先に分かる見込みである。段6）。
  5. 拒否の原因の分け方（protocol 5.11の「段4で確定した細部」の「拒否の後」）。文書を読み直しても
     説明できない拒否は、返ってきたcodeのまま返す（`not_authorized`など）。
  6. 上の「画面の文」の4つの文。
  7. appで、申し出のlistenerを、段4から付けた（画面は無いが、実際のrulesと実際のbrowserで、
     listenerが動くことを、今の試験で通しておくため）。付けない形（画面ができる段6まで、appでは
     何もしない）にも、1行で戻せる（`data/sharingSyncStart.ts`）。
  8. 削除と`done`の自動の書込は、失敗しても、利用者へは知らせない（5秒より後に、まだ必要なら、
     もう一度試す）。

### 11.12 段3の画面の文の確定（2026-12-17）

- 利用者が、11.10の「画面の文の一覧」を見たうえで、2つを直すと決めた（`SHR-DEC-070`の確認。この
  決定には、2026-12-18に、`SHR-DEC-071`の番号を振った。要件8.1）。
  - 元へ戻したときのお知らせ（`MEMBER_CONTENT_NOTICE`。`data/sharingSync.ts`）: 他人の品目の内容の
    変更・削除を「共有を作成した人だけ」としていて、断る文（「共有を作成した人と、その品目を追加
    した人だけ」）と食い違っていた。断る文に合わせ、まとめての追加を別の文に分けた。
  - 他人の品目の内容の変更を断る文（`MEMBER_CONTENT_REASON`。`domain/itemChangeGuard.ts`）: 括弧の
    中の項目の列挙（サークル名から保護設定まで）を省いた。
  - 新しい文は、11.10の一覧へ入れた。
- ほかの文（削除、アイテム更新、新しい参加日、まとめての追加、50件、300件、状態を確認できない、
  追加のお知らせ、「追加した人」の3つ、privacyの3つ）は、今のままで確定した。用語（品目、共有、
  参加者）も変えない。段4の4つの文（11.11の「画面の文」）は、この確認に含まれていない。
- 変えたfile: 上の2つの定数、同じ文を写していた試験3か所（`domain/itemEntryRules.test.ts`、
  `tests/sharing-browser/sharing-member-add.spec.ts`、`tests/sharing-browser/sharing-sync.spec.ts`）、
  文書（要件の冒頭、設計16.1と19.2、この文書の11章の冒頭、11.10、11.12）。動きは、変えていない
  （文だけである）。短くした断る文は、memberの入口を閉じた場合の規則、編集のdialog、限数のdialog、
  地図のpopupの注記でも、同じ定数のまま使う（項目の列挙に頼る箇所は、無かった）。
- 検査（2026-12-17）: `typecheck`、`lint`、`.claude/`を除いた`prettier --check`、`test:encoding`が通過。
  `test:unit`は4,483件が通過（skip 70件は、emulatorの分）、`test:integration`は1,755件が通過
  （skip 88件）、`test:sharing-browser`は29件が通過。失敗は、どれも0件。
  `test:worker`、`test:sharing-rules`、`test:sharing-client`、`test:a11y`、`test:browser:functional`は、
  流していない（文だけの変更のため）。性能は、測っていない（性能未確認）。

### 11.13 段4の判断が要る点への、利用者の答え（2026-12-17）

11.11の「利用者の判断が要る点」と、11.12の後に残った点を、例と選択肢を添えて、利用者に尋ねた。
答えは、どれも、段4の作りのままで、sourceは変えていない（文書だけを直した）。決定の一覧（要件8.1の
`SHR-DEC`）への番号付けは、この作業では行わず、親のsession（共有機能の拡張計画）に任せる、と
利用者が決めた。

| 尋ねた点（11.11の番号）                                                 | 利用者の答え                                                          | 決定          |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------- |
| `take`を申し出た後、成立の前に、自分で実行列から外した（2の(a)）        | 外したままにする（成立しても、入れ直さない）                          | `SHR-DEC-072` |
| `give`を受けて`done`になった後に開いた、同じaccountの別の端末（2の(c)） | 入れない                                                              | `SHR-DEC-073` |
| 同じaccountの2つの端末（3）                                             | 2台とも、それぞれ出し入れを行う。入れ直した後の食い違いは、受け入れる | `SHR-DEC-074` |
| 相手のrouteを、まだ受け取っていないときの`take`（4）                    | 送らずに断る                                                          | `SHR-DEC-075` |
| 段4の4つの文（6。11.11の「画面の文」）                                  | 今は案のままにし、段6で、実際の画面を見てから決める                   | `SHR-DEC-076` |
| appで、申し出のlistenerを、段4から付けること（7）                       | 今のまま、付ける                                                      | `SHR-DEC-077` |
| 自動の削除と`done`の失敗（8）                                           | 利用者へは知らせない（後で、もう一度試す）                            | `SHR-DEC-078` |
| 決定の一覧への番号付け（11.12の後に残った点）                           | 親のsessionに任せる                                                   | （番号なし）  |

- 「決定」の列は、2026-12-18に、親のsessionの指示で、段6の作業の中で足した（要件8.1）。最後の行は、
  進め方の決定で、仕様の決定ではないので、番号を振っていない。

- 「同じaccountの2つの端末では、出し入れを行うのは、先に見つけた端末である」という記述（protocol
  5.11、要件4.15、設計19章の表）は、上の答えに合わせて、「2台とも、それぞれ行う」に直した。
  2026-12-17の計画書（決定の経緯の記録）は、直していない。
- 尋ねていない点（利用者から見える動きの選択肢が無い、内部の決まり。実装した者が決めたままで
  ある）: 端末の記録の形と上限（1）、渡す側が、`done`まで進んだ後につながっても外すこと（2の(b)。
  渡したitemが、渡した側の実行列に残らないようにするため）、文書を読み直しても説明できない拒否を、
  返ってきたcodeのまま返すこと（5）。
- 段4の4つの文のうち、2つ（`handoff_target_gone`の既定の文と、実行列にあることを確かめられない
  ときの文）は、「アイテム」と書いている。ほかの文は、「品目」である。段6で文を決めるときに、
  そろえるかどうかを、合わせて尋ねる。
- 検査: 文書だけの変更なので、`prettier --check`（`.claude/`を除く）と`test:encoding`だけを流した
  （通過）。ほかの検査は、流していない。

### 11.14 段5の記録（2026-12-17）

- 行ったこと: 端末の実行列へ、IDを指定して、足す、外す、入れ直す口と、その計算を作った。受け渡しの
  session（段4）へ、この口を渡し、渡す側の「外す」を、利用者の操作中（drag、範囲選択の終点を選んで
  いる間、dialogかmenuが開いている間）は待つようにした。判定は、候補列のfilter（`SHR-MARK-006`）が
  使っているものを、1つの関数にして、共用した。内容は、設計19.3の「段5で作ったもの」、protocol 5.11の
  「段5で確定した細部」に書いた。画面（申し出る、応じる、位置を決める）は、作っていない（段6から後）。
  rulesは、変えていない（変える必要は、出なかった）。どのprojectへもdeployしていない。
  `sharingConfig/runtime`も、書き換えていない。確認は、手元とemulatorだけで行った。pushしていない。
- 新しいfile:
  - `src/app/state/externalRouteAdapter.test.ts`（unit。8件）
  - `src/app/state/externalRouteAdapter.integration.test.tsx`（integration。appの保存の列
    `useApplicationSnapshot`を通す。6件）
  - `src/features/sharing/data/sharingSyncStart.test.ts`（unit。appからsessionへ渡すもの。4件）
  - `tests/sharing-browser/sharing-handoff-lists.spec.ts`（2つのbrowserとemulator。2件）
- 変えたfile:
  - appの境界: `src/app/ports/ExternalRoutePort.ts`（`changeRouteItems`、`userIsOperating`、
    `ExternalRouteItemChange`、`ExternalRouteItemOutcome`）、`src/app/state/externalRouteAdapter.ts`、
    `src/features/consistency/domain/externalRoutes.ts`（`planExternalRouteItems`）
  - 操作中の判定: `src/features/sharing/hooks/useCandidatePlacementFilter.ts`（判定を`userIsOperating`と
    して返す。filterの待ち方は、変えていない）、`src/App.tsx`（その関数を、口へ渡す）
  - 受け渡しのsession: `src/features/sharing/data/sharingHandoffSync.ts`（段4の仮の口`moveItem`を
    やめ、appの口を使う。「外す」は、操作中は待つ）、`data/sharingSyncStart.ts`（appの口を、sessionへ
    渡す）、`data/sharingMapRouteSync.ts`（受け取る口の型を、使う1つに狭めた。動きは、変えていない）
  - 試験の道具: `src/test/sharingSyncHarness.ts`（実行列の1件を足す／外す代わりの口をやめ、appと
    同じ計算`planExternalRouteItems`を使う。操作中かどうかを、試験から切り替えられる）
  - 足した試験: `features/consistency/domain/externalRoutes.test.ts`（23件。33件になった）、
    `data/sharingSync.handoffs.test.ts`（3件。33件になった。今ある1件は、題だけを直した）、
    `components/SharingPlacementFilter.integration.test.tsx`（7件。24件になった）
  - 文書: 要件（冒頭）、protocol（冒頭、5.11）、設計（冒頭、19章の冒頭、19.3）、検証計画（冒頭、
    6.2f）、trace matrix（冒頭、18章）、この文書。
- 変えていないもの: `firebase/`（rulesとrulesの試験）、`scripts/`、`package.json`（新しいunitと
  integrationの試験は、file名でprojectが決まる。新しいspecは、`tests/sharing-browser/`にあるので、
  `test:sharing-browser`が拾う。emulatorの試験は、足していない）、共有専用のIndexedDBの版とstoreの
  構成、outbox、`ShoppingItem`・XLSX・backupの形、画面のcomponent、bridge（画面へつなぐ口）、
  退出・remove・終了の書込、今ある口`applyRoutes`（別の端末での復旧）とその計算。
- 計画の表との違い: 表の主なfileの3つのほかに、操作中の判定を共用するために、filterのhookと
  `App.tsx`を変えた。表の検査（unit、integration）のほかに、2つのbrowserの試験を1つ足した（検証計画
  6.2fが、「focus modeで、表示している場所のitemが、外からの変更で実行列を出入りしたときの動きは、
  段5で、実物で確かめる」としているため。申し出る画面が無いので、申し出の文書は、試験が、rulesを
  通さずに書く）。
- 動きが変わった点:
  - 地図とrouteを共有するroomを追っている端末（共有を有効にしたbuild）: 成立した申し出の文書が
    あれば、端末の実行列が、実際に変わる（受け取った側へ入り、渡した側から外れる）。その後の
    routeの送信（最後の変更から3秒）、印の計算は、今のしくみのままである。今は、申し出を作る画面が
    無いので、appの操作からは起きない。
  - 候補列のfilter: 待つかどうかの判定を、1つの関数に切り出した。待つ条件と、0.25秒ごとの見直しは、
    同じである。
  - 共有していないevent、共有を無効にしたbuild、itemだけを共有する端末、hostの操作、購入の記録の
    同期、別の端末での復旧（`applyRoutes`）、memberの追加: 変えていない。
- 実物で見た動き（`sharing-handoff-lists.spec.ts`。共有を有効にしたbuildと、emulator）:
  - 受け取った端末: 実行列へ入る（同じhallと優先度のitemの後ろ）。確認のdialogは、出ない。
  - 渡した端末: 実行列から外れる。同期のpanel（dialog）を開いている間は、外れず、閉じると外れる。
  - どちらの端末も、自分のrouteを送り、その日のmodeは変わらない。itemの文書の版は、変わらない。
  - focus modeで、表示している訪問先のitemが外れたとき: 画面は、errorにならず、実行列の次の訪問先の
    表示に切り替わる（「1/2」が「1/1」になる）。お知らせは、出ない（お知らせは、段6）。
  - focus modeで歩いている実行列へ、itemが入ってきたとき: 表示している訪問先は、そのままで、
    「次」に、入ってきた訪問先が出る（「1/1」が「1/2」になる）。
- 検査と結果（2026-12-17。開発機。Node 24.19.0、npm 11.19.0）:
  - `npm run typecheck`、`npm run lint`、`npm run test:encoding`（1,475 file）、
    `npm run verify:architecture`（482 file）、`npm run verify:test-project-membership`（414 file。
    integration 102、unit 301、worker 11）: 通過。
  - `npm run test:unit`: 295 fileが通過、6 fileがskip。4,521件が通過、70件がskip（skipは、emulatorが
    要る6 fileの70件で、下の`test:sharing-client`で流した）。
  - `npm run test:integration`: 101 fileが通過、1 fileがskip。1,768件が通過、88件がskip。
  - `npm run test:worker`: 11 file、309件が通過。
  - `npm run test:sharing-rules`（emulator）: 358件が通過、失敗0件、skip 0件（rulesは変えていない）。
  - `npm run test:sharing-client`（emulator）: 6 file、70件が通過、失敗0件（clientの試験は、足して
    いない）。
  - `npm run test:sharing-browser`: 9 spec、31件が通過、失敗0件（既にある29件と、新しい2件）。
    これは、2回目の結果である。1回目は、30件が通過し、1件が失敗した。失敗したのは、既にある
    `sharing-member-marks.spec.ts`で、hostが「共有を始める」を押したところで、画面に「この操作は
    許可されていません。」が出た（roomを作る前で、受け渡しの申し出は、関わらない）。その1 fileだけを
    流すと通り、全体を流し直すと、31件が通った。原因は、確かめていない（1回目の間、同じ機械で、
    文書の`prettier`を流していた）。
  - `npm run format:check`と同じ指定から`.claude/`を除いた`prettier --check`: 通過（11.8と同じ事情）。
  - 途中の失敗と直したこと: 最初の`typecheck`が、新しい試験のfileの型の誤りで止まり、最初の`lint`が、
    試験の中の全角の空白（文字そのもの）2か所と、使っていないimportの1か所で止まった。直して、
    上の結果になった（上の数は、直した後に、全体を流し直したものである）。
  - `npm run test:a11y`と`npm run test:browser:functional`: 段5のcommit（`330c7bf`）の後、変更の無い
    作業ツリーで流した（どちらも`build:release-a`から始まり、commitしていない変更があると、buildの
    検証が止まる。buildが呼ぶgitに、長いpathを読む設定を、環境変数で渡した。設定fileは、変えて
    いない）。
    - `npm run test:a11y`: 2件が通過、失敗0件（build `330c7bf`）。
    - `npm run test:browser:functional`（4並列、再試行なし）: 628件が通過、54件がskip、失敗0件
      （build `330c7bf`。共有を無効にしたbuildでの、一般機能の試験である）。
- 流していない検査: `quality:local`、`measure:sharing-emulator`。性能4群は、測っていない
  （性能未確認）。
- 確かめていないこと:
  - 画面からの、受け渡しの一連の動き（申し出る画面と応じる画面が、まだ無い。段6）。段5のbrowserの
    試験は、成立した後の申し出の文書を、rulesを通さずに書いて、端末の側の半分だけを見ている。
  - `take`（引き受ける）を申し出た端末での、すぐ入る動きを、実際のappで見ること（unitでは、appと
    同じ計算で確かめた）。
  - 入れ直す（`place`）を、画面から呼ぶこと（位置を決める画面は、段7。計算のunitだけがある）。
  - dragの途中、範囲選択の途中に、実際のappで待つこと（判定の関数は、integrationで確かめた。
    実際のappで見たのは、dialogが開いている場合だけである）。
  - listの画面（2列）で、行が出入りするときの見え方、狭い画面での見え方（行の表示は、変えて
    いない。利用者が行った変更と同じ描き直しになる）。
  - 同じaccountを2台で使っているときの動き（11.13の答えのまま。下の「利用者の判断が要る点」の1）。
  - 実際のFirestoreでの動作（deployしていない。段11）。読み書きの回数（測っていない。段10）。
  - 性能（測っていない。性能未確認）。出し入れ1件ごとに、その日の実行列と、hallごとの訪問先の
    一覧を、appの今ある規則で計算し直し、1回保存する。性能試験群（`range`／`drag`／`transfer`）が
    測る画面と操作は、変えていない。
  - screen reader、browserの200% zoom、Androidでのkeyboardの操作（`AGENTS.md`により、対象外）。
    段5は、画面の表示を足していない。
- 段6から後へ送ったもの:
  - 画面へつなぐ口（bridge）、申し出る・応じる画面、お知らせ（受けた、断られた、取り消された、
    自分の実行列から外れた）、panelの節、印、privacyの文面の1文、診断情報での2つのcodeの区別、
    段4の4つの文の確定と、「アイテム」／「品目」をそろえるかどうか（段6）。
  - 位置を決める画面（`place`を呼ぶ側）、受託アイテムの数とwindow（段7）。
  - 購入状態か購入数を変えたときの自動の`done`、限数の残り（段8）。
  - 退出、remove、終了の書込へ、申し出の削除を入れること。読み書き回数の実測（段10）。
- 利用者の判断が要る点（仕様から決められず、実装した者が仮に決めた。2026-12-18に、利用者が、
  8つのすべてに答えた。どれも、下の作りのままである。答えは、11.15）:
  1. 受け取る側は、操作中でも、すぐ入れる。設計19.3は、「受け取る側の出し入れは、本人の操作の
     直後に起きる」としていて、待たない。ただし、同じaccountの別の端末（受けた操作をしていない
     端末）でも、同じく、待たずに入る。その端末でdragの途中なら、行が動くことがある。端末は、
     どの端末で受けたかを知る手段が無い。
  2. 入れるのは、申し出のitemの1件だけである。同じスペース・同じ優先度のほかのitemは、連れて
     入らない（地図から足すときは、まとめて入る）。外すときも、その1件だけである。
  3. dialogかmenuが開いている間は、ずっと待つ（上限の時間は、無い）。共有のpanel、同期のpanel、
     メインメニュー、編集のdialogなどを開いたままにすると、渡したitemは、その間、実行列に残る
     （相手の行には、「〜さんの実行リストにも入っています」の印が出る）。focus modeそのものは、
     dialogではないので、focus modeの間は、待たずに外れる。
  4. focus modeで、表示している訪問先のitemが外れると、何も知らせずに、次の訪問先の表示に
     切り替わる（上の「実物で見た動き」）。お知らせを作る段6まで、この形である。
  5. 同じ日が、2つの書き方で保存されている端末（利用者に、日の統合を尋ねる状態）では、出し入れを
     行わず、5秒ごとに試し直す。利用者への知らせは、無い（統合を済ませると、行われる）。
  6. その日の地図を、まだ選んでいない端末（同じ日の地図が2つ以上あり、選ばれていない）では、
     入れることはできるが、仮の位置は、hallの順に合うとは限らない。
  7. 保存に失敗したとき（保存が止まっている端末など）は、5秒ごとに試し直す。利用者への知らせは、
     無い（保存が止まったこと自体は、appの今の表示が知らせる）。
  8. 口の形（`changeRouteItems`は、1日ぶんの変更の並びを受け取り、変更ごとの答えを返す。
     `userIsOperating`は、口が判定を持たず、頼む側が、待つかどうかを決める）。入れ直しを断る条件は、
     利用者が位置を指定して足すときと同じにした（hallか優先度が違う位置は、断る）。段7で、位置を
     決める画面を作るときに、足りなければ直す。

### 11.15 段5の判断が要る点への、利用者の答え（2026-12-18）

11.14の「利用者の判断が要る点」の8つを、例と選択肢を添えて、利用者に尋ねた。答えは、どれも、段5の
作りのままで、sourceは変えていない（この文書だけを直した）。決定の一覧（要件8.1の`SHR-DEC`）への
番号付けは、11.13のとおり、親のsessionに任せる。

| 尋ねた点（11.14の番号）                                   | 利用者の答え                                                            | 決定          |
| --------------------------------------------------------- | ----------------------------------------------------------------------- | ------------- |
| 受け取る側は、操作中でも入れるか（1）                     | すぐ入れる。同じaccountの別の端末で、行が動くことがあるのは、受け入れる | `SHR-DEC-079` |
| 入れる、外すのは、申し出の1件だけか（2）                  | 1件だけ（同じスペースのほかのitemは、動かさない）                       | `SHR-DEC-080` |
| 渡す側が、dialogかmenuを開いている間に待つ時間の上限（3） | 上限を付けない（閉じるまで待つ）                                        | `SHR-DEC-081` |
| focus modeで、表示している訪問先のitemが外れたとき（4）   | すぐ次の訪問先へ切り替える。お知らせは、段6で作る                       | `SHR-DEC-082` |
| 同じ日が、2つの書き方で保存されている端末（5）            | 知らせずに待つ（日の統合が済むと、行われる）                            | `SHR-DEC-083` |
| その日の地図を、まだ選んでいない端末（6）                 | 入れる（位置は、hallの順に合うとは限らない）                            | `SHR-DEC-084` |
| 保存に失敗したとき（7）                                   | 知らせずに試し直す（保存が止まったことは、appの今の表示が知らせる）     | `SHR-DEC-085` |
| 入れ直しを、同じhallと優先度の中に限ること（8）           | 今のままにし、段7で、位置を決める画面を作るときに見直す                 | `SHR-DEC-086` |

- 「決定」の列は、2026-12-18に、親のsessionの指示で、段6の作業の中で足した（要件8.1）。

- 選ばれなかった案: 受け取る側も操作中は待つ（1）。同じスペースのitemをまとめて動かす（2）。1分で
  外す、dragと範囲選択の間だけ待つ（3）。focus modeの間は外さない（4）。段6で、待っていることを
  知らせる（5）。地図を選ぶまで入れない（6）。受け渡しの側でも、保存の失敗を知らせる（7）。
  どこへでも置けるようにする（8）。
- 段6へ送ること: 4の答えにより、「自分の実行列から外れた」のお知らせは、focus modeで表示している
  訪問先が切り替わる場合にも、出るようにする（11.14の「段6から後へ送ったもの」のお知らせに含まれる）。
- 段7へ送ること: 8の答えにより、位置を決める画面を作るときに、入れ直しを断る条件が足りるかを見直す。
- 検査: 文書だけの変更なので、`prettier --check`（`.claude/`を除く）と`test:encoding`だけを流した
  （通過）。ほかの検査は、流していない。

### 11.16 段6の記録（2026-12-18）

（この節は、2026-12-18の作業の時点の記録である。同じ日の、利用者の答えで、入口、通知、文の一部が
変わった。変わった点は、11.18にある。）

受け渡しを、利用者が画面から行えるようにした。申し出る入口（「メンバーへ渡す」「この品目を
引き受ける」）、応じる画面（同期のpanelの「受け渡し」の節）、行と地図の印、お知らせ、断る文、
privacyの1文、診断情報の行である。rules（`firebase/firestore.rules`）は、変えていない。共有専用
databaseのversion、outbox（購入の記録だけ）、`ShoppingItem`・XLSX・backupの形も、変えていない。
受託アイテムの数とwindow、位置を決める画面（段7）、限数の引継ぎと「事後通販･頒布可否確認」の「渡す」
（段8）、「残り」の扱い（段9）は、作っていない。あわせて、段3〜5で利用者が決めた点へ、決定の番号を
振った（`SHR-DEC-071`〜`086`。要件8.1。11.12、11.13、11.15の表）。

作ったもの（設計19.4の「段6で作ったもの」に、作りを書いた）:

- 入口: スマートフォン表示の行のmenu（長押し）の「メンバーへ渡す」（1件）、複数選択のbarの「メンバーへ渡す」（「編集」
  mode。1件以上）、ほかのmemberの実行列の印を押して開く表示の「この品目を引き受ける」。
- 相手を選ぶdialog（memberごとと「誰でも」。「未確認」の印）。期限と文の入力は、無い。
- 同期のpanelの「受け渡し」の節（受ける、応じる、断る、取り消す）。同期のiconの印（「渡」）。
- 行の印（「受渡」。3種類を、形と文字で見分ける）と、地図のcellの印（右下の隅のひし形）。候補列の
  filterの例外（自分宛ての申し出のitemは、隠さない）。
- お知らせ（届いた、受けられた、断られた、取り消された、実行リストへ入った、実行リストから外れた）と、
  appの通知（届いた、入った、外れたの3つ。eventを開いている間に起きたとき、1回）。
- 断る文（つながっていない、先に受けた人がいる、など。下の一覧）。診断情報の「受け渡し」の行。
- privacyの文面（共有を始める前と、参加する前）への1文（`SHR-DEC-061`）。

変えたfile:

- 新しいsource: `src/features/sharing/domain/handoffTexts.ts`、`domain/handoffMarks.ts`、
  `hooks/handoffGiveRequest.ts`、`components/SharingHandoffMark.tsx`、`SharingHandoffSection.tsx`、
  `SharingHandoffGiveDialog.tsx`、`SharingHandoffTake.tsx`。
- 変えたsource（共有）: `domain/handoffs.ts`（断られた操作の数、応じられる人の判定、文の「品目」）、
  `domain/serverErrors.ts`（文の「品目」）、`domain/syncState.ts`（お知らせの印、sessionの口）、
  `domain/diagnostics.ts`、`data/sharingHandoffSync.ts`（お知らせ、断られた操作の数）、
  `data/sharingSync.ts`（itemの呼び方、itemがある日）、`bridge/sharingBridge.ts`（申し出る、応じるの
  口）、`hooks/useSharingBridgeState.ts`（印、filterの例外、地図へ渡す値）、
  `components/SharingSyncIndicator.tsx`、`SharingPlacementMark.tsx`、`privacyTexts.ts`。
- 変えたsource（共有の外）: `src/components/ShoppingItemCard.tsx`（行の印と、2つのmenuの入口）、
  `src/features/app-shell/components/AppHeaderShell.tsx`と`AppOverlayLayer.tsx`（複数選択のbarの
  button）、`src/components/map/MapCanvas.tsx`と`src/features/map/canvas/cellMemberPlacements.ts`
  （cellの印）、`src/app/ports/MemberPlacementPort.ts`（地図へ渡す値）、`src/App.tsx`（通知の口へ
  渡す1行）。どれも、共有を有効にしたbuildの、共有中のeventでだけ働く。
- 設定: `config/architecture-policy.json`（起動経路の例外へ、行の印`SharingHandoffMark.tsx`を足した。
  `SharingPlacementMark.tsx`を足したときと同じ形。設計4章）。
- 試験: 下の「足した試験」。試験の支え（`src/test/sharingFixtures.ts`）に、新しい口の既定の答えを
  足した。
- 文書: 要件（冒頭、4.15、8.1）、設計（4章、16章、16.1、19.4）、検証計画（6.2f）、trace matrix
  （17章、18章）、この文書（11章の冒頭、11.1、11.3、11.12、11.13、11.15、11.16）。

足した試験（内容は、検証計画6.2fの「段6で作った試験」）:

- unit: `domain/handoffTexts.test.ts`（15件）、`data/sharingSync.handoffNotices.test.ts`（9件）、
  `features/map/canvas/cellHandoffMarks.test.ts`（8件）。足した分: `components/privacyTexts.test.ts`
  （1件）、`domain/diagnostics.test.ts`（1件）、`bridge/sharingBridge.test.ts`（1件）。
- integration: `components/SharingHandoffs.integration.test.tsx`（36件。axeの検査3件を含む）、
  `src/components/map/MapCanvas.handoffMarks.integration.test.tsx`（4件）。
- browser（emulatorと、実際のrules）: `tests/sharing-browser/sharing-handoff-screens.spec.ts`（3件。
  2つのbrowserが2件、3つのbrowserが1件）。渡す→断る、渡す→受ける、「誰でも」→取り消し、引き受ける→
  応じる、つながっていない間の拒否、再読み込みの後の表示、相手の退出、幅375px、「誰でも」を2人が
  同時に受ける競合。
- 今ある試験は、弱めていない。直したのは、新しい値に合わせた`diagnostics.test.ts`の1件だけである。

画面の文の一覧（どれも、実装した者の案である。この時点では、利用者の確認を待っていた。その後の用語と「任せる」の変更と、確定は、11.18、11.19、11.21。定数は
`domain/handoffTexts.ts`、`domain/handoffMarks.ts`にある。「〜」は、nickname、「…」は、itemの呼び方
（サークル名 / タイトル）である）:

- 入口と印
  - 入口の名前: 「メンバーへ渡す」（スマートフォン表示の行のmenu、複数選択のbar）。「この品目を引き受ける」（buttonの
    名前は、「〜さんから、この品目を引き受ける」）。
  - 行の印: 「受渡」（自分宛ては「受渡!」）。印の名前は、「あなた宛ての、受け渡しの申し出が
    あります」「あなたが、受け渡しを申し出ています」「ほかのメンバーどうしの、受け渡しの申し出が
    あります」。
  - 同期のiconの印: 「渡」。iconの名前へ足す文は、「あなた宛ての、受け渡しの申し出があります」。
- 相手を選ぶdialog
  - 題: 「品目をメンバーへ渡す」。
  - 「渡す相手を選んでください。相手が受けると、相手の実行リストへ入り、あなたの実行リストから
    外れます。相手が受けるまで、あなたの実行リストは変わりません。」
  - 「渡す品目（N件）」「渡す相手」「〜さん」「未確認」「誰でも（最初に受けた1人）」「申し出る」
    「やめる」「閉じる」。
  - 「「未確認」は、15分以上、アプリを開いていることを確かめられていない人です。選ぶことは
    できます。」
  - 「選んだうちN件は、あなたの実行リスト（共有している日）に入っていないため、渡せません。」
  - 「選んだ品目に、あなたの実行リスト（共有している日）に入っているものがありません。」
  - 「ほかのメンバーがいないため、渡す相手がいません。」
  - 「N件の申し出を送りました。相手が受けると、あなたの実行リストから外れます。」
  - 「N件は、申し出を送れませんでした。」（続けて、「「…」：理由」を1行ずつ）
  - 「注意：」（続けて、下の節の、つながっていないときの文）
- 「この品目を引き受ける」の表示
  - 「〜さんへ、引き受けると申し出ました。この品目は、あなたの実行リストへ入ります。〜さんが
    応じると、〜さんの実行リストから外れます。」
  - 「引き受けると申し出ています（相手の返事を待っています。共有の状態のパネルで取り消せます）。」
  - 「〜さんから、この品目を渡したいという申し出が届いています（共有の状態のパネルで
    受けられます）。」
  - 「この品目には、ほかの人への受け渡しの申し出があります。」
- 同期のpanelの「受け渡し」の節
  - 見出し: 「受け渡し」「あなたへの申し出（N件）」「あなたが出した申し出（N件）」。
  - button: 「受ける」「応じる」（引き受ける申し出に応じるとき）「断る」「取り消す」。
  - 「受け渡しの申し出は、ありません。渡すには、実行リストの品目を選んで「メンバーへ渡す」を
    押します。引き受けるには、ほかの人の実行リストにある品目の四角い印を押します。」
  - 「〜さんが、「…」を、あなたに渡したいと申し出ています。」
  - 「〜さんが、「…」を、誰かに渡したいと申し出ています（最初に受けた1人へ渡ります）。」
  - 「〜さんが、「…」を引き受けると申し出ています。応じると、あなたの実行リストから外れます
    （〜さんの実行リストには、もう入っています）。」
  - 「「…」を、〜さんへ渡すと申し出ています。」「「…」を、誰かへ渡すと申し出ています。」
    「「…」を、〜さんから引き受けると申し出ています。」
  - 「サーバーとつながっていないため、最後に受け取った内容を表示しています。つながるまで、
    申し出る・受ける・断る・取り消すことはできません。」
  - 「できませんでした：」（続けて、理由）。
- お知らせ（panelに並ぶ。＊は、appの通知でも1回出る）
  - ＊「〜さんから、「…」を渡したいという申し出が届きました。」
  - ＊「〜さんから、「…」を誰かに渡したいという申し出が届きました。」
  - ＊「〜さんから、「…」を引き受けるという申し出が届きました。」
  - 「〜さんが、「…」を受けました。」「〜さんが、「…」を引き受ける申し出に応じました。」
  - 「〜さんが、「…」の受け渡しを断りました。」
  - 「〜さんが、「…」の受け渡しの申し出を取り消しました。」
  - ＊「受け渡しにより、「…」をあなたの実行リストへ入れました。」
  - ＊「「…」を渡したので、あなたの実行リストから外しました。」
- 断る文
  - 「サーバーとつながっていないため、いまは受け渡しの操作ができません。つながってから、
    もう一度お試しください。」
  - 「先に受けた人がいます。」「この申し出は、取り消されています。」「この申し出は、すでに断られて
    います。」
  - 「この品目には、まだ返事のない受け渡しの申し出があります。その申し出が決まるか、取り消されて
    から、もう一度お試しください。」
  - 「この品目には、ルームにいない人との受け渡しの申し出が残っているため、いまは新しく
    申し出られません。」
  - 「この品目は、〜さんへ受け渡し済みです。〜さんが用を済ませるまで、もう一度渡すことは
    できません（自分の実行リストへ入れることは、できます）。」
  - 名前を出せない相手は、「ほかのメンバー」と書く。
- 段4の4つの文（11.11の「画面の文」。`SHR-DEC-076`。上の文で言い表せないときに出る。前の2つは、
  この段で、「アイテム」を「品目」に直した）
  - `handoff_already_settled`の既定の文: 「この受け渡しは、すでに決まっています（ほかの人が先に
    受けた、取り消された、断られた、または、まだ終わっていない受け渡しがあります）。」
  - `handoff_target_gone`の既定の文: 「受け渡しの相手、品目、または申し出が、見つかりません
    （退出した、削除された、などの場合です）。」
  - 申し出る前に断る文: 「この日は、共有している日ごとの設定に無いため、受け渡しできません。」
  - 申し出る前に断る文: 「この品目が、渡す人の実行リストに入っていることを、確かめられません
    でした。」
- privacy（共有を始める前と、参加する前）
  - 「品目の受け渡しの申し出（誰が、どの品目を、誰へ渡そうとしているか、誰から引き受けようと
    しているか）は、参加者全員に見えます。」
- 診断情報（利用者が開いたときだけ出る）
  - 「受け渡し: live / 自分宛て N件 / 自分から N件 / 受託 N件 / 断られた操作:
    handoff_already_settled N, handoff_target_gone N」。受け渡しを扱っていないroomは、
    「受け渡し: -」。

用語の食い違い（新しい文は、「品目」「実行リスト」「メンバー」と書いた。次の今ある文は、変えて
いない。そろえるかどうかは、利用者が決める）:

- 「アイテム」と書いている今ある文: privacyの「実行リストに入れたアイテムは、同じルームのメンバーの
  画面に印として表示されます。」（`SHR-DEC-034`で決まった文。新しい1文の、すぐ前の行に出る）。
  候補列のfilterの説明「他の人の実行リストにあるアイテムを隠す」。listの見出し「実行リストアイテム」
  「候補アイテム」と、その説明。複数選択のbarの「選択したアイテムを実行列に移動」「選択したアイテムを
  実行列から戻す」（新しいbuttonは、この隣に出る）。「新規アイテム追加」。機能の名前の「アイテム更新」。
  設計と要件の「受託アイテム」（段7で画面に出る名前）。
- 「実行列」と書いている今ある文: 複数選択のbarの上の2つと、「⇦実行列へ」「⇨候補へ」。privacyの
  「回る順番（実行列の並びと、ホールを回る順番）」。新しい文と、印の今ある文（「〜さんの実行リストに
  入っています」）は、「実行リスト」である。
- 「参加者」と「メンバー」: privacyの文面と、段3の文は、「参加者」「共有を作成した人」と書く。印の
  今ある文（「同じルームのメンバー」）と、新しい文（「メンバーへ渡す」「ほかのメンバー」）は、
  「メンバー」と書く。新しいprivacyの1文は、周りに合わせて「参加者全員」とした。
- 「ルーム」と「共有」: 新しい断る文の1つ（「ルームにいない人との…」）は、「ルーム」と書いた。
  段3の文は、「共有」と書く。
- 設計19.4は、入口を「このアイテムを引き受ける」と書いていた。画面は、「この品目を引き受ける」に
  した（設計の表は、作る前の書き方のままである）。

指示の要点と、文書の食い違い（文書を優先した）:

- 親のsessionの要点は、行の印だけを挙げていた。設計19.4と`SHR-HAND-011`は、地図のcellの印と、
  候補列のfilterの例外も、段6に含める。`SHR-HAND-017`（相手の一覧の「未確認」）も、段6である
  （trace matrix）。3つとも、作った。
- 要点は、お知らせを5つ挙げていた。「実行リストへ入れた」のお知らせは、挙がっていないが、足した
  （下の「利用者の判断が要る点」の3）。

確かめたこと（keyboard、focus、狭い画面、色）:

- keyboard: 複数選択のbarのbutton、dialogのradioとbutton、panelの節のbutton、印を押して開く表示の
  buttonは、どれも、今あるbuttonと同じ並びで、Tabで届く（integrationは、名前と役割で操作している）。
  行のmenuの入口は、長押しでしか開かないmenuの中にあり、keyboardでは届かない（今あるmenuと同じ。
  keyboardでは、複数選択のbarから渡す）。
- 今あるmenuを壊さないこと: はじめ、PC表示の行のmenuにも入口を足したが、共有の画面の試験
  （`sharing-member-add.spec.ts`の、幅375pxの試験）が、「編集」を押せずに失敗した。PC表示のmenuは、
  行の枠の中に「編集」と「削除」がちょうど収まる高さで、buttonを足すと「編集」が枠の外へ出る。
  PC表示のmenuからは、入口を外した（試験は、変えていない）。スマートフォン表示のmenuは、画面の
  中央に出て、buttonが折り返すので、同じことは起きない。
- focus: dialogを閉じると、開いた入口へ戻る（入口が消えていれば、同期のicon）。「引き受ける」の後は、
  結果の文へ移る。行が別の列へ移って表示が消えたときは、移った先の行の印へ移る。処理中のbuttonは、
  `disabled`にしない（focusを失わない）。integrationと、2つのbrowserの試験で確かめた。
- 狭い画面（幅375px）: 相手を選ぶdialogと、panelの節が、横にはみ出さない（2つのbrowserの試験と、
  撮った画面を目で見た）。行の印を、スマートフォン用の行の形で見ることは、していない。この確認は、
  PC幅で開いた画面を、途中で375pxへ縮めて行っていたので、appは「PC表示」のままだった。
  スマートフォン表示での確認は、後で行った（11.17）。
- 色だけに頼らない表示: 行の印は、文字（「受渡」「!」）と枠の形（塗り、実線、破線）、cellの印は、
  形（塗り、枠、破線）、iconの印は、文字（「渡」）、「未確認」は、文字と破線の枠で示す。
- screen reader、200% zoom、Androidでのkeyboardは、確かめていない（`AGENTS.md`により、対象外）。

利用者の判断が要る点:

1. 「メンバーへ渡す」の入口の場所。スマートフォン表示の行のmenu（長押し）と、複数選択のbar
   （「編集」mode）に置いた。barが出ないmode（「実行」など）では、スマートフォン表示の行のmenu
   からだけ渡せる。PC表示では、「編集」modeのbarからだけ渡せる（PC表示の行のmenuには、足せ
   なかった。上の「今あるmenuを壊さないこと」）。行に、常に見えるbuttonは、足していない（行の幅を
   使うため）。PC表示の「実行」modeにも入口が要るなら、置き場所を決める必要がある。
2. appの通知の見た目。今ある、画面の上の短い表示（緑。約2秒）を使った。今ある表示には、成功（緑）と
   失敗（赤）の2種類しか無く、「お知らせ」の色は無い。
3. 「実行リストへ入れた」のお知らせを足したこと。「引き受ける」を押すと、行が候補列から実行列へ
   移り、押した印の表示（結果の文を出していた）が、一緒に消える。結果が分かるように、お知らせと
   通知を足した。「受ける」を押した人にも、同じお知らせが出る（自分で押した直後なので、要らないと
   感じるかもしれない）。
4. 相手が受けた、断った、取り消した、のお知らせは、panelに並べるだけで、appの通知では出さない
   （渡した人には、同時に「外しました」の通知が出るため。断られたときは、通知が出ない）。
5. 相手がroomからいなくなった後、そのitemを、もう一度申し出られないこと。申し出の文書は、serverに
   残り（消すのは、段10）、端末は、いない人の申し出を表示しないので、取り消せない。新しい申し出は、
   「ルームにいない人との受け渡しの申し出が残っているため…」と断られる。段10までの間の、この動きで
   よいか（hostは、serverの文書を消せるが、消す画面は無い）。
6. 「引き受ける」の申し出に応じるbuttonの名前を、「受ける」でなく「応じる」としたこと。
7. 地図のcellの印の形（右下の隅のひし形）と、行の印の文字（「受渡」）、iconの印の文字（「渡」）。
8. 診断情報に、断られた操作の回数を出すこと（tabを開いている間の回数。保存しない）。
9. 用語をそろえるかどうか（上の「用語の食い違い」）。
10. 決定の番号の振り方（1点に1つ。11.13の8点目には、振っていない）。

段7へ送ったもの:

- 受託アイテムの数（同期のicon）、panelの「受託アイテム」の印、受託アイテムのwindow、位置を決める
  画面。入れ直しを、同じhallと優先度の中に限ることの見直し（`SHR-DEC-086`）。
- 同期のiconに、印が3つ（右上の未読、左下の「渡」、今ある数字）出る。受託アイテムの数を足す場所と、
  狭いheaderでの収まりは、段7で、実物で確かめる（設計19.10）。
- 受託アイテムのwindowの「別のメンバーへ渡す」は、この段のdialog（`requestHandoffGive`）を使える。

段10へ送ったもの: 退出、remove、終了で、申し出の文書を消すこと（上の5は、それまでの間の動き）。
読み書き回数の実測。

検査と結果（2026-12-18。この作業ツリーで、最後の変更の後に流したもの。共有の試験は、emulatorで流した）:

| 検査                                     | 結果                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------- |
| `npm run typecheck`                      | 通過                                                                       |
| `npm run lint`                           | 通過（warning 0件）                                                        |
| `npm run format:check`                   | `.claude/`を除いた同じ指定（`npx prettier --check … "!.claude/**"`）で通過 |
| `npm run test:encoding`                  | 通過（1,487 file。BOMなし、U+FFFDなし）                                    |
| `npm run verify:architecture`            | 通過（下の「途中で分かったこと」の1）                                      |
| `npm run verify:test-project-membership` | 通過（419 file。unit 304、integration 104、worker 11）                     |
| `npm run test:unit`                      | 4,556件通過、70件skip（skipは、emulatorが要る試験。段5は4,521件）          |
| `npm run test:integration`               | 1,808件通過、88件skip（段5は1,768件）                                      |
| `npm run test:worker`                    | 309件通過                                                                  |
| `npm run test:sharing-rules`             | 358件通過（rulesは、変えていない）                                         |
| `npm run test:sharing-client`            | 70件通過                                                                   |
| `npm run test:sharing-browser`           | 34件通過（段5は31件。下の「途中で分かったこと」の2）                       |
| `npm run test:a11y`                      | 下の「commitの後に流した検査」                                             |
| `npm run test:browser:functional`        | 下の「commitの後に流した検査」                                             |

- 流していない検査: 性能の測定（`test:browser:short`、`test:browser:completion`）。**性能未確認**で
  ある（利用者が、測らないと決めている。`SHR-DEC-056`）。行へ印を1つ足し、複数選択のbarへbuttonを
  1つ足したが、どちらも、共有を有効にしたbuildの、共有中のeventでだけ描く。`quality`、
  `quality:local`、実際のaccountとtest用project、Androidの実機も、流していない。
- push、PR、merge、deploy、`sharingConfig/runtime`の書き換えは、行っていない。

途中で分かったこと（検査が見つけて、直したもの）:

1. `verify:architecture`が、行の印（`SharingHandoffMark.tsx`）を、起動経路から届く共有の画面として
   止めた。今までの2つの印と同じ形で、例外の一覧へ足した。あわせて、dialogを開く依頼の置き場を、
   `components/`から`hooks/`へ移した（起動経路に入る小さなmoduleは、`hooks/`に置く、今までの
   分け方に合わせた）。
2. `test:sharing-browser`の、今ある試験（`sharing-member-add.spec.ts`の、幅375pxの試験）が、行の
   menuの「編集」を押せずに失敗した。PC表示の行のmenuへ足した「メンバーへ渡す」が、「編集」を行の
   枠の外へ押し出していた。PC表示のmenuから入口を外して、通った（試験は、変えていない。上の
   「今あるmenuを壊さないこと」）。
3. 「引き受ける」を押した後、行が候補列から実行列へ移り、押した印の表示（結果の文）が消えて、
   focusも失われていた（2つのbrowserの試験で分かった）。「実行リストへ入れた」のお知らせと、
   移った先の印へfocusを渡す作りを足した。

commitの後に流した検査（2026-12-18。変更をcommitした後（`c4f230c`）の、cleanな作業ツリーで流した）:

| 検査                              | 結果                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------- |
| `npm run test:a11y`               | 2件通過（共有を無効にしたbuild。受け渡しの画面は、出ない）                   |
| `npm run test:browser:functional` | 628件通過、54件skip（4並列。段5と同じ件数。共有を無効にしたbuildでの、回帰） |

- 受け渡しの画面のaxeの検査は、integration（`SharingHandoffs.integration.test.tsx`の3件）で行った。
  共有を有効にしたbuildでの、画面全体のaxeの検査は、行っていない。

### 11.17 段6の後の確認：スマートフォン表示での狭い画面（2026-12-18）

利用者が、段6の画面の画像（幅375pxの「実行」mode）を見て、footerの表示とbuttonが縦に並んで、画面を
狭くしている、今までの形（「スペース一覧」は「ナビ」）へ戻してほしい、と指摘した。

- 原因: 製品の変更ではない。appは、起動したときの画面の幅で、表示の形を決める（768px未満なら
  「スマートフォン表示」、それ以外は「PC表示」。`src/app/state/useAppUiState.ts`。設定で切り替え
  られる）。段6の試験と画像は、幅1280pxで開いた画面を、途中で375pxへ縮めていたので、「PC表示」の
  ままだった。PC表示のfooter（`SummaryBar.tsx`）は、幅640px未満で、表示とbuttonを縦に並べる
  （2026-08からの作り。2026-12-16に、同期のiconの空きが、1つ加わった）。
- 幅375pxで開き直した画面（スマートフォン表示）では、footerは、今までどおり1行である（左に
  「N / N 件購入済み」と「残りの合計」、右に「ナビ」と、同期のicon）。製品のcodeは、変えていない。
- 段6の「狭い画面」の確認が、実際のスマートフォンの表示を見ていなかったので、試験を直した
  （`tests/sharing-browser/sharing-handoff-screens.spec.ts`の2件目）。画面を幅375pxで読み込み直して
  から確かめる。足した確認は、次のとおり。
  - 複数選択のbar（スマートフォン表示では、画面の下に出る。`AppOverlayLayer.tsx`）の「メンバーへ
    渡す」が、幅の中にあること。そこから開いたdialogが、幅の中にあること（今までの確認を、
    スマートフォン表示で行う）。
  - 「実行」modeのfooterの、スペース一覧のbuttonが「ナビ」で、同期のiconが、その右に、同じ行で
    並び、幅の中にあること。
  - 同期のpanel（つながっていないときの表示を含む）が、幅の中にあり、横にはみ出さないこと。
    つながり直した後の「受ける」も、スマートフォン表示で行う。
- 画像で見たもの（試験の確認ではない）: スマートフォン表示の行の長押しmenuに、「メンバーへ渡す」が
  出て、buttonが2行に折り返して収まること。「実行」modeは、自分の実行列のitemだけを示すので、
  「渡したい」という自分宛ての申し出の行の印は、そのitemが自分の実行列に無ければ、「編集」modeの
  候補列でだけ見える（同期のiconの「渡」と、panelの一覧は、どのmodeでも出る）。
- 検査: 直した試験のfileを、emulatorで流して、3件通過。`tsc`、`eslint`（このfile）、`prettier`、
  `test:encoding`は、通過。製品のcodeを変えていないので、ほかの検査は、流し直していない。
- PC表示のまま、幅640px未満で使うとき（スマートフォンで、設定を「PC表示」にしたとき、PCで、
  windowを細くしたとき）のfooterは、今も縦に並ぶ。共有中は、同期のiconの分、1段増える。
  ここも1行にするかどうかを、利用者へ尋ねた。答え（2026-12-18）: **今のままにする**（PC表示の
  footerは、変えない）。決定の番号は、このときは振らず、同じ日に`SHR-DEC-087`を振った（11.18）。

### 11.18 段6の判断が要る点への、利用者の答え（2026-12-18）

11.16の「利用者の判断が要る点」の10点を、例と選択肢を添えて、利用者に尋ねた。答えのうち6点は、作りを
変えるもので、同じ日に、sourceと試験を直した。rules（`firebase/firestore.rules`）は、変えていない。
共有専用databaseのversion、outbox、`ShoppingItem`・XLSX・backupの形も、変えていない。決定の番号は、
10の答えにより、このsessionで、続きの番号を振った（11.17のfooterの決定を含む。要件8.1）。

| 尋ねた点（11.16の番号）                         | 利用者の答え                                                                                | 決定          | 作り     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------- | -------- |
| PC表示のまま、細い幅で使うときのfooter（11.17） | 今のままにする                                                                              | `SHR-DEC-087` | 変えない |
| 渡す入口の場所（1）                             | PC表示の行の長押しmenuを、スマートフォン表示と同じ、画面の中央に出る形へ作り替えて、足す    | `SHR-DEC-088` | 変えた   |
| appの通知の見た目（2）                          | 受け渡しのお知らせ用に、成功（緑）とも失敗（赤）とも違う色を作り、約5秒出す。色は、紫にする | `SHR-DEC-089` | 変えた   |
| 「実行リストへ入れました」のお知らせ（3）       | 今のままにする（「引き受ける」でも、「受ける」でも出す）                                    | `SHR-DEC-090` | 変えない |
| 相手の返事の知らせ方（4）                       | 断られたときは、appの通知も出す。受けられた、取り消されたは、今のまま（panelに並べるだけ）  | `SHR-DEC-091` | 変えた   |
| 相手がroomからいなくなったitem（5）             | 残った側の端末が、自動で片付ける（rulesを変える必要があれば、止めて報告する、という条件で） | `SHR-DEC-092` | 変えた   |
| 引き受ける申し出に応じるbuttonの名前（6）       | 「任せる」にする（説明の文の「応じると」も、「任せると」にする）                            | `SHR-DEC-093` | 変えた   |
| 印の形と文字（7）                               | 今のままにする（行は「受渡」、iconは「渡」、地図はひし形）                                  | `SHR-DEC-094` | 変えない |
| 診断情報に、断られた操作の回数を出すこと（8）   | 今のまま出す                                                                                | `SHR-DEC-095` | 変えない |
| 用語をそろえるか（9）                           | 受け渡しの文を、「アイテム」へ戻す（「実行リスト」「メンバー」は、そのまま）                | `SHR-DEC-096` | 変えた   |
| 決定の番号の振り方（10）                        | 1点に1つのまま、今回の決定にも、このsessionで続きの番号を振る                               | `SHR-DEC-097` | 文書だけ |

選ばれなかった案: 今のまま（「編集」modeのbarからだけ）、行に、常に見えるbuttonを足す（1）。今のまま
（緑、約2秒）、色は緑のままで長くする（2）。「引き受ける」のときだけ出す（3）。今のまま、3つとも
通知を出す（4）。今のまま段10を待つ（5）。「応じる」のまま、「渡す」、「受ける」にそろえる（6）。
地図の印を見てから決める、行の印を1文字にする（7）。回数は出さない（8）。共有の文を「品目」に
そろえる、今のまま、app全体を「品目」にする（9）。今回の分は親のsessionに任せる、段ごとに1つへ
まとめ直す（10）。

答えに伴って変えたもの:

- 入口（1。`SHR-DEC-088`）: PC表示の行の長押しmenuを、行の中に縦に並べる形から、スマートフォン表示と
  同じ形（`document.body`へ描き、画面の中央に、どのitemのmenuかを示す見出しと、横に並んだbutton）へ
  変えた（`src/components/ShoppingItemCard.tsx`。2つの表示で、同じ1つのmenuを使う）。「編集」「削除」は、
  今までどおり出る。「保護設定」のbuttonは、行に切り替えの無いスマートフォン表示にだけ出す（PC表示は、
  今までどおり、行の切り替えで変える）。共有中で、そのitemが自分の実行列（共有している日）にあるとき、
  「メンバーへ渡す」が出る。これは、今ある画面の出方を変える変更で、利用者が、それを知ったうえで
  選んだ。menuを開く操作（0.5秒の長押し）、閉じる操作（外を押す）は、変えていない。
- 通知（2。`SHR-DEC-089`）: appの通知に、3つ目の種類（`notice`。紫。`bg-purple-700`）を足し、
  受け渡しのお知らせ（`SharingSyncIndicator`の`onAnnounce`）だけを、この種類で出す。出しておく時間は、
  5秒（成功と失敗は、今までどおり2秒）。`src/app/state/appOverlayState.ts`の`AppToastTone`、
  `APP_TOAST_MS`、`APP_TOAST_NOTICE_MS`。同期が止まったときの通知（赤）と、ほかの画面の通知は、
  変えていない。文は、今までどおり、通知そのものに出るので、色だけで伝えてはいない。
- 断られたときの通知（4。`SHR-DEC-091`）: `handoffNoticesBetween`の「断りました」を、appの通知でも
  1回出すようにした。受けられたとき（同時に「外しました」の通知が出る）と、取り消されたときは、
  panelに並べるだけのまま。
- 相手がいなくなった申し出（5。`SHR-DEC-092`）: 新しい申し出の妨げになる申し出（`open`と、片付いて
  いない`accepted`）で、自分が当事者、かつ、相手がroomのmemberでないものを、残った側の端末が、serverから
  消す（`domain/handoffs.ts`の`departedHandoffIds`、`data/sharingHandoffSync.ts`）。消した後は、その
  itemを、もう一度申し出られる。
  - rulesは、変えていない。申し出の削除は、今のrulesで、roomのmemberである当事者に許されている
    （`allow delete`の「Tidying up when a member leaves or is removed」。段1で作ったもの）。
  - すぐには消さない。memberの一覧と、申し出の一覧は、別々に届くので、参加したばかりの人の申し出が、
    その人のmember文書より先に届くことがある。「相手がmemberでない」状態が、同じ接続の中で10秒
    （`HANDOFF_GONE_WAIT_MS`）続いたときだけ消す。接続が切れたら、数え直す。
  - 消すのは、当事者の端末だけである。当事者が1人も残っていない申し出（いなくなった人が「誰でも」へ
    出した申し出、いなくなった2人の間の申し出）は、残る（誰の妨げにもならない。hostは消せるが、
    その処理は足していない）。退出、remove、終了の書込の中で消すこと（`SHR-HAND-016`）は、今までどおり
    段10で作る。段10ができた後は、この処理は、消し残りの後始末になる。
  - 消すまでの間（10秒ほど）に申し出ると、今までどおり断られる。文を、「このアイテムには、ルームに
    いない人との受け渡しの申し出が残っています。自動で片付けますので、少し待ってから、もう一度
    お試しください。」に改めた。
- 「任せる」（6。`SHR-DEC-093`）: buttonの名前（`HANDOFF_ACCEPT_TAKE_LABEL`）と、一覧の行の文（「…
  任せると、あなたの実行リストから外れます…」）、引き受けると申し出た人への文（「…Aさんが任せると、
  Aさんの実行リストから外れます。」）を直した。応じられたことのお知らせは、「Aさんが、「…」を引き受ける
  申し出に応じました。」から、「Aさんが、「…」をあなたに任せました。」に改めた（この1文は、実装した者の
  案で、利用者には、buttonと説明の文を直すことだけを尋ねた）。
- 用語（9。`SHR-DEC-096`）: 受け渡しの文の「品目」を、「アイテム」に直した。`domain/handoffTexts.ts`の
  12の文（「アイテムをメンバーへ渡す」「このアイテムを引き受ける」など）、`domain/handoffs.ts`の1文
  （「このアイテムが、渡す人の実行リストに…」）、`domain/serverErrors.ts`の1文（「受け渡しの相手、
  アイテム、または申し出が…」）、`components/privacyTexts.ts`の1文（「アイテムの受け渡しの申し出…」。
  `SHR-DEC-061`の文）。11.16の「画面の文の一覧」と「用語の食い違い」は、その時点の記録で、「品目」と
  あるところは、今は「アイテム」である。

尋ねたときに、伝えきれていなかった点（利用者の確認が要る）:

- 9で、「前からある文には『アイテム』『実行列』が残っている」と説明したが、共有機能の、受け渡し
  より前からある文の多く（共有を始める前と参加する前の説明、memberによる追加の説明と断る文、
  「要確認」の文など）は、「品目」と書いてある（`SHR-DEC-071`で、用語（品目、共有、参加者）を
  確かめて確定した文を含む）。今回は、答えのとおり、受け渡しの文だけを「アイテム」にした。その結果、
  共有の説明の中に、「品目を1件ずつ追加でき…」と「アイテムの受け渡しの申し出…」が並ぶ。共有の
  ほかの文も「アイテム」にそろえるかどうかは、決めていない（同じ日に、利用者が「そろえる」と答えた。
  11.19、`SHR-DEC-098`）。

確かめたこと（要件8.3、8.4、`AGENTS.md`）:

- 読み上げ用の領域（`role="status"`、`aria-live`）は、足していない。menuのbuttonの名前、dialogの名前は、
  今までどおり付いている。
- PC表示の長押しmenuは、今までどおり、keyboardでは開けない（keyboardで渡す入口は、複数選択のbar）。
- 性能の試験群（`shopping`、`range`、`drag`、`transfer`）が測る操作は、行のmenuを開かない。行のDOMは、
  menuを開いていない間、変わらない。性能は測っていない（**性能未確認**）。
- 共有していないevent、共有を無効にしたbuildでも、PC表示の長押しmenuの出方は変わる（1の答えによる）。
  「メンバーへ渡す」と、紫の通知は、出ない。

検査と結果（2026-12-18。この作業ツリーで、最後の変更の後に流したもの。共有の試験は、emulatorで流した）:

| 検査                                     | 結果                             |
| ---------------------------------------- | -------------------------------- |
| `npm run typecheck`                      | 通過                             |
| `npm run lint`                           | 通過（warning 0件）              |
| `prettier --check`（`.claude/`を除く）   | 通過                             |
| `npm run test:encoding`                  | 通過（1,487 files）              |
| `npm run verify:architecture`            | 通過                             |
| `npm run verify:test-project-membership` | 通過（419 files）                |
| `npm run test:unit`                      | 4,565件通過、70件skip（9件増）   |
| `npm run test:integration`               | 1,812件通過、88件skip（4件増）   |
| `npm run test:worker`                    | 309件通過                        |
| `npm run test:sharing-rules`             | 358件通過（rulesは変えていない） |
| `npm run test:sharing-client`            | 70件通過                         |
| `npm run test:sharing-browser`           | 34件通過（件数は同じ）           |

- 途中で、足した画面の試験の1行が、期待の書き方の誤りで失敗した（buttonの文字は「任せる（itemの名前）」
  で、「任せる」だけと比べていた）。試験の期待を、先頭の一致に直した。製品の不具合ではない。
- 性能は、測っていない（**性能未確認**）。`quality`、実際のaccount、Androidの実機も、流していない。
- push、PR、merge、deploy、`sharingConfig/runtime`の書き換えは、行っていない。

commitの後に流した検査（2026-12-18。commit `5aaadff`の、cleanな作業ツリーで。共有を無効にしたbuild）:

| 検査                              | 結果                |
| --------------------------------- | ------------------- |
| `npm run test:a11y`               | 2件通過             |
| `npm run test:browser:functional` | 628件通過、54件skip |

- PC表示の行の長押しmenuを開く、今ある画面の試験（`tests/browser/`の、「編集」「削除」を押す試験）は、
  変えずに通った。
- 1回目は、製品とも試験とも関係のない理由で止まった。画面の画像を置いた未追跡のfolder
  （`artifacts/ui-shots-stage6*`）のために、release buildが「source dirty」と判定し、buildの確認
  （`verify-release-a-build.mjs`）が止めた。このfolderを、手元だけの除外（`.git/info/exclude`。commit
  されない）へ足して、流し直した。

### 11.19 共有の画面の文の「品目」を「アイテム」にそろえる（2026-12-18）

11.18の「伝えきれていなかった点」を報告で伝え、共有の、受け渡しより前からある「品目」の文も
「アイテム」にそろえるかを尋ねた。利用者の答えは、「そろえる」である。決定の番号は、`SHR-DEC-097`の
とおり、続きの`SHR-DEC-098`を振った（要件8.1）。

変えたもの:

- 共有機能（`src/features/sharing/`）の、画面に出る文の「品目」を、すべて「アイテム」に直した。
  13 files、63か所である。ほかの言い回しは、変えていない（`SHR-DEC-071`で確定した文も、この語だけを
  改めた）。
  - 共有を始める前と、参加する前の文面（`components/privacyTexts.ts`）。
  - 共有を始めるdialogと、参加のdialog、取り込みの画面（`CreateRoomDialog.tsx`、`JoinRoomDialog.tsx`。
    件数の見出しの「品目」も、「アイテム」になった）。
  - roomの画面と、同期のpanel（`RoomDetail.tsx`、`SharingPanel.tsx`、`SharingSyncAttention.tsx`、
    `SharingRouteViewButton.tsx`、`SharingDiagnosticsSection.tsx`）。
  - 変更を断る理由と、お知らせ、止めた理由の文（`domain/itemChangeGuard.ts`、`domain/shareability.ts`、
    `domain/syncState.ts`、`data/roomService.ts`、`data/sharingSync.ts`）。
- 試験の中の、画面の文を写した行（40行）を、同じく改めた。作り物のdata（itemのID、表の名前）と、
  説明のcommentは、変えていない。試験を2件足した（検証計画6.2f）。
- 設計16.1の文面の写し、設計の2か所の引用、要件4.15と8.1、対応表を、改めた。

変えていないもの:

- 共有機能の外の、appの文。appの文には、もともと「アイテム」と「品目」の両方がある（画面に出る文と
  commentを合わせて、共有機能の外で、「品目」が50 files・134行、「アイテム」が191行）。たとえば、
  見出しは「実行リストアイテム」「候補アイテム」、複製のdialogや取り込みの画面には「品目」がある。
  app全体をそろえるかどうかは、決まっていない（共有機能の仕事の外なので、報告に挙げた。同じ日に、
  利用者の指示で、そろえた。11.20、`SHR-DEC-099`）。
- 文書の本文。設計、契約、検証計画、この計画は、説明の言葉として「品目」を使い続ける。過去の記録
  （11.12の文の一覧など）は、その時点の記録として、書き換えていない。そこに「品目」とある画面の文は、
  今は「アイテム」である。
- 文のほかの部分、画面の作り、rules、保存の形。

検査と結果（2026-12-18。この作業ツリーで、最後の変更の後に流したもの。共有の試験は、emulatorで流した）:

| 検査                                     | 結果                           |
| ---------------------------------------- | ------------------------------ |
| `npm run typecheck`                      | 通過                           |
| `npm run lint`                           | 通過（warning 0件）            |
| `prettier --check`（`.claude/`を除く）   | 通過                           |
| `npm run test:encoding`                  | 通過（1,487 files）            |
| `npm run verify:architecture`            | 通過                           |
| `npm run verify:test-project-membership` | 通過（419 files）              |
| `npm run test:unit`                      | 4,567件通過、70件skip（2件増） |
| `npm run test:integration`               | 1,812件通過、88件skip          |
| `npm run test:worker`                    | 309件通過                      |
| `npm run test:sharing-rules`             | 358件通過                      |
| `npm run test:sharing-client`            | 70件通過                       |
| `npm run test:sharing-browser`           | 34件通過                       |

- 性能は、測っていない（**性能未確認**。文の語を変えただけで、性能の試験が測る画面と操作は、変えて
  いない）。`quality`、実際のaccount、Androidの実機も、流していない。
- push、PR、merge、deploy、`sharingConfig/runtime`の書き換えは、行っていない。rulesは、変えていない。

commitの後に流した検査（2026-12-18。commit `cce99e6`の、cleanな作業ツリーで。共有を無効にしたbuild）:

| 検査                              | 結果                |
| --------------------------------- | ------------------- |
| `npm run test:a11y`               | 2件通過             |
| `npm run test:browser:functional` | 628件通過、54件skip |

### 11.20 appの画面の文の「品目」を「アイテム」にそろえる（2026-12-18）

11.19の報告で、共有機能の外の、appの文に「品目」が残ることを伝え、そろえる作業を別の仕事として
提案した。利用者の指示は、「このsessionで実行する」である。共有機能の仕事の外だが、用語の決定
（`SHR-DEC-096`、`SHR-DEC-098`）の続きなので、ここに記録し、`SHR-DEC-099`を振った（要件8.1）。

変えたもの:

- 共有機能の外の、appの画面に出る文の「品目」を、「アイテム」に直した。29 files、64行である。語だけを
  置き換え、ほかの言い回しは、変えていない。
  - 複製と更新の画面（「固定アイテムとして追加」、更新の確認の文）、取り込みの画面の、止めた理由の文。
  - 出力の画面の項目の名前（「アイテム」「マップなしの訪問アイテム」「マップ別の訪問アイテム」）。
  - side menuのeventの行（「3日・120アイテム」のように、件数の後ろに付く）。
  - focus modeの一覧の名前（「現在のスペースのアイテム」）、編集dialogの「（同じセル・スペースの
    アイテムへ共有）」。
  - 移動を断る文、変更の確認の項目の名前（「購入アイテム」「アイテム名」「訪問アイテム順」など）、
    日の統合、地図の取り込み直し、旧い形の整理の文。
  - backupの検査の文（「アイテムID「…」」）、保存と出力の失敗の文。
- 試験の、画面の文を写した行（15行。unit、integration、`tests/browser/cross-feature-consistency.spec.ts`の
  1行）を、同じく改めた。足した試験は無い。

変えていないもの:

- 取り込む表の名前「品目表」（`ImportScreen.tsx`の2か所。利用者のGoogleシートの表の名前と照合する値と、
  その説明の文）。変えると、今ある表から取り込めなくなる。
- codeのcomment、試験の名前と作り物のdata（itemのtitle、表の名前）、測定用のscriptのdata、README、
  文書の本文。READMEと文書は、説明の言葉として「品目」を使い続ける（READMEに、変えたbuttonや項目の
  名前を、そのまま写した箇所は無い）。
- 保存の形（`ShoppingItem`、XLSX、backup）、画面の作り、rules。置き換えた文は、表示にだけ使う値で、
  保存の鍵や、照合には使っていない（文を比べるcodeが無いことを、確かめた）。
- 性能の試験のspec。`tests/browser/edit-execute-range-selection.spec.ts`（`range`の群）に、buttonの文字を
  `/選択|解除|件|品目/`で探す行があるが、選択のbarのbuttonは「選択」「解除」「件」で当たり、「品目」と
  書いたbuttonは、もともと、その画面に無い。specは変えていないので、計測器のhashは変わらない。

判断した点（利用者へ報告した）:

- side menuの件数の後ろの「品目」は、数え方の言葉でもある。ほかと同じく「アイテム」にした
  （「120アイテム」）。その後、利用者が、「120件」と書くと決めた（`SHR-DEC-120`。11.24）。

検査と結果（2026-12-18。この作業ツリーで、最後の変更の後に流したもの。共有の試験は、emulatorで流した）:

| 検査                                                                                           | 結果                  |
| ---------------------------------------------------------------------------------------------- | --------------------- |
| `npm run typecheck`                                                                            | 通過                  |
| `npm run lint`                                                                                 | 通過（warning 0件）   |
| `prettier --check`（`.claude/`を除く）                                                         | 通過                  |
| `npm run test:encoding`                                                                        | 通過（1,487 files）   |
| `npm run verify:architecture`                                                                  | 通過                  |
| `npm run verify:test-project-membership`                                                       | 通過（419 files）     |
| `verify:baseline`、`verify:foundation`、`verify:db-compatibility`、`verify:performance-policy` | 通過                  |
| `npm run test:foundation`                                                                      | 1,569件通過           |
| `npm run test:api`                                                                             | 21件通過              |
| `npm run test:unit`                                                                            | 4,567件通過、70件skip |
| `npm run test:integration`                                                                     | 1,812件通過、88件skip |
| `npm run test:worker`                                                                          | 309件通過             |
| `npm run test:sharing-rules`                                                                   | 358件通過             |
| `npm run test:sharing-client`                                                                  | 70件通過              |
| `npm run test:sharing-browser`                                                                 | 34件通過              |

- 性能は、測っていない（**性能未確認**。文の語を変えただけで、性能の試験が測る画面と操作、性能のspecは、
  変えていない）。`quality`の全体、実際のaccount、Androidの実機も、流していない。
- push、PR、merge、deploy、`sharingConfig/runtime`の書き換えは、行っていない。rulesは、変えていない。

commitの後に流した検査（2026-12-18。commit `f8c867a`の、cleanな作業ツリーで。共有を無効にしたbuild）:

| 検査                              | 結果                |
| --------------------------------- | ------------------- |
| `npm run test:a11y`               | 2件通過             |
| `npm run test:browser:functional` | 628件通過、54件skip |

### 11.21 受け渡しの画面の文の確定（2026-12-18）

11.20の報告に挙げた、残っていた2つの確認（応じられたことのお知らせの文と、受け渡しの画面の文の全体）を、
利用者が行った。場面ごとに、文の一覧と事例を示して尋ね、5つとも、「今の文のまま」「このまま確定する」と
答えた。決定の番号は、`SHR-DEC-100`である（要件8.1）。これで、`SHR-DEC-076`（段4の4つの文を、段6で、
実際の画面を見てから決める）も、終わった。codeは、変えていない。

確定した文（「〜」はnickname、「…」は「サークル名 / タイトル」。定数は`domain/handoffTexts.ts`、
`domain/handoffMarks.ts`、`domain/handoffs.ts`、`domain/serverErrors.ts`、`components/privacyTexts.ts`）:

1. 応じられたことのお知らせ: 「〜さんが、「…」をあなたに任せました。」（ほかの案は、「…を引き受けるという
   申し出を受けました。」「〜さんが任せたので、「…」は、あなたが引き受けました。」）。
2. 渡すときの画面
   - 入口「メンバーへ渡す」。題「アイテムをメンバーへ渡す」。
   - 「渡す相手を選んでください。相手が受けると、相手の実行リストへ入り、あなたの実行リストから
     外れます。相手が受けるまで、あなたの実行リストは変わりません。」
   - 「渡すアイテム（N件）」「渡す相手」「〜さん」「未確認」「誰でも（最初に受けた1人）」「申し出る」
     「やめる」「閉じる」。
   - 「「未確認」は、15分以上、アプリを開いていることを確かめられていない人です。選ぶことは
     できます。」
   - 「N件の申し出を送りました。相手が受けると、あなたの実行リストから外れます。」「N件は、申し出を
     送れませんでした。」
   - 「ほかのメンバーがいないため、渡す相手がいません。」「選んだうちN件は、あなたの実行リスト（共有して
     いる日）に入っていないため、渡せません。」「選んだアイテムに、あなたの実行リスト（共有している日）に
     入っているものがありません。」
3. panelの節と、印を押した表示
   - 見出し「受け渡し」「あなたへの申し出（N件）」「あなたが出した申し出（N件）」。button「受ける」
     「任せる」「断る」「取り消す」。
   - 「受け渡しの申し出は、ありません。」「渡すには、実行リストのアイテムを選んで「メンバーへ渡す」を
     押します。引き受けるには、ほかの人の実行リストにあるアイテムの四角い印を押します。」
   - 「〜さんが、「…」を、あなたに渡したいと申し出ています。」「〜さんが、「…」を、誰かに渡したいと
     申し出ています（最初に受けた1人へ渡ります）。」
   - 「〜さんが、「…」を引き受けると申し出ています。任せると、あなたの実行リストから外れます
     （〜さんの実行リストには、もう入っています）。」
   - 「「…」を、〜さんへ渡すと申し出ています。」「「…」を、誰かへ渡すと申し出ています。」
     「「…」を、〜さんから引き受けると申し出ています。」
   - 「このアイテムを引き受ける」（buttonの名前は、「〜さんから、このアイテムを引き受ける」）。
   - 「〜さんへ、引き受けると申し出ました。このアイテムは、あなたの実行リストへ入ります。〜さんが
     任せると、〜さんの実行リストから外れます。」
   - 「引き受けると申し出ています（相手の返事を待っています。共有の状態のパネルで取り消せます）。」
   - 「〜さんから、このアイテムを渡したいという申し出が届いています（共有の状態のパネルで
     受けられます）。」「このアイテムには、ほかの人への受け渡しの申し出があります。」
4. お知らせ（＊は、紫の通知でも出る）と、印の名前、privacyの1文
   - ＊「〜さんから、「…」を渡したいという申し出が届きました。」＊「〜さんから、「…」を誰かに
     渡したいという申し出が届きました。」＊「〜さんから、「…」を引き受けるという申し出が届きました。」
   - 「〜さんが、「…」を受けました。」「〜さんが、「…」をあなたに任せました。」
     ＊「〜さんが、「…」の受け渡しを断りました。」「〜さんが、「…」の受け渡しの申し出を取り消しました。」
   - ＊「受け渡しにより、「…」をあなたの実行リストへ入れました。」＊「「…」を渡したので、あなたの
     実行リストから外しました。」
   - 印の名前: 「あなた宛ての、受け渡しの申し出があります」「あなたが、受け渡しを申し出ています」
     「ほかのメンバーどうしの、受け渡しの申し出があります」。
   - privacy: 「アイテムの受け渡しの申し出（誰が、どのアイテムを、誰へ渡そうとしているか、誰から
     引き受けようとしているか）は、参加者全員に見えます。」
5. できなかったときの理由
   - 「サーバーとつながっていないため、いまは受け渡しの操作ができません。つながってから、もう一度
     お試しください。」「サーバーとつながっていないため、最後に受け取った内容を表示しています。
     つながるまで、申し出る・受ける・断る・取り消すことはできません。」
   - 「先に受けた人がいます。」「この申し出は、取り消されています。」「この申し出は、すでに断られて
     います。」
   - 「このアイテムには、まだ返事のない受け渡しの申し出があります。その申し出が決まるか、取り消されて
     から、もう一度お試しください。」
   - 「このアイテムには、ルームにいない人との受け渡しの申し出が残っています。自動で片付けますので、
     少し待ってから、もう一度お試しください。」
   - 「このアイテムは、〜さんへ受け渡し済みです。〜さんが用を済ませるまで、もう一度渡すことは
     できません（自分の実行リストへ入れることは、できます）。」（「用を済ませるまで」を「買うか、
     実行リストから外すまで」に直す案も示したが、今の文のままと決まった）
   - 段4の4つの文（`SHR-DEC-076`）: 「この受け渡しは、すでに決まっています（ほかの人が先に受けた、
     取り消された、断られた、または、まだ終わっていない受け渡しがあります）。」「受け渡しの相手、
     アイテム、または申し出が、見つかりません（退出した、削除された、などの場合です）。」「この日は、
     共有している日ごとの設定に無いため、受け渡しできません。」「このアイテムが、渡す人の実行リストに
     入っていることを、確かめられませんでした。」
   - 名前を出せない相手は、「ほかのメンバー」と書く。

検査: 文書だけを変えたので、`prettier --check`と`npm run test:encoding`を流した（通過）。codeと試験は
変えていないので、ほかの検査は、11.20の結果のままである。性能は、測っていない（**性能未確認**）。

段6で、利用者の確認を待っている点は、残っていない。段7から後（受託アイテムの数とwindow、位置を
決める画面など）の文は、その段で作り、あらためて確かめる。

### 11.22 段7の記録（2026-12-18）

受け取ったitemを、利用者が画面で扱えるようにした。受託アイテムの数（同期のicon）、panelの入口、
一覧のwindow、位置を決める画面（地図と、2列の画面）、購入状態を変えたときの自動の`done`である。
rules（`firebase/firestore.rules`）は、変えていない。共有専用databaseのversion、outbox、
`ShoppingItem`・XLSX・backupの形も、変えていない。限数の引継ぎ（段8）と、「残り」の扱い（段9）は、
作っていない。

始める前に、利用者が決めた点（2026-12-18。事例を示して尋ねた）:

| 決定          | 尋ねた点                                                               | 答え                                                                                                   |
| ------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `SHR-DEC-101` | 位置を決める画面で、入れられる場所の限り（`SHR-DEC-086`の見直し）      | 限りを外さない。同じhall・同じ優先度の並びの中だけへ入れられる（listのdrag、スマート挿入と同じ決まり） |
| `SHR-DEC-102` | 購入状態を変えたら、受託アイテムから自動で外す仕組みを、どの段で作るか | 段7で作る（11.3の表では、段8だった）。限数の「今回の購入数」の入力と、「残り」の表示だけを、段8へ残す  |

作ったもの（作りは、設計19.5、19.6の「段7で作ったもの」）:

- 同期のiconの「託N」（上の辺の中央。紫の四角）と、iconの名前の「受託アイテムがN件あります」。
- panelの「受け渡し」の節の入口「受託アイテム（N件）」。押すと、windowが開き、panelは閉じる。
- 受託アイテムのwindow: 行ごとに、appのitemのcard（購入状態、金額、メモを変えられる）、渡した人、
  「位置を決める」「別のメンバーへ渡す」「受託を終える」。
- 自動の`done`: 受け取った人が、購入状態（「後回し」も含む）か、限数で買った数を変えると、どの画面で
  変えても、端末が`done`を書く。つながっていない間の分は、端末の記録に残し、つながった後に書く。
  金額とメモだけの変更では、外れない。
- 位置を決める画面: `give`を受けた直後、`take`を申し出た直後、windowの「位置を決める」から開く。
  地図がある日は、地図（スマート挿入の「マップ」方式と同じ線と番号）から開き、2列の画面へ切り替え
  られる。地図が無い日は、2列の画面だけである。2列の画面は、drag、または「上へ」「下へ」
  「この位置に決める」で決める。決めずに閉じても、itemは仮の位置のまま残る。
- 地図の2つの枠（「現在地の目安」は橙の実線、受け取ったitemのスペースは紫の破線）と、凡例の文。

変えたfile:

- 新しいsource（共有）: `src/features/sharing/components/SharingEntrustedHost.tsx`、
  `SharingPlaceScreen.tsx`、`SharingPlaceMap.tsx`、`hooks/entrustedRequest.ts`、
  `domain/placeSlots.ts`。
- 変えたsource（共有）: `domain/handoffs.ts`（「片付ける予定」の記録）、`domain/handoffTexts.ts`
  （文）、`data/sharingHandoffSync.ts`（`purchased`と、後からの書込）、`data/sharingSync.ts`（購入
  状態か購入数の変更を、受け渡しのsessionへ伝える12行）、`components/SharingSyncIndicator.tsx`
  （iconの印）、`SharingHandoffSection.tsx`（入口と、受けた後の依頼）、`SharingHandoffTake.tsx`
  （申し出た後の依頼。位置を決める画面が開いている間は、文へfocusを移すのを待つ）、
  `SharingPlacementMark.tsx`と`hooks/handoffGiveRequest.ts`（行の印。「引き受ける」の直後に、
  位置を決める画面が開いている間は、focusを取るのを、画面が閉じるまで待つ。2つで18行）。
- 変えたsource（共有の外。3つ）:
  - `src/App.tsx`: 画面を出す場所（`SharingEntrustedHost`）を、共有を有効にしたbuildで、共有中の
    eventを開いていて、このtabが送受信を担当している間だけ置く。そのための、読むだけの関数3つ
    （訪問先の並び、focus modeの記録、入れ直しの口）。共有していないeventと、共有を無効にした
    buildでは、何も置かれず、関数も呼ばれない。listの行、focus mode、地図の画面へ渡す値は、変えて
    いない。
  - `src/components/map/MapCanvas.tsx`（**地図を描くcode**）: 任意の値`markedCell`を足した。渡された
    ときだけ、そのcellに紫の破線の枠を描く（24行）。appの地図の画面（`MapView.tsx`）は、この値を
    渡さないので、描画は変わらない（`MapCanvas.markedCell.integration.test.tsx`で確かめた。今ある
    地図のintegrationの試験も、そのまま通る）。描く処理の順、座標の計算、hit testは、変えていない。
  - `src/features/consistency/domain/externalRoutes.ts`: 訪問先の並びを読む関数
    `readExternalRoutePlaces`を足した。入れ直しの計算（`planExternalRouteItems`。段5）と同じ
    下ごしらえを使うため、その部分を1つの関数へまとめた（計算の内容は同じ。今ある33件の試験が、
    そのまま通る）。この2つの関数を呼ぶのは、共有の口だけである。
- 変えていないもの: `MapView.tsx`、`utils/mapSmartInsert.ts`、スペース一覧の部品
  （`features/space-navigation/`）、`FocusMode.tsx`、`ShoppingList.tsx`、`ShoppingItemCard.tsx`、
  appのdragの仕組み、性能試験群のspec。**listの行と、focus modeの反応のcodeには、触れていない**。
  windowの中のcardは、appのcardを、そのまま1件ずつ置いたものである。
- listの行の中に出る、共有の部品に触れた所が、1つある。行の印（`SharingPlacementMark.tsx`。共有中の
  eventで、ほかのメンバーの実行列にあるitemの行にだけ出る四角）のうち、「引き受ける」を申し出た
  直後に1回だけ動く処理（focusを行の印へ移す）である。描く内容、押したときの動き、行の反応は、変えて
  いない。共有していないeventでは、この部品は描かれない。
- 試験: 下の「足した試験」。
- 文書: 要件（冒頭、4.15、8.1）、設計（冒頭、19章の冒頭、19.3、19.5、19.6）、検証計画（6.2f）、
  trace matrix（18章）、この文書（11章の冒頭、11.3、11.11、11.22）。

足した試験（内容は、検証計画6.2fの「段7で作った試験」）:

- unit: `domain/placeSlots.test.ts`（7件。新しいfile）。足した分: `domain/handoffs.test.ts`
  （5件）、`data/sharingSync.handoffs.test.ts`（8件）、
  `features/consistency/domain/externalRoutes.test.ts`（5件）。
- integration: `components/SharingEntrusted.integration.test.tsx`（21件。axeの検査2件を含む。
  新しいfile）、`components/SharingPlaceMap.integration.test.tsx`（9件。新しいfile）、
  `src/components/map/MapCanvas.markedCell.integration.test.tsx`（3件。新しいfile）。足した分:
  `components/SharingHandoffs.integration.test.tsx`（2件。ほかに、今ある1件へ、期待を1つ足した）。
- browser（emulatorと、実際のrules）: `tests/sharing-browser/sharing-entrusted-place.spec.ts`（2件。
  2つのbrowserが1件、3つのbrowserが1件。新しいfile）。
- 直した試験: `tests/sharing-browser/sharing-handoff-screens.spec.ts`（段6の3件）。受けた後と、
  「引き受ける」を申し出た後に、位置を決める画面が開くようになったので、決めずに閉じてから、今までの
  確認を続ける形にした。今までの期待は、外していない（「引き受ける」の後に、行の印へfocusが行く
  ことは、画面を閉じた後に確かめる）。足した期待は、検証計画6.2fにある。
- 今ある試験は、弱めていない。

画面の文の一覧（どれも、実装した者の案である。この時点では、利用者の確認を待っていた。その後の変更と
確定は、11.23。用語は、「アイテム」
「実行リスト」「メンバー」にそろえた（`SHR-DEC-098`、`099`）。定数は`domain/handoffTexts.ts`にある。
「〜」は、nickname、「…」は、itemの呼び方（サークル名 / タイトル）である）:

- 受託アイテム
  - iconの印「託N」。iconの名前に足す文「受託アイテムがN件あります」。
  - panelの入口と、windowの題「受託アイテム（N件）」。
  - windowの説明「メンバーから受け取って、まだ用を済ませていないアイテムです。購入状態を変えると、
    この一覧から外れます（実行リストには残ります）。」
  - 行「〜さんから受け取りました」。button「位置を決める」「別のメンバーへ渡す」「受託を終える」
    （buttonの名前には、「（…）」を添える）。「閉じる」。
  - 「「受託を終える」は、買えなかったときなどに押します。この一覧から外れ、実行リストには
    残ります。」
  - 「受託アイテムは、ありません。」
  - 「つながっていない間に購入状態を変えたアイテムは、つながると、この一覧から外れます。」
  - 「このアイテムは、この端末のイベントに見つかりません。」
- 位置を決める画面
  - 題「受け取ったアイテムの位置を決める」。「閉じる」。
  - 「受け取ったアイテムは、仮の位置で実行リストに入っています。回る順番の中の位置を決めて
    ください。決めずに閉じても、仮の位置のまま実行リストに残ります。」
  - 切り替え「地図で決める」「スペース一覧で決める」。
  - 見出し「実行リストのスペースの並び」「受け取ったアイテム」。印「受」。
  - button「上へ」「下へ」「この位置に決める」。間の文「ここへ入れる」「いまの位置（仮）」。
    「現在地の目安」。「一緒に回る」。「ホールまたは優先度が違う」。
  - 「右のアイテムを、左の並びの入れたい位置へドラッグします。「上へ」「下へ」で位置を選び、
    「この位置に決める」を押しても決められます。」（11.36で、「左の並びを押すか、「上へ」「下へ」で
    位置を選び、」に改めた。`SHR-DEC-155`）
  - 「薄い行は、受け取ったアイテムとホールまたは優先度が違うスペースです。その並びの中へは
    入れられません。」
  - 「「現在地の目安」は、集中モードで最後に購入状態を変えたスペースです（無いときは、最初の
    未購入のスペース）。」
  - 結果「「…」の位置を決めました。」「「…」は、もうその位置にあります。」
  - 「実行リストへ入るのを待っています。入ると、位置を決められます。」
  - 「同じスペース（東A-01a）のアイテムが実行リストにあるので、そのスペースと一緒に回ります。
    位置は選べません。」
  - 「同じホール・優先度のスペースが実行リストにほかに無いので、位置は選べません。」
  - 「その位置へは入れられませんでした。実行リストが変わった可能性があります。もう一度、位置を
    選んでください。」
  - 「同じ日が2つ保存されているため、いまは位置を変えられません。日の統合を済ませてから、
    もう一度お試しください。」
  - 「位置の変更を保存できませんでした。もう一度お試しください。」
  - 「位置を決めるアイテムは、ありません。」
- 位置を決める画面の地図
  - 「順路の線か番号を押すと、その次に回る位置へ入ります。」
  - 凡例「橙の実線の枠：現在地の目安」「紫の破線の枠：受け取ったアイテムのスペース」。
  - button「地図を拡大する」「地図を縮小する」（表示は「＋」「−」）。
  - 「同じ場所に複数のスペースがあります。どの後へ入れるかを選んでください：」
  - 「このアイテムの場所が、地図に見つかりません。スペース一覧で決めてください。」
  - 「同じホールの順路に、スペースが2つ以上ありません。スペース一覧で決めてください。」
  - 「順路を計算しています。」
  - hallか優先度が違う位置を押したときは、スマート挿入と同じ文「選択した位置は追加対象とホール
    または優先度が異なります。別のルート線または番号を選んでください。」を出す。

`SHR-DEC-086`（入れ直しは、同じhall・同じ優先度の並びの中だけ）の見直しの結果: 限りを外さない
（`SHR-DEC-101`）。実行列は、hallごと・優先度ごとにまとまる前提で作られていて、listの「編集」modeの
dragと、地図のスマート挿入にも、同じ限りがある。位置を決める画面は、入れられない並びを薄く表示して、
理由を書く。地図では、スマート挿入と同じ検査（`validateMapSmartInsert`）で断る。

文書と、指示の食い違い:

- 自動の`done`は、11.3の表と、検証計画、trace matrixでは段8だったが、今回の指示は、段7に含めて
  いた。利用者に尋ね、段7で作ると決まった（`SHR-DEC-102`）。文書を、段7へ直した。
- 11.3の表は、段7で`MapView.tsx`、`utils/mapSmartInsert.ts`、`features/space-navigation/
components/`を変えるとしていたが、変えずに済んだ（地図の部品`MapCanvas`を、新しい画面の中へ
  1つ置いた。2列の画面は、新しい部品にした）。計画書5.7の「スペース一覧の画面を元にする」は、見た目と
  並びを合わせる意味に取り、部品そのものは使っていない（PC表示のスペース一覧は、選んでいる行の前後
  だけを描く形で、dragの相手にならないため）。

利用者の判断が要る点（仕様から決められず、実装した者が仮に決めた。違う決定なら、直す。2026-12-19に、
15点とも、利用者が決めた。答えと、それで直した所は、11.23にある。下の文は、決める前の作りである）:

1. 画面の文（上の一覧）。
2. iconの印の形（「託N」。紫の四角。上の辺の中央）。自分宛ての申し出の印「渡」（左下）とは、場所と
   文字で分けた。
3. windowを開くと、panelが閉じること（windowと位置を決める画面は、画面を覆うため）。
4. 位置を決める画面が、受けた直後に、自動で開くこと。選べる位置が無いとき（同じスペースのitemが
   既にある、同じhall・優先度の訪問先がほかに無い）も開き、その文を出す。
5. 受託から外れる変更の範囲。購入状態（「後回し」へ変えたとき、「未購入」へ戻したときも含む）と、
   限数で買った数。金額とメモだけの変更では、外れない。
6. つながっていない間に購入状態を変えたitemは、つながるまで、一覧に残ること（数も減らない。windowに、
   その旨の文を出す）。
7. 地図で決められるのは、itemのhallが決まり、同じhallのrouteに点が2つ以上あるときだけであること
   （それ以外は、文を出して、2列の画面へ案内する）。地図では、押した線や番号の「後」へ入る。
8. 地図の画面には、keyboardで位置を選ぶ操作が無いこと（keyboardでは、2列の画面のbuttonで決める）。
9. 地図を描くcode（`MapCanvas.tsx`）に、枠を1つ描く値を足したこと（共有していないときの描画は、
   変わらない）。
10. windowの中のcardでは、長押しのmenu（編集、削除）と、複数選択のcheckboxを出さないこと。
11. 2列の画面は、スマートフォンの幅でも、2列のまま（左3：右2）であること。
12. 「現在地の目安」が、focus modeの記録の無いときに、最初の未購入のスペースになること。
13. 限数のitemを、windowのcardで「限数」にすると、今までと同じ数量の入力が出ること（引継ぎ用の
    入力は、段8）。
14. 受けた直後は、位置を決める画面の上に、紫の通知（「受け渡しにより、…をあなたの実行リストへ
    入れました。」。約5秒。`SHR-DEC-089`）が重なり、その間、画面の説明の文が隠れること。
15. 「引き受ける」を申し出た後、位置を決める画面を閉じたときのfocusの行き先（引き受けた行の印。
    panelから受けたときは、同期のicon）。

段8へ送ったもの: 限数の「残り」の表示（window、list）、今回の購入数の入力、合計が予定の数量になった
ときの扱い、「事後通販･頒布可否確認」の画面の「渡す」。段10へ送ったもの（変わらない）: 退出、remove、
終了の書込での申し出の削除、読み書き回数の実測。

検査（2026-12-19。commitする前の作業ツリーで、1つずつ順に実行した）:

| 検査                                     | 結果                                                 |
| ---------------------------------------- | ---------------------------------------------------- |
| `npm run typecheck`                      | 通過                                                 |
| `npm run lint`                           | 通過（warning 0件）                                  |
| `format:check`（`.claude/`を除いた指定） | 通過                                                 |
| `npm run test:encoding`                  | 通過（1496 file。U+FFFDなし。LF 1492、CRLF 3）       |
| `npm run verify:architecture`            | 通過（494 file。例外 0件）                           |
| `npm run verify:test-project-membership` | 通過（423 file）                                     |
| `npm run test:unit`                      | 299 file、4592件通過（70件skip。emulatorが要る試験） |
| `npm run test:integration`               | 106 file、1847件通過（88件skip）                     |
| `npm run test:worker`                    | 11 file、309件通過                                   |
| `npm run test:sharing-rules`             | 358件通過（rulesは、変えていない）                   |
| `npm run test:sharing-client`            | 6 file、70件通過                                     |
| `npm run test:sharing-browser`           | 36件通過（段7の2件と、直した段6の3件を含む）         |

- `test:unit`は、PCを起動した直後の1回目に、試験を動かすprocessが21個、始まらなかった（時間切れ。
  始まった分の4052件は通過し、期待の失敗は0件）。続けて流し直した2回は、どちらも全件が通った。
- `test:sharing-browser`の途中で直したもの: 段7の試験の書き方（buttonの名前の照らし方、購入状態の
  押し方、地図が無いeventへの参加）。段6の試験（位置を決める画面を閉じる手順）。製品のcodeで直した
  ものは、1つである（「引き受ける」の後、位置を決める画面が開いている間に、行の印と文がfocusを
  取っていた。上の「変えたfile」の`SharingPlacementMark.tsx`ほか）。
- commitした後（`8fcbf13`。cleanな作業ツリー。2026-12-19）に実行したもの: `npm run test:a11y`は、
  2件通過。`npm run test:browser:functional`（4並列）は、628件通過、54件skip、失敗0件、再試行で
  通ったもの0件（約13分）。どちらも、共有を無効にしたbuildの試験である（共有の画面は、
  `test:sharing-browser`が見る）。性能4群は、含まない。
- 実行していないもの: 性能の測定（下）、`npm run quality`（カバレッジの検査を含む一括の検査）、
  実際の端末での確認。

作っていない試験と、確かめていないもの: 検証計画6.2fの「計画にあって、段7では作っていない試験」。
実際の大きさの地図と、実際の端末での見え方（`M-HAND-008`、`M-HAND-009`。試験の地図は、3つの
スペースだけの小さな地図である）。性能は、測っていない（**性能未確認**）。新しい画面のdragは、性能
試験群の測定の対象ではない。

### 11.23 段7の判断が要る点の決定（2026-12-19）

11.22の「利用者の判断が要る点」の15点を、利用者が、例と選択肢を見て、1点ずつ決めた。決めている途中で、
利用者の問い（循環クリックでは、最初の「購入済」で一覧から消えるのか）から、もう2点が出て、それも
決めた。決定は、1点に1つの番号で、`SHR-DEC-103`〜`119`である（次の番号は、`SHR-DEC-120`）。
rules（`firebase/firestore.rules`）は、変えていない。共有専用databaseのversion、outbox、端末の記録の
形、`ShoppingItem`・XLSX・backupの形も、変えていない。段8（限数の引継ぎ）には、進んでいない。

| 決定          | 点（11.22の番号）                                | 利用者の答え                                                                                                                                                             |
| ------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SHR-DEC-103` | 1. 画面の文                                      | 4つの組（受託アイテム、位置を決める画面、地図、スマートフォンの表示で足した文と印）の一覧を見て、直さずに確定。受託アイテムの説明は、118で直した文を確定                 |
| `SHR-DEC-104` | 2. iconの印「託N」                               | 「今のままにする」                                                                                                                                                       |
| `SHR-DEC-105` | 3. windowを開くと、panelが閉じること             | 「閉じたらパネルへ戻る」                                                                                                                                                 |
| `SHR-DEC-106` | 4. 位置を決める画面が、自動で開くこと            | 「今のままにする」                                                                                                                                                       |
| `SHR-DEC-107` | 5. 受託から外れる変更の範囲                      | 「「後回し」では外さない」。続けて尋ねた「遅参」は、「「遅参」でも外さない」                                                                                             |
| `SHR-DEC-108` | 6. つながっていない間に購入状態を変えたitem      | 「すぐに一覧から外す」                                                                                                                                                   |
| `SHR-DEC-109` | 7. 地図で決めるときの入り方                      | 「番号は前か後かを選ぶ」                                                                                                                                                 |
| `SHR-DEC-110` | 8. 地図の画面のkeyboardの操作                    | 「今のままにする」                                                                                                                                                       |
| `SHR-DEC-111` | 9. 地図を描く部品への追加（`markedCell`）        | 「今のままにする」                                                                                                                                                       |
| `SHR-DEC-112` | 10. windowの中のcardで出さないもの               | 「今のままにする」                                                                                                                                                       |
| `SHR-DEC-113` | 11. スマートフォンの幅での、2列の画面            | 「アイテム名や説明はアイコンで省略表示にしてクリック時に全文表示される様にしてください(ブロックやナンバーは原則全文表示)」。幅は、「スマホの幅だけ省略」                 |
| `SHR-DEC-114` | 12. 「現在地の目安」                             | 「集中モードを使っていない場合実行モードで巡回していると仮定して、最後に購入状態を変更したアイテムのスペースを「現在地の目安」としてください」。「モードに関係なく最後」 |
| `SHR-DEC-115` | 13. windowで「限数」を選んだとき                 | 「今のままにする」                                                                                                                                                       |
| `SHR-DEC-116` | 14. 受けた直後の紫の通知が、画面に重なること     | 「画面が開くときは出さない」                                                                                                                                             |
| `SHR-DEC-117` | 15. 画面を閉じた後の、focusの行き先              | 「今のままにする」                                                                                                                                                       |
| `SHR-DEC-118` | 循環クリックで通り過ぎる状態の扱い（windowの中） | 「「受託アイテム一覧」画面を閉じたら消える様にしてください」                                                                                                             |
| `SHR-DEC-119` | 循環クリックで通り過ぎる状態の扱い（windowの外） | 「押し終えて約3秒後に判断」                                                                                                                                              |

`SHR-DEC-118`、`119`が出た経緯: 107を実装した後、文の確認（103）の中で、利用者が、「購入状態変更方式が
トグルボタンタイプだった場合、最初に「購入済」にした段階で受託アイテム一覧等から表示されなくなる設計
でしょうか」と尋ねた。そのとおりだった。循環クリックの順は、未購入→購入済→売切→欠席→後回し→遅参→
限数→未購入で、「後回し」にするには「購入済」を必ず通るので、循環クリックでは、107（「後回し」「遅参」
では外さない）が働いていなかった（実装した者の見落とし）。放射状メニューでは、働いていた。

決定で変えた動き（「今のままにする」の点は、変えていない）:

- `SHR-DEC-105`: windowを閉じると、同期のpanelを開き直す。focusは、panelの入口「受託アイテム
  （N件）」へ行く。受託アイテムが無くなって入口が無いときは、panelへ行く。windowの上の、位置を決める
  画面を閉じたとき（windowへ戻るとき）は、panelを開かない。
- `SHR-DEC-107`: 受託が終わるのは、購入状態が「購入済」「売切」「欠席」「限数」のどれかになったとき
  （そのどれかへ変えたとき、または、その状態で限数の買った数を変えたとき）である。「後回し」「遅参」
  「未購入」へ変えただけでは、終わらない。金額とメモだけの変更でも、終わらない（前から）。
- `SHR-DEC-118`: 受託アイテムのwindowを開いている間は、購入状態を何回変えても、受託は終わらず、行も
  消えない。windowを閉じたときに、その時の状態で判断する（変える前の状態から、閉じた時の状態への
  変更が、107の意味で「用が済んだ」なら、終える）。閉じると外れる行には、「閉じると、この一覧から
  外れます」と出す。
- `SHR-DEC-119`: windowを開いていないとき（list、focus mode）は、最後に購入状態を変えてから約3秒
  （`HANDOFF_PURCHASE_SETTLE_MS`）、次の変更が無ければ、その時の状態で判断する。途中で通った状態では、
  判断しない。放射状メニューで選んだときも、同じく約3秒後である（方式では分けない）。
- `SHR-DEC-108`: 判断して「用が済んだ」となった時点で、つながっていなくても、この端末の一覧と「託N」
  から、すぐに外す（serverへの`done`は、つながった後に書く。端末の記録の`finishing`は、前からの
  ものである）。再読み込みの後も、外れたままである。
- `SHR-DEC-109`: 地図で番号を押すと、「N番（スペース）の前と後の、どちらへ入れますか？」と、「前へ」
  「後へ」「やめる」を出す。線を押したときは、今までどおり、その間へ入る。同じ場所に番号が重なって
  いるときは、先にスペースを選んでから、前か後かを選ぶ。地図だけで、いちばん前へも入れられる。
- `SHR-DEC-113`: スマートフォン表示の、2列の画面では、サークル名とitemの名前を出さず、「ⓘ」のbuttonで
  その行の下に開く。3つの説明の文は、「？ 使い方」のbuttonで、2列の下に開く。「現在地の目安」は
  「📍」、入れられない並びの行は「✕」で示す（どちらも、目に見えない文を添える）。ブロックと番号
  （スペース）は、いつも全部出す。PC表示と、地図の画面は、今までどおり全文である。
- `SHR-DEC-114`: 「現在地の目安」は、この端末の利用者が、最後に購入状態（または、限数の買った数）を
  変えたitemのスペースである（listでもfocus modeでも。ほかのmemberの変更は、数えない）。まだ何も
  変えていないときは、focus modeの記録、それも無ければ、最初の未購入のスペース。
- `SHR-DEC-116`: 位置を決める画面が開く（または、開いている）itemについては、「受け渡しにより、…を
  あなたの実行リストへ入れました。」を、画面の上の紫の通知では出さない。panelの「お知らせ」には
  残る。画面が開かないとき（同じaccountの別の端末で受けたとき、画面を置く場所が無いとき）は、
  今までどおり出す。

実装した者の解釈（利用者の答えの言葉に無い部分。違う決定なら、直す）:

- 107: いったん「用が済んだ」と判断して受託が終わったitemを、後で「未購入」へ戻しても、受託アイテムへは
  戻らない（serverの申し出は、`done`になっている）。
- 113: 「スマホの幅」は、appの表示の設定（スマートフォン表示）で決める（画面の幅そのものでは
  決めない。appの、ほかの画面と同じ）。省略するのは、2列の画面だけである。選んだ間の「ここへ入れる」
  には、itemの名前を出さない（目に見えない文には入れる）。
- 114: 再読み込みの後、この端末でまだ何も変えていない間は、serverの記録（このaccountが、購入の記録を
  最後に変えたitem）を使う。この記録は、金額やメモの変更でも動く。
- 118: windowを開く直前（約3秒の待ちの間）に変えた分も、windowを閉じるまで待つ。「受託を終える」は、
  今までどおり、押した時に終える。位置を決める画面と、相手を選ぶdialogを、windowの上に開いている間も、
  windowは開いている扱いである。
- 118、119: serverが断って、端末が元へ戻した変更（例: 予定が1つのitemの「限数」）は、戻った後の状態で
  判断するので、受託を終えない。

残る限り（直していない。利用者へ報告した）:

- windowを開いたままappを終えたとき、約3秒の待ちの間にappを終えたときは、判断が行われず、受託が
  残る（待っている変更は、端末に保存していない）。次に購入状態を変えるか、「受託を終える」を押すと、
  外れる。
- side menuの「120アイテム」と「120件」の表記は、この時点では、未回答だった（同じ日に決まった。11.24）。

変えたfile（どれも、共有の中。`src/App.tsx`、listの行、地図を描くcode、focus modeの反応のcodeには、
触れていない）:

- `domain/handoffs.ts`: `purchaseDealsWithItem`（107の判断）、`describeHandoffs`（「片付ける予定」の
  申し出を、受託アイテムから除く。108）、一覧の`leaving`（閉じると外れるitem。118）。
- `data/sharingHandoffSync.ts`: `purchased`を、`purchaseChanged`と`keepEntrusted`に替えた（判断を待つ
  仕組み。118、119）。お知らせに、入ったitemのIDを付ける（116）。
- `data/sharingSync.ts`: 購入状態の変更を、この端末で最後に置いた状態からの変更として伝える（serverが
  古い状態のままの間に、金額だけを変えても、購入状態の変更とは数えない）。`lastPurchaseChangedItem`
  （114）、`keepEntrusted`。
- `domain/syncState.ts`、`bridge/sharingBridge.ts`: 上の2つの口と、お知らせの`addedItemId`。
- `hooks/entrustedRequest.ts`: 位置を決める画面が、そのitemについて開く予定かどうか（116）。
- `components/SharingSyncIndicator.tsx`: windowを閉じたときにpanelを開き直す（105）。通知を出さない
  判断（116）。
- `components/SharingHandoffSection.tsx`、`SharingHandoffTake.tsx`: 画面を頼むまでの間の印（116）。
- `components/SharingEntrustedHost.tsx`: windowを開いている間の待ち（118）、行の文、位置を決める画面へ
  渡す値（113、114）。
- `components/SharingPlaceScreen.tsx`: スマートフォン表示の省略（113）、「現在地の目安」（114）、
  地図からの前後（109）。
- `components/SharingPlaceMap.tsx`: 番号を押したときの、前か後かの問い（109）。
- `domain/placeSlots.ts`: 最初の表示位置（114）。`domain/handoffTexts.ts`: 文。
- `src/test/sharingFixtures.ts`: 作り物の口に、2つの関数を足した。

確定した文（`SHR-DEC-103`。11.22の一覧から変わったものと、足したもの。ほかは、11.22の一覧のまま
確定した）:

- windowの説明「メンバーから受け取って、まだ用を済ませていないアイテムです。購入状態を「購入済」
  「売切」「欠席」「限数」にしたアイテムは、この一覧を閉じたときに、一覧から外れます（実行リストには
  残ります）。「後回し」「遅参」では外れません。」
- 行「閉じると、この一覧から外れます」（足した）。
- つながっていないとき「購入状態を変えて一覧から外れたことは、つながった後に、メンバーへ
  伝わります。」（11.22の「つながっていない間に購入状態を変えたアイテムは、つながると、この一覧から
  外れます。」を、108に合わせて替えた）。
- 「「現在地の目安」（📍）は、あなたが最後に購入状態を変えたアイテムのスペースです（まだ無い
  ときは、最初の未購入のスペース）。」
- 地図「順路の線を押すと、その間へ入ります。番号を押すと、そのスペースの前か後かを選べます。」
  「N番（スペース）の前と後の、どちらへ入れますか？」「前へ」「後へ」「やめる」（足した）。「同じ場所に
  複数のスペースがあります。どのスペースの前後へ入れるかを選んでください：」。選ぶbuttonは
  「N番（スペース）」。
- スマートフォン表示で足したもの: 「？ 使い方」、「ⓘ を押すと、サークル名やアイテム名を表示します。
  ✕ は、入れられない並びのスペースです。」、buttonの名前「（スペース）のサークル名を表示」
  「（スペース）のアイテム名を表示」。

直した試験と、足した試験（今ある試験は、弱めていない。利用者の決定で動きが変わった所は、期待を
改めた。内容は、検証計画6.2fの「段7の決定で改めた試験」）:

- unit: `domain/handoffs.test.ts`（`purchaseDealsWithItem`、受託アイテムから除くこと）、
  `domain/placeSlots.test.ts`（最初の表示位置）、`data/sharingSync.handoffs.test.ts`（107、108、114、
  118、119）、`data/sharingSync.handoffNotices.test.ts`（お知らせのitemのID）、
  `bridge/sharingBridge.test.ts`、`domain/diagnostics.test.ts`（作り物の値）。
- integration: `components/SharingEntrusted.integration.test.tsx`（105、107、108、109、113、114、116、
  118、119。axeの検査を1件足した）、`components/SharingPlaceMap.integration.test.tsx`（109）。
- browser（emulatorと、実際のrules）: `tests/sharing-browser/sharing-entrusted-place.spec.ts`（105、
  109、113、116、118）、`tests/sharing-browser/sharing-handoff-screens.spec.ts`（116）。
- 期待を改めた所: 「購入状態のどの変更でも（「後回し」も）受託が終わる」→107。「つながっていない
  間は、一覧に残る」→108。「購入状態を変えた時に、すぐ終わる」→118、119（windowを閉じた時、または、
  約3秒後）。「windowを閉じると、focusがiconへ戻る」→105。「地図の番号を押すと、その後へ入る」→109。
  「現在地の目安は、focus modeの記録」→114。「引き受ける」の直後に、紫の通知が出ること→116（画面が
  開くときは出ず、panelに残る）。予定が1つのitemを「限数」にして受託が終わること→serverが断って元へ
  戻るので、終わらない（予定が3つのitemを、買った数1で「限数」にする試験に替えた）。

検査の結果（2026-12-19。commitの前の作業ツリーで、1つずつ流した。emulatorは、Firestore 8085番、
Auth 9099番）:

| 検査                                     | 結果                               |
| ---------------------------------------- | ---------------------------------- |
| `npm run typecheck`                      | 通過                               |
| `npm run lint`                           | 通過（warning 0件）                |
| 整形の検査（`.claude/`を除いた指定）     | 通過                               |
| `npm run test:encoding`                  | 通過（1496 file）                  |
| `npm run verify:architecture`            | 通過（494 file）                   |
| `npm run verify:test-project-membership` | 通過（423 file）                   |
| `npm run test:unit`                      | 4620件通過、70件skip（299 file）   |
| `npm run test:integration`               | 1865件通過、88件skip（106 file）   |
| `npm run test:worker`                    | 309件通過                          |
| `npm run test:sharing-rules`             | 358件通過（rulesは、変えていない） |
| `npm run test:sharing-client`            | 70件通過（6 file）                 |
| `npm run test:sharing-browser`           | 36件通過（再試行なし）             |

- 実行していないもの: 性能の測定（**性能未確認**。利用者の決定による）、`npm run quality`、実際の
  端末での確認、実際の大きさの地図での見え方（`M-HAND-008`、`M-HAND-009`）。
- commitの後（`b159856`。追跡fileに変更が無い作業ツリー）に流したもの: `npm run test:a11y`は、
  2件通過。`npm run test:browser:functional`（4並列、再試行なし）は、628件通過、54件skip。この2つは、
  共有を無効にしたbuildの検査で、今回の変更が、共有していないときの画面を変えていないことの確認に
  なる。性能の合格には、読み替えない。
- 画面の画像（決定の後。6枚）は、作業ツリーの`artifacts/ui-shots-stage7-decisions/`にある（gitには
  入れていない）。

### 11.24 side menuのeventの行の数の書き方（2026-12-19）

`SHR-DEC-099`の作業（11.20）で、side menuのeventの行の「3日・120品目」を、「3日・120アイテム」に
していた。数え方の言葉でもあるので、「120件」とするかどうかを、利用者へ報告して、答えを待っていた。

- 利用者の答え（2026-12-19）: 「side menuは「120件」方式でお願いします」。`SHR-DEC-120`を振った
  （要件8.1）。
- 変えたもの: `src/features/app-shell/components/AppSideMenu.tsx`の1行（「N日・Nアイテム」→「N日・N件」）。
  共有機能の外の、appの画面の文で、共有していないeventでも出る。利用者の決定による、文だけの変更で、
  画面の作りと動きは、変えていない。同じmenuの、地図のブロックの数（「115件」）と、同じ書き方になった。
- 足した試験: `AppSideMenu.integration.test.tsx`の1件（「3日・120件」と出て、「アイテム」が出ない
  こと）。この行の文を写した試験は、ほかに無かった（`tests/browser`にも無い）。
- 変えていないもの（side menuではないので、決定の外とした。実装した者の解釈である）: 経路の診断の
  「場所未確認 2アイテム」「東A-12（2アイテム）」（`RouteDiagnosticsOverlay.tsx`、`routeDiagnostics.ts`）。
  性能の試験のspecも、変えていない。
- 検査（2026-12-19。commitの前の作業ツリー）: `npm run typecheck`、`npm run lint`、整形の検査
  （`.claude/`を除いた指定）、`npm run test:encoding`、`npm run verify:test-project-membership`は、通過。
  `npm run test:integration`は、1866件通過、88件skip。開発用のserver（5173番）で、作り物のevent
  （2日、2件）を作り、side menuの行が「2日・2件」と出ることを、画面で見た。
- 流し直していないもの: `npm run test:browser:functional`と`npm run test:a11y`（この行の文を見る
  試験が無いため。前の結果は、11.23）。性能は、測っていない（**性能未確認**）。

### 11.25 段8の記録（2026-12-19）

限数の引継ぎの画面を作った（11.3の表の段8。要件`SHR-HAND-012`、`013`。設計19.7の1〜4）。rules、
共有専用のdatabaseのversion、server契約（`sharing-fs-v3`）、`ShoppingItem`・XLSX・backupの形は、
変えていない。「残り」の扱い（段9。`SHR-HAND-014`）には、進んでいない。

実装の前に、利用者へ、例と選択肢を添えて3点を尋ね、実装の後に、新しい文と、残った1点を尋ねた。
決定は、1点に1つの番号で、`SHR-DEC-121`〜`126`である（次の番号は、`SHR-DEC-127`）。

| 番号          | 尋ねた点                                                                                                        | 利用者の答え（そのまま）                                                                                                                                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-121` | 1. 「残り」の印の文字（A「託 残り3」、B「受託 残り3」、C「残り3」）                                             | 「Aを基本として限数アイテムは購入数の分子と分母が同数にならない限り受託アイテム一覧から消さないようにしてください」（前半）                                                                                                                             |
| `SHR-DEC-122` | （上の答えの後半）                                                                                              | 同上（後半）。`SHR-DEC-107`のうち、「限数」で外すとした部分を改める                                                                                                                                                                                     |
| `SHR-DEC-123` | 2. 買い足したときの数の入れ方                                                                                   | 「今回の数＋合計へ切り替え可 (Recommended)」                                                                                                                                                                                                            |
| `SHR-DEC-124` | 3. 「事後通販･頒布可否確認」の画面のbuttonの名前（A「記録してメンバーへ渡す」、B「メンバーへ渡す」、C「渡す」） | 「記録後誰かに渡す」                                                                                                                                                                                                                                    |
| `SHR-DEC-125` | 段8の画面の文（windowの説明の文、入力の画面の文）                                                               | windowの説明: 「基本はAで良いですが限数アイテムを受託した人が買っても予定購入量に満たなかった場合、再委託できる状態なので厳密には「予定数購入するか委託するまで一覧に残る」という旨の文にしてください」。入力の画面: 「この文で確定する (Recommended)」 |
| `SHR-DEC-126` | 買った数が未入力の限数の受託アイテムの印                                                                        | 「印を出さない (Recommended)」                                                                                                                                                                                                                          |

確定した文（`SHR-DEC-125`）:

- 受託アイテムのwindowの説明（`ENTRUSTED_LEAD_TEXT`。`SHR-DEC-103`、`118`で確定した文を改めた）:
  「メンバーから受け取って、まだ用を済ませていないアイテムです。購入状態を「購入済」「売切」「欠席」に
  したアイテムは、この一覧を閉じたときに、一覧から外れます（実行リストには残ります）。「限数」の
  アイテムは、予定の数を買い終える（「購入済」になる）か、別のメンバーへ渡すまで、一覧に残ります。
  「後回し」「遅参」でも外れません。」（利用者の「委託するまで」は、画面の言葉「別のメンバーへ渡す」で
  書いた。実装した者の言い換えである）
- 残りの印: 「託 残り3」。触れたとき・目に見えない文は、「受託アイテムです。予定5のうち、残りは3です」。
- 限数の入力: 「これまでの購入数 2」「今回の購入数」「合計 3 ／ 予定 5（残り 2）」「合計 - ／ 予定 5」
  「合計 5 ／ 予定 5（残りなし）」「合計 6 ／ 予定 5（予定より 1 多い）」「合計で入力する」
  「今回の購入数で入力する」「今回の購入数を入力してください」「今回の購入数は整数で入力してください」
  「今回の購入数は1以上で入力してください」。
- 「事後通販･頒布可否確認」の画面のbutton: 「記録後誰かに渡す」。

作ったもの（設計19.7の「段8で作ったもの」に、作りを書いた）:

- 残りの数と印の文（`domain/handoffMarks.ts`）、受託アイテムかどうかを1つのitemについて読むhook
  （`hooks/useSharingBridgeState.ts`の`useItemHeldInTrust`）。
- 行の印`SharingEntrustedRemainingMark`、入力の画面が読む部品`SharingHeldInTrustProbe`、
  「記録後誰かに渡す」の`SharingHandoffAfterCheckButton`（3つとも、`components/SharingHandoffMark.tsx`。
  起動時のbundleへ入れてよい共有の画面は、`config/architecture-policy.json`で決まっているので、新しい
  fileにせず、既に入っているこのfileへ置いた。policyは、変えていない）。
- 「用が済んだ」の判断（`domain/handoffs.ts`の`purchaseDealsWithItem`）から、「限数」と、限数の買った
  数の変更を外した（`SHR-DEC-122`）。
- 受託アイテムのwindowの説明の文（`domain/handoffTexts.ts`）。

共有機能の外のcodeに触れた所（どれも、共有していないeventと、共有を無効にしたbuildでは、動きも
見え方も変わらない。`SHR-HAND-018`）:

- `src/components/ShoppingItemCard.tsx`（listの行）: 共有の印の並びの左に、残りの印を1つ足した
  （機能フラグがONのbuildだけ。追っているroomの外と、限数でないitemでは、contextを1つ読むだけで、
  何も描かない。限数のitemだけが、受託アイテムかどうかを購読する）。
- `src/components/LimitedPurchaseDialog.tsx`（限数の入力）: 受託アイテムで、買った数があるときの形を
  足した。受託アイテムかどうかを読む部品は、dialogを開いている間だけ置く（閉じたdialogは、行ごとに
  あるので、何も読まない）。機能フラグがOFFのbuildでは、この部品は入らず、形は変わらない（試験では、
  形を確かめるために読む。`app/state/itemEntryRules.ts`と同じ書き方）。入力欄は、同じ要素を使う
  （今ある試験が見ている、最初のfocusと、入力欄の順は、変わらない）。
- `src/components/PostEventDistributionCheckDialog.tsx`（「事後通販･頒布可否確認」）: 操作を1つ足せる口
  （`extraAction`。任意）と、buttonの並びが折り返せる指定（`flex-wrap`）を足した。渡されなければ、
  今までと同じ2つのbuttonである。
- `src/components/postEventHandOver.tsx`（新規）: 上の口へ渡す共有の操作。機能フラグがOFFのbuildでは、
  何も渡さない。
- `src/components/ShoppingList.tsx`、`src/components/FocusMode.tsx`: 「事後通販･頒布可否確認」の画面へ、
  上の操作を渡す1行と、importの1行を、それぞれ足した。focus modeの応答の計算、listの行の並べ替え、
  地図を描くcode、`src/App.tsx`には、触れていない。
- `utils/purchaseQuantity.ts`、`utils/limitedPurchaseIntent.ts`は、変えていない（保存するのは、今までと
  同じ合計の値）。

実装した者の解釈（利用者の言葉から決めた所。違っていれば、直す）:

- `SHR-DEC-122`: 未購入のまま受け取ったitemを、受け取った人が限数にしたときも、受託に残る。限数の
  受託アイテムを「売切」「欠席」にしたときは、今までどおり外れる（買った数は、今までどおり消える）。
  買い終えられないまま終えるときは、「受託を終える」を押す（windowの下の説明の文は、変えていない）。
- `SHR-DEC-123`: 「今回の購入数」の形は、受託アイテムで、これまでに買った数（1以上、予定の数量より
  小さい）があるときだけである。未購入のまま受け取ったitemを、初めて限数にするときは、今までの形
  （実購入数）で開く。`SHR-DEC-115`（段8まで、今までと同じ入力を出す）は、これで終わった。
- `SHR-DEC-124`: 対象が複数の画面では、選んでいるitemのうち、限数で、この端末の実行列にあるものを、
  1回の相手選びで渡す（設計19.7のとおり）。回答を選ばずに押したときは、「記録」と同じく、「未確認」で
  記録する。buttonは、「キャンセル」「記録」の左に置き、狭い画面では、1段目に、幅いっぱいで出る。
- 残りの印は、listの行と、受託アイテムのwindowの行（同じcard）に出る。focus modeのcardにも、出る
  （focus modeのcardは、listの行と同じ部品である。この記録には、はじめ「focus modeのcardには、今、
  共有の印がどれも無いので、出ない」と書いていたが、確かめずに書いた誤りだった。段9の画面の試験で、
  出ることを確かめた。11.29）。

残る限り:

- 「記録後誰かに渡す」は、相手を選ぶdialogを開ける場所（同期のicon）が画面に無いときは、出ない。
  行の「メンバーへ渡す」も同じ条件である（段6から）。最初に、ここへ「headerを隠す設定のときは、
  出ない」と書いたが、誤りだった（同期のiconは、headerが無い間、footerか画面の隅へ移る）。
  2026-12-19に確かめて、改めた（11.26）。
- 設定で「事後通販･頒布可否確認」を止めているとき、listの「編集」modeでは、この画面が出ないので、
  行の操作から渡す（`SHR-DEC-055`のとおり）。
- 「これまでの購入数」は、入力の画面を開いている間も、そのitemの今の数に従う（開いている間に、
  ほかの人の買い足しが届くと、表示と合計が変わる。知らせる表示は、無い）。保存と、ほかの人の記録が
  重なったときは、今の競合の扱いになる（設計19.7）。
- 今回より前からある点: 「事後通販･頒布可否確認」の、複数のitemの画面のcheckboxに、名前が無い
  （axeの`label`）。今回は、直していない（共有機能の外の、前からある画面の作りのため。別の作業の
  候補である）。

足した試験（検証計画6.2fの「段8で作った試験」に、内容を書いた）: `domain/handoffMarks.test.ts`（unit。
新規）、`components/SharingLimitedCarry.integration.test.tsx`（integration。新規。19件）、
`tests/sharing-browser/sharing-limited-carry.spec.ts`（2つのbrowser。新規）。期待を改めた試験:
`domain/handoffs.test.ts`と`data/sharingSync.handoffs.test.ts`の、限数で受託が終わるとしていた4件
（`SHR-DEC-122`による。今ある試験は、ほかに変えていない）。

検査（2026-12-19。commitの前の作業ツリー。1つずつ流した）:

| 検査                                     | 結果                                       |
| ---------------------------------------- | ------------------------------------------ |
| `npm run typecheck`                      | 通過                                       |
| `npm run lint`                           | 通過（warning 0件）                        |
| 整形の検査（`.claude/`を除いた指定）     | 通過                                       |
| `npm run test:encoding`                  | 通過（1499 file）                          |
| `npm run verify:architecture`            | 通過（495 file。baselineの例外は0件）      |
| `npm run verify:test-project-membership` | 通過（425 file）                           |
| `npm run test:unit`                      | 4633件通過、70件skip（emulatorが要る試験） |
| `npm run test:integration`               | 1885件通過、88件skip                       |
| `npm run test:worker`                    | 309件通過                                  |
| `npm run test:sharing-rules`             | 358件通過（rulesは、変えていない）         |
| `npm run test:sharing-client`            | 70件通過                                   |
| `npm run test:sharing-browser`           | 37件通過（5.2分。再試行なし）              |

- 新しいspecは、通るまでに2回、試験の書き方を直した（放射状メニューの項目の名前、「記録」のbuttonの
  指定）。製品のcodeは、その間、変えていない。
- 構成の検査（`application-startup-no-sharing-screens`）で、最初に作った新しい部品のfileが、起動時の
  bundleへ入ってはならない所に当たったので、既に入っている`SharingHandoffMark.tsx`へ移した（policyは、
  変えていない）。
- 画面の画像5枚を、`artifacts/ui-shots-stage8/`に置いた（gitには入れていない）。
- 実行していないもの: 性能の測定（**性能未確認**。`SharingEntrustedRemainingMark`を、listの行の
  cardへ足した。追っているroomの外では、contextを1つ読むだけである）、`npm run quality`、実際の端末での
  確認。
- commitの後（`a5c1819`。変更の無い作業ツリー）に流したもの: `npm run test:a11y`は、2件通過。
  `npm run test:browser:functional`は、628件通過、54件skip（13.1分。再試行なし）。どちらも、共有を
  無効にしたbuildの検査で、段8の画面そのものは、出ない（共有していないときの動きが変わらないことを見る）。

### 11.26 段8の「残る限り」の2点の訂正と、足した試験（2026-12-19）

利用者の指示（2026-12-19）: 「残る限りの前者2つの取扱いを変更したいと思います」。前者2つは、段8の
報告に書いた、次の2点である。

1. headerを隠す設定のときは、「記録後誰かに渡す」が出ない。
2. focus modeの画面で「記録後誰かに渡す」を押す試験が無い。

選択肢を尋ねる前に、今の作りを確かめた結果、製品のcodeを変えずに、2点とも無くなった。利用者には、
この結果を報告した（決定の番号は、振っていない。動きを決め直した点が無いため）。

- 1は、誤りだった。同期のicon（相手を選ぶdialogを描く所）は、`src/App.tsx`が、headerとは別に置いて
  いて、headerが無い間は、footerの空きか、画面の隅（floating）へ移る。headerを隠しても、dialogは
  描かれ続け、「記録後誰かに渡す」も、行の「メンバーへ渡す」も、出る。報告と、11.25・設計19.7・
  trace matrixの記述を改めた。同期のiconが画面に無いのは、共有を止められて読むだけになったevent
  （`sharedEventReadOnly`）と、iconのcodeを読み込み終える前の短い間だけである。
- 2は、試験を足した。`tests/sharing-browser/sharing-limited-carry.spec.ts`の2つ目の試験で、hostが、
  設定（`uiVisibilitySettings`）で、「実行」modeとfocus modeのheaderとtabの行を隠し、
  - 「実行」modeのlist（`header`の要素が画面に無い）で、itemを限数にして、「記録後誰かに渡す」を押し、
    申し出がserverへ書かれること
  - focus mode（同じく、`header`が無い）で、訪問先のitemを限数にして、同じbuttonを押し、相手を選ぶ
    dialogがfocus modeの上に開き、申し出が書かれ、閉じた後もfocus modeが残ること
    を見る。このために、試験のeventの2つ目のitemの予定の数を、5にした（1つ目の試験の結果は、同じ）。

変えたもの: 上のspecと、文書（設計19.7、検証計画6.2f、trace matrix、この計画書）だけである。製品の
code（`src/`）は、変えていない。

検査（2026-12-19。commitの前の作業ツリー）:

- `npm run test:sharing-browser -- tests/sharing-browser/sharing-limited-carry.spec.ts`: 2件通過
  （28.8秒。通るまでに2回、試験の書き方を直した。headerを隠すと、eventの見出しも画面に無いこと、
  modeを変えると、「画面要素をすべて表示」が元へ戻ること）。
- 整形の検査（`.claude/`を除いた指定）、`npm run test:encoding`、`npm run lint`、`npm run typecheck`: 通過。
- 流し直していないもの: 共有のbrowserの試験の全体、unit・integration・workerなど（製品のcodeを
  変えていないため。結果は、11.25のまま）。性能は、未確認のままである。

残る点: 複数のitemをまとめて確認する画面（「全限数」など）で「記録後誰かに渡す」を押すことは、
integrationの試験では見ているが、実際のappの画面の試験は、無い（同じ日に足した。11.27）。

### 11.27 複数のitemの画面で「記録後誰かに渡す」を押す試験（2026-12-19）

利用者の指示（2026-12-19）: 「残る点も対処したいと思います」。11.26の「残る点」である。

`tests/sharing-browser/sharing-limited-carry.spec.ts`へ、試験を2つ足した（listの「実行」modeと、
focus mode）。試験のeventの1つ目と2つ目のitemを、同じスペース（東A-01a）に置き、スペースの「全限数」を
押して、2つのitemの買った数を順に入れる。開いた「事後通販･頒布可否確認」の、複数のitemの画面で、

- 「記録後誰かに渡す」が出ること。itemを1つも選んでいない間は、出ないこと
- 押すと、相手を選ぶdialogに2つのitemが並び、相手を1回選ぶと、「2件の申し出を送りました。」と出て、
  2つの申し出がserverへ書かれること（`open`）。2つのitemが、serverでも、買った数2の限数であること
- focus modeでは、閉じた後も、focus modeが残ること

を見る。このために、spec の中の、eventを共有するまでの手順（`shareBetween`）が、itemの置き方を
受け取れるようにした。製品のcode（`src/`）は、変えていない。

検査（commitの前の作業ツリー）: 上のspecは、4件通過（40.7秒。1回目で通った）。`npm run typecheck`、
`npm run lint`、整形の検査（`.claude/`を除いた指定）、`npm run test:encoding`は、通過。共有のbrowserの
試験の全体と、unit・integration・workerなどは、流し直していない（製品のcodeを変えていないため）。
性能は、未確認のままである。

残る点: 複数のitemの画面で、一部のitemだけを選んで押すこと、「全売切」で開く画面に限数のitemが
混ざる場合は、integrationの試験では見ているが、実際のappの画面の試験は、無い（同じ日に足した。
11.28）。今回より前からある、この画面のcheckboxに名前が無い点（axeの`label`）は、直していない（11.25）。

### 11.28 残っていた画面の試験と、見つけて直した不具合（2026-12-19）

利用者の指示（2026-12-19）: 「まだ実際の画面の試験が無いものを対処したいと思います」。11.27の
「残る点」の2つである。

見つけて直した不具合（段8で作った「記録後誰かに渡す」の不具合。決定の番号は、振っていない。設計19.7の
「売切だけのときは、出ない」のとおりに直しただけで、動きを決め直した点が無いため）:

- 「全売切」で開く画面を調べると、限数のitemが画面に入る道が、1つだけあった。focus modeで、地図の
  マスから、訪問先でないスペースを一時的に開いたとき（「一時表示・全フェーズ」）の「全売切」は、
  限数のitemも売切にし（買った数は消える）、押す前のitemのまま、「事後通販･頒布可否確認」の画面を
  開く。buttonは、画面が持つ、開いたときのitemで決めていたので、売切にした直後のitemに
  「記録後誰かに渡す」が出て、押すと、売切のitemを申し出る画面が開いた。
- 直し方: buttonが、itemの今の状態で決めるようにした。`src/components/postEventHandOver.tsx`の
  `postEventHandOverAction`を、itemを読み直す関数を受け取る`postEventHandOverFor`に改め、
  `src/components/ShoppingList.tsx`と`src/components/FocusMode.tsx`が、今ある`getLatestItemById`を渡す
  （それぞれ、importの1行と、渡す1行）。`postEventHandOver.tsx`は、`LimitedPurchaseDialog.tsx`と同じく、
  試験でも共有の部品を読むようにした（機能フラグがOFFのbuildに入らないことは、同じ）。
- listの「全売切」と、focus modeの訪問先の「全売切」は、限数のitemを変えず、画面にも出さない
  （今ある動き）。この2つでは、直す前から、buttonは出なかった。

足した試験:

- `tests/sharing-browser/sharing-limited-carry.spec.ts`へ4つ（specは、8件になった）。
  - 複数のitemの画面で、一部のitemだけを選んで押すと、選んだitemだけが申し出られること。
  - 限数のitemがあるスペースの「全売切」で、buttonが出ず、限数のitemが変わらないこと（listの「実行」
    modeと、focus modeの訪問先）。
  - focus modeの地図のマスから開いたスペースの「全売切」で、2つのitemが売切になり、buttonが出ない
    こと。修正を外して流すと、この試験だけが、buttonが出て落ちることを、確かめた（7件通過、1件失敗。
    その後、修正を戻した）。
- `src/components/FocusMode.postEventHandOver.integration.test.tsx`（新規。2件）と、
  `SharingLimitedCarry.integration.test.tsx`へ2件（検証計画6.2f）。

共有機能の外のcodeに触れた所: `ShoppingList.tsx`と`FocusMode.tsx`の、上の2行ずつ（段8で足した行を、
改めた）。listの行、地図を描くcode、focus modeの応答の計算、`src/App.tsx`、rulesは、変えていない。
共有していないeventと、機能フラグがOFFのbuildでは、動きは変わらない。

検査（commitの前の作業ツリー。1つずつ流した）:

| 検査                                     | 結果                                  |
| ---------------------------------------- | ------------------------------------- |
| `npm run typecheck`                      | 通過                                  |
| `npm run lint`                           | 通過（warning 0件）                   |
| 整形の検査（`.claude/`を除いた指定）     | 通過                                  |
| `npm run test:encoding`                  | 通過                                  |
| `npm run verify:architecture`            | 通過（495 file。baselineの例外は0件） |
| `npm run verify:test-project-membership` | 通過（426 file）                      |
| `npm run test:unit`                      | 4633件通過、70件skip                  |
| `npm run test:integration`               | 1889件通過、88件skip                  |
| `npm run test:worker`                    | 309件通過                             |
| `npm run test:sharing-browser`           | 44件通過（6.2分。再試行なし）         |

- `npm run test:sharing-rules`と`npm run test:sharing-client`は、流し直していない（rulesと、共有の
  dataのcodeを、変えていないため。結果は、11.25のまま）。
- 地図の試験は、通るまでに3回、試験の書き方を直した（押す場所、今の訪問先へは一時移動できないこと、
  閉じるbuttonの指定）。
- 実行していないもの: 性能の測定（**性能未確認**）、`npm run quality`、実際の端末での確認。
- commitの後（`09c0560`。変更の無い作業ツリー）に流したもの: `npm run test:a11y`は、2件通過。
  `npm run test:browser:functional`は、628件通過、54件skip（12.8分。再試行なし）。どちらも、共有を
  無効にしたbuildの検査である（listとfocus modeの、共有していないときの動きが変わらないことを見る）。

残る点: 今回より前からある、複数のitemの画面のcheckboxに名前が無い点（axeの`label`）は、直して
いない（11.25）。

### 11.29 段9: 受託中の限数のitemを「残り」として数える（2026-12-19）

「残り」の扱いを作った（11.3の表の段9。要件`SHR-HAND-014`。設計19.7の5と「段9で作ったもの」）。rules、
共有専用のdatabaseのversion、server契約（`sharing-fs-v3`）、`ShoppingItem`・XLSX・backupの形は、
変えていない。新しい画面と、新しい画面の文は、無い（数え方と色が変わるだけである）。段10には、進んで
いない。

実装の前に、利用者へ、例と選択肢を添えて4点を尋ねた。

| 番号          | 尋ねた点                                            | 利用者の答え（言葉のまま）   | 実装                                                                                         |
| ------------- | --------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------- |
| `SHR-DEC-127` | いつまで「残り」として数えるか（買い足して3/5の後） | 「受託している間ずっと残り」 | 受託アイテムで、限数で、買った数が入っている間、ずっと。受託が終わると、今までの数え方に戻る |
| `SHR-DEC-128` | footerの「残りの合計」の金額                        | 「残りの冊数の分を足す」     | 単価 × （予定の数量 − 買った数）を足す。「N / M 件購入済み」には、数えない                   |
| `SHR-DEC-129` | スペースを離れるときの確認・通知に含めるか          | 「含めない」                 | 確認と通知のcodeは、変えていない                                                             |
| `SHR-DEC-130` | focus modeのcardに「託 残り3」の印を出すか          | 「集中モードにも出す」       | codeは、足していない（下の「段8の記録の誤り」。段8から、出ていた）                           |

作ったもの（設計19.7の「段9で作ったもの」に、同じ内容がある）:

- 共有を知らない側に、「引継ぎ中のitem」の集合を置いた。`src/utils/carriedOverItems.ts`（型、空の集合、
  残りの数）と、`src/app/state/carriedOverItems.ts`（集合を渡すcontextと、読むhook）。共有の側は、
  画面全体を包んでいる`SharingMarkScope`が、受託アイテムのIDの集合を、そのcontextで渡す。
- 数え方を変えた所: 実行列のfooter、focus modeのfooter、スペース一覧（実行列と、focus mode）、
  focus modeの地図のマス、focus modeの訪問先の見出しの色、focus modeの終わりの画面の件数。
- 変えていない所: スペースを離れるときの確認と通知（`SHR-DEC-129`）、次へ進むbuttonの点滅、
  focus modeの一時巡回の「残りスペース」の一覧、訪問先の順、phaseの切り替え、再開の位置、listの
  絞り込み。

指示と仕様から決められず、実装した者の解釈で決めた点（利用者の答えではない）:

- 対象は、「託 残りN」の印が出るitemと同じにした（受託アイテムで、限数で、買った数が1以上、予定の
  数量より小さい整数）。買った数が未入力の限数の受託アイテムは、今までどおり「限数未入力」として扱う
  （`SHR-DEC-126`と同じ考え）。未購入のまま受け取った受託アイテムは、もともと「未購入」である。
- 「未訪問として数える」所を、footerの2つの数とスペース一覧の区分（11.3の表のfile）のほかに、同じ区分を
  使っている、focus modeの地図のマス、訪問先の見出しの色、終わりの画面の件数へも広げた（同じitemが、
  画面によって「未購入」と「済」に分かれないようにするため）。
- focus modeの一時巡回の「残りスペース」の一覧には、含めていない（未購入・後回し・遅参のitemだけを
  並べる、別の差分の計算で、11.3の表にも無い）。含めるかどうかは、利用者に尋ねていない（下の
  「利用者の判断が要る点」）。
- 終わりの画面では、「購入済み」から外した分を、「未処理」（「全ての訪問先を確認しました」の画面）、
  「未購入」（「一時巡回を終了しました」の画面）に数えた。

共有機能の外のcodeに触れた所（どれも、集合が空のとき、今までと同じ結果になる。共有していないeventと、
機能フラグがOFFのbuildでは、集合は、いつも同じ空の集合である）:

| file                                                                                             | 変えたこと                                                                       |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `src/utils/carriedOverItems.ts`、`src/app/state/carriedOverItems.ts`                             | 新規                                                                             |
| `src/utils/executionVisitIndex.ts`                                                               | 2つの数（残りの合計、購入済みの数）の式。集合が変わったときに、2つの数を求め直す |
| `src/features/space-navigation/domain/statusSegments.ts`                                         | 区分を求める3つの関数に、集合を受け取る引数（省くと、今までと同じ）              |
| `src/features/space-navigation/domain/buildNavigatorEntries.ts`                                  | 集合を受け取って、区分の関数へ渡す                                               |
| `src/features/space-navigation/domain/navigatorEntriesProjector.ts`                              | 集合を受け取る。集合が変わったときは、全部のentryを作り直す                      |
| `src/features/space-navigation/hooks/useExecutionSpaceNavigator.ts`、`useFocusSpaceNavigator.ts` | 集合を読んで渡す                                                                 |
| `src/features/map/domain/focusCellState.ts`                                                      | 集合を受け取る。集合が変わったときは、全部のマスを求め直す                       |
| `src/components/FocusModeMapCanvas.tsx`                                                          | 集合を読んで、マスの計算へ渡す（描くcodeは、変えていない）                       |
| `src/components/FocusMode.tsx`                                                                   | 集合を読んで、訪問先の索引へ渡す（3行）                                          |
| `src/components/SummaryBar.tsx`                                                                  | 2つの数の式                                                                      |
| `src/components/focus/FocusModePanels.tsx`、`FocusModeStateViews.tsx`                            | 見出しの色の区分、終わりの画面の件数                                             |

`src/App.tsx`、listの行（`ShoppingItemCard.tsx`）、地図を描くcode、`ShoppingList.tsx`、
`utils/purchaseQuantity.ts`、`navigationGuard.ts`、`opportunisticNavigation.ts`は、変えていない。

途中で見つけて直したこと:

- はじめ、`SharingMarkScope`の下に、集合を読む部品を1つ足した。同期の状態の購読が、画面全体で2つに
  なり、今ある2件の試験（「共有していないeventでは、購読は1つ」。`SharingSync.integration.test.tsx`、
  `SharingPlacements.integration.test.tsx`）が落ちた。試験は変えずに、追っているroomと集合を、1つの
  購読で読む形（`useFollowedRoomScope`）に直した。使われなくなった`useFollowedRoomId`は、消した。

段8の記録の誤り（訂正した）:

- 段8の記録（11.25、設計19.7）に、「残りの印は、focus modeのcardには出ない（focus modeのcardには、
  共有の印がどれも無いため）」と書いていた。focus modeのcardは、listの行と同じ部品で、印は、段8から
  出ていた。確かめずに書いた誤りである。段9の画面の試験で、出ることを確かめ、記録を直した。
  `SHR-DEC-130`（focus modeにも出す）は、codeを足さずに、満たしている。

試験（検証計画6.2fの「段9で作った試験」）: unit 14件（新規の2 file）、integration 7件（今あるfileへ）、
2つのbrowser 1件（今あるspecへ。specは9件）。今ある試験は、変えていない。

検査（commitの前の作業ツリー。1つずつ流した）:

| 検査                                     | 結果                                  |
| ---------------------------------------- | ------------------------------------- |
| `npm run typecheck`                      | 通過                                  |
| `npm run lint`                           | 通過（warning 0件）                   |
| 整形の検査（`.claude/`を除いた指定）     | 通過                                  |
| `npm run test:encoding`                  | 通過                                  |
| `npm run verify:architecture`            | 通過（497 file。baselineの例外は0件） |
| `npm run verify:test-project-membership` | 通過（428 file）                      |
| `npm run test:unit`                      | 4647件通過、70件skip                  |
| `npm run test:integration`               | 1896件通過、88件skip                  |
| `npm run test:worker`                    | 309件通過                             |
| `npm run test:sharing-rules`             | 358件通過（rulesは、変えていない）    |
| `npm run test:sharing-client`            | 70件通過                              |
| `npm run test:sharing-browser`           | 45件通過（7.2分。再試行なし）         |

- 1回目の`test:integration`は、上の2件が落ちた（1894件通過、2件失敗）。直した後に、全部を流し直した
  結果が、表の値である。`test:sharing-rules`は、1回目の結果である（直したのは、画面のhookだけ）。
- `useFollowedRoomId`を消した後は、typecheck、共有のcodeのlint、共有のintegration（540件）を流し直した。
- 新しいbrowserの試験は、1回目で通った。
- 実行していないもの: 性能の測定（**性能未確認**）、`npm run quality`、実際の端末での確認。
- commitの後（`2bddd84`。変更の無い作業ツリー）に流したもの: `npm run test:a11y`は、2件通過。
  `npm run test:browser:functional`は、628件通過、54件skip（14.5分。再試行なし）。どちらも、共有を
  無効にしたbuildの検査である（footer、スペース一覧、focus modeの、共有していないときの動きが
  変わらないことを見る）。

性能を測らないことで残るrisk（`SHR-DEC-056`。11.3）:

- 段9は、性能試験群の対象の計算（訪問先の索引、スペース一覧のentry、focus modeの地図のマス）に触れた。
  足したのは、呼び出しごとの、集合の参照の比較1回と、限数のitemごとの、集合の大きさの比較1回である。
  共有していないeventでは、集合は、いつも同じ空の集合なので、差分の計算の道筋は、今までと同じである
  （今あるunitの試験の、作り直さないことの期待が、変えずに通る）。それでも、操作の反応の時間は、
  測っていない。
- 共有中は、受け渡しが成立・終了したとき（集合が変わったとき）に、スペース一覧のentryと、focus modeの
  地図のマスを、全部作り直す。itemの数が多いeventで、その1回がどれだけかかるかは、測っていない。

利用者の判断が要る点（仮に決めて、実装済み）:

1. focus modeの一時巡回の「残りスペース」の一覧に、限数の受託アイテムがあるスペースを含めるか
   （今は、含めていない）。
2. focus modeの終わりの画面で、限数の受託アイテムを「未処理」「未購入」に数えること。
3. focus modeの地図のマスと、訪問先の見出しの色も、「未購入」の扱いにしたこと。

### 11.30 段10: 退出・remove・終了の後始末、診断、読み書き回数の実測（2026-12-19）

退出・remove・終了のときに、申し出の文書をserverから消す処理と、残った人へのお知らせ、退出の確認の文、
診断情報の行を作り、読み書き回数をemulatorで測った（11.3の表の段10。要件`SHR-HAND-016`。protocol 5.7の
「段10で確定した細部」。設計19.8の「段10で作ったもの」）。rules、共有専用のdatabaseのversion、
`ShoppingItem`・XLSX・backupの形は、変えていない。server契約（`sharing-fs-v3`）の文書と遷移も、変えて
いない（clientが、今のrulesが許している削除を、退出・remove・終了の書込へ入れただけである）。段11
（test用projectでの確認と、productionの切り替え）には、進んでいない。push、PR、merge、deployは、して
いない。

実装の前に、利用者へ、例と選択肢を添えて3点を尋ねた。

| 番号          | 尋ねた点                                   | 利用者の答え（言葉のまま） | 実装                                                                                                          |
| ------------- | ------------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-131` | 相手がいなくなったときの、残った人への表示 | 「お知らせを出す」         | 下の「お知らせ」。文は、質問に添えた案のまま。itemは、実行リストへ自動では戻さない                            |
| `SHR-DEC-132` | 退出する人への確認の文                     | 「件数と結果を足す」       | 受け渡しの申し出か、受託アイテムがあるときだけ、確認の問いの下に、1つの段落を足す。文は、質問に添えた案のまま |
| `SHR-DEC-133` | 診断情報に足す行                           | 「追加の状態の行を足す」   | roomごとに「アイテムの追加: （状態） / 自分が追加 N件」。誰が、どのitemかは、含めない                         |

確定した文（質問に添えて、利用者が選んだもの）:

- 自分が出した申し出の相手、または、自分が答えられた申し出を出した人が、いなくなった:
  「（相手）がルームからいなくなったため、「（item）」の受け渡しの申し出は、無くなりました。」
- 渡したitemを受け取った人が、いなくなった: 「「（item）」を受け取った（相手）が、ルームから
  いなくなりました。このアイテムは、あなたの実行リストへ自動では戻りません。必要なときは、入れ直して
  ください。」
- 受託アイテムを渡した人が、いなくなった: 「「（item）」を渡した（相手）が、ルームからいなくなりました。
  受託アイテムから外れますが、あなたの実行リストには残ります。」
- 退出の確認に足す文（両方あるとき）: 「受け渡しの申し出が1件、受託アイテムが2件あります。退出すると、
  申し出は無くなります。受託アイテムは、渡した人の実行リストへは自動では戻りません（この端末の
  実行リストには残ります）。」
- 同（申し出だけ）: 「受け渡しの申し出が1件あります。退出すると、申し出は無くなります。」
- 同（受託アイテムだけ）: 「受託アイテムが2件あります。退出すると、渡した人の実行リストへは自動では
  戻りません（この端末の実行リストには残ります）。」

作ったもの（設計19.8の「段10で作ったもの」に、同じ内容がある）:

- 退出: 退出する人の端末が、roomの申し出を一覧で読み、自分が当事者のものを、退出と同じ書込で消す。
- remove: hostの端末が、対象のmemberが当事者の申し出を、removeと同じ書込で消す。
- 終了: hostの端末が、memberを消す前に、roomの申し出を全部消す。途中で止まっても、やり直せる。
- 消し残りの後始末: 当事者が1人も残っていない申し出を、hostの端末が、10秒待ってから消す。当事者が
  残っている申し出の片付け（`SHR-DEC-092`。段6）は、そのまま残した。
- お知らせ（`SHR-DEC-131`）: 上の3つの文。自分が出した申し出の相手がいなくなったときと、渡したitemを
  受け取った人がいなくなったときは、紫のappの通知も出す。ほかは、panelのお知らせだけである。
- 退出の確認の文（`SHR-DEC-132`）と、診断情報の行（`SHR-DEC-133`）。
- 読み書き回数の測定の想定の直し（下の「読み書き回数」）。

指示と仕様から決められず、実装した者の解釈で決めた点（利用者の答えではない）:

- 「当事者」に、「誰でも」の申し出を受けた人（`respondedByUid`）を含めた。protocol 5.7の決定の文は、
  `holderUid`と`takerUid`だけを挙げていたが、「誰でも」を受けた人は、`takerUid`に書かれない（段1、
  段4から、段10へ送られていた点。11.7）。rulesの`party`は、3つとも当事者として扱っている。
- 1つの書込に入れる申し出は、100件までにした。超える分は、退出・removeの書込の前に、別の書込で消す
  （先に消した後で、退出の書込が失敗すると、申し出だけが消えて、memberはroomに残る）。
- 退出の書込が、もう無い申し出を含んでいて断られたとき（rulesは、memberによる、無い文書の削除を
  通さない）は、一覧を読み直して、1回だけやり直す。2回目も断られたら、errorを出す（退出して
  いない。もう一度押すと、また読み直す）。
- 退出する端末が、申し出の一覧を読めないとき（期限切れのroomなど）は、申し出を消さずに退出する
  （routeの一覧と同じ扱い）。残った申し出は、残った当事者か、hostの端末が消す。
- お知らせは、端末が、申し出が使われなくなってから10秒の間に、当事者がmemberの一覧からいなくなった
  ときに出す。10秒より後に一覧の変化が届いた場合と、appを閉じていた間に起きた場合は、出ない
  （後者は、質問に書いて、利用者が選んだ）。退出と、hostによるremoveを、文では分けていない
  （どちらも「ルームからいなくなりました」）。
- 外された本人の端末には、何も足していない（今までどおり、「この共有ルームのメンバーではなくなって
  います」と出て、受け渡しの表示が消える）。
- 退出の確認の「申し出」は、自分が出したものと、自分だけに宛てたものを数えた。「誰でも」宛ての、
  ほかの人の申し出は、退出しても残るので、数えない。「受託アイテム」は、panelの「受託アイテム（N件）」と
  同じ数である。
- 足す文は、確認の問いと同じ段落へ続けずに、その下の、別の段落にした（太字の問いと、説明を分ける
  ため）。「この端末の結び付けを外す」、終了、「一覧から外す」の確認と、退出の前の「要確認がN件
  あります」「送らずに退出する」の問いには、足していない。そのtabがroomを追っていないとき（別のtabが
  送受信しているとき、など）は、数が分からないので、足さない。
- 診断情報の「自分が追加」は、自分のmember文書の`addedItemIds`の数にした（消したitemも数える。
  上限が数えるものと同じ）。hostの端末では、「アイテムの追加: -」と出る。
- 測定の想定（下）。

commitの後に見つけて直したこと（`ae662e4`の後。同じ日）:

- appの通知は、画面に1つだけ出て、後から出たものが、前のものを置き換える（今までの作り）。相手が
  いなくなったときに、通知つきのお知らせが2つ同時に出ると（自分が出した申し出が無くなった、と、渡した
  itemを受け取った人がいなくなった）、はじめの作りでは、後者が先に出て、前者に置き換えられていた
  （画面の画像で気づいた）。後者は、「入れ直してください」と、利用者の操作を求める文なので、後者が
  最後に出て、画面に残るように、出す順を直した（`handoffDepartureNotices`）。panelのお知らせには、
  今までどおり、両方が残る。unitを1件足し、2つのbrowserの試験の、通知の期待を、後者の文に改めた。
  直した後に流したもの: typecheck、lint、`test:unit`（4676件通過、71件skip）、2つのbrowserの
  spec（`sharing-handoff-screens.spec.ts`。3件通過）。ほかの検査は、流し直していない（変えたのは、
  お知らせを並べる順だけである）。
- 渡したitemを受け取った人がいなくなったお知らせが、同時に2件以上あるときは、最後の1件だけが、
  画面の通知に残る（ほかは、panelのお知らせで読む）。

共有機能の外のcodeに触れた所: 無い。変えたのは、`src/features/sharing/`（`data/roomService.ts`、
`sharingServerApi.ts`、`firebaseSharingApi.ts`、`sharingHandoffSync.ts`、`domain/handoffs.ts`、
`handoffTexts.ts`、`diagnostics.ts`、`components/RoomDetail.tsx`、`sharingUi.tsx`、
`hooks/useSharingSession.ts`）、試験用のserver（`src/test/sharingFakeServer.ts`）、試験、
`firebase/measure/measure-emulator.mjs`、文書である。`src/App.tsx`、listの行、地図を描くcode、
focus modeのcode、`firebase/firestore.rules`、`data/sharingRoomActions.ts`は、変えていない。

画面について確かめたこと:

- 読み上げ用の領域（`role="status"`、`aria-live`）は、足していない。退出の確認に足した段落は、確認の
  groupと「やめる」のbuttonの説明（`aria-describedby`）に入れた。focusは、今までどおり「やめる」へ
  移る（integration）。
- 幅375pxで、足した段落が、画面の幅に収まること（2つのbrowser）。お知らせは、文で伝え、色だけには
  頼っていない。
- 画面の画像（gitには入れていない）: `artifacts/ui-shots-stage10/`。

試験（検証計画6.2fの「段10で作った試験」）: unit 28件（今ある6 fileへ。commitの後の直しで、さらに1件）、
integration 1件、emulator 1件
（`roomService.emulator.test.ts`）、2つのbrowser（今あるspecの、退出の場面を改めた）。期待を改めた、
今ある試験は、2件である（removeの、serverへの呼び出しの並びに`listHandoffs`が入った。診断情報の文に
「アイテムの追加: -」の行が入った）。2つのbrowserの試験の、退出の場面は、「hostの端末が、後で消す」から、
「退出の書込が、同時に消す」へ、期待を改めた（弱めていない。確かめる点は、増えた）。

検査（commitの前の作業ツリー。1つずつ流した）:

| 検査                                     | 結果                                  |
| ---------------------------------------- | ------------------------------------- |
| `npm run typecheck`                      | 通過                                  |
| `npm run lint`                           | 通過（warning 0件）                   |
| 整形の検査（`.claude/`を除いた指定）     | 通過                                  |
| `npm run test:encoding`                  | 通過                                  |
| `npm run verify:architecture`            | 通過（497 file。baselineの例外は0件） |
| `npm run verify:test-project-membership` | 通過（428 file）                      |
| `npm run test:unit`                      | 4675件通過、71件skip                  |
| `npm run test:integration`               | 1897件通過、88件skip                  |
| `npm run test:worker`                    | 309件通過                             |
| `npm run test:sharing-rules`             | 358件通過（rulesは、変えていない）    |
| `npm run test:sharing-client`            | 71件通過                              |
| `npm run test:sharing-browser`           | 45件通過（6.5分。再試行なし）         |

- 実行していないもの: 性能の測定（**性能未確認**）、`npm run quality`、実際の端末での確認、実際の
  Firestoreでの確認（段11）。
- 途中で流したもの: 足した試験は、どれも、1回目で通った（emulatorの1件、2つのbrowserの改めた場面を
  含む）。2つのbrowserのspec（`sharing-handoff-screens.spec.ts`）は、印が消えることの確認を足した後に、
  もう1回流して、3件とも通った。
- commitの後の検査（`a885653`。変更の無い作業ツリー）: `npm run test:a11y`は、2件通過。
  `npm run test:browser:functional`は、628件通過、54件skip（12.8分。再試行なし）。どちらも、共有を
  無効にしたbuildの検査である（共有していないときの動きが変わらないことを見る）。`test:a11y`は、
  1つ目のcommit（`ae662e4`）の後にも流して、2件通過だった。
- commitは、2つである。`ae662e4`（source、試験、文書、測定の記録）と、`a885653`（下の「commitの後に
  見つけて直したこと」）。

読み書き回数（emulator。運用計画8.6の「`sharing-fs-v3`の作りで測った値」に、表と内訳がある。生の結果は、
`artifacts/sharing-v3-measurement-20261219/`。以前の測定の記録と同じく、commitに入れた）:

- 5人、300商品（hostが260件、4人のmemberが10件ずつ追加）、受け渡し50件、1人の退出、終了までの1日で、
  read 12,027（無料枠の24.1%）、write 2,122（10.6%）、delete 370（1.9%）だった。rulesが参照する文書の
  read（計算した値。3,950）を足すと、readは15,977（32.0%）になる。2026-12-14の測定は、read 8,700、
  write 1,781、delete 320だった。
- 測定のscript（`firebase/measure/measure-emulator.mjs`）の想定へ、memberによる追加、受け渡し（申し出、
  受諾、`done`と、それに伴うrouteの送信）、申し出の監視、退出での削除を足した。あわせて、今の実装に
  合わせて、2点を直した。routeは、選んだ1人だけでなく、自分以外の全員の分を監視する（2026-12-17の
  印の実装）。終了の前に、hostが消すものを一覧で読む分を、数える（以前の測定は、数えていなかった）。
- 増えた分で大きいのは、受け渡し（845）、routeの監視が全員分になった分（+605）、appの開き直し（+560）、
  受け渡しに伴うrouteの送信（650）、追加（480）である。最も多いのは、今までと同じく、最終確認時刻の
  更新（4,520）である。
- この想定では、1日に同じ規模のroomは、3つまで無料枠に収まる（今までの測定では、4つまで）。
- 回数は、想定である。emulatorの値であり、実際のFirestoreでは、測っていない。

性能を測らないことで残るrisk（`SHR-DEC-056`。11.3）:

- 段10は、listの行、地図を描くcode、focus modeの計算、買い物の操作の中心の計算に、触れていない。
  同期のsessionが、申し出の一覧を受け取るたびに、使わなくなった申し出を調べる処理（申し出の数に比例）が
  1つ増えた。操作の反応の時間は、測っていない。

残る限り:

- 退出の書込が、続けて2回断られると、退出できずに、errorが出る（もう一度押すと、読み直す）。
- 申し出が100件を超えるmemberの退出で、先の削除の後に、退出の書込が失敗すると、申し出だけが消える。
- appを閉じていた間に、受け渡しの相手がいなくなった場合は、お知らせが出ない（渡したitemが、誰の
  実行リストにも入っていないことは、候補の列の印が消えていることで分かる）。
- 終わった申し出（`done`、断られた、取り消された）の文書は、roomの終了、当事者の退出、同じ人による
  同じitemの申し出まで、serverに残る（今までと同じ）。appを開くたびに、全員が、残っている分を全部
  受け取るので、受け渡しの多いroomでは、readが増える（運用計画8.6）。

利用者の判断が要る点（仮に決めて、実装済み。または、今回は作っていない。2026-12-20に、4点とも
決まった。11.31）:

1. 退出の確認の「申し出」の数え方（自分が出したものと、自分だけに宛てたもの。「誰でも」宛ての、ほかの
   人の申し出は、数えない）。
2. 退出と、hostによるremoveを、お知らせの文で分けていないこと（どちらも「ルームからいなくなりました」）。
3. 終わった申し出の文書を、途中で消す処理を足すかどうか（今回は、足していない。足すと、appを開く
   たびのreadが減る。rulesは、当事者とhostによる削除を、今のままで通す見込みである）。
4. 1日に同じ規模のroomが3つまで、という見込みで、よいかどうか（最終確認時刻の更新の間隔
   `SHR-DEC-018`を延ばすと、readは減る）。

### 11.31 段10の判断が要る点の決定（2026-12-20）

11.30の「利用者の判断が要る点」の4点を、利用者が、例と選択肢を見て決めた。4点とも、今の作りのままと
なり、codeと試験は、変えていない。変えたのは、文書（要件8.1の決定の表、要件4.15、運用計画8.6、
trace matrix、この章）だけである。

| 番号          | 尋ねた点                                   | 利用者の答え（言葉のまま） | 実装                                                                                             |
| ------------- | ------------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------ |
| `SHR-DEC-134` | 退出の確認で数える「申し出」               | 「今のままにする」         | 変えない（退出すると消えるものだけを数える。「誰でも」宛ての、ほかの人の申し出は、数えない）     |
| `SHR-DEC-135` | 退出と、hostによるremoveの、お知らせの文   | 「今のままにする」         | 変えない（受け渡しのお知らせは「ルームからいなくなった」。今ある「退出しました。」も、変えない） |
| `SHR-DEC-136` | 終わった申し出の文書を、途中で消すか       | 「今のままにする」         | 変えない（roomの終了まで残す）                                                                   |
| `SHR-DEC-137` | 1日に同じ規模のroomは3つまで、という見込み | 「間隔は段11の後に決める」 | 変えない（最終確認時刻を書く間隔は、2分のまま。段11で、実際の数を見てから決める）                |

質問に添えた説明（選択肢を選ぶ材料として、利用者へ示したもの）:

- 134: 「誰でも」宛ても数えると、panelの件数とは合うが、「無くなります」の文と合わない分が出る。
- 135: 端末は、相手が自分で退出したのか、hostに外されたのかを、見分けられない（どちらも、memberの
  一覧から消えるだけである）。今あるお知らせ「（名前）さんが退出しました。」は、外された場合にも、同じ
  文で出ている。
- 136: 途中で消すと、渡した人の端末がつながっていない間に文書が消えたとき、その人の実行リストから
  外れなくなるおそれがある（今は、文書が残っているので、つながった時に外れる）。残すことで増えるreadは、
  測定の想定で、1日に約500（無料枠の約1%）である。
- 137: 最終確認時刻の更新は、readの約4割を占める。間隔を2分から5分へ延ばすと、測定の想定で、
  1 roomあたりのreadが約2,700減る見込みである（計算した値。測っていない）。「未確認」と出るのは、
  15分確認できないときなので、5分でも足りる。

段11へ送ったもの: 最終確認時刻を書く間隔（`SHR-DEC-018`）を延ばすかどうか（`SHR-DEC-137`）。実際の
projectで使ったread、write、deleteの数を見てから、利用者へ尋ねる。

検査: `npx prettier --check`（変えた文書）と`npm run test:encoding`は、通過。codeを変えていないので、
ほかの検査は、流し直していない（結果は、11.30の値のままである）。次の決定の番号は、`SHR-DEC-138`である。

### 11.32 段11の準備（2026-12-20）

利用者の指示（「段11の準備へ進める」）で、準備だけを行った。test用projectでの確認（rehearsal）と、
productionの切り替えは、**行っていない**。どのprojectへも、deployしていない。`sharingConfig/runtime`は、
書き換えていない。pushしていない。

準備の中で分かったこと（この章の前提が、変わっていた）:

- 11.4と、運用計画14.7は、「productionは`sharing-fs-v1`のまま。`sharing-fs-v2`は、mainへ入れていない」と
  書いていた。`git fetch`で見ると、`origin/main`は`f624662`で、2026-12-17の16:48に、
  `claude/sharing-multi-device-recovery`が入っていた（`sharing-fs-v2`）。mainの記録（運用計画14.6）では、
  同じ日の15:17に、productionへ、v2のrulesが置かれていた（gateは閉じたまま）。その先（受け付ける版の
  書き換え、v2のclientの配信、gateを開く）の記録は、どのbranchにも無かった。
- 利用者へ尋ねた結果（2026-12-20。答えは、言葉のまま）: 「v2 への切り替えを済ませた」。productionは、
  `sharing-fs-v2`で、共有を使える。開発機からは、production用projectを見ていない。行った日時、配信した
  commit、運用計画14.2の8（確認）と9（後始末）をどこまで行ったかは、聞いていない（運用計画15.5の1）。
- 帰結: `SHR-DEC-042`の「`sharing-fs-v1`から`sharing-fs-v3`へ、1回で切り替える」は、当てはまらなく
  なった。切り替えは、`sharing-fs-v2`から`sharing-fs-v3`になる。段取りの表（11.3）の段11を、「v2から
  v3」に改めた。11.4と、運用計画14章には、日付を付けた追記で、今の状態を書いた（元の文は、残した）。

利用者が決めた点（例と選択肢を見て。答えは、言葉のまま）:

| 番号          | 尋ねた点                               | 利用者の答え                   | 行ったこと                                               |
| ------------- | -------------------------------------- | ------------------------------ | -------------------------------------------------------- |
| `SHR-DEC-138` | mainの変更を、作業branchへ取り込む時期 | 「いま、手元で取り込む」       | 取り込み、検査一式を流し直した（下）                     |
| `SHR-DEC-139` | test用projectでの確認の範囲            | 「最小＋残ったルームの見え方」 | rehearsalの計画へ入れた（戻す手順は、通さない）          |
| `SHR-DEC-140` | 確認に使う端末                         | 「前回と同じ（PC＋Android）」  | 同上（hostは開発機のChrome、memberはAndroidのChrome）    |
| `SHR-DEC-141` | 「誰でも」宛ての申し出の確認           | 「2人で確かめる」              | 同上（同時に受けたときの動きは、実際のserverでは見ない） |

mainの取り込み（`46136c4`。手元だけ）:

- `origin/main`の5 commit（productionへv2のrulesを置いたscriptと記録、`vite`の8.2.6への更新、focus modeの
  試験の待ちの直し1件、mergeのcommit）を、merge commitで取り込んだ。
- 衝突は、運用計画の2か所だけだった。どちらの側も、14.6という節を書いていた。mainの「productionでの
  実施」を14.6のままにし、作業branchの「`sharing-fs-v3`への切り替えの方針」を14.7へ改めた。作業branchの
  側の参照（この文書の4か所と、運用計画の2か所）を、14.7へ直した。両方の文は、どちらも残した。
- 製品のcodeの差は、`package.json`と`package-lock.json`（`vite`）、`config/toolchain-versions.json`、
  `FocusMode.limitedInteraction.integration.test.tsx`（試験の待ち）だけである。

作ったもの:

- 運用計画15章（`sharing-fs-v3`への切り替えの手順の案。前提、何が変わるか、手順、戻し方、決まって
  いない点、rehearsalの計画）。運用計画の冒頭と14章に、日付を付けた追記。
- `artifacts/sharing-v3-switch-rehearsal-20261220/README.md`（rehearsalの計画と、記録の用紙。手順の表は、
  A: v2で共有中の状態を作る、B: 切り替え、C: 残ったv2のroomの見え方、D: v3での確認の18項目、E: 使用量、
  F: 片付け）。
- 同じfolderの`rules-cli.mjs`（test用projectへ、v2またはv3のrulesだけを置く。`check`は、手元のfile
  だけを見る。接続設定のproject IDが、production用のfileのものと同じなら、止まる）。`check`だけを
  流した: v2は542行（SHA-256の先頭は`5bcc72276fcc`。2026-12-17にproductionへ置いたものと同じ）、v3は
  689行、index定義は同じ。`deploy-v2`と`deploy-v3`は、実行していない。
- production用のscript（v3のrulesを置くもの）は、作っていない（運用計画15.3の0-3。mainへ入れるcommitが
  決まってから作る）。

読んで分かった、手順に関わる点（codeを読んだ結果。実機では、確かめていない）:

- `sharing-fs-v3`のrulesでは、v2のroomの、member文書の更新（`addedItemIds`が無い）と、itemの更新
  （`createdByUid`が無い）が通らない。v2のroomは、切り替えの後は続けられない。
- v3のclientは、v2のroomを追わず、「このアプリの版では、この共有を扱えません。アプリを更新してから、
  もう一度お試しください。」と示す見込みである。v3のclientには、合わない文である（更新しても、その
  roomは扱えない）。rehearsalで見てから、直すかどうかを、利用者に尋ねる。
- productionは、今、共有を使えるので、切り替えのときに、開いているroomが、ありうる（v2のrehearsalの
  ときは、gateが閉じていた）。

検査（`46136c4`に、上の文書と道具を足した作業ツリー。依存は、`npm ci`で入れ直した。`vite`は8.2.6）:

| 検査                                                                      | 結果                               |
| ------------------------------------------------------------------------- | ---------------------------------- |
| typecheck、lint、整形（`.claude/`を除く）、`test:encoding`、構成の検査2つ | 通過（文書と道具を足す前に流した） |
| `test:unit`                                                               | 4676件通過（71件skip）             |
| `test:integration`                                                        | 1897件通過（88件skip）             |
| `test:worker`                                                             | 309件通過                          |
| `test:sharing-rules`                                                      | 358件通過                          |
| `test:sharing-client`                                                     | 71件通過                           |
| `test:sharing-browser`                                                    | 45件通過（7.5分。再試行なし）      |

- 件数は、段10の値（11.30）と同じである。
- 文書と道具を足した後は、変えた文書の整形と、`test:encoding`を流し直した。道具（`rules-cli.mjs`）は、
  `artifacts/`にあり、lintと整形の対象の外なので、個別に、lint（`--no-ignore`）と整形を見た。
- commitの後の検査（`a15570a`。変更の無い作業ツリー）: `npm run test:a11y`は、2件通過。
  `npm run test:browser:functional`は、628件通過、54件skip（14.6分。再試行なし）。どちらも、共有を
  無効にしたbuildの検査である。件数は、段10の値と同じである。
- 実行していないもの: 性能の測定（**性能未確認**。`vite`の更新を含む）、`npm run quality`、実際の端末と
  実際のFirestoreでの確認（rehearsalが、それに当たる）。

次に要るもの（どれも、利用者の承認の後）: rehearsalの実行（test用projectへの、rulesのdeploy、buildの
配置、文書の削除。利用者の、loginと、consoleでの受付設定の書き換え）。その後に、push、PR、merge、
productionの切り替え（運用計画15.3）。次の決定の番号は、`SHR-DEC-142`である。

### 11.33 段11のrehearsal（test用project。2026-12-20）

利用者の承認（「確認を始める」。対象は、test用projectへの、rulesのdeploy3回、配信先へのbuildの配置2回、
最後の文書の削除1回）の後に、運用計画15.6の計画を、test用projectで1回通した（01:15から02:51。日本
時間）。productionには、触れていない。pushしていない。`sharingConfig/runtime`の書き換え（3回）、
login、consoleでの確認と使用量の読み取りは、利用者が行った。記録は、
`artifacts/sharing-v3-switch-rehearsal-20261220/README.md`（手順ごとの時刻と結果、見つけた点、
確かめられなかったもの、終わった後の状態）と、運用計画15.7にある。

- client: v2は`origin/main`の`f624662`、v3は作業branchの`0ca7087`。どちらも、一時作業ツリーで、test用
  projectの接続設定で作った（buildの中に、production用のproject IDは無い）。
- 結果: 手順の表のA（v2で共有中の状態を作る）、B（切り替え）、C（残ったv2のroomの見え方）、D（v3の
  機能。18項目）、E（使用量）、F（片付け）を通した。Dの18項目は、見込みと違う動きは無かった。
  見込みの書き方が誤っていたものが1つある（D3。memberの長押しのmenuには、hostのitemにも「編集」「削除」が
  出て、押すと文で断られる。「入口が無い」は、誤り）。
- 残ったv2のroom（`SHR-DEC-139`）: v3のclientは、eventを開くと「共有停止中」にして、「このアプリの
  版では、この共有を扱えません。アプリを更新してから、もう一度お試しください。」と示した（11.32の
  見込みどおり）。v3のclientのhostから、終了できた。
- 手順と違ったこと: eventは、新しく復元せず、hostに残っていた作り物のevent2つを使った。位置を決める
  画面のドラッグはD8で、地図は、受けた直後に開く画面で行った（PCの回のために、memberからhostへ1件
  渡した）。最後の文書の削除は、commandの1つがNodeの内部のerrorで落ちたので、3つとも流し直した。
- 操作のしかた: hostは、PCのChromeを、拡張機能経由で動かした。Androidは、adb経由で、端末のChromeを
  動かした。ドラッグと地図のタップは、browserのタッチ入力を送って行い、buttonと長押しは、ほとんどを
  scriptで行った。**実際の指での操作は、行っていない**。
- 使用量（利用者が読んだ）: 始める前は0、0、0。終わりは、読取746、書込289、削除182（最後の削除の前）。

見つけた点（直していない。利用者に尋ねるもの）:

1. 「アイテム追加」の画面からitemを1件足した後に、appが「1 items added.」を、browserの`alert`で出す（共有より前からある作り。
   `src/features/events/bulkAdd.ts`）。OKを押すまで画面が止まり、追加は、その間、serverへ送られない。
   memberによる追加で、会場で使う入口になる。
2. 残ったv2のroomに、v3のclientが示す文（「アプリを更新してから」）が、合っていない（運用計画15.5の3）。
3. 位置を決めた後も、スペース一覧の印の行が「▶ いまの位置（仮）」のままである。
4. memberが限数の買えた数を入れると、ほかの人には「…の金額またはメモを変更しました。」と出る。循環
   クリックで購入状態を進めると、通り過ぎた状態の数だけ、お知らせが並ぶ。
5. hostのtabが前面に無い間、memberのpanelに、hostが「しばらくアプリを開いていません」と出ていた（1回）。
6. 終了したroomを「一覧から外す」ときの確認が、退出のときと同じ文である。
7. 同期済みのときのpanelには、「共有を開く」が無い（診断情報は、メインメニューの「共有」から開く）。

検査: この節と、運用計画、対応表、READMEは、文書だけの変更である。変えた文書の整形と、
`npm run test:encoding`を流した。製品のcodeと試験は、変えていない（11.32の検査の結果が、そのまま
当てはまる）。性能は、測っていない（**性能未確認**）。

次に要るもの（どれも、利用者の承認の後）: 上の「見つけた点」の扱いの決定。push、PR、merge、production用の
script、productionの切り替え（運用計画15.3）。次の決定の番号は、`SHR-DEC-142`のままである（その後、11.34で
`142`〜`149`を使った）。

### 11.34 rehearsalで見つけた点の決定と、その実装（2026-12-20）

11.33の「見つけた点」と、残ったv2のroomに出る文を、利用者が、例と選択肢を見て、1点ずつ決めた
（2026-12-20。答えは、言葉のまま）。直したものは、手元の試験で確かめた。**実際のserverと、実際の
端末では、見ていない**（rehearsalの後の変更である）。どのprojectへも、deployしていない。pushして
いない。`firebase/firestore.rules`は、変えていない。

| 番号          | 尋ねた点                                   | 利用者の答え                       | 行ったこと                                                                                                                                          |
| ------------- | ------------------------------------------ | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-142` | itemを足した後の、browserの確認の箱        | 「止まらない通知にする」           | 追加の画面と取り込みによる、既存のeventへの追加を、appの通知（緑。約2秒）の「アイテムをN件追加しました。」にした。新しいeventへの取り込みは、下の注 |
| `SHR-DEC-143` | 前の版で作られたまま残ったroomの文         | 「前の版のルーム用の文にする」     | stopの理由に`room_outdated`を足し、同期のpanelと、roomの画面の「状態」に、hostによる終了を求める文を出す                                            |
| `SHR-DEC-144` | 位置を決めた後の印（「いまの位置（仮）」） | 「今のままにする」                 | 変えない                                                                                                                                            |
| `SHR-DEC-145` | 限数の買えた数を入れたときのお知らせ       | 「「購入数を変更しました」にする」 | 購入状態が同じで、買えた数が変わったときは、「…の購入数を 2/3 に変更しました。」と出す                                                              |
| `SHR-DEC-146` | 循環クリックで並ぶお知らせ                 | 「最後の1件にまとめる」            | 同じ人・同じitemの、購入状態のお知らせは、前のものを消して、最後の1件だけを残す                                                                     |
| `SHR-DEC-147` | 「しばらくアプリを開いていません」の表示   | 「文を直す」                       | 「最近アプリの画面を見ています」「しばらくアプリの画面を見ていません」にした。判定と、書く間隔は、変えていない                                      |
| `SHR-DEC-148` | 終了したroomを「一覧から外す」ときの確認   | 「「一覧から外す」の文にする」     | memberが、開いていないroomで押したときの確認の文とbuttonを、「一覧から外す」のものにした。行う処理は、変えていない                                  |
| `SHR-DEC-149` | 同期済みのときのpanelの「共有を開く」      | 「今のままにする」                 | 変えない                                                                                                                                            |

利用者へ伝えた説明の誤り（2点。どちらも、決定の中身には、影響しない。利用者へ、訂正を伝える）:

- `SHR-DEC-147`を尋ねたとき、「最終確認時刻を15分以上書いていないと、こう出る」と書いた。panelのmemberの
  表示の判定は、5分である（`MEMBER_SEEN_RECENTLY_MS`）。15分は、渡す相手を選ぶ一覧の「未確認」
  （`SHR-HAND-017`）の値である。
- `SHR-DEC-142`を尋ねたとき、「リストの「＋」などから足すと、確認の箱が出る」と書いた。箱が出るのは、
  追加の画面（「アイテム追加」）と、取り込みによる追加である。リストの「＋」、focus mode、地図のpopup
  からの追加は、前から、何も出さない。rehearsalのD2も、追加の画面から行っていた（11.33と、README、
  対応表に、リストの「＋」と書いていたのを、訂正した）。足した画面の試験が、リストの「＋」の試験の中では
  通らなかったことで、分かった。

`SHR-DEC-142`の注（尋ねた選択肢と、行ったことの差）:

- 選択肢には、「新しいイベントへ取り込んだときの「N items imported into a new event.」も、同じ形に
  する」と書いた。実装の前に調べると、releaseの検査のscript（`scripts/verify-release-a-browser.mjs`の、
  rollbackの確認の部分）が、この箱の英語の文を読んで、取り込みの成功を判定していた。このscriptは、古い
  buildと新しいbuildの両方を相手にするので、文と出し方を変えると、検査の側も変える必要がある。手元では、
  rollbackの確認を流せない。
- そのため、新しいeventへの取り込みは、変えていない（英語の箱のまま）。直したのは、既存のeventへの
  追加だけである（rehearsalで止まったのは、こちらである）。新しいeventへの取り込みを変えるかどうかは、
  未決として、利用者に尋ねる（要件8.2）。
- この変更は、共有していないeventと、共有を無効にしたbuildでも、同じに働く（appの全体の変更）。

変えたcode:

- `src/features/events/bulkAdd.ts`: 追加の後の文の計画に、止めない通知で出すかどうか（`nonBlocking`）を
  足し、既存のeventへの追加の文を、日本語にした。
- `src/app/commands/useShoppingItemMutationCommands.ts`: 通知の口に、`notifyAdded`（無ければ、今までの
  `notify`）を足した。
- `src/App.tsx`: `notifyAdded`を、appの通知（`showSmartInsertToast`の`success`）へつないだ（**`App.tsx`に
  触れた**。`showItemsAdded`の定義と、口の1か所）。
- `src/features/sharing/domain/roomDocuments.ts`（`isRoomOfEarlierProtocol`）、`serverErrors.ts`
  （`room_outdated`と、その文）、`data/sharingSync.ts`（`roomStopCode`）、`components/RoomDetail.tsx`
  （「状態」の文）。`protocol_mismatch`は、appのほうが古い場合に、今までどおり使う。
- `src/features/sharing/data/sharingSync.ts`（お知らせ。買えた数の文と、`replaceKey`による置き換え）、
  `domain/syncState.ts`（`SyncNotice.replaceKey`）。
- `src/features/sharing/components/SharingSyncIndicator.tsx`（memberの文）、`RoomDetail.tsx`（確認の文と
  button）。
- listの行、地図の描画、focus modeの応答のcodeには、触れていない。読み上げ用の領域は、足していない。
  共有専用のIndexedDBのversion、`ShoppingItem`、XLSX、backupの形は、変えていない。

試験:

- 足した試験: `useShoppingItemMutationCommands.test.tsx`（3件）、`roomDocuments.test.ts`（9件）、
  `syncState.test.ts`（1件）、`sharingSync.test.ts`（3件）、`SharingFlows.integration.test.tsx`（2件）、
  `SharingMapStatus.integration.test.tsx`（1件）。`sharing-member-add.spec.ts`に、追加の後に通知が出て、
  browserの箱が出ないことの確認を足した。
- 期待を改めた試験: `sharingSync.offline.test.ts`の、前の版のroomを追わない試験（stopの理由を、
  `protocol_mismatch`から`room_outdated`へ。送受信しないことの確認は、そのまま）。`outbox.test.ts`の、
  待っても再開しないstopの一覧に、`room_outdated`を足した。
- お知らせの作り方を改めた試験: `SharingSync.integration.test.tsx`の6件。1つのitemの購入状態を続けて
  変えて、お知らせを2件、3件と作っていた（`SHR-DEC-146`で、1件にまとまるようになった）。別のitemの変更と、
  金額の変更で作るように改めた。各試験が確かめること（並び、まとめて閉じる、未読の印、focusの移り先）は、
  変えていない。2件の試験では、期待する文も、それに合わせて改めた。

検査（変更を入れた作業ツリー。commitの前）:

| 検査                                                                      | 結果                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------- |
| typecheck、lint、整形（`.claude/`を除く）、`test:encoding`、構成の検査2つ | 通過                                                    |
| `test:unit`                                                               | 4693件通過（71件skip。11.32から17件増えた）             |
| `test:integration`                                                        | 1900件通過（88件skip。3件増えた）。1回目は6件失敗（下） |
| `test:worker`                                                             | 309件通過                                               |
| `test:sharing-rules`                                                      | 358件通過（rulesは、変えていない）                      |
| `test:sharing-client`                                                     | 71件通過                                                |
| `test:sharing-browser`                                                    | 45件通過（7.2分。再試行なし）。1回目は1件失敗（下）     |

- 1回目の`test:integration`の6件の失敗は、`SharingSync.integration.test.tsx`の、上の「お知らせの作り方を
  改めた試験」である（`SHR-DEC-146`で、動きが変わった所）。試験の側を改めて、流し直した。
- 1回目の`test:sharing-browser`の1件の失敗は、足した確認（通知が出ること）を、リストの「＋」の試験に
  置いていたためである（その入口は、前から、何も出さない）。確認を、追加の画面の試験へ移して、流し直した。
- 開発用のserver（共有を無効にしたbuild）で、追加の画面から、既存のeventへ1件足して、緑の通知
  「アイテムを1件追加しました。」が約2秒出ることと、browserの箱が出ないことを見た。
- commitの後の検査（`249b0c1`。変更の無い作業ツリー）: `npm run test:a11y`は、2件通過。
  `npm run test:browser:functional`は、628件通過、54件skip（13.2分。再試行なし）。どちらも、共有を
  無効にしたbuildの検査である。件数は、11.32の値と同じである。
- 実行していないもの: 性能の測定（**性能未確認**）、`npm run quality`、`npm run test:release-a-browser`
  （新しいeventへの取り込みの箱は、変えていない）、実際の端末と実際のFirestoreでの確認。

文書: 要件8.1（決定の表）と8.2（未決の1点）、protocol 8章（`room_outdated`）、設計（stopの理由）、
運用計画15.5と15.7（追記）、対応表（決定と試験の表）、rehearsalのREADME（その後の決定）。

次に要るもの: 新しいeventへの取り込みの後の箱の扱い（未決）。push、PR、merge、production用のscript、
productionの切り替え（運用計画15.3。どれも、利用者の承認の後）。次の決定の番号は、`SHR-DEC-150`である。

2026-12-20の追記（その後）: 新しいeventへの取り込みの後の箱は、利用者が決めた（`SHR-DEC-150`）。
尋ねた文は、「新しいイベントへ取り込んだ後の英語の確認の箱も、止まらない通知に変えますか」で、
選択肢は、「今のままにする」（箱のまま）と、「通知に変える」（検査のscriptも直す。その検査は、手元で
流せないので、未確認のままになる）だった。答えは、「今のままにする」である。code、試験、releaseの
検査のscriptは、変えていない（文書だけの変更なので、検査は、整形と`test:encoding`だけを流した）。
要件8.2の未決は、無くなった。次の決定の番号は、`SHR-DEC-151`である。

### 11.35 productionの切り替えの準備（2026-12-20）

利用者の指示（「段11の本番の切り替えへ進める」）で、運用計画15.3の、手元でできる準備を行った。
productionには、つないでいない。pushしていない。

- 15.3の0-3: production用のscriptを作った
  （`artifacts/sharing-v3-switch-production-20261220/production-v3-cli.mjs`。内容と、手元で試した結果は、
  運用計画15.3の追記）。`check`は、妨げが無い、と表示した。3つのdeployは、`--confirm production`が
  無いと、CLIを呼ぶ前に止まる。
- mainとの差: `origin/main`（`f624662`）の変更は、すべて、作業branchに入っている（取り込みは、
  `46136c4`）。作業branchは、51 commit先にある。
- PRの検査で前に失敗していた`npm run verify:audit`は、手元で通った（critical 0、high 0）。
- 検査: 足したのは、scriptと文書だけである。整形と`test:encoding`を流した。codeと試験は、`249b0c1`から
  変えていない（11.34の検査の結果が、そのまま当てはまる）。
- 残り（どれも、利用者の承認か、利用者の操作が要る）: 15.3の0-2（push、PR、CI、merge）、1から10。
  切り替えの日時、`249b0c1`の変更を実際のserverで見てから進めるかどうかは、利用者に尋ねる。

2026-12-20の追記（利用者の答え。例と選択肢を見て、答えた。言葉のまま）:

| 尋ねた点                                                    | 利用者の答え                    | 扱い                                                                           |
| ----------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------ |
| `249b0c1`の直しを、先にtest用projectで見るか                | 「そのまま本番へ進める」        | `SHR-DEC-151`。test用projectでは、見ない。運用計画15.3の8で、あわせて見る      |
| 作業branchをpushして、PRを開いてよいか（mergeは、別に聞く） | 「push して PR を開く」         | 承認（15.3の0-2のうち、pushとPRの作成）。mergeは、CIの後に、あらためて尋ねる   |
| productionで共有を使っている人                              | 「自分だけ」                    | 報告。15.3の1（参加者への連絡）は、要らない。2（開いているroomの確認）は、行う |
| productionの切り替えを行う時                                | 「main へ入った後、続けて行う」 | `SHR-DEC-152`。mergeの後、同じ日に行う。始める前に、もう一度、利用者に確かめる |

- 15.3の「0-2と4の順」は、案のとおりにする（0-2を先に済ませ、mainのcommitからrulesを置く）。
- 次の決定の番号は、`SHR-DEC-153`である。

2026-12-20の追記（その後。PRを閉じた）:

- 利用者の承認（上の表の2行目）で、作業branchをpushし、PRを開いた（pull 50。base `main`、先頭は
  `c7669d1`）。CI（`quality`、`release-a-rollback`、`rules`）は、動き始めた所だった。
- その直後に、利用者から、「アプリ本体を改修したい点があるのでPRを終了してください」と指示があった。
  PRを、mergeせずに閉じた（2026-12-20）。remoteのbranchは、消していない（`c7669d1`のまま残っている）。
  `main`は、`f624662`のままである。CIの結果は、見ていない。
- productionの切り替え（運用計画15.3の0-2の残りと、1から10）は、止めた。productionには、1度も
  つないでいない。`SHR-DEC-152`（mainへ入った後、続けて行う）は、改修が済んで、もう一度PRを開くときに、
  あらためて確かめる。
- 次に要るもの: 利用者の言う改修の内容を聞くこと。改修の後に、検査、push、PR（新しく開くか、閉じたPRを
  開き直す）、CI、merge、切り替え（どれも、利用者の承認の後）。

### 11.36 位置を決める画面の不具合の調査と直し（2026-12-20）

利用者が、手元の画面（開発用のserverと、emulator）で、位置を決める画面（設計19.5）を使って、次を
報告した（言葉のまま）:「受託アイテムの位置を決める操作周りで操作を受け付けなかったり(スペース一覧での
挿入位置のクリックや「上へ」「下へ」「この位置に決める」ボタン等) 地図で決める際には番号や線を
クリックしても反応が無かったり挿入位置仮決定後に沿った線(ルート)の再描画が無かったりする」。
調べた結果を報告し、利用者の「直す」で、直した。rulesは、変えていない。pushしていない。

調べて分かったこと（手元の画面で再現したもの。5だけは、codeから）:

1. 開発用のserverだけで起きる。1回位置を決めた後、画面が「処理中」のまま戻らず、一覧のbuttonも、地図の
   番号と線も、受け付けなくなる。位置そのものは、決まっている。結果の文は、出ない。原因は、画面が
   外されたかどうかを覚える印（`alive`）である。開発用のserverは、appを`React.StrictMode`で包むので、
   画面を置くときの処理が2回走る。印は、外すときに倒すだけで、置くときに立て直していなかったので、
   倒れたままになり、答えを受け取っても、画面へ反映しなかった。同じ作りが、受け渡しの5つの部品に
   あった。productionのbuild（rehearsalと、画面の試験が使うもの）では、起きない。
2. 画面の大きさが変わった後（windowの大きさの変更、スマートフォンの向きの変更）、地図の絵が、前の
   大きさのまま引き伸ばされて表示され、押した場所と、絵の番号・線が合わなくなる（押しても反応しない、
   または、別の場所が選ばれる）。appの地図の部品は、描き直しを、部品が描かれるときに行い、入れ物の
   大きさの変化では行わない。位置を決める画面は、大きさが変わっても、地図の部品を描き直させて
   いなかった。buildの種類に関わらず起きる。
3. 押せないbutton（「上へ」「下へ」「この位置に決める」）が、押せるbuttonと同じ見た目だった
   （keyboardのために、`disabled`ではなく`aria-disabled`にしているが、薄くする指定が`disabled`にしか
   無かった）。「この位置に決める」は、位置を選ぶまで押せないのに、「▶ いまの位置（仮）」が選ばれて
   いるように見える。
4. 地図の順路は、受け取ったitemを除いて描いていたので、位置を決めても、線と番号が変わらなかった。
5. 質問（前か後か）は、ほかの人の変更などで実行列が読み直されるたびに、消えていた（順路が同じでも）。
6. 質問・断りの文・結果の文は、地図（一覧）の上に出ていたので、出たり消えたりするたびに、地図が
   その行の分だけ上下にずれた（100%の表示で、ほぼ1マス）。
7. スペース一覧の番号は、保存されている順で振っていたので、地図・実行リストの番号（hall・優先度ごとの
   まとまりの順）と食い違った。
8. 行の間の枠は、高さが16pxで、行そのものを押しても、何も起きなかった。地図の、何も無い所を押しても、
   前の断りの文が残った。

利用者の答え（見え方が変わる4点。例と選択肢を見て、答えた。言葉のまま）:

| 尋ねた点                     | 利用者の答え                     | 扱い          |
| ---------------------------- | -------------------------------- | ------------- |
| 地図の順路の線               | 「いつも順路へ入れて描く」       | `SHR-DEC-153` |
| スペース一覧の並びと番号     | 「実行リストと同じ並びにする」   | `SHR-DEC-154` |
| スペース一覧の、位置の選び方 | 「行を押しても選べるようにする」 | `SHR-DEC-155` |
| 質問や結果の文を出す場所     | 「地図・一覧の下に出す」         | `SHR-DEC-156` |

直したもの:

- 1: 画面を置くたびに、印を立て直す（`SharingPlaceScreen.tsx`、`SharingEntrustedHost.tsx`、
  `SharingHandoffGiveDialog.tsx`、`SharingHandoffSection.tsx`、`SharingHandoffTake.tsx`）。
- 2: 位置を決める地図（`SharingPlaceMap.tsx`）が、地図の入れ物の大きさを見て（`ResizeObserver`）、
  変わったら、地図の部品へ渡す紫の枠の場所を、同じ値の新しい物として渡し直す。地図の部品は、それを
  描き直す理由として受け取る。appの地図の部品（`MapCanvas.tsx`）は、変えていない。
- 3: 3つのbuttonへ、`aria-disabled`のときに薄くする指定を足した。
- 4（`SHR-DEC-153`）: 順路を作るとき、受け取ったitemを除かない。受け取ったitem自身の番号、それに
  つながる線を押したときは、「そこは、受け取ったアイテムのいまの位置です。別の線か番号を押すと、
  位置を変えられます。」と出し、入れ直さない。同じ番号に、受け取ったitemと、ほかの訪問先が重なる
  ときは、ほかの訪問先について尋ねる。入れられるかどうかの検査（`validateMapSmartInsert`）へは、
  今までどおり、受け取ったitemを除いた順路と、受け取ったitemを渡す。ほかの訪問先が1つのときも、
  順路の点が2つになるので、地図で決められる。
- 5: 質問・断り・候補を消すのは、受け取ったitemが変わったときと、順路（訪問先と、そのマス）が変わった
  ときだけにした。
- 6（`SHR-DEC-156`）: 地図の画面の、理由の文・断りの文・候補・質問と、画面の結果の文を、地図（一覧）の
  下へ移した。
- 7（`SHR-DEC-154`）: 訪問先の並びを読む関数（`externalRoutes.ts`の`readExternalRoutePlaces`）が返す
  `visits`を、listの画面と地図が使う関数（`projectExecutionPlacementVisits`）で、まとまりの順に並べる。
  `itemIds`は、保存されている順のままである（地図の順路は、今までも、同じ関数でまとまりの順にして
  いる）。入れ直しの計算（`planExternalRouteItems`）は、変えていない。一覧の番号は、受け取ったitemを、
  いまの位置の訪問先として数える（受け取ったitemより後の行は、1つ大きい番号になる）。いまの位置の枠は、
  ほかの位置を選んでいる間も、番号と「いまの位置（仮）」を出す。
- 8（`SHR-DEC-155`）: 行を押すと、上半分は、その前の間、下半分は、その後の間を選ぶ（入れられる間が
  無い側は、何も起きない。行の中のbuttonを押したときも、選ばない）。行の間の枠は、24pxにした。
  使い方の文を、「左の並びを押すか、「上へ」「下へ」で位置を選び、「この位置に決める」を押しても
  決められます。」に改めた。地図の、何も無い所を押すと、前の断りの文を消す。

触れた所（総合の報告のため）:

- 地図の描画に関わるもの: `SharingPlaceMap.tsx`（appの地図の部品へ渡す値と、その前後の表示）。
  `MapCanvas.tsx`、`MapView.tsx`、focus modeの地図は、変えていない。
- appの側の関数: `features/consistency/domain/externalRoutes.ts`（`readExternalRoutePlaces`が返す
  `visits`の順）。使っているのは、位置を決める画面だけである。
- listの行、focus modeの応答、`App.tsx`は、変えていない。共有していないeventと、共有を無効にしたbuildの
  動きは、変わらない。読み上げ用の領域は、足していない。

残っていること・確かめていないこと:

- appの地図の部品が、入れ物の大きさの変化で描き直さないこと（上の2の元）は、位置を決める画面の側で
  補った。appの地図の画面（`MapView.tsx`）で、同じことが起きるかどうかは、調べていない。
- 同じマスに、受け取ったitemと、ほかの訪問先があるとき、地図の番号は、先の訪問先の1つだけが見える
  （appの地図の今までの描き方）。受け取ったitemの番号は、紫の破線の枠と、スペース一覧で分かる。
- 実際の端末（Android）と、test用project・productionでは、確かめていない。手元の画面（開発用のserverと
  emulator。PCのbrowser）で、次を確かめた: 地図で続けて2回決められる、線と番号が描き直される、質問が
  下に出て地図が動かない、大きさを変えた後も地図が描き直される、一覧の並びと番号が地図と合う、行を
  押して選べる、「下へ」と「この位置に決める」で続けて決められる。
- 性能は、測っていない（性能未確認）。性能試験群が測る画面と操作は、変えていない。

検査（2026-12-20。手元。直しを入れた後のtree）:

- `npm run typecheck`は0件。`npm run lint`は、追跡しているfileでは0件（`.claude/`を除いて流した。
  手元の確認用の、追跡していないscriptが`.claude/`にあり、全体を流すと、そこだけが引っかかる）。
  整形（`.claude/`を除く）と`npm run test:encoding`は、通った。`verify:architecture`、
  `verify:test-project-membership`は、通った。
- `test:unit` 4693件通過（71件skip）。`test:integration` 1909件通過（88件skip。11.34から9件増えた）。
  `test:worker` 309件。`test:sharing-rules`は通過（rulesは変えていない）。`test:sharing-client` 71件。
- `test:sharing-browser`: 1回目は、44件通過・1件失敗。失敗は、`sharing-entrusted-place.spec.ts`の、
  地図の番号の期待（受け取ったitemを除いた番号「1番（東A-02a）」）で、`SHR-DEC-153`で変わる所だった。
  期待を「2番（東A-02a）」に改め、質問が地図の下に出て地図が動かないこと、一覧の番号、行を押して
  選べることの確認を足した。そのspecだけを流し直して、2件とも通った（全体は、流し直していない）。
- 足した試験: integration（`SharingPlaceMap.integration.test.tsx`に6件。受け取ったitemを入れた順路、
  いまの位置の文、重なる番号、読み直しても質問が残る、大きさが変わると描き直させる、文は地図の下。
  `SharingEntrusted.integration.test.tsx`に3件。行を押して選ぶ、`React.StrictMode`で続けて決められる、
  押せないbuttonの見た目と文の場所。番号の確認は、今ある試験へ足した）。`React.StrictMode`の試験は、
  直す前のcodeでは落ちることを確かめた。`externalRoutes.test.ts`は、2つの期待を、新しい並びへ改めた。
- `test:a11y`と`test:browser:functional`は、commitの後に流す（結果は、下の追記）。

2026-12-20の追記（commit `a2137d2`の後）: `npm run test:a11y`は、2件通過。`npm run test:browser:functional`
（4並列）は、628件通過・54件skip・失敗0件（13.2分）。性能4群は、流していない（性能未確認）。

2026-12-20の追記（利用者の「調べる」。appの地図の画面で、同じことが起きるか）:

- 起きる。手元の画面（開発用のserver。PCのbrowser）で、appの地図の画面（`MapView.tsx`が置く
  `MapCanvas.tsx`）を開き、画面の大きさを変えると、地図の絵は、前の大きさで描いたものが、新しい
  大きさへ引き伸ばされて（縮められて）表示されたままになった。絵の上でスペースを押しても、何も開かず、
  前の大きさでそのスペースがあった場所（絵では何も無い所）を押すと、そのスペースのアイテム一覧が
  開いた。地図を少し動かす（drag）と、正しく描き直され、押す場所も合う。動かすまでは、合わない。
- 共有機能とは、関わりが無い。`origin/main`（`f624662`）の`MapCanvas.tsx`と`MapView.tsx`にも、入れ物の
  大きさの変化を見る処理は無い（共有していないevent、今のproductionでも、同じはずである。productionでは、
  確かめていない）。
- focus modeの地図（`FocusModeMapCanvas.tsx`）は、入れ物の大きさを見て描き直す処理を持っている
  （codeで確かめた。画面では、確かめていない）。
- 起きる場面: PCでwindowの大きさを変えたとき、スマートフォンやタブレットの向きを変えたとき、画面を
  分割したとき。その後、地図を動かさずに押したときだけ、ずれる。
- 直していない。直す場合は、appの地図の部品（`MapCanvas.tsx`）へ、focus modeの地図と同じ形の処理を
  足すことになる（共有機能の外の変更。位置を決める画面の側の補いは、そのときに要らなくなる）。直すか
  どうかは、利用者に尋ねる。

2026-12-20の追記（利用者の答え）: 上の点を、直すかどうか尋ねた。利用者の答えは、「動作に大した支障が
無ければそのままにします」。支障は、大きくない、と見て、変えない（`SHR-DEC-157`）。そう見た理由:

- 起きるのは、画面の大きさを変えた後、地図を動かさずに押したときだけである。地図を動かす（移動、拡大、
  縮小）と、正しく描き直される。地図は、動かしながら使う画面である。
- dataは、壊れない。押した場所がずれても、起きるのは、別のスペースのアイテム一覧が開く、または、何も
  開かない、である（どちらも、閉じて、押し直せる）。
- 集中モードの地図は、対処済みである。位置を決める画面は、11.36で補った（その補いは、残す）。
- 見ていない場面: 地図からのスマート挿入（線や番号を押して入れる）の途中で、大きさを変えた場合。
  ずれた場所へ入る見込みがあるが、入った位置は、実行リストで直せる。実際の端末では、確かめていない。

### 11.37 1つのroomのitemの上限を600件へ変える（2026-12-20）

利用者の問い: 「現状300アイテムが共有の上限となっていますが上限は変更できますか」。答えた内容: 変えられる。
数字は、appの検査と、serverのrules（room文書と招待の`itemCount`、routeの`itemIds`）の両方にあり、同じ数に
する必要がある（rulesを変えることになる）。300件は、無料枠に対する余裕を見て決めた値である（`SHR-DEC-002`）。
`sharing-fs-v3`は、まだproductionに出ていないので、切り替えの前に変えるなら、移行は要らない（切り替えの後に
変えると、古いappを開いたままの端末が、300件を超えるroomを読めない）。

利用者の決定: 「600件に上げます」（`SHR-DEC-158`。`SHR-DEC-002`の値を、300件から600件へ改める）。

変えた所:

- app: `SHARING_LIMITS.roomItemCount`（`shareability.ts`）と、`MAP_LIMITS.routeItemIds`（`sharedMap.ts`。routeの
  `itemIds`と、日ごとの設定の`assignments`の件数）を、600にした。この2つから決まるもの（共有を始める画面の
  「上限600件」、追加を断る文の「上限の600件」、room文書と招待の`itemCount`の検査、申し出の覚えの上限）は、
  codeを変えずに、600になる。commentの数字を直した（`sharingSync.ts`、`handoffs.ts`、`itemChangeGuard.ts`、
  `syncState.ts`）。
- rules（`firebase/firestore.rules`）: room文書の`itemCount`、routeの`itemIds`の長さ、招待の`itemCount`の
  3か所を、600にした。手元のfileとemulatorだけである。どのprojectへも、deployしていない。
- 変えていない: 1人が追加できる50件、人数の5人、地図の6枚、1回の書込の100件、protocolの名前
  （`sharing-fs-v3`）、共有専用のIndexedDB、`ShoppingItem`・XLSX・backupの形。list row、地図の描画、
  focus mode、`App.tsx`のcodeには、触れていない。共有していないeventと、共有の無いbuildの動きは、変わらない。
- 試験: 境界の値を、600と601へ直した（unitの`shareability.test.ts`、`sharedMap.test.ts`、
  `itemChangeGuard.test.ts`、`sharingSync.memberAdd.test.ts`。rulesの`rules-rooms.test.mjs`、
  `rules-members.test.mjs`、`rules-maps-routes.test.mjs`）。画面の文「3件（上限600件）」を見る2か所を直した
  （`SharingFlows.integration.test.tsx`、`tests/sharing-browser/sharingDevices.ts`）。emulatorへつなぐclientの
  試験を1件足した（`roomService.emulator.test.ts`。600件のroomを作り、100件ずつ6回で登録され、memberが
  参加して600件を読む。601件は、何も書かずに断る）。試験を弱めた所は、無い。
- 測定のscript（`firebase/measure/measure-emulator.mjs`）: 600件の想定にした。1回目は、scriptの想定の
  置き方（購入を直すitemと、hostが消すitemの番号が重なった）で止まり、番号を直して、測り直した。

測った値（emulator。5人、600商品、1日の想定。運用計画8.6。生の結果は
`artifacts/sharing-item-limit-600-measurement-20261220/`）: read 15,807（無料枠の31.6%。rulesの参照を足すと
20,756で41.5%）、write 2,752（13.8%）、delete 670（3.4%）。300件のときは、read 12,027（24.1%。同15,977で
32.0%）、write 2,122、delete 370だった。この想定で、1日に同じ規模のroomが収まるのは、2つまで（300件の
ときは、3つまで）。

検査（2026-12-20。commitの前の作業ツリー）:

- `npm run typecheck`: 通過。`npx eslint . --max-warnings 0`（未追跡の`.claude/`を除く）: 0件。
  `npx prettier --check`（`.claude/`を除く）: 通過。`npm run test:encoding`: PASS。
  `npm run verify:architecture`、`npm run verify:test-project-membership`: PASS。
- `npm run test:unit`: 4,693件通過・72件skip。`npm run test:integration`: 1回目は、画面の文「上限300件」を
  見る1件が失敗し（期待の文を600件へ直した）、流し直して、1,909件通過・88件skip。`npm run test:worker`:
  309件通過。
- `npm run test:sharing-rules`: 358件通過・失敗0件。`npm run test:sharing-client`: 72件通過（足した1件を含む）。
  `npm run test:sharing-browser`: 45件通過。
- `npm run test:a11y`と`npm run test:browser:functional`は、commitの後に流す（結果は、下の追記）。

確かめていないこと:

- 実際のFirestoreでの600件のroom（作成、最初の取得、終了と削除）。実際のFirestoreで確かめたのは、
  300件までである。productionの切り替えの確認（11.35の、実際のaccountで1回通す確認）で、600件に近い
  eventを使うかどうかは、切り替えのときに、利用者に尋ねる。
- 600件のeventを共有している間の、画面の反応（性能未確認。性能4群は、流していない。appの性能の必須の
  条件は、150件と500件である）。実際の回線と端末での、600件の初期登録と初期取得の時間。
- 件数が増えた分だけ、受け渡しや追加も増える使い方の読み書き回数（想定に入れていない）。
- 2人が同時に追加して、roomの合計が600件を超える場合（rulesでは守れない。前から同じ。要件4.14）。

2026-12-20の追記（commit `2478fdd`の後）: `npm run test:a11y`は、2件通過。`npm run test:browser:functional`
（4並列）は、628件通過・54件skip・失敗0件（15.3分）。性能4群は、流していない（性能未確認）。
次の決定の番号は、`SHR-DEC-159`である。

### 11.38 編集モードの候補列の見出しを畳んでいる間の、「他の人の分を隠す」の表示（2026-12-20）

編集モードを、列ごとのスクロールと、畳める見出しへ変えた（共有機能の変更ではない。計画と利用者の決定は
`docs/edit-mode-column-scroll-plan-20261220.md`）。候補列の見出しの中には、共有中の「他の人の分を隠す」の行
（`candidateFilterSlot`）がある。見出しを畳むと、この行も、ブロックのボタンと一緒に見えなくなる（利用者の決定
`ECS-DEC-3`: 畳んだ行に残すのは、名前と、ブロックで絞り込み中の数と、開くボタンだけ）。

実装者の判断（`SHR-DEC-159`。利用者には尋ねていない。報告する）: 「他の人の分を隠す」が入っていて、候補列の
見出しを畳んでいる間は、畳んだ行へ「他の人の分を隠し中」と出す。理由: 絞り込みが、見えないまま効くと、候補が
足りないように見える。ブロックの絞り込みの数（「絞込 2」）を畳んだ行へ残すのと、同じ扱いである。

- 出すのは、静かな文字の印だけである。読み上げ用の領域（`role="status"`、`aria-live`）は、足していない。
  押して切り替えることは、できない（切り替えは、見出しを開いてから行う）。
- 共有機能の code（`src/features/sharing/`、`firebase/`）、rules、共有専用のIndexedDB、protocolには、触れて
  いない。`App.tsx`は、`AppMainContent`へ渡す値を1つ足しただけである（`placementFilterState`が「有り」で
  「選ばれている」ときに、文を渡す）。共有していないeventと、共有の無いbuildでは、何も出ない。
- 候補列の見出しを開いているときの、「他の人の分を隠す」の行の中身と動きは、変えていない。
- 確認（commit `b977b8f`、2026-12-20）: `npm run test:sharing-browser`は、45件通過（7.1分。畳んだ行の表示の
  確認を、`sharing-member-marks.spec.ts`へ足した）。`test:sharing-rules`・`test:sharing-client`は、流していない
  （共有機能のcodeとrulesに触れていないため）。性能4群は、流していない（性能未確認）。

次の決定の番号は、`SHR-DEC-160`である。

### 11.39 最新のcommitでの検査と性能の測定、productionの切り替えの準備（2026-12-21）

利用者の指示（「最新のコミットで性能測定と検証(共有機能も含む)をしてください※パスしたら本番環境に移行する
準備と手順の説明をしてください(所要時間も教えてください)」）で、作業branchの先頭`0f65187`を検査し、性能4群を
測った。どれも通ったので、手元でできる準備を行った。push、PR、merge、deploy、`sharingConfig/runtime`の
書き換えは、行っていない（どれも、利用者の承認の後）。

`0f65187`は、11.38の後に、別のsessionが足した15個のcommitを含む。経緯は
`docs/execute-space-advance-scroll-plan-20261220.md`の17章と、`AGENTS.md`の2026-12-21の2つの節にある。

- 製品のcodeが変わった所: 編集・削除の画面を開いているitemの行を、一覧に残す直し（`652dc4c`。`App.tsx`と
  `appOverlayState.ts`）。位置を決める画面のdragの札を、`style`属性なしで置く直し（`497b96e`。
  `SharingPlaceScreen.tsx`。CSPの検査の失敗の直し）。集中モードで、近くのcardだけを描く境を、80 itemから
  16 itemへ下げる変更（`e7b439c`。`FocusModePanels.tsx`）。
- 共有機能のcodeで変わったのは、`SharingPlaceScreen.tsx`の札の置き方だけである。rules、index定義、protocol、
  共有専用のIndexedDBは、変わっていない。
- 性能4群の測り方が変わった（利用者の指定。`AGENTS.md`）: 測る一覧は、`shopping`・`range`・`drag`が50 item、
  `transfer`が100 item。全104件。

#### 検査（`0f65187`。14:15〜14:38。どれも通過）

| 検査                                                                          | 結果                           |
| ----------------------------------------------------------------------------- | ------------------------------ |
| `test:encoding`、prettier（`.claude/`を除く）、typecheck、eslint（warning 0） | 通過                           |
| `quality:local`の`verify:*`（16個）と、`verify:toolchain`                     | 通過                           |
| `verify:test-project-membership`、`verify:architecture`、coverageの方針       | 通過（434 file、501 file）     |
| `test:foundation`                                                             | 1,582件と73件、失敗0件         |
| `test:unit`                                                                   | 4,713件通過、対象外72件        |
| `test:integration`                                                            | 1,943件通過、対象外88件        |
| `test:worker`、`test:api`                                                     | 309件、21件                    |
| `test:sharing-rules`（emulator）                                              | 358件、失敗0件                 |
| `test:sharing-client`（emulator）                                             | 72件                           |
| `test:sharing-browser`（emulator。2つのbrowser）                              | 45件通過（6.9分）              |
| `test:a11y`                                                                   | 2件                            |
| 一般機能の画面の試験（下の測定の中。4並列）                                   | 664件通過、失敗0件、対象外54件 |

`quality`にあって、流していないもの: `test:coverage`。

#### 性能の測定（`npm run test:browser:short`。`0f65187`。15:05〜15:37）：合格

**run `2026-12-21T06-05-15-778Z-39ea75f9-383f-4314-ad50-0bb904276270`は`passed`。** 未commitの変更が無い
一時の作業ツリー（`D:\`の下。`sourceState: clean`、`productCommit`は`0f65187`）で、`short`（各5回。
`completionEligible: true`）、性能4群は1並列・再試行なし。

| 群                            | 結果                           | かかった時間 |
| ----------------------------- | ------------------------------ | ------------ |
| 一般機能の画面の試験（4並列） | 664件通過、失敗0件、対象外54件 | 13.2分       |
| `shopping`（8件）             | 8件通過。記録の検証も通過      | 3.3分        |
| `range`（8件）                | 8件通過。記録の検証も通過      | 1.4分        |
| `drag`（4件）                 | 4件通過。記録の検証も通過      | 0.6分        |
| `transfer`（84件）            | 84件通過。記録の検証も通過     | 13.2分       |

- `shopping`の全8条件・6操作で、いちばん大きい中央値は48.7ms（基準65.0ms以下）、いちばん大きい95%点は
  49.9ms（基準100ms以下）。どちらも、集中あり・地図あり・PCの「戻る」（40 itemの訪問先へ戻る操作）である。
- `range`・`drag`・`transfer`は、記録の検証（全件が、中央値・95%点とも160.0ms以下）を通過した。個々の値は、
  ここではまとめていない。
- 測ったのは、共有していないeventである。共有中の操作の時間を測る試験は、無い。
- 記録: `artifacts/dnd-selection-rendering/after/2026-12-21T06-05-15-778Z-39ea75f9-383f-4314-ad50-0bb904276270/`
  （gitの対象外。一時の作業ツリーから写した）。一時の作業ツリーは、取り除いた。

#### この作業ツリーで測ると、一般機能の試験が8件失敗する（pathの長さ。製品の不具合ではない）

最初に、この作業ツリー（`.claude/worktrees/`の下）で同じcommandを流したときは、一般機能の試験が、656件通過・
8件失敗で止まり、性能4群へ進まなかった（run
`2026-12-21T05-38-32-649Z-e4e9ba76-29f8-4e91-8e89-f75623e1a5a3`。`failed`のまま残してある）。

- 8件は、どれも、fileを書き出す試験（JSON backupとXLSX）で、書き出したfileの受け取りが`canceled`になった。
- runnerは、試験の出力先を、`artifacts/dnd-selection-rendering/after/<run>/functional/test-results/`にする。
  この作業ツリーでは、その下のpathが、いちばん長いもので373文字になる（Windowsの260文字の上限を超える）。
- 同じ8件は、出力先が既定の`test-results/`になる`npm run test:browser:functional`では、この作業ツリーでも
  通っている（`8f95ab2`の検査）。pathの短い一時の作業ツリーでは、同じcommitで、664件とも通った（上の表）。
- pathの長さが原因、と見ている（上の2つの結果からの見立て。原因を1つに絞る確認は、していない）。
- 性能の測定（`test:browser:short`、`test:browser:completion`）は、`D:\`の直下などの、pathの短い作業ツリーで
  流す。

#### 手元で行った準備

- production用のscriptが比べるrulesのcommitを、`2478fdd`へ改めた（`2d04d1e`。運用計画15.3の、2026-12-21の
  追記）。`check`は、妨げが無い、と表示した。
- `origin`を取り直した。mainの先頭は`f624662`のままで、作業branchは、mainの先頭を含む（`0f65187`の時点で、
  mainより106 commit先。競合は起きない）。GitHubの側の作業branchは`c7669d1`のままである（`0f65187`は、
  それより53 commit先）。PR `#50`は、閉じたままである（mergeしていない）。

#### 切り替えの手順と、かかる時間の見積もり（運用計画15.3。見積もりは、実装者の見立て）

| 段  | 作業（運用計画15.3の番号）                                        | 行う人             | 時間の見積もり |
| --- | ----------------------------------------------------------------- | ------------------ | -------------- |
| A   | 作業branchをpushし、PRを開く（0-2）                               | 開発機（承認の後） | 5分            |
| B   | GitHubの自動の検査（CI）を待つ                                    | 待つだけ           | 40〜60分       |
| C   | mainへ入れる（merge。0-2）                                        | 開発機（承認の後） | 5分            |
| D   | 開いているroomの確認と終了（1、2）                                | 利用者             | 5〜10分        |
| E   | gateを閉じる（3）                                                 | 利用者             | 5分            |
| F   | 二回確認の後、`sharing-fs-v3`のrulesを置く（4）                   | 開発機（承認の後） | 10〜15分       |
| G   | 受け付ける版を`["sharing-fs-v3"]`へ書き換える（5）                | 利用者             | 5分            |
| H   | Vercelから、mainのcommitを手動で配信し、端末を新しい版にする（6） | 利用者             | 15〜20分       |
| I   | gateを開く（7）                                                   | 利用者             | 5分            |
| J   | 2台で、作成・参加・同期・追加・受け渡し・終了を、1回通す（8）     | 利用者と開発機     | 30〜40分       |
| K   | 残ったroomの削除と、使用量の記録（9、10）                         | 利用者             | 10〜15分       |

- AからCは、productionに何も起きない。合わせて、約1時間（ほとんどが、Bの待ち時間）。
- DからKが、切り替えの本体である。合わせて、約1時間半〜2時間。EからIの間（約40〜50分）は、productionで
  共有が使えない（買い物リストと地図は、使える）。
- Bの時間は、前のPRの実績を確かめていない（見立て）。検査が通らなかったときは、動作を変えずに直して、
  送り直す（その分、延びる）。
- `SHR-DEC-152`（mainへ入った後、同じ日に続けて行う。始める前に、もう一度、利用者に確かめる）は、
  そのままである。

#### 確かめていないこと、決まっていないこと

- 上限が600件のrulesと、11.36より後のclientは、実際のFirebaseのprojectでは、確かめていない（15.7の
  rehearsalは、上限が300件のrulesと、`249b0c1`より前のclientで行った）。切り替えの前に、test用projectで
  もう一度通すかどうかは、利用者に尋ねる（`SHR-DEC-151`は、`249b0c1`の直しについての決定である）。
- 600件に近いeventを、実際のserverで共有する確認を、切り替えの中で行うかどうか（利用者に尋ねる）。
- 実際の端末（touch）、Chromium以外のbrowser、GitHubのCI、`completion`（各10回）での測定、`test:coverage`。
- 共有中の操作の時間（測る試験が無い）。

#### push、PR、CIの失敗の直し（2026-12-21。同じ日）

- 利用者の承認（「push して PR を開く」）で、作業branch（`0f7f29f`）をpushし、mainへのPR `#51`を開いた。
  `#50`は、閉じたままである。mergeは、まだ承認されていない。利用者の指示（「オンにする」）で、このPRの
  Auto-fix（CIの失敗などで、appがsessionを呼ぶ設定）を入れた。
- CIの最初の結果（`0f7f29f`）: `rules`は通過。`release-a-rollback`が失敗した（8分）。`quality`は、その時点で
  進行中だった。
- 失敗の中身: 戻しの予行（`npm run test:release-a-rollback`）の最後の段（`forward`）で、
  `scripts/rehearse-release-a-db-boundary.mjs`の「見出し『保存データの更新』が無いこと」の確認が、1件あった、
  として止まった。
- 原因（codeを読んで確かめた）: この見出しは、保存形式の更新の案内だけでなく、appが起動のたびに保存dataを
  確かめている間にも出る（`ConsistencyUpgradeGate.tsx`の`loading`の状態）。scriptは、その確かめが終わるのを
  待たずに、見出しを数えていた。確かめがまだ終わっていないときに当たると、失敗する。scriptも、この画面の
  codeも、`#50`（`c7669d1`。この検査は通過）から変わっていない。productの不具合ではない、と見ている。
- 直し（`ab1ecfd`。scriptだけ。productのcodeは変えていない）: appが開く（「JSONバックアップ保存」のbuttonが
  出る）か、更新の案内が出る（「保存形式を更新して開く」のbuttonが出る）のを待ってから、同じ確認をする。
  更新の案内が出たとき、確かめが失敗したときは、今までどおり失敗する。
- 確認: `node --test scripts/rehearse-release-a-db-boundary.test.mjs`は7件通過。prettier、eslint、
  `verify:foundation`、`verify:baseline`、`verify:release-state`は通過。手元で
  `npm run test:release-a-rollback`を1回流し、5つの段とも通った（`ab1ecfd`。6.4分）。timingの問題なので、
  1回の通過は、直ったことの証明にはならない（CIの結果を見る）。

#### mainへのmergeと、切り替えの前の3点（2026-12-21。同じ日）

- 直しをpushした後のCI（`cb16eaa`）は、3つとも通った（`quality`、`release-a-rollback`、`rules`）。
  `release-a-rollback`の通過は、この1回である。
- mergeは、利用者が行った（「マージさせました」）。PR `#51`は、2026-12-21 17:03にmainへ入った（mergeの
  commitは`1259967`。作業branchの先頭`cb16eaa`と、fileの差は無い）。mainへのpushで始まるCIは、記録の時点で
  進行中だった（結果は見ていない）。
- productionは、何も変えていない（`sharing-fs-v2`のまま。rules、`sharingConfig/runtime`、Vercelの配信の
  どれも、触っていない）。
- この後の記録は、mainから切った手元のbranch `claude/sharing-v3-switch-records`へ書く（PR `#51`のbranchへ
  pushしても、mainへは入らないため）。pushしていない。
- 切り替えの前の3点を、例と選択肢を添えて尋ねた。答えは、次のとおりである。

| 番号          | 尋ねた点                                                         | 利用者の答え（言葉のまま）             | 決まったこと                                                                                                        |
| ------------- | ---------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-160` | 切り替えをいつ始めるか（約1時間半〜2時間。今から、か、後で、か） | 「後で始める」                         | この日は、始めない。利用者の「始める」の指示で始める。`SHR-DEC-152`の「続けて行う（同じ日）」を改める               |
| `SHR-DEC-161` | 600件のrulesと今のclientを、先にtest用projectで通すか            | 「そのまま本番へ進める (Recommended)」 | 通さない。運用計画15.3の8で、はじめて実際のserverで動かす。問題が出たら、受付を閉じて、前の版へ戻す（運用計画15.4） |
| `SHR-DEC-162` | 300件を超えるeventを、実際のserverで共有して確かめるか           | 「確かめる (Recommended)」             | 運用計画15.3の8の中で、itemが300件を超えるeventを1回共有し、もう1台で参加して、全部届くことを見る。終わったら、消す |

- 残り（どれも、まだ行っていない）: productionの切り替え（運用計画15.3。各段に、その段の承認が要る）。
  始める前に、利用者に、開いたままの自分のroomが無いことを確かめてもらう。
- 確かめていないこと（変わらない）: 600件のrulesと、rehearsalの後のclientの、実際のserverでの動き。
  実際の端末のtouch。mainへのpushのCIの結果。

#### productionの切り替え（2026-12-21。同じ日の18:42〜19:51）

- 利用者の指示（「切り替えを始める」）で、運用計画15.3の1から8を、production用projectで行った。手順ごとの
  時刻、確認の表、確かめていないこと、残りは、運用計画15.8にある（ここには、要点だけを書く）。
- 始める前の、利用者の報告: 使用量は0。`status`が`open`のroomが2つ。Vercelの配信は`f624662`。
- 開いたままの2つのroomについて、例と選択肢を添えて尋ねた。答えは「切り替えの後に終了」（`SHR-DEC-163`）。
- 利用者が行ったこと: gateを閉じる、`protocolVersions`の書き換え、Vercelからの`1259967`の配信、gateを開く、
  残った2つのroomの終了。
- 作業者が行ったこと: 二回確認の後、利用者の承認（「置く」）で、`sharing-fs-v3`のrulesを置いた（rulesだけ。
  688行、SHA-256は`a621be98…`。19:00〜19:01）。`sharingConfig/runtime`は、書き換えていない。
- 2台で通す確認は、利用者の指示（「通しの確認作業をブラウザ操作とUSB接続したAndroidをadbで操作して確認
  してください」）で、作業者が、PCのChromeと、USBでつないだAndroidのChromeを操作して行った。確認用に作った
  event（60件と、350件）だけを使い、利用者の実際のeventには触れていない。loginは、2台とも、はじめから
  利用者のaccountで済んでいた（作業者は、認証の情報を入力していない）。
- 結果: 作成、参加、同期、memberによる追加（緑の通知。OKの箱は出ない）、受け渡し（渡す、受ける）、位置を
  決める画面（スペース一覧の行を押す、地図の番号を押す、線と番号の描き直し、文は下に出る）、お知らせを
  1件にまとめる、限数の購入数の文、終了、「一覧から外す」の確認の文が、どれも通った。350件のevent
  （`SHR-DEC-162`）は、作成でき、Androidに350件が全部届き、変更が届き、終了できた。失敗と、browserの
  確認の箱は、無かった。
- 見た点（直すかどうかは、決めていない）: 受けた直後、受けた側のお知らせに「「…」は、ほすとさんの実行
  リストにも入っています。」が1件残った（渡した側の端末では、実行リストから外れていた）。
- 残り: 運用計画15.3の9（consoleでの後始末。利用者）と10（使用量を読む。利用者）。確認用のeventは、2台の
  端末に残っている（消す前に、利用者に尋ねる）。
- 確認用のeventの削除（同じ日の20:04）: 利用者の答え（「消す」）で、2台から削除した。利用者の実際のevent
  （PCに5つ、Androidに2つ）は、そのまま残っている。
- 確かめていないこと: 運用計画15.8の「確かめていないこと」のとおり（戻し方、600件ちょうど、実際の指での
  操作、installしたPWA、共有中の操作の時間など）。
- 使用量（同じ日の20:00ごろ。利用者が、consoleで読んだ）: 読取50、書込4、削除は表示なし。確認で行った
  読み書き（60件と350件のroomの作成と終了）を、まだ含んでいない、と見ている（運用計画15.8の「残り」）。
  時間をおいて、読み直す。
- この記録は、手元のbranch `claude/sharing-v3-switch-records`にある（pushしていない）。

### 11.40 中断したmemberのrouteの引き継ぎ（`sharing-fs-v4`。2026-12-22、23）

利用者の依頼（2026-12-22）: memberが、体調不良などで巡回を中断した、または離れたときに、ほかのmemberが、
その人のrouteを使って、途中から続けられるようにする機能と仕様を検討する。検討の結果と、決定の経緯は、
[引き継ぎの計画書](./sharing-feature-route-takeover-plan-20261222.md)（この節では「計画書」）にある。

#### 決定

- 利用者が、例と選択肢を見て、1点ずつ決めた。62件である（計画書5.1〜5.4の`RTO-DEC-01`〜`62`）。
  2026-12-22に44件（仕様の骨組み28件、計画書の作成の後の16件）、2026-12-23に18件（作成者が解釈で補った
  点の確認10件、読み直して見つかった点8件）。答えの言葉と事例は、計画書にある。
- 2026-12-23に、決定へ、通しの番号を振った。`RTO-DEC-NN`が、`SHR-DEC-(163+NN)`である（`RTO-DEC-01`は
  `SHR-DEC-164`、`RTO-DEC-62`は`SHR-DEC-225`）。一覧は、要件8.1にある。
- 計画書5.5の4点（`RTO-ASM-11`〜`14`）は、作成者の案で、利用者へ示し、異論は出ていない。番号は、振って
  いない。
- 計画書が「設計で決める」とした点は、実装者が決めた（設計20.2。引き継ぎの記録は`kind`の新しい値
  `takeover`、「全部残す」の記録は`holderKept`、計算はworker、始点はbuttonを押してからマスを選ぶ）。
  `holderKept`は、計画書7.4の「答えを、serverには記録しない」と違う。引き継いだ人へ通知する
  （`SHR-DEC-197`）には、serverに見える変化が要るためである。利用者には、段0の報告で伝える。

#### 番号の数え間違いの訂正（2026-12-23）

- 作成者は、利用者へ、「mainの決定は160まで、記録のbranchは164まで、新しい番号は165から」と伝え、その数で
  質問もした。これは、誤りだった（各文書の末尾の「次の決定の番号は…」の番号を、決めてある番号として
  数えていた）。正しくは、mainが`SHR-DEC-159`まで、記録のbranchが`163`までで、新しい決定は`164`から
  である。同じ日に、利用者へ訂正を伝え、計画書を直した。

#### 段0（2026-12-23。文書への反映）

- 作業branch `claude/sharing-route-takeover-impl`を、計画書のbranch（`06f4de0`）から切り、記録のbranch
  `claude/sharing-v3-switch-records`（`4994fde`）を、手元でmergeした（`e865bb5`。衝突なし。
  `SHR-DEC-225`）。pushは、していない。
- 反映した文書: 要件（2章の用語、4.16、5章、6章、7章、8.1、8.2）、protocol（冒頭、3.13、3.14、4.6、5.12、
  6.2、9章）、設計（16.1、20章）、本書（この節）、検証計画（6.2g）、運用計画（16章）、対応表（19章）。
- rules、client、試験は、変えていない。productionは、`sharing-fs-v3`のままである。

#### 段1（2026-12-23。rules）

- `firebase/firestore.rules`を、`sharing-fs-v4`にした。足したのは、中断の印の文書（`pauses`）のmatchと、
  申し出の文書の`kind`の値`takeover`、field `holderKept`、protocol 4.6の遷移である。今の`give`と`take`の
  遷移は、変えていない（`open`で作れる`kind`を、`give`と`take`に限る1行だけを足した）。
- rulesの試験を足した: `firebase/tests/rules-pauses.test.mjs`（18件）と`rules-takeovers.test.mjs`（27件。commit `7c07d9b`の文の「28」は、数え間違いである）。
  `package.json`の`test:sharing-rules`へ、pathを書き足した。試験の土台（`support/harness.mjs`）の版を
  `sharing-fs-v4`にし、申し出の文書へ`holderKept`を足した。版の名前を固定していた既存の試験2件
  （`rules-host-state.test.mjs`、`rules-rooms.test.mjs`）と、`firebase/sharing-runtime.initial.json`の
  `protocolVersions`を、新しい版に合わせた。
- 結果: `npm run test:sharing-rules`は、403件が全部通った（emulator。JDKは21.0.8）。確かめた点: 同じ持ち主と
  日の引き継ぎの記録100件を、1つのbatchで作れる。中断した人が受け取っていた申し出10件を、引き継いだ人が、
  1つのbatchで`done`にできる。退出とremoveの書込に、中断の印の削除を足せる。
- clientは、まだ`sharing-fs-v3`の形の文書を書く。このrulesでは、申し出の作成が通らないので、
  `npm run test:sharing-client`は、段2でclientを直すまで、通らない見込みである（実行していない）。
- 確かめていないこと: 実際のFirestoreでの動き（deployしていない）。index定義は、変えていない。
- 訂正（同じ日。commit `c340115`）: 印を外すことを、文書の削除から、更新（`clearedByUid`、`clearedAt`を
  書く）へ改めた。削除では、誰が外したかが残らず、`SHR-TAKE-003`を満たせないためである（設計20.2）。
  rulesの試験は、409件になった（中断の印23件、引き継ぎ28件）。上の「403件」「18件」「27件」は、改める前の
  数である。

#### 段2（2026-12-23。clientを`sharing-fs-v4`にし、中断の印を付ける、外す）

- clientの版を、`sharing-fs-v4`にした（`domain/roomDocuments.ts`）。申し出の文書へ`holderKept`を足した
  （いつも`false`で書く。`true`を使うのは、段6）。前の版のroom（`sharing-fs-v1`〜`v3`）は、今までの
  「前の版のroom」の扱いになる。
- 中断の印: 文書の読み書き（`domain/pauses.ts`、`data/sharingPauseSync.ts`、`data/firebaseSharingApi.ts`）、
  同期のpanelのmember欄の入口と確認（`components/SharingMembersSection.tsx`、`SharingPauseDialog.tsx`）、
  本人の画面の1行（`SharingPauseLine.tsx`。`App.tsx`のheaderの上）、行と地図の印（破線の枠と「止」）、
  候補列のfilterの例外、通知とお知らせ。作りと、実装者が決めた点は、設計20.2、20.3にある。
- 段2に入れなかったもの（後の段）: 残りの件数と同期のiconの印（段3、4）、「残りを引き継ぐ」（段4）、
  本人が操作したときの確認（段6）、「退出する」の確認の「中断する」と、退出、remove、終了での印の片付け
  （段7）。
- 作った試験: unit（`domain/pauses.test.ts`、`domain/pauseTexts.test.ts`、
  `data/sharingSync.pauses.test.ts`。3つで66件。`otherMemberPlacements.test.ts`と
  `cellMemberPlacements.test.ts`へ、中断の場合を足した）、integration
  （`components/SharingPauses.integration.test.tsx`。17件。axeの検査を含む）、emulator
  （`data/sharingPause.emulator.test.ts`。7件。`package.json`の`test:sharing-client`へ、pathを書き足した）、
  画面（`tests/sharing-browser/sharing-pause.spec.ts`。3台。スマートフォンの幅を含む）。
- 結果（commitの前の作業ツリーで）: `npx tsc --noEmit`と`npx eslint src tests`は、誤りなし。
  `npm run test:unit`は4,802件、`npm run test:integration`は2,013件、`npm run test:sharing-rules`は409件、
  `npm run test:sharing-client`は79件、`npm run test:sharing-browser`は46件（既存の45件と、新しい1件）が通った。
  `npm run test:encoding`と`prettier --check`は通った。
- 画面写真（共有を有効にしたbuild、emulator）: `artifacts/sharing-route-takeover-stage2-screens/`
  （追跡していない）。画面の文は、案のままである（`SHR-DEC-204`。利用者の確認は、まだ）。
- 確かめていないこと: 一般機能の画面の試験（`npm run test:browser:functional`）。実際の端末、実際の
  Firestore。性能は、未確認である。

#### 段3（2026-12-23。引き継ぎの記録の読み書きと、端末の出し入れ）

- 引き継ぎの記録（申し出の文書の`kind: "takeover"`）の読み書き: 判断（`domain/handoffs.ts`の
  `decideTakeover`、step の`return`、`keep`、`finish`）、残りの計算（新しい`domain/takeovers.ts`）、
  serverの書込（`data/firebaseSharingApi.ts`の`takeOver`。1つのtransactionで、全部書くか、何も書かない。
  100件まで）、同期（`data/sharingHandoffSync.ts`）。同期の口は、`remainingOf`、`takeOver`、
  `giveBackTakeovers`の3つ（`domain/syncState.ts`、`data/sharingSync.ts`、`bridge/sharingBridge.ts`）。
- 端末の出し入れ: 引き継いだitemは、引き継いだ人の実行列の、hallの最後へ入り（位置の計算は段5）、
  受託アイテムとして扱う。持ち主の実行列は、変えない。誰の操作で済んでも、約3秒後に、記録を`done`に
  する。返すと、記録を`cancelled`にして、実行列から外す。
- 開いている申し出の扱い: 自分が出していた「引き受ける」は、持ち主に印が付いたら、引き継ぎになる。
  引き継ぐ人が答えられる「渡す」は、引き継ぎの中で受ける。ほかの開いている申し出があるitemは、飛ばす。
  中断した人が受託中だったitemを引き継いだら、元の申し出を、引き継いだ人の端末が終える。
- 表示: 残りの件数（確認のdialog、member欄の印の行）、同期のiconの印（破線の枠と「止」。引き継がれて
  いない残りがある間だけ）、通知とお知らせ（引き継いだ、返した、「引き受ける」が引き継ぎになった、
  持ち主が「全部残す」を選んだ）、地図の線（引き継がれた分を、中断した人の線と一覧から除く）。
- 実装者が決めた点（設計20.4に、理由と一緒にある）: 引き継ぐ書込を、1つのtransactionにした。元の申し出を
  終える書込は、1件ずつにした。引き継いだ時点で、自分の実行列に既にあったitemは、返しても、自分の
  実行列から外さない。返す書込は、8件ずつ並行にした。通知は、1回に届いた分だけを、1つにまとめ、日を
  入れる。同期のiconの印は、iconの下の真ん中に置き、中断した本人のiconにも出す。残りの計算の購入状態は、
  この端末が保存しているitemのものを使う。地図の線は、持ち主が「全部残す」を選んだ分を、除かない。
  段3では、「受託を終える」は、引き継ぎの記録でも、今の動きのままである（返すことにするのは、段6）。
- 段3に入れなかったもの（後の段）: 引き継ぐ画面と、付けた後の表示の「残りを引き継ぐ」（段4。同期の口を
  呼ぶ画面は、まだ無い）、入れる位置の計算と、まとめて入れる口（段5）、持ち主の端末の確認、「まとめて
  返す」の画面、返された分の入れ直し（段6）、片付け（段7）。
- 作った試験: 検証計画6.2gの「段3で作った試験」のとおり（unit 43件＋16件＋2件、integration 5件＋1件、
  emulator 11件、画面の試験への追加）。
- 結果（commitの前の作業ツリーで）: `npx tsc --noEmit`と`npx eslint src tests`は、誤りなし。
  `npm run test:unit`は4,863件、`npm run test:integration`は2,019件、`npm run test:sharing-client`は90件、
  `npm run test:sharing-browser`は46件が通った。`npm run test:sharing-rules`は通った（rulesは、段3では
  変えていない）。`npm run test:encoding`と`prettier --check`は通った。
- 不安定だった試験（直した）: emulatorの新しい試験の1件（「引き受ける」が引き継ぎになる）が、
  `npm run test:sharing-client`の4回のうち2回、失敗した。原因は、試験が、持ち主のrouteが申し出人の
  端末へ届く前に、「引き受ける」を出していたことである（「渡す人の実行リストに入っていることを、
  確かめられませんでした」で断られる。appの動きは、決まりのとおり）。試験に、routeが届くのを待つ行を
  足した。その後は、そのfileだけで4回、全体で2回、続けて通った。
- 画面写真（共有を有効にしたbuild、emulator）: `artifacts/sharing-route-takeover-stage3-screens/`
  （追跡していない）。同期のiconの印は、PCの幅と、スマートフォンの幅（375×700）で、切れずに読める。
  画面の文は、案のままである（`SHR-DEC-204`。利用者の確認は、まだ）。
- 確かめていないこと: 一般機能の画面の試験（`npm run test:browser:functional`）。実際の端末、実際の
  Firestore（transactionが読む文書の数の制約を含む。100件の書込は、emulatorで通っただけである）。
  性能は、未確認である。

#### 段4（2026-12-23。引き継ぐ画面）

- 作ったもの（設計20.3の「段4で作ったもの」、20.5の「段4で作ったもの」、20.8）: 引き継ぐ画面
  （`components/SharingTakeoverScreen.tsx`、地図の部品`components/SharingTakeoverMap.tsx`、選択の計算
  `domain/takeoverChoice.ts`）。一覧と地図で範囲を選び、確定で引き継ぐ。先に取られたときは、何も
  引き継がず、取れる分を示す。確定の後の表示に「元に戻す」を出す。入口は、中断にした直後の「残りを
  引き継ぐ」と、member欄の「このルートを引き継ぐ」の2つである。rulesと、同期の口は、変えていない。
- 段4に入れなかったもの: 方式を選ぶ画面と、歩く距離で混ぜる入れ方（段5）。それまでは、確定のbuttonが
  直に引き継ぎ、hallの最後へ入れる。
- 実装者が決めた点（設計20.5、20.8に、理由と一緒にある）: 画面を開く口を、受託アイテムの画面と同じstoreに
  置いた。開いた直後は、引き継げるitemが全部選ばれている。一覧はhallごとで、優先度では分けない。hallの
  並びは、中断した人の実行列で最初に出てくる順である。地図は、選んだマスの色を変え、番号を付け、線は
  描かない。マスを押すと、そのスペースの引き継げるitemを、まとめて選ぶ・外す。「元に戻す」は、自分の
  実行列の並びと、購入状態が、引き継いだ直後と同じである間だけ出す（ほかのmemberが、自分の実行列のitemの
  購入状態を変えたときも、消える）。入口は、残りが1件以上あるときだけ出す。
- 途中で見つけて直した点: 地図で、選んだマスの番号が出ていなかった。appの地図（`MapCanvas`）は、線の
  区間が1つも無いと、番号を描かない。地図を作り物に置き換えた結合試験では、分からなかった。共有を有効に
  したbuildの画面写真で見つけ、1マスだけの区間を渡す形に直した（線は出ない）。画面の試験に、番号の印が
  実際に描かれたことの確認（canvasの色を数える）を足した。
- 作った試験: 検証計画6.2gの「段4で作った試験」のとおり（unit 12件、integration 19件＋11件、E2E 1件。
  3つのbrowserのroomを作る手順を、`tests/sharing-browser/sharingRoomOfThree.ts`へ取り出した）。
- 結果（commitの前の作業ツリーで）: `npx tsc --noEmit`と`npx eslint src tests`は、誤りなし。
  `npm run test:unit`は4,875件、`npm run test:integration`は2,048件（その後に、integrationを1件足した。
  足したfileは、19件が通った）、`npm run test:sharing-client`は90件、`npm run test:sharing-browser`は
  47件が通った。`npm run test:encoding`と`prettier --check`は通った。`npm run test:sharing-rules`は、
  流していない（rulesは、段4では変えていない）。
- 画面写真（共有を有効にしたbuild、emulator）: `artifacts/sharing-route-takeover-stage4-screens/`
  （追跡していない。12枚）。一覧、地図、確定の後の表示は、PCの幅と、スマートフォンの幅（375×700）で、
  切れずに収まる。画面の文は、案のままである（`SHR-DEC-204`。利用者の確認は、まだ）。
- 確かめていないこと: 一般機能の画面の試験（`npm run test:browser:functional`）。実際の端末、実際の
  Firestore。実際の地図（数万マス）での、選んだマスの見分けやすさ（見たのは、3マスの試験用の地図だけで
  ある）。送受信を担当していないtabでの、引き継ぐ画面。性能は、未確認である。

#### 段5（2026-12-23。実行列へ入れる順の計算と、方式を選ぶ段）

- 作ったもの（設計20.6、20.8の「段5で作った分」）: 距離の計算（`domain/takeoverDistances.ts`）、順の計算
  （`domain/takeoverOrder.ts`。方式AとB、ずれ）、画面の状態から計算の入力を作る所
  （`domain/takeoverPlan.ts`）、worker（`worker/takeoverOrder.worker.ts`、`data/takeoverOrderClient.ts`、
  `hooks/useTakeoverOrder.ts`）、方式を選ぶ段（`components/SharingTakeoverMethod.tsx`）、順を確かめる地図
  （`components/SharingTakeoverRouteMap.tsx`）。appの境界の、外からの出し入れの口へ、並べ直す種類
  （`order`）を足した。同期の口は、`takeOver`へ入れる順を、`giveBack`へ前の順を、渡せるようにした。
  rulesと、serverの文書の形は、変えていない。
- commitは、2つに分けた。計算と口（`51848f1`）と、画面（その次のcommit）である。
- 実装者が決めた点（設計20.6、20.8に、理由と一緒にある。利用者の確認は、まだ）:
  - 距離は、線を描く今の計算ではなく、同じ「通れる・通れない」の決まりで、マスの歩数を数える。
  - 方式Aは、「1つずつ差し込む」のではなく、自分の順と、中断した人の順の両方を保つ混ぜ方の全部から、
    最も短いものを選ぶ。同じ歩数なら、引き継いだ訪問先を前に置く。
  - 済んだ訪問先は、方式AでもBでも、実行列の中の位置を保つ（初めの案の「済んだ訪問先より前へは、
    入れない」を改めた）。
  - 場所の無い、自分の訪問先は、方式Aでは直前の訪問先の後ろのまま、方式Bでは測れる訪問先の後ろへ置く。
  - 道が無い区間は、歩く距離の目安に足さず、件数を出す。
  - 方式を選ぶ段を出すのは、地図があり、選んだitemのうち1件でも地図に場所があるときである。
  - 始点を地図で選べるのは、「地図で変える」を押した後だけである。地図で確かめている間、マスを押しても、
    何も起きない。
  - 「ホールを回る順」は、新しいまとまりがあり、まとまりが2つ以上のときだけ出す。動かせるのは、新しい
    まとまりだけである。
  - 順を計算できなかったときは、その旨を出し、順なしで引き継げる（hallの最後へ入る）。
  - 「元に戻す」は、実行列の順を戻す。hallの順は、戻さない。
  - 方式AとBは、1回の計算で両方を求め、両方の歩く距離の目安を、選ぶ前に並べて出す。
- 途中で見つけて直した点: hallが1つだけのとき（空の実行列へ、1つのhallの分を引き継ぐとき）にも、
  「ホールを回る順」の欄が出ていた（「東館は、最後（1番目）に回ります。」）。順を選ぶ余地が無いので、
  出さない形に直した。共有を有効にしたbuildの、スマートフォンの幅の画面写真で見つけた。結合試験と、
  画面の試験に、確認を足した。
- 作った試験: 検証計画6.2gの「段5で作った試験」のとおり（unit 9件＋21件＋14件＋6件、既存のfileへ
  7件＋2件、worker 4件、integration 9件＋8件、既存のfileへ10件、E2Eは既存の1件を広げた）。
- 距離の計算の時間（診断。`SHR-DEC-206`。合格の基準は無い）: `takeoverOrder.diagnostic.test.ts`を、
  このPCのNodeで、1回流した（5回の測定）。地図は、作り物の200×200（4万マス。スペース12,210マス）、
  訪問先は、自分の残り50か所と、引き継ぎ50か所で、全部が1つのまとまりである。
  - 地図を読む: 中央値0.4ms（最大0.5ms）。
  - 訪問先101か所からの歩数の表: 中央値19.9ms（最大20.6ms）。
  - 表を作って、方式AとBの順を求めるまで: 中央値24.3ms（最大28.1ms）。方式Bは、時間の上限（2秒）に
    届かずに終わった。
  - 歩く距離の目安は、方式Aが9,312マス、方式Bが2,637マスだった（作り物の並びでの値）。
  - 記録: `artifacts/sharing-route-takeover-stage5-order-diagnostic.json`（追跡していない）。
  - 測っていないもの: 実際の地図、スマートフォン、browserのworkerでの時間。地図の線を描く時間
    （確かめる地図は、今の線の計算を使う）。
- 結果（commitの前の作業ツリーで）: `npx tsc --noEmit`と`npx eslint src tests`は、誤りなし。
  `npm run test:unit`は4,934件、`npm run test:worker`は313件、`npm run test:integration`は2,075件
  （その後に、integrationを3件足した。足したfileは、9件と29件が通った）、`npm run test:sharing-client`は
  90件、`npm run test:sharing-browser`は47件が通った。`npm run test:encoding`と`prettier --check`は
  通った。`npm run test:sharing-rules`は、流していない（rulesは、段5では変えていない）。
- 画面写真（共有を有効にしたbuild、emulator）: `artifacts/sharing-route-takeover-stage5-screens/`
  （追跡していない。18枚。方式を選ぶ段は、`04c`〜`04f`と、スマートフォンの幅の`09b`、`09c`）。方式を選ぶ
  段と、確かめる地図は、PCの幅と、スマートフォンの幅（375×700）で、切れずに収まる。画面の文は、案の
  ままである（`SHR-DEC-204`。利用者の確認は、まだ）。
- 確かめていないこと: 一般機能の画面の試験（`npm run test:browser:functional`）。実際の端末、実際の
  Firestore。実際の地図（数万マス）と、多くの訪問先での、番号と線の見分けやすさ（見たのは、3マスの
  試験用の地図と、訪問先2か所だけである。`M-TAKE-013`）。「ホールを回る順」、ずれの一覧、道が無い区間の
  文が出る場合の、スマートフォンの幅での表示（結合試験で中身を確かめただけで、画面写真は無い）。
  送受信を担当していないtabでの、引き継ぐ画面。既存の性能4群は流しておらず、性能は未確認である。

#### 段6（2026-12-23。本人が戻ったときの確認、中断中の操作の後の確認、「返す」）

- 作ったもの（設計20.7、20.8の「段6で作った分」、protocol 5.12の「段6で確定した細部」）:
  - 同期（`domain/handoffs.ts`、`data/sharingHandoffSync.ts`）: 持ち主の端末が尋ねる対象と、尋ねた記録の
    控え。「全部外す」「全部残す」の口（`answerTakenOver`）。返された分の入れ直し。引き継いだitemが、
    手で実行列から外れたことの検出と、戻す口（`putBackTakeovers`）。中断中の本人の操作の数え方。
  - 画面: 3つの確認を出す部品（`components/SharingReturnHost.tsx`。新しいfile。`App.tsx`が置く）。
    受託アイテムの一覧（`components/SharingEntrustedHost.tsx`）の「まとめて返す」と、引き継いだitemの
    「受託を終える」の確認。尋ねたことのtabの記憶（`hooks/pauseBackAsked.ts`。新しいfile）。
  - rulesと、serverの文書の形は、変えていない。
- 実装者が決めた点（設計20.7、20.8に、理由と一緒にある。利用者の確認は、まだ）:
  - 引き継いだitemを、手で実行列から外したときの確認は、外す前ではなく、外した直後に出す。appには、
    外す前に確かめる差し込み口が無く、外す道が3つ（編集modeの列の間の移動、地図のpopup、itemの削除）に
    分かれている。列の間の移動は、D&Dと`transfer`の性能を測る道なので、手を入れない形にした。
    「返さずに、実行リストへ戻す」を選ぶと、外す前の位置へ入れ直す。serverとつながっていないときは、
    「返す」を押せない形にし、戻すことだけを選べる（`SHR-DEC-221`の「断ったときは、外さない」
    「つながっていないときは、外す操作を断る」を、外した後に戻す形で満たす）。
  - 中断中の本人の操作は、同期が数える（自分の購入状態の変更、同期が自分で行ったものでない実行列の
    変化、受け渡しの申し出と応答）。「ルートを復元」など、同期のほかの部分が実行列を変えたときも、
    本人の操作として数える（区別していない。誤って、1回尋ねることがある）。
  - 引き継がれた分の確認に答えたら、その印については、「戻りましたか？」を尋ねたことにする（同じ画面に、
    印を外すcheckがあるため）。
  - 尋ねる対象は、そのitemが、この端末の実行列にあるものだけである。
  - 「全部外す」の後、持ち主のrouteからitemが消えるので、ほかの人の画面の「残りN件」には、外した分が
    数えられなくなる（今の数え方のまま）。
  - 引き継いだ、返した、残した、の通知は、最初の差を知ってから1.5秒待ち、合わせて1回で出す。
  - 3つの確認は、1つずつ出す。順は、手で外した引き継ぎ、引き継がれた分、「戻りましたか？」である。
    利用者の操作の途中（drag、範囲選択、開いているdialogやmenu）では、出さない。
- 途中で見つけて直した点（段3の動きの不具合）: 2件以上をまとめて返す、または残すと、記録の書込が1件ずつ
  届くので、ほかの人への通知が、「1件返しました」の2回になっていた（件数をまとめる決まり`SHR-DEC-219`に
  合わない）。通知を、少し待って合わせる形に直した。同期のunitに、確認を足した。
- 段6に入れなかったもの: 退出、remove、終了の確認の文と片付け（段7）。画面の文の確定（案のまま。
  `SHR-DEC-204`）。
- 作った試験: 検証計画6.2gの「段6で作った試験」のとおり（unit 3件＋17件、integration 15件、emulator
  1件、E2Eは新しいspecの1件）。
- 結果（commitの前の作業ツリーで）: `npx tsc --noEmit`と`npx eslint src tests`は、誤りなし。
  `npm run test:unit`は4,954件、`npm run test:worker`は313件、`npm run test:integration`は2,091件、
  `npm run test:sharing-client`は91件、`npm run test:sharing-browser`は48件が通った（画面の試験の全体を
  流した後に、確認の画面の小さな直しを1つ入れ、新しいspecだけを、その後のbuildで流し直して通した）。
  `npm run test:encoding`と`prettier --check`は通った。`npm run test:sharing-rules`は、流していない
  （rulesは、段6では変えていない）。
- 途中で落ちた試験と、その扱い: E2Eの最初の版は、購入状態を選ぶmenuを待って時間切れになった（実行modeの
  購入状態のbuttonは、押すと次の状態へ進む作りで、menuは出ない。試験の書き方の誤りで、製品の動きは
  正しかった。試験を書き直した）。emulatorの試験の最後の1行は、期待値の書き誤りだった（返していない
  1件は、引き継いだ人の実行列に残る）。
- 画面写真（共有を有効にしたbuild、emulator）: `artifacts/sharing-route-takeover-stage6-screens/`
  （追跡していない。7枚）。「戻りましたか？」、「引き継がれたアイテム」（スマートフォンの幅375×700）、
  「返すアイテムを選ぶ」、「受託を終える」の確認、「引き継いだアイテムを返します」。どれも、切れずに
  収まっている。画面の文は、案のままである（`SHR-DEC-204`。利用者の確認は、まだ）。
- 確かめていないこと: 一般機能の画面の試験（`npm run test:browser:functional`）。実際の端末、実際の
  Firestore。地図のpopupから外したときの画面。同じaccountの2台。2日以上あるeventでの、日ごとの確認。
  スマートフォンの幅での、「返すアイテムを選ぶ」と「引き継いだアイテムを返します」（PCの幅だけで見た）。
  送受信を担当していないtab。既存の性能4群は流しておらず、性能は未確認である（`transfer`の道には、
  codeを足していない。共有中のeventを開いている間だけ、確認の部品が1つ増える）。

#### 段7（2026-12-23。退出、remove、終了の片付けと、確認の文）

- 作ったもの（設計20.9の「段7で作った分」、protocol 5.12の「段7で確定した細部」）:
  - 片付け（`data/roomService.ts`）: 退出とremoveの書込に、その人が対象の中断の印の削除を入れた。終了で、
    印を全部消す。serverの口（`leaveRoom`と`removeMember`の`pauseIds`、`listPauses`、`deletePauses`）と
    rulesは、段1、2で作ってあり、変えていない。
  - 確認の文（`components/RoomDetail.tsx`、`domain/takeoverTexts.ts`）: 退出の確認と、removeの確認に、
    引き継がれていない残りの件数を足した。退出の確認に、「中断する」のbuttonを足した（`sharingUi.tsx`の
    `ConfirmGroup`に、3つ目のbuttonの口）。表示中の日を、共有の画面へ渡す口（`App.tsx`、
    `SharingPanel.tsx`の`shownDay`）。残りと印の口を、画面へ出した（`hooks/useSharingSession.ts`の
    `takeover`）。
  - 同期は、変えていない（印と記録が消えた後の動きは、今の作りのままで、決まりに合っていた。unitで
    確かめた）。
- 実装者が決めた点（設計20.9に、理由と一緒にある。利用者の確認は、まだ）:
  - 残りの件数は、全部の日を合わせて数え、日が2つ以上のときは、日ごとの件数も出す。日は、eventのitemの
    日から求める。数えるのは、このtabがroomを追っていて、つながっているときだけである。
  - 「中断する」は、表示中の日に残りがあり、その日の自分の印が無く、印を付けられるときだけ出す。
    押すと、もう一度は確かめずに、印を付ける（退出の確認が、1回の確認に当たる）。別の日、別のeventを
    表示しているときは、件数だけを出す。
  - 退出とremoveで消す印は、外してある印の文書も含む。
  - 終了では、印を、申し出の後、memberの前に消す。
- 段7に入れなかったもの: roomの終了の確認の文（今の文のまま。終了は、全員の共有が止まるので、残りの
  件数は足していない）。画面の文の確定（案のまま。`SHR-DEC-204`）。
- 作った試験: 検証計画6.2gの「段7で作った試験」のとおり（unit 7件＋5件、emulator 1件、integration 3件、
  E2Eは新しいspecの1件）。
- 結果（commitの前の作業ツリーで）: `npx tsc --noEmit`と`npx eslint src tests`は、誤りなし。
  `npm run test:unit`は4,966件、`npm run test:worker`は313件、`npm run test:integration`は2,094件、
  `npm run test:sharing-client`は92件が通った。`npm run test:sharing-browser`は、全体で49件のうち
  48件が通り、既存の1件が落ちた（下）。期待を改めた後、そのspecと新しいspecだけを流し直して、4件が
  通った（改めた後に、全体は流し直していない）。`npm run test:encoding`と`prettier --check`は通った。
  `npm run test:sharing-rules`は、流していない（rulesは、段7では変えていない）。
- 途中で落ちた試験と、その扱い: unitの既存の2件は、退出とremoveが呼ぶ口の並びの期待に、`listPauses`が
  無かった（期待を改めた）。E2Eの最初の版は、同期のiconの属性（`data-sync-untaken`）の値を、件数だと
  思って書いていた（値は、`true`／`false`である。試験の書き方の誤りで、製品の動きは正しかった）。
  既存のE2E（`sharing-handoff-screens.spec.ts`の、退出の確認の文）は、文を完全一致で見ていて、後ろに、
  段7の「引き継がれていない残りが2件あります…」が続くようになったので落ちた（意図した変化。そのmemberの
  実行列には、受託アイテムと自分のitemが、1件ずつある）。期待を、新しい文に改めた。
- 画面写真（共有を有効にしたbuild、emulator）: `artifacts/sharing-route-takeover-stage7-screens/`
  （追跡していない。4枚）。退出の確認（PCの幅と、スマートフォンの幅375×700）、「中断する」を押した後、
  removeの確認。どれも、切れずに収まっている。画面の文は、案のままである（`SHR-DEC-204`。利用者の確認は、
  まだ）。
- 確かめていないこと: 一般機能の画面の試験（`npm run test:browser:functional`）。実際の端末、実際の
  Firestore。2日以上あるeventでの、実際の画面（日ごとの件数は、integrationで見た）。removeの確認の、
  スマートフォンの幅での表示。roomの終了の、実際の画面。既存の性能4群は流しておらず、性能は未確認である
  （一覧の操作の道には、codeを足していない。足したのは、共有の画面の確認と、退出、remove、終了の書込
  だけである）。

#### 段8（2026-12-23。残りの試験と、回帰の確認。test用projectとproductionは、行っていない）

- 行ったこと:
  - 対応表19章で、試験がそろっていなかった7行（`SHR-TAKE-004`、`008`、`016`、`022`、`025`、`026`、
    `027`）を見直した。`004`と`008`は、試験ができていた。残りの5行に、結合試験を5件足した（検証計画
    6.2gの「段8で作った試験」）。これで、`SHR-TAKE-001`〜`027`の全部の行が、`NOT RUN`（試験はそろい、
    release候補では、まだ判定していない）になった。
  - 製品のcode、rules、serverの文書の形は、変えていない。
  - 距離の計算の時間の診断は、段5で測ったもの（上の「段5」）のままで、測り直していない。
- 行っていないこと（別の承認が要る）: test用projectへのdeployと確認、productionの切り替え（v3からv4）、
  push、PRの作成。
- 結果（commit `82e74be`の後。文書だけが未commitの作業ツリーで）:
  - `npx tsc --noEmit`と`npx eslint src tests`は、誤りなし。`npm run test:unit`は4,966件、
    `npm run test:worker`は313件、`npm run test:integration`は2,099件が通った。
  - `npm run test:sharing-rules`は409件、`npm run test:sharing-client`は92件、
    `npm run test:sharing-browser`は、全体の49件が通った（段7で期待を改めた後の、流し直しを兼ねる）。
  - 一般機能の画面の試験（共有を無効にしたbuild。axeの検査を含む）: 670件が通り、54件はskip、失敗と
    再試行は無い。`npm run test:browser:functional`は、buildの最後の検証が、作業ツリーがdirty（文書を
    書いている途中だった）という理由で止まったので、できた`dist`（commit `82e74be`のsource）に対して、
    同じ条件（`--grep-invert "@shopping-performance|@shopping-large-list-diagnostic" --workers=4`）を、
    `--shard=1/2`（345件が通り、54件はskip）と`--shard=2/2`（325件が通った）に分けて流した。buildの
    検証（`verify-release-a-build`）そのものは、通していない。
  - `npm run test:encoding`と`prettier --check`は通った。
- 確かめていないこと: 実際の端末、実際のFirestore（rulesの式と、引き継ぐ書込のtransactionが、制約に
  収まること）。実際の地図（数万マス）での、引き継ぐ画面と、距離の計算の時間。スマートフォンでの、距離の
  計算の時間。同じaccountの2台。2日以上あるeventでの、実際の画面。実際の2つのtabでの、送受信を担当して
  いないtab。手動の確認（`M-TAKE-001`、`004`、`007`、`009`、`013`、`020`）。既存の性能4群は流しておらず、
  性能は未確認である（`SHR-DEC-206`）。画面の文と、privacyの文面は、案のままで、利用者の確認は、まだで
  ある（`SHR-DEC-204`）。

#### 段8の後（2026-12-23。画面の文の一覧と、privacyの文面）

- 画面の文と、privacyの文面を、利用者が確かめるための一覧を作った
  （`docs/sharing-feature-route-takeover-texts-20261223.md`。文に記号を振り、直すかどうかを決めてほしい
  点を、末尾に8つ挙げた）。確定は、まだである（`SHR-DEC-204`）。
- 一覧を作る途中で、privacyの文面に足すと決めていた2文（設計16.1）が、appに入っていないことに気付いた
  （段0〜段8の割り振りから漏れていた）。案の文のまま、共有を始める前と、参加する前の文面へ足した
  （`components/privacyTexts.ts`）。unit（`privacyTexts.test.ts`。6件）で、文と、並ぶ位置を確かめた。
- 結果: `npx tsc --noEmit`は、誤りなし。`npm run test:integration`は2,099件が通った。共有を始める、
  参加する画面のE2E（`tests/sharing-browser/sharing-rooms.spec.ts`）は、5件が通った。
- 確かめていないこと: 文面が2文長くなった確認の画面の、スマートフォンの幅での見え方（画面写真は、
  撮っていない）。
- 利用者が、一覧の末尾の8点のうち、3点を決めた（2026-12-23）。文と、文を完全一致で見ている試験を直した。
  - 共有の画面に出る文だけ、「メンバー」を「参加者」にする（privacyの1文目、退出の確認、参加者を外す確認。
    同じ画面に出る「中断する」を押した後の文も、同じ決まりで直した。この1文は、利用者に、まだ確かめて
    いない）。同期のパネル、通知、引き継ぐ画面の文は、「メンバー」のまま。
  - privacyの1文目の括弧の中へ、日を足す（「誰が、誰に、どの日に付けたか」）。
  - 退出の確認に足す文の真ん中を、「退出すると、ほかの参加者は、この残りを引き継げなくなります。」へ縮める。
  - 結果: `npx tsc --noEmit`は、誤りなし。unit（`privacyTexts.test.ts`）は6件、integration
    （`SharingFlows.integration.test.tsx`）は55件、E2E（`sharing-takeover-leave.spec.ts`、
    `sharing-handoff-screens.spec.ts`、`sharing-rooms.spec.ts`）は、9件が通った。
- 利用者が、続けて4点を決めた（同じ日）。文と、文を見ている試験を直した。
  - 対象の日が、roomの日ごとの設定に無いときに断る文へ、理由と、どうなれば行えるかを書く（「この日は、
    まだルームで共有されていないため、中断にできません。ホストの端末が通信できるときに、共有されます。」）。
    受け渡しの同じ場合の文も、同じ形に直す。この点は、利用者の問い（後から日を足しても、中断に
    できないのか）を受けて、文が出る場合をコードで確かめ直した。後から足した日も、hostの端末が送れば、
    中断にできる。文が出るのは、hostの端末が、その日を、まだ送っていない間と、共有できる日の数（10日）、
    名前の長さ（40文字）を超える日だけである（初めの質問の、私の例は誤っていた）。
  - ほかの人が引き継いだitemの呼び方を、「取得済み」から「引継済」にする（利用者が書いた語）。
  - 地図の升目の呼び方を、「マス」から、地図の画面と同じ「セル」にする（距離は「約Nセル分」）。
  - 引き継がれたときの通知の末尾を、「引き継がれていない残りは、あとN件です。」「これで、全部
    引き継がれました。」にする。
  - 結果: `npx tsc --noEmit`は、誤りなし。`npx eslint`（変えたfile）は、警告なし。`npm run test:unit`は
    4,967件、`npm run test:integration`は2,099件が通った。`npm run test:sharing-client`は、92件が通った。
    `npm run test:sharing-browser`（全体）は、49件が通った。
  - unitの1件（`domain/takeovers.test.ts`）は、初めは落ちた。試験が、古い文の末尾（「残りは、
    ありません。」）を見ていたためで、期待を新しい文に直した。製品のcodeの誤りではない。
- 残っていた点（退出の確認で「中断する」を押した後の文を「ほかの参加者が」に直したこと、「中断にする」
  「中断する」の使い分け、一覧で「確定」と書いていなかった文）は、利用者が、一覧のまま確定にした（同じ日）。
  これで、引き継ぎの画面の文と、privacyの文面は、全部確定した（`SHR-DEC-204`）。文の定義の注記と、設計、
  要件、一覧の「案」の記述を、「確定」に直した（画面の文は、変えていない）。

#### 段取り

| 段  | 内容                                                                                                 | 状態 |
| --- | ---------------------------------------------------------------------------------------------------- | ---- |
| 0   | 決定を、既存の文書へ反映する。番号を振る                                                             | 済み |
| 1   | rulesを`sharing-fs-v4`にする（中断の印の文書、引き継ぎの記録、広げる遷移）。rulesの試験              | 済み |
| 2   | clientを`sharing-fs-v4`にする。中断の印の読み書き、監視、表示、通知（付ける、外すまで）              | 済み |
| 3   | 引き継ぎの記録の読み書きと、端末の出し入れ。受託アイテムへの接続。開いている申し出の扱い。通知       | 済み |
| 4   | 引き継ぐ画面（一覧と地図、範囲、同時の扱い、「元に戻す」）。入れる位置は、まず、hallの最後へ足す形   | 済み |
| 5   | 距離の計算（方式A、B）、方式を選ぶ画面、「優先」「委託無」のずれ、hallの順、始点の変更、地図での確認 | 済み |
| 6   | 本人が戻ったときの確認、中断中の操作の確認、「まとめて返す」、外す・「受託を終える」を返すことにする | 済み |
| 7   | 退出、remove、終了の確認の文と、片付け                                                               | 済み |
| 8   | emulatorの試験、画面の試験、距離の計算の時間の診断。test用projectでの確認と、productionの切り替え    | 一部 |

- 公開は、段5までそろってから、1回で行う（`SHR-DEC-224`）。段8のうち、test用projectでの確認と、
  productionの切り替えは、別の承認が要る。時期は、利用者が決める（`SHR-DEC-205`）。段8の「一部」は、
  この2つが残っていることを指す（試験と診断は、済んだ）。
- 画面の文と、privacyの文面は、案のまま画面へ入れ、画面を作ってから、利用者が確かめて確定する
  （`SHR-DEC-204`）。2026-12-23に、確定した（上の「段8の後」）。

#### 確かめていないこと

- 段1〜段8は、上の各段の「結果」のとおり、emulatorと試験で確かめた。test用projectと、productionでは、
  何も確かめていない（deployしていない）。
- 実際のFirestoreで、rulesの式と、引き継ぐ書込のtransactionが、制約に収まること。実際の地図と、
  スマートフォンでの、距離の計算の時間。引き継ぐ画面の地図を、実際の地図（数万マス）で見たときの、
  選んだマスと、回る順の番号の見分けやすさ。
- 性能は、未確認である（距離の計算の時間だけを、診断として測った。段5の記録。既存の性能4群は、
  流していない。`SHR-DEC-206`）。

次の決定の番号は、`SHR-DEC-226`である。
