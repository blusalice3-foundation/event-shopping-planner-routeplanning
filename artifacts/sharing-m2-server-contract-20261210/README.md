# 共有機能 M2（server contract）の測定の記録

`emulator-measurement.json`は、`npm run measure:sharing-emulator`の出力である（Firestoreのemulator。
project IDは`demo-esp-sharing`。実際のFirebase projectへは接続していない）。

- `sizes`: 1つのbatch／transactionに含めた件数ごとの成否と時間、最も多くの種類の文書に触れる書込の成否。
- `registration`: 300商品の初期登録（1 batchが50件、100件、300件）のwrite回数と時間。
- `day`: 5人、300商品、1日の想定利用の、read／write／delete回数（区分ごと）と、無料枠に対する割合。
  `assumptions`が想定した回数である。

読み方:

- 時間は、emulatorと開発機の時間であり、実際の回線と端末の時間を表さない。
- `readsByGet`と`readsByListener`は、serverがclientへ送った文書の数である。
- `rulesLookups`は測った値ではない。要求の回数に、その要求でrulesが参照する文書の数を掛けた計算の値で
  ある。
- 実際のFirestoreでの確認は、この記録に含まれない。

結果の要約は、`docs/sharing-feature-protocol.md` 6.3と`docs/sharing-feature-operations.md` 8.6にある。
