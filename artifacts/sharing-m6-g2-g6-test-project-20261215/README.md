# G2〜G6の残りの、test用projectでの確認（2026-12-15〜）

release候補のcommit `19abf29`について、gate G2〜G6の残りのうち、test用projectと、実際のGoogle login、
実際の端末が要るものを行う記録である。手元だけでできる分は、
`artifacts/sharing-m6-g2-g6-local-20261215/README.md`にある。

- project ID、account、room ID、招待の秘密、配信先のaddressは、書かない。
- test用projectへの操作は、1件ずつ、利用者の承認を得てから行う。Google login、consoleでの操作、
  端末の操作は、利用者が行う。
- 利用者の決定（2026-12-15。実行計画5.7）: 3人で行う（5人での確認は、行わない）。使用量は、今回の分だけ
  読む（1日を通した利用は、行わない）。性能の測定は、この確認の後に行う。検証計画16章の残りは、rulesの
  修正のdeployと戻し、listener断からの収束、期限切れroomの削除を行う（無料枠の超過は、行わない）。

## 記録（進行中）

時刻は、日本時間である。

| 日時             | 操作                                                                                          | 承認（利用者の言葉） | 結果                                                                                                                                                                     |
| ---------------- | --------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12-15 23:54 | Claude: test用projectへ、`19abf29`と同じrulesとindexをdeploy                                  | 「deployしてよい」   | 成功（rulesのcompileが通り、indexとrulesが反映された）                                                                                                                   |
| 2026-12-16 00:00 | 利用者: consoleで、受付設定の文書を作る（3つのgateは`false`）。Chromeで、hostのaccountでlogin | ―                    | 利用者:「両方済んだ」。pageは「ログイン中」                                                                                                                              |
| 2026-12-16 00:01 | Claude: 83件の段階A（受付を閉じた状態）                                                       | 「実行してよい」     | 3件すべて想定どおり                                                                                                                                                      |
| 2026-12-16 00:02 | 利用者: 3つのgateを`true`にする。Claude: 段階B（hostの操作）                                  | ―                    | 利用者:「trueにした」。44件すべて想定どおり                                                                                                                              |
| 2026-12-16 00:04 | 利用者: 2人目のaccountでlogin。Claude: 段階C（member）                                        | ―                    | 利用者:「loginした」。25件すべて想定どおり                                                                                                                               |
| 2026-12-16 00:08 | 利用者: hostのaccountでlogin。Claude: 段階D（終了と、書いた文書の削除）                       | ―                    | 利用者:「hostでloginした」。11件すべて想定どおり                                                                                                                         |
| 2026-12-16 00:09 | Claude: 結果をPCへ送り、emulatorの結果と比べる                                                | ―                    | 83件を比べて、違うものは0件                                                                                                                                              |
| 2026-12-16 00:12 | Claude: preview channelを作り、`19abf29`のbuildを置いた（`--host-default-cache`）             | 「作ってよい」       | 成功。配信先のbuild IDは`19abf29`で、手元のbuildと同じ。`/`と`/index.html`は`max-age=3600`、`/sw.js`は`max-age=0, must-revalidate`、`/release-identity.json`は`no-store` |

## G2: 実際のFirestoreでの、83件の照合

- 方法: `artifacts/sharing-m2-real-check-20261211/`のpage（`19abf29`と同じ内容）を、開発機のChrome 159で
  開き、段階A〜Dを実行した。結果を、`19abf29`でのemulatorの結果
  （`../sharing-m6-g2-g6-local-20261215/rules-cases/results-emulator-19abf29.json`）と、1件ずつ比べた
  （`rules-cases/compare.mjs`。元の`compare.mjs`と同じ比べ方で、emulatorの結果のfileを引数にしたもの）。
- 結果: 83件すべてが同じだった（許可46件、拒否37件）。拒否は、どれも`permission-denied`だった。
  - 段階A（受付を閉じた状態）3件、B（host）44件、C（2人目のaccount）25件、D（終了と後始末）11件。
  - 段階Dは、作り物の品目610件、地図、日ごとの設定、route、member、join proof、招待を消し、品目が
    0件であることを数えた。
- file: `rules-cases/results-test-project-19abf29.json`（pageが送った結果。mail address、名前、ID、
  token、projectの名前は、含まない）、`rules-cases/compare-19abf29.txt`（比べた出力）。
- 含まれないもの: 期限切れ、同時の参加、hostによるremove、招待の再発行、400件・500件のbatch、
  200件・300件のtransaction（emulatorの試験にある）。
- 準備の中で行ったこと: `http://localhost:4195`に、以前の確認（`d4471f9`のbuild）のappのService Workerが
  残っていて、pageの代わりにappが表示された。その登録を外した（そのaddressのappのdataとcacheは、
  消していない）。pageの配信は、backgroundのcommandで行い、終わった後に止めた。確認の後、pageから
  logoutし、tabを閉じた。
- test用projectに残っているもの（片付けのときに消す）: 受付設定の文書（3つのgateは`true`）。終了した
  確認用のroomの文書と、accountごとの文書が残っているかどうかは、見ていない。

## 使用量（Firebase consoleの「使用量」。利用者が読んだ値）

| 時点                                                                | read  | write | delete |
| ------------------------------------------------------------------- | ----- | ----- | ------ |
| 3台での確認の前（2026-12-16 00:2x。83件の照合と、配信先の作成の後） | 7,722 | 1,584 | 1,422  |

- 無料枠の1日は、日本時間の17時ごろに切り替わる（太平洋時間の0時）。上の値には、2026-12-15の17時より
  後の分（release候補のbuildでの短い確認と、その片付け、83件の照合）が入っている。内訳は、consoleからは
  分からない。

## G3: 3人での確認（進行中）

- 配信: test用projectのHostingのpreview channel（HTTPS）。build: `19abf29`。
- data: 作り物のevent（`artifacts/sharing-m6-real-check-20261215/made-up-event-300-backup.json`。300件、
  日が2つ、地図は4枚）。利用者の実dataは、使っていない。
- 人数: 3人（Googleのaccountが3つ）。5人では、行っていない（利用者の決定）。

| 役       | browser                        | 操作した者              |
| -------- | ------------------------------ | ----------------------- |
| host     | desktop Chrome（拡張機能経由） | Claude（loginは利用者） |
| member 1 | desktop Edge                   | 利用者                  |
| member 2 | Android                        | 利用者                  |

| 時刻  | 操作                                                                             | 結果                                                                                                         |
| ----- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 00:17 | host: 配信先を開く                                                               | build IDは`19abf29`。Service Workerは有効。                                                                  |
| 00:17 | host: backupの取り込み、Googleのlogin（利用者）                                  | 300件（1日目150、2日目150）。loginの後、共有の画面は「ログイン中です」                                       |
| 00:20 | host: roomの作成（300件、地図4枚）                                               | 10秒以内に「共有中です。」。期限は72時間後、人数は1人（上限5人）。招待のURLとQRが出た                        |
| 00:2x | member 1（Edge）とmember 2（Android）: 招待から参加、取り込み（利用者）          | hostの画面が3人になり、「mem1さんが参加しました。」「mem2さんが参加しました。」と出た                        |
| 00:24 | host: 1件目を購入済にする                                                        | 同期済み                                                                                                     |
| 00:25 | host: 2件目の価格を1,500から1,800へ、購入予定数量を1から3へ                      | 同期済み                                                                                                     |
| 00:26 | host: 候補列の品目（21件目）を削除                                               | 確認の画面の後、1日目が149件になり、同期済み                                                                 |
| 00:27 | host: 品目を追加（「追加サークル」「追加した本」、東A-30a、700円）               | 「所属・配置の変更を確認」の画面の後、1日目が150件になり、同期済み                                           |
| 00:2x | member 1、member 2: hostの変更（購入済、価格、数量、削除、追加）を見る（利用者） | 2台とも届いた（利用者の回答「届いた・操作した」）                                                            |
| 00:3x | member 1: 3件目を購入済にし、4件目の価格を変える（利用者）                       | hostへ届いた（3件目は購入済で「購入記録を最後に変えたのはmem1さん」、4件目は10,000円。通知が出た）           |
| 00:33 | member 2: 5件目を購入済にし、3件を実行列へ移す（利用者）                         | hostへ届いた（5件目は購入済で「mem2さん」の印。地図の画面で、mem2の回る順番は3件、最後の更新00:33）          |
| 00:36 | host: 1日目の地図を、作り物の地図（11 KBのxlsx）へ入れ替える                     | 「マップを入れ替える前の確認」と「マップ再取り込みの影響を確認」の後、hostの地図が新しい内容になり、同期済み |

- memberの端末では、購入予定数量を変えられないこと（「この端末では変更できません」）も、利用者が見た
  （回答は、まとめて「届いた・操作した」）。
- 地図の入れ替えでは、OSのfileを選ぶ画面を開かないために、appがmenuのbuttonで行う準備（fileの入力欄へ
  eventの名前を持たせる）を、Claudeがpageのscriptで行い、fileを入力欄へ渡した。その後の画面（取り込み、
  確認、保存、送信）は、appのものである。

## 配信するbuild（手元の準備）

- commit `19abf29`を、未commitの変更が無い一時作業ツリーで、共有ON、test用projectの接続設定で作った
  （`npm run build:release-a`。build IDは`19abf29`、source clean、47 file）。
- `artifacts/sharing-m6-release-prep-20261214/bundle-scan/scan-dist.mjs`での走査は、通った（秘密鍵、
  service accountの情報、emulatorのaddress、source mapは、無い）。

## まだ行っていないもの

G3、G4、G5、G6、16章の3件、片付け、性能の測定。
