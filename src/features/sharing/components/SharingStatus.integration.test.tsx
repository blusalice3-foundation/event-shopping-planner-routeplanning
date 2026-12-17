/**
 * The line above a shared event in a tab that may not edit it: another tab
 * holds the sharing, or another tab changed the room link of the event. One
 * line while it is closed; the explanation opens below it when asked for.
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import SharingStatus from "./SharingStatus";

const EVENT = "冬の即売会";
const READ_ONLY_DETAIL = `このタブでは「${EVENT}」を編集できません。表示が古い可能性があります。最新の内容は、共有を担当しているタブで確認するか、このタブを再読み込みしてください。`;
const RELOAD_DETAIL = `別のタブで「${EVENT}」の共有の結び付けが変わりました（名前の変更、削除など）。このタブの表示は古いため、編集できません。このタブを再読み込みしてください。`;

const toggle = () => screen.getByTestId("sharing-status-detail-toggle");
const detail = () => screen.getByTestId("sharing-status-detail");
const queryDetail = () => screen.queryByTestId("sharing-status-detail");

describe("in a tab that does not hold the sharing", () => {
  // lockを持たないtabでは「別のtabで共有中」と表示する。狭い画面を埋めないよう、1行にする。
  it("says in one line that the event is shared in another tab and cannot be edited", () => {
    render(<SharingStatus eventName={EVENT} />);
    const notice = screen.getByTestId("sharing-read-only-notice");
    expect(notice).toHaveTextContent(
      /^別のタブで共有中（編集できません）詳細$/,
    );
    expect(
      within(notice).getByText("別のタブで共有中（編集できません）").tagName,
    ).toBe("STRONG");
    // Closed at first: the explanation takes no room.
    expect(queryDetail()).toBeNull();
    expect(notice).not.toHaveTextContent(EVENT);
    expect(toggle()).toHaveAccessibleName("詳細");
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("sharing-reload-notice")).toBeNull();
    // Nothing is announced by itself (2026-12-16).
    expect(document.querySelector('[role="status"], [aria-live]')).toBeNull();
  });

  // 内容が古い可能性があることと、どうすればよいかは、開いた説明で示す。
  it("opens the explanation, with the name of the event, and closes it again", () => {
    render(<SharingStatus eventName={EVENT} />);
    const notice = screen.getByTestId("sharing-read-only-notice");
    const button = toggle();
    button.focus();
    fireEvent.click(button);
    expect(detail()).toHaveTextContent(READ_ONLY_DETAIL);
    expect(detail().textContent).toBe(READ_ONLY_DETAIL);
    expect(notice).toContainElement(detail());
    expect(toggle()).toBe(button);
    expect(button).toHaveAccessibleName("閉じる");
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).toHaveAttribute("aria-controls", detail().id);
    // The line itself stays as it is.
    expect(notice).toHaveTextContent("別のタブで共有中（編集できません）");
    expect(button).toHaveFocus();

    fireEvent.click(button);
    expect(queryDetail()).toBeNull();
    expect(button).toHaveAccessibleName("詳細");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveFocus();
  });
});

describe("in a tab whose event another tab renamed or deleted", () => {
  // 担当のtabが改名・削除したeventを、古い名前のまま表示しているtabでは、再読み込みを求める。
  it("says in one line that a reload is needed", () => {
    render(<SharingStatus eventName={EVENT} reloadNeeded />);
    const notice = screen.getByTestId("sharing-reload-notice");
    expect(notice).toHaveTextContent(
      /^再読み込みが必要（編集できません）詳細$/,
    );
    expect(queryDetail()).toBeNull();
    expect(toggle()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("sharing-read-only-notice")).toBeNull();
  });

  it("explains what changed and asks for a reload when opened", () => {
    render(<SharingStatus eventName={EVENT} reloadNeeded />);
    fireEvent.click(toggle());
    expect(detail().textContent).toBe(RELOAD_DETAIL);
    expect(screen.getByTestId("sharing-reload-notice")).toHaveTextContent(
      "再読み込みが必要（編集できません）",
    );
    expect(toggle()).toHaveAccessibleName("閉じる");
    expect(toggle()).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(toggle());
    expect(queryDetail()).toBeNull();
  });

  it("keeps the explanation open, in the words of the new state, when the state changes", () => {
    const { rerender } = render(<SharingStatus eventName={EVENT} />);
    fireEvent.click(toggle());
    expect(detail().textContent).toBe(READ_ONLY_DETAIL);

    rerender(<SharingStatus eventName={EVENT} reloadNeeded />);
    expect(screen.getByTestId("sharing-reload-notice")).toBeInTheDocument();
    expect(screen.queryByTestId("sharing-read-only-notice")).toBeNull();
    expect(detail().textContent).toBe(RELOAD_DETAIL);
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
  });
});

// 名前・役割・構造を、axeの規則で検査する（中程度以上の違反が0件）。
describe("the names and roles of the line", () => {
  it.each([
    ["closed", false],
    ["open", true],
  ])("have no violation while the explanation is %s", async (_name, open) => {
    render(
      <main>
        <SharingStatus eventName={EVENT} />
        <SharingStatus eventName={EVENT} reloadNeeded />
      </main>,
    );
    if (open)
      for (const button of screen.getAllByTestId(
        "sharing-status-detail-toggle",
      ))
        fireEvent.click(button);
    expect(screen.queryAllByTestId("sharing-status-detail")).toHaveLength(
      open ? 2 : 0,
    );
    const result = await axe.run(document.body, {
      resultTypes: ["violations"],
      rules: { "color-contrast": { enabled: false } },
    });
    expect(
      result.violations
        .filter(({ impact }) =>
          ["moderate", "serious", "critical"].includes(impact ?? ""),
        )
        .map(({ id, nodes }) => ({
          id,
          targets: nodes.map(({ target }) => target.join(" ")),
        })),
    ).toEqual([]);
  });
});
