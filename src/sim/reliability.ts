// Reliability and specialized logistics mechanics
// Pure TypeScript - ZERO imports or references to Phaser, window, document

import type {
  WorldState,
  BuildingState,
  Direction,
  MaterialId,
  BuildingType,
  RecipeId,
  SensorEventType,
} from "./types";
import { directionDelta, inBounds, getTile, nextRandom } from "./world";
import {
  MAX_OUTPUT_BUFFER,
  OVERLOAD_THRESHOLD,
  MAX_UNDERGROUND_TRANSIT,
  RECIPE_CATALOG,
  getBeltMoveInterval,
  getBeltCapacity,
  getUndergroundRange,
  getUndergroundTransitCapacity,
  getUndergroundTransitTicks,
} from "./catalog";
import { canAcceptItem, canAcceptBeltItem, canAcceptFromDirection, addItemToBuilding, addToBuffer, countBufferItems, transferItem } from "./buffers";
import { SENSOR_MIN_POWER_RATIO } from "./power";
import { getCraftingSpeedMultiplier } from "./progression";
import { TICKS_PER_SECOND } from "./constants";
import {
  countActiveMinerDeposits,
  getBuildingFrontOutputPorts,
  getFootprintTiles,
  getVariantDef,
  normalizeVariantId,
} from "./variants";
import {
  getEffectiveHeatMultiplier,
  getEffectiveRecycleExtractInterval,
  getEffectiveSensorClampRatio,
  getEffectiveSensorHeatFactor,
  getEffectiveSensorRange,
  getEffectiveSpeedMultiplier,
} from "./upgrades";

export { OVERLOAD_THRESHOLD, MAX_UNDERGROUND_TRANSIT };
export const HIGH_LOAD_WARNING_RATIO = 0.6;
export const SENSOR_HIGH_LOAD_ALERT_RATIO = 0.65;
export const SENSOR_NORMAL_CLAMP_RATIO = 0.55;
export const FAULT_PROB_START_RATIO = 0.8;
export const SENSOR_EVENT_HISTORY_LIMIT = 64;
export const SENSOR_EVENT_COOLDOWN_TICKS = 300;
export const SENSOR_LOW_DEPOSIT_RATIO = 0.15;
export const HIGH_LOAD_RECIPES: ReadonlySet<RecipeId> = new Set([
  "iron_plate_high",
  "copper_plate_high",
  "steel_plate",
  "silicon_wafer",
  "circuit_board",
  "microchip",
  "automation_module",
]);
export const JAM_ALERT_THRESHOLD = 180; // 3s at 60 TPS
export const RECYCLER_CRAFT_TICKS = 30;
export { SENSOR_MIN_POWER_RATIO } from "./power";
const RECYCLABLE_MATERIALS: MaterialId[] = ["slag"];
const HARMLESS_DISPOSAL_MATERIALS: MaterialId[] = ["slag"];

// Active machine types that accumulate load and can become faulted
const ACTIVE_MACHINES: BuildingType[] = ["miner", "smelter", "assembler", "recycler"];

// Passive logistics types that track blockedTicks but never accumulate load
const PASSIVE_LOGISTICS: BuildingType[] = [
  "belt",
  "splitter",
  "filter_splitter",
  "underground_belt",
  "sensor",
  "coal_generator",
];

function isActiveMachine(type: BuildingType): boolean {
  return ACTIVE_MACHINES.includes(type);
}

/** Check if any front output tile of the building is inBounds and holds a valid building. */
function hasConnectedOutput(world: WorldState, building: BuildingState): boolean {
  for (const port of getBuildingFrontOutputPorts(building)) {
    if (!inBounds(world, port.targetX, port.targetY)) continue;
    const targetTile = getTile(world, port.targetX, port.targetY);
    if (targetTile?.buildingId && world.buildings[targetTile.buildingId]) {
      return true;
    }
  }
  return false;
}

function isPassiveLogistics(type: BuildingType): boolean {
  return PASSIVE_LOGISTICS.includes(type);
}

/** Process filter splitters: route filterMaterial forward, other items to perpendicular sides round-robin. */
export function processFilterSplitters(world: WorldState): void {
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "filter_splitter") continue;

    const perpDirs: Direction[] = building.direction === "N" || building.direction === "S" ? ["E", "W"] : ["N", "S"];

    const isValidReceiver = (dir: Direction): boolean => {
      const { dx, dy } = directionDelta(dir);
      const targetX = building.x + dx;
      const targetY = building.y + dy;
      if (!inBounds(world, targetX, targetY)) return false;
      const tile = getTile(world, targetX, targetY);
      if (!tile?.buildingId) return false;
      const adj = world.buildings[tile.buildingId];
      if (!adj) return false;
      return canAcceptFromDirection(adj, dir);
    };

    const validSideDirs = perpDirs.filter(isValidReceiver);
    const allValidDirs: Direction[] = isValidReceiver(building.direction)
      ? [building.direction, ...validSideDirs]
      : [...validSideDirs];

    if (!building.filterMaterial) {
      if (allValidDirs.length === 0) continue;

      for (const [materialStr, amount] of Object.entries(building.inputBuffer)) {
        if ((amount || 0) <= 0) continue;
        const material = materialStr as MaterialId;
        let remaining = amount!;

        while (remaining > 0) {
          let sent = false;
          for (let attempt = 0; attempt < allValidDirs.length; attempt++) {
            const idx = (building.roundRobinIndex + attempt) % allValidDirs.length;
            const dir = allValidDirs[idx]!;
            if (trySendToBuilding(world, building, material, 1, dir)) {
              building.roundRobinIndex = (idx + 1) % allValidDirs.length;
              remaining--;
              sent = true;
              break;
            }
          }
          if (!sent) break;
        }
      }
      continue;
    }

    for (const [materialStr, amount] of Object.entries(building.inputBuffer)) {
      if ((amount || 0) <= 0) continue;
      const material = materialStr as MaterialId;
      let remaining = amount!;

      if (material === building.filterMaterial) {
        while (remaining > 0) {
          if (!trySendToBuilding(world, building, material, 1, building.direction)) break;
          remaining--;
        }
      } else {
        if (validSideDirs.length === 0) continue;
        while (remaining > 0) {
          let sent = false;
          for (let attempt = 0; attempt < validSideDirs.length; attempt++) {
            const idx = (building.roundRobinIndex + attempt) % validSideDirs.length;
            const sideDir = validSideDirs[idx]!;
            if (trySendToBuilding(world, building, material, 1, sideDir)) {
              building.roundRobinIndex = (idx + 1) % validSideDirs.length;
              remaining--;
              sent = true;
              break;
            }
          }
          if (!sent) break;
        }
      }
    }
  }
}

export interface UndergroundPair {
  exit: BuildingState;
  step: number;
}

/**
 * Find deterministic 1-to-1 underground belt pairs ("in" -> "out") within UNDERGROUND_RANGE.
 * Crosses non-underground buildings, perpendicular/opposite underground_belts, deposits, rock, and water transparently.
 * Stops immediately on same-direction "in" or already-claimed "out" to prevent 3rd-belt chaining.
 */
export function findUndergroundPairs(world: WorldState): Map<string, UndergroundPair> {
  const undergroundBelts = Object.values(world.buildings)
    .filter((b) => b.type === "underground_belt")
    .sort((a, b) => a.y * world.width + a.x - (b.y * world.width + b.x));

  const pairs = new Map<string, UndergroundPair>();
  const claimedExits = new Set<string>();

  for (const building of undergroundBelts) {
    if ((building.undergroundMode ?? "in") !== "in") continue;

    const inVariant = normalizeVariantId(building.variantId);
    const { dx, dy } = directionDelta(building.direction);
    const range = getUndergroundRange(building);
    for (let step = 1; step <= range; step++) {
      const nx = building.x + dx * step;
      const ny = building.y + dy * step;
      if (!inBounds(world, nx, ny)) break;

      const targetTile = getTile(world, nx, ny);
      if (!targetTile?.buildingId) continue;

      const target = world.buildings[targetTile.buildingId];
      if (!target) continue;

      if (
        target.type !== "underground_belt" ||
        target.direction !== building.direction ||
        normalizeVariantId(target.variantId) !== inVariant
      ) {
        continue;
      }

      if (target.undergroundMode === "out" && !claimedExits.has(target.id)) {
        pairs.set(building.id, { exit: target, step });
        claimedExits.add(target.id);
        break;
      }

      // Same-direction, same-variant "in" or already-claimed "out": stop immediately to prevent chaining
      break;
    }
  }

  return pairs;
}

/** Step an "out" underground_belt terminal: pull ready tunnel items and forward at 6.0/s pacing. */
export function stepUndergroundOut(
  world: WorldState,
  exit: BuildingState,
  pairedIn: BuildingState | undefined
): void {
  const exitCapacity = getBeltCapacity(exit);
  const moveInterval = getBeltMoveInterval(exit);

  const pullReadyFromTunnel = (): void => {
    while (
      pairedIn &&
      (pairedIn.undergroundTransit?.length ?? 0) > 0 &&
      exit.beltItems.length < exitCapacity &&
      pairedIn.undergroundTransit![0]!.readyAtTick <= world.tick
    ) {
      const transit = pairedIn.undergroundTransit!.shift()!;
      exit.beltItems.push({ material: transit.material, movedAtTick: world.tick });
      world.undergroundMovedTotal = (world.undergroundMovedTotal ?? 0) + 1;
    }
  };

  // 1. Pull items completing tunnel transit on world.tick so they are immediately available on exit
  pullReadyFromTunnel();

  // 2. Forward front item at belt moveInterval pacing if forward tile can accept
  if (
    exit.beltItems.length > 0 &&
    world.tick - (exit.lastSentTick ?? -moveInterval) >= moveInterval
  ) {
    const item = exit.beltItems[0]!;
    const { dx, dy } = directionDelta(exit.direction);
    const forwardX = exit.x + dx;
    const forwardY = exit.y + dy;
    if (inBounds(world, forwardX, forwardY)) {
      const forwardTile = getTile(world, forwardX, forwardY);
      if (forwardTile?.buildingId) {
        const forwardBuilding = world.buildings[forwardTile.buildingId];
        if (forwardBuilding && canAcceptBeltItem(forwardBuilding, item.material, exit.direction)) {
          addItemToBuilding(forwardBuilding, item.material, world.tick);
          exit.beltItems.shift();
          exit.lastSentTick = world.tick;
        }
      }
    }
  }

  // 3. Immediately pull next ready tunnel item into any freed slot
  pullReadyFromTunnel();
}

/** Step an "in" underground_belt terminal: dispatch items into undergroundTransit at 6.0/s pacing when paired. */
export function stepUndergroundIn(
  world: WorldState,
  inBelt: BuildingState,
  pair: UndergroundPair | undefined
): void {
  if (!pair) return;

  const moveInterval = getBeltMoveInterval(inBelt);
  const transitCapacity = getUndergroundTransitCapacity(inBelt);

  inBelt.undergroundTransit ??= [];
  if (
    inBelt.beltItems.length > 0 &&
    inBelt.undergroundTransit.length < transitCapacity &&
    world.tick - (inBelt.lastSentTick ?? -moveInterval) >= moveInterval
  ) {
    const item = inBelt.beltItems.shift()!;
    const transitTicks = getUndergroundTransitTicks(inBelt, pair.step);
    inBelt.undergroundTransit.push({
      material: item.material,
      readyAtTick: world.tick + transitTicks,
    });
    inBelt.lastSentTick = world.tick;
  }
}

/** Process underground belts (standalone helper for unit tests): exits first, then entries in spatial order. */
export function processUndergroundBelts(world: WorldState): void {
  const undergroundBelts = Object.values(world.buildings)
    .filter((b) => b.type === "underground_belt")
    .sort((a, b) => a.y * world.width + a.x - (b.y * world.width + b.x));

  const pairs = findUndergroundPairs(world);
  const exitToIn = new Map<string, BuildingState>();
  for (const [inId, pair] of pairs.entries()) {
    const inBelt = world.buildings[inId];
    if (inBelt) {
      exitToIn.set(pair.exit.id, inBelt);
    }
  }

  for (const building of undergroundBelts) {
    if (building.undergroundMode === "out") {
      stepUndergroundOut(world, building, exitToIn.get(building.id));
    }
  }

  for (const building of undergroundBelts) {
    if ((building.undergroundMode ?? "in") === "in") {
      stepUndergroundIn(world, building, pairs.get(building.id));
    }
  }
}

/** Process recyclers: convert slag into silica_sand over RECYCLER_CRAFT_TICKS. */
export function processRecyclers(world: WorldState): void {
  const craftSpeed = (world.power?.powerRatio ?? 1) * getCraftingSpeedMultiplier(world);
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "recycler") continue;

    // Skip crafting if faulted, but still allow output push
    if (building.faulted) {
      // Push output even when faulted
      const { dx, dy } = directionDelta(building.direction);
      const forwardX = building.x + dx, forwardY = building.y + dy;
      if (inBounds(world, forwardX, forwardY)) {
        const forwardTile = getTile(world, forwardX, forwardY);
        if (forwardTile?.buildingId) {
          const forwardBuilding = world.buildings[forwardTile.buildingId];
          if (forwardBuilding) pushOutputToBuilding(world, building, forwardBuilding);
        }
      }
      continue;
    }

    // Only craft if input has slag and output buffer has space
    const hasSlag = (building.inputBuffer.slag || 0) >= 1;
    const outputSpace = MAX_OUTPUT_BUFFER - countBufferItems(building.outputBuffer);
    const speedMult = getEffectiveSpeedMultiplier(building);

    if (hasSlag && outputSpace > 0) {
      // Advance craft progress
      building.idleTicks = 0;
      building.craftProgress += craftSpeed * speedMult;

      while (building.craftProgress >= RECYCLER_CRAFT_TICKS) {
        if ((building.inputBuffer.slag || 0) < 1 || countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) {
          building.craftProgress = 0;
          break;
        }
        building.craftProgress -= RECYCLER_CRAFT_TICKS;
        // Complete craft: consume 1 slag, add 1 silica_sand to output
        building.inputBuffer.slag = (building.inputBuffer.slag || 0) - 1;
        addToBuffer(building.outputBuffer, "silica_sand", 1);
        world.recycledSlagTotal = (world.recycledSlagTotal ?? 0) + 1;

        if (building.variantId === "refining_separator") {
          const extractInterval = getEffectiveRecycleExtractInterval(building);
          const nextCount = (building.recycleExtractCounter ?? 0) + 1;
          building.recycleExtractCounter = nextCount;
          if (nextCount % extractInterval === 0) {
            world.stockpile ??= {};
            const bonusIdx = Math.floor(nextCount / extractInterval);
            const bonusMat: MaterialId = bonusIdx % 2 === 0 ? "copper_plate" : "iron_plate";
            world.stockpile[bonusMat] = (world.stockpile[bonusMat] ?? 0) + 1;
          }
        }
      }
    } else {
      if (outputSpace > 0 && !hasSlag) {
        building.idleTicks++;
      }
      // Stop crafting if no slag or output full
      building.craftProgress = 0;
    }

    // Disposal of non-recyclable items (only slag is recyclable, others are harmless disposal)
    for (const [materialStr, amount] of Object.entries(building.inputBuffer)) {
      if ((amount || 0) <= 0) continue;
      const material = materialStr as MaterialId;
      if (!RECYCLABLE_MATERIALS.includes(material) && !HARMLESS_DISPOSAL_MATERIALS.includes(material)) {
        // Silently discard non-recyclable items (harmless disposal)
        building.inputBuffer[material] = 0;
      }
    }

    // Push output forward
    const { dx, dy } = directionDelta(building.direction);
    const forwardX = building.x + dx, forwardY = building.y + dy;
    if (inBounds(world, forwardX, forwardY)) {
      const forwardTile = getTile(world, forwardX, forwardY);
      if (forwardTile?.buildingId) {
        const forwardBuilding = world.buildings[forwardTile.buildingId];
        if (forwardBuilding) pushOutputToBuilding(world, building, forwardBuilding);
      }
    }
  }
}

function hasRecipeInputs(building: BuildingState, recipeId: RecipeId): boolean {
  const recipe = Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, recipeId)
    ? RECIPE_CATALOG[recipeId]
    : undefined;
  if (!recipe || recipe.building !== building.type) {
    return false;
  }
  for (const [mat, amount] of Object.entries(recipe.inputs)) {
    const available = building.inputBuffer[mat as MaterialId] || 0;
    if (available < (amount || 0)) {
      return false;
    }
  }
  return true;
}

interface ActiveThermalConfig {
  heats: boolean;
  heatMultiplier: number;
  selfCoolingClampRatio?: number;
}

function getActiveThermalConfig(
  world: WorldState,
  building: BuildingState
): ActiveThermalConfig {
  if (building.type === "miner") {
    const def = getVariantDef("miner", building.variantId);
    if ((def.heatPerTick ?? 0) > 0 && building.idleTicks === 0 && countActiveMinerDeposits(world, building) > 0) {
      return {
        heats: true,
        heatMultiplier: getEffectiveHeatMultiplier(building),
      };
    }
    return { heats: false, heatMultiplier: 0 };
  }

  if (building.type === "smelter" || building.type === "assembler") {
    if (
      building.recipeId === undefined ||
      (world.power?.powerRatio ?? 1) <= 0 ||
      building.idleTicks !== 0 ||
      (building.craftProgress <= 0 && !hasRecipeInputs(building, building.recipeId))
    ) {
      return { heats: false, heatMultiplier: 0 };
    }
    const def = getVariantDef(building.type, building.variantId);
    const isHighLoad = HIGH_LOAD_RECIPES.has(building.recipeId);
    const heats = isHighLoad || def.heatAllRecipes === true;
    return {
      heats,
      heatMultiplier: getEffectiveHeatMultiplier(building),
      selfCoolingClampRatio: def.selfCoolingClampRatio,
    };
  }

  return { heats: false, heatMultiplier: 0 };
}

export type SensorProtectionMode = "standard" | "wide_radar" | "none";

export interface SensorProtectionInfo {
  mode: SensorProtectionMode;
  heatFactor: number;
  clampRatio?: number;
}

export function getSensorProtectionInfo(
  world: WorldState,
  building: BuildingState
): SensorProtectionInfo {
  if ((world.power?.powerRatio ?? 1) < SENSOR_MIN_POWER_RATIO) {
    return { mode: "none", heatFactor: 1 };
  }
  const footprintTiles = getFootprintTiles(
    building.x,
    building.y,
    building.type,
    building.variantId
  );
  let hasStandard = false;
  let hasWideRadar = false;
  let bestHeatFactor = 1;
  let bestClampRatio: number | undefined;

  for (const candidate of Object.values(world.buildings)) {
    if (candidate.type !== "sensor" || candidate.faulted) continue;
    const isWide = candidate.variantId === "wide_radar";
    const range = getEffectiveSensorRange(candidate);
    const covers = footprintTiles.some(
      (ft) => Math.max(Math.abs(candidate.x - ft.x), Math.abs(candidate.y - ft.y)) <= range
    );
    if (!covers) continue;
    const candHeatFactor = getEffectiveSensorHeatFactor(candidate);
    if (candHeatFactor < bestHeatFactor) {
      bestHeatFactor = candHeatFactor;
    }
    if (!isWide) {
      hasStandard = true;
      const candClamp = getEffectiveSensorClampRatio(candidate) ?? SENSOR_NORMAL_CLAMP_RATIO;
      if (bestClampRatio === undefined || candClamp < bestClampRatio) {
        bestClampRatio = candClamp;
      }
    } else {
      hasWideRadar = true;
    }
  }

  if (hasStandard) {
    return {
      mode: "standard",
      heatFactor: bestHeatFactor,
      clampRatio: bestClampRatio ?? SENSOR_NORMAL_CLAMP_RATIO,
    };
  }
  if (hasWideRadar) {
    return {
      mode: "wide_radar",
      heatFactor: bestHeatFactor,
    };
  }
  return { mode: "none", heatFactor: 1 };
}

export function getSensorProtectionMode(
  world: WorldState,
  building: BuildingState
): SensorProtectionMode {
  return getSensorProtectionInfo(world, building).mode;
}

/** Check if any occupied tile of a building is within a powered, non-faulted sensor's range. */
export function isSensorProtected(world: WorldState, building: BuildingState): boolean {
  return getSensorProtectionMode(world, building) !== "none";
}

export interface SensorAlert {
  sensorId?: string;
  buildingId: string;
  alertType: SensorEventType;
  message: string;
}

/** Process sensors: record 3x3 neighborhood alerts into world.sensorEvents ring buffer with cooldowns. */
export function processSensors(world: WorldState): void {
  if ((world.power?.powerRatio ?? 1) < SENSOR_MIN_POWER_RATIO) {
    return;
  }

  world.sensorEvents ??= [];
  world.sensorEventCooldowns ??= {};

  for (const [key, lastTick] of Object.entries(world.sensorEventCooldowns)) {
    if (world.tick - lastTick >= SENSOR_EVENT_COOLDOWN_TICKS) {
      delete world.sensorEventCooldowns[key];
    }
  }

  const alerts = collectSensorAlerts(world);
  for (const alert of alerts) {
    const key = `${alert.buildingId}:${alert.alertType}`;
    let lastTick = world.sensorEventCooldowns[key];
    if (lastTick === undefined) {
      for (let i = world.sensorEvents.length - 1; i >= 0; i--) {
        const existing = world.sensorEvents[i]!;
        if (existing.buildingId === alert.buildingId && existing.eventType === alert.alertType) {
          lastTick = existing.tick;
          break;
        }
      }
    }

    if (lastTick === undefined || world.tick - lastTick >= SENSOR_EVENT_COOLDOWN_TICKS) {
      const building = world.buildings[alert.buildingId];
      if (!building) continue;
      world.sensorEvents.push({
        tick: world.tick,
        sensorId: alert.sensorId ?? "",
        buildingId: alert.buildingId,
        buildingType: building.type,
        x: building.x,
        y: building.y,
        eventType: alert.alertType,
        message: alert.message,
      });
      world.sensorEventCooldowns[key] = world.tick;
    }
  }

  if (world.sensorEvents.length > SENSOR_EVENT_HISTORY_LIMIT) {
    world.sensorEvents = world.sensorEvents.slice(-SENSOR_EVENT_HISTORY_LIMIT);
  }
}

/** Collect sensor alerts from all powered, non-faulted sensors across their 3x3 Chebyshev neighborhood. */
export function collectSensorAlerts(world: WorldState): SensorAlert[] {
  if ((world.power?.powerRatio ?? 1) < SENSOR_MIN_POWER_RATIO) {
    return [];
  }

  const sensors = Object.values(world.buildings)
    .filter((b) => b.type === "sensor" && !b.faulted)
    .sort((a, b) => a.y * world.width + a.x - (b.y * world.width + b.x));

  const alerts: SensorAlert[] = [];
  const seen = new Set<string>();

  const emitAlert = (
    sensorId: string,
    buildingId: string,
    alertType: SensorEventType,
    message: string
  ): void => {
    const key = `${buildingId}:${alertType}`;
    if (seen.has(key)) return;
    seen.add(key);
    alerts.push({ sensorId, buildingId, alertType, message });
  };

  for (const sensor of sensors) {
    const range = getEffectiveSensorRange(sensor);
    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        if (dx === 0 && dy === 0) continue;
        const adjX = sensor.x + dx;
        const adjY = sensor.y + dy;
        if (!inBounds(world, adjX, adjY)) continue;

        const adjTile = getTile(world, adjX, adjY);
        if (!adjTile?.buildingId) continue;
        const adjBuilding = world.buildings[adjTile.buildingId];
        if (!adjBuilding) continue;

        if (adjBuilding.blockedTicks >= JAM_ALERT_THRESHOLD) {
          emitAlert(
            sensor.id,
            adjBuilding.id,
            "jam",
            `Building ${adjBuilding.id} is jammed`
          );
        }
        if (
          !adjBuilding.faulted &&
          adjBuilding.load >= OVERLOAD_THRESHOLD * SENSOR_HIGH_LOAD_ALERT_RATIO
        ) {
          emitAlert(
            sensor.id,
            adjBuilding.id,
            "high_load",
            `Building ${adjBuilding.id} is at high thermal load`
          );
        }
        if (adjBuilding.faulted) {
          emitAlert(
            sensor.id,
            adjBuilding.id,
            "overload",
            `Building ${adjBuilding.id} is faulted`
          );
        }
        if (adjBuilding.type === "miner") {
          let hasDeposit = false;
          let totalRemaining = 0;
          let totalInitial = 0;
          for (const ft of getFootprintTiles(adjBuilding.x, adjBuilding.y, adjBuilding.type, adjBuilding.variantId)) {
            const fTile = getTile(world, ft.x, ft.y);
            if (fTile?.deposit) {
              hasDeposit = true;
              totalRemaining += fTile.deposit.remaining;
              totalInitial += fTile.deposit.initialAmount;
            }
          }
          if (hasDeposit) {
            if (totalRemaining <= 0) {
              emitAlert(
                sensor.id,
                adjBuilding.id,
                "depleted",
                `Miner ${adjBuilding.id} depleted`
              );
            } else if (
              totalInitial > 0 &&
              totalRemaining / totalInitial < SENSOR_LOW_DEPOSIT_RATIO
            ) {
              emitAlert(
                sensor.id,
                adjBuilding.id,
                "low_deposit",
                `Miner ${adjBuilding.id} deposit is low`
              );
            }
          }
        }
      }
    }
  }

  return alerts;
}

/** Update reliability metrics: increment blockedTicks/load, set faulted via deterministic or probabilistic rules. */
export function updateReliabilityAndOverload(world: WorldState): void {
  for (const building of Object.values(world.buildings)) {
    if (building.type === "hub") continue;

    const outputCount = countBufferItems(building.outputBuffer);
    let isOutputFull = outputCount >= MAX_OUTPUT_BUFFER;
    if (!isOutputFull && (building.type === "smelter" || building.type === "assembler") && building.recipeId) {
      const recipe = Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, building.recipeId)
        ? RECIPE_CATALOG[building.recipeId]
        : undefined;
      if (recipe) {
        const baseOutputCount = Object.values(recipe.outputs).reduce((s, v) => s + (v || 0), 0);
        if (outputCount + baseOutputCount > MAX_OUTPUT_BUFFER) {
          isOutputFull = true;
        }
      }
    }
    
    // Check if belt/underground_belt item at front is stagnant without false-flagging send cooldowns
    const moveInterval = getBeltMoveInterval(building);
    const transitCapacity = getUndergroundTransitCapacity(building);
    const sendCooldownElapsed =
      (world.tick - (building.lastSentTick ?? -moveInterval)) >= moveInterval;

    let isFirstItemStagnant = false;
    if (building.type === "underground_belt") {
      if (building.undergroundMode === "out") {
        isFirstItemStagnant =
          building.beltItems.length > 0 &&
          (world.tick - building.beltItems[0]!.movedAtTick) >= moveInterval &&
          sendCooldownElapsed;
      } else {
        const entryStagnant =
          building.beltItems.length > 0 &&
          (world.tick - building.beltItems[0]!.movedAtTick) >= moveInterval &&
          sendCooldownElapsed;
        const transitStagnant =
          (building.undergroundTransit?.length ?? 0) >= transitCapacity &&
          building.undergroundTransit![0]!.readyAtTick <= world.tick;
        isFirstItemStagnant = entryStagnant || transitStagnant;
      }
    } else {
      isFirstItemStagnant =
        building.beltItems.length > 0 &&
        (world.tick - building.beltItems[0]!.movedAtTick) >= moveInterval &&
        sendCooldownElapsed;
    }
    
    const isBlocked = isOutputFull || isFirstItemStagnant;

    // All non-hub buildings (including passive logistics) track blockedTicks
    if (isBlocked) {
      building.blockedTicks++;
    } else {
      // Not blocked: decrement blockedTicks down to 0
      if (building.blockedTicks > 0) {
        building.blockedTicks = Math.max(0, building.blockedTicks - 1);
      }
    }

    // Only active machines accumulate load and can become faulted
    if (isActiveMachine(building.type)) {
      if (!building.faulted) {
        const connected = hasConnectedOutput(world, building);
        const thermal = getActiveThermalConfig(world, building);

        if (!isBlocked && thermal.heats) {
          const protection = getSensorProtectionInfo(world, building);
          const baseHeat = 0.25 * thermal.heatMultiplier;
          const heatRate = baseHeat * protection.heatFactor;
          const clampRatio =
            protection.clampRatio !== undefined
              ? thermal.selfCoolingClampRatio !== undefined
                ? Math.min(protection.clampRatio, thermal.selfCoolingClampRatio)
                : protection.clampRatio
              : thermal.selfCoolingClampRatio;

          if (clampRatio !== undefined) {
            const clampLimit = OVERLOAD_THRESHOLD * clampRatio;
            if (building.load < clampLimit) {
              building.load = Math.min(clampLimit, building.load + heatRate);
            } else if (building.load > clampLimit) {
              building.load = Math.max(clampLimit, building.load - 3.0);
            }
          } else {
            building.load += heatRate;
          }
        } else {
          // Cooling (Miner without heat, basic recipe on standard, recycler, idle/missing inputs, blocked output, or unconnected output)
          const coolRate = connected && !isBlocked ? 3.0 : 4.0;
          if (building.load > 0) {
            building.load = Math.max(0, building.load - coolRate);
          }
        }

        // Snap IEEE-754 near-zero residue
        if (building.load <= 1e-9) {
          building.load = 0;
        }

        // Fault evaluation: deterministic at >= OVERLOAD_THRESHOLD, probabilistic every 60 ticks in [0.80, 1.00)
        if (building.load >= OVERLOAD_THRESHOLD) {
          building.faulted = true;
        } else if (
          building.load >= OVERLOAD_THRESHOLD * FAULT_PROB_START_RATIO &&
          world.tick > 0 &&
          world.tick % TICKS_PER_SECOND === 0
        ) {
          const r = building.load / OVERLOAD_THRESHOLD;
          const t = (r - FAULT_PROB_START_RATIO) / (1 - FAULT_PROB_START_RATIO);
          const p = 0.01 + 0.09 * t * t;
          const { value, nextState } = nextRandom(world.rngState);
          world.rngState = nextState;
          if (value < p) {
            building.faulted = true;
          }
        }
      }
      // Note: faulted is ONLY cleared by repair action, not by low load
    }
    // Passive logistics (belt, splitter, filter_splitter, underground_belt, sensor, coal_generator) NEVER accumulate load or become faulted
  }
}

// Helper functions
function trySendToBuilding(world: WorldState, source: BuildingState, material: MaterialId, amount: number, dir: Direction): boolean {
  const { dx, dy } = directionDelta(dir);
  const targetX = source.x + dx, targetY = source.y + dy;
  if (!inBounds(world, targetX, targetY)) return false;

  const targetTile = getTile(world, targetX, targetY);
  if (!targetTile?.buildingId) return false;
  const targetBuilding = world.buildings[targetTile.buildingId];
  if (!targetBuilding) return false;

  if (canAcceptItem(targetBuilding, material, dir)) {
    const transferred = transferItem(source.inputBuffer, targetBuilding, material, amount, world.tick, dir);
    return transferred > 0;
  }
  return false;
}
function pushOutputToBuilding(world: WorldState, source: BuildingState, target: BuildingState): void {
  // Transfer ONLY from outputBuffer (never pass raw inputBuffer like recycler slag)
  for (const [materialStr, amount] of Object.entries(source.outputBuffer)) {
    if ((amount || 0) <= 0) continue;
    transferItem(source.outputBuffer, target, materialStr as MaterialId, amount!, world.tick, source.direction);
  }
}
