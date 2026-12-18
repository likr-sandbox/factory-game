import { describe, it, expect, vi } from "vitest";
import { createWorld } from "../../src/sim/world";
import { stepTick } from "../../src/sim/engine";
import { placeBuilding } from "../../src/sim/actions";
import {
  TOOL_NODE_ORDER,
  getApAvailable,
  getNextApInTicks,
  manualUnlockToolNode,
} from "../../src/sim/agentPolicy";
import { registerFactoryWebMcpTools } from "../../src/webmcp/bridge";
import type { ModelContextToolDefinition } from "../../src/webmcp/types";
import type { WorldState } from "../../src/sim/types";

function grantResources(world: WorldState): void {
  world.researchPoints = 50000;
  world.stockpile = {
    iron_plate: 5000,
    copper_plate: 5000,
    iron_gear: 5000,
    copper_wire: 5000,
    steel_plate: 5000,
    circuit_board: 5000,
    silicon_wafer: 5000,
  };
}

function findGrassTiles(world: WorldState, count: number, minDistFromHub = 0): Array<{ x: number; y: number }> {
  const res: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < world.height && res.length < count; y++) {
    for (let x = 0; x < world.width && res.length < count; x++) {
      const tile = world.tiles[y]?.[x];
      if (!tile || tile.terrain !== "grass" || tile.buildingId || tile.deposit) continue;
      const dist = Math.max(Math.abs(x - 31.5), Math.abs(y - 31.5));
      if (dist >= minDistFromHub) {
        res.push({ x, y });
      }
    }
  }
  return res;
}

describe("Gate 2 Challenger Shard 2 Adversarial Probes", () => {
  it("1a. unlock_tech rejects all tool_* IDs with INVALID_TECH at 0 AP (standalone and inside batch_actions)", async () => {
    const world = createWorld(42);
    grantResources(world);
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });
    const initialAp = getApAvailable(world);
    expect(initialAp).toBe(12);

    for (const nodeId of TOOL_NODE_ORDER) {
      const res = (await handle.invokeTool("unlock_tech", { techId: nodeId })) as {
        success: boolean;
        error?: { code: string };
      };
      expect(res.success).toBe(false);
      expect(res.error?.code).toBe("INVALID_TECH");
      expect(getApAvailable(world)).toBe(initialAp);
      expect(world.agentPolicy?.unlockedToolNodes).toEqual([]);
    }

    expect(manualUnlockToolNode(world, "tool_belt_line").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_batch_small").success).toBe(true);
    const ap2 = getApAvailable(world);
    for (const nodeId of TOOL_NODE_ORDER) {
      const res = (await handle.invokeTool("batch_actions", {
        atomic: false,
        actions: [{ kind: "unlock_tech", input: { techId: nodeId } }],
      })) as { success: boolean; error?: { code: string } };
      expect(res.success).toBe(false);
      expect(res.error?.code).toBe("INVALID_TECH");
      expect(getApAvailable(world)).toBe(ap2);
    }
  });

  it("1b. place_building & set_recipe options blocked with TOOL_LOCKED at 0 AP before tool_ops_control / tool_belt_line", async () => {
    const world = createWorld(42);
    grantResources(world);
    world.unlockedTechs.push("filter_splitter", "underground_belt", "heavy_industry", "sensor");
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });
    const grass = findGrassTiles(world, 3);
    const t0 = grass[0]!;
    const ap0 = getApAvailable(world);

    for (const opt of [
      { filterMaterial: "iron_ore" },
      { undergroundMode: "in" },
      { outputSplit: "slag_right" },
    ]) {
      const res = (await handle.invokeTool("place_building", {
        x: t0.x,
        y: t0.y,
        type: "belt",
        direction: "E",
        ...opt,
      })) as { success: boolean; error: { code: string; details?: { requiredNode?: string } } };
      expect(res.success).toBe(false);
      expect(res.error.code).toBe("TOOL_LOCKED");
      expect(res.error.details?.requiredNode).toBe("tool_ops_control");
      expect(getApAvailable(world)).toBe(ap0);
    }

    const repRes = (await handle.invokeTool("place_building", {
      x: t0.x,
      y: t0.y,
      type: "belt",
      direction: "E",
      replace: true,
    })) as { success: boolean; error: { code: string; details?: { requiredNode?: string } } };
    expect(repRes.success).toBe(false);
    expect(repRes.error.code).toBe("TOOL_LOCKED");
    expect(repRes.error.details?.requiredNode).toBe("tool_belt_line");
    expect(getApAvailable(world)).toBe(ap0);

    // Also probe set_recipe options before tool_ops_control
    expect(placeBuilding(world, { x: t0.x, y: t0.y, type: "smelter", direction: "E", recipeId: "iron_plate" }).success).toBe(true);
    for (const opt of [
      { filterMaterial: null },
      { filterMaterial: "iron_ore" },
      { undergroundMode: "out" },
      { outputSplit: "slag_right" },
      { repair: true },
      { repair: false },
    ]) {
      const res = (await handle.invokeTool("set_recipe", {
        x: t0.x,
        y: t0.y,
        ...opt,
      })) as { success: boolean; error: { code: string; details?: { requiredNode?: string } } };
      expect(res.success).toBe(false);
      expect(res.error.code).toBe("TOOL_LOCKED");
      expect(res.error.details?.requiredNode).toBe("tool_ops_control");
      expect(getApAvailable(world)).toBe(ap0);
    }
  });

  it("1c. batch_actions (atomic: false) with 1 valid mutation + 1 guaranteed-failing action charges AP for succeeded mutation", async () => {
    const world = createWorld(42);
    grantResources(world);
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });
    expect(manualUnlockToolNode(world, "tool_belt_line").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_batch_small").success).toBe(true);
    const grass = findGrassTiles(world, 4);

    // Case 1: 1 valid place_building (1 AP) + 1 non-tile-dependent failure (NO_BUILDING on set_recipe)
    const apBefore1 = getApAvailable(world);
    const res1 = (await handle.invokeTool("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: grass[0]!.x, y: grass[0]!.y, type: "belt", direction: "E" } },
        { kind: "set_recipe", input: { x: grass[1]!.x, y: grass[1]!.y, recipeId: "iron_plate" } },
      ],
    })) as { success: boolean; changes: { succeededCount: number; failedCount: number } };
    expect(res1.success).toBe(false);
    expect(res1.changes.succeededCount).toBe(1);
    expect(res1.changes.failedCount).toBe(1);
    expect(getApAvailable(world)).toBe(apBefore1 - 1);

    // Case 2: 1 valid place_building (1 AP) + 1 tile-dependent failure (OCCUPIED)
    const apBefore2 = getApAvailable(world);
    const res2 = (await handle.invokeTool("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: grass[2]!.x, y: grass[2]!.y, type: "belt", direction: "E" } },
        { kind: "place_building", input: { x: grass[0]!.x, y: grass[0]!.y, type: "belt", direction: "N", replace: false } },
      ],
    })) as { success: boolean; changes: { succeededCount: number; failedCount: number } };
    expect(res2.success).toBe(false);
    expect(res2.changes.succeededCount).toBe(1);
    expect(getApAvailable(world)).toBe(apBefore2 - 2);
  });

  it("1d. BUG REPRODUCER: batch_actions (atomic: false) crossing 10 zero-AP ops cap inside batch bypasses 1 AP fallback", async () => {
    const world = createWorld(42);
    grantResources(world);
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });
    expect(manualUnlockToolNode(world, "tool_belt_line").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_batch_small").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_batch_atomic").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_ops_control").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_auto_repair").success).toBe(true);

    world.agentPolicy!.ap = 64;
    const grass = findGrassTiles(world, 3);
    expect(placeBuilding(world, { x: grass[0]!.x, y: grass[0]!.y, type: "smelter", direction: "E", recipeId: "iron_plate" }).success).toBe(true);

    const apBefore = getApAvailable(world);
    // 12 rotate_building (1..10 cost 0 AP; 11th and 12th MUST cost 1 AP each) + 1 failing set_recipe (NO_BUILDING)
    const actions = [];
    for (let i = 0; i < 12; i++) {
      actions.push({ kind: "rotate_building", input: { x: grass[0]!.x, y: grass[0]!.y } });
    }
    actions.push({ kind: "set_recipe", input: { x: grass[1]!.x, y: grass[1]!.y, recipeId: "iron_plate" } });

    const res = (await handle.invokeTool("batch_actions", {
      atomic: false,
      actions,
    })) as { success: boolean; changes: { succeededCount: number; failedCount: number } };
    expect(res.success).toBe(false);
    expect(res.changes.succeededCount).toBe(12);
    expect(res.changes.failedCount).toBe(1);

    const apAfter = getApAvailable(world);
    // With tool_batch_atomic 20% discount: ceil(2 * 0.8) = 2 AP must be charged for ops #11 and #12
    expect(apBefore - apAfter).toBe(2);
  });

  it("1e. rotate_building and config-only set_recipe 12 times in a single tick with tool_auto_repair", async () => {
    const world = createWorld(42);
    grantResources(world);
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });
    expect(manualUnlockToolNode(world, "tool_ops_control").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_auto_repair").success).toBe(true);

    const grass = findGrassTiles(world, 2);
    expect(placeBuilding(world, { x: grass[0]!.x, y: grass[0]!.y, type: "smelter", direction: "E", recipeId: "iron_plate" }).success).toBe(true);

    const startAp = getApAvailable(world);
    for (let i = 1; i <= 10; i++) {
      const r = await handle.invokeTool(
        i % 2 === 0 ? "rotate_building" : "set_recipe",
        i % 2 === 0
          ? { x: grass[0]!.x, y: grass[0]!.y }
          : { x: grass[0]!.x, y: grass[0]!.y, recipeId: i % 4 === 1 ? "copper_plate" : "iron_plate" }
      ) as { success: boolean };
      expect(r.success).toBe(true);
      expect(getApAvailable(world)).toBe(startAp);
    }

    // 11th -> 1 AP
    const r11 = (await handle.invokeTool("rotate_building", { x: grass[0]!.x, y: grass[0]!.y })) as { success: boolean };
    expect(r11.success).toBe(true);
    expect(getApAvailable(world)).toBe(startAp - 1);

    // 12th -> 1 AP
    const r12 = (await handle.invokeTool("set_recipe", { x: grass[0]!.x, y: grass[0]!.y, recipeId: "iron_plate" })) as { success: boolean };
    expect(r12.success).toBe(true);
    expect(getApAvailable(world)).toBe(startAp - 2);
  });

  it("2. Information-leak probes across get_factory_summary, inspect_region, get_metrics", async () => {
    const world = createWorld(42);
    grantResources(world);
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });

    expect(placeBuilding(world, { x: 30, y: 30, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 2, y: 2, type: "smelter", direction: "E", recipeId: "iron_plate" }).success).toBe(true);
    const remote = world.buildings[world.tiles[2]![2]!.buildingId!]!;
    remote.faulted = true;
    remote.load = 3200;
    remote.blockedTicks = 12;
    remote.idleTicks = 5;
    remote.inputBuffer = { iron_ore: 2 };
    remote.outputBuffer = { iron_plate: 1 };

    expect(placeBuilding(world, { x: 29, y: 29, type: "coal_generator", direction: "N" }).success).toBe(true);
    const gen = world.buildings[world.tiles[29]![29]!.buildingId!]!;
    gen.fuelTicksRemaining = 120;

    let dep = { x: 0, y: 0 };
    outer: for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        if (world.tiles[y]?.[x]?.deposit) {
          dep = { x, y };
          break outer;
        }
      }
    }

    // Baseline summary omits activeCount/faultedCount/depletedMinerCount
    const s0 = (await handle.invokeTool("get_factory_summary", {})) as Record<string, unknown>;
    expect(s0.telemetryScope).toBe("none");
    expect("activeCount" in s0).toBe(false);
    expect("faultedCount" in s0).toBe(false);
    expect("depletedMinerCount" in s0).toBe(false);

    // Baseline inspect_region hides deposit amounts & telemetry fields
    const r0 = (await handle.invokeTool("inspect_region", { x: 2, y: 2, width: 1, height: 1 })) as Array<{ building?: Record<string, unknown> }>;
    const b0 = r0[0]!.building!;
    for (const field of [
      "inputBuffer",
      "outputBuffer",
      "load",
      "loadRatio",
      "utilization",
      "blockedTicks",
      "idleTicks",
      "sensorProtected",
      "fuelTicksRemaining",
    ]) {
      expect(field in b0).toBe(false);
    }
    const r0Gen = (await handle.invokeTool("inspect_region", { x: 29, y: 29, width: 1, height: 1 })) as Array<{ building?: Record<string, unknown> }>;
    expect("fuelTicksRemaining" in r0Gen[0]!.building!).toBe(false);

    const d0 = (await handle.invokeTool("inspect_region", { x: dep.x, y: dep.y, width: 1, height: 1 })) as Array<{ deposit?: Record<string, unknown> }>;
    expect(d0[0]!.deposit?.material).toBeTruthy();
    expect("remaining" in d0[0]!.deposit!).toBe(false);
    expect("initialAmount" in d0[0]!.deposit!).toBe(false);

    // Unlock tool_survey -> deposit remaining/initialAmount revealed, telemetry still hidden
    expect(manualUnlockToolNode(world, "tool_survey").success).toBe(true);
    const d1 = (await handle.invokeTool("inspect_region", { x: dep.x, y: dep.y, width: 1, height: 1 })) as Array<{ deposit?: Record<string, unknown> }>;
    expect(typeof d1[0]!.deposit?.remaining).toBe("number");
    expect(typeof d1[0]!.deposit?.initialAmount).toBe("number");
    const r1 = (await handle.invokeTool("inspect_region", { x: 2, y: 2, width: 1, height: 1 })) as Array<{ building?: Record<string, unknown> }>;
    expect("load" in r1[0]!.building!).toBe(false);

    // Unlock tool_telemetry -> summary scoped to telemetry range, inspect_region reveals telemetry, get_metrics windowTicks out-of-range -> TOOL_LOCKED
    expect(manualUnlockToolNode(world, "tool_telemetry").success).toBe(true);
    const s1 = (await handle.invokeTool("get_factory_summary", {})) as Record<string, unknown>;
    expect(s1.telemetryScope).toBe("sensor");
    expect(s1.faultedCount).toBe(0);
    expect(s1.activeCount).toBe(2);

    // Verify sensor-powered range extends summary scope to remote (2,2), and unpowered/faulted sensor drops it
    world.unlockedTechs.push("sensor");
    expect(placeBuilding(world, { x: 3, y: 3, type: "sensor", direction: "N" }).success).toBe(true);
    const sensorId = world.tiles[3]![3]!.buildingId!;
    const s1WithSensor = (await handle.invokeTool("get_factory_summary", {})) as Record<string, unknown>;
    expect(s1WithSensor.faultedCount).toBe(1);
    world.buildings[sensorId]!.faulted = true;
    const s1FaultedSensor = (await handle.invokeTool("get_factory_summary", {})) as Record<string, unknown>;
    expect(s1FaultedSensor.faultedCount).toBe(0);

    const r2 = (await handle.invokeTool("inspect_region", { x: 2, y: 2, width: 1, height: 1 })) as Array<{ building?: Record<string, unknown> }>;
    expect(r2[0]!.building!.load).toBe(3200);
    expect(typeof r2[0]!.building!.loadRatio).toBe("number");
    expect(r2[0]!.building!.blockedTicks).toBe(12);
    expect(r2[0]!.building!.idleTicks).toBe(5);
    expect(typeof r2[0]!.building!.sensorProtected).toBe("boolean");
    expect(r2[0]!.building!.inputBuffer).toEqual({ iron_ore: 2 });
    expect(r2[0]!.building!.outputBuffer).toEqual({ iron_plate: 1 });
    expect(r2[0]!.building!.utilization).toBeDefined();

    const r2Gen = (await handle.invokeTool("inspect_region", { x: 29, y: 29, width: 1, height: 1 })) as Array<{ building?: Record<string, unknown> }>;
    expect(r2Gen[0]!.building!.fuelTicksRemaining).toBe(120);

    const apBeforeWin = getApAvailable(world);
    for (const badWt of [59, 36001]) {
      const mFail = (await handle.invokeTool("get_metrics", { windowTicks: badWt })) as { success: boolean; error: { code: string } };
      expect(mFail.success).toBe(false);
      expect(mFail.error.code).toBe("TOOL_LOCKED");
      expect(getApAvailable(world)).toBe(apBeforeWin);
    }

    // Unlock tool_wide_scan -> global summary, get_metrics 59 & 36001 -> INVALID_INPUT (0 AP), 60 & 36000 -> OK
    expect(manualUnlockToolNode(world, "tool_wide_scan").success).toBe(true);
    const s2 = (await handle.invokeTool("get_factory_summary", {})) as Record<string, unknown>;
    expect(s2.telemetryScope).toBe("global");
    expect(s2.faultedCount).toBe(2); // remote smelter + faulted sensor

    for (const badWt of [59, 36001]) {
      const mFail = (await handle.invokeTool("get_metrics", { windowTicks: badWt })) as { success: boolean; error: { code: string } };
      expect(mFail.success).toBe(false);
      expect(mFail.error.code).toBe("INVALID_INPUT");
    }
    const m60 = (await handle.invokeTool("get_metrics", { windowTicks: 60 })) as Record<string, unknown>;
    expect("spm" in m60).toBe(true);
    const m36000 = (await handle.invokeTool("get_metrics", { windowTicks: 36000 })) as Record<string, unknown>;
    expect("spm" in m36000).toBe(true);
  });

  it("3. AbortController + unregisterTool fallback re-registration & INSUFFICIENT_AP recovery timing", async () => {
    const world = createWorld(42);
    grantResources(world);

    // 3a: AbortController-only context (no unregisterTool)
    const activeMap = new Map<string, ModelContextToolDefinition>();
    const abortOnlyCtx = {
      registerTool: vi.fn((tool: ModelContextToolDefinition, opts?: { signal?: AbortSignal }) => {
        activeMap.set(tool.name, tool);
        opts?.signal?.addEventListener("abort", () => {
          if (activeMap.get(tool.name) === tool) {
            activeMap.delete(tool.name);
          }
        });
      }),
    };
    const h1 = registerFactoryWebMcpTools({
      getWorld: () => world,
      env: { document: { modelContext: abortOnlyCtx } },
    });
    expect(activeMap.size).toBe(7);
    expect(manualUnlockToolNode(world, "tool_survey").success).toBe(true);
    h1.syncTools?.();
    expect(activeMap.size).toBe(8);
    expect(activeMap.has("find_resources")).toBe(true);

    // 3b: unregisterTool-only fallback (ignores signal)
    const fallbackMap = new Map<string, ModelContextToolDefinition>();
    const fallbackCtx = {
      registerTool: vi.fn((tool: ModelContextToolDefinition) => {
        if (fallbackMap.has(tool.name)) {
          throw new Error(`Duplicate tool: ${tool.name}`);
        }
        fallbackMap.set(tool.name, tool);
      }),
      unregisterTool: vi.fn((name: string) => {
        fallbackMap.delete(name);
      }),
    };
    const world2 = createWorld(42);
    grantResources(world2);
    const h2 = registerFactoryWebMcpTools({
      getWorld: () => world2,
      env: { document: { modelContext: fallbackCtx } },
    });
    expect(fallbackMap.size).toBe(7);
    expect(manualUnlockToolNode(world2, "tool_belt_line").success).toBe(true);
    h2.syncTools?.();
    expect(fallbackMap.size).toBe(8);
    expect(fallbackMap.has("place_belt_line")).toBe(true);

    // 3c: INSUFFICIENT_AP recovery timing across non-integer regen rate (tool_belt_line: 35 AP/min)
    world2.agentPolicy!.ap = 0;
    world2.agentPolicy!.lastApTick = world2.tick;
    const grass = findGrassTiles(world2, 2);
    const failAp = (await h2.invokeTool("place_building", {
      x: grass[0]!.x,
      y: grass[0]!.y,
      type: "belt",
      direction: "E",
    })) as {
      success: boolean;
      error: { code: string; apRequired: number; apAvailable: number; nextApInTicks: number };
    };
    expect(failAp.success).toBe(false);
    expect(failAp.error.code).toBe("INSUFFICIENT_AP");
    expect(failAp.error.apAvailable).toBe(0);
    expect(failAp.error.apRequired).toBe(1);
    const waitTicks = failAp.error.nextApInTicks;
    expect(waitTicks).toBe(103); // ceil(3600 / 35) = 103

    for (let t = 0; t < waitTicks - 1; t++) {
      stepTick(world2);
    }
    expect(getApAvailable(world2)).toBe(0);
    expect(getNextApInTicks(world2)).toBe(1);

    stepTick(world2);
    expect(getApAvailable(world2)).toBe(1);

    const ok = (await h2.invokeTool("place_building", {
      x: grass[0]!.x,
      y: grass[0]!.y,
      type: "belt",
      direction: "E",
    })) as { success: boolean };
    expect(ok.success).toBe(true);
    expect(getApAvailable(world2)).toBe(0);
  });
});
