export type FocusPhase = "normal" | "postponed" | "late";

export interface FocusModeAddItemResult {
  newItemId: string;
  placement?: "positioned" | "merged-into-existing-visit";
  mergedIntoVisitItemIds?: string[];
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
  postponedItemIds: string[];
  lateItemIds: string[];
  isCompleted: boolean;
  lastPurchaseChangeAt?: {
    phase: FocusPhase;
    phaseIndex: number;
    visitKey: string;
  } | null;
}
