# 共有・連携機能 Protocol

> 状態: M5まで実装済み（2026-12-10 全面改訂。2026-12-14に、M4までの実装と照合し、M4bとM5の実装を
> 記載した）
>
> protocol version: `sharing-fs-v2`（2026-12-17。それまでは`sharing-fs-v1`）
>
> `sharing-fs-v2`で変えた点（`SHR-DEC-037`）: itemの文書へ4 field（`url`、`protectionLevel`、`source`、
> `sheetIdentityFingerprint`）を加えた（3.5）。購入の記録の更新で、`protectionLevel`を1段だけ上げられる
> ようにした（5.4）。hostだけが読み書きできる文書を加えた（3.12、5.10）。clientの決まりとして、hostの
> 別の端末の最初の受け取り（5.8）と、自分のrouteを別の端末へ戻す手順（5.9）を加えた。
> `sharing-fs-v1`のroomとclientは、`sharing-fs-v2`のrulesでは動かない（itemの文書に4 fieldが無いと、
> 更新が通らない）。v1のroomは移行しない。productionの切り替えは途中で（2026-12-17に、gateを閉じて
> rulesをv2にした。受け付ける版の書き換え、clientの配信、gateを開くことは、まだである）、手順と記録は
> [運用計画](./sharing-feature-operations.md) 14章にある。
>
> 次の版: `sharing-fs-v3`（2026-12-17決定。rules（`firebase/firestore.rules`）とrulesの試験は、
> 2026-12-17に`sharing-fs-v3`にした（実行計画11章の段1）。clientは、同じ日の段2で、版の定数を
> `sharing-fs-v3`にし、v3の形の文書を書くようにした。memberによるitemの追加は、画面を除く土台まで
> 作った（5.5の「段2で確定した細部」）。同じ日に、1件ずつの追加の見分け方と、送る前の追加の端末の
> 控えを決めて、実装した（5.5の「段2の続きで確定した細部」。`SHR-DEC-066`〜`069`）。追加の画面も、
> 同じ日に作った（実行計画11.10。serverとの契約は、変えていない）。申し出（3.13、5.11）のclientは、
> 同じ日の段4で、読み書き、状態の計算、監視、端末の控えまで作った（5.11の「段4で確定した細部」。
> 実行計画11.11。rulesは、変えていない）。端末の実行列を実際に変える口は、同じ日の段5で作った
> （5.11の「段5で確定した細部」。実行計画11.14。serverとの契約は、変えていない）。受け渡しの画面は、
> 2026-12-18から12-19の段6から段9で作った（実行計画11.16〜11.29。serverとの契約は、変えていない）。
> 退出、remove、終了の書込へ、申し出の削除を入れることは、2026-12-19の段10で作った（5.7の「段10で
> 確定した細部」。実行計画11.30。rulesは、変えていない）。deployは、していない）。
> 変える点（`SHR-DEC-042`）: memberの文書へ`addedItemIds`を加える（3.3）。itemの文書へ`createdByUid`を
> 加え、active memberによるitemの作成と、作成者による内容の変更・削除を通す（3.5、5.5）。実行列の
> itemの受け渡しを表す文書（申し出）を加える（3.13、4.5、5.11）。退出、remove、終了で、申し出を消す
> （5.7）。本書で「`sharing-fs-v3`」と書いた箇所のうち、「未実装」と書いたものは、決定した契約であり、
> 実装した内容ではない。式の形とfieldの細部は、rulesを書いたとき
> （[実装計画](./sharing-feature-member-add-and-handoff-plan-20261217.md)の段1。以下、この実装計画を
> 「計画書」と書く）に確定し、3.3、3.5、3.13の「段1で確定した細部」に書いた。`sharing-fs-v2`以前の
> roomとclientは、`sharing-fs-v3`のrulesでは
> 動かない（memberとitemの文書に、新しいfieldが無いため）。前の版のroomは移行しない。productionは、
> `sharing-fs-v1`から`sharing-fs-v3`へ、1回で切り替える（`sharing-fs-v2`だけの切り替えは、行わない）。
>
> 次の版: `sharing-fs-v4`（2026-12-23決定。rules（`firebase/firestore.rules`）とrulesの試験は、同じ日に
> `sharing-fs-v4`にした（実行計画11.40の段1）。clientは、まだ変えていない。deployは、していない。
> productionは、`sharing-fs-v3`で動いている）。変える点（`SHR-DEC-165`）: 中断の印の文書を
> 加える（3.14）。申し出の文書（3.13）へ、`kind`の値`takeover`（引き継ぎの記録）と、field
> `holderKept`を加え、引き継ぎの記録の作成、返すこと、持ち主の答えの記録を通す（4.6、5.12）。退出、
> remove、終了で、中断の印を消す（5.7、5.12）。`sharing-fs-v3`以前のroomとclientは、`sharing-fs-v4`の
> rulesでは動かない（申し出の文書に、新しいfieldが無いため）。前の版のroomは、移行しない。決定の経緯は、
> [引き継ぎの計画書](./sharing-feature-route-takeover-plan-20261222.md)にある。
>
> 本書はserver／clientの契約である。rules（`firebase/firestore.rules`）とその試験、clientのroom操作と
> 同期（購入の記録と商品内容）は、M4までに実装した。地図とrouteのclientはM4bで、outboxと4.3の状態、
> 招待の停止、memberのremoveはM5で実装した。M5では、rulesとindexを変えていない。production用の
> projectへは、deployしていない。
> 実装が本書と違う点は、該当する節と、[実行計画](./sharing-feature-plan.md) 9章に書いた。
>
> 2026-12-10の利用者決定により、基盤をSupabase（RPC／RLS）からFirebase（Authentication、Firestore、
> Security Rules。Cloud Functionsなし）へ変更した。旧版のRPC、table、receiptの定義は破棄した。

## 1. 正本と変更規則

- contract固定後は、本書、rules、rules試験、client adapter、試験matrixを同じ変更で更新する。
- serverの正本は、repositoryに置くFirestore rulesとindex定義とする。置き場所は
  `firebase/firestore.rules`と`firebase/firestore.indexes.json`とする（2026-12-10決定。作るのはM2。
  構成は[設計](./sharing-feature-design.md) 4章）。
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

nickname、event label、商品文字列は、型と最大長をrulesで検査する。Unicode正規化と制御文字の除去は、
rulesでもclientでも行わない（2026-12-14決定。商品の文字列を変えると、端末の元の値と食い違うため）。
nicknameは、前後の空白を除き、対にならないsurrogateを含むものを拒否する。

M4までの実装（2026-12-14に照合。上の表と違う点）:

- room IDは、Firestoreの自動IDではない。clientがCSPRNGで作る15 byteの乱数を、base64urlにした20文字で
  ある（`-`と`_`を含むことがある）。
- operation IDは、同期ではUUIDである。roomの作成のときのitemの登録では、`create-`に乱数を続けた
  19文字である（rulesの検査は8〜64文字で、どちらも通る）。

現行のappには、商品の文字列、価格、event名の上限がない（数量だけ、画面と取り込みの一部が1〜20に
限っている。XLSXとbackupは上限なしの正の整数を受け付ける）。共有では次の上限を設ける。上限を超える
itemを含むeventは、room作成前に検出して示す。

表のうち、`circle`からitem IDまでの行は、表の値で確定した（`SHR-DEC-022`。2026-12-10）。

- 商品のfieldとitem IDは、実際のdata（XLSXの書き出し1 file、150 item）と照合し、すべて上限に
  収まった。最大は、`circle` 16文字、`title` 43文字、`remarks` 27文字、`block` 1文字、`number` 4文字、
  `eventDate` 3文字、`price` 4,000、`quantity` 1である。item IDは36文字で、`/`を含まない。
- event label、nickname、invite ID、operation IDには、照合できる既存のdataがない。
- 文字数は、clientでもrulesでもUTF-16の単位で数える。絵文字など、UTF-16で2単位になる文字は
  2文字と数える。emulatorのrulesと実際のFirestoreのrulesが、どちらも同じ数え方をすることを、M2で
  確かめた（6.3）。

1 roomのitem数（`SHR-DEC-002`）から下の行は、この確定の対象外で、仮置きのままである。

| 対象                           | 上限                                           |
| ------------------------------ | ---------------------------------------------- |
| `circle`                       | 200文字                                        |
| `title`                        | 400文字                                        |
| `remarks`                      | 2,000文字                                      |
| `block`、`number`、`eventDate` | 各40文字                                       |
| `url`                          | 2,000文字（`sharing-fs-v2`。`SHR-DEC-038`）    |
| `sheetIdentityFingerprint`     | 64文字（`sharing-fs-v2`）                      |
| 表のURL、sheet名、取り込み日時 | 2,000文字、200文字、40文字（3.12）             |
| `quantity`                     | 1〜999の整数                                   |
| `price`                        | nullまたは0〜9,999,999                         |
| event label                    | 1〜100文字                                     |
| nickname                       | 1〜20文字                                      |
| invite ID                      | 22〜64文字                                     |
| operation ID                   | 8〜64文字                                      |
| item ID                        | Firestoreの文書IDの制約（`/`を含まない、など） |
| 1 roomのitem数                 | 600件（`SHR-DEC-002`）                         |
| 1 roomの地図の枚数             | 6枚（`SHR-DEC-029`）                           |
| 地図1枚の圧縮後の大きさ        | 4 partまで（1 partは900,000 byte以下）         |
| 地図1枚の展開後の大きさ        | 64 MBまで（clientで検査）                      |
| 地図の名前、日のkey            | 各40文字                                       |
| 日の数                         | 10                                             |
| 地図1枚のhallの数              | 50                                             |

`sharing-fs-v3`で加わる上限（2026-12-17決定。rulesは段1で実装した。clientは、1人が追加できるitemの
上限を段2で、申し出の文書IDの長さの検査を段4で、実装した）:

| 対象                              | 上限                                                                             |
| --------------------------------- | -------------------------------------------------------------------------------- |
| 1人が1つのroomで追加できるitem数  | 50件（member文書の`addedItemIds`の長さ。`SHR-ADD-005`）                          |
| 1回の書込で、memberが作れるitem数 | 1件                                                                              |
| 申し出の文書ID（`handoffId`）     | `{渡す側のuid}_{item ID}`。合わせて1,500 byteまで（3.13）                        |
| 申し出の数                        | 渡す側とitemの組に1つ（文書IDで決まる。人数×item数を超えない）                   |
| 1 roomのitem数                    | 変えない（`SHR-DEC-002`）。memberの追加の分を含めた合計を、端末が確かめる（5.5） |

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
- `mapIds: string[]`（共有する地図の文書ID。長さは6以下。`SHR-DEC-029`。変更できるのはhostだけ）
- `createdAt`、`expiresAt`、`closedAt`、`updatedAt`: timestamp

制約（rulesで検査）:

- 作成者は`hostUid`かつ`memberUids == [hostUid]`、`status == "initializing"`。
  作成のときは、`itemCount == 0`、`mapIds`が空、`closedAt == null`、`createdAt`がserver時刻であることも
  検査する。
- `maxMembers`は2以上5以下で、作成後に変えられない。`protocolVersion`は1〜40文字である。
- `closedAt`は、`closed`へ変える書込でserver時刻にする。それ以外ではnullのままにする。
- `expiresAt`は`createdAt`より後で、`createdAt`から7日以内。
- 作成後に`protocolVersion`、`hostUid`、`createdAt`、`expiresAt`の延長上限を超える変更をしない。
- `expiresAt`を変えられるのは、期限が切れる前だけである。期限が切れたroomは、作成から7日以内でも
  延長できない（2026-12-12決定）。期限切れの後も、`expiresAt`に触れない変更と、後始末のための終了は
  通る。
- `memberUids`の変更は、本人の追加（参加）、本人の削除（退出）、hostによる他memberの削除だけ。
  hostが1回の書込で削除できるのは1人で、対象のmember文書とjoin proofが、同じ書込の後に
  残っていないこと。退出も、本人のmember文書とjoin proofが同じ書込の後に残っていないこと。
- 作成は、同じ書込でhostのmember文書を作る場合だけ通る。作成時の`mapIds`は空。
- `mapIds`は重複を持たず、各要素は1〜64文字。1回の書込で追加・削除できるのは1つずつ。追加は、
  同じ書込の後にその目録（3.8）が存在する場合だけ、削除は、同じ書込の後に目録が存在しない場合
  だけ通る。
- 参加は、roomの`protocolVersion`が`sharingConfig/runtime`の`protocolVersions`に含まれる場合だけ通る。
  item、地図、日ごとの設定、routeのwriteも同じ（旧いprotocolのroomを、server側で止められる）。
- room文書は削除できない（終了後も`closed`のまま残す。5.7）。一覧取得（`list`）は拒否する。

read: `memberUids`に含まれる利用者（終了・期限切れ後も、状態を表示するために読める）。参加previewの
ために、有効な招待を持つ利用者が読める情報は3.6で別に持つ。

### 3.3 `sharingRooms/{roomId}/members/{uid}`

- `nickname: string`
- `color: string`（固定の候補`c1`〜`c5`から選ぶ。実際の色は、clientが候補の名前から決める）
- `role: "host" | "member"`
- `joinedAt`、`lastSeenAt`: timestamp

制約:

- 作成・更新は本人だけ。`role`は、`hostUid`と一致する場合だけ`host`。
- 削除は、本人（同じ書込で`memberUids`から外れる場合）、またはhost（対象が`memberUids`から外れる
  場合と、roomが`closed`または期限切れの場合）。
- 作成は、同じ書込でroomの`memberUids`に本人が含まれ、roomが`initializing`または`open`で期限内の
  場合だけ。
- 更新は、roomが`open`で期限内のとき（hostは`initializing`のときも）。`role`と`joinedAt`は変えられない。
  `lastSeenAt`はserver時刻であること。
- Google accountの氏名やmail addressなど、上記以外のfieldを書けない。

read: 同じroomのactive member（roomが`open`で期限内のとき）と、host（後始末のため、roomの状態に
よらない）。

`sharing-fs-v3`で加えるfield（2026-12-17決定。rulesは段1で、clientは段2で実装した。`SHR-ADD-005`、
`SHR-DEC-045`）:

- `addedItemIds: string[]`（自分がこのroomへ追加したitemのID。50件以下）

制約（`sharing-fs-v3`）:

- 必須のfieldとする（無い文書は、作成も更新も通らない）。作成のときは、空の配列であること。
- 更新では、変えないか、要素をちょうど1つ足すかの、どちらかだけが通る。今ある要素を外す更新、
  2つ以上を足す更新、51件目を足す更新は通らない。同じIDを重ねて持てない。
- 書けるのは本人だけである（今の「作成・更新は本人だけ」のまま）。他人の一覧は書き換えられない。
- memberによるitemの作成（3.5）は、同じ書込の後の、本人のmember文書の`addedItemIds`に、そのitem IDが
  あり、書込の前には無い場合だけ通る。足せるのは1回の書込で1つなので、1回の書込でmemberが作れる
  itemは、1件になる。
- 自分が追加したitemを削除しても、一覧からは外せない（50件の枠は戻らない）。退出またはremoveで
  member文書は消えるので、参加し直すと、空の一覧から始まる（受容する。`SHR-DEC-045`）。
- hostの文書も、このfieldを持つ。hostによるitemの作成は、今までの条件のままで、この一覧を使わない
  （hostの文書では、空のままである）。
- 一覧を足す更新も、member文書の更新なので、`lastSeenAt`をserver時刻で書く（今のrulesが、更新の
  たびに求めるため）。

段1で確定した細部（2026-12-17。rulesのとおり）:

- 足せるのは、一覧の末尾への1つだけである。今ある要素の順番を変える更新も、通らない。
- 足す要素は、1〜1,500文字の文字列で、一覧にまだ無いものであること（1,500は、Firestoreの文書IDの
  上限の1,500 byteに合わせた値で、item IDとして使える文字列は、すべて収まる）。
- rulesは、足したIDのitemが、同じ書込で作られることを求めない。itemを作らずにIDだけを足す更新は
  通り、自分の枠を1つ使うだけである（そのIDのitemは、もう作れない）。
- hostの文書の一覧を空のままにすることは、rulesでは強制しない（hostも、自分の一覧へ足せる。hostの
  作成は一覧を使わないので、足しても、何も変わらない）。
- `sharing-fs-v2`以前のmember文書（このfieldが無い）は、どの更新も通らない。

段2で確定した細部（2026-12-17。clientのとおり）:

- clientは、roomの作成（hostの文書）と参加で、`addedItemIds`に空の配列を書く。
- clientが一覧へ足すのは、memberによるitemの作成の書込（5.5）の中だけである。itemを作らずにIDだけを
  足す更新は、行わない。hostの端末は、一覧へ足さない。
- clientは、member文書を読むとき、このfieldが無い文書を、空の一覧として読む（読むだけで、書き戻さ
  ない）。50件を超える一覧と、文字列でない要素を持つ文書は、読めない文書として扱う。

件数を、数だけのfieldではなく、IDの一覧で守る理由: rulesは、集合の文書数を数えられない（6.3）。数だけの
fieldでは、1回の書込に複数のitemを入れたときに、どのitemの検査も「1増えた」を満たしてしまう。IDの
一覧なら、itemごとに「一覧に新しく入ったか」を検査できる。room文書に一覧や数を持つ方法は、採らない
（全員が同じ文書を書くことになり、参加、退出、地図の変更と書込がぶつかる）。

### 3.4 `sharingRooms/{roomId}/joinProofs/{uid}`

参加時に招待を示すための文書。他のmemberへ招待秘密を見せないために、member文書と分ける。

- `inviteId: string`
- `createdAt: timestamp`

制約: 作成は本人だけで、同じ書込の後にroomの`memberUids`に本人が含まれる場合（参加の書込の中）
だけ通る。更新不可。削除は本人またはhost。read: 本人だけ（`get`。一覧取得は拒否する）。

### 3.5 `sharingRooms/{roomId}/items/{itemId}`

- 商品内容: `circle`、`eventDate`、`block`、`number`、`title`、`quantity`
- 補助情報: `priorityLevel`
- 購入の記録: `purchaseStatus`、`limitedPurchasedQuantity`、`price`、`remarks`
- `url: string`（`sharing-fs-v2`。無いitemは空文字列）
- `protectionLevel: "full" | "deletable" | "none" | null`（`sharing-fs-v2`。端末のitemに値が無ければnull）
- `source: "spreadsheet" | "app" | null`（`sharing-fs-v2`。追加した方法）
- `sheetIdentityFingerprint: string | null`（`sharing-fs-v2`。表の行と照合するための符号。表の内容
  そのものではない）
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
- `priorityLevel`は`none`、`priority`、`highest`の3値だけ。
- `price`はnullまたは0以上の設定上限以下の数値。
- `url`は2,000文字以下の文字列。rulesは、URLの形とschemeを検査しない。linkとして開くかどうかは、
  表示する側が決める（`SHR-DEC-038`。`http`／`https`はそのまま、schemeの無いものと`//`で始まるものは
  `https`として開く。それ以外のschemeは、文字として示すだけでlinkにしない）。
- `protectionLevel`はnullまたは3値、`source`はnullまたは2値、`sheetIdentityFingerprint`はnullまたは
  64文字以下の文字列。4 fieldは、どれも必須である（値が無いときは、空文字列またはnullを書く）。
- 作成: hostだけ。roomが`initializing`または`open`のとき。`rowVersion == 1`。
  `deleted == false`、`lastOperationKind == "create"`であること。`purchaseUpdatedByUid`はnullまたは本人、
  `purchaseUpdatedAt`はnullまたはserver時刻であること。
- 更新: `rowVersion`がちょうど1増え、`updatedByUid`が本人、`updatedAt`がserver時刻であること。
  roomが`open`のときだけ通る（`initializing`の間は、更新できない）。削除済みのitemは、更新できない。
- `lastOperationKind == "purchase"`の更新: active member全員。変更できるのは購入の記録の4 fieldと
  管理field（`rowVersion`、`updatedByUid`、`updatedAt`、`purchaseUpdatedByUid`、`purchaseUpdatedAt`、
  `lastOperationId`、`lastOperationKind`）だけ。`purchaseUpdatedByUid`は本人、`purchaseUpdatedAt`は
  server時刻であること。
  `sharing-fs-v2`では、このほかに`protectionLevel`を変えられる。通るのは、変えない場合と、
  `deletable`へ上げる場合だけである。上げられるのは、元の値が`none`のとき、または、元の値がnullで
  `source`が`app`でないとき（値の無いitemは、アプリで追加したものを除き、`none`として扱う）。
  `full`への変更、下げる変更、`url`、`source`、`sheetIdentityFingerprint`の変更は通らない（`SHR-DEV-003`）。
- `lastOperationKind`が`content`または`delete`の更新: hostだけ。購入の記録と`purchaseUpdatedByUid`、
  `purchaseUpdatedAt`を変えない。`url`、`protectionLevel`、`source`、`sheetIdentityFingerprint`は、
  この更新で変える（hostだけ）。
- `deleted == true`のitemへの通常更新を拒否する。
- 作成と更新は、`writesEnabled`で、roomの`protocolVersion`が受け付けられている場合だけ通る。
- 物理削除: hostだけ。roomが`closed`または期限切れのとき（後始末）。

read: 同じroomのactive member（roomが`open`で期限内のとき）と、host（登録の照合と後始末のため、
roomの状態によらない）。

`sharing-fs-v3`で加えるfield（2026-12-17決定。rulesは段1で、clientは段2で実装した。`SHR-ADD-003`）:

- `createdByUid: string`（このitemを追加した人。hostが登録したitemでは、hostのuid）

制約（`sharing-fs-v3`。上の制約のうち、「作成: hostだけ」と「`content`または`delete`の更新: hostだけ」を
改める）:

- `createdByUid`は必須のfieldとする。作成のときは、本人のuidであること。作成の後は、どの更新でも
  変えられない（hostにも変えられない）。
- 作成は、次のどちらかの場合に通る。`rowVersion == 1`、`deleted == false`、
  `lastOperationKind == "create"`などの条件は、どちらも今までと同じである。
  - host（今までどおり。roomが`initializing`または`open`のとき）。
  - hostではないactive member（`SHR-ADD-001`）。roomが`open`で期限内で、本人が`memberUids`に含まれる
    こと（`initializing`の間は作れない）。`source`が`app`、`sheetIdentityFingerprint`がnullであること。
    同じ書込の後の、本人のmember文書の`addedItemIds`に、このitem IDがあり、書込の前には無いこと
    （3.3）。
- `lastOperationKind`が`content`または`delete`の更新は、次のどちらかの場合に通る。どちらも、購入の
  記録と`purchaseUpdatedByUid`、`purchaseUpdatedAt`を変えない。
  - host（今までどおり。全部のitem）。
  - 作成者（`SHR-ADD-004`）。更新の前の`createdByUid`が本人で、本人がactive memberであること。
    `source`、`sheetIdentityFingerprint`を変えないこと。そのほかの内容は、hostの`content`の更新と
    同じ範囲を変えられる。`url`と`protectionLevel`も、変えられる（`SHR-DEC-057`）。
- `lastOperationKind == "purchase"`の更新は、今までと同じである（active member全員。`createdByUid`は、
  変えられるfieldに入らない）。
- memberが作るitemの`protectionLevel`は、clientが`full`（「完全保護」）で作る（今の1件追加と同じ。
  `SHR-ADD-002`）。
- 作成者が退出またはremoveされた後は、作成者としての更新は通らない（active memberでないため）。
  itemは残り、その間に変更・削除できるのは、hostだけになる（`SHR-ADD-010`）。同じuidで参加し直した
  人は、前に追加したitemの作成者として、また更新できる（`SHR-DEC-058`。rulesは、`createdByUid`が
  本人であることと、本人がactive memberであることだけを見る。参加した時刻とは比べない）。

決まった点（2026-12-17。利用者の決定。計画書に書かれていなかった2点である）:

- 作成者は、`content`の更新で、`url`と`protectionLevel`も変えられる（`SHR-DEC-057`）。保護設定を
  手で変えられるのはhostだけ、としていた`SHR-DEV-003`は、「host、または、そのitemを追加した人」に
  改めた。作成者が`protectionLevel`を下げたitemは、hostの表からの「アイテム更新」の対象になる
  （端末の今の規則のまま）。
- 参加し直した人の扱いは、上のとおりである（`SHR-DEC-058`）。

段1で確定した細部（2026-12-17。rulesのとおり）:

- memberの作成で、rulesは`protectionLevel`の値を検査しない（3値とnullのどれでも通る。`full`にする
  のは、clientである）。購入の記録を付けた作成は、hostの作成と同じ条件で通る。
- 作成者による「削除」は、`lastOperationKind`が`delete`の更新（tombstone）である。文書の物理削除は、
  今までどおり、hostの後始末だけである。
- hostは、memberの作成の条件（一覧へ足す）でも作成できるが、hostの条件が先に通るので、意味は無い。
- `sharing-fs-v2`以前のitemの文書（`createdByUid`が無い）は、どの更新も通らない（`createdByUid`を
  足す更新も、「変えられない」に当たる）。

段2で確定した細部（2026-12-17。clientのとおり）:

- clientは、作成の書込（roomの作成のbatch、hostの追加、memberの追加）で、`createdByUid`に本人のuidを
  書く。更新では、このfieldを送らない（今ある値が残る）。
- clientは、itemの文書を読むとき、`createdByUid`が無い、またはnullの文書を、「誰が追加したか分から
  ない」（どのmemberのitemでもない）として読む。空でない文字列以外の値を持つ文書は、読めない文書と
  して扱う。端末の控えにも、同じ値を持つ（設計19.2）。
- memberの端末が、`content`と`delete`を送るのは、`createdByUid`が自分のitemだけである。`source`と
  `sheetIdentityFingerprint`を変える変更は、送らずに、serverの内容へ戻す。

`sharing-fs-v4`で加えるfield（2026-12-24決定。rulesとclientは、同じ日に作った。`SHR-DEC-262`、
`264`〜`268`）:

- `heldFromUid: string`（任意。1〜128文字）。itemを受け取って持っている人（受け渡しで受け取った人、
  引き継いだ人）が、内容を変える書込に付ける。受け渡しの記録（3.13）の持ち主（`holderUid`）のuidで
  ある。rulesが、どの記録を根拠にする書込かを知るためのfieldで、権利を与えるものではない。

制約（`sharing-fs-v4`。上の「`content`または`delete`の更新は、次のどちらかの場合に通る」へ、3つ目を
足す）:

- `heldFromUid`は、持たなくてよい（今までの文書は、そのまま通る）。持つ場合は、1〜128文字の文字列で
  あること。
- 作成では、持てない。hostの`content`／`delete`の更新、作成者の`content`／`delete`の更新、`purchase`の
  更新では、変えられない（前の値が残る。無ければ、無いまま）。
- 持っている人による`content`の更新（`SHR-DEC-262`）: hostでも作成者でもないactive memberの更新は、
  次を全部満たすときに通る。
  - `lastOperationKind`が`content`である（`delete`は通らない）。
  - 更新の後の`heldFromUid`が指す記録（`handoffs/{heldFromUid}_{itemId}`）があり、その`itemId`がこの
    itemで、`status`が`accepted`で、受け取った人が本人である（`kind`が`give`なら`respondedByUid`、
    `take`と`takeover`なら`takerUid`）。
  - `eventDate`、`protectionLevel`、`source`、`sheetIdentityFingerprint`を変えない（`SHR-DEC-265`、
    `266`）。購入の記録と`purchaseUpdatedByUid`、`purchaseUpdatedAt`、`createdByUid`を変えない（hostの
    `content`の更新と同じ）。
  - 変えられるのは、`circle`、`block`、`number`、`title`、`quantity`、`priorityLevel`、`url`である。
- 記録が`accepted`でなくなった後（`done`、`cancelled`、開き直し、削除）は、通らない（`SHR-DEC-267`）。
  文書に残った`heldFromUid`は、その後の更新の根拠にならない（rulesは、毎回、記録を読む）。別の人が
  同じitemを持って内容を変えると、その人の書込の値に置き換わる。
- `kind`は、区別しない（`give`、`take`、`takeover`のどれで受け取っていても、同じ範囲である。
  `SHR-DEC-264`）。対象のitemも、区別しない（表から登録したitemでも、通る）。
- `purchase`の更新での、`protectionLevel`の`deletable`への引き上げは、今までと同じである（持っている
  人にも通る）。

### 3.6 `sharingInvites/{inviteId}`

文書IDが招待秘密である。招待秘密は、serverではhash化しない（Cloud Functionsがなく、rulesでは
書込まれたdataしか検査できないため。運用者には見える）。

- `roomId: string`
- `hostUid: string`
- `eventLabel: string`、`hostNickname: string`、`itemCount: integer`、`maxMembers: integer`
  （参加previewに使う。room文書を非memberへ公開しないための写し）
- `createdAt`、`expiresAt`: timestamp（roomの`expiresAt`以下）

制約: 作成・削除は、対象roomのhostだけ。更新不可（再発行は削除と新規作成）。作成は、roomが`open`の
ときだけ通る。招待IDは22〜64文字。`createdAt`はserver時刻、`expiresAt`はserver時刻より後で、roomの
`expiresAt`以下。`maxMembers`は2以上5以下、`itemCount`は0以上600以下である。

read: login済みの利用者が、文書IDを指定して1件ずつ取得する場合（`get`）。一覧取得（`list`）は、
`hostUid`が本人である招待に限って許可する（hostが自分の招待を整理するため）。それ以外の一覧取得は
拒否する。現在人数は招待文書に持たない（参加の成否で満員を判定する）。

### 3.7 `sharingUsers/{uid}`

- `hostedRoomIds: string[]`（長さは2以下。`SHR-DEC-017`）
- `joinedRoomIds: string[]`（hostedを含む。長さは5以下。`SHR-DEC-017`）
- `updatedAt: timestamp`

制約:

- 取得（`get`）、作成、更新は本人だけ。一覧取得（`list`）と削除は、本人にも許可しない。
- room作成は、同じ書込で`hostedRoomIds`と`joinedRoomIds`へそのroom IDを追加する場合だけ通る。
- 参加は、同じ書込で`joinedRoomIds`へ追加する場合だけ通る。
- `hostedRoomIds`からの削除は、対象roomが存在しないか`closed`か期限切れの場合だけ。
- 1回の書込で追加・削除できるroom IDは1つ。
- `joinedRoomIds`は、`hostedRoomIds`の全部を含む。同じroom IDを重ねて持てない。
- 追加は、同じ書込の後に、自分がそのroomのhost（`hostedRoomIds`の場合）、またはmember
  （`joinedRoomIds`の場合）であるときだけ通る。
- `joinedRoomIds`からの削除は、対象roomが存在しないか`closed`か期限切れの場合、または、同じ書込の
  後に自分がそのroomのmemberでない場合だけ通る。

rulesは集合内の文書数を数えられない。人数とroom数の上限は、この配列の長さで検査する。

### 3.8 `sharingRooms/{roomId}/maps/{mapId}`

地図1枚につき1文書（目録）。地図の本体は3.9のpartへ分けて置く。`mapId`はclientが発行する。

- `mapKey: string`（端末での地図の名前。例: `1日目マップ`）
- `contentVersion: integer`（本体を入れ替えるたびに1増える）
- `contentHash: string`（圧縮前の本体のSHA-256。16進64文字）
- `encoding: "gzip-json-v1"`
- `partCount: integer`（1〜4）
- `compressedBytes: integer`、`expandedBytes: integer`
- `halls: array`（この地図のhall定義。ID、名前、頂点、色。件数と大きさに上限）
- `rowVersion: integer`、`updatedByUid: string`、`updatedAt: timestamp`

制約（rulesで検査）:

- create、update、deleteはhostだけ。roomが`open`または`initializing`で期限内、`writesEnabled`のとき。
- createは、同じ書込の後でroomの`mapIds`にこの`mapId`が含まれる場合だけ（枚数の上限を`mapIds`の
  長さで守る）。
- `rowVersion`は1ずつ増える。`contentVersion`は、同じか1増えるかのどちらか。`contentVersion`が
  同じ更新では、本体を表すfield（`contentHash`、`encoding`、`partCount`、`compressedBytes`、
  `expandedBytes`）を変えられない。作成時は、`rowVersion`と`contentVersion`がどちらも1。
- roomが`open`または`initializing`の間のdeleteは、同じ書込の後でroomの`mapIds`にこの`mapId`が
  含まれない場合だけ通る。roomが`closed`または期限切れのときは、hostが後始末として削除できる。
- `compressedBytes`は1以上で、`partCount`×900,000以下。`expandedBytes`は1以上で64 MiB以下。
  `halls`は50件以下。
- 型、範囲、未知fieldの拒否。`halls`の中身の細かい形は、rulesでは検査しきれないため、受け取った
  clientが検査する（`SHR-SEC-015`）。

本体の内容（圧縮前）は、端末の地図data（マス目、結合、block定義、行と列の最大値、元のsheet名）を、
保存用の詰めた形にしたJSONである。同じroomの中で`mapKey`が重ならないことは、hostのclientが守る。
受け取ったclientは、重なっている場合に反映しない。

M4bで確定した中身（2026-12-14。rulesは変えていない。clientが、送る前と受け取った後に検査する）:

- `halls`の1件は、`id: string`（1〜100文字）、`name: string`（100文字以下）、`vertices: array`
  （200点以下。1点は`row`と`col`の数値。マス目の境を指すので、整数とは限らない）を持ち、`color: string`
  （40文字以下）と`blockNames: string[]`（200件以下、1件40文字以下）を持てる。これ以外のfieldを持つ
  hall、同じ`id`が2回出る`halls`は、読めないものとして、その目録を使わない。
- `mapKey`は1〜40文字。40文字を超える名前の地図と、`halls`が上の範囲に収まらない地図は、配布しない
  （hostの端末に、配布しない理由を示す）。
- `contentHash`は、本体のJSONを、objectのkeyを並べ替えた形（同じ内容なら同じ文字列になる形）にした
  UTF-8のbyte列のSHA-256である。hostの端末と受け取った端末が、端末の地図から同じ値を計算できる。
- 目録の最上位は、上のfieldだけを読む。知らないfieldは読み飛ばす（`updatedByUid`と`updatedAt`を、
  clientは使わない）。

read: 同じroomのactive member（roomが`open`で期限内のとき）と、host。

### 3.9 `sharingRooms/{roomId}/maps/{mapId}/parts/{partIndex}`

地図の本体を圧縮したbyte列を、順に切り分けたもの。`partIndex`は`0`から始まる番号の文字列。

- `contentVersion: integer`（目録と同じ値）
- `data: bytes`（900,000 byte以下。Firestoreの1文書の上限は1 MiB）

制約（rulesで検査）:

- create、update、deleteはhostだけ。roomが`open`または`initializing`で期限内、`writesEnabled`のとき
  （deleteは、roomが`closed`または期限切れのときの後始末でも通る）。
- `contentVersion`が、同じ書込の後の目録の`contentVersion`と一致する。目録がないpartは書けない。
- `data`の大きさが1 byte以上、上限以下。`partIndex`が`0`〜`3`で、同じ書込の後の目録の`partCount`より
  小さい。
- 目録の`partCount`と同じ数のpartが実際にあることは、rulesでは検査しない。hostのclientが1つのbatchで
  書くことと、受け取る側の照合（下記）で守る。

本体の入れ替えは、目録と全partを1つのbatchで書く（全部通るか全部通らないかのどちらか）。partの数が
減る場合は、余ったpartを同じbatchで削除する。1回の要求の上限（10 MiB）に収まる。

read: 3.8と同じ。listenerは付けず、目録の`contentVersion`が変わったときだけ取得する。取得した
全partの`contentVersion`が目録と一致し、展開した内容のhashが`contentHash`と一致する場合だけ使う。
一致しない場合は、目録から取り直す。

### 3.10 `sharingRooms/{roomId}/layout/current`

日ごとの設定。1 roomに1文書（文書IDは固定）。

- `days: map`（keyは日のkey。例: `1日目`。件数は10以下）。値は次を持つ。
  - `selectedMapKey: string | null`（その日に使う地図）
  - `simpleHalls: array`（地図を使わない日の、blockによる簡易hall）
  - `assignments: map`（item ID → hallの参照。itemのhallへの手動割り当て。`SHR-DEC-030`）
- `rowVersion: integer`、`updatedByUid: string`、`updatedAt: timestamp`

制約（rulesで検査）:

- create、updateはhostだけ。roomが`open`または`initializing`で期限内、`writesEnabled`のとき。
  `rowVersion`は1ずつ増える。
- `days`の件数の上限、日のkeyの長さ（1〜40文字）、型、未知fieldの拒否。`days`の値の中身は、
  受け取ったclientが検査する。
- deleteは、hostの後始末（roomが`closed`または期限切れのとき）だけ。文書IDが`current`以外の文書は
  読み書きできない。

M4bで確定した中身（2026-12-14。rulesは変えていない。clientが検査する）:

- `days`のkeyは、日の名前を、端末が日の照合に使う形へそろえたものである（例: `1日目`）。対象は、
  eventの品目の参加日、実行列のある日、日ごとの設定のある日で、名前の順に10日まで。11日目以降と、
  40文字を超える名前の日は、`days`に入らない（その日のrouteは送れない。hostの端末に示す）。
- `selectedMapKey`は、hostの端末がその日に実際に使っている地図の名前である（hostが選んでいない場合も、
  名前から1枚に決まるなら、その名前が入る）。roomが持たない地図の場合と、地図を使わない日は`null`。
- `simpleHalls`は、3.8の`halls`と同じ形（50件以下）。
- `assignments`は、item ID（1〜128文字）からhallの参照へのmap（600件以下）。hallの参照は、
  `{ kind: "map", mapKey, hallId }`（地図のhall）または`{ kind: "simple", hallId }`（その日の簡易hall）。
  入るのは、その日に使う地図の文脈で、hostが手で選んだ割り当てだけである。roomが持たない地図の
  hallへの割り当てと、eventに無いitemの割り当ては入らない。
- 受け取ったclientは、どれか1日でもこの形でない場合、文書全体を読めないものとして反映しない
  （利用者へ示す。購入の記録の共有は続ける）。
- hostのclientは、room作成のときにこの文書を必ず書く（日が無ければ`days`は空）。M4bより前のclientが
  作ったroomには無いので、hostの同期が最初に`rowVersion: 1`で作る。

read: 3.8と同じ。listenerで監視する。

### 3.11 `sharingRooms/{roomId}/members/{uid}/routes/{dayId}`

memberごと、日ごとのroute（回る順番）。`dayId`は、日のkey（UTF-8）のSHA-256を、小文字の16進64文字で
表したものとする（日のkeyをそのまま文書IDにしないため。rulesで一致を検査する。rulesでこの計算が
使えることを、M2でemulatorと実際のFirestoreを使って確かめた。emulatorでは、rulesの16進への変換が
大文字を返すため、rulesの中で小文字へ直して比べる）。

- `dayKey: string`
- `itemIds: string[]`（実行列の並び。長さは`itemCount`の上限以下）
- `hallOrder: array`、`hallVisitLists: array`（hallの順番と、hallごとの訪問順）
- `rowVersion: integer`、`updatedAt: timestamp`

線そのものは持たない（`SHR-ROUTE-003`）。

回る順番を別の端末で再現するのに必要な値（M4bで、routeの計算の入力から確定した。2026-12-14）:

- routeの計算（`MapView`からworkerへ渡すもの）の入力は、実行列の並び、hallの順番、hallごとの訪問順、
  item、地図（マス目とblock定義）、hall定義である。このうち、memberごとに違うのは最初の3つだけで、
  残りは、roomの全員の端末で同じ内容になる（itemは3.5、地図とhall定義は3.8、割り当ては3.10）。
  そのため、route文書が持つのは、最初の3つである。経路の設定（`route`。始点など）は、今の計算では
  使われていないので、持たない。
- `itemIds`: その日の実行列のitem IDの並び（1件1〜128文字、同じIDは1回まで）。eventに無いIDは入れない。
- `hallOrder`: hallのまとまりの並び。1件は`{ hall, priority }`で、`hall`はhallの参照（3.10と同じ形）
  または`null`（hallが決まらないitemのまとまり）、`priority`は`"none"`、`"priority"`、`"highest"`の
  どれか。その日に使っている地図（または地図なし）の文脈のものを送る。
- `hallVisitLists`: 1件は`{ group, itemIds }`。`group`は`hallOrder`の1件と同じ形、`itemIds`はその
  まとまりの中の訪問順。
- 上限は、`itemIds` 600件、`hallOrder`と`hallVisitLists`は各200件（仮置きだった値を、そのまま確定
  した）。収まらない日のrouteは送らず、本人の端末に示す。
- 実行列が空で、serverにまだrouteが無い日は、文書を作らない。一度送った日は、実行列が空になったら、
  空の並びを送る（文書は消さない）。
- 受け取ったclientは、上の形でない文書を、その日のrouteが無いものとして扱う。

制約（rulesで検査）:

- create、updateは本人（`uid`が`request.auth.uid`と一致）だけ。roomが`open`で期限内、本人が
  `memberUids`に含まれ、`writesEnabled`のとき。
- `dayKey`が、3.10の`days`にある。これで、1人が作れるrouteの文書数を日の数までに限る。
- `rowVersion`は1ずつ増える。`updatedAt`はserver時刻。配列の長さの上限、型、未知fieldの拒否。
  `itemIds`は600件以下。`hallOrder`と`hallVisitLists`は各200件以下。配列の中身は、受け取ったclientが
  検査する。
- deleteは本人、またはhost（roomの状態によらない。退出、remove、後始末のため）。

operation IDと履歴は持たない。書けるのが本人だけで、送るのは最後の状態だけだからである
（`SHR-ROUTE-004`、`SHR-ROUTE-005`）。

read: 同じroomのactive member（roomが`open`で期限内のとき）と、host（後始末のため、roomの状態に
よらない）。他のmemberのrouteは、利用者がそのmemberを選んで見ている間だけ監視する。

### 3.12 `sharingRooms/{roomId}/hostState/current`

hostの端末だけが使う文書（`sharing-fs-v2`。`SHR-DEV-004`、`SHR-DEC-040`）。eventの表（spreadsheet）の
場所を置き、hostの別の端末が「アイテム更新」を続けられるようにする。文書IDは`current`だけである。

- `spreadsheetUrl: string`（2,000文字以下）
- `spreadsheetSheetName: string`（200文字以下）
- `lastImportDate: string`（40文字以下。端末が記録している、最後に取り込んだ日時の文字列）
- `rowVersion: integer`（作成時1）、`updatedAt: timestamp`（server時刻）

制約（rulesで検査）:

- 取得（`get`）はhostだけ（roomの状態によらない）。一覧取得（`list`）は、hostにも許可しない。
  host以外のmemberは、読むことも書くこともできない。
- 作成と更新はhostだけ。roomが`initializing`または`open`で期限内、`writesEnabled`で、roomの
  `protocolVersion`が受け付けられている場合だけ通る。fieldは上記だけ（未知fieldを拒否）。
  `rowVersion`は、作成で1、更新でちょうど1増える。
- 削除はhostだけ。roomが`closed`または期限切れのとき（後始末）。
- 表から作っていないevent（3つの値がどれも無いevent）では、文書を作らない。
- この文書に、operation IDと履歴は無い。書くのはhostの端末だけで、送るのは最後の状態だけだからである。

運用者（Firebase projectの管理者）には、consoleで見える。そのことを、room作成の前の文面に書く
（[設計](./sharing-feature-design.md) 16.1）。

### 3.13 `sharingRooms/{roomId}/handoffs/{handoffId}`

実行列のitemの受け渡しを表す文書（以下「申し出」。`sharing-fs-v3`。2026-12-17決定。rulesは段1で
実装した。clientの読み書きは、段4で実装した（5.11の「段4で確定した細部」）。
`SHR-HAND-001`〜`003`、`SHR-DEC-049`、`SHR-DEC-050`）。1件の申し出は、1つのitemを対象にする。

`handoffId`は、`{渡す側のuid}_{item ID}`とする（rulesで、中身との一致を検査する）。同じ人の同じitemの
申し出は、いつも1つになり、文書の数が、人数×item数を超えない。終わった申し出は、同じ文書を開き直して
使う。

- `itemId: string`（対象のitem）
- `dayKey: string`（対象の日のkey。3.10、3.11と同じ形）
- `holderUid: string`（渡す側。そのitemを実行列に入れている人）
- `takerUid: string | null`（受け取る側。「誰でも」のときはnull。nullにできるのは、`give`だけである）
- `kind: "give" | "take"`（`give`: 渡す側が申し出る「渡す」。`take`: 受け取る側が申し出る「引き受ける」）
- `status: "open" | "accepted" | "declined" | "cancelled" | "done"`（4.5）
- `createdByUid: string`（申し出た本人。`give`では`holderUid`、`take`では`takerUid`と同じ）
- `respondedByUid: string | null`（受けた人、または断った人。`open`と`cancelled`ではnull）
- `rowVersion: integer`（作成時1）
- `createdAt`、`updatedAt`: timestamp（server時刻）

申し出に、文と期限のfieldは持たない（`SHR-DEC-050`）。残りの数は、itemから求めて示す。

成立した申し出の「受け取った側」は、`give`では`respondedByUid`（相手を1人選んだ申し出では、`takerUid`と
同じ人。「誰でも」の申し出では、最初に受けた人）、`take`では`takerUid`である。

制約（rulesで検査）:

- fieldは上記だけ（未知fieldを拒否）。型と値の範囲。`handoffId`が、`holderUid`、`_`、`itemId`を
  つないだものと一致すること。
- 作成、更新は、roomが`open`で期限内、本人が`memberUids`に含まれ、`writesEnabled`で、roomの
  `protocolVersion`が受け付けられている場合だけ通る。
- 作成: `createdByUid`が本人。`give`では`holderUid`が本人、`take`では`takerUid`が本人。`status`は
  `open`、`respondedByUid`はnull、`rowVersion`は1。`holderUid`と`takerUid`は、同じ人にできない。
- 更新: `rowVersion`がちょうど1増えること、`updatedAt`がserver時刻であること。`itemId`と`holderUid`は
  変えられない。`kind`、`takerUid`、`createdByUid`、`dayKey`、`createdAt`は、開き直し（4.5）のとき
  だけ変えられる。開き直しでは、`createdAt`を、server時刻に改める（`SHR-DEC-062`）。受諾で、
  `takerUid`は書き換えない（「誰でも」の申し出を受けた人は、`respondedByUid`で表す）。通る状態の
  遷移と、できる人は、4.5のとおりである。2人が同時に受けても、通るのは1人だけになる（itemの購入の
  記録と同じ守り方）。
- `dayKey`は、型と長さだけを検査する。3.10の`days`にあることは、rulesでは検査しない（`SHR-DEC-062`。
  routeの文書とは違う扱いである）。端末が、申し出るときに確かめ、受け取った申し出の`dayKey`が
  `days`に無ければ、その申し出を使わない（5.11）。
- 削除: 渡す側、受け取る側、host（退出、remove、終了の後始末。roomの状態によらない）。
- 申し出のときに、itemが渡す側のrouteに入っていることは、rulesでは検査しない（routeの送信は3秒
  遅れるため）。端末が確かめる。

read: 同じroomのactive member（roomが`open`で期限内のとき）と、host（後始末のため、roomの状態に
よらない）。全員が、全部の申し出を読める。listenerで監視する（5.11）。

operation IDと履歴は持たない。同じ操作のやり直しは、文書の今の状態を読んでから行えば、結果が変わら
ない（7章の、room操作と同じ考え方）。

決まった点（2026-12-17。利用者の決定。計画書に書かれていなかった点である）:

- 開き直せる状態に、`accepted`は含めない（`SHR-DEC-060`）。成立して`done`になっていない申し出がある
  間は、同じ渡す側の同じitemについて、新しい申し出を作れない。端末は、理由を示して断る。受け取った
  人の受託を、黙って消さないためである。
- 受託アイテムを別のmemberへ渡し、相手が受けたとき（新しい申し出が、別の文書として成立する）は、
  元の申し出を`done`にする（`SHR-DEC-059`）。書くのは、渡した人（元の申し出の、受け取った側）の
  端末である（5.11）。「`done`にできるのは、受け取った側」という4.5の決まりは、変えない。
- 「誰でも」の申し出を受けた人のuidは、`takerUid`には書かない（`SHR-DEC-062`。上の制約）。
- `dayKey`が3.10の`days`にあることは、rulesでは検査しない（`SHR-DEC-062`。上の制約）。
- 開き直しのときは、`createdAt`を改める（`SHR-DEC-062`。上の制約）。

段1で確定した細部（2026-12-17。rulesのとおり）:

- `itemId`と`holderUid`は、空でない文字列。`takerUid`は、nullまたは空でない文字列。`dayKey`は
  1〜40文字。`respondedByUid`は、`status`が`open`、`cancelled`のときnull、`accepted`、`declined`、
  `done`のとき文字列であること（どの書込でも検査する）。
- 「誰でも」の`give`を受けられるのは、渡す側（`holderUid`）以外のactive memberである（渡す側は、
  自分の申し出を受けられない。取り消す）。
- 取り消す、`done`で変えられるのは、`status`、`rowVersion`、`updatedAt`だけである。受ける、断るでは、
  このほかに`respondedByUid`だけを変えられる。
- 開き直しは、`status`が`open`、`createdByUid`が本人、`createdAt`がserver時刻、`respondedByUid`がnull、
  `rowVersion`が1増える、という更新である。`give`として開き直せるのは渡す側だけ、`take`として
  開き直せるのは、渡す側以外のactive member（`takerUid`が本人）である。前の申し出の`kind`とは、
  関係しない。`open`の申し出へ、新しい申し出を上書きすることは、できない。
- 削除できる「受け取る側」には、`takerUid`のほかに、`respondedByUid`の人を含める（「誰でも」の
  申し出を受けた人は、`takerUid`に書かれないため）。渡す側、受け取る側が削除できるのは、room文書の
  `memberUids`に含まれている間だけである（roomの`status`と期限は問わない。退出の書込の中の削除は、
  書込の前の`memberUids`で判定するので、通る。期限切れの後の退出でも通る）。退出またはremoveの後の
  人は、削除できない。hostは、いつでも削除できる。
- 申し出を開く書込（作成と、開き直し）では、相手（`give`で名指しした`takerUid`、`take`の
  `holderUid`）が、その時点のroom文書の`memberUids`に含まれること（2026-12-17、利用者の決定。
  `SHR-DEC-065`。room文書は、もともと参照しているので、参照する文書は増えない）。「誰でも」の
  `give`には、相手がいないので、この検査は無い。書く本人は、active memberである。取り消す、受ける、
  断る、`done`では、相手を検査しない（相手が退出した後も、残った人は、取り消せる。退出した人の
  申し出を受ける更新も、rulesでは通る。当事者がactive memberでない申し出は、端末が使わない。5.11）。
- rulesは、対象のitemの文書があることを、検査しない（端末が確かめ、端末に無いitemの申し出を、
  使わない。5.11。確かめると、writeごとに、参照する文書が1つ増える）。このため、不正なclientを
  使うmemberは、実在しないitemを指す申し出を、いくつでも作れる（「文書の数が、人数×item数を
  超えない」は、正しいclientの場合である）。作れるのは、roomのactive memberだけで、相手もmemberに
  限られ、hostは、すべて削除できる。
- `handoffId`: uid（Firebase Authenticationでは128文字まで）とitem ID（appでは36文字のUUID）を`_`で
  つないだものが、Firestoreの文書IDの上限（1,500 byte）に収まる。128文字のuidと、1,371 byteまでの
  item IDで、作成と受諾が通ることを確かめた（`-`、`_`、空白、日本語を含むitem IDも通る）。uidまたは
  item IDが`_`を含むと、文書IDから2つを一意には分けられないが、rulesは、文書IDを分けず、文書の
  `holderUid`と`itemId`をつないだものと比べるだけである。Firebase Authenticationが発行するuidは、
  `_`を含まない。
- 参照する文書: 申し出の作成・更新・削除は、room文書と`sharingConfig/runtime`の2つ（削除は、room文書
  だけ）。同じ書込の中の申し出の数によらない（6.3）。

`sharing-fs-v4`で広げる点（2026-12-23決定。rulesは段1、clientの読み書きは段3で実装した。`holderKept`を
trueにする画面は、段6で作った（設計20.7）。`SHR-TAKE-007`、`008`、`011`、`012`、`020`、`021`）:

- `kind`の値に、`"takeover"`を加える。`takeover`の文書を、「引き継ぎの記録」と呼ぶ。中断の印（3.14）が
  付いたmemberの実行列のitemを、相手の返事なしで、別のmemberが受け取ったことを表す。`holderUid`は
  中断した人、`takerUid`は引き継いだ人（nullにできない）、`createdByUid`は`takerUid`と同じである。
  今の「引き受ける」（`take`）と分けるのは、持ち主の端末の動きが違うためである（`take`が成立したら、
  持ち主の端末は確認なしで外す。`takeover`では、外さずに、持ち主に1回尋ねる。5.12）。
- fieldを1つ加える。`holderKept: boolean`（持ち主が、戻ったときの確認で「全部残す」を選んだ印。作成と
  開き直しでは、false。trueにできるのは、`takeover`だけである）。引き継いだ人の端末が、これを見て、
  通知を出す（`SHR-DEC-197`）。同じaccountの別の端末は、この値を見ても、確認を省かない（`SHR-DEC-202`）。
- 引き継ぎの記録は、`open`を経ずに、`accepted`の状態で作る（新しい文書、または、終わった申し出の
  開き直し）。そのとき、`respondedByUid`には、引き継いだ本人（`takerUid`）を書く。成立した記録の
  「受け取った側」は、`take`と同じく、`takerUid`である。
- rulesは、引き継ぎの記録を作る書込で、持ち主（`holderUid`）の、その日（`dayKey`）の中断の印の文書が
  あることを検査する（3.14の文書IDを、`holderUid`と`dayKey`から求めて、あるかを見る）。持ち主が、
  その時点のroom文書の`memberUids`に含まれることも、検査する（`SHR-DEC-065`と同じ）。
- 文書IDは、今と同じ（`{holderUid}_{itemId}`）なので、1つのitemを引き継げるのは、1人だけになる。
  `accepted`の申し出（どの`kind`でも）は、開き直せない（`SHR-DEC-060`）ので、誰かが受け取っている間は、
  引き継ぎの記録を作れない。`open`の申し出がある間も、作れない（申し出の当事者を優先する。
  `SHR-DEC-188`）。
- 通る遷移と、できる人は、4.6のとおりである。
- 参照する文書: 引き継ぎの記録を作る書込は、room文書、`sharingConfig/runtime`、中断の印の文書の3つ。
  同じ持ち主と日の記録をまとめて作る書込では、数によらず3つである（段1で、100件のbatchが通ることを、
  emulatorで確かめた）。

### 3.14 `sharingRooms/{roomId}/pauses/{pauseId}`

中断の印を表す文書（`sharing-fs-v4`。2026-12-23決定。`SHR-TAKE-001`、`003`、`SHR-DEC-166`、`167`、
`169`）。1件が、1人のmemberの、1つの日を表す。memberの文書（3.3）は本人しか書けないので、ほかの人が
印を付けられるように、roomの下に、別の文書として置く。

`pauseId`は、`{対象のmemberのuid}_{dayId}`とする。`dayId`は、routeの文書（3.11）と同じ（`dayKey`の
SHA-256を、小文字の16進で書いたもの）である。rulesで、中身との一致を検査する。同じ人の同じ日の印は、
いつも1つになる。

- `memberUid: string`（対象のmember）
- `dayKey: string`（対象の日のkey。3.10、3.11と同じ形）
- `setByUid: string`（印を付けた人）
- `createdAt`: timestamp（server時刻。印を付けた時刻）
- `clearedByUid: string | null`（印を外した人。nullは、印が付いていること）
- `clearedAt`: timestamp | null（server時刻。印を外した時刻。`clearedByUid`がnullのときだけnull）

印が「ある」のは、文書があり、`clearedByUid`がnullのときである。外した後も、文書は残り、誰が、いつ
外したかを示す（`SHR-TAKE-003`の「誰が外したかを示す」のため。段2で改めた。初めの案は、外すことを
文書の削除にしていて、外した人がserverに残らなかった）。付け直すときは、同じ文書を、付いている形へ
書き直す。

制約（rulesで検査）:

- fieldは上記だけ（未知fieldを拒否）。型と値の範囲。`pauseId`が、`memberUid`、`_`、`dayId`をつないだ
  ものと一致すること。
- 作成: roomが`open`で期限内、本人が`memberUids`に含まれ、`writesEnabled`で、roomの`protocolVersion`が
  受け付けられている場合だけ通る。`setByUid`が本人、`createdAt`がserver時刻。`memberUid`が、その時点の
  room文書の`memberUids`に含まれること（自分とhostを含む）。`dayKey`が、3.10の`days`にあること
  （routeの文書と同じ。申し出の文書とは違う扱いである）。
  `clearedByUid`と`clearedAt`はnull。
- 更新（外す）: 作成と同じ、roomとserver gateの条件で通る。印がある文書（`clearedByUid`がnull）の、
  `clearedByUid`を本人に、`clearedAt`をserver時刻にする。変えられるのは、この2つだけ。印を付けた人で
  なくても、外せる（`SHR-DEC-167`）。外した文書を、もう一度外すことは、できない。
- 更新（付け直す）: 同じ条件で通る。外した文書（`clearedByUid`がnullでない）を、作成と同じ形（`setByUid`が
  本人、`createdAt`がserver時刻、`clearedByUid`と`clearedAt`がnull、対象が`memberUids`に含まれ、日が`days`に
  ある）にする。`memberUid`と`dayKey`は、変えられない。印がある文書を、書き直すことは、できない。
- 削除（片付けだけに使う）: 対象の本人（`memberUid`が本人で、room文書の`memberUids`に含まれる人。roomの
  `status`と期限は問わない。退出の書込の中の削除は、書込の前の`memberUids`で判定するので、通る）と、
  host（remove、終了の後始末。roomの状態によらない）。

read: 同じroomのactive member（roomが`open`で期限内のとき）と、host（後始末のため、roomの状態に
よらない）。全員が、全部の印を読める。listenerで監視する（5.12）。

- 印を付けた人が、退出した、またはremoveされたときは、消さない（`SHR-DEC-203`）。`setByUid`が
  `memberUids`に無い印は、端末が、「退出したメンバー」が付けたものとして示す。
- 対象の人（`memberUid`）が`memberUids`に無い印は、端末が使わない（退出、removeの書込で消すが、
  消し残りがあっても、働かない）。
- 参照する文書: 作成と付け直しは、room文書、`sharingConfig/runtime`、日ごとの設定（3.10）の3つ。外す
  更新は、room文書と`sharingConfig/runtime`の2つ。削除は、room文書だけ。
- operation IDと履歴は持たない。同じ操作のやり直しは、文書を読んでから行えば、結果が変わらない
  （付けるとき、既に印があれば、何もしない。外すとき、既に外れていれば、何もしない）。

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
- 利用者が再適用するときに送る内容は、端末が実際に変えた項目だけを、serverの今の内容へ重ねたものに
  する（2026-12-13、利用者の決定）。端末が変えていない項目は、serverの値のままにする。
  - 「変えた項目」は、変更を行ったときの状態と、変更の後の状態で、値が違う項目である。再起動の後に
    見つけた未送信の変更では、端末に保存した「serverと最後に一致した内容」を、変更を行ったときの
    状態とする。
  - 変えた項目をserverの内容へ重ねた結果が、serverの内容と同じなら、競合として示さず、成功として
    扱う（serverの値を端末へ反映する）。
  - 変えた項目を重ねた結果がitemの制約（3.5。例: 限定購入でない状態に購入数が残る）を満たさない場合と、
    変更を行ったときの状態が分からない場合（端末に保存した内容が無い、itemの追加・削除）は、その
    種類の全項目を、再適用の対象にする。
  - operationが運ぶ項目は変えない（購入の記録は4項目、商品内容は7項目を、これまでどおり1つの
    operationで送る）。rulesも変えない。
- `confirmed`と`discarded`はterminalとする。

M5の実装（2026-12-14。上の図と違う点を含む）:

- outboxへ保存するのは、購入の記録の操作だけである（`SHR-OFF-001`）。
- 端末に保存する状態は、`queued`、`sending`、`outcome_unknown`、`blocked`の4つである。`confirmed`と
  `discarded`は、記録を消すことで表す（terminalの記録は残さない）。
- `conflict`と`failed`は、記録を消して、画面の「要確認」（memoryの中）へ移す。再読み込みをすると、
  この「要確認」は消え、端末とserverの違いが残っていれば、未送信の端末変更（`held`）として、もう
  一度出る。競合・無効という種類は、再読み込みの後は分からない（2026-12-14、利用者が、種類を保存
  しないままとすると決めた。実行計画5.6）。
- `outcome_unknown`にするのは、requestを出した後に、20秒応答が無い場合と、通信の失敗が返った場合で
  ある。transactionの読取の段階で失敗した場合は、書込が起きていないので、`queued`のままにする。
- `outcome_unknown`と、送っている途中で終わった`sending`は、次の機会に、同じoperation IDで送る。
  6章の手順（itemの`lastOperationId`が同じなら成功、`rowVersion`が進んでいれば競合、同じなら書く）が、
  結果を決める。
- `blocked`から`queued`へ戻すのは、止まった理由が`not_authenticated`、`sharing_disabled`、
  `room_initializing`の場合だけである。それ以外の理由の`blocked`は、送らない。次に同期を始めた
  ときに、端末とserverの比較が済んでから消す（`discarded`）。その変更が端末に残っていれば、違いと
  して「要確認」に出る。
- 記録は、作ったaccountのuidを持つ。別のaccountの記録は、送らず、消さない（`SHR-DEC-033`）。

### 4.4 端末local fallback

fallbackはserver roomの状態ではなくclient状態である。

- onlineの一般memberは退出、hostはroom終了を試み、成功後にsenderを停止する。
- offlineなら、送られない件数を示して確認し、senderを停止して、そのroomのoutboxを消す（2026-12-14の
  決定で改めた。前は「blockedとしてlocalに隔離する」だった。下の「M5の実装」）。
- 他memberやserver roomを一括fallbackさせない。
- serverへ再接続しても自動復帰せず、旧roomへlocal変更を自動送信しない。

M5の実装（2026-12-14。上と違う点を含む）:

- 端末単位のfallbackは、roomの画面の「この端末の結び付けを外す」である。serverのroomとmemberの
  資格は変えない。退出や終了が通信の失敗でできなかったときに、この操作を案内する。自動では
  切り替えない。
- 退出、結び付けの解除、hostの終了は、未送信の変更があってroomが送れる状態なら、先に送ってから
  行う（2026-12-14、利用者の決定。実行計画5.6）。待つのは最長20秒で、送り切れなければ行わず、
  利用者が「送らずに続ける」を選んだときだけ行う。待つ対象は、商品の変更だけである（地図・hall・
  routeは待たない）。
- roomが送れる状態で、「要確認」に変更が残っている間は、退出・解除・終了の確認の前に、先に確かめる
  ことを示す。利用者が「確かめずに進む」を選んだときだけ、確認へ進む（同じ決定）。
- roomが送れない状態（offline、終了、期限切れ、remove）では、件数を示して確認し、そのroomのoutboxを
  消す。`blocked`として隔離して残すことは、しない（上の2番目の項を、この決定で改めた。room linkと
  server replicaも消すので、記録を残しても、送る先も、比べる相手も無くなるため）。変更そのものは、
  local eventに残る。
- 終了、期限切れ、remove、roomが無い、protocolの不一致、で止まったroomでは、outboxを`blocked`として
  残し、つなぎ直しも送信もしない。利用者が「もう一度つなぐ」を押した場合も、前の操作は送らず、
  端末とserverの違いを「要確認」に示す。

2026-12-26に足した点（機能間の不整合の調査の1番、3番、6番。clientだけの変更で、Security Rulesと
serverの文書の形は、変えていない。設計5.1と11章）:

- 終わったroomの印がある間: 終了、期限切れ、remove、roomが無い、で止まったroomには、端末が、結び付けに
  終わった印を残す（設計11章）。その印がある結び付けでsessionを始めるときは、serverへ届くまで、端末の
  eventと、端末に保存した内容を比べない（端末の変更を、元へ戻さず、「要確認」にも出さない）。前の
  sessionのoutboxも、送らない。serverへ届いて、roomが続いていた場合は、その時点で、serverの内容と
  比べ、違いを「要確認」に示す（上の「もう一度つなぐ」と同じ）。終わっていた場合は、止まる。
- 参加し直した後: removeされた人が、同じ端末で、招待から参加し直したとき（5.2）、参加の書込が済んだ
  所で、clientは、そのroomのsessionを最初から始め直す（「もう一度つなぐ」と同じ処理）。前の操作は
  送らず、端末とserverの違いを「要確認」に示す。上の「serverへ再接続しても自動復帰せず」は、利用者が
  参加し直す操作をした場合には、当てはめない。
- 終わったroomの結び付けの解除: 終わった印がある結び付けのeventへ、別のroomを結び付けるとき
  （参加の後の取り込みと、roomの作成）は、clientが、先に、終わったroomの結び付けを、その端末から外す
  （上の「この端末の結び付けを外す」と同じで、room link、server replica、そのroomのoutboxを消す。
  serverには何も書かない）。

### 4.5 申し出（`sharing-fs-v3`）

2026-12-17決定。rulesは段1で実装した。clientは、段4で、この表の遷移の判定を実装した
（`domain/handoffs.ts`。画面は、段6から段9で作った）。文書は3.13、手順は5.11。

`status`の意味: `open`（申し出中）、`accepted`（成立）、`declined`（断った）、`cancelled`（取り消した）、
`done`（受け取った側が、用を済ませた）。

| 遷移                           | できる人                                                                 |
| ------------------------------ | ------------------------------------------------------------------------ |
| 作成、終わった申し出の開き直し | `give`は渡す側、`take`は受け取る側（どちらも、active memberの本人）      |
| `open` → `cancelled`           | 申し出た本人（`createdByUid`）                                           |
| `open` → `accepted`            | `give`は受け取る側（「誰でも」のときは、最初に受けた人）。`take`は渡す側 |
| `open` → `declined`            | `accepted`にできる人と同じ（「誰でも」の申し出は、断れない）             |
| `accepted` → `done`            | 受け取った側                                                             |
| 削除                           | 渡す側、受け取る側、host（退出、remove、終了の後始末）                   |

- 「終わった申し出」は、`declined`、`cancelled`、`done`の申し出である。開き直しは、同じ文書を、
  `rowVersion + 1`で`open`へ戻す更新で、`kind`、`takerUid`、`createdByUid`、`dayKey`を新しい申し出の
  ものに改め、`createdAt`をserver時刻に改め、`respondedByUid`をnullにする。`accepted`の申し出は、
  開き直せない（`SHR-DEC-060`、`SHR-DEC-062`。3.13）。
- `accepted`と`declined`では、`respondedByUid`が本人であること。
- 上の表に無い遷移（`accepted`から`open`へ、`done`からの遷移で開き直し以外のもの、など）は、通らない。
- 相手を1人選んだ`give`を、選ばれていない人が受けること、`take`を、渡す側でない人が受けること、
  2回目の受諾、終わった申し出への応答は、通らない。
- 渡す側の実行列から外す、受け取る側の実行列へ入れる、という端末の動きは、`status`ではなく、端末が
  持つ「反映済みの記録」で管理する（5.11）。serverは、どちらの端末が反映したかを持たない。

### 4.6 中断の印と、引き継ぎの記録（`sharing-fs-v4`）

2026-12-23決定。文書は3.13、3.14、手順は5.12。

中断の印は、「ある」（文書があり、`clearedByUid`がnull）と、「無い」（文書が無い、または外してある）の
2つの状態を持つ。付けるのは、作成、または外した文書の付け直し。外すのは、`clearedByUid`と`clearedAt`を
書く更新である。どれも、active memberなら誰でもできる（3.14）。

申し出（3.13）の遷移に、次を加える。4.5の表の遷移は、変えない。下で「印がある」と書いたのは、
持ち主（`holderUid`）の、その申し出の日（`dayKey`）の中断の印が、上の意味で「ある」ことである。

| 遷移                                                               | できる人                                                                                                                               |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| 引き継ぎの記録の作成、終わった申し出を引き継ぎの記録として開き直す | 引き継ぐ本人（active member。`takerUid`）。印があるときだけ。`status`は`accepted`で作る                                                |
| `open`の`take` → `accepted`の`takeover`                            | その`take`を申し出た本人（`createdByUid`）。印があるときだけ（`SHR-DEC-198`）                                                          |
| `accepted`の`takeover` → `cancelled`（返す）                       | 引き継いだ人（`takerUid`）。印の有無によらない（`SHR-DEC-212`）                                                                        |
| `accepted`の`takeover` → `done`                                    | 引き継いだ人（4.5の「受け取った側」のまま）                                                                                            |
| `accepted`の`takeover`の`holderKept`を、falseからtrueへ            | 持ち主（`holderUid`）                                                                                                                  |
| `accepted` → `done`（どの`kind`でも）                              | 4.5の「受け取った側」に加えて、その受け取った人を持ち主とする、同じitemの、成立している引き継ぎの記録の、引き継いだ人（`SHR-DEC-189`） |

- 引き継ぎの記録の作成と開き直しでは、`kind`が`takeover`、`status`が`accepted`、`createdByUid`、
  `takerUid`、`respondedByUid`が本人、`createdAt`がserver時刻、`holderKept`がfalseであること。開き直せる
  のは、`declined`、`cancelled`、`done`の申し出である（`kind`は問わない）。
- `open`の`take`を引き継ぎの記録にする更新で変えられるのは、`kind`、`status`、`respondedByUid`、
  `rowVersion`、`updatedAt`だけである。`respondedByUid`は、本人にする。
- 返す更新で変えられるのは、`status`、`respondedByUid`（nullにする）、`rowVersion`、`updatedAt`だけで
  ある。返した記録は、終わった申し出なので、同じitemを、ほかの人（返した本人を含む）が、もう一度
  引き継げる。
- `holderKept`の更新で変えられるのは、`holderKept`、`rowVersion`、`updatedAt`だけである。trueからfalseへは、
  戻せない。`done`と`cancelled`になった後も、値は残る（開き直しで、falseに戻る）。
- 最後の行の検査では、rulesが、`{受け取った人のuid}_{itemId}`の申し出の文書を読み、`kind`が`takeover`、
  `status`が`accepted`、`takerUid`が本人であることを見る。受け取った人は、4.5と同じく、`give`では
  `respondedByUid`、それ以外では`takerUid`である。参照する文書が、書込1件につき1つ増える。
- 成立している`take`を、後から`takeover`に変えること、`takeover`を`give`や`take`に変えること（開き直し
  以外で）、持ち主でも引き継いだ人でもない人が返すこと、印が無いときに引き継ぎの記録を作ることは、
  通らない。

## 5. 操作の手順

Cloud Functionsを使わないため、各操作はclientが行うFirestoreの書込（単一、batch、transaction）で
ある。1つの操作に含める書込と、rulesが検査する内容を定める。

### 5.1 room作成

1. batch: room文書（`initializing`）、hostのmember文書、`sharingUsers/{uid}`の更新。
2. itemを上限付きのbatchで登録する（1 batchは100件まで。6.3）。
3. serverからitem件数を取得し、local eventの件数と一致することを確認する。
4. 日ごとの設定（3.10）を書く。地図を1枚ずつ、目録と全partのbatchで書く（3.8、3.9。room文書の
   `mapIds`への追加を同じbatchに含める）。
5. 地図の目録を読み直し、枚数と`contentHash`が端末の地図と一致することを確認する。
6. room文書を`open`へ更新する（`itemCount`を確定）。
7. 招待文書を作成する。

- 途中で失敗した場合、roomは`initializing`のまま残り、参加できない。hostは再開または`closed`にできる。
- 件数、field、地図の完全性は、serverではなくhostのclientが確認する。
- 上限を超える地図がある場合は、手順1の前に検出して示す。hostは、その地図を除いて共有を始められる
  （`SHR-MAP-005`）。

M3の実装（2026-12-11）:

- 手順1、2、3、6、7を実装した。手順4と5（日ごとの設定と地図）は、M4bで足す。それまでのclientが
  作るroomは、`mapIds`が空で、日ごとの設定の文書を持たない。
- 手順1の前に、clientが`sharingConfig/runtime`（`createEnabled`と、受け付けるprotocol version）と、
  自分の`sharingUsers`（room数の上限）を読み、通らないと分かっている作成を始めない。
- 再開では、serverにあるitemを読む。端末のeventにないitemがある場合と、共有fieldの内容が端末の
  eventと違うitemがある場合は、止める（hostは、そのroomを終了して作り直す）。それ以外の場合は、
  足りないitemだけを登録し、件数が一致してから`open`にする。
- `itemCount`は、手順3で数えた値を、手順6で書く。

M4bの実装（2026-12-14）:

- 手順4と5を実装した。手順4は、日ごとの設定を先に書き、その後に地図を1枚ずつ書く。手順5は、目録を
  読み直し、枚数、名前、`contentHash`、`partCount`が、送ったものと一致することを確かめる。一致しない
  場合は`open`にしない。
- 配布する地図は、日が使っている地図を先に、残りを名前の順に、6枚までとする。名前が40文字を超える
  地図、hallが3.8の範囲に収まらない地図、圧縮後の大きさが上限を超える地図、7枚目以降の地図は配布
  しない。作成の画面に、配布する地図と、配布しない地図とその理由を、作成の前に示す。
- 再開では、serverの目録を読み、足りない地図と、内容やhallが違う地図だけを書き、端末に無い地図の
  目録を削除する。日ごとの設定は、無ければ作り、違えば次の`rowVersion`で書く。日ごとの設定の文書が
  読めない形の場合は、止める（`protocol_mismatch`）。

### 5.2 招待と参加

- preview: clientは招待URLから取り出したinvite IDで`sharingInvites/{inviteId}`を`get`する。存在しない、
  期限切れ、を区別する。
- join（batch）: `joinProofs/{uid}`の作成、room文書の`memberUids`への追加、member文書の作成、
  `sharingUsers/{uid}`の更新。参加前の利用者はroom文書を読めないため、`memberUids`への追加は、
  配列へ要素を足す操作（現在値を読まずに書ける）で行う。
- rulesは、join proofの`inviteId`が同じroomの有効な招待であること、roomが`open`で期限内であること、
  `acceptingMembers`、`memberUids`の長さが`maxMembers`以下であること、`joinEnabled`を検査する。
- 失効: hostが招待文書を削除する。再発行: 削除と新規作成。
  - 新しい招待の作成が、理由の分からない拒否（`not_authorized`）で終わったときは、clientは、room文書を
    読み直し、まだ招待を作れる状態（自分がhostで、`open`で、期限内）なら、同じ招待を1回だけ送り
    直す（M6。2026-12-15、利用者の決定）。招待を作るrulesはroom文書を読むので、参加の書込と同時に
    なると、その読取が失敗して、拒否として返ることがあるためである（emulatorでの観察。検証計画8.4）。
    roomが終了または期限切れになっていたときは、その理由を返す。2回目も拒否されたときは、拒否を
    そのまま返す。rulesは変えていない。
- 同時のjoinで上限を超えないことは、room文書の更新の競合（後着の再試行時に長さの検査で拒否）で守る。

M3の実装（2026-12-11）:

- 招待URLの形は`<origin>/#join=<inviteId>`である。`inviteId`は、24 byteの乱数を、URLで使える
  文字の32文字で表したものとする。
- joinの書込の前に、clientは、招待文書の有無と期限、`sharingConfig/runtime`の`joinEnabled`と
  protocol version、自分の`sharingUsers`（room数の上限）を確かめ、通らないと分かっている参加を
  始めない。
- joinの書込を断られたとき、clientは、招待文書の有無、招待の期限、`joinEnabled`とprotocol versionの
  順で読み直して原因を判定する。どれにも当たらない場合は`room_full`とする。参加前の利用者は
  room文書を読めないので、満員、hostによる受付停止（`acceptingMembers`）、roomの状態が`open`で
  ないことは区別できない（8章の`room_full`の判定方法のとおり、推定である）。
- 既に参加しているaccountは、joinの書込をせず、roomの内容の取得へ進む。参加済みかどうかは、自分の
  `sharingUsers`の一覧にroomがあり、かつ、room文書を読めて、その`memberUids`に自分がいることで
  判定する（2026-12-15に変えた。それまでは、一覧だけで判定していた）。一覧にroomがあっても、room文書を
  読めない（`not_authorized`）、または`memberUids`に自分がいない場合は、参加していないものとして、
  通常の参加へ進む（hostに外された人が、参加し直す場合。5.7）。このとき、一覧にroomを重ねて
  足さず、room数の上限にも数えない。room文書の読取が、ほかの理由（通信の失敗など）で失敗した場合は、
  その失敗を返す。
  - 参加し直した端末に、そのroomの結び付けが残っている場合は、参加が済んだ所で、同期を始め直す
    （2026-12-26。4.4の「2026-12-26に足した点」）。joinの書込とrulesは、変えていない。
- memberの色（`color`）は、uidから決めた候補で参加する。参加の後にmemberの一覧を読み、他のmemberと
  重なっていれば、空いている色へ書き換える。書き換えに失敗しても、参加は成立したままとする。

### 5.3 読取と同期

- room文書とmembers: listenerで監視する。
- items: 初回は全件を取得してserver replicaへ保存する。以後は`updatedAt`が、replicaに確定済みの
  最大値より後のitemだけをlistenerで監視する。削除はtombstone（`deleted == true`）として届く。
- 同じitemは重複して届きうる。`rowVersion`で重複を捨てる。
- replicaへ反映するのは、serverから届いたsnapshotだけとする（cache由来を除く）。
- 利用者の操作（再読込）と、listenerを付けた後の最初のsnapshotで、serverの集計
  （tombstoneを含む全itemの件数と、`rowVersion`の合計）を1回読み、replicaの同じ値と照合する。
  合わない場合は全件を取り直す。
- listenerが切れている間は、利用者操作時の取得で収束できるようにする。

M4で、受信の起点を次のとおり決めた（2026-12-12）。当初の案は「最大値以上」と「件数の照合」だった。
この変更を、利用者が承認した（2026-12-13）。

- 起点は「最大値より後」（`>`）とする。roomの作成では、同じ書込に入ったitemが同じ`updatedAt`を持つ
  （最後の書込の最大100件）。「以上」にすると、listenerを付けるたびに、その100件がもう一度届く
  （1日の読取の無料枠を使う）。「より後」なら、変更のないroomでは、付け直しても1件も届かない。
- 「より後」で取りこぼしうるのは、replicaに確定済みの最大値と同じ時刻に書かれ、まだreplicaにない
  itemである。listenerが保存できる最大値は、serverがそのsnapshotを作った時点で確定済みの書込の
  時刻なので、通常は起きない。起きた場合に備えて、上の集計の照合で検出する。
- 照合の値を、件数だけから、件数と`rowVersion`の合計へ変えた。件数は、追加の取りこぼししか検出
  できない（更新と削除では件数が変わらない。削除はtombstoneとして残る）。`rowVersion`は書込の
  たびに1増えるので、合計は、どの書込の取りこぼしでも変わる。Firestoreの料金の説明では、
  集計の読取は、対象の1,000件までを1回の読取として数える。roomの上限は600件なので、1回の照合は
  1読取になる見込みである（削除の跡の文書も数に入る。跡を合わせて1,000件を超えたroomでは、2読取に
  なる）。実際の読取数は、まだ測っていない（M6で、test用projectの使用量で確かめる）。
  emulatorでの測定（運用計画8.6）は、1回の照合を1読取として数えた。
- 時刻は、serverの値（秒とnanosecond）をそのまま保存して比べる。millisecondへ丸めると、
  丸めた時刻より後で元の時刻より前の書込を取りこぼす。
- 「初回の全件の取得」は、roomを端末のeventへ結び付けるときの読取である（2026-12-14決定。
  実行計画9.5）。
  - 参加した端末と、別の端末でroomを取り直す端末は、取り込みの画面で全itemを1回読む。その結果を、
    tombstoneを含めて、`rowVersion`、serverの時刻（`updatedAt`）、購入の記録を最後に変えたmemberと
    一緒に、replicaへ保存する。その端末の最初の同期は、保存した時刻の最大値より後のitemだけを
    listenerで受け取り、集計の照合を1回行う。全itemを読み直さない。tombstoneも保存するのは、照合の
    値（件数と`rowVersion`の合計）がtombstoneを含むためである。
  - roomを作ったhostの端末は、登録した内容からreplicaを作り、serverからは読まない。このreplicaは
    serverの時刻を持たないので、その端末で最初に同期を始めたときのlistenerは、起点を持たず、全itemを
    受け取る（1 roomにつき1回、itemの件数ぶんの読取）。2回目からは、上の「最大値より後」になる。
    hostの分は、そのままにする。読まずに時刻を得る方法が無く、起点をitemの時刻の最大値以外から取ると、
    上の規則を変えることになるためである。
  - 当初の実装は、参加で保存するreplicaにもserverの時刻を入れていなかった。参加した端末の最初の
    同期でも、listenerが全itemを受け取っていた。
- roomの画面（状態、期限、参加者、招待）は、room文書とmemberの一覧を読み、itemを読まない
  （2026-12-14決定）。itemを読むのは、取り込みの画面だけである。当初の実装は、roomの画面を開く
  たびに、全itemを読んでいた。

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
- M4までの実装（2026-12-14に照合）: transactionは、SDKに再試行させない（1回だけ試す）。1つの
  transactionの中に、競合または無効の操作が1件でもあれば、何も書かない。競合した操作は利用者へ
  示し、残りの操作は、次のtransactionで送り直す。
- 履歴（誰がいつ何を変えたかの追記記録）は、`sharing-fs-v2`でも持たない。item文書には最後の変更だけが
  残る。履歴を追加するかは、rulesの制約と無料枠を実測してから決める。

購入の記録に伴う保護設定の引き上げ（`sharing-fs-v2`。`SHR-DEV-003`、`SHR-DEC-039`）:

- アプリは、購入の記録のときに、保護設定が「保護なし」のitemを「削除のみ許可」へ上げる（共有して
  いないeventでも同じ。端末の条件は変えていない）。共有中は、この引き上げを、購入の記録と同じ書込に
  入れる（手順4で、`protectionLevel: "deletable"`も書く）。rulesが通す条件は、3.5にある。
- 引き上げだけで、購入の記録の4 fieldが変わらない書込は作らない。
- 保護設定の正本は、serverである。手順2（適用済み）、手順3の「同じ状態」、`conflict`で変更を
  取り下げた場合は、端末の保護設定を、serverの値に合わせる。
- 「同じ状態」の判定（`SHR-SYNC-012`）と、競合の判定には、保護設定を含めない。保護設定だけが違う
  ことを、要確認にしない。
- hostではないmemberの端末で、`url`、`protectionLevel`（上の引き上げを除く）、`source`、
  `sheetIdentityFingerprint`がserverの値と違っている場合は、serverの値へ戻す（確認は出さない）。
  既にあるeventへ結び付けた直後も同じである（`SHR-DEV-002`）。hostの端末では、手で変えた値を、5.5の
  変更として送る。hostの端末が、既にあるeventへ結び付けたときに違っていた場合は、商品内容の違いと
  同じく、要確認として利用者に確かめる（自動では送らない）。

### 5.5 商品内容の更新（host。`sharing-fs-v3`では、追加した人も）

5.4と同じ手順で、`lastOperationKind`を`content`（追加は`create`、削除は`delete`）にする。offlineでは
queueしない。

`url`、`protectionLevel`（手で変える場合）、`source`、`sheetIdentityFingerprint`の変更も、この更新で
送る（`sharing-fs-v2`）。表からの取り込みと「アイテム更新」が書く`source`と
`sheetIdentityFingerprint`も、同じである。

`sharing-fs-v2`までのrulesは、memberによるitemの作成を拒否する（上の手順は、hostだけのものである）。

memberによるitemの追加と、作成者による変更・削除（`sharing-fs-v3`。2026-12-17決定。rulesは段1で
実装した。clientは、段2で、画面を除く土台を実装した（下の「段2で確定した細部」）。
`SHR-ADD-001`〜`012`、`SHR-DEC-043`〜`048`。文書の制約は3.3、3.5）:

- 以前の「後の版の予定」に挙げていた4点は、次のとおり決まった。roomごとの許可の設定は、持たない
  （active memberは、常に追加できる。room文書は変えない）。itemの作成者のfieldは、`createdByUid`と
  する。作成者が直せる範囲は、自分が追加したitemの内容の変更と削除とする。`itemCount`を同じ書込で
  進める規則は、設けない（`itemCount`は、今までどおり、`open`にした時の値のままである。3.6の招待の
  `itemCount`も、開いた時の値のままになる）。
- memberの追加（1件）: transactionで、本人のmember文書とitem文書を読み、item文書を作成し
  （`lastOperationKind: "create"`、`createdByUid`は本人）、同じ書込で、member文書の`addedItemIds`へ
  そのitem IDを足す。1つのtransactionに入れる追加は、1件だけである。購入状態を付けて追加した場合
  （focus modeの追加など）は、作成の書込が、購入の記録も運ぶ（この点は、hostの追加と同じである）。
  購入の記録を変えた人の印は、memberの追加では、本人のuidとserver時刻を付ける。hostの追加では、
  今までどおり、付けない（どちらもnull。`SHR-DEC-068`）。
- やり直し: item文書が既にあり、`lastOperationId`が自分のoperation IDなら、適用済みとして終える
  （5.4の手順2と同じ）。member文書の一覧に、そのitem IDが既にあれば、足さない。
- 件数: 1人の50件は、rulesが守る（3.3）。clientは、自分のmember文書の一覧の長さから、通らないと
  分かっている追加を始めず、理由を示す。roomの合計の600件は、rulesでは守れない（集合の文書数を
  数えられない）。端末が、同期の持つ件数で確かめて断る（今のhostの端末と同じ検査）。2人が同時に
  追加して600件を超える場合があることは、防げない。
- 作成者による内容の変更と削除: 5.4と同じ手順で、`lastOperationKind`を`content`または`delete`に
  する。削除はtombstoneとして全員へ届く（`SHR-DATA-006`）。`addedItemIds`は変えない。
- offlineではqueueしない（hostと同じ。`SHR-OFF-001`、`SHR-ADD-007`）。つながっていない間の追加、変更、
  削除は、端末の「要確認」へ入れ、つながった後に利用者が確かめて送る。
- 追加が拒否された場合（51件目、memberでなくなっていた、など）は、今の拒否と同じく、端末のitemを
  消し、「要確認」（送れなかった変更）として示す。
- hostではないmemberの端末は、自分が追加したitem以外の商品内容の違い、まとめての追加、端末にだけ
  ある余分なitem（既にあるeventを結び付けた端末）を、今までどおり送らない（`SHR-ADD-011`）。
- `sharing-fs-v2`以前のclientは、追わない（protocol versionの不一致で止まる。8章の
  `protocol_mismatch`）。

段2で確定した細部（2026-12-17。client（`data/firebaseSharingApi.ts`の`commitItemOperations`と、
`data/sharingSync.ts`）のとおり）:

- 要求の形: memberの端末は、`create`を、ほかの操作と分けて、1回の要求に1件だけ入れて、先に送る。
  同じ保存に入った購入の記録の変更は、次の要求で送る。memberの要求に`create`が2件以上ある場合、
  clientは、書かずに`invalid_request`で断る。
- transaction: `create`を含むmemberの要求は、本人のmember文書と、対象のitem文書を読む。
  member文書が無ければ、`not_authorized`で終える。itemを作る書込と同じtransactionで、member文書の
  `addedItemIds`の末尾へitem IDを足し、`lastSeenAt`をserver時刻で書く。
- 書かずに`invalid`と答える場合: 一覧が既に50件である。一覧に、そのitem IDが既にあり、item文書が
  無い（rulesが、同じIDを2回足す書込を通さないため）。端末は、今の拒否と同じ扱いをする（端末の
  itemを消し、「要確認」の種類`failed`として示す）。
- やり直し: item文書が既にあり、`lastOperationId`が自分のoperation IDなら、何も書かずに、適用済み
  （`confirmed`）と答える。このとき、member文書の一覧は、最初の書込で足されている（itemの作成と
  同じ書込のため）。item文書が既にあり、別の操作のものなら、今までどおり`conflict`と答える。
- 購入状態を付けた追加: memberの作成では、購入の記録が初期値（未購入）と違う場合に、
  `purchaseUpdatedByUid`に本人のuid、`purchaseUpdatedAt`にserver時刻を書く。初期値のままなら、
  どちらもnullである。hostの作成は、今までどおり、どちらもnullで書く（2026-12-17に、利用者が、
  このままとすると決めた。`SHR-DEC-068`）。
- 件数: 端末は、自分の50件を、自分のmember文書の一覧の件数に、一覧にまだ無いitem（serverが
  `createdByUid`を自分と答えたもの（削除済みを含む）、この端末が送る途中の追加、保存の前の検査が
  通して、まだserverが答えていない追加）を足して数える。数えるのは、保存の前の検査が追加を通す
  ときである（下の「段2の続きで確定した細部」）。50件、またはroomの600件に達しているときは、
  保存を断る。検査を通った後で、送る前に、端末が上限に達したことを知った場合は、送らず、
  「要確認」（種類`unshareable`）へ入れる（端末のitemは残る。`SHR-DEC-069`）。
- 送らない変更: 保存の前の検査が「memberの追加」として通していない新しいitem（1回の保存で2件以上の
  追加、検査を通らない保存によるもの）、`source`が`app`でない追加、他人のitemの内容の変更と削除、
  自分のitemの`source`と`sheetIdentityFingerprint`の変更。どれも、serverの内容へ戻す。
- hostの要求は、今までと同じである（1回の要求に、複数の`create`を入れられる。member文書を読まない）。

段2の続きで確定した細部（2026-12-17。`SHR-DEC-066`、`067`。clientだけの決まりで、rulesと文書の形は
変えていない）:

- 1件ずつの追加と、まとめての追加の見分け（`SHR-DEC-067`）: 見分けるのは、保存の前の検査
  （`EventEditGuardPort.itemAdditionsBlockedReason`。実装は`bridge/sharingBridge.ts`）である。
  memberの端末で、1回の保存が増やすitemが1件で、`source`が`app`のとき、検査は、そのitemのIDを、
  同期（`SharingSync.admitMemberAdd`）へ渡す。同期は、roomが受け取れる状態か（50件、600件、roomが
  止まっていないか）を、その場で確かめ、受け取れるなら、IDを「送る前の追加」として覚えて、通す。
  受け取れないなら、理由を返し、検査は保存を断る。1回の保存が2件以上を増やすときは、検査が
  「まとめての追加」として断り、同期へは渡さない。
- 同期は、保存してあるitemを見て、roomに無い新しいitemを見つけたとき、「送る前の追加」として
  覚えているIDのものだけを、`create`として送る。続けて覚えたものが、1回で見つかっても、1件ずつ
  順に、1回の要求に1件を入れて送る（rulesは、1回の書込で、一覧へ1件だけ足せる）。覚えていない
  新しいitem（検査を通らない保存によるもの。file等の復元、検査を回った書込）は、1件でも送らず、
  端末から消して、お知らせを出す。同期は、前回見たときからの件数では、見分けない（段2の最初の
  実装は、1回見たときの新しいitemが1件かどうかで見分けていて、1件ずつの追加が続けて2回入ると、
  2件とも戻していた）。
- 同じ保存について、検査が2回以上聞いても（保存の計画のやり直し）、同じIDは1件として数える。
  検査を通ったのに保存されなかったIDは、60秒の後に、覚えから外す（その間は、50件と600件に数える）。
- 端末の控え（`SHR-DEC-066`）: 「送る前の追加」のIDの一覧を、共有専用databaseの
  `sharingRoomState`に、roomごとに1件、控える（key `memberAdds/{roomId}`。room IDは`/`を
  含まないので、ほかの記録と重ならない。記録は、accountのuidを持ち、別のaccountの記録は使わない。
  databaseのversionは変えない）。同期は、始まるときに控えを読む。控えにあるitemは、tabを開き直した
  後も、自分の追加として扱う（内容を直せる。50件と600件に数える）。
- 開き直した後の送り方: 控えにあり、serverにまだ無いitemは、自動では送らない。前のsessionの変更と
  同じく、「要確認」（種類`held`）に出し、利用者が「送り直す」を選ぶと、`create`として送る
  （4.3、`SHR-ADD-007`と同じ扱い）。serverが既に受け取っていた場合（答えが届く前にtabが閉じた）は、
  serverの内容と一致するので、何も出さない。控えに無い余分なitem（既にあるeventをroomへ結び付けた
  端末のitem。`SHR-ADD-011`）は、今までどおり、「送り直す」を選べない。
- 控えから外すとき: serverが、そのitemについて答えたとき（受け取った、拒否した）。serverから、
  そのitemの文書が届いたとき。itemが端末のeventから無くなったとき。roomを端末から外したとき
  （控えの記録ごと消す）。
- outboxは、購入の記録だけのままである（4.3）。追加は、outboxへ入れない。

itemを持っている人による、内容の変更（`sharing-fs-v4`。2026-12-24決定。`SHR-DEC-262`、`264`〜`268`。
文書の制約は3.5。client（`data/sharingSync.ts`、`data/firebaseSharingApi.ts`）のとおり）:

- 「持っている」の判定は、2つある。端末の判定（画面、保存の前の検査、送る変更を作るとき）は、
  「受託アイテム」と同じである。自分が受け取った`accepted`の記録があり、用を済ませていない
  （`RoomHandoffView.entrusted`にあり、`leaving`に無い。`SHR-DEC-267`）。送るときの判定は、serverが
  `accepted`として持つ記録である（`acceptedByItem`）。端末のほうが、厳しい。
- 送る変更を作るとき: hostでも作成者でもないmemberの端末は、持っているitemの内容の違いを、`content`と
  して送る。参加日、保護設定（購入の記録に伴う、自動の引き上げを除く）、取り込み元を変える違いと、
  削除は、今までどおり、送らずに、serverの内容へ戻す（お知らせを出す）。URLだけの違いも、持っている
  itemでは、送る（持っていないitemでは、今までどおり、何も言わずに戻す。`SHR-DEV-002`）。
- 同じ保存で、内容を変え、用を済ませる購入状態（購入済、売切、欠席）にした場合は、内容の変更も送る
  （持っているかどうかを、その保存の購入の記録を数える前に見る）。
- 送るとき: `content`の操作へ、`heldFromUid`（そのitemの、自分が受け取った`accepted`の記録の
  `holderUid`）を付ける。送るたびに、付け直す（送り直しの間に記録が変わっていれば、付けない）。hostと
  作成者の操作には、付けない。clientは、付いていれば、itemの文書の`heldFromUid`へ書く。
- 1回の要求に入れる、持っている人の`content`は、10件までとする（rulesが、1件ごとに記録を1つ読むため。
  6.3）。残りは、次の要求で送る。
- 書込が断られたとき（記録が先に`done`になった、返された、消えた、など）は、今の拒否と同じである
  （serverの内容へ戻し、「要確認」の種類`failed`として示す）。同じ保存の購入の記録と、記録を`done`に
  する書込が先に届いた場合に、起こりうる（設計20.13）。
- offlineではqueueしない（hostと同じ。`SHR-OFF-001`）。

### 5.6 memberの最終確認時刻

- 各memberは、画面を開いている間だけ、自分のmember文書の`lastSeenAt`を2分ごとに更新する
  （`SHR-DEC-018`）。購入の記録の同期はこの間隔とは関係なく、変更のたびにlistenerで届く。
- 接続の目安は、`lastSeenAt`からclientが導く。接続断をserverが検出する仕組みはない。

### 5.7 lifecycle

- 退出（host以外）: batchで`memberUids`から自分を削除、member文書とjoin proofを削除、
  `sharingUsers/{uid}`を更新。
- remove（host）: batchで`memberUids`から対象を削除、対象のmember文書とjoin proofを削除。対象の
  `sharingUsers`は本人が次回に整理する。
- 終了（host）: 招待を削除してから、room文書を`closed`へ更新する（終わりかけのroomへ参加できない
  ようにするため。2026-12-14決定）。その後、items、地図（目録とpart）、日ごとの設定、
  全memberのroute、members、join proofsを順に削除し、自分の`sharingUsers`を更新する。削除は途中で
  止まっても再開できる。room文書は`closed`のまま残す（memberが終了を表示できるようにするため）。
- 期限切れ: rulesが`expiresAt`以降のitem、member、地図、日ごとの設定、routeへのread、writeを拒否する
  （hostによる後始末のreadとdeleteを除く）。clientは終了導線を表示する。
  rulesは、このほかに、memberによる自分のrouteの削除（roomの状態を問わない。3.11）と、memberの退出
  （`memberUids`からの削除と、自分のmember文書の削除）を、期限切れの後も通す（2026-12-14に照合）。
- M4までの実装（2026-12-14に照合）: 終了で削除するのは、招待、item、memberである（地図とrouteは
  M4bで加えた）。
- 退出とremoveでは、対象memberのrouteを同じbatchで削除する。
- M4bの実装（2026-12-14）: 退出では、自分のroute文書を一覧で読み、退出のbatchの中で削除する。
  終了では、itemの後に、地図（目録とpart）、日ごとの設定、全memberのrouteを削除してから、memberを
  削除する。
- M5の実装（2026-12-14。実行計画9.3のNo. 8）: removeは、hostが、room文書を読み（自分がhostで、
  対象が`memberUids`にいることを確かめる）、対象memberのroute文書を一覧で読んでから、1つの書込で、
  `memberUids`から対象を削除し、対象のroute文書、member文書、join proofを削除する。対象がもう
  memberでなければ、何も書かずに成功とする。host自身を対象にした場合は、`host_must_close_room`で
  断る。対象の端末は、room文書を読めなくなり、`member_inactive`で止まる。rulesは変えていない
  （hostによるこれらの削除は、M2とM4bのrulesが通す。roomの状態と権限は、rulesが書込のときに確かめる）。
- 外された人の`sharingUsers`の整理（2026-12-15。M6の端末での確認で見つかった不具合の修正）:
  外された人の一覧には、roomが残る。roomの画面は、room文書を`member_inactive`で読めなかったとき、
  「一覧から外す」を出す。押すと、自分の`sharingUsers`からroomを外し、この端末の結び付けを消す
  （room、member文書、routeには、何も書かない）。それまでは、この操作は、room文書を読めたときにしか
  出ず、外された人は、一覧を直すことも、招待で参加し直すこともできなかった。一覧を直さないまま
  招待を開いた場合は、5.2のとおり、通常の参加へ進む。rulesは変えていない（一覧からの削除は、自分が
  `memberUids`にいないroomについて、参加は、一覧にroomが残っていても、今のrulesが通す）。
- M5の実装（招待の停止。実行計画9.3のNo. 7）: hostが、自分が作った招待の一覧を読み、そのroomの
  招待文書を削除する（招待はroomに1つ。作り直すときと同じ処理で、新しい招待を作らないだけである）。
  room文書は変えない。止めた後に参加を受け付けるには、招待を作り直す（5.2）。
- 終了の削除が途中で止まった場合は、hostが終了をもう一度行うと、残りを削除する（M4bまでの実装の
  とおり。M5で、止まる場所ごとの試験を足した）。
- `sharing-fs-v2`: 終了では、日ごとの設定の後に、hostだけの文書（3.12）も削除する。文書が無い
  roomでは、何もしない。
- `sharing-fs-v3`（2026-12-17決定。rulesは段1で実装した。clientは、2026-12-19の段10で実装した。
  `SHR-HAND-016`）: 退出、remove、終了の削除に、申し出（3.13）を足す。
  - 退出: 自分が当事者（`holderUid`、`takerUid`、`respondedByUid`のどれかが自分）の申し出を一覧で読み、
    退出の書込の中で削除する。
  - remove: hostが、対象のmemberが当事者の申し出を一覧で読み、removeの書込の中で削除する。
  - 終了: hostの後始末で、roomの申し出を全部削除する（memberの削除より前に行う）。
  - 退出とremoveで消し残った申し出は、当事者がactive memberでない申し出として、端末が無視する。
    そのうち、`open`と`accepted`の申し出（同じholderとitemの、新しい申し出の妨げになる）は、roomに
    残った当事者の端末が、その状態が10秒続いた後に、文書を消す（`SHR-DEC-092`。2026-12-18。退出と
    removeの書込に、申し出の削除を足す前（段10の前）は、退出、removeのたびに、これが働いた。段10の
    後は、消し残りの後始末である）。
    対象のitemが削除された申し出は、削除を見つけた当事者の端末が、文書を消す（5.11）。
  - 段10で確定した細部（2026-12-19。`data/roomService.ts`。rulesは、変えていない）:
    - 当事者は、rulesの`party`と同じく、`holderUid`、`takerUid`、`respondedByUid`のどれかがその人で
      ある申し出とする。「誰でも」の申し出を受けた人は、`takerUid`に書かれない（`SHR-DEC-062`）ので、
      `respondedByUid`で見る。状態（`open`、`accepted`、`declined`、`cancelled`、`done`）は、問わない。
    - 退出: 自分のrouteの一覧の後に、roomの申し出を一覧で読み、自分が当事者のものを、退出の書込に
      入れる。1つの書込に入れる申し出は、100件までとする（`MEMBER_HANDOFF_WRITE_SIZE`）。それを超える
      分は、退出の書込の前に、別の書込（100件ずつ）で消す。
    - rulesは、memberによる削除を、文書があって、その人が当事者のときだけ通す。一覧で読んだ後、退出の
      書込の前に、申し出が消えていた場合（相手の端末かhostが消した）は、退出の書込の全体が、
      `not_authorized`で断られる。そのときは、申し出を一覧で読み直して、1回だけ、退出をやり直す。
      2回目も断られたとき、申し出を1件も入れていなかったとき、ほかのerrorのときは、やり直さずに、
      errorを返す（退出していない）。
    - 申し出の一覧を読めなかったとき（期限切れのroomなど。`not_authorized`）は、申し出を入れずに
      退出する（routeの一覧と同じ扱い。残った申し出は、上の「消し残り」になる）。ほかのerrorは、
      そのまま返し、退出しない。
    - remove: hostが、対象のrouteの一覧の後に、roomの申し出を一覧で読み、対象が当事者のものを、
      removeの書込に入れる（100件を超える分は、先に消す）。hostによる削除は、文書が無くても通るので、
      やり直しは無い。
    - 終了: 全memberのrouteの後、memberの削除の前に、roomの申し出を一覧で読み、100件ずつ
      （`ROOM_SETTINGS.itemBatchSize`）消す。途中で止まった場合は、終了をもう一度行うと、残りを消す。
    - 当事者が1人も残っていない申し出（状態を問わない）は、hostの端末が、その状態が10秒続いた後に、
      文書を消す（退出した2人の間の申し出が、片方の退出で消し残った場合など）。
    - 残った人へのお知らせ（`SHR-DEC-131`）は、端末が、memberの一覧と、申し出の一覧の変化から作る。
      serverの文書は、増えない。
  - member文書の`addedItemIds`は、member文書と一緒に消える。memberが追加したitemは、退出と
    removeでは消さない（`SHR-ADD-010`）。終了では、ほかのitemと一緒に消える。

### 5.8 地図、hall、日ごとの設定の更新（hostだけ）

- 地図の本体の入れ替え（block定義の変更、地図の再取り込み）: 目録の`contentVersion`と`rowVersion`を
  1進め、目録と全partを1つのbatchで書く。blockを1つ変えただけでも、本体全体を送り直す。送信は、
  編集が落ち着いてから行う（続けて行った変更はまとめる）。
- hallだけの変更: 目録の`halls`と`rowVersion`だけを書く。partは書かない。
- 日ごとの設定の変更: 3.10の文書を`rowVersion + 1`で書く。
- 地図の追加と削除: 目録、part、room文書の`mapIds`を同じbatchで書く。
- offlineではqueueしない。onlineのときだけ行う。送れなかった変更は、hostの端末に「未送信」として
  示し、onlineになったときに最後の状態を送る。
- memberは、目録と日ごとの設定をlistenerで監視する。目録の`contentVersion`が進んだら、partを取得し、
  検査してから反映する。`halls`だけが変わった場合は、partを取得しない。

M4bの実装（2026-12-14）:

- hostの端末は、保存が終わるたびに、地図、hall定義、日ごとの設定、品目が前の保存と違うかを見て、
  違えば3秒待ってから（その間に次の変更があれば、そこからまた3秒）、serverの目録と日ごとの設定を
  端末の内容と比べ、違うものだけを書く。比べるのは内容（地図は`contentHash`、hallと日ごとの設定は
  値）なので、同じ内容を書き直さない。
- hostの端末に無くなった地図は、目録とpartを削除し、`mapIds`から外す。memberの端末は、受け取った
  地図を消さない（roomの地図でなくなるだけである）。
- memberの端末は、端末の地図のhashが目録の`contentHash`と同じなら、partを取得しない。検査に
  通らなかった本体（壊れている、大きすぎる、形式が違う）は、同じ版をもう一度取得しない（利用者が
  「サーバーと照合する」を選ぶと、取得し直す）。partの版が目録と合わない場合は、hostが書いている
  途中とみなして記録せず、次の目録で取り直す。
- memberの端末の地図、hall定義が、入口を通らない経路で変わった場合（復元など）は、3秒待ってから、
  hostの内容へ戻す。
- 書込が拒否された場合と失敗した場合は、「未送信」を示し、5秒から始めて60秒まで間隔を広げて
  やり直す。拒否が3回続いたら止め、「サーバーと照合する」を待つ。

hostの別の端末がroomを取り込んだとき（2026-12-17。`sharing-fs-v2`と同じ変更で直した不具合）:

- roomを取り込んだhostの端末は、最初の受け取り（目録と日ごとの設定を読み、端末へ反映する）が済むまで、
  地図、hall定義、日ごとの設定を送らない。地図の削除と`mapIds`の変更も行わない。済んだことは、
  共有専用databaseに記録する（`sharingMapState`の印）。roomを作った端末は、作成のときに記録する。
- それまでは、取り込んだ端末に地図が無いことを「hostが地図を消した」と読み、上の「hostの端末に
  無くなった地図は、削除する」の規則で、roomの地図を全部消していた。
- 最初の受け取りが済む前にhostがその端末で行った地図、hall、日ごとの設定の変更は、「未送信」として
  示す。受け取りで、serverの内容に置き換わる。
- hostの端末が2つあるとき、地図と日ごとの設定は、後から書いた方が残る（`rowVersion`の不一致で
  拒否された側は、読み直して、端末の内容を送り直す）。2つを同時に使うことは、想定する使い方に
  含めない。

hostが2つの端末を順番に使うとき（2026-12-25。利用者の決定。clientだけの変更で、Security Rulesと
serverの文書の形は変えない）:

- 直した不具合: hostの端末は、最初の受け取りのほかは、地図、hall定義、日ごとの設定を受け取らない。
  そのため、別の端末がroomを書き換えた後で、古い内容を持つ端末を開くと、その端末は、何も変えて
  いなくても、端末の内容でroomを書き戻していた（端末に無い地図の削除を含む）。
- hostの端末は、serverの内容と端末の内容が合った時点（送信が終わったとき）の、serverの版を、
  共有専用databaseに記録する（`sharingMapState`の、`mapId`が`__server__`の記録。目録ごとの
  `mapId`と`rowVersion`、日ごとの設定の`rowVersion`を、1つの文字列にしたもの）。
- hostの端末は、roomがつながるたび（開いたとき、通信が戻ったとき、「サーバーと照合する」を選んだ
  とき）の最初の送信の前に、目録と日ごとの設定を読み直し、次の3つがそろえば、送らずに利用者へ
  尋ねる。
  1. serverに、目録または日ごとの設定がある。
  2. serverの版が、端末の記録と違う（記録が無い端末を含む）。
  3. 送ると、serverの内容が変わる（端末に無い地図がある。地図の本体、hall、日ごとの設定の
     どれかが違う）。
- 尋ねている間は、地図、hall定義、日ごとの設定を送らない。地図の削除も行わない。その端末での変更は
  「未送信」のままになる。購入の記録とrouteの同期は続く。
- 「ルームの内容を受け取る」を選ぶと、最初の受け取りと同じ処理で、serverの内容を端末へ反映し、
  その後は通常の送信へ進む（端末にだけある地図は残り、roomへ送る）。受け取れない地図があった
  場合は、何も送らず、もう一度尋ねる。
- 「この端末の内容で書き換える」を選ぶと、今までと同じく、端末の内容でserverを書く（端末に無い
  地図は、roomから消える）。
- 端末が1つだけのhostには、尋ねない（serverの版が、その端末の記録と同じなので、つながって
  いない間の変更は、そのまま送る）。記録が無い端末（この変更より前から使っている端末）は、
  内容が違うときに、1回尋ねることがある。
- 自動では受け取らない（どちらの端末の内容を残すかは、利用者が選ぶ）。2つを同時に使うことは、
  引き続き、想定する使い方に含めない（つながったままの端末は、通信が戻るまで、別の端末の書き込みに
  気づかない）。

### 5.9 routeの送信と閲覧

- 送信: 自分の実行列、hallの順番、hallごとの訪問順のどれかが端末で確定したら、対象の日のroute文書を
  `rowVersion + 1`で書く。続けて行った変更はまとめ、最後の状態だけを送る（間隔は`SHR-DEC-031`）。
- 書込が拒否された場合（`rowVersion`の不一致）は、自分のroute文書を読み直し、最後の状態を送り直す。
  書けるのは本人だけなので、起こるのは、同じaccountの別の端末が先に書いた場合である。この場合は、
  後から送った端末の状態が残る。
- offline、logout中、送受信を別のtabが担当している間は送らない。再開したときに、最後の状態を送る。
- 閲覧: 利用者が他のmemberを選んだら、そのmemberのroute文書を監視する。選択をやめたら監視を止める。
- 受け取ったrouteは、端末の実行列へ書き込まない。表示のためだけに使う。

M4bの実装（2026-12-14）:

- まとめる間隔は、最後の変更から3秒である（`SHR-DEC-031`の「数秒」）。日ごとに、最後に送った内容と
  `rowVersion`を共有専用databaseに持ち（`sharingRouteState`）、今の内容が同じなら送らない。
- 日が3.10の`days`に無い間は、その日のrouteを送らず、「未送信」として示す。hostの日ごとの設定が
  届いて、その日が入ったら送る。
- 監視は、memberのUIDの集合で指定する。集合に入ったmemberごとにlistenerを1本付け、外れたら外す
  （後の版の、全員の監視のため）。最初の版の画面が指定するのは、選んだ1人だけである。自分は監視
  しない。

自分のrouteを別の端末へ戻す（2026-12-17。`SHR-DEV-005`、`SHR-DEC-041`）:

- route文書の形とrulesは変えていない。変えたのは、clientが自分のroute文書を読む時と、送る前の
  決まりである。
- 端末は、日ごとに、「serverの自分のrouteと比べたことがある」かどうかを持つ（`sharingRouteState`に、
  その日の記録があること）。比べたことの無い日のrouteは、送らない。それまでは、取り込んだ端末の
  最初の送信が拒否され、読み直して、端末の内容（空の実行列を含む）でserverのrouteを上書きしていた。
- 比べるのは、地図の最初の受け取りが済んだ後である（hostの端末は5.8の記録、memberの端末は地図の
  受け取りの完了）。比べていない日が1つでもあれば、送る前に、自分のroute文書を一覧で1回読む
  （roomと端末ごとに1回。日が増えたときは、もう1回）。
- 日ごとの決まり（端末のrouteとserverのrouteを、`dayKey`、`itemIds`、`hallOrder`、`hallVisitLists`で
  比べる）:
  - serverにrouteが無い日: 比べた日として記録し（`rowVersion` 0）、端末の内容を今までどおり送る。
  - 同じ: 記録するだけで、何も書かない。
  - serverの`itemIds`が空: 端末の内容を送る。
  - 端末の実行列が空で、serverにitemがある: 確認なしで、serverのrouteを端末へ書く。
  - どちらにもitemがあり、違う: 利用者に尋ねる。答えるまで、その日のrouteを送らない。
- 尋ねるのは、その日を比べたことが無いとき（既にあるeventへ結び付けた直後が、これに当たる）と、
  利用者が「サーバーの回る順番を取り込む」を押したときである。比べたことのある日の違いは、通常の
  送信で扱う（端末の内容を送る。上の「拒否された場合」）。同じaccountの別の端末が後から送ったrouteは、
  利用者がbuttonを押したときだけ取り込む。（2026-12-25に、送ったことの無い日の扱いを変えた。下の
  「送ったことの無い日は、つながるたびに比べ直す」）
- 質問は、違う日ごとに答える（2026-12-25に改めた。利用者の指定。それまでは、違う日が複数あっても
  質問は1つで、答えは全部の日に効いた）。1つの日への答えは、ほかの日の実行列とrouteを変えない。
  答えていない日のrouteは、引き続き送らない。「サーバーの並びにする」は、その日のserverのrouteを
  端末へ書き、その`rowVersion`と内容を記録する。「この端末の並びのままにする」は、その日のserverの
  `rowVersion`だけを記録し、端末の内容を送る。答える前にappを閉じた場合、次の開始でもう一度読み、
  尋ね直す。
- 質問には、日ごとに、serverのrouteの`itemIds`の件数と、端末がその日に送るはずの`itemIds`の件数を
  添える。端末の件数は、質問が出ている間に実行列が変わると、次の送信の処理で更新する。
- 端末へ書くのは、その日の実行列と、その日に使っている地図（または地図なし）の文脈の`hallOrder`と
  `hallVisitLists`である。eventに無いitem ID、その日のものでないitem、端末のhall定義に無いhallは
  除く。日ごとのmode（編集／実行）は変えない。書いた後に、端末が並びを整えた結果がserverのものと
  違えば、次の版として送る。
- 端末への書き込みに失敗した場合は、記録を進めず、利用者に示す。その日のrouteは送らない。

送ったことの無い日は、つながるたびに比べ直す（2026-12-25。利用者の決定。`SHR-DEV-005`を正とする。
clientだけの変更で、route文書の形とrulesは変えない）:

- 直した不具合: 上の「serverにrouteが無い日: 比べた日として記録し…」のため、前もってroomを取り込んだ
  予備の端末は、その後に別の端末が送ったrouteを、比べなかった。実行列が空でも戻らず、その端末で
  実行列へ1件入れると、拒否の後の送り直しで、別の端末のrouteを確認なしで置き換えていた。
- 「送ったことの無い日」は、その日の記録が無い日と、記録が`rowVersion` 0で、送った内容が無い日である
  （serverにrouteが無いと分かった日。自分のrouteを送るか、serverのrouteを取り込むか、質問に答えると、
  この状態でなくなる）。
- 端末は、roomがつながるたび（開いたとき、通信が戻ったとき）の最初の送信の前に、送ったことの無い日が
  1つでもあれば、自分のroute文書を一覧で1回読み、上の「日ごとの決まり」で比べる。実行列が空で、
  serverにitemがあれば、確認なしで戻す。どちらにもitemがあり、違えば、尋ねる。
- その接続で比べ終わるまで、送ったことの無い日のrouteは、送らない（「未送信」として示す）。
- 一度でも送った日（または取り込んだ日）の扱いは、変えない。別の端末が後から送ったrouteは、利用者が
  buttonを押したときだけ取り込む。
- 2つの端末を同時につないだままにした場合は、変えていない（つながったままの端末は、別の端末が
  routeを送っても気づかず、次に送るときに、上の「拒否された場合」で、後から送った方が残る）。
- 読取の回数: 送ったことの無い日がある端末は、つながるたびに1回、自分のroute文書を一覧で読む
  （それまでは、roomと端末ごとに1回）。実際の読取数は、測っていない。

送った日も、つながるたびに、serverに残っているかを確かめる（2026-12-27。機能間の調査の6番。
clientだけの変更で、route文書の形とrulesは変えない）:

- 直した不具合: hostがmemberを外すと、serverはそのmemberのroute文書を消す。端末は、「送信済み」の
  記録（`sharingRouteState`の`rowVersion`と送った内容）を持ったままなので、同じ招待で参加し直した後、
  端末の内容が記録と同じである間は、何も送らなかった。serverにrouteが無いまま、表示は「同期済み」に
  なり、ほかのmemberの画面から、その人の実行列の印が消えていた。
- 端末は、roomがつながるたび（開いたとき、通信が戻ったとき）の最初の送信の前に、日が1つでもあれば、
  自分のroute文書を一覧で1回読む（それまでは、送ったことの無い日がある端末だけが読んでいた）。
- serverにrouteが無い日: その日の記録を、`rowVersion` 0・送った内容なしへ戻す（送ったことの無い日と
  同じ状態）。続く送信で、端末の内容を、最初の版として送る。
- serverにrouteがある、一度でも送った日の扱いは、変えない。読むだけで、取り込まず、尋ねず、送り直さ
  ない。別の端末が後から送ったrouteは、利用者がbuttonを押したときだけ取り込む。
- つながったままの間は、読み直さない（実行列を変えても、読取は増えない）。
- 読取の回数: どの端末も、つながるたびに1回、自分のroute文書を一覧で読む。実際の読取数は、
  測っていない。

実行列のitemの受け渡し（`SHR-DEC-032`。`sharing-fs-v2`には含めていない）: `sharing-fs-v3`で加える
（2026-12-17決定。段4から段10で実装した）。3.11の文書とrules（routeを書けるのは本人だけ）は、変えない。以前の
「後の版の予定」に挙げていた点は、次のとおり決まった。文書は3.13、状態は4.5、手順は5.11にある。

- 受け渡しを表す文書（申し出）を、roomの下に足す（3.13）。
- 申し出の向きは、「渡す」（`give`）と「引き受ける」（`take`）の2つとする。相手が受ける、または
  断る。受けるのは、先着の1回だけ通る。
- 成立には、相手の同意が要る。ただし、「引き受ける」を申し出た側は、返事を待たずに、自分の実行列へ
  入れる（印は鍵ではないので、今でも入れられる。`SHR-DEC-035`）。
- 成立したら、それぞれの端末が、自分の実行列から外す／自分の実行列へ入れる、を行い、自分のroute
  文書を、今までどおり送る。相手のroute文書を書き換えない。
- offline中は、申し出る、受ける、断る、取り消す、のどれもできない。outboxへは入れない。
- 片方の端末だけが反映した状態は、新しい表示を作らず、下の、他のmemberの実行列の印で示す。

他のmemberの実行列の印（`SHR-DEC-034`、`SHR-MARK-002`。2026-12-17実装）: 他のmemberの実行列に
入っているitemに印を出し、候補列でそれを隠せる。3.11の文書とrulesは変えず、protocol versionも
改めていない。変えたのは監視の範囲だけである。印は鍵として扱わず、実行列への移動をserverで排他に
しない（`SHR-DEC-035`）。設計と実装の記録は、
[別紙](./sharing-feature-member-marks-proposal-20261214.md)にある。

- 共有中（このtabが送受信を担当し、同期が止まっていない間）は、自分以外のactive member全員について、
  memberごとの`routes`の一覧を監視する（上の、UIDの集合で指定する仕組み。画面が選んだmemberと
  合わせた集合を指定する）。memberが増減したら、集合を作り直す。
- 各端末が、受け取ったrouteの`itemIds`と、active memberの一覧から、「item → 実行列に入れている
  他のmember」の索引を作る。自分の`uid`のroute、active memberではない`uid`のroute、端末にない
  item（削除されたもの、まだ届いていないもの）のIDは使わない。
- 全員のrouteが1回届くまでは、端末の控え（あれば）を使う。画面への反映は、受け取ってから最大1秒
  まとめる。
- memberを確認できた時刻は、そのmemberの最終確認時刻と、routeの`updatedAt`の、新しいほうとする。
  この端末がserverと最後にやり取りできた時刻から数えて、15分より古ければ「未確認」とする。30秒
  ごとに見直す。
- 受け取ったrouteは、端末の実行列へ書き込まない（閲覧と同じ）。控えは、共有専用databaseに置く
  （設計5.2）。
- serverへの書き込みは増えない。readは、他のmemberがrouteを送るたびに、監視している端末の数だけ
  増える（運用計画8.6。測っていない）。

### 5.10 hostだけの文書のやり取り（`sharing-fs-v2`）

3.12の文書を、hostの端末だけが読み書きする（`SHR-DEV-004`）。memberの端末は、読むことも書くことも
しない。

- 端末は、roomごとに、最後にserverと一致した版（`rowVersion`）と内容を、共有専用databaseに記録する
  （`sharingRoomState`の`hostState/{roomId}`）。
- 文書を読むのは、appを開いてroomの同期が始まったときに1回と、eventの3つの値（表のURL、sheet名、
  最後に取り込んだ日時）が前に比べたときから変わったときである。listenerは付けない。
- 読んだ後の決まり:
  - serverと端末が同じ: 記録を合わせるだけで、何も書かない。
  - 記録の無い端末（roomを取り込んだ端末、まだ送っていない端末）: serverに文書があれば、その値を
    端末のeventへ書く。無ければ、表から作ったevent（表のURLがあるevent）のときだけ、端末の値を
    `rowVersion` 1で作る。表から作っていないeventでは、何もしない。
  - 記録のある端末で、端末の値が記録から変わっている: 端末の値を、`rowVersion + 1`で書く。
  - 記録のある端末で、端末の値が変わっていない: serverの値が違えば（hostの別の端末が書いた）、
    端末のeventへ書く。serverに文書が無ければ、作り直さない（roomが終わりかけている）。
- 端末のeventへ書くのは、3つの値だけである。受け取った値は、長さと型を検査し、形の合わない文書は
  無いものとして扱い、上書きもしない。
- 書込が拒否された場合（hostの別の端末が先に書いた、roomが書込を受け付けない）は、読み直して、
  上の決まりをやり直す。数回続いたら止め、値が変わるか、roomの同期が再開するまで、何もしない。
- offlineではqueueしない。送れなかった値は、次に同期が始まったときに比べ直す。
- 利用者には、何も表示しない。この文書は後の端末のための控えで、共有は、この文書が無くても働く。
- hostの端末が2つあり、どちらも値を変えた場合は、後から書いた方が残る。

### 5.11 実行列のitemの受け渡し（`sharing-fs-v3`）

2026-12-17決定（`SHR-HAND-001`〜`018`、`SHR-DEC-049`〜`055`）。文書は3.13、状態は4.5。監視、書込、
状態の計算、端末の控えと反映済みの記録は、段4で実装した（下の「段4で確定した細部」）。端末の
実行列を実際に変える口は、段5で実装した（下の「段5で確定した細部」）。お知らせ、申し出る画面と
応じる画面、位置を決める画面、購入状態を変えたときの自動の`done`は、段6から段9で実装した（serverとの
契約は、変えていない。実行計画11.16〜11.29）。退出、remove、終了での申し出の削除は、5.7にある。
端末の中の動き（位置を決める画面、受託アイテムの表示、限数の引継ぎ）は、
[設計](./sharing-feature-design.md) 19章にある。

監視:

- 共有中（このtabが送受信を担当し、同期が止まっていない間）は、roomの`handoffs`の一覧をlistenerで
  監視する。送受信を担当していないtabは、監視せず、受け渡しの操作も出さない。
- 当事者（`holderUid`、`takerUid`、`respondedByUid`）がactive memberでない申し出と、端末に無いitemの
  申し出は、使わない。`dayKey`が3.10の`days`に無い申し出も、使わない（rulesは、日を検査しない。
  `SHR-DEC-062`）。対象のitemが削除されていた場合は、当事者の端末が、申し出の文書を削除する。
- 最後に受け取った申し出の一覧を、端末に控える（`SHR-DEC-063`。設計5.2）。appを開き直した後、
  つながる前は、控えの内容で示す。つながったら、serverの内容に置き換える。
- 自分宛ての申し出と、受託アイテム（`status`が`accepted`で、受け取った側が自分の申し出のitem）は、
  お知らせ（memoryの中）ではなく、監視している申し出から、毎回求める。

書込（どれも、serverとつながっているときだけ行う。outboxへは入れない。`SHR-HAND-015`）:

- 申し出る: transactionで文書を読む。無ければ、`rowVersion: 1`、`status: "open"`で作る。終わった
  申し出（4.5）があれば、`rowVersion + 1`で開き直す。`open`または`accepted`の申し出があれば、書かずに、
  理由を示す（`SHR-DEC-060`）。端末は、書く前に、itemが渡す側の実行列（`give`では自分の実行列、
  `take`では、監視している相手のroute）に入っていることと、対象の日が3.10の`days`にあることを
  確かめる。
- 受ける、断る、取り消す: transactionで文書を読み、`status`が`open`で、自分ができる遷移（4.5）なら、
  `rowVersion + 1`で書く。`open`でなければ、書かずに、今の状態を示す（「誰でも」の申し出を、先に
  受けた人がいた場合は、「先に受けた人がいます」と示し、実行列を変えない）。同時の更新に負けた書込は、
  rulesによる拒否として返ることがある（5.4と同じ）。拒否を受けたら、文書を読み直して、結果を決める。
- 用を済ませる（`accepted` → `done`）: 受け取った側が、そのitemの購入状態か購入数を変えたとき
  （自動）、または「受託を終える」を押したとき（手動）に書く。つながっていない間に購入状態を変えた
  場合は、つながった後に書く（購入の記録そのものは、今までどおり、outboxで送る）。
- 受託アイテムを、続けて別のmemberへ渡したとき（`SHR-DEC-059`）: 受け取った側は、渡す側として、
  新しい申し出（別の文書）を作る。それが`accepted`になり、自分の実行列から外すときに、同じ端末が、
  元の申し出（自分が受け取った側のもの）を`done`にする。相手が断った、または自分が取り消した場合は、
  元の申し出を変えない。つながっていない間に成立した場合は、つながった後に、外すことと`done`を行う。

端末の実行列への反映（相手のroute文書は、書かない。`SHR-HAND-004`〜`007`）:

| 端末の立場 | 申し出の状態               | 端末がすること                                                           |
| ---------- | -------------------------- | ------------------------------------------------------------------------ |
| 受け取る側 | `give`を自分が受けた       | 対象の日の自分の実行列へ、仮の位置で入れる。位置を決める画面を開く       |
| 渡す側     | `give`が`accepted`になった | 確認なしで、自分の実行列から外す。お知らせを出す                         |
| 受け取る側 | `take`を自分が作った       | 作成が通ったら、自分の実行列へ、仮の位置で入れる。位置を決める画面を開く |
| 渡す側     | `take`を自分が受けた       | 自分の実行列から外す                                                     |
| どちらも   | `declined`、`cancelled`    | 実行列を変えない。お知らせを出す                                         |

- 実行列を変えた端末は、自分のroute文書を、今までどおり送る（5.9。最後の変更から3秒まとめる）。
- 自分の側の出し入れは、申し出の版（`rowVersion`）ごとに1回だけ行い、済んだことを、共有専用
  databaseへ記録する（`sharingRoomState`のkey `handoffs/{roomId}`。設計5.2、19.3）。渡した後に、
  もう一度自分の実行列へ入れたitemを、後から外さないためである。
- 渡す側の出し入れは、drag、範囲選択、dialogの操作中には行わず、終わってから行う（`SHR-MARK-006`と
  同じ判定）。受け取る側の出し入れは、本人の操作（受ける、引き受ける）の直後に起きる。
- その日のrouteを、serverのものとまだ比べていない端末（5.9の「比べたことの無い日」。`SHR-DEV-005`）
  では、比べ終わるまで、反映を待つ。
- 相手がつながっていない間に成立した場合、相手の実行列は、相手がつながった時に変わる。それまでは、
  受け取った側の行に、他のmemberの実行列の印（「Aさんの実行リストにも入っています」）が出る。
- 同じaccountの2つの端末では、2台とも、それぞれ、自分の側の出し入れを行う（反映済みの記録は、
  端末ごとである。2026-12-17に、利用者が決めた。実行計画11.13。それまでは、「先に見つけた端末が
  行う」と書いていた）。serverに残るrouteは、今の決まり（後から送った方が残る。5.9）に従う。
- 受け渡しで、itemの文書（購入の記録、`rowVersion`）は変わらない。memberごとの購入数は持たない
  （`SHR-DEC-054`）。

読み書きの回数（見積もり。測っていない。計画書10章）: 1件の受け渡しで、writeは、作成、受諾、`done`の
3回と、routeの送信（渡す側1回、受け取る側は位置を直す分を含めて2回）。readは、それぞれが、監視して
いる端末の数だけ増える。実装のときに、`npm run measure:sharing-emulator`の想定へ足して測る
（[運用計画](./sharing-feature-operations.md) 8.6）。

error contract（8章）へのcodeの割り当て（`SHR-DEC-064`）: 受け渡しのために、codeを2つ足す（8章の
「`sharing-fs-v3`で足すcode」）。先に受けた人がいた、取り消されていた、など、申し出が既に決着していた
場合は`handoff_already_settled`、相手がmemberでなくなっていた、itemや申し出が消えていた場合は
`handoff_target_gone`とする。通信、終了、期限切れ、受付の停止、memberでなくなった、などは、今ある
codeを使う。

段4で確定した細部（2026-12-17。実行計画11.11。rulesは、変えていない）:

- 書込の形: 申し出る、受ける、断る、取り消す、`done`は、どれも、1つのtransaction（試行は1回）で、
  文書を読み、4.5の表で判定して、書く。判定は、端末の純粋な関数（`domain/handoffs.ts`の
  `decideHandoffOffer`、`decideHandoffStep`）で行い、作り物のserverも、同じ関数を使う。書かない場合は、
  理由（既に決着している、文書が無い、その人にはできない遷移、形が正しくない）を返す。
- 同じ内容の2回目: 同じ人が、同じ申し出をもう一度出した場合と、済んだ遷移をもう一度送った場合は、
  書かずに、成功として扱う（答えが届かなかった書込を、もう一度送ったときのため）。
- 拒否の後: 書込が、rulesの拒否（`not_authorized`）、transactionの競合（`revision_conflict`）、
  `invalid_request`で返ったら、文書を1回読み直して、同じ関数で判定し直す。決着していれば
  `handoff_already_settled`、文書が無ければ`handoff_target_gone`にする。文書の上では書けるはずの
  場合は、roomとserver gateを読んで、今あるcode（終了、期限切れ、受付の停止、memberでなくなった）を
  探す。それも無く、申し出に相手の名前があるときは、roomの`memberUids`を読み、相手がいなければ
  `handoff_target_gone`にする。どれでもなければ、返ってきたcodeのままにする。
- 申し出る前の確かめ（端末。serverへは送らない）: 相手がactive memberでない、または、itemが端末に
  無い（削除された）ときは、`handoff_target_gone`。対象の日が3.10の`days`に無いとき、または、itemが
  渡す側の実行列に入っていることを確かめられないとき（`take`で、相手のrouteをまだ受け取っていない
  場合を含む）は、`invalid_request`（文は、専用のもの）。同じ持ち主・同じitemの`open`／`accepted`の
  申し出は、端末では先に調べず、transactionの中で読んだ文書で判定する。
- つながっていないとき: serverの一覧を、今の接続で受け取っていない間は、申し出も、応答も、送らずに
  `network`で断る。roomを追っていない端末（送受信を担当していないtabを含む）でも、同じである。
- 実行列の出し入れを行う版（`rowVersion`をVとする。反映済みの記録は、申し出ごとに、出し入れを
  済ませた版の数を1つ持つ。記録がVより小さいときに行う）:

  | 立場                                  | 出し入れ | 行う版                                        |
  | ------------------------------------- | -------- | --------------------------------------------- |
  | 渡す側（`holderUid`）                 | 外す     | `accepted`ならV、`done`ならV−1（成立した版）  |
  | `give`を受けた側（`respondedByUid`）  | 入れる   | `accepted`のV（`done`になった後は、入れない） |
  | `take`を申し出た側（`takerUid`）      | 入れる   | `open`ならV、`accepted`ならV−1（申し出た版）  |
  | どの立場でも、`declined`と`cancelled` | しない   | —                                             |

  渡す側が、つながっていない間に、成立して`done`まで進んだ場合も、つながった時に外す。`take`を
  申し出た側が、成立の前に自分で外したitemは、成立しても入れ直さない（申し出た版で、済んでいる）。
  serverに文書が無くなった申し出の記録は、消す。

- 出し入れは、今の接続で受け取ったserverの一覧からだけ行う（控えからは行わない）。端末が、
  出し入れを「後で」と答えた場合は、5秒後にもう一度試す。段4の時点では、appは、出し入れの口を
  渡していないので、端末の実行列は変わらず、反映済みの記録も増えない（段5で、口を渡した。
  「後で」になる場合と、操作中の待ち方は、下の「段5で確定した細部」）。
- 同じaccountの2つの端末: 反映済みの記録は、端末ごとである。2台とも、それぞれ、自分の側の
  出し入れを行う（もう1台が先に済ませたかどうかは、分からない）。渡した後に片方で入れ直した
  itemを、もう片方が後から外すことがある。利用者が、この形のままと決めた（2026-12-17。実行計画
  11.13）。
- 続けて渡したとき（`SHR-DEC-059`）: 自分が受け取った側で`accepted`の申し出があり、同じitemについて、
  自分が渡す側の申し出が、`accepted`か`done`で、その申し出の`createdAt`が、受け取った申し出の
  `updatedAt`より後のとき、受け取った側の端末が、元の申し出を`done`にする。どちらかの時刻を、まだ
  受け取っていない間は、待つ。
- 削除: 対象のitemが削除された申し出は、当事者（`holderUid`、`takerUid`、`respondedByUid`）の端末が、
  1件ずつ削除する。当事者の端末が2台以上つながっていれば、それぞれが試す（文書が既に無いときの
  結果は、無視する）。
- 端末の控え（設計5.2）: 使う申し出（上の「監視」の条件を通ったもの）だけを控える。roomが、この
  端末にとって終わったとき（終了、期限切れ、roomが無い、memberでなくなった）に消す。別のaccountの
  控えは、使わない。
- listenerは、申し出のcollectionの全体を1つで監視する（roomごとに1つ。cacheからの内容は、使わない）。

段5で確定した細部（2026-12-17。実行計画11.14。serverとの契約とrulesは、変えていない。端末の中の
動きである。計算の中身は、設計19.3の「段5で作ったもの」）:

- 端末の実行列の出し入れは、appの口（`changeRouteItems`）へ、申し出の版ごとに1件ずつ頼む。答えが、
  変えた、変わらない（既に入っている、既に無い）、できない（端末のeventに無いitem、その日のもので
  ないitem）のどれかなら、その版は、済んだものとして、反映済みの記録に書く。
- 渡す側の「外す」は、利用者が操作中（drag、範囲選択の終点を選んでいる間、dialogかmenuが開いて
  いる間。`SHR-MARK-006`のfilterと同じ判定）の間は、頼まない。操作が終わったかどうかを、0.25秒ごとに
  見る。待つ時間に、上限は無い。待っている間は、反映済みの記録も、増えない。
- 受け取る側の「入れる」は、待たない。外すのを待っている申し出があっても、先に行う。同じaccountの
  別の端末（受ける操作をしていない端末）でも、待たない。
- 入れる位置（仮の位置）: その日の実行列に、同じスペースのitemがあれば、その並びの最後。無ければ、
  同じhallと優先度のitemの最後の次。それも無ければ、hallの順に合う位置。入れるのは、申し出の
  itemの1件だけである。
- 外すのは、申し出のitemの1件だけである。その日のmodeは、どちらでも、変えない。
- 答えが「後で」になるのは、端末で、同じ日が2つの書き方で保存されているとき（利用者が、日の統合を
  済ませるまで）である。「後で」のときと、保存に失敗したときは、5秒後に、もう一度試す。
- 実行列を変えた後のrouteの送信は、5.9のまま（最後の変更から3秒）である。

### 5.12 中断の印と、routeの引き継ぎ（`sharing-fs-v4`）

2026-12-23決定。印を付ける、外すは段2で、残りの計算、引き継ぐ、返す、「引き受ける」を出していた人の
扱い、引き継いだ人の端末の動きは段3で実装した。持ち主の端末の確認と入れ直し、引き継いだitemを手で
外したときの扱いは、段6で実装した（下の「段6で確定した細部」）。片付けは、段7で実装した（下の「片付け」）。文書は
3.13、3.14、遷移は4.6。画面と計算は、
[設計](./sharing-feature-design.md) 20章にある。5.11の決まり（反映済みの記録、自分の実行列と自分のrouteだけを
変える、対象の日が3.10の`days`にあるときだけ使う、routeをserverのものと比べ終わるまで待つ）は、
引き継ぎにも、そのまま当てはめる。

監視:

- 端末は、`pauses`を、申し出と同じ時に、listenerで監視する。対象の人、または日が、今のroomに無い印は、
  使わない。
- 印を付ける、外す、引き継ぐ、返すは、serverとつながっているときだけ行う（outboxへ入れない。
  `SHR-TAKE-026`）。送受信を担当していないtabでは、行わない。

印を付ける、外す:

- 付ける: `pauses/{memberUid}_{dayId}`を読み、無ければ作る。外してあれば、付け直す。既に印があれば、
  何もしない（先に付けた人の印が残る）。1つのtransactionで行う。
- 外す: その文書を読み、印があれば、外した人と時刻を書く。既に外してある、または文書が無ければ、
  何もしない。
- 印が付いた、外れたことは、全員の端末が、listenerで知り、通知とお知らせを出す（`SHR-TAKE-003`）。
  誰が付けたかは`setByUid`、誰が外したかは`clearedByUid`で分かる。

残りと、引き継げるitem（端末の計算）:

- ある人の、ある日の「残り」は、その人のroute（3.11）の`itemIds`と、その人を持ち主とする、返された
  引き継ぎの記録（`takeover`の`cancelled`で、同じ日）のitemを合わせたもののうち、端末にあり、
  購入状態が「購入済」「売切」「欠席」でないitemである（`SHR-DEC-179`）。返された記録のitemを足すのは、
  持ち主が、戻って実行列から外した後に返された分も、引き継げるようにするためである。
- そのうち、「取得済み」は、同じitemについて、その人以外が受け取った側である、成立している申し出
  （`accepted`。どの`kind`でも、どの持ち主の文書でも）があるitemである。
- 「引き継がれていない残り」は、残りから、取得済みを除いたものである。同期のiconの印と、件数の表示に
  使う（`SHR-TAKE-004`）。
- その人を持ち主とする`open`の申し出があるitemは、引き継ぎでは飛ばす（`SHR-TAKE-011`）。ただし、
  引き継ぐ人宛て、または誰でも宛ての`give`は、引き継ぎの中で、今の「受ける」（4.5）として受ける。
  その分は、普通の受け渡しとして成立し、引き継ぎの記録にはならない（返すときは、今の受け渡しの
  操作を使う）。

引き継ぐ:

1. 引き継ぐ人の端末が、選んだitemについて、引き継ぎの記録を、1つの書込で作る（新しい文書、または
   終わった申し出の開き直し）。1つの書込は、100件までとする（6.3）。書込は、transactionで行う。先に、
   印の文書と、各itemの申し出の文書を読み、印が無い、または、取れないitemが1件でもあれば、何も
   書かない（段3）。
2. 書けなかったとき（ほかの人が先に引き継いだ、印が外れた）は、何も入れずに、読んだ内容を、今の状態と
   して使う。取れる分が残っていれば、示して確かめ、入れる順を計算し直す（`SHR-TAKE-010`）。100件を
   超えて、複数の書込に分けたときは、通った分を引き継いだものとして、残りについて、同じ扱いをする。
   rulesが断ったとき（読んだ後に、ほかの人の書込が入った）は、文書を読み直して、同じ判断をする。
3. 書込が通ったら、端末は、自分の実行列へ、決めた位置（設計20章）で入れ、反映済みの記録を足す。
   routeの送信は、5.9のままである。引き継いだ時点で、自分の実行列に既にあったitemは、端末に控え、
   返したときに、実行列から外さない（段3）。
4. 中断した人が、別のmemberから受け取って、受託中だったitem（中断した人が受け取った側である、成立して
   いる申し出がある）を引き継いだときは、3の後に、引き継いだ人の端末が、その元の申し出を`done`に
   する（4.6の最後の行）。1件ずつ書く（段3。rulesが参照する文書が、1件につき1つ増えるので、まとめる
   ときは、10件までとする）。失敗しても、引き継ぎは取り消さず、次に監視の内容が変わったときに、
   もう一度試す。

「引き受ける」を出していた人:

- 自分が出した`open`の`take`の持ち主に、その日の印が付いたことを知った端末は、その申し出を、
  `accepted`の`takeover`にする（`SHR-DEC-198`）。itemは、申し出たときに、既に自分の実行列へ入って
  いる（`SHR-HAND-005`）ので、実行列は変えない。お知らせで示す。

引き継いだ人の端末（成立している引き継ぎの記録の、`takerUid`が自分）:

- 記録のitemを、受託アイテムとして扱う（5.11と同じ）。
- itemの購入状態が、誰の操作でも、「購入済」「売切」「欠席」になったら、記録を`done`にする
  （`SHR-DEC-197`。今の受け渡しでは、自分の操作で変えたときだけである）。判断する時は、今の受託
  アイテムと同じ（一覧を閉じたとき、または最後の変更の約3秒後）とする。
- 返す（「まとめて返す」、実行列から外す、「受託を終える」、「元に戻す」）: 記録を`cancelled`にし、
  自分の実行列から外す。記録の更新が通ってから、外す。
- `holderKept`がtrueになったことを知ったら、1回、通知を出す（`SHR-TAKE-020`）。

持ち主の端末（成立している引き継ぎの記録の、`holderUid`が自分）:

- 記録の成立を知っても、実行列から外さない（`take`の成立とは違う）。表示中の日の分を、1回、まとめて
  尋ねる（`SHR-TAKE-020`）。尋ねた記録（文書IDと`rowVersion`）を、端末に控え、同じ記録を、2回は
  尋ねない。増えた分は、もう一度尋ねる。
- 「全部外す」: 記録のitemを、自分の実行列から外す。serverの記録は、変えない。
- 「全部残す」: 実行列を変えない。記録の`holderKept`をtrueにする（失敗しても、やり直さない。通知が
  出ないだけである）。
- 自分を持ち主とする引き継ぎの記録が返された（`cancelled`になった）ことを知り、自分に、その日の印が
  無く、そのitemが自分の実行列に無いときは、確認なしで、仮の位置（5.11）へ入れ直し、お知らせで示す
  （`SHR-TAKE-021`）。印がある間は、入れ直さない（残りの計算が、返された記録を数えるため）。印が
  外れたときに、同じ判断を、もう一度行う。

段6で確定した細部（2026-12-23。serverとの契約は、変えていない。設計20.7、20.8の「段6で作った分」）:

- 尋ねた記録の控え（`asked`）は、今の「反映済みの記録」と同じ文書（端末の、roomごとの控え）に持つ。
  文書IDから`rowVersion`への対応で、serverに無くなった記録の分は、消す。
- 尋ねる対象に数えるのは、そのitemが、この端末の実行列にあるものだけである。serverとつながっていて、
  自分のrouteをserverのものと比べ終えているときだけ、尋ねる。
- 「全部外す」は、今の、外からの出し入れの口で、日ごとにまとめて外す。口が「後で」と答えた分
  （日が2重に保存されているとき）は、控えず、画面に残す。
- 「全部残す」は、先に控えてから、`keep`を書く（つながっていないときは、書かない。控えは残る）。
- 返された記録の入れ直しは、日ごとにまとめて、1回の保存で行う。済んでいるitem（購入済、売切、欠席）は、
  入れない。入れた件数を、1回、通知する。
- 引き継いだ人の端末は、成立している自分の引き継ぎのitemが、自分の実行列から無くなったことを見つけたら
  （同期が自分で外した分と、済んだitemを除く）、画面へ知らせる。画面が、返す（`return`）か、実行列へ
  戻すかを尋ねる（`SHR-TAKE-018`）。つながっていない間は、戻すことだけができる。端末が、答えを待たずに
  記録を書き換えることは無い。
- 中断の印が付いている本人の端末は、印のある日ごとに、本人の操作（自分の購入状態の変更、同期が自分で
  行ったものでない実行列の変化、受け渡しの申し出と応答）の回数を数え、画面へ知らせる（`SHR-TAKE-005`）。
  serverへは、何も書かない。
- 引き継いだ、返した、残した、の通知は、最初の差を知ってから1.5秒待ち、その間の差を合わせて、1回で出す
  （返す、残すの書込が、1件ずつ届くため）。

片付け（5.7へ足す）:

- memberの退出と、hostによるremoveの書込に、その人が対象（`memberUid`）の中断の印の削除を入れる。
  その人が当事者の引き継ぎの記録は、今の申し出の削除（5.7）で消える。その人が付けた印（`setByUid`）は、
  消さない。
- 終了の書込に、roomの中断の印の全部の削除を入れる。
- 引き継いだitemは、記録が消えた後も、引き継いだ人の実行列に残る。

段7で確定した細部（2026-12-23。serverとの契約とrulesは、変えていない）:

- 消す印は、外してある印（`clearedByUid`がある文書）も含む。その人が対象の文書を、全部消す。
- 退出: 端末が、`pauses`を読み、自分が対象の文書を、退出の書込（5.7）に入れる。rulesは、memberに、自分が
  対象の印の削除だけを許す（6章）。書込が断られたときは、申し出と同じく、読み直して、1回だけやり直す。
  `pauses`を読めなかったとき（権限なし）は、印を入れずに退出する。
- remove: hostの端末が、`pauses`を読み、その人が対象の文書を、removeの書込に入れる。
- 終了: 申し出を消した後、memberを消す前に、`pauses`を読み、全部を、まとめて消す（itemの削除と同じ大きさ
  ごと）。途中で止まっても、もう一度終了すれば、残りが消える。
- この版が読めない印の文書は、退出とremoveでは、消さない（終了では、消す）。
- 引き継いだ人がいなくなったときは、その人が当事者の引き継ぎの記録が消えるので、持ち主の残りは、
  「引き継がれていない残り」へ戻り、ほかの人が引き継げる。印は、そのまま残る。

## 6. rules

### 6.1 原則

- login済み（`request.auth != null`）でないaccessを全拒否する。
- 本書に列挙していない文書pathを全拒否する。
- 各collectionで、`get`と`list`、`create`、`update`、`delete`を分けて書く。条件が同じ操作は、1行に
  まとめてある（`allow read`、`allow create, update`など。2026-12-14に照合）。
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
- memberによる地図の目録、part、日ごとの設定のwrite
- 上限を超える大きさのpart、目録と`contentVersion`が合わないpart、範囲外の`partIndex`
- `mapIds`にない地図の目録の作成、枚数の上限を超える地図の追加
- 他のmemberのrouteのwrite、`days`にない日のrouteの作成、`dayId`が`dayKey`と合わないroute
- 別roomのmember、退出・removeされたmember、`closed`／期限切れroomでの、地図、日ごとの設定、routeの
  read／write（hostによる後始末を除く）
- `sharing-fs-v2`: `url`、`protectionLevel`、`source`、`sheetIdentityFingerprint`の欠けたitem、上限を
  超える`url`、未知の`protectionLevel`と`source`
- `sharing-fs-v2`: memberによる`url`、`source`、`sheetIdentityFingerprint`の変更。購入の記録の更新での、
  `deletable`への引き上げ以外の`protectionLevel`の変更（`full`へ、下げる、`full`から、アプリで追加した
  itemのnullから）
- `sharing-fs-v2`: hostだけの文書（3.12）の、memberと別roomのmemberによるread／write、hostによる
  一覧取得、`current`以外の文書ID、未知field、上限を超える値、`rowVersion`を進めない更新と2以上進める
  更新、`closed`／期限切れroomでのwrite、server gateがOFFのときのwrite、`open`のroomでの削除

`sharing-fs-v3`で足すnegative test（2026-12-17決定。rulesと試験は、段1で作った。
`firebase/tests/`の`rules-items.test.mjs`、`rules-members.test.mjs`、`rules-handoffs.test.mjs`）。上の
「memberによる商品内容、追加、削除」は、`sharing-fs-v3`では、「memberによる、他人のitemの商品内容の
変更と削除」「条件を満たさない追加」に改める。

- 追加（3.3、3.5）: memberでない人・退出した人による作成、`createdByUid`の詐称、`addedItemIds`に
  載せない作成、51件目、1回の書込での複数の作成、`source`が`app`でない作成、
  `sheetIdentityFingerprint`を持つ作成、`initializing`のroomでのmemberの作成、他人のitemの内容の
  変更と削除、`createdByUid`の書き換え（hostによるものを含む）、作成者による`source`と
  `sheetIdentityFingerprint`の変更、`addedItemIds`を減らす更新、他人の`addedItemIds`の書き換え、
  `createdByUid`または`addedItemIds`の欠けた文書。
- 受け渡し（3.13、4.5）: memberでない人・退出した人・別のroomの人のread／write、IDと中身の不一致、
  他人を名乗る申し出、相手でない人による受諾、2回目の受諾、「誰でも」の申し出を断ること、終わった
  申し出への応答、`rowVersion`を進めない更新、未知fieldと未知の`status`、`closed`／期限切れのroomでの
  write、server gateがOFFのときのwrite、当事者でもhostでもない人による削除。2026-12-17に決まった
  点（`SHR-DEC-060`、`SHR-DEC-062`）から: `accepted`の申し出の開き直し、受諾での`takerUid`の書き換え、
  開き直し以外での`createdAt`の変更、開き直しで`createdAt`をserver時刻にしない更新。`dayKey`が`days`に
  無い申し出は、rulesでは拒否しない（通ることを確かめる）。同じ日の決定（`SHR-DEC-065`）から:
  相手（`give`の`takerUid`、`take`の`holderUid`）がroomのmemberでない申し出の作成と開き直し
  （roomにいない人、別のroomの人、退出した人、removeされた人）。相手が退出した後の、取り消しと
  受諾は、rulesでは拒否しない（通ることを確かめる）。
- 追加で、2026-12-17に決まった点（`SHR-DEC-057`、`SHR-DEC-058`）から、通ることを確かめるもの:
  作成者による`url`と`protectionLevel`の変更、参加し直した人による、前に追加したitemの更新と削除。

`sharing-fs-v4`で足すnegative test（2026-12-23決定。rulesと試験は、段1で作った。
`firebase/tests/`の`rules-pauses.test.mjs`、`rules-takeovers.test.mjs`）:

- 中断の印（3.14）: memberでない人・退出した人・別のroomの人のread／write、IDと中身の不一致、他人を
  名乗る`setByUid`、roomにいない人を対象にした印、`days`に無い日の印、`createdAt`がserver時刻でない
  作成、未知field、外した形での作成、印がある文書の書き直し、他人を名乗る・server時刻でない・ほかの
  fieldも変える「外す」、外した文書をもう一度外すこと、退出した人への付け直し、`closed`／期限切れの
  roomでの作成と「外す」、server gateがOFFのときの作成と「外す」、退出した人による更新、ほかの人の印の
  削除。通ることを確かめるもの: ほかのmemberへの印、自分への印、hostへの印、付けた人でないmemberが
  外すこと、外した文書の付け直し、退出の書込の中での自分の印の削除、hostによる後始末の削除。
- 引き継ぎの記録（3.13、4.6）: 印が無いときの作成、別の日にだけ印があるときの作成、持ち主がroomに
  いない作成、他人を`takerUid`にした作成、`open`で作ること、`holderKept`をtrueにした作成、`accepted`の
  申し出への上書き、`open`の申し出への上書き、印が無いときの`take`から`takeover`への更新、他人の
  `take`を`takeover`にする更新、成立している`take`を`takeover`にする更新、引き継いだ人でない人が返す
  更新、持ち主でない人による`holderKept`の更新、`holderKept`をfalseへ戻す更新、`takeover`でない申し出の
  `holderKept`をtrueにする更新、`holderKept`の欠けた文書、引き継いでいない人が、他人の受け取った
  申し出を`done`にする更新。通ることを確かめるもの: 新しい文書での作成、終わった申し出の開き直しでの
  作成、同じ持ち主と日の100件を1つのbatchで作ること、2人が同時に作ったときに1人だけ通ること、印が
  外れた後に返すこと、返した記録を別の人が引き継ぐこと、中断した人が受け取っていた申し出を、
  引き継いだ人が`done`にすること、今の`give`と`take`の遷移（4.5）が変わらず通ること。

`sharing-fs-v4`で足すnegative test（その2。2026-12-24決定。rulesと試験は、同じ日に作った。
`firebase/tests/rules-item-holders.test.mjs`）。上の「他人のitemの内容の変更と削除」は、「持っていない
他人のitemの内容の変更と、他人のitemの削除」に改める。

- 持っている人の更新（3.5）: `heldFromUid`を付けない更新、別の人を指す`heldFromUid`、別のitemの記録を
  指すこと（IDの末尾が同じitemを含む）、`open`・`declined`・`cancelled`・`done`の記録、渡した側の人・
  当事者でない人・退出した人による更新、参加日・保護設定・`source`・`sheetIdentityFingerprint`・
  `createdByUid`の変更、購入の記録を混ぜた`content`、削除、server gateがOFFのとき、削除済みのitem。
  hostと作成者の更新、`purchase`の更新、作成での`heldFromUid`の書き込みと書き換え。
- 通ることを確かめるもの: `give`で受け取った人（名指し、「誰でも」）、`take`で受け取った人、
  `takeover`で引き継いだ人（表から登録したitem、`holderKept`がtrueの記録を含む）、受け取った人から
  さらに引き継いだ人。購入の記録の更新と、それに伴う保護設定の引き上げ。次に持った人の更新で、
  `heldFromUid`が置き換わること。`heldFromUid`が残った文書への、hostと作成者の更新。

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

実際のFirestore（test用project）で確認した内容（2026-12-10。確認用のrulesと結果は
`artifacts/sharing-m0-login-spike-20261210/`）:

- emulatorの確認と同じ11件を実行し、すべてemulatorと同じ結果になった（2回）。
- 別々の文書を、単一の書込で10個参照すると通り、11個で拒否される。batchでは合計20個まで通り、
  21個と30個で拒否される。
- 同じ2文書を参照する書込は、10件、11件、21件、100件、400件のbatchが、すべて通る。同じ文書への
  参照は、実際のFirestoreでも1回と数えられる。
- 使ったのは、参照回数だけを確かめる小さなrulesである。protocolどおりのrulesを実際のFirestoreへ
  置いた確認は、M2で行った（下の「実際のFirestoreで確認した内容（M2）」）。

M2で、protocolどおりのrules（`firebase/firestore.rules`）と試験（`firebase/tests/`。
`npm run test:sharing-rules`）を作り、emulatorで確認した内容:

- 6.2のnegative testと、本書の各操作の許可側が、期待どおりに拒否される／通る。地図、日ごとの設定、
  route（3.8〜3.11）を含む。
- byte列の大きさ（900,000 byteは通り、900,001 byteは拒否）、`dayKey`のhashと文書IDの照合、`mapIds`に
  よる枚数の制限（6枚は通り、7枚目は拒否）が、rulesで書けて期待どおりに働く。
- rulesの文字数はUTF-16の単位で数えられる（2章）。rulesの16進への変換は大文字を返す（3.11）。
- 1つのbatchでのitemの作成は、10、50、100、200、300、400、500件がすべて通る。1つのtransactionでの
  購入の記録の更新は、10、50、100、200、300件がすべて通る。件数を決めるのは、rulesではない。
- 地図の追加のbatch（目録、900,000 byteのpartが4つ、room文書。合計で約3.6 MB）が通る。
- 最も多くの種類の文書に触れる書込（退出: room文書、member文書、join proof、routeが10件、
  `sharingUsers`）が、参照回数の上限の中で通る。
- 1 batchの件数は、100件とする。300商品の登録は、1 batchが50件、100件、300件の
  どれでもemulatorでは1秒未満で、差が出なかった（emulatorの時間は、実際の回線の時間を表さない）。
  100件は、失敗したときにやり直す大きさを抑えるための値である。1 transactionの一括の変更も、
  100件までとする。どちらも、実際のFirestoreで通ることを確かめた（下）。
- 同じbatchで登録したitemは、同じ`updatedAt`になる。5.3の「`updatedAt`が、確定済みの最大値以上」の
  監視は、最大値と同じ`updatedAt`のitemをすべて受け取り直す。100件ずつ登録した直後は、listenerを
  付けるたびに100件が届く（300件の全件取得とは別に）。`rowVersion`で重複を捨てるので結果は正しいが、
  readの回数に入る（運用計画8.6）。
  これは、M2の時点の方式である。M4で、監視の起点を「最大値より後」へ変えたので、付け直しのたびに
  100件が届くことは、なくなった（5.3）。運用計画8.6の測定値は、M2の方式の値である。

実際のFirestoreで確認した内容（M2。2026-12-11。test用projectへ`firebase/firestore.rules`と
`firebase/firestore.indexes.json`をdeployし、作り物のdataで確かめた。確認の内容と結果は
`artifacts/sharing-m2-real-check-20261211/`）:

- 主要な経路の83件を、emulatorと実際のFirestoreの両方で実行し、83件すべてが同じ結果になった
  （許可46件、拒否37件）。内訳は、受付を閉じた状態（3件）、hostの操作（44件）、2人目のaccountでの
  参加・memberの操作・退出（25件）、終了と後始末（11件）である。`firebase/tests/`の200件の試験を
  そのまま実行したものではない。
- 100件のbatchでのitemの登録（3回）と、300件を1つのbatchに入れた登録が通った。100件の購入の記録を
  1つのtransactionで更新する書込も通った。地図の追加のbatch（合計で約3.6 MB）も通った。最も大きい
  書込が、1回の要求で評価できる式の数の上限に掛からなかった。400件・500件のbatchと、200件・300件の
  transactionは、実際のFirestoreでは試していない。
- 文字数の数え方は、emulatorと同じだった（ひらがな200文字は通り、201文字は拒否。絵文字100個は通り、
  101個は拒否）。
- routeの文書IDは、小文字の16進で通り、大文字では拒否された。rulesの中で小文字へ直して比べている
  ので、実際のFirestoreの16進への変換が大文字と小文字のどちらを返すかは、この確認では分からない。
  どちらを返しても、結果は変わらない。
- index定義（byte列などを索引から外す指定）は、deployできた。
- 時間（PCのChrome、1回だけの値）: 100件のbatchは0.7〜0.9秒、300件のbatchは2.0秒、地図のbatchは
  2.4秒、900,000 byteのpartの取得は0.1秒だった。100件のtransactionは5.4秒かかった。この確認では、
  transactionの中で100件を1件ずつ順に読んでいる。一括の変更をclientで作るとき（M4）に、読み方と
  かかる時間を確かめる。
  M4の実装では、transactionの中の最大100件を、並行に読む。かかる時間は、まだ測っていない
  （2026-12-14に照合）。
- 確認の後、書いた文書と`sharingConfig/runtime`を削除し、test用projectのrulesを全拒否へ戻した。

実際のFirestoreで確かめていないもの:

- 上の83件に含まれない経路（期限切れ、同時の参加、hostによるremove、招待の再発行など）。emulatorの
  試験では確かめている。
- read／write回数の実測と、低速の回線、端末での時間（M6）。

`sharing-fs-v3`のrulesについて、emulatorで確かめた内容（2026-12-17。段1。`npm run test:sharing-rules`）:

- 6.2の、`sharing-fs-v3`で足したnegative testと、3.3、3.5、3.13、4.5の許可側が、期待どおりに
  拒否される／通る。
- memberの追加の書込（itemの作成と、本人のmember文書の更新）が参照するのは、room文書、
  `sharingConfig/runtime`、本人のmember文書の3つで、上限の中に収まる。50件目の追加（一覧が49件から
  50件になる書込）が通る。
- hostによるitemの作成は、今までどおり、room文書と`sharingConfig/runtime`だけを参照する。100件を
  1つのbatchで作る書込が通る。
- `handoffId`に、uidとitem IDを`_`でつないだ文字列を使える（3.13の「段1で確定した細部」）。
- 退出の書込に、申し出の削除を足しても、参照する文書は増えない（申し出の削除が参照するのは、room
  文書だけである）。routeが10件と、申し出が30件を、退出の1つの書込で削除できる。期限切れの後の退出
  でも、申し出の削除が通る。
- 測定用のscript（`npm run measure:sharing-emulator`。合格の判定ではない）を、`sharing-fs-v3`のrulesで
  1回流した。hostによるitemの作成のbatch（500件まで）、購入の記録のtransaction（300件まで）、地図の
  追加、退出が、今までどおり通った。

`sharing-fs-v3`のrulesについて、確かめていないもの:

- 実際のFirestoreでの動作（test用projectへのdeployは、段11で行う。emulatorと実際のFirestoreで、
  式の数の数え方が同じかどうかは、分からない）。
- 式の数そのもの（数える手段が無い。emulatorでは、どの試験の書込も、式の数の上限によるerrorに
  ならなかった）。
- roomの作成、参加、itemの書込、memberの追加は、段2で、申し出（3.13）の作成、受諾、断る、取り消す、
  `done`、開き直し、削除は、段4で、clientがemulatorのこのrulesへ書けることを確かめた
  （`npm run test:sharing-client`。実際のFirestoreでは、確かめていない）。退出、remove、終了の書込に
  申し出の削除を入れることは、段10で作り、同じく、emulatorのこのrulesで確かめた
  （`roomService.emulator.test.ts`。memberが、もう無い申し出を退出の書込に入れたときに断られることと、
  読み直してやり直すと通ることを含む）。

持っている人による内容の更新（`sharing-fs-v4`。3.5）のrulesについて、emulatorで確かめた内容
（2026-12-24。`npm run test:sharing-rules`、`npm run test:sharing-client`）:

- 6.2の、その2のnegative testと、許可側が、期待どおりに拒否される／通る。
- この更新が参照するのは、room文書、`sharingConfig/runtime`、受け渡しの記録の3つである。記録は、
  itemごとに別の文書なので、1つのtransactionに入れた件数だけ、参照が増える。上限は合計20回なので、
  clientは、1回の要求に、この更新を10件までしか入れない（5.5）。10件を1つの書込で送ると通り
  （参照は12文書）、20件では拒否される（22文書）ことを、rulesの試験で確かめた。clientが10件ずつに
  分けることは、試験用のserver（`src/test/sharingFakeServer.ts`）で確かめた。
- hostと作成者の更新、`purchase`の更新が参照する文書は、今までと同じである（記録を読まない）。

持っている人による内容の更新について、確かめていないもの:

- 実際のFirestoreでの動作（test用projectへ、このrulesを置いていない）。
- 参照の上限にちょうど当たる件数（18件と19件の境）。clientは10件までなので、確かめていない。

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
| `room_not_found`       | room文書がない                                   | no             | blocked                       |
| `room_initializing`    | roomの`status`                                   | yes            | queued                        |
| `room_closed`          | roomの`status`                                   | no             | blocked                       |
| `room_expired`         | roomの`expiresAt`とserver時刻                    | no             | blocked                       |
| `room_full`            | join拒否後、`maxMembers`と招待previewから推定    | no             | 対象外                        |
| `room_limit`           | `sharingUsers`のroom数（clientで判定）           | no             | 対象外                        |
| `invite_invalid`       | 招待文書がない                                   | no             | 対象外                        |
| `invite_expired`       | 招待文書の`expiresAt`                            | no             | 対象外                        |
| `member_inactive`      | `memberUids`に自分がいない、room文書を読めない   | no             | blocked                       |
| `not_authorized`       | 上のどれにも当たらない拒否                       | no             | blocked                       |
| `revision_conflict`    | 5.4の手順3                                       | 利用者確認後   | conflict                      |
| `invalid_request`      | clientのvalidation、または原因不明の拒否         | no             | failed                        |
| `quota_exceeded`       | Firestoreのresource exhausted                    | 10分ごとに試す | queued                        |
| `network`              | 接続error、timeout                               | yes（backoff） | queued または outcome_unknown |
| `host_must_close_room` | hostの退出操作（clientで判定）                   | no。終了導線へ | 対象外                        |

`sharing-fs-v3`で足すcode（2026-12-17決定。段4で実装した。`SHR-DEC-064`。実行列のitemの受け渡し。
5.11）:

| code                      | 判定方法                                                             | retry | outbox |
| ------------------------- | -------------------------------------------------------------------- | ----- | ------ |
| `handoff_already_settled` | 書込の前後に読んだ申し出の`status`が、その操作のできる状態でない     | no    | 対象外 |
| `handoff_target_gone`     | 相手が`memberUids`にいない、itemが削除されている、申し出の文書が無い | no    | 対象外 |

2026-12-20に足したcode（`SHR-DEC-143`。clientの判定だけで、serverの契約は変わらない）:

| code            | 判定方法                                                                   | retry              | outbox  |
| --------------- | -------------------------------------------------------------------------- | ------------------ | ------- |
| `room_outdated` | roomの`protocolVersion`が、appの版より前（`sharing-fs-v`の後の数で比べる） | no。hostが終了する | blocked |

`protocol_mismatch`は、`sharingConfig/runtime`の受け付ける版にappの版が無い場合と、roomの版がappの版より
後（または、読めない名前）の場合に使う（appの更新を求める文）。roomの版がappの版より前の場合は、
`room_outdated`にする（appを更新しても、そのroomは扱えないので、hostによる終了を求める文）。どちらも、
送信も受信も行わない。

- `handoff_already_settled`は、「誰でも」の申し出を先に受けた人がいた場合、相手が先に取り消した、
  または断った場合、成立して用を済ませていない申し出がある間に、新しい申し出を出そうとした場合
  （`SHR-DEC-060`）を含む。画面の文は、読んだ`status`と立場に合わせて分ける（「先に受けた人が
  います」など）。
- どちらも、端末の実行列を変えない。受け渡しの操作は、outboxへ入れないので、再送もしない。

- 期限の表示は、端末の時計で計算する。server時刻との差は補正しない（2026-12-14決定。期限の判定
  そのものは、rulesがserver時刻で行う）。
- 予期しないerrorの内部messageを利用者へそのまま表示しない。logにも招待秘密と業務payloadを記録しない。
- 旧版の`rate_limited`、`idempotency_conflict`、`operation_in_progress`、`room_closing`、
  `invite_revoked`、`payload_too_large`は持たない（判定する主体がserverにないため）。

M4までの実装での扱いと、決定（2026-12-14。実行計画9.3）:

- `room_limit`（accountごとのroom数の上限。作成2、参加を含めて5）は、作成と参加の前に、clientが
  `sharingUsers`の一覧を数えて返す。無料枠の超過（`quota_exceeded`）とは別のcodeであり、10分ごとの
  送り直しの対象にならない（2026-12-14決定。当初の実装は、この場合にも`quota_exceeded`を使って
  いた）。
- 無料枠の超過（`quota_exceeded`）の後は、送信も、受信のつなぎ直しも、10分待つ（M5の実装。M4までは、
  受信のつなぎ直しだけ、`network`と同じ間隔だった）。利用者が「再確認」を押した場合は、1回だけ試す。
- `network`の送り直しの間隔（2秒から倍にして60秒まで）は、毎回±20%の範囲でずらす（M5の実装）。
- `sharing_disabled`と`protocol_mismatch`は、同期を始めるときに`sharingConfig/runtime`を1回読んで
  判定する（M5の実装。実行計画9.3のNo. 2）。文書が無い、`writesEnabled`が`true`でない場合は
  `sharing_disabled`、`protocolVersion`が端末のものと違う場合は`protocol_mismatch`で、受信も始めない。
  同期の途中では読み直さない（利用者が「もう一度つなぐ」を押したときに、読み直す）。
- `not_authenticated`は、同じaccountでloginしている間は、3回まで試してから止める（M5の実装）。
- room文書を読めない場合（権限の拒否）は、`member_inactive`にする。`room_not_found`は、room文書が
  無い場合だけである（表を実装へ合わせた）。
- ただし、`sharingConfig/runtime`の読取まで権限で拒否される場合は、`sharing_disabled`にする（M6の
  実装。2026-12-15）。rulesは、この文書を、loginしていれば読めるようにしている。読めないのは、
  全拒否のrules（緊急停止）がdeployされている間である。この間は、だれもroomから外れていないので、
  「メンバーではなくなっています」と、一覧から外す操作を、案内しない。同期（`findStopCause`）、
  roomの画面の読取（`requireRoom`）、作成と参加の受付の確認（`requireGate`）、招待の読取
  （`previewInvite`）が、この判定を使う。room文書を権限で拒否されたときに、`sharingConfig/runtime`の
  読取が1回増える。
- SDKが返したerrorのうち、対応を決めていないものは、`network`にする（間隔を延ばしながら、送り直し
  続ける）。対応は`src/features/sharing/data/firebaseErrors.ts`にある（`aborted`と`already-exists`は
  `revision_conflict`、`not-found`は`room_not_found`、`auth/too-many-requests`は`quota_exceeded`、
  `auth/operation-not-allowed`は`sharing_disabled`、など）。

## 9. retentionと削除

| 文書                             | 保存目的             | 削除の契機                                                                                                 |
| -------------------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------- |
| items、members、join proofs      | 共有中の同期         | hostの終了操作でclientが削除。残りは運用者の定期削除                                                       |
| 招待                             | 参加                 | 失効・再発行・終了時にhostが削除。残りは運用者                                                             |
| 地図（目録、part）、日ごとの設定 | 共有中の地図の配布   | hostの終了操作でclientが削除。残りは運用者の定期削除                                                       |
| route                            | 他のmemberへの表示   | 退出・remove・終了時に削除。残りは運用者の定期削除                                                         |
| 申し出（`sharing-fs-v3`）        | 実行列の受け渡し     | 退出・remove・終了時と、itemの削除で削除。残りは運用者                                                     |
| 中断の印（`sharing-fs-v4`）      | routeの引き継ぎ      | 対象の人の退出・remove、終了時に削除。外した印の文書は、それまで残る（外した人と時刻を持つ）。残りは運用者 |
| hostだけの文書（`hostState`）    | hostの別の端末の復旧 | hostの終了操作でclientが削除。残りは運用者の定期削除                                                       |
| room文書                         | 終了・期限切れの表示 | 終了・期限切れから一定期間後に運用者が削除                                                                 |
| `sharingUsers`                   | 参加中roomの一覧     | 本人が整理。長期未使用のものは運用者                                                                       |
| Authenticationのuser             | login                | 運用者が管理画面から削除できる（手順は運用計画）                                                           |

- 期限による自動削除の機能は、無料planでは使えない（公式文書で確認。課金の有効化が要る）。運用者が
  月1回、Firebase consoleから手で削除する（`SHR-DEC-008`）。
- 運用者の削除は冪等で、途中失敗後に再実行できるようにする。`open`で期限内のroomを削除しない。
- client exportへ招待、uid、join proofを含めない。
- 削除前に必要なlocal／XLSX退避を利用者へ案内する。

## 10. protocol固定前のchecklist

- [ ] 共有fieldと最大長が現行`ShoppingItem`に照合されている
- [ ] 仮上限値が実測と無料枠に照合されている
- [ ] 全文書pathの`get`／`list`／`create`／`update`／`delete`の許可条件が一覧化されている
- [x] 6.2のnegative testがemulatorで通る
- [x] 1 batch／1 transactionの件数上限が実測で決まっている（100件。emulatorと実際のFirestoreで
      通ることを確かめた。6.3）
- [ ] room／member／outbox状態遷移に未定義の分岐がない
- [ ] 全error codeがclient表示と試験へ接続されている
- [ ] retention、後始末、kill switch、rollbackが定義されている
- [ ] Google loginの方式とCSPへ追加するoriginが確定している
- [x] 地図の詰めた形と圧縮の形式、上限が、実際の地図と大きい地図のfixtureに照合されている
      （2026-12-15。実際の地図と、それを15万マスまで並べた地図が、part 1つに収まった。検証計画6.2b）
- [ ] routeを別の端末で再現するのに必要な値の一覧が、routeの計算の入力に照合されている
- [x] 3.8〜3.11のrulesがemulatorで通る
- [x] `sharing-fs-v2`の3.5（4 field、保護設定の引き上げ）と3.12のrulesがemulatorで通る（2026-12-17。
      `npm run test:sharing-rules`。production用のprojectへは、deployしていない）
- [x] `sharing-fs-v3`の3.3（`addedItemIds`）、3.5（`createdByUid`、memberの作成、作成者の更新）、
      3.13（申し出）のrulesがemulatorで通る（2026-12-17。段1。`npm run test:sharing-rules`。
      どのprojectへも、deployしていない）
- [x] 2026-12-17に決まった細部（3.5と3.13の末尾。`SHR-DEC-057`〜`062`）が、rulesとrulesの試験に
      入っている（2026-12-17。段1）

印のない項目は完了していない。checklistの完了は実装成果物と試験結果によってのみ更新する。
