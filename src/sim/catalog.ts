// Catalog definitions for materials, buildings, recipes, techs, and quests
// Pure TypeScript - ZERO imports or references to Phaser, window, document

import type { MaterialId, BuildingType, BuildingState, RecipeId, TechId, RecipeSpecSummary } from "./types";
import { TICKS_PER_MINUTE, TICKS_PER_SECOND } from "./constants";
import {
  getEffectiveBeltCapacity,
  getEffectiveBeltMoveInterval,
  getEffectiveUndergroundRange,
  getEffectiveUndergroundTransitCapacity,
  getEffectiveUndergroundTransitStepMultiplier,
  getTotalBuildingCost,
} from "./upgrades";

// ============================================================================
// Balance Constants
// ============================================================================

export const MINING_INTERVAL = 60;
export const BELT_MOVE_INTERVAL = 10;
export const BELT_CAPACITY = 3;
export const UNDERGROUND_RANGE = 4;
export const MAX_UNDERGROUND_TRANSIT = 4;
export const OVERLOAD_THRESHOLD = 120 * TICKS_PER_SECOND; // 7200 (120s at 60 TPS)
export const HIGH_HEAT_DISMANTLE_RATIO = 0.50;
export const MAX_OUTPUT_BUFFER = 10;
export const MIN_INPUT_BUFFER_PER_MATERIAL = 6;
export const INPUT_BUFFER_MULTIPLIER = 3;

export const INITIAL_STOCKPILE: Partial<Record<MaterialId, number>> = {
  iron_plate: 80,
  copper_plate: 30,
  iron_gear: 16,
  copper_wire: 16,
};
export const COAL_FUEL_TICKS = 240;
export const HUB_POWER_SUPPLY_KW = 100;
export const COAL_GENERATOR_POWER_SUPPLY_KW = 150;
export const ENDLESS_RESEARCH_BASE_COST = 300;

// ============================================================================
// Material Catalog
// ============================================================================

export interface MaterialEntry {
  id: MaterialId;
  nameJa: string;
  category: "raw" | "intermediate" | "part" | "electronic" | "final" | "byproduct";
}

export const MATERIAL_CATALOG: Record<MaterialId, MaterialEntry> = {
  iron_ore: { id: "iron_ore", nameJa: "鉄鉱石", category: "raw" },
  copper_ore: { id: "copper_ore", nameJa: "銅鉱石", category: "raw" },
  coal: { id: "coal", nameJa: "石炭", category: "raw" },
  silica_sand: { id: "silica_sand", nameJa: "珪砂", category: "raw" },
  iron_plate: { id: "iron_plate", nameJa: "鉄板", category: "intermediate" },
  copper_plate: { id: "copper_plate", nameJa: "銅板", category: "intermediate" },
  iron_gear: { id: "iron_gear", nameJa: "鉄歯車", category: "part" },
  copper_wire: { id: "copper_wire", nameJa: "銅線", category: "part" },
  steel_plate: { id: "steel_plate", nameJa: "鋼板", category: "intermediate" },
  silicon_wafer: { id: "silicon_wafer", nameJa: "シリコンウェハ", category: "intermediate" },
  circuit_board: { id: "circuit_board", nameJa: "電子基板", category: "electronic" },
  microchip: { id: "microchip", nameJa: "マイクロチップ", category: "electronic" },
  automation_module: { id: "automation_module", nameJa: "自動化モジュール", category: "final" },
  slag: { id: "slag", nameJa: "スラグ", category: "byproduct" },
};

// ============================================================================
// Building Catalog
// ============================================================================

export interface BuildingEntry {
  type: BuildingType;
  nameJa: string;
  width: number;
  height: number;
  unlockedByDefault: boolean;
  cost: Partial<Record<MaterialId, number>>;
}

export const BUILDING_CATALOG: Record<BuildingType, BuildingEntry> = {
  miner: { type: "miner", nameJa: "採掘ドリル", width: 1, height: 1, unlockedByDefault: true, cost: { iron_plate: 6, iron_gear: 2 } },
  belt: { type: "belt", nameJa: "コンベアベルト", width: 1, height: 1, unlockedByDefault: true, cost: { iron_plate: 1 } },
  splitter: { type: "splitter", nameJa: "分配機", width: 1, height: 1, unlockedByDefault: true, cost: { iron_plate: 4, iron_gear: 2 } },
  filter_splitter: { type: "filter_splitter", nameJa: "フィルター分配機", width: 1, height: 1, unlockedByDefault: false, cost: { iron_plate: 4, iron_gear: 2, copper_wire: 4 } },
  underground_belt: { type: "underground_belt", nameJa: "交差ブリッジ", width: 1, height: 1, unlockedByDefault: false, cost: { iron_plate: 6, iron_gear: 2 } },
  smelter: { type: "smelter", nameJa: "溶鉱炉", width: 1, height: 1, unlockedByDefault: true, cost: { iron_plate: 8 } },
  assembler: { type: "assembler", nameJa: "組立機", width: 1, height: 1, unlockedByDefault: true, cost: { iron_plate: 8, iron_gear: 4, copper_wire: 4 } },
  recycler: { type: "recycler", nameJa: "不純物処理炉", width: 1, height: 1, unlockedByDefault: false, cost: { iron_plate: 8, iron_gear: 4, copper_plate: 4 } },
  sensor: { type: "sensor", nameJa: "流量・異常センサー", width: 1, height: 1, unlockedByDefault: false, cost: { iron_plate: 4, copper_wire: 6 } },
  coal_generator: { type: "coal_generator", nameJa: "石炭火力発電所", width: 1, height: 1, unlockedByDefault: true, cost: { iron_plate: 10, iron_gear: 4, copper_plate: 4 } },
  hub: { type: "hub", nameJa: "中枢納品ハブ", width: 2, height: 2, unlockedByDefault: true, cost: {} },
};

// ============================================================================
// Recipe Catalog
// ============================================================================

export interface RecipeEntry {
  id: RecipeId;
  nameJa: string;
  building: "smelter" | "assembler";
  inputs: Partial<Record<MaterialId, number>>;
  outputs: Partial<Record<MaterialId, number>>;
  craftTicks: number;
  unlockedByDefault: boolean;
  slagChance?: number;
}

export type RecipeDefinition = RecipeEntry;
export type { RecipeSpecSummary };

export function getBeltMoveInterval(building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">): number {
  return getEffectiveBeltMoveInterval(building);
}

export function getBeltCapacity(building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">): number {
  return getEffectiveBeltCapacity(building);
}

export function getUndergroundRange(building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">): number {
  return getEffectiveUndergroundRange(building);
}

export function getUndergroundTransitCapacity(building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">): number {
  return getEffectiveUndergroundTransitCapacity(building);
}

export function getUndergroundTransitTicks(
  building: Pick<BuildingState, "type" | "variantId" | "upgradeLevel">,
  step: number
): number {
  return Math.max(
    getBeltMoveInterval(building),
    step * getEffectiveUndergroundTransitStepMultiplier(building)
  );
}

export function getRepairCost(
  type: BuildingType,
  variantId?: string,
  upgradeLevel?: number
): Partial<Record<MaterialId, number>> {
  const cost = getTotalBuildingCost(type, variantId, upgradeLevel);
  const repairCost: Partial<Record<MaterialId, number>> = {};
  for (const [mat, amount] of Object.entries(cost)) {
    if (amount === undefined || amount <= 0) continue;
    repairCost[mat as MaterialId] = Math.max(1, Math.floor(amount * 0.25));
  }
  return repairCost;
}

export function getDismantleDeduction(building: BuildingState): Partial<Record<MaterialId, number>> {
  const repairCost = getRepairCost(building.type, building.variantId, building.upgradeLevel);
  if (building.faulted) {
    return repairCost;
  }

  const loadRatio = building.load / OVERLOAD_THRESHOLD;
  if (loadRatio < HIGH_HEAT_DISMANTLE_RATIO) {
    return {};
  }

  const cost = getTotalBuildingCost(building.type, building.variantId, building.upgradeLevel);
  const deduction: Partial<Record<MaterialId, number>> = {};
  const clampedRatio = Math.min(1, loadRatio);

  for (const [mat, repairAmt] of Object.entries(repairCost)) {
    if (repairAmt === undefined || repairAmt <= 0) continue;
    const matId = mat as MaterialId;
    const rawDeduction = Math.max(1, Math.floor(repairAmt * clampedRatio));
    const maxRefund = cost[matId] ?? rawDeduction;
    const cappedDeduction = Math.min(maxRefund, rawDeduction);
    if (cappedDeduction > 0) {
      deduction[matId] = cappedDeduction;
    }
  }

  return deduction;
}

function formatMaterialQuantities(quantities: Partial<Record<MaterialId, number>>): string {
  return Object.entries(quantities)
    .filter(([, qty]) => qty !== undefined && qty > 0)
    .map(([mat, qty]) => {
      const matName = Object.prototype.hasOwnProperty.call(MATERIAL_CATALOG, mat)
        ? MATERIAL_CATALOG[mat as MaterialId].nameJa
        : mat;
      return `${matName}×${qty}`;
    })
    .join(" + ");
}

export function formatRecipeSpec(recipe: RecipeDefinition): RecipeSpecSummary {
  const inputsText = formatMaterialQuantities(recipe.inputs);
  const outputsText = formatMaterialQuantities(recipe.outputs);

  const seconds = recipe.craftTicks / TICKS_PER_SECOND;
  const craftSecondsText =
    Math.round(seconds * 100) % 10 === 0
      ? `${seconds.toFixed(1)}秒`
      : `${seconds.toFixed(2)}秒`;

  const totalOutputQty = Object.values(recipe.outputs).reduce((sum, qty) => sum + (qty ?? 0), 0);
  const ratePerMin = recipe.craftTicks > 0 ? (TICKS_PER_MINUTE / recipe.craftTicks) * totalOutputQty : 0;
  const roundedRate = Math.round(ratePerMin * 10) / 10;
  const ratePerMinText = `${Number.isInteger(roundedRate) ? roundedRate : roundedRate.toFixed(1)}/分`;

  const slagText =
    recipe.slagChance !== undefined && recipe.slagChance > 0
      ? `鉱滓 ${Math.round(recipe.slagChance * 100)}%`
      : null;

  const metaParts = [craftSecondsText, ratePerMinText];
  if (slagText) {
    metaParts.push(slagText);
  }
  const summaryText = `${inputsText} -> ${outputsText} (${metaParts.join(", ")})`;

  return {
    inputsText,
    outputsText,
    craftSecondsText,
    ratePerMinText,
    slagText,
    summaryText,
  };
}

export const RECIPE_CATALOG: Record<RecipeId, RecipeEntry> = {
  iron_plate: {
    id: "iron_plate",
    nameJa: "鉄板製造",
    building: "smelter",
    inputs: { iron_ore: 2 },
    outputs: { iron_plate: 1 },
    craftTicks: 60,
    unlockedByDefault: true,
  },
  copper_plate: {
    id: "copper_plate",
    nameJa: "銅板製造",
    building: "smelter",
    inputs: { copper_ore: 2 },
    outputs: { copper_plate: 1 },
    craftTicks: 60,
    unlockedByDefault: true,
  },
  iron_plate_high: {
    id: "iron_plate_high",
    nameJa: "鉄板製造（高効率）",
    building: "smelter",
    inputs: { iron_ore: 3 },
    outputs: { iron_plate: 2 },
    craftTicks: 60,
    unlockedByDefault: false,
    slagChance: 0.2,
  },
  copper_plate_high: {
    id: "copper_plate_high",
    nameJa: "銅板製造（高効率）",
    building: "smelter",
    inputs: { copper_ore: 3 },
    outputs: { copper_plate: 2 },
    craftTicks: 60,
    unlockedByDefault: false,
    slagChance: 0.2,
  },
  iron_gear: {
    id: "iron_gear",
    nameJa: "鉄歯車製造",
    building: "assembler",
    inputs: { iron_plate: 2 },
    outputs: { iron_gear: 1 },
    craftTicks: 60,
    unlockedByDefault: true,
  },
  copper_wire: {
    id: "copper_wire",
    nameJa: "銅線製造",
    building: "assembler",
    inputs: { copper_plate: 1 },
    outputs: { copper_wire: 2 },
    craftTicks: 60,
    unlockedByDefault: true,
  },
  steel_plate: {
    id: "steel_plate",
    nameJa: "鋼板製造",
    building: "smelter",
    inputs: { iron_plate: 2, coal: 1 },
    outputs: { steel_plate: 1 },
    craftTicks: 120,
    unlockedByDefault: false,
    slagChance: 0.25,
  },
  silicon_wafer: {
    id: "silicon_wafer",
    nameJa: "シリコンウェハ製造",
    building: "smelter",
    inputs: { silica_sand: 2, coal: 1 },
    outputs: { silicon_wafer: 1 },
    craftTicks: 120,
    unlockedByDefault: false,
    slagChance: 0.20,
  },
  circuit_board: {
    id: "circuit_board",
    nameJa: "電子基板製造",
    building: "assembler",
    inputs: { iron_plate: 1, copper_wire: 3 },
    outputs: { circuit_board: 1 },
    craftTicks: 120,
    unlockedByDefault: false,
  },
  microchip: {
    id: "microchip",
    nameJa: "マイクロチップ製造",
    building: "assembler",
    inputs: { circuit_board: 1, silicon_wafer: 2, copper_wire: 2 },
    outputs: { microchip: 1 },
    craftTicks: 240,
    unlockedByDefault: false,
  },
  automation_module: {
    id: "automation_module",
    nameJa: "自動化モジュール製造",
    building: "assembler",
    inputs: { steel_plate: 2, iron_gear: 4, microchip: 2 },
    outputs: { automation_module: 1 },
    craftTicks: 240,
    unlockedByDefault: false,
  },
};

// ============================================================================
// Tech Catalog
// ============================================================================

export interface TechEntry {
  id: string;
  nameJa: string;
  description: string;
  cost: number;
  prerequisites: TechId[];
  requiredDeliveries?: Partial<Record<MaterialId, number>>;
  unlocks: string[]; // building types, recipe ids, or feature flags
}

export const TECH_CATALOG: Record<string, TechEntry> = {
  "filter_splitter": {
    id: "filter_splitter",
    nameJa: "フィルター分配機",
    description: "指定した物質を正面へ自動選別する分配機を解放",
    cost: 80,
    prerequisites: [],
    unlocks: ["filter_splitter"],
  },
  "underground_belt": {
    id: "underground_belt",
    nameJa: "交差ブリッジ",
    description: "他のラインを跨いで搬送できる地中ブリッジを解放",
    cost: 80,
    prerequisites: [],
    unlocks: ["underground_belt"],
  },
  "sensor": {
    id: "sensor",
    nameJa: "流量・異常センサー",
    description: "周囲3×3の熱負荷を抑え異常を監視するセンサーを解放",
    cost: 100,
    prerequisites: [],
    unlocks: ["sensor"],
  },
  "recycler": {
    id: "recycler",
    nameJa: "不純物処理炉",
    description: "副産物スラグを珪砂へ再資源化する処理炉を解放",
    cost: 140,
    prerequisites: ["filter_splitter"],
    unlocks: ["recycler"],
  },
  "high_efficiency": {
    id: "high_efficiency",
    nameJa: "高効率製錬",
    description: "鉄板・銅板の高効率製錬レシピを解放",
    cost: 200,
    prerequisites: ["filter_splitter", "recycler"],
    unlocks: ["iron_plate_high", "copper_plate_high"],
  },
  "advanced_smelting": {
    id: "advanced_smelting",
    nameJa: "高度精錬技術",
    description: "鋼板・シリコンウェハの製錬レシピを解放",
    cost: 240,
    prerequisites: ["filter_splitter"],
    requiredDeliveries: { iron_gear: 20 },
    unlocks: ["steel_plate", "silicon_wafer"],
  },
  "electronics": {
    id: "electronics",
    nameJa: "電子工業",
    description: "電子基板・マイクロチップの組立レシピを解放",
    cost: 460,
    prerequisites: ["advanced_smelting"],
    requiredDeliveries: { steel_plate: 10, silicon_wafer: 10 },
    unlocks: ["circuit_board", "microchip"],
  },
  "automation": {
    id: "automation",
    nameJa: "自動化研究",
    description: "最終製品「自動化モジュール」の組立レシピを解放",
    cost: 900,
    prerequisites: ["electronics"],
    requiredDeliveries: { microchip: 10 },
    unlocks: ["automation_module"],
  },
  "heavy_industry": {
    id: "heavy_industry",
    nameJa: "重工業機械化",
    description: "2×2大型施設（露天掘削機・アーク電気炉・重圧プレス・蒸気タービン）を解放",
    cost: 180,
    prerequisites: ["sensor"],
    requiredDeliveries: { iron_gear: 15 },
    unlocks: ["strip_excavator", "arc_smelter", "press_assembler", "steam_turbine"],
  },
  "precision_engineering": {
    id: "precision_engineering",
    nameJa: "精密省エネ工学",
    description: "省エネ・高歩留まりの精密施設（深層ボーリング・蓄熱炉・クリーンルーム・太陽光・精製分離炉）を解放",
    cost: 180,
    prerequisites: ["filter_splitter"],
    requiredDeliveries: { copper_wire: 24 },
    unlocks: ["deep_bore", "recuperative_kiln", "cleanroom_fab", "solar_array", "refining_separator"],
  },
  "express_logistics": {
    id: "express_logistics",
    nameJa: "高速物流ネットワーク",
    description: "高速エクスプレスベルト・大容量バッファベルト・長距離ブリッジを解放",
    cost: 160,
    prerequisites: ["underground_belt"],
    unlocks: ["express_belt", "buffer_belt", "long_bridge"],
  },
  "wide_telemetry": {
    id: "wide_telemetry",
    nameJa: "広域テレメトリ",
    description: "広域テレメトリレーダー（5×5監視）を解放。設置中はAIの一括修理が工場全域に対応",
    cost: 170,
    prerequisites: ["sensor", "advanced_smelting"],
    unlocks: ["wide_radar"],
  },
};

// ============================================================================
// Quest Catalog
// ============================================================================

export interface QuestEntry {
  id: string;
  nameJa: string;
  description: string;
  phase: 1 | 2 | 3 | 4;
  deliver?: Partial<Record<MaterialId, number>>;
  build?: Partial<Record<BuildingType, number>>;
  targetSpm?: number;
  rewardPoints: number;
}

export const QUEST_CATALOG: Record<string, QuestEntry> = {
  // Phase 1: Basic materials
  "iron_plate": {
    id: "iron_plate",
    nameJa: "鉄板納品ミッション",
    description: "鉄板を 20 個ハブに納品しましょう",
    phase: 1,
    deliver: { iron_plate: 20 },
    rewardPoints: 30,
  },
  "copper_plate": {
    id: "copper_plate",
    nameJa: "銅板納品ミッション",
    description: "銅板を 20 個ハブに納品しましょう",
    phase: 1,
    deliver: { copper_plate: 20 },
    rewardPoints: 30,
  },
  "iron_gear": {
    id: "iron_gear",
    nameJa: "鉄歯車納品ミッション",
    description: "鉄歯車を 12 個ハブに納品しましょう",
    phase: 1,
    deliver: { iron_gear: 12 },
    rewardPoints: 55,
  },
  "copper_wire": {
    id: "copper_wire",
    nameJa: "銅線納品ミッション",
    description: "銅線を 24 個ハブに納品しましょう",
    phase: 1,
    deliver: { copper_wire: 24 },
    rewardPoints: 40,
  },
  // Phase 2/3: Advanced materials
  "steel_plate": {
    id: "steel_plate",
    nameJa: "鋼板納品ミッション",
    description: "鋼板を 12 個ハブに納品しましょう",
    phase: 2,
    deliver: { steel_plate: 12 },
    rewardPoints: 110,
  },
  "silicon_wafer": {
    id: "silicon_wafer",
    nameJa: "シリコンウェハ納品ミッション",
    description: "シリコンウェハを 12 個ハブに納品しましょう",
    phase: 3,
    deliver: { silicon_wafer: 12 },
    rewardPoints: 95,
  },
  "circuit_board": {
    id: "circuit_board",
    nameJa: "電子基板納品ミッション",
    description: "電子基板を 10 個ハブに納品しましょう",
    phase: 3,
    deliver: { circuit_board: 10 },
    rewardPoints: 180,
  },
  // Phase 3/4: Final products
  "microchip": {
    id: "microchip",
    nameJa: "マイクロチップ納品ミッション",
    description: "マイクロチップを 6 個ハブに納品しましょう",
    phase: 3,
    deliver: { microchip: 6 },
    rewardPoints: 300,
  },
  "automation_module": {
    id: "automation_module",
    nameJa: "自動化モジュール納品ミッション",
    description: "自動化モジュールを 4 個ハブに納品しましょう",
    phase: 4,
    deliver: { automation_module: 4 },
    rewardPoints: 600,
  },
};
