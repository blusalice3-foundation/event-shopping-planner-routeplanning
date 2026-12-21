import React from "react";
import ChevronDownIcon from "../../../components/icons/ChevronDownIcon";
import ChevronUpIcon from "../../../components/icons/ChevronUpIcon";
import type { EditColumn } from "../editColumnHeaderCollapse";
import type { LayoutMode } from "../types";

export interface EditColumnHeaderNote {
  readonly key: string;
  readonly text: string;
  readonly tone: "filter" | "notice";
}

interface EditColumnHeaderProps {
  readonly column: EditColumn;
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly layoutMode: LayoutMode;
  /** 見出しの名前（「実行リストアイテム」「候補アイテム」）。 */
  readonly title: string;
  /** スマートフォンモードで畳んだときの、短い名前。 */
  readonly shortTitle: string;
  /** 畳んだ行に出す印（絞り込み中の数など）。開いている間は出さない。 */
  readonly collapsedNotes?: readonly EditColumnHeaderNote[];
  /** 見出しの名前の横に並べる操作。開いている間だけ出す。 */
  readonly actions?: React.ReactNode;
  /** 見出しの下の中身（説明、絞り込みのボタンなど）。開いている間だけ出す。 */
  readonly children: React.ReactNode;
}

const FRAME_CLASS: Record<EditColumn, string> = {
  execute:
    "bg-blue-50 dark:bg-blue-900/20 border-2 border-blue-300 dark:border-blue-700",
  candidate:
    "bg-slate-100 dark:bg-slate-800 border-2 border-slate-300 dark:border-slate-700",
};
const TITLE_CLASS: Record<EditColumn, string> = {
  execute: "text-blue-900 dark:text-blue-100",
  candidate: "text-slate-900 dark:text-slate-100",
};
const NOTE_CLASS: Record<EditColumnHeaderNote["tone"], string> = {
  filter: "bg-blue-600 text-white",
  notice:
    "bg-amber-100 text-amber-900 border border-amber-400 dark:bg-amber-800 dark:text-amber-50 dark:border-amber-600",
};

/**
 * 編集モードの列の見出し。一覧の上にいつも表示し、名前のボタンで畳む・開く
 * （docs/edit-mode-column-scroll-plan-20261220.md の ECS-DEC-2〜5）。
 * 畳むと、名前と印と開くボタンだけの1行になる。
 */
const EditColumnHeader: React.FC<EditColumnHeaderProps> = ({
  column,
  collapsed,
  onToggle,
  layoutMode,
  title,
  shortTitle,
  collapsedNotes = [],
  actions,
  children,
}) => {
  const bodyId = `edit-column-header-body-${column}`;
  const smartphone = layoutMode === "smartphone";
  const Chevron = collapsed ? ChevronDownIcon : ChevronUpIcon;
  return (
    <div
      data-edit-column-header={column}
      data-collapsed={collapsed ? "true" : "false"}
      className={`flex-none rounded-lg ${FRAME_CLASS[column]} ${
        collapsed ? "p-1" : "p-3"
      }`}
    >
      {/* 狭い列では、見出しの横に記号のボタンだけを置き、残りの操作は下の行へ送る */}
      <div
        className={`flex items-center justify-between ${
          collapsed ? "" : "mb-2"
        } ${smartphone ? "flex-wrap gap-1" : "gap-2"}`}
      >
        <h2
          className={`min-w-0 flex-1 text-sm font-semibold ${TITLE_CLASS[column]}`}
        >
          <button
            type="button"
            aria-expanded={!collapsed}
            aria-controls={bodyId}
            title={collapsed ? "見出しを開く" : "見出しを畳む"}
            onClick={onToggle}
            data-edit-column-header-toggle={column}
            className={`w-full rounded text-left hover:bg-black/5 dark:hover:bg-white/10 ${
              collapsed
                ? "flex min-h-9 flex-wrap items-center gap-1 px-2 py-1"
                : "block"
            }`}
          >
            {collapsed ? (
              <>
                <span className="min-w-0 flex-1">
                  {smartphone ? shortTitle : title}{" "}
                </span>
                {collapsedNotes.map((note) => (
                  <span
                    key={note.key}
                    data-edit-column-header-note={note.key}
                    className={`flex-none rounded px-1.5 py-0.5 text-[11px] font-medium leading-tight ${NOTE_CLASS[note.tone]}`}
                  >
                    {note.text}
                  </span>
                ))}
                <Chevron aria-hidden="true" className="h-4 w-4 flex-none" />
              </>
            ) : (
              // 開いている間は、記号を名前の文の続きに置く（狭い列で名前の折り返しを増やさない）。
              <>
                {title}
                <Chevron
                  aria-hidden="true"
                  className="ml-1 inline-block h-4 w-4 align-text-bottom"
                />
              </>
            )}
          </button>
        </h2>
        {!collapsed && actions}
      </div>
      <div id={bodyId} hidden={collapsed}>
        {collapsed ? null : children}
      </div>
    </div>
  );
};

export default EditColumnHeader;
