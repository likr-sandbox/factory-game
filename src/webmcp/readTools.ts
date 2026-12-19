// WebMCP read tool handlers wrapping src/sim/query.ts
// Pure TypeScript - ZERO Phaser dependencies

import type { WorldState, MaterialId, RecipeId } from "../sim/types";
import {
  getFactorySummary,
  inspectRegion,
  findResources,
  listRecipes,
  getMetrics,
  type RecipeInfo,
} from "../sim/query";
import { RECIPE_CATALOG } from "../sim/catalog";
import { TICKS_PER_MINUTE } from "../sim/constants";
import { HIGH_LOAD_RECIPES } from "../sim/reliability";
import { getHubCenter } from "../sim/world";
import { getBuildingVariants } from "../sim/variants";
import { getEffectiveSpeedMultiplier, getUpgradeStepCost } from "../sim/upgrades";
import type { ReadToolName } from "./types";
import { ORE_MATERIALS } from "./schemas";

export interface ResourceClusterInfo {
  clusterId: string;
  material: MaterialId;
  tileCount: number;
  totalRemaining: number;
  center: { x: number; y: number };
  nearestTile: { x: number; y: number };
  distanceManhattan: number;
  distanceEuclidean: number;
}

export interface VariantRecipeRateInfo {
  speedMultiplier: number;
  upgradeSpeedMultipliers: Record<1 | 2 | 3, number>;
  outputsPerMin: Partial<Record<MaterialId, number>>;
  upgradeOutputsPerMin: Record<1 | 2 | 3, Partial<Record<MaterialId, number>>>;
  upgradeCosts: Record<2 | 3, Partial<Record<MaterialId, number>>>;
  slagChance: number;
  inputRebateRate?: number;
}

export interface EnrichedRecipeInfo extends RecipeInfo {
  slagChance: number;
  inputsPerMin: Partial<Record<MaterialId, number>>;
  outputsPerMin: Partial<Record<MaterialId, number>>;
  highLoad: boolean;
  variantRates: Record<string, VariantRecipeRateInfo>;
}

function findResourceClusters(
  world: WorldState,
  params: { material?: MaterialId; onlyAvailable?: boolean; limit?: number }
): ResourceClusterInfo[] {
  const { material, onlyAvailable = true, limit } = params;
  const width = world.width;
  const height = world.height;
  const visited = new Uint8Array(width * height);
  const clusters: ResourceClusterInfo[] = [];
  let nextClusterNum = 0;
  const hc = getHubCenter(world);

  const dirs: readonly (readonly [number, number])[] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIdx = y * width + x;
      if (visited[startIdx]) continue;

      const startTile = world.tiles[y]?.[x];
      if (!startTile?.deposit) continue;

      const clusterMaterial = startTile.deposit.material;
      const queue: Array<{ x: number; y: number }> = [{ x, y }];
      visited[startIdx] = 1;

      let head = 0;
      let tileCount = 0;
      let sumX = 0;
      let sumY = 0;
      let totalRemaining = 0;
      let nearestTile = { x, y };
      let nearestManhattan = Math.abs(x - hc.x) + Math.abs(y - hc.y);
      let nearestEuclidean = Math.hypot(x - hc.x, y - hc.y);

      while (head < queue.length) {
        const cur = queue[head++]!;
        const curTile = world.tiles[cur.y]?.[cur.x];
        if (!curTile?.deposit) continue;

        tileCount++;
        sumX += cur.x;
        sumY += cur.y;
        totalRemaining += curTile.deposit.remaining;

        const dx = cur.x - hc.x;
        const dy = cur.y - hc.y;
        const manhattan = Math.abs(dx) + Math.abs(dy);
        const euclidean = Math.sqrt(dx * dx + dy * dy);
        if (
          manhattan < nearestManhattan ||
          (manhattan === nearestManhattan && euclidean < nearestEuclidean)
        ) {
          nearestManhattan = manhattan;
          nearestEuclidean = euclidean;
          nearestTile = { x: cur.x, y: cur.y };
        }

        for (const [ox, oy] of dirs) {
          const nx = cur.x + ox;
          const ny = cur.y + oy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const nIdx = ny * width + nx;
          if (visited[nIdx]) continue;
          const nTile = world.tiles[ny]?.[nx];
          if (!nTile?.deposit || nTile.deposit.material !== clusterMaterial) continue;
          visited[nIdx] = 1;
          queue.push({ x: nx, y: ny });
        }
      }

      if (material !== undefined && clusterMaterial !== material) continue;
      if (onlyAvailable && totalRemaining <= 0) continue;

      clusters.push({
        clusterId: `cluster_${nextClusterNum++}`,
        material: clusterMaterial,
        tileCount,
        totalRemaining,
        center: {
          x: sumX / tileCount,
          y: sumY / tileCount,
        },
        nearestTile,
        distanceManhattan: nearestManhattan,
        distanceEuclidean: nearestEuclidean,
      });
    }
  }

  clusters.sort(
    (a, b) =>
      a.distanceManhattan - b.distanceManhattan ||
      a.distanceEuclidean - b.distanceEuclidean
  );

  if (limit !== undefined && limit > 0) {
    return clusters.slice(0, limit);
  }

  return clusters;
}

/**
 * Create read tool handlers that wrap query functions.
 * Returns raw objects/arrays directly (no { success: true } wrapping).
 */
export function createReadToolHandlers(
  getWorld: () => WorldState
): Record<ReadToolName, (input: Record<string, unknown>) => unknown> {
  return {
    get_factory_summary: (input: Record<string, unknown>) => {
      // Validate input is an object
      if (input === null || typeof input !== "object") {
        throw new Error("get_factory_summary: input must be an object");
      }
      const world = getWorld();
      return getFactorySummary(world);
    },

    inspect_region: (input: Record<string, unknown>) => {
      // Validate required parameters
      const { x, y, width, height } = input;

      if (x === undefined || y === undefined || width === undefined || height === undefined) {
        throw new Error(
          "inspect_region: missing required parameters x, y, width, height"
        );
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
        throw new Error(
          "inspect_region: parameters x, y, width, height must be integers"
        );
      }

      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
        throw new Error(
          "inspect_region: parameters x, y, width, height must be finite numbers"
        );
      }

      // Enforce maximum size limit of 24x24
      if (width > 24 || height > 24) {
        throw new Error(
          "inspect_region: width and height must be <= 24"
        );
      }

      if (width <= 0 || height <= 0) {
        throw new Error(
          "inspect_region: width and height must be > 0"
        );
      }

      const world = getWorld();
      return inspectRegion(world, { x, y, width, height });
    },

    find_resources: (input: Record<string, unknown>) => {
      // Validate input is an object or undefined
      if (input !== undefined && (input === null || typeof input !== "object")) {
        throw new Error("find_resources: input must be an object");
      }

      const params = input || {};
      const material = params.material;
      const onlyAvailable = params.onlyAvailable;
      const limit = params.limit;
      const groupByCluster = params.groupByCluster;

      if (material !== undefined) {
        if (typeof material !== "string" || !ORE_MATERIALS.includes(material as MaterialId)) {
          throw new Error(
            `find_resources: material must be one of ${ORE_MATERIALS.join(", ")}`
          );
        }
      }

      if (onlyAvailable !== undefined && typeof onlyAvailable !== "boolean") {
        throw new Error("find_resources: onlyAvailable must be a boolean");
      }

      if (groupByCluster !== undefined && typeof groupByCluster !== "boolean") {
        throw new Error("find_resources: groupByCluster must be a boolean");
      }

      // Validate limit is a positive integer if provided
      if (limit !== undefined) {
        if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0) {
          throw new Error("find_resources: limit must be a positive integer");
        }
      }

      const world = getWorld();
      if (groupByCluster === true) {
        return findResourceClusters(world, {
          material: material as MaterialId | undefined,
          onlyAvailable,
          limit,
        });
      }

      return findResources(world, {
        material: material as MaterialId | undefined,
        onlyAvailable,
        limit,
      });
    },

    list_recipes: (input: Record<string, unknown>) => {
      // Validate input is an object or undefined
      if (input !== undefined && (input === null || typeof input !== "object")) {
        throw new Error("list_recipes: input must be an object");
      }

      const params = input || {};
      const onlyUnlocked = params.onlyUnlocked;
      if (onlyUnlocked !== undefined && typeof onlyUnlocked !== "boolean") {
        throw new Error("list_recipes: onlyUnlocked must be a boolean");
      }

      const world = getWorld();
      const recipes = listRecipes(world, { onlyUnlocked });
      return recipes.map((r): EnrichedRecipeInfo => {
        const factor = TICKS_PER_MINUTE / r.craftTicks;
        const inputsPerMin: Partial<Record<MaterialId, number>> = {};
        for (const [mat, amount] of Object.entries(r.inputs)) {
          if (amount !== undefined) {
            inputsPerMin[mat as MaterialId] = amount * factor;
          }
        }
        const outputsPerMin: Partial<Record<MaterialId, number>> = {};
        for (const [mat, amount] of Object.entries(r.outputs)) {
          if (amount !== undefined) {
            outputsPerMin[mat as MaterialId] = amount * factor;
          }
        }
        const catalogEntry = RECIPE_CATALOG[r.id as RecipeId];
        const baseSlag = catalogEntry?.slagChance ?? 0;
        const variantRates: Record<string, VariantRecipeRateInfo> = {};
        for (const vDef of getBuildingVariants(r.building)) {
          const speedMult = vDef.speedMultiplier ?? 1.0;
          const upgSpeeds: Record<1 | 2 | 3, number> = {
            1: getEffectiveSpeedMultiplier({ type: r.building, variantId: vDef.id, upgradeLevel: 1 }),
            2: getEffectiveSpeedMultiplier({ type: r.building, variantId: vDef.id, upgradeLevel: 2 }),
            3: getEffectiveSpeedMultiplier({ type: r.building, variantId: vDef.id, upgradeLevel: 3 }),
          };
          const scaleOutputs = (mult: number): Partial<Record<MaterialId, number>> => {
            const out: Partial<Record<MaterialId, number>> = {};
            for (const [mat, amount] of Object.entries(outputsPerMin)) {
              if (amount !== undefined) {
                out[mat as MaterialId] = Math.round(amount * mult * 100) / 100;
              }
            }
            return out;
          };
          const vOutputsPerMin = scaleOutputs(speedMult);
          variantRates[vDef.id] = {
            speedMultiplier: speedMult,
            upgradeSpeedMultipliers: upgSpeeds,
            outputsPerMin: vOutputsPerMin,
            upgradeOutputsPerMin: {
              1: scaleOutputs(upgSpeeds[1]),
              2: scaleOutputs(upgSpeeds[2]),
              3: scaleOutputs(upgSpeeds[3]),
            },
            upgradeCosts: {
              2: getUpgradeStepCost(r.building, vDef.id, 2),
              3: getUpgradeStepCost(r.building, vDef.id, 3),
            },
            slagChance: Math.round((baseSlag * (vDef.slagMultiplier ?? 1.0) + (vDef.slagBonus ?? 0)) * 1000) / 1000,
            ...(vDef.inputRebateRate !== undefined ? { inputRebateRate: vDef.inputRebateRate } : {}),
          };
        }
        return {
          ...r,
          slagChance: baseSlag,
          inputsPerMin,
          outputsPerMin,
          highLoad: HIGH_LOAD_RECIPES.has(r.id),
          variantRates,
        };
      });
    },

    get_metrics: (input: Record<string, unknown>) => {
      // Validate input is an object or undefined
      if (input !== undefined && (input === null || typeof input !== "object")) {
        throw new Error("get_metrics: input must be an object");
      }

      const params = input || {};
      const windowTicks = params.windowTicks as number | undefined;

      // Validate windowTicks is a positive integer if provided
      if (windowTicks !== undefined) {
        if (typeof windowTicks !== "number" || !Number.isInteger(windowTicks) || windowTicks <= 0) {
          throw new Error("get_metrics: windowTicks must be a positive integer");
        }
      }

      const world = getWorld();
      return getMetrics(world, { windowTicks });
    },
  };
}
