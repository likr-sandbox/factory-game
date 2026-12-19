// Manual input controller for gameplay tool state and action dispatchers
import type {
  WorldState,
  Direction,
  BuildingState,
  RecipeId,
  MaterialId,
  ActionResult,
  ActionError,
  BuildingType,
  BuildingVariantId,
  OutputSplitMode,
  UndergroundMode,
  UpgradeLevel,
} from "../sim/types";
import {
  placeBuilding,
  placeBeltLine,
  removeArea,
  setRecipe,
  rotateBuilding,
  upgradeBuilding,
  inferUndergroundMode,
  resolveBuildingAt,
  resolveTerminalBeltDirection,
} from "../sim/actions";
import { isHubTile, getTile, inBounds } from "../sim/world";
import { RECIPE_CATALOG, MATERIAL_CATALOG, getBeltCapacity, getDismantleDeduction } from "../sim/catalog";
import { isRecipeUnlocked, isBuildingUnlocked } from "../sim/progression";
import {
  DEFAULT_VARIANT_ID,
  getBuildingFootprint,
  getFootprintTiles,
  getRequiredTechForVariant,
  isValidVariantForType,
  isVariantTechUnlocked,
  normalizeVariantId,
  supportsOutputSplit,
} from "../sim/variants";
import {
  getBuildingUpgradeLevel,
  getTotalBuildingCost,
  getUpgradeCostBetween,
  isBuildingUpgradeable,
  normalizeUpgradeLevel,
} from "../sim/upgrades";

export type InputMode = "place" | "pan" | "demolish" | "inspect";
export type PlacementValidity = "valid" | "replace" | "invalid";

export interface InputState {
  mode: InputMode;
  selectedBuilding: Exclude<BuildingType, "hub"> | null;
  selectedVariant?: Partial<Record<Exclude<BuildingType, "hub">, BuildingVariantId>>;
  selectedUpgradeLevel?: UpgradeLevel;
  selectedOutputSplit?: OutputSplitMode;
  direction: Direction;
  selectedRecipe: RecipeId | null;
  selectedFilter: MaterialId | null;
  selectedUndergroundMode?: UndergroundMode | null;
  eyedropPending?: boolean;
  touchDragEnabled?: boolean;
  inspectedCoord: { x: number; y: number } | null;
  cornerFirst: "x" | "y";
  isDraggingBelt: boolean;
  dragStartX: number | null;
  dragStartY: number | null;
  isDraggingDemolish: boolean;
  demolishStartX: number | null;
  demolishStartY: number | null;
}

export interface DemolishRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const initialState: InputState = {
  mode: "place",
  selectedBuilding: "belt",
  selectedVariant: {},
  selectedUpgradeLevel: 1,
  selectedOutputSplit: "balanced",
  direction: "E",
  selectedRecipe: "iron_plate",
  selectedFilter: null,
  selectedUndergroundMode: null,
  eyedropPending: false,
  touchDragEnabled: false,
  inspectedCoord: null,
  cornerFirst: "x",
  isDraggingBelt: false,
  dragStartX: null,
  dragStartY: null,
  isDraggingDemolish: false,
  demolishStartX: null,
  demolishStartY: null,
};

export function createInputState(): InputState {
  return {
    ...initialState,
    selectedVariant: {},
  };
}

export function getSelectedVariant(
  state: InputState,
  buildingType: Exclude<BuildingType, "hub"> | null = state.selectedBuilding
): BuildingVariantId {
  if (!buildingType) return DEFAULT_VARIANT_ID;
  return normalizeVariantId(state.selectedVariant?.[buildingType]);
}

export function setSelectedVariant(
  state: InputState,
  buildingType: Exclude<BuildingType, "hub">,
  variantId: BuildingVariantId
): void {
  state.selectedVariant ??= {};
  state.selectedVariant[buildingType] = normalizeVariantId(variantId);
}

export function getSelectedOutputSplit(state: InputState): OutputSplitMode {
  return state.selectedOutputSplit ?? "balanced";
}

export function setSelectedOutputSplit(state: InputState, mode: OutputSplitMode): void {
  state.selectedOutputSplit = mode;
}

export function getSelectedUpgradeLevel(state: InputState): UpgradeLevel {
  return normalizeUpgradeLevel(state.selectedUpgradeLevel);
}

export function setSelectedUpgradeLevel(state: InputState, level: UpgradeLevel): void {
  state.selectedUpgradeLevel = normalizeUpgradeLevel(level);
}

export function upgradeBuildingAt(
  world: WorldState,
  x: number,
  y: number,
  targetLevel?: UpgradeLevel
): ActionResult {
  return upgradeBuilding(world, { x, y, ...(targetLevel !== undefined ? { targetLevel } : {}) });
}

export function rotateDirection(dir: Direction): Direction {
  switch (dir) {
    case "N": return "E";
    case "E": return "S";
    case "S": return "W";
    case "W": return "N";
  }
}

export function rotateCounterClockwise(dir: Direction): Direction {
  switch (dir) {
    case "N": return "W";
    case "W": return "S";
    case "S": return "E";
    case "E": return "N";
  }
}

export function rotateBuildingAt(world: WorldState, x: number, y: number): ActionResult {
  return rotateBuilding(world, { x, y });
}

/**
 * Get the default unlocked recipe for a building type
 */
function getDefaultRecipeForBuilding(building: "smelter" | "assembler"): RecipeId {
  return building === "smelter" ? "iron_plate" : "iron_gear";
}

export function handleTileClick(
  world: WorldState,
  state: InputState,
  x: number,
  y: number
): ActionResult {
  if (state.eyedropPending) {
    const ok = eyedropAt(world, state, x, y);
    state.eyedropPending = false;
    return ok
      ? { success: true, worldTick: world.tick }
      : { success: false, error: { code: "NO_BUILDING", message: "No copyable building at tile", details: { x, y } } };
  }
  if (state.mode === "place" && state.selectedBuilding) {
    let recipe: RecipeId | undefined = undefined;
    if (state.selectedBuilding === "smelter" || state.selectedBuilding === "assembler") {
      // Check if selectedRecipe matches the building type
      const candidateRecipe = state.selectedRecipe;
      if (candidateRecipe) {
        const recipeEntry = RECIPE_CATALOG[candidateRecipe];
        const isMatchingType = recipeEntry?.building === state.selectedBuilding;
        const isUnlocked = isRecipeUnlocked(world, candidateRecipe);
        
        if (isMatchingType && isUnlocked) {
          recipe = candidateRecipe;
        } else {
          // Auto-apply default unlocked recipe for this building type
          recipe = getDefaultRecipeForBuilding(state.selectedBuilding);
        }
      } else {
        recipe = getDefaultRecipeForBuilding(state.selectedBuilding);
      }
    }
    const filter = state.selectedBuilding === "splitter" || state.selectedBuilding === "filter_splitter"
      ? state.selectedFilter ?? undefined
      : undefined;
    const variantId = getSelectedVariant(state, state.selectedBuilding);
    const outputSplit = supportsOutputSplit({ type: state.selectedBuilding, variantId })
      ? getSelectedOutputSplit(state)
      : undefined;
    let undergroundMode: UndergroundMode | undefined = undefined;
    if (state.selectedBuilding === "underground_belt") {
      if (state.selectedUndergroundMode != null) {
        undergroundMode = state.selectedUndergroundMode;
      } else if (Number.isInteger(x) && Number.isInteger(y)) {
        const existingBuilding = resolveBuildingAt(world, x, y);
        if (existingBuilding?.type === "underground_belt") {
          undergroundMode = undefined;
        } else {
          undergroundMode = inferUndergroundMode(world, x, y, state.direction, variantId);
        }
      }
    }
    const upgradeLevel = isBuildingUpgradeable(state.selectedBuilding)
      ? getSelectedUpgradeLevel(state)
      : 1;
    return placeBuilding(world, {
      x, y,
      type: state.selectedBuilding,
      variantId,
      ...(upgradeLevel > 1 ? { upgradeLevel } : {}),
      direction: state.direction,
      recipeId: recipe,
      filterMaterial: filter,
      undergroundMode,
      ...(outputSplit !== undefined ? { outputSplit } : {}),
    });
  } else if (state.mode === "demolish") {
    return removeArea(world, { x, y, width: 1, height: 1 });
  } else if (state.mode === "pan") {
    const building = resolveBuildingAt(world, x, y);
    if (building) {
      state.inspectedCoord = { x, y };
    } else {
      state.inspectedCoord = null;
    }
    return { success: true, worldTick: world.tick };
  } else if (state.mode === "inspect") {
    state.inspectedCoord = { x, y };
    return { success: true, worldTick: world.tick };
  }
  return { success: false, error: { code: "INVALID_MODE", message: "No action for mode" } };
}

export function startBeltDrag(state: InputState, x: number, y: number): void {
  state.isDraggingBelt = true;
  state.dragStartX = x;
  state.dragStartY = y;
}

export function endBeltDrag(world: WorldState, state: InputState, endX: number, endY: number): ActionResult {
  if (!state.isDraggingBelt || state.dragStartX === null || state.dragStartY === null) {
    return { success: false, error: { code: "NO_DRAG", message: "No active drag" } };
  }
  const upgradeLevel = getSelectedUpgradeLevel(state);
  const result = placeBeltLine(world, {
    startX: state.dragStartX,
    startY: state.dragStartY,
    endX,
    endY,
    cornerFirst: state.cornerFirst,
    direction: state.direction,
    variantId: getSelectedVariant(state, "belt"),
    ...(upgradeLevel > 1 ? { upgradeLevel } : {}),
  });
  state.isDraggingBelt = false;
  state.dragStartX = null;
  state.dragStartY = null;
  return result;
}

export function cancelBeltDrag(state: InputState): void {
  state.isDraggingBelt = false;
  state.dragStartX = null;
  state.dragStartY = null;
  state.touchDragEnabled = false;
}

export function flipCornerFirst(state: InputState): "x" | "y" {
  state.cornerFirst = state.cornerFirst === "x" ? "y" : "x";
  return state.cornerFirst;
}

export function computeDemolishRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): DemolishRect {
  const minX = Math.min(x1, x2);
  const minY = Math.min(y1, y2);
  const maxX = Math.max(x1, x2);
  const maxY = Math.max(y1, y2);
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

export function demolishDragStart(state: InputState, x: number, y: number): void {
  state.isDraggingDemolish = true;
  state.demolishStartX = x;
  state.demolishStartY = y;
}

export function demolishDragEnd(
  world: WorldState,
  state: InputState,
  endX: number,
  endY: number
): ActionResult {
  if (
    !state.isDraggingDemolish ||
    state.demolishStartX === null ||
    state.demolishStartY === null
  ) {
    return { success: false, error: { code: "NO_DRAG", message: "No active demolish drag" } };
  }
  const rect = computeDemolishRect(state.demolishStartX, state.demolishStartY, endX, endY);
  const result = removeArea(world, rect);
  state.isDraggingDemolish = false;
  state.demolishStartX = null;
  state.demolishStartY = null;
  return result;
}

export function cancelDemolishDrag(state: InputState): void {
  state.isDraggingDemolish = false;
  state.demolishStartX = null;
  state.demolishStartY = null;
  state.touchDragEnabled = false;
}

export function eyedropAt(
  world: WorldState,
  state: InputState,
  x: number,
  y: number
): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(y) || !inBounds(world, x, y)) {
    return false;
  }
  if (isHubTile(world, x, y)) {
    return false;
  }

  const building: BuildingState | undefined = resolveBuildingAt(world, x, y);
  if (!building || building.type === "hub") {
    return false;
  }

  cancelBeltDrag(state);
  cancelDemolishDrag(state);

  const variantId = normalizeVariantId(building.variantId);
  state.mode = "place";
  state.selectedBuilding = building.type;
  setSelectedVariant(state, building.type, variantId);
  setSelectedUpgradeLevel(
    state,
    isBuildingUpgradeable(building.type) ? getBuildingUpgradeLevel(building) : 1
  );
  if (supportsOutputSplit(building) || building.outputSplit !== undefined) {
    setSelectedOutputSplit(state, building.outputSplit ?? "balanced");
  }
  state.direction = building.direction;
  state.selectedRecipe = building.recipeId ?? null;
  state.selectedFilter = building.filterMaterial ?? null;
  state.selectedUndergroundMode =
    building.type === "underground_belt" ? (building.undergroundMode ?? null) : null;
  state.eyedropPending = false;

  return true;
}

export function applyRecipe(world: WorldState, x: number, y: number, recipeId: RecipeId): ActionResult {
  return setRecipe(world, { x, y, recipeId });
}

export function repairBuilding(world: WorldState, x: number, y: number): ActionResult {
  return setRecipe(world, { x, y, repair: true });
}

// ============================================================================
// Placement Helper Functions
// ============================================================================

/**
 * Determine placement validity status ("valid" | "replace" | "invalid") and optional error
 * symmetrically with placeBuilding smart replacement and net stockpile cost rules.
 */
export function getPlacementStatus(
  world: WorldState,
  state: InputState,
  x: number,
  y: number
): { status: PlacementValidity; error?: ActionError } {
  const buildingType = state.selectedBuilding;
  if (!buildingType) {
    return { status: "invalid", error: { code: "NO_BUILDING_SELECTED", message: "No building selected" } };
  }

  // Validate coordinates are integers
  if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
    return { status: "invalid", error: { code: "INVALID_INPUT", message: `x and y must be integers`, details: { x, y } } };
  }

  const variantId = getSelectedVariant(state, buildingType);
  if (!isValidVariantForType(buildingType, variantId)) {
    return { status: "invalid", error: { code: "INVALID_INPUT", message: `Unknown variantId "${variantId}" for ${buildingType}`, details: { x, y, type: buildingType, variantId } } };
  }

  const newFootprint = getBuildingFootprint(buildingType, variantId);
  const footprintCoords = getFootprintTiles(x, y, buildingType, variantId);

  // Check bounds across full footprint
  for (const fc of footprintCoords) {
    if (!inBounds(world, fc.x, fc.y)) {
      return { status: "invalid", error: { code: "OUT_OF_BOUNDS", message: `Position (${fc.x},${fc.y}) is out of bounds`, details: { x: fc.x, y: fc.y } } };
    }
  }

  // Check terrain (only grass allowed) across full footprint
  for (const fc of footprintCoords) {
    const t = getTile(world, fc.x, fc.y)!;
    if (t.terrain === "water" || t.terrain === "rock") {
      return { status: "invalid", error: { code: "INVALID_TERRAIN", message: `Cannot place on ${t.terrain}`, details: { x: fc.x, y: fc.y, terrain: t.terrain } } };
    }
  }

  // Check hub type (cannot place on hub tiles) - check BEFORE occupied check
  for (const fc of footprintCoords) {
    if (isHubTile(world, fc.x, fc.y)) {
      return { status: "invalid", error: { code: "HUB_PROTECTED", message: `Cannot place on hub tile`, details: { x: fc.x, y: fc.y } } };
    }
  }

  // Check if building type and variant are unlocked
  if (!isBuildingUnlocked(world, buildingType)) {
    return { status: "invalid", error: { code: "TECH_LOCKED", message: `Building type ${buildingType} is not unlocked`, details: { x, y, type: buildingType } } };
  }
  if (!isVariantTechUnlocked(world, buildingType, variantId)) {
    const requiredTech = getRequiredTechForVariant(buildingType, variantId);
    return {
      status: "invalid",
      error: {
        code: "VARIANT_LOCKED",
        message: `Variant "${buildingType}:${variantId}" requires technology "${requiredTech}"`,
        details: { type: buildingType, variantId, requiredTech },
      },
    };
  }

  // Miner must cover at least 1 deposit with remaining > 0
  if (buildingType === "miner") {
    const hasDeposit = footprintCoords.some((fc) => {
      const ft = getTile(world, fc.x, fc.y);
      return Boolean(ft?.deposit && ft.deposit.remaining > 0);
    });
    if (!hasDeposit) {
      return { status: "invalid", error: { code: "NO_DEPOSIT", message: `Miner requires a deposit with remaining > 0`, details: { x, y } } };
    }
  }

  // Smelter/assembler require valid recipeId
  let recipeId: RecipeId | undefined = undefined;
  if (buildingType === "smelter" || buildingType === "assembler") {
    if (state.selectedRecipe) {
      const candidateRecipe = state.selectedRecipe;
      const recipeEntry = RECIPE_CATALOG[candidateRecipe];
      const isMatchingType = recipeEntry?.building === buildingType;
      const isUnlocked = isRecipeUnlocked(world, candidateRecipe);

      if (isMatchingType && isUnlocked) {
        recipeId = candidateRecipe;
      } else {
        recipeId = getDefaultRecipeForBuilding(buildingType);
      }
    } else {
      recipeId = getDefaultRecipeForBuilding(buildingType);
    }

    if (!recipeId) {
      return { status: "invalid", error: { code: "MISSING_RECIPE", message: `${buildingType} requires a recipeId`, details: { x, y, type: buildingType } } };
    }

    // Validate recipe belongs to correct building type
    const recipe = RECIPE_CATALOG[recipeId];
    if (recipe && recipe.building !== buildingType) {
      return { status: "invalid", error: { code: "INVALID_RECIPE", message: `Recipe ${recipeId} is for ${recipe.building}, not ${buildingType}`, details: { x, y, recipeId, type: buildingType } } };
    }

    // Check if recipe is unlocked
    if (!isRecipeUnlocked(world, recipeId)) {
      return { status: "invalid", error: { code: "TECH_LOCKED", message: `Recipe ${recipeId} is not unlocked`, details: { x, y, recipeId } } };
    }
  }

  // Validate filterMaterial if provided for filter_splitter
  if (buildingType === "filter_splitter" && state.selectedFilter != null) {
    if (!Object.prototype.hasOwnProperty.call(MATERIAL_CATALOG, state.selectedFilter)) {
      return { status: "invalid", error: { code: "INVALID_INPUT", message: `Unknown material: ${state.selectedFilter}`, details: { x, y, filterMaterial: state.selectedFilter } } };
    }
  }

  // Validate undergroundMode if provided
  if (buildingType === "underground_belt") {
    const ugMode = state.selectedUndergroundMode;
    if (ugMode !== undefined && ugMode !== null && ugMode !== "in" && ugMode !== "out") {
      return { status: "invalid", error: { code: "INVALID_INPUT", message: `Invalid undergroundMode: ${ugMode}`, details: { x, y, undergroundMode: ugMode } } };
    }
  }

  // Check if occupied by existing building(s) across footprint -> smart replacement matrix & net cost
  const intersecting = new Map<string, BuildingState>();
  for (const fc of footprintCoords) {
    const ft = getTile(world, fc.x, fc.y)!;
    if (ft.buildingId !== null) {
      const b = world.buildings[ft.buildingId];
      if (!b) {
        return { status: "invalid", error: { code: "OCCUPIED", message: `Tile (${fc.x},${fc.y}) already has building ${ft.buildingId}`, details: { x: fc.x, y: fc.y, buildingId: ft.buildingId } } };
      }
      intersecting.set(b.id, b);
    }
  }

  if (intersecting.size > 1) {
    return {
      status: "invalid",
      error: {
        code: "SIZE_MISMATCH_ON_REPLACE",
        message: `Cannot replace multiple existing buildings with ${buildingType}:${variantId}`,
        details: { x, y, intersectingIds: Array.from(intersecting.keys()) },
      },
    };
  }

  if (intersecting.size === 1) {
    const existing = intersecting.values().next().value!;
    if (existing.type === "hub") {
      return { status: "invalid", error: { code: "OCCUPIED", message: `Tile (${x},${y}) already has building ${existing.id}`, details: { x, y, buildingId: existing.id } } };
    }

    const existingFootprint = getBuildingFootprint(existing.type, existing.variantId);
    if (
      existingFootprint.width !== newFootprint.width ||
      existingFootprint.height !== newFootprint.height ||
      existing.x !== x ||
      existing.y !== y
    ) {
      return {
        status: "invalid",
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

    const isSameType = existing.type === buildingType;
    const isBeltToNonHub = existing.type === "belt" && buildingType !== "belt" && newFootprint.width === 1 && newFootprint.height === 1;
    const isBidirectionalPair =
      (existing.type === "splitter" && buildingType === "filter_splitter") ||
      (existing.type === "filter_splitter" && buildingType === "splitter") ||
      (existing.type === "underground_belt" && buildingType === "belt") ||
      (existing.type === "belt" && buildingType === "underground_belt");

    if (!isSameType && !isBeltToNonHub && !isBidirectionalPair) {
      return { status: "invalid", error: { code: "OCCUPIED", message: `Tile (${x},${y}) already has building ${existing.id}`, details: { x, y, buildingId: existing.id } } };
    }

    const existingVariant = normalizeVariantId(existing.variantId);
    const targetUpgradeLevel = isBuildingUpgradeable(buildingType)
      ? getSelectedUpgradeLevel(state)
      : 1;
    if (isSameType && existingVariant === variantId) {
      if (
        buildingType === "underground_belt" &&
        state.selectedUndergroundMode === "out" &&
        (existing.undergroundMode ?? "in") !== "out" &&
        (existing.undergroundTransit?.length ?? 0) > 0
      ) {
        return {
          status: "invalid",
          error: {
            code: "INVALID_STATE",
            message: `Cannot switch underground_belt to 'out' while items are in transit`,
            details: { x, y, transitCount: existing.undergroundTransit!.length },
          },
        };
      }
      const existingLevel = getBuildingUpgradeLevel(existing);
      if (targetUpgradeLevel > 1 && targetUpgradeLevel < existingLevel) {
        return {
          status: "invalid",
          error: {
            code: "INVALID_STATE",
            message: `Cannot downgrade ${buildingType} from Lv.${existingLevel} to Lv.${targetUpgradeLevel}`,
            details: { x, y, currentLevel: existingLevel, targetLevel: targetUpgradeLevel },
          },
        };
      }
      if (targetUpgradeLevel > existingLevel) {
        if (existing.faulted) {
          return {
            status: "invalid",
            error: {
              code: "INVALID_STATE",
              message: `Cannot upgrade faulted ${buildingType}; repair first`,
              details: { x, y, type: buildingType },
            },
          };
        }
        const incCost = getUpgradeCostBetween(buildingType, variantId, existingLevel, targetUpgradeLevel);
        const missingUpg: Partial<Record<MaterialId, number>> = {};
        for (const [mat, amount] of Object.entries(incCost)) {
          if (amount === undefined || amount <= 0) continue;
          const matId = mat as MaterialId;
          const available = world.stockpile?.[matId] ?? 0;
          if (available < amount) {
            missingUpg[matId] = amount - available;
          }
        }
        if (Object.keys(missingUpg).length > 0) {
          return {
            status: "invalid",
            error: {
              code: "INSUFFICIENT_RESOURCES",
              message: `Insufficient resources to upgrade ${buildingType} to Lv.${targetUpgradeLevel}`,
              details: { type: buildingType, missing: missingUpg },
            },
          };
        }
      }
      return { status: "replace" };
    }

    // Rule 2: underground_belt -> belt transit safety
    if (
      existing.type === "underground_belt" &&
      buildingType === "belt" &&
      (existing.undergroundTransit?.length ?? 0) > 0
    ) {
      return {
        status: "invalid",
        error: {
          code: "INVALID_STATE",
          message: `Cannot replace underground_belt while items are in transit`,
          details: { x, y, transitCount: existing.undergroundTransit!.length },
        },
      };
    }

    // Rules 1 & 2: net cost validation against stockpile (deduct repair/thermal cost if faulted/high-heat)
    const refund = getTotalBuildingCost(existing.type, existing.variantId, existing.upgradeLevel);
    const repairDeduction = getDismantleDeduction(existing);
    const newCost = getTotalBuildingCost(buildingType, variantId, targetUpgradeLevel);
    const missing: Partial<Record<MaterialId, number>> = {};
    const mats = new Set([...Object.keys(refund), ...Object.keys(newCost)]);
    for (const mat of mats) {
      const matId = mat as MaterialId;
      const refundAmt = Math.max(0, (refund[matId] ?? 0) - (repairDeduction[matId] ?? 0));
      const netDelta = (newCost[matId] ?? 0) - refundAmt;
      if (netDelta > 0) {
        const available = world.stockpile?.[matId] ?? 0;
        if (available < netDelta) {
          missing[matId] = netDelta - available;
        }
      }
    }
    if (Object.keys(missing).length > 0) {
      return {
        status: "invalid",
        error: {
          code: "INSUFFICIENT_RESOURCES",
          message: `Insufficient resources to replace ${existing.type} with ${buildingType}`,
          details: { type: buildingType, missing },
        },
      };
    }

    return { status: "replace" };
  }

  // Empty tile(s): check stockpile cost
  const targetUpgradeLevel = isBuildingUpgradeable(buildingType)
    ? getSelectedUpgradeLevel(state)
    : 1;
  const cost = getTotalBuildingCost(buildingType, variantId, targetUpgradeLevel);
  const missing: Partial<Record<MaterialId, number>> = {};
  for (const [mat, amount] of Object.entries(cost)) {
    if (amount === undefined || amount <= 0) continue;
    const matId = mat as MaterialId;
    const available = world.stockpile?.[matId] ?? 0;
    if (available < amount) {
      missing[matId] = amount - available;
    }
  }
  if (Object.keys(missing).length > 0) {
    return {
      status: "invalid",
      error: {
        code: "INSUFFICIENT_RESOURCES",
        message: `Insufficient resources to place ${buildingType}`,
        details: { type: buildingType, missing },
      },
    };
  }

  return { status: "valid" };
}

/**
 * Check if a building can be placed (or smartly replaced) at the given coordinates.
 */
export function canPlaceBuildingAt(
  world: WorldState,
  state: InputState,
  x: number,
  y: number
): ActionResult {
  const { status, error } = getPlacementStatus(world, state, x, y);
  if (status === "valid" || status === "replace") {
    return { success: true, worldTick: world.tick };
  }
  return {
    success: false,
    error: error ?? { code: "INVALID_INPUT", message: "Invalid placement" },
  };
}

/**
 * Path tile validity status for belt preview
 */
export interface BeltPathTile {
  x: number;
  y: number;
  valid: boolean;
  direction?: Direction;
  error?: { code: string; message: string };
}

/**
 * Compute L-shaped belt path preview from start to end coordinates.
 * Returns the same Manhattan L-shape path as placeBeltLine with per-tile validation
 * and corner/terminal belt directions matching placeBeltLine.
 * cornerFirst determines which axis to traverse first ("x" or "y").
 */
export function computeBeltPreviewPath(
  world: WorldState,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  cornerFirstOrState: "x" | "y" | InputState = "x"
): { path: BeltPathTile[]; valid: boolean } {
  const cornerFirst: "x" | "y" =
    typeof cornerFirstOrState === "string"
      ? cornerFirstOrState
      : cornerFirstOrState.cornerFirst;
  const inputDirection: Direction =
    typeof cornerFirstOrState === "string"
      ? "E"
      : cornerFirstOrState.direction;

  // Validate all coordinates are integers
  if (typeof startX !== "number" || typeof startY !== "number" || typeof endX !== "number" || typeof endY !== "number" ||
      !Number.isInteger(startX) || !Number.isInteger(startY) || !Number.isInteger(endX) || !Number.isInteger(endY)) {
    return { 
      path: [], 
      valid: false 
    };
  }

  // Compute L-shaped path using Manhattan distance (same logic as placeBeltLine)
  const path: { x: number; y: number }[] = [];
  
  let curX = startX;
  let curY = startY;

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

  // Validate each tile in the path and compute corner/terminal directions
  const tiledPath: BeltPathTile[] = path.map(({ x, y }, i) => {
    let direction: Direction;
    if (i < path.length - 1) {
      const next = path[i + 1]!;
      const dx = next.x - x;
      const dy = next.y - y;
      if (dx === 1) direction = "E";
      else if (dx === -1) direction = "W";
      else if (dy === 1) direction = "S";
      else direction = "N";
    } else if (i > 0) {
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
      direction = inputDirection;
    }

    // Check bounds
    if (!inBounds(world, x, y)) {
      return { x, y, valid: false, direction, error: { code: "OUT_OF_BOUNDS", message: `Position (${x},${y}) is out of bounds` } };
    }

    const tile = getTile(world, x, y)!;

    // Check hub type - check BEFORE occupied check
    if (isHubTile(world, x, y)) {
      return { x, y, valid: false, direction, error: { code: "HUB_PROTECTED", message: `Cannot place on hub tile` } };
    }

    // Check terrain
    if (tile.terrain === "water" || tile.terrain === "rock") {
      return { x, y, valid: false, direction, error: { code: "INVALID_TERRAIN", message: `Cannot place on ${tile.terrain}` } };
    }

    // Check if occupied by existing building (existing belts allow in-place direction/variant/upgrade update)
    if (tile.buildingId !== null) {
      const existing = world.buildings[tile.buildingId];
      if (existing?.type === "belt") {
        if (typeof cornerFirstOrState !== "string") {
          const selectedVar = getSelectedVariant(cornerFirstOrState, "belt");
          const selectedLvl = getSelectedUpgradeLevel(cornerFirstOrState);
          const existingVar = normalizeVariantId(existing.variantId);
          const existingLvl = getBuildingUpgradeLevel(existing);
          const variantChanging = existingVar !== selectedVar;
          if (!variantChanging && selectedLvl > 1 && selectedLvl < existingLvl) {
            return {
              x,
              y,
              valid: false,
              direction,
              error: {
                code: "INVALID_STATE",
                message: `Cannot downgrade belt at (${x},${y}) from Lv.${existingLvl} to Lv.${selectedLvl}`,
              },
            };
          }
          if (variantChanging) {
            const targetCap = getBeltCapacity({
              type: "belt",
              variantId: selectedVar,
              upgradeLevel: selectedLvl,
            });
            if (existing.beltItems.length > targetCap) {
              return {
                x,
                y,
                valid: false,
                direction,
                error: {
                  code: "INVALID_STATE",
                  message: `Cannot switch belt variant at (${x},${y}) while ${existing.beltItems.length} items exceed target capacity ${targetCap}`,
                },
              };
            }
          }
        }
        return { x, y, valid: true, direction };
      }
      return { x, y, valid: false, direction, error: { code: "OCCUPIED", message: `Tile (${x},${y}) is occupied by building ${tile.buildingId}` } };
    }

    return { x, y, valid: true, direction };
  });

  const allValid = tiledPath.every(tile => tile.valid);

  return { path: tiledPath, valid: allValid };
}
