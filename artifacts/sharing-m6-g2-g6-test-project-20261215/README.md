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

## 配信するbuild（手元の準備）

- commit `19abf29`を、未commitの変更が無い一時作業ツリーで、共有ON、test用projectの接続設定で作った
  （`npm run build:release-a`。build IDは`19abf29`、source clean、47 file）。
- `artifacts/sharing-m6-release-prep-20261214/bundle-scan/scan-dist.mjs`での走査は、通った（秘密鍵、
  service accountの情報、emulatorのaddress、source mapは、無い）。

## まだ行っていないもの

G3、G4、G5、G6、16章の3件、片付け、性能の測定。
