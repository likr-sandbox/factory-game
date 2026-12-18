// Unit tests for simulation query layer
import { describe, it, expect } from "vitest";
import { createWorld, getHubCenter } from "../../src/sim/world";
import { stepTicks } from "../../src/sim/engine";
import { placeBuilding } from "../../src/sim/actions";
import { grantTestStockpile } from "../helpers";
import { getFactorySummary, inspectRegion, findResources, listRecipes, getMetrics, type TileEntry, type ResourceInfo, type RecipeInfo } from "../../src/sim/query";
import { TICKS_PER_MINUTE } from "../../src/sim/constants";

describe("Query Functions", () => {
  describe("getFactorySummary", () => {
    it("returns summary for empty world with hub", () => {
      const world = createWorld(12345);
      const summary = getFactorySummary(world);

      expect(summary.width).toBe(64);
      expect(summary.height).toBe(64);
      expect(summary.tick).toBe(0);
      expect(summary.hubOrigin).toEqual({ x: 31, y: 31 });
      expect(summary.buildingCount).toBe(1); // Just the hub
      expect(summary.delivered).toEqual({});
      expect(summary.unlockedTechs).toEqual([]);
      expect(summary.completedQuests).toEqual([]);
      expect(summary.researchPoints).toBe(0);
      expect(summary.techTree).toBeDefined();
      // Initial tech tree state: basic buildings unlocked, tech-gated buildings not unlocked
      expect(summary.techTree.undergroundBelt).toBe(false);
      expect(summary.techTree.filterSplitter).toBe(false);
      expect(summary.techTree.sensor).toBe(false);
      expect(summary.techTree.recycler).toBe(false);
      // Electronics tech not unlocked, but assembler building is unlocked by default
      expect(summary.techTree.electronics.assembler).toBe(true);
      expect(summary.techTree.electronics.circuitBoard).toBe(false);
      expect(summary.techTree.electronics.microchip).toBe(false);
      // Advanced smelting recipes not unlocked
      expect(summary.techTree.advancedSmelting.steelPlate).toBe(false);
      expect(summary.techTree.advancedSmelting.siliconWafer).toBe(false);
      // Automation module not unlocked
      expect(summary.techTree.automation.automationModule).toBe(false);
      expect(summary.tutorialProgress).toBeDefined();
      // Initial tutorial state: phase 1, currentStep not null (first step pending)
      expect(summary.tutorialProgress.phase).toBe(1);
      expect(summary.tutorialProgress.currentStep).not.toBeNull();
      expect(summary.activeQuests).toEqual([]);
      // SPM should be 0 initially
      expect(summary.spm).toBe(0);
    });

    it("counts buildings and tracks deliveries after actions", () => {
      const world = createWorld(42);
      
      // Find a position with iron_ore deposit for the miner
      const resources = findResources(world, { material: "iron_ore", limit: 1 });
      expect(resources.length).toBeGreaterThan(0);
      const minerPos = resources[0]!;
      
      // Place a miner on the deposit
      const result = placeBuilding(world, {
        x: minerPos.x,
        y: minerPos.y,
        type: "miner",
        direction: "E",
      });
      expect(result.success).toBe(true);

      // Step ticks to simulate mining
      stepTicks(world, 120);

      const summary = getFactorySummary(world);
      expect(summary.buildingCount).toBe(2); // hub + miner
      expect(summary.activeCount).toBeGreaterThanOrEqual(0);
    });

    it("calculates SPM from deliveryHistory over 3600 ticks", () => {
      const world = createWorld(42);
      
      // Manually add delivery history entries
      world.deliveryHistory = [
        { tick: 100, material: "automation_module", amount: 30 },
        { tick: 200, material: "microchip", amount: 20 },
      ];
      world.tick = TICKS_PER_MINUTE; // Set to 3600

      const summary = getFactorySummary(world);
      // spm tracks automation_module/min (30); electronicSpm/totalIpm include microchip (20)
      expect(summary.spm).toBe(30);
      expect(summary.electronicSpm).toBe(50);
      expect(summary.totalIpm).toBe(50);
      expect(summary.endgameRank).toBe("silver");
      expect(summary.power).toBeDefined();
      expect(summary.stockpile).toBeDefined();
      expect(summary.endlessResearch).toEqual({ miningLevel: 0, craftingLevel: 0 });
    });

    it("excludes deliveries outside the 3600 tick window", () => {
      const world = createWorld(42);
      
      // Add delivery at tick 0 and at current tick
      world.deliveryHistory = [
        { tick: 0, material: "automation_module", amount: 100 },
        { tick: TICKS_PER_MINUTE, material: "automation_module", amount: 50 },
      ];
      world.tick = TICKS_PER_MINUTE;

      const summary = getFactorySummary(world);
      // Window is [0, 3600], both entries are included
      // But only final/electronic materials count: automation_module counts
      expect(summary.spm).toBe(150);
    });
  });

  describe("inspectRegion", () => {
    it("returns tiles within bounds", () => {
      const world = createWorld(12345);
      const entries = inspectRegion(world, { x: 0, y: 0, width: 5, height: 5 });

      expect(entries.length).toBe(25);
      expect(entries[0]?.x).toBe(0);
      expect(entries[0]?.y).toBe(0);
      expect(entries[0]?.terrain).toBeDefined();
    });

    it("clamps region to max dimension", () => {
      const world = createWorld(12345);
      const entries = inspectRegion(world, { x: 0, y: 0, width: 30, height: 30 });

      // Should be clamped to 24x24 = 576 entries max
      expect(entries.length).toBeLessThanOrEqual(576);
    });

    it("clamps to map bounds", () => {
      const world = createWorld(12345);
      const entries = inspectRegion(world, { x: 60, y: 60, width: 10, height: 10 });

      // Should only return tiles within 64x64 bounds
      for (const entry of entries) {
        expect(entry.x).toBeLessThan(64);
        expect(entry.y).toBeLessThan(64);
      }
    });

    it("includes deposit and building info when present", () => {
      const world = createWorld(42);
      
      // Place a belt
      const result = placeBuilding(world, {
        x: 10,
        y: 10,
        type: "belt",
        direction: "E",
      });
      expect(result.success).toBe(true);

      const entries = inspectRegion(world, { x: 9, y: 9, width: 3, height: 3 });
      const beltEntry = entries.find((e: TileEntry) => e.x === 10 && e.y === 10);

      expect(beltEntry?.building).toBeDefined();
      expect(beltEntry?.building?.type).toBe("belt");
      expect(beltEntry?.building?.direction).toBe("E");
    });
  });

  describe("findResources", () => {
    it("finds all resources sorted by distance", () => {
      const world = createWorld(12345);
      const resources = findResources(world);

      expect(resources.length).toBeGreaterThan(0);
      
      // Verify sorted by Manhattan distance
      for (let i = 1; i < resources.length; i++) {
        expect(resources[i]!.distanceManhattan).toBeGreaterThanOrEqual(resources[i - 1]!.distanceManhattan);
      }
    });

    it("filters by material", () => {
      const world = createWorld(12345);
      const ironResources = findResources(world, { material: "iron_ore" });

      expect(ironResources.length).toBeGreaterThan(0);
      expect(ironResources.every((r: ResourceInfo) => r.material === "iron_ore")).toBe(true);
    });

    it("filters available resources", () => {
      const world = createWorld(12345);
      
      // All resources should be available initially
      const available = findResources(world, { onlyAvailable: true });
      expect(available.every((r: ResourceInfo) => r.remaining > 0)).toBe(true);

      // Include depleted (should still find resources since none depleted yet)
      const all = findResources(world, { onlyAvailable: false });
      expect(all.length).toBe(available.length);
    });

    it("applies limit", () => {
      const world = createWorld(12345);
      const limited = findResources(world, { limit: 5 });

      expect(limited.length).toBeLessThanOrEqual(5);
    });

    it("computes correct distances from hubCenter (31.5, 31.5)", () => {
      const world = createWorld(12345);
      const hc = getHubCenter(world);
      expect(hc).toEqual({ x: 31.5, y: 31.5 });
      const resources = findResources(world, { limit: 10 });

      for (const r of resources) {
        const expectedManhattan = Math.abs(r.x - hc.x) + Math.abs(r.y - hc.y);
        const expectedEuclidean = Math.sqrt(
          Math.pow(r.x - hc.x, 2) + Math.pow(r.y - hc.y, 2)
        );
        expect(r.distanceManhattan).toBe(expectedManhattan);
        expect(r.distanceEuclidean).toBeCloseTo(expectedEuclidean);
      }
    });
  });

  describe("listRecipes", () => {
    it("returns all recipes from catalog", () => {
      const world = createWorld(12345);
      const recipes = listRecipes(world);

      expect(recipes.length).toBeGreaterThan(0);
      
      // Check structure
      for (const recipe of recipes) {
        expect(recipe.id).toBeDefined();
        expect(recipe.nameJa).toBeDefined();
        expect(recipe.building).toMatch(/^(smelter|assembler)$/);
        expect(recipe.craftTicks).toBeGreaterThan(0);
        expect(recipe.inputs).toBeDefined();
        expect(recipe.outputs).toBeDefined();
      }
    });

    it("marks basic recipes as unlocked and tech-gated recipes as locked", () => {
      const world = createWorld(12345);
      const recipes = listRecipes(world);

      // Basic recipes should be unlocked by default
      const ironPlateRecipe = recipes.find((r: RecipeInfo) => r.id === "iron_plate");
      const copperPlateRecipe = recipes.find((r: RecipeInfo) => r.id === "copper_plate");
      const ironGearRecipe = recipes.find((r: RecipeInfo) => r.id === "iron_gear");
      const copperWireRecipe = recipes.find((r: RecipeInfo) => r.id === "copper_wire");
      
      expect(ironPlateRecipe).toBeDefined();
      expect(copperPlateRecipe).toBeDefined();
      expect(ironGearRecipe).toBeDefined();
      expect(copperWireRecipe).toBeDefined();
      expect((ironPlateRecipe?.unlocked as boolean)).toBe(true);
      expect((copperPlateRecipe?.unlocked as boolean)).toBe(true);
      expect((ironGearRecipe?.unlocked as boolean)).toBe(true);
      expect((copperWireRecipe?.unlocked as boolean)).toBe(true);

      // Tech-gated recipes should NOT be unlocked initially
      const steelPlateRecipe = recipes.find((r: RecipeInfo) => r.id === "steel_plate");
      const circuitBoardRecipe = recipes.find((r: RecipeInfo) => r.id === "circuit_board");
      const microchipRecipe = recipes.find((r: RecipeInfo) => r.id === "microchip");
      const automationModuleRecipe = recipes.find((r: RecipeInfo) => r.id === "automation_module");
      
      expect(steelPlateRecipe).toBeDefined();
      expect(circuitBoardRecipe).toBeDefined();
      expect(microchipRecipe).toBeDefined();
      expect(automationModuleRecipe).toBeDefined();
      expect((steelPlateRecipe?.unlocked as boolean)).toBe(false);
      expect((circuitBoardRecipe?.unlocked as boolean)).toBe(false);
      expect((microchipRecipe?.unlocked as boolean)).toBe(false);
      expect((automationModuleRecipe?.unlocked as boolean)).toBe(false);
    });

    it("includes unlocked status", () => {
      const world = createWorld(12345);
      const recipes = listRecipes(world);

      // Some recipes should be unlocked by default
      const defaultUnlocked = recipes.filter((r: RecipeInfo) => r.unlocked);
      expect(defaultUnlocked.length).toBeGreaterThan(0);
    });

    it("filters by unlocked when requested", () => {
      const world = createWorld(12345);
      const allRecipes = listRecipes(world);
      const unlockedOnly = listRecipes(world, { onlyUnlocked: true });

      expect(unlockedOnly.length).toBeLessThanOrEqual(allRecipes.length);
      expect(unlockedOnly.every((r: RecipeInfo) => r.unlocked)).toBe(true);
    });
  });

  describe("getMetrics", () => {
    it("returns SPM and bottlenecks", () => {
      const world = createWorld(12345);
      const metrics = getMetrics(world);

      expect(metrics.spm).toBeGreaterThanOrEqual(0);
      expect(metrics.deliveriesPerMinute).toBeDefined();
      expect(Array.isArray(metrics.bottlenecks)).toBe(true);
      expect(Array.isArray(metrics.alerts)).toBe(true);
      expect(metrics.researchPoints).toBe(0);
    });

    it("tracks delivery rates per material using history", () => {
      const world = createWorld(42);

      // Manually add delivery history
      world.deliveryHistory = [
        { tick: 100, material: "automation_module", amount: 30 },
        { tick: 200, material: "microchip", amount: 20 },
      ];
      world.tick = TICKS_PER_MINUTE;

      const metrics = getMetrics(world);
      // spm tracks automation_module/min (30); electronicSpm & totalIpm include microchip (20)
      expect(metrics.spm).toBe(30);
      expect(metrics.electronicSpm).toBe(50);
      expect(metrics.totalIpm).toBe(50);
      expect(metrics.endgameRank).toBe("silver");
      expect(metrics.power.supplyKw).toBe(100);
      expect(metrics.deliveriesPerMinute.automation_module).toBe(30);
      expect(metrics.deliveriesPerMinute.microchip).toBe(20);
    });

    it("identifies bottleneck candidates", () => {
      const world = createWorld(12345);

      // Place an isolated belt with no items
      placeBuilding(world, { x: 50, y: 50, type: "belt", direction: "E" });

      const metrics = getMetrics(world);
      // Belt might show as idle or not depending on implementation
      expect(Array.isArray(metrics.bottlenecks)).toBe(true);
    });

    it("generates alerts for faulted/depleted buildings", () => {
      const world = createWorld(12345);

      // No faulted or depleted buildings initially
      const metrics = getMetrics(world);
      expect(metrics.alerts.length).toBe(0);
    });

    it("supports custom window size with proper normalization for both spm and deliveriesByMaterial", () => {
      const world = createWorld(12345);
      
      // Add 30 automation_modules in 30 ticks
      world.deliveryHistory = [
        { tick: 0, material: "automation_module", amount: 30 },
      ];
      world.tick = 30;

      // With windowTicks=30, scale = 3600/30 = 120, so 30 * 120 = 3600 spm
      const metrics30 = getMetrics(world, { windowTicks: 30 });
      expect(metrics30.spm).toBe(3600);
      expect(metrics30.deliveriesPerMinute.automation_module).toBe(3600);

      // With default windowTicks=3600, scale = 3600/3600 = 1, so 30 * 1 = 30 spm
      const metricsDefault = getMetrics(world, { windowTicks: TICKS_PER_MINUTE });
      expect(metricsDefault.spm).toBe(30);
      expect(metricsDefault.deliveriesPerMinute.automation_module).toBe(30);
    });

    it("normalizes deliveriesByMaterial and spm consistently for non-default windowTicks", () => {
      const world = createWorld(12345);
      
      // Add deliveries over 1800 ticks (half minute)
      world.deliveryHistory = [
        { tick: 0, material: "automation_module", amount: 60 },
        { tick: 900, material: "microchip", amount: 30 },
      ];
      world.tick = 1800;

      // windowTicks=1800, scale = 3600/1800 = 2
      const metrics = getMetrics(world, { windowTicks: 1800 });
      
      // 60 * 2 = 120 automation_module, 30 * 2 = 60 microchip
      expect(metrics.deliveriesPerMinute.automation_module).toBe(120);
      expect(metrics.deliveriesPerMinute.microchip).toBe(60);
      expect(metrics.spm).toBe(120);
      expect(metrics.electronicSpm).toBe(180);
      expect(metrics.endgameRank).toBe("gold");
    });
  });

  describe("Integration test with world simulation", () => {
    it("full workflow: build, run, query", () => {
      const world = createWorld(999);

      // Find a valid iron_ore deposit position for the miner
      // where (x+1, y) and (x+2, y) are in-bounds grass tiles with buildingId === null
      const resources = findResources(world, { material: "iron_ore", limit: 20 });
      expect(resources.length).toBeGreaterThan(0);
      
      let minerPos: { x: number; y: number } | null = null;
      for (const resource of resources) {
        const beltX = resource.x + 1;
        const smelterX = resource.x + 2;
        
        // Check in-bounds
        if (beltX >= world.width || smelterX >= world.width) continue;
        
        // Check belt position is grass with no building
        const beltTile = world.tiles[resource.y]?.[beltX];
        if (!beltTile || beltTile.terrain !== "grass" || beltTile.buildingId !== null) continue;
        
        // Check smelter position is grass with no building
        const smelterTile = world.tiles[resource.y]?.[smelterX];
        if (!smelterTile || smelterTile.terrain !== "grass" || smelterTile.buildingId !== null) continue;
        
        minerPos = { x: resource.x, y: resource.y };
        break;
      }
      
      expect(minerPos).not.toBeNull();
      const pos = minerPos!;

      // Setup: Place a simple production line
      // Miner at deposit position facing East
      const minerResult = placeBuilding(world, {
        x: pos.x,
        y: pos.y,
        type: "miner",
        direction: "E",
      });
      expect(minerResult.success).toBe(true);

      // Belt next to miner
      const beltResult = placeBuilding(world, {
        x: pos.x + 1,
        y: pos.y,
        type: "belt",
        direction: "E",
      });
      expect(beltResult.success).toBe(true);

      // Smelter at (minerPos.x + 2, minerPos.y) 
      const smelterResult = placeBuilding(world, {
        x: pos.x + 2,
        y: pos.y,
        type: "smelter",
        direction: "S",
        recipeId: "iron_plate",
      });
      expect(smelterResult.success).toBe(true);

      // Step the simulation
      stepTicks(world, 300);

      // Query the state
      const summary = getFactorySummary(world);
      expect(summary.tick).toBe(300);
      expect(summary.buildingCount).toBe(4); // hub + miner + belt + smelter

      // Inspect the region around our production line (around miner position)
      const region = inspectRegion(world, { 
        x: Math.max(0, pos.x - 2), 
        y: Math.max(0, pos.y - 2), 
        width: 10, 
        height: 10 
      });
      expect(region.some((e: TileEntry) => e.building?.type === "miner")).toBe(true);
      expect(region.some((e: TileEntry) => e.building?.type === "smelter")).toBe(true);

      // Find nearby resources
      const ironResources = findResources(world, { material: "iron_ore", limit: 5 });
      expect(ironResources.length).toBeGreaterThan(0);

      // Get metrics
      const metrics = getMetrics(world);
      expect(metrics.spm).toBeGreaterThanOrEqual(0);
    });
  });

  describe("Regression tests for issue21", () => {
    describe("getFactorySummary activeCount", () => {
      it("should count non-hub, non-faulted buildings as active", () => {
        const world = createWorld(42);
        
        // Initially only hub exists
        const summary1 = getFactorySummary(world);
        expect(summary1.buildingCount).toBe(1);
        expect(summary1.activeCount).toBe(0); // hub is excluded from activeCount
        
        // Add a miner
        const resources = findResources(world, { material: "iron_ore", limit: 1 });
        expect(resources.length).toBeGreaterThan(0);
        placeBuilding(world, {
          x: resources[0]!.x,
          y: resources[0]!.y,
          type: "miner",
          direction: "E",
        });
        
        const summary2 = getFactorySummary(world);
        expect(summary2.buildingCount).toBe(2); // hub + miner
        expect(summary2.activeCount).toBe(1); // miner is active (not hub, not faulted)
        
        // Add a belt
        placeBuilding(world, {
          x: resources[0]!.x + 1,
          y: resources[0]!.y,
          type: "belt",
          direction: "E",
        });
        
        const summary3 = getFactorySummary(world);
        expect(summary3.buildingCount).toBe(3); // hub + miner + belt
        expect(summary3.activeCount).toBe(2); // miner + belt are active
      });

      it("should exclude faulted buildings from activeCount", () => {
        const world = createWorld(42);
        
        // Place a miner
        const resources = findResources(world, { material: "iron_ore", limit: 1 });
        placeBuilding(world, {
          x: resources[0]!.x,
          y: resources[0]!.y,
          type: "miner",
          direction: "E",
        });
        
        let summary = getFactorySummary(world);
        expect(summary.activeCount).toBe(1);
        
        // Fault the building by manually setting faulted flag
        const buildingId = Object.keys(world.buildings).find(
          id => world.buildings[id]?.type === "miner"
        );
        if (buildingId && world.buildings[buildingId]) {
          world.buildings[buildingId].faulted = true;
        }
        
        summary = getFactorySummary(world);
        expect(summary.activeCount).toBe(0); // miner is now faulted
        expect(summary.faultedCount).toBe(1);
      });
    });

    describe("inspectRegion negative coordinates", () => {
      it("should handle negative x coordinate", () => {
        const world = createWorld(12345);
        
        // Request region starting at negative x
        const entries = inspectRegion(world, { x: -5, y: 0, width: 10, height: 5 });
        
        // Should return tiles from x=0 to x=4 (5 tiles wide)
        expect(entries.length).toBe(25); // 5 * 5
        expect(entries[0]?.x).toBe(0);
        expect(entries[entries.length - 1]?.x).toBeLessThan(5);
      });

      it("should handle negative y coordinate", () => {
        const world = createWorld(12345);
        
        // Request region starting at negative y
        const entries = inspectRegion(world, { x: 0, y: -5, width: 5, height: 10 });
        
        // Should return tiles from y=0 to y=4 (5 tiles tall)
        expect(entries.length).toBe(25); // 5 * 5
        expect(entries[0]?.y).toBe(0);
        expect(entries[entries.length - 1]?.y).toBeLessThan(5);
      });

      it("should handle both negative x and y coordinates", () => {
        const world = createWorld(12345);
        
        // Request region with both negative coordinates
        const entries = inspectRegion(world, { x: -5, y: -5, width: 10, height: 10 });
        
        // Should return tiles from (0,0) to (4,4) = 25 tiles
        expect(entries.length).toBe(25);
        for (const entry of entries) {
          expect(entry.x).toBeGreaterThanOrEqual(0);
          expect(entry.x).toBeLessThan(5);
          expect(entry.y).toBeGreaterThanOrEqual(0);
          expect(entry.y).toBeLessThan(5);
        }
      });

      it("should handle region completely outside bounds", () => {
        const world = createWorld(12345);
        
        // Request region completely outside map
        const entries = inspectRegion(world, { x: -50, y: -50, width: 10, height: 10 });
        
        // Should return empty array
        expect(entries.length).toBe(0);
      });

      it("should include building filterMaterial when present", () => {
        const world = createWorld(42);
        
        // Give enough research points and unlock filter_splitter tech
        world.researchPoints = 200;
        world.unlockedTechs.push("filter_splitter");
        
        // Place a filter splitter with filter material
        const result = placeBuilding(world, {
          x: 10,
          y: 10,
          type: "filter_splitter",
          direction: "E",
          filterMaterial: "iron_plate",
        });
        expect(result.success).toBe(true);
        
        const entries = inspectRegion(world, { x: 9, y: 9, width: 3, height: 3 });
        const splitterEntry = entries.find((e: TileEntry) => e.x === 10 && e.y === 10);
        
        expect(splitterEntry?.building).toBeDefined();
        expect(splitterEntry?.building?.filterMaterial).toBe("iron_plate");
      });
    });
  });

  describe("World isolation and 3600 tick window", () => {
    it("should use TICKS_PER_MINUTE (3600) as default window", () => {
      const world = createWorld(42);
      
      // Add delivery at tick 0
      world.deliveryHistory = [
        { tick: 0, material: "automation_module", amount: 100 },
      ];
      world.tick = TICKS_PER_MINUTE; // 3600

      // Default window is [0, 3600], entry at tick 0 is included
      const metrics = getMetrics(world);
      expect(metrics.spm).toBe(100);
    });

    it("should exclude deliveries older than 3600 ticks", () => {
      const world = createWorld(42);
      
      // Add delivery at tick 0, but current tick is 7200
      world.deliveryHistory = [
        { tick: 0, material: "automation_module", amount: 100 },
      ];
      world.tick = TICKS_PER_MINUTE * 2; // 7200

      // Default window is [3600, 7200], entry at tick 0 is excluded
      const metrics = getMetrics(world);
      expect(metrics.spm).toBe(0);
    });

    it("should maintain isolation between different world instances", () => {
      const world1 = createWorld(1);
      const world2 = createWorld(2);
      
      world1.deliveryHistory = [{ tick: 100, material: "automation_module", amount: 50 }];
      world1.tick = TICKS_PER_MINUTE;
      
      world2.deliveryHistory = [{ tick: 100, material: "microchip", amount: 25 }];
      world2.tick = TICKS_PER_MINUTE;

      const metrics1 = getMetrics(world1);
      const metrics2 = getMetrics(world2);

      expect(metrics1.spm).toBe(50);
      expect(metrics2.spm).toBe(0);
      expect(metrics2.electronicSpm).toBe(25);
      expect(metrics1.deliveriesPerMinute.automation_module).toBe(50);
      expect(metrics1.deliveriesPerMinute.microchip).toBeUndefined();
      expect(metrics2.deliveriesPerMinute.automation_module).toBeUndefined();
      expect(metrics2.deliveriesPerMinute.microchip).toBe(25);
    });

    it("deduplicates alerts by matching alertType so jam does not suppress faulted or depleted alerts", () => {
      const world = createWorld(42);
      world.tiles[10]![10]!.deposit = { material: "iron_ore", remaining: 0, initialAmount: 100 };
      const minerId = `miner_10_10`;
      world.buildings[minerId] = {
        id: minerId,
        type: "miner",
        x: 10,
        y: 10,
        direction: "E",
        inputBuffer: {},
        outputBuffer: {},
        beltItems: [],
        craftProgress: 0,
        roundRobinIndex: 0,
        faulted: true,
        load: 0,
        idleTicks: 0,
        blockedTicks: 200, // Triggers "jam" sensor alert
      };
      world.tiles[10]![10]!.buildingId = minerId;

      // Place sensor adjacent to miner at (10, 11)
      world.buildings["sensor_10_11"] = {
        id: "sensor_10_11",
        type: "sensor",
        x: 10,
        y: 11,
        direction: "N",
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
      world.tiles[11]![10]!.buildingId = "sensor_10_11";

      const metrics = getMetrics(world);
      const minerAlerts = metrics.alerts.filter((a) => a.buildingId === minerId);

      // Sensor emits: jam, overload, depleted (3 alerts).
      // Non-sensor faulted & depleted loops must NOT duplicate overload or depleted.
      expect(minerAlerts).toHaveLength(3);
      expect(minerAlerts.some((a) => a.type === "jam")).toBe(true);
      expect(minerAlerts.some((a) => a.type === "overload")).toBe(true);
      expect(minerAlerts.filter((a) => a.type === "depleted")).toHaveLength(1);
    });

    it("inspectRegion exposes full Phase 3 telemetry and depleted deposits, and getMetrics filters bottlenecks & deduplicates alerts", () => {
      const world = createWorld(42);
      grantTestStockpile(world);
      world.unlockedTechs.push("sensor", "underground_belt");
      world.tiles[10]![10]!.deposit = { material: "iron_ore", remaining: 100, initialAmount: 500 };

      // 1) Monitored high-load smelter + depleted deposit miner + underground_belt + coal_generator
      placeBuilding(world, { x: 10, y: 12, type: "sensor", direction: "N" });
      const smelterRes = placeBuilding(world, { x: 10, y: 11, type: "smelter", direction: "E", recipeId: "iron_plate" });
      const smelter = world.buildings[smelterRes.success ? smelterRes.buildingId! : ""]!;
      smelter.load = 3600;
      smelter.blockedTicks = 15; // Below 30 -> excluded from bottlenecks
      smelter.idleTicks = 45;    // Below 60 -> excluded from bottlenecks
      smelter.inputBuffer.iron_ore = 3;
      smelter.outputBuffer.iron_plate = 2;

      const minerRes = placeBuilding(world, { x: 10, y: 10, type: "miner", direction: "E" });
      expect(minerRes.success).toBe(true);
      const minerId = minerRes.success ? minerRes.buildingId! : "";
      world.tiles[10]![10]!.deposit!.remaining = 0;

      const beltRes = placeBuilding(world, { x: 11, y: 11, type: "belt", direction: "E" });
      const belt = world.buildings[beltRes.success ? beltRes.buildingId! : ""]!;
      belt.beltItems.push({ material: "iron_plate", movedAtTick: 12 });
      belt.blockedTicks = 30; // >= 30 -> included in bottlenecks

      const ubRes = placeBuilding(world, { x: 12, y: 11, type: "underground_belt", direction: "E", undergroundMode: "in" });
      expect(ubRes.success).toBe(true);

      const genRes = placeBuilding(world, { x: 13, y: 11, type: "coal_generator", direction: "E" });
      const gen = world.buildings[genRes.success ? genRes.buildingId! : ""]!;
      gen.fuelTicksRemaining = 120;

      // Unmonitored faulted building -> emits "faulted" (not "overload")
      const faultRes = placeBuilding(world, { x: 20, y: 20, type: "smelter", direction: "E", recipeId: "iron_plate" });
      const faultB = world.buildings[faultRes.success ? faultRes.buildingId! : ""]!;
      faultB.faulted = true;
      faultB.idleTicks = 60; // >= 60 -> included in bottlenecks

      world.sensorEvents = [{
        tick: 50,
        sensorId: "sensor_10_12",
        buildingId: smelter.id,
        buildingType: "smelter",
        x: 10,
        y: 11,
        eventType: "high_load",
        message: "高負荷",
      }];

      const region = inspectRegion(world, { x: 10, y: 10, width: 4, height: 3 });
      const depTile = region.find((t) => t.x === 10 && t.y === 10)!;
      expect(depTile.deposit).toEqual({ material: "iron_ore", remaining: 0, initialAmount: 500 });

      const smTile = region.find((t) => t.x === 10 && t.y === 11)!;
      expect(smTile.building).toMatchObject({
        load: 3600,
        loadRatio: 0.5,
        blockedTicks: 15,
        idleTicks: 45,
        sensorProtected: true,
        inputBuffer: { iron_ore: 3 },
        outputBuffer: { iron_plate: 2 },
      });
      expect(region.find((t) => t.x === 11 && t.y === 11)!.building!.beltItems).toEqual([
        { material: "iron_plate", movedAtTick: 12 },
      ]);
      expect(region.find((t) => t.x === 12 && t.y === 11)!.building!.undergroundMode).toBe("in");
      expect(region.find((t) => t.x === 13 && t.y === 11)!.building!.fuelTicksRemaining).toBe(120);

      const metrics = getMetrics(world);
      expect(metrics.sensorEvents).toHaveLength(1);
      expect(metrics.bottlenecks.map((b) => b.buildingId)).toContain(belt.id);
      expect(metrics.bottlenecks.map((b) => b.buildingId)).toContain(faultB.id);
      expect(metrics.bottlenecks.map((b) => b.buildingId)).not.toContain(smelter.id);

      // Deduplicated alerts: monitored miner has 1 depleted, unmonitored faultB has 1 faulted
      expect(metrics.alerts.filter((a) => a.buildingId === minerId && a.type === "depleted")).toHaveLength(1);
      expect(metrics.alerts.filter((a) => a.buildingId === faultB.id && a.type === "faulted")).toHaveLength(1);
    });

    it("exposes agentCapabilities on summary, per-building utilization (excluding hub/sensor) on inspectRegion, and aggregate utilization on getMetrics", () => {
      const world = createWorld(2026);
      grantTestStockpile(world, 500);
      world.unlockedTechs.push("sensor");

      world.tiles[31]![30]!.terrain = "grass";
      world.tiles[31]![30]!.deposit = { material: "iron_ore", remaining: 500, initialAmount: 500 };
      const minerRes = placeBuilding(world, { x: 30, y: 31, type: "miner", direction: "E" });
      expect(minerRes.success).toBe(true);
      expect(placeBuilding(world, { x: 30, y: 30, type: "sensor", direction: "N" }).success).toBe(true);

      stepTicks(world, 60);

      const summary = getFactorySummary(world);
      expect(summary.agentCapabilities).toMatchObject({
        unlockedToolNodes: [],
        ap: { current: 12, max: 12, regenPerMinute: 20, nextApInTicks: 0 },
        telemetryScope: "none",
      });

      const region = inspectRegion(world, { x: 30, y: 30, width: 2, height: 2 });
      const minerTile = region.find((t) => t.x === 30 && t.y === 31)!;
      const sensorTile = region.find((t) => t.x === 30 && t.y === 30)!;
      const hubTile = region.find((t) => t.x === 31 && t.y === 31)!;

      expect(minerTile.building?.utilization).toEqual({
        windowTicks: 60,
        utilizationPct: 100,
        starvedPct: 0,
        blockedPct: 0,
        theoreticalPerMin: 60,
        actualPerMin: 60,
      });
      expect(sensorTile.building?.utilization).toBeUndefined();
      expect(hubTile.building?.utilization).toBeUndefined();

      const metrics = getMetrics(world);
      expect(metrics.utilization).toEqual({
        trackedBuildings: 1,
        avgUtilizationPct: 100,
        avgStarvedPct: 0,
        avgBlockedPct: 0,
        byType: {
          miner: {
            count: 1,
            avgUtilizationPct: 100,
            avgStarvedPct: 0,
            avgBlockedPct: 0,
          },
        },
      });
    });
  });
});
