// WebMCP JSON Schemas for factory game tools
// Pure TypeScript - ZERO Phaser dependencies

import type { WebMcpToolName, ReadToolName, MutateToolName } from "./types";
import type { BuildingType, MaterialId, RecipeId, TechId, AnyTechId, Direction, UndergroundMode } from "../sim/types";
import { BUILDING_CATALOG, MATERIAL_CATALOG, RECIPE_CATALOG, TECH_CATALOG } from "../sim/catalog";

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

export interface ToolSchema {
  name: WebMcpToolName;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const TOOL_SCHEMAS: Record<WebMcpToolName, ToolSchema> = {
  // --- Read Tools ---
  get_factory_summary: {
    name: "get_factory_summary",
    description:
      "Get a comprehensive summary of the current factory state including buildings, resources, power, stockpile, and production metrics.",
    inputSchema: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
  },
  inspect_region: {
    name: "inspect_region",
    description:
      "Inspect a rectangular region of the world, returning terrain, buildings, and resources within the bounds. Parameters x, y, width, height must be integers. Maximum region size is 24x24.",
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
  },
  // --- Mutate Tools ---
  place_building: {
    name: "place_building",
    description:
      "Place a building at the specified coordinates with the given orientation and configuration.",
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
        replace: {
          type: "boolean",
          description:
            "Allow replacing compatible existing buildings or updating same-type settings in-place (default: true)",
        },
      },
      required: ["x", "y", "type", "direction"],
      additionalProperties: false,
    },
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
      },
      required: ["startX", "startY", "endX", "endY"],
      additionalProperties: false,
    },
  },
  remove_area: {
    name: "remove_area",
    description:
      "Remove all removable buildings within a rectangular area, refunding 100% of their construction cost.",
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
  },
  set_recipe: {
    name: "set_recipe",
    description:
      "Set the recipe, filter material (or null to clear), underground mode, or repair status for a building at the specified location.",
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
        repair: { type: "boolean", description: "Repair the building if it is faulted" },
      },
      required: ["x", "y"],
      additionalProperties: false,
    },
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
  },
};
