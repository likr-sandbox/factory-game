import { describe, it, expect } from "vitest";
import { createWorld } from "../../src/sim/world";
import { stepTick, stepTicks } from "../../src/sim/engine";
import { placeBuilding } from "../../src/sim/actions";
import { getFactorySummary, getMetrics, inspectRegion, listRecipes } from "../../src/sim/query";
import { grantTestStockpile } from "../helpers";
import {
  ALL_POLICY_TOOL_NAMES,
  BASELINE_TOOLS,
  TOOL_NODE_CATALOG,
  TOOL_NODE_ORDER,
  applyPolicyToMetrics,
  applyPolicyToRecipes,
  applyPolicyToRegion,
  applyPolicyToSummary,
  consumeAgentAp,
  createDefaultAgentPolicy,
  createToolLockedError,
  createVariantLockedError,
  getAgentCapabilities,
  getApAvailable,
  getExposedTools,
  getNextApInTicks,
  getToolApCost,
  isBuildingInTelemetryRange,
  isTileInTelemetryRange,
  isToolUnlocked,
  manualUnlockToolNode,
  recordZeroApOp,
  syncAgentAp,
} from "../../src/sim/agentPolicy";

describe("agentPolicy", () => {
  it("defines exact 3 branches, 8 nodes totaling 1135 RP", () => {
    expect(TOOL_NODE_ORDER).toHaveLength(8);
    const totalRp = TOOL_NODE_ORDER.reduce(
      (sum, id) => sum + TOOL_NODE_CATALOG[id].rpCost,
      0
    );
    expect(totalRp).toBe(1135);

    const branches = new Set(
      TOOL_NODE_ORDER.map((id) => TOOL_NODE_CATALOG[id].branch)
    );
    expect(branches).toEqual(new Set(["recon", "construction", "operations"]));

    expect(TOOL_NODE_CATALOG.tool_survey).toMatchObject({
      branch: "recon",
      rpCost: 60,
      stockpileCost: { iron_plate: 20, copper_plate: 10 },
      prerequisites: [],
    });
    expect(TOOL_NODE_CATALOG.tool_telemetry).toMatchObject({
      branch: "recon",
      rpCost: 120,
      stockpileCost: { iron_gear: 12, copper_wire: 18 },
      prerequisites: ["tool_survey"],
    });
    expect(TOOL_NODE_CATALOG.tool_wide_scan).toMatchObject({
      branch: "recon",
      rpCost: 220,
      stockpileCost: { steel_plate: 12, circuit_board: 8 },
      prerequisites: ["tool_telemetry"],
    });
    expect(TOOL_NODE_CATALOG.tool_belt_line).toMatchObject({
      branch: "construction",
      rpCost: 70,
      stockpileCost: { iron_plate: 24, iron_gear: 8 },
      prerequisites: [],
      apMax: 20,
      apRegenPerMinute: 35,
    });
    expect(TOOL_NODE_CATALOG.tool_batch_small).toMatchObject({
      branch: "construction",
      rpCost: 150,
      stockpileCost: { iron_plate: 35, iron_gear: 16, copper_wire: 16 },
      prerequisites: ["tool_belt_line"],
      apMax: 36,
      apRegenPerMinute: 60,
    });
    expect(TOOL_NODE_CATALOG.tool_batch_atomic).toMatchObject({
      branch: "construction",
      rpCost: 300,
      stockpileCost: { steel_plate: 20, circuit_board: 12 },
      prerequisites: ["tool_batch_small"],
      apMax: 64,
      apRegenPerMinute: 100,
    });
    expect(TOOL_NODE_CATALOG.tool_ops_control).toMatchObject({
      branch: "operations",
      rpCost: 55,
      stockpileCost: { iron_plate: 16, copper_wire: 12 },
      prerequisites: [],
    });
    expect(TOOL_NODE_CATALOG.tool_auto_repair).toMatchObject({
      branch: "operations",
      rpCost: 160,
      stockpileCost: { iron_gear: 16, copper_wire: 20, steel_plate: 8 },
      prerequisites: ["tool_ops_control"],
    });
  });

  it("initializes baseline state with 7 exposed tools and 12 AP / 20 per min", () => {
    const world = createWorld(100);
    expect(world.agentPolicy).toEqual(createDefaultAgentPolicy(0));
    expect(getExposedTools(world)).toEqual([...BASELINE_TOOLS]);
    expect(ALL_POLICY_TOOL_NAMES).toHaveLength(13);

    for (const tool of BASELINE_TOOLS) {
      expect(isToolUnlocked(world, tool)).toBe(true);
    }
    for (const gated of [
      "find_resources",
      "get_metrics",
      "place_belt_line",
      "batch_actions",
      "rotate_building",
      "repair_all",
    ]) {
      expect(isToolUnlocked(world, gated)).toBe(false);
    }

    const caps = getAgentCapabilities(world);
    expect(caps.ap).toEqual({
      current: 12,
      exact: 12,
      max: 12,
      regenPerMinute: 20,
      nextApInTicks: 0,
      zeroApOpsRemainingThisTick: 0,
    });
    expect(caps.limits.inspectMaxDim).toBe(7);
    expect(caps.limits.removeAreaMaxSize).toBe(1);
    expect(caps.telemetryScope).toBe("none");
  });

  it("regenerates AP accurately across single-tick and multi-tick steps without float drift", () => {
    const world = createWorld(101);
    expect(consumeAgentAp(world, 12).success).toBe(true);
    expect(getApAvailable(world)).toBe(0);
    expect(getNextApInTicks(world)).toBe(180);

    // 179 ticks -> still 0 AP, 1 tick left
    for (let i = 0; i < 179; i++) {
      stepTick(world);
    }
    expect(getApAvailable(world)).toBe(0);
    expect(getNextApInTicks(world)).toBe(1);

    // 180th tick -> exact 1 AP
    stepTick(world);
    expect(getApAvailable(world)).toBe(1);
    expect(getNextApInTicks(world)).toBe(180);

    // Clamps at maxAp = 12
    stepTicks(world, 3600);
    expect(getApAvailable(world)).toBe(12);
    expect(getNextApInTicks(world)).toBe(0);
  });

  it("enforces manualUnlockToolNode prerequisites, RP, stockpile, and upgrades AP progression", () => {
    const world = createWorld(102);
    grantTestStockpile(world, 200);
    world.stockpile!.steel_plate = 100;
    world.stockpile!.circuit_board = 100;
    world.researchPoints = 1000;

    // Invalid node
    expect(manualUnlockToolNode(world, "bad_node" as never)).toMatchObject({
      success: false,
      error: { code: "INVALID_TECH" },
    });

    // Missing prerequisite
    expect(manualUnlockToolNode(world, "tool_batch_small")).toMatchObject({
      success: false,
      error: { code: "PREREQUISITE_NOT_MET" },
    });

    // Insufficient RP
    world.researchPoints = 10;
    expect(manualUnlockToolNode(world, "tool_belt_line")).toMatchObject({
      success: false,
      error: { code: "INSUFFICIENT_POINTS" },
    });

    // Insufficient stockpile
    world.researchPoints = 1000;
    world.stockpile!.iron_gear = 2;
    expect(manualUnlockToolNode(world, "tool_belt_line")).toMatchObject({
      success: false,
      error: { code: "INSUFFICIENT_RESOURCES" },
    });

    // Valid unlock progression along construction branch
    world.stockpile!.iron_gear = 100;
    expect(consumeAgentAp(world, 5).success).toBe(true); // ap = 7
    const r1 = manualUnlockToolNode(world, "tool_belt_line");
    expect(r1.success).toBe(true);
    expect(world.researchPoints).toBe(930);
    expect(world.stockpile!.iron_plate).toBe(176);
    expect(world.stockpile!.iron_gear).toBe(92);
    expect(world.agentPolicy!.maxAp).toBe(20);
    expect(world.agentPolicy!.apRegenPerMinute).toBe(35);
    expect(getApAvailable(world)).toBe(7);
    expect(isToolUnlocked(world, "place_belt_line")).toBe(true);

    // Double unlock rejected
    expect(manualUnlockToolNode(world, "tool_belt_line")).toMatchObject({
      success: false,
      error: { code: "ALREADY_UNLOCKED" },
    });

    // Unlock small & atomic batch
    expect(manualUnlockToolNode(world, "tool_batch_small").success).toBe(true);
    expect(world.agentPolicy!.maxAp).toBe(36);
    expect(world.agentPolicy!.apRegenPerMinute).toBe(60);

    // 60 ticks = 1 AP at 60/min
    world.agentPolicy!.ap = 0;
    world.agentPolicy!.lastApTick = world.tick;
    stepTicks(world, 60);
    expect(getApAvailable(world)).toBe(1);

    expect(manualUnlockToolNode(world, "tool_batch_atomic").success).toBe(true);
    expect(world.agentPolicy!.maxAp).toBe(64);
    expect(world.agentPolicy!.apRegenPerMinute).toBe(100);

    // 36 ticks = 1 AP at 100/min
    world.agentPolicy!.ap = 0;
    world.agentPolicy!.lastApTick = world.tick;
    stepTicks(world, 36);
    expect(getApAvailable(world)).toBe(1);
  });

  it("returns exact INSUFFICIENT_AP, TOOL_LOCKED, and VARIANT_LOCKED error contracts", () => {
    const world = createWorld(103);
    consumeAgentAp(world, 11); // 1 AP left

    const fail = consumeAgentAp(world, 3);
    expect(fail.success).toBe(false);
    if (!fail.success) {
      expect(fail.error.code).toBe("INSUFFICIENT_AP");
      expect(fail.error.apRequired).toBe(3);
      expect(fail.error.apAvailable).toBe(1);
      expect(fail.error.nextApInTicks).toBe(180);
      expect(fail.error.hint).toContain("AP replenishes");
      expect(fail.error.details).toEqual({
        apRequired: 3,
        apAvailable: 1,
        nextApInTicks: 180,
        hint: fail.error.hint,
      });
    }

    expect(createToolLockedError("find_resources", "tool_survey")).toMatchObject({
      success: false,
      error: {
        code: "TOOL_LOCKED",
        details: { toolName: "find_resources", requiredNode: "tool_survey" },
      },
    });

    expect(
      createVariantLockedError("miner", "strip_excavator", "heavy_industry")
    ).toMatchObject({
      success: false,
      error: {
        code: "VARIANT_LOCKED",
        details: {
          type: "miner",
          variantId: "strip_excavator",
          requiredTech: "heavy_industry",
        },
      },
    });
  });

  it("computes per-tool AP costs across baseline, batch discount, and 10/tick 0-AP cap", () => {
    const world = createWorld(104);
    grantTestStockpile(world, 500);
    world.stockpile!.steel_plate = 100;
    world.stockpile!.circuit_board = 100;
    world.researchPoints = 2000;

    // Baseline costs
    expect(getToolApCost(world, "get_factory_summary")).toBe(0);
    expect(getToolApCost(world, "list_recipes")).toBe(0);
    expect(getToolApCost(world, "inspect_region")).toBe(1);
    expect(getToolApCost(world, "place_building", { type: "belt" })).toBe(1);
    expect(getToolApCost(world, "place_building", { type: "miner" })).toBe(2);
    expect(getToolApCost(world, "remove_area", { width: 1, height: 1 })).toBe(1);
    expect(getToolApCost(world, "remove_area", { width: 2, height: 1 })).toBe(2);
    expect(getToolApCost(world, "set_recipe", { recipeId: "iron_plate" })).toBe(1);
    expect(getToolApCost(world, "unlock_tech")).toBe(1);

    // Unlock recon nodes
    expect(manualUnlockToolNode(world, "tool_survey").success).toBe(true);
    expect(getToolApCost(world, "find_resources")).toBe(2);
    expect(manualUnlockToolNode(world, "tool_telemetry").success).toBe(true);
    expect(getToolApCost(world, "get_metrics")).toBe(1);
    expect(manualUnlockToolNode(world, "tool_wide_scan").success).toBe(true);
    expect(getToolApCost(world, "inspect_region")).toBe(0);
    expect(getToolApCost(world, "get_metrics")).toBe(0);
    expect(getToolApCost(world, "find_resources")).toBe(1);

    // Unlock construction nodes
    expect(manualUnlockToolNode(world, "tool_belt_line").success).toBe(true);
    expect(getToolApCost(world, "place_building", { type: "miner" })).toBe(1);
    expect(
      getToolApCost(world, "place_belt_line", {
        startX: 10,
        startY: 10,
        endX: 19,
        endY: 10,
      })
    ).toBe(3); // len = 10 -> ceil(10/4) = 3

    expect(manualUnlockToolNode(world, "tool_batch_small").success).toBe(true);
    expect(
      getToolApCost(world, "place_belt_line", {
        startX: 10,
        startY: 10,
        endX: 19,
        endY: 10,
      })
    ).toBe(2);
    expect(
      getToolApCost(world, "batch_actions", {
        actions: [
          { kind: "place_building", input: { type: "belt" } },
          { kind: "place_building", input: { type: "miner" } },
          { kind: "unlock_tech", input: { techId: "sensor" } },
        ],
      })
    ).toBe(3);

    expect(manualUnlockToolNode(world, "tool_batch_atomic").success).toBe(true);
    expect(
      getToolApCost(world, "place_belt_line", {
        startX: 10,
        startY: 10,
        endX: 19,
        endY: 10,
      })
    ).toBe(1);
    expect(
      getToolApCost(world, "batch_actions", {
        actions: [
          { kind: "place_building", input: { type: "belt" } },
          { kind: "place_building", input: { type: "miner" } },
          { kind: "unlock_tech", input: { techId: "sensor" } },
        ],
      })
    ).toBe(3); // ceil(3 * 0.8) = 3
    expect(
      getToolApCost(world, "batch_actions", {
        actions: [
          { kind: "place_building", input: { type: "belt" } },
          { kind: "place_building", input: { type: "miner" } },
          { kind: "place_building", input: { type: "smelter" } },
          { kind: "place_building", input: { type: "assembler" } },
          { kind: "place_building", input: { type: "belt" } },
        ],
      })
    ).toBe(4); // ceil(5 * 0.8) = 4

    // Operations 0-AP cap (10/tick)
    expect(manualUnlockToolNode(world, "tool_ops_control").success).toBe(true);
    expect(manualUnlockToolNode(world, "tool_auto_repair").success).toBe(true);
    expect(getToolApCost(world, "repair_all")).toBe(2);
    expect(getToolApCost(world, "set_recipe", { repair: true })).toBe(1);

    for (let i = 0; i < 10; i++) {
      expect(getToolApCost(world, "rotate_building")).toBe(0);
      recordZeroApOp(world);
    }
    // 11th op in same tick falls back to 1 AP
    expect(getToolApCost(world, "rotate_building")).toBe(1);
    expect(getToolApCost(world, "set_recipe", { recipeId: "iron_plate" })).toBe(1);

    // Next tick resets cap
    stepTick(world);
    expect(getToolApCost(world, "rotate_building")).toBe(0);
    expect(getToolApCost(world, "set_recipe", { recipeId: "iron_plate" })).toBe(0);
  });

  it("checks telemetry coverage for hub radius 8, powered sensors, wide_radar, and 2x2 buildings", () => {
    const world = createWorld(105);
    grantTestStockpile(world, 500);

    // Hub occupies (31..32, 31..32) -> radius 8 covers [23..40]
    expect(isTileInTelemetryRange(world, 23, 23)).toBe(true);
    expect(isTileInTelemetryRange(world, 40, 40)).toBe(true);
    expect(isTileInTelemetryRange(world, 22, 31)).toBe(false);
    expect(isTileInTelemetryRange(world, 41, 32)).toBe(false);

    // Place standard sensor at (10, 10)
    world.unlockedTechs.push("sensor");
    const sRes = placeBuilding(world, { x: 10, y: 10, type: "sensor", direction: "N" });
    expect(sRes.success).toBe(true);
    const sensor = world.buildings[sRes.success ? sRes.buildingId! : ""]!;

    expect(isTileInTelemetryRange(world, 11, 11)).toBe(true);
    expect(isTileInTelemetryRange(world, 12, 12)).toBe(false);

    // Faulted sensor loses coverage
    sensor.faulted = true;
    expect(isTileInTelemetryRange(world, 11, 11)).toBe(false);
    sensor.faulted = false;

    // Low power (< 0.5) loses coverage
    world.power!.powerRatio = 0.4;
    expect(isTileInTelemetryRange(world, 11, 11)).toBe(false);
    world.power!.powerRatio = 1;

    // wide_radar sensor covers 5x5 (Chebyshev <= 2)
    sensor.variantId = "wide_radar";
    expect(isTileInTelemetryRange(world, 12, 12)).toBe(true);
    expect(isTileInTelemetryRange(world, 13, 12)).toBe(false);

    // 2x2 building covered if any of its 4 tiles is in range
    sensor.variantId = "standard"; // covers 9..11, 9..11
    const heavyOutsideButOverlapping = {
      ...sensor,
      id: "heavy_1",
      type: "smelter" as const,
      variantId: "arc_smelter",
      x: 11,
      y: 11, // occupies (11,11), (12,11), (11,12), (12,12) -> (11,11) overlaps sensor!
    };
    expect(isBuildingInTelemetryRange(world, heavyOutsideButOverlapping)).toBe(true);
  });

  it("filters summary, region, recipes, and metrics payloads cleanly per unlock tier", () => {
    const world = createWorld(106);
    grantTestStockpile(world, 1000);
    world.stockpile!.steel_plate = 100;
    world.stockpile!.circuit_board = 100;
    world.researchPoints = 2000;
    world.unlockedTechs.push("sensor");

    // Near-hub smelter (in hub telemetry range) + far smelter (outside range)
    world.tiles[31]![28]!.terrain = "grass";
    world.tiles[31]![28]!.deposit = { material: "iron_ore", remaining: 500, initialAmount: 500 };
    const nearSmelterRes = placeBuilding(world, {
      x: 28,
      y: 31,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(nearSmelterRes.success).toBe(true);

    world.tiles[5]![5]!.terrain = "grass";
    world.tiles[5]![5]!.deposit = { material: "iron_ore", remaining: 100, initialAmount: 500 };
    const farMinerRes = placeBuilding(world, {
      x: 5,
      y: 5,
      type: "miner",
      direction: "E",
    });
    expect(farMinerRes.success).toBe(true);
    world.tiles[5]![5]!.deposit!.remaining = 0;
    const farMiner = world.buildings[farMinerRes.success ? farMinerRes.buildingId! : ""]!;
    farMiner.faulted = true;
    farMiner.blockedTicks = 50;

    stepTicks(world, 5);

    // Stage 0 (baseline): no activeCount/faultedCount/depletedMinerCount, no deposit amounts, no telemetry
    const rawSummary = getFactorySummary(world);
    const gatedSummary0 = applyPolicyToSummary(world, rawSummary);
    expect("activeCount" in gatedSummary0).toBe(false);
    expect("faultedCount" in gatedSummary0).toBe(false);
    expect("depletedMinerCount" in gatedSummary0).toBe(false);
    expect(gatedSummary0.telemetryScope).toBe("none");

    const rawRegion = inspectRegion(world, { x: 5, y: 5, width: 1, height: 1 });
    const gatedRegion0 = applyPolicyToRegion(world, rawRegion);
    expect(gatedRegion0[0]!.deposit).toEqual({ material: "iron_ore" });
    expect("remaining" in gatedRegion0[0]!.deposit!).toBe(false);
    expect(gatedRegion0[0]!.building).toMatchObject({
      id: farMiner.id,
      type: "miner",
      faulted: true,
    });
    expect("load" in gatedRegion0[0]!.building!).toBe(false);
    expect("blockedTicks" in gatedRegion0[0]!.building!).toBe(false);
    expect("utilization" in gatedRegion0[0]!.building!).toBe(false);
    expect("inputBuffer" in gatedRegion0[0]!.building!).toBe(false);

    const rawRecipes = listRecipes(world).map((r) => ({
      ...r,
      inputsPerMin: { iron_ore: 120 },
      outputsPerMin: { iron_plate: 60 },
      slagChance: 0,
      highLoad: false,
    }));
    const gatedRecipes0 = applyPolicyToRecipes(world, rawRecipes);
    expect(gatedRecipes0.every((r) => r.unlocked)).toBe(true);
    expect("inputsPerMin" in gatedRecipes0[0]!).toBe(false);
    expect("slagChance" in gatedRecipes0[0]!).toBe(false);

    const rawMetrics = getMetrics(world);
    const gatedMetrics0 = applyPolicyToMetrics(world, rawMetrics);
    expect(gatedMetrics0.bottlenecks).toEqual([]);
    expect(gatedMetrics0.alerts).toEqual([]);
    expect(gatedMetrics0.utilization).toBeUndefined();

    // Unlock tool_survey -> reveals deposit remaining/initialAmount
    expect(manualUnlockToolNode(world, "tool_survey").success).toBe(true);
    const gatedRegion1 = applyPolicyToRegion(world, rawRegion);
    expect(gatedRegion1[0]!.deposit).toEqual({
      material: "iron_ore",
      remaining: 0,
      initialAmount: 500,
    });
    expect("load" in gatedRegion1[0]!.building!).toBe(false);

    // Unlock tool_telemetry -> reveals sensor-scoped summary/metrics, full region telemetry, full recipes
    expect(manualUnlockToolNode(world, "tool_telemetry").success).toBe(true);
    const gatedSummary2 = applyPolicyToSummary(world, getFactorySummary(world));
    expect(gatedSummary2.telemetryScope).toBe("sensor");
    expect(gatedSummary2.activeCount).toBe(1); // only nearSmelter, not farMiner
    expect(gatedSummary2.faultedCount).toBe(0); // farMiner is outside sensor range

    const gatedRegion2 = applyPolicyToRegion(world, rawRegion);
    expect(gatedRegion2[0]!.building!.blockedTicks).toBe(45);
    expect(gatedRegion2[0]!.building!.utilization).toBeDefined();

    const gatedRecipes2 = applyPolicyToRecipes(world, rawRecipes);
    expect(gatedRecipes2.length).toBe(rawRecipes.length);
    expect("inputsPerMin" in gatedRecipes2[0]!).toBe(true);

    const gatedMetrics2 = applyPolicyToMetrics(world, getMetrics(world));
    expect(gatedMetrics2.bottlenecks.map((b) => b.buildingId)).not.toContain(farMiner.id);
    expect(gatedMetrics2.utilization?.trackedBuildings).toBe(1);

    // Unlock tool_wide_scan -> global scope
    expect(manualUnlockToolNode(world, "tool_wide_scan").success).toBe(true);
    const gatedSummary3 = applyPolicyToSummary(world, getFactorySummary(world));
    expect(gatedSummary3.telemetryScope).toBe("global");
    expect(gatedSummary3.faultedCount).toBe(1);
    expect(gatedSummary3.depletedMinerCount).toBe(1);

    const gatedMetrics3 = applyPolicyToMetrics(world, getMetrics(world));
    expect(gatedMetrics3.bottlenecks.map((b) => b.buildingId)).toContain(farMiner.id);
    expect(gatedMetrics3.utilization?.trackedBuildings).toBe(2);
  });

  it("maintains strict layer purity in src/sim/agentPolicy.ts", async () => {
    const fsSpec = ["node", "fs"].join(":");
    const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (path: URL, encoding: string) => string;
    };
    const src = fsMod.readFileSync(
      new URL("../../src/sim/agentPolicy.ts", import.meta.url),
      "utf8"
    );
    expect(src).not.toMatch(/phaser/i);
    expect(src).not.toMatch(/\bwindow\b/);
    expect(src).not.toMatch(/\bdocument\b/);
    expect(src).not.toMatch(/\blocalStorage\b/);
    expect(src).not.toMatch(/webmcp/i);
  });
});
