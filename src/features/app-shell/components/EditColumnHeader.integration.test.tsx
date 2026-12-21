import { fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import EditColumnHeader from "./EditColumnHeader";

// 編集モードの列の見出しの折りたたみ
// （docs/edit-mode-column-scroll-plan-20261220.md の ECS-DEC-2〜5）。
describe("EditColumnHeader", () => {
  const renderHeader = (
    props: Partial<React.ComponentProps<typeof EditColumnHeader>> = {},
  ) =>
    render(
      <EditColumnHeader
        column="candidate"
        collapsed={false}
        onToggle={() => {}}
        layoutMode="pc"
        title="候補アイテム"
        shortTitle="候補"
        actions={<button type="button">スペース別</button>}
        {...props}
      >
        <p>このリストから選択したアイテムを実行リストへ移動します。</p>
        <button type="button">ブロックA</button>
      </EditColumnHeader>,
    );

  it("shows the name, the actions and the body while open", () => {
    renderHeader();

    const heading = screen.getByRole("heading", { name: "候補アイテム" });
    const toggle = within(heading).getByRole("button");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("title")).toBe("見出しを畳む");
    expect(screen.getByRole("button", { name: "スペース別" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "ブロックA" })).toBeTruthy();
    const body = document.getElementById(toggle.getAttribute("aria-controls")!);
    expect(body?.hidden).toBe(false);
    expect(body?.textContent).toContain("このリストから選択したアイテム");
  });

  it("leaves only the name and the open button while collapsed", () => {
    renderHeader({ collapsed: true });

    const toggle = within(screen.getByRole("heading")).getByRole("button");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.getAttribute("title")).toBe("見出しを開く");
    expect(toggle.textContent?.trim()).toBe("候補アイテム");
    expect(screen.queryByRole("button", { name: "スペース別" })).toBeNull();
    expect(screen.queryByRole("button", { name: "ブロックA" })).toBeNull();
    // 開閉の対象（aria-controls）は残し、中身だけを外す。
    const body = document.getElementById(toggle.getAttribute("aria-controls")!);
    expect(body?.hidden).toBe(true);
    expect(body?.childElementCount).toBe(0);
    expect(
      document
        .querySelector("[data-edit-column-header]")
        ?.getAttribute("data-collapsed"),
    ).toBe("true");
  });

  it("uses the short name only in smartphone mode while collapsed", () => {
    const { rerender } = renderHeader({
      collapsed: true,
      layoutMode: "smartphone",
    });
    expect(screen.getByRole("heading").textContent?.trim()).toBe("候補");

    rerender(
      <EditColumnHeader
        column="candidate"
        collapsed={false}
        onToggle={() => {}}
        layoutMode="smartphone"
        title="候補アイテム"
        shortTitle="候補"
      >
        <p>説明</p>
      </EditColumnHeader>,
    );
    expect(screen.getByRole("heading").textContent?.trim()).toBe(
      "候補アイテム",
    );
  });

  it("shows the notes (active filters) only on the collapsed row", () => {
    const collapsedNotes = [
      { key: "block-filter", text: "絞込 2", tone: "filter" as const },
      {
        key: "placement-filter",
        text: "他の人の分を隠し中",
        tone: "notice" as const,
      },
    ];
    const { unmount } = renderHeader({ collapsedNotes });
    expect(screen.queryByText("絞込 2")).toBeNull();
    expect(screen.queryByText("他の人の分を隠し中")).toBeNull();
    unmount();

    renderHeader({ collapsed: true, collapsedNotes });
    expect(screen.getByText("絞込 2")).toBeTruthy();
    expect(screen.getByText("他の人の分を隠し中")).toBeTruthy();
    // 読み上げ用の領域は置かない（AGENTS.md の 2026-12-16 の節）。
    expect(document.querySelector("[role=status], [aria-live]")).toBeNull();
  });

  it("asks to toggle when the name is pressed, open or collapsed", () => {
    const onToggle = vi.fn();
    const { unmount } = renderHeader({ onToggle });
    fireEvent.click(within(screen.getByRole("heading")).getByRole("button"));
    expect(onToggle).toHaveBeenCalledTimes(1);
    unmount();

    renderHeader({ onToggle, collapsed: true });
    fireEvent.click(within(screen.getByRole("heading")).getByRole("button"));
    expect(onToggle).toHaveBeenCalledTimes(2);
  });

  it("gives the two columns separate bodies", () => {
    render(
      <>
        <EditColumnHeader
          column="execute"
          collapsed
          onToggle={() => {}}
          layoutMode="pc"
          title="実行リストアイテム"
          shortTitle="実行リスト"
        >
          <p>実行の説明</p>
        </EditColumnHeader>
        <EditColumnHeader
          column="candidate"
          collapsed={false}
          onToggle={() => {}}
          layoutMode="pc"
          title="候補アイテム"
          shortTitle="候補"
        >
          <p>候補の説明</p>
        </EditColumnHeader>
      </>,
    );

    const [execute, candidate] = screen
      .getAllByRole("heading")
      .map((heading) => within(heading).getByRole("button"));
    expect(execute.getAttribute("aria-controls")).not.toBe(
      candidate.getAttribute("aria-controls"),
    );
    expect(execute.getAttribute("aria-expanded")).toBe("false");
    expect(candidate.getAttribute("aria-expanded")).toBe("true");
    expect(screen.queryByText("実行の説明")).toBeNull();
    expect(screen.getByText("候補の説明")).toBeTruthy();
  });
});
