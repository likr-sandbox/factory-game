// Reliability and specialized logistics mechanics
// Pure TypeScript - ZERO imports or references to Phaser, window, document

import type { WorldState, BuildingState, Direction, MaterialId, BeltItem, BuildingType } from "./types";
import { directionDelta, oppositeDirection, inBounds, getTile } from "./world";
import { MAX_OUTPUT_BUFFER, BELT_MOVE_INTERVAL, RECIPE_CATALOG } from "./catalog";
import { canAcceptItem, canAcceptBeltItem, addItemToBuilding, addToBuffer, countBufferItems, transferItem } from "./buffers";

export const OVERLOAD_THRESHOLD = 10800; // 3 minutes at 60 TPS (45s at 4x)
export const JAM_ALERT_THRESHOLD = 180; // 3s at 60 TPS
export const RECYCLER_CRAFT_TICKS = 30;
const UNDERGROUND_RANGE = 4;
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
      return !(adj.type !== "hub" && adj.direction === oppositeDirection(dir));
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

function forwardBuildingItems(world: WorldState, source: BuildingState, target: BuildingState): void {
  pushOutputToBuilding(world, source, target);
  for (const [materialStr, amount] of Object.entries(source.inputBuffer)) {
    if ((amount || 0) <= 0) continue;
    transferItem(source.inputBuffer, target, materialStr as MaterialId, amount!, world.tick, source.direction);
  }
  while (source.beltItems.length > 0) {
    const item = source.beltItems[0]!;
    if (!canAcceptBeltItem(target, item.material, source.direction)) {
      break;
    }
    if (target.type === "belt") {
      target.beltItems.push({ material: item.material, movedAtTick: world.tick });
    } else {
      addItemToBuilding(target, item.material, world.tick);
    }
    source.beltItems.shift();
  }
}

/** Process underground belts: bridge up to 4 tiles to matching underground_belt facing same direction. */
export function processUndergroundBelts(world: WorldState): void {
  const undergroundBelts = Object.values(world.buildings)
    .filter(b => b.type === "underground_belt")
    .sort((a, b) => {
      const da = directionDelta(a.direction);
      const db = directionDelta(b.direction);
      const scoreA = a.x * da.dx + a.y * da.dy;
      const scoreB = b.x * db.dx + b.y * db.dy;
      if (scoreA !== scoreB) return scoreA - scoreB;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  const pairedExitIds = new Set<string>();

  for (const building of undergroundBelts) {
    const { dx, dy } = directionDelta(building.direction);

    let foundPair = false;

    if (!pairedExitIds.has(building.id)) {
      for (let step = 1; step <= UNDERGROUND_RANGE; step++) {
        const targetX = building.x + dx * step;
        const targetY = building.y + dy * step;
        if (!inBounds(world, targetX, targetY)) continue;

        const targetTile = getTile(world, targetX, targetY);
        if (!targetTile?.buildingId) continue;

        const targetBuilding = world.buildings[targetTile.buildingId];
        if (!targetBuilding) continue;

        if (targetBuilding.type === "underground_belt" && targetBuilding.direction === building.direction) {
          pairedExitIds.add(targetBuilding.id);
          transferUndergroundItems(world, building, targetBuilding);
          foundPair = true;
          break;
        }
      }
    }

    // If no pair found (or already claimed as tunnel exit), push items forward to building in front
    if (!foundPair) {
      const forwardX = building.x + dx;
      const forwardY = building.y + dy;
      if (inBounds(world, forwardX, forwardY)) {
        const forwardTile = getTile(world, forwardX, forwardY);
        if (forwardTile?.buildingId) {
          const forwardBuilding = world.buildings[forwardTile.buildingId];
          if (forwardBuilding) {
            forwardBuildingItems(world, building, forwardBuilding);
          }
        }
      }
    }
  }
}

function transferUndergroundItems(world: WorldState, source: BuildingState, target: BuildingState): void {
  // Track if this is a successful pair transfer
  let transferred = false;

  // Transfer from source.inputBuffer to target's inputBuffer
  for (const [materialStr, amount] of Object.entries(source.inputBuffer)) {
    if ((amount || 0) <= 0) continue;
    const transferredAmount = transferItem(source.inputBuffer, target, materialStr as MaterialId, amount!, world.tick, source.direction);
    if (transferredAmount > 0) transferred = true;
  }

  // Move belt items from source to target (not copy - remove from source)
  const transferredItems: BeltItem[] = [];
  for (const item of source.beltItems) {
    if (canAcceptBeltItem(target, item.material, source.direction)) {
      transferredItems.push(item);
    }
  }

  // Remove moved items from source and add to target
  for (const item of transferredItems) {
    const idx = source.beltItems.indexOf(item);
    if (idx !== -1) {
      source.beltItems.splice(idx, 1);
      target.beltItems.push({ ...item, movedAtTick: world.tick });
      transferred = true;
    }
  }

  // Forward output from target: push items from target's outputBuffer/inputBuffer/beltItems to building in front
  // Only do this if we successfully transferred items
  if (transferred) {
    const { dx, dy } = directionDelta(target.direction);
    const forwardX = target.x + dx;
    const forwardY = target.y + dy;
    if (inBounds(world, forwardX, forwardY)) {
      const forwardTile = getTile(world, forwardX, forwardY);
      if (forwardTile?.buildingId) {
        const forwardBuilding = world.buildings[forwardTile.buildingId];
        if (forwardBuilding) {
          forwardBuildingItems(world, target, forwardBuilding);
        }
      }
    }
  }
}

/** Process recyclers: convert slag into silica_sand over RECYCLER_CRAFT_TICKS. */
export function processRecyclers(world: WorldState): void {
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
      building.craftProgress++;
      
      if (building.craftProgress >= RECYCLER_CRAFT_TICKS) {
        // Complete craft: consume 1 slag, add 1 silica_sand to output
        building.inputBuffer.slag = (building.inputBuffer.slag || 0) - 1;
        addToBuffer(building.outputBuffer, "silica_sand", 1);
        building.craftProgress = 0;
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
    
    // Check if belt item at front is stagnant (remained at front >= BELT_MOVE_INTERVAL after processBelts)
    const isFirstItemStagnant = building.beltItems.length > 0 &&
      (world.tick - building.beltItems[0]!.movedAtTick) >= BELT_MOVE_INTERVAL;
    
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
