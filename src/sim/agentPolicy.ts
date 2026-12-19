// Agent capability policy tree, AP regeneration/throttle, and policy payload gating
// Pure TypeScript - ZERO external UI or runtime environment dependencies

import type {
  ActionResult,
  ActionResultFailure,
  AgentPolicyState,
  BuildingState,
  MaterialId,
  ToolBranchId,
  ToolNodeId,
  WorldState,
} from "./types";
import type { FactorySummary, Metrics, RecipeInfo, TileEntry } from "./query";
import { TICKS_PER_MINUTE } from "./constants";
import { SENSOR_MIN_POWER_RATIO } from "./power";
import { computeAggregateUtilization } from "./utilization";
import { getFootprintTiles, isMinerDepleted } from "./variants";
import { getEffectiveSensorRange } from "./upgrades";

export type { ToolBranchId, ToolNodeId, AgentPolicyState };

export const BASELINE_MAX_AP = 12;
export const BASELINE_AP_REGEN_PER_MINUTE = 20;
export const ZERO_AP_OPS_PER_TICK_CAP = 10;

const AP_EPSILON = 1e-9;

export const BASELINE_TOOLS: readonly string[] = [
  "get_factory_summary",
  "inspect_region",
  "list_recipes",
  "place_building",
  "remove_area",
  "set_recipe",
  "unlock_tech",
] as const;

export const ALL_POLICY_TOOL_NAMES: readonly string[] = [
  "get_factory_summary",
  "inspect_region",
  "find_resources",
  "list_recipes",
  "get_metrics",
  "place_building",
  "place_belt_line",
  "remove_area",
  "set_recipe",
  "rotate_building",
  "repair_all",
  "batch_actions",
  "unlock_tech",
] as const;

export interface ToolNodeDef {
  id: ToolNodeId;
  branch: ToolBranchId;
  nameJa: string;
  descriptionJa: string;
  rpCost: number;
  stockpileCost: Partial<Record<MaterialId, number>>;
  prerequisites: ToolNodeId[];
  apMax?: number;
  apRegenPerMinute?: number;
}

export const TOOL_NODE_ORDER: readonly ToolNodeId[] = [
  "tool_survey",
  "tool_telemetry",
  "tool_wide_scan",
  "tool_belt_line",
  "tool_batch_small",
  "tool_batch_atomic",
  "tool_ops_control",
  "tool_auto_repair",
] as const;

export const TOOL_NODE_CATALOG: Record<ToolNodeId, ToolNodeDef> = {
  // Branch 1: Recon & Telemetry (偵察・計測)
  tool_survey: {
    id: "tool_survey",
    branch: "recon",
    nameJa: "広域資源偵察",
    descriptionJa:
      "資源探索（最大12件）を解放。エリア調査を11×11へ拡張し、鉱脈残量を確認可能",
    rpCost: 60,
    stockpileCost: { iron_plate: 20, copper_plate: 10 },
    prerequisites: [],
  },
  tool_telemetry: {
    id: "tool_telemetry",
    branch: "recon",
    nameJa: "稼働テレメトリ",
    descriptionJa:
      "稼働計測（ハブ周囲・センサー圏）を解放。入出力在庫・熱負荷・稼働率・毎分生産レートを確認可能",
    rpCost: 120,
    stockpileCost: { iron_gear: 12, copper_wire: 18 },
    prerequisites: ["tool_survey"],
  },
  tool_wide_scan: {
    id: "tool_wide_scan",
    branch: "recon",
    nameJa: "全域スキャン",
    descriptionJa:
      "資源探索を鉱脈群ごとに無制限化（1 AP）。エリア調査（24×24）と全域の稼働計測をAP消費なしで実行",
    rpCost: 220,
    stockpileCost: { steel_plate: 12, circuit_board: 8 },
    prerequisites: ["tool_telemetry"],
  },

  // Branch 2: Construction & Deployment (施工・展開)
  tool_belt_line: {
    id: "tool_belt_line",
    branch: "construction",
    nameJa: "ライン施工・置換",
    descriptionJa:
      "ベルト一括敷設（最大12マス）と既存施設の上書き置換を解放。建設一律1 AP・撤去3×3・AP上限20（35/分）",
    rpCost: 70,
    stockpileCost: { iron_plate: 24, iron_gear: 8 },
    prerequisites: [],
    apMax: 20,
    apRegenPerMinute: 35,
  },
  tool_batch_small: {
    id: "tool_batch_small",
    branch: "construction",
    nameJa: "小規模一括施工",
    descriptionJa:
      "複数操作の一括実行（最大8件）を解放。ベルト敷設24マス（2 AP）・撤去8×8・AP上限36（60/分）",
    rpCost: 150,
    stockpileCost: { iron_plate: 35, iron_gear: 16, copper_wire: 16 },
    prerequisites: ["tool_belt_line"],
    apMax: 36,
    apRegenPerMinute: 60,
  },
  tool_batch_atomic: {
    id: "tool_batch_atomic",
    branch: "construction",
    nameJa: "完全一括施工",
    descriptionJa:
      "最大32件の一括実行（失敗時自動取消・AP 20%割引）を解放。ベルト敷設無制限（1 AP）・撤去16×16・AP上限64（100/分）",
    rpCost: 300,
    stockpileCost: { steel_plate: 20, circuit_board: 12 },
    prerequisites: ["tool_batch_small"],
    apMax: 64,
    apRegenPerMinute: 100,
  },

  // Branch 3: Operations & Maintenance (精密運用)
  tool_ops_control: {
    id: "tool_ops_control",
    branch: "operations",
    nameJa: "精密施設制御",
    descriptionJa:
      "施設の回転・個別修理と詳細設定（フィルター選別・交差ブリッジ入出力・大型炉の出力分配）を解放",
    rpCost: 55,
    stockpileCost: { iron_plate: 16, copper_wire: 12 },
    prerequisites: [],
  },
  tool_auto_repair: {
    id: "tool_auto_repair",
    branch: "operations",
    nameJa: "自動保全・一括修理",
    descriptionJa:
      "故障施設の一括修理（2 AP・センサー圏最大4棟／広域レーダー運用時は全域）を解放。回転・設定変更の軽量操作をAP消費なしで実行",
    rpCost: 160,
    stockpileCost: { iron_gear: 16, copper_wire: 20, steel_plate: 8 },
    prerequisites: ["tool_ops_control"],
  },
};

export interface AgentCapabilities {
  unlockedToolNodes: ToolNodeId[];
  exposedTools: string[];
  ap: {
    current: number;
    exact: number;
    max: number;
    regenPerMinute: number;
    nextApInTicks: number;
    zeroApOpsRemainingThisTick: number;
  };
  limits: {
    inspectMaxDim: number;
    inspectRevealsDeposits: boolean;
    inspectRevealsTelemetry: boolean;
    findResourcesLimit: number | null;
    findResourcesGroupByCluster: boolean;
    metricsScope: "none" | "sensor" | "global";
    metricsCustomWindow: boolean;
    recipesOnlyUnlockedForced: boolean;
    placeBuildingReplace: boolean;
    placeBuildingOptions: boolean;
    placeBeltLineMaxLength: number | null;
    removeAreaMaxSize: number;
    batchMaxItems: number;
    batchAtomicAllowed: boolean;
    batchApDiscount: number;
    repairAllMaxBuildings: number | null;
  };
  telemetryScope: "none" | "sensor" | "global";
}

export type TelemetryScopedSummary = Omit<
  FactorySummary,
  "activeCount" | "faultedCount" | "depletedMinerCount"
> & {
  activeCount?: number;
  faultedCount?: number;
  depletedMinerCount?: number;
  telemetryScope: "none" | "sensor" | "global";
  agentCapabilities: AgentCapabilities;
};

const TOOL_REQUIRED_NODE: Partial<Record<string, ToolNodeId>> = {
  find_resources: "tool_survey",
  get_metrics: "tool_telemetry",
  place_belt_line: "tool_belt_line",
  batch_actions: "tool_batch_small",
  rotate_building: "tool_ops_control",
  repair_all: "tool_auto_repair",
};

function snapAp(value: number, maxAp: number): number {
  const clamped = Math.max(0, Math.min(maxAp, value));
  const rounded = Math.round(clamped);
  if (Math.abs(clamped - rounded) < AP_EPSILON) {
    return rounded;
  }
  return clamped;
}

export function createDefaultAgentPolicy(tick = 0): AgentPolicyState {
  return {
    unlockedToolNodes: [],
    ap: BASELINE_MAX_AP,
    maxAp: BASELINE_MAX_AP,
    apRegenPerMinute: BASELINE_AP_REGEN_PER_MINUTE,
    lastApTick: tick,
    zeroApOpsThisTick: 0,
    zeroApOpsTick: tick,
  };
}

export function ensureAgentPolicy(world: WorldState): AgentPolicyState {
  if (!world.agentPolicy) {
    world.agentPolicy = createDefaultAgentPolicy(world.tick);
  }
  return world.agentPolicy;
}

export function computeApLimitsForNodes(
  unlockedNodes: readonly ToolNodeId[]
): { maxAp: number; apRegenPerMinute: number } {
  const set = new Set(unlockedNodes);
  if (set.has("tool_batch_atomic")) {
    return { maxAp: 64, apRegenPerMinute: 100 };
  }
  if (set.has("tool_batch_small")) {
    return { maxAp: 36, apRegenPerMinute: 60 };
  }
  if (set.has("tool_belt_line")) {
    return { maxAp: 20, apRegenPerMinute: 35 };
  }
  return {
    maxAp: BASELINE_MAX_AP,
    apRegenPerMinute: BASELINE_AP_REGEN_PER_MINUTE,
  };
}

function projectApAtCurrentTick(world: WorldState): {
  unlockedToolNodes: ToolNodeId[];
  ap: number;
  maxAp: number;
  apRegenPerMinute: number;
  zeroApOpsThisTick: number;
} {
  const policy = world.agentPolicy ?? createDefaultAgentPolicy(world.tick);
  const limits = computeApLimitsForNodes(policy.unlockedToolNodes);
  const maxAp = Math.max(policy.maxAp, limits.maxAp);
  const regen = Math.max(policy.apRegenPerMinute, limits.apRegenPerMinute);
  const elapsed = Math.max(0, world.tick - policy.lastApTick);
  const rawAp = policy.ap + (elapsed * regen) / TICKS_PER_MINUTE;
  const ap = snapAp(rawAp, maxAp);
  const zeroApOpsThisTick =
    policy.zeroApOpsTick === world.tick ? (policy.zeroApOpsThisTick ?? 0) : 0;

  return {
    unlockedToolNodes: policy.unlockedToolNodes,
    ap,
    maxAp,
    apRegenPerMinute: regen,
    zeroApOpsThisTick,
  };
}

export function syncAgentAp(world: WorldState): AgentPolicyState {
  const policy = ensureAgentPolicy(world);
  const limits = computeApLimitsForNodes(policy.unlockedToolNodes);
  if (limits.maxAp > policy.maxAp) {
    policy.maxAp = limits.maxAp;
  }
  if (limits.apRegenPerMinute > policy.apRegenPerMinute) {
    policy.apRegenPerMinute = limits.apRegenPerMinute;
  }

  if (world.tick > policy.lastApTick) {
    const elapsed = world.tick - policy.lastApTick;
    const gained = (elapsed * policy.apRegenPerMinute) / TICKS_PER_MINUTE;
    policy.ap = snapAp(policy.ap + gained, policy.maxAp);
    policy.lastApTick = world.tick;
  } else {
    policy.ap = snapAp(policy.ap, policy.maxAp);
  }

  if (policy.zeroApOpsTick !== world.tick) {
    policy.zeroApOpsTick = world.tick;
    policy.zeroApOpsThisTick = 0;
  }

  return policy;
}

export function hasToolNode(world: WorldState, nodeId: ToolNodeId): boolean {
  return (world.agentPolicy?.unlockedToolNodes ?? []).includes(nodeId);
}

export function getRequiredNodeForTool(toolName: string): ToolNodeId | undefined {
  return TOOL_REQUIRED_NODE[toolName];
}

export function isToolUnlocked(world: WorldState, toolName: string): boolean {
  if ((BASELINE_TOOLS as readonly string[]).includes(toolName)) {
    return true;
  }
  const reqNode = TOOL_REQUIRED_NODE[toolName];
  if (!reqNode) {
    return false;
  }
  return hasToolNode(world, reqNode);
}

export function getExposedTools(world: WorldState): string[] {
  return ALL_POLICY_TOOL_NAMES.filter((name) => isToolUnlocked(world, name));
}

export function getApAvailable(world: WorldState): number {
  const proj = projectApAtCurrentTick(world);
  return Math.min(proj.maxAp, Math.floor(proj.ap + AP_EPSILON));
}

export function getNextApInTicks(world: WorldState): number {
  const proj = projectApAtCurrentTick(world);
  const available = Math.min(proj.maxAp, Math.floor(proj.ap + AP_EPSILON));
  if (available >= proj.maxAp) {
    return 0;
  }
  const needed = available + 1 - proj.ap;
  if (needed <= AP_EPSILON) {
    return 0;
  }
  return Math.ceil((needed * TICKS_PER_MINUTE) / proj.apRegenPerMinute - AP_EPSILON);
}

export function getZeroApOpsRemainingThisTick(world: WorldState): number {
  if (!hasToolNode(world, "tool_auto_repair")) {
    return 0;
  }
  const proj = projectApAtCurrentTick(world);
  return Math.max(0, ZERO_AP_OPS_PER_TICK_CAP - proj.zeroApOpsThisTick);
}

export function recordZeroApOp(world: WorldState): void {
  const policy = syncAgentAp(world);
  policy.zeroApOpsTick = world.tick;
  policy.zeroApOpsThisTick = (policy.zeroApOpsThisTick ?? 0) + 1;
}

export function manualUnlockToolNode(world: WorldState, nodeId: ToolNodeId): ActionResult {
  if (
    typeof nodeId !== "string" ||
    !Object.prototype.hasOwnProperty.call(TOOL_NODE_CATALOG, nodeId)
  ) {
    return {
      success: false,
      error: {
        code: "INVALID_TECH",
        message: `Unknown tool node ID: ${String(nodeId)}`,
        details: { nodeId },
      },
    };
  }

  const policy = syncAgentAp(world);
  const def = TOOL_NODE_CATALOG[nodeId];

  if (policy.unlockedToolNodes.includes(nodeId)) {
    return {
      success: false,
      error: {
        code: "ALREADY_UNLOCKED",
        message: `Tool node ${nodeId} is already unlocked`,
        details: { nodeId },
      },
    };
  }

  const unlockedSet = new Set(policy.unlockedToolNodes);
  const missingPrerequisites = def.prerequisites.filter((p) => !unlockedSet.has(p));
  if (missingPrerequisites.length > 0) {
    return {
      success: false,
      error: {
        code: "PREREQUISITE_NOT_MET",
        message: `Tool node ${nodeId} requires prerequisites: ${missingPrerequisites.join(", ")}`,
        details: { nodeId, missingPrerequisites },
      },
    };
  }

  const availableRp = world.researchPoints ?? 0;
  if (availableRp < def.rpCost) {
    return {
      success: false,
      error: {
        code: "INSUFFICIENT_POINTS",
        message: `Insufficient research points for ${nodeId}: requires ${def.rpCost}, available ${availableRp}`,
        details: { nodeId, required: def.rpCost, available: availableRp },
      },
    };
  }

  world.stockpile ??= {};
  const missingMaterials: Partial<Record<MaterialId, { required: number; available: number }>> = {};
  let hasAllMaterials = true;
  for (const [mat, req] of Object.entries(def.stockpileCost)) {
    if (req === undefined || req <= 0) continue;
    const matId = mat as MaterialId;
    const avail = world.stockpile[matId] ?? 0;
    if (avail < req) {
      missingMaterials[matId] = { required: req, available: avail };
      hasAllMaterials = false;
    }
  }
  if (!hasAllMaterials) {
    return {
      success: false,
      error: {
        code: "INSUFFICIENT_RESOURCES",
        message: `Insufficient stockpile materials for ${nodeId}`,
        details: { nodeId, missingMaterials },
      },
    };
  }

  // Atomic deduction
  world.researchPoints = availableRp - def.rpCost;
  for (const [mat, req] of Object.entries(def.stockpileCost)) {
    if (req === undefined || req <= 0) continue;
    const matId = mat as MaterialId;
    world.stockpile[matId] = (world.stockpile[matId] ?? 0) - req;
  }

  policy.unlockedToolNodes.push(nodeId);
  const newLimits = computeApLimitsForNodes(policy.unlockedToolNodes);
  policy.maxAp = newLimits.maxAp;
  policy.apRegenPerMinute = newLimits.apRegenPerMinute;
  policy.ap = snapAp(policy.ap, policy.maxAp);

  return {
    success: true,
    worldTick: world.tick,
    changes: {
      unlockedToolNode: nodeId,
      rpSpent: def.rpCost,
      stockpileSpent: { ...def.stockpileCost },
      maxAp: policy.maxAp,
      apRegenPerMinute: policy.apRegenPerMinute,
    },
  };
}

export function getAgentCapabilities(world: WorldState): AgentCapabilities {
  const proj = projectApAtCurrentTick(world);
  const unlockedSet = new Set(proj.unlockedToolNodes);
  const hasSurvey = unlockedSet.has("tool_survey");
  const hasTelemetry = unlockedSet.has("tool_telemetry");
  const hasWideScan = unlockedSet.has("tool_wide_scan");
  const hasBeltLine = unlockedSet.has("tool_belt_line");
  const hasBatchSmall = unlockedSet.has("tool_batch_small");
  const hasBatchAtomic = unlockedSet.has("tool_batch_atomic");
  const hasOpsControl = unlockedSet.has("tool_ops_control");
  const hasAutoRepair = unlockedSet.has("tool_auto_repair");
  const hasWideRadar = hasPoweredWideRadar(world);

  const currentAp = Math.min(proj.maxAp, Math.floor(proj.ap + AP_EPSILON));
  const nextApInTicks = getNextApInTicks(world);
  const telemetryScope: "none" | "sensor" | "global" = hasWideScan
    ? "global"
    : hasTelemetry
      ? "sensor"
      : "none";

  return {
    unlockedToolNodes: [...proj.unlockedToolNodes],
    exposedTools: getExposedTools(world),
    ap: {
      current: currentAp,
      exact: Math.round(proj.ap * 100) / 100,
      max: proj.maxAp,
      regenPerMinute: proj.apRegenPerMinute,
      nextApInTicks,
      zeroApOpsRemainingThisTick: hasAutoRepair
        ? Math.max(0, ZERO_AP_OPS_PER_TICK_CAP - proj.zeroApOpsThisTick)
        : 0,
    },
    limits: {
      inspectMaxDim: hasWideScan ? 24 : hasSurvey ? 11 : 7,
      inspectRevealsDeposits: hasSurvey,
      inspectRevealsTelemetry: hasTelemetry,
      findResourcesLimit: !hasSurvey ? null : hasWideScan ? null : 12,
      findResourcesGroupByCluster: hasWideScan,
      metricsScope: telemetryScope,
      metricsCustomWindow: hasWideScan,
      recipesOnlyUnlockedForced: !hasTelemetry,
      placeBuildingReplace: hasBeltLine,
      placeBuildingOptions: hasOpsControl,
      placeBeltLineMaxLength: !hasBeltLine ? null : hasBatchAtomic ? null : hasBatchSmall ? 24 : 12,
      removeAreaMaxSize: hasBatchAtomic ? 16 : hasBatchSmall ? 8 : hasBeltLine ? 3 : 1,
      batchMaxItems: hasBatchAtomic ? 32 : hasBatchSmall ? 8 : 0,
      batchAtomicAllowed: hasBatchAtomic,
      batchApDiscount: hasBatchAtomic ? 0.8 : 1,
      repairAllMaxBuildings: !hasAutoRepair ? 0 : hasWideRadar ? null : 4,
    },
    telemetryScope,
  };
}

function getToolApCostWithZeroApCounter(
  world: WorldState,
  toolName: string,
  input: Record<string, unknown> | undefined,
  simulatedZeroApUsed: { count: number }
): number {
  switch (toolName) {
    case "get_factory_summary":
    case "list_recipes":
      return 0;

    case "inspect_region":
    case "get_metrics":
      return hasToolNode(world, "tool_wide_scan") ? 0 : 1;

    case "find_resources":
      return hasToolNode(world, "tool_wide_scan") ? 1 : 2;

    case "place_building":
      if (hasToolNode(world, "tool_belt_line")) {
        return 1;
      }
      return input?.type === "belt" ? 1 : 2;

    case "remove_area": {
      const w = typeof input?.width === "number" ? input.width : 1;
      const h = typeof input?.height === "number" ? input.height : 1;
      return w > 1 || h > 1 ? 2 : 1;
    }

    case "set_recipe": {
      if (input?.repair === true || input?.upgrade === true || input?.upgradeLevel !== undefined) {
        return 1;
      }
      if (hasToolNode(world, "tool_auto_repair")) {
        if (simulatedZeroApUsed.count < ZERO_AP_OPS_PER_TICK_CAP) {
          simulatedZeroApUsed.count++;
          return 0;
        }
      }
      return 1;
    }

    case "rotate_building": {
      if (hasToolNode(world, "tool_auto_repair")) {
        if (simulatedZeroApUsed.count < ZERO_AP_OPS_PER_TICK_CAP) {
          simulatedZeroApUsed.count++;
          return 0;
        }
      }
      return 1;
    }

    case "place_belt_line": {
      if (hasToolNode(world, "tool_batch_atomic")) {
        return 1;
      }
      if (hasToolNode(world, "tool_batch_small")) {
        return 2;
      }
      const startX = typeof input?.startX === "number" ? input.startX : 0;
      const startY = typeof input?.startY === "number" ? input.startY : 0;
      const endX = typeof input?.endX === "number" ? input.endX : startX;
      const endY = typeof input?.endY === "number" ? input.endY : startY;
      const len = Math.abs(endX - startX) + Math.abs(endY - startY) + 1;
      return Math.max(2, Math.ceil(len / 4));
    }

    case "repair_all":
      return 2;

    case "unlock_tech":
      return 1;

    case "batch_actions": {
      const actions = Array.isArray(input?.actions) ? input.actions : [];
      let sum = 0;
      for (const rawItem of actions) {
        if (!rawItem || typeof rawItem !== "object") continue;
        const item = rawItem as { kind?: string; input?: Record<string, unknown> };
        if (typeof item.kind !== "string") continue;
        sum += getToolApCostWithZeroApCounter(world, item.kind, item.input, simulatedZeroApUsed);
      }
      if (hasToolNode(world, "tool_batch_atomic")) {
        return Math.ceil(sum * 0.8);
      }
      return sum;
    }

    default:
      return 1;
  }
}

export function getToolApCost(
  world: WorldState,
  toolName: string,
  input?: Record<string, unknown>
): number {
  const proj = projectApAtCurrentTick(world);
  return getToolApCostWithZeroApCounter(world, toolName, input, {
    count: proj.zeroApOpsThisTick,
  });
}

export function createToolLockedError(
  toolName: string,
  requiredNode: ToolNodeId,
  message?: string,
  option?: string
): ActionResultFailure {
  return {
    success: false,
    error: {
      code: "TOOL_LOCKED",
      message: message ?? `Tool "${toolName}" requires unlock node "${requiredNode}"`,
      details: {
        toolName,
        requiredNode,
        ...(option !== undefined ? { option } : {}),
      },
    },
  };
}

export function createVariantLockedError(
  type: string,
  variantId: string,
  requiredTech: string,
  message?: string
): ActionResultFailure {
  return {
    success: false,
    error: {
      code: "VARIANT_LOCKED",
      message: message ?? `Variant "${type}:${variantId}" requires technology "${requiredTech}"`,
      details: {
        type,
        variantId,
        requiredTech,
      },
    },
  };
}

export function createInsufficientApError(
  world: WorldState,
  apRequired: number,
  message?: string
): ActionResultFailure {
  const apAvailable = getApAvailable(world);
  const nextApInTicks = getNextApInTicks(world);
  const hint =
    "AP replenishes as simulation time advances. End turn or ask the player to let time run.";

  return {
    success: false,
    error: {
      code: "INSUFFICIENT_AP",
      message:
        message ??
        `Insufficient AP: requires ${apRequired} AP, only ${apAvailable} AP available (next AP in ${nextApInTicks} ticks)`,
      apRequired,
      apAvailable,
      nextApInTicks,
      hint,
      details: {
        apRequired,
        apAvailable,
        nextApInTicks,
        hint,
      },
    },
  };
}

export function consumeAgentAp(world: WorldState, cost: number): ActionResult {
  const policy = syncAgentAp(world);
  const required = Math.max(0, cost);
  const available = getApAvailable(world);

  if (available < required) {
    return createInsufficientApError(world, required);
  }

  policy.ap = snapAp(policy.ap - required, policy.maxAp);
  return {
    success: true,
    worldTick: world.tick,
    changes: {
      apSpent: required,
      apRemaining: getApAvailable(world),
    },
  };
}

export function hasPoweredWideRadar(world: WorldState): boolean {
  if ((world.power?.powerRatio ?? 1) < SENSOR_MIN_POWER_RATIO) {
    return false;
  }
  return Object.values(world.buildings).some(
    (b) => b.type === "sensor" && b.variantId === "wide_radar" && !b.faulted
  );
}

export function isTileInTelemetryRange(world: WorldState, x: number, y: number): boolean {
  const ox = world.hubOrigin.x;
  const oy = world.hubOrigin.y;
  const hubDx = x < ox ? ox - x : x > ox + 1 ? x - (ox + 1) : 0;
  const hubDy = y < oy ? oy - y : y > oy + 1 ? y - (oy + 1) : 0;
  if (Math.max(hubDx, hubDy) <= 8) {
    return true;
  }

  if ((world.power?.powerRatio ?? 1) < SENSOR_MIN_POWER_RATIO) {
    return false;
  }

  for (const b of Object.values(world.buildings)) {
    if (b.type !== "sensor" || b.faulted) continue;
    const range = getEffectiveSensorRange(b);
    if (Math.max(Math.abs(x - b.x), Math.abs(y - b.y)) <= range) {
      return true;
    }
  }

  return false;
}

export function isBuildingInTelemetryRange(world: WorldState, building: BuildingState): boolean {
  for (const ft of getFootprintTiles(building.x, building.y, building.type, building.variantId)) {
    if (isTileInTelemetryRange(world, ft.x, ft.y)) {
      return true;
    }
  }
  return false;
}

export function applyPolicyToSummary(
  world: WorldState,
  summary: FactorySummary
): TelemetryScopedSummary {
  const capabilities = getAgentCapabilities(world);
  const hasTelemetry = hasToolNode(world, "tool_telemetry");
  const hasWideScan = hasToolNode(world, "tool_wide_scan");

  if (!hasTelemetry) {
    const {
      activeCount: _a,
      faultedCount: _f,
      depletedMinerCount: _d,
      ...rest
    } = summary;
    return {
      ...rest,
      telemetryScope: "none",
      agentCapabilities: capabilities,
    };
  }

  if (!hasWideScan) {
    const inRangeBuildings = Object.values(world.buildings).filter((b) =>
      isBuildingInTelemetryRange(world, b)
    );
    const activeCount = inRangeBuildings.filter(
      (b) => b.type !== "hub" && !b.faulted
    ).length;
    const faultedCount = inRangeBuildings.filter((b) => b.faulted).length;
    const depletedMinerCount = inRangeBuildings
      .filter((b) => b.type === "miner")
      .filter((b) => isMinerDepleted(world, b)).length;

    return {
      ...summary,
      activeCount,
      faultedCount,
      depletedMinerCount,
      telemetryScope: "sensor",
      agentCapabilities: capabilities,
    };
  }

  return {
    ...summary,
    telemetryScope: "global",
    agentCapabilities: capabilities,
  };
}

export function applyPolicyToRegion(world: WorldState, entries: TileEntry[]): TileEntry[] {
  const hasSurvey = hasToolNode(world, "tool_survey");
  const hasTelemetry = hasToolNode(world, "tool_telemetry");

  return entries.map((entry) => {
    const out: TileEntry = {
      x: entry.x,
      y: entry.y,
      terrain: entry.terrain,
    };

    if (entry.deposit) {
      if (hasSurvey) {
        out.deposit = { ...entry.deposit };
      } else {
        out.deposit = {
          material: entry.deposit.material,
        } as TileEntry["deposit"];
      }
    }

    if (entry.building) {
      if (hasTelemetry) {
        out.building = {
          ...entry.building,
          beltItems: entry.building.beltItems.map((item) => ({ ...item })),
          inputBuffer: { ...entry.building.inputBuffer },
          outputBuffer: { ...entry.building.outputBuffer },
          ...(entry.building.nextUpgradeCost
            ? { nextUpgradeCost: { ...entry.building.nextUpgradeCost } }
            : {}),
          ...(entry.building.origin ? { origin: { ...entry.building.origin } } : {}),
          ...(entry.building.footprint ? { footprint: { ...entry.building.footprint } } : {}),
          ...(entry.building.utilization ? { utilization: { ...entry.building.utilization } } : {}),
        };
      } else {
        const b = entry.building;
        out.building = {
          id: b.id,
          type: b.type,
          ...(b.variantId !== undefined ? { variantId: b.variantId } : {}),
          ...(b.upgradeLevel !== undefined ? { upgradeLevel: b.upgradeLevel } : {}),
          ...(b.nextUpgradeCost ? { nextUpgradeCost: { ...b.nextUpgradeCost } } : {}),
          ...(b.origin ? { origin: { ...b.origin } } : {}),
          ...(b.footprint ? { footprint: { ...b.footprint } } : {}),
          direction: b.direction,
          ...(b.recipeId !== undefined ? { recipeId: b.recipeId } : {}),
          faulted: b.faulted,
          ...(b.filterMaterial !== undefined ? { filterMaterial: b.filterMaterial } : {}),
          ...(b.undergroundMode !== undefined ? { undergroundMode: b.undergroundMode } : {}),
          ...(b.outputSplit !== undefined ? { outputSplit: b.outputSplit } : {}),
        } as unknown as TileEntry["building"];
      }
    }

    return out;
  });
}

export function applyPolicyToRecipes<T extends RecipeInfo>(
  world: WorldState,
  recipes: T[]
): Array<T | RecipeInfo> {
  if (hasToolNode(world, "tool_telemetry")) {
    return recipes.map((r) => ({
      ...r,
      inputs: { ...r.inputs },
      outputs: { ...r.outputs },
    }));
  }

  return recipes
    .filter((r) => r.unlocked)
    .map((r) => ({
      id: r.id,
      nameJa: r.nameJa,
      building: r.building,
      inputs: { ...r.inputs },
      outputs: { ...r.outputs },
      craftTicks: r.craftTicks,
      unlocked: r.unlocked,
    }));
}

export function applyPolicyToMetrics(world: WorldState, metrics: Metrics): Metrics {
  const hasTelemetry = hasToolNode(world, "tool_telemetry");
  const hasWideScan = hasToolNode(world, "tool_wide_scan");

  if (!hasTelemetry) {
    const { utilization: _u, ...rest } = metrics;
    return {
      ...rest,
      bottlenecks: [],
      alerts: [],
      sensorEvents: [],
    };
  }

  if (!hasWideScan) {
    const bottlenecks = metrics.bottlenecks.filter((b) => {
      const building = world.buildings[b.buildingId];
      return building
        ? isBuildingInTelemetryRange(world, building)
        : isTileInTelemetryRange(world, b.x, b.y);
    });
    const alerts = metrics.alerts.filter((a) => {
      const building = a.buildingId ? world.buildings[a.buildingId] : undefined;
      return building
        ? isBuildingInTelemetryRange(world, building)
        : isTileInTelemetryRange(world, a.x, a.y);
    });
    const sensorEvents = metrics.sensorEvents.filter((ev) => {
      const building = world.buildings[ev.buildingId];
      return building
        ? isBuildingInTelemetryRange(world, building)
        : isTileInTelemetryRange(world, ev.x, ev.y);
    });

    return {
      ...metrics,
      bottlenecks,
      alerts,
      sensorEvents,
      utilization: computeAggregateUtilization(world, (b) =>
        isBuildingInTelemetryRange(world, b)
      ),
    };
  }

  return {
    ...metrics,
  };
}
