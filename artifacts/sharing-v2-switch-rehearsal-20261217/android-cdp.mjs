// Drives Chrome on the Android device that is connected over USB, for the
// rehearsal of the switch to sharing-fs-v2. The device's Chrome is reached
// through adb (its DevTools socket is forwarded to a local port) and spoken to
// with the DevTools protocol of one tab: the tab of the test channel.
//
//   node artifacts/sharing-v2-switch-rehearsal-20261217/android-cdp.mjs tabs
//   node artifacts/sharing-v2-switch-rehearsal-20261217/android-cdp.mjs open [#fragment]
//   node artifacts/sharing-v2-switch-rehearsal-20261217/android-cdp.mjs text
//   node artifacts/sharing-v2-switch-rehearsal-20261217/android-cdp.mjs eval "<expression>"
//   node artifacts/sharing-v2-switch-rehearsal-20261217/android-cdp.mjs run <file.mjs> [arguments]
//
// `open` goes to the address of the test channel, which is read from a file
// outside the repository and is not printed. `eval` evaluates an expression in
// the page (a promise is awaited). `run` imports the file and calls its default
// export with (page, arguments), where page has evaluate(expression) and
// goto(fragment); what it returns is printed.
// The host of the channel is replaced by `<host>` in everything printed. The
// user's other tabs are counted, and their addresses are not printed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const ADB = process.env.ESP_ADB ?? "D:\\platform-tools\\adb.exe";
const PORT = 9333;
const address = readFileSync(
  join(homedir(), "esp-sharing-m3-https-url.txt"),
  "utf8",
).trim();
const host = new URL(address).host;
const redact = (text) =>
  String(text)
    .replaceAll(host, "<host>")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<account>");

execFileSync(ADB, [
  "forward",
  `tcp:${PORT}`,
  "localabstract:chrome_devtools_remote",
]);
const endpoint = `http://127.0.0.1:${PORT}`;
const targets = async () =>
  (await (await fetch(`${endpoint}/json/list`)).json()).filter(
    (target) => target.type === "page",
  );
const ownTarget = async () =>
  (await targets()).find((target) => target.url.includes(host)) ?? null;

/** One DevTools session with a tab. */
async function connect(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.addEventListener("open", done, { once: true });
    socket.addEventListener("error", () => fail(new Error("no connection")), {
      once: true,
    });
  });
  let next = 0;
  const waiting = new Map();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    const entry = waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id);
    if (message.error) entry.fail(new Error(message.error.message));
    else entry.done(message.result);
  });
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = ++next;
      waiting.set(id, { done, fail });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails)
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text,
      );
    return result.result.value;
  };
  const goto = async (fragment = "") => {
    await send("Page.navigate", { url: `${address}${fragment}` });
    for (let attempt = 0; attempt < 60; attempt++) {
      await new Promise((done) => setTimeout(done, 500));
      if ((await evaluate("document.readyState")) === "complete") return;
    }
    throw new Error("the page did not finish loading");
  };
  return { send, evaluate, goto, close: () => socket.close() };
}

const [command, target, ...rest] = process.argv.slice(2);
let status = 0;
let page = null;
try {
  if (command === "tabs") {
    const all = await targets();
    const own = all.filter((entry) => entry.url.includes(host));
    process.stdout.write(
      `${all.length} tabs open, ${own.length} of the channel\n`,
    );
    for (const entry of own)
      process.stdout.write(`${redact(entry.url).slice(0, 120)}\n`);
  } else if (command === "close") {
    // Closes the tabs of the channel only (a waiting service worker takes over
    // when no tab of the address is left).
    const own = (await targets()).filter((entry) => entry.url.includes(host));
    for (const entry of own) await fetch(`${endpoint}/json/close/${entry.id}`);
    process.stdout.write(`${own.length} tabs of the channel closed\n`);
  } else if (command === "open") {
    let own = await ownTarget();
    if (own === null) {
      // A new tab for the channel, opened by the device itself: the user's
      // tabs are left alone.
      execFileSync(ADB, [
        "shell",
        "am",
        "start",
        "-a",
        "android.intent.action.VIEW",
        "-d",
        address,
        "com.android.chrome",
      ]);
      for (let attempt = 0; attempt < 40 && own === null; attempt++) {
        await new Promise((done) => setTimeout(done, 500));
        own = await ownTarget();
      }
      if (own === null) throw new Error("a new tab could not be opened");
    }
    page = await connect(own);
    await page.goto(target ?? "");
    process.stdout.write(`${redact(await page.evaluate("location.href"))}\n`);
  } else if (command === "text" || command === "eval" || command === "run") {
    const own = await ownTarget();
    if (own === null) throw new Error("no tab of the channel is open");
    page = await connect(own);
    let result;
    if (command === "text")
      result = await page.evaluate("document.body.innerText");
    else if (command === "eval") result = await page.evaluate(target);
    else {
      const module = await import(pathToFileURL(resolve(target)).href);
      result = await module.default(page, rest);
    }
    process.stdout.write(
      `${redact(typeof result === "string" ? result : JSON.stringify(result, null, 2))}\n`,
    );
  } else {
    process.stderr.write(
      'usage: android-cdp.mjs tabs | open [#fragment] | text | eval "<expression>" | run <file.mjs>\n',
    );
    status = 2;
  }
} catch (error) {
  process.stderr.write(`${redact(error?.message ?? error)}\n`);
  status = 1;
}
page?.close();
process.exitCode = status;
