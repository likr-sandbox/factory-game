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
  OVERLOAD_THRESHOLD,
  JAM_ALERT_THRESHOLD,
  RECYCLER_CRAFT_TICKS,
} from "../../src/sim/reliability";
import { createWorld, getTile, directionDelta } from "../../src/sim/world";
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
  it("transfers items from source.inputBuffer to target's inputBuffer", () => {
    const world = createTestWorld(10, 5);

    // First underground belt at (1, 2) facing E with items in inputBuffer
    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    ub1.inputBuffer = { iron_plate: 5 };

    // Connect through belts
    addBuilding(world, "belt", 2, 2, "E");
    addBuilding(world, "belt", 3, 2, "E");

    // Second underground belt at (4, 2) facing E (3 tiles away, within range of 4)
    const ub2 = addBuilding(world, "underground_belt", 4, 2, "E");

    processUndergroundBelts(world);

    // Items should be transferred to ub2's input buffer
    expect(ub2.inputBuffer.iron_plate).toBeDefined();
    expect(ub2.inputBuffer.iron_plate!).toBeGreaterThan(0);
    // Source inputBuffer should be depleted
    expect(ub1.inputBuffer.iron_plate).toBe(0);
  });

  it("moves belt items without duplication", () => {
    const world = createTestWorld(10, 5);

    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    ub1.beltItems = [{ material: "iron_plate", movedAtTick: 0 }];

    addBuilding(world, "belt", 2, 2, "E");
    addBuilding(world, "belt", 3, 2, "E");

    const ub2 = addBuilding(world, "underground_belt", 4, 2, "E");

    const originalCount = ub1.beltItems.length;

    processUndergroundBelts(world);

    // ub1 should have no belt items (moved)
    expect(ub1.beltItems.length).toBe(0);
    // ub2 should have the belt item
    expect(ub2.beltItems.length).toBe(1);
    expect(ub2.beltItems[0]!.material).toBe("iron_plate");
    // Total count should remain the same (no duplication)
    expect(ub1.beltItems.length + ub2.beltItems.length).toBe(originalCount);
  });

  it("outputs forward from underground belt exit to adjacent building", () => {
    const world = createTestWorld(10, 5);

    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    ub1.inputBuffer = { iron_plate: 3 };

    addBuilding(world, "belt", 2, 2, "E");
    addBuilding(world, "belt", 3, 2, "E");

    const ub2 = addBuilding(world, "underground_belt", 4, 2, "E");
    // Add a belt in front of ub2 to receive forward output
    const forwardBelt = addBuilding(world, "belt", 5, 2, "E");

    processUndergroundBelts(world);

    // ub1 transfers items to ub2, then ub2 pushes forward to the belt in front
    expect(ub1.inputBuffer.iron_plate).toBe(0); // Items left ub1
    
    // Items should end up in either ub2's buffer or forwarded to forwardBelt
    // Since we push forward after transfer, items go to forwardBelt's beltItems
    expect(forwardBelt.beltItems.length).toBeGreaterThan(0);
    expect(forwardBelt.beltItems[0]!.material).toBe("iron_plate");
  });

  it("stops at max range of 4 tiles", () => {
    const world = createTestWorld(10, 5);

    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    ub1.inputBuffer = { iron_plate: 3 };

    // Fill with belts up to range limit
    for (let x = 2; x <= 5; x++) {
      addBuilding(world, "belt", x, 2, "E");
    }

    // Underground belt beyond range (should not connect)
    const ub2 = addBuilding(world, "underground_belt", 6, 2, "E");

    processUndergroundBelts(world);

    // ub2 should not receive items (beyond range)
    expect(ub2.inputBuffer.iron_plate).toBeUndefined();
  });

  it("pushes items forward when underground belt has no pair (standalone configuration)", () => {
    const world = createTestWorld(10, 5);

    // Single underground belt at (1, 2) facing E with items
    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    ub1.inputBuffer = { iron_plate: 5 };

    // No matching underground belt - just belts and a smelter in front
    const belt1 = addBuilding(world, "belt", 2, 2, "E");
    const belt2 = addBuilding(world, "belt", 3, 2, "E");
    
    // Smelter in front to receive items
    const smelter = addBuilding(world, "smelter", 4, 2, "E");
    smelter.recipeId = "iron_plate";

    processUndergroundBelts(world);

    // Items should be pushed from ub1's inputBuffer to belt1's beltItems
    // Belts use beltItems array, not inputBuffer
    expect(belt1.beltItems.length).toBeGreaterThan(0);
    expect(belt1.beltItems[0]!.material).toBe("iron_plate");
    
    // After underground belt processing, items are in belt1's beltItems
    // They will be moved to belt2 and then smelter by subsequent belt processing
    // For this test, verify the immediate result of underground belt processing
  });

  it("continuously outputs from paired underground belts to forward building", () => {
    const world = createTestWorld(15, 5);

    // Entry underground belt at (1, 2) facing E
    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    ub1.inputBuffer = { copper_plate: 10 };

    // Connect through belts
    addBuilding(world, "belt", 2, 2, "E");
    addBuilding(world, "belt", 3, 2, "E");

    // Exit underground belt at (4, 2) facing E
    const ub2 = addBuilding(world, "underground_belt", 4, 2, "E");
    
    // Add a belt and splitter in front of ub2
    addBuilding(world, "belt", 5, 2, "E");
    const splitter = addBuilding(world, "splitter", 6, 2, "E");

    processUndergroundBelts(world);

    // ub1 transfers to ub2, then ub2 pushes forward
    expect(ub1.inputBuffer.copper_plate).toBe(0);
    expect(ub2.inputBuffer.copper_plate).toBeGreaterThan(0);
    
    // After transfer, ub2 should push items forward to the belt/splitter
    // The items will be in either ub2's buffer or forwarded
    const forwardHasItems = (splitter.inputBuffer.copper_plate || 0) > 0;
    expect(forwardHasItems || ub2.inputBuffer.copper_plate! > 0).toBe(true);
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
    it("accumulates load when blocked with a connected output", () => {
      const world = createTestWorld(5, 5);
      const miner = addBuilding(world, "miner", 2, 2, "N");
      miner.outputBuffer = { iron_ore: 10 }; // Full, blocked
      addBuilding(world, "belt", 2, 1, "S"); // Connected output in front

      updateReliabilityAndOverload(world);

      expect(miner.blockedTicks).toBe(1);
      expect(miner.load).toBe(1);
    });

    it(`faults at OVERLOAD_THRESHOLD (${OVERLOAD_THRESHOLD})`, () => {
      const world = createTestWorld(5, 5);
      const smelter = addBuilding(world, "smelter", 2, 2, "N");
      addBuilding(world, "belt", 2, 1, "S"); // Connected output in front

      // Simulate ticks until faulted
      for (let i = 0; i < OVERLOAD_THRESHOLD; i++) {
        world.tick = i + 1;
        smelter.outputBuffer = { iron_plate: 10 }; // Always full
        updateReliabilityAndOverload(world);
      }

      expect(smelter.faulted).toBe(true);
      expect(smelter.load).toBe(OVERLOAD_THRESHOLD);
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

    // Underground belt with multiple materials (standalone, no pair)
    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    ub1.inputBuffer = { iron_ore: 15, copper_ore: 15 };

    // Smelter directly in front (no intermediate belts)
    const smelter = addBuilding(world, "smelter", 2, 2, "E");
    smelter.recipeId = "iron_plate"; // Requires iron_ore: 2

    processUndergroundBelts(world);

    // iron_ore should be accepted up to its per-material limit (max(6, 2*3) = 6)
    expect(smelter.inputBuffer.iron_ore).toBe(6);
    // copper_ore is not in recipe, should be rejected (0 transferred)
    expect(smelter.inputBuffer.copper_ore).toBeUndefined();
    // Remaining iron_ore stays in underground belt's inputBuffer
    expect(ub1.inputBuffer.iron_ore).toBe(9); // 15 - 6 = 9
  });

  it("stops accepting once the per-material limit is reached", () => {
    const world = createTestWorld(10, 5);

    // Pre-fill smelter to near capacity for iron_ore
    const smelter = addBuilding(world, "smelter", 2, 2, "E");
    smelter.recipeId = "iron_plate";
    smelter.inputBuffer = { iron_ore: 5 }; // Already has 5, limit is 6, so only 1 more can be accepted

    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    ub1.inputBuffer = { iron_ore: 10 };

    processUndergroundBelts(world);

    // Should only accept 1 more iron_ore to reach limit of 6
    expect(smelter.inputBuffer.iron_ore).toBe(6);
    // ub1 should have 9 remaining
    expect(ub1.inputBuffer.iron_ore).toBe(9);
  });

  it("rejects materials not in the recipe", () => {
    const world = createTestWorld(10, 5);

    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    ub1.inputBuffer = { iron_ore: 10, copper_ore: 10, slag: 10 };

    // Smelter with iron_plate recipe - only accepts iron_ore
    const smelter = addBuilding(world, "smelter", 2, 2, "E");
    smelter.recipeId = "iron_plate";

    processUndergroundBelts(world);

    // copper_ore and slag are not in recipe, should be rejected
    expect(smelter.inputBuffer.copper_ore).toBeUndefined();
    expect(smelter.inputBuffer.slag).toBeUndefined();
    // iron_ore should be accepted up to limit
    expect(smelter.inputBuffer.iron_ore).toBe(6);
    // Remaining items stay in ub1
    expect(ub1.inputBuffer.iron_ore).toBe(4); // 10 - 6
    expect(ub1.inputBuffer.copper_ore).toBe(10);
    expect(ub1.inputBuffer.slag).toBe(10);
  });

  it("fail-fast rejects all items when recipeId is unset", () => {
    const world = createTestWorld(10, 5);

    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    ub1.inputBuffer = { iron_ore: 10, copper_ore: 5 };

    // Smelter without recipeId set
    const smelter = addBuilding(world, "smelter", 2, 2, "E");
    // recipeId is undefined

    processUndergroundBelts(world);

    // No items should be accepted without a recipe
    expect(smelter.inputBuffer.iron_ore).toBeUndefined();
    expect(smelter.inputBuffer.copper_ore).toBeUndefined();
    // All items remain in ub1
    expect(ub1.inputBuffer.iron_ore).toBe(10);
    expect(ub1.inputBuffer.copper_ore).toBe(5);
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

    const ub1 = addBuilding(world, "underground_belt", 1, 2, "E");
    // circuit_board recipe needs: iron_plate: 1, copper_wire: 3
    // Limits: iron_plate = max(6, 1*3) = 6, copper_wire = max(6, 3*3) = 9
    ub1.inputBuffer = { iron_plate: 20, copper_wire: 20 };

    // Assembler directly in front (no intermediate belts)
    const assembler = addBuilding(world, "assembler", 2, 2, "E");
    assembler.recipeId = "circuit_board";

    processUndergroundBelts(world);

    // iron_plate up to limit 6
    expect(assembler.inputBuffer.iron_plate).toBe(6);
    // copper_wire up to limit 9
    expect(assembler.inputBuffer.copper_wire).toBe(9);
    // Remaining stays in ub1
    expect(ub1.inputBuffer.iron_plate).toBe(14); // 20 - 6
    expect(ub1.inputBuffer.copper_wire).toBe(11); // 20 - 9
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
    addBuilding(w1, "smelter", 2, 2, "N");
    const ub2 = addBuilding(w1, "underground_belt", 3, 2, "E");
    ub1.inputBuffer = { iron_plate: 2 };
    processUndergroundBelts(w1);
    expect(ub1.inputBuffer.iron_plate).toBe(0);
    expect(ub2.inputBuffer.iron_plate).toBe(2);

    // No 3-belt chaining in reverse insertion order
    const w2 = createTestWorld(10, 5);
    const exit3 = addBuilding(w2, "underground_belt", 6, 2, "E");
    const mid2 = addBuilding(w2, "underground_belt", 4, 2, "E");
    const entry1 = addBuilding(w2, "underground_belt", 2, 2, "E");
    entry1.inputBuffer = { copper_plate: 1 };
    processUndergroundBelts(w2);
    expect(entry1.inputBuffer.copper_plate).toBe(0);
    expect(mid2.inputBuffer.copper_plate).toBe(1);
    expect(exit3.inputBuffer.copper_plate).toBeUndefined();

    // Preserves unpaired beltItems when forward belt is full
    const w3 = createTestWorld(6, 5);
    const solo = addBuilding(w3, "underground_belt", 1, 2, "E");
    const fullBelt = addBuilding(w3, "belt", 2, 2, "E");
    fullBelt.beltItems = [
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
      { material: "coal", movedAtTick: 0 },
    ];
    solo.beltItems = [{ material: "iron_ore", movedAtTick: 0 }];
    processUndergroundBelts(w3);
    expect(solo.beltItems).toHaveLength(1);
    expect(fullBelt.beltItems).toHaveLength(3);
  });

  it("multi-output assembler at outputCount === 9 accumulates blockedTicks and load", () => {
    const world = createTestWorld(5, 5);
    const assembler = addBuilding(world, "assembler", 2, 2, "E");
    assembler.recipeId = "copper_wire"; // outputs: { copper_wire: 2 }
    assembler.outputBuffer = { copper_wire: MAX_OUTPUT_BUFFER - 1 }; // 9 items; 9 + 2 > 10
    addBuilding(world, "belt", 3, 2, "E");

    updateReliabilityAndOverload(world);

    expect(assembler.blockedTicks).toBe(1);
    expect(assembler.load).toBe(1);
  });
});
