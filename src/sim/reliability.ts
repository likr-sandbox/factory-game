// Reliability and specialized logistics mechanics
// Pure TypeScript - ZERO imports or references to Phaser, window, document

import type { WorldState, BuildingState, Direction, MaterialId, BuildingType } from "./types";
import { directionDelta, inBounds, getTile } from "./world";
import { MAX_OUTPUT_BUFFER, BELT_MOVE_INTERVAL, BELT_CAPACITY, UNDERGROUND_RANGE, RECIPE_CATALOG } from "./catalog";
import { canAcceptItem, canAcceptBeltItem, canAcceptFromDirection, addItemToBuilding, addToBuffer, countBufferItems, transferItem } from "./buffers";
import { SENSOR_MIN_POWER_RATIO } from "./power";
import { getCraftingSpeedMultiplier } from "./progression";

export const OVERLOAD_THRESHOLD = 10800; // 3 minutes at 60 TPS (45s at 4x)
export const JAM_ALERT_THRESHOLD = 180; // 3s at 60 TPS
export const RECYCLER_CRAFT_TICKS = 30;
export const MAX_UNDERGROUND_TRANSIT = 4;
const RECYCLABLE_MATERIALS: MaterialId[] = ["slag"];
const HARMLESS_DISPOSAL_MATERIALS: MaterialId[] = ["slag"];

// Active machine types that accumulate load and can become faulted
const ACTIVE_MACHINES: BuildingType[] = ["miner", "smelter", "assembler", "recycler"];

// Passive logistics types that track blockedTicks but never accumulate load
const PASSIVE_LOGISTICS: BuildingType[] = ["belt", "splitter", "filter_splitter", "underground_belt", "sensor"];

function isActiveMachine(type: BuildingType): boolean {
  return ACTIVE_MACHINES.includes(type);
}

/** Check if the tile in the building's facing direction is inBounds and holds a valid building. */
function hasConnectedOutput(world: WorldState, building: BuildingState): boolean {
  const { dx, dy } = directionDelta(building.direction);
  const targetX = building.x + dx, targetY = building.y + dy;
  if (!inBounds(world, targetX, targetY)) return false;

  const targetTile = getTile(world, targetX, targetY);
  if (!targetTile?.buildingId) return false;

  return Boolean(world.buildings[targetTile.buildingId]);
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

    const { dx, dy } = directionDelta(building.direction);
    for (let step = 1; step <= UNDERGROUND_RANGE; step++) {
      const nx = building.x + dx * step;
      const ny = building.y + dy * step;
      if (!inBounds(world, nx, ny)) break;

      const targetTile = getTile(world, nx, ny);
      if (!targetTile?.buildingId) continue;

      const target = world.buildings[targetTile.buildingId];
      if (!target) continue;

      if (target.type !== "underground_belt" || target.direction !== building.direction) {
        continue;
      }

      if (target.undergroundMode === "out" && !claimedExits.has(target.id)) {
        pairs.set(building.id, { exit: target, step });
        claimedExits.add(target.id);
        break;
      }

      // Same-direction "in" or already-claimed "out": stop immediately to prevent chaining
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
  const pullReadyFromTunnel = (): void => {
    while (
      pairedIn &&
      (pairedIn.undergroundTransit?.length ?? 0) > 0 &&
      exit.beltItems.length < BELT_CAPACITY &&
      pairedIn.undergroundTransit![0]!.readyAtTick <= world.tick
    ) {
      const transit = pairedIn.undergroundTransit!.shift()!;
      exit.beltItems.push({ material: transit.material, movedAtTick: world.tick });
      world.undergroundMovedTotal = (world.undergroundMovedTotal ?? 0) + 1;
    }
  };

  // 1. Pull items completing tunnel transit on world.tick so they are immediately available on exit
  pullReadyFromTunnel();

  // 2. Forward front item at 6.0/s pacing if forward tile can accept
  if (
    exit.beltItems.length > 0 &&
    world.tick - (exit.lastSentTick ?? -BELT_MOVE_INTERVAL) >= BELT_MOVE_INTERVAL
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

  inBelt.undergroundTransit ??= [];
  if (
    inBelt.beltItems.length > 0 &&
    inBelt.undergroundTransit.length < MAX_UNDERGROUND_TRANSIT &&
    world.tick - (inBelt.lastSentTick ?? -BELT_MOVE_INTERVAL) >= BELT_MOVE_INTERVAL
  ) {
    const item = inBelt.beltItems.shift()!;
    const transitTicks = Math.max(BELT_MOVE_INTERVAL, pair.step * 5);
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
    
    if (hasSlag && outputSpace > 0) {
      // Advance craft progress
      building.idleTicks = 0;
      building.craftProgress += craftSpeed;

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

export interface SensorAlert {
  buildingId: string;
  alertType: "jam" | "overload" | "depleted";
  message: string;
}

/** Process sensors: monitor adjacent tiles for jams, overload faults, and ore depletion. */
export function processSensors(world: WorldState): void {
  // Sensor monitoring is handled by collectSensorAlerts
  // This function exists for API consistency but has no active processing
}

/** Collect sensor alerts from all sensors in the world. */
export function collectSensorAlerts(world: WorldState): SensorAlert[] {
  if ((world.power?.powerRatio ?? 1) < SENSOR_MIN_POWER_RATIO) {
    return [];
  }
  const alerts: SensorAlert[] = [];
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "sensor") continue;
    for (const dir of ["N", "E", "S", "W"] as Direction[]) {
      const { dx, dy } = directionDelta(dir);
      const adjX = building.x + dx, adjY = building.y + dy;
      if (!inBounds(world, adjX, adjY)) continue;

      const adjTile = getTile(world, adjX, adjY);
      if (!adjTile?.buildingId) continue;
      const adjBuilding = world.buildings[adjTile.buildingId];
      if (!adjBuilding) continue;

      if (adjBuilding.blockedTicks >= JAM_ALERT_THRESHOLD) {
        alerts.push({ buildingId: adjBuilding.id, alertType: "jam", message: `Building ${adjBuilding.id} is jammed` });
      }
      if (adjBuilding.faulted) {
        alerts.push({ buildingId: adjBuilding.id, alertType: "overload", message: `Building ${adjBuilding.id} is faulted` });
      }
      if (adjBuilding.type === "miner") {
        const tile = getTile(world, adjBuilding.x, adjBuilding.y);
        if (tile?.deposit && tile.deposit.remaining <= 0) {
          alerts.push({ buildingId: adjBuilding.id, alertType: "depleted", message: `Miner ${adjBuilding.id} depleted` });
        }
      }
    }
  }
  return alerts;
}

/** Update reliability metrics: increment blockedTicks/load, set faulted when threshold exceeded. */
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
    
    // Check if belt/underground_belt item at front is stagnant without false-flagging 9-tick send cooldowns
    const sendCooldownElapsed =
      (world.tick - (building.lastSentTick ?? -BELT_MOVE_INTERVAL)) >= BELT_MOVE_INTERVAL;

    let isFirstItemStagnant = false;
    if (building.type === "underground_belt") {
      if (building.undergroundMode === "out") {
        isFirstItemStagnant =
          building.beltItems.length > 0 &&
          (world.tick - building.beltItems[0]!.movedAtTick) >= BELT_MOVE_INTERVAL &&
          sendCooldownElapsed;
      } else {
        const entryStagnant =
          building.beltItems.length > 0 &&
          (world.tick - building.beltItems[0]!.movedAtTick) >= BELT_MOVE_INTERVAL &&
          sendCooldownElapsed;
        const transitStagnant =
          (building.undergroundTransit?.length ?? 0) >= MAX_UNDERGROUND_TRANSIT &&
          building.undergroundTransit![0]!.readyAtTick <= world.tick;
        isFirstItemStagnant = entryStagnant || transitStagnant;
      }
    } else {
      isFirstItemStagnant =
        building.beltItems.length > 0 &&
        (world.tick - building.beltItems[0]!.movedAtTick) >= BELT_MOVE_INTERVAL &&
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
      const connected = hasConnectedOutput(world, building);

      if (isBlocked && connected) {
        building.load++;
      } else {
        // Unblocked or unconnected output (idle/under-construction):
        // cool down load at 4x rate when not faulted
        if (!building.faulted && building.load > 0) {
          building.load = Math.max(0, building.load - 4);
        }
      }

      // Set faulted when load exceeds threshold
      if (building.load >= OVERLOAD_THRESHOLD) {
        building.faulted = true;
      }
      // Note: faulted is ONLY cleared by repair action, not by low load
    }
    // Passive logistics (belt, splitter, filter_splitter, underground_belt, sensor) NEVER accumulate load or become faulted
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
