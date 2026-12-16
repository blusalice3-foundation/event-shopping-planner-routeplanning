# M6: devtoolsでの確認（test用project、release候補 `19abf29`。2026-12-16）

G5の残りのうち、「devtoolsでの、通信先、console、Cache Storage、保存場所の確認と、fragmentがaddressと
履歴に残らないことの確認」を、release候補のbuildで行った記録である。project ID、account、room ID、招待の
秘密、配信先のaddressは、書いていない。画面の写しは、招待のURLが写るので、残していない。

## 対象と環境

- build: commit `19abf29`の、共有を有効にしたbuild（2026-12-16 00時台に、test用projectのHostingの
  preview channelへ置いたもの。画面の`meta`のbuild IDと、cacheの名前で、`19abf29`であることを見た）。
- 配信: test用projectのHostingのpreview channel（HTTPS。`vercel.json`のCSPのheaderを写して配信している）。
- browser: 開発機のdesktop Chrome（利用者のprofile。Google loginは、前日のままで、login済み）。Claudeが、
  Claude in Chromeの道具で操作し、画面の中のscriptと、道具の通信とconsoleの記録で読んだ。Chromeの
  devtoolsの窓そのものは、開いていない。
- Firestore: test用project。rulesは、確認の間だけ、`19abf29`のrulesとindex。
- data: 作り物のevent（300件、地図4枚）。

## 利用者の承認と、test用projectへの操作

| 時刻（2026-12-16） | 操作                                                              | 承認                   | 結果                                         |
| ------------------ | ----------------------------------------------------------------- | ---------------------- | -------------------------------------------- |
| 09:11              | `19abf29`のrulesとindexのdeploy（`project-cli.mjs deploy-rules`） | 「deployしてよい」     | exit 0                                       |
| 09:14              | hostの画面から、roomを1つ作成（招待が1つできる）                  | 「作って終了してよい」 | 「共有中」の表示                             |
| 09:17              | hostの画面から、roomを終了                                        | 同上                   | 「共有中のイベントはありません」の表示       |
| 09:20              | 全拒否のrulesへ戻す（`deploy-deny-all`）                          | 「戻してよい」         | exit 0                                       |
| 09:21              | `sharingRooms`と`sharingUsers`の削除（`delete`）                  | 下の注                 | どちらもexit 0（消えたことは、読んでいない） |

- 削除の承認: 利用者の回答は、「sharingRooms、sharingUsersを削除して良い（sharingInvitesはそもそも
  存在しない為）」。`sharingInvites`は、消していない（利用者が、無いことを見た）。`sharingConfig`は、残した。
- 見込みの誤り（Claude）: 承認を伺うときに、書込を「数十件の見込み」と書いたが、eventは300件で、作成の
  書込は300件を超える。実際の件数は、読んでいない。
- 確認の前の使用量（利用者が、Firebase consoleで読んだ。09:0x。この確認の書込を含まない）: read 9,641、
  write 3,076、delete 2,697。この確認の後の値は、読んでいない。

## 見たことと結果

どれも、期待どおりだった。気づいた点が1つある（末尾）。

### 1. 通信先

- 起動の直後（共有の画面を開く前）: 通信は、配信先のoriginだけだった（ほかに、Chromeの拡張機能のfileが
  あった。appの通信ではない）。`/api/persistence-release-a-metrics`へのPOSTは、404だった（配信先に
  `/api`が無いため。一般機能の送信で、同じoriginである）。
- 共有の画面を開いた後、roomの作成、招待のlinkを開く操作、roomの終了まで: 配信先のorigin以外の通信先は、
  `firestore.googleapis.com`、`identitytoolkit.googleapis.com`、`securetoken.googleapis.com`の3つだけ
  だった（設計7.5の3つ）。道具の通信の記録（`google`を含むものを抜き出した）と、画面の中の
  `performance.getEntriesByType("resource")`のhostの集計の、両方で見た。
- 見ていないもの: 共有中の、購入の記録などの編集の通信（roomの作成の書込と、listenerの通信は、見た）。

### 2. consoleとCSP

- 起動、共有の画面、roomの作成、招待のlinkを開く操作、roomの終了の間、consoleへの出力は、0件だった。
- `securitypolicyviolation`のeventを数えた（roomの作成の後から、終了の前まで）: 0件。

### 3. Cache Storage

- cacheは1つ（`19abf29`のprecache）、44件で、すべて配信先のoriginだった。Firebaseの応答と、招待のURLは、
  入っていない。roomの作成の後、招待のlinkを開いた後、roomの終了の後の、3回見た。

### 4. 保存場所（招待の秘密）

- 招待の秘密（linkの`#join=`の後ろの32文字）は、画面の中のscriptで読んで照合し、値は、道具の出力へ
  出していない。
- hostの画面（招待のURLを表示している状態）: localStorage、sessionStorage、IndexedDBの4つのdatabase
  （appの2つと、Firebase SDKの2つ。合わせて401行）に、秘密を含むものは、0件だった。
- 招待のlinkを開いた画面（参加のpreviewが出ている状態）: 同じ走査で、0件だった。その時点のHTML、address、
  `document.referrer`、通信のURLにも、無かった。

### 5. fragmentが、addressと履歴に残らないこと

- 別のtabで、同じoriginの別のpageから、招待のlinkへ移った（新しい読み込みになる）。読み込みの後、
  addressにfragmentは無く（`location.hash`は空）、参加のpreview（「招待された共有」）が出た。履歴の数は、
  増えていない（3のまま）。
- 履歴を1つ戻って、進めた: 戻った先のaddressにfragmentは無く、参加のpreviewは出なかった（履歴の項目が、
  fragmentの無いaddressへ置き換わっている）。
- 見ていないもの: Chromeの履歴の画面（`chrome://history`）。道具から開けないため。

## 気づいた点（1件。利用者の決定で、記録して受け入れる）

招待のlinkを開いた画面では、browserの読み込みの計測記録
（`performance.getEntriesByType("navigation")`の`name`）に、開いたときのURL（fragmentを含む）が残っていた。
`history.replaceState`では、この記録は変わらない。読み込み直す（履歴で戻って進めた後）と、消えていた。

- この記録は、そのpageのmemoryの中だけにあり、同じoriginのscriptだけが読める。保存はされない。
- appのsource（`src/`と`public/`）に、この記録や`location.href`を読んで、保存または送信するcodeは、無い
  （検索して見た。`src/sw.ts`が、Service Worker自身のscriptのURLを読むだけである）。
- 決定（2026-12-16、利用者）: 「記録して受け入れる」。codeは変えない。設計7.2へ、注記を足した。

## 片付け

- Chromeのtabは、閉じた。配信先のoriginのdata（作り物のevent 2つ、Google login）は、そのままである。
- test用project: rulesは全拒否。`sharingConfig`は、残っている。preview channelは、残してある
  （2026-12-22に、自動で消える）。
