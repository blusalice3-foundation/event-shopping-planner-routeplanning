# 今のproductionのbuildから、共有のbranchのbuildへの更新（手元の確認）

2026-12-16に、開発機の中だけで行った確認の記録である。production、Vercel、Firebaseには、触れていない。
実行計画（`docs/sharing-feature-plan.md`）の5.8と、運用計画（`docs/sharing-feature-operations.md`）の13.5の
「新しい順」の1に当たる。

## 何を確かめたか

今のproductionが配信しているbuildを使っている端末が、共有のbranchのbuild（共有は無効）へ更新された
ときに、更新が適用され、appが起動し、保存してあるdataが変わらないこと。

## 条件

- build A: commit `5f6cb9a`（今のproductionのcommit。利用者がVercelの画面で見た）。
- build B: commit `9b99f26`（この確認のときの、作業branchの先頭。共有は無効）。製品のcodeは、release候補の
  `19abf29`と同じである（その後の差は、文書と証跡と`AGENTS.md`だけである）。
- どちらも、`D:\`の直下の一時作業ツリーで、`npm ci`と`npm run build:release-a`で作った。buildの検証は、
  どちらも通った（source clean）。Bのbuildに、Firebaseの通信先の文字列は、入っていない。
- 配信: `update-check.mjs`の中のserver。同じaddress（`http://localhost:4195`）で、配信するbuildを差し替えた。
  headerは、それぞれのcommitの`vercel.json`の規則を写した。規則が無いfileは、
  `Cache-Control: public, max-age=0, must-revalidate`にした。
- browser: Playwright 1.62.1のchromium（headless）。profileを残したまま、開く、閉じる、を繰り返した。
- data: 完全版のExcel（利用者の指定のfile。repositoryには無い）から、eventを1つ、「別名で復元」した。
  品目は150件（1日目3件、2日目147件）、地図は2枚である。
- 環境: 開発機（Windows 11）。Node.js 24.19.0、npm 11.19.0。

## 結果

2回行い、2回とも、更新は適用され、dataは変わらなかった。数値は、`result-5f6cb9a-to-9b99f26.json`にある。

| 回  | 更新の前の閉じ方                                   | 差し替えの後、最初に開いたとき           | 閉じて、開き直したとき                             | dataの違い |
| --- | -------------------------------------------------- | ---------------------------------------- | -------------------------------------------------- | ---------- |
| 1   | 案内を使わずに、そのまま閉じた                     | Aが動き、Bが待つ。更新の案内が出る       | Bが動く。Aのcacheは消え、Bのcacheだけが残る        | 無し       |
| 2   | 案内の「保存して更新準備」を押してから、閉じた     | 同上。押すと「更新の準備ができました」   | 同上                                               | 無し       |

- dataの比べ方: IndexedDBのすべての保存先（12個）について、記録の数と、中身のSHA-256を、差し替えの前と
  後で比べた。地図の画像も、中身のSHA-256に含めた。localStorageのkeyの名前も、変わらなかった（1回目で
  比べた）。
- databaseの版は、AでもBでも11だった。共有用のdatabaseは、作られなかった。
- 復旧の画面は、出なかった。consoleのerror（下の404を除く）、pageのerror、CSPの違反は、0件だった。
- 更新の後の編集（1回目だけ）: Bで、品目の購入の状態を1回変えた。変わった保存先は、品目のlist
  （`eventLists`）と、送信待ち（`syncQueue`）だけだった。開き直しても、変えた後のままだった。

## 見ていないもの、手元の確認の限界

- installしたPWA、AndroidとiOSの実機、Chromium以外のbrowserでは、見ていない。
- Vercelでのbuildと配信そのものではない。headerは写したが、Vercelのcacheや圧縮は、再現していない。
- このserverには`/api`が無い。appが送る記録（`/api/persistence-release-a-metrics`）は、AでもBでも、404に
  なった。productionでのこの通信は、見ていない。
- dataは、Excelから復元した1 eventである。長く使った端末のdataそのもの（多くのevent、古い版から
  引き継いだ設定など）ではない。
- 公開されるのは、mainのmerge commitのbuildで、`9b99f26`とは、commitの番号が違う。
- 共有が有効なbuildへの更新は、この確認では見ていない（共有が有効なbuildどうしの更新は、M6で見た。
  `artifacts/sharing-m6-g2-g6-local-20261215/README.md`の2）。
- 回数は、各1回である。性能は、測っていない（性能未確認）。

## 気づいたこと（直していない）

- 更新の案内は、飾りの無い文字で、画面の上の端に出る。Aの画面（今のproduction）での表示で、案内用の
  styleは、AにもBにも無い（`src/pwa/recovery/recoveryRoot.ts`）。共有の変更によるものではない。

## file

- `update-check.mjs`: 配信と、browserの操作と、状態の読み取り。保存されている記録そのものは、出力しない
  （数と、SHA-256だけ）。
- `summarize.mjs`: 実行ごとの出力を、1つのfileへまとめる。
- `result-5f6cb9a-to-9b99f26.json`: 結果。
- 画面の写しと、browserのprofileは、利用者のdataを含むので、保存していない（確認の後に消した）。
