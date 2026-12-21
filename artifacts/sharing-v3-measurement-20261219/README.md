# 共有機能 `sharing-fs-v3`の作りでの、読み書き回数の測定の記録

`emulator-measurement.json`は、`npm run measure:sharing-emulator`の出力である（Firestoreのemulator。
project IDは`demo-esp-sharing`。実際のFirebase projectへは接続していない。2026-12-19。実行計画11章の
段10）。1つ前の記録（`artifacts/sharing-read-reduction-measurement-20261214/`）は、そのまま残してある。

- `sizes`: 1つのbatch／transactionに含めた件数ごとの成否と時間、最も多くの種類の文書に触れる書込の成否。
- `registration`: 300商品の初期登録（1 batchが50件、100件、300件）のwrite回数と時間。
- `day`: 5人、300商品、1日の想定利用の、read／write／delete回数（区分ごと）と、無料枠に対する割合。
  `assumptions`が想定した回数である。`handoffs`が、作った申し出の数と、退出と終了で消した数である。

1つ前の記録から変えた点（`firebase/measure/measure-emulator.mjs`）:

- 1日の想定のroomは、hostが260件を登録し、4人のmemberが10件ずつ追加する（合計300件。appが1つのroomに
  入れる上限と同じ）。追加は、appと同じく、itemと自分のmember文書を読んでから、2つを1つの書込で書く
  （区分「day: items added by members」）。
- 受け渡しを50件足した。1件は、申し出、受諾、`done`の3回の書込で、それぞれ、appと同じく、申し出を
  読んでから書く（区分「day: handoffs」）。1件につき、渡す人がrouteを1回、受け取る人が2回送る
  （区分「day: routes sent for the handoffs」）。
- 端末は、appを開くたびに、roomの申し出の全部と、自分以外の全員のrouteを監視する（今の実装。1つ前の
  記録は、選んだ1人のrouteだけを監視する想定だった）。
- 区分「end: one member leaves」を足した。1人のmemberが、1日の終わり（最後にappを閉じた後、終了の前）に
  退出する。自分のrouteと、roomの申し出を一覧で読み、自分が当事者の申し出（20件）を、退出と同じ書込で
  消す。ほかの人の端末へ届く分は、含まない（開いている端末が無い時点で退出する想定のため）。
- 区分「end: close and delete」に、hostが消す前に一覧で読む分（item、地図、route、申し出）を数えた。
  1つ前の記録は、この読取を数えていなかった（当時の実装にも、申し出を除いて、あった）。残っていた
  申し出（30件）の削除を足した。

読み方:

- 時間は、emulatorと開発機の時間であり、実際の回線と端末の時間を表さない。
- `readsByGet`と`readsByListener`は、serverがclientへ送った文書の数である。集計の読取は、1回を
  1 readと数えた（emulatorは、実際の請求の数を返さない）。
- `rulesLookups`は測った値ではない。要求の回数に、その要求でrulesが参照する文書の数を掛けた計算の値で
  ある（追加は3、申し出の読取は1、申し出の書込は2、routeの書込は3、退出は3と置いた）。
- 回数（`assumptions`）は、想定である。
- 次は含めていない。参加の前後の小さな読取、hostのroomの画面が読む招待、別の端末でroomを取り直す
  ときの読取、退出がほかの人の端末へ届く分である。
- 実際のFirestoreでの確認は、この記録に含まれない。

結果の要約は、`docs/sharing-feature-operations.md` 8.6の「`sharing-fs-v3`の作りで測った値」にある。
