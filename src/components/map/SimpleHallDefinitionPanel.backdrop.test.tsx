// @vitest-environment jsdom
import { fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HallDefinition } from "../../types/map";
import type { MapEditorSession } from "../../features/map/domain/mapEditorSession";
import type {
  HallEditorSave,
  HallEditorSync,
} from "../../app/ports/HallEditorCommandPort";
import { encodeHallRef } from "../../features/consistency/domain/projection";
import { BACKDROP_DISMISS_CONFIRM_MESSAGE } from "../../hooks/useBackdropDismiss";
import SimpleHallDefinitionPanel from "./SimpleHallDefinitionPanel";

const hall: HallDefinition = {
  id: encodeHallRef({ kind: "simple", dayKey: "1日目", hallId: "same" }),
  name: "東館",
  color: "#FFE0B2",
  vertices: [],
  blockNames: ["A"],
};
const session: MapEditorSession = {
  sessionId: "editor-owner",
  eventName: "イベント",
  eventGeneration: 0,
  day: "1日目",
  mapKey: "__MAPLESS__:1日目",
  editorKind: "simple-hall-definition",
};

function setup() {
  const onClose = vi.fn();
  const view = render(
    <SimpleHallDefinitionPanel
      isOpen
      session={session}
      onClose={onClose}
      halls={[hall]}
      onUpdateHalls={vi.fn<HallEditorSave>()}
      onSyncToOtherDates={vi.fn<HallEditorSync>()}
      availableBlocks={["A", "B"]}
      activeEventDate="1日目"
      eventDates={["1日目"]}
    />,
  );
  const backdrop = view.getByTestId("simple-hall-definition-layer");
  /** 暗い部分で押し始め、暗い部分で離す。 */
  const pressBackdrop = () => {
    fireEvent.pointerDown(backdrop);
    fireEvent.mouseDown(backdrop);
    fireEvent.pointerUp(backdrop);
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
  };
  const addHall = (name: string) => {
    fireEvent.click(view.getByRole("button", { name: "+ 新規" }));
    fireEvent.change(view.getByRole("textbox"), { target: { value: name } });
    fireEvent.click(view.getByRole("button", { name: "確定" }));
  };
  return { ...view, onClose, backdrop, pressBackdrop, addHall };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("simple hall definition panel: pressing outside the panel", () => {
  it("closes without asking when nothing was changed", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const view = setup();
    view.pressBackdrop();
    expect(confirm).not.toHaveBeenCalled();
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before closing when a hall was added but not saved", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const view = setup();
    view.addHall("西館");
    view.pressBackdrop();
    expect(confirm).toHaveBeenCalledWith(BACKDROP_DISMISS_CONFIRM_MESSAGE);
    expect(view.onClose).not.toHaveBeenCalled();
    // 断った後も、足したホールは一覧に残る。
    expect(view.getByText("西館")).toBeTruthy();

    confirm.mockReturnValue(true);
    view.pressBackdrop();
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before closing while a hall is being edited with new input", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const view = setup();
    fireEvent.click(view.getByRole("button", { name: "+ 新規" }));
    fireEvent.change(view.getByRole("textbox"), {
      target: { value: "入力の途中" },
    });
    view.pressBackdrop();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(view.onClose).not.toHaveBeenCalled();
    expect(view.getByRole("textbox")).toHaveValue("入力の途中");
  });

  it("does not ask when an edit screen was opened without any input", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const view = setup();
    fireEvent.click(view.getByRole("button", { name: "+ 新規" }));
    view.pressBackdrop();
    expect(confirm).not.toHaveBeenCalled();
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open when the press started inside the panel", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const view = setup();
    view.addHall("西館");
    const dialog = view.getByRole("dialog");
    fireEvent.pointerDown(dialog);
    fireEvent.mouseDown(dialog);
    fireEvent.pointerUp(view.backdrop);
    fireEvent.mouseUp(view.backdrop);
    fireEvent.click(view.backdrop);
    expect(confirm).not.toHaveBeenCalled();
    expect(view.onClose).not.toHaveBeenCalled();
  });
});
