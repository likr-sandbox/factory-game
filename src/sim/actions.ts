// Symmetric action engine for manual UI and WebMCP
// Pure headless TypeScript - ZERO imports of Phaser, window, document

import type { WorldState, Tile, BuildingState, BuildingType, ActionResult, ActionError, Direction, MaterialId, RecipeId, UndergroundMode, AnyTechId, EndlessResearchState, RepairAllChanges } from "./types";
import type { PlaceBuildingInput, PlaceBeltLineInput, RemoveAreaInput, SetRecipeInput, RotateBuildingInput, BatchActionsInput, BatchActionItem } from "./types";
import { BUILDING_CATALOG, MATERIAL_CATALOG, RECIPE_CATALOG, TECH_CATALOG, UNDERGROUND_RANGE, getRepairCost } from "./catalog";
import { inBounds, getTile, isHubTile, directionDelta } from "./world";
import { canAcceptFromDirection } from "./buffers";
import { isBuildingUnlocked, isRecipeUnlocked, unlockTech, getMissingPrerequisites, getMissingDeliveries, isEndlessTechId, getEndlessResearchLevel, type TechId } from "./progression";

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
  direction: Direction
): UndergroundMode {
  const { dx, dy } = directionDelta(direction);

  for (let step = 1; step <= UNDERGROUND_RANGE; step++) {
    const px = x - dx * step;
    const py = y - dy * step;
    if (!inBounds(world, px, py)) break;

    const tile = getTile(world, px, py);
    if (!tile?.buildingId) continue;

    const b = world.buildings[tile.buildingId];
    if (!b || b.type !== "underground_belt" || b.direction !== direction) continue;

    if (b.undergroundMode === "out") {
      return "in";
    }

    let firstForward: BuildingState | undefined;
    for (let k = 1; k <= UNDERGROUND_RANGE; k++) {
      const fx = b.x + dx * k;
      const fy = b.y + dy * k;
      if (!inBounds(world, fx, fy)) break;

      const fTile = getTile(world, fx, fy);
      if (!fTile?.buildingId) continue;

      const f = world.buildings[fTile.buildingId];
      if (f && f.type === "underground_belt" && f.direction === direction && (f.x !== x || f.y !== y)) {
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

// ============================================================================
// placeBuilding
// ============================================================================

export function placeBuilding(
  world: WorldState,
  input: PlaceBuildingInput
): ActionResult {
  const { x, y, type, direction, recipeId, filterMaterial, undergroundMode } = input;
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

  // Check bounds
  if (!inBounds(world, x, y)) {
    return { success: false, error: { code: "OUT_OF_BOUNDS", message: `Position (${x},${y}) is out of bounds`, details: { x, y } } };
  }

  const tile = getTile(world, x, y)!;

  // Check terrain (no water/rock)
  if (tile.terrain === "water" || tile.terrain === "rock") {
    return { success: false, error: { code: "INVALID_TERRAIN", message: `Cannot place on ${tile.terrain}`, details: { x, y, terrain: tile.terrain } } };
  }

  // Reject duplicate hub placement explicitly
  if (type === "hub") {
    return { success: false, error: { code: "HUB_PROTECTED", message: "Cannot place additional hub buildings", details: { x, y, type } } };
  }

  // Validate building type exists in catalog
  if (!hasOwn(BUILDING_CATALOG, type)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Unknown building type: ${type}`, details: { x, y, type } } };
  }

  // Check if already has a building BEFORE isHubTile check so hub (31,31) returns OCCUPIED
  let existing: BuildingState | undefined;
  if (tile.buildingId !== null) {
    existing = world.buildings[tile.buildingId];
    if (!existing || existing.type === "hub" || isHubTile(world, x, y)) {
      return { success: false, error: { code: "OCCUPIED", message: `Tile (${x},${y}) already has building ${tile.buildingId}`, details: { x, y, buildingId: tile.buildingId } } };
    }
    if (!replace) {
      return { success: false, error: { code: "OCCUPIED", message: `Tile (${x},${y}) already has building ${tile.buildingId}`, details: { x, y, buildingId: tile.buildingId } } };
    }

    const isSameType = existing.type === type;
    const isBeltToOther = existing.type === "belt" && type !== "belt";
    const isBidirectionalPair =
      (existing.type === "splitter" && type === "filter_splitter") ||
      (existing.type === "filter_splitter" && type === "splitter") ||
      (existing.type === "underground_belt" && type === "belt") ||
      (existing.type === "belt" && type === "underground_belt");

    if (!isSameType && !isBeltToOther && !isBidirectionalPair) {
      return { success: false, error: { code: "OCCUPIED", message: `Tile (${x},${y}) already has building ${tile.buildingId}`, details: { x, y, buildingId: tile.buildingId } } };
    }
  }

  // Check hub type (cannot place on hub tiles)
  if (isHubTile(world, x, y)) {
    return { success: false, error: { code: "HUB_PROTECTED", message: `Cannot place on hub tile`, details: { x, y } } };
  }

  // Check if building type is unlocked
  if (!isBuildingUnlocked(world, type)) {
    return { success: false, error: { code: "TECH_LOCKED", message: `Building type ${type} is not unlocked`, details: { x, y, type } } };
  }

  // Miner must be placed on deposit with remaining > 0
  if (type === "miner") {
    if (!tile.deposit || tile.deposit.remaining <= 0) {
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
      resolvedUndergroundMode = undergroundMode ?? inferUndergroundMode(world, x, y, direction);
    }
  }

  // Transit safety checks for underground_belt replacement or mode flip
  if (existing && existing.type === "underground_belt") {
    const transitCount = existing.undergroundTransit?.length ?? 0;
    if (type !== "underground_belt" && transitCount > 0) {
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

  // Rule 3: Same-type 0-cost in-place update or no-op
  if (existing && existing.type === type) {
    const sameDir = existing.direction === direction;
    const sameRecipe = type !== "smelter" && type !== "assembler" ? true : existing.recipeId === recipeId;
    const sameFilter = type !== "filter_splitter" ? true : existing.filterMaterial === filterMaterial;
    const sameUg = type !== "underground_belt" ? true : (existing.undergroundMode ?? "in") === resolvedUndergroundMode;

    if (sameDir && sameRecipe && sameFilter && sameUg) {
      return {
        success: true,
        worldTick: world.tick,
        buildingId: existing.id,
        changes: { unchanged: true },
      };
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

    return {
      success: true,
      worldTick: world.tick,
      buildingId: existing.id,
      changes: { updatedInPlace: true, buildingId: existing.id },
    };
  }

  // Validate stockpile net costs before mutating any world state (Rules 1 & 2, or empty tile)
  const refund = existing ? BUILDING_CATALOG[existing.type].cost : {};
  const repairDeduction = existing?.faulted ? getRepairCost(existing.type) : {};
  const newCost = BUILDING_CATALOG[type].cost;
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
        details: { type, required, missing },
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

  // Dispose replaced building entity cleanly
  if (existing) {
    delete world.buildings[existing.id];
  }

  // Create building state
  const buildingId = `b${world.nextBuildingId++}`;
  const building: BuildingState = {
    id: buildingId,
    type,
    x,
    y,
    direction,
    recipeId,
    filterMaterial,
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
  tile.buildingId = buildingId;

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
  const { startX, startY, endX, endY, cornerFirst = "x", direction: inputDirection } = input;

  // Validate all coordinates are integers to prevent infinite loops
  if (typeof startX !== "number" || typeof startY !== "number" || typeof endX !== "number" || typeof endY !== "number" ||
      !Number.isInteger(startX) || !Number.isInteger(startY) || !Number.isInteger(endX) || !Number.isInteger(endY)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `startX, startY, endX, endY must be integers`, details: { startX, startY, endX, endY } } };
  }

  if (inputDirection !== undefined && !isValidDirection(inputDirection)) {
    return { success: false, error: { code: "INVALID_INPUT", message: `Invalid direction: ${inputDirection}`, details: { direction: inputDirection } } };
  }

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
  let requiredIronPlate = 0;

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
        // Existing belt direction will be updated in-place at 0 iron_plate cost
        continue;
      }
      return { success: false, error: { code: "COLLISION", message: `Path tile (${x},${y}) is occupied by building ${tile.buildingId}`, details: { x, y, buildingId: tile.buildingId } } };
    }

    if (isHubTile(world, x, y)) {
      return { success: false, error: { code: "COLLISION", message: `Path tile (${x},${y}) is a hub tile`, details: { x, y } } };
    }

    requiredIronPlate++;
  }

  // Check if belt is unlocked
  if (!isBuildingUnlocked(world, "belt")) {
    return { success: false, error: { code: "TECH_LOCKED", message: `Building type belt is not unlocked`, details: { type: "belt" } } };
  }

  // Validate stockpile has enough iron_plate for empty tiles before placing any tile
  const availableIronPlate = world.stockpile?.iron_plate ?? 0;
  if (requiredIronPlate > 0 && availableIronPlate < requiredIronPlate) {
    return {
      success: false,
      error: {
        code: "INSUFFICIENT_RESOURCES",
        message: `Insufficient resources to place ${requiredIronPlate} belt tiles`,
        details: {
          type: "belt",
          required: { iron_plate: requiredIronPlate },
          missing: { iron_plate: requiredIronPlate - availableIronPlate },
        },
      },
    };
  }

  // Deduct belt line cost from stockpile
  world.stockpile ??= {};
  if (requiredIronPlate > 0) {
    world.stockpile.iron_plate = (world.stockpile.iron_plate ?? 0) - requiredIronPlate;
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
      existing.direction = direction;
      updatedIds.push(existing.id);
    } else {
      const buildingId = `b${world.nextBuildingId++}`;
      const building: BuildingState = {
        id: buildingId,
        type: "belt",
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

      // Refund 100% of construction cost, minus repair cost if faulted
      const cost = BUILDING_CATALOG[building.type]?.cost;
      const repairDeduction = building.faulted ? getRepairCost(building.type) : {};
      world.stockpile ??= {};
      if (cost) {
        for (const [mat, amount] of Object.entries(cost)) {
          if (amount === undefined || amount <= 0) continue;
          const matId = mat as MaterialId;
          const deducted = repairDeduction[matId] ?? 0;
          const refundAmount = Math.max(0, amount - deducted);
          if (refundAmount > 0) {
            world.stockpile[matId] = (world.stockpile[matId] ?? 0) + refundAmount;
          }
        }
      }

      // Remove the building
      delete world.buildings[tile.buildingId];
      tile.buildingId = null;
      removedCount++;
    }
  }

  return { success: true, worldTick: world.tick, changes: { removedCount } };
}

// ============================================================================
// setRecipe
// ============================================================================

export function setRecipe(
  world: WorldState,
  input: SetRecipeInput
): ActionResult {
  const { x, y, recipeId, filterMaterial, repair, undergroundMode } = input;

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

  const building = world.buildings[tile.buildingId];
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

  let repairCostToSpend: Partial<Record<MaterialId, number>> | null = null;
  if (repair === true && building.faulted) {
    const repairCost = getRepairCost(building.type);
    const required: Partial<Record<MaterialId, number>> = {};
    const missing: Partial<Record<MaterialId, number>> = {};
    for (const [mat, amount] of Object.entries(repairCost)) {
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
          message: `Insufficient resources to repair ${building.type}`,
          details: { type: building.type, required, missing },
        },
      };
    }
    repairCostToSpend = repairCost;
  }

  // All validations passed - apply mutations
  const changes: Record<string, unknown> = {};

  if (repair === true) {
    const wasFaulted = building.faulted;
    if (wasFaulted && repairCostToSpend) {
      world.stockpile ??= {};
      for (const [mat, amount] of Object.entries(repairCostToSpend)) {
        if (amount === undefined || amount <= 0) continue;
        const matId = mat as MaterialId;
        world.stockpile[matId] = (world.stockpile[matId] ?? 0) - amount;
      }
    }
    building.faulted = false;
    building.load = 0;
    building.blockedTicks = 0;
    building.idleTicks = 0;
    if (wasFaulted) {
      changes.repaired = true;
      changes.costSpent = repairCostToSpend ?? {};
    }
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
    const repairCost = getRepairCost(building.type);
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

  const building = world.buildings[tile.buildingId];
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
// batchActions
// ============================================================================

export function batchActions(
  world: WorldState,
  input: BatchActionsInput
): ActionResult {
  const { actions, atomic = false } = input;

  // Snapshot for atomic mode
  let snapshot: {
    tiles: Tile[][];
    buildings: Record<string, BuildingState>;
    nextBuildingId: number;
    stockpile: Partial<Record<MaterialId, number>> | undefined;
    researchPoints: number | undefined;
    unlockedTechs: string[];
    endlessResearch: EndlessResearchState | undefined;
  } | null = null;

  if (atomic) {
    // Deep clone tiles
    const tilesClone = world.tiles.map(row => row.map(tile => ({ ...tile })));
    // Deep clone buildings including buffers and beltItems
    const buildingsClone: Record<string, BuildingState> = {};
    for (const [id, b] of Object.entries(world.buildings)) {
      buildingsClone[id] = {
        ...b,
        inputBuffer: { ...b.inputBuffer },
        outputBuffer: { ...b.outputBuffer },
        beltItems: b.beltItems.map(item => ({ ...item })),
        ...(b.lastSentTick !== undefined ? { lastSentTick: b.lastSentTick } : {}),
        ...(b.undergroundMode !== undefined ? { undergroundMode: b.undergroundMode } : {}),
        ...(b.undergroundTransit !== undefined
          ? { undergroundTransit: b.undergroundTransit.map(t => ({ ...t })) }
          : {}),
      };
    }
    snapshot = {
      tiles: tilesClone,
      buildings: buildingsClone,
      nextBuildingId: world.nextBuildingId,
      stockpile: world.stockpile ? { ...world.stockpile } : undefined,
      researchPoints: world.researchPoints,
      unlockedTechs: [...(world.unlockedTechs || [])],
      endlessResearch: world.endlessResearch ? { ...world.endlessResearch } : undefined,
    };
  }

  for (let i = 0; i < actions.length; i++) {
    const action = actions[i]!;
    let result: ActionResult;

    switch (action.kind) {
      case "place_building":
        result = placeBuilding(world, action.input);
        break;
      case "place_belt_line":
        result = placeBeltLine(world, action.input);
        break;
      case "remove_area":
        result = removeArea(world, action.input);
        break;
      case "set_recipe":
        result = setRecipe(world, action.input);
        break;
      default:
        result = { success: false, error: { code: "UNKNOWN_ACTION", message: `Unknown action kind ${(action as { kind: string }).kind}` } };
    }

    if (!result.success) {
      if (atomic && snapshot) {
        // Restore snapshot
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
      return {
        success: false,
        error: {
          code: "BATCH_FAILED",
          message: `Action ${i} failed`,
          details: { failedIndex: i, cause: (result as { error: ActionError }).error },
        },
      };
    }
  }

  return { success: true, worldTick: world.tick };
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

