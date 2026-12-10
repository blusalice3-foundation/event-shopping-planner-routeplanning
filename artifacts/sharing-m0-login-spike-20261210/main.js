// M0 spike page. See README.md. Everything recorded in the report is free of
// personal data: no mail address, name, user ID or token, only presence flags.
import { initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  signInWithCredential,
  signOut,
} from "firebase/auth";
import { doc, getFirestore, setDoc, writeBatch } from "firebase/firestore";
import { resolveSharingAvailability } from "../../src/features/sharing/domain/featureGate.ts";

/* global __SPIKE_SETTINGS__, __SPIKE_BUILT_AT__ */
const SETTINGS = __SPIKE_SETTINGS__;
const BUILT_AT = __SPIKE_BUILT_AT__;

const PENDING_KEY = "esp-sharing-spike:pending";
const REPORT_KEY = "esp-sharing-spike:report";
const EXPECTED_ORIGINS = [
  "https://firestore.googleapis.com",
  "https://identitytoolkit.googleapis.com",
  "https://securetoken.googleapis.com",
];
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

const $ = (id) => document.getElementById(id);

// ---- small helpers ---------------------------------------------------------

function randomToken(bytes = 16) {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

function displayMode() {
  for (const mode of ["standalone", "minimal-ui", "fullscreen"]) {
    if (matchMedia(`(display-mode: ${mode})`).matches) return mode;
  }
  return "browser";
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
  if (error && typeof error === "object" && typeof error.code === "string")
    return error.code;
  return error instanceof Error ? error.name : "unknown";
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject({ code: "spike/timeout" }), ms),
    ),
  ]);
}

function listInto(element, lines) {
  element.replaceChildren(
    ...lines.map(({ text, tone }) => {
      const li = document.createElement("li");
      li.textContent = text;
      if (tone) li.className = tone;
      return li;
    }),
  );
}

function setStatus(id, text, tone = "") {
  const element = $(id);
  element.textContent = text;
  element.className = `status ${tone}`.trim();
}

// ---- the report ------------------------------------------------------------

const stored = readJson(localStorage, REPORT_KEY);
const report =
  stored && typeof stored.reportId === "string"
    ? stored
    : { reportId: randomToken(12), attempts: [], probeRuns: [] };
report.page = {
  builtAt: BUILT_AT,
  origin: location.origin,
  userAgent: navigator.userAgent,
};
report.origins ??= { expected: [], unexpected: [] };
report.cspReportOnlyViolations ??= [];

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
    const response = await fetch("/__spike-result", {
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
    setStatus(
      "send-status",
      "PC へ送れませんでした。「結果をコピー」を使ってください。",
      "bad",
    );
  }
}

// ---- what the page talked to -----------------------------------------------

function noteOrigin(url) {
  let origin;
  try {
    origin = new URL(url, location.href).origin;
  } catch {
    return false;
  }
  if (origin === location.origin || origin === "null") return false;
  const bucket = EXPECTED_ORIGINS.includes(origin) ? "expected" : "unexpected";
  if (report.origins[bucket].includes(origin)) return false;
  report.origins[bucket].push(origin);
  report.origins[bucket].sort();
  return true;
}

function renderNetwork() {
  const lines = [
    ...report.origins.expected.map((origin) => ({
      text: `${origin}（予定どおり）`,
      tone: "ok",
    })),
    ...report.origins.unexpected.map((origin) => ({
      text: `${origin}（予定に無い通信先）`,
      tone: "bad",
    })),
  ];
  listInto(
    $("origins"),
    lines.length > 0 ? lines : [{ text: "まだ外部への通信はありません。" }],
  );
  listInto(
    $("violations"),
    report.cspReportOnlyViolations.length > 0
      ? report.cspReportOnlyViolations.map((v) => ({
          text: `${v.directive}: ${v.blocked}`,
          tone: "bad",
        }))
      : [{ text: "ありません。" }],
  );
}

function watchNetwork() {
  try {
    performance.setResourceTimingBufferSize(2000);
  } catch {
    // Not fatal: the observer below still reports new entries.
  }
  const take = (entries) => {
    let changed = false;
    for (const entry of entries) changed = noteOrigin(entry.name) || changed;
    if (changed) {
      renderNetwork();
      saveReport();
    }
  };
  take(performance.getEntriesByType("resource"));
  new PerformanceObserver((list) => take(list.getEntries())).observe({
    type: "resource",
    buffered: true,
  });
  document.addEventListener("securitypolicyviolation", (event) => {
    let blocked = event.blockedURI;
    try {
      blocked = new URL(event.blockedURI).origin;
    } catch {
      // Keywords such as "inline" or "eval" are kept as they are.
    }
    const directive = event.effectiveDirective;
    const known = report.cspReportOnlyViolations.some(
      (v) => v.directive === directive && v.blocked === blocked,
    );
    if (known) return;
    report.cspReportOnlyViolations.push({
      directive,
      blocked,
      disposition: event.disposition,
    });
    renderNetwork();
    saveReport();
  });
}

// ---- settings and Firebase -------------------------------------------------

const availability = resolveSharingAvailability({
  enabled: "true",
  ...SETTINGS,
});
report.settings = availability.enabled
  ? { featureGate: "enabled" }
  : {
      featureGate: availability.reason,
      settings: availability.settings ?? [],
    };

let app = null;
let auth = null;
if (availability.enabled) {
  app = initializeApp(availability.config.firebase);
  // No popup / redirect resolver: the app sends the user to Google itself.
  auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
  });
}

function describeUser(user) {
  return {
    uidLength: user.uid.length,
    emailIsNull: user.email === null,
    displayNameIsNull: user.displayName === null,
    photoUrlIsNull: user.photoURL === null,
    providerData: user.providerData.map((profile) => ({
      providerId: profile.providerId,
      emailIsNull: profile.email === null,
      displayNameIsNull: profile.displayName === null,
      photoUrlIsNull: profile.photoURL === null,
    })),
  };
}

// ---- rendering -------------------------------------------------------------

function renderEnvironment() {
  const rows = [
    ["開き方", displayMode() === "browser" ? "browser" : `install 済み（${displayMode()}）`],
    ["配信元", location.origin],
    [
      "設定",
      availability.enabled
        ? "5つとも形式に合っています"
        : `使えません（${availability.reason}: ${(availability.settings ?? []).join(", ")}）`,
    ],
    ["project", availability.enabled ? SETTINGS.firebaseProjectId : "—"],
    ["build", BUILT_AT],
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

function yesNo(value) {
  return value ? "はい" : "いいえ";
}

function renderAttempts() {
  listInto(
    $("attempts"),
    report.attempts.map((attempt) => {
      const parts = [
        `[${attempt.scope}] ${attempt.displayModeAtStart} → ${attempt.displayModeAtReturn}`,
      ];
      if (attempt.googleError) parts.push(`Google の error: ${attempt.googleError}`);
      else {
        parts.push(`控えが残っていた: sessionStorage ${yesNo(attempt.sessionStorageSurvived)}`);
        parts.push(`state 一致: ${yesNo(attempt.stateMatches)}`);
        parts.push(`nonce 一致: ${yesNo(attempt.nonceMatches)}`);
        parts.push(`token にメールアドレス: ${yesNo(attempt.tokenHasEmail)}`);
        parts.push(`token に名前: ${yesNo(attempt.tokenHasName)}`);
        parts.push(
          attempt.firebase?.ok
            ? `Firebase の login: 成功（メールアドレスの保存: ${yesNo(!attempt.firebase.user.emailIsNull)}、名前の保存: ${yesNo(!attempt.firebase.user.displayNameIsNull)}、token の更新: ${yesNo(attempt.firebase.tokenRefreshOk)}）`
            : `Firebase の login: 失敗（${attempt.firebase?.code ?? "実行していません"}）`,
        );
      }
      return {
        text: parts.join(" ／ "),
        tone: attempt.firebase?.ok ? "ok" : "bad",
      };
    }),
  );
}

function renderProbe() {
  const last = report.probeRuns.at(-1);
  listInto(
    $("probe-results"),
    (last?.results ?? []).map((result) => ({
      text: `${result.outcome}${result.code ? `（${result.code}）` : ""}  ${result.name} — emulator と${result.matchesEmulator ? "同じ" : "違う"}`,
      tone: result.matchesEmulator ? "ok" : "bad",
    })),
  );
}

// ---- login -----------------------------------------------------------------

function startLogin() {
  if (!availability.enabled) return;
  const scope = document.querySelector('input[name="scope"]:checked').value;
  const pending = {
    state: randomToken(),
    nonce: randomToken(),
    scope,
    startedAt: Date.now(),
    displayMode: displayMode(),
    // Stands for "the screen that was open" (for example a join preview).
    returnTarget: `join-preview:${randomToken(6)}`,
  };
  const sessionOk = writeJson(sessionStorage, PENDING_KEY, pending);
  writeJson(localStorage, PENDING_KEY, pending);
  if (!sessionOk) {
    setStatus("session", "sessionStorage へ書けませんでした。", "bad");
    return;
  }
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: availability.config.googleClientId,
    redirect_uri: `${location.origin}/`,
    response_type: "id_token",
    scope,
    nonce: pending.nonce,
    state: pending.state,
    prompt: "select_account",
  }).toString();
  location.assign(url);
}

async function handleReturn(params) {
  const fromSession = readJson(sessionStorage, PENDING_KEY);
  const fromLocal = readJson(localStorage, PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  localStorage.removeItem(PENDING_KEY);
  const pending = fromSession ?? fromLocal;
  const attempt = {
    at: new Date().toISOString(),
    scope: pending?.scope ?? "不明",
    displayModeAtStart: pending?.displayMode ?? "不明",
    displayModeAtReturn: displayMode(),
    sessionStorageSurvived: fromSession !== null,
    localStorageSurvived: fromLocal !== null,
    returnTargetRecovered:
      typeof fromSession?.returnTarget === "string" &&
      fromSession.returnTarget.startsWith("join-preview:"),
    roundTripSeconds: pending
      ? Math.round((Date.now() - pending.startedAt) / 1000)
      : null,
  };
  report.attempts.push(attempt);

  const googleError = params.get("error");
  const idToken = params.get("id_token");
  if (googleError || !idToken) {
    attempt.googleError = googleError ?? "id_token がありません";
    setStatus("session", `Google から error が返りました: ${attempt.googleError}`, "bad");
    return;
  }

  attempt.stateMatches = pending !== null && params.get("state") === pending.state;
  let claims = {};
  try {
    claims = decodeJwtPayload(idToken);
  } catch {
    attempt.tokenDecodeFailed = true;
  }
  attempt.tokenClaimNames = Object.keys(claims).sort();
  attempt.nonceMatches = pending !== null && claims.nonce === pending.nonce;
  attempt.audienceMatches = claims.aud === SETTINGS.googleClientId;
  attempt.issuerIsGoogle = GOOGLE_ISSUERS.includes(claims.iss);
  attempt.tokenHasEmail = typeof claims.email === "string";
  attempt.tokenHasName = typeof claims.name === "string";
  attempt.tokenHasPicture = typeof claims.picture === "string";

  if (
    !attempt.stateMatches ||
    !attempt.nonceMatches ||
    !attempt.audienceMatches ||
    !attempt.issuerIsGoogle
  ) {
    attempt.firebase = { ok: false, code: "spike/token-check-failed" };
    setStatus(
      "session",
      "戻ってきた token の照合に失敗したので、Firebase へは渡していません。",
      "bad",
    );
    return;
  }

  try {
    const credential = GoogleAuthProvider.credential(idToken);
    const result = await signInWithCredential(auth, credential);
    attempt.firebase = { ok: true, user: describeUser(result.user) };
    try {
      await result.user.getIdToken(true);
      attempt.firebase.tokenRefreshOk = true;
    } catch (error) {
      attempt.firebase.tokenRefreshOk = false;
      attempt.firebase.tokenRefreshCode = errorCode(error);
    }
  } catch (error) {
    attempt.firebase = { ok: false, code: errorCode(error) };
    setStatus("session", `Firebase の login に失敗しました: ${attempt.firebase.code}`, "bad");
  }
}

// ---- rules probe (the same cases as the emulator probe of 2026-12-10) -------

const PROBE_CASES = [
  { name: "single write, 10 distinct documents read by rules", emulator: "ALLOWED", kind: "single", collection: "single10" },
  { name: "single write, 11 distinct documents read by rules", emulator: "REJECTED", kind: "single", collection: "single11" },
  { name: "batch of 10 writes, each reading a different document", emulator: "ALLOWED", kind: "distinct", size: 10 },
  { name: "batch of 20 writes, each reading a different document", emulator: "ALLOWED", kind: "distinct", size: 20 },
  { name: "batch of 21 writes, each reading a different document", emulator: "REJECTED", kind: "distinct", size: 21 },
  { name: "batch of 30 writes, each reading a different document", emulator: "REJECTED", kind: "distinct", size: 30 },
  { name: "batch of 10 writes, each reading the same two documents", emulator: "ALLOWED", kind: "same", size: 10 },
  { name: "batch of 11 writes, each reading the same two documents", emulator: "ALLOWED", kind: "same", size: 11 },
  { name: "batch of 21 writes, each reading the same two documents", emulator: "ALLOWED", kind: "same", size: 21 },
  { name: "batch of 100 writes, each reading the same two documents", emulator: "ALLOWED", kind: "same", size: 100 },
  { name: "batch of 400 writes, each reading the same two documents", emulator: "ALLOWED", kind: "same", size: 400 },
];
const PROBE_DOC_COUNT = 40;

function probeWrite(db, probeCase) {
  if (probeCase.kind === "single")
    return setDoc(doc(db, probeCase.collection, "a"), { x: 1 });
  const batch = writeBatch(db);
  for (let i = 0; i < probeCase.size; i++) {
    if (probeCase.kind === "distinct")
      batch.set(doc(db, "perWriteDistinct", `w${probeCase.size}-${i}`), { k: `d${i}` });
    else batch.set(doc(db, "perWriteSame", `s${probeCase.size}-${i}`), { x: i });
  }
  return batch.commit();
}

function probeDocumentPaths() {
  const paths = [];
  for (const probeCase of PROBE_CASES) {
    if (probeCase.kind === "single") paths.push([probeCase.collection, "a"]);
    else
      for (let i = 0; i < probeCase.size; i++)
        paths.push(
          probeCase.kind === "distinct"
            ? ["perWriteDistinct", `w${probeCase.size}-${i}`]
            : ["perWriteSame", `s${probeCase.size}-${i}`],
        );
  }
  for (let i = 0; i < PROBE_DOC_COUNT; i++) paths.push(["probeDocs", `d${i}`]);
  return paths;
}

async function cleanupProbe(db) {
  const paths = probeDocumentPaths();
  for (let start = 0; start < paths.length; start += 400) {
    const batch = writeBatch(db);
    for (const [collection, id] of paths.slice(start, start + 400))
      batch.delete(doc(db, collection, id));
    await withTimeout(batch.commit(), 60000);
  }
  return paths.length;
}

async function runProbe() {
  if (!auth?.currentUser) {
    setStatus("probe-status", "先にログインしてください。", "bad");
    return;
  }
  const db = getFirestore(app);
  const run = { at: new Date().toISOString(), results: [] };
  report.probeRuns.push(run);
  $("probe").disabled = true;
  try {
    setStatus("probe-status", "準備中（参照される文書を書いています）…");
    const seed = writeBatch(db);
    for (let i = 0; i < PROBE_DOC_COUNT; i++)
      seed.set(doc(db, "probeDocs", `d${i}`), { v: 1 });
    await withTimeout(seed.commit(), 60000);
    run.seeded = true;

    for (const [index, probeCase] of PROBE_CASES.entries()) {
      setStatus("probe-status", `確認中（${index + 1}／${PROBE_CASES.length}）…`);
      let outcome = "ALLOWED";
      let code = "";
      try {
        await withTimeout(probeWrite(db, probeCase), 60000);
      } catch (error) {
        code = errorCode(error);
        outcome = code === "permission-denied" ? "REJECTED" : "ERROR";
      }
      run.results.push({
        name: probeCase.name,
        outcome,
        code,
        emulator: probeCase.emulator,
        matchesEmulator: outcome === probeCase.emulator,
      });
      renderProbe();
    }
    run.allMatchEmulator = run.results.every((result) => result.matchesEmulator);

    setStatus("probe-status", "後始末中（書いた文書を消しています）…");
    try {
      run.cleanedUp = await cleanupProbe(db);
    } catch (error) {
      run.cleanupCode = errorCode(error);
    }
    setStatus(
      "probe-status",
      `${run.allMatchEmulator ? "11件すべて emulator と同じ結果でした。" : "emulator と違う結果があります。"}${run.cleanupCode ? ` 後始末に失敗しました（${run.cleanupCode}）。` : " 後始末も済みました。"}`,
      run.allMatchEmulator && !run.cleanupCode ? "ok" : "bad",
    );
  } catch (error) {
    run.setupCode = errorCode(error);
    setStatus(
      "probe-status",
      `準備に失敗しました（${run.setupCode}）。確認用の rules が公開されているかを見てください。`,
      "bad",
    );
  } finally {
    $("probe").disabled = false;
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

  watchNetwork();
  renderEnvironment();
  renderNetwork();
  renderProbe();

  const usable = availability.enabled;
  for (const id of ["login", "logout", "probe", "cleanup"]) $(id).disabled = !usable;

  $("login").addEventListener("click", startLogin);
  $("logout").addEventListener("click", async () => {
    await signOut(auth);
    report.signedOutAt = new Date().toISOString();
    saveReport();
  });
  $("probe").addEventListener("click", runProbe);
  $("cleanup").addEventListener("click", async () => {
    if (!auth?.currentUser) {
      setStatus("probe-status", "先にログインしてください。", "bad");
      return;
    }
    try {
      const count = await cleanupProbe(getFirestore(app));
      setStatus("probe-status", `確認用の文書を消しました（${count}件）。`, "ok");
    } catch (error) {
      setStatus("probe-status", `消せませんでした（${errorCode(error)}）。`, "bad");
    }
  });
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
    localStorage.removeItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    location.reload();
  });

  if (usable) {
    // Fires once the stored session has been read, so a reload shows whether
    // the login survived.
    let first = true;
    onAuthStateChanged(auth, (user) => {
      if (first) {
        first = false;
        if (!returned) {
          // A plain load (not a return from Google): did the login survive?
          report.sessionRestoredOnLoad = user !== null;
          report.plainLoads ??= [];
          report.plainLoads.push({
            at: new Date().toISOString(),
            displayMode: displayMode(),
            sessionRestored: user !== null,
          });
        }
      }
      if (user)
        setStatus("session", "ログイン中です（Firebase の session があります）。", "ok");
      else if (!returned) setStatus("session", "ログインしていません。");
      saveReport();
    });
  } else {
    setStatus("session", "設定が揃っていないので、ログインは試せません。", "bad");
  }

  if (returned && usable) await handleReturn(params);
  renderAttempts();
  saveReport({ send: returned });
}

start();
