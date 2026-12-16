# M2: protocolどおりのrulesを、実際のFirestoreで確かめる

共有機能の計画（`docs/sharing-feature-plan.md` 5.3）でM2に残っていた、test用projectでの確認の資材と
結果である。appのbuildには含まれない。

同じ確認（`cases.mjs`の83件）を、Firestoreのemulatorとtest用projectの両方で実行し、1件ずつ結果を
比べる。どちらも、repositoryのrules（`firebase/firestore.rules`）を使う。

## file

| file                                | 内容                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------- |
| `cases.mjs`                         | 確認の内容。4つの段階（A〜D）。作り物のdataだけを書き、最後に消す           |
| `emulator-run.mjs`                  | emulatorで実行する（Node）                                                  |
| `index.html`、`main.js`、`style.css` | test用projectで実行するpage（browser。Google loginは利用者が行う）          |
| `vite.config.mjs`                   | pageのbuild、配信（4195番）、結果の受け取り                                 |
| `project-cli.mjs`                   | Firebase CLIでのdeploy、全拒否への戻し、文書の削除（project IDを表示しない） |
| `compare.mjs`                       | emulatorの結果とtest用projectの結果を比べる                                 |
| `results-emulator.json`             | emulatorでの結果                                                            |
| `results-test-project.json`         | test用projectでの結果（2026-12-11）                                         |

## 値の扱い

- test用projectの接続設定は、repositoryの外のfile（既定は`%USERPROFILE%\esp-sharing-test-firebase.env`）から
  読む。buildの出力（設定の値を含む）も、repositoryの外（一時folder）へ書く。
- 結果には、mail address、名前、user ID、token、project IDを入れない。roomと招待のIDも入れない。
- `project-cli.mjs`は、出力の中のproject IDとaccountの名前を置き換えてから表示する。

## 段階

| 段階 | account      | 前提                               | 内容                                                             |
| ---- | ------------ | ---------------------------------- | ---------------------------------------------------------------- |
| A    | host         | `sharingConfig/runtime`が全gate OFF | 受付の文書のread、clientからのwriteの拒否、roomの作成の拒否      |
| B    | host         | 3つのgateがON                      | roomの作成、item、文字数、日ごとの設定、地図、route、公開、購入 |
| C    | 2人目        | Bの後                              | 参加の前の拒否、参加、memberの操作と拒否、退出、退出の後の拒否  |
| D    | host         | Bの後                              | 終了、終了の後の拒否、書いた文書の削除                           |

## 手順

emulator:

```powershell
node scripts/sharing/run-firestore-emulator.mjs -- node artifacts/sharing-m2-real-check-20261211/emulator-run.mjs
```

test用project（deployと実際の書込は、利用者の了承を得てから行う。CLIのloginは利用者が行う）:

1. `node artifacts/sharing-m2-real-check-20261211/project-cli.mjs deploy-rules`で、rulesとindex定義を
   deployする。
2. consoleで`sharingConfig/runtime`を、`firebase/sharing-runtime.initial.json`の値で作る。
3. pageをbuildして配信する（下のcommand）。PCのChromeで`http://localhost:4195/`を開き、loginして、
   段階Aを実行する。
4. consoleで3つのgateをtrueにし、段階Bを実行する。
5. 別のaccountでloginし直して段階Cを実行し、hostのaccountへ戻って段階Dを実行する。
6. `project-cli.mjs deploy-deny-all`でrulesを全拒否へ戻し、`project-cli.mjs delete <path>`で、
   `sharingRooms`、`sharingInvites`、`sharingUsers`、`sharingConfig`に残った文書を削除する。
7. pageが送った結果（一時folderの`esp-sharing-m2-real-check-results`）を`compare.mjs`へ渡す。

```powershell
node node_modules/vite/bin/vite.js build --config artifacts/sharing-m2-real-check-20261211/vite.config.mjs
```

```powershell
node node_modules/vite/bin/vite.js preview --config artifacts/sharing-m2-real-check-20261211/vite.config.mjs
```

Google側のclientには、M0のpageと同じ`http://localhost:4195`と`http://localhost:4195/`が登録されている
必要がある（`../sharing-m0-login-spike-20261210/README.md`の手順2）。

## 結果（2026-12-11）

- emulator: 83件すべてが想定どおりだった。
- test用project（PCのChrome 158、Firebase SDK 13.5.0）: 83件すべてが、emulatorと同じ結果だった
  （許可46件、拒否37件。`compare.mjs`で比べた）。段階Cは、2人目のaccountで実行した。
- `results-test-project.json`の最初の記録（段階A、2件で停止）は、rulesをdeployする前に実行した
  ものである。全拒否のrulesのため、受付の文書のreadが拒否されて止まった。比べる対象は、段階ごとの
  最後の記録である。
- 時間は、1回だけの値である。100件のtransaction（5.4秒）は、100件を1件ずつ順に読んでいる。
- 確認の後、rulesを全拒否へ戻し、上の4つのpathを削除するcommandを実行した（成功で終了）。CLIは
  削除した件数を表示しないので、削除の後の状態は、consoleで見る。利用者がconsoleの「データ」で、
  databaseにcollectionが1つも残っていないことを確かめた（2026-12-11）。
- index定義の、索引から外す指定は、test用projectに残っている。

文書への反映は、protocol 2章・3.11・6.3・10章、計画5.3・8.2、検証計画2章・8章、運用計画3章にある。

## 含まれないもの

- `firebase/tests/`の200件の試験（emulatorだけで実行する）。
- 期限切れ、同時の参加、hostによるremove、招待の再発行。
- 400件・500件のbatch、200件・300件のtransaction。
- read／write回数の実測（M6）。
