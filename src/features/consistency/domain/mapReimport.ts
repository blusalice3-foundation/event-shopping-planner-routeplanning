import { recordEntry, setOwnValue } from "../../../utils/ownRecord";
import type { PersistenceSnapshot } from "../../../app/ports/PersistenceCommandPort";
import type { MutationPlan } from "../../../app/commands/applicationMutationCoordinator";
import type {
  MapReimportOptions,
  MapReimportTarget,
} from "../../map/domain/mapReimport";
import type {
  BlockDetectionSettings,
  DayMapData,
  HallDefinition,
} from "../../../types/map";
import type { ShoppingItem } from "../../../types/item";
import {
  collectEventDays,
  dayMapDependencies,
  ensureDayConsistency,
  getDayConsistency,
  normalizeMapDay,
  resolveDayMap,
  resolveSimpleKey,
  sameDay,
} from "./context";
import { planProjectedMutation } from "./mutations";
import { mapContextEntries } from "./migration";
import { createEventConsistency } from "../../../types/consistency";
import { normalizeRotationAngle } from "../../map/canvas/useCanvasViewport";
/**
 * A reimport replaces day maps and never writes into one. Everything else is
 * copied; every day map stays the source's own object, so the maps that are
 * not replaced are neither copied nor compared cell by cell afterwards.
 */
function cloneSharingDayMaps(source: PersistenceSnapshot): PersistenceSnapshot {
  const next = structuredClone({ ...source, mapData: {} });
  for (const [name, maps] of Object.entries(source.mapData))
    setOwnValue(
      next.mapData,
      name,
      maps !== null && typeof maps === "object"
        ? { ...maps }
        : structuredClone(maps),
    );
  return next;
}
export function planMapReimport(
  source: PersistenceSnapshot,
  eventName: string,
  targets: readonly MapReimportTarget[],
  options: MapReimportOptions,
  settings: BlockDetectionSettings,
  // Only tests pass false, to compare against the former copies of every map
  // (the whole snapshot first, then the patched map store once more).
  shareUnchangedMaps = true,
): MutationPlan {
  if (!recordEntry(source.eventLists, eventName))
    throw new Error("取り込み先のイベントが見つかりません。");
  const next = shareUnchangedMaps
    ? cloneSharingDayMaps(source)
    : structuredClone(source);
  const event =
    recordEntry(next.eventConsistency, eventName) ??
    setOwnValue(next.eventConsistency, eventName, createEventConsistency());
  const maps = (recordEntry(next.mapData, eventName) ??
    setOwnValue(next.mapData, eventName, {})) as Record<string, DayMapData>;
  const definitions = (recordEntry(next.hallDefinitions, eventName) ??
    setOwnValue(next.hallDefinitions, eventName, {})) as Record<
    string,
    HallDefinition[]
  >;
  const rotations =
    recordEntry(next.mapRotationSettings, eventName) ??
    setOwnValue(next.mapRotationSettings, eventName, {});
  const viewports =
    recordEntry(next.mapViewportSettings, eventName) ??
    setOwnValue(next.mapViewportSettings, eventName, {});
  const days = collectEventDays(
    recordEntry(source.eventLists, eventName) as ShoppingItem[],
    recordEntry(source.executeModeItems, eventName),
    recordEntry(source.dayModes, eventName),
    event.days,
  );
  const affectedDays = new Set<string>(),
    changedMaps = new Set<string>(),
    deletedSimpleKeys = new Set<string>();
  const details: string[] = [];
  for (const target of targets) {
    const choice =
      options.targetMapKeys?.[target.eventDate] ??
      getDayConsistency(event, target.eventDate)?.selectedMapKey;
    const resolved = resolveDayMap(
      recordEntry(source.mapData, eventName) as Record<string, DayMapData>,
      target.eventDate,
      choice,
    );
    if (resolved.status === "selection-required")
      throw new Error(
        `${target.eventDate}: 更新する実在マップを選択してください。`,
      );
    const key =
      resolved.status === "resolved" ? resolved.key : target.mapTabName;
    if (normalizeMapDay(key) !== normalizeMapDay(target.eventDate))
      throw new Error("マップ名と対象日付が一致しません。");
    if (changedMaps.has(key))
      throw new Error(`更新先「${key}」が重複しています。`);
    changedMaps.add(key);
    const dependentDays = days.filter(
      (day) =>
        dayMapDependencies(
          recordEntry(source.mapData, eventName) as Record<string, DayMapData>,
          recordEntry(source.eventConsistency, eventName),
          day,
        ).includes(key) || sameDay(day, target.eventDate),
    );
    dependentDays.forEach((day) => affectedDays.add(day));
    details.push(
      `更新する実在マップ: ${key} / 依存する日付: ${dependentDays.join("、")}`,
    );
    ensureDayConsistency(event, target.eventDate, [
      recordEntry(next.executeModeItems, eventName),
      recordEntry(next.dayModes, eventName),
    ]).selectedMapKey = key;
    // Worker DTOs retain optional undefined fields; persistence omits them.
    maps[key] = JSON.parse(JSON.stringify(target.mapData)) as DayMapData;
    delete definitions[key];
    const angle = normalizeRotationAngle(target.initialAngle);
    rotations[key] = {
      initialAngle: angle,
      mapTabAngle: angle,
      focusModeAngle: angle,
    };
    delete viewports[key];
    if (!options.preserveMaplessHalls)
      for (const day of dependentDays) {
        const simple = resolveSimpleKey(definitions, day);
        if (simple.status === "ambiguous")
          throw new Error(`${day}: 簡易ホールの保存先を先に統合してください。`);
        if (simple.status === "resolved") {
          deletedSimpleKeys.add(simple.key);
          delete definitions[simple.key];
          details.push(
            `簡易ホールを削除: ${simple.key}（この日付の全マップへ反映）`,
          );
        }
      }
  }
  event.blockDetectionSettings = structuredClone(settings);
  const plan = planProjectedMutation(
    source,
    {
      mapData: next.mapData,
      hallDefinitions: next.hallDefinitions,
      mapRotationSettings: next.mapRotationSettings,
      mapViewportSettings: next.mapViewportSettings,
      eventConsistency: next.eventConsistency,
    },
    {
      eventName,
      day: targets[0]?.eventDate ?? "",
      confirm: true,
      mergeDuplicateDays: false,
    },
    {},
    undefined,
    false,
    // next.mapData is this plan's own: fresh records, the imported maps just
    // copied above, and the other day maps shared with the source. It is not
    // copied a second time.
    shareUnchangedMaps,
  );
  // Reimport discards positions defined on the previous drawing, preserving visibility.
  for (const { mapKey, context } of mapContextEntries(
    recordEntry(plan.snapshot.eventConsistency, eventName),
  ))
    if (mapKey !== null && changedMaps.has(mapKey) && context.route)
      context.route.visitOrder = [];
  if (options.skipImpactConfirmation) return { snapshot: plan.snapshot };

  const affected = (snapshot: PersistenceSnapshot) => ({
    maps: Object.fromEntries(
      [...changedMaps].map((key) => [
        key,
        recordEntry(snapshot.mapData, eventName)?.[key] ?? null,
      ]),
    ),
    definitions: Object.fromEntries(
      [...changedMaps, ...deletedSimpleKeys].map((key) => [
        key,
        recordEntry(snapshot.hallDefinitions, eventName)?.[key] ?? null,
      ]),
    ),
    rotations: Object.fromEntries(
      [...changedMaps].map((key) => [
        key,
        recordEntry(snapshot.mapRotationSettings, eventName)?.[key] ?? null,
      ]),
    ),
    viewports: Object.fromEntries(
      [...changedMaps].map((key) => [
        key,
        recordEntry(snapshot.mapViewportSettings, eventName)?.[key] ?? null,
      ]),
    ),
    detection: recordEntry(snapshot.eventConsistency, eventName)
      .blockDetectionSettings,
    contexts: Object.fromEntries(
      Object.entries(
        recordEntry(snapshot.eventConsistency, eventName).days,
      ).filter(([day]) =>
        [...affectedDays].some((value) => sameDay(value, day)),
      ),
    ),
    placements: (recordEntry(snapshot.eventLists, eventName) as ShoppingItem[])
      .filter((item) =>
        [...affectedDays].some((day) => sameDay(day, item.eventDate)),
      )
      .map((item) => ({
        id: item.id,
        eventDate: item.eventDate,
        block: item.block,
        number: item.number,
        priority: item.priorityLevel,
      })),
  });
  // 所属と巡回を判定し直す品目を、サークル名・タイトル・場所で示す。
  const affectedItems = (
    recordEntry(plan.snapshot.eventLists, eventName) as ShoppingItem[]
  ).filter((item) =>
    [...affectedDays].some((day) => sameDay(day, item.eventDate)),
  );
  const listedItemLimit = 20;
  const affectedItemDetails =
    affectedItems.length === 0
      ? []
      : [
          [
            `所属と巡回を判定し直すアイテム: ${affectedItems.length}件`,
            ...affectedItems
              .slice(0, listedItemLimit)
              .map(
                (item) =>
                  `・${item.circle || "（サークル名なし）"}「${item.title || "（タイトルなし）"}」 ${item.eventDate} ${item.block}-${item.number}`,
              ),
            ...(affectedItems.length > listedItemLimit
              ? [`ほか${affectedItems.length - listedItemLimit}件`]
              : []),
          ].join("\n"),
        ];
  return {
    snapshot: plan.snapshot,
    confirmation: {
      title: "マップ再取り込みの影響を確認",
      details: [
        ...details,
        ...affectedItemDetails,
        ...(plan.confirmation?.details ?? []),
        `変更後の関連設定\n${JSON.stringify(affected(plan.snapshot), null, 2)}`,
      ],
      comparison: { before: affected(source), after: affected(plan.snapshot) },
    },
  };
}
