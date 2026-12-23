# 操作不整合12件を安全に解消する実装計画

- 作成日: 2026-10-18（日本時間）
- 状態: 実装前。2節の操作仕様は利用者回答により確定済み。追加レビュー8点に続き、今回のP2指摘2点を反映した。確定後の状態適用失敗も全保存経路の共通停止理由へ接続し、候補列の案内・移動直後・再読込後の期待値を既存のソート状態に合わせて明確化した。製品コードの修正、アプリ試験、性能測定はこの改訂では未実施。
- 基準コミット: `5bf82a364d5b656cfa1e67c5233cfac0564840cf`
- 対象: PWAの単一画面で利用する現行Webアプリ。通常運用では同一データを別タブ・別ウィンドウから同時編集しない。
- 目的: 2回のレビューで確認した12件と、OP04の追加確認で判明したグループ境界・ガイドの不整合を解消し、正常な購入・数量・メモ・巡回・入出力の経路と操作反応を維持する。追加レビュー8点は同じOPの実装境界と受入条件へ組み込み、正常な既存仕様の変更へ広げない。
- この文書のOP01〜OP12は、既存計画のI・N・R・U番号とは別の識別子である。過去の計画や実績を修正済み扱いへ書き換えない。

## 1. 完了範囲と現状

全12件を完了範囲とする。P3も、今回の残件解消の完了判定から除外しない。

| ID   | 優先度 | 確認済みの不整合                                                                     | 主な変更境界                                                                         |
| ---- | ------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| OP01 | P1     | 地図のセル選択中に日付を変えると、復帰した元の定義を別日の地図へ上書きできる         | Appの遷移入口、地図編集overlay、MapEditor commands、ブロック／ホール編集             |
| OP02 | P2     | 編集直後のホール同期が、表示中の編集内容ではなく保存済みの古い定義をコピーする       | 簡易／詳細ホールの下書き、同期commands、一括保存                                     |
| OP03 | P2     | ホール保存失敗時にパネルが閉じ、編集内容と再試行手段が失われる                       | ホール専用の非同期保存契約、パネルの成功／失敗処理                                   |
| OP04 | P2     | 編集モードの列間ドラッグが成立せず、実行列のグループ境界補正と挿入ガイドも一致しない | 編集workspaceのdrag session、ShoppingList、各renderer、既存移動commandとdrop位置解決 |
| OP05 | P2     | 一時巡回ダイアログと汎用保存確認で、キーボード操作を閉じ込められない                 | 共通modal hookの接続、安定した保存確認host                                           |
| OP06 | P2     | 品目編集で数量を変えた後に限数へ切り替えると、元の予定数量へ戻る                     | ItemEditDialogの予定数量の下書き状態                                                 |
| OP07 | P2     | JSON復元候補の選び直し・取消後に、古い読込結果が復活する                             | 復元候補の読込owner、取消、JSON／イベントXLSXの入口                                  |
| OP08 | P2     | 訪問リストの「入れ替え」が交換ではなく片方向の移動になる                             | 交換用の純粋処理、既存訪問リストmutation・履歴                                       |
| OP09 | P2     | 最後の後回し品目を削除すると、他フェーズが残っていても空のフェーズに留まる           | 集中モードのphase末尾遷移、自動回復                                                  |
| OP10 | P3     | CSV読取失敗を通知せず、同じファイルを選び直しても再試行できない                      | ImportScreenのファイル読取とDOM inputの後始末                                        |
| OP11 | P3     | URL更新の通信失敗で、再入力したURL・シート名が消える                                 | EventUpdateOperationの一時draft、URL画面の初期値                                     |
| OP12 | P3     | 地図取込取消後、旧要求の確認が次のファイル操作へ割り込む                             | 解析と保存要求の別々の取消、非同期取込のbusy                                         |

OP01のブロックは実部品と実commandの接続で再現した。頂点選択にも同じ文脈欠落があるため同時に保護する。OP05の一時巡回は実部品のキーボード試験、汎用確認はコード確認が根拠であり、実装時に両方を実controller接続試験へ移す。

OP12で確認したのは、初回取込の保存前読込待ちに取消し、別ファイルを開くと旧確認が出る事象である。確認承認前の自動commitと新ファイル入力の消失は確認していない。これらを既存不具合として誇張せず、取消後の旧要求を終了させる修正とする。

OP04の追加確認では、実行列へ渡したhover品目がグループ途中にあっても既存domainは訪問先頭へ補正する一方、画面のガイドは品目の上下に出ること、候補列へ戻す側には同じ境界補正がないことを確認した。現行UIでは列間移動自体に不具合があるため、移動後の位置は既存domain処理とその回帰試験による確認であり、正常な列間UI動作として実測したものではない。以下の追加仕様をOP04に含め、別の未解決OPへ分離しない。

### 1.1 変更しない範囲

- DB 11、JSONバックアップversion 2、完全版イベントXLSX 3.0、XLSX Worker protocol 2を維持する。正本は現行ソースの定数と形式検証であり、古い文書の版番号へ戻さない。
- 保存キューの追加、Workerへの別系統の書込み、CAS・確認token・イベント世代の汎用再設計を行わない。
- 全件表示への固定、地図Canvas全体の再mount、通常操作ごとの全snapshot複製、依存ライブラリ追加を行わない。
- 失われた過去の入力や既に誤保存された定義を推測で復元しない。必要な復旧は既存のバックアップ復元確認を使う。
- 別タブ同時編集だけを再現条件とする数量変更は必須修正に含めない。同一画面内の保存待ち、再試行、確認再開は対象とする。
- 既存の未追跡artifacts、一時作業コピー、過去の性能結果を削除・移動・上書きしない。

## 2. 利用者が確定した操作仕様

| 判断点                                           | 採用仕様                                                                                                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 地図のセル／頂点選択中の日付・イベント変更       | 先に編集破棄を確認する。破棄承認時だけ編集sessionを終了して移動する。取消なら選択、編集中の入力、現在画面を保持する。                                                                          |
| 編集直後の「他の日に同期」                       | 一覧に確定した表示中のホールdraftを、同期元と選択した同期先へ一回の原子的保存で反映する。元だけ先に保存する二段階処理にしない。                                                                |
| ホール個別編集が未確定のまま同期・最終保存／適用 | 先に個別編集の「確定／保存」または「取消」を求める。入力を勝手に確定・破棄しない。                                                                                                             |
| 実行列へ列間ドラッグする際のグループ境界とガイド | グループ途中では先頭境界もしくは末尾境界へ補正（グループの表示領域上50％で先頭境界、下50％で末尾境界に補正）し、ガイドもその確定位置に表示する。既存の同一グループへの末尾合流は維持する。     |
| 候補列へ戻す際の並び順                           | ソート状態別の既存表示を維持する（OP04参照）。未選択時だけ自動整列し、昇順／降順選択中は移動後の配列順を表示する。50％補正は実行列に限り、候補列に手動順モードや移動時の再ソートを追加しない。 |

ここで「個別編集の確定」はパネル内の下書き一覧への反映であり、永続化ではない。「最終保存／適用」と「同期」が永続化要求になる。この区別を簡易・詳細の両パネルでそろえる。

OP04の上下50％は要求境界を決める仕様であり、実配置は既存の表示制約も満たす必要がある。実現できない境界はガイドなしの受付不可として拒否する（4節OP04補足）。既存末尾合流を先に解決し、表示位置を合わせるためにホール・優先度・表示整列を変更しない。

- 個別編集中は同期・最終保存を受理せず、近くに理由と確定／取消の操作を示す。入力値は保持する。
- 保存送信後は、同じsessionの編集・重複送信を止める。成功、利用者による確認取消、保存失敗を区別する。
- 同期成功後は元のパネルを維持し、確定結果でbaselineを更新する。最終保存／適用は成功後だけパネルを閉じる。
- 確認取消と未保存が確定した保存失敗では、パネルのdraft・同期先選択を維持し、再編集または再試行できる。保存結果不明・確定後の適用失敗ではdraftを保持しても再送は許可せず、再読込／復旧案内へ渡す。

## 3. 既存ソースとの共通契約

### 3.1 責務の正本

| 責務                                 | 維持する既存実装                                                                                                                                              | 本計画の接続方針                                                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| UI要求の所有者と旧callbackの拒否     | [useAppOverlayController](../src/app/state/useAppOverlayController.ts)、[appOverlayState](../src/app/state/appOverlayState.ts)                                | session／読込ownerと表示requestIdを区別し、旧表示のcleanupから新画面を閉じない                                              |
| 保存順・再計算・CAS・確認・状態適用  | [applicationMutationCoordinator](../src/app/commands/applicationMutationCoordinator.ts)、[useApplicationSnapshot](../src/app/state/useApplicationSnapshot.ts) | 既存request／commitPatchを使用し、成功後の二重適用をしない                                                                  |
| snapshot patchの契約                 | [ApplicationSnapshotCommitPort](../src/app/commands/ApplicationSnapshotCommitPort.ts)                                                                         | 汎用Promise<void>契約を維持し、ホール専用の結果adapterを外側に置く                                                          |
| 所属・日付・訪問・巡回の整合         | [mutations](../src/features/consistency/domain/mutations.ts)、[projection](../src/features/consistency/domain/projection.ts)                                  | UIだけを書き換えて整合処理を迂回しない                                                                                      |
| 地図編集と同期                       | [useMapEditorCommands](../src/app/commands/useMapEditorCommands.ts)、[hallOperations](../src/features/map/domain/hallOperations.ts)                           | 既存の分割保存・clone・route remapを再利用する                                                                              |
| 列間移動                             | [useShoppingItemMutationCommands](../src/app/commands/useShoppingItemMutationCommands.ts)、[itemOps](../src/features/events/itemOps/index.ts)                 | 既存commandを維持し、列間dragだけ実行列への境界指定を拡張する。既存の対象展開・末尾合流・候補列の整列・非drag操作は維持する |
| モーダルのfocus・Escape・scroll lock | [useModalDialogBehavior](../src/hooks/useModalDialogBehavior.ts)                                                                                              | 対象の対話部品へ接続し、正常な全ダイアログを一括置換しない                                                                  |
| 更新要求・再試行・元データ照合       | [eventUpdateOperation](../src/app/commands/eventUpdateOperation.ts)、[useEventUpdateCommands](../src/app/commands/useEventUpdateCommands.ts)                  | URL draftを追加してもbaseSource・数量承認・世代照合を変えない                                                               |
| JSON／イベントXLSXの復元             | [useEventTransferCommands](../src/app/commands/useEventTransferCommands.ts)                                                                                   | 読込候補の所有権だけを補強し、既存の原子的復元を維持する                                                                    |

### 3.2 全12件に適用する不変条件

1. 画面内の未送信draft、保存に受理された通常の品目編集、確認待ちの提案、永続化済みデータを混同しない。
2. 購入・メモなど既存の受理済み入力の保持、再試行、取消、JSON出力を弱めない。ホールの未保存draftを通常バックアップへ混入させない。
3. UIのsessionId、表示requestId、保存operationId、イベント世代は別の役割として扱い、一つの値で代用しない。一時IDを永続品目・JSON・XLSXへ追加しない。
4. 保存対象のイベント・日付・実マップを受付時に固定する。確定・再試行時は最新snapshotと世代で検証し、現在表示中の別対象へ付け替えない。
5. 更新要求の取消にイベント全体のinvalidateを使わない。無関係な購入・メモの保存待ちを失効させない。
6. commit開始後、Workerへの確定要求開始後、結果不明、状態適用失敗を「取消成功」へ書き換えない。未保存が確定した失敗だけを再送可能とし、CommittedStateApplyError・識別可能なcommit結果不明・保存後のUI処理失敗は、3.3の停止契約から既存のrequiresReload／復旧案内へ渡す。影響要求の再送、後続キュー、新しい保存を止め、別要求の受理済み入力を消さない。
7. 既存の所有者付きcleanupと同様、終了処理は冪等にし、旧要求が新要求の入力・focus・進捗・scroll lockを解除しない。
8. 通常の購入・数量・メモ・次へ／戻るへ、新しい全イベント走査、地図deep clone、保存回数、保存完了待ちを追加しない。
9. 不明な保存先や対象消失を、先頭候補の自動選択・同名照合・推測したIDで補わない。既存の対象選択と再確認を使う。
10. 無関係な整形変更、永続化形式変更、既存の安全ガードの削除を行わない。
11. OP04の実行列への列間dropは、同一グループを分断せず、表示した確定先ガイドと受理した挿入／末尾合流位置を一致させる。既存のホール・優先度等の表示制約で実現できない境界は受理しない。候補列ではソート状態別の既存表示規則を維持し、任意の行間へ挿入できるようなガイドを出さない。

### 3.3 新規・拡張する契約の範囲

以下は実装する契約案であり、既存APIに存在すると仮定しない。

**地図編集session**

地図編集overlayが、`sessionId / eventName / eventGeneration / day / mapKey / editorKind` を所有する。セル・頂点選択と復帰用draftはこのsessionに属する。簡易ホールでは実マップではなく既存のmapless日付キーを用いる。型は表示専用とし、複数のstateに独立した保存先情報を持たせない。

現行の地図再取込は同じkeyを再利用し、必ずしもイベント世代を変えない。そのため世代／key一致だけで再取込検出ができると仮定しない。地図再取込・復元等の文脈置換入口もOP01の共通guardへ通し、破棄承認と要求受理の時点で該当編集sessionを明示終了する。同じkey・同じ地図内容への再取込でも終了する。旧選択結果の復帰・保存はactive session不一致で拒否する。通常の購入処理へ全地図の署名計算を追加しない。

**ホール専用の保存結果**

新しい狭いport型（配置案: `src/app/ports/HallEditorCommandPort.ts`）を簡易・詳細で共有する。

```ts
type HallWriteResult =
  | {
      status: "saved";
      sessionId: string;
      committedHalls: readonly HallDefinition[]; // 固定sessionに対応する表示用IDへ変換済み
    }
  | { status: "cancelled" };
```

- 保存／同期callbackは、固定した編集contextとdraftを受け取り、`Promise<HallWriteResult>` を返す。
- アプリ側adapterが既存commitをawaitし、状態適用済みの `application.rawRef.current` から、開始時の固定sessionのevent／day／mapKeyに対応する確定済みホールを取り出す。
- `committedHalls` はraw IDの配列ではない。[projection](../src/features/consistency/domain/projection.ts)の既存 `encodeHallRef` と同じ規則で、詳細はkind／mapKey、簡易はkind／dayKeyを含む `@hall:` 付きの表示用IDへ変換する。詳細パネルは詳細＋当日簡易の既存合成、簡易パネルは当日簡易だけを返す。配列の合成とID変換を別々に満たす。
- 対象ホールの既存表示変換を小さな純粋helperとして共有できるが、全snapshotの再projectionや全品目走査は追加しない。現在画面のselector閉包や送信draftを確定結果の代用にしない。表示用IDは巡回設定・複製用ID対応表と同じ識別空間で使い、保存時は既存の分割／decode経路を通す。`@hall:` をrawホールIDとして保存しない。
- 既存の `MutationCancelledError` はアプリ側adapterでcancelledへ正規化する。他の失敗はrejectし、commandsの `catch { return; }` で成功扱いしない。
- パネルは同一sessionのsaved結果だけをdraft／baseline更新に使う。返却値をアプリ全体へ再適用しない。
- 汎用commit port、coordinator、Worker DTOの戻り値は変更しない。

**保存結果不明・確定後の状態適用失敗から全書込停止への狭い契約**

- 配置・名称案: [PersistenceCommandPort](../src/app/ports/PersistenceCommandPort.ts)の既存エラーと同じ境界に `PersistenceOutcomeUnknownError` を追加する。未保存が確認できない書込結果を表し、DB確定済みとの断定には使わない。汎用Promiseの成功値、DB形式、Workerの要求／成功DTOは維持し、既存error DTOのname／messageで伝達・復元する。coordinatorからDB実装への新しい依存を作らない。
- [workerPersistenceCommandAdapter](../src/persistence/adapters/workerPersistenceCommandAdapter.ts)のpending要求へmethod・書込か否か・送信済み状態を保持する。対象はcommit／commitDay／day／itemsと既存save系の書込RPCとする。postMessageで受理された後、成功または確定的な未保存応答なしにWorker停止・通信喪失（error／messageerror等）で終わった場合を専用エラーにする。Worker実行開始のACKを新設しないため、送信済みで未実行か判別できない書込も結果不明に含む。Worker作成失敗、postMessageの同期throw、純粋な読込失敗、DBの明示的なtransaction abortを一律に結果不明へ変えない。
- [persistenceWorkerServer](../src/persistence/worker/persistenceWorkerServer.ts)でDB確定後のread・publish・応答生成が失敗する境界も識別する。確定前の失敗とは区別して、既存の確定後失敗または上記の結果不明として返し、汎用Errorから未保存と推測させない。送信済みの書込RPCの応答喪失と同じ再送禁止へ接続する。
- [applicationMutationCoordinator](../src/app/commands/applicationMutationCoordinator.ts)の通常commit、day fast path、items batchとcommit前のports.drain失敗を含む要求実行境界で、取消・世代失効・CAS再試行の判定より先に保存結果不明と既存の `CommittedStateApplyError` を識別する。両エラーを共通の終端停止理由とし、stoppedと既存onApplyFailure通知へ接続する。[useApplicationSnapshot](../src/app/state/useApplicationSnapshot.ts)は両エラーをretryOnFailure／retainOnConflictによる再送対象から除外し、requiresReloadを立てる。型のinstanceofだけに依存せず、既存Worker境界で識別を復元できるようにする。
- 停止理由はcoordinator・useApplicationSnapshot・[useIndexedDbPersistence](../src/hooks/useIndexedDbPersistence.ts)・同一PersistenceCommandPort／adapterで共有する。配置・名称案は既存port境界の狭い同期停止通知 `stopWrites(reason)` とし、既存 `application.handlers.current` と [App](../src/App.tsx) の接続から保存hookとadapterへ伝える。onApplyFailureではReact state更新だけで終わらず、再render／effectを待たずに両エラーを停止理由として登録してから再読込通知・要求清掃を行う。直接save系で検知した場合も同じ通知へ接続し、次のcommandまで案内を遅らせない。通知は冪等とし、相互通知で再帰させず、persistence層からcoordinatorのエラー型をimportする依存も作らない。
- Worker adapterの同一インスタンスは、共通停止理由を以後の全write入口で参照し、postMessage・書込目的のWorker再生成・非Worker実装の書込呼出しより前に拒否する。保存hookはsave列の入口・各store開始前・await復帰後、retrySave、flushPendingSave／drain、observeSnapshot、自動保存の予約済みtimerとfinallyの再drainでも同じ理由を参照し、後続store／自動・手動再送を止める。retrySaveは既存の戻り値契約のまま受付を拒否し、Promise経路と待機中のflush／drainは同じ識別可能な終端理由でrejectする。idle待機も終端化し、汎用Errorへの置換や待機ループを残さない。遅着した成功応答・acceptCommittedSnapshot・通常の再初期化で停止を解除せず、reload前に保存を再開しない。純read失敗や確定的abortの既存再試行は維持する。
- 追加書込0の境界は、共通停止理由の登録後に新しく開始する書込とする。停止前に既に送信／開始済みの書込は別集計し、取消・rollback・未保存を保証しない。無条件のWorker終了で既存書込を新たな結果不明にせず、その結果を取消成功へ変換しない。停止後の次store・再送・新規保存は開始しない。
- coordinatorは停止理由を保持し、後続キュー／新規mutationにも同じ終端エラーを返す。汎用Errorへ戻してfailの再試行待ちに入れない。onApplyFailureは通知のみで清掃を完了しないため、useApplicationSnapshotに停止専用分岐を置き、確認待ちも含めresolverのreject・confirmation除去・pending更新を一度だけ行う。取消成功へ偽装せず、未解決要求を残さない。
- 終端清掃と入力破棄を分ける。既存の受理済み判定に従い、購入・数量・メモ等の入力を表示／出力用に保持し、自動再送しない。ホール・取込・復元の未確定案をグローバルの受理済み入力へ混入させない。同session再保存／同期・再復元・再取込と後続の物理書込を止める。新しい保存キューや汎用の再試行方式は設けない。
- 停止後の明示的なJSON出力は、既存createBackupFileの順序待ちと入力captureだけを限定的に許可し、通常persistence Workerの再起動・保存再開は行わない。AppのJSON入口は停止中にflushDraftで自動送信しない。既存backup専用経路のDB読込と受理済み入力の安全な合成が成立する場合だけ出力し、停止時にDB読込をメモリsnapshotで黙って代用しない。fallbackが必要なら出力失敗として入力を保持する。通常時のbackup fallbackは維持し、readExportSnapshot等を一括開放しない。出力成功を結果不明の保存の成功判定や保存再開の根拠にしない。

**地図取込だけが使う保存要求の取消**

`useApplicationSnapshot` に小さな `cancelPendingMutation(id)` を追加する。既存 `coordinator.discard(id)` が成功した時だけ、既存 `handleResult(id, { status: "cancelled" })` へ渡してconfirmation・resolver・pendingを一か所で清掃する。

MapImport専用adapterが、既存 `application.request` の任意idを使って `{ result, cancel }` を返す。加えて、同じownerと既存coordinator／confirmation状態から得る最小のread model（requestPending／canCancel等）を初回・再取込画面へ共有する。独立したUI phaseの複製やtimerで取消可否を推測しない。cancelはクリック時にも最新のowner・段階・確認busyを再検査する。汎用 `ApplicationMutationPort.requestMutation` の全呼出しを新APIへ移行しない。cancelは取消成功と取消不能を区別し、取消不能時は結果を待つ。終了済み要求への再取消は副作用なしとする。UIからの取消受付はOP12の段階表と現在の確認busy判定にも従い、低水準のdiscardがcommit前に可能だからといって、保存確認後のbusy中まで取消を許可しない。

**ドラッグ専用の移動context**

既存のonMoveItem→moveItemの引数へ狭い任意contextを追加し、共有sessionのtoken、event/day scope・世代、開始時requested IDs、既存規則で展開したexpected effective IDs、操作種別（単品／選択集合／スペースグループ）を渡す。contextのない矢印・既存移動ボタン等は従来経路を維持する。

実行列への列間dropでは、同じcontextに移動先列・scope、参照訪問のkeyとanchor ID、補正後の境界（before／after、空列等のend）を持つ一時的な配置要求を追加し、onMoveItem→moveItem→computeMoveItemまで渡す。位置のpixel値や配列indexだけを永続対象の識別に使わない。hoverから要求した境界と、既存末尾合流を適用した最終配置を区別し、共通の純粋な位置解決処理からガイド用結果とcommand用結果を求める。既存移動処理を別のUI専用アルゴリズムで再実装しない。afterは実際の表示projection上の参照訪問の末尾境界を意味する。次のprojected訪問の先頭memberの前、次がなければendへ解決する等、保存後のprojectionがその境界になる配置を既存command内で求める。ただしスペース別OFFのホール・優先度のまとまりを含む表示制約も評価し、要求境界を実現できない場合はdrop全体を拒否する。raw保存配列の最後のmember直後というindex操作や、そのmemberのhoverIdを使った先頭への再補正で代用しない。任意contextを渡さない既存呼出しの意味と保存形式は変えない。

moveItemがdrop時のliveなselectedItemIdsを読み直して対象を増減させないよう、ドラッグ時だけ開始時contextを使う。最新状態で既存規則を再検証し、同一訪問への後続追加等で対象が変わった場合は失効させる。既存spaceGroupDragItemIdsRefをすべてのdragへ流用してhall制約までグループ操作扱いに変えない。

## 4. 各修正の実装と受入条件

### OP01: 地図編集sessionと画面移動

**変更箇所:** [App](../src/App.tsx)、[useMapEditorCommands](../src/app/commands/useMapEditorCommands.ts)、地図編集overlay、[BlockDefinitionPanel](../src/components/map/BlockDefinitionPanel.tsx)、[HallDefinitionPanel](../src/components/map/HallDefinitionPanel.tsx)。

- 編集開始時に3.3のsessionを作り、セル／頂点選択、選択取消からの復帰、保存に同じ所有者を通す。
- 日付クリック・長押し、イベント一覧、別イベント、利用マップ変更、地図再取込・復元等の文脈置換入口へ共通の移動／置換要求を置く。通常の地図閲覧には確認を増やさない。再取込は同じkey／同じ内容でも、該当sessionを要求受理前に明示終了する。破棄確認取消なら取込・置換要求自体を作らない。
- 破棄確認の承認だけではdraftを消さない。移動要求へ承認を記録し、既存の訪問リスト確認・保存が終わって実際の移動を受理する時にsession終了と移動を行う。
- 地図編集の破棄確認取消、保存影響確認の取消（MutationCancelledError）、訪問リストの保存／破棄復元の失敗では、移動せず地図draftを保持する。
- 訪問リストの既存「キャンセル（破棄）」は、baselineへ戻してから移動を続ける操作として維持する。[useMapVisitListCommands](../src/app/commands/useMapVisitListCommands.ts)のdiscardPendingTransition→finishTransition(true)を使い、handler名のCancelだけで移動中止へ接続しない。地図破棄の承認後、訪問リストの保存成功または破棄成功で実際の移動を受理する時にだけ地図sessionを終了する。破棄復元に失敗した時は現在画面とdraftを保ち、既存の再試行を維持する。
- 選択確定・選択取消・保存でもsession、世代、保存先を再検査する。失効した結果は現在の地図へ適用しない。

**受入:** 1日目A／2日目Bで、選択中の移動取消はAの編集中入力を保つ。破棄承認後の移動ではBが変わらない。旧選択の遅着・同名マップの再取込でも別対象を上書きしない。セル／頂点、訪問リスト確認との合成、再読込後の定義まで検証する。地図破棄承認→訪問リストの「保存して移動」「破棄して移動」は各成功時に移動し、保存影響確認取消・保存／破棄復元失敗では留まることを実接続で検証する。

### OP03: ホール保存失敗時のdraft保持

**変更箇所:** 簡易／詳細パネル、ホール専用adapter、対応MapEditor commands、3.3のWorker adapter／server・useIndexedDbPersistence・coordinator・useApplicationSnapshotのエラー分類と停止接続。OP02より先に非同期契約をそろえる。

- 個別編集の確定／取消と最終保存を区別し、2節の仕様を両パネルへ適用する。
- 最終保存は結果をawaitし、savedの時だけ閉じる。cancelledと保存失敗では同じdraftを維持する。
- 保存中の編集、重複送信、通常の閉じる操作を止める。Escapeにも同じbusy判定を適用する。
- `SimpleHallDefinitionPanel` のprops参照変更による無条件draft初期化を改める。初期化は新しいsession開始時、baseline更新は所有者の一致した保存成功時に限る。
- 未保存が確定した失敗はパネル内へ表示し、同じdraftの再試行と明示的な破棄を可能にする。CommittedStateApplyError・保存結果不明は3.3の識別・停止経路へ接続し、再送もdraft再適用もせず、既存の再読込／復旧案内へ渡す。パネル単体の再試行無効化だけで保存停止済みとみなさない。失敗した提案を新しいグローバル保存キューへ二重登録しない。

**受入:** 確定的なtransaction abort／QuotaExceededErrorで元データは不変更、入力と同期先選択は保持、同じdraftで再試行できる。commit前の確認取消でも入力を保つ。commit成功後の状態適用失敗は再送できず、既存復旧案内へ進む。無関係な購入更新・props更新がdraftを消さない。JSONには未確定のホール案を混入させず、通常品目の受理済み保留入力の出力は維持する。

**結果不明の受入:** 実Worker／DBで「DB確定後、応答前にWorker停止」を注入し、物理書込1回・DB確定済み・saved表示なし・requiresReloadを確認する。同sessionの再送、新規保存、キュー後続の物理書込は0であり、取消成功に変換しない。確定後read／publish失敗と、通常commit／day／items各経路も同じ停止契約を満たす。save系の応答喪失後は次store・retrySave・flush・自動保存からの追加書込と書込目的のWorker再生成が0であり、drain失敗でも同じ終端エラー・再読込案内へ到達する。対照として作成／送信前失敗、純read失敗、明示transaction abortを分け、未保存が確定した場合の既存再試行を維持し、結果不明を理由とする不要な保存停止を加えない。停止時の確認・resolverが終端化しても別要求の受理済み入力が残ること、JSON出力だけで書込しないこと、DB読込／安全な合成が失敗した場合は出力も失敗して入力を保持することを確認する。

**状態適用失敗の受入:** 通常commit／day fast path／day snapshot／items batchのDB確定後のapply、およびobserveSnapshotによる保存成功後のread・状態適用・applied callbackに失敗を注入し、`CommittedStateApplyError` が3.3と同じ全書込停止へ到達することを確認する。onApplyFailureと同じtickのReact再render前にretrySave・flushPendingSaveを呼び、予約済み自動保存、drain待ち、次store、後続キュー、新規commandも進める。停止理由登録後のguard通過後に行う書込実装呼出し・書込RPC送信・物理書込・書込目的のWorker再生成はすべて0とし、停止前に開始済みの書込とは分けて記録する。requiresReload、同じ終端理由によるreject、確認／resolver／pendingの一度だけの清掃、受理済み入力保持、保存を伴わないJSON出力を確認する。遅着成功でも停止を解除せず、正常時の保存順・debounce・確定的失敗の再試行は維持する。

### OP02: 同期元・同期先の原子的保存

**変更箇所:** 簡易／詳細パネルの同期callback、MapEditor同期commands、既存hall操作helper。

- 同期要求にsession、一覧へ確定したdraft、同期先日付を渡す。保存済みhallDefinitionsを同期内容の正本にしない。
- 元の保存、選択先の複製、関連route設定、参照整合を一つのpatch／既存mutationへまとめる。元保存をawaitしてから別要求で同期する実装は禁止する。
- 簡易はmapless部分、詳細は元のdraft全体の正しい分割保存と同期先への詳細部分の複製を扱う。既存の詳細／簡易の格納先、manualHallId、巡回順、関連設定の整合処理を使う。
- 複製先のID対応を要求受付時に一度だけ作る。再plan・CAS再試行・再確認のたびにIDや日時を再生成しない。
- 同期元と全同期先をrouteDays等の既存contextへ正しく列挙する。複数日が同じ実マップを指す場合は保存先単位で重複排除し、一つのID対応を使う。同期元と同じ実マップへ解決される先はclone対象から除き、元draftと元IDを優先する。独立したID割当で同じ保存先を二度上書きしない。
- 元と先の参照変更の確認は既存projection／mutationを通す。対象外の購入記録、品目、別日・別イベントは維持する。
- saved時のみ3.3の固定session・表示用IDへ変換済みの確定結果で元のパネルのdraft／baselineを更新し、同期先選択をクリアする。詳細・簡易で同じraw IDでも区別し、次の同期に渡すdraftとclone／route remapのID対応表が同じ表示用ID空間を使うようにする。commit前の取消・確定的なtransaction abortではどの保存先も変更せずdraftを保つ。確定後の失敗／結果不明／状態適用失敗は不変更と断定せず、再送を止めて既存復旧へ渡す。

**受入:** old→NEWの編集・個別確定後に同期すると、元と全選択先がNEWになる。初回作成でも動く。対象ストア間の一回の原子的確定、DB上の全対象成功または全対象不変更、元と先の実マップ共有、複製IDの再確認中の安定、再試行、保存後のUI適用失敗、無関係な購入・巡回設定の保持を実Workerでも検証する。同じ簡易／詳細パネルで編集→同期→再編集→2回目同期を実行し、詳細と簡易に同じrawホールIDがある場合も、ホールの区別、巡回順・優先度・訪問リストの対応が保存／再読込後まで維持されることを確認する。raw保存ホールIDへの `@hall:` の漏出がないことも確認する。

### OP05: modalのキーボード境界

**変更箇所:** [FocusModeDialogs](../src/components/focus/FocusModeDialogs.tsx)、Appの汎用保存確認と保存失敗時の再試行ボタンへの自動focus effect、既存modal hookの接続・focus所有者の調停。

- 一時巡回のフェーズ選択・残りスペース一覧へ共通hookを接続する。初期focus、Tab／Shift+Tab循環、Escape、最後に閉じた時の復帰を実装する。
- 既存のscroll lockだけのhookとの二重適用を避ける。既に正常な限数dialogのタッチ遮断・開き始めのclick guardを維持する。
- 汎用保存確認は安定したhostを一つ置き、`confirmations[0]` を差し替える。operationIdをkeyにしてhostを再mountしない。
- 同じ操作の再確認では内容を更新する。A完了→B確認への交代では内部focusだけ補正し、Aのcleanupで背景へfocusを戻さない。最後の確認が終わった時だけ起点へ復帰する。
- busy中の取消・再送禁止を維持し、Escapeは消費して取消しない。全ボタンが無効な間も、確認内容regionへfocusを保てるようにする。
- Appの保存失敗通知は維持し、modal表示中は背景の再試行ボタンへの自動focusだけを保留する。共通modalの開閉所有者・最上位のfocus境界と連動し、全ボタン無効中、再確認、A→B交代、入れ子でも背景へ移さない。modal hookの接続だけで外部effectからのfocus移動も防げるとは仮定しない。
- 最後のmodalを閉じる時、保留された最新の失敗がまだ存在すること、対象ボタンが接続済みであること、次のmodalがないことを再検査し、起点復帰と一か所で調停する。失敗が解消済みなら保留focusを破棄し、通常の起点復帰を行う。modalがない場合の既存の失敗通知focusは維持する。
- token、選択、確認順、保存要求の規則は変更しない。消失・非表示の起点へ無理にfocusを戻さない。通知領域が別の重なり順にあっても、modal中のTab／Enterが背景操作へ到達しないことを接続で確認する。

**受入:** Tab→Enterで背景の購入・移動・送信が発生しない。Escapeは有効時だけ一度取り消す。busy、再確認、A→B、起点削除、入れ子確認、選択破棄確認、ホール保存確認でfocusを失わない。実useApplicationSnapshot・Appの失敗effect・modal hookを接続し、確認の読込待ち中に受理した別の購入／メモ保存がmodal表示後に失敗しても、focusが確認内に留まり、Tab／Enterで背景の再試行・破棄・JSON出力が実行されないことを確認する。失敗解消後の最終closeと、失敗が残った場合の保留focusの一度だけの反映も検証する。

### OP04: 列間ドラッグの所有権と移動先

**変更箇所:** [AppMainContent](../src/features/app-shell/components/AppMainContent.tsx)、[ShoppingList](../src/components/ShoppingList.tsx)、各rendererのroot接続とガイドの描画依存、既存移動command・表示位置解決。

- 編集workspaceに、操作token、event/day scope、移動元列、元品目IDと開始時の移動対象を保持する共有drag sessionを一つ置く。モジュール全体の変数やカードごとのstateにしない。
- nativeの移動先リストは共有sessionから元IDを取得する。DataTransferだけを唯一の正本にしない。
- touchは対象行に加えて対象リストrootの列を解決し、実際の移動先列を既存onMoveItemへ渡す。元の列を移動先として送らない。
- Full、RetainedViewport、Virtualに共通のscope／column識別とdrop受付を渡す。空列、折りたたみ、候補フィルタ、表示順を考慮し、生のitemsだけで次の表示行を推測しない。
- 選択中カードの複数移動は開始時の対象を固定し、3.3の任意contextを既存commandまで通す。別日・別イベント・別モード、元品目消失、移動元所属変更、同一訪問の構成変更、無効な移動先を確定前に拒否し、拒否前に選択やsortをクリアしない。
- 既存onMoveItem→moveItem→computeMoveItemを維持する。OP04の補足で指定するbefore／afterだけを狭く拡張し、既存の対象展開・同一訪問への末尾合流を再利用する。新しい直接setter、保存キュー、別系統の訪問合流規則は作らない。
- ガイドは専用overlayまたは安定したgroup keyによる局所購読へ分離し、activeDropTarget等の位置状態をカード／全グループ共通のrenderDependenciesから外す。ガイドの旧・新対象と各合流先だけが必要な表示更新を受ける構造にする。更新頻度を減らすだけ、または依存配列だけから削除して古いclosureを残す実装では満たさない。guideとdropは同じ最新の純粋な解決結果を参照する。
- dragend、touchcancel、unmount、scope変更時に所有者を照合し、clone・guide・自動scroll・lockを冪等に解除する。

**受入:** native／touch両方で双方向、空列、先頭／中間／末尾、同列、スペース単位・複数選択、フィルタ中、既存訪問への合流、異文脈失効、取消を検証する。実行列への列間dropは以下の境界仕様を満たし、ガイド・確定表示・実行列の保存値・再読込後の訪問順が一致する。候補列への移動は所属変更とソート状態別の既存表示規則を維持し、以下の候補列表で移動直後と実アプリ再読込後を分けて確認する。同列drag、矢印、列移動ボタン、地図からの追加に今回の50％判定を持ち込まない。恒常的な全件表示固定は禁止する。現行のdrag中Full fallback、RetainedViewportのmount保持、終了後の既存復帰は維持する。

#### OP04補足: 実行列のグループ境界と挿入ガイド

**採用仕様:** 「グループ途中では先頭境界もしくは末尾境界へ補正（グループの表示領域上50％で先頭境界、下50％で末尾境界に補正）し、ガイドもその確定位置に表示する。既存の同一グループへの末尾合流は維持する」。利用者回答により、今回の補正は編集モードで候補列から実行列へ移動するnative／touchに適用し、候補列へ戻す際は既存のソート状態に従う表示順を維持する。

- **領域と50％判定:** 移動先の同一日・同一スペース・同一優先度の訪問を一つのグループとして扱い、グループ先頭から末尾までのレイアウト上の表示領域の中央を使う。スペース別表示ではヘッダーと展開中カードを含む。折りたたみ時はヘッダー領域を使う。スペース別表示をOFFにした場合も品目単体ではなく、既存表示で連続する参照訪問の配置領域を使う。ただしOFFは既存hallGroupsのホール・優先度ごとのまとまりとそのitems順を維持し、ONと同じ訪問projectionで自動的に連続表示されるとは仮定しない。参照訪問のmemberが非連続のときに、他訪問を含む一つの矩形で50％判定しない。新規挿入の単一の先頭／末尾境界を特定できない場合は受付不可とする。この境界判定は末尾合流を先に分離してから行い、要求境界が不要な合流だけの移動には適用しない。stickyヘッダーの固定後の位置や、viewportに見えている一部だけをグループ全体の高さとして扱わない。上端をtop、下端をbottomとし、pointerのYが `(top + bottom) / 2` 未満ならbefore、それ以上ならafterとする。ちょうど中央は下半分へ含め、境界上の動作を一意にする。
- **先頭／末尾の意味:** before／afterは表示projection上の参照訪問の先頭／末尾境界を意味する。カードA1とA2の間へ別訪問Xを落としても、表示上のA1とA2を分断しない。古い保存順で同じ訪問のmemberが非連続でも、実際の表示モードの既存projectionとIDから最終表示順を解決する。例えばスペース別ON等、raw保存順 `A1 → B → A2` が表示で `A1 → A2 → B` に投影される条件の場合、AのafterはBの前であり、Xの追加後は `A1 → A2 → X → B` とする。rawのA2直後へ単純挿入すると表示が `A1 → A2 → B → X` になってしまうため採用しない。次のprojected訪問の先頭をanchorにする等の方法で既存command内の配置を解決し、保存・再読込後のprojectionまで一致させる。今回のdragと無関係な既存データを一括正規化しない。移動先のホール・優先度情報や並べ替え制約を今回の補正で変更せず、既存検証を維持する。
- **実配置の検証と受付不可:** 50％判定の結果は要求境界とし、既存の移動処理の結果を現在の表示規則へ投影した実配置境界まで解決する。特にOFFではホール・優先度のまとまりを含めて照合する。要求境界を実現できない場合はガイドを消して受付不可を示し、drop全体を拒否する。黙って別の場所へ配置せず、ホール・優先度・無関係なまとまりの順番も変更しない。拒否時はcommand送信・保存・選択解除・sort変更を行わない。全移動結果の再projectionはdrop等の確定入口へ限定し、pointer moveでは既存indexと関係するまとまりの情報を使う。
- **末尾合流を優先:** 移動する品目と同じ訪問が実行列に既にある場合、上下の判定やpointer直下の別訪問よりも、既存訪問の末尾への合流を優先する。既存訪問の順番は動かさず、合流通知も維持する。ガイドはpointer位置ではなく実際の合流先末尾へ出す。複数選択で新規訪問の挿入と既存訪問への合流が混在する場合は、挿入先と各合流先を区別して示し、すべてが一か所に入ると誤認させない。末尾合流を先に解決してから新規訪問の実配置を検証し、一つでも実現不能な挿入先があれば全体を拒否して一部だけ確定しない。合流だけの移動は既存の末尾合流を維持する。合流先が画面外にある時は、画面外の既存グループ末尾へ追加されることを案内し、pointer直下へ虚偽のガイドを出さない。
- **ガイドと確定の共通化:** native／touchとも同じ位置解決結果を使い、グループ内の品目間へ挿入線を表示しない。受理可能な新規挿入は、上半分ではグループ先頭、下半分ではグループ末尾に線を置く。末尾合流はその実配置を表示し、受付不可の境界には線を出さない。drop時はscope・対象ID・所属・参照グループ構成を最新状態で再検証する。scroll、レイアウト変更、折りたたみ／フィルタ変更等でガイドの前提が変わった場合は共通解決結果とガイドを更新し、古いガイドの位置と異なる場所へ無表示のまま確定しない。対象消失・無効な境界ではガイドを消し、既存の取消とcleanupへ進む。空列・グループ外の末尾受付は既存のendを使う。
- **候補列はソート状態別の既存表示規則を維持:** 実行列から候補列へ戻す場合、今回のbefore／afterや50％判定を適用せず、既存移動処理のhover位置への挿入／end追加を維持する。候補列への受付表示は「候補列へ戻します」を基礎とし、自動整列の案内は番号ソート未選択（null）の場合だけに限定する。昇順／降順（asc／desc）選択中には移動後の自動再整列を約束せず、任意の行間へ入ると示す挿入線も出さない。手動順モードを追加せず、asc／descを手動順の代用にしない。候補列の表示グループが優先度を分けない現行仕様も変更しない。表示上のグループと、移動元の同一スペース＋同一優先度による対象拡張・実行列の訪問識別を混同しない。
- **既存ソート契約の正本:** [selectCandidateColumnItems](../src/app/selectors/appListViewSelectors.ts)はnullのときだけブロック→番号で表示を整列し、asc／descのときは候補の配列順をそのまま表示する。既存 [toggleCandidateNumberSort／moveItem](../src/app/commands/useShoppingItemMutationCommands.ts) の番号ソートは利用者が操作した時点の配列を並べ替え、候補へ戻す移動ではその番号ソート状態を維持する。移動・通常保存・再読込に保存配列を書き換える再ソートcommand、一括正規化、追加保存を接続しない。null時の既存selectorによる表示整列は維持する。[useAppUiState](../src/app/state/useAppUiState.ts)の番号ソートは非永続の一時stateであり、実アプリ再読込ではnullへ戻る。この初期化と、保存配列を変更せず表示だけを整列する既存動作を維持する。

A1・A2は同じ訪問、X1・X2は別の同一訪問として、次の結果を固定する。先頭／末尾へ新規挿入できる例は、同じホール・優先度等の表示制約内で要求境界を実現でき、既存訪問への合流がない条件とする。

| 条件                                                                            | ガイドと確定結果                                                                                                                               |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Aグループの上半分へX1をdrop                                                     | 移動元の既存展開でX2も移動し、ガイドはA先頭、結果は `X1 → X2 → A1 → A2`                                                                        |
| Aグループの下半分へX1をdrop                                                     | ガイドはA末尾、結果は `A1 → A2 → X1 → X2`                                                                                                      |
| Aグループの中央ちょうどへX1をdrop                                               | 下半分と同じ末尾境界へ補正する                                                                                                                 |
| スペース別ONでrawが `A1 → B → A2`、表示が `A1 → A2 → B` のA下半分へXをdrop      | 表示projectionのA末尾・B先頭の間にガイドを出し、確定・保存・再読込後の表示は `A1 → A2 → X → B`                                                 |
| Aと同じ訪問のA3を実行列へdrop                                                   | pointer位置によらず既存のA末尾へ合流し、ガイドもA末尾、結果は `A1 → A2 → A3`                                                                   |
| 実行列のX1を候補列へdrop                                                        | 移動元の既存展開と所属変更を維持し、候補列はソート状態別の既存表示規則に従う。自動整列の案内はnull時だけとし、任意の品目間への挿入は案内しない |
| OFFでrawが `A通常 → B優先 → C通常`、表示が `A → C → B` のA直後へ優先品目Xをdrop | 実現不能のためガイドなし・受付不可。移動／保存せず、既存表示・ホール・優先度・選択を維持する                                                   |
| 異なるホールのまとまりを跨ぎ、要求境界に新規訪問を表示できない                  | 同じく全体拒否。既存訪問への合流がある選択は先に合流先を解決し、新規挿入の可否と混同しない                                                     |
| OFFで新規挿入の参照訪問memberが他訪問を挟んで非連続                             | 一つの矩形へまとめず、単一の訪問境界を特定できなければ受付不可。無関係な既存順を正規化しない                                                   |

候補列の番号ソート別期待値を次のfixtureで固定する。同日・同ブロック・同優先度の品目1・2・3だけを用い、候補1・3と実行品目2から開始し、番号ソートボタンが表示されるよう同ブロックのフィルタを選択する。asc／descは既存の番号ソート操作を先に実行し、2を `__END_OF_LIST__` 指定で候補の末尾へ戻す。これはend指定の検証例であり、候補への移動すべてを末尾追加へ変える指示ではない。

| 移動前の番号ソート状態 | 移動前の候補表示 | 移動直後の候補表示 | 保存完了後の配列順 | 保存完了後の実アプリ再読込                        |
| ---------------------- | ---------------- | ------------------ | ------------------ | ------------------------------------------------- |
| 未選択（null）         | `1,3`            | `1,2,3`            | `1,3,2`            | 状態null、表示 `1,2,3`、保存配列は `1,3,2` のまま |
| 昇順（asc）を実行済み  | `1,3`            | `1,3,2`            | `1,3,2`            | 状態null、表示 `1,2,3`、保存配列は `1,3,2` のまま |
| 降順（desc）を実行済み | `3,1`            | `3,1,2`            | `3,1,2`            | 状態null、表示 `1,2,3`、保存配列は `3,1,2` のまま |

全行で2が実行ID配列から外れ、品目情報が保持されることを確認する。実DBへの保存完了を待ってから再読込し、方向を再注入するselector単体試験を実アプリの再読込試験と混同しない。末尾以外の既存hover指定・フィルタ・異なるブロックでも、移動処理と表示規則の従来結果を維持する。

**追加の受入:** 上半分・下半分・50％直前／ちょうど／直後、グループ内のどのカード上から落としてもグループ全体で判定すること、カード高の異なる複数品目、単品／選択集合／グループ全体、先頭／中間／末尾訪問、展開／折りたたみ、スペース別表示ON／OFF、フィルタ、自動scroll、画面外member、同一訪問への合流と混在選択、drop直前の対象消失を検証する。native／touchおよびFull／Virtual／RetainedViewportを接続し、同じ入力から同じ境界が選ばれることを確認する。既存rendererの選択→drag中fallback→終了後復帰の経路を確認し、Virtualをdrag中も維持する変更は求めない。候補列は上表の未選択／昇順／降順の案内・移動直後・保存配列・再読込後と、既存番号ソート操作・同列移動・非drag移動の正常系を別途回帰確認する。異なるホール／優先度、OFFの非連続member、複数合流と新規挿入が混在する受付可能／全体拒否を追加し、拒否時は保存値不変更・選択保持を確認する。ドラッグ中の応答・再描画の合格は7.4の直接測定で別途判定する。

### OP06: 予定数量draftの唯一化

**変更箇所:** [ItemEditDialog](../src/components/ItemEditDialog.tsx)。購入commandや限数計算helperの意味は変えない。

- `form.quantity` を予定数量文字列の唯一のstateとし、通常のselectと限数の予定量inputを接続する。重複したlimitedPlannedTextと、状態切替時に元itemから再初期化する処理を除去する。
- 実購入数のdraftは編集開始時に初期化し、購入状態の往復だけでは元へ戻さない。非限数で保存する際の実購入数除去は既存規則を維持する。
- 保存時に予定数量を一度parse・検証し、通常、限数、同数・超過確認へ同じ値を渡す。空欄・不正値を別の数量へ暗黙置換しない。
- 現在値option等の既存処理を使い、既存の正常な範囲外数量を狭めない。画面の値と保存値を一致させる。

**受入:** 5→3→限数→実購入2を保存すると2/3となり、再読込後も一致する。限数予定量変更→通常→限数の往復、元Purchased／Limited、空欄・非整数、既存20超、同数・超過確認、確認取消、保存失敗後の再試行、他項目同時編集を検証する。

### OP08: 訪問リストの交換を移動から分離

**変更箇所:** [VisitListPanel](../src/components/VisitListPanel.tsx)、小さな純粋交換helper、既存 [visitPanelMutation](../src/features/consistency/domain/visitPanelMutation.ts)。

- 入れ替えはdrag用moveItemInHallに委譲しない。ドラッグによる挿入移動の挙動は変更しない。
- 同一訪問内では選択品目の位置を交換する。別訪問間では同じグループ内の訪問のまとまりを丸ごと交換し、各まとまり内の商品順と中間の訪問順を保持する。
- 識別は既存の訪問projection key／space keyを使う。日付・優先度・ホールのグループ制約を再定義せず、異なるグループ間の拒否を維持する。
- 交換対象は安定したIDで保持し、実行時に最新の並びへ解決する。選択後に対象が消えた場合に別のindexの品目を交換しない。
- 既存のmutation、保存失敗処理、Undo／Redoの経路を使う。拒否・無変更では履歴を増やさない。

**受入:** A/B/CのAとC交換がC/B/Aになる。逆方向、隣接、同一訪問内、商品数の異なる訪問、選択後の削除、グループ間拒否、保存失敗、Undo／Redoを検証する。二回交換で元に戻り、ID集合・品目内容が変わらず、保存・再読込後も同じ順序になる。

### OP09: 空になった正式フェーズの回復

**変更箇所:** [FocusMode](../src/components/FocusMode.tsx)、[useAutoSkipEmptyVisit](../src/components/focus/hooks/useAutoSkipEmptyVisit.ts)、[useResumeFlow](../src/components/focus/hooks/useResumeFlow.ts)の既存同期flagの接続、小さな共通phase末尾処理。

- 手動「次へ」と自動回復のphase末尾処理だけを共通callbackまたは純粋planへまとめる。先に正常な手動遷移をテストで固定し、handleNextの価格・限数guardは共通末尾処理を呼ぶ前に残す。
- 特定phaseの訪問が0件でも、既存規則で次の非空phaseまたは完了へ進む。全訪問0件は既存の空状態画面を維持する。
- 取得済みの後回し／遅参対象と現在の状態の扱い、通知、完了から戻る動作を維持する。captured対象から最新実行列に無いIDだけを除き、購入済みになった有効対象まで一律除去しない。
- 処理済み管理をscope／phase／indexに対応させるか、有限個のphaseを一度に判定する。booleanの残留による停止、effectの無限遷移、二重通知を防ぐ。
- 一時巡回、picker、再開確認中のpauseを維持する。一時巡回を勝手に終了せず、正式位置へ戻る時に回復する。
- 再開確認の表示前も含め、`!isResumeInitResolved` または `isResumeTransitioning` の間は正式phaseを回復しない。既存flagと再開確認表示から単一のreadiness判定を作り、自動回復、共通phase末尾処理、手動「次へ」の正式遷移入口、表示用の自動進行状態へ接続する。同期途中の一時的な0件でphase・index・完了・captured対象・処理済み印・通知を進めない。同期flagを早期にtrueへ変えて回避せず、既存useResumeFlowの同期完了後に最新visitsで回復する。
- 集合の再計算はphase末尾・空phase回復時に限定し、通常のカード編集ごとに新しい全走査を追加しない。

**受入:** 最後の後回し削除→遅参、遅参なし→完了、最後の遅参削除→完了、日移動・実行列除外、全訪問0、連続空phase、一時巡回中の正式phase消失、再開確認、完了から戻るを確認する。旧sessionの後回し／遅参Aで終了→通常一覧でAを全削除しBを新たな対象にする→再開では、初期同期の複数render中に完了扱い／保存を残さず、同期後にBへ進む。初回mount、同一mount内のnull→再開、同期前のボタン／キーボード「次へ」、旧対象消失かつ新対象なしも確認する。表示は同期後に0/0・1/0の矛盾に留まらない。価格・限数の既存guardを通る。

### OP10: CSV読取の局所的な例外処理

**変更箇所:** [ImportScreen](../src/components/ImportScreen.tsx)のhandleFileImport。

- File、input要素、入力世代を同期捕捉し、input.valueはawait前に空にする。遅いfinallyで新しいファイル選択を消さない。
- 新しい読込受付時には旧fileTextを除き、別CSVの再試行を表示しない。読取成功後の形式選択・再試行用fileTextは保持する。
- file.textだけを局所try/catchで保護し、現世代の失敗だけ日本語で通知する。旧世代・unmount後の成功／失敗は表示しない。
- 成功後は既存setFileText→importFileTextへ進む。importFileTextもrunImportを使うため、runImportを二重に入れ子にしない。
- CSVパーサー、必須列・数量検証、形式選択、0件保存拒否、保存取消時の入力保持を変更しない。

**受入:** NotReadableError等を通知し、復旧後の同一路径CSV再選択で再読込できる。旧読込の遅着、形式変更による再試行、0件、必須欠落、数量不正、保存取消、後続入力保持を検証する。

### OP07: JSON復元候補の読込owner

**変更箇所:** [useEventTransferCommands](../src/app/commands/useEventTransferCommands.ts)、AppのBackupRestoreDialog接続。

- JSON／イベントXLSXの「復元候補を作る読込」だけに共有owner／世代を置く。地図取込・XLSX出力・JSON出力のownerとは共有しない。
- 読込中の選び直しは新ownerへ置換する。候補表示中・復元開始後の新ファイル入力は受理せず、inputだけ同期clearし、現在ownerを変更しない。
- JSONはfile.text直後とcatchでownerを照合する。古い要求は解析・通知・候補表示を行わない。
- JSON選択時は旧イベントXLSX取込だけをabortする。正常なXLSXのcontroller、Worker protocol、進捗、旧cleanup拒否を維持する。
- 候補取消はtransfer側handlerに通し、表示requestIdとownerの一致を確認して終了する。openBackupRestoreの狭いportは既存controllerのrequestIdを返す型へそろえるが、IDを作れたことだけを表示受理とみなさない。
- 復元クリック受理後はrestoringへ移す。後続のファイル選択や候補の閉鎖で受理済み復元要求を破棄しない。補助確認での明示取消は既存経路を維持する。
- 未保存と確定した失敗・明示取消だけ同じ候補へ戻す。CommittedStateApplyError、保存結果不明、requestMutation成功後のnavigation等のUI失敗は、既存requiresReload／復旧案内へ渡し、同候補の再復元を受理しない。保留保存・確認待ちで未解決の要求を勝手に候補段階へ戻さない。成功後だけownerを終了する。

**受入:** JSON A遅延→B選択→B取消→A成功／失敗で旧候補・旧alertが出ない。JSONとXLSXを交差させても同じ。候補表示中・復元待ち中の新入力拒否、同候補再試行、正常な別名／同名復元、保存失敗、旧XLSX進捗cleanupを確認する。

### OP11: URL更新draftの操作内保持

**変更箇所:** [eventUpdateOperation](../src/app/commands/eventUpdateOperation.ts)、[useEventUpdateCommands](../src/app/commands/useEventUpdateCommands.ts)、App、[AppOverlayLayer](../src/features/app-shell/components/AppOverlayLayer.tsx)。

- EventUpdateOperationに最後に送信したURL／シート名のimmutable draftを保持する。操作ID、phase、保存中状態を検証してから更新する。
- 再表示では一致したoperationId／eventNameのdraftを優先し、初回だけ保存済みmetadataを使う。空のシート名も保持し、論理ORで旧名へ戻さない。
- useSyncExternalStore等の既存registry購読へ、同じ操作IDでもdraft変更を検知できる安定したsnapshotを追加する。毎回新しいsnapshotを生成して再描画ループにしない。
- dialogの操作ID key、旧callback拒否、保存中の取消禁止を維持する。次の操作・別イベントへdraftを持ち越さない。
- baseSourceの既存の捕捉方式、取込入力のisCurrentInput等のUI述語、coordinatorのイベント世代をそれぞれ維持する。draftを各guardの代用やmetadataへの先行保存に使わず、確認済みreviewedSourceを既存の一括保存へ渡す。
- draftは取消・失効・保存成功時にownerと一緒に破棄する。毎keypressの親state化・保存は追加しない。

**受入:** HTTP 503、通信切断、CSV解析失敗後も直前の送信値を保持する。空シート名、旧応答の遅着、次操作への非持越し、確認取消、保存失敗後の再確認、予定数量承認、更新元と品目の一括確定を検証する。

### OP12: 地図取込要求の取消とbusy

**変更箇所:** [MapImportDialog](../src/components/map/MapImportDialog.tsx)、[MapReimportConfirmationDialog](../src/components/map/MapReimportConfirmationDialog.tsx)、Appの両画面への接続、[useMapImportCommands](../src/app/commands/useMapImportCommands.ts)、3.3の地図取込専用adapter。

- onImportをawaitし、結果が出るまで二重取込を防ぐbusyを保持する。parser owner／parserBusyと、保存要求owner／requestPendingを分け、保存待ちを解析用のisLoadingだけで管理しない。
- 設定変更・初期値復元（reset）・文字種変更・props更新によるpreview失効はparser／previewだけへ作用させ、保存要求handleやrequestPendingを解除しない。保存要求受理から結果解決または取消成功までは、設定・reset・preview再実行・角度変更・新ファイル受付をUIとhandlerの両方で拒否し、受付済みの設定／角度はimmutableに捕捉する。保存のfinallyは同じownerだけを解除する。解析だけの段階で設定変更により旧previewを失効する正常動作は維持する。
- 再取込事前確認のlocal busyは二重確認の禁止に限定し、処理全体の取消禁止と同一視しない。両画面は3.3のowner付きrequestPending／canCancelを参照する。再取込事前確認の承認と、後段の汎用保存確認の「確認して保存」受理を区別する。
- 各取込sessionがparserのAbortControllerと保存要求handleを所有する。取消時は該当する両方を終了し、旧確認も清掃する。
- 初回取込・再取込とも、解析待ち、保存キュー待ち、最初のdurable read待ち、操作可能な影響確認画面では取消可能とする。再取込の事前確認ボタン押下後も、初回読込待ちを処理全体のbusyだけで取消不能にしない。isLoadingだけでこれらを一律無効化しない。
- 確認画面の選択変更処理中や「確認して保存」受理後は、再検証読込中も含め、既存のisConfirmationBusyによる取消禁止を維持する。commit前すべてを取消可能にする変更は行わない。現在のbusyとownerを確認してから専用cancel portを呼ぶ。
- commit／Worker確定要求が開始済みの場合も取消を拒否し、UIを閉じず結果を待つ。成功・結果不明・適用失敗を取消扱いにせず、既存の復旧処理へ渡す。
- session一致のassertApplicableと既存expectedGenerationsを併用する。取消時にcoordinatorだけをdiscardしてresolverを放置しない。
- 完了・失敗・進捗の反映もownerを照合する。旧取込の完了で新ファイルの画面を閉じたり、現在画面へ勝手に移動したりしない。

**受入:** 解析／初回読込／操作可能な確認待ちの取消後はcommit=0、旧確認再表示なし、次ファイルの入力保持。確認選択の処理中・保存確認受理後・commit開始後の取消は拒否され、成功結果を正しく表示する。二重クリック、取消と遅着、resolver二重完了、全対象／一部日付の再取込、対象外日付と購入記録の保持を検証する。保存Promise保留中の設定変更・reset・preview・角度・props更新でrequestPendingが解除されず、commitは1回だけであることを確認する。再取込事前確認からの初回読込待ち取消を、影響確認を省略する場合／表示する場合の両経路で接続試験にし、取消後はcommit=0・旧確認なし・次のファイル保持を満たす。

| 段階（初回・再取込共通）                     | 取消                             | 編集・設定・preview／二重送信                      |
| -------------------------------------------- | -------------------------------- | -------------------------------------------------- |
| 解析待ち・preview作成中                      | 可。該当parserを失効             | 既存の解析入力変更は可。旧previewだけ失効          |
| 保存要求受理後のキュー・初回durable read待ち | 可。専用cancel成功時だけ終了     | 不可。保存owner／busyを保持                        |
| 操作可能な影響確認                           | 可                               | 元画面の設定等は不可。確認内の選択は既存規則に従う |
| 確認内の選択処理・「確認して保存」後の再検証 | 不可                             | 不可。既存isConfirmationBusyを維持                 |
| commit／Worker確定要求開始後                 | 不可。結果を待つ                 | 不可                                               |
| 結果不明・確定後適用失敗                     | 取消成功にしない。再読込／復旧へ | 再送不可。3.3の停止契約に従う                      |

## 5. 実装順と変更の衝突回避

同じファイルの変更は直列に行う。並行するのは調査、独立した純粋helper、異なるファイルのテスト準備までとする。

| 段階 | 作業                                                                              | 依存と結合点                                                                                                                    |
| ---- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| A    | 修正前の再現を正規テストへ移し、3節の型とテストfixtureを確定                      | 全12件の失敗を先に固定。既存の正常ケースも同時に保持                                                                            |
| B1   | OP05のmodal接続・安定した確認host・保存失敗focusの調停                            | 後続の地図破棄・保存・取込確認が使うキーボード境界を先に固定                                                                    |
| B2   | OP03の結果不明／状態適用失敗の停止・入力保持・ホール表示用結果、OP01の編集session | Worker／既存save系／coordinator／snapshotへ同じ停止理由を同期伝搬する。同じApp／MapEditor／パネルを直列化し、破棄して移動を維持 |
| B3   | OP02の元＋先一括同期と連続同期                                                    | OP03／OP01の契約・固定sessionの表示IDを使う。単独の元保存→同期へ分岐させない                                                    |
| C0   | OP04のdrag session・実配置検証・局所ガイドと専用性能fixture                       | OP01のscope定義後に実装。表示不能境界は拒否、末尾合流・候補列整列を維持し、7.4の測定を準備                                      |
| C1   | OP06、OP10、OP08                                                                  | 各状態・読込・交換の局所修正。共有ファイルを同時編集しない                                                                      |
| C2   | OP09                                                                              | 正常next・再開初期同期のテスト固定後に、共通末尾処理とreadiness guardを導入                                                     |
| D1   | OP07、OP11                                                                        | 同じApp接続・overlay層の変更と結合確認を直列化。候補ownerと更新operationは別管理                                                |
| D2   | OP12                                                                              | 解析失効と保存busyを分離し、初回・再取込へ同じ取消可否を接続。OP05／01と結合                                                    |
| E    | 全機能回帰、保存I/O確認、必要な性能回帰、文書整合確認                             | 各OPの合格結果をそろえ、12件の未完了項目がないことを確認                                                                        |

### 5.1 特に避ける衝突

- OP01の画面移動とOP03の保存完了を競争させない。保存開始後は対象sessionを固定し、完了前に別対象へ付け替えない。
- OP02／03は同じHallWriteResultと固定sessionの表示用IDを使う。片方だけPromise<void>を成功扱いしたり、raw IDのbaselineを返したりしない。結果不明とCommittedStateApplyErrorの共通停止を直接save系・OP07／12の再送禁止にも接続し、未保存が確定した失敗まで一律停止しない。
- OP05のfocus復帰、Appの保存失敗focus、OP12の旧確認削除は同時に確認する。古い確認のcleanupや遅れて届く失敗が、次の確認や取込入力からfocusを奪わない。
- OP06の予定数量唯一化を、既存の数量意図guard・限数計算の変更へ広げない。
- OP07の復元候補ownerをOP11の更新operationや地図取込へ共用しない。
- OP08／09は共通の訪問識別・実行所属を使い、画面ごとに別の同一スペース判定を作らない。OP09の共通末尾処理は再開初期同期前に呼ばず、useResumeFlowの複数renderにわたる同期を空フェーズと誤認しない。
- OP04の実行列dropではhoverからの既存先頭補正と新しいafter指定を二重適用しない。ON／OFFの実際の表示規則と実配置を照合し、実現不能な位置を許可するために表示整列やホール・優先度を変更しない。OP08の交換や非drag移動へ新しい境界指定を流用せず、候補列のselector・番号sort・優先度を分けない表示グループの契約も維持する。

## 6. 検証計画

### 6.1 必須の検証層

| 層                     | 確認内容                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| unit                   | 交換のID集合・順序、空phaseの有限遷移、draftの予定数量、ownerの成功／失敗／取消遷移                                                        |
| component／integration | 実controller・実commandを接続し、画面移動と保存、props更新とdraft保持、再確認、focusの交代を検証                                           |
| Worker／IndexedDB      | ホール原子性、確定的失敗／応答喪失／適用失敗、停止理由の同期伝搬、retry・flush・自動保存の追加書込0、入力と対象外データ保持、取消後の書込0 |
| Chromiumの実アプリ     | 列間native／touchの実配置・局所描画・7.4の応答、数量→限数、復元の遅着、交換、初期同期を含む空phase、CSV・URL失敗、再読込後の保存値         |
| 既存回帰               | 通常の購入・数量・メモ、保護・優先度、日付統合、シート更新確認、JSON／XLSX往復、訪問履歴、仮想化・Canvas保持                               |

UIだけ直ったように見えるcallback回数の試験では完了扱いにしない。必要なケースで実DB、JSON出力、再読込後の表示を合わせて確認する。失敗注入は専用context／Workerに限定し、後続試験へprototype変更を残さない。待機はPromiseの明示解放を用い、長い固定sleepへ依存しない。

### 6.2 主な既存テストの接続先

- OP01〜03: [useMapEditorCommands.integration.test](../src/app/commands/useMapEditorCommands.integration.test.tsx)、[useMapEditorCommands.test](../src/app/commands/useMapEditorCommands.test.tsx)、[useMapVisitListCommands.test](../src/app/commands/useMapVisitListCommands.test.tsx)、[cross-feature-consistency.spec](../tests/browser/cross-feature-consistency.spec.ts)。訪問リストの破棄成功で移動・破棄失敗で留まる既存期待値を維持し、表示用IDでの連続同期を追加する。結果不明とCommittedStateApplyErrorはworkerPersistenceCommandAdapter／persistenceWorkerServer／applicationMutationCoordinator／useApplicationSnapshotに加え、[useIndexedDbPersistence.test](../src/hooks/useIndexedDbPersistence.test.tsx)と既存integration試験群へ接続する。実WorkerのDB確定後停止、および実App相当の停止通知配線で再render前のretry・flush・予約済み自動保存を別途注入する。
- OP04: [ShoppingList.spaceNavigator.integration.test](../src/components/ShoppingList.spaceNavigator.integration.test.tsx)、[ShoppingList.touchDragCleanup.test](../src/components/ShoppingList.touchDragCleanup.test.tsx)、[itemOps.regression.test](../src/features/events/itemOps/itemOps.regression.test.ts)、[retained-viewport.spec](../tests/browser/retained-viewport.spec.ts)、移動domain／renderer試験。既存のcontextなしの先頭補正試験を残し、明示before／after、50％境界、OFFの表示不能境界拒否、複数末尾合流、ガイドと保存・再読込の一致を追加する。[appListViewSelectors.test](../src/app/selectors/appListViewSelectors.test.ts)と既存番号ソートcommand試験を接続し、OP04の候補列表をnative／touch移動、実DB保存、実アプリ再読込まで確認する。候補列の表示規則を変えたり、移動後に番号ソートを再実行したりして試験を通さない。
- OP05: [FocusMode.spaceNavigator.integration.test](../src/components/FocusMode.spaceNavigator.integration.test.tsx)、[priority-dialog-interaction.spec](../tests/browser/priority-dialog-interaction.spec.ts)、[a11y-flows.spec](../tests/browser/a11y-flows.spec.ts)。キーボードはuserEvent等でTab／Enterまで実行し、実App失敗effectとの接続で遅着失敗・保留focusも検証する。
- OP06: [ItemEditDialog.accessibility.test](../src/components/ItemEditDialog.accessibility.test.tsx)、[QuantityDataFields.integration.test](../src/components/QuantityDataFields.integration.test.tsx)。
- OP07: [useEventTransferCommands.test](../src/app/commands/useEventTransferCommands.test.tsx)、[BackupRestoreDialog.test](../src/components/BackupRestoreDialog.test.tsx)、XLSX／JSONの実ブラウザ試験。
- OP08: [VisitListPanel.touchCancel.test](../src/components/VisitListPanel.touchCancel.test.tsx)、[useMapVisitListCommands.test](../src/app/commands/useMapVisitListCommands.test.tsx)、訪問mutation／履歴試験。
- OP09: [FocusMode.integration.test](../src/components/FocusMode.integration.test.tsx)、[FocusMode.ticket05.test](../src/components/FocusMode.ticket05.test.tsx)、[FocusMode.spaceNavigator.integration.test](../src/components/FocusMode.spaceNavigator.integration.test.tsx)。useResumeFlowの初期同期前／遷移中と手動nextの接続も含める。
- OP10: [ImportScreen.sheetImport.integration.test](../src/components/ImportScreen.sheetImport.integration.test.tsx)、[ImportScreen.paste.test](../src/components/ImportScreen.paste.test.tsx)。
- OP11: [useEventUpdateCommands.modal.integration.test](../src/app/commands/useEventUpdateCommands.modal.integration.test.tsx)、[eventUpdateOperation.test](../src/app/commands/eventUpdateOperation.test.ts)、[sheet-import-optional-url.spec](../tests/browser/sheet-import-optional-url.spec.ts)。
- OP12: [useMapImportCommands.test](../src/app/commands/useMapImportCommands.test.tsx)、[MapImportDialog.previewRace.test](../src/components/map/MapImportDialog.previewRace.test.tsx)、[MapReimportConfirmationDialog.test](../src/components/map/MapReimportConfirmationDialog.test.tsx)、[applicationMutationCoordinator.test](../src/app/commands/applicationMutationCoordinator.test.ts)。両画面の段階別取消と、設定／reset／previewが保存busyを解除しない接続を含める。

新しい純粋helper／hookの試験や、`tests/browser/user-operation-consistency.spec.ts` 等の小さな専用機能specを必要に応じて追加する。製品動作を実行せず実装構造だけをなぞるテストは作らない。新規Vitest試験は既存のunit／integration／worker所属を確認する。

### 6.3 実装時の確認コマンド

PowerShellの各呼出し冒頭でUTF-8 wrapperを適用する。以下は実装後の確認用であり、本計画作成でアプリ試験や性能測定を実施したという意味ではない。

```powershell
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$OutputEncoding = [Text.UTF8Encoding]::new($false)
chcp 65001 > $null

npm run test:encoding
npm run typecheck
npm run verify:architecture
npm run verify:test-project-membership
npx vitest run --reporter=dot --maxWorkers=2
npm run test:api
npm run build:app
```

機能ブラウザ試験は対象specを明示して実行する。`npm run test:browser` は性能試験も含むため、性能測定を行わない確認では使用しない。

```powershell
npx playwright test tests/browser/cross-feature-consistency.spec.ts tests/browser/priority-dialog-interaction.spec.ts tests/browser/priority-cell-popup-edit.spec.ts tests/browser/sheet-import-optional-url.spec.ts tests/browser/retained-viewport.spec.ts tests/browser/shopping-item-rendering.spec.ts tests/browser/a11y-flows.spec.ts --workers=2
```

追加した専用機能specも列挙して実行する。lint／formatは変更対象と管理対象を検査し、既存の`.tmp-*`複製コードを拾った失敗を製品コードの失敗と混同しない。そのために既存の一時フォルダーを削除したり、ルールを緩めたりしない。

## 7. 操作を鈍重にしないための条件

今回の計画作成と再確認では性能測定を行わない。以下は実装時に維持する設計制約と検証基準である。

### 7.1 処理を増やせる入口

- session／ownerの作成・照合は編集開始、選択、drop、取込、取消、確定の入口へ限定する。
- 共通停止理由の通常保存経路での参照は定数時間のflag／ref照合に限り、全品目走査・snapshot複製・追加保存・新しい保存キューを追加しない。候補列の案内は既存の番号ソートstateを参照し、移動・保存・再読込に保存配列の再ソートや順序保存を増やさない。
- drag moveごとの状態はrefと既存のCanvas／DOM更新を使い、カード全件のReact再描画を発生させない。ガイドを全グループ共通のrenderDependenciesから分離し、局所overlay／購読で更新する。既存のhit-test／scroll処理を再利用する。
- OP04の50％判定は対象グループの境界情報と既存の訪問index・row layoutを再利用する。pointer移動のたびに全カードのDOM走査、全件の寸法測定、全snapshot複製を行わない。必要な領域計測は対象変更・scroll・resize・折りたたみ等で更新し、ガイドのReact状態等は解決結果が変わった場合だけ局所的に更新し、scrollによる線の画面位置の追従は既存のDOM／レイアウト処理で維持する。共有依存に残したまま更新回数だけを減らして完了としない。既存のdrag中Full fallbackとRetainedViewportの保持高さを利用し、今回の補正のために新しい恒常的な全件mountや保存I/Oを追加しない。
- focus探索は開閉、Tab、必要な確認交代時に限定し、毎renderでdocument全体を走査しない。
- ホールのclone・関連設定の組立ては明示的な保存／同期要求時だけに行う。通常の購入・数量・メモでは実行しない。
- phase集合の追加計算は再開初期同期の完了後、phase末尾／空phase回復時だけに行う。同期guardのために毎renderの全件走査を追加しない。
- JSON／CSVの読取owner照合は重いparseの前に行い、破棄すべき旧結果に処理時間を使わない。
- URL draftは送信時に更新し、通常のキー入力や買い物操作に親state更新・永続化を追加しない。

### 7.2 保存I/Oと描画の回帰条件

- 通常の単品購入・予定数量・メモの物理書込回数、対象store、Worker往復、保存待ちの扱いを修正前後で比較する。診断イベント数と物理commit回数を混同しない。
- OP02の一括同期は一回の原子的保存とし、元＋同期先ごとの連続commitにしない。OP12の取消成功後はその要求の書込を0にする。
- 通常操作に全snapshot読取・全地図複製・新しい同期保存を追加しない。既存の必要なsnapshot処理を「今回新設」と混同せず、差分として評価する。
- Full／Virtual／RetainedViewportの既存選択とoffscreen編集保持、地図Canvasの保持を維持する。恒常的な全件mountやCanvas全体のkey変更で機能テストを通さない。既存のdrag中Full fallbackと終了後の復帰は維持する。

### 7.3 実装後の性能基準

[AGENTS.md](../AGENTS.md)の利用者指定を維持する。150／500品目の全16条件・各6操作について、各操作20サンプル以上、中央値55.0ms以下、95%点100ms以下を通過条件とする。保存完了時間は操作反応から分ける。

性能検証を実施する段階では、同じ製品ビルド条件・fixture・ブラウザ・1ワーカーで修正前後を比較し、他の重い試験と並列に測らない。既存の1,500品目ケースも削除・閾値緩和しない。過去の50ms基準の記録・当初の合否は変更せず、今回の基準による結果を別記録に残す。

新しいdeep clone・全件走査・追加保存が入っていないことをコード／I/O試験で先に確認する。測定を省略した段階を「性能通過」と記録しない。

### 7.4 ドラッグ中の直接測定と描画の受入条件

[responsive-performance.spec](../tests/browser/responsive-performance.spec.ts)の既存6操作にはShoppingListのドラッグが含まれない。既存の全16条件・6操作は維持し、別の専用測定を追加する。訪問リストパネルの並べ替え試験で代用しない。

- **測定条件:** 150／500品目 × native／touch × スペース別ON／OFFを必須とし、ホール・優先度の異なるfixtureを含める。各構成で境界切替、複数既存訪問への合流、新規挿入と合流の混在、画面外合流先、自動scrollを測る。受付不可となる境界でもガイド消去・受付不可表示の反応を確認する。
- **時間:** 各条件・操作区分20サンプル以上。入力イベント受理から、正しいガイド／受付表示、またはdrop結果が描画されるまでを既存試験と同じrequestAnimationFrame＋後続taskで測り、中央値55.0ms以下・95%点100ms以下を必須とする。drop後の反応と保存完了は分離し、pointer移動中の物理書込は0とする。
- **開始／終了:** drag開始時の既存Full fallbackと終了後の復帰を、安定後のガイド更新とは別区分で記録する。開始・終了は修正前後の同条件比較で性能回帰を確認し、定常時のガイド／drop反応へ混ぜない。mount数・実際に有効なrendererを併記し、未測定の既存fallback自体へ新たな時間閾値を課すためにrendererを再設計しない。通常時にVirtualが選ばれていても、drag中Fullで動く期間をVirtualでの測定通過とは記録しない。
- **局所性:** fallback安定後、同じ境界内のpointer移動と、入力データ／viewportが変わらないガイドだけの境界切替では、無関係なカード／グループのReact再描画回数を0とする。ガイドの旧・新対象と複数合流先の専用表示だけを更新可能対象とし、集計カウンタだけで局所性を判定しない。テスト時だけ有効なgroup／item key別カウンタまたはProfilerで観測し、通常ビルドへ常時診断を追加しない。
- **自動scroll:** 正しい境界・複数合流先への追従を時間基準とともに確認する。既存のviewport進入／退出・必要なmount処理を区別し、既にmount済みの無関係なカード／グループがガイドstateの変更によって再描画されないことを確認する。Full fallback開始と終了時のmountは定常時の0回判定へ混ぜない。
- **記録:** 製品ビルド条件、fixture、ブラウザ、入力方法、実renderer、warmup、各操作の生サンプル・中央値・95%点・描画回数を保存する。7.3と同じ1ワーカー・重い試験との非並列条件で測る。修正前に成立しない列間移動は未成立と明示し、補助helperの結果を修正前UIの性能値に置き換えない。修正後の全ケースが通るまでOP04の性能は未完了とする。

## 8. 作業手順・レビュー・完了判定

### 8.1 文字コードと作業ツリー

- 着手前にgit statusを確認する。今回の計画改訂開始時は追跡ファイルの差分なし、対象計画とartifactsが未追跡。利用者の明示承認により既存の未追跡ファイルを保持し、指定の計画だけを改訂する。後続の製品実装は既存成果物を保全したクリーンな独立worktree等で行い、利用者の作業を勝手にstash・削除しない。
- 修正内容を1〜3行で宣言し、対象ファイルのencoding候補、BOM、CRLF／LFを確認する。既存ファイルのencoding／BOM／改行を維持する。
- ファイル操作はPowerShellで行い、明示的なUTF-8書込みを使う。リダイレクトで保存しない。
- 保存後に再読込し、日本語代表行、U+FFFD、不自然な疑問符増加、BOM、改行だけの大量差分を確認する。異常時は停止して報告する。
- 新規MarkdownはUTF-8 BOMなし・LFとする。この文書以外の既存計画・実績・READMEは、この計画作成では変更しない。

### 8.2 各段階のレビュー

1. 修正前の再現、採用仕様、変更API、対象外の正常動作を対応付ける。
2. 小さな実装単位で関連テストを通し、同じファイルを使う次の修正へ渡す。
3. 保存成功だけでなく、取消、保存失敗、競合後の再確認、遅着応答、再試行、対象消失を確認する。
4. 最新snapshotからの再計算・一度だけの状態適用・入力保持・対象外データ不変更をレビューする。
5. 結合後に全OPの機能回帰と必要な品質検査を行う。新しい変更・失敗・懸念がない限り同じ全体試験を無目的に繰り返さない。
6. 実装結果は別の結果文書へ記録し、テスト環境、対象commit、成功／未実施、性能測定の有無を区別する。

### 8.3 完了条件

- [ ] OP01〜OP12の再現テストがすべて修正後の期待動作を満たす。
- [ ] 2節の確定仕様を、適用対象に従って簡易／詳細・native／touch・画面別で一貫して実装した。OP04は上下50％の要求を実表示制約まで解決し、不能境界を拒否し、ガイド一致・既存末尾合流を維持した。候補列は未選択／昇順／降順ごとの案内・移動直後・保存配列・再読込後がOP04の表と一致し、既存ソート操作を維持した。
- [ ] 無関係な購入記録・メモ・保護・優先度・別日付・別イベントを維持した。
- [ ] 保存成功時は保存値と各機能の既存表示規則に従う確定表示・再読込後の結果を確認し、候補列はOP04の状態別期待値と一致した。表示用ホールIDでの連続同期でも巡回・訪問対応を維持した。未保存が確定した失敗・確認取消では保存値を変更せずdraftを保持する。確定後の失敗／結果不明／CommittedStateApplyErrorは再送せず、全書込経路へ同じ停止理由を再render前に伝搬した。retrySave・flushPendingSave・予約済み自動保存・次store・後続キューの追加書込0、requiresReload・要求清掃・受理済み入力保持を確認した。
- [ ] 旧session／旧読込の成功・失敗・cleanupが新しい操作へ影響しない。
- [ ] 保存要求の取消は一度だけ清掃され、commit開始後の成功／結果不明を取消扱いにしない。
- [ ] 正常なシート更新、数量承認、JSON／XLSX復元、訪問履歴、全renderer、集中モードの初期同期を含む再開を回帰確認した。訪問リストの破棄して移動、遅着保存失敗中のmodal focus、両取込画面の設定変更と段階別取消も通過した。
- [ ] 型・architecture・試験所属・文字コード・変更対象のformat／lint・関連試験・製品ビルドを確認した。
- [ ] 実装段階で7.3の全16条件・6操作と7.4の専用ドラッグ測定を行い、応答時間・局所再描画・保存I/Oの基準と制約を満たした。未実施の検証を合格と記録していない。
- [ ] 全12件の結果、残課題の有無、意図した仕様変更、保存形式不変更を結果文書に記録した。
