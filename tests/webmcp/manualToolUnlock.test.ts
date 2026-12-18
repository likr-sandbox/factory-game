// Policy enforcement, manual-only unlock boundary, AP throttle, leak-prevention, and bypass-blocking tests
import { describe, it, expect, vi } from "vitest";
import { createWorld } from "../../src/sim/world";
import { stepTick } from "../../src/sim/engine";
import { placeBuilding } from "../../src/sim/actions";
import {
  TOOL_NODE_ORDER,
  getApAvailable,
  manualUnlockToolNode,
} from "../../src/sim/agentPolicy";
import { registerFactoryWebMcpTools } from "../../src/webmcp/bridge";
import { mountHud } from "../../src/ui/hud";
import type { ModelContextToolDefinition } from "../../src/webmcp/types";
import type { WorldState } from "../../src/sim/types";

function grantFullBuildResources(world: WorldState): void {
  world.researchPoints = 10000;
  world.stockpile = {
    iron_plate: 1000,
    copper_plate: 1000,
    iron_gear: 1000,
    copper_wire: 1000,
    steel_plate: 1000,
    circuit_board: 1000,
  };
}

function unlockNodes(world: WorldState, nodes: Parameters<typeof manualUnlockToolNode>[1][]): void {
  grantFullBuildResources(world);
  for (const nodeId of nodes) {
    const res = manualUnlockToolNode(world, nodeId);
    expect(res.success).toBe(true);
  }
}

describe("WebMCP Manual Tool Unlock & Policy Gate", () => {
  it("static import boundary: zero files in src/webmcp/ import or reference manualUnlockToolNode", async () => {
    const fsSpec = ["node", "fs"].join(":");
    const pathSpec = ["node", "path"].join(":");
    const urlSpec = ["node", "url"].join(":");
    const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
      readdirSync: (dir: string) => string[];
      readFileSync: (file: string, enc: string) => string;
    };
    const pathMod = (await import(/* @vite-ignore */ pathSpec)) as {
      dirname: (p: string) => string;
      resolve: (...parts: string[]) => string;
    };
    const urlMod = (await import(/* @vite-ignore */ urlSpec)) as {
      fileURLToPath: (u: string) => string;
    };

    const here = pathMod.dirname(urlMod.fileURLToPath(import.meta.url));
    const webmcpDir = pathMod.resolve(here, "../../src/webmcp");
    const tsFiles = fsMod.readdirSync(webmcpDir).filter((f) => f.endsWith(".ts"));
    expect(tsFiles.length).toBeGreaterThanOrEqual(5);

    for (const file of tsFiles) {
      const content = fsMod.readFileSync(pathMod.resolve(webmcpDir, file), "utf8");
      expect(content).not.toMatch(/\bmanualUnlockToolNode\b/);
    }
  });

  it("unlock_tech works symmetrically at tick 0 for factory techs while rejecting all tool_* IDs with INVALID_TECH at 0 AP", async () => {
    const world = createWorld(42);
    world.researchPoints = 500;
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });
    expect(getApAvailable(world)).toBe(12);

    // Reject all 8 tool_* IDs at 0 AP
    for (const nodeId of TOOL_NODE_ORDER) {
      const res = (await handle.invokeTool("unlock_tech", { techId: nodeId })) as {
        success: boolean;
        error?: { code: string };
      };
      expect(res.success).toBe(false);
      expect(res.error?.code).toBe("INVALID_TECH");
      expect(getApAvailable(world)).toBe(12);
    }

    // Also reject tool_* inside batch_actions (even after unlocking batch_small)
    unlockNodes(world, ["tool_belt_line", "tool_batch_small"]);
    const apBeforeBatch = getApAvailable(world);
    const batchInvalidTech = (await handle.invokeTool("batch_actions", {
      actions: [{ kind: "unlock_tech", input: { techId: "tool_survey" } }],
    })) as { success: boolean; error?: { code: string } };
    expect(batchInvalidTech.success).toBe(false);
    expect(batchInvalidTech.error?.code).toBe("INVALID_TECH");
    expect(getApAvailable(world)).toBe(apBeforeBatch);

    // Factory tech unlock works symmetrically at tick 0 (costs 1 AP)
    const techRes = (await handle.invokeTool("unlock_tech", { techId: "underground_belt" })) as {
      success: boolean;
    };
    expect(techRes.success).toBe(true);
    expect(world.unlockedTechs).toContain("underground_belt");
    expect(getApAvailable(world)).toBe(apBeforeBatch - 1);
  });

  it("manual unlock via HUD triggers immediate AbortController abortion, unregisterTool fallback, and dynamic re-registration", () => {
    const world = createWorld(42);
    grantFullBuildResources(world);

    const signals: AbortSignal[] = [];
    const registeredCalls: Array<{ name: string; signal?: AbortSignal }> = [];
    const unregisteredNames: string[] = [];

    const mockContext = {
      registerTool: vi.fn((tool: ModelContextToolDefinition, opts?: { signal?: AbortSignal }) => {
        if (opts?.signal) signals.push(opts.signal);
        registeredCalls.push({ name: tool.name, signal: opts?.signal });
      }),
      unregisterTool: vi.fn((name: string) => {
        unregisteredNames.push(name);
      }),
    };

    const handle = registerFactoryWebMcpTools({
      getWorld: () => world,
      env: { document: { modelContext: mockContext } },
    });

    expect(handle.registeredTools).toHaveLength(7);
    expect(signals).toHaveLength(7);
    expect(signals.every((s) => !s.aborted)).toBe(true);

    // Minimal DOM container for mountHud
    class StubEl {
      public tagName: string;
      public children: StubEl[] = [];
      public className = "";
      public style: Record<string, string> = {};
      public attributes = new Map<string, string>();
      public textContent = "";
      public value = "";
      public disabled = false;
      public title = "";
      public type = "";
      public accept = "";
      public parentNode: StubEl | null = null;
      public ownerDocument: StubDoc | null = null;
      private listeners: Record<string, Array<(e: unknown) => void>> = {};
      constructor(tag = "div") {
        this.tagName = tag.toUpperCase();
      }
      appendChild(c: StubEl): StubEl {
        c.parentNode = this;
        this.children.push(c);
        return c;
      }
      removeChild(c: StubEl): StubEl {
        const i = this.children.indexOf(c);
        if (i !== -1) this.children.splice(i, 1);
        return c;
      }
      setAttribute(k: string, v: string): void {
        this.attributes.set(k, v);
      }
      getAttribute(k: string): string | null {
        return this.attributes.get(k) ?? null;
      }
      classList = {
        add: () => {},
        remove: () => {},
        contains: () => false,
        toggle: () => {},
      };
      addEventListener(ev: string, fn: (e: unknown) => void): void {
        (this.listeners[ev] ??= []).push(fn);
      }
      dispatchEvent(ev: string): void {
        for (const fn of this.listeners[ev] ?? []) fn({});
      }
      querySelector(sel: string): StubEl | null {
        const attrMatch = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
        const walk = (n: StubEl): StubEl | null => {
          for (const c of n.children) {
            if (attrMatch && c.getAttribute(attrMatch[1]!) === attrMatch[2]) return c;
            const found = walk(c);
            if (found) return found;
          }
          return null;
        };
        return walk(this);
      }
    }
    class StubDoc {
      createElement(tag: string): StubEl {
        const el = new StubEl(tag);
        el.ownerDocument = this;
        return el;
      }
    }

    const container = new StubEl("div");
    container.ownerDocument = new StubDoc();

    const hudHandle = mountHud(container as unknown as HTMLElement, {
      onUnlockToolNode: (nodeId) => {
        const res = manualUnlockToolNode(world, nodeId);
        if (res.success) {
          handle.syncTools?.();
        }
      },
    });
    hudHandle.update(world);

    const surveyBtn = container.querySelector('[data-tool-node-id="tool_survey"]')!;
    expect(surveyBtn).toBeTruthy();
    surveyBtn.dispatchEvent("click");

    // Previous 7 signals aborted, previous 7 tools unregistered, 8 tools now registered
    expect(signals.slice(0, 7).every((s) => s.aborted)).toBe(true);
    expect(unregisteredNames).toHaveLength(7);
    expect(handle.registeredTools).toHaveLength(8);
    expect(handle.registeredTools).toContain("find_resources");
    expect(signals.slice(7).every((s) => !s.aborted)).toBe(true);

    hudHandle.destroy();
  });

  it("enforces AP depletion -> INSUFFICIENT_AP -> tick advance -> AP recovery", async () => {
    const world = createWorld(42);
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });
    expect(getApAvailable(world)).toBe(12);

    // Find 13 buildable grass tiles dynamically
    const grassCoords: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < world.height && grassCoords.length < 13; y++) {
      for (let x = 0; x < world.width && grassCoords.length < 13; x++) {
        const tile = world.tiles[y]?.[x];
        if (tile && tile.terrain === "grass" && !tile.buildingId && !tile.deposit) {
          grassCoords.push({ x, y });
        }
      }
    }
    expect(grassCoords.length).toBe(13);

    // Spend all 12 AP placing 12 belts (1 AP each)
    for (let i = 0; i < 12; i++) {
      const c = grassCoords[i]!;
      const res = (await handle.invokeTool("place_building", {
        x: c.x,
        y: c.y,
        type: "belt",
        direction: "E",
      })) as { success: boolean };
      expect(res.success).toBe(true);
    }
    expect(getApAvailable(world)).toBe(0);

    // Next 2-AP machine placement fails with INSUFFICIENT_AP at 0 AP cost
    const target = grassCoords[12]!;
    const failRes = (await handle.invokeTool("place_building", {
      x: target.x,
      y: target.y,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
    })) as {
      success: boolean;
      error: {
        code: string;
        apRequired: number;
        apAvailable: number;
        nextApInTicks: number;
        hint: string;
        details: { apRequired: number; apAvailable: number; nextApInTicks: number; hint: string };
      };
    };
    expect(failRes.success).toBe(false);
    expect(failRes.error.code).toBe("INSUFFICIENT_AP");
    expect(failRes.error.apRequired).toBe(2);
    expect(failRes.error.apAvailable).toBe(0);
    expect(failRes.error.nextApInTicks).toBe(180); // 3600 / 20 = 180 ticks/AP
    expect(failRes.error.hint).toBeTruthy();
    expect(failRes.error.details.apRequired).toBe(2);

    // Advance 360 ticks -> +2 AP recovered
    for (let t = 0; t < 360; t++) {
      stepTick(world);
    }
    expect(getApAvailable(world)).toBe(2);

    const okRes = (await handle.invokeTool("place_building", {
      x: target.x,
      y: target.y,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
    })) as { success: boolean };
    expect(okRes.success).toBe(true);
    expect(getApAvailable(world)).toBe(0);
  });

  it("prevents all information leaks across get_factory_summary, inspect_region, list_recipes, find_resources, and get_metrics", async () => {
    const world = createWorld(42);
    grantFullBuildResources(world);
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });

    // Place a belt inside hub coverage (30,30) and a faulted smelter outside coverage (5,5)
    expect(placeBuilding(world, { x: 30, y: 30, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 5, y: 5, type: "smelter", direction: "E", recipeId: "iron_plate" }).success).toBe(true);
    const remoteSmelter = world.buildings[world.tiles[5]![5]!.buildingId!]!;
    remoteSmelter.faulted = true;
    remoteSmelter.load = 5000;
    remoteSmelter.inputBuffer = { iron_ore: 3 };

    // 1. Baseline get_factory_summary omits activeCount/faultedCount/depletedMinerCount
    const baseSummary = (await handle.invokeTool("get_factory_summary", {})) as Record<string, unknown>;
    expect(baseSummary.telemetryScope).toBe("none");
    expect("activeCount" in baseSummary).toBe(false);
    expect("faultedCount" in baseSummary).toBe(false);
    expect("depletedMinerCount" in baseSummary).toBe(false);

    // 2. Baseline inspect_region: max 7x7, hides deposit amounts & building telemetry/buffers
    const bigInspect = (await handle.invokeTool("inspect_region", {
      x: 0,
      y: 0,
      width: 8,
      height: 8,
    })) as { success: boolean; error: { code: string; details: { requiredNode: string } } };
    expect(bigInspect.success).toBe(false);
    expect(bigInspect.error.code).toBe("TOOL_LOCKED");
    expect(bigInspect.error.details.requiredNode).toBe("tool_survey");
    expect(getApAvailable(world)).toBe(12); // 0 AP consumed on Stage 2 failure

    const baseInspect = (await handle.invokeTool("inspect_region", {
      x: 4,
      y: 4,
      width: 3,
      height: 3,
    })) as Array<{ deposit?: Record<string, unknown>; building?: Record<string, unknown> }>;
    const smelterTile = baseInspect.find((t) => t.building?.type === "smelter")!;
    expect(smelterTile.building).toBeDefined();
    expect(smelterTile.building!.faulted).toBe(true);
    expect("inputBuffer" in smelterTile.building!).toBe(false);
    expect("outputBuffer" in smelterTile.building!).toBe(false);
    expect("load" in smelterTile.building!).toBe(false);
    expect("loadRatio" in smelterTile.building!).toBe(false);
    expect("utilization" in smelterTile.building!).toBe(false);
    expect("fuelTicksRemaining" in smelterTile.building!).toBe(false);

    // Check deposit leak prevention in baseline inspect_region
    const depositCoord = (() => {
      for (let y = 0; y < world.height; y++) {
        for (let x = 0; x < world.width; x++) {
          if (world.tiles[y]?.[x]?.deposit) return { x, y };
        }
      }
      return { x: 0, y: 0 };
    })();
    const depInspect = (await handle.invokeTool("inspect_region", {
      x: depositCoord.x,
      y: depositCoord.y,
      width: 1,
      height: 1,
    })) as Array<{ deposit?: Record<string, unknown> }>;
    expect(depInspect[0]!.deposit?.material).toBeTruthy();
    expect("remaining" in depInspect[0]!.deposit!).toBe(false);
    expect("initialAmount" in depInspect[0]!.deposit!).toBe(false);

    // 3. Baseline list_recipes: rejects onlyUnlocked: false, omits rates/slag/highLoad
    const lockedRecipes = (await handle.invokeTool("list_recipes", {
      onlyUnlocked: false,
    })) as { success: boolean; error: { code: string } };
    expect(lockedRecipes.success).toBe(false);
    expect(lockedRecipes.error.code).toBe("TOOL_LOCKED");

    const baseRecipes = (await handle.invokeTool("list_recipes", {})) as Array<Record<string, unknown>>;
    expect(baseRecipes.every((r) => r.unlocked === true)).toBe(true);
    expect("inputsPerMin" in baseRecipes[0]!).toBe(false);
    expect("outputsPerMin" in baseRecipes[0]!).toBe(false);
    expect("slagChance" in baseRecipes[0]!).toBe(false);
    expect("highLoad" in baseRecipes[0]!).toBe(false);

    // 4. Baseline find_resources & get_metrics locked
    expect(
      ((await handle.invokeTool("find_resources", {})) as { error: { code: string } }).error.code
    ).toBe("TOOL_LOCKED");
    expect(
      ((await handle.invokeTool("get_metrics", {})) as { error: { code: string } }).error.code
    ).toBe("TOOL_LOCKED");

    // Unlock tool_survey -> inspect_region 11x11 + deposit amounts + find_resources(limit<=12)
    unlockNodes(world, ["tool_survey"]);
    const surveyDepInspect = (await handle.invokeTool("inspect_region", {
      x: depositCoord.x,
      y: depositCoord.y,
      width: 1,
      height: 1,
    })) as Array<{ deposit?: Record<string, unknown> }>;
    expect(typeof surveyDepInspect[0]!.deposit?.remaining).toBe("number");
    expect(typeof surveyDepInspect[0]!.deposit?.initialAmount).toBe("number");

    expect(
      ((await handle.invokeTool("find_resources", { groupByCluster: true })) as { error: { code: string } }).error.code
    ).toBe("TOOL_LOCKED");
    expect(
      ((await handle.invokeTool("find_resources", { limit: 15 })) as { error: { code: string } }).error.code
    ).toBe("TOOL_LOCKED");
    const found12 = (await handle.invokeTool("find_resources", {})) as unknown[];
    expect(found12.length).toBeLessThanOrEqual(12);

    // Unlock tool_telemetry -> sensor-scoped summary & metrics, full inspect telemetry, full list_recipes
    unlockNodes(world, ["tool_telemetry"]);
    const sensorSummary = (await handle.invokeTool("get_factory_summary", {})) as Record<string, unknown>;
    expect(sensorSummary.telemetryScope).toBe("sensor");
    // Remote smelter at (5,5) is outside hub coverage, so faultedCount === 0 in sensor scope!
    expect(sensorSummary.faultedCount).toBe(0);
    expect(sensorSummary.activeCount).toBe(1); // Only belt at (30,30)

    const customWindowFail = (await handle.invokeTool("get_metrics", {
      windowTicks: 300,
    })) as { success: boolean; error: { code: string } };
    expect(customWindowFail.success).toBe(false);
    expect(customWindowFail.error.code).toBe("TOOL_LOCKED");

    const sensorMetrics = (await handle.invokeTool("get_metrics", {})) as {
      alerts: Array<{ buildingId?: string }>;
    };
    expect(sensorMetrics.alerts.some((a) => a.buildingId === remoteSmelter.id)).toBe(false);

    const telRecipes = (await handle.invokeTool("list_recipes", { onlyUnlocked: false })) as Array<
      Record<string, unknown>
    >;
    expect(telRecipes.some((r) => r.unlocked === false)).toBe(true);
    expect("inputsPerMin" in telRecipes[0]!).toBe(true);

    // Unlock tool_wide_scan -> global scope, 24x24 (0 AP), custom windowTicks 60..36000 (0 AP), cluster find (1 AP)
    unlockNodes(world, ["tool_wide_scan"]);
    const globalSummary = (await handle.invokeTool("get_factory_summary", {})) as Record<string, unknown>;
    expect(globalSummary.telemetryScope).toBe("global");
    expect(globalSummary.faultedCount).toBe(1);

    const badWindowLow = (await handle.invokeTool("get_metrics", {
      windowTicks: 30,
    })) as { success: boolean; error: { code: string } };
    expect(badWindowLow.success).toBe(false);
    expect(badWindowLow.error.code).toBe("INVALID_INPUT");

    const badWindowHigh = (await handle.invokeTool("get_metrics", {
      windowTicks: 40000,
    })) as { success: boolean; error: { code: string } };
    expect(badWindowHigh.success).toBe(false);
    expect(badWindowHigh.error.code).toBe("INVALID_INPUT");

    const globalMetrics = (await handle.invokeTool("get_metrics", {
      windowTicks: 600,
    })) as { alerts: Array<{ buildingId?: string }> };
    expect(globalMetrics.alerts.some((a) => a.buildingId === remoteSmelter.id)).toBe(true);

    const clusters = (await handle.invokeTool("find_resources", {
      groupByCluster: true,
    })) as unknown[];
    expect(clusters.length).toBe(14);
  });

  it("blocks option bypasses at 0 AP, prevents batch_actions atomic: false 0-AP exploits, enforces 10/tick 0-AP cap, and scopes repair_all to 4 sensor-covered buildings", async () => {
    const world = createWorld(42);
    grantFullBuildResources(world);
    world.unlockedTechs.push("filter_splitter", "underground_belt", "sensor");
    const handle = registerFactoryWebMcpTools({ getWorld: () => world });
    const startAp = getApAvailable(world);

    // 1. Option bypass blocking on place_building (filterMaterial / undergroundMode / outputSplit / replace: true)
    for (const opt of [
      { filterMaterial: "iron_ore" },
      { undergroundMode: "in" },
      { outputSplit: "slag_right" },
    ]) {
      const res = (await handle.invokeTool("place_building", {
        x: 10,
        y: 10,
        type: "belt",
        direction: "E",
        ...opt,
      })) as { success: boolean; error: { code: string; details: { requiredNode: string } } };
      expect(res.success).toBe(false);
      expect(res.error.code).toBe("TOOL_LOCKED");
      expect(res.error.details.requiredNode).toBe("tool_ops_control");
      expect(getApAvailable(world)).toBe(startAp);
    }

    const replaceLocked = (await handle.invokeTool("place_building", {
      x: 10,
      y: 10,
      type: "belt",
      direction: "E",
      replace: true,
    })) as { success: boolean; error: { code: string; details: { requiredNode: string } } };
    expect(replaceLocked.success).toBe(false);
    expect(replaceLocked.error.code).toBe("TOOL_LOCKED");
    expect(replaceLocked.error.details.requiredNode).toBe("tool_belt_line");
    expect(getApAvailable(world)).toBe(startAp);

    // VARIANT_LOCKED at 0 AP
    const variantLocked = (await handle.invokeTool("place_building", {
      x: 10,
      y: 10,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
      variantId: "arc_smelter",
    })) as { success: boolean; error: { code: string; details: { requiredTech: string } } };
    expect(variantLocked.success).toBe(false);
    expect(variantLocked.error.code).toBe("VARIANT_LOCKED");
    expect(variantLocked.error.details.requiredTech).toBe("heavy_industry");
    expect(getApAvailable(world)).toBe(startAp);

    // Place belt at (10,10) (1 AP), then omitting replace defaults to false -> OCCUPIED + 1 AP probe fee
    await handle.invokeTool("place_building", { x: 10, y: 10, type: "belt", direction: "E" });
    expect(getApAvailable(world)).toBe(startAp - 1);
    const occupiedRes = (await handle.invokeTool("place_building", {
      x: 10,
      y: 10,
      type: "belt",
      direction: "N",
    })) as { success: boolean; error: { code: string } };
    expect(occupiedRes.success).toBe(false);
    expect(occupiedRes.error.code).toBe("OCCUPIED");
    expect(getApAvailable(world)).toBe(startAp - 2); // 1 AP probe fee charged

    // 2. batch_actions atomic: false partial-AP settlement (never 0 AP!)
    unlockNodes(world, ["tool_belt_line", "tool_batch_small"]);
    // Sync AP after node unlock
    const apBeforePartial = getApAvailable(world);
    const partialRes = (await handle.invokeTool("batch_actions", {
      atomic: false,
      actions: [
        { kind: "place_building", input: { x: 12, y: 10, type: "belt", direction: "E" } }, // 1 AP succeeds
        { kind: "place_building", input: { x: 12, y: 10, type: "miner", direction: "N", replace: false } }, // OCCUPIED/NO_DEPOSIT (+1 AP probe fee)
      ],
    })) as { success: boolean; changes: { succeededCount: number } };
    expect(partialRes.success).toBe(false);
    expect(partialRes.changes.succeededCount).toBe(1);
    expect(getApAvailable(world)).toBe(apBeforePartial - 2); // 1 AP succeeded + 1 AP probe fee

    // 3. batch_actions atomic: true mid-batch failure -> rollback + 1 AP planning fee
    unlockNodes(world, ["tool_batch_atomic"]);
    const apBeforeAtomic = getApAvailable(world);
    const atomicFail = (await handle.invokeTool("batch_actions", {
      atomic: true,
      actions: [
        { kind: "place_building", input: { x: 15, y: 10, type: "belt", direction: "E" } },
        { kind: "place_building", input: { x: 16, y: 10, type: "miner", direction: "N" } }, // fails NO_DEPOSIT at index 1
      ],
    })) as { success: boolean; error: { code: string } };
    expect(atomicFail.success).toBe(false);
    expect(atomicFail.error.code).toBe("BATCH_FAILED");
    expect(world.tiles[10]![15]!.buildingId).toBeNull(); // rolled back
    expect(getApAvailable(world)).toBe(apBeforeAtomic - 1); // 1 AP planning fee

    // 4. tool_auto_repair: 10/tick 0-AP cap -> 11th+ op costs 1 AP; repair: true always 1 AP; tick advance resets cap
    unlockNodes(world, ["tool_ops_control", "tool_auto_repair"]);
    expect(
      placeBuilding(world, { x: 20, y: 20, type: "smelter", direction: "E", recipeId: "iron_plate" }).success
    ).toBe(true);
    const apBeforeZeroOps = getApAvailable(world);
    for (let i = 0; i < 10; i++) {
      const r = (await handle.invokeTool("rotate_building", { x: 20, y: 20 })) as { success: boolean };
      expect(r.success).toBe(true);
    }
    expect(getApAvailable(world)).toBe(apBeforeZeroOps); // 10 free ops

    // 11th op in same tick costs 1 AP
    const eleventh = (await handle.invokeTool("set_recipe", {
      x: 20,
      y: 20,
      recipeId: "copper_plate",
    })) as { success: boolean };
    expect(eleventh.success).toBe(true);
    expect(getApAvailable(world)).toBe(apBeforeZeroOps - 1);

    // Next tick resets 0-AP counter
    stepTick(world);
    const apNextTick = getApAvailable(world);
    expect(((await handle.invokeTool("rotate_building", { x: 20, y: 20 })) as { success: boolean }).success).toBe(true);
    expect(getApAvailable(world)).toBe(apNextTick);

    // set_recipe({ repair: true }) always costs 1 AP
    expect(
      ((await handle.invokeTool("set_recipe", { x: 20, y: 20, repair: true })) as { success: boolean }).success
    ).toBe(true);
    expect(getApAvailable(world)).toBe(apNextTick - 1);

    // 5. repair_all capped to telemetry-covered buildings and max 4 buildings per call
    const inRangeIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const bx = 29 + i;
      const by = 29;
      expect(placeBuilding(world, { x: bx, y: by, type: "belt", direction: "E" }).success).toBe(true);
      const id = world.tiles[by]![bx]!.buildingId!;
      world.buildings[id]!.faulted = true;
      inRangeIds.push(id);
    }
    expect(placeBuilding(world, { x: 4, y: 4, type: "belt", direction: "E" }).success).toBe(true);
    const outOfRangeId = world.tiles[4]![4]!.buildingId!;
    world.buildings[outOfRangeId]!.faulted = true;

    const repairRes = (await handle.invokeTool("repair_all", {})) as {
      success: boolean;
      changes: { repairedCount: number; skippedCount: number };
    };
    expect(repairRes.success).toBe(true);
    expect(repairRes.changes.repairedCount).toBe(4);
    expect(inRangeIds.filter((id) => !world.buildings[id]!.faulted)).toHaveLength(4);
    expect(world.buildings[inRangeIds[4]!]!.faulted).toBe(true);
    expect(world.buildings[outOfRangeId]!.faulted).toBe(true);
  });
});
