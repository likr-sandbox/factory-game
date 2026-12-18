import { describe, it, expect, beforeEach } from "vitest";
import { createWorld } from "../../src/sim/world";
import {
  COAL_FUEL_TICKS,
  COAL_GENERATOR_POWER_SUPPLY_KW,
  HUB_POWER_SUPPLY_KW,
} from "../../src/sim/catalog";
import {
  SENSOR_MIN_POWER_RATIO,
  getBuildingPowerDemand,
  calculatePowerGrid,
  processCoalGenerators,
} from "../../src/sim/power";
import { canAcceptFromDirection, canAcceptItem, transferItem, addItemToBuilding } from "../../src/sim/buffers";
import { collectSensorAlerts } from "../../src/sim/reliability";
import { stepTick, stepTicks } from "../../src/sim/engine";
import { placeBuilding } from "../../src/sim/actions";
import { grantTestStockpile } from "../helpers";
import type { BuildingState, Direction, MaterialId, WorldState } from "../../src/sim/types";

describe("Global Power Grid & coal_generator (Phase 2)", () => {
  let world: WorldState;

  beforeEach(() => {
    world = createWorld(42);
    grantTestStockpile(world);
    for (let y = 5; y <= 25; y++) {
      for (let x = 5; x <= 25; x++) {
        world.tiles[y]![x]!.terrain = "grass";
        world.tiles[y]![x]!.deposit = null;
      }
    }
  });

  it("hub supplies +100 kW and fueled coal_generator supplies +150 kW", () => {
    const baseGrid = calculatePowerGrid(world);
    expect(baseGrid.supplyKw).toBe(HUB_POWER_SUPPLY_KW);
    expect(baseGrid.demandKw).toBe(0);
    expect(baseGrid.powerRatio).toBe(1);
    expect(baseGrid.generatorCount).toBe(0);

    const genRes = placeBuilding(world, { x: 10, y: 10, type: "coal_generator", direction: "E" });
    expect(genRes.success).toBe(true);
    const gen = world.buildings[genRes.success ? genRes.buildingId! : ""]!;

    // Unfueled generator contributes 0 kW
    const unfueledGrid = calculatePowerGrid(world);
    expect(unfueledGrid.supplyKw).toBe(100);
    expect(unfueledGrid.generatorCount).toBe(1);
    expect(unfueledGrid.activeGeneratorCount).toBe(0);

    // Fueled with 1 coal -> +150 kW (total 250 kW)
    gen.inputBuffer.coal = 1;
    const fueledGrid = calculatePowerGrid(world);
    expect(fueledGrid.supplyKw).toBe(HUB_POWER_SUPPLY_KW + COAL_GENERATOR_POWER_SUPPLY_KW);
    expect(fueledGrid.activeGeneratorCount).toBe(1);
  });

  it("consumes 1 coal per 240t at 100% load and slows to 0.2x (1200t) under idle/light load", () => {
    // 1) Idle/light load (0 demand -> burnRate = max(0.2, 0) = 0.2 -> 240 / 0.2 = 1200 ticks per coal)
    const genIdleRes = placeBuilding(world, { x: 10, y: 10, type: "coal_generator", direction: "E" });
    const genIdle = world.buildings[genIdleRes.success ? genIdleRes.buildingId! : ""]!;
    genIdle.inputBuffer.coal = 2;

    processCoalGenerators(world);
    expect(genIdle.inputBuffer.coal).toBe(1);
    expect(genIdle.fuelTicksRemaining).toBeCloseTo(COAL_FUEL_TICKS - 0.2, 6);

    for (let i = 1; i < 1200; i++) {
      processCoalGenerators(world);
    }
    expect(genIdle.fuelTicksRemaining).toBe(0);
    expect(genIdle.inputBuffer.coal).toBe(1);

    // Next tick seamlessly consumes the 2nd coal without losing power supply
    const nextGrid = processCoalGenerators(world);
    expect(nextGrid.supplyKw).toBe(250);
    expect(genIdle.inputBuffer.coal).toBe(0);

    // 2) >= 100% load (demand >= 250 kW -> burnRate = 1.0 -> exactly 240 ticks per coal)
    const worldFull = createWorld(42);
    grantTestStockpile(worldFull);
    for (let y = 5; y <= 25; y++) {
      for (let x = 5; x <= 25; x++) {
        worldFull.tiles[y]![x]!.terrain = "grass";
        worldFull.tiles[y]![x]!.deposit = null;
      }
    }
    const genFullRes = placeBuilding(worldFull, { x: 10, y: 10, type: "coal_generator", direction: "E" });
    const genFull = worldFull.buildings[genFullRes.success ? genFullRes.buildingId! : ""]!;
    genFull.inputBuffer.coal = 1;

    // Add 8 active circuit_board assemblers (8 * 35 kW = 280 kW > 250 kW supply)
    worldFull.unlockedTechs.push("advanced_smelting", "electronics");
    for (let i = 0; i < 8; i++) {
      const asmRes = placeBuilding(worldFull, { x: 12 + i, y: 10, type: "assembler", direction: "S", recipeId: "circuit_board" });
      expect(asmRes.success).toBe(true);
      const asm = worldFull.buildings[asmRes.success ? asmRes.buildingId! : ""]!;
      asm.inputBuffer = { iron_plate: 5, copper_wire: 10 };
    }

    const g1 = processCoalGenerators(worldFull);
    expect(g1.demandKw).toBe(280);
    expect(g1.powerRatio).toBeCloseTo(250 / 280, 6);
    expect(genFull.fuelTicksRemaining).toBeCloseTo(COAL_FUEL_TICKS - 1, 6);

    for (let i = 1; i < COAL_FUEL_TICKS; i++) {
      processCoalGenerators(worldFull);
    }
    expect(genFull.fuelTicksRemaining).toBe(0);
  });

  it("coal_generator accepts coal from all 4 directions and rejects all non-coal materials", () => {
    const genRes = placeBuilding(world, { x: 10, y: 10, type: "coal_generator", direction: "N" });
    const gen = world.buildings[genRes.success ? genRes.buildingId! : ""]!;
    const dirs: Direction[] = ["N", "E", "S", "W"];

    for (const dir of dirs) {
      expect(canAcceptFromDirection(gen, dir)).toBe(true);
      expect(canAcceptItem(gen, "coal", dir)).toBe(true);
      expect(canAcceptItem(gen, "iron_ore", dir)).toBe(false);
      expect(canAcceptItem(gen, "slag", dir)).toBe(false);
    }

    const src: Partial<Record<MaterialId, number>> = { coal: 4, iron_plate: 4 };
    expect(transferItem(src, gen, "iron_plate", 2, 1, "S")).toBe(0);
    expect(transferItem(src, gen, "coal", 2, 1, "S")).toBe(2);
    expect(gen.inputBuffer.coal).toBe(2);

    addItemToBuilding(gen, "iron_ore", 2);
    addItemToBuilding(gen, "coal", 2);
    expect(gen.inputBuffer.coal).toBe(3);
    expect(gen.inputBuffer.iron_ore).toBeUndefined();
  });

  it("guarantees miner >= 25% speed floor under severe brownout (prevents death spiral)", () => {
    // 10 active iron_plate smelters (200 kW) + 25 active iron_plate_high smelters (750 kW) -> > 950 kW demand vs 100 kW Hub supply -> powerRatio ~ 0.10
    world.tiles[10]![10]!.deposit = { material: "iron_ore", remaining: 100, initialAmount: 100 };
    const minerRes = placeBuilding(world, { x: 10, y: 10, type: "miner", direction: "E" });
    const miner = world.buildings[minerRes.success ? minerRes.buildingId! : ""]!;

    for (let i = 0; i < 15; i++) {
      const sRes = placeBuilding(world, { x: 5 + i, y: 15, type: "smelter", direction: "S", recipeId: "iron_plate" });
      expect(sRes.success).toBe(true);
      const s = world.buildings[sRes.success ? sRes.buildingId! : ""]!;
      s.inputBuffer.iron_ore = 100;
    }
    for (let i = 0; i < 15; i++) {
      const sRes = placeBuilding(world, { x: 5 + i, y: 17, type: "smelter", direction: "S", recipeId: "iron_plate" });
      expect(sRes.success).toBe(true);
      const s = world.buildings[sRes.success ? sRes.buildingId! : ""]!;
      s.inputBuffer.iron_ore = 100;
    }

    const grid = calculatePowerGrid(world);
    expect(grid.powerRatio).toBeLessThan(0.2);

    // At 25% floor, 1 ore takes 60 / 0.25 = 240 ticks (instead of 60 / 0.16 = 375+ ticks)
    stepTicks(world, 240);
    expect(miner.outputBuffer.iron_ore).toBeGreaterThanOrEqual(1);

    // Meanwhile a crafting building has no 25% floor (advances at actual powerRatio < 0.25)
    const testSmelter = Object.values(world.buildings).find((b) => b.type === "smelter")!;
    expect(getBuildingPowerDemand(world, testSmelter)).toBe(20);
  });

  it("pauses sensor alerts when powerRatio < SENSOR_MIN_POWER_RATIO (0.5) and resumes when >= 0.5", () => {
    world.unlockedTechs.push("sensor");
    const sensorRes = placeBuilding(world, { x: 10, y: 10, type: "sensor", direction: "N" });
    expect(sensorRes.success).toBe(true);

    // Adjacent faulted smelter
    const smelterRes = placeBuilding(world, { x: 10, y: 9, type: "smelter", direction: "N", recipeId: "iron_plate" });
    const smelter = world.buildings[smelterRes.success ? smelterRes.buildingId! : ""]!;
    smelter.faulted = true;

    // Healthy power -> sensor emits overload alert
    world.power = calculatePowerGrid(world);
    expect(world.power.powerRatio).toBe(1);
    expect(collectSensorAlerts(world)).toHaveLength(1);

    // Overload grid so powerRatio < 0.5 (e.g. 12 active smelters = 240 kW vs 100 kW supply -> ~0.416)
    for (let i = 0; i < 12; i++) {
      const sRes = placeBuilding(world, { x: 6 + i, y: 15, type: "smelter", direction: "S", recipeId: "iron_plate" });
      expect(sRes.success).toBe(true);
      const s = world.buildings[sRes.success ? sRes.buildingId! : ""]!;
      s.inputBuffer.iron_ore = 50;
    }
    world.power = calculatePowerGrid(world);
    expect(world.power.powerRatio).toBeLessThan(SENSOR_MIN_POWER_RATIO);
    expect(collectSensorAlerts(world)).toHaveLength(0);

    // Add fueled coal_generator (+150 kW -> 250 kW vs 245 kW demand -> powerRatio = 1 >= 0.5) -> alerts resume
    const genRes = placeBuilding(world, { x: 10, y: 12, type: "coal_generator", direction: "N" });
    const gen = world.buildings[genRes.success ? genRes.buildingId! : ""]!;
    gen.inputBuffer.coal = 1;
    world.power = calculatePowerGrid(world);
    expect(world.power.powerRatio).toBeGreaterThanOrEqual(SENSOR_MIN_POWER_RATIO);
    expect(collectSensorAlerts(world)).toHaveLength(1);
    void (gen as BuildingState);
  });

  it("delivers coal from splitter and filter_splitter into an adjacent coal_generator facing directly toward them", () => {
    world.unlockedTechs.push("filter_splitter");

    // 1) splitter at (10, 10) facing E -> coal_generator at (11, 10) facing W (oppositeDirection("E"))
    const spRes = placeBuilding(world, { x: 10, y: 10, type: "splitter", direction: "E" });
    const gen1Res = placeBuilding(world, { x: 11, y: 10, type: "coal_generator", direction: "W" });
    expect(spRes.success && gen1Res.success).toBe(true);
    const sp = world.buildings[spRes.success ? spRes.buildingId! : ""]!;
    const gen1 = world.buildings[gen1Res.success ? gen1Res.buildingId! : ""]!;
    sp.inputBuffer.coal = 3;

    stepTick(world);
    expect((gen1.inputBuffer.coal ?? 0) + ((gen1.fuelTicksRemaining ?? 0) > 0 ? 1 : 0)).toBeGreaterThanOrEqual(1);

    // 2) filter_splitter at (10, 14) facing E (filter: "coal" -> forward E) -> coal_generator at (11, 14) facing W (oppositeDirection("E"))
    const fsRes = placeBuilding(world, {
      x: 10,
      y: 14,
      type: "filter_splitter",
      direction: "E",
      filterMaterial: "coal",
    });
    const gen2Res = placeBuilding(world, { x: 11, y: 14, type: "coal_generator", direction: "W" });
    expect(fsRes.success && gen2Res.success).toBe(true);
    const fs = world.buildings[fsRes.success ? fsRes.buildingId! : ""]!;
    const gen2 = world.buildings[gen2Res.success ? gen2Res.buildingId! : ""]!;
    fs.inputBuffer.coal = 2;

    // Also verify perpendicular pass-through into a facing coal_generator when filterMaterial !== "coal"
    const fsSideRes = placeBuilding(world, {
      x: 10,
      y: 18,
      type: "filter_splitter",
      direction: "E",
      filterMaterial: "slag",
    });
    const gen3Res = placeBuilding(world, { x: 10, y: 17, type: "coal_generator", direction: "S" });
    expect(fsSideRes.success && gen3Res.success).toBe(true);
    const fsSide = world.buildings[fsSideRes.success ? fsSideRes.buildingId! : ""]!;
    const gen3 = world.buildings[gen3Res.success ? gen3Res.buildingId! : ""]!;
    fsSide.inputBuffer.coal = 2;

    stepTick(world);
    expect((gen2.inputBuffer.coal ?? 0) + ((gen2.fuelTicksRemaining ?? 0) > 0 ? 1 : 0)).toBeGreaterThanOrEqual(1);
    expect((gen3.inputBuffer.coal ?? 0) + ((gen3.fuelTicksRemaining ?? 0) > 0 ? 1 : 0)).toBeGreaterThanOrEqual(1);
  });

  it("dispatches fuel-free Hub supply first in merit order before burning coal", () => {
    // 1) Demand (80 kW) <= Hub supply (100 kW): fuelDemandKw = 0 -> coal_generator burns at 0.2x min idle rate
    const gen1Res = placeBuilding(world, { x: 10, y: 10, type: "coal_generator", direction: "E" });
    const gen1 = world.buildings[gen1Res.success ? gen1Res.buildingId! : ""]!;
    gen1.inputBuffer.coal = 1;

    for (let i = 0; i < 4; i++) {
      const sRes = placeBuilding(world, { x: 12 + i, y: 10, type: "smelter", direction: "S", recipeId: "iron_plate" });
      expect(sRes.success).toBe(true);
      world.buildings[sRes.success ? sRes.buildingId! : ""]!.inputBuffer.iron_ore = 10;
    }

    const grid1 = processCoalGenerators(world);
    expect(grid1.demandKw).toBe(80);
    expect(grid1.supplyKw).toBe(250);
    expect(gen1.fuelTicksRemaining).toBeCloseTo(COAL_FUEL_TICKS - 0.2, 6);

    // 2) Demand (175 kW) > Hub supply (100 kW): fuelDemandKw = 75 kW out of 150 kW coal supply -> burnRate = 0.5
    // Add 3 circuit_board assemblers (3 * 35 = 105 kW) -> wait: 80 + 105 = 185, or 75 kW = 5 * 15?
    // Let's use a fresh world with 5 active iron_plate smelters (100 kW) + 3 active steel_plate smelters?
    // Wait: 5 * 20 = 100, + 1 * 30 + 1 * 35 = 165 -> or 7 * 20 + 1 * 35 = 175 kW!
    const world2 = createWorld(42);
    grantTestStockpile(world2, 500);
    world2.unlockedTechs.push("filter_splitter", "advanced_smelting", "electronics");
    for (let y = 5; y <= 25; y++) {
      for (let x = 5; x <= 25; x++) {
        world2.tiles[y]![x]!.terrain = "grass";
        world2.tiles[y]![x]!.deposit = null;
      }
    }
    const gen2Res = placeBuilding(world2, { x: 10, y: 10, type: "coal_generator", direction: "E" });
    const gen2 = world2.buildings[gen2Res.success ? gen2Res.buildingId! : ""]!;
    gen2.inputBuffer.coal = 1;

    for (let i = 0; i < 7; i++) {
      const sRes = placeBuilding(world2, { x: 12 + i, y: 10, type: "smelter", direction: "S", recipeId: "iron_plate" });
      expect(sRes.success).toBe(true);
      world2.buildings[sRes.success ? sRes.buildingId! : ""]!.inputBuffer.iron_ore = 10;
    }
    const aRes = placeBuilding(world2, { x: 12, y: 12, type: "assembler", direction: "S", recipeId: "circuit_board" });
    expect(aRes.success).toBe(true);
    world2.buildings[aRes.success ? aRes.buildingId! : ""]!.inputBuffer = { iron_plate: 5, copper_wire: 10 };

    const grid2 = processCoalGenerators(world2);
    expect(grid2.demandKw).toBe(175); // 100 kW from Hub + 75 kW from coal_generator
    expect(gen2.fuelTicksRemaining).toBeCloseTo(COAL_FUEL_TICKS - 0.5, 6);
  });

  it("enforces locked standard idle power values (miner=3, smelter=6, assembler=6, recycler=6)", () => {
    world.unlockedTechs.push("recycler");
    world.tiles[10]![10]!.deposit = null;
    const m = placeBuilding(world, { x: 10, y: 10, type: "miner", direction: "E" });
    expect(m.success).toBe(false); // no deposit

    world.tiles[10]![10]!.deposit = { material: "iron_ore", remaining: 10, initialAmount: 10 };
    const minerRes = placeBuilding(world, { x: 10, y: 10, type: "miner", direction: "E" });
    expect(minerRes.success).toBe(true);
    const miner = world.buildings[minerRes.success ? minerRes.buildingId! : ""]!;
    world.tiles[10]![10]!.deposit!.remaining = 0; // now depleted -> idle
    expect(getBuildingPowerDemand(world, miner)).toBe(3);

    const smelterRes = placeBuilding(world, { x: 12, y: 10, type: "smelter", direction: "E", recipeId: "iron_plate" });
    const smelter = world.buildings[smelterRes.success ? smelterRes.buildingId! : ""]!;
    expect(getBuildingPowerDemand(world, smelter)).toBe(6);

    const asmRes = placeBuilding(world, { x: 13, y: 10, type: "assembler", direction: "E", recipeId: "iron_gear" });
    const asm = world.buildings[asmRes.success ? asmRes.buildingId! : ""]!;
    expect(getBuildingPowerDemand(world, asm)).toBe(6);

    const recRes = placeBuilding(world, { x: 14, y: 10, type: "recycler", direction: "E" });
    const rec = world.buildings[recRes.success ? recRes.buildingId! : ""]!;
    expect(getBuildingPowerDemand(world, rec)).toBe(6);
  });

  it("dispatches solar_array (+45 kW, fuel-free) ahead of coal_generator in merit order and rejects coal input", () => {
    world.unlockedTechs.push("filter_splitter", "precision_engineering");
    const solarRes = placeBuilding(world, { x: 10, y: 10, type: "coal_generator", variantId: "solar_array", direction: "N" });
    expect(solarRes.success).toBe(true);
    const solar = world.buildings[solarRes.success ? solarRes.buildingId! : ""]!;
    expect(canAcceptItem(solar, "coal", "S")).toBe(false);
    expect(canAcceptFromDirection(solar, "S")).toBe(false);

    const coalGenRes = placeBuilding(world, { x: 12, y: 10, type: "coal_generator", direction: "N" });
    expect(coalGenRes.success).toBe(true);
    const coalGen = world.buildings[coalGenRes.success ? coalGenRes.buildingId! : ""]!;
    coalGen.inputBuffer.coal = 1;

    // 7 active iron_plate smelters (140 kW) <= 100 (Hub) + 45 (solar) = 145 kW fuel-free -> coal_generator idles at 0.2x
    for (let i = 0; i < 7; i++) {
      const sRes = placeBuilding(world, { x: 14 + i, y: 10, type: "smelter", direction: "S", recipeId: "iron_plate" });
      expect(sRes.success).toBe(true);
      world.buildings[sRes.success ? sRes.buildingId! : ""]!.inputBuffer.iron_ore = 10;
    }

    const grid = processCoalGenerators(world);
    expect(grid.supplyKw).toBe(100 + 45 + 150);
    expect(grid.demandKw).toBe(140);
    expect(coalGen.fuelTicksRemaining).toBeCloseTo(COAL_FUEL_TICKS - 0.2, 6);
  });

  it("steam_turbine supplies +720 kW lakeside vs +480 kW inland and burns 60 coal/min at 100% load", () => {
    world.unlockedTechs.push("sensor", "heavy_industry");

    // Inland steam turbine at (10, 10) (all surrounding tiles grass)
    const inlandRes = placeBuilding(world, { x: 10, y: 10, type: "coal_generator", variantId: "steam_turbine", direction: "N" });
    expect(inlandRes.success).toBe(true);
    const inland = world.buildings[inlandRes.success ? inlandRes.buildingId! : ""]!;
    inland.inputBuffer.coal = 2;

    const inlandGrid = calculatePowerGrid(world);
    expect(inlandGrid.supplyKw).toBe(100 + 480);

    // Lakeside steam turbine at (16, 10) with water on outer perimeter (15, 10)
    world.tiles[10]![15]!.terrain = "water";
    const lakeRes = placeBuilding(world, { x: 16, y: 10, type: "coal_generator", variantId: "steam_turbine", direction: "N" });
    expect(lakeRes.success).toBe(true);
    const lake = world.buildings[lakeRes.success ? lakeRes.buildingId! : ""]!;
    lake.inputBuffer.coal = 2;

    const lakeGrid = calculatePowerGrid(world);
    expect(lakeGrid.supplyKw).toBe(100 + 480 + 720);

    // Test 100% load burn rate (60 ticks/coal = 60 coal/min) on a standalone world
    const wBurn = createWorld(99);
    grantTestStockpile(wBurn, 1000);
    wBurn.unlockedTechs.push("sensor", "heavy_industry");
    for (let y = 5; y <= 25; y++) {
      for (let x = 5; x <= 25; x++) {
        wBurn.tiles[y]![x]!.terrain = "grass";
        wBurn.tiles[y]![x]!.deposit = null;
      }
    }
    wBurn.tiles[9]![10]!.terrain = "water";
    const turbRes = placeBuilding(wBurn, { x: 10, y: 10, type: "coal_generator", variantId: "steam_turbine", direction: "N" });
    expect(turbRes.success).toBe(true);
    const turb = wBurn.buildings[turbRes.success ? turbRes.buildingId! : ""]!;
    turb.inputBuffer.coal = 2;

    // 8 active arc_smelters (8 * 110 = 880 kW > 820 kW supply -> burnRate = 1.0)
    for (let i = 0; i < 8; i++) {
      const ax = 6 + (i % 4) * 3;
      const ay = 14 + Math.floor(i / 4) * 3;
      const sRes = placeBuilding(wBurn, { x: ax, y: ay, type: "smelter", variantId: "arc_smelter", direction: "S", recipeId: "iron_plate" });
      expect(sRes.success).toBe(true);
      wBurn.buildings[sRes.success ? sRes.buildingId! : ""]!.inputBuffer.iron_ore = 10;
    }

    const gBurn = processCoalGenerators(wBurn);
    expect(gBurn.supplyKw).toBe(820);
    expect(gBurn.demandKw).toBe(880);
    expect(turb.inputBuffer.coal).toBe(1);
    expect(turb.fuelTicksRemaining).toBeCloseTo(COAL_FUEL_TICKS - 4, 6);

    for (let t = 1; t < 60; t++) {
      processCoalGenerators(wBurn);
    }
    expect(turb.fuelTicksRemaining).toBe(0);
    expect(turb.inputBuffer.coal).toBe(1);
  });
});
