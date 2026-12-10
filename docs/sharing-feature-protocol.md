# 共有・連携機能 Protocol

> 状態: Draft／未着手（2026-12-10 全面改訂）
>
> 仮protocol version: `sharing-fs-v1`
>
> 本書は実装予定のserver／client契約である。Firestoreの文書、rules、Firebase projectが既に存在する
> ことを示さない。文書構成と制限値はM0・M2の確認後に固定する。
>
> 2026-12-10の利用者決定により、基盤をSupabase（RPC／RLS）からFirebase（Authentication、Firestore、
> Security Rules。Cloud Functionsなし）へ変更した。旧版のRPC、table、receiptの定義は破棄した。

## 1. 正本と変更規則

- contract固定後は、本書、rules、rules試験、client adapter、試験matrixを同じ変更で更新する。
- serverの正本は、repositoryに置くFirestore rulesとindex定義とする（置き場所はM1で固定する）。
- rulesは、許可していないaccessを既定で拒否する形で書く。
- 期限と更新時刻にはserver時刻（`request.time`）を使う。client時刻を認可や競合の判断に使わない。
- clientとroomはprotocol versionを持ち、非互換時は副作用なしで止める。
- 未分類の文書、field、error、権限、保持dataを残したままreleaseしない。

## 2. 命名と共通型

| 名前             | 型        | 規則                                                          |
| ---------------- | --------- | ------------------------------------------------------------- |
| room ID          | string    | clientがFirestoreの自動IDで発行                               |
| user ID（uid）   | string    | Firebase Authenticationが発行。member文書のIDに使う           |
| item ID          | string    | 既存local item IDをそのまま使う。room内で一意                 |
| invite ID        | string    | clientがCSPRNGで作る128 bit以上の乱数（URL safe文字列）。秘密 |
| operation ID     | string    | clientでoperation作成時に一度だけ発行するUUID                 |
| `rowVersion`     | integer   | 対象itemの確定変更ごとに1増える                               |
| timestamp        | timestamp | server時刻                                                    |
| protocol version | string    | room作成時に固定                                              |

nickname、event label、商品文字列は、型と最大長をrulesで検査する。Unicode正規化と制御文字の除去は
rulesでは行えないため、clientで行う（serverでは保証しない）。

現行のappには、商品の文字列、価格、event名の上限がない（数量だけ、画面と取り込みの一部が1〜20に
限っている。XLSXとbackupは上限なしの正の整数を受け付ける）。共有では次の上限を設ける。値は仮置きで
あり、実際のdataと照合してM1で確定する（`SHR-DEC-022`）。上限を超えるitemを含むeventは、room作成前に
検出して示す。

| 対象                           | 仮置きの上限                                   |
| ------------------------------ | ---------------------------------------------- |
| `circle`                       | 200文字                                        |
| `title`                        | 400文字                                        |
| `remarks`                      | 2,000文字                                      |
| `block`、`number`、`eventDate` | 各40文字                                       |
| `quantity`                     | 1〜999の整数                                   |
| `price`                        | nullまたは0〜9,999,999                         |
| event label                    | 1〜100文字                                     |
| nickname                       | 1〜20文字                                      |
| invite ID                      | 22〜64文字                                     |
| operation ID                   | 8〜64文字                                      |
| item ID                        | Firestoreの文書IDの制約（`/`を含まない、など） |
| 1 roomのitem数                 | 300件（`SHR-DEC-002`）                         |

## 3. 文書構成

### 3.1 `sharingConfig/runtime`

server gate。運用者だけが書く（rulesではclientからのwriteを全拒否し、consoleまたは管理toolで書く）。

- `protocolVersions`: 受け付けるprotocol versionの配列
- `createEnabled`、`joinEnabled`、`writesEnabled`: boolean
- `updatedAt`、`reason`

read: login済みの利用者。

### 3.2 `sharingRooms/{roomId}`

- `protocolVersion: string`
- `eventLabel: string`
- `hostUid: string`
- `status: "initializing" | "open" | "closed"`
- `memberUids: string[]`（hostを含む。長さは`maxMembers`以下）
- `maxMembers: integer`（5以下）
- `acceptingMembers: boolean`
- `itemCount: integer`（`open`へ遷移するときに確定）
- `createdAt`、`expiresAt`、`closedAt`、`updatedAt`: timestamp

制約（rulesで検査）:

- 作成者は`hostUid`かつ`memberUids == [hostUid]`、`status == "initializing"`。
- `expiresAt`は`createdAt`より後で、`createdAt`から7日以内。
- 作成後に`protocolVersion`、`hostUid`、`createdAt`、`expiresAt`の延長上限を超える変更をしない。
- `memberUids`の変更は、本人の追加（参加）、本人の削除（退出）、hostによる他memberの削除だけ。

read: `memberUids`に含まれる利用者（終了・期限切れ後も、状態を表示するために読める）。参加previewの
ために、有効な招待を持つ利用者が読める情報は3.6で別に持つ。

### 3.3 `sharingRooms/{roomId}/members/{uid}`

- `nickname: string`
- `color: string`（固定の候補から選ぶ）
- `role: "host" | "member"`
- `joinedAt`、`lastSeenAt`: timestamp

制約:

- 作成・更新は本人だけ。`role`は、`hostUid`と一致する場合だけ`host`。
- 削除は、本人（同じ書込で`memberUids`から外れる場合）、またはhost（対象が`memberUids`から外れる
  場合と、roomが`closed`の場合）。
- 作成は、同じ書込でroomの`memberUids`に本人が含まれる場合だけ。
- Google accountの氏名やmail addressなど、上記以外のfieldを書けない。

read: 同じroomのactive member（roomが`open`で期限内のとき）と、host（後始末のため、roomの状態に
よらない）。

### 3.4 `sharingRooms/{roomId}/joinProofs/{uid}`

参加時に招待を示すための文書。他のmemberへ招待秘密を見せないために、member文書と分ける。

- `inviteId: string`
- `createdAt: timestamp`

制約: 作成は本人だけ。更新不可。削除は本人またはhost。read: 本人だけ。

### 3.5 `sharingRooms/{roomId}/items/{itemId}`

- 商品内容: `circle`、`eventDate`、`block`、`number`、`title`、`quantity`
- 補助情報: `priorityLevel`
- 購入の記録: `purchaseStatus`、`limitedPurchasedQuantity`、`price`、`remarks`
- `rowVersion: integer`（作成時1）
- `deleted: boolean`（tombstone）
- `updatedByUid: string`
- `updatedAt: timestamp`（server時刻）
- `purchaseUpdatedByUid: string | null`、`purchaseUpdatedAt: timestamp | null`
  （購入の記録を最後に変えたmemberと時刻。「誰が」の表示に使う）
- `lastOperationId: string`
- `lastOperationKind: "create" | "content" | "purchase" | "delete"`

制約:

- fieldは上記だけ（未知fieldを拒否）。
- `quantity`は1以上の設定上限以下の整数。
- `limitedPurchasedQuantity`は、`purchaseStatus`が`LimitedPurchase`のときだけ、1以上`quantity`未満の
  整数。それ以外の状態ではnull（現行のappの規則と同じ）。
- `purchaseStatus`は現行`PurchaseStatuses`の7値だけ。
- `price`はnullまたは0以上の設定上限以下の数値。
- 作成: hostだけ。roomが`initializing`または`open`のとき。`rowVersion == 1`。
- 更新: `rowVersion`がちょうど1増え、`updatedByUid`が本人、`updatedAt`がserver時刻であること。
- `lastOperationKind == "purchase"`の更新: active member全員。変更できるのは購入の記録の4 fieldと
  管理field（`rowVersion`、`updatedByUid`、`updatedAt`、`purchaseUpdatedByUid`、`purchaseUpdatedAt`、
  `lastOperationId`、`lastOperationKind`）だけ。`purchaseUpdatedByUid`は本人、`purchaseUpdatedAt`は
  server時刻であること。
- `lastOperationKind`が`content`または`delete`の更新: hostだけ。購入の記録と`purchaseUpdatedByUid`、
  `purchaseUpdatedAt`を変えない。
- `deleted == true`のitemへの通常更新を拒否する。
- 物理削除: hostだけ。roomが`closed`のとき（後始末）。

read: 同じroomのactive member（roomが`open`で期限内のとき）と、host（登録の照合と後始末のため、
roomの状態によらない）。

### 3.6 `sharingInvites/{inviteId}`

文書IDが招待秘密である。招待秘密は、serverではhash化しない（Cloud Functionsがなく、rulesでは
書込まれたdataしか検査できないため。運用者には見える）。

- `roomId: string`
- `hostUid: string`
- `eventLabel: string`、`hostNickname: string`、`itemCount: integer`、`maxMembers: integer`
  （参加previewに使う。room文書を非memberへ公開しないための写し）
- `createdAt`、`expiresAt`: timestamp（roomの`expiresAt`以下）

制約: 作成・削除は、対象roomのhostだけ。更新不可（再発行は削除と新規作成）。

read: login済みの利用者が、文書IDを指定して1件ずつ取得する場合（`get`）。一覧取得（`list`）は、
`hostUid`が本人である招待に限って許可する（hostが自分の招待を整理するため）。それ以外の一覧取得は
拒否する。現在人数は招待文書に持たない（参加の成否で満員を判定する）。

### 3.7 `sharingUsers/{uid}`

- `hostedRoomIds: string[]`（長さは2以下。`SHR-DEC-017`）
- `joinedRoomIds: string[]`（hostedを含む。長さは5以下。`SHR-DEC-017`）
- `updatedAt: timestamp`

制約:

- read、writeは本人だけ。
- room作成は、同じ書込で`hostedRoomIds`と`joinedRoomIds`へそのroom IDを追加する場合だけ通る。
- 参加は、同じ書込で`joinedRoomIds`へ追加する場合だけ通る。
- `hostedRoomIds`からの削除は、対象roomが存在しないか`closed`か期限切れの場合だけ。
- 1回の書込で追加・削除できるroom IDは1つ。

rulesは集合内の文書数を数えられない。人数とroom数の上限は、この配列の長さで検査する。

## 4. 状態遷移

### 4.1 room

許可:

- `initializing → open`（hostだけ。`itemCount`を確定する）
- `initializing → closed`
- `open → closed`

禁止:

- `closed`からの遷移
- `initializing`中のjoin
- `closed`または期限切れ後の通常item mutation

旧版の`closing`状態は持たない。hostは終了前に、自端末の未送信と結果不明を確認する（client側の手順）。
他のmemberの未送信は、room終了後は送れなくなる（7章のfallbackへ移る）。

### 4.2 member

- join成立: `memberUids`への追加とmember文書の作成が同じ書込で確定する。
- 退出（host以外）: `memberUids`からの削除とmember文書の削除を同じ書込で行う。
- remove（host）: 同上を、hostが対象memberについて行う。
- hostは`open`中に退出できない（rulesで拒否）。roomを`closed`にする。
- 退出・removeの後に再参加する場合は、有効な招待で参加し直す。同じuidのmemberとして扱う。

### 4.3 outbox

client側の許可遷移:

```text
queued → sending → confirmed
   │         ├──→ outcome_unknown
   │         ├──→ conflict
   │         ├──→ blocked
   │         └──→ failed
   └────────────→ discarded
```

追加規則:

- `outcome_unknown`は、同じoperationを6章の手順でやり直して`confirmed | conflict | blocked | failed`の
  いずれかへ確定する。
- `blocked`はAuth更新など同じoperationを安全に再開できる一時理由だけ`queued`へ戻せる。
- 永続的な資格失効、room終了、protocol不一致の`blocked`は`discarded`だけへ進める。
- `conflict`と`failed`を内容変更して再送しない。利用者が再適用する場合は元operationを
  `discarded`にし、新しいoperation IDで`queued`を作る。
- `confirmed`と`discarded`はterminalとする。

### 4.4 端末local fallback

fallbackはserver roomの状態ではなくclient状態である。

- onlineの一般memberは退出、hostはroom終了を試み、成功後にsenderを停止する。
- offlineならsenderを即時停止し、既存outboxをblockedとしてlocalに隔離する。
- 他memberやserver roomを一括fallbackさせない。
- serverへ再接続しても自動復帰せず、旧roomへlocal変更を自動送信しない。

## 5. 操作の手順

Cloud Functionsを使わないため、各操作はclientが行うFirestoreの書込（単一、batch、transaction）で
ある。1つの操作に含める書込と、rulesが検査する内容を定める。

### 5.1 room作成

1. batch: room文書（`initializing`）、hostのmember文書、`sharingUsers/{uid}`の更新。
2. itemを上限付きのbatchで登録する（1 batchの件数は6.3による。仮置き100件）。
3. serverからitem件数を取得し、local eventの件数と一致することを確認する。
4. room文書を`open`へ更新する（`itemCount`を確定）。
5. 招待文書を作成する。

- 途中で失敗した場合、roomは`initializing`のまま残り、参加できない。hostは再開または`closed`にできる。
- 件数とfieldの完全性は、serverではなくhostのclientが確認する。

### 5.2 招待と参加

- preview: clientは招待URLから取り出したinvite IDで`sharingInvites/{inviteId}`を`get`する。存在しない、
  期限切れ、を区別する。
- join（batch）: `joinProofs/{uid}`の作成、room文書の`memberUids`への追加、member文書の作成、
  `sharingUsers/{uid}`の更新。参加前の利用者はroom文書を読めないため、`memberUids`への追加は、
  配列へ要素を足す操作（現在値を読まずに書ける）で行う。
- rulesは、join proofの`inviteId`が同じroomの有効な招待であること、roomが`open`で期限内であること、
  `acceptingMembers`、`memberUids`の長さが`maxMembers`以下であること、`joinEnabled`を検査する。
- 失効: hostが招待文書を削除する。再発行: 削除と新規作成。
- 同時のjoinで上限を超えないことは、room文書の更新の競合（後着の再試行時に長さの検査で拒否）で守る。

### 5.3 読取と同期

- room文書とmembers: listenerで監視する。
- items: 初回は全件を取得してserver replicaへ保存する。以後は`updatedAt`が、replicaに確定済みの
  最大値以上のitemだけをlistenerで監視する。削除はtombstone（`deleted == true`）として届く。
- 同じ`updatedAt`のitemは重複して届きうる。`rowVersion`で重複を捨てる。
- replicaへ反映するのは、serverから届いたsnapshotだけとする（cache由来を除く）。
- 利用者の操作（再読込）と、roomを開いた最初の接続で、件数（`itemCount`とtombstoneを除く実数）を
  照合する。合わない場合は全件を取り直す。
- listenerが切れている間は、利用者操作時の取得で収束できるようにする。

### 5.4 購入の記録の更新

transactionで次を行う。

1. item文書を読む。
2. `lastOperationId`が自分のoperation IDなら、適用済みとして終了する（`confirmed`）。
3. `rowVersion`がexpected versionと違う場合:
   - server値が、自分の変更後と同じ状態なら成功として終了する（`SHR-SYNC-012`）。
   - それ以外は`conflict`として終了する。
4. 同じなら、購入の記録、`rowVersion + 1`、`updatedByUid`、`updatedAt`（server時刻）、
   `lastOperationId`、`lastOperationKind: "purchase"`を書く。

- 同時の更新に負けた側は、SDKによる自動の再試行ではなく、rulesによる拒否として結果を受け取ることが
  ある（emulatorで確認。負けた書込は、進んだ後の`rowVersion`に対して「ちょうど1増える」を満たさない
  ため）。clientは、拒否を受けたらitem文書を読み直し、手順2・3で結果を決める。
- 一括の変更は、1 transactionに含める件数に上限を設ける（6.3）。上限を超える一括は、複数のtransactionに
  分け、対象別の結果を表示する。1 transactionの中では、全件が通るか全件が通らないかのどちらかになる。
- 履歴（誰がいつ何を変えたかの追記記録）は、`sharing-fs-v1`では持たない。item文書には最後の変更だけが
  残る。履歴を追加するかは、rulesの制約と無料枠を実測してから決める。

### 5.5 商品内容の更新（hostだけ）

5.4と同じ手順で、`lastOperationKind`を`content`（追加は`create`、削除は`delete`）にする。offlineでは
queueしない。

### 5.6 memberの最終確認時刻

- 各memberは、画面を開いている間だけ、自分のmember文書の`lastSeenAt`を2分ごとに更新する
  （`SHR-DEC-018`）。購入の記録の同期はこの間隔とは関係なく、変更のたびにlistenerで届く。
- 接続の目安は、`lastSeenAt`からclientが導く。接続断をserverが検出する仕組みはない。

### 5.7 lifecycle

- 退出（host以外）: batchで`memberUids`から自分を削除、member文書とjoin proofを削除、
  `sharingUsers/{uid}`を更新。
- remove（host）: batchで`memberUids`から対象を削除、対象のmember文書とjoin proofを削除。対象の
  `sharingUsers`は本人が次回に整理する。
- 終了（host）: room文書を`closed`へ更新する。その後、招待、items、members、join proofsを順に削除し、
  自分の`sharingUsers`を更新する。削除は途中で止まっても再開できる。room文書は`closed`のまま残す
  （memberが終了を表示できるようにするため）。
- 期限切れ: rulesが`expiresAt`以降のitem、memberへのread、writeを拒否する。clientは終了導線を表示する。

## 6. rules

### 6.1 原則

- login済み（`request.auth != null`）でないaccessを全拒否する。
- 本書に列挙していない文書pathを全拒否する。
- 各collectionで、`get`と`list`、`create`、`update`、`delete`を分けて書く。
- actorは`request.auth.uid`だけから決める。
- writeは、書込後の文書のfield一覧（未知fieldの拒否）、型、範囲、変更してよいfieldの集合、
  状態遷移を検査する。
- 関連する文書どうしの整合（`memberUids`とmember文書、roomと`sharingUsers`など）は、同じ書込の
  結果を参照して検査する。

### 6.2 必須negative test

emulator上で、少なくとも次が拒否されることを試験する。

- 未認証
- 別roomのmemberによるroom、member、item、join proofのread／write
- 退出・removeされたmemberのread／write
- `closed`／期限切れroomのitem、memberのread／write
- `hostUid`、`role`、`updatedByUid`の詐称
- memberによる商品内容、追加、削除
- `rowVersion`を進めない更新、2以上進める更新、古い`rowVersion`からの更新
- 未知field、未知enum、範囲外の数量・価格、上限を超える文字列
- 他人が作った招待の一覧取得、他人のjoin proofの取得、他人の`sharingUsers`のread／write
- 無効・期限切れ・別roomの招待でのjoin、満員のroomへのjoin、`initializing`のroomへのjoin
- room数の上限を超える作成・参加
- `sharingConfig`へのclientからのwrite
- server gateがOFFのときのroom作成、参加、item write

### 6.3 rulesの制約

公式文書で確認した内容:

- rulesは集合内の文書数を数えられない。上限は配列の長さで検査する（3.2、3.7）。
- rulesの中から他の文書を参照できる回数に上限がある。単一の読み書きで10回、batchとtransactionでは
  合計20回。超えると拒否になる。「一部の参照はcacheされ、上限に数えない」とあるが、どの参照かは
  書かれていない。
- rulesの参照は、文書のreadとして課金対象になる（拒否された場合も）。同じ文書を何度参照しても、
  1回の要求につき1 readである。
- batchとtransactionの件数そのものの上限は、現在の公式文書にない。要求の大きさ（10 MiB）などが
  上限になる。
- 1関数の中の変数は10個まで、1回の要求で評価できる式は1,000個まで、などの上限がある。

M0でprotocolどおりのrulesを下書きし、emulatorで確認した内容（正式な試験はM2で追加する）:

- 本書の作成、参加、購入の記録、商品内容、退出、remove、終了、期限切れ、server gateと、6.2の
  negative testに当たる内容が、下書きのrulesで期待どおりに通る／拒否される。
- emulatorは上の上限を適用する（別々の文書を、単一の書込で11個、batchで21個参照すると拒否）。
- 同じ文書への参照は、何度行っても1回と数える。itemの書込は、どれも同じ2文書（room文書と
  `sharingConfig/runtime`）だけを参照するため、件数を増やしても上限に達しない。120件の一括登録、
  100件の一括更新のtransaction、400件のbatchが通った。
- 1つの書込が参照する別々の文書は、最も多い参加の操作でも10個未満に収まる。

残っている確認:

- 実際のFirestoreでも、同じ文書への参照が1回と数えられること（test用projectで確認する）。
- 1 batch／1 transactionの件数の確定値。仮置きは100件とする（rulesの上限ではなく、失敗時のやり直しの
  大きさと通信時間から決める）。

## 7. 冪等性と結果不明

- 各mutationは、client発行のoperation IDをitem文書の`lastOperationId`へ書く。
- 再送は、必ず5.4のtransaction（先に読む）で行う。読んだ結果:
  - `lastOperationId`が自分のID → 適用済み（`confirmed`）。
  - `rowVersion`がexpectedのまま → 未適用。そのまま書く。
  - `rowVersion`が進み、`lastOperationId`が別のID → 自分の変更が適用された後に上書きされたのか、
    適用されなかったのかを区別できない。どちらの場合もserver値は他のmemberの新しい確定値なので、
    `conflict`として扱い、server値を表示する。
- room作成、参加、退出、終了は、対象文書の現在の状態を読んでから行えば、同じ操作を繰り返しても
  結果が変わらない形にする（既に`memberUids`に含まれていれば参加済み、など）。
- 旧版の、actorとoperation IDごとの受付記録（receipt）とrequest hashは持たない。

## 8. error contract

rulesによる拒否は、clientには原因を区別できない拒否（permission denied）として届く。clientは、
書込の前後に必要な文書を読んで原因を判定し、次の安定codeへ変換する。

```ts
type SharingError = {
  code: string;
  retryable: boolean;
  userAction:
    | "none"
    | "retry"
    | "refresh"
    | "rejoin"
    | "resolve_conflict"
    | "use_local";
};
```

| code                   | 判定方法                                         | retry          | outbox                        |
| ---------------------- | ------------------------------------------------ | -------------- | ----------------------------- |
| `not_authenticated`    | Auth状態                                         | login後のみ    | blocked                       |
| `sharing_disabled`     | `sharingConfig/runtime`                          | gate再開までno | blocked                       |
| `protocol_mismatch`    | `sharingConfig/runtime`とroomの`protocolVersion` | update後のみ   | blocked                       |
| `room_not_found`       | room文書がない、または読めない                   | no             | blocked                       |
| `room_initializing`    | roomの`status`                                   | yes            | queued                        |
| `room_closed`          | roomの`status`                                   | no             | blocked                       |
| `room_expired`         | roomの`expiresAt`とserver時刻                    | no             | blocked                       |
| `room_full`            | join拒否後、`maxMembers`と招待previewから推定    | no             | 対象外                        |
| `invite_invalid`       | 招待文書がない                                   | no             | 対象外                        |
| `invite_expired`       | 招待文書の`expiresAt`                            | no             | 対象外                        |
| `member_inactive`      | roomの`memberUids`に自分がいない                 | no             | blocked                       |
| `not_authorized`       | 上のどれにも当たらない拒否                       | no             | blocked                       |
| `revision_conflict`    | 5.4の手順3                                       | 利用者確認後   | conflict                      |
| `invalid_request`      | clientのvalidation、または原因不明の拒否         | no             | failed                        |
| `quota_exceeded`       | Firestoreのresource exhausted                    | 翌日まで待つ   | queued                        |
| `network`              | 接続error、timeout                               | yes（backoff） | queued または outcome_unknown |
| `host_must_close_room` | hostの退出操作（clientで判定）                   | no。終了導線へ | 対象外                        |

- server時刻は、clientが書いた文書の`updatedAt`などから取得する。期限の表示はclient時刻との差を補正する。
- 予期しないerrorの内部messageを利用者へそのまま表示しない。logにも招待秘密と業務payloadを記録しない。
- 旧版の`rate_limited`、`idempotency_conflict`、`operation_in_progress`、`room_closing`、
  `invite_revoked`、`payload_too_large`は持たない（判定する主体がserverにないため）。

## 9. retentionと削除

| 文書                        | 保存目的             | 削除の契機                                           |
| --------------------------- | -------------------- | ---------------------------------------------------- |
| items、members、join proofs | 共有中の同期         | hostの終了操作でclientが削除。残りは運用者の定期削除 |
| 招待                        | 参加                 | 失効・再発行・終了時にhostが削除。残りは運用者       |
| room文書                    | 終了・期限切れの表示 | 終了・期限切れから一定期間後に運用者が削除           |
| `sharingUsers`              | 参加中roomの一覧     | 本人が整理。長期未使用のものは運用者                 |
| Authenticationのuser        | login                | 運用者が管理画面から削除できる（手順は運用計画）     |

- 期限による自動削除の機能は、無料planでは使えない（公式文書で確認。課金の有効化が要る）。運用者が
  月1回、Firebase consoleから手で削除する（`SHR-DEC-008`）。
- 運用者の削除は冪等で、途中失敗後に再実行できるようにする。`open`で期限内のroomを削除しない。
- client exportへ招待、uid、join proofを含めない。
- 削除前に必要なlocal／XLSX退避を利用者へ案内する。

## 10. protocol固定前のchecklist

- [ ] 共有fieldと最大長が現行`ShoppingItem`に照合されている
- [ ] 仮上限値が実測と無料枠に照合されている
- [ ] 全文書pathの`get`／`list`／`create`／`update`／`delete`の許可条件が一覧化されている
- [ ] 6.2のnegative testがemulatorで通る
- [ ] 1 batch／1 transactionの件数上限が実測で決まっている
- [ ] room／member／outbox状態遷移に未定義の分岐がない
- [ ] 全error codeがclient表示と試験へ接続されている
- [ ] retention、後始末、kill switch、rollbackが定義されている
- [ ] Google loginの方式とCSPへ追加するoriginが確定している

すべて未着手であり、checklistの完了は実装成果物と試験結果によってのみ更新する。
