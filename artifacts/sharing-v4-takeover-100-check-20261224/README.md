# 100件の引き継ぎを、test用projectで見る確認（計画と記録の用紙。2026-12-24）

[運用計画](../../docs/sharing-feature-operations.md) 16.10の手順（T-0からT-8）の、計画と、記録の用紙である。
決定は`SHR-DEC-250`（100件の引き継ぎを、productionの切り替えの前に、test用projectで、1回だけ見る）。
**2026-12-24の時点で、済んでいるのは、手元の準備（T-0と、道具）だけである。test用projectとproductionには、
つないでいない。**

- project ID、account、room ID、招待の秘密、配信先のaddressは、書かない。
- T-2、T-4、T-7は、利用者の承認の後に行う。承認は、その操作だけのものとして扱う。
- 記録は、下の表の「結果」の列へ、行った時刻（日本時間）と一緒に書く。行わなかった行は、「行っていない」と
  書く。

## 見ること

- 100件の引き継ぎの記録を1回で書くbatchが、実際のFirestoreで通るか（設計20.11の、rulesの制約）。emulatorは、
  この制約を、実際のserverと同じには調べない。
- あわせて、`sharing-fs-v4`のrulesが、実際のprojectへ置けること（構文と、置くときの検査）。
- 見ないこと: 切り替えの順（gateを閉じる、版を書き換える）、`sharing-fs-v3`のroomの見え方、運用計画16.7の8の、
  ほかの項目（`SHR-DEC-249`）。

## 使うもの

- client: `origin/main`の`bc22e98`（`sharing-fs-v4`）。`D:\`の一時作業ツリーで、test用projectの接続設定と
  `VITE_SHARING_ENABLED=true`を使って、`npm run build:release-a`で作る（作った。`D:\esp-v4-t100`。下の
  「準備の記録」）。
- rules: `rules-cli.mjs`（このfolder）。`check`（手元のfileだけを見る）と、`deploy-v4`（作業ツリーの
  `firebase/firestore.rules`。rulesだけで、indexには触れない）。次のどれかに当たると、置かない: 3行目が
  `sharing-fs-v4`でない、`hostState`・`handoffs`・`pauses`のmatchが無い、`addedItemIds`・`createdByUid`・
  `takeover`・`holderKept`・`heldFromUid`・`holderContentUpdate`の語が無い、`firebase/`に未commitの変更が
  ある、置くfileが`b91a3cb`と違う、index定義が`19abf29`と違う。接続設定のproject IDが、production用のfileの
  ものと同じなら、止まる（`heldFromUid`と`holderContentUpdate`の語と、`b91a3cb`は、rulesをもう1度変えた
  後に、改めた。それより前は、置くfileを`c340115`と比べていた。下の「準備の記録」の追記）。
- 全拒否のrulesと、文書の削除: `artifacts/sharing-m2-real-check-20261211/project-cli.mjs`
  （`deploy-deny-all`、`delete`）。
- 配信先への配置: `artifacts/sharing-m3-https-check-20261212/hosting-cli.mjs`（Hostingのpreview channel。
  7日で消える）。
- Androidの操作: `artifacts/sharing-v2-switch-rehearsal-20261217/android-cdp.mjs`。
- data: `make-event.mjs`（このfolder）が作る、作り物のevent「引き継ぎ100件確認用」。1日目だけで、120件
  （6つのblockに20件ずつ。館は1つ。全部、未購入）。復元した端末の、1日目の実行リストに、はじめの100件が
  入る。出力の`takeover-100-event.json`は、commitしない（`make-event.mjs`で、いつでも作り直せる）。利用者の
  実際のeventは、使わない。

## 承認が要る操作と、利用者の操作

| 操作                                                                   | 誰が                    | 回数（見込み） |
| ---------------------------------------------------------------------- | ----------------------- | -------------- |
| test用projectへの、rulesのdeploy（v4、最後に全拒否）                   | Claude（承認の後）      | 2              |
| 配信先へのbuildの配置（v4）                                            | Claude（承認の後）      | 1              |
| 最後の、文書の削除（`sharingRooms`、`sharingInvites`、`sharingUsers`） | Claude（承認の後）      | 1              |
| Googleのlogin（2台。別々のaccount。切れていたとき）                    | 利用者                  | 0から2         |
| `sharingConfig/runtime`の書き換え（`protocolVersions`をv4に）          | 利用者（consoleの画面） | 1              |
| AndroidをUSBでつなぐ（USB debuggingの許可を含む）                      | 利用者                  | 1              |
| 使用量の読み取り（始める前と、終わった後）                             | 利用者（consoleの画面） | 2              |

終わった後の`protocolVersions`を、`["sharing-fs-v3"]`へ戻すかは、利用者が決める（test用projectは、rulesが
全拒否の間は、どの版でも使えない）。

## 手順と、確かめること

| No.  | 作業                                                                                                                           | 見込み                                                                                                                    | 結果         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ------------ |
| T-1  | 利用者が、consoleで、今の状態を見る（rules、3つのgate、`protocolVersions`、使用量）                                            | rulesは全拒否。gateは3つとも`true`。`protocolVersions`は`["sharing-fs-v3"]`                                               | 行っていない |
| T-2  | `rules-cli.mjs check`の後、`rules-cli.mjs deploy-v4`                                                                           | 成功（819行。rulesを変える前の見込みは、794行だった）                                                                     | 行っていない |
| T-3  | 利用者が、`protocolVersions`を`["sharing-fs-v4"]`にする                                                                        | 書き換わる                                                                                                                | 行っていない |
| T-4  | `hosting-cli.mjs deploy <buildのfolder>`                                                                                       | 成功。addressは、repositoryの外のfileへ入る                                                                               | 行っていない |
| T-5a | PCのChromeで、配信先を開く（新しいbuildへ更新されるまで待つ）。「JSONバックアップ復元」の「別名で復元」で、確認用のeventを足す | 「引き継ぎ100件確認用」が増える。実行モードの1日目に、100件                                                               | 行っていない |
| T-5b | PCで、そのeventを共有する（nicknameは「ほすと」）。招待を、Androidへ渡す                                                       | 「共有中です。」                                                                                                          | 行っていない |
| T-5c | Androidで、招待を開き、参加する（nicknameは「げすと」）。「新しいイベント…として取り込む」                                     | 取り込まれる。実行リストは、空                                                                                            | 行っていない |
| T-5d | Androidで、同期のパネルから「ほすと」を開き、1日目の中断にする                                                                 | 「ほすとさんの、この日の残りは、100件です。」の後、「ほすとさんを、1日目の中断にしました。」。PCに「中断中です（1日目）」 | 行っていない |
| T-6a | Androidで、「このルートを引き継ぐ」を押す。全部（100件）が選ばれていることを見て、次へ進む                                     | 「選択中 100件」。確定のボタンは「この順で100件を引き継ぐ」                                                               | 行っていない |
| T-6b | Androidで、確定する。出た文と、かかった時間を記録する                                                                          | 「ほすとさんの残り100件を引き継ぎ、あなたの実行リストへ入れました。」                                                     | 行っていない |
| T-6c | Androidの実行リストと、PCの画面を見る                                                                                          | Androidの1日目に100件。PCに「げすとさんが、あなたの1日目の残り100件を引き継ぎました。これで、全部引き継がれました。」     | 行っていない |
| T-7a | PCで、「後で決める」で確認を閉じ、共有を終了する                                                                               | 終了する。Androidは、共有が終わったと出る                                                                                 | 行っていない |
| T-7b | `project-cli.mjs deploy-deny-all`                                                                                              | 成功                                                                                                                      | 行っていない |
| T-7c | `project-cli.mjs delete`（3つのcollection）                                                                                    | 終了codeが0（前回は、Windowsで、終わりぎわにerrorで落ちた回があり、流し直した）                                           | 行っていない |
| T-8  | 利用者が、使用量を読む                                                                                                         | 読取・書込・削除とも、無料枠より十分に少ない                                                                              | 行っていない |

- T-6bで断られたとき: 出た文、browserのconsoleのerror、時刻を記録する。productionの切り替えは、始めない。
  同じ場で、件数を減らして試すことは、しない（直し方は、記録の後に決める）。T-7へ進む。
- 2台の端末に残る確認用のevent（PCの「引き継ぎ100件確認用」、Androidの取り込んだevent）を消すかは、終わった
  ときに、利用者に尋ねる。

## 準備の記録（2026-12-24。手元だけ）

- `make-event.mjs`: `takeover-100-event.json`を作った（120件、idの重なり無し、1日目の実行リストに100件、
  全部が未購入、地図のcellは120）。
- `rules-cli.mjs check`: rulesは794行、SHA-256の先頭は`aa7ece51e102`。妨げは無い（作業ツリーは`338b166`、
  `origin/main`は`bc22e98`）。知らないcommandは、使い方を出して終わる。`deploy-v4`は、実行していない。
- build: `D:\esp-v4-t100`（`origin/main`の`bc22e98`を、detachedで取り出した一時作業ツリー）で、`npm ci`の後、
  test用projectの接続設定と`VITE_SHARING_ENABLED=true`を環境変数に入れて、`npm run build:release-a`を流した。
  終了codeは0（「source clean」「exact source」と出た）。`dist`の中を調べた結果: test用のproject IDを含むfileが
  1つ、production用のproject IDを含むfileは0。`sharing-fs-v4`を含むfileが3つ、`sharing-fs-v1`から`v3`を含む
  fileは0。`firebaseRuntime`のchunkがあり、`firebaseEmulatorRuntime`のchunkは無い（値は、表示していない）。
  このbuildは、まだ、どこにも置いていない（T-4は、承認の後）。
- 手元の通し（emulator。headlessのbrowser2つ。作り物のaccount）: 確認用のeventを復元して共有し、もう1人が
  参加して取り込み、hostを1日目の中断にして、100件を引き継いだ。
  - 中断の確認: 「ほすとさんの、この日の残りは、100件です。」
  - 引き継ぐ画面: 「選択中 100件」。回る順は、0.3秒で出た。確定のボタンは「この順で100件を引き継ぐ」。
  - 確定から0.9秒で、「ほすとさんの残り100件を引き継ぎ、あなたの実行リストへ入れました。」
  - emulatorの中: `handoffs`は、`takeover`で`accepted`のものが100。`pauses`は1。引き継いだ人の1日目のrouteは
    100件。
  - これは、emulatorでの結果である。実際のFirestoreで通ることの証拠には、ならない（それを見るのが、T-6で
    ある）。
- 手元の通しで気づいた点（直していない）: 中断にされた人の端末が、そのままつながっていると、確認
  「引き継がれたアイテム」の上に、中断のカードと通知が重なる。1280×900と、390×844の、2つの幅で見た。
  - 通知が出ている数秒の間は、確認の見出しが、通知に隠れる。
  - 通知が消えた後も、中断のカードが、閉じるまで残る。カードは、説明の文の2行目と、「…が引き継いだもの
    （100件）」の行と、一覧のはじめの2件ほどを隠す。見出しと、下の3つのボタンは、見える。
  - カードの「閉じる」を押すと、全部が見える。
  - **追記（同じ日）**: 直した（`SHR-DEC-256`）。確認が開いている間は、カードを出さない。確認を閉じた後、
    印がまだ付いていれば、カードが出る。この直しは、上のbuild（`bc22e98`）には入っていないので、T-6cで
    PCの画面を見るときは、直す前の重なりが出る（T-5dで中断にした後、PCのカードを閉じておけば、出ない）。

## 準備の記録への追記（2026-12-24。rulesを変えた後。手元だけ）

`sharing-fs-v4`のrulesを、もう1度変えた（itemを持っている人による内容の変更。commitは`b91a3cb`。運用計画
16.12）。上の「準備の記録」の、rulesの値（794行、`aa7ece51e102`）と、build（`bc22e98`）は、変える前の
ものである。

- `rules-cli.mjs`: 比べるcommitを`b91a3cb`にし、`heldFromUid`と`holderContentUpdate`の語があることを、置く
  条件に足した。`check`は、妨げ無しで終わった（rulesは819行、SHA-256の先頭は`af9c2afd074f`。作業ツリーは
  `b91a3cb`、`origin/main`は`bc22e98`）。`deploy-v4`は、実行していない。
- build（`D:\esp-v4-t100`）: **作り直していない。** 今のbuildは、`heldFromUid`を送らないclientである。
  引き継ぎの記録を書く所（T-6）は、`b91a3cb`では、clientもrulesも変えていない。引き継いだitemのtitleを直す確認を足す
  ときは、`b91a3cb`を含むcommitで、作り直す。どのcommitで作るかは、T-4の承認のときに決める。
  - **追記（同じ日）**: 作り直した（利用者の指示。手元だけ）。`D:\esp-v4-t100`を`37af73f`（branch
    `claude/sharing-item-rules-followup`の先頭。`b91a3cb`と、`SHR-DEC-256`の直しを含む。pushしていない
    commitで、mainには無い）へ切り替え、上の「準備の記録」と同じ方法で作った（依存に差が無いので、`npm ci`は、
    やり直していない）。終了codeは0（「exact source」と出た）。`dist`の中: test用のproject IDを含むfileが
    1つ、production用のproject IDを含むfileは0。`sharing-fs-v4`を含むfileが3つ、`sharing-fs-v1`から`v3`を含む
    fileは0。`firebaseRuntime`のchunkがあり、`firebaseEmulatorRuntime`のchunkは無い。`heldFromUid`を含むfileが
    2つ（値は、表示していない）。まだ、どこにも置いていない。上の「client: `origin/main`の`bc22e98`」と、
    「この直しは、上のbuildには入っていない」は、作り直す前のbuildについての記述である。置くbuildを
    このままにするか、mainへ入った後のcommitで作り直すかは、T-4の承認のときに決める。
