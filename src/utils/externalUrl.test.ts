import { describe, expect, it } from "vitest";
import { externalUrlHref } from "./externalUrl";

describe("externalUrlHref", () => {
  it("opens an http or https URL as it is", () => {
    expect(externalUrlHref("https://example.com/a?b=1#c")).toBe(
      "https://example.com/a?b=1#c",
    );
    expect(externalUrlHref("http://example.com")).toBe("http://example.com");
    expect(externalUrlHref("HTTPS://Example.com")).toBe("HTTPS://Example.com");
    expect(externalUrlHref("  https://example.com  ")).toBe(
      "https://example.com",
    );
  });

  // 既存の動作：scheme の無い URL は、https:// を付けて開く。
  it("puts https:// in front of a URL without a scheme", () => {
    expect(externalUrlHref("example.com/page")).toBe(
      "https://example.com/page",
    );
    expect(externalUrlHref("www.example.com")).toBe("https://www.example.com");
    expect(externalUrlHref("x.com/サークル")).toBe("https://x.com/サークル");
  });

  it("opens a URL that starts with // as it is", () => {
    expect(externalUrlHref("//example.com/page")).toBe("//example.com/page");
  });

  it("makes no link of any other scheme", () => {
    for (const url of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      "  javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///C:/Windows/win.ini",
      "mailto:someone@example.com",
      "tel:0312345678",
      "ftp://example.com/file",
      "intent://scan/#Intent;scheme=zxing;end",
      "blob:https://example.com/1",
      // A host with a port reads as a scheme; it was never a working link.
      "example.com:8080/page",
    ])
      expect(externalUrlHref(url), url).toBeUndefined();
  });

  // browser は URL の途中の tab・改行と先頭の制御文字を捨てる。そう書いた scheme も link にしない。
  it("never yields a scheme other than http and https, however the URL is written", () => {
    for (const url of [
      "java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "\u0001javascript:alert(1)",
      "\u0000javascript:alert(1)",
      ":javascript:alert(1)",
      "1javascript:alert(1)",
    ]) {
      const href = externalUrlHref(url);
      expect(href, JSON.stringify(url)).toBeDefined();
      // What follows `https://` is a host for the browser, never a scheme.
      expect(href!.startsWith("https://"), JSON.stringify(url)).toBe(true);
    }
  });

  it("makes no link of an empty URL", () => {
    expect(externalUrlHref(undefined)).toBeUndefined();
    expect(externalUrlHref(null)).toBeUndefined();
    expect(externalUrlHref("")).toBeUndefined();
    expect(externalUrlHref("   ")).toBeUndefined();
  });
});
