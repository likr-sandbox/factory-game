// Building variant definitions (Wave 1: 15 variants across 5 categories + standard defaults)
// Pure TypeScript - ZERO imports or references to Phaser, window, document

import type {
  BuildingState,
  BuildingType,
  BuildingVariantId,
  Direction,
  MaterialId,
  RecipeId,
  TechId,
  Tile,
  WorldState,
} from "./types";
import { directionDelta, inBounds } from "./world";

export const DEFAULT_VARIANT_ID: BuildingVariantId = "standard";

export const WAVE1_VARIANT_CATEGORIES: readonly BuildingType[] = [
  "miner",
  "smelter",
  "assembler",
  "belt",
  "coal_generator",
] as const;

export const HIGH_LOAD_POWER_RECIPES: ReadonlySet<RecipeId> = new Set([
  "iron_plate_high",
  "copper_plate_high",
  "steel_plate",
  "silicon_wafer",
  "circuit_board",
  "microchip",
  "automation_module",
]);

export interface BuildingFootprint {
  width: number;
  height: number;
}

export interface FrontOutputPort {
  portX: number;
  portY: number;
  targetX: number;
  targetY: number;
  direction: Direction;
  isLeftPort: boolean;
}

export interface BuildingVariantDef {
  id: BuildingVariantId;
  buildingType: BuildingType;
  nameJa: string;
  descriptionJa: string;
  width: number;
  height: number;
  requiredTech?: TechId;
  cost: Partial<Record<MaterialId, number>>;
  speedMultiplier?: number;
  activePowerKw?: number;
  activePowerBasicKw?: number;
  activePowerAdvKw?: number;
  idlePowerKw?: number;
  depositConsumeMultiplier?: number;
  heatPerTick?: number;
  heatMultiplier?: number;
  heatAllRecipes?: boolean;
  selfCoolingClampRatio?: number;
  slagBonus?: number;
  slagMultiplier?: number;
  inputRebateRate?: number;
  supportsOutputSplit?: boolean;
  moveInterval?: number;
  beltCapacity?: number;
  undergroundRange?: number;
  transitCapacity?: number;
  transitStepMultiplier?: number;
  sensorRange?: number;
  powerSupplyKw?: number;
  powerSupplyLakesideKw?: number;
  powerSupplyInlandKw?: number;
  fuelBurnMultiplier?: number;
  acceptsFuel?: boolean;
  fuelFree?: boolean;
}

export const VARIANT_CATALOG: Record<BuildingType, Record<string, BuildingVariantDef>> = {
  miner: {
    standard: {
      id: "standard",
      buildingType: "miner",
      nameJa: "採掘ドリル",
      descriptionJa: "標準的な1×1採掘ドリル (60/分, 10kW)",
      width: 1,
      height: 1,
      cost: { iron_plate: 6, iron_gear: 2 },
      speedMultiplier: 1.0,
      activePowerKw: 10,
      idlePowerKw: 3,
      depositConsumeMultiplier: 1.0,
      heatPerTick: 0,
    },
    strip_excavator: {
      id: "strip_excavator",
      buildingType: "miner",
      nameJa: "大型露天掘削機",
      descriptionJa: "2×2大型掘削機。最大4鉱床を同時採掘 (k×90/分, 2口出力)",
      width: 2,
      height: 2,
      requiredTech: "heavy_industry",
      cost: { iron_plate: 26, iron_gear: 14 },
      speedMultiplier: 1.5,
      idlePowerKw: 22,
      depositConsumeMultiplier: 1.15,
      heatPerTick: 0.25,
    },
    deep_bore: {
      id: "deep_bore",
      buildingType: "miner",
      nameJa: "深層ボーリング機",
      descriptionJa: "省電力・低消耗型の精密採掘機 (45/分, 鉱床消費0.70×)",
      width: 1,
      height: 1,
      requiredTech: "precision_engineering",
      cost: { iron_plate: 8, copper_plate: 8, copper_wire: 10 },
      speedMultiplier: 0.75,
      activePowerKw: 8,
      idlePowerKw: 2,
      depositConsumeMultiplier: 0.7,
      heatPerTick: 0,
    },
  },

  smelter: {
    standard: {
      id: "standard",
      buildingType: "smelter",
      nameJa: "溶鉱炉",
      descriptionJa: "標準的な1×1溶鉱炉 (1.0×)",
      width: 1,
      height: 1,
      cost: { iron_plate: 8 },
      speedMultiplier: 1.0,
      activePowerBasicKw: 20,
      activePowerAdvKw: 30,
      idlePowerKw: 6,
      slagBonus: 0,
      slagMultiplier: 1.0,
      heatMultiplier: 1.0,
      heatAllRecipes: false,
    },
    arc_smelter: {
      id: "arc_smelter",
      buildingType: "smelter",
      nameJa: "アーク電気炉",
      descriptionJa: "2×2大型電気炉 (3.0×速度, 6入力/2出力, 鉱滓+10%, 全レシピ発熱1.6×)",
      width: 2,
      height: 2,
      requiredTech: "heavy_industry",
      cost: { iron_plate: 32, iron_gear: 12, copper_wire: 16 },
      speedMultiplier: 3.0,
      activePowerBasicKw: 110,
      activePowerAdvKw: 160,
      idlePowerKw: 35,
      slagBonus: 0.1,
      slagMultiplier: 1.0,
      heatMultiplier: 1.6,
      heatAllRecipes: true,
      supportsOutputSplit: true,
    },
    recuperative_kiln: {
      id: "recuperative_kiln",
      buildingType: "smelter",
      nameJa: "蓄熱省エネ炉",
      descriptionJa: "省エネ・自己冷却型の精密炉 (0.75×速度, 鉱滓半減, センサー不要で過負荷なし)",
      width: 1,
      height: 1,
      requiredTech: "precision_engineering",
      cost: { iron_plate: 8, copper_plate: 10, copper_wire: 8 },
      speedMultiplier: 0.75,
      activePowerBasicKw: 13,
      activePowerAdvKw: 20,
      idlePowerKw: 3,
      slagBonus: 0,
      slagMultiplier: 0.5,
      heatMultiplier: 1.0,
      heatAllRecipes: false,
      selfCoolingClampRatio: 0.5,
    },
  },

  assembler: {
    standard: {
      id: "standard",
      buildingType: "assembler",
      nameJa: "組立機",
      descriptionJa: "標準的な1×1組立機 (1.0×)",
      width: 1,
      height: 1,
      cost: { iron_plate: 8, iron_gear: 4, copper_wire: 4 },
      speedMultiplier: 1.0,
      activePowerBasicKw: 20,
      activePowerAdvKw: 35,
      idlePowerKw: 6,
      heatMultiplier: 1.0,
      heatAllRecipes: false,
    },
    press_assembler: {
      id: "press_assembler",
      buildingType: "assembler",
      nameJa: "重圧プレス組立機",
      descriptionJa: "2×2大型プレス機 (3.0×速度, 6入力/2出力, 全レシピ発熱1.5×)",
      width: 2,
      height: 2,
      requiredTech: "heavy_industry",
      cost: { iron_plate: 28, iron_gear: 18, copper_plate: 12 },
      speedMultiplier: 3.0,
      activePowerBasicKw: 105,
      activePowerAdvKw: 175,
      idlePowerKw: 35,
      heatMultiplier: 1.5,
      heatAllRecipes: true,
      supportsOutputSplit: true,
    },
    cleanroom_fab: {
      id: "cleanroom_fab",
      buildingType: "assembler",
      nameJa: "クリーンルーム製造機",
      descriptionJa: "省エネ・自己冷却・素材15%還元の精密組立機 (0.75×速度)",
      width: 1,
      height: 1,
      requiredTech: "precision_engineering",
      cost: { iron_plate: 10, copper_plate: 10, copper_wire: 16 },
      speedMultiplier: 0.75,
      activePowerBasicKw: 13,
      activePowerAdvKw: 23,
      idlePowerKw: 3,
      heatMultiplier: 1.0,
      heatAllRecipes: false,
      selfCoolingClampRatio: 0.5,
      inputRebateRate: 0.15,
    },
  },

  belt: {
    standard: {
      id: "standard",
      buildingType: "belt",
      nameJa: "コンベアベルト",
      descriptionJa: "標準ベルト (6.0/秒 = 360/分, 容量3, 0kW)",
      width: 1,
      height: 1,
      cost: { iron_plate: 1 },
      moveInterval: 10,
      beltCapacity: 3,
      activePowerKw: 0,
      idlePowerKw: 0,
    },
    express_belt: {
      id: "express_belt",
      buildingType: "belt",
      nameJa: "高速エクスプレスベルト",
      descriptionJa: "電動高速ベルト (10.0/秒 = 600/分, 容量3, 常時1kW)",
      width: 1,
      height: 1,
      requiredTech: "express_logistics",
      cost: { iron_plate: 2, iron_gear: 1, copper_wire: 1 },
      moveInterval: 6,
      beltCapacity: 3,
      activePowerKw: 1,
      idlePowerKw: 1,
    },
    buffer_belt: {
      id: "buffer_belt",
      buildingType: "belt",
      nameJa: "大容量バッファベルト",
      descriptionJa: "2倍容量の蓄圧ベルト (4.0/秒 = 240/分, 容量6, 0kW)",
      width: 1,
      height: 1,
      requiredTech: "express_logistics",
      cost: { iron_plate: 3, iron_gear: 1 },
      moveInterval: 15,
      beltCapacity: 6,
      activePowerKw: 0,
      idlePowerKw: 0,
    },
  },

  coal_generator: {
    standard: {
      id: "standard",
      buildingType: "coal_generator",
      nameJa: "石炭火力発電所",
      descriptionJa: "標準的な1×1石炭発電機 (+150kW, 15石炭/分)",
      width: 1,
      height: 1,
      cost: { iron_plate: 10, iron_gear: 4, copper_plate: 4 },
      powerSupplyKw: 150,
      fuelBurnMultiplier: 1,
      acceptsFuel: true,
      fuelFree: false,
    },
    steam_turbine: {
      id: "steam_turbine",
      buildingType: "coal_generator",
      nameJa: "大型蒸気タービン",
      descriptionJa: "2×2大型タービン。水辺隣接で+720kW、内陸で+480kW (60石炭/分)",
      width: 2,
      height: 2,
      requiredTech: "heavy_industry",
      cost: { iron_plate: 34, iron_gear: 18, copper_plate: 20 },
      powerSupplyLakesideKw: 720,
      powerSupplyInlandKw: 480,
      fuelBurnMultiplier: 4,
      acceptsFuel: true,
      fuelFree: false,
    },
    solar_array: {
      id: "solar_array",
      buildingType: "coal_generator",
      nameJa: "太陽光発電アレイ",
      descriptionJa: "燃料不要のクリーン発電 (+45kW, 優先給電)",
      width: 1,
      height: 1,
      requiredTech: "precision_engineering",
      cost: { iron_plate: 6, copper_plate: 6, copper_wire: 10 },
      powerSupplyKw: 45,
      fuelBurnMultiplier: 0,
      acceptsFuel: false,
      fuelFree: true,
    },
  },

  splitter: {
    standard: {
      id: "standard",
      buildingType: "splitter",
      nameJa: "分配機",
      descriptionJa: "アイテムを均等に分配",
      width: 1,
      height: 1,
      cost: { iron_plate: 4, iron_gear: 2 },
    },
  },

  filter_splitter: {
    standard: {
      id: "standard",
      buildingType: "filter_splitter",
      nameJa: "フィルター分配機",
      descriptionJa: "指定物質を正面へ自動選別",
      width: 1,
      height: 1,
      cost: { iron_plate: 4, iron_gear: 2, copper_wire: 4 },
    },
  },

  underground_belt: {
    standard: {
      id: "standard",
      buildingType: "underground_belt",
      nameJa: "交差ブリッジ",
      descriptionJa: "最大4タイル先へ地中搬送 (6.0/秒, 0kW)",
      width: 1,
      height: 1,
      cost: { iron_plate: 6, iron_gear: 2 },
      moveInterval: 10,
      beltCapacity: 3,
      undergroundRange: 4,
      transitCapacity: 4,
      transitStepMultiplier: 5,
      activePowerKw: 0,
      idlePowerKw: 0,
    },
    long_bridge: {
      id: "long_bridge",
      buildingType: "underground_belt",
      nameJa: "長距離ブリッジ",
      descriptionJa: "最大8タイル先へ高速地中搬送 (10.0/秒, 3kW/端, 独立ペアリング)",
      width: 1,
      height: 1,
      requiredTech: "express_logistics",
      cost: { iron_plate: 10, iron_gear: 6, copper_wire: 4 },
      moveInterval: 6,
      beltCapacity: 3,
      undergroundRange: 8,
      transitCapacity: 8,
      transitStepMultiplier: 3,
      activePowerKw: 3,
      idlePowerKw: 3,
    },
  },

  recycler: {
    standard: {
      id: "standard",
      buildingType: "recycler",
      nameJa: "不純物処理炉",
      descriptionJa: "スラグを珪砂へ再資源化 (120/分, 25kW)",
      width: 1,
      height: 1,
      cost: { iron_plate: 8, iron_gear: 4, copper_plate: 4 },
      speedMultiplier: 1.0,
      activePowerKw: 25,
      idlePowerKw: 6,
    },
    refining_separator: {
      id: "refining_separator",
      buildingType: "recycler",
      nameJa: "精製分離炉",
      descriptionJa: "スラグ4個ごとに鉄板/銅板を交互抽出 (60/分, 35kW)",
      width: 1,
      height: 1,
      requiredTech: "precision_engineering",
      cost: { iron_plate: 10, iron_gear: 6, copper_plate: 8, copper_wire: 8 },
      speedMultiplier: 0.5,
      activePowerKw: 35,
      idlePowerKw: 8,
    },
  },

  sensor: {
    standard: {
      id: "standard",
      buildingType: "sensor",
      nameJa: "流量・異常センサー",
      descriptionJa: "周囲3×3の熱負荷を軽減・クランプ保護 (5kW)",
      width: 1,
      height: 1,
      cost: { iron_plate: 4, copper_wire: 6 },
      activePowerKw: 5,
      idlePowerKw: 5,
      sensorRange: 1,
    },
    wide_radar: {
      id: "wide_radar",
      buildingType: "sensor",
      nameJa: "広域テレメトリレーダー",
      descriptionJa: "周囲5×5を広域監視・稼働計測 (-20%熱負荷/クランプなし, 18kW)",
      width: 1,
      height: 1,
      requiredTech: "wide_telemetry",
      cost: { steel_plate: 4, silicon_wafer: 4, copper_wire: 10 },
      activePowerKw: 18,
      idlePowerKw: 18,
      sensorRange: 2,
    },
  },

  hub: {
    standard: {
      id: "standard",
      buildingType: "hub",
      nameJa: "中枢納品ハブ",
      descriptionJa: "中枢納品ハブ (+100kW)",
      width: 2,
      height: 2,
      cost: {},
      powerSupplyKw: 100,
      fuelFree: true,
    },
  },
};

export function normalizeVariantId(variantId?: string): BuildingVariantId {
  return (variantId && variantId.length > 0 ? variantId : DEFAULT_VARIANT_ID) as BuildingVariantId;
}

export function findVariantDef(
  type: BuildingType,
  variantId?: string
): BuildingVariantDef | undefined {
  const byType = Object.prototype.hasOwnProperty.call(VARIANT_CATALOG, type)
    ? VARIANT_CATALOG[type]
    : undefined;
  if (!byType) return undefined;
  const normalized = normalizeVariantId(variantId);
  return Object.prototype.hasOwnProperty.call(byType, normalized) ? byType[normalized] : undefined;
}

export function isValidVariantForType(type: BuildingType, variantId?: string): boolean {
  if (variantId === undefined) return true;
  return findVariantDef(type, variantId) !== undefined;
}

export function getVariantDef(type: BuildingType, variantId?: string): BuildingVariantDef {
  const exact = findVariantDef(type, variantId);
  if (exact) return exact;
  return VARIANT_CATALOG[type].standard!;
}

export function getBuildingVariants(type: BuildingType): BuildingVariantDef[] {
  const byType = Object.prototype.hasOwnProperty.call(VARIANT_CATALOG, type)
    ? VARIANT_CATALOG[type]
    : undefined;
  return byType ? Object.values(byType) : [];
}

export function getBuildingFootprint(type: BuildingType, variantId?: string): BuildingFootprint {
  const def = getVariantDef(type, variantId);
  return { width: def.width, height: def.height };
}

export function getBuildingCost(
  type: BuildingType,
  variantId?: string
): Partial<Record<MaterialId, number>> {
  return getVariantDef(type, variantId).cost;
}

export function getRequiredTechForVariant(
  type: BuildingType,
  variantId?: string
): TechId | undefined {
  return findVariantDef(type, variantId)?.requiredTech;
}

export function isVariantTechUnlocked(
  world: WorldState,
  type: BuildingType,
  variantId?: string
): boolean {
  const def = findVariantDef(type, variantId);
  if (!def) return false;
  if (!def.requiredTech) return true;
  return (world.unlockedTechs ?? []).includes(def.requiredTech);
}

export function isVariantUnlocked(
  world: WorldState,
  type: BuildingType,
  variantId?: string
): boolean {
  const baseDefaults: ReadonlySet<BuildingType> = new Set([
    "miner",
    "belt",
    "splitter",
    "smelter",
    "assembler",
    "coal_generator",
    "hub",
  ]);
  const baseUnlocked =
    baseDefaults.has(type) ||
    (type === "filter_splitter" && (world.unlockedTechs ?? []).includes("filter_splitter")) ||
    (type === "underground_belt" && (world.unlockedTechs ?? []).includes("underground_belt")) ||
    (type === "sensor" && (world.unlockedTechs ?? []).includes("sensor")) ||
    (type === "recycler" && (world.unlockedTechs ?? []).includes("recycler"));
  return baseUnlocked && isVariantTechUnlocked(world, type, variantId);
}

export function rightDirection(dir: Direction): Direction {
  switch (dir) {
    case "N":
      return "E";
    case "E":
      return "S";
    case "S":
      return "W";
    case "W":
      return "N";
  }
}

export function getFootprintTiles(
  x: number,
  y: number,
  type: BuildingType,
  variantId?: string
): Array<{ x: number; y: number }> {
  const { width, height } = getBuildingFootprint(type, variantId);
  const coords: Array<{ x: number; y: number }> = [];
  for (let dy = 0; dy < height; dy++) {
    for (let dx = 0; dx < width; dx++) {
      coords.push({ x: x + dx, y: y + dy });
    }
  }
  return coords;
}

export function getBuildingFrontOutputPorts(
  building: Pick<BuildingState, "x" | "y" | "direction" | "type" | "variantId">
): FrontOutputPort[] {
  const { width, height } = getBuildingFootprint(building.type, building.variantId);
  const { dx, dy } = directionDelta(building.direction);

  if (width === 1 && height === 1) {
    return [
      {
        portX: building.x,
        portY: building.y,
        targetX: building.x + dx,
        targetY: building.y + dy,
        direction: building.direction,
        isLeftPort: true,
      },
    ];
  }

  let leftX: number;
  let leftY: number;
  switch (building.direction) {
    case "N":
      leftX = building.x;
      leftY = building.y;
      break;
    case "E":
      leftX = building.x + width - 1;
      leftY = building.y;
      break;
    case "S":
      leftX = building.x + width - 1;
      leftY = building.y + height - 1;
      break;
    case "W":
      leftX = building.x;
      leftY = building.y + height - 1;
      break;
  }

  const rDelta = directionDelta(rightDirection(building.direction));
  const rightX = leftX + rDelta.dx;
  const rightY = leftY + rDelta.dy;

  return [
    {
      portX: leftX,
      portY: leftY,
      targetX: leftX + dx,
      targetY: leftY + dy,
      direction: building.direction,
      isLeftPort: true,
    },
    {
      portX: rightX,
      portY: rightY,
      targetX: rightX + dx,
      targetY: rightY + dy,
      direction: building.direction,
      isLeftPort: false,
    },
  ];
}

export function isSteamTurbineLakeside(
  world: WorldState,
  building: Pick<BuildingState, "x" | "y" | "type" | "variantId">
): boolean {
  if (building.type !== "coal_generator" || building.variantId !== "steam_turbine") {
    return false;
  }
  for (let dy = -1; dy <= 2; dy++) {
    for (let dx = -1; dx <= 2; dx++) {
      if (dx >= 0 && dx <= 1 && dy >= 0 && dy <= 1) continue;
      const tx = building.x + dx;
      const ty = building.y + dy;
      if (!inBounds(world, tx, ty)) continue;
      if (world.tiles[ty]?.[tx]?.terrain === "water") {
        return true;
      }
    }
  }
  return false;
}

export function getActiveMinerDepositTiles(
  world: WorldState,
  building: Pick<BuildingState, "x" | "y" | "type" | "variantId">
): Tile[] {
  const coords = getFootprintTiles(building.x, building.y, building.type, building.variantId);
  const active: Tile[] = [];
  for (const { x, y } of coords) {
    if (!inBounds(world, x, y)) continue;
    const tile = world.tiles[y]?.[x];
    if (tile?.deposit && tile.deposit.remaining > 0) {
      active.push(tile);
    }
  }
  return active;
}

export function countActiveMinerDeposits(
  world: WorldState,
  building: Pick<BuildingState, "x" | "y" | "type" | "variantId">
): number {
  return getActiveMinerDepositTiles(world, building).length;
}

export function isMinerDepleted(
  world: WorldState,
  building: Pick<BuildingState, "x" | "y" | "type" | "variantId">
): boolean {
  return countActiveMinerDeposits(world, building) === 0;
}

export function getVariantBeltMoveInterval(
  building: Pick<BuildingState, "type" | "variantId">
): number {
  return getVariantDef(building.type, building.variantId).moveInterval ?? 10;
}

export function getVariantBeltCapacity(
  building: Pick<BuildingState, "type" | "variantId">
): number {
  return getVariantDef(building.type, building.variantId).beltCapacity ?? 3;
}

export function getVariantUndergroundRange(
  building: Pick<BuildingState, "type" | "variantId">
): number {
  return getVariantDef(building.type, building.variantId).undergroundRange ?? 4;
}

export function getVariantUndergroundTransitCapacity(
  building: Pick<BuildingState, "type" | "variantId">
): number {
  return getVariantDef(building.type, building.variantId).transitCapacity ?? 4;
}

export function getVariantUndergroundTransitStepMultiplier(
  building: Pick<BuildingState, "type" | "variantId">
): number {
  return getVariantDef(building.type, building.variantId).transitStepMultiplier ?? 5;
}

export function getVariantSpeedMultiplier(
  building: Pick<BuildingState, "type" | "variantId">
): number {
  return getVariantDef(building.type, building.variantId).speedMultiplier ?? 1.0;
}

export function getVariantSlagChance(
  building: Pick<BuildingState, "type" | "variantId">,
  baseSlagChance?: number
): number {
  const def = getVariantDef(building.type, building.variantId);
  const base = baseSlagChance ?? 0;
  return base * (def.slagMultiplier ?? 1.0) + (def.slagBonus ?? 0);
}

export function getVariantIdlePowerKw(
  building: Pick<BuildingState, "type" | "variantId">
): number {
  return getVariantDef(building.type, building.variantId).idlePowerKw ?? 0;
}

export function getVariantActivePowerKw(
  building: Pick<BuildingState, "type" | "variantId" | "recipeId">,
  activeDeposits = 1
): number {
  const def = getVariantDef(building.type, building.variantId);
  if (building.type === "miner" && def.id === "strip_excavator") {
    return 30 + 15 * activeDeposits;
  }
  if (building.type === "smelter" || building.type === "assembler") {
    if (!building.recipeId) return def.idlePowerKw ?? 6;
    const isHigh = HIGH_LOAD_POWER_RECIPES.has(building.recipeId);
    return (isHigh ? def.activePowerAdvKw : def.activePowerBasicKw) ?? def.idlePowerKw ?? 6;
  }
  return def.activePowerKw ?? 0;
}

export function supportsOutputSplit(
  building: Pick<BuildingState, "type" | "variantId">
): boolean {
  return getVariantDef(building.type, building.variantId).supportsOutputSplit === true;
}
