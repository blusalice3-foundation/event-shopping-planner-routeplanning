// Second benchmark: variants of the canonical serializer. Prints only sizes and times.
import fs from "node:fs";
const fail = (path, reason) => { throw new Error(`Persistence payload is not JSON-compatible at ${path}: ${reason}.`); };
const pathOf = (segments, extra) => {
  let path = "$";
  for (const s of segments) path += typeof s === "number" ? `[${s}]` : `.${s}`;
  if (extra !== undefined) path += typeof extra === "number" ? `[${extra}]` : `.${extra}`;
  return path;
};
// old
const oldSer = (value, path, ancestors, propertyQuotes) => {
  if (value === null) return "null";
  switch (typeof value) {
    case "string": return JSON.stringify(value);
    case "boolean": return value ? "true" : "false";
    case "number": if (!Number.isFinite(value)) return fail(path, "non-finite numbers are not supported"); return JSON.stringify(value);
    case "undefined": case "function": case "symbol": case "bigint": return fail(path, `${typeof value} values are not supported`);
    case "object": break;
    default: return fail(path, "unsupported value");
  }
  const objectValue = value;
  if (ancestors.has(objectValue)) return fail(path, "cyclic references are not supported");
  ancestors.add(objectValue);
  try {
    if (Array.isArray(value)) {
      if (Object.getOwnPropertySymbols(value).length > 0) return fail(path, "symbol keys are not supported");
      const actualKeys = Object.getOwnPropertyNames(value).filter((key) => key !== "length");
      if (actualKeys.length !== value.length || actualKeys.some((key, index) => key !== String(index))) return fail(path, "array properties other than dense indices are not supported");
      const serializedItems = [];
      for (let index = 0; index < value.length; index += 1) {
        if (!(index in value)) return fail(`${path}[${index}]`, "sparse array entries are not supported");
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !("value" in descriptor)) return fail(`${path}[${index}]`, "accessor properties are not supported");
        serializedItems.push(oldSer(descriptor.value, `${path}[${index}]`, ancestors, propertyQuotes));
      }
      return `[${serializedItems.join(",")}]`;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return fail(path, "only plain objects are supported");
    if (Object.getOwnPropertySymbols(value).length > 0) return fail(path, "symbol keys are not supported");
    const record = value;
    const propertyNames = Object.getOwnPropertyNames(record).sort();
    const serializedEntries = [];
    for (const key of propertyNames) {
      const descriptor = Object.getOwnPropertyDescriptor(record, key);
      if (!descriptor?.enumerable || !("value" in descriptor)) return fail(`${path}.${key}`, "non-enumerable and accessor properties are not supported");
      if (descriptor.value === undefined) continue;
      let quotedKey = propertyQuotes.get(key);
      if (quotedKey === undefined) { quotedKey = JSON.stringify(key); propertyQuotes.set(key, quotedKey); }
      serializedEntries.push(`${quotedKey}:${oldSer(descriptor.value, `${path}.${key}`, ancestors, propertyQuotes)}`);
    }
    return `{${serializedEntries.join(",")}}`;
  } finally { ancestors.delete(objectValue); }
};
const oldCanon = (v) => oldSer(v, "$", new WeakSet(), new Map());

// D1: old + segment stack (array joins kept)
const d1 = (value, segments, ancestors, propertyQuotes) => {
  if (value === null) return "null";
  switch (typeof value) {
    case "string": return JSON.stringify(value);
    case "boolean": return value ? "true" : "false";
    case "number": if (!Number.isFinite(value)) return fail(pathOf(segments), "non-finite numbers are not supported"); return JSON.stringify(value);
    case "undefined": case "function": case "symbol": case "bigint": return fail(pathOf(segments), `${typeof value} values are not supported`);
    case "object": break;
    default: return fail(pathOf(segments), "unsupported value");
  }
  if (ancestors.has(value)) return fail(pathOf(segments), "cyclic references are not supported");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.getOwnPropertySymbols(value).length > 0) return fail(pathOf(segments), "symbol keys are not supported");
      const actualKeys = Object.getOwnPropertyNames(value).filter((key) => key !== "length");
      if (actualKeys.length !== value.length || actualKeys.some((key, index) => key !== String(index))) return fail(pathOf(segments), "array properties other than dense indices are not supported");
      const serializedItems = [];
      for (let index = 0; index < value.length; index += 1) {
        if (!(index in value)) return fail(pathOf(segments, index), "sparse array entries are not supported");
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !("value" in descriptor)) return fail(pathOf(segments, index), "accessor properties are not supported");
        segments.push(index);
        serializedItems.push(d1(descriptor.value, segments, ancestors, propertyQuotes));
        segments.pop();
      }
      return `[${serializedItems.join(",")}]`;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return fail(pathOf(segments), "only plain objects are supported");
    if (Object.getOwnPropertySymbols(value).length > 0) return fail(pathOf(segments), "symbol keys are not supported");
    const propertyNames = Object.getOwnPropertyNames(value).sort();
    const serializedEntries = [];
    for (const key of propertyNames) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !("value" in descriptor)) return fail(pathOf(segments, key), "non-enumerable and accessor properties are not supported");
      if (descriptor.value === undefined) continue;
      let quotedKey = propertyQuotes.get(key);
      if (quotedKey === undefined) { quotedKey = JSON.stringify(key); propertyQuotes.set(key, quotedKey); }
      segments.push(key);
      serializedEntries.push(`${quotedKey}:${d1(descriptor.value, segments, ancestors, propertyQuotes)}`);
      segments.pop();
    }
    return `{${serializedEntries.join(",")}}`;
  } finally { ancestors.delete(value); }
};
const d1Canon = (v) => d1(v, [], new WeakSet(), new Map());

// W: validation-only walk (same checks, same order), collecting keys
const walk = (value, segments, ancestors, keys, state) => {
  if (value === null) return;
  switch (typeof value) {
    case "string": case "boolean": return;
    case "number": if (!Number.isFinite(value)) return fail(pathOf(segments), "non-finite numbers are not supported"); return;
    case "undefined": case "function": case "symbol": case "bigint": return fail(pathOf(segments), `${typeof value} values are not supported`);
    case "object": break;
    default: return fail(pathOf(segments), "unsupported value");
  }
  if (ancestors.has(value)) return fail(pathOf(segments), "cyclic references are not supported");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.getOwnPropertySymbols(value).length > 0) return fail(pathOf(segments), "symbol keys are not supported");
      const actualKeys = Object.getOwnPropertyNames(value);
      const length = value.length;
      let dense = actualKeys.length === length + 1;
      for (let index = 0, at = 0; dense && index < length; index += 1, at += 1) {
        if (actualKeys[at] === "length") at += 1;
        dense = actualKeys[at] === String(index);
      }
      if (!dense) return fail(pathOf(segments), "array properties other than dense indices are not supported");
      if (Object.getPrototypeOf(value) !== Array.prototype) state.native = false;
      for (let index = 0; index < length; index += 1) {
        if (!(index in value)) return fail(pathOf(segments, index), "sparse array entries are not supported");
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (!descriptor || !("value" in descriptor)) return fail(pathOf(segments, index), "accessor properties are not supported");
        segments.push(index);
        walk(descriptor.value, segments, ancestors, keys, state);
        segments.pop();
      }
      return;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return fail(pathOf(segments), "only plain objects are supported");
    if (Object.getOwnPropertySymbols(value).length > 0) return fail(pathOf(segments), "symbol keys are not supported");
    const propertyNames = Object.getOwnPropertyNames(value).sort();
    for (const key of propertyNames) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor?.enumerable || !("value" in descriptor)) return fail(pathOf(segments, key), "non-enumerable and accessor properties are not supported");
      if (descriptor.value === undefined) continue;
      keys.add(key);
      segments.push(key);
      walk(descriptor.value, segments, ancestors, keys, state);
      segments.pop();
    }
  } finally { ancestors.delete(value); }
};
const fCanon = (v) => {
  const keys = new Set();
  const state = { native: true };
  walk(v, [], new WeakSet(), keys, state);
  const list = [...keys].sort();
  return { text: JSON.stringify(v, list), keys: list.length };
};

const backup = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const data = backup.data ?? backup;
const time = (label, fn, n = 5) => { const t = []; let r; for (let i = 0; i < n; i++) { const s = performance.now(); r = fn(); t.push(performance.now() - s); } t.sort((a, b) => a - b); console.log(label.padEnd(34), "median", t[Math.floor(n / 2)].toFixed(1), "min", t[0].toFixed(1), "max", t[n - 1].toFixed(1)); return r; };
for (const store of ["mapData", "eventLists", "eventConsistency", "executeModeItems"]) {
  const v = data[store];
  if (!v) continue;
  console.log("==", store);
  const a = time("old canonical", () => oldCanon(v));
  const b = time("D1 lazy path", () => d1Canon(v));
  time("W walk only", () => { walk(v, [], new WeakSet(), new Set(), { native: true }); });
  const c = time("F walk + native(keys)", () => fCanon(v));
  console.log("same D1", a === b, "same F", a === c.text, "distinct keys", c.keys, "chars", a.length);
}
