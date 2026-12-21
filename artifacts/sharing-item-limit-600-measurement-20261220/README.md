# 1つのroomのitemの上限を600件にした後の、読み書き回数の測定の記録

`emulator-measurement.json`は、`npm run measure:sharing-emulator`の出力である（Firestoreのemulator。
project IDは`demo-esp-sharing`。実際のFirebase projectへは接続していない。2026-12-20。実行計画11.37。
`SHR-DEC-158`）。1つ前の記録（`artifacts/sharing-v3-measurement-20261219/`。300件）は、そのまま残してある。

- `sizes`: 1つのbatch／transactionに含めた件数ごとの成否と時間、最も多くの種類の文書に触れる書込の成否。
  600件のbatchと、600件のtransactionを足した。
- `registration`: 600商品の初期登録（1 batchが50件、100件、300件）のwrite回数と時間。
- `day`: 5人、600商品、1日の想定利用の、read／write／delete回数（区分ごと）と、無料枠に対する割合。
  `assumptions`が想定した回数である。

1つ前の記録から変えた点（`firebase/measure/measure-emulator.mjs`）:

- roomのitemを、300件から600件にした（hostが560件を登録し、4人のmemberが10件ずつ追加する。appが1つの
  roomに入れる上限と同じ）。
- 購入の記録の更新を、330回から660回にした（全部のitemを1回、そのうち60件を、もう1回直す）。
- hostが内容を変える・消すitemの番号を、「購入を直すitem」の後ろから始めるようにした。1回目の測定は、
  ここが30番からのままで、購入を直す60件（0番から59番）と重なり、消したitemへ購入の記録を書こうとして、
  rulesに拒否されて止まった（rulesの拒否は、正しい。scriptの想定の置き方の誤りである）。
- 人数と時間で決まる回数（最終確認時刻の更新、routeの送信、appの開き直し、roomの画面を開く回数、
  受け渡しの50件、memberの追加の40件、地図の入れ替え）は、変えていない。

読み方は、1つ前の記録と同じである。

- 時間は、emulatorと開発機の時間であり、実際の回線と端末の時間を表さない。
- `readsByGet`と`readsByListener`は、serverがclientへ送った文書の数である。集計の読取は、1回を
  1 readと数えた（emulatorは、実際の請求の数を返さない）。
- `rulesLookups`は測った値ではない。要求の回数に、その要求でrulesが参照する文書の数を掛けた計算の値で
  ある。
- 回数（`assumptions`）は、想定である。
- 実際のFirestoreでの確認は、この記録に含まれない。600件のroomは、実際のFirestoreでは、作っていない。

結果の要約は、`docs/sharing-feature-operations.md` 8.6の「上限を600件へ変えた後の値」にある。
