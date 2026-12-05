import React from "react";
import { useOptionalSpaceNavigator } from "../SpaceNavigatorContext";
import { NAVIGATOR_STATUS_CLASS_NAMES } from "./SpaceNavigatorLegend";

const ROW_CLASS =
  "flex min-h-14 cursor-pointer items-center justify-between gap-3 border-b border-slate-100 px-4 py-2 dark:border-slate-700";
const CHECKBOX_CLASS =
  "h-6 w-6 flex-none rounded border-slate-300 text-blue-600 focus:ring-blue-500 dark:border-slate-600";

export function SpaceNavigatorSettingsPanel() {
  const navigator = useOptionalSpaceNavigator();
  if (!navigator) return null;
  const { settings, updateSettings } = navigator;

  return (
    <section>
      <h3 className="mb-2 px-1 text-sm font-bold text-slate-700 dark:text-slate-200">
        スペースナビ
      </h3>
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800">
        <label className={ROW_CLASS}>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">
              細い色付きナビ
            </span>
            <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-400">
              画面端をドラッグして訪問先を選べます
            </span>
          </span>
          <input
            type="checkbox"
            checked={settings.railVisible}
            onChange={(event) =>
              updateSettings({ railVisible: event.target.checked })
            }
            className={CHECKBOX_CLASS}
          />
        </label>
        <label className={ROW_CLASS}>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">
              固定フッターのスペース一覧ボタン
            </span>
            <span className="mt-0.5 block text-xs text-slate-600 dark:text-slate-400">
              画面端の操作が難しい端末でも一覧を開けます
            </span>
          </span>
          <input
            type="checkbox"
            checked={settings.footerButtonVisible}
            onChange={(event) =>
              updateSettings({ footerButtonVisible: event.target.checked })
            }
            className={CHECKBOX_CLASS}
          />
        </label>
        <fieldset className="flex min-h-14 items-center justify-between gap-3 border-b border-slate-100 px-4 py-2 dark:border-slate-700">
          <legend className="float-left text-sm font-medium text-slate-800 dark:text-slate-100">
            表示する側
          </legend>
          <div className="flex flex-none gap-2">
            {(["left", "right"] as const).map((side) => (
              <label
                key={side}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 has-[:checked]:border-blue-500 has-[:checked]:bg-blue-50 dark:border-slate-600 dark:text-slate-100 dark:has-[:checked]:bg-blue-900/30"
              >
                <input
                  type="radio"
                  name="spaceNavigatorSide"
                  checked={settings.side === side}
                  onChange={() => updateSettings({ side })}
                  className="h-5 w-5 text-blue-600 focus:ring-blue-500"
                />
                <span>{side === "left" ? "左側" : "右側"}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="px-4 py-3">
          <p className="mb-1.5 text-xs text-slate-600 dark:text-slate-400">
            表示見本
          </p>
          <div className="flex h-4 overflow-hidden rounded border border-slate-300 dark:border-slate-600">
            {Object.values(NAVIGATOR_STATUS_CLASS_NAMES).map((className) => (
              <span key={className} className={`flex-1 ${className}`} />
            ))}
          </div>
          {!settings.railVisible && !settings.footerButtonVisible && (
            <p className="mt-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700 dark:bg-slate-700 dark:text-slate-200">
              両方OFFのため、ナビの表示・操作範囲はすべて取り除かれます。
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
