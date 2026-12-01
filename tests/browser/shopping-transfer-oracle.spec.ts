import { expect, test } from "@playwright/test";
import { verifyTransferLogicalOrder } from "./shopping-transfer-measurement";
import {
  acceptedScenarioFixture,
  defaultCandidateOrder,
  forwardExecutionOrderExpectation,
  reverseCandidateOrderExpectation,
  verifyForwardExecutionOrder,
} from "./shopping-transfer-scenarios";

const item = (
  id: string,
  number: string,
  eventDate = "1日目",
  block = "A",
) => ({
  id,
  number,
  eventDate,
  block,
});
const fixture = (
  kind: "same" | "multiple" | "mixed" | "offscreen" | "collapsed",
) => ({
  items: [
    item("e1", kind === "collapsed" ? "95a" : "90a3"),
    item(
      "e2",
      kind === "same" ? "90a4" : kind === "offscreen" ? "9999a2" : "100a2",
    ),
    item("e3", "95a"),
    item("c0", "90a"),
    item("c1", kind === "collapsed" ? "90a2" : "100a"),
    item("c2", "110a"),
    item(
      "c3",
      kind === "same" ? "90a2" : kind === "offscreen" ? "9999a" : "120a",
    ),
  ],
  executeIds: ["e1", "e2", "e3"],
});

// 2026-12-02 利用者の決定（AGENTS.md「候補列へ戻すドラッグの保存順の検証を変更」）：
// 実行列から候補列へ戻すとき、落とした位置で保存順を決めない。保存順はボタンで戻す場合と
// 同じ（各品目は元の位置のまま）で、候補列の表示はブロック→番号の順。
test("reverse same-visit order keeps the stored slots and the displayed visit tail", () => {
  const before = fixture("same");
  const original = structuredClone(before);
  const result = reverseCandidateOrderExpectation(before, ["e1", "e2"], {
    anchorId: "c0",
  });
  expect(result.contract).toBe("candidate-stored-slot-and-default-display");
  expect(result.boundaryKind).toBe("stored-slot");
  expect(result.beforeItemOrder).toEqual([
    "e1",
    "e2",
    "e3",
    "c0",
    "c1",
    "c2",
    "c3",
  ]);
  expect(result.expectedItemOrder).toEqual(result.beforeItemOrder);
  expect(result.expectedRawCandidateIds).toEqual([
    "e1",
    "e2",
    "c0",
    "c1",
    "c2",
    "c3",
  ]);
  expect(result.expectedDisplayIds).toEqual([
    "c0",
    "c3",
    "e1",
    "e2",
    "c1",
    "c2",
  ]);
  expect(result.expectedExecuteIds).toEqual(["e3"]);
  expect(before).toEqual(original);
});

test("reverse multiple merge keeps each moved member in its stored slot", () => {
  const result = reverseCandidateOrderExpectation(
    fixture("multiple"),
    ["e1", "e2"],
    {
      anchorId: "c0",
    },
  );
  expect(result.expectedRawCandidateIds).toEqual([
    "e1",
    "e2",
    "c0",
    "c1",
    "c2",
    "c3",
  ]);
  expect(result.expectedDisplayIds).toEqual([
    "c0",
    "e1",
    "c1",
    "e2",
    "c2",
    "c3",
  ]);
});

test("reverse mixed transfer keeps the stored order while numeric display interleaves visits", () => {
  const result = reverseCandidateOrderExpectation(
    fixture("mixed"),
    ["e1", "e2", "e3"],
    {
      anchorId: "c0",
    },
  );
  expect(result.sourceIds).toEqual(["e1", "e2", "e3"]);
  expect(result.expectedItemOrder).toEqual([
    "e1",
    "e2",
    "e3",
    "c0",
    "c1",
    "c2",
    "c3",
  ]);
  expect(result.expectedDisplayIds).toEqual([
    "c0",
    "e1",
    "e3",
    "c1",
    "e2",
    "c2",
    "c3",
  ]);
  expect(result.expectedExecuteIds).toEqual([]);
});

test("reverse offscreen destination keeps moved members in their stored slots", () => {
  const result = reverseCandidateOrderExpectation(
    fixture("offscreen"),
    ["e1", "e2"],
    {
      anchorId: "c0",
    },
  );
  expect(result.expectedRawCandidateIds).toEqual([
    "e1",
    "e2",
    "c0",
    "c1",
    "c2",
    "c3",
  ]);
  expect(result.expectedDisplayIds).toEqual([
    "c0",
    "e1",
    "c1",
    "c2",
    "c3",
    "e2",
  ]);
});

test("collapsed candidate header drop also keeps the stored slots", () => {
  const result = reverseCandidateOrderExpectation(
    fixture("collapsed"),
    ["e1"],
    {
      anchorId: "c2",
      collapsedFirstMemberId: "c0",
    },
  );
  expect(result.boundaryKind).toBe("stored-slot");
  expect(result.anchorId).toBe("c0");
  expect(result.expectedItemOrder).toEqual(result.beforeItemOrder);
  expect(result.expectedRawCandidateIds).toEqual([
    "e1",
    "c0",
    "c1",
    "c2",
    "c3",
  ]);
  expect(result.expectedDisplayIds).toEqual(["c0", "c1", "e1", "c2", "c3"]);
  expect(result.expectedExecuteIds).toEqual(["e2", "e3"]);
});

test("reverse stored-slot oracle preserves another day's item slots and execution order", () => {
  const before = {
    items: [
      item("old", "01a", "2日目"),
      item("e2", "09a"),
      item("c10", "10a"),
      item("e1", "08a"),
      item("c2", "02a"),
    ],
    executeIds: ["e1", "e2"],
  };
  const result = reverseCandidateOrderExpectation(before, ["e1"], {
    anchorId: "c10",
  });
  expect(result.expectedItemOrder).toEqual(["old", "e2", "c10", "e1", "c2"]);
  expect(result.expectedRawCandidateIds).toEqual(["c10", "e1", "c2"]);
  expect(result.expectedExecuteIds).toEqual(["e2"]);
  expect(result.expectedDisplayIds).toEqual(["c2", "e1", "c10"]);
});
test("candidate default order is stable Japanese numeric block/number order", () => {
  const values = [
    item("a10", "10a"),
    item("b2", "02a", "1日目", "B"),
    item("a2", "2a"),
    item("a2-again", "2a"),
  ];
  expect(defaultCandidateOrder(values)).toEqual([
    "a2",
    "a2-again",
    "a10",
    "b2",
  ]);
  expect(values.map((entry) => entry.id)).toEqual([
    "a10",
    "b2",
    "a2",
    "a2-again",
  ]);
});

test("reverse oracle rejects missing, duplicate, and nonexecution members", () => {
  const before = fixture("same");
  for (const ids of [["e1", "e1"], ["missing"], ["c0"]])
    expect(() =>
      reverseCandidateOrderExpectation(before, ids, { anchorId: "c0" }),
    ).toThrow();
  expect(() =>
    reverseCandidateOrderExpectation(before, ["e1"], { anchorId: "missing" }),
  ).toThrow();
});

test("mixed fixture retains raw requested order and distinct candidate display order", () => {
  const fixture = acceptedScenarioFixture({
    count: 500,
    input: "native",
    grouped: true,
    load: "light",
    direction: "candidate-to-execute",
    scenario: "mixed",
  });
  expect(fixture.requestedIds).toEqual(["c1", "c2", "c3"]);
  const selected = Object.values(fixture.backup.data.eventLists)
    .flat()
    .filter((entry) => fixture.requestedIds.includes(entry.id));
  expect(defaultCandidateOrder(selected)).toEqual(["c1", "c3", "c2"]);
  expect(fixture.effectiveIds).toEqual(["c1", "c2", "c3"]);
});

const forwardFixture = () => ({
  items: [
    item("c0", "01a"),
    item("c1", "41a"),
    item("c2", "42a"),
    item("c3", "43a"),
    item("e0", "90a"),
    item("e1", "100a"),
  ],
  // The unrelated warmup c0 has already moved, as in the measured fixtures.
  executeIds: ["e0", "c0", "e1"],
});

test("forward multiple/range oracle freezes complete source and anchor order before input", () => {
  const before = forwardFixture();
  const original = structuredClone(before);
  const result = forwardExecutionOrderExpectation(before, ["c3", "c1", "c2"], {
    anchorId: "e0",
  });
  expect(result.contract).toBe("execution-visit-tail-and-anchor-boundary");
  expect(result.sourceIds).toEqual(["c1", "c2", "c3"]);
  expect(result.boundaryId).toBe("c0");
  expect(result.expectedExecuteIds).toEqual([
    "e0",
    "c1",
    "c2",
    "c3",
    "c0",
    "e1",
  ]);
  expect(result.expectedDisplayIds).toEqual(result.expectedExecuteIds);
  expect(result.expectedItemOrder).toEqual(
    before.items.map((entry) => entry.id),
  );
  expect(before).toEqual(original);
});

test("forward complete order verifier rejects the review's c2/c3 swap despite unchanged membership", () => {
  const before = forwardFixture();
  const result = forwardExecutionOrderExpectation(before, ["c1", "c2", "c3"], {
    anchorId: "e0",
  });
  const valid = {
    itemOrder: result.expectedItemOrder,
    executeIds: ["e0", "c1", "c2", "c3", "c0", "e1"],
    mountedDisplayIds: ["e0", "c1", "c2", "c3", "c0", "e1"],
  };
  expect(verifyForwardExecutionOrder(result, valid).rawOrderVerified).toBe(
    true,
  );
  expect(() =>
    verifyForwardExecutionOrder(result, {
      ...valid,
      executeIds: ["e0", "c1", "c3", "c2", "c0", "e1"],
    }),
  ).toThrow("independent complete execution order");
  expect(() =>
    verifyForwardExecutionOrder(result, {
      ...valid,
      mountedDisplayIds: ["e0", "c1", "c3", "c2", "c0", "e1"],
    }),
  ).toThrow("independent execution order");
  expect(() =>
    verifyForwardExecutionOrder(result, {
      ...valid,
      itemOrder: [...valid.itemOrder].reverse(),
    }),
  ).toThrow("full item-array order");
});

test("forward merges append at every existing raw visit tail and position new visits at one boundary", () => {
  const before = {
    items: [
      item("c1", "90a3"),
      item("c2", "100a2"),
      item("c3", "95a"),
      item("c4", "90a4"),
      item("e0", "90a"),
      item("e1", "100a"),
      item("e2", "90a2"),
      item("e3", "110a"),
    ],
    executeIds: ["e0", "e1", "e2", "e3"],
  };
  const result = forwardExecutionOrderExpectation(
    before,
    ["c1", "c2", "c3", "c4"],
    {
      anchorId: "e0",
    },
  );
  expect(result.sourceVisits.map((visit) => visit.itemIds)).toEqual([
    ["c1", "c4"],
    ["c2"],
    ["c3"],
  ]);
  expect(result.boundaryId).toBe("e1");
  expect(result.expectedExecuteIds).toEqual([
    "e0",
    "c3",
    "e1",
    "c2",
    "e2",
    "c1",
    "c4",
    "e3",
  ]);
  expect(result.expectedDisplayIds).toEqual([
    "e0",
    "e2",
    "c1",
    "c4",
    "c3",
    "e1",
    "c2",
    "e3",
  ]);
});

test("forward collapsed lower-half header inserts new visits after its complete visit", () => {
  const before = {
    items: [
      item("c0", "01a"),
      item("c1", "95a"),
      item("c2", "96a"),
      item("e0", "90a"),
      item("e1", "90a2"),
      item("e2", "110a"),
    ],
    executeIds: ["c0", "e0", "e1", "e2"],
  };
  // The gesture targets the lower half of the collapsed e0/e1 header;
  // scenario.anchorId e2 remains the first card after that header.
  const result = forwardExecutionOrderExpectation(before, ["c1", "c2"], {
    anchorId: "e2",
    collapsedFirstMemberId: "e0",
  });
  expect(result.anchorId).toBe("e0");
  expect(result.boundaryKind).toBe("collapsed-after-reference-visit");
  expect(result.boundaryId).toBe("e2");
  expect(result.expectedExecuteIds).toEqual([
    "c0",
    "e0",
    "e1",
    "c1",
    "c2",
    "e2",
  ]);
});
test("forward oracle preserves other-day slots and existing execution order at the end boundary", () => {
  const before = {
    items: [item("old", "01a", "2日目"), ...forwardFixture().items],
    executeIds: ["e1", "e0", "c0"],
  };
  const result = forwardExecutionOrderExpectation(before, ["c2", "c1"], {
    anchorId: "c0",
  });
  expect(result.boundaryId).toBeNull();
  expect(result.expectedExecuteIds).toEqual(["e1", "e0", "c0", "c1", "c2"]);
  expect(result.expectedItemOrder[0]).toBe("old");
});

test("forward visit identity keeps priority and day boundaries separate", () => {
  const before = {
    items: [
      { ...item("c1", "90a2"), priorityLevel: "high" },
      item("e0", "90a"),
      item("e1", "100a"),
      item("old", "90a", "2日目"),
    ],
    executeIds: ["e0", "e1"],
  };
  const result = forwardExecutionOrderExpectation(before, ["c1"], {
    anchorId: "e0",
  });
  expect(result.expectedExecuteIds).toEqual(["e0", "c1", "e1"]);
  expect(result.beforeVisits[0].key).not.toBe(result.sourceVisits[0].key);
  expect(() =>
    forwardExecutionOrderExpectation(before, ["c1", "old"], { anchorId: "e0" }),
  ).toThrow();
});

test("forward oracle rejects duplicate, missing, and already-executing inputs", () => {
  const before = forwardFixture();
  for (const ids of [[], ["c1", "c1"], ["missing"], ["e0"]])
    expect(() =>
      forwardExecutionOrderExpectation(before, ids, { anchorId: "e0" }),
    ).toThrow();
  expect(() =>
    forwardExecutionOrderExpectation(before, ["c1"], { anchorId: "missing" }),
  ).toThrow();
});
test.describe("logical transfer DOM order", () => {
  const expectedIds = [
    "e20",
    "e19",
    "e18",
    "e17",
    "e16",
    "e15",
    "e14",
    "e13",
    "c0",
  ];
  test.beforeEach(async ({ page }) => {
    await page.setContent('<div data-shopping-drag-column="candidate"></div>');
    await page.evaluate((ids) => {
      const root = document.querySelector("[data-shopping-drag-column]")!;
      const group = document.createElement("div");
      group.setAttribute("role", "listitem");
      group.dataset.rowKey = 'group:"A"';
      root.append(group);
      for (const id of ids) {
        const row = document.createElement("div");
        row.setAttribute("role", "listitem");
        row.dataset.rowKey = `item:${JSON.stringify(id)}`;
        row.style.minHeight = "180px";
        if (id === "e13") {
          row.textContent = "deferred item e13";
        } else {
          const card = document.createElement("div");
          card.dataset.itemId = id;
          const input = document.createElement("input");
          input.type = "checkbox";
          card.append(input);
          row.append(card);
        }
        group.append(row);
      }
      root
        .querySelector<HTMLInputElement>('[data-item-id="c0"] input')!
        .focus({ preventScroll: true });
    }, expectedIds);
  });

  test("includes deferred rows before a retained focused offscreen control", async ({
    page,
  }) => {
    expect(
      await page
        .locator('[data-item-id="c0"] input')
        .evaluate((input) => input === document.activeElement),
    ).toBe(true);
    await expect(
      page.locator('[data-item-id="c0"] input'),
    ).not.toBeInViewport();
    const mountedCardIds = await page
      .locator("[data-item-id]")
      .evaluateAll((cards) =>
        cards.map((card) => card.getAttribute("data-item-id")),
      );
    expect(mountedCardIds).toEqual([
      "e20",
      "e19",
      "e18",
      "e17",
      "e16",
      "e15",
      "e14",
      "c0",
    ]);
    await verifyTransferLogicalOrder(page, "candidate", expectedIds);
  });

  test("rejects swapped mounted card identities while logical row keys stay correct", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const first = document.querySelector<HTMLElement>(
        '[data-item-id="e20"]',
      )!;
      const second = document.querySelector<HTMLElement>(
        '[data-item-id="e19"]',
      )!;
      first.dataset.itemId = "e19";
      second.dataset.itemId = "e20";
    });
    await expect(
      verifyTransferLogicalOrder(page, "candidate", expectedIds),
    ).rejects.toThrow("candidate: mounted card identity matches logical row");
  });
  test("rejects a cloned mounted card inside the same unchanged logical row", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const card = document.querySelector('[data-item-id="e20"]')!;
      card.after(card.cloneNode(true));
    });
    await expect(
      verifyTransferLogicalOrder(page, "candidate", expectedIds),
    ).rejects.toThrow("candidate: mounted item cards are unique");
  });
  for (const mutation of ["reordered", "missing", "duplicate"] as const)
    test(`rejects ${mutation} logical rows even when mounted controls look unchanged`, async ({
      page,
    }) => {
      await page.evaluate((mutation) => {
        const row = [
          ...document.querySelectorAll<HTMLElement>("[data-row-key]"),
        ].find((row) => row.dataset.rowKey === 'item:"e13"')!;
        if (mutation === "reordered") {
          const retained = document
            .querySelector('[data-item-id="c0"]')!
            .closest('[role="listitem"]')!;
          row.parentElement!.insertBefore(retained, row);
        } else if (mutation === "missing") row.remove();
        else row.after(row.cloneNode(true));
      }, mutation);
      await expect(
        verifyTransferLogicalOrder(page, "candidate", expectedIds),
      ).rejects.toThrow("candidate: logical DOM item order");
    });
});
