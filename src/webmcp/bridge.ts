// WebMCP bridge for factory game - composes readTools and buildTools with Stage 1-4 policy & AP gating
// Pure TypeScript - ZERO Phaser dependencies

import type {
  ActionResult,
  ActionResultFailure,
  BuildingType,
  MaterialId,
  WorldState,
} from "../sim/types";
import type { FactorySummary, Metrics, RecipeInfo, TileEntry } from "../sim/query";
import {
  applyPolicyToMetrics,
  applyPolicyToRecipes,
  applyPolicyToRegion,
  applyPolicyToSummary,
  consumeAgentAp,
  createInsufficientApError,
  createToolLockedError,
  createVariantLockedError,
  getAgentCapabilities,
  getApAvailable,
  getRequiredNodeForTool,
  getToolApCost,
  hasPoweredWideRadar,
  hasToolNode,
  isBuildingInTelemetryRange,
  isToolUnlocked,
  recordZeroApOp,
  syncAgentAp,
  ZERO_AP_OPS_PER_TICK_CAP,
} from "../sim/agentPolicy";
import type {
  ModelContextLike,
  WebMcpDetectionResult,
  ToolCallLogEntry,
  ToolCallLogListener,
  WebMcpHandle,
  WebMcpToolName,
} from "./types";
import {
  ALL_MATERIAL_IDS,
  ALL_RECIPE_IDS,
  ALL_TECH_IDS,
  ALL_VARIANT_IDS,
  DIRECTIONS,
  ORE_MATERIALS,
  OUTPUT_SPLIT_MODES,
  PLACEABLE_BUILDING_TYPES,
  TARGET_UPGRADE_LEVELS,
  UNDERGROUND_MODES,
  UPGRADE_LEVELS,
  buildActiveToolSchemas,
} from "./schemas";
import { createReadToolHandlers } from "./readTools";
import { createBuildToolHandlers } from "./buildTools";

// ============================================================================
// Constants & Helpers
// ============================================================================

const TILE_DEPENDENT_FAILURE_CODES: ReadonlySet<string> = new Set([
  "INVALID_TERRAIN",
  "OCCUPIED",
  "COLLISION",
  "NO_DEPOSIT",
  "INSUFFICIENT_RESOURCES",
  "SIZE_MISMATCH_ON_REPLACE",
]);

const VARIANT_RULES: Record<string, { buildingType: BuildingType; requiredTech?: string }> = {
  strip_excavator: { buildingType: "miner", requiredTech: "heavy_industry" },
  deep_bore: { buildingType: "miner", requiredTech: "precision_engineering" },
  arc_smelter: { buildingType: "smelter", requiredTech: "heavy_industry" },
  recuperative_kiln: { buildingType: "smelter", requiredTech: "precision_engineering" },
  press_assembler: { buildingType: "assembler", requiredTech: "heavy_industry" },
  cleanroom_fab: { buildingType: "assembler", requiredTech: "precision_engineering" },
  express_belt: { buildingType: "belt", requiredTech: "express_logistics" },
  buffer_belt: { buildingType: "belt", requiredTech: "express_logistics" },
  steam_turbine: { buildingType: "coal_generator", requiredTech: "heavy_industry" },
  solar_array: { buildingType: "coal_generator", requiredTech: "precision_engineering" },
  long_bridge: { buildingType: "underground_belt", requiredTech: "express_logistics" },
  wide_radar: { buildingType: "sensor", requiredTech: "wide_telemetry" },
  refining_separator: { buildingType: "recycler", requiredTech: "precision_engineering" },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as PromiseLike<unknown>).then === "function"
  );
}

function warnWebMcpSyncError(
  action: string,
  toolName: string,
  err: unknown,
  signal?: AbortSignal
): void {
  if (signal?.aborted) {
    return;
  }
  if (typeof console !== "undefined" && typeof console.warn === "function") {
    console.warn(`[WebMCP] Failed to ${action} tool "${toolName}":`, err);
  }
}

function trackModelContextOp(
  op: () => unknown,
  action: string,
  toolName: string,
  pendingPromises: Promise<unknown>[],
  signal?: AbortSignal
): boolean {
  try {
    const res = op();
    if (isPromiseLike(res)) {
      pendingPromises.push(
        Promise.resolve(res).catch((err) => {
          warnWebMcpSyncError(action, toolName, err, signal);
        })
      );
    }
    return true;
  } catch (err) {
    warnWebMcpSyncError(action, toolName, err, signal);
    return false;
  }
}

function invalidInput(message: string, details?: unknown): ActionResultFailure {
  return {
    success: false,
    error: {
      code: "INVALID_INPUT",
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
}

function isInList(list: readonly string[], val: unknown): val is string {
  return typeof val === "string" && list.includes(val);
}

// ============================================================================
// Stage 1: Syntax / Type / Enum Validation (0 AP)
// ============================================================================

function validateStage1PlaceBuilding(
  inp: Record<string, unknown>,
  prefix = ""
): ActionResultFailure | null {
  const { x, y, type, direction, recipeId, filterMaterial, undergroundMode, outputSplit, variantId, upgradeLevel, replace } = inp;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
    return invalidInput(`${prefix}x and y must be integers`);
  }
  if (type === "hub") {
    return {
      success: false,
      error: {
        code: "HUB_PROTECTED",
        message: `${prefix}Cannot place additional hub buildings`,
        details: { x, y, type },
      },
    };
  }
  if (typeof type !== "string" || !isInList(PLACEABLE_BUILDING_TYPES, type)) {
    return invalidInput(`${prefix}Invalid building type: ${String(type)}`);
  }
  if (!isInList(DIRECTIONS, direction)) {
    return invalidInput(`${prefix}direction must be N, E, S, or W`);
  }
  if (recipeId !== undefined && !isInList(ALL_RECIPE_IDS, recipeId)) {
    return invalidInput(`${prefix}Unknown recipe ID: ${String(recipeId)}`);
  }
  if (filterMaterial !== undefined && !isInList(ALL_MATERIAL_IDS, filterMaterial)) {
    return invalidInput(`${prefix}Unknown material: ${String(filterMaterial)}`);
  }
  if (undergroundMode !== undefined && !isInList(UNDERGROUND_MODES, undergroundMode)) {
    return invalidInput(`${prefix}undergroundMode must be 'in' or 'out'`);
  }
  if (outputSplit !== undefined && !isInList(OUTPUT_SPLIT_MODES, outputSplit)) {
    return invalidInput(`${prefix}outputSplit must be 'balanced' or 'slag_right'`);
  }
  if (variantId !== undefined) {
    if (!isInList(ALL_VARIANT_IDS, variantId)) {
      return invalidInput(`${prefix}Unknown variantId: ${String(variantId)}`);
    }
    if (variantId !== "standard") {
      const rule = VARIANT_RULES[variantId];
      if (!rule || rule.buildingType !== type) {
        return invalidInput(`${prefix}Variant "${variantId}" is incompatible with building type "${type}"`);
      }
    }
  }
  if (
    upgradeLevel !== undefined &&
    (typeof upgradeLevel !== "number" || !(UPGRADE_LEVELS as readonly number[]).includes(upgradeLevel))
  ) {
    return invalidInput(`${prefix}upgradeLevel must be 1, 2, or 3`);
  }
  if (replace !== undefined && typeof replace !== "boolean") {
    return invalidInput(`${prefix}replace must be a boolean`);
  }
  return null;
}

function validateStage1PlaceBeltLine(
  inp: Record<string, unknown>,
  prefix = ""
): ActionResultFailure | null {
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
    return invalidInput(`${prefix}startX, startY, endX, endY must be integers`);
  }
  if (cornerFirst !== undefined && cornerFirst !== "x" && cornerFirst !== "y") {
    return invalidInput(`${prefix}cornerFirst must be 'x' or 'y'`);
  }
  if (direction !== undefined && !isInList(DIRECTIONS, direction)) {
    return invalidInput(`${prefix}direction must be N, E, S, or W`);
  }
  if (variantId !== undefined && variantId !== "standard" && variantId !== "express_belt" && variantId !== "buffer_belt") {
    return invalidInput(`${prefix}Invalid belt variantId: ${String(variantId)}`);
  }
  if (
    upgradeLevel !== undefined &&
    (typeof upgradeLevel !== "number" || !(UPGRADE_LEVELS as readonly number[]).includes(upgradeLevel))
  ) {
    return invalidInput(`${prefix}upgradeLevel must be 1, 2, or 3`);
  }
  return null;
}

function validateStage1RemoveArea(
  inp: Record<string, unknown>,
  prefix = ""
): ActionResultFailure | null {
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
    return invalidInput(`${prefix}x, y, width, height must be integers`);
  }
  if (width < 0 || height < 0) {
    return invalidInput(`${prefix}width and height must be >= 0`);
  }
  return null;
}

function validateStage1SetRecipe(
  inp: Record<string, unknown>,
  prefix = ""
): ActionResultFailure | null {
  const { x, y, recipeId, filterMaterial, undergroundMode, outputSplit, repair, upgrade, upgradeLevel } = inp;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
    return invalidInput(`${prefix}x and y must be integers`);
  }
  if (recipeId !== undefined && !isInList(ALL_RECIPE_IDS, recipeId)) {
    return invalidInput(`${prefix}Unknown recipe ID: ${String(recipeId)}`);
  }
  if (filterMaterial !== undefined && filterMaterial !== null && !isInList(ALL_MATERIAL_IDS, filterMaterial)) {
    return invalidInput(`${prefix}Unknown material: ${String(filterMaterial)}`);
  }
  if (undergroundMode !== undefined && !isInList(UNDERGROUND_MODES, undergroundMode)) {
    return invalidInput(`${prefix}undergroundMode must be 'in' or 'out'`);
  }
  if (outputSplit !== undefined && !isInList(OUTPUT_SPLIT_MODES, outputSplit)) {
    return invalidInput(`${prefix}outputSplit must be 'balanced' or 'slag_right'`);
  }
  if (repair !== undefined && typeof repair !== "boolean") {
    return invalidInput(`${prefix}repair must be a boolean`);
  }
  if (upgrade !== undefined && typeof upgrade !== "boolean") {
    return invalidInput(`${prefix}upgrade must be a boolean`);
  }
  if (
    upgradeLevel !== undefined &&
    (typeof upgradeLevel !== "number" || !(TARGET_UPGRADE_LEVELS as readonly number[]).includes(upgradeLevel))
  ) {
    return invalidInput(`${prefix}upgradeLevel must be 2 or 3`);
  }
  if (upgrade === false && upgradeLevel !== undefined) {
    return invalidInput(`${prefix}cannot specify upgrade: false together with upgradeLevel`);
  }
  return null;
}

function validateStage1RotateBuilding(
  inp: Record<string, unknown>,
  prefix = ""
): ActionResultFailure | null {
  const { x, y, direction } = inp;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isInteger(x) || !Number.isInteger(y)) {
    return invalidInput(`${prefix}x and y must be integers`);
  }
  if (direction !== undefined && !isInList(DIRECTIONS, direction)) {
    return invalidInput(`${prefix}direction must be N, E, S, or W`);
  }
  return null;
}

function validateStage1UnlockTech(
  inp: Record<string, unknown>,
  prefix = ""
): ActionResultFailure | null {
  const { techId } = inp;
  if (typeof techId !== "string") {
    return invalidInput(`${prefix}techId must be a string`);
  }
  if (!isInList(ALL_TECH_IDS, techId)) {
    return {
      success: false,
      error: {
        code: "INVALID_TECH",
        message: `${prefix}Unknown tech ID: ${techId}`,
        details: { techId },
      },
    };
  }
  return null;
}

function validateStage1(toolName: string, input: unknown): ActionResultFailure | null {
  if (!isPlainObject(input)) {
    return invalidInput(`${toolName}: input must be an object`);
  }

  switch (toolName) {
    case "get_factory_summary":
    case "repair_all":
      return null;

    case "inspect_region": {
      const { x, y, width, height } = input;
      if (x === undefined || y === undefined || width === undefined || height === undefined) {
        return invalidInput("inspect_region: missing required parameters x, y, width, height");
      }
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
        return invalidInput("inspect_region: parameters x, y, width, height must be integers");
      }
      if (width <= 0 || height <= 0) {
        return invalidInput("inspect_region: width and height must be > 0");
      }
      if (width > 24 || height > 24) {
        return invalidInput("inspect_region: width and height must be <= 24");
      }
      return null;
    }

    case "find_resources": {
      const { material, onlyAvailable, limit, groupByCluster } = input;
      if (material !== undefined && !isInList(ORE_MATERIALS, material)) {
        return invalidInput(`find_resources: material must be one of ${ORE_MATERIALS.join(", ")}`);
      }
      if (onlyAvailable !== undefined && typeof onlyAvailable !== "boolean") {
        return invalidInput("find_resources: onlyAvailable must be a boolean");
      }
      if (groupByCluster !== undefined && typeof groupByCluster !== "boolean") {
        return invalidInput("find_resources: groupByCluster must be a boolean");
      }
      if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0)) {
        return invalidInput("find_resources: limit must be a positive integer");
      }
      return null;
    }

    case "list_recipes": {
      if (input.onlyUnlocked !== undefined && typeof input.onlyUnlocked !== "boolean") {
        return invalidInput("list_recipes: onlyUnlocked must be a boolean");
      }
      return null;
    }

    case "get_metrics": {
      const { windowTicks } = input;
      if (
        windowTicks !== undefined &&
        (typeof windowTicks !== "number" || !Number.isInteger(windowTicks) || windowTicks <= 0)
      ) {
        return invalidInput("get_metrics: windowTicks must be a positive integer");
      }
      return null;
    }

    case "place_building":
      return validateStage1PlaceBuilding(input);

    case "place_belt_line":
      return validateStage1PlaceBeltLine(input);

    case "remove_area":
      return validateStage1RemoveArea(input);

    case "set_recipe":
      return validateStage1SetRecipe(input);

    case "rotate_building":
      return validateStage1RotateBuilding(input);

    case "unlock_tech":
      return validateStage1UnlockTech(input);

    case "batch_actions": {
      const { actions, atomic } = input;
      if (!Array.isArray(actions)) {
        return invalidInput("actions must be an array");
      }
      if (atomic !== undefined && typeof atomic !== "boolean") {
        return invalidInput("atomic must be a boolean");
      }
      for (let i = 0; i < actions.length; i++) {
        const raw = actions[i];
        if (!isPlainObject(raw)) {
          return invalidInput(`Action ${i} must be an object`);
        }
        if (typeof raw.kind !== "string") {
          return invalidInput(`Action ${i} missing kind`);
        }
        if (!isPlainObject(raw.input)) {
          return invalidInput(`Action ${i} missing input`);
        }
        const prefix = `Action ${i}: `;
        let err: ActionResultFailure | null = null;
        switch (raw.kind) {
          case "place_building":
            err = validateStage1PlaceBuilding(raw.input, prefix);
            break;
          case "place_belt_line":
            err = validateStage1PlaceBeltLine(raw.input, prefix);
            break;
          case "remove_area":
            err = validateStage1RemoveArea(raw.input, prefix);
            break;
          case "set_recipe":
            err = validateStage1SetRecipe(raw.input, prefix);
            break;
          case "rotate_building":
            err = validateStage1RotateBuilding(raw.input, prefix);
            break;
          case "unlock_tech":
            err = validateStage1UnlockTech(raw.input, prefix);
            break;
          default:
            err = invalidInput(`Action ${i}: unknown kind ${raw.kind}`);
            break;
        }
        if (err) return err;
      }
      return null;
    }

    default:
      return null;
  }
}

// ============================================================================
// Stage 2: Tool / Option / Limit / Variant Unlock Validation (0 AP)
// ============================================================================

function checkVariantUnlock(
  world: WorldState,
  buildingType: string,
  variantId: unknown
): ActionResultFailure | null {
  if (variantId === undefined || variantId === "standard") {
    return null;
  }
  const rule = VARIANT_RULES[String(variantId)];
  if (rule?.requiredTech && !(world.unlockedTechs ?? []).includes(rule.requiredTech)) {
    return createVariantLockedError(buildingType, String(variantId), rule.requiredTech);
  }
  return null;
}

function validateStage2MutateArgs(
  world: WorldState,
  toolName: string,
  input: Record<string, unknown>,
  skipToolLockCheck = false
): ActionResultFailure | null {
  if (!skipToolLockCheck && !isToolUnlocked(world, toolName)) {
    const req = getRequiredNodeForTool(toolName);
    if (req) {
      return createToolLockedError(toolName, req);
    }
  }

  const caps = getAgentCapabilities(world);

  switch (toolName) {
    case "place_building": {
      if (!caps.limits.placeBuildingOptions) {
        if (input.filterMaterial !== undefined) {
          return createToolLockedError(
            "place_building",
            "tool_ops_control",
            'Option "filterMaterial" requires unlock node "tool_ops_control"',
            "filterMaterial"
          );
        }
        if (input.undergroundMode !== undefined) {
          return createToolLockedError(
            "place_building",
            "tool_ops_control",
            'Option "undergroundMode" requires unlock node "tool_ops_control"',
            "undergroundMode"
          );
        }
        if (input.outputSplit !== undefined) {
          return createToolLockedError(
            "place_building",
            "tool_ops_control",
            'Option "outputSplit" requires unlock node "tool_ops_control"',
            "outputSplit"
          );
        }
      }
      if (!caps.limits.placeBuildingReplace && input.replace === true) {
        return createToolLockedError(
          "place_building",
          "tool_belt_line",
          'Option "replace: true" requires unlock node "tool_belt_line"',
          "replace"
        );
      }
      const variantErr = checkVariantUnlock(world, String(input.type), input.variantId);
      if (variantErr) return variantErr;
      return null;
    }

    case "place_belt_line": {
      const len =
        Math.abs((input.endX as number) - (input.startX as number)) +
        Math.abs((input.endY as number) - (input.startY as number)) +
        1;
      const maxLen = caps.limits.placeBeltLineMaxLength;
      if (maxLen !== null && len > maxLen) {
        const reqNode = hasToolNode(world, "tool_batch_small")
          ? "tool_batch_atomic"
          : "tool_batch_small";
        return createToolLockedError(
          "place_belt_line",
          reqNode,
          `Belt line length ${len} exceeds current limit ${maxLen}; requires "${reqNode}"`,
          "length"
        );
      }
      const variantErr = checkVariantUnlock(world, "belt", input.variantId);
      if (variantErr) return variantErr;
      return null;
    }

    case "remove_area": {
      const maxSize = caps.limits.removeAreaMaxSize;
      const w = input.width as number;
      const h = input.height as number;
      if (w > maxSize || h > maxSize) {
        const reqNode = !hasToolNode(world, "tool_belt_line")
          ? "tool_belt_line"
          : !hasToolNode(world, "tool_batch_small")
            ? "tool_batch_small"
            : "tool_batch_atomic";
        return createToolLockedError(
          "remove_area",
          reqNode,
          `remove_area size ${w}x${h} exceeds current limit ${maxSize}x${maxSize}; requires "${reqNode}"`,
          "areaSize"
        );
      }
      return null;
    }

    case "set_recipe": {
      if (!hasToolNode(world, "tool_ops_control")) {
        if (input.filterMaterial !== undefined) {
          return createToolLockedError(
            "set_recipe",
            "tool_ops_control",
            'Option "filterMaterial" requires unlock node "tool_ops_control"',
            "filterMaterial"
          );
        }
        if (input.undergroundMode !== undefined) {
          return createToolLockedError(
            "set_recipe",
            "tool_ops_control",
            'Option "undergroundMode" requires unlock node "tool_ops_control"',
            "undergroundMode"
          );
        }
        if (input.outputSplit !== undefined) {
          return createToolLockedError(
            "set_recipe",
            "tool_ops_control",
            'Option "outputSplit" requires unlock node "tool_ops_control"',
            "outputSplit"
          );
        }
        if (input.repair !== undefined) {
          return createToolLockedError(
            "set_recipe",
            "tool_ops_control",
            'Option "repair" requires unlock node "tool_ops_control"',
            "repair"
          );
        }
      }
      return null;
    }

    default:
      return null;
  }
}

function validateStage2(
  world: WorldState,
  toolName: string,
  input: Record<string, unknown>
): ActionResultFailure | null {
  if (!isToolUnlocked(world, toolName)) {
    const req = getRequiredNodeForTool(toolName);
    if (req) {
      return createToolLockedError(toolName, req);
    }
  }

  const caps = getAgentCapabilities(world);

  switch (toolName) {
    case "inspect_region": {
      const maxDim = caps.limits.inspectMaxDim;
      const w = input.width as number;
      const h = input.height as number;
      if (w > maxDim || h > maxDim) {
        const reqNode = hasToolNode(world, "tool_survey") ? "tool_wide_scan" : "tool_survey";
        return createToolLockedError(
          "inspect_region",
          reqNode,
          `inspect_region size ${w}x${h} exceeds current limit ${maxDim}x${maxDim}; requires "${reqNode}"`,
          "regionSize"
        );
      }
      return null;
    }

    case "find_resources": {
      if (input.groupByCluster === true && !caps.limits.findResourcesGroupByCluster) {
        return createToolLockedError(
          "find_resources",
          "tool_wide_scan",
          'Option "groupByCluster: true" requires unlock node "tool_wide_scan"',
          "groupByCluster"
        );
      }
      const maxLimit = caps.limits.findResourcesLimit;
      if (maxLimit !== null && typeof input.limit === "number" && input.limit > maxLimit) {
        return createToolLockedError(
          "find_resources",
          "tool_wide_scan",
          `find_resources limit ${input.limit} exceeds current limit ${maxLimit}; requires "tool_wide_scan"`,
          "limit"
        );
      }
      return null;
    }

    case "list_recipes": {
      if (caps.limits.recipesOnlyUnlockedForced && input.onlyUnlocked === false) {
        return createToolLockedError(
          "list_recipes",
          "tool_telemetry",
          'Option "onlyUnlocked: false" requires unlock node "tool_telemetry"',
          "onlyUnlocked"
        );
      }
      return null;
    }

    case "get_metrics": {
      const wt = input.windowTicks as number | undefined;
      if (!caps.limits.metricsCustomWindow) {
        if (wt !== undefined && wt !== 3600) {
          return createToolLockedError(
            "get_metrics",
            "tool_wide_scan",
            'Custom "windowTicks" requires unlock node "tool_wide_scan"',
            "windowTicks"
          );
        }
      } else if (wt !== undefined && (wt < 60 || wt > 36000)) {
        return invalidInput("get_metrics: windowTicks must be between 60 and 36000", {
          windowTicks: wt,
        });
      }
      return null;
    }

    case "batch_actions": {
      const actions = input.actions as Array<{ kind: string; input: Record<string, unknown> }>;
      if (actions.length > caps.limits.batchMaxItems) {
        const reqNode = hasToolNode(world, "tool_batch_small")
          ? "tool_batch_atomic"
          : "tool_batch_small";
        return createToolLockedError(
          "batch_actions",
          reqNode,
          `batch_actions item count ${actions.length} exceeds current limit ${caps.limits.batchMaxItems}; requires "${reqNode}"`,
          "batchSize"
        );
      }
      if (input.atomic === true && !caps.limits.batchAtomicAllowed) {
        return createToolLockedError(
          "batch_actions",
          "tool_batch_atomic",
          'Option "atomic: true" requires unlock node "tool_batch_atomic"',
          "atomic"
        );
      }
      for (const item of actions) {
        const itemErr = validateStage2MutateArgs(world, item.kind, item.input, false);
        if (itemErr) return itemErr;
      }
      return null;
    }

    default:
      return validateStage2MutateArgs(world, toolName, input, true);
  }
}

// ============================================================================
// Stage 4 Normalization, Repair Scope Cap & AP Settlement Helpers
// ============================================================================

function normalizeToolInputForExecution(
  world: WorldState,
  toolName: string,
  input: Record<string, unknown>
): Record<string, unknown> {
  switch (toolName) {
    case "list_recipes":
      if (!hasToolNode(world, "tool_telemetry")) {
        return { ...input, onlyUnlocked: true };
      }
      return input;

    case "find_resources":
      if (!hasToolNode(world, "tool_wide_scan") && input.limit === undefined) {
        return { ...input, limit: 12 };
      }
      return input;

    case "place_building":
      if (!hasToolNode(world, "tool_belt_line") && input.replace === undefined) {
        return { ...input, replace: false };
      }
      return input;

    case "batch_actions": {
      if (hasToolNode(world, "tool_belt_line") || !Array.isArray(input.actions)) {
        return input;
      }
      return {
        ...input,
        actions: input.actions.map((raw) => {
          const item = raw as { kind: string; input: Record<string, unknown> };
          if (item.kind === "place_building" && item.input.replace === undefined) {
            return {
              kind: item.kind,
              input: { ...item.input, replace: false },
            };
          }
          return item;
        }),
      };
    }

    default:
      return input;
  }
}

function executeScopedRepairAll(
  world: WorldState,
  handler: (input: Record<string, unknown>) => unknown,
  input: Record<string, unknown>
): ActionResult {
  if (hasPoweredWideRadar(world)) {
    return handler(input) as ActionResult;
  }

  const faultedSorted = Object.values(world.buildings)
    .filter((b) => b.faulted)
    .sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));

  const inRangeEligible = faultedSorted.filter((b) => isBuildingInTelemetryRange(world, b));
  const allowedIds = new Set(inRangeEligible.slice(0, 4).map((b) => b.id));
  const hiddenBuildings = faultedSorted.filter((b) => !allowedIds.has(b.id));

  for (const b of hiddenBuildings) {
    b.faulted = false;
  }
  try {
    return handler(input) as ActionResult;
  } finally {
    for (const b of hiddenBuildings) {
      b.faulted = true;
    }
  }
}

function isZeroApEligibleConfigOp(toolName: string, input: Record<string, unknown>): boolean {
  return (
    toolName === "rotate_building" ||
    (toolName === "set_recipe" &&
      input.repair !== true &&
      input.upgrade !== true &&
      input.upgradeLevel === undefined)
  );
}

function settleApAfterExecution(
  world: WorldState,
  toolName: string,
  normalizedInput: Record<string, unknown>,
  apRequired: number,
  result: unknown
): void {
  const isActionObj = result !== null && typeof result === "object" && "success" in result;
  const succeeded = isActionObj ? (result as { success: boolean }).success === true : true;

  if (succeeded) {
    if (hasToolNode(world, "tool_auto_repair")) {
      if (isZeroApEligibleConfigOp(toolName, normalizedInput)) {
        if (apRequired === 0) {
          recordZeroApOp(world);
        }
      } else if (toolName === "batch_actions" && Array.isArray(normalizedInput.actions)) {
        let used = world.agentPolicy?.zeroApOpsTick === world.tick ? (world.agentPolicy.zeroApOpsThisTick ?? 0) : 0;
        for (const raw of normalizedInput.actions) {
          const item = raw as { kind: string; input: Record<string, unknown> };
          if (isZeroApEligibleConfigOp(item.kind, item.input) && used < ZERO_AP_OPS_PER_TICK_CAP) {
            recordZeroApOp(world);
            used++;
          }
        }
      }
    }
    if (apRequired > 0) {
      consumeAgentAp(world, apRequired);
    }
    return;
  }

  const failure = result as ActionResultFailure;
  const errorCode = failure.error?.code;

  if (
    (toolName === "place_building" || toolName === "place_belt_line") &&
    errorCode &&
    TILE_DEPENDENT_FAILURE_CODES.has(errorCode)
  ) {
    const fee = Math.min(1, getApAvailable(world), apRequired);
    if (fee > 0) {
      consumeAgentAp(world, fee);
    }
    return;
  }

  if (toolName === "batch_actions") {
    const actions = Array.isArray(normalizedInput.actions)
      ? (normalizedInput.actions as Array<{ kind: string; input: Record<string, unknown> }>)
      : [];

    if (normalizedInput.atomic === true) {
      const details = (failure.error?.details ?? {}) as {
        failedIndex?: number;
        cause?: { code?: string };
      };
      const isMidBatch = (details.failedIndex ?? 0) > 0;
      const isTileCause = Boolean(
        details.cause?.code && TILE_DEPENDENT_FAILURE_CODES.has(details.cause.code)
      );
      if (isMidBatch || isTileCause) {
        const fee = Math.min(1, getApAvailable(world), apRequired);
        if (fee > 0) {
          consumeAgentAp(world, fee);
        }
      }
      return;
    }

    // atomic: false partial-execution AP settlement
    const changes = (failure.changes ?? {}) as {
      succeededCount?: number;
      results?: ActionResult[];
    };
    const itemResults = Array.isArray(changes.results) ? changes.results : [];
    const hasAutoRepair = hasToolNode(world, "tool_auto_repair");
    let simZeroCount =
      world.agentPolicy?.zeroApOpsTick === world.tick
        ? (world.agentPolicy.zeroApOpsThisTick ?? 0)
        : 0;
    let zeroOpsToRecord = 0;
    let succeededApSum = 0;
    let hasTileDependentFailure = false;

    for (let i = 0; i < actions.length; i++) {
      const item = actions[i]!;
      const itemRes = itemResults[i];
      if (!itemRes) continue;
      if (itemRes.success) {
        if (
          hasAutoRepair &&
          isZeroApEligibleConfigOp(item.kind, item.input) &&
          simZeroCount < ZERO_AP_OPS_PER_TICK_CAP
        ) {
          simZeroCount++;
          zeroOpsToRecord++;
        } else if (isZeroApEligibleConfigOp(item.kind, item.input)) {
          succeededApSum += 1;
        } else {
          succeededApSum += getToolApCost(world, item.kind, item.input);
        }
      } else if (TILE_DEPENDENT_FAILURE_CODES.has(itemRes.error.code)) {
        hasTileDependentFailure = true;
      }
    }

    for (let k = 0; k < zeroOpsToRecord; k++) {
      recordZeroApOp(world);
    }

    let rawCharge = hasToolNode(world, "tool_batch_atomic")
      ? Math.ceil(succeededApSum * 0.8)
      : succeededApSum;
    if (hasTileDependentFailure) {
      rawCharge += 1;
    }

    const cappedCharge = Math.min(rawCharge, apRequired, getApAvailable(world));
    if (cappedCharge > 0) {
      consumeAgentAp(world, cappedCharge);
    }
  }
}

// ============================================================================
// Model Context Detection
// ============================================================================

export function detectModelContext(
  env?: { document?: { modelContext?: ModelContextLike }; navigator?: { modelContext?: ModelContextLike } }
): WebMcpDetectionResult {
  // Safe check in Node/Vitest when globalThis.document/navigator are undefined
  const doc = env?.document ?? (globalThis as unknown as { document?: { modelContext?: ModelContextLike } }).document;
  const nav = env?.navigator ?? (globalThis as unknown as { navigator?: { modelContext?: ModelContextLike } }).navigator;

  // Check document.modelContext first (must implement registerTool function)
  if (doc?.modelContext && typeof doc.modelContext.registerTool === "function") {
    return { detected: true, source: "document.modelContext", context: doc.modelContext };
  }

  // Fallback to navigator.modelContext (must implement registerTool function)
  if (nav?.modelContext && typeof nav.modelContext.registerTool === "function") {
    return { detected: true, source: "navigator.modelContext", context: nav.modelContext };
  }

  return { detected: false, source: "none", context: null };
}

// ============================================================================
// Ring Buffer Log History
// ============================================================================

export class RingBufferLogHistory {
  private entries: ToolCallLogEntry[] = [];
  private capacity: number;
  private listeners: Set<ToolCallLogListener> = new Set();

  constructor(capacity: number = 50) {
    this.capacity = capacity;
  }

  push(entry: ToolCallLogEntry): void {
    this.entries.push(entry);
    // Evict oldest entries if over capacity
    while (this.entries.length > this.capacity) {
      this.entries.shift();
    }
    // Notify all subscribers
    for (const listener of this.listeners) {
      listener(entry);
    }
  }

  getEntries(): readonly ToolCallLogEntry[] {
    return [...this.entries];
  }

  subscribe(listener: ToolCallLogListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

// ============================================================================
// WebMCP Handle Registration
// ============================================================================

export function registerFactoryWebMcpTools(options: {
  getWorld: () => WorldState;
  onWorldMutated?: () => void;
  onToolExecuted?: (entry: ToolCallLogEntry) => void;
  maxLogEntries?: number;
  env?: { document?: { modelContext?: ModelContextLike }; navigator?: { modelContext?: ModelContextLike } };
}): WebMcpHandle {
  const { getWorld, onWorldMutated, onToolExecuted, maxLogEntries = 50, env } = options;

  // Detect model context
  const detection = detectModelContext(env);
  const history = new RingBufferLogHistory(maxLogEntries);

  // Create un-gated underlying tool handlers
  const readHandlers = createReadToolHandlers(getWorld);
  const buildHandlers = createBuildToolHandlers(getWorld, onWorldMutated);

  const allHandlers: Record<string, (input: Record<string, unknown>) => unknown> = {
    ...readHandlers,
    ...buildHandlers,
  };

  let logId = 0;

  const recordFailureLog = (
    toolName: string,
    input: Record<string, unknown>,
    start: number,
    result: ActionResultFailure
  ): ActionResultFailure => {
    const durationMs = performance.now() - start;
    const errorMessage = result.error.message || result.error.code || "Action failed";
    const entry: ToolCallLogEntry = {
      id: logId++,
      timestamp: new Date().toISOString(),
      toolName,
      input,
      success: false,
      durationMs,
      resultSummary: errorMessage.slice(0, 200),
      error: errorMessage,
      errorCode: result.error.code,
    };
    history.push(entry);
    onToolExecuted?.(entry);
    return result;
  };

  const executeAndLog = (toolName: string, rawInput: unknown): unknown => {
    const handler = allHandlers[toolName];
    if (!handler) {
      throw new Error(`Unknown tool: ${toolName}`);
    }

    const inputForLog = isPlainObject(rawInput) ? rawInput : {};
    const start = performance.now();

    // Stage 1: Syntax & Type Validation (0 AP)
    const stage1Err = validateStage1(toolName, rawInput);
    if (stage1Err) {
      return recordFailureLog(toolName, inputForLog, start, stage1Err);
    }
    const input = rawInput as Record<string, unknown>;
    const world = getWorld();

    // Stage 2: Tool / Argument / Option / Variant Unlock Validation (0 AP)
    const stage2Err = validateStage2(world, toolName, input);
    if (stage2Err) {
      return recordFailureLog(toolName, input, start, stage2Err);
    }

    // Stage 3: AP Balance Check (0 AP)
    syncAgentAp(world);
    const normalizedInput = normalizeToolInputForExecution(world, toolName, input);
    const apRequired = getToolApCost(world, toolName, normalizedInput);
    if (getApAvailable(world) < apRequired) {
      return recordFailureLog(
        toolName,
        input,
        start,
        createInsufficientApError(world, apRequired)
      );
    }

    // Stage 4: Execute Handler, Filter Payloads, and Deduct AP
    try {
      let result: unknown;
      if (toolName === "repair_all") {
        result = executeScopedRepairAll(world, handler, normalizedInput);
      } else {
        result = handler(normalizedInput);
      }

      if (toolName === "get_factory_summary") {
        result = applyPolicyToSummary(world, result as FactorySummary);
      } else if (toolName === "inspect_region") {
        result = applyPolicyToRegion(world, result as TileEntry[]);
      } else if (toolName === "list_recipes") {
        result = applyPolicyToRecipes(world, result as RecipeInfo[]);
      } else if (toolName === "get_metrics") {
        result = applyPolicyToMetrics(world, result as Metrics);
      }

      settleApAfterExecution(world, toolName, normalizedInput, apRequired, result);

      const durationMs = performance.now() - start;
      const isSuccess =
        result !== null && typeof result === "object" && "success" in result
          ? (result as { success: boolean }).success === true
          : true;

      let entry: ToolCallLogEntry;
      if (isSuccess) {
        const serialized = JSON.stringify(result);
        entry = {
          id: logId++,
          timestamp: new Date().toISOString(),
          toolName,
          input,
          success: true,
          durationMs,
          resultSummary: (serialized ?? String(result)).slice(0, 200),
        };
      } else {
        const errorObj =
          result !== null && typeof result === "object" && "error" in result
            ? (result as { error?: { message?: string; code?: string } }).error
            : undefined;
        const errorMessage = errorObj?.message ?? errorObj?.code ?? "Action failed";
        entry = {
          id: logId++,
          timestamp: new Date().toISOString(),
          toolName,
          input,
          success: false,
          durationMs,
          resultSummary: errorMessage.slice(0, 200),
          error: errorMessage,
          errorCode: errorObj?.code,
        };
      }

      history.push(entry);
      onToolExecuted?.(entry);
      return result;
    } catch (error) {
      const durationMs = performance.now() - start;
      const errorMessage = error instanceof Error ? error.message : String(error);
      const entry: ToolCallLogEntry = {
        id: logId++,
        timestamp: new Date().toISOString(),
        toolName,
        input,
        success: false,
        durationMs,
        resultSummary: errorMessage.slice(0, 200),
        error: errorMessage,
      };
      history.push(entry);
      onToolExecuted?.(entry);
      throw error;
    }
  };

  // Dynamic tool registration state (AbortController + unregisterTool fallback)
  const registeredTools: string[] = [];
  let activeAbortController: AbortController | null = null;

  const syncTools = (): void => {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }

    if (!detection.detected || !detection.context) {
      registeredTools.splice(0, registeredTools.length);
      return;
    }

    const ctx = detection.context;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    activeAbortController = controller;
    const pendingPromises: Promise<unknown>[] = [];

    if (typeof ctx.unregisterTool === "function") {
      for (const prevName of registeredTools) {
        trackModelContextOp(
          () => ctx.unregisterTool!(prevName),
          "unregister",
          prevName,
          pendingPromises,
          controller?.signal
        );
      }
    }

    const activeSchemas = buildActiveToolSchemas(getWorld());
    const nextNames: WebMcpToolName[] = [];

    for (const schema of activeSchemas) {
      const regOptions = controller ? { signal: controller.signal } : undefined;
      const registered = trackModelContextOp(
        () =>
          ctx.registerTool(
            {
              name: schema.name,
              description: schema.description,
              inputSchema: schema.inputSchema,
              annotations: schema.annotations,
              execute: async (input: Record<string, unknown>) => {
                if (!allHandlers[schema.name]) {
                  throw new Error(`No handler found for tool: ${schema.name}`);
                }
                return executeAndLog(schema.name, input);
              },
            },
            regOptions
          ),
        "register",
        schema.name,
        pendingPromises,
        controller?.signal
      );
      if (registered) {
        nextNames.push(schema.name);
      }
    }

    registeredTools.splice(0, registeredTools.length, ...nextNames);

    if (pendingPromises.length > 0 && typeof ctx.waitForToolsUntil === "function") {
      try {
        ctx.waitForToolsUntil(Promise.allSettled(pendingPromises).then(() => undefined));
      } catch {
        // Ignore errors from experimental waitForToolsUntil
      }
    }
  };

  // Initial registration
  syncTools();

  return {
    detected: detection.detected,
    source: detection.source,
    registeredTools,
    getLogs: () => history.getEntries(),
    subscribe: (listener: ToolCallLogListener) => history.subscribe(listener),
    invokeTool: async (toolName: string, input: Record<string, unknown> = {}) => {
      return executeAndLog(toolName, input);
    },
    syncTools,
  };
}
