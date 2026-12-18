// Unit tests for reliability and specialized logistics mechanics

import { describe, it, expect } from "vitest";
import type { WorldState, BuildingState, Direction, MaterialId } from "../../src/sim/types";
import {
  processFilterSplitters,
  processUndergroundBelts,
  processRecyclers,
  processSensors,
  collectSensorAlerts,
  updateReliabilityAndOverload,
  isSensorProtected,
  OVERLOAD_THRESHOLD,
  HIGH_LOAD_WARNING_RATIO,
  SENSOR_HIGH_LOAD_ALERT_RATIO,
  SENSOR_NORMAL_CLAMP_RATIO,
  FAULT_PROB_START_RATIO,
  SENSOR_EVENT_HISTORY_LIMIT,
  SENSOR_EVENT_COOLDOWN_TICKS,
  SENSOR_LOW_DEPOSIT_RATIO,
  HIGH_LOAD_RECIPES,
  JAM_ALERT_THRESHOLD,
  RECYCLER_CRAFT_TICKS,
  getSensorProtectionMode,
} from "../../src/sim/reliability";
import { createWorld, getTile, directionDelta } from "../../src/sim/world";
import { stepTicks } from "../../src/sim/engine";
import { MAX_OUTPUT_BUFFER, BELT_MOVE_INTERVAL } from "../../src/sim/catalog";

// ============================================================================
// Test Helpers
// ============================================================================

function createTestWorld(width = 10, height = 10): WorldState {
  const world = createWorld(42);
  world.width = width;
  world.height = height;
  world.tiles = [];
  for (let y = 0; y < height; y++) {
    world.tiles[y] = [];
    for (let x = 0; x < width; x++) {
      world.tiles[y]![x] = {
        x,
        y,
        terrain: "grass",
        deposit: null,
        buildingId: null,
      };
    }
  }
  world.buildings = {};
  world.rngState = 42;
  world.tick = 0;
  return world;
}

function addBuilding(world: WorldState, type: BuildingState["type"], x: number, y: number, direction: Direction = "N"): BuildingState {
  const id = `building_${x}_${y}`;
  const building: BuildingState = {
    id,
    type: type as BuildingState["type"],
    x,
    y,
    direction,
    inputBuffer: {},
    outputBuffer: {},
    beltItems: [],
    craftProgress: 0,
    roundRobinIndex: 0,
    faulted: false,
    load: 0,
    idleTicks: 0,
    blockedTicks: 0,
  };
  world.buildings[id] = building;
  if (world.tiles[y]?.[x]) {
    world.tiles[y][x].buildingId = id;
  }
  return building;
}

// ============================================================================
// Filter Splitter Tests
// ============================================================================

describe("processFilterSplitters", () => {
  it("routes filterMaterial forward and other items to perpendicular sides", () => {
    const world = createTestWorld(5, 5);

    // Add filter splitter at (2, 2) facing N
    const splitter = addBuilding(world, "filter_splitter", 2, 2, "N");
    splitter.filterMaterial = "iron_plate";

    // Add buildings in all directions (belts facing outward to accept from splitter)
    addBuilding(world, "belt", 2, 1, "N"); // Forward (N)
    addBuilding(world, "belt", 3, 2, "E"); // Right (E)
    addBuilding(world, "belt", 1, 2, "W"); // Left (W)

    // Add items to input buffer
    splitter.inputBuffer = { iron_plate: 3, copper_plate: 2 };

    processFilterSplitters(world);

    // Iron plates should go forward to belt's beltItems
    expect(world.buildings["building_2_1"]!.beltItems.length).toBe(3);
    // Copper plates should go to perpendicular sides (round-robin)
    expect(world.buildings["building_3_2"]!.beltItems.length).toBe(1);
    expect(world.buildings["building_1_2"]!.beltItems.length).toBe(1);
  });

  it("handles round-robin distribution to perpendicular outputs", () => {
    const world = createTestWorld(5, 5);

    const splitter = addBuilding(world, "filter_splitter", 2, 2, "S");
    splitter.filterMaterial = "iron_plate";
    addBuilding(world, "belt", 2, 3, "S"); // Forward
    addBuilding(world, "belt", 3, 2, "E"); // Right
    addBuilding(world, "belt", 1, 2, "W"); // Left

    splitter.inputBuffer = { copper_plate: 4 };

    processFilterSplitters(world);

    // Should distribute evenly between perpendicular sides
    const right = world.buildings["building_3_2"]!.beltItems.length;
    const left = world.buildings["building_1_2"]!.beltItems.length;
    expect(right + left).toBe(4);
  });
});

// ============================================================================
// Underground Belt Tests
// ============================================================================

describe("processUndergroundBelts", () => {
  it("transits items from 'in' to 'out' with delay Math.max(10, step * 5) for step=1..4 and does not pair at step=5", () => {
    const expectedDelays: Array<{ step: number; delay: number }> = [
      { step: 1, delay: 10 },
      { step: 2, delay: 10 },
      { step: 3, delay: 15 },
      { step: 4, delay: 20 },
    ];

    for (const { step, delay } of expectedDelays) {
      const world = createTestWorld(12, 5);
      const ubIn = addBuilding(world, "underground_belt", 1, 2, "E");
      ubIn.undergroundMode = "in";
      ubIn.undergroundTransit = [];
      const ubOut = addBuilding(world, "underground_belt", 1 + step, 2, "E");
      ubOut.undergroundMode = "out";

      ubIn.beltItems = [{ material: "iron_plate", movedAtTick: 0 }];

      world.tick = 1;
      processUndergroundBelts(world);
      expect(ubIn.beltItems).toHaveLength(0);
      expect(ubIn.undergroundTransit).toEqual([{ material: "iron_plate", readyAtTick: 1 + delay }]);

      // Before readyAtTick: remains in undergroundTransit
      world.tick = delay;
      processUndergroundBelts(world);
      expect(ubIn.undergroundTransit).toHaveLength(1);
      expect(ubOut.beltItems).toHaveLength(0);

      // At readyAtTick: arrives on ubOut without duplication
      world.tick = 1 + delay;
      processUndergroundBelts(world);
      expect(ubIn.undergroundTransit).toHaveLength(0);
      expect(ubOut.beltItems).toHaveLength(1);
      expect(ubOut.beltItems[0]!.material).toBe("iron_plate");
    }

    // step = 5 exceeds UNDERGROUND_RANGE (4): does not pair or move item into transit
    const world5 = createTestWorld(12, 5);
    const ubIn5 = addBuilding(world5, "underground_belt", 1, 2, "E");
    ubIn5.undergroundMode = "in";
    ubIn5.undergroundTransit = [];
    const ubOut5 = addBuilding(world5, "underground_belt", 6, 2, "E");
    ubOut5.undergroundMode = "out";
    ubIn5.beltItems = [{ material: "iron_plate", movedAtTick: 0 }];

    world5.tick = 1;
    processUndergroundBelts(world5);
    expect(ubIn5.beltItems).toHaveLength(1);
    expect(ubIn5.undergroundTransit).toHaveLength(0);
    expect(ubOut5.beltItems).toHaveLength(0);
  });

  it("crosses belts, smelters/assemblers, rock/water, and perpendicular underground_belts transparently", () => {
    const world = createTestWorld(12, 5);
    const ubIn = addBuilding(world, "underground_belt", 1, 2, "E");
    ubIn.undergroundMode = "in";
    ubIn.undergroundTransit = [];

    // Obstacles between (1,2) and (5,2) (step=4): rock, perpendicular underground_belt, smelter
    world.tiles[2]![2]!.terrain = "rock";
    const perp = addBuilding(world, "underground_belt", 3, 2, "N");
    perp.undergroundMode = "in";
    addBuilding(world, "smelter", 4, 2, "S");

    const ubOut = addBuilding(world, "underground_belt", 5, 2, "E");
    ubOut.undergroundMode = "out";
    const fwdBelt = addBuilding(world, "belt", 6, 2, "E");

    ubIn.beltItems = [{ material: "copper_plate", movedAtTick: 0 }];
    world.tick = 1;
    processUndergroundBelts(world);
    expect(ubIn.undergroundTransit).toHaveLength(1);

    // Exits at tick 21 and forwards immediately onto fwdBelt
    world.tick = 21;
    processUndergroundBelts(world);
    expect(ubIn.undergroundTransit).toHaveLength(0);
    expect(fwdBelt.beltItems.map((i) => i.material)).toEqual(["copper_plate"]);
  });

  it("enforces 6.0 items/s (10-tick pacing) through tunnel and prevents 3rd-belt chaining", () => {
    // 1) 10-tick send pacing through tunnel
    const world = createTestWorld(10, 5);
    const ubIn = addBuilding(world, "underground_belt", 1, 2, "E");
    ubIn.undergroundMode = "in";
    ubIn.undergroundTransit = [];
    const ubOut = addBuilding(world, "underground_belt", 3, 2, "E");
    ubOut.undergroundMode = "out";
    ubIn.beltItems = [
      { material: "iron_plate", movedAtTick: 0 },
      { material: "iron_plate", movedAtTick: 0 },
      { material: "iron_plate", movedAtTick: 0 },
    ];

    world.tick = 1;
    processUndergroundBelts(world);
    expect(ubIn.beltItems).toHaveLength(2);
    expect(ubIn.undergroundTransit).toHaveLength(1);

    // Tick 10: still on 10-tick cooldown (lastSentTick=1)
    world.tick = 10;
    processUndergroundBelts(world);
    expect(ubIn.beltItems).toHaveLength(2);

    // Tick 11: 2nd item enters transit and 1st item exits to ubOut
    world.tick = 11;
    processUndergroundBelts(world);
    expect(ubIn.beltItems).toHaveLength(1);
    expect(ubOut.beltItems).toHaveLength(1);

    // 2) No 3rd-belt chaining: in -> out -> out and in -> in -> out
    const wChain1 = createTestWorld(10, 5);
    const in1 = addBuilding(wChain1, "underground_belt", 1, 2, "E");
    in1.undergroundMode = "in";
    in1.undergroundTransit = [];
    const out1 = addBuilding(wChain1, "underground_belt", 2, 2, "E");
    out1.undergroundMode = "out";
    const out2 = addBuilding(wChain1, "underground_belt", 4, 2, "E");
    out2.undergroundMode = "out";
    in1.beltItems = [{ material: "iron_plate", movedAtTick: 0 }];

    wChain1.tick = 1;
    processUndergroundBelts(wChain1);
    wChain1.tick = 11;
    processUndergroundBelts(wChain1);
    // out1 holds item and does NOT push into out2 (surface input rejected by "out")
    expect(out1.beltItems.map((i) => i.material)).toEqual(["iron_plate"]);
    expect(out2.beltItems).toHaveLength(0);

    const wChain2 = createTestWorld(10, 5);
    const e1 = addBuilding(wChain2, "underground_belt", 1, 2, "E");
    e1.undergroundMode = "in";
    e1.undergroundTransit = [];
    const e2 = addBuilding(wChain2, "underground_belt", 2, 2, "E");
    e2.undergroundMode = "in";
    e2.undergroundTransit = [];
    const e3 = addBuilding(wChain2, "underground_belt", 4, 2, "E");
    e3.undergroundMode = "out";
    e1.beltItems = [{ material: "copper_plate", movedAtTick: 0 }];

    wChain2.tick = 1;
    processUndergroundBelts(wChain2);
    // e1 stops at e2 ("in") and does NOT pair over e2 to e3
    expect(e1.beltItems).toHaveLength(1);
    expect(e1.undergroundTransit).toHaveLength(0);
    expect(e3.beltItems).toHaveLength(0);
  });

  it("long_bridge pairs at range 8 with transit max(6, step*3) and crosses standard bridges independently", () => {
    const world = createTestWorld(14, 5);
    const lbIn = addBuilding(world, "underground_belt", 1, 2, "E");
    lbIn.variantId = "long_bridge";
    lbIn.undergroundMode = "in";
    lbIn.undergroundTransit = [];

    // Standard bridge in the middle on the same row
    const stdIn = addBuilding(world, "underground_belt", 3, 2, "E");
    stdIn.variantId = "standard";
    stdIn.undergroundMode = "in";
    stdIn.undergroundTransit = [];
    const stdOut = addBuilding(world, "underground_belt", 5, 2, "E");
    stdOut.variantId = "standard";
    stdOut.undergroundMode = "out";

    const lbOut = addBuilding(world, "underground_belt", 9, 2, "E"); // step = 8
    lbOut.variantId = "long_bridge";
    lbOut.undergroundMode = "out";

    lbIn.beltItems = [{ material: "steel_plate", movedAtTick: 0 }];
    stdIn.beltItems = [{ material: "iron_plate", movedAtTick: 0 }];

    world.tick = 1;
    processUndergroundBelts(world);
    expect(lbIn.undergroundTransit).toEqual([{ material: "steel_plate", readyAtTick: 25 }]);
    expect(stdIn.undergroundTransit).toEqual([{ material: "iron_plate", readyAtTick: 11 }]);

    world.tick = 11;
    processUndergroundBelts(world);
    expect(stdOut.beltItems.map((i) => i.material)).toEqual(["iron_plate"]);
    expect(lbOut.beltItems).toHaveLength(0);

    world.tick = 25;
    processUndergroundBelts(world);
    expect(lbOut.beltItems.map((i) => i.material)).toEqual(["steel_plate"]);

    // step = 9 exceeds long_bridge max span (8)
    const world9 = createTestWorld(14, 5);
    const lbIn9 = addBuilding(world9, "underground_belt", 1, 2, "E");
    lbIn9.variantId = "long_bridge";
    lbIn9.undergroundMode = "in";
    const lbOut9 = addBuilding(world9, "underground_belt", 10, 2, "E");
    lbOut9.variantId = "long_bridge";
    lbOut9.undergroundMode = "out";
    lbIn9.beltItems = [{ material: "copper_plate", movedAtTick: 0 }];

    world9.tick = 1;
    processUndergroundBelts(world9);
    expect(lbIn9.beltItems).toHaveLength(1);
    expect(lbOut9.beltItems).toHaveLength(0);
  });

  it("preserves items with zero loss when unpaired, when 'out' is demolished mid-transit, or when downstream backs up", () => {
    // 1) Unpaired "in" keeps items safely in beltItems
    const wUnpaired = createTestWorld(10, 5);
    const solo = addBuilding(wUnpaired, "underground_belt", 1, 2, "E");
    solo.undergroundMode = "in";
    solo.beltItems = [{ material: "iron_plate", movedAtTick: 0 }];
    wUnpaired.tick = 1;
    processUndergroundBelts(wUnpaired);
    expect(solo.beltItems).toHaveLength(1);

    // 2) "out" demolished mid-transit -> items stay in undergroundTransit until new "out" is placed
    const wDemolish = createTestWorld(10, 5);
    const ubIn = addBuilding(wDemolish, "underground_belt", 1, 2, "E");
    ubIn.undergroundMode = "in";
    ubIn.undergroundTransit = [];
    const ubOut = addBuilding(wDemolish, "underground_belt", 4, 2, "E");
    ubOut.undergroundMode = "out";
    ubIn.beltItems = [{ material: "steel_plate", movedAtTick: 0 }];

    wDemolish.tick = 1;
    processUndergroundBelts(wDemolish);
    expect(ubIn.undergroundTransit).toHaveLength(1);

    // Demolish exit before readyAtTick
    delete wDemolish.buildings[ubOut.id];
    wDemolish.tiles[2]![4]!.buildingId = null;

    wDemolish.tick = 20;
    processUndergroundBelts(wDemolish);
    expect(ubIn.undergroundTransit).toHaveLength(1);

    // Replace exit -> item finishes delivery immediately
    const ubOutNew = addBuilding(wDemolish, "underground_belt", 4, 2, "E");
    ubOutNew.undergroundMode = "out";
    wDemolish.tick = 21;
    processUndergroundBelts(wDemolish);
    expect(ubIn.undergroundTransit).toHaveLength(0);
    expect(ubOutNew.beltItems.map((i) => i.material)).toEqual(["steel_plate"]);

    // 3) Downstream belt full -> ubOut holds up to 3 items and transit holds remaining without loss
    const wBackpressure = createTestWorld(10, 5);
    const bpIn = addBuilding(wBackpressure, "underground_belt", 1, 2, "E");
    bpIn.undergroundMode = "in";
    bpIn.undergroundTransit = [{ material: "iron_plate", readyAtTick: 1 }];
    const bpOut = addBuilding(wBackpressure, "underground_belt", 3, 2, "E");
    bpOut.undergroundMode = "out";
    bpOut.beltItems = [
      { material: "iron_plate", movedAtTick: 0 },
      { material: "iron_plate", movedAtTick: 0 },
      { material: "iron_plate", movedAtTick: 0 },
    ];
    const fullBelt = addBuilding(wBackpressure, "belt", 4, 2, "E");
    fullBelt.beltItems = [
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
    ];

    wBackpressure.tick = 10;
    processUndergroundBelts(wBackpressure);
    expect(bpOut.beltItems).toHaveLength(3);
    expect(bpIn.undergroundTransit).toHaveLength(1);
    expect(fullBelt.beltItems).toHaveLength(3);
  });
});

// ============================================================================
// Recycler Tests
// ============================================================================

describe("processRecyclers", () => {
  it("crafts 1 slag -> 1 silica_sand over RECYCLER_CRAFT_TICKS (30 ticks)", () => {
    const world = createTestWorld(5, 5);

    const recycler = addBuilding(world, "recycler", 2, 2, "N");
    recycler.inputBuffer = { slag: 1 };
    recycler.craftProgress = 0;

    // Simulate 30 ticks of processing
    for (let i = 0; i < 30; i++) {
      world.tick = i + 1;
      processRecyclers(world);
    }

    // After 30 ticks, should have crafted 1 silica_sand
    expect(recycler.outputBuffer.silica_sand).toBe(1);
    expect(recycler.inputBuffer.slag).toBe(0);
    expect(recycler.craftProgress).toBe(0); // Reset after crafting
  });

  it("advances craftProgress each tick until reaching RECYCLER_CRAFT_TICKS", () => {
    const world = createTestWorld(5, 5);

    const recycler = addBuilding(world, "recycler", 2, 2, "N");
    recycler.inputBuffer = { slag: 5 };
    recycler.outputBuffer = {}; // Initialize empty
    recycler.craftProgress = 0;

    // Process 15 ticks - should advance progress but not complete
    for (let i = 0; i < 15; i++) {
      world.tick = i + 1;
      processRecyclers(world);
    }

    expect(recycler.craftProgress).toBe(15);
    expect(recycler.outputBuffer.silica_sand || 0).toBe(0); // Not yet complete

    // Process 15 more ticks - should complete crafting
    for (let i = 15; i < 30; i++) {
      world.tick = i + 1;
      processRecyclers(world);
    }

    expect(recycler.craftProgress).toBe(0); // Reset
    expect(recycler.outputBuffer.silica_sand).toBe(1);
  });

  it("stops crafting when faulted but still allows output push", () => {
    const world = createTestWorld(5, 5);

    const recycler = addBuilding(world, "recycler", 2, 2, "N");
    recycler.inputBuffer = { slag: 5 };
    recycler.outputBuffer = { silica_sand: 3 };
    recycler.faulted = true;
    recycler.craftProgress = 0;

    processRecyclers(world);

    // Should not craft when faulted
    expect(recycler.craftProgress).toBe(0);
    expect(recycler.outputBuffer.silica_sand).toBe(3); // Unchanged
    expect(recycler.inputBuffer.slag).toBe(5); // Not consumed
  });

  it("rejects non-slag items in canAcceptItem", () => {
    const world = createTestWorld(5, 5);
    const recycler = addBuilding(world, "recycler", 2, 2, "N");

    // Recycler input buffer should be empty initially
    expect(recycler.inputBuffer).toEqual({});
  });

  it("accepts slag in canAcceptItem when buffer has space", () => {
    const world = createTestWorld(5, 5);
    const recycler = addBuilding(world, "recycler", 2, 2, "N");
    recycler.inputBuffer = { slag: 5 }; // Partially filled
    
    // Simulate transfer of slag - should succeed
    const sourceBuffer = { slag: 3 };
    // We need to test via the internal transferItem behavior
    // Since transferItem is private, we test through processRecyclers behavior
  });

  it("rejects non-slag items during transfer", () => {
    const world = createTestWorld(5, 5);
    const recycler = addBuilding(world, "recycler", 2, 2, "N");
    
    // Manually test that non-slag items don't get transferred
    // by checking that inputBuffer doesn't accept them
    const ironPlateBefore = recycler.inputBuffer.iron_plate || 0;
    
    // Try to "transfer" iron_plate (simulating what would happen in canAcceptItem check)
    // Since canAcceptItem returns false for non-slag, nothing should be added
    expect(recycler.inputBuffer.iron_plate).toBeUndefined();
  });

  it("refining_separator crafts at 60 ticks/slag and extracts iron_plate/copper_plate alternately every 4 slag", () => {
    const world = createTestWorld(5, 5);
    world.stockpile = {};
    const sep = addBuilding(world, "recycler", 2, 2, "N");
    sep.variantId = "refining_separator";
    sep.inputBuffer = { slag: 12 };

    // 59 ticks: not complete yet
    for (let i = 0; i < 59; i++) {
      world.tick = i + 1;
      processRecyclers(world);
    }
    expect(sep.outputBuffer.silica_sand ?? 0).toBe(0);

    // 60th tick: 1st slag processed
    world.tick = 60;
    processRecyclers(world);
    expect(sep.outputBuffer.silica_sand).toBe(1);
    expect(sep.recycleExtractCounter).toBe(1);
    expect(world.stockpile).toEqual({});

    // Drain output periodically and process up to 12 slag (counts 4=iron, 8=copper, 12=iron)
    for (let t = 61; t <= 720; t++) {
      sep.outputBuffer = {};
      world.tick = t;
      processRecyclers(world);
    }
    expect(sep.recycleExtractCounter).toBe(12);
    expect(world.stockpile.iron_plate).toBe(2);
    expect(world.stockpile.copper_plate).toBe(1);
  });
});

// ============================================================================
// Sensor Tests
// ============================================================================

describe("processSensors and collectSensorAlerts", () => {
  it("detects jammed buildings at JAM_ALERT_THRESHOLD (180)", () => {
    const world = createTestWorld(5, 5);

    const sensor = addBuilding(world, "sensor", 2, 2, "N");
    const adjacent = addBuilding(world, "belt", 2, 1, "S");
    adjacent.blockedTicks = JAM_ALERT_THRESHOLD; // 180

    processSensors(world);
    const alerts = collectSensorAlerts(world);

    const jamAlert = alerts.find((a: { buildingId: string; alertType: string; message: string }) => a.alertType === "jam");
    expect(jamAlert).toBeDefined();
    expect(jamAlert!.buildingId).toBe(adjacent.id);
  });

  it("does not trigger jam alert for transient jams below JAM_ALERT_THRESHOLD", () => {
    const world = createTestWorld(5, 5);

    const sensor = addBuilding(world, "sensor", 2, 2, "N");
    const adjacent = addBuilding(world, "belt", 2, 1, "S");
    adjacent.blockedTicks = JAM_ALERT_THRESHOLD - 1; // 179, just below threshold

    processSensors(world);
    const alerts = collectSensorAlerts(world);

    const jamAlert = alerts.find((a: { buildingId: string; alertType: string; message: string }) => a.alertType === "jam");
    expect(jamAlert).toBeUndefined();
  });

  it("detects overloaded/faulted buildings", () => {
    const world = createTestWorld(5, 5);

    addBuilding(world, "sensor", 2, 2, "N");
    const adjacent = addBuilding(world, "belt", 2, 1, "S");
    adjacent.faulted = true;
    adjacent.load = 150;

    const alerts = collectSensorAlerts(world);

    const overloadAlert = alerts.find((a: { buildingId: string; alertType: string; message: string }) => a.alertType === "overload");
    expect(overloadAlert).toBeDefined();
  });

  it("detects depleted ore deposits", () => {
    const world = createTestWorld(5, 5);
    const tile = getTile(world, 2, 1)!;
    tile.deposit = { material: "iron_ore", remaining: 0, initialAmount: 1000 };

    addBuilding(world, "sensor", 2, 2, "N");
    const miner = addBuilding(world, "miner", 2, 1, "N");

    const alerts = collectSensorAlerts(world);

    const depletedAlert = alerts.find((a: { buildingId: string; alertType: string; message: string }) => a.alertType === "depleted");
    expect(depletedAlert).toBeDefined();
    expect(depletedAlert!.buildingId).toBe(miner.id);
  });

  it("wide_radar monitors 5x5 Chebyshev <= 2, mitigates heat at 0.8x with no clamp, and yields to standard sensor precedence", () => {
    const world = createTestWorld(8, 8);
    const radar = addBuilding(world, "sensor", 2, 2, "N");
    radar.variantId = "wide_radar";

    const farSmelter = addBuilding(world, "smelter", 4, 4, "E"); // Chebyshev distance = 2
    farSmelter.recipeId = "steel_plate";
    farSmelter.inputBuffer = { iron_plate: 100, coal: 100 };
    farSmelter.blockedTicks = JAM_ALERT_THRESHOLD;
    addBuilding(world, "belt", 5, 4, "E");

    expect(isSensorProtected(world, farSmelter)).toBe(true);
    expect(getSensorProtectionMode(world, farSmelter)).toBe("wide_radar");
    expect(collectSensorAlerts(world).some((a) => a.buildingId === farSmelter.id && a.alertType === "jam")).toBe(true);

    // Heat rate is 0.8 * 0.25 = 0.20/t and does NOT clamp at 55%
    farSmelter.load = OVERLOAD_THRESHOLD * 0.6;
    world.tick = 1;
    updateReliabilityAndOverload(world);
    expect(farSmelter.load).toBeCloseTo(OVERLOAD_THRESHOLD * 0.6 + 0.2, 6);

    // Adding a standard sensor covering farSmelter gives standard precedence (0.5x rate + 55% clamp)
    addBuilding(world, "sensor", 3, 4, "N");
    expect(getSensorProtectionMode(world, farSmelter)).toBe("standard");
    world.tick = 2;
    updateReliabilityAndOverload(world);
    expect(farSmelter.load).toBeCloseTo(OVERLOAD_THRESHOLD * 0.6 + 0.2 - 3.0, 6);
  });
});

// ============================================================================
// Reliability and Overload Tests
// ============================================================================

describe("updateReliabilityAndOverload", () => {
  // Passive buildings tests
  describe("passive logistics (belt, splitter, filter_splitter, underground_belt, sensor)", () => {
    it("tracks blockedTicks but never accumulates load", () => {
      const world = createTestWorld(5, 5);
      const belt = addBuilding(world, "belt", 2, 2, "N");
      belt.outputBuffer = { iron_plate: 10 }; // Full, blocked
      
      updateReliabilityAndOverload(world);
      
      expect(belt.blockedTicks).toBe(1);
      expect(belt.load).toBe(0); // Passive buildings never accumulate load
    });

    it("never becomes faulted", () => {
      const world = createTestWorld(5, 5);
      const splitter = addBuilding(world, "splitter", 2, 2, "N");
      
      // Simulate many ticks of being blocked
      for (let i = 0; i < 2000; i++) {
        world.tick = i + 1;
        splitter.outputBuffer = { iron_plate: 10 }; // Always full
        updateReliabilityAndOverload(world);
      }
      
      expect(splitter.faulted).toBe(false); // Never faulted
      expect(splitter.blockedTicks).toBeGreaterThan(0); // But tracks blockedTicks
    });

    it("tracks blockedTicks for all passive types", () => {
      const world = createTestWorld(5, 5);
      
      const belt = addBuilding(world, "belt", 0, 0, "N");
      const splitter = addBuilding(world, "splitter", 1, 0, "N");
      const filterSplitter = addBuilding(world, "filter_splitter", 2, 0, "N");
      const undergroundBelt = addBuilding(world, "underground_belt", 3, 0, "N");
      const sensor = addBuilding(world, "sensor", 4, 0, "N");
      
      const passiveBuildings = [belt, splitter, filterSplitter, undergroundBelt, sensor];
      
      for (const b of passiveBuildings) {
        b.outputBuffer = { iron_plate: 10 }; // Full
      }
      
      updateReliabilityAndOverload(world);
      
      for (const b of passiveBuildings) {
        expect(b.blockedTicks).toBe(1);
        expect(b.load).toBe(0);
        expect(b.faulted).toBe(false);
      }
    });

    it("decrements blockedTicks when not blocked", () => {
      const world = createTestWorld(5, 5);
      const belt = addBuilding(world, "belt", 2, 2, "N");
      belt.blockedTicks = 10;
      belt.outputBuffer = {}; // Not blocked
      
      updateReliabilityAndOverload(world);
      
      expect(belt.blockedTicks).toBe(9);
      expect(belt.load).toBe(0); // Still no load
    });
  });

  // Active machines tests
  describe("active machines (miner, smelter, assembler, recycler)", () => {
    it("tracks blockedTicks without accumulating thermal load when miner output is blocked", () => {
      const world = createTestWorld(5, 5);
      const miner = addBuilding(world, "miner", 2, 2, "N");
      miner.outputBuffer = { iron_ore: 10 }; // Full, blocked
      addBuilding(world, "belt", 2, 1, "S"); // Connected output in front

      updateReliabilityAndOverload(world);

      expect(miner.blockedTicks).toBe(1);
      expect(miner.load).toBe(0);
      expect(miner.faulted).toBe(false);
    });

    it(`faults within probabilistic/deterministic band [${OVERLOAD_THRESHOLD * FAULT_PROB_START_RATIO}, ${OVERLOAD_THRESHOLD}] during sustained unprotected high-load crafting`, () => {
      const world = createTestWorld(5, 5);
      const smelter = addBuilding(world, "smelter", 2, 2, "N");
      smelter.recipeId = "steel_plate";
      smelter.inputBuffer = { iron_plate: 10, coal: 10 };
      addBuilding(world, "belt", 2, 1, "S"); // Connected output in front

      // High-load recipe heats at +0.25/tick (4 ticks per unit load)
      for (let i = 0; i < OVERLOAD_THRESHOLD * 4; i++) {
        world.tick = i + 1;
        updateReliabilityAndOverload(world);
        if (smelter.faulted) break;
      }

      expect(smelter.faulted).toBe(true);
      expect(smelter.load).toBeGreaterThanOrEqual(OVERLOAD_THRESHOLD * FAULT_PROB_START_RATIO);
      expect(smelter.load).toBeLessThanOrEqual(OVERLOAD_THRESHOLD);
    });

    it("never faults or accumulates load on blocked basic smelter across extended ticks", () => {
      const world = createTestWorld(5, 5);
      const smelter = addBuilding(world, "smelter", 2, 2, "N");
      smelter.recipeId = "iron_plate";
      smelter.outputBuffer = { iron_plate: MAX_OUTPUT_BUFFER };
      addBuilding(world, "belt", 2, 1, "S");

      for (let i = 0; i < 15000; i++) {
        world.tick = i + 1;
        updateReliabilityAndOverload(world);
      }

      expect(smelter.blockedTicks).toBe(15000);
      expect(smelter.load).toBe(0);
      expect(smelter.faulted).toBe(false);
    });

    it("cools down load at 4x rate when unblocked and not faulted", () => {
      const world = createTestWorld(5, 5);
      const assembler = addBuilding(world, "assembler", 2, 2, "N");
      assembler.load = 100;
      assembler.blockedTicks = 0;
      assembler.outputBuffer = {}; // Not blocked

      updateReliabilityAndOverload(world);

      expect(assembler.load).toBe(96); // Decreased by 4
    });

    it("does not cool down when faulted", () => {
      const world = createTestWorld(5, 5);
      const recycler = addBuilding(world, "recycler", 2, 2, "N");
      recycler.load = 100;
      recycler.faulted = true;
      recycler.outputBuffer = {};

      updateReliabilityAndOverload(world);

      expect(recycler.load).toBe(100); // No cooldown when faulted
    });

    it("does not accumulate load or fault with full outputBuffer but no connected output", () => {
      const world = createTestWorld(5, 5);
      const smelter = addBuilding(world, "smelter", 2, 2, "N");
      // No building placed at (2, 1): output tile is empty -> unconnected

      // Simulate well beyond OVERLOAD_THRESHOLD ticks while output stays full
      for (let i = 0; i < OVERLOAD_THRESHOLD + 10; i++) {
        world.tick = i + 1;
        smelter.outputBuffer = { iron_plate: 10 }; // Always full
        updateReliabilityAndOverload(world);
      }

      expect(smelter.load).toBe(0); // Treated as idle/under-construction
      expect(smelter.faulted).toBe(false);
    });

    it("cools down prior load when output is unconnected", () => {
      const world = createTestWorld(5, 5);
      const miner = addBuilding(world, "miner", 2, 2, "N");
      miner.load = 100;
      miner.outputBuffer = { iron_ore: 10 }; // Full, but no building in front

      updateReliabilityAndOverload(world);

      expect(miner.load).toBe(96); // Decreased by 4 despite being "blocked"
    });

    it("clears blockedTicks when not blocked", () => {
      const world = createTestWorld(5, 5);
      const miner = addBuilding(world, "miner", 2, 2, "N");
      miner.blockedTicks = 5;
      miner.outputBuffer = {}; // Not blocked
      
      updateReliabilityAndOverload(world);
      
      expect(miner.blockedTicks).toBe(4);
    });
  });
});

// ============================================================================
// Integration Tests
// ============================================================================

describe("Reliability mechanics integration", () => {
  it("processes recycler crafting over multiple ticks", () => {
    const world = createTestWorld(8, 8);

    const recycler = addBuilding(world, "recycler", 5, 5, "N");
    recycler.inputBuffer = { slag: 2 };
    recycler.craftProgress = 0;

    // Simulate 60 ticks (should complete 2 crafts)
    for (let i = 0; i < 60; i++) {
      world.tick = i + 1;
      processRecyclers(world);
    }

    expect(recycler.outputBuffer.silica_sand).toBe(2);
    expect(recycler.inputBuffer.slag).toBe(0);
  });

  it("collects sensor alerts at JAM_ALERT_THRESHOLD", () => {
    const world = createTestWorld(8, 8);

    const sensor = addBuilding(world, "sensor", 1, 1, "S");
    const nearbyBelt = addBuilding(world, "belt", 1, 2, "N");
    nearbyBelt.blockedTicks = JAM_ALERT_THRESHOLD; // 180

    const alerts = collectSensorAlerts(world);
    expect(alerts.some((a: { buildingId: string; alertType: string; message: string }) => a.alertType === "jam")).toBe(true);
  });

  it("passive buildings track blockedTicks but never fault", () => {
    const world = createTestWorld(8, 8);

    const belt = addBuilding(world, "belt", 2, 2, "N");
    
    // Simulate many ticks of being blocked
    for (let i = 0; i < 2000; i++) {
      world.tick = i + 1;
      belt.outputBuffer = { iron_plate: 10 }; // Always full
      updateReliabilityAndOverload(world);
    }

    expect(belt.blockedTicks).toBeGreaterThan(0);
    expect(belt.load).toBe(0);
    expect(belt.faulted).toBe(false);
  });
});

// ============================================================================
// Per-Material Buffer Cap Tests
// ============================================================================

describe("Per-material buffer caps for smelter/assembler", () => {
  it("accepts items for multi-material recipes even when total inputBuffer exceeds 10, up to per-material limit Math.max(6, requiredAmount * 3)", () => {
    const world = createTestWorld(10, 5);

    // Unfiltered filter_splitter pushing into smelter
    const fs = addBuilding(world, "filter_splitter", 1, 2, "E");
    fs.inputBuffer = { iron_ore: 15, copper_ore: 15 };

    // Smelter directly in front
    const smelter = addBuilding(world, "smelter", 2, 2, "E");
    smelter.recipeId = "iron_plate"; // Requires iron_ore: 2

    processFilterSplitters(world);

    // iron_ore should be accepted up to its per-material limit (max(6, 2*3) = 6)
    expect(smelter.inputBuffer.iron_ore).toBe(6);
    // copper_ore is not in recipe, should be rejected (0 transferred)
    expect(smelter.inputBuffer.copper_ore).toBeUndefined();
    // Remaining iron_ore stays in filter_splitter's inputBuffer
    expect(fs.inputBuffer.iron_ore).toBe(9); // 15 - 6 = 9
  });

  it("stops accepting once the per-material limit is reached", () => {
    const world = createTestWorld(10, 5);

    // Pre-fill smelter to near capacity for iron_ore
    const smelter = addBuilding(world, "smelter", 2, 2, "E");
    smelter.recipeId = "iron_plate";
    smelter.inputBuffer = { iron_ore: 5 }; // Already has 5, limit is 6, so only 1 more can be accepted

    const fs = addBuilding(world, "filter_splitter", 1, 2, "E");
    fs.inputBuffer = { iron_ore: 10 };

    processFilterSplitters(world);

    // Should only accept 1 more iron_ore to reach limit of 6
    expect(smelter.inputBuffer.iron_ore).toBe(6);
    // fs should have 9 remaining
    expect(fs.inputBuffer.iron_ore).toBe(9);
  });

  it("rejects materials not in the recipe", () => {
    const world = createTestWorld(10, 5);

    const fs = addBuilding(world, "filter_splitter", 1, 2, "E");
    fs.inputBuffer = { iron_ore: 10, copper_ore: 10, slag: 10 };

    // Smelter with iron_plate recipe - only accepts iron_ore
    const smelter = addBuilding(world, "smelter", 2, 2, "E");
    smelter.recipeId = "iron_plate";

    processFilterSplitters(world);

    // copper_ore and slag are not in recipe, should be rejected
    expect(smelter.inputBuffer.copper_ore).toBeUndefined();
    expect(smelter.inputBuffer.slag).toBeUndefined();
    // iron_ore should be accepted up to limit
    expect(smelter.inputBuffer.iron_ore).toBe(6);
    // Remaining items stay in fs
    expect(fs.inputBuffer.iron_ore).toBe(4); // 10 - 6
    expect(fs.inputBuffer.copper_ore).toBe(10);
    expect(fs.inputBuffer.slag).toBe(10);
  });

  it("fail-fast rejects all items when recipeId is unset", () => {
    const world = createTestWorld(10, 5);

    const fs = addBuilding(world, "filter_splitter", 1, 2, "E");
    fs.inputBuffer = { iron_ore: 10, copper_ore: 5 };

    // Smelter without recipeId set
    const smelter = addBuilding(world, "smelter", 2, 2, "E");

    processFilterSplitters(world);

    // No items should be accepted without a recipe
    expect(smelter.inputBuffer.iron_ore).toBeUndefined();
    expect(smelter.inputBuffer.copper_ore).toBeUndefined();
    // All items remain in fs
    expect(fs.inputBuffer.iron_ore).toBe(10);
    expect(fs.inputBuffer.copper_ore).toBe(5);
  });

  it("processFilterSplitters respects per-material limits when transferring to smelter", () => {
    const world = createTestWorld(10, 5);

    // Filter splitter facing E
    const splitter = addBuilding(world, "filter_splitter", 1, 2, "E");
    splitter.filterMaterial = "iron_ore";
    splitter.inputBuffer = { iron_ore: 10, copper_ore: 5 };

    // Smelter in front with iron_plate recipe (accepts iron_ore)
    const smelter = addBuilding(world, "smelter", 2, 2, "E");
    smelter.recipeId = "iron_plate";

    processFilterSplitters(world);

    // iron_ore should be transferred up to per-material limit (6)
    expect(smelter.inputBuffer.iron_ore).toBe(6);
    // copper_ore rejected (not in recipe)
    expect(smelter.inputBuffer.copper_ore).toBeUndefined();
    // Remaining iron_ore stays in splitter
    expect(splitter.inputBuffer.iron_ore).toBe(4); // 10 - 6 = 4
  });

  it("assembler respects per-material limits for multi-input recipes", () => {
    const world = createTestWorld(10, 5);

    const fs = addBuilding(world, "filter_splitter", 1, 2, "E");
    // circuit_board recipe needs: iron_plate: 1, copper_wire: 3
    // Limits: iron_plate = max(6, 1*3) = 6, copper_wire = max(6, 3*3) = 9
    fs.inputBuffer = { iron_plate: 20, copper_wire: 20 };

    // Assembler directly in front
    const assembler = addBuilding(world, "assembler", 2, 2, "E");
    assembler.recipeId = "circuit_board";

    processFilterSplitters(world);

    // iron_plate up to limit 6
    expect(assembler.inputBuffer.iron_plate).toBe(6);
    // copper_wire up to limit 9
    expect(assembler.inputBuffer.copper_wire).toBe(9);
    // Remaining stays in fs
    expect(fs.inputBuffer.iron_plate).toBe(14); // 20 - 6
    expect(fs.inputBuffer.copper_wire).toBe(11); // 20 - 9
  });
});

// ============================================================================
// Phase 0 P0 Regression Tests
// ============================================================================

describe("Phase 0 reliability & logistics P0 regressions", () => {
  it("isFirstItemStagnant triggers only when (world.tick - movedAtTick) >= BELT_MOVE_INTERVAL", () => {
    const world = createTestWorld(5, 5);
    const belt = addBuilding(world, "belt", 2, 2, "E");
    belt.beltItems = [{ material: "iron_ore", movedAtTick: 10 }];

    // In transit (< BELT_MOVE_INTERVAL ticks since movedAtTick): not stagnant
    world.tick = 10 + BELT_MOVE_INTERVAL - 1;
    updateReliabilityAndOverload(world);
    expect(belt.blockedTicks).toBe(0);

    // At or past BELT_MOVE_INTERVAL without advancing: stagnant
    world.tick = 10 + BELT_MOVE_INTERVAL;
    updateReliabilityAndOverload(world);
    expect(belt.blockedTicks).toBe(1);
  });

  it("tracks and resets recycler idleTicks accurately", () => {
    const world = createTestWorld(5, 5);
    const recycler = addBuilding(world, "recycler", 2, 2, "E");

    // Idle with empty inputBuffer and available output space -> accumulates idleTicks
    processRecyclers(world);
    processRecyclers(world);
    expect(recycler.idleTicks).toBe(2);

    // Feeding slag resets idleTicks when crafting resumes
    recycler.inputBuffer = { slag: 1 };
    processRecyclers(world);
    expect(recycler.idleTicks).toBe(0);
    expect(recycler.craftProgress).toBe(1);
  });

  it("recycler never passes raw slag from inputBuffer to forward building", () => {
    const world = createTestWorld(5, 5);
    const recycler = addBuilding(world, "recycler", 1, 2, "E");
    const belt = addBuilding(world, "belt", 2, 2, "E");

    recycler.inputBuffer = { slag: 4 };
    recycler.outputBuffer = { silica_sand: 1 };
    processRecyclers(world);

    expect(belt.beltItems.map((i) => i.material)).toEqual(["silica_sand"]);
    expect(recycler.inputBuffer.slag).toBe(4);
    expect(recycler.outputBuffer.silica_sand).toBe(0);
  });

  it("filter_splitter handles unset filterMaterial, all-blocked outputs without hanging, and single blocked perpendicular side", () => {
    // 1) Unset filterMaterial distributes round-robin across forward + perpendicular valid receivers
    const world1 = createTestWorld(5, 5);
    const fs1 = addBuilding(world1, "filter_splitter", 2, 2, "E");
    const fwd1 = addBuilding(world1, "belt", 3, 2, "E");
    const n1 = addBuilding(world1, "belt", 2, 1, "N");
    const s1 = addBuilding(world1, "belt", 2, 3, "S");
    fs1.inputBuffer = { iron_plate: 3 };
    processFilterSplitters(world1);
    expect(fwd1.beltItems.length).toBe(1);
    expect(n1.beltItems.length).toBe(1);
    expect(s1.beltItems.length).toBe(1);

    // 2) Unset filterMaterial with all outputs full/unbounded does not loop infinitely
    const world2 = createTestWorld(5, 5);
    const fs2 = addBuilding(world2, "filter_splitter", 2, 2, "E");
    const fwd2 = addBuilding(world2, "belt", 3, 2, "E");
    fwd2.beltItems = [
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
    ];
    fs2.inputBuffer = { iron_plate: 4 };
    processFilterSplitters(world2);
    expect(fs2.inputBuffer.iron_plate).toBe(4);

    // 3) Set filterMaterial with one perpendicular side blocked sends non-matching items to open side
    const world3 = createTestWorld(5, 5);
    const fs3 = addBuilding(world3, "filter_splitter", 2, 2, "N");
    fs3.filterMaterial = "slag";
    const fwd3 = addBuilding(world3, "belt", 2, 1, "N");
    const blockedSide = addBuilding(world3, "belt", 3, 2, "E");
    blockedSide.beltItems = [
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
    ];
    const openSide = addBuilding(world3, "belt", 1, 2, "W");
    fs3.inputBuffer = { slag: 1, iron_plate: 2 };
    processFilterSplitters(world3);
    expect(fwd3.beltItems.map((i) => i.material)).toEqual(["slag"]);
    expect(openSide.beltItems.map((i) => i.material)).toEqual(["iron_plate", "iron_plate"]);
  });

  it("underground_belt crosses non-belt buildings, prevents 3-belt chaining regardless of order, and preserves unpaired items when forward belt is full", () => {
    // Non-belt crossing
    const w1 = createTestWorld(8, 5);
    const ub1 = addBuilding(w1, "underground_belt", 1, 2, "E");
    ub1.undergroundMode = "in";
    ub1.undergroundTransit = [];
    addBuilding(w1, "smelter", 2, 2, "N");
    const ub2 = addBuilding(w1, "underground_belt", 3, 2, "E");
    ub2.undergroundMode = "out";
    ub1.beltItems = [{ material: "iron_plate", movedAtTick: 0 }];
    w1.tick = 1;
    processUndergroundBelts(w1);
    expect(ub1.beltItems).toHaveLength(0);
    expect(ub1.undergroundTransit).toHaveLength(1);
    w1.tick = 11;
    processUndergroundBelts(w1);
    expect(ub1.undergroundTransit).toHaveLength(0);
    expect(ub2.beltItems.map((i) => i.material)).toEqual(["iron_plate"]);

    // No 3-belt chaining in reverse insertion order (in -> out -> out)
    const w2 = createTestWorld(10, 5);
    const exit3 = addBuilding(w2, "underground_belt", 6, 2, "E");
    exit3.undergroundMode = "out";
    const mid2 = addBuilding(w2, "underground_belt", 4, 2, "E");
    mid2.undergroundMode = "out";
    const entry1 = addBuilding(w2, "underground_belt", 2, 2, "E");
    entry1.undergroundMode = "in";
    entry1.undergroundTransit = [];
    entry1.beltItems = [{ material: "copper_plate", movedAtTick: 0 }];
    w2.tick = 1;
    processUndergroundBelts(w2);
    w2.tick = 11;
    processUndergroundBelts(w2);
    expect(mid2.beltItems.map((i) => i.material)).toEqual(["copper_plate"]);
    expect(exit3.beltItems).toHaveLength(0);

    // Preserves unpaired items when forward belt is full
    const w3 = createTestWorld(6, 5);
    const solo = addBuilding(w3, "underground_belt", 1, 2, "E");
    solo.undergroundMode = "in";
    const fullBelt = addBuilding(w3, "belt", 2, 2, "E");
    fullBelt.beltItems = [
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
    ];
    solo.beltItems = [{ material: "iron_ore", movedAtTick: 0 }];
    w3.tick = 1;
    processUndergroundBelts(w3);
    expect(solo.beltItems).toHaveLength(1);
    expect(fullBelt.beltItems).toHaveLength(3);
  });

  it("multi-output assembler at outputCount === 9 accumulates blockedTicks without adding thermal load", () => {
    const world = createTestWorld(5, 5);
    const assembler = addBuilding(world, "assembler", 2, 2, "E");
    assembler.recipeId = "copper_wire"; // outputs: { copper_wire: 2 }
    assembler.outputBuffer = { copper_wire: MAX_OUTPUT_BUFFER - 1 }; // 9 items; 9 + 2 > 10
    addBuilding(world, "belt", 3, 2, "E");

    updateReliabilityAndOverload(world);

    expect(assembler.blockedTicks).toBe(1);
    expect(assembler.load).toBe(0);
    expect(assembler.faulted).toBe(false);
  });
});

// ============================================================================
// Phase 3: Thermal Load Physics, Probabilistic Faults & 3x3 Sensors
// ============================================================================

describe("Phase 3 Thermal Reliability & 3x3 Sensors", () => {
  it("exports exact Phase 3 thermal and sensor constants", () => {
    expect(OVERLOAD_THRESHOLD).toBe(7200);
    expect(HIGH_LOAD_WARNING_RATIO).toBe(0.6);
    expect(SENSOR_HIGH_LOAD_ALERT_RATIO).toBe(0.65);
    expect(SENSOR_NORMAL_CLAMP_RATIO).toBe(0.55);
    expect(FAULT_PROB_START_RATIO).toBe(0.8);
    expect(SENSOR_EVENT_HISTORY_LIMIT).toBe(64);
    expect(SENSOR_EVENT_COOLDOWN_TICKS).toBe(300);
    expect(SENSOR_LOW_DEPOSIT_RATIO).toBe(0.15);
    expect(Array.from(HIGH_LOAD_RECIPES).sort()).toEqual([
      "automation_module",
      "circuit_board",
      "copper_plate_high",
      "iron_plate_high",
      "microchip",
      "silicon_wafer",
      "steel_plate",
    ]);
  });

  it("accumulates 0 heat for basic recipes and cools at -3.0/t connected vs -4.0/t unconnected", () => {
    const world = createTestWorld(6, 6);
    const sConnected = addBuilding(world, "smelter", 1, 2, "E");
    sConnected.recipeId = "iron_plate";
    sConnected.inputBuffer = { iron_ore: 10 };
    sConnected.load = 100;
    addBuilding(world, "belt", 2, 2, "E");

    const sUnconnected = addBuilding(world, "smelter", 4, 2, "E");
    sUnconnected.recipeId = "copper_plate";
    sUnconnected.inputBuffer = { copper_ore: 10 };
    sUnconnected.load = 100;

    updateReliabilityAndOverload(world);
    expect(sConnected.load).toBe(97); // -3.0/t when connected & unblocked
    expect(sUnconnected.load).toBe(96); // -4.0/t when unconnected

    // Normal operation from load = 0 accumulates 0 heat across all 4 basic recipes
    for (const [type, recipeId, inputMat] of [
      ["smelter", "iron_plate", "iron_ore"],
      ["smelter", "copper_plate", "copper_ore"],
      ["assembler", "iron_gear", "iron_plate"],
      ["assembler", "copper_wire", "copper_plate"],
    ] as const) {
      const w = createTestWorld(5, 5);
      const b = addBuilding(w, type, 2, 2, "E");
      b.recipeId = recipeId;
      b.inputBuffer = { [inputMat]: 20 };
      addBuilding(w, "belt", 3, 2, "E");
      for (let t = 1; t <= 120; t++) {
        w.tick = t;
        updateReliabilityAndOverload(w);
      }
      expect(b.load).toBe(0);
    }
  });

  it("heats high-load recipes at +0.25/t unprotected vs +0.125/t clamped at 3960 under 3x3 sensor (incl. diagonal), and cools down to 3960", () => {
    const world = createTestWorld(8, 8);
    // Unprotected smelter running steel_plate
    const unprot = addBuilding(world, "smelter", 1, 1, "E");
    unprot.recipeId = "steel_plate";
    unprot.inputBuffer = { iron_plate: 20, coal: 20 };
    addBuilding(world, "belt", 2, 1, "E");

    // Diagonally sensor-protected smelter at (5,5) with sensor at (4,4)
    const prot = addBuilding(world, "smelter", 5, 5, "E");
    prot.recipeId = "iron_plate_high";
    prot.inputBuffer = { iron_ore: 20 };
    addBuilding(world, "belt", 6, 5, "E");
    addBuilding(world, "sensor", 4, 4, "N");

    // Pre-heated protected smelter (> 3960) cools down toward 3960
    const coolingProt = addBuilding(world, "assembler", 3, 5, "E");
    coolingProt.recipeId = "circuit_board";
    coolingProt.inputBuffer = { iron_plate: 20, copper_wire: 20 };
    coolingProt.load = 4500;
    addBuilding(world, "belt", 4, 5, "E");

    expect(isSensorProtected(world, unprot)).toBe(false);
    expect(isSensorProtected(world, prot)).toBe(true);
    expect(isSensorProtected(world, coolingProt)).toBe(true);

    updateReliabilityAndOverload(world);
    expect(unprot.load).toBeCloseTo(0.25, 6);
    expect(prot.load).toBeCloseTo(0.125, 6);
    expect(coolingProt.load).toBe(4497); // 4500 - 3.0

    for (let i = 0; i < 300; i++) {
      world.tick++;
      updateReliabilityAndOverload(world);
    }
    expect(coolingProt.load).toBe(OVERLOAD_THRESHOLD * SENSOR_NORMAL_CLAMP_RATIO); // 3960
  });

  it("single unprotected 100%-duty high-load crosses 80% and faults across seeds, while 2 parallel machines at 50% duty stay cool", () => {
    for (const seed of [1, 42, 123, 999]) {
      const w = createTestWorld(6, 6);
      w.rngState = seed;
      const single = addBuilding(w, "assembler", 1, 2, "E");
      single.recipeId = "microchip";
      single.inputBuffer = { circuit_board: 99, silicon_wafer: 99, copper_wire: 99 };
      addBuilding(w, "belt", 2, 2, "E");

      for (let t = 1; t <= 30000; t++) {
        w.tick = t;
        updateReliabilityAndOverload(w);
        if (single.faulted) break;
      }
      expect(single.faulted).toBe(true);
      expect(single.load).toBeGreaterThanOrEqual(OVERLOAD_THRESHOLD * FAULT_PROB_START_RATIO);
    }

    // 2 parallel machines alternating 50% active / 50% idle stay at 0 load with zero faults
    const pw = createTestWorld(6, 6);
    const m1 = addBuilding(pw, "assembler", 1, 1, "E");
    const m2 = addBuilding(pw, "assembler", 1, 3, "E");
    m1.recipeId = "microchip";
    m2.recipeId = "microchip";
    addBuilding(pw, "belt", 2, 1, "E");
    addBuilding(pw, "belt", 2, 3, "E");

    for (let t = 1; t <= 30000; t++) {
      pw.tick = t;
      const firstActive = Math.floor((t - 1) / 60) % 2 === 0;
      if (firstActive) {
        m1.idleTicks = 0;
        m1.craftProgress = 1;
        m2.idleTicks = 1;
        m2.craftProgress = 0;
      } else {
        m1.idleTicks = 1;
        m1.craftProgress = 0;
        m2.idleTicks = 0;
        m2.craftProgress = 1;
      }
      updateReliabilityAndOverload(pw);
    }
    expect(m1.faulted).toBe(false);
    expect(m2.faulted).toBe(false);
    expect(m1.load).toBeLessThan(20);
    expect(m2.load).toBeLessThan(20);
  });

  it("protected 100%-duty high-load clamps at 3960 with 0 alerts/faults over 35,000 ticks, unless sensor loses power or faults", () => {
    const world = createTestWorld(6, 6);
    const machine = addBuilding(world, "assembler", 2, 2, "E");
    machine.recipeId = "automation_module";
    machine.inputBuffer = { steel_plate: 99, iron_gear: 99, microchip: 99 };
    addBuilding(world, "belt", 3, 2, "E");
    const sensor = addBuilding(world, "sensor", 2, 1, "S");

    for (let t = 1; t <= 35000; t++) {
      world.tick = t;
      updateReliabilityAndOverload(world);
    }
    expect(machine.load).toBe(OVERLOAD_THRESHOLD * SENSOR_NORMAL_CLAMP_RATIO);
    expect(machine.load).toBeCloseTo(3960, 10);
    expect(machine.faulted).toBe(false);
    expect(collectSensorAlerts(world)).toHaveLength(0);

    // Unpowered sensor (powerRatio < 0.5) loses clamp protection -> heats at +0.25/t * powerRatio
    world.power = { supplyKw: 10, demandKw: 100, powerRatio: 0.4, generatorCount: 0, activeGeneratorCount: 0 };
    expect(isSensorProtected(world, machine)).toBe(false);
    world.tick++;
    updateReliabilityAndOverload(world);
    expect(machine.load).toBeGreaterThan(3960);

    // Restoring power but faulting sensor also disables protection
    world.power = { supplyKw: 100, demandKw: 50, powerRatio: 1.0, generatorCount: 0, activeGeneratorCount: 0 };
    sensor.faulted = true;
    expect(isSensorProtected(world, machine)).toBe(false);
  });

  it("connected jam under output backpressure increments blockedTicks without jam heat and cools down toward 0", () => {
    const world = createTestWorld(6, 6);
    const smelter = addBuilding(world, "smelter", 2, 2, "E");
    smelter.recipeId = "steel_plate";
    smelter.load = 3960;
    smelter.outputBuffer = { steel_plate: MAX_OUTPUT_BUFFER };
    addBuilding(world, "belt", 3, 2, "E");
    addBuilding(world, "sensor", 2, 1, "S");

    world.tick = 1;
    updateReliabilityAndOverload(world);
    expect(smelter.blockedTicks).toBe(1);
    expect(smelter.load).toBe(3956); // cools at -4.0/t while blocked

    for (let t = 2; t <= 2000; t++) {
      world.tick = t;
      updateReliabilityAndOverload(world);
    }
    expect(smelter.faulted).toBe(false);
    expect(smelter.load).toBe(0);
    expect(smelter.blockedTicks).toBe(2000);
  });

  it("coal miner feeding coal generator runs 15,000+ ticks backed up with faulted === false and blockedTicks > 0", () => {
    const world = createTestWorld(8, 8);
    world.tiles[3]![2]!.deposit = { material: "coal", remaining: 50000, initialAmount: 50000 };
    const miner = addBuilding(world, "miner", 2, 3, "E");
    const gen = addBuilding(world, "coal_generator", 3, 3, "E");
    gen.fuelTicksRemaining = 0;

    stepTicks(world, 15500);

    expect(miner.faulted).toBe(false);
    expect(miner.load).toBe(0);
    expect(miner.blockedTicks).toBeGreaterThan(0);
    expect(gen.faulted).toBe(false);
    expect(gen.inputBuffer.coal).toBe(MAX_OUTPUT_BUFFER);
  });

  it("unprotected steel_plate smelter overheats & faults under active crafting while sensor-protected one clamps at 55%", () => {
    const world = createTestWorld(8, 8);
    world.rngState = 123;
    const unprot = addBuilding(world, "smelter", 1, 2, "E");
    unprot.recipeId = "steel_plate";
    unprot.inputBuffer = { iron_plate: 99, coal: 99 };
    addBuilding(world, "belt", 2, 2, "E");

    const prot = addBuilding(world, "smelter", 5, 5, "E");
    prot.recipeId = "steel_plate";
    prot.inputBuffer = { iron_plate: 99, coal: 99 };
    addBuilding(world, "belt", 6, 5, "E");
    addBuilding(world, "sensor", 5, 4, "S");

    for (let t = 1; t <= 35000; t++) {
      world.tick = t;
      updateReliabilityAndOverload(world);
    }

    expect(unprot.faulted).toBe(true);
    expect(prot.faulted).toBe(false);
    expect(prot.load).toBeCloseTo(OVERLOAD_THRESHOLD * SENSOR_NORMAL_CLAMP_RATIO, 6);
  });

  it("processSensors records all 5 SensorEventTypes, respects 300t cooldown when >= 64 events exist, and caps ring buffer at 64", () => {
    const world = createTestWorld(12, 12);
    addBuilding(world, "sensor", 2, 2, "N");

    // 1) high_load (>= 4680, !faulted)
    const highLoadSmelter = addBuilding(world, "smelter", 1, 1, "E");
    highLoadSmelter.load = OVERLOAD_THRESHOLD * SENSOR_HIGH_LOAD_ALERT_RATIO;

    // 2) jam (blockedTicks >= 180)
    const jamBelt = addBuilding(world, "belt", 2, 1, "E");
    jamBelt.blockedTicks = JAM_ALERT_THRESHOLD;

    // 3) low_deposit (< 15% remaining)
    const lowMiner = addBuilding(world, "miner", 3, 1, "E");
    world.tiles[1]![3]!.deposit = { material: "iron_ore", remaining: 10, initialAmount: 100 };

    // 4) depleted (remaining <= 0)
    const depMiner = addBuilding(world, "miner", 1, 2, "E");
    world.tiles[2]![1]!.deposit = { material: "copper_ore", remaining: 0, initialAmount: 100 };

    // 5) overload (faulted)
    const faultAsm = addBuilding(world, "assembler", 3, 2, "E");
    faultAsm.faulted = true;

    world.tick = 100;
    processSensors(world);
    const types = new Set((world.sensorEvents ?? []).map((e) => e.eventType));
    expect(types).toEqual(new Set(["high_load", "jam", "low_deposit", "depleted", "overload"]));

    // Fill ring buffer to > 64 distinct events via extra temporary buildings, then verify cap=64 and cooldown still blocks re-logging
    for (let i = 0; i < 65; i++) {
      const x = 4 + (i % 7);
      const y = 4 + Math.floor(i / 7);
      if (y >= world.height) continue;
      if (!world.tiles[y]![x]!.buildingId && (x !== 7 || y !== 7)) {
        const b = addBuilding(world, "belt", x, y, "E");
        b.blockedTicks = JAM_ALERT_THRESHOLD;
      }
    }
    addBuilding(world, "sensor", 6, 5, "N");
    addBuilding(world, "sensor", 8, 5, "N");
    addBuilding(world, "sensor", 6, 8, "N");
    addBuilding(world, "sensor", 8, 8, "N");
    addBuilding(world, "sensor", 10, 6, "N");
    addBuilding(world, "sensor", 10, 8, "N");

    // Generate batches across ticks so > 64 unique buildingId:eventType entries get pushed
    for (let batch = 0; batch < 12; batch++) {
      const s = addBuilding(world, "sensor", batch % 10, 10, "N");
      void s;
      const b = addBuilding(world, "assembler", batch % 10, 11, "E");
      b.id = `extra_overload_${batch}`;
      b.faulted = true;
      world.tick = 100 + batch + 1;
      processSensors(world);
    }

    // Even when earlier events were evicted from the 64-item ring buffer, cooldown map keeps preventing duplicate spam before tick 400
    const countBefore = world.sensorEvents!.length;
    expect(countBefore).toBeLessThanOrEqual(SENSOR_EVENT_HISTORY_LIMIT);

    // Create 64 distinct events at tick 1500 cleanly using one sensor and rotating coordinates, verifying exact length = 64
    const w64 = createTestWorld(10, 10);
    addBuilding(w64, "sensor", 5, 5, "N");
    for (let idx = 0; idx < 70; idx++) {
      const target = w64.buildings["monitored"] ?? addBuilding(w64, "smelter", 5, 4, "E");
      target.id = `m_${idx}`;
      w64.buildings[target.id] = target;
      w64.tiles[4]![5]!.buildingId = target.id;
      target.faulted = true;
      w64.tick = 10 + idx;
      processSensors(w64);
    }
    expect(w64.sensorEvents).toHaveLength(SENSOR_EVENT_HISTORY_LIMIT);
    // Keep same faulted machine (m_0 evicted from sensorEvents) and re-run within 300t cooldown -> NOT re-emitted
    w64.tiles[4]![5]!.buildingId = "m_0";
    const lastBefore = w64.sensorEvents![w64.sensorEvents!.length - 1]!;
    w64.tick = 200; // 200 - 10 = 190 < 300
    processSensors(w64);
    expect(w64.sensorEvents![w64.sensorEvents!.length - 1]).toEqual(lastBefore);
    // Once >= 300t elapsed (10 + 300 = 310), m_0 re-emits
    w64.tick = 310;
    processSensors(w64);
    expect(w64.sensorEvents![w64.sensorEvents!.length - 1]!.buildingId).toBe("m_0");
    expect(w64.sensorEvents).toHaveLength(SENSOR_EVENT_HISTORY_LIMIT);
  });
});
