import fs from "node:fs";
// args: source perfscan.mjs, destination
const [src, dst] = process.argv.slice(2);
let t = fs.readFileSync(src, "utf8");
const rep = (a, b) => {
  if (t.split(a).length !== 2) throw new Error("not exactly one: " + a.slice(0, 50));
  t = t.replace(a, () => b);
};
const start = t.indexOf("const profile = path.join");
const end = t.indexOf("await context.addInitScript");
if (start < 0 || end < 0) throw new Error("launch block not found");
t =
  t.slice(0, start) +
  'const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");\nconst context = browser.contexts()[0];\n' +
  t.slice(end);
rep("const page = context.pages()[0] ?? (await context.newPage());", "const page = await context.newPage();");
rep(
  "const cdp = await context.newCDPSession(page);",
  'const cdp = await context.newCDPSession(page);\nawait cdp.send("Network.enable");\nawait cdp.send("Network.setBypassServiceWorker", { bypass: true });\nconst clearOrigin = () => cdp.send("Storage.clearDataForOrigin", { origin: "http://127.0.0.1:4190", storageTypes: "all" });\nawait clearOrigin();',
);
rep(
  ".setInputFiles(eventXlsx);",
  '.setInputFiles({ name: path.basename(eventXlsx), mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: fs.readFileSync(eventXlsx) });',
);
rep('{ name: "別名で復元", exact: true }).click();', '{ name: "別名で復元", exact: true }).click({ timeout: 90000 });');
rep("      await field.click();\n      await page.keyboard.press(\"End\");", "      await field.focus();\n      await page.keyboard.press(\"End\");");
rep("const throttle = Number(process.env.CPU || (phone ? 4 : 1));", "const throttle = 1;");
rep(
  "await context.close();",
  'await page.goto("http://127.0.0.1:4190/").catch(() => {});\nawait clearOrigin().catch((e) => console.log("CLEARFAIL", String(e).slice(0, 100)));\nconsole.log("CLEARED");\nawait page.close().catch(() => {});\nawait browser.close();',
);
fs.writeFileSync(dst, t);
