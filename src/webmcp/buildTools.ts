// WebMCP mutate tool handlers wrapping src/sim/actions.ts
// Pure TypeScript - ZERO Phaser dependencies

import type {
  WorldState,
  ActionResult,
  AnyTechId,
  BuildingType,
  Direction,
  MaterialId,
  RecipeId,
  UndergroundMode,
  Tile,
  BuildingState,
  EndlessResearchState,
  RepairAllChanges,
} from "../sim/types";
import type { MutateToolName } from "./types";
import {
  PLACEABLE_BUILDING_TYPES,
  ALL_MATERIAL_IDS,
  ALL_RECIPE_IDS,
  ALL_TECH_IDS,
  DIRECTIONS,
  UNDERGROUND_MODES,
} from "./schemas";
import {
  placeBuilding,
  placeBeltLine,
  removeArea,
  setRecipe,
  rotateBuilding,
  repairAllBuildings,
  unlockTechAction,
} from "../sim/actions";

interface WorldSnapshot {
  tiles: Tile[][];
  buildings: Record<string, BuildingState>;
  nextBuildingId: number;
  stockpile: Partial<Record<MaterialId, number>> | undefined;
  researchPoints: number | undefined;
  unlockedTechs: string[];
  endlessResearch: EndlessResearchState | undefined;
}

function createWorldSnapshot(world: WorldState): WorldSnapshot {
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

function restoreWorldSnapshot(world: WorldState, snapshot: WorldSnapshot): void {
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

function isPlaceableBuildingType(type: string): type is Exclude<BuildingType, "hub"> {
  return (PLACEABLE_BUILDING_TYPES as readonly string[]).includes(type);
}

function isValidDirection(dir: unknown): dir is Direction {
  return typeof dir === "string" && (DIRECTIONS as readonly string[]).includes(dir);
}

function isValidRecipeId(id: unknown): id is RecipeId {
  return typeof id === "string" && (ALL_RECIPE_IDS as readonly string[]).includes(id);
}

function isValidMaterialId(id: unknown): id is MaterialId {
  return typeof id === "string" && (ALL_MATERIAL_IDS as readonly string[]).includes(id);
}

function isValidUndergroundMode(mode: unknown): mode is UndergroundMode {
  return typeof mode === "string" && (UNDERGROUND_MODES as readonly string[]).includes(mode);
}

function isValidTechId(id: unknown): id is AnyTechId {
  return typeof id === "string" && (ALL_TECH_IDS as readonly string[]).includes(id);
}

/**
 * Create build tool handlers for WebMCP mutate tools.
 * Wraps actions from src/sim/actions.ts with input validation and optional mutation callback.
 */
export function createBuildToolHandlers(
  getWorld: () => WorldState,
  onWorldMutated?: () => void
): Record<MutateToolName, (input: Record<string, unknown>) => ActionResult> {
  const handlePlaceBuilding = (input: Record<string, unknown>): ActionResult => {
    if (!input || typeof input !== "object") {
      return { success: false, error: { code: "INVALID_INPUT", message: "input must be an object" } };
    }

    const { x, y, type, direction, recipeId, filterMaterial, undergroundMode, replace } = input;

    if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "x and y must be integers" } };
    }
    if (typeof type !== "string") {
      return { success: false, error: { code: "INVALID_INPUT", message: "type must be a string" } };
    }
    if (type === "hub") {
      return {
        success: false,
        error: {
          code: "HUB_PROTECTED",
          message: "Cannot place additional hub buildings",
          details: { x, y, type },
        },
      };
    }
    if (!isPlaceableBuildingType(type)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Unknown building type: ${type}` } };
    }
    if (!isValidDirection(direction)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "direction must be N, E, S, or W" } };
    }
    if (recipeId !== undefined && !isValidRecipeId(recipeId)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Unknown recipe ID: ${String(recipeId)}` } };
    }
    if (filterMaterial !== undefined && !isValidMaterialId(filterMaterial)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Unknown material: ${String(filterMaterial)}` } };
    }
    if (undergroundMode !== undefined && !isValidUndergroundMode(undergroundMode)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "undergroundMode must be 'in' or 'out'" } };
    }
    if (replace !== undefined && typeof replace !== "boolean") {
      return { success: false, error: { code: "INVALID_INPUT", message: "replace must be a boolean" } };
    }

    const world = getWorld();
    const result = placeBuilding(world, {
      x,
      y,
      type,
      direction,
      recipeId,
      filterMaterial,
      undergroundMode,
      replace,
    });

    if (result.success) {
      world.webmcpActionCount = (world.webmcpActionCount ?? 0) + 1;
      onWorldMutated?.();
    }
    return result;
  };

  const handlePlaceBeltLine = (input: Record<string, unknown>): ActionResult => {
    if (!input || typeof input !== "object") {
      return { success: false, error: { code: "INVALID_INPUT", message: "input must be an object" } };
    }

    const { startX, startY, endX, endY, cornerFirst } = input;

    if (
      typeof startX !== "number" ||
      typeof startY !== "number" ||
      typeof endX !== "number" ||
      typeof endY !== "number" ||
      !Number.isInteger(startX) ||
      !Number.isInteger(startY) ||
      !Number.isInteger(endX) ||
      !Number.isInteger(endY)
    ) {
      return { success: false, error: { code: "INVALID_INPUT", message: "startX, startY, endX, endY must be integers" } };
    }

    if (cornerFirst !== undefined && cornerFirst !== "x" && cornerFirst !== "y") {
      return { success: false, error: { code: "INVALID_INPUT", message: "cornerFirst must be 'x' or 'y'" } };
    }

    const world = getWorld();
    const result = placeBeltLine(world, { startX, startY, endX, endY, cornerFirst });

    if (result.success) {
      world.webmcpActionCount = (world.webmcpActionCount ?? 0) + 1;
      onWorldMutated?.();
    }
    return result;
  };

  const handleRemoveArea = (input: Record<string, unknown>): ActionResult => {
    if (!input || typeof input !== "object") {
      return { success: false, error: { code: "INVALID_INPUT", message: "input must be an object" } };
    }

    const { x, y, width, height } = input;

    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      typeof width !== "number" ||
      typeof height !== "number" ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      !Number.isInteger(width) ||
      !Number.isInteger(height)
    ) {
      return { success: false, error: { code: "INVALID_INPUT", message: "x, y, width, height must be integers" } };
    }

    if (width < 0 || height < 0) {
      return { success: false, error: { code: "INVALID_INPUT", message: "width and height must be >= 0" } };
    }

    const world = getWorld();
    const result = removeArea(world, { x, y, width, height });

    if (result.success) {
      world.webmcpActionCount = (world.webmcpActionCount ?? 0) + 1;
      onWorldMutated?.();
    }
    return result;
  };

  const handleSetRecipe = (input: Record<string, unknown>): ActionResult => {
    if (!input || typeof input !== "object") {
      return { success: false, error: { code: "INVALID_INPUT", message: "input must be an object" } };
    }

    const { x, y, recipeId, filterMaterial, undergroundMode, repair } = input;

    if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "x and y must be integers" } };
    }
    if (recipeId !== undefined && !isValidRecipeId(recipeId)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Unknown recipe ID: ${String(recipeId)}` } };
    }
    if (filterMaterial !== undefined && filterMaterial !== null && !isValidMaterialId(filterMaterial)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Unknown material: ${String(filterMaterial)}` } };
    }
    if (undergroundMode !== undefined && !isValidUndergroundMode(undergroundMode)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "undergroundMode must be 'in' or 'out'" } };
    }
    if (repair !== undefined && typeof repair !== "boolean") {
      return { success: false, error: { code: "INVALID_INPUT", message: "repair must be a boolean" } };
    }

    const world = getWorld();
    const result = setRecipe(world, {
      x,
      y,
      recipeId,
      filterMaterial: filterMaterial === null ? null : filterMaterial,
      undergroundMode,
      repair,
    });

    if (result.success) {
      world.webmcpActionCount = (world.webmcpActionCount ?? 0) + 1;
      onWorldMutated?.();
    }
    return result;
  };

  const handleRotateBuilding = (input: Record<string, unknown>): ActionResult => {
    if (!input || typeof input !== "object") {
      return { success: false, error: { code: "INVALID_INPUT", message: "input must be an object" } };
    }

    const { x, y, direction } = input;

    if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "x and y must be integers" } };
    }
    if (direction !== undefined && !isValidDirection(direction)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "direction must be N, E, S, or W" } };
    }

    const world = getWorld();
    const result = rotateBuilding(world, { x, y, direction });

    if (result.success) {
      world.webmcpActionCount = (world.webmcpActionCount ?? 0) + 1;
      onWorldMutated?.();
    }
    return result;
  };

  const handleRepairAll = (input: Record<string, unknown>): ActionResult => {
    if (input !== undefined && (input === null || typeof input !== "object")) {
      return { success: false, error: { code: "INVALID_INPUT", message: "input must be an object" } };
    }

    const world = getWorld();
    const result = repairAllBuildings(world);

    const changes =
      result.success && result.changes && typeof result.changes === "object"
        ? (result.changes as RepairAllChanges)
        : { repairedCount: 0, skippedCount: 0, costSpent: {} };

    if (changes.repairedCount === 0 && changes.skippedCount > 0) {
      return {
        success: false,
        error: {
          code: "INSUFFICIENT_RESOURCES",
          message: "Insufficient stockpile to repair faulted buildings",
          details: changes,
        },
        worldTick: world.tick,
        changes,
      } as ActionResult;
    }

    if (result.success && changes.repairedCount > 0) {
      world.webmcpActionCount = (world.webmcpActionCount ?? 0) + 1;
      onWorldMutated?.();
    }
    return result;
  };

  const handleUnlockTech = (input: Record<string, unknown>): ActionResult => {
    if (!input || typeof input !== "object") {
      return { success: false, error: { code: "INVALID_INPUT", message: "input must be an object" } };
    }

    const techId = input.techId;

    if (typeof techId !== "string") {
      return { success: false, error: { code: "INVALID_INPUT", message: "techId must be a string" } };
    }

    if (!isValidTechId(techId)) {
      return { success: false, error: { code: "INVALID_TECH", message: `Unknown tech ID: ${techId}`, details: { techId } } };
    }

    const world = getWorld();
    const result = unlockTechAction(world, techId);

    if (result.success) {
      world.webmcpActionCount = (world.webmcpActionCount ?? 0) + 1;
      onWorldMutated?.();
    }
    return result;
  };

  const handleBatchActions = (input: Record<string, unknown>): ActionResult => {
    if (!input || typeof input !== "object") {
      return { success: false, error: { code: "INVALID_INPUT", message: "input must be an object" } };
    }

    const actions = input.actions;
    const atomic = input.atomic;

    if (!Array.isArray(actions)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "actions must be an array" } };
    }

    if (atomic !== undefined && typeof atomic !== "boolean") {
      return { success: false, error: { code: "INVALID_INPUT", message: "atomic must be a boolean" } };
    }

    const validatedActions: Array<{ kind: string; input: Record<string, unknown> }> = [];

    for (let i = 0; i < actions.length; i++) {
      const action = actions[i];
      if (action === null || typeof action !== "object") {
        return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i} must be an object` } };
      }
      const typedAction = action as Record<string, unknown>;
      if (typeof typedAction.kind !== "string") {
        return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i} missing kind` } };
      }
      if (!typedAction.input || typeof typedAction.input !== "object") {
        return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i} missing input` } };
      }
      const inp = typedAction.input as Record<string, unknown>;

      switch (typedAction.kind) {
        case "place_building": {
          const { x, y, type, direction, recipeId, filterMaterial, undergroundMode, replace } = inp;
          if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: x and y must be integers` } };
          }
          if (type === "hub") {
            return {
              success: false,
              error: {
                code: "HUB_PROTECTED",
                message: `Action ${i}: Cannot place additional hub buildings`,
                details: { x, y, type },
              },
            };
          }
          if (typeof type !== "string" || !isPlaceableBuildingType(type)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid type` } };
          }
          if (!isValidDirection(direction)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid direction` } };
          }
          if (recipeId !== undefined && !isValidRecipeId(recipeId)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid recipeId` } };
          }
          if (filterMaterial !== undefined && !isValidMaterialId(filterMaterial)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid filterMaterial` } };
          }
          if (undergroundMode !== undefined && !isValidUndergroundMode(undergroundMode)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid undergroundMode` } };
          }
          if (replace !== undefined && typeof replace !== "boolean") {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: replace must be a boolean` } };
          }
          break;
        }
        case "place_belt_line": {
          const { startX, startY, endX, endY, cornerFirst, direction } = inp;
          if (
            typeof startX !== "number" ||
            typeof startY !== "number" ||
            typeof endX !== "number" ||
            typeof endY !== "number" ||
            !Number.isInteger(startX) ||
            !Number.isInteger(startY) ||
            !Number.isInteger(endX) ||
            !Number.isInteger(endY)
          ) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: coordinates must be integers` } };
          }
          if (cornerFirst !== undefined && cornerFirst !== "x" && cornerFirst !== "y") {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: cornerFirst must be 'x' or 'y'` } };
          }
          if (direction !== undefined && !isValidDirection(direction)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid direction` } };
          }
          break;
        }
        case "remove_area": {
          const { x, y, width, height } = inp;
          if (
            typeof x !== "number" ||
            typeof y !== "number" ||
            typeof width !== "number" ||
            typeof height !== "number" ||
            !Number.isInteger(x) ||
            !Number.isInteger(y) ||
            !Number.isInteger(width) ||
            !Number.isInteger(height)
          ) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: x, y, width, height must be integers` } };
          }
          if (width < 0 || height < 0) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: width and height must be >= 0` } };
          }
          break;
        }
        case "set_recipe": {
          const { x, y, recipeId, filterMaterial, undergroundMode, repair } = inp;
          if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: x and y must be integers` } };
          }
          if (recipeId !== undefined && !isValidRecipeId(recipeId)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid recipeId` } };
          }
          if (filterMaterial !== undefined && filterMaterial !== null && !isValidMaterialId(filterMaterial)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid filterMaterial` } };
          }
          if (undergroundMode !== undefined && !isValidUndergroundMode(undergroundMode)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid undergroundMode` } };
          }
          if (repair !== undefined && typeof repair !== "boolean") {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: repair must be a boolean` } };
          }
          break;
        }
        case "rotate_building": {
          const { x, y, direction } = inp;
          if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: x and y must be integers` } };
          }
          if (direction !== undefined && !isValidDirection(direction)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid direction` } };
          }
          break;
        }
        case "unlock_tech": {
          const { techId } = inp;
          if (typeof techId !== "string") {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: techId must be a string` } };
          }
          if (!isValidTechId(techId)) {
            return { success: false, error: { code: "INVALID_TECH", message: `Action ${i}: unknown techId ${techId}`, details: { techId } } };
          }
          break;
        }
        default:
          return {
            success: false,
            error: { code: "INVALID_INPUT", message: `Action ${i}: unknown kind ${typedAction.kind}` },
          };
      }

      validatedActions.push({ kind: typedAction.kind, input: inp });
    }

    const world = getWorld();

    const executeBatchItem = (kind: string, inp: Record<string, unknown>): ActionResult => {
      switch (kind) {
        case "place_building":
          return placeBuilding(world, {
            x: inp.x as number,
            y: inp.y as number,
            type: inp.type as BuildingType,
            direction: inp.direction as Direction,
            recipeId: inp.recipeId as RecipeId | undefined,
            filterMaterial: inp.filterMaterial as MaterialId | undefined,
            undergroundMode: inp.undergroundMode as UndergroundMode | undefined,
            replace: inp.replace as boolean | undefined,
          });
        case "place_belt_line":
          return placeBeltLine(world, {
            startX: inp.startX as number,
            startY: inp.startY as number,
            endX: inp.endX as number,
            endY: inp.endY as number,
            cornerFirst: inp.cornerFirst as "x" | "y" | undefined,
            direction: inp.direction as Direction | undefined,
          });
        case "remove_area":
          return removeArea(world, {
            x: inp.x as number,
            y: inp.y as number,
            width: inp.width as number,
            height: inp.height as number,
          });
        case "set_recipe":
          return setRecipe(world, {
            x: inp.x as number,
            y: inp.y as number,
            recipeId: inp.recipeId as RecipeId | undefined,
            filterMaterial: inp.filterMaterial as MaterialId | null | undefined,
            undergroundMode: inp.undergroundMode as UndergroundMode | undefined,
            repair: inp.repair as boolean | undefined,
          });
        case "rotate_building":
          return rotateBuilding(world, {
            x: inp.x as number,
            y: inp.y as number,
            direction: inp.direction as Direction | undefined,
          });
        case "unlock_tech":
          return unlockTechAction(world, inp.techId as AnyTechId);
        default:
          return {
            success: false,
            error: { code: "UNKNOWN_ACTION", message: `Unknown action kind ${kind}` },
          };
      }
    };

    if (atomic === true) {
      const snapshot = createWorldSnapshot(world);
      const results: ActionResult[] = [];

      for (let i = 0; i < validatedActions.length; i++) {
        const action = validatedActions[i]!;
        const res = executeBatchItem(action.kind, action.input);
        results.push(res);

        if (!res.success) {
          restoreWorldSnapshot(world, snapshot);
          return {
            success: false,
            error: {
              code: "BATCH_FAILED",
              message: `Action ${i} failed`,
              details: { failedIndex: i, cause: res.error },
            },
          };
        }
      }

      if (validatedActions.length > 0) {
        world.webmcpActionCount = (world.webmcpActionCount ?? 0) + 1;
        onWorldMutated?.();
      }

      return {
        success: true,
        worldTick: world.tick,
        changes: {
          succeededCount: validatedActions.length,
          failedCount: 0,
          results,
        },
      };
    }

    // Non-atomic mode: execute all actions without aborting on failure
    const results: ActionResult[] = [];
    let succeededCount = 0;
    let failedCount = 0;

    for (let i = 0; i < validatedActions.length; i++) {
      const action = validatedActions[i]!;
      const res = executeBatchItem(action.kind, action.input);
      results.push(res);
      if (res.success) {
        succeededCount++;
      } else {
        failedCount++;
      }
    }

    if (succeededCount > 0) {
      world.webmcpActionCount = (world.webmcpActionCount ?? 0) + 1;
      onWorldMutated?.();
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
      } as ActionResult;
    }

    return {
      success: true,
      worldTick: world.tick,
      changes: { succeededCount, failedCount, results },
    };
  };

  return {
    place_building: handlePlaceBuilding,
    place_belt_line: handlePlaceBeltLine,
    remove_area: handleRemoveArea,
    set_recipe: handleSetRecipe,
    rotate_building: handleRotateBuilding,
    repair_all: handleRepairAll,
    batch_actions: handleBatchActions,
    unlock_tech: handleUnlockTech,
  };
}
