import { describe, it, expect, beforeEach } from "vitest";
import { createWorld } from "../../src/sim/world";
import { placeBuilding, placeBeltLine, removeArea, setRecipe, rotateBuilding, batchActions, unlockTechAction, repairAllBuildings, resolveTerminalBeltDirection, createWorldSnapshot, restoreWorldSnapshot } from "../../src/sim/actions";
import { getRepairCost, getDismantleDeduction, HIGH_HEAT_DISMANTLE_RATIO, OVERLOAD_THRESHOLD, formatRecipeSpec, RECIPE_CATALOG, getBeltMoveInterval, getBeltCapacity, getUndergroundRange, getUndergroundTransitCapacity, getUndergroundTransitTicks } from "../../src/sim/catalog";
import { isBuildingUnlocked, isRecipeUnlocked, unlockTech, type TechId } from "../../src/sim/progression";
import { grantTestStockpile } from "../helpers";
import type { WorldState, Direction, BatchActionItem, ActionResult, ActionResultSuccess, ActionResultFailure, BuildingState, RepairAllChanges } from "../../src/sim/types";

interface RemoveAreaChanges { removedCount: number; }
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

  it("should not rollback in non-atomic mode and executes all remaining actions without early abort", () => {
    world.researchPoints = 200;
    const actions: BatchActionItem[] = [
      { kind: "place_building", input: { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" } },
      { kind: "place_building", input: { x: 10, y: 10, type: "assembler", direction: "N", recipeId: "iron_gear" } },
      { kind: "rotate_building", input: { x: 10, y: 10, direction: "E" } },
      { kind: "unlock_tech", input: { techId: "sensor" } },
    ];
    const r = batchActions(world, { actions, atomic: false });
    expect(r.success).toBe(false);
    const f = getFailureResult(r);
    expect(f.error.code).toBe("BATCH_FAILED");
    expect((f.changes as { succeededCount: number; failedCount: number; results: ActionResult[] })).toMatchObject({
      succeededCount: 3,
      failedCount: 1,
    });
    expect((f.changes as { results: ActionResult[] }).results).toHaveLength(4);
    expect(world.buildings[world.tiles[10]![10]!.buildingId!]!.direction).toBe("E");
    expect(world.unlockedTechs).toContain("sensor");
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

  it("deep-clones tile.deposit and fuelTicksRemaining in createWorldSnapshot / restoreWorldSnapshot and atomic rollback", () => {
    world.tiles[10]![10]!.terrain = "grass";
    world.tiles[10]![10]!.deposit = { material: "iron_ore", remaining: 500, initialAmount: 1000 };
    const genRes = getSuccessResult(placeBuilding(world, { x: 12, y: 10, type: "coal_generator", direction: "E" }));
    const gen = world.buildings[genRes.buildingId!]!;
    gen.fuelTicksRemaining = 123;

    const snap = createWorldSnapshot(world);
    world.tiles[10]![10]!.deposit!.remaining = 100;
    gen.fuelTicksRemaining = 0;

    restoreWorldSnapshot(world, snap);
    expect(world.tiles[10]![10]!.deposit?.remaining).toBe(500);
    expect(world.buildings[gen.id]!.fuelTicksRemaining).toBe(123);

    // Atomic batch rollback with rotate_building & unlock_tech
    world.researchPoints = 200;
    const r = batchActions(world, {
      actions: [
        { kind: "rotate_building", input: { x: 12, y: 10, direction: "S" } },
        { kind: "unlock_tech", input: { techId: "sensor" } },
        { kind: "place_building", input: { x: -1, y: 10, type: "belt", direction: "E" } },
      ],
      atomic: true,
    });
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("BATCH_FAILED");
    expect(world.buildings[gen.id]!.direction).toBe("E");
    expect(world.unlockedTechs).not.toContain("sensor");
    expect(world.researchPoints).toBe(200);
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

describe("smart replacement in placeBuilding & placeBeltLine", () => {
  let world: WorldState;
  beforeEach(() => {
    world = createWorld(42);
    for (let y = 8; y <= 18; y++) {
      for (let x = 8; x <= 22; x++) {
        world.tiles[y]![x]!.terrain = "grass";
      }
    }
  });

  it("validates direction at entry and rejects non-boolean replace", () => {
    const rDir = placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "NE" as Direction });
    expect(rDir.success).toBe(false);
    expect(getFailureResult(rDir).error.code).toBe("INVALID_INPUT");

    const rRep = placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "E", replace: "yes" as unknown as boolean });
    expect(rRep.success).toBe(false);
    expect(getFailureResult(rRep).error.code).toBe("INVALID_INPUT");
  });

  it("protects hub (31,31) with OCCUPIED even with replace: true", () => {
    const r = placeBuilding(world, { x: 31, y: 31, type: "belt", direction: "E", replace: true });
    expect(r.success).toBe(false);
    expect(getFailureResult(r).error.code).toBe("OCCUPIED");
  });

  it("Rule 1: replaces belt with any non-hub machine (smelter, miner on deposit), settling net cost and disposing residual beltItems", () => {
    world.stockpile = { iron_plate: 8, iron_gear: 2 };
    const beltRes = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "E" }));
    const oldBeltId = beltRes.buildingId!;
    world.buildings[oldBeltId]!.beltItems.push({ material: "iron_ore", movedAtTick: 5 });
    expect(world.stockpile.iron_plate).toBe(7);

    // Replacing belt (cost 1 iron_plate) with smelter (cost 8 iron_plate) costs net 7 iron_plate
    const smRes = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "S", recipeId: "iron_plate" }));
    expect(smRes.buildingId).not.toBe(oldBeltId);
    expect(smRes.changes).toEqual({ replacedBuildingId: oldBeltId, replacedType: "belt" });
    expect(world.buildings[oldBeltId]).toBeUndefined();
    expect(world.buildings[smRes.buildingId!]!.type).toBe("smelter");
    expect(world.stockpile.iron_plate).toBe(0);
    expect(world.stockpile.iron_ore).toBeUndefined(); // beltItems disposed, not refunded into stockpile

    // Find a deposit tile and replace a belt on it with a miner
    let depX = -1, depY = -1;
    for (let y = 0; y < world.height && depX < 0; y++) {
      for (let x = 0; x < world.width && depX < 0; x++) {
        const t = world.tiles[y]![x]!;
        if (t.terrain === "grass" && t.deposit && t.deposit.remaining > 0 && t.buildingId === null) {
          depX = x;
          depY = y;
        }
      }
    }
    expect(depX).toBeGreaterThanOrEqual(0);
    world.stockpile = { iron_plate: 6, iron_gear: 2 };
    const b2 = getSuccessResult(placeBuilding(world, { x: depX, y: depY, type: "belt", direction: "E" }));
    expect(world.stockpile.iron_plate).toBe(5);
    const minerRes = getSuccessResult(placeBuilding(world, { x: depX, y: depY, type: "miner", direction: "N" }));
    expect(minerRes.changes).toEqual({ replacedBuildingId: b2.buildingId, replacedType: "belt" });
    expect(world.stockpile.iron_plate).toBe(0);
    expect(world.stockpile.iron_gear).toBe(0);
  });

  it("Rule 2: supports bidirectional splitter <-> filter_splitter and underground_belt <-> belt with transit safety", () => {
    world.unlockedTechs.push("filter_splitter", "underground_belt");
    world.stockpile = { iron_plate: 10, iron_gear: 10, copper_wire: 10 };

    // splitter -> filter_splitter -> splitter
    const sp1 = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "splitter", direction: "N" }));
    const fs1 = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "filter_splitter", direction: "E", filterMaterial: "iron_ore" }));
    expect(fs1.changes).toEqual({ replacedBuildingId: sp1.buildingId, replacedType: "splitter" });
    expect(world.buildings[fs1.buildingId!]!.filterMaterial).toBe("iron_ore");
    expect(world.stockpile.copper_wire).toBe(6);

    const sp2 = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "splitter", direction: "S" }));
    expect(sp2.changes).toEqual({ replacedBuildingId: fs1.buildingId, replacedType: "filter_splitter" });
    expect(world.stockpile.copper_wire).toBe(10); // refunded 4 copper_wire

    // underground_belt <-> belt
    const b1 = getSuccessResult(placeBuilding(world, { x: 12, y: 10, type: "belt", direction: "E" }));
    const ug1 = getSuccessResult(placeBuilding(world, { x: 12, y: 10, type: "underground_belt", direction: "E", undergroundMode: "in" }));
    expect(ug1.changes).toEqual({ replacedBuildingId: b1.buildingId, replacedType: "belt" });

    // Non-empty undergroundTransit blocks replacing underground_belt with belt
    world.buildings[ug1.buildingId!]!.undergroundTransit = [{ material: "iron_plate", readyAtTick: 25 }];
    const failTransit = placeBuilding(world, { x: 12, y: 10, type: "belt", direction: "E" });
    expect(failTransit.success).toBe(false);
    expect(getFailureResult(failTransit).error.code).toBe("INVALID_STATE");
    expect(world.tiles[10]![12]!.buildingId).toBe(ug1.buildingId);

    // Empty transit allows underground_belt -> belt even when stockpile has 0 iron_plate (refund >= cost)
    world.buildings[ug1.buildingId!]!.undergroundTransit = [];
    world.stockpile = { iron_plate: 0, iron_gear: 0 };
    const backToBelt = getSuccessResult(placeBuilding(world, { x: 12, y: 10, type: "belt", direction: "E" }));
    expect(backToBelt.changes).toEqual({ replacedBuildingId: ug1.buildingId, replacedType: "underground_belt" });
    expect(world.stockpile.iron_plate).toBe(5); // refunded 6 - 1
    expect(world.stockpile.iron_gear).toBe(2); // refunded 2
  });

  it("Rule 3: same-type click updates in-place at 0 cost or returns unchanged: true when identical", () => {
    world.unlockedTechs.push("filter_splitter", "underground_belt");
    world.stockpile = { iron_plate: 20, iron_gear: 10, copper_wire: 10 };

    // Smelter: same config -> unchanged: true
    const sm = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" }));
    const smObj = world.buildings[sm.buildingId!]!;
    smObj.craftProgress = 20;
    smObj.inputBuffer = { iron_ore: 3 };
    const stockpileAfterPlace = { ...world.stockpile };

    const noop = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" }));
    expect(noop.buildingId).toBe(sm.buildingId);
    expect(noop.changes).toEqual({ unchanged: true });
    expect(world.stockpile).toEqual(stockpileAfterPlace);

    // Change direction only -> 0 cost, preserves craftProgress & inputBuffer
    const rotOnly = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "E", recipeId: "iron_plate" }));
    expect(rotOnly.buildingId).toBe(sm.buildingId);
    expect(rotOnly.changes).toEqual({ updatedInPlace: true, buildingId: sm.buildingId });
    expect(smObj.direction).toBe("E");
    expect(smObj.craftProgress).toBe(20);
    expect(smObj.inputBuffer.iron_ore).toBe(3);
    expect(world.stockpile).toEqual(stockpileAfterPlace);

    // Change recipe -> resets craftProgress & prunes incompatible inputBuffer
    const recChange = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "E", recipeId: "copper_plate" }));
    expect(recChange.changes).toEqual({ updatedInPlace: true, buildingId: sm.buildingId });
    expect(smObj.recipeId).toBe("copper_plate");
    expect(smObj.craftProgress).toBe(0);
    expect(smObj.inputBuffer.iron_ore).toBeUndefined();

    // Underground belt: preserves undergroundMode when omitted on same-type overwrite, rejects in->out if transit active
    const ug = getSuccessResult(placeBuilding(world, { x: 12, y: 10, type: "underground_belt", direction: "E", undergroundMode: "out" }));
    const ugObj = world.buildings[ug.buildingId!]!;
    const ugRot = getSuccessResult(placeBuilding(world, { x: 12, y: 10, type: "underground_belt", direction: "S" }));
    expect(ugRot.changes).toEqual({ updatedInPlace: true, buildingId: ug.buildingId });
    expect(ugObj.direction).toBe("S");
    expect(ugObj.undergroundMode).toBe("out");

    const ugIn = getSuccessResult(placeBuilding(world, { x: 14, y: 10, type: "underground_belt", direction: "E", undergroundMode: "in" }));
    const ugInObj = world.buildings[ugIn.buildingId!]!;
    ugInObj.undergroundTransit = [{ material: "iron_ore", readyAtTick: 30 }];
    const ugFlipFail = placeBuilding(world, { x: 14, y: 10, type: "underground_belt", direction: "E", undergroundMode: "out" });
    expect(ugFlipFail.success).toBe(false);
    expect(getFailureResult(ugFlipFail).error.code).toBe("INVALID_STATE");
    expect(ugInObj.undergroundMode).toBe("in");

    // Same-type update succeeds even with 0 stockpile
    world.stockpile = {};
    const zeroStockUpdate = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "W", recipeId: "copper_plate" }));
    expect(zeroStockUpdate.changes).toEqual({ updatedInPlace: true, buildingId: sm.buildingId });
  });

  it("Rule 4 & replace: false return OCCUPIED and atomic validation prevents partial mutations", () => {
    world.stockpile = { iron_plate: 20, iron_gear: 10, copper_wire: 10 };
    const beltRes = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "E" }));
    const beltId = beltRes.buildingId!;

    // replace: false rejects even belt -> smelter
    const noRep = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate", replace: false });
    expect(noRep.success).toBe(false);
    expect(getFailureResult(noRep).error.code).toBe("OCCUPIED");
    expect(world.tiles[10]![10]!.buildingId).toBe(beltId);

    // Validation failure (missing deposit for miner) leaves old belt and stockpile intact
    const stockBefore = { ...world.stockpile };
    const failMiner = placeBuilding(world, { x: 10, y: 10, type: "miner", direction: "N" });
    expect(failMiner.success).toBe(false);
    expect(getFailureResult(failMiner).error.code).toBe("NO_DEPOSIT");
    expect(world.tiles[10]![10]!.buildingId).toBe(beltId);
    expect(world.stockpile).toEqual(stockBefore);

    // Insufficient net cost leaves old belt and stockpile intact
    world.stockpile = { iron_plate: 2 }; // belt->smelter needs net 7
    const failCost = placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    expect(failCost.success).toBe(false);
    expect(getFailureResult(failCost).error.code).toBe("INSUFFICIENT_RESOURCES");
    expect(world.tiles[10]![10]!.buildingId).toBe(beltId);
    expect(world.stockpile).toEqual({ iron_plate: 2 });

    // Distinct machine types (smelter -> assembler) return OCCUPIED
    world.stockpile = { iron_plate: 50, iron_gear: 50, copper_wire: 50 };
    placeBuilding(world, { x: 11, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    const distinctFail = placeBuilding(world, { x: 11, y: 10, type: "assembler", direction: "N", recipeId: "iron_gear" });
    expect(distinctFail.success).toBe(false);
    expect(getFailureResult(distinctFail).error.code).toBe("OCCUPIED");
  });

  it("placeBeltLine updates existing belts in-place at 0 cost while preserving id/items/ticks and rolls back cleanly on collision", () => {
    world.stockpile = { iron_plate: 10, iron_gear: 2 };
    const b10 = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "N" }));
    const b11 = getSuccessResult(placeBuilding(world, { x: 11, y: 10, type: "belt", direction: "N" }));
    const b10Obj = world.buildings[b10.buildingId!]!;
    b10Obj.beltItems.push({ material: "iron_plate", movedAtTick: 12 });
    b10Obj.lastSentTick = 9;
    b10Obj.blockedTicks = 3;
    b10Obj.idleTicks = 4;

    // Place splitter at (13, 10) -> placeBeltLine across (10,10)..(13,10) must fail COLLISION without mutating b10/b11 directions
    expect(placeBuilding(world, { x: 13, y: 10, type: "splitter", direction: "N" }).success).toBe(true);
    const stockBeforeFail = world.stockpile.iron_plate;
    const collideRes = placeBeltLine(world, { startX: 10, startY: 10, endX: 13, endY: 10 });
    expect(collideRes.success).toBe(false);
    expect(getFailureResult(collideRes).error.code).toBe("COLLISION");
    expect(b10Obj.direction).toBe("N");
    expect(world.buildings[b11.buildingId!]!.direction).toBe("N");
    expect(world.stockpile.iron_plate).toBe(stockBeforeFail);

    // Now drag belt line (10,10)..(12,10): 2 existing belts updated + 1 new belt placed (only 1 iron_plate charged)
    const beforeIp = world.stockpile.iron_plate!;
    const okRes = getSuccessResult(placeBeltLine(world, { startX: 10, startY: 10, endX: 12, endY: 10 }));
    expect(okRes.changes).toEqual({ placedCount: 1, updatedCount: 2 });
    expect(world.stockpile.iron_plate).toBe(beforeIp - 1);
    expect(world.tiles[10]![10]!.buildingId).toBe(b10.buildingId);
    expect(b10Obj.direction).toBe("E");
    expect(b10Obj.beltItems).toEqual([{ material: "iron_plate", movedAtTick: 12 }]);
    expect(b10Obj.lastSentTick).toBe(9);
    expect(b10Obj.blockedTicks).toBe(3);
    expect(b10Obj.idleTicks).toBe(4);
    expect(world.buildings[b11.buildingId!]!.direction).toBe("E");

    // Dragging solely over existing belts succeeds even with 0 iron_plate in stockpile
    world.stockpile.iron_plate = 0;
    const allExisting = getSuccessResult(placeBeltLine(world, { startX: 12, startY: 10, endX: 10, endY: 10 }));
    expect(allExisting.buildingId).toBeDefined();
    expect(allExisting.changes).toEqual({ placedCount: 0, updatedCount: 3 });
    expect(b10Obj.direction).toBe("W");
  });
});

describe("QA 2.4 repair cost & salvage refund parity", () => {
  let world: WorldState;
  beforeEach(() => {
    world = createWorld(42);
    for (let y = 8; y <= 20; y++) {
      for (let x = 8; x <= 20; x++) {
        world.tiles[y]![x]!.terrain = "grass";
      }
    }
  });

  it("computes getRepairCost as max(1, floor(amount * 0.25)) and formats recipe specs cleanly", () => {
    expect(getRepairCost("smelter")).toEqual({ iron_plate: 2 });
    expect(getRepairCost("miner")).toEqual({ iron_plate: 1, iron_gear: 1 });
    expect(getRepairCost("belt")).toEqual({ iron_plate: 1 });
    expect(getRepairCost("hub")).toEqual({});

    const ironSpec = formatRecipeSpec(RECIPE_CATALOG.iron_plate);
    expect(ironSpec.inputsText).toBe("鉄鉱石×2");
    expect(ironSpec.outputsText).toBe("鉄板×1");
    expect(ironSpec.craftSecondsText).toBe("1.0秒");
    expect(ironSpec.ratePerMinText).toBe("60/分");
    expect(ironSpec.slagText).toBeNull();
    expect(ironSpec.summaryText).toContain("鉄鉱石×2 -> 鉄板×1");

    const steelSpec = formatRecipeSpec(RECIPE_CATALOG.steel_plate);
    expect(steelSpec.slagText).toBe("鉱滓 25%");
    expect(steelSpec.ratePerMinText).toBe("30/分");
  });

  it("setRecipe({ repair: true }) deducts repair cost on faulted buildings and returns INSUFFICIENT_RESOURCES when unaffordable", () => {
    const p = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" }));
    const smelter = world.buildings[p.buildingId!]!;
    smelter.faulted = true;
    smelter.load = 7200;

    // Empty stockpile -> INSUFFICIENT_RESOURCES without mutating building or recipe
    world.stockpile = { iron_plate: 1 }; // smelter needs 2
    const failRes = setRecipe(world, { x: 10, y: 10, repair: true, recipeId: "copper_plate" });
    expect(failRes.success).toBe(false);
    expect(getFailureResult(failRes).error.code).toBe("INSUFFICIENT_RESOURCES");
    expect(smelter.faulted).toBe(true);
    expect(smelter.recipeId).toBe("iron_plate");
    expect(world.stockpile.iron_plate).toBe(1);

    // Affordable -> deducts 2 iron_plate and repairs
    world.stockpile = { iron_plate: 5 };
    const okRes = getSuccessResult(setRecipe(world, { x: 10, y: 10, repair: true }));
    expect(smelter.faulted).toBe(false);
    expect(smelter.load).toBe(0);
    expect(world.stockpile.iron_plate).toBe(3);
    expect((okRes.changes as { repaired?: boolean; costSpent?: Record<string, number> }).repaired).toBe(true);

    // Healthy building with repair: true -> 0-cost no-op even with empty stockpile
    world.stockpile = {};
    const noopRes = setRecipe(world, { x: 10, y: 10, repair: true });
    expect(noopRes.success).toBe(true);
  });

  it("repairAllBuildings repairs in deterministic (y, x, id) order, skips unaffordable ones, and reports skippedCount & costSpent", () => {
    world.stockpile = { iron_plate: 50 };
    const s1 = getSuccessResult(placeBuilding(world, { x: 12, y: 12, type: "smelter", direction: "N", recipeId: "iron_plate" })).buildingId!;
    const s2 = getSuccessResult(placeBuilding(world, { x: 14, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" })).buildingId!;
    const s3 = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" })).buildingId!;

    world.buildings[s1]!.faulted = true;
    world.buildings[s2]!.faulted = true;
    world.buildings[s3]!.faulted = true;

    // Only enough for 2 smelters (2 * 2 = 4 iron_plate): (10,10) then (14,10) repaired; (12,12) skipped
    world.stockpile = { iron_plate: 5 };
    const res = getSuccessResult(repairAllBuildings(world));
    const changes = res.changes as RepairAllChanges;
    expect(changes).toEqual({
      repairedCount: 2,
      skippedCount: 1,
      costSpent: { iron_plate: 4 },
    });
    expect(world.buildings[s3]!.faulted).toBe(false); // y=10, x=10
    expect(world.buildings[s2]!.faulted).toBe(false); // y=10, x=14
    expect(world.buildings[s1]!.faulted).toBe(true);  // y=12, x=12 skipped
    expect(world.stockpile.iron_plate).toBe(1);
  });

  it("removeArea deducts getRepairCost from salvage refund on faulted buildings (closing free rebuild exploit)", () => {
    world.stockpile = { iron_plate: 20, iron_gear: 10 };
    const smRes = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" }));
    // smelter costs 8 -> stockpile.iron_plate = 12
    expect(world.stockpile.iron_plate).toBe(12);
    world.buildings[smRes.buildingId!]!.faulted = true;

    // Removing faulted smelter refunds 8 - 2 = 6 iron_plate (total 18, net loss = 2 == repair cost)
    removeArea(world, { x: 10, y: 10, width: 1, height: 1 });
    expect(world.stockpile.iron_plate).toBe(18);
  });

  it("setRecipe({ repair: true }) on unfaulted building preserves load, blockedTicks, idleTicks and sets repaired: false", () => {
    const p = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" }));
    const smelter = world.buildings[p.buildingId!]!;
    smelter.faulted = false;
    smelter.load = OVERLOAD_THRESHOLD * 0.75;
    smelter.blockedTicks = 88;
    smelter.idleTicks = 33;

    const r = getSuccessResult(setRecipe(world, { x: 10, y: 10, repair: true }));
    expect((r.changes as { repaired?: boolean; unchanged?: boolean }).repaired).toBe(false);
    expect((r.changes as { repaired?: boolean; unchanged?: boolean }).unchanged).toBe(true);
    expect(smelter.load).toBe(OVERLOAD_THRESHOLD * 0.75);
    expect(smelter.blockedTicks).toBe(88);
    expect(smelter.idleTicks).toBe(33);
  });

  it("applies high-heat dismantling maintenance fee identically in removeArea and placeBuilding replacement", () => {
    world.stockpile = { iron_plate: 40, iron_gear: 10 };
    // Below 0.50 ratio -> 0 deduction
    const lowHeatId = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" })).buildingId!;
    const lowHeat = world.buildings[lowHeatId]!;
    lowHeat.load = OVERLOAD_THRESHOLD * 0.49;
    expect(getDismantleDeduction(lowHeat)).toEqual({});
    removeArea(world, { x: 10, y: 10, width: 1, height: 1 });
    expect(world.stockpile.iron_plate).toBe(40); // Full 8 refund

    // At 0.50 ratio on smelter (cost 8, repair 2): deduction = max(1, floor(2 * 0.5)) = 1
    const highHeatId = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" })).buildingId!;
    const highHeat = world.buildings[highHeatId]!;
    highHeat.load = OVERLOAD_THRESHOLD * HIGH_HEAT_DISMANTLE_RATIO;
    expect(getDismantleDeduction(highHeat)).toEqual({ iron_plate: 1 });
    removeArea(world, { x: 10, y: 10, width: 1, height: 1 });
    expect(world.stockpile.iron_plate).toBe(39); // Lost 1 maintenance fee

    // Same fee on placeBuilding replacement (miner -> belt not allowed, belt -> smelter has cost 1, repair 1)
    // Test with underground_belt (cost: 6 iron_plate, 2 iron_gear; repair: 1, 1) replaced with belt (cost: 1 iron_plate)
    world.unlockedTechs.push("underground_belt");
    world.stockpile = { iron_plate: 20, iron_gear: 10 };
    const ugId = getSuccessResult(placeBuilding(world, { x: 12, y: 10, type: "underground_belt", direction: "E" })).buildingId!;
    // stockpile: 14 iron_plate, 8 iron_gear
    world.buildings[ugId]!.load = OVERLOAD_THRESHOLD * 0.6;
    expect(getDismantleDeduction(world.buildings[ugId]!)).toEqual({ iron_plate: 1, iron_gear: 1 });
    const repRes = getSuccessResult(placeBuilding(world, { x: 12, y: 10, type: "belt", direction: "E" }));
    expect(repRes.changes).toEqual({ replacedBuildingId: ugId, replacedType: "underground_belt" });
    // refund = { iron_plate: 6-1=5, iron_gear: 2-1=1 }, belt cost = { iron_plate: 1 } -> net iron_plate +4, iron_gear +1
    expect(world.stockpile.iron_plate).toBe(18);
    expect(world.stockpile.iron_gear).toBe(9);
  });

  it("exposes parameterized logistics helpers returning standard defaults", () => {
    const p = getSuccessResult(placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "E" }));
    const b = world.buildings[p.buildingId!]!;
    expect(getBeltMoveInterval(b)).toBe(10);
    expect(getBeltCapacity(b)).toBe(3);
    expect(getUndergroundRange(b)).toBe(4);
    expect(getUndergroundTransitCapacity(b)).toBe(4);
    expect(getUndergroundTransitTicks(b, 1)).toBe(10);
    expect(getUndergroundTransitTicks(b, 4)).toBe(20);
  });
});

describe("QA 2.7.4 placeBeltLine multi-tile terminal auto-rotation", () => {
  let world: WorldState;
  beforeEach(() => {
    world = createWorld(42);
    grantTestStockpile(world, 200);
    for (let y = 8; y <= 20; y++) {
      for (let x = 8; x <= 20; x++) {
        world.tiles[y]![x]!.terrain = "grass";
      }
    }
  });

  it("auto-rotates final belt tile toward adjacent accepting consumer when no building is directly ahead", () => {
    // Smelter at (13, 13) facing E (so N/S/W sides accept, E output side does NOT accept)
    placeBuilding(world, { x: 13, y: 13, type: "smelter", direction: "E", recipeId: "iron_plate" });

    // Drag belt line (10, 12) -> (13, 12) moving E; (13, 12) is north of smelter(13, 13), nothing ahead at (14, 12)
    const res = getSuccessResult(placeBeltLine(world, { startX: 10, startY: 12, endX: 13, endY: 12 }));
    expect(res.success).toBe(true);
    const lastBelt = world.buildings[world.tiles[12]![13]!.buildingId!]!;
    expect(lastBelt.direction).toBe("S"); // auto-rotated South into smelter!
  });

  it("respects deterministic priority (hub > machine > coal_generator > splitter) and clockwise N,E,S,W tie-break", () => {
    // Place smelter to the N (12, 11) and hub/coal_generator? Let's test machine vs coal_generator at (12, 12)
    placeBuilding(world, { x: 12, y: 11, type: "coal_generator", direction: "N" });
    placeBuilding(world, { x: 12, y: 13, type: "smelter", direction: "S", recipeId: "iron_plate" });

    // Drag (10, 12) -> (12, 12) E; N has coal_generator (prio 3), S has smelter (prio 2) -> chooses S
    placeBeltLine(world, { startX: 10, startY: 12, endX: 12, endY: 12 });
    expect(world.buildings[world.tiles[12]![12]!.buildingId!]!.direction).toBe("S");

    // Hub priority beats smelter: drag (28, 30) -> (31, 30) E; (31, 30) is N of hub(31,31) and S of smelter(31,29)
    world.tiles[29]![31]!.terrain = "grass";
    world.tiles[30]![31]!.terrain = "grass";
    world.tiles[30]![30]!.terrain = "grass";
    world.tiles[30]![29]!.terrain = "grass";
    placeBuilding(world, { x: 31, y: 29, type: "smelter", direction: "N", recipeId: "iron_plate" });
    placeBeltLine(world, { startX: 29, startY: 30, endX: 31, endY: 30 });
    expect(world.buildings[world.tiles[30]![31]!.buildingId!]!.direction).toBe("S"); // Hub beats smelter
  });

  it("does NOT rotate when a building is already ahead, toward output port, toward plain belts, or on 1-tile placement", () => {
    // 1) Building ahead in segment direction keeps segment direction
    placeBuilding(world, { x: 14, y: 12, type: "belt", direction: "E" });
    placeBuilding(world, { x: 13, y: 13, type: "smelter", direction: "E", recipeId: "iron_plate" });
    placeBeltLine(world, { startX: 10, startY: 12, endX: 13, endY: 12 });
    expect(world.buildings[world.tiles[12]![13]!.buildingId!]!.direction).toBe("E");

    // 2) Does NOT rotate into output side (oppositeDirection) or plain belt
    placeBuilding(world, { x: 13, y: 17, type: "smelter", direction: "N", recipeId: "iron_plate" }); // N output faces (13, 16)
    placeBuilding(world, { x: 14, y: 16, type: "belt", direction: "E" }); // plain belt ignored
    placeBeltLine(world, { startX: 10, startY: 16, endX: 13, endY: 16 });
    expect(world.buildings[world.tiles[16]![13]!.buildingId!]!.direction).toBe("E");

    // 3) 1-tile explicit direction is preserved even adjacent to a smelter
    placeBuilding(world, { x: 16, y: 17, type: "smelter", direction: "S", recipeId: "iron_plate" });
    const single = getSuccessResult(placeBeltLine(world, { startX: 16, startY: 16, endX: 16, endY: 16, direction: "W" }));
    expect(world.buildings[single.buildingId!]!.direction).toBe("W");

    // Helper directly excludes prev tile
    expect(resolveTerminalBeltDirection(world, 16, 16, 16, 17, "N")).toBe("N");
  });
});
