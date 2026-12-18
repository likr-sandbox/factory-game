// Simulation engine for fixed-tick processing
// Pure TypeScript - ZERO imports or references to Phaser, window, document

import type { WorldState, BuildingState, Tile, Direction, MaterialId, RecipeId } from "./types";
import { RECIPE_CATALOG, MINING_INTERVAL, MAX_OUTPUT_BUFFER, getBeltMoveInterval } from "./catalog";
import { directionDelta, inBounds, nextRandom } from "./world";
import {
  processFilterSplitters,
  processRecyclers,
  findUndergroundPairs,
  stepUndergroundIn,
  stepUndergroundOut,
  updateReliabilityAndOverload,
  processSensors,
  type UndergroundPair,
} from "./reliability";
import {
  awardResearchPoints,
  getCurrentTutorialStep,
  completeTutorialStep,
  getTutorialStepsForPhase,
  getMiningSpeedMultiplier,
  getCraftingSpeedMultiplier,
  type TutorialPhase,
} from "./progression";
import { processCoalGenerators } from "./power";
import { updateQuestProgress, processQuests } from "./quests";
import { updateSpmStats } from "./stats";
import { TICKS_PER_MINUTE } from "./constants";
import { canAcceptItem, canAcceptBeltItem, canAcceptFromDirection, addItemToBuilding, addToBuffer, countBufferItems, transferItem } from "./buffers";
import { captureUtilizationPreStep, recordUtilizationTick } from "./utilization";
import { syncAgentAp } from "./agentPolicy";
import {
  getActiveMinerDepositTiles,
  getBuildingFrontOutputPorts,
  getVariantDef,
  getVariantSlagChance,
  getVariantSpeedMultiplier,
} from "./variants";

const MAX_DELIVERY_HISTORY_TICKS = TICKS_PER_MINUTE * 10;

function drainOutputBufferAcrossPorts(world: WorldState, building: BuildingState): void {
  const ports = getBuildingFrontOutputPorts(building);
  if (ports.length === 1) {
    const port = ports[0]!;
    if (!inBounds(world, port.targetX, port.targetY)) return;
    const targetTile = world.tiles[port.targetY]![port.targetX]!;
    if (!targetTile.buildingId) return;
    const targetBuilding = world.buildings[targetTile.buildingId];
    if (!targetBuilding) return;

    for (const [material, amount] of Object.entries(building.outputBuffer)) {
      if ((amount || 0) <= 0) continue;
      const matKey = material as MaterialId;
      if (canAcceptItem(targetBuilding, matKey, port.direction)) {
        transferItem(building.outputBuffer, targetBuilding, matKey, amount!, world.tick, port.direction);
      }
    }
    return;
  }

  // 2x2 buildings have 2 front output ports: [frontLeft, frontRight]
  if (building.outputSplit === "slag_right") {
    const leftPort = ports[0]!;
    const rightPort = ports[1]!;
    for (const [material, amount] of Object.entries(building.outputBuffer)) {
      if ((amount || 0) <= 0) continue;
      const matKey = material as MaterialId;
      const targetPort = matKey === "slag" ? rightPort : leftPort;
      if (!inBounds(world, targetPort.targetX, targetPort.targetY)) continue;
      const targetTile = world.tiles[targetPort.targetY]![targetPort.targetX]!;
      if (!targetTile.buildingId) continue;
      const targetBuilding = world.buildings[targetTile.buildingId];
      if (!targetBuilding) continue;
      if (canAcceptItem(targetBuilding, matKey, targetPort.direction)) {
        transferItem(building.outputBuffer, targetBuilding, matKey, amount!, world.tick, targetPort.direction);
      }
    }
    return;
  }

  // "balanced" (default): round-robin across front ports with same-tick fallback
  for (const [material, amount] of Object.entries(building.outputBuffer)) {
    let remaining = amount || 0;
    if (remaining <= 0) continue;
    const matKey = material as MaterialId;

    while (remaining > 0) {
      const startIdx = building.roundRobinIndex % ports.length;
      let sent = false;
      for (let offset = 0; offset < ports.length; offset++) {
        const idx = (startIdx + offset) % ports.length;
        const port = ports[idx]!;
        if (!inBounds(world, port.targetX, port.targetY)) continue;
        const targetTile = world.tiles[port.targetY]![port.targetX]!;
        if (!targetTile.buildingId) continue;
        const targetBuilding = world.buildings[targetTile.buildingId];
        if (!targetBuilding) continue;
        if (canAcceptItem(targetBuilding, matKey, port.direction)) {
          const moved = transferItem(building.outputBuffer, targetBuilding, matKey, 1, world.tick, port.direction);
          if (moved > 0) {
            building.roundRobinIndex = (idx + 1) % ports.length;
            remaining--;
            sent = true;
            break;
          }
        }
      }
      if (!sent) break;
    }
  }
}

function pushSingleMinedItem(world: WorldState, building: BuildingState, material: MaterialId): void {
  const ports = getBuildingFrontOutputPorts(building);
  if (ports.length === 1) {
    const port = ports[0]!;
    if (inBounds(world, port.targetX, port.targetY)) {
      const targetTile = world.tiles[port.targetY]![port.targetX]!;
      if (targetTile.buildingId) {
        const targetBuilding = world.buildings[targetTile.buildingId];
        if (targetBuilding && canAcceptItem(targetBuilding, material, port.direction)) {
          addItemToBuilding(targetBuilding, material, world.tick);
          return;
        }
      }
    }
    addToBuffer(building.outputBuffer, material, 1);
    return;
  }

  const startIdx = building.roundRobinIndex % ports.length;
  for (let offset = 0; offset < ports.length; offset++) {
    const idx = (startIdx + offset) % ports.length;
    const port = ports[idx]!;
    if (!inBounds(world, port.targetX, port.targetY)) continue;
    const targetTile = world.tiles[port.targetY]![port.targetX]!;
    if (!targetTile.buildingId) continue;
    const targetBuilding = world.buildings[targetTile.buildingId];
    if (targetBuilding && canAcceptItem(targetBuilding, material, port.direction)) {
      addItemToBuilding(targetBuilding, material, world.tick);
      building.roundRobinIndex = (idx + 1) % ports.length;
      return;
    }
  }
  addToBuffer(building.outputBuffer, material, 1);
}

/**
 * Process miners on tiles with deposits
 */
function processMiners(world: WorldState): void {
  const minerSpeed = Math.max(0.25, world.power?.powerRatio ?? 1) * getMiningSpeedMultiplier(world);
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "miner") continue;

    // Drain accumulated output buffer to the forward building(s) every tick,
    // even when faulted (consistent with processCraftingBuildings and processRecyclers)
    drainOutputBufferAcrossPorts(world, building);

    if (building.faulted) continue; // Skip faulted buildings

    const activeTiles = getActiveMinerDepositTiles(world, building);
    if (activeTiles.length === 0) {
      if (countBufferItems(building.outputBuffer) < MAX_OUTPUT_BUFFER) {
        building.idleTicks++;
      }
      continue;
    }

    // Skip new mining while the output buffer is at capacity:
    // do not advance craftProgress, consume the deposit, or add to the buffer
    if (countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) continue;

    const variantDef = getVariantDef("miner", building.variantId);
    const variantSpeed = variantDef.speedMultiplier ?? 1.0;
    const consumeMult = variantDef.depositConsumeMultiplier ?? 1.0;

    // Mine at power-, endless-research-, and variant-scaled rate with fractional overflow
    building.idleTicks = 0;
    building.craftProgress += minerSpeed * variantSpeed;

    while (building.craftProgress >= MINING_INTERVAL) {
      const currentActiveTiles = getActiveMinerDepositTiles(world, building);
      if (currentActiveTiles.length === 0 || countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) {
        building.craftProgress = 0;
        break;
      }
      building.craftProgress -= MINING_INTERVAL;

      for (const depositTile of currentActiveTiles) {
        if (!depositTile.deposit || depositTile.deposit.remaining <= 0) continue;
        if (countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) {
          building.craftProgress = 0;
          break;
        }

        const material = depositTile.deposit.material;
        if (consumeMult === 1.0) {
          depositTile.deposit.remaining--;
        } else {
          const nextAcc = (building.depositConsumeAcc ?? 0) + consumeMult;
          const deduct = Math.min(depositTile.deposit.remaining, Math.floor(nextAcc + 1e-12));
          building.depositConsumeAcc = Math.max(0, nextAcc - deduct);
          depositTile.deposit.remaining -= deduct;
        }

        pushSingleMinedItem(world, building, material);

        if (countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) {
          break;
        }
      }
    }
  }
}

/**
 * Process smelters and assemblers
 */
function processCraftingBuildings(world: WorldState): void {
  const craftSpeed = (world.power?.powerRatio ?? 1) * getCraftingSpeedMultiplier(world);
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "smelter" && building.type !== "assembler") continue;
    if (building.faulted) continue; // Skip faulted buildings
    if (!building.recipeId) continue;

    const recipe = Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, building.recipeId)
      ? RECIPE_CATALOG[building.recipeId]
      : undefined;
    if (!recipe) continue;

    // Check if output buffer has space for the recipe's outputs
    const outputCount = countBufferItems(building.outputBuffer);
    const baseOutputCount = Object.values(recipe.outputs).reduce((s, v) => s + (v || 0), 0);
    if (outputCount >= MAX_OUTPUT_BUFFER || outputCount + baseOutputCount > MAX_OUTPUT_BUFFER) continue;

    // Check if we have all required inputs
    const inputs = recipe.inputs;
    let canCraft = true;
    for (const [mat, amount] of Object.entries(inputs)) {
      const matKey = mat as MaterialId;
      const available = building.inputBuffer[matKey] || 0;
      if (available < amount!) {
        canCraft = false;
        break;
      }
    }

    if (!canCraft) {
      if (outputCount < MAX_OUTPUT_BUFFER) {
        building.idleTicks++;
      }
      continue;
    }

    const variantDef = getVariantDef(building.type, building.variantId);
    const variantSpeed = getVariantSpeedMultiplier(building);

    // Advance craft progress
    building.idleTicks = 0;
    building.craftProgress += craftSpeed * variantSpeed;

    // Complete crafting cycles while craftProgress >= recipe.craftTicks (supporting fractional overflow)
    while (building.craftProgress >= recipe.craftTicks) {
      const currentOutputCount = countBufferItems(building.outputBuffer);
      if (currentOutputCount >= MAX_OUTPUT_BUFFER || currentOutputCount + baseOutputCount > MAX_OUTPUT_BUFFER) {
        building.craftProgress = 0;
        break;
      }

      let hasAllInputs = true;
      for (const [mat, amount] of Object.entries(inputs)) {
        const matKey = mat as MaterialId;
        const available = building.inputBuffer[matKey] || 0;
        if (available < amount!) {
          hasAllInputs = false;
          break;
        }
      }
      if (!hasAllInputs) {
        building.craftProgress = 0;
        break;
      }

      building.craftProgress -= recipe.craftTicks;

      // Consume inputs
      for (const [mat, amount] of Object.entries(inputs)) {
        const matKey = mat as MaterialId;
        building.inputBuffer[matKey] = Math.max(0, (building.inputBuffer[matKey] || 0) - amount!);
      }

      // Apply deterministic input rebate (e.g., cleanroom_fab 15% rebate to world.stockpile)
      if (variantDef.inputRebateRate && variantDef.inputRebateRate > 0) {
        building.rebateAcc ??= {};
        world.stockpile ??= {};
        for (const [mat, amount] of Object.entries(inputs)) {
          if (amount === undefined || amount <= 0) continue;
          const matKey = mat as MaterialId;
          const nextAcc = (building.rebateAcc[matKey] ?? 0) + amount * variantDef.inputRebateRate;
          const refund = Math.floor(nextAcc + 1e-12);
          building.rebateAcc[matKey] = Math.max(0, nextAcc - refund);
          if (refund > 0) {
            world.stockpile[matKey] = (world.stockpile[matKey] ?? 0) + refund;
          }
        }
      }

      // Add outputs to output buffer
      for (const [mat, amount] of Object.entries(recipe.outputs)) {
        const matKey = mat as MaterialId;
        addToBuffer(building.outputBuffer, matKey, amount!);
      }

      // Emit slag probabilistically if effective slagChance > 0 (never exceed MAX_OUTPUT_BUFFER)
      const effectiveSlagChance = getVariantSlagChance(building, recipe.slagChance);
      if (effectiveSlagChance > 0) {
        const { value, nextState } = nextRandom(world.rngState);
        world.rngState = nextState;
        if (value < effectiveSlagChance && countBufferItems(building.outputBuffer) < MAX_OUTPUT_BUFFER) {
          addToBuffer(building.outputBuffer, "slag", 1);
        }
      }
    }
  }

  // Push output buffer items to adjacent buildings (handles 1x1 and 2x2 front ports + outputSplit)
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "smelter" && building.type !== "assembler") continue;
    drainOutputBufferAcrossPorts(world, building);
  }
}

/**
 * Process splitters - distribute items round-robin
 */
function processSplitters(world: WorldState): void {
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "splitter") continue;

    // Get valid output directions (excluding back/input side)
    const outputs = getValidSplitterOutputs(world, building);
    if (outputs.length === 0) continue;

    // Distribute items from input buffer
    for (const [material, amount] of Object.entries(building.inputBuffer)) {
      if ((amount || 0) <= 0) continue;
      const matKey = material as MaterialId;
      let remaining = amount!;

      // Track attempts to prevent infinite loop
      const maxAttempts = remaining * outputs.length;
      let attempts = 0;

      while (remaining > 0 && attempts < maxAttempts) {
        const dir = outputs[building.roundRobinIndex % outputs.length]!;
        if (trySendToDirection(world, building, matKey, 1, dir)) {
          remaining--;
          // Advance roundRobinIndex on successful send for true round-robin
          building.roundRobinIndex = (building.roundRobinIndex + 1) % outputs.length;
        } else {
          // Move to next output if blocked
          building.roundRobinIndex = (building.roundRobinIndex + 1) % outputs.length;
        }
        attempts++;
      }
    }
  }
}

function processSingleBelt(world: WorldState, building: BuildingState): void {
  if (building.blockedTicks === undefined) building.blockedTicks = 0;
  if (building.beltItems.length === 0) return;

  // Enforce strict send pacing (1 item per moveInterval ticks)
  const moveInterval = getBeltMoveInterval(building);
  if (world.tick - (building.lastSentTick ?? -moveInterval) < moveInterval) return;

  const item = building.beltItems[0]!;
  // Enforce dwell time on belt
  if (world.tick - item.movedAtTick < moveInterval) return;

  const { dx, dy } = directionDelta(building.direction);
  const targetX = building.x + dx;
  const targetY = building.y + dy;

  if (!inBounds(world, targetX, targetY)) return;

  const targetTile = world.tiles[targetY]![targetX]!;
  if (!targetTile.buildingId) return;

  const targetBuilding = world.buildings[targetTile.buildingId];
  if (!targetBuilding) return;

  if (canAcceptBeltItem(targetBuilding, item.material, building.direction)) {
    addItemToBuilding(targetBuilding, item.material, world.tick);
    building.beltItems.shift();
    building.lastSentTick = world.tick;
  }
}

/**
 * Process belts - downstream-first topological post-order DFS (standalone helper for belt-only tests)
 */
export function processBelts(world: WorldState): void {
  const belts = Object.values(world.buildings)
    .filter((b) => b.type === "belt")
    .sort((a, b) => a.y * world.width + a.x - (b.y * world.width + b.x));

  const visited = new Set<string>();
  const visiting = new Set<string>();

  const getDownstreamBelt = (node: BuildingState): BuildingState | undefined => {
    const { dx, dy } = directionDelta(node.direction);
    const nx = node.x + dx;
    const ny = node.y + dy;
    if (!inBounds(world, nx, ny)) return undefined;

    const tile = world.tiles[ny]![nx]!;
    if (!tile.buildingId) return undefined;

    const target = world.buildings[tile.buildingId];
    if (!target || target.type !== "belt") return undefined;
    if (!canAcceptFromDirection(target, node.direction)) return undefined;

    return target;
  };

  const visit = (node: BuildingState): void => {
    if (visited.has(node.id) || visiting.has(node.id)) return;
    visiting.add(node.id);

    const downstream = getDownstreamBelt(node);
    if (downstream && !visited.has(downstream.id) && !visiting.has(downstream.id)) {
      visit(downstream);
    }

    visiting.delete(node.id);
    visited.add(node.id);
    processSingleBelt(world, node);
  };

  for (const belt of belts) {
    if (!visited.has(belt.id)) {
      visit(belt);
    }
  }
}

/**
 * Process unified transport chain (belts + underground_belt) in downstream-first topological post-order DFS.
 */
function processTransportChain(world: WorldState): void {
  const nodes = Object.values(world.buildings)
    .filter((b) => b.type === "belt" || b.type === "underground_belt")
    .sort((a, b) => a.y * world.width + a.x - (b.y * world.width + b.x));

  const pairs: Map<string, UndergroundPair> = findUndergroundPairs(world);
  const exitToIn = new Map<string, BuildingState>();
  for (const [inId, pair] of pairs.entries()) {
    const inBelt = world.buildings[inId];
    if (inBelt) {
      exitToIn.set(pair.exit.id, inBelt);
    }
  }

  const getDownstreamNode = (node: BuildingState): BuildingState | undefined => {
    if (node.type === "underground_belt" && (node.undergroundMode ?? "in") === "in") {
      return pairs.get(node.id)?.exit;
    }

    const { dx, dy } = directionDelta(node.direction);
    const nx = node.x + dx;
    const ny = node.y + dy;
    if (!inBounds(world, nx, ny)) return undefined;

    const tile = world.tiles[ny]![nx]!;
    if (!tile.buildingId) return undefined;

    const target = world.buildings[tile.buildingId];
    if (!target) return undefined;

    const isTransportTarget =
      target.type === "belt" ||
      (target.type === "underground_belt" && target.undergroundMode !== "out");
    if (!isTransportTarget) return undefined;
    if (!canAcceptFromDirection(target, node.direction)) return undefined;

    return target;
  };

  const visited = new Set<string>();
  const visiting = new Set<string>();

  const visit = (node: BuildingState): void => {
    if (visited.has(node.id) || visiting.has(node.id)) return;
    visiting.add(node.id);

    const downstream = getDownstreamNode(node);
    if (downstream && !visited.has(downstream.id) && !visiting.has(downstream.id)) {
      visit(downstream);
    }

    visiting.delete(node.id);
    visited.add(node.id);

    if (node.type === "belt") {
      processSingleBelt(world, node);
    } else if (node.undergroundMode === "out") {
      stepUndergroundOut(world, node, exitToIn.get(node.id));
    } else {
      stepUndergroundIn(world, node, pairs.get(node.id));
    }
  };

  for (const node of nodes) {
    if (!visited.has(node.id)) {
      visit(node);
    }
  }
}

/**
 * Process hubs - accept delivered items
 */
function processHubs(world: WorldState): void {
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "hub") continue;

    // Accept items from input buffer
    for (const [material, amount] of Object.entries(building.inputBuffer)) {
      if ((amount || 0) <= 0) continue;
      const matKey = material as MaterialId;
      const actualAmount = amount!;

      // Record delivery
      world.delivered[matKey] = (world.delivered[matKey] || 0) + actualAmount;
      if (matKey !== "slag") {
        world.stockpile ??= {};
        world.stockpile[matKey] = (world.stockpile[matKey] || 0) + actualAmount;
      }
      world.deliveryHistory.push({
        tick: world.tick,
        material: matKey,
        amount: actualAmount,
      });

      // Award research points for delivered materials
      awardResearchPoints(world, matKey, actualAmount);

      // Update quest progress for delivered materials
      updateQuestProgress(world, matKey, actualAmount);

      // Clear the input buffer
      building.inputBuffer[matKey] = 0;

      // Prune delivery history older than one minute (TICKS_PER_MINUTE = 3600 ticks)
      pruneDeliveryHistory(world);
    }
  }
}

/**
 * Helper: get valid output directions for splitter
 */
function getValidSplitterOutputs(world: WorldState, building: BuildingState): Direction[] {
  const outputs: Direction[] = [];
  
  // Primary direction
  const { dx, dy } = directionDelta(building.direction);
  const primaryTargetX = building.x + dx;
  const primaryTargetY = building.y + dy;
  
  if (inBounds(world, primaryTargetX, primaryTargetY)) {
    const targetTile = world.tiles[primaryTargetY]![primaryTargetX]!;
    if (targetTile.buildingId && targetTile.buildingId !== building.id) {
      const targetBuilding = world.buildings[targetTile.buildingId];
      if (targetBuilding && canAcceptFromDirection(targetBuilding, building.direction)) {
        outputs.push(building.direction);
      }
    }
  }

  // Perpendicular directions (E/W if facing N/S, N/S if facing E/W)
  const perpDirs: Direction[] = building.direction === "N" || building.direction === "S" 
    ? ["E", "W"] 
    : ["N", "S"];

  for (const dir of perpDirs) {
    const { dx: pdx, dy: pdy } = directionDelta(dir);
    const targetX = building.x + pdx;
    const targetY = building.y + pdy;

    if (inBounds(world, targetX, targetY)) {
      const targetTile = world.tiles[targetY]![targetX]!;
      if (targetTile.buildingId && targetTile.buildingId !== building.id) {
        const targetBuilding = world.buildings[targetTile.buildingId];
        if (targetBuilding && canAcceptFromDirection(targetBuilding, dir)) {
          outputs.push(dir);
        }
      }
    }
  }

  return outputs;
}

/**
 * Helper: try to send item in a direction
 */
function trySendToDirection(world: WorldState, building: BuildingState, material: MaterialId, amount: number, dir: Direction): boolean {
  const { dx, dy } = directionDelta(dir);
  const targetX = building.x + dx;
  const targetY = building.y + dy;

  if (!inBounds(world, targetX, targetY)) return false;

  const targetTile = world.tiles[targetY]![targetX]!;
  if (!targetTile.buildingId) return false;

  const targetBuilding = world.buildings[targetTile.buildingId];
  if (!targetBuilding) return false;
  
  if (canAcceptItem(targetBuilding, material, dir)) {
    const transferred = transferItem(building.inputBuffer, targetBuilding, material, amount, world.tick, dir);
    return transferred > 0;
  }

  return false;
}

/**
 * Helper: prune delivery history entries older than MAX_DELIVERY_HISTORY_TICKS (10 minutes)
 */
function pruneDeliveryHistory(world: WorldState): void {
  const cutoff = world.tick - MAX_DELIVERY_HISTORY_TICKS;
  world.deliveryHistory = world.deliveryHistory.filter(entry => entry.tick >= cutoff);
}

/**
 * Step a single tick of the simulation
 */
export function stepTick(world: WorldState): void {
  world.tick++;
  const utilizationPreStep = captureUtilizationPreStep(world);

  // 0. Process coal generators and compute global power grid
  processCoalGenerators(world);

  // 1. Process miners
  processMiners(world);

  // 2. Process crafting buildings (smelters/assemblers)
  processCraftingBuildings(world);

  // 3. Push crafting outputs to adjacent buildings
  // (already done in processCraftingBuildings)

  // 4. Process splitters
  processSplitters(world);

  // 5. Process filter splitters
  processFilterSplitters(world);

  // 6. Process transport chain (belts + underground belts in unified downstream-first order)
  processTransportChain(world);

  // 7. Process hubs (accept deliveries)
  processHubs(world);

  // 8. Process recyclers
  processRecyclers(world);

  // 9. Update reliability and overload
  updateReliabilityAndOverload(world);

  // 10. Process 3x3 sensors and record sensor events
  processSensors(world);

  // 11. Process quests (check for completion/expiry and generate new ones)
  processQuests(world);

  // 12. Update SPM stats
  updateSpmStats(world);

  // 13. Auto-advance completed tutorial steps when tutorialPhase > 0
  if ((world.tutorialPhase ?? 0) > 0) {
    const phase = world.tutorialPhase as TutorialPhase;
    const completedSet = new Set(world.completedTutorialSteps || []);
    for (const step of getTutorialStepsForPhase(phase)) {
      if (!completedSet.has(step.id) && step.check(world)) {
        completeTutorialStep(world, step.id);
      }
    }
  }

  // 14. Record 600-tick rolling utilization window & sync AP regeneration
  recordUtilizationTick(world, utilizationPreStep);
  syncAgentAp(world);
}

/**
 * Step multiple ticks of the simulation
 */
export function stepTicks(world: WorldState, count: number): void {
  for (let i = 0; i < count; i++) {
    stepTick(world);
  }
}
