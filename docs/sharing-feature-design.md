# 共有・連携機能 設計

> 状態: M5まで実装済み（M6は進行中。2026-12-10 改訂。2026-12-14に、M4までの実装と
> 照合し、M4bとM5の実装を記載した。同じ日に、M6で足した、起動を止めた画面でのfragmentの除去
> （15章）と、診断情報（16章）を記載した。2026-12-16に、同期の状態の表示をアイコンとパネルへ、
> 地図の画面の回る順番の選択を切り替えのbuttonへ変えたことを記載した（4章、10.7、13章）。
> 2026-12-17に、別の端末での復旧（`sharing-fs-v2`）を記載した（4章、5.2、6章、9章、10.6〜10.8、
> 13章、16.1）。productionへの切り替えは、未実施である。同じ日に、memberによるitemの追加と、
> 実行列のitemの受け渡し（`sharing-fs-v3`）の設計を、19章に書いた。19章と、各章の「`sharing-fs-v3`」と
> 書いた段落は、決定した設計である。そのうち、memberによるitemの追加（19.2）は、画面まで作った
> （19.2の「段2で作ったもの」から「段3で作ったもの」まで）。受け渡しは、申し出の読み書き、状態の
> 計算、監視、端末の記録まで作り（19.3の「段4で作ったもの」）、端末の実行列を変える口も作った
> （19.3の「段5で作ったもの」）。受け渡しの画面は、申し出る・応じる画面（19.4の「段6で作ったもの」）と、
> 位置を決める画面、受託アイテムの表示（19.5、19.6の「段7で作ったもの」）まで作った。段7の後の、
> 利用者の決定（`SHR-DEC-103`〜`119`。2026-12-19）も、19.5、19.6へ入れた。限数の引継ぎ
> （19.7）は、未実装である）
>
> 本書は`event-shopping-planner-routeplanning-1.9.6.7`の共有機能の設計である。各章の、日付と
> milestoneを付けた段落（「M3で作った」「M4で決めた」など）が、実装した内容である。それ以外は設計で
> あり、実装済みであることを示さない。実装が本書と違う点は、[実行計画](./sharing-feature-plan.md) 9章に
> まとめた。共有は、feature flagを有効にしたbuildだけで動く。通常のrelease buildには入っていない。
>
> 2026-12-10の利用者決定により、基盤をFirebase（Authentication、Firestore、Security Rules。
> Cloud Functionsなし）へ変更し、現行ソースの構成に合わせて全体を見直した。

## 1. 設計目標

- 既存のlocal-first機能を共有機能から独立して維持する。
- server正本、server replica、楽観的変更、outboxの境界を明確にする。
- 二重実行、通信断、順序逆転、同時更新、資格失効を安全に扱う。
- 共有不能時にlocal eventを失わず、明示的なfallbackへ移れるようにする。
- 既存の買い物操作の反応の速さを変えない。
- MVP対象外の将来機能を文書構成や状態管理へ先行投入しない。

## 2. 現行コードから見た制約

2026-12-10時点のソースで確認した内容である。実装の着手時に、変わっていないことを確認し直す。

### 2.1 状態管理と操作の経路

- 主状態はapplication snapshotとして持ち、変更はmutation coordinator
  （`src/app/commands/applicationMutationCoordinator.ts`）への依頼として1か所を通る。
- 購入状態、価格、数量、remarksの変更は、`src/app/commands/useShoppingItemMutationCommands.ts`の
  `updateItem`／`updateItems`から、`src/app/state/useApplicationSnapshot.ts`の`updateItemFields`
  （入力の型は`src/app/state/itemFieldMutation.ts`）へ集まる。
- 例外がある。品目の編集dialogは別の経路（編集の計画を直接依頼する）を通る。追加、削除、並べ替えは
  event listを置き換える経路を通る。
- 利用者の操作には付随する処理がある。購入済みにするには価格が要る。売切では事後通販の回答を
  remarksへ書くことがある。編集mode以外で状態、価格、数量を変えると`protectionLevel`が自動で変わる。

共有機能は、この経路の外から状態を直接書き換えない。送信は、変更が確定した後に同じ境界で拾う。
受信は、専用の依頼として同じcoordinatorへ渡し、利用者の操作に付随する処理を起こさない。

### 2.2 local永続化

- IndexedDB `EventShoppingPlannerDB`はversion 11（`src/persistence/db/constants.ts`）。保存はworkerで行う。
- eventごとに1 recordで、`ShoppingItem[]`全体を持つ。itemごとのversionはない。
- `syncQueue` storeは、現在は永続化の制御情報（世代、checkpointなど）を持つ。共有には使わず、触らない。

共有実装では次を行う。

- 共有専用のdataは、既存とは別のIndexedDB databaseへ置く（5.2）。既存databaseのversionを上げない。
- 共有databaseを開けない、または壊れている場合は、共有だけを無効化する。既存storeを初期化しない。
- 共有databaseはlocalStorage fallbackの対象にしない。

### 2.3 buildと配信の制約

- client向けの環境変数は、`vite.config.ts`の`envPrefix`の設定により、自動ではclientへ渡らない。
  `vite.config.ts`の`define`へ1つずつ書いた定数だけが渡る（build IDと同じ方法）。
- buildの入力にする`VITE_*`の環境変数は、許可された名前だけである
  （`scripts/lib/artifact-builder-core.mjs`の一覧。Vercelのbuildへ渡す名前は
  `scripts/provider/vercel-command-environment.mjs`の一覧）。feature flagとFirebaseの接続設定を
  足すときは、これらの一覧も同じ変更で更新する。
- `config/provider-policy.json`は、server側とVercelの実行時の環境変数の名前を固定するものである。
  client向けの定数は対象ではない。
- CSPの正本は`config/csp-policy.json`で、`connect-src 'self'`、`script-src 'self'`である。`connect-src`を
  変えるときに同じ変更で直す必要があるのは、`config/csp-policy.json`、`vercel.json`（描画済みの
  CSP文字列）、`src/pwa/cspPolicy.test.ts`の3つである。ほかの検査と試験は、正本を読んで追従する。
- 依存の追加は`config/direct-dependency-usage.json`への登録が要る（`npm run verify:dependency-usage`）。
- `config/architecture-policy.json`に、起動経路から特定のSDKへ到達しないことを検査する規則がある。
  Firebase SDKにも同種の規則を追加する。
- Service Worker（`src/sw.ts`）は、別originへの通信とGET以外を素通しする。
- 既存のSupabaseは、計測とCSP reportの受け口としてserver側（`api/`）だけで使っている。共有機能とは
  関係を持たせない。

### 2.4 Firebase

共有有効化は、次の全条件を満たす場合だけとする。

1. client feature flag（build時の定数）が有効である
2. Firebaseの接続設定が揃っている
3. `sharingConfig/runtime`を取得でき、clientのprotocol versionが受け付けられている
4. 利用者がGoogle loginしている

1と2を満たさない場合、Firebase SDKを読み込まない。4は、利用者が共有の入口を開いたときに初めて
確認する。3は、roomの作成、招待のpreviewと参加、同期を始めるときに確認する（2026-12-14決定。
共有を使わない利用者の起動時に通信しない）。

M5の実装（2026-12-14。実行計画9.3のNo. 2）: 3を読むのは、roomの作成、招待のpreviewと参加、同期を
始めるとき、書込がserverに拒否された後である。同期のsessionは、roomごとに、同期を始めるときに
1回だけ読む（つなぎ直しのたびには読まない）。`writesEnabled`が閉じているか、文書が無ければ、
listenerを付けずに`sharing_disabled`で止め、理由を、同期の状態のアイコンから開くパネルに示す
（13章）。受け付けるprotocol versionにclientのversionが無ければ、`protocol_mismatch`で止める。roomの版が、
clientの版より前の場合は、`room_outdated`で止め、hostによる終了を求める文を示す（appの更新を求める文では
ない。`SHR-DEC-143`。protocol 8章）。止まったroomで利用者が「もう一度つなぐ」を
押すと、もう1回読む。同期中に3が閉じられた場合は、次の書込が拒否された時点で止まる（それまでは
受信が続く。開いている端末へ、閉じたことを知らせる通信は無い）。

使うのはFirebase AuthenticationとFirestoreだけとする。Cloud Functions、Realtime Database、Storage、
Hosting、Analyticsは使わない。

### 2.5 識別子

- eventは変更可能な`eventName`をkeyにしている。安定IDはない。
- `EventMetadata`（`src/types/item.ts`）の記録は、spreadsheetのURLを持つeventにしかない。全eventに
  あるとは限らない。
- item IDは、一括追加（貼り付け、CSV、Google Sheet）、sheet更新では`crypto.randomUUID()`、XLSX取り込み
  ではfileのID列の値（空ならUUID）である。手動の1件追加（`src/features/events/itemOps/crud.ts`）だけが、
  時刻と乱数を組み合わせた文字列で発番していた。M1で`crypto.randomUUID()`へ変えた。それより前に
  手動で追加したitemには、元の形式のIDが残る。
- XLSXのID列には、形式、長さ、文字の検査がない（空でないこと、event内で重複しないことだけ）。
- 同じXLSXを取り込んだ端末どうしは、item IDが一致する。同じGoogle Sheetを別々に取り込んだ端末は、
  item IDが一致しない。

方針（2026-12-10決定）:

- eventへ固定IDを追加しない。roomとlocal eventの結び付け（room link）は、共有専用databaseで持つ（5.1）。
- 既存item IDはそのまま維持し、room内のitem文書のIDに使う。
- 手動の1件追加の発番を`crypto.randomUUID()`へ変える（既存のitemのIDは変えない）。
- Firestoreの文書IDに使えない値（`/`を含む、長すぎるなど）は、room作成前に検出して案内する。
- 参加した端末では、hostのitem IDを正とする。item IDが一致するlocal eventだけを紐付け候補にする。

### 2.6 複数tabの現在の動作

- 共有以外のdataについて、tabの間で調整する仕組み（lock、tab間の通知）はない。共有については、
  M1で、送受信を1 tabに限るlockと、room linkの変更を他のtabへ知らせる通知を追加した（11章）。
- 保存は、storeごとの版の比較で守られている。別のtabが先に保存していた場合、後から保存するtabは
  競合を検出し、最新の内容を読み直して、自分の変更だけをeventごと・fieldごとに重ね直す。そのため、
  別のtabで別のeventを編集しても、共有中のeventの保存内容を上書きしない。
- 後から保存したtabの画面は、次に読み直すまで、先のtabの変更を表示しない。
- eventのitem listは、eventごとに1 recordで保存される（変更のあったeventだけを書く）。

### 2.7 地図とrouteの現在の持ち方

- 地図は画像ではなく、XLSXから取り込んだマス目のdataである（`src/types/map.ts`の`DayMapData`。
  マス目、結合、block定義）。入手の経路はXLSXの取り込みだけである
  （`src/xlsx/engine/mapWorkbookEngine.ts`）。
- 地図は、event名と地図の名前（例: `1日目マップ`）ごとに1 recordで保存される。保存のときは、中身の
  ないマス目を落とした詰めた形にする（`src/utils/mapDataPersistence.ts`）。
- 取り込みの後に地図を変える操作は、block定義の編集とhall定義の編集だけである
  （`src/app/commands/useMapEditorCommands.ts`）。マス目は変えない。block定義の編集は、地図1枚の
  record全体を書き直す。
- 地図の再取り込み（`src/features/consistency/domain/mapReimport.ts`）は、地図を置き換え、その地図の
  hall定義を削除し、回転と表示位置を初期化する。
- hallのIDは、作った端末が時刻と乱数から発番する。別々の端末で作ったhallのIDは一致しない。
- routeの線は保存されない。実行列の並び、hallの順番、hall定義、itemの場所（itemの`block`と`number`を
  地図のblock定義と照合したもの）、地図のマス目から、workerが毎回計算する
  （`src/features/map/routing/`、`src/utils/pathfinding.ts`）。回る順番を自動で決める処理と、出発地点の
  指定はない。
- 回る順番は、`executeModeItems`（日ごとのitem IDの並び）と`eventConsistency`（日ごとの、使う地図の
  選択、itemのhallへの手動割り当て、hallの順番、hallごとの訪問順。`src/types/consistency.ts`）に
  保存される。`eventConsistency`の日ごとの1 recordには、hostが管理するもの（地図の選択、割り当て）と
  本人のもの（hallの順番、訪問順）が一緒に入っている。
- 日の操作（実行列の並べ替えなど）は、地図を変更できない作りになっている。
- 大きさ: 実際の地図1枚が、JSONで約7.5〜10 MB、詰めた形で約3.3 MB、gzipで約200〜250 KBだった。
  取り込みの上限は500万マス（`config/xlsx-limits.json`）であり、試験には15万マスの地図がある。

## 3. 論理architecture

```text
既存UI / application snapshot / mutation coordinator
        │ 送信: 確定した変更を拾う     ▲ 受信: 専用の依頼として渡す
        ▼                              │
sharing bridge（既存との唯一の接点）
        │
        ▼
sharing domain ── optimistic overlay（未確定の端末変更）
        │
        ├── 共有専用IndexedDB: server replica
        ├── 共有専用IndexedDB: outbox
        └── Firebase adapter ── Firestore（rulesが検査）
                    │              ▲
                    │              └── listener（serverからの確定snapshot）
                    └── Firebase Authentication（Google login）
```

listenerが届けたsnapshotのうち、serverから届いた確定分だけをserver replicaへ反映する。SDKの
local cacheを正本にしない（SDKのoffline永続化は有効にしない）。

## 4. module構成

予定する構成例:

```text
src/features/sharing/
  components/
    SharingEntry.tsx
    SignInPanel.tsx
    CreateRoomDialog.tsx
    JoinRoomDialog.tsx
    SharingStatus.tsx
    SharingPanel.tsx
    SyncConflictDialog.tsx
  domain/
    commands.ts
    errors.ts
    projection.ts
    roomState.ts
    syncState.ts
  data/
    sharingDb.ts
    sharingRepository.ts
    firebaseSharingApi.ts
    firebaseAuthApi.ts
  bridge/
    sharingBridge.ts
  hooks/
    useSharingSession.ts
    useSharingSync.ts
  types.ts
firebase/
  firebase.json
  firestore.rules
  firestore.indexes.json
  tests/
```

M1で作ったのは、次の部分である（2026-12-10）。loginより後の部分（`SignInPanel`、`CreateRoomDialog`、
`JoinRoomDialog`、`SyncConflictDialog`、`commands`、`projection`、`roomState`、`syncState`、
`firebaseSharingApi`、`firebaseAuthApi`、`useSharingSync`）は、まだない。`firebase/`はM2で作った（下）。

```text
src/features/sharing/
  components/  SharingEntry.tsx、SharingPanel.tsx、SharingStatus.tsx
  domain/      featureGate.ts、errors.ts、roomLink.ts、shareability.ts
  data/        sharingDb.ts、sharingRepository.ts、sharingTabLock.ts、sharingRuntime.ts、
               sharingSdkLoader.ts、firebaseRuntime.ts
  bridge/      sharingBridge.ts
  hooks/       useSharingSession.ts
  sharingBuildConfig.ts、types.ts
src/app/ports/EventEditGuardPort.ts
src/app/state/eventEditGuard.ts
```

M2で作ったのは、次の部分である。

```text
firebase/
  firebase.json                 CLIとemulatorの設定（emulatorは127.0.0.1の8085番）
  firestore.rules               rulesの正本
  firestore.indexes.json        index定義（複合indexはない。byte列などを索引から外す指定だけ）
  sharing-runtime.initial.json  sharingConfig/runtimeの最初の値（全gate OFF）
  tests/                        rulesの試験（node --test）と、共通の準備（support/harness.mjs）
  measure/                      emulatorでの測定のscript
scripts/sharing/
  run-firestore-emulator.mjs    emulatorを起動し、渡されたcommandを実行して止める
```

M3で作ったのは、次の部分である（2026-12-11）。`SyncConflictDialog`、`commands`、`projection`、
`syncState`、`useSharingSync`は、まだない（M4以降）。

```text
src/features/sharing/
  components/  SharingAccountRow.tsx（event一覧の1行）、SignInPanel.tsx、CreateRoomDialog.tsx、
               JoinRoomDialog.tsx（参加previewと、local eventへの取り込み）、RoomDetail.tsx（roomの画面）、
               InviteQr.tsx、privacyTexts.ts（16.1の文面）、sharingUi.tsx（共通の小さな部品）
  domain/      signInHandoff.ts（loginの往復）、inviteLink.ts（招待URL）、roomDocuments.ts（文書の形と
               設定値）、sharedItem.ts（itemの共有field）、attachCandidates.ts（紐付け候補）、
               serverErrors.ts（安定codeと表示の文）
  data/        sharingServerApi.ts（serverの操作の型。SDKの名前を含まない）、firebaseAuthApi.ts、
               firebaseSharingApi.ts、firebaseErrors.ts、roomService.ts（作成、再開、招待、参加、取得、
               退出、終了）、sharingRoomActions.ts（room操作と端末への保存の組み合わせ）、
               sharingClient.ts（SDKの読み込みとloginの状態）、sharingLaunch.ts（起動時のfragmentの
               読み取りと除去）、signInHandoffStorage.ts（loginの間の控え）
  hooks/       useSharingBridgeState.ts（起動時に要るhook）
  qr/          encodeQr.ts（`uqr`の呼び出し）
src/test/      sharingFakes.ts、sharingFakeServer.ts（試験用の作り物）
```

M4で作ったのは、次の部分である（2026-12-12）。最初の構成例にあった`SyncConflictDialog`、`commands`、
`projection`、`useSharingSync`は、下の名前のfileになった。outboxと、退出・終了・期限切れの扱いは、
M5で作った（下の「M5で作ったのは」の段落）。`SharingSyncStrip.tsx`は、2026-12-16に、
`SharingSyncIndicator.tsx`へ置き換えた（下の「2026-12-16に変えたのは」の段落）。

```text
src/features/sharing/
  components/  SharingSyncStrip.tsx（headerの同期の帯）、SharingSyncAttention.tsx（要確認の一覧）、
               SharingPurchaseMark.tsx（itemの「誰が」の印と、その範囲を伝える部品）
  domain/      syncOperations.ts（操作の種類、差分の取り出し、transactionの中の判定）、syncState.ts
               （画面が読む同期の状態と、その1行の文）、itemChangeGuard.ts（共有中のeventで保存を
               止める判定と理由）、memberDisplay.ts（memberの色と頭文字）
  data/        sharingSync.ts（同期のsession。送信、受信、競合、通知）、sharingSyncStart.ts（sessionを
               loginの状態へつなぐ入口。動的importの別chunk）
src/app/ports/ExternalItemChangePort.ts          受信した変更を反映する境界
src/app/state/externalItemChangeAdapter.ts
src/features/consistency/domain/externalItemChanges.ts   受信した変更をlocal eventへ反映する計画
src/test/      sharingSyncHarness.ts（試験用の端末と、試験が進める時計）
```

上の一覧に無かったfile（2026-12-14に、実装と照合して足した）:

```text
src/features/sharing/
  data/        firebaseEmulatorRuntime.ts（emulatorへつなぐruntime。VITE_SHARING_EMULATORのbuildだけが
               含む）
  domain/      itemEntryRules.ts（共有中のeventで、品目を入力する画面が従う規則）
src/app/ports/ItemEntryRulesPort.ts   入力の規則を画面へ渡す境界
src/app/state/itemEntryRules.ts
src/components/ItemEntryNotice.tsx    断った理由の読み上げ用の領域と、欄の近くの理由の表示
src/test/      sharingFixtures.ts、sharingFakeLockManager.ts（試験用の作り物）
scripts/sharing/run-sharing-browser-tests.mjs    共有のbrowser試験の起動
playwright.sharing.config.ts、tests/sharing-browser/    共有のbrowser試験
.github/workflows/sharing-rules.yml   rulesとroom操作の試験のworkflow
firebase/measure/measure-emulator.mjs  emulatorでの測定
```

共有の規則を読むようにした既存の画面（M4。fileの名前を本書に書いていなかった。動きは10.3）:
`ShoppingItemCard.tsx`、`ShoppingList.tsx`、`ItemEditDialog.tsx`、`LimitedPurchaseDialog.tsx`、
`ImportScreen.tsx`、`FocusMode.tsx`、`focus/FocusModeDialogs.tsx`、
`focus/LimitedPurchaseMissingListView.tsx`、`map/CellItemsPopup.tsx`（どれも`src/components/`）。
`src/features/app-shell/components/AppMainContent.tsx`は、event一覧の1行と、eventごとの「共有」を
`EventListScreen`へ渡すだけである。

M4bで作ったのは、次の部分である（2026-12-14）。`SharingRouteViewBar.tsx`は、2026-12-16に、
`SharingRouteViewButton.tsx`へ置き換えた（下の「2026-12-16に変えたのは」の段落）。

```text
src/features/sharing/
  components/  SharingRouteViewBar.tsx（地図の画面の、回る順番を表示する人の選択）
  domain/      sharedMap.ts（roomが持つ地図・hall・日ごとの設定・routeの形、受け取った値の検査、
               端末の形との変換）、mapCodec.ts（詰める、圧縮、切り分け、展開、検査、hash）、
               mapWrites.ts（serverの内容と端末の内容を比べて、書くものを決める）、routeView.ts
               （受け取ったrouteを、地図の画面へ渡す形にする）
  worker/      mapCodec.worker.ts、mapCodecProtocol.ts（workerとのやり取りの形）
  data/        mapCodecClient.ts（workerの呼び出し）、sharingMapRouteSync.ts（同期のsessionのうち、
               地図・hall・日ごとの設定の送受信と、routeの送信と監視）
src/app/ports/ExternalMapLayoutPort.ts   受け取った地図・hall・日ごとの設定を反映する境界
src/app/ports/RouteViewPort.ts           自分のものでないrouteを地図の画面へ渡す境界
src/app/state/externalMapLayoutAdapter.ts
src/features/consistency/domain/externalMapLayout.ts   反映の計画（地図の再取り込みとは別の処理）
tests/sharing-browser/sharing-maps-routes.spec.ts      地図とrouteのbrowser試験
```

M4bで変えた既存のfile: `App.tsx`（入口を止める判定、帯の配置、routeの差し替え）、
`features/app-shell/components/AppMainContent.tsx`（`MapView`へ渡す回る順番の差し替え）、
`components/map/MapView.tsx`と`components/map/MapVisitListPanel.tsx`（表示のみの一覧を、外から
開けるようにした。共有していないときの動きは変えていない）、`components/ItemEditDialog.tsx`
（hallの選択を止める）、`app/ports/ItemEntryRulesPort.ts`と`app/state/itemEntryRules.ts`。
共有の中では、作成・参加・終了・退出の手順（`data/roomService.ts`、`data/sharingRoomActions.ts`）、
serverとの境界（`data/sharingServerApi.ts`、`data/firebaseSharingApi.ts`）、保存領域
（`data/sharingRepository.ts`）、同期（`data/sharingSync.ts`、`data/sharingSyncStart.ts`）、画面
（`CreateRoomDialog.tsx`、`JoinRoomDialog.tsx`、`RoomDetail.tsx`、`SharingPanel.tsx`、
`SharingSyncStrip.tsx`）を変えた。

M5で作ったのは、次の部分である（2026-12-14）。新しいfileは少なく、多くは既存のfileへ足した。

```text
src/features/sharing/
  domain/      outbox.ts（outboxの記録の読み取りと検査、続けて送れる停止かどうかの判定、件数の集計）
tests/sharing-browser/sharing-offline-lifecycle.spec.ts   つながらない間の記録、再読み込み、外す操作の
                                                           browser試験
```

M5で変えた既存のfile: 同期（`data/sharingSync.ts`。outboxの保存と復元、結果が分からない送信、止まった
roomの扱い、server gate、無料枠の待ち、jitter、接続の検出。`data/sharingMapRouteSync.ts`は待ち時間
だけ）、serverとの境界（`data/sharingServerApi.ts`、`data/firebaseSharingApi.ts`。memberを外す書込と、
送る前に失敗したことの印）、手順（`data/roomService.ts`、`data/sharingRoomActions.ts`。memberを外す、
招待を止める）、保存領域（`data/sharingRepository.ts`、`data/sharingRuntime.ts`、`types.ts`。outboxの
読み書き）、画面が読む状態（`domain/syncState.ts`、`domain/serverErrors.ts`）、画面への橋
（`bridge/sharingBridge.ts`、`hooks/useSharingSession.ts`、`hooks/useSharingBridgeState.ts`）、画面
（`RoomDetail.tsx`、`SharingSyncStrip.tsx`、`SharingSyncAttention.tsx`）。共有の外のfileは、変えて
いない。共有databaseのversionとstoreも、変えていない（outboxのstoreは、M1で作ってある）。

2026-12-16に変えたのは、次の部分である（利用者の決定。画面は13章の「2026-12-16に変えた画面」）。

```text
src/features/sharing/
  components/  SharingSyncIndicator.tsx（同期の状態のアイコンと、アイコンから開くパネル）、
               SharingRouteViewButton.tsx（地図の画面の右下の、回る順番を表示する人の切り替え）
src/features/app-shell/statusSlots.tsx   headerとfooterの中に置く、小さな表示を差し込むための空き
                                         （headerのすぐ下へ開くパネルのための空きを含む）
```

無くしたfile: `components/SharingSyncStrip.tsx`（headerの同期の帯）と、
`components/SharingRouteViewBar.tsx`（地図の画面の上の帯）。

2026-12-16に変えた既存のfile: `App.tsx`（アイコンと切り替えのbuttonを、headerの通知枠の外に置く。
roomが止まったときのアプリの通知）、`features/app-shell/components/AppHeaderShell.tsx`（headerの空き）、
`components/SummaryBar.tsx`と`components/focus/FocusModeFooterPortal.tsx`（footerの空き）、
`features/app-shell/components/AppOverlayLayer.tsx`（スマートフォンの選択のbarがfooterを覆っている間の印）、
`components/PersistenceStatusIndicator.tsx`（保存状態の表示が出ていることの印）、
`components/map/MapView.tsx`、`components/map/MapVisitListPanel.tsx`、
`features/app-shell/components/AppMainContent.tsx`、`app/ports/RouteViewPort.ts`（表示のみの一覧の、
見出しの下の説明）。共有の中では、`components/SharingStatus.tsx`（1行に畳む）、`data/sharingSync.ts`
（通知を、設定に関わらず記録する）を変えた。共有databaseのversionとstore、serverとの境界、rulesは、
変えていない。

2026-12-17に作ったのは、次の部分である（別の端末での復旧。`sharing-fs-v2`。9章、10.6〜10.8、13章の
「2026-12-17に足した画面」）。

```text
src/features/sharing/
  components/  RouteRestore.tsx（回る順番の質問と、「サーバーの回る順番を取り込む」のbutton）
  domain/      hostState.ts（hostだけの文書の形、検査、端末がすることの判定）、routeRestore.ts
               （自分のrouteを戻すかどうかの判定）
  data/        sharingHostStateSync.ts（同期のsessionのうち、hostだけの文書のやり取り）
src/utils/externalUrl.ts                    URLをlinkにするかどうかの判定（共有の外でも使う）
src/app/ports/ExternalEventSheetSourcePort.ts   eventの表の場所を読み書きする境界
src/app/ports/ExternalRoutePort.ts              serverの自分のrouteを端末へ反映する境界
src/app/state/externalRouteAdapter.ts
src/features/consistency/domain/externalRoutes.ts   routeの反映の計画
src/features/consistency/domain/externalEventSheetSource.ts   表の場所の反映の計画
firebase/tests/rules-host-state.test.mjs            hostだけの文書のrulesの試験
tests/sharing-browser/sharing-device-recovery.spec.ts   別の端末での復旧のbrowser試験
```

2026-12-17に変えた既存のfile: `firebase/firestore.rules`（itemの4 field、保護設定の引き上げ、hostだけの
文書）、共有projectionと入口の判定（`domain/sharedItem.ts`、`domain/itemChangeGuard.ts`、
`domain/itemEntryRules.ts`、`domain/shareability.ts`、`domain/syncOperations.ts`）、同期
（`data/sharingSync.ts`、`data/sharingMapRouteSync.ts`、`data/sharingSyncStart.ts`）、serverとの境界（`data/sharingServerApi.ts`、`data/firebaseSharingApi.ts`）、
手順（`data/roomService.ts`。終了での削除）、保存領域（`data/sharingRepository.ts`、`types.ts`）、
画面が読む状態と橋（`domain/syncState.ts`、`bridge/sharingBridge.ts`、`hooks/`）、画面
（`JoinRoomDialog.tsx`、`RoomDetail.tsx`、`SharingSyncIndicator.tsx`、`privacyTexts.ts`）、`App.tsx`
（3つの境界を共有へ渡す）、URLをlinkとして出す画面の部品。protocol versionの定数は`sharing-fs-v2`に
なった。共有databaseのversionとstoreは、変えていない。

`firebase/`の構成は、M1で次のとおり決めた（2026-12-10）。

- Firestoreのrulesとindex定義の正本は、`firebase/firestore.rules`と`firebase/firestore.indexes.json`と
  する。Firebase CLIとemulatorの設定は`firebase/firebase.json`に置く。rulesの試験は`firebase/tests/`に
  置き、実行するcommandを`package.json`へ追加する（`scripts/`・`api/`の試験と同じく、書き足さないと
  実行されない）。
- projectとの対応付け（`.firebaserc`）はcommitしない。projectは、実行のたびに指定する。接続設定の
  実値をrepositoryへ入れない方針（[運用計画](./sharing-feature-operations.md) 2.1）と同じ扱いである。
- `firebase/`は、clientのbuildの出力（`dist`）へ入らない。
- M0の下書き（`artifacts/sharing-m0-rules-spike-20261210/`）は記録として残す。正本にはしない。

責務:

- `components`: 表示と利用者操作。Firebaseを直接呼ばない。
- `domain`: 純粋な型、validation、状態遷移、conflict判断。
- `data`: IndexedDBとFirebaseのI/O。Firebase SDKをimportしてよいのはここだけとする。M1で、importして
  よいfileを`data/firebaseRuntime.ts`、`data/firebaseAuthApi.ts`、`data/firebaseSharingApi.ts`の3つに
  限る規則を`config/architecture-policy.json`へ追加した。その後、emulatorへつなぐ
  `data/firebaseEmulatorRuntime.ts`を足し、4つになった（計画5.4）。
- `bridge`: 既存のcoordinatorとの接続。送信する変更の抽出と、受信した変更の反映。
- `hooks`: lifecycle、listener、outbox sender。M4までの実装では、hooksは画面の状態だけを持つ
  （`useSharingBridgeState.ts`、`useSharingSession.ts`）。listener、送信、outboxの保存と復元は、
  `data/sharingSync.ts`にある（M5）。
- `sharingRepository`: UIから見た唯一のdata access境界。M4までの実装では、`components`は`data`を
  importせず（規則がある。下の表）、`components`と`hooks`は`sharingRepository`を直接は呼ばない。

Firebase SDKを含む部分は、共有の入口を開いたときに初めて読み込む（起動時のbundleへ入れない）。

M1の実装では、読み込みを2段に分けた。

- 共有database、room link、tabのlockを扱う部分（SDKを含まない）は、feature gateが開いているbuildで、
  appの起動時に読み込む。lockを持たないtabで共有中のeventを編集不可にする判定が、共有の入口を
  開く前から要るためである。
- SDKを含む部分は、lockを持つtabで共有の画面を開いたときにだけ読み込む。M1では通信しない。
- どちらも動的importの別chunkで、feature gateが閉じているbuildの出力には入らない。gateが開いている
  buildでは、2つのchunkがPWAのprecacheに入る。
- 起動経路から到達しないことの検査（`npm run verify:architecture`）は、静的importだけを辿る
  （`entryGraphRules`の`importKinds: "static"`）。動的importを起動経路に数えると、この規則を
  書けないためである。

M3で、読み込みは次のようになった（2026-12-11）。

- 起動時に読み込む部分に、event一覧の1行、起動時のfragmentの読み取り（招待URLと、loginからの戻り）、
  loginの状態を持つ部品（`sharingClient`）が加わった。どれもSDKを含まない。fragmentの読み取りは、
  画面を描く前に行う（`src/index.tsx`）。feature gateが閉じているbuildでは、読み取らない。
- 共有の画面（`SharingPanel`と、その中の作成、参加、roomの画面）は、動的importの別chunkにした。
  共有の画面を開いたときに読み込む。feature gateが閉じているbuildの出力には入らない。
- SDKを含む部分を読み込むのは、次のときである。lockを持つtabで共有の画面を開いたとき。loginから
  戻ったとき、または招待URLを開いたとき（共有の画面も開く）。room linkのある端末で、lockを持つtabを
  開いたとき（画面は開かず、loginの状態だけを確かめる）。
- QRの符号化（`uqr`）は、招待を表示するときに読み込む、別のchunkである。
- 共有の画面、room操作、QRが起動経路から到達しない規則
  （`application-startup-no-sharing-screens`）を、`config/architecture-policy.json`へ足した。

M4で、読み込みは次のようになった（2026-12-12）。

- 同期のsession（`data/sharingSyncStart.ts`と`data/sharingSync.ts`）は、動的importの別chunkである。
  読み込むのは、lockを持つtabに、結び付いたroom（`linked`）が1つ以上あるときだけである。共有を
  使っていない端末と、lockを持たないtabでは、読み込まない。起動経路から到達しない規則
  （`application-startup-no-sharing-sync`）を足した。
- headerの同期の帯（`SharingSyncStrip`。要確認の一覧を含む）は、動的importの別chunkである。共有中の
  eventを、lockを持つtabで開いたときに読み込む（2026-12-16に、アイコンとパネルへ置き換えた。下の
  「2026-12-16に、読み込みは」）。
- itemの「誰が」の印（`SharingPurchaseMark`）は、買い物listの行から静的にimportする。起動経路に
  入るので、上の規則（`application-startup-no-sharing-screens`）の例外へ足した。この部品は、同期の
  状態の型と、bridgeの読み取りだけを使う。feature gateが閉じているbuildでは、行の中の分岐ごと
  取り除かれる（build時の定数で分けている。gateを閉じたbuildの出力に、印、同期の帯、同期のsessionの
  文字列と、Firebaseの通信先が無いことを確かめた）。

2026-12-18に、受け渡しの行の印（`SharingHandoffMark`。印と、「メンバーへ渡す」の入口のbutton）を、
同じ例外へ足した（実行計画11.16）。買い物listの行と、複数選択のbarから静的にimportするためである。
この部品が使うのは、行の印に要る小さな計算（`domain/handoffMarks.ts`）、bridgeの読み取り、dialogを
開く依頼の置き場（`hooks/handoffGiveRequest.ts`）だけで、相手を選ぶdialog、panelの節、
「このアイテムを引き受ける」は、動的importの側（同期のiconのchunkと、印を押したときに読み込むchunk）に
ある。feature gateが閉じているbuildでは、今までの印と同じく、分岐ごと取り除かれる。

2026-12-16に、読み込みは次のようになった。

- 同期の帯のchunkは、同期の状態のアイコンとパネル（`SharingSyncIndicator`。要確認の一覧を含む）の
  chunkに替わった。動的importの別chunkで、読み込むときは変わらない（共有中のeventを、lockを持つtabで
  開いたとき）。
- 回る順番を表示する人の切り替え（`SharingRouteViewButton`）も、動的importの別chunkである。共有中の
  eventの地図の画面を、lockを持つtabで開いたときに読み込む。
- headerとfooterの空き（`features/app-shell/statusSlots.tsx`）は、共有のmoduleではない。空の要素を
  置くだけで、何を差し込むかを知らず、すべてのbuildに入る。中へ何も差し込まれていない間は、場所を
  取らない。
- feature gateが閉じているbuildでは、`App.tsx`が、build時の定数で、アイコン、パネル、切り替えの
  buttonの動的importごと取り除く。空きには何も入らない。

共有のために`config/architecture-policy.json`へ足した規則は、次の10個である（2026-12-14に照合。
`npm run verify:architecture`が検査する）。

| 規則                                     | 内容                                                                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `firebase-sdk-only-in-sharing-adapter`   | Firebase SDKをimportしてよいのは、`data`の4つのfileだけ                                                                                           |
| `application-startup-no-firebase-sdk`    | 起動経路（静的import）から、その4つのfileへ到達しない                                                                                             |
| `application-startup-no-sharing-runtime` | 起動経路から、`data/sharingRuntime.ts`へ到達しない                                                                                                |
| `application-startup-no-sharing-screens` | 起動経路から、共有の画面、room操作、QRへ到達しない（1行、入口、状態、印は例外）                                                                   |
| `application-startup-no-sharing-sync`    | 起動経路から、同期のsessionへ到達しない                                                                                                           |
| `service-worker-no-sharing`              | Service Workerから、共有moduleへ到達しない                                                                                                        |
| `containment-entry-no-sharing`           | 起動を止める部分（`src/pwa/containment/`）から、共有moduleへ到達しない                                                                            |
| `sharing-no-existing-persistence`        | 共有moduleは、既存の保存（`src/persistence/`など）をimportしない                                                                                  |
| `sharing-ui-no-data-adapter`             | 共有の画面（`components`）は、`data`をimportしない                                                                                                |
| `sharing-no-local-storage`               | `localStorage`の名前を書けるのは、`data/signInHandoffStorage.ts`と、`data/takeoverChoiceStorage.ts`（引き継ぐ画面の2つの選択。`SHR-DEC-233`）だけ |

## 5. local data model

### 5.1 room link

roomとlocal eventの結び付けは、共有専用databaseの`sharingRoomLinks`で持つ。keyはroom IDとし、
結び付け先のevent名を値に持つ。既存の`EventMetadata`、XLSX、backupの形式は変えない
（`SHR-DEC-021`）。

規則:

- 1つのlocal eventに結び付けられるroomは、同時に1つまで。
- eventのrenameとdeleteは、1か所の計画（`src/features/consistency/domain/eventMutations.ts`）を通る。
  共有moduleが動いているときは、sharing bridgeがその確定を受けて、room linkのevent名を付け替える
  （deleteのときは、送受信を止めて利用者へ示す）。
- 共有moduleが動いていない間（feature flagがOFFの版、logout中など）にrenameされた場合、room linkの
  event名が指すeventは見つからない。次に共有moduleが動いたとき、server replicaのitem IDと一致する
  local eventを探し、利用者の確認のうえで結び直す。
- 一致するeventがない、または候補が複数ある場合は、自動で結び付けない。送受信を止めて利用者へ示す
  （`SHR-ID-007`）。候補が複数ある場合は、利用者が共有の画面で候補から1つを選び、確認したものへ
  結び直す（2026-12-10決定）。他のroomに結び付いているeventは、候補にしない。
- eventを別のeventへ置き換える操作（backupの復元、XLSXの復元）の後は、item IDが一致しているかを
  確かめてから送受信を再開する。

M1の実装で決まった点（2026-12-10）:

- room linkは、保存する状態を3つ持つ。`linked`（結び付いている）、`event-deleted`（結び付け先のeventが
  削除された）、`event-missing`（結び付け先の名前のeventが無いと分かっている）である。`event-missing`は、
  宙に浮いたroom linkが、後から同じ名前になった別のeventを拾わないために置いた。あるeventを、
  room linkが指している名前へrenameしたときに、そのroom linkをこの状態にする。
- 送受信を止める場合は3つある。結び付け先のeventが削除された、結び付け先の名前のeventが無い、
  同じ名前のeventはあるがserver replicaのitemを1件も含まない、である。
  - 3つ目の判定（`domain/roomLink.ts`の`resolveRoomLink`）は、共有の画面
    （`hooks/useSharingSession.ts`）と、同期のsession（`data/sharingSync.ts`）の両方が使う
    （2026-12-14決定。実行計画9.3のNo. 1）。
  - 同期のsessionは、次の時点で判定する。roomへ接続する前（端末に保存したreplicaのitem IDで
    判定する。serverへは何も問い合わせない）、最初の照合の前（serverから受け取ったitem IDで
    判定する。端末にreplicaが無い場合のため）、保存されたeventの内容が変わるたび（backupやXLSXの
    復元による置き換えを含む。変わった内容をroomと比べる前に判定する）。当てはまれば、そのroomの
    listenerを外し、送信も、受信した内容のeventへの反映も行わない。開いていた「要確認」は閉じる。
    同期の状態のアイコンは「共有停止中」の形になり、パネルに理由を表示する（13章。eventを開いている
    間に止まったときは、アプリの通知でも1回知らせる）。結び付け先の名前のeventが無い場合も、接続する
    前に止める。
  - 同期のsessionが「roomのitem」として数えるのは、serverが確定したitem（削除済みを含む）と、
    そのsessionがroomへ送っている途中の、追加のitemである。serverにitemが1件も無いroomは、どの
    eventとも一致するものとする。共有の画面は、端末に保存したreplicaだけで判定するので、送っている
    途中の追加だけがroomと重なるevent（通信が切れている間に、品目を追加し、元の品目をすべて削除した
    場合）では、追加がserverへ届くまで、画面だけが「止めています」と表示する。
  - 止まったroomは、eventの保存内容が変わったときと、利用者が同期の状態のパネルの「もう一度つなぐ」を
    押したときに、もう一度判定する。一致すれば、そのroomのsessionを最初から始め直す。その時点でserverと
    違う内容は、sessionを始める前の変更として「要確認」に入り、利用者が確かめるまで送らない（上の
    規則の「確かめてから再開する」に当たる）。一致しない間は、「もう一度つなぐ」を押しても、serverへ
    接続しない。
  - memberの端末でも同じである。roomで追加・変更・削除されたitemを、一致しないeventへ反映しない。
    memberが共有中のeventを別の内容へ置き換えた場合、そのeventをroomの内容へ戻さず、置き換えた
    ままにして止める。
  - 規則のとおり、品目が1件も無くなったevent（hostが最後の1件を削除した、全件をまとめて削除した）も
    「1件も含まない」に当たる。その削除は送らずに止まり、roomのitemを含む内容へ戻す（backupの復元
    など）か、roomを終了するまで、再開しない。この場合も、止める対象とする（2026-12-14決定。
    対象から外すと、空のbackupを復元した場合にも、roomの全itemの削除が送られるため。実行計画9.5）。
  - 2026-12-27に変えたこと: 共有が続いているeventへの、backupとXLSXの「同名で置換」は、保存の前に
    断る（監査の2番、決定D1。`docs/cross-feature-consistency-audit-remediation-plan-20261227.md`）。
    roomのitemを1件でも含むbackupで置き換えると、上の判定には当たらず、置き換えた内容がroomへ
    送られて、ほかの人の購入の記録と、memberが追加したitemが失われていたためである。
    - 断る対象は、端末のroom linkが`linked`で、終わった印（`ended`）の無いeventである。hostでも
      memberでも、同じである。`event-deleted`のlinkと、終わったroomのeventは、断らない。
      room linkを読めない間は、最後に読めたときの対象を保つ（logout中の動作は、確かめていない）。
    - 断る所は2つある。復元のdialogは、「同名で置換」を選んだ時点で、理由を表示して、復元の
      ボタンを押せなくする。状態の層（`useApplicationSnapshot`の`request`）は、置き換えを伴う保存
      （`replacesEvents`）を、共有の入口（`sharingBridge.editGuard.eventReplaceBlockedReason`）へ
      尋ね、断られたら保存しない。「別名で復元」は、断らない。
    - これで、利用者の操作による「復元での置き換え」は、共有が続いている間は起きない。上の判定と、
      「置き換えた後は、item IDを確かめてから再開する」の規則は、残す（品目が1件も無くなった
      event、共有moduleが動いていない間に変わったeventなど、ほかの経路のため）。
  - 2026-12-27に変えたこと（2回目の監査の3番、決定D1：案A。
    `docs/cross-feature-consistency-audit-remediation-plan-20261227-2.md`）: 共有が続いているeventの
    削除は、保存の前に断る。端末のeventだけを削除すると、room linkは`event-deleted`になるが、
    serverのroomと、その人のrouteは残り、ほかの人の画面は共有中のままで、制限も続いていたためである。
    - 断る対象は、「同名で置換」と同じである（端末のroom linkが`linked`で、終わった印の無いevent。
      hostでもmemberでも）。止まっている（`stopped`の）roomのeventも、linkが`linked`の間は断る。
    - 断る所は2つある。event一覧のmenuは、「削除」を押した時に、確認（`window.confirm`）を出さずに、
      理由を、menuの中へ表示する（`role="alert"`。hostには「共有を終了する」、memberには「退出する」を
      先に求める文）。状態の層（`useApplicationSnapshot`の`request`）は、削除を伴う保存
      （`deletesEvents`）を、共有の入口（`sharingBridge.editGuard.eventDeleteBlockedReason`）へ尋ね、
      断られたら保存しない。
    - 通信が無くて終了・退出ができない端末は、共有の画面の「この端末の結び付けを外す」で、linkを
      外してから削除できる（その場合、serverのroomは残る。画面の説明のとおり）。
    - `event-deleted`のlinkを作る経路（削除の保存の後の付け替え）は、残す（共有moduleが動いていない
      間に削除されたeventなど、ほかの経路のため）。
- renameとdeleteの保存と、room linkの付け替えは、別のdatabaseへの書込であり、1つのtransactionでは
  ない。既存databaseへの保存が確定した後に、room linkを付け替える。その間でappが止まった場合、
  room linkは古い名前を指したまま残り、次の起動で上の「item IDの一致で探して結び直す」手順に入る。
- room linkを端末から取り除く操作（結び付けの解除）の画面は、M3で、roomからの退出と一緒に作る。

M3の実装で決まった点（2026-12-11）:

- room linkは、serverでroom文書を作った直後に保存する。itemの登録の途中で止まっても、端末に
  room linkが残り、次に開いたときに再開または終了できる。端末にroom linkがない場合（別の端末、
  cacheを消した後）は、`sharingUsers`の一覧からroomを見つける（7.4）。
- 作成と参加のときに、serverで確定したitemの共有fieldと`rowVersion`を`sharingReplicas`へ保存する。
- 参加で受け取ったroomを、どのlocal eventへ結び付けるかは、item IDで決める。roomのitem IDを1件でも
  含むeventを候補に出し、一致した件数を表示する。利用者が候補を選ぶか、別のeventとして取り込むかを
  決める。名前が同じでも、item IDが一致しないeventは候補にしない。別のeventとして取り込む場合、
  同じ名前のeventがあれば、名前の後ろに「（共有）」を付ける（それもあれば「（共有2）」と続ける）。
- 候補から外すevent（2026-12-26。利用者の決定。機能間の不整合の調査の3番）: 候補にしないのは、
  続いているroomに結び付いているevent（room linkが`linked`で、終わった印`ended`が無いもの。
  `domain/roomLink.ts`の`ongoingRoomEventNames`）だけである。終わったroom（11章の「終わったroom」）に
  結び付いたままのeventは、roomのitem IDを含んでいれば、候補に出す。
  - そのeventを選んで結び付けると、新しい結び付けを記録する前に、終わったroomの結び付けを、この端末
    から外す（room link、server replica、そのroomのoutboxを消す。「この端末の結び付けを外す」と同じ
    処理。serverには何も書かない）。上の規則「1つのlocal eventに結び付けられるroomは、同時に1つまで」は、
    変えていない。外れることは、選ぶ前に、候補の下の文で示す（13章）。
  - roomを作るとき（共有を始めるとき）も、同じ扱いにする。「既に共有ルームに結び付いています」と
    断るのは、続いているroomに結び付いているeventだけである。終わったroomに結び付いたままのeventでは
    作れて、作ると、終わったroomの結び付けは、この端末から外れる。
  - 上の規則の「結び直し」（room linkの先のeventが見つからないときに、別のeventへ付け替える操作）の
    候補は、変えていない。ほかのroomに結び付いているeventは、そのroomが終わっていても、候補にしない。
  - それまでは、hostがroomを終了し、同じeventで新しいroomを作ると、前のroomに参加していた端末では、
    元のeventが候補に出ず、「同じ名前のイベントがこの端末にありますが、共有のアイテムを1件も含んで
    いないため、別のイベントとして取り込みます。」と表示され、別のeventとして取り込むしかなかった
    （先に、終わったroomの画面で「この端末の結び付けを外す」を行えば、結び付けられた）。
- 結び付けの解除は、端末のroom linkとserver replicaを削除する。serverのroomとmemberの資格は
  変えない。roomの画面から、確認のうえで行う。memberの退出とhostの終了は、serverでの操作が
  成功した後に、同じ削除を行う。

event名はserverへ送るevent label（表示用）とは別に扱う。hostのevent名を、参加者のlocal eventの名前に
強制しない。

### 5.2 共有専用IndexedDB database

既存とは別のdatabase `EventShoppingPlannerSharingDB`（version 1。M1で確定）へ、最低限次を分離する。

| store               | key                | 内容                                                                                        |
| ------------------- | ------------------ | ------------------------------------------------------------------------------------------- |
| `sharingRoomLinks`  | `roomId`           | 結び付け先のevent名、自分のuid、role、非秘密のsession metadata、roomが終わった印（`ended`） |
| `sharingReplicas`   | `[roomId, itemId]` | 最後にserverで確定したitemと`rowVersion`                                                    |
| `sharingRoomState`  | `roomId`           | room、member、確定済みの最大`updatedAt`、最終同期情報                                       |
| `sharingOutbox`     | `operationId`      | command、expected version、状態、attempt metadata                                           |
| `sharingMapState`   | `[roomId, mapId]`  | 最後に反映（hostは最後に送信）した`contentVersion`とhash、反映の状態                        |
| `sharingRouteState` | `[roomId, dayKey]` | 自分のrouteの、最後に送った`rowVersion`と、未送信の有無                                     |

2つの値を組にしたkeyは、文字列をつないだものではなく配列とする（M1で確定）。区切りの文字を含むIDが
あっても、別のkeyと衝突しないためである。`roomId`を持つstoreのうち、room単位で読むもの
（`sharingReplicas`、`sharingOutbox`、`sharingMapState`、`sharingRouteState`）には、`roomId`のindexを置く。
M1で中身を使っているのは`sharingRoomLinks`と、`sharingReplicas`のitem IDだけである。ほかのstoreは、
器だけを作ってある（中身の形はM3以降で決める）。M3で、`sharingRoomLinks`へ自分のuidとroleを、
`sharingReplicas`へitemの共有fieldと`rowVersion`を、保存するようになった。ほかのstoreは、M3でも
使っていない。

M4で、`sharingRoomState`へ、この端末の設定を1件だけ置いた（key `device/settings`。今あるのは、
`noticesMuted`だけである。M4では「通知を止める」の設定だった。2026-12-16に、保存の形は変えずに、
意味を「未読の印を付けない」へ変えた。13章）。roomのIDはFirestoreの文書IDで、`/`を含められない
ので、roomのkeyと衝突しない。databaseのversionとstoreの構成は変えていない。roomごとの記録（room、
member、確定済みの最大`updatedAt`、最終同期情報）は、まだ置いていない。このstoreをroomごとに読む
処理を作るときは、このkeyを除く。読めない形の設定は、選んでいないものとして扱い、書き換えない
（共有は使える）。

2026-12-17に、`sharingRoomState`へ、他のmemberの実行列の印（`SHR-MARK-007`、10.7）のための記録を
足した。databaseのversionとstoreの構成は変えていない。

- 他のmemberのrouteの控え（roomごとに1件。key `placements/{roomId}`）。自分の`uid`、serverと最後に
  やり取りできた時刻、memberの一覧（`uid`、nickname、色、確認できた時刻）、routeごとの`itemIds`と
  更新時刻を持つ。routeかmemberが変わったときと、変わらなくても2分に1回、書き直す。別のaccountの
  控え、読めない形の控えは、使わない。room終了と期限切れが分かったときと、roomを端末から外すとき
  （退出、remove）に消す。
- 候補列のfilterの選択（端末に1件。key `device/placement-filter`）。「隠す」を選んだroomのIDを、
  20件まで持つ。roomを端末から外しても消さない（同じroomへ戻ったときに、元に戻す）。
- どちらのkeyも`/`を含むので、roomのkeyと衝突しない。

M4で、`sharingReplicas`の1件の形が決まった（2026-12-14に照合して記載）。`schemaVersion`、`roomId`、
`itemId`、`rowVersion`、`item`（共有field）のほかに、`deleted`（hostが削除したitem。serverのtombstoneと
同じく、記録を残す）、`updatedAt`（serverの時刻。秒とnanosecond）、`purchaseUpdatedByUid`、
`purchaseUpdatedAt`を持つ。M3が保存した記録には、`item`より後のfieldが無い。

- 受信の起点（確定済みの最大`updatedAt`）は、`sharingRoomState`ではなく、このstoreの記録の`updatedAt`の
  最大値から求める。
- 作成と参加の直後に保存する記録には、`updatedAt`が無い。このため、その後の最初の同期は、起点なしで
  全itemを受け取り直す（参加では、取得と合わせて、全itemを2回読む。read回数の見積もりに入れる）。
- databaseを開く待ちは10秒までである。開けない場合、他のtabが古い版を開いたままの場合、知らない版
  からの更新になる場合は、共有を使えない状態にする（既存のdataには触れない）。room linkまたは
  replicaに読めない記録が1件でもあると、共有database全体を使えない状態として扱う。

地図の本体は共有databaseへ二重に持たない。反映した地図は、既存databaseの地図として保存される。
他のmemberのrouteは保存せず、見ている間だけmemoryに持つ。

M4bで、`sharingMapState`と`sharingRouteState`の1件の形が決まった（2026-12-14。databaseのversionと
storeの構成は変えていない）。

- `sharingMapState`: `schemaVersion`、`roomId`、`mapId`、`mapKey`、`contentVersion`、`contentHash`、
  `state`（`applied`: 反映した。`rejected`: 検査に通らず、反映していない）、`failure`（通らなかった
  理由の種類）。memberの端末だけが書く。`rejected`の記録は、同じ版の本体をもう一度取得しないために
  使う。「サーバーと照合する」を選ぶと、`rejected`の記録を無いものとして取得し直す。hostの端末は、
  このstoreを使わない（送る前に、serverの目録と端末の内容を比べるため、最後に送った版を覚える必要が
  ない）。
- `sharingRouteState`: `schemaVersion`、`roomId`、`dayKey`、`rowVersion`（serverが持つ版。無ければ0）、
  `sent`（最後に送った内容を、keyを並べ替えたJSONにしたもの）、`unsent`（端末の内容が、送った内容と
  違う）。
- どちらも、読めない形の記録は、無いものとして扱う（手がかりにすぎないため。地図は取得し直し、
  routeはserverの文書を読んで版を合わせる）。roomの結び付けを消すときに、そのroomの記録を消す。

2026-12-17に、別の端末での復旧（`SHR-DEV-001`〜`005`）のために、記録の使い方を3つ足した。
databaseのversionとstoreの構成は変えていない。

- `sharingMapState`: hostの端末も使うようになった。roomの地図、hall、日ごとの設定とこの端末のeventを
  1回そろえたことを、地図のIDの代わりに`__seeded__`を入れた1件で記録する（Firestoreの文書IDには
  ならない形なので、地図の記録と衝突しない）。roomを作った端末は作成のときに、roomを取り込んだ
  hostの端末は最初の受け取りが済んだときに書く。この記録が無いhostの端末は、地図と日ごとの設定を
  送らない（10.6）。上の「hostの端末は、このstoreを使わない」は、地図ごとの記録についての説明として
  残る。
- `sharingRouteState`: その日の記録があることを、「serverの自分のrouteと比べたことがある」の印として
  も使う。記録の無い日のrouteは、比べるまで送らない（10.7）。serverにrouteが無かった日は、
  `rowVersion` 0、`sent`無しで記録する。
- `sharingRoomState`: hostの端末が、hostだけの文書（protocol 3.12）について、最後にserverと一致した
  版と内容を置く（roomごとに1件。key `hostState/{roomId}`）。`/`を含むので、roomのkeyと衝突しない。
  読めない形の記録は、無いものとして扱う（次の開始で、serverを先に読む）。roomを端末から外すときに
  消す。

`sharingReplicas`の`item`（共有field）には、`sharing-fs-v2`で、`url`、`protectionLevel`、`source`、
`sheetIdentityFingerprint`が加わった。これらの無い記録（`sharing-fs-v1`のときに保存したもの）は、
空文字列とnullとして読む。

`sharing-fs-v3`で足す記録（2026-12-17決定。19章。`createdByUid`と、追加の控え（19.2）は、実装した。
受け渡しのための記録は、段4で実装した）。databaseのversionとstoreの構成は、変えない
（versionを上げると、今の作りでは、共有が使えなくなるため。上の「知らない版からの更新になる場合」）。

- `sharingReplicas`の1件へ、itemを追加した人（`createdByUid`）を足す。無い記録（`sharing-fs-v2`以前に
  保存したもの）は、分からないものとして読む（そのitemは、自分が追加したものとして扱わない）。
- `sharingRoomState`へ、受け渡しのための記録を足す（roomごとに1件。key `handoffs/{roomId}`。
  `SHR-DEC-063`。今ある`placements/{roomId}`、`hostState/{roomId}`と同じ形で、`/`を含むので、roomの
  keyと衝突しない）。この1件に、次の2つを置く。読めない形の記録は、無いものとして扱う。roomを
  端末から外すときに消す。値の細かい形は、段4で決めた（下の「段4で決めた形」）。
  - 反映済みの記録: 申し出ごとに、自分の側の実行列の出し入れを済ませた版（`rowVersion`）。
  - 申し出の控え: 最後に受け取った申し出の一覧と、受け取った時刻。appを開き直した後、つながる前の
    表示（自分宛ての申し出、受託アイテム、限数の残り）に使う。つながったら、serverの内容に置き
    換える。控えを元に、申し出の書込や、実行列の出し入れは、行わない（つながって、serverの内容を
    受け取ってから行う）。

段4で決めた形（2026-12-17。`types.ts`の`HandoffStateRecord`、`domain/handoffs.ts`の
`HandoffDeviceRecord`。実装した者が決めた。利用者の確認は、まだである）:

- storeの1件: `schemaVersion`（1）、`roomId`（key。`handoffs/{roomId}`）、`room`（roomのID）、
  `record`（下の中身）、`updatedAt`。repositoryは、`record`の中を見ない（印の控えと同じ）。
- `record`の中身: `uid`（記録を作ったaccount。別のaccountの記録は、使わない）、`applied`（反映済みの
  記録。申し出のIDから、出し入れを済ませた版の数への対応。3,000件まで）、`copy`（申し出の控え。
  無ければnull）。
- `copy`: `receivedAt`（受け取った時刻。端末の時計）、`handoffs`（申し出の文書の一覧。protocol 3.13の
  fieldと、`handoffId`。時刻はmillisecond。1,500件まで。自分が当事者のものを先に入れる）、`people`
  （その時点のmemberの`uid`、nickname、色。20人まで。つながる前の表示で、相手の名前を出すため）。
- 控えへ入れるのは、その時点で使う申し出（当事者がactive memberで、itemが端末にあり、対象の日が
  日ごとの設定にあるもの）だけである。控えから示すときは、端末にもう無いitemの申し出を除く。
- 書き直すのは、中身が変わったときと、変わらなくても2分に1回（受け取った時刻のため）である。
  memberの生存の知らせだけが届いたときは、書き直さない。
- 読めない形（知らない`schemaVersion`、形の合わない`record`）は、無いものとして扱う。roomを端末から
  外すとき（`removeRoom`）と、roomが終わったとき（終了、期限切れ、roomが無い、memberでなくなった）に
  消す。

禁止事項:

- 招待秘密、Auth tokenのapplication独自copy、管理用credentialを保存しない。
- optimistic overlayをserver replicaへ上書きしない。
- localStorageへfallbackしない。
- outboxを認識できない旧形式から推測で再送しない。

### 5.3 client state

session状態:

- `disabled`
- `signed_out`
- `connecting`
- `joining`
- `syncing`
- `ready`
- `degraded`
- `closed`

outbox状態:

- `queued`
- `sending`
- `confirmed`
- `conflict`
- `outcome_unknown`
- `blocked`
- `failed`
- `discarded`

`session.ready`はclient UIが操作可能であることを表し、`room.open`とは別の型とする。個別operationの
同期完了は、outboxとserver replicaを別に確認して表示する。

M4までの実装の状態（2026-12-14に照合）。上のsession状態の名前は、実装では使っていない。状態は、
次のように分かれている。

| 対象           | 値                                            | 場所                    |
| -------------- | --------------------------------------------- | ----------------------- |
| roomごとの同期 | `starting`、`live`、`reconnecting`、`stopped` | `domain/syncState.ts`   |
| SDKの読み込み  | `idle`、`loading`、`ready`、`failed`          | `data/sharingClient.ts` |
| login          | `unknown`、`signed-out`、`signed-in`          | `data/sharingClient.ts` |
| 共有database   | `opening`、`ready`、`unavailable`             | `types.ts`              |
| tabの役割      | `pending`、`owner`、`follower`、`unsupported` | `types.ts`              |

- `stopped`の理由は`stopCode`に入る（protocol 8章のcode）。`stopCode`が`null`の場合は、結び付け先の
  eventがこの端末に無いことを表す。
- 要確認の種類は、`conflict`、`held`、`unshareable`、`failed`、`offline`（M5。つながっていない間の、
  hostの商品内容の変更）である。もう一度送れるのは、`conflict`、`held`、`offline`である。
- outbox状態（M5の実装）。共有databaseへ保存するのは、`queued`、`sending`、`outcome_unknown`、
  `blocked`の4つである。`confirmed`、`discarded`は、記録を削除することで表す。`conflict`と`failed`は、
  記録を削除して、memoryの中の「要確認」へ移す（再読み込みで失われた場合は、次の起動で、端末と
  serverの差として、もう一度「要確認」に出る）。記録の形と、起動時の扱いは、10.2の「M5の実装」に
  ある。

## 6. server data model

Firestoreの文書構成は次のとおりである。field、制約、rulesの規範は
[protocol](./sharing-feature-protocol.md)で確定する。

| 文書                                                   | 役割                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------- |
| `sharingConfig/runtime`                                | 作成、参加、業務writeのserver gateと、受け付けるprotocol             |
| `sharingRooms/{roomId}`                                | lifecycle、host、期限、protocol、memberのuid一覧                     |
| `sharingRooms/{roomId}/members/{uid}`                  | nickname、色、role、最終確認時刻                                     |
| `sharingRooms/{roomId}/joinProofs/{uid}`               | 参加時に示した招待（本人だけが読める）                               |
| `sharingRooms/{roomId}/items/{itemId}`                 | 共有projection、`rowVersion`、最後の変更者、tombstone                |
| `sharingInvites/{inviteId}`                            | 招待。文書IDが招待秘密。参加previewの写しを持つ                      |
| `sharingUsers/{uid}`                                   | そのaccountが作成・参加しているroomの一覧                            |
| `sharingRooms/{roomId}/maps/{mapId}`                   | 地図1枚の目録（名前、版、hash、分割数）と、その地図のhall定義        |
| `sharingRooms/{roomId}/maps/{mapId}/parts/{partIndex}` | 圧縮した地図の本体を切り分けたもの                                   |
| `sharingRooms/{roomId}/layout/current`                 | 日ごとの設定（使う地図の選択、簡易hall、itemのhallへの手動割り当て） |
| `sharingRooms/{roomId}/members/{uid}/routes/{dayId}`   | memberごと、日ごとの回る順番                                         |
| `sharingRooms/{roomId}/hostState/current`              | eventの表の場所。hostだけが読み書きする（`sharing-fs-v2`）           |

itemの文書の共有projectionには、`sharing-fs-v2`で、`url`、`protectionLevel`、`source`、
`sheetIdentityFingerprint`が加わった（`SHR-DEV-001`）。

`sharing-fs-v3`で加わるもの（2026-12-17決定。protocol 3.3、3.5、3.13。上の2行は、clientも実装した
（19.2）。申し出の文書の読み書きは、段4で、clientも実装した（19.3の「段4で作ったもの」）。画面は
未実装である）:

| 文書                                         | 加わるもの                                                         |
| -------------------------------------------- | ------------------------------------------------------------------ |
| `sharingRooms/{roomId}/members/{uid}`        | `addedItemIds`（自分が追加したitemのID。50件まで）                 |
| `sharingRooms/{roomId}/items/{itemId}`       | `createdByUid`（追加した人）                                       |
| `sharingRooms/{roomId}/handoffs/{handoffId}` | 新しい文書。実行列のitemの受け渡しの申し出（向き、相手、状態、版） |

room文書は、変えない（追加の許可の設定を持たないため）。

将来機能用の、memberへの担当の割り当て、delegation、budget、host takeoverの文書やfieldは追加しない。
受け渡しの申し出は、担当の割り当てではない（hostが一方的に決めるものではなく、memberごとの購入数も
持たない。19章）。

旧版にあった次のものは持たない。

- 操作ごとの受付記録（receipt）とrequest hash
- 購入状態変更の追記記録（履歴）。item文書には最後の変更だけが残る
- room全体のrevision
- creator codeとその記録

## 7. 認証と招待

### 7.1 Auth

- 全員がGoogle accountでloginする（Firebase Authentication）。
- actorはrulesの`request.auth.uid`から決める。clientから渡されたuser IDやroleを認可に使わない。
- loginできない場合、共有だけを利用不可にしてlocal機能を維持する。
- sessionはFirebase SDKが管理するstorageだけに保存し、application独自のtoken copyを作らない。
- Google accountの氏名、mail address、画像を、共有の文書へ書かず、画面にも他のmember向けには出さない。
- logout時は、SDK sessionを削除し、送受信を止める。room linkとoutboxは端末に残す。同じaccountで
  loginし直したら再開する。別のaccountでloginした場合は、残っているoutboxを送らない（`SHR-DEC-020`）。

login方式（`SHR-DEC-015`。2026-12-10決定。同じ日に実機で確認した。結果は下の「実機確認の結果」）:

- appが自分で、画面全体をGoogleのlogin画面へ移す。戻ってきたID tokenを、Firebaseの
  `signInWithCredential`へ渡す。Firebaseの公式文書が、Firebase Hosting以外で配信するappの対処方法の
  1つとして挙げている方式である。
- Firebaseのpopup／redirectの仕組みを使わない。そのため、外部scriptの読み込み（`script-src`の変更）も、
  Firebaseのlogin補助pageのiframe（`frame-src`の追加）も要らない。CSPの変更は、`connect-src`への
  通信先の追加だけで済む見込みである（7.5）。
- Authの初期化は、popup／redirectの部品を含めない方法（`initializeAuth`）で行う。既定の初期化
  （`getAuth`）は、mobileのbrowserで補助pageのiframeを先に開くことがある。
- ID tokenの受け取り方は、browserだけで受け取る方式（URLのfragmentで受け取る）を先に試す。Googleの
  文書は、この方式を推奨しない古い方式としているが、廃止の予告はなく、現在も提供されている。
  実機で動かない場合や、提供が終わる場合は、既存の`api/`にserver側の関数を足して受け取る方式へ
  切り替える（Googleの秘密の値をVercelの環境設定で管理することになる）。
- login画面へ移る前に乱数（nonce）を作って端末に置き、戻ってきたID tokenの中の値と照合する
  （Firebase側では照合されない）。
- Googleへ求める情報は、本人の識別だけ（`openid`）とする。Firebaseはこの形のID tokenを受け付け、
  Firebase Authenticationにmail addressと氏名は保存されない（実機で確認した）。
- login画面へ移る間の控えは、次のように置く（`SHR-DEC-033`。2026-12-10決定）。
  - 照合用の値（state、nonce）は、端末で共通の置き場（`localStorage`）へ置く。有効期間を短くし
    （仮置きは10分）、戻った直後に消す。期限を過ぎた控えは、起動時に消す。
  - 招待秘密は、tabごとの置き場（`sessionStorage`）だけに置く（7.2）。
  - 理由は、下の実機確認の結果である。install済みの端末のChromeで始めたloginは、installした画面へ
    戻り、tabごとの置き場は引き継がれない。照合用の値まで失うと、loginそのものが失敗する。
  - 同時に2つのloginを始めた場合は、後から始めたものだけを通す（M3で決めた）。控えは1つだけ持ち、
    後から始めたloginが上書きする。先に始めたloginが戻ってきたときは、照合が一致しないので
    loginを成立させず、案内を表示する。このとき、後から始めたloginの控えは消さない。

M3の実装で決まった点（2026-12-11）:

- 有効期間は10分で確定した。控えのkeyは、`localStorage`の`esp-sharing-sign-in-v1`と、
  `sessionStorage`の`esp-sharing-sign-in-invite-v1`である。この2つを読み書きするのは
  `data/signInHandoffStorage.ts`だけである。共有moduleで`localStorage`に触れるfileは、このfileと、
  引き継ぐ画面の2つの選択（入れ方、後回し・遅参を後で回るか）を端末に覚える
  `data/takeoverChoiceStorage.ts`（20.6、`SHR-DEC-233`）の2つだけで、ほかのfileが触れないことを、
  architectureの検査で確かめる。
- 戻ってきたID tokenについて、state、nonce、発行先（`aud`）、発行元（`iss`）を照合してから、
  Firebaseへ渡す。fragmentは、読み取った直後にaddress barと履歴から除く（招待URLと同じ処理）。
- 戻り先は、配信元の直下（`<origin>/`）とする。Google側のclientへ登録する戻り先は、これと完全に
  一致させる（[運用計画](./sharing-feature-operations.md) 3章）。
- Googleのlogin画面では、毎回accountを選ばせる（`prompt=select_account`）。共有の端末で、前の人の
  accountのまま進まないためである。
- loginしているaccountは、「ログイン中」とだけ表示する。名前とmail addressは受け取っていない。
- logoutは、event一覧の1行と、共有の画面から行える。logoutの後は、roomの内容と招待URLを画面に
  表示しない。

実機確認の結果（2026-12-10。test用project。確認用のpageと結果は
`artifacts/sharing-m0-login-spike-20261210/`）:

- 環境: PCのChrome 158（Windows）と、AndroidのChrome 158（browserのままと、installした画面）。
  配信元は`http://localhost:4195`で、AndroidはUSB接続のport転送で開いた。productionの配信先（HTTPS）
  での確認は、loginの画面を作るM3で行う。
- どの環境でも、login画面へ移って戻ってこられた。state、nonce、発行先（`aud`）の照合は、すべて一致した。
- `openid`だけのID tokenで、Firebaseのloginが成功した。ID tokenにmail address、氏名、画像は含まれず、
  Firebaseのuserのmail address、氏名、画像も空だった。
- Auth tokenの更新が成功した。reloadの後もloginが続いた（browserと、installした画面の両方）。
- 未installのbrowserで始めたloginは、同じtabへ戻り、tabごとの置き場の控えも残っていた（PC、Android）。
- installした画面の中で始めたloginは、installした画面の中へ戻り、控えも残っていた（Android、2回）。
- install済みの端末のChromeのtabで始めたloginは、Chromeのtabではなく、installした画面へ戻った。
  このとき、tabごとの置き場の控えは消え、端末で共通の置き場の控えは残っていた（Android、1回）。
- 実際の通信先は、7.5の3つだけだった。予定しているCSP（今のCSPへ7.5の3つを足したもの）で止まる
  通信はなかった。
- Firebase consoleのuserの一覧にも、mail addressは出ていなかった（利用者が確認した）。

HTTPSの配信先での確認（2026-12-12。test用projectのFirebase Hostingのpreview channel。記録は
`artifacts/sharing-m3-https-check-20261212/`）:

- 環境: PCのChromeと、AndroidのChrome（browserのままと、installした画面）。配信には、実際の配信と
  同じCSPなどのheaderを付けた。Vercelの配信先ではない。
- PCのChrome: loginが成立し、reloadの後も続いた。logoutできた。招待を開いたままloginすると、同じtabへ
  戻り、招待が引き継がれた。2つのtabで始めたloginは、後から始めたものだけが通った。通信先は、
  7.5のうちの2つ（token更新用のhostへの通信は、時期ではないので起きていない）で、実際のCSPの下で
  違反は起きなかった。
- AndroidのChrome（未install）: loginが成立し、reloadの後も続いた。logoutできた。
- Androidで、installした画面の中で始めたloginは、installした画面へ戻り、成立した。
- Androidで、install済みの端末のChromeのtabで始めたloginは、installした画面へ戻り、成立した。
  `localhost`での結果と同じである。
- 起きた問題（どちらも記録にある）: Chromeが、loginで戻る先のURLを、「危険なサイト」として止める
  ことがあった（PCでは1回目だけ。Androidでも出て、利用者が警告を越えて確かめた）。理由は
  切り分けていない。Androidでは、端末のAdGuardが有効な間、appが起動を止めた。原因は、AdGuardが
  `sw.js`へ足すcodeが、Cache Storageを消すことである。loginの仕組みとは関係がない。Service Workerが
  precacheを入れ直すように直した（計画書5.4）。

確認していないこと:

- productionの配信先（HTTPSのVercel）での動作。上の確認は、別の配信の仕組み（Firebase Hosting）で
  行った。
- Edge、iOS。

### 7.2 招待URL／QR

- clientがCSPRNGで128 bit以上の招待秘密を生成し、それを文書IDとする招待文書を作る。
- URLのfragmentへ招待秘密を入れ、queryやRefererへ流さない。
- clientはfragment読取直後に`history.replaceState`を行い、参加に必要な間だけmemoryで保持する。
  - browserの側に残るもの（2026-12-16に、`19abf29`のbuildとdesktop Chromeで見た）: そのpageの読み込みの
    計測記録（`performance.getEntriesByType("navigation")`の`name`）には、開いたときのURL（fragmentを含む）が、
    pageを閉じるか読み込み直すまで残る。`history.replaceState`では変わらず、appから消す手段は無い。
    同じoriginのscriptだけが読め、保存はされない。appのcodeは、この記録を読まず、保存も送信もしない。
    利用者の決定（2026-12-16）で、記録して受け入れる。この記録を読むcodeを、足さない。
- アプリを開いたままのtabで招待URLを開いた場合は、pageが読み込み直されず、fragmentだけが変わる。
  この変化（`hashchange`）も見張り、起動時と同じように取り込んでaddress barから除く
  （`data/sharingLaunch.ts`の`watchSharingAddress`）。feature gateが閉じているbuildでは、見張らない。
- loginのために画面を移るので、未loginの利用者が招待URLを開いた場合は、戻ってくるまでの間だけ、
  招待秘密を`sessionStorage`へ一時的に置く。戻った直後に消す。
- install済みの端末のChromeのtabで招待URLを開いてloginした場合は、installした画面へ戻るため、
  `sessionStorage`の招待秘密は引き継がれない（7.1の実機確認の結果）。この場合、loginは成功させ、
  「招待のURLをもう一度開いてください」と案内する。login済みなので、2度目は画面を移らずに参加の
  previewへ進める。招待秘密を`localStorage`へは置かない（`SHR-DEC-033`）。
- QRは同じ招待URLを表す。アプリ内camera scannerはMVP対象外とする。
- QRの描画方法（`SHR-DEC-019`。2026-12-10決定）:
  - QRの符号化（誤り訂正、maskの選択）は、依存を持たない小さなlibraryを1つ追加して行う。自前では
    書かない。読めないQRを作る不具合は、試験で見つけにくく、会場で参加できない結果になるためである。
  - 第1候補は`uqr`とする（2026-12-10に確認した時点で、依存なし、MIT、0.1.3）。導入するM3で、
    その時点の版、license、`npm run verify:audit`の結果を確かめて版を固定する。条件を満たさない場合は
    `qrcode-generator`（依存なし、MIT）を使う。依存を持つ`qrcode`は使わない。
  - 描画は自前で行う。libraryからマス目（黒か白かの2次元の配列）を受け取り、SVGの図形として描く。
    canvas、`data:`のURL、外部のQR生成serviceは使わない。CSPを変えずに済み、招待秘密が端末の外へ
    出ない。
  - libraryは、roomの画面を開いたときに動的importで読み込む。起動経路から到達しない規則を、
    Firebase SDKと同じ形で`config/architecture-policy.json`へ追加する。依存の登録
    （`config/direct-dependency-usage.json`、`config/toolchain-versions.json`）も同じ変更で行う。
    M3の実装では、`uqr`と`jsqr`を`config/direct-dependency-usage.json`へ登録した。
    `config/toolchain-versions.json`の版の一覧には、入れていない（2026-12-14に照合）。
  - QRの内容がcopyできる招待URLと一致することの試験方法（試験だけで使う復号の部品を足すか、など）は、
    M3で決める。
  - M3で、`uqr` 0.1.3に固定した（依存なし、MIT）。誤り訂正の水準はMとし、周りに4マスの余白を置く。
    試験では、描いたマス目を画像に直し、試験だけで使う復号の部品（`jsqr` 1.4.0。開発用の依存）で
    読み戻して、招待URLと一致することを確かめる。
- 招待URLの形は`<origin>/#join=<招待秘密>`とする（M3で確定）。招待秘密は24 byteの乱数で、
  URLで使える文字の32文字で表す。
- hostの端末は、招待秘密を保存しない。roomの画面を開くたびに、自分が作った招待をserverから読んで、
  URLとQRを表示する。
- 招待URLを開けない場合（installした画面で受け取ったURLを開けない、など）のために、共有の画面に
  招待URLを貼り付ける欄を置く。
- 再発行時は旧招待文書を削除する。
- 招待秘密は、serverではhash化されない（文書IDそのもの）。一覧取得はrulesで拒否する。

### 7.3 手入力code

MVP対象外とする。短いcodeは総当たりに弱く、serverでの回数制限がないと安全に作れない。追加する場合は、
回数制限の手段（server側programの導入を含む）を決めてからprotocolを改める。

### 7.4 作成と再発行の応答喪失

- createとinvite再発行はoffline outboxへ入れず、online時だけ実行する。
- room作成が途中で止まった場合、hostは`sharingUsers`の一覧から`initializing`のroomを見つけ、再開または
  終了できる。
- 招待は、roomごとに同時に1つとする（2026-12-14決定）。作成結果が不明な場合と、reloadで招待秘密を
  失った場合は、招待を作り直す（今までの招待を削除して、新しく作る）。複数の招待の一覧と、作成結果の
  確認は作らない。
- M5の実装（2026-12-14。実行計画9.3のNo. 7）: roomの画面は、開いたときに自分の招待を読み、最初の
  1件を表示する。操作は「招待を作る」「招待を作り直す」「招待を止める」である。「招待を止める」は、
  確認の後に、そのroomの自分の招待を削除するだけで、新しい招待は作らない。今のmemberは、そのまま
  共有を続けられる。止めた後は、「使える招待がありません。新しい人は参加できません。」と表示し、
  「招待を作る」だけを出す。どの操作も、onlineのときだけ行う。

### 7.5 CSPへ追加する通信先

7.1のlogin方式では、`connect-src`へ次の3つを追加する。`script-src`と`frame-src`は変えない。

| 通信先                                   | 用途                           |
| ---------------------------------------- | ------------------------------ |
| `https://firestore.googleapis.com`       | Firestoreの読み書きとlistener  |
| `https://identitytoolkit.googleapis.com` | Firebase Authenticationのlogin |
| `https://securetoken.googleapis.com`     | Auth tokenの更新               |

Firebaseには、web app向けのCSPの公式の一覧がない。上の一覧はSDKのsourceから読み取ったものであり、
2026-12-10の実機確認で、実際の通信がこの3つだけであることを確かめて確定した（`SHR-DEC-016`。7.1）。
確かめたのは、login、Auth tokenの更新、Firestoreへの書込である。Firestoreのlistenerの通信は、M4の
test用projectでの確認（2026-12-13）で確かめた。同じ`https://firestore.googleapis.com`への長い接続
（SDKのWebChannel）であり、CSPの違反は出なかった。Googleのlogin画面へ移ること自体は、画面全体の
移動なので、CSPの対象ではない。

上の3つは、接続できている間の通信先である。Firestoreへ接続できない間は、SDK（WebChannel）が、
接続の診断のために`https://www.google.com/images/cleardot.gif`を画像として読もうとする（2026-12-13の
確認で分かった）。`img-src`へは追加していないので、CSPが止め、この通信は出ない。止めた状態で、
再接続とその後の同期が行われることは確かめた。違反のたびに、CSPの報告先への送信が起きる。

## 8. 認可

- rulesで許可していない文書と操作は、既定で拒否される。
- activeな同一room memberに必要最小限のreadだけを許可する。
- hostだけが商品内容、追加、削除、招待、参加受付、room終了を変更できる。
- hostはmemberをremoveでき、同じ書込で対象memberの資格を失効する。
- active memberは購入の記録（4 field）だけを変更できる。
- 退出、remove、期限切れ、closed後は、itemとmemberのread、writeを拒否する。
- rulesは、writeのたびにroom状態、member資格、role、期限、gate、payloadの型と上限を検査する。

M5の実装（2026-12-14。実行計画9.3のNo. 8）: hostは、roomの画面のmemberの一覧の「外す」で、memberを
外せる。確認の後に、1回の書込で、roomの`memberUids`からそのmemberを除き、そのmemberの文書、参加の
証明、routeを削除する（protocol 5.7）。外した後に、「外した人が、招待のURLやQRコードを持っていると、
もう一度参加できる」ことと、防ぐには「招待を作り直す」か「招待を止める」を使うことを示す。招待
そのものは、外す操作では変えない。「外す」は、hostの端末で、roomが共有中で、そのtabが共有を担当して
いるときだけ出る。自分（host）には出ない。外されたmemberの端末は、次の受信または送信で
`member_inactive`となり、送受信を止める（11章の「M5の実装」）。そのmemberの`sharingUsers`の一覧は、
本人の端末が、次に共有の画面を開いたときに直す（rulesが、本人だけに書込を許すため）。

`sharing-fs-v3`で変わる点（2026-12-17決定。protocol 3.3、3.5、3.13。追加に関わる1つ目と2つ目は、
画面まで実装した（19.2）。受け渡しの申し出は、段4で、clientの読み書きまで実装した（19.3）。画面は
未実装である）:

- 上の「hostだけが商品内容、追加、削除…を変更できる」と「active memberは購入の記録（4 field）だけを
  変更できる」に、例外が加わる。active memberは、itemを1件ずつ追加でき、自分が追加したitemの内容を
  変更・削除できる。招待、参加受付、room終了は、hostだけのままである。
- 1人が追加できるのは、1つのroomで50件までで、member文書の`addedItemIds`の長さで、rulesが守る。
- 受け渡しの申し出は、当事者（渡す側、受け取る側）だけが書け、active member全員が読める。相手の
  routeは、今までどおり、本人しか書けない。

serverでの回数制限はない。rulesで守れるのは、1件ごとの正しさと、配列の長さで表せる上限だけである。

## 9. commandと冪等性

共有mutationは次を持つ。

- operation ID
- operation種別（`create`／`content`／`purchase`／`delete`）
- room ID、item ID
- expected version（対象が既に存在する場合）
- payload（変更後の値）

手順（[protocol](./sharing-feature-protocol.md) 5.4）:

1. transactionでitem文書を読む。
2. `lastOperationId`が自分のIDなら、適用済みとして終える。
3. `rowVersion`がexpectedと違い、server値が自分の変更後と同じなら成功、違えば競合として終える。
4. 同じなら、変更と`rowVersion + 1`、operation IDを書く。

client timeout後は、同じoperation IDで同じ手順をやり直す。新しいoperation IDを発行して結果不明の
操作を重複実行しない。自分の変更が適用された後に他のmemberが上書きした場合と、適用されなかった場合は
区別できないが、どちらもserverの新しい確定値を表示して競合として扱う。

URL、保護設定、取り込み元の4 field（2026-12-17。`sharing-fs-v2`。`SHR-DEV-001`〜`003`。規則は
protocol 3.5、5.4）:

- 共有projection（`domain/sharedItem.ts`）へ、`url`、`protectionLevel`、`source`、
  `sheetIdentityFingerprint`を足した。端末のitemに値が無いものは、空文字列（`url`）またはnullで送る。
  受け取った値が空文字列、nullのときは、端末のitemのそのfieldを置かない（今までの形を保つ）。
- 4 fieldは商品内容の側に置く（`content`の操作で送る。hostだけ）。例外は、購入の記録に伴う保護設定の
  引き上げで、これは`purchase`の操作に入れる。端末が購入の記録を変え、同じ保存で保護設定が
  「保護なし」から「削除のみ許可」へ変わったとき、`purchase`の操作が`protectionLevel: "deletable"`も
  運ぶ。memberの端末でも通る。
- 判定は`domain/itemChangeGuard.ts`にある。memberの端末では、4 fieldの変更のうち、この引き上げ
  だけを通し、ほかは保存の時点で外す（入口でも止める。`SHR-DATA-008`）。
- 保護設定は、競合と「同じ状態」の判定に含めない。保護設定だけの違いは、要確認にしない。hostでは
  ないmemberの端末で4 fieldがserverと違うとき（既にあるeventへ結び付けた直後など）は、確認なしで
  serverの値にする（`SHR-DEV-002`）。hostの端末が、既にあるeventへ結び付けたときに違っていた場合は、
  商品内容の違いと同じく、要確認として利用者に確かめる。
- URLをlinkにするかどうかは、`src/utils/externalUrl.ts`の1つの関数で決める（`SHR-DEC-038`）。URLを
  linkとして出す5か所（listの行、編集dialog、地図のcellの一覧など）が、これを使う。共有していない
  eventにも効く。`javascript:`などのschemeのURLは、文字としては残り、linkにならない。

## 10. 同期

### 10.1 初期同期

- hostはroomを`initializing`で作成する。
- itemを上限付きのbatchで登録する。
- hostのclientが件数を照合して`open`へ遷移する。
- memberは`open`になるまで参加できない。
- join後にroom、member、itemを全件取得して、server replicaとlocal linkを作る。
- 参加した端末では、item IDが一致するlocal eventがあれば紐付け候補として示す。なければ、hostのlistから
  新しいlocal eventを作る。

### 10.2 通常同期（送信）

1. 利用者の操作が、既存の経路でlocalへ確定する（表示はここで変わる）。
2. sharing bridgeが、確定した変更から共有対象の差分を取り出す。
3. commandをoutboxへ保存する（操作の反応の中では待たない）。
4. senderがFirestoreのtransactionで送る。
5. 成功したらserver replicaを更新し、outbox entryを`confirmed`にして削除する。
6. 拒否・競合のときは、server replicaの値をlocalへ戻し、利用者へ示す。

3の保存が終わる前にtabが終了した場合に備え、共有sessionの開始時に、local eventの共有fieldと
（server replica＋outbox）を比べる。差があれば、未送信の端末変更として利用者へ示し、確認のうえで
新しいoperationとして送る（元のoperationが存在しないため、二重実行にはならない）。

M5の実装（2026-12-14。outbox）:

- outboxへ保存するのは、購入の記録の操作（`purchase`）だけである（`SHR-OFF-001`）。商品内容の変更・
  追加・削除は保存しない（下の「つながっていない間の商品内容の変更」）。
- 記録の形（共有databaseの`sharingOutbox`。keyは`operationId`、indexは`roomId`）:
  `schemaVersion`、`operationId`、`roomId`、`uid`（作ったaccount）、`itemId`、`kind`（`purchase`）、
  `fields`（購入の記録の4 field。送る値そのもの）、`expectedVersion`、`state`、`blockedCode`
  （`blocked`の理由。それ以外は`null`）、`createdAt`、`attempts`（送った回数）、`lastAttemptAt`。
- 保存の時機: 同期の状態が変わるたびに、memoryの中の未確定の操作と、保存済みの記録を比べ、違う分
  だけを1つのtransactionで書く（操作の反応の中では待たない）。送る直前には、書き終わるのを待つ
  （requestが出る前に、記録が`sending`になっている）。書込に失敗した場合は、memoryの中で続ける
  （再起動の後は、下の「差」として見つかる）。
- 状態の動き: 作ったとき`queued`。requestを出す直前に`sending`。応答が成功・同じ状態なら削除。
  競合・無効なら削除して「要確認」へ。応答が無いまま20秒が過ぎるか、送った後に通信の失敗が返ると
  `outcome_unknown`（transactionの読取の段階で失敗した場合は、書込が起きていないので`queued`の
  まま）。roomが止まっている間は`blocked`（`blockedCode`は止まった理由のcode）。
- 開始時の扱い（roomごと）:
  - 読めない形の記録は、送らず、消さず、件数だけを数える（`unreadable`）。
  - 別のaccountの記録は、送らず、消さない（`SHR-DEC-033`。そのaccountがloginし直したときに使う）。
  - この端末がroomを結び付けた時刻（`linkedAt`）より前の記録は、消す（前の結び付けの残り）。
  - `blocked`で、理由が、待てば解ける停止（`not_authenticated`、`sharing_disabled`、
    `room_initializing`）でない記録は、送らない。端末とserverの比較が済むまで置いておき、比較の後に
    消す。その変更が端末に残っていれば、差として「要確認」に出る（protocol 4.4）。
  - 残りは、memoryの操作へ戻す。`sending`、`outcome_unknown`、送った後の`blocked`は、結果が
    分からない操作として、同じoperation IDで最初に送る（9章の手順が、適用済みかどうかを決める）。
    `queued`は、送信待ちへ戻す。
- 開始時の比較は、serverへつながる前に、保存してあるserver replicaとoutboxを使って行う（replicaを
  全件読めた場合。1件も無い、または読めない記録がある場合は、serverの最初の応答を待つ）。outboxの
  操作で説明が付く違いは、その操作のまま続ける。説明が付かない違いは、outboxの操作を捨てて、
  「要確認」（`held`）へ入れる。serverへつながった時点で、`held`の質問は、serverの今の内容で
  もう一度判定する（serverが既に同じ内容なら消える）。
- 開始時の比較が済んだ後の変更は、serverへつながる前でも、通常の変更として集める。つながらない
  まま再読み込みした後の購入の記録も、outboxへ入り、つながった後に自動で送る。
- 結果が分からない操作は、画面では「結果不明」として、未送信とも同期済みとも別に数える（13章）。

つながっていない間の商品内容の変更（M5の実装。`SHR-OFF-001`）:

- hostの商品内容の変更・追加・削除が、同期が`live`でない間（開始前、接続待ち）に行われた場合は、
  自動では送らない。「要確認」（種類は`offline`）へ入れ、「サーバーとつながっていない間に行った
  変更です」と通知する。hostは、つながった後に、serverの内容と並べて確かめ、「この端末の変更を送る」
  または「サーバーの内容にする」を選ぶ。outboxへは保存しない（再起動の後は、`held`として出る）。
- `live`の間に行い、送信の途中で通信が切れた商品内容の変更は、M4までと同じく、memoryの中で
  送り直す。

### 10.3 通常同期（受信）

1. listenerが、serverで確定したitemの変更を届ける。
2. `rowVersion`がreplicaより新しいものだけをserver replicaへ保存する。
3. そのitemに未確定の端末変更（outbox）がなければ、sharing bridgeが専用の依頼としてlocal eventへ
   反映する。この反映は、利用者の操作に付随する処理（`protectionLevel`の自動変更、確認dialog、
   価格の必須検査）を起こさず、outboxも作らない。
4. 未確定の端末変更があれば、送信の結果（成功または競合）が出るまでlocalの表示を保つ。

listenerが切れている間は「同期済み」と表示しない。再接続後は、確定済みの最大`updatedAt`より後を
取り直す。利用者の再読込操作と、listenerを付けた後の最初のsnapshotでは、件数と`rowVersion`の合計を
照合し、合わなければ全件を取り直す（[protocol](./sharing-feature-protocol.md) 5.3）。

M4の実装（2026-12-12）:

- 拾う場所は1つである。application stateの、確定した変更を反映する口（coordinatorの`apply`）と、
  起動時の読み込みが、保存後の`eventLists`をsharing bridgeへ渡す（`onSnapshotApplied`）。bridgeは、
  同期のsessionへ渡して、すぐ戻る。差分の取り出しは、その後の別の順番で行う。配列と品目の参照が
  前回と同じなら、比べない（変わっていないeventと品目は、参照が保たれる）。画面の入口（edit、
  execute、focus、地図のpopup、一括、取り込み、復元）ごとの接続は持たない。
- 同期のsessionは、itemごとに、serverの最新の確定値（`server`）、端末と合意した値と版（`view`）、
  送信中の操作（`inflight`）、送信待ちの値（`queued`）、利用者の判断を待つ変更（`held`）を別に持つ。
  共有databaseのserver replicaへ書くのは、端末の値とserverの確定値が一致したときである。
- 送信は、roomごとに1つのtransactionだけを同時に行う。1回に入れるのは最大100件で、itemごとに1操作で
  ある。通信の失敗では、同じ操作（同じoperation ID）を、間隔を延ばしながら送り直す（2秒から60秒）。
  無料枠の超過では、10分待つ。理由の分からない拒否では、2回まで送り直し、次にserverの停止とroomの
  状態を読んで原因を調べ、それでも分からなければ、1件ずつに分けて送る。1件でも拒否された操作は、
  serverの値へ戻して「要確認」へ入れる。
- 受信した変更は、`ExternalItemChangePort`を通る専用の依頼で反映する。この依頼は、利用者の操作の
  依頼（`requestAccepted`）とは別の入口で、保存待ちの件数、失敗の表示、確認dialogを持たない。確認が
  必要になる計画は、捨てて、後で試し直す。計画は、共有fieldの値をそのまま置く
  （`externalItemChanges.ts`）。`protectionLevel`と価格の必須検査は、利用者の操作の入口にあるので、
  通らない。
- 自分が反映した変更が、送信の対象として戻ってこないように、反映の間は印を付け、反映後の値を
  合意した値として記録する。
- 売切・限定購入にした本人へ出す確認（事後通販･頒布可否確認）は、開いている間に、他のmemberの変更で
  対象の品目が売切でも限定購入でもなくなったら、閉じて、理由をアプリの通知で知らせる。備考へは何も
  書かない（2026-12-13、利用者の決定）。複数の品目が対象のときは、どれか1件でも対象のままなら
  開いたままにし、「記録」のときに、対象でなくなった品目へは書かず、その件数を知らせる。
  - 画面は、共有を知らない。確認の対象の品目を、listの今の内容と見比べるだけである
    （`src/hooks/usePostEventCheckStaleTargets.ts`。listとfocus modeの両方が使う）。確認はmodalなので、
    開いている間にlistが変わるのは、外からの変更だけである。
  - 確認を開いた変更が、まだlistへ反映されていない間は、閉じない（listで一度、売切・限定購入として
    見えた品目だけを、対象でなくなったと判定する）。
- 起動時に、端末の値が、合意した値ともserverの確定値とも違うitemは、自動では送らず、「要確認」へ
  入れる（10.2の末尾の規則）。M5でoutboxを作ったので、ここへ入るのは、outboxの操作で説明が付かない
  違いだけである（10.2の「M5の実装」）。
- hostではないmemberの、商品内容の変更・追加・削除は、操作の入口で止めて理由を表示する
  （`SHR-DATA-008`）。共有fieldの上限を超える入力は、入力の時点で断って理由を表示する
  （`SHR-DATA-010`。値は切り詰めず、入力前の値のままにする）。
  - 画面は、共有を知らない。application shellが、開いているeventの「入力の規則」
    （`ItemEntryRulesPort`）をcontextで渡し、品目を入力する画面がそれを読む。規則は、共有moduleが
    この端末の役割から作る（`domain/itemEntryRules.ts`）。共有していないeventでは、規則がない。
  - 編集の画面（品目の編集dialog、地図のpopupの編集、限数の入力、限数の未入力の一覧）: memberの
    端末では、内容の欄（サークル名、参加日、block、number、title、数量、優先度、購入予定量）を
    変更できない状態にし、理由を欄の上に示す。購入の記録（購入状態、金額、備考、実購入数）は
    変更できる。
  - 限数の数の入力の画面は、共有中のeventでは、役割に関係なく「この商品を後で入力」を出さない
    （規則の`limitedCountRequired`。2026-12-25）。roomは、買った数の無い限数を受け付けない
    （`domain/shareability.ts`とrules）ので、押しても保存できなかった。品目の編集dialogで、限数に
    して実購入数を空のまま保存する操作は、今までどおり保存の時点の検査が断り、理由を通知する。
  - 買い物listの行: memberの端末では、数量の選択を、数量の表示に替える。押すと理由を表示する。
  - 追加（listのspaceの「＋」、地図のpopup、focus mode、追加の画面）、削除（行のmenu、地図の
    popup）、優先度の変更、表からのeventの更新: memberの端末では、入力の画面や確認を開かず、理由を
    表示する。追加の画面は、入力欄の代わりに理由を示す。
  - 上限: サークル名、title、備考、block、number、参加日の文字数と、数量、金額。hostの端末でも
    memberの端末でも、上限を超える入力を断る。編集dialog、追加の画面、限数の入力では、理由を欄の
    近くに示す。行の備考と、追加のdialogでは、appの通知で示す。
  - 入口で止めるのは、品目を1件ずつ入力・変更・追加・削除する画面と、表からの更新である。backupや
    XLSXからの復元、日の統合、blockの定義の変更のように、eventをまとめて書き換える操作は、次の
    保存の時点の検査で止まる。地図とblockの編集の入口は、M4bで止める（`SHR-MAP-002`）。
- 入口の後ろに、保存の時点の検査を残している（application stateのguard。`itemChangeGuard.ts`）。
  memberの商品内容の変更・追加・削除と、共有fieldの上限を超える値を、保存の前に止めて理由を
  表示する。guardを通らない経路で入った変更に備えて、同期のsessionも、memberの商品内容の変更を
  元へ戻して知らせる。
- M4では、通信の失敗の間は、商品内容の変更も、購入の記録と同じく、memoryの中で送信を待った。
  offlineでqueueしてよい操作を購入の記録だけに限る規則（`SHR-OFF-001`）は、M5で、outboxと一緒に
  作った（10.2の「つながっていない間の商品内容の変更」）。
- 2026-12-14に、M4までの実装と照合して、書いていなかった動きを足す。
  - 1つのtransactionの中に、競合または無効の操作が1件でもあれば、何も書かない。競合した操作は
    「要確認」へ入る。残りの操作（結果は`not-attempted`）は、送信待ちの先頭へ戻して、次の
    transactionで送る。
  - 書込は、すべて、SDKの再試行なしのtransaction（`maxAttempts: 1`）である。roomの作成、参加、退出、
    itemの登録と削除、最終確認時刻の更新も同じである。読取は、serverからの取得だけを使う。1つの
    transactionの中の最大100件は、並行に読む。
  - 1回の操作が、商品内容と購入の記録の両方を変えた場合は、2つの操作に分け、続く2つのtransactionで
    送る（itemごとに、送信中の操作は1つである）。2つの間は、原子的ではない。
  - serverの文書（item、room、member）が、clientの知らない形だった場合は、そのroomの同期を
    `protocol_mismatch`で止め、appの更新を求める文を表示する。
  - roomを、端末に前からあるeventへ結び付けた場合（10.1の紐付け）は、起動時の規則が働く。端末の
    値とserverの値が違うfield、端末だけにあるitem、roomだけにあるitemは、すべて「要確認」へ入る。
    memberの端末では、商品内容の違いと、余分なitemは送り直せない。
  - 役割の分からないroom link（`role`が空）のeventでは、内容の変更、追加、削除を止め、「この端末の
    役割を確認できていません」と表示する。同期のsessionは、そのroomを追わない。
  - 無料枠の超過（`quota_exceeded`）の後は、送信も、受信のつなぎ直しも、10分待つ（M5の実装。
    実行計画9.3のNo. 3）。待っている間、同期の状態のパネルは「上限のため待機中」と、次に試す
    およその時刻を示す（アイコンは「接続待ち」の形）。この10分には、jitterを付けない。画面へ戻った、
    通信が戻った、という合図では、待ちを切り上げない。利用者が「再確認」を押すと、1回だけ試す
    （同じ理由で失敗すれば、また10分待つ）。
    地図・hall・routeの送信も、同じ待ちに従う。
  - 最終確認時刻の更新は、同期が`live`で、画面が見えている間だけ行う。接続の目安は、最終確認時刻が
    5分以内かどうかで決める（`MEMBER_SEEN_RECENTLY_MS`）。

### 10.4 競合

- 古い`rowVersion`からの更新は、rulesが拒否する（transactionの読取で先に分かる）。
- 商品内容の競合は、server値とhostの端末変更を比較して再適用／破棄を選ぶ。
- 購入の記録の競合は、黙って再適用せず、server確定状態と変更したmemberを表示する。
- serverで既に同じ状態になっている場合は、成功として扱う。
- client clockによるlast-write-winsを採用しない。
- 競合と、起動時に見つけた未送信の変更では、端末が実際に変えた項目だけを示し、「もう一度送る」も
  その項目だけを、serverの今の内容へ重ねて送る（2026-12-13、利用者の決定。規則は
  [protocol](./sharing-feature-protocol.md) 4.3）。備考だけを書いた端末の再送で、他のmemberが変えた
  購入の状態が戻ることはない。
  - 端末が変えた項目の値を、serverがすでに持っている場合は、要確認にしない。
  - 変えた項目を項目ごとに分けられない場合（限定購入の購入数のように、他の項目と組でしか成り立たない値。
    端末に「serverと最後に一致した内容」が無い場合）は、その種類の全項目を示し、全項目を送る。
  - 判定は`domain/syncOperations.ts`の`touchedItemChanges`にある。同期のsessionは、要確認の1件ごとに、
    再送する変更（項目の一部）を持つ。

### 10.5 一括操作

- 一括の購入状態変更は、protocolの件数上限ごとにtransactionを分ける。
- 1つのtransactionは、全件が通るか全件が通らないかのどちらかになる。
- 結果を対象別に示す。通らなかった分を、検査なしの上書きへ切り替えない。

### 10.6 地図とhallの配布

送信（host）:

1. 端末の地図を、保存用の詰めた形のJSONにし、gzipで圧縮する。browserの標準機能
   （`CompressionStream`）を使い、依存を追加しない。圧縮とhashの計算はworkerで行う。
2. 圧縮後のbyte列を、1 partの上限ごとに切り分ける。上限（`SHR-DEC-029`）を超える地図は、room作成前に
   検出して示す。
3. 目録と全partを、1つのbatchで書く（[protocol](./sharing-feature-protocol.md) 3.8、3.9、5.8）。
4. block定義を変えたときは、本体全体を送り直す。hallだけを変えたときは、目録だけを書く。続けて
   行った編集はまとめ、編集が落ち着いてから送る。

受信（member）:

1. 目録をlistenerで監視する。`contentVersion`が、端末に反映済みの版より進んでいたら、partを取得する。
2. 全partの版が目録と一致することを確かめ、つなげて展開する。展開は、上限を超えた時点で打ち切る。
3. 展開した内容のhashを目録と照合し、形式と件数の上限を検査する（既存の地図の検査を使う）。
4. 専用の依頼としてcoordinatorへ渡し、room linkの先のlocal eventの地図とhall定義を置き換える。
   この反映は、地図の再取り込みの処理（2.7）を使わない。hall定義はhostのものをIDごと受け取り、
   表示位置と回転は、マス目の範囲が変わった場合を除いて保つ。
5. 検査に通らない場合は反映せず、利用者へ示す。購入の記録の共有は続ける。

日ごとの設定（使う地図の選択、簡易hall、itemのhallへの手動割り当て）も、同じく専用の依頼で反映する。
`eventConsistency`の日ごとのrecordには本人の回る順番も入っているため（2.7）、hostが管理する部分だけを
置き換え、本人のhallの順番と訪問順は、既存の整合の処理（`src/features/consistency/`）で組み直す。
参照先のないhallが本人の回る順番に残らないことを、M4bで試験する。

参加時に、同じ名前の地図が端末に既にある場合は、置き換えることを示して確認を得る（`SHR-MAP-003`）。
memberの端末では、共有中のeventの、block定義とhall定義の編集、地図の再取り込み、地図の選択の変更、
hallへの手動割り当てを、操作の入口で止める（`SHR-MAP-002`）。

M4bで作ったもの（2026-12-14）:

- 詰める、圧縮する、切り分ける、つなげる、展開する、検査する処理は、`domain/mapCodec.ts`にあり、
  専用のworker（`worker/mapCodec.worker.ts`）で動く。workerとのやり取りは`data/mapCodecClient.ts`が
  行う。圧縮と展開は、browserの`CompressionStream`と`DecompressionStream`（gzip）で、依存は足して
  いない。展開は、読みながら大きさを数え、上限（64 MiB）を超えた時点で打ち切る。詰めた形と、その
  検査は、既存の地図の保存の処理（`persistence/internal/persistenceCore`）のものを使う。
- hashは、本体のJSONを、objectのkeyを並べ替えた形にして計算する（protocol 3.8）。memberの端末は、
  端末の地図のhashが目録と同じなら、本体を取得しない。
- 反映は、coordinatorへの専用の依頼（`ExternalMapLayoutPort`、`externalMapLayoutAdapter`）で行う。
  依頼の中身を決めるのは`features/consistency/domain/externalMapLayout.ts`である。地図とhall定義を
  置き換え、日ごとの設定のうちhostが管理する部分（使う地図、簡易hall、割り当て）を置き換え、本人の
  hallの順番と訪問順は、既存の整合の処理で組み直す。地図の再取り込みの処理は通らない。表示位置と
  回転の保存内容には触れない。端末に無いhallへの割り当ては捨てる（同じ内容を保存し直さないため）。
  結果が今の保存内容と同じなら、保存しない。
- 参照先のないhallが本人の回る順番に残らないことは、`externalMapLayout.test.ts`で試験した。
- 送信と受信は、同期のsessionの一部（`data/sharingMapRouteSync.ts`）である。hostは、保存が終わる
  たびに、地図、hall定義、日ごとの設定、品目が変わったかを、保存内容のobjectが同じかどうかで見る
  （中身の比較は、変わっていたときだけ行う）。変わっていたら、3秒待ってから送る。
- 参加の手順では、地図を受け取らない。取り込み（eventとの結び付け）が終わった後に、同期のsessionが
  受け取る。取り込みの画面に、共有の地図の枚数と名前を示す。結び付ける先のeventに、同じ名前の地図が
  ある場合だけ、置き換えの確認を出す（新しいeventとして取り込む場合は、出さない）。受信の進み具合は、
  同期の状態のパネルに出る（アイコンは「送信中・確認中」の形）。
- memberの端末で止めた入口: 地図の取り込み、block定義・hall定義・簡易hallの編集、その日に使う地図の
  選択、品目の編集dialogのhallの選択（保存の時点でも、割り当ての変更を外す）。理由を、アプリの通知と
  読み上げ用の領域で示す。日の統合と、旧形式の解決のdialogは、止めていない。入口を通らない経路で
  地図やhallが変わった場合は、保存の時点では止めず、同期がhostの内容へ戻す（protocol 5.8）。
- hostの端末に無くなった地図は、roomから外れる。memberの端末の地図は消さない。
- 配布しない地図（名前が長い、hallが範囲に収まらない、大きい、7枚目以降）と、配れない日（11日目
  以降、名前が長い）は、hostの端末の同期の状態のパネルに、理由と一緒に出る（アイコンは「要確認」の
  形）。

hostの別の端末（2026-12-17。protocol 5.8）:

- 直した不具合: hostが、同じaccountの別の端末でroomを取り込むと、その端末の同期が、端末に地図が
  無いことを「hostが地図を消した」と読み、roomの地図を全部消していた。日ごとの設定も、端末の
  （空の）内容で上書きしていた。
- 直し方: hostの端末は、roomの内容とこの端末のeventを1回そろえるまで、地図、hall定義、日ごとの
  設定を送らない（削除も行わない）。そろえたことは、`sharingMapState`に記録する（5.2）。roomを
  作った端末は、作成のときに記録する。roomを取り込んだ端末は、memberと同じ手順で、目録と日ごとの
  設定を読み、地図を取得して検査し、端末のeventへ反映してから、記録する。
- そろえる前にその端末で行った地図、hall、日ごとの設定の変更は、同期の状態のパネルに「未送信」と
  して出て、受け取りでserverの内容に置き換わる。
- 記録の無い端末（この修正より前にroomを作った端末を含む）は、次の開始で1回そろえる。端末の
  内容がserverと同じなら、何も書き換わらない。
- hostの端末が2つあるときの、地図と日ごとの設定は、後から書いた方が残る。
- hostが2つの端末を順番に使うとき（2026-12-25。protocol 5.8）: 別の端末がroomを書き換えた後で、
  内容の違う端末を開くと、その端末は、送る前に、同期の状態のパネルで「ルームの内容を受け取る」か
  「この端末の内容で書き換える」かを尋ねる（`MapOverwriteQuestion.tsx`）。選ぶまで、地図、hall定義、
  日ごとの設定を送らない。別の端末が書き換えたことは、`sharingMapState`の`__server__`の記録
  （serverの版）と比べて知る。同期の状態の1行は「地図の内容を選択」になる。この問いには、
  読み上げ用の領域を置かない。

### 10.7 routeの共有

送信（本人）:

1. 実行列の並べ替え、列の間の移動、hallの順番や訪問順の変更が、既存の経路でlocalへ確定する。
   共有中も、この動作は変えない。
2. sharing bridgeが、確定した変更から、対象の日のrouteが変わったことを記録する（未送信の印を付ける
   だけで、操作の反応の中では送らない）。
3. 最後の変更から一定の時間が過ぎたら、その日の現在の回る順番を1文書として送る
   （[protocol](./sharing-feature-protocol.md) 3.11、5.9）。途中の経過は送らない。
4. offline、logout中、別のtabが送受信を担当している間は、未送信の印を残す。再開したときに送る。

閲覧（他のmember）:

1. 利用者が、地図の画面でmemberを選ぶ。選んだmemberのroute文書を監視する。
2. 受け取った回る順番を、既存のrouteの計算（worker）へ、自分の順番の代わりに渡して、線と訪問地点を
   描く。端末の実行列と`eventConsistency`へは書き込まない。
3. 場所を決められないitemは、欠けているものとして示す（`SHR-ROUTE-007`）。最後に更新された時刻を
   示す（`SHR-ROUTE-006`）。
4. 選択をやめたら監視を止め、自分のrouteの表示へ戻す。

routeの計算のcacheは、memoryに4件だけである。他のmemberのrouteを見ることで自分のrouteの再計算が
増えないかを、M4bで測る。

M4bで作ったもの（2026-12-14）:

- 送る値は、実行列の並び、hallの順番、hallごとの訪問順である（protocol 3.11）。端末の形
  （`executeModeItems`と、`eventConsistency`のその日の文脈）との変換は`domain/sharedMap.ts`、受け取った
  routeを地図の画面へ渡す形にする変換は`domain/routeView.ts`にある。
- 送信は、保存が終わるたびに、実行列と日ごとの設定が変わったかを見て、変わっていたら3秒待ってから、
  日ごとに今の内容を作り、最後に送った内容と違う日だけを送る。操作の反応の中では、何も計算しない
  （保存内容のobjectが同じかどうかを見るだけである）。
- 閲覧の入口は、地図の画面の上の帯（`SharingRouteViewBar`）である（2026-12-16に、右下の隅の
  切り替えのbuttonへ置き換えた。この箇条から下の、帯についての記述は、当時のものである。今の動きは、
  下の「2026-12-16に変えたもの」）。自分以外のmemberがいるときだけ出る。memberを選ぶと、その
  memberのrouteを監視し、その日のrouteを、既存のrouteの計算へ、自分の
  順番の代わりに渡す（`RouteViewPort`。`AppMainContent`が、`MapView`へ渡す実行列、hallの順番、
  訪問順を差し替える）。端末の実行列と`eventConsistency`は読まず、書かない。
- 選んでいる間、帯は、破線の枠と、【○○さんの回る順番を表示中。あなたの回る順番ではありません】の
  文で、自分のrouteでないことを示す（`SHR-ROUTE-009`）。件数、最後の更新の時刻、「その後の変更が、
  まだ届いていないことがあります」、場所を決められないitemの件数を示す（`SHR-ROUTE-006`、
  `SHR-ROUTE-007`）。
- 一覧（`SHR-ROUTE-002`）: 帯の「一覧で見る」で、そのmemberの訪問先を、回る順番のとおりに並べた一覧
  （表示のみ。`MapVisitListPanel`）を地図の横に出す。見出しに、誰の回る順番かを入れる。一覧の行を
  選ぶと、地図の上でその場所を強調する。選んでいる間は、headerの「訪問リスト」も、自分の訪問先
  リスト（並べ替えができる）ではなく、この一覧を開く。自分の訪問先リストを開いたままmemberを選ぶと、
  自分の訪問先リストを閉じる（保存していない並べ替えがあれば、閉じる前の確認が出る）。
- 選んでいる間、地図からの実行列の変更（追加、削除、並べ替え）、hallの順番の変更は行わず、理由を
  示す。受け取る前と、そのmemberがその日のrouteを共有していない間は、routeを描かない（自分のrouteを、
  その人のものとして見せないため）。
- 選んだmemberが退出すると、自分のrouteの表示へ戻る。帯の中のbuttonが消えるときは、focusを、帯の
  選択の欄へ移す。
- 退出では自分のrouteを、終了では全員のrouteを、serverから削除する（protocol 5.7）。hostがmemberを
  外すときは、そのmemberのrouteを、外す書込の中で削除する（M5）。
- offlineの間に変わった自分のrouteと、hostの未送信の地図・hall・日ごとの設定は、未送信の印が共有
  databaseに残り、再読み込みの後でも、つながった後に、その時点の最後の状態を1回送る（M4bの仕組み。
  M5で、再読み込みを挟む場合の試験を足した）。
- routeの計算のcacheへの影響は、測っていない（性能は未確認。実行計画5.5b）。

2026-12-16に変えたもの（利用者の決定。狭い画面で、帯が場所を取るため）:

- 閲覧の入口は、地図の画面の右下の隅の、1つの切り替えのbutton（`SharingRouteViewButton`）である。
  地図の画面の上の帯と、その中のmemberを選ぶ欄、「自分の回る順番へ戻す」、「一覧で見る」は、無くした。
  自分以外のmemberがいるときだけ出ることは、変わらない。
- 押すたびに、自分、他のmember（roomの並びの順）、自分、と替わる。監視するのは、表示している
  member 1人のrouteだけで、自分へ戻ると監視を止める。地図の画面へ渡す内容（`RouteViewPort`）と、
  端末の実行列と`eventConsistency`を読まず、書かないことは、変わらない。
- buttonは、いつも、誰の回る順番を表示しているかを示す。場所を取らないように、丸いbuttonの中に、
  memberの色の丸と頭文字だけを出し、名前は出さない（自分は「自」）。他のmemberの回る順番を表示して
  いる間は、破線の枠になり、右下の隅に、件数（99を超えると「99+」）、受信中の「…」、その日のrouteが
  無いときの「－」のどれかを出す（`SHR-ROUTE-009`。色だけでは示さない）。名前と状態の文は、buttonの
  名前（`aria-label`）と`title`に入れる。「回る順番を表示している人：（名前）（表示のみ・N件。
  あなたの回る順番ではありません）。押すと、（次の人）へ切り替えます」の形で、状態は「N件」
  「受信中…」「この日は未共有」のどれかである。名前は、一覧の見出しにも出る。
- 一覧（`SHR-ROUTE-002`）: 他のmemberのその日のrouteを受け取っている間、切り替えのbuttonの左に
  「一覧」のbuttonが出る（開いている間は「一覧を閉じる」）。一覧そのもの（`MapVisitListPanel`）と、
  headerの「訪問リスト」の動きは、変わらない。
- 件数、最後の更新の時刻、「その後の変更が、まだ届いていないことがあります」、場所を決められない
  itemの件数（`SHR-ROUTE-006`、`SHR-ROUTE-007`）は、一覧の見出しの下に出す（`RouteViewPort`の
  `list.note`）。buttonに出るのは、件数だけである。
- 位置: 保存状態の表示（未保存、保存中、保存済み）が出ている間は、そのすぐ上。出ていない間は、
  その位置。一覧を開いている間、広い画面では、一覧の左へ寄る。狭い画面では、一覧がbuttonを覆うので、
  一覧は、一覧の中の閉じるbuttonで閉じる。
- 「一覧」のbuttonが、focusを持ったまま消えるとき（自分へ戻した、memberが退出した）は、focusを
  切り替えのbuttonへ移す。一覧を、一覧の中から閉じたときは、focusを「一覧」のbuttonへ戻す。
- 実行列の変更を断るときの理由の文は、「地図の右下のボタンで、表示を自分の回る順番へ戻してから
  操作してください」と案内する。
- 読み上げ用の領域（`role="status"`、`aria-live`）は、置かない（13章の「2026-12-16に変えた画面」）。
- 全員の回る順番を同時に表示すること（「全員」）は、2段階目と決めた（2026-12-22に作った。下）。

2026-12-22に足したもの（利用者の決定。`SHR-ROUTE-010`）:

- 切り替えのbuttonに、「全員」の状態を足した。押すたびに、自分、他のmember（roomの並びの順）、全員、
  自分、と替わる。自分以外のmemberが1人のroomでも、「全員」は出る。
- 「全員」の間、地図の経路は、自分のもの（端末の実行列とhallの順番）のままにする。他のmemberのrouteは、
  その上へ重ねて描く（`RouteViewPort`の`together`。`MapView`が、memberごとに、表示しているhallの
  訪問先と線を、自分の経路と同じ手順で求める。`MapRouteLayerCalculation`）。cellの色（実行列にある
  かどうか）と、cellの左下の他のmemberの印は、自分の表示のときと同じである。
- 変更は、止める。地図からの実行列と回る順番の変更、hallの順番の変更、自分の訪問先リストを開くことは、
  「全員の回る順番を表示している間は、実行リストと回る順番を変更できません（訪問先リストも開けません）。
  地図の右下のボタンで、表示を自分の回る順番へ戻してから操作してください。」と断る。端末の実行列と
  `eventConsistency`を書かないことは、memberを1人選んだときと同じである。
- 線の描き方: 1人1色（memberの色。優先度ごとの色分けは、「全員」の間は出さない）。色だけに頼らない
  よう、自分は実線、他のmemberは、roomの並びの順に、破線、点線、一点鎖線、長い破線にする
  （`routeLinePatterns.ts`。4人を超えたら、最初の種類へ戻る）。各routeの最初の訪問先のcellの上の辺に、
  memberの色の丸と頭文字（自分は「自」）の印を描く。同じcellから始まるrouteの印は、横に並べる。
- 同じ通路を通る線が重ならないよう、routeごとに、右下へ少しずつずらして描く。ずらす位置は、memberごとに
  決まっていて、routeがまだ無いmemberの分も空けておく（後からrouteが届いても、他の線は動かない）。
  routeどうしが交わる所の飛び越しは、描かない（1つのrouteが自分自身と交わる所だけ、今までどおり描く）。
- 訪問順の番号の丸は、自分のrouteにだけ、自分の色で描く。他のmemberの順番は、そのmemberを1人選んで見る。
- 凡例: 「全員」の間、切り替えのbuttonの左に、どの線が誰のものかを出す（memberの色の丸と頭文字、
  その下に線の種類の見本）。routeがまだ届いていないmemberと、その日のrouteが無いmemberは、破線の枠だけの
  丸にし、線の見本を灰色にする。名前と状態（「破線・N件」「受信中」「この日は未共有」）は、`title`と、
  画面に出さない文に入れる。凡例は、名前を付けたsection（「線の見分け方」）で、操作するものではない。
- buttonは、「全」の文字を出し、破線の枠になる。右下の隅に、線を出している人数（自分を含む。届いて
  いないmemberがいる間は「…」）を出す。名前は「回る順番を表示している人：全員（表示のみ・N人分。この間は、
  回る順番を変更できません）。押すと、自分へ切り替えます」の形で、届いていない人と、その日のrouteが無い人が
  いれば、「N人分・受信中1人・この日は未共有1人」のように続ける。
- 「一覧」のbuttonは、「全員」の間は出さない。件数は凡例に出す。最後の更新の時刻と、場所を決められない
  itemの件数は、memberを1人選んだ表示で見る。
- 監視するのは、他のmember全員のrouteである（印のために、すでに全員を監視しているので、読み取りは
  増えない。`SHR-MARK-002`）。自分へ戻ると、切り替えのbuttonからの監視を止める。
- 線は、今までどおり、hallを選んでいるときだけ出る（hallの定義が無い地図では、地図の全体）。挿入位置を
  地図で選んでいる間は、自分の経路だけを、今までの描き方で描く。
- 読み上げ用の領域（`role="status"`、`aria-live`）は、置かない。
- 性能は、測っていない（性能未確認）。経路の計算は、他のmemberの人数分（多くて4本）増える。

他のmemberの実行列の印とfilter（2026-12-17実装。`SHR-MARK-001`〜`SHR-MARK-008`。案と実装の記録は
[別紙](./sharing-feature-member-marks-proposal-20261214.md)。同期の決まりはprotocol 5.9）:

- 索引の計算は、`domain/otherMemberPlacements.ts`に置く（純粋な関数）。前回の結果を受け取り、
  変わらないitemの配列と、itemが1件も変わらないときのMapを、同じ参照のまま返す。時刻（routeの
  更新、memberを確認できた時刻）は、索引に入れず、別に持つ。memberの最終確認時刻が2分ごとに
  届いても、印の付いた行と地図を描き直さないためである。
- 同期（`data/sharingSync.ts`）は、roomごとの表示用の状態（`RoomSyncView`）へ、`placements`（索引、
  filterで隠せるitemの集合、自分の実行列と重なるitemの集合、時刻、控えから戻したものかどうか）と、
  `hideOthers`（filterの選択）を足す。同期が止まっているroomでは、`placements`をnullにする。
- 共有以外のcodeは、`src/app/ports/MemberPlacementPort.ts`の型と、`hooks/`のhookを通して読む。
  - 行の印（`SharingPlacementMark`）は、`SharingMarkScope`の中で、自分のitemの印だけを読む。
    起動の経路から直接読む共有の部品は、これと`SharingPurchaseMark`の2つである
    （`config/architecture-policy.json`の例外）。このため、共有がONのbuildでは、索引の計算が、
    最初に読み込むbundleに入る。
  - 候補列のfilter（`useCandidatePlacementFilter`）は、隠すitem IDの集合を、候補列の計算
    （`listProjectors`の`candidate`、`blocks`、`movePlan`）と、移動の計算（`computeMoveItem`、
    行のbuttonでの移動）へ渡す。共有していないevent、filterを切っている間は、同じ参照の空の集合を
    渡す。他のmemberの操作による集合の変化は、drag、範囲選択の途中、dialogやmenuが開いている間は
    渡さず、終わってから渡す（250msごとに確かめる）。自分の切り替え、room終了、担当のtabの交代は、
    すぐに渡す。
  - filterの行（`SharingPlacementFilterRow`）は、遅れて読み込む。「候補アイテム」の枠の中、
    「ブロックでフィルタ:」の行の上に出る。
  - 地図（`useMapMemberPlacements`）は、item IDごとに、memberの頭文字と色（canvas用の値）を受け取る。
    他のmemberのrouteを表示している間は、そのmember（`RouteViewPort`の`ownerId`）の印を除く。
- 地図のcellの印は、`src/features/map/canvas/cellMemberPlacements.ts`で求めて描く。cellの状態
  （`cellStates`）とは別の対応表に持つので、印が変わっても、cellの状態は計算し直さない。
  focus modeの地図には渡さない。
- 実行列へ入れた後の知らせは、同期のiconのpanelの「お知らせ」へ1件出す（未読の印を付けない設定に
  従う）。読み上げ用の領域は、置かない。
- 検索の行き先が、すべてfilterで隠れている場合は、確認を出し、filterを切るかを選べる。

自分のrouteを別の端末へ戻す（2026-12-17実装。`SHR-DEV-005`、`SHR-DEC-041`。同期の決まりは
protocol 5.9）:

- 判定は`domain/routeRestore.ts`の純粋な関数（`decideRouteRestore`）にある。端末のrouteとserverの
  routeを比べ、「同じ」「確認なしで戻す」「尋ねる」「端末の内容を送る」「何もしない」のどれかを返す。
- 端末への反映は、coordinatorへの専用の依頼（`ExternalRoutePort`、`externalRouteAdapter`）で行う。
  依頼の中身を決めるのは`features/consistency/domain/externalRoutes.ts`である。その日の実行列と、
  その日に使っている地図（または地図なし）の文脈のhallの順番と訪問順を書き、既存の整合の処理で
  組み直す。eventに無いitem、その日のものでないitem、端末のhall定義に無いhallは除く。日ごとの
  mode、地図、hall定義、日ごとの設定のうちhostが管理する部分には触れない。結果が今の保存内容と
  同じなら、保存しない。
- 比べるのは、routeを送る処理の中である（`data/sharingMapRouteSync.ts`）。地図の最初の受け取りが
  済んでから、比べていない日があれば、送る前に、自分のroute文書を一覧で1回読む。比べていない日と、
  質問が出ている日のrouteは、送らない。
- 直した不具合: それまでは、roomを取り込んだ端末の最初の送信が版の不一致で拒否され、読み直した
  後に、端末の内容（空の実行列を含む）でserverのrouteを上書きしていた。つながっていない間の
  「未送信」の処理が、比べていない日の記録を作ることも、やめた。
- 画面（13章の「2026-12-17に足した画面」）: 質問は、同期の状態のパネルと、roomの画面に出る。
  roomの画面には、「サーバーの回る順番を取り込む」のbuttonを置く。
- 戻した後は、アプリの通知と、パネルのお知らせで「回る順番を戻しました。実行モードに切り替えると
  使えます。」と知らせる。日ごとのmodeは変えないので、戻した実行列は、実行modeへ切り替えるまで
  見えない。
- 読取の回数: 比べていない日がある端末は、roomごとに1回、自分のroute文書を一覧で読む（routeを
  1つも送っていないroomでも1回。日が増えたときは、もう1回）。buttonを押すたびに1回。質問に
  答えないままappを開き直すと、開くたびに1回。実際の読取数は、測っていない。
- 同じaccountの2つの端末を同時に使うと、routeは、後から送った方が残る（今までと同じ）。別の端末が
  後から送ったrouteは、buttonを押したときだけ取り込む。
- 送ったことの無い日（2026-12-25。protocol 5.9）: その日のrouteを送ったことも取り込んだことも無い
  端末（前もってroomを取り込んだ予備の端末）は、roomがつながるたびに、最初の送信の前に、serverの
  routeと比べ直す。実行列が空なら確認なしで戻し、違う実行列があれば尋ねる。それまでは、serverに
  routeが無いと分かった日を「比べ済み」として、二度と比べなかった。読取は、そのような日がある間、
  つながるたびに1回増える。

### 10.8 hostだけの文書（eventの表の場所）

2026-12-17実装（`sharing-fs-v2`。`SHR-DEV-004`、`SHR-DEC-040`。文書はprotocol 3.12、やり取りは5.10）。

- 目的: hostが端末を無くした後、別の端末でroomを取り込み、表からの「アイテム更新」を続けられる
  ようにする。「アイテム更新」は、eventに記録した表のURLとsheet名、itemの`source`と
  `sheetIdentityFingerprint`を使って、表の行とitemを照合する。前の2つをこの文書で、後の2つを
  itemの文書で運ぶ。
- 表のURLは、他のmemberに見せない（表を見られる人をhostが選んでいるため）。そのため、itemや
  roomの文書ではなく、hostだけが読める文書に置く。運用者にはconsoleで見えることを、room作成の
  前の文面に書く（16.1）。
- 判定は`domain/hostState.ts`の純粋な関数（`decideHostState`）、やり取りは
  `data/sharingHostStateSync.ts`にある。同期のsessionが、hostの端末でだけ動かす。
- 端末のeventの値の読み書きは、coordinatorへの専用の依頼（`ExternalEventSheetSourcePort`）で行う。
  書くのは、表のURL、sheet名、最後に取り込んだ日時の3つだけである。
- 表から作っていないeventでは、文書を作らない。利用者には、何も表示しない（送れなくても、共有は
  働く）。listenerは付けず、appを開いてroomの同期が始まったときに1回と、eventの値が変わった
  ときに読む。
- 終了では、hostがこの文書も削除する（12章）。残った文書は、運用者が、roomの他の文書と一緒に
  削除する（運用計画11章）。
- 確かめていないこと: 表の取り込みそのもの（Googleの表への通信）は、端末の試験では差し替えて
  いる。実際の表での「アイテム更新」は、別の端末で確かめていない。

## 11. offlineと複数tab

- offline queueのallowlistは購入の記録（4 field）だけとする。
- network errorはbackoffとjitterを使って再試行する。待ち時間は、2秒から倍にして60秒までで、毎回、
  その±20%の範囲でずらす（M5の実装。実行計画9.3のNo. 4）。倍にする元の値は、ずらす前の値である。
- Auth errorは、SDKのtoken更新後に同じoperationをやり直す。
- room closed、member inactive、protocol mismatch、server write停止は`blocked`にする。
- 応答を受ける前に接続が切れた場合は`outcome_unknown`とし、9章の手順のやり直しで解決する。
- FirestoreのSDKのoffline書込queueには頼らない（transactionはofflineで動かず、再起動後は拒否された
  書込の結果が分からないため）。
- 共有の送受信は、Web Locksで1 tabに限定する。
- lockを取れないtabでは、共有中のeventだけを編集不可にし、理由を表示する。他のeventと共有以外の
  機能は使える。現行の保存は、別のtabの変更を上書きせず、自分の変更だけを重ね直す（2.6）。
  この動作を、共有中のeventについてM1で試験した（実際の保存経路を使う統合試験）。
- lockを持たないtabの画面は、共有中のeventの最新の内容を自動では表示しない（2.6）。そのtabでは、
  共有中のeventに「別のtabで共有中」と表示し、内容が古い可能性があることを示す（2026-12-16から、
  表示は1行で、古い可能性があることの説明は「詳細」で開く。13章）。

M5の実装（2026-12-14）:

- 送信のtimeout: 20秒の間に応答が無ければ、その操作を「結果不明」とし、接続待ちへ移って、同じ
  operation IDで送り直す。遅れて届いた応答は、そのまま結果として使う。
- Auth error（`not_authenticated`）: 同じaccountでloginしている間は、SDKのtoken更新を待って、
  間隔を延ばしながら3回まで試す。それでも拒否されれば、`not_authenticated`で止める（操作は
  `blocked`で残る）。logoutすると、そのroomのsessionは終わり、outboxは端末に残る。同じaccountで
  loginし直すと、sessionを最初から始め、残っていた操作を同じoperation IDで送る。別のaccountの
  操作は、送らない（`SHR-DEC-033`）。
- 止まったroom: 理由が`not_authenticated`、`sharing_disabled`、`room_initializing`の場合は、待てば
  解けるので、操作をそのまま持ち、「もう一度つなぐ」で続きから送る。それ以外の理由（終了、期限
  切れ、roomが無い、memberでない、protocolの不一致、など）で止まったroomでは、つなぎ直しも送信も
  行わず、その後の端末の変更を、そのroomの操作として集めない（local eventは、そのまま編集できる）。
  持っていた操作は`blocked`として残す。利用者が「もう一度つなぐ」を押すと、sessionを最初から
  始める。前に持っていた操作は送らず、端末とserverの違いを「要確認」に示す（protocol 4.4）。
- 終わったroom（2026-12-26。利用者の決定）: `room_closed`、`room_expired`、`room_not_found`、
  `member_inactive`で止まったroomは、この端末にとって終わったものとして扱う（`roomHasEnded`）。
  - そのeventでは、共有の編集の制限（memberの端末の、内容の変更・追加・削除、地図とhallの変更、
    表からの更新）と、共有の上限（文字数、数量、金額、限数の買った数）を外す。hostの端末も同じで
    ある。共有していないeventと同じに編集できる。
  - 終わったことを、結び付けの記録（`sharingRoomLinks`の`ended`）へ残す。appを開き直した後も、
    通信が無い間も、外したままにする。roomが`live`になったのを見たら、記録を消す（終わっていな
    かった場合の備え。roomには、期限の延長や再開の機能は無い）。同期が、まだどちらとも分からない
    間（開始の途中、接続待ち、logoutなど）は、記録のとおりにする。
  - 記録を書くのは、bridgeである（同期の状態を受けたときに、結び付けと比べる）。入力の規則と、
    保存の時点の検査は、結び付けの記録だけを見る（`roomLinkLimitsEdits`）。
  - ほかの理由で止まったroom（`protocol_mismatch`、`room_outdated`、logout、受付の停止など）では、
    外さない。同期を担当していないタブで、共有中のeventを読み取り専用にする扱いも、変えない。
  - それまでは、結び付けが残っている限り、終わったroomでも制限が付いたままだった（上の「local
    eventは、そのまま編集できる」と、画面の案内に合っていなかった）。
  - 記録がある間の同期（2026-12-26。機能間の不整合の調査の1番。`data/sharingSync.ts`）: 同期を
    始めるとき、結び付けに`ended`の記録があるroomでは、端末に保存した内容（replica）とeventとの
    比較（起動時の比較）を行わない。比較しないので、その間の端末の変更（内容の変更・追加・削除）は、
    「要確認」にも、元へ戻す対象にもならず、通信が無いままappを開き直しても、eventに残る。前のsessionが
    送り残した操作（outbox）も、そのままは送らない（止まったことを記録する前に、tabが閉じた場合の
    備え）。
    - serverへ届いて、roomが終わっていた場合は、これまでどおり止まる（端末の変更は、eventに残る）。
    - serverへ届いて、roomが続いていた場合（外された後に、参加し直した場合など）は、その時点で、
      serverの内容とeventを比べ、違う所を「要確認」に示す。そのままは送らない（上の「止まったroom」の
      「もう一度つなぐ」と同じ扱い）。`ended`の記録は、上のとおり、`live`を見たbridgeが消す。
    - serverへ届くまでの間、同期のアイコンを「共有停止中」にはしない（つながるまでの表示のままで、
      変えていない。止まった理由を、端末に残していないため）。
    - それまでは、起動時の比較が、memberの端末の変更を「memberが変えられない内容」として元へ戻して
      いた（入力は、上の決まりで通るのに、開き直すと戻った）。足したitemも、残らなかった。
- 参加し直した後の同期（2026-12-26。利用者の決定。機能間の不整合の調査の6番）: 参加が済んだ所
  （招待から参加した後と、参加済みのaccountが招待を開いて「この共有ルームを開く」を押した後）で、
  そのroomがこの端末に取り込み済み（room linkがある）なら、そのroomの同期を始め直す
  （`components/SharingPanel.tsx`から、`hooks/useSharingSession.ts`の`reconnectRoom`。中身は、同期の
  状態のパネルの「もう一度つなぐ」と同じ、bridgeの`refreshRoom`である）。
  - 当てはまるのは、hostに外された人が、同じ端末で、招待から参加し直したときである。外された端末の
    同期は、`member_inactive`で止まっている。初めての参加（room linkが無い）では、呼ばない
    （取り込みの画面へ進む）。
  - 始め直した後の動きは、「もう一度つなぐ」と同じである。止まっていた間の端末の変更は、そのままは
    送らず、serverの内容と比べて、違う所を「要確認」に示す。
  - 同期の核（`data/sharingSync.ts`の、始め直す処理）と、参加の書込（protocol 5.2）は、変えていない。
  - それまでは、参加が成立しても、同期は「共有停止中」のままで、利用者が同期の状態のパネルの
    「もう一度つなぐ」を押すまで、再開しなかった（roomの画面は「共有中です。」と表示するので、
    押す必要に気づきにくかった）。
- 切断に早く気づく方法（2026-12-14に、利用者が、90秒ごとの確認を足すと決めた。実行計画5.6）:
  - 画面を開いていて、roomがつながっている（`live`）間、90秒ごとに、room文書を1回読んで確かめる
    （15秒で打ち切る）。読めなければ、接続待ちへ移る。操作が無くても、最長105秒ほどで気づく。
    画面を開いていない間、接続待ちの間（無料枠の超過の後の待ちを含む）、止まったroomでは、読まない。
    通信量は、1台あたり1時間に40 readである（計算。測ってはいない）。
  - browserが「通信が切れた」と知らせたとき（`offline`）: room文書を1回読んで確かめる（15秒で
    打ち切る）。読めなければ、接続待ちへ移る。
  - browserが「通信が戻った」と知らせたとき（`online`）と、画面へ戻ったとき（`visibilitychange`）:
    接続待ちのroomを、待ち時間を切り上げて、すぐつなぎ直す。
  - 画面へ戻ったときに`live`のroom: 前の確認から30秒以上たっていれば、room文書を1回読んで確かめる。
  - 2分ごとの最終確認時刻の更新（既存）が通信の失敗で終わったとき: 接続待ちへ移る。
- 端末単位のfallback（protocol 4.4）: 「この端末の結び付けを外す」が、これに当たる。serverのroomと
  memberの資格は変えず、この端末のroom link、server replica、そのroomのoutboxを消す。local eventは
  残る。退出や終了が通信の失敗でできなかったときは、この操作と、「Excel形式で出力」（event一覧の、
  eventのmenu）を案内する。自動では切り替えない。
- 退出、結び付けの解除、hostの終了の前の送信（2026-12-14、利用者の決定。実行計画5.6）: 未送信の
  変更があって、roomが送れる状態（`live`、または開始の途中）なら、先に送り切るのを待つ（最長20秒）。
  送り切れたら、退出・解除・終了を行う。送り切れなかった場合（時間切れ、途中で接続待ちになった、
  途中で変更が「要確認」になった）は、行わずに、そのことを示す。利用者は、もう一度試すか、送らずに
  続けるかを選ぶ。roomが送れない状態（接続待ち、止まっている）なら、待たずに、送られない件数を
  示して確認する。接続待ちの場合の結び付けの解除では、外さずに待てば自動で送られることも示す。
  hostの終了も対象にするのは、memberの端末に、それまでに受け取った内容が残るためである（hostの
  最後の変更を、つながっているmemberへ届けてから終了する）。待つ対象は、商品の変更（購入の記録と、
  hostの商品内容）だけで、地図・hall・routeの未送信は待たない（利用者の決定）。待つ処理は`domain/syncState.ts`の
  `waitForRoomSent`、画面は`components/RoomDetail.tsx`にある。
- 「要確認」が残っている間の退出・解除・終了（同じ決定）: roomが送れる状態で、「要確認」が1件でも
  あれば、確認の問いを出す前に、「要確認」に確認待ちの変更があることと、先に確かめることを示す。
  利用者が「確かめずに進む」を押したときだけ、確認の問いへ進む。「要確認」の変更は、利用者が選ぶまで
  送れないので、待っても送られない。roomが送れない状態では、確かめても送れないので、この段を
  挟まない。この版では読めない記録は、件数だけを示す。

M1の実装で決まった点（2026-12-10）:

- lockはWeb Locksの排他lock（名前は`esp-sharing-sync-v1`）で、最初に取れたtabが持つ。そのtabを
  閉じると、待っていたtabのどれかが引き継ぐ。引き継いだtabには、表示が古い場合は再読み込みするよう
  示す。room linkの変更は、BroadcastChannel（`esp-sharing-local-v1`）で他のtabへ知らせる。
  - 引き継いだtabの表示が古い場合の動き（2026-12-15に、commit `19abf29`のbuildとemulatorで見た。
    利用者の決定で、直さずに記録する。実行計画5.7）: lockを持たないtabは、lockを持つtabが保存した
    内容を、表示へ取り込まない。そのtabがlockを引き継ぐと、送受信は、そのtabが表示している内容を
    端末の内容として始める。このため、lockを持っていたtabが変えた品目は、再読み込みの前に、「前回
    この端末で行い、まだ送っていない変更」として「要確認」に出る（「この端末の変更」の欄は、
    引き継いだtabの古い表示の値である）。
    - 利用者が選ぶまで、serverへは、何も送らない。再読み込みすると、表示が保存済みの内容になり、
      「要確認」は消える。
    - 「この端末の変更をもう一度送る」を選ぶと、古い値が送られ、lockを持っていたtabの変更が
      取り消される（codeを読んだ限り。動かしては、確かめていない）。この場面では、選ばずに、
      再読み込みする。
    - 再読み込みを求める案内は、共有の画面の中にだけ出る。eventの画面には、出ない。
    - 直す場合の案（引き継いだときに、保存済みのeventを読み直す。または、再読み込みまで編集不可の
      ままにする）は、M6では行わない。行うかどうかは、決めていない。
- 招待を開いたtabがlockを持っていない場合は、そのtabがlockを取る（2026-12-13、利用者の決定）。
  招待のURLやQRコードは新しいtabで開くことが多く、先に開いたtabがlockを持っていると、参加の操作が
  できなかったためである。
  - Web Locksの`steal`で取る。lockを持っていたtabは、閉じたときと同じ扱いになる。送受信を止め、
    共有中のeventを編集不可にし、共有の画面に「担当が別のタブへ移りました」と示す。そのtabは待つ側へ
    戻り、lockを取ったtabが閉じると、引き継ぐ。
  - lockを取るのは、共有の画面が、招待を開いていて、lockを持っていないと分かったときの1回である。
    lockを取られたtabは、招待を開いていても、自分からは取り返さない（2つのtabが取り合わないように
    するため）。
  - loginのためにGoogleの画面へ移ると、そのtabのlockは外れ、先のtabが一度引き継ぐ。戻ってきたtabが、
    もう一度lockを取る。
  - lockを持っていたtabに未送信の変更があった場合は、そのtabを閉じたときと同じく、次に送受信を始めた
    tabで「前回この端末で行い、まだ送っていない変更」として要確認に出る。
  - lockを取ったtabの表示は、先のtabが後から保存した内容を含まないことがある。引き継いだときと同じ
    案内（表示が古い場合は再読み込み）を示す。
  - `steal`を使えないbrowserでは、何も起きず、これまでの案内（担当のタブで行う）のままになる。
- 編集不可は、application stateの保存の入口（`src/app/state/useApplicationSnapshot.ts`）で判定する。
  共有moduleは「このtabで編集してはいけないeventの名前」を渡すだけで、application stateは理由を
  知らない（`src/app/ports/EventEditGuardPort.ts`）。
- 編集不可の対象は、eventごとに保存する内容（item、実行列など）の保存、eventのrenameとdeleteである。
  その端末だけの表示の状態（日ごとのmode、地図の回転、地図の表示位置）は対象外とし、lockを持たない
  tabでも変えられる。
- 拒否した入力は保存せず、理由を通知する。行に表示していた入力は、保存済みの値へ戻す。入力欄
  そのものは無効にしない。
- lockを持たないtabは、一度編集不可にしたevent名を、再読み込みまで編集不可のままにする
  （2026-12-10決定）。lockを持つtabがそのeventをrenameまたはdeleteすると、room linkは新しい名前へ
  移るが、lockを持たないtabは古い名前のまま表示しており、そのままでは古い名前への入力が通るため
  である。
  - room linkから外れた名前には「再読み込みが必要」と表示し、拒否の通知も再読み込みを求める。
  - そのtabが後からlockを引き継いでも、room linkから外れた名前は編集不可のままとする。
  - 共有databaseを読めない間は、編集不可にした名前を解放しない。
  - 再読み込みが必要なtabでは、共有の画面で結び直しを示さない（古い表示から候補を選ぶと、rename前の
    名前へ結び直せてしまうため）。
- 残る制限: 古い表示のtabで、共有していない別のeventを、lockを持つtabが付けた新しい名前へrenameすると、
  room linkが`event-missing`になり、送受信が止まる。別のtabでの同時編集にあたるため、対処していない。
- 安全なlockを提供できないbrowserでは共有sessionを開始しない。
- 共有databaseが利用できない場合、offlineでの変更を受け付けない。

## 12. room lifecycle

room状態:

```text
initializing → open → closed
       └────────────→ closed
```

- `initializing`: hostが初期dataを登録中。参加不可。
- `open`: 参加と通常同期が可能。
- `closed`: 参加、itemとmemberのread、writeを停止する。local copyは残る。
- 期限切れはserver時刻から判定し、itemとmemberのread、writeを拒否して終了導線を表示する。

hostは終了の前に、自端末の未送信と結果不明を確認する。終了では、hostのclientが、招待を先に削除して
からroomを`closed`にし、その後にitemとmemberを削除する（protocol 5.7）。地図、日ごとの設定、
hostだけの文書（10.8）、routeも、ここで削除する。
削除が途中で止まった場合は、次にhostが開いたときに続きを行う。残ったものは運用者が
削除する（[運用計画](./sharing-feature-operations.md)）。

MVPのfallbackは端末単位であり、server roomや他memberを一括変更しない。clientがsenderを停止し、
local eventを独立運用へ切り替える。onlineの一般memberは先に退出、hostはroom終了を試みる。
offlineではserver資格を変更できないためlocalで即時停止し、その旨を表示する。fallback後の変更を
旧roomへ自動mergeせず、再接続しても自動復帰しない。

## 13. 画面

| 場所                                   | 追加するもの                                                                                                               |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| event一覧（`EventListScreen`）の上部   | login状態の1行と「Googleでログイン」／logout、参加中のroomの一覧                                                           |
| event一覧のeventごとのmenu             | 「共有」。未共有ならroomを作成、共有中ならroomの画面を開く                                                                 |
| side menu（`AppSideMenu`）             | 開いているeventの「共有」                                                                                                  |
| header、footer（`statusSlots`の空き）  | 同期の状態のアイコン。開いたパネルに、member（色、頭文字、接続の目安）、offline、未送信件数、競合                          |
| roomの画面（新規のdialog）             | 招待URLのcopyとQR、member一覧、残り時間、退出／終了                                                                        |
| 招待URLを開いたとき                    | 参加preview（event名、host nickname、商品数、期限、人数の上限）とnickname入力                                              |
| item                                   | 購入の記録を最後に変えたmemberの表示（`SHR-UX-007`）                                                                       |
| 地図の画面                             | routeを見るmemberの切り替え（自分／他のmember。右下の隅のbutton）、見ているのが誰のrouteかの表示。最終更新時刻は一覧に表示 |
| 地図の編集、hallの編集、地図の取り込み | memberの端末では、共有中のeventの入口を止めて理由を表示。hostの端末では、未送信の表示                                      |
| room作成の確認                         | 共有されるもの（item、価格とremarks、地図とhall）の表示、上限を超える地図の表示                                            |
| 参加の途中                             | 地図の受信の進み具合、同じ名前の地図を置き換える確認                                                                       |
| 通知                                   | 他のmemberの変更、参加、退出（`SHR-UX-008`）。同期の状態のパネルに並べ、未読をアイコンの印で示す                           |
| overlay（`AppOverlayLayer`）           | 作成、参加、競合、終了のdialog                                                                                             |

既存の通知は、1件のmessageを表示する形である。続けて届いた通知を失わない表示（まとめる、または
待ち行列にする）へ拡張する。

上の表の、header・footerの行、地図の画面の行、通知の行は、2026-12-16の利用者の決定に合わせて直した
（当初は、headerの通知枠のmemberの帯と、地図の画面のmemberの選択だった。変えた内容は、下の
「2026-12-16に変えた画面」）。lockを持たないtabの表示（「別のタブで共有中」）と、未保存の入力の
案内は、headerの通知枠に残る。

M3で作った画面（2026-12-11）:

- event一覧の上部の1行: loginの状態と、「Googleでログイン」または「ログアウト」。共有中のeventの
  数も表示する。SDKを読み込む前は、loginの状態を確かめていないことを表示し、共有の画面を開く
  buttonを置く。参加中のroomの一覧は、この行ではなく、共有の画面に置いた。
- event一覧のeventごとのmenuの「共有」と、side menuの「共有」: どちらも共有の画面（1つのdialog）を
  開く。未共有のeventなら作成の確認、共有中のeventならroomの画面になる。
- 共有の画面: loginの案内、共有中のeventの一覧、accountが参加しているroomのうち、この端末にまだ
  ないもの（「この端末へ取り込む」）、招待URLを貼り付ける欄。
- 作成の確認: 16.1の文面、nicknameの入力、商品数、共有できないitemの一覧（理由つき）、登録の
  進み具合。
- 参加preview: event名、hostのnickname、商品数、期限、人数の上限、16.1の文面、nicknameの入力。
  参加の後に、紐付け候補の選択、または別のeventとしての取り込みへ進む。
- roomの画面: 状態、期限と残り時間、人数、memberの一覧、招待URLのcopyとQR、招待の作り直し、
  退出（member）、終了（host）、結び付けの解除。作成の途中で止まったroomでは、再開と終了を示す。
  内容は、画面を開いたときに1回読む。人数とmemberの一覧だけは、このtabの同期がそのroomを追って
  いる間、同期が受け取っているmemberの一覧を表示する（M4、2026-12-13。開いたままの画面でも、参加と
  退出が分かる。serverの読取は増やさない）。
- 参加できない理由は、招待が無効、招待の期限切れ、満員または受付停止、serverでの受付停止、を
  別の文で表示する。満員と、hostによる受付停止は、区別できない
  （[実行計画](./sharing-feature-plan.md) 5.4）。作成の途中のroomには招待を作れないので、
  参加の入口がない。roomの期限が切れると、招待の期限も切れている。

M3で作っていないもの: headerのmemberの帯、未送信件数、競合、itemの「誰が」表示、通知、地図に関する
表示、地図の受信の進み具合。

M4で作った画面（2026-12-12）:

- headerの同期の帯（2026-12-16に、アイコンとパネルへ置き換えた。下の「2026-12-16に変えた画面」。
  この段落と、M5、M4bの段落の「帯」は、当時の表示である。帯にあった内容は、パネルに出る）:
  共有中のeventを、lockを持つtabで開いている間、headerの通知枠に出る。状態を、
  記号と文で示す（同期済み、確認中、送信中と件数、接続待ちと未送信の件数、要確認の件数、共有停止中と
  その理由）。色だけでは区別しない。memberの帯（色、頭文字、最終確認時刻から導いた接続の目安）、
  serverを最後に確認した時刻、「再確認」（件数と版の合計を照合し、合わなければ全件を取り直す。
  止まったroomでは、つなぎ直す）を置く。同期のsessionがそのroomを追っていないときは、理由
  （loginしていない、別のaccount、接続中）を表示する。
- 通知（2026-12-16に、並べる場所、並べ方、「通知を止める」の意味を変え、`aria-live`を外した。下の
  「2026-12-16に変えた画面」）: 帯の下に、他のmemberの変更、参加、退出を並べる
  （`aria-live="polite"`）。同時に届いた変更は、
  1件にまとめる。同じ文は重ねない。20件まで保ち、1件ずつ閉じられる。並べるのは新しい2件で、
  それより前の分は「前の通知を表示」で開く（headerが画面を覆わないようにするため）。まとめて
  閉じるbuttonを置く。「通知を止める」を選ぶと、
  他のmemberの変更・参加・退出は出さない（注意の通知は出す）。この設定は、端末ごとに、共有専用の
  databaseへ保存する（5.2。roomが変わっても、tabを開き直しても有効である。2026-12-13、利用者の決定）。
  保存できなかった場合は、そのtabを閉じるまで有効である。既存の通知（1件を表示する形）は、変えて
  いない。
- 要確認の一覧（dialog）: 競合、起動時に見つかった未送信の変更、共有できる範囲を超える変更、
  serverが理由を示さず拒否した変更を、itemごとに示す。この端末が変えたfield（10.4）について、
  この端末の変更と、serverが確定した内容を並べ、serverの購入記録を最後に変えた人を示す。「この端末の変更をもう一度
  送る」（serverの今の値の上へ、新しい操作として送る）と、「サーバーの内容にする」を選べる。
- itemの「誰が」の印: 購入状態が未購入以外のitemに、購入の記録を最後に変えたmemberの色と頭文字を
  表示する。自分は「自」と枠で区別する。読み上げ用の文を持つ。
- 一括の結果: 一度に送った変更のうち、同期できなかったものがあれば、件数を通知し、対象を要確認の
  一覧に示す。
- memberの端末の入口: 内容の欄を変更できない状態にして理由を示す表示、数量の表示、追加の画面の
  理由の表示、上限を超えた入力の理由の表示（10.3）。変更できない欄は、色だけでなく、理由の文と、
  読み上げ用の名前（「この端末では変更できません」）でも示す。
- 入口で断った理由のうち、アプリの通知（画面の上に数秒出る表示）で示すものは、同じ文を、読み上げ用の
  領域（`role="alert"`。画面には描かない）へも入れる。アプリの通知そのものは、出たときに読み上げ
  られないためである。領域は、共有がONのbuildで常に文書の中にあり、文だけが入れ替わる。同じ理由が
  続いても、そのたびに読み上げられる。共有がOFFのbuildには入らず、アプリの通知の部品は変えていない。
- keyboardのfocusを失わない（`SHR-UX-006`）。「再確認」は、確認の間も無効にしない（無効にすると
  focusが外れる。確認の間の2回目の操作は無視する）。通知を閉じると、focusは次の通知の閉じるbuttonへ、
  無ければ「再確認」へ移る。要確認の最後の1件を決めて一覧が閉じると、focusは「再確認」へ移る
  （開いたbuttonが、要確認が無くなると消えるため）。「通知を止める」の欄は、その画面で一度操作したら、
  通知が無くても消さない（2026-12-16から、欄は、いつもパネルの中にある）。

M4で作っていないもの: 地図に関する表示（M4b）。退出・終了・期限切れの後の画面の全体（M5。下の
「M5で作った画面」）。

M5で作った画面（2026-12-14）:

- 同期の帯の1行目（2026-12-16から、状態の文はパネルの見出しとアイコンの名前に、その下の文は
  パネルの説明に出る。文は変えていない）:
  - 結果が分からない変更がある間は、`接続待ち（未送信 N件・結果不明 M件）`、つながっている間は
    `結果を確認中（結果不明 N件）`と出す。「同期済み」「送信中」とは出さない。帯の下に、「送った
    変更のうち、サーバーへ届いたかどうかを確かめられていないものがあります。同じ変更を、もう一度
    確かめながら送ります（二重には反映されません）」と出す。
  - 無料枠の超過で待っている間は、`上限のため待機中`（未送信・結果不明の件数を添える）と出し、
    「サーバーを利用できる量の上限に達したため、送受信を止めています。約10分ごとに、自動でもう一度
    試します。この端末の変更は、この端末に残っています」と、次に試すおよその時刻を示す。
  - 止まったroom: 理由の文に、送っていない変更の件数と、「この端末のイベントには残っています」を
    添える。終了、期限切れ、roomが無い、memberでない、の場合は、「この端末のイベントは、そのまま
    見たり、変更したりできます」と、「Excel形式で出力」の場所を添える。
  - 前の接続で送れなかった変更が残っている間（比較が済むまで）は、「自動では送りません。サーバーの
    内容と違うものは、サーバーの確認が済むと「要確認」に出ます」と出す。
- 要確認の一覧: 種類`offline`の説明文と、button「この端末の変更を送る」。
- roomの画面:
  - 招待の欄に「招待を止める」と、その確認（7.4）。止めた後は「使える招待がありません。」と出す。
  - memberの一覧の「外す」（名前は「○○さんを外す」）と、その確認、外した後の案内（8章）。外した
    後のfocusは、案内の文へ移す。
  - 退出・終了・結び付けの解除の確認の文の先頭に、送っていない変更の件数、結果が分からない変更の
    件数、読めない記録の件数、要確認の件数を示す（どれも0件なら、何も足さない）。roomが送れる
    状態なら「続けると、先にこれらをサーバーへ送ります」、送れない状態なら「続けると、これらは
    サーバーへ送られません（この端末のイベントには残ります）」と続ける（11章）。
  - 先に送っている間は、「送っていない変更を、サーバーへ送っています…」と出す。送り切れなかった
    ときは、確認の文を「送っていない変更を、サーバーへ送り切れませんでした。…」へ替え、buttonを
    「送らずに退出する」「送らずに結び付けを外す」「送らずに終了する」にする（「やめる」で、元の
    画面へ戻る）。
  - roomが送れる状態で「要確認」が残っているときは、確認の問いの前に、「「要確認」に、確認待ちの
    変更がN件あります。（退出する／結び付けを外す／終了する）前に、確かめてください（…）。確かめずに
    （…）と、これらはサーバーへ送られません（この端末のイベントには残ります）。」と出す。buttonは
    「確かめずに進む」と「やめる」である。「確かめずに進む」で、確認の問いへ替わる。
  - 退出または終了が通信の失敗でできなかったときに、端末単位のfallbackの案内を出し、確認を閉じて、
    「この端末の結び付けを外す」を押せる状態へ戻す。
  - 終了または期限切れのroom（この端末に結び付いているもの）に、「送受信を行いません。この端末の
    イベントは、そのまま見たり、変更したりできます」と、「Excel形式で出力」の場所を出す。
- 招待を止めた後、作り直した後は、招待の欄が読み直され、focusは共有の画面の見出しへ移る（画面の
  ほかのbuttonが結果へ置き換わるときと同じ動き）。

M4bで作った画面（2026-12-14）:

- 作成の確認: 「地図とホール」の欄。配る地図（名前、hallの件数、圧縮後のおよその大きさ）と、配らない
  地図とその理由を、作成の前に示す（`SHR-MAP-005`、`SHR-MAP-009`）。地図の準備（圧縮）が終わる前に
  「共有を始める」を押した場合は、準備を待ってから作る。準備に失敗した場合は、地図なしで始めることを
  示す。作成の進み具合に、地図の枚数を加えた。
- 取り込み（参加の後）: 共有の地図の枚数と名前。結び付ける先のeventに同じ名前の地図がある場合の、
  置き換えの確認（`SHR-MAP-003`）。
- 同期の帯（2026-12-16から、同じ内容がパネルに出る。「帯の1行目」は、パネルの見出しとアイコンの
  名前に当たる）: 地図の送受信の進み具合（枚数）、未送信（地図・block・hall・日ごとの設定、自分の
  回る順番）、送れない・取り込めないものの説明を、帯の下の行に出す。帯の1行目は、購入の記録が
  同期済みでも、地図や回る順番に未送信や問題がある間は「同期済み」と出さない（「地図を送信中」
  「地図を受信中」「未送信あり」「地図・回る順番を確認」）。購入の記録の状態（共有停止中、要確認、
  接続待ち、確認中、送信中）を先に示す。
- 地図の画面の帯と一覧: 10.7のとおり（帯は、2026-12-16に、右下の隅の切り替えのbuttonへ置き換えた。
  10.7の「2026-12-16に変えたもの」）。
- memberの端末の入口: 10.6のとおり。

2026-12-14に、M4までの実装と照合して、次を足す。

- 上の表の最後の行（`AppOverlayLayer`）は、当初の予定である。実装では、`AppOverlayLayer`を変えて
  いない。共有の画面（1つのdialog）は`App.tsx`が置き、要確認の一覧は同期の帯が開く（2026-12-16
  から、同期の状態のパネルが開く。同じ日に、`AppOverlayLayer`へ、選択のbarがfooterを覆っている間の印
  だけを足した）。
- event一覧の上部の1行は、共有中のeventの数ではなく、名前を並べる（「共有中: A、B」）。この行の
  「Googleでログイン」は、共有の画面を開く。loginは、共有の画面の中で、16.1の文面を示した後の
  buttonから始まる。
- 「誰が」の印を描く部品は、買い物listの行（`ShoppingItemCard`）だけにある。地図のpopupには出ない。
  印は、今のmemberの一覧にいるmemberだけに出る。購入の記録を最後に変えたmemberが退出すると、その
  印は消える。nicknameは、印の補足と、読み上げ用の文にだけ入る。これを仕様とする（2026-12-14決定。
  `SHR-UX-007`を、色と頭文字の印へ直した）。
- 担当でないtab（lockを持たないtab）でも、eventの「共有」から、roomの画面を開ける（共有の画面の
  一覧の「共有ルームを開く」は、担当のtabだけに出る）。そのtabのroomの画面は、「別のタブが共有を
  担当しています。このタブでは、サーバーの状態の確認と、結び付けの解除はできません。担当のタブで
  行ってください。」と表示する（loginを求める文は、このtabでは出さない）。「この端末の結び付けを
  外す」は、表示したまま押せなくし、上の文をその理由として結び付ける。serverの状態は読まないので、
  招待、終了、退出、取り込みの操作も出ない。roomの画面を見ることは、そのまま許す。画面を開いている
  間に担当が別のtabへ移った場合は、開いていた確認を閉じ、同じ表示へ切り替える。担当が戻ると、
  serverの状態を読み直す（2026-12-14決定。実行計画9.3のNo. 9）。
- roomの画面は、開いたときに、room文書とmemberの一覧をserverから読む（hostの端末は、招待も読む）。
  roomのitemは読まない。この画面はitemを表示しないためである。まだ端末のeventに結び付いていない
  roomでは、「この端末へ取り込む」を、roomの内容を読める状態（memberは共有中、hostは常に）のときに
  出す。itemは、その先の取り込みの画面が1回読む（2026-12-14決定。protocol 5.3、実行計画9.5）。
- 終了または期限切れのroomを開いたmemberには、退出のbuttonが「一覧から外す」になる。
- 参加済みのaccountで招待を開くと、参加previewは「このアカウントは、この共有に既に参加しています。」
  と表示し、buttonは「この端末へ取り込む」になる。
- 作成の確認は、event名が100文字を超える場合と、商品数が上限を超える場合に、共有できないことを
  表示する。共有できないitemは、最初の何件かを示し、残りは件数で示す。
- 編集不可の通知は、3秒に1回までに抑える。読み上げ用の領域の文は、5秒後に消す。「通知を止める」を
  選ぶと、すでに出ている、他のmemberの変更・参加・退出の通知も消える（2026-12-16から、消えない。
  設定は、未読の印だけを止める。下の「2026-12-16に変えた画面」）。
- memberの端末の「表からのeventの更新」（event一覧のmenuの「アイテム更新」）を断った理由は、ほかの
  入口と同じ関数で出す。アプリの通知に出て、読み上げ用の領域へも入る（2026-12-14決定。実行計画9.3の
  No. 10）。

2026-12-16に変えた画面（利用者の決定。狭い画面で、headerの上の帯が場所を取るため）:

- 同期の状態の表示: headerの同期の帯（`SharingSyncStrip`）を無くし、状態によって変わるアイコンと、
  アイコンから開くパネルにした（`SharingSyncIndicator`）。出る条件は、変わらない（共有中のeventを、
  lockを持つtabで開いている間）。
- アイコンの形: 雲の中の記号が、状態で変わる。同期済み（check）、送信中・確認中（上向きの矢印）、
  接続待ち（斜めの線）、要確認・共有停止中（「！」）の4つである。色も変わるが、色だけでは区別
  しない（`SHR-UX-001`）。どの状態がどの形になるかは、`domain/syncState.ts`の`describeRoomSync`の
  分類による。「上限のため待機中」は接続待ちの形、「結果を確認中」「地図を送信中」「地図を受信中」
  「未送信あり」は送信中・確認中の形、「地図・回る順番を確認」は要確認の形になる。同期のsessionが
  そのroomを追っていない間は、接続待ちの形である。アイコンのbuttonの名前は「共有の状態：（状態の
  文）」で、注意と未読のお知らせがあるときは、それも入れる。
- アイコンの場所: 編集modeでは、headerの中の、event名の横の、地図の表示の切り替えの右。実行modeと
  focus modeでは、footerの空いている所。その場所が画面に無いときは、もう一方へ出る（footerが無いのは、
  地図の画面、品目が0件のとき、スマートフォンで選択のbarがfooterを覆っている間。headerが出ていれば、
  headerへ出る）。どちらも無いときは、左下の隅に、単独で出る。アイコンは、headerとfooterの空き
  （`features/app-shell/statusSlots.tsx`）へ自分で入り、自分の行を持たない。
- アイコンの印: 右上は、未読のお知らせ（他のmemberの変更・参加・退出のうち、パネルがまだ表示して
  いないもの）。左上は、注意（注意の通知が残っている間。パネルで1件ずつ閉じるまで消えない）。右下は、
  件数（要確認の件数。無ければ、serverが確認していない変更の件数。99を超えると「99+」）。未読の印は、
  パネルを開くと消える。既読かどうかは、tabが開いている間だけ覚える（別のeventへ移って戻っても、
  読んだお知らせに印は付かない）。保存はしない（通知そのものも、tabを閉じると残らない）。
- パネル: アイコンを押すと開く（dialog。名前は「共有の状態」）。帯にあったものを、すべて持つ。
  見出し（記号と「共有：（状態の文）」）、状態の説明、「再確認」（止まったroomでは「もう一度つなぐ」）、
  「要確認を開く」、止まったroomの「共有を開く」、serverを最後に確認した時刻、memberの一覧、前の
  接続で送れなかった変更の説明、地図と回る順番の状態、通知、未読の印の設定である。M5とM4bで帯に
  出していた文は、変えずにパネルへ出す。同期のsessionがそのroomを追っていないときは、理由と
  「共有を開く」を出す。狭い画面では画面の幅で、広い画面ではアイコンのある側に寄せて開く。Escape、
  「閉じる」、パネルの外を押すことで閉じる。
- パネルの場所: アイコンがheaderにあるときは、headerの中の、パネルのための空き（`statusSlots`の
  `headerPanel`。headerのすぐ下に付く、高さを持たない要素）へ描く。headerに付いているので、headerの
  上に別の行（「利用するマップ」の選択、保存先が複数あるという警告、errorの表示）があって、headerが
  画面のいちばん上に無い間も、headerのすぐ下に開き、headerとアイコンを覆わない。開いている間、
  headerは、表示設定のパネルを開いたときと同じ重なりの順へ上がる。アイコンがfooterにあるときと、
  隅に単独で出ているときは、画面に対して置く（footerのすぐ上、または隅のアイコンの上）。
- 通知: すべての通知を記録し（20件まで。同じ文は重ねない）、パネルの中に、新しい順で、
  「注意（N件）」と「お知らせ（N件）」の2つに分けて並べる。1件ずつ閉じられる。「お知らせをすべて
  閉じる」（お知らせが2件以上のとき）は、お知らせだけを閉じる。新しい2件だけを並べることと、
  「前の通知を表示」は、無くした。これらの通知は、アプリの通知（画面の上に数秒出る表示）には
  出さない。
- roomが止まったとき: eventを開いている間に、そのroomが「共有停止中」へ変わったときだけ、アプリの
  通知を1回出す（「共有が止まりました。共有の状態のアイコンを押すと、理由と、できることを確認
  できます。」）。画面を開いた時点で既に止まっていたroomでは、出さない。次の2つの停止でも、出さない
  （アイコンとパネルは、停止を表示する）。作ったばかりのroomが準備中のために止まり、準備が済むと
  自動でつなぎ直す停止（`room_initializing`）。この端末で「共有を終了する」「退出する」を押した
  ことによる停止。お知らせ、注意、要確認では、アプリの通知を出さない。
- 設定: 「通知を止める」は、「ほかの人の変更・参加・退出では、未読の印を付けない」に変えた。選んでも、
  通知は記録され、パネルに並ぶ。アイコンに未読の印が付かなくなるだけである。注意の印は、変わらない。
  保存の場所と形（5.2）、roomが変わっても、tabを開き直しても有効であること、保存できなかったときは
  そのtabを閉じるまで有効であることは、変わらない。欄は、いつもパネルの中にある。
- 「別のタブで共有中」「再読み込みが必要」の表示（`SharingStatus`。lockを持たないtabの、headerの
  通知枠）: 1行にした（「別のタブで共有中（編集できません）」または「再読み込みが必要（編集
  できません）」と、「詳細」のbutton）。説明は、「詳細」を押すと下に開く。最初は閉じている。
- 地図の画面の、回る順番を表示する人の切り替え: 10.7の「2026-12-16に変えたもの」のとおり。
- 読み上げ用の領域（`role="status"`、`aria-live`）は、上の3つ（アイコンとパネル、切り替えのbutton、
  `SharingStatus`）には置かない（利用者の決定。`AGENTS.md`の「共有の同期の表示には、読み上げ用の
  領域を置かない」）。buttonの名前（`aria-label`）、開閉の状態（`aria-expanded`）、パネルとdialogの
  名前は付ける。入口で断った理由の領域（`role="alert"`）など、ほかの読み上げ用の領域は、変えて
  いない。
- focus（`SHR-UX-006`）: パネルを開くと、focusはパネルへ移る。Escapeと「閉じる」で、focusは
  アイコンへ戻る。通知を閉じると、focusは、残っている通知の先頭の閉じるbuttonへ、無ければ
  「再確認」へ移る。要確認の最後の1件を決めて一覧が閉じると、focusは「再確認」へ移る。「再確認」を、
  確認の間も無効にしないことは、変わらない。
- 共有がOFFのbuildには、アイコン、パネル、切り替えのbuttonは入らない（4章）。headerとfooterの空きは
  入るが、空のままで、場所を取らない。

2026-12-17に足した画面（別の端末での復旧。`SHR-DEV-002`、`SHR-DEV-005`）:

- 取り込みの画面（`JoinRoomDialog`の、既にあるeventへ結び付ける選択の下）に、1文を出す。
  - hostの端末: 「結び付けると、そのイベントの表（スプレッドシート）の URL とシート名は、共有に
    保存されている内容に置き換わります。」
  - memberの端末: 「結び付けると、そのイベントのアイテムの URL と保護設定は、共有の内容に置き換わり
    ます。」
- 回る順番の質問（`components/RouteRestore.tsx`）: serverの自分のrouteと、端末のrouteが違う日が
  あるとき、同期の状態のパネル（地図の状態の下）と、roomの画面に出す。
  - 文: 「サーバーにあるあなたの回る順番（別の端末が送ったもの）と、この端末の回る順番が違います。
    日ごとに、どちらにするかを選んでください。選ぶまで、その日の回る順番は送りません。」。その下に、
    違う日ごとの行を出す（「（日）」の後に、少し離して「サーバー：N件／この端末：M件」。件数は、それぞれの実行列の
    アイテムの数）。
  - button: 日ごとの行に、「サーバーの並びにする」「この端末の並びのままにする」を置く（全体の
    groupの名前は「回る順番の選択」、日ごとのgroupの名前は「「（日）」の回る順番」）。1つの日への
    答えは、ほかの日を変えない。答えた日の行は消え、結果を「「（日）」：…」の1文で出す。keyboardの
    focusは、残っている日の最初のbuttonへ移り、残っていなければ結果の文へ移る。
  - 2026-12-25に改めた（利用者の指定）。それまでは、違う日が複数あっても、質問は1つで、答えは全部の
    日に効き、件数は出していなかった。
  - 質問が出ている間、同期のアイコンは「要確認」の形で、名前は「回る順番を選択」になる（競合などの
    要確認があるときは、そちらの名前が先に出る。質問は、パネルの中に出る）。
- roomの画面（`RoomDetail`）に、「自分の回る順番」の節を足した。「サーバーの回る順番を取り込む」の
  buttonと説明を置く。押せるのは、共有中で、同期が動いていて、routeを共有しているときである。
  結果は、buttonの下に1文で出す（「回る順番を戻しました。実行モードに切り替えると使えます。」
  「この端末の回る順番は、サーバーにあるものと同じです。」「サーバーに、取り込める回る順番は
  ありません。」「いまは、回る順番を取り込めません。サーバーとつながり、地図の受け取りが済んでから、
  もう一度試してください。」、または上の質問）。
- 操作の結果の文は、`role="status"`の段落で、操作の後にfocusを移す。同期の状態そのものの表示
  （アイコン、パネルの見出し）に読み上げ用の領域を置かないことは、変えていない。
- 確認なしで戻した場合（実行列が空の端末）は、アプリの通知とパネルのお知らせで知らせる。
- hostだけの文書（10.8）には、画面が無い。

2026-12-26に変えた画面（機能間の不整合の調査の3番と6番。決まりは5.1と11章）:

- 取り込みの画面（`JoinRoomDialog`）: 既にあるeventへ結び付ける候補に、終わったroomに結び付いた
  ままのeventも出す。その候補の下に、次の文を出す。「このイベントは、終わった共有に結び付いて
  います。結び付けると、終わった共有は、この端末の一覧から外れます。」
- 共有の画面（`SharingPanel`）の「イベントの共有を始める」の一覧: 終わったroomに結び付いたままの
  eventも出す。その行に、次の文を出す。「終わった共有に結び付いています。共有を始めると、終わった
  共有は、この端末の一覧から外れます。」続いているroomに結び付いているeventは、これまでどおり、
  一覧に出さない。
- 参加の後: 取り込み済みのroomへ参加し直したときは、取り込みの画面へは進まず、そのroomの同期を
  始め直す。同期の状態のアイコンは、「もう一度つなぐ」を押さなくても、「共有停止中」から変わる
  （違いが無ければ「同期済み」、止まっていた間の変更があれば「要確認」）。新しい文とbuttonは、
  足していない。
- eventのmenuの「共有」から開く画面は、変えていない。終わったroomに結び付いたままのeventでは、
  終わったroomの画面が開く。

## 14. error model

UIで分岐が必要なerrorは、message文字列ではなく安定codeで扱う。rulesによる拒否は原因を区別できない
形で届くため、clientが関連する文書を読んで原因を判定する。code、判定方法、retry可否、outbox状態は
[protocol](./sharing-feature-protocol.md) 8章に定義する。

M4までの実装（2026-12-14に照合）: SDKのerrorから安定codeへの対応は、`data/firebaseErrors.ts`にある。
端末の中だけのerror code（共有databaseを開けない、など）は、`domain/errors.ts`にある。protocol 8章の
表と違う扱いと、その決定は、protocol 8章の末尾と、実行計画9.3に書いた。

## 15. PWA、version、rollback

- clientとroomはprotocol versionを持つ。
- 非互換clientは通常mutationを送らず、updateまたはlocal fallbackを案内する。
- Firebaseの通信と招待URLは、Service Workerでcacheしない。
- Service Worker更新中の旧client／新client混在をbrowser試験する。
- rulesの変更は、直前のclientが安全に拒否されるか動き続けるかを確認してからdeployする。
- rollbackは、server gate OFF、送信停止、互換clientの再配備を先に行う。
- 共有databaseは既存databaseと別であり、既存databaseのversionに影響しない。
- 起動を止めた画面（`src/pwa/recovery/`）は、共有を有効にしたbuildでは、addressのfragmentが
  loginの戻り（`id_token`、`error`）または招待（`join`）のときに、fragmentを取り除く（2026-12-14の
  利用者の決定。M6）。この画面の後ろではappが動かないので、appがfragmentを取り除く処理
  （`data/sharingLaunch.ts`）が働かないためである。取り除いたloginと招待は、引き継がない。appが
  起動した後に、利用者がloginまたは招待をやり直す。共有を無効にしたbuildでは、addressを読まず、
  変えない。
  - 起動を止める部分は、共有moduleを読み込めない（`scripts/lib/outer-agent-contract.mjs`）。そのため、
    fragmentの見分け方（3つのparameterの名前）は、`src/pwa/recovery/launchFragment.ts`に別に書いて
    ある。`domain/inviteLink.ts`の`classifyLaunchFragment`と同じ結果になることを、
    `launchFragment.test.ts`で照合する。
  - 起動を止める部分のbuild（`scripts/build-pwa-recovery-agent.mjs`）へ、`VITE_SHARING_ENABLED`を
    定数として渡す（`vite.config.ts`と同じ規則。`"true"`のときだけ有効）。

## 16. privacyと診断

診断へ含めてよい候補:

- app version
- protocol version
- session状態
- 非秘密のroom ID短縮表現
- outbox状態別件数
- 最後に成功した同期時刻
- 安定error code

含めないもの:

- Auth token
- 招待URL、QR payload
- 管理用credential
- 商品名、remarks、URL、価格などの業務data
- nickname、uid、Google accountの情報

保持期間、削除処理、監視項目は[運用計画](./sharing-feature-operations.md)で確定する。

M6の実装（2026-12-14。利用者が、作ると決めた）:

- 共有の画面の一番下に「診断情報」の節がある。「診断情報を表示」を押したときに作り、文字として画面へ
  表示する。「診断情報をコピー」を押したときだけ、clipboardへ写す。appは、診断情報をどこへも送らず、
  保存もしない。
- 値を組み立てる関数は`domain/diagnostics.ts`、画面の部品は`components/SharingDiagnosticsSection.tsx`に
  ある。共有の部品を読み込めなかった画面と、共有用の保存領域を使えない画面にも、同じ節を出す。
- 出す値は、次のとおりである。上の「含めてよい候補」の範囲に収まる。
  - 作った時刻、appのbuild元のcommit（`VITE_APP_BUILD_ID`）、protocol version。
  - 共有の部品の状態、保存領域の状態、tabの役割、接続の状態、loginの状態（`signed-in`などの状態の
    名前だけ）。
  - roomごとに、room IDの先頭6文字、役割（`host`／`member`）、結び付けの状態、同期の状態
    （`live`など）、停止の理由の安定code、未確定・結果不明・送らない記録の件数、「要確認」の種類別の
    件数、最後にserverが確定した時刻、無料枠の待ちの次の時刻、地図の問題の件数、routeの問題の有無、
    端末に保存中の変更（outbox）の状態別の件数と、最も古いものの時刻。
- 出さないもの: uid、nickname、event名、itemのIDと内容、operation ID、room IDの全体、招待、token。
  地図とrouteの問題は、文面にevent名や地図名が入ることがあるので、件数と有無だけを出す。
- room IDの先頭6文字は、同じ端末の中のroomを見分けるためのものである。room IDは秘密ではなく
  （roomへ入るには、memberであることが要る）、先頭6文字からroomを開くことはできない。
- 受け渡し（2026-12-18に足した。実行計画11.16）: roomごとに、受け渡しの一覧の出どころ（`live`＝
  serverから受け取ったもの、`kept`＝端末の控え）、自分宛ての申し出の件数、自分が出した申し出の件数、
  受託アイテムの件数と、このtabで断られた受け渡しの操作の回数を、codeごとに出す
  （`handoff_already_settled`と`handoff_target_gone`。`SHR-DEC-064`。回数は、tabを開いている間の
  もので、保存しない）。受け渡しを扱っていないroomは、「-」と出す。相手、item、申し出のIDは、出さない。
- 試験: `domain/diagnostics.test.ts`（`A-NFR-005`。出す値と、上の「出さないもの」が出力に無いこと）、
  `SharingPanel.integration.test.tsx`（表示、コピー、コピーできないときの表示、保存領域を使えない
  画面）。

### 16.1 privacy表示の文面

状態: 確定（2026-12-10。利用者が案のとおりで確定とした）。同じ日の実機確認の結果を受けて、mail addressと
名前の記述を改めた（下の「実機確認の結果で改めた箇所」）。画面の部品と配置はM3で作った。文面は
`components/privacyTexts.ts`に置き、人数と期限の数字は設定の値から表示する。

- 文面は、画面の他の表示に合わせて、アプリの言葉（イベント、アイテム、マップ、ホール）で書く。
  初めは「品目」と書いていた。2026-12-18に、共有の画面の文を、すべて「アイテム」にそろえた
  （`SHR-DEC-098`）。下の文面は、そろえた後のものである。
- 人数と期限の数字は、文面へ固定せず、設定の値（`SHR-DEC-001`、`SHR-DEC-003`）から表示する。下の文面の
  数字は、今の決定の値である。
- 「運用者」は、Firebase projectを管理する人を指す。

loginの前（共有の入口。`SHR-UX-009`、`SHR-FLG-004`）:

> 共有を使うには、Google アカウントでのログインが必要です。
>
> - ログインすると、認証のために、Google アカウントを識別する番号だけがサーバー（Google の Firebase）へ
>   保存されます。メールアドレスと名前は保存されません。
> - 識別する番号は、他の参加者の画面には表示されません。運用者は、管理画面で見ることができます。
> - 共有を使わない場合、ログインは要りません。

共有を始める前（host。`SHR-ROOM-002`、`SHR-DATA-001`、`SHR-MAP-009`）:

> 共有を始める前に、確認してください。
>
> - 共有されるもの: このイベントのすべてのアイテムの、サークル名、参加日、ブロック、番号、タイトル、数量、
>   優先度、購入状態（買えた数を含む）、価格、備考、URL、保護設定、追加した方法（表から取り込んだか、
>   アプリで追加したか）、表の行と照合するための値（短い符号で、表の内容そのものではありません）。
>   マップとホールの設定。
> - 共有されないもの: この端末だけの表示の設定。
> - 参加者は全員、購入状態、価格、備考を書き換えられます。参加者は、アイテムを 1 件ずつ追加でき
>   （1 人 50 件まで）、自分が追加したアイテムの内容（URL と保護設定を含む）の変更と削除ができます。
>   それ以外の、まとめての追加、ほかの人が追加したアイテムの削除と内容（URL と保護設定を含む）の変更が
>   できるのは、次の場合を除いて、共有を始めたあなただけです。保護設定が「保護なし」のアイテムは、誰かが
>   購入を記録すると、自動で「削除のみ許可」になります。
> - 受け渡しや引き継ぎでアイテムを受け取った参加者は、持っている間、そのアイテムの内容を変更できます
>   （参加日、保護設定、削除を除く）。
> - アイテムには、追加した人を区別する値が残ります。誰が追加したかは、参加者全員に、ニックネームで表示
>   されます。
> - このイベントを表（スプレッドシート）から作った場合は、表の URL、シート名、最後に取り込んだ日時も、
>   サーバーに保存されます。あなたが別の端末で「アイテム更新」を続けるためのもので、他の参加者には
>   見えません。運用者は、管理画面で見ることができます。
> - 参加者それぞれの回る順番（実行列の並びと、ホールを回る順番）は、他の参加者から見えます。
> - 実行リストに入れたアイテムは、同じルームのメンバーの画面に印として表示されます。
> - アイテムの受け渡しの申し出（誰が、どのアイテムを、誰へ渡そうとしているか、誰から引き受けようとしているか）は、
>   参加者全員に見えます。
> - 招待の URL または QR コードを受け取った人は、誰でも参加できます（あなたを含めて 5 人まで）。
>   信頼できる相手にだけ渡してください。漏れたときは、招待を作り直すと、古い招待は使えなくなります。
> - マップは参加者の端末へ配られ、退出や共有の終了の後も、その端末に残ります。
> - 備考とニックネームには、本名や連絡先など、個人を特定できる内容を書かないでください。
> - 共有の内容は、サーバーに保存されます。期限（72 時間）を過ぎると読み書きできなくなり、あなたが共有を
>   終了すると削除されます。終了しないまま期限が切れた共有は、運用者が後日まとめて削除します。
> - 運用者は、管理画面で、共有の内容とニックネームを見ることができます。メールアドレスと名前は、
>   サーバーに保存されないので、運用者にも見えません。
> - 通信が切れている間や、サーバーが止まっている間は、変更が他の参加者へ届かないことがあります。
>   この端末の買い物リストは、そのまま使えます。

参加する前（member。`SHR-JOIN-004`、`SHR-JOIN-005`）:

> 参加する前に、確認してください。
>
> - ニックネームは、この共有の参加者全員に表示されます。本名など、個人を特定できる名前は避けて
>   ください。
> - あなたが変えた購入状態、価格、備考は、参加者全員に届きます。誰が変えたかは、ニックネームで表示
>   されます。
> - あなたは、アイテムを 1 件ずつ追加できます（50 件まで）。追加したアイテムは、参加者全員に届き、あなたが
>   退出した後も共有に残ります。自分が追加したアイテムは、内容（URL と保護設定を含む）の変更と削除が
>   できます。
> - 受け渡しや引き継ぎでアイテムを受け取った参加者は、持っている間、そのアイテムの内容を変更できます
>   （参加日、保護設定、削除を除く）。
> - アイテムには、追加した人を区別する値が残ります。誰が追加したかは、参加者全員に、ニックネームで表示
>   されます。
> - あなたの回る順番（実行列の並びと、ホールを回る順番）は、他の参加者から見えます。
> - 実行リストに入れたアイテムは、同じルームのメンバーの画面に印として表示されます。
> - アイテムの受け渡しの申し出（誰が、どのアイテムを、誰へ渡そうとしているか、誰から引き受けようとしているか）は、
>   参加者全員に見えます。
> - 共有のアイテム（URL と保護設定を含む）とマップが、この端末に取り込まれます。退出した後も、この端末に
>   残ります。
> - Google アカウントのメールアドレスと名前は、サーバーに保存されず、他の参加者にも運用者にも
>   見えません。運用者は、管理画面で、共有の内容とニックネームを見ることができます。
> - 共有の内容は、サーバーに保存されます。期限を過ぎるか、共有を始めた人が終了すると、使えなく
>   なります。
> - 通信が切れている間や、サーバーが止まっている間は、変更が他の参加者へ届かないことがあります。
>   この端末の買い物リストは、そのまま使えます。

[要件](./sharing-feature-requirements.md) 5章が求める6項目との対応:

| 求められている内容                                         | 文面                       |
| ---------------------------------------------------------- | -------------------------- |
| nicknameに個人を特定できる文字列を入力しない案内           | 共有を始める前、参加する前 |
| 共有される商品名、価格、数量、remarks、URL、保護設定の確認 | 共有を始める前             |
| 表のURL、sheet名、取り込み日時の保存と、見える範囲         | 共有を始める前             |
| 招待URL／QRを受け取った人が参加できること                  | 共有を始める前             |
| Google accountの情報がFirebaseの認証に保存されること       | loginの前、参加する前      |
| 通信断やserver停止時に共有が完全でない可能性               | 共有を始める前、参加する前 |
| serverに保存する情報、保持期間、削除の契機                 | 共有を始める前、参加する前 |

文面に入れていないもの:

- 同じroomのmemberには、互いのFirebase user ID（意味を持たない文字列）が技術的には見える（要件5章の
  残余risk）。画面には表示しないので、文面には入れていない。
- 期限切れの共有を運用者が削除する頻度（月1回。`SHR-DEC-008`）は、運用の都合で変わりうるので、
  「後日まとめて」と書いている。

2026-12-17に足した箇所:

- 「実行リストに入れたアイテムは、同じルームのメンバーの画面に印として表示されます。」を、共有を
  始める前と、参加する前の文面へ足した（他のmemberの実行列の印。`SHR-DEC-034`。文は、
  [別紙](./sharing-feature-member-marks-proposal-20261214.md) 6.4で決めたもの）。回る順番が他の
  参加者から見えることは、前から書いてある。足した文は、それが印としても出ることを言う。
- 別の端末での復旧（`sharing-fs-v2`。`SHR-DEV-001`〜`004`。利用者が2026-12-17に、案を作って実装する
  ことを決めた。文面そのものの確認は、実装の報告で求める）:
  - 共有を始める前: 「共有されるもの」へ、URL、保護設定、追加した方法、表の行と照合するための値を
    足した。「共有されないもの」から、品目のURLを外した。書き換えられる範囲の文へ、URLと保護設定が
    hostだけのものであることと、購入の記録で保護設定が自動で上がることを足した。表から作った
    eventの、表のURL、シート名、最後に取り込んだ日時についての1項目を足した。
  - 参加する前: 取り込まれる品目に、URLと保護設定が含まれることを足した。
  - 取り込みの画面（既にあるeventへ結び付ける前）に、置き換わる値を示す1文を足した（13章の
    「2026-12-17に足した画面」）。この文は、privacyの文面ではなく、操作の結果の案内である。

`sharing-fs-v3`で足す箇所（2026-12-17決定）。下の1つ目と2つ目は、実行計画11.3の段3で、上の文面と
`components/privacyTexts.ts`へ入れた（2026-12-17。実行計画11.10。文は、実装した者の案を、利用者が
確かめ、そのまま確定した。実行計画11.12）。3つ目（受け渡し）は、段6で、上の文面と
`components/privacyTexts.ts`（`HANDOFF_PRIVACY`）へ入れた（2026-12-18。実行計画11.16。文は、実装した
者の案を、同じ日に、利用者が確かめて確定した。`SHR-DEC-100`、実行計画11.21）:

- 追加した品目に、追加した人を区別する値が残ること（`SHR-ADD-003`。要件5章）。共有を始める前と、
  参加する前の文面へ、同じ1文を足した（誰が追加したかが、ニックネームで全員に表示されることも、
  同じ文に書いた。`SHR-ADD-009`）。
- 共有を始める前の文面の「品目の追加、削除、内容（URL と保護設定を含む）の変更ができるのは、共有を
  始めたあなただけです。」は、事実と合わなくなるので、改めた（参加者も品目を1件ずつ追加でき、自分が
  追加した品目を変更・削除できる。`SHR-ADD-001`、`SHR-ADD-004`）。参加する前の文面にも、追加できる
  ことと、追加した品目が参加者全員に届き、退出の後も残ること（`SHR-ADD-010`）を足した。追加した人は、
  自分の品目のURLと保護設定も変えられる（`SHR-DEC-057`）ので、「URL と保護設定を含む」は、host、
  または追加した人ができることとして書いた。件数（50）は、文に直接書かず、`SHARING_LIMITS`の値から
  入れる。
- 受け渡しの申し出（誰が、誰へ、どの品目を）が、同じroomの参加者全員に見えることを、共有を始める
  前と、参加する前の文面へ足した（`SHR-DEC-061`。2026-12-17、利用者の決定）。回る順番と、実行リストの
  印が見えることを書いた箇所の次へ、同じ1文を足した（「アイテムの受け渡しの申し出（誰が、どの
  アイテムを、誰へ渡そうとしているか、誰から引き受けようとしているか）は、参加者全員に見えます。」）。
  この文は、初め「品目の…」と書いていたが、2026-12-18に、受け渡しの文を「アイテム」と書くと決まり
  （`SHR-DEC-096`）、前の行の「実行リストに入れたアイテムは…」（`SHR-DEC-034`で決まった文）と同じ
  書き方に直した。同じ日に、共有の、ほかの文面の「品目」も、「アイテム」にそろえた（`SHR-DEC-098`）。

`sharing-fs-v4`で足す箇所（2026-12-23決定。同じ日に、案の文のまま実装した。`components/privacyTexts.ts`の
`TAKEOVER_PRIVACY`と`PAUSE_BY_OTHERS_PRIVACY`。共有を始める前と、参加する前の文面の、受け渡しの申し出の
文の次に、この順で並ぶ。2つ目の文の「中断」は、『』ではなく「」で囲んだ。段0〜段8の割り振りから漏れて
いて、画面の文を一覧にするときに気付いて足した。2つの文は、同じ日に、利用者が確かめて確定した。
`SHR-DEC-204`。文の一覧は、`docs/sharing-feature-route-takeover-texts-20261223.md`）:

- 中断の印（誰が、誰に、どの日に付けたか）と、引き継ぎの記録（誰が、誰の、どのアイテムを引き継いだか）が、
  同じroomの参加者全員に見えることを、共有を始める前と、参加する前の文面へ足す。受け渡しの申し出の文の
  次へ、同じ1文を足す（「巡回を中断した参加者の印（誰が、誰に、どの日に付けたか）と、その人の残りを誰が
  引き継いだかは、参加者全員に見えます。」。2026-12-23、利用者が確定した。初めの案は、「巡回を中断した
  メンバーの印（誰が、誰に付けたか）と、…」だった。共有の画面の文なので「参加者」と書き、印が日ごとで
  あることを足した。付けた時刻が見えることは、書かない）。
- ほかの参加者が、自分に中断の印を付けられること、印が付いている間は、自分の実行リストの残りを、ほかの
  参加者が、自分の返事なしで引き継げることを、参加する前と、共有を始める前の文面へ足す（「ほかの
  参加者は、あなたを「中断」にできます。その間、あなたの実行リストの残りを、ほかの参加者が引き継げます。
  あなたは、いつでも「中断」を外せます。」。2026-12-23、利用者が、案のまま確定した）。

`sharing-fs-v4`で足す箇所（その2。2026-12-24。`SHR-DEC-262`、`264`〜`267`。案の文を、上の文面と
`components/privacyTexts.ts`（`HOLDER_EDIT_PRIVACY`）へ入れた。同じ日に、利用者が確かめ、足した文を
短くして、確定した。`SHR-DEC-269`）:

- 受け取った人（受け渡しで受け取った人、引き継いだ人）が、持っている間、そのitemの内容を変えられる
  ことを、共有を始める前と、参加する前の文面へ足した。追加した人を区別する値の文の前へ、同じ1文を足した
  （「受け渡しや引き継ぎでアイテムを受け取った参加者は、持っている間、そのアイテムの内容を変更
  できます（参加日、保護設定、削除を除く）。」。初めの案は、「アイテムを受け取った参加者（受け渡しで
  受け取った人、引き継いだ人）は、持っている間、そのアイテムの内容（URL を含む）を変更できます。
  参加日と保護設定の変更、削除はできません。」だった。URLが内容に含まれることは、書かなくなった）。
- 共有を始める前の文面の「…の変更ができるのは、共有を始めたあなただけです。」は、事実と合わなくなる
  ので、「…次の場合を除いて、共有を始めたあなただけです。」に改めた（利用者が、案のまま確定した）。
- 中断の印を付けて引き継げば、どの参加者も、その人の実行リストのitemの内容を変えられる（`SHR-DEC-264`）
  ことは、上の2つの文（「ほかの参加者は、あなたを「中断」にできます。…」と、足した文）を合わせると
  読み取れるが、1つの文としては、書いていない。

実機確認の結果で改めた箇所（2026-12-10）:

- Googleへ求める情報を本人の識別だけ（`openid`）にでき、Firebaseの認証にmail addressと氏名が
  保存されないことを確かめた（7.1）。確定のときに決めてあったとおり、loginの前と参加する前の文面から
  mail addressと名前の記述を外し、「識別する番号だけが保存されます」に改めた。
- 共有を始める前の文面にあった「運用者はログインしたアカウントのメールアドレスを見ることができます」も、
  事実と合わなくなったので、同じ形に改めた（確定のときには挙げていなかった箇所である）。
- Firebase consoleのuserの一覧にもmail addressが出ないことを、利用者が確認した（7.1）。「運用者にも
  見えません」という記述は、この確認に基づく。

## 17. 性能

- 買い物操作の反応（操作から表示まで）の中で、送信、outbox保存、listenerの処理を待たない。
- 受信した変更の反映は、利用者の操作と同じcoordinatorを通るため、操作と重なると待ちが生じうる。
  まとめて反映する間隔と1回の件数を、実測で決める。
- 共有OFFと共有中のそれぞれで、既存の性能試験（`AGENTS.md`の基準）を満たすことを確認する。
  測定するまでは性能未確認とする。
- 実行列の並べ替えと列の間の移動は、性能試験の対象（`range`、`drag`、`transfer`）である。routeの
  送信の印を付ける処理を、その反応の中へ入れない。
- 地図の圧縮、展開、hashの計算、検査はworkerで行う。地図1枚の反映は、既存の地図の保存と同じく
  record全体の書き込みになる。反映にかかる時間を実測する。

M4で既存の経路へ足した処理（2026-12-12。共有がOFFのbuildの性能は、2026-12-13に各5回で測って
合格した。共有がONのbuildと、共有中の性能は未確認。実行計画5.5）:

- 確定した変更を反映する口で、関数を1回呼ぶ（共有がOFFのbuildと、同期のsessionがないときは、何も
  しない関数である）。同期のsessionがあるときも、参照を控えて戻るだけで、差分の取り出しは、反応の
  外で行う。
- 保存の依頼ごとに、検査の対象のevent（共有中で、このtabが担当しているもの）の集合を1回読む。
  対象のeventへの変更だけ、変更前の品目を写し取り（`structuredClone`）、計画の後で比べる。共有して
  いないeventと、共有がOFFのbuildでは、写し取らない。
- 買い物listの行（`ShoppingItemCard`）へ、「誰が」の印を足した。行は、同期の状態を読まない。印の
  部品が自分で読むので、同期の状態が変わっても、行は描き直さない。共有がONのbuildで、eventを共有して
  いないとき: 行ごとに、contextの値を1回読む（何も描かず、購読もしない）。共有中: 行ごとに、同期の
  状態の購読が1つ増える。状態が変わるたびに、行の数だけ、Mapからの読み取りが走る。印を描き直すのは、
  そのitemの印が変わったときだけである。
- 受信した変更の反映は、まとめる間隔を設けていない。listenerの1回の配信を、1回の依頼で反映する。
- 入力の規則（10.3）を、買い物listの行と、品目を入力する画面が読む。共有がOFFのbuildでは、
  contextを読まず、入口の表示（数量の表示、理由の注記）もbuildに入らない（buildの定数で分ける）。
  規則の文（上限の理由）は、保存の時点の検査の文と同じく、buildに入るが、呼ばれない。共有がONの
  buildでは、行ごとに、contextの値を1回
  読む。規則は、役割ごとに同じobjectで、application shellは、役割が変わったときだけ新しい値を
  渡す。同期の状態が変わっても、規則は変わらないので、行は描き直さない。行の備考の入力では、
  1回の入力ごとに、文字数を上限と比べる。限数の入力のdialogは、行ごとに常にあるので、規則を読む
  処理を、開いているときだけ描く部品（購入予定量の欄）へ置いた。

他のmemberの実行列の印とfilterで既存の経路へ足した処理（2026-12-17。性能は測っていない。性能
未確認）:

- 買い物listの行へ、印の部品をもう1つ足した。「誰が」の印と同じく、行は同期の状態を読まず、部品が
  自分で読む。共有中は、行ごとに、同期の状態の購読がもう1つ増える。印を描き直すのは、そのitemの
  印が変わったときだけである。
- 候補列の計算（`candidate`、`blocks`、`movePlan`）と、移動の計算が、隠すitem IDの集合を1つ
  受け取る。共有していないevent、filterを切っている間は、同じ参照の空の集合で、計算の結果は
  作り直さない。filterを掛けている間は、候補のitemごとに、集合の検索が1回増える。
- dragの作業領域へ、dragの始まりと終わりを1回ずつ伝える部品を足した（filterの反映を待つため）。
- 地図は、印があるときだけ、cellごとの印の対応表を作り、cellの状態の後に、印のあるcellの数だけ
  描く。印がないeventでは、対応表は空で、描く処理は走らない。印が変わると、地図を1回描き直す。
- 印の変更は、受け取ってから最大1秒まとめて、画面へ1回で伝える。

memberによるitemの追加と、受け渡し（`sharing-fs-v3`。2026-12-17決定）で、既存の経路に触れる
箇所（19章。追加は、画面まで実装した。受け渡しは、未実装で、見込みである）。性能の手動測定は、行わないと決めた（`SHR-DEC-056`）。実装の記録には
「性能未確認」と書き、通常の検査の通過を、性能の合格に読み替えない。

- 共有していないeventと、共有がOFFのbuildでは、新しい入力を「同じ参照の空の値」で渡し、計算の結果を
  作り直さない（印とfilterと同じやり方）。
- 入力の規則（10.3）: 追加の理由を、同期の状態と件数から決める。内容の変更と削除は、itemごとに
  判定する口を足す。行は、自分のitemの分だけを購読し、規則のobjectを、追加のたびに作り直さない。
- 買い物listの行へ、申し出中の印と、引継ぎ中の残りの数の印が加わる。「誰が」の印と同じく、行は
  同期の状態を読まず、部品が自分で読む。
- 引継ぎ中のitemを「残り」として扱う変更（19.7）は、買い物の操作の中心の計算
  （`utils/executionVisitIndex.ts`、`features/space-navigation/domain/statusSegments.ts`）に触れる。
  測らないことで残るriskを、実装の記録に書く。
- 位置を決める画面のdragは、性能試験群（`range`、`drag`、`transfer`）が測る画面と操作ではない。
  それらが測る画面と操作は、変えない。

## 18. 主要な採用判断

| 判断                                                               | 採用理由                                                                                                                      | 再検討条件                                                          |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| local stateとserver replicaを分離                                  | 既存local機能とoffline dataを守るため                                                                                         | 共有専用appへ全面移行する場合                                       |
| Firebase、rulesだけ（2026-12-10決定）                              | 無料planで運用し、server側programを持たないため                                                                               | 回数制限や短い合言葉が必要になった場合                              |
| 全員Google login（2026-12-10決定）                                 | 端末を替えてもroomへ戻れ、作成者を制限できるため                                                                              | loginなしの参加が必要になった場合                                   |
| listenerの確定snapshotだけを反映                                   | cacheや未確定の値を正本にしないため                                                                                           | ―                                                                   |
| 自前のoutbox                                                       | SDKのoffline queueでは結果不明と拒否を扱えないため                                                                            | SDKが同等の保証を提供する場合                                       |
| receiptと履歴を持たない                                            | rulesの参照回数の上限と無料枠の中に収めるため                                                                                 | 実測で余裕があり、履歴が必要になった場合                            |
| 共有dataを別databaseへ分離                                         | 既存databaseのversionと保存処理に影響させないため                                                                             | ―                                                                   |
| room linkを共有databaseで持つ（2026-12-10決定）                    | 既存のevent data、XLSX、backupの形式を変えないため                                                                            | event store全体をID keyへ移行する場合                               |
| loginはappが自分で行い、結果をFirebaseへ渡す（2026-12-10決定）     | CSPの`script-src`を緩めず、補助pageのiframeも使わないため                                                                     | 実機で動かない場合                                                  |
| 既存item IDをそのまま使う                                          | 破壊的なID一括変換を避けるため                                                                                                | 全import形式と参照を安全にmigrationできる場合                       |
| offline operationを限定                                            | 誤再送と構造競合を抑えるため                                                                                                  | 利用実績と追加競合設計が揃った場合                                  |
| assignment等を対象外                                               | 現行の`assignedTo`が安定member IDではないため                                                                                 | member identityと権限設計を別途追加した場合                         |
| 実行列のitemの受け渡しは後の版（2026-12-10決定）                   | 最初の版は、routeを本人だけが書く形にして競合を作らないため。受け渡しは、申し出の文書を足せば、この形を保ったまま追加できる   | 後の版の設計を始めるとき（2026-12-17に、下の2行の形で作ると決めた） |
| 受け渡しは、申し出の文書で表し、持ち主を持たない（2026-12-17決定） | routeを書けるのは本人だけ、印は鍵ではない、という形を保つため。相手が応じなくても、買い逃しを作らない（重複の印のままになる） | ―                                                                   |
| memberの追加の件数は、member文書のIDの一覧で守る（2026-12-17決定） | rulesは文書数を数えられず、数だけのfieldでは、1回の書込の複数の作成を防げないため。room文書に持つと、全員の書込がぶつかる     | ―                                                                   |
| 2つの機能を`sharing-fs-v3`の1つにまとめる（2026-12-17決定）        | productionの切り替え（roomを終了してもらう作業）を、1回で済ませるため                                                         | ―                                                                   |
| 他のmemberの実行列の印は後の版、排他にしない（2026-12-14決定）     | 印はrouteから各端末が求められ、文書もrulesも増えないため。排他は、通信が切れる会場で買い逃しを作るため                        | 印だけでは重複を防げないと分かった場合                              |
| 地図を圧縮してFirestoreの文書へ置く（2026-12-10決定）              | file置き場（Cloud Storage）が無料planで使えず、圧縮後の地図は1文書に収まる大きさのため                                        | 地図が上限を超えることが多い場合                                    |
| routeはmemberごと、本人だけが変更（2026-12-10決定）                | 実行列の今の動作を変えず、同時編集の競合を作らないため                                                                        | 全員で1本を共同編集する必要が出た場合                               |
| routeの線を送らない                                                | 同じ地図と同じ順番から、各端末が同じ線を計算できるため                                                                        | 計算の方法が端末ごとに変わる場合                                    |

## 19. memberによるitemの追加と、実行列のitemの受け渡し（`sharing-fs-v3`）

2026-12-17決定。rules（実行計画11章の段1）、追加のclientの土台（段2。19.2の「段2で作ったもの」と
「段2の続きで作ったもの」）、追加の画面（段3。19.2の「段3で作ったもの」）、受け渡しの同期の土台
（段4。19.3の「段4で作ったもの」）、端末の実行列を変える口（段5。19.3の「段5で作ったもの」）を
作った。受け渡しの画面は、申し出る・応じる画面（段6。19.4の「段6で作ったもの」）、位置を決める画面と
受託アイテムの表示（段7。19.5、19.6の「段7で作ったもの」）まで作った。限数の引継ぎ（19.7）は、
**未実装**である。要件は4.14
（`SHR-ADD-001`〜`012`）と4.15（`SHR-HAND-001`〜`018`）、決定は
`SHR-DEC-042`〜`064`、server契約は[protocol](./sharing-feature-protocol.md) 3.3、3.5、3.13、4.5、5.5、
5.7、5.11にある。決定の経緯、現状の調べ（fileの場所と行番号）、段取りは、
[実装計画](./sharing-feature-member-add-and-handoff-plan-20261217.md)（以下「計画書」）にある。

この章の内容は、sourceと文書を読んで決めたもので、appを動かして確かめたものは無い（19.10）。fileの
名前は、commit `8ce3149`のものである。新しいfileの名前は、案である。

### 19.1 方針

既存の機能を損なわないために、次を守る。

1. 共有していないeventと、共有を無効にしたbuildでは、何も変えない。新しい入力は、共有していない
   場合に「同じ参照の空の値」になる形で渡す（印とfilterと同じやり方。10.7）。
2. hostの端末の今の動きを変えない。変えるのは、memberの端末で断っていた操作の一部を通すことと、
   新しい画面を足すことである。
3. routeを書けるのは本人だけ、という形を保つ。受け渡しは、相手の実行列を書き換えない。
4. 印は鍵ではない、という決定（`SHR-DEC-035`）を保つ。受け渡しは、持ち主の移し替えではなく、
   「2人の実行列を、合意のうえで、それぞれが直す」操作にする。
5. 購入の記録の同期（operation ID、`rowVersion`、競合、outbox）の仕組みを変えない。
6. server契約の変更は、protocol versionで区別し、1回の切り替えにまとめる（`SHR-DEC-042`）。
7. 端末の実行列を外から変える処理は、利用者の操作（drag、範囲選択、dialog）の途中では行わない。
8. 性能は、測るまで「性能未確認」とする。通常の検査の通過を、性能の合格に読み替えない。

### 19.2 memberによるitemの追加（client）

今の動き（`sharing-fs-v2`まで。10.3）: memberの端末では、追加の入口が、画面を開かずに理由を出す。
保存の時点の検査（`domain/itemChangeGuard.ts`）は、memberの追加・削除・内容の変更を断り、1件でも
断ると、その保存の全部を捨てる。同期（`data/sharingSync.ts`）は、memberの端末では、購入の記録以外の
変更を送らず、serverの内容へ戻す。入力の規則（`domain/itemEntryRules.ts`）は、役割ごとに固定の
objectを1つ返し、itemごとの判定を持たない。

変える点:

- 作成者の値: serverのitem（`domain/sharedItem.ts`）と、端末の控え（`types.ts`の`ReplicaRecord`）に、
  追加した人（`createdByUid`）を持つ。端末のitem（`ShoppingItem`）、XLSX、backupの形は、変えない
  （`SHR-ADD-002`）。
- 保存の時点の検査（`domain/itemChangeGuard.ts`）: 判定に、「このitemは自分が追加したものか」を渡す。
  memberの端末では、追加（1回の保存で1件まで）と、自分のitemの内容の変更・削除を通す。自分のitem
  では、URLと保護設定の変更も通す（`SHR-DEC-057`。自分のitemに限り、hostと同じ範囲）。それ以外は、
  今までどおり断る。退出して参加し直した人も、前に自分が追加したitemを、自分のitemとして扱う
  （`SHR-DEC-058`。判定は、`createdByUid`が自分の`uid`かどうかだけである）。1件でも断ると保存の
  全部を捨てる動きは、変えない。memberの追加を1回の保存で1件までにして、同じ保存に入った別の
  変更の巻き添えを作らない。
- 入力の規則（`app/ports/ItemEntryRulesPort.ts`、`domain/itemEntryRules.ts`）: 追加の理由を、同期の
  状態と件数から決める。内容の変更と削除は、itemごとに判定できる口を足す。行は、自分のitemの分だけを
  購読する（印と同じやり方）。規則のobjectを、追加のたびに作り直さない（17章）。
- 同期（`data/sharingSync.ts`の、端末の変更から操作を作る処理）: memberの端末でも、`create`と、自分の
  itemの`content`、`delete`を送る。件数の検査と、つながっていない間の扱い（「要確認」の種類
  `offline`）は、hostの枝と同じにする（`SHR-ADD-006`、`SHR-ADD-007`）。
- serverとの境界（`data/firebaseSharingApi.ts`、`data/sharingServerApi.ts`）: memberのitemの作成の
  transactionに、member文書の`addedItemIds`への追加を入れる（protocol 5.5）。試験用の作り物のserver
  （`src/test/sharingFakeServer.ts`）にも、同じ決まりを入れる。
- 画面:
  - 4つの入口（listの「＋」、focus mode、地図のpopup、追加の画面の1件追加。`ShoppingList.tsx`、
    `FocusMode.tsx`、`map/CellItemsPopup.tsx`、`ImportScreen.tsx`）を、memberの端末でも開く。
  - 追加の画面は、memberの端末では、1件追加だけを出す。貼り付け、CSV、表のURLでのまとめての追加は、
    出さない（`SHR-ADD-001`）。
  - 参加日は、そのeventに既にある日だけを選べる（`SHR-ADD-002`）。
  - 断る文（今の`MEMBER_ADD_REASON`など）を、理由（まとめての追加はhostだけ、50件に達した、roomが
    600件に達した）に合わせて分ける（`SHR-ADD-008`）。
  - 品目の編集dialogに、「追加した人」を1行出す。行の印は増やさない（`SHR-ADD-009`）。
  - 作成のdialogとroomの画面には、設定を足さない（許可の設定を持たないため）。
- お知らせは、今ある文（「Aさんが品目を追加しました」）を使う。
- privacyの文面（16.1の「`sharing-fs-v3`で足す箇所」）。

場合ごとの扱い:

| 場合                                                    | 扱い                                                                                                      |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 追加が拒否された（50件の枠を超えた、など）              | 今の拒否と同じ。端末のitemを消し、「要確認」（送れなかった変更）として示す                                |
| 追加した人が退出した、removeされた                      | itemは残る。その間に変更・削除できるのは、hostだけになる。参加し直せば、追加した人も、またできる          |
| 追加した人が、自分のitemの保護設定を下げた              | 通す（`SHR-DEC-057`）。そのitemは、hostの表からの「アイテム更新」の対象になる（今の規則のまま）           |
| hostが表から「アイテム更新」を行った                    | 追加されたitemは「完全保護」なので、消えず、上書きされない（今の規則のまま）                              |
| 追加したitemの場所が、地図に無い                        | 今と同じ。listには出て、地図には出ない。hallへの手動の割り当ては、hostだけができる（`SHR-DEC-030`のまま） |
| focus modeで「購入済」として追加した                    | 作成の書込が、購入の記録も運ぶ。「誰が」の印は、追加した人になる（hostの追加では付けない。`SHR-DEC-068`） |
| 追加した人が、自分のitemを削除した                      | tombstoneとして全員へ届く。ほかのmemberの実行列とrouteからは、今の受信の処理が外す                        |
| 既にあるeventをroomへ結び付けた端末に、余分なitemがある | 今と同じ（memberの端末では、送れない）。必要なitemは、結び付けた後に、1件ずつ追加する                     |
| `sharing-fs-v2`以前のclient                             | 追わない（protocol versionの不一致で止まり、appの更新を求める。今ある仕組み）                             |

段2で作ったもの（2026-12-17。実行計画11.8。段2では、画面は作らず、memberの端末の入口は、閉じた
ままにした。入口は、段3で開けた。下の「段3で作ったもの」）:

- 版: `domain/roomDocuments.ts`の`SHARING_PROTOCOL_VERSION`を`sharing-fs-v3`にした。member文書
  （`MemberDocument`）は`addedItemIds`を持ち、作成と参加で、空の一覧を書く。
- 作成者の値: serverのitem（`ServerItemRecord`）と端末の控え（`ReplicaRecord`）に`createdByUid`を
  持つ。`sharing-fs-v2`のときに保存した控え（fieldが無い）は、`null`（誰が追加したか分からない）と
  読む。その後、serverから届いた値で埋まる。hostが登録するitemは、hostの`uid`になる。
- 同期の状態（`domain/syncState.ts`の`RoomSyncView`）に、memberの端末でだけ、2つの値を足した。
  hostの端末と、共有していないeventでは、どちらも無い。
  - `ownItemIds`: 自分が追加したitemのIDの集合。serverが`createdByUid`を自分と答えたもの（削除済みを
    除く）と、この端末が今追加している途中のもの。
  - `memberAdd`: 今、1件追加できるか。`open`（できる）、`own-limit`（自分の50件に達した）、
    `room-limit`（roomが600件に達した）、`unready`（保存してあるitemをまだ見ていない、roomが止まって
    いる、eventとroomが合っていない）。
- 保存の時点の検査（`domain/itemChangeGuard.ts`、`app/state/eventEditGuard.ts`、
  `bridge/sharingBridge.ts`）:
  - `sharedItemChangeBlockedReason`に、4つ目の引数（自分が追加したitemか）を足した。memberの端末
    では、`source`が`app`のitemの追加と、自分のitemの内容の変更・削除を通す。自分のitemでも、
    `source`と`sheetIdentityFingerprint`の変更は断る（rulesが通さないため）。
  - 追加の件数は、itemごとの判定では分からないので、保存の全体を見る口を足した
    （`EventEditGuardPort.itemAdditionsBlockedReason`。任意の口で、共有を無効にしたbuildには無い）。
    memberの端末では、1回の保存の追加が2件以上なら断り、1件なら`memberAdd`で断るかどうかを決める。
  - 1件でも断ると保存の全部を捨てる動きは、変えていない。
- 入力の規則（`app/ports/ItemEntryRulesPort.ts`、`domain/itemEntryRules.ts`、
  `app/state/itemEntryRules.ts`）:
  - 規則に、`bulkAddBlockedReason`（まとめての追加を断る理由）を足し、`itemContentBlockedReason`と
    `itemDeleteBlockedReason`を、「自分が追加したitemか」を受け取る形にした。
  - `sharedItemEntryRules(role, memberAdd)`は、役割と`memberAdd`の値ごとに、凍結した固定のobjectを
    返す（追加のたびに作り直さない）。2つ目の引数を渡さない場合は、今までと同じ、閉じたobjectを返す。
  - scopeに、自分のitemの集合を購読する口（`ItemEntryScope.ownItems`）を足した。行は、
    `useItemEntryOwned(itemId)`で、自分のitemかどうかだけを購読する（集合が変わっても、値の変わった
    行だけが描き直される）。押したときの判定は`entryItemRefused`で行う。
  - 段3でつなぐための口: `hooks/useSharingBridgeState.ts`の`useMemberAddState(eventName)`と
    `sharedOwnItems(eventName)`。`App.tsx`のscopeは、段2では変えていない。
- 同期（`data/sharingSync.ts`）:
  - memberの端末で、保存してあるitemを1回見たときに、新しいitemがちょうど1件で、`source`が`app`
    なら、追加として送る。2件以上が同時に見つかった場合（取り込み、fileからの復元など）と、
    `source`が`app`でないものは、今までどおり送らずに戻す。既にあるeventを結び付けた端末の余分な
    itemは、今までどおり「要確認」（種類`held`、送り直せない）のままである。（この見分け方は、
    同じ日に改めた。下の「段2の続きで作ったもの」）
  - 自分のitem（`createdByUid`が自分）の内容の変更と削除は、hostの変更と同じ道（`content`、
    `delete`）で送る。`source`と`sheetIdentityFingerprint`を変えた場合は、送らずに戻す。
  - memberの`create`は、ほかの操作と分けて、1回の要求に1件だけ入れて、先に送る（rulesが、1回の
    書込でmemberの一覧へ足せるIDを1件にしているため）。同じ保存に入った購入の記録の変更は、次の
    要求で送る。
  - 自分の50件、またはroomの600件に達しているときは、追加を始めず、「要確認」（種類`unshareable`）
    へ入れる（端末のitemは残る。hostの600件のときと同じ）。serverが追加を拒否したとき（51件目など）
    は、今の拒否と同じく、端末のitemを消し、「要確認」（種類`failed`）として示す。
  - つながっていない間の追加と、自分のitemの変更・削除は、「要確認」（種類`offline`）へ入り、
    outboxへは入らない（hostの内容の変更と同じ枝）。
- serverとの境界（`data/sharingServerApi.ts`、`data/firebaseSharingApi.ts`）:
  `commitItemOperations`に、4つ目の引数（書く人の役割。省くと`host`）を足した。`member`で`create`を
  含む要求は、transactionの中で本人のmember文書を読み、itemの作成と同じ書込で、`addedItemIds`の
  末尾へIDを足し、`lastSeenAt`を進める（protocol 5.5の「段2で確定した細部」）。
- 試験用の作り物のserver（`src/test/sharingFakeServer.ts`）に、rulesと同じ判定（memberの作成と一覧、
  50件、作成者の変更・削除、`source`と`sheetIdentityFingerprint`）を入れた。

段2で分かった点（実行計画11.8の「利用者の判断が要る点」）と、その決定（2026-12-17。実行計画11.9）:

- つながっていない間にmemberが追加したitemは、tabを開き直すと、既にあるeventの余分なitemと区別が
  付かなくなり、送れなくなる（「要確認」の種類`held`になる。捨てて、追加し直すことになる）。区別
  するには、端末に印を保存する必要がある。→ 直す、と決まった（`SHR-DEC-066`）。
- 「2件以上の追加は送らない」は、「保存してあるitemを1回見たときに、新しいitemが2件以上あった」と
  いう判定である。1件ずつの追加が、続けて2回、同じ1回の中に入ると、2件とも戻る。→ 直す、と
  決まった（`SHR-DEC-067`）。
- 断る文（`MEMBER_BULK_ADD_REASON`など4つ）と、戻したときのお知らせの文は、案である。→ 案のまま
  段3で画面へ入れ、利用者が確かめる、と決まった（`SHR-DEC-070`）。

段2の続きで作ったもの（2026-12-17。実行計画11.9。`SHR-DEC-066`、`067`。画面は作っていない）:

- 見分け方を、「同期が1回見たときの件数」から、「保存の前の検査が通した印」へ改めた。
  - 1件ずつの追加か、まとめての追加かを知っているのは、保存の前の検査である（1回の保存が増やす
    itemの数を数えている）。同期は、保存の後に、保存してあるitemを見るだけなので、続けて入った
    2回の保存と、1回で2件を増やす保存を、件数では区別できない。
  - そこで、検査（`bridge/sharingBridge.ts`の`itemAdditionsBlockedReason`）が、memberの端末で、
    1回の保存が増やすitemを1件と数えたとき、そのIDを、同期の`admitMemberAdd(eventName, itemId)`へ
    渡す。同期は、roomが受け取れるか（`own-limit`、`room-limit`、`unready`）を、その場で数えて答え、
    受け取れるなら、IDを「送る前の追加」（`Room.admitted`）として覚える。検査は、答えが`open`の
    ときだけ、保存を通す。
  - 同期は、roomに無い新しいitemのうち、覚えているIDのものだけを、`create`として送る。続けて
    覚えたものは、1件ずつ順に送る（1回の要求に1件。今までの、`create`を単独で先に送る処理を、
    そのまま使う）。覚えていない新しいitemは、1件でも送らず、今までどおり、端末から消して、
    お知らせを出す。
  - これで、画面へ出している`memberAdd`の値の遅れ（1回の保存の分）は、判定に関わらなくなった。
    `memberAdd`は、入口を開く前に理由を示すためだけに使う。
- 端末の控え: 「送る前の追加」のIDの一覧を、共有専用databaseの`sharingRoomState`に控える
  （`types.ts`の`memberAddsKey`、`MemberAddsRecord`。`data/sharingRepository.ts`の`readMemberAdds`、
  `saveMemberAdds`。`SharingRuntime`の`readMemberAdds`、`storeMemberAdds`）。databaseのversionは、
  変えていない。同期は、始まるときに控えを読み、覚える。控えを保存できなかった場合は、その
  sessionの動きは変わらず、開き直した後に、そのitemを送れなくなるだけである。
- 「自分が追加したitemか」の判定（`owns`）: serverがそのitemを知っていれば`createdByUid`で、
  知らなければ「送る前の追加」として覚えているかで決める。開き直した後も、送る前の追加を、
  自分のitemとして扱える（内容を直せる。「要確認」の「送り直す」を選べる）。
- 開き直した後は、自動では送らない。前のsessionの変更と同じ道（10.2。「要確認」の種類`held`）に
  出し、利用者が「送り直す」を選ぶと送る。つながっていない間の追加（種類`offline`）と、同じ扱い
  である。
- 覚えから外すのは、serverが答えたとき、serverからそのitemが届いたとき、itemが端末から無くなった
  とき、検査を通ったのに60秒たっても保存されなかったとき、である。
- 検査が同期へ渡すのは、保存の前である。保存が成功するとは限らないので、同期は、渡されたIDを、
  保存してあるitemに見つけるまで、送らない。

段3で作ったもの（2026-12-17。実行計画11.10。memberの端末の画面。rulesは変えていない）:

- 規則のつなぎ（`App.tsx`）: 開いているeventがmemberとして共有中のとき、画面へ渡す規則を、
  `sharedItemEntryRules("member", useMemberAddState(eventName) ?? "unready")`にし、自分のitemの集合
  （`ownItems: sharedOwnItems(eventName)`）を渡す。hostの端末の規則は、今までと同じobjectである。
  どちらの端末にも、「追加した人」を答える口（`itemAddedBy`）を足した。共有していないeventと、共有を
  無効にしたbuildでは、規則は今までどおり`null`である。
- 4つの入口: listの「＋」、focus mode、地図のpopup、追加の画面の1件追加は、規則の`addBlockedReason`で
  開くかどうかを決めている（段2までと同じ場所）。memberの端末では、`memberAdd`が`open`の間、
  開く。`own-limit`、`room-limit`、`unready`の間は、開かずに、その理由を示す。listの行は、変わった
  ときだけ描き直すので（`RetainedViewportListRenderer`の`renderDependencies`）、規則を、その依存へ
  足した（足さないと、上限に達した後も、描いたままの行の「＋」が開く）。
- 追加の画面（`ImportScreen.tsx`）: 既にあるeventへ足す画面は、もともと、1件追加の形だけである
  （貼り付け、CSV、表のURLは、eventを新しく作る画面にあり、memberの端末でも、そこからは、共有して
  いないeventしか作れない。共有中のeventと同じ名前を指定した取り込みは、保存の時点の検査が、
  「まとめての追加」として断る）。memberの端末では、formの参加日を、そのeventにある日だけの選択に
  し、理由の文を、欄の下に出す（`newDayBlockedReason`）。「任意の値を入力」と、eventに無い「1日目」
  〜「4日目」は、出さない。開いた場所の日が、eventに無い場合は、eventの最初の日にする。
- 参加日（`SHR-ADD-002`）: listの「＋」、focus mode、地図のpopupの追加は、開いた場所の日を使い、
  日を入力する欄を持たない。日を入力できるのは、追加の画面と、編集のdialog（`ItemEditDialog.tsx`）
  である。memberが自分のitemを編集するdialogでも、参加日を、eventにある日（と、そのitemの今の日）
  だけの選択にした。保存の時点の検査とrulesは、参加日を確かめていない（画面だけで守っている）。
- 自分のitemの入口（`SHR-ADD-004`）: 行の数量（`ShoppingItemCard.tsx`）、編集のdialog、地図のpopupの
  編集（`map/CellItemsPopup.tsx`）、限数のdialogの予定数量（`LimitedPurchaseDialog.tsx`）は、
  `useItemEntryOwned(itemId)`で、自分のitemなら開く。限数未入力の一覧
  （`focus/LimitedPurchaseMissingListView.tsx`）は、行ごとに`entryItemContentLocked`で決める。削除と
  優先度の入口は、`App.tsx`が、itemのIDを渡して判定する。他人のitemは、今までどおり、閉じている。
- 断る文（`domain/itemChangeGuard.ts`）: `MEMBER_CONTENT_REASON`と`MEMBER_DELETE_REASON`を、「ほかの
  人が追加した品目」についての文に改めた（自分のitemでは、出ない）。表からの「アイテム更新」には、
  専用の文（`MEMBER_SHEET_UPDATE_REASON`）を、新しい参加日には、`MEMBER_NEW_DAY_REASON`を足した。
  段2の4つの文（まとめての追加、50件、300件（2026-12-20から、600件）、`unready`）は、案のまま、画面へ出した
  （`SHR-DEC-070`）。文の一覧は、実行計画11.10にある。2026-12-17に、利用者が、一覧を確かめ、
  `MEMBER_CONTENT_REASON`の括弧の中の項目の列挙を省き、元へ戻したときのお知らせ
  （`MEMBER_CONTENT_NOTICE`）を、断る文に合わせて直した。ほかの文は、確定した（実行計画11.12）。
- 「追加した人」（`SHR-ADD-009`）: 同期の状態（`RoomSyncView`）に、itemごとの追加した人
  （`creators`。削除済みを除く）を足した。編集のdialogは、「追加した人: 自分」「追加した人:
  （ニックネーム）さん」「追加した人: いまは参加していない人」のどれかを、1行で出す
  （`domain/syncState.ts`の`describeItemAddedBy`）。hostの端末にも出る。誰が追加したか分からない
  間（`sharing-fs-v2`のときの控えで、serverの値がまだ届いていない間）は、行を出さない。listの行と
  地図には、印を足していない。
- focus modeの追加（実行計画11.8の「注意が要る点」の2つ）:
  - 保存の時点の検査が追加を断ったとき、`handleAddItemFromFocusMode`
    （`app/commands/useMapEditorCommands.ts`）は、実行列を変えず、結果を返さない。focus modeは、
    「追加しました」を出さず、dialogと入力を残す（断った理由は、appのお知らせに出る）。
  - listの「＋」、focus mode、地図のpopupの追加は、描画の時点の一覧ではなく、保存の時点の一覧へ
    1件を足す形にした（古い写しの書き戻しで、直前に受け付けた変更を巻き戻さない）。
- privacyの文面（16.1）。作成のdialogとroomの画面には、設定を足していない。

### 19.3 受け渡しの同期（申し出の監視と、実行列への反映）

server契約と手順は、protocol 3.13、4.5、5.11にある。clientの構成は、次のとおりである。

- 状態の計算: 申し出の一覧、active memberの一覧、自分の`uid`、反映済みの記録から、「自分宛ての
  申し出」「自分が出した申し出」「受託アイテム」「申し出中の印を出すitem」「自分の端末がこれから
  行う出し入れ」を求める。純粋な関数として、`domain/handoffs.ts`（新規）に置く。
- 監視と書込: `data/sharingSync.ts`、`data/sharingServerApi.ts`、`data/firebaseSharingApi.ts`に足す。
  roomごとの表示用の状態（`RoomSyncView`）へ、受け渡しの状態を足す。同期が止まっているroomでは、
  最後に受け取った内容で示す。
- 反映済みの記録: 自分の側の実行列の出し入れは、申し出の版（`rowVersion`）ごとに1回だけ行い、
  済んだことを、共有専用databaseへ記録する（5.2の「`sharing-fs-v3`で足す記録」。
  `data/sharingRepository.ts`）。渡した後に、もう一度自分の実行列へ入れたitemを、後から外さないため
  である。
- 申し出の控え（`SHR-DEC-063`）: 最後に受け取った申し出の一覧を、反映済みの記録と同じ1件（key
  `handoffs/{roomId}`）に控える。appを開き直した後、つながる前は、控えから、自分宛ての申し出、
  受託アイテム、限数の残りを示す（印の控えと同じやり方。10.7）。控えを元にした書込と、実行列の
  出し入れは、行わない。
- 続けて渡したとき（`SHR-DEC-059`）: 受託アイテムを別のmemberへ渡して成立したら、渡した人の端末が、
  自分の実行列から外すのと同じ流れで、元の申し出（自分が受け取った側のもの）を`done`にする。
- 出し直し（`SHR-DEC-060`）: 同じ渡す側の同じitemに、`open`または`accepted`の申し出がある間は、
  新しい申し出を出さず、理由を示す。
- 拒否の原因（`SHR-DEC-064`）: 申し出が既に決着していた場合は`handoff_already_settled`、相手、item、
  申し出が無くなっていた場合は`handoff_target_gone`として扱い、診断情報（16章）で区別できるように
  する。画面の文は、読み直した申し出の状態に合わせて分ける。
- 対象の日が、日ごとの設定に無い申し出は、使わない（rulesは、日を検査しない。`SHR-DEC-062`）。
- 実行列への出し入れ: 今、共有のcodeが端末の実行列を書き換える経路は、`ExternalRoutePort.applyRoutes`
  （別の端末での復旧。10.7）の1つだけで、その日の実行列を丸ごと置き換える。IDを指定して1件足す／
  外す口は、無い。この境界（`app/ports/ExternalRoutePort.ts`、`app/state/externalRouteAdapter.ts`、
  `features/consistency/domain/externalRoutes.ts`）へ、IDを指定して、足す、外す、入れ直す（位置を
  決める画面で使う）、の操作を足す。外からの変更の専用の口（`requestExternal`）を通り、利用者の
  操作の依頼とは別に扱う。
- 仮の位置は、appが今持っている計算を使う（地図から足すときと同じく、hallの順に合う位置）。その日の
  modeは変えない。
- 渡す側の出し入れは、drag、範囲選択、dialogの操作中には行わず、終わってから行う（印のfilterが
  使っている判定と同じものを、共用する。10.7）。受け取る側の出し入れは、本人の操作（受ける、
  引き受ける）の直後に起きる。
- その日のrouteを、serverのものとまだ比べていない端末（`SHR-DEV-005`）では、比べ終わるまで待つ。
- 実行列を変えた後のrouteの送信は、今の仕組み（最後の変更から3秒。10.7）のままである。
- 片方の端末だけが反映した状態は、新しい表示を作らず、今の印で示す（渡した側がまだ外していなければ、
  受け取った側の行に「Aさんの実行リストにも入っています」が出る）。
- 申し出の対象のitemが削除されていたら、当事者の端末が、申し出の文書を消す。退出、remove、終了の
  後始末（`data/sharingRoomActions.ts`、`data/roomService.ts`）に、申し出の削除を足す（12章、
  protocol 5.7。段10で作った。19.8の「段10で作ったもの」）。

段4で作ったもの（2026-12-17。実行計画11.11。画面は、作っていない。rulesは、変えていない）:

- `domain/handoffs.ts`（新規。純粋な関数）: 文書の読み取り（`parseHandoffDocument`。rulesと同じ条件を
  通らない文書は、使わない）、申し出と遷移の判定（`decideHandoffOffer`、`decideHandoffStep`）、
  使う申し出の絞り込み（`usableHandoffs`）、表示の元（`describeHandoffs`。自分宛ての申し出、自分が
  出した申し出、受託アイテム、申し出中の印を出すitem）、これから行う出し入れ（`dueHandoffMoves`）、
  続けて渡したときに`done`にする申し出（`handoffsToFinish`）、削除する申し出（`orphanedHandoffIds`）、
  端末の記録の形（`buildHandoffCopy`、`parseHandoffDeviceRecord`）。
- `data/sharingHandoffSync.ts`（新規）: roomごとの受け渡しのsession。申し出のlistener、表示用の状態、
  書込（申し出る、受ける、断る、取り消す、`done`）、拒否の後の読み直し、端末の記録の読み書き、
  削除と`done`の自動の書込、出し入れの依頼を持つ。`data/sharingSync.ts`は、roomから、memberの一覧、
  itemの有無、日ごとの設定の日、routeを比べ終わったかどうか、実行列の中身を貸す（地図とrouteの
  sessionと同じ形）。計画の表は、`data/sharingSync.ts`へ足すとしていたが、fileを分けた（今ある
  `sharingMapRouteSync.ts`、`sharingHostStateSync.ts`と同じ分け方）。
- server境界（`data/sharingServerApi.ts`、`data/firebaseSharingApi.ts`、作り物のserver）:
  `watchHandoffs`、`listHandoffs`、`getHandoff`、`proposeHandoff`、`changeHandoff`、`deleteHandoffs`。
- 表示用の状態: `RoomSyncView.handoffs`（`RoomHandoffView`。`source`は、今の接続で受け取ったものなら
  `live`、最後に受け取った内容か控えなら`kept`）。受け渡しを追わない端末（地図とrouteを共有しない
  端末）では、このfieldが無い。何も分からない間と、roomが終わった後は、null。
- 操作の口: `SharingSync.proposeHandoff`、`SharingSync.answerHandoff`。画面へつなぐ口（bridge）は、
  まだ無い（段6）。
- error code: `handoff_already_settled`、`handoff_target_gone`（`domain/serverErrors.ts`。
  `HandoffRefusedError`は、読み直した申し出を持つ）。診断情報へ出すことは、画面から操作を出す段で
  行う。
- 端末の記録: `data/sharingRepository.ts`の`readHandoffRecord`、`saveHandoffRecord`（5.2の「段4で
  決めた形」）。
- 実行列の出し入れ: sessionは、行う出し入れを求めて、口（`HandoffRoutePort.moveItem`。段4で置いた、
  仮の形）へ頼む。appは、段4では、この口を渡していない（`data/sharingSyncStart.ts`）。そのため、appの
  端末の実行列は、受け渡しでは変わらず、反映済みの記録も増えない。実際の口（19.3の「実行列への
  出し入れ」）は、段5で作り、仮の形は、そのときに合わせて直す。試験では、実行列の1件を足す／外す
  代わりの口を使った。
- appは、地図とrouteを共有するroomで、申し出のlistenerを付ける（段4から）。画面が無いので、appから
  申し出を作る方法は、まだ無い。
- 作っていないもの: お知らせ（受けた、断られた、取り消された）、位置を決める画面、購入状態を変えた
  ときの自動の`done`と、つながっていない間の分の後送り（段8）、退出・remove・終了の後始末（段10）、
  操作中は待つ判定（段5）、限数の残り（段8）。

段5で作ったもの（2026-12-17。実行計画11.14。画面は、作っていない。rulesは、変えていない）:

- appの境界（`app/ports/ExternalRoutePort.ts`）へ、2つを足した。
  - `changeRouteItems(eventName, day, changes)`: その日の実行列へ、IDを指定して、足す（`add`）、
    外す（`remove`）、入れ直す（`place`。基準のitemの訪問先の前か後）を、順に行い、1回の保存に
    する。答えは、変更ごとに、変えた（`moved`）、変わらない（`unchanged`）、できない（`refused`）、
    後で（`later`）のどれかである。保存できなかったときは、失敗として返る。引き継ぎの段5
    （2026-12-23）で、並べ直す（`order`。20.6）を足した。
  - `userIsOperating()`: 利用者が、listの操作の途中かどうか（drag、範囲選択の終点を選んでいる間、
    dialogかmenuが開いている間）。口は、判定を伝えるだけで、待つかどうかは、頼む側が決める。
- 計算（`features/consistency/domain/externalRoutes.ts`の`planExternalRouteItems`）: 保存されている
  状態から、listの画面と同じ見え方（itemごとのhall）を作り、その上で位置を決めて、appの今ある規則
  （`planProjectedMutation`）で、hallごとの訪問先の一覧までそろえる。
  - 足す: その日の実行列に、同じスペース（同じhallと優先度）のitemがあれば、その並びの最後へ
    入れる。無ければ、同じhallと優先度のitemの最後の次、それも無ければ、hallの順に合う位置へ
    入れる（地図から足すときと同じ関数`findExecutionPlacementGroupTailAnchor`）。入れるのは、
    指定した1件だけで、同じスペースのほかのitemは、連れて入らない（地図から足すときは、まとめて
    入る）。
  - 外す: 指定した1件だけを外す。スペースの先頭のitemを外したときは、残ったitemが、その位置を
    引き継ぐ（itemを削除したときと同じ関数）。
  - 入れ直す: 実行列にあるitemを、基準のitemの訪問先の前か後へ動かす。hallか優先度が違う位置は、
    断る（利用者が位置を指定して足すときと同じ条件）。使う画面（19.5）は、段7で作った。
  - できない、とする場合: eventに無いitem、その日のものでないitem（足す、入れ直す）。実行列に無い
    itemの入れ直し、基準のitemが実行列に無い入れ直し。
  - 後で、とする場合: 同じ日が、2つの書き方で保存されているとき（利用者が、日の統合を済ませる
    まで、何も変えない）。
  - その日のmodeは、変えない。確認は、出さない。itemの内容、ほかの日、ほかのeventは、変えない。
    変わらないときは、保存しない。
  - その日の地図を、まだ選んでいない端末（同じ日の地図が2つ以上あり、選ばれていない）では、hallの
    順が決まらないので、仮の位置は、hallの順に合うとは限らない。
- appの側（`app/state/externalRouteAdapter.ts`）: 外からの変更の専用の口（`requestExternal`）へ頼む。
  保存中の数、確認、失敗のお知らせ、編集の制限の問い合わせは、起きない。利用者の変更の保存が先に
  並んでいれば、その後に、その時点の状態から計算する。
- 操作中の判定の共用: 候補列のfilterのhook（`hooks/useCandidatePlacementFilter.ts`）が、判定を
  1つの関数（`userIsOperating`）として返す。filterは、今までどおり、この判定で待つ。`App.tsx`が、
  同じ関数を、上の口へ渡す。
- 受け渡しのsession（`data/sharingHandoffSync.ts`）: 段4の仮の口（`HandoffRoutePort.moveItem`）を
  やめ、appの口の2つ（`changeRouteItems`、`userIsOperating`）を使う。
  - 外す（渡す側）: 利用者が操作中の間は、頼まない。操作が終わったかどうかを、0.25秒ごとに見る
    （filterと同じ間隔）。待っている間は、反映済みの記録も、増えない。
  - 入れる（受け取る側）: 待たない（本人の操作の直後に起きる。受けるためのdialogが開いていても、
    入る）。外すのを待っている申し出があっても、入れるほうは、先に行う。
  - 答えが「後で」のとき、または、保存に失敗したときは、5秒後に、もう一度試す（段4と同じ）。
- appは、地図とrouteを共有するroomで、この口を、sessionへ渡す（`data/sharingSyncStart.ts`。appが、
  2つとも持っているときだけ）。これで、成立した申し出があれば、appの端末の実行列が、実際に変わる。
  申し出を作る画面は、まだ無い（段6）。
- 実際のapp（2つのbrowserとemulator）で見た動き: 受け取った端末へ入り、渡した端末から外れる。
  dialogが開いている間は、渡した端末から外れない。focus modeで、表示している訪問先のitemが外れると、
  次の訪問先の表示に切り替わり、itemが入ってくると、「次」に出る（実行計画11.14の「実物で見た
  動き」）。
- 作っていないもの: 画面へつなぐ口（bridge）、お知らせ、位置を決める画面（`place`を呼ぶ側）、
  購入状態を変えたときの自動の`done`、退出・remove・終了の後始末、限数の残り。

### 19.4 画面

| 場所                               | 足すもの                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 自分の実行列の行                   | 「メンバーへ渡す」（相手を選ぶ。「誰でも」も選べる）。複数の行を選んで、まとめて渡せる                       |
| 印を押して開く表示                 | 相手ごとに「このアイテムを引き受ける」（`SharingPlacementMark.tsx`の`PlacementDetails`。今は「閉じる」だけ） |
| 「事後通販･頒布可否確認」の画面    | 共有中のeventでだけ、「渡す」button（19.7）                                                                  |
| 同期のpanel                        | 「受け渡し」の節（自分宛ての申し出を受ける／断る、自分が出した申し出を取り消す）。「受託アイテム」の印       |
| 同期のicon                         | 自分宛ての申し出があることを示す印。受託アイテムの数（小さな数字。19.6）。未読の印を止める設定には、従わない |
| 受託アイテムのwindow（新しい画面） | 受託アイテムの一覧と、その場での購入状態の変更（19.6）                                                       |
| 位置を決める画面（新しい画面）     | 受け取ったitemを、実行列のどこへ入れるかを決める。地図と、スペース一覧を元にした2列の画面（19.5）            |
| appの通知                          | eventを開いている間に、自分宛ての申し出が届いたときに、1回                                                   |
| listの行、地図のcell               | 申し出中の印（行は文字も付ける。地図のcellは、空けてある右下の隅）                                           |
| 候補列のfilter                     | 自分宛ての申し出があるitemは、隠さない（[別紙](./sharing-feature-member-marks-proposal-20261214.md) 7.2）    |

- 自分宛ての申し出と、受託アイテムは、お知らせ（memoryの中、20件まで。再読み込みで消える）に頼らず、
  serverの申し出の文書から、毎回求める。再読み込みをしても消えない（`SHR-HAND-009`、`SHR-HAND-011`）。
- 相手を選ぶ一覧では、15分確認できていないmemberを「未確認」と示す（選べる。`SHR-HAND-017`）。
- つながっていない間は、申し出る、受ける、断る、取り消すを、理由を示して断る。届いていた申し出の
  表示は、最後に受け取った内容で残す。送受信を担当していないtabでは、受け渡しの操作を出さない
  （共有中のeventを編集できないため。11章）。
- 読み上げ用の領域は、足さない（`AGENTS.md`）。buttonとdialogの名前、keyboardでの操作、focusの位置、
  色だけに頼らない表示、狭い画面での収まりは、確かめる。
- 同期のiconには、既に、要確認または未送信の件数が出る（`SharingSyncIndicator.tsx`）。今の数字と色は
  変えず、受託アイテムの数は、場所と形を分けて足す。狭いheaderで2つの数字を出せるかは、実物で
  確かめる（19.10）。

段6で作ったもの（2026-12-18。実行計画11.16。上の表のうち、「事後通販･頒布可否確認」の画面、
「受託アイテム」の印と数、受託アイテムのwindow、位置を決める画面を除く。rulesは、変えていない。
画面の文は、実装した者の案を、2026-12-18に、利用者が確かめて確定した（`SHR-DEC-100`）。一覧は、実行計画11.16と11.21にある）:

- 文と、文を選ぶ計算は、`domain/handoffTexts.ts`にまとめた（一覧の行、お知らせ、断る文）。行の印に
  要る値だけは、`domain/handoffMarks.ts`に分けた（行は、起動時に読み込むcodeに入るため、受け渡しの
  ほかのcodeを巻き込まない）。
- 「メンバーへ渡す」の入口は、2つある。どちらも、dialogを開くことを頼むだけで
  （`hooks/handoffGiveRequest.ts`の小さな置き場）、dialogは、同期のicon
  （`SharingSyncIndicator.tsx`）が出す。iconは、このtabが送受信を担当している、共有中のeventでだけ
  読み込まれるので、それ以外では、入口そのものが出ない（`SHR-HAND-015`、`SHR-HAND-018`）。
  - 行のmenu（長押しで開き、画面の中央に出るmenu。`ShoppingItemCard.tsx`）に、「メンバーへ渡す」を
    1つ足した（`SharingHandoffGiveEntry`）。そのitemが、自分の実行列（共有している日）にあるときだけ
    出る。スマートフォン表示とPC表示で、同じ1つのmenuを使う（`SHR-DEC-088`。2026-12-18）。PC表示の
    menuは、それまで、行の枠（はみ出した分を隠す）の中に、「編集」と「削除」を縦に並べていて、button
    を足すと、「編集」が枠の外へ出て、押せなくなった（共有の画面の試験`sharing-member-add.spec.ts`で
    分かった）ので、初めは足さなかった。利用者の決定で、PC表示のmenuも、`document.body`へ描いて、
    画面の中央に、どのitemのmenuかを示す見出しと、横に並んだbuttonを出す形へ変えた。「保護設定」の
    buttonは、行に切り替えの無いスマートフォン表示にだけ出す。この変更は、共有していないeventと、
    共有を無効にしたbuildの、PC表示のmenuの出方も変える。
  - 複数選択のbar（「編集」modeで、実行列の行を選んだときのbar。PCは`AppHeaderShell.tsx`、
    スマートフォンは`AppOverlayLayer.tsx`）に、「メンバーへ渡す」のbuttonを足した
    （`SharingHandoffGiveButton`）。1件でも、複数でも使える。keyboardで操作できる入口は、こちらである
    （長押しのmenuは、今も、keyboardでは開けない）。
- 相手を選ぶdialog（`SharingHandoffGiveDialog.tsx`）: 渡すitemの一覧（開いたときに決める。自分の
  実行列に無いものは外し、件数を示す）、相手の選択（memberごとのradioと、「誰でも（最初に受けた
  1人）」。15分確認できていないmemberには「未確認」の印。選べる）、「申し出る」「やめる」。申し出は、
  1件ずつ順に送り、結果（送れた件数と、送れなかったitemごとの理由）を、同じdialogに出す。Escapeと
  「やめる」「閉じる」で閉じ、focusは、開いた入口へ戻る（入口が消えていれば、同期のicon）。
- 「このアイテムを引き受ける」は、ほかのmemberの実行列の印（四角）を押して開く表示の、memberごとの行に
  置いた（`SharingHandoffTake.tsx`。表示を開いたときに読み込む）。押すと、申し出を送り、結果の文を
  その場に出す。そのmemberのitemに、返事のない申し出があるときは、buttonの代わりに、そのことを
  文で示す。押した後、listでは、行が候補列から実行列へ移り、押した印と表示が一緒に消えるので、
  focusは、移った先の行の印が引き継ぐ（`handoffGiveRequest.ts`の`expectTakenRow`／`claimTakenRow`。
  何もfocusを持っていないときだけ）。結果は、お知らせ（下）でも示す。
- 同期のpanelの「受け渡し」の節（`SharingHandoffSection.tsx`。地図の状態の節の前）: 「あなたへの
  申し出」（「受ける」「断る」。引き受ける申し出には「任せる」「断る」（`SHR-DEC-093`）。「誰でも」の申し出には、
  「断る」を出さない）と、「あなたが出した申し出」（「取り消す」）。申し出が無いときは、無いことと、
  申し出る方法を1文で示す。端末の控えを出している間（つながっていない）は、そのことと、操作できない
  ことを示し、押された操作は、理由を示して断る。失敗の理由は、節の中に「できませんでした：…」と出す。
- 同期のicon: 自分宛ての申し出があると、左下に「渡」の印を出し、buttonの名前に「あなた宛ての、
  受け渡しの申し出があります」を足す。未読の印を止める設定には、従わない。今の数字と色、右上の未読の
  印は、変えていない。
- 行の印（`SharingHandoffMark.tsx`。購入の記録の印、実行列の印と同じ並びの先頭）: 返事のない申し出が
  あるitemに「受渡」の文字を出す。自分宛ては、塗りつぶしと「!」、自分が出したものは、実線の枠、
  ほかのmemberどうしのものは、破線の枠で、色に頼らずに見分けられる。名前（title）で、3つの違いを
  文で示す。
- 地図のcellの印（`features/map/canvas/cellMemberPlacements.ts`の`drawCellHandoffMark`。右下の隅。
  ほかのmemberの実行列の印（左下の四角）と、対称の位置）: ひし形で、自分宛ては塗りつぶし、自分が
  出したものは枠だけ、ほかのmemberどうしのものは破線の枠。1つのcellに複数あるときは、自分宛て、
  自分が出したもの、の順に優先する。地図へ渡す値は、`ExternalMemberPlacements.handoffByItem`
  （`app/ports/MemberPlacementPort.ts`）に足した。
- 候補列のfilter（`usePlacementFilterState`）: 自分宛ての申し出があるitemは、隠さない（件数にも
  数えない）。ほかのmemberどうしの申し出のitemは、今までどおり隠す。
- お知らせ（`sharingHandoffSync.ts`。panelのお知らせに並び、未読の印が付く）: 申し出が届いた、自分の
  申し出が受けられた、断られた、自分宛ての申し出が取り消された、受け渡しで自分の実行列へ入った、
  自分の実行列から外れた。このうち、届いた、断られた、入った、外れたの4つは、eventを開いている間に
  起きたとき、appの通知（画面の上の短い表示）でも、1回示す（`SharingSyncIndicator`の`onAnnounce`。
  `App.tsx`が、通知の口へ渡す）。断られたときの通知は、2026-12-18に足した（`SHR-DEC-091`）。受け渡しの
  通知は、成功（緑）、失敗（赤）と別の種類（`notice`。紫）で、5秒出す（ほかの通知は2秒。
  `SHR-DEC-089`。`app/state/appOverlayState.ts`の`AppToastTone`）。受け取った一覧どうしを比べて
  作るので、開いたときに既にあった申し出では、出ない。focus modeで表示中のitemが外れたとき
  （`SHR-DEC-082`）も、同じ「外れた」のお知らせが出る。
- roomにいなくなった相手との申し出（`SHR-DEC-092`。2026-12-18）: 端末は、当事者がactive memberで
  ない申し出を使わない（一覧にも印にも出さない）。そのうち、新しい申し出の妨げになるもの（`open`と
  `accepted`）で、自分が当事者のものを、端末が、serverから消す（`departedHandoffIds`。`sharingHandoffSync.ts`
  の`clearDeparted`）。memberの一覧と申し出の一覧は、別のlistenerで届くので、「相手がmemberでない」
  状態が、同じ接続の中で10秒（`HANDOFF_GONE_WAIT_MS`）続いたときだけ消す。接続が切れたら、数え直す。
  自分がmemberの一覧に無い間は、何もしない。rulesは、当事者であるmemberの削除を、既に許している。
- 断る文（`describeHandoffFailure`）: つながっていない（`network`）、先に受けた人がいる、取り消されて
  いる、既に断られている、返事のない申し出が既にある、受け渡し済みで出し直せない（`SHR-DEC-060`）、
  roomにいない人との申し出が残っている、を、返ってきたcodeと、申し出の今の状態から選ぶ（errorの文は
  使わない。`SHR-DEC-064`）。それ以外は、今ある`describeSharingFailure`の文を使う。
- 読み上げ用の領域（`role="status"`、`aria-live`）は、足していない。処理中のbuttonは、`disabled`に
  せず（focusを失うため）、`aria-disabled`にして、2回目の押下を無視する。

### 19.5 受け取ったitemの位置を決める画面

受け取ったitemは、まず仮の位置（hallの順に合う位置）で実行列へ入れる。そのうえで、受け取った人が
位置を直す画面を開く。画面を閉じても、itemは仮の位置のまま実行列に残る（focus modeで回る順番から
漏れない。`SHR-HAND-007`、`SHR-DEC-051`）。

開く時:

- `give`を自分が受けた直後と、`take`を自分が申し出た直後。どちらも本人の操作の直後なので、ほかの
  操作に割り込まない。
- 受託アイテムのwindow（19.6）の「位置を決める」。
- 複数のitemをまとめて受けたときは、1回だけ開き、受け取ったitemを全部並べる。画面を開いている間に
  別のitemを受けたときは、開き直さずに、開いている画面へ足す。

地図がある日（最初に地図を開く。スペース一覧の画面へ切り替えるbuttonを置く）:

- スマート挿入の「マップ」方式を流用する。route線か番号を選んで、入れる位置を決める
  （`components/map/MapView.tsx`の位置の選択、`utils/mapSmartInsert.ts`の`validateMapSmartInsert`）。
- 今のスマート挿入は、まだ実行列に無いitemを入れる操作である。この画面では、仮の位置にあるitemを
  移すので、選んだ位置へ入れ直す計算を足す。
- hallまたは優先度が違う位置は、今の検査のまま断る（今ある文「選択した位置は追加対象とホールまたは
  優先度が異なります」）。
- 受け取ったitemの場所が、表示中の地図に無いときは、スペース一覧の画面で決める。
- 表示は、focus modeの地図に寄せる。最後に購入状態を変えたスペースを目立たせ（自分の今の位置の
  目安）、受け取ったitemのスペースを、別の印で示す。
- 利用者のスマート挿入の設定（ON／OFF、「マップ」／「プレビュー」）は、変えない。この画面では、
  設定に関わらず「マップ」方式を使う。

地図が無い日と、スペース一覧の画面へ切り替えたとき:

- スペース一覧（`features/space-navigation/components/SpaceNavigatorPicker.tsx`。スマートフォンでは
  「ナビ」）を元にした、2列の画面にする。左に、今の実行列のスペースの並び。右に、受け取ったitem。
  右のitemを左へdragして、入れる位置を決める（listの「編集」modeに似た形）。
- 最初の表示位置は、最後に購入状態を変えたスペースを、左の列の中央にする。
- この2列の形は、共有中のeventでだけ出す。共有していないeventのスペース一覧は、今のままである。
- 左の列には、受け取ったitemの仮の位置を、印で示す。dragしなければ、仮の位置のままである。
- スペース一覧の単位は、スペース（訪問先）である。受け取ったitemのスペースが、既に実行列にある
  ときは、そのスペースへ入る（地図から足すときと同じ）。位置を選ぶのは、新しいスペースになる
  ときである。
- dragのほかに、keyboardとbuttonでの操作（上へ、下へ、決定）を置く。狭い画面で2列が収まる形は、
  実物で決める。

共通:

- 位置を決めると、自分の実行列の並びが変わり、自分のrouteを送る（今の3秒の待ちのまま）。
- listの画面が「編集」modeでなくても開ける。列の移動と並べ替えは「編集」modeだけ、という今の
  決まりの、例外になる。例外は、この画面だけである。
- 「最後に購入状態を変えたスペース」は、focus modeの記録（`FocusModeSessionState`の
  `lastPurchaseChangeAt`）を使う。この記録は、focus modeで購入状態を変えたときだけ書かれる。listの
  画面で変えた分は、今までどおり、記録しない。記録が無いときは、実行列の最初の「残り」のスペースを
  使う。
- 性能試験群（`range`／`drag`／`transfer`）が測る画面と操作は、変えない。新しい画面のdragは、
  その測定の対象ではない。
- スペース一覧は、PCでは、選んでいる行の前後だけを描く形である。2列でdragする形を、この部品の上に
  作るか、別の部品にするかは、計画書の段7で決める（段7で、別の部品にした。下の「段7で作ったもの」）。

段7で作ったもの（2026-12-18。実行計画11.22。rulesは、変えていない。2026-12-19に、利用者の決定
`SHR-DEC-103`〜`119`で改めた所は、決めた後の作りを書き、決定の番号を添えた。実行計画11.23）:

- 画面を出す場所（`components/SharingEntrustedHost.tsx`）: `App.tsx`が、共有中のeventを開いていて、
  このtabが送受信を担当している間だけ置く（共有を有効にしたbuildだけ。遅れて読み込む）。位置を
  決める画面と、受託アイテムのwindow（19.6）の2つを、ここが描く。どちらも、eventのitemと実行列が
  要るので、同期のpanelの中ではなく、appの側に置いた。開く依頼は、小さな置き場
  （`hooks/entrustedRequest.ts`）で受ける。この部品が無いとき（共有していないevent、担当でないtab）は、
  依頼しても何も起きず、panelの入口も出ない。
- 開く時: panelで`give`を受けた直後（`SharingHandoffSection.tsx`）、`take`を申し出た直後
  （`SharingHandoffTake.tsx`）、windowの「位置を決める」。開いている間に別のitemの依頼が来たら、
  開いている画面の一覧へ足す。断った、失敗した、のときは、開かない。受けた直後は、選べる位置が
  無いときも開いて、理由を出す（`SHR-DEC-106`）。
- 開くときの通知（`SHR-DEC-116`）: 画面が開く（または、開いている）itemの「実行リストへ入れました」の
  お知らせは、appの通知では出さない。お知らせに、入ったitemのID（`SyncNotice.addedItemId`）を付け、
  同期のiconが、そのitemについて画面が開いているか、開く予定か（`hooks/entrustedRequest.ts`の
  `placeCoversItem`。操作を始めた時に`awaitPlace`で予定を立て、画面を頼んだ後に下ろす）を見て、出すか
  どうかを決める。お知らせそのものは、panelに残る。
- focus: 画面が開いている間、focusは、画面の中に置く。「引き受ける」の後に行が実行列へ移っても、
  行の印（`SharingPlacementMark.tsx`）と、「申し出ました」の文（`SharingHandoffTake.tsx`）は、
  focusを取らずに待ち、画面を閉じたときに受け取る（appの`requestModalSafeFocus`を使う）。画面が
  開いていないとき（画面を置く場所が無いとき）は、段6のまま、すぐに行の印へ行く。panelから受けた
  ときと、開いた元が無くなっていたときは、同期のiconへ戻る（`SHR-DEC-117`で、このままと決まった）。
- appから受け取るもの（`App.tsx`が渡す）: その日の実行列を、訪問先（スペース）の並びとして読む
  関数、位置を入れ直す口（`ExternalRoutePort.changeRouteItems`の`place`。段5で作ったもの）、
  focus modeが記録した「最後に購入状態を変えた訪問先」。
- 訪問先の並びを読む関数（`features/consistency/domain/externalRoutes.ts`の
  `readExternalRoutePlaces`）: 保存されている状態から、listの画面と同じ見え方を作り、その日の実行列を
  訪問先ごとにまとめて返す（訪問先ごとに、スペース、hallと優先度の組、itemのID）。その日の地図、
  hallの定義、hallの順も返す。読むだけで、何も変えない。入れ直しの計算（`planExternalRouteItems`）と、
  同じ下ごしらえを使う（2つの関数が、同じ見え方から始まるようにするため、下ごしらえを1つの関数へ
  まとめた。計算の内容は、変えていない）。同じ日が2つの書き方で保存されているときは、何も返さない
  （画面は、「後で」の文を出す）。
- 入れられる場所の計算（`domain/placeSlots.ts`の`describePlace`。画面を持たない関数）: 受け取った
  itemを除いた訪問先の並びと、その「行の間」のうち、入れられるもの（前後どちらかが、同じhall・同じ
  優先度の訪問先である間）を求める。それぞれの間に、`place`へ渡す基準のitemと前後を持たせる。
  ここで出した場所は、どれも`planExternalRouteItems`が受け付けることを、試験で確かめている。
  受け取ったitemのスペースに、ほかのitemが既にあるとき（`joined`）は、場所を出さない。
- 2列の画面（`components/SharingPlaceScreen.tsx`。スペース一覧の部品
  `SpaceNavigatorPicker.tsx`は、使わず、変えていない）: 左に、訪問先の並びと、入れられる間。右に、
  受け取ったitemと、「上へ」「下へ」「この位置に決める」。右のitemの取っ手を左へdragして離すと、
  その間に決まる。間を押して選び、「この位置に決める」でも決まる。dragは、pointerの出来事で作った
  （appの今あるdragの仕組みは、使っていない。性能試験群が測る画面と操作は、変えていない）。
  入れられない並び（hallか優先度が違う）は、薄く表示し、「ここへは入れられません」と書く。
  最初の表示位置は、「現在地の目安」の行を中央にする。狭い画面でも、2列のまま（左3：右2）である。
- スマートフォン表示の2列の画面（`SHR-DEC-113`。appの表示の設定が、スマートフォン表示のとき）:
  サークル名は出さず、行の「ⓘ」のbutton（名前は「（スペース）のサークル名を表示」、`aria-expanded`）で、
  その行の下に開く。受け取ったitemの名前も、同じ形のbutton（「（スペース）のアイテム名を表示」）で開く。
  3つの説明の文は、「？ 使い方」のbuttonで、2列の下（幅いっぱい。高さに限りを付けて、中で送る）に
  開く。「現在地の目安」は「📍」、入れられない並びの行は「✕」で示し、どちらにも、目に見えない文を
  添える。ブロックと番号は、いつも全部出す。PC表示と、地図の画面は、全文のままである。
- 地図の画面（`components/SharingPlaceMap.tsx`）: appの地図の部品（`components/map/MapCanvas.tsx`）を、
  そのまま1つ置く。route線と番号は、スマート挿入の「マップ」方式と同じ関数で作る（実行列。受け取った
  itemも、いまの位置の訪問先として入れる。`SHR-DEC-153`。itemのhallだけを表示する。`resolveMapRoutePoints`、`buildMapRouteExecuteItemIds`、
  `buildSelectedHallRouteMapData`、`useRouteCalculation`）。線を押すと、今ある検査
  （`validateMapSmartInsert`）を通したうえで、その間（線の始まりの訪問先の後）へ入れ直す。番号を
  押すと、同じ検査を通したうえで、その訪問先の前か後かを尋ね（「前へ」「後へ」「やめる」）、選んだ
  側へ入れ直す（`SHR-DEC-109`）。同じ番号に訪問先が重なるときは、先に、どの訪問先かを選ぶbuttonを
  出す。利用者のスマート挿入の設定は、読まず、変えない。
  `MapView.tsx`（appの地図の画面）は、使わず、変えていない。
- 地図の2つの印: 「現在地の目安」は、今ある強調の枠（橙の実線。`highlightedCell`）で、受け取った
  itemのスペースは、新しく足した枠（紫の破線。`MapCanvas`の、任意の値`markedCell`）で示す。凡例を
  文で添える。`markedCell`を渡さない画面（appの地図、focus modeの地図）の描画は、変わらない。
- 地図で決められないとき: itemの場所が地図に無い、itemのhallが決まらない、routeの点が2つ未満、の
  ときは、理由の文を出し、2列の画面で決めてもらう。地図の画面には、keyboardでの位置の選択は無い
  （keyboardでは、2列の画面のbuttonで決める。`SHR-DEC-110`）。
- 「現在地の目安」（`SHR-DEC-114`）: この端末の利用者が、最後に購入状態（または、限数の買った数）を
  変えたitemの訪問先（`SharingSync.lastPurchaseChangedItem`。listでもfocus modeでも、同じ経路を
  通る）。同期のsessionは、端末での変更を見つけた時刻を、itemごとに覚える（このsessionの間だけ）。
  再読み込みの後、まだ何も変えていない間は、serverの記録（このaccountが、購入の記録を最後に変えた
  item。金額やメモの変更でも動く）を使う。どれも無いときは、focus modeの記録
  （`lastPurchaseChangeAt`）の訪問先、最初の「残り」（購入状態が未購入のitemがある訪問先）、先頭の
  順である。ほかのmemberの変更は、数えない。
- 決めた結果: `moved`は「…の位置を決めました」、`unchanged`は「同じ位置です」、`refused`、`later`、
  保存の失敗は、それぞれの文を、画面の中に出す（読み上げ用の領域は、置いていない）。
- 2026-12-20に改めた所（利用者の決定`SHR-DEC-153`〜`156`と、不具合の直し。実行計画11.36）:
  - 地図の順路は、受け取ったitemを、いまの位置の訪問先として含む。位置を決め直すたびに、線と番号が
    変わる。受け取ったitem自身の番号と、それにつながる線を押したときは、いまの位置である、と出す。
    同じ番号に、ほかの訪問先が重なるときは、ほかの訪問先について尋ねる。
  - `readExternalRoutePlaces`が返す訪問先の並びは、listの画面・地図と同じ、まとまりの順である。
    2列の画面の番号は、受け取ったitemを、いまの位置の訪問先として数える。
  - 2列の画面は、行を押しても、間を選べる（上半分は前、下半分は後）。間の枠は、24pxである。
  - 地図の画面の文（理由、断り、候補、質問）と、結果の文は、地図（一覧）の下に出す。質問は、順路が
    変わらない限り、実行列が読み直されても、消えない。地図の何も無い所を押すと、断りの文が消える。
  - 地図の入れ物の大きさが変わったときは、地図の部品を描き直させる（`ResizeObserver`。appの地図の
    部品は、変えていない）。
  - 押せないbuttonは、薄く表示する。画面を置き直しても（開発用のserverの`React.StrictMode`）、答えを
    受け取れる。
- dialogとしての作り: どちらの画面も、`role="dialog"`、`aria-modal`、名前を持ち、Escapeで閉じる。
  開いたときは見出しへfocusを移し、閉じたときは、開いた操作をしたbuttonへ戻す（そのbuttonが
  消えていたら、同期のiconへ）。重なりの順は、位置を決める画面が、受託アイテムのwindowの上、cardが
  開くdialog（数量の入力など）と、相手を選ぶdialogは、さらに上である。

### 19.6 受託アイテムの表示

- 成立した申し出で受け取り、まだ用を済ませていないitemを、画面では「受託アイテム」と呼ぶ（申し出の
  `status`が`accepted`で、受け取った側が自分。19.7の「引継ぎ中」と同じ状態。`SHR-HAND-009`、
  `SHR-DEC-052`）。
- 同期のicon（header）に、受託アイテムの数を、小さな数字で出す。利用者の言う「通知マーク」を、
  このiconとする。
- iconを押して開くpanelに、「受託アイテム」の印（数つき）を置く。押すと、受託アイテムのwindowが開く。
- window:
  - 受託アイテムの一覧（サークル、スペース、title、渡した人。限数なら「残り3」）。
  - その場で、購入状態を変えられる（focus modeのcardと同じ、全部の購入状態）。限数は、今回の
    購入数の入力（19.7）になる。
  - 「位置を決める」（19.5）、「受託を終える」（買えなかったとき）、「別のメンバーへ渡す」。
- 一覧から外れる時: 受け取った人が、購入状態か購入数を変えたとき（自動）。または、「受託を終える」を
  押したとき（手動）。どちらも、申し出を`done`にする（`SHR-HAND-010`）。一覧から外しても、itemは
  実行列に残る（実行列から外すのは、今までの操作で行う）。
- 数と一覧は、serverの申し出の文書から求める。再読み込みをしても消えない。つながっていない間は、
  最後に受け取った内容で示す。つながっていない間に購入状態を変えた場合、申し出を`done`にする書込は、
  つながった後に行う（購入の記録そのものは、今までどおりoutboxで送る）。
- 「別のメンバーへ渡す」で渡して成立したときは、渡した人の端末が、元の申し出を`done`にし、一覧から
  外れる（`SHR-DEC-059`。19.3）。相手が断った、または自分が取り消した場合は、一覧に残る。
- appを開き直した後、つながる前も、数と一覧を、端末の控えから示す（`SHR-DEC-063`）。

2026-12-27に足したもの（2回目の監査の4番、決定D2：案A。
`docs/cross-feature-consistency-audit-remediation-plan-20261227-2.md`。rulesと、serverの文書の項目は、
変えていない）:

- 普通の受け渡し（`give`、`take`）で受け取ったitemを、受け取った人が実行列から外すと、itemは、誰の
  実行列にも無いまま、「受託」に残っていた（渡した人には知らせが無く、渡した人は、Bの用が済むまで、
  同じitemをもう一度渡せない）。受け取った人の端末が、この状態を見つけて、尋ねる。
- 見つける条件（`data/sharingHandoffSync.ts`の`takenOutOf`。引き継いだitemの`dropped`〔20.8〕と同じ
  所で求め、viewの`setAside`に入れる）: 申し出が`accepted`で、受け取った側が自分で、`takeover`では
  ない。この端末が、その申し出の分の実行列の出し入れを済ませている。その日のrouteをserverと比べ
  終えている。itemが端末にあり、用が済んでいない（購入の記録の判断を待っている間も、除く）。
  そのうえで、自分の実行列に無い。この端末が実行列を書き換えている間は、前の結果を保つ。
- 質問（`components/SharingReturnHost.tsx`。引き継ぎの質問と同じ枠。利用者の操作が終わってから開く）:
  題は「受け取ったアイテムが、実行リストから外れています」。渡した人ごとに、itemを並べる。答えは3つ。
  - 「受託を終える」: 申し出を`done`にする（`answerHandoff`の`done`）。つながっていない間は、押せない
    （理由を、質問の中に出す）。
  - 「実行リストへ戻す」: 外す前の位置へ、入れ直す（引き継ぎの`putBack`と同じ処理。つながって
    いなくても、できる）。受託は続く。
  - 「後で決める」（Escapeも同じ）: 何も変えない。同じitemについては、もう尋ねない（実行列へ戻して、
    もう一度外した時は、もう一度尋ねる。appを開き直した時も、もう一度尋ねる）。
- 受託アイテムのwindow: 外れているitemの行に、「実行リストから外れています。…」の文を出し、
  「位置を決める」の代わりに「実行リストへ戻す」を出す（実行列に無いので、位置は決められない）。
- 渡した人への知らせ: 自分が渡した申し出が`accepted`から`done`へ変わった時に、itemが、受け取った人の
  実行列に無く、自分の実行列にも無く、用も済んでいなければ、渡した人の端末が、「〜さんが、「…」の
  受託を終えました。〜さんの実行リストには入っていません。回るときは、あなたの実行リストへ入れ直すか、
  別のメンバーへ渡してください。」と出す（`domain/handoffTexts.ts`の
  `handoffEndedUnheldNoticesBetween`）。受け取った人のrouteが、まだ届いていない場合は、出ない
  （確かめられないため）。itemは、自動では、渡した人の実行列へ戻さない。

段7で作ったもの（2026-12-18。実行計画11.22。rulesは、変えていない）:

- iconの数（`components/SharingSyncIndicator.tsx`）: 受託アイテムが1件以上あるとき、iconの上の辺の
  中央に、紫の四角で「託N」と出す（自分宛ての申し出の印「渡」は左下、未読の点は右上、状態の印は
  右下で、重ならない）。iconの名前（`aria-label`）にも「受託アイテムがN件あります」と入れる。
- panelの入口（`SharingHandoffSection.tsx`）: 「受け渡し」の節に、「受託アイテム（N件）」のbuttonを
  置く。押すと、windowが開き、panelは閉じる（windowと、位置を決める画面を開いている間、panelは
  閉じたままにする）。windowを閉じると、panelを開き直し、この入口へfocusを置く（入口が無くなって
  いれば、panelへ。`SHR-DEC-105`）。windowの上の、位置を決める画面を閉じたときは、開かない。
- window（`SharingEntrustedHost.tsx`の`EntrustedWindow`）: 行ごとに、appのitemのcard
  （`ShoppingItemCard`。focus modeと同じ見え方。購入状態、金額、メモを、その場で変えられる。内容は、
  今までどおり、共有を作成した人だけが変えられる）、
  「〜さんから受け取りました」、「位置を決める」「別のメンバーへ渡す」「受託を終える」。cardの
  長押しmenu（編集、削除）は、windowでは開かない。限数の「残り」の印（「託 残り3」）は、段8で足した（19.7）。
- 「受託を終える」は、申し出を`done`にする（`answerHandoff`の`done`。段4からある操作）。できなかった
  ときは、理由の文を、window内に出す。「別のメンバーへ渡す」は、段6の相手を選ぶdialogを、そのitemで
  開く。
- 購入の記録を変えたときの自動の`done`（`SHR-DEC-102`で、段8から、この段へ移した）:
  - 同期のsession（`data/sharingSync.ts`）が、端末での変更から、購入の記録の変更を作ったときに、
    受け渡しのsession（`data/sharingHandoffSync.ts`の`purchaseChanged`）へ、そのitemと、変える前、
    変えた後の購入状態（と、限数で買った数）を伝える。どの画面で変えても、同じ経路を通る（window、
    list、focus mode）。伝えるのは、購入状態か、限数で買った数（`limitedPurchasedQuantity`）が、
    この端末で最後に置いた状態から変わったときである（serverが古い状態のままの間に、金額だけを
    変えても、購入状態の変更とは数えない）。金額とメモだけの変更（これらも、購入の記録として
    送る）、内容（titleなど）の変更、ほかの人の変更では、伝えない。
  - 受け渡しのsessionは、伝えられた変更を、すぐには判断しない（`SHR-DEC-118`、`119`。循環クリックは、
    途中の状態を通るため）。itemごとに、最初の変更の前の状態と、今の状態を覚え（保存はしない）、
    最後の変更から約3秒（`HANDOFF_PURCHASE_SETTLE_MS`）、次の変更が無ければ、判断する。受託アイテムの
    windowを開いている間（`keepEntrusted`。windowが、開いたときと閉じたときに伝える）は、判断せず、
    閉じたときに、まとめて判断する。itemが、serverの持つ状態へ戻ったとき（1周して「未購入」へ戻った、
    serverが断って端末が戻した）は、その状態を「今の状態」とする。
  - 判断（`domain/handoffs.ts`の`purchaseDealsWithItem`。`SHR-DEC-107`、`SHR-DEC-122`）: 今の状態が
    「購入済」「売切」「欠席」のどれかで、最初の変更の前の状態から、購入状態が変わっていれば、
    「用が済んだ」とする。「未購入」「後回し」「遅参」「限数」で落ち着いたときは、何もしない。
    限数は、段7では「用が済んだ」に入れていたが、段8で外した（`SHR-DEC-122`。予定の数を買い終えて
    「購入済」になるまで、受託が続く。限数のまま、買った数だけを変えたときも、何もしない）。
  - 判断を待っている間、「用が済んだ」となる見込みのitemは、一覧の`leaving`に入る。windowは、その
    行に「閉じると、この一覧から外れます」と出す。
  - 「用が済んだ」となったら、受け渡しのsessionは、そのitemの、自分が受け取った`accepted`の
    申し出を、「片付ける予定」として
    覚える（`domain/handoffs.ts`の`noteHandoffsFinished`。申し出のIDと、そのときの版）。つながって
    いれば、すぐ`done`を書く。つながっていなければ、端末の記録（`sharingRoomState`の
    `handoffs/{roomId}`の`finishing`。今ある記録に、任意の項目を1つ足した。databaseのversionは、
    変えていない）に残し、つながった後に書く。appを開き直しても、残っている。
  - 申し出が、ほかの理由で`accepted`でなくなったとき（別の端末が`done`にした、消えた）は、予定を
    捨てる。書込が失敗したときは、5秒より後の、次の機会（申し出の一覧が届いたときなど）に、もう一度
    試す（利用者へは、知らせない。`SHR-DEC-078`）。
  - 「片付ける予定」に入った申し出は、その時から、受託アイテムの一覧と数に入れない
    （`describeHandoffs`。`SHR-DEC-108`）。つながっていない間も、再読み込みの後も、同じである。
    windowには、つながっていない間、「購入状態を変えて一覧から外れたことは、つながった後に、
    メンバーへ伝わります。」と出す。
  - 待っている変更は、保存しない。windowを開いたままappを終えたとき、約3秒の待ちの間にappを終えた
    ときは、判断が行われず、受託が残る（次に購入状態を変えるか、「受託を終える」で外れる）。
- 段7で作らなかったもの: 限数の「残り」の表示と、今回の購入数の入力。段8で作った（19.7の
  「段8で作ったもの」）。

### 19.7 限数のitemの引継ぎ

今の動き: 限数（購入状態`LimitedPurchase`）は、予定の数量のうち一部だけ買えた状態で、済みとして
数える（実行列とfocus modeで「残り」になるのは、未購入・後回し・遅参だけ。
`utils/executionVisitIndex.ts`、`features/space-navigation/domain/statusSegments.ts`）。実購入数の
入れ直しは上書きで（`utils/purchaseQuantity.ts`）、残りの数量は、どこにも出ていない。つまり、今の
ままでは、限数のitemを受け取った人の実行列とfocus modeで、そのitemは「済み」に見える。受け取った人が
見落とさないよう、次を足す（`SHR-HAND-012`〜`014`、`SHR-DEC-054`、`SHR-DEC-055`）。

1. 成立した申し出（`accepted`）のitemは、受け取った側の端末で「引継ぎ中」とする（画面の語は
   「受託アイテム」）。限数のitemの行に、「託 残り3」（予定の数量から実購入数を引いた数。
   `SHR-DEC-121`。設計の時点の案は「引継ぎ 残り3」）の印を出す。
2. 受け取った側が、そのitemを「購入済」「売切」「欠席」にしたら、端末が申し出を`done`にする（19.6）。
   限数のまま買い足しただけでは、`done`にしない（`SHR-DEC-122`。予定の数を買い終えるか、別のmemberへ
   渡すまで、受託が続く）。買い終えられなかった場合は、受け取った側が「受託を終える」を押して`done`に
   する。別のmemberへ、続けて渡すこともできる。
3. 限数の入力の画面（`LimitedPurchaseDialog.tsx`）は、引継ぎ中のitemに限り、「これまで2、今回の
   購入数」を入れると合計を求める形を足す。合計が予定の数量になれば、今の「購入済として保存しますか」
   へ進む。引継ぎ中でないitemの入力は、変えない。
4. 「事後通販･頒布可否確認」の画面（`PostEventDistributionCheckDialog.tsx`）に、共有中のeventで
   だけ、「記録後誰かに渡す」button（`SHR-DEC-124`。設計の時点の案は「渡す」。下では、「渡す」buttonと
   書く）を足す。押すと、回答を記録したうえで、「メンバーへ渡す」の相手選びを開く。
   buttonを出すのは、対象に、限数で、自分の実行列にあるitemが含まれるときである。対象が複数のとき
   （スペースの中のitemをまとめて確認する形）は、選んでいるitemのうち、その条件に合うものを渡す。
   - この画面は、今、2つの場所で開く。focus mode（`FocusMode.tsx`）と、listの画面の「実行」modeの
     実行列（`ShoppingList.tsx`）である。どちらも、限数の数量を入力して限数になった時と、売切に
     した時に開く。スペースの中のitemをまとめて限数・売切にした時も開く。
   - 「渡す」buttonは、2つの場所の両方で出す。売切だけが対象のときは、出さない。
   - 設定で確認を止めているとき（「事後通販･頒布可否確認を有効化」がOFF）、内容確認中、listの
     「編集」modeでは、この画面が出ない。その場合は、行の操作から渡す（19.4）。
   - 購入の記録の流れに、新しい確認の画面は足さない。
   - 画面は、共有を知らない形を保つ（10.3の、この画面の扱いと同じ）。「渡す」を出すかどうかと、
     押したときの動きは、新しい境界（port）で渡す。
5. 引継ぎ中のitemを、受け取った側のfocus modeと実行列で「残り」として扱う（未訪問として数える）。
   これは、買い物の操作の中心の計算（`executionVisitIndex`、`statusSegments`）に触れるので、1〜4が
   動いた後の、別の段にする（計画書の段9。2026-12-19に作った。下の「段9で作ったもの」）。

段8で作ったもの（2026-12-19。1〜4）:

- 残りの数と、印の文（`domain/handoffMarks.ts`の`entrustedRemaining`、`entrustedRemainingText`、
  `entrustedRemainingLabel`。listの行が起動時に読むfileなので、小さく保つ）。残りは、購入状態が限数で、
  買った数が1以上、予定の数量より小さい整数のときだけ求める。買った数が未入力の限数（「-/3」）では、
  印を出さない（`SHR-DEC-126`）。
- 行の印（`SharingHandoffMark.tsx`の`SharingEntrustedRemainingMark`）: `ShoppingItemCard`の、共有の印の
  並びのいちばん左に置く（listの行と、受託アイテムのwindowのcardは、同じcard）。追っているroomの外と、
  限数でないitemでは、contextを1つ読むだけで、何も描かない。限数のitemでは、そのitemが受託アイテムか
  どうかだけを購読する（`useItemHeldInTrust`）。紫の札に「託 残り3」と書き、`title`と、目に見えない文で
  「受託アイテムです。予定5のうち、残りは3です」と入れる。button、読み上げ用の領域ではない。
  focus modeのcardにも、出る（同じcardを使っている。2026-12-19の段8の記録では「共有の印が無いので、
  出ない」と書いていたが、誤りだった。下の「段9で作ったもの」）。
- 限数の入力（`LimitedPurchaseDialog.tsx`）: 開いている間だけ、そのitemが受託アイテムかどうかを読む
  部品（`SharingHeldInTrustProbe`。何も描かない）を置く。受託アイテムで、これまでに買った数（1以上、
  予定の数量より小さい）があるときは、「これまでの購入数 2」「今回の購入数」「合計 3 ／ 予定 5（残り 2）」の
  形で開く（`SHR-DEC-123`）。保存するのは、今までと同じ合計の値である（「これまで」＋「今回」）。合計が
  予定の数量と同じになれば、今ある「購入済として保存しますか？」へ、超えれば、今ある超過の確認へ進む。
  「合計で入力する」で、今までの形（実購入数）へ、「今回の購入数で入力する」で、元の形へ切り替えられる
  （入力欄は同じ要素で、切り替えた後、入力欄へfocusを置く）。受託アイテムでないitem、買った数が無い
  item、追っているroomの外では、今までの形のままである。この部品は、機能フラグがOFFのbuildには
  入らない。
- 「記録後誰かに渡す」（`SharingHandoffAfterCheckButton`）: 「事後通販･頒布可否確認」の画面に、操作を
  1つ足せる口（`extraAction`。画面は、それが何かを知らない）を作り、`ShoppingList.tsx`と`FocusMode.tsx`が、
  共有の操作（`components/postEventHandOver.tsx`。機能フラグがOFFのbuildでは、無い）を渡す。buttonは、
  追っているroomの中で、相手を選ぶdialogを開ける場所（同期のicon）があり、選んでいるitemに、限数で、
  この端末の実行列（共有している日）にあるものがあるときだけ描く。押すと、「記録」と同じ記録をして
  画面を閉じ、そのitemで、相手を選ぶdialog（19.4）を開く。売切だけのとき、実行列に無いitemだけのときは、
  出ない（行の操作から渡す）。headerを隠す設定のときも、出る（同期のiconは、headerが無い間、footerか
  画面の隅へ移り、dialogを描き続けるため。2026-12-19に、実際の画面の試験で確かめた。最初に「headerを
  隠しているときは、出ない」と書いたのは、誤りだった。計画書11.26）。同期のiconが画面に無いのは、
  共有を止められて読むだけになったevent（`sharedEventReadOnly`）と、iconのcodeを読み込み終える前の
  短い間だけである。
  - 限数かどうかは、itemの今の状態で決める（2026-12-19に直した。計画書11.28）。画面は、開いたときの
    itemを持ち続ける。focus modeで、地図のマスから一時的に開いたスペース（全フェーズの表示）の
    「全売切」は、限数だったitemも売切にしたうえで、押す前のitemのまま、画面を開く。開いたときの
    状態で決めていたので、売切にした直後のitemに、buttonが出ていた。`ShoppingList.tsx`と
    `FocusMode.tsx`が、itemを読み直す関数（どちらも、今ある`getLatestItemById`）を、共有の操作を作る
    関数（`postEventHandOverFor`）へ渡し、buttonは、読み直したitemで決める。listの「全売切」と、
    focus modeの訪問先の「全売切」は、限数のitemを変えず、画面にも出さないので、buttonは出ない。
- 受託アイテムのwindowの説明の文を改めた（`SHR-DEC-125`）。

段9で作ったもの（2026-12-19。5。`SHR-HAND-014`、`SHR-DEC-127`〜`130`。計画書11.29）:

- 共有を知らない側の言葉: 「引継ぎ中のitem」（carried-over items）の集合。この端末の利用者が、ほかの人
  から引き継いで、まだ用を済ませていないitemのIDの集合で、誰が、なぜ引き継いだかは、持たない。
  - `utils/carriedOverItems.ts`: 型`CarriedOverItemIds`（`ReadonlySet<string>`）、何も無いときの
    いつも同じ空の集合`NO_CARRIED_OVER_ITEMS`、残りの数`carriedOverRemaining(item, ids)`。残りの数は、
    itemが集合にあり、購入状態が限数で、買った数が1以上、予定の数量より小さい整数のときだけ、
    予定の数量 − 買った数。ほかは0（印「託 残りN」を出す条件、`entrustedRemaining`と同じ）。
  - `app/state/carriedOverItems.ts`: 集合を渡すcontext（`CarriedOverItemsContext`。既定は空の集合）と、
    読むhook（`useCarriedOverItemIds`）。`itemEntryRules.ts`と同じく、共有を有効にしたbuildと試験でだけ
    contextを読む。ほかのbuildでは、何も読まずに、空の集合を返す。
- 共有の側: `SharingMarkScope`（画面全体を包んでいる、今ある部品。`SharingPurchaseMark.tsx`）が、
  追っているroomの受託アイテム（`RoomHandoffView.entrusted`）のIDの集合を、そのcontextで渡す。
  追っているroomと、この集合は、1つの購読で読む（`useFollowedRoomScope`。同期の状態の購読は、今までと
  同じく、画面全体で1つである。今ある試験が、それを見ている）。集合は、中身が変わるまで同じobjectで、
  何も無い間は、いつも同じ空の集合である。集合が変わったときに描き直るのは、この部品と、contextを読む
  所だけである（footer、スペース一覧、focus mode。listの行は、描き直らない）。roomを追い始めた・
  やめたときに、下の画面を作り直さない。`src/App.tsx`は、変えていない。
- 数え方を変えた所（どれも、空の集合のときは、今までと同じ結果になる）:
  - `utils/executionVisitIndex.ts`（focus modeのfooterの2つの数）: 「残りの合計」に、単価 × 残りの数を
    足す。「購入済み」の数に、数えない。集合が変わったときは、2つの数だけを、全itemから求め直す
    （訪問先の並びと、その差分の計算は、集合によらない）。
  - `components/SummaryBar.tsx`（実行列のfooter）: 同じ数え方。
  - `features/space-navigation/domain/statusSegments.ts`（スペース一覧の区分）: 限数で、買った数が
    入っているitemは、集合にあれば「unvisited」（未購入）、無ければ「completed」。買った数が未入力の
    限数は、今までどおり「limited」（限数未入力）。`buildNavigatorEntries.ts`と
    `navigatorEntriesProjector.ts`は、集合を受け取って渡す。集合が変わったときは、差分でなく、全部の
    entryを作り直す（集合は、受け渡しが成立・終了したときにしか変わらない）。
  - `features/map/domain/focusCellState.ts`（focus modeの地図のマス）: 同じ区分で、マスを「済」に
    しない。集合が変わったときは、全部のマスを求め直す。
  - `components/focus/FocusModePanels.tsx`（訪問先の見出しの色）と、
    `components/focus/FocusModeStateViews.tsx`（終わりの画面の件数）: 同じ区分。
  - 集合を読んで渡す所: `FocusMode.tsx`（訪問先の索引へ）、`FocusModeMapCanvas.tsx`（マスの計算へ）、
    `useExecutionSpaceNavigator.ts`、`useFocusSpaceNavigator.ts`（スペース一覧へ）。
- 変えていない所（`SHR-DEC-129`と、段の範囲）: スペースを離れるときの確認と通知
  （`navigationGuard.ts`、`FocusMode.tsx`の「チェック漏れ」）、次へ進むbuttonの点滅、focus modeの
  一時巡回の「残りスペース」の一覧（`opportunisticNavigation.ts`。未購入・後回し・遅参のitemだけを
  並べる）、訪問先の順、phaseの切り替え、再開の位置、list（編集mode）の絞り込み。
- focus modeのcardの印（`SHR-DEC-130`）: focus modeのcardは、listの行と同じ`ShoppingItemCard`なので、
  段8で足した`SharingEntrustedRemainingMark`が、そのまま出る。段9では、codeを足していない（上の
  「focus modeのcardには、共有の印が無いので、出ない」は、確かめずに書いた誤りだった）。

変えないもの:

- 渡した側の購入の記録（「限数 2/5」）は、そのまま残る。受け渡しで、購入状態は変わらない。
- memberごとの購入数は、持たない（要件7章の「希望者別の数量、委託、代理購入、再配分」「精算」は、
  対象外のまま）。「誰が」の印は、最後に記録した人を示す。
- 実購入数は、合計の値として送る。2人が同時に記録すると、今の競合の扱い（要確認）になる。
- `ShoppingItem.assignedTo`は、使わない。

### 19.8 受け渡しの、場合ごとの扱い

「A」は渡す側、「B」は受け取る側である。

| 場合                                                       | 扱い                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bが応じない                                                | 申し出は`open`のまま残る（期限は無い）。Aは、取り消せる。Aの実行列は変わらない                                                                                                                                                                                                                         |
| 「誰でも」の申し出を、2人が同時に受けた                    | 先に届いた1人だけが通る。もう1人には「先に受けた人がいます」と示し、実行列を変えない                                                                                                                                                                                                                   |
| Bが受けたとき、Aがつながっていない                         | Bの実行列には入る。Aの実行列は、Aがつながった時に外れる。それまでは、Bの行に「重複」の印が出る                                                                                                                                                                                                         |
| Aが渡した後に、もう一度自分の実行列へ入れた                | そのままにする（外さない）。「重複」の印になる                                                                                                                                                                                                                                                         |
| Bが、位置を決める画面を、決めずに閉じた                    | itemは、仮の位置のまま、Bの実行列に残る。受託アイテムのwindowから、もう一度開ける                                                                                                                                                                                                                      |
| 受け取ったitemの場所が、表示中の地図に無い                 | 地図では決められない。スペース一覧を元にした画面で決める                                                                                                                                                                                                                                               |
| Bが、受託アイテムを「受託を終える」で外した                | 申し出が`done`になる。itemは、Bの実行列に残る（実行列から外すのは、今までの操作で行う）                                                                                                                                                                                                                |
| Bが、受け取ったitemを、用が済む前に、実行列から外した      | Bの端末が尋ねる（19.6）。「受託を終える」なら、申し出が`done`になり、Aへ知らせが出て、Aは、自分の実行列へ入れ直すか、もう一度渡せる。「実行リストへ戻す」なら、外す前の位置へ戻り、受託が続く。「後で決める」なら、何も変わらない（受託アイテムのwindowの行に、外れていることが出る）                  |
| Bが、受託アイテムを、続けてCへ渡した                       | Cが受けたら、Bの端末が、Bの実行列から外し、元の申し出（AからB）を`done`にする。Cが断れば、Bの受託のまま残る                                                                                                                                                                                            |
| Bの用が済む前に、Aが、同じitemをもう一度渡そうとした       | 出せない（「Bさんへ受け渡し済みです」のように、理由を示す）。Bが用を済ませると、出せる。実行列へ直接入れることは、できる                                                                                                                                                                               |
| 申し出の日が、日ごとの設定に無い（hostが日を消した、など） | 端末が、その申し出を使わない（画面に出さず、実行列も変えない）。rulesは、日を検査しない                                                                                                                                                                                                                |
| つながっていないまま、appを開き直した                      | 端末の控えから、自分宛ての申し出、受託アイテム、限数の残りを示す。操作と、実行列の出し入れは、つながってから行う                                                                                                                                                                                       |
| 申し出の対象のitemを、hostや追加した人が消した             | 申し出は使わない。削除を見つけた関係者の端末が、申し出の文書を消す                                                                                                                                                                                                                                     |
| AまたはBが退出した、removeされた                           | 関係する申し出を、退出・removeの書込の中で消す。残った人へ、お知らせを出す（Aが渡したitemを受け取ったBがいなくなったときは、Aへ「実行リストへ自動では戻りません」と知らせる。itemは、自動では戻さない）。消し残りは、active memberでない人の申し出として、端末が無視し、残った当事者かhostの端末が消す |
| roomが終了した、期限が切れた                               | 申し出と受託アイテムの表示を消す。hostの終了の後始末が、roomの申し出を全部消す                                                                                                                                                                                                                         |
| 別のtabが送受信を担当している                              | そのtabでは、受け渡しの操作を出さない（共有中のeventを編集できないため）                                                                                                                                                                                                                               |
| 同じaccountを2台で使っている                               | 2台とも、それぞれ、自分の側の出し入れを行う（実行計画11.13）。serverに残るrouteは、今の決まり（後から送った方が残る）に従う                                                                                                                                                                            |
| 対象の日が、hostの日ごとの設定に無い                       | 今と同じく、その日のrouteは送れない（未送信として示す）。受け渡しは、対象の日が設定にあるときだけ申し出られる                                                                                                                                                                                          |
| つながっていない                                           | 申し出る、受ける、断る、取り消すは、できない（理由を示す）。届いていた申し出の表示は、最後に受け取った内容で残す                                                                                                                                                                                       |

段10で作ったもの（2026-12-19。`SHR-HAND-016`、`SHR-DEC-131`〜`133`。計画書11.30。rules、共有専用の
databaseのversion、`ShoppingItem`・XLSX・backupの形は、変えていない。共有機能の外のcodeは、変えて
いない）:

- 退出、remove、終了での削除（`data/roomService.ts`。細部は、protocol 5.7の「段10で確定した細部」）:
  - `leaveRoom`は、自分のrouteの一覧の後に、roomの申し出を一覧で読み、自分が当事者（渡す人、受け取る人、
    「誰でも」の申し出を受けた人）のものを、退出の書込に入れる。`removeMember`は、対象のmemberの分を、
    removeの書込に入れる。`closeRoom`は、memberの削除の前に、roomの申し出を全部消す。
  - 1つの書込に入れる申し出は、100件まで（`MEMBER_HANDOFF_WRITE_SIZE`）。超える分は、先に消す。
  - memberの退出の書込が、もう無い申し出を含んでいて断られたときは、一覧を読み直して、1回だけ
    やり直す。
  - serverの口（`SharingServerApi`）は、`leaveRoom`の入力へ`handoffIds`、`removeMember`へ引数
    `handoffIds`を足した（どちらも、省くと今までと同じ）。試験用のserver（`sharingFakeServer.ts`）は、
    rulesと同じく、memberによる、無い申し出・当事者でない申し出の削除を断る。
- hostの端末による、当事者が1人も残っていない申し出の削除（`domain/handoffs.ts`の
  `abandonedHandoffIds`、`data/sharingHandoffSync.ts`）。今までの片付け（`SHR-DEC-092`）と同じく、
  その状態が10秒続いた後に消す。状態（`done`など）は、問わない。
- 残った人へのお知らせ（`SHR-DEC-131`。`domain/handoffTexts.ts`の`handoffDepartureNotices`、
  `data/sharingHandoffSync.ts`の`tellDepartures`）:
  - 端末が使っていた申し出が、使われなくなった（文書が消えた、または、当事者がmemberでなくなった）
    ときに、その申し出を10秒だけ覚えておき、その間に、当事者がmemberの一覧からいなくなったら、
    お知らせを出す。申し出の一覧とmemberの一覧は、別々に届くので、どちらが先でも同じ結果になる。
    当事者が全員roomにいるまま消えた申し出（取り消し、片付け）では、出さない。
  - `open`で、自分が出した申し出: 「（相手）がルームからいなくなったため、「（item）」の受け渡しの
    申し出は、無くなりました。」（appの通知も出す）。`open`で、自分が答えられた申し出: 同じ文（panel
    だけ）。
  - `accepted`で、自分が渡した側: 「「（item）」を受け取った（相手）が、ルームからいなくなりました。
    このアイテムは、あなたの実行リストへ自動では戻りません。必要なときは、入れ直してください。」
    （appの通知も出す）。`accepted`で、自分が受け取った側: 「「（item）」を渡した（相手）が、ルームから
    いなくなりました。受託アイテムから外れますが、あなたの実行リストには残ります。」（panelだけ）。
  - `declined`、`cancelled`、`done`の申し出と、自分が当事者でない申し出では、出さない。自分がroomから
    いなくなったとき（外されたとき）も、出さない。名前は、端末が最後に見たmemberの一覧から取る。
  - 読み上げ用の領域は、足していない（今あるお知らせの一覧と、appの通知を使う）。
  - appの通知は、画面に1つだけ出て、後のものが前のものを置き換える。同時に出るときは、渡したitemを
    受け取った人がいなくなったお知らせ（利用者の操作を求める）を、最後に出して、画面に残す。
- 退出の確認の文（`SHR-DEC-132`。`components/RoomDetail.tsx`、`sharingUi.tsx`の`ConfirmGroup`）:
  追っているroomの、自分が出した申し出と、自分だけに宛てた申し出の数、受託アイテムの数を数え
  （`handoffsLeavingWith`）、どちらかがあるときだけ、確認の問いの下に、1つの段落で足す
  （`handoffLeaveNote`）。段落は、確認のgroupと「やめる」のbuttonの説明（`aria-describedby`）に入る。
  「誰でも」宛ての、ほかの人の申し出は、退出しても残るので、数えない。「この端末の結び付けを外す」と、
  終了の確認には、足さない。そのtabがroomを追っていないときは、数が分からないので、足さない。
- 診断情報（`SHR-DEC-133`。`domain/diagnostics.ts`）: roomごとに「アイテムの追加: （状態） / 自分が追加
  N件」の行を足した。状態は、`open`、`own-limit`、`room-limit`、`unready`。件数は、自分のmember文書の
  `addedItemIds`の数（消したitemも数える。上限が数えるものと同じ）。hostの端末では、「-」と出る
  （上限が関係しないため）。
- 読み書き回数の測定（`firebase/measure/measure-emulator.mjs`）へ、memberによる追加、受け渡し、全員の
  routeの監視、申し出の監視、退出での削除、終了の前の一覧の読取を足した（運用計画8.6）。

### 19.9 変えないもの（回帰として確かめる対象）

- 共有していないevent、共有を無効にしたbuildの、すべての動き。
- hostの端末の、追加・内容の変更・削除・表からの「アイテム更新」。
- 購入の記録の同期（競合、要確認、outbox、結果不明）、「誰が」の印。
- 地図・hall・日ごとの設定の配布、routeの送信と閲覧、別の端末での復旧。
- 他のmemberの実行列の印とfilter（受け渡しの表示を足す以外）。
- 端末のeventの形（`ShoppingItem`、`executeModeItems`）、XLSX、backup、共有専用databaseのversion。
- room文書の形と、作成のdialog、roomの画面（追加の許可の設定を持たないため）。
- 限数の、引継ぎ中でないitemの扱い（済みとして数える、上書きの入力）。
- 「事後通販･頒布可否確認」の画面の、共有していないeventでの形と、開く条件。
- 地図のスマート挿入の設定と、今の動き。スペース一覧の、ふだんの形。
- listの画面の、列の移動と並べ替えの条件（「編集」modeだけ）。例外は、位置を決める画面だけである。
- 同期のiconの、今の数字（要確認、未送信の件数）と色。
- 送受信は1つのtab、という決まり。

### 19.10 確かめていないこと

この章の内容は、どれも、appを動かして確かめていない（計画書13章）。実装の段で確かめる点は、次の
とおりである。

- rulesが、Firestoreのrulesの制約に収まること。`handoffId`の長さと、使える文字（protocol 6.3）。
- focus modeで、表示している場所のitemが、外からの変更で実行列を出入りしたときの動き。listの画面が
  「実行」「focus」modeのときに、外からの変更で実行列が変わった場合の表示（別の端末での復旧は、同じ
  口を使うが、その確認は、開始の時の1回だけである）。
- 1つの保存に、追加と、ほかの変更が同時に入る経路が、memberの1件追加の中にあるか（あれば、断られた
  ときの巻き添えが残る）。
- 地図のスマート挿入の位置の選択を、既に実行列にあるitemの入れ直しに使えるか（今の実装は、まだ
  実行列に無いitemを前提にしている）。
- スマートフォンの幅で、2列の画面と、受託アイテムのwindowが収まるか。同期のiconに、2つの数字を、
  狭いheaderで出せるか。
- 「事後通販･頒布可否確認」の画面で、対象が複数のとき（まとめて限数にした時）の、「渡す」の形
  （選んでいるitemを、1回の相手選びでまとめて渡す形で書いた）。
- 読み書き回数は、段10で、emulatorで測った（運用計画8.6。実際のFirestoreでは、測っていない）。性能は、
  測っていない（性能未確認。測らないと決めた）。
- 文書へ落とすときに残った10点は、2026-12-17に決まった（`SHR-DEC-057`〜`064`。実行計画11.5）。
  決まった内容も、appを動かして確かめたものではない。

## 20. 中断したmemberのrouteの引き継ぎ（`sharing-fs-v4`）

2026-12-23決定。**実装した**（同じ日。段1〜段8。各節の「段Nで作ったもの」「段Nで作った分」。段取りは、
実行計画11.40）。その後、実装を決定と1件ずつ突き合わせて、14点を決め直し、直した（20.12。
`SHR-DEC-234`〜`247`）。各節の文と20.12が食い違うときは、20.12を正とする。productionは、
`sharing-fs-v3`のままである（test用projectでの確認と、切り替えは、行っていない）。要件は4.16
（`SHR-TAKE-001`〜`028`）、
決定は`SHR-DEC-164`〜`247`、server契約は[protocol](./sharing-feature-protocol.md) 3.13、3.14、4.6、5.12に
ある。決定の経緯、事例、画面の流れ、段取りは、
[引き継ぎの計画書](./sharing-feature-route-takeover-plan-20261222.md)（この章では「計画書」）にある。

この章のうち、まだ作っていない部分は、sourceと文書を読んで決めたもので、appを動かして確かめたものは無い
（20.11）。fileの名前は、commit `e45a00c`のものである。まだ作っていないfileの名前は、案である。

### 20.1 方針

19.1の8点を、そのまま守る。加えて、次を守る。

1. 中断した人のrouteと実行列を、ほかの人は書かない（`SHR-ROUTE-001`）。引き継ぎは、引き継ぐ人が、自分の
   実行列と自分のrouteを変える操作にする。中断した人の実行列は、本人が戻ったときに、本人の端末が直す。
2. 中断の印は、鍵ではない。印が付いている間も、本人の端末の操作を止めない（`SHR-DEC-170`）。
3. 今の受け渡し（19.3〜19.8）の仕組みを、できるだけそのまま使う。引き継いだitemは、受託アイテムとして
   扱い、数、一覧、位置を決める画面、限数の「託 残りN」、「残り」の扱いを、作り直さない。
4. 距離の計算は、画面の操作を止めない場所（worker）で行う（`SHR-NFR-012`と同じ考え方）。
5. 新しい表示に、読み上げ用の領域は足さない（`AGENTS.md`の2026-12-16の節）。

### 20.2 設計で決めた点

計画書が「設計で決める」とした点を、次のとおりに決めた（実装者の判断。2026-12-23）。

- 引き継ぎの記録と、今の「引き受ける」の区別: 申し出の`kind`に、新しい値`takeover`を足す（protocol 3.13）。
  項目を足して区別する形にしなかったのは、`kind`を見る今のcode（受け取った側の求め方、端末の出し入れ）が、
  `give`でないものを`take`と同じに扱う形で書かれていて、`takeover`を足すだけで、受け取った側の求め方が
  合うためである。持ち主の端末の動きだけを、`takeover`で分ける（20.4）。
- 持ち主が「全部残す」を選んだことの記録: 申し出の文書に、`holderKept`を足す（protocol 3.13）。引き継いだ人へ
  通知する（`SHR-DEC-197`）には、serverに見える変化が要るためである。計画書7.4の「答えを、serverには
  記録しない」は、同じaccountの別の端末が、この値を見て確認を省くことはしない、という意味に改める
  （`SHR-DEC-202`は保つ。尋ねる対象の求め方は、20.7。初めの実装は、この値がtrueの記録を、どの端末でも
  尋ねる対象から除いていて、この文と合わなかった。20.12で直した）。「全部外す」は、記録しない（持ち主の
  routeから消えることで分かる）。
- 距離の計算を行う場所: 新しいworker（`worker/takeoverOrder.worker.ts`）で行う。地図の展開のworkerとは
  分ける（入力と寿命が違うため）。workerを使えない環境では、画面のthreadで、小分けにして行う。
- 始点を変える操作の形: 方式を選ぶ画面の地図に、「歩き始める場所を選ぶ」のbuttonを置く。押している間
  だけ、マスを押すと、そのマスが始点になる（1回選ぶと、buttonは元に戻る）。範囲を選ぶ操作（引き継ぐ
  画面の地図で、マスを押して選ぶ・外す）とは、画面が別で、buttonの状態でも分かれる。mouseとkeyboardの
  どちらでも行える（buttonと、地図のマスへのfocusは、位置を決める画面の地図と同じ作りを使う）。
- 5.4の作り（`SHR-DEC-218`〜`222`）の段への割り振り: 通知（`219`）は段3、一部を返す（`220`）と、外す・
  「受託を終える」を返すことにする（`221`）は段6、「元に戻す」（`222`）は段4、hallの順（`218`）は段5。
- 印を外す操作の形（段1の後で改めた。commit `c340115`）: 印を外すことを、文書の削除ではなく、更新にした
  （`clearedByUid`と`clearedAt`を書く。protocol 3.14）。削除では、誰が外したかが残らず、`SHR-TAKE-003`の
  「誰が外したかを示す」を満たせないためである。付け直すときは、同じ文書を、作るときと同じ形へ戻す。
  文書の削除は、片付け（退出、remove、終了）だけで行う。
- 印の控えを、端末に保存しない（段2）: 印の一覧は、tabの記憶にだけ持つ。つながっていない間は、最後に
  受け取った内容を表示し、appを開き直した後は、serverとつながるまで、印を表示しない。印の操作も、
  引き継ぎも、つながっているときだけ行える（`SHR-DEC-217`）ので、控えから始めて行えることが無いため
  である。受け渡しの申し出（控えを端末に持つ）とは、ここが違う。
- member欄の入口の形（段2）: 浮かせるmenuにせず、member欄のmemberをbuttonにし、押すと、欄の下に、その
  人の印の行が開く形にした（`aria-expanded`）。狭い画面でmenuの位置を決める作りと、panelのEscapeとの
  取り合いを避けるためである。確認のdialogは、panelの外（同期のiconの根）に描く。
- 「最近appの画面を見ている」の判定（段2）: member欄の表示と同じ、5分（`memberSeenRecently`）を使う。
  この章の前の版は「15分」と書いていたが、それは、行の印の「確認できていない」の条件で、別のものだった。
- 地図のマスの印（段2）: 中断した人だけが持っているitemは、「ほかの人が持っている」に数えない（15分
  確認できないmemberと同じ扱い。マスの枠は破線になり、頭文字に「止」を添える）。

### 20.3 中断の印（同期と表示）

段2で作ったもの（2026-12-23）:

- 文書の形と状態: `domain/pauses.ts`。文書を読む（6つのfield。形が違う文書は使わない）。使う印を選ぶ
  （対象の人がroomにいて、日がroomの日ごとの設定にあり、文書のIDが、その人と日のものであること。付けた
  人がroomにいなくても使う。`SHR-DEC-203`）。memberごとの、印がある日の一覧（`RoomPauseView`）。付ける、
  外すの書込の判断（印がある間は、付け直さない。印が無いときは、外す書込をしない）。
- 読み書き: `data/sharingPauseSync.ts`。`pauses`のlistenerを、申し出のlistenerと同じ時に張る（申し出を
  追わない端末では、印も追わない）。付ける、外すは、serverとつながっていて、listenerの内容が新しいとき
  だけ行い、outboxへ入れない（`SHR-DEC-217`）。書いた結果は、listenerを待たずに表示へ入れる。
  serverの書込は、`data/firebaseSharingApi.ts`の`setPause`と`clearPause`（どちらも、読んでから書く
  transaction）。
- 入口: 同期のpanelのmember欄（`components/SharingMembersSection.tsx`）。memberをbuttonにし、押すと、
  その人の印の行（「1日目：中断（Bさんが10:50に設定）」と「中断を外す」）と、表示中の日に印が無ければ
  「中断にする」（自分では「中断する」）が開く。表示中の日が無いとき（日のtabでないとき）は、付ける
  buttonを出さず、その旨を書く。ほかの日の印も、ここから外せる。
- 確認: `components/SharingPauseDialog.tsx`。確認は1回で、本人へ通知されることを示す。対象の人が、最近
  appの画面を見ているときは、1行を足す。送った後は、同じdialogに結果を出す。Escapeは、dialogだけを
  閉じ、focusは、押したbuttonへ戻る。「中断を外す」は、確認なしで行い、結果を、appの通知で出す。
- 表示: member欄の札（「中断」）と文。行の印（`components/SharingPlacementMark.tsx`）と地図の印
  （`features/map/canvas/cellMemberPlacements.ts`）は、印がある人の分を、破線の枠と「止」の文字にする。
  地図の印には、後から、斜めの線を足した（`SHR-DEC-238`。20.12）。
- 候補列のfilter（`domain/otherMemberPlacements.ts`）: itemが入っている実行列の日に印があるmemberの分を、
  隠す対象から外す（15分確認できないmemberと同じ扱い）。
- 本人の画面: 表示中の日に、自分の印がある間、1行に畳んだ表示（`components/SharingPauseLine.tsx`。
  「別のタブで共有中」と同じ場所）で「中断中です」と出し、その行に「中断を外す」と「詳細」を置く。
  ほかの日を表示している間は、出さない（`SHR-DEC-200`）。
- 通知とお知らせ（`domain/pauseTexts.ts`の`pauseNoticesBetween`）: 印の一覧の、前の内容との差から作る。
  最初に受け取った内容からは、作らない（appを開き直したときに、古い印の通知が並ばないようにする）。
  自分が付けた、外したものは、言わない（自分の画面が、その場で示すため）。付け直しは、`createdAt`の
  違いで見分ける。
- 読み上げ用の領域（`role="status"`、`aria-live`）は、足していない。

画面の語（2026-12-23、利用者が確定した。`SHR-DEC-204`。文の一覧は、
`docs/sharing-feature-route-takeover-texts-20261223.md`）:

- ほかの人が引き継いだitemは、画面では「引継済」と書く（初めの案は「取得済み」）。この文書と、要件、
  protocol、検証計画の「取得済み」は、計算の中の呼び名として、そのまま残す（画面に出る語は、「引継済」
  である）。
- 地図の升目は、画面では「セル」と書く（地図の画面の語。初めの案は「マス」）。距離の目安は、「約Nセル分」と
  書く。この文書と、検証計画の「マス」は、そのまま残す。
- 共有の画面（privacyの文面、退出の確認、参加者を外す確認）に出る文は、「参加者」と書く。同期のpanel、
  通知、引き継ぐ画面の文は、受け渡しの文と同じ「メンバー」と書く。
- 対象の日が、roomの日ごとの設定に無いときに断る文は、「この日は、まだルームで共有されていないため、
  中断にできません。ホストの端末が通信できるときに、共有されます。」とする。受け渡しの同じ場合の文
  （`HANDOFF_DAY_NOT_SHARED_TEXT`）も、同じ形に直した（「…ため、受け渡しできません。ホストの端末が…」）。
  日ごとの設定は、hostの端末が、eventの日から作って送り、日が増えると送り直す。この文が出るのは、hostの
  端末が、その日を、まだ送っていない間と、共有できる日の数（10日）、名前の長さ（40文字）を超える日だけ
  である。
- 要件の`SHR-DEC-219`と、引き継ぎの計画書の`RTO-DEC-56`にある通知の例（「まだ5件あります」）は、上の
  確定した文に置き換わる。

段3で作ったもの（2026-12-23）:

- 残りの計算（protocol 5.12）: `domain/takeovers.ts`の`describeRemaining`。「残り」「取得済み」
  「引き継がれていない残り」と、開いている申し出があって飛ばす分を、1回で求める。購入状態は、この端末が
  保存しているitemのもの（まだ送っていない、自分の変更を含む）を使う。その人のrouteを、この端末が
  まだ受け取っていないときと、serverとつながっていないときは、求めない（件数を出さない）。
- 件数の表示: 印がある人と日ごとの、残りと、引き継がれていない残りの件数を、申し出の表示用のdata
  （`RoomHandoffView.paused`）に持つ。member欄の印の行に、「残り2件（まだ、誰も引き継いでいません）」
  「残り9件（うち5件は、まだ引き継がれていません）」「残り9件（全部、引き継がれています）」「残りは、
  ありません」と出す。確認のdialogには、開いたときの残りを、「Aさんの、この日の残りは、14件です。」と
  出す（残りが分からないときは、出さない）。
- 同期のiconの印（`components/SharingSyncIndicator.tsx`。`SHR-DEC-214`）: 表示中の日に、引き継がれて
  いない残りがある人がいる間、iconの下の真ん中に、破線の枠と「止」を出す（日のtabでないときは、どの日の
  分でも出す）。中断した本人のiconにも出る。buttonの名前（`aria-label`）にも、その旨を足す。
  読み上げ用の領域は、足していない。

段4で作ったもの（2026-12-23。引き継ぐ画面への入口。画面は、20.5）:

- 付けた後の表示（`components/SharingPauseDialog.tsx`）: ほかの人を中断にしたときは、残りの件数を、
  「Aさんの、この日の残りは、14件です。」「…残りは、ありません。」と出す（残りが分からないときは、
  出さない）。自分が引き継げる分が1件以上あるときだけ、「残りを引き継ぐ」を出す（`SHR-DEC-175`。
  残りが0件のときに出さないのは、計画書の`RTO-ASM-14`）。押すと、dialogを閉じて、引き継ぐ画面を開く。
- member欄の印の行（`components/SharingMembersSection.tsx`）: ほかの人の、表示中の日の印で、引き継がれて
  いない残りが1件以上あるときだけ、「このルートを引き継ぐ」を出す。serverとつながっていない間は、
  押せない形（`aria-disabled`）にする。
- どちらの入口も、画面を描く場所（`SharingEntrustedHost`）が無い画面では、出さない。

後の段で作るもの:

- 本人が操作したときの確認（印が付いた日の、購入状態の変更、実行列の変更、受け渡しの操作の後に、
  「戻りましたか？ 中断を外しますか」を、1回出す。出したことは、印の`createdAt`と一緒に、tabの記憶に
  持つ。印が付け直されたら、もう一度出せる。操作そのものは、止めない）: 段6で作った（20.7の
  「段6で作った分」）。
- 「退出する」の確認（`components/RoomDetail.tsx`）の「中断する」と、退出、remove、終了での印の片付け
  （serverの書込は、段2で、印のIDを受け取れる形にしてある）: 段7。

### 20.4 引き継ぎの同期

段3で作った（2026-12-23）。引き継ぐ口と、返す口を呼ぶ画面は、段4で作った（20.5。「まとめて返す」の画面は、
段6）。実装者が決めた点は、各項の「（実装者の判断）」である。

- 読み書きは、今の申し出の同期（`data/sharingHandoffSync.ts`）へ足した。状態の計算は、`domain/handoffs.ts`
  と、新しい`domain/takeovers.ts`にある。新しいlistenerは、張らない（引き継ぎの記録は、申し出の文書で
  ある）。同期の口は、`remainingOf`（残りを求める）、`takeOver`（引き継ぐ）、`giveBackTakeovers`（返す）の
  3つである（`domain/syncState.ts`、`bridge/sharingBridge.ts`）。
- 引き継ぐ書込（`data/firebaseSharingApi.ts`の`takeOver`）: 1つのtransactionで、印の文書と、各itemの
  申し出の文書を読んでから、全部を書くか、何も書かない（実装者の判断。batchで書いて、断られてから読み直す
  形より、取れない理由を、その場で返せる）。印が無い、または、取れないitemが1件でもあれば、何も書かずに、
  読んだ内容を返す。1回の書込は100件までで、それを超える分は、100件ずつに分ける。後の分が通らなかった
  ときは、通った分を引き継いだものとして扱う。
- 引き継ぐ人宛て、または誰でも宛ての`give`と、自分が出していた`take`は、同じ書込の中で成立させる
  （`give`は普通の受け渡しとして、`take`は`takeover`として）。ほかの`open`の申し出があるitemは、
  画面が選ばせない（残りの計算が、飛ばす分として返す）。
- 引き継いだ人の側: `takeover`の成立は、今の「受け取った側」の扱いに、そのまま入る（受託アイテム、
  反映済みの記録）。実行列へは、今の口（`ExternalRoutePort`の`changeRouteItems`）で、日ごとにまとめて、
  hallの最後へ入れる。itemが、誰の操作で済んでも、記録を`done`にする（`SHR-DEC-197`。最後の変更の
  約3秒後。今の受託アイテムと同じ時）。
- 引き継いだ時点で、自分の実行列に既にあったitemは、端末に控える（`heldBefore`）。返したときに、
  その分は、自分の実行列から外さない（実装者の判断。自分でも買うつもりで入れていたitemを、消さない
  ためである）。自分が出していた`take`から変わった分は、控えない（申し出たときに入れたものなので、返せば
  外す）。
- 持ち主の側: `domain/handoffs.ts`の、成立を知ると確認なしで外す動き（`ownMove`）を、`takeover`では
  行わない。「尋ねる対象」として数えるのは、段6である（20.7）。
- 中断した人が受託中だったitemを引き継いだときは、引き継いだ人の端末が、元の申し出を`done`にする
  （新しいstep`finish`。1件ずつ書く。実装者の判断。件数が少なく、1件ずつなら、今の1件の書込の作りを、
  そのまま使える）。失敗したら、次に監視の内容が変わったときに、もう一度試す。
- 「引き受ける」を出していた人の端末は、持ち主に印が付いたことを知ったら、その申し出を`takeover`にする
  （protocol 5.12）。1回失敗したら、次に監視の内容が変わったときに、もう一度試す。
- 返す（`giveBackTakeovers`）: 記録を、1件ずつ`cancelled`にする（8件ずつ並行。実装者の判断）。通った分を、
  自分の実行列から外す（上の、控えた分を除く）。通らなかった分は、IDを返す。段3では、「受託を終える」は、
  `takeover`の記録でも、今の動き（`done`）のままである。返すことにするのは、段6である（`SHR-DEC-221`）。
- 通知とお知らせ（`SHR-TAKE-022`。`domain/takeoverTexts.ts`の`takeoverNoticesBetween`）: 申し出の一覧の、
  前の内容との差から作る。1回に届いた差の中で、同じ人が、同じ持ち主の、同じ日の分を引き継いだ、または
  返したものは、1つにまとめ、件数と、引き継がれていない残りの件数を示す（「Bさんが、Aさんの1日目の残り
  9件を引き継ぎました。引き継がれていない残りは、あと5件です。」。残りが無いときは、「これで、全部
  引き継がれました。」。2026-12-23、利用者が確定した。初めの案は、「まだ5件あります。」「残りは、
  ありません。」だった）。別々に届いた差は、まとめない（実装者の判断。1回の書込の
  分は、1回で届く）。自分の操作は、画面には言わず、panelのお知らせにだけ残す（`SHR-DEC-241`。20.12。
  初めの実装は、何も残さなかった）。
- 地図の線（`SHR-TAKE-019`）: 持ち主ごとの、引き継がれているitem（成立している`takeover`で、持ち主が
  「全部残す」を選んでいないもの。中断の印が立っている持ち主の、成立している普通の受け渡しの分も含む。
  `SHR-DEC-243`、20.12）を、申し出の表示用のdata（`RoomHandoffView.takenOver`）に持ち、
  ほかの人の線を作るとき（`domain/routeView.ts`）に、その人の訪問先から除く。除いた件数は、一覧の上の
  説明に出す（「ほかのメンバーが引き継いだ1件は、出していません。」）。routeは変えない。持ち主が
  「全部残す」を選んだ分を除かないのは、持ち主も、そこへ行くためである（実装者の判断）。
- 決めた並びで入れ、hallの順も足すこと、「元に戻す」で前の並びへ戻すことは、段5で作った（20.6、20.8。
  `takeOver`へ入れる順を、`giveBack`へ前の順を渡す）。段3と段4では、hallの最後へ入れていた。
- 持ち主の端末の確認、返された分の入れ直し、手で外した引き継ぎの検出、本人の操作の数え方は、段6で
  作った（20.7、20.8の「段6で作った分」）。同期の口は、`answerTakenOver`（引き継がれた分へ答える）と、
  `putBackTakeovers`（外した引き継ぎを、実行列へ戻す）の2つが増えた。
- 通知をまとめる時（段6で直した）: 引き継いだ、返した、残した、の通知は、最初の差を知ってから1.5秒
  （`TAKEOVER_NOTICE_WAIT_MS`）待ち、その間の差を合わせて作る（実装者の判断）。返す、残すは、記録を
  1件ずつ書くので、差が1件ずつ届く。待たないと、「2件返しました」が「1件返しました」の2回になった
  （段6の試験で見つけた。上の「別々に届いた差は、まとめない」は、この待ち時間より離れて届いた差の
  ことである）。

### 20.5 引き継ぐ画面

- `components/SharingTakeoverScreen.tsx`（新しいfile）。全画面で、一覧と地図を切り替える（位置を決める画面
  `components/SharingPlaceScreen.tsx`と同じ形。地図の部品は、`components/SharingPlaceMap.tsx`を元にする）。
  listの画面のmodeによらず開ける。共有中のeventでだけ出す。
- 開けるのは、対象の人に、表示中の日の印があるときだけである。開いている間に印が外れたときは、確定の
  ときに、「中断の印が外れたので、引き継げません」と出して終わる（計画書の`RTO-ASM-11`）。
- 一覧: hallごとの見出し（「東ホール 9件」）にcheckがあり、開くと、itemを1件ずつ選べる。上に、「全部」の
  checkを置く。取得済みのitemは、「取得済み（Cさん）」と示し、選べない。飛ばすitem（開いている申し出が
  ある）は、理由と一緒に示し、選べない。
- 地図: 残りの場所を示し、マスを押して、選ぶ・外すができる。同じマスに複数のitemがあるときは、まとめて
  選ぶ・外す。場所が地図に無いitemは、地図には出ないので、件数を、地図の上に示す。
- 注意書き: 「Aさんのルートの最終更新 10:42／最終確認 10:45」（routeの`updatedAt`と、memberの
  `lastSeenAt`）と、「送られていない購入の記録があると、二重に買うことがあります」。
- 画面の流れ: 範囲を選ぶ → 「次へ」 → 方式を選ぶ（20.6。地図が無い日は、この画面を飛ばす） → 確定 →
  「引き継ぎました」の表示（「元に戻す」付き）。
- 確定で断られたときは、今の状態を読み直し、取れる分を示して確かめる。入れる順は、計算し直す
  （`SHR-TAKE-010`）。
- 方式は、前回選んだものを、初めに選んだ状態にする。初めてのときは、A（計画書の`RTO-ASM-13`）。端末の
  設定として持つ（eventごとには持たない）。

段4で作ったもの（2026-12-23。範囲を選ぶ画面、確定、同時の扱い、「元に戻す」）。方式を選ぶ画面と、歩く
距離で混ぜる入れ方は、段5で足した（20.6の「作ったもの」）。段5からは、地図があり、選んだitemのうち
1件でも地図に場所があるとき、下の行のbuttonが「次へ（N件の入れ方を選ぶ）」になり、方式を選ぶ段へ進む。
それ以外のときは、段4のまま、確定のbuttonが、直に引き継ぎ、hallの最後へ入れる。「（実装者の判断）」は、
実装者が決めた点である。画面の文は、2026-12-23に、利用者が確かめて確定した（`SHR-DEC-204`。確定した文は、
20.3の「画面の語」と、文の一覧にある。下の「マス」「取得済み」は、画面では「セル」「引継済」と出る）:

- 開く口: 受託アイテムの画面と同じstore（`hooks/entrustedRequest.ts`）へ、引き継ぐ画面の求め
  （`takeover`。room、持ち主、日）を足した。`components/SharingEntrustedHost.tsx`が、
  `components/SharingTakeoverScreen.tsx`を描く（実装者の判断。全画面のdialogを描く場所と、端末のitem、
  日ごとの場所を読む口が、既にそこにある）。開いている間、同期のpanelは閉じる。
- 画面の形: 全画面のdialog（名前は「Aさんの1日目の残りを引き継ぐ」）。開くと、見出しへfocusが移る。
  Escapeと「閉じる」で閉じ、focusは、開いた入口か、同期のiconへ戻る。読み上げ用の領域は、置いていない。
- 選択の計算: `domain/takeoverChoice.ts`。残りの計算（20.3）の結果を、hallごとに分ける。hallの並びは、
  中断した人の実行列で、最初に出てくる順である。hallの無いitemは、「ホール未定義」にまとめる。優先度では
  分けない（実装者の判断。選ぶ単位は、hallとitemで足りる）。
- 初めの状態: 引き継げるitemが、全部選ばれている（実装者の判断。全部を引き継ぐ場合に、押す回数が最も
  少ない）。hallの中身は、閉じている。
- 一覧: 上に「全部（N件）」のcheck、hallごとに「東ホール 9件（ほかに、取得済み1件）」の見出しとcheck、
  hallを開く「▼」のbutton（`aria-expanded`）。checkは、一部だけ選ばれているとき、中間の表示になる。
  押すと、全部選ばれていれば全部外し、そうでなければ全部選ぶ。行は、「あ-01a サークルa / 新刊a」の形で
  ある。取得済みの行は「取得済み（Cさん）」、開いている申し出がある行は「受け渡しの申し出があるので、
  引き継ぎでは飛ばします」と出し、checkを出さない。
- 地図（`components/SharingTakeoverMap.tsx`。新しいfile。`MapCanvas`を使う）: 残りのitemだけを渡すので、
  残りのあるマスに色が付く。選んだitemを、地図の「実行列にあるitem」として渡すので、選んだマスは、色が
  変わる。選んだマスには、番号も付く（中断した人の順。同じマスは、1つ。色だけに頼らないためである）。線は
  描かない（この順は、歩く道ではない）。マスを押すと、そのスペースの、引き継げるitemを、まとめて選ぶ。
  全部が選ばれていれば、まとめて外す。押した結果は、地図の下に文で出す（「「あ-02a」の2件を、
  選びました。」）。引き継げるitemが無いマスでは、理由を出す。場所が地図に無いitemの件数は、地図の上に
  出す。地図への切り替えは、残りのitemに、地図の場所が1つでもあるときだけ出す。初めは、一覧である。
  - `MapCanvas`は、線の区間が1つも無いと、番号を描かない。そのため、1マスだけの区間を1つ渡している
    （1マスの区間は、線にならない）。
- 注意書き: 「Aさんのルートの最終更新 10:42／最終確認 10:45」と、二重購入の注意を、見出しの下に、
  いつも出す。
- 下の行: 「選択中 N件」と、確定のbutton（「N件を引き継ぐ」）。
- 押せない場合: 自分の分、印が無い、serverとつながっていない、残りが分からない、残りが無い、のときは、
  理由の文を出し、確定のbuttonを、押せない形（`aria-disabled`）にする。
- 同時の扱い（`SHR-TAKE-010`）: ほかの人が先に取ったitemは、届いた時点で、取得済みの表示に変わり、選択
  からも外れる。確定を押した後で、先に取られていたと分かったときは、何も引き継がず、「…いま引き継げる
  分を、確かめてください。」と出す。選択は、まだ取れる分だけになっているので、もう一度押せば、その分を
  引き継ぐ。印が外れていたときは、「中断の印が外れたので、引き継げません」と出す（`RTO-ASM-11`）。100件を
  超えて、一部だけが通ったときは、結果の表示に、その旨を足す。
- 確定の後の表示: 「Aさんの残りN件を引き継ぎ、あなたの実行リストへ入れました。」と、「元に戻す」、
  「閉じる」。「元に戻す」は、20.8。

### 20.6 実行列へ入れる順の計算

決めた形（段5で作った。2026-12-23）。「（実装者の判断）」は、実装者が決めた点である。

- 計算の中身は、画面にもworkerにも依らない関数に置く。距離は`domain/takeoverDistances.ts`、順は
  `domain/takeoverOrder.ts`、画面の状態から計算の入力を作る所は`domain/takeoverPlan.ts`である（どれも
  新しいfile）。workerは、それを呼ぶだけにする。
- 単位は、訪問先（同じスペースのitemのまとまり）である。引き継いだitemのスペースが、引き継ぐ人の実行列に
  既にあるときは、その訪問先へ加える（位置は動かさない。距離も増えない）。
- 並べるのは、同じhallと優先度のまとまりの中だけである（`SHR-DEC-101`）。まとまりの順は、今の並びの
  決まりのままにする。引き継ぐ人の実行列に無いhallは、hallの順の最後へ足し、方式を選ぶ画面で、何番目に
  回るかを変えられる（`SHR-DEC-218`）。元からあるhallどうしの順は、変えない。
- 距離: 地図の経路を求める今の計算（`src/utils/pathfinding.ts`）と同じ、通れる・通れないの決まり
  （`isPassableCellData`。数値のマスと、塗りつぶしたマスは通れない）で求める。求めるのは、線ではなく、
  マスからマスへの歩数（上下左右）である（実装者の判断。今の計算は、曲がりや壁際の重みを持つ、線を描く
  ための計算で、訪問先の組の数だけ呼ぶと遅い。順を決めるには、歩数で足りる）。訪問先ごとに1回、その
  訪問先から地図の各マスへの歩数を求め（幅優先の探索）、表にして使う。
  - スペース（数値のマス）は、通り抜けられず、始点か終点にだけなる。隣り合うスペースどうしは、1歩である。
  - 道が無い組は、遠いものとして比べる。画面の「歩く距離の目安」には足さず、「道が見つからない区間が
    Nか所あります」と、件数を出す。
- 始点: 最初のまとまりは、「現在地の目安」（`SHR-DEC-114`。最後に購入状態を変えたitemのスペース。無ければ、
  focus modeが最後に記録した訪問先。それも無ければ、済んでいない最初の訪問先）。利用者が、地図で変え
  られる（`SHR-DEC-209`）。次のまとまりからは、1つ前のまとまりで最後に回る所とする（`SHR-DEC-218`）。始点が
  分からないとき（実行列が空で、目安も無い）は、最初の訪問先までの距離を数えない。
- 方式A（自分の順を保つ。codeでは`keep`）: 引き継ぐ人の訪問先の順は、変えない。引き継いだ訪問先どうしも、
  中断した人が決めていた前後を保つ（`SHR-DEC-194`）。この2つを保つ混ぜ方の全部の中から、歩数の合計が最も
  小さいものを選ぶ（実装者の判断。初めの案は、「1つずつ、歩く距離が最も増えない間へ差し込む」だったが、
  差し込む順で結果が変わる。2つの列を混ぜる組み合わせは、表を1つ埋めれば全部比べられる）。同じ歩数の
  混ぜ方が複数あるときは、引き継いだ訪問先を前に置く。
- 方式B（並べ直す。codeでは`reorder`）: 残りの訪問先と、引き継いだ訪問先を合わせ、始点から、近い順に
  並べてから、2つの区間を入れ替えて短くなる間、入れ替えを繰り返す。時間の上限（2秒。
  `TAKEOVER_REORDER_BUDGET_MS`）を置き、上限に来たら、そこまでの並びを使い、画面に「時間内に、並べ直しが
  終わりませんでした。そこまでの順です。」と出す。必ず最短とは限らないので、画面には「距離が短くなる
  順」と書く（`SHR-DEC-193`）。
- 済んだ訪問先（全部のitemが済んだ訪問先。`SHR-DEC-210`）は、方式AでもBでも、実行列の中の位置（上から
  何番目か）を、そのまま保つ。済んでいない訪問先の枠を、新しい順で埋め、余った分は、まとまりの最後へ
  置く（実装者の判断。初めの案の「済んだ訪問先より前へは、入れない」は、済んだ訪問先が実行列の途中に
  あるときに、入れられる所が無くなる）。済んだ訪問先へ、まだ買うitemが加わったときは、済んでいない
  訪問先として扱う。
- 場所が地図に無いitemは、計算に入れない。引き継いだ分は、同じhallと優先度のまとまりの最後へ足し、
  件数と理由を、方式を選ぶ画面に出す。引き継ぐ人の実行列に元からある、場所の無い訪問先は、方式Aでは
  直前の訪問先の後ろのまま、方式Bでは、測れる訪問先の後ろへ置く（実装者の判断）。
- 方式を選ぶ画面を出すのは、その日に地図があり、選んだitemのうち1件でも、地図に場所があるときである。
  それ以外（地図が無い日。`SHR-DEC-208`）は、画面を出さず、全部をhallの最後へ入れる。
- 出力: AとBのそれぞれについて、入れた後の並び、歩く距離の目安（歩数の合計。画面には「約Nセル分」と
  出す）、道が無い区間の数、「優先」「委託無」のitemのずれ。
- ずれ（`SHR-DEC-183`、`195`、`211`）: 対象は、備考に「優先」または「委託無」を含むitem（今の札と同じ判定。
  「最優先」も当たる）で、まだ買うもの。これから回る順（済んだ訪問先を数えない）で、訪問先を単位に
  数えた、引き継ぎの前と後の順番を比べる。要約（「「優先」3件：遅くなる2件、最大+2」）を方式ごとに
  出し、1件ごとの一覧（「あ-02b サークルc / 新刊c（優先）：1番目→3番目」）を、開いて見られるようにする。
  引き継いで入るitemは、何番目に入るかだけを示す。
- 計算の間は、「計算中…」と出し、画面の操作（選び直す、方式の切り替え、始点の変更、hallの順の変更）を
  受け付ける。確定のbuttonだけは、結果が出るまで押せない形にする。入力が変わったら、前の計算は止め、
  その結果は捨てる。

作ったもの:

- worker: `worker/takeoverOrder.worker.ts`（`worker/takeoverOrderProtocol.ts`の関数を呼ぶだけ）と、呼ぶ側の
  `data/takeoverOrderClient.ts`。1度に動かす計算は1つで、新しい計算を頼むと、前のworkerを止める。workerを
  作れない環境と、workerが失敗したときは、画面と同じthreadで計算する。画面からは、
  `hooks/useTakeoverOrder.ts`で使う。方式AとBは、1回の計算で両方を求める（方式を切り替えても、計算し
  直さない）。
- 実行列へ反映する口: 外からの出し入れの口（`ExternalRouteItemChange`。
  `src/app/ports/ExternalRoutePort.ts`）へ、種類`order`を足した。`itemIds`が名指すitemのうち、実行列に
  あるものが、それらの占めている位置へ、`itemIds`の順に入る（名指されないitemは、動かない）。
  `groupItemIds`（まとまりごとに1 item。回る順）を渡すと、名指されたまとまりが、hallの順の中で占めて
  いる位置へ、その順に入る（hallの順に無いまとまりは、先に末尾へ足す）。hallが未確定のitemは、まとまりを
  名指さない。計画するのは、`planExternalRouteItems`（`src/features/consistency/domain/externalRoutes.ts`）
  である。実行列も、hallの順も変わらないときは、保存しない。
- 同期の口: `takeOver`へ、入れる順（`TakeoverPlacement`。`order`と`groups`）を渡せるようにした。recordを
  書いた後、itemを足す変更と、順の変更を、1回の保存として行う。結果の`ordered`で、順が反映されたかを
  返す。反映されなかったとき（その日のrouteを、まだ比べ終えていない）は、itemが後からhallの最後へ入り、
  画面は「入れる順は、反映できませんでした。…」と出す。
- 画面: `components/SharingTakeoverMethod.tsx`（方式を選ぶ段）と
  `components/SharingTakeoverRouteMap.tsx`（順を確かめる地図）。どちらも新しいfileで、
  `components/SharingTakeoverScreen.tsx`の2つ目の段として描く。
  - 方式: 2つを、radioで並べる。それぞれに、説明、「歩く距離の目安：約Nセル分」、ずれの要約を出すので、
    選ぶ前に比べられる。初めに選んであるのは、前回選んだ方式で、初めてのときはAである
    （`RTO-ASM-13`）。端末の設定として持つ（`localStorage`の
    `__esp_internal__:sharing-takeover-method:v1`。eventごとには持たない）。端末の置き場を渡すのは
    `data/takeoverChoiceStorage.ts`だけで、画面は`hooks/takeoverChoices.ts`を通して読み書きする
    （`SHR-DEC-233`。置くのは、この選択と、下の「後で回るか」の2つだけ）。覚えるのは、確定のbuttonを
    押したときだけである（`SHR-DEC-246`。20.12。初めの実装は、選んだ時点で覚えていた）。
  - 始点: 「歩き始める場所：あ-02b（まだ回っていない最初の訪問先）」のように、場所と、そう決めた理由を
    出す。「地図で変える」を押すと、地図に切り替わり、「歩き始める場所にするマスを、押してください。」と
    出る。この間だけ、地図のマスを押すと、そこが始点になる（通路でも、スペースでもよい）。それ以外の
    ときは、この地図のマスを押しても、何も起きない（範囲を選ぶ操作と、取り違えないためである。範囲を
    選ぶ地図は、1つ前の段にしか無い）。「目安へ戻す」で、元の始点へ戻る。
  - hallの順: 引き継ぐ人の実行列に無いまとまりがあり、まとまりが2つ以上のときだけ、「ホールを回る順」を
    出す（まとまりが1つなら、順を選ぶ余地が無い）。
    「西ホールは、最後（3番目）に回ります。」の文と、回る順の一覧があり、新しく加わるまとまりにだけ、
    「前へ」「後ろへ」のbuttonがある。押すと、計算し直す。押したbuttonに、focusが残る。
  - 地図で確かめる: 「入れ方を選ぶ」「地図で確かめる」の切り替えで、選んでいる方式の結果を、地図に出す。
    これから回る訪問先に、回る順の番号が付き、始点から順に、線でつなぐ。線は、今の地図の線の計算
    （`useRouteCalculation`の`segments`）で求める。始点は、破線の枠で囲む。済んだ訪問先と、場所の無い
    訪問先には、番号を付けない。
  - 下の行: 「選び直す」（範囲を選ぶ段へ戻る。選択は残る）と、「この順でN件を引き継ぐ」。
  - 順を計算できなかったとき: 「入れる順を、計算できませんでした。引き継ぐアイテムは、それぞれのホールの
    最後へ入れます。」と出し、確定は、順を渡さずに行う。
  - 確定を押した後で、先に取られていたと分かったときは、何も引き継がず、この段に残って、まだ取れる分で
    計算し直す（`SHR-TAKE-010`）。取れる分が無くなったときは、範囲を選ぶ段へ戻る。
  - 読み上げ用の領域は、置いていない。段が変わると、見出しへfocusが移る。
- 画面の文は、2026-12-23に、利用者が確かめて確定した（`SHR-DEC-204`。`domain/takeoverTexts.ts`）。

後回しと遅参を、後で回る入れ方（2026-12-23に足した。`SHR-DEC-226`〜`231`、`SHR-TAKE-028`）:

- 訪問先ごとに、買い終えていないitemのphase（`normal`、`postponed`、`late`）を持つ
  （`TakeoverOrderVisit.phases`）。購入状態が「後回し」のitemは`postponed`、「遅参」は`late`、それ以外
  （未購入、買い終えていない限数）は`normal`である（`takeoverPhaseOf`）。計算の入力に`later`があるときだけ、
  phaseを見る。`later`が無い計算は、今までと同じ結果になる。
- 訪問先は、持っているphaseのうち、最も前のものの所に立つ。hallと優先度のまとまりの中は、`normal`の
  訪問先、`postponed`の訪問先、`late`の訪問先の順にする。済んだ訪問先は、位置を保つ。場所の無い訪問先は、
  自分のphaseの並びの最後に置く。
- 歩く道は、3つである。
  - 1つ目: まとまりの順に、`normal`の訪問先を回る。方式A（混ぜ方）と方式B（並べ直し）は、この中で行う。
  - 2つ目: `postponed`のitemがある訪問先を、1つ目の終わりから回る。`normal`の所に立つ訪問先でも、
    後回しのitemがあれば、もう一度通る。
  - 3つ目: `late`のitemがある訪問先を、2つ目の終わりから、同じように回る。
- 2つ目と3つ目の回り方は、端末の設定（`SHR-DEC-231`）に合わせる。
  - `free`（設定がon。初めの値）: hallと優先度をまたいで、近い順に並べてから、入れ替えて短くする（方式Bと
    同じ関数。`src/utils/walkOrder.ts`の`shortenWalk`）。方式Aを選んでいても、この2つの道は、並べ直す
    （appが、phaseへ入る時点で並べ直すため、自分の順を保つ意味が無い）。実行列の中では、訪問先は、自分の
    まとまりから出ない。まとまりの中の、後回しどうしの前後は、道の順に合わせる。
  - `grouped`（設定がoff）: まとまりごとに回る。前のphaseの所に立つ訪問先は、実行列での位置で通り、その
    後ろに、そのphaseの訪問先を、方式A、方式Bで並べたものが続く。
- 結果（`TakeoverOrderPlan`）に、歩く順の列（`walk`。同じ訪問先が2度出ることがある）と、道ごとの歩数
  （`legs`）を足した。`steps`は、3つの道の合計である。地図は、`walk`の順に番号を付け（2度通る訪問先は、
  初めの番号）、線は、2度通す。「優先」「委託無」のずれは、歩く順で数える（引き継ぐ前の順も、未購入、
  後回し、遅参の順に数え直す。`takeoverTurnsBefore`、`takeoverTurnVisits`）。
- 画面: 入れ方を選ぶ段の、方式の下に、checkbox「後回し・遅参は、後でまとめて回る」を出す。自分の実行列と、
  選んだitemに、後回しも遅参も無いときは、出さない。初めはon。選んだ値は、端末に覚える
  （`localStorage`の`__esp_internal__:sharing-takeover-later:v1`。方式の覚え方と同じ形）。切り替えると、
  計算し直す。onの間、方式Aの説明は、「未購入の訪問先の中では、自分の順を変えません。…」になり、距離の
  目安の下に、道ごとの内訳を出す。
- 距離と並べ直しの関数は、共有の外でも使うので、`src/utils/walkDistances.ts`、`src/utils/walkOrder.ts`へ
  移した。`domain/takeoverDistances.ts`は、同じものを出し直すだけである。
- この項の画面の文と、下の設定の文（8つ）は、2026-12-23に、利用者が確かめて確定した（`SHR-DEC-232`）。
  直した所: optionの説明を2文にした。距離の内訳は、単位（セル分）を付け、道が訪問先を通らないphaseを
  出さない（計算の結果の`stops`で見分ける）。設定の見出しは「回る順」（並び替えの「巡回順」と取り違えない
  ため）。設定の説明は、「フェーズ」の語を使わない（実行モードの画面に無い語のため）。先に回る分の呼び方は、
  「未購入」のままにした（買い終えていない限数も、ここへ入る）。

後回しのphaseと、遅参のphaseの並べ方（2026-12-23に足した。`SHR-DEC-229`〜`231`）。引き継ぎの作りではなく、
実行モードと集中モードの作りで、共有していないeventでも働く:

- 設定: 「回る順」の「後回し・遅参は、ホールと優先度をまたいで近い順に回る」（初めはon。
  `src/hooks/useDeferredPhaseWalkOrder.ts`。端末の設定で、`localStorage`の`deferredPhaseWalkOrder`）。
  offのとき、その日の地図が無いとき、地図に場所のある訪問先が1つも無いときは、順を持たず、今までの順
  （hallの順、優先度、実行列の順）のままにする。
- 順は、訪問先のkey（日、space、優先度）の並びで持つ。並びに無い訪問先（後からそのphaseへ入った分、
  地図に場所が無い分）は、今までの順のまま、後ろに付く（`src/utils/deferredPhaseWalkOrder.ts`）。
  並べ方は、引き継ぎの方式Bと同じ関数（`src/utils/walkOrder.ts`の`orderStopsByWalk`。近い順に並べてから、
  入れ替えて短くする。上限は0.3秒）である。
- 集中モード: 通常のphaseが終わって後のphaseへ移る時点、後回しから遅参へ移る時点、phaseの選択で
  「最初から開始」を選んだ時点（遅参のphaseから、後回しのphaseへ入るときも含む。20.12で直した）で、
  1回だけ順を決め、sessionの状態（`FocusModeSessionState.phaseVisitOrder`）に
  持つ。再開しても、同じ順になる。歩き始める場所は、その時点でいる訪問先（無ければ、最後に購入状態を
  変えた訪問先）である。「途中から再開」「戻る」、space naviで別のphaseへ移るときは、決め直さない。
  通常のphaseは、変えない（`SHR-DEC-229`）。
- 実行モード: 並び替えが「後回し」「遅参」の表示になった描画で、1回だけ順を決め、その表示の間、同じ順を
  使う（保存はしない。`src/hooks/useExecuteDeferredWalkOrder.ts`）。歩き始める場所は、実行モードで最後に
  購入状態を変えたitemの場所（無ければ、実行列の中で、状態が済んでいる最後のitemの場所）である。
  この順で表示している間は、hallの見出しを出さない（順が、hallをまたぐため）。spaceごとのまとまりは、
  残す。「次を検索」の順も、一覧の順に合わせる。
- 引き継ぐ画面へは、設定の値を渡す（`App.tsx` → `SharingEntrustedHost` → `SharingTakeoverScreen`の
  `laterPhases`）。onなら`free`、offなら`grouped`で計算する。
- 計算は、phaseへ入る時点の1回だけで、通常のphaseと、「巡回順」の表示の描画には、仕事を足していない。
  性能4群は、測り直すまで、性能未確認とする。

### 20.7 本人が戻ったとき

- 判断: 自分を持ち主とする、成立している`takeover`のうち、表示中の日のもので、まだ尋ねていないもの
  （端末の控えに無い文書IDと`rowVersion`の組）が1件でもあれば、1回、まとめて尋ねる
  （`components/SharingTakeoverReturnDialog.tsx`。新しいfile）。利用者の操作の途中では出さず、終わってから
  出す。
- 画面: 「8件が引き継がれました」と、誰が何を引き継いだかの一覧。「全部外す」「全部残す」。自分に、その日の
  印があるときは、「中断を外す」のcheckを、同じ画面に置く。
- 「全部外す」: 一覧のitemを、自分の実行列から外す（今の、外からの出し入れの口を使う）。「全部残す」: 実行列を
  変えず、記録の`holderKept`をtrueにする。どちらでも、尋ねた記録を、端末に控える（共有専用のdatabase。
  今の「反映済みの記録」と同じ置き場所）。
- 答えずに閉じたときは、控えない（次に、同じ日を表示したときに、もう一度尋ねる）。
- 同じaccountの別の端末は、それぞれで尋ねる（控えは、端末ごとである。`SHR-DEC-202`）。
- 地図の線（`SHR-TAKE-019`）: 段3で作った（20.4）。持ち主が「全部残す」を選んだ分は、線から除かない。

段6で作った分（2026-12-23。実行計画11.40の「段6」。rulesと、serverの文書の形は、変えていない。
「（実装者の判断）」のうち、利用者が確かめて決めた点は、20.12にある。そのほかは、利用者の確認が、
まだである）:

- 画面は、`components/SharingReturnHost.tsx`（新しいfile。上の案の名前`SharingTakeoverReturnDialog`を
  改めた）。共有中のeventを開いている間、appが置く（`App.tsx`）。この部品が、次の3つの確認を、1つずつ、
  この順で出す: 手で外した引き継ぎ（20.8）、引き継がれた分（この節）、中断中の操作の後の確認（20.3）。
  どれも、名前の付いたdialogで、読み上げ用の領域は置かない。利用者の操作の途中（drag、範囲選択、
  開いているdialogやmenu）では出さず、0.3秒おきに見直して、終わってから出す。
- 尋ねる対象（`RoomHandoffView.unanswered`。`domain/handoffs.ts`の`takeoversToAnswer`）: 自分を持ち主と
  する、成立している`takeover`で、端末の控え（`asked`。文書IDと`rowVersion`）に
  無く、そのitemが、この端末の実行列にあるもの（実装者の判断。実行列に無いitemは、外すものが無い）。
  serverとつながっていて、自分のrouteを比べ終えているときだけ出す。画面は、このうち、表示中の日の分を
  出す。
  - `holderKept`がtrueの記録（同じaccountの別の端末が「全部残す」を選んだ分）も、この端末で答えて
    いなければ、尋ねる（`SHR-DEC-202`。20.12で直した）。「全部残す」は、同じ記録への1回の書込
    （`rowVersion`が1つ増える）なので、答えた端末は、控えた`rowVersion`が、いまの値より1つ小さい。
    `holderKept`がtrueの記録は、控えが「いまの`rowVersion`−1」以上なら、答え済みとする。2台目が
    「全部残す」を選んでも、記録は変わらない（既にtrueなので、書かない）。
- 画面の中身: 件数の文、引き継いだ人ごとのitemの一覧、「全部外す」「全部残す」の説明、「後で決める」
  「全部残す」「全部外す」。自分に、その日の印があるときは、「（日）の中断も外す」のcheck（初めは、
  入っていない。`SHR-DEC-247`。20.12で直した）。checkを入れて答えたときだけ、答えた後に、印を外す。
  印を外せなかったときは、その旨を通知する。
- 「全部外す」（`answerTakenOver`の`release`）: 日ごとに、まとめて実行列から外す。外せた分を、控える。
  いま外せなかった分（外からの出し入れの口が「後で」と答えた分。日が2重に保存されているとき）は、
  控えず、その旨を画面に出して、画面に残す（もう一度押すか、「後で決める」を選べる。印も、外さない）。
  serverの記録は、変えない。持ち主のrouteからitemが消えるので、ほかの人の画面の「残りN件」には、
  外した分が数えられなくなる（今の数え方のまま。実装者の判断）。
- 「全部残す」（`keep`）: 先に控え、つながっていれば、`holderKept`をtrueにする（8件ずつ。失敗しても、
  やり直さない）。
- 「後で決める」とEscape: 控えない。同じ組（文書IDと`rowVersion`）は、この画面を開いている間、
  出さない。増えた分があれば、もう一度出す。appを開き直せば、もう一度出る。
- 返された分の入れ直し（`SHR-TAKE-021`。`domain/handoffs.ts`の`ownMove`、`holderTakesBack`）: 自分の
  `takeover`が`cancelled`になり、itemが自分の実行列に無いときは、仮の位置へ入れ直す。自分に、その日の
  印がある間は、待つ。印が外れたら、入れ直す。済んだitemは、入れない。入れた件数を、1回、通知する
  （「返された2件を、あなたの実行リストへ入れ直しました。」）。
- 中断中の操作の後の確認（20.3、`SHR-TAKE-005`）: 同期が、自分に印のある日ごとに、次の回数を数える
  （`RoomHandoffView.activity`）: その日のitemの、自分の購入状態の変更（自分の実行列に無いitemも
  数える。`SHR-DEC-245`）。その日の実行列の
  変化のうち、同期が自分で行った出し入れ（受け渡し、引き継ぎ）でないもの。受け渡しの申し出と応答。
  自分が引き継いだとき、「まとめて返す」などで返したとき（`SHR-DEC-234`。どちらも、20.12で直した）。
  印が付け直されたら、0から数える。画面は、表示中の日の回数が1以上で、まだ尋ねていない印のとき、
  「戻りましたか？」を出す。「中断のままにする」（Escapeも同じ）か「中断を外す」で、その印については
  尋ねたことにし、tabの記憶（sessionStorage。`hooks/pauseBackAsked.ts`）に、印の`createdAt`と一緒に
  持つ。引き継がれた分の確認に答えたときも、尋ねたことにする（同じ画面に、印を外すcheckがあるため。
  実装者の判断。checkは、初めは入っていないので、checkを入れずに答えると、印は残り、このtabでは
  「戻りましたか？」は出ない。印は、「中断中です」の行か、panelの自分の欄で外す）。
  - 「中断を外す」は、serverとつながっていないとき、押せない形にして、理由を出す（`SHR-DEC-217`。
    20.12で直した。「中断のままにする」は、押せる）。
  - 数え方の限界（実装者の判断）: 「ルートを復元」など、同期のほかの部分が実行列を変えたときも、
    本人の操作として数える（区別していない。誤って、1回尋ねることがある）。引き継がれた分へ答える
    操作は、数えない。

### 20.8 返す、元に戻す

- 「まとめて返す」: 受託アイテムの一覧（`components/SharingEntrustedHost.tsx`）に、持ち主ごとに、
  「Aさんから引き継いだ残りを、まとめて返す」を置く。押すと、その持ち主から引き継いだ、買い終えて
  いないitemの一覧が出る。初めは、全部にcheckが入っている。確定で、選んだ記録を`cancelled`にし、通った
  ものを、自分の実行列から外す。
- 引き継いだitemを、実行列から外すとき（行の操作、列の間の移動、範囲選択での移動）と、「受託を終える」を
  押したとき: 「Aさんへ返します。ほかのメンバーが引き継げるようになります」と、1回確かめ、返す
  （`SHR-DEC-221`）。確かめるのは、引き継ぎの記録があるitemだけである。断ったときは、外さない。serverと
  つながっていないときは、返せないので、理由を示して、外す操作を断る。
- 「元に戻す」: 確定の後の表示に出す。押すと、引き継いだ記録を`cancelled`にし、実行列を、引き継ぎの前の
  並び（20.4の口が返したもの）へ戻す。実行列または購入状態が、次に変わったら、buttonを消す
  （`SHR-DEC-222`）。前の並びは、端末の記憶（画面を閉じるまで）にだけ持つ。
  - 段4で作った分（2026-12-23）: 「次に変わったら」の判定は、自分の実行列の並び（引き継いだitemを
    除く）と、実行列のitemと引き継いだitemの購入状態を、引き継いだ直後と比べて行う
    （`domain/takeoverChoice.ts`の`takeoverUndoKey`）。ほかのmemberが、自分の実行列のitemの購入状態を
    変えたときも、buttonは消える（実装者の判断。前の状態へ、そのまま戻せなくなるため）。押すと、
    引き継いだ記録を返し（20.4の`giveBackTakeovers`）、範囲を選ぶ画面へ戻って、「引き継いだN件を返し、
    元に戻しました。」と出す。段4では、入れる位置がhallの最後なので、返すだけで、前の並びへ戻る
    （並びを戻す処理は、方式A・Bを入れる段5で要る）。serverとつながっていないときは、押せない。
  - 段5で作った分（2026-12-23）: 画面は、確定の前に、その日の実行列の保存順を控える。「元に戻す」は、
    返す口（`giveBack`）へ、その順を渡す（`TakeoverRestore`）。口は、返したitemを外す変更と、前の順へ
    並べ直す変更（20.6の`order`）を、1回の保存として行う。引き継ぐ前から自分の実行列にあったitemは、
    外さず、前の位置へ戻る。hallの順は、戻さない（実装者の判断。新しく足したhallは、itemが無くなれば
    表示に出ず、元からあるhallどうしの順は、引き継ぎでは変わらない）。
  - 「次に変わったら」の判定（段5で直した分）: 順を渡して引き継いだときは、比べる値を、渡した順から
    作る（引き継いだ後に、実行列がそうなるはずの並び）。画面が新しい並びを1度描くまでは、並べ直す前の
    値と同じなので、その間は、待つ。どちらとも違う並びになったら、buttonを消す。順が反映されなかった
    とき（20.6）は、段4と同じ判定である。
- 返された側（持ち主の端末）の入れ直しは、protocol 5.12のとおりである。

段6で作った分（2026-12-23。「（実装者の判断）」は、利用者の確認が、まだである）:

- 「まとめて返す」: 受託アイテムの一覧に、持ち主ごとのbutton（「Aさんから引き継いだ残りを、まとめて
  返す（N件）」）を置く。押すと、一覧の上にdialogが開き、その持ち主から引き継いだitemが、checkの
  入った形で並ぶ。checkを外したitemは、返さない。確定のbuttonは、「選んだN件を返す」。返した後は、
  一覧に「N件を返し、あなたの実行リストから外しました。」と出す。印が付いているかどうかに関係なく、
  押せる（`SHR-DEC-212`）。一部だけを返せる（`SHR-DEC-220`）。購入状態を変えて、用が済むのを待っているitem（「この一覧を閉じると外れます」
  の行）は、数にも一覧にも入れない。
- 「受託を終える」: 引き継いだitemの行では、同じdialogを、そのitemだけで開き、「Aさんへ返します。
  ほかのメンバーが引き継げるようになります。あなたの実行リストからも外れます。」と確かめる。「返す」で、
  返す。「返さない」とEscapeは、何もしない。普通の受け渡しで受け取ったitemの「受託を終える」は、
  今までどおりである。
- serverとつながっていないとき: どちらのdialogも、確定を押せない形（`aria-disabled`）にし、
  「通信できるときに行えます。」と出す。
- 引き継いだitemを、手で実行列から外したとき（`SHR-TAKE-018`。初めは実装者の判断で、2026-12-23に、
  利用者が、この形に決めた。`SHR-DEC-239`）: 外す前ではなく、外した
  直後に確かめる。appには、実行列から外す前に確かめる差し込み口が無い（外す道は、編集modeの列の間の
  移動、地図のpopup、itemの削除、の3つに分かれている）。列の間の移動は、D&Dと`transfer`の性能を測る
  道なので、そこへ確認を足さない形にした。
  - 同期が、引き継いだitemが自分の実行列から無くなったことを見つける（`RoomHandoffView.dropped`。
    成立している自分の`takeover`で、実行列へ入れ終えていて、済んでおらず、いま実行列に無いもの。同期が
    自分で外している途中の分は、数えない）。
  - 画面（`SharingReturnHost`）が、「Aさんから引き継いだN件を、実行リストから外しました。Aさんへ
    返します。ほかのメンバーが引き継げるようになります。」と出し、「返す」「返さずに、実行リストへ戻す」を
    尋ねる。「返す」で、記録を`cancelled`にする。「戻す」（Escapeも同じ）で、外す前の位置へ入れ直す
    （`putBackTakeovers`。同期が覚えている、外す前の並びを使う）。
  - serverとつながっていないときは、「返す」を押せない形にし、「通信できないため、いまは返せません。
    実行リストへ戻してください。」と出す（「戻す」だけを選べる）。決定の「理由を示して、外す操作を断る」
    を、外した後に戻す形で満たす。
  - 同じスペース・優先度のitemを一緒に外したときは、外れた引き継ぎの全部を、1つのdialogで尋ねる。
  - itemそのものを削除したとき（hostか、追加した本人）は、itemが無くなるので、尋ねない。

### 20.9 場合ごとの扱い

- 引き継いだ人も中断したとき: 作りを足さない（`SHR-DEC-223`）。次に引き継いだ人の端末が、前の引き継ぎの
  記録を`done`にする（protocol 4.6の最後の行）。元の持ち主のrouteには、そのitemが残るが、成立している
  申し出があるので、「取得済み」として扱われ、もう一度は引き継がれない（protocol 5.12の計算）。
- 中断中の人が、引き継ぐ側になること: 止めない（計画書の`RTO-ASM-12`）。
- 同じaccountの2台: それぞれが、自分の側の実行列の出し入れと、確認を行う。引き継ぐ操作をしていない
  端末は、今の受け取りと同じく、仮の位置へ入れる（決めた並びは、操作した端末のrouteとして送られ、
  別の端末は、今の決まりどおり、自分の並びを持つ）。
- itemが削除されたとき、対象の日が日ごとの設定から消えたとき: 今の申し出と同じ（使わない。片付ける）。
- 退出、remove、終了: protocol 5.12の片付け。確認の文に、「引き継がれていない残りがN件あります」を足す
  （`components/RoomDetail.tsx`）。段7で作った（下の「段7で作った分」）。
- hostの中断: 印と引き継ぎは、ほかのmemberと同じである。hostだけの操作は、引き継がない
  （`SHR-TAKE-025`）。
- つながっていないとき、送受信を担当していないtab: 印と引き継ぎの操作を、押せない形にして、理由を示す
  （「戻りましたか？」の「中断を外す」と、通知の「中断を外す」も同じ。20.12）。

段7で作った分（2026-12-23。`SHR-TAKE-024`、`SHR-DEC-172`、`190`、`203`）:

- 片付け（`data/roomService.ts`）: 退出とremoveの書込に、その人が対象の印の削除を入れ、終了で、印を全部
  消す（protocol 5.12の「段7で確定した細部」）。同期の側は、変えていない。印と記録がserverから消えると、
  今の作りのまま、印の表示と受託アイテムの一覧から消え、引き継いだitemは、引き継いだ人の実行列に残る
  （手で外したのではないので、「返しますか」は尋ねない）。
- 退出の確認（`components/RoomDetail.tsx`）: 自分の残りのうち、引き継がれていないものの件数を、今の
  確認の文の下へ足す。日が2つ以上のときは、日ごとの件数も出す。数えるのは、このtabがroomを追っていて、
  つながっているときだけである（数えられないときは、今までの確認のまま）。日は、eventのitemの日から
  求める（実装者の判断。itemの無い日には、残りが無い）。
- 「中断する」のbutton: 退出の確認の、「退出する」と「やめる」の間に出す。出すのは、共有の画面の後ろに
  表示している日（`SHR-DEC-173`）が、このroomのeventの日で、その日に引き継がれていない残りがあり、
  その日の自分の印が無く、印を付けられる（つながっている）ときである。押すと、もう一度は確かめずに、
  その日の印を付け、確認を閉じて、「（日）を、中断にしました。退出は、していません。…」と出す
  （実装者の判断。退出の確認が、1回の確認に当たる）。付けられなかったときは、理由を出して、確認に残る。
  表示中の日を、共有の画面へ渡す口を足した（`App.tsx`から`SharingPanel`の`shownDay`）。
- 残りがある日が、表示中の日でないとき（別の日、別のevent）は、件数だけを出し、buttonは出さない
  （実装者の判断。印は表示中の日に付く、という決まりのまま。その日を表示して、開き直せば出る）。
- removeの確認: 外す人の残りのうち、引き継がれていないものの件数を、確認の文の下へ足す。
- 印を付けた人がいなくなった後の表示（「退出したメンバーが…に設定」）は、段2で作ってある。
- 画面の文は、2026-12-23に、利用者が確かめて確定した（`domain/takeoverTexts.ts`の`takeoverLeaveNote`、
  `takeoverLeavePausedText`、`takeoverRemoveNote`。`SHR-DEC-204`。退出の確認の文は、縮め、「参加者」と
  書く形に直した）。

### 20.10 変えないもの（回帰として確かめる対象）

- 19.9の全部。
- 今の`give`と`take`の動き（成立したときの、渡した側の確認なしの取り外し、受託アイテム、「受託を終える」で
  実行列に残ること）。変わるのは、`takeover`の記録があるitemだけである。
- 実行列の並びの決まり（hallと優先度のまとまり）、地図の経路の計算、地図の線の、自分の分の描き方。
- 15分確認できないmemberの扱い（`SHR-MARK-004`）と、memberの最終確認の送り方（2分ごと）。
- 性能4群の対象の操作。引き継ぎの計算は、共有中のeventの、引き継ぐ画面の中だけで動く。

### 20.11 確かめていないこと

実装の後も、確かめていない点は、次のとおりである（確かめた内容と結果は、計画書12章と13章、実行計画
11.40にある。20.12で直した分は、20.12の末尾）。

- rulesが、Firestoreのrulesの制約に収まること（引き継ぎの記録100件のbatchで、参照する文書が3つに
  収まるか。protocol 6.3）。
- 距離の計算の時間は、段5で、診断として測った（`SHR-DEC-206`。合格の基準は無い。実行計画11.40の段5）。
  測ったのは、作り物の地図（200×200の4万マス）と、訪問先100か所（自分の残り50、引き継ぎ50。全部が
  1つのまとまり）を、PCのNodeで計算した時間である。実際の地図、スマートフォン、browserのworkerでは、
  測っていない。既存の性能4群は流しておらず、性能は未確認である。
- 方式を選ぶ段は、段5で、PCの幅と、スマートフォンの幅（375×700）の画面の試験と画面写真で確かめた
  （hallが1つの場合だけ。「ホールを回る順」が出る場合、ずれの一覧を開いた場合、道が無い区間の文が
  出る場合の、スマートフォンの幅での表示は、結合試験で中身を確かめただけで、画面写真は無い）。
- 方式を選ぶ段の地図（回る順の番号と線）を、実際の地図（数万マス）と、多くの訪問先（数十か所）で
  見たときの、番号と線の見分けやすさ（確かめたのは、3マスの試験用の地図と、訪問先2か所だけである）。
- 引き継ぐ画面の地図を、実際の地図（数万マス）で見たときの、選んだマスの見分けやすさ（確かめたのは、
  3マスの試験用の地図だけである）。
- 複数の訪問先を、まとめて実行列へ入れたときの、listの画面とfocus modeの表示。
- 画面の文と、privacyの文面（16.1へ足した2文）は、2026-12-23に、利用者が確かめて確定した
  （`SHR-DEC-204`）。実際の端末の画面での見え方は、確かめていない。

### 20.12 実装を決定と突き合わせて、直した点（2026-12-23）

実装の後に、決定と実装を1件ずつ突き合わせ、差のあった点を、利用者が決めた（`SHR-DEC-234`〜`247`。
計画書5.7の`RTO-DEC-71`〜`84`）。この節は、その結果の実装である。rulesと、serverの文書の形は、
変えていない（`sharing-fs-v4`のまま）。

直した点:

- 中断中の人が、引き継ぐ、返す（`SHR-DEC-234`）: 自分が引き継いだとき（1件でも通ったとき）と、返した
  とき（「まとめて返す」、手で外した分を返す）を、「戻りましたか？」のきっかけに数える
  （`data/sharingHandoffSync.ts`の`takeOver`、`giveBack`）。数えるのは、印が立っている日の分だけである。
- 付いたときの通知から外す（`SHR-DEC-235`）: ほかの人が、このaccountを中断にしたときの通知に、日を
  持たせる（`SyncNotice.pauseDayKey`）。appの通知（数秒で消える。文字だけ）の代わりに、同期のiconの
  部品（`components/SharingSyncIndicator.tsx`）が、文と「中断を外す」「閉じる」を持つcardを、画面の
  上に出す。cardは、閉じるか、印が外れるか、panelでその通知を閉じるまで出る。panelのお知らせの
  その行にも、「中断を外す」を出す。どちらも、その日の自分の印が立っている間だけ出し（印が外れたら、
  buttonは消え、文は残る）、表示中の日によらない。serverとつながっていないときは、押せない形にして、
  理由を出す。読み上げ用の領域は、置かない。
  - appの通知に、buttonは持たせていない（appの通知の状態は、文字と種類だけの、検査つきの値である。
    共有の外の作りを変えない）。
  - 同じ時に、ほかの通知も届いたときは、最後の1件を、今までどおりappの通知で言う。中断の通知が
    最後なら、appの通知は出さず、cardだけを出す。
  - 戻った人への確認が開いている間は、cardを出さない（`SHR-DEC-256`。2026-12-24）: 「引き継がれた
    アイテム」「戻りましたか？」と、引き継いだ分が実行リストから外れたときの確認
    （`components/SharingReturnHost.tsx`の3つ）のどれかが開いている間である。確認を閉じた後、印が
    まだ付いていれば、cardが出る。確認は、開いている間だけ、`hooks/returnQuestionShown.ts`へ、開いている
    ことを知らせる（描く前に知らせるので、2つが同時に描かれることは無い）。同期のiconの部品は、それを
    読んで、cardを描かない。panelのお知らせの行の「中断を外す」は、そのまま出る。印と、引き継ぎの動きは、
    変えていない。数秒で消えるappの通知は、変えていない（確認が開いた直後の数秒は、確認の見出しに
    重なることがある）。
    - 理由: cardは、どの画面の上にも出る（`z-[10000]`）。中断にされた人の端末がつながったまま、続けて
      引き継がれると、cardが、確認の説明の文と、一覧のはじめの行を隠していた（運用計画16.11）。
- 飛ばしたitemの件数（`SHR-DEC-236`）: 引き継ぐ画面の一覧の上に、飛ばした分があるときだけ、
  「受け渡しの申し出があるN件は、引き継ぎでは飛ばします。」を出す。hallの見出しは、「（ほかに、
  引継済2件、申し出あり1件）」のように、数を並べる（`domain/takeoverTexts.ts`の`takeoverSkippedText`、
  `takeoverHallLabel`。数は、`domain/takeovers.ts`の`skippedForOffers`）。「地図で選ぶ」の表示には、
  出していない。文は、利用者が確かめて、確定した（文の一覧の`L-01`、`L-02`）。
- 操作した本人への知らせ（`SHR-DEC-241`）: 印を付けた、外した、引き継いだ、返した本人の端末は、
  その操作を、panelのお知らせにだけ残す（`SyncNotice.own`。画面には言わない。未読の印も付けない）。
  同じaccountの別の端末にも、同じ形で残る。文は、「あなたが、ホストさんを1日目の中断にしました。」
  「あなたが、1日目の巡回を中断しました。」「あなたが、ホストさんの1日目の中断を外しました。」
  「あなたが、1日目の中断を外しました。」と、ほかの人へ出す引き継ぎ、返しの文の主語を「あなた」に
  したもの（`domain/pauseTexts.ts`、`domain/takeoverTexts.ts`）。文は、利用者が確かめて、確定した
  （文の一覧の`L-03`〜`L-07`）。
  - 自分の「引き受ける」の申し出が、端末によって引き継ぎに変わったときの通知は、今までどおりである。
  - 持ち主が「全部残す」を選んだことは、選んだ本人のお知らせには残さない（引き継いだ人へ知らせる
    通知だけである）。
- 地図の線から除く分（`SHR-DEC-243`）: 中断の印が立っている持ち主の、成立している普通の受け渡し
  （`give`、`take`）の分も、`RoomHandoffView.takenOver`へ入れ、持ち主の線から除く。持ち主の端末が
  戻って、そのitemを実行列から外すと、routeから消える。印が外れると、今までどおり、線に出る。
  本人が「全部残す」を選んだ引き継ぎの分は、除かない（今までどおり）。
- 中断中の本人の、購入状態の変更（`SHR-DEC-245`）: 印が立っている日のitemなら、自分の実行列に
  無いものでも、購入状態を変えたら、きっかけに数える（itemの日で判定する。`domain/sharedMap.ts`の
  `itemIsOfDay`）。
- 選択の覚え方（`SHR-DEC-246`）: 方式と、後回し・遅参を後で回るかの選択を端末に覚えるのは、確定の
  buttonを押したとき（押せる状態で）だけである。serverの答えは、待たない。optionを出していない
  ときは、optionの値を書き換えない。
- 戻ったときの確認の、印を外すcheck（`SHR-DEC-247`）: 初めは、入っていない。確認を出すたびに、
  入っていない状態へ戻す。

決定のとおりに動いていなかった所（決定は変えずに、直した）:

- 同じaccountの2台（`SHR-DEC-202`）: 1台で「全部残す」を選んでも、もう1台では尋ねる（20.7）。
- 集中モード（`SHR-DEC-230`）: 遅参のphaseから、後回しのphaseへ「最初から開始」で入るときも、順を
  決める（20.6）。「前へ」で遅参の最初の訪問先から後回しへ入るときと、「途中から再開」は、今までどおり、
  決めない。
- ずれの数え方（`SHR-DEC-211`）: optionがonのとき、引き継ぎの前と後で、同じ数え方をする。phaseごとに、
  地図に場所がある訪問先、無い訪問先の順である（`domain/takeoverPlan.ts`の`takeoverTurnVisits`、
  `takeoverTurnsBefore`）。動いていない訪問先を、「遅くなる」と数えない。
- 「戻りましたか？」の「中断を外す」（`SHR-DEC-217`）: serverとつながっていないとき、押せない形に
  する（20.7）。

直さなかった所（既知の制限）:

- 「残り」の数え方: 返された引き継ぎの記録（`cancelled`の`takeover`）のitemを、持ち主のrouteに
  無くても、残りに数える（`domain/takeovers.ts`の`describeRemaining`）。中断中は、持ち主の端末が
  入れ直すのを待つので、数えるのが正しい。次の順のときだけ、もう持っていないitemが残りに出る:
  引き継がれて、返された。本人が印を外し、端末が入れ直した。本人が、手で実行列から外した。本人が、
  もう一度、中断になった。この場合、ほかの人が、そのitemを引き継げる（引き継いだ人の実行列へ入る）。
  serverの記録からは、「入れ直した後に外した」と「まだ入れ直していない」を見分けられない。見分ける
  には、持ち主の端末が「入れ直した」と記録する書込（protocolの追加）が要る。時刻で推し量る直し方は、
  itemを黙って残りから落とす恐れがあるので、取らない。sourceを読んで確かめた。動かしては、
  確かめていない。利用者が、今のままにすると決めた（2026-12-23。`SHR-DEC-248`）。書込は、足さない。
  引き継ぐ人は、選ぶ画面で、そのitemを選択から外せる。

「今のまま」と決まった点（実装は変えていない。元の決定の文を、次のとおりに読む）:

- 同期のiconの「止」の印（`SHR-DEC-237`）: 表示中の日に、引き継がれていない残りがある間だけ出す。
  日を表示していない画面では、どの日の残りでも出す。
- 引き継いだitemを、実行列から外したときの確認（`SHR-DEC-239`）: 外した直後に確かめる（20.8）。
- 退出の確認の「中断する」（`SHR-DEC-240`）: 表示中の日に残りがあるときだけ出し、押すと、確認を
  はさまずに印を付ける（20.9）。
- 同時に引き継いだとき（`SHR-DEC-242`）: 100件を超える選択は、100件ごとに確かめ、通ったまとまりは
  入れる。1件も残らないときは、確定を押せない形にし、画面は自動では閉じない。
- 歩く距離（`SHR-DEC-244`）: 順を決める距離は、歩数で求める。確認の地図の線は、経路の計算で描く
  （20.6）。
- ずれの1件ごとの一覧（`SHR-DEC-246`）: 選んでいる方式の分を出す。

画面写真を見てから決まった点（初めは保留だった。直した）:

- 地図のセルの「中断」の印（`SHR-DEC-238`。`features/map/canvas/cellMemberPlacements.ts`の
  `drawCellMemberPlacement`）: 直す前は、持ち主の全員が中断か未確認のときだけ破線になり、「止」は、
  頭文字と一緒にセルの余白に入るときだけ添えた。実際の地図では、「止」が出ず、未確認の人の印と同じ形に
  なった（計画書5.7）。次のとおりに直した。
  - 斜めの線: セルの持ち主（印に出す人）に、中断の人が1人でもいれば、四角の中に、左下から右上への線を
    1本描く。線は、破線にしない。枠だけの印では、印の色で、塗りの印（開いているitemの全部を、動いている
    人が持つ）では、地の色で描く。重なりの二重の枠があるときは、内側の四角の中に描く。太さは、枠と同じ。
  - 混ざるセル: 中断の人と、動いている人が持つセルにも、同じ線を描く。枠を破線にする条件（持ち主の全員が
    中断か未確認）は、変えない。
  - 文字: 頭文字（または人数）と「止」の全部が余白に入らないとき、「止」だけが入るなら、「止」だけを
    添える。どちらも入らないときは、添えない。
  - セルの値（`CellMemberPlacement`）は、足していない。中断の人がいるかどうかは、印に出す人
    （`otherPlacedMembers`。roomの人数の上限から、切り捨ては起きない）から、描くときに求める。
  - 行の印（`SharingPlacementMark.tsx`）と、受け渡しの印（右下のひし形）は、変えていない。

確かめたこと、確かめていないことは、計画書13章の記録にある。性能4群は、この節の変更の後（commit
`13daf07`）に、`short`（各5回）で測り、合格した（計画書12章。2026-12-23）。10回（`completion`）では
測っていない（集中モードの変更は、「最初から開始」で遅参から後回しへ入るときに、順を1回決める所だけで
ある。地図の印の変更は、中断の人がいるセルごとに、線を1本描く所と、文字の幅をもう1回測る所だけである）。

### 20.13 itemを持っている人による、内容の変更（2026-12-24）

受け渡しで受け取った人と、引き継いだ人が、持っている間、そのitemの内容を変えられるようにした
（`SHR-DEC-262`、`264`〜`267`。確かめ方は`SHR-DEC-268`）。rulesと、itemの文書の形を変えた
（`sharing-fs-v4`のまま。v4は、まだproductionへ出していない。protocol 3.5、5.5、6.2、6.3）。

変えられるもの、変えられないもの:

| 項目                                                       | 持っている人 | 追加した人 | host |
| ---------------------------------------------------------- | ------------ | ---------- | ---- |
| circle名、block、番号、title、予定の数量、優先度、URL      | ○            | ○          | ○    |
| 参加日、保護設定（手で変える）                             | ×            | ○          | ○    |
| 削除                                                       | ×            | ○          | ○    |
| 購入の記録（購入状態、価格、備考）と、自動の保護の引き上げ | ○（全員）    | ○          | ○    |

予定の数量を、実行モード・集中モードで変えたとき（2026-12-26。機能間の不整合の調査の4番）:
本体は、保護設定が「保護なし」のitemを「削除のみ許可」へ上げる。購入の記録が変わらないので、
rulesが認める引き上げ（購入の記録の更新と一緒のもの）には当たらない。持っている人の端末では、
保存の前の検査は、この引き上げを、保護設定の変更として止めない（`domain/syncOperations.ts`の
`isQuantityRaise`）。同期は、この引き上げを送らず、先に端末の保護設定をroomの値へ戻してから、
数量の変更を送る（`data/sharingSync.ts`の`withoutHolderQuantityRaise`）。保護設定は、roomの値の
ままになる（`SHR-DEC-266`のとおり）。rulesは、変えていない。

「持っている」の決め方（`SHR-DEC-267`、`268`）:

- 端末: 自分が受け取った、成立している（`accepted`）記録があり、用を済ませていないitemである
  （`domain/handoffs.ts`の`entrustedHolderUid`。「受託アイテム」の一覧と同じ集まりから、用を済ませる
  変更が判定を待っているitemを除いたもの）。`give`、`take`、`takeover`を区別しない（`SHR-DEC-264`）。
  画面、保存の前の検査、同期が送る変更を作る所は、これを使う。
- server: itemの文書の`heldFromUid`が指す記録（`handoffs/{heldFromUid}_{itemId}`）が`accepted`で、
  受け取った人が本人であること（rulesの`holderContentUpdate()`）。同期は、送る直前に、serverが`accepted`と
  して持つ記録（`acceptedHolderUid`）から、`heldFromUid`を付ける。
- 2つは、同じではない。端末は、用を済ませる変更をした時点で「持っていない」と扱うが、serverは、記録が
  `accepted`の間は受け付ける（端末のほうが厳しい）。`give`の記録で、受け取った人でない人が購入済にした
  場合は、記録が`accepted`のままなので、受け取った人は、引き続き変えられる。

作った所:

- rules（`firebase/firestore.rules`）: itemの文書に、任意のkey `heldFromUid`を足した。作成では持てず、
  hostと作成者の更新、購入の記録の更新では変えられない。`holderContentUpdate()`を、`content`の更新の
  3つ目の道として足した。
- 送る操作（`domain/syncOperations.ts`、`data/firebaseSharingApi.ts`）: `content`の操作に、任意の
  `heldFromUid`を持たせ、付いていれば、文書へ書く。
- 同期（`data/sharingSync.ts`）: hostでも作成者でもないmemberの端末で、持っているitemの内容の違いを
  送る（`memberMayChange`の`held`）。参加日、保護設定、取り込み元を変える違いと、削除は、今までどおり、
  serverの内容へ戻す。送る直前に`heldFromUid`を付け、1回の要求には10件まで入れる
  （`HELD_EDIT_BATCH_LIMIT`）。持っているitemでは、URLの違いも、端末の変更として扱う
  （`HOLDER_KEPT_RESTORED_FIELD_NAMES`）。
- 保存の前の検査（`domain/itemChangeGuard.ts`の`sharedItemChangeBlockedReason`の`held`、
  `bridge/sharingBridge.ts`）: 持っているitemでは、内容の変更を通す。参加日と保護設定を変える保存は、
  専用の文（`HOLDER_OWNER_FIELDS_REASON`）で断る。削除は、今までの文（`MEMBER_DELETE_REASON`）で断る。
- 入力の規則の口（`app/ports/ItemEntryRulesPort.ts`、`app/state/itemEntryRules.ts`、
  `domain/itemEntryRules.ts`）: itemごとの立場を、「自分のもの」「持っている」「ほか」の3つにした
  （`ItemEntryStanding`、`useItemEntryStanding`）。共有していないeventと、hostの端末では、今までどおり、
  何も止めない。
- 画面: 編集のdialog（`ItemEditDialog`）は、持っているitemで、内容の欄を開き、参加日を変えられない形に
  して、上に説明（`ItemEntryNotice`）を出す。listのcard（`ShoppingItemCard`）は、内容の操作（数量など）を
  開き、保護設定のbuttonは、押すと、文で断る。地図のpopup（`CellItemsPopup`）と、限数のdialog
  （`LimitedPurchaseMissingListView`）も、同じ立場で開く。読み上げ用の領域は、足していない。
- 説明と断りの文を分ける口（`SHR-DEC-270`）: 入力の規則に、任意の`itemOwnerFieldsNote`を足した
  （編集のdialogの上に出す説明。無ければ、断る文を出す）。formの口（`ItemEntryGate`）の
  `ownerFieldsNote`が、それを渡す。内容が閉じているitemでは、`null`にする（内容を断る文が出る）。
  cardの保護設定のbuttonと、保存の前の検査は、今までどおり、断る文（`itemOwnerFieldsBlockedReason`、
  `HOLDER_OWNER_FIELDS_REASON`）を出す。
- privacyの文面（16.1）: 1文を足し、1文を改めた。

画面の文（2026-12-24に、利用者が確かめ、3つを直して確定した。`SHR-DEC-269`。同じ日に、持っている人への
説明と、断る文を、別の文に分けた。`SHR-DEC-270`）:

- 断る文（他人のitemの内容。`MEMBER_CONTENT_REASON`）: 「共有中のイベントでは、ほかの人が追加した
  アイテムの内容の変更は、共有を作成した人、そのアイテムを追加した人、そのアイテムが受託中・引継済の
  人だけができます。購入の状態、金額、備考は変更できます。」（初めの案は、「…そのアイテムを受け取って
  持っている人（受託中・引継済）だけが…」だった。画面の印と同じ語だけで書く）
- 持っている人への説明（編集のdialogの上。`HOLDER_OWNER_FIELDS_NOTE`）: 「受託中・引継済のアイテムです。
  参加日と保護設定のほかは、変更できます。」（初めの案は、「受け取ったアイテム（受託中・引継済）の
  参加日と保護設定の変更は、共有を作成した人と、そのアイテムを追加した人だけができます。そのほかの
  内容は変更できます。」だった。短くした。参加日と保護設定を変えられる人は、書かなくなった）
- 持っている人の、参加日と保護設定の変更を断る文（cardの保護設定のbuttonを押したときと、保存の前の
  検査。赤い通知。`HOLDER_OWNER_FIELDS_REASON`）: 「受託中・引継済のアイテムの参加日と保護設定は、変更
  できません。」（`SHR-DEC-269`では、上の説明と同じ文を出していた。断りが「変更できます。」で終わる
  ので、分けた。buttonを押したときにも「参加日と」が出るが、文を1つにして、どちらで出ても事実と合う
  ようにした）
- 元へ戻したときのお知らせ（`MEMBER_CONTENT_NOTICE`）: 「共有中のイベントでは、ほかの人が追加した
  アイテムの内容の変更は、共有を作成した人、そのアイテムを追加した人、そのアイテムが受託中・引継済の
  人（参加日と保護設定を除く）だけができます。削除は、共有を作成した人と、そのアイテムを追加した人
  だけができます。まとめての追加は、共有を作成した人だけができます。この端末の変更を元へ戻しました。」
  （断る文に、そろえた）

場合ごとの扱い:

- 内容を直し、同じ保存で購入済（売切、欠席）にした: 内容の変更も送る（持っているかどうかを、その保存の
  購入の記録を数える前に見る）。その後は、変えられない。
- 用を済ませた後、「受託を終える」の後、返した後、記録が消えた後（相手の退出など）: 変えられない
  （編集のdialogは、今までの、他人のitemの形に戻る）。
- 保護設定だけを変えた保存が、検査を通らずに入った（fileの復元など）: 今までどおり、何も言わずに戻す
  （`SHR-DEV-003`）。参加日を変えた保存は、お知らせを出して戻す。内容と保護設定を一緒に変えた保存は、
  全体を戻す。
- 中断した本人: 自分が追加していないitemの内容は、今までどおり、変えられない（引き継がれた後も、
  引き継がれる前も）。
- 引き継いだ人も中断し、別の人がその分を引き継いだ: 新しく持った人が変えられる（rulesの試験で確かめた）。
  文書の`heldFromUid`は、その人の書込で置き換わる。先に引き継いだ人の記録は、成立したまま残るので
  （`SHR-DEC-223`）、その人の書込も、rulesは通す。その人の端末の画面でどう出るかは、確かめていない。
- つながっていない間: 今までどおり、自動では送らず、「要確認」へ入れる（`SHR-OFF-001`）。

知っている限界:

- 内容の変更と、用を済ませる購入状態を同じ保存で行い、購入の記録と、記録を`done`にする書込が、内容の
  変更より先にserverへ届くと、内容の変更は、rulesに断られる（serverの内容へ戻り、「要確認」に
  「送れなかった変更」として出る）。順は、同期が送る順で決まり、試験では、内容の変更が通っている
  （`sharingSync.heldItems.test.ts`、`sharingHeldItems.emulator.test.ts`）。遅い回線での順は、確かめて
  いない。
- itemの文書に、`heldFromUid`が残る（最後に、持っている人として内容を変えた書込の値）。権利は与えないが、
  roomのmemberは、読める（そのitemを、誰の実行列から受け取った人が直したかが、分かる）。
- 持っている人が変えた内容は、hostが後で表から「アイテム更新」を行うと、保護設定によっては、表の内容で
  上書きされる（今の保護設定の規則のまま。`SHR-DEC-262`の「どのitemでも」を決めたときに、受け入れた）。
- 1回の要求に入れる、持っている人の変更は、10件までである。11件以上を一度に変える操作は、appに無い
  （編集は、1件ずつである）。つながり直した後の送り直しでは、10件ずつ、順に送る。

確かめたこと:

- rules（emulator。`firebase/tests/rules-item-holders.test.mjs`）、client（emulator。
  `data/sharingHeldItems.emulator.test.ts`）、同期（試験用のserver。`data/sharingSync.heldItems.test.ts`）、
  検査と画面（`domain/itemChangeGuard.test.ts`、`domain/itemEntryRules.test.ts`、
  `domain/handoffs.test.ts`、`components/SharingMemberItemEntry.integration.test.tsx`、
  `hooks/memberAddEntry.integration.test.tsx`、`bridge/sharingBridge.test.ts`）、3台の画面
  （`tests/sharing-browser/sharing-held-item-edit.spec.ts`。PCの幅と、スマートフォンの幅の編集のdialog）。

確かめていないこと:

- 実際のFirestoreでの動作（test用projectへ、このrulesを置いていない。切り替えの準備の作り直しは、
  運用計画16.12）。
- 実際の端末（Android）での、編集のdialogの見え方。
- 追加した人やhostが、受け渡し中のitemの参加日を変えたときの、記録の動き（`SHR-DEC-265`に書いた点。
  今回は、変えていない）。
- 性能4群は、流していない。性能は未確認である（listのcardは、立場の値を読む口を、今までの「自分の
  ものか」の口と置き換えただけで、購読の数は増やしていない）。
