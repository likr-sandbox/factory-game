import { describe, it, expect } from "vitest";
import { createWorld } from "../../src/sim/world";
import { stepTicks } from "../../src/sim/engine";
import {
  placeBuilding,
  placeBeltLine,
  removeArea,
  setRecipe,
  upgradeBuilding,
  batchActions,
  repairAllBuildings,
  inferUndergroundMode,
} from "../../src/sim/actions";
import { analyzeUndergroundGhostLink } from "../../src/game/overlays";
import { getSensorProtectionInfo } from "../../src/sim/reliability";
import { unlockTech } from "../../src/sim/progression";
import { calculatePowerGrid } from "../../src/sim/power";
import { inspectRegion } from "../../src/sim/query";
import { getBuildingUtilization } from "../../src/sim/utilization";
import { serializeWorld, deserializeWorld } from "../../src/sim/save";
import {
  MAX_UPGRADE_LEVEL,
  UPGRADE_CATALOG,
  getBuildingUpgradeLevel,
  getEffectiveActivePowerKw,
  getEffectiveBeltCapacity,
  getEffectiveBeltMoveInterval,
  getEffectiveDepositConsumeMultiplier,
  getEffectiveFuelBurnMultiplier,
  getEffectiveInputRebateRate,
  getEffectivePowerSupplyKw,
  getEffectiveRecycleExtractInterval,
  getEffectiveSensorClampRatio,
  getEffectiveSensorRange,
  getEffectiveSpeedMultiplier,
  getTotalBuildingCost,
  getUpgradeCostBetween,
  getUpgradePerformanceRatio,
  getUpgradeStepCost,
  isBuildingUpgradeable,
} from "../../src/sim/upgrades";
import { getBuildingFootprint, VARIANT_CATALOG } from "../../src/sim/variants";
import { OVERLOAD_THRESHOLD, getRepairCost } from "../../src/sim/catalog";
import { grantTestStockpile } from "../helpers";
import type { ActionResult, BuildingType, MaterialId, UpgradeLevel, WorldState } from "../../src/sim/types";

function grantUpgradeStockpile(world: WorldState, amount = 50000): WorldState {
  grantTestStockpile(world, amount);
  world.stockpile = {
    ...(world.stockpile ?? {}),
    steel_plate: amount,
    circuit_board: amount,
    silicon_wafer: amount,
    microchip: amount,
  };
  return world;
}

function requireBuildingId(res: ActionResult): string {
  expect(res.success).toBe(true);
  if (!res.success || !res.buildingId) {
    throw new Error(`Expected successful action with buildingId, got: ${JSON.stringify(res)}`);
  }
  return res.buildingId;
}

function clearGrassArea(
  world: WorldState,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): void {
  const ox = world.hubOrigin.x;
  const oy = world.hubOrigin.y;
  for (let y = y1; y <= y2; y++) {
    for (let x = x1; x <= x2; x++) {
      if (x >= ox && x <= ox + 1 && y >= oy && y <= oy + 1) continue;
      const tile = world.tiles[y]?.[x];
      if (tile) {
        tile.terrain = "grass";
        tile.deposit = null;
      }
    }
  }
}

function setDeposit(
  world: WorldState,
  x: number,
  y: number,
  material: Extract<MaterialId, "iron_ore" | "copper_ore" | "coal" | "silica_sand">,
  amount = 100000
): void {
  const tile = world.tiles[y]![x]!;
  tile.terrain = "grass";
  tile.deposit = { material, remaining: amount, initialAmount: amount };
}

function unlockAllFactoryTechs(world: WorldState): void {
  world.researchPoints = 10000;
  world.delivered = {
    iron_gear: 100,
    copper_wire: 100,
    steel_plate: 100,
    silicon_wafer: 100,
    microchip: 100,
  };
  for (const techId of [
    "filter_splitter",
    "underground_belt",
    "sensor",
    "recycler",
    "high_efficiency",
    "advanced_smelting",
    "heavy_industry",
    "precision_engineering",
    "express_logistics",
    "wide_telemetry",
    "electronics",
    "automation",
  ] as const) {
    expect(unlockTech(world, techId)).toBe(true);
  }
}

describe("Building Performance Upgrades: Scaling & Ratio Shift Invariants", () => {
  it("gives every 2x2 large facility a strictly higher performance scaling ratio than all 1x1 production/power facilities at both Lv.2 and Lv.3", () => {
    const prodPowerTypes: BuildingType[] = [
      "miner",
      "smelter",
      "assembler",
      "coal_generator",
      "recycler",
    ];

    const largeRatiosLv2: number[] = [];
    const largeRatiosLv3: number[] = [];
    const smallRatiosLv2: number[] = [];
    const smallRatiosLv3: number[] = [];

    for (const type of prodPowerTypes) {
      const variants = VARIANT_CATALOG[type];
      for (const def of Object.values(variants)) {
        const r1 = getUpgradePerformanceRatio(type, def.id, 1);
        const r2 = getUpgradePerformanceRatio(type, def.id, 2);
        const r3 = getUpgradePerformanceRatio(type, def.id, 3);
        expect(r1).toBe(1);
        expect(r2).toBeGreaterThan(r1);
        expect(r3).toBeGreaterThan(r2);

        const fp = getBuildingFootprint(type, def.id);
        const isLarge = fp.width > 1 || fp.height > 1;
        if (isLarge) {
          largeRatiosLv2.push(r2);
          largeRatiosLv3.push(r3);
        } else {
          smallRatiosLv2.push(r2);
          smallRatiosLv3.push(r3);
        }
      }
    }

    expect(largeRatiosLv2).toHaveLength(4);
    expect(largeRatiosLv3).toHaveLength(4);
    expect(Math.min(...largeRatiosLv2)).toBeGreaterThan(Math.max(...smallRatiosLv2));
    expect(Math.min(...largeRatiosLv3)).toBeGreaterThan(Math.max(...smallRatiosLv3));
  });

  it("monotonically shifts optimal facility ratios across Lv.1 -> Lv.2 -> Lv.3 while reducing required 2x2 facility counts", () => {
    const ratio = (num: number, den: number) => num / den;

    // 1) 1x1 Standard Miner : 1x1 Standard Smelter (iron_plate: 120*spd ore/min vs 60*spd ore/min)
    const m1x1ToS1x1 = ([1, 2, 3] as UpgradeLevel[]).map((lvl) =>
      ratio(
        120 * getEffectiveSpeedMultiplier({ type: "smelter", variantId: "standard", upgradeLevel: lvl }),
        60 * getEffectiveSpeedMultiplier({ type: "miner", variantId: "standard", upgradeLevel: lvl })
      )
    );
    expect(m1x1ToS1x1[0]).toBeCloseTo(2.0, 5);
    expect(m1x1ToS1x1[1]).toBeCloseTo(2.4, 5);
    expect(m1x1ToS1x1[2]).toBeCloseTo(8 / 3, 5);
    expect(m1x1ToS1x1[1]!).toBeGreaterThan(m1x1ToS1x1[0]!);
    expect(m1x1ToS1x1[2]!).toBeGreaterThan(m1x1ToS1x1[1]!);

    // 2) 1x1 Standard Smelter (iron_plate) : 1x1 Standard Assembler (iron_gear)
    const s1x1ToA1x1 = ([1, 2, 3] as UpgradeLevel[]).map((lvl) =>
      ratio(
        120 * getEffectiveSpeedMultiplier({ type: "assembler", variantId: "standard", upgradeLevel: lvl }),
        60 * getEffectiveSpeedMultiplier({ type: "smelter", variantId: "standard", upgradeLevel: lvl })
      )
    );
    expect(s1x1ToA1x1[0]).toBeCloseTo(2.0, 5);
    expect(s1x1ToA1x1[1]).toBeCloseTo(5 / 3, 5);
    expect(s1x1ToA1x1[2]).toBeCloseTo(1.5, 5);
    expect(s1x1ToA1x1[1]!).toBeLessThan(s1x1ToA1x1[0]!);
    expect(s1x1ToA1x1[2]!).toBeLessThan(s1x1ToA1x1[1]!);

    // 3) 2x2 Arc Smelter per 1x1 Standard Assembler (iron_gear): strictly FEWER 2x2 arc smelters needed!
    const arcPerSmallAssem = ([1, 2, 3] as UpgradeLevel[]).map((lvl) =>
      ratio(
        120 * getEffectiveSpeedMultiplier({ type: "assembler", variantId: "standard", upgradeLevel: lvl }),
        60 * getEffectiveSpeedMultiplier({ type: "smelter", variantId: "arc_smelter", upgradeLevel: lvl })
      )
    );
    expect(arcPerSmallAssem[0]).toBeCloseTo(2 / 3, 5);
    expect(arcPerSmallAssem[1]).toBeCloseTo(150 / 330, 5);
    expect(arcPerSmallAssem[2]).toBeCloseTo(180 / 480, 5);
    expect(arcPerSmallAssem[1]!).toBeLessThan(arcPerSmallAssem[0]!);
    expect(arcPerSmallAssem[2]!).toBeLessThan(arcPerSmallAssem[1]!);

    // 4) 2x2 Press Assembler per 1x1 Standard Smelter (iron_gear): strictly FEWER 2x2 press assemblers needed!
    const pressPerSmallSmelter = ([1, 2, 3] as UpgradeLevel[]).map((lvl) =>
      ratio(
        60 * getEffectiveSpeedMultiplier({ type: "smelter", variantId: "standard", upgradeLevel: lvl }),
        120 * getEffectiveSpeedMultiplier({ type: "assembler", variantId: "press_assembler", upgradeLevel: lvl })
      )
    );
    expect(pressPerSmallSmelter[0]).toBeCloseTo(1 / 6, 5);
    expect(pressPerSmallSmelter[1]).toBeCloseTo(1 / 8, 5);
    expect(pressPerSmallSmelter[2]).toBeCloseTo(1 / 9, 5);
    expect(pressPerSmallSmelter[1]!).toBeLessThan(pressPerSmallSmelter[0]!);
    expect(pressPerSmallSmelter[2]!).toBeLessThan(pressPerSmallSmelter[1]!);

    // 5) 2x2 Heavy-to-Heavy ratios ALSO shift monotonically: Strip:Arc and Arc:Press
    const stripPerArc = ([1, 2, 3] as UpgradeLevel[]).map((lvl) =>
      ratio(
        120 * getEffectiveSpeedMultiplier({ type: "smelter", variantId: "arc_smelter", upgradeLevel: lvl }),
        240 * getEffectiveSpeedMultiplier({ type: "miner", variantId: "strip_excavator", upgradeLevel: lvl })
      )
    );
    expect(stripPerArc[0]).toBeCloseTo(1.0, 5);
    expect(stripPerArc[1]).toBeCloseTo(1.1, 5);
    expect(stripPerArc[2]).toBeCloseTo(8 / 7, 5);
    expect(stripPerArc[1]!).toBeGreaterThan(stripPerArc[0]!);
    expect(stripPerArc[2]!).toBeGreaterThan(stripPerArc[1]!);

    const arcPerPress = ([1, 2, 3] as UpgradeLevel[]).map((lvl) =>
      ratio(
        120 * getEffectiveSpeedMultiplier({ type: "assembler", variantId: "press_assembler", upgradeLevel: lvl }),
        60 * getEffectiveSpeedMultiplier({ type: "smelter", variantId: "arc_smelter", upgradeLevel: lvl })
      )
    );
    expect(arcPerPress[0]).toBeCloseTo(2.0, 5);
    expect(arcPerPress[1]).toBeCloseTo(24 / 11, 5);
    expect(arcPerPress[2]).toBeCloseTo(2.25, 5);
    expect(arcPerPress[1]!).toBeGreaterThan(arcPerPress[0]!);
    expect(arcPerPress[2]!).toBeGreaterThan(arcPerPress[1]!);

    // 6) Coal Miner (1x1) : Steam Turbine (2x2) & Steam Turbine count for 3,600 kW
    const coalMinerPerTurbine = ([1, 2, 3] as UpgradeLevel[]).map((lvl) =>
      ratio(
        15 * getEffectiveFuelBurnMultiplier({ type: "coal_generator", variantId: "steam_turbine", upgradeLevel: lvl }),
        60 * getEffectiveSpeedMultiplier({ type: "miner", variantId: "standard", upgradeLevel: lvl })
      )
    );
    expect(coalMinerPerTurbine[0]).toBeCloseTo(1.0, 5);
    expect(coalMinerPerTurbine[1]).toBeCloseTo(1.2, 5);
    expect(coalMinerPerTurbine[2]).toBeCloseTo(4 / 3, 5);

    const turbinesFor3600Kw = ([1, 2, 3] as UpgradeLevel[]).map((lvl) => {
      const dummyWorld = createWorld(1);
      dummyWorld.tiles[12]![10]!.terrain = "water";
      const kw = getEffectivePowerSupplyKw(dummyWorld, {
        x: 10,
        y: 10,
        type: "coal_generator",
        variantId: "steam_turbine",
        upgradeLevel: lvl,
      });
      return Math.ceil(3600 / kw);
    });
    expect(turbinesFor3600Kw).toEqual([5, 3, 2]);
  });

  it("proves ratio shift in live tick simulation: 2 Lv.1 miners saturate 1 Lv.1 smelter (100%), but upgrading both to Lv.3 starves the smelter without adding a 3rd miner", () => {
    const runLine = (level: UpgradeLevel, minerCount: 2 | 3) => {
      const world = createWorld(42);
      grantUpgradeStockpile(world, 50000);
      clearGrassArea(world, 24, 28, 35, 34);

      // Ample power
      setDeposit(world, 24, 33, "coal");
      placeBuilding(world, { x: 24, y: 33, type: "miner", direction: "E" });
      placeBuilding(world, { x: 25, y: 33, type: "coal_generator", direction: "N" });

      // Smelter at (29, 31) -> belt (30, 31) -> Hub (31, 31)
      const smRes = placeBuilding(world, {
        x: 29,
        y: 31,
        type: "smelter",
        direction: "E",
        recipeId: "iron_plate",
        upgradeLevel: level,
      });
      expect(smRes.success).toBe(true);
      placeBuilding(world, { x: 30, y: 31, type: "belt", direction: "E" });

      // 2 miners directly feeding smelter from W (28,31) and N (29,30)
      setDeposit(world, 28, 31, "iron_ore");
      setDeposit(world, 29, 30, "iron_ore");
      placeBuilding(world, { x: 28, y: 31, type: "miner", direction: "E", upgradeLevel: level });
      placeBuilding(world, { x: 29, y: 30, type: "miner", direction: "S", upgradeLevel: level });

      if (minerCount === 3) {
        setDeposit(world, 29, 32, "iron_ore");
        placeBuilding(world, { x: 29, y: 32, type: "miner", direction: "N", upgradeLevel: level });
      }

      stepTicks(world, 1800);
      const smelter = world.buildings[requireBuildingId(smRes)]!;
      const util = getBuildingUtilization(world, smelter)!;
      return { delivered: world.delivered.iron_plate ?? 0, util };
    };

    // Lv.1 with 2 miners: 2*60=120 ore/min matches 120 ore/min smelter -> near 100% utilization
    const lv1Two = runLine(1, 2);
    expect(lv1Two.util.utilizationPct).toBeGreaterThanOrEqual(95);
    expect(lv1Two.util.starvedPct).toBeLessThanOrEqual(5);

    // Lv.3 with 2 miners: 2*90=180 ore/min < 240 ore/min smelter -> ~75% util, noticeably starved!
    const lv3Two = runLine(3, 2);
    expect(lv3Two.util.utilizationPct).toBeLessThan(85);
    expect(lv3Two.util.starvedPct).toBeGreaterThan(15);

    // Lv.3 with 3 miners: 3*90=270 ore/min >= 240 ore/min smelter -> back to ~100% utilization and 2x output!
    const lv3Three = runLine(3, 3);
    expect(lv3Three.util.utilizationPct).toBeGreaterThanOrEqual(95);
    expect(lv3Three.delivered).toBeGreaterThan(lv3Two.delivered * 1.25);
    expect(lv3Three.delivered).toBeGreaterThan(lv1Two.delivered * 1.85);
  });

  it("proves 1 Lv.3 2x2 press_assembler sustains >= 130 SPM (3x Lv.1) and 1 Lv.3 strip_excavator mines 840/min across upgraded belts", () => {
    const world = createWorld(99);
    grantUpgradeStockpile(world, 100000);
    unlockAllFactoryTechs(world);
    clearGrassArea(world, 10, 20, 35, 40);

    // 1 lakeside Lv.3 steam_turbine (+1800 kW) fed by 2 Lv.1 standard coal miners (120 coal/min)
    world.tiles[37]![14]!.terrain = "water";
    setDeposit(world, 13, 35, "coal");
    setDeposit(world, 14, 34, "coal");
    placeBuilding(world, { x: 13, y: 35, type: "miner", direction: "E" });
    placeBuilding(world, { x: 14, y: 34, type: "miner", direction: "S" });
    const turbRes = placeBuilding(world, {
      x: 14,
      y: 35,
      type: "coal_generator",
      variantId: "steam_turbine",
      direction: "N",
      upgradeLevel: 3,
    });
    expect(turbRes.success).toBe(true);
    // Step 70 ticks so the two coal miners deliver initial coal and ignite the steam turbine
    stepTicks(world, 70);
    expect(calculatePowerGrid(world).supplyKw).toBe(1900); // 100 hub + 1800 Lv.3 lakeside turbine

    // 1 Lv.3 strip_excavator on 4 iron deposits -> 1 Lv.2 express_belt (900/min) -> Hub
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        setDeposit(world, 25 + dx, 31 + dy, "iron_ore");
      }
    }
    const stripRes = placeBuilding(world, {
      x: 25,
      y: 31,
      type: "miner",
      variantId: "strip_excavator",
      direction: "E",
      upgradeLevel: 3,
    });
    expect(stripRes.success).toBe(true);
    // Sensor protects strip_excavator & press_assembler
    placeBuilding(world, { x: 26, y: 30, type: "sensor", direction: "N", upgradeLevel: 3 });
    placeBeltLine(world, {
      startX: 27,
      startY: 31,
      endX: 30,
      endY: 31,
      variantId: "express_belt",
      upgradeLevel: 2,
    });
    placeBeltLine(world, {
      startX: 27,
      startY: 32,
      endX: 30,
      endY: 32,
      variantId: "express_belt",
      upgradeLevel: 2,
    });

    // 1 Lv.3 press_assembler making automation_module (9.0x = 135/min!) directly above Hub
    const pressRes = placeBuilding(world, {
      x: 31,
      y: 28,
      type: "assembler",
      variantId: "press_assembler",
      direction: "S",
      recipeId: "automation_module",
      upgradeLevel: 3,
    });
    expect(pressRes.success).toBe(true);
    placeBuilding(world, { x: 31, y: 30, type: "belt", variantId: "express_belt", direction: "S" });
    placeBuilding(world, { x: 30, y: 28, type: "sensor", direction: "N", upgradeLevel: 3 });

    const press = world.buildings[requireBuildingId(pressRes)]!;
    // Keep press_assembler fed for 1 full minute (3600 ticks) to measure true sustainable rate
    for (let t = 0; t < 3600; t++) {
      press.inputBuffer.steel_plate = 6;
      press.inputBuffer.iron_gear = 12;
      press.inputBuffer.microchip = 6;
      stepTicks(world, 1);
    }

    const deliveredOre = world.delivered.iron_ore ?? 0;
    const deliveredModules = world.delivered.automation_module ?? 0;
    expect(deliveredOre).toBeGreaterThanOrEqual(810); // ~840/min minus initial belt transit
    expect(deliveredModules).toBeGreaterThanOrEqual(130); // 135/min from ONE 2x2 press_assembler!
    expect(press.faulted).toBe(false);
    // Lv.3 standard sensor clamps load at 45% (0.45 * 7200 = 3240)
    expect(press.load).toBeLessThanOrEqual(OVERLOAD_THRESHOLD * 0.45 + 1e-6);
  });

  it("verifies upgraded specialized mechanics: deep_bore conservation, cleanroom_fab 25% rebate, refining_separator 2-slag extraction, long_bridge 12-tile span, and belt 1200/min", () => {
    const world = createWorld(55);
    grantUpgradeStockpile(world, 50000);
    unlockAllFactoryTechs(world);
    clearGrassArea(world, 5, 5, 50, 50);

    // Power
    placeBuilding(world, { x: 5, y: 5, type: "coal_generator", variantId: "solar_array", direction: "N", upgradeLevel: 3 });
    placeBuilding(world, { x: 6, y: 5, type: "coal_generator", variantId: "solar_array", direction: "N", upgradeLevel: 3 });
    expect(calculatePowerGrid(world).supplyKw).toBe(100 + 75 * 2);

    // 1. deep_bore Lv.3: 0.50x deposit consumption
    setDeposit(world, 10, 10, "iron_ore", 1000);
    const dbRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "miner",
      variantId: "deep_bore",
      direction: "E",
      upgradeLevel: 3,
    });
    expect(dbRes.success).toBe(true);
    placeBeltLine(world, { startX: 11, startY: 10, endX: 14, endY: 10 });
    expect(getEffectiveDepositConsumeMultiplier(world.buildings[requireBuildingId(dbRes)]!)).toBe(0.5);

    // 2. cleanroom_fab Lv.3: 25% input rebate
    const cfRes = placeBuilding(world, {
      x: 10,
      y: 14,
      type: "assembler",
      variantId: "cleanroom_fab",
      direction: "E",
      recipeId: "iron_gear",
      upgradeLevel: 3,
    });
    expect(cfRes.success).toBe(true);
    const cf = world.buildings[requireBuildingId(cfRes)]!;
    expect(getEffectiveInputRebateRate(cf)).toBe(0.25);
    cf.inputBuffer.iron_plate = 8; // 4 crafts * 2 iron_plate * 0.25 rebate = +2 iron_plate refunded!

    // 3. refining_separator Lv.3: bonus plate every 2 slag
    const rsRes = placeBuilding(world, {
      x: 10,
      y: 18,
      type: "recycler",
      variantId: "refining_separator",
      direction: "E",
      upgradeLevel: 3,
    });
    expect(rsRes.success).toBe(true);
    const rs = world.buildings[requireBuildingId(rsRes)]!;
    expect(getEffectiveRecycleExtractInterval(rs)).toBe(2);
    rs.inputBuffer.slag = 4; // 4 slag -> 1 iron_plate + 1 copper_plate bonus!

    // 4. long_bridge Lv.3: 12-tile span & 1200/min (3t interval)
    const ugIn = placeBuilding(world, {
      x: 10,
      y: 22,
      type: "underground_belt",
      variantId: "long_bridge",
      direction: "E",
      undergroundMode: "in",
      upgradeLevel: 3,
    });
    const ugOut = placeBuilding(world, {
      x: 22, // step = 12 (exceeds Lv.1 range 8!)
      y: 22,
      type: "underground_belt",
      variantId: "long_bridge",
      direction: "E",
      undergroundMode: "out",
      upgradeLevel: 3,
    });
    expect(ugIn.success).toBe(true);
    expect(ugOut.success).toBe(true);
    const ugInB = world.buildings[requireBuildingId(ugIn)]!;
    const ugOutB = world.buildings[requireBuildingId(ugOut)]!;
    expect(getEffectiveBeltMoveInterval(ugInB)).toBe(3);
    expect(getEffectiveBeltCapacity(ugInB)).toBe(4);
    ugInB.beltItems.push({ material: "iron_plate", movedAtTick: 0 });

    const stockBefore = world.stockpile!.iron_plate ?? 0;
    const copperBefore = world.stockpile!.copper_plate ?? 0;
    stepTicks(world, 300);

    // Check deep_bore mined ~5 items while consuming ~2-3 deposit units (0.5x)
    const depConsumed = 1000 - world.tiles[10]![10]!.deposit!.remaining;
    expect(depConsumed).toBeGreaterThanOrEqual(2);
    expect(depConsumed).toBeLessThanOrEqual(4);

    // Check cleanroom_fab + refining_separator bonuses landed in stockpile
    expect((world.stockpile!.iron_plate ?? 0) - stockBefore).toBe(3); // +2 from cleanroom +1 from separator
    expect((world.stockpile!.copper_plate ?? 0) - copperBefore).toBe(1);

    // Check long_bridge Lv.3 successfully transported across 12-tile span
    expect(ugOutB.beltItems.length).toBe(1);
    expect(ugOutB.beltItems[0]!.material).toBe("iron_plate");
  });
});

describe("Upgrade Actions, Refunds, Edge Cases & Save/Load Determinism", () => {
  it("handles upgradeBuilding direct steps, Lv.1->Lv.3 jump, 2x2 any-tile resolution, full dismantle refund, and all error paths", () => {
    const world = createWorld(42);
    clearGrassArea(world, 10, 10, 25, 25);
    unlockAllFactoryTechs(world);
    grantUpgradeStockpile(world, 5000);

    // Place 2x2 arc_smelter at (12, 12)
    const placeRes = placeBuilding(world, {
      x: 12,
      y: 12,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(placeRes.success).toBe(true);
    const arcId = requireBuildingId(placeRes);
    const arc = world.buildings[arcId]!;
    expect(getBuildingUpgradeLevel(arc)).toBe(1);

    // Upgrade via bottom-right footprint tile (13, 13) -> Lv.2
    const ironBefore = world.stockpile!.iron_plate ?? 0;
    const step2Cost = getUpgradeStepCost("smelter", "arc_smelter", 2);
    const upg2 = upgradeBuilding(world, { x: 13, y: 13 });
    expect(upg2.success).toBe(true);
    expect(arc.upgradeLevel).toBe(2);
    expect(world.stockpile!.iron_plate).toBe(ironBefore - (step2Cost.iron_plate ?? 0));

    // Upgrade Lv.2 -> Lv.3
    const upg3 = upgradeBuilding(world, { x: 12, y: 12 });
    expect(upg3.success).toBe(true);
    expect(arc.upgradeLevel).toBe(3);

    // Already Lv.3 -> MAX_UPGRADE_LEVEL
    const upgMax = upgradeBuilding(world, { x: 12, y: 12 });
    expect(upgMax.success).toBe(false);
    if (!upgMax.success) expect(upgMax.error.code).toBe("MAX_UPGRADE_LEVEL");

    // Demolish Lv.3 arc_smelter -> refunds 100% of total invested cost (base + Lv.2 + Lv.3)!
    const totalInvested = getTotalBuildingCost("smelter", "arc_smelter", 3);
    const stockBeforeDemolish = { ...world.stockpile };
    const remRes = removeArea(world, { x: 13, y: 12, width: 1, height: 1 });
    expect(remRes.success).toBe(true);
    for (const [mat, amt] of Object.entries(totalInvested)) {
      const m = mat as MaterialId;
      expect(world.stockpile![m]).toBe((stockBeforeDemolish[m] ?? 0) + (amt ?? 0));
    }

    // Jump Lv.1 -> Lv.3 in one call & verify exact cumulative cost
    const smRes = placeBuilding(world, {
      x: 15,
      y: 15,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    const smId = requireBuildingId(smRes);
    const jumpCost = getUpgradeCostBetween("smelter", "standard", 1, 3);
    const stockBeforeJump = { ...world.stockpile };
    const jumpRes = upgradeBuilding(world, { x: 15, y: 15, targetLevel: 3 });
    expect(jumpRes.success).toBe(true);
    expect(world.buildings[smId]!.upgradeLevel).toBe(3);
    for (const [mat, amt] of Object.entries(jumpCost)) {
      const m = mat as MaterialId;
      expect(world.stockpile![m]).toBe((stockBeforeJump[m] ?? 0) - (amt ?? 0));
    }

    // Non-upgradeable buildings: hub -> HUB_PROTECTED, splitter -> INCOMPATIBLE_BUILDING
    const hubUpg = upgradeBuilding(world, { x: world.hubOrigin.x, y: world.hubOrigin.y });
    expect(hubUpg.success).toBe(false);
    if (!hubUpg.success) expect(hubUpg.error.code).toBe("HUB_PROTECTED");

    placeBuilding(world, { x: 18, y: 15, type: "splitter", direction: "E" });
    const splitUpg = upgradeBuilding(world, { x: 18, y: 15 });
    expect(splitUpg.success).toBe(false);
    if (!splitUpg.success) expect(splitUpg.error.code).toBe("INCOMPATIBLE_BUILDING");

    // Faulted building cannot be upgraded without repair
    const sm2 = placeBuilding(world, {
      x: 16,
      y: 15,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    const sm2Id = requireBuildingId(sm2);
    world.buildings[sm2Id]!.faulted = true;
    const faultUpg = upgradeBuilding(world, { x: 16, y: 15 });
    expect(faultUpg.success).toBe(false);
    if (!faultUpg.success) expect(faultUpg.error.code).toBe("INVALID_STATE");

    // Combined repair + upgrade via setRecipe: atomic failure when stockpile covers repair but not upgrade
    const repairCost = getRepairCost("smelter", "standard", 1);
    world.stockpile = { ...repairCost }; // Enough for repair only, NOT upgrade
    const atomicFail = setRecipe(world, { x: 16, y: 15, repair: true, upgrade: true });
    expect(atomicFail.success).toBe(false);
    if (!atomicFail.success) expect(atomicFail.error.code).toBe("INSUFFICIENT_RESOURCES");
    // Must remain faulted and Lv.1 (zero partial mutation!)
    expect(world.buildings[sm2Id]!.faulted).toBe(true);
    expect(getBuildingUpgradeLevel(world.buildings[sm2Id]!)).toBe(1);

    // Grant enough for repair + upgrade -> succeeds atomically
    grantUpgradeStockpile(world, 1000);
    const atomicOk = setRecipe(world, { x: 16, y: 15, repair: true, upgrade: true });
    expect(atomicOk.success).toBe(true);
    expect(world.buildings[sm2Id]!.faulted).toBe(false);
    expect(world.buildings[sm2Id]!.upgradeLevel).toBe(2);

    // Repair cost scales with upgradeLevel
    const lv1Rep = getRepairCost("smelter", "standard", 1);
    const lv3Rep = getRepairCost("smelter", "standard", 3);
    expect((lv3Rep.iron_plate ?? 0) + (lv3Rep.steel_plate ?? 0)).toBeGreaterThan(lv1Rep.iron_plate ?? 0);
    world.buildings[smId]!.faulted = true;
    const repAll = repairAllBuildings(world);
    expect(repAll.success).toBe(true);
    expect(world.buildings[smId]!.faulted).toBe(false);
  });

  it("preserves upgradeLevel on in-place replace, rejects downgrade, rolls back atomic batchActions, and round-trips bit-for-bit in save/load", () => {
    const world = createWorld(123);
    clearGrassArea(world, 10, 10, 25, 25);
    unlockAllFactoryTechs(world);
    grantUpgradeStockpile(world, 10000);

    // Place Lv.2 smelter
    const res = placeBuilding(world, {
      x: 12,
      y: 12,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
      upgradeLevel: 2,
    });
    const bId = requireBuildingId(res);
    const b = world.buildings[bId]!;
    expect(b.upgradeLevel).toBe(2);

    // Same-type/same-variant replace WITHOUT upgradeLevel preserves Lv.2 at 0 cost
    const stockBefore = { ...world.stockpile };
    const rotReplace = placeBuilding(world, {
      x: 12,
      y: 12,
      type: "smelter",
      direction: "S",
      recipeId: "copper_plate",
      replace: true,
    });
    expect(rotReplace.success).toBe(true);
    expect(b.upgradeLevel).toBe(2);
    expect(b.direction).toBe("S");
    expect(world.stockpile).toEqual(stockBefore);

    // Explicit lower upgradeLevel -> INVALID_STATE
    const downgrade = placeBuilding(world, {
      x: 12,
      y: 12,
      type: "smelter",
      direction: "S",
      recipeId: "copper_plate",
      upgradeLevel: 1,
      replace: true,
    });
    expect(downgrade.success).toBe(false);
    if (!downgrade.success) expect(downgrade.error.code).toBe("INVALID_STATE");

    // Atomic batch_actions rollback restores upgradeLevel and stockpile
    const stockPreBatch = { ...world.stockpile };
    const batchFail = batchActions(world, {
      atomic: true,
      actions: [
        { kind: "set_recipe", input: { x: 12, y: 12, upgrade: true } },
        { kind: "place_building", input: { x: -1, y: -1, type: "belt", direction: "E" } },
      ],
    });
    expect(batchFail.success).toBe(false);
    expect(world.buildings[bId]!.upgradeLevel).toBe(2);
    expect(world.stockpile).toEqual(stockPreBatch);

    // Save/load round-trip preserves upgradeLevel and replays deterministically
    setDeposit(world, 14, 12, "iron_ore");
    placeBuilding(world, { x: 14, y: 12, type: "miner", direction: "E", upgradeLevel: 3 });
    placeBeltLine(world, { startX: 15, startY: 12, endX: 17, endY: 12, variantId: "express_belt", upgradeLevel: 3 });

    const json = serializeWorld(world);
    const loaded = deserializeWorld(json);
    expect(loaded.success).toBe(true);
    if (!loaded.success) throw new Error(loaded.error);

    stepTicks(world, 300);
    stepTicks(loaded.world, 300);
    expect(loaded.world.buildings).toEqual(world.buildings);
    expect(loaded.world.stockpile).toEqual(world.stockpile);

    // inspectRegion exposes upgradeLevel
    const region = inspectRegion(world, { x: 12, y: 12, width: 4, height: 1 });
    const smelterEntry = region.find((t) => t.x === 12 && t.y === 12);
    const minerEntry = region.find((t) => t.x === 14 && t.y === 12);
    expect(smelterEntry?.building?.upgradeLevel).toBe(2);
    expect(minerEntry?.building?.upgradeLevel).toBe(3);

    // Save validation rejects invalid upgradeLevel values and non-upgradeable buildings with level > 1
    const parsed = JSON.parse(json) as { version: number; world: { buildings: Record<string, Record<string, unknown>> } };
    const badLevel = JSON.parse(JSON.stringify(parsed));
    badLevel.world.buildings[bId]!.upgradeLevel = 4;
    expect(deserializeWorld(JSON.stringify(badLevel)).success).toBe(false);

    const badHub = JSON.parse(JSON.stringify(parsed));
    badHub.world.buildings.hub!.upgradeLevel = 2;
    expect(deserializeWorld(JSON.stringify(badHub)).success).toBe(false);
  });

  it("upgrades sensor protection range, heat reduction, and clamp limit (55% -> 48% -> 45%)", () => {
    const world = createWorld(77);
    clearGrassArea(world, 10, 10, 25, 25);
    unlockAllFactoryTechs(world);
    grantUpgradeStockpile(world, 10000);

    const sensRes = placeBuilding(world, {
      x: 15,
      y: 15,
      type: "sensor",
      direction: "N",
      upgradeLevel: 3,
    });
    const radarRes = placeBuilding(world, {
      x: 20,
      y: 20,
      type: "sensor",
      variantId: "wide_radar",
      direction: "N",
      upgradeLevel: 3,
    });
    const sensId = requireBuildingId(sensRes);
    const radarId = requireBuildingId(radarRes);
    expect(getEffectiveSensorRange(world.buildings[sensId]!)).toBe(2); // 5x5
    expect(getEffectiveSensorClampRatio(world.buildings[sensId]!)).toBe(0.45);
    expect(getEffectiveSensorRange(world.buildings[radarId]!)).toBe(4); // 9x9
    expect(getEffectiveActivePowerKw(world.buildings[sensId]!)).toBe(12);
    expect(getEffectiveActivePowerKw(world.buildings[radarId]!)).toBe(32);

    // Every entry in UPGRADE_CATALOG has non-empty costs
    for (const [bType, variants] of Object.entries(UPGRADE_CATALOG)) {
      expect(isBuildingUpgradeable(bType as BuildingType)).toBe(true);
      for (const table of Object.values(variants ?? {})) {
        expect(Object.keys(table[2].cost).length).toBeGreaterThan(0);
        expect(Object.keys(table[3].cost).length).toBeGreaterThan(0);
      }
    }
    expect(MAX_UPGRADE_LEVEL).toBe(3);
  });

  it("handles placeBeltLine upgrades/downgrades/variant refunds, inferUndergroundMode & ghost links at Lv.3 spans, and multi-sensor overlap", () => {
    const world = createWorld(88);
    clearGrassArea(world, 5, 5, 30, 30);
    unlockAllFactoryTechs(world);
    grantUpgradeStockpile(world, 10000);

    // 1. placeBeltLine: place Lv.1, upgrade to Lv.3, preserve Lv.3 on omitted upgradeLevel, reject downgrade, refund on variant switch
    expect(placeBeltLine(world, { startX: 8, startY: 10, endX: 10, endY: 10 }).success).toBe(true);
    const upgLine = placeBeltLine(world, { startX: 8, startY: 10, endX: 10, endY: 10, upgradeLevel: 3 });
    expect(upgLine.success).toBe(true);
    for (let x = 8; x <= 10; x++) {
      expect(world.buildings[world.tiles[10]![x]!.buildingId!]!.upgradeLevel).toBe(3);
    }

    // Omitting upgradeLevel preserves Lv.3 at 0 cost
    const stockBeforePreserve = { ...world.stockpile };
    expect(placeBeltLine(world, { startX: 8, startY: 10, endX: 10, endY: 10 }).success).toBe(true);
    expect(world.stockpile).toEqual(stockBeforePreserve);
    expect(world.buildings[world.tiles[10]![8]!.buildingId!]!.upgradeLevel).toBe(3);

    // Explicit downgrade fails with INVALID_STATE
    const downLine = placeBeltLine(world, { startX: 8, startY: 10, endX: 10, endY: 10, upgradeLevel: 2 });
    expect(downLine.success).toBe(false);
    if (!downLine.success) expect(downLine.error.code).toBe("INVALID_STATE");

    // Variant switch Lv.3 standard -> Lv.1 express_belt refunds full Lv.3 standard total cost (3 belts)
    const oldTotal = getTotalBuildingCost("belt", "standard", 3);
    const newTotal = getTotalBuildingCost("belt", "express_belt", 1);
    const stockBeforeSwitch = { ...world.stockpile };
    const switchRes = placeBeltLine(world, {
      startX: 8,
      startY: 10,
      endX: 10,
      endY: 10,
      variantId: "express_belt",
      upgradeLevel: 1,
    });
    expect(switchRes.success).toBe(true);
    for (const mat of new Set([...Object.keys(oldTotal), ...Object.keys(newTotal)]) as Set<MaterialId>) {
      const expectedDelta = 3 * ((newTotal[mat] ?? 0) - (oldTotal[mat] ?? 0));
      expect(world.stockpile![mat]).toBe((stockBeforeSwitch[mat] ?? 0) - expectedDelta);
    }
    expect(getBuildingUpgradeLevel(world.buildings[world.tiles[10]![8]!.buildingId!]!)).toBe(1);
    expect(world.buildings[world.tiles[10]![8]!.buildingId!]!.variantId).toBe("express_belt");

    // 2. inferUndergroundMode & analyzeUndergroundGhostLink at Lv.3 long_bridge 12-tile span
    expect(
      placeBuilding(world, {
        x: 8,
        y: 14,
        type: "underground_belt",
        variantId: "long_bridge",
        direction: "E",
        undergroundMode: "in",
        upgradeLevel: 3,
      }).success
    ).toBe(true);
    // Distance 12 -> auto-infers "out" and ghost links as "paired" even with Lv.1 selected!
    expect(inferUndergroundMode(world, 20, 14, "E", "long_bridge")).toBe("out");
    const ghostAt12 = analyzeUndergroundGhostLink(world, 20, 14, "E", null, "long_bridge", 1);
    expect(ghostAt12?.mode).toBe("out");
    expect(ghostAt12?.status).toBe("paired");
    expect(ghostAt12?.distance).toBe(12);

    // Lv.1 long_bridge entrance at (8, 16) cannot reach distance 12 -> infers "in"
    expect(
      placeBuilding(world, {
        x: 8,
        y: 16,
        type: "underground_belt",
        variantId: "long_bridge",
        direction: "E",
        undergroundMode: "in",
        upgradeLevel: 1,
      }).success
    ).toBe(true);
    expect(inferUndergroundMode(world, 20, 16, "E", "long_bridge")).toBe("in");

    // 3. Multi-sensor overlap: wide_radar Lv.1 (heat 0.72, no clamp) + standard sensor Lv.3 (heat 0.35, clamp 0.45, range 2)
    placeBuilding(world, { x: 10, y: 22, type: "sensor", variantId: "wide_radar", direction: "N", upgradeLevel: 1 });
    placeBuilding(world, { x: 12, y: 22, type: "sensor", variantId: "standard", direction: "N", upgradeLevel: 3 });
    const smRes = placeBuilding(world, {
      x: 10,
      y: 20, // distance 2 from standard sensor Lv.3 (in its 5x5 range!) and distance 2 from wide_radar Lv.1
      type: "smelter",
      direction: "E",
      recipeId: "steel_plate",
    });
    const sm = world.buildings[requireBuildingId(smRes)]!;
    const prot = getSensorProtectionInfo(world, sm);
    expect(prot.mode).toBe("standard");
    expect(prot.heatFactor).toBe(0.35);
    expect(prot.clampRatio).toBe(0.45);
  });

  it("sustains full 2x2 Lv.3 arc_smelter iron_plate_high (960/min + slag_right) on real belts, handles mixed-level mid-transit underground upgrade, preserves refining_separator alternation, and enforces belt shrink & contradictory setRecipe guards", () => {
    const world = createWorld(202);
    clearGrassArea(world, 5, 5, 45, 45);
    unlockAllFactoryTechs(world);
    grantUpgradeStockpile(world, 100000);

    // Ample lakeside Lv.3 power
    world.tiles[38]![10]!.terrain = "water";
    setDeposit(world, 9, 36, "coal");
    setDeposit(world, 10, 35, "coal");
    placeBuilding(world, { x: 9, y: 36, type: "miner", direction: "E" });
    placeBuilding(world, { x: 10, y: 35, type: "miner", direction: "S" });
    placeBuilding(world, { x: 10, y: 36, type: "coal_generator", variantId: "steam_turbine", direction: "N", upgradeLevel: 3 });

    // 1) Lv.3 arc_smelter (8.0x) on iron_plate_high with slag_right -> left port Lv.3 express belt (1200/min) -> Hub, right port -> slag belt
    const arcRes = placeBuilding(world, {
      x: 27,
      y: 31,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate_high",
      outputSplit: "slag_right",
      upgradeLevel: 3,
    });
    expect(arcRes.success).toBe(true);
    const arc = world.buildings[requireBuildingId(arcRes)]!;
    // Sensor protects arc_smelter
    placeBuilding(world, { x: 27, y: 30, type: "sensor", direction: "N", upgradeLevel: 3 });
    // Left output port (28,31) -> E to Hub (31,31) via Lv.3 express belts (1200/min)
    placeBeltLine(world, { startX: 29, startY: 31, endX: 30, endY: 31, variantId: "express_belt", upgradeLevel: 3 });
    // Right output port (28,32) -> S to a recycler at (29,33) so slag never clogs
    placeBuilding(world, { x: 29, y: 32, type: "belt", direction: "S" });
    placeBuilding(world, { x: 29, y: 33, type: "recycler", direction: "S", upgradeLevel: 2 });
    placeBeltLine(world, { startX: 29, startY: 34, endX: 31, endY: 33, cornerFirst: "x" });

    // Step 80 ticks to ignite turbine, then feed iron_ore into arc_smelter for 3600 ticks (1 min)
    stepTicks(world, 80);
    const platesBefore = world.delivered.iron_plate ?? 0;
    for (let t = 0; t < 3600; t++) {
      arc.inputBuffer.iron_ore = 9;
      stepTicks(world, 1);
    }
    const platesDelivered = (world.delivered.iron_plate ?? 0) - platesBefore;
    expect(platesDelivered).toBeGreaterThanOrEqual(930); // ~960/min sustainable throughput!
    expect(arc.faulted).toBe(false);
    expect(world.recycledSlagTotal ?? 0).toBeGreaterThan(50);

    // 2) Mixed-level underground belt mid-transit upgrade (Lv.1 -> Lv.3 entrance paired with Lv.1 exit)
    const ugInRes = placeBuilding(world, {
      x: 10,
      y: 12,
      type: "underground_belt",
      variantId: "long_bridge",
      direction: "E",
      undergroundMode: "in",
      upgradeLevel: 1,
    });
    const ugOutRes = placeBuilding(world, {
      x: 18, // step = 8
      y: 12,
      type: "underground_belt",
      variantId: "long_bridge",
      direction: "E",
      undergroundMode: "out",
      upgradeLevel: 1,
    });
    const ugIn = world.buildings[requireBuildingId(ugInRes)]!;
    const ugOut = world.buildings[requireBuildingId(ugOutRes)]!;
    placeBeltLine(world, { startX: 19, startY: 12, endX: 24, endY: 12, variantId: "buffer_belt", upgradeLevel: 3 });
    ugIn.beltItems.push({ material: "iron_plate", movedAtTick: world.tick });
    ugIn.beltItems.push({ material: "copper_plate", movedAtTick: world.tick });
    stepTicks(world, 6); // Item 1 enters undergroundTransit at Lv.1 timing
    expect(ugIn.undergroundTransit?.length).toBeGreaterThanOrEqual(1);
    // Upgrade entrance to Lv.3 mid-transit while exit remains Lv.1!
    expect(upgradeBuilding(world, { x: 10, y: 12, targetLevel: 3 }).success).toBe(true);
    ugIn.beltItems.push({ material: "steel_plate", movedAtTick: world.tick });
    stepTicks(world, 120);
    // All 3 items arrived downstream without loss or stall
    let arrived = ugOut.beltItems.length;
    for (let x = 19; x <= 24; x++) {
      arrived += world.buildings[world.tiles[12]![x]!.buildingId!]!.beltItems.length;
    }
    expect(arrived).toBe(3);
    expect(ugIn.undergroundTransit?.length ?? 0).toBe(0);

    // 3) refining_separator mid-run upgrade preserves plate count and iron/copper alternation
    const sepRes = placeBuilding(world, {
      x: 10,
      y: 20,
      type: "recycler",
      variantId: "refining_separator",
      direction: "E",
    });
    const sep = world.buildings[requireBuildingId(sepRes)]!;
    placeBeltLine(world, { startX: 11, startY: 20, endX: 16, endY: 20, variantId: "buffer_belt", upgradeLevel: 3 });
    sep.inputBuffer.slag = 4;
    const ironBefore1 = world.stockpile!.iron_plate ?? 0;
    const copperBefore1 = world.stockpile!.copper_plate ?? 0;
    stepTicks(world, 300); // 4 slag at Lv.1 -> 1 iron_plate (counter = 4)
    expect((world.stockpile!.iron_plate ?? 0) - ironBefore1).toBe(1);
    expect((world.stockpile!.copper_plate ?? 0) - copperBefore1).toBe(0);
    // Upgrade to Lv.3 (interval 4 -> 2): counter rescales 4 -> 2 so next extraction (2 slag) yields copper_plate!
    expect(upgradeBuilding(world, { x: 10, y: 20, targetLevel: 3 }).success).toBe(true);
    expect(sep.recycleExtractCounter).toBe(2);
    const ironBefore2 = world.stockpile!.iron_plate ?? 0;
    const copperBefore2 = world.stockpile!.copper_plate ?? 0;
    sep.inputBuffer.slag = 2;
    stepTicks(world, 200);
    expect((world.stockpile!.iron_plate ?? 0) - ironBefore2).toBe(0);
    expect((world.stockpile!.copper_plate ?? 0) - copperBefore2).toBe(1);

    // 4) placeBeltLine blocks in-place variant shrink when existing items exceed target capacity
    const bufRes = placeBuilding(world, { x: 10, y: 26, type: "belt", variantId: "buffer_belt", direction: "E", upgradeLevel: 3 });
    const bufBelt = world.buildings[requireBuildingId(bufRes)]!;
    for (let i = 0; i < 6; i++) bufBelt.beltItems.push({ material: "iron_ore", movedAtTick: world.tick });
    const shrinkFail = placeBeltLine(world, { startX: 10, startY: 26, endX: 10, endY: 26, variantId: "standard", upgradeLevel: 1 });
    expect(shrinkFail.success).toBe(false);
    if (!shrinkFail.success) expect(shrinkFail.error.code).toBe("INVALID_STATE");
    expect(bufBelt.variantId).toBe("buffer_belt");
    // Draining down to 3 items allows safe switch
    bufBelt.beltItems.splice(3);
    expect(placeBeltLine(world, { startX: 10, startY: 26, endX: 10, endY: 26, variantId: "standard", upgradeLevel: 1 }).success).toBe(true);

    // 5) setRecipe rejects contradictory { upgrade: false, upgradeLevel: 2 } without mutating
    const smTestRes = placeBuilding(world, { x: 12, y: 26, type: "smelter", direction: "E", recipeId: "iron_plate" });
    const smTestId = requireBuildingId(smTestRes);
    const stockBeforeContra = { ...world.stockpile };
    const contra = setRecipe(world, { x: 12, y: 26, upgrade: false, upgradeLevel: 2 });
    expect(contra.success).toBe(false);
    if (!contra.success) expect(contra.error.code).toBe("INVALID_INPUT");
    expect(getBuildingUpgradeLevel(world.buildings[smTestId]!)).toBe(1);
    expect(world.stockpile).toEqual(stockBeforeContra);
  });
});
