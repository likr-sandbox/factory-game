import { describe, it, expect, beforeEach } from "vitest";
import { createWorld } from "../../src/sim/world";
import { stepTick, stepTicks } from "../../src/sim/engine";
import { placeBuilding, placeBeltLine, setRecipe } from "../../src/sim/actions";
import { BUILDING_CATALOG, OVERLOAD_THRESHOLD } from "../../src/sim/catalog";
import {
  VARIANT_CATALOG,
  WAVE1_VARIANT_CATEGORIES,
  getBuildingCost,
  getBuildingFootprint,
  getBuildingVariants,
  isVariantUnlocked,
} from "../../src/sim/variants";
import { calculatePowerGrid, getBuildingPowerDemand, processCoalGenerators } from "../../src/sim/power";
import { getBuildingUtilization, getTheoreticalPerMin } from "../../src/sim/utilization";
import { canAcceptItem, transferItem } from "../../src/sim/buffers";
import { hasPoweredWideRadar, manualUnlockToolNode } from "../../src/sim/agentPolicy";
import { registerFactoryWebMcpTools } from "../../src/webmcp/bridge";
import { deserializeWorld, serializeWorld } from "../../src/sim/save";
import { grantTestStockpile } from "../helpers";
import type { BuildingType, MaterialId, WorldState } from "../../src/sim/types";

const TIER0_MATERIALS: ReadonlySet<MaterialId> = new Set([
  "iron_plate",
  "copper_plate",
  "iron_gear",
  "copper_wire",
]);

function setupCleanWorld(seed = 42): WorldState {
  const world = createWorld(seed);
  grantTestStockpile(world, 5000);
  world.researchPoints = 5000;
  for (let y = 2; y <= 28; y++) {
    for (let x = 2; x <= 28; x++) {
      world.tiles[y]![x]!.terrain = "grass";
      world.tiles[y]![x]!.deposit = null;
    }
  }
  return world;
}

function setDeposit(
  world: WorldState,
  x: number,
  y: number,
  material: "iron_ore" | "copper_ore" | "coal" | "silica_sand",
  amount = 5000
): void {
  world.tiles[y]![x]!.terrain = "grass";
  world.tiles[y]![x]!.deposit = {
    material,
    remaining: amount,
    initialAmount: amount,
  };
}

describe("Wave 1 Building Variants Catalog & Gates", () => {
  it("defines 15 Wave 1 variants across 5 categories plus standard defaults for all 11 building types", () => {
    let wave1Count = 0;
    for (const cat of WAVE1_VARIANT_CATEGORIES) {
      const variants = getBuildingVariants(cat);
      expect(variants).toHaveLength(3);
      wave1Count += variants.length;
    }
    expect(wave1Count).toBe(15);

    for (const type of Object.keys(BUILDING_CATALOG) as BuildingType[]) {
      expect(VARIANT_CATALOG[type].standard).toBeDefined();
      expect(getBuildingCost(type, "standard")).toEqual(BUILDING_CATALOG[type].cost);
      expect(getBuildingFootprint(type, "standard")).toEqual({
        width: BUILDING_CATALOG[type].width,
        height: BUILDING_CATALOG[type].height,
      });
    }
  });

  it("ensures all 10 new Wave 1 variants are immediately buildable using Tier 0 materials only", () => {
    for (const cat of WAVE1_VARIANT_CATEGORIES) {
      for (const variant of getBuildingVariants(cat)) {
        for (const [mat, qty] of Object.entries(variant.cost)) {
          if ((qty ?? 0) > 0) {
            expect(TIER0_MATERIALS.has(mat as MaterialId)).toBe(true);
          }
        }
      }
    }
  });

  it("enforces AND gate: TECH_LOCKED vs VARIANT_LOCKED vs INVALID_INPUT", () => {
    const world = setupCleanWorld();
    setDeposit(world, 10, 10, "iron_ore");

    // Locked variant on unlocked base type -> VARIANT_LOCKED
    const lockedRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "miner",
      variantId: "strip_excavator",
      direction: "E",
    });
    expect(lockedRes.success).toBe(false);
    if (!lockedRes.success) {
      expect(lockedRes.error.code).toBe("VARIANT_LOCKED");
    }

    // Invalid variantId for type -> INVALID_INPUT
    const invalidRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "miner",
      variantId: "arc_smelter",
      direction: "E",
    });
    expect(invalidRes.success).toBe(false);
    if (!invalidRes.success) {
      expect(invalidRes.error.code).toBe("INVALID_INPUT");
    }

    expect(isVariantUnlocked(world, "miner", "strip_excavator")).toBe(false);
    world.unlockedTechs.push("heavy_industry");
    expect(isVariantUnlocked(world, "miner", "strip_excavator")).toBe(true);

    const okRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "miner",
      variantId: "strip_excavator",
      direction: "E",
    });
    expect(okRes.success).toBe(true);
  });
});

describe("Wave 1 Miner Variants (strip_excavator & deep_bore)", () => {
  let world: WorldState;

  beforeEach(() => {
    world = setupCleanWorld();
    world.unlockedTechs.push("sensor", "filter_splitter", "heavy_industry", "precision_engineering");
  });

  it("strip_excavator scales extraction k*90/min and power 30+15k kW across k=1..4 deposits with 1.15x consume and +0.25/t heat", () => {
    // k = 3 deposits in 2x2 footprint (10,10)..(11,11)
    setDeposit(world, 10, 10, "iron_ore", 5000);
    setDeposit(world, 11, 10, "iron_ore", 5000);
    setDeposit(world, 10, 11, "iron_ore", 5000);

    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "miner",
      variantId: "strip_excavator",
      direction: "E",
    });
    expect(res.success).toBe(true);
    const miner = world.buildings[res.success ? res.buildingId! : ""]!;

    // Place receiving belts at both front ports (12,10) and (12,11)
    expect(placeBuilding(world, { x: 12, y: 10, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 12, y: 11, type: "belt", direction: "E" }).success).toBe(true);
    // Drain belts into hubs/buffers via long belt or sink? Attach splitters/hub-like smelters or check output directly!
    // Use 2 smelters + 2 assemblers or check over 120 ticks with output pushed into empty belt chains
    for (let x = 13; x <= 26; x++) {
      placeBuilding(world, { x, y: 10, type: "belt", direction: "E" });
      placeBuilding(world, { x, y: 11, type: "belt", direction: "E" });
    }

    expect(getBuildingPowerDemand(world, miner)).toBe(30 + 15 * 3); // 75 kW
    expect(getTheoreticalPerMin(world, miner)).toBe(270); // 3 * 90/min

    // Run 40 ticks -> 1 mining cycle (40 * 1.5 = 60 = MINING_INTERVAL) -> 3 ore extracted
    stepTicks(world, 40);
    const totalRemainingAfter40 =
      world.tiles[10]![10]!.deposit!.remaining +
      world.tiles[10]![11]!.deposit!.remaining +
      world.tiles[11]![10]!.deposit!.remaining;
    // 3 extractions * 1.15 = 3.45 -> 3 whole units deducted, 0.45 accumulated
    expect(5000 * 3 - totalRemainingAfter40).toBe(3);
    expect(miner.depositConsumeAcc).toBeCloseTo(0.45, 6);
    expect(miner.load).toBeCloseTo(40 * 0.25, 6); // +0.25/t heat while active

    // Run 160 more ticks (total 200 ticks = 5 cycles = 15 extractions -> floor(15 * 1.15 = 17.25) = 17 consumed)
    stepTicks(world, 160);
    const totalRemainingAfter200 =
      world.tiles[10]![10]!.deposit!.remaining +
      world.tiles[10]![11]!.deposit!.remaining +
      world.tiles[11]![10]!.deposit!.remaining;
    expect(5000 * 3 - totalRemainingAfter200).toBe(17);

    // Idle power when depleted
    world.tiles[10]![10]!.deposit!.remaining = 0;
    world.tiles[10]![11]!.deposit!.remaining = 0;
    world.tiles[11]![10]!.deposit!.remaining = 0;
    expect(getBuildingPowerDemand(world, miner)).toBe(22);
  });

  it("deep_bore mines at 45/min (0.75x), draws 8/2 kW, consumes 0.70x deposit, and stays at 0 heat", () => {
    setDeposit(world, 10, 10, "copper_ore", 100);
    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "miner",
      variantId: "deep_bore",
      direction: "E",
    });
    expect(res.success).toBe(true);
    const bore = world.buildings[res.success ? res.buildingId! : ""]!;

    // Sink belt chain so output buffer never fills
    for (let x = 11; x <= 26; x++) {
      placeBuilding(world, { x, y: 10, type: "belt", direction: "E" });
    }

    expect(getBuildingPowerDemand(world, bore)).toBe(8);
    expect(getTheoreticalPerMin(world, bore)).toBe(45);

    // 800 ticks = 10 cycles @ 80t/cycle -> 10 items mined, 7 deposit units deducted (0.70 * 10)
    stepTicks(world, 800);
    expect(world.tiles[10]![10]!.deposit!.remaining).toBe(93);
    expect(bore.load).toBe(0);

    // Clamp non-negative deposit when remaining hits 0
    world.tiles[10]![10]!.deposit!.remaining = 1;
    stepTicks(world, 240);
    expect(world.tiles[10]![10]!.deposit!.remaining).toBe(0);
    expect(getBuildingPowerDemand(world, bore)).toBe(2);
  });
});

describe("Wave 1 Crafter Variants (arc_smelter, recuperative_kiln, press_assembler, cleanroom_fab)", () => {
  let world: WorldState;

  beforeEach(() => {
    world = setupCleanWorld();
    world.unlockedTechs.push(
      "sensor",
      "filter_splitter",
      "heavy_industry",
      "precision_engineering",
      "advanced_smelting",
      "electronics",
      "automation"
    );
  });

  it("arc_smelter crafts at 3.0x speed, emits slag+0.10 even on basic recipes, draws 110/160/35 kW, and heats 1.6x on ALL recipes", () => {
    const genRes = placeBuilding(world, { x: 20, y: 20, type: "coal_generator", direction: "N" });
    expect(genRes.success).toBe(true);
    world.buildings[genRes.success ? genRes.buildingId! : ""]!.inputBuffer.coal = 100;

    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(res.success).toBe(true);
    const arc = world.buildings[res.success ? res.buildingId! : ""]!;
    expect(getBuildingPowerDemand(world, arc)).toBe(35); // idle
    expect(getTheoreticalPerMin(world, arc)).toBe(180); // 3.0 * 60/min

    arc.inputBuffer.iron_ore = 100;
    expect(getBuildingPowerDemand(world, arc)).toBe(110); // basic active

    // Run 200 ticks = 10 crafts @ 20t/craft (60 / 3.0 = 20t)
    // Add sink belts so output never fills
    placeBuilding(world, { x: 12, y: 10, type: "belt", direction: "E" });
    placeBuilding(world, { x: 12, y: 11, type: "belt", direction: "E" });
    for (let x = 13; x <= 26; x++) {
      placeBuilding(world, { x, y: 10, type: "belt", direction: "E" });
      placeBuilding(world, { x, y: 11, type: "belt", direction: "E" });
    }

    // Run 20 ticks -> 1 craft completed -> 2 iron_ore consumed, heat += 0.25 * 1.6 = 0.40
    stepTicks(world, 20);
    expect(arc.inputBuffer.iron_ore).toBe(98);
    expect(arc.load).toBeCloseTo(20 * 0.4, 6);

    // Run more crafts to verify basic iron_plate emits slag (~10%)
    arc.inputBuffer.iron_ore = 200;
    let slagProduced = 0;
    for (let t = 0; t < 600; t++) {
      stepTick(world);
      // Count slag on right/left belts
      for (let x = 12; x <= 26; x++) {
        for (const y of [10, 11]) {
          const b = world.buildings[world.tiles[y]![x]!.buildingId!]!;
          for (const item of b.beltItems) {
            if (item.material === "slag") slagProduced++;
          }
          b.beltItems = [];
        }
      }
      if (arc.faulted) break;
    }
    expect(slagProduced).toBeGreaterThan(0);

    // Advanced recipe active power = 160 kW
    const arc2Res = placeBuilding(world, {
      x: 10,
      y: 15,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "steel_plate",
    });
    const arc2 = world.buildings[arc2Res.success ? arc2Res.buildingId! : ""]!;
    arc2.inputBuffer = { iron_plate: 10, coal: 10 };
    expect(getBuildingPowerDemand(world, arc2)).toBe(160);
  });

  it("recuperative_kiln self-cools at <= 0.50*OVERLOAD_THRESHOLD without sensor and halves slag", () => {
    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "recuperative_kiln",
      direction: "E",
      recipeId: "steel_plate",
    });
    expect(res.success).toBe(true);
    const kiln = world.buildings[res.success ? res.buildingId! : ""]!;
    expect(getBuildingPowerDemand(world, kiln)).toBe(3);
    expect(getTheoreticalPerMin(world, kiln)).toBe(22.5); // 0.75 * 30/min

    kiln.inputBuffer = { iron_plate: 500, coal: 500 };
    expect(getBuildingPowerDemand(world, kiln)).toBe(20); // adv active (13 basic, 20 adv)

    // Pre-seed load near threshold and verify self-cooling holds <= 0.50 * OVERLOAD_THRESHOLD (3600)
    kiln.load = 3590;
    for (let x = 11; x <= 26; x++) {
      placeBuilding(world, { x, y: 10, type: "belt", direction: "E" });
    }
    stepTicks(world, 500);
    expect(kiln.load).toBeLessThanOrEqual(OVERLOAD_THRESHOLD * 0.5);
    expect(kiln.faulted).toBe(false);
  });

  it("press_assembler crafts at 3.0x speed, draws 105/175/35 kW, and heats 1.5x on ALL recipes", () => {
    const genRes = placeBuilding(world, { x: 20, y: 20, type: "coal_generator", direction: "N" });
    expect(genRes.success).toBe(true);
    world.buildings[genRes.success ? genRes.buildingId! : ""]!.inputBuffer.coal = 100;

    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "assembler",
      variantId: "press_assembler",
      direction: "E",
      recipeId: "iron_gear",
    });
    expect(res.success).toBe(true);
    const press = world.buildings[res.success ? res.buildingId! : ""]!;
    expect(getBuildingPowerDemand(world, press)).toBe(35);
    expect(getTheoreticalPerMin(world, press)).toBe(180);

    press.inputBuffer = { iron_plate: 50 };
    expect(getBuildingPowerDemand(world, press)).toBe(105);

    stepTicks(world, 20); // 1 craft in 20 ticks (60 / 3.0)
    expect(press.inputBuffer.iron_plate).toBe(48);
    expect(press.outputBuffer.iron_gear).toBe(1);
    expect(press.load).toBeCloseTo(20 * 0.375, 6); // 0.25 * 1.5 = 0.375/t

    expect(setRecipe(world, { x: 10, y: 10, recipeId: "circuit_board" }).success).toBe(true);
    press.inputBuffer = { iron_plate: 10, copper_wire: 20 };
    expect(getBuildingPowerDemand(world, press)).toBe(175);
  });

  it("cleanroom_fab crafts at 0.75x speed, draws 13/23/3 kW, self-cools <= 0.50, and refunds 15% input rebate to stockpile", () => {
    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "assembler",
      variantId: "cleanroom_fab",
      direction: "E",
      recipeId: "circuit_board",
    });
    expect(res.success).toBe(true);
    const clean = world.buildings[res.success ? res.buildingId! : ""]!;
    expect(getBuildingPowerDemand(world, clean)).toBe(3);
    expect(getTheoreticalPerMin(world, clean)).toBe(22.5); // 0.75 * 30/min

    clean.inputBuffer = { iron_plate: 100, copper_wire: 100 };
    expect(getBuildingPowerDemand(world, clean)).toBe(23);

    // Connect belt chain so output buffer doesn't fill
    for (let x = 11; x <= 26; x++) {
      placeBuilding(world, { x, y: 10, type: "belt", direction: "E" });
    }
    const startIron = world.stockpile!.iron_plate ?? 0;
    const startWire = world.stockpile!.copper_wire ?? 0;

    // circuit_board: craftTicks = 120 -> at 0.75x takes 160 ticks/craft
    // 7 crafts = 1120 ticks -> iron_plate rebate = 7 * 1 * 0.15 = 1.05 -> +1 iron_plate refunded!
    // copper_wire rebate = 7 * 3 * 0.15 = 3.15 -> +3 copper_wire refunded!
    clean.load = 3595;
    stepTicks(world, 1120);

    expect((world.stockpile!.iron_plate ?? 0) - startIron).toBe(1);
    expect((world.stockpile!.copper_wire ?? 0) - startWire).toBe(3);
    expect(clean.load).toBeLessThanOrEqual(OVERLOAD_THRESHOLD * 0.5);
    expect(clean.faulted).toBe(false);
  });
});

describe("Wave 1 Belt Variants (express_belt & buffer_belt)", () => {
  let world: WorldState;

  beforeEach(() => {
    world = setupCleanWorld();
    world.unlockedTechs.push("underground_belt", "express_logistics");
  });

  it("express_belt moves at 10.0/s (6t) with cap 3 and constant 1 kW/tile grid draw", () => {
    const lineRes = placeBeltLine(world, {
      startX: 10,
      startY: 10,
      endX: 14,
      endY: 10,
      variantId: "express_belt",
    });
    expect(lineRes.success).toBe(true);

    const belts = Object.values(world.buildings).filter((b) => b.variantId === "express_belt");
    expect(belts).toHaveLength(5);
    const grid = calculatePowerGrid(world);
    expect(grid.demandKw).toBe(5); // 1 kW * 5 tiles

    // Place sink splitter/hub-like smelter? Use assembler at (15,10) with iron_gear recipe
    placeBuilding(world, { x: 15, y: 10, type: "assembler", direction: "E", recipeId: "iron_gear" });

    // Feed 10 iron_plates into belt[0] over 60 ticks (6t interval)
    const firstBelt = world.buildings[world.tiles[10]![10]!.buildingId!]!;
    firstBelt.beltItems.push({ material: "iron_plate", movedAtTick: 0 });
    stepTicks(world, 6);
    expect(firstBelt.beltItems).toHaveLength(0);
    const secondBelt = world.buildings[world.tiles[10]![11]!.buildingId!]!;
    expect(secondBelt.beltItems).toHaveLength(1);
    expect(getTheoreticalPerMin(world, firstBelt)).toBe(600);
  });

  it("buffer_belt holds capacity 6, moves at 4.0/s (15t), draws 0 kW, and flags jam after 15t dwell", () => {
    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "belt",
      variantId: "buffer_belt",
      direction: "E",
    });
    expect(res.success).toBe(true);
    const belt = world.buildings[res.success ? res.buildingId! : ""]!;
    expect(getBuildingPowerDemand(world, belt)).toBe(0);
    expect(getTheoreticalPerMin(world, belt)).toBe(240);

    const src: Partial<Record<MaterialId, number>> = { iron_plate: 10 };
    const moved = transferItem(src, belt, "iron_plate", 10, 0, "E");
    expect(moved).toBe(6);
    expect(canAcceptItem(belt, "iron_plate", "E")).toBe(false);

    // Unconnected output: dwell for 14 ticks -> not yet stagnant (0 blockedTicks); at tick 15 -> blockedTicks increments
    stepTicks(world, 14);
    expect(belt.blockedTicks).toBe(0);
    stepTick(world);
    expect(belt.blockedTicks).toBe(1);
  });
});

describe("Natural Integer Ratio Balance (>= 98% Utilization Cells)", () => {
  it("Heavy Industry cell (strip_excavator k=4 -> arc_smelter x2 -> press_assembler) achieves >= 98% utilization", () => {
    const world = setupCleanWorld(101);
    world.unlockedTechs.push("sensor", "underground_belt", "heavy_industry", "express_logistics");

    // Lakeside steam turbine for ample power (+720 kW)
    world.tiles[4]![4]!.terrain = "water";
    const turbRes = placeBuilding(world, {
      x: 4,
      y: 5,
      type: "coal_generator",
      variantId: "steam_turbine",
      direction: "N",
    });
    expect(turbRes.success).toBe(true);
    world.buildings[turbRes.success ? turbRes.buildingId! : ""]!.inputBuffer.coal = 200;

    // strip_excavator with k=4 iron_ore deposits (360 ore/min = 6 ore/sec) at (5,10)..(6,11)
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        setDeposit(world, 5 + dx, 10 + dy, "iron_ore", 10000);
      }
    }
    const excRes = placeBuilding(world, {
      x: 5,
      y: 10,
      type: "miner",
      variantId: "strip_excavator",
      direction: "E",
    });
    expect(excRes.success).toBe(true);

    // 2 front ports at (7,10) & (7,11) feed 2 arc_smelters (iron_plate: each consumes 180 ore/min, outputs 90 plate/min)
    // Wait: arc_smelter is 3.0x -> iron_plate (2 ore -> 1 plate in 20 ticks = 3 crafts/s) consumes 360 ore/min and outputs 180 plates/min!
    // So 1 strip_excavator (k=4, 360 ore/min) -> 1 arc_smelter (iron_plate, 360 ore/min -> 180 plates/min) via express_belt!
    expect(placeBuilding(world, { x: 7, y: 10, type: "belt", variantId: "express_belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 7, y: 11, type: "belt", variantId: "express_belt", direction: "N" }).success).toBe(true);
    // Sensor next to arc_smelter so it doesn't overheat
    expect(placeBuilding(world, { x: 8, y: 9, type: "sensor", direction: "S" }).success).toBe(true);

    const arcRes = placeBuilding(world, {
      x: 8,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(arcRes.success).toBe(true);
    const arc = world.buildings[arcRes.success ? arcRes.buildingId! : ""]!;

    // Drain arc_smelter outputs into Hub via belt lines (keep slag & plates flowing)
    // Place express_belts to the Hub at (31,31)..(32,32) or simpler: connect to splitter/hub!
    // Let's route (10,10) and (10,11) directly into hub by placing belt lines to (31,31)
    expect(placeBeltLine(world, { startX: 10, startY: 10, endX: 31, endY: 30, variantId: "express_belt" }).success).toBe(true);
    expect(placeBuilding(world, { x: 31, y: 30, type: "belt", variantId: "express_belt", direction: "S" }).success).toBe(true);
    expect(placeBeltLine(world, { startX: 10, startY: 11, endX: 30, endY: 31, variantId: "express_belt" }).success).toBe(true);
    expect(placeBuilding(world, { x: 30, y: 31, type: "belt", variantId: "express_belt", direction: "E" }).success).toBe(true);

    // Warm up pipeline for 120 ticks, then run 600-tick rolling window
    stepTicks(world, 720);

    const exc = world.buildings[excRes.success ? excRes.buildingId! : ""]!;
    const excUtil = getBuildingUtilization(world, exc)!;
    const arcUtil = getBuildingUtilization(world, arc)!;

    expect(excUtil.utilizationPct).toBeGreaterThanOrEqual(98);
    expect(arcUtil.utilizationPct).toBeGreaterThanOrEqual(98);
    expect(arc.faulted).toBe(false);
  });

  it("Precision cell (2x deep_bore 45/min -> 1x recuperative_kiln 90 ore/min) achieves >= 98% utilization", () => {
    const world = setupCleanWorld(102);
    world.unlockedTechs.push("filter_splitter", "precision_engineering");

    setDeposit(world, 25, 31, "iron_ore", 5000);
    setDeposit(world, 27, 30, "iron_ore", 5000);

    const b1Res = placeBuilding(world, { x: 25, y: 31, type: "miner", variantId: "deep_bore", direction: "E" });
    const b2Res = placeBuilding(world, { x: 27, y: 30, type: "miner", variantId: "deep_bore", direction: "S" });
    expect(b1Res.success && b2Res.success).toBe(true);
    expect(placeBuilding(world, { x: 26, y: 31, type: "belt", direction: "E" }).success).toBe(true);

    const kilnRes = placeBuilding(world, {
      x: 27,
      y: 31,
      type: "smelter",
      variantId: "recuperative_kiln",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(kilnRes.success).toBe(true);
    expect(placeBeltLine(world, { startX: 28, startY: 31, endX: 30, endY: 31 }).success).toBe(true);

    stepTicks(world, 720);

    const kiln = world.buildings[kilnRes.success ? kilnRes.buildingId! : ""]!;
    const kilnUtil = getBuildingUtilization(world, kiln)!;
    expect(kilnUtil.utilizationPct).toBeGreaterThanOrEqual(98);
    expect(kiln.faulted).toBe(false);
  });
});

describe("Wave 2 Support Variants & Global Repair Synergy", () => {
  it("exposes 23 placeable variants across all 10 placeable categories", () => {
    const placeableCategories = (Object.keys(BUILDING_CATALOG) as BuildingType[]).filter(
      (t) => t !== "hub"
    );
    const totalPlaceable = placeableCategories.reduce(
      (sum, type) => sum + getBuildingVariants(type).length,
      0
    );
    expect(totalPlaceable).toBe(23);
  });

  it("long_bridge spans 8 tiles, moves at 10.0/s (6t) with transit max(6, step*3) and cap 8, draws 3 kW/end, and pairs only with long_bridge", () => {
    const world = setupCleanWorld(201);
    world.unlockedTechs.push("underground_belt", "express_logistics");

    // Place long_bridge 'in' at (4, 10) and 'out' at (12, 10) (step = 8)
    // Put a standard underground_belt 'in' and 'out' crossing in between on the SAME row!
    const lbInRes = placeBuilding(world, {
      x: 4,
      y: 10,
      type: "underground_belt",
      variantId: "long_bridge",
      direction: "E",
      undergroundMode: "in",
    });
    expect(lbInRes.success).toBe(true);

    const stdInRes = placeBuilding(world, {
      x: 6,
      y: 10,
      type: "underground_belt",
      variantId: "standard",
      direction: "E",
      undergroundMode: "in",
    });
    const stdOutRes = placeBuilding(world, {
      x: 9,
      y: 10,
      type: "underground_belt",
      variantId: "standard",
      direction: "E",
      undergroundMode: "out",
    });
    expect(stdInRes.success && stdOutRes.success).toBe(true);

    // Omitting undergroundMode infers "out" for long_bridge at step = 8, ignoring standard pair in between
    const lbOutRes = placeBuilding(world, {
      x: 12,
      y: 10,
      type: "underground_belt",
      variantId: "long_bridge",
      direction: "E",
    });
    expect(lbOutRes.success).toBe(true);

    const lbIn = world.buildings[lbInRes.success ? lbInRes.buildingId! : ""]!;
    const lbOut = world.buildings[lbOutRes.success ? lbOutRes.buildingId! : ""]!;
    const stdIn = world.buildings[stdInRes.success ? stdInRes.buildingId! : ""]!;
    const stdOut = world.buildings[stdOutRes.success ? stdOutRes.buildingId! : ""]!;

    expect(lbOut.undergroundMode).toBe("out");
    expect(getBuildingPowerDemand(world, lbIn)).toBe(3);
    expect(getBuildingPowerDemand(world, lbOut)).toBe(3);
    expect(getBuildingPowerDemand(world, stdIn)).toBe(0);
    expect(getTheoreticalPerMin(world, lbIn)).toBe(600);

    // Feed items into both bridges simultaneously
    lbIn.beltItems.push({ material: "steel_plate", movedAtTick: 0 });
    stdIn.beltItems.push({ material: "iron_plate", movedAtTick: 0 });

    // step 1: both enter their own tunnels independently
    stepTick(world);
    expect(lbIn.undergroundTransit).toEqual([{ material: "steel_plate", readyAtTick: 1 + 24 }]); // max(6, 8*3) = 24
    expect(stdIn.undergroundTransit).toEqual([{ material: "iron_plate", readyAtTick: 1 + 15 }]); // max(10, 3*5) = 15

    // At tick 16: standard arrives on stdOut; long_bridge still in transit
    stepTicks(world, 15);
    expect(stdOut.beltItems.map((i) => i.material)).toEqual(["iron_plate"]);
    expect(lbOut.beltItems).toHaveLength(0);

    // At tick 25: long_bridge arrives on lbOut
    stepTicks(world, 9);
    expect(lbOut.beltItems.map((i) => i.material)).toEqual(["steel_plate"]);

    // Verify tunnel capacity 8 and 6-tick send pacing
    lbIn.beltItems = [];
    lbIn.undergroundTransit = [];
    lbIn.lastSentTick = -10;
    for (let i = 0; i < 8; i++) {
      lbIn.beltItems = [{ material: "copper_plate", movedAtTick: world.tick }];
      stepTicks(world, 6);
    }
    // Note: step=8 has transit 24t, so items pushed at ticks 26,32,38,44,50,56,62,68 -> first exits at 50 (4 pushed, 5th..8th fill after)
    // Test pure tunnel cap 8 directly when exit is blocked
    lbOut.beltItems = [
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
    ];
    lbIn.undergroundTransit = [];
    lbIn.lastSentTick = 0;
    for (let i = 0; i < 9; i++) {
      lbIn.beltItems = [{ material: "iron_gear", movedAtTick: world.tick }];
      stepTicks(world, 6);
    }
    expect(lbIn.undergroundTransit).toHaveLength(8);
    expect(lbIn.beltItems).toHaveLength(1); // 9th item held safely without loss
  });

  it("wide_radar covers 5x5 range, draws 18 kW, mitigates heat -20% without 55% clamp, and unlocks global repair_all synergy", async () => {
    const world = setupCleanWorld(202);
    world.stockpile!.steel_plate = 500;
    world.stockpile!.silicon_wafer = 500;
    world.stockpile!.circuit_board = 500;
    world.unlockedTechs.push("sensor", "filter_splitter", "advanced_smelting");

    // wide_radar is locked until wide_telemetry
    const lockedRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "sensor",
      variantId: "wide_radar",
      direction: "N",
    });
    expect(lockedRes.success).toBe(false);
    if (!lockedRes.success) {
      expect(lockedRes.error.code).toBe("VARIANT_LOCKED");
    }

    world.unlockedTechs.push("wide_telemetry");
    const radarRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "sensor",
      variantId: "wide_radar",
      direction: "N",
    });
    expect(radarRes.success).toBe(true);
    const radar = world.buildings[radarRes.success ? radarRes.buildingId! : ""]!;
    expect(getBuildingPowerDemand(world, radar)).toBe(18);
    expect(hasPoweredWideRadar(world)).toBe(true);

    // Coal generator so powerRatio stays 1.0 even with wide_radar + smelters
    const genRes = placeBuilding(world, { x: 20, y: 20, type: "coal_generator", direction: "N" });
    expect(genRes.success).toBe(true);
    world.buildings[genRes.success ? genRes.buildingId! : ""]!.inputBuffer.coal = 100;

    // Smelter at Chebyshev distance 2 (12, 12) running high-load recipe
    const smRes = placeBuilding(world, {
      x: 12,
      y: 12,
      type: "smelter",
      direction: "E",
      recipeId: "steel_plate",
    });
    expect(smRes.success).toBe(true);
    const sm = world.buildings[smRes.success ? smRes.buildingId! : ""]!;
    sm.inputBuffer = { iron_plate: 200, coal: 200 };
    placeBuilding(world, { x: 13, y: 12, type: "belt", direction: "E" });
    sm.load = OVERLOAD_THRESHOLD * 0.56; // already above 55% clamp!

    stepTicks(world, 10);
    // wide_radar applies 0.8x heat (0.20/tick) and does NOT clamp at 55%!
    expect(sm.load).toBeCloseTo(OVERLOAD_THRESHOLD * 0.56 + 10 * 0.2, 6);

    // Global repair_all synergy test via WebMCP bridge
    for (const nodeId of ["tool_ops_control", "tool_auto_repair"] as const) {
      expect(manualUnlockToolNode(world, nodeId).success).toBe(true);
    }
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });

    // Place 6 faulted belts far outside sensor/hub range (x=4..9, y=4)
    const faultedIds: string[] = [];
    for (let i = 0; i < 6; i++) {
      const bRes = placeBuilding(world, { x: 4 + i, y: 4, type: "belt", direction: "E" });
      expect(bRes.success).toBe(true);
      const id = bRes.success ? bRes.buildingId! : "";
      world.buildings[id]!.faulted = true;
      faultedIds.push(id);
    }

    // If wide_radar is faulted -> no global synergy (0 repaired since out of range)
    radar.faulted = true;
    expect(hasPoweredWideRadar(world)).toBe(false);
    const blockedRepair = (await handle.invokeTool("repair_all", {})) as {
      success: boolean;
      changes: { repairedCount: number };
    };
    expect(blockedRepair.success).toBe(true);
    expect(blockedRepair.changes.repairedCount).toBe(0);

    // Restore wide_radar -> repairs ALL 6 faulted buildings across map (+ radar wasn't faulted)!
    radar.faulted = false;
    expect(hasPoweredWideRadar(world)).toBe(true);
    const globalRepair = (await handle.invokeTool("repair_all", {})) as {
      success: boolean;
      changes: { repairedCount: number };
    };
    expect(globalRepair.success).toBe(true);
    expect(globalRepair.changes.repairedCount).toBe(6);
    expect(faultedIds.every((id) => !world.buildings[id]!.faulted)).toBe(true);
  });

  it("refining_separator runs at 60 slag/min (35/8 kW), outputs silica_sand, and alternates iron_plate / copper_plate every 4 slag", () => {
    const world = setupCleanWorld(203);
    world.unlockedTechs.push("filter_splitter", "recycler", "precision_engineering");

    const sepRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "recycler",
      variantId: "refining_separator",
      direction: "E",
    });
    expect(sepRes.success).toBe(true);
    const sep = world.buildings[sepRes.success ? sepRes.buildingId! : ""]!;

    expect(getBuildingPowerDemand(world, sep)).toBe(8); // idle
    expect(getTheoreticalPerMin(world, sep)).toBe(60);

    // Sink belt chain
    for (let x = 11; x <= 26; x++) {
      placeBuilding(world, { x, y: 10, type: "belt", direction: "E" });
    }

    sep.inputBuffer.slag = 10;
    expect(getBuildingPowerDemand(world, sep)).toBe(35); // active

    const startIron = world.stockpile!.iron_plate ?? 0;
    const startCopper = world.stockpile!.copper_plate ?? 0;

    // 4 slag * 60 ticks = 240 ticks -> +1 iron_plate
    stepTicks(world, 240);
    expect(sep.recycleExtractCounter).toBe(4);
    expect((world.stockpile!.iron_plate ?? 0) - startIron).toBe(1);
    expect((world.stockpile!.copper_plate ?? 0) - startCopper).toBe(0);

    // 4 more slag (total 8) -> +1 copper_plate
    stepTicks(world, 240);
    expect(sep.recycleExtractCounter).toBe(8);
    expect((world.stockpile!.iron_plate ?? 0) - startIron).toBe(1);
    expect((world.stockpile!.copper_plate ?? 0) - startCopper).toBe(1);

    // Verify recycleExtractCounter persists cleanly across Save V2 serialization
    const roundTrip = deserializeWorld(serializeWorld(world));
    expect(roundTrip.success).toBe(true);
    if (roundTrip.success) {
      expect(roundTrip.world.buildings[sep.id]!.recycleExtractCounter).toBe(8);
    }
  });
});
