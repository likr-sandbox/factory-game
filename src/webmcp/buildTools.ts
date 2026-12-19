// WebMCP mutate tool handlers wrapping src/sim/actions.ts
// Pure TypeScript - ZERO Phaser dependencies

import type {
  WorldState,
  ActionResult,
  AnyTechId,
  BuildingType,
  BuildingVariantId,
  Direction,
  MaterialId,
  OutputSplitMode,
  RecipeId,
  UndergroundMode,
  UpgradeLevel,
  RepairAllChanges,
  BatchActionItem,
} from "../sim/types";
import type { MutateToolName } from "./types";
import {
  PLACEABLE_BUILDING_TYPES,
  ALL_MATERIAL_IDS,
  ALL_RECIPE_IDS,
  ALL_TECH_IDS,
  ALL_VARIANT_IDS,
  DIRECTIONS,
  OUTPUT_SPLIT_MODES,
  UNDERGROUND_MODES,
  UPGRADE_LEVELS,
  TARGET_UPGRADE_LEVELS,
} from "./schemas";
import {
  placeBuilding,
  placeBeltLine,
  removeArea,
  setRecipe,
  rotateBuilding,
  repairAllBuildings,
  unlockTechAction,
  batchActions,
} from "../sim/actions";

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

function isValidOutputSplitMode(mode: unknown): mode is OutputSplitMode {
  return typeof mode === "string" && (OUTPUT_SPLIT_MODES as readonly string[]).includes(mode);
}

function isValidVariantId(id: unknown): id is BuildingVariantId {
  return typeof id === "string" && (ALL_VARIANT_IDS as readonly string[]).includes(id);
}

function isValidTechId(id: unknown): id is AnyTechId {
  return typeof id === "string" && (ALL_TECH_IDS as readonly string[]).includes(id);
}

function isValidUpgradeLevelValue(level: unknown): level is UpgradeLevel {
  return typeof level === "number" && (UPGRADE_LEVELS as readonly number[]).includes(level);
}

function isValidTargetUpgradeLevelValue(level: unknown): level is Exclude<UpgradeLevel, 1> {
  return typeof level === "number" && (TARGET_UPGRADE_LEVELS as readonly number[]).includes(level);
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

    const { x, y, type, direction, recipeId, filterMaterial, undergroundMode, outputSplit, variantId, upgradeLevel, replace } = input;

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
    if (outputSplit !== undefined && !isValidOutputSplitMode(outputSplit)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "outputSplit must be 'balanced' or 'slag_right'" } };
    }
    if (variantId !== undefined && !isValidVariantId(variantId)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Unknown variantId: ${String(variantId)}` } };
    }
    if (upgradeLevel !== undefined && !isValidUpgradeLevelValue(upgradeLevel)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Invalid upgradeLevel: ${String(upgradeLevel)}` } };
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
      outputSplit,
      variantId,
      upgradeLevel,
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

    const { startX, startY, endX, endY, cornerFirst, direction, variantId, upgradeLevel } = input;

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

    if (direction !== undefined && !isValidDirection(direction)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "direction must be N, E, S, or W" } };
    }

    if (variantId !== undefined && variantId !== "standard" && variantId !== "express_belt" && variantId !== "buffer_belt") {
      return { success: false, error: { code: "INVALID_INPUT", message: `Invalid belt variantId: ${String(variantId)}` } };
    }

    if (upgradeLevel !== undefined && !isValidUpgradeLevelValue(upgradeLevel)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `Invalid upgradeLevel: ${String(upgradeLevel)}` } };
    }

    const world = getWorld();
    const result = placeBeltLine(world, { startX, startY, endX, endY, cornerFirst, direction, variantId, upgradeLevel });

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

    const { x, y, recipeId, filterMaterial, undergroundMode, outputSplit, repair, upgrade, upgradeLevel } = input;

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
    if (outputSplit !== undefined && !isValidOutputSplitMode(outputSplit)) {
      return { success: false, error: { code: "INVALID_INPUT", message: "outputSplit must be 'balanced' or 'slag_right'" } };
    }
    if (repair !== undefined && typeof repair !== "boolean") {
      return { success: false, error: { code: "INVALID_INPUT", message: "repair must be a boolean" } };
    }
    if (upgrade !== undefined && typeof upgrade !== "boolean") {
      return { success: false, error: { code: "INVALID_INPUT", message: "upgrade must be a boolean" } };
    }
    if (upgradeLevel !== undefined && !isValidTargetUpgradeLevelValue(upgradeLevel)) {
      return { success: false, error: { code: "INVALID_INPUT", message: `upgradeLevel must be 2 or 3: ${String(upgradeLevel)}` } };
    }
    if (upgrade === false && upgradeLevel !== undefined) {
      return { success: false, error: { code: "INVALID_INPUT", message: "Cannot specify upgrade: false together with upgradeLevel" } };
    }

    const world = getWorld();
    const result = setRecipe(world, {
      x,
      y,
      recipeId,
      filterMaterial: filterMaterial === null ? null : filterMaterial,
      undergroundMode,
      outputSplit,
      repair,
      upgrade,
      upgradeLevel,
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

    const validatedActions: BatchActionItem[] = [];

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
          const { x, y, type, direction, recipeId, filterMaterial, undergroundMode, outputSplit, variantId, upgradeLevel, replace } = inp;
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
          if (outputSplit !== undefined && !isValidOutputSplitMode(outputSplit)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid outputSplit` } };
          }
          if (variantId !== undefined && !isValidVariantId(variantId)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid variantId` } };
          }
          if (upgradeLevel !== undefined && !isValidUpgradeLevelValue(upgradeLevel)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid upgradeLevel` } };
          }
          if (replace !== undefined && typeof replace !== "boolean") {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: replace must be a boolean` } };
          }
          validatedActions.push({
            kind: "place_building",
            input: {
              x,
              y,
              type,
              direction,
              recipeId,
              filterMaterial,
              undergroundMode,
              outputSplit,
              variantId,
              upgradeLevel,
              replace,
            },
          });
          break;
        }
        case "place_belt_line": {
          const { startX, startY, endX, endY, cornerFirst, direction, variantId, upgradeLevel } = inp;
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
          if (variantId !== undefined && variantId !== "standard" && variantId !== "express_belt" && variantId !== "buffer_belt") {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid variantId` } };
          }
          if (upgradeLevel !== undefined && !isValidUpgradeLevelValue(upgradeLevel)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid upgradeLevel` } };
          }
          validatedActions.push({
            kind: "place_belt_line",
            input: {
              startX,
              startY,
              endX,
              endY,
              cornerFirst,
              direction,
              variantId,
              upgradeLevel,
            },
          });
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
          validatedActions.push({
            kind: "remove_area",
            input: { x, y, width, height },
          });
          break;
        }
        case "set_recipe": {
          const { x, y, recipeId, filterMaterial, undergroundMode, outputSplit, repair, upgrade, upgradeLevel } = inp;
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
          if (outputSplit !== undefined && !isValidOutputSplitMode(outputSplit)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid outputSplit` } };
          }
          if (repair !== undefined && typeof repair !== "boolean") {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: repair must be a boolean` } };
          }
          if (upgrade !== undefined && typeof upgrade !== "boolean") {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: upgrade must be a boolean` } };
          }
          if (upgradeLevel !== undefined && !isValidTargetUpgradeLevelValue(upgradeLevel)) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: invalid upgradeLevel` } };
          }
          if (upgrade === false && upgradeLevel !== undefined) {
            return { success: false, error: { code: "INVALID_INPUT", message: `Action ${i}: cannot specify upgrade: false together with upgradeLevel` } };
          }
          validatedActions.push({
            kind: "set_recipe",
            input: {
              x,
              y,
              recipeId,
              filterMaterial: filterMaterial === null ? null : filterMaterial,
              undergroundMode,
              outputSplit,
              repair,
              upgrade,
              upgradeLevel,
            },
          });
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
          validatedActions.push({
            kind: "rotate_building",
            input: { x, y, direction },
          });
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
          validatedActions.push({
            kind: "unlock_tech",
            input: { techId },
          });
          break;
        }
        default:
          return {
            success: false,
            error: { code: "INVALID_INPUT", message: `Action ${i}: unknown kind ${typedAction.kind}` },
          };
      }
    }

    const world = getWorld();
    const result = batchActions(world, { actions: validatedActions, atomic });

    const succeededCount =
      result.changes && typeof result.changes === "object" && "succeededCount" in result.changes
        ? ((result.changes as { succeededCount?: number }).succeededCount ?? 0)
        : 0;

    if (succeededCount > 0 || result.success) {
      world.webmcpActionCount = (world.webmcpActionCount ?? 0) + 1;
      onWorldMutated?.();
    }

    return result;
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
