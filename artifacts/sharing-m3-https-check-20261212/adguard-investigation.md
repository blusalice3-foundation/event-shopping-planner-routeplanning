# AdGuardが有効な端末でappが起動を止める件の調査（2026-12-12）

HTTPSの配信先でのloginの確認（同じfolderの`README.md`）の途中で、AndroidのChromeが
「安全のためアプリを起動できませんでした」（診断code `active-worker-identity-mismatch`）で止まった。
端末のAdGuardを無効にすると起動した。この記録は、その原因を、USBでつないだ端末で調べた結果である。

projectのID、配信先のhost、account名は、この記録に書かない。

## 調べ方

- 端末: Android、Chrome 158、AdGuard for Android（local VPNとHTTPS filteringが有効）。
- PCから`adb`でつなぎ、端末のChromeのDevToolsの接続（`chrome_devtools_remote`）を通して、pageと
  Service Workerの状態を読んだ。AdGuardとChromeの設定は変えていない。
- 配信先: test用projectのFirebase Hostingのpreview channel。commit `048d8c1`を、test用の設定で
  buildしたもの。Firestoreへは書いていない。rulesは全拒否のままである。

## 分かったこと

1. AdGuardは、HTML（`/index.html`）へscriptを2つ差し込み、CSPのheaderを書き換える。差し込まれる
   scriptは、content script（v3.3.2）とuserscriptの入れ物（v2.3.0。中身はAdGuard Extra）である。
   どちらにも、Service WorkerやCache Storageを触る処理は無い。
2. AdGuardは、`/sw.js`の先頭へ、自分のcode（「content-script service worker v3.3.2」、13,701文字）を
   足す。appのcodeの部分（6,307文字）は、buildの出力と1文字も違わない。端末にinstallされた
   `sw.js`は20,008文字で、SHA-256は、識別fileの`serviceWorkerSha256`と一致しない。
3. 足されるcodeの動き（端末から取り出したsourceを読んだ結果）:
   - `activate`のときに、`https://local.adguard.org/ts`（AdGuardの再起動の時刻）を読む。
   - 読んだ値を、Cache Storageの`adguard-sw-cache-state`（keyは
     `https://adguard-sw-state.local/last-restart-timestamp`）に覚えている値と比べる。
   - 覚えている値が無いか、違うか、読めないときは、自分のcache以外の、そのoriginのcacheを
     すべて消す（`caches.keys()`の全部へ`caches.delete()`）。
   - `fetch`のeventのたびにも、同じ検査をする（60秒に1回まで）。
4. その結果、最初の訪問では、次の順になる。
   - installでprecacheが作られる。
   - activateで、AdGuardのcodeがprecacheを消す（覚えている値が無いため）。
   - pageは、Service Workerの制御を受けていないので、networkから起動する（起動できる）。
5. 2回目の訪問（reload）からは、次の順になる。
   - pageは、Service Workerの制御を受ける。precacheが無いので、shellはnetworkから来る。
   - 起動の検査が、Service Workerへ識別fileを問い合わせる。答えは`IDENTITY_NOT_PRECACHED`である
     （8msで返る。timeoutではない）。
   - pageは、起動を止めた画面を出す。reloadしても、「更新を再確認」を押しても、同じである
     （`sw.js`の中身が変わらないので、入れ直しが起きない）。
6. 端末での実測（修正前のbuild、AdGuard有効）:

   | 操作 | 結果 |
   | --- | --- |
   | 最初の訪問 | 起動した。precacheは0件。`adguard-sw-cache-state`が1件 |
   | reload（1回目） | 起動を止めた画面。`IDENTITY_NOT_PRECACHED` |
   | reload（2回目） | 同じ |

7. loginは関係がない。利用者の報告でloginの後に出たのは、Googleから戻るnavigationが、最初の
   「制御を受けたnavigation」だったためである。
8. 同じ端末の、本番のappのoriginにも、`adguard-sw-cache-state`が1件ある（値は2026-11-04ごろ）。
   本番で以前に同じ画面が続いた件も、同じ仕組みだったと考えられる（確かめてはいない）。いまの
   本番のtabは、AdGuardの加工を受けておらず、起動する。
9. AdGuardが無くても、Cache Storageを消すだけで同じ画面になる（PCのChromiumで確かめた。
   `tests/browser/foundation.spec.ts`の試験が、修正前のcodeで失敗する）。

## 途中で立てて、捨てた見立て

- 「loginで戻るときの`#id_token`が引き金」: 違う。fragmentを付けても付けなくても同じである。
- 「AdGuardがJSを書き換えている」: `sw.js`以外は書き換えていない（起動用のJSとapp本体のhashは、
  識別fileの値と一致した）。
- 「識別fileの問い合わせが2秒でtimeoutする」: 違う。8msで、errorの答えが返っている。

消した配信先のtabでは、再現しなかった。AdGuardを無効にしたときに`sw.js`が元の中身で入れ直され、
precacheも入れ直されていたため、と考えられる（そのprecacheの`/index.html`は、AdGuardが加工した
もので、取得の時刻は最初の訪問のままだった。HTTP cacheに残っていたものが使われたと読める）。

## 修正

`src/sw.ts`: precacheが無くなっていたら、networkから入れ直す（installと同じ`cache.addAll()`。
全部そろうか、何も入れないか）。

- shellが無いnavigationで、入れ直しを始める（応答は、今までどおりnetworkから返す）。
- 識別fileの問い合わせは、識別fileが無ければ、入れ直しを待ってから答える。
- 入れ直しに失敗したとき（offline、配信先が別のreleaseへ変わった後）は、今までどおり
  `IDENTITY_NOT_PRECACHED`を返し、pageは起動を止める。

残る制約:

- AdGuardが有効な端末では、AdGuardが再起動するたびにprecacheが消える。その後、onlineで一度開く
  までは、offlineで起動できない。appの側では防げない（AdGuardの対象からこのappを外すと起きない）。
- 識別fileの問い合わせは2秒で打ち切る（変えていない）。通信が遅いと、入れ直しが間に合わず、
  1回目だけ起動を止めた画面になることがある。reloadで直る。

## 修正後のbuildの、実際の端末での確認（2026-12-12）

commit `048d8c1`の`src/sw.ts`だけを修正後のものへ差し替え、test用の設定でbuildして、同じpreview
channelへdeployした。端末のtest用のtabで、そのoriginのService WorkerとCache Storageを消してから、
最初の訪問からやり直した。AdGuardは有効なままである。

- 端末にinstallされた`sw.js`は20,182文字（AdGuardのcode 13,701文字＋修正後のcode 6,481文字）。
  AdGuardは、修正後の`sw.js`へも同じcodeを足している。
- 最初の訪問の後、precacheは0件だった（AdGuardのcodeが、修正前と同じように消している）。

| 操作 | 結果 |
| --- | --- |
| 最初の訪問 | 起動した。precacheは0件 |
| reload（1回目） | 起動した。Service Workerの制御を受けている。precacheは32件に戻った |
| reload（2回目、3回目） | 起動した。shellはCache Storageから来ている。識別fileの問い合わせは13msで成功 |

この順（最初の訪問→reload）を2回行い、2回とも同じ結果だった。

AdGuardの再起動の後も確かめた。利用者が、端末でAdGuardの保護をOFFにしてONへ戻した
（AdGuardのVPNが作り直された）。

| 操作 | 結果 |
| --- | --- |
| reload（1回目） | 起動した。AdGuardのcodeが覚えている再起動の時刻が、新しい値へ変わった（＝この間にcacheを消している）。precacheは32件 |
| reload（2回目、3回目） | 起動した。precacheは32件 |

## 戻し（2026-12-12）

- 端末: test用のhostのService WorkerとCache Storageを消し、そのtabを閉じた。AdGuardとChromeの
  設定は変えていない。本番のappのtabは、読み取っただけである。
- preview channelを消した（channelの一覧は`live`だけ。元のURLは404を返す）。Firestoreへは
  書いていない。rulesは全拒否のままである。
- 一時作業ツリー、URLを書いたfile、設定の一時file、PCと端末の間の接続の設定を消した。

## 確かめていないこと

- 本番の配信先（Vercel）での動作。
- AdGuardが有効な端末で、offlineのまま開いた場合（precacheが消えていれば、起動できないはず）。
- 通信が遅いとき（入れ直しが2秒に間に合わない場合）の実際の見え方。
- AdGuard以外の、同じような道具。
