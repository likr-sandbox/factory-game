// Progression: Tech Tree, research points, endless research, Tutorial Phases 1-4
import type {
  WorldState,
  MaterialId,
  BuildingType,
  RecipeId,
  TechId,
  EndlessTechId,
  AnyTechId,
  EndlessResearchState,
} from "./types";
import { TECH_CATALOG, RECIPE_CATALOG, BUILDING_CATALOG, ENDLESS_RESEARCH_BASE_COST } from "./catalog";
import { getFootprintTiles } from "./variants";

export type { TechId, EndlessTechId, AnyTechId };

export const RESEARCH_POINTS: Partial<Record<MaterialId, number>> = {
  iron_plate: 1,
  copper_plate: 1,
  copper_wire: 1,
  iron_gear: 4,
  steel_plate: 10,
  silicon_wafer: 8,
  circuit_board: 20,
  microchip: 70,
  automation_module: 320,
  slag: 0,
};

export function awardResearchPoints(world: WorldState, material: MaterialId, amount: number): number {
  const pts = (RESEARCH_POINTS[material] ?? 0) * amount;
  if (pts > 0) world.researchPoints = (world.researchPoints ?? 0) + pts;
  return pts;
}

export function calculateTotalResearchPoints(history: Array<{ material: MaterialId; amount: number }>): number {
  return history.reduce((s, d) => s + ((RESEARCH_POINTS[d.material] ?? 0) * d.amount), 0);
}

export function isEndlessTechId(id: string): id is EndlessTechId {
  return id === "endless_mining" || id === "endless_crafting";
}

export function getEndlessResearchLevel(world: WorldState, techId: EndlessTechId): number {
  return techId === "endless_mining"
    ? (world.endlessResearch?.miningLevel ?? 0)
    : (world.endlessResearch?.craftingLevel ?? 0);
}

export function getEndlessResearchCost(world: WorldState, techId: EndlessTechId): number {
  const level = getEndlessResearchLevel(world, techId);
  return ENDLESS_RESEARCH_BASE_COST * (level + 1);
}

export function getMissingDeliveries(
  world: WorldState,
  techId: TechId
): Array<{ material: MaterialId; required: number; delivered: number }> {
  const tech = Object.prototype.hasOwnProperty.call(TECH_CATALOG, techId) ? TECH_CATALOG[techId] : undefined;
  if (!tech) throw new Error(`Unknown tech ID: ${techId}`);
  if (!tech.requiredDeliveries) return [];

  const missing: Array<{ material: MaterialId; required: number; delivered: number }> = [];
  for (const [mat, req] of Object.entries(tech.requiredDeliveries)) {
    const required = req ?? 0;
    const delivered = world.delivered?.[mat as MaterialId] ?? 0;
    if (delivered < required) {
      missing.push({ material: mat as MaterialId, required, delivered });
    }
  }
  return missing;
}

export function getMissingPrerequisites(world: WorldState, techId: AnyTechId): TechId[] {
  const unlocked = new Set(world.unlockedTechs || []);
  if (isEndlessTechId(techId)) {
    return unlocked.has("automation") ? [] : ["automation"];
  }

  const tech = Object.prototype.hasOwnProperty.call(TECH_CATALOG, techId) ? TECH_CATALOG[techId] : undefined;
  if (!tech) throw new Error(`Unknown tech ID: ${techId}`);
  const prereqs = tech.prerequisites || [];
  const missing: TechId[] = [];
  for (const prereq of prereqs) {
    if (!unlocked.has(prereq)) {
      missing.push(prereq);
    }
  }
  return missing;
}

function getTechUnlocks(techId: TechId): string[] {
  const cat = Object.prototype.hasOwnProperty.call(TECH_CATALOG, techId) ? TECH_CATALOG[techId] : undefined;
  if (!cat) throw new Error(`Unknown tech ID: ${techId}`);
  return cat.unlocks;
}

export function unlockTech(world: WorldState, techId: AnyTechId): boolean {
  if (isEndlessTechId(techId)) {
    const missingPrereqs = getMissingPrerequisites(world, techId);
    if (missingPrereqs.length > 0) return false;

    const cost = getEndlessResearchCost(world, techId);
    const pts = world.researchPoints ?? 0;
    if (pts < cost) return false;

    world.researchPoints = pts - cost;
    world.endlessResearch ??= { miningLevel: 0, craftingLevel: 0 };
    if (techId === "endless_mining") {
      world.endlessResearch.miningLevel += 1;
    } else {
      world.endlessResearch.craftingLevel += 1;
    }
    return true;
  }

  const tech = Object.prototype.hasOwnProperty.call(TECH_CATALOG, techId) ? TECH_CATALOG[techId] : undefined;
  if (!tech) throw new Error(`Unknown tech ID: ${techId}`);

  // Prevent double-charging when already unlocked
  if ((world.unlockedTechs || []).includes(techId)) return false;

  // Check prerequisites
  const missingPrereqs = getMissingPrerequisites(world, techId);
  if (missingPrereqs.length > 0) return false;

  // Check delivery gates
  if (getMissingDeliveries(world, techId).length > 0) return false;

  // Check research points
  const cost = tech.cost;
  const pts = world.researchPoints ?? 0;
  if (pts < cost) return false;

  world.researchPoints = pts - cost;
  world.unlockedTechs = world.unlockedTechs || [];
  world.unlockedTechs.push(techId);
  return true;
}

export function getMiningSpeedMultiplier(world: WorldState): number {
  return 1 + 0.1 * (world.endlessResearch?.miningLevel ?? 0);
}

export function getCraftingSpeedMultiplier(world: WorldState): number {
  return 1 + 0.1 * (world.endlessResearch?.craftingLevel ?? 0);
}

export function isBuildingUnlocked(world: WorldState, bt: BuildingType): boolean {
  const b = Object.prototype.hasOwnProperty.call(BUILDING_CATALOG, bt) ? BUILDING_CATALOG[bt] : undefined;
  if (!b) throw new Error(`Unknown building type: ${bt}`);
  if (b.unlockedByDefault) return true;
  return (world.unlockedTechs || []).some(t => getTechUnlocks(t as TechId).includes(bt));
}

export function isRecipeUnlocked(world: WorldState, rid: RecipeId): boolean {
  const r = Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, rid) ? RECIPE_CATALOG[rid] : undefined;
  if (!r) throw new Error(`Unknown recipe ID: ${rid}`);
  // Fail-fast: never report a recipe unlocked if its building is locked
  if (!isBuildingUnlocked(world, r.building)) return false;
  if (r.unlockedByDefault) return true;
  return (world.unlockedTechs || []).some(t => getTechUnlocks(t as TechId).includes(rid));
}

export interface TechTreeStatus {
  undergroundBelt: boolean; filterSplitter: boolean;
  highEfficiencyRecipes: { ironPlateHigh: boolean; copperPlateHigh: boolean };
  sensor: boolean; recycler: boolean;
  advancedSmelting: { steelPlate: boolean; siliconWafer: boolean };
  electronics: { assembler: boolean; circuitBoard: boolean; microchip: boolean };
  automation: { automationModule: boolean };
  heavyIndustry: boolean;
  precisionEngineering: boolean;
  expressLogistics: boolean;
  wideTelemetry: boolean;
  endlessResearch: EndlessResearchState;
}

export function getTechTreeStatus(world: WorldState): TechTreeStatus {
  const unlocked = new Set(world.unlockedTechs || []);
  return {
    undergroundBelt: isBuildingUnlocked(world, "underground_belt"),
    filterSplitter: isBuildingUnlocked(world, "filter_splitter"),
    highEfficiencyRecipes: { ironPlateHigh: isRecipeUnlocked(world, "iron_plate_high"), copperPlateHigh: isRecipeUnlocked(world, "copper_plate_high") },
    sensor: isBuildingUnlocked(world, "sensor"),
    recycler: isBuildingUnlocked(world, "recycler"),
    advancedSmelting: { steelPlate: isRecipeUnlocked(world, "steel_plate"), siliconWafer: isRecipeUnlocked(world, "silicon_wafer") },
    electronics: { assembler: isBuildingUnlocked(world, "assembler"), circuitBoard: isRecipeUnlocked(world, "circuit_board"), microchip: isRecipeUnlocked(world, "microchip") },
    automation: { automationModule: isRecipeUnlocked(world, "automation_module") },
    heavyIndustry: unlocked.has("heavy_industry"),
    precisionEngineering: unlocked.has("precision_engineering"),
    expressLogistics: unlocked.has("express_logistics"),
    wideTelemetry: unlocked.has("wide_telemetry"),
    endlessResearch: {
      miningLevel: world.endlessResearch?.miningLevel ?? 0,
      craftingLevel: world.endlessResearch?.craftingLevel ?? 0,
    },
  };
}

export type HubEvolutionStage = 0 | 1 | 2 | 3 | 4;

export function getHubEvolutionStage(world: WorldState): HubEvolutionStage {
  const count =
    (world.unlockedTechs?.length ?? 0) +
    (world.agentPolicy?.unlockedToolNodes?.length ?? 0);
  if (count >= 15) return 4;
  if (count >= 10) return 3;
  if (count >= 6) return 2;
  if (count >= 3) return 1;
  return 0;
}

// Tutorial Phase types and steps
export type TutorialPhase = 0 | 1 | 2 | 3 | 4;
export interface TutorialStep { id: string; titleJa: string; descriptionJa: string; phase: TutorialPhase; rewardPoints: number; check: (w: WorldState) => boolean; }

const hasType = (buildings: Record<string, { type: string }>, t: string) => Object.values(buildings).some(b => b.type === t);
const countType = (buildings: Record<string, { type: string }>, t: string) => Object.values(buildings).filter(b => b.type === t).length;
const SENSOR_MONITORED_TYPES: ReadonlySet<BuildingType> = new Set([
  "miner",
  "smelter",
  "assembler",
  "recycler",
  "coal_generator",
]);

// Phase 1: Building placement/smelting/delivery (50 RP total)
const P1: TutorialStep[] = [
  { id: "p1_manual_mining", titleJa: "採掘ドリルの設置", descriptionJa: "鉄鉱石の上に採掘ドリルを設置して、鉱石を自動採掘させましょう", phase: 1, rewardPoints: 10, check: w => hasType(w.buildings, "miner") },
  { id: "p1_manual_smelting", titleJa: "溶鉱炉で製錬", descriptionJa: "溶鉱炉とベルトを設置して鉄鉱石から鉄板を製錬し、ハブへ届けましょう", phase: 1, rewardPoints: 10, check: w => hasType(w.buildings, "smelter") },
  { id: "p1_first_delivery", titleJa: "最初の納品", descriptionJa: "鉄板を 10 個ハブに納品しましょう", phase: 1, rewardPoints: 15, check: w => (w.delivered?.iron_plate ?? 0) >= 10 },
  { id: "p1_copper_delivery", titleJa: "銅の納品", descriptionJa: "銅板を 10 個ハブに納品しましょう", phase: 1, rewardPoints: 15, check: w => (w.delivered?.copper_plate ?? 0) >= 10 },
];

// Phase 2: Dual-route line building, parallelization, logistics/power (90 RP total)
const P2: TutorialStep[] = [
  { id: "p2_batch_building", titleJa: "ラインの拡張", descriptionJa: "採掘ドリル 4・溶鉱炉 2・分配機 1 を設置しましょう（WebMCP一括建設も利用可能）", phase: 2, rewardPoints: 30,
    check: w => (w.webmcpActionCount ?? 0) >= 1 || (countType(w.buildings, "miner") >= 4 && countType(w.buildings, "smelter") >= 2 && countType(w.buildings, "splitter") >= 1) },
  { id: "p2_parallelization", titleJa: "並列化", descriptionJa: "鉄板 50 個と銅板 50 個を納品しましょう", phase: 2, rewardPoints: 30, check: w => (w.delivered?.iron_plate ?? 0) >= 50 && (w.delivered?.copper_plate ?? 0) >= 50 },
  { id: "p2_underground_belt", titleJa: "交差ブリッジ・発電", descriptionJa: "交差ブリッジまたは石炭火力発電所を設置しましょう", phase: 2, rewardPoints: 30, check: w => hasType(w.buildings, "underground_belt") || hasType(w.buildings, "coal_generator") },
];

// Phase 3: Electronics and logistics verification (200 RP total)
const P3: TutorialStep[] = [
  { id: "p3_electronics_unlock", titleJa: "電子工業アンロック", descriptionJa: "高度精錬技術と電子工業を研究しましょう", phase: 3, rewardPoints: 70, check: w => w.unlockedTechs.includes("advanced_smelting") && w.unlockedTechs.includes("electronics") },
  { id: "p3_circuit_board_line", titleJa: "選別・交差物流", descriptionJa: "交差ブリッジを通過させるかフィルター分配機に選別物質を設定しましょう", phase: 3, rewardPoints: 60,
    check: w => (w.undergroundMovedTotal ?? 0) > 0 || Object.values(w.buildings).some(b => b.type === "filter_splitter" && b.filterMaterial !== undefined) },
  { id: "p3_delivery_target", titleJa: "電子部品納品", descriptionJa: "銅線 20 個と電子基板 5 個を納品しましょう", phase: 3, rewardPoints: 70, check: w => (w.delivered?.copper_wire ?? 0) >= 20 && (w.delivered?.circuit_board ?? 0) >= 5 },
];

// Phase 4: Advanced tech, slag recycling, sensor protection, final delivery (300 RP total)
const P4: TutorialStep[] = [
  { id: "p4_advanced_technology", titleJa: "自動化研究", descriptionJa: "自動化研究をアンロックしましょう", phase: 4, rewardPoints: 75, check: w => w.unlockedTechs.includes("automation") },
  { id: "p4_slag_handling", titleJa: "スラグ処理", descriptionJa: "不純物処理炉でスラグを 10 個処理しましょう", phase: 4, rewardPoints: 75, check: w => (w.recycledSlagTotal ?? 0) >= 10 },
  { id: "p4_sensor_deploy", titleJa: "センサー設置", descriptionJa: "稼働施設の周囲 3×3 に正常なセンサーを配置しましょう", phase: 4, rewardPoints: 75,
    check: w => {
      const buildings = Object.values(w.buildings);
      const sensors = buildings.filter(b => b.type === "sensor" && !b.faulted);
      return sensors.some(s =>
        buildings.some(b => {
          if (b.id === s.id || b.faulted || !SENSOR_MONITORED_TYPES.has(b.type)) return false;
          const tiles = getFootprintTiles(b.x, b.y, b.type, b.variantId);
          return tiles.some(t => Math.max(Math.abs(t.x - s.x), Math.abs(t.y - s.y)) <= 1);
        })
      );
    } },
  { id: "p4_master_delivery", titleJa: "完全自動化納品", descriptionJa: "マイクロチップ 10 個と自動化モジュール 5 個を納品しましょう", phase: 4, rewardPoints: 75, check: w => (w.delivered?.microchip ?? 0) >= 10 && (w.delivered?.automation_module ?? 0) >= 5 },
];

const ALL_STEPS: TutorialStep[] = [...P1, ...P2, ...P3, ...P4];

export function getTutorialStepsForPhase(phase: TutorialPhase): TutorialStep[] {
  return ALL_STEPS.filter(s => s.phase === phase);
}

export function getCurrentTutorialStep(world: WorldState): TutorialStep | null {
  const phase = (world.tutorialPhase ?? 0) as TutorialPhase;
  if (phase === 0 || phase > 4) return null;
  const done = new Set(world.completedTutorialSteps || []);
  for (const step of getTutorialStepsForPhase(phase)) {
    if (!done.has(step.id)) return step;
  }
  return null;
}

export function completeTutorialStep(world: WorldState, stepId: string): boolean {
  const step = ALL_STEPS.find(s => s.id === stepId);
  if (!step) throw new Error(`Unknown tutorial step ID: ${stepId}`);
  if (!step.check(world)) return false;
  world.completedTutorialSteps = world.completedTutorialSteps || [];
  // Award bonus RP only on first completion (not if already completed)
  if (!world.completedTutorialSteps.includes(stepId)) {
    world.completedTutorialSteps.push(stepId);
    world.researchPoints = (world.researchPoints ?? 0) + step.rewardPoints;
    const phase = (world.tutorialPhase ?? 1) as TutorialPhase;
    const phaseSteps = getTutorialStepsForPhase(phase);
    if (phaseSteps.every(s => world.completedTutorialSteps?.includes(s.id)) && phase < 4) {
      world.tutorialPhase = (phase + 1) as TutorialPhase;
    }
    return true;
  }
  // Already completed - no double award
  return true;
}

export function startTutorial(world: WorldState): void {
  world.tutorialPhase = 1;
  world.completedTutorialSteps = [];
}

export interface TutorialProgress {
  phase: TutorialPhase; currentStep: TutorialStep | null;
  completedSteps: number; totalStepsInPhase: number; isComplete: boolean;
}

export function getTutorialProgress(world: WorldState): TutorialProgress {
  const phase = (world.tutorialPhase ?? 0) as TutorialPhase;
  const phaseSteps = getTutorialStepsForPhase(phase);
  const completed = phaseSteps.filter(s => world.completedTutorialSteps?.includes(s.id)).length;
  return { phase, currentStep: getCurrentTutorialStep(world), completedSteps: completed, totalStepsInPhase: phaseSteps.length, isComplete: phase === 4 && completed === phaseSteps.length };
}
