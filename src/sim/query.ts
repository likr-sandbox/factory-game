// Query layer for simulation inspection and analysis
// Pure TypeScript - ZERO imports or references to Phaser, window, document

import type {
  WorldState,
  MaterialId,
  RecipeId,
  PowerGridState,
  EndlessResearchState,
  EndgameRank,
  BeltItem,
  UndergroundMode,
  SensorEvent,
} from "./types";
import { RECIPE_CATALOG } from "./catalog";
import { HUB_ORIGIN } from "./world";
import {
  collectSensorAlerts,
  OVERLOAD_THRESHOLD,
  isSensorProtected,
} from "./reliability";
import { calculatePowerGrid } from "./power";
import { isRecipeUnlocked, getTechTreeStatus, getTutorialProgress } from "./progression";
import { getActiveQuests } from "./quests";
import { TICKS_PER_MINUTE } from "./constants";
import { calculateSpm } from "./stats";

// ============================================================================
// Query Function Results
// ============================================================================

export interface FactorySummary {
  width: number;
  height: number;
  tick: number;
  hubOrigin: { x: number; y: number };
  delivered: Partial<Record<MaterialId, number>>;
  stockpile: Partial<Record<MaterialId, number>>;
  power: PowerGridState;
  endlessResearch: EndlessResearchState;
  endgameRank: EndgameRank;
  totalIpm: number;
  electronicSpm: number;
  spm: number;
  buildingCount: number;
  activeCount: number;
  faultedCount: number;
  depletedMinerCount: number;
  unlockedTechs: string[];
  completedQuests: string[];
  researchPoints: number;
  techTree: ReturnType<typeof getTechTreeStatus>;
  tutorialProgress: ReturnType<typeof getTutorialProgress>;
  activeQuests: ReturnType<typeof getActiveQuests>;
}

export interface TileEntry {
  x: number;
  y: number;
  terrain: string;
  deposit?: { material: MaterialId; remaining: number; initialAmount?: number };
  building?: {
    id: string;
    type: string;
    direction: string;
    recipeId?: RecipeId;
    faulted: boolean;
    load: number;
    loadRatio: number;
    blockedTicks: number;
    idleTicks: number;
    inputCount: number;
    outputCount: number;
    beltItems: BeltItem[];
    inputBuffer: Partial<Record<MaterialId, number>>;
    outputBuffer: Partial<Record<MaterialId, number>>;
    sensorProtected: boolean;
    filterMaterial?: MaterialId;
    undergroundMode?: UndergroundMode;
    fuelTicksRemaining?: number;
  };
}

export interface ResourceInfo {
  material: MaterialId;
  x: number;
  y: number;
  remaining: number;
  distanceManhattan: number;
  distanceEuclidean: number;
}

export interface RecipeInfo {
  id: RecipeId;
  nameJa: string;
  building: "smelter" | "assembler";
  inputs: Partial<Record<MaterialId, number>>;
  outputs: Partial<Record<MaterialId, number>>;
  craftTicks: number;
  unlocked: boolean;
}

export interface BottleneckCandidate {
  buildingId: string;
  type: string;
  x: number;
  y: number;
  blockedTicks: number;
  idleTicks: number;
}

export interface Alert {
  type: "jam" | "high_load" | "low_deposit" | "overload" | "faulted" | "depleted";
  buildingId?: string;
  x: number;
  y: number;
  message: string;
}

export interface Metrics {
  spm: number;
  totalIpm: number;
  electronicSpm: number;
  endgameRank: EndgameRank;
  power: PowerGridState;
  deliveriesPerMinute: Partial<Record<MaterialId, number>>;
  bottlenecks: BottleneckCandidate[];
  alerts: Alert[];
  sensorEvents: SensorEvent[];
  researchPoints: number;
}

// ============================================================================
// Query Functions
// ============================================================================

const MAX_REGION_DIM = 24;

/**
 * Get factory summary statistics
 */
export function getFactorySummary(world: WorldState): FactorySummary {
  const buildings = Object.values(world.buildings);
  const activeCount = buildings.filter(b => b.type !== "hub" && !b.faulted).length;
  const faultedCount = buildings.filter(b => b.faulted).length;
  const depletedMinerCount = buildings
    .filter(b => b.type === "miner")
    .filter(b => {
      const tile = world.tiles[b.y]?.[b.x];
      return tile?.deposit?.remaining === undefined || tile.deposit.remaining <= 0;
    }).length;

  // Calculate SPM from delivery history using pure calculateSpm function
  const summary = calculateSpm(world.deliveryHistory, world.tick);

  return {
    width: world.width,
    height: world.height,
    tick: world.tick,
    hubOrigin: world.hubOrigin,
    delivered: { ...world.delivered },
    stockpile: { ...(world.stockpile ?? {}) },
    power: world.power ?? calculatePowerGrid(world),
    endlessResearch: {
      miningLevel: world.endlessResearch?.miningLevel ?? 0,
      craftingLevel: world.endlessResearch?.craftingLevel ?? 0,
    },
    endgameRank: summary.endgameRank,
    totalIpm: summary.totalIpm,
    electronicSpm: summary.electronicSpm,
    spm: summary.spm,
    buildingCount: buildings.length,
    activeCount,
    faultedCount,
    depletedMinerCount,
    unlockedTechs: [...world.unlockedTechs],
    completedQuests: [...world.completedQuests],
    researchPoints: world.researchPoints ?? 0,
    techTree: getTechTreeStatus(world),
    tutorialProgress: getTutorialProgress(world),
    activeQuests: getActiveQuests(world),
  };
}

/**
 * Inspect a rectangular region of the map
 */
export function inspectRegion(
  world: WorldState,
  params: { x: number; y: number; width: number; height: number }
): TileEntry[] {
  const { x: reqX, y: reqY, width: reqWidth, height: reqHeight } = params;

  // Calculate the requested region boundaries
  const reqEndX = reqX + reqWidth;
  const reqEndY = reqY + reqHeight;

  // Calculate intersection with valid map bounds [0, world.width) and [0, world.height)
  const startX = Math.max(0, reqX);
  const startY = Math.max(0, reqY);
  const endX = Math.min(world.width, reqEndX);
  const endY = Math.min(world.height, reqEndY);

  // If region doesn't intersect with valid map area, return empty array
  if (startX >= endX || startY >= endY) {
    return [];
  }

  // Clamp dimensions to MAX_REGION_DIM after intersection calculation
  const actualWidth = Math.min(endX - startX, MAX_REGION_DIM);
  const actualHeight = Math.min(endY - startY, MAX_REGION_DIM);
  
  const finalEndX = startX + actualWidth;
  const finalEndY = startY + actualHeight;

  const entries: TileEntry[] = [];

  for (let ty = startY; ty < finalEndY; ty++) {
    for (let tx = startX; tx < finalEndX; tx++) {
      const tile = world.tiles[ty]?.[tx];
      if (!tile) continue;

      const entry: TileEntry = {
        x: tx,
        y: ty,
        terrain: tile.terrain,
      };

      if (tile.deposit) {
        entry.deposit = {
          material: tile.deposit.material,
          remaining: tile.deposit.remaining,
          ...(tile.deposit.initialAmount !== undefined && {
            initialAmount: tile.deposit.initialAmount,
          }),
        };
      }

      if (tile.buildingId) {
        const building = world.buildings[tile.buildingId];
        if (building) {
          const inputCount = Object.values(building.inputBuffer).reduce((sum, v) => sum + (v || 0), 0);
          const outputCount = Object.values(building.outputBuffer).reduce((sum, v) => sum + (v || 0), 0);
          entry.building = {
            id: building.id,
            type: building.type,
            direction: building.direction,
            recipeId: building.recipeId,
            faulted: building.faulted,
            load: building.load,
            loadRatio: building.load / OVERLOAD_THRESHOLD,
            blockedTicks: building.blockedTicks,
            idleTicks: building.idleTicks,
            inputCount,
            outputCount,
            beltItems: building.beltItems.map((item) => ({ ...item })),
            inputBuffer: { ...building.inputBuffer },
            outputBuffer: { ...building.outputBuffer },
            sensorProtected: isSensorProtected(world, building),
            ...(building.filterMaterial && { filterMaterial: building.filterMaterial }),
            ...(building.undergroundMode !== undefined && {
              undergroundMode: building.undergroundMode,
            }),
            ...(building.fuelTicksRemaining !== undefined && {
              fuelTicksRemaining: building.fuelTicksRemaining,
            }),
          };
        }
      }

      entries.push(entry);
    }
  }

  return entries;
}

/**
 * Find resources matching criteria
 */
export function findResources(
  world: WorldState,
  params?: { material?: MaterialId; onlyAvailable?: boolean; limit?: number }
): ResourceInfo[] {
  const { material, onlyAvailable = true, limit } = params || {};
  const results: ResourceInfo[] = [];

  for (let y = 0; y < world.height; y++) {
    for (let x = 0; x < world.width; x++) {
      const tile = world.tiles[y]?.[x];
      if (!tile || !tile.deposit) continue;

      const deposit = tile.deposit;
      if (material && deposit.material !== material) continue;
      if (onlyAvailable && deposit.remaining <= 0) continue;

      const dx = x - world.hubOrigin.x;
      const dy = y - world.hubOrigin.y;
      const distanceManhattan = Math.abs(dx) + Math.abs(dy);
      const distanceEuclidean = Math.sqrt(dx * dx + dy * dy);

      results.push({
        material: deposit.material,
        x,
        y,
        remaining: deposit.remaining,
        distanceManhattan,
        distanceEuclidean,
      });
    }
  }

  // Sort by distance (closest first)
  results.sort((a, b) => a.distanceManhattan - b.distanceManhattan);

  // Apply limit
  if (limit && limit > 0) {
    return results.slice(0, limit);
  }

  return results;
}

/**
 * List recipes from catalog
 */
export function listRecipes(
  world: WorldState,
  params?: { onlyUnlocked?: boolean }
): RecipeInfo[] {
  const { onlyUnlocked = false } = params || {};
  const results: RecipeInfo[] = [];

  for (const [id, recipe] of Object.entries(RECIPE_CATALOG)) {
    const recipeId = id as RecipeId;
    
    // Check if recipe is unlocked using progression module
    const unlocked = isRecipeUnlocked(world, recipeId);

    if (onlyUnlocked && !unlocked) continue;

    results.push({
      id: recipeId,
      nameJa: recipe.nameJa,
      building: recipe.building,
      inputs: { ...recipe.inputs },
      outputs: { ...recipe.outputs },
      craftTicks: recipe.craftTicks,
      unlocked,
    });
  }

  return results;
}

/**
 * Get performance metrics
 */
export function getMetrics(
  world: WorldState,
  params?: { windowTicks?: number }
): Metrics {
  const { windowTicks = TICKS_PER_MINUTE } = params || {};

  // Calculate SPM using pure calculateSpm function with proper normalization
  const summary = calculateSpm(world.deliveryHistory, world.tick, windowTicks);
  const deliveriesByMaterial = summary.perMaterial;

  // Find bottleneck candidates
  const bottlenecks: BottleneckCandidate[] = [];
  for (const building of Object.values(world.buildings)) {
    if (building.blockedTicks >= 30 || building.idleTicks >= 60) {
      bottlenecks.push({
        buildingId: building.id,
        type: building.type,
        x: building.x,
        y: building.y,
        blockedTicks: building.blockedTicks,
        idleTicks: building.idleTicks,
      });
    }
  }

  // Generate alerts
  const alerts: Alert[] = [];

  // Collect sensor alerts from reliability module
  const sensorAlerts = collectSensorAlerts(world);
  for (const sensorAlert of sensorAlerts) {
    const targetBuilding = world.buildings[sensorAlert.buildingId];
    alerts.push({
      type: sensorAlert.alertType,
      buildingId: sensorAlert.buildingId,
      x: targetBuilding?.x ?? 0,
      y: targetBuilding?.y ?? 0,
      message: sensorAlert.message,
    });
  }

  // Also add faulted and depleted alerts from non-sensor buildings
  // Faulted buildings
  for (const building of Object.values(world.buildings)) {
    if (building.faulted && !sensorAlerts.some(sa => sa.buildingId === building.id && sa.alertType === "overload")) {
      alerts.push({
        type: "faulted",
        buildingId: building.id,
        x: building.x,
        y: building.y,
        message: `Building ${building.id} (${building.type}) is faulted`,
      });
    }
  }

  // Depleted miners
  for (const building of Object.values(world.buildings)) {
    if (building.type === "miner") {
      const tile = world.tiles[building.y]?.[building.x];
      if (tile?.deposit && tile.deposit.remaining <= 0) {
        if (!sensorAlerts.some(sa => sa.buildingId === building.id && sa.alertType === "depleted")) {
          alerts.push({
            type: "depleted",
            buildingId: building.id,
            x: building.x,
            y: building.y,
            message: `Miner ${building.id} has depleted its resource`,
          });
        }
      }
    }
  }

  return {
    spm: summary.spm,
    totalIpm: summary.totalIpm,
    electronicSpm: summary.electronicSpm,
    endgameRank: summary.endgameRank,
    power: world.power ?? calculatePowerGrid(world),
    deliveriesPerMinute: deliveriesByMaterial,
    bottlenecks,
    alerts,
    sensorEvents: [...(world.sensorEvents ?? [])],
    researchPoints: world.researchPoints ?? 0,
  };
}
