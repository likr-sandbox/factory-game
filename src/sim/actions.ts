// Symmetric action engine for manual UI and WebMCP
// Pure headless TypeScript - ZERO imports of Phaser, window, document

import type { WorldState, Tile, BuildingState, BuildingType, ActionResult, ActionError, Direction, MaterialId, RecipeId, UndergroundMode, AnyTechId, EndlessResearchState, RepairAllChanges, UpgradeLevel } from "./types";
import type { PlaceBuildingInput, PlaceBeltLineInput, RemoveAreaInput, SetRecipeInput, RotateBuildingInput, UpgradeBuildingInput, BatchActionsInput, BatchActionItem } from "./types";
import { BUILDING_CATALOG, MATERIAL_CATALOG, RECIPE_CATALOG, TECH_CATALOG, getBeltCapacity, getUndergroundRange, getRepairCost, getDismantleDeduction } from "./catalog";
import { inBounds, getTile, isHubTile, directionDelta } from "./world";
import { canAcceptFromDirection } from "./buffers";
import { isBuildingUnlocked, isRecipeUnlocked, unlockTech, getMissingPrerequisites, getMissingDeliveries, isEndlessTechId, getEndlessResearchLevel, type TechId } from "./progression";
import {
  getBuildingFootprint,
  getFootprintTiles,
  getRequiredTechForVariant,
  isValidVariantForType,
  isVariantTechUnlocked,
  normalizeVariantId,
  supportsOutputSplit,
} from "./variants";
import {
  MAX_UPGRADE_LEVEL,
  getBuildingUpgradeLevel,
  getTotalBuildingCost,
  getUpgradeCostBetween,
  isBuildingUpgradeable,
  isValidUpgradeLevel,
  normalizeUpgradeLevel,
  rescaleRecycleExtractCounterOnUpgrade,
} from "./upgrades";

function hasOwn<T extends object>(obj: T, key: unknown): key is keyof T {
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(obj, key);
}

function isValidDirection(dir: unknown): dir is Direction {
  return dir === "N" || dir === "E" || dir === "S" || dir === "W";
}

function rotateClockwise(dir: Direction): Direction {
  switch (dir) {
    case "N": return "E";
    case "E": return "S";
    case "S": return "W";
    case "W": return "N";
  }
}

// ============================================================================
// inferUndergroundMode
// ============================================================================

export function inferUndergroundMode(
  world: WorldState,
  x: number,
  y: number,
  direction: Direction,
  variantId?: string
): UndergroundMode {
  const { dx, dy } = directionDelta(direction);
  const targetVariant = normalizeVariantId(variantId);
  const maxVariantRange = getUndergroundRange({
    type: "underground_belt",
    variantId: targetVariant,
    upgradeLevel: MAX_UPGRADE_LEVEL,
  });

  for (let step = 1; step <= maxVariantRange; step++) {
    const px = x - dx * step;
    const py = y - dy * step;
    if (!inBounds(world, px, py)) break;

    const tile = getTile(world, px, py);
    if (!tile?.buildingId) continue;

    const b = world.buildings[tile.buildingId];
    if (
      !b ||
      b.type !== "underground_belt" ||
      b.direction !== direction ||
      normalizeVariantId(b.variantId) !== targetVariant
    ) {
      continue;
    }

    if (b.undergroundMode === "out") {
      return "in";
    }

    const bRange = getUndergroundRange(b);
    if (step > bRange) {
      return "in";
    }

    let firstForward: BuildingState | undefined;
    for (let k = 1; k <= bRange; k++) {
      const fx = b.x + dx * k;
      const fy = b.y + dy * k;
      if (!inBounds(world, fx, fy)) break;

      const fTile = getTile(world, fx, fy);
      if (!fTile?.buildingId) continue;

      const f = world.buildings[fTile.buildingId];
      if (
        f &&
        f.type === "underground_belt" &&
        f.direction === direction &&
        normalizeVariantId(f.variantId) === targetVariant &&
        (f.x !== x || f.y !== y)
      ) {
        firstForward = f;
        break;
      }
    }

    if (firstForward && firstForward.undergroundMode === "out") {
      return "in";
    }
    return "out";
  }

  return "in";
}

export function resolveBuildingAt(
  world: WorldState,
  x: number,
  y: number
): BuildingState | undefined {
  if (!inBounds(world, x, y)) return undefined;
  const tile = getTile(world, x, y);
  if (!tile?.buildingId) return undefined;
  return world.buildings[tile.buildingId];
}

// ============================================================================
// placeBuilding
// ============================================================================

export function placeBuilding(
  world: WorldState,
  input: PlaceBuildingInput
): ActionResult {
  const { x, y, type, direction, variantId, upgradeLevel, recipeId, filterMaterial, undergroundMode, outputSplit } = input;
  if (input.replace !== undefined && typeof input.replace !== "boolean") {
    return { success: false, error: { code: "INVALID_INPUT", message: `replace must be a boolean`, details: { replace: input.replace } } };
  }
  const replace = input.replace ?? true;

  // Validate coordinates are integers
  if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `x and y must be integers`, details: { x, y } } };
  }

  // Validate direction
  if (!isValidDirection(direction)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Invalid direction: ${String(direction)}`, details: { direction } } };
  }

  // Reject duplicate hub placement explicitly
  if (type === "hub") {
    return { success: false, error: { code: "HUB_PROTECTED", message: "Cannot place additional hub buildings", details: { x, y, type } } };
  }

  // Validate building type exists in catalog
  if (!hasOwn(BUILDING_CATALOG, type)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Unknown building type: ${type}`, details: { x, y, type } } };
  }

  // Validate variantId against building type
  if (variantId !== undefined && (typeof variantId !== "string" || !isValidVariantForType(type, variantId))) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Unknown or incompatible variantId "${String(variantId)}" for ${type}`, details: { x, y, type, variantId } } };
  }
  const normalizedVariant = normalizeVariantId(variantId);

  // Validate upgradeLevel if provided
  if (upgradeLevel !== undefined) {
    if (!isValidUpgradeLevel(upgradeLevel)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Invalid upgradeLevel: ${String(upgradeLevel)}`, details: { x, y, upgradeLevel } } };
    }
    if (upgradeLevel > 1 && !isBuildingUpgradeable(type)) {
      return { success: false, error: { code: "INCOMPATIBLE_BUILDING", message: `Building ${type} cannot be upgraded`, details: { x, y, type, upgradeLevel } } };
    }
  }
  const targetUpgradeLevel = normalizeUpgradeLevel(upgradeLevel);

  // Validate outputSplit if provided
  if (outputSplit !== undefined) {
    if (outputSplit !== "balanced" && outputSplit !== "slag_right") {
      return { success: false, error: { code: "INVALID_INPUT", message: `Invalid outputSplit: ${String(outputSplit)}`, details: { x, y, outputSplit } } };
    }
    if (!supportsOutputSplit({ type, variantId: normalizedVariant })) {
      return { success: false, error: { code: "INCOMPATIBLE_BUILDING", message: `Building ${type}:${normalizedVariant} does not support outputSplit`, details: { x, y, type, variantId: normalizedVariant } } };
    }
  }

  const newFootprint = getBuildingFootprint(type, normalizedVariant);
  const footprintCoords = getFootprintTiles(x, y, type, normalizedVariant);

  // Check bounds across full footprint
  for (const fc of footprintCoords) {
    if (!inBounds(world, fc.x, fc.y)) {
      return { success: false, error: { code: "OUT_OF_BOUNDS", message: `Position (${fc.x},${fc.y}) is out of bounds`, details: { x: fc.x, y: fc.y } } };
    }
  }

  // Check terrain (no water/rock) across full footprint
  for (const fc of footprintCoords) {
    const t = getTile(world, fc.x, fc.y)!;
    if (t.terrain === "water" || t.terrain === "rock") {
      return { success: false, error: { code: "INVALID_TERRAIN", message: `Cannot place on ${t.terrain}`, details: { x: fc.x, y: fc.y, terrain: t.terrain } } };
    }
  }

  // Check occupancy across full footprint BEFORE hub tile check so hub (31,31) returns OCCUPIED
  const intersecting = new Map<string, BuildingState>();
  let hasDanglingOccupancy = false;
  let danglingTile: Tile | undefined;
  let touchesHubTile = false;

  for (const fc of footprintCoords) {
    const ft = getTile(world, fc.x, fc.y)!;
    if (isHubTile(world, fc.x, fc.y)) {
      touchesHubTile = true;
    }
    if (ft.buildingId !== null) {
      const b = world.buildings[ft.buildingId];
      if (!b) {
        hasDanglingOccupancy = true;
        danglingTile = ft;
      } else {
        intersecting.set(b.id, b);
      }
    }
  }

  let existing: BuildingState | undefined;
  if (hasDanglingOccupancy && danglingTile) {
    return { success: false, error: { code: "OCCUPIED", message: `Tile (${danglingTile.x},${danglingTile.y}) already has building ${danglingTile.buildingId}`, details: { x: danglingTile.x, y: danglingTile.y, buildingId: danglingTile.buildingId } } };
  }

  if (intersecting.size > 0) {
    const firstExisting = intersecting.values().next().value!;
    if (intersecting.size === 1 && (firstExisting.type === "hub" || touchesHubTile)) {
      return { success: false, error: { code: "OCCUPIED", message: `Tile (${x},${y}) already has building ${firstExisting.id}`, details: { x, y, buildingId: firstExisting.id } } };
    }
    if (!replace) {
      return { success: false, error: { code: "OCCUPIED", message: `Tile (${x},${y}) already has building ${firstExisting.id}`, details: { x, y, buildingId: firstExisting.id } } };
    }
    if (intersecting.size > 1) {
      return {
        success: false,
        error: {
          code: "SIZE_MISMATCH_ON_REPLACE",
          message: `Cannot replace multiple existing buildings with ${type}:${normalizedVariant}`,
          details: { x, y, intersectingIds: Array.from(intersecting.keys()) },
        },
      };
    }

    existing = firstExisting;
    const existingFootprint = getBuildingFootprint(existing.type, existing.variantId);
    if (
      existingFootprint.width !== newFootprint.width ||
      existingFootprint.height !== newFootprint.height ||
      existing.x !== x ||
      existing.y !== y
    ) {
      return {
        success: false,
        error: {
          code: "SIZE_MISMATCH_ON_REPLACE",
          message: `Replacement size/origin mismatch at (${x},${y})`,
          details: {
            x,
            y,
            existingOrigin: { x: existing.x, y: existing.y },
            existingFootprint,
            newFootprint,
          },
        },
      };
    }

    const isSameType = existing.type === type;
    const isBeltToOther = existing.type === "belt" && type !== "belt" && newFootprint.width === 1 && newFootprint.height === 1;
    const isBidirectionalPair =
      (existing.type === "splitter" && type === "filter_splitter") ||
      (existing.type === "filter_splitter" && type === "splitter") ||
      (existing.type === "underground_belt" && type === "belt") ||
      (existing.type === "belt" && type === "underground_belt");

    if (!isSameType && !isBeltToOther && !isBidirectionalPair) {
      return { success: false, error: { code: "OCCUPIED", message: `Tile (${x},${y}) already has building ${existing.id}`, details: { x, y, buildingId: existing.id } } };
    }
  } else if (touchesHubTile) {
    return { success: false, error: { code: "HUB_PROTECTED", message: `Cannot place on hub tile`, details: { x, y } } };
  }

  // Check if building type is unlocked (AND gate: base building tech then variant tech)
  if (!isBuildingUnlocked(world, type)) {
    return { success: false, error: { code: "TECH_LOCKED", message: `Building type ${type} is not unlocked`, details: { x, y, type } } };
  }
  if (!isVariantTechUnlocked(world, type, normalizedVariant)) {
    const requiredTech = getRequiredTechForVariant(type, normalizedVariant);
    return {
      success: false,
      error: {
        code: "VARIANT_LOCKED",
        message: `Variant "${type}:${normalizedVariant}" requires technology "${requiredTech}"`,
        details: { type, variantId: normalizedVariant, requiredTech },
      },
    };
  }

  // Miner must cover at least 1 deposit with remaining > 0
  if (type === "miner") {
    const hasDeposit = footprintCoords.some((fc) => {
      const ft = getTile(world, fc.x, fc.y);
      return Boolean(ft?.deposit && ft.deposit.remaining > 0);
    });
    if (!hasDeposit) {
      return { success: false, error: { code: "NO_DEPOSIT", message: `Miner requires a deposit with remaining > 0`, details: { x, y } } };
    }
  }

  // Smelter/assembler require valid recipeId
  if ((type === "smelter" || type === "assembler") && !recipeId) {
    return { success: false, error: { code: "MISSING_RECIPE", message: `${type} requires a recipeId`, details: { x, y, type } } };
  }

  // Validate recipeId exists and belongs to correct building type
  if (recipeId !== undefined) {
    const recipe = hasOwn(RECIPE_CATALOG, recipeId) ? RECIPE_CATALOG[recipeId] : undefined;
    if (!recipe) {
      return { success: false, error: { code: "INVALID_RECIPE", message: `Unknown recipe ID: ${recipeId}`, details: { x, y, recipeId } } };
    }
    if (recipe.building !== type) {
      return { success: false, error: { code: "INVALID_RECIPE", message: `Recipe ${recipeId} is for ${recipe.building}, not ${type}`, details: { x, y, recipeId, type } } };
    }
  }

  // Validate filterMaterial if provided
  if (filterMaterial !== undefined) {
    if (!hasOwn(MATERIAL_CATALOG, filterMaterial)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Unknown material: ${filterMaterial}`, details: { x, y, filterMaterial } } };
    }
  }

  // Check if recipe is unlocked (for smelter/assembler)
  if (recipeId && !isRecipeUnlocked(world, recipeId)) {
    return { success: false, error: { code: "TECH_LOCKED", message: `Recipe ${recipeId} is not unlocked`, details: { x, y, recipeId } } };
  }

  let resolvedUndergroundMode: UndergroundMode | undefined;
  if (type === "underground_belt") {
    if (undergroundMode !== undefined && undergroundMode !== "in" && undergroundMode !== "out") {
      return { success: false, error: { code: "INVALID_INPUT", message: `Invalid undergroundMode: ${undergroundMode}`, details: { x, y, undergroundMode } } };
    }
    if (existing && existing.type === "underground_belt") {
      resolvedUndergroundMode = undergroundMode ?? existing.undergroundMode ?? "in";
    } else {
      resolvedUndergroundMode = undergroundMode ?? inferUndergroundMode(world, x, y, direction, normalizedVariant);
    }
  }

  // Transit safety checks for underground_belt replacement or mode flip
  const existingVariant = existing ? normalizeVariantId(existing.variantId) : undefined;
  if (existing && existing.type === "underground_belt") {
    const transitCount = existing.undergroundTransit?.length ?? 0;
    if ((type !== "underground_belt" || existingVariant !== normalizedVariant) && transitCount > 0) {
      return {
        success: false,
        error: {
          code: "INVALID_STATE",
          message: "Cannot replace underground_belt while items are in transit",
          details: { x, y, transitCount },
        },
      };
    }
    if (
      type === "underground_belt" &&
      (existing.undergroundMode ?? "in") === "in" &&
      resolvedUndergroundMode === "out" &&
      transitCount > 0
    ) {
      return {
        success: false,
        error: {
          code: "INVALID_STATE",
          message: "Cannot switch underground_belt to 'out' while items are in transit",
          details: { x, y, transitCount },
        },
      };
    }
  }

  // Rule 3: Same-type & same-variant 0-cost in-place update, incremental upgrade, or no-op
  if (existing && existing.type === type && existingVariant === normalizedVariant) {
    const currentLevel = getBuildingUpgradeLevel(existing);
    if (upgradeLevel !== undefined && upgradeLevel < currentLevel) {
      return {
        success: false,
        error: {
          code: "INVALID_STATE",
          message: `Cannot downgrade ${type} from Lv.${currentLevel} to Lv.${upgradeLevel}`,
          details: { x, y, currentLevel, targetLevel: upgradeLevel },
        },
      };
    }

    const willUpgrade = upgradeLevel !== undefined && upgradeLevel > currentLevel;
    let upgradeCostToSpend: Partial<Record<MaterialId, number>> | null = null;
    if (willUpgrade) {
      if (existing.faulted) {
        return {
          success: false,
          error: {
            code: "INVALID_STATE",
            message: `Cannot upgrade faulted ${type}; repair first`,
            details: { x, y, type },
          },
        };
      }
      const incCost = getUpgradeCostBetween(type, normalizedVariant, currentLevel, upgradeLevel);
      const reqUpg: Partial<Record<MaterialId, number>> = {};
      const missUpg: Partial<Record<MaterialId, number>> = {};
      for (const [mat, amt] of Object.entries(incCost)) {
        if (amt === undefined || amt <= 0) continue;
        const matId = mat as MaterialId;
        reqUpg[matId] = amt;
        const avail = world.stockpile?.[matId] ?? 0;
        if (avail < amt) {
          missUpg[matId] = amt - avail;
        }
      }
      if (Object.keys(missUpg).length > 0) {
        return {
          success: false,
          error: {
            code: "INSUFFICIENT_RESOURCES",
            message: `Insufficient resources to upgrade ${type} to Lv.${upgradeLevel}`,
            details: { type, variantId: normalizedVariant, fromLevel: currentLevel, toLevel: upgradeLevel, required: reqUpg, missing: missUpg },
          },
        };
      }
      upgradeCostToSpend = incCost;
    }

    const sameDir = existing.direction === direction;
    const sameRecipe = type !== "smelter" && type !== "assembler" ? true : existing.recipeId === recipeId;
    const sameFilter = type !== "filter_splitter" ? true : existing.filterMaterial === filterMaterial;
    const sameUg = type !== "underground_belt" ? true : (existing.undergroundMode ?? "in") === resolvedUndergroundMode;
    const sameSplit = outputSplit === undefined ? true : (existing.outputSplit ?? "balanced") === outputSplit;

    if (!willUpgrade && sameDir && sameRecipe && sameFilter && sameUg && sameSplit) {
      return {
        success: true,
        worldTick: world.tick,
        buildingId: existing.id,
        changes: { unchanged: true },
      };
    }

    if (willUpgrade && upgradeCostToSpend) {
      world.stockpile ??= {};
      for (const [mat, amt] of Object.entries(upgradeCostToSpend)) {
        if (amt === undefined || amt <= 0) continue;
        const matId = mat as MaterialId;
        world.stockpile[matId] = (world.stockpile[matId] ?? 0) - amt;
      }
      existing.upgradeLevel = upgradeLevel;
      rescaleRecycleExtractCounterOnUpgrade(existing, currentLevel, upgradeLevel);
    }

    existing.direction = direction;

    if ((type === "smelter" || type === "assembler") && recipeId !== undefined && existing.recipeId !== recipeId) {
      existing.craftProgress = 0;
      const newInputs = RECIPE_CATALOG[recipeId].inputs;
      for (const matKey of Object.keys(existing.inputBuffer)) {
        if (!hasOwn(newInputs, matKey)) {
          delete existing.inputBuffer[matKey as MaterialId];
        }
      }
      existing.recipeId = recipeId;
    }

    if (type === "filter_splitter") {
      existing.filterMaterial = filterMaterial;
    }

    if (type === "underground_belt") {
      existing.undergroundMode = resolvedUndergroundMode;
      if (resolvedUndergroundMode === "in" && !existing.undergroundTransit) {
        existing.undergroundTransit = [];
      }
    }

    if (outputSplit !== undefined && supportsOutputSplit(existing)) {
      existing.outputSplit = outputSplit;
    }

    return {
      success: true,
      worldTick: world.tick,
      buildingId: existing.id,
      changes: {
        updatedInPlace: true,
        buildingId: existing.id,
        ...(willUpgrade
          ? {
              upgraded: true,
              fromLevel: currentLevel,
              toLevel: upgradeLevel,
              costSpent: upgradeCostToSpend ?? {},
            }
          : {}),
      },
    };
  }

  // Validate stockpile net costs before mutating any world state (Rules 1 & 2, or empty tile)
  const refund = existing ? getTotalBuildingCost(existing.type, existing.variantId, existing.upgradeLevel) : {};
  const repairDeduction = existing ? getDismantleDeduction(existing) : {};
  const newCost = getTotalBuildingCost(type, normalizedVariant, targetUpgradeLevel);
  const allMats = new Set<MaterialId>([
    ...(Object.keys(refund) as MaterialId[]),
    ...(Object.keys(newCost) as MaterialId[]),
  ]);
  const required: Partial<Record<MaterialId, number>> = {};
  const missing: Partial<Record<MaterialId, number>> = {};
  const netDeltas: Partial<Record<MaterialId, number>> = {};

  for (const matId of allMats) {
    const newAmt = newCost[matId] ?? 0;
    const refundAmt = Math.max(0, (refund[matId] ?? 0) - (repairDeduction[matId] ?? 0));
    const netDelta = newAmt - refundAmt;
    netDeltas[matId] = netDelta;
    if (netDelta > 0) {
      required[matId] = netDelta;
      const available = world.stockpile?.[matId] ?? 0;
      if (available < netDelta) {
        missing[matId] = netDelta - available;
      }
    }
  }

  if (Object.keys(missing).length > 0) {
    return {
      success: false,
      error: {
        code: "INSUFFICIENT_RESOURCES",
        message: `Insufficient resources to place ${type}`,
        details: { type, variantId: normalizedVariant, required, missing },
      },
    };
  }

  // Atomically settle net construction cost on stockpile
  world.stockpile ??= {};
  for (const [mat, netDelta] of Object.entries(netDeltas)) {
    if (netDelta === undefined || netDelta === 0) continue;
    const matId = mat as MaterialId;
    world.stockpile[matId] = (world.stockpile[matId] ?? 0) - netDelta;
  }

  // Dispose replaced building entity cleanly across all footprint tiles
  if (existing) {
    for (const oldFc of getFootprintTiles(existing.x, existing.y, existing.type, existing.variantId)) {
      const oldTile = getTile(world, oldFc.x, oldFc.y);
      if (oldTile && oldTile.buildingId === existing.id) {
        oldTile.buildingId = null;
      }
    }
    delete world.buildings[existing.id];
  }

  // Create building state
  const buildingId = `b${world.nextBuildingId++}`;
  const building: BuildingState = {
    id: buildingId,
    type,
    variantId: normalizedVariant,
    ...(targetUpgradeLevel > 1 ? { upgradeLevel: targetUpgradeLevel } : {}),
    x,
    y,
    direction,
    recipeId,
    filterMaterial,
    ...(outputSplit !== undefined ? { outputSplit } : {}),
    inputBuffer: {},
    outputBuffer: {},
    beltItems: [],
    craftProgress: 0,
    roundRobinIndex: 0,
    faulted: false,
    load: 0,
    idleTicks: 0,
    blockedTicks: 0,
  };

  if (type === "underground_belt") {
    building.undergroundMode = resolvedUndergroundMode;
    building.undergroundTransit = [];
  }

  if (type === "coal_generator") {
    building.fuelTicksRemaining = 0;
  }

  world.buildings[buildingId] = building;
  for (const fc of footprintCoords) {
    getTile(world, fc.x, fc.y)!.buildingId = buildingId;
  }

  if (existing) {
    return {
      success: true,
      worldTick: world.tick,
      buildingId,
      changes: { replacedBuildingId: existing.id, replacedType: existing.type },
    };
  }

  return { success: true, worldTick: world.tick, buildingId };
}

// ============================================================================
// placeBeltLine
// ============================================================================

const TERMINAL_CONSUMER_PRIORITY: Partial<Record<BuildingType, number>> = {
  hub: 1,
  smelter: 2,
  assembler: 2,
  recycler: 2,
  coal_generator: 3,
  splitter: 4,
  filter_splitter: 4,
  underground_belt: 4,
};

export function resolveTerminalBeltDirection(
  world: WorldState,
  lastX: number,
  lastY: number,
  prevX: number,
  prevY: number,
  defaultDirection: Direction
): Direction {
  const { dx: fdx, dy: fdy } = directionDelta(defaultDirection);
  const aheadX = lastX + fdx;
  const aheadY = lastY + fdy;
  if (inBounds(world, aheadX, aheadY)) {
    const aheadTile = getTile(world, aheadX, aheadY);
    if (aheadTile?.buildingId && world.buildings[aheadTile.buildingId]) {
      return defaultDirection;
    }
  }

  let bestDir: Direction | null = null;
  let bestPriority = Infinity;

  for (const dir of ["N", "E", "S", "W"] as const) {
    const { dx, dy } = directionDelta(dir);
    const nx = lastX + dx;
    const ny = lastY + dy;
    if (nx === prevX && ny === prevY) continue;
    if (!inBounds(world, nx, ny)) continue;

    const tile = getTile(world, nx, ny);
    if (!tile?.buildingId) continue;

    const neighbor = world.buildings[tile.buildingId];
    if (!neighbor) continue;

    const priority = TERMINAL_CONSUMER_PRIORITY[neighbor.type];
    if (priority === undefined) continue;

    if (!canAcceptFromDirection(neighbor, dir)) continue;

    if (priority < bestPriority) {
      bestPriority = priority;
      bestDir = dir;
    }
  }

  return bestDir ?? defaultDirection;
}

export function placeBeltLine(
  world: WorldState,
  input: PlaceBeltLineInput
): ActionResult {
  const { startX, startY, endX, endY, cornerFirst = "x", direction: inputDirection, variantId, upgradeLevel } = input;

  // Validate all coordinates are integers to prevent infinite loops
  if (typeof startX !== "number" || typeof startY !== "number" || typeof endX !== "number" || typeof endY !== "number" ||
      !Number.isInteger(startX) || !Number.isInteger(startY) || !Number.isInteger(endX) || !Number.isInteger(endY)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `startX, startY, endX, endY must be integers`, details: { startX, startY, endX, endY } } };
  }

  if (inputDirection !== undefined && !isValidDirection(inputDirection)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Invalid direction: ${inputDirection}`, details: { direction: inputDirection } } };
  }

  if (variantId !== undefined && (typeof variantId !== "string" || !isValidVariantForType("belt", variantId))) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Invalid belt variantId: ${String(variantId)}`, details: { variantId } } };
  }
  const normalizedVariant = normalizeVariantId(variantId);

  if (upgradeLevel !== undefined && !isValidUpgradeLevel(upgradeLevel)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Invalid upgradeLevel: ${String(upgradeLevel)}`, details: { upgradeLevel } } };
  }
  const targetUpgradeLevel = normalizeUpgradeLevel(upgradeLevel);

  // Compute L-shaped path using Manhattan distance
  const path: { x: number; y: number }[] = [];
  
  let curX = startX;
  let curY = startY;

  // First segment: go along cornerFirst axis to reach target's coordinate
  if (cornerFirst === "x") {
    // Go X first, then Y
    while (curX !== endX) {
      path.push({ x: curX, y: curY });
      curX += curX < endX ? 1 : -1;
    }
    while (curY !== endY) {
      path.push({ x: curX, y: curY });
      curY += curY < endY ? 1 : -1;
    }
  } else {
    // Go Y first, then X
    while (curY !== endY) {
      path.push({ x: curX, y: curY });
      curY += curY < endY ? 1 : -1;
    }
    while (curX !== endX) {
      path.push({ x: curX, y: curY });
      curX += curX < endX ? 1 : -1;
    }
  }
  // Add final tile
  path.push({ x: endX, y: endY });

  // Validate all tiles in path first (before any world mutations)
  const targetBeltCost = getTotalBuildingCost("belt", normalizedVariant, targetUpgradeLevel);
  const netDeltas: Partial<Record<MaterialId, number>> = {};

  for (let i = 0; i < path.length; i++) {
    const { x, y } = path[i]!;

    // Check bounds
    if (!inBounds(world, x, y)) {
      return { success: false, error: { code: "OUT_OF_BOUNDS", message: `Path tile (${x},${y}) is out of bounds`, details: { x, y } } };
    }

    const tile = getTile(world, x, y)!;

    // Check terrain
    if (tile.terrain === "water" || tile.terrain === "rock") {
      return { success: false, error: { code: "INVALID_TERRAIN", message: `Path tile (${x},${y}) has invalid terrain ${tile.terrain}`, details: { x, y, terrain: tile.terrain } } };
    }

    // Check if occupied by existing building
    if (tile.buildingId !== null) {
      const existing = world.buildings[tile.buildingId];
      if (existing?.type === "belt" && !isHubTile(world, x, y)) {
        const existingVar = normalizeVariantId(existing.variantId);
        const existingLvl = getBuildingUpgradeLevel(existing);
        const variantChanging = variantId !== undefined && existingVar !== normalizedVariant;
        if (!variantChanging && upgradeLevel !== undefined && upgradeLevel < existingLvl) {
          return {
            success: false,
            error: {
              code: "INVALID_STATE",
              message: `Cannot downgrade belt at (${x},${y}) from Lv.${existingLvl} to Lv.${upgradeLevel}`,
              details: { x, y, currentLevel: existingLvl, targetLevel: upgradeLevel },
            },
          };
        }
        if (variantChanging) {
          const targetCap = getBeltCapacity({
            type: "belt",
            variantId: normalizedVariant,
            upgradeLevel: targetUpgradeLevel,
          });
          if (existing.beltItems.length > targetCap) {
            return {
              success: false,
              error: {
                code: "INVALID_STATE",
                message: `Cannot switch belt variant at (${x},${y}) while ${existing.beltItems.length} items exceed target capacity ${targetCap}`,
                details: { x, y, itemCount: existing.beltItems.length, targetCapacity: targetCap },
              },
            };
          }
        }
        if (variantChanging || (upgradeLevel !== undefined && upgradeLevel > existingLvl)) {
          const oldCost = getTotalBuildingCost("belt", existingVar, existingLvl);
          const nextCost = variantChanging
            ? targetBeltCost
            : getTotalBuildingCost("belt", existingVar, targetUpgradeLevel);
          const allMats = new Set<MaterialId>([
            ...(Object.keys(oldCost) as MaterialId[]),
            ...(Object.keys(nextCost) as MaterialId[]),
          ]);
          for (const matId of allMats) {
            const delta = (nextCost[matId] ?? 0) - (oldCost[matId] ?? 0);
            if (delta !== 0) {
              netDeltas[matId] = (netDeltas[matId] ?? 0) + delta;
            }
          }
        }
        continue;
      }
      return { success: false, error: { code: "COLLISION", message: `Path tile (${x},${y}) is occupied by building ${tile.buildingId}`, details: { x, y, buildingId: tile.buildingId } } };
    }

    if (isHubTile(world, x, y)) {
      return { success: false, error: { code: "COLLISION", message: `Path tile (${x},${y}) is a hub tile`, details: { x, y } } };
    }

    for (const [mat, amt] of Object.entries(targetBeltCost)) {
      if (amt === undefined || amt <= 0) continue;
      const matId = mat as MaterialId;
      netDeltas[matId] = (netDeltas[matId] ?? 0) + amt;
    }
  }

  // Check if belt and variant are unlocked
  if (!isBuildingUnlocked(world, "belt")) {
    return { success: false, error: { code: "TECH_LOCKED", message: `Building type belt is not unlocked`, details: { type: "belt" } } };
  }
  if (!isVariantTechUnlocked(world, "belt", normalizedVariant)) {
    const requiredTech = getRequiredTechForVariant("belt", normalizedVariant);
    return {
      success: false,
      error: {
        code: "VARIANT_LOCKED",
        message: `Variant "belt:${normalizedVariant}" requires technology "${requiredTech}"`,
        details: { type: "belt", variantId: normalizedVariant, requiredTech },
      },
    };
  }

  // Validate stockpile has enough resources before placing any tile
  const required: Partial<Record<MaterialId, number>> = {};
  const missing: Partial<Record<MaterialId, number>> = {};
  for (const [mat, delta] of Object.entries(netDeltas)) {
    if (delta === undefined || delta <= 0) continue;
    const matId = mat as MaterialId;
    required[matId] = delta;
    const available = world.stockpile?.[matId] ?? 0;
    if (available < delta) {
      missing[matId] = delta - available;
    }
  }
  if (Object.keys(missing).length > 0) {
    return {
      success: false,
      error: {
        code: "INSUFFICIENT_RESOURCES",
        message: `Insufficient resources to place belt line`,
        details: {
          type: "belt",
          variantId: normalizedVariant,
          required,
          missing,
        },
      },
    };
  }

  // Atomically settle net cost on stockpile
  world.stockpile ??= {};
  for (const [mat, delta] of Object.entries(netDeltas)) {
    if (delta === undefined || delta === 0) continue;
    const matId = mat as MaterialId;
    world.stockpile[matId] = (world.stockpile[matId] ?? 0) - delta;
  }

  // All validations passed, now place or update belts with directions
  const placedIds: string[] = [];
  const updatedIds: string[] = [];

  for (let i = 0; i < path.length; i++) {
    const { x, y } = path[i]!;
    const tile = getTile(world, x, y)!;

    // Determine direction toward next tile in path
    let direction: Direction;
    if (i < path.length - 1) {
      const next = path[i + 1]!;
      const dx = next.x - x;
      const dy = next.y - y;
      if (dx === 1) direction = "E";
      else if (dx === -1) direction = "W";
      else if (dy === 1) direction = "S";
      else direction = "N";
    } else {
      // Last tile auto-rotates toward an adjacent consumer if no building is ahead, or keeps segment direction
      if (i > 0) {
        const prev = path[i - 1]!;
        const dx = x - prev.x;
        const dy = y - prev.y;
        let segmentDir: Direction;
        if (dx === 1) segmentDir = "E";
        else if (dx === -1) segmentDir = "W";
        else if (dy === 1) segmentDir = "S";
        else segmentDir = "N";
        direction = resolveTerminalBeltDirection(world, x, y, prev.x, prev.y, segmentDir);
      } else {
        direction = inputDirection ?? "E";
      }
    }

    if (tile.buildingId !== null) {
      const existing = world.buildings[tile.buildingId]!;
      const existingVar = normalizeVariantId(existing.variantId);
      const existingLvl = getBuildingUpgradeLevel(existing);
      existing.direction = direction;
      if (variantId !== undefined && existingVar !== normalizedVariant) {
        existing.variantId = normalizedVariant;
        if (targetUpgradeLevel > 1) {
          existing.upgradeLevel = targetUpgradeLevel;
        } else {
          delete existing.upgradeLevel;
        }
      } else if (upgradeLevel !== undefined && upgradeLevel > existingLvl) {
        existing.upgradeLevel = targetUpgradeLevel;
      }
      updatedIds.push(existing.id);
    } else {
      const buildingId = `b${world.nextBuildingId++}`;
      const building: BuildingState = {
        id: buildingId,
        type: "belt",
        variantId: normalizedVariant,
        ...(targetUpgradeLevel > 1 ? { upgradeLevel: targetUpgradeLevel } : {}),
        x,
        y,
        direction,
        inputBuffer: {},
        outputBuffer: {},
        beltItems: [],
        craftProgress: 0,
        roundRobinIndex: 0,
        faulted: false,
        load: 0,
        idleTicks: 0,
        blockedTicks: 0,
      };

      world.buildings[buildingId] = building;
      tile.buildingId = buildingId;
      placedIds.push(buildingId);
    }
  }

  return {
    success: true,
    worldTick: world.tick,
    buildingId: placedIds[0] ?? updatedIds[0],
    changes: {
      placedCount: placedIds.length,
      updatedCount: updatedIds.length,
    },
  };
}

// ============================================================================
// removeArea
// ============================================================================

export function removeArea(
  world: WorldState,
  input: RemoveAreaInput
): ActionResult {
  const { x, y, width, height } = input;

  // Validate coordinates and dimensions are non-negative integers
  if (typeof x !== "number" || typeof y !== "number" || typeof width !== "number" || typeof height !== "number" ||
      !Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(width) || !Number.isInteger(height)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `x, y, width, height must be integers`, details: { x, y, width, height } } };
  }

  if (width < 0 || height < 0) {
    return { success: false, error: { code: "INVALID_INPUT", message: `width and height must be >= 0`, details: { x, y, width, height } } };
  }

  const removedIds = new Set<string>();
  let removedCount = 0;

  for (let ty = y; ty < y + height; ty++) {
    for (let tx = x; tx < x + width; tx++) {
      if (!inBounds(world, tx, ty)) continue;

      const tile = getTile(world, tx, ty)!;
      if (tile.buildingId === null) continue;

      // Protect hub tiles
      if (isHubTile(world, tx, ty)) continue;

      const building = world.buildings[tile.buildingId];
      if (!building || building.type === "hub") continue;
      if (removedIds.has(building.id)) continue;
      removedIds.add(building.id);

      // Refund 100% of total invested cost (construction + upgrades), minus repair/thermal deduction
      const cost = getTotalBuildingCost(building.type, building.variantId, building.upgradeLevel);
      const repairDeduction = getDismantleDeduction(building);
      world.stockpile ??= {};
      for (const [mat, amount] of Object.entries(cost)) {
        if (amount === undefined || amount <= 0) continue;
        const matId = mat as MaterialId;
        const deducted = repairDeduction[matId] ?? 0;
        const refundAmount = Math.max(0, amount - deducted);
        if (refundAmount > 0) {
          world.stockpile[matId] = (world.stockpile[matId] ?? 0) + refundAmount;
        }
      }

      // Clear all footprint tiles and remove the building
      for (const fc of getFootprintTiles(building.x, building.y, building.type, building.variantId)) {
        const fTile = getTile(world, fc.x, fc.y);
        if (fTile && fTile.buildingId === building.id) {
          fTile.buildingId = null;
        }
      }
      delete world.buildings[building.id];
      removedCount++;
    }
  }

  return { success: true, worldTick: world.tick, changes: { removedCount } };
}

// ============================================================================
// upgradeBuilding
// ============================================================================

export function upgradeBuilding(
  world: WorldState,
  input: UpgradeBuildingInput
): ActionResult {
  const { x, y, targetLevel } = input;

  if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `x and y must be integers`, details: { x, y } } };
  }
  if (targetLevel !== undefined && !isValidUpgradeLevel(targetLevel)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Invalid targetLevel: ${String(targetLevel)}`, details: { x, y, targetLevel } } };
  }
  if (!inBounds(world, x, y)) {
    return { success: false, error: { code: "OUT_OF_BOUNDS", message: `Position (${x},${y}) is out of bounds`, details: { x, y } } };
  }

  const tile = getTile(world, x, y)!;
  if (!tile.buildingId) {
    return { success: false, error: { code: "NO_BUILDING", message: `No building at (${x},${y})`, details: { x, y } } };
  }

  const building = resolveBuildingAt(world, x, y);
  if (!building) {
    return { success: false, error: { code: "BUILDING_NOT_FOUND", message: `Building ${tile.buildingId} not found`, details: { buildingId: tile.buildingId } } };
  }

  if (building.type === "hub") {
    return { success: false, error: { code: "HUB_PROTECTED", message: `Cannot upgrade hub building`, details: { x, y } } };
  }
  if (!isBuildingUpgradeable(building.type)) {
    return { success: false, error: { code: "INCOMPATIBLE_BUILDING", message: `Building ${building.type} cannot be upgraded`, details: { buildingType: building.type } } };
  }
  if (building.faulted) {
    return { success: false, error: { code: "INVALID_STATE", message: `Cannot upgrade faulted ${building.type}; repair first`, details: { x, y, buildingId: building.id } } };
  }

  const currentLevel = getBuildingUpgradeLevel(building);
  if (currentLevel >= MAX_UPGRADE_LEVEL) {
    return {
      success: false,
      error: {
        code: "MAX_UPGRADE_LEVEL",
        message: `Building ${building.id} is already at maximum upgrade level (Lv.${MAX_UPGRADE_LEVEL})`,
        details: { x, y, buildingId: building.id, currentLevel },
      },
    };
  }

  const nextLevel = (targetLevel ?? (currentLevel + 1)) as UpgradeLevel;
  if (nextLevel <= currentLevel) {
    return {
      success: false,
      error: {
        code: "INVALID_STATE",
        message: `Target upgrade level Lv.${nextLevel} must be greater than current Lv.${currentLevel}`,
        details: { x, y, buildingId: building.id, currentLevel, targetLevel: nextLevel },
      },
    };
  }

  const upgradeCost = getUpgradeCostBetween(building.type, building.variantId, currentLevel, nextLevel);
  const required: Partial<Record<MaterialId, number>> = {};
  const missing: Partial<Record<MaterialId, number>> = {};
  for (const [mat, amount] of Object.entries(upgradeCost)) {
    if (amount === undefined || amount <= 0) continue;
    const matId = mat as MaterialId;
    required[matId] = amount;
    const available = world.stockpile?.[matId] ?? 0;
    if (available < amount) {
      missing[matId] = amount - available;
    }
  }
  if (Object.keys(missing).length > 0) {
    return {
      success: false,
      error: {
        code: "INSUFFICIENT_RESOURCES",
        message: `Insufficient resources to upgrade ${building.type} to Lv.${nextLevel}`,
        details: {
          type: building.type,
          variantId: building.variantId ?? "standard",
          fromLevel: currentLevel,
          toLevel: nextLevel,
          required,
          missing,
        },
      },
    };
  }

  world.stockpile ??= {};
  for (const [mat, amount] of Object.entries(upgradeCost)) {
    if (amount === undefined || amount <= 0) continue;
    const matId = mat as MaterialId;
    world.stockpile[matId] = (world.stockpile[matId] ?? 0) - amount;
  }

  building.upgradeLevel = nextLevel;
  rescaleRecycleExtractCounterOnUpgrade(building, currentLevel, nextLevel);

  return {
    success: true,
    worldTick: world.tick,
    buildingId: building.id,
    changes: {
      upgraded: true,
      buildingId: building.id,
      fromLevel: currentLevel,
      toLevel: nextLevel,
      costSpent: upgradeCost,
    },
  };
}

// ============================================================================
// setRecipe
// ============================================================================

export function setRecipe(
  world: WorldState,
  input: SetRecipeInput
): ActionResult {
  const { x, y, recipeId, filterMaterial, repair, upgrade, upgradeLevel, undergroundMode, outputSplit } = input;

  // Validate coordinates are integers
  if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `x and y must be integers`, details: { x, y } } };
  }

  if (!inBounds(world, x, y)) {
    return { success: false, error: { code: "OUT_OF_BOUNDS", message: `Position (${x},${y}) is out of bounds`, details: { x, y } } };
  }

  const tile = getTile(world, x, y)!;
  if (!tile.buildingId) {
    return { success: false, error: { code: "NO_BUILDING", message: `No building at (${x},${y})`, details: { x, y } } };
  }

  const building = resolveBuildingAt(world, x, y);
  if (!building) {
    return { success: false, error: { code: "BUILDING_NOT_FOUND", message: `Building ${tile.buildingId} not found`, details: { buildingId: tile.buildingId } } };
  }

  // Validate ALL parameters before applying any mutations
  if (recipeId !== undefined) {
    if (building.type !== "smelter" && building.type !== "assembler") {
      return { success: false, error: { code: "INCOMPATIBLE_BUILDING", message: `Building ${building.type} cannot have a recipe`, details: { buildingType: building.type } } };
    }

    const recipe = hasOwn(RECIPE_CATALOG, recipeId) ? RECIPE_CATALOG[recipeId] : undefined;
    if (!recipe) {
      return { success: false, error: { code: "INVALID_RECIPE", message: `Recipe ${recipeId} not found`, details: { recipeId } } };
    }

    if (recipe.building !== building.type) {
      return { success: false, error: { code: "INVALID_RECIPE", message: `Recipe ${recipeId} is for ${recipe.building}, not ${building.type}`, details: { recipeId, buildingType: building.type } } };
    }

    if (!isRecipeUnlocked(world, recipeId)) {
      return { success: false, error: { code: "TECH_LOCKED", message: `Recipe ${recipeId} is not unlocked`, details: { x, y, recipeId } } };
    }
  }

  if (filterMaterial !== undefined) {
    if (building.type !== "filter_splitter") {
      return { success: false, error: { code: "INCOMPATIBLE_BUILDING", message: `Building ${building.type} cannot have a filter`, details: { buildingType: building.type } } };
    }

    if (filterMaterial !== null && !hasOwn(MATERIAL_CATALOG, filterMaterial)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Unknown material: ${filterMaterial}`, details: { filterMaterial } } };
    }
  }

  if (undergroundMode !== undefined) {
    if (building.type !== "underground_belt") {
      return { success: false, error: { code: "INCOMPATIBLE_BUILDING", message: `Building ${building.type} cannot have an undergroundMode`, details: { buildingType: building.type } } };
    }

    if (undergroundMode !== "in" && undergroundMode !== "out") {
      return { success: false, error: { code: "INVALID_INPUT", message: `Invalid undergroundMode: ${undergroundMode}`, details: { undergroundMode } } };
    }

    if ((building.undergroundMode ?? "in") === "in" && undergroundMode === "out" && (building.undergroundTransit?.length ?? 0) > 0) {
      return { success: false, error: { code: "INVALID_STATE", message: `Cannot switch underground_belt to 'out' while items are in transit`, details: { x, y, transitCount: building.undergroundTransit!.length } } };
    }
  }

  if (outputSplit !== undefined) {
    if (outputSplit !== "balanced" && outputSplit !== "slag_right") {
      return { success: false, error: { code: "INVALID_INPUT", message: `Invalid outputSplit: ${String(outputSplit)}`, details: { outputSplit } } };
    }
    if (!supportsOutputSplit(building)) {
      return { success: false, error: { code: "INCOMPATIBLE_BUILDING", message: `Building ${building.type}:${building.variantId ?? "standard"} does not support outputSplit`, details: { buildingType: building.type, variantId: building.variantId } } };
    }
  }

  if (upgrade !== undefined && typeof upgrade !== "boolean") {
    return { success: false, error: { code: "INVALID_INPUT", message: `upgrade must be a boolean`, details: { upgrade } } };
  }
  if (upgradeLevel !== undefined && !isValidUpgradeLevel(upgradeLevel)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Invalid upgradeLevel: ${String(upgradeLevel)}`, details: { upgradeLevel } } };
  }
  if (upgrade === false && upgradeLevel !== undefined) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Cannot specify upgrade: false together with upgradeLevel`, details: { upgrade, upgradeLevel } } };
  }

  const wantsUpgrade = upgrade === true || upgradeLevel !== undefined;
  let upgradeFromLevel: UpgradeLevel | null = null;
  let upgradeToLevel: UpgradeLevel | null = null;
  let upgradeCostToSpend: Partial<Record<MaterialId, number>> | null = null;

  if (wantsUpgrade) {
    if (building.type === "hub") {
      return { success: false, error: { code: "HUB_PROTECTED", message: `Cannot upgrade hub building`, details: { x, y } } };
    }
    if (!isBuildingUpgradeable(building.type)) {
      return { success: false, error: { code: "INCOMPATIBLE_BUILDING", message: `Building ${building.type} cannot be upgraded`, details: { buildingType: building.type } } };
    }
    if (building.faulted && repair !== true) {
      return { success: false, error: { code: "INVALID_STATE", message: `Cannot upgrade faulted ${building.type}; repair first`, details: { x, y, buildingId: building.id } } };
    }
    const currentLevel = getBuildingUpgradeLevel(building);
    if (currentLevel >= MAX_UPGRADE_LEVEL) {
      return {
        success: false,
        error: {
          code: "MAX_UPGRADE_LEVEL",
          message: `Building ${building.id} is already at maximum upgrade level (Lv.${MAX_UPGRADE_LEVEL})`,
          details: { x, y, buildingId: building.id, currentLevel },
        },
      };
    }
    const nextLevel = (upgradeLevel ?? (currentLevel + 1)) as UpgradeLevel;
    if (nextLevel <= currentLevel) {
      return {
        success: false,
        error: {
          code: "INVALID_STATE",
          message: `Target upgrade level Lv.${nextLevel} must be greater than current Lv.${currentLevel}`,
          details: { x, y, buildingId: building.id, currentLevel, targetLevel: nextLevel },
        },
      };
    }
    upgradeFromLevel = currentLevel;
    upgradeToLevel = nextLevel;
    upgradeCostToSpend = getUpgradeCostBetween(building.type, building.variantId, currentLevel, nextLevel);
  }

  let repairCostToSpend: Partial<Record<MaterialId, number>> | null = null;
  if (repair === true && building.faulted) {
    repairCostToSpend = getRepairCost(building.type, building.variantId, building.upgradeLevel);
  }

  // Validate combined stockpile cost (repair + upgrade) atomically before mutating
  if (repairCostToSpend || upgradeCostToSpend) {
    const required: Partial<Record<MaterialId, number>> = {};
    const missing: Partial<Record<MaterialId, number>> = {};
    const allMats = new Set<MaterialId>([
      ...((repairCostToSpend ? Object.keys(repairCostToSpend) : []) as MaterialId[]),
      ...((upgradeCostToSpend ? Object.keys(upgradeCostToSpend) : []) as MaterialId[]),
    ]);
    for (const matId of allMats) {
      const totalReq = (repairCostToSpend?.[matId] ?? 0) + (upgradeCostToSpend?.[matId] ?? 0);
      if (totalReq <= 0) continue;
      required[matId] = totalReq;
      const available = world.stockpile?.[matId] ?? 0;
      if (available < totalReq) {
        missing[matId] = totalReq - available;
      }
    }
    if (Object.keys(missing).length > 0) {
      return {
        success: false,
        error: {
          code: "INSUFFICIENT_RESOURCES",
          message: upgradeCostToSpend
            ? `Insufficient resources to upgrade ${building.type}`
            : `Insufficient resources to repair ${building.type}`,
          details: { type: building.type, required, missing },
        },
      };
    }
  }

  // All validations passed - apply mutations
  const changes: Record<string, unknown> = {};

  if (repair === true) {
    if (building.faulted && repairCostToSpend) {
      world.stockpile ??= {};
      for (const [mat, amount] of Object.entries(repairCostToSpend)) {
        if (amount === undefined || amount <= 0) continue;
        const matId = mat as MaterialId;
        world.stockpile[matId] = (world.stockpile[matId] ?? 0) - amount;
      }
      building.faulted = false;
      building.load = 0;
      building.blockedTicks = 0;
      building.idleTicks = 0;
      changes.repaired = true;
      changes.costSpent = repairCostToSpend;
    } else {
      changes.repaired = false;
      if (!wantsUpgrade && recipeId === undefined && filterMaterial === undefined && undergroundMode === undefined && outputSplit === undefined) {
        changes.unchanged = true;
      }
    }
  }

  if (wantsUpgrade && upgradeCostToSpend && upgradeFromLevel !== null && upgradeToLevel !== null) {
    world.stockpile ??= {};
    for (const [mat, amount] of Object.entries(upgradeCostToSpend)) {
      if (amount === undefined || amount <= 0) continue;
      const matId = mat as MaterialId;
      world.stockpile[matId] = (world.stockpile[matId] ?? 0) - amount;
    }
    building.upgradeLevel = upgradeToLevel;
    rescaleRecycleExtractCounterOnUpgrade(building, upgradeFromLevel, upgradeToLevel);
    changes.upgraded = true;
    changes.fromLevel = upgradeFromLevel;
    changes.toLevel = upgradeToLevel;
    changes.upgradeCostSpent = upgradeCostToSpend;
  }

  if (recipeId !== undefined) {
    if (building.recipeId !== recipeId) {
      building.craftProgress = 0;
      const newInputs = RECIPE_CATALOG[recipeId as RecipeId].inputs;
      for (const matKey of Object.keys(building.inputBuffer)) {
        if (!hasOwn(newInputs, matKey)) {
          delete building.inputBuffer[matKey as MaterialId];
        }
      }
    }
    building.recipeId = recipeId;
    changes.recipeId = recipeId;
  }

  if (filterMaterial !== undefined) {
    if (filterMaterial === null) {
      building.filterMaterial = undefined;
      changes.filterMaterial = null;
    } else {
      building.filterMaterial = filterMaterial;
      changes.filterMaterial = filterMaterial;
    }
  }

  if (undergroundMode !== undefined) {
    building.undergroundMode = undergroundMode;
    if (undergroundMode === "in" && !building.undergroundTransit) {
      building.undergroundTransit = [];
    }
    changes.undergroundMode = building.undergroundMode;
  }

  if (outputSplit !== undefined) {
    building.outputSplit = outputSplit;
    changes.outputSplit = outputSplit;
  }

  return { success: true, worldTick: world.tick, changes };
}

// ============================================================================
// repairAllBuildings
// ============================================================================

export function repairAllBuildings(world: WorldState): ActionResult {
  const faultedBuildings = Object.values(world.buildings)
    .filter((b) => b.faulted)
    .sort((a, b) => (a.y - b.y) || (a.x - b.x) || a.id.localeCompare(b.id));

  let repairedCount = 0;
  let skippedCount = 0;
  const costSpent: Partial<Record<MaterialId, number>> = {};
  world.stockpile ??= {};

  for (const building of faultedBuildings) {
    const repairCost = getRepairCost(building.type, building.variantId, building.upgradeLevel);
    let canAfford = true;
    for (const [mat, amount] of Object.entries(repairCost)) {
      if (amount === undefined || amount <= 0) continue;
      if ((world.stockpile[mat as MaterialId] ?? 0) < amount) {
        canAfford = false;
        break;
      }
    }

    if (!canAfford) {
      skippedCount++;
      continue;
    }

    for (const [mat, amount] of Object.entries(repairCost)) {
      if (amount === undefined || amount <= 0) continue;
      const matId = mat as MaterialId;
      world.stockpile[matId] = (world.stockpile[matId] ?? 0) - amount;
      costSpent[matId] = (costSpent[matId] ?? 0) + amount;
    }

    building.faulted = false;
    building.load = 0;
    building.blockedTicks = 0;
    building.idleTicks = 0;
    repairedCount++;
  }

  const changes: RepairAllChanges = { repairedCount, skippedCount, costSpent };
  return { success: true, worldTick: world.tick, changes };
}

// ============================================================================
// rotateBuilding
// ============================================================================

export function rotateBuilding(
  world: WorldState,
  input: RotateBuildingInput
): ActionResult {
  const { x, y, direction } = input;

  if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `x and y must be integers`, details: { x, y } } };
  }

  if (!inBounds(world, x, y)) {
    return { success: false, error: { code: "OUT_OF_BOUNDS", message: `Position (${x},${y}) is out of bounds`, details: { x, y } } };
  }

  if (isHubTile(world, x, y)) {
    return { success: false, error: { code: "HUB_PROTECTED", message: `Cannot rotate hub tile`, details: { x, y } } };
  }

  const tile = getTile(world, x, y)!;
  if (!tile.buildingId) {
    return { success: false, error: { code: "NO_BUILDING", message: `No building at (${x},${y})`, details: { x, y } } };
  }

  const building = resolveBuildingAt(world, x, y);
  if (!building) {
    return { success: false, error: { code: "BUILDING_NOT_FOUND", message: `Building ${tile.buildingId} not found`, details: { buildingId: tile.buildingId } } };
  }

  if (building.type === "hub") {
    return { success: false, error: { code: "HUB_PROTECTED", message: `Cannot rotate hub building`, details: { x, y } } };
  }

  if (direction !== undefined) {
    if (!isValidDirection(direction)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Invalid direction: ${direction}`, details: { direction } } };
    }
    building.direction = direction;
  } else {
    building.direction = rotateClockwise(building.direction);
  }

  return { success: true, worldTick: world.tick, changes: { direction: building.direction } };
}

// ============================================================================
// Snapshot & batchActions
// ============================================================================

export interface WorldSnapshot {
  tiles: Tile[][];
  buildings: Record<string, BuildingState>;
  nextBuildingId: number;
  stockpile: Partial<Record<MaterialId, number>> | undefined;
  researchPoints: number | undefined;
  unlockedTechs: string[];
  endlessResearch: EndlessResearchState | undefined;
}

export function createWorldSnapshot(world: WorldState): WorldSnapshot {
  const tilesClone = world.tiles.map((row) =>
    row.map((tile) => ({
      ...tile,
      deposit: tile.deposit ? { ...tile.deposit } : null,
    }))
  );

  const buildingsClone: Record<string, BuildingState> = {};
  for (const [id, b] of Object.entries(world.buildings)) {
    buildingsClone[id] = {
      ...b,
      inputBuffer: { ...b.inputBuffer },
      outputBuffer: { ...b.outputBuffer },
      beltItems: b.beltItems.map((item) => ({ ...item })),
      ...(b.lastSentTick !== undefined ? { lastSentTick: b.lastSentTick } : {}),
      ...(b.undergroundMode !== undefined ? { undergroundMode: b.undergroundMode } : {}),
      ...(b.undergroundTransit !== undefined
        ? { undergroundTransit: b.undergroundTransit.map((t) => ({ ...t })) }
        : {}),
      ...(b.fuelTicksRemaining !== undefined ? { fuelTicksRemaining: b.fuelTicksRemaining } : {}),
      ...(b.rebateAcc !== undefined ? { rebateAcc: { ...b.rebateAcc } } : {}),
      ...(b.utilizationHistory !== undefined
        ? {
            utilizationHistory: {
              ...b.utilizationHistory,
              words: [...b.utilizationHistory.words],
            },
          }
        : {}),
    };
  }

  return {
    tiles: tilesClone,
    buildings: buildingsClone,
    nextBuildingId: world.nextBuildingId,
    stockpile: world.stockpile ? { ...world.stockpile } : undefined,
    researchPoints: world.researchPoints,
    unlockedTechs: [...(world.unlockedTechs || [])],
    endlessResearch: world.endlessResearch ? { ...world.endlessResearch } : undefined,
  };
}

export function restoreWorldSnapshot(world: WorldState, snapshot: WorldSnapshot): void {
  world.tiles = snapshot.tiles;
  world.buildings = snapshot.buildings;
  world.nextBuildingId = snapshot.nextBuildingId;
  if (snapshot.stockpile !== undefined) {
    world.stockpile = snapshot.stockpile;
  } else {
    delete world.stockpile;
  }
  if (snapshot.researchPoints !== undefined) {
    world.researchPoints = snapshot.researchPoints;
  } else {
    delete world.researchPoints;
  }
  world.unlockedTechs = snapshot.unlockedTechs;
  if (snapshot.endlessResearch !== undefined) {
    world.endlessResearch = snapshot.endlessResearch;
  } else {
    delete world.endlessResearch;
  }
}

function executeBatchActionItem(world: WorldState, action: BatchActionItem): ActionResult {
  switch (action.kind) {
    case "place_building":
      return placeBuilding(world, action.input);
    case "place_belt_line":
      return placeBeltLine(world, action.input);
    case "remove_area":
      return removeArea(world, action.input);
    case "set_recipe":
      return setRecipe(world, action.input);
    case "rotate_building":
      return rotateBuilding(world, action.input);
    case "unlock_tech":
      return unlockTechAction(world, action.input?.techId as AnyTechId);
    default:
      return {
        success: false,
        error: {
          code: "UNKNOWN_ACTION",
          message: `Unknown action kind ${(action as { kind: string }).kind}`,
        },
      };
  }
}

export function batchActions(
  world: WorldState,
  input: BatchActionsInput
): ActionResult {
  const { actions, atomic = false } = input;

  if (atomic) {
    const snapshot = createWorldSnapshot(world);
    const results: ActionResult[] = [];

    for (let i = 0; i < actions.length; i++) {
      const action = actions[i]!;
      const res = executeBatchActionItem(world, action);
      results.push(res);

      if (!res.success) {
        restoreWorldSnapshot(world, snapshot);
        return {
          success: false,
          error: {
            code: "BATCH_FAILED",
            message: `Action ${i} failed`,
            details: { failedIndex: i, cause: (res as { error: ActionError }).error },
          },
        };
      }
    }

    return {
      success: true,
      worldTick: world.tick,
      changes: {
        succeededCount: actions.length,
        failedCount: 0,
        results,
      },
    };
  }

  // Non-atomic mode: execute all actions without aborting on failure
  const results: ActionResult[] = [];
  let succeededCount = 0;
  let failedCount = 0;

  for (let i = 0; i < actions.length; i++) {
    const action = actions[i]!;
    const res = executeBatchActionItem(world, action);
    results.push(res);
    if (res.success) {
      succeededCount++;
    } else {
      failedCount++;
    }
  }

  if (failedCount > 0) {
    return {
      success: false,
      worldTick: world.tick,
      changes: { succeededCount, failedCount, results },
      error: {
        code: "BATCH_FAILED",
        message: `${failedCount} action(s) failed`,
        details: { succeededCount, failedCount, results },
      },
    };
  }

  return {
    success: true,
    worldTick: world.tick,
    changes: { succeededCount, failedCount: 0, results },
  };
}

// ============================================================================
// unlockTechAction
// ============================================================================

export function unlockTechAction(
  world: WorldState,
  techId: AnyTechId
): ActionResult {
  // Handle endless research technologies
  if (typeof techId === "string" && isEndlessTechId(techId)) {
    const missingPrerequisites = getMissingPrerequisites(world, techId);
    if (missingPrerequisites.length > 0) {
      return {
        success: false,
        error: {
          code: "PREREQUISITE_NOT_MET",
          message: `Tech ${techId} requires prerequisites: ${missingPrerequisites.join(", ")}`,
          details: { techId, missingPrerequisites },
        },
      };
    }

    const unlocked = unlockTech(world, techId);
    if (!unlocked) {
      return {
        success: false,
        error: {
          code: "INSUFFICIENT_POINTS",
          message: `Insufficient research points to unlock ${techId}`,
          details: { techId },
        },
      };
    }

    return {
      success: true,
      worldTick: world.tick,
      changes: {
        unlockedTech: techId,
        level: getEndlessResearchLevel(world, techId),
      },
    };
  }

  // Validate tech exists in TECH_CATALOG
  const tech = hasOwn(TECH_CATALOG, techId) ? TECH_CATALOG[techId] : undefined;
  if (!tech) {
    return { success: false, error: { code: "INVALID_TECH", message: `Unknown tech ID: ${techId}`, details: { techId } } };
  }

  // Reject already-unlocked tech
  if ((world.unlockedTechs || []).includes(techId)) {
    return { success: false, error: { code: "ALREADY_UNLOCKED", message: `Tech ${techId} is already unlocked`, details: { techId } } };
  }

  // Check prerequisites
  const missingPrerequisites = getMissingPrerequisites(world, techId);
  if (missingPrerequisites.length > 0) {
    return { 
      success: false, 
      error: { 
        code: "PREREQUISITE_NOT_MET", 
        message: `Tech ${techId} requires prerequisites: ${missingPrerequisites.join(", ")}`, 
        details: { techId, missingPrerequisites } 
      } 
    };
  }

  // Check delivery gates
  const missingDeliveries = getMissingDeliveries(world, techId);
  if (missingDeliveries.length > 0) {
    return {
      success: false,
      error: {
        code: "DELIVERY_GATE_NOT_MET",
        message: `Tech ${techId} requires deliveries: ${missingDeliveries.map(d => `${d.material} (${d.delivered}/${d.required})`).join(", ")}`,
        details: { techId, missingDeliveries },
      },
    };
  }

  const unlocked = unlockTech(world, techId);
  
  if (!unlocked) {
    return { success: false, error: { code: "INSUFFICIENT_POINTS", message: `Insufficient research points to unlock ${techId}`, details: { techId } } };
  }

  return { success: true, worldTick: world.tick, changes: { unlockedTech: techId } };
}

