import type { ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  createInitialAppOverlayState,
  reduceAppOverlayState,
  selectAppOverlayReadModel,
} from "../../../app/state/appOverlayState";
import AppOverlayLayer from "./AppOverlayLayer";

describe("AppOverlayLayer move plan integration", () => {
  it("shows smartphone selected/effective counts and submits explicit IDs", () => {
    const handleMoveToExecuteColumn = vi.fn();
    const overlay = selectAppOverlayReadModel(
      reduceAppOverlayState(createInitialAppOverlayState(), {
        type: "status/show-smart-insert-toast",
        requestId: "toast-1",
        message: "保存しました",
        tone: "success",
      }),
    );
    const props = {
      overlay,
      overlayCommands: {
        item: {},
        event: {},
        mapEditor: {},
      },
      model: {
        item: {
          items: [
            {
              id: "a",
              circle: "A",
              eventDate: "Day1",
              block: "A",
              number: "01",
              title: "",
              price: null,
              purchaseStatus: "None",
              quantity: 1,
              remarks: "",
            },
          ],
        },
        event: { activeEventName: "Event" },
        mapEditor: {},
        visitList: { layoutMode: "smartphone" },
        imports: {},
        list: {
          mainContentVisible: true,
          currentMode: "edit",
          selectedItemIds: new Set(["a", "b"]),
          showMoveButtons: true,
          hasCandidateSelection: true,
          candidateMovePlan: {
            requested: ["a", "b"],
            effective: ["a", "b", "c"],
            implicit: ["c"],
            excluded: { missing: [], wrongDate: [], notInSourceColumn: [] },
          },
          hasExecuteSelection: false,
          executeMovePlan: {
            requested: [],
            effective: [],
            implicit: [],
            excluded: { missing: [], wrongDate: [], notInSourceColumn: [] },
          },
        },
      },
      actions: {
        item: {},
        event: {},
        mapEditor: {},
        visitList: {},
        imports: {},
        list: {
          handleMoveToExecuteColumn,
          handleRemoveFromExecuteColumn: vi.fn(),
          handleBulkSort: vi.fn(),
          handleClearSelection: vi.fn(),
        },
      },
    } as unknown as ComponentProps<typeof AppOverlayLayer>;

    render(<AppOverlayLayer {...props} />);

    const moveButton = screen.getByRole("button", {
      name: "⇦実行列へ (選択2件（移動3件）)",
    });
    fireEvent.click(moveButton);

    expect(handleMoveToExecuteColumn).toHaveBeenCalledWith(["a", "b"]);
    // 段階3 9-A：候補だけを選択しているときは「選択解除」だけを出す。
    expect(screen.queryByTitle(/^ナンバーで/)).not.toBeInTheDocument();
    expect(screen.getByTitle("選択を解除")).toBeInTheDocument();

    const toast = screen.getByText("保存しました");
    expect(toast).toHaveClass(
      "bg-green-700",
      "animate-attention-outline",
      "attention-outline-green",
    );
    expect(toast).not.toHaveClass("animate-pulse");
  });

  it("shows a notice toast in purple, apart from success and error", () => {
    const plan = {
      requested: [],
      effective: [],
      implicit: [],
      excluded: { missing: [], wrongDate: [], notInSourceColumn: [] },
    };
    const props = {
      overlay: selectAppOverlayReadModel(
        reduceAppOverlayState(createInitialAppOverlayState(), {
          type: "status/show-smart-insert-toast",
          requestId: "toast-1",
          message: "申し出が届きました",
          tone: "notice",
        }),
      ),
      overlayCommands: { item: {}, event: {}, mapEditor: {} },
      model: {
        item: { items: [] },
        event: { activeEventName: "Event" },
        mapEditor: {},
        visitList: { layoutMode: "smartphone" },
        imports: {},
        list: {
          mainContentVisible: true,
          currentMode: "execute",
          selectedItemIds: new Set<string>(),
          showMoveButtons: false,
          hasCandidateSelection: false,
          candidateMovePlan: plan,
          hasExecuteSelection: false,
          executeMovePlan: plan,
        },
      },
      actions: {
        item: {},
        event: {},
        mapEditor: {},
        visitList: {},
        imports: {},
        list: {
          handleMoveToExecuteColumn: vi.fn(),
          handleRemoveFromExecuteColumn: vi.fn(),
          handleBulkSort: vi.fn(),
          handleClearSelection: vi.fn(),
        },
      },
    } as unknown as ComponentProps<typeof AppOverlayLayer>;

    render(<AppOverlayLayer {...props} />);

    const toast = screen.getByText("申し出が届きました");
    expect(toast).toHaveClass(
      "bg-purple-700",
      "animate-attention-outline",
      "attention-outline-purple",
    );
    expect(toast).not.toHaveClass("bg-green-700");
    expect(toast).not.toHaveClass("bg-red-600");
  });

  it("keeps smartphone number sorting for an execute-column selection", () => {
    const handleBulkSort = vi.fn();
    const executePlan = {
      requested: ["a"],
      effective: ["a"],
      implicit: [],
      excluded: { missing: [], wrongDate: [], notInSourceColumn: [] },
    };
    const props = {
      overlay: selectAppOverlayReadModel(createInitialAppOverlayState()),
      overlayCommands: { item: {}, event: {}, mapEditor: {} },
      model: {
        item: {
          items: [
            {
              id: "a",
              circle: "A",
              eventDate: "Day1",
              block: "A",
              number: "01",
              title: "",
              price: null,
              purchaseStatus: "None",
              quantity: 1,
              remarks: "",
            },
          ],
        },
        event: { activeEventName: "Event" },
        mapEditor: {},
        visitList: { layoutMode: "smartphone" },
        imports: {},
        list: {
          mainContentVisible: true,
          currentMode: "edit",
          selectedItemIds: new Set(["a"]),
          showMoveButtons: true,
          hasCandidateSelection: false,
          candidateMovePlan: { ...executePlan, requested: [], effective: [] },
          hasExecuteSelection: true,
          executeMovePlan: executePlan,
        },
      },
      actions: {
        item: {},
        event: {},
        mapEditor: {},
        visitList: {},
        imports: {},
        list: {
          handleMoveToExecuteColumn: vi.fn(),
          handleRemoveFromExecuteColumn: vi.fn(),
          handleBulkSort,
          handleClearSelection: vi.fn(),
        },
      },
    } as unknown as ComponentProps<typeof AppOverlayLayer>;

    render(<AppOverlayLayer {...props} />);
    fireEvent.click(screen.getByTitle("ナンバーで昇順に並び替え"));
    expect(handleBulkSort).toHaveBeenCalledWith("asc");
  });

  // 監査 2026-12-27 の4番（D2：案A）：スマートフォンの帯も、編集モード以外では、
  // 並び替えのボタンを出さない。
  it("offers only clearing in the smartphone bar outside the edit mode", () => {
    const handleBulkSort = vi.fn();
    const none = {
      requested: [],
      effective: [],
      implicit: [],
      excluded: { missing: [], wrongDate: [], notInSourceColumn: [] },
    };
    const props = {
      overlay: selectAppOverlayReadModel(createInitialAppOverlayState()),
      overlayCommands: { item: {}, event: {}, mapEditor: {} },
      model: {
        item: {
          items: [
            {
              id: "a",
              circle: "A",
              eventDate: "Day1",
              block: "A",
              number: "01",
              title: "",
              price: null,
              purchaseStatus: "None",
              quantity: 1,
              remarks: "",
            },
          ],
        },
        event: { activeEventName: "Event" },
        mapEditor: {},
        visitList: { layoutMode: "smartphone" },
        imports: {},
        list: {
          mainContentVisible: true,
          // 実行モードのフッター（SummaryBar）は、この試験の対象ではない。
          currentMode: "focus",
          selectedItemIds: new Set(["a"]),
          showMoveButtons: false,
          hasCandidateSelection: false,
          candidateMovePlan: none,
          hasExecuteSelection: false,
          executeMovePlan: none,
        },
      },
      actions: {
        item: {},
        event: {},
        mapEditor: {},
        visitList: {},
        imports: {},
        list: {
          handleMoveToExecuteColumn: vi.fn(),
          handleRemoveFromExecuteColumn: vi.fn(),
          handleBulkSort,
          handleClearSelection: vi.fn(),
        },
      },
    } as unknown as ComponentProps<typeof AppOverlayLayer>;

    render(<AppOverlayLayer {...props} />);
    expect(screen.queryByTitle(/^ナンバーで/)).not.toBeInTheDocument();
    expect(screen.getByTitle("選択を解除")).toBeInTheDocument();
    expect(handleBulkSort).not.toHaveBeenCalled();
  });

  // 監査 15番（D8。2026-12-26）：選択したアイテムの移動の帯と、フッターの「巡回順」の
  // 切替は、一覧用の操作。マップの表示中は出さない。フッターそのものは出す。
  it.each([
    ["over the list", false],
    ["on the map", true],
  ] as const)(
    "offers the smartphone move bar and the footer's filter only %s",
    (_label, isMapTab) => {
      const plan = {
        requested: ["a"],
        effective: ["a"],
        implicit: [],
        excluded: { missing: [], wrongDate: [], notInSourceColumn: [] },
      };
      const row = {
        id: "a",
        circle: "A",
        eventDate: "Day1",
        block: "A",
        number: "01",
        title: "",
        price: 500,
        purchaseStatus: "None",
        quantity: 1,
        remarks: "",
      };
      const props = {
        overlay: selectAppOverlayReadModel(createInitialAppOverlayState()),
        overlayCommands: { item: {}, event: {}, mapEditor: {} },
        model: {
          item: { items: [row] },
          event: { activeEventName: "Event" },
          mapEditor: {},
          visitList: { layoutMode: "smartphone" },
          imports: {},
          list: {
            mainContentVisible: true,
            isMapTab,
            currentMode: "execute",
            visibleItems: [row],
            showHeaderBar: false,
            sortDisplayLabel: "巡回順",
            selectedItemIds: new Set(["a"]),
            showMoveButtons: true,
            hasCandidateSelection: false,
            candidateMovePlan: { ...plan, requested: [], effective: [] },
            hasExecuteSelection: true,
            executeMovePlan: plan,
          },
        },
        actions: {
          item: {},
          event: {},
          mapEditor: {},
          visitList: {},
          imports: {},
          list: {
            handleMoveToExecuteColumn: vi.fn(),
            handleRemoveFromExecuteColumn: vi.fn(),
            handleBulkSort: vi.fn(),
            handleClearSelection: vi.fn(),
            handleSortToggle: vi.fn(),
          },
        },
      } as unknown as ComponentProps<typeof AppOverlayLayer>;

      render(<AppOverlayLayer {...props} />);
      const offered = isMapTab ? 0 : 1;
      expect(screen.queryAllByTitle("選択を解除")).toHaveLength(offered);
      expect(
        screen.queryAllByRole("button", { name: /^購入状態フィルタ切替/ }),
      ).toHaveLength(offered);
      expect(screen.getByText(/残りの合計/)).toBeInTheDocument();
    },
  );
});
