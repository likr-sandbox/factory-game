// HUD UI for Japanese industrial top bar with collapsible Tech Tree, Seed, Save, and Info popovers
// Pure TypeScript - DOM elements via container.ownerDocument only, ZERO Phaser dependencies

import type {
  WorldState,
  MaterialId,
  EndgameRank,
  EndlessTechId,
  ToolBranchId,
  ToolNodeId,
} from "../sim/types";
import { getFactorySummary } from "../sim/query";
import {
  getTutorialProgress,
  getMissingPrerequisites,
  getMissingDeliveries,
  getEndlessResearchLevel,
  getEndlessResearchCost,
  type TechId,
} from "../sim/progression";
import { QUEST_DURATION_TICKS, getActiveQuests, getQuestProgress } from "../sim/quests";
import {
  MATERIAL_CATALOG,
  RECIPE_CATALOG,
  TECH_CATALOG,
  formatRecipeSpec,
  getRepairCost,
} from "../sim/catalog";
import {
  TOOL_NODE_CATALOG,
  TOOL_NODE_ORDER,
  getAgentCapabilities,
  hasToolNode,
} from "../sim/agentPolicy";
import { TICKS_PER_MINUTE, TICKS_PER_SECOND } from "../sim/constants";
import {
  createMaterialIconCanvas,
  createPauseSvg,
  formatRecipeSummaryForUi,
} from "./iconHelpers";

export interface HudOptions {
  onSpeedChange?: (speed: number) => void;
  onPausedToggle?: (paused: boolean) => void;
  onUnlockTech?: (techId: string) => void;
  onUnlockToolNode?: (nodeId: ToolNodeId) => void;
  onResetWorld?: (seed: number) => void;
  onRepairAll?: () => void;
  onToggleXRay?: () => void;
  onToggleMute?: () => void;
  onSaveNow?: () => void;
  onExportSave?: () => void;
  onImportSave?: (json: string) => void;
}

export interface HudHandle {
  update(world: WorldState): void;
  destroy(): void;
  setXRayActive?(active: boolean): void;
  setMuted?(muted: boolean): void;
  setBestSpm?(bestSpm: number): void;
  setSpeed?(speed: number): void;
}

const PRIMARY_STOCKPILE_MATERIALS: readonly MaterialId[] = [
  "iron_plate",
  "copper_plate",
  "iron_gear",
  "copper_wire",
];

const TECH_TIERS: ReadonlyArray<{
  id: string;
  titleJa: string;
  techIds: readonly TechId[];
}> = [
  {
    id: "tier1",
    titleJa: "段階 1 — 基礎拡張",
    techIds: ["filter_splitter", "underground_belt", "sensor"],
  },
  {
    id: "tier2",
    titleJa: "段階 2 — 精錬・循環",
    techIds: ["recycler", "high_efficiency", "advanced_smelting"],
  },
  {
    id: "branches",
    titleJa: "専門技術 — 重工業・精密・高速物流・広域",
    techIds: ["heavy_industry", "precision_engineering", "express_logistics", "wide_telemetry"],
  },
  {
    id: "tier3",
    titleJa: "段階 3 — 電子・自動化",
    techIds: ["electronics", "automation"],
  },
];

const ENDLESS_TECH_ENTRIES: ReadonlyArray<{
  id: EndlessTechId;
  nameJa: string;
  description: string;
}> = [
  { id: "endless_mining", nameJa: "採掘効率強化", description: "採掘速度 +10% / Lv" },
  { id: "endless_crafting", nameJa: "加工速度強化", description: "加工速度 +10% / Lv" },
];

const AI_TOOL_BRANCHES: ReadonlyArray<{
  id: ToolBranchId;
  titleJa: string;
}> = [
  { id: "recon", titleJa: "系統 A — 偵察・計測" },
  { id: "construction", titleJa: "系統 B — 施工・展開" },
  { id: "operations", titleJa: "系統 C — 精密運用" },
];

function formatToolStockpileCostText(cost: Partial<Record<MaterialId, number>>): string {
  const parts = Object.entries(cost)
    .filter(([, amt]) => typeof amt === "number" && amt > 0)
    .map(([mat, amt]) => `${MATERIAL_CATALOG[mat as MaterialId]?.nameJa ?? mat}×${amt}`);
  return parts.length > 0 ? parts.join(" ") : "資材不要";
}

function formatRankLabel(rank: EndgameRank): string {
  switch (rank) {
    case "gold":
      return "Gold";
    case "silver":
      return "Silver";
    case "bronze":
      return "Bronze";
    default:
      return "—";
  }
}

const SPEEDS = [0, 1, 2, 4] as const;
type SpeedValue = (typeof SPEEDS)[number];

interface TechCardRefs {
  btn: HTMLButtonElement;
  titleEl: HTMLElement;
  statusEl: HTMLElement;
  costEl: HTMLElement;
  descEl: HTMLElement;
  deliveryRows: Array<{
    material: MaterialId;
    required: number;
    labelEl: HTMLElement;
    fillEl: HTMLElement;
  }>;
}

interface EndlessCardRefs {
  btn: HTMLButtonElement;
  titleEl: HTMLElement;
  statusEl: HTMLElement;
  costEl: HTMLElement;
  descEl: HTMLElement;
  meta: (typeof ENDLESS_TECH_ENTRIES)[number];
}

interface AiToolCardRefs {
  btn: HTMLButtonElement;
  titleEl: HTMLElement;
  statusEl: HTMLElement;
  costEl: HTMLElement;
  descEl: HTMLElement;
}

function blurIfPointerClick(btn: HTMLButtonElement, event?: unknown): void {
  const detail = (event as { detail?: number } | undefined)?.detail;
  if (typeof detail === "number" && detail > 0) {
    btn.blur?.();
  }
}

export function mountHud(container: HTMLElement, options: HudOptions = {}): HudHandle {
  const doc = container.ownerDocument;
  if (!doc) {
    throw new Error("Container must have an ownerDocument");
  }

  // Create HUD bar
  const hudEl = doc.createElement("div");
  hudEl.className = "hud-bar";
  hudEl.setAttribute?.("role", "toolbar");
  hudEl.setAttribute?.("aria-label", "工場ステータスと操作");

  // Power gauge display (fill bar + numeric readout)
  const powerEl = doc.createElement("span");
  powerEl.className = "hud-item power-display hud-power-gauge";
  powerEl.setAttribute?.("data-power-warning", "false");

  const powerBarEl = doc.createElement("span");
  powerBarEl.className = "hud-power-bar";
  const powerFillEl = doc.createElement("span");
  powerFillEl.className = "hud-power-fill";
  if (powerFillEl.style) {
    powerFillEl.style.width = "100%";
  }
  powerBarEl.appendChild?.(powerFillEl);

  const powerTextEl = doc.createElement("span");
  powerTextEl.className = "hud-power-text";
  powerTextEl.textContent = "電力:0/0kW (100%)";

  powerEl.appendChild?.(powerBarEl);
  powerEl.appendChild?.(powerTextEl);

  // Stockpile display (4 primary material chips with 16x16 icons)
  const stockpileEl = doc.createElement("span");
  stockpileEl.className = "hud-item stockpile-display";
  const stockpileCountMap: Partial<Record<MaterialId, HTMLElement>> = {};
  for (const mat of PRIMARY_STOCKPILE_MATERIALS) {
    const chip = doc.createElement("span");
    chip.className = "hud-stockpile-chip";
    chip.setAttribute?.("data-material", mat);
    chip.title = MATERIAL_CATALOG[mat]?.nameJa ?? mat;

    const icon = createMaterialIconCanvas(doc, mat, 16);
    icon.className = "hud-stockpile-icon";

    const countSpan = doc.createElement("span");
    countSpan.className = "hud-stockpile-count";
    countSpan.textContent = "0";

    chip.appendChild?.(icon);
    chip.appendChild?.(countSpan);
    stockpileEl.appendChild?.(chip);
    stockpileCountMap[mat] = countSpan;
  }

  // SPM / IPM display
  const spmEl = doc.createElement("span");
  spmEl.className = "hud-item spm-display";
  spmEl.textContent = "IPM:-- SPM:--";
  spmEl.title = "IPM: 毎分総納品数 / SPM: 毎分自動化モジュール納品数";

  // Endgame Rank badge
  const rankEl = doc.createElement("span");
  rankEl.className = "hud-item rank-display";
  rankEl.textContent = "ランク:—";
  rankEl.title = "工場評価ランク";
  rankEl.setAttribute?.("data-rank", "none");

  // Compact Active/Faulted building counts
  const countEl = doc.createElement("span");
  countEl.className = "hud-item building-counts";
  countEl.textContent = "稼働/故障:0/0";
  countEl.title = "稼働中の施設数 / 故障中の施設数";

  // Research points display
  const rpEl = doc.createElement("span");
  rpEl.className = "hud-item research-points";
  rpEl.textContent = "RP:0";
  rpEl.title = "研究ポイント (RP)";

  // Speed controls
  const speedControlsEl = doc.createElement("span");
  speedControlsEl.className = "hud-item speed-controls";
  speedControlsEl.setAttribute?.("role", "group");
  speedControlsEl.setAttribute?.("aria-label", "シミュレーション速度");

  let currentSpeed: SpeedValue = 1;
  let isTechDrawerOpen = false;
  let isSeedPopoverOpen = false;
  let isInfoDrawerOpen = false;
  let isSavePopoverOpen = false;
  let isXRayActive = false;
  let isMutedState = false;
  let seedOpenerEl: HTMLElement | null = null;
  let saveOpenerEl: HTMLElement | null = null;

  function isElementVisibleForFocus(el: HTMLElement | null | undefined): boolean {
    if (!el) return false;
    if ((el as HTMLButtonElement).disabled) return false;
    if (el.getAttribute?.("tabindex") === "-1") return false;
    if (el.style?.display === "none") return false;
    if (typeof el.getClientRects === "function") {
      return el.getClientRects().length > 0;
    }
    let cur: HTMLElement | null = el;
    while (cur) {
      if (cur.style?.display === "none") return false;
      cur = (cur.parentNode as HTMLElement | null) ?? null;
    }
    return true;
  }

  function restoreFocusTo(preferred: HTMLElement | null | undefined, fallback?: HTMLElement): void {
    if (preferred && isElementVisibleForFocus(preferred)) {
      preferred.focus?.();
      return;
    }
    if (fallback && isElementVisibleForFocus(fallback)) {
      fallback.focus?.();
      return;
    }
    preferred?.focus?.();
  }

  function getFocusableElements(root: HTMLElement): HTMLElement[] {
    if (typeof root.querySelectorAll !== "function") return [];
    const nodes = Array.from(
      root.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ) as HTMLElement[];
    return nodes.filter((el) => isElementVisibleForFocus(el));
  }

  const pauseBtn = doc.createElement("button");
  pauseBtn.type = "button";
  pauseBtn.className = "speed-btn";
  pauseBtn.appendChild?.(createPauseSvg(doc));
  pauseBtn.title = "一時停止 (Space)";
  pauseBtn.setAttribute?.("aria-label", "一時停止");
  pauseBtn.setAttribute?.("data-speed", "0");
  pauseBtn.setAttribute?.("aria-pressed", "false");
  pauseBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(pauseBtn, e);
    currentSpeed = 0;
    options.onPausedToggle?.(true);
    setActiveSpeedButton(speedControlsEl, 0);
    options.onSpeedChange?.(0);
  });

  const speed1Btn = doc.createElement("button");
  speed1Btn.type = "button";
  speed1Btn.className = "speed-btn";
  speed1Btn.textContent = "1×";
  speed1Btn.title = "1倍速";
  speed1Btn.setAttribute?.("data-speed", "1");
  speed1Btn.setAttribute?.("aria-pressed", "true");
  speed1Btn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(speed1Btn, e);
    currentSpeed = 1;
    options.onPausedToggle?.(false);
    setActiveSpeedButton(speedControlsEl, 1);
    options.onSpeedChange?.(1);
  });

  const speed2Btn = doc.createElement("button");
  speed2Btn.type = "button";
  speed2Btn.className = "speed-btn";
  speed2Btn.textContent = "2×";
  speed2Btn.title = "2倍速";
  speed2Btn.setAttribute?.("data-speed", "2");
  speed2Btn.setAttribute?.("aria-pressed", "false");
  speed2Btn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(speed2Btn, e);
    currentSpeed = 2;
    options.onPausedToggle?.(false);
    setActiveSpeedButton(speedControlsEl, 2);
    options.onSpeedChange?.(2);
  });

  const speed4Btn = doc.createElement("button");
  speed4Btn.type = "button";
  speed4Btn.className = "speed-btn";
  speed4Btn.textContent = "4×";
  speed4Btn.title = "4倍速";
  speed4Btn.setAttribute?.("data-speed", "4");
  speed4Btn.setAttribute?.("aria-pressed", "false");
  speed4Btn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(speed4Btn, e);
    currentSpeed = 4;
    options.onPausedToggle?.(false);
    setActiveSpeedButton(speedControlsEl, 4);
    options.onSpeedChange?.(4);
  });

  const speedButtonList: HTMLButtonElement[] = [pauseBtn, speed1Btn, speed2Btn, speed4Btn];
  speedControlsEl.appendChild?.(pauseBtn);
  speedControlsEl.appendChild?.(speed1Btn);
  speedControlsEl.appendChild?.(speed2Btn);
  speedControlsEl.appendChild?.(speed4Btn);
  speed1Btn.classList?.add?.("active");

  // Conditional Bulk Repair button (shown ONLY when faultedCount > 0)
  const repairAllBtn = doc.createElement("button");
  repairAllBtn.type = "button";
  repairAllBtn.className = "repair-all-btn";
  repairAllBtn.textContent = "一括修理";
  repairAllBtn.title = "故障した施設をすべて修理";
  if (repairAllBtn.style) {
    repairAllBtn.style.display = "none";
  }
  repairAllBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(repairAllBtn, e);
    options.onRepairAll?.();
  });

  // Tech toggle button + unlockable badge
  const techToggleBtn = doc.createElement("button");
  techToggleBtn.type = "button";
  techToggleBtn.className = "tech-toggle-btn";
  techToggleBtn.textContent = "研究";
  techToggleBtn.setAttribute?.("aria-expanded", "false");
  techToggleBtn.title = "研究・AIツール拡張を開く";

  const techBadge = doc.createElement("span");
  techBadge.className = "tech-badge";
  if (techBadge.style) {
    techBadge.style.display = "none";
  }
  techBadge.textContent = "0";
  techToggleBtn.appendChild?.(techBadge);

  // X-Ray (transparency) toggle button
  const xrayBtn = doc.createElement("button");
  xrayBtn.type = "button";
  xrayBtn.className = "xray-btn";
  xrayBtn.textContent = "透過";
  xrayBtn.title = "施設の透過表示を切替 (V)";
  xrayBtn.setAttribute?.("aria-pressed", "false");
  xrayBtn.setAttribute?.("data-active", "false");
  xrayBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(xrayBtn, e);
    applyXRayActive(!isXRayActive);
    options.onToggleXRay?.();
  });

  // Mute toggle button
  const muteBtn = doc.createElement("button");
  muteBtn.type = "button";
  muteBtn.className = "mute-btn";
  muteBtn.textContent = "音声";
  muteBtn.title = "効果音ミュート切替";
  muteBtn.setAttribute?.("aria-pressed", "false");
  muteBtn.setAttribute?.("data-muted", "false");
  muteBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(muteBtn, e);
    applyMutedState(!isMutedState);
    options.onToggleMute?.();
  });

  // Seed toggle button
  const seedToggleBtn = doc.createElement("button");
  seedToggleBtn.type = "button";
  seedToggleBtn.className = "seed-toggle-btn";
  seedToggleBtn.textContent = "シード";
  seedToggleBtn.title = "シードリセット";
  seedToggleBtn.setAttribute?.("aria-expanded", "false");

  // Save toggle button
  const saveToggleBtn = doc.createElement("button");
  saveToggleBtn.type = "button";
  saveToggleBtn.className = "save-toggle-btn";
  saveToggleBtn.textContent = "セーブ";
  saveToggleBtn.title = "セーブ・JSON 入出力";
  saveToggleBtn.setAttribute?.("aria-expanded", "false");

  // Info toggle button (mobile)
  const infoToggleBtn = doc.createElement("button");
  infoToggleBtn.type = "button";
  infoToggleBtn.className = "info-toggle-btn";
  infoToggleBtn.textContent = "情報";
  infoToggleBtn.title = "情報ドロワーを開く";
  infoToggleBtn.setAttribute?.("aria-expanded", "false");

  // Tech drawer (popover)
  const techDrawerEl = doc.createElement("div");
  techDrawerEl.className = "tech-drawer hud-popover";
  if (techDrawerEl.style) {
    techDrawerEl.style.display = "none";
  }
  techDrawerEl.setAttribute?.("role", "dialog");
  techDrawerEl.setAttribute?.("aria-label", "研究・AIツール拡張");
  techDrawerEl.setAttribute?.("aria-hidden", "true");

  const techCloseBtn = doc.createElement("button");
  techCloseBtn.type = "button";
  techCloseBtn.className = "popover-close-btn tech-close-btn";
  techCloseBtn.textContent = "×";
  techCloseBtn.title = "閉じる";
  techCloseBtn.setAttribute?.("aria-label", "閉じる");
  techCloseBtn.addEventListener?.("click", () => {
    closeTechDrawer(true);
  });

  const techDrawerTopRow = doc.createElement("div");
  techDrawerTopRow.className = "popover-header tech-drawer-top-row";

  const techDrawerTabs = doc.createElement("div");
  techDrawerTabs.className = "tech-drawer-tabs";
  techDrawerTabs.setAttribute?.("role", "tablist");
  techDrawerTabs.setAttribute?.("aria-label", "研究カテゴリ");

  const factoryTabBtn = doc.createElement("button") as HTMLButtonElement;
  factoryTabBtn.type = "button";
  factoryTabBtn.id = "tech-tab-factory";
  factoryTabBtn.className = "tech-tab-btn active";
  factoryTabBtn.textContent = "工場テック";
  factoryTabBtn.setAttribute?.("role", "tab");
  factoryTabBtn.setAttribute?.("data-tab", "factory");
  factoryTabBtn.setAttribute?.("aria-selected", "true");
  factoryTabBtn.setAttribute?.("aria-controls", "tech-panel-factory");
  factoryTabBtn.setAttribute?.("tabindex", "0");

  const aiToolsTabBtn = doc.createElement("button") as HTMLButtonElement;
  aiToolsTabBtn.type = "button";
  aiToolsTabBtn.id = "tech-tab-ai-tools";
  aiToolsTabBtn.className = "tech-tab-btn";
  aiToolsTabBtn.textContent = "AI ツール拡張（手動）";
  aiToolsTabBtn.setAttribute?.("role", "tab");
  aiToolsTabBtn.setAttribute?.("data-tab", "ai-tools");
  aiToolsTabBtn.setAttribute?.("aria-selected", "false");
  aiToolsTabBtn.setAttribute?.("aria-controls", "tech-panel-ai-tools");
  aiToolsTabBtn.setAttribute?.("tabindex", "-1");

  techDrawerTabs.appendChild?.(factoryTabBtn);
  techDrawerTabs.appendChild?.(aiToolsTabBtn);
  techDrawerTopRow.appendChild?.(techDrawerTabs);
  techDrawerTopRow.appendChild?.(techCloseBtn);
  techDrawerEl.appendChild?.(techDrawerTopRow);

  const techDrawerBody = doc.createElement("div");
  techDrawerBody.className = "popover-body tech-drawer-body";
  techDrawerEl.appendChild?.(techDrawerBody);

  const factoryTabPanel = doc.createElement("div");
  factoryTabPanel.id = "tech-panel-factory";
  factoryTabPanel.className = "tech-tab-panel";
  factoryTabPanel.setAttribute?.("role", "tabpanel");
  factoryTabPanel.setAttribute?.("data-tab-panel", "factory");
  factoryTabPanel.setAttribute?.("aria-labelledby", "tech-tab-factory");

  // Symmetric Factory RP & progress summary banner
  const factoryTechStatusEl = doc.createElement("div");
  factoryTechStatusEl.className = "factory-tech-status";
  factoryTechStatusEl.setAttribute?.("data-testid", "factory-tech-status");

  const factoryTechStatusTextEl = doc.createElement("div");
  factoryTechStatusTextEl.className = "factory-tech-status-text";
  factoryTechStatusTextEl.textContent = "研究ポイント: 0 RP · 解放済み 0/12";

  const factoryTechBarEl = doc.createElement("div");
  factoryTechBarEl.className = "factory-tech-bar";
  const factoryTechFillEl = doc.createElement("div");
  factoryTechFillEl.className = "factory-tech-fill";
  if (factoryTechFillEl.style) {
    factoryTechFillEl.style.width = "0%";
  }
  factoryTechBarEl.appendChild?.(factoryTechFillEl);

  const factoryTechNoticeEl = doc.createElement("div");
  factoryTechNoticeEl.className = "factory-tech-notice";
  factoryTechNoticeEl.textContent = "製品をハブへ納品して得た研究ポイント（RP）で施設・レシピを解放します";

  factoryTechStatusEl.appendChild?.(factoryTechStatusTextEl);
  factoryTechStatusEl.appendChild?.(factoryTechBarEl);
  factoryTechStatusEl.appendChild?.(factoryTechNoticeEl);
  factoryTabPanel.appendChild?.(factoryTechStatusEl);

  const aiToolsTabPanel = doc.createElement("div");
  aiToolsTabPanel.id = "tech-panel-ai-tools";
  aiToolsTabPanel.className = "tech-tab-panel ai-tools-panel";
  aiToolsTabPanel.setAttribute?.("role", "tabpanel");
  aiToolsTabPanel.setAttribute?.("data-tab-panel", "ai-tools");
  aiToolsTabPanel.setAttribute?.("aria-labelledby", "tech-tab-ai-tools");
  if (aiToolsTabPanel.style) {
    aiToolsTabPanel.style.display = "none";
  }

  function setActiveTechTab(tab: "factory" | "ai-tools", focusTab = false): void {
    const isFactory = tab === "factory";
    factoryTabBtn.classList?.toggle?.("active", isFactory);
    aiToolsTabBtn.classList?.toggle?.("active", !isFactory);
    factoryTabBtn.setAttribute?.("aria-selected", isFactory ? "true" : "false");
    aiToolsTabBtn.setAttribute?.("aria-selected", !isFactory ? "true" : "false");
    factoryTabBtn.setAttribute?.("tabindex", isFactory ? "0" : "-1");
    aiToolsTabBtn.setAttribute?.("tabindex", !isFactory ? "0" : "-1");
    if (factoryTabPanel.style) {
      factoryTabPanel.style.display = isFactory ? "" : "none";
    }
    if (aiToolsTabPanel.style) {
      aiToolsTabPanel.style.display = !isFactory ? "" : "none";
    }
    if (focusTab) {
      (isFactory ? factoryTabBtn : aiToolsTabBtn).focus?.();
    }
  }

  const handleTabKeyDown = (event: KeyboardEvent): void => {
    const key = event?.key;
    if (key === "ArrowRight" || key === "ArrowLeft") {
      event.preventDefault?.();
      const next = factoryTabBtn.getAttribute?.("aria-selected") === "true" ? "ai-tools" : "factory";
      setActiveTechTab(next, true);
    } else if (key === "Home") {
      event.preventDefault?.();
      setActiveTechTab("factory", true);
    } else if (key === "End") {
      event.preventDefault?.();
      setActiveTechTab("ai-tools", true);
    }
  };

  factoryTabBtn.addEventListener?.("click", () => setActiveTechTab("factory"));
  aiToolsTabBtn.addEventListener?.("click", () => setActiveTechTab("ai-tools"));
  factoryTabBtn.addEventListener?.("keydown", handleTabKeyDown);
  aiToolsTabBtn.addEventListener?.("keydown", handleTabKeyDown);

  // Seed popover
  let latestWorldSeed = 0;
  let seedInputDirty = false;
  let pendingResetSeed: number | null = null;

  const seedPopoverEl = doc.createElement("div");
  seedPopoverEl.className = "seed-popover hud-popover";
  if (seedPopoverEl.style) {
    seedPopoverEl.style.display = "none";
  }
  seedPopoverEl.setAttribute?.("role", "dialog");
  seedPopoverEl.setAttribute?.("aria-label", "ワールドシード");
  seedPopoverEl.setAttribute?.("aria-hidden", "true");

  const seedHeaderEl = doc.createElement("div");
  seedHeaderEl.className = "popover-header";

  const seedHeaderTitle = doc.createElement("span");
  seedHeaderTitle.className = "popover-title";
  seedHeaderTitle.textContent = "ワールドシード";

  const seedCloseBtn = doc.createElement("button");
  seedCloseBtn.type = "button";
  seedCloseBtn.className = "popover-close-btn seed-close-btn";
  seedCloseBtn.textContent = "×";
  seedCloseBtn.title = "閉じる";
  seedCloseBtn.setAttribute?.("aria-label", "閉じる");
  seedCloseBtn.addEventListener?.("click", () => {
    closeSeedPopover(true);
  });

  seedHeaderEl.appendChild?.(seedHeaderTitle);
  seedHeaderEl.appendChild?.(seedCloseBtn);

  const seedBodyEl = doc.createElement("div");
  seedBodyEl.className = "popover-body";

  const seedCurrentEl = doc.createElement("div");
  seedCurrentEl.className = "seed-current-value";
  seedCurrentEl.setAttribute?.("data-testid", "seed-current-value");
  seedCurrentEl.textContent = "現在のシード: 0";

  const seedControlsRow = doc.createElement("div");
  seedControlsRow.className = "seed-controls-row";

  const seedInput = doc.createElement("input");
  seedInput.type = "number";
  seedInput.className = "seed-input";
  seedInput.placeholder = "シード値";
  seedInput.setAttribute?.("aria-label", "シード値");
  seedInput.addEventListener?.("input", () => {
    seedInputDirty = true;
    if (pendingResetSeed !== null) {
      hideSeedConfirm();
    }
  });

  const seedConfirmBox = doc.createElement("div");
  seedConfirmBox.className = "seed-confirm-box";
  seedConfirmBox.setAttribute?.("data-testid", "seed-confirm-box");
  if (seedConfirmBox.style) {
    seedConfirmBox.style.display = "none";
  }

  const seedConfirmMessage = doc.createElement("div");
  seedConfirmMessage.id = "seed-confirm-message";
  seedConfirmMessage.className = "seed-confirm-message";
  seedConfirmMessage.setAttribute?.("data-testid", "seed-confirm-message");
  seedConfirmMessage.textContent = "";

  const seedConfirmActions = doc.createElement("div");
  seedConfirmActions.className = "seed-confirm-actions";

  const seedCancelBtn = doc.createElement("button");
  seedCancelBtn.type = "button";
  seedCancelBtn.className = "seed-cancel-btn";
  seedCancelBtn.setAttribute?.("data-testid", "seed-cancel-btn");
  seedCancelBtn.setAttribute?.("aria-describedby", "seed-confirm-message");
  seedCancelBtn.textContent = "キャンセル";

  const seedConfirmBtn = doc.createElement("button");
  seedConfirmBtn.type = "button";
  seedConfirmBtn.className = "seed-confirm-btn";
  seedConfirmBtn.setAttribute?.("data-testid", "seed-confirm-btn");
  seedConfirmBtn.setAttribute?.("aria-describedby", "seed-confirm-message");
  seedConfirmBtn.textContent = "確定";

  seedConfirmActions.appendChild?.(seedCancelBtn);
  seedConfirmActions.appendChild?.(seedConfirmBtn);
  seedConfirmBox.appendChild?.(seedConfirmMessage);
  seedConfirmBox.appendChild?.(seedConfirmActions);

  function showSeedConfirm(targetSeed: number): void {
    pendingResetSeed = targetSeed;
    seedConfirmMessage.textContent = `新しいワールド (シード: ${targetSeed}) で現在の工場をリセットしますか？`;
    if (seedConfirmBox.style) {
      seedConfirmBox.style.display = "";
    }
    seedCancelBtn.focus?.();
  }

  function hideSeedConfirm(): void {
    pendingResetSeed = null;
    seedConfirmMessage.textContent = "";
    if (seedConfirmBox.style) {
      seedConfirmBox.style.display = "none";
    }
  }

  const resetBtn = doc.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "reset-btn";
  resetBtn.textContent = "リセット";
  resetBtn.addEventListener?.("click", (e?: unknown) => {
    (e as { stopPropagation?: () => void } | undefined)?.stopPropagation?.();
    const seedVal = parseInt(seedInput.value, 10);
    if (!isNaN(seedVal)) {
      showSeedConfirm(seedVal);
    }
  });

  const randomBtn = doc.createElement("button");
  randomBtn.type = "button";
  randomBtn.className = "random-btn";
  randomBtn.textContent = "ランダム";
  randomBtn.addEventListener?.("click", (e?: unknown) => {
    (e as { stopPropagation?: () => void } | undefined)?.stopPropagation?.();
    const randomSeed = Math.floor(Math.random() * 2147483647);
    seedInput.value = String(randomSeed);
    seedInputDirty = true;
    showSeedConfirm(randomSeed);
  });

  seedCancelBtn.addEventListener?.("click", (e?: unknown) => {
    (e as { stopPropagation?: () => void } | undefined)?.stopPropagation?.();
    hideSeedConfirm();
    seedInputDirty = false;
    seedInput.value = String(latestWorldSeed);
    seedInput.focus?.();
  });

  seedConfirmBtn.addEventListener?.("click", (e?: unknown) => {
    (e as { stopPropagation?: () => void } | undefined)?.stopPropagation?.();
    if (pendingResetSeed !== null) {
      const targetSeed = pendingResetSeed;
      hideSeedConfirm();
      seedInputDirty = false;
      closeSeedPopover();
      options.onResetWorld?.(targetSeed);
    }
  });

  seedControlsRow.appendChild?.(seedInput);
  seedControlsRow.appendChild?.(resetBtn);
  seedControlsRow.appendChild?.(randomBtn);

  seedBodyEl.appendChild?.(seedCurrentEl);
  seedBodyEl.appendChild?.(seedControlsRow);
  seedBodyEl.appendChild?.(seedConfirmBox);

  seedPopoverEl.appendChild?.(seedHeaderEl);
  seedPopoverEl.appendChild?.(seedBodyEl);

  // Info drawer (mobile)
  const infoDrawerEl = doc.createElement("div");
  infoDrawerEl.className = "info-drawer hud-popover";
  if (infoDrawerEl.style) {
    infoDrawerEl.style.display = "none";
  }
  infoDrawerEl.setAttribute?.("role", "dialog");
  infoDrawerEl.setAttribute?.("aria-label", "工場ステータス");
  infoDrawerEl.setAttribute?.("aria-hidden", "true");

  const infoHeaderEl = doc.createElement("div");
  infoHeaderEl.className = "popover-header";

  const infoHeaderTitle = doc.createElement("span");
  infoHeaderTitle.className = "popover-title";
  infoHeaderTitle.textContent = "工場ステータス";

  const infoCloseBtn = doc.createElement("button");
  infoCloseBtn.type = "button";
  infoCloseBtn.className = "popover-close-btn info-close-btn";
  infoCloseBtn.textContent = "×";
  infoCloseBtn.title = "閉じる";
  infoCloseBtn.setAttribute?.("aria-label", "閉じる");
  infoCloseBtn.addEventListener?.("click", () => {
    closeInfoDrawer(true);
  });

  infoHeaderEl.appendChild?.(infoHeaderTitle);
  infoHeaderEl.appendChild?.(infoCloseBtn);

  const infoBodyEl = doc.createElement("div");
  infoBodyEl.className = "popover-body";

  const infoGridEl = doc.createElement("div");
  infoGridEl.className = "info-grid";

  const infoContentTutorial = doc.createElement("div");
  infoContentTutorial.className = "info-section info-content-tutorial";
  infoContentTutorial.textContent = "チュートリアル：未開始";

  const infoContentTech = doc.createElement("div");
  infoContentTech.className = "info-section info-content-tech";
  infoContentTech.textContent = "研究：なし";

  const infoContentQuests = doc.createElement("div");
  infoContentQuests.className = "info-section info-content-quests";
  infoContentQuests.textContent = "納品リクエスト：なし";

  const infoContentBuildings = doc.createElement("div");
  infoContentBuildings.className = "info-section info-content-buildings";
  infoContentBuildings.textContent = "稼働/故障：0 / 0";

  const infoContentPower = doc.createElement("div");
  infoContentPower.className = "info-section info-content-power";
  infoContentPower.textContent = "電力：0kW / 0kW (100%)";

  const infoContentStockpile = doc.createElement("div");
  infoContentStockpile.className = "info-section info-content-stockpile";
  infoContentStockpile.textContent = "資材 鉄板:0 銅板:0 歯車:0 銅線:0";

  const infoContentRp = doc.createElement("div");
  infoContentRp.className = "info-section info-content-rp";
  infoContentRp.textContent = "RP:0";

  const infoContentRank = doc.createElement("div");
  infoContentRank.className = "info-section info-content-rank";
  infoContentRank.textContent = "ランク:—";

  const infoContentSpm = doc.createElement("div");
  infoContentSpm.className = "info-section info-content-spm";
  infoContentSpm.textContent = "IPM:-- SPM:--";

  const infoDrawerActionsEl = doc.createElement("div");
  infoDrawerActionsEl.className = "info-drawer-actions";

  const infoXrayBtn = doc.createElement("button");
  infoXrayBtn.type = "button";
  infoXrayBtn.className = "info-action-btn info-xray-btn";
  infoXrayBtn.textContent = "透過";
  infoXrayBtn.setAttribute?.("aria-pressed", "false");
  infoXrayBtn.setAttribute?.("data-active", "false");
  infoXrayBtn.addEventListener?.("click", () => {
    applyXRayActive(!isXRayActive);
    options.onToggleXRay?.();
  });

  const infoMuteBtn = doc.createElement("button");
  infoMuteBtn.type = "button";
  infoMuteBtn.className = "info-action-btn info-mute-btn";
  infoMuteBtn.textContent = "音声";
  infoMuteBtn.setAttribute?.("aria-pressed", "false");
  infoMuteBtn.setAttribute?.("data-muted", "false");
  infoMuteBtn.addEventListener?.("click", () => {
    applyMutedState(!isMutedState);
    options.onToggleMute?.();
  });

  const infoSeedBtn = doc.createElement("button");
  infoSeedBtn.type = "button";
  infoSeedBtn.className = "info-action-btn info-seed-btn";
  infoSeedBtn.textContent = "シード";
  infoSeedBtn.addEventListener?.("click", (e?: Event) => {
    e?.stopPropagation?.();
    closeInfoDrawer();
    openSeedPopover(infoToggleBtn);
  });

  const infoSaveBtn = doc.createElement("button");
  infoSaveBtn.type = "button";
  infoSaveBtn.className = "info-action-btn info-save-btn";
  infoSaveBtn.textContent = "セーブ";
  infoSaveBtn.addEventListener?.("click", (e?: Event) => {
    e?.stopPropagation?.();
    closeInfoDrawer();
    openSavePopover(infoToggleBtn);
  });

  infoDrawerActionsEl.appendChild?.(infoXrayBtn);
  infoDrawerActionsEl.appendChild?.(infoMuteBtn);
  infoDrawerActionsEl.appendChild?.(infoSeedBtn);
  infoDrawerActionsEl.appendChild?.(infoSaveBtn);

  infoGridEl.appendChild?.(infoContentPower);
  infoGridEl.appendChild?.(infoContentBuildings);
  infoGridEl.appendChild?.(infoContentRp);
  infoGridEl.appendChild?.(infoContentRank);
  infoGridEl.appendChild?.(infoContentSpm);
  infoGridEl.appendChild?.(infoContentTech);

  infoBodyEl.appendChild?.(infoGridEl);
  infoBodyEl.appendChild?.(infoContentStockpile);
  infoBodyEl.appendChild?.(infoContentTutorial);
  infoBodyEl.appendChild?.(infoContentQuests);
  infoBodyEl.appendChild?.(infoDrawerActionsEl);

  infoDrawerEl.appendChild?.(infoHeaderEl);
  infoDrawerEl.appendChild?.(infoBodyEl);

  // Save popover
  const savePopoverEl = doc.createElement("div");
  savePopoverEl.className = "save-popover hud-popover";
  if (savePopoverEl.style) {
    savePopoverEl.style.display = "none";
  }
  savePopoverEl.setAttribute?.("role", "dialog");
  savePopoverEl.setAttribute?.("aria-label", "セーブ・データ管理");
  savePopoverEl.setAttribute?.("aria-hidden", "true");

  const saveHeaderEl = doc.createElement("div");
  saveHeaderEl.className = "popover-header";

  const saveHeaderTitle = doc.createElement("span");
  saveHeaderTitle.className = "popover-title";
  saveHeaderTitle.textContent = "セーブ・データ管理";

  const saveCloseBtn = doc.createElement("button");
  saveCloseBtn.type = "button";
  saveCloseBtn.className = "popover-close-btn save-close-btn";
  saveCloseBtn.textContent = "×";
  saveCloseBtn.title = "閉じる";
  saveCloseBtn.setAttribute?.("aria-label", "閉じる");
  saveCloseBtn.addEventListener?.("click", () => {
    closeSavePopover(true);
  });

  saveHeaderEl.appendChild?.(saveHeaderTitle);
  saveHeaderEl.appendChild?.(saveCloseBtn);

  const saveBodyEl = doc.createElement("div");
  saveBodyEl.className = "popover-body";

  const bestSpmEl = doc.createElement("div");
  bestSpmEl.className = "best-spm-display";
  bestSpmEl.textContent = "このシード最高 SPM: 0";

  const saveNowBtn = doc.createElement("button");
  saveNowBtn.type = "button";
  saveNowBtn.className = "save-now-btn";
  saveNowBtn.textContent = "手動セーブ";
  saveNowBtn.title = "現在の工場をブラウザに保存";
  saveNowBtn.addEventListener?.("click", () => {
    options.onSaveNow?.();
  });

  const saveExportBtn = doc.createElement("button");
  saveExportBtn.type = "button";
  saveExportBtn.className = "save-export-btn";
  saveExportBtn.textContent = "JSON 書き出し";
  saveExportBtn.title = "セーブデータを JSON ファイルとして保存";
  saveExportBtn.addEventListener?.("click", () => {
    options.onExportSave?.();
  });

  const saveFileInput = doc.createElement("input");
  saveFileInput.type = "file";
  saveFileInput.accept = ".json,application/json";
  saveFileInput.className = "save-file-input";
  if (saveFileInput.style) {
    saveFileInput.style.display = "none";
  }
  saveFileInput.addEventListener?.("change", () => {
    const file = saveFileInput.files?.[0];
    if (!file) {
      saveFileInput.value = "";
      return;
    }
    if (typeof file.text === "function") {
      const textPromise = file.text();
      saveFileInput.value = "";
      void textPromise.then(
        (json) => {
          options.onImportSave?.(json);
        },
        () => {
          // ignore file read errors
        }
      );
    } else if (typeof FileReader !== "undefined") {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          options.onImportSave?.(reader.result);
        }
      };
      reader.readAsText(file);
      saveFileInput.value = "";
    } else {
      saveFileInput.value = "";
    }
  });

  const saveImportBtn = doc.createElement("button");
  saveImportBtn.type = "button";
  saveImportBtn.className = "save-import-btn";
  saveImportBtn.textContent = "JSON 読み込み";
  saveImportBtn.title = "JSON ファイルからセーブデータを読み込み";
  saveImportBtn.addEventListener?.("click", () => {
    saveFileInput.click?.();
  });

  saveBodyEl.appendChild?.(bestSpmEl);
  saveBodyEl.appendChild?.(saveNowBtn);
  saveBodyEl.appendChild?.(saveExportBtn);
  saveBodyEl.appendChild?.(saveImportBtn);
  saveBodyEl.appendChild?.(saveFileInput);

  savePopoverEl.appendChild?.(saveHeaderEl);
  savePopoverEl.appendChild?.(saveBodyEl);

  // Append top bar items (streamlined industrial layout, no tutorial/quest clutter)
  hudEl.appendChild?.(powerEl);
  hudEl.appendChild?.(stockpileEl);
  hudEl.appendChild?.(spmEl);
  hudEl.appendChild?.(rankEl);
  hudEl.appendChild?.(countEl);
  hudEl.appendChild?.(rpEl);
  hudEl.appendChild?.(speedControlsEl);
  hudEl.appendChild?.(repairAllBtn);
  hudEl.appendChild?.(techToggleBtn);
  hudEl.appendChild?.(xrayBtn);
  hudEl.appendChild?.(muteBtn);
  hudEl.appendChild?.(seedToggleBtn);
  hudEl.appendChild?.(saveToggleBtn);
  hudEl.appendChild?.(infoToggleBtn);

  container.appendChild?.(hudEl);

  // Build structured Tier 1 -> Tier 2 -> Tier 3 -> Endless tech tree inside .tech-drawer
  const techButtonMap: Record<string, TechCardRefs> = {};

  for (const tier of TECH_TIERS) {
    const section = doc.createElement("div");
    section.className = "tech-tier-section";
    section.setAttribute?.("data-tier", tier.id);

    const tierTitle = doc.createElement("div");
    tierTitle.className = "tech-tier-title";
    tierTitle.textContent = tier.titleJa;
    section.appendChild?.(tierTitle);

    const grid = doc.createElement("div");
    grid.className = "tech-tier-grid";

    for (const techId of tier.techIds) {
      const tech = TECH_CATALOG[techId];
      if (!tech) continue;

      const btn = doc.createElement("button") as HTMLButtonElement;
      btn.type = "button";
      btn.className = "tech-card tech-btn";
      btn.setAttribute?.("data-tech-id", techId);
      btn.setAttribute?.("data-unlocked", "false");
      btn.setAttribute?.("data-unlockable", "false");
      btn.title = `${tech.nameJa} - RP コスト：${tech.cost}`;

      const header = doc.createElement("div");
      header.className = "tech-card-header";

      const titleEl = doc.createElement("span");
      titleEl.className = "tech-card-title";
      titleEl.textContent = tech.nameJa;

      const statusEl = doc.createElement("span");
      statusEl.className = "tech-card-status";
      statusEl.textContent = `${tech.cost}RP`;

      header.appendChild?.(titleEl);
      header.appendChild?.(statusEl);

      const costEl = doc.createElement("div");
      costEl.className = "tech-card-cost";
      costEl.textContent = `${tech.cost}RP`;

      const descEl = doc.createElement("div");
      descEl.className = "tech-card-desc";
      descEl.textContent = tech.description;

      btn.appendChild?.(header);
      btn.appendChild?.(costEl);
      btn.appendChild?.(descEl);

      // Render detailed recipe specifications for recipes unlocked by this tech
      const unlockedRecipes = tech.unlocks
        .filter((unlockId) => Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, unlockId))
        .map((unlockId) => RECIPE_CATALOG[unlockId as keyof typeof RECIPE_CATALOG]);
      if (unlockedRecipes.length > 0) {
        const recipesEl = doc.createElement("div");
        recipesEl.className = "tech-card-recipes";
        for (const recipe of unlockedRecipes) {
          const spec = formatRecipeSpec(recipe);
          const row = doc.createElement("div");
          row.className = "tech-recipe-spec";
          row.textContent = `${recipe.nameJa}: ${formatRecipeSummaryForUi(spec.summaryText)}`;
          recipesEl.appendChild?.(row);
        }
        btn.appendChild?.(recipesEl);
      }

      const deliveryRows: TechCardRefs["deliveryRows"] = [];
      if (tech.requiredDeliveries) {
        const deliveriesEl = doc.createElement("div");
        deliveriesEl.className = "tech-card-deliveries";

        for (const [mat, req] of Object.entries(tech.requiredDeliveries)) {
          const required = req ?? 0;
          const material = mat as MaterialId;

          const row = doc.createElement("div");
          row.className = "tech-delivery-row";
          row.setAttribute?.("data-material", material);

          const icon = createMaterialIconCanvas(doc, material, 16);
          const labelEl = doc.createElement("span");
          labelEl.textContent = `${MATERIAL_CATALOG[material]?.nameJa ?? material} 0/${required}`;

          const bar = doc.createElement("div");
          bar.className = "tech-delivery-bar";
          const fillEl = doc.createElement("div");
          fillEl.className = "tech-delivery-fill";
          if (fillEl.style) {
            fillEl.style.width = "0%";
          }
          bar.appendChild?.(fillEl);

          row.appendChild?.(icon);
          row.appendChild?.(labelEl);
          row.appendChild?.(bar);
          deliveriesEl.appendChild?.(row);
          deliveryRows.push({ material, required, labelEl, fillEl });
        }

        btn.appendChild?.(deliveriesEl);
      }

      btn.addEventListener?.("click", () => {
        options.onUnlockTech?.(techId as keyof typeof TECH_CATALOG);
      });

      techButtonMap[techId] = { btn, titleEl, statusEl, costEl, descEl, deliveryRows };
      grid.appendChild?.(btn);
    }

    section.appendChild?.(grid);
    factoryTabPanel.appendChild?.(section);
  }

  // Endless research section
  const endlessSection = doc.createElement("div");
  endlessSection.className = "tech-tier-section";
  endlessSection.setAttribute?.("data-tier", "endless");

  const endlessTitle = doc.createElement("div");
  endlessTitle.className = "tech-tier-title";
  endlessTitle.textContent = "継続研究 — 効率強化";
  endlessSection.appendChild?.(endlessTitle);

  const endlessGrid = doc.createElement("div");
  endlessGrid.className = "tech-tier-grid";

  const endlessButtonMap = {} as Record<EndlessTechId, EndlessCardRefs>;
  for (const entry of ENDLESS_TECH_ENTRIES) {
    const btn = doc.createElement("button") as HTMLButtonElement;
    btn.type = "button";
    btn.className = "tech-card tech-btn endless-tech-btn";
    btn.setAttribute?.("data-tech-id", entry.id);
    btn.setAttribute?.("data-unlocked", "false");
    btn.setAttribute?.("data-unlockable", "false");
    btn.setAttribute?.("data-level", "0");
    btn.title = `${entry.nameJa} - ${entry.description}`;

    const header = doc.createElement("div");
    header.className = "tech-card-header";

    const titleEl = doc.createElement("span");
    titleEl.className = "tech-card-title";
    titleEl.textContent = `${entry.nameJa} Lv.0`;

    const statusEl = doc.createElement("span");
    statusEl.className = "tech-card-status";
    statusEl.textContent = "300RP";

    header.appendChild?.(titleEl);
    header.appendChild?.(statusEl);

    const costEl = doc.createElement("div");
    costEl.className = "tech-card-cost";
    costEl.textContent = "300RP";

    const descEl = doc.createElement("div");
    descEl.className = "tech-card-desc";
    descEl.textContent = entry.description;

    btn.appendChild?.(header);
    btn.appendChild?.(costEl);
    btn.appendChild?.(descEl);

    btn.addEventListener?.("click", () => {
      options.onUnlockTech?.(entry.id);
    });

    endlessButtonMap[entry.id] = { btn, titleEl, statusEl, costEl, descEl, meta: entry };
    endlessGrid.appendChild?.(btn);
  }

  endlessSection.appendChild?.(endlessGrid);
  factoryTabPanel.appendChild?.(endlessSection);
  techDrawerBody.appendChild?.(factoryTabPanel);

  // Build AI Tool Expansion (Manual-only) tab inside .tech-drawer
  const aiApStatusEl = doc.createElement("div");
  aiApStatusEl.className = "ai-ap-status";
  aiApStatusEl.setAttribute?.("data-testid", "ai-ap-status");

  const aiApGaugeBarEl = doc.createElement("div");
  aiApGaugeBarEl.className = "ai-ap-bar";
  const aiApGaugeFillEl = doc.createElement("div");
  aiApGaugeFillEl.className = "ai-ap-fill";
  if (aiApGaugeFillEl.style) {
    aiApGaugeFillEl.style.width = "100%";
  }
  aiApGaugeBarEl.appendChild?.(aiApGaugeFillEl);

  const aiApTextEl = doc.createElement("div");
  aiApTextEl.className = "ai-ap-text";
  aiApTextEl.textContent = "AP: 12/12 (+20/分 · 満タン)";

  const aiToolsNoticeEl = doc.createElement("div");
  aiToolsNoticeEl.className = "ai-tools-notice";
  aiToolsNoticeEl.textContent = "プレイヤー手動操作でのみ解放できます（研究ポイントと備蓄資材を消費）";

  aiApStatusEl.appendChild?.(aiApTextEl);
  aiApStatusEl.appendChild?.(aiApGaugeBarEl);
  aiApStatusEl.appendChild?.(aiToolsNoticeEl);
  aiToolsTabPanel.appendChild?.(aiApStatusEl);

  const aiToolButtonMap = {} as Record<ToolNodeId, AiToolCardRefs>;

  for (const branch of AI_TOOL_BRANCHES) {
    const section = doc.createElement("div");
    section.className = "ai-tool-branch-section";
    section.setAttribute?.("data-branch", branch.id);

    const branchTitle = doc.createElement("div");
    branchTitle.className = "ai-tool-branch-title";
    branchTitle.textContent = branch.titleJa;
    section.appendChild?.(branchTitle);

    const grid = doc.createElement("div");
    grid.className = "ai-tool-grid";

    for (const nodeId of TOOL_NODE_ORDER) {
      const node = TOOL_NODE_CATALOG[nodeId];
      if (!node || node.branch !== branch.id) continue;

      const btn = doc.createElement("button") as HTMLButtonElement;
      btn.type = "button";
      btn.className = "ai-tool-card ai-tool-btn";
      btn.setAttribute?.("data-tool-node-id", nodeId);
      btn.setAttribute?.("data-unlocked", "false");
      btn.setAttribute?.("data-unlockable", "false");

      const header = doc.createElement("div");
      header.className = "ai-tool-card-header";

      const titleEl = doc.createElement("span");
      titleEl.className = "ai-tool-card-title";
      titleEl.textContent = node.nameJa;

      const statusEl = doc.createElement("span");
      statusEl.className = "ai-tool-card-status";
      statusEl.textContent = `${node.rpCost}RP`;

      header.appendChild?.(titleEl);
      header.appendChild?.(statusEl);

      const costText = formatToolStockpileCostText(node.stockpileCost);
      const costEl = doc.createElement("div");
      costEl.className = "ai-tool-card-cost";
      costEl.textContent = `${node.rpCost}RP · ${costText}`;

      const descEl = doc.createElement("div");
      descEl.className = "ai-tool-card-desc";
      descEl.textContent = node.descriptionJa;

      btn.title = `${node.nameJa} (${node.rpCost}RP · ${costText}) — ${node.descriptionJa}`;
      btn.appendChild?.(header);
      btn.appendChild?.(costEl);
      btn.appendChild?.(descEl);

      btn.addEventListener?.("click", () => {
        options.onUnlockToolNode?.(nodeId);
      });

      aiToolButtonMap[nodeId] = { btn, titleEl, statusEl, costEl, descEl };
      grid.appendChild?.(btn);
    }

    section.appendChild?.(grid);
    aiToolsTabPanel.appendChild?.(section);
  }

  techDrawerBody.appendChild?.(aiToolsTabPanel);

  // Append popovers to container
  container.appendChild?.(techDrawerEl);
  container.appendChild?.(seedPopoverEl);
  container.appendChild?.(infoDrawerEl);
  container.appendChild?.(savePopoverEl);

  function closeTechDrawer(restoreFocus = false): void {
    isTechDrawerOpen = false;
    if (techDrawerEl.style) {
      techDrawerEl.style.display = "none";
    }
    techDrawerEl.classList?.remove?.("open");
    techDrawerEl.setAttribute?.("aria-hidden", "true");
    techToggleBtn.setAttribute?.("aria-expanded", "false");
    techToggleBtn.classList?.remove?.("active");
    if (restoreFocus) restoreFocusTo(techToggleBtn);
  }

  function closeSeedPopover(restoreFocus = false): void {
    const opener = seedOpenerEl ?? seedToggleBtn;
    seedOpenerEl = null;
    isSeedPopoverOpen = false;
    hideSeedConfirm();
    seedInputDirty = false;
    seedInput.value = String(latestWorldSeed);
    if (seedPopoverEl.style) {
      seedPopoverEl.style.display = "none";
    }
    seedPopoverEl.classList?.remove?.("open");
    seedPopoverEl.setAttribute?.("aria-hidden", "true");
    seedToggleBtn.setAttribute?.("aria-expanded", "false");
    seedToggleBtn.classList?.remove?.("active");
    if (restoreFocus) restoreFocusTo(opener, infoToggleBtn);
  }

  function closeInfoDrawer(restoreFocus = false): void {
    isInfoDrawerOpen = false;
    if (infoDrawerEl.style) {
      infoDrawerEl.style.display = "none";
    }
    infoDrawerEl.classList?.remove?.("open");
    infoDrawerEl.setAttribute?.("aria-hidden", "true");
    infoToggleBtn.setAttribute?.("aria-expanded", "false");
    infoToggleBtn.classList?.remove?.("active");
    if (restoreFocus) restoreFocusTo(infoToggleBtn);
  }

  function openSeedPopover(opener: HTMLElement = seedToggleBtn): void {
    seedOpenerEl = opener;
    isSeedPopoverOpen = true;
    hideSeedConfirm();
    if (!seedInputDirty || seedInput.value === "") {
      seedInput.value = String(latestWorldSeed);
    }
    if (seedPopoverEl.style) {
      seedPopoverEl.style.display = "";
    }
    seedPopoverEl.classList?.add?.("open");
    seedPopoverEl.setAttribute?.("aria-hidden", "false");
    seedToggleBtn.setAttribute?.("aria-expanded", "true");
    if (isTechDrawerOpen) closeTechDrawer();
    if (isInfoDrawerOpen) closeInfoDrawer();
    if (isSavePopoverOpen) closeSavePopover();
    seedToggleBtn.classList?.add?.("active");
    seedInput.focus?.();
  }

  function closeSavePopover(restoreFocus = false): void {
    const opener = saveOpenerEl ?? saveToggleBtn;
    saveOpenerEl = null;
    isSavePopoverOpen = false;
    if (savePopoverEl.style) {
      savePopoverEl.style.display = "none";
    }
    savePopoverEl.classList?.remove?.("open");
    savePopoverEl.setAttribute?.("aria-hidden", "true");
    saveToggleBtn.setAttribute?.("aria-expanded", "false");
    saveToggleBtn.classList?.remove?.("active");
    if (restoreFocus) restoreFocusTo(opener, infoToggleBtn);
  }

  function openSavePopover(opener: HTMLElement = saveToggleBtn): void {
    saveOpenerEl = opener;
    isSavePopoverOpen = true;
    if (savePopoverEl.style) {
      savePopoverEl.style.display = "";
    }
    savePopoverEl.classList?.add?.("open");
    savePopoverEl.setAttribute?.("aria-hidden", "false");
    saveToggleBtn.setAttribute?.("aria-expanded", "true");
    if (isTechDrawerOpen) closeTechDrawer();
    if (isSeedPopoverOpen) closeSeedPopover();
    if (isInfoDrawerOpen) closeInfoDrawer();
    saveToggleBtn.classList?.add?.("active");
    saveNowBtn.focus?.();
  }

  function applyXRayActive(active: boolean): void {
    isXRayActive = active;
    xrayBtn.setAttribute?.("aria-pressed", active ? "true" : "false");
    xrayBtn.setAttribute?.("data-active", active ? "true" : "false");
    infoXrayBtn.setAttribute?.("aria-pressed", active ? "true" : "false");
    infoXrayBtn.setAttribute?.("data-active", active ? "true" : "false");
    xrayBtn.classList?.toggle?.("active", active);
    infoXrayBtn.classList?.toggle?.("active", active);
  }

  function applyMutedState(muted: boolean): void {
    isMutedState = muted;
    const label = muted ? "ミュート" : "音声";
    muteBtn.textContent = label;
    muteBtn.setAttribute?.("aria-pressed", muted ? "true" : "false");
    muteBtn.setAttribute?.("data-muted", muted ? "true" : "false");
    infoMuteBtn.textContent = label;
    infoMuteBtn.setAttribute?.("aria-pressed", muted ? "true" : "false");
    infoMuteBtn.setAttribute?.("data-muted", muted ? "true" : "false");
    muteBtn.classList?.toggle?.("active", muted);
    infoMuteBtn.classList?.toggle?.("active", muted);
  }

  function setActiveSpeedButton(_parent: HTMLElement, speed: SpeedValue): void {
    speedButtonList.forEach((btn, idx) => {
      const isMatch = SPEEDS[idx] === speed;
      btn.classList?.toggle?.("active", isMatch);
      btn.setAttribute?.("aria-pressed", isMatch ? "true" : "false");
    });
  }

  function countUnlockableTechs(world: WorldState): number {
    const unlockedTechs = new Set(world.unlockedTechs || []);
    let count = 0;
    for (const [techId, tech] of Object.entries(TECH_CATALOG)) {
      if (!unlockedTechs.has(techId) && (world.researchPoints ?? 0) >= tech.cost) {
        const missingPrereqs = getMissingPrerequisites(world, techId as TechId);
        const missingDeliveries = getMissingDeliveries(world, techId as TechId);
        if (missingPrereqs.length === 0 && missingDeliveries.length === 0) {
          count++;
        }
      }
    }
    return count;
  }

  function handleOutsideClick(event: MouseEvent): void {
    const target = event.target as Node;

    if (
      isTechDrawerOpen &&
      target !== techDrawerEl &&
      !techDrawerEl.contains?.(target) &&
      target !== techToggleBtn &&
      !techToggleBtn.contains?.(target)
    ) {
      closeTechDrawer();
    }

    if (
      isSeedPopoverOpen &&
      target !== seedPopoverEl &&
      !seedPopoverEl.contains?.(target) &&
      target !== seedToggleBtn &&
      !seedToggleBtn.contains?.(target)
    ) {
      closeSeedPopover();
    }

    if (
      isInfoDrawerOpen &&
      target !== infoDrawerEl &&
      !infoDrawerEl.contains?.(target) &&
      target !== infoToggleBtn &&
      !infoToggleBtn.contains?.(target)
    ) {
      closeInfoDrawer();
    }

    if (
      isSavePopoverOpen &&
      target !== savePopoverEl &&
      !savePopoverEl.contains?.(target) &&
      target !== saveToggleBtn &&
      !saveToggleBtn.contains?.(target)
    ) {
      closeSavePopover();
    }
  }

  function getActivePopoverDialog(): HTMLElement | null {
    if (isTechDrawerOpen) return techDrawerEl;
    if (isSeedPopoverOpen) return seedPopoverEl;
    if (isInfoDrawerOpen) return infoDrawerEl;
    if (isSavePopoverOpen) return savePopoverEl;
    return null;
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      if (isTechDrawerOpen) closeTechDrawer(true);
      if (isSeedPopoverOpen) closeSeedPopover(true);
      if (isInfoDrawerOpen) closeInfoDrawer(true);
      if (isSavePopoverOpen) closeSavePopover(true);
      return;
    }
    if (event.key === "Tab") {
      const activeDialog = getActivePopoverDialog();
      if (!activeDialog) return;
      const focusables = getFocusableElements(activeDialog);
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const activeEl = doc.activeElement as HTMLElement | null;
      const inside = activeEl ? activeDialog.contains?.(activeEl) : false;
      if (event.shiftKey) {
        if (!inside || activeEl === first) {
          event.preventDefault?.();
          last.focus?.();
        }
      } else if (!inside || activeEl === last) {
        event.preventDefault?.();
        first.focus?.();
      }
    }
  }

  doc.addEventListener?.("click", handleOutsideClick);
  doc.addEventListener?.("keydown", handleKeyDown);

  techToggleBtn.addEventListener?.("click", () => {
    isTechDrawerOpen = !isTechDrawerOpen;
    if (techDrawerEl.style) {
      techDrawerEl.style.display = isTechDrawerOpen ? "" : "none";
    }
    techDrawerEl.classList?.toggle?.("open", isTechDrawerOpen);
    techDrawerEl.setAttribute?.("aria-hidden", isTechDrawerOpen ? "false" : "true");
    techToggleBtn.setAttribute?.("aria-expanded", isTechDrawerOpen ? "true" : "false");

    if (isSeedPopoverOpen) closeSeedPopover();
    if (isInfoDrawerOpen) closeInfoDrawer();
    if (isSavePopoverOpen) closeSavePopover();

    techToggleBtn.classList?.toggle?.("active", isTechDrawerOpen);
    if (isTechDrawerOpen) {
      const activeTab =
        factoryTabBtn.getAttribute?.("aria-selected") === "true" ? factoryTabBtn : aiToolsTabBtn;
      activeTab.focus?.();
    }
  });

  seedToggleBtn.addEventListener?.("click", () => {
    if (isSeedPopoverOpen) {
      closeSeedPopover();
    } else {
      openSeedPopover(seedToggleBtn);
    }
  });

  infoToggleBtn.addEventListener?.("click", () => {
    isInfoDrawerOpen = !isInfoDrawerOpen;
    if (infoDrawerEl.style) {
      infoDrawerEl.style.display = isInfoDrawerOpen ? "" : "none";
    }
    infoDrawerEl.classList?.toggle?.("open", isInfoDrawerOpen);
    infoDrawerEl.setAttribute?.("aria-hidden", isInfoDrawerOpen ? "false" : "true");
    infoToggleBtn.setAttribute?.("aria-expanded", isInfoDrawerOpen ? "true" : "false");

    if (isTechDrawerOpen) closeTechDrawer();
    if (isSeedPopoverOpen) closeSeedPopover();
    if (isSavePopoverOpen) closeSavePopover();

    infoToggleBtn.classList?.toggle?.("active", isInfoDrawerOpen);
    if (isInfoDrawerOpen) {
      infoCloseBtn.focus?.();
    }
  });

  saveToggleBtn.addEventListener?.("click", () => {
    if (isSavePopoverOpen) {
      closeSavePopover();
    } else {
      openSavePopover(saveToggleBtn);
    }
  });

  return {
    setXRayActive(active: boolean): void {
      applyXRayActive(active);
    },

    setMuted(muted: boolean): void {
      applyMutedState(muted);
    },

    setBestSpm(bestSpm: number): void {
      const normalized = Number.isFinite(bestSpm) ? Math.max(0, Math.round(bestSpm * 10) / 10) : 0;
      const text = `このシード最高 SPM: ${normalized}`;
      bestSpmEl.textContent = text;
      rankEl.title = `工場評価ランク (${text})`;
    },

    setSpeed(speed: number): void {
      const normalized: SpeedValue = SPEEDS.includes(speed as SpeedValue)
        ? (speed as SpeedValue)
        : 1;
      currentSpeed = normalized;
      setActiveSpeedButton(speedControlsEl, normalized);
    },

    update(world: WorldState): void {
      const summary = getFactorySummary(world);

      // Seed current value tracking
      latestWorldSeed = world.seed;
      seedCurrentEl.textContent = `現在のシード: ${world.seed}`;
      if (!isSeedPopoverOpen && !seedInputDirty) {
        seedInput.value = String(world.seed);
      }

      // IPM / SPM & Rank
      const spmText = `IPM:${summary.totalIpm} SPM:${summary.spm}`;
      spmEl.textContent = spmText;
      infoContentSpm.textContent = spmText;
      const rankLabel = `ランク:${formatRankLabel(summary.endgameRank)}`;
      rankEl.textContent = rankLabel;
      rankEl.setAttribute?.("data-rank", summary.endgameRank);
      infoContentRank.textContent = rankLabel;

      // Power gauge bar + text
      const { supplyKw, demandKw, powerRatio } = summary.power;
      const powerPct = Math.round(powerRatio * 100);
      const fillPct = Math.max(0, Math.min(100, powerPct));
      const isPowerWarning = powerRatio < 1;
      if (powerFillEl.style) {
        powerFillEl.style.width = `${fillPct}%`;
      }
      powerTextEl.textContent = `電力:${supplyKw}/${demandKw}kW (${powerPct}%)`;
      powerEl.title = `電力供給 ${supplyKw}kW / 需要 ${demandKw}kW (${powerPct}%)`;
      powerEl.setAttribute?.("data-power-warning", isPowerWarning ? "true" : "false");
      powerEl.classList?.toggle?.("warning", isPowerWarning);
      infoContentPower.textContent = `電力：${supplyKw}kW / ${demandKw}kW (${powerPct}%)`;

      // Stockpile chips (4 primary materials)
      const sp = summary.stockpile ?? {};
      for (const mat of PRIMARY_STOCKPILE_MATERIALS) {
        const countElForMat = stockpileCountMap[mat];
        if (countElForMat) {
          countElForMat.textContent = String(sp[mat] ?? 0);
        }
      }
      const stockpileText = `資材 鉄板:${sp.iron_plate ?? 0} 銅板:${sp.copper_plate ?? 0} 歯車:${sp.iron_gear ?? 0} 銅線:${sp.copper_wire ?? 0}`;
      stockpileEl.title = stockpileText;
      infoContentStockpile.textContent = stockpileText;

      // Building counts
      const countsText = `稼働/故障:${summary.activeCount}/${summary.faultedCount}`;
      countEl.textContent = countsText;
      infoContentBuildings.textContent = `稼働/故障：${summary.activeCount} / ${summary.faultedCount}`;

      // Bulk repair button (only when faultedCount > 0)
      if (repairAllBtn.style) {
        repairAllBtn.style.display = summary.faultedCount > 0 ? "" : "none";
      }
      if (summary.faultedCount > 0) {
        repairAllBtn.textContent = `一括修理 (${summary.faultedCount})`;
        const totalCost: Partial<Record<MaterialId, number>> = {};
        for (const b of Object.values(world.buildings)) {
          if (!b.faulted) continue;
          const bCost = getRepairCost(b.type, b.variantId, b.upgradeLevel);
          for (const [mat, amt] of Object.entries(bCost)) {
            if (typeof amt === "number" && amt > 0) {
              const matId = mat as MaterialId;
              totalCost[matId] = (totalCost[matId] ?? 0) + amt;
            }
          }
        }
        const costParts = Object.entries(totalCost)
          .filter(([, amt]) => typeof amt === "number" && amt > 0)
          .map(([mat, amt]) => `${MATERIAL_CATALOG[mat as MaterialId]?.nameJa ?? mat}×${amt}`);
        repairAllBtn.title =
          costParts.length > 0
            ? `故障した施設をすべて修理 (必要資材: ${costParts.join(" ")})`
            : "故障した施設をすべて修理";
      } else {
        repairAllBtn.title = "故障した施設をすべて修理";
      }

      // Research points
      rpEl.textContent = `RP:${summary.researchPoints}`;
      infoContentRp.textContent = `RP:${summary.researchPoints}`;

      // Info drawer tutorial section (kept complete for mobile)
      const tutorialProg = getTutorialProgress(world);
      if (tutorialProg.phase === 0) {
        infoContentTutorial.textContent = "チュートリアル：未開始";
      } else {
        const phaseLabel = `Phase ${tutorialProg.phase}`;
        if (tutorialProg.currentStep) {
          infoContentTutorial.textContent = `チュートリアル：${phaseLabel} - ${tutorialProg.currentStep.titleJa}`;
        } else if (tutorialProg.isComplete) {
          infoContentTutorial.textContent = `チュートリアル：${phaseLabel} 完了`;
        } else {
          infoContentTutorial.textContent = `チュートリアル：${phaseLabel}`;
        }
      }

      // Update tech tree cards non-destructively (keep unlocked visible with "済" badge)
      const unlockedTechs = new Set(world.unlockedTechs || []);
      const totalBaseTechs = Object.keys(TECH_CATALOG).length;
      const unlockedBaseTechCount = Object.keys(TECH_CATALOG).filter((id) => unlockedTechs.has(id)).length;
      const techProgressPct =
        totalBaseTechs > 0
          ? Math.max(0, Math.min(100, Math.round((unlockedBaseTechCount / totalBaseTechs) * 100)))
          : 0;
      factoryTechStatusTextEl.textContent = `研究ポイント: ${summary.researchPoints} RP · 解放済み ${unlockedBaseTechCount}/${totalBaseTechs}`;
      if (factoryTechFillEl.style) {
        factoryTechFillEl.style.width = `${techProgressPct}%`;
      }
      if (techToggleBtn.style) {
        techToggleBtn.style.display = "";
      }

      for (const techId of Object.keys(TECH_CATALOG)) {
        const refs = techButtonMap[techId];
        const tech = TECH_CATALOG[techId];
        if (!refs || !tech) continue;

        const { btn, titleEl, statusEl, costEl, descEl, deliveryRows } = refs;
        const cost = tech.cost;
        const isUnlocked = unlockedTechs.has(techId);
        const missingPrereqs = getMissingPrerequisites(world, techId as TechId);
        const missingDeliveries = getMissingDeliveries(world, techId as TechId);

        titleEl.textContent = tech.nameJa;
        descEl.textContent = tech.description;

        // Update required delivery progress bars regardless of state
        for (const row of deliveryRows) {
          const delivered = world.delivered?.[row.material] ?? 0;
          const pct = row.required > 0
            ? Math.max(0, Math.min(100, Math.round((delivered / row.required) * 100)))
            : 100;
          const matName = MATERIAL_CATALOG[row.material]?.nameJa ?? row.material;
          row.labelEl.textContent = `${matName} ${delivered}/${row.required}`;
          if (row.fillEl.style) {
            row.fillEl.style.width = `${pct}%`;
          }
        }

        if (btn.style) {
          btn.style.display = "";
        }

        if (isUnlocked) {
          btn.disabled = true;
          btn.setAttribute?.("data-unlocked", "true");
          btn.setAttribute?.("data-unlockable", "false");
          statusEl.textContent = "済";
          costEl.textContent = `解放済み (${cost}RP)`;
          btn.title = `${tech.nameJa} - 解放済み`;
        } else if (missingPrereqs.length > 0) {
          btn.disabled = true;
          btn.setAttribute?.("data-unlocked", "false");
          btn.setAttribute?.("data-unlockable", "false");
          const prereqLabels = missingPrereqs.map((p) => TECH_CATALOG[p]?.nameJa ?? p).join(", ");
          statusEl.textContent = "要前提";
          costEl.textContent = `${cost}RP · 要:${prereqLabels}`;
          btn.title = `${tech.nameJa} - 前提技術：${prereqLabels}（未解放）`;
        } else if (missingDeliveries.length > 0) {
          btn.disabled = true;
          btn.setAttribute?.("data-unlocked", "false");
          btn.setAttribute?.("data-unlockable", "false");
          const deliveryLabels = missingDeliveries
            .map((d) => `${MATERIAL_CATALOG[d.material]?.nameJa ?? d.material} ${d.delivered}/${d.required}`)
            .join(", ");
          statusEl.textContent = "要納品";
          costEl.textContent = `${cost}RP · 要納品:${deliveryLabels}`;
          btn.title = `${tech.nameJa} - 納品条件未達成：${deliveryLabels}`;
        } else if ((world.researchPoints ?? 0) < cost) {
          btn.disabled = true;
          btn.setAttribute?.("data-unlocked", "false");
          btn.setAttribute?.("data-unlockable", "false");
          statusEl.textContent = "RP不足";
          costEl.textContent = `${cost}RP (現在:${world.researchPoints ?? 0})`;
          btn.title = `${tech.nameJa} - RP コスト：${cost}（現在：${world.researchPoints ?? 0}）`;
        } else {
          btn.disabled = false;
          btn.setAttribute?.("data-unlocked", "false");
          btn.setAttribute?.("data-unlockable", "true");
          statusEl.textContent = "解放可";
          costEl.textContent = `${cost}RP`;
          btn.title = `${tech.nameJa} - RP コスト：${cost}`;
        }
      }

      // Update endless research cards
      for (const entry of ENDLESS_TECH_ENTRIES) {
        const mapped = endlessButtonMap[entry.id];
        if (!mapped) continue;
        const { btn, titleEl, statusEl, costEl, descEl } = mapped;
        const level = getEndlessResearchLevel(world, entry.id);
        const cost = getEndlessResearchCost(world, entry.id);
        const missingPrereqs = getMissingPrerequisites(world, entry.id);

        if (btn.style) {
          btn.style.display = "";
        }
        btn.setAttribute?.("data-level", String(level));
        btn.setAttribute?.("data-unlocked", "false");
        titleEl.textContent = `${entry.nameJa} Lv.${level}`;
        descEl.textContent = entry.description;

        if (missingPrereqs.length > 0) {
          btn.disabled = true;
          btn.setAttribute?.("data-unlockable", "false");
          const prereqLabels = missingPrereqs.map((p) => TECH_CATALOG[p]?.nameJa ?? p).join(", ");
          statusEl.textContent = "要前提";
          costEl.textContent = `${cost}RP · 要:${prereqLabels}`;
          btn.title = `${entry.nameJa} Lv.${level} - 前提技術：${prereqLabels}（未解放）`;
        } else if ((world.researchPoints ?? 0) < cost) {
          btn.disabled = true;
          btn.setAttribute?.("data-unlockable", "false");
          statusEl.textContent = "RP不足";
          costEl.textContent = `${cost}RP (現在:${world.researchPoints ?? 0})`;
          btn.title = `${entry.nameJa} Lv.${level} → Lv.${level + 1} - RP コスト：${cost}（現在：${world.researchPoints ?? 0}）`;
        } else {
          btn.disabled = false;
          btn.setAttribute?.("data-unlockable", "true");
          statusEl.textContent = "研究可";
          costEl.textContent = `${cost}RP`;
          btn.title = `${entry.nameJa} Lv.${level} → Lv.${level + 1} - RP コスト：${cost}`;
        }
      }

      // Update AI tool expansion cards & AP gauge
      const caps = getAgentCapabilities(world);
      const apPct =
        caps.ap.max > 0 ? Math.max(0, Math.min(100, Math.round((caps.ap.current / caps.ap.max) * 100))) : 0;
      if (aiApGaugeFillEl.style) {
        aiApGaugeFillEl.style.width = `${apPct}%`;
      }
      const nextApSeconds = (caps.ap.nextApInTicks / TICKS_PER_SECOND).toFixed(1);
      const nextApLabel =
        caps.ap.nextApInTicks > 0 ? `次回復 ${nextApSeconds}秒` : "満タン";
      const zeroApLabel = hasToolNode(world, "tool_auto_repair")
        ? " · 軽量操作無料枠あり"
        : "";
      aiApTextEl.textContent = `AP: ${caps.ap.current}/${caps.ap.max} (+${caps.ap.regenPerMinute}/分 · ${nextApLabel}${zeroApLabel})`;

      for (const nodeId of TOOL_NODE_ORDER) {
        const mapped = aiToolButtonMap[nodeId];
        const node = TOOL_NODE_CATALOG[nodeId];
        if (!mapped || !node) continue;

        const { btn, titleEl, statusEl, costEl, descEl } = mapped;
        const isUnlocked = hasToolNode(world, nodeId);
        const missingPrereqs = node.prerequisites.filter((p) => !hasToolNode(world, p));
        const hasRp = (world.researchPoints ?? 0) >= node.rpCost;
        const missingMats = Object.entries(node.stockpileCost)
          .filter(([mat, req]) => typeof req === "number" && req > 0 && (world.stockpile?.[mat as MaterialId] ?? 0) < req)
          .map(([mat, req]) => `${MATERIAL_CATALOG[mat as MaterialId]?.nameJa ?? mat} ${world.stockpile?.[mat as MaterialId] ?? 0}/${req}`);
        const costText = formatToolStockpileCostText(node.stockpileCost);

        titleEl.textContent = node.nameJa;
        descEl.textContent = node.descriptionJa;

        if (isUnlocked) {
          btn.disabled = true;
          btn.setAttribute?.("data-unlocked", "true");
          btn.setAttribute?.("data-unlockable", "false");
          statusEl.textContent = "済";
          costEl.textContent = `解放済み (${node.rpCost}RP · ${costText})`;
        } else if (missingPrereqs.length > 0) {
          btn.disabled = true;
          btn.setAttribute?.("data-unlocked", "false");
          btn.setAttribute?.("data-unlockable", "false");
          const prereqLabels = missingPrereqs
            .map((p) => TOOL_NODE_CATALOG[p]?.nameJa ?? p)
            .join(", ");
          statusEl.textContent = "要前提";
          costEl.textContent = `${node.rpCost}RP · ${costText} / 要:${prereqLabels}`;
        } else if (!hasRp) {
          btn.disabled = true;
          btn.setAttribute?.("data-unlocked", "false");
          btn.setAttribute?.("data-unlockable", "false");
          statusEl.textContent = "RP不足";
          costEl.textContent = `${node.rpCost}RP (現在:${world.researchPoints ?? 0}) · ${costText}`;
        } else if (missingMats.length > 0) {
          btn.disabled = true;
          btn.setAttribute?.("data-unlocked", "false");
          btn.setAttribute?.("data-unlockable", "false");
          statusEl.textContent = "資材不足";
          costEl.textContent = `${node.rpCost}RP · 不足:${missingMats.join(" ")}`;
        } else {
          btn.disabled = false;
          btn.setAttribute?.("data-unlocked", "false");
          btn.setAttribute?.("data-unlockable", "true");
          statusEl.textContent = "解放可";
          costEl.textContent = `${node.rpCost}RP · ${costText}`;
        }
      }

      // Unlockable badge (base techs only)
      const unlockableCount = countUnlockableTechs(world);
      if (unlockableCount > 0) {
        techBadge.textContent = String(unlockableCount);
        if (techBadge.style) {
          techBadge.style.display = "";
        }
        techToggleBtn.classList?.add?.("has-unlockable");
      } else {
        if (techBadge.style) {
          techBadge.style.display = "none";
        }
        techToggleBtn.classList?.remove?.("has-unlockable");
      }

      // Info drawer tech section
      const unlockedCount = unlockedTechs.size;
      const totalTechs = Object.keys(TECH_CATALOG).length;
      if (unlockedCount === 0) {
        infoContentTech.textContent = "研究：未開始";
      } else if (unlockedCount === totalTechs) {
        infoContentTech.textContent = "研究：全解放";
      } else {
        infoContentTech.textContent = `研究：${unlockedCount}/${totalTechs}`;
      }

      // Info drawer quests section
      const activeQuests = getActiveQuests(world);
      if (activeQuests.length === 0) {
        infoContentQuests.textContent = "納品リクエスト：なし";
      } else {
        const questLabels: string[] = [];
        for (const quest of activeQuests) {
          const progress = getQuestProgress(quest);
          const parts: string[] = [];
          for (const [material, prog] of Object.entries(progress)) {
            const matEntry = MATERIAL_CATALOG[material as MaterialId];
            const matName = matEntry ? matEntry.nameJa : material;
            parts.push(`${matName} ${prog.current}/${prog.target}`);
          }
          const remainingTicks = Math.max(0, QUEST_DURATION_TICKS - (world.tick - quest.startedAtTick));
          questLabels.push(`[${parts.join(", ")} 残り${Math.ceil(remainingTicks / TICKS_PER_MINUTE)}分]`);
        }
        infoContentQuests.textContent = `納品リクエスト：${questLabels.join(", ")}`;
      }
    },

    destroy(): void {
      doc.removeEventListener?.("click", handleOutsideClick);
      doc.removeEventListener?.("keydown", handleKeyDown);
      closeTechDrawer();
      closeSeedPopover();
      closeInfoDrawer();
      closeSavePopover();

      if (hudEl.parentNode === container) {
        container.removeChild?.(hudEl);
      } else {
        hudEl.remove?.();
      }
      if (techDrawerEl.parentNode === container) {
        container.removeChild?.(techDrawerEl);
      } else {
        techDrawerEl.remove?.();
      }
      if (seedPopoverEl.parentNode === container) {
        container.removeChild?.(seedPopoverEl);
      } else {
        seedPopoverEl.remove?.();
      }
      if (infoDrawerEl.parentNode === container) {
        container.removeChild?.(infoDrawerEl);
      } else {
        infoDrawerEl.remove?.();
      }
      if (savePopoverEl.parentNode === container) {
        container.removeChild?.(savePopoverEl);
      } else {
        savePopoverEl.remove?.();
      }
    },
  };
}
