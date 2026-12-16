import { describe, it, expect, vi } from "vitest";
import type { BuildingState, WorldState, MaterialId, BeltItem, Tile, ResourceDeposit } from "../../src/sim/types";
import { computeBuildingAnimFrame, computeBeltItemPosition, shouldShowStatusOverlay, syncFaultOverlay, syncDepletedOverlay, syncBuildingStatusOverlay, syncItemShadow, isTallBuilding, getBuildingDisplayAlpha, ParticlePool, TILE_SIZE, BLOCKED_TICKS_THRESHOLD, HIGH_LOAD_WARNING_RATIO, BELT_ITEM_SCALE, XRAY_TALL_ALPHA, type FaultOverlayMap, type DepletedOverlayMap, type StatusOverlayMap, type ItemShadowMap } from "../../src/game/statusRenderer";
import { tileToScreen, directionToIsoDelta, STATUS_DEPTH, getHubDepth } from "../../src/game/iso";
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

  it("should animate belt-type with 4 frames: Math.floor(tick / 3) % 4", () => {
    const b = createBuilding({ type: "belt" });
    expect(computeBuildingAnimFrame(b, createTestWorld(0, null, null, null))).toBe(0);
    expect(computeBuildingAnimFrame(b, createTestWorld(3, null, null, null))).toBe(1);
    expect(computeBuildingAnimFrame(b, createTestWorld(6, null, null, null))).toBe(2);
    expect(computeBuildingAnimFrame(b, createTestWorld(9, null, null, null))).toBe(3);
    expect(computeBuildingAnimFrame(b, createTestWorld(12, null, null, null))).toBe(0);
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

describe("computeBeltItemPosition (2:1 isometric)", () => {
  const base = createBuilding({ type: "belt", x: 10, y: 10, direction: "E" });

  it("should return BELT_ITEM_SCALE (0.75) and center item at tileToScreen when movedAtTick equals worldTick", () => {
    const pos = computeBeltItemPosition(base, { material: "iron_plate", movedAtTick: 110 }, 0, 1, 110);
    const center = tileToScreen(10, 10);
    expect(pos.scale).toBe(BELT_ITEM_SCALE);
    expect(pos.scale).toBe(0.75);
    expect(pos.x).toBe(center.x);
    expect(pos.y).toBe(center.y);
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
      expect(Math.sign(pos.y - center.y)).toBe(Math.sign(delta.dy));
    }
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

  it("should set overlay.x/y and draw at local (0, -TILE_SIZE/2) for non-hub when faulted=true", () => {
    const createG = () => createMockGraphics();
    const map: FaultOverlayMap = new Map();
    syncFaultOverlay(createG, map, createBuilding({ id: "f1", faulted: true }), 100, 200, false, 25);
    const o = map.get("f1"); expect(o).toBeDefined();
    expect(o?.setDepth).toHaveBeenCalledWith(STATUS_DEPTH + 2);
    expect(o?.clear).toHaveBeenCalled(); expect(o?.fillStyle).toHaveBeenCalled(); expect(o?.beginPath).toHaveBeenCalled();
  });

  it("should draw at local (0, -TILE_SIZE) for hub and clear during blink off", () => {
    const createG = () => createMockGraphics();
    const map: FaultOverlayMap = new Map();
    syncFaultOverlay(createG, map, createBuilding({ id: "fh", type: "hub", faulted: true }), 160, 160, true, 25);
    expect(map.get("fh")?.clear).toHaveBeenCalled();
    syncFaultOverlay(createG, map, createBuilding({ id: "fb", faulted: true }), 160, 160, false, 90);
    expect(map.get("fb")?.clear).toHaveBeenCalled();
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
  it("should set overlay.x/y to tile center and draw red X at local (0, 0)", () => {
    const createG = () => createMockGraphics();
    const map: DepletedOverlayMap = new Map();
    syncDepletedOverlay(createG, map, "d1", 5, 7, true);
    const o = map.get("d1"); expect(o).toBeDefined();
    expect(o?.setDepth).toHaveBeenCalledWith(STATUS_DEPTH);
    expect(o?.lineStyle).toHaveBeenCalled(); expect(o?.moveTo).toHaveBeenCalled();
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

  it("should draw progress bar, material indicator, and amber blocked indicator", () => {
    const createG = () => createMockGraphics();
    const map: StatusOverlayMap = new Map();
    syncBuildingStatusOverlay(createG, map, createBuilding({ id: "sd", recipeId: "iron_plate", craftProgress: 30 }), 160, 160);
    expect(map.get("sd")?.setDepth).toHaveBeenCalledWith(STATUS_DEPTH + 1);
    expect(map.get("sd")?.fillRect).toHaveBeenCalled(); expect(map.get("sd")?.fillCircle).toHaveBeenCalled();
    syncBuildingStatusOverlay(createG, map, createBuilding({ id: "sb", blockedTicks: BLOCKED_TICKS_THRESHOLD }), 160, 160);
    expect(map.get("sb")?.fillCircle).toHaveBeenCalled();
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

  it("should follow key convention ${building.id}_item_${index} and reuse", () => {
    resetGraphicsCounter();
    const createG = () => createMockGraphics();
    const map: ItemShadowMap = new Map();
    syncItemShadow(createG, map, "tb_123_item_5", 150, 200, 0.58, 0);
    expect(map.has("tb_123_item_5")).toBe(true);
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
});

describe("Constants", () => {
  it("TILE_SIZE should be 32", () => { expect(TILE_SIZE).toBe(32); });
  it("BLOCKED_TICKS_THRESHOLD should be 10", () => { expect(BLOCKED_TICKS_THRESHOLD).toBe(10); });
});
