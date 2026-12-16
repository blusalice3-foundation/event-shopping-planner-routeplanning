# M3: HTTPSの配信先でのloginの確認（2026-12-12）

`docs/sharing-feature-verification.md`の12.1の確認のための、配信の道具と記録を置く。

状態: 確認は済み、preview channelは消してある。検証計画12.1の手順1〜6を、PCのChromeと、Androidの
Chrome、installした画面で行った。loginの往復は、どの環境でも成立した。途中で、2つの問題が起きた。
Chromeが、Googleから戻る先のURLを「危険なサイト」として止めることがあった（PCとAndroidの両方）。
AndroidのChromeでは、端末のAdGuardが有効な間、appが起動を止めた。

## 配信先

test用projectのFirebase Hostingのpreview channel（名前は`m3-login-check`。7日で自動的に消える）。
Hostingの本番のchannel（`live`）は変えない。Firestoreへは書かない。rulesは全拒否のままにする。

channelのURLは、test用projectのIDを含むので、ここへ書かない。`hosting-cli.mjs`は、URLを
`%USERPROFILE%\esp-sharing-m3-https-url.txt`へ書く（確認の後に消す）。

## 道具

`hosting-cli.mjs`（Firebase CLIは、開発機でlogin済みであること）:

- `config`: Hostingへ渡す設定を表示する。headerは`vercel.json`から写す。通信しない。
- `status`: Hostingのsiteとchannelの一覧を表示する。何も変えない。
- `deploy <distを持つdirectory>`: buildをpreview channelへdeployする。共有が有効でないbuildと、
  emulatorへつなぐbuildは、deployしない。
- `delete`: preview channelを消す。

## 手順

1. 対象のcommitを、`D:\`の一時作業ツリーで、test用projectの設定を使ってbuildする
   （`VITE_SHARING_ENABLED=true`と、`%USERPROFILE%\esp-sharing-test-firebase.env`の5つの値）。
2. `deploy`でpreview channelへdeployする（利用者の了承の後）。
3. 利用者が、Google Cloud consoleの「API とサービス」→「認証情報」→「Web client (auto created by
   Google Service)」の「承認済みのリダイレクト URI」へ、channelのURL（末尾の`/`まで）を足す。
4. 検証計画12.1の手順1〜6を行い、結果を下へ記録する。
5. 戻す: `delete`でchannelを消す。足したリダイレクト URIを消す（利用者）。一時作業ツリーと、URLを
   書いたfileを消す。Authenticationのuserを消すかどうかは、利用者が決める。

## 結果

### deployと配信の内容（2026-12-12。利用者の了承「deploy する」を得て実施）

- 対象: commit `d36dc46`を、一時作業ツリーで、test用projectの設定を使ってbuildした出力
  （共有が有効。emulatorへつなぐfileは入っていない）。
- `deploy`は成功した。`live`のchannelは変えていない。
- 配信先へのrequestで確かめたこと:
  - `/`は200で、`Content-Security-Policy`は`vercel.json`の値と一致する。`X-Content-Type-Options`、
    `X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy`も付く。
  - `/sw.js`は200で、`Cache-Control`は`max-age=0`と`must-revalidate`を含む。
  - 存在しないpath（`/some/deep/path`）は、`/`と同じHTMLを返す。`/api/csp-report`は404を返す。
  - `/manifest.webmanifest`は200（`application/manifest+json`）、`/release-identity.json`は
    `no-store`で返る。
  - `/`の`Cache-Control`は`max-age=3600`である（Hostingの既定。Vercelの配信とは異なる）。

### loginの前の画面（PCのChrome。Claude in Chromeで操作）

- appが起動し、Service Workerが有効になって、pageを制御する。
- event一覧の1行と、共有の画面（「ログインしていません」）が表示される。
- 共有の画面を開くまでに、配信先のhost以外への通信は起きない。consoleに、CSPの違反とerrorはない。

### loginの1回目の試行: Chromeが配信先を「危険なサイト」として止めた（PCのChrome）

- 利用者が、戻り先のURLをGoogle側へ登録した後、共有の画面の「Googleでログイン」を押した。Googleの
  accountを選ぶ画面は表示された（戻り先のURLの不一致のerrorは出ていない）。
- その後、Chromeが「危険なサイト」という警告の画面を出した（利用者の報告）。loginは成立していない。
- 警告の後に、Claude in Chromeで確かめたこと:
  - 配信先の`/`を開くと、Chromeの警告の画面（tabの題は「セキュリティ エラー」）になる。同じ`/`は、
    loginを試す前には、2回とも開けた。
  - 同じhostの`/index.html`（同じapp）と`/manifest.webmanifest`は、警告なしで開く。
  - test用projectの既定のhost（何もdeployしていない）は、警告なしで開く。
- 分かること: 止められているのは、hostの全体ではなく、Googleから戻る先のURL（`/`）である。
- 分からないこと: 止められた理由。できたばかりの`web.app`のpreview channelのhostであること、
  pageにGoogle accountでのloginの案内があること、Googleから`#id_token`を付けて戻る方式であること、の
  どれが効いたのかは、切り分けていない。Vercelの配信先で同じことが起きるかどうかも、分からない。
- 警告を越える操作は、していない。

### loginの2回目の試行と、その後の確認（PCのChrome。検証計画12.1の手順1）

- 利用者が、時間をおいてもう一度loginを試すと、警告は出ず、loginできた（利用者の報告）。
  警告を越える操作は、していない。その後は、配信先の`/`も、警告なしで開く。警告が出た理由と、
  出なくなった理由は、分からない。
- loginの後: 「ログイン中」と表示される。address barに`#id_token`と`#state`は残っていない。
- reloadの後: 共有の画面を開くと、「ログイン中」のままである。
- 通信先: 配信先のhostのほかは、`identitytoolkit.googleapis.com`と`firestore.googleapis.com`だけで
  あった（`securetoken.googleapis.com`への通信は、tokenの更新の時期ではないので、起きていない）。
- CSP: 実際のCSPのheaderが付いた状態で、CSPの違反は起きなかった（pageで違反のeventを見張った）。
  consoleにerrorはない。
- rulesが全拒否なので、roomの一覧は「この操作は許可されていません。」の表示になる（この確認では
  正常）。
- 「ログアウト」の後: 「ログインしていません」と表示される。reloadの後も、logoutのままである。

### 招待を開いたままのlogin（PCのChrome。検証計画12.1の手順5）

- logoutした状態で、`#join=`の後ろに作り物の32文字を付けたURLを開いた。共有の画面が開き、
  「共有への招待を開いています。」と表示された。address barから`#join`が消えた。この時点で、作り物の
  32文字は、localStorageとsessionStorageにない。
- 利用者がloginした。警告は出なかった。同じtabへ戻り、「ログイン中」と、「招待された共有」の欄が
  表示された（招待が引き継がれた）。rulesが全拒否なので、欄の中は「この操作は許可されていません。」で
  ある（この確認では正常）。
- 戻った後、address barに`#id_token`は残らず、作り物の32文字は、localStorageとsessionStorageにない。

### 2つのtabでloginを始めた場合（PCのChrome。検証計画12.1の手順6）

- logoutした状態で、1つ目のtabでloginを始め、続けて2つ目のtabでloginを始めた（どちらも、Googleの
  accountを選ぶ画面まで）。利用者が、2つ目、1つ目の順に、同じaccountを選んだ。
- 2つ目のtab（後から始めて、先に完了）: 「ログイン中」になった。
- 1つ目のtab（先に始めて、後から完了）: loginは成立せず、「このブラウザで始めたログインが
  見つかりません。もう一度ログインしてください。」と表示された。address barに`#id_token`は残らない。
  このtabも「ログイン中」と表示される（2つ目のtabで成立したloginが、同じbrowserの中で共有される
  ため）。共有の送受信の担当は、2つ目のtabのままである。
- 2つ目のtabでlogoutすると、1つ目のtabの表示も「ログインしていません」になった。

### AndroidのChromeでのlogin: Googleから戻ると、appが起動しなかった（検証計画12.1の手順2）

- 利用者が、AndroidのChromeで配信先を開き、共有の画面から「Googleでログイン」を押して、accountを
  選んだ。戻った画面は、appではなく、起動を止めた画面だった（利用者の報告）。
  表示: 「安全のためアプリを起動できませんでした」「診断コード: active-worker-identity-mismatch」。
- この診断codeが出る条件（`src/pwa/recovery/outerRecoveryAgent.ts`）: pageを制御するService Workerが
  あり、そのworkerへの照合の問い合わせが、失敗した場合。失敗には、返事の内容がpageと一致しない場合の
  ほかに、返事が2秒以内に来ない場合と、workerがcacheから照合用のfileを読めない場合が含まれる。
  どれであったかは、画面からは分からない。
- 同じbuildを1回deployしただけなので、内容の不一致は考えにくい。返事が間に合わなかった可能性が
  あるが、確かめていない。
- PCのChromeでは、再現しない。Service Workerとcacheを消して最初から開き、別のsiteへ移ってから、
  `#state`と`#id_token`（作り物）を付けて戻る、という同じ順序を試したが、appは起動した。PCでの
  本物のlogin（3回）でも、起動した。
- codeから読み取れること: 起動を止めた画面は、appより前に出る。そのため、Googleから受け取った
  `#id_token`は、消されずに、address barに残る（PCで確かめた、appが起動した場合には、消える）。
- この起動の検査は、共有より前からある仕組みである。共有のloginは、「別のsiteへ移って戻る」という、
  これまでのappになかった動きを足すので、この検査に掛かる機会が増える。
- その後の利用者の報告: 「更新を再確認」を押しても、reloadしても、同じ画面のままである。以前、同じ
  画面が出続けたときは、端末のAdGuardの側の対応で、使えるようになった。
- 上の報告から考えられること: 1回だけの時間切れではなく、開くたびに起きている。今回の配信先は
  新しいhostなので、以前のAdGuardの側の対応の対象に入っていない。AdGuardがこのhostの通信へ手を
  加えている（`docs/ios-file-transfer-performance-20261109.md`に、AdGuardがCSPを変え、scriptを差し込む
  という記録がある）ことが、原因の有力な候補である。確かめてはいない。AdGuardが、照合のどの部分を
  失敗させるのかも、分かっていない。
- 最初の1回（Service Workerがpageを制御する前）は、同じ端末で起動し、共有の画面まで開けている。
  起動しなくなったのは、Service Workerがpageを制御するようになった後である。loginで別のsiteへ
  移って戻ることは、そのきっかけになっただけで、reloadでも同じことが起きる（利用者の報告と合う）。

- AdGuardを無効にして試すと、同じ端末のChromeで、appが起動し、loginまでできた（利用者の報告）。
  起動を止めた原因は、端末のAdGuardが、新しいhostの通信へ手を加えていたことと考えてよい。
  AdGuardが、照合のどの部分を失敗させるのかは、調べていない。
- 扱い: 起動の検査は、共有より前からある仕組みで、M3の変更によるものではない。codeは変えていない。
  同じような道具を使う端末では、loginの途中でこの画面になると、`#id_token`がaddress barに残る。
  この点の扱いは、公開の前に決める。

### AndroidのChromeでのlogin（AdGuardを無効にした状態。検証計画12.1の手順2）

- 配信先を開き、共有の画面から「Googleでログイン」を押して、accountを選ぶと、loginできた
  （利用者の報告）。
- reloadの後も「ログイン中」のままで、「ログアウト」で「ログインしていません」になった（利用者の
  報告）。

### Androidで、installした画面（AdGuardを無効にした状態。検証計画12.1の手順3、4）

利用者が操作し、結果を報告した。

- 手順3（installしたappの中でloginを始める）: installした画面へ戻り、「ログイン中」と表示された。
- 手順4（installしたまま、Chromeのtabでloginを始める）: Chromeのtabではなく、installした画面へ
  戻り、「ログイン中」と表示された。
- Androidでも、accountを選んだときに、「危険なサイト」という警告が出た。利用者は、警告を越えて
  確かめた（利用者の報告。どの手順で、何回出たかは、聞いていない）。PCのChromeの1回目と同じ種類の
  警告が、別の端末でも出たことになる。PCだけの一時的な判定ではなく、Googleから戻る先のURLが、
  Chromeの安全確認の側で、疑わしいものとして扱われていた可能性が高い。理由は切り分けていない。
- 手順3、4の後に、もう一方の画面（Chromeのtab、またはinstallした画面）のloginの状態は、確かめて
  いない。
- 戻り方は、M0の`http://localhost`での実機確認（設計7.1）と同じである。

### 戻し（2026-12-12）

- preview channelを、`delete`で消した。channelの一覧に残っているのは`live`だけで、元のURLは404を
  返す。
- 一時作業ツリー、channelのURLを書いたfile、Hostingの設定の一時fileを消した。
- Chromeで確認に使ったtabは閉じ、appはlogoutした。
- 利用者が行うこと（このfileを書いた時点では、済んだかどうかを確かめていない）: Google側のclientへ
  足した「JavaScript 生成元」と「リダイレクト URI」を消す。Androidへinstallしたappを削除する。
  AdGuardを元へ戻す。Authenticationのuserを消すかどうかを決める。
- Firestoreへは書いていない。rulesは全拒否のままである。

### 確認の道具について

- Claudeのアプリ内のbrowserでは、この配信先のService Workerの登録が失敗し、appが安全のための停止の
  画面になった（`service-worker-registration-failed`。pageからの`/sw.js`の取得は200で成功する）。
  同じURLは、実際のChromeでは起動する。アプリ内のbrowserの側の制約と考えられるので、この確認は
  Chromeで行う。appの不具合としては扱っていない。
