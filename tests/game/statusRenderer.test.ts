import { describe, it, expect, vi } from "vitest";
import type { BuildingState, WorldState, MaterialId, BeltItem, Tile, ResourceDeposit } from "../../src/sim/types";
import {
  computeBuildingAnimFrame,
  computeBeltItemPosition,
  computeUndergroundEntryItemPosition,
  computeUndergroundDivePosition,
  computeUndergroundEmergePosition,
  computeUndergroundExitItemPosition,
  BeltVisualTracker,
  shouldShowStatusOverlay,
  syncFaultOverlay,
  syncDepletedOverlay,
  syncBuildingStatusOverlay,
  syncItemShadow,
  isTallBuilding,
  getBuildingDisplayAlpha,
  ParticlePool,
  DEFAULT_MAX_PARTICLES,
  TILE_SIZE,
  BLOCKED_TICKS_THRESHOLD,
  HIGH_LOAD_WARNING_RATIO,
  BELT_ITEM_SCALE,
  BELT_SURFACE_Z,
  STOP_FRONT_U,
  TERMINAL_STOP_FRONT_U,
  SLOT_SPACING_U,
  XRAY_TALL_ALPHA,
  type FaultOverlayMap,
  type DepletedOverlayMap,
  type StatusOverlayMap,
  type ItemShadowMap,
} from "../../src/game/statusRenderer";
import { tileToScreen, directionToIsoDelta, STATUS_DEPTH, getHubDepth } from "../../src/game/iso";
import { findUndergroundPairs } from "../../src/sim/reliability";
import { OVERLOAD_THRESHOLD } from "../../src/sim/reliability";
import { SHADING_PALETTE } from "../../src/game/palette";
import type { GameObjects } from "phaser";
type Graphics = GameObjects.Graphics;

// Test Helpers
let graphicsCallCount = 0;
function createMockGraphics(): Graphics {
  graphicsCallCount++;
  const mockMethods = { x: 0, y: 0, setDepth: vi.fn().mockReturnThis(), clear: vi.fn().mockReturnThis(), fillRect: vi.fn().mockReturnThis(), fillCircle: vi.fn().mockReturnThis(), strokeRect: vi.fn().mockReturnThis(), strokeCircle: vi.fn().mockReturnThis(), fillEllipse: vi.fn().mockReturnThis(), lineStyle: vi.fn().mockReturnThis(), fillStyle: vi.fn().mockReturnThis(), beginPath: vi.fn().mockReturnThis(), moveTo: vi.fn().mockReturnThis(), lineTo: vi.fn().mockReturnThis(), closePath: vi.fn().mockReturnThis(), fillPath: vi.fn().mockReturnThis(), strokePath: vi.fn().mockReturnThis(), destroy: vi.fn(), setVisible: vi.fn().mockReturnThis() } as unknown as Graphics;
  return mockMethods;
}

function resetGraphicsCounter() { graphicsCallCount = 0; }
function getGraphicsCallCount() { return graphicsCallCount; }

function createBuilding(overrides: Partial<BuildingState> = {}): BuildingState {
  return { id: "test_1", type: "belt", x: 10, y: 10, direction: "E", recipeId: undefined, filterMaterial: undefined, inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: false, load: 0, idleTicks: 0, blockedTicks: 0, ...overrides };
}

function createTestWorld(tick: number, depositX: number | null, depositY: number | null, deposit: ResourceDeposit | null): WorldState {
  const tiles: Tile[][] = [];
  for (let y = 0; y < 20; y++) { const row: Tile[] = []; for (let x = 0; x < 20; x++) row.push({ x, y, terrain: "grass", deposit: (x === depositX && y === depositY) ? deposit : null, buildingId: null }); tiles.push(row); }
  return { seed: 42, width: 20, height: 20, tick, rngState: 12345, tiles, buildings: {}, nextBuildingId: 1, hubOrigin: { x: 10, y: 10 }, delivered: {}, deliveryHistory: [], unlockedTechs: [], completedQuests: [] };
}

describe("computeBuildingAnimFrame", () => {
  it("should return 0 for faulted buildings", () => {
    expect(computeBuildingAnimFrame(createBuilding({ type: "miner", faulted: true }), createTestWorld(100, null, null, null))).toBe(0);
    expect(computeBuildingAnimFrame(createBuilding({ type: "belt", faulted: true }), createTestWorld(100, null, null, null))).toBe(0);
  });

  it("should animate belt-type with 4 frames synced to BELT_MOVE_INTERVAL (10 ticks)", () => {
    const b = createBuilding({ type: "belt" });
    expect(computeBuildingAnimFrame(b, createTestWorld(0, null, null, null))).toBe(0);
    expect(computeBuildingAnimFrame(b, createTestWorld(3, null, null, null))).toBe(1);
    expect(computeBuildingAnimFrame(b, createTestWorld(5, null, null, null))).toBe(2);
    expect(computeBuildingAnimFrame(b, createTestWorld(8, null, null, null))).toBe(3);
    expect(computeBuildingAnimFrame(b, createTestWorld(10, null, null, null))).toBe(0);
  });

  it("should return 0 for miner on no/depleted deposit", () => {
    expect(computeBuildingAnimFrame(createBuilding({ type: "miner", x: 5, y: 5 }), createTestWorld(100, null, null, null))).toBe(0);
    expect(computeBuildingAnimFrame(createBuilding({ type: "miner", x: 5, y: 5 }), createTestWorld(100, 5, 5, { material: "iron_ore", remaining: 0, initialAmount: 1000 }))).toBe(0);
  });

  it("should animate miner on active deposit with correct tile indexing (y then x) for non-squared coords", () => {
    expect(computeBuildingAnimFrame(createBuilding({ type: "miner", x: 3, y: 7 }), createTestWorld(100, 3, 7, { material: "copper_ore", remaining: 100, initialAmount: 500 }))).toBe(0);
    expect(computeBuildingAnimFrame(createBuilding({ type: "miner", x: 15, y: 2 }), createTestWorld(100, 15, 2, { material: "coal", remaining: 200, initialAmount: 800 }))).toBe(0);
  });

  it("should animate smelter/assembler only when crafting or has input", () => {
    expect(computeBuildingAnimFrame(createBuilding({ type: "smelter", craftProgress: 0, inputBuffer: {} }), createTestWorld(100, null, null, null))).toBe(0);
    expect(computeBuildingAnimFrame(createBuilding({ type: "smelter", craftProgress: 30 }), createTestWorld(100, null, null, null))).toBe(0);
    expect(computeBuildingAnimFrame(createBuilding({ type: "smelter", inputBuffer: { iron_ore: 5 } }), createTestWorld(105, null, null, null))).toBe(1);
  });

  it("should animate recycler/sensor/hub with tick-based frame and coal_generator only when fueled", () => {
    expect(computeBuildingAnimFrame(createBuilding({ type: "recycler" }), createTestWorld(5, null, null, null))).toBe(1);
    expect(computeBuildingAnimFrame(createBuilding({ type: "sensor" }), createTestWorld(5, null, null, null))).toBe(1);
    expect(computeBuildingAnimFrame(createBuilding({ type: "hub" }), createTestWorld(5, null, null, null))).toBe(1);
    expect(computeBuildingAnimFrame(createBuilding({ type: "coal_generator", fuelTicksRemaining: 0 }), createTestWorld(5, null, null, null))).toBe(0);
    expect(computeBuildingAnimFrame(createBuilding({ type: "coal_generator", fuelTicksRemaining: 120 }), createTestWorld(5, null, null, null))).toBe(1);
  });
});

describe("computeBeltItemPosition (2:1 isometric, full-span & surface Z)", () => {
  const base = createBuilding({ type: "belt", x: 10, y: 10, direction: "E" });

  it("should elevate items by BELT_SURFACE_Z (3) and map u in [0, 1] from entry edge (-0.5) to exit edge (+0.5)", () => {
    expect(BELT_SURFACE_Z).toBe(3);
    const center = tileToScreen(10, 10);
    const fwd = directionToIsoDelta("E");

    // u = 0 at movedAtTick === worldTick (entry edge f = -0.5)
    const entry = computeBeltItemPosition(base, { material: "iron_plate", movedAtTick: 110 }, 0, 1, 110);
    expect(entry.scale).toBe(BELT_ITEM_SCALE);
    expect(entry.scale).toBe(0.75);
    expect(entry.alpha).toBe(1);
    expect(entry.x).toBe(center.x - fwd.dx * 0.5);
    expect(entry.y).toBe(center.y - fwd.dy * 0.5 - BELT_SURFACE_Z);

    // u = 0.5 at +5 ticks (tile center, elevated by BELT_SURFACE_Z)
    const mid = computeBeltItemPosition(base, { material: "iron_plate", movedAtTick: 110 }, 0, 1, 115);
    expect(mid.x).toBe(center.x);
    expect(mid.y).toBe(center.y - BELT_SURFACE_Z);

    // Sub-tick interpolation at +5.5 ticks
    const midSub = computeBeltItemPosition(base, { material: "iron_plate", movedAtTick: 110 }, 0, 1, 115, "straight", 0.5);
    expect(midSub.x).toBeCloseTo(center.x + fwd.dx * 0.05, 5);
    expect(midSub.y).toBeCloseTo(center.y + fwd.dy * 0.05 - BELT_SURFACE_Z, 5);

    // u = 1 at +10 ticks (exit edge f = +0.5)
    const exit = computeBeltItemPosition(base, { material: "iron_plate", movedAtTick: 110 }, 0, 1, 120);
    expect(exit.x).toBe(center.x + fwd.dx * 0.5);
    expect(exit.y).toBe(center.y + fwd.dy * 0.5 - BELT_SURFACE_Z);
  });

  it("should achieve 0px boundary seam between upstream u=1 and downstream u=0 (straight & curved)", () => {
    // Straight E -> E: (10, 10) u=1 === (11, 10) u=0
    const upstreamE = createBuilding({ id: "uE", type: "belt", x: 10, y: 10, direction: "E" });
    const downstreamE = createBuilding({ id: "dE", type: "belt", x: 11, y: 10, direction: "E" });
    const endPos = computeBeltItemPosition(upstreamE, { material: "iron_plate", movedAtTick: 0 }, 0, 1, 10, "straight");
    const startPos = computeBeltItemPosition(downstreamE, { material: "iron_plate", movedAtTick: 10 }, 0, 1, 10, "straight");
    expect(endPos.x).toBeCloseTo(startPos.x, 6);
    expect(endPos.y).toBeCloseTo(startPos.y, 6);

    // Curved S -> E ("curve_left" on (10, 10) fed from (10, 9) moving S) -> E at (11, 10)
    const upstreamS = createBuilding({ id: "uS", type: "belt", x: 10, y: 9, direction: "S" });
    const curveLeft = createBuilding({ id: "cL", type: "belt", x: 10, y: 10, direction: "E" });
    const sExit = computeBeltItemPosition(upstreamS, { material: "iron_plate", movedAtTick: 0 }, 0, 1, 10, "straight");
    const cEntry = computeBeltItemPosition(curveLeft, { material: "iron_plate", movedAtTick: 10 }, 0, 1, 10, "curve_left");
    const cExit = computeBeltItemPosition(curveLeft, { material: "iron_plate", movedAtTick: 10 }, 0, 1, 20, "curve_left");
    const eEntry = computeBeltItemPosition(downstreamE, { material: "iron_plate", movedAtTick: 20 }, 0, 1, 20, "straight");
    expect(sExit.x).toBeCloseTo(cEntry.x, 6);
    expect(sExit.y).toBeCloseTo(cEntry.y, 6);
    expect(cExit.x).toBeCloseTo(eEntry.x, 6);
    expect(cExit.y).toBeCloseTo(eEntry.y, 6);
  });

  it("should distribute items along directionToIsoDelta and interpolate smoothly including curved belts", () => {
    const p0 = computeBeltItemPosition({ ...base, direction: "E" }, { material: "iron_plate", movedAtTick: 110 }, 0, 3, 110);
    const p1 = computeBeltItemPosition({ ...base, direction: "E" }, { material: "iron_plate", movedAtTick: 110 }, 1, 3, 110);
    const p2 = computeBeltItemPosition({ ...base, direction: "E" }, { material: "iron_plate", movedAtTick: 110 }, 2, 3, 110);
    // Index 0 is leading item along iso E (+32, +16)
    expect(p0.x).toBeGreaterThan(p1.x); expect(p1.x).toBeGreaterThan(p2.x);
    expect(p0.y).toBeGreaterThan(p1.y); expect(p1.y).toBeGreaterThan(p2.y);

    const older = computeBeltItemPosition({ ...base, direction: "E" }, { material: "iron_plate", movedAtTick: 100 }, 0, 1, 110);
    expect(older.x).toBeGreaterThan(p1.x);

    // Curved belt yields distinct Bezier coordinates from straight belt
    const straight = computeBeltItemPosition({ ...base, direction: "E" }, { material: "iron_plate", movedAtTick: 110 }, 0, 3, 110, "straight");
    const curvedLeft = computeBeltItemPosition({ ...base, direction: "E" }, { material: "iron_plate", movedAtTick: 110 }, 0, 3, 110, "curve_left");
    const curvedRight = computeBeltItemPosition({ ...base, direction: "E" }, { material: "iron_plate", movedAtTick: 110 }, 0, 3, 110, "curve_right");
    expect(curvedLeft.x).not.toBeCloseTo(straight.x, 3);
    expect(curvedRight.y).not.toBeCloseTo(curvedLeft.y, 3);
  });

  it("should follow directionToIsoDelta signs for all 4 directions", () => {
    const itemOld: BeltItem = { material: "iron_plate" as MaterialId, movedAtTick: 100 };
    const center = tileToScreen(10, 10);
    for (const dir of ["N", "E", "S", "W"] as const) {
      const delta = directionToIsoDelta(dir);
      const pos = computeBeltItemPosition(createBuilding({ type: "belt", x: 10, y: 10, direction: dir }), itemOld, 0, 1, 110);
      expect(Math.sign(pos.x - center.x)).toBe(Math.sign(delta.dx));
      expect(Math.sign(pos.y - (center.y - BELT_SURFACE_Z))).toBe(Math.sign(delta.dy));
    }
  });
});

describe("BeltVisualTracker (2-regime queuing, discharge glide, and reset)", () => {
  function createBeltWorld(tick: number, belts: BuildingState[]): WorldState {
    const w = createTestWorld(tick, null, null, null);
    for (const b of belts) {
      w.buildings[b.id] = b;
      w.tiles[b.y]![b.x]!.buildingId = b.id;
    }
    return w;
  }

  it("handles Regime A free-flow single item in [0, 1] with subTickAlpha", () => {
    const tracker = new BeltVisualTracker();
    const b1 = createBuilding({
      id: "b1",
      type: "belt",
      x: 5,
      y: 5,
      direction: "E",
      beltItems: [{ material: "iron_ore", movedAtTick: 10 }],
    });
    const b2 = createBuilding({ id: "b2", type: "belt", x: 6, y: 5, direction: "E" });
    const w = createBeltWorld(15, [b1, b2]);

    tracker.sync(w, 0.5);
    expect(tracker.getSlotU("b1", 0)).toBeCloseTo(0.55, 5);
  });

  it("handles Regime B stopped front item at 5/6 (blocked) vs 0.92 (terminal) and 1/3 slot spacing", () => {
    const tracker = new BeltVisualTracker();
    // Terminal belt (no receiver ahead)
    const terminal = createBuilding({
      id: "term",
      type: "belt",
      x: 2,
      y: 2,
      direction: "E",
      beltItems: [{ material: "iron_ore", movedAtTick: 0 }],
    });
    // Backed-up belt (downstream belt is full with 3 items)
    const downstreamFull = createBuilding({
      id: "down",
      type: "belt",
      x: 6,
      y: 5,
      direction: "E",
      beltItems: [
        { material: "iron_ore", movedAtTick: 0 },
        { material: "iron_ore", movedAtTick: 0 },
        { material: "iron_ore", movedAtTick: 0 },
      ],
    });
    const upstreamBlocked = createBuilding({
      id: "up",
      type: "belt",
      x: 5,
      y: 5,
      direction: "E",
      beltItems: [
        { material: "iron_ore", movedAtTick: 0 },
        { material: "iron_ore", movedAtTick: 0 },
        { material: "iron_ore", movedAtTick: 0 },
      ],
    });
    const w = createBeltWorld(20, [terminal, upstreamBlocked, downstreamFull]);

    tracker.sync(w, 0);
    expect(tracker.getSlotU("term", 0)).toBeCloseTo(TERMINAL_STOP_FRONT_U, 5);
    expect(tracker.getSlotUs("up")).toEqual([
      expect.closeTo(STOP_FRONT_U, 5),
      expect.closeTo(STOP_FRONT_U - SLOT_SPACING_U, 5),
      expect.closeTo(STOP_FRONT_U - 2 * SLOT_SPACING_U, 5),
    ]);
  });

  it("prevents batch-insertion overlap when multiple items share movedAtTick", () => {
    const tracker = new BeltVisualTracker();
    const downFull = createBuilding({
      id: "df",
      type: "belt",
      x: 6,
      y: 5,
      direction: "E",
      beltItems: [
        { material: "iron_ore", movedAtTick: 0 },
        { material: "iron_ore", movedAtTick: 0 },
        { material: "iron_ore", movedAtTick: 0 },
      ],
    });
    const batchBelt = createBuilding({
      id: "bb",
      type: "belt",
      x: 5,
      y: 5,
      direction: "E",
      beltItems: [
        { material: "iron_plate", movedAtTick: 50 },
        { material: "iron_plate", movedAtTick: 50 },
        { material: "iron_plate", movedAtTick: 50 },
      ],
    });
    const w = createBeltWorld(50, [batchBelt, downFull]);
    tracker.sync(w, 0);
    const slots = tracker.getSlotUs("bb")!;
    expect(slots).toHaveLength(3);
    expect(slots[0]! - slots[1]!).toBeCloseTo(SLOT_SPACING_U, 5);
    expect(slots[1]! - slots[2]!).toBeCloseTo(SLOT_SPACING_U, 5);
  });

  it("glides remaining items smoothly on full-belt discharge and resets on tick regression or reset()", () => {
    const tracker = new BeltVisualTracker();
    const b1 = createBuilding({
      id: "b1",
      type: "belt",
      x: 5,
      y: 5,
      direction: "E",
      beltItems: [
        { material: "iron_ore", movedAtTick: 10 },
        { material: "copper_ore", movedAtTick: 20 },
        { material: "coal", movedAtTick: 30 },
      ],
    });
    const b2 = createBuilding({
      id: "b2",
      type: "belt",
      x: 6,
      y: 5,
      direction: "E",
      beltItems: [
        { material: "iron_plate", movedAtTick: 10 },
        { material: "iron_plate", movedAtTick: 20 },
        { material: "iron_plate", movedAtTick: 30 },
      ],
    });
    const w = createBeltWorld(50, [b1, b2]);
    tracker.sync(w, 0);
    expect(tracker.getSlotU("b1", 1)).toBeCloseTo(0.5, 5); // 3/6

    // Discharge front item from b2 and b1 -> b1[0] becomes copper_ore (was at 0.5)
    b2.beltItems.shift();
    b2.lastSentTick = 51;
    b1.beltItems.shift();
    b1.lastSentTick = 51;
    b2.beltItems.push({ material: "iron_ore", movedAtTick: 51 });
    w.tick = 51;

    tracker.sync(w, 0);
    // Remaining item on b1 advances smoothly by +0.1 from 0.5 to 0.6 instead of snapping to 5/6 or 1
    expect(tracker.getSlotU("b1", 0)).toBeCloseTo(0.6, 5);
    expect(tracker.getSlotU("b1", 1)).toBeCloseTo(1 / 6 + 0.1, 5);

    // Tick regression (save load / reset) automatically resets tracker
    w.tick = 5;
    b1.beltItems = [{ material: "iron_ore", movedAtTick: 5 }];
    tracker.sync(w, 0);
    expect(tracker.getSlotU("b1", 0)).toBeCloseTo(0, 5);

    tracker.reset();
    expect(tracker.getSlotU("b1", 0)).toBeUndefined();
  });
});

describe("Underground belt dive/emerge and shadow alpha", () => {
  it("keeps entry->dive continuous at f=-0.15, z=3, scale=0.75, alpha=1 and emerge->exit continuous at f=+0.5", () => {
    const inBelt = createBuilding({ id: "in1", type: "underground_belt", x: 4, y: 5, direction: "E", undergroundMode: "in" });
    const outBelt = createBuilding({ id: "out1", type: "underground_belt", x: 7, y: 5, direction: "E", undergroundMode: "out" });
    const w = createTestWorld(10, null, null, null);
    w.buildings["in1"] = inBelt;
    w.buildings["out1"] = outBelt;
    w.tiles[5]![4]!.buildingId = "in1";
    w.tiles[5]![7]!.buildingId = "out1";
    const pairs = findUndergroundPairs(w);
    const pair = pairs.get("in1")!;
    const transitDuration = Math.max(10, pair.step * 5); // step = 3 -> 15 ticks

    // End of entry ramp (u=1) matches start of dive (elapsed=0)
    const entryEnd = computeUndergroundEntryItemPosition(inBelt, { material: "iron_ore", movedAtTick: 0 }, 0, 1, 10, 0, 1);
    const diveStart = computeUndergroundDivePosition(inBelt, 10 + transitDuration, transitDuration, 10, 0)!;
    expect(diveStart).not.toBeNull();
    expect(diveStart.x).toBeCloseTo(entryEnd.x, 6);
    expect(diveStart.y).toBeCloseTo(entryEnd.y, 6);
    expect(diveStart.scale).toBeCloseTo(0.75, 6);
    expect(diveStart.alpha).toBeCloseTo(1, 6);

    // Dive end at elapsed=5 fades to alpha=0, scale=0.35; mid-tunnel returns null
    const diveEnd = computeUndergroundDivePosition(inBelt, 10 + transitDuration, transitDuration, 15, 0)!;
    expect(diveEnd.alpha).toBeCloseTo(0, 6);
    expect(diveEnd.scale).toBeCloseTo(0.35, 6);
    expect(computeUndergroundDivePosition(inBelt, 10 + transitDuration, transitDuration, 16, 0)).toBeNull();

    // Emerge starts at remaining=5 (alpha=0, scale=0.35) and ends at remaining=0 (f=+0.5, z=3, scale=0.75, alpha=1)
    const emergeStart = computeUndergroundEmergePosition(outBelt, 25, 20, 0)!;
    expect(emergeStart.alpha).toBeCloseTo(0, 6);
    expect(emergeStart.scale).toBeCloseTo(0.35, 6);

    const emergeEnd = computeUndergroundEmergePosition(outBelt, 25, 25, 0)!;
    const downstreamBelt = createBuilding({ id: "b_next", type: "belt", x: 8, y: 5, direction: "E" });
    const nextEntry = computeBeltItemPosition(downstreamBelt, { material: "iron_ore", movedAtTick: 25 }, 0, 1, 25);
    expect(emergeEnd.x).toBeCloseTo(nextEntry.x, 6);
    expect(emergeEnd.y).toBeCloseTo(nextEntry.y, 6);
    expect(emergeEnd.scale).toBeCloseTo(0.75, 6);
    expect(emergeEnd.alpha).toBeCloseTo(1, 6);

    // Buffered exit item renders along exit ramp f in [0.04, 0.5], z in [0, 3]
    const bufferedExit = computeUndergroundExitItemPosition(outBelt, { material: "iron_ore", movedAtTick: 20 }, 0, 1, 25);
    expect(bufferedExit.alpha).toBe(1);
    expect(bufferedExit.scale).toBe(BELT_ITEM_SCALE);
  });
});

describe("X-Ray transparency helpers", () => {
  it("applies 0.42 alpha to tall buildings when X-Ray is enabled and 1 otherwise", () => {
    expect(XRAY_TALL_ALPHA).toBe(0.42);
    for (const tall of ["smelter", "assembler", "recycler", "sensor", "coal_generator", "hub"] as const) {
      expect(isTallBuilding(tall)).toBe(true);
      expect(getBuildingDisplayAlpha(tall, true)).toBe(0.42);
      expect(getBuildingDisplayAlpha(tall, false)).toBe(1);
    }
    for (const flat of ["belt", "underground_belt", "splitter", "filter_splitter", "miner"] as const) {
      expect(isTallBuilding(flat)).toBe(false);
      expect(getBuildingDisplayAlpha(flat, true)).toBe(1);
    }
  });
});

describe("shouldShowStatusOverlay", () => {
  it("should return false when no conditions met", () => {
    expect(shouldShowStatusOverlay(createBuilding({ recipeId: undefined, filterMaterial: undefined, craftProgress: 0, blockedTicks: 0 }))).toBe(false);
  });

  it("should return true for recipeId, filterMaterial, craftProgress > 0, or blockedTicks >= threshold", () => {
    expect(shouldShowStatusOverlay(createBuilding({ recipeId: "iron_plate" }))).toBe(true);
    expect(shouldShowStatusOverlay(createBuilding({ filterMaterial: "iron_plate" }))).toBe(true);
    expect(shouldShowStatusOverlay(createBuilding({ craftProgress: 30 }))).toBe(true);
    expect(shouldShowStatusOverlay(createBuilding({ blockedTicks: BLOCKED_TICKS_THRESHOLD }))).toBe(true);
    expect(shouldShowStatusOverlay(createBuilding({ blockedTicks: BLOCKED_TICKS_THRESHOLD - 1 }))).toBe(false);
  });

  it("should return true when non-faulted load reaches OVERLOAD_THRESHOLD * HIGH_LOAD_WARNING_RATIO", () => {
    const warningLoad = OVERLOAD_THRESHOLD * HIGH_LOAD_WARNING_RATIO;
    expect(shouldShowStatusOverlay(createBuilding({ type: "smelter", load: warningLoad }))).toBe(true);
    expect(shouldShowStatusOverlay(createBuilding({ type: "smelter", load: OVERLOAD_THRESHOLD }))).toBe(true);
  });

  it("should return false when load is below warning ratio with no other status conditions", () => {
    expect(shouldShowStatusOverlay(createBuilding({ type: "smelter", load: OVERLOAD_THRESHOLD * HIGH_LOAD_WARNING_RATIO - 1 }))).toBe(false);
  });

  it("should stay false at 55% sensor clamp (3960) and become true at >= 60% (4320)", () => {
    expect(HIGH_LOAD_WARNING_RATIO).toBe(0.6);
    expect(shouldShowStatusOverlay(createBuilding({ type: "smelter", load: 3960 }))).toBe(false);
    expect(shouldShowStatusOverlay(createBuilding({ type: "smelter", load: 4320 }))).toBe(true);
  });

  it("should not show high-load warning for faulted buildings", () => {
    expect(shouldShowStatusOverlay(createBuilding({ type: "smelter", faulted: true, load: OVERLOAD_THRESHOLD }))).toBe(false);
  });
});

describe("syncFaultOverlay", () => {
  it("should not create overlay and should destroy existing when building.faulted=false", () => {
    resetGraphicsCounter();
    const createG = () => createMockGraphics();
    const map: FaultOverlayMap = new Map();
    
    // First create a faulted building overlay
    syncFaultOverlay(createG, map, createBuilding({ id: "f1", faulted: true }), 100, 200, false, 25);
    expect(map.size).toBe(1);
    const initialCount = getGraphicsCallCount();
    
    // Now call with faulted=false - should destroy and remove
    syncFaultOverlay(createG, map, createBuilding({ id: "f1", faulted: false }), 100, 200, false, 25);
    expect(map.size).toBe(0);
    expect(getGraphicsCallCount()).toBe(initialCount); // No new graphics created
  });

  it("should set overlay.x/y and draw elevated red (#EF4444) fault triangle at local (0, -28) for non-hub when faulted=true", () => {
    const createG = () => createMockGraphics();
    const map: FaultOverlayMap = new Map();
    syncFaultOverlay(createG, map, createBuilding({ id: "f1", faulted: true }), 100, 200, false, 25);
    const o = map.get("f1"); expect(o).toBeDefined();
    expect(o?.setDepth).toHaveBeenCalledWith(STATUS_DEPTH + 2);
    expect(o?.clear).toHaveBeenCalled();
    expect(o?.fillStyle).toHaveBeenCalledWith(0xef4444, expect.any(Number));
    expect(o?.moveTo).toHaveBeenCalledWith(-9, -21);
    expect(o?.fillRect).toHaveBeenCalledWith(-1.5, -32, 3, 6);
  });

  it("should draw elevated red fault badge at local (0, -48) for hub and pulse across ticks", () => {
    const createG = () => createMockGraphics();
    const map: FaultOverlayMap = new Map();
    syncFaultOverlay(createG, map, createBuilding({ id: "fh", type: "hub", faulted: true }), 160, 160, true, 15);
    expect(map.get("fh")?.clear).toHaveBeenCalled();
    expect(map.get("fh")?.moveTo).toHaveBeenCalledWith(-9, -41);
    syncFaultOverlay(createG, map, createBuilding({ id: "fb", faulted: true }), 160, 160, false, 45);
    expect(map.get("fb")?.clear).toHaveBeenCalled();
    expect(map.get("fb")?.fillStyle).toHaveBeenCalledWith(0xef4444, expect.any(Number));
  });

  it("should reuse existing overlay", () => {
    resetGraphicsCounter();
    const createG = () => createMockGraphics();
    const map: FaultOverlayMap = new Map();
    syncFaultOverlay(createG, map, createBuilding({ id: "r", faulted: true }), 160, 160, false, 25);
    const count1 = getGraphicsCallCount();
    syncFaultOverlay(createG, map, createBuilding({ id: "r", faulted: true }), 180, 180, false, 25);
    expect(map.size).toBe(1);
    expect(getGraphicsCallCount()).toBe(count1); // No new graphics
  });
});

describe("syncDepletedOverlay", () => {
  it("should set overlay.x/y to tile center and draw elevated neutral slate (#94A3B8) badge at local (0, -26)", () => {
    const createG = () => createMockGraphics();
    const map: DepletedOverlayMap = new Map();
    syncDepletedOverlay(createG, map, "d1", 5, 7, true);
    const o = map.get("d1"); expect(o).toBeDefined();
    expect(o?.setDepth).toHaveBeenCalledWith(STATUS_DEPTH);
    expect(o?.fillStyle).toHaveBeenCalledWith(0x1e242e, 0.94);
    expect(o?.fillCircle).toHaveBeenCalledWith(0, -26, 9);
    expect(o?.lineStyle).toHaveBeenCalledWith(1.5, 0x94a3b8, 1);
    expect(o?.strokeCircle).toHaveBeenCalledWith(0, -26, 9);
    expect(o?.moveTo).toHaveBeenCalledWith(0, -31);
  });

  it("should remove overlay and call destroy when isDepleted=false", () => {
    const createG = () => createMockGraphics();
    const map: DepletedOverlayMap = new Map();
    syncDepletedOverlay(createG, map, "d2", 5, 7, true);
    const o = map.get("d2"); expect(o).toBeDefined();
    syncDepletedOverlay(createG, map, "d2", 5, 7, false);
    expect(map.has("d2")).toBe(false); expect(o?.destroy).toHaveBeenCalled();
  });
});

describe("syncBuildingStatusOverlay", () => {
  it("should create/remove overlay based on shouldShowStatusOverlay", () => {
    const createG = () => createMockGraphics();
    const map: StatusOverlayMap = new Map();
    const b = createBuilding({ id: "s1", recipeId: "iron_plate" });
    syncBuildingStatusOverlay(createG, map, b, 160, 160);
    expect(map.has("s1")).toBe(true);
    b.recipeId = undefined; b.craftProgress = 0; b.blockedTicks = 0;
    syncBuildingStatusOverlay(createG, map, b, 160, 160);
    expect(map.has("s1")).toBe(false);
  });

  it("should draw progress bar, material indicator, and elevated amber (#F59E0B) jam || badge", () => {
    const createG = () => createMockGraphics();
    const map: StatusOverlayMap = new Map();
    syncBuildingStatusOverlay(createG, map, createBuilding({ id: "sd", recipeId: "iron_plate", craftProgress: 30 }), 160, 160);
    expect(map.get("sd")?.setDepth).toHaveBeenCalledWith(STATUS_DEPTH + 1);
    expect(map.get("sd")?.fillRect).toHaveBeenCalled(); expect(map.get("sd")?.fillCircle).toHaveBeenCalled();
    syncBuildingStatusOverlay(createG, map, createBuilding({ id: "sb", blockedTicks: BLOCKED_TICKS_THRESHOLD }), 160, 160);
    const jamOverlay = map.get("sb")!;
    expect(jamOverlay.fillStyle).toHaveBeenCalledWith(0xf59e0b, 0.96);
    expect(jamOverlay.fillCircle).toHaveBeenCalledWith(0, -26, 8);
    expect(jamOverlay.fillRect).toHaveBeenCalledWith(-3.5, -30, 2.5, 8);
    expect(jamOverlay.fillRect).toHaveBeenCalledWith(1, -30, 2.5, 8);
  });

  it("should render unpaired underground_belt indicator when isUnpairedUnderground=true", () => {
    const createG = () => createMockGraphics();
    const map: StatusOverlayMap = new Map();
    const ug = createBuilding({ id: "ug1", type: "underground_belt", undergroundMode: "in" });
    expect(shouldShowStatusOverlay(ug, false)).toBe(false);
    expect(shouldShowStatusOverlay(ug, true)).toBe(true);
    syncBuildingStatusOverlay(createG, map, ug, 160, 160, { isUnpairedUnderground: true });
    const o = map.get("ug1");
    expect(o).toBeDefined();
    expect(o?.strokeCircle).toHaveBeenCalledWith(0, -20, 6);
  });

  it("should draw compact amber high-load warning bar at y=8 for non-faulted building at warning load", () => {
    const createG = () => createMockGraphics();
    const map: StatusOverlayMap = new Map();
    const b = createBuilding({ id: "sw", type: "smelter", load: OVERLOAD_THRESHOLD * HIGH_LOAD_WARNING_RATIO });
    syncBuildingStatusOverlay(createG, map, b, 160, 160);

    const o = map.get("sw");
    expect(o).toBeDefined();

    const fillRectCalls = (o?.fillRect as unknown as { mock: { calls: number[][] } }).mock.calls;
    // Dark gray background bar: width 24, height 3, at y = 8
    expect(fillRectCalls).toContainEqual([-12, 8, 24, 3]);
    // Amber fill up to load ratio (0.6 of threshold -> 0.6 of bar width)
    expect(fillRectCalls).toContainEqual([-12, 8, 24 * 0.6, 3]);

    const strokeRectCalls = (o?.strokeRect as unknown as { mock: { calls: number[][] } }).mock.calls;
    // Outline border around the full warning bar
    expect(strokeRectCalls).toContainEqual([-12, 8, 24, 3]);

    const fillStyleCalls = (o?.fillStyle as unknown as { mock: { calls: [number, number][] } }).mock.calls;
    const amberColor = parseInt(SHADING_PALETTE.alertAmber.hex.substring(1), 16);
    const darkGrayColor = 0x333333;
    expect(fillStyleCalls).toContainEqual([darkGrayColor, 1]);
    expect(fillStyleCalls).toContainEqual([amberColor, 1]);
  });

  it("should clamp warning bar fill to full width when load exceeds OVERLOAD_THRESHOLD", () => {
    const createG = () => createMockGraphics();
    const map: StatusOverlayMap = new Map();
    const b = createBuilding({ id: "sc", type: "smelter", load: OVERLOAD_THRESHOLD * 2 });
    syncBuildingStatusOverlay(createG, map, b, 160, 160);

    const o = map.get("sc");
    const fillRectCalls = (o?.fillRect as unknown as { mock: { calls: number[][] } }).mock.calls;
    expect(fillRectCalls).toContainEqual([-12, 8, 24 * 1, 3]);
  });

  it("should not draw high-load warning bar for faulted buildings", () => {
    const createG = () => createMockGraphics();
    const map: StatusOverlayMap = new Map();
    const b = createBuilding({ id: "sf", type: "smelter", faulted: true, load: OVERLOAD_THRESHOLD });
    syncBuildingStatusOverlay(createG, map, b, 160, 160);

    expect(map.has("sf")).toBe(false);
  });
});

describe("syncItemShadow", () => {
  it("should set shadow.x/y, depth, and draw elliptical shadow at local (0, 0)", () => {
    const createG = () => createMockGraphics();
    const map: ItemShadowMap = new Map();
    syncItemShadow(createG, map, "b1_item_0", 150, 200, 0.58, 5);
    const s = map.get("b1_item_0"); expect(s).toBeDefined();
    expect(s?.fillEllipse).toHaveBeenCalled(); expect(s?.setDepth).toHaveBeenCalledWith(5);
  });

  it("should follow key convention ${building.id}_item_${index} and reuse, scaling alpha by 0.38 * alpha", () => {
    resetGraphicsCounter();
    const createG = () => createMockGraphics();
    const map: ItemShadowMap = new Map();
    syncItemShadow(createG, map, "tb_123_item_5", 150, 200, 0.58, 0, 0.5);
    expect(map.has("tb_123_item_5")).toBe(true);
    const s = map.get("tb_123_item_5")!;
    expect(s.fillStyle).toHaveBeenCalledWith(expect.any(Number), expect.closeTo(0.19, 5));
    const count1 = getGraphicsCallCount();
    syncItemShadow(createG, map, "tb_123_item_5", 180, 220, 0.58, 0);
    expect(map.size).toBe(1);
    expect(getGraphicsCallCount()).toBe(count1);
  });
});

describe("ParticlePool cap, cleanup & hub sparkle depth", () => {
  it("enforces maxParticles cap, reuses expired slots, emits hub sparkles in front of hub, and cleans up on destroy", () => {
    const created: Graphics[] = [];
    const pool = new ParticlePool(() => {
      const g = createMockGraphics();
      created.push(g);
      return g;
    }, 3);

    expect(pool.spawn("smoke", 10, 10, 600)).toBe(true);
    expect(pool.spawn("steam", 20, 20, 600)).toBe(true);
    expect(pool.spawn("sparkle", 30, 30, 600)).toBe(true);
    expect(pool.spawn("smoke", 40, 40, 600)).toBe(false); // Capped at 3
    expect(pool.getPoolSize()).toBe(3);
    expect(pool.getActiveCount()).toBe(3);

    // Advance past maxAge -> slots expire & deactivate
    pool.update(35);
    expect(pool.getActiveCount()).toBe(0);

    // Emit hub delivery sparkles via emitForWorld -> depth is getHubDepth + 2
    const w = createTestWorld(1, null, null, null);
    w.tick = 0;
    pool.emitForWorld(w);
    w.tick = 1;
    w.delivered = { iron_plate: 5 };
    pool.emitForWorld(w);
    expect(pool.getActiveCount()).toBe(3);
    expect(created[0]?.setDepth).toHaveBeenCalledWith(getHubDepth(w.hubOrigin.x, w.hubOrigin.y) + 2);

    pool.destroy();
    expect(pool.getPoolSize()).toBe(0);
    expect(created[0]?.destroy).toHaveBeenCalled();
  });

  it("uses DEFAULT_MAX_PARTICLES = 160, isolates wall-clock vs sim particles with gravity, and safely renders dust/spark/ring/beam", () => {
    expect(DEFAULT_MAX_PARTICLES).toBe(160);
    const created: Graphics[] = [];
    const pool = new ParticlePool(() => {
      const g = createMockGraphics();
      created.push(g);
      return g;
    });

    expect(pool.spawn("smoke", 10, 10, 600, { timeMode: "sim", maxAge: 10 })).toBe(true);
    expect(
      pool.spawn("dust", 50, 50, 600, {
        vx: 1,
        vy: -2,
        gravity: 0.5,
        maxAge: 10,
        timeMode: "wall",
      })
    ).toBe(true);
    expect(pool.spawn("spark", 60, 60, 600, { timeMode: "wall", maxAge: 10 })).toBe(true);
    expect(pool.spawn("ring", 70, 70, 600, { timeMode: "wall", size: 4, endSize: 18, maxAge: 10 })).toBe(true);
    expect(pool.spawn("beam", 80, 80, 600, { timeMode: "wall", maxAge: 10 })).toBe(true);
    expect(pool.getActiveCount()).toBe(5);

    // Sim update(5) advances ONLY sim particle (not wall particles)
    pool.update(5);
    expect(created[1]?.x).toBe(50);
    expect(created[1]?.y).toBe(50);

    // Wall-clock update advances wall particles (including gravity) even when sim is paused
    pool.updateWallClock(1000 / 60); // 1 frame
    expect(created[0]?.x).toBeCloseTo(10 + 0.25 * 5, 5); // sim untouched by wall clock
    expect(created[1]?.x).toBeCloseTo(51, 4);
    expect(created[1]?.y).toBeCloseTo(48.5, 4); // vy = -2 + 0.5 = -1.5 -> y = 50 - 1.5
    expect(created[3]?.strokeCircle).toHaveBeenCalled();
    expect(created[4]?.fillRect).toHaveBeenCalled();

    // Shared render(graphics) works even when graphics lacks lineStyle / strokeCircle
    const minimalGraphics = {
      clear: vi.fn(),
      fillStyle: vi.fn(),
      fillRect: vi.fn(),
      fillCircle: vi.fn(),
    } as unknown as Graphics;
    expect(() => pool.render(minimalGraphics)).not.toThrow();

    // Advance past maxAge for wall particles -> expire cleanly while sim particle remains until update(6)
    pool.updateWallClock(200);
    expect(pool.getActiveCount()).toBe(1);
    pool.update(6);
    expect(pool.getActiveCount()).toBe(0);
  });
});

describe("Constants", () => {
  it("TILE_SIZE should be 32", () => { expect(TILE_SIZE).toBe(32); });
  it("BLOCKED_TICKS_THRESHOLD should be 10", () => { expect(BLOCKED_TICKS_THRESHOLD).toBe(10); });
});
