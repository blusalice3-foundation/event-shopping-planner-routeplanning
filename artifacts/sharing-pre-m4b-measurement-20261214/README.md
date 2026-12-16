# 共有機能 M4までの受信の方式での測定の記録

`emulator-measurement.json`は、`npm run measure:sharing-emulator`の出力である（Firestoreのemulator。
project IDは`demo-esp-sharing`。実際のFirebase projectへは接続していない）。M2の記録
（`artifacts/sharing-m2-server-contract-20261210/`）とは、itemの受信の方式が違う。M2の記録は、
そのまま残してある。

- `sizes`: 1つのbatch／transactionに含めた件数ごとの成否と時間、最も多くの種類の文書に触れる書込の成否。
- `registration`: 300商品の初期登録（1 batchが50件、100件、300件）のwrite回数と時間。
- `day`: 5人、300商品、1日の想定利用の、read／write／delete回数（区分ごと）と、無料枠に対する割合。
  `assumptions`が想定した回数である（M2の記録と同じ）。`itemReception`が、itemの受信の方式である。

M2の記録から変えた点（`firebase/measure/measure-emulator.mjs`）:

- itemのlistenerは、端末が持つ最も新しい時刻より後（`updatedAt >`）のitemを監視する。端末が時刻を
  持たない間は、itemのcollection全体を監視する。
- listenerの最初の結果の後に、集計（件数と`rowVersion`の合計）を1回読み、端末が持つ値と照合する。
  合わない場合は全件を読む（この測定では、1回も起きなかった。`itemReception.fullReadsAfterCheck`）。
- appを開くたびに、listenerを付ける前にroom文書を1回読む。
- 端末が最初に持つ記録は、appの作り方に合わせた。hostは、登録したitemの版を持つ。memberは、参加の後に
  roomの内容（room文書、全item、memberの一覧）を1回読む。どちらの記録も、serverの時刻を持たない。
  そのため、最初にappを開いたときのlistenerは、全itemを受け取る（1人300件）。

読み方:

- 時間は、emulatorと開発機の時間であり、実際の回線と端末の時間を表さない。
- `readsByGet`と`readsByListener`は、serverがclientへ送った文書の数である。集計の読取は、1回を
  1 readと数えた（対象が1,000件までの場合の、料金の説明の数え方。emulatorは、実際の請求の数を
  返さない）。
- `rulesLookups`は測った値ではない。要求の回数に、その要求でrulesが参照する文書の数を掛けた計算の値で
  ある。
- 次は含めていない。参加の前後の小さな読取（server側のgate、accountのroomの一覧、色を決めるための
  memberの一覧）と、roomの画面を開くたびの全itemの取得である。
- 実際のFirestoreでの確認は、この記録に含まれない。

結果の要約は、`docs/sharing-feature-operations.md` 8.6にある。
