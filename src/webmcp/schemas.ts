// WebMCP JSON Schemas for factory game tools
// Pure TypeScript - ZERO Phaser dependencies

import type {
  WebMcpToolName,
  ReadToolName,
  MutateToolName,
  ModelContextToolAnnotations,
} from "./types";
import type {
  BuildingType,
  BuildingVariantId,
  MaterialId,
  OutputSplitMode,
  RecipeId,
  TechId,
  AnyTechId,
  Direction,
  UndergroundMode,
  UpgradeLevel,
  WorldState,
} from "../sim/types";
import { BUILDING_CATALOG, MATERIAL_CATALOG, RECIPE_CATALOG, TECH_CATALOG } from "../sim/catalog";
import { getAgentCapabilities, getExposedTools, hasToolNode } from "../sim/agentPolicy";
import { UPGRADE_LEVELS } from "../sim/upgrades";

export { UPGRADE_LEVELS };
export const TARGET_UPGRADE_LEVELS: readonly Exclude<UpgradeLevel, 1>[] = [2, 3] as const;

export const READ_TOOL_NAMES: readonly ReadToolName[] = [
  "get_factory_summary",
  "inspect_region",
  "find_resources",
  "list_recipes",
  "get_metrics",
] as const;

export const MUTATE_TOOL_NAMES: readonly MutateToolName[] = [
  "place_building",
  "place_belt_line",
  "remove_area",
  "set_recipe",
  "rotate_building",
  "repair_all",
  "batch_actions",
  "unlock_tech",
] as const;

export const ALL_TOOL_NAMES: readonly WebMcpToolName[] = [
  ...READ_TOOL_NAMES,
  ...MUTATE_TOOL_NAMES,
] as const;

// ============================================================================
// Dynamic Enum Lists Derived from src/sim/catalog.ts
// ============================================================================

export const DIRECTIONS: readonly Direction[] = ["N", "E", "S", "W"] as const;

export const UNDERGROUND_MODES: readonly UndergroundMode[] = ["in", "out"] as const;

export const OUTPUT_SPLIT_MODES: readonly OutputSplitMode[] = ["balanced", "slag_right"] as const;

export const ALL_VARIANT_IDS: readonly BuildingVariantId[] = [
  "standard",
  "strip_excavator",
  "deep_bore",
  "arc_smelter",
  "recuperative_kiln",
  "press_assembler",
  "cleanroom_fab",
  "express_belt",
  "buffer_belt",
  "steam_turbine",
  "solar_array",
  "long_bridge",
  "wide_radar",
  "refining_separator",
] as const;

export const ORE_MATERIALS: readonly MaterialId[] = (
  ["iron_ore", "copper_ore", "coal", "silica_sand"] as const
).filter((id) => MATERIAL_CATALOG[id]?.category === "raw");

export const PLACEABLE_BUILDING_TYPES: readonly Exclude<BuildingType, "hub">[] = (
  Object.keys(BUILDING_CATALOG) as BuildingType[]
).filter((t): t is Exclude<BuildingType, "hub"> => t !== "hub");

export const ALL_MATERIAL_IDS: readonly MaterialId[] = Object.keys(MATERIAL_CATALOG) as MaterialId[];

export const ALL_RECIPE_IDS: readonly RecipeId[] = Object.keys(RECIPE_CATALOG) as RecipeId[];

export const ALL_TECH_IDS: readonly AnyTechId[] = [
  ...(Object.keys(TECH_CATALOG) as TechId[]),
  "endless_mining",
  "endless_crafting",
];

// ============================================================================
// Tool Schema Definitions
// ============================================================================

export const READ_TOOL_ANNOTATIONS: Readonly<ModelContextToolAnnotations> = {
  readOnlyHint: true,
  consequentialHint: false,
  untrustedContentHint: false,
};

export const MUTATE_TOOL_ANNOTATIONS: Readonly<ModelContextToolAnnotations> = {
  readOnlyHint: false,
  consequentialHint: false,
  untrustedContentHint: false,
};

export interface ToolSchema {
  name: WebMcpToolName;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: ModelContextToolAnnotations;
}

export const TOOL_SCHEMAS: Record<WebMcpToolName, ToolSchema> = {
  // --- Read Tools ---
  get_factory_summary: {
    name: "get_factory_summary",
    description:
      "Get a comprehensive summary of the current factory state including buildings, resources, power, stockpile, production metrics, agentCapabilities, and upgradeCatalog (Lv.2/Lv.3 costs & scaling stats for all upgradeable variants).",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    annotations: { ...READ_TOOL_ANNOTATIONS },
  },
  inspect_region: {
    name: "inspect_region",
    description:
      "Inspect a rectangular region of the world, returning terrain, buildings (including upgradeLevel and nextUpgradeCost), and resources within the bounds. Parameters x, y, width, height must be integers. Maximum region size is 24x24.",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "integer", description: "Top-left X coordinate (integer)" },
        y: { type: "integer", description: "Top-left Y coordinate (integer)" },
        width: { type: "integer", description: "Width of the region (integer, <= 24)" },
        height: { type: "integer", description: "Height of the region (integer, <= 24)" },
      },
      required: ["x", "y", "width", "height"],
      additionalProperties: false,
    },
    annotations: { ...READ_TOOL_ANNOTATIONS },
  },
  find_resources: {
    name: "find_resources",
    description:
      "Find raw ore deposits, optionally filtered by ore material type, availability, result limit, or grouped into connected clusters. limit must be a positive integer if provided.",
    inputSchema: {
      type: "object",
      properties: {
        material: {
          type: "string",
          enum: [...ORE_MATERIALS],
          description: "Filter by raw ore material type",
        },
        onlyAvailable: {
          type: "boolean",
          description: "Only return deposits with remaining > 0 (default: true)",
        },
        limit: {
          type: "integer",
          description: "Maximum number of results to return (positive integer)",
        },
        groupByCluster: {
          type: "boolean",
          description: "Group connected resource deposits into clusters (default: false)",
        },
      },
      required: [],
      additionalProperties: false,
    },
    annotations: { ...READ_TOOL_ANNOTATIONS },
  },
  list_recipes: {
    name: "list_recipes",
    description:
      "List all available recipes with per-minute rates, slag chance, and load classification, optionally filtered to only unlocked recipes.",
    inputSchema: {
      type: "object",
      properties: {
        onlyUnlocked: { type: "boolean", description: "Only return unlocked recipes" },
      },
      required: [],
      additionalProperties: false,
    },
    annotations: { ...READ_TOOL_ANNOTATIONS },
  },
  get_metrics: {
    name: "get_metrics",
    description:
      "Get production and efficiency metrics for the factory, including SPM, IPM, power grid status, and delivery statistics. windowTicks must be a positive integer if provided.",
    inputSchema: {
      type: "object",
      properties: {
        windowTicks: {
          type: "integer",
          description: "Number of ticks to aggregate metrics over (positive integer, default: 3600)",
        },
      },
      required: [],
      additionalProperties: false,
    },
    annotations: { ...READ_TOOL_ANNOTATIONS },
  },
  // --- Mutate Tools ---
  place_building: {
    name: "place_building",
    description:
      "Place a building (1x1 or 2x2 variant) at the specified coordinates with the given orientation and configuration.",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "integer", description: "X coordinate where to place the building (integer)" },
        y: { type: "integer", description: "Y coordinate where to place the building (integer)" },
        type: {
          type: "string",
          enum: [...PLACEABLE_BUILDING_TYPES],
          description: "Type of building to place",
        },
        direction: {
          type: "string",
          enum: [...DIRECTIONS],
          description: "Direction the building faces",
        },
        recipeId: {
          type: "string",
          enum: [...ALL_RECIPE_IDS],
          description: "Recipe ID for buildings that support recipes",
        },
        filterMaterial: {
          type: "string",
          enum: [...ALL_MATERIAL_IDS],
          description: "Filter material for filter-capable buildings",
        },
        undergroundMode: {
          type: "string",
          enum: [...UNDERGROUND_MODES],
          description: "Underground belt mode ('in' or 'out') when placing underground_belt",
        },
        outputSplit: {
          type: "string",
          enum: [...OUTPUT_SPLIT_MODES],
          description: "Output port split mode ('balanced' or 'slag_right') for 2x2 crafters (arc_smelter, press_assembler)",
        },
        variantId: {
          type: "string",
          enum: [...ALL_VARIANT_IDS],
          description: "Building variant ID (defaults to 'standard'; e.g. strip_excavator, deep_bore, arc_smelter, recuperative_kiln, press_assembler, cleanroom_fab, express_belt, buffer_belt, steam_turbine, solar_array)",
        },
        upgradeLevel: {
          type: "integer",
          enum: [...UPGRADE_LEVELS],
          description: "Building performance upgrade level (1-3, defaults to 1; higher levels scale 2x2 large facilities faster than 1x1 facilities and cost additional stockpile materials)",
        },
        replace: {
          type: "boolean",
          description:
            "Allow replacing compatible existing buildings or updating same-type settings in-place (default: true)",
        },
      },
      required: ["x", "y", "type", "direction"],
      additionalProperties: false,
    },
    annotations: { ...MUTATE_TOOL_ANNOTATIONS },
  },
  place_belt_line: {
    name: "place_belt_line",
    description:
      "Place a line of conveyor belts between two points, automatically creating corners as needed. Passing over existing belts updates their direction in-place at zero cost.",
    inputSchema: {
      type: "object",
      properties: {
        startX: { type: "integer", description: "Starting X coordinate (integer)" },
        startY: { type: "integer", description: "Starting Y coordinate (integer)" },
        endX: { type: "integer", description: "Ending X coordinate (integer)" },
        endY: { type: "integer", description: "Ending Y coordinate (integer)" },
        cornerFirst: {
          type: "string",
          enum: ["x", "y"],
          description: "Which axis to turn first when creating corners",
        },
        direction: {
          type: "string",
          enum: [...DIRECTIONS],
          description: "Explicit direction for single-tile belt placement (optional)",
        },
        variantId: {
          type: "string",
          enum: ["standard", "express_belt", "buffer_belt"],
          description: "Belt variant ID (defaults to 'standard')",
        },
        upgradeLevel: {
          type: "integer",
          enum: [...UPGRADE_LEVELS],
          description: "Belt performance upgrade level (1-3, defaults to 1)",
        },
      },
      required: ["startX", "startY", "endX", "endY"],
      additionalProperties: false,
    },
    annotations: { ...MUTATE_TOOL_ANNOTATIONS },
  },
  remove_area: {
    name: "remove_area",
    description:
      "Remove all removable buildings within a rectangular area, refunding 100% of their construction cost minus repair or thermal maintenance deductions on faulted or high-heat buildings.",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "integer", description: "Top-left X coordinate of the area (integer)" },
        y: { type: "integer", description: "Top-left Y coordinate of the area (integer)" },
        width: { type: "integer", description: "Width of the area (integer)" },
        height: { type: "integer", description: "Height of the area (integer)" },
      },
      required: ["x", "y", "width", "height"],
      additionalProperties: false,
    },
    annotations: { ...MUTATE_TOOL_ANNOTATIONS },
  },
  set_recipe: {
    name: "set_recipe",
    description:
      "Set the recipe, filter material (or null to clear), underground mode, output split, repair status, or performance upgrade (Lv.1 -> Lv.2 -> Lv.3) for a building at the specified location.",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "integer", description: "X coordinate of the target building (integer)" },
        y: { type: "integer", description: "Y coordinate of the target building (integer)" },
        recipeId: {
          type: "string",
          enum: [...ALL_RECIPE_IDS],
          description: "Recipe ID to set",
        },
        filterMaterial: {
          anyOf: [
            { type: "string", enum: [...ALL_MATERIAL_IDS] },
            { type: "null" },
          ],
          description: "Filter material to set, or null to clear the filter",
        },
        undergroundMode: {
          type: "string",
          enum: [...UNDERGROUND_MODES],
          description: "Underground belt mode ('in' or 'out') for underground_belt buildings",
        },
        outputSplit: {
          type: "string",
          enum: [...OUTPUT_SPLIT_MODES],
          description: "Output port split mode ('balanced' or 'slag_right') for 2x2 crafters",
        },
        repair: { type: "boolean", description: "Repair the building if it is faulted" },
        upgrade: {
          type: "boolean",
          description: "Upgrade the building by +1 level (Lv.1 -> Lv.2 -> Lv.3) using stockpile materials",
        },
        upgradeLevel: {
          type: "integer",
          enum: [...TARGET_UPGRADE_LEVELS],
          description: "Upgrade the building directly to target level (2 or 3) using stockpile materials",
        },
      },
      required: ["x", "y"],
      additionalProperties: false,
    },
    annotations: { ...MUTATE_TOOL_ANNOTATIONS },
  },
  rotate_building: {
    name: "rotate_building",
    description:
      "Rotate a building at the specified coordinates to a target direction or 90 degrees clockwise if direction is omitted.",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "integer", description: "X coordinate of the target building (integer)" },
        y: { type: "integer", description: "Y coordinate of the target building (integer)" },
        direction: {
          type: "string",
          enum: [...DIRECTIONS],
          description: "Target direction to face (rotates 90 degrees clockwise if omitted)",
        },
      },
      required: ["x", "y"],
      additionalProperties: false,
    },
    annotations: { ...MUTATE_TOOL_ANNOTATIONS },
  },
  repair_all: {
    name: "repair_all",
    description: "Repair all faulted buildings in the factory.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    annotations: { ...MUTATE_TOOL_ANNOTATIONS },
  },
  batch_actions: {
    name: "batch_actions",
    description:
      "Execute multiple actions in sequence. If atomic is true, all actions succeed or all changes are rolled back.",
    inputSchema: {
      type: "object",
      properties: {
        actions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: {
                type: "string",
                enum: [
                  "place_building",
                  "place_belt_line",
                  "remove_area",
                  "set_recipe",
                  "rotate_building",
                  "unlock_tech",
                ],
              },
              input: { type: "object" },
            },
            required: ["kind", "input"],
          },
          description: "List of actions to execute",
        },
        atomic: { type: "boolean", description: "Execute all actions atomically" },
      },
      required: ["actions"],
      additionalProperties: false,
    },
    annotations: { ...MUTATE_TOOL_ANNOTATIONS },
  },
  unlock_tech: {
    name: "unlock_tech",
    description:
      "Unlock a standard or endless technology using available research points. Returns success if unlocked, or error if prerequisites, deliveries, or points are insufficient.",
    inputSchema: {
      type: "object",
      properties: {
        techId: {
          type: "string",
          enum: [...ALL_TECH_IDS],
          description: "The technology ID to unlock",
        },
      },
      required: ["techId"],
      additionalProperties: false,
    },
    annotations: { ...MUTATE_TOOL_ANNOTATIONS },
  },
};

function cloneInputSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(schema)) as Record<string, unknown>;
}

/**
 * Build the list of active (unlocked) tool schemas with limits & descriptions
 * dynamically updated for the world's current agent capabilities.
 */
export function buildActiveToolSchemas(world: WorldState): ToolSchema[] {
  const exposed = new Set(getExposedTools(world));
  const caps = getAgentCapabilities(world);
  const hasWideScan = hasToolNode(world, "tool_wide_scan");
  const hasSurvey = hasToolNode(world, "tool_survey");
  const hasTelemetry = hasToolNode(world, "tool_telemetry");
  const hasBeltLine = hasToolNode(world, "tool_belt_line");
  const hasOpsControl = hasToolNode(world, "tool_ops_control");
  const hasAutoRepair = hasToolNode(world, "tool_auto_repair");

  const activeSchemas: ToolSchema[] = [];

  for (const toolName of ALL_TOOL_NAMES) {
    if (!exposed.has(toolName)) continue;

    const base = TOOL_SCHEMAS[toolName];
    const inputSchema = cloneInputSchema(base.inputSchema);
    const props = (inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
    let description = base.description;

    switch (toolName) {
      case "get_factory_summary": {
        description =
          hasWideScan
            ? "Get a comprehensive global summary of the factory state, telemetry counts, and agent capabilities (0 AP)."
            : hasTelemetry
              ? "Get a summary of the factory state with sensor/hub-scoped telemetry counts and agent capabilities (0 AP)."
              : "Get a baseline summary of the factory state and agent capabilities (0 AP; diagnostic counts omitted until tool_telemetry).";
        break;
      }
      case "inspect_region": {
        const maxDim = caps.limits.inspectMaxDim;
        const apCost = hasWideScan ? 0 : 1;
        const detailLevel = hasTelemetry
          ? "full telemetry, buffers, load, and 600-tick utilization"
          : hasSurvey
            ? "deposit remaining amounts (buffers/telemetry hidden)"
            : "terrain, ore types, and basic building metadata";
        description = `Inspect a rectangular region of the world (${apCost} AP, ${detailLevel}). Maximum region size is ${maxDim}x${maxDim}.`;
        if (props.width) {
          props.width.description = `Width of the region (integer, <= ${maxDim})`;
        }
        if (props.height) {
          props.height.description = `Height of the region (integer, <= ${maxDim})`;
        }
        break;
      }
      case "find_resources": {
        const apCost = hasWideScan ? 1 : 2;
        const limitText =
          caps.limits.findResourcesLimit !== null
            ? `max ${caps.limits.findResourcesLimit}`
            : "unlimited";
        const clusterText = caps.limits.findResourcesGroupByCluster
          ? "supports groupByCluster: true"
          : "groupByCluster locked (requires tool_wide_scan)";
        description = `Find raw ore deposits (${apCost} AP, ${limitText}, ${clusterText}).`;
        if (props.limit) {
          props.limit.description =
            caps.limits.findResourcesLimit !== null
              ? `Maximum number of results to return (positive integer, <= ${caps.limits.findResourcesLimit})`
              : "Maximum number of results to return (positive integer, unlimited)";
        }
        break;
      }
      case "list_recipes": {
        description = hasTelemetry
          ? "List all recipes with per-minute rates, slag chance, and load classification (0 AP)."
          : "List currently unlocked recipes (0 AP; onlyUnlocked: false and per-minute rates require tool_telemetry).";
        break;
      }
      case "get_metrics": {
        const apCost = hasWideScan ? 0 : 1;
        description = hasWideScan
          ? `Get global production and efficiency metrics (${apCost} AP, custom windowTicks 60..36000).`
          : `Get sensor/hub-scoped production and efficiency metrics (${apCost} AP, fixed 3600-tick window).`;
        if (props.windowTicks) {
          props.windowTicks.description = hasWideScan
            ? "Number of ticks to aggregate metrics over (integer 60..36000, default: 3600)"
            : "Fixed at 3600 ticks until tool_wide_scan is unlocked";
        }
        break;
      }
      case "place_building": {
        const apText = hasBeltLine ? "1 AP" : "2 AP machine / 1 AP belt";
        const replaceText = hasBeltLine ? "replace allowed (default: true)" : "replace locked (default: false)";
        const optsText = hasOpsControl
          ? "filterMaterial/undergroundMode/outputSplit unlocked"
          : "filterMaterial/undergroundMode/outputSplit locked (requires tool_ops_control)";
        description = `Place a building at (x, y) (${apText}; ${replaceText}; ${optsText}).`;
        if (props.replace) {
          props.replace.description = hasBeltLine
            ? "Allow replacing compatible existing buildings or updating same-type settings in-place (default: true)"
            : "Locked until tool_belt_line (default: false)";
        }
        break;
      }
      case "place_belt_line": {
        const maxLen = caps.limits.placeBeltLineMaxLength;
        const apText = caps.limits.batchAtomicAllowed
          ? "1 AP"
          : caps.limits.batchMaxItems >= 8
            ? "2 AP"
            : "ceil(len/4) min 2 AP";
        description = `Place a line of conveyor belts (${apText}, max Manhattan length ${maxLen ?? "unlimited"}).`;
        break;
      }
      case "remove_area": {
        const maxSize = caps.limits.removeAreaMaxSize;
        description = `Remove buildings within a rectangular area up to ${maxSize}x${maxSize} (1x1: 1 AP, area: 2 AP), refunding cost minus repair/thermal maintenance deductions.`;
        if (props.width) {
          props.width.description = `Width of the area (integer, <= ${maxSize})`;
        }
        if (props.height) {
          props.height.description = `Height of the area (integer, <= ${maxSize})`;
        }
        break;
      }
      case "set_recipe": {
        const apText = hasAutoRepair ? "0 AP up to 10/tick (repair/upgrade: 1 AP)" : "1 AP";
        description = hasOpsControl
          ? `Set recipe, filterMaterial, undergroundMode, outputSplit, repair, or upgrade (Lv.2/3) (${apText}).`
          : `Set recipeId or upgrade building performance (Lv.2/3) (${apText}; filter/underground/outputSplit/repair require tool_ops_control).`;
        break;
      }
      case "rotate_building": {
        const apText = hasAutoRepair ? "0 AP up to 10/tick" : "1 AP";
        description = `Rotate a building at (x, y) (${apText}).`;
        break;
      }
      case "repair_all": {
        const maxB = caps.limits.repairAllMaxBuildings;
        description =
          maxB === null
            ? "Repair all faulted buildings across the factory (2 AP)."
            : `Repair up to ${maxB} faulted buildings within sensor/hub telemetry coverage (2 AP).`;
        break;
      }
      case "batch_actions": {
        const maxItems = caps.limits.batchMaxItems;
        description = caps.limits.batchAtomicAllowed
          ? `Execute up to ${maxItems} actions in sequence with atomic rollback support and 20% AP discount.`
          : `Execute up to ${maxItems} actions in sequence (atomic: false only until tool_batch_atomic).`;
        break;
      }
      case "unlock_tech": {
        description =
          "Unlock a standard or endless factory technology using research points (1 AP).";
        break;
      }
    }

    activeSchemas.push({
      name: base.name,
      description,
      inputSchema,
      annotations: { ...base.annotations },
    });
  }

  return activeSchemas;
}
