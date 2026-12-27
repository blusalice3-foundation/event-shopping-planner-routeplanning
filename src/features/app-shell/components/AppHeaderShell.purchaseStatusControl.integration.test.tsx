import type { ComponentProps } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_UI_VISIBILITY } from "../../../hooks/useUIVisibilitySettings";
import AppHeaderShell, {
  DisplaySettingsResetButton,
  PurchaseStatusControlModeSettings,
  type DisplaySettingsResetButtonProps,
  type PurchaseStatusControlModeSettingsProps,
} from "./AppHeaderShell";

const renderSettings = (
  overrides: Partial<PurchaseStatusControlModeSettingsProps> = {},
) => {
  const setPurchaseStatusControlMode = vi.fn();
  const props: PurchaseStatusControlModeSettingsProps = {
    purchaseStatusControlMode: "cycle",
    setPurchaseStatusControlMode,
    ...overrides,
  };

  render(<PurchaseStatusControlModeSettings {...props} />);

  return { setPurchaseStatusControlMode };
};

type MutableDomainFields<T> = {
  -readonly [Domain in keyof T]: {
    -readonly [Field in keyof T[Domain]]: T[Domain][Field];
  };
};

type MutableAppHeaderShellProps = {
  model: MutableDomainFields<ComponentProps<typeof AppHeaderShell>["model"]>;
  actions: MutableDomainFields<
    ComponentProps<typeof AppHeaderShell>["actions"]
  >;
};

const minimalAppHeaderShellProps = (): MutableAppHeaderShellProps => ({
  model: {
    navigation: {
      activeEventDate: "Day1",
      activeEventName: "Event",
      activeTab: "Day1",
      currentMode: "execute",
      eventDates: ["Day1"],
      eventSummaries: [],
      isMapTab: false,
    },
    map: {
      currentHalls: [],
      currentMapData: null,
      currentMapTabName: null,
      currentMapTabRotationState: {
        initialAngle: 0,
        mapTabAngle: 0,
        focusModeAngle: 0,
      },
      globalHallOrderHalls: [],
      globalHallOrderMapTabName: null,
      hasUndefinedPriorityItems: false,
      mapHallSelectorOpen: false,
      mapIsRouteVisible: false,
      mapSelectedHallId: "all",
      mapSmartInsertEnabled: false,
      mapSmartInsertMode: "map",
      mapViewActive: false,
      smartInsertLongPressRef: { current: null },
      smartInsertLongPressTriggeredRef: { current: false },
    },
    list: {
      candidateMovePlan: {
        requested: [],
        effective: [],
        implicit: [],
        excluded: { missing: [], wrongDate: [], notInSourceColumn: [] },
      },
      currentSearchIndex: -1,
      executeMovePlan: {
        requested: [],
        effective: [],
        implicit: [],
        excluded: { missing: [], wrongDate: [], notInSourceColumn: [] },
      },
      executeSpaceGroupingEnabled: false,
      hasCandidateSelection: false,
      hasExecuteSelection: false,
      items: [],
      searchKeyword: "",
      selectedItemIds: new Set(),
      showMoveButtons: false,
      sortDisplayLabel: "Manual",
      visibleSearchMatches: [],
    },
    preferences: {
      DEFAULT_OUTLINE_STYLE: "rounded",
      DEFAULT_PURCHASE_STATUS_CONTROL_MODE: "cycle",
      DEFAULT_SKIP_LIMITED_PURCHASE_FOR_SINGLE_QUANTITY: true,
      DEFAULT_UI_VISIBILITY,
      deferredPhaseWalkOrder: true,
      disableLimitedPurchaseQuantityCheck: false,
      disablePriceUndefinedCheck: false,
      numberCellOutlineStyle: "rounded",
      postEventDistributionCheckEnabled: true,
      purchaseStatusControlMode: "cycle",
      skipLimitedPurchaseForSingleQuantity: true,
      themeMode: "system",
      uiVisibilitySettings: DEFAULT_UI_VISIBILITY,
      zoomLevel: 100,
    },
    ui: {
      layoutMode: "pc",
      mainContentVisible: true,
      showHeaderBar: true,
      showTabBar: false,
      TabButton: ({ label }) => <button>{label}</button>,
      uiSettingsPanelOpen: true,
    },
  },
  actions: {
    navigation: {
      getMapTabForDate: vi.fn(() => null),
      handleSetViewMode: vi.fn(),
      onSelectEvent: vi.fn(),
      onShowEventList: vi.fn(),
      onShowImport: vi.fn(),
      onToggleEventSurface: vi.fn(),
    },
    map: {
      getHallExecuteCount: vi.fn(() => 0),
      getHallTotalItemCount: vi.fn(() => 0),
      handleMapTabRotationAngleChange: vi.fn(),
      onImportMap: vi.fn(),
      openVisitListPanel: vi.fn(),
      setBlockDefinitionMode: vi.fn(),
      setGlobalHallOrderPanelOpen: vi.fn(),
      setHallDefinitionMode: vi.fn(),
      setMapHallSelectorOpen: vi.fn(),
      setMapIsHallOrderOpen: vi.fn(),
      setMapIsRouteVisible: vi.fn(),
      setMapSelectedHallId: vi.fn(),
      setMapSmartInsertEnabled: vi.fn(),
      setMapSmartInsertMode: vi.fn(),
      setSimpleHallDefinitionMode: vi.fn(),
      showSmartInsertToast: vi.fn(),
    },
    list: {
      handleBlockSortToggle: vi.fn(),
      handleBulkSort: vi.fn(),
      handleClearRangeSelection: vi.fn(),
      handleClearSelection: vi.fn(),
      handleMoveToExecuteColumn: vi.fn(),
      handleRemoveFromExecuteColumn: vi.fn(),
      handleSearchNext: vi.fn(),
      handleSortToggle: vi.fn(),
      setExecuteCollapsedSpaces: vi.fn(),
      setExecuteSpaceGroupingEnabled: vi.fn(),
      setItemToEdit: vi.fn(),
      setSearchKeyword: vi.fn(),
      setSelectedBlockFilters: vi.fn(),
    },
    preferences: {
      handleZoomChange: vi.fn(),
      setDeferredPhaseWalkOrder: vi.fn(),
      setDisableLimitedPurchaseQuantityCheck: vi.fn(),
      setDisablePriceUndefinedCheck: vi.fn(),
      setNumberCellOutlineStyle: vi.fn(),
      setPostEventDistributionCheckEnabled: vi.fn(),
      setPurchaseStatusControlMode: vi.fn(),
      setSkipLimitedPurchaseForSingleQuantity: vi.fn(),
      setThemeMode: vi.fn(),
      setUiVisibilitySettings: vi.fn(),
      updateUIVisibilityConfig: vi.fn(),
    },
    ui: {
      onCloseUiSettingsPanel: vi.fn(),
      onToggleUiSettingsPanel: vi.fn(),
      setLayoutMode: vi.fn(),
    },
  },
});

describe("PurchaseStatusControlModeSettings", () => {
  it("checks cycle by default", () => {
    renderSettings();

    expect(screen.getByRole("radio", { name: /循環クリック/ })).toBeChecked();
    expect(
      screen.getByRole("radio", { name: /放射状メニュー/ }),
    ).not.toBeChecked();
  });

  it("calls setter when radial is selected", () => {
    const { setPurchaseStatusControlMode } = renderSettings();

    fireEvent.click(screen.getByRole("radio", { name: /放射状メニュー/ }));

    expect(setPurchaseStatusControlMode).toHaveBeenCalledWith("radial");
  });

  it("resets purchase status control mode to the default mode", () => {
    const props: DisplaySettingsResetButtonProps = {
      DEFAULT_OUTLINE_STYLE: "none",
      DEFAULT_PURCHASE_STATUS_CONTROL_MODE: "cycle",
      DEFAULT_SKIP_LIMITED_PURCHASE_FOR_SINGLE_QUANTITY: true,
      DEFAULT_UI_VISIBILITY,
      setDeferredPhaseWalkOrder: vi.fn(),
      setDisablePriceUndefinedCheck: vi.fn(),
      setDisableLimitedPurchaseQuantityCheck: vi.fn(),
      setSkipLimitedPurchaseForSingleQuantity: vi.fn(),
      setNumberCellOutlineStyle: vi.fn(),
      setPurchaseStatusControlMode: vi.fn(),
      setUiVisibilitySettings: vi.fn(),
      setZoomLevel: vi.fn(),
    };

    render(<DisplaySettingsResetButton {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "デフォルトに戻す" }));

    expect(props.setPurchaseStatusControlMode).toHaveBeenCalledWith("cycle");
    expect(props.setDisablePriceUndefinedCheck).toHaveBeenCalledWith(false);
    expect(props.setDisableLimitedPurchaseQuantityCheck).toHaveBeenCalledWith(
      false,
    );
    expect(props.setZoomLevel).toHaveBeenCalledWith(100);
    expect(props.setUiVisibilitySettings).toHaveBeenCalledWith(
      expect.objectContaining({ showPersistenceStatus: true }),
    );
    // 監査 R2・M5（2026-12-26）：「回る順」も、初めの値（ON）へ戻す。
    expect(props.setDeferredPhaseWalkOrder).toHaveBeenCalledWith(true);
  });
});

describe("AppHeaderShell purchase status settings integration", () => {
  it("renders purchase status control settings inside the real settings panel", () => {
    render(<AppHeaderShell {...minimalAppHeaderShellProps()} />);

    expect(screen.getByRole("radio", { name: /循環クリック/ })).toBeChecked();
    expect(
      screen.getByRole("radio", { name: /放射状メニュー/ }),
    ).toBeInTheDocument();
  });

  it("changes the app zoom from the real settings panel", () => {
    const props = minimalAppHeaderShellProps();
    render(<AppHeaderShell {...props} />);

    const zoomSelect = screen.getByRole("combobox", {
      name: "画面の表示倍率",
    });
    expect(zoomSelect).toHaveValue("100");

    fireEvent.change(zoomSelect, { target: { value: "125" } });

    expect(props.actions.preferences.handleZoomChange).toHaveBeenCalledWith(
      125,
    );
  });

  it("changes the persistence status visibility in the draft settings", () => {
    const props = minimalAppHeaderShellProps();
    render(<AppHeaderShell {...props} />);

    fireEvent.click(screen.getByRole("checkbox", { name: /保存状態を表示/ }));

    expect(
      props.actions.preferences.setUiVisibilitySettings,
    ).toHaveBeenCalledOnce();
    const update = vi.mocked(props.actions.preferences.setUiVisibilitySettings)
      .mock.calls[0][0];
    expect(typeof update).toBe("function");
    if (typeof update === "function") {
      expect(update(DEFAULT_UI_VISIBILITY)).toEqual(
        expect.objectContaining({ showPersistenceStatus: false }),
      );
    }
  });

  it("keeps visibility edits in the draft until the panel close callback", () => {
    const props = minimalAppHeaderShellProps();
    render(<AppHeaderShell {...props} />);

    fireEvent.click(
      screen.getAllByRole("checkbox", {
        name: "ヘッダー",
      })[0],
    );

    expect(
      props.actions.preferences.updateUIVisibilityConfig,
    ).toHaveBeenCalledWith("focus_sp_mapOn", "header", true);
    expect(
      props.actions.preferences.setUiVisibilitySettings,
    ).not.toHaveBeenCalled();

    fireEvent.click(document.querySelector(".fixed.inset-0.z-40")!);
    expect(props.actions.ui.onCloseUiSettingsPanel).toHaveBeenCalledOnce();
  });
});

describe("AppHeaderShell move plan integration", () => {
  it("shows selected and effective candidate counts and submits explicit IDs", () => {
    const props = minimalAppHeaderShellProps();
    props.model.navigation.currentMode = "edit";
    props.model.ui.uiSettingsPanelOpen = false;
    props.model.list.showMoveButtons = true;
    props.model.list.hasCandidateSelection = true;
    props.model.list.selectedItemIds = new Set(["a", "b"]);
    props.model.list.items = [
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
    ];
    props.model.list.candidateMovePlan = {
      requested: ["a", "b"],
      effective: ["a", "b", "c"],
      implicit: ["c"],
      excluded: { missing: [], wrongDate: [], notInSourceColumn: [] },
    };

    render(<AppHeaderShell {...props} />);

    const moveButton = screen.getByRole("button", {
      name: "選択したアイテムを実行列に移動 (選択2件（移動3件）)",
    });
    fireEvent.click(moveButton);

    expect(props.actions.list.handleMoveToExecuteColumn).toHaveBeenCalledWith([
      "a",
      "b",
    ]);
  });

  it("keeps the concise count when the move plan has no implicit additions", () => {
    const props = minimalAppHeaderShellProps();
    props.model.navigation.currentMode = "edit";
    props.model.ui.uiSettingsPanelOpen = false;
    props.model.list.showMoveButtons = true;
    props.model.list.hasExecuteSelection = true;
    props.model.list.selectedItemIds = new Set(["a", "b"]);
    props.model.list.items = [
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
    ];
    props.model.list.executeMovePlan = {
      requested: ["a", "b"],
      effective: ["a", "b"],
      implicit: [],
      excluded: { missing: [], wrongDate: [], notInSourceColumn: [] },
    };

    render(<AppHeaderShell {...props} />);

    expect(
      screen.getByRole("button", {
        name: "選択したアイテムを実行列から戻す (2件)",
      }),
    ).toBeInTheDocument();
  });
});

describe("AppHeaderShell range reset integration", () => {
  it("clears range endpoints when execute grouping changes", () => {
    const props = minimalAppHeaderShellProps();
    props.model.ui.uiSettingsPanelOpen = false;
    props.model.list.items = [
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
    ];

    render(<AppHeaderShell {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "スペース別" }));

    expect(props.actions.list.handleClearRangeSelection).toHaveBeenCalledOnce();
    expect(props.actions.list.setExecuteCollapsedSpaces).toHaveBeenCalledWith(
      new Set(),
    );
  });
});

describe("AppHeaderShell typed navigation integration", () => {
  it("routes event-list and map actions through navigation commands", () => {
    const props = minimalAppHeaderShellProps();
    props.model.ui.uiSettingsPanelOpen = false;
    props.model.ui.showTabBar = true;
    props.actions.navigation.getMapTabForDate = vi.fn(() => "Day1Map");
    props.model.ui.TabButton = ({ label, onClick }) => (
      <button onClick={onClick}>{label}</button>
    );

    render(<AppHeaderShell {...props} />);

    fireEvent.click(screen.getByRole("button", { name: "メインメニュー" }));
    fireEvent.click(screen.getByRole("button", { name: "イベント一覧画面へ" }));
    expect(props.actions.navigation.onShowEventList).toHaveBeenCalledOnce();

    fireEvent.click(
      screen.getByRole("button", { name: "マップ表示に切り替え" }),
    );
    expect(
      props.actions.navigation.onToggleEventSurface,
    ).toHaveBeenCalledOnce();
  });

  it("routes new-list creation through the typed import command", () => {
    const props = minimalAppHeaderShellProps();
    props.model.navigation.activeEventName = null;
    props.model.navigation.activeTab = "eventList";
    props.model.ui.mainContentVisible = false;
    props.model.ui.uiSettingsPanelOpen = false;
    props.model.ui.showTabBar = true;

    render(<AppHeaderShell {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "新規リスト作成" }));

    expect(props.actions.navigation.onShowImport).toHaveBeenCalledWith(null);
  });
});

it("includes the recovery slot in the measured header even when ordinary header controls are hidden", () => {
  const props = minimalAppHeaderShellProps();
  props.model.ui.showHeaderBar = false;
  props.model.ui.showTabBar = false;
  props.model.ui.uiSettingsPanelOpen = false;
  const bounds = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue({
      x: 0,
      y: 0,
      width: 390,
      height: 32,
      top: 0,
      left: 0,
      right: 390,
      bottom: 32,
      toJSON: () => ({}),
    });
  try {
    render(
      <AppHeaderShell {...props} notice={<button>救済記録を表示</button>} />,
    );
    expect(screen.getByTestId("app-shell-header")).toContainElement(
      screen.getByRole("button", { name: "救済記録を表示" }),
    );
    expect(document.documentElement).toHaveAttribute(
      "data-app-header-height",
      "32px",
    );
  } finally {
    bounds.mockRestore();
  }
});
describe("AppHeaderShell block sort visibility", () => {
  // 段階3 9-A：候補列で並びを変えられるのは絞り込み中の「番号で並べ替え」だけ。
  it.each(["execute", "edit"] as const)(
    "omits the execute and candidate block sort controls in %s mode",
    (mode) => {
      const props = minimalAppHeaderShellProps();
      props.model.ui.uiSettingsPanelOpen = false;
      props.model.navigation.currentMode = mode;
      props.model.list.items = [
        {
          id: "a",
          circle: "A",
          eventDate: "Day1",
          block: "A",
          number: "01",
          title: "",
          price: 500,
          purchaseStatus: "None",
          quantity: 2,
          remarks: "",
        },
      ];
      const { rerender } = render(<AppHeaderShell {...props} />);

      expect(
        screen.queryByRole("button", {
          name: /^ブロック(?:番号で|を昇順で|を降順で)並べ替え$/,
        }),
      ).not.toBeInTheDocument();
      expect(screen.queryByTitle(/^候補ブロックを/)).not.toBeInTheDocument();
      expect(props.actions.list.handleBlockSortToggle).not.toHaveBeenCalled();
      expect(props.actions.list.handleSortToggle).not.toHaveBeenCalled();

      props.model.navigation.currentMode = "execute";
      props.model.ui.layoutMode = "smartphone";
      props.model.ui.showHeaderBar = false;
      rerender(<AppHeaderShell {...props} />);
      props.model.ui.showHeaderBar = true;
      rerender(<AppHeaderShell {...props} />);
      expect(
        screen.queryByRole("button", {
          name: /^ブロック(?:番号で|を昇順で|を降順で)並べ替え$/,
        }),
      ).not.toBeInTheDocument();
      expect(props.model.list.items[0]).toMatchObject({
        price: 500,
        quantity: 2,
        purchaseStatus: "None",
      });
    },
  );
});

it("describes and toggles the distribution check for sold-out and limited purchases", () => {
  const props = minimalAppHeaderShellProps();
  const { rerender } = render(<AppHeaderShell {...props} />);
  const checkbox = screen.getByRole("checkbox", {
    name: /事後通販･頒布可否確認を有効化/,
  });
  expect(checkbox).toBeChecked();
  expect(checkbox).toHaveAccessibleName(
    "事後通販･頒布可否確認を有効化ON にすると、売切･限数へ変更した時に確認結果を備考へ記録できます",
  );
  fireEvent.click(checkbox);
  expect(
    props.actions.preferences.setPostEventDistributionCheckEnabled,
  ).toHaveBeenLastCalledWith(false);

  props.model.preferences.postEventDistributionCheckEnabled = false;
  rerender(<AppHeaderShell {...props} />);
  expect(checkbox).not.toBeChecked();
  fireEvent.click(checkbox);
  expect(
    props.actions.preferences.setPostEventDistributionCheckEnabled,
  ).toHaveBeenLastCalledWith(true);
});

it("describes and toggles the walk order of the postponed and late phases", () => {
  const props = minimalAppHeaderShellProps();
  const { rerender } = render(<AppHeaderShell {...props} />);
  expect(screen.getByRole("button", { name: "回る順" })).toBeInTheDocument();
  const checkbox = screen.getByRole("checkbox", {
    name: /後回し・遅参は、ホールと優先度をまたいで近い順に回る/,
  });
  expect(checkbox).toBeChecked();
  expect(checkbox).toHaveAccessibleName(
    "後回し・遅参は、ホールと優先度をまたいで近い順に回る後回し・遅参をまとめて回るときに、今いる場所から歩く距離が短くなる順に並べます。OFFにすると、ホールの順・優先度の順で並びます。",
  );
  fireEvent.click(checkbox);
  expect(
    props.actions.preferences.setDeferredPhaseWalkOrder,
  ).toHaveBeenLastCalledWith(false);

  props.model.preferences.deferredPhaseWalkOrder = false;
  rerender(<AppHeaderShell {...props} />);
  expect(checkbox).not.toBeChecked();
  fireEvent.click(checkbox);
  expect(
    props.actions.preferences.setDeferredPhaseWalkOrder,
  ).toHaveBeenLastCalledWith(true);
});

describe("AppHeaderShell list controls on a day without a displayed map", () => {
  const modeTitles = ["編集モード", "実行モード", "集中モード"];

  it("shows the mode buttons and hall order while the map surface is kept but the day shows the list", () => {
    const props = minimalAppHeaderShellProps();
    props.model.map.mapViewActive = true;
    props.model.navigation.isMapTab = false;
    props.model.map.hasUndefinedPriorityItems = true;
    render(<AppHeaderShell {...props} />);

    for (const title of modeTitles)
      expect(screen.getByTitle(title)).toBeInTheDocument();
    fireEvent.click(screen.getByTitle("実行モード"));
    expect(props.actions.navigation.handleSetViewMode).toHaveBeenLastCalledWith(
      "execute",
    );
    fireEvent.click(screen.getByRole("button", { name: "メインメニュー" }));
    expect(screen.getByTitle("ホール間移動順序")).toBeInTheDocument();
  });

  it("keeps the mode buttons and hall order hidden while a map is displayed", () => {
    const props = minimalAppHeaderShellProps();
    props.model.map.mapViewActive = true;
    props.model.navigation.isMapTab = true;
    props.model.map.hasUndefinedPriorityItems = true;
    render(<AppHeaderShell {...props} />);

    for (const title of modeTitles)
      expect(screen.queryByTitle(title)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "メインメニュー" }));
    expect(screen.queryByTitle("ホール間移動順序")).not.toBeInTheDocument();
  });
});

// 監査 7番（D6。2026-12-26）：検索は、編集・実行モードの一覧だけで使う。
describe("AppHeaderShell search", () => {
  // The search button is on the row of the day tabs. The settings panel is
  // closed, so the header is not behind a dialog.
  const listProps = () => {
    const props = minimalAppHeaderShellProps();
    props.model.ui.uiSettingsPanelOpen = false;
    props.model.ui.showTabBar = true;
    return props;
  };
  const searchButton = () => screen.queryByRole("button", { name: "検索" });
  const searchBox = () => screen.queryByPlaceholderText("検索...");

  it.each(["edit", "execute"] as const)(
    "offers the search over the list in %s mode",
    (mode) => {
      const props = listProps();
      props.model.navigation.currentMode = mode;
      render(<AppHeaderShell {...props} />);
      fireEvent.click(searchButton()!);
      expect(searchBox()).toBeInTheDocument();
    },
  );

  it.each([
    [
      "focus mode",
      (props: MutableAppHeaderShellProps) => {
        props.model.navigation.currentMode = "focus";
      },
    ],
    [
      "a displayed map",
      (props: MutableAppHeaderShellProps) => {
        props.model.map.mapViewActive = true;
        props.model.navigation.isMapTab = true;
      },
    ],
  ])("does not offer the search in %s", (_name, change) => {
    const props = listProps();
    change(props);
    // A keyword that is still set does not bring the search box back.
    props.model.list.searchKeyword = "本";
    render(<AppHeaderShell {...props} />);
    expect(searchButton()).not.toBeInTheDocument();
    expect(searchBox()).not.toBeInTheDocument();
  });

  it.each([
    [
      "focus mode",
      (props: MutableAppHeaderShellProps) => {
        props.model.navigation.currentMode = "focus";
      },
    ],
    [
      "a displayed map",
      (props: MutableAppHeaderShellProps) => {
        props.model.map.mapViewActive = true;
        props.model.navigation.isMapTab = true;
      },
    ],
  ])("closes an open search on the way to %s", (_name, change) => {
    const props = listProps();
    props.model.list.searchKeyword = "本";
    const clear = props.actions.list.setSearchKeyword;
    const view = render(<AppHeaderShell {...props} />);
    expect(searchBox()).toBeInTheDocument();
    expect(clear).not.toHaveBeenCalled();

    const moved = listProps();
    change(moved);
    moved.model.list.searchKeyword = "本";
    moved.actions.list.setSearchKeyword = clear;
    view.rerender(<AppHeaderShell {...moved} />);
    expect(clear).toHaveBeenCalledExactlyOnceWith("");

    // Back on the list, with the keyword cleared: the search is closed.
    const back = listProps();
    back.actions.list.setSearchKeyword = clear;
    view.rerender(<AppHeaderShell {...back} />);
    expect(searchButton()).toHaveAttribute("aria-expanded", "false");
    expect(searchBox()).not.toBeInTheDocument();
  });

  it("closes a search box that was opened without a keyword", () => {
    const props = listProps();
    const view = render(<AppHeaderShell {...props} />);
    fireEvent.click(searchButton()!);
    expect(searchBox()).toBeInTheDocument();

    const moved = listProps();
    moved.model.navigation.currentMode = "focus";
    view.rerender(<AppHeaderShell {...moved} />);
    expect(moved.actions.list.setSearchKeyword).not.toHaveBeenCalled();

    view.rerender(<AppHeaderShell {...listProps()} />);
    expect(searchBox()).not.toBeInTheDocument();
  });
});
describe("AppHeaderShell bulk selection controls", () => {
  // 段階3 9-A：候補だけを選択しているときは「選択解除」だけを出す。
  const selectedProps = () => {
    const props = minimalAppHeaderShellProps();
    props.model.ui.uiSettingsPanelOpen = false;
    props.model.navigation.currentMode = "edit";
    props.model.list.selectedItemIds = new Set(["a"]);
    props.model.list.items = [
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
    ];
    return props;
  };

  it("offers only clearing for a candidate-only selection", () => {
    const props = selectedProps();
    props.model.list.hasCandidateSelection = true;
    props.model.list.showMoveButtons = true;
    render(<AppHeaderShell {...props} />);
    expect(screen.queryByTitle(/^ナンバーで/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle("選択を解除"));
    expect(props.actions.list.handleClearSelection).toHaveBeenCalledOnce();
    expect(props.actions.list.handleBulkSort).not.toHaveBeenCalled();
  });

  it.each([
    ["an execute-column selection", "edit", true, false],
    ["a mixed selection", "edit", true, true],
  ] as const)(
    "keeps number sorting for %s",
    (_label, mode, hasExecuteSelection, hasCandidateSelection) => {
      const props = selectedProps();
      props.model.navigation.currentMode = mode;
      props.model.list.hasExecuteSelection = hasExecuteSelection;
      props.model.list.hasCandidateSelection = hasCandidateSelection;
      render(<AppHeaderShell {...props} />);
      fireEvent.click(screen.getByTitle("ナンバーで昇順に並び替え"));
      expect(props.actions.list.handleBulkSort).toHaveBeenCalledWith("asc");
      expect(screen.getByTitle("選択を解除")).toBeInTheDocument();
    },
  );

  // 監査 2026-12-27 の4番（D2：案A）：実行モード・集中モードでは、並べ替えは
  // できない（README）。並び替えのボタンは出さず、「選択を解除」だけを出す。
  it.each(["execute", "focus"] as const)(
    "offers only clearing for a selection in the %s mode",
    (mode) => {
      const props = selectedProps();
      props.model.navigation.currentMode = mode;
      render(<AppHeaderShell {...props} />);
      expect(screen.queryByTitle(/^ナンバーで/)).not.toBeInTheDocument();
      fireEvent.click(screen.getByTitle("選択を解除"));
      expect(props.actions.list.handleClearSelection).toHaveBeenCalledOnce();
      expect(props.actions.list.handleBulkSort).not.toHaveBeenCalled();
    },
  );
});

// 監査 15番（D8。2026-12-26）：マップの表示中は、一覧用の操作を出さない。
describe("AppHeaderShell list controls while a map is displayed", () => {
  const executeProps = (layoutMode: "pc" | "smartphone") => {
    const props = minimalAppHeaderShellProps();
    props.model.ui.uiSettingsPanelOpen = false;
    props.model.ui.showTabBar = true;
    props.model.ui.layoutMode = layoutMode;
    props.model.navigation.currentMode = "execute";
    props.model.list.selectedItemIds = new Set(["a"]);
    props.model.list.hasExecuteSelection = true;
    props.model.list.showMoveButtons = true;
    props.model.list.sortDisplayLabel = "巡回順";
    props.model.list.items = [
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
    ];
    return props;
  };
  const onMap = (props: MutableAppHeaderShellProps) => {
    props.model.map.mapViewActive = true;
    props.model.navigation.isMapTab = true;
    return props;
  };

  it("offers them over the list", () => {
    render(<AppHeaderShell {...executeProps("pc")} />);
    expect(screen.getByRole("button", { name: "巡回順" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "スペース別" }),
    ).toBeInTheDocument();
    expect(screen.getByTitle("選択を解除")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /選択したアイテムを実行列から戻す/ }),
    ).toBeInTheDocument();
  });

  it.each(["pc", "smartphone"] as const)(
    "does not offer them on the map (%s)",
    (layoutMode) => {
      render(<AppHeaderShell {...onMap(executeProps(layoutMode))} />);
      expect(
        screen.queryByRole("button", { name: "巡回順" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "スペース別" }),
      ).not.toBeInTheDocument();
      expect(screen.queryByTitle("選択を解除")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /選択したアイテムを/ }),
      ).not.toBeInTheDocument();
    },
  );

  it("offers the grouping by space on a phone over the list", () => {
    render(<AppHeaderShell {...executeProps("smartphone")} />);
    expect(
      screen.getByRole("button", { name: "スペース別" }),
    ).toBeInTheDocument();
  });
});
// 段階14: ヘッダーの高さの属性は、書くたびに文書全体のスタイルが計算し直される。
// 通知の帯が出入りしても、ヘッダーが画面に残っている間は、属性を消さない。
describe("AppHeaderShell のヘッダーの高さの属性", () => {
  it("通知の帯が出入りしても属性を消さず、ヘッダーが無くなるときに消す", () => {
    const attribute = "data-app-header-height";
    const root = document.documentElement;
    const observer = new MutationObserver(() => undefined);
    observer.observe(root, { attributes: true, attributeFilter: [attribute] });
    const props = minimalAppHeaderShellProps();
    props.model.ui.uiSettingsPanelOpen = false;
    const view = render(<AppHeaderShell {...props} />);
    // テストの環境では、測った高さは常に 0 である。
    expect(root).toHaveAttribute(attribute, "0px");
    expect(observer.takeRecords()).toHaveLength(1);

    for (const notice of [
      <p key="a">通知</p>,
      undefined,
      <p key="b">通知</p>,
    ]) {
      view.rerender(<AppHeaderShell {...props} notice={notice} />);
      // 変更前は、ここで属性を消してから、同じ値を書き直していた（2回の書き込み）。
      expect(observer.takeRecords()).toHaveLength(0);
      expect(root).toHaveAttribute(attribute, "0px");
    }

    view.unmount();
    expect(root).not.toHaveAttribute(attribute);
    expect(observer.takeRecords()).toHaveLength(1);
    observer.disconnect();
  });
});

// ヘッダーのすぐ下へ開くパネル（共有の状態）の場所。ヘッダー自身に付けるので、ヘッダーの上に
// 別の行があっても、パネルはヘッダーの下に出る。中へ何も描かれていない間は空で、ヘッダーは
// この場所が空でない間だけ前面へ上がる。
describe("AppHeaderShell のヘッダーの下のパネルの場所", () => {
  const panelPlaces = (header: HTMLElement) =>
    header.querySelectorAll('[data-status-slot="headerPanel"]');

  it("ヘッダーの最初の子として、空のまま置く", () => {
    const props = minimalAppHeaderShellProps();
    props.model.ui.uiSettingsPanelOpen = false;
    render(<AppHeaderShell {...props} notice={<p>通知</p>} />);

    const header = screen.getByTestId("app-shell-header");
    const place = header.firstElementChild;
    expect(place).toHaveAttribute("data-status-slot", "headerPanel");
    expect(place).toBeEmptyDOMElement();
    expect(panelPlaces(header)).toHaveLength(1);
    // 通知と操作の行は、その後ろに続く。
    expect(place?.nextElementSibling).toHaveTextContent("通知");
    // アイコンの場所は、操作の行の中にある（別の要素）。
    const iconPlace = header.querySelector('[data-status-slot="header"]');
    expect(iconPlace).toBeEmptyDOMElement();
    expect(iconPlace).not.toBe(place);
    expect(iconPlace?.parentElement).not.toBe(header);
    // 場所が空でない間だけ、ヘッダーを前面へ上げる。
    expect(header).toHaveClass(
      "has-[>[data-status-slot=headerPanel]:not(:empty)]:z-[80]",
    );
    expect(header).toHaveClass("z-10");
  });

  it("操作の行が無いヘッダー（通知だけ）にも置き、アイコンの場所は置かない", () => {
    const props = minimalAppHeaderShellProps();
    props.model.ui.showHeaderBar = false;
    props.model.ui.showTabBar = false;
    props.model.ui.uiSettingsPanelOpen = false;
    render(<AppHeaderShell {...props} notice={<p>通知</p>} />);

    const header = screen.getByTestId("app-shell-header");
    expect(header.firstElementChild).toHaveAttribute(
      "data-status-slot",
      "headerPanel",
    );
    expect(header.firstElementChild).toBeEmptyDOMElement();
    expect(panelPlaces(header)).toHaveLength(1);
    expect(header.querySelector('[data-status-slot="header"]')).toBeNull();
  });
});
