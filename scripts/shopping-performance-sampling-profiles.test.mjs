import assert from "node:assert/strict";
import test from "node:test";
import * as contract from "./shopping-performance-evidence-contract.mjs";
import * as profiles from "./shopping-performance-sampling-profiles.mjs";

const groups = ["shopping", "range", "drag", "transfer"];

test("pr and completion are answered by the pinned contract unchanged", () => {
  for (const profile of ["pr", "completion"]) {
    assert.equal(
      profiles.performanceSamplingProfile(profile),
      contract.performanceSamplingProfile(profile),
    );
    assert.equal(
      profiles.performanceAcceptanceCriteriaByGroupForProfile(profile),
      contract.performanceAcceptanceCriteriaByGroupForProfile(profile),
    );
    assert.deepEqual(
      profiles.performanceSamplingMetadata(profile),
      contract.performanceSamplingMetadata(profile),
    );
    for (const group of groups) {
      const criteria = contract.performanceAcceptanceCriteriaForGroup(
        group,
        profile,
      );
      assert.equal(
        profiles.performanceAcceptanceCriteriaForGroup(group, profile),
        criteria,
      );
      assert.doesNotThrow(() =>
        profiles.validateAcceptanceCriteriaMetadata(criteria, group, {
          profile,
        }),
      );
    }
    // The measured shopping list has 50 items since 2026-12-21; the contract
    // still answers 150 and 500, and the profiles no longer do.
    assert.deepEqual(
      profiles.shoppingCollectionMetadataForCount(50, profile),
      contract.shoppingCollectionMetadataForCount(150, profile),
    );
    const diagnostic = contract.shoppingCollectionMetadataForCount(
      1500,
      profile,
    );
    assert.deepEqual(
      profiles.shoppingCollectionMetadataForCount(1500, profile),
      {
        ...diagnostic,
        acceptanceExclusion: {
          ...diagnostic.acceptanceExclusion,
          mandatoryItemCounts: [50],
        },
      },
    );
    for (const count of [150, 500])
      assert.throws(
        () => profiles.shoppingCollectionMetadataForCount(count, profile),
        /Unknown shopping item count/,
      );
  }
  assert.equal(profiles.performanceSamplingProfile().id, "completion");
  assert.equal(
    profiles.performanceAcceptanceCriteriaByGroup,
    contract.performanceAcceptanceCriteriaByGroup,
  );
  assert.deepEqual(
    Object.keys(profiles)
      .filter((name) => !Object.hasOwn(contract, name))
      .sort(),
    [
      "performanceCaseInventoryDate",
      "performanceItemCountByGroup",
      "shortPerformanceProfileId",
    ],
  );
  assert.deepEqual(
    Object.keys(contract).filter((name) => !Object.hasOwn(profiles, name)),
    [],
  );
});

test("short takes five samples and is the standard completion measurement", () => {
  const sampling = profiles.performanceSamplingProfile("short");
  assert.deepEqual(sampling, {
    id: "short",
    sampleCount: 5,
    policyDate: "2026-12-08",
    completionEligible: true,
  });
  assert.ok(Object.isFrozen(sampling));
  assert.deepEqual(profiles.performanceSamplingMetadata("short"), {
    samplingPolicyId: contract.performanceSamplingPolicyId,
    samplingProfile: sampling,
  });
  assert.throws(
    () => contract.performanceSamplingProfile("short"),
    /Unknown performance sampling profile: short/,
  );
});

test("short changes only the repetition count and the sampling profile", () => {
  const table =
    profiles.performanceAcceptanceCriteriaByGroupForProfile("short");
  const completion =
    contract.performanceAcceptanceCriteriaByGroupForProfile("completion");
  assert.deepEqual(Object.keys(table), Object.keys(completion));
  for (const group of groups) {
    const short = profiles.performanceAcceptanceCriteriaForGroup(
      group,
      "short",
    );
    assert.equal(short, table[group]);
    assert.deepEqual(Object.keys(short), Object.keys(completion[group]));
    assert.deepEqual(
      {
        ...short,
        acceptanceThresholds: {
          ...short.acceptanceThresholds,
          minimumCount: 10,
        },
        samplingProfile: completion[group].samplingProfile,
      },
      completion[group],
    );
    assert.equal(short.acceptanceThresholds.minimumCount, 5);
    assert.equal(
      short.acceptanceThresholds.medianMs,
      group === "shopping" ? 65 : 160,
    );
    assert.equal(
      short.acceptanceThresholds.p95Ms,
      group === "shopping" ? 100 : 160,
    );
    assert.equal(short.samplingProfile.id, "short");
    assert.ok(Object.isFrozen(short));
    assert.ok(Object.isFrozen(short.acceptanceThresholds));
    assert.equal(
      profiles.expectedPerformanceCases(group).length,
      { shopping: 8, range: 8, drag: 4, transfer: 84 }[group],
    );
  }
  assert.throws(
    () => profiles.performanceAcceptanceCriteriaForGroup("other", "short"),
    /Unknown performance criteria group: other/,
  );
  assert.throws(
    () => profiles.performanceAcceptanceCriteriaForGroup(undefined, "short"),
    /Unknown performance criteria group/,
  );
});

test("short metadata is validated exactly and never accepted as another profile", () => {
  const table =
    profiles.performanceAcceptanceCriteriaByGroupForProfile("short");
  for (const group of groups) {
    const criteria = table[group];
    assert.doesNotThrow(() =>
      profiles.validateAcceptanceCriteriaMetadata(criteria, group, {
        profile: "short",
      }),
    );
    for (const other of ["pr", "completion"]) {
      assert.throws(
        () =>
          profiles.validateAcceptanceCriteriaMetadata(criteria, group, {
            profile: other,
          }),
        /acceptanceThresholds|sampling metadata/,
      );
      assert.throws(
        () =>
          profiles.validateAcceptanceCriteriaMetadata(
            contract.performanceAcceptanceCriteriaForGroup(group, other),
            group,
            { profile: "short" },
          ),
        /acceptanceThresholds|sampling metadata/,
      );
      assert.throws(
        () => contract.validateAcceptanceCriteriaMetadata(criteria, group),
        /acceptanceThresholds|sampling metadata/,
      );
    }
    for (const forged of [
      {
        acceptanceThresholds: {
          ...criteria.acceptanceThresholds,
          medianMs: 999,
        },
      },
      {
        acceptanceThresholds: {
          ...criteria.acceptanceThresholds,
          minimumCount: 4,
        },
      },
      { acceptanceThresholds: { ...criteria.acceptanceThresholds, extra: 1 } },
      { acceptanceCriteriaId: "other" },
      { acceptanceScope: "other" },
      { acceptanceCriteriaDate: "2026-12-08" },
      { samplingPolicyId: "other" },
      { samplingProfile: { ...criteria.samplingProfile, sampleCount: 10 } },
      {
        samplingProfile: {
          ...criteria.samplingProfile,
          completionEligible: false,
        },
      },
      { samplingProfile: { ...criteria.samplingProfile, extra: true } },
      { samplingProfile: undefined },
    ])
      assert.throws(
        () =>
          profiles.validateAcceptanceCriteriaMetadata(
            { ...criteria, ...forged },
            group,
            { profile: "short" },
          ),
        /metadata/,
      );
    assert.doesNotThrow(() =>
      profiles.validateAcceptanceCriteriaMetadata({}, group, {
        profile: "short",
        required: false,
      }),
    );
    assert.throws(
      () =>
        profiles.validateAcceptanceCriteriaMetadata({}, group, {
          profile: "short",
        }),
      /metadata/,
    );
  }
  const sampling = profiles.performanceSamplingMetadata("short");
  assert.doesNotThrow(() =>
    profiles.validatePerformanceSamplingMetadata(sampling, "short"),
  );
  for (const other of ["pr", "completion"]) {
    assert.throws(
      () => profiles.validatePerformanceSamplingMetadata(sampling, other),
      /sampling metadata/,
    );
    assert.throws(
      () =>
        profiles.validatePerformanceSamplingMetadata(
          contract.performanceSamplingMetadata(other),
          "short",
        ),
      /Invalid or mixed short performance sampling metadata/,
    );
  }
  assert.throws(
    () => profiles.validatePerformanceSamplingMetadata(sampling),
    /sampling metadata/,
  );
  // A record taken before short became completion evidence is not promoted.
  const earlier = {
    ...sampling,
    samplingProfile: { ...sampling.samplingProfile, completionEligible: false },
  };
  assert.throws(
    () => profiles.validatePerformanceSamplingMetadata(earlier, "short"),
    /Invalid or mixed short performance sampling metadata/,
  );
  assert.throws(
    () =>
      profiles.validateRunAcceptanceCriteriaMetadata(
        {
          ...earlier,
          acceptanceCriteriaByGroup: Object.fromEntries(
            Object.entries(table).map(([group, criteria]) => [
              group,
              { ...criteria, ...earlier },
            ]),
          ),
        },
        { profile: "short", required: true },
      ),
    /Invalid or mixed short performance sampling metadata/,
  );
});

test("short run metadata is validated as a whole table", () => {
  const run = {
    acceptanceCriteriaByGroup:
      profiles.performanceAcceptanceCriteriaByGroupForProfile("short"),
    ...profiles.performanceSamplingMetadata("short"),
  };
  assert.doesNotThrow(() =>
    profiles.validateRunAcceptanceCriteriaMetadata(run, {
      profile: "short",
      required: true,
    }),
  );
  assert.doesNotThrow(() =>
    profiles.validateRunAcceptanceCriteriaMetadata({}, { profile: "short" }),
  );
  assert.throws(
    () =>
      profiles.validateRunAcceptanceCriteriaMetadata(
        { ...profiles.performanceSamplingMetadata("short") },
        { profile: "short", required: true },
      ),
    /Missing acceptanceCriteriaByGroup/,
  );
  const { transfer, ...withoutTransfer } = run.acceptanceCriteriaByGroup;
  assert.ok(transfer);
  for (const acceptanceCriteriaByGroup of [
    withoutTransfer,
    { ...run.acceptanceCriteriaByGroup, extra: transfer },
    null,
    contract.performanceAcceptanceCriteriaByGroupForProfile("completion"),
  ])
    assert.throws(
      () =>
        profiles.validateRunAcceptanceCriteriaMetadata(
          { ...run, acceptanceCriteriaByGroup },
          { profile: "short", required: true },
        ),
      /metadata/,
    );
  for (const other of ["pr", "completion"]) {
    assert.throws(
      () =>
        profiles.validateRunAcceptanceCriteriaMetadata(run, {
          profile: other,
          required: true,
        }),
      /sampling metadata/,
    );
    const otherRun = {
      acceptanceCriteriaByGroup:
        contract.performanceAcceptanceCriteriaByGroupForProfile(other),
      ...contract.performanceSamplingMetadata(other),
    };
    assert.doesNotThrow(() =>
      profiles.validateRunAcceptanceCriteriaMetadata(otherRun, {
        profile: other,
        required: true,
      }),
    );
    assert.throws(
      () =>
        profiles.validateRunAcceptanceCriteriaMetadata(otherRun, {
          profile: "short",
          required: true,
        }),
      /sampling metadata/,
    );
  }
  assert.throws(
    () =>
      contract.validateRunAcceptanceCriteriaMetadata(run, { required: true }),
    /sampling metadata/,
  );
});

test("profile resolution follows the contract rules with short added", () => {
  const cases = [
    [undefined, {}],
    [undefined, { ESP_PERFORMANCE_PROFILE: "pr" }],
    [undefined, { esp_performance_profile: "completion" }],
    ["pr", {}],
    ["completion", { ESP_PERFORMANCE_PROFILE: "completion" }],
    ["pr", { ESP_PERFORMANCE_PROFILE: "completion" }],
    [undefined, { ESP_PERFORMANCE_PROFILE: "" }],
    [undefined, { ESP_PERFORMANCE_PROFILE: "PR" }],
    ["fast", {}],
    [null, {}],
    [2, {}],
    ["__proto__", {}],
    [
      undefined,
      { ESP_PERFORMANCE_PROFILE: "pr", esp_performance_profile: "completion" },
    ],
    [
      undefined,
      { ESP_PERFORMANCE_PROFILE: "pr", esp_performance_profile: undefined },
    ],
  ];
  const outcome = (run) => {
    try {
      return { value: run() };
    } catch (error) {
      return { error: error.message };
    }
  };
  for (const [profile, env] of cases) {
    assert.deepEqual(
      outcome(() => profiles.resolvePerformanceProfile(profile, env)),
      outcome(() => contract.resolvePerformanceProfile(profile, env)),
    );
    assert.deepEqual(
      outcome(() => profiles.performanceProfileEnvironment(env, profile)),
      outcome(() => contract.performanceProfileEnvironment(env, profile)),
    );
  }
  assert.equal(profiles.resolvePerformanceProfile("short"), "short");
  assert.equal(
    profiles.resolvePerformanceProfile(undefined, {
      ESP_PERFORMANCE_PROFILE: "short",
    }),
    "short",
  );
  assert.equal(
    profiles.resolvePerformanceProfile("short", {
      esp_performance_profile: "short",
    }),
    "short",
  );
  for (const [profile, env] of [
    ["short", { ESP_PERFORMANCE_PROFILE: "completion" }],
    ["completion", { ESP_PERFORMANCE_PROFILE: "short" }],
    ["pr", { ESP_PERFORMANCE_PROFILE: "short" }],
  ])
    assert.throws(
      () => profiles.resolvePerformanceProfile(profile, env),
      /conflicts/,
    );
  assert.throws(
    () =>
      profiles.resolvePerformanceProfile(undefined, {
        ESP_PERFORMANCE_PROFILE: "short",
        esp_performance_profile: "completion",
      }),
    /Ambiguous/,
  );
  for (const unknown of ["Short", "SHORT", "short ", "5"])
    assert.throws(
      () => profiles.resolvePerformanceProfile(unknown),
      /Unknown performance sampling profile/,
    );
  assert.deepEqual(
    profiles.performanceProfileEnvironment(
      { esp_performance_profile: "short", OTHER: "kept" },
      undefined,
    ),
    { OTHER: "kept", ESP_PERFORMANCE_PROFILE: "short" },
  );
});

test("short keeps the shopping collection scope of the case inventory", () => {
  assert.deepEqual(profiles.shoppingCollectionMetadataForCount(50, "short"), {
    diagnosticOnly: false,
    acceptanceMeasurement: true,
  });
  const diagnostic = profiles.shoppingCollectionMetadataForCount(1500, "short");
  const reference = contract.shoppingCollectionMetadataForCount(1500);
  assert.deepEqual(
    { ...diagnostic, referenceAcceptanceCriteria: null },
    {
      ...reference,
      acceptanceExclusion: {
        ...reference.acceptanceExclusion,
        mandatoryItemCounts: [50],
      },
      referenceAcceptanceCriteria: null,
    },
  );
  assert.equal(diagnostic.diagnosticOnly, true);
  assert.equal(diagnostic.acceptanceMeasurement, false);
  assert.equal(
    diagnostic.referenceAcceptanceCriteria,
    profiles.performanceAcceptanceCriteriaForGroup("shopping", "short"),
  );
  for (const count of [0, 49, 150, 500, 1000, "50", undefined])
    assert.throws(
      () => profiles.shoppingCollectionMetadataForCount(count, "short"),
      /Unknown shopping item count/,
    );
});
