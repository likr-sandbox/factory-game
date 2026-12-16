import { describe, it, expect, vi, beforeEach, type MockInstance } from "vitest";
import type { GameObjects } from "phaser";
import type { BuildingState, BuildingType, Direction, WorldState } from "../../src/sim/types";
import { createWorld } from "../../src/sim/world";
import {
  PlacementEffectsController,
  AI_BEAM_DURATION_MS,
  AI_CYAN_COLOR,
  AI_DROP_DURATION_MS,
  AMBER_ACCENT_COLOR,
  DROP_OFFSET_Y,
  MANUAL_PLACE_DURATION_MS,
  computeAiStaggerMs,
  sortAiCascadeEntries,
} from "../../src/game/placementEffects";
import {
  DEFAULT_MAX_PARTICLES,
  ParticlePool,
} from "../../src/game/statusRenderer";
import { tileToScreen } from "../../src/game/iso";
import type { SoundEffect } from "../../src/game/audio";

type Graphics = GameObjects.Graphics;

function makeMockGraphics(): Graphics {
  return {
    x: 0,
    y: 0,
    clear: vi.fn(),
    setDepth: vi.fn(),
    setVisible: vi.fn(),
    lineStyle: vi.fn(),
    fillStyle: vi.fn(),
    fillRect: vi.fn(),
    fillCircle: vi.fn(),
    strokeCircle: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    fillPath: vi.fn(),
    strokePath: vi.fn(),
    destroy: vi.fn(),
  } as unknown as Graphics;
}

function makeBuilding(
  id: string,
  x: number,
  y: number,
  type: BuildingType = "belt",
  direction: Direction = "E"
): BuildingState {
  return {
    id,
    type,
    x,
    y,
    direction,
    inputBuffer: {},
    outputBuffer: {},
    craftProgress: 0,
    faulted: false,
    load: 0,
    beltItems: [],
    lastSentTick: -1,
    idleTicks: 0,
    blockedTicks: 0,
    roundRobinIndex: 0,
  };
}

function makeWorld(buildings: Record<string, BuildingState>, tick = 0): WorldState {
  const world = createWorld(1);
  world.tick = tick;
  world.buildings = { ...buildings };
  return world;
}

describe("PlacementEffectsController", () => {
  let pool: ParticlePool;
  let spawnSpy: MockInstance<ParticlePool["spawn"]>;
  let playSfx: ReturnType<typeof vi.fn<(effect: SoundEffect) => void>>;
  let controller: PlacementEffectsController;

  beforeEach(() => {
    pool = new ParticlePool(() => makeMockGraphics());
    spawnSpy = vi.spyOn(pool, "spawn");
    playSfx = vi.fn<(effect: SoundEffect) => void>();
    controller = new PlacementEffectsController({
      particlePool: pool,
      playSfx,
    });
  });

  describe("baseline & reset contract", () => {
    it("records initial world on first sync() without spawning animations or particles", () => {
      const world = makeWorld({
        b1: makeBuilding("b1", 5, 5, "belt"),
        b2: makeBuilding("b2", 6, 5, "smelter"),
      });

      expect(controller.isInitialized()).toBe(false);
      controller.sync(world, 1000);

      expect(controller.isInitialized()).toBe(true);
      expect(controller.getKnownBuildingCount()).toBe(2);
      expect(controller.getActiveAnimationCount()).toBe(0);
      expect(controller.getBuildingOverride("b1", 1000)).toBeNull();
      expect(controller.getBuildingOverride("b2", 1000)).toBeNull();
      expect(spawnSpy).not.toHaveBeenCalled();
      expect(playSfx).not.toHaveBeenCalled();
    });

    it("reset() clears baseline/animations/source so next sync() acts as fresh baseline", () => {
      const w1 = makeWorld({ b1: makeBuilding("b1", 5, 5) });
      controller.sync(w1, 1000);

      const w2 = makeWorld({
        b1: makeBuilding("b1", 5, 5),
        b2: makeBuilding("b2", 6, 5),
      });
      controller.sync(w2, 1010);
      expect(controller.getActiveAnimationCount()).toBe(1);

      controller.markNextSyncEffectSource("ai");
      controller.reset();

      expect(controller.isInitialized()).toBe(false);
      expect(controller.getKnownBuildingCount()).toBe(0);
      expect(controller.getActiveAnimationCount()).toBe(0);
      expect(controller.getNextSyncEffectSource()).toBe("manual");

      // Re-syncing a new world after reset (analogous to setContext) spawns zero animations
      const w3 = makeWorld({ b10: makeBuilding("b10", 12, 12, "miner") });
      controller.sync(w3, 2000);
      expect(controller.isInitialized()).toBe(true);
      expect(controller.getActiveAnimationCount()).toBe(0);
      expect(spawnSpy).not.toHaveBeenCalled();
    });
  });

  describe("diff detection & effect source consumption", () => {
    it("detects new place, same-tile replace, cached-coord demolish, and ignores unchanged buildings", () => {
      const b1 = makeBuilding("b1", 4, 4, "belt");
      const b2 = makeBuilding("b2", 5, 4, "belt");
      const b3 = makeBuilding("b3", 6, 4, "miner");
      controller.sync(makeWorld({ b1, b2, b3 }), 1000);

      // Zero-diff sync produces no animations
      controller.sync(makeWorld({ b1, b2, b3 }), 1050);
      expect(controller.getActiveAnimationCount()).toBe(0);
      expect(spawnSpy).not.toHaveBeenCalled();

      // b1 unchanged, b2 replaced at (5,4) by b4, b3 demolished at (6,4), b5 placed at (7,4)
      const b4 = makeBuilding("b4", 5, 4, "smelter");
      const b5 = makeBuilding("b5", 7, 4, "assembler");
      controller.sync(makeWorld({ b1, b4, b5 }), 1100);

      expect(controller.getActiveAnimationCount()).toBe(2);
      const anims = controller.getActiveAnimations();
      expect(anims.has("b1")).toBe(false);
      expect(anims.get("b4")?.kind).toBe("replace");
      expect(anims.get("b5")?.kind).toBe("place");

      // Demolish spawns ring + rubble at cached (6,4) screen position immediately
      const demolishPos = tileToScreen(6, 4);
      const ringCall = spawnSpy.mock.calls.find((c) => c[0] === "ring");
      expect(ringCall?.[1]).toBe(demolishPos.x);
      expect(ringCall?.[2]).toBe(demolishPos.y);
      expect(ringCall?.[4]).toMatchObject({
        size: 16,
        endSize: 3,
        color: 0xd9303e,
        timeMode: "wall",
      });
      // 1 ring + 5 rubble particles (3 dust + 2 spark) for demolish
      expect(spawnSpy).toHaveBeenCalledTimes(6);
    });

    it("unconditionally consumes and resets markNextSyncEffectSource('ai') on a zero-diff sync()", () => {
      const b1 = makeBuilding("b1", 4, 4, "belt");
      controller.sync(makeWorld({ b1 }), 1000);

      // Zero-diff WebMCP tool (e.g., unlock_tech, rotate_building, repair_all) marks AI
      controller.markNextSyncEffectSource("ai");
      expect(controller.getNextSyncEffectSource()).toBe("ai");

      controller.sync(makeWorld({ b1 }), 1050);
      expect(controller.getNextSyncEffectSource()).toBe("manual");
      expect(controller.getActiveAnimationCount()).toBe(0);

      // Subsequent manual placement must run as "manual", not leaked "ai"
      const b2 = makeBuilding("b2", 8, 8, "smelter");
      controller.sync(makeWorld({ b1, b2 }), 1100);

      expect(controller.getActiveAnimations().get("b2")?.source).toBe("manual");
      controller.update(1500);
      expect(playSfx).not.toHaveBeenCalledWith("ai_place");
      expect(playSfx).not.toHaveBeenCalledWith("ai_batch_complete");
    });
  });

  describe("manual drop, squash, and particle impact", () => {
    it("animates drop (-18 -> 0), squash & settle, and spawns amber ring + dust/spark at impact", () => {
      const b0 = makeBuilding("b0", 2, 2, "belt");
      controller.sync(makeWorld({ b0 }), 1000);

      const b1 = makeBuilding("b1", 5, 5, "belt");
      const b2 = makeBuilding("b2", 6, 5, "belt");
      controller.sync(makeWorld({ b0, b1, b2 }), 2000);

      // Start (progress = 0): offsetY = -18, scale = (0.94, 1.06), alpha = 0.7
      const startOv = controller.getBuildingOverride("b1", 2000)!;
      expect(startOv.offsetY).toBeCloseTo(DROP_OFFSET_Y, 5);
      expect(startOv.scaleX).toBeCloseTo(0.94, 5);
      expect(startOv.scaleY).toBeCloseTo(1.06, 5);
      expect(startOv.alpha).toBeCloseTo(0.7, 5);
      expect(startOv.tint).toBeUndefined();

      // Before 55% (< 110ms): still dropping, no impact particles spawned yet
      controller.update(2080);
      expect(spawnSpy).not.toHaveBeenCalled();

      // At 55% (110ms of 200ms): squash begins (1.14, 0.86) and impact ring + dust spawn
      controller.update(2110);
      const impactOv = controller.getBuildingOverride("b1", 2110)!;
      expect(impactOv.offsetY).toBe(0);
      expect(impactOv.scaleX).toBeCloseTo(1.14, 5);
      expect(impactOv.scaleY).toBeCloseTo(0.86, 5);
      expect(impactOv.alpha).toBe(1);

      const ringCalls = spawnSpy.mock.calls.filter((c) => c[0] === "ring");
      const dustCalls = spawnSpy.mock.calls.filter((c) => c[0] === "dust");
      expect(ringCalls).toHaveLength(2);
      expect(ringCalls[0]?.[4]).toMatchObject({
        color: AMBER_ACCENT_COLOR,
        timeMode: "wall",
      });
      expect(dustCalls).toHaveLength(10); // 5 dust per building
      expect(dustCalls[0]?.[4]?.timeMode).toBe("wall");

      // Replace spawns "spark" instead of "dust"
      spawnSpy.mockClear();
      const b2Replaced = makeBuilding("b2_new", 6, 5, "smelter");
      controller.reset();
      controller.sync(makeWorld({ b0, b2 }), 3000);
      controller.sync(makeWorld({ b0, b2_new: b2Replaced }), 3100);
      controller.update(3100 + MANUAL_PLACE_DURATION_MS * 0.6);
      const sparkCalls = spawnSpy.mock.calls.filter((c) => c[0] === "spark");
      expect(sparkCalls).toHaveLength(5);
      expect(sparkCalls[0]?.[4]).toMatchObject({
        color: AMBER_ACCENT_COLOR,
        timeMode: "wall",
      });

      // After full duration (>= 200ms): animation completes and override returns null
      controller.update(3100 + MANUAL_PLACE_DURATION_MS);
      expect(controller.getActiveAnimationCount()).toBe(0);
      expect(controller.getBuildingOverride("b2_new", 3100 + MANUAL_PLACE_DURATION_MS)).toBeNull();
    });
  });

  describe("AI cascade sorting, stagger clamping, holograms, beam & SFX", () => {
    it("clamps stagger duration to [24ms, 48ms] and sorts upstream-to-downstream", () => {
      expect(computeAiStaggerMs(1)).toBe(48);
      expect(computeAiStaggerMs(10)).toBe(48);
      expect(computeAiStaggerMs(20)).toBe(45);
      expect(computeAiStaggerMs(50)).toBe(24);
      expect(computeAiStaggerMs(200)).toBe(24);

      const sorted = sortAiCascadeEntries([
        { id: "c", x: 5, y: 5 },
        { id: "a", x: 4, y: 2 },
        { id: "b", x: 3, y: 3 },
        { id: "d", x: 4, y: 2 },
      ]);
      expect(sorted.map((e) => e.id)).toEqual(["a", "d", "b", "c"]);
    });

    it("hides delayed sprites behind cyan wireframe holograms, spawns landing beam + double ring, and triggers AI SFX", () => {
      const b0 = makeBuilding("b0", 1, 1);
      controller.sync(makeWorld({ b0 }), 1000);

      controller.markNextSyncEffectSource("ai");
      const bLate = makeBuilding("bLate", 8, 8, "assembler");
      const bEarly = makeBuilding("bEarly", 3, 3, "belt");
      controller.sync(makeWorld({ b0, bLate, bEarly }), 5000);

      const stagger = computeAiStaggerMs(2); // 48ms
      expect(controller.getActiveAnimations().get("bEarly")?.delayMs).toBe(0);
      expect(controller.getActiveAnimations().get("bLate")?.delayMs).toBe(stagger);

      // At t = 5000ms: bEarly begins dropping with cyan tint, bLate waits hidden (alpha = 0)
      const earlyOv = controller.getBuildingOverride("bEarly", 5000)!;
      expect(earlyOv.alpha).toBeCloseTo(0.7, 5);
      expect(earlyOv.tint).toBe(AI_CYAN_COLOR);

      const lateOv = controller.getBuildingOverride("bLate", 5000)!;
      expect(lateOv).toEqual({ offsetY: 0, scaleX: 1, scaleY: 1, alpha: 0 });

      // renderHolograms draws wireframe diamond + scanline for waiting bLate
      const holoGfx = makeMockGraphics();
      controller.renderHolograms(holoGfx, 5010);
      expect(holoGfx.fillStyle).toHaveBeenCalledWith(AI_CYAN_COLOR, 0.12);
      expect(holoGfx.lineStyle).toHaveBeenCalledWith(1.5, AI_CYAN_COLOR, 0.85);
      expect(holoGfx.lineStyle).toHaveBeenCalledWith(2, 0x93e2ff, 0.9);
      expect(holoGfx.setVisible).toHaveBeenCalledWith(true);

      // Update at t = 5000ms: bEarly lands -> beam + 2 rings + 4 sparks + ai_place SFX
      controller.update(5000);
      expect(playSfx).toHaveBeenCalledTimes(1);
      expect(playSfx).toHaveBeenLastCalledWith("ai_place");
      expect(spawnSpy.mock.calls.filter((c) => c[0] === "beam")).toHaveLength(1);
      expect(spawnSpy.mock.calls.filter((c) => c[0] === "ring")).toHaveLength(2);
      expect(spawnSpy.mock.calls.filter((c) => c[0] === "spark")).toHaveLength(4);

      const beamCall = spawnSpy.mock.calls.find((c) => c[0] === "beam")!;
      expect(beamCall[4]).toMatchObject({
        color: AI_CYAN_COLOR,
        timeMode: "wall",
      });
      expect(beamCall[4]?.maxAge).toBeCloseTo(AI_BEAM_DURATION_MS / (1000 / 60), 4);

      // Advance past stagger (5000 + 48ms): bLate lands, no holograms remain
      spawnSpy.mockClear();
      controller.update(5000 + stagger);
      expect(playSfx).toHaveBeenCalledTimes(2);
      expect(playSfx).toHaveBeenLastCalledWith("ai_place");
      expect(spawnSpy.mock.calls.filter((c) => c[0] === "beam")).toHaveLength(1);
      expect(spawnSpy.mock.calls.filter((c) => c[0] === "ring")).toHaveLength(2);

      const holoGfxAfter = makeMockGraphics();
      controller.renderHolograms(holoGfxAfter, 5000 + stagger);
      expect(holoGfxAfter.setVisible).toHaveBeenCalledWith(false);

      // Once all N >= 2 buildings finish drop duration -> ai_batch_complete fires
      controller.update(5000 + stagger + AI_DROP_DURATION_MS);
      expect(controller.getActiveAnimationCount()).toBe(0);
      expect(playSfx).toHaveBeenCalledWith("ai_batch_complete");
    });

    it("does NOT play ai_batch_complete when AI places a single building (N === 1)", () => {
      const b0 = makeBuilding("b0", 1, 1);
      controller.sync(makeWorld({ b0 }), 1000);

      controller.markNextSyncEffectSource("ai");
      controller.sync(makeWorld({ b0, b1: makeBuilding("b1", 3, 3) }), 2000);
      controller.update(2000);
      controller.update(2000 + AI_DROP_DURATION_MS + 10);

      expect(playSfx).toHaveBeenCalledWith("ai_place");
      expect(playSfx).not.toHaveBeenCalledWith("ai_batch_complete");
    });
  });
});

describe("Wall-clock ParticlePool", () => {
  it("uses DEFAULT_MAX_PARTICLES = 160 and advances wall particles with gravity even at 0x pause", () => {
    expect(DEFAULT_MAX_PARTICLES).toBe(160);
    const graphics: Graphics[] = [];
    const pool = new ParticlePool(() => {
      const g = makeMockGraphics();
      graphics.push(g);
      return g;
    });

    // Fill up to 160 particles; 161st is rejected
    for (let i = 0; i < DEFAULT_MAX_PARTICLES; i++) {
      expect(pool.spawn("dust", i, 0, 10, { timeMode: "wall", maxAge: 20 })).toBe(true);
    }
    expect(pool.getPoolSize()).toBe(160);
    expect(pool.spawn("dust", 999, 0, 10, { timeMode: "wall" })).toBe(false);

    // Reset and test sim vs wall isolation
    pool.reset();
    graphics.length = 0;
    const pool2 = new ParticlePool(() => {
      const g = makeMockGraphics();
      graphics.push(g);
      return g;
    });

    pool2.spawn("smoke", 10, 20, 100, {
      vx: 2,
      vy: 0,
      gravity: 0,
      maxAge: 10,
      timeMode: "sim",
    });
    pool2.spawn("dust", 50, 100, 100, {
      vx: 1,
      vy: -2,
      gravity: 0.4,
      maxAge: 10,
      timeMode: "wall",
    });

    // Invalid/zero wall dtMs does nothing
    pool2.updateWallClock(0);
    pool2.updateWallClock(-16);
    pool2.updateWallClock(Number.NaN);
    expect(graphics[1]!.x).toBe(50);
    expect(graphics[1]!.y).toBe(100);

    // Advance 2 wall frames (33.333ms) without stepping sim (0x pause)
    pool2.updateWallClock(1000 / 30);
    // Sim particle must remain frozen
    expect(graphics[0]!.x).toBe(10);
    expect(graphics[0]!.y).toBe(20);
    // Wall particle advances by dt=2 with gravity: vy = -2 + 0.4*2 = -1.2, y = 100 + (-1.2)*2 = 97.6
    expect(graphics[1]!.x).toBeCloseTo(52, 4);
    expect(graphics[1]!.y).toBeCloseTo(97.6, 4);

    // Stepping sim advances only sim particle
    pool2.update(1);
    expect(graphics[0]!.x).toBeCloseTo(12, 5);
    expect(graphics[1]!.x).toBeCloseTo(52, 4);

    pool2.destroy();
  });
});
