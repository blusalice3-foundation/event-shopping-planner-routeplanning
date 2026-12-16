// M2 real-project check page. See README.md. Everything recorded in the report
// is free of personal data: no mail address, name, user ID, token or project
// name, only the outcome of each case.
import { initializeApp, SDK_VERSION } from "firebase/app";
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithCredential,
  signOut,
} from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { resolveSharingAvailability } from "../../src/features/sharing/domain/featureGate.ts";
import {
  gateClosedPhase,
  hostFirstPhase,
  hostSecondPhase,
  memberPhase,
  sha256Hex,
} from "./cases.mjs";

/* global __CHECK_SETTINGS__, __CHECK_BUILT_AT__ */
const SETTINGS = __CHECK_SETTINGS__;
const BUILT_AT = __CHECK_BUILT_AT__;

const PENDING_KEY = "esp-sharing-m2-check:pending";
const REPORT_KEY = "esp-sharing-m2-check:report";
const RUN_KEY = "esp-sharing-m2-check:run";
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

const PHASES = {
  a: { title: "A: gates closed", work: gateClosedPhase },
  b: { title: "B: host, first half", work: hostFirstPhase },
  c: { title: "C: member", work: memberPhase },
  d: { title: "D: host, second half and clean-up", work: hostSecondPhase },
};

const $ = (id) => document.getElementById(id);

// ---- small helpers ---------------------------------------------------------

function randomToken(bytes = 16) {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function readJson(storage, key) {
  try {
    const text = storage.getItem(key);
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

function writeJson(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function decodeJwtPayload(token) {
  const part = token.split(".")[1] ?? "";
  const base64 = part.replaceAll("-", "+").replaceAll("_", "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const bytes = Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function errorCode(error) {
  if (error && typeof error === "object" && typeof error.code === "string") return error.code;
  return error instanceof Error ? error.name : "unknown";
}

function setStatus(id, text, tone = "") {
  const element = $(id);
  element.textContent = text;
  element.className = `status ${tone}`.trim();
}

// ---- the report and the run -------------------------------------------------

const stored = readJson(localStorage, REPORT_KEY);
const report =
  stored && typeof stored.reportId === "string"
    ? stored
    : { reportId: randomToken(12), runs: [] };
report.environment = "test project (real Firestore)";
report.page = {
  builtAt: BUILT_AT,
  origin: location.origin,
  userAgent: navigator.userAgent,
  sdkVersion: SDK_VERSION,
};

// The room of this check. It stays the same across the logins of both accounts.
const storedRun = readJson(localStorage, RUN_KEY);
const run =
  storedRun && typeof storedRun.roomId === "string"
    ? storedRun
    : {
        roomId: `m2check-${randomToken(9)}`,
        inviteId: `invite-${randomToken(24)}`,
        hostMark: null,
      };
writeJson(localStorage, RUN_KEY, run);

let sendTimer = 0;
function saveReport({ send = true } = {}) {
  report.updatedAt = new Date().toISOString();
  writeJson(localStorage, REPORT_KEY, report);
  $("report").textContent = JSON.stringify(report, null, 2);
  if (!send) return;
  clearTimeout(sendTimer);
  sendTimer = setTimeout(sendReport, 800);
}

async function sendReport() {
  try {
    const response = await fetch("/__check-result", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(report),
    });
    setStatus(
      "send-status",
      response.ok
        ? `PC へ送りました（${new Date().toLocaleTimeString()}）`
        : `PC へ送れませんでした（${response.status}）。「結果をコピー」を使ってください。`,
      response.ok ? "ok" : "bad",
    );
  } catch {
    setStatus("send-status", "PC へ送れませんでした。「結果をコピー」を使ってください。", "bad");
  }
}

// ---- settings and Firebase -------------------------------------------------

const availability = resolveSharingAvailability({ enabled: "true", ...SETTINGS });

let app = null;
let auth = null;
if (availability.enabled) {
  app = initializeApp(availability.config.firebase);
  // No popup / redirect resolver: the page sends the user to Google itself.
  auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
  });
}

// ---- rendering -------------------------------------------------------------

function renderEnvironment() {
  const rows = [
    ["配信元", location.origin],
    [
      "設定",
      availability.enabled
        ? "5つとも形式に合っています"
        : `使えません（${availability.reason}: ${(availability.settings ?? []).join(", ")}）`,
    ],
    ["project", availability.enabled ? SETTINGS.firebaseProjectId : "—"],
    ["build", BUILT_AT],
    ["確認用の room", run.roomId],
  ];
  $("env").replaceChildren(
    ...rows.flatMap(([name, value]) => {
      const dt = document.createElement("dt");
      dt.textContent = name;
      const dd = document.createElement("dd");
      dd.textContent = value;
      return [dt, dd];
    }),
  );
}

function renderResults(phase) {
  const last = report.runs.findLast((entry) => entry.phaseKey === phase);
  $(`results-${phase}`).replaceChildren(
    ...(last?.results ?? []).map((result) => {
      const li = document.createElement("li");
      li.textContent = `${result.outcome}${result.code ? `（${result.code}）` : ""}  ${result.name}${
        result.detail === undefined ? "" : ` → ${result.detail}`
      } — ${result.matches ? "想定どおり" : `想定は ${result.expected}`}（${result.milliseconds} ms）`;
      li.className = result.matches ? "ok" : "bad";
      return li;
    }),
  );
}

async function renderSession(user) {
  if (!user) {
    setStatus("session", "ログインしていません。");
    return;
  }
  const mark = (await sha256Hex(user.uid)).slice(0, 8);
  const role =
    run.hostMark === null
      ? "まだ room を作っていません"
      : run.hostMark === mark
        ? "この account は、確認用の room の host です"
        : "この account は、確認用の room の host ではありません（2人目）";
  setStatus("session", `ログイン中です。${role}。`, "ok");
}

// ---- login -----------------------------------------------------------------

function startLogin() {
  if (!availability.enabled) return;
  const pending = { state: randomToken(), nonce: randomToken() };
  if (!writeJson(sessionStorage, PENDING_KEY, pending)) {
    setStatus("session", "sessionStorage へ書けませんでした。", "bad");
    return;
  }
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: availability.config.googleClientId,
    redirect_uri: `${location.origin}/`,
    response_type: "id_token",
    scope: "openid",
    nonce: pending.nonce,
    state: pending.state,
    prompt: "select_account",
  }).toString();
  location.assign(url);
}

async function handleReturn(params) {
  const pending = readJson(sessionStorage, PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  const googleError = params.get("error");
  const idToken = params.get("id_token");
  if (googleError || !idToken) {
    setStatus("session", `Google から error が返りました: ${googleError ?? "id_token がありません"}`, "bad");
    return;
  }
  let claims = {};
  try {
    claims = decodeJwtPayload(idToken);
  } catch {
    // Falls through to the check below.
  }
  const tokenOk =
    pending !== null &&
    params.get("state") === pending.state &&
    claims.nonce === pending.nonce &&
    claims.aud === SETTINGS.googleClientId &&
    GOOGLE_ISSUERS.includes(claims.iss);
  if (!tokenOk) {
    setStatus("session", "戻ってきた token の照合に失敗したので、Firebase へは渡していません。", "bad");
    return;
  }
  try {
    await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
  } catch (error) {
    setStatus("session", `Firebase の login に失敗しました: ${errorCode(error)}`, "bad");
  }
}

// ---- the phases ------------------------------------------------------------

async function runPhase(phase) {
  const user = auth?.currentUser;
  if (!user) {
    setStatus(`status-${phase}`, "先にログインしてください。", "bad");
    return;
  }
  const entry = {
    phaseKey: phase,
    phase: PHASES[phase].title,
    at: new Date().toISOString(),
    results: [],
  };
  report.runs.push(entry);
  for (const key of Object.keys(PHASES)) $(`run-${key}`).disabled = true;
  setStatus(`status-${phase}`, "実行中…");
  try {
    if (phase === "b") {
      run.hostMark = (await sha256Hex(user.uid)).slice(0, 8);
      writeJson(localStorage, RUN_KEY, run);
    }
    await PHASES[phase].work({
      db: getFirestore(app),
      uid: user.uid,
      roomId: run.roomId,
      inviteId: run.inviteId,
      report: (result) => {
        entry.results.push(result);
        renderResults(phase);
        setStatus(`status-${phase}`, `実行中…（${entry.results.length}件）`);
      },
    });
    const mismatches = entry.results.filter((result) => !result.matches).length;
    entry.finished = true;
    setStatus(
      `status-${phase}`,
      mismatches === 0
        ? `${entry.results.length}件すべて想定どおりでした。`
        : `${entry.results.length}件のうち ${mismatches}件が想定と違います。`,
      mismatches === 0 ? "ok" : "bad",
    );
  } catch (error) {
    entry.failedWith = errorCode(error);
    setStatus(`status-${phase}`, `途中で止まりました（${entry.failedWith}）。`, "bad");
  } finally {
    for (const key of Object.keys(PHASES)) $(`run-${key}`).disabled = false;
    await renderSession(auth.currentUser);
    saveReport();
  }
}

// ---- start -----------------------------------------------------------------

async function start() {
  // Take the answer out of the address bar before anything else runs.
  const fragment = location.hash.startsWith("#") ? location.hash.slice(1) : "";
  const params = new URLSearchParams(fragment);
  const returned = params.has("id_token") || params.has("error");
  if (returned) history.replaceState(null, "", location.pathname + location.search);

  renderEnvironment();
  for (const phase of Object.keys(PHASES)) renderResults(phase);

  const usable = availability.enabled;
  for (const id of ["login", "logout", "run-a", "run-b", "run-c", "run-d"]) $(id).disabled = !usable;

  $("login").addEventListener("click", startLogin);
  $("logout").addEventListener("click", () => signOut(auth));
  for (const phase of Object.keys(PHASES))
    $(`run-${phase}`).addEventListener("click", () => runPhase(phase));
  $("send").addEventListener("click", sendReport);
  $("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setStatus("send-status", "コピーしました。", "ok");
    } catch {
      setStatus("send-status", "コピーできませんでした。下の文字を選んでコピーしてください。", "bad");
    }
  });
  $("reset").addEventListener("click", () => {
    localStorage.removeItem(REPORT_KEY);
    localStorage.removeItem(RUN_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    location.reload();
  });

  if (usable) {
    onAuthStateChanged(auth, (user) => {
      void renderSession(user);
    });
  } else {
    setStatus("session", "設定が揃っていないので、ログインは試せません。", "bad");
  }

  if (returned && usable) await handleReturn(params);
  saveReport({ send: false });
}

start();
