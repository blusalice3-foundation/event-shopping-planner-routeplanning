# M4（online同期）のtest用projectでの確認（2026-12-13）

共有機能の計画（`docs/sharing-feature-plan.md` 5.5）のM4を、実際のGoogle loginとtest用projectの
Firestoreで1回通した記録。project ID、account、room ID、招待秘密は書いていない。

## 条件

- 対象: branch `claude/sharing-m4-online-sync-5d2dac`の、M4のcommit（通知の設定の保存までを含む）。
  確認の途中で製品codeは変えていない。
- build: `VITE_SHARING_ENABLED=true`とtest用projectの設定で行った（source clean）。出力はrepositoryの外に
  置き、確認の後に消した。
- 配信: `http://localhost:4195`（Googleのclientに登録済みの戻り先）。
- server: rulesとindex定義をtest用projectへdeployした
  （`artifacts/sharing-m2-real-check-20261211/project-cli.mjs deploy-rules`。期限切れ後の延長を止めた
  rules）。利用者がconsoleで`sharingConfig/runtime`を作り、3つのgateをtrueにした。
- host: Chrome（拡張機能経由で操作。幅は約2,000px）。member: アプリ内のbrowser（幅429px。途中で
  320×640と512×384にした）。利用者が、別々のGoogle accountでloginした。
- data: 作り物のevent「共有確認用イベント」（5件。地図あり。`made-up-event-backup.json`）だけ。
  利用者の実dataは使っていない。
- memberは、招待を開く前に、event一覧からloginした（M3で確かめた「招待を開いたままlogin」とは順が違う）。

## 結果

| 確認                                                                                         | 結果       |
| -------------------------------------------------------------------------------------------- | ---------- |
| 作成（5件）、招待を開く、参加preview、参加、取り込み（M3の経路。新しいrulesで）              | 通過       |
| 参加の直後、hostの帯が「同期済み」になり、memberが並び、「げすとさんが参加しました」が出る   | 通過       |
| member→host: 購入状態（購入済）が届き、行に「げ」の印、帯に通知が出る                        | 通過       |
| host→member: 購入状態（購入済）が届き、行に「ほ」の印、帯に通知が出る                        | 通過       |
| 自分が最後に変えた行は「自」の印になる（両方）                                               | 通過       |
| host→member: 数量の変更（2→3）が届き、「内容を変更しました」の通知が出る                     | 通過       |
| member→host: メモの変更が届き、「金額またはメモを変更しました」の通知が出る。印は付かない    | 通過       |
| memberが品目を実行列へ移しても、hostへは何も届かない（回る順番は共有しない）                 | 通過       |
| memberの入口: 数量は表示だけ。押すと理由が出る                                               | 通過       |
| memberの入口: 「アイテム追加」は、理由の注記だけの画面になる（入力欄なし）                   | 通過       |
| 両方を再読み込みした後、どちらも「同期済み」へ戻り、内容が一致する                           | 通過       |
| 「通知を止める」が端末に保存され、再読み込みの後も止まっている。hostの変更は通知なしで届く   | 通過       |
| 同じ品目を同時に変える（host: 購入済、member: 欠席。11ms差）。hostが確定し、memberは要確認   | 通過       |
| 要確認の一覧: この端末の変更とserverの内容、最後に変えた人が並ぶ                             | 通過       |
| 要確認の一覧から「もう一度送る」。memberの変更（欠席）が確定し、hostへ届く                   | 通過       |
| hostが終了すると、memberの帯が「共有停止中。この共有ルームは終了しています」になる           | 通過       |
| listenerをつないだまま約5分。通信先は`firestore.googleapis.com`と`identitytoolkit.googleapis.com`だけ | 通過       |
| CSPの違反とconsoleのerrorが出ない（両方。previewに無い`/api/`の404を除く）                   | 通過       |
| 狭い幅（429px、320×640、512×384）: 帯、通知、行の印、要確認の一覧が横にはみ出さない          | 通過       |
| keyboard: 「要確認を開く」をEnterで開く。初期focus、Tabの循環、Escで閉じてfocusが戻る        | 通過       |
| keyboard: 「再確認」をEnterで押す（server確認の時刻は更新される）                            | focusが外れる（下の1） |
| keyboard: 「通知を止める」をSpaceで切り替える                                                | 外すと欄が消える（下の2） |
| 読み上げ用の名前: 帯の状態（`role="status"`）、通知（`aria-live="polite"`）、memberの一覧、印 | 通過       |
| 読み上げ用の名前: 数量の表示（「購入予定数量 N（この端末では変更できません）」）             | 通過       |

listenerの通信は、`firestore.googleapis.com`の`/google.firestore.v1.Firestore/Listen/channel`への
長い接続（SDKのWebChannel）だった。1回ごとの読み書きと同じoriginで、CSPの`connect-src`の3つに収まる。
`securetoken.googleapis.com`（tokenの更新）は、1時間以内の確認だったので通信が発生していない
（M0で確認済み）。Chromeの側には、利用者の環境のAdGuardの通信（`local.adguard.org`）が2件あった
（アプリのものではない）。

## 見つけたこと（直していない）

1. **「再確認」をkeyboardで押すと、focusが外れる。** 確認の間、buttonが`disabled`になり、focusが
   文書の先頭（`body`）へ移る。確認そのものは行われる。`SharingSyncStrip.tsx`の`disabled={refreshing}`。
2. **「通知を止める」を外すと、その欄が消える。** 欄は、通知が出ているか、止めているときだけ表示する。
   通知が無いときに外すと、すぐ消え、focusも外れる。次の通知が届くまで、止め直せない。
3. **要確認の最後の1件を解決すると、focusが外れる。** 一覧が閉じ、開いたbutton（「要確認を開く」）も
   消えるので、focusが`body`へ移る。Escで閉じた場合は、buttonへ戻る。
4. **memberの入口で出る理由（アプリの通知）は、読み上げの対象になっていない。** 数量の表示、追加、
   削除、優先度などで出す通知は、`role`も`aria-live`も無い要素に出る（accessibilityの木で確かめた。
   実際のscreen readerでは未確認）。数量の表示は名前に理由を含むが、追加や削除は、押す前に分からない。
   狭い幅では、通知が数秒間、同期の帯に重なる。

1〜3は`SHR-UX-006`（keyboardだけで使える）、4は`SHR-UX-004`に関わる。

気づいた点（不具合とはしていない）:

- hostが共有の画面を開いたままにしていると、参加者の一覧と人数は、開き直すまで変わらない（M3の画面。
  同期の帯のmemberと通知は、すぐ変わる）。
- memberが取り込んだeventは、地図が無いので、保存の確認（「所属・配置の変更を確認」）が出る（M3と同じ。
  地図の共有はM4b）。実行列は空で始まる。
- Chromeに、M3の確認時のbuildのService Workerが残っていて、新しいbuildが待機のままになった。PCの
  再起動でChromeが復元した`localhost:4195`のtabが、古いService Workerを使い続けていた。利用者が閉じて
  解消した。アプリの案内（「すべてのタブとPWAウィンドウを閉じてください」）は正しく出ていた。

## 見ていないもの

- 実際のscreen reader（NVDA、ナレーター）での読み上げ。別の端末（スマートフォンなど。HTTPSの配信先が
  要る）。200% zoom。
- 通信を切った状態での変更と再接続（browserの通信を切る手段が無い。競合は、同時に押して起こした）。
- memberの編集dialogと削除（memberの端末に地図が無く、入口へ届かなかった。自動試験にはある）、
  優先度の変更、一括の操作、上限を超える入力。
- 退出、期限切れ、満員。

## 後始末

- hostがroomを終了した後、rulesを全拒否へ戻した（`deploy-deny-all`。成功で終了）。その後、hostの
  共有の画面が「この操作は許可されていません」になることを確かめた。
- `sharingRooms`、`sharingInvites`、`sharingUsers`、`sharingConfig`を削除するcommandを、2回ずつ
  実行した（`delete`。1回目は4つとも成功で終了。2回目の`sharingConfig`は、終了時にCLIが異常終了
  したので、もう一度実行して成功で終了した）。CLIは削除した件数を表示しないので、削除の後の状態は
  consoleで見る。
- 両方のbrowserで、`localhost:4195`の保存領域（IndexedDB、localStorage、sessionStorage、cache、
  service worker）を消した。アプリのloginの状態も、ここで消える。Googleのloginには触れていない。
- 一時作業ツリーとbuildの出力を消し、previewを止めた。
- Firebase Authenticationには、loginした2つのaccountのuserが残る。consoleの「Authentication」で
  消せる。

## 追記（同じ日の2回目の確認の後）

- 「見ていないもの」の「通信を切った状態での変更と再接続」は、同じ日に確かめた。記録は
  `offline-reconnect.md`にある。
- 上の表の「CSPの違反とconsoleのerrorが出ない（両方）」のうち、Chrome（host）の分は、根拠が足りて
  いなかった。拡張機能経由のconsoleの読み取りは、CSPの違反のmessageを拾わないことが、2回目の確認で
  分かった。アプリ内のbrowser（member）の分は有効である。表の結果は、当時の記録のまま残す。
- 「通信先は2つだけ」は、接続できている間の話である。通信が切れている間は、SDKが
  `www.google.com`の画像を読もうとし、CSPが止める（`offline-reconnect.md`の「気づいた点」の1）。
