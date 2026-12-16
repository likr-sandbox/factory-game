import { describe, it, expect, beforeEach } from "vitest";
import { createWorld } from "../../src/sim/world";
import { placeBuilding, placeBeltLine, removeArea, setRecipe, rotateBuilding, batchActions, unlockTechAction, repairAllBuildings } from "../../src/sim/actions";
import { isBuildingUnlocked, isRecipeUnlocked, unlockTech, type TechId } from "../../src/sim/progression";
import { grantTestStockpile } from "../helpers";
import type { WorldState, Direction, BatchActionItem, ActionResult, ActionResultSuccess, ActionResultFailure, BuildingState } from "../../src/sim/types";

interface RemoveAreaChanges { removedCount: number; }
interface RepairAllChanges { repairedCount: number; }
interface BatchFailedDetails { failedIndex: number; cause: unknown; }

function getSuccessResult(result: ActionResult): ActionResultSuccess {
  if (result.success) return result;
  throw new Error("Expected success");
}

function getFailureResult(result: ActionResult): ActionResultFailure {
  if (!result.success) return result;
  throw new Error("Expected failure");
}

describe("placeBuilding", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); });

  it("should successfully place a miner on a deposit", () => {
    let depositX = 0, depositY = 0;
    for (let y = 0; y < world.height && !depositY; y++) {
      for (let x = 0; x < world.width && !depositY; x++) {
        if (world.tiles[y]![x]!.deposit && world.tiles[y]![x]!.terrain === "grass") { depositX = x; depositY = y; }
      }
    }
    const result = placeBuilding(world, { x: depositX, y: depositY, type: "miner", direction: "N" });
    expect(result.success).toBe(true);
    expect(getSuccessResult(result).buildingId).toBeDefined();
  });

  it("should fail when placing out of bounds / on water / on rock", () => {
    let r = placeBuilding(world, { x: 100, y: 100, type: "miner", direction: "N" });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("OUT_OF_BOUNDS");
    let wx = 0, wy = 0;
    for (let y = 0; y < world.height && !wy; y++) for (let x = 0; x < world.width && !wy; x++)
      if (world.tiles[y]![x]!.terrain === "water") { wx = x; wy = y; }
    r = placeBuilding(world, { x: wx, y: wy, type: "belt", direction: "E" });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("INVALID_TERRAIN");
    let rx = 0, ry = 0;
    for (let y = 0; y < world.height && !ry; y++) for (let x = 0; x < world.width && !ry; x++)
      if (world.tiles[y]![x]!.terrain === "rock") { rx = x; ry = y; }
    r = placeBuilding(world, { x: rx, y: ry, type: "belt", direction: "E" });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("INVALID_TERRAIN");
  });

  it("should fail when tile is occupied / miner off deposit / smelter no recipe", () => {
    const p1 = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    expect(p1.success).toBe(true);
    const p2 = placeBuilding(world, { x: 10, y: 10, type: "assembler", direction: "N", recipeId: "iron_gear" });
    expect(p2.success).toBe(false); expect(getFailureResult(p2).error.code).toBe("OCCUPIED");
    const p3 = placeBuilding(world, { x: 15, y: 15, type: "smelter", direction: "N" });
    expect(p3.success).toBe(false); expect(getFailureResult(p3).error.code).toBe("MISSING_RECIPE");
  });

  it("should fail when recipe doesn't match building type", () => {
    const r = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_gear" });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("INVALID_RECIPE");
  });

  it("should fail when placing duplicate hub building", () => {
    // Hub should be rejected even on empty grass tile
    const r = placeBuilding(world, { x: 5, y: 5, type: "hub", direction: "N" });
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("HUB_PROTECTED");
    expect(getFailureResult(r).error.message).toBe("Cannot place additional hub buildings");
  });

  it("should fail when placing locked building type (filter_splitter)", () => {
    // filter_splitter requires filter_splitter tech
    const r = placeBuilding(world, { x: 10, y: 10, type: "filter_splitter", direction: "N" });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("TECH_LOCKED");
  });

  it("should succeed when placing locked building after unlocking tech", () => {
    // Unlock filter_splitter tech first
    world.researchPoints = 100;
    const unlockResult = unlockTech(world, "filter_splitter");
    expect(unlockResult).toBe(true);
    
    // Now should be able to place filter_splitter
    const r = placeBuilding(world, { x: 10, y: 10, type: "filter_splitter", direction: "N" });
    expect(r.success).toBe(true);
  });

  it("should succeed when placing assembler by default with iron_gear recipe", () => {
    // assembler is unlocked by default (requires electronics tech, but iron_gear recipe is available early)
    // Verify assembler can be placed without unlocking any tech
    const r = placeBuilding(world, { x: 10, y: 10, type: "assembler", direction: "N", recipeId: "iron_gear" });
    expect(r.success).toBe(true);
  });

  it("should fail when placing smelter with locked recipe", () => {
    // steel_plate requires advanced_smelting tech
    let r = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "steel_plate" });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("TECH_LOCKED");
  });

  it("should succeed when placing smelter with unlocked recipe after tech unlock", () => {
    // Unlock filter_splitter & advanced_smelting (requires iron_gear: 20 delivery)
    world.researchPoints = 400;
    world.delivered = { iron_gear: 20 };
    expect(unlockTech(world, "filter_splitter")).toBe(true);
    const unlockResult = unlockTech(world, "advanced_smelting");
    expect(unlockResult).toBe(true);
    
    // Now should be able to place smelter with steel_plate recipe
    const r = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "steel_plate" });
    expect(r.success).toBe(true);
    expect(world.buildings[getSuccessResult(r).buildingId!]!.recipeId).toBe("steel_plate");
  });

  it("should fail with INVALID_INPUT when coordinates are non-integer", () => {
    const r = placeBuilding(world, { x: 10.5, y: 10, type: "belt", direction: "E" } as any);
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("INVALID_INPUT");
    
    const r2 = placeBuilding(world, { x: 10, y: 10.7, type: "belt", direction: "E" } as any);
    expect(r2.success).toBe(false);
    expect(getFailureResult(r2).error.code).toBe("INVALID_INPUT");
  });

  it("should fail with INVALID_INPUT when building type does not exist in BUILDING_CATALOG", () => {
    const r = placeBuilding(world, { x: 10, y: 10, type: "invalid_building" as any, direction: "N" });
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("INVALID_INPUT");
    expect(getFailureResult(r).error.message).toContain("Unknown building type");
  });

  it("should return INVALID_RECIPE without throwing for unknown or prototype-key recipeId", () => {
    const r1 = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "nonexistent_recipe" as any });
    expect(r1.success).toBe(false);
    expect(getFailureResult(r1).error.code).toBe("INVALID_RECIPE");

    const r2 = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "toString" as any });
    expect(r2.success).toBe(false);
    expect(getFailureResult(r2).error.code).toBe("INVALID_RECIPE");
  });

  it("should reject unknown filterMaterial with INVALID_INPUT", () => {
    world.researchPoints = 100;
    unlockTech(world, "filter_splitter");
    const r = placeBuilding(world, { x: 10, y: 10, type: "filter_splitter", direction: "N", filterMaterial: "constructor" as any });
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("INVALID_INPUT");
  });

  it("should handle explicit and inferred undergroundMode on placeBuilding", () => {
    world.unlockedTechs.push("underground_belt");
    for (let x = 10; x <= 16; x++) {
      world.tiles[10]![x]!.terrain = "grass";
    }

    // First underground_belt defaults to "in"
    const rIn = placeBuilding(world, { x: 10, y: 10, type: "underground_belt", direction: "E" });
    expect(rIn.success).toBe(true);
    expect(world.buildings[getSuccessResult(rIn).buildingId!]!.undergroundMode).toBe("in");

    // Second underground_belt 3 tiles ahead auto-infers "out"
    const rOut = placeBuilding(world, { x: 13, y: 10, type: "underground_belt", direction: "E" });
    expect(rOut.success).toBe(true);
    expect(world.buildings[getSuccessResult(rOut).buildingId!]!.undergroundMode).toBe("out");

    // Explicit undergroundMode overrides inference
    const rExplicit = placeBuilding(world, { x: 15, y: 10, type: "underground_belt", direction: "E", undergroundMode: "out" });
    expect(rExplicit.success).toBe(true);
    expect(world.buildings[getSuccessResult(rExplicit).buildingId!]!.undergroundMode).toBe("out");

    // Invalid undergroundMode fails with INVALID_INPUT
    const rInvalid = placeBuilding(world, { x: 16, y: 10, type: "underground_belt", direction: "E", undergroundMode: "sideways" as any });
    expect(rInvalid.success).toBe(false);
    expect(getFailureResult(rInvalid).error.code).toBe("INVALID_INPUT");
  });
});

describe("placeBeltLine", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); });

  it("should create L-shaped path with correct directions", () => {
    const result = placeBeltLine(world, { startX: 10, startY: 10, endX: 15, endY: 12, cornerFirst: "x" });
    expect(result.success).toBe(true);
    const b1 = world.buildings[getSuccessResult(result).buildingId!];
    expect(b1!.direction).toBe("E");
    let lastDir: Direction | undefined;
    for (const [, b] of Object.entries(world.buildings)) if (b.x === 15 && b.y === 12) lastDir = b.direction;
    expect(lastDir).toBe("S");
  });

  it("should rollback on mid-path collision", () => {
    const obs = placeBuilding(world, { x: 12, y: 10, type: "splitter", direction: "N" });
    expect(obs.success).toBe(true);
    const r = placeBeltLine(world, { startX: 10, startY: 10, endX: 15, endY: 12, cornerFirst: "x" });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("COLLISION");
    const newBuildings = Object.keys(world.buildings).filter(id => id !== getSuccessResult(obs).buildingId && id !== "hub");
    expect(newBuildings.length).toBe(0);
  });

  it("should fail and rollback on out-of-bounds / water path", () => {
    let r = placeBeltLine(world, { startX: 60, startY: 60, endX: 70, endY: 65 });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("OUT_OF_BOUNDS");
    let wx = 0, wy = 0;
    for (let y = 0; y < world.height && !wy; y++) for (let x = 0; x < world.width && !wy; x++)
      if (world.tiles[y]![x]!.terrain === "water") { wx = x; wy = y; }
    r = placeBeltLine(world, { startX: wx - 2, startY: wy, endX: wx + 2, endY: wy });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("INVALID_TERRAIN");
  });

  it("should fail with INVALID_INPUT when coordinates are non-integer (no infinite loop)", () => {
    const r = placeBeltLine(world, { startX: 10.5, startY: 10, endX: 15, endY: 12 } as any);
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("INVALID_INPUT");
    
    const r2 = placeBeltLine(world, { startX: 10, startY: 10, endX: 15.3, endY: 12 } as any);
    expect(r2.success).toBe(false);
    expect(getFailureResult(r2).error.code).toBe("INVALID_INPUT");
  });

  it("should respect explicit direction for 1-tile belt placement and default to E", () => {
    const r1 = placeBeltLine(world, { startX: 10, startY: 10, endX: 10, endY: 10, direction: "N" });
    expect(r1.success).toBe(true);
    expect(world.buildings[getSuccessResult(r1).buildingId!]!.direction).toBe("N");

    const r2 = placeBeltLine(world, { startX: 11, startY: 10, endX: 11, endY: 10 });
    expect(r2.success).toBe(true);
    expect(world.buildings[getSuccessResult(r2).buildingId!]!.direction).toBe("E");
  });
});

describe("removeArea", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); });

  it("should remove buildings in the specified area", () => {
    placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    placeBuilding(world, { x: 11, y: 10, type: "splitter", direction: "N" });
    placeBuilding(world, { x: 12, y: 10, type: "belt", direction: "E" });
    const r = removeArea(world, { x: 10, y: 10, width: 3, height: 1 });
    expect(r.success).toBe(true);
    expect((getSuccessResult(r).changes as RemoveAreaChanges | undefined)?.removedCount).toBe(3);
    for (let x = 10; x < 13; x++) expect(world.tiles[10]![x]!.buildingId).toBeNull();
  });

  it("should protect hub buildings", () => {
    expect(world.buildings["hub"]).toBeDefined();
    const r = removeArea(world, { x: world.hubOrigin.x - 1, y: world.hubOrigin.y - 1, width: 4, height: 4 });
    expect(r.success).toBe(true); expect(world.buildings["hub"]).toBeDefined();
  });

  it("should fail with INVALID_INPUT when coordinates/dimensions are non-integer", () => {
    const r = removeArea(world, { x: 10.5, y: 10, width: 3, height: 1 } as any);
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("INVALID_INPUT");
    
    const r2 = removeArea(world, { x: 10, y: 10, width: 3.7, height: 1 } as any);
    expect(r2.success).toBe(false);
    expect(getFailureResult(r2).error.code).toBe("INVALID_INPUT");
  });

  it("should fail with INVALID_INPUT when width/height is negative", () => {
    const r = removeArea(world, { x: 10, y: 10, width: -1, height: 1 });
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("INVALID_INPUT");
    
    const r2 = removeArea(world, { x: 10, y: 10, width: 3, height: -5 });
    expect(r2.success).toBe(false);
    expect(getFailureResult(r2).error.code).toBe("INVALID_INPUT");
  });
});

describe("setRecipe", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); });

  it("should update recipe on smelter / filter on filter_splitter", () => {
    const p1 = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    const s1 = getSuccessResult(p1);
    let r = setRecipe(world, { x: 10, y: 10, recipeId: "copper_plate" });
    expect(r.success).toBe(true); expect(world.buildings[s1.buildingId!]!.recipeId).toBe("copper_plate");
    // Unlock filter_splitter tech first
    world.researchPoints = 100;
    unlockTech(world, "filter_splitter");
    const p2 = placeBuilding(world, { x: 20, y: 10, type: "filter_splitter", direction: "N" });
    const s2 = getSuccessResult(p2);
    r = setRecipe(world, { x: 20, y: 10, filterMaterial: "iron_plate" });
    expect(r.success).toBe(true); expect(world.buildings[s2.buildingId!]!.filterMaterial).toBe("iron_plate");
  });

  it("should clear faulted state when repair is true", () => {
    const p = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    const s = getSuccessResult(p);
    world.buildings[s.buildingId!]!.faulted = true;
    const r = setRecipe(world, { x: 10, y: 10, repair: true });
    expect(r.success).toBe(true); expect(world.buildings[s.buildingId!]!.faulted).toBe(false);
  });

  it("should reset faulted, load, and blockedTicks to 0 on repair even with high load/blockedTicks", () => {
    const p = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    const s = getSuccessResult(p);
    const building = world.buildings[s.buildingId!]!;
    building.faulted = true;
    building.load = 999;
    building.blockedTicks = 500;

    const r = setRecipe(world, { x: 10, y: 10, repair: true });
    expect(r.success).toBe(true);
    expect(building.faulted).toBe(false);
    expect(building.load).toBe(0);
    expect(building.blockedTicks).toBe(0);

    // Repair on a healthy building must not change anything and still succeed
    const r2 = setRecipe(world, { x: 10, y: 10, repair: true });
    expect(r2.success).toBe(true);
    expect(building.faulted).toBe(false);
    expect(building.load).toBe(0);
    expect(building.blockedTicks).toBe(0);
  });

  it("should reject recipe on incompatible building / no building", () => {
    const p = placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "E" });
    expect(p.success).toBe(true);
    let r = setRecipe(world, { x: 10, y: 10, recipeId: "iron_plate" });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("INCOMPATIBLE_BUILDING");
    r = setRecipe(world, { x: 50, y: 50, recipeId: "iron_plate" });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("NO_BUILDING");
  });

  it("should fail when setting locked recipe (steel_plate without advanced_smelting)", () => {
    const p = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    expect(p.success).toBe(true);
    const s = getSuccessResult(p);
    
    // steel_plate requires advanced_smelting tech
    let r = setRecipe(world, { x: 10, y: 10, recipeId: "steel_plate" });
    expect(r.success).toBe(false); expect(getFailureResult(r).error.code).toBe("TECH_LOCKED");
  });

  it("should succeed when setting unlocked recipe after tech unlock", () => {
    // Unlock filter_splitter + advanced_smelting first
    world.researchPoints = 400;
    world.delivered = { iron_gear: 20 };
    expect(unlockTech(world, "filter_splitter")).toBe(true);
    const unlockResult = unlockTech(world, "advanced_smelting");
    expect(unlockResult).toBe(true);
    
    const p = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    expect(p.success).toBe(true);
    const s = getSuccessResult(p);
    
    // Now should be able to set steel_plate
    let r = setRecipe(world, { x: 10, y: 10, recipeId: "steel_plate" });
    expect(r.success).toBe(true);
    expect(world.buildings[s.buildingId!]!.recipeId).toBe("steel_plate");
  });

  it("should fail with INVALID_INPUT when coordinates are non-integer", () => {
    const p = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    expect(p.success).toBe(true);
    
    const r = setRecipe(world, { x: 10.5, y: 10, recipeId: "copper_plate" } as any);
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("INVALID_INPUT");
    
    const r2 = setRecipe(world, { x: 10, y: 10.3, recipeId: "copper_plate" } as any);
    expect(r2.success).toBe(false);
    expect(getFailureResult(r2).error.code).toBe("INVALID_INPUT");
  });

  it("should validate recipeId and filterMaterial atomically before applying repair", () => {
    const p = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    const s = getSuccessResult(p);
    const building = world.buildings[s.buildingId!]!;
    building.faulted = true;
    building.load = 500;
    building.idleTicks = 42;

    // Attempting repair + locked recipeId must fail and leave faulted/load/idleTicks untouched
    const r1 = setRecipe(world, { x: 10, y: 10, repair: true, recipeId: "steel_plate" });
    expect(r1.success).toBe(false);
    expect(getFailureResult(r1).error.code).toBe("TECH_LOCKED");
    expect(building.faulted).toBe(true);
    expect(building.load).toBe(500);
    expect(building.idleTicks).toBe(42);

    // Attempting repair + unknown recipeId must fail atomically
    const r2 = setRecipe(world, { x: 10, y: 10, repair: true, recipeId: "unknown" as any });
    expect(r2.success).toBe(false);
    expect(getFailureResult(r2).error.code).toBe("INVALID_RECIPE");
    expect(building.faulted).toBe(true);

    // Attempting repair + invalid filterMaterial on smelter must fail atomically
    const r3 = setRecipe(world, { x: 10, y: 10, repair: true, filterMaterial: "iron_plate" });
    expect(r3.success).toBe(false);
    expect(getFailureResult(r3).error.code).toBe("INCOMPATIBLE_BUILDING");
    expect(building.faulted).toBe(true);
  });

  it("should clear filterMaterial when null is passed and reject invalid filterMaterial strings", () => {
    world.researchPoints = 100;
    unlockTech(world, "filter_splitter");
    const p = placeBuilding(world, { x: 12, y: 12, type: "filter_splitter", direction: "N", filterMaterial: "slag" });
    const s = getSuccessResult(p);
    const fs = world.buildings[s.buildingId!]!;
    expect(fs.filterMaterial).toBe("slag");

    const clearRes = setRecipe(world, { x: 12, y: 12, filterMaterial: null });
    expect(clearRes.success).toBe(true);
    expect(fs.filterMaterial).toBeUndefined();
    expect(getSuccessResult(clearRes).changes).toEqual({ filterMaterial: null });

    const invalidRes = setRecipe(world, { x: 12, y: 12, filterMaterial: "toString" as any });
    expect(invalidRes.success).toBe(false);
    expect(getFailureResult(invalidRes).error.code).toBe("INVALID_INPUT");
  });

  it("should reset craftProgress and strip incompatible inputBuffer items on recipe change", () => {
    world.researchPoints = 400;
    world.delivered = { iron_gear: 20 };
    expect(unlockTech(world, "filter_splitter")).toBe(true);
    expect(unlockTech(world, "advanced_smelting")).toBe(true);
    const p = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    const s = getSuccessResult(p);
    const smelter = world.buildings[s.buildingId!]!;
    smelter.craftProgress = 30;
    smelter.inputBuffer = { iron_ore: 4 };

    const r = setRecipe(world, { x: 10, y: 10, recipeId: "steel_plate" });
    expect(r.success).toBe(true);
    expect(smelter.craftProgress).toBe(0);
    expect(smelter.inputBuffer.iron_ore).toBeUndefined();
  });
});

describe("rotateBuilding", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); });

  it("rotates clockwise N -> E -> S -> W -> N and supports explicit direction", () => {
    const p = placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "N" });
    const b = world.buildings[getSuccessResult(p).buildingId!]!;

    expect(getSuccessResult(rotateBuilding(world, { x: 10, y: 10 })).changes).toEqual({ direction: "E" });
    expect(b.direction).toBe("E");
    expect(getSuccessResult(rotateBuilding(world, { x: 10, y: 10 })).changes).toEqual({ direction: "S" });
    expect(getSuccessResult(rotateBuilding(world, { x: 10, y: 10 })).changes).toEqual({ direction: "W" });
    expect(getSuccessResult(rotateBuilding(world, { x: 10, y: 10 })).changes).toEqual({ direction: "N" });

    const explicit = rotateBuilding(world, { x: 10, y: 10, direction: "S" });
    expect(explicit.success).toBe(true);
    expect(b.direction).toBe("S");
  });

  it("rejects hub tiles, empty tiles, out-of-bounds, and invalid coordinates/direction", () => {
    expect(getFailureResult(rotateBuilding(world, { x: world.hubOrigin.x, y: world.hubOrigin.y })).error.code).toBe("HUB_PROTECTED");
    expect(getFailureResult(rotateBuilding(world, { x: 10, y: 10 })).error.code).toBe("NO_BUILDING");
    expect(getFailureResult(rotateBuilding(world, { x: -1, y: 10 })).error.code).toBe("OUT_OF_BOUNDS");
    expect(getFailureResult(rotateBuilding(world, { x: 10.5, y: 10 })).error.code).toBe("INVALID_INPUT");

    placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "N" });
    expect(getFailureResult(rotateBuilding(world, { x: 10, y: 10, direction: "NE" as any })).error.code).toBe("INVALID_INPUT");
  });
});

describe("repairAllBuildings", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); });

  function makeFaulted(x: number, y: number): BuildingState {
    const p = placeBuilding(world, { x, y, type: "smelter", direction: "N", recipeId: "iron_plate" });
    const s = getSuccessResult(p);
    const building = world.buildings[s.buildingId!]!;
    building.faulted = true;
    building.load = 100 + x;
    building.blockedTicks = 200 + y;
    return building;
  }

  it("should repair multiple faulted buildings and reset faulted/load/blockedTicks", () => {
    const faulted1 = makeFaulted(10, 10);
    const faulted2 = makeFaulted(12, 10);
    const faulted3 = makeFaulted(14, 10);

    const r = repairAllBuildings(world);
    expect(r.success).toBe(true);
    expect(getSuccessResult(r).worldTick).toBe(world.tick);

    for (const b of [faulted1, faulted2, faulted3]) {
      expect(b.faulted).toBe(false);
      expect(b.load).toBe(0);
      expect(b.blockedTicks).toBe(0);
    }
  });

  it("should leave non-faulted buildings intact and return repairedCount", () => {
    const faulted1 = makeFaulted(10, 10);
    const faulted2 = makeFaulted(12, 10);
    const healthy = placeBuilding(world, { x: 14, y: 10, type: "splitter", direction: "N" });
    expect(healthy.success).toBe(true);
    const healthyBuilding = world.buildings[getSuccessResult(healthy).buildingId!]!;
    healthyBuilding.load = 42;
    healthyBuilding.blockedTicks = 7;

    const r = repairAllBuildings(world);
    expect(r.success).toBe(true);
    expect((getSuccessResult(r).changes as RepairAllChanges | undefined)?.repairedCount).toBe(2);

    // Faulted buildings were repaired
    expect(faulted1.faulted).toBe(false);
    expect(faulted1.load).toBe(0);
    expect(faulted1.blockedTicks).toBe(0);
    expect(faulted2.faulted).toBe(false);
    expect(faulted2.load).toBe(0);
    expect(faulted2.blockedTicks).toBe(0);

    // Non-faulted building was left intact
    expect(healthyBuilding.faulted).toBe(false);
    expect(healthyBuilding.load).toBe(42);
    expect(healthyBuilding.blockedTicks).toBe(7);
  });

  it("should return repairedCount 0 when no buildings are faulted", () => {
    placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    placeBuilding(world, { x: 12, y: 10, type: "belt", direction: "E" });

    const r = repairAllBuildings(world);
    expect(r.success).toBe(true);
    expect((getSuccessResult(r).changes as RepairAllChanges | undefined)?.repairedCount).toBe(0);
  });
});

describe("batchActions", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); });

  it("should execute multiple actions sequentially", () => {
    const actions: BatchActionItem[] = [
      { kind: "place_building", input: { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" } },
      { kind: "place_building", input: { x: 11, y: 10, type: "splitter", direction: "N" } },
    ];
    const r = batchActions(world, { actions, atomic: true });
    expect(r.success).toBe(true); expect(Object.keys(world.buildings).length).toBe(3);
  });

  it("should rollback all actions when one fails in atomic mode", () => {
    const initialCount = Object.keys(world.buildings).length;
    const actions: BatchActionItem[] = [
      { kind: "place_building", input: { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" } },
      { kind: "place_building", input: { x: 11, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" } },
      { kind: "place_building", input: { x: 10, y: 10, type: "assembler", direction: "N", recipeId: "iron_gear" } },
    ];
    const r = batchActions(world, { actions, atomic: true });
    expect(r.success).toBe(false);
    const f = getFailureResult(r);
    expect(f.error.code).toBe("BATCH_FAILED");
    expect((f.error.details as BatchFailedDetails | undefined)?.failedIndex).toBe(2);
    expect(Object.keys(world.buildings).length).toBe(initialCount);
  });

  it("should not rollback in non-atomic mode", () => {
    const actions: BatchActionItem[] = [
      { kind: "place_building", input: { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" } },
      { kind: "place_building", input: { x: 10, y: 10, type: "assembler", direction: "N", recipeId: "iron_gear" } },
    ];
    const r = batchActions(world, { actions, atomic: false });
    expect(r.success).toBe(false);
    const nonHub = Object.keys(world.buildings).filter(id => id !== "hub");
    expect(nonHub.length).toBe(1);
  });

  it("should rollback set_recipe mutations when later action fails in atomic mode", () => {
    // Place a smelter first
    const p = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    expect(p.success).toBe(true);
    const successP = getSuccessResult(p);
    
    // Verify initial recipe
    expect(world.buildings[successP.buildingId!]!.recipeId).toBe("iron_plate");
    
    // Create batch: set recipe to copper_plate, then try to place on same tile (will fail)
    const actions: BatchActionItem[] = [
      { kind: "set_recipe", input: { x: 10, y: 10, recipeId: "copper_plate" } },
      { kind: "place_building", input: { x: 10, y: 10, type: "assembler", direction: "N", recipeId: "iron_gear" } },
    ];
    const r = batchActions(world, { actions, atomic: true });
    
    expect(r.success).toBe(false);
    const failure = getFailureResult(r);
    expect(failure.error.code).toBe("BATCH_FAILED");
    
    // Recipe should be rolled back to iron_plate
    expect(world.buildings[successP.buildingId!]!.recipeId).toBe("iron_plate");
  });

  it("should switch undergroundMode via setRecipe and refuse 'in' -> 'out' when undergroundTransit is non-empty", () => {
    world.unlockedTechs.push("underground_belt");
    const p = placeBuilding(world, { x: 10, y: 10, type: "underground_belt", direction: "E" });
    const ug = world.buildings[getSuccessResult(p).buildingId!]!;
    expect(ug.undergroundMode).toBe("in");

    // Empty transit: switching "in" -> "out" -> "in" succeeds
    const s1 = setRecipe(world, { x: 10, y: 10, undergroundMode: "out" });
    expect(s1.success).toBe(true);
    expect(ug.undergroundMode).toBe("out");
    expect(getSuccessResult(s1).changes).toEqual({ undergroundMode: "out" });

    const s2 = setRecipe(world, { x: 10, y: 10, undergroundMode: "in" });
    expect(s2.success).toBe(true);
    expect(ug.undergroundMode).toBe("in");

    // Non-empty transit: switching "in" -> "out" fails with INVALID_STATE
    ug.undergroundTransit = [{ material: "iron_plate", readyAtTick: 20 }];
    const sFail = setRecipe(world, { x: 10, y: 10, undergroundMode: "out" });
    expect(sFail.success).toBe(false);
    expect(getFailureResult(sFail).error.code).toBe("INVALID_STATE");
    expect(ug.undergroundMode).toBe("in");
  });

  it("should restore undergroundTransit and lastSentTick on atomic batchActions rollback", () => {
    world.unlockedTechs.push("underground_belt");
    const p = placeBuilding(world, { x: 10, y: 10, type: "underground_belt", direction: "E" });
    const ug = world.buildings[getSuccessResult(p).buildingId!]!;
    ug.lastSentTick = 42;
    ug.undergroundTransit = [{ material: "copper_plate", readyAtTick: 55 }];

    // First action switches undergroundMode? Wait - let's mutate ug via set_recipe (after clearing or just test cloning of another building + failing)
    // Actually: remove_area deletes ug, then second action fails -> rollback must restore deep-cloned undergroundTransit & lastSentTick!
    const r = batchActions(world, {
      actions: [
        { kind: "remove_area", input: { x: 10, y: 10, width: 1, height: 1 } },
        { kind: "place_building", input: { x: -1, y: 10, type: "belt", direction: "E" } },
      ],
      atomic: true,
    });
    expect(r.success).toBe(false);
    const restored = world.buildings[ug.id]!;
    expect(restored).toBeDefined();
    expect(restored.lastSentTick).toBe(42);
    expect(restored.undergroundTransit).toEqual([{ material: "copper_plate", readyAtTick: 55 }]);
  });
});

describe("unlockTechAction", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); grantTestStockpile(world); });

  it("should successfully unlock a tech with sufficient points", () => {
    world.researchPoints = 1000;
    world.unlockedTechs = ["filter_splitter"];
    world.delivered = { iron_gear: 20, steel_plate: 10, silicon_wafer: 10 };
    // First unlock advanced_smelting (cost 240, prerequisite for electronics)
    const prereqResult = unlockTechAction(world, "advanced_smelting");
    expect(prereqResult.success).toBe(true);
    expect(world.researchPoints).toBe(760); // 1000 - 240
    
    // Now unlock electronics (cost 460)
    const result = unlockTechAction(world, "electronics");
    expect(result.success).toBe(true);
    const success = getSuccessResult(result);
    expect(success.changes).toEqual({ unlockedTech: "electronics" });
    expect(world.unlockedTechs).toContain("electronics");
    expect(world.researchPoints).toBe(300); // 760 - 460
  });

  it("should fail with INSUFFICIENT_POINTS when not enough research points", () => {
    world.researchPoints = 50;
    const result = unlockTechAction(world, "underground_belt"); // costs 80, no prereqs
    expect(result.success).toBe(false);
    expect(getFailureResult(result).error.code).toBe("INSUFFICIENT_POINTS");
  });

  it("should fail with PREREQUISITE_NOT_MET when prerequisites are missing", () => {
    // recycler requires filter_splitter as prerequisite
    world.researchPoints = 200;
    const result = unlockTechAction(world, "recycler");
    expect(result.success).toBe(false);
    const failure = getFailureResult(result);
    expect(failure.error.code).toBe("PREREQUISITE_NOT_MET");
    expect(failure.error.message).toContain("filter_splitter");
    expect((failure.error.details as { techId?: string; missingPrerequisites?: TechId[] }).techId).toBe("recycler");
    expect((failure.error.details as { techId?: string; missingPrerequisites?: TechId[] }).missingPrerequisites).toContain("filter_splitter");
  });

  it("should fail with DELIVERY_GATE_NOT_MET with structured details when required deliveries are unmet", () => {
    world.researchPoints = 1000;
    world.unlockedTechs = ["filter_splitter"];
    world.delivered = { iron_gear: 5 }; // needs 20

    const result = unlockTechAction(world, "advanced_smelting");
    expect(result.success).toBe(false);
    const failure = getFailureResult(result);
    expect(failure.error.code).toBe("DELIVERY_GATE_NOT_MET");
    expect(failure.error.details).toEqual({
      techId: "advanced_smelting",
      missingDeliveries: [{ material: "iron_gear", required: 20, delivered: 5 }],
    });
    expect(world.researchPoints).toBe(1000);
  });

  it("should succeed after unlocking prerequisites first", () => {
    // recycler requires filter_splitter (cost: 80), then recycler costs 140
    world.researchPoints = 300;
    
    // First unlock filter_splitter (no prerequisites)
    const prereqResult = unlockTechAction(world, "filter_splitter");
    expect(prereqResult.success).toBe(true);
    expect(world.researchPoints).toBe(220); // 300 - 80
    
    // Now recycler should work
    const result = unlockTechAction(world, "recycler");
    expect(result.success).toBe(true);
    const success = getSuccessResult(result);
    expect(success.changes).toEqual({ unlockedTech: "recycler" });
    expect(world.researchPoints).toBe(80); // 220 - 140
  });

  it("should fail with PREREQUISITE_NOT_MET for multi-level dependencies", () => {
    // automation requires electronics, which requires advanced_smelting
    world.researchPoints = 1000;
    
    // Try to unlock automation without prerequisites
    const result = unlockTechAction(world, "automation");
    expect(result.success).toBe(false);
    const failure = getFailureResult(result);
    expect(failure.error.code).toBe("PREREQUISITE_NOT_MET");
    expect((failure.error.details as { missingPrerequisites?: TechId[] }).missingPrerequisites).toContain("electronics");
  });

  it("should succeed after unlocking full prerequisite chain and endless research", () => {
    // filter_splitter (80) -> advanced_smelting (240) -> electronics (460) -> automation (900)
    world.researchPoints = 2500;
    world.delivered = { iron_gear: 20, steel_plate: 10, silicon_wafer: 10, microchip: 10 };

    expect(unlockTechAction(world, "filter_splitter").success).toBe(true); // 2420
    expect(unlockTechAction(world, "advanced_smelting").success).toBe(true); // 2180
    expect(unlockTechAction(world, "electronics").success).toBe(true); // 1720
    const rAuto = unlockTechAction(world, "automation"); // 820
    expect(rAuto.success).toBe(true);
    expect(world.researchPoints).toBe(820);
    expect(world.unlockedTechs).toContain("automation");

    // Endless research after automation: level 1 costs 300, level 2 costs 600
    const e1 = unlockTechAction(world, "endless_mining");
    expect(e1.success).toBe(true);
    expect(getSuccessResult(e1).changes).toEqual({ unlockedTech: "endless_mining", level: 1 });
    expect(world.researchPoints).toBe(520);

    // Insufficient for level 2 (needs 600)
    const e2Fail = unlockTechAction(world, "endless_mining");
    expect(e2Fail.success).toBe(false);
    expect(getFailureResult(e2Fail).error.code).toBe("INSUFFICIENT_POINTS");
  });

  it("should allow placing building after unlocking via unlockTechAction", () => {
    world.researchPoints = 1000;
    world.unlockedTechs = ["filter_splitter"];
    world.delivered = { iron_gear: 20, steel_plate: 10, silicon_wafer: 10 };
    
    expect(unlockTechAction(world, "advanced_smelting").success).toBe(true);
    expect(unlockTechAction(world, "electronics").success).toBe(true);
    
    // Now should be able to place assembler
    const placeResult = placeBuilding(world, { x: 10, y: 10, type: "assembler", direction: "N", recipeId: "iron_gear" });
    expect(placeResult.success).toBe(true);
  });

  it("should deduct correct cost for different techs", () => {
    // underground_belt costs 80
    world.researchPoints = 200;
    let result = unlockTechAction(world, "underground_belt");
    expect(result.success).toBe(true);
    expect(world.researchPoints).toBe(120);
    
    // filter_splitter costs 80
    world.researchPoints = 150;
    result = unlockTechAction(world, "filter_splitter");
    expect(result.success).toBe(true);
    expect(world.researchPoints).toBe(70);
  });

  it("should return ALREADY_UNLOCKED and not deduct RP when unlocking an already-unlocked tech", () => {
    world.researchPoints = 200;
    const first = unlockTechAction(world, "underground_belt");
    expect(first.success).toBe(true);
    expect(world.researchPoints).toBe(120);

    const second = unlockTechAction(world, "underground_belt");
    expect(second.success).toBe(false);
    expect(getFailureResult(second).error.code).toBe("ALREADY_UNLOCKED");
    expect(world.researchPoints).toBe(120);
  });

  it("should reject prototype keys like toString with INVALID_TECH", () => {
    world.researchPoints = 500;
    const r = unlockTechAction(world, "toString" as TechId);
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("INVALID_TECH");
  });
});
