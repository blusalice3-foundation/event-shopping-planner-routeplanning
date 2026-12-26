import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ShoppingItem, ViewMode } from "../../types/item";
import { TourSummaryDialog } from "./components/TourSummaryDialog";
import { TourSummarySettingsPanel } from "./components/TourSummarySettingsPanel";
import {
  TourSummaryProvider,
  useTourSummaryController,
} from "./TourSummaryContext";
import {
  TOUR_SUMMARY_AUTO_SHOW_STORAGE_KEY,
  TOUR_SUMMARY_LARGEST_BANKNOTE_STORAGE_KEY,
  TOUR_SUMMARY_SNOOZE_UNTIL_STORAGE_KEY,
  tourSummarySnoozeDeadline,
  type TourSummaryPreferencePort,
} from "./tourSummarySettings";

let nextId = 0;
const item = (overrides: Partial<ShoppingItem> = {}): ShoppingItem => ({
  id: `item-${nextId++}`,
  circle: "サークル",
  eventDate: "1日目",
  block: "A",
  number: "01a",
  title: "新刊",
  price: 500,
  purchaseStatus: "None",
  quantity: 1,
  remarks: "",
  ...overrides,
});

const createPreferences = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  const port: TourSummaryPreferencePort = {
    loadPreference: (key) => values.get(key) ?? null,
    savePreference: (key, value) => void values.set(key, value),
  };
  return { port, values };
};

interface View {
  ready?: boolean;
  eventName?: string | null;
  dayKey?: string;
  mode?: ViewMode;
  items?: readonly ShoppingItem[];
}

const DEFAULT_ITEMS = [
  item({ price: 500, quantity: 2 }),
  item({ block: "B", number: "10b", price: 600 }),
  item({ block: "B", number: "10b", price: 300 }),
];

function Harness({
  view,
  preferences,
  now,
}: {
  view: View;
  preferences: TourSummaryPreferencePort;
  now: () => number;
}) {
  const { context, dialog } = useTourSummaryController({
    ready: view.ready ?? true,
    eventName: view.eventName === undefined ? "イベントA" : view.eventName,
    dayKey: view.dayKey ?? "1日目",
    mode: view.mode ?? "edit",
    items: view.items ?? DEFAULT_ITEMS,
    preferences,
    now,
  });
  return (
    <TourSummaryProvider value={context}>
      <button
        type="button"
        disabled={context.open === null}
        onClick={() => context.open?.()}
      >
        手動で開く
      </button>
      <TourSummaryDialog dialog={dialog} />
      <TourSummarySettingsPanel />
    </TourSummaryProvider>
  );
}

const NOON = new Date(2026, 11, 24, 12, 0, 0).getTime();

function setup(
  initialView: View = {},
  initialPreferences: Record<string, string> = {},
) {
  const preferences = createPreferences(initialPreferences);
  const clock = { now: NOON };
  const now = () => clock.now;
  const utils = render(
    <Harness view={initialView} preferences={preferences.port} now={now} />,
  );
  const show = (view: View) =>
    utils.rerender(
      <Harness view={view} preferences={preferences.port} now={now} />,
    );
  return { ...preferences, clock, show, unmount: utils.unmount };
}

const dialog = () => screen.queryByRole("dialog", { name: "巡回のサマリー" });
const close = () =>
  fireEvent.click(within(dialog()!).getByRole("button", { name: "閉じる" }));

describe("巡回のサマリーを出す場面", () => {
  it("編集モードから実行モードへ入ると出て、集計を表示する", () => {
    const { show } = setup({ mode: "edit" });
    expect(dialog()).toBeNull();

    show({ mode: "execute" });

    const shown = within(dialog()!);
    expect(shown.getByText(/1日目・実行モード/)).toBeInTheDocument();
    const row = (name: string) =>
      dialog()!.querySelector(`[data-tour-summary-row="${name}"] dd`)
        ?.textContent;
    expect(row("quantity")).toBe("残り 4 冊 / 全 4 冊");
    expect(row("spaces")).toBe("残り 2 / 全 2");
    expect(row("cost")).toBe("¥1,900");
    const cash = (denomination: number) =>
      dialog()!.querySelector(`[data-tour-summary-cash="${denomination}"]`)
        ?.textContent;
    // 500円×2冊は千円札1枚、600円＋300円は500円玉1枚と100円玉4枚。
    expect(cash(1000)).toBe("千円札1 枚");
    expect(cash(500)).toBe("500円玉1 枚");
    expect(cash(100)).toBe("100円玉4 枚");
    expect(cash(10000)).toBeUndefined();
  });

  it("起動して最初に表示した参加日では、実行モードでも出さない", () => {
    const { show } = setup({ eventName: null, dayKey: "" });
    show({ mode: "execute" });
    expect(dialog()).toBeNull();
  });

  it("保存データを読み終えるまでは、何も出さない", () => {
    const { show } = setup({ ready: false, mode: "execute" });
    expect(dialog()).toBeNull();
    show({ ready: true, mode: "execute" });
    expect(dialog()).toBeNull();
  });

  it("実行モードと集中モードを切り替えるたびに出る", () => {
    const { show } = setup({ mode: "edit" });
    show({ mode: "execute" });
    close();
    expect(dialog()).toBeNull();

    show({ mode: "focus" });
    expect(
      within(dialog()!).getByText(/1日目・集中モード/),
    ).toBeInTheDocument();
    close();

    show({ mode: "execute" });
    expect(dialog()).not.toBeNull();
  });

  it("日付タブを切り替えた先が実行モードなら出る。編集モードなら出ない", () => {
    const { show } = setup({ dayKey: "1日目", mode: "edit" });
    show({ dayKey: "2日目", mode: "execute" });
    expect(within(dialog()!).getByText(/2日目・実行モード/)).toBeVisible();
    close();

    show({ dayKey: "1日目", mode: "edit" });
    expect(dialog()).toBeNull();
  });

  it("イベントを切り替えた先が集中モードなら出る", () => {
    const { show } = setup({ eventName: "イベントA", mode: "edit" });
    show({ eventName: null, dayKey: "" });
    show({ eventName: "イベントB", mode: "focus" });
    expect(dialog()).not.toBeNull();
  });

  it("参加日の一覧でない画面から、同じ参加日・同じモードへ戻っても出ない", () => {
    const { show } = setup({ mode: "edit" });
    show({ mode: "execute" });
    close();

    show({ dayKey: "", mode: "edit" });
    show({ mode: "execute" });
    expect(dialog()).toBeNull();
  });

  it("出したまま参加日の一覧を離れると閉じ、戻っても出し直さない", () => {
    const { show } = setup({ mode: "edit" });
    show({ mode: "execute" });
    expect(dialog()).not.toBeNull();

    show({ dayKey: "", mode: "edit" });
    expect(dialog()).toBeNull();
    show({ mode: "execute" });
    expect(dialog()).toBeNull();
  });

  it("実行列が空か、まだ買うものが無いときは出さない", () => {
    const { show } = setup({ mode: "edit" });
    show({ mode: "execute", items: [] });
    expect(dialog()).toBeNull();

    show({ mode: "edit" });
    show({
      mode: "execute",
      items: [
        item({ purchaseStatus: "Purchased" }),
        item({ purchaseStatus: "SoldOut" }),
      ],
    });
    expect(dialog()).toBeNull();
  });

  it("Esc で閉じる", () => {
    const { show } = setup({ mode: "edit" });
    show({ mode: "execute" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(dialog()).toBeNull();
  });
});

describe("巡回のサマリーの内訳と注記", () => {
  it("限数の残りを足し、その分を内訳に出す。価格未定と限数未入力は注記する", () => {
    const { show } = setup({ mode: "edit" });
    show({
      mode: "execute",
      items: [
        item({
          price: 300,
          quantity: 3,
          purchaseStatus: "LimitedPurchase",
          limitedPurchasedQuantity: 1,
        }),
        item({ block: "B", number: "02b", price: null }),
        item({
          block: "C",
          number: "03c",
          price: 800,
          quantity: 2,
          purchaseStatus: "LimitedPurchase",
        }),
      ],
    });

    const row = (name: string) =>
      dialog()!.querySelector(`[data-tour-summary-row="${name}"] dd`)
        ?.textContent;
    expect(row("quantity")).toBe("残り 3 冊 / 全 6 冊");
    expect(row("spaces")).toBe("残り 2 / 全 3");
    expect(row("cost")).toBe("¥600");
    expect(row("limited-remainder")).toBe("¥600");
    expect(
      dialog()!.querySelector('[data-tour-summary-note="undefined-price"]'),
    ).toHaveTextContent("価格未定 1 件は、金額に含みません。");
    expect(
      dialog()!.querySelector('[data-tour-summary-note="limited-missing"]'),
    ).toHaveTextContent("限数未入力 1 件は、冊数と金額に含みません。");
  });
});

describe("巡回のサマリーで使う紙幣の上限", () => {
  // A-01a：3,000円＋1,000円×4冊で 7,000円。
  const SEVEN_THOUSAND = [
    item({ price: 3000 }),
    item({ number: "01a1", price: 1000, quantity: 4 }),
  ];
  const cash = (denomination: number) =>
    dialog()!.querySelector(`[data-tour-summary-cash="${denomination}"]`)
      ?.textContent;
  const note = () =>
    dialog()!.querySelector('[data-tour-summary-note="largest-banknote"]');
  const select = () =>
    screen.getByRole("combobox", { name: "サマリーで使う紙幣" });

  it("初めは一万円札まで使い、7,000円は五千円札1枚と千円札2枚になる", () => {
    const { show } = setup({ mode: "edit" });
    expect(select()).toHaveValue("10000");

    show({ mode: "execute", items: SEVEN_THOUSAND });
    expect(cash(5000)).toBe("五千円札1 枚");
    expect(cash(1000)).toBe("千円札2 枚");
    expect(note()).toBeNull();
  });

  it("「千円札まで」を選ぶと保存され、7,000円は千円札7枚になる", () => {
    const { show, values } = setup({ mode: "edit" });
    act(() => {
      fireEvent.change(select(), { target: { value: "1000" } });
    });
    expect(values.get(TOUR_SUMMARY_LARGEST_BANKNOTE_STORAGE_KEY)).toBe("1000");

    show({ mode: "execute", items: SEVEN_THOUSAND });
    expect(cash(5000)).toBeUndefined();
    expect(cash(1000)).toBe("千円札7 枚");
    expect(note()).toHaveTextContent("紙幣は、千円札までを使います。");
    const row = dialog()!.querySelector('[data-tour-summary-row="cost"] dd');
    expect(row?.textContent).toBe("¥7,000");
  });

  it("サマリーを出したまま上限を変えると、枚数が変わる", () => {
    const { show } = setup({ mode: "edit" });
    show({ mode: "execute", items: SEVEN_THOUSAND });
    expect(cash(5000)).toBe("五千円札1 枚");

    act(() => {
      fireEvent.change(select(), { target: { value: "1000" } });
    });
    expect(cash(5000)).toBeUndefined();
    expect(cash(1000)).toBe("千円札7 枚");
  });

  it("保存した上限で始まる。選べない値が保存されていたら、一万円札までにする", () => {
    const saved = setup(
      { mode: "edit" },
      { [TOUR_SUMMARY_LARGEST_BANKNOTE_STORAGE_KEY]: "5000" },
    );
    expect(select()).toHaveValue("5000");
    saved.unmount();

    setup(
      { mode: "edit" },
      { [TOUR_SUMMARY_LARGEST_BANKNOTE_STORAGE_KEY]: "2000" },
    );
    expect(select()).toHaveValue("10000");
  });
});

describe("巡回のサマリーを出さなくする方法", () => {
  it("自動表示が OFF なら出さない。手動では開ける", () => {
    const { show } = setup(
      { mode: "edit" },
      { [TOUR_SUMMARY_AUTO_SHOW_STORAGE_KEY]: "false" },
    );
    show({ mode: "execute" });
    expect(dialog()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "手動で開く" }));
    expect(dialog()).not.toBeNull();
  });

  it("編集モードでは、手動で開く入口が無い", () => {
    setup({ mode: "edit" });
    expect(screen.getByRole("button", { name: "手動で開く" })).toBeDisabled();
  });

  it("「1時間」を押すと閉じて、1時間は自動で出さない。過ぎると、また出る", () => {
    const { show, clock, values } = setup({ mode: "edit" });
    show({ mode: "execute" });
    fireEvent.click(
      within(dialog()!).getByRole("button", {
        name: "1時間、自動で表示しない",
      }),
    );
    expect(dialog()).toBeNull();
    expect(values.get(TOUR_SUMMARY_SNOOZE_UNTIL_STORAGE_KEY)).toBe(
      String(NOON + 60 * 60 * 1000),
    );

    clock.now = NOON + 59 * 60 * 1000;
    show({ mode: "focus" });
    expect(dialog()).toBeNull();

    clock.now = NOON + 60 * 60 * 1000;
    show({ mode: "execute" });
    expect(dialog()).not.toBeNull();
  });

  it("「今日中」は、日付が変わるまで止める", () => {
    expect(tourSummarySnoozeDeadline("today", NOON)).toBe(
      new Date(2026, 11, 25, 0, 0, 0).getTime(),
    );
    expect(tourSummarySnoozeDeadline("3h", NOON)).toBe(
      NOON + 3 * 60 * 60 * 1000,
    );
  });

  it("止めている間に手動で開くと、期限と「止めるのをやめる」が出る", () => {
    const { show } = setup(
      { mode: "edit" },
      {
        [TOUR_SUMMARY_SNOOZE_UNTIL_STORAGE_KEY]: String(
          new Date(2099, 0, 1, 14, 5, 0).getTime(),
        ),
      },
    );
    show({ mode: "execute" });
    expect(dialog()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "手動で開く" }));
    const shown = within(dialog()!);
    expect(
      shown.getByText("自動の表示は、14:05 まで止めています。"),
    ).toBeInTheDocument();
    fireEvent.click(shown.getByRole("button", { name: "止めるのをやめる" }));
    expect(
      shown.getByRole("group", { name: "しばらく自動で表示しない" }),
    ).toBeInTheDocument();
    close();

    show({ mode: "focus" });
    expect(dialog()).not.toBeNull();
  });

  it("表示設定の切り替えで、自動表示を止められる", () => {
    const { show, values } = setup({ mode: "edit" });
    const toggle = screen.getByRole("checkbox", {
      name: /巡回を始めるときにサマリーを表示する/,
    });
    expect(toggle).toBeChecked();

    act(() => {
      fireEvent.click(toggle);
    });
    expect(values.get(TOUR_SUMMARY_AUTO_SHOW_STORAGE_KEY)).toBe("false");

    show({ mode: "execute" });
    expect(dialog()).toBeNull();
  });
});
