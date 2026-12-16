# M3（login・作成・参加）のtest用projectでの確認（2026-12-12）

共有機能の計画（`docs/sharing-feature-plan.md` 5.4）のM3を、実際のGoogle loginとtest用projectの
Firestoreで1回通した記録。project ID、account、room ID、招待秘密は書いていない。

## 条件

- 対象: branch `claude/sharing-m3-login-create-join-7ace68`の、M3のcommitに未commitの修正を加えたもの。
  確認の途中で2件の不具合を直し、buildし直した（下の「見つけて直した不具合」）。
- build: repositoryの外の一時作業ツリーで、`VITE_SHARING_ENABLED=true`とtest用projectの設定で行った。
  出力はrepositoryの外に置き、確認の後に消した。
- 配信: `http://localhost:4195`（Googleのclientに登録済みの戻り先）。
- server: rulesとindex定義をtest用projectへdeployした
  （`artifacts/sharing-m2-real-check-20261211/project-cli.mjs deploy-rules`）。利用者がconsoleで
  `sharingConfig/runtime`を作り、3つのgateをtrueにした。
- host: Chrome（拡張機能経由で操作）。参加者: アプリ内のbrowser。利用者が、別々のGoogle accountで
  loginした。
- data: 作り物のevent「共有確認用イベント」（5件）だけ。利用者の実dataは使っていない。

## 結果

| 確認                                                                                   | 結果 |
| -------------------------------------------------------------------------------------- | ---- |
| loginの往復（host、参加者）。戻った後、address barにfragmentが残らない                   | 通過 |
| 招待を開いたままloginし、戻った後に参加previewが出る。loginの間の控えが残らない          | 通過 |
| lockを持つtabを閉じると、別のtabが担当を引き継ぎ、loginし直さずに「ログイン中」になる    | 通過 |
| 作成の確認の画面（5件、上限300件、5人、72時間、共有されるものの説明）                    | 通過 |
| 作成の後のroomの画面（状態、期限、人数、参加者、招待のURLとQR）                          | 通過 |
| 招待秘密が、localStorage、sessionStorage、IndexedDBのどこにも残らない                    | 通過 |
| 通信先が`identitytoolkit.googleapis.com`と`firestore.googleapis.com`だけ                 | 通過 |
| reloadの後、event一覧の1行に共有中のeventが出て、roomと招待をserverから読み直せる        | 通過 |
| 参加preview（event名、招待した人、件数、期限、人数の上限）                               | 通過 |
| 参加の後、同じ名前のeventがあっても、品目のIDが一致しないので、別のeventとして取り込む   | 通過 |
| 取り込み（保存の確認が出て、新しいeventができ、「共有中」になる）                        | 修正後に通過 |
| hostの画面で、参加者が2人になる                                                          | 通過 |
| 参加者: 結び付けを外す→accountからroomを見つける→同じ品目を持つeventへ結び付け直す       | 通過 |
| host: 結び付けを外す→accountからroomを見つける→同じ品目を持つeventへ結び付け直す         | 通過 |
| 招待を作り直す。作り直す前の招待は「この招待は無効です」になる                           | 通過 |
| 作り物の秘密の招待は「この招待は無効です」になる                                         | 通過 |
| 参加者の退出（手元のeventは残る。hostの画面の人数が1人へ戻る）                           | 通過 |
| hostの終了（「共有中」が消える。終了したroomの招待は「この招待は無効です」になる）       | 通過 |
| アプリを開いたままのtabで招待URLを開く（fragmentだけが変わる）                           | 修正後に通過 |
| consoleにCSPの違反とerrorが出ない                                                        | 通過 |

見ていないもの: 期限切れの招待、満員、受付停止、作成途中のroomへの参加。login後の画面のkeyboard、
focus、zoom、screen reader。HTTPSの配信先とinstallした画面。

## 見つけて直した不具合

1. 取り込みで出る保存の確認（「所属・配置の変更を確認」）が、共有の画面の後ろに出て、押せなかった。
   2つは同じ層（`z-[21000]`）にあり、共有の画面のほうが後に置かれていた。共有の画面を`z-[20000]`へ
   移し、`App.tsx`で保存の確認より先に置いた。
2. アプリを開いたままのtabで招待URLを開くと、招待を取り込まず、秘密がaddress barに残った。fragmentの
   読み取りが起動時の1回だけだった。`hashchange`を見張るようにした。

1件目の途中でreloadしたため、参加者の側に「未保存操作の救済記録（1件）」が出た（アプリの既存の仕組み）。

## 後始末

- hostがroomを終了した後、rulesを全拒否へ戻した（`deploy-deny-all`。成功で終了）。
- `sharingRooms`、`sharingInvites`、`sharingUsers`、`sharingConfig`を削除するcommandを実行した
  （`delete`。`sharingInvites`の1回目は、終了時にCLIが異常終了した。4つとも、もう一度実行して成功で
  終了した）。CLIは削除した件数を表示しないので、削除の後の状態はconsoleで見る。利用者がconsoleの
  「データ」で、collectionが1つも残っていないことを確かめた（2026-12-12）。
- 両方のbrowserで、`localhost:4195`の保存領域（IndexedDB、localStorage、sessionStorage、cache、
  service worker）を消した。アプリのloginの状態も、ここで消える。Googleのloginには触れていない。
- 一時作業ツリーとbuildの出力を消し、previewを止めた。
- Firebase Authenticationには、loginした2つのaccountのuserが残る。consoleの「Authentication」で
  消せる。

## 2回目: loginの後の画面の操作性（2026-12-12）

1回目で見ていなかった、loginの後の画面のkeyboard、focus、狭い幅、zoomを見た。

### 条件

- 対象: 1回目の修正をcommitしたもの。確認の途中で3件の不具合を直し、buildし直した。
- build、配信、serverの準備は、1回目と同じ。
- browser: アプリ内のbrowserだけ。利用者が、1つのGoogle accountでloginした（host）。
- data: 作り物のevent「共有確認用イベント」（5件）と、そこから作ったroom 1つ。
- 幅: 通常の幅、320×640、512×384（200% zoomに当たる幅）。
- 参加previewは、2つ目のaccountが要るので見ていない。screen readerでは見ていない。

### 結果

| 確認                                                                                         | 結果         |
| -------------------------------------------------------------------------------------------- | ------------ |
| loginから戻った後、共有の画面が開き、focusが見出し「共有」にある                               | 通過         |
| Tabとshift+Tabが、dialogの中だけを回る（一覧、作成の確認、room、取り込み）                     | 通過         |
| Enterだけで、作成の確認を開き、nicknameを入れて、roomを作れる                                  | 通過         |
| 画面が切り替わった後、focusがdialogの中にあり、Escで閉じられる                                 | 修正後に通過 |
| 閉じた後、focusが、開いたbutton（「共有を開く」）へ戻る                                        | 通過         |
| 確認（終了、結び付けの解除、招待の作り直し）を開くと、focusが「やめる」にあり、buttonが見える | 修正後に通過 |
| 確認を「やめる」で閉じると、focusが、確認を開いたbuttonへ戻る                                  | 修正後に通過 |
| 画面が切り替わった後、次の画面が先頭から表示される                                             | 修正後に通過 |
| 結び付けを外す→accountのroomを開く→取り込みの画面→同じ品目を持つeventへ結び付ける（keyboard） | 通過         |
| hostの終了（keyboard）。一覧へ戻り、accountのroomの一覧からも消える                            | 通過         |
| 320×640: 横scrollなし、画面の端を越える部品なし、buttonと入力欄の高さ44px以上                  | 通過         |
| 512×384: 横scrollなし、「閉じる」が見える                                                      | 通過         |
| QRに名前（「招待のQRコード」）、招待のURLの欄にlabelがある                                     | 通過         |
| consoleにCSPの違反とerrorが出ない                                                              | 通過         |

512×384では、内容の見える高さが170pxほどで、QR（224px）の全体が一度に見えない（直していない。URLの
copyが代わりになる）。

### 見つけて直した不具合

1. 画面が切り替わるたびに、focusがdialogの外（page）へ落ちた。押したbuttonが画面から消えるためで
   ある。その状態ではEscが効かない（Tabを1回押せば、dialogの最初のbuttonへ戻る）。focusがpageへ
   落ちたら、見出しへ戻すようにした。
2. 画面の中の確認を開いたときも、focusがpageへ落ちた。512×384では、確認のbuttonが2つともscrollの
   外に隠れた。確認を開いたら「やめる」へfocusを置き、確認を見える位置へ出すようにした。「やめる」を
   押すと、確認を開いたbuttonへfocusを戻す。
3. 画面が切り替わっても、前の画面のscrollの位置が残り、次の画面が途中から表示された。先頭から表示
   するようにした。

### 後始末

- hostがroomを終了した後、rulesを全拒否へ戻した（`deploy-deny-all`。成功で終了）。
- `sharingRooms`、`sharingInvites`、`sharingUsers`、`sharingConfig`を削除するcommandを実行した
  （4つとも成功で終了）。CLIは削除した件数を表示しないので、削除の後の状態はconsoleで見る。
  利用者がconsoleの「データ」で、collectionが1つも残っていないことを確かめた（2026-12-12）。
- アプリ内のbrowserの`localhost:4195`の保存領域を消し、tabを閉じた。Googleのloginには触れていない。
- 一時作業ツリーとbuildの出力を消し、previewを止めた。
