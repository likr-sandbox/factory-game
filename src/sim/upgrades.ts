// Building performance upgrade definitions & effective stat calculations (Lv.1 -> Lv.2 -> Lv.3)
// Pure TypeScript - ZERO imports or references to Phaser, window, document
//
// Design principles:
// - Pure speed, power, fuel, thermal, conservation, and logistics balance (zero artificial bonuses/penalties)
// - Optimal facility ratios shift monotonically across Lv.1 -> Lv.2 -> Lv.3
// - 2x2 large (heavy) facilities have strictly higher upgrade scaling ratios than all 1x1 facilities
//   so upgrading naturally reduces the count of large buildings needed per production target

import type {
  BuildingState,
  BuildingType,
  MaterialId,
  UpgradeLevel,
  WorldState,
} from "./types";
import {
  getBuildingCost,
  getVariantActivePowerKw,
  getVariantDef,
  getVariantIdlePowerKw,
  isSteamTurbineLakeside,
  normalizeVariantId,
} from "./variants";

export const MIN_UPGRADE_LEVEL: UpgradeLevel = 1;
export const MAX_UPGRADE_LEVEL: UpgradeLevel = 3;
export const UPGRADE_LEVELS: readonly UpgradeLevel[] = [1, 2, 3] as const;

export const UPGRADEABLE_BUILDING_TYPES: ReadonlySet<BuildingType> = new Set([
  "miner",
  "smelter",
  "assembler",
  "coal_generator",
  "recycler",
  "belt",
  "underground_belt",
  "sensor",
]);

export interface UpgradeTierSpec {
  cost: Partial<Record<MaterialId, number>>;
  speedMultiplier?: number;
  powerDemandMultiplier?: number;
  idlePowerMultiplier?: number;
  powerSupplyKw?: number;
  powerSupplyLakesideKw?: number;
  powerSupplyInlandKw?: number;
  fuelBurnMultiplier?: number;
  depositConsumeMultiplier?: number;
  slagBonus?: number;
  slagMultiplier?: number;
  inputRebateRate?: number;
  heatMultiplierScale?: number;
  recycleExtractInterval?: number;
  moveInterval?: number;
  beltCapacity?: number;
  undergroundRange?: number;
  transitCapacity?: number;
  transitStepMultiplier?: number;
  sensorRange?: number;
  sensorHeatFactor?: number;
  sensorClampRatio?: number;
}

export type VariantUpgradeTable = Record<2 | 3, UpgradeTierSpec>;

/**
 * Per-(buildingType, variantId) upgrade specifications for Lv.2 and Lv.3.
 * Lv.1 values come directly from VARIANT_CATALOG.
 *
 * Scaling overview (Lv.2 / Lv.3 ratio vs Lv.1):
 * - 1x1 Standard:
 *   - miner:standard          1.25x / 1.50x  (60 -> 75 -> 90/min)
 *   - smelter:standard        1.50x / 2.00x  (1.0x -> 1.5x -> 2.0x)
 *   - assembler:standard      1.25x / 1.50x  (1.0x -> 1.25x -> 1.5x)
 *   - coal_generator:standard 1.30x / 1.60x  (+150 -> +195 -> +240 kW; 15 -> 18 -> 20 coal/min)
 *   - recycler:standard       1.25x / 1.50x  (120 -> 150 -> 180/min)
 * - 1x1 Precision:
 *   - miner:deep_bore         1.20x / 1.40x  (45 -> 54 -> 63/min; deposit 0.70 -> 0.60 -> 0.50)
 *   - smelter:recuperative    1.33x / 1.67x  (0.75x -> 1.0x -> 1.25x; slag 0.50 -> 0.35 -> 0.20)
 *   - assembler:cleanroom_fab 1.20x / 1.40x  (0.75x -> 0.9x -> 1.05x; rebate 15% -> 20% -> 25%)
 *   - coal_generator:solar    1.33x / 1.67x  (+45 -> +60 -> +75 kW)
 *   - recycler:refining_sep   1.25x / 1.50x  (60 -> 75 -> 90/min; bonus plate every 4 -> 3 -> 2)
 * - 2x2 Large (Heavy) — strictly higher scaling ratio than ALL 1x1 facilities:
 *   - miner:strip_excavator   1.67x / 2.33x  (1.5x -> 2.5x -> 3.5x/tile; 4 tiles: 360 -> 600 -> 840/min)
 *   - smelter:arc_smelter     1.83x / 2.67x  (3.0x -> 5.5x -> 8.0x; slagBonus +10% -> +7% -> +5%)
 *   - assembler:press_assem.  2.00x / 3.00x  (3.0x -> 6.0x -> 9.0x)
 *   - coal_generator:turbine  1.75x / 2.50x  (lakeside +720 -> +1260 -> +1800 kW; 60 -> 90 -> 120 coal/min)
 */
export const UPGRADE_CATALOG: Partial<Record<BuildingType, Record<string, VariantUpgradeTable>>> = {
  miner: {
    standard: {
      2: {
        cost: { iron_plate: 8, iron_gear: 4, copper_wire: 4 },
        speedMultiplier: 1.25,
        powerDemandMultiplier: 1.3,
        idlePowerMultiplier: 1.25,
      },
      3: {
        cost: { iron_gear: 8, steel_plate: 4, circuit_board: 2 },
        speedMultiplier: 1.5,
        powerDemandMultiplier: 1.6,
        idlePowerMultiplier: 1.5,
      },
    },
    deep_bore: {
      2: {
        cost: { copper_plate: 8, copper_wire: 12, iron_gear: 4 },
        speedMultiplier: 0.9,
        powerDemandMultiplier: 1.25,
        idlePowerMultiplier: 1.25,
        depositConsumeMultiplier: 0.6,
      },
      3: {
        cost: { steel_plate: 4, silicon_wafer: 4, circuit_board: 2 },
        speedMultiplier: 1.05,
        powerDemandMultiplier: 1.5,
        idlePowerMultiplier: 1.5,
        depositConsumeMultiplier: 0.5,
      },
    },
    strip_excavator: {
      2: {
        cost: { iron_plate: 30, iron_gear: 18, copper_wire: 16 },
        speedMultiplier: 2.5,
        powerDemandMultiplier: 1.4,
        idlePowerMultiplier: 1.25,
        depositConsumeMultiplier: 1.05,
        heatMultiplierScale: 1.15,
      },
      3: {
        cost: { steel_plate: 16, iron_gear: 24, circuit_board: 8 },
        speedMultiplier: 3.5,
        powerDemandMultiplier: 1.8,
        idlePowerMultiplier: 1.5,
        depositConsumeMultiplier: 0.95,
        heatMultiplierScale: 1.3,
      },
    },
  },

  smelter: {
    standard: {
      2: {
        cost: { iron_plate: 10, iron_gear: 4, copper_plate: 4 },
        speedMultiplier: 1.5,
        powerDemandMultiplier: 1.4,
        idlePowerMultiplier: 1.25,
      },
      3: {
        cost: { steel_plate: 6, iron_gear: 6, circuit_board: 2 },
        speedMultiplier: 2.0,
        powerDemandMultiplier: 1.8,
        idlePowerMultiplier: 1.5,
      },
    },
    recuperative_kiln: {
      2: {
        cost: { copper_plate: 10, copper_wire: 10, iron_gear: 4 },
        speedMultiplier: 1.0,
        powerDemandMultiplier: 1.25,
        idlePowerMultiplier: 1.25,
        slagMultiplier: 0.35,
      },
      3: {
        cost: { steel_plate: 6, silicon_wafer: 4, circuit_board: 2 },
        speedMultiplier: 1.25,
        powerDemandMultiplier: 1.5,
        idlePowerMultiplier: 1.5,
        slagMultiplier: 0.2,
      },
    },
    arc_smelter: {
      2: {
        cost: { iron_plate: 36, iron_gear: 18, copper_wire: 20 },
        speedMultiplier: 5.5,
        powerDemandMultiplier: 1.5,
        idlePowerMultiplier: 1.25,
        slagBonus: 0.07,
        heatMultiplierScale: 1.15,
      },
      3: {
        cost: { steel_plate: 20, silicon_wafer: 12, circuit_board: 10 },
        speedMultiplier: 8.0,
        powerDemandMultiplier: 2.0,
        idlePowerMultiplier: 1.5,
        slagBonus: 0.05,
        heatMultiplierScale: 1.3,
      },
    },
  },

  assembler: {
    standard: {
      2: {
        cost: { iron_plate: 10, iron_gear: 6, copper_wire: 8 },
        speedMultiplier: 1.25,
        powerDemandMultiplier: 1.3,
        idlePowerMultiplier: 1.25,
      },
      3: {
        cost: { steel_plate: 6, iron_gear: 8, circuit_board: 3 },
        speedMultiplier: 1.5,
        powerDemandMultiplier: 1.6,
        idlePowerMultiplier: 1.5,
      },
    },
    cleanroom_fab: {
      2: {
        cost: { copper_plate: 12, copper_wire: 18, iron_gear: 6 },
        speedMultiplier: 0.9,
        powerDemandMultiplier: 1.2,
        idlePowerMultiplier: 1.25,
        inputRebateRate: 0.2,
      },
      3: {
        cost: { steel_plate: 6, silicon_wafer: 6, circuit_board: 4 },
        speedMultiplier: 1.05,
        powerDemandMultiplier: 1.4,
        idlePowerMultiplier: 1.5,
        inputRebateRate: 0.25,
      },
    },
    press_assembler: {
      2: {
        cost: { iron_plate: 36, iron_gear: 24, copper_wire: 20 },
        speedMultiplier: 6.0,
        powerDemandMultiplier: 1.6,
        idlePowerMultiplier: 1.25,
        heatMultiplierScale: 1.15,
      },
      3: {
        cost: { steel_plate: 22, iron_gear: 28, circuit_board: 12 },
        speedMultiplier: 9.0,
        powerDemandMultiplier: 2.2,
        idlePowerMultiplier: 1.5,
        heatMultiplierScale: 1.3,
      },
    },
  },

  coal_generator: {
    standard: {
      2: {
        cost: { iron_plate: 12, iron_gear: 6, copper_plate: 6 },
        powerSupplyKw: 195,
        fuelBurnMultiplier: 1.2,
      },
      3: {
        cost: { steel_plate: 6, iron_gear: 8, circuit_board: 2 },
        powerSupplyKw: 240,
        fuelBurnMultiplier: 4 / 3,
      },
    },
    solar_array: {
      2: {
        cost: { copper_plate: 8, copper_wire: 14 },
        powerSupplyKw: 60,
      },
      3: {
        cost: { silicon_wafer: 6, copper_wire: 16, circuit_board: 2 },
        powerSupplyKw: 75,
      },
    },
    steam_turbine: {
      2: {
        cost: { iron_plate: 40, iron_gear: 24, copper_plate: 24 },
        powerSupplyLakesideKw: 1260,
        powerSupplyInlandKw: 840,
        fuelBurnMultiplier: 6,
      },
      3: {
        cost: { steel_plate: 24, iron_gear: 28, circuit_board: 10 },
        powerSupplyLakesideKw: 1800,
        powerSupplyInlandKw: 1200,
        fuelBurnMultiplier: 8,
      },
    },
  },

  recycler: {
    standard: {
      2: {
        cost: { iron_plate: 10, iron_gear: 6, copper_plate: 6 },
        speedMultiplier: 1.25,
        powerDemandMultiplier: 1.24,
        idlePowerMultiplier: 1.25,
      },
      3: {
        cost: { steel_plate: 6, iron_gear: 8, circuit_board: 2 },
        speedMultiplier: 1.5,
        powerDemandMultiplier: 1.48,
        idlePowerMultiplier: 1.5,
      },
    },
    refining_separator: {
      2: {
        cost: { copper_plate: 10, copper_wire: 12, iron_gear: 8 },
        speedMultiplier: 0.625,
        powerDemandMultiplier: 1.2,
        idlePowerMultiplier: 1.25,
        recycleExtractInterval: 3,
      },
      3: {
        cost: { steel_plate: 8, silicon_wafer: 6, circuit_board: 4 },
        speedMultiplier: 0.75,
        powerDemandMultiplier: 1.4,
        idlePowerMultiplier: 1.5,
        recycleExtractInterval: 2,
      },
    },
  },

  belt: {
    standard: {
      2: {
        cost: { iron_plate: 2, iron_gear: 1 },
        moveInterval: 8,
        beltCapacity: 3,
      },
      3: {
        cost: { iron_gear: 2, steel_plate: 1 },
        moveInterval: 6,
        beltCapacity: 4,
      },
    },
    express_belt: {
      2: {
        cost: { iron_gear: 2, copper_wire: 2, steel_plate: 1 },
        moveInterval: 4,
        beltCapacity: 4,
        powerDemandMultiplier: 2,
      },
      3: {
        cost: { steel_plate: 2, circuit_board: 1 },
        moveInterval: 3,
        beltCapacity: 4,
        powerDemandMultiplier: 3,
      },
    },
    buffer_belt: {
      2: {
        cost: { iron_plate: 4, iron_gear: 2 },
        moveInterval: 12,
        beltCapacity: 8,
      },
      3: {
        cost: { iron_gear: 3, steel_plate: 2 },
        moveInterval: 10,
        beltCapacity: 10,
      },
    },
  },

  underground_belt: {
    standard: {
      2: {
        cost: { iron_plate: 6, iron_gear: 4 },
        moveInterval: 8,
        beltCapacity: 3,
        undergroundRange: 5,
        transitCapacity: 5,
        transitStepMultiplier: 4,
      },
      3: {
        cost: { iron_gear: 6, steel_plate: 3 },
        moveInterval: 6,
        beltCapacity: 4,
        undergroundRange: 6,
        transitCapacity: 6,
        transitStepMultiplier: 3,
      },
    },
    long_bridge: {
      2: {
        cost: { iron_gear: 6, copper_wire: 6, steel_plate: 3 },
        moveInterval: 4,
        beltCapacity: 4,
        undergroundRange: 10,
        transitCapacity: 10,
        transitStepMultiplier: 2,
        powerDemandMultiplier: 4 / 3,
      },
      3: {
        cost: { steel_plate: 6, circuit_board: 2 },
        moveInterval: 3,
        beltCapacity: 4,
        undergroundRange: 12,
        transitCapacity: 12,
        transitStepMultiplier: 2,
        powerDemandMultiplier: 5 / 3,
      },
    },
  },

  sensor: {
    standard: {
      2: {
        cost: { iron_plate: 6, copper_wire: 10 },
        powerDemandMultiplier: 1.6,
        sensorRange: 1,
        sensorHeatFactor: 0.4,
        sensorClampRatio: 0.48,
      },
      3: {
        cost: { steel_plate: 4, silicon_wafer: 4, circuit_board: 2 },
        powerDemandMultiplier: 2.4,
        sensorRange: 2,
        sensorHeatFactor: 0.35,
        sensorClampRatio: 0.45,
      },
    },
    wide_radar: {
      2: {
        cost: { steel_plate: 6, silicon_wafer: 6, copper_wire: 14 },
        powerDemandMultiplier: 4 / 3,
        sensorRange: 3,
        sensorHeatFactor: 0.7,
      },
      3: {
        cost: { steel_plate: 10, silicon_wafer: 8, circuit_board: 6 },
        powerDemandMultiplier: 16 / 9,
        sensorRange: 4,
        sensorHeatFactor: 0.6,
      },
    },
  },
};

export function isValidUpgradeLevel(level: unknown): level is UpgradeLevel {
  return level === 1 || level === 2 || level === 3;
}

export function normalizeUpgradeLevel(level?: number): UpgradeLevel {
  if (level === 2 || level === 3) return level;
  return 1;
}

export function getBuildingUpgradeLevel(
  building: Pick<BuildingState, "upgradeLevel"> | undefined
): UpgradeLevel {
  return normalizeUpgradeLevel(building?.upgradeLevel);
}

export function isBuildingUpgradeable(type: BuildingType): boolean {
  return UPGRADEABLE_BUILDING_TYPES.has(type);
}

export function getMaxUpgradeLevel(type: BuildingType): UpgradeLevel {
  return isBuildingUpgradeable(type) ? MAX_UPGRADE_LEVEL : 1;
}

export function getUpgradeTierSpec(
  type: BuildingType,
  variantId?: string,
  level?: number
): UpgradeTierSpec | undefined {
  const lvl = normalizeUpgradeLevel(level);
  if (lvl === 1) return undefined;
  const byType = UPGRADE_CATALOG[type];
  if (!byType) return undefined;
  const norm = normalizeVariantId(variantId);
  const table =
    (Object.prototype.hasOwnProperty.call(byType, norm) ? byType[norm] : undefined) ??
    byType.standard;
  return table?.[lvl];
}

export function getUpgradeStepCost(
  type: BuildingType,
  variantId: string | undefined,
  toLevel: 2 | 3
): Partial<Record<MaterialId, number>> {
  const spec = getUpgradeTierSpec(type, variantId, toLevel);
  return spec ? { ...spec.cost } : {};
}

export function getUpgradeCostBetween(
  type: BuildingType,
  variantId: string | undefined,
  fromLevel: UpgradeLevel,
  toLevel: UpgradeLevel
): Partial<Record<MaterialId, number>> {
  const total: Partial<Record<MaterialId, number>> = {};
  if (toLevel <= fromLevel) return total;
  for (let lvl = fromLevel + 1; lvl <= toLevel; lvl++) {
    const step = getUpgradeStepCost(type, variantId, lvl as 2 | 3);
    for (const [mat, amt] of Object.entries(step)) {
      if (amt === undefined || amt <= 0) continue;
      const matId = mat as MaterialId;
      total[matId] = (total[matId] ?? 0) + amt;
    }
  }
  return total;
}

export function getTotalBuildingCost(
  type: BuildingType,
  variantId?: string,
  upgradeLevel?: number
): Partial<Record<MaterialId, number>> {
  const base = getBuildingCost(type, variantId);
  const lvl = normalizeUpgradeLevel(upgradeLevel);
  if (lvl <= 1 || !isBuildingUpgradeable(type)) {
    return { ...base };
  }
  const total: Partial<Record<MaterialId, number>> = { ...base };
  const upg = getUpgradeCostBetween(type, variantId, 1, lvl);
  for (const [mat, amt] of Object.entries(upg)) {
    if (amt === undefined || amt <= 0) continue;
    const matId = mat as MaterialId;
    total[matId] = (total[matId] ?? 0) + amt;
  }
  return total;
}

export function getNextUpgradeCost(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): Partial<Record<MaterialId, number>> | undefined {
  if (!isBuildingUpgradeable(building.type)) return undefined;
  const current = getBuildingUpgradeLevel(building);
  if (current >= MAX_UPGRADE_LEVEL) return undefined;
  const stepCost = getUpgradeStepCost(
    building.type,
    building.variantId,
    (current + 1) as 2 | 3
  );
  return Object.keys(stepCost).length > 0 ? stepCost : undefined;
}

/**
 * Keep refining_separator extracted-plate count and iron/copper alternation consistent
 * when upgrading its extraction interval (4 -> 3 -> 2).
 */
export function rescaleRecycleExtractCounterOnUpgrade(
  building: BuildingState,
  fromLevel: UpgradeLevel,
  toLevel: UpgradeLevel
): void {
  if (building.type !== "recycler" || building.variantId !== "refining_separator") {
    return;
  }
  const prevCounter = building.recycleExtractCounter ?? 0;
  if (prevCounter <= 0) return;
  const fromInterval = getEffectiveRecycleExtractInterval({
    type: building.type,
    variantId: building.variantId,
    upgradeLevel: fromLevel,
  });
  const toInterval = getEffectiveRecycleExtractInterval({
    type: building.type,
    variantId: building.variantId,
    upgradeLevel: toLevel,
  });
  if (fromInterval === toInterval) return;
  const extractedCount = Math.floor(prevCounter / fromInterval);
  const remainder = Math.min(prevCounter % fromInterval, toInterval - 1);
  building.recycleExtractCounter = extractedCount * toInterval + remainder;
}

export interface UpgradeCatalogTierSummary extends UpgradeTierSpec {
  performanceRatio: number;
}

export type UpgradeCatalogSummary = Partial<
  Record<BuildingType, Record<string, Record<2 | 3, UpgradeCatalogTierSummary>>>
>;

/**
 * Returns a fresh machine-readable summary of all upgrade tiers (costs, scaling ratios, and effective stats)
 * so WebMCP agents have full parity with manual UI inspection from tick 0.
 */
export function getUpgradeCatalogSummary(): UpgradeCatalogSummary {
  const result: UpgradeCatalogSummary = {};
  for (const [rawType, variants] of Object.entries(UPGRADE_CATALOG)) {
    const type = rawType as BuildingType;
    if (!variants) continue;
    const byVariant: Record<string, Record<2 | 3, UpgradeCatalogTierSummary>> = {};
    for (const [variantId, table] of Object.entries(variants)) {
      const tier2 = table[2];
      const tier3 = table[3];
      byVariant[variantId] = {
        2: {
          ...tier2,
          cost: { ...tier2.cost },
          performanceRatio: Math.round(getUpgradePerformanceRatio(type, variantId, 2) * 1000) / 1000,
        },
        3: {
          ...tier3,
          cost: { ...tier3.cost },
          performanceRatio: Math.round(getUpgradePerformanceRatio(type, variantId, 3) * 1000) / 1000,
        },
      };
    }
    result[type] = byVariant;
  }
  return result;
}

// ============================================================================
// Effective Upgraded Stat Getters
// ============================================================================

export function getEffectiveSpeedMultiplier(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.speedMultiplier !== undefined) {
    return spec.speedMultiplier;
  }
  return getVariantDef(building.type, building.variantId).speedMultiplier ?? 1.0;
}

/**
 * Returns the pure performance scaling ratio (Lv.N / Lv.1) for a building variant.
 * Used for throughput, power generation, or belt speed comparisons.
 */
export function getUpgradePerformanceRatio(
  type: BuildingType,
  variantId: string | undefined,
  level: UpgradeLevel
): number {
  const norm = normalizeVariantId(variantId);
  const lvl = normalizeUpgradeLevel(level);
  if (lvl <= 1 || !isBuildingUpgradeable(type)) return 1.0;

  if (type === "coal_generator") {
    const baseDef = getVariantDef(type, norm);
    const spec = getUpgradeTierSpec(type, norm, lvl);
    if (norm === "steam_turbine") {
      const baseKw = baseDef.powerSupplyLakesideKw ?? 720;
      const upgKw = spec?.powerSupplyLakesideKw ?? baseKw;
      return upgKw / baseKw;
    }
    const baseKw = baseDef.powerSupplyKw ?? 150;
    const upgKw = spec?.powerSupplyKw ?? baseKw;
    return upgKw / baseKw;
  }

  if (type === "belt" || type === "underground_belt") {
    const baseInterval = getEffectiveBeltMoveInterval({ type, variantId: norm, upgradeLevel: 1 });
    const upgInterval = getEffectiveBeltMoveInterval({ type, variantId: norm, upgradeLevel: lvl });
    return baseInterval / upgInterval;
  }

  if (type === "sensor") {
    const baseRange = getEffectiveSensorRange({ type, variantId: norm, upgradeLevel: 1 });
    const upgRange = getEffectiveSensorRange({ type, variantId: norm, upgradeLevel: lvl });
    const baseArea = (baseRange * 2 + 1) ** 2;
    const upgArea = (upgRange * 2 + 1) ** 2;
    return upgArea / baseArea;
  }

  const baseSpeed = getEffectiveSpeedMultiplier({ type, variantId: norm, upgradeLevel: 1 });
  const upgSpeed = getEffectiveSpeedMultiplier({ type, variantId: norm, upgradeLevel: lvl });
  return baseSpeed > 0 ? upgSpeed / baseSpeed : 1.0;
}

export function getEffectiveActivePowerKw(
  building: Pick<BuildingState, "type" | "variantId" | "recipeId" | "upgradeLevel">,
  activeDeposits = 1
): number {
  const baseKw = getVariantActivePowerKw(building, activeDeposits);
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (!spec?.powerDemandMultiplier) return baseKw;
  return Math.round(baseKw * spec.powerDemandMultiplier);
}

export function getEffectiveIdlePowerKw(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const baseKw = getVariantIdlePowerKw(building);
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  const mult = spec?.idlePowerMultiplier ?? spec?.powerDemandMultiplier;
  if (!mult) return baseKw;
  return Math.round(baseKw * mult);
}

export function getEffectivePowerSupplyKw(
  world: WorldState,
  building: Pick<BuildingState, "x" | "y" | "type" | "variantId" | "upgradeLevel">
): number {
  const def = getVariantDef(building.type, building.variantId);
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (building.type === "coal_generator" && def.id === "steam_turbine") {
    const lakeside = isSteamTurbineLakeside(world, building);
    return lakeside
      ? (spec?.powerSupplyLakesideKw ?? def.powerSupplyLakesideKw ?? 720)
      : (spec?.powerSupplyInlandKw ?? def.powerSupplyInlandKw ?? 480);
  }
  return spec?.powerSupplyKw ?? def.powerSupplyKw ?? 150;
}

export function getEffectiveFuelBurnMultiplier(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.fuelBurnMultiplier !== undefined) return spec.fuelBurnMultiplier;
  return getVariantDef(building.type, building.variantId).fuelBurnMultiplier ?? 1;
}

export function getEffectiveDepositConsumeMultiplier(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.depositConsumeMultiplier !== undefined) return spec.depositConsumeMultiplier;
  return getVariantDef(building.type, building.variantId).depositConsumeMultiplier ?? 1.0;
}

export function getEffectiveSlagChance(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">,
  baseSlagChance?: number
): number {
  const def = getVariantDef(building.type, building.variantId);
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  const base = baseSlagChance ?? 0;
  const slagMult = spec?.slagMultiplier ?? def.slagMultiplier ?? 1.0;
  const slagBonus = spec?.slagBonus ?? def.slagBonus ?? 0;
  return base * slagMult + slagBonus;
}

export function getEffectiveInputRebateRate(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.inputRebateRate !== undefined) return spec.inputRebateRate;
  return getVariantDef(building.type, building.variantId).inputRebateRate ?? 0;
}

export function getEffectiveHeatMultiplier(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const def = getVariantDef(building.type, building.variantId);
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  const scale = spec?.heatMultiplierScale ?? 1.0;
  if (building.type === "miner") {
    const base = (def.heatPerTick ?? 0) / 0.25;
    return base * scale;
  }
  return (def.heatMultiplier ?? 1.0) * scale;
}

export function getEffectiveRecycleExtractInterval(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  return spec?.recycleExtractInterval ?? 4;
}

export function getEffectiveBeltMoveInterval(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.moveInterval !== undefined) return spec.moveInterval;
  return getVariantDef(building.type, building.variantId).moveInterval ?? 10;
}

export function getEffectiveBeltCapacity(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.beltCapacity !== undefined) return spec.beltCapacity;
  return getVariantDef(building.type, building.variantId).beltCapacity ?? 3;
}

export function getEffectiveUndergroundRange(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.undergroundRange !== undefined) return spec.undergroundRange;
  return getVariantDef(building.type, building.variantId).undergroundRange ?? 4;
}

export function getEffectiveUndergroundTransitCapacity(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.transitCapacity !== undefined) return spec.transitCapacity;
  return getVariantDef(building.type, building.variantId).transitCapacity ?? 4;
}

export function getEffectiveUndergroundTransitStepMultiplier(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.transitStepMultiplier !== undefined) return spec.transitStepMultiplier;
  return getVariantDef(building.type, building.variantId).transitStepMultiplier ?? 5;
}

export function getEffectiveSensorRange(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.sensorRange !== undefined) return spec.sensorRange;
  const def = getVariantDef(building.type, building.variantId);
  return def.sensorRange ?? (def.id === "wide_radar" ? 2 : 1);
}

export function getEffectiveSensorHeatFactor(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number {
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  if (spec?.sensorHeatFactor !== undefined) return spec.sensorHeatFactor;
  return normalizeVariantId(building.variantId) === "wide_radar" ? 0.8 : 0.5;
}

export function getEffectiveSensorClampRatio(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">
): number | undefined {
  if (normalizeVariantId(building.variantId) === "wide_radar") {
    return undefined;
  }
  const spec = getUpgradeTierSpec(building.type, building.variantId, building.upgradeLevel);
  return spec?.sensorClampRatio ?? 0.55;
}

function fmtNum(v: number): string {
  const rounded = Math.round(v * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0$/, "");
}

/**
 * Concise Japanese level badge spec for PaletteBar upgrade-level chips.
 * Accurately reflects sensor thermal/range upgrades instead of reporting "範囲×1" at Lv.2.
 */
export function formatPaletteUpgradeLevelLabelJa(
  type: BuildingType,
  variantId: string | undefined,
  level: UpgradeLevel
): string {
  const lvl = normalizeUpgradeLevel(level);
  if (lvl === 1) return "標準";
  const norm = normalizeVariantId(variantId);
  if (type === "sensor") {
    const probe = { type, variantId: norm, upgradeLevel: lvl };
    const span = getEffectiveSensorRange(probe) * 2 + 1;
    const heatRedPct = Math.round((1 - getEffectiveSensorHeatFactor(probe)) * 100);
    return `${span}×${span} 熱-${heatRedPct}%`;
  }
  const ratio = getUpgradePerformanceRatio(type, norm, lvl);
  return `性能×${fmtNum(ratio)}`;
}

/**
 * Concise player-facing Japanese performance delta description for UI display.
 * Complies strictly with docs/ui-design-guidelines.md (no internal ticks, no ASCII arrows, unified terms).
 */
export function formatUpgradeEffectSummaryJa(
  type: BuildingType,
  variantId: string | undefined,
  fromLevel: UpgradeLevel,
  toLevel: UpgradeLevel
): string {
  const norm = normalizeVariantId(variantId);
  const fromB = { type, variantId: norm, upgradeLevel: fromLevel };
  const toB = { type, variantId: norm, upgradeLevel: toLevel };

  switch (type) {
    case "miner": {
      const fromRate = Math.round(60 * getEffectiveSpeedMultiplier(fromB));
      const toRate = Math.round(60 * getEffectiveSpeedMultiplier(toB));
      const parts: string[] = [];
      if (norm === "strip_excavator") {
        parts.push(`採掘 ${fromRate}→${toRate}/分/マス (最大${toRate * 4}/分)`);
      } else {
        parts.push(`採掘 ${fromRate}→${toRate}/分`);
      }
      const fromDep = getEffectiveDepositConsumeMultiplier(fromB);
      const toDep = getEffectiveDepositConsumeMultiplier(toB);
      if (fromDep !== toDep) {
        parts.push(`鉱脈消費 ${Math.round(fromDep * 100)}%→${Math.round(toDep * 100)}%`);
      }
      const fromKw = getEffectiveActivePowerKw(fromB, norm === "strip_excavator" ? 4 : 1);
      const toKw = getEffectiveActivePowerKw(toB, norm === "strip_excavator" ? 4 : 1);
      parts.push(`電力 ${fromKw}→${toKw}kW`);
      return parts.join(" · ");
    }

    case "smelter":
    case "assembler": {
      const fromSpd = getEffectiveSpeedMultiplier(fromB);
      const toSpd = getEffectiveSpeedMultiplier(toB);
      const parts = [`速度 ${fmtNum(fromSpd)}×→${fmtNum(toSpd)}×`];
      if (norm === "arc_smelter") {
        const fromSlag = Math.round(getEffectiveSlagChance(fromB, 0) * 100);
        const toSlag = Math.round(getEffectiveSlagChance(toB, 0) * 100);
        if (fromSlag !== toSlag) parts.push(`追加スラグ +${fromSlag}%→+${toSlag}%`);
      } else if (norm === "recuperative_kiln") {
        const fromSpec = getUpgradeTierSpec(type, norm, fromLevel)?.slagMultiplier ?? 0.5;
        const toSpec = getUpgradeTierSpec(type, norm, toLevel)?.slagMultiplier ?? 0.5;
        if (fromSpec !== toSpec) parts.push(`スラグ ${Math.round(fromSpec * 100)}%→${Math.round(toSpec * 100)}%`);
      } else if (norm === "cleanroom_fab") {
        const fromReb = Math.round(getEffectiveInputRebateRate(fromB) * 100);
        const toReb = Math.round(getEffectiveInputRebateRate(toB) * 100);
        if (fromReb !== toReb) parts.push(`素材還元 ${fromReb}%→${toReb}%`);
      }
      const sampleRecipe = type === "smelter" ? "iron_plate" : "iron_gear";
      const fromKw = getEffectiveActivePowerKw({ ...fromB, recipeId: sampleRecipe });
      const toKw = getEffectiveActivePowerKw({ ...toB, recipeId: sampleRecipe });
      parts.push(`基本電力 ${fromKw}→${toKw}kW`);
      return parts.join(" · ");
    }

    case "coal_generator": {
      const fromSpec = getUpgradeTierSpec(type, norm, fromLevel);
      const toSpec = getUpgradeTierSpec(type, norm, toLevel);
      const def = getVariantDef(type, norm);
      if (norm === "steam_turbine") {
        const fromLake = fromSpec?.powerSupplyLakesideKw ?? def.powerSupplyLakesideKw ?? 720;
        const toLake = toSpec?.powerSupplyLakesideKw ?? def.powerSupplyLakesideKw ?? 720;
        const fromInland = fromSpec?.powerSupplyInlandKw ?? def.powerSupplyInlandKw ?? 480;
        const toInland = toSpec?.powerSupplyInlandKw ?? def.powerSupplyInlandKw ?? 480;
        const fromCoal = Math.round(15 * getEffectiveFuelBurnMultiplier(fromB));
        const toCoal = Math.round(15 * getEffectiveFuelBurnMultiplier(toB));
        return `水辺 +${fromLake}→+${toLake}kW / 内陸 +${fromInland}→+${toInland}kW · 石炭 ${fromCoal}→${toCoal}/分`;
      }
      const fromKw = fromSpec?.powerSupplyKw ?? def.powerSupplyKw ?? 150;
      const toKw = toSpec?.powerSupplyKw ?? def.powerSupplyKw ?? 150;
      if (def.fuelFree) {
        return `発電 +${fromKw}→+${toKw}kW (燃料不要)`;
      }
      const fromCoal = Math.round(15 * getEffectiveFuelBurnMultiplier(fromB));
      const toCoal = Math.round(15 * getEffectiveFuelBurnMultiplier(toB));
      return `発電 +${fromKw}→+${toKw}kW · 石炭 ${fromCoal}→${toCoal}/分`;
    }

    case "recycler": {
      const fromRate = Math.round(120 * getEffectiveSpeedMultiplier(fromB));
      const toRate = Math.round(120 * getEffectiveSpeedMultiplier(toB));
      const parts = [`処理 ${fromRate}→${toRate}/分`];
      if (norm === "refining_separator") {
        const fromInt = getEffectiveRecycleExtractInterval(fromB);
        const toInt = getEffectiveRecycleExtractInterval(toB);
        if (fromInt !== toInt) parts.push(`金属抽出 ${fromInt}個→${toInt}個ごと`);
      }
      const fromKw = getEffectiveActivePowerKw(fromB);
      const toKw = getEffectiveActivePowerKw(toB);
      parts.push(`電力 ${fromKw}→${toKw}kW`);
      return parts.join(" · ");
    }

    case "belt": {
      const fromRate = Math.round(3600 / getEffectiveBeltMoveInterval(fromB));
      const toRate = Math.round(3600 / getEffectiveBeltMoveInterval(toB));
      const fromCap = getEffectiveBeltCapacity(fromB);
      const toCap = getEffectiveBeltCapacity(toB);
      const parts = [`搬送 ${fromRate}→${toRate}/分`];
      if (fromCap !== toCap) parts.push(`容量 ${fromCap}→${toCap}`);
      const fromKw = getEffectiveActivePowerKw(fromB);
      const toKw = getEffectiveActivePowerKw(toB);
      if (fromKw !== toKw) parts.push(`電力 ${fromKw}→${toKw}kW`);
      return parts.join(" · ");
    }

    case "underground_belt": {
      const fromRate = Math.round(3600 / getEffectiveBeltMoveInterval(fromB));
      const toRate = Math.round(3600 / getEffectiveBeltMoveInterval(toB));
      const fromRange = getEffectiveUndergroundRange(fromB);
      const toRange = getEffectiveUndergroundRange(toB);
      const parts = [`搬送 ${fromRate}→${toRate}/分`, `最大 ${fromRange}→${toRange}マス`];
      const fromKw = getEffectiveActivePowerKw(fromB);
      const toKw = getEffectiveActivePowerKw(toB);
      if (fromKw !== toKw) parts.push(`電力 ${fromKw}→${toKw}kW/端`);
      return parts.join(" · ");
    }

    case "sensor": {
      const fromSpan = getEffectiveSensorRange(fromB) * 2 + 1;
      const toSpan = getEffectiveSensorRange(toB) * 2 + 1;
      const fromHeatRed = Math.round((1 - getEffectiveSensorHeatFactor(fromB)) * 100);
      const toHeatRed = Math.round((1 - getEffectiveSensorHeatFactor(toB)) * 100);
      const parts = [`監視 ${fromSpan}×${fromSpan}→${toSpan}×${toSpan}`, `熱軽減 ${fromHeatRed}%→${toHeatRed}%`];
      const fromClamp = getEffectiveSensorClampRatio(fromB);
      const toClamp = getEffectiveSensorClampRatio(toB);
      if (fromClamp !== undefined && toClamp !== undefined && fromClamp !== toClamp) {
        parts.push(`保護上限 ${Math.round(fromClamp * 100)}%→${Math.round(toClamp * 100)}%`);
      }
      const fromKw = getEffectiveActivePowerKw(fromB);
      const toKw = getEffectiveActivePowerKw(toB);
      parts.push(`電力 ${fromKw}→${toKw}kW`);
      return parts.join(" · ");
    }

    default:
      return "";
  }
}
