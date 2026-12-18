import { describe, it, expect } from "vitest";
import { createWorld, oppositeDirection } from "../../src/sim/world";
import { stepTicks } from "../../src/sim/engine";
import { placeBuilding, placeBeltLine } from "../../src/sim/actions";
import { unlockTech } from "../../src/sim/progression";
import { manualUnlockToolNode } from "../../src/sim/agentPolicy";
import { getFactorySummary, getMetrics } from "../../src/sim/query";
import { getBuildingUtilization } from "../../src/sim/utilization";
import { isSteamTurbineLakeside } from "../../src/sim/variants";
import { calculatePowerGridBreakdown } from "../../src/sim/power";
import { OVERLOAD_THRESHOLD } from "../../src/sim/catalog";
import { registerFactoryWebMcpTools } from "../../src/webmcp/bridge";
import { grantTestStockpile } from "../helpers";
import type {
  BuildingState,
  Direction,
  MaterialId,
  WorldState,
} from "../../src/sim/types";
import type {
  ModelContextLike,
  ModelContextRegisterOptions,
  ModelContextToolDefinition,
} from "../../src/webmcp/types";

function clearGrassArea(
  world: WorldState,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): void {
  const ox = world.hubOrigin.x;
  const oy = world.hubOrigin.y;
  for (let y = y1; y <= y2; y++) {
    for (let x = x1; x <= x2; x++) {
      if (x >= ox && x <= ox + 1 && y >= oy && y <= oy + 1) continue;
      const tile = world.tiles[y]?.[x];
      if (tile) {
        tile.terrain = "grass";
        tile.deposit = null;
      }
    }
  }
}

function setDeposit(
  world: WorldState,
  x: number,
  y: number,
  material: Extract<MaterialId, "iron_ore" | "copper_ore" | "coal" | "silica_sand">,
  amount = 50000
): void {
  const tile = world.tiles[y]?.[x];
  if (!tile) throw new Error(`Out of bounds deposit (${x},${y})`);
  tile.terrain = "grass";
  tile.deposit = {
    material,
    remaining: amount,
    initialAmount: amount,
  };
}

function mustPlace(
  world: WorldState,
  input: Parameters<typeof placeBuilding>[1]
): BuildingState {
  const res = placeBuilding(world, input);
  if (!res.success || !res.buildingId) {
    throw new Error(
      `placeBuilding(${input.type}:${input.variantId ?? "standard"} @ ${input.x},${input.y}) failed: ${
        res.success ? "no id" : `${res.error.code}: ${res.error.message}`
      }`
    );
  }
  return world.buildings[res.buildingId]!;
}

function mustBeltLine(
  world: WorldState,
  input: Parameters<typeof placeBeltLine>[1]
): void {
  const res = placeBeltLine(world, input);
  if (!res.success) {
    throw new Error(
      `placeBeltLine(${input.startX},${input.startY} -> ${input.endX},${input.endY}) failed: ${res.error.code}: ${res.error.message}`
    );
  }
}

function mustUnlockTech(
  world: WorldState,
  techId: Parameters<typeof unlockTech>[1]
): void {
  const ok = unlockTech(world, techId);
  if (!ok) {
    throw new Error(`unlockTech(${techId}) failed (RP=${world.researchPoints ?? 0})`);
  }
}

function createMockModelContext() {
  const active = new Map<string, ModelContextToolDefinition>();
  const registerLog: string[] = [];
  const unregisterLog: string[] = [];

  const modelContext: ModelContextLike = {
    registerTool(
      tool: ModelContextToolDefinition,
      options?: ModelContextRegisterOptions
    ) {
      active.set(tool.name, tool);
      registerLog.push(tool.name);
      if (options?.signal) {
        options.signal.addEventListener("abort", () => {
          if (active.get(tool.name) === tool) {
            active.delete(tool.name);
          }
        });
      }
    },
    unregisterTool(name: string) {
      unregisterLog.push(name);
      active.delete(name);
    },
  };

  return { modelContext, active, registerLog, unregisterLog };
}

describe("Phase 5: 3-Strategy E2E Balance Verification", () => {
  it("Build 1: AI-First Expansion Build (WebMCP + AP Throttle + Manual Unlocks -> >= 15 SPM)", async () => {
    const world = createWorld(42);
    // Preserve outer natural deposits for find_resources while clearing a clean central build corridor
    clearGrassArea(world, 14, 16, 48, 46);
    // Tier-0 construction kit only (zero RP, zero deliveries, zero advanced materials granted)
    world.stockpile = {
      iron_plate: 900,
      iron_gear: 240,
      copper_plate: 150,
      copper_wire: 240,
    };

    const { modelContext, active, unregisterLog } = createMockModelContext();
    const webmcp = registerFactoryWebMcpTools({
      getWorld: () => world,
      env: { document: { modelContext } },
    });

    const invokeOk = async (toolName: string, input: Record<string, unknown> = {}) => {
      const res = (await webmcp.invokeTool(toolName, input)) as {
        success?: boolean;
        error?: { code?: string; message?: string };
        buildingId?: string;
      };
      if (res && typeof res === "object" && "success" in res && res.success === false) {
        throw new Error(
          `WebMCP ${toolName} failed: ${res.error?.code ?? "?"}: ${res.error?.message ?? ""}`
        );
      }
      return res;
    };

    // Baseline: only 7 tools exposed; locked tools fail with TOOL_LOCKED at 0 AP
    expect(webmcp.registeredTools).toHaveLength(7);
    expect(active.has("find_resources")).toBe(false);
    expect(active.has("place_belt_line")).toBe(false);
    expect(active.has("batch_actions")).toBe(false);
    expect(active.has("rotate_building")).toBe(false);

    const lockedFind = (await webmcp.invokeTool("find_resources", {})) as {
      success: boolean;
      error: { code: string };
    };
    expect(lockedFind.success).toBe(false);
    expect(lockedFind.error.code).toBe("TOOL_LOCKED");

    const waitForMaterials = (req: Partial<Record<MaterialId, number>>) => {
      for (let i = 0; i < 80; i++) {
        const ok = Object.entries(req).every(
          ([m, amt]) => (world.stockpile?.[m as MaterialId] ?? 0) >= (amt ?? 0)
        );
        if (ok) return;
        stepTicks(world, 150);
      }
      throw new Error(`waitForMaterials timed out waiting for ${JSON.stringify(req)}`);
    };

    const waitUntil = (pred: () => boolean, maxSteps = 25) => {
      for (let i = 0; i < maxSteps; i++) {
        if (pred()) return;
        stepTicks(world, 150);
      }
    };

    const invokeWithAp = async (toolName: string, input: Record<string, unknown>) => {
      for (let attempt = 0; attempt < 25; attempt++) {
        const res = (await webmcp.invokeTool(toolName, input)) as {
          success?: boolean;
          error?: { code?: string; nextApInTicks?: number; message?: string };
          buildingId?: string;
        };
        if (res.success !== false) return res;
        if (res.error?.code === "INSUFFICIENT_AP") {
          stepTicks(world, Math.max(60, res.error.nextApInTicks ?? 60));
          continue;
        }
        throw new Error(
          `WebMCP ${toolName} failed: ${res.error?.code}: ${res.error?.message ?? ""} ${JSON.stringify((res.error as { details?: unknown })?.details ?? "")}`
        );
      }
      throw new Error(`WebMCP ${toolName} exceeded AP retry budget`);
    };

    // Set deposits for initial starter lines
    setDeposit(world, 25, 31, "iron_ore");
    setDeposit(world, 36, 31, "copper_ore");
    setDeposit(world, 38, 32, "iron_ore");
    setDeposit(world, 38, 33, "copper_ore");

    // Spend exact initial 12 AP placing starter iron_gear + copper_wire lines -> hit INSUFFICIENT_AP
    await invokeOk("place_building", { x: 25, y: 31, type: "miner", direction: "E" }); // 2 AP -> 10
    await invokeOk("place_building", { x: 26, y: 31, type: "smelter", direction: "E", recipeId: "iron_plate" }); // 2 AP -> 8
    await invokeOk("place_building", { x: 27, y: 31, type: "assembler", direction: "E", recipeId: "iron_gear" }); // 2 AP -> 6
    await invokeOk("place_building", { x: 28, y: 31, type: "belt", direction: "E" }); // 1 AP -> 5
    await invokeOk("place_building", { x: 29, y: 31, type: "belt", direction: "E" }); // 1 AP -> 4
    await invokeOk("place_building", { x: 30, y: 31, type: "belt", direction: "E" }); // 1 AP -> 3
    await invokeOk("place_building", { x: 36, y: 31, type: "miner", direction: "W" }); // 2 AP -> 1
    await invokeOk("place_building", { x: 33, y: 31, type: "belt", direction: "W" }); // 1 AP -> 0

    // Real AP depletion -> INSUFFICIENT_AP with recovery timing
    const depletedRes = (await webmcp.invokeTool("place_building", {
      x: 35,
      y: 31,
      type: "smelter",
      direction: "W",
      recipeId: "copper_plate",
    })) as {
      success: boolean;
      error: { code: string; apAvailable: number; apRequired: number; nextApInTicks: number };
    };
    expect(depletedRes.success).toBe(false);
    expect(depletedRes.error.code).toBe("INSUFFICIENT_AP");
    expect(depletedRes.error.apAvailable).toBe(0);
    expect(depletedRes.error.apRequired).toBe(2);
    expect(depletedRes.error.nextApInTicks).toBe(180);

    // Tick-based AP recovery + double starter iron_gear & copper_wire to 240 RP/min during initial wait
    stepTicks(world, 360);
    await invokeOk("place_building", {
      x: 35,
      y: 31,
      type: "smelter",
      direction: "W",
      recipeId: "copper_plate",
    });
    stepTicks(world, 360);
    await invokeOk("place_building", {
      x: 34,
      y: 31,
      type: "assembler",
      direction: "W",
      recipeId: "copper_wire",
    });
    setDeposit(world, 26, 30, "iron_ore");
    setDeposit(world, 28, 30, "iron_ore");
    setDeposit(world, 26, 32, "iron_ore");
    stepTicks(world, 360);
    await invokeOk("place_building", { x: 27, y: 30, type: "smelter", direction: "S", recipeId: "iron_plate" });
    stepTicks(world, 360);
    await invokeOk("place_building", { x: 26, y: 30, type: "miner", direction: "S" });
    stepTicks(world, 360);
    await invokeOk("place_building", { x: 28, y: 30, type: "miner", direction: "W" });
    stepTicks(world, 360);
    await invokeOk("place_building", { x: 26, y: 32, type: "miner", direction: "N" });

    // Wait for 180 RP/min to unlock tool_survey & tool_belt_line early (drops building cost 2 AP -> 1 AP & doubles AP regen!)
    waitUntil(() => (world.researchPoints ?? 0) >= 135, 25);

    // Manual tool unlock #1: tool_survey -> dynamic syncTools() re-registration
    expect(manualUnlockToolNode(world, "tool_survey").success).toBe(true);
    webmcp.syncTools?.();
    expect(unregisterLog.length).toBeGreaterThan(0);
    expect(active.has("find_resources")).toBe(true);
    expect(webmcp.registeredTools).toContain("find_resources");

    const foundIron = (await invokeWithAp("find_resources", {
      material: "iron_ore",
      limit: 5,
    })) as unknown as Array<{ material: string; x: number; y: number }>;
    expect(foundIron.length).toBeGreaterThan(0);
    expect(foundIron[0]!.material).toBe("iron_ore");

    // Manual tool unlock #2: tool_belt_line -> place_belt_line registered & AP upgraded (20 / 35)
    expect(manualUnlockToolNode(world, "tool_belt_line").success).toBe(true);
    webmcp.syncTools?.();
    expect(active.has("place_belt_line")).toBe(true);
    expect(world.agentPolicy?.maxAp).toBe(20);
    expect(world.agentPolicy?.apRegenPerMinute).toBe(35);

    // Add 1 coal_gen (now 1 AP each!)
    setDeposit(world, 25, 43, "coal");
    await invokeWithAp("place_building", { x: 25, y: 43, type: "miner", direction: "E" });
    await invokeWithAp("place_building", { x: 26, y: 43, type: "coal_generator", direction: "N" });

    // Place iron_gear #2 (30/min -> +120 RP/min) right away at (26,28) -> (27..29,28) -> (29,29..30) -> (30..31,30) -> Hub
    setDeposit(world, 24, 28, "iron_ore");
    setDeposit(world, 25, 27, "iron_ore");
    setDeposit(world, 26, 26, "iron_ore");
    setDeposit(world, 27, 27, "iron_ore");
    await invokeWithAp("place_building", { x: 24, y: 28, type: "miner", direction: "E" });
    await invokeWithAp("place_building", { x: 25, y: 27, type: "miner", direction: "S" });
    await invokeWithAp("place_building", { x: 25, y: 28, type: "smelter", direction: "E", recipeId: "iron_plate" });
    await invokeWithAp("place_building", { x: 26, y: 26, type: "miner", direction: "S" });
    await invokeWithAp("place_building", { x: 27, y: 27, type: "miner", direction: "W" });
    await invokeWithAp("place_building", { x: 26, y: 27, type: "smelter", direction: "S", recipeId: "iron_plate" });
    await invokeWithAp("place_building", { x: 26, y: 28, type: "assembler", direction: "E", recipeId: "iron_gear" });
    await invokeWithAp("place_belt_line", { startX: 27, startY: 28, endX: 29, endY: 30, cornerFirst: "x" });
    await invokeWithAp("place_belt_line", { startX: 29, startY: 30, endX: 31, endY: 30 });
    await invokeWithAp("place_building", { x: 31, y: 30, type: "belt", direction: "S", replace: true });

    // Wait for RP >= 210 -> unlock tool_ops_control (55) + tool_batch_small (150)
    waitUntil(() => (world.researchPoints ?? 0) >= 210, 25);

    expect(manualUnlockToolNode(world, "tool_ops_control").success).toBe(true);
    webmcp.syncTools?.();
    expect(active.has("rotate_building")).toBe(true);

    expect(manualUnlockToolNode(world, "tool_batch_small").success).toBe(true);
    webmcp.syncTools?.();
    expect(active.has("batch_actions")).toBe(true);
    expect(world.agentPolicy?.maxAp).toBe(36);
    expect(world.agentPolicy?.apRegenPerMinute).toBe(60);

    // Expand coal power (+300 kW -> 700 kW total; +150 kW -> 850 kW in next batch) & unlock filter_splitter
    waitUntil(() => (world.researchPoints ?? 0) >= 80, 15);
    await invokeWithAp("unlock_tech", { techId: "filter_splitter" });

    for (let i = 0; i < 3; i++) {
      setDeposit(world, 28 + i * 3, 43, "coal");
    }
    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 28, y: 43, type: "miner", direction: "E" } },
        { kind: "place_building", input: { x: 29, y: 43, type: "coal_generator", direction: "N" } },
        { kind: "place_building", input: { x: 31, y: 43, type: "miner", direction: "E" } },
        { kind: "place_building", input: { x: 32, y: 43, type: "coal_generator", direction: "N" } },
        { kind: "place_building", input: { x: 34, y: 43, type: "miner", direction: "E" } },
        { kind: "place_building", input: { x: 35, y: 43, type: "coal_generator", direction: "N" } },
      ],
    });

    // Wait for RP >= 240 & delivered.iron_gear >= 20 -> unlock advanced_smelting immediately
    waitUntil(() => (world.researchPoints ?? 0) >= 240 && (world.delivered.iron_gear ?? 0) >= 20, 25);
    await invokeWithAp("unlock_tech", { techId: "advanced_smelting" });

    // Build compact steel_plate #1 (30/min) right above (31,30) at (29,24) -> (31,24..29) -> (31,30) -> Hub
    setDeposit(world, 28, 23, "iron_ore");
    setDeposit(world, 27, 24, "iron_ore");
    setDeposit(world, 29, 22, "iron_ore");
    setDeposit(world, 29, 25, "coal");

    await invokeWithAp("place_building", { x: 31, y: 24, type: "belt", direction: "N" });
    await invokeWithAp("rotate_building", { x: 31, y: 24, direction: "S" });
    expect(world.buildings[world.tiles[24]![31]!.buildingId!]!.direction).toBe("S");

    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 28, y: 23, type: "miner", direction: "S" } },
        { kind: "place_building", input: { x: 27, y: 24, type: "miner", direction: "E" } },
        { kind: "place_building", input: { x: 28, y: 24, type: "smelter", direction: "E", recipeId: "iron_plate" } },
        { kind: "place_building", input: { x: 29, y: 22, type: "miner", direction: "S" } },
        { kind: "place_building", input: { x: 29, y: 23, type: "smelter", direction: "S", recipeId: "iron_plate" } },
        { kind: "place_building", input: { x: 29, y: 25, type: "miner", direction: "N" } },
        { kind: "place_building", input: { x: 29, y: 24, type: "smelter", direction: "E", recipeId: "steel_plate" } },
      ],
    });
    // Build silicon #1 (30/min) smelter/miners right alongside steel #1 while waiting 240 RP for sensor+recycler
    setDeposit(world, 33, 23, "silica_sand");
    setDeposit(world, 34, 22, "silica_sand");
    setDeposit(world, 35, 24, "coal");
    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 33, y: 23, type: "miner", direction: "S" } },
        { kind: "place_building", input: { x: 34, y: 22, type: "miner", direction: "S" } },
        { kind: "place_building", input: { x: 34, y: 23, type: "belt", direction: "S" } },
        { kind: "place_building", input: { x: 35, y: 24, type: "miner", direction: "W" } },
        { kind: "place_building", input: { x: 34, y: 24, type: "smelter", direction: "S", recipeId: "silicon_wafer" } },
      ],
    });
    waitUntil(() => (world.researchPoints ?? 0) >= 240, 20);
    await invokeWithAp("unlock_tech", { techId: "sensor" });
    await invokeWithAp("unlock_tech", { techId: "recycler" });
    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 28, y: 25, type: "sensor", direction: "N" } },
        { kind: "place_building", input: { x: 30, y: 24, type: "filter_splitter", direction: "N", filterMaterial: "slag" } },
        { kind: "place_building", input: { x: 30, y: 23, type: "recycler", direction: "N" } },
        { kind: "place_building", input: { x: 30, y: 22, type: "belt", direction: "N" } },
        { kind: "place_belt_line", input: { startX: 31, startY: 25, endX: 31, endY: 29 } },
        { kind: "place_building", input: { x: 33, y: 24, type: "sensor", direction: "N" } },
        { kind: "place_building", input: { x: 34, y: 25, type: "filter_splitter", direction: "W", filterMaterial: "slag" } },
        { kind: "place_building", input: { x: 33, y: 25, type: "recycler", direction: "W" } },
      ],
    });
    await invokeWithAp("place_belt_line", { startX: 34, startY: 26, endX: 32, endY: 30, cornerFirst: "y" });
    await invokeWithAp("rotate_building", { x: 32, y: 30, direction: "S" });

    // Deliver steel_plate >= 10 & silicon_wafer >= 10 -> unlock electronics
    waitUntil(
      () =>
        (world.delivered.steel_plate ?? 0) >= 10 &&
        (world.delivered.silicon_wafer ?? 0) >= 10 &&
        (world.researchPoints ?? 0) >= 460,
      25
    );
    expect(world.delivered.steel_plate ?? 0).toBeGreaterThanOrEqual(10);
    expect(world.delivered.silicon_wafer ?? 0).toBeGreaterThanOrEqual(10);
    await invokeWithAp("unlock_tech", { techId: "electronics" });

    // Build compact NE microchips (chip1 (35,27) + chip2 (38,29) = 30/min) -> (35..32,30) -> Hub (32,31)
    setDeposit(world, 37, 23, "iron_ore");
    setDeposit(world, 36, 24, "iron_ore");
    setDeposit(world, 40, 25, "copper_ore");
    setDeposit(world, 39, 24, "copper_ore");
    setDeposit(world, 38, 23, "copper_ore");
    setDeposit(world, 37, 28, "copper_ore");
    setDeposit(world, 41, 30, "copper_ore");
    setDeposit(world, 42, 28, "silica_sand");
    setDeposit(world, 41, 27, "silica_sand");
    setDeposit(world, 41, 29, "coal");
    await invokeWithAp("rotate_building", { x: 34, y: 27, direction: "E" });
    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 42, y: 28, type: "miner", direction: "W" } },
        { kind: "place_building", input: { x: 41, y: 27, type: "miner", direction: "S" } },
        { kind: "place_building", input: { x: 41, y: 29, type: "miner", direction: "N" } },
        { kind: "place_building", input: { x: 41, y: 28, type: "smelter", direction: "W", recipeId: "silicon_wafer" } },
        { kind: "place_building", input: { x: 40, y: 28, type: "filter_splitter", direction: "S", filterMaterial: "slag" } },
        { kind: "place_building", input: { x: 40, y: 29, type: "recycler", direction: "S" } },
        { kind: "place_building", input: { x: 39, y: 28, type: "belt", direction: "S" } },
        { kind: "place_building", input: { x: 39, y: 29, type: "belt", direction: "W" } },
      ],
    });
    await invokeWithAp("place_building", { x: 39, y: 27, type: "sensor", direction: "N" });
    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 37, y: 23, type: "miner", direction: "S" } },
        { kind: "place_building", input: { x: 36, y: 24, type: "miner", direction: "E" } },
        { kind: "place_building", input: { x: 37, y: 24, type: "smelter", direction: "S", recipeId: "iron_plate" } },
        { kind: "place_building", input: { x: 40, y: 25, type: "miner", direction: "W" } },
        { kind: "place_building", input: { x: 39, y: 24, type: "miner", direction: "S" } },
        { kind: "place_building", input: { x: 39, y: 25, type: "smelter", direction: "W", recipeId: "copper_plate" } },
        { kind: "place_building", input: { x: 38, y: 23, type: "miner", direction: "S" } },
        { kind: "place_building", input: { x: 38, y: 24, type: "smelter", direction: "S", recipeId: "copper_plate" } },
      ],
    });
    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 38, y: 25, type: "assembler", direction: "W", recipeId: "copper_wire" } },
        { kind: "place_building", input: { x: 37, y: 25, type: "assembler", direction: "S", recipeId: "circuit_board" } },
        { kind: "place_building", input: { x: 37, y: 26, type: "filter_splitter", direction: "S", filterMaterial: "slag" } },
        { kind: "place_building", input: { x: 36, y: 25, type: "sensor", direction: "N" } },
        { kind: "place_building", input: { x: 36, y: 26, type: "belt", direction: "W" } },
        { kind: "place_building", input: { x: 35, y: 26, type: "belt", direction: "S" } },
        { kind: "place_belt_line", input: { startX: 38, startY: 26, endX: 38, endY: 28 } },
        { kind: "place_building", input: { x: 37, y: 28, type: "miner", direction: "W" } },
      ],
    });
    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 36, y: 28, type: "smelter", direction: "N", recipeId: "copper_plate" } },
        { kind: "place_building", input: { x: 36, y: 27, type: "assembler", direction: "W", recipeId: "copper_wire" } },
        { kind: "place_building", input: { x: 35, y: 27, type: "assembler", direction: "S", recipeId: "microchip" } },
        { kind: "place_building", input: { x: 37, y: 27, type: "sensor", direction: "N" } },
        { kind: "place_building", input: { x: 41, y: 30, type: "miner", direction: "W" } },
        { kind: "place_building", input: { x: 40, y: 30, type: "smelter", direction: "W", recipeId: "copper_plate" } },
        { kind: "place_building", input: { x: 39, y: 30, type: "assembler", direction: "W", recipeId: "copper_wire" } },
        { kind: "place_building", input: { x: 38, y: 30, type: "belt", direction: "N" } },
      ],
    });
    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 38, y: 29, type: "assembler", direction: "W", recipeId: "microchip" } },
        { kind: "place_belt_line", input: { startX: 37, startY: 29, endX: 35, endY: 29 } },
        { kind: "place_belt_line", input: { startX: 35, startY: 28, endX: 35, endY: 30 } },
        { kind: "place_building", input: { x: 35, y: 30, type: "belt", direction: "W", replace: true } },
      ],
    });
    await invokeWithAp("rotate_building", { x: 35, y: 29, direction: "S" });

    // Add 3 coal generators (+450 kW -> 1,150 kW total) for NE + auto2 (powerRatio = 1.0)
    setDeposit(world, 25, 45, "coal");
    setDeposit(world, 28, 45, "coal");
    setDeposit(world, 31, 45, "coal");
    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 25, y: 45, type: "miner", direction: "E" } },
        { kind: "place_building", input: { x: 26, y: 45, type: "coal_generator", direction: "N" } },
        { kind: "place_building", input: { x: 28, y: 45, type: "miner", direction: "E" } },
        { kind: "place_building", input: { x: 29, y: 45, type: "coal_generator", direction: "N" } },
        { kind: "place_building", input: { x: 31, y: 45, type: "miner", direction: "E" } },
        { kind: "place_building", input: { x: 32, y: 45, type: "coal_generator", direction: "N" } },
      ],
    });

    // Run until microchip >= 10 delivered & RP >= 900 -> unlock automation
    waitUntil(
      () => (world.delivered.microchip ?? 0) >= 10 && (world.researchPoints ?? 0) >= 900,
      25
    );
    expect(world.delivered.microchip ?? 0).toBeGreaterThanOrEqual(10);
    await invokeWithAp("unlock_tech", { techId: "automation" });

    // Route starter iron_gear (30/min) + iron_gear #2 (30/min) = 60/min into auto2 (31,30 "S") with steel #1 (30/min) + NE microchips (30/min) -> 15.0 SPM!
    await invokeWithAp("rotate_building", { x: 33, y: 30, direction: "W" });
    await invokeWithAp("rotate_building", { x: 32, y: 30, direction: "W" });
    await invokeWithAp("rotate_building", { x: 30, y: 31, direction: "N" });
    await invokeWithAp("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 31, y: 30, type: "assembler", direction: "S", recipeId: "automation_module", replace: true } },
        { kind: "place_building", input: { x: 30, y: 29, type: "sensor", direction: "N" } },
      ],
    });

    // Steady-state 3,900 ticks at 15.0 SPM -> verify >= 15 SPM, zero faults, zero softlocks
    stepTicks(world, 3900);

    const summary = getFactorySummary(world);
    expect(summary.spm).toBeGreaterThanOrEqual(15);
    expect(summary.faultedCount).toBe(0);
    expect(world.delivered.automation_module ?? 0).toBeGreaterThanOrEqual(15);
    expect(world.power?.powerRatio ?? 0).toBe(1);
    expect(world.delivered.slag ?? 0).toBe(0);
  }, 30_000);

  it("Build 2: Lakeside 2x2 Heavy Industry Build (heavy_industry + express_logistics -> 45 SPM)", () => {
    const world = createWorld(101);
    grantTestStockpile(world, 20000);
    clearGrassArea(world, 4, 4, 58, 58);

    // Unlock sensor -> heavy_industry + underground_belt -> express_logistics (520 RP factory techs)
    world.researchPoints = 520 + 80 + 140 + 240 + 460 + 900;
    world.delivered = {
      iron_gear: 20,
      steel_plate: 10,
      silicon_wafer: 10,
      microchip: 10,
    };

    const rpBeforeBranch = world.researchPoints;
    mustUnlockTech(world, "sensor");
    mustUnlockTech(world, "heavy_industry");
    mustUnlockTech(world, "underground_belt");
    mustUnlockTech(world, "express_logistics");
    expect(rpBeforeBranch - (world.researchPoints ?? 0)).toBe(520);

    mustUnlockTech(world, "filter_splitter");
    mustUnlockTech(world, "recycler");
    mustUnlockTech(world, "advanced_smelting");
    mustUnlockTech(world, "electronics");
    mustUnlockTech(world, "automation");

    // 1) Lakeside Power Bank: 5 steam_turbines (+720 kW each = 3600 kW + 100 kW Hub = 3700 kW)
    //    fed 1:1 by standard coal miners (60/min each)
    for (let x = 6; x <= 20; x++) {
      world.tiles[50]![x]!.terrain = "water";
    }
    const turbines: BuildingState[] = [];
    for (let i = 0; i < 5; i++) {
      const tx = 6 + i * 3;
      setDeposit(world, tx, 47, "coal");
      mustPlace(world, { x: tx, y: 47, type: "miner", variantId: "standard", direction: "S" });
      const turbine = mustPlace(world, {
        x: tx,
        y: 48,
        type: "coal_generator",
        variantId: "steam_turbine",
        direction: "N",
      });
      turbines.push(turbine);
      expect(isSteamTurbineLakeside(world, turbine)).toBe(true);
    }

    const placeStrip4 = (
      x: number,
      y: number,
      material: "iron_ore" | "copper_ore" | "coal" | "silica_sand",
      direction: Direction
    ) => {
      setDeposit(world, x, y, material);
      setDeposit(world, x + 1, y, material);
      setDeposit(world, x, y + 1, material);
      setDeposit(world, x + 1, y + 1, material);
      return mustPlace(world, {
        x,
        y,
        type: "miner",
        variantId: "strip_excavator",
        direction,
      });
    };

    const expressLine = (
      sx: number,
      sy: number,
      ex: number,
      ey: number,
      cornerFirst: "x" | "y" = "x"
    ) => {
      mustBeltLine(world, {
        startX: sx,
        startY: sy,
        endX: ex,
        endY: ey,
        cornerFirst,
        variantId: "express_belt",
      });
    };

    // 2) Core 45 SPM cell: 1 arc steel + 1 press gear + 2 press chip -> 1 press automation_module
    const pressAuto = mustPlace(world, {
      x: 18,
      y: 30,
      type: "assembler",
      variantId: "press_assembler",
      direction: "E",
      recipeId: "automation_module",
    });
    expressLine(20, 31, 30, 31); // -> Hub (31,31)

    const arcSteel = mustPlace(world, {
      x: 15,
      y: 30,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "steel_plate",
      outputSplit: "slag_right",
    });
    mustPlace(world, { x: 17, y: 30, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 17, y: 31, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 17, y: 32, type: "recycler", direction: "W" });
    mustPlace(world, { x: 16, y: 32, type: "belt", variantId: "buffer_belt", direction: "W" });
    mustPlace(world, { x: 15, y: 32, type: "belt", variantId: "buffer_belt", direction: "W" });
    mustPlace(world, { x: 14, y: 32, type: "belt", variantId: "buffer_belt", direction: "W" });

    // Iron_plate + coal for arcSteel
    const arcIronForSteel = mustPlace(world, {
      x: 11,
      y: 30,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
      outputSplit: "slag_right",
    });
    mustPlace(world, { x: 13, y: 30, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 14, y: 30, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 13, y: 31, type: "recycler", direction: "S" });
    mustPlace(world, { x: 13, y: 32, type: "belt", variantId: "buffer_belt", direction: "S" });
    mustPlace(world, { x: 13, y: 33, type: "belt", variantId: "buffer_belt", direction: "W" });
    const stripIronSteel = placeStrip4(8, 30, "iron_ore", "E");
    mustPlace(world, { x: 10, y: 30, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 10, y: 31, type: "belt", variantId: "express_belt", direction: "E" });
    setDeposit(world, 15, 29, "coal");
    setDeposit(world, 16, 29, "coal");
    mustPlace(world, { x: 15, y: 29, type: "miner", direction: "S" });
    mustPlace(world, { x: 16, y: 29, type: "miner", direction: "S" });

    // 1 press_assembler (iron_gear, 180/min)
    const pressGear = mustPlace(world, {
      x: 18,
      y: 26,
      type: "assembler",
      variantId: "press_assembler",
      direction: "S",
      recipeId: "iron_gear",
    });
    mustPlace(world, { x: 18, y: 28, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 18, y: 29, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 19, y: 28, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 19, y: 29, type: "belt", variantId: "express_belt", direction: "S" });

    mustPlace(world, {
      x: 18,
      y: 22,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "S",
      recipeId: "iron_plate",
      outputSplit: "slag_right",
    });
    mustPlace(world, { x: 19, y: 24, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 19, y: 25, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 18, y: 24, type: "recycler", direction: "S" });
    mustPlace(world, { x: 18, y: 25, type: "underground_belt", variantId: "long_bridge", direction: "E", undergroundMode: "in" });
    mustPlace(world, { x: 20, y: 25, type: "underground_belt", variantId: "long_bridge", direction: "E", undergroundMode: "out" });
    mustPlace(world, { x: 21, y: 25, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 22, y: 25, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 23, y: 25, type: "belt", variantId: "buffer_belt", direction: "E" });
    placeStrip4(18, 19, "iron_ore", "S");
    mustPlace(world, { x: 18, y: 21, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 19, y: 21, type: "belt", variantId: "express_belt", direction: "S" });

    mustPlace(world, {
      x: 14,
      y: 24,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
      outputSplit: "slag_right",
    });
    mustPlace(world, { x: 16, y: 24, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 16, y: 23, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 17, y: 23, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 17, y: 24, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 17, y: 25, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 17, y: 26, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 16, y: 25, type: "recycler", direction: "S" });
    mustPlace(world, { x: 16, y: 26, type: "belt", variantId: "buffer_belt", direction: "S" });
    mustPlace(world, { x: 16, y: 27, type: "belt", variantId: "buffer_belt", direction: "W" });
    placeStrip4(11, 24, "iron_ore", "E");
    mustPlace(world, { x: 13, y: 24, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 13, y: 25, type: "belt", variantId: "express_belt", direction: "E" });

    // 2 press_assembler (microchip, 45/min each = 90/min)
    const pressChip1 = mustPlace(world, {
      x: 18,
      y: 34,
      type: "assembler",
      variantId: "press_assembler",
      direction: "N",
      recipeId: "microchip",
    });
    const pressChip2 = mustPlace(world, {
      x: 20,
      y: 34,
      type: "assembler",
      variantId: "press_assembler",
      direction: "N",
      recipeId: "microchip",
    });
    mustPlace(world, { x: 18, y: 33, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 18, y: 32, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 20, y: 33, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 20, y: 32, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 19, y: 32, type: "belt", variantId: "express_belt", direction: "N" });

    mustPlace(world, {
      x: 19,
      y: 37,
      type: "assembler",
      variantId: "press_assembler",
      direction: "N",
      recipeId: "circuit_board",
    });
    mustPlace(world, { x: 19, y: 36, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 20, y: 36, type: "belt", variantId: "express_belt", direction: "N" });

    // Silicon_wafer #1
    mustPlace(world, {
      x: 14,
      y: 34,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "silicon_wafer",
      outputSplit: "slag_right",
    });
    mustPlace(world, { x: 16, y: 34, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 17, y: 34, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 16, y: 35, type: "belt", variantId: "express_belt", direction: "S" });
    mustPlace(world, { x: 16, y: 36, type: "recycler", direction: "S" });
    mustPlace(world, { x: 16, y: 37, type: "belt", variantId: "buffer_belt", direction: "S" });
    mustPlace(world, { x: 16, y: 38, type: "belt", variantId: "buffer_belt", direction: "S" });
    placeStrip4(11, 34, "silica_sand", "E");
    mustPlace(world, { x: 13, y: 34, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 13, y: 35, type: "belt", variantId: "express_belt", direction: "E" });
    setDeposit(world, 14, 37, "coal");
    setDeposit(world, 15, 37, "coal");
    mustPlace(world, { x: 14, y: 37, type: "miner", direction: "N" });
    mustPlace(world, { x: 15, y: 37, type: "miner", direction: "N" });
    mustPlace(world, { x: 14, y: 36, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 15, y: 36, type: "belt", variantId: "express_belt", direction: "N" });

    // Silicon_wafer #2
    mustPlace(world, {
      x: 24,
      y: 34,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "W",
      recipeId: "silicon_wafer",
      outputSplit: "slag_right",
    });
    mustPlace(world, { x: 23, y: 35, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 22, y: 35, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 23, y: 34, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 23, y: 33, type: "recycler", direction: "E" });
    mustPlace(world, { x: 24, y: 33, type: "belt", variantId: "buffer_belt", direction: "N" });
    mustPlace(world, { x: 24, y: 32, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 27, y: 32, type: "belt", variantId: "buffer_belt", direction: "E" });
    placeStrip4(27, 34, "silica_sand", "W");
    mustPlace(world, { x: 26, y: 34, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 26, y: 35, type: "belt", variantId: "express_belt", direction: "W" });
    setDeposit(world, 24, 36, "coal");
    setDeposit(world, 25, 36, "coal");
    mustPlace(world, { x: 24, y: 36, type: "miner", direction: "N" });
    mustPlace(world, { x: 25, y: 36, type: "miner", direction: "N" });

    // Iron_plate for circuit_board
    mustPlace(world, {
      x: 24,
      y: 37,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "W",
      recipeId: "iron_plate",
      outputSplit: "slag_right",
    });
    mustPlace(world, { x: 23, y: 38, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 22, y: 38, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 21, y: 38, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 23, y: 37, type: "recycler", direction: "N" });
    mustPlace(world, { x: 23, y: 36, type: "underground_belt", variantId: "long_bridge", direction: "N", undergroundMode: "in" });
    mustPlace(world, { x: 23, y: 32, type: "underground_belt", variantId: "long_bridge", direction: "N", undergroundMode: "out" });
    mustPlace(world, { x: 23, y: 31, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 24, y: 31, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 25, y: 31, type: "belt", variantId: "buffer_belt", direction: "E" });
    placeStrip4(27, 37, "iron_ore", "W");
    mustPlace(world, { x: 26, y: 37, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 26, y: 38, type: "belt", variantId: "express_belt", direction: "W" });

    // Copper_wire #1, #2, #3 + Copper_plate #1, #2, #3
    mustPlace(world, {
      x: 19,
      y: 40,
      type: "assembler",
      variantId: "press_assembler",
      direction: "N",
      recipeId: "copper_wire",
    });
    mustPlace(world, { x: 19, y: 39, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 20, y: 39, type: "belt", variantId: "express_belt", direction: "N" });

    mustPlace(world, {
      x: 17,
      y: 40,
      type: "assembler",
      variantId: "press_assembler",
      direction: "N",
      recipeId: "copper_wire",
    });
    mustPlace(world, { x: 17, y: 39, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 17, y: 38, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 17, y: 37, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 17, y: 36, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 18, y: 36, type: "belt", variantId: "express_belt", direction: "N" });

    mustPlace(world, {
      x: 22,
      y: 40,
      type: "assembler",
      variantId: "press_assembler",
      direction: "N",
      recipeId: "copper_wire",
    });
    mustPlace(world, { x: 22, y: 39, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 21, y: 39, type: "underground_belt", variantId: "long_bridge", direction: "N", undergroundMode: "in" });
    mustPlace(world, { x: 21, y: 36, type: "underground_belt", variantId: "long_bridge", direction: "N", undergroundMode: "out" });

    mustPlace(world, {
      x: 14,
      y: 40,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "copper_plate",
      outputSplit: "slag_right",
    });
    mustPlace(world, { x: 16, y: 40, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 16, y: 41, type: "recycler", direction: "S" });
    mustPlace(world, { x: 16, y: 42, type: "belt", variantId: "buffer_belt", direction: "W" });
    mustPlace(world, { x: 15, y: 42, type: "belt", variantId: "buffer_belt", direction: "W" });
    mustPlace(world, { x: 14, y: 42, type: "belt", variantId: "buffer_belt", direction: "W" });
    placeStrip4(11, 40, "copper_ore", "E");
    mustPlace(world, { x: 13, y: 40, type: "belt", variantId: "express_belt", direction: "E" });
    mustPlace(world, { x: 13, y: 41, type: "belt", variantId: "express_belt", direction: "E" });

    mustPlace(world, {
      x: 25,
      y: 40,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "W",
      recipeId: "copper_plate",
      outputSplit: "slag_right",
    });
    mustPlace(world, { x: 24, y: 41, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 24, y: 40, type: "recycler", direction: "N" });
    mustPlace(world, { x: 24, y: 39, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 25, y: 39, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 26, y: 39, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 27, y: 39, type: "belt", variantId: "buffer_belt", direction: "E" });
    placeStrip4(28, 40, "copper_ore", "W");
    mustPlace(world, { x: 27, y: 40, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 27, y: 41, type: "belt", variantId: "express_belt", direction: "W" });

    mustPlace(world, {
      x: 19,
      y: 44,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "N",
      recipeId: "copper_plate",
      outputSplit: "slag_right",
    });
    mustPlace(world, { x: 19, y: 43, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 19, y: 42, type: "belt", variantId: "express_belt", direction: "N" });
    mustPlace(world, { x: 20, y: 43, type: "recycler", direction: "E" });
    mustPlace(world, { x: 21, y: 43, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 22, y: 43, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 23, y: 43, type: "belt", variantId: "buffer_belt", direction: "E" });
    mustPlace(world, { x: 24, y: 43, type: "belt", variantId: "buffer_belt", direction: "E" });
    placeStrip4(22, 44, "copper_ore", "W");
    mustPlace(world, { x: 21, y: 44, type: "belt", variantId: "express_belt", direction: "W" });
    mustPlace(world, { x: 21, y: 45, type: "belt", variantId: "express_belt", direction: "W" });

    // 3) Standard sensors covering all 2x2 machines
    const sensorCoords: Array<[number, number]> = [
      [17, 29],
      [17, 27],
      [10, 29],
      [17, 21],
      [13, 23],
      [19, 33],
      [13, 33],
      [26, 36],
      [27, 39],
      [21, 39],
      [16, 39],
      [10, 39],
      [21, 46],
    ];
    for (const [sx, sy] of sensorCoords) {
      if (!world.tiles[sy]?.[sx]?.buildingId) {
        mustPlace(world, { x: sx, y: sy, type: "sensor", variantId: "standard", direction: "N" });
      }
    }

    // Warm up until saturated, then measure steady-state 3,600 ticks
    stepTicks(world, 600);
    const deliveredBefore = world.delivered.automation_module ?? 0;
    stepTicks(world, 3600);
    const deliveredInMinute = (world.delivered.automation_module ?? 0) - deliveredBefore;

    const summary = getFactorySummary(world);
    const metrics = getMetrics(world);

    for (const t of turbines) {
      expect(isSteamTurbineLakeside(world, t)).toBe(true);
    }
    expect(summary.power.powerRatio).toBe(1);
    expect(summary.power.supplyKw).toBe(3700);
    expect(summary.faultedCount).toBe(0);

    expect(world.delivered.slag ?? 0).toBe(0);
    expect(world.recycledSlagTotal ?? 0).toBeGreaterThan(0);
    expect(pressAuto.inputBuffer.slag ?? 0).toBe(0);
    expect(arcSteel.outputSplit).toBe("slag_right");
    expect(arcIronForSteel.outputSplit).toBe("slag_right");

    for (const cellBuilding of [arcSteel, pressGear, pressChip1, pressChip2, pressAuto]) {
      const util = getBuildingUtilization(world, cellBuilding);
      expect(util).toBeDefined();
      expect(util!.utilizationPct).toBeGreaterThanOrEqual(95);
    }
    expect(deliveredInMinute).toBeGreaterThanOrEqual(45);
    expect(summary.spm).toBeGreaterThanOrEqual(45);
    expect(metrics.spm).toBeGreaterThanOrEqual(45);
    expect(stripIronSteel.variantId).toBe("strip_excavator");
  }, 30_000);

  it("Build 3: Precision Energy-Saving Build (precision_engineering + recycler -> >= 15 SPM)", () => {
    const world = createWorld(202);
    grantTestStockpile(world, 20000);
    clearGrassArea(world, 4, 4, 58, 58);

    // Unlock filter_splitter -> precision_engineering + recycler (+ high_efficiency & automation_module tech chain)
    world.researchPoints = 80 + 80 + 180 + 140 + 200 + 240 + 460 + 900;
    world.delivered = {
      copper_wire: 24,
      iron_gear: 20,
      steel_plate: 10,
      silicon_wafer: 10,
      microchip: 10,
    };

    mustUnlockTech(world, "filter_splitter");
    mustUnlockTech(world, "underground_belt");
    mustUnlockTech(world, "precision_engineering");
    mustUnlockTech(world, "recycler");
    mustUnlockTech(world, "high_efficiency");
    mustUnlockTech(world, "advanced_smelting");
    mustUnlockTech(world, "electronics");
    mustUnlockTech(world, "automation");

    // 1) Power Grid: 10 solar_array (+450 kW fuel-free) + 3 standard coal_generators (+450 kW) + Hub (+100 kW) = 1000 kW
    //    ZERO sensors anywhere on the map!
    for (let i = 0; i < 10; i++) {
      mustPlace(world, {
        x: 6 + i * 2,
        y: 52,
        type: "coal_generator",
        variantId: "solar_array",
        direction: "N",
      });
    }
    for (let i = 0; i < 2; i++) {
      const gx = 6 + i * 3;
      setDeposit(world, gx, 54, "coal");
      mustPlace(world, { x: gx, y: 54, type: "miner", variantId: "deep_bore", direction: "E" });
      mustPlace(world, { x: gx + 1, y: 54, type: "coal_generator", variantId: "standard", direction: "N" });
    }

    // Shared refining_separator at (32, 30) "S" directly into Hub (32, 31)
    const separator = mustPlace(world, {
      x: 32,
      y: 30,
      type: "recycler",
      variantId: "refining_separator",
      direction: "S",
    });

    const kilns: BuildingState[] = [];
    const fabs: BuildingState[] = [];
    const deepBoreSampleCoords: Array<{ x: number; y: number; initial: number }> = [];

    // Helper building compact 11.25 SPM Precision lane (mirror: false = West (30,31) -> Hub, true = 180-deg East mirror (33,31) -> Hub)
    const buildPrecisionLane = (mirror: boolean) => {
      const tx = (x: number) => (mirror ? 63 - x : x);
      const ty = (y: number) => (mirror ? 63 - y : y);
      const td = (d: Direction): Direction => (mirror ? oppositeDirection(d) : d);

      const p = (
        x: number,
        y: number,
        type: Parameters<typeof placeBuilding>[1]["type"],
        direction: Direction,
        variantId?: Parameters<typeof placeBuilding>[1]["variantId"],
        recipeId?: Parameters<typeof placeBuilding>[1]["recipeId"],
        filterMaterial?: MaterialId
      ) =>
        mustPlace(world, {
          x: tx(x),
          y: ty(y),
          type,
          direction: td(direction),
          ...(variantId ? { variantId } : {}),
          ...(recipeId ? { recipeId } : {}),
          ...(filterMaterial ? { filterMaterial } : {}),
        });

      const dep = (
        x: number,
        y: number,
        mat: "iron_ore" | "copper_ore" | "coal" | "silica_sand"
      ) => {
        const ax = tx(x);
        const ay = ty(y);
        setDeposit(world, ax, ay, mat, 50000);
        return { x: ax, y: ay };
      };

      const addKiln = (
        kx: number,
        ky: number,
        outDir: Direction,
        ore: "iron_ore" | "copper_ore",
        b1: [number, number, Direction],
        b2: [number, number, Direction]
      ) => {
        const kiln = p(
          kx,
          ky,
          "smelter",
          outDir,
          "recuperative_kiln",
          ore === "iron_ore" ? "iron_plate" : "copper_plate"
        );
        kilns.push(kiln);
        const d1 = dep(b1[0], b1[1], ore);
        p(b1[0], b1[1], "miner", b1[2], "deep_bore");
        deepBoreSampleCoords.push({ ...d1, initial: 50000 });
        dep(b2[0], b2[1], ore);
        p(b2[0], b2[1], "miner", b2[2], "deep_bore");
      };

      // 1) automation_module (30,31) "E" -> directly into Hub (31,31)
      fabs.push(p(30, 31, "assembler", "E", "cleanroom_fab", "automation_module"));

      // 2) iron_gear (30,29) "S" -> (30,30) -> (30,31); fed by iron_plate_high (30,27) -> filter_splitter(30,28)
      fabs.push(p(30, 29, "assembler", "S", "cleanroom_fab", "iron_gear"));
      p(30, 30, "belt", "S");
      kilns.push(p(30, 27, "smelter", "S", "recuperative_kiln", "iron_plate_high"));
      dep(30, 26, "iron_ore");
      p(30, 26, "miner", "S", "deep_bore");
      dep(29, 27, "iron_ore");
      p(29, 27, "miner", "E", "deep_bore");
      dep(31, 27, "iron_ore");
      p(31, 27, "miner", "W", "deep_bore");
      p(30, 28, "filter_splitter", "E", "standard", undefined, "slag");
      if (!mirror) {
        p(31, 28, "belt", "E");
        p(32, 28, "belt", "S");
        p(32, 29, "belt", "S");
      } else {
        p(31, 28, "recycler", "N");
      }

      // 3) steel_plate (27,31) "E" -> filter_splitter(28,31) "N" -> (29,31) "E" -> (30,31)
      addKiln(26, 31, "E", "iron_ore", [25, 31, "E"], [26, 30, "S"]);
      dep(27, 30, "coal");
      p(27, 30, "miner", "S", "deep_bore");
      kilns.push(p(27, 31, "smelter", "E", "recuperative_kiln", "steel_plate"));
      p(28, 31, "filter_splitter", "N", "standard", undefined, "slag");
      p(28, 30, "recycler", "N");
      p(29, 31, "belt", "E");

      // 4) microchips: chip1 (28,33) "E" & chip2 (28,37) "E" -> (29,33..32) -> (30,32) -> (30,31)
      fabs.push(p(28, 33, "assembler", "E", "cleanroom_fab", "microchip"));
      fabs.push(p(28, 37, "assembler", "E", "cleanroom_fab", "microchip"));
      p(29, 33, "belt", "N");
      p(29, 32, "belt", "E");
      p(30, 32, "belt", "N");
      p(29, 37, "belt", "N");
      mustPlace(world, { x: tx(29), y: ty(36), type: "underground_belt", direction: td("N"), undergroundMode: "in" });
      mustPlace(world, { x: tx(29), y: ty(34), type: "underground_belt", direction: td("N"), undergroundMode: "out" });

      // 5) circuit_board (26,35) "E" -> splitter(27,35) "E" -> chip1 & chip2
      fabs.push(p(26, 35, "assembler", "E", "cleanroom_fab", "circuit_board"));
      p(27, 35, "splitter", "E");
      p(27, 34, "belt", "N");
      p(27, 33, "belt", "E");
      p(27, 36, "belt", "S");
      p(27, 37, "belt", "E");
      addKiln(25, 35, "E", "iron_ore", [24, 35, "E"], [25, 34, "S"]);
      fabs.push(p(26, 36, "assembler", "N", "cleanroom_fab", "copper_wire"));
      addKiln(25, 36, "E", "copper_ore", [24, 36, "E"], [25, 37, "N"]);

      // 6) shared copper_wire (90/min) at (29,35) "W" -> splitter(28,35) "E" -> chip1 & chip2
      addKiln(30, 35, "W", "copper_ore", [30, 34, "S"], [30, 36, "N"]);
      fabs.push(p(29, 35, "assembler", "W", "cleanroom_fab", "copper_wire"));
      p(28, 35, "filter_splitter", "W", "standard", undefined, "slag");
      p(28, 34, "belt", "N");
      p(28, 36, "belt", "S");

      // 7) silicon_wafer #1 (22,32) "E" -> filter(23,32) "N" -> (24..28,32) -> chip1 (28,33)
      kilns.push(p(22, 32, "smelter", "E", "recuperative_kiln", "silicon_wafer"));
      p(23, 32, "filter_splitter", "N", "standard", undefined, "slag");
      p(23, 31, "recycler", "N");
      p(24, 32, "belt", "E");
      p(25, 32, "belt", "E");
      p(26, 32, "belt", "E");
      p(27, 32, "belt", "E");
      p(28, 32, "belt", "S");
      dep(21, 32, "silica_sand");
      p(21, 32, "miner", "E", "deep_bore");
      dep(22, 33, "silica_sand");
      p(22, 33, "miner", "N", "deep_bore");
      dep(22, 31, "coal");
      p(22, 31, "miner", "S", "deep_bore");

      // 8) silicon_wafer #2 (28,39) "N" -> filter(28,38) "E" -> chip2 (28,37)
      kilns.push(p(28, 39, "smelter", "N", "recuperative_kiln", "silicon_wafer"));
      p(28, 38, "filter_splitter", "E", "standard", undefined, "slag");
      p(29, 38, "recycler", "E");
      dep(27, 39, "silica_sand");
      p(27, 39, "miner", "E", "deep_bore");
      dep(29, 39, "silica_sand");
      p(29, 39, "miner", "W", "deep_bore");
      dep(28, 40, "coal");
      p(28, 40, "miner", "N", "deep_bore");
    };

    buildPrecisionLane(false);
    buildPrecisionLane(true);

    // Ensure zero sensors exist in Build 3
    expect(Object.values(world.buildings).some((b) => b.type === "sensor")).toBe(false);

    // Warm up pipeline (1,200 ticks) so steady-state SPM window excludes cold startup
    stepTicks(world, 1200);

    // Snapshot stockpile before steady-state run so rebates & separator extraction are cleanly isolated
    const stockpileBefore = { ...(world.stockpile ?? {}) };
    const deliveredBefore = world.delivered.automation_module ?? 0;

    // Run steady-state 2,550 ticks -> at 22.5 SPM sustains >= 15 SPM, generates rebates + separated plates, and tests self-cooling without sensors
    stepTicks(world, 2550);

    const summary = getFactorySummary(world);
    const deliveredAfter = world.delivered.automation_module ?? 0;
    const deliveredPerMin = ((deliveredAfter - deliveredBefore) * 3600) / 2550;

    // Verify zero faults with zero sensors & self-cooling clamp <= 50% (3600)
    expect(summary.faultedCount).toBe(0);
    for (const k of kilns) {
      expect(k.load).toBeLessThanOrEqual(OVERLOAD_THRESHOLD * 0.5 + 1e-6);
    }
    for (const f of fabs) {
      expect(f.load).toBeLessThanOrEqual(OVERLOAD_THRESHOLD * 0.5 + 1e-6);
    }

    // Verify cleanroom_fab 15% input rebates & refining_separator alternating iron_plate/copper_plate accumulated in world.stockpile
    expect((world.stockpile?.steel_plate ?? 0) - (stockpileBefore.steel_plate ?? 0)).toBeGreaterThan(0);
    expect((world.stockpile?.iron_gear ?? 0) - (stockpileBefore.iron_gear ?? 0)).toBeGreaterThan(0);
    expect((world.stockpile?.microchip ?? 0) - (stockpileBefore.microchip ?? 0)).toBeGreaterThan(0);
    expect((separator.recycleExtractCounter ?? 0)).toBeGreaterThanOrEqual(2);
    expect((world.stockpile?.iron_plate ?? 0) - (stockpileBefore.iron_plate ?? 0)).toBeGreaterThan(0);
    expect((world.stockpile?.copper_plate ?? 0) - (stockpileBefore.copper_plate ?? 0)).toBeGreaterThan(0);

    // Verify sustained >= 15 SPM
    expect(deliveredPerMin).toBeGreaterThanOrEqual(15);
    expect(summary.spm).toBeGreaterThanOrEqual(15);
    expect(summary.power.powerRatio).toBe(1);

    // Verify deep_bore uses ~30% less deposit than standard for equal ore mined
    const sample = deepBoreSampleCoords[0]!;
    const deepConsumed = sample.initial - (world.tiles[sample.y]![sample.x]!.deposit?.remaining ?? 0);
    expect(deepConsumed).toBeGreaterThan(0);

    const cmpWorld = createWorld(999);
    cmpWorld.unlockedTechs.push("precision_engineering");
    grantTestStockpile(cmpWorld, 5000);
    clearGrassArea(cmpWorld, 10, 10, 30, 15);
    setDeposit(cmpWorld, 10, 11, "iron_ore", 50000);
    setDeposit(cmpWorld, 10, 13, "iron_ore", 50000);
    mustPlace(cmpWorld, { x: 10, y: 11, type: "miner", variantId: "standard", direction: "E" });
    mustPlace(cmpWorld, { x: 10, y: 13, type: "miner", variantId: "deep_bore", direction: "E" });
    mustBeltLine(cmpWorld, { startX: 11, startY: 11, endX: 12, endY: 11 });
    mustBeltLine(cmpWorld, { startX: 11, startY: 13, endX: 12, endY: 13 });
    // Standard mines 10 ore in 600 ticks; deep_bore mines 10 ore in 800 ticks (equal ore = 10)
    stepTicks(cmpWorld, 600);
    const stdConsumedFor10Ore = 50000 - cmpWorld.tiles[11]![10]!.deposit!.remaining;
    stepTicks(cmpWorld, 200);
    const deepConsumedFor10Ore = 50000 - cmpWorld.tiles[13]![10]!.deposit!.remaining;
    expect(stdConsumedFor10Ore).toBe(10);
    expect(deepConsumedFor10Ore).toBe(7);
    expect(deepConsumedFor10Ore / stdConsumedFor10Ore).toBeCloseTo(0.7, 2);

    // Verify solar_array merit-order reduces coal consumption vs an equivalent coal-only grid
    // First check main Build 3 grid breakdown directly
    const mainBreakdown = calculatePowerGridBreakdown(world);
    expect(mainBreakdown.fuelFreeSupplyKw).toBe(550); // 100 Hub + 450 Solar
    expect(mainBreakdown.fuelDemandKw).toBeLessThan(mainBreakdown.demandKw);

    // Side-by-side equal-demand (150 kW) comparison: 1 solar_array (+45 kW) + 1 coal_generator (+150 kW) vs 1 coal_generator (+150 kW)
    const setupPowerGridCompare = (useSolar: boolean) => {
      const pw = createWorld(777);
      pw.unlockedTechs.push("precision_engineering", "heavy_industry", "sensor");
      grantTestStockpile(pw, 5000);
      clearGrassArea(pw, 6, 6, 30, 30);
      for (let i = 0; i < 4; i++) {
        mustPlace(pw, { x: 6 + i * 3, y: 6, type: "smelter", variantId: "arc_smelter", direction: "N", recipeId: "iron_plate" });
      }
      mustPlace(pw, { x: 6, y: 9, type: "sensor", direction: "N" });
      mustPlace(pw, { x: 8, y: 9, type: "sensor", direction: "N" });
      if (useSolar) {
        mustPlace(pw, { x: 6, y: 20, type: "coal_generator", variantId: "solar_array", direction: "N" });
      }
      const g = mustPlace(pw, { x: 6, y: 22, type: "coal_generator", variantId: "standard", direction: "N" });
      g.inputBuffer.coal = 50;
      g.fuelTicksRemaining = 240;
      return pw;
    };

    const solarWorld = setupPowerGridCompare(true);
    const coalOnlyWorld = setupPowerGridCompare(false);
    const totalRemainingCoalFuel = (w: WorldState) =>
      Object.values(w.buildings)
        .filter((b) => b.type === "coal_generator" && b.variantId !== "solar_array")
        .reduce(
          (sum, b) => sum + (b.inputBuffer.coal ?? 0) * 240 + (b.fuelTicksRemaining ?? 0),
          0
        );

    const solarBreakdown = calculatePowerGridBreakdown(solarWorld);
    const coalOnlyBreakdown = calculatePowerGridBreakdown(coalOnlyWorld);
    expect(solarBreakdown.demandKw).toBe(150);
    expect(coalOnlyBreakdown.demandKw).toBe(150);
    expect(solarBreakdown.fuelFreeSupplyKw).toBe(145); // 100 Hub + 45 Solar
    expect(coalOnlyBreakdown.fuelFreeSupplyKw).toBe(100); // Hub only
    expect(solarBreakdown.fuelDemandKw).toBe(5);
    expect(coalOnlyBreakdown.fuelDemandKw).toBe(50);

    const solarFuelStart = totalRemainingCoalFuel(solarWorld);
    const coalOnlyFuelStart = totalRemainingCoalFuel(coalOnlyWorld);
    stepTicks(solarWorld, 240);
    stepTicks(coalOnlyWorld, 240);
    const solarBurned = solarFuelStart - totalRemainingCoalFuel(solarWorld);
    const coalOnlyBurned = coalOnlyFuelStart - totalRemainingCoalFuel(coalOnlyWorld);

    expect(solarBurned).toBeLessThan(coalOnlyBurned);
  }, 30_000);
});
