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
  終了した）。CLIは削除した件数を表示しないので、削除の後の状態はconsoleで見る。
- 両方のbrowserで、`localhost:4195`の保存領域（IndexedDB、localStorage、sessionStorage、cache、
  service worker）を消した。アプリのloginの状態も、ここで消える。Googleのloginには触れていない。
- 一時作業ツリーとbuildの出力を消し、previewを止めた。
- Firebase Authenticationには、loginした2つのaccountのuserが残る。consoleの「Authentication」で
  消せる。
