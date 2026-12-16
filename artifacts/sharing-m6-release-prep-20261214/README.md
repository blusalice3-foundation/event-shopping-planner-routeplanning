# 共有機能 M6（公開準備）— 手元とemulatorで行った確認の道具と記録

- 日付: 2026-12-14
- branch: `claude/sharing-m6-release-prep-b5a71d`（開始点は`87ca1c4`）
- 結果の正本は、[実行計画](../../docs/sharing-feature-plan.md) 5.7の「実施記録」である。ここには、
  確認に使った道具と、その使い方を置く。
- ここにあるものは、実際のFirebase projectへつながらない（emulatorと、作り物の接続設定だけを使う）。
- `logs/`（検査の出力）は、大きいのでcommitしていない。

## 置いてあるもの

| 場所                         | 内容                                                                        |
| ---------------------------- | --------------------------------------------------------------------------- |
| `pwa-update/`                | 共有中に、実際のService Workerを通してappが更新された場合の確認（下）       |
| `bundle-scan/scan-dist.mjs`  | buildの出力（`dist`）の走査（下）                                           |
| `startup-timeout/` | 起動の時間切れの診断（下） |

## `pwa-update/` — 共有中のappの更新

確かめること（実行計画5.7、検証計画12章）:

- 端末が、結果不明の変更1件と、未送信の変更1件を持ったまま、appが新しい版へ更新される。
- 新しいService Workerが待機している間、古い版はそのまま動き、変更を持ち続ける。
- appを閉じて開き直すと、新しい版になる。2件の変更は、同じoperation IDのまま残る。
- serverへつながると、結果不明の変更は二重に反映されず、未送信の変更は1回だけ反映される。
- 古い版のままの端末（host）と、新しい版の端末（member）が、変更をやり取りできる。
- Cache Storageに、このappのorigin以外の応答（Firebaseの応答）が入っていない。

使い方:

1. 版の違う2つのbuildを作る。どちらも、共有を有効にし、emulatorへつなぐbuildである
   （環境変数は`scripts/sharing/run-sharing-browser-tests.mjs`の`buildEnvironment`と同じ）。buildの
   識別は、commitのSHAから決まるので、2つは別のcommitで作る（未commitの変更が無い作業ツリーで、
   `node scripts/build-release-vite.mjs`を実行し、`dist`を別の場所へ写す）。
2. `ESP_PWA_UPDATE_BUILD_A`（古い版）と`ESP_PWA_UPDATE_BUILD_B`（新しい版）へ、2つのbuildの場所を
   入れて、`node artifacts/sharing-m6-release-prep-20261214/pwa-update/run.mjs`を実行する。
3. 4174番（共有のbrowser試験と同じ）を使うので、共有のbrowser試験と同時に実行しない。JDK 21以上が
   要る。

試験は、自分で配信serverを立て、途中で配信するbuildをAからBへ切り替える。CSPは付けない
（emulatorのaddressが、製品のCSPに無いため。CSPは、一般機能のbrowser試験で確かめる）。

結果: `pwa-update/result-87ca1c4-to-2725f1a.json`（3回実行して、3回とも通った）。

## `startup-timeout/` — 起動の時間切れの診断

性能の測定と一般機能のbrowser試験で、まれに、試験の最初のpageが起動しない（復旧の画面
`first-install-identity-unavailable`、または「読み込み中...」のまま）。その原因を探すための道具で
ある。診断であり、性能の測定でも、合格の証拠でもない。

- `startup-loop.spec.ts`と`playwright.config.ts`: 新しいbrowser contextでの起動だけを、1並列で
  繰り返す。配信するbuildは`ESP_STARTUP_DIAG_BUILD`、回数は`ESP_STARTUP_DIAG_COUNT`（既定600）、
  記録の場所は`ESP_STARTUP_DIAG_OUT`で指定する。4176番を使う。作業ツリーの根で、
  `npx playwright test -c artifacts/sharing-m6-release-prep-20261214/startup-timeout/playwright.config.ts`
  を実行する。
- `sample-tcp.ps1`: その間の、このPCのTCP接続の数を記録する（読むだけ。設定は変えない）。
  `-StopFile`に指定したfileを消すと止まる。`-Ports`は、`pwsh -File`から渡すと数にならず、port別の
  列が0になる（2026-12-14の記録は、この状態である）。
- 結果: `startup-timeout/result-2725f1a.json`（2000回の起動は、すべて成功した。原因は、特定できて
  いない）。

## `bundle-scan/scan-dist.mjs` — buildの出力の走査

`node artifacts/sharing-m6-release-prep-20261214/bundle-scan/scan-dist.mjs <distの場所> <結果に付ける名前> [--sharing-off]`

- 秘密鍵、service accountのkeyらしい文字列、emulatorへつなぐchunkとaddress、
  `VITE_SHARING_EMULATOR`、source mapが無いことを確かめる。
- `--sharing-off`を付けると、FirebaseとGoogleのaddressが出力に無いことも確かめる。
- 結果はJSONで出る。見つかったものがあれば、終了codeは1になる。
- 結果: `bundle-scan/result-sharing-off-2725f1a.json`、`bundle-scan/result-sharing-on-2725f1a.json`
  （どちらも、見つかったものは無い）。
