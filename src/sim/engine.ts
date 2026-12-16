// Simulation engine for fixed-tick processing
// Pure TypeScript - ZERO imports or references to Phaser, window, document

import type { WorldState, BuildingState, Tile, Direction, MaterialId, RecipeId } from "./types";
import { RECIPE_CATALOG, MINING_INTERVAL, BELT_MOVE_INTERVAL, MAX_OUTPUT_BUFFER } from "./catalog";
import { directionDelta, oppositeDirection, inBounds, nextRandom } from "./world";
import { processFilterSplitters, processRecyclers, processUndergroundBelts, updateReliabilityAndOverload } from "./reliability";
import { awardResearchPoints, getCurrentTutorialStep, completeTutorialStep, getTutorialStepsForPhase, type TutorialPhase } from "./progression";
import { updateQuestProgress, processQuests } from "./quests";
import { updateSpmStats } from "./stats";
import { TICKS_PER_MINUTE } from "./constants";
import { canAcceptItem, canAcceptBeltItem, addItemToBuilding, addToBuffer, countBufferItems, transferItem } from "./buffers";

const MAX_DELIVERY_HISTORY_TICKS = TICKS_PER_MINUTE * 10;

/**
 * Process miners on tiles with deposits
 */
function processMiners(world: WorldState): void {
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "miner") continue;

    const tile = world.tiles[building.y]![building.x]!;

    // Drain accumulated output buffer to the forward building every tick,
    // even when faulted (consistent with processCraftingBuildings and processRecyclers)
    const { dx, dy } = directionDelta(building.direction);
    const targetX = building.x + dx;
    const targetY = building.y + dy;

    if (inBounds(world, targetX, targetY)) {
      const targetTile = world.tiles[targetY]![targetX]!;
      if (targetTile.buildingId) {
        const targetBuilding = world.buildings[targetTile.buildingId];
        if (targetBuilding) {
          for (const [material, amount] of Object.entries(building.outputBuffer)) {
            if ((amount || 0) <= 0) continue;
            const matKey = material as MaterialId;
            if (canAcceptItem(targetBuilding, matKey, building.direction)) {
              transferItem(building.outputBuffer, targetBuilding, matKey, amount!, world.tick, building.direction);
            }
          }
        }
      }
    }

    if (building.faulted) continue; // Skip faulted buildings

    if (!tile.deposit || tile.deposit.remaining <= 0) {
      if (countBufferItems(building.outputBuffer) < MAX_OUTPUT_BUFFER) {
        building.idleTicks++;
      }
      continue;
    }

    // Skip new mining while the output buffer is at capacity:
    // do not advance craftProgress, consume the deposit, or add to the buffer
    if (countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) continue;

    // Mine at fixed interval using craftProgress as a counter
    building.idleTicks = 0;
    building.craftProgress++;
    if (building.craftProgress < MINING_INTERVAL) continue;
    building.craftProgress = 0;

    const material = tile.deposit.material;
    tile.deposit.remaining--;

    // Try to push to output buffer or adjacent building
    if (inBounds(world, targetX, targetY)) {
      const targetTile = world.tiles[targetY]![targetX]!;
      if (targetTile.buildingId) {
        const targetBuilding = world.buildings[targetTile.buildingId];
        // Check if target can accept items (belt, splitter, smelter, assembler, hub)
        if (targetBuilding && canAcceptItem(targetBuilding, material, building.direction)) {
          addItemToBuilding(targetBuilding, material, world.tick);
        } else {
          // Add to output buffer
          addToBuffer(building.outputBuffer, material, 1);
        }
      } else {
        // Empty space - add to output buffer
        addToBuffer(building.outputBuffer, material, 1);
      }
    } else {
      addToBuffer(building.outputBuffer, material, 1);
    }
  }
}

/**
 * Process smelters and assemblers
 */
function processCraftingBuildings(world: WorldState): void {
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

    // Advance craft progress
    building.idleTicks = 0;
    building.craftProgress++;

    // Check if craft is complete
    if (building.craftProgress >= recipe.craftTicks) {
      // Consume inputs
      for (const [mat, amount] of Object.entries(inputs)) {
        const matKey = mat as MaterialId;
        building.inputBuffer[matKey] = Math.max(0, (building.inputBuffer[matKey] || 0) - amount!);
      }

      // Add outputs to output buffer
      for (const [mat, amount] of Object.entries(recipe.outputs)) {
        const matKey = mat as MaterialId;
        addToBuffer(building.outputBuffer, matKey, amount!);
      }

      // Emit slag probabilistically if recipe has slagChance (never exceed MAX_OUTPUT_BUFFER)
      if (recipe.slagChance !== undefined && recipe.slagChance > 0) {
        const { value, nextState } = nextRandom(world.rngState);
        world.rngState = nextState;
        if (value < recipe.slagChance && countBufferItems(building.outputBuffer) < MAX_OUTPUT_BUFFER) {
          addToBuffer(building.outputBuffer, "slag", 1);
        }
      }

      building.craftProgress = 0;
    }
  }

  // Push output buffer items to adjacent buildings
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "smelter" && building.type !== "assembler") continue;

    const { dx, dy } = directionDelta(building.direction);
    const targetX = building.x + dx;
    const targetY = building.y + dy;

    if (!inBounds(world, targetX, targetY)) continue;

    const targetTile = world.tiles[targetY]![targetX]!;
    if (!targetTile.buildingId) continue;

    const targetBuilding = world.buildings[targetTile.buildingId];
    if (!targetBuilding) continue;

    // Try to push each item in output buffer
    for (const [material, amount] of Object.entries(building.outputBuffer)) {
      if ((amount || 0) <= 0) continue;
      const matKey = material as MaterialId;

      if (canAcceptItem(targetBuilding, matKey, building.direction)) {
        transferItem(building.outputBuffer, targetBuilding, matKey, amount!, world.tick, building.direction);
      }
    }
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

/**
 * Process belts - move items forward
 */
function processBelts(world: WorldState): void {
  for (const building of Object.values(world.buildings)) {
    if (building.type !== "belt") continue;

    // Only process once per tick per belt
    if (building.blockedTicks === undefined) building.blockedTicks = 0;

    // Try to move first belt item
    if (building.beltItems.length === 0) continue;

    const item = building.beltItems[0]!;
    
    // Enforce BELT_MOVE_INTERVAL: skip moving while world.tick - item.movedAtTick < BELT_MOVE_INTERVAL
    if (world.tick - item.movedAtTick < BELT_MOVE_INTERVAL) continue;

    const { dx, dy } = directionDelta(building.direction);
    const targetX = building.x + dx;
    const targetY = building.y + dy;

    if (!inBounds(world, targetX, targetY)) continue;

    const targetTile = world.tiles[targetY]![targetX]!;
    if (!targetTile.buildingId) continue;

    const targetBuilding = world.buildings[targetTile.buildingId];
    if (!targetBuilding) continue;

    // Check if target can accept the item
    if (canAcceptBeltItem(targetBuilding, item.material, building.direction)) {
      // Move item to target
      item.movedAtTick = world.tick;
      
      // If target is also a belt, transfer item to it
      if (targetBuilding.type === "belt") {
        // Add to target belt's items and remove from source
        targetBuilding.beltItems.push({ material: item.material, movedAtTick: world.tick });
        building.beltItems.shift();
      } else {
        // Transfer to target building's input buffer or belt items
        addItemToBuilding(targetBuilding, item.material, world.tick);
        building.beltItems.shift();
      }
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
      if (targetBuilding && !(targetBuilding.type !== "hub" && targetBuilding.direction === oppositeDirection(building.direction))) {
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
        if (targetBuilding && !(targetBuilding.type !== "hub" && targetBuilding.direction === oppositeDirection(dir))) {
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

  // 6. Process belts
  processBelts(world);

  // 7. Process hubs (accept deliveries)
  processHubs(world);

  // 8. Process recyclers
  processRecyclers(world);

  // 9. Process underground belts
  processUndergroundBelts(world);

  // 10. Update reliability and overload
  updateReliabilityAndOverload(world);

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
}

/**
 * Step multiple ticks of the simulation
 */
export function stepTicks(world: WorldState, count: number): void {
  for (let i = 0; i < count; i++) {
    stepTick(world);
  }
}
