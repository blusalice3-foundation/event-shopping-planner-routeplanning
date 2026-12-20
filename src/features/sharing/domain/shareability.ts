/**
 * Detects what cannot be shared as it is (SHR-DEC-022): values over the
 * limits of the shared fields, and item IDs that cannot be Firestore document
 * IDs. Nothing here shortens, rounds or rewrites a value; an event with a
 * finding is shown to the user before a room is created.
 *
 * The limits are those of the protocol (chapter 2). The limits of the fields
 * were decided after a comparison with real data; the number of items in a
 * room is still provisional (SHR-DEC-002). Text is counted in UTF-16 code
 * units, which is never less than the number of characters, so a value
 * accepted here fits a limit counted in characters.
 */
export const SHARING_LIMITS = {
  circle: 200,
  title: 400,
  remarks: 2000,
  block: 40,
  number: 40,
  eventDate: 40,
  /** The URL of an item (SHR-DEV-001). Only its length is limited. */
  url: 2000,
  /** `sheet-v1:<n>:<16 hex digits>` is far shorter. */
  sheetIdentityFingerprint: 64,
  quantityMin: 1,
  quantityMax: 999,
  priceMin: 0,
  priceMax: 9_999_999,
  eventLabelMin: 1,
  eventLabelMax: 100,
  /** The items of one room (SHR-DEC-002). The rules hold the same number. */
  roomItemCount: 600,
  /**
   * The items one member who is not the host may add to a room, deleted ones
   * included (SHR-ADD-005). The rules hold the same number.
   */
  memberAddedItemCount: 50,
  /** Firestore: a document ID is at most 1,500 bytes of UTF-8. */
  itemIdMaxBytes: 1500,
} as const;

export const SHARED_TEXT_FIELDS = [
  "circle",
  "title",
  "remarks",
  "block",
  "number",
  "eventDate",
] as const;
export type SharedTextField = (typeof SHARED_TEXT_FIELDS)[number];

/** The fields of a local item that sharing reads. */
export interface ShareableItem {
  id: string;
  circle: string;
  title: string;
  remarks: string;
  block: string;
  number: string;
  eventDate: string;
  quantity: number;
  price: number | null;
  /** Checked when present: the server accepts only the known values. */
  purchaseStatus?: string;
  limitedPurchasedQuantity?: number;
  priorityLevel?: string;
  /** Checked when present (SHR-DEV-001). */
  url?: string;
  protectionLevel?: string;
  source?: string;
  sheetIdentityFingerprint?: string;
}

const SHARED_PURCHASE_STATUSES: readonly string[] = [
  "None",
  "Purchased",
  "SoldOut",
  "Absent",
  "Postpone",
  "Late",
  "LimitedPurchase",
];
const SHARED_PRIORITY_LEVELS: readonly string[] = [
  "none",
  "priority",
  "highest",
];
const SHARED_PROTECTION_LEVELS: readonly string[] = [
  "full",
  "deletable",
  "none",
];
const SHARED_ITEM_SOURCES: readonly string[] = ["spreadsheet", "app"];

export type ItemIdProblem =
  | "not-a-string"
  | "empty"
  | "contains-slash"
  | "dots-only"
  | "reserved-pattern"
  | "malformed-text"
  | "too-long";

export type ItemShareabilityIssue =
  | { kind: "item-id"; index: number; itemId: string; problem: ItemIdProblem }
  | { kind: "duplicate-item-id"; index: number; itemId: string }
  | {
      kind: "text-too-long";
      index: number;
      itemId: string;
      field: SharedTextField;
      length: number;
      limit: number;
    }
  | {
      kind: "text-not-a-string";
      index: number;
      itemId: string;
      field: SharedTextField;
    }
  | { kind: "quantity"; index: number; itemId: string; value: unknown }
  | { kind: "price"; index: number; itemId: string; value: unknown }
  /** The purchase state is not one the server accepts. */
  | { kind: "purchase-state"; index: number; itemId: string }
  | { kind: "priority"; index: number; itemId: string }
  | {
      kind: "url-too-long";
      index: number;
      itemId: string;
      length: number;
      limit: number;
    }
  /** The URL, the protection level or the sheet provenance has no known form. */
  | { kind: "item-settings"; index: number; itemId: string };

export interface EventShareability {
  /** True when the event can be shared as it is. */
  shareable: boolean;
  itemCount: number;
  itemCountLimit: number;
  itemCountExceeded: boolean;
  issues: ItemShareabilityIssue[];
}

/** A surrogate that is not half of a pair cannot be encoded as UTF-8. */
const LONE_SURROGATE = /[\uD800-\uDFFF]/u;

/** The length of the text as UTF-8, without encoding it. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/**
 * Why the ID cannot be a Firestore document ID, or null. The rules are
 * Firestore's: no `/`, not `.` or `..`, not `__...__`, valid UTF-8 of at
 * most 1,500 bytes, and not empty.
 */
export function findItemIdProblem(id: unknown): ItemIdProblem | null {
  if (typeof id !== "string") return "not-a-string";
  if (id === "") return "empty";
  if (id.includes("/")) return "contains-slash";
  if (id === "." || id === "..") return "dots-only";
  if (/^__.*__$/su.test(id)) return "reserved-pattern";
  if (LONE_SURROGATE.test(id)) return "malformed-text";
  if (utf8ByteLength(id) > SHARING_LIMITS.itemIdMaxBytes) return "too-long";
  return null;
}

/** Everything in one item that is over a limit. The item is not changed. */
export function findItemShareabilityIssues(
  item: ShareableItem,
  index: number,
): ItemShareabilityIssue[] {
  const issues: ItemShareabilityIssue[] = [];
  const itemId = typeof item.id === "string" ? item.id : String(item.id);
  const problem = findItemIdProblem(item.id);
  if (problem) issues.push({ kind: "item-id", index, itemId, problem });
  for (const field of SHARED_TEXT_FIELDS) {
    const value: unknown = item[field];
    const limit = SHARING_LIMITS[field];
    if (typeof value !== "string")
      issues.push({ kind: "text-not-a-string", index, itemId, field });
    else if (value.length > limit)
      issues.push({
        kind: "text-too-long",
        index,
        itemId,
        field,
        length: value.length,
        limit,
      });
  }
  const quantity: unknown = item.quantity;
  if (
    typeof quantity !== "number" ||
    !Number.isInteger(quantity) ||
    quantity < SHARING_LIMITS.quantityMin ||
    quantity > SHARING_LIMITS.quantityMax
  )
    issues.push({ kind: "quantity", index, itemId, value: quantity });
  const price: unknown = item.price;
  if (
    price !== null &&
    (typeof price !== "number" ||
      !Number.isFinite(price) ||
      price < SHARING_LIMITS.priceMin ||
      price > SHARING_LIMITS.priceMax)
  )
    issues.push({ kind: "price", index, itemId, value: price });
  const status: unknown = item.purchaseStatus;
  if (status !== undefined) {
    const limited: unknown = item.limitedPurchasedQuantity;
    const limitedOk =
      typeof limited === "number" &&
      Number.isInteger(limited) &&
      limited >= 1 &&
      typeof quantity === "number" &&
      limited < quantity;
    if (
      typeof status !== "string" ||
      !SHARED_PURCHASE_STATUSES.includes(status) ||
      (status === "LimitedPurchase" && !limitedOk)
    )
      issues.push({ kind: "purchase-state", index, itemId });
  }
  const priority: unknown = item.priorityLevel;
  if (
    priority !== undefined &&
    (typeof priority !== "string" || !SHARED_PRIORITY_LEVELS.includes(priority))
  )
    issues.push({ kind: "priority", index, itemId });
  const url: unknown = item.url;
  if (typeof url === "string" && url.length > SHARING_LIMITS.url)
    issues.push({
      kind: "url-too-long",
      index,
      itemId,
      length: url.length,
      limit: SHARING_LIMITS.url,
    });
  const protection: unknown = item.protectionLevel;
  const source: unknown = item.source;
  const fingerprint: unknown = item.sheetIdentityFingerprint;
  if (
    (url !== undefined && typeof url !== "string") ||
    (protection !== undefined &&
      (typeof protection !== "string" ||
        !SHARED_PROTECTION_LEVELS.includes(protection))) ||
    (source !== undefined &&
      (typeof source !== "string" || !SHARED_ITEM_SOURCES.includes(source))) ||
    (fingerprint !== undefined &&
      (typeof fingerprint !== "string" ||
        fingerprint.length > SHARING_LIMITS.sheetIdentityFingerprint))
  )
    issues.push({ kind: "item-settings", index, itemId });
  return issues;
}

/** Whether one event can be shared as it is, and every reason it cannot. */
export function assessEventShareability(
  items: readonly ShareableItem[],
): EventShareability {
  const issues: ItemShareabilityIssue[] = [];
  const seen = new Set<string>();
  items.forEach((item, index) => {
    issues.push(...findItemShareabilityIssues(item, index));
    if (typeof item.id !== "string") return;
    // An item ID is the document ID, so it must be unique in the room.
    if (seen.has(item.id))
      issues.push({ kind: "duplicate-item-id", index, itemId: item.id });
    seen.add(item.id);
  });
  const itemCountExceeded = items.length > SHARING_LIMITS.roomItemCount;
  return {
    shareable: issues.length === 0 && !itemCountExceeded,
    itemCount: items.length,
    itemCountLimit: SHARING_LIMITS.roomItemCount,
    itemCountExceeded,
    issues,
  };
}

/** Whether the text can be the label of a room's event (1 to 100). */
export function isShareableEventLabel(label: unknown): boolean {
  return (
    typeof label === "string" &&
    label.length >= SHARING_LIMITS.eventLabelMin &&
    label.length <= SHARING_LIMITS.eventLabelMax &&
    !LONE_SURROGATE.test(label)
  );
}

const FIELD_LABELS: Readonly<Record<SharedTextField, string>> = {
  circle: "サークル名",
  title: "タイトル",
  remarks: "備考",
  block: "ブロック",
  number: "ナンバー",
  eventDate: "参加日",
};

const ID_PROBLEM_LABELS: Readonly<Record<ItemIdProblem, string>> = {
  "not-a-string": "文字列ではありません",
  empty: "空です",
  "contains-slash": "「/」を含んでいます",
  "dots-only": "「.」または「..」です",
  "reserved-pattern": "「__」で始まり「__」で終わっています",
  "malformed-text": "文字として正しくない部分を含んでいます",
  "too-long": `${SHARING_LIMITS.itemIdMaxBytes.toLocaleString("ja-JP")}byteを超えています`,
};

/** One finding as a sentence for the user. */
export function describeShareabilityIssue(
  issue: ItemShareabilityIssue,
): string {
  const row = `${issue.index + 1}件目`;
  switch (issue.kind) {
    case "item-id":
      return `${row}: アイテムのIDを共有に使えません（${ID_PROBLEM_LABELS[issue.problem]}）。`;
    case "duplicate-item-id":
      return `${row}: アイテムのIDが他のアイテムと重複しています。`;
    case "text-too-long":
      return `${row}: ${FIELD_LABELS[issue.field]}が${issue.length.toLocaleString("ja-JP")}文字あります（上限${issue.limit.toLocaleString("ja-JP")}文字）。`;
    case "text-not-a-string":
      return `${row}: ${FIELD_LABELS[issue.field]}が文字列ではありません。`;
    case "quantity":
      return `${row}: 数量が共有できる範囲（${SHARING_LIMITS.quantityMin}〜${SHARING_LIMITS.quantityMax}の整数）の外です。`;
    case "price":
      return `${row}: 価格が共有できる範囲（未入力または${SHARING_LIMITS.priceMin}〜${SHARING_LIMITS.priceMax.toLocaleString("ja-JP")}）の外です。`;
    case "purchase-state":
      return `${row}: 購入の状態を共有できません（「限定購入」の購入数は、1以上で数量より少ない必要があります）。`;
    case "priority":
      return `${row}: 優先度を共有できません。`;
    case "url-too-long":
      return `${row}: URLが${issue.length.toLocaleString("ja-JP")}文字あります（上限${issue.limit.toLocaleString("ja-JP")}文字）。`;
    case "item-settings":
      return `${row}: URL、保護設定、または表との照合用の値を共有できません。`;
  }
}
