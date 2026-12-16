# M6: release候補のbuildでの、短い確認のやり直し（2026-12-15）

実行計画5.7の「release候補での短い確認」の記録である。release候補（commit `19abf29`）のbuildで、
test用projectと、実際のGoogle loginを使って、次の3つを確かめた。

1. 3人での、作成、参加、取り込み、購入の記録、同期、退出、終了。
2. 配信先のbuildを、1時間以内に2回置き換えたときの、appの更新（Service Workerの修正の確認）。
3. 全拒否のrulesの間の表示と、戻した後の再開（表示の修正の確認）。

project ID、account、room ID、招待の秘密、配信先のURLは、書いていない。

## 条件

- 日時: 2026-12-15 17:17〜18:00（日本時間）。
- 利用者の承認（同日）: rulesとindexのdeployと配信先の作成（「行ってよい」）、roomの作成
  （「login した、始める」）、1回目の置き換え（「確かめた、置き換えてよい」）、全拒否への切替と復帰
  （「更新した、切り替えてよい」）、2回目の置き換え（「再開した、戻してよい」）、終了
  （「済んだ、終了してよい」）、片付け（「片付けてよい」）。
- build: commit `19abf29`（release候補）と、commit `a9719a0`（更新の確認のための、番号だけが違う
  build。製品のcodeは、`19abf29`と同じである。差分は、配信用のscript 1 fileだけ）。どちらも、source
  clean、共有ON、test用projectの接続設定、`npm run build:release-a`。
  `artifacts/sharing-m6-release-prep-20261214/bundle-scan/scan-dist.mjs`での走査は、2つとも通った
  （秘密鍵、emulatorのaddress、source mapは無い）。
- 配信先: test用projectのFirebase Hostingのpreview channel。配信用のscriptへ足した
  `--host-default-cache`で置いたので、`/`と`/index.html`は`Cache-Control: max-age=3600`で返る
  （2026-12-15のrehearsalのR4で、更新の後にappが起動しなくなったときと同じ条件）。`/sw.js`は
  `max-age=0, must-revalidate`、`/release-identity.json`は`no-store`である。
- 端末: desktop Chrome（host。Claudeが操作した。loginだけ利用者）、desktop Edge（member「2mem」。
  利用者）、AndroidのChrome（member「1mem」。利用者）。どちらのmemberがどの端末かは、hostの画面に
  出た名前（退出したのが「1mem」）からの推定である。Androidが、browserのtabか、installした画面かは、
  聞いていない。
- 受付設定の文書（`sharingConfig/runtime`）は、利用者がconsoleで作った（`protocolVersions`、
  `createEnabled`、`joinEnabled`、`writesEnabled`。3つのgateは`true`）。
- event: 作り物の300品目（`artifacts/sharing-m6-real-check-20261215/made-up-event-300-backup.json`）。
  地図は、作り物の4枚。

EdgeとAndroidの結果は、利用者の報告である（「確かめた」「期待どおり」「更新した」「再開した」
「済んだ」）。こちらでは、その画面を見ていない。終了の後のEdgeの画面だけは、利用者が画像で示した。

## 結果

| 時刻  | 端末、操作                                                                     | 結果                                                                                                                                                                                                    |
| ----- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 17:17 | Claude: test用projectへ、rulesとindexをdeploy                                  | 成功                                                                                                                                                                                                    |
| 17:21 | Claude: preview channelを作り、`19abf29`のbuildを置いた                        | 配信先のbuild IDが`19abf29`。`/index.html`は`max-age=3600`                                                                                                                                              |
| 17:33 | Chrome（host）: 配信先を開く                                                   | `19abf29`で起動。Service Workerが有効                                                                                                                                                                   |
| 17:33 | Chrome: 作り物のeventを、backupから取り込む                                    | eventが開いた                                                                                                                                                                                           |
| 17:38 | Chrome: 「共有を始める」                                                       | 「共有中です。」、1人                                                                                                                                                                                   |
| 17:40 | Edge、Android: 招待から参加し、取り込む（利用者）                              | hostの画面が、3人（host、1mem、2mem）                                                                                                                                                                   |
| 17:40 | Chrome: 品目1を「購入済」、品目2を「売切」                                     | 4秒以内に「共有：同期済み」                                                                                                                                                                             |
| 17:42 | Edge、Android: hostの変更を見て、品目4と5を「購入済」にする（利用者）          | 利用者:「確かめた」。hostの画面で、品目4と5が「購入済」（最後に変えた人が、2memと1mem）                                                                                                                 |
| 17:43 | Claude: 配信先を`a9719a0`へ置き換え（1回目。最初に開いてから10分後）           | 配信先のbuild IDが`a9719a0`。`/index.html`は`max-age=3600`                                                                                                                                              |
| 17:43 | Chrome: 再読み込み                                                             | 新しいService Workerがinstallされ、「更新を適用する前に保存してください」が出た。新しいcacheの中の`index.html`は`a9719a0`                                                                               |
| 17:44 | Chrome: 「保存して更新準備」の後、tabを閉じて開き直す                          | `a9719a0`で起動。cacheは`a9719a0`の1つだけ。「ログイン中」「共有中」が残っている                                                                                                                        |
| 〜17:46 | Edge、Android: 同じ手順で更新（利用者）                                      | 利用者:「更新した」                                                                                                                                                                                     |
| 17:46 | Chrome: eventを開く                                                            | 「共有：同期済み」                                                                                                                                                                                      |
| 17:47 | Claude: test用projectのrulesを、全拒否へdeploy                                 | 成功                                                                                                                                                                                                    |
| 17:47 | Chrome: 同期の表示（切替の約25秒後）                                           | 「共有：共有停止中。共有の受付を、運用側で止めています。時間をおいて、もう一度お試しください。この端末の変更は送られず、ほかの人の変更も届きません。」                                                  |
| 17:47 | Chrome: 共有の画面                                                             | 同じ文面と「もう一度確かめる」「この端末の結び付けを外す」「戻る」。「メンバーではなくなっています」の文面と、一覧から外す案内は、出ていない                                                            |
| 17:47 | Chrome: 品目6を「購入済」                                                      | 端末では「購入済」。「送っていない変更が1件あります（この端末のイベントには残っています）」                                                                                                             |
| 〜17:50 | Edge、Android: 表示を見て、品目7と8を「購入済」にする（利用者）              | 利用者:「見た、期待どおり」                                                                                                                                                                             |
| 17:50 | Claude: 元のrulesをdeploy                                                      | 成功                                                                                                                                                                                                    |
| 17:50 | Chrome: 戻してから約35秒後                                                     | 「共有停止中」のまま（自動では再開しない。実行計画5.7の判断5のとおり）                                                                                                                                  |
| 17:51 | Chrome: 「もう一度つなぐ」                                                     | 6秒以内に「共有：同期済み」。品目6が送られた                                                                                                                                                            |
| 17:51 | Edge、Android: 「もう一度つなぐ」（利用者）                                    | 利用者:「再開した」。hostの画面で、品目7と8が「購入済」                                                                                                                                                 |
| 17:52 | Claude: 配信先を`19abf29`へ戻す（2回目。1回目の置き換えから9分後）             | 配信先のbuild IDが`19abf29`。`/index.html`は`max-age=3600`                                                                                                                                              |
| 17:52 | Chrome: 再読み込み                                                             | 新しいService Workerがinstallされ、「保存して更新準備」が出た。新しいcacheの中の`index.html`は`19abf29`                                                                                                 |
| 17:53 | Chrome: 「保存して更新準備」の後、tabを閉じて開き直す                          | `19abf29`で起動。cacheは`19abf29`の1つだけ。「ログイン中」「共有中」「同期済み」。品目の状態は、そのまま                                                                                                |
| 〜17:55 | Edge、Android: 同じ手順で更新。Androidは、その後に退出（利用者）             | 利用者:「済んだ」。hostの画面に「1memさんが退出しました。」。人数は、2人（2mem、host）                                                                                                                  |
| 17:56 | Chrome: 「共有を終了する」→ 確認の文面 →「終了する」                           | 8秒以内に「共有中のイベントはありません。」。eventと、品目の状態は、端末に残っている                                                                                                                    |
| 〜17:58 | Edge（2mem）: 終了の後の画面（利用者が、画像で示した）                       | 同期の表示は「共有：共有停止中」「サーバー確認 17:54」「この共有ルームは終了しています。…「共有を開く」から、この共有を一覧から外せます。…」。共有の画面は、状態「終了しています。」と、「一覧から外す」「この端末の結び付けを外す」「戻る」。eventは、端末に残っている |

## 分かったこと

- Service Workerの修正（`cache: "reload"`でprecacheを取る）: 配信先が`index.html`を`max-age=3600`で
  返す条件で、10分と9分の間隔で2回置き換えても、hostのChromeは、2回とも起動した。新しいService
  Workerのcacheの中の`index.html`は、2回とも、新しいbuildのものだった。rehearsalのR4（修正の前の
  `2361f33`）では、同じ条件の2回目で、1つ前の`index.html`が入り、起動が止まった。
- 全拒否の間の表示の修正: 全拒否のrulesの間、host（build `a9719a0`）は、「共有の受付を、運用側で
  止めています」と表示し、memberではなくなったという文面と、一覧から外す案内を出さなかった。
  rehearsalのR3（修正の前の`2361f33`）では、ここで「この共有ルームのメンバーではなくなっています」と
  出ていた。終了したroomでは、「終了しています」と、一覧から外す案内が出た（Edge）。2つの場合の
  区別が、実際のprojectで付いた。
- 止めている間の変更（3台で1件ずつ）は、端末に残り、戻した後に「もう一度つなぐ」を押すと送られた。
  「要確認」は、出ていない（同じ品目を、2台で変えてはいない）。

## 行っていないこと、確かめていないこと

- EdgeとAndroidの画面を、こちらでは見ていない（上のとおり、利用者の報告である）。EdgeとAndroidの
  Service Workerのcacheの中身は、見ていない（起動したことの報告だけである）。
- 検証計画12章の項目の全部（狭い幅の表示、keyboardの操作、機内モード、別のappからの復帰、installした
  画面、サイトデータを消した後の復帰）は、やり直していない。`2c2501d`と`2361f33`のbuildで行った
  ものである（`artifacts/sharing-m6-device-check-20261215/README.md`）。
- 停止手順のうち、受付設定の切替（writes、join、create）、共有OFFのbuildの配信と戻しは、やり直して
  いない（同上）。
- memberを外す操作、招待の作り直し、価格と数量の変更、routeの送信は、行っていない。
- 終了したroomで「もう一度つなぐ」と「一覧から外す」を押した後の表示は、見ていない。
- 全拒否の間に「一覧から外す」（「この端末の結び付けを外す」）を押した場合は、試していない。
- 片付けの後、consoleで、文書が残っていないことは、確かめていない（CLIの削除の終了codeが0で
  あることだけを見た）。
- この確認の間の使用量は、聞いていない。
- このappの中のbrowser（Claudeのdesktop appのbrowser pane）を3台目にしようとしたが、Service Workerを
  登録できず（診断code `service-worker-registration-failed`）、appが起動しなかった。対象のbrowserでは
  ないので、製品の不具合としては扱っていない。原因は、調べていない。

## 片付け（17:59〜18:00。利用者の承認:「片付けてよい」）

| 対象                                                                       | 結果                                           |
| -------------------------------------------------------------------------- | ---------------------------------------------- |
| test用projectのrules                                                       | 全拒否へdeployした（終了code 0）               |
| `sharingRooms`、`sharingInvites`、`sharingUsers`、`sharingConfig`の文書    | CLIで削除した（4つとも終了code 0）             |
| Hostingのpreview channel                                                   | 削除した。channelの一覧は、`live`だけになった  |
| 手元のbuild、URLを書いたfile、確認に使ったChromeのtab、一時作業ツリー      | 消した                                         |

利用者の側に残っているもの: Google側のclientに登録した、今回の配信先のURL。EdgeとAndroidの、配信先の
サイトデータ。

logは、`artifacts/sharing-m6-release-prep-20261214/logs/`の`recheck-*.log`、
`build-test-project-19abf29.log`、`build-test-project-a9719a0.log`、`scan-test-project-*.json`にある
（git管理外）。
