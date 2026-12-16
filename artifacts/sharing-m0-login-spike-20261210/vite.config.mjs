// M0 spike: a stand-alone check page for the login method (design 7.1), the
// destinations the Firebase SDK talks to (design 7.5) and the rules access-call
// limits on a real Firestore (protocol 6.3). It is not part of the app build.
//
// The connection settings of the test project are read from a file OUTSIDE the
// repository (or from the environment) and the build output is written outside
// the repository too, so that no real value lands in the work tree.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");

const SETTING_NAMES = [
  "VITE_FIREBASE_API_KEY",
  "VITE_FIREBASE_AUTH_DOMAIN",
  "VITE_FIREBASE_PROJECT_ID",
  "VITE_FIREBASE_APP_ID",
  "VITE_SHARING_GOOGLE_CLIENT_ID",
];

const PORT = 4195;
const configPath =
  process.env.ESP_SHARING_TEST_CONFIG ??
  join(homedir(), "esp-sharing-test-firebase.env");
const outDir =
  process.env.ESP_SHARING_SPIKE_OUT ??
  join(tmpdir(), "esp-sharing-m0-login-spike-dist");
const resultsDir =
  process.env.ESP_SHARING_SPIKE_RESULTS ??
  join(tmpdir(), "esp-sharing-m0-login-spike-results");

/** Reads `NAME=value` lines. Values are never printed. */
function readSettings() {
  const values = {};
  if (existsSync(configPath)) {
    const text = readFileSync(configPath, "utf8").replace(/^﻿/, "");
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line === "" || line.startsWith("#")) continue;
      const at = line.indexOf("=");
      if (at <= 0) continue;
      const name = line.slice(0, at).trim();
      let value = line.slice(at + 1).trim();
      if (/^(".*"|'.*')$/.test(value)) value = value.slice(1, -1);
      if (SETTING_NAMES.includes(name)) values[name] = value;
    }
  }
  for (const name of SETTING_NAMES) {
    const fromEnv = process.env[name];
    if (typeof fromEnv === "string" && fromEnv !== "") values[name] = fromEnv;
  }
  return values;
}

/** The app's current policy plus the three destinations of design 7.5. */
function plannedCsp() {
  const policy = JSON.parse(
    readFileSync(join(repoRoot, "config/csp-policy.json"), "utf8"),
  );
  const directives = { ...policy.directives };
  delete directives["report-uri"];
  directives["connect-src"] = [
    ...directives["connect-src"],
    "https://firestore.googleapis.com",
    "https://identitytoolkit.googleapis.com",
    "https://securetoken.googleapis.com",
  ];
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(" ")}`)
    .join("; ");
}

/** Receives the result summary from the page and keeps it outside the repo. */
function resultSink() {
  return {
    name: "esp-sharing-spike-result-sink",
    configurePreviewServer(server) {
      server.middlewares.use("/__spike-result", (req, res) => {
        const finish = (status, body) => {
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(body));
        };
        if (req.method !== "POST") return finish(405, { ok: false });
        const chunks = [];
        let size = 0;
        req.on("data", (chunk) => {
          size += chunk.length;
          if (size <= 256 * 1024) chunks.push(chunk);
        });
        req.on("end", () => {
          if (size > 256 * 1024) return finish(413, { ok: false });
          try {
            const report = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            const id = String(report?.reportId ?? "");
            if (!/^[A-Za-z0-9_-]{8,40}$/.test(id))
              return finish(400, { ok: false });
            mkdirSync(resultsDir, { recursive: true });
            writeFileSync(
              join(resultsDir, `${id}.json`),
              `${JSON.stringify(report, null, 2)}\n`,
              "utf8",
            );
            return finish(200, { ok: true });
          } catch {
            return finish(400, { ok: false });
          }
        });
      });
    },
  };
}

export default defineConfig(({ command, isPreview }) => {
  const settings = readSettings();
  const missing = SETTING_NAMES.filter((name) => !settings[name]);
  if (command === "build" && !isPreview && missing.length > 0) {
    throw new Error(
      `Sharing spike: settings missing (${missing.join(", ")}). ` +
        `Put them as NAME=value lines in ${configPath}, or set them in the environment.`,
    );
  }
  return {
    root: here,
    // Reuse the app icons so that the page can be installed.
    publicDir: join(repoRoot, "public/icons"),
    // Nothing from the environment reaches the page except the `define` below.
    envPrefix: "__ESP_SPIKE_NO_PUBLIC_ENV__",
    define: {
      __SPIKE_SETTINGS__: JSON.stringify({
        firebaseApiKey: settings.VITE_FIREBASE_API_KEY ?? "",
        firebaseAuthDomain: settings.VITE_FIREBASE_AUTH_DOMAIN ?? "",
        firebaseProjectId: settings.VITE_FIREBASE_PROJECT_ID ?? "",
        firebaseAppId: settings.VITE_FIREBASE_APP_ID ?? "",
        googleClientId: settings.VITE_SHARING_GOOGLE_CLIENT_ID ?? "",
      }),
      __SPIKE_BUILT_AT__: JSON.stringify(new Date().toISOString()),
    },
    plugins: [resultSink()],
    build: { outDir, emptyOutDir: true, target: "es2022", sourcemap: false },
    preview: {
      host: "127.0.0.1",
      port: PORT,
      strictPort: true,
      headers: {
        // Report-only: nothing is blocked, but the page hears about every
        // request the planned policy would have refused.
        "Content-Security-Policy-Report-Only": plannedCsp(),
        "Cache-Control": "no-store",
      },
    },
  };
});
