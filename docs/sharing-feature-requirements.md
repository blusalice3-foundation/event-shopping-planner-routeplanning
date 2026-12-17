# 共有・連携機能 要件

> 状態: Draft（2026-12-10 改訂）。M5まで実装済み（2026-12-14時点。M6は未着手）
>
> 対象: `event-shopping-planner-routeplanning-1.9.6.7`
>
> 旧版向け文書の実装実績、migration、RPC、試験PASS、工数、SHA、承認状態は継承しない。
>
> 2026-12-10の利用者決定（基盤をFirebaseへ変更、Google login必須など）を反映した。決定の経緯は
> [改訂案](./sharing-feature-revision-proposal-20261210.md)にある。
>
> 2026-12-17: 端末を無くした・壊した後に、同じGoogle accountの別の端末で続きを行えるようにする要件を
> 加えた（4.13、`SHR-DEV-001`〜`005`、`SHR-DEC-037`〜`041`）。server契約は`sharing-fs-v2`になる。
> codeとemulatorでの試験は済み。productionへの切り替えは未実施である（手順は
> [運用計画](./sharing-feature-operations.md) 14章）。

## 1. この文書の役割

本書はMVPの機能要件、非機能要件、対象外、受入条件の正本である。実装順は
[新規実装プラン](./sharing-feature-plan.md)、技術方式は[設計](./sharing-feature-design.md)、
server契約は[protocol](./sharing-feature-protocol.md)、試験方法は
[検証計画](./sharing-feature-verification.md)を参照する。

要件IDの状態は、文書が存在することではなく、現行treeの成果物と同じcommitで再実行できる
試験によって判定する。本書を作った時点（2026-12-10）の要件状態は、すべて未実装だった。M4までに
実装した範囲は[新規実装プラン](./sharing-feature-plan.md) 5章、要件ごとの試験の有無は
[要件trace matrix](./sharing-feature-trace-matrix.md)にある。実装が要件と違う点（`SHR-JOIN-001`、
`SHR-UX-007`など）と、その扱いの決定は、新規実装プラン9章にある（2026-12-14）。`SHR-UX-007`は、
同日に、実装へ合わせて直した。

## 2. 用語

| 用語               | 意味                                                                               |
| ------------------ | ---------------------------------------------------------------------------------- |
| local event        | 現在のbrowserに保存されているevent。変更可能な表示名（event名）をkeyにしている     |
| room link          | local eventとroomの結び付け。共有専用のdatabaseに保存する                          |
| room               | 1つのeventを小規模グループで共有するserver上の単位                                 |
| host               | roomを作成し、商品構造とroom終了を管理するmember                                   |
| member             | Google loginでroomへ参加する利用者                                                 |
| shared projection  | `ShoppingItem`から明示的に選んだ共有対象field                                      |
| 購入の記録         | `purchaseStatus`、`limitedPurchasedQuantity`、`price`、`remarks`の4 field          |
| 商品内容           | shared projectionのうち、購入の記録以外のfield                                     |
| 地図               | XLSXから取り込んだマス目のdata（マス目、結合、block定義）。画像ではない            |
| route              | 日ごとの回る順番（実行列の並び、hallの順番、hallごとの訪問順）。線は端末が計算する |
| server replica     | 最後にserverで確定したroom／item状態のlocal copy                                   |
| optimistic overlay | server確定前にUIへ一時表示する端末上の変更                                         |
| outbox             | 未送信または結果確認待ちの共有command                                              |
| operation ID       | 同じ副作用を安全に再送するための一意なID                                           |
| rules              | Firestore Security Rules。serverで読み書きを許可・拒否する定義                     |
| fallback           | 選択した端末の共有senderを停止し、その端末だけlocal運用へ移す明示操作              |

## 3. MVPの利用条件

- hostを含め2〜5人（2026-12-10決定）
- 最大300商品（仮置き。M2・M6で実測して固定する）
- room期限は既定72時間、最大7日（2026-12-10決定）。期限が切れた後は、延長できない（2026-12-12決定）
- 1つのlocal eventにつき同時に有効な共有roomは1つ。これは端末内のUX制約であり、
  serverが全端末へ強制する不変条件ではない
- 1つのaccountが同時に持てるroomは、作成2、参加を含めて5（2026-12-10決定）
- 1つのroomで共有できる地図は最大6枚、1枚は圧縮後で約3.6 MBまで（仮置き。`SHR-DEC-029`）
- 面識のある小規模グループによる限定利用
- PC Chrome／Edge、Android Chrome／PWA
- serverはFirebaseの無料plan（Authentication、Firestore）を使い、Cloud Functionsを使わない
- 無料枠の超過時やserver停止時のSLA、同一roomへの完全復旧は保証しない

## 4. 機能要件

### 4.1 起動と既存機能の保護

| ID            | 要件                                                                                                      |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| `SHR-FLG-001` | client feature flagが未設定またはfalseなら共有入口を表示せず、Auth、Firestore接続、outbox送信を開始しない |
| `SHR-FLG-002` | Firebaseの接続設定が欠落または不正な場合、既存local機能を通常どおり利用できる                             |
| `SHR-FLG-003` | server gateはclientに依存せず、room作成、参加、業務writeを個別に停止できる                                |
| `SHR-FLG-004` | 共有機能を使わない利用者に、loginを求めない                                                               |
| `SHR-LOC-001` | 共有機能の有効／無効にかかわらず、既存eventの閲覧、編集、保存、XLSX export／importを維持する              |

### 4.2 識別子とroom link

2026-12-10の決定により、eventへ固定IDを追加しない。既存のevent data、XLSX、backupの形式を変えない。

| ID           | 要件                                                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SHR-ID-001` | room linkは共有専用databaseで持ち、既存のevent dataの形式（`EventMetadata`、XLSX、backup）を変えない                                                                                                   |
| `SHR-ID-002` | eventのrenameとdeleteにroom linkが追従する。共有機能が動いていない間にrenameされた場合は、item IDの一致でeventを探し、利用者の確認のうえで結び直す。候補が複数ある場合は、利用者が選んだものへ結び直す |
| `SHR-ID-003` | 既存item IDは破壊的に変更しない。serverではroom内のitem文書のIDとして使う                                                                                                                              |
| `SHR-ID-004` | 新規itemの発番は`crypto.randomUUID()`へ統一する（現行は、手動の1件追加だけが時刻と乱数による発番である）                                                                                               |
| `SHR-ID-005` | event名、商品名、circle名、配置の一致だけでlocalとserverのentityをmergeしない                                                                                                                          |
| `SHR-ID-006` | Firestoreの文書IDに使えないitem IDを含むeventは、room作成前に検出して案内する（XLSXのID列には任意の文字列が入りうる）                                                                                  |
| `SHR-ID-007` | room linkの先のeventが見つからず、結び直しもできない場合は、共有の送受信を止めて利用者へ示す。別のeventへ黙って結び付けない                                                                            |

### 4.3 room作成

| ID             | 要件                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| `SHR-ROOM-001` | hostは選択したlocal eventからroomを作成できる                                                              |
| `SHR-ROOM-002` | 作成前に共有field、商品数、期限、member上限、privacy上の注意を表示する                                     |
| `SHR-ROOM-003` | roomは初期itemの完全な登録が終わるまで参加可能状態にならない                                               |
| `SHR-ROOM-004` | room作成は、Google login済みで、server gateが開いており、accountごとの同時room数の上限内の場合だけ成功する |
| `SHR-ROOM-005` | 作成失敗時にlocal eventを変更せず、不完全roomは参加や通常同期に使えない                                    |

### 4.4 招待と参加

| ID             | 要件                                                                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-JOIN-001` | hostは招待URLと同値のQRを表示、copy、失効、再発行できる                                                                                                                           |
| `SHR-JOIN-002` | 招待URLの高entropy秘密はURL fragmentで受け渡し、読取直後に`history.replaceState`で除去し、query parameterや永続logへ出さない                                                      |
| `SHR-JOIN-003` | 手入力codeはMVP対象外とする（7章）。MVPでは、推測できない長さの招待秘密だけを参加資格にする                                                                                       |
| `SHR-JOIN-004` | 参加前にevent名、host nickname、商品数、期限、人数の上限をpreviewする。現在の人数は表示しない（2026-12-12決定）                                                                   |
| `SHR-JOIN-005` | 利用者は本名を避けたnicknameを入力し、Google login成立後に参加する                                                                                                                |
| `SHR-JOIN-006` | 無効、失効、期限切れ、満員、受付停止を区別して表示する。満員と、hostによる受付停止は、1つの文で示す（区別しない。hostが受付を止める画面を作る段階で改めて決める。2026-12-12決定） |
| `SHR-JOIN-007` | 同名eventが存在しても自動mergeせず、IDが一致しない場合は別copyを既定にする                                                                                                        |
| `SHR-JOIN-008` | 生の招待秘密をclientのIndexedDB、localStorage、XLSX、診断exportへ保存しない。他のmemberが読める文書へも保存しない                                                                 |
| `SHR-JOIN-009` | create／invite再発行はonline専用とする。再発行すると旧招待は使えなくなる                                                                                                          |
| `SHR-JOIN-010` | 参加時に、item IDが一致するlocal eventがあれば紐付け候補として示す（同じXLSXを取り込んだ端末を想定）                                                                              |

### 4.5 共有商品

初期MVPの共有対象は次とする。

| 種別       | field                                                            | 更新できるmember                                          |
| ---------- | ---------------------------------------------------------------- | --------------------------------------------------------- |
| 識別       | item ID                                                          | ―                                                         |
| 商品内容   | `circle`、`eventDate`、`block`、`number`、`title`、`quantity`    | hostだけ                                                  |
| 補助情報   | `priorityLevel`、`url`                                           | hostだけ                                                  |
| 保護設定   | `protectionLevel`                                                | hostだけ。購入の記録に伴う引き上げは全員（`SHR-DEV-003`） |
| 取り込み元 | `source`、`sheetIdentityFingerprint`                             | hostだけ（表からの取り込みと「アイテム更新」が書く）      |
| 購入の記録 | `purchaseStatus`、`limitedPurchasedQuantity`、`price`、`remarks` | active member全員                                         |

`url`、`protectionLevel`、`source`、`sheetIdentityFingerprint`の4つは、2026-12-17に加えた
（`sharing-fs-v2`。4.13、`SHR-DEC-037`）。`sheetIdentityFingerprint`は、表の行と照合するための短い
符号で、表の内容そのものではない。

item以外の共有対象（2026-12-10決定。要件は4.10、4.11）:

| 種別              | 内容                                                           | 更新できるmember |
| ----------------- | -------------------------------------------------------------- | ---------------- |
| 地図              | マス目、結合、block定義                                        | hostだけ         |
| hall              | hall定義（地図上の範囲、blockによる簡易hall）                  | hostだけ         |
| 日ごとの設定      | その日に使う地図の選択、itemのhallへの手動割り当て             | hostだけ         |
| memberごとのroute | 日ごとの回る順番（実行列の並び、hallの順番、hallごとの訪問順） | 本人だけ         |

hostだけが読み書きできるもの（2026-12-17。他のmemberには見えない。`SHR-DEV-004`）:

| 種別            | 内容                                                  | 読み書きできるmember |
| --------------- | ----------------------------------------------------- | -------------------- |
| eventの表の場所 | 表（spreadsheet）のURL、sheet名、最後に取り込んだ日時 | hostだけ             |

初期MVPで共有しないもの:

- itemの`lastSyncedAt`、`orderIndex`、`postponed`
- 日ごとのmode（`dayModes`）
- 地図の表示位置、拡大率、回転
- focus modeの現在地
- routeの線（各端末が、同じ地図と回る順番から計算する）
- blockの自動検出の設定（取り込み時だけに使う値）
- UI設定

`assignedTo`はMVP対象外とし、member IDへ正規化する設計が確定するまでserverへ送らない。

| ID             | 要件                                                                                                                                                                                                        |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DATA-001` | 共有開始前に、共有対象fieldへremarksや価格が含まれること、全memberがそれらを書き換えられることをhostへ表示する                                                                                              |
| `SHR-DATA-002` | hostだけが商品内容と補助情報を追加、編集、削除できる                                                                                                                                                        |
| `SHR-DATA-003` | active memberはedit、execute、focus、map、bulkの各既存導線から購入の記録を更新でき、共有中は全導線が共通command境界を通る                                                                                   |
| `SHR-DATA-004` | server payloadはallowlist方式で生成し、`ShoppingItem`全体を暗黙に送信しない                                                                                                                                 |
| `SHR-DATA-005` | 未知field、未知enum、上限超過、無効な数量をrulesで拒否する                                                                                                                                                  |
| `SHR-DATA-006` | item削除はserver上で識別可能なtombstoneとして同期する                                                                                                                                                       |
| `SHR-DATA-007` | 他のmemberの変更を端末へ反映するとき、`protectionLevel`の自動変更や事後通販の確認dialogなど、利用者の操作に付随する処理を起こさない。`protectionLevel`は、serverにある値をそのまま反映する（`SHR-DEV-003`） |
| `SHR-DATA-008` | hostではないmemberによる商品内容の編集、追加、削除は、共有中のeventでは操作の入口で止め、理由を表示する。URLの編集と、保護設定を手で変える操作も、hostだけのものとして同じに扱う                            |
| `SHR-DATA-009` | 共有fieldの最大長や値の上限を超えるitemを含むeventは、room作成前に検出し、該当するitemを示す。黙って切り詰めない                                                                                            |
| `SHR-DATA-010` | 共有中のeventでは、共有fieldの上限を超える入力を、入力の時点で止めて理由を表示する                                                                                                                          |

### 4.6 同期、冪等性、競合

| ID             | 要件                                                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-SYNC-001` | server確定の文書を共有状態の正本とする                                                                                                       |
| `SHR-SYNC-002` | 各mutationはoperation IDを持ち、対象が既に存在する場合はexpected version（`rowVersion`）も持つ                                               |
| `SHR-SYNC-003` | 同じoperation IDの再送で、同じ変更を二重に反映しない                                                                                         |
| `SHR-SYNC-004` | 結果不明のoperationを、新しいoperation IDで作り直さない                                                                                      |
| `SHR-SYNC-005` | serverから届いた確定snapshotだけをserver replicaへ反映する。cache由来のsnapshotや、listenerが接続中であることを同期完了の根拠にしない        |
| `SHR-SYNC-006` | stale versionを黙ってlast-write-winsで上書きしない                                                                                           |
| `SHR-SYNC-007` | 競合時はserver値、端末変更、再適用／破棄の選択を利用者へ示す                                                                                 |
| `SHR-SYNC-008` | outbox残存、結果不明、再取得失敗時は「同期済み」と表示しない                                                                                 |
| `SHR-SYNC-009` | purchase statusと`limitedPurchasedQuantity`の組合せをrulesで検証する（限定購入のときだけ、1以上で予定数量未満。現行のappの規則と同じ）       |
| `SHR-SYNC-010` | 各itemはserver時刻の`updatedAt`と`rowVersion`を持つ。clientは、最後に確定した`updatedAt`以降の変更とtombstoneだけを取得して収束できる        |
| `SHR-SYNC-011` | 一括の購入状態変更は、protocolで定める件数ごとにまとめて確定する。一部が拒否された場合は、対象別の結果を示し、検査なしの上書きへ切り替えない |
| `SHR-SYNC-012` | 競合した変更の結果がserver確定値と同じ状態になる場合は、競合として扱わず成功にする                                                           |

### 4.7 offlineと複数tab

| ID            | 要件                                                                                                                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-OFF-001` | MVPでoffline queueを許す操作は購入の記録の更新だけとする。自分のrouteは、queueへ入れず、最後の状態だけを送り直す（`SHR-ROUTE-005`）                                                                                              |
| `SHR-OFF-002` | outboxを共有専用IndexedDBへ保存し、localStorageへfallbackしない。FirestoreのSDKが持つofflineの書込queueに依存しない                                                                                                              |
| `SHR-OFF-003` | timeoutや応答喪失は`outcome_unknown`として区別し、serverの現在値を読んで結果を確定する。同じoperationを確認なしに作り直さない                                                                                                    |
| `SHR-OFF-004` | reload、sleep、一時的なAuth更新後もoperation IDとpayloadを維持する                                                                                                                                                               |
| `SHR-OFF-005` | 共有の送受信は1 tabに限定する。それ以外のtabでは、共有中のeventだけを編集不可にする（2026-12-10決定）。送受信を行うtabがそのeventをrenameまたはdeleteした後も、古い名前を表示しているtabでは、再読み込みまで編集不可のままにする |
| `SHR-OFF-006` | 資格失効、room終了、protocol不一致、server緊急停止では自動再送を停止する                                                                                                                                                         |
| `SHR-OFF-007` | `navigator.onLine`だけで同期可否や完了を判定しない                                                                                                                                                                               |

### 4.8 memberとroom lifecycle

| ID             | 要件                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SHR-LIFE-001` | member一覧にnickname、role、最終確認時刻と、そこから導いた接続の目安を表示する                                                                                                       |
| `SHR-LIFE-002` | host以外のmemberは退出でき、退出後はroomのitemとmemberをread、writeできない                                                                                                          |
| `SHR-LIFE-003` | hostはopen中に退出できず、先にroomを終了する。host引継ぎはMVPに含めない                                                                                                              |
| `SHR-LIFE-004` | room終了後は通常業務mutationを拒否する                                                                                                                                               |
| `SHR-LIFE-005` | room期限はserver時刻で判定し、期限切れ後のread、writeを拒否する                                                                                                                      |
| `SHR-LIFE-006` | MVPのfallbackは端末単位とする。onlineの一般memberは退出、hostはroom終了を先に試みる。offlineではserver資格を変更せずlocal senderだけを停止し、その後の変更を旧roomへ自動再投入しない |
| `SHR-LIFE-007` | hostは、同じGoogle accountでloginし直せば、別端末や再installの後でもroomを管理できる。server全損から同一roomを復元する保証はMVPに含めない                                            |
| `SHR-LIFE-008` | room終了や共有障害後もlocal eventとXLSX exportを利用できる                                                                                                                           |
| `SHR-LIFE-009` | hostはmemberをremoveでき、対象memberのserver read、writeを同じ処理で失効させる                                                                                                       |
| `SHR-LIFE-010` | hostがroomを終了したとき、server上のitem、地図、日ごとの設定、route、member、招待を削除する。削除しきれなかったroomと期限切れroomは、運用手順で削除する                              |
| `SHR-LIFE-011` | loginしたmemberは、参加中のroomの一覧をaccountから取り直せる                                                                                                                         |

### 4.9 状態表示とaccessibility

| ID           | 要件                                                                                                                                                                 |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-UX-001` | shared、syncing、offline、pending、conflict、outcome unknown、closedを色以外でも区別する                                                                             |
| `SHR-UX-002` | 未送信件数、最終server確認時刻、再試行停止理由を確認できる                                                                                                           |
| `SHR-UX-003` | dialogは初期focus、focus trap、Esc、close後のfocus復帰を備える                                                                                                       |
| `SHR-UX-004` | errorと入力欄を関連付け、非同期状態変更を適切なlive regionで通知する（同期の状態の表示などは除く。下の注）                                                           |
| `SHR-UX-005` | QRと同じ参加情報をcopy可能なURLで提供し、画像だけに依存しない                                                                                                        |
| `SHR-UX-006` | keyboardのみ、200% zoom、狭幅、縦横画面、reduced motionで主要導線を利用できる                                                                                        |
| `SHR-UX-007` | 購入状態が未購入以外のitemに、最後に購入の記録を変えたmemberを色と頭文字の印で示す。自分は区別する                                                                   |
| `SHR-UX-008` | 他のmemberの購入状態の変更、参加、退出を通知として記録し、同期の状態のパネルに並べる。続けて届いた通知を失わない。未読はアイコンの印で示し、設定でその印を止められる |
| `SHR-UX-009` | login状態（未login／login中のaccount）と、login／logoutの操作を共有の入口に表示する                                                                                  |

2026-12-16の利用者の決定による注（画面は[設計](./sharing-feature-design.md) 13章の「2026-12-16に
変えた画面」）:

- `SHR-UX-001`、`SHR-UX-002`: 同期の状態は、headerの上の帯ではなく、状態によって形が変わるアイコンと、
  アイコンから開くパネルで示す。未送信件数、最終server確認時刻、止まった理由は、パネルで確認する。
  eventを開いている間に同期が止まった（「共有停止中」になった）ときは、その時に1回、アプリの通知
  （数秒出る表示）でも知らせる。開いた時点で既に止まっていた場合は、アイコンとパネルだけで示す。
- `SHR-UX-004`: 同期の状態のアイコンとパネル、地図の画面の回る順番を表示する人の切り替え、「別のタブで
  共有中」の表示には、live region（`role="status"`、`aria-live`）を置かない。buttonの名前、開閉の
  状態、dialogの名前は付ける。入力欄のerrorの関連付けと、入口で断った理由のlive regionは、変えない。
- `SHR-UX-008`: 以前は「短い通知で知らせる。設定で止められる」だった。通知は、設定に関わらず記録し、
  パネルを開いたときに見る。設定が止めるのは、アイコンの未読の印だけである。

### 4.10 地図とhallの共有

地図は画像ではなく、XLSXから取り込んだマス目のdataである。取り込みの後に変わるのは、block定義と
hall定義だけである。見本のdataでは、1枚がJSONで約10 MB、圧縮後で約245 KBだった。

| ID            | 要件                                                                                                                                                                |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-MAP-001` | hostは、room作成時に、eventの地図（マス目、結合、block定義）、hall定義、日ごとの設定（使う地図の選択、itemのhallへの手動割り当て）を共有する                        |
| `SHR-MAP-002` | 地図、block、hall、日ごとの設定を変更できるのはhostだけとする。memberの端末では、共有中のeventのこれらの編集と地図の再取り込みを操作の入口で止め、理由を表示する    |
| `SHR-MAP-003` | memberは参加時に地図を受け取り、room linkの先のlocal eventへ反映する。同じ名前の地図が端末に既にある場合は、置き換えることを示して確認を得る                        |
| `SHR-MAP-004` | 受け取った地図は、反映の前に検査する（展開後の大きさ、形式、件数の上限、内容のhash）。検査に通らない地図は反映せず、利用者へ示す。購入の記録の共有は続ける          |
| `SHR-MAP-005` | 地図は圧縮して送り、1文書に入らない大きさは分割する。上限（`SHR-DEC-029`）を超える地図は、room作成前に検出して示す。その場合、地図なしで共有を始められる            |
| `SHR-MAP-006` | hostが地図、block、hall、日ごとの設定を変更したら、memberへ届けて反映する。反映で、memberの表示位置、拡大率、回転を初期化しない（マス目の範囲が変わった場合を除く） |
| `SHR-MAP-007` | 地図を持たないeventと、地図なしの日も共有できる                                                                                                                     |
| `SHR-MAP-008` | 退出、remove、room終了の後も、受け取った地図とhallは端末のlocal eventに残る                                                                                         |
| `SHR-MAP-009` | 共有開始前に、地図とhallも全memberへ配られることをhostへ表示する                                                                                                    |
| `SHR-MAP-010` | 地図の送信、受信、展開、反映を、画面の操作を止めない形で行い、進み具合と失敗を表示する。途中で止まった送受信は再開またはやり直しができる                            |

### 4.11 memberごとのroute

routeの線は保存されておらず、回る順番（実行列の並び、hallの順番、hallごとの訪問順）と地図から、
各端末が毎回計算している。共有するのは回る順番である（2026-12-10決定。`SHR-DEC-026`）。

| ID              | 要件                                                                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-ROUTE-001` | 各memberは、日ごとに自分のroute（回る順番）を持つ。変更できるのは本人だけとする。共有中も、実行列の操作は今までどおり自分の端末のものとして働く。serverにある自分のrouteを、別の端末へ戻せる（`SHR-DEV-005`） |
| `SHR-ROUTE-002` | active memberは、他のmemberを選んで、その人のrouteを地図と一覧で見られる。見るだけであり、自分の実行列とrouteを変えない                                                                                       |
| `SHR-ROUTE-003` | routeの線はserverへ送らない。同じ地図と同じ回る順番から、各端末が計算する                                                                                                                                     |
| `SHR-ROUTE-004` | 自分のrouteの送信は、実行列の操作の確定後に、操作の反応の外で行う。続けて行った変更はまとめ、最後の状態だけを送る                                                                                             |
| `SHR-ROUTE-005` | offline中の変更は端末に残し、再接続後に最後の状態だけを送る。途中の経過は送らない                                                                                                                             |
| `SHR-ROUTE-006` | 他のmemberのrouteには、最後に更新された時刻を表示する。そのmemberが未送信の変更を持っている可能性があることを、確定した内容のように見せない                                                                   |
| `SHR-ROUTE-007` | 他のmemberのrouteに、自分の端末で場所を決められないitem（地図にないblockや番号、削除されたitem）が含まれる場合は、欠けていることを示す                                                                        |
| `SHR-ROUTE-008` | 退出、remove、room終了のとき、そのmemberのrouteをserverから削除する。端末の実行列は変えない                                                                                                                   |
| `SHR-ROUTE-009` | 他のmemberのrouteを見ている間、それが自分のrouteではないことを、色以外の表現でも示す                                                                                                                          |

### 4.12 他のmemberの実行列の印とfilter

最初の公開の次の版で作った（2026-12-17実装。`SHR-DEC-034`、`SHR-DEC-035`）。設計と、実装の記録は、
[別紙](./sharing-feature-member-marks-proposal-20261214.md)にある。

| ID             | 要件                                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SHR-MARK-001` | 他のactive memberの実行列に入っているitemに、誰の実行列にあるかを示す印を出す。場所は、listの行（候補列と自分の実行列）、地図のcell、cellを開いた一覧。色だけでは示さない      |
| `SHR-MARK-002` | 印は、各端末が、他のmemberのroute（`SHR-ROUTE-001`）から求める。serverの文書、rules、protocol versionは変えない。共有中は、自分以外のactive member全員のrouteを監視する        |
| `SHR-MARK-003` | 印は鍵ではない。印の付いたitemも、確認なしで自分の実行列へ入れられる。入れた後に、他のmemberの実行列にもあることを知らせる。serverで排他にしない（`SHR-DEC-035`）              |
| `SHR-MARK-004` | 15分確認できていないmemberを「未確認」とし、印の見え方を変える。未確認のmemberだけが実行列に入れているitemは、filterで隠さない                                                 |
| `SHR-MARK-005` | 候補列に、印の付いたitemを隠すfilterのbuttonを、共有中だけ出す。初期値は「隠さない」で、端末ごと、roomごとに覚える。自分の実行列、地図、集計は変えない                         |
| `SHR-MARK-006` | filterが働いている間、他のmemberの操作による候補列の増減は、drag、範囲選択、dialogの操作中には反映せず、終わってから反映する。まとめて扱う操作は、見えている行だけを対象にする |
| `SHR-MARK-007` | 通信できない間は、切れた時点の印と状態を保つ。appを開き直したときは、端末の控えから戻す。退出、remove、room終了、期限切れでは、印とfilterを消し、隠れたままのitemを残さない    |
| `SHR-MARK-008` | 共有していないeventと、filterを切っている間は、候補列の計算へ渡す値を変えない。印の変更で、印のない行の描き直しと、地図のcellの状態の計算をやり直さない                        |

### 4.13 別の端末での復旧

端末を無くした・壊した後に、同じGoogle accountでloginした別の端末がroomを取り込み、roomが続いている
間は、続きを行えるようにする（2026-12-17。`SHR-DEC-037`〜`041`）。roomが終了または期限切れになった
後は、戻せない。serverの全損から戻す保証も、含めない（`SHR-LIFE-007`と同じ）。

| ID            | 要件                                                                                                                                                                                                                                                                                                                               |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEV-001` | itemの`url`、`protectionLevel`、`source`、`sheetIdentityFingerprint`を共有し、roomを取り込んだ端末へ戻す。URLは文字列として保存し、linkとして開くかどうかは表示する側が決める（`http`／`https`と、schemeの無いものだけをlinkにする）                                                                                               |
| `SHR-DEV-002` | memberが、既にあるlocal eventへroomを結び付けたとき、そのeventのitemのURLと保護設定は、roomの内容に置き換わる。結び付ける前の画面で、そのことを示す                                                                                                                                                                                |
| `SHR-DEV-003` | 保護設定を手で変えられるのはhostだけとする。購入の記録の更新では、どのactive memberも、保護設定を「保護なし」から「削除のみ許可」へ上げられる（アプリが購入の記録のときに行う自動の引き上げ）。それ以外の変更は、rulesで拒否する。保護設定だけの違いを、競合（要確認）として利用者へ尋ねない                                       |
| `SHR-DEV-004` | hostが表から作ったeventでは、表のURL、sheet名、最後に取り込んだ日時を、hostだけが読み書きできる文書に保存し、hostの別の端末へ戻す。戻した端末で「アイテム更新」を続けられる。他のmemberは読めない。表から作っていないeventでは、文書を作らない                                                                                     |
| `SHR-DEV-005` | serverにある自分のrouteを、端末へ戻せる。その日の実行列が空で、その端末がその日のrouteを送ったことが無い場合は、開始時に確認なしで戻す。端末に実行列があり、serverのものと違う場合は、どちらにするかを利用者に尋ね、答えるまでその日のrouteを送らない。尋ねるのは、既にあるeventへ結び付けた直後と、利用者が取り込みを指示したとき |

- 地図、hall、日ごとの設定は、4.10の受け取りで、別の端末にも戻る。hostの別の端末がroomを取り込んだとき、
  その端末に地図が無いことを理由に、roomの地図を消さない（最初の受け取りが済むまで、地図と日ごとの
  設定を送らない）。
- 日ごとのmode（編集／実行）は戻さない。戻した実行列は、実行modeへ切り替えると使える。
- 同じaccountの2つの端末を同時に使った場合、route、地図、日ごとの設定、表の場所は、後から書いた方が
  残る。2つを同時に使うことは、想定する使い方に含めない。

## 5. Securityとprivacy要件

| ID            | 要件                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-SEC-001` | client bundleへ置けるFirebase資格情報は、公開を前提としたweb app用の接続設定だけとする                                          |
| `SHR-SEC-002` | service accountのkey、管理用credentialをclientとrepositoryへ置かない                                                            |
| `SHR-SEC-003` | rulesは`request.auth.uid`からactorを決め、client申告のactor IDやroleを信頼しない                                                |
| `SHR-SEC-004` | browserからの直接writeは、rulesが許可した文書、field、状態遷移だけに限る。許可していないものは既定で拒否する                    |
| `SHR-SEC-005` | rulesはactiveな同一room memberに必要最小限のreadだけを許可する                                                                  |
| `SHR-SEC-006` | 別room、未認証、退出済み、期限切れ、終了済みのaccessを、emulator上のrules試験で拒否する                                         |
| `SHR-SEC-007` | rulesはwriteのたびにroom状態、member資格、role、期限、payloadの型と上限を検査する                                               |
| `SHR-SEC-008` | 招待秘密、Auth token、秘密を含むpayloadをconsole、analytics、診断へ出さない                                                     |
| `SHR-SEC-009` | Firebaseの通信に必要なoriginだけを必要最小限のCSPへ追加する。`script-src`を緩めないlogin方式を優先する                          |
| `SHR-SEC-010` | Firebaseの応答と招待URLをService Worker cacheへ保存しない                                                                       |
| `SHR-SEC-011` | Auth sessionはFirebase SDKの管理下だけで保存し、application独自copyを作らず、logout時に削除する                                 |
| `SHR-SEC-012` | Google accountの氏名、mail address、画像を共有の文書へ保存せず、他のmemberへ表示しない                                          |
| `SHR-SEC-013` | 招待文書は、文書IDを知っている場合だけ1件ずつ読める。作成したhost以外に一覧取得を許可しない                                     |
| `SHR-SEC-014` | 地図、hall、日ごとの設定の書込はhostだけ、routeの書込は本人だけであることを、rulesで検査する。読めるのはactive memberだけとする |
| `SHR-SEC-015` | serverから受け取った地図、hall、routeを、検査なしに端末のdataへ反映しない。受け取った内容をcodeとして実行しない                 |

2026-12-10に受容した残余risk（Cloud Functionsを使わないことによる）:

- serverでの回数制限がない。loginした第三者がroomを作り、無料枠を消費できる。防げるのはaccountごとの同時room数だけである。
- 同じroomのmemberには、互いのFirebase user ID（意味を持たない文字列）が見える。
- 招待秘密は、serverではhash化せず文書IDとして保存する。Firebase projectの管理者には見える。
- 終了・期限切れのroomは自動では削除されない。

privacy表示には少なくとも次を含める。

- nicknameにも個人を特定できる文字列を入力しない案内
- 共有される商品名、価格、数量、remarks、URL、保護設定の確認
- hostが表から作ったeventでは、表のURL、sheet名、最後に取り込んだ日時がserverに保存されること、
  他のmemberには見えないこと、運用者は管理画面で見られること（2026-12-17）
- 招待URL／QRを受け取った人が参加できること
- loginに使ったGoogle accountの情報がFirebaseの認証に保存されること（保存されるのは、accountを識別する
  番号だけである。mail addressと氏名は保存されない。2026-12-10に実機で確認した）
- 通信断やserver停止時に共有が完全でない可能性
- serverに保存する情報、保持期間、削除の契機

文面は、[設計](./sharing-feature-design.md) 16.1にある（2026-12-10確定。2026-12-17に、上の2点を加えた）。

## 6. 非機能要件

| ID            | 要件                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `SHR-NFR-001` | 共有機能OFF時の既存起動、保存、編集、map、focus、export／importに回帰を生じさせない                                     |
| `SHR-NFR-002` | 300商品の初期登録と通常の同期を低速なmobile回線で実測し、release上限を決める                                            |
| `SHR-NFR-003` | client crash、tab終了、PWA background後も確定済みreplicaとoutboxを復元できる                                            |
| `SHR-NFR-004` | 文書構成とrulesの変更はprotocol versionで区別し、旧clientを安全に停止できる（2026-12-17の変更は`sharing-fs-v2`）        |
| `SHR-NFR-005` | logと診断はerror code、version、件数、遅延などの非秘密情報を中心にする                                                  |
| `SHR-NFR-006` | Auth、Firestoreの失敗率、outbox滞留、競合、無料枠の消費を確認できる                                                     |
| `SHR-NFR-007` | retentionと物理削除を文書の種類ごとに定義し、削除処理を冪等にする                                                       |
| `SHR-NFR-008` | PC Chrome／Edge、Android Chrome／PWAで同じ安全要件を満たす                                                              |
| `SHR-NFR-009` | 想定利用（5人、300商品、1日）のread／write回数を実測し、無料枠に対する余裕を記録する                                    |
| `SHR-NFR-010` | 共有中の買い物操作の反応は、既存の性能通過基準（`AGENTS.md`）を満たす。送信とoutbox保存を操作の反応の中で待たない       |
| `SHR-NFR-011` | 共有中の実行列の操作（並べ替え、列の間の移動）の反応は、既存の性能通過基準を満たす。routeの送信をその反応の中で待たない |
| `SHR-NFR-012` | 地図の圧縮、展開、検査を、画面の操作を止めない場所（worker）で行う                                                      |

## 7. MVP対象外

次は要件や文書構成へ先行投入しない。

- 手入力の短い合言葉（serverでの回数制限がないと安全に作れない）
- 「向かっています」などの作業状況、現在地の表示
- 各自のlistを見せ合う相互閲覧
- hostではないmemberによる商品の追加（後の版で追加する予定。`SHR-DEC-028`）
- member同士（hostを含む）が、自分の実行列にあるitemを受け渡す機能（後の版で追加する予定。
  `SHR-DEC-032`）
- 他のmemberの実行列に入っているitemの印（listの行と地図のcell）と、その印の付いたitemを候補列で
  隠すfilter（最初の版には含めなかった。次の版で作った。2026-12-17。4.12、`SHR-DEC-034`。
  [別紙](./sharing-feature-member-marks-proposal-20261214.md)）
- hostが一方的に行うmemberへの商品担当の割り当て、他のmemberのrouteを本人の同意なしに編集する機能
- 全員で1本のrouteを共同編集する機能
- 地図、block、hallを、hostではないmemberが編集する機能
- 希望者別の数量、委託、代理購入、引取、再配分
- 個人予算、支出のprivate集計、精算
- 自分のdataをaccountへ保存して端末間で引き継ぐ機能のうち、roomに結び付かないもの（共有していない
  event、終了・期限切れのroomのdata、日ごとのmode、表示の設定）。roomが続いている間に、roomが持つ
  dataを別の端末へ戻すことは、4.13で対象にした（2026-12-17）
- host transfer、複数人承認によるroom復旧
- 一般公開room、検索、SNS投稿
- push、メール、SMS通知
- cameraをアプリ内で直接制御するQR scanner
- 自動化されたfallbackデータの再統合
- iOS正式対応
- Cloud Functionsなどserver側programを前提にする機能
- enterprise向けSLA、監査保管、複数region復旧

## 8. 決定済みの事項と未決事項

### 8.1 決定済み（2026-12-10）

| ID            | 事項               | 決定                                                             |
| ------------- | ------------------ | ---------------------------------------------------------------- |
| `SHR-DEC-001` | member上限         | hostを含め5人                                                    |
| `SHR-DEC-003` | room期限           | 既定72時間、最大7日。期限が切れた後は延長できない（2026-12-12）  |
| `SHR-DEC-004` | room作成制限       | Google loginした人なら誰でも。accountごとに同時room数を制限      |
| `SHR-DEC-005` | 手入力code         | MVP対象外。招待URLとQRを先に作る                                 |
| `SHR-DEC-006` | offline許可操作    | 購入の記録（4 field）だけ                                        |
| `SHR-DEC-009` | 変更の受信方式     | Firestoreのlistener                                              |
| `SHR-DEC-010` | item内容の編集権限 | 商品内容と追加・削除はhostだけ。価格とremarksは全member          |
| `SHR-DEC-011` | Auth               | 全員Google login必須。sessionはFirebase SDKの管理下              |
| `SHR-DEC-012` | 基盤               | Firebase（test用とproduction用の2 project）、Firestore、無料plan |
| `SHR-DEC-013` | 複数tab            | 送受信は1 tab。他のtabは共有中のeventだけ編集不可                |
| `SHR-DEC-014` | 実装順             | 共通listの購入状態の共有を先に作る                               |

M0の確認で決まった事項（2026-12-10）:

| ID            | 事項                          | 決定                                                                                                                                                                                  |
| ------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-008` | retentionと後始末の方法・頻度 | host終了時にclientから削除。残りは運用者が月1回、Firebase consoleから手で削除（自動削除は無料planでは使えない）                                                                       |
| `SHR-DEC-015` | Google loginの方式            | appが自分でGoogleのlogin画面へ移り、戻ってきたID tokenをFirebaseへ渡す。ID tokenはbrowserだけで受け取る方式を先に試す。実機で動かない場合は、server側の関数で受け取る方式へ切り替える |
| `SHR-DEC-017` | accountごとの同時room数       | 作成2、参加を含めて5                                                                                                                                                                  |
| `SHR-DEC-018` | 最終確認時刻を書く間隔        | 画面を開いている間だけ2分ごと（購入の記録の同期とは別。同期は変更のたびに届く）                                                                                                       |
| `SHR-DEC-020` | logout時の扱い                | 未送信の変更とroom linkを端末に残し、送信を止める。同じaccountでloginし直したら再開する。別のaccountでは送らない                                                                      |
| `SHR-DEC-021` | room linkの持ち方             | 共有専用databaseで持つ。eventへ固定IDを追加しない                                                                                                                                     |
| `SHR-DEC-025` | 地図とhallの共有              | 共有する。変更できるのはhostだけ                                                                                                                                                      |
| `SHR-DEC-026` | routeの共有                   | memberごとに1本。変更できるのは本人だけ。他のmemberは見るだけ                                                                                                                         |
| `SHR-DEC-027` | 地図とrouteを作る順番         | 購入状態の共有、地図の配布、routeの共有の順に作り、最初の公開にすべて含める                                                                                                           |
| `SHR-DEC-028` | memberによるitemの追加        | 後の版で追加する予定。最初の版では作らない                                                                                                                                            |
| `SHR-DEC-032` | 実行列のitemの受け渡し        | 後の版で追加する予定。member同士（hostを含む）が、自分の実行列にあるitemを、その場の判断で受け渡せるようにする。最初の版では作らない                                                  |
| `SHR-DEC-034` | 他のmemberの実行列の印        | 最初の版の次の版で作った（2026-12-14決定、2026-12-17実装。4.12）。listの行と地図のcellに印を出し、候補列に、印の付いたitemを隠すfilterを共有中だけ設ける。印はrouteから各端末が求める |
| `SHR-DEC-035` | 実行列への移動による排他      | 採用しない（2026-12-14決定）。誰かが実行列へ入れたitemを、ほかのmemberから隠す、または入れられなくする方式は取らない。印は鍵として扱わない                                            |
| `SHR-DEC-036` | M4までの実装と文書の差        | 15件の扱いを決めた（2026-12-14決定）。codeを直すもの5件（済。同9.5）、M5で作るもの5件（済。同5.6）、文書を実装へ合わせたもの5件。内容は新規実装プラン9.3                              |

M1の確認で決まった事項（2026-12-10）:

| ID            | 事項                        | 決定                                                                                                                                                                                                  |
| ------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-022` | 共有fieldの最大長と値の上限 | [protocol](./sharing-feature-protocol.md) 2章の値で確定。商品のfieldとitem IDは、実際のdata（1 file、150 item）と照合し、すべて上限に収まった。件数と地図の上限は対象外（8.2で確定）                  |
| `SHR-DEC-019` | QRの描画方法                | 符号化は、依存を持たない小さなlibraryを追加して行う。描画は自前でSVGに描く。canvas、`data:`のURL、外部のQR生成serviceは使わない。libraryの版はM3で固定する（[設計](./sharing-feature-design.md) 7.2） |

rulesとindex定義の置き場所（`firebase/`）も、同じ日に決めた（[protocol](./sharing-feature-protocol.md) 1章、
[設計](./sharing-feature-design.md) 4章）。

M0の実機確認で決まった事項（2026-12-10。結果は[設計](./sharing-feature-design.md) 7.1）:

| ID            | 事項                      | 決定                                                                                                                                                                                                                                                                     |
| ------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SHR-DEC-024` | login方式の実機確認       | browserだけで受け取る方式で確定。PCのChromeと、AndroidのChrome（browserのままと、installした画面）で、loginして戻れた。Googleへ求める情報は本人の識別だけ（`openid`）とし、Firebaseの認証にmail addressと氏名を保存しない。productionの配信先（HTTPS）での確認はM3で行う |
| `SHR-DEC-016` | CSPへ追加するorigin       | `connect-src`へ3つ（Firestore、Authの2つ）で確定。`script-src`と`frame-src`は変えない。実際の通信がこの3つだけであることを確かめた。listenerの通信はM4で確かめる                                                                                                         |
| `SHR-DEC-033` | loginの間の控えの置き場所 | 照合用の値（state、nonce）は、端末で共通の置き場（`localStorage`）へ短時間だけ置き、戻った直後に消す。招待秘密は、tabごとの置き場（`sessionStorage`）だけに置く。install済みの端末のChromeで招待を開いてloginした場合は、招待のURLをもう一度開くよう案内する             |

別の端末での復旧で決まった事項（2026-12-17。利用者の決定。要件は4.13）:

| ID            | 事項                        | 決定                                                                                                                                                                                                                                                                                              |
| ------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-037` | protocol versionと移行      | itemの文書へ4 fieldを加え、hostだけの文書を加えるので、`sharing-fs-v2`へ上げる。`sharing-fs-v1`のroomは移行しない。切り替えの前に、roomを終了してもらう（手順は運用計画14章。productionへの切り替えは未実施）                                                                                     |
| `SHR-DEC-038` | URLの検査                   | rulesは、文字列であることと長さ（2,000字まで）だけを検査する。linkとして開くかどうかは、表示する側が決める（`http`／`https`はそのまま、schemeの無いものは`https://`を補う。それ以外のschemeはlinkにしない）。この表示の規則は、共有していないeventにも適用する                                    |
| `SHR-DEC-039` | 保護設定の扱い              | 正本はserverとする。手で変えられるのはhostだけ。購入の記録では、誰でも「保護なし」から「削除のみ許可」へ上げられる（端末の条件は、今までと同じ）。同じ状態への変更と、競合で取り下げた変更では、端末の保護設定をserverの値に合わせる。保護設定だけの違いは、要確認にしない                        |
| `SHR-DEC-040` | eventの表の場所             | hostだけが読み書きできる文書（`hostState/current`）に、表のURL、sheet名、最後に取り込んだ日時を置く。room終了で消す。運用者は管理画面で見られることを、privacyの文面に書く。`source`と`sheetIdentityFingerprint`は、itemの文書に置く（memberにも読める。表の内容そのものではない）                |
| `SHR-DEC-041` | 自分のrouteを戻すときの確認 | 実行列が空で、その日のrouteを送ったことが無い端末は、確認なしで戻す。違いがある場合に尋ねるのは、既にあるeventへ結び付けた直後と、「サーバーの回る順番を取り込む」を押したときだけ。違う日が複数あっても、質問は1つで、答えは全部の日に効く。hostの端末は、最初の受け取りが済むまで地図を送らない |

### 8.2 未決

未決の事項は、無い（2026-12-15）。下の6件は、M6で、仮置きの値のまま確定した（利用者の決定）。実測値と、
確かめていないことは、[新規実装プラン](./sharing-feature-plan.md) 5.7の「G0の未決事項の確定」にある。

| ID            | 事項                             | 決定（2026-12-15）                                                                 | 根拠にした確認                                                                                                                                     |
| ------------- | -------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-002` | 商品上限                         | 300件                                                                              | test用projectでの、3人・300件の利用の使用量と、emulatorでの5人・300件・1日の想定（運用計画8.6）。5人と1日の利用は、実際のFirestoreでは測っていない |
| `SHR-DEC-007` | 正式browser                      | PCのChrome、PCのEdge、AndroidのChrome、Androidのinstallした画面。iOSは対象外のまま | 4つの対象での確認（検証計画12章）                                                                                                                  |
| `SHR-DEC-023` | Firestoreのregion                | 東京                                                                               | 実際に決まるのは、production用projectを作るときである（作成後は変更できない。M6では作らない）                                                      |
| `SHR-DEC-029` | 地図の上限                       | 1 roomに6枚まで。1枚は圧縮後で3.6 MBまで（90万byteのpartが4つまで）                | 実際の地図（36,385マス）は圧縮後で約0.2 MB、それを15万マスまで並べた地図は約0.8 MBで、どちらもpart 1つに収まった（検証計画6.2b）                   |
| `SHR-DEC-030` | itemのhallへの手動割り当ての扱い | hostが管理する共有data（itemの場所の情報として扱う）                               | 実装とrulesが、このとおりである（日ごとの設定の文書に持ち、書けるのはhostだけ。memberの端末では、hallの選択を止める）                              |
| `SHR-DEC-031` | routeの送信をまとめる間隔        | 最後の変更から3秒                                                                  | 実装の値。emulatorでの想定（1人40回の送信）で、writeは1日200。操作感は、測っていない                                                               |

これらの決定でMVPのrisk、費用、data modelが変わる場合、実装前に本書、
[protocol](./sharing-feature-protocol.md)、[検証計画](./sharing-feature-verification.md)を同時に更新する。
