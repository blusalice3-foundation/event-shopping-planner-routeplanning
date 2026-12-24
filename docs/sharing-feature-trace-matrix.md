# 共有・連携機能 要件trace matrix

> 状態: 初版（2026-12-10。M1の完了時点）。M2とM3で追加した試験を反映した（2026-12-11）。M4で追加した試験を
> 反映した（2026-12-12）。M4bとM5で追加した試験と、M5の決定（実行計画5.6）で足した試験を反映した（2026-12-14）。
> M6で追加した試験を反映した（2026-12-14）。他のmemberの実行列の印とfilter（`SHR-MARK-*`）の8件を
> 足した（2026-12-17）。別の端末での復旧（`SHR-DEV-*`）の5件を足した（2026-12-17。16章）。memberによる
> itemの追加（`SHR-ADD-*`）の12件と、実行列のitemの受け渡し（`SHR-HAND-*`）の18件を足した（2026-12-17。
> 17章、18章。`sharing-fs-v3`。rulesとrulesの試験、追加のclientの土台とその試験を、2026-12-17に作った。
> 同じ日に、1件ずつの追加の見分け方と、端末の控えの試験を足し、追加の画面と、その試験を作った。
> 受け渡しのclientは、申し出の読み書き、状態の計算、監視、端末の記録と、その試験まで作った（18章の
> 「段4で作った試験」）。端末の実行列を変える口と、その試験も作った（18章の「段5で作った試験」）。
> 受け渡しの画面は、未実装）
>
> [検証計画](./sharing-feature-verification.md) 5章の付表である。[要件](./sharing-feature-requirements.md)の
> 要件IDを1行ずつ、受入方法へ対応させる。試験の結果は書かない（結果は、対象commitと環境を特定できる
> release記録に置く）。

## 1. 読み方

- 対象は、要件の4章から6章の165件である（2026-12-17に、4.12の`SHR-MARK-*`の8件と、4.13の
  `SHR-DEV-*`の5件を足した。それまでは122件。同じ日に、4.14の`SHR-ADD-*`の12件と、4.15の
  `SHR-HAND-*`の18件を足した。それまでは135件）。決定の記録（`SHR-DEC-*`）は、要件ではないので含めない。
- 「期待結果」は、検証計画の節の番号である。その節の箇条が、期待結果の正本である。
- 試験case IDは、要件IDから機械的に作る。`SHR-FLG-001`の自動試験は`A-FLG-001`、手動試験は`M-FLG-001`と
  する。1つのcaseが複数の試験fileや手順にまたがってよい。試験を書くときは、試験名かcommentに要件IDを
  入れて、この表から辿れるようにする。
- 「自動」は、repositoryのcommandで実行できる試験である。種別の意味:
  - unit、integration、worker: Vitest
  - rules: emulator上のrules試験（`firebase/tests/`。`npm run test:sharing-rules`）
  - emulator: clientのroom操作を、emulatorの実際のrulesに対して動かす試験
    （`npm run test:sharing-client`。M3で追加）
  - E2E: 複数のbrowser contextを使うbrowser試験（`tests/sharing-browser/`。
    `npm run test:sharing-browser`。M3の作成、招待、参加、取り込みの分を、2026-12-12に追加した。
    同期の分（`sharing-sync.spec.ts`）を、M4で追加した。地図とrouteの分
    （`sharing-maps-routes.spec.ts`）を、M4bで追加した。offline、lifecycleの分
    （`sharing-offline-lifecycle.spec.ts`）を、M5で追加した）
  - 既にある試験は、file名を書く。
- 「手動」は、人が画面や端末で確かめる確認である。「（利用者）」と書いたものは、実際のGoogle account、
  実機、test用projectのどれかが要り、利用者が行う。それ以外は、実装者がpreviewで行う。
- 「段階」は、その試験が揃うmilestoneである（[実行計画](./sharing-feature-plan.md) 5章）。自動試験の担当は、
  その段階の実装者とする。
- 「状態」は、検証計画1章の判定語で書く。
  - `NOT RUN`: 試験があり、実行できる。release候補のcommitでは、まだ判定していない。
  - `PASS`: release候補のcommit（`d983eb8`と、改めた後の`19abf29`）で、その行の試験をすべて実行し、通った（2026-12-15。
    環境は、開発機のunit／integration／worker、Firebaseのemulator、emulatorにつないだChromium）。
    自動試験だけで確かめる行（「手動」が「―」の行）に限って付けた。下の「release候補での判定」。
    例外は`SHR-FLG-004`で、手動の確認も`19abf29`のbuildで行ったので、付けた（下の「G1の残りの手動の
    確認」）。2026-12-16に、同じ理由で、`SHR-FLG-003`、`SHR-JOIN-001`、`SHR-LIFE-002`、`SHR-LIFE-007`、
    `SHR-UX-009`にも付けた（下の「G3〜G6の、test用projectでの確認」。環境は、test用project、実際の
    Google login、desktop Chrome、desktop Edge、Android）。同じ日に、`SHR-NFR-001`にも付けた（下の
    「性能の測定の2回目」。利用者の決定による）。同じ日に、`SHR-JOIN-002`、`SHR-JOIN-008`、`SHR-SEC-008`、
    `SHR-SEC-009`にも付けた（下の「devtoolsでの確認」。環境は、test用projectと、desktop Chrome）。
  - `NOT RUN`（一部）: 要件の一部だけに試験がある。残りは`NOT AVAILABLE`である。
  - `NOT AVAILABLE`: 実装または試験の基盤が、まだない。
- M1で追加した試験は、commit `b4088bb`で通っている。これは開発中の確認であり、release gateの`PASS`には
  数えない。
- M2で追加したrulesの試験は、emulatorで通っている。これも開発中の確認であり、release gateの`PASS`には
  数えない。rulesの試験が確かめるのは、serverが受け付ける／拒否する内容である。同じ要件のclient側の
  動き（表示、再試行など）は、その行の他の種別の試験で確かめる。
- M2で追加したemulatorでの測定（`npm run measure:sharing-emulator`）は、件数と、read／writeの回数を測る。
  時間と、実際のFirestoreでの回数は、測っていない。このため`SHR-NFR-002`と`SHR-NFR-009`は、`NOT RUN`（一部）
  とする。測定は、M4で変えた受信の方式を、まだ反映していない（運用計画8.6）。
- M4で追加した試験（同期、競合、「誰が」の表示、通知）は、unit、integration、emulator、E2Eで通っている。
  これも開発中の確認であり、release gateの`PASS`には数えない。
- M4bで追加した試験（地図・hall・日ごとの設定の配布と反映、memberの入口、routeの送信と閲覧、退出と
  終了でのrouteの削除）は、unit、worker、integration、emulator、E2Eで通っている。これも開発中の確認で
  あり、release gateの`PASS`には数えない。rulesは変えていない（M2の`rules-maps-routes.test.mjs`の
  まま）。共有中の性能は、測っていない。実際の大きさの地図での確認、実機での確認は、まだない
  （removeのときのrouteの削除は、M5で作った）。
- M5で追加した試験（outbox、結果不明、止まったroom、server gate、無料枠の超過の後の待ち、jitter、
  切断に気づく合図、招待の停止、memberのremove、終了の削除のやり直し）は、unit、integration、
  emulator、E2Eで通っている。これも開発中の確認であり、release gateの`PASS`には数えない。rulesは
  変えていない。E2Eの「通信が切れた」は、emulatorへのrequestを止めて模擬している（実際の回線の
  切断、sleep、PWAのbackgroundからの復帰は、手動の行のままである）。診断の出力（`SHR-NFR-005`）は、
  M5の実施項目に無く、作っていない。`SHR-MAP-008`の退出とremoveの後の分の試験は、足していない
  （どちらも、M6で足した。次の項）。
- M6で追加した試験（2026-12-14）: 同時に走らせて競合させる試験（`sharingRaces.emulator.test.ts`。
  検証計画8.4）、`SHR-MAP-008`の退出とremoveの後の分（`sharing-maps-routes.spec.ts`）、診断の出力
  （`SHR-NFR-005`。`diagnostics.test.ts`、`SharingPanel.integration.test.tsx`）、起動を止めた画面での
  fragmentの除去（`SHR-JOIN-002`。`launchFragment.test.ts`、`sharing-blocked-startup.spec.ts`、
  `tests/browser/recovery-launch-fragment.spec.ts`）、取り込みが失敗した後のfocus
  （`SharingMapDistribution.integration.test.tsx`）。通った検査は、実行計画5.7の実施記録にある。
  これも開発中の確認であり、release gateの`PASS`には数えない。rulesは変えていない。
- M6のtest用projectでの確認（2026-12-15。実行計画5.7の「承認の後に行った作業」の2）: 実際のGoogle
  accountとtest用projectで、3人の作成、参加、取り込み、購入の記録、価格と数量の変更、routeの送信、
  再読み込み、退出、終了を、commit `d4471f9`のbuildで1回通した。実際のFirestoreでの回数
  （`SHR-NFR-009`）は、この12分の利用の合計（read 1,540、write 379）だけを読んだ。5人での利用、1日を
  通した利用、時間（`SHR-NFR-002`）は、測っていない。これも開発中の確認であり、release候補のcommit
  での判定ではないので、手動の行の状態は変えていない。
- M6の、対象browserと実際の端末での確認と、停止手順のrehearsal（2026-12-15。実行計画5.7の「承認の
  後に行った作業」の6と7）: test用projectのHTTPSの配信先で、desktop Chrome、desktop Edge、Android
  Chrome、Androidのinstallした画面を、検証計画12章の項目で見た。3人のroomで、server gateの開閉
  （`M-FLG-003`）、全拒否のrulesへの切替と復帰、共有OFFのbuildの配信と、共有ONのbuildへの戻し
  （`M-NFR-004`）を行った。buildは、commit `2c2501d`と`2361f33`である。hostに外されたmemberが
  参加し直せない不具合を1件見つけ、`2361f33`で直した。これも開発中の確認であり、release候補の
  commitでの判定ではないので、手動の行の状態は変えていない。
- release候補での判定（2026-12-15。実行計画5.7の「release候補のcommitと、その上での検査」）: release
  候補は、commit `d983eb8`である。未commitの変更が無い作業ツリーで、unit、integration、worker
  （`npm run quality:local`の中）、rulesの試験（201件）、emulatorにつなぐclientの試験（40件）、共有の
  browser試験（21件）を実行し、どれも通った。この表に書いた自動試験のfileは、すべて、この中に入って
  いる（fileごとに、ある場所と、実行するcommandに入っていることを確かめた）。
  - 「手動」が「―」で、状態が`NOT RUN`だった50行は、`PASS`へ変えた。
  - 「手動」の確認がある行は、変えていない。手動の確認は、release候補のbuildでは行っていない
    （test用projectでの確認は、`d4471f9`、`2c2501d`、`2361f33`のbuildで行った。`2361f33`から
    `d983eb8`までに変わった製品のcodeは、止まった理由を調べる処理だけである）。自動試験の分は、
    これらの行でも、`d983eb8`で通っている。
  - `NOT RUN`（一部）と`NOT AVAILABLE`の行は、変えていない。
  - 既存の機能のbrowser試験（共有OFFのbuild。`SHR-LOC-001`の自動の一部）は、3回流した。1回目は
    portの取り合いで実行できず、2回目は1件が失敗し、3回目は通った（実行計画5.7）。`SHR-LOC-001`は、
    手動の確認がある行なので、状態は変えていない。
- release候補を改めた後（2026-12-15）: 利用者の決定で、起動の修正とService Workerの修正を取り込み、
  release候補を、commit `19abf29`に改めた（実行計画5.7）。`19abf29`でも、同じ検査（unit、
  integration、worker、rulesの試験201件、emulatorにつなぐclientの試験40件、共有のbrowser試験21件）を
  実行し、どれも通った。`PASS`の50行は、`19abf29`でも通っているので、そのままにした。既存の機能の
  browser試験（`SHR-LOC-001`の自動の一部）は、`19abf29`では、1回で通った（628件）。手動の確認が
  ある行は、変えていない。
- release候補のbuildでの短い確認（2026-12-15）: `19abf29`のbuildを、test用projectとHTTPSの配信先で、
  3人で短く確かめた（作成、参加、取り込み、購入の記録の同期、2回の更新、全拒否の間の表示と再開、
  退出、終了。どれも期待どおり。検証計画4章と、`artifacts/sharing-m6-recheck-20261215/README.md`）。
  手動の確認がある行は、その行の手動の確認の一部だけを行ったものなので、状態は変えていない
  （`NOT RUN`、または`NOT RUN`（一部）のまま）。`M-FLG-001`と`M-LOC-001`は、この時点では、行っていない。
- G1の残りの手動の確認（2026-12-15。上の短い確認の後）: `19abf29`の、共有OFFのbuildと共有ONのbuildを、
  手元で動かして、`M-FLG-001`、`M-FLG-004`、`M-LOC-001`、`M-NFR-001`を行った（開発機のChrome。作り物の
  data。loginと、共有の画面を開く操作は、行っていない。記録は
  `artifacts/sharing-m6-g1-manual-20261215/README.md`、検証計画4章、実行計画5.7）。どれも、期待どおり
  だった。
  - `SHR-FLG-004`は、自動試験も、手動の確認も、`19abf29`で行って通ったので、`PASS`へ変えた。
  - `SHR-FLG-001`と`SHR-LOC-001`は、`NOT RUN`（一部）のままにした。手動の確認は行ったが、同じcommitの
    共有OFFのbuildと共有ONのbuildが、Service Workerのcacheを共有する点を見つけた。その後、利用者の
    決定で、直さずに記録することになり、検証計画4章のG1は、`PASS`になった（実行計画5.7）。この2行の
    状態は、変えていない（「一部」の区分は、見直していない）。
  - `SHR-NFR-001`は、`NOT RUN`のままにした。既存の操作は行ったが、性能4群は、`19abf29`では測っていない
    （性能未確認）。
  - EdgeとAndroidでは、行っていない。
- G2〜G6の残りのうち、手元だけでできる確認（2026-12-15。上の確認の後）: `19abf29`の、emulator用の
  buildを、emulatorとPlaywrightのchromiumで動かし、確認用のscriptで、次の手動の確認の一部を行った
  （記録は`artifacts/sharing-m6-g2-g6-local-20261215/README.md`、検証計画4章、実行計画5.7）。どれも、
  期待どおりだった。
  - `M-OFF-005`（2つのtab）: 編集不可と理由、入力の拒否、引き継ぎ、再読み込みの後の同期。古い表示の
    まま引き継いだtabに「要確認」が出る点に気づいた（その後、利用者の決定で、直さずに記録することに
    なった。設計書11章、運用計画9章）。
  - `M-UX-001`（色以外での区別）: 同期済み、接続待ち、要確認、共有停止中の表示。結果不明と、上限の
    ための待機は、見ていない。
  - `M-UX-003`（keyboardでdialogを操作する）と、`M-UX-006`のうちkeyboardと狭幅: login、作成、招待、
    退出、終了。幅320pxと375px。縦横、reduced motion、地図とrouteの画面は、見ていない。
  - `M-LIFE-008`（終了の後にXLSXへ出力する）: memberの端末で、出力できた。中身は、見ていない。
  - `M-LIFE-002`（退出する）と`M-LIFE-006`（fallbackの手順）は、上の中で、退出と、終了の後の案内を
    通った。
  - 状態は、どの行も変えていない。行ったのは、それぞれの行の手動の確認の一部で、相手はemulator、
    操作はscriptである（人が、実際のaccountと端末で行った確認ではない）。`SHR-UX-003`と`SHR-UX-006`は、
    共有の画面を対象にした`test:a11y`の試験が無いので、`NOT AVAILABLE`のままである。
  - rulesの83件の照合の、emulatorの側と、共有中のService Workerの更新の試験も、`19abf29`で実行し、
    通った。どちらも、この表の自動試験の行には無い確認である。
- G2の、実際のFirestoreでの照合（2026-12-16）: `19abf29`のrulesをtest用projectへdeployし、同じ83件を、
  実際のFirestoreで実行した。83件すべてが、emulatorと同じ結果だった（検証計画4章と8.5、
  `artifacts/sharing-m6-g2-g6-test-project-20261215/README.md`）。検証計画4章のG2は、`PASS`になった。
  この表には、この照合だけを手動の確認とする行が無いので、行の状態は、変えていない。
- G3〜G6の、test用projectでの確認（2026-12-16）: `19abf29`のbuildを、test用projectのHTTPSの配信先に置き、
  実際のGoogle loginで、3人、3台（desktop Chrome、desktop Edge、Android）で確かめた（記録は
  `artifacts/sharing-m6-g2-g6-test-project-20261215/README.md`、検証計画4章・11章・12章・16章、実行計画
  5.7）。desktop Chrome（host）は、Claudeが操作して見た。EdgeとAndroidは、利用者が操作し、結果は、
  利用者の回答による。
  - その行の手動の確認を、`19abf29`のbuildで行い、期待どおりだった5行を、`PASS`へ変えた（自動試験は、
    `19abf29`で通っている）:
    - `SHR-FLG-003`（`M-FLG-003`）: 受付設定の3つを、それぞれ閉じて、開いた。送信、作成、参加が止まり、
      戻した後に、通った。
    - `SHR-JOIN-001`（`M-JOIN-001`）: EdgeはURL、AndroidはQRで、参加した。止めた招待と、作り直す前の
      招待では、参加できなかった。
    - `SHR-LIFE-002`（`M-LIFE-002`）: Edgeで、退出した（2回）。hostに、退出の通知が出て、人数が減った。
    - `SHR-LIFE-007`（`M-LIFE-007`）: Edgeで、cacheとstorageを消した後、再loginで、roomが出て、eventを
      取り込み直せた。
    - `SHR-UX-009`（`M-UX-009`）: Edgeで、logoutし、もう一度loginした。roomが「共有中」へ戻った。
  - 手動の確認の一部を行ったが、状態を変えていない行（残りがある、または、手動の確認の書き方と、
    行った内容が、ぴったりとは合わない）:
    - `M-ROOM-001`（実機で作成する）: 作成は、desktop Chromeで、Claudeが行った。Androidでは、作成して
      いない。
    - `M-JOIN-005`、`M-DATA-003`、`M-DATA-008`: 実際のaccountでの参加、行からの購入の記録、memberの
      端末で購入予定数量を変えられないことは、見た。ほかの導線と入口は、見ていない。
    - `M-SYNC-007`、`M-SYNC-008`: 「要確認」の画面で、「この端末の変更をもう一度送る」を選んだ（3台）。
      未送信の件数の表示は、見た。ほかの人の変更と重なった場合と、結果不明の表示は、見ていない。
    - `M-OFF-004`、`M-NFR-003`: Androidで、sleepと、別のappからの復帰を行った。installした画面を
      backgroundから戻す操作として、分けては行っていない。
    - `M-OFF-005`: Androidで、installした画面とChromeのtabの組み合わせを行った。desktopの2つのtabは、
      実際のprojectでは、行っていない。
    - `M-LIFE-006`、`M-LIFE-008`、`M-LIFE-010`、`M-NFR-007`: 期限切れのroomで、3台に、停止の表示と
      案内が出た。運用者のconsoleでの削除を、1回行った。削除の後、roomを作ったaccountが、一覧から
      外せなかった（期待と違った点。利用者の判断を待つ。検証計画16章）。XLSXへの出力は、行っていない。
      削除の中断と再実行は、行っていない。
    - `M-MAP-001`、`M-MAP-003`、`M-MAP-006`: 作り物の地図（4枚）の配布と、hostでの1枚の入れ替え
      （確認の画面を通した）を行い、memberの2台に届いた。実際の地図では、行っていない。表示位置と
      回転は、見ていない。
    - `M-ROUTE-002`、`M-ROUTE-006`: hostの地図の画面で、memberの回る順番（3件）と、最後の更新の時刻を
      見た。一覧では、見ていない。
    - `M-NFR-004`: 共有OFFのbuildへの差し替えと、共有ONへの戻しを行った。
    - `M-NFR-008`: 対象の3つのbrowserと端末で、検証計画12章の項目の多くを行った。Androidでのkeyboard
      など、残りがある。
    - `M-NFR-009`: 確認の前の使用量だけを読んだ（read 7,722、write 1,584、delete 1,422。1日の途中の
      値）。確認の後の値は、まだ読んでいない。
    - `M-UX-001`、`M-UX-003`、`M-UX-006`: 同期済み、共有停止中、要確認の表示を、実際のprojectで見た。
      Edgeで、keyboardでの共有の画面の開閉と、狭い幅を行った。
  - 行っていないもの: 5人での確認。性能（`SHR-NFR-001`、`SHR-NFR-010`、`SHR-NFR-011`、`SHR-ROUTE-004`。
    性能未確認）。低速な回線での実測（`M-NFR-002`）。devtoolsでの確認（`M-JOIN-002`、`M-JOIN-008`、
    `M-SEC-008`〜`M-SEC-011`）。consoleで文書の内容を確かめる確認（`M-SEC-012`）。診断の出力
    （`M-NFR-005`）。
- devtoolsでの確認（2026-12-16 09時台。`19abf29`の共有を有効にしたbuild、test用projectの配信先とFirestore、
  開発機のdesktop Chrome。記録は`artifacts/sharing-m6-devtools-20261216/README.md`、検証計画4章）: 上で
  「行っていないもの」に挙げた、devtoolsでの確認のうち、次を行い、期待どおりだった。
  - `M-JOIN-002`: 招待のlinkを開いた後の、address、履歴（戻って進める）、`document.referrer`。
    `SHR-JOIN-002`を`PASS`へ変えた。気づいた点が1件ある（browserの読み込みの計測記録に、開いたときの
    URLが、pageを閉じるか読み込み直すまで残る。利用者の決定で、記録して受け入れる。設計7.2）。
  - `M-JOIN-008`: 招待の秘密が、localStorage、sessionStorage、IndexedDBに無いこと。`SHR-JOIN-008`を
    `PASS`へ変えた。
  - `M-SEC-008`: consoleへの出力が0件であることと、通信先。`SHR-SEC-008`を`PASS`へ変えた。
  - `M-SEC-009`: 実際の通信先が、設計7.5の3つだけであること。`SHR-SEC-009`を`PASS`へ変えた（操作と
    読み取りは、Claudeが行った。Androidでは、見ていない）。
  - `M-SEC-010`: Cache Storageに、実際のFirebaseの応答が無いこと。`SHR-SEC-010`は、`NOT RUN`（一部）の
    ままにした（自動の欄の、emulatorを相手にした手での確認を、`19abf29`では、やり直していない）。
  - 行っていないもの: `M-SEC-011`（logoutの後の保存場所）、`M-SEC-012`（consoleで文書の内容を確かめる）、
    `M-NFR-005`（診断の出力）。EdgeとAndroidでの、同じ確認。
  - `M-NFR-009`: 確認の後の使用量を、利用者が読んだ（read 9,641、write 3,076、delete 2,697。3人・約2時間の
    確認を含む、1日の枠の途中の値）。5人・1日の利用での値は、測っていない。`SHR-NFR-009`は、`NOT RUN`
    （一部）のままである。
  - `M-NFR-008`のうち、Androidでのkeyboardは、利用者の指定（2026-12-16。`AGENTS.md`）で、確認の対象から
    外した。
- 性能の測定の1回目（2026-12-16）: `19abf29`の共有OFFのbuildで、`npm run test:browser:short`を実行した。
  一般機能のbrowser試験（`SHR-LOC-001`と`SHR-NFR-001`の自動の一部）が、3件失敗し（起動の待ちの時間切れ。
  開発機の全体が遅くなっていた1分ほどの間に起きた）、性能4群は、実行されなかった（記録は
  `artifacts/sharing-m6-performance-20261216/README.md`、検証計画4章）。`SHR-LOC-001`は`NOT RUN`（一部）、
  `SHR-NFR-001`は`NOT RUN`のままである（どちらも、もともと`PASS`ではない）。性能は、未確認のままである。
  検証計画4章のG1は、`FAIL`と書いた（扱いは、利用者の判断を待つ）。
- 性能の測定の2回目（2026-12-16）: 同じ条件でやり直し、全部通過した（一般機能のbrowser試験は628件。
  性能4群は、全144ケース・各5回で、証拠の検証は4群とも`passed`）。`19abf29`の共有OFFのbuildは、各5回の
  測定に合格した。`SHR-NFR-001`は、自動の検査（検証計画3章のcommandと、性能4群）も、手動の確認
  （`M-NFR-001`。2026-12-15）も、`19abf29`で行ったことになるが、1回目の失敗の扱いが決まっていないので、
  `NOT RUN`のままにした（G1の扱いと一緒に決める）。`SHR-NFR-010`、`SHR-NFR-011`、`SHR-ROUTE-004`
  （共有中の性能）は、測っていない（性能未確認）。
  - 決定（2026-12-16、利用者。2回目の結果を見たうえで）: 検証計画4章のG1を、`PASS`へ戻す。1回目の
    失敗の記録は、残す。これに合わせて、`SHR-NFR-001`を`PASS`へ変えた（検証計画3章のcommandと、性能
    4群の各5回の測定が、`19abf29`で通り、`M-NFR-001`も、`19abf29`のbuildで行った）。測ったのは、共有
    OFFのbuildである。`SHR-LOC-001`は、`NOT RUN`（一部）のままである（「一部」の区分は、見直して
    いない）。
- M3で追加した試験（login、作成、招待、参加、紐付け）は、unit、integration、emulatorで通っている。
  これも開発中の確認であり、release gateの`PASS`には数えない。画面の試験（integration）は、memory上の
  作り物のserverを使う。E2E（複数のbrowserとemulator。`tests/sharing-browser/sharing-rooms.spec.ts`）は、
  作成、招待、参加、取り込み、別の端末での取り直しの分を、2026-12-12に足した。E2Eに試験file名を書いた
  行が、その対象である。E2Eがまだない行は、`NOT RUN`（一部）のままにしてある。実際のGoogle accountと
  test用projectでの作成から終了までは、開発中の確認として1回通した（計画5.4）。release候補のcommitでの
  判定ではないので、手動の行の状態は変えていない。実機が要る確認は、まだ行っていない。
- `sharing-fs-v3`のrehearsal（2026-12-20。test用project。v3のclientは`0ca7087`。記録は
  `artifacts/sharing-v3-switch-rehearsal-20261220/README.md`、運用計画15.7、実行計画11.33）: 開発機の
  Chrome（host）と、AndroidのChrome（member）で、17章と18章の機能を、実際のFirestoreで1回通した
  （memberによる追加と、自分のitemの変更・削除。渡す、受ける、断る、取り消す、引き受けると任せる、
  「誰でも」、位置を決める画面、受託アイテムの一覧、限数の引継ぎ、退出と終了での申し出の削除）。
  `M-ADD-001`、`M-HAND-001`、`M-HAND-008`、`M-HAND-009`、`M-HAND-011`に当たる操作を含むが、開発中の
  確認であり、release候補のcommitでの判定ではない。操作は、Claudeが、scriptと、browserのタッチ入力で
  行った（利用者の、実際の指での操作ではない）。追加は、4つの入口のうち、追加の画面（「アイテム追加」）だけである（はじめ、listの「＋」と書いていた。訂正した）。
  手動の行の状態は、変えていない。`M-NFR-009`: 使用量を、利用者が読んだ（始める前は0。終わりは、
  read 746、write 289、delete 182。2台、約1時間半）。5人・1日の利用での値は、測っていない。

この表を変えるとき:

- 要件IDを足す、消す、分けるときは、同じ変更でこの表を直す。
- 試験を足したときは、file名を書き、状態を`NOT RUN`へ変える。
- 検証計画の節の番号を変えたときは、「期待結果」を直す。

## 2. 起動と既存機能の保護

| 要件ID        | 期待結果 | 自動                                                                                                                                                       | 手動                                                                 | 段階                                   | 状態              |
| ------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------- | ----------------- |
| `SHR-FLG-001` | 6.3      | `A-FLG-001`: unit、integration（`featureGate.test.ts`、`sharingBridge.test.ts`、`sharingSdkLoader.test.ts`、`AppSideMenu.integration.test.tsx`）           | `M-FLG-001`: gate OFFのbuildで、入口が出ず、通信がないことを確かめる | M1（Auth、listener、送信の分はM3〜M5） | `NOT RUN`（一部） |
| `SHR-FLG-002` | 6.3      | `A-FLG-002`: unit（`featureGate.test.ts`、`sharingBridge.test.ts`）                                                                                        | ―                                                                    | M1                                     | `PASS`            |
| `SHR-FLG-003` | 8.1、8.6 | `A-FLG-003`: rules（`rules-rooms.test.mjs`、`config.test.mjs`）                                                                                            | `M-FLG-003`: test用projectでgateを切り替える（利用者。16章）         | M2（手動はM6）                         | `PASS`            |
| `SHR-FLG-004` | 6.3、12  | `A-FLG-004`: unit、integration（`sharingClient.test.ts`、`SharingEntry.integration.test.tsx`。共有を開かない操作で、SDKを読み込まず、loginの画面が出ない） | `M-FLG-004`: gate ONのbuildを、共有を開かずに使う                    | M3                                     | `PASS`            |
| `SHR-LOC-001` | 6.3、7   | `A-LOC-001`: 既存のunit／integration／worker／browser試験、`useApplicationSnapshot.sharedEventTabs.integration.test.tsx`、`sharingDb.integration.test.ts`  | `M-LOC-001`: gate OFFとONのbuildで、既存の操作とXLSXの出し入れを行う | M1（共有中の分はM4）                   | `NOT RUN`（一部） |

## 3. 識別子とroom link

| 要件ID       | 期待結果 | 自動                                                                                                                                                                              | 手動                                                 | 段階                     | 状態              |
| ------------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------ | ----------------- |
| `SHR-ID-001` | 6.1、7   | `A-ID-001`: integration（`sharingRepository.integration.test.ts`、`sharingDb.integration.test.ts`）                                                                               | ―                                                    | M1                       | `PASS`            |
| `SHR-ID-002` | 6.1      | `A-ID-002`: unit、integration（`roomLink.test.ts`、`eventMutations.test.ts`、`sharingRuntime.integration.test.ts`、`SharingPanel.integration.test.tsx`）                          | `M-ID-002`: rename、delete、復元の後の表示を確かめる | M1                       | `NOT RUN`         |
| `SHR-ID-003` | 6.1、9   | `A-ID-003`: unit（`itemOps.regression.test.ts`、`shareability.test.ts`、`roomService.test.ts`）、rules（`rules-items.test.mjs`）、emulator（`roomService.emulator.test.ts`）、E2E | ―                                                    | M1（serverの分はM2、M3） | `NOT RUN`（一部） |
| `SHR-ID-004` | 6.1      | `A-ID-004`: unit（`itemOps.regression.test.ts`）                                                                                                                                  | ―                                                    | M1                       | `PASS`            |
| `SHR-ID-005` | 6.1、9   | `A-ID-005`: unit（`roomLink.test.ts`、`attachCandidates.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、E2E（`sharing-rooms.spec.ts`）                            | ―                                                    | M1（参加の分はM3）       | `PASS`            |
| `SHR-ID-006` | 6.1      | `A-ID-006`: unit（`shareability.test.ts`）、integration（`SharingFlows.integration.test.tsx`。作成前の案内）                                                                      | `M-ID-006`: 作成の画面で案内を確かめる               | M1（案内の画面はM3）     | `NOT RUN`         |
| `SHR-ID-007` | 6.1      | `A-ID-007`: unit、integration（`roomLink.test.ts`、`SharingPanel.integration.test.tsx`）、unit（`sharingSync.test.ts`）、E2E（`sharing-sync.spec.ts`）                            | ―                                                    | M1                       | `PASS`            |

## 4. room作成

| 要件ID         | 期待結果 | 自動                                                                                                                                                                                                      | 手動                                         | 段階   | 状態              |
| -------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------ | ----------------- |
| `SHR-ROOM-001` | 9        | `A-ROOM-001`: unit（`roomService.test.ts`、`sharingRoomActions.test.ts`）、emulator（`roomService.emulator.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、E2E（`sharing-rooms.spec.ts`） | `M-ROOM-001`: 実機で作成する（利用者。12章） | M3     | `NOT RUN`         |
| `SHR-ROOM-002` | 9、13    | `A-ROOM-002`: integration（`SharingFlows.integration.test.tsx`。作成の画面）                                                                                                                              | `M-ROOM-002`: 作成の画面の表示を確かめる     | M3     | `NOT RUN`         |
| `SHR-ROOM-003` | 8.2、8.3 | `A-ROOM-003`: rules（`rules-rooms.test.mjs`、`rules-members.test.mjs`）、unit（`roomService.test.ts`）、emulator（`roomService.emulator.test.ts`）、E2E                                                   | ―                                            | M2、M3 | `NOT RUN`（一部） |
| `SHR-ROOM-004` | 8.1、8.5 | `A-ROOM-004`: rules（`rules-rooms.test.mjs`）                                                                                                                                                             | ―                                            | M2     | `PASS`            |
| `SHR-ROOM-005` | 8.3、9   | `A-ROOM-005`: rules（`rules-rooms.test.mjs`）、unit（`roomService.test.ts`、`sharingRoomActions.test.ts`）、integration（`SharingFlows.integration.test.tsx`）                                            | ―                                            | M2、M3 | `PASS`            |

## 5. 招待と参加

| 要件ID         | 期待結果 | 自動                                                                                                                                                                                                                                                                                                                                                                              | 手動                                                         | 段階       | 状態              |
| -------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ---------- | ----------------- |
| `SHR-JOIN-001` | 8.2、9   | `A-JOIN-001`: rules（`rules-members.test.mjs`）、unit（`roomService.test.ts`、`encodeQr.test.ts`、`sharingRoomActions.test.ts`。招待を止める）、integration（`SharingFlows.integration.test.tsx`、`SharingEntry.integration.test.tsx`）、E2E（`sharing-rooms.spec.ts`、`sharing-offline-lifecycle.spec.ts`。止めた招待では参加できない）                                          | `M-JOIN-001`: URLとQRで参加する（利用者。12章）              | M2、M3、M5 | `PASS`            |
| `SHR-JOIN-002` | 12、14   | `A-JOIN-002`: unit（`inviteLink.test.ts`、`sharingLaunch.test.ts`。fragmentの読み取りと除去。`src/pwa/recovery/launchFragment.test.ts`、`recoveryRoot.test.ts`。起動を止めた画面での除去）、E2E（`sharing-rooms.spec.ts`。`sharing-blocked-startup.spec.ts`。起動を止めた画面。共有を無効にしたbuildでaddressを変えないことは、`tests/browser/recovery-launch-fragment.spec.ts`） | `M-JOIN-002`: 履歴、address bar、Refererを確かめる           | M3、M6     | `PASS`            |
| `SHR-JOIN-003` | 8.2      | `A-JOIN-003`: rules（`rules-members.test.mjs`）                                                                                                                                                                                                                                                                                                                                   | ―                                                            | M2         | `PASS`            |
| `SHR-JOIN-004` | 9        | `A-JOIN-004`: integration（`SharingFlows.integration.test.tsx`。人数は上限だけを表示する。2026-12-12決定）、E2E（`sharing-rooms.spec.ts`。狭い幅での表示と、keyboardだけでの参加を含む）                                                                                                                                                                                          | `M-JOIN-004`: 参加previewの表示を確かめる                    | M3         | `NOT RUN`         |
| `SHR-JOIN-005` | 8.1、9   | `A-JOIN-005`: rules（`rules-members.test.mjs`）、unit（`roomService.test.ts`、`roomDocuments.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、E2E                                                                                                                                                                                                                  | `M-JOIN-005`: 実際のGoogle accountで参加する（利用者。12章） | M2、M3     | `NOT RUN`（一部） |
| `SHR-JOIN-006` | 6.2、8.2 | `A-JOIN-006`: unit（`roomService.test.ts`、`serverErrors.test.ts`。原因の判定。満員と受付停止は区別しない。2026-12-12決定）、rules（`rules-members.test.mjs`）、integration（`SharingFlows.integration.test.tsx`）                                                                                                                                                                | ―                                                            | M2、M3     | `NOT RUN`（一部） |
| `SHR-JOIN-007` | 9        | `A-JOIN-007`: unit（`attachCandidates.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、E2E（`sharing-rooms.spec.ts`）                                                                                                                                                                                                                                              | ―                                                            | M3         | `PASS`            |
| `SHR-JOIN-008` | 9、14    | `A-JOIN-008`: unit（`sharingLaunch.test.ts`、`sharingClient.test.ts`、`sharingRoomActions.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、E2E（`sharing-rooms.spec.ts`。address barと、localStorage、sessionStorage、IndexedDBの走査）                                                                                                                            | `M-JOIN-008`: devtoolsで保存場所を確かめる                   | M3         | `PASS`            |
| `SHR-JOIN-009` | 8.2、10  | `A-JOIN-009`: rules（`rules-members.test.mjs`）、unit（`roomService.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、emulator（`sharingRaces.emulator.test.ts`。再発行と、古い招待での参加を同時に走らせる）                                                                                                                                                       | ―                                                            | M2、M3     | `PASS`            |
| `SHR-JOIN-010` | 9        | `A-JOIN-010`: unit（`attachCandidates.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、E2E（`sharing-rooms.spec.ts`）                                                                                                                                                                                                                                              | ―                                                            | M3         | `PASS`            |

## 6. 共有商品

| 要件ID         | 期待結果 | 自動                                                                                                                                                                                                                                                                                                                                                                          | 手動                                                   | 段階           | 状態              |
| -------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -------------- | ----------------- |
| `SHR-DATA-001` | 9、13    | `A-DATA-001`: integration（`SharingFlows.integration.test.tsx`。作成の画面）                                                                                                                                                                                                                                                                                                  | `M-DATA-001`: 共有前の表示を確かめる                   | M3             | `NOT RUN`         |
| `SHR-DATA-002` | 6.4、8.1 | `A-DATA-002`: rules（`rules-items.test.mjs`）、emulator（`sharingSync.emulator.test.ts`）、unit（`itemChangeGuard.test.ts`、`sharingSync.test.ts`）                                                                                                                                                                                                                           | ―                                                      | M2、M4         | `PASS`            |
| `SHR-DATA-003` | 6.4、9   | `A-DATA-003`: unit（`useApplicationSnapshot.sharedItemChanges.test.tsx`。拾う場所が1つであること）、E2E（`sharing-sync.spec.ts`。executeの行、focus mode、地図のpopupの編集）。一括の操作とeditのlistは、browserでは操作していない                                                                                                                                            | `M-DATA-003`: 各導線から購入の記録を変える             | M4             | `NOT RUN`（一部） |
| `SHR-DATA-004` | 6.1      | `A-DATA-004`: unit（`sharedItem.test.ts`。payload）                                                                                                                                                                                                                                                                                                                           | ―                                                      | M3             | `PASS`            |
| `SHR-DATA-005` | 8.1、8.5 | `A-DATA-005`: rules（`rules-items.test.mjs`）                                                                                                                                                                                                                                                                                                                                 | ―                                                      | M2             | `PASS`            |
| `SHR-DATA-006` | 8.4、9   | `A-DATA-006`: rules（`rules-items.test.mjs`）、emulator（`sharingSync.emulator.test.ts`）、unit（`sharingSync.test.ts`）                                                                                                                                                                                                                                                      | ―                                                      | M2、M4         | `PASS`            |
| `SHR-DATA-007` | 6.4      | `A-DATA-007`: unit（`externalItemChanges.test.ts`、`useApplicationSnapshot.sharedItemChanges.test.tsx`）、E2E（`sharing-sync.spec.ts`）                                                                                                                                                                                                                                       | ―                                                      | M4             | `PASS`            |
| `SHR-DATA-008` | 6.4      | `A-DATA-008`: unit（`itemEntryRules.test.ts`、`itemChangeGuard.test.ts`、`useApplicationSnapshot.sharedItemChanges.test.tsx`）、integration（`SharingItemEntry.integration.test.tsx`。行の数量、編集dialog、限数の入力、追加の画面）、E2E（`sharing-sync.spec.ts`。行の数量、地図のpopupの編集・追加・削除）。eventをまとめて書き換える操作は、保存の時点で止める（設計10.3） | `M-DATA-008`: memberの端末で入口が止まることを確かめる | M4             | `NOT RUN`         |
| `SHR-DATA-009` | 6.1      | `A-DATA-009`: unit（`shareability.test.ts`）、integration（`SharingFlows.integration.test.tsx`。作成前の表示）                                                                                                                                                                                                                                                                | `M-DATA-009`: 作成の画面で該当itemの表示を確かめる     | M1（表示はM3） | `NOT RUN`         |
| `SHR-DATA-010` | 6.1      | `A-DATA-010`: unit（`itemEntryRules.test.ts`。上限ちょうどと1つ超え、`itemChangeGuard.test.ts`。保存の時点）、integration（`SharingItemEntry.integration.test.tsx`。行の備考、編集dialog、限数の入力、追加の画面）                                                                                                                                                            | `M-DATA-010`: 入力欄で確かめる                         | M4             | `NOT RUN`         |

## 7. 同期、冪等性、競合

| 要件ID         | 期待結果 | 自動                                                                                                                                                                                                                                                         | 手動                                           | 段階   | 状態      |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | ------ | --------- |
| `SHR-SYNC-001` | 6.2、9   | `A-SYNC-001`: unit（`sharingSync.test.ts`）、E2E（`sharing-sync.spec.ts`）                                                                                                                                                                                   | ―                                              | M4     | `PASS`    |
| `SHR-SYNC-002` | 6.2、8.3 | `A-SYNC-002`: unit（`syncOperations.test.ts`）、rules（`rules-items.test.mjs`）                                                                                                                                                                              | ―                                              | M2、M4 | `PASS`    |
| `SHR-SYNC-003` | 8.3      | `A-SYNC-003`: rules（`rules-items.test.mjs`）、unit（`sharingSync.test.ts`。同じIDでの再送）                                                                                                                                                                 | ―                                              | M2、M4 | `PASS`    |
| `SHR-SYNC-004` | 8.3、10  | `A-SYNC-004`: unit（`sharingSync.offline.test.ts`。結果不明の操作を、同じoperation IDで送り直す）、emulator（`sharingSync.emulator.test.ts`。再読み込みの後。適用済みでも未適用でも1回だけ）                                                                 | ―                                              | M5     | `PASS`    |
| `SHR-SYNC-005` | 6.2、9   | `A-SYNC-005`: unit（`firebaseSharingApi.test.ts`。cache由来と書込待ちのsnapshotを渡さない、`sharingSync.test.ts`。listenerがcacheだけを持つ間は同期済みにしない）、emulator（`sharingSync.emulator.test.ts`）                                                | ―                                              | M4     | `PASS`    |
| `SHR-SYNC-006` | 8.4      | `A-SYNC-006`: rules（`rules-items.test.mjs`）                                                                                                                                                                                                                | ―                                              | M2     | `PASS`    |
| `SHR-SYNC-007` | 9        | `A-SYNC-007`: integration（`SharingSync.integration.test.tsx`）、E2E（`sharing-sync.spec.ts`）                                                                                                                                                               | `M-SYNC-007`: 競合の画面を操作する             | M4     | `NOT RUN` |
| `SHR-SYNC-008` | 6.2、10  | `A-SYNC-008`: unit（`sharingSync.test.ts`、`sharingSync.offline.test.ts`、`syncState.test.ts`）、integration（`SharingSync.integration.test.tsx`。結果不明の表示を含む）、E2E（`sharing-offline-lifecycle.spec.ts`。未送信が残る間は「同期済み」と出さない） | `M-SYNC-008`: 未送信と結果不明の表示を確かめる | M4、M5 | `NOT RUN` |
| `SHR-SYNC-009` | 6.2、8.1 | `A-SYNC-009`: unit（`syncOperations.test.ts`）、rules（`rules-items.test.mjs`）                                                                                                                                                                              | ―                                              | M2     | `PASS`    |
| `SHR-SYNC-010` | 8.1、9   | `A-SYNC-010`: rules（`rules-items.test.mjs`）、emulator（`sharingSync.emulator.test.ts`）、unit（`sharingSync.test.ts`）                                                                                                                                     | ―                                              | M2、M4 | `PASS`    |
| `SHR-SYNC-011` | 8.4      | `A-SYNC-011`: rules（`rules-items.test.mjs`）、emulator（`sharingSync.emulator.test.ts`）、unit（`sharingSync.test.ts`）                                                                                                                                     | ―                                              | M2、M4 | `PASS`    |
| `SHR-SYNC-012` | 6.2      | `A-SYNC-012`: unit（`syncOperations.test.ts`、`sharingSync.test.ts`）                                                                                                                                                                                        | ―                                              | M4     | `PASS`    |

## 8. offlineと複数tab

| 要件ID        | 期待結果 | 自動                                                                                                                                                                                                                                                                                                                    | 手動                                          | 段階                     | 状態              |
| ------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------ | ----------------- |
| `SHR-OFF-001` | 10       | `A-OFF-001`: unit（`sharingSync.offline.test.ts`。outboxへ入るのは購入の記録だけ。つながっていない間の商品内容の変更は、自動では送らない）、integration（`SharingSync.integration.test.tsx`）                                                                                                                           | ―                                             | M5                       | `PASS`            |
| `SHR-OFF-002` | 7        | `A-OFF-002`: integration（`sharingDb.integration.test.ts`、`sharingRepository.integration.test.ts`。outboxの保存と読み出し）、E2E（`sharing-offline-lifecycle.spec.ts`。共有databaseの`sharingOutbox`に残る）。SDKのofflineの書込queueに依存しないことの試験は、まだない                                                | ―                                             | M1、M5                   | `NOT RUN`（一部） |
| `SHR-OFF-003` | 8.3、10  | `A-OFF-003`: unit（`sharingSync.offline.test.ts`。timeout、応答喪失、遅れて届いた応答）、emulator（`sharingSync.emulator.test.ts`）、integration（`SharingSync.integration.test.tsx`。表示）                                                                                                                            | ―                                             | M5                       | `PASS`            |
| `SHR-OFF-004` | 10       | `A-OFF-004`: unit（`sharingSync.offline.test.ts`。reload、遅れたtimer、Auth更新、logoutと再login）、emulator（`sharingSync.emulator.test.ts`）、E2E（`sharing-offline-lifecycle.spec.ts`。reloadの後も同じoperation IDで1回だけ適用される）                                                                             | `M-OFF-004`: sleepとPWAの復帰（利用者。12章） | M5                       | `NOT RUN`         |
| `SHR-OFF-005` | 11       | `A-OFF-005`: unit、integration（`sharingTabLock.test.ts`、`sharingRuntime.integration.test.ts`、`eventEditGuard.test.ts`、`useApplicationSnapshot.eventEditGuard.test.tsx`、`useApplicationSnapshot.sharedEventTabs.integration.test.tsx`、`sharingBridge.test.ts`、`ShoppingItemCard.rendering.integration.test.tsx`） | `M-OFF-005`: 2つのtabで確かめる               | M1（送受信の分はM4、M5） | `NOT RUN`（一部） |
| `SHR-OFF-006` | 10       | `A-OFF-006`: unit（`sharingSync.offline.test.ts`、`outbox.test.ts`。止まった理由ごとの扱い）、emulator（`sharingSync.emulator.test.ts`。removeの後、server gateが閉じているとき）、E2E（`sharing-offline-lifecycle.spec.ts`。removeの後）                                                                               | ―                                             | M5                       | `PASS`            |
| `SHR-OFF-007` | 10       | `A-OFF-007`: unit（`sharingSync.offline.test.ts`。browserの合図は、serverへ確かめるきっかけにだけ使う。画面を開いている間の、90秒ごとの確認）                                                                                                                                                                           | ―                                             | M5                       | `PASS`            |

## 9. memberとroom lifecycle

| 要件ID         | 期待結果 | 自動                                                                                                                                                                                                                                                                                                                                                                                                                | 手動                                                   | 段階        | 状態              |
| -------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------- | ----------------- |
| `SHR-LIFE-001` | 9、13    | `A-LIFE-001`: integration（`SharingFlows.integration.test.tsx`。nicknameとroleだけ。最終確認時刻と接続の目安はM4）、E2E                                                                                                                                                                                                                                                                                             | `M-LIFE-001`: member一覧をscreen readerで確かめる      | M3、M4      | `NOT RUN`（一部） |
| `SHR-LIFE-002` | 8.1、9   | `A-LIFE-002`: rules（`rules-members.test.mjs`、`rules-items.test.mjs`）、unit（`syncState.test.ts`。未送信を送り終わるのを待つ）、integration（`SharingFlows.integration.test.tsx`。退出の確認に、未送信の件数を示す。送れる場面では、送ってから退出する。「要確認」が残っていれば、先に示す）、E2E（`sharing-maps-routes.spec.ts`。退出）、emulator（`sharingRaces.emulator.test.ts`。退出と送信を同時に走らせる） | `M-LIFE-002`: 退出する                                 | M2、M5      | `PASS`            |
| `SHR-LIFE-003` | 9        | `A-LIFE-003`: rules（`rules-rooms.test.mjs`、`rules-members.test.mjs`）、E2E                                                                                                                                                                                                                                                                                                                                        | ―                                                      | M2、M5      | `NOT RUN`（一部） |
| `SHR-LIFE-004` | 8.1、8.4 | `A-LIFE-004`: rules（`rules-rooms.test.mjs`、`rules-items.test.mjs`）、emulator（`sharingRaces.emulator.test.ts`。終了とpurchaseの変更を同時に走らせる）                                                                                                                                                                                                                                                            | ―                                                      | M2、M6      | `PASS`            |
| `SHR-LIFE-005` | 8.1      | `A-LIFE-005`: rules（`rules-items.test.mjs`、`rules-maps-routes.test.mjs`）                                                                                                                                                                                                                                                                                                                                         | ―                                                      | M2          | `PASS`            |
| `SHR-LIFE-006` | 10、16   | `A-LIFE-006`: unit（`sharingSync.offline.test.ts`。止まったroomへ自動で送らない）、integration（`SharingFlows.integration.test.tsx`。通信の失敗の後の案内。結び付けの解除とhostの終了は、送れる場面では送ってから行い、送れない場面では件数を示して確認する。「要確認」が残っていれば、先に示す）、E2E（`sharing-offline-lifecycle.spec.ts`。removeの後。未送信を送ってから結び付けを外す）                         | `M-LIFE-006`: fallbackの手順を行う                     | M5          | `NOT RUN`         |
| `SHR-LIFE-007` | 9、12    | `A-LIFE-007`: unit（`roomService.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、E2E（`sharing-rooms.spec.ts`）                                                                                                                                                                                                                                                                                     | `M-LIFE-007`: cacheを消した後に再loginする（利用者）   | M3          | `PASS`            |
| `SHR-LIFE-008` | 10、16   | `A-LIFE-008`: integration（`SharingFlows.integration.test.tsx`、`SharingSync.integration.test.tsx`。案内の表示）、E2E（`sharing-offline-lifecycle.spec.ts`。removeの後も、通信が切れている間も、端末のeventを変更できる）、既存の回帰試験（XLSX exportそのもの）。終了の後にexportする試験は、まだない                                                                                                              | `M-LIFE-008`: 終了の後にXLSXへ出力する                 | M5          | `NOT RUN`（一部） |
| `SHR-LIFE-009` | 8.4      | `A-LIFE-009`: rules（`rules-members.test.mjs`、`rules-maps-routes.test.mjs`）、unit（`roomService.test.ts`、`sharingRoomActions.test.ts`）、emulator（`sharingMapRouteSync.emulator.test.ts`、`sharingSync.emulator.test.ts`、`sharingRaces.emulator.test.ts`。removeと送信を同時に走らせる）、integration（`SharingFlows.integration.test.tsx`）、E2E（`sharing-offline-lifecycle.spec.ts`）                       | ―                                                      | M2、M5、M6  | `PASS`            |
| `SHR-LIFE-010` | 9、16    | `A-LIFE-010`: unit（`roomService.test.ts`。終了の削除と、止まった場所ごとのやり直し）、emulator（`sharingMapRouteSync.emulator.test.ts`。終了での削除）。期限切れroomの削除はM6                                                                                                                                                                                                                                     | `M-LIFE-010`: 期限切れroomの削除を行う（利用者。16章） | M4b、M5、M6 | `NOT RUN`（一部） |
| `SHR-LIFE-011` | 8.1、9   | `A-LIFE-011`: rules（`rules-rooms.test.mjs`）、unit（`roomService.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、E2E                                                                                                                                                                                                                                                                               | ―                                                      | M2、M3      | `NOT RUN`（一部） |

## 10. 状態表示とaccessibility

共有の画面の手動の確認は、loginの前の画面（共有の入口、loginの案内、招待URLの入力）だけを、開発中の
previewで行った（keyboard、focus、幅320px、200% zoomに当たる幅。計画5.4）。loginの後の画面（作成、
room、取り込み）は、test用projectで、keyboard、focus、幅320px、200% zoomに当たる幅を見た（計画5.4）。
参加previewの画面のこの確認と、screen readerでの確認（音声で聞く確認）は、まだである。このため、
`M-UX-003`、`M-UX-004`、`M-UX-006`は`NOT RUN`のままである。screen readerでの確認の手順は、検証計画
13.1にある。名前、役割、構造（読み上げに渡る内容）は、画面の試験の中で、axeで検査している
（`SharingFlows.integration.test.tsx`。8つの状態。色のcontrastは対象外）。共有の画面は、既存のdialogの部品を使っており、focusの
扱いはその部品による（開いた直後のfocusは、見出しへ置く）。画面が切り替わってfocusがpageへ落ちた
ときは、見出しへ戻し、内容を先頭から表示する。画面の中の確認は、開いたときに何も変えない答えへ
focusを置き、やめたときは、開いたbuttonへ戻す。共有の画面は、アプリ共通の保存の確認より1段下の層に置く
（取り込みの保存の確認が、上に出るようにするため）。共有の画面を対象にした`test:a11y`の試験
（実際のbrowserでのaxeの検査）は、まだない。

2026-12-16の画面の変更（設計13章の「2026-12-16に変えた画面」）: 同期の状態は、headerの上の帯では
なく、アイコンと、アイコンから開くパネルで示す。地図の画面の回る順番を表示する人は、右下の隅の
切り替えのbuttonで選ぶ。下の表と11章、12章の表の「同期の状態の表示」「通知」「routeの閲覧」は、
これらを指す。この2つと「別のタブで共有中」の表示には、読み上げ用の領域（`role="status"`、
`aria-live`）を置かない（利用者の決定。要件4.9の注）。`SHR-UX-004`の対象は、それ以外（入力欄のerror、
入口で断った理由、共有の画面の途中経過）である。`SHR-UX-008`の設定は、通知ではなく、アイコンの未読の
印を止める。

| 要件ID       | 期待結果 | 自動                                                                                                                                                                                                                                                                                                     | 手動                                                        | 段階   | 状態              |
| ------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------ | ----------------- |
| `SHR-UX-001` | 13       | `A-UX-001`: unit（`syncState.test.ts`）、integration（`SharingSync.integration.test.tsx`。同期の状態の表示。結果不明、上限のための待機、止まったroomを含む）                                                                                                                                             | `M-UX-001`: 色以外で区別できることを確かめる                | M4、M5 | `NOT RUN`         |
| `SHR-UX-002` | 10、13   | `A-UX-002`: unit（`syncState.test.ts`、`outbox.test.ts`）、integration（`SharingSync.integration.test.tsx`、`SharingFlows.integration.test.tsx`。未送信と結果不明の件数、止まった理由）                                                                                                                  | `M-UX-002`: screen readerで件数と理由を確かめる             | M5     | `NOT RUN`         |
| `SHR-UX-003` | 13       | `A-UX-003`: integration、`test:a11y`                                                                                                                                                                                                                                                                     | `M-UX-003`: keyboardでdialogを操作する                      | M3     | `NOT AVAILABLE`   |
| `SHR-UX-004` | 13       | `A-UX-004`: integration、`test:a11y`                                                                                                                                                                                                                                                                     | `M-UX-004`: screen readerで通知とerrorを確かめる            | M3〜M5 | `NOT AVAILABLE`   |
| `SHR-UX-005` | 9、13    | `A-UX-005`: integration（`SharingFlows.integration.test.tsx`、`SharingEntry.integration.test.tsx`）、E2E                                                                                                                                                                                                 | `M-UX-005`: URLをcopyして参加する                           | M3     | `NOT RUN`（一部） |
| `SHR-UX-006` | 12、13   | `A-UX-006`: `test:a11y`                                                                                                                                                                                                                                                                                  | `M-UX-006`: keyboard、200% zoom、狭幅、縦横、reduced motion | M6     | `NOT AVAILABLE`   |
| `SHR-UX-007` | 9、13    | `A-UX-007`: integration（`SharingSync.integration.test.tsx`）、E2E（`sharing-sync.spec.ts`）                                                                                                                                                                                                             | `M-UX-007`: 色以外で分かることを確かめる                    | M4     | `NOT RUN`         |
| `SHR-UX-008` | 9、13    | `A-UX-008`: unit（`sharingSync.test.ts`。通知、設定を選んでも通知を残すこと、設定の保存と読み込み）、integration（`SharingSync.integration.test.tsx`、`sharingRepository.integration.test.ts`、`sharingRuntime.integration.test.ts`）、E2E（`sharing-sync.spec.ts`。止めた設定が、再読み込みの後も有効） | `M-UX-008`: 通知がfocusを奪わないことを確かめる             | M4     | `NOT RUN`         |
| `SHR-UX-009` | 12       | `A-UX-009`: integration（`SharingEntry.integration.test.tsx`、`SharingFlows.integration.test.tsx`。accountの名前は表示しない。実行計画5.4）                                                                                                                                                              | `M-UX-009`: login、logout、再loginを行う（利用者）          | M3     | `PASS`            |

## 11. 地図とhallの共有

| 要件ID        | 期待結果  | 自動                                                                                                                                                                                                                                                                           | 手動                                                | 段階        | 状態              |
| ------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- | ----------- | ----------------- |
| `SHR-MAP-001` | 6.2b、9   | `A-MAP-001`: unit（`sharedMap.test.ts`、`mapCodec.test.ts`、`mapWrites.test.ts`、`roomService.test.ts`、`sharingMapRouteSync.test.ts`）、worker（`mapCodecProtocol.worker.test.ts`）、emulator（`sharingMapRouteSync.emulator.test.ts`）、E2E（`sharing-maps-routes.spec.ts`） | `M-MAP-001`: 実際の地図で配布と反映を確かめる       | M4b         | `NOT RUN`         |
| `SHR-MAP-002` | 8.1、9    | `A-MAP-002`: rules（`rules-maps-routes.test.mjs`）、unit（`itemEntryRules.test.ts`）、integration（`ItemEditDialog.sharedHall.integration.test.tsx`）、emulator（`sharingMapRouteSync.emulator.test.ts`）、E2E（`sharing-maps-routes.spec.ts`）                                | ―                                                   | M2、M4b     | `PASS`            |
| `SHR-MAP-003` | 9         | `A-MAP-003`: integration（`SharingMapDistribution.integration.test.tsx`）、E2E（`sharing-maps-routes.spec.ts`）                                                                                                                                                                | `M-MAP-003`: 置き換えの確認を操作する               | M4b         | `NOT RUN`         |
| `SHR-MAP-004` | 6.2b      | `A-MAP-004`: unit（`mapCodec.test.ts`、`sharedMap.test.ts`、`sharingMapRouteSync.test.ts`）、worker（`mapCodecProtocol.worker.test.ts`）、emulator（`sharingMapRouteSync.emulator.test.ts`）                                                                                   | ―                                                   | M4b         | `PASS`            |
| `SHR-MAP-005` | 6.2b、8.5 | `A-MAP-005`: unit（`mapCodec.test.ts`、`mapWrites.test.ts`、`roomService.test.ts`）、integration（`SharingMapDistribution.integration.test.tsx`）、rules（`rules-maps-routes.test.mjs`）、emulator（`sharingMapRouteSync.emulator.test.ts`。2つに分かれる地図）                | ―                                                   | M2、M4b     | `PASS`            |
| `SHR-MAP-006` | 6.2b、9   | `A-MAP-006`: unit（`externalMapLayout.test.ts`、`externalMapLayoutAdapter.test.ts`、`sharingMapRouteSync.test.ts`）、emulator（`sharingMapRouteSync.emulator.test.ts`）、E2E（`sharing-maps-routes.spec.ts`。hostの地図の選択が届く分）                                        | `M-MAP-006`: 表示位置と回転が保たれることを確かめる | M4b         | `NOT RUN`         |
| `SHR-MAP-007` | 9         | `A-MAP-007`: unit（`sharedMap.test.ts`、`roomService.test.ts`）、E2E（`sharing-rooms.spec.ts`、`sharing-sync.spec.ts`。地図を持たないevent。地図なしの日のE2Eはない）                                                                                                          | ―                                                   | M4b         | `NOT RUN`（一部） |
| `SHR-MAP-008` | 9         | `A-MAP-008`: E2E（`sharing-maps-routes.spec.ts`。終了の後、退出の後、removeの後。退出とremoveの後の分は、M6で足した）                                                                                                                                                          | ―                                                   | M4b、M5、M6 | `PASS`            |
| `SHR-MAP-009` | 9、13     | `A-MAP-009`: integration（`SharingFlows.integration.test.tsx`、`SharingMapDistribution.integration.test.tsx`）、E2E（`sharing-maps-routes.spec.ts`）                                                                                                                           | `M-MAP-009`: 作成の画面の表示を確かめる             | M3、M4b     | `NOT RUN`         |
| `SHR-MAP-010` | 10、15    | `A-MAP-010`: worker（`mapCodecProtocol.worker.test.ts`）、unit（`mapCodecClient.test.ts`、`sharingMapRouteSync.test.ts`、`syncState.test.ts`）、integration（`SharingMapStatus.integration.test.tsx`、`SharingMapDistribution.integration.test.tsx`）                          | `M-MAP-010`: 進み具合の表示と、その間の画面の反応   | M4b         | `NOT RUN`         |

## 12. memberごとのroute

| 要件ID          | 期待結果  | 自動                                                                                                                                                                                                                                                                        | 手動                                                                             | 段階       | 状態      |
| --------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------- | --------- |
| `SHR-ROUTE-001` | 6.2b、8.1 | `A-ROUTE-001`: unit（`sharedMap.test.ts`、`sharingMapRouteSync.test.ts`）、rules（`rules-maps-routes.test.mjs`）、emulator（`sharingMapRouteSync.emulator.test.ts`）                                                                                                        | ―                                                                                | M2、M4b    | `PASS`    |
| `SHR-ROUTE-002` | 6.2b、9   | `A-ROUTE-002`: unit（`routeView.test.ts`、`sharingMapRouteSync.test.ts`）、integration（`SharingRouteViewButton.integration.test.tsx`、`MapVisitListPanel.integration.test.tsx`）、emulator（`sharingMapRouteSync.emulator.test.ts`）、E2E（`sharing-maps-routes.spec.ts`） | `M-ROUTE-002`: 他のmemberのrouteを地図と一覧で見る                               | M4b        | `NOT RUN` |
| `SHR-ROUTE-003` | 6.1、6.2b | `A-ROUTE-003`: unit（`sharedMap.test.ts`。payload）                                                                                                                                                                                                                         | ―                                                                                | M4b        | `PASS`    |
| `SHR-ROUTE-004` | 6.2b、15  | `A-ROUTE-004`: unit（`sharingMapRouteSync.test.ts`）                                                                                                                                                                                                                        | `M-ROUTE-004`: 性能の手動測定（`A-NFR-011`と同じ記録）                           | M4b        | `NOT RUN` |
| `SHR-ROUTE-005` | 10        | `A-ROUTE-005`: unit（`sharingMapRouteSync.test.ts`。切れている間の未送信の印と、戻った後の送信。再読み込みを挟む場合を含む）                                                                                                                                                | ―                                                                                | M4b、M5    | `PASS`    |
| `SHR-ROUTE-006` | 9、13     | `A-ROUTE-006`: integration（`SharingRouteViewButton.integration.test.tsx`）、E2E（`sharing-maps-routes.spec.ts`）                                                                                                                                                           | `M-ROUTE-006`: 最終更新時刻の表示を確かめる                                      | M4b        | `NOT RUN` |
| `SHR-ROUTE-007` | 6.2b      | `A-ROUTE-007`: unit（`routeView.test.ts`）、integration（`SharingRouteViewButton.integration.test.tsx`）                                                                                                                                                                    | ―                                                                                | M4b        | `PASS`    |
| `SHR-ROUTE-008` | 9         | `A-ROUTE-008`: unit（`roomService.test.ts`）、emulator（`sharingMapRouteSync.emulator.test.ts`。退出、終了、remove）、E2E（`sharing-maps-routes.spec.ts`。退出）                                                                                                            | ―                                                                                | M4b、M5    | `PASS`    |
| `SHR-ROUTE-009` | 13        | `A-ROUTE-009`: integration（`SharingRouteViewButton.integration.test.tsx`）                                                                                                                                                                                                 | `M-ROUTE-009`: 色以外の表現で分かることを確かめる                                | M4b        | `NOT RUN` |
| `SHR-ROUTE-010` | 6.2b、13  | `A-ROUTE-010`: unit（`routeLayers.test.ts`）、integration（`SharingRouteViewButton.integration.test.tsx`、`MapCanvas.routeLayers.integration.test.tsx`、`MapView.routeLayers.integration.test.tsx`）、E2E（`sharing-maps-routes.spec.ts`）                                  | `M-ROUTE-010`: 全員のrouteが、色、線の種類、印、凡例で見分けられることを確かめる | 2026-12-22 | `NOT RUN` |

## 13. Securityとprivacy

| 要件ID        | 期待結果 | 自動                                                                                                                                                                                                              | 手動                                                                        | 段階   | 状態              |
| ------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------ | ----------------- |
| `SHR-SEC-001` | 14       | `A-SEC-001`: buildの成果物の走査（`artifacts/sharing-m6-release-prep-20261214/bundle-scan/scan-dist.mjs`。手で実行する。共有OFFのbuildと、作り物の接続設定のbuild）                                               | `M-SEC-001`: buildの成果物と注入した定数を確かめる（実際の接続設定のbuild） | M3、M6 | `NOT RUN`（一部） |
| `SHR-SEC-002` | 14       | `A-SEC-002`: buildの成果物の走査（`artifacts/sharing-m6-release-prep-20261214/bundle-scan/scan-dist.mjs`。手で実行する）。repositoryの走査は、作っていない                                                        | ―                                                                           | M6     | `NOT RUN`（一部） |
| `SHR-SEC-003` | 8.1      | `A-SEC-003`: rules（`rules-rooms.test.mjs`、`rules-members.test.mjs`、`rules-items.test.mjs`）                                                                                                                    | ―                                                                           | M2     | `PASS`            |
| `SHR-SEC-004` | 8.1      | `A-SEC-004`: rules（`rules-rooms.test.mjs`）                                                                                                                                                                      | ―                                                                           | M2     | `PASS`            |
| `SHR-SEC-005` | 8.1      | `A-SEC-005`: rules（`rules-rooms.test.mjs`、`rules-members.test.mjs`、`rules-items.test.mjs`、`rules-maps-routes.test.mjs`）                                                                                      | ―                                                                           | M2     | `PASS`            |
| `SHR-SEC-006` | 8.1      | `A-SEC-006`: rules（`rules-rooms.test.mjs`、`rules-members.test.mjs`、`rules-items.test.mjs`、`rules-maps-routes.test.mjs`）                                                                                      | ―                                                                           | M2     | `PASS`            |
| `SHR-SEC-007` | 8.1、8.5 | `A-SEC-007`: rules（`rules-rooms.test.mjs`、`rules-items.test.mjs`）                                                                                                                                              | ―                                                                           | M2     | `PASS`            |
| `SHR-SEC-008` | 14       | `A-SEC-008`: unit（`sharingLaunch.test.ts`、`sharingClient.test.ts`、`serverErrors.test.ts`）、E2E（consoleの監視）                                                                                               | `M-SEC-008`: devtoolsでconsoleとnetworkを確かめる                           | M3、M6 | `PASS`            |
| `SHR-SEC-009` | 14       | `A-SEC-009`: `verify:csp-policy`、`verify:provider-policy`                                                                                                                                                        | `M-SEC-009`: 実際の通信先を確かめる（利用者。実機）                         | M3     | `PASS`            |
| `SHR-SEC-010` | 12、14   | `A-SEC-010`: 実際のService Workerを通した確認（`artifacts/sharing-m6-release-prep-20261214/pwa-update/`。手で実行する。Cache Storageに、appのorigin以外の応答が無い。相手はemulator）                             | `M-SEC-010`: Cache Storageを確かめる（実際のFirebaseの応答）                | M3、M6 | `NOT RUN`（一部） |
| `SHR-SEC-011` | 6.3、14  | `A-SEC-011`: unit（`sharingClient.test.ts`、`signInHandoffStorage.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、E2E                                                                             | `M-SEC-011`: logoutの後の保存場所を確かめる                                 | M3     | `NOT RUN`（一部） |
| `SHR-SEC-012` | 8.1、14  | `A-SEC-012`: unit（`sharedItem.test.ts`、`roomDocuments.test.ts`。payload）、rules（`rules-members.test.mjs`）                                                                                                    | `M-SEC-012`: Firebase consoleで文書を確かめる（利用者）                     | M2、M3 | `NOT RUN`         |
| `SHR-SEC-013` | 8.2      | `A-SEC-013`: rules（`rules-members.test.mjs`）                                                                                                                                                                    | ―                                                                           | M2     | `PASS`            |
| `SHR-SEC-014` | 8.1      | `A-SEC-014`: rules（`rules-maps-routes.test.mjs`）                                                                                                                                                                | ―                                                                           | M2     | `PASS`            |
| `SHR-SEC-015` | 6.2b     | `A-SEC-015`: unit（`sharedMap.test.ts`、`mapCodec.test.ts`、`routeView.test.ts`、`sharingMapRouteSync.test.ts`）、worker（`mapCodecProtocol.worker.test.ts`）、emulator（`sharingMapRouteSync.emulator.test.ts`） | ―                                                                           | M4b    | `PASS`            |

## 14. 非機能

`SHR-NFR-001`の自動試験は、検証計画3章のcommandの全部である。M1の時点で通ったものは、実行計画5.2に
ある。性能は測定していない。

| 要件ID        | 期待結果   | 自動                                                                                                                                                                                                                                  | 手動                                                                    | 段階       | 状態              |
| ------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------- | ----------------- |
| `SHR-NFR-001` | 3、6.3、15 | `A-NFR-001`: 検証計画3章のcommand（gate OFFのbuild）、性能4群の測定（手動で起動）                                                                                                                                                     | `M-NFR-001`: gate OFFのbuildで既存の操作を行う                          | 各段階     | `PASS`            |
| `SHR-NFR-002` | 15         | `A-NFR-002`: 件数の計測（emulator。`measure-emulator.mjs`）。時間は未実装                                                                                                                                                             | `M-NFR-002`: 低速なmobile回線で実測する（利用者）                       | M2、M6     | `NOT RUN`（一部） |
| `SHR-NFR-003` | 7、10      | `A-NFR-003`: integration（`sharingRepository.integration.test.ts`。replicaとoutbox。databaseを開き直した後も残る）、unit（`sharingSync.offline.test.ts`）、E2E（`sharing-offline-lifecycle.spec.ts`。再読み込みの後）                 | `M-NFR-003`: PWAをbackgroundから戻す（利用者）                          | M1、M5     | `NOT RUN`         |
| `SHR-NFR-004` | 10、16     | `A-NFR-004`: rules（`rules-rooms.test.mjs`、`config.test.mjs`）、unit（`sharingSync.offline.test.ts`。同期を始めるときに、server gateとprotocol versionを確かめる）、emulator（`sharingSync.emulator.test.ts`。gateが閉じているとき） | `M-NFR-004`: 旧clientの停止をrehearsalする（利用者）                    | M2、M5、M6 | `NOT RUN`（一部） |
| `SHR-NFR-005` | 14         | `A-NFR-005`: unit（`diagnostics.test.ts`。診断へ出す値と、出さない値）、integration（`SharingPanel.integration.test.tsx`。表示とコピー）                                                                                              | `M-NFR-005`: 診断の出力を確かめる                                       | M5、M6     | `NOT RUN`         |
| `SHR-NFR-006` | 16         | ―                                                                                                                                                                                                                                     | `M-NFR-006`: Firebase consoleと診断で、失敗率と消費を確かめる（利用者） | M6         | `NOT AVAILABLE`   |
| `SHR-NFR-007` | 16         | `A-NFR-007`: unit（`roomService.test.ts`。終了の削除を、止まった場所ごとにやり直す）、integration（`sharingRepository.integration.test.ts`。roomを外すとoutboxも消える）。期限切れroomの削除はM6                                      | `M-NFR-007`: 削除の実行、中断、再実行（利用者）                         | M5、M6     | `NOT RUN`（一部） |
| `SHR-NFR-008` | 12         | ―                                                                                                                                                                                                                                     | `M-NFR-008`: 対象のbrowserと端末のそれぞれで確かめる（利用者）          | M6         | `NOT AVAILABLE`   |
| `SHR-NFR-009` | 15         | `A-NFR-009`: read／write回数の計測（emulator。`measure-emulator.mjs`）                                                                                                                                                                | `M-NFR-009`: test用projectで実測する（利用者）                          | M2、M6     | `NOT RUN`（一部） |
| `SHR-NFR-010` | 15         | `A-NFR-010`: 性能4群の測定（共有中。手動で起動）                                                                                                                                                                                      | ―                                                                       | M4、M6     | `NOT AVAILABLE`   |
| `SHR-NFR-011` | 15         | `A-NFR-011`: `range`、`drag`、`transfer`の測定（共有中。手動で起動）                                                                                                                                                                  | ―                                                                       | M4b、M6    | `NOT AVAILABLE`   |
| `SHR-NFR-012` | 6.2b、15   | `A-NFR-012`: worker（`mapCodecProtocol.worker.test.ts`）、unit（`mapCodecClient.test.ts`）                                                                                                                                            | `M-NFR-012`: 地図の送受信の間の画面の反応を確かめる                     | M4b        | `NOT RUN`         |

## 15. 他のmemberの実行列の印とfilter

最初の公開の次の版で作った（2026-12-17。要件4.12）。試験は、commit `876cbed`までと、その次のcommitで
追加し、開発機で通っている（[別紙](./sharing-feature-member-marks-proposal-20261214.md) 15.5）。これは
開発中の確認であり、release gateの`PASS`には数えない。この版のrelease候補のcommitでは、まだ判定して
いないので、状態は`NOT RUN`とする。性能と、読み書き回数は、測っていない。

| 要件ID         | 期待結果  | 自動                                                                                                                                                                                                                                                                                         | 手動                                                             | 段階   | 状態      |
| -------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------ | --------- |
| `SHR-MARK-001` | 6.2c      | `A-MARK-001`: unit（`otherMemberPlacements.test.ts`、`cellMemberPlacements.test.ts`）、integration（`SharingPlacements.integration.test.tsx`、`MapCanvas.memberPlacements.integration.test.tsx`）、E2E（`sharing-member-marks.spec.ts`）                                                     | `M-MARK-001`: 実際の大きさの地図での、cellの印の見え方           | 次の版 | `NOT RUN` |
| `SHR-MARK-002` | 6.2c、8.1 | `A-MARK-002`: unit（`otherMemberPlacements.test.ts`、`sharingSync.placements.test.ts`）、rules（`rules-maps-routes.test.mjs`。routeの一覧の取得）、E2E（`sharing-member-marks.spec.ts`）                                                                                                     | ―                                                                | 次の版 | `NOT RUN` |
| `SHR-MARK-003` | 6.2c      | `A-MARK-003`: unit（`sharingSync.placements.test.ts`。断らないことと、知らせ。`otherMemberPlacements.test.ts`。知らせの文）                                                                                                                                                                  | ―                                                                | 次の版 | `NOT RUN` |
| `SHR-MARK-004` | 6.2c      | `A-MARK-004`: unit（`otherMemberPlacements.test.ts`、`sharingSync.placements.test.ts`。15分の境目と、戻ること）、integration（`SharingPlacements.integration.test.tsx`）                                                                                                                     | ―                                                                | 次の版 | `NOT RUN` |
| `SHR-MARK-005` | 6.2c      | `A-MARK-005`: unit（`appListViewSelectors.test.ts`、`incrementalAppListView.hidden.test.ts`、`sharingSync.placements.test.ts`。選択の保存）、integration（`SharingPlacementFilter.integration.test.tsx`、`sharingRepository.integration.test.ts`）、E2E（`sharing-member-marks.spec.ts`）    | ―                                                                | 次の版 | `NOT RUN` |
| `SHR-MARK-006` | 6.2c      | `A-MARK-006`: unit（`itemOps.regression.test.ts`。同じspaceのitem）、integration（`SharingPlacementFilter.integration.test.tsx`。drag、範囲選択、dialogの間）                                                                                                                                | ―                                                                | 次の版 | `NOT RUN` |
| `SHR-MARK-007` | 6.2c、10  | `A-MARK-007`: unit（`sharingSync.placements.test.ts`。通信断、控え、room終了、memberの退出）、integration（`sharingRepository.integration.test.ts`、`sharingRuntime.integration.test.ts`、`SharingPlacementFilter.integration.test.tsx`）、E2E（`sharing-member-marks.spec.ts`。再読み込み） | ―                                                                | 次の版 | `NOT RUN` |
| `SHR-MARK-008` | 6.2c、15  | `A-MARK-008`: unit（`incrementalAppListView.hidden.test.ts`、`sharingSync.placements.test.ts`。同じ参照を保つこと）、integration（`SharingPlacements.integration.test.tsx`、`MapCanvas.memberPlacements.integration.test.tsx`）                                                              | `M-MARK-008`: 性能の手動測定（共有中。filterを掛けた状態を含む） | 次の版 | `NOT RUN` |

## 16. 別の端末での復旧

2026-12-17に作った（要件4.13。server契約は`sharing-fs-v2`）。試験は、branch
`claude/sharing-multi-device-recovery`のcommitで追加し、開発機（unit、integration、Firebaseのemulator、
emulatorにつないだChromium）で通っている。これは開発中の確認であり、release gateの`PASS`には数えない。
この版のrelease候補のcommitでは、まだ判定していないので、状態は`NOT RUN`とする。性能と、実際の
Firestoreでの読み書き回数は、測っていない。production用のprojectへは、rulesをdeployしていない。

この変更は、上の章の次の行の試験も変えた（4 fieldと、routeを戻す決まりを足した）。それらの行の
`PASS`は、以前のrelease候補のcommit（`d983eb8`、`19abf29`。`sharing-fs-v1`）での判定である。
`sharing-fs-v2`のrelease候補では、判定し直す: `SHR-DATA-002`、`SHR-DATA-004`、`SHR-DATA-005`、
`SHR-DATA-007`、`SHR-DATA-008`、`SHR-SYNC-007`、`SHR-SYNC-012`、`SHR-MAP-001`、`SHR-MAP-006`、
`SHR-ROUTE-001`、`SHR-ROUTE-005`、`SHR-LIFE-007`、`SHR-LIFE-010`、`SHR-SEC-005`、`SHR-SEC-006`、
`SHR-NFR-004`。

| 要件ID        | 期待結果       | 自動                                                                                                                                                                                                                                                                                                                                                                                       | 手動                                                                                          | 段階          | 状態      |
| ------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- | ------------- | --------- |
| `SHR-DEV-001` | 6.2d、8.1、12  | `A-DEV-001`: unit（`sharedItem.test.ts`、`shareability.test.ts`、`externalUrl.test.ts`、`sharingSync.restore.test.ts`）、rules（`rules-items.test.mjs`）、emulator（`sharingSync.emulator.test.ts`）、E2E（`sharing-device-recovery.spec.ts`）                                                                                                                                             | `M-DEV-001`: 実際のGoogle accountの2つの端末で、URLと保護設定が戻ることを確かめる（利用者）   | sharing-fs-v2 | `NOT RUN` |
| `SHR-DEV-002` | 6.2d、9        | `A-DEV-002`: unit（`sharingSync.restore.test.ts`。確認を出さずにserverの値にする）、integration（`SharingFlows.integration.test.tsx`。結び付ける前の文）、E2E（`sharing-device-recovery.spec.ts`）                                                                                                                                                                                         | ―                                                                                             | sharing-fs-v2 | `NOT RUN` |
| `SHR-DEV-003` | 6.2d、8.1、8.4 | `A-DEV-003`: unit（`itemChangeGuard.test.ts`、`itemEntryRules.test.ts`、`syncOperations.test.ts`、`sharingSync.restore.test.ts`）、rules（`rules-items.test.mjs`。引き上げだけが通る）、emulator（`sharingSync.emulator.test.ts`）、E2E（`sharing-device-recovery.spec.ts`、`sharing-sync.spec.ts`。memberの購入の記録で、hostの端末の保護設定も上がる）                                   | ―                                                                                             | sharing-fs-v2 | `NOT RUN` |
| `SHR-DEV-004` | 6.2d、8.1、12  | `A-DEV-004`: unit（`hostState.test.ts`、`sharingSync.hostState.test.ts`、`roomService.test.ts`。終了での削除）、rules（`rules-host-state.test.mjs`）、emulator（`roomService.emulator.test.ts`）、integration（`sharingRepository.integration.test.ts`、`sharingRuntime.integration.test.ts`）、E2E（`sharing-device-recovery.spec.ts`。別の端末での「アイテム更新」。表の応答は差し替え） | `M-DEV-004`: 実際の表で、別の端末から「アイテム更新」を行う（利用者）                         | sharing-fs-v2 | `NOT RUN` |
| `SHR-DEV-005` | 6.2d、12、13   | `A-DEV-005`: unit（`routeRestore.test.ts`、`externalRoutes.test.ts`、`sharingMapRouteSync.restore.test.ts`、`sharingMapRouteSync.test.ts`、`sharingBridge.test.ts`）、integration（`RouteRestore.integration.test.tsx`）、E2E（`sharing-device-recovery.spec.ts`。確認なしで戻す、質問、button）                                                                                           | `M-DEV-005`: 狭い画面とkeyboardで、質問とbuttonを操作する。戻した後に実行modeで並びを確かめる | sharing-fs-v2 | `NOT RUN` |

hostの別の端末がroomの地図を消さないこと（`SHR-MAP-001`、`SHR-MAP-006`に関わる不具合の修正）は、
unit（`sharingMapRouteSync.test.ts`）とE2E（`sharing-device-recovery.spec.ts`）で確かめている。

## 17. memberによるitemの追加

2026-12-17に、作ると決めた（要件4.14。server契約は`sharing-fs-v3`）。rulesと、rulesの試験（「自動」の
列の「rules」）は、2026-12-17に作り、emulatorで通った（実行計画11章の段1）。clientの土台（画面を
除く）と、「自動」の列のunit、emulator、`memberAddEntry.integration.test.tsx`は、同じ日に作った
（段2。実行計画11.8）。同じ日に、1件ずつの追加の見分け方と、送る前の追加の端末の控え
（`SHR-DEC-066`、`067`）を作り、試験を足した（実行計画11.9。`SHR-ADD-001`、`005`、`007`、`011`の行）。
画面と、その試験（「integration」のうち画面のもの、「E2E」の`sharing-member-add.spec.ts`）も、同じ日に
作った（段3。実行計画11.10）。状態は、どの行も`NOT RUN`（試験はあるが、release候補では、まだ判定して
いない）とする。計画にあって作っていない試験は、行の「自動」に「試験は無い」と書いた（検証計画6.2eの
「計画にあって、作っていない試験」）。試験の内容は、検証計画6.2eにある。「段階」の「段」は、
[実行計画](./sharing-feature-plan.md) 11.3の段である。性能は、測らないと決めた（`SHR-DEC-056`）ので、
この章の試験が揃っても、性能は未確認のままである。

段1、段2で作った試験（2026-12-23。内容は、検証計画6.2gの「rules」と「段2で作った試験」）:

- `SHR-TAKE-001`: rules `firebase/tests/rules-pauses.test.mjs`、emulator
  `src/features/sharing/data/sharingPause.emulator.test.ts`、unit `domain/pauses.test.ts`と
  `data/sharingSync.pauses.test.ts`。
- `SHR-TAKE-002`: integration `components/SharingPauses.integration.test.tsx`（member欄、確認、自分の
  中断）、E2E `tests/sharing-browser/sharing-pause.spec.ts`。「退出する」の確認の「中断する」と、残りの
  件数は、まだ無い（段3、7）。
- `SHR-TAKE-003`: unit `domain/pauseTexts.test.ts`（一覧の差からの通知）、integrationとE2E（通知、
  お知らせ）。「残りを引き継ぐ」は、段4で作った（下の「段4で作った試験」のintegrationとE2E）。
- `SHR-TAKE-004`: integration（札、行の印、読み上げ用の領域が無いこと、axe）、unit
  `otherMemberPlacements.test.ts`と`cellMemberPlacements.test.ts`（行と地図の印）、E2E（行の印、
  スマートフォンの幅）。同期のiconの印は、まだ無い（段3、4）。
- `SHR-TAKE-005`: integrationとE2E（1行の表示、「中断を外す」）。操作の後の確認は、段6で作った: unit
  `data/sharingSync.takeovers.test.ts`（本人の操作の数え方）、integration
  `components/SharingReturnHost.integration.test.tsx`（1回だけ尋ねる、付け直されたら、もう一度）、E2E
  `tests/sharing-browser/sharing-takeover-return.spec.ts`。
- `SHR-TAKE-018`、`020`、`021`（段6で作った分）: unit `domain/takeovers.test.ts`（尋ねる対象、控え、
  返されたら入れ直す）と`data/sharingSync.takeovers.test.ts`（持ち主の端末、手で外した引き継ぎ）、
  emulator `data/sharingTakeover.emulator.test.ts`（残す、外す、返されて入り直す）、integration
  `components/SharingReturnHost.integration.test.tsx`、E2E `sharing-takeover-return.spec.ts`。内容は、
  検証計画6.2gの「段6で作った試験」。`SHR-TAKE-018`は、外す前ではなく、外した直後に確かめる作りに
  した（設計20.8の「段6で作った分」）。
- `SHR-TAKE-006`: unit `otherMemberPlacements.test.ts`と`data/sharingSync.pauses.test.ts`、emulator。
- `SHR-TAKE-007`、`008`、`011`、`012`、`020`、`021`、`023`、`025`のrulesの部分: rules
  `firebase/tests/rules-takeovers.test.mjs`、`rules-pauses.test.mjs`。
- `SHR-TAKE-026`のうち、印の操作: unit `data/sharingSync.pauses.test.ts`（つながっていないときに断る）、
  integration（押せない形と理由）。
  この変更は、上の章の次の行の試験も変える見込みである。それらの行の`PASS`と`NOT RUN`は、
  `sharing-fs-v1`または`sharing-fs-v2`での状態であり、`sharing-fs-v3`のrelease候補では、判定し直す:
  `SHR-DATA-002`、`SHR-DATA-008`（memberの追加と、自分のitemの変更・削除を通す）、`SHR-DATA-004`、
  `SHR-DATA-005`（itemの`createdByUid`）、`SHR-SYNC-007`、`SHR-UX-008`（お知らせ）、`SHR-LIFE-002`、
  `SHR-LIFE-009`（member文書の`addedItemIds`）、`SHR-SEC-005`、`SHR-SEC-006`（文面）、`SHR-NFR-004`
  （protocol version）。

| 要件ID        | 期待結果       | 自動                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 手動                                                                | 段階                    | 状態      |
| ------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------- | --------- |
| `SHR-ADD-001` | 6.2e、8.1      | `A-ADD-001`: rules（`rules-items.test.mjs`。memberの作成）、unit（`itemEntryRules.test.ts`、`itemChangeGuard.test.ts`、`sharingBridge.test.ts`と`sharingSync.memberAdd.test.ts`。1件ずつの追加だけを通し、続けての追加を1件ずつ送る）、emulator（`sharingMemberAdd.emulator.test.ts`。続けての2件）、integration（`SharingMemberItemEntry.integration.test.tsx`。listの「＋」、focus mode、追加の画面のmember用の形。`useMapEditorCommands.test.tsx`。追加の処理）、E2E（`sharing-member-add.spec.ts`。listの「＋」と追加の画面からの追加。`sharing-sync.spec.ts`。地図のpopupは、dialogが開くところまで） | `M-ADD-001`: memberの端末で、4つの入口から1件ずつ追加する（利用者） | sharing-fs-v3（段1〜3） | `NOT RUN` |
| `SHR-ADD-002` | 6.2e           | `A-ADD-002`: rules（`rules-items.test.mjs`。`source`と`sheetIdentityFingerprint`）、unit（`sharedItem.test.ts`、`itemChangeGuard.test.ts`、`sharingSync.memberAdd.test.ts`）、integration（`SharingMemberItemEntry.integration.test.tsx`。追加の画面と編集のdialogの、参加日の選択肢）、E2E（`sharing-member-add.spec.ts`。参加日が、eventの日だけ）                                                                                                                                                                                                                                                       | ―                                                                   | sharing-fs-v3（段1〜3） | `NOT RUN` |
| `SHR-ADD-003` | 6.2e、8.1      | `A-ADD-003`: rules（`rules-items.test.mjs`。`createdByUid`の詐称と書き換え）、unit（`sharedItem.test.ts`、`sharingRoomActions.test.ts`）、emulator（`sharingMemberAdd.emulator.test.ts`、`roomService.emulator.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                  | ―                                                                   | sharing-fs-v3（段1、2） | `NOT RUN` |
| `SHR-ADD-004` | 6.2e、8.1      | `A-ADD-004`: rules（`rules-items.test.mjs`。作成者の更新と削除、他人のitemの拒否）、unit（`itemChangeGuard.test.ts`、`itemEntryRules.test.ts`、`sharingBridge.test.ts`、`sharingSync.memberAdd.test.ts`）、emulator（`sharingMemberAdd.emulator.test.ts`）、integration（`memberAddEntry.integration.test.tsx`、`SharingMemberItemEntry.integration.test.tsx`。行、編集のdialog、予定数量）、E2E（`sharing-member-add.spec.ts`。自分のitemの変更と削除、他人のitemの拒否）                                                                                                                                 | ―                                                                   | sharing-fs-v3（段1〜3） | `NOT RUN` |
| `SHR-ADD-005` | 6.2e、8.1、8.5 | `A-ADD-005`: rules（`rules-items.test.mjs`、`rules-members.test.mjs`。50件、51件目、1回の書込での複数の作成、一覧を減らす更新、他人の一覧）、unit（`roomDocuments.test.ts`、`sharingSync.memberAdd.test.ts`。保存の前の検査が、通した追加をその場で数える）、emulator（`sharingMemberAdd.emulator.test.ts`）                                                                                                                                                                                                                                                                                               | ―                                                                   | sharing-fs-v3（段1、2） | `NOT RUN` |
| `SHR-ADD-006` | 6.2e           | `A-ADD-006`: unit（`itemEntryRules.test.ts`、`itemChangeGuard.test.ts`、`sharingSync.memberAdd.test.ts`。600件のとき送らない）                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ―                                                                   | sharing-fs-v3（段2）    | `NOT RUN` |
| `SHR-ADD-007` | 6.2e、10       | `A-ADD-007`: unit（`sharingSync.memberAdd.test.ts`。「要確認」へ入り、outboxへ入らない。tabを開き直した後も、送り直せる）、integration（`sharingRepository.integration.test.ts`。端末の控え）、emulator（`sharingMemberAdd.emulator.test.ts`。開き直した後の送り直し）                                                                                                                                                                                                                                                                                                                                     | ―                                                                   | sharing-fs-v3（段2）    | `NOT RUN` |
| `SHR-ADD-008` | 6.2e           | `A-ADD-008`: unit（`itemEntryRules.test.ts`、`itemChangeGuard.test.ts`、`eventEditGuard.test.ts`。理由ごとの文、`sharingSync.memberAdd.test.ts`。拒否された追加）、integration（`SharingMemberItemEntry.integration.test.tsx`。断る文。50件、300件、`unready`）、E2E（`sharing-member-add.spec.ts`。50件の枠。300件の画面の試験は無い）                                                                                                                                                                                                                                                                    | ―                                                                   | sharing-fs-v3（段2、3） | `NOT RUN` |
| `SHR-ADD-009` | 6.2e           | `A-ADD-009`: unit（`syncState.test.ts`、`sharingSync.memberAdd.test.ts`。追加した人）、integration（`SharingMemberItemEntry.integration.test.tsx`。編集dialogの「追加した人」、行に印が無いこと。地図の試験は無い）、E2E（`sharing-member-add.spec.ts`。お知らせと「追加した人」）                                                                                                                                                                                                                                                                                                                         | ―                                                                   | sharing-fs-v3（段3）    | `NOT RUN` |
| `SHR-ADD-010` | 6.2e           | `A-ADD-010`: unit（`sharingSync.memberAdd.test.ts`）、emulator（`sharingMemberAdd.emulator.test.ts`。退出の後もitemが残る）、unit（`privacyTexts.test.ts`。文面）、E2E（`sharing-member-add.spec.ts`。退出の後もitemが残り、hostが削除できる）。作成のdialogとroomの画面に設定が無いことの試験は無い                                                                                                                                                                                                                                                                                                       | ―                                                                   | sharing-fs-v3（段2、3） | `NOT RUN` |
| `SHR-ADD-011` | 6.2e           | `A-ADD-011`: unit（`sharingSync.memberAdd.test.ts`。結び付けた端末の余分なitemを送らない。端末の控えにある追加とは、区別する）                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ―                                                                   | sharing-fs-v3（段2）    | `NOT RUN` |
| `SHR-ADD-012` | 6.2e           | `A-ADD-012`: unit（`sharingSync.test.ts`と`sharingSync.memberAdd.test.ts`。hostの動きが変わらない）、emulator（`sharingMemberAdd.emulator.test.ts`。hostの追加）、integration（`SharingMemberItemEntry.integration.test.tsx`。hostの画面が変わらない）、E2E（`sharing-member-add.spec.ts`。hostの「＋」が開く。`sharing-sync.spec.ts`の回帰）。「アイテム更新」で消えないことを、通して確かめる試験は無い                                                                                                                                                                                                  | ―                                                                   | sharing-fs-v3（段2、3） | `NOT RUN` |

2026-12-17に決まった点（追加した人によるURLと保護設定の変更は`SHR-DEC-057`、参加し直した人の扱いは
`SHR-DEC-058`）の試験は、`SHR-ADD-004`と`SHR-ADD-010`の行のrulesとunitに含める（検査の内容は、
検証計画6.2eのrulesの箇条）。`SHR-DATA-008`と`SHR-DEV-003`の行も、`sharing-fs-v3`のrelease候補で、
判定し直す。追加の画面の文の確定（`SHR-DEC-071`。実行計画11.12）の試験は、`SHR-ADD-008`の行
（断る文。`itemEntryRules.test.ts`）と、`SHR-ADD-009`の行（お知らせ。`sharing-member-add.spec.ts`、
`sharing-sync.spec.ts`）に含まれる。

## 18. 実行列のitemの受け渡し

2026-12-17に、作ると決めた（要件4.15。server契約は`sharing-fs-v3`）。rulesと、
rulesの試験（`rules-handoffs.test.mjs`）は、2026-12-17に作り、emulatorで通った（実行計画11章の段1）。
clientは、同じ日に、申し出の読み書き、状態の計算、監視、端末の記録と、その試験まで作った（段4。
実行計画11.11。下の「段4で作った試験」）。端末の実行列を変える口と、その試験は、段5で作った
（実行計画11.14。下の「段5で作った試験」）。申し出る・応じる画面と、その試験は、2026-12-18に作った
（段6。実行計画11.16。下の「段6で作った試験」）。受託アイテムの表示、位置を決める画面と、その試験は、
同じ日に作った（段7。実行計画11.22。下の「段7で作った試験」）。限数の引継ぎの画面と、その試験は、
2026-12-19に作った（段8。実行計画11.25。下の「段8で作った試験」）。「残り」の計算と、その試験は、
同じ日に作った（段9。実行計画11.29。下の「段9で作った試験」）。退出・remove・終了での申し出の削除、
残った人へのお知らせと、その試験は、同じ日に作った（段10。実行計画11.30。下の「段10で作った試験」）。
画面と試験がそろった行（`SHR-HAND-001`〜`018`）の状態は、17章と同じく、`NOT RUN`（試験はあるが、
release候補では、まだ判定していない）とする。後の段で作る部分が残っていた行（`SHR-HAND-016`、`018`）も、
段10で、`NOT AVAILABLE`から`NOT RUN`にした。表の「自動」の列は、
作る前の計画の書き方のままである（「新規のspec」は、段5の`sharing-handoff-lists.spec.ts`、段6の
`sharing-handoff-screens.spec.ts`、段7の`sharing-entrusted-place.spec.ts`になった。`SHR-HAND-008`と
`009`の`test:a11y`は、共有を無効にしたbuildの検査なので、これらの画面は出ない。axeの検査は、
integrationで行う。`SHR-HAND-009`の「再読み込み」のE2Eは、無い）。列の読み方は、17章と同じである（期待結果は、
検証計画6.2f）。性能は、測らないと決めた（`SHR-DEC-056`）。

この変更は、上の章の次の行の試験も変える見込みである。`sharing-fs-v3`のrelease候補では、判定し直す:
`SHR-ROUTE-001`、`SHR-ROUTE-008`、`SHR-LIFE-002`、`SHR-LIFE-009`、`SHR-LIFE-010`（退出、remove、終了での
申し出の削除）、`SHR-MARK-001`、`SHR-MARK-005`、`SHR-MARK-006`（申し出中の印、filterの例外、操作中の
待ち）、`SHR-DEV-005`（比べ終わるまで待つ）、`SHR-UX-004`、`SHR-UX-008`（同期のiconとpanel）、
`SHR-SEC-005`、`SHR-SEC-006`（文面）、`SHR-NFR-010`、`SHR-NFR-011`（性能未確認）。

| 要件ID         | 期待結果       | 自動                                                                                                                                                                                                                                                                                                               | 手動                                                                | 段階                        | 状態      |
| -------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | --------------------------- | --------- |
| `SHR-HAND-001` | 6.2f、8.1      | `A-HAND-001`: rules（新規の`rules-handoffs.test.mjs`。`give`と`take`の作成）、unit（新規の`handoffs.test.ts`）、integration（行の「メンバーへ渡す」、印の「引き受ける」）、E2E（新規のspec）                                                                                                                       | `M-HAND-001`: 実際の2つの端末で、渡す、引き受ける、を行う（利用者） | sharing-fs-v3（段1、4、6）  | `NOT RUN` |
| `SHR-HAND-002` | 6.2f、8.1      | `A-HAND-002`: rules（新規の`rules-handoffs.test.mjs`。「誰でも」、未知field）、unit（新規の`handoffs.test.ts`）、integration（相手の一覧）                                                                                                                                                                         | ―                                                                   | sharing-fs-v3（段1、4、6）  | `NOT RUN` |
| `SHR-HAND-003` | 6.2f、8.1、8.4 | `A-HAND-003`: rules（新規の`rules-handoffs.test.mjs`。遷移、先着、当事者、read）、emulator（2つのclientの同時の受諾）、unit（`sharingSync.test.ts`）、E2E（新規のspec。3つのbrowser）                                                                                                                              | ―                                                                   | sharing-fs-v3（段1、4、6）  | `NOT RUN` |
| `SHR-HAND-004` | 6.2f、8.1      | `A-HAND-004`: unit（新規の`handoffs.test.ts`、`externalRoutes.test.ts`）、rules（`rules-maps-routes.test.mjs`。他人のrouteを書けないことの回帰）、E2E（新規のspec）                                                                                                                                                | ―                                                                   | sharing-fs-v3（段4〜6）     | `NOT RUN` |
| `SHR-HAND-005` | 6.2f           | `A-HAND-005`: unit（新規の`handoffs.test.ts`、`sharingSync.test.ts`）、E2E（新規のspec。「引き受ける」）                                                                                                                                                                                                           | ―                                                                   | sharing-fs-v3（段4〜6）     | `NOT RUN` |
| `SHR-HAND-006` | 6.2f           | `A-HAND-006`: unit（新規の`handoffs.test.ts`。反映済みの記録、`externalRoutes.test.ts`）、integration（drag、範囲選択、dialogの間は待つ）、E2E（新規のspec）                                                                                                                                                       | ―                                                                   | sharing-fs-v3（段4〜6）     | `NOT RUN` |
| `SHR-HAND-007` | 6.2f           | `A-HAND-007`: unit（`externalRoutes.test.ts`。仮の位置、modeを変えない）、integration（画面を閉じても残る）                                                                                                                                                                                                        | ―                                                                   | sharing-fs-v3（段5、7）     | `NOT RUN` |
| `SHR-HAND-008` | 6.2f、13       | `A-HAND-008`: unit（`mapSmartInsert.test.ts`。入れ直し）、integration（地図と2列の画面、切り替え、keyboardとbutton）、E2E（新規のspec）、`test:a11y`                                                                                                                                                               | `M-HAND-008`: 実際の地図と、狭い画面で、位置を決める（利用者）      | sharing-fs-v3（段7）        | `NOT RUN` |
| `SHR-HAND-009` | 6.2f、13       | `A-HAND-009`: unit（新規の`handoffs.test.ts`。受託アイテムの数）、integration（iconの数、panelの印、window）、E2E（新規のspec。再読み込み）                                                                                                                                                                        | `M-HAND-009`: 狭いheaderで、iconの2つの数字の見え方を確かめる       | sharing-fs-v3（段7）        | `NOT RUN` |
| `SHR-HAND-010` | 6.2f、10       | `A-HAND-010`: unit（新規の`handoffs.test.ts`、`sharingSync.test.ts`。`done`、つながった後の書込）、integration（window）                                                                                                                                                                                           | ―                                                                   | sharing-fs-v3（段7）        | `NOT RUN` |
| `SHR-HAND-011` | 6.2f、13       | `A-HAND-011`: integration（panelの節、iconの印、通知が1回、行と地図の印、filterの例外）、E2E（新規のspec）、`test:a11y`                                                                                                                                                                                            | `M-HAND-011`: 実際の大きさの地図での、cellの印の見え方              | sharing-fs-v3（段6）        | `NOT RUN` |
| `SHR-HAND-012` | 6.2f           | `A-HAND-012`: unit（`purchaseQuantity.test.ts`。残りと合計）、integration（限数の入力の、引継ぎ中の形）、E2E（新規のspec。買い足しが全員へ届く）                                                                                                                                                                   | ―                                                                   | sharing-fs-v3（段8）        | `NOT RUN` |
| `SHR-HAND-013` | 6.2f           | `A-HAND-013`: integration（「事後通販･頒布可否確認」の画面の「渡す」。出る条件と、出ない条件。focus modeとlistの「実行」mode）                                                                                                                                                                                     | ―                                                                   | sharing-fs-v3（段8）        | `NOT RUN` |
| `SHR-HAND-014` | 6.2f           | `A-HAND-014`: unit（`carriedOverItems.test.ts`、`statusSegments.carriedOver.test.ts`。今ある`executionVisitIndex.test.ts`、`statusSegments.test.ts`は、変えずに通る）、integration（`SharingLimitedCarry.integration.test.tsx`）、2つのbrowser（`sharing-limited-carry.spec.ts`）、`test:browser:functional`の回帰 | ―                                                                   | sharing-fs-v3（段9）        | `NOT RUN` |
| `SHR-HAND-015` | 6.2f、10、11   | `A-HAND-015`: unit（`sharingSync.test.ts`、`sharingSync.offline.test.ts`。断ること、表示が残ること）、integration（送受信を担当していないtab）                                                                                                                                                                     | ―                                                                   | sharing-fs-v3（段4、6）     | `NOT RUN` |
| `SHR-HAND-016` | 6.2f、8.1      | `A-HAND-016`: rules（新規の`rules-handoffs.test.mjs`。削除、`rules-members.test.mjs`。退出とremove）、unit（`roomService.test.ts`、`sharingSync.test.ts`）、emulator、E2E（新規のspec）                                                                                                                            | ―                                                                   | sharing-fs-v3（段1、4、10） | `NOT RUN` |
| `SHR-HAND-017` | 6.2f           | `A-HAND-017`: unit（新規の`handoffs.test.ts`）、integration（相手の一覧の「未確認」）                                                                                                                                                                                                                              | ―                                                                   | sharing-fs-v3（段6）        | `NOT RUN` |
| `SHR-HAND-018` | 6.2f、13       | `A-HAND-018`: 既にあるunit、integration、`test:browser:functional`、`test:a11y`の回帰（共有していないevent）。integration（新しい表示に、読み上げ用の領域が無いこと）                                                                                                                                              | ―                                                                   | sharing-fs-v3（段5〜9）     | `NOT RUN` |

2026-12-17に決まった点（`SHR-DEC-059`〜`064`）の試験は、次の行に含める（検査の内容は、検証計画6.2fの
rulesとunitの箇条）: 出し直しができないことと、申し出の文書の細部は`SHR-HAND-003`、続けて渡した
ときの`done`は`SHR-HAND-010`、端末の控えは`SHR-HAND-009`と`SHR-HAND-015`、拒否の原因の区別は
`SHR-HAND-003`と`SHR-HAND-016`、privacyの文面は`SHR-HAND-011`（unitの`privacyTexts.test.ts`と、
2つのbrowserの試験。段6）。

clientを作る途中で決まった点（`SHR-DEC-072`〜`086`。2026-12-17と18に、利用者が決めた。番号は、
2026-12-18に振った。実行計画11.13、11.15）の試験は、次の行に含まれる。

| 決定                         | 行                             | 試験                                                                                                                                     |
| ---------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-072`、`SHR-DEC-073` | `SHR-HAND-005`、`SHR-HAND-006` | unit（`handoffs.test.ts`、`sharingSync.handoffs.test.ts`。版ごとに1回。反映済みの記録があれば、入れ直さない、外さない）                  |
| `SHR-DEC-074`                | `SHR-HAND-004`                 | 2台の端末での試験は無い（検証計画6.2fの「確かめないもの」）。1台ごとの動きは、上と同じ試験                                               |
| `SHR-DEC-075`                | `SHR-HAND-005`、`SHR-HAND-015` | unit（`sharingSync.handoffs.test.ts`。渡す人の実行列にあることを確かめられない申し出を、送らずに断る）                                   |
| `SHR-DEC-076`                | `SHR-HAND-011`                 | unit（`handoffTexts.test.ts`。文）。文の一覧は、実行計画11.16（2026-12-18に確定。`SHR-DEC-100`）                                         |
| `SHR-DEC-077`                | `SHR-HAND-015`                 | unit（`sharingSyncStart.test.ts`）                                                                                                       |
| `SHR-DEC-078`                | `SHR-HAND-016`                 | unit（`sharingSync.handoffs.test.ts`。削除と`done`。失敗したときに、お知らせが出ないことだけを見る試験は、無い）                         |
| `SHR-DEC-079`、`SHR-DEC-081` | `SHR-HAND-006`                 | unit（`sharingSync.handoffs.test.ts`。受け取る側は操作中でも入る、渡す側は操作が終わるまで待つ）、E2E（`sharing-handoff-lists.spec.ts`） |
| `SHR-DEC-080`                | `SHR-HAND-007`                 | unit（`externalRoutes.test.ts`。同じスペースのほかのitemを、連れて入らない。外すのは1件だけ）                                            |
| `SHR-DEC-082`                | `SHR-HAND-006`、`SHR-HAND-011` | E2E（`sharing-handoff-lists.spec.ts`。次の訪問先へ切り替わる）、unit（`sharingSync.handoffNotices.test.ts`。外れたことのお知らせ）       |
| `SHR-DEC-083`、`SHR-DEC-084` | `SHR-HAND-007`                 | unit（`externalRoutes.test.ts`。日が2つの書き方のときは「後で」。地図を選ぶ必要がある日）                                                |
| `SHR-DEC-085`                | `SHR-HAND-006`                 | unit、integration（`externalRouteAdapter.test.ts`、`externalRouteAdapter.integration.test.tsx`。お知らせを出さずに、失敗として返す）     |
| `SHR-DEC-086`                | `SHR-HAND-008`                 | unit（`externalRoutes.test.ts`。入れ直しは、同じhallと優先度の中だけ）。画面は、段7で作った                                              |

段6の画面を見て決まった点（`SHR-DEC-087`〜`097`。2026-12-18に、利用者が決め、同じ日に番号を振った。
実行計画11.17、11.18）の試験は、次の行に含まれる（試験の内容は、検証計画6.2fの「2026-12-18の決定で
足した試験」）。

| 決定                         | 行                             | 試験                                                                                                                                                                                                            |
| ---------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-087`                | `SHR-HAND-018`                 | E2E（`sharing-handoff-screens.spec.ts`。スマートフォン表示のfooterが1行であること）。PC表示の細い幅のfooterは、変えていないので、足した試験は無い                                                               |
| `SHR-DEC-088`                | `SHR-HAND-001`、`SHR-HAND-018` | integration（`ShoppingItemCard.protectionMenu.integration.test.tsx`、`SharingHandoffs.integration.test.tsx`）、E2E（`sharing-handoff-screens.spec.ts`。PC表示）                                                 |
| `SHR-DEC-089`                | `SHR-HAND-011`                 | unit（`useAppOverlayController.test.tsx`）、integration（`AppOverlayLayer.movePlan.integration.test.tsx`）、E2E（`sharing-handoff-screens.spec.ts`）                                                            |
| `SHR-DEC-090`                | `SHR-HAND-004`、`SHR-HAND-005` | unit（`sharingSync.handoffNotices.test.ts`）、integration、E2E（段6の試験のまま）                                                                                                                               |
| `SHR-DEC-091`                | `SHR-HAND-011`                 | unit（`handoffTexts.test.ts`）、E2E（`sharing-handoff-screens.spec.ts`。断られた側の画面の通知）                                                                                                                |
| `SHR-DEC-092`                | `SHR-HAND-016`                 | unit（`handoffs.test.ts`、`sharingSync.handoffs.test.ts`）、E2E（`sharing-handoff-screens.spec.ts`。退出の後に、serverの文書が消える）                                                                          |
| `SHR-DEC-093`、`SHR-DEC-096` | `SHR-HAND-011`                 | unit（`handoffTexts.test.ts`、`privacyTexts.test.ts`）、integration（`SharingHandoffs.integration.test.tsx`）、E2E（`sharing-handoff-screens.spec.ts`）                                                         |
| `SHR-DEC-094`、`SHR-DEC-095` | `SHR-HAND-011`                 | 段6の試験のまま（行の印、iconの印、地図の印、診断情報の行）                                                                                                                                                     |
| `SHR-DEC-097`                | ―                              | 文書の決まりで、試験は無い                                                                                                                                                                                      |
| `SHR-DEC-098`                | `SHR-HAND-018`、`SHR-ADD-004`  | unit（`privacyTexts.test.ts`、`itemEntryRules.test.ts`。「品目」と書かないこと）。今ある試験の、文の期待を改めた（unit、integration、E2E。検証計画6.2f）                                                        |
| `SHR-DEC-099`                | `SHR-HAND-018`                 | 今ある試験の、文の期待を改めた（unit、integration、`tests/browser/`の1行。実行計画11.20）。足した試験は無い                                                                                                     |
| `SHR-DEC-100`                | `SHR-HAND-011`                 | 文を変えていないので、足した試験は無い。文は、unit（`handoffTexts.test.ts`、`privacyTexts.test.ts`）、integration（`SharingHandoffs.integration.test.tsx`）、E2E（`sharing-handoff-screens.spec.ts`）が見ている |

段7で決まった点（`SHR-DEC-101`、`102`。2026-12-18に、利用者が決めた。実行計画11.22）の試験は、次の
行に含まれる。

| 決定          | 行             | 試験                                                                                                                                     |
| ------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-101` | `SHR-HAND-008` | unit（`placeSlots.test.ts`。入れられる間は、同じhallと優先度の訪問先の前後だけ）、integration（`SharingEntrusted.integration.test.tsx`） |
| `SHR-DEC-102` | `SHR-HAND-010` | unit（`handoffs.test.ts`、`sharingSync.handoffs.test.ts`。購入状態か購入数の変更で`done`。つながった後の書込）、integration、E2E         |

段7の実装の後に決まった点（`SHR-DEC-103`〜`119`。2026-12-19に、利用者が決めた。実行計画11.23）の
試験は、次のとおりである（integrationは`SharingEntrusted.integration.test.tsx`、E2Eは
`tests/sharing-browser/sharing-entrusted-place.spec.ts`。別のfileは、名前を書く）。

| 決定                                             | 行                    | 試験                                                                                                                                                           |
| ------------------------------------------------ | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-103`                                    | `SHR-HAND-009`        | 文は、integrationとE2Eが見ている（確定で、足した試験は無い）                                                                                                   |
| `SHR-DEC-104`、`106`、`110`〜`112`、`115`、`117` | `SHR-HAND-007`〜`009` | 今のままの決定。段7の試験のまま（iconの印、自動で開くこと、keyboardでの2列の画面、`MapCanvas.markedCell.integration.test.tsx`、cardのcheckbox、focusの戻り先） |
| `SHR-DEC-105`                                    | `SHR-HAND-009`        | integration（閉じるとpanelが開き、入口へfocus。入口が無いときはpanelへ。位置を決める画面から戻るときは開かない）、E2E                                          |
| `SHR-DEC-107`                                    | `SHR-HAND-010`        | unit（`handoffs.test.ts`の`purchaseDealsWithItem`、`sharingSync.handoffs.test.ts`）、integration                                                               |
| `SHR-DEC-108`                                    | `SHR-HAND-010`        | unit（`handoffs.test.ts`、`sharingSync.handoffs.test.ts`。判断した時に一覧から外れ、再読み込みの後も戻らない）、integration                                    |
| `SHR-DEC-109`                                    | `SHR-HAND-008`        | integration（`SharingPlaceMap.integration.test.tsx`。番号は前後を尋ね、線は間へ入る。同じ画面の試験で、前へ入ること）、E2E                                     |
| `SHR-DEC-113`                                    | `SHR-HAND-008`        | integration（畳むこと、押すと開くこと、目に見えない文、PC表示は全文、axe）、E2E（幅375px）                                                                     |
| `SHR-DEC-114`                                    | `SHR-HAND-008`        | unit（`placeSlots.test.ts`、`sharingSync.handoffs.test.ts`の`lastPurchaseChangedItem`）、integration                                                           |
| `SHR-DEC-116`                                    | `SHR-HAND-011`        | unit（`sharingSync.handoffNotices.test.ts`。お知らせのitemのID）、integration、E2E（`sharing-handoff-screens.spec.ts`も）                                      |
| `SHR-DEC-118`                                    | `SHR-HAND-010`        | unit（`sharingSync.handoffs.test.ts`。windowを開いている間は終わらず、閉じた時の状態で判断）、integration（行の文、通り過ぎた「購入済」では外れない）、E2E     |
| `SHR-DEC-119`                                    | `SHR-HAND-010`        | unit（`sharingSync.handoffs.test.ts`。約3秒後。途中の状態、1周して戻ったとき、断られて戻った変更）、integration                                                |

段4で作った試験（2026-12-17。実行計画11.11。上の表の「自動」の列のうち、unitとemulatorの一部に
当たる。表の「新規の`handoffs.test.ts`」は`src/features/sharing/domain/handoffs.test.ts`、
「`sharingSync.test.ts`」と書いた受け渡しの試験は、分けたfile
`src/features/sharing/data/sharingSync.handoffs.test.ts`にある。emulatorの試験は
`src/features/sharing/data/sharingHandoff.emulator.test.ts`、端末の記録の保存は
`sharingRepository.integration.test.ts`）:

| 要件ID         | 段4の試験が確かめること                                                                                                                                                         | 段4では確かめていないこと                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `SHR-HAND-001` | `give`と`take`の申し出の作成（unit、作り物のserver、emulator）                                                                                                                  | 画面の操作（段6）                                                         |
| `SHR-HAND-002` | 「誰でも」の申し出、文書の形（unit、emulator）                                                                                                                                  | 相手の一覧の画面（段6）                                                   |
| `SHR-HAND-003` | 遷移、先着、開き直し、`open`／`accepted`の間は出せないこと、拒否の原因の区別（unit、作り物のserver、emulatorの同時の受諾）                                                      | 3つのbrowserでの試験（段6）                                               |
| `SHR-HAND-004` | 成立で、受けた端末へ入り、渡した端末から外れること。各端末が、自分のrouteだけを送ること（代わりの口で。emulatorを含む）                                                         | appの実行列の口（段5）                                                    |
| `SHR-HAND-005` | `take`を申し出た端末へ、すぐ入ること。応じなければ、渡す側は変わらないこと（代わりの口で）                                                                                      | appの実行列の口（段5）、印（段6）                                         |
| `SHR-HAND-006` | 版ごとに1回。入れ直したitemを外さないこと。「後で」と答えた後に行うこと                                                                                                         | drag、範囲選択、dialogの間の判定（段5）                                   |
| `SHR-HAND-009` | 受託アイテムの一覧が求まること。開き直した後も、控えから求まること                                                                                                              | iconの数、window（段7）                                                   |
| `SHR-HAND-010` | 手動の`done`の書込。続けて渡したときの`done`                                                                                                                                    | 購入状態を変えたときの自動の`done`（段7、8）                              |
| `SHR-HAND-015` | つながっていない間は断り、outboxへ入れず、表示が残ること。控えから書込と出し入れを行わないこと。日ごとの設定に無い日は申し出られないこと                                        | 送受信を担当していないtabの画面（段6）                                    |
| `SHR-HAND-016` | itemが削除された申し出の削除。削除できる人（emulator）。当事者が退出した申し出を使わないこと。roomが終わると表示と端末の記録を消すこと。routeを比べ終わるまで出し入れを待つこと | ―（退出、remove、終了での削除は、段10で作った。下の「段10で作った試験」） |

段5で作った試験（2026-12-17。実行計画11.14。上の表の「自動」の列のうち、`externalRoutes.test.ts`と、
操作中の待ちのintegrationに当たる。試験のfileと内容は、検証計画6.2fの「段5で作った試験」。申し出る
画面が無いので、2つのbrowserの試験は、成立した後の申し出の文書を、rulesを通さずに書く）:

| 要件ID         | 段5の試験が確かめること                                                                                                                                                    | 段5では確かめていないこと                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `SHR-HAND-004` | appの計算と、appの保存の列で、受けた端末へ入り、渡した端末から外れること。実際のapp（2つのbrowser）で、実行列が変わり、それぞれが自分のrouteを送ること                     | 画面の操作からの一連の動き（段6）                 |
| `SHR-HAND-005` | `take`を申し出た端末へ、appの計算で、すぐ入ること（unit）                                                                                                                  | 実際のappでの`take`、印（段6）                    |
| `SHR-HAND-006` | 確認なしで外れること。操作中（drag、範囲選択、dialog、menu）は外さず、終わると外すこと（unit、integration）。実際のappで、dialogが開いている間は外れず、閉じると外れること | 実際のappでの、dragと範囲選択の間の待ち。お知らせ |
| `SHR-HAND-007` | 仮の位置（同じスペース、同じhallと優先度、hallの順）。その日のmodeを変えないこと（unit、integration、2つのbrowser）                                                        | 位置を決める画面と、その画面を閉じたとき（段7）   |
| `SHR-HAND-008` | 入れ直しの計算（同じhallと優先度の中だけ。別のhallの位置は断る）                                                                                                           | 位置を決める画面（段7）                           |
| `SHR-HAND-018` | 今あるunit、integration、worker、2つのbrowserの試験（29件）が、そのまま通ること。候補列のfilterの待ち方が、変わらないこと                                                  | 段6から後の画面                                   |

段6で作った試験（2026-12-18。実行計画11.16。上の表の「自動」の列のうち、画面のintegrationと、
E2Eの「新規のspec」に当たる。試験のfileと内容は、検証計画6.2fの「段6で作った試験」）:

| 要件ID         | 段6の試験が確かめること                                                                                                                                                                                                                                        | 段6では確かめていないこと                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `SHR-HAND-001` | 「メンバーへ渡す」（複数選択のbarと、行の長押しのmenu）と「このアイテムを引き受ける」から、申し出が作られること（integration、実際のappの2つのbrowser。PC表示の行のmenuは、2026-12-18に足した。`SHR-DEC-088`）。hostとmemberの両方が、申し出て、応じられること | スマートフォン表示の長押しのmenuを、実際のappで開くこと（menuの中身は、integration）               |
| `SHR-HAND-002` | 相手の一覧（memberごとと「誰でも」）。「誰でも」の申し出に「断る」が無いこと（integration、2つのbrowser）                                                                                                                                                      | 期限と文を持たないことだけを見る試験は、無い                                                       |
| `SHR-HAND-003` | 受ける、断る、取り消す（integration、2つのbrowser）。「誰でも」を2人が同時に受けると、1人だけが受け取り、もう1人に「先に受けた人がいます。」と出て、実行列が変わらないこと（3つのbrowser。実際のrules）                                                        | ―                                                                                                  |
| `SHR-HAND-004` | 画面の操作から、受けた端末へ入り、渡した端末から外れること（2つのbrowser）。申し出が開いている間は、どちらも変わらないこと                                                                                                                                     | 片方の端末だけが反映した状態の印を、実際のappで見ること                                            |
| `SHR-HAND-005` | 「引き受ける」を押すと、すぐ自分の実行列へ入り、相手の実行列は、相手が応じるまで変わらないこと（integration、2つのbrowser）。行が移った先の印へ、focusが移ること                                                                                               | ―                                                                                                  |
| `SHR-HAND-006` | 渡した側で、確認なしで外れ、外れたことのお知らせが出ること。panelを開いている間は外れず、閉じると外れること（2つのbrowser）                                                                                                                                    | 実際のappでの、dragと範囲選択の間の待ち                                                            |
| `SHR-HAND-011` | panelの節、iconの印（未読の設定に従わない）、届いたときの1回の通知（開く前からあった申し出では出ない）、行の印（3種類。色に頼らない）、地図のcellの印、filterの例外、privacyの1文（unit、integration、E2E）                                                    | 実際の大きさの地図での、cellの印の見え方（`M-HAND-011`）                                           |
| `SHR-HAND-015` | つながっていない間は、申し出る・受ける・断る・取り消す・引き受けるを、理由を示して断り、serverへ書かず、つながった後にも送らないこと。表示が残ること。入口が、送受信を担当するtabの、共有中のeventでだけ出る                                                   | 送受信を担当していないtabを、実際のappの2つのtabで見ること                                         |
| `SHR-HAND-016` | 相手が退出した申し出が、表示と印から消えること（unit、2つのbrowser）。残った申し出のために断られたとき、理由の文が出ること。残った当事者の端末が、10秒待ってから、serverの文書を消し、もう一度申し出られること（unit、2つのbrowser。`SHR-DEC-092`）            | ―（退出、remove、終了の書込の中での削除と、当事者が1人も残っていない申し出の削除は、段10で作った） |
| `SHR-HAND-017` | 15分確認できていないmemberに「未確認」が出て、選べること（integration）。つながっているmemberには、出なくなること（2つのbrowser）                                                                                                                              | ―                                                                                                  |
| `SHR-HAND-018` | 今あるunit、integration、worker、browserの試験が、そのまま通ること。新しい表示に、読み上げ用の領域が無いこと。名前・役割・構造のaxeの検査（integration）                                                                                                       | 段7から後の画面                                                                                    |

段7で作った試験（2026-12-18。実行計画11.22。上の表の「自動」の列のうち、受託アイテムと、位置を決める
画面の分に当たる。試験のfileと内容は、検証計画6.2fの「段7で作った試験」）:

| 要件ID         | 段7の試験が確かめること                                                                                                                                                                                                                                                                | 段7では確かめていないこと                                                                       |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `SHR-HAND-007` | 受けた直後と、「引き受ける」を申し出た直後に、位置を決める画面が開くこと。断ったとき、失敗したときは、開かないこと。決めずに閉じても、itemが仮の位置のまま実行列に残ること（integration、2つのbrowser）                                                                                | ―                                                                                               |
| `SHR-HAND-008` | 地図がある日は地図から開き、2列の画面へ切り替えられること。地図の番号を押して入れ直せること。地図が無い日は2列の画面だけであること。drag、「上へ」「下へ」「この位置に決める」（keyboardを含む）で入れ直し、自分のrouteが送られること（unit、integration、2つと3つのbrowser。幅375px） | 実際の大きさの地図での見え方（`M-HAND-008`）。itemの場所が地図に無いときを、実際のappで見ること |
| `SHR-HAND-009` | iconの「託N」と名前、panelの入口、window（一覧、渡した人、3つのbutton）。Escapeで閉じ、focusが戻ること。読み上げ用の領域が無いこと。axeの検査（integration、2つと3つのbrowser）                                                                                                        | 再読み込みの後の表示を、実際のappで見ること（控えからの一覧は、段4のunit）。`M-HAND-009`        |
| `SHR-HAND-010` | 購入状態か、限数で買った数を変えると`done`になり、itemは実行列に残ること。金額、メモ、内容の変更、ほかの人の変更では、ならないこと。つながっていない間の分を、つながった後、appを開き直した後に書くこと。「受託を終える」。windowから別のmemberへ渡せること（unit、integration、E2E）  | 続けて渡して成立したときの`done`を、実際のappで、最後まで見ること（段4のunitにある）            |
| `SHR-HAND-018` | 共有していないeventの地図で、新しい枠（`markedCell`）を描かないこと（integration）。今あるunit、integration、worker、browserの試験が、そのまま通ること                                                                                                                                 | 段8から後の画面                                                                                 |

段8で作った試験（2026-12-19。実行計画11.25。上の表の「自動」の列のうち、限数の引継ぎの分に当たる。
表の`SHR-HAND-012`の「`purchaseQuantity.test.ts`」は、新規の`domain/handoffMarks.test.ts`になった
（残りの数は、共有の側で求める。`utils/purchaseQuantity.ts`は、変えていない）。「新規のspec」は、
`sharing-limited-carry.spec.ts`である。試験のfileと内容は、検証計画6.2fの「段8で作った試験」）:

| 要件ID         | 段8の試験が確かめること                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 段8では確かめていないこと                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `SHR-HAND-010` | 限数にしただけ、限数の買った数を変えただけでは、`done`にならないこと。限数から「購入済」になると、`done`になること（unit、integration、2つのbrowser。`SHR-DEC-122`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ―                                                                                                                   |
| `SHR-HAND-012` | 残りの数と印（「託 残り3」。色に頼らない文。受託アイテムでないitem、買った数が未入力の限数、追っているroomの外では出ない）。限数の入力の、「これまでの購入数」「今回の購入数」の形と、合計、残り、切り替え、今ある確認へ進むこと。受託アイテムでないitemの入力が変わらないこと。買い足しがserverへ届くこと（unit、integration、2つのbrowser。幅375px。axe）                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 受け取った側のfocus modeのcardでの印（focus modeのcardには、共有の印が無い。段9で見直す）                           |
| `SHR-HAND-013` | 「記録後誰かに渡す」が、共有中で、選んでいるitemに、限数で、この端末の実行列にあるものがあるときだけ出ること。押すと、回答を記録して、相手を選ぶdialogが開き、申し出が書かれること。売切、実行列に無いitem、追っているroomの外では出ず、画面が今までと同じであること（integration。listの「実行」modeは、2つのbrowser。keyboard）。headerを隠す設定のときも、listの「実行」modeとfocus modeで出て、押すと申し出が書かれること。「全限数」で開く、複数のitemの画面で押すと、選んだitemが、1回の相手選びで申し出られること（listの「実行」modeとfocus mode）。一部のitemだけを選んで押すと、選んだitemだけが申し出られること。「全売切」の後の画面では、出ないこと（listの「実行」mode、focus modeの訪問先、地図のマスから開いたスペース。限数だったitemを売切にした直後を含む）（どれも、2つのbrowser。2026-12-19に足した） | 設定で「事後通販･頒布可否確認」を止めているときに、画面が出ないこと（今ある試験で、画面そのものについては見ている） |
| `SHR-HAND-018` | 共有していないeventの、限数の入力と、「事後通販･頒布可否確認」の画面が、今までの形であること（integration。今あるunit、integration、browserの試験が、そのまま通ること）。新しい表示に、読み上げ用の領域が無いこと                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 段9の画面                                                                                                           |

段8で決まった点（`SHR-DEC-121`〜`126`。2026-12-19に、利用者が決めた。実行計画11.25）の試験は、次の
行に含まれる。

| 決定          | 行                    | 試験                                                                                                                                         |
| ------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-121` | `SHR-HAND-012`        | unit（`handoffMarks.test.ts`。印の文）、integration、E2E                                                                                     |
| `SHR-DEC-122` | `SHR-HAND-010`        | unit（`handoffs.test.ts`の`purchaseDealsWithItem`、`sharingSync.handoffs.test.ts`。期待を改めた）、integration、E2E（6秒待っても受託が続く） |
| `SHR-DEC-123` | `SHR-HAND-012`        | integration（2つの形、切り替え、focus、合計の文、確認へ進むこと）、E2E                                                                       |
| `SHR-DEC-124` | `SHR-HAND-013`        | unit（buttonの名前）、integration、E2E                                                                                                       |
| `SHR-DEC-125` | `SHR-HAND-009`、`012` | 入力の画面の文は、integrationとE2Eが見ている。windowの説明の文を、そのまま見る試験は、無い（文は`handoffTexts.ts`の1か所）                   |
| `SHR-DEC-126` | `SHR-HAND-012`        | unit（買った数が未入力のとき、残りを求めない）、integration（印が出ない）                                                                    |

段9で作った試験（2026-12-19。実行計画11.29。上の表の`SHR-HAND-014`の分に当たる。試験のfileと内容は、
検証計画6.2fの「段9で作った試験」）:

| 要件ID         | 段9の試験が確かめること                                                                                                                                                                                                                                                                                                                                                                                                                                                               | まだ無い試験                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `SHR-HAND-014` | 受け取った側で、限数の受託アイテムが、「購入済み」に数えられず、残りの数の分が「残りの合計」に入り、スペース一覧とfocus modeの地図のマスで「未購入」になること（unit、integration、2つのbrowser。地図のマスは、unitだけ）。受託している間は、買い足しても変わらず、買い終える・「受託を終える」で、今までの数え方に戻ること。渡した側、限数でない受託アイテム、買った数が未入力の限数、追っているroomの外では、変わらないこと。focus modeのcardに、残りの印が出ること（2つのbrowser） | focus modeの終わりの画面の件数と、訪問先の見出しの色を見るintegration。focus modeの地図のマスを、実際のappで見ること |
| `SHR-HAND-018` | 集合を渡さないとき（共有していないevent）に、訪問先の索引、スペース一覧の区分とentry、地図のマス、footerの結果が、今までと同じであること（今あるunit、integration、browserの試験が、変えずに通ること）。新しい表示と、読み上げ用の領域を、足していないこと                                                                                                                                                                                                                            | 性能の測定（測らない。`SHR-DEC-056`）                                                                                |

段9で決まった点（`SHR-DEC-127`〜`130`。2026-12-19に、利用者が決めた。実行計画11.29）の試験は、次の
行に含まれる。

| 決定          | 行             | 試験                                                                                                                      |
| ------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-127` | `SHR-HAND-014` | unit（買い足しの後も残りのまま）、integration、E2E（買い足して6秒待っても「購入済み」に数えない。「受託を終える」で戻る） |
| `SHR-DEC-128` | `SHR-HAND-014` | unit（単価 × 残りの数）、integration、E2E（¥1,500、買い足して¥1,000）                                                     |
| `SHR-DEC-129` | `SHR-HAND-014` | 専用の試験は、無い（確認と通知のcode`navigationGuard.ts`を、変えていない。今ある試験が、そのまま通る）                    |
| `SHR-DEC-130` | `SHR-HAND-012` | E2E（focus modeのcardの印と、その文）                                                                                     |

段10で作った試験（2026-12-19。実行計画11.30。rulesは、変えていない。試験の内容は、検証計画6.2fの
「段10で作った試験」）:

| 要件ID         | 段10の試験が確かめること                                                                                                                                                                                                                                                                                                                                                                  | まだ無い試験                                                                      |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `SHR-HAND-016` | 退出とremoveが、その人が当事者の申し出（「誰でも」を受けた人の分を含む）だけを、同じ書込で消すこと。終了が、memberの削除の前に、全部の申し出を消すこと（unit、emulator、2つのbrowser。browserは、退出だけ）。memberの退出の書込が、もう無い申し出のために断られたとき、読み直して、2回目で退出すること（unit、emulator）。当事者が1人も残っていない申し出を、hostの端末が消すこと（unit） | removeと終了を、実際のappで見ること。100件を超える申し出を、実際のrulesで消すこと |
| `SHR-HAND-011` | 相手がroomからいなくなったときのお知らせ（文と、通知を出すかどうか。unit、2つのbrowser）。退出の確認に、件数と結果の文が出ること（unit、integration、2つのbrowser。幅375px）                                                                                                                                                                                                              | removeされたときのお知らせを、実際のappで見ること                                 |
| `SHR-HAND-018` | 新しい文に、読み上げ用の領域が無いこと（integration）。今あるunit、integration、worker、browserの試験が、そのまま通ること（期待を改めたのは、removeの呼び出しの並びの1件と、診断情報の文の1件）                                                                                                                                                                                           | 性能の測定（測らない。`SHR-DEC-056`）                                             |
| `SHR-NFR-005`  | 診断情報に、itemの追加の状態と、自分が追加した件数が出て、itemのIDが出ないこと（unit）                                                                                                                                                                                                                                                                                                    | ―                                                                                 |

段10で決まった点（`SHR-DEC-131`〜`133`。2026-12-19に、利用者が決めた。実行計画11.30）の試験は、次の
行に含まれる。

| 決定          | 行                             | 試験                                                                                                                                             |
| ------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SHR-DEC-131` | `SHR-HAND-011`、`SHR-HAND-016` | unit（`handoffTexts.test.ts`、`sharingSync.handoffNotices.test.ts`）、E2E（`sharing-handoff-screens.spec.ts`。紫の通知と、panelの2つのお知らせ） |
| `SHR-DEC-132` | `SHR-HAND-011`                 | unit（`handoffTexts.test.ts`）、integration（`SharingFlows.integration.test.tsx`）、E2E（同じspec。幅375px）                                     |
| `SHR-DEC-133` | `SHR-NFR-005`、`SHR-ADD-005`   | unit（`diagnostics.test.ts`）                                                                                                                    |

段10の後に決まった点（`SHR-DEC-134`〜`137`。2026-12-20に、利用者が決めた。実行計画11.31。どれも、
実装は変えていない）:

| 決定          | 行             | 試験                                                                                                                    |
| ------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `SHR-DEC-134` | `SHR-HAND-011` | unit（`handoffTexts.test.ts`。「誰でも」宛ては数えない）、integration（`SharingFlows.integration.test.tsx`）            |
| `SHR-DEC-135` | `SHR-HAND-011` | unit（`handoffTexts.test.ts`。文そのもの）。退出とremoveで同じ文になることを見る試験は、無い（端末は、2つを見分けない） |
| `SHR-DEC-136` | `SHR-HAND-016` | 専用の試験は、無い（消す処理を、足していない）                                                                          |
| `SHR-DEC-137` | `SHR-NFR-009`  | 試験は、無い（運用の決定。測った値は、運用計画8.6）                                                                     |

rehearsalで見つけた点の決定（`SHR-DEC-142`〜`149`。2026-12-20に、利用者が決めた。実行計画11.34。
`144`と`149`は、実装を変えていない）:

| 決定          | 行                           | 試験                                                                                                                                                                                                                                                                                                                                                                           |
| ------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SHR-DEC-142` | `SHR-ADD-001`、`SHR-LOC-001` | unit（`useShoppingItemMutationCommands.test.tsx`。既存のeventへの追加は、止めない通知。口が無いときは、今までの通知。新しいeventへの取り込みは、今までの通知）、E2E（`sharing-member-add.spec.ts`。通知が出て、browserの箱が出ない）                                                                                                                                           |
| `SHR-DEC-143` | `SHR-NFR-004`                | unit（`roomDocuments.test.ts`。版の前後、`sharingSync.offline.test.ts`。前の版のroomは`room_outdated`で止まり、送受信しない、`syncState.test.ts`。文、`outbox.test.ts`。待っても再開しない）、integration（`SharingFlows.integration.test.tsx`。roomの画面の「状態」）                                                                                                         |
| `SHR-DEC-144` | `SHR-HAND-008`               | 専用の試験は、無い（変えていない）                                                                                                                                                                                                                                                                                                                                             |
| `SHR-DEC-145` | `SHR-UX-008`、`SHR-HAND-012` | unit（`sharingSync.test.ts`。買えた数の変更は「購入数を 2/3 に変更しました」、金額の変更は今までの文）                                                                                                                                                                                                                                                                         |
| `SHR-DEC-146` | `SHR-UX-008`                 | unit（`sharingSync.test.ts`。同じ人・同じitemは最後の1件。戻した場合。ほかの人のお知らせは消さない）                                                                                                                                                                                                                                                                           |
| `SHR-DEC-147` | `SHR-LIFE-001`               | integration（`SharingMapStatus.integration.test.tsx`。panelのmemberの文）                                                                                                                                                                                                                                                                                                      |
| `SHR-DEC-148` | `SHR-LIFE-008`               | integration（`SharingFlows.integration.test.tsx`。期限が切れたroomで、確認の文とbuttonが「一覧から外す」）                                                                                                                                                                                                                                                                     |
| `SHR-DEC-149` | `SHR-UX-008`                 | 専用の試験は、無い（変えていない）                                                                                                                                                                                                                                                                                                                                             |
| `SHR-DEC-150` | `SHR-LOC-001`                | 専用の試験は、無い（変えていない。今までの箱は、unitの「新しいeventへの取り込みは、今までの通知」が見ている）                                                                                                                                                                                                                                                                  |
| `SHR-DEC-153` | `SHR-HAND-008`               | integration（`SharingPlaceMap.integration.test.tsx`。受け取ったitemを入れた順路を渡す。自身の番号と、その前後の線は「いまの位置」。同じ番号に重なるときは、ほかの訪問先を尋ねる。ほかの訪問先が1つでも押せる）                                                                                                                                                                 |
| `SHR-DEC-154` | `SHR-HAND-008`               | unit（`externalRoutes.test.ts`。訪問先は、まとまりの順。画面が出す場所は、どれも入れ直しの計算が受け付ける）、integration（`SharingEntrusted.integration.test.tsx`。番号は、受け取ったitemを数える）                                                                                                                                                                           |
| `SHR-DEC-155` | `SHR-HAND-008`               | integration（`SharingEntrusted.integration.test.tsx`。行の上半分は前、下半分は後。入れられない並びの行は、接している側だけ）                                                                                                                                                                                                                                                   |
| `SHR-DEC-156` | `SHR-HAND-008`               | integration（`SharingPlaceMap.integration.test.tsx`。断りの文と質問は、地図の後に置く。`SharingEntrusted.integration.test.tsx`。結果の文は、並びの後に置く）                                                                                                                                                                                                                   |
| `SHR-DEC-157` | `SHR-HAND-008`               | 専用の試験は、無い（appの地図は、変えていない。位置を決める画面の補いは、`SharingPlaceMap.integration.test.tsx`の`has the map drawn again when the size of its container changes`が見ている）                                                                                                                                                                                  |
| `SHR-DEC-158` | `SHR-ADD-006`                | unit（`shareability.test.ts`、`sharedMap.test.ts`、`itemChangeGuard.test.ts`、`sharingSync.memberAdd.test.ts`。600件は通り、601件は断る）、rules（`rules-rooms.test.mjs`、`rules-members.test.mjs`、`rules-maps-routes.test.mjs`。600は通り、601は拒否）、emulatorのclient（`roomService.emulator.test.ts`。600件のroomを作り、memberが全件を読む。601件は、何も書かずに断る） |

## 19. 中断したmemberのrouteの引き継ぎ

2026-12-23に、作ると決めた（要件4.16。server契約は`sharing-fs-v4`）。rulesは段1で、中断の印を付ける、
外すまでのclientと試験は段2で、引き継ぎの記録の読み書きと端末の出し入れは段3で、引き継ぐ画面（範囲を
選ぶ、確定、同時の扱い、「元に戻す」）は段4で、実行列へ入れる順の計算と、方式を選ぶ段は段5で、本人が
戻ったときの確認、中断中の操作の後の確認、「返す」は段6で、退出、remove、終了での片付けと確認の文は
段7で作った。段8で、行の残りの試験を足した（実行計画11.40）。下の表は、作る試験の計画である。状態は、
行の試験が全部そろうまで、`NOT AVAILABLE`とする。そろった行は、`NOT RUN`（release候補では、まだ判定
していない）へ改める。段8で、全部の行が`NOT RUN`になった。段ごとに作った試験の名前は、表の下に書き足す。
列の読み方は、17章と同じである（期待結果は、検証計画6.2g）。性能は、距離の計算の時間だけを、診断として
測る（`SHR-DEC-206`。合格の判定には使わない）。

| 要件ID         | 期待結果 | 自動                                                                                                                                                                              | 手動                                                         | 段階                       | 状態      |
| -------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------- | --------- |
| `SHR-TAKE-001` | 6.2g     | `A-TAKE-001`: rules（新規の`rules-pauses.test.mjs`。作成、削除、read）、emulator（2つのclient）、unit（新規の`pauses.test.ts`）                                                   | `M-TAKE-001`: 実際の2つの端末で、印を付ける、外す（利用者）  | sharing-fs-v4（段1、2）    | `NOT RUN` |
| `SHR-TAKE-002` | 6.2g     | `A-TAKE-002`: integration（member欄のmenu、確認、「退出する」の確認の「中断する」）                                                                                               | ―                                                            | sharing-fs-v4（段2、7）    | `NOT RUN` |
| `SHR-TAKE-003` | 6.2g     | `A-TAKE-003`: unit（印の一覧の差からの通知）、integration（通知、お知らせ、「残りを引き継ぐ」）、E2E（新規のspec）                                                                | ―                                                            | sharing-fs-v4（段2）       | `NOT RUN` |
| `SHR-TAKE-004` | 6.2g     | `A-TAKE-004`: unit（`pauses.test.ts`。icon の印を出す条件）、integration（札、行と地図の印、読み上げ用の領域が無いこと）、axe                                                     | `M-TAKE-004`: 狭い画面で、印の見え方を確かめる（利用者）     | sharing-fs-v4（段2）       | `NOT RUN` |
| `SHR-TAKE-005` | 6.2g     | `A-TAKE-005`: integration（1行の表示、「中断を外す」、操作の後の確認が1回、ほかの日では出ない）                                                                                   | ―                                                            | sharing-fs-v4（段2、6）    | `NOT RUN` |
| `SHR-TAKE-006` | 6.2g     | `A-TAKE-006`: unit（`otherMemberPlacements.test.ts`。印がある人の分を隠さない）                                                                                                   | ―                                                            | sharing-fs-v4（段2）       | `NOT RUN` |
| `SHR-TAKE-007` | 6.2g     | `A-TAKE-007`: rules（新規の`rules-takeovers.test.mjs`。印が無いと作れない、1人だけ）、unit（`handoffs.test.ts`）、E2E（新規のspec）                                               | `M-TAKE-007`: 実際の2つの端末で、引き継ぐ（利用者）          | sharing-fs-v4（段1、3）    | `NOT RUN` |
| `SHR-TAKE-008` | 6.2g     | `A-TAKE-008`: rules（`rules-takeovers.test.mjs`。書けるのは本人、read）、rules（`rules-maps-routes.test.mjs`。他人のrouteを書けないことの回帰）、unit（`externalRoutes.test.ts`） | ―                                                            | sharing-fs-v4（段1、3）    | `NOT RUN` |
| `SHR-TAKE-009` | 6.2g     | `A-TAKE-009`: integration（一覧と地図、全部・hall・item・マスの選択、取得済み、注意書き）、E2E（新規のspec。スマートフォンの幅）                                                  | `M-TAKE-009`: 実際の地図で、範囲を選ぶ（利用者）             | sharing-fs-v4（段4）       | `NOT RUN` |
| `SHR-TAKE-010` | 6.2g     | `A-TAKE-010`: emulator（同時の引き継ぎ）、integration（取れる分の確認、0件、印が外れたとき）                                                                                      | ―                                                            | sharing-fs-v4（段3、4）    | `NOT RUN` |
| `SHR-TAKE-011` | 6.2g     | `A-TAKE-011`: rules（`take`から`takeover`へ）、unit（`handoffs.test.ts`。飛ばす申し出、引き継ぎの中で受ける申し出）、integration（件数と理由）                                    | ―                                                            | sharing-fs-v4（段1、3、4） | `NOT RUN` |
| `SHR-TAKE-012` | 6.2g     | `A-TAKE-012`: rules（引き継いだ人による`done`）、emulator、unit（`takeovers.test.ts`）                                                                                            | ―                                                            | sharing-fs-v4（段1、3）    | `NOT RUN` |
| `SHR-TAKE-013` | 6.2g     | `A-TAKE-013`: unit（新規の`takeoverOrder.test.ts`。方式A、B、まとまり、時間の上限）、integration（計算の間も操作できる）                                                          | `M-TAKE-013`: 実際の地図で、入れた順を確かめる（利用者）     | sharing-fs-v4（段5）       | `NOT RUN` |
| `SHR-TAKE-014` | 6.2g     | `A-TAKE-014`: unit（`takeoverOrder.test.ts`。始点、場所が無いitem、地図が無い日、新しいhall）、integration（始点を選ぶbutton、hallの順）                                          | ―                                                            | sharing-fs-v4（段5）       | `NOT RUN` |
| `SHR-TAKE-015` | 6.2g     | `A-TAKE-015`: unit（`takeoverOrder.test.ts`。ずれ）、integration（要約と一覧、地図での確認）                                                                                      | ―                                                            | sharing-fs-v4（段5）       | `NOT RUN` |
| `SHR-TAKE-016` | 6.2g     | `A-TAKE-016`: unit（`handoffs.test.ts`。受託アイテム、誰の操作で済んでも外れる）、integration（「託 残りN」）                                                                     | ―                                                            | sharing-fs-v4（段3）       | `NOT RUN` |
| `SHR-TAKE-017` | 6.2g     | `A-TAKE-017`: integration（「元に戻す」。次の変更で消える）、unit（前の並びへ戻す）                                                                                               | ―                                                            | sharing-fs-v4（段4、5）    | `NOT RUN` |
| `SHR-TAKE-018` | 6.2g     | `A-TAKE-018`: integration（外す・「受託を終える」の確認、断ると外さない、つながっていないとき）                                                                                   | ―                                                            | sharing-fs-v4（段6）       | `NOT RUN` |
| `SHR-TAKE-019` | 6.2g     | `A-TAKE-019`: unit（`routeView.test.ts`。引き継がれた分を除く）、integration（回る順番の表示）                                                                                    | ―                                                            | sharing-fs-v4（段3）       | `NOT RUN` |
| `SHR-TAKE-020` | 6.2g     | `A-TAKE-020`: unit（`handoffs.test.ts`。尋ねる対象、控え）、rules（`holderKept`）、integration（一覧、2つのbutton、印を外す、増えた分）、E2E（新規のspec）                        | `M-TAKE-020`: 実際の端末で、戻ったときの確認を見る（利用者） | sharing-fs-v4（段1、6）    | `NOT RUN` |
| `SHR-TAKE-021` | 6.2g     | `A-TAKE-021`: rules（返す。印の有無によらない）、emulator（返した分を別の人が引き継ぐ）、unit（入れ直しの判断）、integration（一部だけ返す）                                      | ―                                                            | sharing-fs-v4（段1、6）    | `NOT RUN` |
| `SHR-TAKE-022` | 6.2g     | `A-TAKE-022`: unit（申し出の一覧の差からの通知。まとめ方、件数）、integration                                                                                                     | ―                                                            | sharing-fs-v4（段3）       | `NOT RUN` |
| `SHR-TAKE-023` | 6.2g     | `A-TAKE-023`: rules（印が無いと作れない。済んだ記録は残る）、unit、emulator（印が外れた後の、返す、`done`）                                                                       | ―                                                            | sharing-fs-v4（段1、3）    | `NOT RUN` |
| `SHR-TAKE-024` | 6.2g     | `A-TAKE-024`: emulator（退出、remove、終了での削除。付けた人の退出では残る）、integration（確認の文の件数）                                                                       | ―                                                            | sharing-fs-v4（段7）       | `NOT RUN` |
| `SHR-TAKE-025` | 6.2g     | `A-TAKE-025`: rules（hostへの印）、integration（hostだけの操作は、引き継いだ人に出ない）                                                                                          | ―                                                            | sharing-fs-v4（段1、2）    | `NOT RUN` |
| `SHR-TAKE-026` | 6.2g     | `A-TAKE-026`: unit（つながっていないときに断る）、integration（押せない形と理由、送受信を担当していないtab）                                                                      | ―                                                            | sharing-fs-v4（段2、3）    | `NOT RUN` |
| `SHR-TAKE-027` | 6.2g     | `A-TAKE-027`: unit（共有していないeventでの空の値）、既存の回帰（共有を無効にしたbuildの試験、`test:a11y`）                                                                       | ―                                                            | sharing-fs-v4（全部の段）  | `NOT RUN` |

この変更は、上の章の次の行の試験も変える見込みである。`sharing-fs-v4`のrelease候補では、判定し直す:
`SHR-HAND-003`、`SHR-HAND-006`、`SHR-HAND-009`、`SHR-HAND-010`、`SHR-HAND-016`（申し出の文書の形、
持ち主の端末の動き、受託アイテム、片付け）、`SHR-MARK-001`、`SHR-MARK-005`（印の形、filterの例外）、
`SHR-ROUTE-008`、`SHR-LIFE-002`、`SHR-LIFE-009`、`SHR-LIFE-010`（退出、remove、終了での削除）、
`SHR-UX-004`、`SHR-UX-008`（同期のiconとpanel）、`SHR-SEC-005`、`SHR-SEC-006`（文面とread）、
`SHR-NFR-004`（protocol version）、`SHR-NFR-010`、`SHR-NFR-011`（性能未確認）。

段3で作った試験（2026-12-23。内容は、検証計画6.2gの「段3で作った試験」）: unit `domain/takeovers.test.ts`、
`data/sharingSync.takeovers.test.ts`、`domain/routeView.test.ts`、integration
`components/SharingPauses.integration.test.tsx`、`components/SharingRouteViewButton.integration.test.tsx`、
emulator `data/sharingTakeover.emulator.test.ts`、E2E `tests/sharing-browser/sharing-pause.spec.ts`。
表の「unit（`handoffs.test.ts`）」のうち、引き継ぎの分は、`takeovers.test.ts`に置いた。`SHR-TAKE-004`
（同期のiconの印）、`007`、`008`、`010`、`011`、`016`、`022`、`026`は、段3の分の試験はできたが、行の
残りの試験（引き継ぐ画面のintegrationとE2E）が、まだ無いので、`NOT AVAILABLE`のままとする。

段4で作った試験（2026-12-23。内容は、検証計画6.2gの「段4で作った試験」）: unit
`domain/takeoverChoice.test.ts`、integration `components/SharingTakeover.integration.test.tsx`、
`components/SharingTakeoverMap.integration.test.tsx`、E2E `tests/sharing-browser/sharing-takeover.spec.ts`。
これで、行の試験がそろった`SHR-TAKE-003`、`007`、`009`、`010`、`011`を、`NOT RUN`へ改めた。`SHR-TAKE-017`
（「元に戻す」）は、段4の分の試験はできたが、前の並びへ戻すunitが、方式A・Bを入れる段5になるので、
`NOT AVAILABLE`のままとする。`SHR-TAKE-016`（「託 残りN」のintegration）、`022`（通知のintegration。
通知は、E2Eで見ている）、`026`（送受信を担当していないtab）も、行の残りの試験が無いので、そのままとする。

段5で作った試験（2026-12-23。内容は、検証計画6.2gの「段5で作った試験」）: unit
`domain/takeoverDistances.test.ts`、`domain/takeoverOrder.test.ts`、`domain/takeoverPlan.test.ts`、
`data/takeoverOrderClient.test.ts`、`features/consistency/domain/externalRoutes.test.ts`（並べ直す口）、
`data/sharingSync.takeovers.test.ts`（渡した順で入る、前の順へ戻る）、worker
`worker/takeoverOrderProtocol.worker.test.ts`、integration
`components/SharingTakeoverMethod.integration.test.tsx`、
`components/SharingTakeoverRouteMap.integration.test.tsx`、
`components/SharingTakeover.integration.test.tsx`（方式を選ぶ段を通る流れ）、E2E
`tests/sharing-browser/sharing-takeover.spec.ts`。表の`SHR-TAKE-014`の「地図が無い日」は、
結合試験（`SharingTakeover.integration.test.tsx`。地図が無い日と、地図に場所の無いitemだけのときは、
方式を尋ねない）に置いた。これで、行の
試験がそろった`SHR-TAKE-013`、`014`、`015`、`017`を、`NOT RUN`へ改めた。`M-TAKE-013`（実際の地図で、
入れた順を確かめる）は、まだ行っていない。距離の計算の時間の診断
（`domain/takeoverOrder.diagnostic.test.ts`。`SHR-DEC-206`）は、合格の判定に使わない。

段6で作った試験（2026-12-23。内容は、検証計画6.2gの「段6で作った試験」）: unit
`domain/takeovers.test.ts`（尋ねる対象、控え、返されたら入れ直す）、`data/sharingSync.takeovers.test.ts`
（持ち主の端末、手で外した引き継ぎ、本人の操作の数え方）、emulator
`data/sharingTakeover.emulator.test.ts`（残す、外す、返されて入り直す）、integration
`components/SharingReturnHost.integration.test.tsx`、E2E
`tests/sharing-browser/sharing-takeover-return.spec.ts`。これで、行の試験がそろった`SHR-TAKE-005`、`018`、
`020`、`021`を、`NOT RUN`へ改めた。`SHR-TAKE-018`の「断ると外さない」は、外した直後に確かめ、断ると
実行列へ戻す作りで確かめている（設計20.8の「段6で作った分」）。`SHR-TAKE-020`の手動の確認
（`M-TAKE-020`）は、まだである。

段7で作った試験（2026-12-23。内容は、検証計画6.2gの「段7で作った試験」）: unit
`data/roomService.test.ts`、`data/sharingSync.takeovers.test.ts`、emulator
`data/roomService.emulator.test.ts`、integration `components/SharingFlows.integration.test.tsx`、E2E
`tests/sharing-browser/sharing-takeover-leave.spec.ts`。これで、行の試験がそろった`SHR-TAKE-024`と、
「退出する」の確認の「中断する」ができた`SHR-TAKE-002`を、`NOT RUN`へ改めた。

段8で作った試験（2026-12-23。内容は、検証計画6.2gの「段8で作った試験」）: integration
`components/SharingLimitedCarry.integration.test.tsx`（引き継いだitemの「託 残りN」）、
`components/SharingPauses.integration.test.tsx`（引き継いだ、返したの通知。roomを追っていないtab。共有
していないevent）、`components/SharingFlows.integration.test.tsx`（hostの残りを引き継いだ人に、hostだけの
操作が出ない）。これで、残りの行を、`NOT RUN`へ改めた。行ごとの補足:

- `SHR-TAKE-004`: 表の「unit（`pauses.test.ts`。iconの印を出す条件）」は、残りの計算のunit
  （`domain/takeovers.test.ts`の`describeRemaining`）と、iconの印の結合試験
  （`SharingPauses.integration.test.tsx`。残りがある間だけ出る、表示中の日だけ）に置いた。
- `SHR-TAKE-008`: rules（`rules-takeovers.test.mjs`の、他人の名前の記録の拒否。
  `rules-maps-routes.test.mjs`の、他人のrouteの書込の拒否）と、unit（`externalRoutes.test.ts`の
  「an item that comes in」）は、段1、3でできていた。
- `SHR-TAKE-016`: 「誰の操作で済んでも外れる」は、持ち主が買い終えたときを、結合試験で見た。
- `SHR-TAKE-022`: 通知の文とまとめ方はunit（`sharingSync.takeovers.test.ts`、`takeovers.test.ts`）、
  画面とpanelへ出ることは結合試験。
- `SHR-TAKE-025`: hostへの印はrules（`rules-pauses.test.mjs`）と結合試験（`SharingPauses`の、hostを
  中断にする流れ）。
- `SHR-TAKE-026`: 送受信を担当していないtabは、roomを追わないので、印と引き継ぎの入口が出ないことを、
  結合試験で見た。理由の文（「別のタブが共有の送受信を担当しています。…」）は、今の共有の画面の試験
  （`SharingPanel.integration.test.tsx`）にある。
- `SHR-TAKE-027`: 共有していないeventでの空の値は、hookの結合試験で見た。既存の回帰は、実行計画11.40の
  「段8」の結果のとおり。

決定（`SHR-DEC-164`〜`225`）と、要件の行の対応は、要件4.16の各行の末尾にある。

2026-12-24の追記: itemを持っている人による内容の変更（要件8.1の`SHR-DEC-262`、`264`〜`268`）は、新しい
要件の行を足していない。`SHR-ADD-004`（内容を変えられる人）の試験に、検証計画6.2hの試験が加わる
（rules `rules-item-holders.test.mjs`、unit `sharingSync.heldItems.test.ts`ほか、emulator
`sharingHeldItems.emulator.test.ts`、E2E `sharing-held-item-edit.spec.ts`）。`sharing-fs-v4`のrelease
候補では、`SHR-ADD-004`と`SHR-SEC-003`（rules）を、判定し直す。privacyの文面（設計16.1）も、1文を足し、
1文を改めたので、文面を見る行を、判定し直す。
