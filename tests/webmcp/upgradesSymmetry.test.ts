import { describe, it, expect } from "vitest";
import { createWorld } from "../../src/sim/world";
import { stepTicks } from "../../src/sim/engine";
import { placeBuilding, upgradeBuilding } from "../../src/sim/actions";
import { manualUnlockToolNode, getApAvailable, getZeroApOpsRemainingThisTick } from "../../src/sim/agentPolicy";
import { registerFactoryWebMcpTools } from "../../src/webmcp/bridge";
import { TOOL_SCHEMAS } from "../../src/webmcp/schemas";
import { formatWebMcpLogSummary } from "../../src/ui/webmcpPanel";
import { grantTestStockpile } from "../helpers";
import type { WorldState } from "../../src/sim/types";

function grantUpgradeStockpile(world: WorldState, amount = 5000): WorldState {
  grantTestStockpile(world, amount);
  world.stockpile = {
    ...(world.stockpile ?? {}),
    steel_plate: amount,
    circuit_board: amount,
    silicon_wafer: amount,
    microchip: amount,
  };
  return world;
}

function clearArea(world: WorldState, x1: number, y1: number, x2: number, y2: number): void {
  const ox = world.hubOrigin.x;
  const oy = world.hubOrigin.y;
  for (let y = y1; y <= y2; y++) {
    for (let x = x1; x <= x2; x++) {
      if (x >= ox && x <= ox + 1 && y >= oy && y <= oy + 1) continue;
      world.tiles[y]![x]!.terrain = "grass";
      world.tiles[y]![x]!.deposit = null;
    }
  }
}

describe("WebMCP Building Upgrades: Manual/MCP Complete Symmetry", () => {
  it("exposes upgradeLevel/upgrade on baseline tools from tick 0 without requiring tool_ops_control and produces identical state to manual actions", async () => {
    const manualWorld = createWorld(42);
    const mcpWorld = createWorld(42);
    clearArea(manualWorld, 10, 10, 20, 20);
    clearArea(mcpWorld, 10, 10, 20, 20);
    manualWorld.tiles[12]![10]!.deposit = { material: "iron_ore", remaining: 5000, initialAmount: 5000 };
    mcpWorld.tiles[12]![10]!.deposit = { material: "iron_ore", remaining: 5000, initialAmount: 5000 };
    grantUpgradeStockpile(manualWorld, 5000);
    grantUpgradeStockpile(mcpWorld, 5000);

    // Baseline WebMCP (0 unlocked tool nodes!)
    const mcp = registerFactoryWebMcpTools({ getWorld: () => mcpWorld });
    expect(mcp.registeredTools).toHaveLength(0); // no browser modelContext in Node

    // Manual: place miner Lv.2, place smelter Lv.1 -> upgrade to Lv.2 -> upgrade to Lv.3
    expect(placeBuilding(manualWorld, { x: 10, y: 12, type: "miner", direction: "E", upgradeLevel: 2 }).success).toBe(true);
    expect(placeBuilding(manualWorld, { x: 11, y: 12, type: "smelter", direction: "E", recipeId: "iron_plate" }).success).toBe(true);
    expect(upgradeBuilding(manualWorld, { x: 11, y: 12 }).success).toBe(true);
    expect(upgradeBuilding(manualWorld, { x: 11, y: 12, targetLevel: 3 }).success).toBe(true);

    // WebMCP: identical sequence from tick 0 (zero AI tool nodes unlocked!)
    const p1 = (await mcp.invokeTool("place_building", {
      x: 10,
      y: 12,
      type: "miner",
      direction: "E",
      upgradeLevel: 2,
    })) as { success: boolean };
    const p2 = (await mcp.invokeTool("place_building", {
      x: 11,
      y: 12,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
    })) as { success: boolean };
    const u1 = (await mcp.invokeTool("set_recipe", { x: 11, y: 12, upgrade: true })) as { success: boolean };
    const u2 = (await mcp.invokeTool("set_recipe", { x: 11, y: 12, upgradeLevel: 3 })) as { success: boolean };

    expect(p1.success).toBe(true);
    expect(p2.success).toBe(true);
    expect(u1.success).toBe(true);
    expect(u2.success).toBe(true);

    // Baseline inspect_region exposes upgradeLevel & nextUpgradeCost even without tool_telemetry
    const region = (await mcp.invokeTool("inspect_region", {
      x: 10,
      y: 12,
      width: 2,
      height: 1,
    })) as Array<{ x: number; building?: { upgradeLevel?: number; nextUpgradeCost?: Record<string, number> } }>;
    expect(region.find((t) => t.x === 10)?.building?.upgradeLevel).toBe(2);
    expect(region.find((t) => t.x === 10)?.building?.nextUpgradeCost).toEqual({
      iron_gear: 8,
      steel_plate: 4,
      circuit_board: 2,
    });
    expect(region.find((t) => t.x === 11)?.building?.upgradeLevel).toBe(3);
    expect(region.find((t) => t.x === 11)?.building?.nextUpgradeCost).toBeUndefined();

    // Baseline get_factory_summary exposes full upgradeCatalog at tick 0 (0 AP, 0 AI tool nodes)
    const summary = (await mcp.invokeTool("get_factory_summary", {})) as {
      upgradeCatalog?: Record<string, Record<string, Record<number, { cost: Record<string, number>; performanceRatio: number }>>>;
    };
    expect(summary.upgradeCatalog).toBeDefined();
    expect(Object.keys(summary.upgradeCatalog!)).toHaveLength(8);
    expect(summary.upgradeCatalog!.assembler!.press_assembler![3]!.performanceRatio).toBe(3);
    expect(summary.upgradeCatalog!.coal_generator!.steam_turbine![3]!.performanceRatio).toBe(2.5);
    expect(summary.upgradeCatalog!.miner!.standard![2]!.cost).toEqual({
      iron_plate: 8,
      iron_gear: 4,
      copper_wire: 4,
    });

    // Run 600 ticks on both worlds and assert identical simulation results
    stepTicks(manualWorld, 600);
    stepTicks(mcpWorld, 600);
    expect(mcpWorld.stockpile).toEqual(manualWorld.stockpile);
    expect(mcpWorld.buildings).toEqual(manualWorld.buildings);
    expect(mcpWorld.power).toEqual(manualWorld.power);
  });

  it("charges 1 AP for set_recipe upgrades even with tool_auto_repair unlocked, validates Stage 1 inputs at 0 AP, and enriches list_recipes with upgradeSpeedMultipliers", async () => {
    const world = createWorld(42);
    clearArea(world, 10, 10, 20, 20);
    grantUpgradeStockpile(world, 5000);
    world.researchPoints = 5000;
    expect(manualUnlockToolNode(world, "tool_survey").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_telemetry").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_ops_control").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_auto_repair").success).toBe(true);

    const mcp = registerFactoryWebMcpTools({ getWorld: () => world });
    await mcp.invokeTool("place_building", {
      x: 12,
      y: 12,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
    });

    // Stage 1 validation rejects invalid upgradeLevel at 0 AP
    const apBeforeInvalid = getApAvailable(world);
    const bad1 = (await mcp.invokeTool("set_recipe", { x: 12, y: 12, upgradeLevel: 1 })) as {
      success: boolean;
      error: { code: string };
    };
    const bad2 = (await mcp.invokeTool("set_recipe", { x: 12, y: 12, upgradeLevel: 4 })) as {
      success: boolean;
      error: { code: string };
    };
    const bad3 = (await mcp.invokeTool("set_recipe", { x: 12, y: 12, upgrade: "yes" })) as {
      success: boolean;
      error: { code: string };
    };
    const bad4 = (await mcp.invokeTool("set_recipe", { x: 12, y: 12, upgrade: false, upgradeLevel: 2 })) as {
      success: boolean;
      error: { code: string };
    };
    expect(bad1.success).toBe(false);
    expect(bad1.error.code).toBe("INVALID_INPUT");
    expect(bad2.error.code).toBe("INVALID_INPUT");
    expect(bad3.error.code).toBe("INVALID_INPUT");
    expect(bad4.success).toBe(false);
    expect(bad4.error.code).toBe("INVALID_INPUT");
    expect(getApAvailable(world)).toBe(apBeforeInvalid);

    // Upgrading via set_recipe ALWAYS costs 1 AP (not 0 AP even with tool_auto_repair!)
    const zeroBefore = getZeroApOpsRemainingThisTick(world);
    const upgRes = (await mcp.invokeTool("set_recipe", { x: 12, y: 12, upgrade: true })) as {
      success: boolean;
    };
    expect(upgRes.success).toBe(true);
    expect(getApAvailable(world)).toBe(apBeforeInvalid - 1);
    expect(getZeroApOpsRemainingThisTick(world)).toBe(zeroBefore);

    // list_recipes exposes upgradeSpeedMultipliers, upgradeOutputsPerMin, and upgradeCosts for all variants
    const recipes = (await mcp.invokeTool("list_recipes", { onlyUnlocked: false })) as Array<{
      id: string;
      variantRates: Record<
        string,
        {
          upgradeSpeedMultipliers: Record<number, number>;
          upgradeOutputsPerMin: Record<number, Record<string, number>>;
          upgradeCosts: Record<number, Record<string, number>>;
        }
      >;
    }>;
    const ironPlate = recipes.find((r) => r.id === "iron_plate")!;
    expect(ironPlate.variantRates.standard!.upgradeSpeedMultipliers).toEqual({ 1: 1, 2: 1.5, 3: 2 });
    expect(ironPlate.variantRates.arc_smelter!.upgradeSpeedMultipliers).toEqual({ 1: 3, 2: 5.5, 3: 8 });
    expect(ironPlate.variantRates.arc_smelter!.upgradeOutputsPerMin[3]).toEqual({ iron_plate: 480 });
    expect(ironPlate.variantRates.arc_smelter!.upgradeCosts[2]).toEqual({
      iron_plate: 36,
      iron_gear: 18,
      copper_wire: 20,
    });

    // Schema exposes upgrade / upgradeLevel in English
    const srProps = TOOL_SCHEMAS.set_recipe.inputSchema.properties as Record<string, Record<string, unknown>>;
    expect(srProps.upgrade?.type).toBe("boolean");
    expect(srProps.upgradeLevel?.enum).toEqual([2, 3]);
    const pbProps = TOOL_SCHEMAS.place_building.inputSchema.properties as Record<string, Record<string, unknown>>;
    expect(pbProps.upgradeLevel?.enum).toEqual([1, 2, 3]);

    // WebMCP log summary formats upgrade results & MAX_UPGRADE_LEVEL cleanly in Japanese
    const upgSummary = formatWebMcpLogSummary({
      id: 1,
      timestamp: "2026-12-19T00:00:00.000Z",
      toolName: "set_recipe",
      input: { x: 12, y: 12, upgrade: true },
      success: true,
      durationMs: 2,
      resultSummary: JSON.stringify({ success: true, changes: { upgraded: true, fromLevel: 1, toLevel: 2 } }),
    });
    expect(upgSummary).toBe("施設を Lv.2 に強化");

    const maxErrSummary = formatWebMcpLogSummary({
      id: 2,
      timestamp: "2026-12-19T00:00:00.000Z",
      toolName: "set_recipe",
      input: { x: 12, y: 12, upgrade: true },
      success: false,
      durationMs: 1,
      resultSummary: "Building already max",
      errorCode: "MAX_UPGRADE_LEVEL",
    });
    expect(maxErrSummary).toBe("既に最大強化段階です");

    // place_belt_line + batch_actions with upgradeLevel and Stage 1 validation
    expect(manualUnlockToolNode(world, "tool_belt_line").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_batch_small").success).toBe(true);
    const apPreBelt = getApAvailable(world);
    const badBelt = (await mcp.invokeTool("place_belt_line", {
      startX: 14,
      startY: 14,
      endX: 16,
      endY: 14,
      upgradeLevel: 5,
    })) as { success: boolean; error: { code: string } };
    expect(badBelt.success).toBe(false);
    expect(badBelt.error.code).toBe("INVALID_INPUT");
    expect(getApAvailable(world)).toBe(apPreBelt);

    const batchBelt = (await mcp.invokeTool("batch_actions", {
      actions: [
        {
          kind: "place_belt_line",
          input: { startX: 14, startY: 14, endX: 16, endY: 14, upgradeLevel: 2 },
        },
        {
          kind: "set_recipe",
          input: { x: 14, y: 14, upgrade: true },
        },
      ],
    })) as { success: boolean };
    expect(batchBelt.success).toBe(true);
    expect(world.buildings[world.tiles[14]![14]!.buildingId!]!.upgradeLevel).toBe(3);
    expect(world.buildings[world.tiles[14]![15]!.buildingId!]!.upgradeLevel).toBe(2);
  });
});
