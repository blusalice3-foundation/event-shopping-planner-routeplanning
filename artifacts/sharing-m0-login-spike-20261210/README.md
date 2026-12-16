# M0: login方式と通信先、rulesの参照回数の確認用page

共有機能の計画（`docs/sharing-feature-plan.md` 5.1）でM0に残っている、次の2項目を確かめるための、
appとは別の小さなpageである。appのbuildには含まれない。

- login方式の実機確認（設計7.1、`SHR-DEC-015`）と、実際の通信先の確認（設計7.5、`SHR-DEC-016`）
- 実際のFirestoreで、rulesの参照回数の数え方がemulatorと同じであること（protocol 6.3）

## 確かめること

| 項目 | pageでの見え方 |
| --- | --- |
| Googleのlogin画面へ移って、戻ってこられる | 「2. Google でログイン」の記録が1行増える |
| install済みPWAで、PWAの中へ戻ってくる | 記録の「install 済み（standalone）→ install 済み（standalone）」 |
| 移る前に置いた控え（`sessionStorage`）が、戻った後も残っている | 記録の「控えが残っていた」 |
| stateとnonceの照合 | 記録の「state 一致」「nonce 一致」 |
| `openid`だけのID tokenを、Firebaseが受け付ける | 記録の「Firebase の login: 成功」 |
| そのとき、Firebaseにmail addressと名前が保存されない | 記録の「メールアドレスの保存: いいえ」 |
| Auth tokenの更新 | 記録の「token の更新: はい」 |
| reloadの後もloginが続く | 結果の`sessionRestoredOnLoad` |
| 通信先が設計7.5の3つだけである | 「3. 通信先」に「予定に無い通信先」が出ない |
| 予定しているCSPで止まる通信がない | 「予定している CSP で止まる通信」が「ありません。」 |
| rulesの参照回数の数え方 | 「4. rules の参照回数」の11件が、すべて「emulator と同じ」 |

予定しているCSPは、今のappのCSP（`config/csp-policy.json`）の`connect-src`へ、設計7.5の3つを足した
ものである。pageの配信時に、止めずに報告だけする形（`Content-Security-Policy-Report-Only`）で付けている。

## 値の扱い

- test用projectの接続設定は、repositoryの外のfileから読む。既定の場所は
  `%USERPROFILE%\esp-sharing-test-firebase.env`で、`名前=値`の行を5つ書く
  （`VITE_FIREBASE_API_KEY`、`VITE_FIREBASE_AUTH_DOMAIN`、`VITE_FIREBASE_PROJECT_ID`、
  `VITE_FIREBASE_APP_ID`、`VITE_SHARING_GOOGLE_CLIENT_ID`）。場所は環境変数`ESP_SHARING_TEST_CONFIG`で変えられる。
- buildの出力（設定の値を含む）も、repositoryの外（一時folderの`esp-sharing-m0-login-spike-dist`）へ書く。
- 結果には、mail address、名前、user ID、tokenを入れない。有無と件数だけを記録する。
- 結果は、pageからPCの配信program（同じ配信元の`/__spike-result`）へ送られ、一時folderの
  `esp-sharing-m0-login-spike-results`へ保存される。外部へは送らない。

## file

| file | 内容 |
| --- | --- |
| `index.html`、`main.js`、`style.css`、`manifest.webmanifest` | page本体 |
| `vite.config.mjs` | build、配信（4195番）、結果の受け取り |
| `probe.rules` | 参照回数の確認の間だけ公開するrules。`../sharing-m0-rules-spike-20261210/probe.mjs`と同じ11件 |
| `deny-all.rules` | 確認の後に戻す、全拒否のrules |

## 手順

準備（利用者）:

1. 接続設定のfileを作る（上の「値の扱い」）。
2. Google Cloud consoleの「API とサービス」→「認証情報」で、「Web client (auto created by Google Service)」を
   開く。「承認済みの JavaScript 生成元」へ`http://localhost:4195`を、「承認済みのリダイレクト URI」へ
   `http://localhost:4195/`（末尾の`/`まで）を足して保存する。反映に数分かかることがある。
3. Firebase consoleの「Firestore Database」→「ルール」へ`probe.rules`の内容を貼り、公開する。

buildと配信:

```powershell
node node_modules/vite/bin/vite.js build --config artifacts/sharing-m0-login-spike-20261210/vite.config.mjs
```

```powershell
node node_modules/vite/bin/vite.js preview --config artifacts/sharing-m0-login-spike-20261210/vite.config.mjs
```

PCのChrome:

1. `http://localhost:4195/`を開く。「設定」が「5つとも形式に合っています」であることを見る。
2. 「本人の識別だけ（openid）」のまま「Google のログイン画面へ移る」を押し、loginする。
3. 戻ってきたら、記録の行と「3. 通信先」を見る。
4. `openid`で「Firebase の login: 失敗」になった場合は、「メールアドレスを含める」でもう一度試す。
5. pageをreloadして、「ログイン中です」と出ることを見る。
6. 「参照回数を確かめる」を押し、終わるまで待つ（1分ほど）。

Androidのinstall済みPWA:

1. 端末でUSBデバッグを有効にし、PCへつなぐ。
2. PCで`adb reverse tcp:4195 tcp:4195`を実行する。
3. 端末のChromeで`http://localhost:4195/`を開き、browserのまま、上の2〜3を行う。
4. Chromeのmenuからinstallする（「アプリをインストール」または「ホーム画面に追加」）。
5. home画面から開き、「開き方」が「install 済み」であることを見てから、上の2〜3と5を行う。

後始末（利用者）:

1. Firebase consoleのrulesを`deny-all.rules`の内容へ戻し、公開する。
2. 端末からinstallしたpageを消す。Google Cloud consoleへ足した2つのURLは、M3でも使うなら残す。

## 結果（2026-12-10）

test用projectで実行した。記録は、このfolderの`results-*.json`にある（mail address、名前、user ID、tokenを
含まない）。文書への反映は、設計7.1・7.2・7.5・16.1、要件8.1、protocol 6.3、計画5.1にある。

| file | 環境 | 内容 |
| --- | --- | --- |
| `results-pc-chrome.json` | PCのChrome 158（Windows） | login 1回、reload、rulesの参照回数 2回 |
| `results-android-chrome-run1.json` | AndroidのChrome 158。pageをinstallした後 | Chromeのtabで始めたlogin 1回、installした画面で始めたlogin 1回 |
| `results-android-chrome-run2.json` | 同じ端末。pageを消してからやり直した | 未installのbrowserでlogin 1回、installした画面でlogin 1回、それぞれreload |

- `openid`だけのID tokenで、Firebaseのloginが成功した。mail address、名前、画像は、ID tokenにも
  Firebaseのuserにも入らなかった（全5回）。
- state、nonce、発行先の照合は、全5回で一致した。Auth tokenの更新と、reloadの後のloginの維持も成功した。
- 未installのbrowserと、installした画面の中では、移る前の控え（`sessionStorage`）が戻った後も残っていた。
- install済みの端末のChromeのtabで始めたloginは、installした画面へ戻り、`sessionStorage`の控えは消えた
  （`localStorage`の控えは残った）。run1の1回目である。
- 通信先は、設計7.5の3つだけだった。PCでは`http://local.adguard.org`も記録されたが、PCの広告blockの
  programがpageへ差し込む通信であり、Androidでは出なかった。
- 予定しているCSPで止まる通信は、なかった。
- rulesの参照回数は、11件すべてがemulatorと同じ結果だった（2回）。

pageの不備（結果の読み方に関わるもの）:

- 記録は、端末で共通の置き場に1つだけ持ち、開いている画面がそれぞれ上書きする。そのため、run2の記録には、
  run1の2回目のlogin（installした画面で始めたもの）が残っていない。run1のfileには残っている。
- run1の時点では、reloadだけでは結果を送らなかった。run1の`sessionRestoredOnLoad`は、手で送り直した
  ときの値である。その後、reloadのたびに送るように直した（`plainLoads`）。

## うまくいかないとき

- 「アクセスをブロック」（`redirect_uri_mismatch`）: 手順2のURLが完全一致していない。末尾の`/`、`http`、
  port番号を見る。
- 「このアプリは Google の審査プロセスを完了していません」など、accountを選べない: Google Cloud consoleの
  「OAuth 同意画面」で、公開状態と、test用のuserの登録を見る。
- 「参照回数を確かめる」が「準備に失敗しました（permission-denied）」: `probe.rules`が公開されていない。
- 結果を「PC へ送れませんでした」: `adb reverse`が切れている。「結果をコピー」を使う。
