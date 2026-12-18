// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ExportOptionsDialog from "./ExportOptionsDialog";
import type {
  ContentManifest,
  WorkbookContentSection,
} from "../xlsx/domain/consistencyWorkbook";
import type { ExportOptions } from "../types/export";

describe("ExportOptionsDialog", () => {
  it("ブロック定義の無効な選択肢を表示せず、マップ選択だけを渡す", () => {
    const onExport = vi.fn();
    render(
      <ExportOptionsDialog
        isOpen
        onClose={vi.fn()}
        onExport={onExport}
        hasMapData
      />,
    );

    expect(screen.queryByText(/ブロック定義/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "エクスポート" }));

    expect(onExport).toHaveBeenCalledWith({
      includeItems: true,
      includeLayoutInfo: true,
      includeMapData: true,
      includeRouteInfo: true,
      format: "full",
    });
  });

  it("簡易版ではマップを含めない", () => {
    const onExport = vi.fn();
    render(
      <ExportOptionsDialog
        isOpen
        onClose={vi.fn()}
        onExport={onExport}
        hasMapData
      />,
    );

    fireEvent.click(screen.getByLabelText(/簡易版/));
    fireEvent.click(screen.getByRole("button", { name: "エクスポート" }));

    expect(onExport).toHaveBeenCalledWith(
      expect.objectContaining({
        includeMapData: false,
        format: "simple",
      }),
    );
  });
});

describe("ExportOptionsDialog の内訳の計算", () => {
  const sectionNames: WorkbookContentSection[] = [
    "items",
    "metadata",
    "layout",
    "maps",
    "mapSettings",
    "blockDetectionSettings",
    "selectedMaps",
    "simpleHalls",
    "mapHalls",
    "maplessAssignments",
    "mapAssignments",
    "maplessOrder",
    "mapOrder",
    "maplessVisits",
    "mapVisits",
    "routes",
    "legacyPending",
  ];
  // マップを外した組み合わせだけ、図面2件を省略する内訳を返す。
  const manifestFor = (options: ExportOptions): ContentManifest => ({
    schemaVersion: 1,
    options: { ...options },
    sections: Object.fromEntries(
      sectionNames.map((name) => [
        name,
        {
          included: name !== "maps" || options.includeMapData,
          count: name === "items" ? 3 : name === "maps" ? 2 : 0,
        },
      ]),
    ) as ContentManifest["sections"],
    omissions: options.includeMapData
      ? []
      : [{ section: "maps", count: 2, reason: "省略の理由" }],
    requiredSheets: ["アイテムデータ"],
    records: [],
  });
  const dialog = (
    previewManifest: (options: ExportOptions) => ContentManifest,
  ) => (
    <ExportOptionsDialog
      isOpen
      onClose={vi.fn()}
      onExport={vi.fn()}
      hasMapData
      previewManifest={previewManifest}
    />
  );
  const mapCheckbox = () =>
    screen.getByLabelText("マップ・表示位置・ブロック検出設定");
  const exportButton = () =>
    screen.getByRole("button", { name: "エクスポート" });

  it("同じ組み合わせのまま描画し直しても、内訳を計算し直さない", () => {
    const previewManifest = vi.fn(manifestFor);
    const { rerender, container } = render(dialog(previewManifest));
    const full: ExportOptions = {
      includeItems: true,
      includeLayoutInfo: true,
      includeMapData: true,
      includeRouteInfo: true,
      format: "full",
    };
    expect(previewManifest).toHaveBeenCalledTimes(1);
    expect(previewManifest).toHaveBeenLastCalledWith(full);
    expect(screen.getByText("省略される保存情報はありません")).toBeVisible();
    expect(container.querySelector("details")).not.toHaveAttribute("open");

    rerender(dialog(previewManifest));
    rerender(dialog(previewManifest));
    expect(previewManifest).toHaveBeenCalledTimes(1);

    fireEvent.click(mapCheckbox());
    expect(previewManifest).toHaveBeenCalledTimes(2);
    expect(previewManifest).toHaveBeenLastCalledWith({
      ...full,
      includeMapData: false,
    });
    expect(screen.getByText("省略する情報が 1 種類あります")).toBeVisible();
    expect(container.querySelector("details")).toHaveAttribute("open");
    expect(screen.getByText("アイテム: 3件")).toBeVisible();
    expect(screen.getByText("図面: 2件 — 省略の理由")).toBeVisible();

    rerender(dialog(previewManifest));
    expect(previewManifest).toHaveBeenCalledTimes(2);
    expect(exportButton()).toBeEnabled();
  });

  it("計算の元が替わったら、同じ組み合わせでも計算し直す", () => {
    const first = vi.fn(manifestFor);
    const second = vi.fn(manifestFor);
    const { rerender } = render(dialog(first));
    rerender(dialog(second));
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("エラーになる組み合わせへ戻ると、同じエラーを表示してエクスポートを押せない", () => {
    const previewManifest = vi.fn((options: ExportOptions) => {
      if (options.includeMapData) throw new Error("マップの検査のエラー");
      return manifestFor(options);
    });
    const { rerender, container } = render(dialog(previewManifest));
    const expectError = () => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "マップの検査のエラー",
      );
      expect(container.querySelector("details")).toBeNull();
      expect(exportButton()).toBeDisabled();
    };
    expectError();
    rerender(dialog(previewManifest));
    expectError();
    expect(previewManifest).toHaveBeenCalledTimes(1);

    fireEvent.click(mapCheckbox());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(container.querySelector("details")).not.toBeNull();
    expect(exportButton()).toBeEnabled();

    fireEvent.click(mapCheckbox());
    expectError();
    expect(previewManifest).toHaveBeenCalledTimes(3);
  });

  it("Error 以外が投げられたときは、既定の文言を表示する", () => {
    render(
      dialog(() => {
        throw "not an error";
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "出力範囲を確認できません。",
    );
    expect(exportButton()).toBeDisabled();
  });
});
