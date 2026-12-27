// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import EventListScreen from "./EventListScreen";

const renderEventListScreen = (eventNames: string[]) =>
  render(
    <EventListScreen
      eventNames={eventNames}
      onSelect={vi.fn()}
      onDelete={vi.fn()}
      onExport={vi.fn()}
      onImportExportFile={vi.fn()}
      onExportBackup={vi.fn()}
      onRestoreBackup={vi.fn()}
    />,
  );

const expectAccessibleActionColors = () => {
  const importButton = screen.getByRole("button", {
    name: /Excel.*取り込み/,
  });
  const exportBackupButton = screen.getByRole("button", {
    name: "JSONバックアップ保存",
  });
  const restoreBackupButton = screen.getByRole("button", {
    name: "JSONバックアップ復元",
  });

  for (const actionButton of [
    importButton,
    exportBackupButton,
    restoreBackupButton,
  ]) {
    expect(actionButton).toHaveClass(
      "focus-visible:outline-hidden",
      "focus-visible:ring-2",
      "focus-visible:ring-offset-2",
      "dark:focus-visible:ring-offset-slate-900",
    );
  }

  expect(importButton).toHaveClass(
    "bg-green-700",
    "hover:bg-green-800",
    "focus-visible:bg-green-800",
    "focus-visible:ring-green-700",
    "dark:focus-visible:ring-green-400",
  );
  expect(importButton).not.toHaveClass("bg-green-600", "hover:bg-green-700");

  expect(exportBackupButton).toHaveClass(
    "bg-blue-600",
    "hover:bg-blue-700",
    "focus-visible:bg-blue-700",
    "focus-visible:ring-blue-700",
    "dark:focus-visible:ring-blue-300",
  );

  expect(restoreBackupButton).toHaveClass(
    "border-blue-500",
    "text-blue-700",
    "hover:bg-blue-50",
    "focus-visible:bg-blue-50",
    "focus-visible:ring-blue-700",
    "dark:text-blue-300",
    "dark:hover:bg-blue-950/40",
    "dark:focus-visible:bg-blue-950/40",
    "dark:focus-visible:ring-blue-300",
  );
};

// 監査 2026-12-27（2回目）の3番：削除できない理由があるイベントは、確認を出さずに、
// 理由をメニューの中に示す。理由が無いイベントは、これまでどおり確認して削除する。
describe("EventListScreen delete", () => {
  const REASON = "「共有中」は共有中のため、削除できません。";
  const setup = (confirmed = true) => {
    const onDelete = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(confirmed);
    render(
      <EventListScreen
        eventNames={["共有中", "ふつう"]}
        onSelect={vi.fn()}
        onDelete={onDelete}
        onExport={vi.fn()}
        deleteBlockedReason={(name) => (name === "共有中" ? REASON : null)}
      />,
    );
    const pressDelete = (index: number) => {
      fireEvent.click(
        screen.getAllByRole("button", { name: "メニュー" })[index],
      );
      fireEvent.click(screen.getByRole("button", { name: "削除" }));
    };
    return { onDelete, confirm, pressDelete };
  };
  afterEach(() => vi.restoreAllMocks());

  it("shows the reason instead of the confirmation, and deletes nothing", () => {
    const { onDelete, confirm, pressDelete } = setup();
    pressDelete(0);
    expect(confirm).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(REASON);
    // メニューは開いたまま（「共有」へ進める）。
    expect(screen.getByRole("dialog", { name: "共有中の操作" })).toBeVisible();
  });

  it("does not carry the reason over to another event's menu", () => {
    const { onDelete, confirm, pressDelete } = setup();
    pressDelete(0);
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    expect(screen.queryByRole("alert")).toBeNull();
    pressDelete(1);
    expect(confirm).toHaveBeenCalledWith(
      "「ふつう」を削除しますか？この操作は元に戻せません。",
    );
    expect(onDelete).toHaveBeenCalledWith("ふつう");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks and deletes as before without a reason, or without the question", () => {
    const { onDelete, confirm, pressDelete } = setup(false);
    pressDelete(1);
    expect(confirm).toHaveBeenCalledOnce();
    expect(onDelete).not.toHaveBeenCalled();
    cleanup();

    const plainDelete = vi.fn();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <EventListScreen
        eventNames={["共有中"]}
        onSelect={vi.fn()}
        onDelete={plainDelete}
        onExport={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "メニュー" }));
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    expect(plainDelete).toHaveBeenCalledWith("共有中");
  });
});

describe("EventListScreen action colors", () => {
  it("空リスト画面のExcel/JSON操作をAA配色と明瞭なフォーカス表示にする", () => {
    renderEventListScreen([]);

    expectAccessibleActionColors();
  });

  it("保存済みリスト画面でも同じAA配色を維持する", () => {
    renderEventListScreen(["夏イベント"]);

    expectAccessibleActionColors();
  });
});
