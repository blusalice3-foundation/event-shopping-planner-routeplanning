import { ownValue, recordEntry } from "../../utils/ownRecord";
import { useCallback, useEffect, useRef, useState } from "react";
import { planDayModeToggle } from "../../features/consistency/domain/dayMode";
import {
  duplicateEventDays,
  planDayMerge,
} from "../../features/consistency/domain/dayMerge";
import type { ApplicationMutationPort } from "../ports/ApplicationMutationPort";
import {
  existingDayKey,
  getDayConsistency,
  resolveDayKey,
  sameDay,
} from "../../features/consistency/domain/context";

import type { ActiveTab } from "../../features/app-shell/types";
import type { ShoppingItem, ViewMode } from "../../types/item";
import type {
  ApplicationDayMutation,
  PersistenceSnapshot,
} from "../ports/PersistenceCommandPort";
import {
  planVisitPanelMutation,
  type VisitPanelRebase,
} from "../../features/consistency/domain/visitPanelMutation";

type ExecuteModeItemsStore = PersistenceSnapshot["executeModeItems"];
type ExecuteModeItemsUpdater = (
  current: ExecuteModeItemsStore,
) => ExecuteModeItemsStore;

export interface MapVisitListStatePort {
  readonly generation?: number;
  readonly activeEventName: string | null;
  readonly activeEventDate: string;
  readonly isMapTab: boolean;
  readonly currentMapTabName: string | null;
  readonly executeModeItems: ExecuteModeItemsStore;
  readonly panelOpen: boolean;
  readonly panelMapTab: string | null;
  readonly hasUnsavedChanges: boolean;
  readonly originalOrder: readonly string[];
  readonly confirmDialogOpen: boolean;
  readonly pendingTabChange: ActiveTab | null;
}

export interface MapVisitListActionPort {
  updateExecuteModeItems(updater: ExecuteModeItemsUpdater): void;
  openPanel(mapTab: string, originalOrder: readonly string[]): void;
  setUnsaved(hasUnsavedChanges: boolean): void;
  requestConfirmClose(pendingTabChange: ActiveTab | null): void;
  closePanel(): void;
  confirmClose(): void;
  discardClose(): void;
}

export interface MapVisitListDayModeChange {
  /** 長押ししたタブ（移動先の日）。 */
  readonly day: ActiveTab;
  /** 移動する前に表示していた日。 */
  readonly previousDay: string;
  /** 保存後のその日のモード。 */
  readonly mode: ViewMode | undefined;
}

export interface MapVisitListNavigationPort {
  navigateToTab(tab: ActiveTab): void;
  /** 長押しによるモードの切替が保存され、タブを移した後に呼ぶ。 */
  afterDayModeChange?(change: MapVisitListDayModeChange): void;
}

export interface MapVisitListCommandPorts extends Pick<
  ApplicationMutationPort,
  "requestMutation"
> {
  readonly readCurrentSnapshot?: () => PersistenceSnapshot;
  readonly state: MapVisitListStatePort;
  readonly actions: MapVisitListActionPort;
  readonly navigation: MapVisitListNavigationPort;
}

export type MapVisitListTransitionResult =
  | "ignored"
  | "confirmation"
  | "navigated"
  | "pending";

export interface MapVisitListCommands {
  readonly historyVersion: number;
  openPanel(mapTab: string): void;
  updateOrder(items: readonly ShoppingItem[]): Promise<void>;
  saveChanges(): Promise<void>;
  discardChanges(): Promise<void>;
  requestClose(): MapVisitListTransitionResult;
  requestTabChange(
    tab: ActiveTab,
    afterTransition?: () => void,
  ): MapVisitListTransitionResult;
  requestDayModeChange(tab: ActiveTab): MapVisitListTransitionResult;
  confirmPendingTransition(): Promise<void>;
  discardPendingTransition(): Promise<void>;
}

interface VisitSession {
  event: string;
  day: string;
  map: string;
  generation: number;
  baseline: string[];
  latest: string[];
}

const savedDayMode = (
  snapshot: PersistenceSnapshot | undefined,
  event: string,
  day: string,
): ViewMode | undefined => {
  const modes = recordEntry(snapshot?.dayModes, event);
  let mode: string | undefined;
  try {
    mode = ownValue(modes, existingDayKey(modes, day) ?? day);
  } catch {
    return undefined;
  }
  return mode === "edit" || mode === "execute" || mode === "focus"
    ? mode
    : undefined;
};
export const useMapVisitListCommands = ({
  state,
  actions,
  navigation,
  requestMutation,
  readCurrentSnapshot,
}: MapVisitListCommandPorts): MapVisitListCommands => {
  const current = useRef(state);
  current.current = state;
  const session = useRef<VisitSession | null>(null);
  const opening = useRef<{
    event: string;
    day: string;
    generation: number;
  } | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const pendingWrites = useRef(0);
  const pendingModeChange = useRef<ActiveTab | null>(null);
  const transitioning = useRef(false);
  const afterTransition = useRef<(() => void) | undefined>(undefined);
  const valid = useCallback(
    (value: VisitSession | null): value is VisitSession =>
      !!value &&
      value.event === current.current.activeEventName &&
      value.generation === (current.current.generation ?? 0),
    [],
  );
  const openPanel = useCallback(
    (map: string) => {
      const value = current.current;
      if (
        !value.activeEventName ||
        !value.activeEventDate ||
        map !== value.currentMapTabName
      )
        return;
      if (opening.current) return;
      const event = value.activeEventName;
      const requestedDay = value.activeEventDate;
      const generation = value.generation ?? 0;
      const target = { event, day: requestedDay, generation };
      const open = (snapshot?: PersistenceSnapshot) => {
        const days =
          recordEntry(snapshot?.executeModeItems, event) ??
          recordEntry(value.executeModeItems, event) ??
          {};
        const day = existingDayKey(days, requestedDay) ?? requestedDay;
        const selectedMap = snapshot
          ? getDayConsistency(
              recordEntry(snapshot.eventConsistency, event),
              day,
            )?.selectedMapKey
          : null;
        const resolvedMap = selectedMap ?? map;
        if (
          current.current.activeEventName !== event ||
          (current.current.generation ?? 0) !== generation ||
          !sameDay(current.current.activeEventDate, requestedDay) ||
          (current.current.currentMapTabName !== map &&
            current.current.currentMapTabName !== resolvedMap)
        )
          return;
        const ids = [...(days[day] ?? [])];
        session.current = {
          event,
          day,
          map: resolvedMap,
          generation,
          baseline: ids,
          latest: ids,
        };
        afterTransition.current = undefined;
        pendingModeChange.current = null;
        actions.openPanel(resolvedMap, ids);
      };
      const snapshot = readCurrentSnapshot?.();
      const duplicates = snapshot
        ? duplicateEventDays(snapshot, event).some((day) =>
            sameDay(day, requestedDay),
          )
        : resolveDayKey(
            recordEntry(value.executeModeItems, event),
            requestedDay,
          ).status === "ambiguous";
      if (!duplicates) {
        open(snapshot);
        return;
      }
      opening.current = target;
      void requestMutation({
        events: [event],
        expectedGenerations: { [event]: generation },
        dayMutation: { kind: "day-merge", eventName: event, day: requestedDay },
        assertApplicable: () => {
          if (
            opening.current !== target ||
            current.current.activeEventName !== event ||
            (current.current.generation ?? 0) !== generation ||
            !sameDay(current.current.activeEventDate, requestedDay)
          )
            throw new Error("訪問リストの操作は終了しています。");
        },
        plan: (snapshot, choices) => {
          if (
            opening.current !== target ||
            current.current.activeEventName !== event ||
            (current.current.generation ?? 0) !== generation ||
            !sameDay(current.current.activeEventDate, requestedDay)
          )
            throw new Error("訪問リストの操作は終了しています。");
          return planDayMerge(
            snapshot,
            event,
            requestedDay,
            undefined,
            choices,
          );
        },
      })
        .then((snapshot) => {
          if (opening.current === target) open(snapshot);
        })
        .catch(() => {
          // The mutation port presents cancellation and persistence errors.
        })
        .finally(() => {
          if (opening.current === target) opening.current = null;
        });
    },
    [actions, readCurrentSnapshot, requestMutation],
  );
  useEffect(() => {
    const pending = opening.current;
    if (
      pending &&
      (state.activeEventName !== pending.event ||
        (state.generation ?? 0) !== pending.generation ||
        !sameDay(state.activeEventDate, pending.day))
    )
      opening.current = null;
    const value = session.current;
    if (!state.panelOpen) {
      session.current = null;
      pendingModeChange.current = null;
      afterTransition.current = undefined;
      return;
    }
    if (value && !valid(value)) {
      session.current = null;
      pendingModeChange.current = null;
      afterTransition.current = undefined;
      actions.closePanel();
      return;
    }
    if (!value) return;
    if (
      (state.activeEventDate !== value.day &&
        existingDayKey({ [value.day]: true }, state.activeEventDate) ===
          undefined) ||
      state.currentMapTabName !== value.map
    ) {
      if (state.hasUnsavedChanges || pendingWrites.current > 0) {
        if (!state.confirmDialogOpen)
          actions.requestConfirmClose(state.activeEventDate);
      } else if (state.currentMapTabName) openPanel(state.currentMapTabName);
    }
  }, [
    state.panelOpen,
    state.activeEventName,
    state.activeEventDate,
    state.currentMapTabName,
    state.generation,
    state.hasUnsavedChanges,
    state.confirmDialogOpen,
    actions,
    openPanel,
    valid,
  ]);
  const applyOrder = useCallback(
    (
      ids: readonly string[],
      dirty: boolean,
      modeDay?: string,
    ): Promise<void> => {
      const value = session.current;
      if (!valid(value)) return Promise.resolve();
      pendingWrites.current += 1;
      let rebase: VisitPanelRebase | undefined;
      const command: Extract<ApplicationDayMutation, { kind: "visits" }> = {
        kind: "visits",
        eventName: value.event,
        day: value.day,
        mapKey: value.map,
        order: [...ids],
        modeDay,
      };
      const task = requestMutation({
        events: [value.event],
        expectedGenerations: { [value.event]: value.generation },
        dayMutation: command,
        assertApplicable: () => {
          if (!valid(value) || session.current !== value)
            throw new Error("訪問リストの操作は終了しています。");
        },
        plan: (snapshot, choices) => {
          if (!valid(value) || session.current !== value)
            throw new Error("訪問リストの操作は終了しています。");
          const plan = planVisitPanelMutation(snapshot, command, choices);
          rebase = plan.rebase;
          return plan;
        },
      }).then((snapshot) => {
        if (!valid(value) || session.current !== value) return;
        const day = existingDayKey(
          recordEntry(snapshot.executeModeItems, value.event),
          value.day,
        );
        value.latest = day
          ? [...recordEntry(snapshot.executeModeItems, value.event)[day]]
          : [];
        const map = day
          ? (getDayConsistency(
              recordEntry(snapshot.eventConsistency, value.event),
              day,
            )?.selectedMapKey ?? value.map)
          : value.map;
        // The worker fast path does not invoke the reviewed UI planner.
        if (!rebase && day && (day !== value.day || map !== value.map))
          rebase = { day, map, baseline: [...value.latest] };
        if (day) value.day = day;
        if (rebase) {
          value.map = rebase.map;
          value.baseline = dirty ? rebase.baseline : [...value.latest];
          setHistoryVersion((version) => version + 1);
        }
        actions.setUnsaved(dirty);
      });
      const settled = task.finally(() => {
        pendingWrites.current -= 1;
        // Awaiters still receive this failure, while a later user action can retry.
        if (writes.current === settled) writes.current = Promise.resolve();
      });
      writes.current = settled;
      return settled;
    },
    [requestMutation, valid, actions],
  );
  const updateOrder = useCallback(
    (items: readonly ShoppingItem[]) =>
      applyOrder(
        items.map((item) => item.id),
        true,
      ),
    [applyOrder],
  );
  const saveChanges = useCallback(
    async (modeDay?: string) => {
      await writes.current;
      const value = session.current;
      if (!valid(value)) return;
      let merged = false;
      const command: Extract<ApplicationDayMutation, { kind: "visits" }> = {
        kind: "visits",
        eventName: value.event,
        day: value.day,
        mapKey: value.map,
        modeDay,
      };
      const currentSnapshot = await requestMutation({
        events: [value.event],
        expectedGenerations: { [value.event]: value.generation },
        dayMutation: command,
        assertApplicable: () => {
          if (!valid(value) || session.current !== value)
            throw new Error("訪問リストの操作は終了しています。");
        },
        plan: (snapshot, choices) => {
          if (!valid(value) || session.current !== value)
            throw new Error("訪問リストの操作は終了しています。");
          const plan = planVisitPanelMutation(snapshot, command, choices);
          merged = !!plan.confirmation;
          return plan;
        },
      });
      if (!valid(value) || session.current !== value) return;
      const currentDay = existingDayKey(
        recordEntry(currentSnapshot.executeModeItems, value.event),
        value.day,
      );
      if (merged || (currentDay && currentDay !== value.day))
        setHistoryVersion((version) => version + 1);
      if (currentSnapshot && currentDay) {
        value.day = currentDay;
        value.map =
          getDayConsistency(
            recordEntry(currentSnapshot.eventConsistency, value.event),
            currentDay,
          )?.selectedMapKey ?? value.map;
        value.latest = [
          ...recordEntry(currentSnapshot.executeModeItems, value.event)[
            currentDay
          ],
        ];
      }
      value.baseline = [...value.latest];
      actions.openPanel(value.map, value.baseline);
      actions.setUnsaved(false);
    },
    [valid, actions, requestMutation],
  );
  const discardChanges = useCallback(async () => {
    await writes.current;
    const value = session.current;
    if (!valid(value)) return;
    await applyOrder(value.baseline, false);
  }, [valid, applyOrder]);
  const requestClose = useCallback((): MapVisitListTransitionResult => {
    if (
      !current.current.panelOpen ||
      current.current.confirmDialogOpen ||
      transitioning.current
    )
      return "ignored";
    if (current.current.hasUnsavedChanges || pendingWrites.current > 0) {
      pendingModeChange.current = null;
      afterTransition.current = undefined;
      actions.requestConfirmClose(null);
      return "confirmation";
    }
    session.current = null;
    actions.closePanel();
    return "navigated";
  }, [actions]);
  const requestTabChange = useCallback(
    (tab: ActiveTab, after?: () => void): MapVisitListTransitionResult => {
      if (current.current.confirmDialogOpen || transitioning.current)
        return "ignored";
      opening.current = null;
      if (
        current.current.panelOpen &&
        (current.current.hasUnsavedChanges || pendingWrites.current > 0)
      ) {
        pendingModeChange.current = null;
        afterTransition.current = after;
        actions.requestConfirmClose(tab);
        return "confirmation";
      }
      session.current = null;
      if (current.current.panelOpen) actions.closePanel();
      navigation.navigateToTab(tab);
      after?.();
      return "navigated";
    },
    [actions, navigation],
  );
  const requestDayModeChange = useCallback(
    (tab: ActiveTab): MapVisitListTransitionResult => {
      const state = current.current;
      if (
        !state.activeEventName ||
        state.confirmDialogOpen ||
        transitioning.current
      )
        return "ignored";
      if (
        state.panelOpen &&
        (state.hasUnsavedChanges || pendingWrites.current > 0)
      ) {
        pendingModeChange.current = tab;
        afterTransition.current = undefined;
        actions.requestConfirmClose(tab);
        return "confirmation";
      }
      opening.current = null;
      const event = state.activeEventName;
      const generation = state.generation ?? 0;
      transitioning.current = true;
      void requestMutation({
        events: [event],
        expectedGenerations: { [event]: generation },
        dayMutation: { kind: "mode", eventName: event, day: tab },
        plan: (snapshot, choices) =>
          planDayModeToggle(snapshot, event, tab, choices),
      })
        .then((snapshot) => {
          if (
            current.current.activeEventName !== event ||
            (current.current.generation ?? 0) !== generation
          )
            return;
          session.current = null;
          if (current.current.panelOpen) actions.closePanel();
          const previousDay = current.current.activeEventDate;
          navigation.navigateToTab(tab);
          navigation.afterDayModeChange?.({
            day: tab,
            previousDay,
            mode: savedDayMode(snapshot, event, tab),
          });
        })
        .catch(() => {
          // The application mutation port presents cancellation or persistence errors.
        })
        .finally(() => {
          transitioning.current = false;
        });
      return "pending";
    },
    [requestMutation, actions, navigation],
  );
  const finishTransition = useCallback(
    async (discard: boolean) => {
      if (
        !current.current.confirmDialogOpen ||
        !valid(session.current) ||
        transitioning.current
      )
        return;
      const value = session.current;
      const tab = current.current.pendingTabChange;
      const callback = afterTransition.current;
      const modeTab = pendingModeChange.current;
      transitioning.current = true;
      try {
        if (modeTab !== null) {
          await writes.current;
          if (!valid(value) || session.current !== value) return;
          if (discard) {
            await applyOrder(value.baseline, false, modeTab);
          } else {
            await saveChanges(modeTab);
          }
        } else if (discard) await discardChanges();
        else await saveChanges();
      } finally {
        transitioning.current = false;
      }
      if (!valid(value) || session.current !== value) return;
      session.current = null;
      pendingModeChange.current = null;
      afterTransition.current = undefined;
      if (discard) actions.discardClose();
      else actions.confirmClose();
      const previousDay = current.current.activeEventDate;
      if (tab !== null) navigation.navigateToTab(tab);
      if (modeTab !== null)
        navigation.afterDayModeChange?.({
          day: modeTab,
          previousDay,
          mode: savedDayMode(readCurrentSnapshot?.(), value.event, modeTab),
        });
      callback?.();
    },
    [
      valid,
      discardChanges,
      saveChanges,
      applyOrder,
      actions,
      navigation,
      readCurrentSnapshot,
    ],
  );
  return {
    historyVersion,
    openPanel,
    updateOrder,
    saveChanges,
    discardChanges,
    requestClose,
    requestTabChange,
    requestDayModeChange,
    confirmPendingTransition: () => finishTransition(false),
    discardPendingTransition: () => finishTransition(true),
  };
};
