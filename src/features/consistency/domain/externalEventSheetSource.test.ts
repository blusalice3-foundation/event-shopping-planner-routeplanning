import { describe, expect, it } from "vitest";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import {
  planExternalEventSheetSource,
  readExternalEventSheetSource,
} from "./externalEventSheetSource";

const SHEET = {
  spreadsheetUrl: "https://docs.google.com/spreadsheets/d/abc/edit",
  spreadsheetSheetName: "1日目",
  lastImportDate: "2026-12-05T08:42:00.000Z",
};
const NO_SHEET = {
  spreadsheetUrl: "",
  spreadsheetSheetName: "",
  lastImportDate: "",
};

const snapshot = (
  eventMetadata: Record<string, unknown> = {},
): PersistenceSnapshot => ({
  eventLists: { 即売会: [], 別のイベント: [] },
  eventMetadata,
  executeModeItems: {},
  dayModes: {},
  mapData: {},
  mapRotationSettings: {},
  mapViewportSettings: {},
  routeSettings: {},
  hallDefinitions: {},
  hallRouteSettings: {},
  eventConsistency: {},
});

describe("where the sheet of an event is", () => {
  it("is read from the saved settings of the event", () => {
    expect(
      readExternalEventSheetSource(snapshot({ 即売会: SHEET }), "即売会"),
    ).toEqual(SHEET);
  });

  it("is empty for an event that was not made from a sheet", () => {
    expect(readExternalEventSheetSource(snapshot(), "即売会")).toEqual(
      NO_SHEET,
    );
    expect(
      readExternalEventSheetSource(snapshot({ 即売会: null }), "即売会"),
    ).toEqual(NO_SHEET);
  });

  it("is not read for an event that does not exist", () => {
    expect(
      readExternalEventSheetSource(snapshot({ 無い: SHEET }), "無い"),
    ).toBeNull();
  });
});

describe("bringing a received sheet source into an event", () => {
  it("writes the three values of that event only", () => {
    const before = snapshot({ 別のイベント: { ...SHEET, lastImportDate: "" } });
    const plan = planExternalEventSheetSource(before, "即売会", SHEET);

    expect(plan.skipCommit).toBeUndefined();
    expect(plan.snapshot.eventMetadata).toEqual({
      即売会: SHEET,
      別のイベント: { ...SHEET, lastImportDate: "" },
    });
    expect(plan.snapshot.eventLists).toBe(before.eventLists);
  });

  it("keeps whatever else the settings of the event hold", () => {
    const plan = planExternalEventSheetSource(
      snapshot({ 即売会: { ...NO_SHEET, other: 1 } }),
      "即売会",
      SHEET,
    );
    expect(plan.snapshot.eventMetadata["即売会"]).toEqual({
      ...SHEET,
      other: 1,
    });
  });

  it("commits nothing when the values are the same", () => {
    const before = snapshot({ 即売会: SHEET });
    const plan = planExternalEventSheetSource(before, "即売会", { ...SHEET });
    expect(plan).toEqual({ snapshot: before, skipCommit: true });
  });

  it("commits nothing for an event that does not exist", () => {
    const before = snapshot();
    expect(planExternalEventSheetSource(before, "無い", SHEET)).toEqual({
      snapshot: before,
      skipCommit: true,
    });
  });
});
