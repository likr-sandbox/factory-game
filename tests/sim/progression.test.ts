// Unit tests for progression.ts
import { describe, it, expect } from "vitest";
import {
  awardResearchPoints, calculateTotalResearchPoints, unlockTech, getMissingPrerequisites,
  getMissingDeliveries, isEndlessTechId, getEndlessResearchLevel, getEndlessResearchCost,
  getMiningSpeedMultiplier, getCraftingSpeedMultiplier,
  isBuildingUnlocked, isRecipeUnlocked, getTechTreeStatus, getHubEvolutionStage,
  startTutorial, getCurrentTutorialStep, completeTutorialStep, getTutorialProgress,
} from "../../src/sim/progression";
import { createWorld as createFullWorld } from "../../src/sim/world";
import { getFactorySummary } from "../../src/sim/query";
import { applyPolicyToSummary, createDefaultAgentPolicy } from "../../src/sim/agentPolicy";
import type { WorldState, MaterialId, BuildingState } from "../../src/sim/types";

const emptyBs: BuildingState = {
  id: "", type: "miner", x: 0, y: 0, direction: "N",
  inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0,
  roundRobinIndex: 0, faulted: false, load: 0, idleTicks: 0, blockedTicks: 0,
};

function createWorld(): WorldState {
  return {
    seed: 1, width: 64, height: 64, tick: 0, rngState: 1,
    tiles: [], buildings: {}, nextBuildingId: 1,
    hubOrigin: { x: 31, y: 31 }, delivered: {}, deliveryHistory: [],
    unlockedTechs: [], completedQuests: [], researchPoints: 0,
    tutorialPhase: 0, completedTutorialSteps: [], activeQuests: [],
    nextQuestId: 0, spm: {},
  };
}

describe("Research Points", () => {
  it("should award points for iron_plate delivery", () => {
    const w = createWorld();
    const pts = awardResearchPoints(w, "iron_plate", 5);
    expect(pts).toBe(5); expect(w.researchPoints).toBe(5);
  });

  it("should award points for copper_plate delivery", () => {
    const w = createWorld();
    const pts = awardResearchPoints(w, "copper_plate", 3);
    expect(pts).toBe(3); expect(w.researchPoints).toBe(3);
  });

  it("should award higher points for advanced materials", () => {
    const w = createWorld();
    expect(awardResearchPoints(w, "microchip", 2)).toBe(140);
    expect(awardResearchPoints(w, "automation_module", 1)).toBe(320);
  });

  it("should not award points for slag", () => {
    const w = createWorld();
    expect(awardResearchPoints(w, "slag", 10)).toBe(0);
  });

  it("should not award points for unknown materials", () => {
    const w = createWorld();
    expect(awardResearchPoints(w, "miner" as never, 1)).toBe(0);
  });

  it("should accumulate points", () => {
    const w = createWorld();
    awardResearchPoints(w, "iron_plate", 2);
    awardResearchPoints(w, "copper_plate", 3);
    awardResearchPoints(w, "iron_gear", 1);
    expect(w.researchPoints).toBe(9);
  });

  it("should calculate total from history", () => {
    const h = [
      { material: "iron_plate" as MaterialId, amount: 10 },
      { material: "copper_plate" as MaterialId, amount: 5 },
      { material: "microchip" as MaterialId, amount: 2 },
    ];
    expect(calculateTotalResearchPoints(h)).toBe(155);
  });
});

describe("Tech Tree Unlocks", () => {
  it("should unlock underground_belt with sufficient points", () => {
    const w = createWorld(); w.researchPoints = 100;
    expect(unlockTech(w, "underground_belt")).toBe(true);
    expect(w.researchPoints).toBe(20);
    expect(w.unlockedTechs).toContain("underground_belt");
  });

  it("should fail with insufficient points", () => {
    const w = createWorld(); w.researchPoints = 50;
    expect(unlockTech(w, "underground_belt")).toBe(false);
    expect(w.researchPoints).toBe(50);
  });

  it("should throw on unknown tech", () => {
    expect(() => unlockTech(createWorld(), "unknown" as never)).toThrow("Unknown tech ID");
  });

  it("should check building unlock status", () => {
    const w = createWorld();
    expect(isBuildingUnlocked(w, "belt")).toBe(true);
    expect(isBuildingUnlocked(w, "assembler")).toBe(true);
    w.researchPoints = 300;
    unlockTech(w, "electronics");
    expect(isBuildingUnlocked(w, "assembler")).toBe(true);
  });

  it("should check recipe unlock status", () => {
    const w = createWorld();
    expect(isRecipeUnlocked(w, "iron_plate")).toBe(true);
    expect(isRecipeUnlocked(w, "iron_plate_high")).toBe(false);
    // Unlock filter_splitter & recycler (prerequisites for high_efficiency)
    w.researchPoints = 500;
    expect(unlockTech(w, "filter_splitter")).toBe(true);
    expect(unlockTech(w, "recycler")).toBe(true);
    expect(unlockTech(w, "high_efficiency")).toBe(true);
    expect(isRecipeUnlocked(w, "iron_plate_high")).toBe(true);
    // Unlock advanced_smelting (requires iron_gear: 20 delivery gate)
    w.delivered = { iron_gear: 20 };
    w.researchPoints = 300;
    expect(unlockTech(w, "advanced_smelting")).toBe(true);
    expect(isRecipeUnlocked(w, "steel_plate")).toBe(true);
  });

  it("should throw on unknown building type", () => {
    expect(() => isBuildingUnlocked(createWorld(), "unknown" as never)).toThrow("Unknown building type");
  });

  it("should throw on unknown recipe", () => {
    expect(() => isRecipeUnlocked(createWorld(), "unknown" as never)).toThrow("Unknown recipe ID");
  });

  it("should get tech tree status", () => {
    const w = createWorld();
    let s = getTechTreeStatus(w);
    expect(s.sensor).toBe(false);
    expect(s.recycler).toBe(false);
    expect(s.electronics.assembler).toBe(true);
    expect(s.heavyIndustry).toBe(false);
    expect(s.precisionEngineering).toBe(false);
    expect(s.expressLogistics).toBe(false);
    expect(s.wideTelemetry).toBe(false);
    w.researchPoints = 1000;
    w.delivered = { iron_gear: 20, steel_plate: 10, silicon_wafer: 10 };
    expect(unlockTech(w, "filter_splitter")).toBe(true);
    expect(unlockTech(w, "advanced_smelting")).toBe(true);
    expect(unlockTech(w, "electronics")).toBe(true);
    s = getTechTreeStatus(w);
    expect(s.electronics.assembler).toBe(true);
    expect(s.electronics.microchip).toBe(true);
    expect(s.endlessResearch).toEqual({ miningLevel: 0, craftingLevel: 0 });
  });

  it("should unlock heavy_industry, precision_engineering, and express_logistics with gates", () => {
    const w = createWorld();
    w.researchPoints = 1000;

    // heavy_industry requires sensor + iron_gear >= 15
    expect(unlockTech(w, "heavy_industry")).toBe(false);
    expect(unlockTech(w, "sensor")).toBe(true);
    expect(getMissingDeliveries(w, "heavy_industry")).toEqual([
      { material: "iron_gear", required: 15, delivered: 0 },
    ]);
    expect(unlockTech(w, "heavy_industry")).toBe(false);
    w.delivered = { iron_gear: 15, copper_wire: 24 };
    expect(unlockTech(w, "heavy_industry")).toBe(true);

    // precision_engineering requires filter_splitter + copper_wire >= 24
    expect(unlockTech(w, "precision_engineering")).toBe(false);
    expect(unlockTech(w, "filter_splitter")).toBe(true);
    expect(unlockTech(w, "precision_engineering")).toBe(true);

    // express_logistics requires underground_belt
    expect(unlockTech(w, "express_logistics")).toBe(false);
    expect(unlockTech(w, "underground_belt")).toBe(true);
    expect(unlockTech(w, "express_logistics")).toBe(true);

    const status = getTechTreeStatus(w);
    expect(status.heavyIndustry).toBe(true);
    expect(status.precisionEngineering).toBe(true);
    expect(status.expressLogistics).toBe(true);
    expect(status.wideTelemetry).toBe(false);

    // wide_telemetry requires sensor + advanced_smelting (170 RP)
    expect(unlockTech(w, "wide_telemetry")).toBe(false);
    expect(getMissingPrerequisites(w, "wide_telemetry")).toEqual(["advanced_smelting"]);
    w.researchPoints = 1000;
    w.delivered.iron_gear = 20;
    expect(unlockTech(w, "advanced_smelting")).toBe(true);
    expect(unlockTech(w, "wide_telemetry")).toBe(true);
    expect(getTechTreeStatus(w).wideTelemetry).toBe(true);
  });

  it("computes 5-stage Hub evolution across thresholds 0/3/6/10/15 and exposes it on FactorySummary", () => {
    const w = createFullWorld(7);
    const techPool = [
      "filter_splitter",
      "underground_belt",
      "sensor",
      "recycler",
      "high_efficiency",
      "advanced_smelting",
      "electronics",
      "automation",
      "heavy_industry",
      "precision_engineering",
      "express_logistics",
      "wide_telemetry",
    ];
    const nodePool = [
      "tool_survey",
      "tool_telemetry",
      "tool_wide_scan",
      "tool_belt_line",
      "tool_batch_small",
      "tool_batch_atomic",
      "tool_ops_control",
      "tool_auto_repair",
    ] as const;

    const setTotalUnlocks = (total: number) => {
      const techCount = Math.min(techPool.length, total);
      const nodeCount = Math.max(0, total - techCount);
      w.unlockedTechs = techPool.slice(0, techCount);
      w.agentPolicy = {
        ...createDefaultAgentPolicy(w.tick),
        unlockedToolNodes: [...nodePool.slice(0, nodeCount)],
      };
    };

    const expected: Array<[number, 0 | 1 | 2 | 3 | 4]> = [
      [0, 0],
      [2, 0],
      [3, 1],
      [5, 1],
      [6, 2],
      [9, 2],
      [10, 3],
      [14, 3],
      [15, 4],
      [20, 4],
    ];

    for (const [count, stage] of expected) {
      setTotalUnlocks(count);
      expect(getHubEvolutionStage(w)).toBe(stage);
      const summary = getFactorySummary(w);
      expect(summary.hubEvolutionStage).toBe(stage);
      expect(applyPolicyToSummary(w, summary).hubEvolutionStage).toBe(stage);
    }

    // Mix of factory techs + AI tool nodes
    w.unlockedTechs = ["filter_splitter", "sensor", "underground_belt"]; // 3
    w.agentPolicy = {
      ...createDefaultAgentPolicy(w.tick),
      unlockedToolNodes: ["tool_survey", "tool_belt_line", "tool_ops_control"], // +3 = 6
    };
    expect(getHubEvolutionStage(w)).toBe(2);
  });

  it("should fail-fast: recipe not unlocked if building is locked", () => {
    const w = createWorld();
    expect(isBuildingUnlocked(w, "sensor")).toBe(false);
    expect(isBuildingUnlocked(w, "recycler")).toBe(false);
    expect(isBuildingUnlocked(w, "underground_belt")).toBe(false);
    expect(isBuildingUnlocked(w, "filter_splitter")).toBe(false);
    expect(isBuildingUnlocked(w, "assembler")).toBe(true);
  });

  it("should have basic recipes unlocked by default", () => {
    const w = createWorld();
    expect(isRecipeUnlocked(w, "iron_plate")).toBe(true);
    expect(isRecipeUnlocked(w, "copper_plate")).toBe(true);
    expect(isRecipeUnlocked(w, "iron_gear")).toBe(true);
    expect(isRecipeUnlocked(w, "copper_wire")).toBe(true);
  });

  it("should lock high-efficiency and advanced recipes by default", () => {
    const w = createWorld();
    expect(isRecipeUnlocked(w, "iron_plate_high")).toBe(false);
    expect(isRecipeUnlocked(w, "copper_plate_high")).toBe(false);
    expect(isRecipeUnlocked(w, "steel_plate")).toBe(false);
    expect(isRecipeUnlocked(w, "silicon_wafer")).toBe(false);
  });
});

describe("Prerequisites Validation", () => {
  it("should return empty array for tech with no prerequisites", () => {
    const w = createWorld();
    const missing = getMissingPrerequisites(w, "filter_splitter");
    expect(missing).toEqual([]);
  });

  it("should return missing prerequisites when not unlocked", () => {
    const w = createWorld();
    const missing = getMissingPrerequisites(w, "recycler");
    expect(missing).toEqual(["filter_splitter"]);
  });

  it("should return empty array when prerequisites are met", () => {
    const w = createWorld();
    w.unlockedTechs.push("filter_splitter");
    const missing = getMissingPrerequisites(w, "recycler");
    expect(missing).toEqual([]);
  });

  it("should throw on unknown tech ID", () => {
    const w = createWorld();
    expect(() => getMissingPrerequisites(w, "unknown" as never)).toThrow("Unknown tech ID");
  });

  it("should reject unlock when prerequisites are not met", () => {
    const w = createWorld();
    w.researchPoints = 500; // Sufficient points
    // Try to unlock recycler without filter_splitter
    expect(unlockTech(w, "recycler")).toBe(false);
    expect(w.unlockedTechs).not.toContain("recycler");
  });

  it("should succeed when prerequisites are met and points are sufficient", () => {
    const w = createWorld();
    w.researchPoints = 250;
    expect(unlockTech(w, "filter_splitter")).toBe(true); // cost 80
    expect(w.researchPoints).toBe(170);
    // Now unlock recycler (cost 140, requires filter_splitter)
    expect(unlockTech(w, "recycler")).toBe(true);
    expect(w.researchPoints).toBe(30);
    expect(w.unlockedTechs).toContain("recycler");
  });

  it("should reject electronics without advanced_smelting prerequisite", () => {
    const w = createWorld();
    w.researchPoints = 500;
    w.delivered = { steel_plate: 10, silicon_wafer: 10 };
    expect(unlockTech(w, "electronics")).toBe(false); // Missing advanced_smelting
    expect(w.unlockedTechs).not.toContain("electronics");
  });

  it("should reject advanced_smelting/electronics/automation when delivery gates are unmet", () => {
    const w = createWorld();
    w.researchPoints = 2000;
    w.unlockedTechs = ["filter_splitter"];
    expect(getMissingDeliveries(w, "advanced_smelting")).toEqual([
      { material: "iron_gear", required: 20, delivered: 0 },
    ]);
    expect(unlockTech(w, "advanced_smelting")).toBe(false);

    w.delivered = { iron_gear: 20 };
    expect(unlockTech(w, "advanced_smelting")).toBe(true);
    expect(unlockTech(w, "electronics")).toBe(false); // missing steel_plate & silicon_wafer
    expect(getMissingDeliveries(w, "electronics")).toHaveLength(2);
  });

  it("should succeed for electronics after unlocking advanced_smelting and meeting delivery gates", () => {
    const w = createWorld();
    w.researchPoints = 800;
    w.unlockedTechs = ["filter_splitter"];
    w.delivered = { iron_gear: 20, steel_plate: 10, silicon_wafer: 10 };
    expect(unlockTech(w, "advanced_smelting")).toBe(true); // cost 240 -> 560
    expect(w.researchPoints).toBe(560);
    expect(unlockTech(w, "electronics")).toBe(true); // cost 460 -> 100
    expect(w.researchPoints).toBe(100);
    expect(w.unlockedTechs).toContain("electronics");
  });

  it("should reject automation without electronics prerequisite", () => {
    const w = createWorld();
    w.researchPoints = 1000;
    w.delivered = { microchip: 10 };
    expect(unlockTech(w, "automation")).toBe(false); // Missing electronics
    expect(w.unlockedTechs).not.toContain("automation");
  });

  it("should succeed for automation after unlocking electronics and meeting microchip gate", () => {
    const w = createWorld();
    w.researchPoints = 2000;
    w.unlockedTechs = ["filter_splitter"];
    w.delivered = { iron_gear: 20, steel_plate: 10, silicon_wafer: 10, microchip: 10 };
    expect(unlockTech(w, "advanced_smelting")).toBe(true); // -240 -> 1760
    expect(unlockTech(w, "electronics")).toBe(true); // -460 -> 1300
    expect(w.researchPoints).toBe(1300);
    expect(unlockTech(w, "automation")).toBe(true); // -900 -> 400
    expect(w.researchPoints).toBe(400);
    expect(w.unlockedTechs).toContain("automation");
  });

  it("should support endless_mining and endless_crafting after automation with 300*(level+1) RP and +10% speed", () => {
    const w = createWorld();
    w.researchPoints = 2000;
    expect(isEndlessTechId("endless_mining")).toBe(true);
    expect(isEndlessTechId("endless_crafting")).toBe(true);
    expect(isEndlessTechId("automation")).toBe(false);

    // Locked before automation
    expect(getMissingPrerequisites(w, "endless_mining")).toEqual(["automation"]);
    expect(unlockTech(w, "endless_mining")).toBe(false);

    w.unlockedTechs.push("automation");
    expect(getMissingPrerequisites(w, "endless_mining")).toEqual([]);
    expect(getEndlessResearchCost(w, "endless_mining")).toBe(300);
    expect(getMiningSpeedMultiplier(w)).toBe(1);
    expect(getCraftingSpeedMultiplier(w)).toBe(1);

    // Level 0 -> 1 costs 300 RP
    expect(unlockTech(w, "endless_mining")).toBe(true);
    expect(w.researchPoints).toBe(1700);
    expect(getEndlessResearchLevel(w, "endless_mining")).toBe(1);
    expect(getEndlessResearchCost(w, "endless_mining")).toBe(600);
    expect(getMiningSpeedMultiplier(w)).toBeCloseTo(1.1, 6);

    // Level 1 -> 2 costs 600 RP
    expect(unlockTech(w, "endless_mining")).toBe(true);
    expect(w.researchPoints).toBe(1100);
    expect(getEndlessResearchLevel(w, "endless_mining")).toBe(2);
    expect(getMiningSpeedMultiplier(w)).toBeCloseTo(1.2, 6);

    // Crafting level 0 -> 1 costs 300 RP
    expect(unlockTech(w, "endless_crafting")).toBe(true);
    expect(w.researchPoints).toBe(800);
    expect(getEndlessResearchLevel(w, "endless_crafting")).toBe(1);
    expect(getCraftingSpeedMultiplier(w)).toBeCloseTo(1.1, 6);
  });
});

describe("Tutorial Phases", () => {
  const minerBs: Record<string, BuildingState> = { m: { ...emptyBs, id: "m", type: "miner", x: 10, y: 10 } };
  const smelterBs: Record<string, BuildingState> = { s: { ...emptyBs, id: "s", type: "smelter", x: 12, y: 10 } };

  it("should start tutorial at phase 1", () => {
    const w = createWorld();
    startTutorial(w);
    expect(w.tutorialPhase).toBe(1);
    expect(w.completedTutorialSteps).toEqual([]);
  });

  it("should get current step for phase 1", () => {
    const w = createWorld(); startTutorial(w);
    w.buildings = minerBs;
    const step = getCurrentTutorialStep(w);
    expect(step).not.toBeNull();
    expect(step?.phase).toBe(1);
    expect(step?.id).toBe("p1_manual_mining");
  });

  it("should mark step as completed", () => {
    const w = createWorld(); startTutorial(w);
    w.buildings = minerBs;
    expect(completeTutorialStep(w, "p1_manual_mining")).toBe(true);
    expect(w.completedTutorialSteps).toContain("p1_manual_mining");
  });

  it("should fail if conditions not met", () => {
    const w = createWorld(); startTutorial(w);
    expect(completeTutorialStep(w, "p1_manual_mining")).toBe(false);
  });

  it("should throw on unknown step", () => {
    expect(() => completeTutorialStep(createWorld(), "unknown")).toThrow("Unknown tutorial step ID");
  });

  it("should advance phase when complete", () => {
    const w = createWorld(); startTutorial(w);
    w.buildings = { ...minerBs, ...smelterBs };
    w.delivered = { iron_plate: 10, copper_plate: 10 };
    completeTutorialStep(w, "p1_manual_mining");
    completeTutorialStep(w, "p1_manual_smelting");
    completeTutorialStep(w, "p1_first_delivery");
    completeTutorialStep(w, "p1_copper_delivery");
    expect(w.tutorialPhase).toBe(2);
  });

  it("should get tutorial progress", () => {
    const w = createWorld(); startTutorial(w);
    w.buildings = minerBs;
    const p = getTutorialProgress(w);
    expect(p.phase).toBe(1);
    expect(p.currentStep).not.toBeNull();
    expect(p.completedSteps).toBe(0);
    expect(p.totalStepsInPhase).toBeGreaterThan(0);
  });

  it("should show null only when all steps in final phase are completed", () => {
    const w = createWorld(); startTutorial(w);
    w.buildings = { ...minerBs, ...smelterBs };
    w.delivered = { iron_plate: 10, copper_plate: 10 };
    completeTutorialStep(w, "p1_manual_mining");
    completeTutorialStep(w, "p1_manual_smelting");
    completeTutorialStep(w, "p1_first_delivery");
    completeTutorialStep(w, "p1_copper_delivery");
    // After completing all phase 1 steps, tutorial advances to phase 2
    // getCurrentTutorialStep returns first incomplete step of phase 2
    expect(w.tutorialPhase).toBe(2);
    expect(getCurrentTutorialStep(w)?.id).toBe("p2_batch_building");
  });

  it("should handle phase 2 (manual and WebMCP dual routes)", () => {
    // Route A: manual buildings (miner >= 4, smelter >= 2, splitter >= 1)
    const w = createWorld(); w.tutorialPhase = 2;
    w.buildings = {};
    for (let i = 0; i < 4; i++) w.buildings[`m${i}`] = { ...emptyBs, id: `m${i}`, type: "miner", x: 10 + i, y: 10 };
    for (let i = 0; i < 2; i++) w.buildings[`s${i}`] = { ...emptyBs, id: `s${i}`, type: "smelter", x: 15 + i, y: 10 };
    w.buildings["sp1"] = { ...emptyBs, id: "sp1", type: "splitter", x: 18, y: 10 };
    expect(getCurrentTutorialStep(w)?.id).toBe("p2_batch_building");
    expect(completeTutorialStep(w, "p2_batch_building")).toBe(true);

    // Route B: WebMCP mutate action (webmcpActionCount >= 1)
    const wMcp = createWorld(); wMcp.tutorialPhase = 2;
    wMcp.webmcpActionCount = 1;
    expect(completeTutorialStep(wMcp, "p2_batch_building")).toBe(true);

    // p2_underground_belt accepts either underground_belt or coal_generator
    const wGen = createWorld(); wGen.tutorialPhase = 2;
    wGen.buildings = { cg: { ...emptyBs, id: "cg", type: "coal_generator", x: 10, y: 10 } };
    expect(completeTutorialStep(wGen, "p2_underground_belt")).toBe(true);
  });

  it("should handle phase 3 (undergroundMovedTotal > 0 or filterMaterial set)", () => {
    const w = createWorld(); w.tutorialPhase = 3; w.researchPoints = 1000;
    w.unlockedTechs = ["filter_splitter"];
    w.delivered = { iron_gear: 20, steel_plate: 10, silicon_wafer: 10 };
    unlockTech(w, "advanced_smelting");
    unlockTech(w, "electronics");
    completeTutorialStep(w, "p3_electronics_unlock");
    expect(getCurrentTutorialStep(w)?.id).toBe("p3_circuit_board_line");

    // Fails when neither undergroundMovedTotal > 0 nor filterMaterial is configured
    w.buildings = { a: { ...emptyBs, id: "a", type: "assembler", x: 10, y: 10 } };
    expect(completeTutorialStep(w, "p3_circuit_board_line")).toBe(false);

    // Passes once undergroundMovedTotal > 0
    w.undergroundMovedTotal = 1;
    expect(completeTutorialStep(w, "p3_circuit_board_line")).toBe(true);
  });

  it("should handle phase 4 (recycledSlagTotal >= 10, 3x3 non-faulted sensor, automation_module >= 5)", () => {
    const w = createWorld(); w.tutorialPhase = 4; w.researchPoints = 2000;
    w.unlockedTechs = ["filter_splitter", "recycler", "sensor", "advanced_smelting", "electronics", "automation"];
    w.buildings = {
      r: { ...emptyBs, id: "r", type: "recycler", x: 10, y: 10 },
      s: { ...emptyBs, id: "s", type: "sensor", x: 11, y: 11 }, // within 3x3 of recycler (10, 10)
    };
    w.recycledSlagTotal = 10;
    w.delivered = { microchip: 10, automation_module: 5 };
    completeTutorialStep(w, "p4_advanced_technology");
    completeTutorialStep(w, "p4_slag_handling");
    completeTutorialStep(w, "p4_sensor_deploy");
    expect(getCurrentTutorialStep(w)?.id).toBe("p4_master_delivery");
    expect(completeTutorialStep(w, "p4_master_delivery")).toBe(true);
  });

  it("should return first incomplete step in phase 1 without checking conditions", () => {
    // After starting tutorial, current step should be p1_manual_mining (first non-completed)
    const w = createWorld(); startTutorial(w);
    expect(getCurrentTutorialStep(w)?.id).toBe("p1_manual_mining");
    // Even without miner building, it returns the first incomplete step
  });

  it("should skip completed steps and return next incomplete step", () => {
    const w = createWorld(); startTutorial(w);
    // Mark first step as completed
    w.completedTutorialSteps = ["p1_manual_mining"];
    // Should return second step regardless of check condition
    expect(getCurrentTutorialStep(w)?.id).toBe("p1_manual_smelting");
  });

  it("should return null when all steps in phase are completed", () => {
    const w = createWorld(); startTutorial(w);
    // Complete all phase 1 steps
    w.completedTutorialSteps = ["p1_manual_mining", "p1_manual_smelting", "p1_first_delivery", "p1_copper_delivery"];
    expect(getCurrentTutorialStep(w)).toBeNull();
  });

  it("should return null for phase 0", () => {
    const w = createWorld();
    // tutorialPhase is 0 by default
    expect(getCurrentTutorialStep(w)).toBeNull();
  });

  it("should return null for phase > 4", () => {
    const w = createWorld();
    w.tutorialPhase = 5 as never;
    expect(getCurrentTutorialStep(w)).toBeNull();
  });

  it("should award bonus RP on first step completion in phase 1", () => {
    const w = createWorld(); startTutorial(w);
    w.buildings = minerBs;
    expect(w.researchPoints).toBe(0);
    completeTutorialStep(w, "p1_manual_mining");
    expect(w.researchPoints).toBe(10); // p1_manual_mining rewardPoints
  });

  it("should award cumulative bonus RP for all phase 1 steps (50 RP)", () => {
    const w = createWorld(); startTutorial(w);
    w.buildings = { ...minerBs, ...smelterBs };
    w.delivered = { iron_plate: 10, copper_plate: 10 };
    completeTutorialStep(w, "p1_manual_mining");
    completeTutorialStep(w, "p1_manual_smelting");
    completeTutorialStep(w, "p1_first_delivery");
    completeTutorialStep(w, "p1_copper_delivery");
    // 10 + 10 + 15 + 15 = 50 RP from phase 1 bonus
    expect(w.researchPoints).toBe(50);
  });

  it("should award bonus RP on first step completion in phase 2", () => {
    const w = createWorld(); w.tutorialPhase = 2;
    w.webmcpActionCount = 1;
    expect(w.researchPoints).toBe(0);
    completeTutorialStep(w, "p2_batch_building");
    expect(w.researchPoints).toBe(30); // p2_batch_building rewardPoints
  });

  it("should award bonus RP on first step completion in phase 3", () => {
    const w = createWorld(); w.tutorialPhase = 3; w.researchPoints = 1000;
    w.unlockedTechs = ["filter_splitter"];
    w.delivered = { iron_gear: 20, steel_plate: 10, silicon_wafer: 10 };
    unlockTech(w, "advanced_smelting"); // costs 240 RP, leaves 760
    unlockTech(w, "electronics"); // costs 460 RP, leaves 300
    completeTutorialStep(w, "p3_electronics_unlock"); // adds 70 bonus RP
    expect(w.researchPoints).toBe(370);
  });

  it("should award bonus RP on first step completion in phase 4", () => {
    const w = createWorld(); w.tutorialPhase = 4; w.researchPoints = 0;
    w.recycledSlagTotal = 10;
    completeTutorialStep(w, "p4_slag_handling");
    expect(w.researchPoints).toBe(75); // p4_slag_handling rewardPoints
  });

  it("should not double-award bonus RP for already completed step", () => {
    const w = createWorld(); startTutorial(w);
    w.buildings = minerBs;
    completeTutorialStep(w, "p1_manual_mining");
    expect(w.researchPoints).toBe(10);
    // Call again with same step - should not add more RP
    completeTutorialStep(w, "p1_manual_mining");
    expect(w.researchPoints).toBe(10); // Still 10, no double award
  });

  it("should total 640 RP across all Tutorial Phases 1-4", () => {
    const w = createWorld(); startTutorial(w);
    w.unlockedTechs = ["filter_splitter", "advanced_smelting", "electronics", "automation"];
    w.buildings = {
      ...minerBs,
      ...smelterBs,
      sp: { ...emptyBs, id: "sp", type: "splitter", x: 14, y: 10 },
      ug: { ...emptyBs, id: "ug", type: "underground_belt", x: 15, y: 10 },
      r: { ...emptyBs, id: "r", type: "recycler", x: 20, y: 20 },
      se: { ...emptyBs, id: "se", type: "sensor", x: 21, y: 21 },
    };
    w.webmcpActionCount = 1;
    w.undergroundMovedTotal = 1;
    w.recycledSlagTotal = 10;
    w.delivered = {
      iron_plate: 50,
      copper_plate: 50,
      copper_wire: 20,
      circuit_board: 5,
      microchip: 10,
      automation_module: 5,
    };

    for (const id of [
      "p1_manual_mining", "p1_manual_smelting", "p1_first_delivery", "p1_copper_delivery",
      "p2_batch_building", "p2_parallelization", "p2_underground_belt",
      "p3_electronics_unlock", "p3_circuit_board_line", "p3_delivery_target",
      "p4_advanced_technology", "p4_slag_handling", "p4_sensor_deploy", "p4_master_delivery",
    ]) {
      expect(completeTutorialStep(w, id)).toBe(true);
    }
    expect(w.researchPoints).toBe(640);
  });

  it("should not double-charge RP when unlockTech is called on an already-unlocked tech", () => {
    const w = createWorld();
    w.researchPoints = 200;
    expect(unlockTech(w, "underground_belt")).toBe(true);
    expect(w.researchPoints).toBe(120);

    // Calling unlockTech again returns false and leaves RP and unlockedTechs untouched
    expect(unlockTech(w, "underground_belt")).toBe(false);
    expect(w.researchPoints).toBe(120);
    expect(w.unlockedTechs.filter((t) => t === "underground_belt")).toHaveLength(1);
  });

  it("uses accurate automated Phase 1 & manual-first Phase 2 tutorial wording while preserving step IDs", () => {
    const w1 = createWorld();
    startTutorial(w1);
    const step1 = getCurrentTutorialStep(w1);
    expect(step1?.id).toBe("p1_manual_mining");
    expect(step1?.titleJa).toBe("採掘ドリルの設置");
    expect(step1?.descriptionJa).not.toContain("手動採掘");

    w1.completedTutorialSteps = ["p1_manual_mining"];
    const step2 = getCurrentTutorialStep(w1);
    expect(step2?.id).toBe("p1_manual_smelting");
    expect(step2?.titleJa).toBe("溶鉱炉で製錬");
    expect(step2?.descriptionJa).not.toContain("手動製錬");

    w1.tutorialPhase = 2;
    w1.completedTutorialSteps = [];
    const p2Step1 = getCurrentTutorialStep(w1);
    expect(p2Step1?.id).toBe("p2_batch_building");
    expect(p2Step1?.titleJa).toBe("ラインの拡張");
    expect(p2Step1?.descriptionJa).toBe("採掘ドリル 4・溶鉱炉 2・分配機 1 を設置しましょう（WebMCP一括建設も利用可能）");
  });
});
