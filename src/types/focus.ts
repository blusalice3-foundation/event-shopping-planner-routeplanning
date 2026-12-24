export type FocusPhase = "normal" | "postponed" | "late";
/** 通常フェーズの後にまとめて回るフェーズ。 */
export type DeferredFocusPhase = Exclude<FocusPhase, "normal">;

export interface FocusModeAddItemResult {
  newItemId: string;
  placement?: "positioned" | "merged-into-existing-visit";
  mergedIntoVisitItemIds?: string[];
}

/** 1件の追加の dialog（一覧の「＋」、集中モード、地図の popup）で選べる指定。 */
export interface FocusModeAddItemOptions {
  /**
   * 「実行リストへ入れる」にチェックを付けた。「後回し」「遅参」は、チェックが無くても
   * 実行リストへ入る。
   */
  addToExecuteList?: boolean;
}

/** Legacy string IDs remain accepted while callers migrate to placement metadata. */
export type FocusModeAddItemReturn = string | FocusModeAddItemResult | void;

export type FocusMapCenteringMode = "prevToCurrent" | "currentOnly";

export interface FocusMapViewportSnapshot {
  offsetX: number;
  offsetY: number;
  zoomLevel: number;
  rotationAngle: number;
}

export interface FocusMapViewportRestoreRequest {
  snapshot: FocusMapViewportSnapshot;
  revision: number;
}

export interface FocusModeSessionState {
  phase: FocusPhase;
  phaseIndex: number;
  /**
   * 記録した時点の phase の訪問先キーの並び。phaseIndex と対で使い、
   * 戻ったときに添字ではなく訪問先で位置を特定する。旧セッション状態には無い。
   */
  phaseVisitKeys?: string[];
  savedPhaseIndices: Record<FocusPhase, number>;
  /** savedPhaseIndices と対になる、フェーズごとの訪問先キーの並び。旧セッション状態には無い。 */
  savedPhaseVisitKeys?: Partial<Record<FocusPhase, string[]>>;
  /**
   * 後回し・遅参のフェーズへ入った時点で決めた、訪問先キーの順（歩く距離が短くなる順）。
   * 並びに無い訪問先は、今の順のまま後ろに付く。順を決めていないフェーズと、
   * 旧セッション状態には無い。
   */
  phaseVisitOrder?: Partial<Record<DeferredFocusPhase, string[]>>;
  postponedItemIds: string[];
  lateItemIds: string[];
  isCompleted: boolean;
  lastPurchaseChangeAt?: {
    phase: FocusPhase;
    phaseIndex: number;
    visitKey: string;
  } | null;
}
