# 共有機能 読取を減らす変更の後の測定の記録

`emulator-measurement.json`は、`npm run measure:sharing-emulator`の出力である（Firestoreのemulator。
project IDは`demo-esp-sharing`。実際のFirebase projectへは接続していない）。1つ前の記録
（`artifacts/sharing-pre-m4b-measurement-20261214/`）と、M2の記録
（`artifacts/sharing-m2-server-contract-20261210/`）は、そのまま残してある。

- `sizes`: 1つのbatch／transactionに含めた件数ごとの成否と時間、最も多くの種類の文書に触れる書込の成否。
- `registration`: 300商品の初期登録（1 batchが50件、100件、300件）のwrite回数と時間。
- `day`: 5人、300商品、1日の想定利用の、read／write／delete回数（区分ごと）と、無料枠に対する割合。
  `assumptions`が想定した回数である。`itemReception`が、itemの受信の方式である。

1つ前の記録から変えた点（`firebase/measure/measure-emulator.mjs`）:

- memberは、参加の後にroomの内容を読んだときに、itemの版とserverの時刻を持つ（appが、参加で保存する
  replicaへ時刻を入れるようになったため）。memberが最初にappを開いたときのlistenerは、その時刻より後の
  itemだけを監視し、変更が無ければ1件も受け取らない。hostは、登録したitemの版だけを持ち、時刻を
  持たないので、最初のlistenerで全item（300件）を受け取る。
- 区分「day: the room's screen is opened」を足した。roomの画面を開くたびの読取（room文書と、memberの
  一覧。itemは読まない）である。回数は、1人3回と想定した（`assumptions.roomScreenOpensPerPerson`）。
  1つ前の記録には、この区分が無い（当時のappは、roomの画面を開くたびに全itemも読んでいたが、測定に
  含めていなかった）。

読み方:

- 時間は、emulatorと開発機の時間であり、実際の回線と端末の時間を表さない。
- `readsByGet`と`readsByListener`は、serverがclientへ送った文書の数である。集計の読取は、1回を
  1 readと数えた（対象が1,000件までの場合の、料金の説明の数え方。emulatorは、実際の請求の数を
  返さない）。
- `rulesLookups`は測った値ではない。要求の回数に、その要求でrulesが参照する文書の数を掛けた計算の値で
  ある。
- 次は含めていない。参加の前後の小さな読取（server側のgate、accountのroomの一覧、色を決めるための
  memberの一覧）、hostのroomの画面が読む招待、別の端末でroomを取り直すときの読取である。
- 実際のFirestoreでの確認は、この記録に含まれない。

結果の要約は、`docs/sharing-feature-operations.md` 8.6にある。
