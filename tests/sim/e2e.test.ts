import { describe, it, expect } from "vitest";
import { createWorld } from "../../src/sim/world";
import { stepTick, stepTicks } from "../../src/sim/engine";
import { placeBuilding, placeBeltLine, removeArea } from "../../src/sim/actions";
import type { BuildingState, MaterialId, WorldState } from "../../src/sim/types";

function clearGrassArea(world: WorldState, x1: number, y1: number, x2: number, y2: number): void {
  for (let y = y1; y <= y2; y++) {
    for (let x = x1; x <= x2; x++) {
      const tile = world.tiles[y]?.[x];
      if (tile) {
        tile.terrain = "grass";
        tile.deposit = null;
      }
    }
  }
}

function addDirectBuilding(
  world: WorldState,
  x: number,
  y: number,
  type: BuildingState["type"],
  direction: BuildingState["direction"] = "E",
  extra: Partial<BuildingState> = {}
): BuildingState {
  const id = `b_${world.nextBuildingId++}`;
  const building: BuildingState = {
    id,
    type,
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
    ...extra,
  };
  world.buildings[id] = building;
  world.tiles[y]![x]!.buildingId = id;
  return building;
}

describe("Phase 0 End-to-End simulation tests", () => {
  it("runs full stepTick slag recycling loop from miners through filter_splitter and recycler to hub", () => {
    const world = createWorld(12345);
    world.tick = 0;
    world.unlockedTechs = ["filter_splitter", "recycler", "advanced_smelting"];

    // Hub occupies (31,31) to (32,32). Clear a working factory area west of hub.
    clearGrassArea(world, 20, 29, 30, 34);

    // Iron ore miner -> belt -> iron_plate smelter -> steel_plate smelter
    world.tiles[31]![20]!.deposit = { material: "iron_ore", remaining: 1000, initialAmount: 1000 };
    expect(placeBuilding(world, { x: 20, y: 31, type: "miner", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 21, y: 31, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 22, y: 31, type: "smelter", direction: "E", recipeId: "iron_plate" }).success).toBe(true);

    // Steel plate smelter at (23, 31) facing East, fed iron_plate from West and coal from North
    expect(placeBuilding(world, { x: 23, y: 31, type: "smelter", direction: "E", recipeId: "steel_plate" }).success).toBe(true);
    world.tiles[29]![23]!.deposit = { material: "coal", remaining: 1000, initialAmount: 1000 };
    expect(placeBuilding(world, { x: 23, y: 29, type: "miner", direction: "S" }).success).toBe(true);
    expect(placeBuilding(world, { x: 23, y: 30, type: "belt", direction: "S" }).success).toBe(true);

    // Belt -> filter_splitter(E, filter: "slag") at (25, 31)
    expect(placeBuilding(world, { x: 24, y: 31, type: "belt", direction: "E" }).success).toBe(true);
    expect(
      placeBuilding(world, {
        x: 25,
        y: 31,
        type: "filter_splitter",
        direction: "E",
        filterMaterial: "slag",
      }).success
    ).toBe(true);

    // Forward slag branch (East): belt(26,31) -> recycler(27,31) -> belt line (28..30, 31) -> hub(31,31)
    expect(placeBuilding(world, { x: 26, y: 31, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 27, y: 31, type: "recycler", direction: "E" }).success).toBe(true);
    expect(placeBeltLine(world, { startX: 28, startY: 31, endX: 30, endY: 31 }).success).toBe(true);

    // Side steel_plate branch (South from filter_splitter into E-facing belt line): (25..30, 32) E -> hub(31,32)
    expect(placeBeltLine(world, { startX: 25, startY: 32, endX: 30, endY: 32 }).success).toBe(true);
    expect((world.delivered.slag ?? 0)).toBe(0);

    // Run simulation long enough for multiple steel_plate crafts + probabilistic slag emission + recycling + delivery
    stepTicks(world, 6000);

    expect(world.delivered.steel_plate ?? 0).toBeGreaterThan(0);
    expect(world.delivered.silica_sand ?? 0).toBeGreaterThan(0);
    expect(world.delivered.slag ?? 0).toBe(0);
  });

  it("underground_belt crosses smelter/terrain/perpendicular tunnels, maintains 60 items/600 ticks steady-state, prevents 3-belt chaining, and preserves items on demolition/backpressure", () => {
    // 1) Crossing a smelter, rock, and perpendicular underground_belt with exact transit latency (step=4 -> 20t)
    {
      const world = createWorld(42);
      world.tick = 0;
      clearGrassArea(world, 5, 5, 12, 7);

      const ubIn = addDirectBuilding(world, 5, 5, "underground_belt", "E", { undergroundMode: "in", undergroundTransit: [] });
      addDirectBuilding(world, 6, 5, "smelter", "N", { recipeId: "iron_plate" });
      world.tiles[5]![7]!.terrain = "rock";
      addDirectBuilding(world, 8, 5, "underground_belt", "N", { undergroundMode: "in", undergroundTransit: [] });
      const ubOut = addDirectBuilding(world, 9, 5, "underground_belt", "E", { undergroundMode: "out" });
      const outBelt = addDirectBuilding(world, 10, 5, "belt", "E");

      ubIn.beltItems = [{ material: "copper_plate", movedAtTick: 0 }];
      stepTick(world);
      expect(ubIn.beltItems).toHaveLength(0);
      expect(ubIn.undergroundTransit).toHaveLength(1);

      stepTicks(world, 19);
      expect(outBelt.beltItems).toHaveLength(0);

      stepTick(world); // tick 21 = 1 + 20
      expect(ubIn.undergroundTransit).toHaveLength(0);
      expect(ubOut.beltItems).toHaveLength(0);
      expect(outBelt.beltItems.map((i) => i.material)).toEqual(["copper_plate"]);
    }

    // 2) Exact 60 items / 600 ticks steady-state across belt -> ug_in -> ug_out -> belt -> hub
    {
      const world = createWorld(42);
      world.tick = 0;
      clearGrassArea(world, 22, 30, 30, 32);

      const feeder = addDirectBuilding(world, 24, 31, "smelter", "E", { recipeId: "iron_plate" });
      addDirectBuilding(world, 25, 31, "belt", "E");
      addDirectBuilding(world, 26, 31, "underground_belt", "E", { undergroundMode: "in", undergroundTransit: [] });
      addDirectBuilding(world, 27, 31, "smelter", "N", { recipeId: "iron_plate" });
      addDirectBuilding(world, 28, 31, "smelter", "S", { recipeId: "iron_plate" });
      addDirectBuilding(world, 29, 31, "underground_belt", "E", { undergroundMode: "out" });
      addDirectBuilding(world, 30, 31, "belt", "E");

      // Warm up pipeline until saturated
      for (let t = 0; t < 120; t++) {
        if ((feeder.outputBuffer.iron_plate ?? 0) < 10) feeder.outputBuffer.iron_plate = 10;
        stepTick(world);
      }

      const deliveredBefore = world.delivered.iron_plate ?? 0;
      for (let t = 0; t < 600; t++) {
        if ((feeder.outputBuffer.iron_plate ?? 0) < 10) feeder.outputBuffer.iron_plate = 10;
        stepTick(world);
      }
      expect((world.delivered.iron_plate ?? 0) - deliveredBefore).toBe(60);
    }

    // 3) Does not chain 3 underground belts (in -> out -> out and in -> in -> out) in either placement order
    for (const reverseOrder of [false, true]) {
      const world = createWorld(42);
      world.tick = 0;
      clearGrassArea(world, 5, 5, 15, 6);

      let ub1: BuildingState;
      let ub2: BuildingState;
      let ub3: BuildingState;
      if (!reverseOrder) {
        ub1 = addDirectBuilding(world, 5, 5, "underground_belt", "E", { undergroundMode: "in", undergroundTransit: [] });
        ub2 = addDirectBuilding(world, 7, 5, "underground_belt", "E", { undergroundMode: "out" });
        ub3 = addDirectBuilding(world, 9, 5, "underground_belt", "E", { undergroundMode: "out" });
      } else {
        ub3 = addDirectBuilding(world, 9, 5, "underground_belt", "E", { undergroundMode: "out" });
        ub2 = addDirectBuilding(world, 7, 5, "underground_belt", "E", { undergroundMode: "out" });
        ub1 = addDirectBuilding(world, 5, 5, "underground_belt", "E", { undergroundMode: "in", undergroundTransit: [] });
      }

      ub1.beltItems = [{ material: "iron_plate", movedAtTick: 0 }];
      stepTicks(world, 25);

      expect(ub2.beltItems.map((i) => i.material)).toEqual(["iron_plate"]);
      expect(ub3.beltItems).toHaveLength(0);
    }

    // 4) Zero item loss when unpaired, when 'out' is demolished mid-transit & replaced, or when downstream backs up
    {
      const world = createWorld(42);
      world.tick = 0;
      clearGrassArea(world, 5, 5, 12, 6);

      const ubIn = addDirectBuilding(world, 5, 5, "underground_belt", "E", { undergroundMode: "in", undergroundTransit: [] });
      const ubOut = addDirectBuilding(world, 8, 5, "underground_belt", "E", { undergroundMode: "out" });
      ubIn.beltItems = [{ material: "iron_ore", movedAtTick: 0 }];

      stepTick(world);
      expect(ubIn.undergroundTransit).toHaveLength(1);

      // Demolish ubOut mid-transit
      expect(removeArea(world, { x: 8, y: 5, width: 1, height: 1 }).success).toBe(true);
      stepTicks(world, 20);
      expect(ubIn.undergroundTransit).toHaveLength(1);

      // Place replacement ubOut + full downstream belt -> item waits safely and delivers when space opens
      const ubOut2 = addDirectBuilding(world, 8, 5, "underground_belt", "E", { undergroundMode: "out" });
      const fwd = addDirectBuilding(world, 9, 5, "belt", "E");
      fwd.beltItems = [
        { material: "coal", movedAtTick: 0 },
        { material: "coal", movedAtTick: 0 },
        { material: "coal", movedAtTick: 0 },
      ];
      stepTick(world);
      expect(ubIn.undergroundTransit).toHaveLength(0);
      expect(ubOut2.beltItems.map((i) => i.material)).toEqual(["iron_ore"]);
    }
  });

  it("splitter survives demolition of an output belt mid-operation without crashing", () => {
    const world = createWorld(99);
    world.tick = 0;
    clearGrassArea(world, 10, 10, 15, 15);

    const splitter = addDirectBuilding(world, 11, 11, "splitter", "E");
    const eastBelt = addDirectBuilding(world, 12, 11, "belt", "E");
    const northBelt = addDirectBuilding(world, 11, 10, "belt", "N");
    const southBelt = addDirectBuilding(world, 11, 12, "belt", "S");

    splitter.inputBuffer.iron_plate = 3;
    // Advance 2 items -> roundRobinIndex points to index 2 (southBelt)
    splitter.inputBuffer.iron_plate = 2;
    stepTick(world);
    expect(eastBelt.beltItems.length + northBelt.beltItems.length + southBelt.beltItems.length).toBe(2);

    // Demolish southBelt mid-operation while roundRobinIndex may exceed remaining outputs.length
    splitter.roundRobinIndex = 2;
    expect(removeArea(world, { x: 11, y: 12, width: 1, height: 1 }).success).toBe(true);

    splitter.inputBuffer.iron_plate = 4;
    expect(() => stepTicks(world, 3)).not.toThrow();
    expect(eastBelt.beltItems.length + northBelt.beltItems.length).toBeGreaterThan(2);
  });

  it("filter_splitter handles undefined filterMaterial (including all outputs blocked) and one blocked side", () => {
    // 1) Unset filterMaterial distributes round-robin across available valid outputs
    {
      const world = createWorld(77);
      world.tick = 0;
      clearGrassArea(world, 10, 10, 15, 15);

      const fs = addDirectBuilding(world, 12, 12, "filter_splitter", "E");
      const fwd = addDirectBuilding(world, 13, 12, "belt", "E");
      const north = addDirectBuilding(world, 12, 11, "belt", "N");
      const south = addDirectBuilding(world, 12, 13, "belt", "S");

      fs.inputBuffer.iron_plate = 3;
      stepTick(world);

      expect(fwd.beltItems).toHaveLength(1);
      expect(north.beltItems).toHaveLength(1);
      expect(south.beltItems).toHaveLength(1);
      expect(fs.inputBuffer.iron_plate ?? 0).toBe(0);
    }

    // 2) Unset filterMaterial with all outputs full/blocked does not infinite-loop or lose items
    {
      const world = createWorld(77);
      world.tick = 0;
      clearGrassArea(world, 10, 10, 15, 15);

      const fs = addDirectBuilding(world, 12, 12, "filter_splitter", "E");
      const fwd = addDirectBuilding(world, 13, 12, "belt", "E");
      const north = addDirectBuilding(world, 12, 11, "belt", "N");
      for (const b of [fwd, north]) {
        b.beltItems = [
          { material: "coal", movedAtTick: 0 },
          { material: "coal", movedAtTick: 0 },
          { material: "coal", movedAtTick: 0 },
        ];
      }

      fs.inputBuffer.iron_plate = 5;
      stepTick(world);

      expect(fs.inputBuffer.iron_plate).toBe(5);
    }

    // 3) Set filterMaterial with one perpendicular side blocked sends all non-matching items to the open side
    {
      const world = createWorld(77);
      world.tick = 0;
      clearGrassArea(world, 10, 10, 15, 15);

      const fs = addDirectBuilding(world, 12, 12, "filter_splitter", "N", {
        filterMaterial: "slag" as MaterialId,
      });
      const fwd = addDirectBuilding(world, 12, 11, "belt", "N");
      const eastBlocked = addDirectBuilding(world, 13, 12, "belt", "E");
      eastBlocked.beltItems = [
        { material: "coal", movedAtTick: 0 },
        { material: "coal", movedAtTick: 0 },
        { material: "coal", movedAtTick: 0 },
      ];
      const westOpen = addDirectBuilding(world, 11, 12, "belt", "W");

      fs.inputBuffer.slag = 2;
      fs.inputBuffer.steel_plate = 3;
      stepTick(world);

      expect(fwd.beltItems.map((i) => i.material)).toEqual(["slag", "slag"]);
      expect(westOpen.beltItems.map((i) => i.material)).toEqual(["steel_plate", "steel_plate", "steel_plate"]);
      expect(fs.inputBuffer.slag ?? 0).toBe(0);
      expect(fs.inputBuffer.steel_plate ?? 0).toBe(0);
    }
  });
});
