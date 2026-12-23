import { useCallback, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { PreferencePersistencePort } from "../app/ports/PersistenceCommandPort";

/**
 * 後回し・遅参のフェーズへ入るときに、訪問先を、ホールと優先度をまたいで、
 * 歩く距離が短くなる順に並べるかどうか。初めは ON。OFF のときは、今までの順
 * （ホールの順 → 優先度 → リストの順）のまま。
 */
export const DEFAULT_DEFERRED_PHASE_WALK_ORDER = true;

export const DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY = "deferredPhaseWalkOrder";

/** 設定の画面に出す文（2026-12-23 に、利用者が確かめて確定した。SHR-DEC-232）。 */
export const DEFERRED_PHASE_WALK_ORDER_TEXTS = {
  heading: "回る順",
  label: "後回し・遅参は、ホールと優先度をまたいで近い順に回る",
  description:
    "後回し・遅参をまとめて回るときに、今いる場所から歩く距離が短くなる順に並べます。OFFにすると、ホールの順・優先度の順で並びます。",
} as const;

/** 保存してある値を、hook の外から読む（設定を持たない画面が、同じ値を使うため）。 */
export const readDeferredPhaseWalkOrder = (
  preferences: Pick<PreferencePersistencePort, "loadPreference">,
): boolean => {
  try {
    const value = preferences.loadPreference(
      DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY,
    );
    if (value === "true") return true;
    if (value === "false") return false;
    return DEFAULT_DEFERRED_PHASE_WALK_ORDER;
  } catch {
    return DEFAULT_DEFERRED_PHASE_WALK_ORDER;
  }
};

const writeStoredValue = (
  preferences: PreferencePersistencePort,
  value: boolean,
) => {
  try {
    preferences.savePreference(
      DEFERRED_PHASE_WALK_ORDER_STORAGE_KEY,
      String(value),
    );
  } catch {
    // Ignore storage failures; the in-memory setting still updates.
  }
};

export function useDeferredPhaseWalkOrder(
  preferences: PreferencePersistencePort,
) {
  const [deferredPhaseWalkOrder, setValue] = useState(() =>
    readDeferredPhaseWalkOrder(preferences),
  );

  const setDeferredPhaseWalkOrder = useCallback<
    Dispatch<SetStateAction<boolean>>
  >(
    (nextValue) => {
      setValue((current) => {
        const resolved =
          typeof nextValue === "function" ? nextValue(current) : nextValue;
        writeStoredValue(preferences, resolved);
        return resolved;
      });
    },
    [preferences],
  );

  return {
    deferredPhaseWalkOrder,
    setDeferredPhaseWalkOrder,
  };
}
