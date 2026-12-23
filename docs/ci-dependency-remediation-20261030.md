# PR #26の依存検査・脆弱性監査の是正（2026-10-30）

依存使用検査のPlaywright起動元を、標準browser runnerが実際に呼ぶtest:shopping-performance:runへ接続した。CLI所有権、起動文字列、既定configの固定bindingは維持し、Nodeラッパーだから無条件に許可する処理は加えない。

Viteは8.2.0から修正版8.2.4へ更新し、必要なPostCSSを8.5.26へ揃えた。既存Undici overrideは6.29.1／7.30.1／8.12.2へ更新し、Zod4は4.6.6へ限定更新した。React・アプリ本体・並べ替え仕様・性能閾値とサンプル数は変更しない。

修正版の根拠は[ViteのWindows問題](https://github.com/advisories/GHSA-587h-7wmj-h5pm)、[Undiciの修正版](https://github.com/advisories/GHSA-xjj6-f33q-929c)、[Zodのアドバイザリー](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)。Vercel CLIを最新版65.7.0へ上げても、backend／Python解析等がZod3.22.4を固定するため解消しない。CLI58.5.1を維持し、Zod3を互換性未確認のZod4へ強制置換しない。

## 修正できていないZod3と期限付き例外

GHSA-mrhx-c7xc-m3w5のZod3問題は未修正であり、無害とは扱わない。CLIのPython manifestやbackend introspectionの配列解析では問題の処理へ到達し得る。一方、本アプリのHTTP入力から直接使われる依存ではなく、通常のPR品質検証は実Vercel deploy／dev／buildを実行しない。

config/audit-waivers.jsonの例外VERCEL-ZOD3-2026-10-30は、Build/Quality所有、2026-11-13T00:00:00Z失効とする。Vercel58.5.1、実際の15依存配置とバージョン、開発用属性、当該GHSAだけに固定する。12件のHigh表示は同じZod問題の依存先への伝播を含むもので、12種類の修正済み問題という意味ではない。

例外は「全Highを許可する」ものにしない。別GHSA、別version/path、未解決の依存グラフ、期限切れ、criticalへの変化を拒否する。本番依存のhigh／criticalは例外にかかわらず失敗させる。通常品質検証でVercel deployを起動せず、信頼できないリポジトリに対してVercel dev/buildを実行しない。上流の互換修正版、依存変更、または期限到来時に再確認する。

旧353f84fのCI失敗run40917253182と元監査は保持する。新しいPRチェックの通過を、Zod3自体の脆弱性修正や計画全体の性能完了へ読み替えない。

## coverage付き500群の機能比較

run40923269884では通常Vitestの500placeholder同値テストは5,724msで通ったが、coverage付きでは22,747msとなり15,000msの実行待ち時間を超えた。coverage率の不足ではなく、この1テストのタイムアウトである。

全行のARIA属性を完全な配列として一括比較し、約2,000回の個別matcher呼び出しを避ける。500件、全HTML一致、metadata consumer1回／body0回、挿入・反転・削除、全行のARIA位置・総数の検証は維持する。単独のcoverage付き診断では対象テストが11,367msで通過したが、1件だけの実行なので全体coverageの合格証拠にはしない。

この機能比較テストだけ完走待ち時間を30,000msへ変更する。実際の操作応答時間をassertする性能試験ではないため、shopping65／100ms、range／drag／transfer160／160ms、coverage率、PR各2回／completion各10回は変更しない。製品のrendererコードは変更しない。

## 列間移動のフレーム性能

run40927291107はcoverageを含む先行検査を通過したが、transferの範囲選択500品目・light条件でframe p95が160.623779296875／161.573974609375／168.171875msとなり失敗した。原run・raw・当初の失敗を保持する。実採取sourceはcleanなPR merge152a4eaで、関連HEAD e0bfec2とtreeは一致する。144ケース・576指標（530主指標と46保存補助）・PR各2回のrawを確認し、欠測や算術不整合はなく、超過はこの3件だった。

この範囲選択条件は総500品目から3品目を移動する。移動後に変わる縞模様とブロック背景色が、非移動カードの重い内容のmemoも無効化していた。両方の装飾情報をカードごとの安定したContextへ分離し、既存の外枠とPC情報背景だけで反映する。外側のmemoは両値を引き続き比較し、品目内容や移動ボタンの可否などの変更は本文の更新対象に残す。

ブロック色の適用可否は本文が保持する現在の購入状態から渡す。楽観的更新・保存待ち中の状態、選択色の優先、dark色、従来の背景指定fallback、既存DOMとrefを維持する。同一ブロックの2列から3品目を移す回帰テストで、非対象本文の再描画を省きながら背景・ARIA位置・総数・入力ref・フォーカスが更新されることを確認する。

手元Windowsの4条件・completion各10回は部分診断として独立保存し、Linux CIの合格や全144条件の実装完了へ流用しない。修正後のPR可否はGitHub上の全チェックで確認する。測定終了点・fixture・ウォームアップ・保存整合性・retry 0・既存性能基準は変更しない。

原transfer／dragのPlaywright reportには、表示用metadata.gitDiffとproject側の同じ表示欄だけに既存U+FFFDがあった。元ZIPと展開bytesは一致し、元reportは加工保存しない。独立raw・traceと該当6サンプルの30証拠ファイルは文字コード・ハッシュ・時刻計算を確認し、この表示用metadataの問題を測定値や製品ソースの文字化けへ読み替えない。

## PR #28の監査対象の再照合（2026-11-02）

run41460472174のqualityジョブは、Reachability-aware auditで13件の照合エラーとなった。同じHEAD1a74b77のローカル監査でも再現した。依存バージョンと対象GHSAは同じだが、現在のnpm監査では@vercel/build-utils、@vercel/gatsby-plugin-vercel-builder、@vercel/node、@vercel/python、@vercel/static-buildの5件がHighではなくModerateになり、既存例外の「現在のHighだけと完全一致」という条件を満たさなくなっていた。

既存例外VERCEL-ZOD3-2026-10-30から、この5パッケージと対応する5配置だけを外し、7パッケージ・10配置へ縮小した。既存の脆弱性ID、Vercel58.5.1と4配置のZod3.22.4を含む残存version/path、開発用属性、2026-11-13T00:00:00Zの期限、到達性の説明は維持する。監査ロジック、依存関係、High/Criticalの拒否条件、本番依存の独立監査は変更しない。

Zod3の脆弱性自体は引き続き未修正であり、今回の変更は修正済み・無害化という判定ではない。旧12パッケージ・15配置という当時の記録と、失敗した元runは保持する。最新の全依存監査はHigh7・Critical0、本番依存監査はHigh0・Critical0だった。通常品質検証では実Vercel deploy/dev/buildを実行せず、既存の信頼できない入力に関する制約も維持する。

### カード上下の仕様変更に伴う機能試験の前提更新

後続のブラウザ機能試験4件では、単一スペースの本順をカード上下で変える旧前提が残っていた。通常の上下移動と、その日付統合確認のcancel/save/abortという既存の目的を保ち、2品目目の番号だけを01a2から隣接する別スペース02aへ変更した。既存の保存順[2,1]、変更内容だけの書込み、再読込、確認・取消・中止時の原子性の期待は維持する。スペース見出し用のfixture、製品コード、性能fixture・基準・回数・測定終了点は変更しない。

同じ検証済みプレビューに対し、変更前の対象4件がすべて無効な上矢印で失敗する負の対照を残し、変更後の4件はすべて通過した（workers1、retry0）。証拠はD:/esp-quality-audit-evidence-20261102/card-arrow-fixtures-before-after-4006d6e-a1b6e7c8/に保存した。4006d6eでの全体quality:localも成功し、Vitestは3,886件通過・既定88件スキップだった。PR全体の合否は後続のGitHubチェックで確認する。

## PR #38の監査例外の再確認（2026-11-13）

run43366125827のqualityは、既存例外VERCEL-ZOD3-2026-10-30の2026-11-13T00:00:00Z失効により停止した。同日の再監査では全依存がHigh7・Critical0、本番依存は全重大度0で、当該GHSA・7パッケージ・10配置・開発用属性・固定バージョンは既存例外と一致した。

[GitHubのアドバイザリー](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)の修正版は4.6.6で、npm registryのZod3最新版3.25.76にも互換修正はない。Vercel最新版65.15.0でも、cli-support配下のbackends／express／hono25.0.0とpython-analysis0.15.3がZod3.22.4を固定していることを確認した。CLIのメジャー更新やZod3から4への強制置換は行わない。

同じ限定例外の再確認期限を2026-11-27T00:00:00Zへ更新し、再確認日と根拠を追記した。対象GHSA・パッケージ・配置・固定バージョン・所有者・緩和策は変更しない。監査ロジック、依存関係、アプリの動作、本番High/Criticalと新規・変更された脆弱性の拒否条件も維持する。信頼できない入力でVercel dev/buildを実行しない制約と、上流修正・依存変更・期限到来時の再確認を継続する。

これは未修正の既知リスクに対する期限付き例外の更新であり、脆弱性の修正や無害化を意味しない。以前の失効日、失敗した元run、過去の判断・監査記録は上記の履歴に保持する。

## PR #39のVercel CLI更新と監査例外の解消（2026-12-01）

run46602856223のqualityは、Reachability-aware auditで停止した。原因は二つで、既存例外VERCEL-ZOD3-2026-10-30の2026-11-27T00:00:00Z失効と、cross-spawn 7.0.6に新たに付いたCritical（[GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)、Windowsでバッチファイルを起動するときのコマンド注入）である。Criticalは例外にできない。

cross-spawnは、全依存元（eslint、vite-plugin-pwa経由のforeground-child、vercel経由のexeca）が`^7`を許容するため、lockfileだけを7.1.2へ更新した。

同日の再監査で、Vercel CLI最新版68.0.0はbackends／python-analysisのZodを修正版4.6.7へ移行済みであり、「上流に互換修正がない」という例外の前提が成立しなくなった。そのため例外を延長せず、Vercel CLIを58.5.1から68.0.0へ更新した。package.json、config/toolchain-versions.json、本書・runbookの固定版を揃えた。更新後の全依存はHigh0・Critical0、本番依存は全重大度0で、例外VERCEL-ZOD3-2026-10-30は対象がなくなったため削除した（waiversは空）。本番依存の102パッケージは追加・削除とも0件である。

重複版inventoryは77から78へ変わった。差分はすべてVercel CLIの依存群で、zod 3.22.4、undici 7.30.1、end-of-stream／onceの重複は解消し、@vercel/cli-config、@vercel/detect-agent、@vercel/oidc、uuid、lru-cache、semver、jose、glob、@oxc-project/typesに版の重複が増減した。同じ計算で旧lockfileから既存のベースライン値を再現したうえで、件数とsha256を更新した。

68.0.0はnative配布だが、`bin.vercel`は引き続き`dist/vc.js`のNodeスクリプトであり、`node <cliPath>`で呼び出す既存のrelease toolsと互換である。全プラットフォームのnative optional dependencyはlockfileに記録されている。使用中のコマンド`vercel build [--prod | --target preview] --yes`、`vercel deploy --prebuilt [--prod] --skip-domain --yes --cwd <dir>`、`vercel promote <url> --yes`はすべて受け付けられる。`--target`は非推奨（`--environment`推奨）の警告を標準エラーに出すが意味は同じで、build出力は解析していない。

68.0.0は、エージェントを検出すると非対話モードになり、標準出力をJSONにする。release toolsは`buildClosedVercelCommandEnvironment`でCI・PATH等とVERCEL\_\*だけを渡すため、エージェント検出用の環境変数は届かない。この閉じた環境で`CI=1`だけを与えた場合、出力は従来の人向け形式（標準出力は空、メッセージは標準エラー）であり、エージェント変数を加えた場合だけJSONになることを、認証なしのbuildで確認した。したがってdeployの標準出力をURL1行として読む既存処理は維持される。実際のdeploy／promoteは認証と本番影響を伴うため、ローカルでは実行していない。次回の保護されたrelease実行で、deploy出力の読取りとpromote receiptを確認する。

製品コード、release toolsの引数、監査ロジック、High/Criticalの拒否条件は変更していない。過去の例外・失効日・失敗runの記録は上記の履歴に保持する。

## 推移的依存tarの勧告への対処（2026-12-02）

ブランチcodex/speed-up-renderingのPR前の確認で、Reachability-aware auditが停止した。package.json・package-lock.jsonはPR #39の時点から変わっておらず、原因はnpmの勧告データベースの更新でtar 7.5.22に新たなHigh勧告が付いたことである（[GHSA-mpg7-vg3p-wc3m](https://github.com/advisories/GHSA-mpg7-vg3p-wc3m)など17件。大半の影響範囲は8.0.0未満、[GHSA-7c32-79xj-j3jp](https://github.com/advisories/GHSA-7c32-79xj-j3jp)は8.0.2未満）。tarを経由して、@mapbox/node-pre-gyp、@vercel/container、@vercel/fun、@vercel/cli-supportもHighと判定された。tar 7系に修正版はなく、上流の最新版もtar 7のままである（@vercel/container 29.1.0はtar 7.5.11固定、@mapbox/node-pre-gyp 2.0.3は`^7.4.0`、Vercel CLI 68.2.0の@vercel/cli-supportも同じ構成）。また、例外は一つの勧告にしか対応できないため、17件の勧告を例外にすることはできない。

tarは、Vercel CLIのJavaScript版の代替実装である@vercel/cli-supportの依存群だけにある。@vercel/cli-supportは、osをaix、android、freebsdなどに限定したoptional dependencyであり、Linux（CI・release）、Windows、macOSではnative版が使われ、tarを含むこの依存群はインストールされない。そこで、既存のoverrides `"tar": "7.5.22"` を、すべての勧告の修正版である8.0.5（最新）へ上げた。lockfileの差分は、tar本体の版と、tar 7だけが使っていた@isaacs/fs-minipass、chownr、minizlib、tar配下のyallist 5.0.0の削除だけで、いずれもdevかつoptionalである。tar 8のAPIは7と互換でない（コールバックやNode.jsストリームの廃止など）ため、上記の限られたOSで@vercel/cli-supportを使う場合は、tarを使う機能が動かない可能性がある。本リポジトリは、それらのOSでVercel CLIを使わない。

更新後の全依存はHigh0・Critical0、本番依存は全重大度0で、waiversは空のままである。重複版inventoryは78件のままで、yallistの版から5.0.0が消えた。同じ計算で旧lockfileから既存のベースライン値を再現したうえで、sha256を更新した。

製品コード、本番依存、Vercel CLIの版（68.0.0）、release toolsの引数、監査ロジック、High/Criticalの拒否条件は変更していない。

## 推移的依存unzipperの勧告への対処（2026-12-09）

ブランチui-refreshのPR前の確認で、Reachability-aware audit（`npm run verify:audit`）が停止した。package-lock.jsonはmain（cb2e293）と同じで、package.jsonのmainとの差分はscriptsの2行（`test:foundation`へのテストファイルの追加と、`test:browser:short`の追加）だけである。原因はnpmの勧告データベースの更新で、unzipper 0.12.3以下に新たなHigh勧告（[GHSA-2756-j7rr-9464](https://github.com/advisories/GHSA-2756-j7rr-9464)。Zip Slip。展開先のパスの検査のすり抜けによる、任意のファイルの書き込み）が付いたことである。exceljs 4.4.0が`unzipper ^0.10.11`に依存するため、unzipper 0.10.14とexceljsがHighと判定された。どちらも本番依存なので、監査は「例外のないHigh」と「本番依存のHigh」の計4件で停止した。

検討した方法は3つである。例外（waiver）は、監査の規則がdevの依存だけを対象にしており、本番依存のHighは例外があっても常に拒否するので、使えない。規則は緩めていない。exceljsの更新は、4.4.0が最新版で、npm auditが示す修正はexceljs 1.7.0へのダウングレードなので、採れない。残る方法として、overridesへ`"unzipper": "0.12.5"`を足した（修正版は0.12.4以降で、0.12.5が最新）。

unzipperを読み込むのは、exceljsのストリーム読み取り（`lib/stream/xlsx/workbook-reader.js`）だけである。src・scripts・tests・apiに、ストリーム読み取り（`WorkbookReader`、`stream.xlsx`）を使う箇所はない。配信するアプリの中身が変わらないことは、次のとおり確かめた。同じコミット（9dc5649）で、変更の前後に`npm run build:app`でビルドしたdistの32ファイルは、SHA-256がすべて一致した。distのJavaScriptと、exceljsのブラウザ用バンドル（`dist/exceljs.min.js`）に、unzipperのコードの目印（`unzipper`、`PullStream`、`forceStream`など）はない。lockfileのexceljsの項目は変わっていない。

Node.jsでexceljsを読み込む側（Vitestのテスト、`scripts/performance/canonicalPublicFixtures.mjs`）では、exceljsの入口がworkbook-readerを読み込むので、unzipper 0.12.5が読み込まれる。ストリーム読み取りは呼んでいない。exceljsのストリーム読み取りがunzipper 0.12.5で動くかは、確かめていない（0.12.5は、exceljsが指定する範囲`^0.10.11`の外である）。

lockfileの差分は、unzipperの版（0.10.14から0.12.5）と、その依存の入れ替えだけである。本番依存の項目は102件から92件になった。unzipper 0.10だけが使っていたbig-integer、binary、buffer-indexof-polyfill、buffers、chainsaw、fstream、listenercount、minimist、mkdirp、rimrafとその配下のglob 7.2.3、traverse、unzipper配下のisarray 1.0.0とreadable-stream 2.3.8が消えた。bluebirdは3.4.7から3.7.2になった。node-int64 0.4.0と、unzipper配下のfs-extra 11.3.1が加わった。jsonfile 6.2.1とuniversalify 2.0.1は、devだけの依存から、本番依存にもなった。

更新後の全依存はHigh0・Critical0、本番依存もHigh0・Critical0で、waiversは空のままである。本番依存には、Moderateが5件残る（glob 14.0.5以下の[GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g)と、それを経由するarchiver-utils、zip-stream、archiver、exceljs）。変更前のModerateも5件で（rimrafが消え、exceljsがHighからModerateになった）、監査の拒否条件（High・Critical）の対象ではないので、対処していない。

重複版inventoryは78件のままで、fs-extraの版に11.3.1が加わった（11.1.0、11.1.1、9.1.0に追加）。同じ計算で旧lockfileから既存のベースライン値を再現したうえで、config/toolchain-versions.jsonのsha256を更新した。

変更後に、型チェック、Lint、`test:foundation`（1,567件）、Vitestの全プロジェクト（323ファイル・4,745件通過・88件スキップ）、worker、API、coverage、`verify:artifact`、`test:provider`が通過した。

製品コード、exceljsの版（4.4.0）、監査ロジック、High/Criticalの拒否条件は変更していない。

## 推移的依存parse5の勧告への対処（2026-12-23）

ブランチclaude/sharing-route-takeover-implの一括検査（`npm run quality:local`）で、Reachability-aware audit（`npm run verify:audit`）が停止した。package-lock.jsonはmain（1259967）と同じで、package.jsonのmainとの差分はscriptsの2行だけである。原因はnpmの勧告データベースの更新で、parse5 7.0.0以上8.1.1未満に新たなHigh勧告（[GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84)。不正なlow surrogateの組み合わせによる、サービス拒否）が付いたことである。jsdom 30.0.1が`parse5 ^8.0.1`に依存し、lockfileが8.0.1を指していたため、「例外のないHigh」1件で停止した。

parse5 8を使うのは、jsdom（devの依存。Vitestのintegration projectの環境）だけである。配信するアプリには入らない。firebase-toolsの配下にあるparse5 5.1.1と6.0.1は、勧告の範囲の外である。

利用者の指定（2026-12-23）により、前例（unzipper）と同じく、overridesへ`"parse5@8": "8.1.1"`を足した（修正版は8.1.1で、最新でもある）。8.1.1はjsdomが指定する範囲の中である。例外（waiver）は使っていない。規則は緩めていない。

lockfileの差分は、parse5の版（8.0.1から8.1.1）と、その配下のentitiesの版（8.0.0から9.0.0。parse5 8.1.1が`entities ^9.0.0`を指定するため）だけである。

更新後の全依存はHigh0・Critical0で、waiversは空のままである。Moderate55件とLow2件が残る（firebase-tools、vercel、typescript-eslint、vitestなどのdevの依存群）。監査の拒否条件（High・Critical）の対象ではないので、対処していない。

重複版inventoryは159件のままで、parse5の版の8.0.1が8.1.1に変わった（5.1.1、6.0.1、8.1.1）。同じ計算で旧lockfileから既存のベースライン値を再現したうえで、config/toolchain-versions.jsonのsha256を更新した。

変更後に、`verify:audit`、`verify:toolchain:policy`、`verify:dependency-usage`、`verify:baseline`、型チェック、Vitestの全プロジェクト（unit 5,015件、integration 2,117件、worker 313件）が通過した。

製品コード、jsdomの版（30.0.1）、監査ロジック、High/Criticalの拒否条件は変更していない。
