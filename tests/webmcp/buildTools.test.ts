// Unit tests for WebMCP build tool handlers
// Pure TypeScript - ZERO Phaser dependencies

import { describe, it, expect } from "vitest";
import { createWorld } from "../../src/sim/world";
import { findResources } from "../../src/sim/query";
import { createBuildToolHandlers } from "../../src/webmcp/buildTools";

describe("createBuildToolHandlers", () => {
  it("should place a miner on a discovered resource deposit", () => {
    const world = createWorld(42);
    let mutated = false;
    
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    // Discover a real iron ore deposit (do NOT hardcode coordinates)
    const resources = findResources(world, { material: "iron_ore" });
    expect(resources.length).toBeGreaterThan(0);
    
    const deposit = resources[0]!;
    const result = handlers.place_building({
      x: deposit.x,
      y: deposit.y,
      type: "miner",
      direction: "N",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.buildingId).toBeDefined();
      expect(mutated).toBe(true);
      expect(world.tiles[deposit.y]?.[deposit.x]?.buildingId).toBe(result.buildingId);
    }
  });

  it("should place a belt line between two points", () => {
    const world = createWorld(42);
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    const result = handlers.place_belt_line({ startX: 10, startY: 10, endX: 15, endY: 10 });
    expect(result.success).toBe(true);
    expect(mutated).toBe(true);
  });

  it("should set recipe on a smelter placed on valid grass tile", () => {
    const world = createWorld(42);
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    const targetX = 50, targetY = 50;
    const placeResult = handlers.place_building({ x: targetX, y: targetY, type: "smelter", direction: "E", recipeId: "iron_plate" });
    expect(placeResult.success).toBe(true);

    mutated = false;
    const setResult = handlers.set_recipe({ x: targetX, y: targetY, recipeId: "copper_plate" });
    expect(setResult.success).toBe(true);
    expect(mutated).toBe(true);
    if (setResult.success && setResult.changes) {
      expect((setResult.changes as { recipeId?: string }).recipeId).toBe("copper_plate");
    }
  });

  it("should remove area and return buildings to inventory", () => {
    const world = createWorld(42);
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    handlers.place_building({ x: 20, y: 20, type: "belt", direction: "E" });
    handlers.place_building({ x: 21, y: 20, type: "belt", direction: "E" });
    handlers.place_building({ x: 22, y: 20, type: "belt", direction: "E" });

    const beforeCount = Object.keys(world.buildings).length;
    mutated = false;
    const result = handlers.remove_area({ x: 20, y: 20, width: 3, height: 1 });

    expect(result.success).toBe(true);
    expect(mutated).toBe(true);
    if (result.success && result.changes) {
      expect((result.changes as { removedCount: number }).removedCount).toBe(3);
    }
    expect(Object.keys(world.buildings).length).toBe(beforeCount - 3);
  });

  it("should execute batch actions atomically with rollback on failure", () => {
    const world = createWorld(42);
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    const successPlace = handlers.place_building({ x: 5, y: 5, type: "belt", direction: "E" });
    expect(successPlace.success).toBe(true);

    const beforeCount = Object.keys(world.buildings).length;
    mutated = false;

    // Batch with atomic=true where one action fails (miner on grass without deposit)
    const batchResult = handlers.batch_actions({
      actions: [
        { kind: "place_building", input: { x: 10, y: 10, type: "miner", direction: "N" } },
        { kind: "place_building", input: { x: 11, y: 11, type: "belt", direction: "E" } },
      ],
      atomic: true,
    });

    expect(batchResult.success).toBe(false);
    if (!batchResult.success) {
      expect(batchResult.error.code).toBe("BATCH_FAILED");
    }
    expect(mutated).toBe(false);
    expect(Object.keys(world.buildings).length).toBe(beforeCount);
  });

  it("should return INVALID_INPUT error for malformed input", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result1 = handlers.place_building({ x: 10 } as Record<string, unknown>);
    expect(result1.success).toBe(false);
    if (!result1.success) {
      expect(result1.error.code).toBe("INVALID_INPUT");
    }

    const result2 = handlers.place_building({ x: 10, y: 10, type: "belt", direction: "X" as any });
    expect(result2.success).toBe(false);
    if (!result2.success) {
      expect(result2.error.code).toBe("INVALID_INPUT");
    }

    const result3 = handlers.batch_actions({} as Record<string, unknown>);
    expect(result3.success).toBe(false);
    if (!result3.success) {
      expect(result3.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should not call onWorldMutated when action fails", () => {
    const world = createWorld(42);
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    const result = handlers.place_building({ x: 10, y: 10, type: "miner", direction: "N" });
    expect(result.success).toBe(false);
    expect(mutated).toBe(false);
  });

  it("should reject placing hub building with success: false and error code, without invoking onWorldMutated", () => {
    const world = createWorld(42);
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    const result = handlers.place_building({ x: 5, y: 5, type: "hub", direction: "N" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("HUB_PROTECTED");
    }
    expect(mutated).toBe(false);
  });

  it("should successfully unlock a tech with sufficient research points", () => {
    const world = createWorld(42);
    world.researchPoints = 200; // Enough for underground_belt (cost: 80)
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    const result = handlers.unlock_tech({ techId: "underground_belt" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.changes).toBeDefined();
      expect((result.changes as { unlockedTech?: string }).unlockedTech).toBe("underground_belt");
    }
    expect(mutated).toBe(true);
    // Research points should be deducted
    expect(world.researchPoints).toBe(120); // 200 - 80
    expect(world.unlockedTechs).toContain("underground_belt");
  });

  it("should return INSUFFICIENT_POINTS error when research points are too low", () => {
    const world = createWorld(42);
    world.researchPoints = 50; // Not enough for any tech
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.unlock_tech({ techId: "underground_belt" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INSUFFICIENT_POINTS");
    }
  });

  it("should return INVALID_TECH error for unknown tech ID", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.unlock_tech({ techId: "invalid_tech" as any });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_TECH");
    }
  });

  it("should return INVALID_INPUT error for missing techId", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.unlock_tech({} as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should return PREREQUISITE_NOT_MET error when prerequisites are missing", () => {
    const world = createWorld(42);
    world.researchPoints = 200; // Enough for recycler cost but missing prereqs
    const handlers = createBuildToolHandlers(() => world);

    // recycler requires filter_splitter as prerequisite
    const result = handlers.unlock_tech({ techId: "recycler" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("PREREQUISITE_NOT_MET");
      expect(result.error.message).toContain("filter_splitter");
      expect((result.error.details as { techId?: string; missingPrerequisites?: string[] }).techId).toBe("recycler");
      expect((result.error.details as { techId?: string; missingPrerequisites?: string[] }).missingPrerequisites).toContain("filter_splitter");
    }
  });

  it("should succeed after unlocking prerequisites first via WebMCP handler", () => {
    const world = createWorld(42);
    world.researchPoints = 250;
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    // First unlock filter_splitter (no prerequisites, cost 80)
    const prereqResult = handlers.unlock_tech({ techId: "filter_splitter" });
    expect(prereqResult.success).toBe(true);
    expect(mutated).toBe(true);
    expect(world.researchPoints).toBe(170); // 250 - 80
    expect(world.webmcpActionCount).toBe(1);
    
    mutated = false;
    // Now recycler should work (cost 140)
    const result = handlers.unlock_tech({ techId: "recycler" });
    expect(result.success).toBe(true);
    expect(mutated).toBe(true);
    if (result.success) {
      expect(result.changes).toEqual({ unlockedTech: "recycler" });
    }
    expect(world.researchPoints).toBe(30); // 170 - 140
    expect(world.unlockedTechs).toContain("recycler");
    expect(world.webmcpActionCount).toBe(2);
  });

  it("should return PREREQUISITE_NOT_MET for multi-level dependencies", () => {
    const world = createWorld(42);
    world.researchPoints = 1000;
    const handlers = createBuildToolHandlers(() => world);

    // automation requires electronics, which requires advanced_smelting
    const result = handlers.unlock_tech({ techId: "automation" });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("PREREQUISITE_NOT_MET");
      expect((result.error.details as { missingPrerequisites?: string[] }).missingPrerequisites).toContain("electronics");
    }
  });

  it("should succeed after unlocking full prerequisite chain and delivery gates via WebMCP handler", () => {
    const world = createWorld(42);
    world.researchPoints = 2000;
    world.delivered = { iron_gear: 20, steel_plate: 10, silicon_wafer: 10, microchip: 10 };
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    // Unlock filter_splitter first (80 RP)
    const r0 = handlers.unlock_tech({ techId: "filter_splitter" });
    expect(r0.success).toBe(true);
    expect(world.researchPoints).toBe(1920);

    // Unlock advanced_smelting (requires filter_splitter + iron_gear: 20, cost 240)
    mutated = false;
    const r1 = handlers.unlock_tech({ techId: "advanced_smelting" });
    expect(r1.success).toBe(true);
    expect(mutated).toBe(true);
    expect(world.researchPoints).toBe(1680); // 1920 - 240
    
    mutated = false;
    // Then unlock electronics (requires advanced_smelting + steel_plate: 10 + silicon_wafer: 10, cost 460)
    const r2 = handlers.unlock_tech({ techId: "electronics" });
    expect(r2.success).toBe(true);
    expect(mutated).toBe(true);
    expect(world.researchPoints).toBe(1220); // 1680 - 460
    
    mutated = false;
    // Finally unlock automation (requires electronics + microchip: 10, cost 900)
    const r3 = handlers.unlock_tech({ techId: "automation" });
    expect(r3.success).toBe(true);
    expect(mutated).toBe(true);
    expect(world.researchPoints).toBe(320); // 1220 - 900
    expect(world.unlockedTechs).toContain("automation");
  });

  it("supports coal_generator placement, endless_mining unlock, DELIVERY_GATE_NOT_MET, and INSUFFICIENT_RESOURCES", () => {
    const world = createWorld(42);
    world.researchPoints = 1000;
    const handlers = createBuildToolHandlers(() => world);

    // Place coal_generator (1 iron_plate + 2 iron_gear)
    const genRes = handlers.place_building({ x: 50, y: 50, type: "coal_generator", direction: "E" });
    expect(genRes.success).toBe(true);
    expect(world.webmcpActionCount).toBe(1);

    // DELIVERY_GATE_NOT_MET when filter_splitter unlocked but iron_gear < 20
    handlers.unlock_tech({ techId: "filter_splitter" });
    const gateRes = handlers.unlock_tech({ techId: "advanced_smelting" });
    expect(gateRes.success).toBe(false);
    if (!gateRes.success) {
      expect(gateRes.error.code).toBe("DELIVERY_GATE_NOT_MET");
    }

    // Endless mining unlock requires automation prereq, then succeeds via unlock_tech
    const lockedEndless = handlers.unlock_tech({ techId: "endless_mining" });
    expect(lockedEndless.success).toBe(false);
    world.unlockedTechs.push("automation");
    const endlessRes = handlers.unlock_tech({ techId: "endless_mining" });
    expect(endlessRes.success).toBe(true);
    expect(world.endlessResearch?.miningLevel).toBe(1);

    // INSUFFICIENT_RESOURCES when stockpile is empty
    world.stockpile = {};
    const emptyRes = handlers.place_building({ x: 51, y: 50, type: "smelter", direction: "E", recipeId: "iron_plate" });
    expect(emptyRes.success).toBe(false);
    if (!emptyRes.success) {
      expect(emptyRes.error.code).toBe("INSUFFICIENT_RESOURCES");
    }
  });

  it("should not call onWorldMutated when unlock_tech fails", () => {
    const world = createWorld(42);
    world.researchPoints = 50; // Insufficient
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    const result = handlers.unlock_tech({ techId: "underground_belt" });
    expect(result.success).toBe(false);
    expect(mutated).toBe(false);
  });

  it("should return INVALID_INPUT error for non-integer coordinates in place_building", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.place_building({ x: 10.5, y: 10, type: "belt", direction: "E" } as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should return INVALID_INPUT error for non-existent building type", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.place_building({ x: 10, y: 10, type: "invalid_type" as any, direction: "N" } as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should return INVALID_INPUT error for non-integer coordinates in place_belt_line", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.place_belt_line({ startX: 10.5, startY: 10, endX: 15, endY: 12 } as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should return INVALID_INPUT error for invalid cornerFirst value", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.place_belt_line({ startX: 10, startY: 10, endX: 15, endY: 12, cornerFirst: "z" as any } as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should return INVALID_INPUT error for non-integer coordinates in remove_area", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.remove_area({ x: 10.5, y: 10, width: 3, height: 1 } as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should return INVALID_INPUT error for negative width/height in remove_area", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.remove_area({ x: 10, y: 10, width: -1, height: 1 } as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should return INVALID_INPUT error for non-integer coordinates in set_recipe", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.set_recipe({ x: 10.5, y: 10, recipeId: "iron_plate" } as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should return INVALID_INPUT error for invalid action kind in batch_actions", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.batch_actions({ actions: [{ kind: "invalid_kind", input: {} }] } as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should return INVALID_INPUT error for non-integer coordinates in batch_actions place_building", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.batch_actions({
      actions: [{ kind: "place_building", input: { x: 10.5, y: 10, type: "belt", direction: "E" } }]
    } as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("should return INVALID_INPUT error for invalid type in batch_actions place_building", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const result = handlers.batch_actions({
      actions: [{ kind: "place_building", input: { x: 10, y: 10, type: "invalid_type" as any, direction: "E" } }]
    } as Record<string, unknown>);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe("INVALID_INPUT");
    }
  });

  it("supports rotate_building, repair_all (no-op vs repaired), undergroundMode, filterMaterial: null, and batch_actions atomic: false", () => {
    const world = createWorld(42);
    world.unlockedTechs.push("underground_belt", "filter_splitter");
    let mutatedCount = 0;
    const handlers = createBuildToolHandlers(() => world, () => { mutatedCount++; });

    // Place underground_belt with explicit undergroundMode "out"
    const ubRes = handlers.place_building({ x: 10, y: 10, type: "underground_belt", direction: "E", undergroundMode: "out" });
    expect(ubRes.success).toBe(true);
    const ubId = world.tiles[10]![10]!.buildingId!;
    expect(world.buildings[ubId]!.undergroundMode).toBe("out");

    // set_recipe switches undergroundMode to "in"
    const setUbRes = handlers.set_recipe({ x: 10, y: 10, undergroundMode: "in" });
    expect(setUbRes.success).toBe(true);
    expect(world.buildings[ubId]!.undergroundMode).toBe("in");

    // rotate_building rotates explicitly and clockwise when direction omitted
    const rotRes1 = handlers.rotate_building({ x: 10, y: 10, direction: "S" });
    expect(rotRes1.success).toBe(true);
    expect(world.buildings[ubId]!.direction).toBe("S");
    const rotRes2 = handlers.rotate_building({ x: 10, y: 10 });
    expect(rotRes2.success).toBe(true);
    expect(world.buildings[ubId]!.direction).toBe("W");

    // filter_splitter set_recipe with filterMaterial: null clears filter
    handlers.place_building({ x: 12, y: 10, type: "filter_splitter", direction: "E", filterMaterial: "slag" });
    const fsId = world.tiles[10]![12]!.buildingId!;
    expect(world.buildings[fsId]!.filterMaterial).toBe("slag");
    const clearRes = handlers.set_recipe({ x: 12, y: 10, filterMaterial: null });
    expect(clearRes.success).toBe(true);
    expect(world.buildings[fsId]!.filterMaterial).toBeUndefined();

    // repair_all with 0 faulted does NOT increment webmcpActionCount or fire onWorldMutated
    const countBeforeNoop = world.webmcpActionCount ?? 0;
    const mutatedBeforeNoop = mutatedCount;
    const noopRepair = handlers.repair_all({});
    expect(noopRepair.success).toBe(true);
    expect(world.webmcpActionCount).toBe(countBeforeNoop);
    expect(mutatedCount).toBe(mutatedBeforeNoop);

    // Fault a building and run repair_all -> increments count & fires onWorldMutated
    world.buildings[ubId]!.faulted = true;
    const realRepair = handlers.repair_all({});
    expect(realRepair.success).toBe(true);
    expect(world.buildings[ubId]!.faulted).toBe(false);
    expect(world.webmcpActionCount).toBe(countBeforeNoop + 1);
    expect(mutatedCount).toBe(mutatedBeforeNoop + 1);

    // batch_actions with atomic: false partial success + rotate_building & unlock_tech
    world.researchPoints = 200;
    const mutatedBeforeBatch = mutatedCount;
    const partialRes = handlers.batch_actions({
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 14, y: 10, type: "belt", direction: "E" } },
        { kind: "rotate_building", input: { x: 14, y: 10, direction: "N" } },
        { kind: "place_building", input: { x: 31, y: 31, type: "belt", direction: "E" } }, // fails OCCUPIED
        { kind: "unlock_tech", input: { techId: "sensor" } },
      ],
    });
    expect(partialRes.success).toBe(false);
    expect(mutatedCount).toBe(mutatedBeforeBatch + 1);
    expect(world.buildings[world.tiles[10]![14]!.buildingId!]!.direction).toBe("N");
    expect(world.unlockedTechs).toContain("sensor");
    if (!partialRes.success) {
      expect(partialRes.error.code).toBe("BATCH_FAILED");
      expect((partialRes.error.details as { succeededCount?: number; failedCount?: number }).succeededCount).toBe(3);
      expect((partialRes.error.details as { succeededCount?: number; failedCount?: number }).failedCount).toBe(1);
    }
  });

  it("validates and forwards replace in place_building and batch_actions, and supports place_belt_line over existing belts", () => {
    const world = createWorld(42);
    world.stockpile = { iron_plate: 20, iron_gear: 10, copper_wire: 10 };
    let mutatedCount = 0;
    const handlers = createBuildToolHandlers(() => world, () => { mutatedCount++; });

    // Invalid non-boolean replace -> INVALID_INPUT without mutating
    const invalidReplace = handlers.place_building({ x: 10, y: 10, type: "belt", direction: "E", replace: "true" as unknown });
    expect(invalidReplace.success).toBe(false);
    if (!invalidReplace.success) expect(invalidReplace.error.code).toBe("INVALID_INPUT");
    expect(mutatedCount).toBe(0);

    const invalidBatchReplace = handlers.batch_actions({
      actions: [{ kind: "place_building", input: { x: 10, y: 10, type: "belt", direction: "E", replace: 1 } }],
    });
    expect(invalidBatchReplace.success).toBe(false);
    if (!invalidBatchReplace.success) expect(invalidBatchReplace.error.code).toBe("INVALID_INPUT");

    // Place belt then replace: false rejects OCCUPIED; default/true replaces with smelter
    const beltRes = handlers.place_building({ x: 10, y: 10, type: "belt", direction: "E" });
    expect(beltRes.success).toBe(true);
    const noReplace = handlers.place_building({ x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate", replace: false });
    expect(noReplace.success).toBe(false);
    if (!noReplace.success) expect(noReplace.error.code).toBe("OCCUPIED");

    const replaced = handlers.place_building({ x: 10, y: 10, type: "smelter", direction: "N", recipeId: "iron_plate" });
    expect(replaced.success).toBe(true);
    expect(world.buildings[world.tiles[10]![10]!.buildingId!]!.type).toBe("smelter");

    // batch_actions forwards replace: false and replace: true
    const batchRes = handlers.batch_actions({
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 12, y: 10, type: "belt", direction: "E" } },
        { kind: "place_building", input: { x: 12, y: 10, type: "smelter", direction: "S", recipeId: "iron_plate", replace: false } },
        { kind: "place_building", input: { x: 12, y: 10, type: "smelter", direction: "S", recipeId: "iron_plate", replace: true } },
      ],
    });
    expect(batchRes.success).toBe(false);
    if (!batchRes.success) {
      expect((batchRes.error.details as { succeededCount?: number; failedCount?: number }).succeededCount).toBe(2);
      expect((batchRes.error.details as { succeededCount?: number; failedCount?: number }).failedCount).toBe(1);
    }
    expect(world.buildings[world.tiles[10]![12]!.buildingId!]!.type).toBe("smelter");

    // place_belt_line over existing belts updates direction in-place
    handlers.place_building({ x: 15, y: 10, type: "belt", direction: "N" });
    const lineRes = handlers.place_belt_line({ startX: 15, startY: 10, endX: 16, endY: 10 });
    expect(lineRes.success).toBe(true);
    if (lineRes.success) {
      expect(lineRes.changes).toEqual({ placedCount: 1, updatedCount: 1 });
    }
    expect(world.buildings[world.tiles[10]![15]!.buildingId!]!.direction).toBe("E");
  });

  it("repair_all returns INSUFFICIENT_RESOURCES when all faulted buildings are unaffordable, and reports partial repair counts", () => {
    const world = createWorld(42);
    world.stockpile = { iron_plate: 50 };
    let mutatedCount = 0;
    const handlers = createBuildToolHandlers(() => world, () => { mutatedCount++; });

    handlers.place_building({ x: 10, y: 10, type: "smelter", direction: "E", recipeId: "iron_plate" });
    handlers.place_building({ x: 12, y: 10, type: "smelter", direction: "E", recipeId: "iron_plate" });
    const b1 = world.buildings[world.tiles[10]![10]!.buildingId!]!;
    const b2 = world.buildings[world.tiles[10]![12]!.buildingId!]!;
    b1.faulted = true;
    b2.faulted = true;

    // 0 affordable -> failure with INSUFFICIENT_RESOURCES, no mutation callback or webmcpActionCount bump
    world.stockpile = { iron_plate: 1 };
    const countBeforeFail = world.webmcpActionCount ?? 0;
    const mutatedBeforeFail = mutatedCount;
    const failRes = handlers.repair_all({});
    expect(failRes.success).toBe(false);
    if (!failRes.success) {
      expect(failRes.error.code).toBe("INSUFFICIENT_RESOURCES");
      expect(failRes.error.details).toEqual({
        repairedCount: 0,
        skippedCount: 2,
        costSpent: {},
      });
    }
    expect(world.webmcpActionCount ?? 0).toBe(countBeforeFail);
    expect(mutatedCount).toBe(mutatedBeforeFail);

    // 1 affordable (2 iron_plate) -> succeeds with repairedCount=1, skippedCount=1, increments webmcpActionCount
    world.stockpile = { iron_plate: 2 };
    const partialRes = handlers.repair_all({});
    expect(partialRes.success).toBe(true);
    if (partialRes.success) {
      expect(partialRes.changes).toEqual({
        repairedCount: 1,
        skippedCount: 1,
        costSpent: { iron_plate: 2 },
      });
    }
    expect(b1.faulted).toBe(false);
    expect(b2.faulted).toBe(true);
    expect(world.webmcpActionCount).toBe(countBeforeFail + 1);
    expect(mutatedCount).toBe(mutatedBeforeFail + 1);
  });

  it("validates and forwards optional direction on place_belt_line for single-tile placement", () => {
    const world = createWorld(42);
    let mutated = false;
    const handlers = createBuildToolHandlers(() => world, () => { mutated = true; });

    const badDir = handlers.place_belt_line({ startX: 10, startY: 10, endX: 10, endY: 10, direction: "NE" });
    expect(badDir.success).toBe(false);
    if (!badDir.success) expect(badDir.error.code).toBe("INVALID_INPUT");
    expect(mutated).toBe(false);

    const okDir = handlers.place_belt_line({ startX: 10, startY: 10, endX: 10, endY: 10, direction: "W" });
    expect(okDir.success).toBe(true);
    expect(mutated).toBe(true);
    expect(world.buildings[world.tiles[10]![10]!.buildingId!]!.direction).toBe("W");
  });

  it("validates outputSplit and variantId on place_building, set_recipe, and batch_actions", () => {
    const world = createWorld(42);
    const handlers = createBuildToolHandlers(() => world);

    const badSplit = handlers.place_building({
      x: 10,
      y: 10,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
      outputSplit: "invalid_mode",
    });
    expect(badSplit.success).toBe(false);
    if (!badSplit.success) expect(badSplit.error.code).toBe("INVALID_INPUT");

    const badVariant = handlers.place_building({
      x: 10,
      y: 10,
      type: "belt",
      direction: "E",
      variantId: "nonexistent_variant",
    });
    expect(badVariant.success).toBe(false);
    if (!badVariant.success) expect(badVariant.error.code).toBe("INVALID_INPUT");

    const badSetSplit = handlers.set_recipe({
      x: 10,
      y: 10,
      outputSplit: "bad_split",
    });
    expect(badSetSplit.success).toBe(false);
    if (!badSetSplit.success) expect(badSetSplit.error.code).toBe("INVALID_INPUT");
  });

  it("supports Wave 1 2x2 placement, outputSplit, express_belt/buffer_belt belt lines, and batch_actions forwarding", () => {
    const world = createWorld(42);
    world.unlockedTechs.push("heavy_industry", "precision_engineering", "express_logistics");
    world.stockpile = {
      iron_plate: 500,
      iron_gear: 200,
      copper_plate: 200,
      copper_wire: 200,
    };
    for (let y = 8; y <= 20; y++) {
      for (let x = 8; x <= 20; x++) {
        world.tiles[y]![x]!.terrain = "grass";
        world.tiles[y]![x]!.deposit = null;
      }
    }

    let mutated = 0;
    const handlers = createBuildToolHandlers(() => world, () => { mutated++; });

    // Place 2x2 arc_smelter with outputSplit: "slag_right"
    const arcRes = handlers.place_building({
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
      outputSplit: "slag_right",
    });
    expect(arcRes.success).toBe(true);
    const arcId = world.tiles[10]![10]!.buildingId!;
    expect(world.tiles[11]![11]!.buildingId).toBe(arcId);
    expect(world.buildings[arcId]!.variantId).toBe("arc_smelter");
    expect(world.buildings[arcId]!.outputSplit).toBe("slag_right");

    // Update outputSplit from any of the 4 occupied tiles via set_recipe
    const splitRes = handlers.set_recipe({ x: 11, y: 11, outputSplit: "balanced" });
    expect(splitRes.success).toBe(true);
    expect(world.buildings[arcId]!.outputSplit).toBe("balanced");

    // Place express_belt line
    const beltRes = handlers.place_belt_line({
      startX: 10,
      startY: 14,
      endX: 13,
      endY: 14,
      variantId: "express_belt",
    });
    expect(beltRes.success).toBe(true);
    expect(world.buildings[world.tiles[14]![10]!.buildingId!]!.variantId).toBe("express_belt");

    // Batch actions with Wave 1 variant + belt line + set_recipe outputSplit
    const batchRes = handlers.batch_actions({
      atomic: true,
      actions: [
        {
          kind: "place_building",
          input: {
            x: 14,
            y: 10,
            type: "assembler",
            variantId: "press_assembler",
            direction: "S",
            recipeId: "iron_gear",
            outputSplit: "slag_right",
          },
        },
        {
          kind: "place_belt_line",
          input: { startX: 14, startY: 14, endX: 16, endY: 14, variantId: "buffer_belt" },
        },
        {
          kind: "set_recipe",
          input: { x: 15, y: 11, outputSplit: "balanced" },
        },
      ],
    });
    expect(batchRes.success).toBe(true);
    const pressId = world.tiles[11]![15]!.buildingId!;
    expect(world.buildings[pressId]!.variantId).toBe("press_assembler");
    expect(world.buildings[pressId]!.outputSplit).toBe("balanced");
    expect(world.buildings[world.tiles[14]![15]!.buildingId!]!.variantId).toBe("buffer_belt");
    expect(mutated).toBeGreaterThanOrEqual(4);
  });
});
