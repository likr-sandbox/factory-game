// Pure headless save/load serialization and validation for WorldState
// Pure TypeScript - ZERO external UI or runtime environment dependencies

import type {
  ActiveQuestState,
  AgentPolicyState,
  BeltItem,
  BuildingState,
  BuildingType,
  DeliveryRecord,
  Direction,
  EndlessResearchState,
  MaterialId,
  OutputSplitMode,
  PowerGridState,
  RecipeId,
  ResourceDeposit,
  SensorEvent,
  SensorEventType,
  TerrainType,
  Tile,
  ToolNodeId,
  UndergroundMode,
  UndergroundTransitItem,
  UpgradeLevel,
  UtilizationHistoryState,
  WorldState,
} from "./types";
import {
  BUILDING_CATALOG,
  MATERIAL_CATALOG,
  RECIPE_CATALOG,
  TECH_CATALOG,
} from "./catalog";
import {
  BASELINE_AP_REGEN_PER_MINUTE,
  BASELINE_MAX_AP,
  TOOL_NODE_CATALOG,
  computeApLimitsForNodes,
  createDefaultAgentPolicy,
} from "./agentPolicy";
import {
  UTILIZATION_MAX_WORD_VALUE,
  UTILIZATION_WINDOW_TICKS,
  UTILIZATION_WORD_COUNT,
} from "./utilization";
import {
  getBuildingFootprint,
  isValidVariantForType,
  supportsOutputSplit,
} from "./variants";
import { isBuildingUpgradeable, isValidUpgradeLevel } from "./upgrades";

export const SAVE_FORMAT_VERSION = 2 as const;
const MAX_WORLD_DIMENSION = 256;

export interface SaveDataV1 {
  version: 1;
  savedAt?: string;
  world: WorldState;
}

export interface SaveDataV2 {
  version: typeof SAVE_FORMAT_VERSION;
  savedAt?: string;
  world: WorldState;
}

export type SaveData = SaveDataV2;

export type DeserializeResult =
  | { success: true; world: WorldState }
  | { success: false; error: string };

interface DynamicQuestFields {
  questCatalogId?: string;
  targets?: Record<string, number>;
  rewardPoints?: number;
}

type ClonedQuestState = ActiveQuestState & DynamicQuestFields;

const DANGEROUS_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const VALID_DIRECTIONS: ReadonlySet<Direction> = new Set(["N", "E", "S", "W"]);
const VALID_TERRAINS: ReadonlySet<TerrainType> = new Set([
  "grass",
  "rock",
  "water",
]);
const VALID_UNDERGROUND_MODES: ReadonlySet<UndergroundMode> = new Set([
  "in",
  "out",
]);
const VALID_SENSOR_EVENT_TYPES: ReadonlySet<SensorEventType> = new Set([
  "high_load",
  "jam",
  "low_deposit",
  "depleted",
  "overload",
]);
const VALID_OUTPUT_SPLITS: ReadonlySet<OutputSplitMode> = new Set([
  "balanced",
  "slag_right",
]);
function getSaveBuildingFootprint(
  type: BuildingType,
  variantId?: string
): { width: number; height: number } {
  return getBuildingFootprint(type, variantId);
}

function hasOwn<T extends object>(obj: T, key: string): key is Extract<keyof T, string> {
  return !DANGEROUS_KEYS.has(key) && Object.prototype.hasOwnProperty.call(obj, key);
}

function setSafeProp<T extends Record<string, unknown>>(
  target: T,
  key: string,
  value: unknown
): void {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function cloneNumberRecord<K extends string = string>(
  source: Partial<Record<K, number>>
): Partial<Record<K, number>> {
  const result: Partial<Record<K, number>> = {};
  for (const key of Object.keys(source)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    const val = (source as Record<string, unknown>)[key];
    if (val !== undefined) {
      setSafeProp(result as Record<string, unknown>, key, val);
    }
  }
  return result;
}

function cloneStrictNumberRecord(
  source: Record<string, number>
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const key of Object.keys(source)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    const val = source[key];
    if (val !== undefined) {
      setSafeProp(result, key, val);
    }
  }
  return result;
}

function cloneBeltItem(item: BeltItem): BeltItem {
  return {
    material: item.material,
    movedAtTick: item.movedAtTick,
  };
}

function cloneUndergroundTransitItem(
  item: UndergroundTransitItem
): UndergroundTransitItem {
  return {
    material: item.material,
    readyAtTick: item.readyAtTick,
  };
}

function cloneUtilizationHistory(
  history: UtilizationHistoryState
): UtilizationHistoryState {
  return {
    words: [...history.words],
    head: history.head,
    count: history.count,
    activeCount: history.activeCount,
    starvedCount: history.starvedCount,
    blockedCount: history.blockedCount,
  };
}

function cloneBuilding(building: BuildingState): BuildingState {
  const cloned: BuildingState = {
    id: building.id,
    type: building.type,
    x: building.x,
    y: building.y,
    direction: building.direction,
    inputBuffer: cloneNumberRecord<MaterialId>(building.inputBuffer),
    outputBuffer: cloneNumberRecord<MaterialId>(building.outputBuffer),
    beltItems: building.beltItems.map(cloneBeltItem),
    craftProgress: building.craftProgress,
    roundRobinIndex: building.roundRobinIndex,
    faulted: building.faulted,
    load: building.load,
    idleTicks: building.idleTicks,
    blockedTicks: building.blockedTicks,
  };

  if (building.variantId !== undefined) {
    cloned.variantId = building.variantId;
  }
  if (building.upgradeLevel !== undefined) {
    cloned.upgradeLevel = building.upgradeLevel;
  }
  if (building.recipeId !== undefined) {
    cloned.recipeId = building.recipeId;
  }
  if (building.filterMaterial !== undefined) {
    cloned.filterMaterial = building.filterMaterial;
  }
  if (building.outputSplit !== undefined) {
    cloned.outputSplit = building.outputSplit;
  }
  if (building.lastSentTick !== undefined) {
    cloned.lastSentTick = building.lastSentTick;
  }
  if (building.undergroundMode !== undefined) {
    cloned.undergroundMode = building.undergroundMode;
  }
  if (building.undergroundTransit !== undefined) {
    cloned.undergroundTransit = building.undergroundTransit.map(
      cloneUndergroundTransitItem
    );
  }
  if (building.fuelTicksRemaining !== undefined) {
    cloned.fuelTicksRemaining = building.fuelTicksRemaining;
  }
  if (building.depositConsumeAcc !== undefined) {
    cloned.depositConsumeAcc = building.depositConsumeAcc;
  }
  if (building.rebateAcc !== undefined) {
    cloned.rebateAcc = cloneNumberRecord<MaterialId>(building.rebateAcc);
  }
  if (building.recycleExtractCounter !== undefined) {
    cloned.recycleExtractCounter = building.recycleExtractCounter;
  }
  if (building.utilizationHistory !== undefined) {
    cloned.utilizationHistory = cloneUtilizationHistory(building.utilizationHistory);
  }

  return cloned;
}

function cloneTile(tile: Tile): Tile {
  return {
    x: tile.x,
    y: tile.y,
    terrain: tile.terrain,
    deposit: tile.deposit
      ? {
          material: tile.deposit.material,
          remaining: tile.deposit.remaining,
          initialAmount: tile.deposit.initialAmount,
        }
      : null,
    buildingId: tile.buildingId,
  };
}

function cloneQuest(quest: ActiveQuestState): ClonedQuestState {
  const dyn = quest as ClonedQuestState;
  const cloned: ClonedQuestState = {
    questId: quest.questId,
    stepIndex: quest.stepIndex,
    progress: cloneStrictNumberRecord(quest.progress),
    startedAtTick: quest.startedAtTick,
  };

  if (dyn.questCatalogId !== undefined) {
    cloned.questCatalogId = dyn.questCatalogId;
  }
  if (dyn.targets !== undefined) {
    cloned.targets = cloneStrictNumberRecord(dyn.targets);
  }
  if (dyn.rewardPoints !== undefined) {
    cloned.rewardPoints = dyn.rewardPoints;
  }

  return cloned;
}

function cloneWorld(world: WorldState): WorldState {
  const buildings: Record<string, BuildingState> = {};
  for (const key of Object.keys(world.buildings)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    const b = world.buildings[key];
    if (b) {
      setSafeProp(buildings, key, cloneBuilding(b));
    }
  }

  const cloned: WorldState = {
    seed: world.seed,
    width: world.width,
    height: world.height,
    tick: world.tick,
    rngState: world.rngState,
    tiles: world.tiles.map((row) => row.map(cloneTile)),
    buildings,
    nextBuildingId: world.nextBuildingId,
    hubOrigin: {
      x: world.hubOrigin.x,
      y: world.hubOrigin.y,
    },
    delivered: cloneNumberRecord<MaterialId>(world.delivered),
    deliveryHistory: world.deliveryHistory.map((d) => ({
      tick: d.tick,
      material: d.material,
      amount: d.amount,
    })),
    unlockedTechs: [...world.unlockedTechs],
    completedQuests: [...world.completedQuests],
  };

  if (world.researchPoints !== undefined) {
    cloned.researchPoints = world.researchPoints;
  }
  if (world.tutorialPhase !== undefined) {
    cloned.tutorialPhase = world.tutorialPhase;
  }
  if (world.completedTutorialSteps !== undefined) {
    cloned.completedTutorialSteps = [...world.completedTutorialSteps];
  }
  if (world.activeQuests !== undefined) {
    cloned.activeQuests = world.activeQuests.map(cloneQuest);
  }
  if (world.nextQuestId !== undefined) {
    cloned.nextQuestId = world.nextQuestId;
  }
  if (world.spm !== undefined) {
    cloned.spm = cloneNumberRecord<string>(world.spm);
  }
  if (world.stockpile !== undefined) {
    cloned.stockpile = cloneNumberRecord<MaterialId>(world.stockpile);
  }
  if (world.power !== undefined) {
    cloned.power = {
      supplyKw: world.power.supplyKw,
      demandKw: world.power.demandKw,
      powerRatio: world.power.powerRatio,
      generatorCount: world.power.generatorCount,
      activeGeneratorCount: world.power.activeGeneratorCount,
    };
  }
  if (world.endlessResearch !== undefined) {
    cloned.endlessResearch = {
      miningLevel: world.endlessResearch.miningLevel,
      craftingLevel: world.endlessResearch.craftingLevel,
    };
  }
  if (world.webmcpActionCount !== undefined) {
    cloned.webmcpActionCount = world.webmcpActionCount;
  }
  if (world.undergroundMovedTotal !== undefined) {
    cloned.undergroundMovedTotal = world.undergroundMovedTotal;
  }
  if (world.recycledSlagTotal !== undefined) {
    cloned.recycledSlagTotal = world.recycledSlagTotal;
  }
  if (world.sensorEvents !== undefined) {
    cloned.sensorEvents = world.sensorEvents.map((ev) => ({
      tick: ev.tick,
      sensorId: ev.sensorId,
      buildingId: ev.buildingId,
      buildingType: ev.buildingType,
      x: ev.x,
      y: ev.y,
      eventType: ev.eventType,
      message: ev.message,
    }));
  }
  if (world.sensorEventCooldowns !== undefined) {
    cloned.sensorEventCooldowns = cloneStrictNumberRecord(
      world.sensorEventCooldowns
    );
  }
  if (world.agentPolicy !== undefined) {
    cloned.agentPolicy = {
      unlockedToolNodes: [...world.agentPolicy.unlockedToolNodes],
      ap: world.agentPolicy.ap,
      maxAp: world.agentPolicy.maxAp,
      apRegenPerMinute: world.agentPolicy.apRegenPerMinute,
      lastApTick: world.agentPolicy.lastApTick,
      ...(world.agentPolicy.zeroApOpsThisTick !== undefined && {
        zeroApOpsThisTick: world.agentPolicy.zeroApOpsThisTick,
      }),
      ...(world.agentPolicy.zeroApOpsTick !== undefined && {
        zeroApOpsTick: world.agentPolicy.zeroApOpsTick,
      }),
    };
  }

  return cloned;
}

export function serializeWorldToData(
  world: WorldState,
  savedAt?: string
): SaveDataV2 {
  const data: SaveDataV2 = {
    version: SAVE_FORMAT_VERSION,
    world: cloneWorld(world),
  };
  if (savedAt !== undefined) {
    data.savedAt = savedAt;
  }
  return data;
}

export function serializeWorld(world: WorldState, savedAt?: string): string {
  return JSON.stringify(serializeWorldToData(world, savedAt));
}

// ============================================================================
// Validation helpers
// ============================================================================

type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function ok<T>(value: T): ValidationResult<T> {
  return { ok: true, value };
}

function err<T = never>(error: string): ValidationResult<T> {
  return { ok: false, error };
}

function validatePlainObject(
  value: unknown,
  label: string
): ValidationResult<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return err(`${label} must be a plain object`);
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return err(`${label} must be a plain object`);
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (DANGEROUS_KEYS.has(key)) {
      return err(`${label} contains forbidden property "${key}"`);
    }
  }
  return ok(obj);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isNonNegativeFinite(v: unknown): v is number {
  return isFiniteNumber(v) && v >= 0;
}

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function isPositiveInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 1;
}

function validateMaterialCountMap(
  value: unknown,
  label: string,
  requirePositive: boolean = false
): ValidationResult<Partial<Record<MaterialId, number>>> {
  const objRes = validatePlainObject(value, label);
  if (!objRes.ok) return objRes;

  const out: Partial<Record<MaterialId, number>> = {};
  for (const key of Object.keys(objRes.value)) {
    if (!hasOwn(MATERIAL_CATALOG, key)) {
      return err(`${label} contains unknown material "${key}"`);
    }
    const count = objRes.value[key];
    if (!isFiniteNumber(count) || (requirePositive ? count <= 0 : count < 0)) {
      return err(
        `${label}.${key} must be a finite ${requirePositive ? "positive" : "non-negative"} number`
      );
    }
    setSafeProp(out as Record<string, unknown>, key, count);
  }
  return ok(out);
}

function validateStringArray(
  value: unknown,
  label: string
): ValidationResult<string[]> {
  if (!Array.isArray(value)) {
    return err(`${label} must be an array`);
  }
  const out: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== "string") {
      return err(`${label}[${i}] must be a string`);
    }
    out.push(item);
  }
  return ok(out);
}

function validateBuilding(
  rawKey: string,
  rawVal: unknown,
  width: number,
  height: number,
  hubOrigin: { x: number; y: number }
): ValidationResult<BuildingState> {
  const bRes = validatePlainObject(rawVal, `world.buildings.${rawKey}`);
  if (!bRes.ok) return bRes;
  const b = bRes.value;

  if (typeof b.id !== "string" || b.id !== rawKey || b.id.length === 0) {
    return err(`Building "${rawKey}" has mismatched or empty id`);
  }
  if (typeof b.type !== "string" || !hasOwn(BUILDING_CATALOG, b.type)) {
    return err(`Building "${rawKey}" has invalid type`);
  }
  const buildingType = b.type as BuildingType;

  if (
    typeof b.x !== "number" ||
    !Number.isInteger(b.x) ||
    typeof b.y !== "number" ||
    !Number.isInteger(b.y)
  ) {
    return err(`Building "${rawKey}" coordinates must be integers`);
  }

  let variantId: string | undefined;
  if (b.variantId !== undefined) {
    if (
      typeof b.variantId !== "string" ||
      b.variantId.length === 0 ||
      !isValidVariantForType(buildingType, b.variantId)
    ) {
      return err(
        `Building "${rawKey}" has invalid variantId "${String(b.variantId)}" for type "${buildingType}"`
      );
    }
    variantId = b.variantId;
  }

  let upgradeLevel: UpgradeLevel | undefined;
  if (b.upgradeLevel !== undefined) {
    if (!isValidUpgradeLevel(b.upgradeLevel)) {
      return err(
        `Building "${rawKey}" has invalid upgradeLevel "${String(b.upgradeLevel)}"`
      );
    }
    if (b.upgradeLevel > 1 && !isBuildingUpgradeable(buildingType)) {
      return err(
        `Building "${rawKey}" (${buildingType}) cannot have upgradeLevel ${b.upgradeLevel}`
      );
    }
    upgradeLevel = b.upgradeLevel;
  }

  const footprint = getSaveBuildingFootprint(buildingType, variantId);

  if (buildingType === "hub") {
    if (b.x !== hubOrigin.x || b.y !== hubOrigin.y) {
      return err(
        `Hub building "${rawKey}" position (${b.x},${b.y}) does not match hubOrigin (${hubOrigin.x},${hubOrigin.y})`
      );
    }
  } else {
    if (
      b.x < 0 ||
      b.x + footprint.width > width ||
      b.y < 0 ||
      b.y + footprint.height > height
    ) {
      return err(`Building "${rawKey}" coordinates (${b.x},${b.y}) out of bounds`);
    }
  }

  if (
    typeof b.direction !== "string" ||
    !VALID_DIRECTIONS.has(b.direction as Direction)
  ) {
    return err(`Building "${rawKey}" has invalid direction`);
  }
  const direction = b.direction as Direction;

  let recipeId: RecipeId | undefined;
  if (b.recipeId !== undefined) {
    if (typeof b.recipeId !== "string" || !hasOwn(RECIPE_CATALOG, b.recipeId)) {
      return err(`Building "${rawKey}" has invalid recipeId`);
    }
    recipeId = b.recipeId as RecipeId;
  }

  let filterMaterial: MaterialId | undefined;
  if (b.filterMaterial !== undefined) {
    if (
      typeof b.filterMaterial !== "string" ||
      !hasOwn(MATERIAL_CATALOG, b.filterMaterial)
    ) {
      return err(`Building "${rawKey}" has invalid filterMaterial`);
    }
    filterMaterial = b.filterMaterial as MaterialId;
  }

  let undergroundMode: UndergroundMode | undefined;
  if (b.undergroundMode !== undefined) {
    if (
      typeof b.undergroundMode !== "string" ||
      !VALID_UNDERGROUND_MODES.has(b.undergroundMode as UndergroundMode)
    ) {
      return err(`Building "${rawKey}" has invalid undergroundMode`);
    }
    undergroundMode = b.undergroundMode as UndergroundMode;
  }

  let lastSentTick: number | undefined;
  if (b.lastSentTick !== undefined) {
    if (!isNonNegativeInt(b.lastSentTick)) {
      return err(`Building "${rawKey}".lastSentTick must be a non-negative integer`);
    }
    lastSentTick = b.lastSentTick;
  }

  const inputRes = validateMaterialCountMap(
    b.inputBuffer,
    `world.buildings.${rawKey}.inputBuffer`
  );
  if (!inputRes.ok) return inputRes;

  const outputRes = validateMaterialCountMap(
    b.outputBuffer,
    `world.buildings.${rawKey}.outputBuffer`
  );
  if (!outputRes.ok) return outputRes;

  if (!Array.isArray(b.beltItems)) {
    return err(`Building "${rawKey}".beltItems must be an array`);
  }
  const beltItems: BeltItem[] = [];
  for (let i = 0; i < b.beltItems.length; i++) {
    const itemRes = validatePlainObject(
      b.beltItems[i],
      `world.buildings.${rawKey}.beltItems[${i}]`
    );
    if (!itemRes.ok) return itemRes;
    const item = itemRes.value;
    if (
      typeof item.material !== "string" ||
      !hasOwn(MATERIAL_CATALOG, item.material)
    ) {
      return err(`Building "${rawKey}".beltItems[${i}] has invalid material`);
    }
    if (!isNonNegativeInt(item.movedAtTick)) {
      return err(
        `Building "${rawKey}".beltItems[${i}].movedAtTick must be a non-negative integer`
      );
    }
    beltItems.push({
      material: item.material as MaterialId,
      movedAtTick: item.movedAtTick,
    });
  }

  let undergroundTransit: UndergroundTransitItem[] | undefined;
  if (b.undergroundTransit !== undefined) {
    if (!Array.isArray(b.undergroundTransit)) {
      return err(`Building "${rawKey}".undergroundTransit must be an array`);
    }
    undergroundTransit = [];
    for (let i = 0; i < b.undergroundTransit.length; i++) {
      const tRes = validatePlainObject(
        b.undergroundTransit[i],
        `world.buildings.${rawKey}.undergroundTransit[${i}]`
      );
      if (!tRes.ok) return tRes;
      const t = tRes.value;
      if (
        typeof t.material !== "string" ||
        !hasOwn(MATERIAL_CATALOG, t.material)
      ) {
        return err(
          `Building "${rawKey}".undergroundTransit[${i}] has invalid material`
        );
      }
      if (!isNonNegativeInt(t.readyAtTick)) {
        return err(
          `Building "${rawKey}".undergroundTransit[${i}].readyAtTick must be a non-negative integer`
        );
      }
      undergroundTransit.push({
        material: t.material as MaterialId,
        readyAtTick: t.readyAtTick,
      });
    }
  }

  if (!isNonNegativeFinite(b.craftProgress)) {
    return err(`Building "${rawKey}".craftProgress must be a finite non-negative number`);
  }
  if (!isNonNegativeInt(b.roundRobinIndex)) {
    return err(`Building "${rawKey}".roundRobinIndex must be a non-negative integer`);
  }
  if (typeof b.faulted !== "boolean") {
    return err(`Building "${rawKey}".faulted must be a boolean`);
  }
  if (!isNonNegativeFinite(b.load)) {
    return err(`Building "${rawKey}".load must be a finite non-negative number`);
  }
  if (!isNonNegativeFinite(b.idleTicks)) {
    return err(`Building "${rawKey}".idleTicks must be a finite non-negative number`);
  }
  if (!isNonNegativeFinite(b.blockedTicks)) {
    return err(`Building "${rawKey}".blockedTicks must be a finite non-negative number`);
  }

  let fuelTicksRemaining: number | undefined;
  if (b.fuelTicksRemaining !== undefined) {
    if (!isNonNegativeFinite(b.fuelTicksRemaining)) {
      return err(
        `Building "${rawKey}".fuelTicksRemaining must be a finite non-negative number`
      );
    }
    fuelTicksRemaining = b.fuelTicksRemaining;
  }

  let outputSplit: OutputSplitMode | undefined;
  if (b.outputSplit !== undefined) {
    if (
      typeof b.outputSplit !== "string" ||
      !VALID_OUTPUT_SPLITS.has(b.outputSplit as OutputSplitMode)
    ) {
      return err(`Building "${rawKey}" has invalid outputSplit`);
    }
    if (!supportsOutputSplit({ type: buildingType, variantId })) {
      return err(
        `Building "${rawKey}" (${buildingType}:${variantId ?? "standard"}) does not support outputSplit`
      );
    }
    outputSplit = b.outputSplit as OutputSplitMode;
  }

  let depositConsumeAcc: number | undefined;
  if (b.depositConsumeAcc !== undefined) {
    if (!isNonNegativeFinite(b.depositConsumeAcc)) {
      return err(
        `Building "${rawKey}".depositConsumeAcc must be a finite non-negative number`
      );
    }
    depositConsumeAcc = b.depositConsumeAcc;
  }

  let rebateAcc: Partial<Record<MaterialId, number>> | undefined;
  if (b.rebateAcc !== undefined) {
    const rebateRes = validateMaterialCountMap(
      b.rebateAcc,
      `world.buildings.${rawKey}.rebateAcc`
    );
    if (!rebateRes.ok) return rebateRes;
    rebateAcc = rebateRes.value;
  }

  let recycleExtractCounter: number | undefined;
  if (b.recycleExtractCounter !== undefined) {
    if (!isNonNegativeInt(b.recycleExtractCounter)) {
      return err(
        `Building "${rawKey}".recycleExtractCounter must be a non-negative integer`
      );
    }
    recycleExtractCounter = b.recycleExtractCounter;
  }

  let utilizationHistory: UtilizationHistoryState | undefined;
  if (b.utilizationHistory !== undefined) {
    const uhRes = validateUtilizationHistory(
      b.utilizationHistory,
      `world.buildings.${rawKey}.utilizationHistory`
    );
    if (!uhRes.ok) return uhRes;
    utilizationHistory = uhRes.value;
  }

  const building: BuildingState = {
    id: b.id,
    type: buildingType,
    x: b.x,
    y: b.y,
    direction,
    inputBuffer: inputRes.value,
    outputBuffer: outputRes.value,
    beltItems,
    craftProgress: b.craftProgress,
    roundRobinIndex: b.roundRobinIndex,
    faulted: b.faulted,
    load: b.load,
    idleTicks: b.idleTicks,
    blockedTicks: b.blockedTicks,
  };

  if (variantId !== undefined) building.variantId = variantId;
  if (upgradeLevel !== undefined) building.upgradeLevel = upgradeLevel;
  if (recipeId !== undefined) building.recipeId = recipeId;
  if (filterMaterial !== undefined) building.filterMaterial = filterMaterial;
  if (outputSplit !== undefined) building.outputSplit = outputSplit;
  if (lastSentTick !== undefined) building.lastSentTick = lastSentTick;
  if (undergroundMode !== undefined) building.undergroundMode = undergroundMode;
  if (undergroundTransit !== undefined) {
    building.undergroundTransit = undergroundTransit;
  }
  if (fuelTicksRemaining !== undefined) {
    building.fuelTicksRemaining = fuelTicksRemaining;
  }
  if (depositConsumeAcc !== undefined) {
    building.depositConsumeAcc = depositConsumeAcc;
  }
  if (rebateAcc !== undefined) {
    building.rebateAcc = rebateAcc;
  }
  if (recycleExtractCounter !== undefined) {
    building.recycleExtractCounter = recycleExtractCounter;
  }
  if (utilizationHistory !== undefined) {
    building.utilizationHistory = utilizationHistory;
  }

  return ok(building);
}

function validateUtilizationHistory(
  raw: unknown,
  label: string
): ValidationResult<UtilizationHistoryState> {
  const res = validatePlainObject(raw, label);
  if (!res.ok) return res;
  const u = res.value;

  if (!Array.isArray(u.words) || u.words.length !== UTILIZATION_WORD_COUNT) {
    return err(`${label}.words must be an array of length ${UTILIZATION_WORD_COUNT}`);
  }
  const words: number[] = [];
  for (let i = 0; i < u.words.length; i++) {
    const w = u.words[i];
    if (
      typeof w !== "number" ||
      !Number.isInteger(w) ||
      w < 0 ||
      w > UTILIZATION_MAX_WORD_VALUE
    ) {
      return err(`${label}.words[${i}] must be a 30-bit unsigned integer`);
    }
    words.push(w);
  }

  if (
    typeof u.head !== "number" ||
    !Number.isInteger(u.head) ||
    u.head < 0 ||
    u.head >= UTILIZATION_WINDOW_TICKS
  ) {
    return err(`${label}.head must be an integer in [0, ${UTILIZATION_WINDOW_TICKS - 1}]`);
  }
  if (
    typeof u.count !== "number" ||
    !Number.isInteger(u.count) ||
    u.count < 0 ||
    u.count > UTILIZATION_WINDOW_TICKS
  ) {
    return err(`${label}.count must be an integer in [0, ${UTILIZATION_WINDOW_TICKS}]`);
  }
  if (!isNonNegativeInt(u.activeCount) || u.activeCount > u.count) {
    return err(`${label}.activeCount must be an integer in [0, count]`);
  }
  if (!isNonNegativeInt(u.starvedCount) || u.starvedCount > u.count) {
    return err(`${label}.starvedCount must be an integer in [0, count]`);
  }
  if (!isNonNegativeInt(u.blockedCount) || u.blockedCount > u.count) {
    return err(`${label}.blockedCount must be an integer in [0, count]`);
  }
  if (u.activeCount + u.starvedCount + u.blockedCount > u.count) {
    return err(`${label} counts exceed total sample count`);
  }

  return ok({
    words,
    head: u.head,
    count: u.count,
    activeCount: u.activeCount,
    starvedCount: u.starvedCount,
    blockedCount: u.blockedCount,
  });
}

function validateAgentPolicy(
  raw: unknown
): ValidationResult<AgentPolicyState> {
  const res = validatePlainObject(raw, "world.agentPolicy");
  if (!res.ok) return res;
  const p = res.value;

  const nodesRes = validateStringArray(
    p.unlockedToolNodes,
    "world.agentPolicy.unlockedToolNodes"
  );
  if (!nodesRes.ok) return nodesRes;

  const unlockedToolNodes: ToolNodeId[] = [];
  const seenNodes = new Set<string>();
  for (let i = 0; i < nodesRes.value.length; i++) {
    const nodeId = nodesRes.value[i]!;
    if (!hasOwn(TOOL_NODE_CATALOG, nodeId)) {
      return err(
        `world.agentPolicy.unlockedToolNodes[${i}] unknown node "${nodeId}"`
      );
    }
    if (seenNodes.has(nodeId)) {
      return err(
        `world.agentPolicy.unlockedToolNodes[${i}] duplicate node "${nodeId}"`
      );
    }
    seenNodes.add(nodeId);
    unlockedToolNodes.push(nodeId as ToolNodeId);
  }

  for (const nodeId of unlockedToolNodes) {
    const def = TOOL_NODE_CATALOG[nodeId];
    for (const prereq of def.prerequisites) {
      if (!seenNodes.has(prereq)) {
        return err(
          `world.agentPolicy.unlockedToolNodes missing prerequisite "${prereq}" for "${nodeId}"`
        );
      }
    }
  }

  const expectedLimits = computeApLimitsForNodes(unlockedToolNodes);

  if (!isFiniteNumber(p.maxAp) || p.maxAp !== expectedLimits.maxAp || p.maxAp < BASELINE_MAX_AP) {
    return err(
      `world.agentPolicy.maxAp must equal ${expectedLimits.maxAp} for unlockedToolNodes`
    );
  }
  if (
    !isFiniteNumber(p.apRegenPerMinute) ||
    p.apRegenPerMinute !== expectedLimits.apRegenPerMinute ||
    p.apRegenPerMinute < BASELINE_AP_REGEN_PER_MINUTE
  ) {
    return err(
      `world.agentPolicy.apRegenPerMinute must equal ${expectedLimits.apRegenPerMinute} for unlockedToolNodes`
    );
  }
  if (!isNonNegativeFinite(p.ap) || p.ap > p.maxAp) {
    return err(`world.agentPolicy.ap must be a finite number in [0, ${p.maxAp}]`);
  }
  if (!isNonNegativeInt(p.lastApTick)) {
    return err("world.agentPolicy.lastApTick must be an integer >= 0");
  }

  const policy: AgentPolicyState = {
    unlockedToolNodes,
    ap: p.ap,
    maxAp: p.maxAp,
    apRegenPerMinute: p.apRegenPerMinute,
    lastApTick: p.lastApTick,
  };

  if (p.zeroApOpsThisTick !== undefined) {
    if (!isNonNegativeInt(p.zeroApOpsThisTick)) {
      return err(
        "world.agentPolicy.zeroApOpsThisTick must be an integer >= 0"
      );
    }
    policy.zeroApOpsThisTick = p.zeroApOpsThisTick;
  }

  if (p.zeroApOpsTick !== undefined) {
    if (!isNonNegativeInt(p.zeroApOpsTick)) {
      return err("world.agentPolicy.zeroApOpsTick must be an integer >= 0");
    }
    policy.zeroApOpsTick = p.zeroApOpsTick;
  }

  return ok(policy);
}

export function migrateV1ToV2(world: WorldState): WorldState {
  if (!world.agentPolicy) {
    world.agentPolicy = createDefaultAgentPolicy(world.tick);
  }
  for (const building of Object.values(world.buildings)) {
    if (building.variantId === undefined) {
      building.variantId = "standard";
    }
  }
  return world;
}

function validateTile(
  rawTile: unknown,
  expectedX: number,
  expectedY: number,
  buildings: Record<string, BuildingState>
): ValidationResult<Tile> {
  const tileRes = validatePlainObject(
    rawTile,
    `world.tiles[${expectedY}][${expectedX}]`
  );
  if (!tileRes.ok) return tileRes;
  const t = tileRes.value;

  if (t.x !== expectedX || t.y !== expectedY) {
    return err(
      `Tile at (${expectedX},${expectedY}) has mismatched coordinates (${String(t.x)},${String(t.y)})`
    );
  }
  if (
    typeof t.terrain !== "string" ||
    !VALID_TERRAINS.has(t.terrain as TerrainType)
  ) {
    return err(`Tile at (${expectedX},${expectedY}) has invalid terrain`);
  }

  let deposit: ResourceDeposit | null = null;
  if (t.deposit !== null) {
    const depRes = validatePlainObject(
      t.deposit,
      `world.tiles[${expectedY}][${expectedX}].deposit`
    );
    if (!depRes.ok) return depRes;
    const dep = depRes.value;
    if (
      typeof dep.material !== "string" ||
      !hasOwn(MATERIAL_CATALOG, dep.material)
    ) {
      return err(
        `Tile at (${expectedX},${expectedY}).deposit has invalid material`
      );
    }
    if (!isNonNegativeFinite(dep.remaining)) {
      return err(
        `Tile at (${expectedX},${expectedY}).deposit.remaining must be finite >= 0`
      );
    }
    if (!isNonNegativeFinite(dep.initialAmount)) {
      return err(
        `Tile at (${expectedX},${expectedY}).deposit.initialAmount must be finite >= 0`
      );
    }
    deposit = {
      material: dep.material as MaterialId,
      remaining: dep.remaining,
      initialAmount: dep.initialAmount,
    };
  }

  let buildingId: string | null = null;
  if (t.buildingId !== null) {
    if (typeof t.buildingId !== "string" || !hasOwn(buildings, t.buildingId)) {
      return err(
        `Tile at (${expectedX},${expectedY}) references missing building "${String(t.buildingId)}"`
      );
    }
    buildingId = t.buildingId;
  }

  return ok({
    x: expectedX,
    y: expectedY,
    terrain: t.terrain as TerrainType,
    deposit,
    buildingId,
  });
}

function validateActiveQuests(
  rawQuests: unknown
): ValidationResult<ClonedQuestState[]> {
  if (!Array.isArray(rawQuests)) {
    return err("world.activeQuests must be an array");
  }
  const quests: ClonedQuestState[] = [];
  for (let i = 0; i < rawQuests.length; i++) {
    const qRes = validatePlainObject(rawQuests[i], `world.activeQuests[${i}]`);
    if (!qRes.ok) return qRes;
    const q = qRes.value;

    if (typeof q.questId !== "string" || q.questId.length === 0) {
      return err(`world.activeQuests[${i}].questId must be a non-empty string`);
    }
    if (!isNonNegativeInt(q.stepIndex)) {
      return err(`world.activeQuests[${i}].stepIndex must be an integer >= 0`);
    }
    if (!isNonNegativeInt(q.startedAtTick)) {
      return err(
        `world.activeQuests[${i}].startedAtTick must be an integer >= 0`
      );
    }
    if (typeof q.questCatalogId !== "string" || q.questCatalogId.length === 0) {
      return err(
        `world.activeQuests[${i}].questCatalogId must be a non-empty string`
      );
    }
    if (!isNonNegativeFinite(q.rewardPoints)) {
      return err(
        `world.activeQuests[${i}].rewardPoints must be a finite number >= 0`
      );
    }

    const targetsRes = validateMaterialCountMap(
      q.targets,
      `world.activeQuests[${i}].targets`,
      true
    );
    if (!targetsRes.ok) return targetsRes;

    const progressRes = validateMaterialCountMap(
      q.progress,
      `world.activeQuests[${i}].progress`,
      false
    );
    if (!progressRes.ok) return progressRes;

    quests.push({
      questId: q.questId,
      stepIndex: q.stepIndex,
      progress: progressRes.value as Record<string, number>,
      startedAtTick: q.startedAtTick,
      questCatalogId: q.questCatalogId,
      targets: targetsRes.value as Record<string, number>,
      rewardPoints: q.rewardPoints,
    });
  }
  return ok(quests);
}

function validateSensorEvents(
  rawEvents: unknown,
  width: number,
  height: number
): ValidationResult<SensorEvent[]> {
  if (!Array.isArray(rawEvents)) {
    return err("world.sensorEvents must be an array");
  }
  const events: SensorEvent[] = [];
  for (let i = 0; i < rawEvents.length; i++) {
    const evRes = validatePlainObject(rawEvents[i], `world.sensorEvents[${i}]`);
    if (!evRes.ok) return evRes;
    const ev = evRes.value;

    if (!isNonNegativeInt(ev.tick)) {
      return err(`world.sensorEvents[${i}].tick must be an integer >= 0`);
    }
    if (typeof ev.sensorId !== "string") {
      return err(`world.sensorEvents[${i}].sensorId must be a string`);
    }
    if (typeof ev.buildingId !== "string") {
      return err(`world.sensorEvents[${i}].buildingId must be a string`);
    }
    if (
      typeof ev.buildingType !== "string" ||
      !hasOwn(BUILDING_CATALOG, ev.buildingType)
    ) {
      return err(`world.sensorEvents[${i}].buildingType is invalid`);
    }
    if (
      typeof ev.x !== "number" ||
      !Number.isInteger(ev.x) ||
      ev.x < 0 ||
      ev.x >= width ||
      typeof ev.y !== "number" ||
      !Number.isInteger(ev.y) ||
      ev.y < 0 ||
      ev.y >= height
    ) {
      return err(`world.sensorEvents[${i}] coordinates are invalid`);
    }
    if (
      typeof ev.eventType !== "string" ||
      !VALID_SENSOR_EVENT_TYPES.has(ev.eventType as SensorEventType)
    ) {
      return err(`world.sensorEvents[${i}].eventType is invalid`);
    }
    if (typeof ev.message !== "string") {
      return err(`world.sensorEvents[${i}].message must be a string`);
    }

    events.push({
      tick: ev.tick,
      sensorId: ev.sensorId,
      buildingId: ev.buildingId,
      buildingType: ev.buildingType as BuildingType,
      x: ev.x,
      y: ev.y,
      eventType: ev.eventType as SensorEventType,
      message: ev.message,
    });
  }
  return ok(events);
}

export function deserializeWorld(json: string): DeserializeResult {
  try {
    if (typeof json !== "string") {
      return { success: false, error: "Save data must be a JSON string" };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return { success: false, error: "Invalid JSON syntax" };
    }

    const rootRes = validatePlainObject(parsed, "saveData");
    if (!rootRes.ok) return { success: false, error: rootRes.error };
    const root = rootRes.value;

    if (root.version !== 1 && root.version !== SAVE_FORMAT_VERSION) {
      return {
        success: false,
        error: `Unsupported save version: ${String(root.version)}`,
      };
    }
    const saveVersion = root.version;

    if (root.savedAt !== undefined && typeof root.savedAt !== "string") {
      return { success: false, error: "saveData.savedAt must be a string" };
    }

    const worldRes = validatePlainObject(root.world, "world");
    if (!worldRes.ok) return { success: false, error: worldRes.error };
    const w = worldRes.value;

    // Dimensions & core scalars
    if (!isFiniteNumber(w.seed)) {
      return { success: false, error: "world.seed must be a finite number" };
    }
    if (
      typeof w.width !== "number" ||
      !Number.isInteger(w.width) ||
      w.width < 2 ||
      w.width > MAX_WORLD_DIMENSION
    ) {
      return {
        success: false,
        error: `world.width must be an integer in [2, ${MAX_WORLD_DIMENSION}]`,
      };
    }
    if (
      typeof w.height !== "number" ||
      !Number.isInteger(w.height) ||
      w.height < 2 ||
      w.height > MAX_WORLD_DIMENSION
    ) {
      return {
        success: false,
        error: `world.height must be an integer in [2, ${MAX_WORLD_DIMENSION}]`,
      };
    }
    const width = w.width;
    const height = w.height;

    if (!isNonNegativeInt(w.tick)) {
      return { success: false, error: "world.tick must be an integer >= 0" };
    }
    if (typeof w.rngState !== "number" || !Number.isInteger(w.rngState)) {
      return { success: false, error: "world.rngState must be a finite integer" };
    }
    if (!isPositiveInt(w.nextBuildingId)) {
      return {
        success: false,
        error: "world.nextBuildingId must be a positive integer",
      };
    }

    const hubOriginRes = validatePlainObject(w.hubOrigin, "world.hubOrigin");
    if (!hubOriginRes.ok) {
      return { success: false, error: hubOriginRes.error };
    }
    const rawHubOrigin = hubOriginRes.value;
    if (
      typeof rawHubOrigin.x !== "number" ||
      !Number.isInteger(rawHubOrigin.x) ||
      rawHubOrigin.x < 0 ||
      rawHubOrigin.x > width - 2 ||
      typeof rawHubOrigin.y !== "number" ||
      !Number.isInteger(rawHubOrigin.y) ||
      rawHubOrigin.y < 0 ||
      rawHubOrigin.y > height - 2
    ) {
      return {
        success: false,
        error: "world.hubOrigin must be integer coordinates within [0, width-2] x [0, height-2]",
      };
    }
    const hubOrigin = { x: rawHubOrigin.x, y: rawHubOrigin.y };

    // Validate buildings (preserving key insertion order)
    const buildingsObjRes = validatePlainObject(w.buildings, "world.buildings");
    if (!buildingsObjRes.ok) {
      return { success: false, error: buildingsObjRes.error };
    }

    const buildings: Record<string, BuildingState> = {};
    let hubBuilding: BuildingState | null = null;
    for (const key of Object.keys(buildingsObjRes.value)) {
      const bRes = validateBuilding(
        key,
        buildingsObjRes.value[key],
        width,
        height,
        hubOrigin
      );
      if (!bRes.ok) return { success: false, error: bRes.error };
      const building = bRes.value;
      if (building.type === "hub") {
        if (hubBuilding !== null) {
          return {
            success: false,
            error: "world.buildings must contain exactly 1 hub",
          };
        }
        hubBuilding = building;
      }
      setSafeProp(buildings, key, building);
    }

    if (hubBuilding === null) {
      return {
        success: false,
        error: "world.buildings must contain exactly 1 hub",
      };
    }

    // Validate tiles matrix
    if (!Array.isArray(w.tiles) || w.tiles.length !== height) {
      return {
        success: false,
        error: `world.tiles must have ${height} rows`,
      };
    }

    const tiles: Tile[][] = [];
    for (let row = 0; row < height; row++) {
      const rawRow = w.tiles[row];
      if (!Array.isArray(rawRow) || rawRow.length !== width) {
        return {
          success: false,
          error: `world.tiles[${row}] must have ${width} columns`,
        };
      }
      const tileRow: Tile[] = [];
      for (let col = 0; col < width; col++) {
        const tileRes = validateTile(rawRow[col], col, row, buildings);
        if (!tileRes.ok) return { success: false, error: tileRes.error };
        const tile = tileRes.value;

        const inHubFootprint =
          (col === hubOrigin.x || col === hubOrigin.x + 1) &&
          (row === hubOrigin.y || row === hubOrigin.y + 1);

        if (inHubFootprint) {
          if (tile.buildingId !== hubBuilding.id) {
            return {
              success: false,
              error: `Hub footprint tile (${col},${row}) must link to hub "${hubBuilding.id}"`,
            };
          }
        } else {
          if (tile.buildingId === hubBuilding.id) {
            return {
              success: false,
              error: `Stray hub tile link at (${col},${row}) outside hubOrigin footprint`,
            };
          }
          if (tile.buildingId !== null) {
            const linked = buildings[tile.buildingId];
            if (!linked) {
              return {
                success: false,
                error: `Tile (${col},${row}) building link "${tile.buildingId}" does not exist`,
              };
            }
            const fp = getSaveBuildingFootprint(linked.type, linked.variantId);
            if (
              col < linked.x ||
              col >= linked.x + fp.width ||
              row < linked.y ||
              row >= linked.y + fp.height
            ) {
              return {
                success: false,
                error: `Tile (${col},${row}) building link "${tile.buildingId}" does not match building position`,
              };
            }
          }
        }

        tileRow.push(tile);
      }
      tiles.push(tileRow);
    }

    // Verify every non-hub building (1x1 or 2x2) is linked by all of its footprint tiles
    for (const key of Object.keys(buildings)) {
      const b = buildings[key]!;
      if (b.type === "hub") continue;
      const fp = getSaveBuildingFootprint(b.type, b.variantId);
      for (let dy = 0; dy < fp.height; dy++) {
        for (let dx = 0; dx < fp.width; dx++) {
          const tile = tiles[b.y + dy]?.[b.x + dx];
          if (!tile || tile.buildingId !== b.id) {
            return {
              success: false,
              error: `Building "${b.id}" at (${b.x},${b.y}) is not linked by footprint tile (${b.x + dx},${b.y + dy})`,
            };
          }
        }
      }
    }

    // Validate delivered
    const deliveredRes = validateMaterialCountMap(
      w.delivered,
      "world.delivered"
    );
    if (!deliveredRes.ok) {
      return { success: false, error: deliveredRes.error };
    }

    // Validate deliveryHistory
    if (!Array.isArray(w.deliveryHistory)) {
      return { success: false, error: "world.deliveryHistory must be an array" };
    }
    const deliveryHistory: DeliveryRecord[] = [];
    for (let i = 0; i < w.deliveryHistory.length; i++) {
      const recRes = validatePlainObject(
        w.deliveryHistory[i],
        `world.deliveryHistory[${i}]`
      );
      if (!recRes.ok) return { success: false, error: recRes.error };
      const rec = recRes.value;
      if (!isNonNegativeInt(rec.tick)) {
        return {
          success: false,
          error: `world.deliveryHistory[${i}].tick must be an integer >= 0`,
        };
      }
      if (
        typeof rec.material !== "string" ||
        !hasOwn(MATERIAL_CATALOG, rec.material)
      ) {
        return {
          success: false,
          error: `world.deliveryHistory[${i}].material is invalid`,
        };
      }
      if (!isFiniteNumber(rec.amount) || rec.amount <= 0) {
        return {
          success: false,
          error: `world.deliveryHistory[${i}].amount must be a finite number > 0`,
        };
      }
      deliveryHistory.push({
        tick: rec.tick,
        material: rec.material as MaterialId,
        amount: rec.amount,
      });
    }

    // Validate unlockedTechs
    const techsRes = validateStringArray(w.unlockedTechs, "world.unlockedTechs");
    if (!techsRes.ok) return { success: false, error: techsRes.error };
    for (let i = 0; i < techsRes.value.length; i++) {
      const techId = techsRes.value[i]!;
      if (!hasOwn(TECH_CATALOG, techId)) {
        return {
          success: false,
          error: `world.unlockedTechs[${i}] unknown tech "${techId}"`,
        };
      }
    }

    // Validate completedQuests
    const completedQuestsRes = validateStringArray(
      w.completedQuests,
      "world.completedQuests"
    );
    if (!completedQuestsRes.ok) {
      return { success: false, error: completedQuestsRes.error };
    }

    const world: WorldState = {
      seed: w.seed,
      width,
      height,
      tick: w.tick,
      rngState: w.rngState,
      tiles,
      buildings,
      nextBuildingId: w.nextBuildingId,
      hubOrigin,
      delivered: deliveredRes.value,
      deliveryHistory,
      unlockedTechs: techsRes.value,
      completedQuests: completedQuestsRes.value,
    };

    // Optional fields
    if (w.researchPoints !== undefined) {
      if (!isNonNegativeFinite(w.researchPoints)) {
        return {
          success: false,
          error: "world.researchPoints must be a finite number >= 0",
        };
      }
      world.researchPoints = w.researchPoints;
    }

    if (w.tutorialPhase !== undefined) {
      if (!isNonNegativeInt(w.tutorialPhase)) {
        return {
          success: false,
          error: "world.tutorialPhase must be an integer >= 0",
        };
      }
      world.tutorialPhase = w.tutorialPhase;
    }

    if (w.completedTutorialSteps !== undefined) {
      const stepsRes = validateStringArray(
        w.completedTutorialSteps,
        "world.completedTutorialSteps"
      );
      if (!stepsRes.ok) return { success: false, error: stepsRes.error };
      world.completedTutorialSteps = stepsRes.value;
    }

    if (w.activeQuests !== undefined) {
      const questsRes = validateActiveQuests(w.activeQuests);
      if (!questsRes.ok) return { success: false, error: questsRes.error };
      world.activeQuests = questsRes.value;
    }

    if (w.nextQuestId !== undefined) {
      if (!isNonNegativeInt(w.nextQuestId)) {
        return {
          success: false,
          error: "world.nextQuestId must be an integer >= 0",
        };
      }
      world.nextQuestId = w.nextQuestId;
    }

    if (w.spm !== undefined) {
      const spmObjRes = validatePlainObject(w.spm, "world.spm");
      if (!spmObjRes.ok) return { success: false, error: spmObjRes.error };
      const spm: Partial<Record<string, number>> = {};
      for (const key of Object.keys(spmObjRes.value)) {
        const val = spmObjRes.value[key];
        if (!isFiniteNumber(val)) {
          return {
            success: false,
            error: `world.spm.${key} must be a finite number`,
          };
        }
        setSafeProp(spm as Record<string, unknown>, key, val);
      }
      world.spm = spm;
    }

    if (w.stockpile !== undefined) {
      const stockpileRes = validateMaterialCountMap(
        w.stockpile,
        "world.stockpile"
      );
      if (!stockpileRes.ok) return { success: false, error: stockpileRes.error };
      world.stockpile = stockpileRes.value;
    }

    if (w.power !== undefined) {
      const pRes = validatePlainObject(w.power, "world.power");
      if (!pRes.ok) return { success: false, error: pRes.error };
      const p = pRes.value;
      if (
        !isNonNegativeFinite(p.supplyKw) ||
        !isNonNegativeFinite(p.demandKw) ||
        !isFiniteNumber(p.powerRatio) ||
        p.powerRatio < 0 ||
        p.powerRatio > 1 ||
        !isNonNegativeInt(p.generatorCount) ||
        !isNonNegativeInt(p.activeGeneratorCount)
      ) {
        return { success: false, error: "world.power contains invalid values" };
      }
      const power: PowerGridState = {
        supplyKw: p.supplyKw,
        demandKw: p.demandKw,
        powerRatio: p.powerRatio,
        generatorCount: p.generatorCount,
        activeGeneratorCount: p.activeGeneratorCount,
      };
      world.power = power;
    }

    if (w.endlessResearch !== undefined) {
      const erRes = validatePlainObject(w.endlessResearch, "world.endlessResearch");
      if (!erRes.ok) return { success: false, error: erRes.error };
      const er = erRes.value;
      if (!isNonNegativeInt(er.miningLevel) || !isNonNegativeInt(er.craftingLevel)) {
        return {
          success: false,
          error: "world.endlessResearch levels must be integers >= 0",
        };
      }
      const endlessResearch: EndlessResearchState = {
        miningLevel: er.miningLevel,
        craftingLevel: er.craftingLevel,
      };
      world.endlessResearch = endlessResearch;
    }

    if (w.webmcpActionCount !== undefined) {
      if (!isNonNegativeInt(w.webmcpActionCount)) {
        return {
          success: false,
          error: "world.webmcpActionCount must be an integer >= 0",
        };
      }
      world.webmcpActionCount = w.webmcpActionCount;
    }

    if (w.undergroundMovedTotal !== undefined) {
      if (!isNonNegativeInt(w.undergroundMovedTotal)) {
        return {
          success: false,
          error: "world.undergroundMovedTotal must be an integer >= 0",
        };
      }
      world.undergroundMovedTotal = w.undergroundMovedTotal;
    }

    if (w.recycledSlagTotal !== undefined) {
      if (!isNonNegativeInt(w.recycledSlagTotal)) {
        return {
          success: false,
          error: "world.recycledSlagTotal must be an integer >= 0",
        };
      }
      world.recycledSlagTotal = w.recycledSlagTotal;
    }

    if (w.sensorEvents !== undefined) {
      const eventsRes = validateSensorEvents(w.sensorEvents, width, height);
      if (!eventsRes.ok) return { success: false, error: eventsRes.error };
      world.sensorEvents = eventsRes.value;
    }

    if (w.sensorEventCooldowns !== undefined) {
      const cdRes = validatePlainObject(
        w.sensorEventCooldowns,
        "world.sensorEventCooldowns"
      );
      if (!cdRes.ok) return { success: false, error: cdRes.error };
      const cooldowns: Record<string, number> = {};
      for (const key of Object.keys(cdRes.value)) {
        const val = cdRes.value[key];
        if (!isNonNegativeInt(val)) {
          return {
            success: false,
            error: `world.sensorEventCooldowns.${key} must be an integer >= 0`,
          };
        }
        setSafeProp(cooldowns, key, val);
      }
      world.sensorEventCooldowns = cooldowns;
    }

    if (saveVersion === 2) {
      if (w.agentPolicy === undefined) {
        return {
          success: false,
          error: "world.agentPolicy is required in save format version 2",
        };
      }
      const policyRes = validateAgentPolicy(w.agentPolicy);
      if (!policyRes.ok) return { success: false, error: policyRes.error };
      world.agentPolicy = policyRes.value;
    } else {
      if (w.agentPolicy !== undefined) {
        const policyRes = validateAgentPolicy(w.agentPolicy);
        if (!policyRes.ok) return { success: false, error: policyRes.error };
        world.agentPolicy = policyRes.value;
      }
      migrateV1ToV2(world);
    }

    return { success: true, world };
  } catch (e) {
    return {
      success: false,
      error: e instanceof Error ? e.message : "Failed to deserialize world",
    };
  }
}
