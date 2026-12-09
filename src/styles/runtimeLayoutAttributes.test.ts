// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import {
  clearAppHeaderHeightAttribute,
  clearFooterHeightAttribute,
  setAppHeaderHeightAttribute,
  setFooterHeightAttribute,
} from "./runtimeLayoutAttributes";

describe("runtime layout attributes", () => {
  const owners = ["summary", "focus"];

  afterEach(() => {
    owners.forEach(clearFooterHeightAttribute);
    owners.forEach(clearAppHeaderHeightAttribute);
    delete document.documentElement.dataset.footerHeight;
    delete document.documentElement.dataset.appHeaderHeight;
  });

  it("publishes the most recently measured footer without a style mutation", () => {
    setFooterHeightAttribute("summary", 72);
    expect(document.documentElement).toHaveAttribute(
      "data-footer-height",
      "72px",
    );

    setFooterHeightAttribute("focus", 104.5);
    expect(document.documentElement).toHaveAttribute(
      "data-footer-height",
      "104.5px",
    );
    expect(document.documentElement.getAttribute("style")).toBeNull();

    clearFooterHeightAttribute("focus");
    expect(document.documentElement).toHaveAttribute(
      "data-footer-height",
      "72px",
    );
  });

  it("removes the attribute when the final owner unmounts", () => {
    setFooterHeightAttribute("summary", -10);
    expect(document.documentElement).toHaveAttribute(
      "data-footer-height",
      "0px",
    );

    clearFooterHeightAttribute("summary");
    expect(document.documentElement).not.toHaveAttribute("data-footer-height");
  });

  it("publishes the measured application header height", () => {
    setAppHeaderHeightAttribute("summary", 96);
    expect(document.documentElement).toHaveAttribute(
      "data-app-header-height",
      "96px",
    );

    setAppHeaderHeightAttribute("focus", 128.5);
    expect(document.documentElement).toHaveAttribute(
      "data-app-header-height",
      "128.5px",
    );
    expect(document.documentElement.getAttribute("style")).toBeNull();

    clearAppHeaderHeightAttribute("focus");
    expect(document.documentElement).toHaveAttribute(
      "data-app-header-height",
      "96px",
    );
  });

  // 段階14: この属性を書くたびに、文書全体のスタイルが計算し直される。
  // 値が変わらないときは、書かない。最後に残る属性は、変更前と同じである。
  it("値が変わらないときは、属性を書き直さない", async () => {
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((list) => records.push(...list));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeOldValue: true,
    });
    const flush = async () => {
      await Promise.resolve();
      records.push(...observer.takeRecords());
      return records.splice(0).map((record) => record.attributeName);
    };

    setAppHeaderHeightAttribute("summary", 96);
    setFooterHeightAttribute("summary", 72);
    expect(await flush()).toEqual([
      "data-app-header-height",
      "data-footer-height",
    ]);

    // 同じ高さの測り直し。
    setAppHeaderHeightAttribute("summary", 96);
    setFooterHeightAttribute("summary", 72);
    // 別の持ち主が、同じ高さを知らせる。
    setAppHeaderHeightAttribute("focus", 96);
    setFooterHeightAttribute("focus", 72);
    // 持ち主が1つ減っても、値は同じ。
    clearAppHeaderHeightAttribute("focus");
    clearFooterHeightAttribute("focus");
    // 属性が無いときの取り消し。
    clearAppHeaderHeightAttribute("nobody");
    expect(await flush()).toEqual([]);
    expect(document.documentElement).toHaveAttribute(
      "data-app-header-height",
      "96px",
    );
    expect(document.documentElement).toHaveAttribute(
      "data-footer-height",
      "72px",
    );

    // 値が変わるとき、最後の持ち主が居なくなるときは、変更前と同じく書く。
    setAppHeaderHeightAttribute("summary", 120);
    clearFooterHeightAttribute("summary");
    expect(await flush()).toEqual([
      "data-app-header-height",
      "data-footer-height",
    ]);
    expect(document.documentElement).toHaveAttribute(
      "data-app-header-height",
      "120px",
    );
    expect(document.documentElement).not.toHaveAttribute("data-footer-height");
    observer.disconnect();
  });
});
