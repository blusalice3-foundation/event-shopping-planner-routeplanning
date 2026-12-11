import { describe, expect, it } from "vitest";
import policy from "../../config/csp-policy.json";

describe("CSP policy safety floor", () => {
  it("keeps script and style element sources free of broad inline/eval tokens", () => {
    expect(policy.directives["script-src"]).toEqual(["'self'"]);
    expect(policy.directives["style-src-elem"]).toEqual(["'self'"]);
    expect(policy.directives["worker-src"]).toEqual(["'self'"]);
    // 共有（Firebase）の通信先は、確定した3つだけを足す（docs/sharing-feature-design.md 7.5）。
    expect(policy.directives["connect-src"]).toEqual([
      "'self'",
      "https://firestore.googleapis.com",
      "https://identitytoolkit.googleapis.com",
      "https://securetoken.googleapis.com",
    ]);
    // Googleのloginへは画面全体で移るので、script・frameの許可は増やさない。
    expect(policy.directives["script-src"]).toEqual(["'self'"]);
    expect("frame-src" in policy.directives).toBe(false);
    expect(policy.directives["script-src"]).not.toContain("'unsafe-inline'");
    expect(policy.directives["script-src"]).not.toContain("'unsafe-eval'");
  });

  it("forbids inline style attributes after the P8 migration", () => {
    expect(policy.directives["style-src-attr"]).toEqual(["'none'"]);
    expect(policy.directives["style-src-attr"]).not.toContain(
      "'unsafe-inline'",
    );
    expect(policy.temporaryExceptions).toEqual([]);
  });

  it("keeps reporting same-origin and includes the required security headers", () => {
    expect(policy.reportEndpoint).toBe("/api/csp-report");
    expect(policy.directives["report-uri"]).toEqual(["/api/csp-report"]);
    expect(policy.securityHeaders).toMatchObject({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
  });
});
