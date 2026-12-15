# 共有OFFのbuildの性能の測定（2026-12-16。release候補 `19abf29`）

利用者の承認（「行ってよい」）を得て、`npm run test:browser:short`（一般機能のbrowser試験と、性能4群・
全144ケース・各5回）を実行した記録である。

- 対象: commit `19abf29`。未commitの変更が無い一時作業ツリー（`D:\`の直下）で実行した。共有の設定は
  無い（共有OFFのbuild。`npm run build:release-a`は、commandの中で実行される）。
- 環境: 開発機（Windows 11）、Node.js 24.19.0、npm 11.19.0、Playwrightのchromium。一般機能は4並列・
  再試行なし、性能4群は1並列・再試行なし（runnerの既定）。
- roomに入った状態（共有中）の性能は、この測定の対象ではない。測っていない。

## 1回目（03:01:06〜03:17:35）: 一般機能の部分で失敗し、性能4群は実行されなかった

- run ID: `2026-12-15T18-01-31-219Z-536624d3-6821-4794-ba45-af9363c210e9`
- 結果: 一般機能のbrowser試験が、625件通過、3件失敗、54件skip（16.0分）。runnerは、
  「functional failed; later groups were not run」で止まった（exit 1）。`shopping`、`range`、`drag`、
  `transfer`は、どれも`not-run`である。**性能は、未確認のままである。**
- 失敗した3件（どれも、試験の最初の`restore`の中の、起動の待ち。`#loading-screen`が、5秒たっても
  表示されたままだった。画面は「読み込み中...」で、復旧の画面ではない）:
  - 03:05:45〜03:05:52 `shopping-placement-rules.spec.ts:485`（smartphone touch-event grouping true。
    guidance requires a valid drop …）
  - 03:05:57〜03:06:03 `shopping-space-addition.spec.ts:419`（space addition retry smartphone）
  - 03:06:14〜03:06:21 `shopping-placement-rules.spec.ts:636`（fragmented visits keep list …）
- 分かったこと（`report.json`の、試験ごとの開始時刻と所要時間から）: 3件は、36秒の間に起きた。同じ
  ころ（03:05:45〜03:06:50ごろ）、ほかのworkerで通過した試験も、所要時間が、ふだんの2〜4秒から
  6〜14秒に伸びていた（`run-1-functional-failed/tests-0305-0307.txt`）。その前後は、ふだんの時間に
  戻っている。開発機の全体が、1分ほど遅くなっていたとみられる。
- 分からないこと: 遅くなった原因。このsessionは、その時刻に、commandを実行していない（最後の操作は
  03:04:44に終わっている）。Windowsのevent log（SystemとApplication、Defender）には、その時刻の記録は
  無かった。ほかのprogram（browserなど）の動きは、調べていない。5秒より後に、appが起動したかどうかは、
  見ていない（試験は、5秒で止まる）。
- 同じcommitの、一般機能のbrowser試験は、2026-12-15に、1回で通っている（628件通過。実行計画5.7）。
  今回の失敗は、その通過で取り消さない。今回の失敗を、G1（共有OFFの既存機能の回帰）の判定でどう
  扱うかは、利用者の判断を待つ。
- file（`run-1-functional-failed/`）:
  - `run-result.json`、`preflight-result.json`: runnerが書いたもの（そのまま）。
  - `console-failures.txt`: commandの出力のうち、3件の失敗の部分と、末尾（作業ツリーの場所は、
    `<worktree>`に置き換えた）。
  - `tests-0305-0307.txt`: 03:05〜03:07に動いていた試験の、開始、終了、worker、結果、所要時間
    （`report-window.cjs`で、`report.json`から作った。skipの行は除いた）。
  - `loading-screen-at-failure.png`: 失敗した試験の1つの、失敗の時点の画面。
  - 元の`report.json`（19 MB）、HTMLのreport、動画は、写していない（一時作業ツリーにある。片付けで
    消える）。
