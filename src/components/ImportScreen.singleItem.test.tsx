// @vitest-environment jsdom

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShoppingItem } from "../types/item";
import type { BulkImportResult } from "../types/import";
import ImportScreen from "./ImportScreen";

type Props = ComponentProps<typeof ImportScreen>;
const item: ShoppingItem = {
  id: "existing",
  circle: "",
  title: "既存タイトル",
  eventDate: "1日目",
  block: "A",
  number: "1",
  price: null,
  quantity: 1,
  purchaseStatus: "None",
  remarks: "保持する備考",
};
const setup = (overrides: Partial<Props> = {}) => {
  const onBulkAdd = vi.fn<Props["onBulkAdd"]>(async () => ({
    status: "saved",
  }));
  const props: Props = {
    activeEventName: "イベント",
    itemToEdit: null,
    onBulkAdd,
    onUpdateItem: vi.fn(),
    onDoneEditing: vi.fn(),
    ...overrides,
  };
  const view = render(<ImportScreen {...props} />);
  return { ...view, props, onBulkAdd };
};
const circle = () =>
  screen.getByRole("textbox", { name: "サークル名（必須）" });
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = () =>
  fireEvent.click(screen.getByRole("button", { name: "リストに追加" }));

afterEach(() => vi.restoreAllMocks());

describe("ImportScreen single item circle requirement", () => {
  it.each(["", "   ", "　　"])(
    "rejects a title-only item with circle %j, associates the error and retains all inputs",
    (value) => {
      const h = setup({
        newItemDefaults: { eventDate: "2日目", block: "東A", number: "12a" },
      });
      const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
      fireEvent.change(circle(), { target: { value } });
      change("タイトル", "保持するタイトル");
      change("備考", "保持するメモ");
      change("URL", "https://example.test");
      submit();
      expect(h.onBulkAdd).not.toHaveBeenCalled();
      expect(alert).not.toHaveBeenCalled();
      expect(circle()).toBeRequired();
      expect(circle()).toHaveAttribute("aria-invalid", "true");
      expect(circle()).toHaveAttribute("aria-describedby", "singleCircleError");
      expect(circle()).toHaveFocus();
      expect(screen.getByRole("alert")).toHaveTextContent(
        "サークル名を入力してください。",
      );
      expect(circle()).toHaveValue(value);
      expect(screen.getByLabelText("タイトル")).toHaveValue("保持するタイトル");
      expect(screen.getByLabelText("備考")).toHaveValue("保持するメモ");
      expect(screen.getByLabelText("URL")).toHaveValue("https://example.test");
      expect(screen.getByLabelText("参加日")).toHaveValue("2日目");
      expect(screen.getByLabelText("ブロック")).toHaveValue("東A");
      expect(screen.getByLabelText("ナンバー")).toHaveValue("12a");
      change("タイトル", "次のタイトル");
      expect(screen.getByRole("alert")).toBeVisible();
      fireEvent.change(circle(), { target: { value: "　日本語サークル　" } });
      expect(circle()).toHaveValue("　日本語サークル　");
      expect(circle()).not.toHaveAttribute("aria-invalid");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("accepts a Japanese circle without a title and resets only after a saved result", async () => {
    const h = setup({
      newItemDefaults: { eventDate: "2日目", block: "東A", number: "12a" },
    });
    submit();
    fireEvent.change(circle(), { target: { value: "　日本語サークル　" } });
    change("備考", " メモ ");
    change("URL", "https://example.test/item");
    submit();
    await waitFor(() => expect(h.onBulkAdd).toHaveBeenCalledOnce());
    expect(h.onBulkAdd.mock.calls[0]).toEqual([
      "イベント",
      [
        {
          circle: "日本語サークル",
          title: "",
          eventDate: "2日目",
          block: "東A",
          number: "12a",
          // 価格を入れていないので、価格未定（監査 2026-12-27 の5番）。
          price: null,
          quantity: 1,
          remarks: "メモ",
          url: "https://example.test/item",
        },
      ],
      expect.objectContaining({
        source: "app",
        request: expect.objectContaining({ isCurrent: expect.any(Function) }),
      }),
    ]);
    await waitFor(() => expect(circle()).toHaveValue(""));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // 監査 5番（2026-12-27）：価格の欄は、始めから空にする。触らずに足した品目は
  // 価格未定で、0円は、利用者が選ぶか入れたときだけ。
  const addWithPrice = async (enter?: () => void) => {
    const h = setup();
    expect(screen.getByLabelText("頒布価格")).toHaveValue("");
    expect(screen.getByLabelText("クイック選択")).toHaveValue("");
    fireEvent.change(circle(), { target: { value: "価格の確認" } });
    enter?.();
    submit();
    await waitFor(() => expect(h.onBulkAdd).toHaveBeenCalledOnce());
    return h.onBulkAdd.mock.calls[0][1][0].price;
  };

  it("adds an item without a price when the price field was not touched", async () => {
    expect(await addWithPrice()).toBeNull();
  });

  it("adds an item for 0 yen when the user typed 0", async () => {
    expect(await addWithPrice(() => change("頒布価格", "0"))).toBe(0);
  });

  it("adds an item for 0 yen when the user picked 0円", async () => {
    expect(await addWithPrice(() => change("クイック選択", "0"))).toBe(0);
  });

  // 監査 9番（2026-12-26）：訪問先は「日・スペース・優先度」で決まる。地図のセルと集中モード
  // からの追加と同じく、同じスペースの品目がそろって持つ優先度を引き継ぐ。
  const addToSpace = async (
    existingItems: ShoppingItem[],
    target = { eventDate: "1日目", block: "A", number: "01a" },
  ) => {
    const h = setup({ existingItems, newItemDefaults: target });
    fireEvent.change(circle(), { target: { value: "追加サークル" } });
    submit();
    await waitFor(() => expect(h.onBulkAdd).toHaveBeenCalledOnce());
    return h.onBulkAdd.mock.calls[0][1][0];
  };
  const inSpace = (
    id: string,
    priorityLevel?: ShoppingItem["priorityLevel"],
    number = "01a",
  ): ShoppingItem => ({
    ...item,
    id,
    circle: "既存サークル",
    number,
    ...(priorityLevel ? { priorityLevel } : {}),
  });

  it.each(["priority", "highest"] as const)(
    "takes over the %s level of the items already in the same space",
    async (level) => {
      const added = await addToSpace([
        inSpace("a", level),
        inSpace("b", level),
        inSpace("other", undefined, "02a"),
      ]);
      expect(added.priorityLevel).toBe(level);
    },
  );

  it("matches the space the way a visit is matched (width and case)", async () => {
    const added = await addToSpace([inSpace("a", "priority")], {
      eventDate: "1日目",
      block: "Ａ",
      number: "01A",
    });
    expect(added.priorityLevel).toBe("priority");
  });

  it.each([
    ["the space has no items", [inSpace("other", "priority", "02a")]],
    ["the items there have no priority", [inSpace("a"), inSpace("b", "none")]],
    [
      "the items there disagree",
      [inSpace("a", "priority"), inSpace("b", "highest")],
    ],
    [
      "the same space is on another day",
      [{ ...inSpace("a", "priority"), eventDate: "2日目" }],
    ],
  ] as const)("adds no priority when %s", async (_name, existingItems) => {
    const added = await addToSpace([...existingItems]);
    expect(added).not.toHaveProperty("priorityLevel");
  });

  it("keeps the existing title-only edit condition and does not add a single-item requirement to a new import", async () => {
    const h = setup({ itemToEdit: item });
    const input = screen.getByRole("textbox", {
      name: "サークル名",
    });
    expect(input).not.toBeRequired();
    expect(screen.queryByText("サークル名（必須）")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "アイテムを更新" }));
    expect(h.props.onUpdateItem).toHaveBeenCalledWith(item);
    expect(h.onBulkAdd).not.toHaveBeenCalled();
    h.rerender(
      <ImportScreen {...h.props} activeEventName={null} itemToEdit={null} />,
    );
    expect(
      screen.queryByRole("textbox", {
        name: "サークル名（必須）",
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("M列 サークル名")).not.toBeRequired();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["event", "edit", "new", "map"] as const)(
    "clears the local error when the %s target or input mode changes",
    (target) => {
      const h = setup();
      submit();
      expect(screen.getByRole("alert")).toBeVisible();
      const next: Props = {
        ...h.props,
        ...(target === "event" ? { activeEventName: "別イベント" } : {}),
        ...(target === "edit" ? { itemToEdit: item } : {}),
        ...(target === "new" ? { activeEventName: null } : {}),
        ...(target === "map"
          ? { newItemDefaults: { eventDate: "3日目", block: "B", number: "3" } }
          : {}),
      };
      h.rerender(<ImportScreen {...next} />);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(h.onBulkAdd).not.toHaveBeenCalled();
      if (target === "map") {
        expect(screen.getByLabelText("参加日")).toHaveValue("3日目");
        expect(screen.getByLabelText("ブロック")).toHaveValue("B");
        expect(screen.getByLabelText("ナンバー")).toHaveValue("3");
      }
    },
  );

  it.each(["cancelled", "failed"] as const)(
    "retains input after %s, prevents a duplicate pending submission and allows retry",
    async (status) => {
      let finish!: (value: BulkImportResult) => void;
      const add = vi
        .fn<Props["onBulkAdd"]>()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finish = resolve;
            }),
        )
        .mockResolvedValue({ status: "saved" });
      setup({ onBulkAdd: add });
      fireEvent.change(circle(), { target: { value: "日本語サークル" } });
      change("備考", "保持するメモ");
      submit();
      submit();
      expect(add).toHaveBeenCalledOnce();
      await act(async () => finish({ status }));
      expect(circle()).toHaveValue("日本語サークル");
      expect(screen.getByLabelText("備考")).toHaveValue("保持するメモ");
      submit();
      await waitFor(() => expect(add).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(circle()).toHaveValue(""));
    },
  );

  it("keeps newer input when an older pending submission succeeds", async () => {
    let finish!: (value: BulkImportResult) => void;
    const add = vi.fn<Props["onBulkAdd"]>(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    setup({ onBulkAdd: add });
    fireEvent.change(circle(), { target: { value: "保存対象" } });
    submit();
    const request = add.mock.calls[0][2]!.request!;
    expect(request.isCurrent!()).toBe(true);
    fireEvent.change(circle(), { target: { value: "次の入力" } });
    change("タイトル", "次のタイトル");
    expect(request.isCurrent!()).toBe(false);
    await act(async () => finish({ status: "saved" }));
    expect(circle()).toHaveValue("次の入力");
    expect(screen.getByLabelText("タイトル")).toHaveValue("次のタイトル");
    expect(add).toHaveBeenCalledOnce();
  });
});
