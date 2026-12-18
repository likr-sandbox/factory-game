// 600-tick rolling utilization telemetry for machines, generators, and logistics
// Pure TypeScript - ZERO external UI or runtime environment dependencies

import type {
  BuildingState,
  BuildingType,
  BuildingUtilization,
  MaterialId,
  RecipeId,
  UtilizationHistoryState,
  WorldState,
} from "./types";
import {
  BELT_MOVE_INTERVAL,
  COAL_GENERATOR_POWER_SUPPLY_KW,
  MAX_OUTPUT_BUFFER,
  MINING_INTERVAL,
  RECIPE_CATALOG,
  getBeltCapacity,
  getBeltMoveInterval,
  getUndergroundTransitCapacity,
} from "./catalog";
import { TICKS_PER_MINUTE } from "./constants";
import { countBufferItems } from "./buffers";
import { getCraftingSpeedMultiplier, getMiningSpeedMultiplier } from "./progression";
import { RECYCLER_CRAFT_TICKS } from "./reliability";
import {
  countActiveMinerDeposits,
  getFootprintTiles,
  getVariantDef,
  getVariantSpeedMultiplier,
  isSteamTurbineLakeside,
} from "./variants";

export const UTILIZATION_WINDOW_TICKS = 600;
export const UTILIZATION_SAMPLES_PER_WORD = 15;
export const UTILIZATION_WORD_COUNT = UTILIZATION_WINDOW_TICKS / UTILIZATION_SAMPLES_PER_WORD; // 40
export const UTILIZATION_MAX_WORD_VALUE = 0x3fffffff; // 30-bit unsigned max

export const UTILIZATION_STATE_NEUTRAL = 0;
export const UTILIZATION_STATE_ACTIVE = 1;
export const UTILIZATION_STATE_STARVED = 2;
export const UTILIZATION_STATE_BLOCKED = 3;

export type UtilizationSampleCode =
  | typeof UTILIZATION_STATE_NEUTRAL
  | typeof UTILIZATION_STATE_ACTIVE
  | typeof UTILIZATION_STATE_STARVED
  | typeof UTILIZATION_STATE_BLOCKED;

export interface UtilizationPreStepEntry {
  craftProgress: number;
  inputCount: number;
  outputCount: number;
  slagCount: number;
  fuelTicksRemaining: number;
  depositRemaining: number;
  beltItemCount: number;
  transitCount: number;
}

export type UtilizationPreStepSnapshot = Map<string, UtilizationPreStepEntry>;

export interface AggregateUtilizationByType {
  count: number;
  avgUtilizationPct: number;
  avgStarvedPct: number;
  avgBlockedPct: number;
}

export interface AggregateUtilization {
  trackedBuildings: number;
  avgUtilizationPct: number;
  avgStarvedPct: number;
  avgBlockedPct: number;
  byType: Partial<Record<BuildingType, AggregateUtilizationByType>>;
}

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

export function isUtilizationTrackedBuilding(type: BuildingType): boolean {
  return type !== "sensor" && type !== "hub";
}

export function createEmptyUtilizationHistory(): UtilizationHistoryState {
  return {
    words: new Array<number>(UTILIZATION_WORD_COUNT).fill(0),
    head: 0,
    count: 0,
    activeCount: 0,
    starvedCount: 0,
    blockedCount: 0,
  };
}

export function ensureBuildingUtilizationHistory(building: BuildingState): UtilizationHistoryState {
  if (!building.utilizationHistory) {
    building.utilizationHistory = createEmptyUtilizationHistory();
  }
  return building.utilizationHistory;
}

export function appendUtilizationSample(
  history: UtilizationHistoryState,
  code: UtilizationSampleCode
): void {
  const slot = history.head;
  const wordIdx = Math.floor(slot / UTILIZATION_SAMPLES_PER_WORD);
  const bitOffset = (slot % UTILIZATION_SAMPLES_PER_WORD) * 2;
  const prevWord = history.words[wordIdx] ?? 0;

  if (history.count >= UTILIZATION_WINDOW_TICKS) {
    const oldCode = (prevWord >> bitOffset) & 0b11;
    if (oldCode === UTILIZATION_STATE_ACTIVE && history.activeCount > 0) {
      history.activeCount--;
    } else if (oldCode === UTILIZATION_STATE_STARVED && history.starvedCount > 0) {
      history.starvedCount--;
    } else if (oldCode === UTILIZATION_STATE_BLOCKED && history.blockedCount > 0) {
      history.blockedCount--;
    }
  } else {
    history.count++;
  }

  history.words[wordIdx] =
    ((prevWord & ~(0b11 << bitOffset)) | ((code & 0b11) << bitOffset)) >>> 0;

  if (code === UTILIZATION_STATE_ACTIVE) {
    history.activeCount++;
  } else if (code === UTILIZATION_STATE_STARVED) {
    history.starvedCount++;
  } else if (code === UTILIZATION_STATE_BLOCKED) {
    history.blockedCount++;
  }

  history.head = (slot + 1) % UTILIZATION_WINDOW_TICKS;
}

function sumMinerDepositRemaining(world: WorldState, building: BuildingState): number {
  let total = 0;
  for (const ft of getFootprintTiles(building.x, building.y, building.type, building.variantId)) {
    total += world.tiles[ft.y]?.[ft.x]?.deposit?.remaining ?? 0;
  }
  return total;
}

export function captureUtilizationPreStep(world: WorldState): UtilizationPreStepSnapshot {
  const snapshot: UtilizationPreStepSnapshot = new Map();
  for (const building of Object.values(world.buildings)) {
    if (!isUtilizationTrackedBuilding(building.type)) continue;
    const depositRemaining =
      building.type === "miner" ? sumMinerDepositRemaining(world, building) : 0;
    snapshot.set(building.id, {
      craftProgress: building.craftProgress,
      inputCount: countBufferItems(building.inputBuffer),
      outputCount: countBufferItems(building.outputBuffer),
      slagCount: building.inputBuffer.slag ?? 0,
      fuelTicksRemaining: building.fuelTicksRemaining ?? 0,
      depositRemaining,
      beltItemCount: building.beltItems.length,
      transitCount: building.undergroundTransit?.length ?? 0,
    });
  }
  return snapshot;
}

function isCrafterOutputFull(building: BuildingState): boolean {
  const outputCount = countBufferItems(building.outputBuffer);
  if (outputCount >= MAX_OUTPUT_BUFFER) return true;
  if (!building.recipeId) return false;
  const recipe = Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, building.recipeId)
    ? RECIPE_CATALOG[building.recipeId as RecipeId]
    : undefined;
  if (!recipe) return false;
  const baseOutputCount = Object.values(recipe.outputs).reduce((s, v) => s + (v || 0), 0);
  return outputCount + baseOutputCount > MAX_OUTPUT_BUFFER;
}

function hasCrafterInputs(building: BuildingState): boolean {
  if (!building.recipeId) return false;
  const recipe = Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, building.recipeId)
    ? RECIPE_CATALOG[building.recipeId as RecipeId]
    : undefined;
  if (!recipe || recipe.building !== building.type) return false;
  for (const [mat, amount] of Object.entries(recipe.inputs)) {
    if ((building.inputBuffer[mat as MaterialId] ?? 0) < (amount ?? 0)) {
      return false;
    }
  }
  return true;
}

export function classifyBuildingUtilizationTick(
  world: WorldState,
  building: BuildingState,
  pre?: UtilizationPreStepEntry
): UtilizationSampleCode {
  if (building.faulted) {
    return UTILIZATION_STATE_NEUTRAL;
  }

  switch (building.type) {
    case "miner": {
      const depositRemaining = sumMinerDepositRemaining(world, building);
      if (
        pre &&
        (building.craftProgress !== pre.craftProgress || depositRemaining !== pre.depositRemaining)
      ) {
        return UTILIZATION_STATE_ACTIVE;
      }
      if (countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) {
        return UTILIZATION_STATE_BLOCKED;
      }
      if (depositRemaining <= 0) {
        return UTILIZATION_STATE_STARVED;
      }
      if (!pre) {
        return UTILIZATION_STATE_ACTIVE;
      }
      return UTILIZATION_STATE_NEUTRAL;
    }

    case "smelter":
    case "assembler": {
      if (
        pre &&
        (building.craftProgress !== pre.craftProgress ||
          countBufferItems(building.inputBuffer) < pre.inputCount ||
          countBufferItems(building.outputBuffer) > pre.outputCount)
      ) {
        return UTILIZATION_STATE_ACTIVE;
      }
      if (isCrafterOutputFull(building)) {
        return UTILIZATION_STATE_BLOCKED;
      }
      if (!building.recipeId || !hasCrafterInputs(building)) {
        return UTILIZATION_STATE_STARVED;
      }
      if (!pre && (world.power?.powerRatio ?? 1) > 0) {
        return UTILIZATION_STATE_ACTIVE;
      }
      return UTILIZATION_STATE_NEUTRAL;
    }

    case "recycler": {
      if (
        pre &&
        (building.craftProgress !== pre.craftProgress ||
          (building.inputBuffer.slag ?? 0) < pre.slagCount ||
          countBufferItems(building.outputBuffer) > pre.outputCount)
      ) {
        return UTILIZATION_STATE_ACTIVE;
      }
      if (countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) {
        return UTILIZATION_STATE_BLOCKED;
      }
      if ((building.inputBuffer.slag ?? 0) < 1) {
        return UTILIZATION_STATE_STARVED;
      }
      if (!pre && (world.power?.powerRatio ?? 1) > 0) {
        return UTILIZATION_STATE_ACTIVE;
      }
      return UTILIZATION_STATE_NEUTRAL;
    }

    case "coal_generator": {
      if (getVariantDef("coal_generator", building.variantId).fuelFree) {
        return UTILIZATION_STATE_ACTIVE;
      }
      if ((building.fuelTicksRemaining ?? 0) > 0 || (pre !== undefined && pre.fuelTicksRemaining > 0)) {
        return UTILIZATION_STATE_ACTIVE;
      }
      return UTILIZATION_STATE_STARVED;
    }

    case "belt": {
      const movedThisTick =
        building.lastSentTick === world.tick ||
        building.beltItems.some((item) => item.movedAtTick === world.tick) ||
        (pre !== undefined && building.beltItems.length !== pre.beltItemCount);
      if (movedThisTick) {
        return UTILIZATION_STATE_ACTIVE;
      }
      const moveInterval = getBeltMoveInterval(building);
      const capacity = getBeltCapacity(building);
      const sendCooldownElapsed =
        world.tick - (building.lastSentTick ?? -moveInterval) >= moveInterval;
      const isStagnant =
        building.beltItems.length > 0 &&
        world.tick - building.beltItems[0]!.movedAtTick >= moveInterval &&
        sendCooldownElapsed;
      if (isStagnant || building.beltItems.length >= capacity) {
        return UTILIZATION_STATE_BLOCKED;
      }
      if (building.beltItems.length > 0) {
        return UTILIZATION_STATE_ACTIVE;
      }
      return UTILIZATION_STATE_NEUTRAL;
    }

    case "underground_belt": {
      const transitCount = building.undergroundTransit?.length ?? 0;
      const movedThisTick =
        building.lastSentTick === world.tick ||
        building.beltItems.some((item) => item.movedAtTick === world.tick) ||
        (pre !== undefined &&
          (building.beltItems.length !== pre.beltItemCount || transitCount !== pre.transitCount));
      if (movedThisTick) {
        return UTILIZATION_STATE_ACTIVE;
      }
      const moveInterval = getBeltMoveInterval(building);
      const capacity = getBeltCapacity(building);
      const transitCapacity = getUndergroundTransitCapacity(building);
      const sendCooldownElapsed =
        world.tick - (building.lastSentTick ?? -moveInterval) >= moveInterval;
      if (building.undergroundMode === "out") {
        const isStagnant =
          building.beltItems.length > 0 &&
          world.tick - building.beltItems[0]!.movedAtTick >= moveInterval &&
          sendCooldownElapsed;
        if (isStagnant || building.beltItems.length >= capacity) {
          return UTILIZATION_STATE_BLOCKED;
        }
        return building.beltItems.length > 0
          ? UTILIZATION_STATE_ACTIVE
          : UTILIZATION_STATE_NEUTRAL;
      } else {
        const entryStagnant =
          building.beltItems.length > 0 &&
          world.tick - building.beltItems[0]!.movedAtTick >= moveInterval &&
          sendCooldownElapsed;
        const transitStagnant =
          transitCount >= transitCapacity &&
          building.undergroundTransit![0]!.readyAtTick <= world.tick;
        if (entryStagnant || transitStagnant || building.beltItems.length >= capacity) {
          return UTILIZATION_STATE_BLOCKED;
        }
        return building.beltItems.length > 0 || transitCount > 0
          ? UTILIZATION_STATE_ACTIVE
          : UTILIZATION_STATE_NEUTRAL;
      }
    }

    case "splitter":
    case "filter_splitter": {
      const currentInputCount = countBufferItems(building.inputBuffer);
      if (pre !== undefined && currentInputCount < pre.inputCount) {
        return UTILIZATION_STATE_ACTIVE;
      }
      if (currentInputCount > 0) {
        return UTILIZATION_STATE_BLOCKED;
      }
      return UTILIZATION_STATE_NEUTRAL;
    }

    case "sensor":
    case "hub":
      return UTILIZATION_STATE_NEUTRAL;
  }
}

export function recordUtilizationTick(
  world: WorldState,
  preSnapshot?: UtilizationPreStepSnapshot
): void {
  for (const building of Object.values(world.buildings)) {
    if (!isUtilizationTrackedBuilding(building.type)) continue;
    const history = ensureBuildingUtilizationHistory(building);
    const code = classifyBuildingUtilizationTick(
      world,
      building,
      preSnapshot?.get(building.id)
    );
    appendUtilizationSample(history, code);
  }
}

export function getTheoreticalPerMin(world: WorldState, building: BuildingState): number {
  switch (building.type) {
    case "miner": {
      const speedMult = getVariantSpeedMultiplier(building);
      const depositFactor =
        building.variantId === "strip_excavator"
          ? countActiveMinerDeposits(world, building)
          : 1;
      return roundToOneDecimal(
        (TICKS_PER_MINUTE / MINING_INTERVAL) * speedMult * depositFactor * getMiningSpeedMultiplier(world)
      );
    }

    case "smelter":
    case "assembler": {
      if (!building.recipeId) return 0;
      const recipe = Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, building.recipeId)
        ? RECIPE_CATALOG[building.recipeId as RecipeId]
        : undefined;
      if (!recipe || recipe.craftTicks <= 0) return 0;
      const outputQty = Object.values(recipe.outputs).reduce((sum, v) => sum + (v ?? 0), 0);
      return roundToOneDecimal(
        (TICKS_PER_MINUTE / recipe.craftTicks) *
          outputQty *
          getVariantSpeedMultiplier(building) *
          getCraftingSpeedMultiplier(world)
      );
    }

    case "recycler":
      return roundToOneDecimal(
        (TICKS_PER_MINUTE / RECYCLER_CRAFT_TICKS) *
          getVariantSpeedMultiplier(building) *
          getCraftingSpeedMultiplier(world)
      );

    case "coal_generator": {
      const def = getVariantDef("coal_generator", building.variantId);
      if (def.id === "steam_turbine") {
        return isSteamTurbineLakeside(world, building)
          ? (def.powerSupplyLakesideKw ?? 720)
          : (def.powerSupplyInlandKw ?? 480);
      }
      return def.powerSupplyKw ?? COAL_GENERATOR_POWER_SUPPLY_KW;
    }

    case "belt":
    case "underground_belt":
      return roundToOneDecimal(TICKS_PER_MINUTE / getBeltMoveInterval(building));

    case "splitter":
    case "filter_splitter":
      return roundToOneDecimal(TICKS_PER_MINUTE / BELT_MOVE_INTERVAL);

    case "sensor":
    case "hub":
      return 0;
  }
}

export function getBuildingUtilization(
  world: WorldState,
  building: BuildingState
): BuildingUtilization | undefined {
  if (!isUtilizationTrackedBuilding(building.type)) {
    return undefined;
  }

  const theoreticalPerMin = getTheoreticalPerMin(world, building);
  const history = building.utilizationHistory;
  const windowTicks = history ? Math.min(UTILIZATION_WINDOW_TICKS, history.count) : 0;

  if (!history || windowTicks <= 0) {
    return {
      windowTicks: 0,
      utilizationPct: 0,
      starvedPct: 0,
      blockedPct: 0,
      theoreticalPerMin,
      actualPerMin: 0,
    };
  }

  const utilizationPct = roundToOneDecimal((history.activeCount / windowTicks) * 100);
  const starvedPct = roundToOneDecimal((history.starvedCount / windowTicks) * 100);
  const blockedPct = roundToOneDecimal((history.blockedCount / windowTicks) * 100);
  const actualPerMin = roundToOneDecimal(theoreticalPerMin * (utilizationPct / 100));

  return {
    windowTicks,
    utilizationPct,
    starvedPct,
    blockedPct,
    theoreticalPerMin,
    actualPerMin,
  };
}

export function computeAggregateUtilization(
  world: WorldState,
  predicate?: (building: BuildingState) => boolean
): AggregateUtilization {
  const byTypeAccum = new Map<
    BuildingType,
    { count: number; utilSum: number; starvedSum: number; blockedSum: number }
  >();

  let trackedBuildings = 0;
  let totalUtilSum = 0;
  let totalStarvedSum = 0;
  let totalBlockedSum = 0;

  for (const building of Object.values(world.buildings)) {
    if (!isUtilizationTrackedBuilding(building.type)) continue;
    if (predicate && !predicate(building)) continue;

    const util = getBuildingUtilization(world, building);
    if (!util) continue;

    trackedBuildings++;
    totalUtilSum += util.utilizationPct;
    totalStarvedSum += util.starvedPct;
    totalBlockedSum += util.blockedPct;

    let typeEntry = byTypeAccum.get(building.type);
    if (!typeEntry) {
      typeEntry = { count: 0, utilSum: 0, starvedSum: 0, blockedSum: 0 };
      byTypeAccum.set(building.type, typeEntry);
    }
    typeEntry.count++;
    typeEntry.utilSum += util.utilizationPct;
    typeEntry.starvedSum += util.starvedPct;
    typeEntry.blockedSum += util.blockedPct;
  }

  const byType: Partial<Record<BuildingType, AggregateUtilizationByType>> = {};
  for (const [type, acc] of byTypeAccum.entries()) {
    byType[type] = {
      count: acc.count,
      avgUtilizationPct: roundToOneDecimal(acc.utilSum / acc.count),
      avgStarvedPct: roundToOneDecimal(acc.starvedSum / acc.count),
      avgBlockedPct: roundToOneDecimal(acc.blockedSum / acc.count),
    };
  }

  return {
    trackedBuildings,
    avgUtilizationPct:
      trackedBuildings > 0 ? roundToOneDecimal(totalUtilSum / trackedBuildings) : 0,
    avgStarvedPct:
      trackedBuildings > 0 ? roundToOneDecimal(totalStarvedSum / trackedBuildings) : 0,
    avgBlockedPct:
      trackedBuildings > 0 ? roundToOneDecimal(totalBlockedSum / trackedBuildings) : 0,
    byType,
  };
}
