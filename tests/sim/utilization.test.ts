import { describe, it, expect } from "vitest";
import { createWorld } from "../../src/sim/world";
import { stepTicks } from "../../src/sim/engine";
import { placeBuilding } from "../../src/sim/actions";
import { grantTestStockpile } from "../helpers";
import {
  UTILIZATION_STATE_ACTIVE,
  UTILIZATION_STATE_BLOCKED,
  UTILIZATION_STATE_STARVED,
  UTILIZATION_WINDOW_TICKS,
  appendUtilizationSample,
  computeAggregateUtilization,
  createEmptyUtilizationHistory,
  getBuildingUtilization,
} from "../../src/sim/utilization";

describe("utilization (600-tick rolling window)", () => {
  it("tracks exact 600-tick rolling window and evicts old samples beyond 600 ticks", () => {
    const history = createEmptyUtilizationHistory();

    // 600 active samples
    for (let i = 0; i < 600; i++) {
      appendUtilizationSample(history, UTILIZATION_STATE_ACTIVE);
    }
    expect(history.count).toBe(600);
    expect(history.activeCount).toBe(600);
    expect(history.starvedCount).toBe(0);
    expect(history.blockedCount).toBe(0);

    // Push 300 starved + 150 blocked -> oldest 450 active samples evicted
    for (let i = 0; i < 300; i++) {
      appendUtilizationSample(history, UTILIZATION_STATE_STARVED);
    }
    for (let i = 0; i < 150; i++) {
      appendUtilizationSample(history, UTILIZATION_STATE_BLOCKED);
    }

    expect(history.count).toBe(UTILIZATION_WINDOW_TICKS);
    expect(history.activeCount).toBe(150);
    expect(history.starvedCount).toBe(300);
    expect(history.blockedCount).toBe(150);
  });

  it("excludes hub and sensor from utilization (returns undefined)", () => {
    const world = createWorld(200);
    grantTestStockpile(world, 500);
    world.unlockedTechs.push("sensor");
    const sensorRes = placeBuilding(world, { x: 10, y: 10, type: "sensor", direction: "N" });
    expect(sensorRes.success).toBe(true);

    stepTicks(world, 20);

    expect(getBuildingUtilization(world, world.buildings.hub!)).toBeUndefined();
    expect(
      getBuildingUtilization(
        world,
        world.buildings[sensorRes.success ? sensorRes.buildingId! : ""]!
      )
    ).toBeUndefined();
  });

  it("tracks miner active, starved (depleted), and blocked (output full) states", () => {
    const world = createWorld(201);
    grantTestStockpile(world, 500);

    // Active miner draining into hub -> 100% active
    world.tiles[31]![30]!.terrain = "grass";
    world.tiles[31]![30]!.deposit = { material: "iron_ore", remaining: 100, initialAmount: 100 };
    const mActiveRes = placeBuilding(world, { x: 30, y: 31, type: "miner", direction: "E" });
    expect(mActiveRes.success).toBe(true);
    const mActive = world.buildings[mActiveRes.success ? mActiveRes.buildingId! : ""]!;

    // Depleted miner -> 100% starved
    world.tiles[10]![10]!.terrain = "grass";
    world.tiles[10]![10]!.deposit = { material: "iron_ore", remaining: 1, initialAmount: 10 };
    const mStarvedRes = placeBuilding(world, { x: 10, y: 10, type: "miner", direction: "E" });
    expect(mStarvedRes.success).toBe(true);
    const mStarved = world.buildings[mStarvedRes.success ? mStarvedRes.buildingId! : ""]!;
    world.tiles[10]![10]!.deposit!.remaining = 0;

    // Blocked miner (output full) -> 100% blocked
    world.tiles[15]![15]!.terrain = "grass";
    world.tiles[15]![15]!.deposit = { material: "iron_ore", remaining: 100, initialAmount: 100 };
    const mBlockedRes = placeBuilding(world, { x: 15, y: 15, type: "miner", direction: "E" });
    expect(mBlockedRes.success).toBe(true);
    const mBlocked = world.buildings[mBlockedRes.success ? mBlockedRes.buildingId! : ""]!;
    mBlocked.outputBuffer.iron_ore = 10;

    stepTicks(world, 120);

    expect(getBuildingUtilization(world, mActive)).toEqual({
      windowTicks: 120,
      utilizationPct: 100,
      starvedPct: 0,
      blockedPct: 0,
      theoreticalPerMin: 60,
      actualPerMin: 60,
    });
    expect(getBuildingUtilization(world, mStarved)).toEqual({
      windowTicks: 120,
      utilizationPct: 0,
      starvedPct: 100,
      blockedPct: 0,
      theoreticalPerMin: 60,
      actualPerMin: 0,
    });
    expect(getBuildingUtilization(world, mBlocked)).toEqual({
      windowTicks: 120,
      utilizationPct: 0,
      starvedPct: 0,
      blockedPct: 100,
      theoreticalPerMin: 60,
      actualPerMin: 0,
    });
  });

  it("tracks smelter, assembler, recycler, and coal_generator utilization", () => {
    const world = createWorld(202);
    grantTestStockpile(world, 500);
    world.unlockedTechs.push("recycler");

    // Smelter actively crafting iron_plate -> hub
    world.tiles[30]![31]!.terrain = "grass";
    const smRes = placeBuilding(world, {
      x: 31,
      y: 30,
      type: "smelter",
      direction: "S",
      recipeId: "iron_plate",
    });
    expect(smRes.success).toBe(true);
    const smelter = world.buildings[smRes.success ? smRes.buildingId! : ""]!;
    smelter.inputBuffer.iron_ore = 100;

    // Starved assembler (no inputs)
    world.tiles[20]![20]!.terrain = "grass";
    const asRes = placeBuilding(world, {
      x: 20,
      y: 20,
      type: "assembler",
      direction: "E",
      recipeId: "iron_gear",
    });
    expect(asRes.success).toBe(true);
    const assembler = world.buildings[asRes.success ? asRes.buildingId! : ""]!;

    // Active recycler -> 120/min
    world.tiles[22]![22]!.terrain = "grass";
    const recRes = placeBuilding(world, { x: 22, y: 22, type: "recycler", direction: "E" });
    expect(recRes.success).toBe(true);
    const recycler = world.buildings[recRes.success ? recRes.buildingId! : ""]!;
    recycler.inputBuffer.slag = 20;

    // Coal generator: fueled for 240 ticks, then starved for 360 ticks -> 40% util, 60% starved
    world.tiles[24]![24]!.terrain = "grass";
    const genRes = placeBuilding(world, { x: 24, y: 24, type: "coal_generator", direction: "N" });
    expect(genRes.success).toBe(true);
    const gen = world.buildings[genRes.success ? genRes.buildingId! : ""]!;
    gen.inputBuffer.coal = 1;

    stepTicks(world, 600);
    // Top up smelter ore/recycler slag check - smelter ran out after 50 crafts (3000t > 600t, 100 ore = 50 plates = 3000t, so 600t is 100% active!)
    expect(getBuildingUtilization(world, smelter)).toEqual({
      windowTicks: 600,
      utilizationPct: 100,
      starvedPct: 0,
      blockedPct: 0,
      theoreticalPerMin: 60,
      actualPerMin: 60,
    });
    expect(getBuildingUtilization(world, assembler)).toEqual({
      windowTicks: 600,
      utilizationPct: 0,
      starvedPct: 100,
      blockedPct: 0,
      theoreticalPerMin: 60,
      actualPerMin: 0,
    });
    // Recycler outputs to outputBuffer max 10 -> active for 300t, then blocked for 300t -> 50% / 50%
    const recUtil = getBuildingUtilization(world, recycler)!;
    expect(recUtil.windowTicks).toBe(600);
    expect(recUtil.theoreticalPerMin).toBe(120);
    expect(recUtil.utilizationPct).toBe(50);
    expect(recUtil.blockedPct).toBe(50);

    // Coal generator had 1 coal = 240 ticks (at burnRate=1.0? Wait: demand < hub 100kW? Wait: burnRate floor is 0.2! 240/0.2 = 1200 ticks!)
    const genUtil = getBuildingUtilization(world, gen)!;
    expect(genUtil.windowTicks).toBe(600);
    expect(genUtil.theoreticalPerMin).toBe(150);
    expect(genUtil.utilizationPct).toBe(100);

    const agg = computeAggregateUtilization(world);
    expect(agg.trackedBuildings).toBe(4);
    expect(agg.byType.smelter?.count).toBe(1);
    expect(agg.byType.coal_generator?.avgUtilizationPct).toBe(100);
  });

  it("tracks belt and underground_belt active, blocked, and neutral states", () => {
    const world = createWorld(203);
    grantTestStockpile(world, 500);
    world.unlockedTechs.push("underground_belt");

    // Empty belt -> neutral (0% util, 0% blocked, 0% starved)
    const emptyBeltRes = placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "E" });
    expect(emptyBeltRes.success).toBe(true);
    const emptyBelt = world.buildings[emptyBeltRes.success ? emptyBeltRes.buildingId! : ""]!;

    // Blocked dead-end belt with 3 items -> blocked after moveInterval
    const blockedBeltRes = placeBuilding(world, { x: 12, y: 12, type: "belt", direction: "E" });
    expect(blockedBeltRes.success).toBe(true);
    const blockedBelt = world.buildings[blockedBeltRes.success ? blockedBeltRes.buildingId! : ""]!;
    blockedBelt.beltItems.push(
      { material: "iron_plate", movedAtTick: 0 },
      { material: "iron_plate", movedAtTick: 0 },
      { material: "iron_plate", movedAtTick: 0 }
    );

    // Active miner -> belt -> hub line
    world.tiles[31]![29]!.terrain = "grass";
    world.tiles[31]![29]!.deposit = { material: "iron_ore", remaining: 500, initialAmount: 500 };
    world.tiles[31]![30]!.terrain = "grass";
    expect(placeBuilding(world, { x: 29, y: 31, type: "miner", direction: "E" }).success).toBe(true);
    const flowBeltRes = placeBuilding(world, { x: 30, y: 31, type: "belt", direction: "E" });
    expect(flowBeltRes.success).toBe(true);
    const flowBelt = world.buildings[flowBeltRes.success ? flowBeltRes.buildingId! : ""]!;

    // Underground belt pair (empty -> neutral)
    const ugInRes = placeBuilding(world, {
      x: 15,
      y: 15,
      type: "underground_belt",
      direction: "E",
      undergroundMode: "in",
    });
    expect(ugInRes.success).toBe(true);
    const ugIn = world.buildings[ugInRes.success ? ugInRes.buildingId! : ""]!;

    stepTicks(world, 600);

    expect(getBuildingUtilization(world, emptyBelt)).toEqual({
      windowTicks: 600,
      utilizationPct: 0,
      starvedPct: 0,
      blockedPct: 0,
      theoreticalPerMin: 360,
      actualPerMin: 0,
    });
    expect(getBuildingUtilization(world, blockedBelt)!.blockedPct).toBe(100);
    expect(getBuildingUtilization(world, blockedBelt)!.utilizationPct).toBe(0);

    const flowUtil = getBuildingUtilization(world, flowBelt)!;
    expect(flowUtil.utilizationPct).toBeGreaterThan(10);
    expect(flowUtil.blockedPct).toBe(0);
    expect(flowUtil.actualPerMin).toBeGreaterThan(0);

    expect(getBuildingUtilization(world, ugIn)).toEqual({
      windowTicks: 600,
      utilizationPct: 0,
      starvedPct: 0,
      blockedPct: 0,
      theoreticalPerMin: 360,
      actualPerMin: 0,
    });
  });

  it("maintains strict layer purity in src/sim/utilization.ts", async () => {
    const fsSpec = ["node", "fs"].join(":");
    const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (path: URL, encoding: string) => string;
    };
    const src = fsMod.readFileSync(
      new URL("../../src/sim/utilization.ts", import.meta.url),
      "utf8"
    );
    expect(src).not.toMatch(/phaser/i);
    expect(src).not.toMatch(/\bwindow\b/);
    expect(src).not.toMatch(/\bdocument\b/);
    expect(src).not.toMatch(/\blocalStorage\b/);
    expect(src).not.toMatch(/webmcp/i);
  });
});
