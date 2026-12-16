// Global power grid calculation and coal generator processing
// Pure TypeScript - ZERO imports or references to Phaser, window, document

import type { WorldState, BuildingState, PowerGridState, MaterialId, RecipeId } from "./types";
import {
  COAL_FUEL_TICKS,
  COAL_GENERATOR_POWER_SUPPLY_KW,
  HUB_POWER_SUPPLY_KW,
  MAX_OUTPUT_BUFFER,
  RECIPE_CATALOG,
} from "./catalog";
import { countBufferItems } from "./buffers";
import { inBounds } from "./world";

export const SENSOR_MIN_POWER_RATIO = 0.5;

function getActiveSmelterPowerDraw(recipeId: RecipeId): number {
  switch (recipeId) {
    case "iron_plate":
    case "copper_plate":
      return 20;
    case "iron_plate_high":
    case "copper_plate_high":
    case "steel_plate":
    case "silicon_wafer":
      return 30;
    default:
      return 4;
  }
}

function getActiveAssemblerPowerDraw(recipeId: RecipeId): number {
  switch (recipeId) {
    case "iron_gear":
    case "copper_wire":
      return 20;
    case "circuit_board":
    case "microchip":
    case "automation_module":
      return 35;
    default:
      return 4;
  }
}

/**
 * Compute the instantaneous power demand (kW) of a single building.
 */
export function getBuildingPowerDemand(world: WorldState, building: BuildingState): number {
  switch (building.type) {
    case "belt":
    case "splitter":
    case "underground_belt":
    case "filter_splitter":
    case "hub":
    case "coal_generator":
      return 0;

    case "sensor":
      return building.faulted ? 0 : 5;

    case "miner": {
      if (building.faulted) return 2;
      if (!inBounds(world, building.x, building.y)) return 2;
      const tile = world.tiles[building.y]?.[building.x];
      if (!tile?.deposit || tile.deposit.remaining <= 0) return 2;
      if (countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) return 2;
      return 10;
    }

    case "smelter":
    case "assembler": {
      if (building.faulted || !building.recipeId) return 4;
      const recipe = Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, building.recipeId)
        ? RECIPE_CATALOG[building.recipeId]
        : undefined;
      if (!recipe || recipe.building !== building.type) return 4;

      const outputCount = countBufferItems(building.outputBuffer);
      const baseOutputCount = Object.values(recipe.outputs).reduce((s, v) => s + (v || 0), 0);
      if (outputCount >= MAX_OUTPUT_BUFFER || outputCount + baseOutputCount > MAX_OUTPUT_BUFFER) {
        return 4;
      }

      for (const [mat, amount] of Object.entries(recipe.inputs)) {
        const available = building.inputBuffer[mat as MaterialId] || 0;
        if (available < (amount || 0)) {
          return 4;
        }
      }

      return building.type === "smelter"
        ? getActiveSmelterPowerDraw(recipe.id)
        : getActiveAssemblerPowerDraw(recipe.id);
    }

    case "recycler": {
      if (building.faulted) return 4;
      if ((building.inputBuffer.slag ?? 0) < 1) return 4;
      if (countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) return 4;
      return 25;
    }
  }
}

/**
 * Compute aggregate supply, demand, powerRatio, and generator counts across the global grid.
 */
export function calculatePowerGrid(world: WorldState): PowerGridState {
  let supplyKw = 0;
  let demandKw = 0;
  let generatorCount = 0;
  let activeGeneratorCount = 0;

  for (const building of Object.values(world.buildings)) {
    if (building.type === "hub") {
      supplyKw += HUB_POWER_SUPPLY_KW;
    } else if (building.type === "coal_generator") {
      generatorCount++;
      if (
        !building.faulted &&
        ((building.fuelTicksRemaining ?? 0) > 0 || (building.inputBuffer.coal ?? 0) > 0)
      ) {
        activeGeneratorCount++;
        supplyKw += COAL_GENERATOR_POWER_SUPPLY_KW;
      }
    }

    demandKw += getBuildingPowerDemand(world, building);
  }

  const powerRatio = demandKw <= 0 ? 1 : supplyKw <= 0 ? 0 : Math.min(1, supplyKw / demandKw);

  return {
    supplyKw,
    demandKw,
    powerRatio,
    generatorCount,
    activeGeneratorCount,
  };
}

/**
 * Calculate the current power grid, store it on `world.power`, and advance coal generator fuel burn.
 */
export function processCoalGenerators(world: WorldState): PowerGridState {
  const grid = calculatePowerGrid(world);
  world.power = grid;

  const burnRate =
    grid.supplyKw <= 0 ? 0 : Math.max(0.2, Math.min(1, grid.demandKw / grid.supplyKw));

  for (const building of Object.values(world.buildings)) {
    if (building.type !== "coal_generator") continue;
    if (building.faulted) continue;

    if ((building.fuelTicksRemaining ?? 0) <= 0 && (building.inputBuffer.coal ?? 0) >= 1) {
      building.inputBuffer.coal = (building.inputBuffer.coal ?? 0) - 1;
      building.fuelTicksRemaining = (building.fuelTicksRemaining ?? 0) + COAL_FUEL_TICKS;
    }

    if ((building.fuelTicksRemaining ?? 0) > 0) {
      building.fuelTicksRemaining = Math.max(0, (building.fuelTicksRemaining ?? 0) - burnRate);
      if (building.fuelTicksRemaining <= 1e-9) {
        building.fuelTicksRemaining = 0;
      }
      building.idleTicks = 0;
    } else {
      building.idleTicks++;
    }
  }

  return grid;
}
