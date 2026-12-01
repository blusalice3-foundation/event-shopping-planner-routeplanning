import { describe, expect, it } from "vitest";
import {
  buildResumeChoiceDialogState,
  resolveResumeChoice,
  resolveSavedVisitIndex,
  type ResumeChoiceDialogState,
  type ResumeVisitGroup,
} from "./resumeChoice";
import type { FocusModeSessionState } from "../../types/focus";

const makeVisit = (
  key: string,
  block = "A",
  number = "01a",
  circle = "",
): ResumeVisitGroup => ({
  key,
  items: [{ block, number, circle }],
});

const emptyVisits = { normal: [], postponed: [], late: [] } as Record<
  "normal" | "postponed" | "late",
  ResumeVisitGroup[]
>;

const threeVisits: Record<"normal" | "postponed" | "late", ResumeVisitGroup[]> =
  {
    normal: [
      makeVisit("2026-01-01-A-01a-none"),
      makeVisit("2026-01-01-A-02a-none"),
    ],
    postponed: [],
    late: [],
  };

const mixedPhaseVisits: Record<
  "normal" | "postponed" | "late",
  ResumeVisitGroup[]
> = {
  normal: [makeVisit("2026-01-01-A-01a-none")],
  postponed: [
    makeVisit("2026-01-01-P-03a-none", "P", "03a", "postponed circle"),
  ],
  late: [],
};

const baseCompletedSnapshot: FocusModeSessionState = {
  phase: "normal",
  phaseIndex: 1,
  savedPhaseIndices: { normal: 1, postponed: 0, late: 0 },
  postponedItemIds: [],
  lateItemIds: [],
  isCompleted: true,
  lastPurchaseChangeAt: null,
};

describe("buildResumeChoiceDialogState", () => {
  it("完了済み + lpc あり → 全選択肢 + wasCompleted=true", () => {
    const snapshot: FocusModeSessionState = {
      ...baseCompletedSnapshot,
      lastPurchaseChangeAt: {
        phase: "normal",
        phaseIndex: 0,
        visitKey: "2026-01-01-A-01a-none",
      },
    };
    const result = buildResumeChoiceDialogState({
      initialResumeState: snapshot,
      visitsByPhase: threeVisits,
      currentPhase: "normal",
    });
    expect(result).not.toBeNull();
    expect(result!.wasCompleted).toBe(true);
    expect(result!.lastChangeEnabled).toBe(true);
    expect(result!.phaseStartEnabled).toBe(true);
    expect(result!.normalStartEnabled).toBe(true);
    expect(result!.pointerPhase).toBe("normal");
    expect(result!.pointerIndex).toBe(1);
  });

  it("完了済み + lpc なし → ダイアログ表示、lastChange disabled、wasCompleted=true", () => {
    const result = buildResumeChoiceDialogState({
      initialResumeState: baseCompletedSnapshot,
      visitsByPhase: threeVisits,
      currentPhase: "normal",
    });
    expect(result).not.toBeNull();
    expect(result!.wasCompleted).toBe(true);
    expect(result!.lastChangeEnabled).toBe(false);
  });

  it("完了済み + allVisits=0 → null", () => {
    const result = buildResumeChoiceDialogState({
      initialResumeState: baseCompletedSnapshot,
      visitsByPhase: emptyVisits,
      currentPhase: "normal",
    });
    expect(result).toBeNull();
  });

  it("未完了 + lpc なし → null", () => {
    const result = buildResumeChoiceDialogState({
      initialResumeState: { ...baseCompletedSnapshot, isCompleted: false },
      visitsByPhase: threeVisits,
      currentPhase: "normal",
    });
    expect(result).toBeNull();
  });

  it("未完了 + lpc あり → 従来ダイアログ、wasCompleted=false", () => {
    const snapshot: FocusModeSessionState = {
      ...baseCompletedSnapshot,
      isCompleted: false,
      lastPurchaseChangeAt: {
        phase: "normal",
        phaseIndex: 0,
        visitKey: "2026-01-01-A-01a-none",
      },
    };
    const result = buildResumeChoiceDialogState({
      initialResumeState: snapshot,
      visitsByPhase: threeVisits,
      currentPhase: "normal",
    });
    expect(result).not.toBeNull();
    expect(result!.wasCompleted).toBe(false);
    expect(result!.lastChangeEnabled).toBe(true);
  });

  it("initialResumeState=null → null", () => {
    const result = buildResumeChoiceDialogState({
      initialResumeState: null,
      visitsByPhase: threeVisits,
      currentPhase: "normal",
    });
    expect(result).toBeNull();
  });

  it("phaseStartPhase はダイアログ生成時点の currentPhase が入る", () => {
    const result = buildResumeChoiceDialogState({
      initialResumeState: baseCompletedSnapshot,
      visitsByPhase: threeVisits,
      currentPhase: "late",
    });
    expect(result!.phaseStartPhase).toBe("late");
  });

  it("lpc の visitKey が現在の並びに存在する → lastChangeEnabled=true", () => {
    const snapshot: FocusModeSessionState = {
      ...baseCompletedSnapshot,
      lastPurchaseChangeAt: {
        phase: "normal",
        phaseIndex: 0,
        visitKey: "2026-01-01-A-01a-none",
      },
    };
    const result = buildResumeChoiceDialogState({
      initialResumeState: snapshot,
      visitsByPhase: threeVisits,
      currentPhase: "normal",
    });
    expect(result!.lastChangeEnabled).toBe(true);
    expect(result!.lastIndex).toBe(0);
  });

  it("lpc の visitKey が現在の並びに見つからない → lastChangeEnabled=false", () => {
    const snapshot: FocusModeSessionState = {
      ...baseCompletedSnapshot,
      lastPurchaseChangeAt: {
        phase: "normal",
        phaseIndex: 0,
        visitKey: "missing-key",
      },
    };
    const result = buildResumeChoiceDialogState({
      initialResumeState: snapshot,
      visitsByPhase: threeVisits,
      currentPhase: "normal",
    });
    expect(result!.lastChangeEnabled).toBe(false);
    expect(result!.lastSpaceLabel).toBe(
      "対象スペースが現在の並びに見つかりません",
    );
  });
  it("lastChange can resume into postponed phase when visitKey still exists", () => {
    const snapshot: FocusModeSessionState = {
      ...baseCompletedSnapshot,
      phase: "postponed",
      phaseIndex: 0,
      lastPurchaseChangeAt: {
        phase: "postponed",
        phaseIndex: 0,
        visitKey: "2026-01-01-P-03a-none",
      },
    };
    const result = buildResumeChoiceDialogState({
      initialResumeState: snapshot,
      visitsByPhase: mixedPhaseVisits,
      currentPhase: "normal",
    });
    expect(result).not.toBeNull();
    expect(result!.lastChangeEnabled).toBe(true);
    expect(result!.lastPhase).toBe("postponed");
    expect(result!.lastIndex).toBe(0);
    expect(result!.lastSpaceLabel).toBe("P-03a postponed circle");
  });

  it("phaseStart is disabled when current phase has no visits", () => {
    const result = buildResumeChoiceDialogState({
      initialResumeState: baseCompletedSnapshot,
      visitsByPhase: mixedPhaseVisits,
      currentPhase: "late",
    });
    expect(result).not.toBeNull();
    expect(result!.phaseStartPhase).toBe("late");
    expect(result!.phaseStartEnabled).toBe(false);
    expect(result!.normalStartEnabled).toBe(true);
  });

  it("negative saved pointer index is clamped to phase start", () => {
    const result = buildResumeChoiceDialogState({
      initialResumeState: { ...baseCompletedSnapshot, phaseIndex: -2 },
      visitsByPhase: threeVisits,
      currentPhase: "normal",
    });
    expect(result).not.toBeNull();
    expect(result!.pointerIndex).toBe(0);
  });
});

describe("離脱時のポインタ位置を訪問先キーで特定する", () => {
  const visits = (...keys: string[]) => keys.map((key) => makeVisit(key));
  const postponedSnapshot = (
    overrides: Partial<FocusModeSessionState> = {},
  ): FocusModeSessionState => ({
    ...baseCompletedSnapshot,
    isCompleted: false,
    phase: "postponed",
    phaseIndex: 2,
    phaseVisitKeys: ["A", "B", "C", "D"],
    lastPurchaseChangeAt: { phase: "postponed", phaseIndex: 1, visitKey: "B" },
    ...overrides,
  });
  const buildPointerIndex = (
    snapshot: FocusModeSessionState,
    phaseVisits: Partial<Record<"normal" | "postponed" | "late", string[]>>,
  ) =>
    buildResumeChoiceDialogState({
      initialResumeState: snapshot,
      visitsByPhase: {
        normal: visits(...(phaseVisits.normal ?? ["N"])),
        postponed: visits(...(phaseVisits.postponed ?? [])),
        late: visits(...(phaseVisits.late ?? [])),
      },
      currentPhase: snapshot.phase,
    })?.pointerIndex;

  it("処理済みの A・B が後回しの対象から外れても、離れた C から再開する", () => {
    expect(
      buildPointerIndex(postponedSnapshot(), { postponed: ["C", "D"] }),
    ).toBe(0);
  });

  it("10件中5件を処理した後でも、離れた6件目から再開する", () => {
    const keys = Array.from({ length: 10 }, (_, index) => `V${index + 1}`);
    expect(
      buildPointerIndex(
        postponedSnapshot({
          phaseIndex: 5,
          phaseVisitKeys: keys,
          lastPurchaseChangeAt: {
            phase: "postponed",
            phaseIndex: 4,
            visitKey: "V5",
          },
        }),
        { postponed: keys.slice(5) },
      ),
    ).toBe(0);
  });

  it("遅参フェーズも同じ規則で再開する", () => {
    expect(
      buildPointerIndex(
        postponedSnapshot({
          phase: "late",
          lastPurchaseChangeAt: { phase: "late", phaseIndex: 1, visitKey: "B" },
        }),
        { late: ["C", "D"] },
      ),
    ).toBe(0);
  });

  it("離れた訪問先自体が対象から外れた場合は、離れたときの順序で次にある訪問先から再開する", () => {
    expect(
      buildPointerIndex(postponedSnapshot(), { postponed: ["A", "D"] }),
    ).toBe(1);
  });

  it("離れた位置以降の訪問先がすべて外れた場合は、現在の並びの末尾にする", () => {
    expect(
      buildPointerIndex(postponedSnapshot(), { postponed: ["A", "B"] }),
    ).toBe(1);
  });

  it("手前に訪問先が増えても、通常フェーズで離れた訪問先から再開する", () => {
    expect(
      buildPointerIndex(
        postponedSnapshot({
          phase: "normal",
          phaseIndex: 1,
          phaseVisitKeys: ["X", "Y", "Z"],
          lastPurchaseChangeAt: {
            phase: "normal",
            phaseIndex: 1,
            visitKey: "Y",
          },
        }),
        { normal: ["W", "X", "Y", "Z"] },
      ),
    ).toBe(2);
  });

  it("訪問先キーの並びが無い旧セッション状態は、これまでどおり添字を使う", () => {
    expect(
      buildPointerIndex(postponedSnapshot({ phaseVisitKeys: undefined }), {
        postponed: ["C", "D"],
      }),
    ).toBe(2);
  });
});

describe("resolveSavedVisitIndex", () => {
  const visits = (...keys: string[]) => keys.map((key) => ({ key }));

  it.each([
    {
      name: "並びが無い場合は添字をそのまま使う",
      savedIndex: 3,
      keys: undefined,
      current: ["A"],
      expected: 3,
    },
    {
      name: "空の並びは添字をそのまま使う",
      savedIndex: 0,
      keys: [],
      current: ["A", "B"],
      expected: 0,
    },
    {
      name: "並びの範囲外の添字はそのまま使う",
      savedIndex: 4,
      keys: ["A", "B"],
      current: ["B"],
      expected: 4,
    },
    {
      name: "負の添字は先頭として扱う",
      savedIndex: -1,
      keys: ["A", "B"],
      current: ["B"],
      expected: 0,
    },
    {
      name: "離れた訪問先の位置を返す",
      savedIndex: 1,
      keys: ["A", "B", "C"],
      current: ["B", "C"],
      expected: 0,
    },
    {
      name: "離れた位置より手前の訪問先は使わない",
      savedIndex: 2,
      keys: ["A", "B", "C"],
      current: ["A"],
      expected: 0,
    },
  ])("$name", ({ savedIndex, keys, current, expected }) => {
    expect(resolveSavedVisitIndex(savedIndex, keys, visits(...current))).toBe(
      expected,
    );
  });
});

describe("resolveResumeChoice", () => {
  const baseDialog: ResumeChoiceDialogState = {
    isOpen: true,
    lastSpaceLabel: "A-01a",
    lastPhase: "normal",
    lastIndex: 0,
    pointerPhase: "late",
    pointerIndex: 2,
    phaseStartPhase: "postponed",
    lastChangeEnabled: true,
    phaseStartEnabled: true,
    normalStartEnabled: true,
    wasCompleted: true,
  };

  it("pointer + wasCompleted=true → isCompleted=true 含む", () => {
    const r = resolveResumeChoice("pointer", baseDialog);
    expect(r).toEqual({ phase: "late", phaseIndex: 2, isCompleted: true });
  });

  it("pointer + wasCompleted=false → isCompleted なし", () => {
    const r = resolveResumeChoice("pointer", {
      ...baseDialog,
      wasCompleted: false,
    });
    expect(r).toEqual({ phase: "late", phaseIndex: 2 });
  });

  it("lastChange + enabled → lastPhase/lastIndex", () => {
    const r = resolveResumeChoice("lastChange", baseDialog);
    expect(r).toEqual({ phase: "normal", phaseIndex: 0 });
  });

  it("lastChange + disabled → 空", () => {
    const r = resolveResumeChoice("lastChange", {
      ...baseDialog,
      lastChangeEnabled: false,
    });
    expect(r).toEqual({});
  });

  it("phaseStart → phaseStartPhase と phaseIndex=0 を返す", () => {
    const r = resolveResumeChoice("phaseStart", baseDialog);
    expect(r).toEqual({ phase: "postponed", phaseIndex: 0 });
  });

  it("phaseStart + disabled → 空", () => {
    const r = resolveResumeChoice("phaseStart", {
      ...baseDialog,
      phaseStartEnabled: false,
    });
    expect(r).toEqual({});
  });

  it("normalStart → phase=normal, phaseIndex=0", () => {
    const r = resolveResumeChoice("normalStart", baseDialog);
    expect(r).toEqual({ phase: "normal", phaseIndex: 0 });
  });

  it("normalStart + disabled → 空", () => {
    const r = resolveResumeChoice("normalStart", {
      ...baseDialog,
      normalStartEnabled: false,
    });
    expect(r).toEqual({});
  });
});
