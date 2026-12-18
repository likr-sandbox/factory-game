// Global power grid calculation and coal generator processing
// Pure TypeScript - ZERO imports or references to Phaser, window, document

import type { WorldState, BuildingState, PowerGridState, MaterialId } from "./types";
import {
  COAL_FUEL_TICKS,
  COAL_GENERATOR_POWER_SUPPLY_KW,
  HUB_POWER_SUPPLY_KW,
  MAX_OUTPUT_BUFFER,
  RECIPE_CATALOG,
} from "./catalog";
import { countBufferItems } from "./buffers";
import {
  countActiveMinerDeposits,
  getVariantActivePowerKw,
  getVariantDef,
  getVariantIdlePowerKw,
  isSteamTurbineLakeside,
} from "./variants";

export const SENSOR_MIN_POWER_RATIO = 0.5;

/**
 * Compute the instantaneous power demand (kW) of a single building.
 */
export function getBuildingPowerDemand(world: WorldState, building: BuildingState): number {
  switch (building.type) {
    case "belt":
      return building.faulted ? 0 : (getVariantDef("belt", building.variantId).activePowerKw ?? 0);

    case "underground_belt":
      return building.faulted ? 0 : (getVariantDef("underground_belt", building.variantId).activePowerKw ?? 0);

    case "splitter":
    case "filter_splitter":
    case "hub":
    case "coal_generator":
      return 0;

    case "sensor":
      return building.faulted ? 0 : (getVariantDef("sensor", building.variantId).activePowerKw ?? 5);

    case "miner": {
      const idleKw = getVariantIdlePowerKw(building);
      if (building.faulted) return idleKw;
      const activeDeposits = countActiveMinerDeposits(world, building);
      if (activeDeposits <= 0) return idleKw;
      if (countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) return idleKw;
      return getVariantActivePowerKw(building, activeDeposits);
    }

    case "smelter":
    case "assembler": {
      const idleKw = getVariantIdlePowerKw(building);
      if (building.faulted || !building.recipeId) return idleKw;
      const recipe = Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, building.recipeId)
        ? RECIPE_CATALOG[building.recipeId]
        : undefined;
      if (!recipe || recipe.building !== building.type) return idleKw;

      const outputCount = countBufferItems(building.outputBuffer);
      const baseOutputCount = Object.values(recipe.outputs).reduce((s, v) => s + (v || 0), 0);
      if (outputCount >= MAX_OUTPUT_BUFFER || outputCount + baseOutputCount > MAX_OUTPUT_BUFFER) {
        return idleKw;
      }

      for (const [mat, amount] of Object.entries(recipe.inputs)) {
        const available = building.inputBuffer[mat as MaterialId] || 0;
        if (available < (amount || 0)) {
          return idleKw;
        }
      }

      return getVariantActivePowerKw(building);
    }

    case "recycler": {
      const idleKw = getVariantIdlePowerKw(building);
      if (building.faulted) return idleKw;
      if ((building.inputBuffer.slag ?? 0) < 1) return idleKw;
      if (countBufferItems(building.outputBuffer) >= MAX_OUTPUT_BUFFER) return idleKw;
      return getVariantActivePowerKw(building);
    }
  }
}

export interface PowerGridBreakdown extends PowerGridState {
  fuelFreeSupplyKw: number;
  fuelSupplyKw: number;
  fuelDemandKw: number;
}

/**
 * Compute aggregate supply partitioned into fuel-free (Hub / solar) and fuel-burning supply,
 * demand, powerRatio, and generator counts across the global grid.
 */
export function calculatePowerGridBreakdown(world: WorldState): PowerGridBreakdown {
  let fuelFreeSupplyKw = 0;
  let fuelSupplyKw = 0;
  let demandKw = 0;
  let generatorCount = 0;
  let activeGeneratorCount = 0;

  for (const building of Object.values(world.buildings)) {
    if (building.type === "hub") {
      fuelFreeSupplyKw += HUB_POWER_SUPPLY_KW;
    } else if (building.type === "coal_generator") {
      generatorCount++;
      const variantDef = getVariantDef("coal_generator", building.variantId);
      if (variantDef.fuelFree) {
        if (!building.faulted) {
          activeGeneratorCount++;
          fuelFreeSupplyKw += variantDef.powerSupplyKw ?? 45;
        }
      } else if (
        !building.faulted &&
        ((building.fuelTicksRemaining ?? 0) > 0 || (building.inputBuffer.coal ?? 0) > 0)
      ) {
        activeGeneratorCount++;
        if (variantDef.id === "steam_turbine") {
          fuelSupplyKw += isSteamTurbineLakeside(world, building)
            ? (variantDef.powerSupplyLakesideKw ?? 720)
            : (variantDef.powerSupplyInlandKw ?? 480);
        } else {
          fuelSupplyKw += variantDef.powerSupplyKw ?? COAL_GENERATOR_POWER_SUPPLY_KW;
        }
      }
    }

    demandKw += getBuildingPowerDemand(world, building);
  }

  const supplyKw = fuelFreeSupplyKw + fuelSupplyKw;
  const powerRatio = demandKw <= 0 ? 1 : supplyKw <= 0 ? 0 : Math.min(1, supplyKw / demandKw);
  const fuelDemandKw = Math.max(0, demandKw - fuelFreeSupplyKw);

  return {
    supplyKw,
    demandKw,
    powerRatio,
    generatorCount,
    activeGeneratorCount,
    fuelFreeSupplyKw,
    fuelSupplyKw,
    fuelDemandKw,
  };
}

/**
 * Compute aggregate supply, demand, powerRatio, and generator counts across the global grid.
 */
export function calculatePowerGrid(world: WorldState): PowerGridState {
  const { supplyKw, demandKw, powerRatio, generatorCount, activeGeneratorCount } =
    calculatePowerGridBreakdown(world);

  return {
    supplyKw,
    demandKw,
    powerRatio,
    generatorCount,
    activeGeneratorCount,
  };
}

/**
 * Calculate the current power grid, store it on `world.power`, and advance coal generator fuel burn
 * using merit-order dispatch (fuel-free Hub/solar supply covers base demand first).
 */
export function processCoalGenerators(world: WorldState): PowerGridState {
  const breakdown = calculatePowerGridBreakdown(world);
  const grid: PowerGridState = {
    supplyKw: breakdown.supplyKw,
    demandKw: breakdown.demandKw,
    powerRatio: breakdown.powerRatio,
    generatorCount: breakdown.generatorCount,
    activeGeneratorCount: breakdown.activeGeneratorCount,
  };
  world.power = grid;

  const burnRate =
    breakdown.fuelSupplyKw <= 0
      ? 0
      : Math.max(0.2, Math.min(1, breakdown.fuelDemandKw / breakdown.fuelSupplyKw));

  for (const building of Object.values(world.buildings)) {
    if (building.type !== "coal_generator") continue;
    if (building.faulted) continue;

    const variantDef = getVariantDef("coal_generator", building.variantId);
    if (variantDef.fuelFree) {
      building.idleTicks = 0;
      continue;
    }

    const burnMultiplier = variantDef.fuelBurnMultiplier ?? 1;

    if ((building.fuelTicksRemaining ?? 0) <= 0 && (building.inputBuffer.coal ?? 0) >= 1) {
      building.inputBuffer.coal = (building.inputBuffer.coal ?? 0) - 1;
      building.fuelTicksRemaining = (building.fuelTicksRemaining ?? 0) + COAL_FUEL_TICKS;
    }

    if ((building.fuelTicksRemaining ?? 0) > 0) {
      building.fuelTicksRemaining = Math.max(
        0,
        (building.fuelTicksRemaining ?? 0) - burnRate * burnMultiplier
      );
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
