// @vitest-environment jsdom
import { StrictMode, useEffect } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BlockDefinition, CellData, DayMapData } from "../../types/map";
import type { MapEditorSession } from "../../features/map/domain/mapEditorSession";
import type {
  BlockSelectionType,
  EditingBlockData,
} from "../../features/map/domain/blockDefinitionEditing";
import { useAppOverlayController } from "../../app/state/useAppOverlayController";
import BlockDefinitionPanel from "./BlockDefinitionPanel";
const session: MapEditorSession = {
  sessionId: "panel-session",
  eventName: "event",
  eventGeneration: 1,
  day: "day",
  mapKey: "map",
  editorKind: "block-definition",
};
const makeBlock = (name: string): BlockDefinition => ({
  name,
  id: `id-${name}`,
  startRow: 1,
  startCol: 1,
  endRow: 3,
  endCol: 3,
  numberCells: [{ row: 1, col: 2, value: 1 }],
  nameCells: [{ row: 1, col: 1 }],
});
const makeCell = (value: number): CellData => ({
  row: 1,
  col: 2,
  value,
  backgroundColor: null,
  borders: { top: null, right: null, bottom: null, left: null },
});
const mapData: DayMapData = {
  maxRow: 10,
  maxCol: 10,
  cells: [makeCell(1)],
  mergedCells: [],
  blocks: [makeBlock("b"), makeBlock("B")],
};
const corners = [
  { row: 4, col: 4 },
  { row: 4, col: 5 },
  { row: 5, col: 4 },
  { row: 5, col: 5 },
];
type Terminals = {
  confirm: () => void;
  cancel: () => void;
  clear: () => void;
  key: string;
};
function Harness({
  onReady,
  onStart,
  onUpdate,
}: {
  onReady: (value: Terminals) => void;
  onStart: (type: BlockSelectionType, data: EditingBlockData) => void;
  onUpdate: (blocks: BlockDefinition[]) => Promise<boolean>;
}) {
  const controller = useAppOverlayController();
  const { readModel, commands } = controller;
  const selection = readModel.cellSelectionMode;
  useEffect(() => {
    if (!selection) return;
    const finish = (type: BlockSelectionType | "cancelled") =>
      commands.mapEditor.finishCellSelection(
        {
          session,
          type,
          cells: type === "cancelled" ? [] : corners,
          editingData: selection.editingBlockData,
          selectionRequestKey: selection.selectionRequestKey,
        },
        selection.selectionRequestKey,
      );
    onReady({
      confirm: () => finish(selection.type),
      cancel: () => finish("cancelled"),
      clear: () =>
        commands.mapEditor.clearPendingCellSelection(
          selection.selectionRequestKey,
        ),
      key: selection.selectionRequestKey,
    });
  }, [selection, commands.mapEditor, onReady]);
  return (
    <>
      <button
        onClick={() => commands.mapEditor.openBlockDefinition(null, session)}
      >
        open
      </button>
      {readModel.blockDefinitionMode && (
        <BlockDefinitionPanel
          isOpen
          session={session}
          mapData={mapData}
          onClose={() => commands.mapEditor.close()}
          onUpdateBlocks={onUpdate}
          pendingCellSelection={readModel.pendingCellSelection}
          onClearPendingCellSelection={
            commands.mapEditor.clearPendingCellSelection
          }
          onStartCellSelection={(type, data) => {
            onStart(type, data);
            commands.mapEditor.startCellSelection({
              session,
              type,
              clickedCells: [],
              editingBlockData: data,
              selectionRequestKey: data.selectionRequestKey,
            });
          }}
        />
      )}
      {selection && <div role="status">selecting</div>}
    </>
  );
}
// 一覧のタイルを選び、「編集」で編集画面を開く。
function selectBlock(name: string) {
  fireEvent.click(
    screen.getByRole("button", {
      name: new RegExp(`^${name}( \\[.+\\])? \\d+セル`),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "編集" }));
}
function reverseOrder() {
  fireEvent.click(screen.getByRole("button", { name: "その他の操作" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "降順に並べる" }));
}
function changeName(value: string) {
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });
}
const typeButtons: Record<BlockSelectionType, string> = {
  corner: "マップ上で4つの角をクリックして選択",
  multiCorner: "マップ上で4つの角をクリックして範囲を追加",
  rangeStart: "+ 範囲追加",
  individual: "+ 個別追加",
};
afterEach(() => vi.restoreAllMocks());
describe("BlockDefinitionPanel atomic editing", () => {
  it("retains the exact target while sorting and cancels incomplete same-name replacement without deleting", () => {
    const onUpdate = vi.fn();
    const onStart = vi.fn();
    const view = render(
      <BlockDefinitionPanel
        isOpen
        session={session}
        mapData={mapData}
        onClose={vi.fn()}
        onUpdateBlocks={onUpdate}
        onStartCellSelection={onStart}
      />,
    );
    reverseOrder();
    selectBlock("b");
    changeName("b監査");
    fireEvent.click(screen.getByRole("button", { name: "確定" }));
    fireEvent.click(screen.getByRole("button", { name: "+ 新規" }));
    changeName("B");
    fireEvent.click(screen.getByRole("button", { name: "確定" }));
    expect(screen.getAllByTestId("map-prompt-notice")).toHaveLength(1);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("B");
    fireEvent.click(view.getByRole("button", { name: "一覧へ戻る" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onUpdate).toHaveBeenCalledOnce();
    expect(
      onUpdate.mock.calls[0][0].map((b: BlockDefinition) => b.name),
    ).toEqual(["b監査", "B"]);
    expect(onUpdate.mock.calls[0][0][1]).toBe(mapData.blocks[1]);
    expect(onStart).not.toHaveBeenCalled();
  });
  // 保存は、アプリの確認（所属・配置の変更の確認など）で取り消されることがある。取り消された
  // ときにパネルを閉じると、編集した内容が、知らせも無く消える（調査報告書 2026-12-25 の 12番）。
  it("stays open with the edited blocks when the save was cancelled, and closes once it is saved", async () => {
    const onClose = vi.fn();
    const onUpdate = vi
      .fn<(blocks: BlockDefinition[]) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    render(
      <BlockDefinitionPanel
        isOpen
        session={session}
        mapData={mapData}
        onClose={onClose}
        onUpdateBlocks={onUpdate}
        onStartCellSelection={vi.fn()}
      />,
    );
    selectBlock("b");
    changeName("b監査");
    fireEvent.click(screen.getByRole("button", { name: "確定" }));

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await act(async () => {});
    expect(onUpdate).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    // 編集した内容は、パネルに残っている。もう一度「保存」を押せる。
    expect(
      screen.getByRole("button", { name: /^b監査( \[.+\])? \d+セル/ }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await act(async () => {});
    expect(onUpdate).toHaveBeenCalledTimes(2);
    expect(
      onUpdate.mock.calls[1][0].map((b: BlockDefinition) => b.name),
    ).toEqual(["b監査", "B"]);
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("sends one save while the answer of the first is pending", async () => {
    let settle: (saved: boolean) => void = () => {};
    const onClose = vi.fn();
    const onUpdate = vi.fn(
      () => new Promise<boolean>((resolve) => (settle = resolve)),
    );
    render(
      <BlockDefinitionPanel
        isOpen
        session={session}
        mapData={mapData}
        onClose={onClose}
        onUpdateBlocks={onUpdate}
        onStartCellSelection={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onUpdate).toHaveBeenCalledOnce();
    await act(async () => settle(true));
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("keeps a valid replacement on cancellation, supports retry and applies it once under StrictMode", async () => {
    const onReady = vi.fn<(value: Terminals) => void>(),
      onStart =
        vi.fn<(type: BlockSelectionType, data: EditingBlockData) => void>(),
      onUpdate = vi.fn();
    // アプリ内の確認ダイアログで答える。
    const answer = async (name: string) => {
      fireEvent.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", {
          name,
        }),
      );
      await act(async () => {});
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    };
    render(
      <StrictMode>
        <Harness onReady={onReady} onStart={onStart} onUpdate={onUpdate} />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole("button", { name: "open" }));
    fireEvent.click(screen.getByRole("button", { name: "+ 新規" }));
    changeName("b");
    fireEvent.click(screen.getByRole("button", { name: typeButtons.corner }));
    act(() => onReady.mock.lastCall![0].confirm());
    fireEvent.click(screen.getByRole("button", { name: "確定" }));
    // 確認中にもう一度押しても、確認は1つだけ。
    fireEvent.click(screen.getByRole("button", { name: "確定" }));
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    await answer("キャンセル");
    expect(screen.getByRole("textbox")).toHaveValue("b");
    expect(onUpdate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "確定" }));
    await answer("置き換える");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onUpdate).toHaveBeenCalledOnce();
    expect(
      onUpdate.mock.calls[0][0].map((b: BlockDefinition) => b.name),
    ).toEqual(["B", "b"]);
    expect(onUpdate.mock.calls[0][0][0]).toBe(mapData.blocks[1]);
    expect(onUpdate.mock.calls[0][0][1]).not.toHaveProperty("id");
    expect(mapData.blocks[0].id).toBe("id-b");
  });
});
describe("connected block panel and overlay under StrictMode", () => {
  for (const type of [
    "corner",
    "multiCorner",
    "rangeStart",
    "individual",
  ] as const)
    for (const first of ["confirm", "cancel"] as const) {
      it(`${type}: ${first} consumes one result, survives remount and ignores old terminals around K2`, () => {
        const onReady = vi.fn<(value: Terminals) => void>(),
          onStart =
            vi.fn<(type: BlockSelectionType, data: EditingBlockData) => void>(),
          onUpdate = vi.fn();
        render(
          <StrictMode>
            <Harness onReady={onReady} onStart={onStart} onUpdate={onUpdate} />
          </StrictMode>,
        );
        fireEvent.click(screen.getByRole("button", { name: "open" }));
        selectBlock("B");
        changeName("B変更");
        fireEvent.click(screen.getByRole("button", { name: "確定" }));
        reverseOrder();
        selectBlock("b");
        changeName("b監査");
        if (type !== "corner")
          fireEvent.click(
            screen.getByRole("button", {
              name: type === "multiCorner" ? "複数範囲" : "壁",
            }),
          );
        fireEvent.click(
          screen.getByRole("button", { name: typeButtons[type] }),
        );
        const k1 = onReady.mock.lastCall![0];
        act(() => {
          k1[first]();
          k1.confirm();
          k1.cancel();
        });
        expect(screen.getByRole("textbox")).toHaveValue("b監査");
        expect(
          onStart.mock.calls[0][1].currentBlocks.map((b) => b.name),
        ).toEqual(["b", "B変更"]);
        expect(onUpdate).not.toHaveBeenCalled();
        if (type === "multiCorner")
          expect(screen.queryAllByText(/^範囲1:/)).toHaveLength(
            first === "confirm" ? 1 : 0,
          );
        else if (type !== "corner")
          expect(
            screen.queryAllByText(
              type === "individual" ? "個別4セル" : "範囲(4,4)-(4,5)",
            ),
          ).toHaveLength(first === "confirm" ? 1 : 0);
        changeName("b監査追記");
        fireEvent.click(
          screen.getByRole("button", { name: typeButtons[type] }),
        );
        const k2 = onReady.mock.lastCall![0];
        expect(k2.key).not.toBe(k1.key);
        expect(onStart.mock.calls[1][1].editId).toBe(
          onStart.mock.calls[0][1].reservedResumeEditId,
        );
        expect(onStart.mock.calls[1][1].nextSequence).toBeGreaterThan(
          onStart.mock.calls[0][1].nextSequence,
        );
        act(() => {
          k1.confirm();
          k1.cancel();
          k1.clear();
        });
        expect(screen.getByRole("status")).toHaveTextContent("selecting");
        act(() => k2.cancel());
        expect(screen.getByRole("textbox")).toHaveValue("b監査追記");
        act(() => {
          k1.confirm();
          k1.cancel();
          k1.clear();
          k2.confirm();
          k2.cancel();
          k2.clear();
        });
        expect(screen.getByRole("textbox")).toHaveValue("b監査追記");
        expect(onUpdate).not.toHaveBeenCalled();
        // Return to normal to make every cancelled-first case saveable without adding a range.
        fireEvent.click(screen.getByRole("button", { name: "通常" }));
        if (type === "corner") {
          fireEvent.click(screen.getByRole("button", { name: "確定" }));
          fireEvent.click(screen.getByRole("button", { name: "保存" }));
          expect(onUpdate).toHaveBeenCalledOnce();
          expect(
            onUpdate.mock.calls[0][0].map((b: BlockDefinition) => b.name),
          ).toEqual(["b監査追記", "B変更"]);
          expect(onUpdate.mock.calls[0][0][0].id).toBe("id-b");
        }
      });
    }
});
describe("number preview dependencies", () => {
  it.each(["normal", "multi", "wall-range", "wall-individual"])(
    "does not scan cells for name/color inputs in %s, and refreshes new cell values",
    (mode) => {
      const source = makeBlock("b");
      if (mode !== "normal")
        source.cellGroups = [
          mode === "wall-individual"
            ? { type: "individual", cells: [{ row: 1, col: 2 }] }
            : { type: "range", startRow: 1, startCol: 1, endRow: 3, endCol: 3 },
        ];
      source.isWallBlock = mode.startsWith("wall");
      const read = vi.fn(() => 1);
      const cell = makeCell(1);
      Object.defineProperty(cell, "value", { get: read });
      const data = { ...mapData, cells: [cell], blocks: [source] };
      const props = {
        isOpen: true,
        session,
        mapData: data,
        onClose: vi.fn(),
        onUpdateBlocks: vi.fn(),
        onStartCellSelection: vi.fn(),
      };
      const view = render(<BlockDefinitionPanel {...props} />);
      selectBlock("b");
      expect(read).toHaveBeenCalled();
      read.mockClear();
      changeName("b監査");
      changeName("b監査追記");
      fireEvent.click(screen.getByRole("button", { name: "色: #E8F5E9" }));
      expect(read).not.toHaveBeenCalled();
      expect(screen.getByText("検出セル: 1個")).toBeInTheDocument();
      view.rerender(
        <BlockDefinitionPanel
          {...props}
          mapData={{ ...data, cells: [makeCell(9)] }}
        />,
      );
      expect(screen.getByText("9", { selector: "span" })).toBeInTheDocument();
      expect(
        screen.queryByText("1", { selector: "span" }),
      ).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "壁" }));
      expect(screen.getByText("検出セル: 0個")).toBeInTheDocument();
    },
  );
});
