// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ImportScreen from "./ImportScreen";

// 機能間の不整合の調査（2026-12-01）15番：
// 日付タブの横の「アイテム追加」で、参加日の初期値を表示していた日にする。
type Props = ComponentProps<typeof ImportScreen>;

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
  render(<ImportScreen {...props} />);
  return { onBulkAdd };
};

const fillCircleAndSubmit = () => {
  fireEvent.change(
    screen.getByRole("textbox", { name: "サークル名（必須）" }),
    {
      target: { value: "サークル" },
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "リストに追加" }));
};

const optionValues = () =>
  Array.from(
    screen.getByLabelText<HTMLSelectElement>("参加日").options,
    (option) => option.value,
  );

afterEach(() => vi.restoreAllMocks());

describe("ImportScreen の参加日の初期値", () => {
  it("2日目から開いた場合は2日目で登録する", async () => {
    const { onBulkAdd } = setup({
      defaultEventDate: "2日目",
      eventDateOptions: ["1日目", "2日目"],
    });
    expect(screen.getByLabelText("参加日")).toHaveValue("2日目");
    fillCircleAndSubmit();
    await waitFor(() => expect(onBulkAdd).toHaveBeenCalledOnce());
    expect(onBulkAdd.mock.calls[0][1][0].eventDate).toBe("2日目");
  });

  it("独自の日付名から開いた場合は、その名前を選択肢に加えて選んだ状態にする", async () => {
    const { onBulkAdd } = setup({
      defaultEventDate: "12/31",
      eventDateOptions: ["12/30", "12/31"],
    });
    expect(screen.getByLabelText("参加日").tagName).toBe("SELECT");
    expect(screen.getByLabelText("参加日")).toHaveValue("12/31");
    expect(optionValues()).toEqual([
      "1日目",
      "2日目",
      "3日目",
      "4日目",
      "12/30",
      "12/31",
      "__custom__",
    ]);
    fillCircleAndSubmit();
    await waitFor(() => expect(onBulkAdd).toHaveBeenCalledOnce());
    expect(onBulkAdd.mock.calls[0][1][0].eventDate).toBe("12/31");
  });

  it("選択肢に無い名前は任意入力に入れた状態で開く", () => {
    setup({ defaultEventDate: "前夜祭", eventDateOptions: [] });
    const input = screen.getByLabelText("参加日");
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveValue("前夜祭");
  });

  it("渡された日が無い場合は従来どおり1日目", async () => {
    const { onBulkAdd } = setup({ eventDateOptions: ["2日目"] });
    expect(screen.getByLabelText("参加日")).toHaveValue("1日目");
    fillCircleAndSubmit();
    await waitFor(() => expect(onBulkAdd).toHaveBeenCalledOnce());
    expect(onBulkAdd.mock.calls[0][1][0].eventDate).toBe("1日目");
  });

  it("保存後の入力欄の初期化でも、表示していた日へ戻す", async () => {
    const { onBulkAdd } = setup({
      defaultEventDate: "12/30",
      eventDateOptions: ["12/30"],
    });
    fireEvent.change(screen.getByLabelText("参加日"), {
      target: { value: "2日目" },
    });
    fillCircleAndSubmit();
    await waitFor(() => expect(onBulkAdd).toHaveBeenCalledOnce());
    expect(onBulkAdd.mock.calls[0][1][0].eventDate).toBe("2日目");
    await waitFor(() =>
      expect(
        screen.getByRole("textbox", { name: "サークル名（必須）" }),
      ).toHaveValue(""),
    );
    expect(screen.getByLabelText("参加日")).toHaveValue("12/30");
  });

  it("マップなどからの初期値（newItemDefaults）は従来どおり優先する", () => {
    setup({
      defaultEventDate: "2日目",
      eventDateOptions: ["1日目", "2日目", "12/30"],
      newItemDefaults: { eventDate: "12/30", block: "A", number: "01" },
      onClearNewItemDefaults: vi.fn(),
    });
    const input = screen.getByLabelText("参加日");
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveValue("12/30");
    expect(screen.getByLabelText("ブロック")).toHaveValue("A");
  });
});
