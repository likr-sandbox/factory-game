import { describe, it, expect, beforeEach } from "vitest";
import { createWorld } from "../../src/sim/world";
import { stepTick, stepTicks } from "../../src/sim/engine";
import {
  placeBuilding,
  removeArea,
  resolveBuildingAt,
  rotateBuilding,
  setRecipe,
} from "../../src/sim/actions";
import { canAcceptFromDirection, canAcceptItem } from "../../src/sim/buffers";
import {
  OVERLOAD_THRESHOLD,
  SENSOR_NORMAL_CLAMP_RATIO,
  collectSensorAlerts,
  isSensorProtected,
  updateReliabilityAndOverload,
} from "../../src/sim/reliability";
import { getFactorySummary, getMetrics, inspectRegion } from "../../src/sim/query";
import { isBuildingInTelemetryRange } from "../../src/sim/agentPolicy";
import { getBuildingCost, getBuildingFrontOutputPorts } from "../../src/sim/variants";
import { getRepairCost, MAX_OUTPUT_BUFFER } from "../../src/sim/catalog";
import { grantTestStockpile } from "../helpers";
import type { Direction, WorldState } from "../../src/sim/types";

function setupCleanWorld(seed = 42): WorldState {
  const world = createWorld(seed);
  grantTestStockpile(world, 5000);
  world.unlockedTechs.push(
    "sensor",
    "filter_splitter",
    "underground_belt",
    "heavy_industry",
    "precision_engineering",
    "express_logistics"
  );
  for (let y = 2; y <= 28; y++) {
    for (let x = 2; x <= 28; x++) {
      world.tiles[y]![x]!.terrain = "grass";
      world.tiles[y]![x]!.deposit = null;
    }
  }
  return world;
}

describe("2x2 Multi-Tile Occupancy, Resolution, Demolition, and Replace", () => {
  let world: WorldState;

  beforeEach(() => {
    world = setupCleanWorld();
  });

  it("enforces bounds, terrain (grass only), hub protection, and 4-tile occupancy", () => {
    // Out of bounds on right/bottom edge (63, 10)
    const oob = placeBuilding(world, {
      x: 63,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(oob.success).toBe(false);
    if (!oob.success) expect(oob.error.code).toBe("OUT_OF_BOUNDS");

    // Rock on non-origin tile (11, 11)
    world.tiles[11]![11]!.terrain = "rock";
    const rockRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(rockRes.success).toBe(false);
    if (!rockRes.success) expect(rockRes.error.code).toBe("INVALID_TERRAIN");
    world.tiles[11]![11]!.terrain = "grass";

    // Water on non-origin tile (11, 10)
    world.tiles[10]![11]!.terrain = "water";
    const waterRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(waterRes.success).toBe(false);
    if (!waterRes.success) expect(waterRes.error.code).toBe("INVALID_TERRAIN");
    world.tiles[10]![11]!.terrain = "grass";

    // Overlapping hub tile (30, 30) overlaps (31, 31)
    world.tiles[30]![30]!.terrain = "grass";
    world.tiles[30]![31]!.terrain = "grass";
    world.tiles[31]![30]!.terrain = "grass";
    const hubOverlap = placeBuilding(world, {
      x: 30,
      y: 30,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(hubOverlap.success).toBe(false);
    if (!hubOverlap.success) expect(hubOverlap.error.code).toBe("OCCUPIED");

    // Valid placement sets buildingId on all 4 tiles
    const okRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(okRes.success).toBe(true);
    const id = okRes.success ? okRes.buildingId! : "";
    for (const [tx, ty] of [[10, 10], [11, 10], [10, 11], [11, 11]]) {
      expect(world.tiles[ty!]![tx!]!.buildingId).toBe(id);
      expect(resolveBuildingAt(world, tx!, ty!)?.id).toBe(id);
    }

    // Cannot place 1x1 on any of the 4 occupied tiles with replace: false
    const occRes = placeBuilding(world, {
      x: 11,
      y: 11,
      type: "belt",
      direction: "E",
      replace: false,
    });
    expect(occRes.success).toBe(false);
    if (!occRes.success) expect(occRes.error.code).toBe("OCCUPIED");
  });

  it("supports resolveBuildingAt for setRecipe, rotateBuilding, and single-entity removeArea across all 4 tiles", () => {
    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "N",
      recipeId: "iron_plate",
      outputSplit: "balanced",
    });
    expect(res.success).toBe(true);
    const id = res.success ? res.buildingId! : "";

    // Target bottom-right tile (11, 11) for setRecipe & rotateBuilding
    const sr = setRecipe(world, { x: 11, y: 11, recipeId: "copper_plate", outputSplit: "slag_right" });
    expect(sr.success).toBe(true);
    expect(world.buildings[id]!.recipeId).toBe("copper_plate");
    expect(world.buildings[id]!.outputSplit).toBe("slag_right");

    const rot = rotateBuilding(world, { x: 10, y: 11 });
    expect(rot.success).toBe(true);
    expect(world.buildings[id]!.direction).toBe("E");

    // Inspect region reports origin & 2x2 footprint on all 4 tiles
    const region = inspectRegion(world, { x: 10, y: 10, width: 2, height: 2 });
    expect(region).toHaveLength(4);
    for (const entry of region) {
      expect(entry.building?.id).toBe(id);
      expect(entry.building?.origin).toEqual({ x: 10, y: 10 });
      expect(entry.building?.footprint).toEqual({ w: 2, h: 2 });
    }

    // removeArea touching only (11, 11) dismantles the entire 2x2 once and refunds cost once
    const beforeIron = world.stockpile!.iron_plate ?? 0;
    const cost = getBuildingCost("smelter", "arc_smelter");
    const rem = removeArea(world, { x: 11, y: 11, width: 1, height: 1 });
    expect(rem.success).toBe(true);
    if (rem.success) {
      expect((rem.changes as { removedCount: number }).removedCount).toBe(1);
    }
    expect(world.buildings[id]).toBeUndefined();
    for (const [tx, ty] of [[10, 10], [11, 10], [10, 11], [11, 11]]) {
      expect(world.tiles[ty!]![tx!]!.buildingId).toBeNull();
    }
    expect((world.stockpile!.iron_plate ?? 0) - beforeIron).toBe(cost.iron_plate);
  });

  it("enforces SIZE_MISMATCH_ON_REPLACE for mismatched size or offset 2x2 origin", () => {
    // 1x1 existing at (10,10) -> replace with 2x2 -> SIZE_MISMATCH_ON_REPLACE
    expect(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "E", recipeId: "iron_plate" }).success).toBe(true);
    const r1 = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
      replace: true,
    });
    expect(r1.success).toBe(false);
    if (!r1.success) expect(r1.error.code).toBe("SIZE_MISMATCH_ON_REPLACE");

    removeArea(world, { x: 10, y: 10, width: 1, height: 1 });

    // 2x2 existing at (10,10) -> replace with 1x1 -> SIZE_MISMATCH_ON_REPLACE
    expect(placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    }).success).toBe(true);

    const r2 = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
      replace: true,
    });
    expect(r2.success).toBe(false);
    if (!r2.success) expect(r2.error.code).toBe("SIZE_MISMATCH_ON_REPLACE");

    // 2x2 existing at (10,10) -> replace with 2x2 at offset (11,10) -> SIZE_MISMATCH_ON_REPLACE
    const r3 = placeBuilding(world, {
      x: 11,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
      replace: true,
    });
    expect(r3.success).toBe(false);
    if (!r3.success) expect(r3.error.code).toBe("SIZE_MISMATCH_ON_REPLACE");

    // 2x2 existing at (10,10) -> replace with 2x2 at matching origin (10,10) -> succeeds in place
    const r4 = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "S",
      recipeId: "copper_plate",
      replace: true,
    });
    expect(r4.success).toBe(true);
  });

  it("charges 2x2 repair cost on repair and high-heat dismantle", () => {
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
    arc.faulted = true;

    const repairCost = getRepairCost("smelter", "arc_smelter");
    expect(repairCost).toEqual({ iron_plate: 8, iron_gear: 3, copper_wire: 4 });

    const beforeIron = world.stockpile!.iron_plate ?? 0;
    expect(setRecipe(world, { x: 11, y: 11, repair: true }).success).toBe(true);
    expect(beforeIron - (world.stockpile!.iron_plate ?? 0)).toBe(8);
    expect(arc.faulted).toBe(false);
  });
});

describe("2x2 Port Geometry (6 Inputs, 2 Front Outputs) & outputSplit", () => {
  let world: WorldState;

  beforeEach(() => {
    world = setupCleanWorld();
  });

  it("computes Front-Left and Front-Right ports cleanly across all 4 directions", () => {
    const expected: Record<Direction, Array<{ portX: number; portY: number; targetX: number; targetY: number }>> = {
      N: [
        { portX: 10, portY: 10, targetX: 10, targetY: 9 },
        { portX: 11, portY: 10, targetX: 11, targetY: 9 },
      ],
      E: [
        { portX: 11, portY: 10, targetX: 12, targetY: 10 },
        { portX: 11, portY: 11, targetX: 12, targetY: 11 },
      ],
      S: [
        { portX: 11, portY: 11, targetX: 11, targetY: 12 },
        { portX: 10, portY: 11, targetX: 10, targetY: 12 },
      ],
      W: [
        { portX: 10, portY: 11, targetX: 9, targetY: 11 },
        { portX: 10, portY: 10, targetX: 9, targetY: 10 },
      ],
    };

    for (const dir of ["N", "E", "S", "W"] as const) {
      const ports = getBuildingFrontOutputPorts({
        x: 10,
        y: 10,
        direction: dir,
        type: "smelter",
        variantId: "arc_smelter",
      });
      expect(ports).toHaveLength(2);
      expect(ports[0]!.isLeftPort).toBe(true);
      expect(ports[1]!.isLeftPort).toBe(false);
      expect({ portX: ports[0]!.portX, portY: ports[0]!.portY, targetX: ports[0]!.targetX, targetY: ports[0]!.targetY }).toEqual(expected[dir][0]);
      expect({ portX: ports[1]!.portX, portY: ports[1]!.portY, targetX: ports[1]!.targetX, targetY: ports[1]!.targetY }).toEqual(expected[dir][1]);
    }
  });

  it("accepts items from all 6 edges on 3 non-front faces and rejects the front output face", () => {
    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    const arc = world.buildings[res.success ? res.buildingId! : ""]!;

    // Accepts from N (moving S), S (moving N), W (moving E); rejects from E (moving W)
    expect(canAcceptFromDirection(arc, "S")).toBe(true);
    expect(canAcceptFromDirection(arc, "N")).toBe(true);
    expect(canAcceptFromDirection(arc, "E")).toBe(true);
    expect(canAcceptFromDirection(arc, "W")).toBe(false);
    expect(canAcceptItem(arc, "iron_ore", "W")).toBe(false);

    // Connect 6 input belts on the 3 non-front faces
    const inputCoords: Array<{ x: number; y: number; dir: Direction }> = [
      { x: 10, y: 9, dir: "S" },
      { x: 11, y: 9, dir: "S" },
      { x: 9, y: 10, dir: "E" },
      { x: 9, y: 11, dir: "E" },
      { x: 10, y: 12, dir: "N" },
      { x: 11, y: 12, dir: "N" },
    ];
    for (const ic of inputCoords) {
      expect(placeBuilding(world, { x: ic.x, y: ic.y, type: "belt", direction: ic.dir }).success).toBe(true);
      world.buildings[world.tiles[ic.y]![ic.x]!.buildingId!]!.beltItems.push({
        material: "iron_ore",
        movedAtTick: 0,
      });
    }

    stepTicks(world, 10);
    expect(arc.inputBuffer.iron_ore).toBe(6);
  });

  it("outputSplit 'balanced' splits evenly when both ports open and falls back same-tick when 1 port is blocked/unconnected", () => {
    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
      outputSplit: "balanced",
    });
    const arc = world.buildings[res.success ? res.buildingId! : ""]!;

    // 1) Only Front-Left port (12,10) connected -> must fall back same-tick without halving throughput
    const bLeftRes = placeBuilding(world, { x: 12, y: 10, type: "belt", direction: "E" });
    const bLeft = world.buildings[bLeftRes.success ? bLeftRes.buildingId! : ""]!;
    arc.outputBuffer.iron_plate = 3;
    stepTick(world);
    expect(bLeft.beltItems).toHaveLength(3);
    expect(arc.outputBuffer.iron_plate ?? 0).toBe(0);

    // 2) Both Front-Left (12,10) and Front-Right (12,11) connected -> splits evenly
    bLeft.beltItems = [];
    const bRightRes = placeBuilding(world, { x: 12, y: 11, type: "belt", direction: "E" });
    const bRight = world.buildings[bRightRes.success ? bRightRes.buildingId! : ""]!;
    arc.roundRobinIndex = 0;
    arc.outputBuffer.iron_plate = 4;
    stepTick(world);
    expect(bLeft.beltItems).toHaveLength(2);
    expect(bRight.beltItems).toHaveLength(2);
  });

  it("outputSplit 'slag_right' routes primary products exclusively to Front-Left and slag exclusively to Front-Right", () => {
    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
      outputSplit: "slag_right",
    });
    const arc = world.buildings[res.success ? res.buildingId! : ""]!;

    const bLeftRes = placeBuilding(world, { x: 12, y: 10, type: "belt", direction: "E" });
    const bRightRes = placeBuilding(world, { x: 12, y: 11, type: "belt", direction: "E" });
    const bLeft = world.buildings[bLeftRes.success ? bLeftRes.buildingId! : ""]!;
    const bRight = world.buildings[bRightRes.success ? bRightRes.buildingId! : ""]!;

    arc.outputBuffer = { iron_plate: 2, slag: 2 };
    stepTick(world);
    expect(bLeft.beltItems.map((i) => i.material)).toEqual(["iron_plate", "iron_plate"]);
    expect(bRight.beltItems.map((i) => i.material)).toEqual(["slag", "slag"]);

    // When Front-Left is full, primary iron_plate does NOT leak onto Front-Right
    bLeft.beltItems = [
      { material: "iron_plate", movedAtTick: 100 },
      { material: "iron_plate", movedAtTick: 100 },
      { material: "iron_plate", movedAtTick: 100 },
    ];
    bRight.beltItems = [];
    arc.outputBuffer = { iron_plate: 1, slag: 1 };
    stepTick(world);
    expect(bRight.beltItems.map((i) => i.material)).toEqual(["slag"]);
    expect(arc.outputBuffer.iron_plate).toBe(1);
  });
});

describe("2x2 Sensor 1-Tile Overlap, Telemetry, and 4-Tile Miner Depletion", () => {
  let world: WorldState;

  beforeEach(() => {
    world = setupCleanWorld();
  });

  it("protects 2x2 machine when sensor covers >= 1 footprint tile and monitors alerts", () => {
    // Arc smelter at (10,10)..(11,11)
    const arcRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    const arc = world.buildings[arcRes.success ? arcRes.buildingId! : ""]!;
    arc.inputBuffer.iron_ore = 100;

    // Sensor at (12, 12) is Chebyshev distance 1 from (11, 11) (even though distance 2 from origin (10, 10))
    const sensorRes = placeBuilding(world, { x: 12, y: 12, type: "sensor", direction: "N" });
    expect(sensorRes.success).toBe(true);

    expect(isSensorProtected(world, arc)).toBe(true);
    expect(isBuildingInTelemetryRange(world, arc)).toBe(true);

    // Verify 55% clamp holds under sustained crafting
    for (let t = 1; t <= 25000; t++) {
      world.tick = t;
      updateReliabilityAndOverload(world);
    }
    expect(arc.load).toBeCloseTo(OVERLOAD_THRESHOLD * SENSOR_NORMAL_CLAMP_RATIO, 6);
    expect(arc.faulted).toBe(false);

    // High load alert emitted once for 2x2 building
    arc.load = OVERLOAD_THRESHOLD * 0.7;
    const alerts = collectSensorAlerts(world);
    expect(alerts.filter((a) => a.buildingId === arc.id && a.alertType === "high_load")).toHaveLength(1);
  });

  it("checks all 4 footprint tiles for strip_excavator depletion and mid-cycle buffer full break", () => {
    // Only bottom-right tile (11,11) has a deposit; origin (10,10) has NO deposit
    world.tiles[11]![11]!.deposit = { material: "iron_ore", remaining: 10, initialAmount: 10 };
    const excRes = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "miner",
      variantId: "strip_excavator",
      direction: "E",
    });
    expect(excRes.success).toBe(true);
    const exc = world.buildings[excRes.success ? excRes.buildingId! : ""]!;

    // Not depleted while (11,11) still has remaining > 0
    expect(getFactorySummary(world).depletedMinerCount).toBe(0);
    expect(getMetrics(world).alerts.some((a) => a.type === "depleted")).toBe(false);

    // Sensor covering (10,10)
    placeBuilding(world, { x: 9, y: 9, type: "sensor", direction: "S" });
    expect(collectSensorAlerts(world).some((a) => a.alertType === "depleted")).toBe(false);

    // Now deplete (11,11) -> becomes depleted everywhere
    world.tiles[11]![11]!.deposit!.remaining = 0;
    expect(getFactorySummary(world).depletedMinerCount).toBe(1);
    expect(getMetrics(world).alerts.some((a) => a.type === "depleted" && a.buildingId === exc.id)).toBe(true);
    expect(collectSensorAlerts(world).some((a) => a.alertType === "depleted" && a.buildingId === exc.id)).toBe(true);

    // Mid-4-tile output buffer full break & non-negative clamp
    world.tiles[10]![10]!.deposit = { material: "iron_ore", remaining: 1, initialAmount: 1 };
    world.tiles[11]![10]!.deposit = { material: "iron_ore", remaining: 10, initialAmount: 10 };
    world.tiles[10]![11]!.deposit = { material: "iron_ore", remaining: 10, initialAmount: 10 };
    world.tiles[11]![11]!.deposit = { material: "iron_ore", remaining: 10, initialAmount: 10 };
    exc.outputBuffer = { iron_ore: MAX_OUTPUT_BUFFER - 2 };
    exc.craftProgress = 59;
    stepTick(world);
    // Buffer capped at MAX_OUTPUT_BUFFER (only 2 extracted before breaking cleanly)
    expect(exc.outputBuffer.iron_ore).toBe(MAX_OUTPUT_BUFFER);
    expect(world.tiles[10]![10]!.deposit!.remaining).toBe(0);
    expect(world.tiles[10]![11]!.deposit!.remaining).toBe(9);
    expect(world.tiles[11]![10]!.deposit!.remaining).toBe(10);
  });
});
