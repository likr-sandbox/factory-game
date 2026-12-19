// Japanese building inspector panel with icon previews, meters, chip controls, and action buttons
// Pure TypeScript - DOM elements via container.ownerDocument only, ZERO Phaser dependencies

import type {
  WorldState,
  BuildingState,
  BuildingVariantId,
  OutputSplitMode,
  RecipeId,
  MaterialId,
  UndergroundMode,
  UpgradeLevel,
  ResourceDeposit,
  Direction,
} from "../sim/types";
import {
  RECIPE_CATALOG,
  MATERIAL_CATALOG,
  MINING_INTERVAL,
  COAL_FUEL_TICKS,
  getBeltCapacity,
  getBeltMoveInterval,
  getRepairCost,
  getUndergroundRange,
} from "../sim/catalog";
import { resolveBuildingAt } from "../sim/actions";
import {
  type BuildingVariantDef,
  findVariantDef,
  getBuildingFootprint,
  getFootprintTiles,
  isSteamTurbineLakeside,
  normalizeVariantId,
  supportsOutputSplit,
} from "../sim/variants";
import {
  MAX_UPGRADE_LEVEL,
  formatUpgradeEffectSummaryJa,
  getBuildingUpgradeLevel,
  getEffectiveActivePowerKw,
  getEffectiveFuelBurnMultiplier,
  getEffectivePowerSupplyKw,
  getEffectiveRecycleExtractInterval,
  getEffectiveSensorClampRatio,
  getEffectiveSensorHeatFactor,
  getEffectiveSensorRange,
  getEffectiveSpeedMultiplier,
  getUpgradeStepCost,
  isBuildingUpgradeable,
} from "../sim/upgrades";
import { TICKS_PER_SECOND } from "../sim/constants";
import { getHubEvolutionStage, isRecipeUnlocked } from "../sim/progression";
import { getBuildingUtilization } from "../sim/utilization";
import {
  OVERLOAD_THRESHOLD,
  SENSOR_MIN_POWER_RATIO,
  SENSOR_HIGH_LOAD_ALERT_RATIO,
  SENSOR_NORMAL_CLAMP_RATIO,
  SENSOR_LOW_DEPOSIT_RATIO,
  JAM_ALERT_THRESHOLD,
  RECYCLER_CRAFT_TICKS,
  getSensorProtectionInfo,
} from "../sim/reliability";
import {
  createBuildingIconCanvas,
  createMaterialIconCanvas,
  createWrenchSvg,
  formatEffectiveRecipeSummary,
  getBuildingDisplayName,
  getVariantDisplayName,
} from "./iconHelpers";

export interface InspectorCallbacks {
  onRepair: (x: number, y: number) => void;
  onSetRecipe: (x: number, y: number, recipeId: RecipeId) => void;
  onSetFilter?: (x: number, y: number, material: MaterialId | null) => void;
  onSetUndergroundMode?: (x: number, y: number, mode: UndergroundMode) => void;
  onSetOutputSplit?: (x: number, y: number, mode: OutputSplitMode) => void;
  onUpgrade?: (x: number, y: number) => void;
  onRotate?: (x: number, y: number) => void;
  onEyedrop?: (x: number, y: number) => void;
  onDemolish?: (x: number, y: number) => void;
  onClose?: () => void;
}

export interface InspectorHandle {
  update: (world: WorldState, coord: { x: number; y: number } | null) => void;
  destroy: () => void;
}

const LABELS = {
  repair: "修理",
  recipe: "レシピ選択",
  filter: "フィルター素材",
  underground: "接続方向",
  outputSplit: "出力ポート分配",
  sensor: "センサー監視",
  none: "施設なし",
  faulted: "(故障)",
  noneChip: "なし",
};

function getRecipePowerKw(
  recipeId: RecipeId,
  buildingType: "smelter" | "assembler",
  variantId?: string,
  upgradeLevel?: UpgradeLevel
): number {
  return getEffectiveActivePowerKw({
    type: buildingType,
    variantId: normalizeVariantId(variantId),
    recipeId,
    upgradeLevel,
  });
}

function formatMaterialCostText(cost: Partial<Record<MaterialId, number>>): string {
  const parts = Object.entries(cost)
    .filter(([, amt]) => typeof amt === "number" && amt > 0)
    .map(([mat, amt]) => `${MATERIAL_CATALOG[mat as MaterialId]?.nameJa ?? mat}×${amt}`);
  return parts.length > 0 ? parts.join(" ") : "資材不要";
}

function formatRepairCostText(
  type: BuildingState["type"],
  variantId?: string,
  upgradeLevel?: UpgradeLevel
): string {
  return formatMaterialCostText(getRepairCost(type, variantId, upgradeLevel));
}

const ACTIVE_MACHINE_TYPES = new Set(["miner", "smelter", "assembler", "recycler"]);

function setDisplay(el: HTMLElement, value: string): void {
  if (el.style) {
    el.style.display = value;
  }
}

function setButtonActive(btn: HTMLButtonElement, baseClass: string, active: boolean): void {
  if (btn.classList && typeof btn.classList.toggle === "function") {
    btn.classList.toggle("active", active);
  } else {
    btn.className = active ? `${baseClass} active` : baseClass;
  }
  btn.setAttribute?.("aria-pressed", active ? "true" : "false");
}

function setLedStatus(led: HTMLElement, status: "ok" | "warn" | "fault"): void {
  led.className = `inspector-led ${status}`;
  led.setAttribute?.("data-status", status);
  const label =
    status === "fault" ? "状態: 故障" : status === "warn" ? "状態: 警告" : "状態: 正常";
  led.setAttribute?.("aria-label", label);
}

function clearElementChildren(el: HTMLElement): void {
  if (Array.isArray((el as unknown as { children?: unknown[] }).children)) {
    while ((el as unknown as { children: HTMLElement[] }).children.length > 0) {
      const child = (el as unknown as { children: HTMLElement[] }).children[0];
      if (child && typeof el.removeChild === "function") {
        el.removeChild(child);
      } else {
        break;
      }
    }
  }
  if ("innerHTML" in el) {
    try {
      el.innerHTML = "";
    } catch {
      // Ignore read-only stub innerHTML
    }
  }
}

export function createInspector(
  container: HTMLElement,
  callbacks: InspectorCallbacks
): InspectorHandle {
  const doc = container.ownerDocument;
  const panel = doc.createElement("div");
  panel.className = "inspector-panel";
  panel.setAttribute?.("role", "region");
  panel.setAttribute?.("aria-label", "施設インスペクタ");

  // Header (.inspector-header)
  const header = doc.createElement("div");
  header.className = "inspector-header";
  panel.appendChild(header);

  const titleGroup = doc.createElement("div");
  titleGroup.className = "inspector-title-group";
  header.appendChild(titleGroup);

  const iconSlot = doc.createElement("span");
  iconSlot.className = "inspector-icon-slot";
  titleGroup.appendChild(iconSlot);
  let currentIconCanvas: HTMLCanvasElement | null = null;
  let lastIconKey: string | null = null;

  const titleStack = doc.createElement("div");
  titleStack.className = "inspector-title-stack";
  titleGroup.appendChild(titleStack);

  const titleEl = doc.createElement("span");
  titleEl.className = "inspector-title";
  titleEl.textContent = "インスペクタ";
  titleStack.appendChild(titleEl);

  const metaRow = doc.createElement("div");
  metaRow.className = "inspector-meta-row";
  titleStack.appendChild(metaRow);

  const coordEl = doc.createElement("span");
  coordEl.className = "inspector-coord";
  setDisplay(coordEl, "none");
  metaRow.appendChild(coordEl);

  const dirBadgeEl = doc.createElement("span");
  dirBadgeEl.className = "inspector-dir-badge";
  setDisplay(dirBadgeEl, "none");
  metaRow.appendChild(dirBadgeEl);

  const footprintBadgeEl = doc.createElement("span");
  footprintBadgeEl.className = "inspector-footprint";
  footprintBadgeEl.setAttribute?.("data-testid", "inspector-footprint");
  setDisplay(footprintBadgeEl, "none");
  metaRow.appendChild(footprintBadgeEl);

  const levelBadgeEl = doc.createElement("span");
  levelBadgeEl.className = "inspector-level-badge";
  levelBadgeEl.setAttribute?.("data-testid", "inspector-level-badge");
  levelBadgeEl.setAttribute?.("data-level", "1");
  setDisplay(levelBadgeEl, "none");
  metaRow.appendChild(levelBadgeEl);

  const ledEl = doc.createElement("span");
  ledEl.className = "inspector-led ok";
  ledEl.setAttribute?.("data-testid", "inspector-led");
  ledEl.setAttribute?.("data-status", "ok");
  ledEl.setAttribute?.("aria-label", "状態: 正常");
  setDisplay(ledEl, "none");
  header.appendChild(ledEl);

  const closeBtn = doc.createElement("button") as HTMLButtonElement;
  closeBtn.type = "button";
  closeBtn.className = "popover-close-btn inspector-close-btn";
  closeBtn.setAttribute?.("data-testid", "inspector-close-btn");
  closeBtn.setAttribute?.("aria-label", "インスペクタを閉じる");
  closeBtn.textContent = "×";
  closeBtn.addEventListener?.("click", () => callbacks.onClose?.());
  header.appendChild(closeBtn);

  // Scrollable body (.inspector-body)
  const body = doc.createElement("div");
  body.className = "inspector-body";
  panel.appendChild(body);

  // Pinned footer (.inspector-footer)
  const footer = doc.createElement("div");
  footer.className = "inspector-footer";
  setDisplay(footer, "none");
  panel.appendChild(footer);

  container.appendChild(panel);

  // Summary info readout (.inspector-info)
  const infoDiv = doc.createElement("div");
  infoDiv.className = "inspector-info";
  body.appendChild(infoDiv);

  // 600-tick rolling utilization readout (.inspector-utilization)
  const utilizationDiv = doc.createElement("div");
  utilizationDiv.className = "inspector-utilization";
  utilizationDiv.setAttribute?.("data-testid", "inspector-utilization");
  utilizationDiv.setAttribute?.("data-util-state", "idle");
  setDisplay(utilizationDiv, "none");
  const utilizationRateEl = doc.createElement("div");
  utilizationRateEl.className = "inspector-utilization-rate";
  const utilizationOutputEl = doc.createElement("div");
  utilizationOutputEl.className = "inspector-utilization-output";
  utilizationDiv.appendChild(utilizationRateEl);
  utilizationDiv.appendChild(utilizationOutputEl);
  body.appendChild(utilizationDiv);

  // Deposit text readout (.inspector-deposit-info, preserving data-testid contract)
  const depositInfo = doc.createElement("div");
  depositInfo.className = "inspector-deposit-info";
  depositInfo.setAttribute?.("data-testid", "inspector-deposit-info");
  setDisplay(depositInfo, "none");
  body.appendChild(depositInfo);

  // Deposit remaining bar (.inspector-meter > .inspector-deposit-bar)
  const depositMeter = doc.createElement("div");
  depositMeter.className = "inspector-meter";
  setDisplay(depositMeter, "none");
  const depositMeterLabelRow = doc.createElement("div");
  depositMeterLabelRow.className = "inspector-meter-label";
  const depositMeterTitle = doc.createElement("span");
  depositMeterTitle.textContent = "鉱脈残量";
  const depositMeterValue = doc.createElement("span");
  depositMeterLabelRow.appendChild(depositMeterTitle);
  depositMeterLabelRow.appendChild(depositMeterValue);
  const depositBar = doc.createElement("div");
  depositBar.className = "inspector-deposit-bar";
  depositBar.setAttribute?.("data-testid", "inspector-deposit-bar");
  depositBar.setAttribute?.("role", "progressbar");
  depositBar.setAttribute?.("aria-label", "鉱脈残量");
  const depositFill = doc.createElement("div");
  depositFill.className = "inspector-deposit-fill";
  depositBar.appendChild(depositFill);
  depositMeter.appendChild(depositMeterLabelRow);
  depositMeter.appendChild(depositBar);
  body.appendChild(depositMeter);

  // Input / Output buffers (.inspector-buffers)
  const buffersDiv = doc.createElement("div");
  buffersDiv.className = "inspector-buffers";
  buffersDiv.setAttribute?.("data-testid", "inspector-buffers");
  setDisplay(buffersDiv, "none");
  body.appendChild(buffersDiv);

  // Craft progress meter (.inspector-progress-bar)
  const craftMeter = doc.createElement("div");
  craftMeter.className = "inspector-meter";
  setDisplay(craftMeter, "none");
  const craftLabelRow = doc.createElement("div");
  craftLabelRow.className = "inspector-meter-label";
  const craftTitle = doc.createElement("span");
  craftTitle.textContent = "加工進捗";
  const craftValue = doc.createElement("span");
  craftLabelRow.appendChild(craftTitle);
  craftLabelRow.appendChild(craftValue);
  const craftBar = doc.createElement("div");
  craftBar.className = "inspector-progress-bar";
  craftBar.setAttribute?.("data-testid", "inspector-progress-bar");
  craftBar.setAttribute?.("role", "progressbar");
  craftBar.setAttribute?.("aria-label", "加工進捗");
  const craftFill = doc.createElement("div");
  craftFill.className = "inspector-progress-fill";
  craftBar.appendChild(craftFill);
  craftMeter.appendChild(craftLabelRow);
  craftMeter.appendChild(craftBar);
  body.appendChild(craftMeter);

  // Thermal Load meter (.inspector-load-bar) with 55% sensor threshold marker (.inspector-threshold-55)
  const threshold55Value = Math.round(OVERLOAD_THRESHOLD * SENSOR_NORMAL_CLAMP_RATIO);
  const loadMeter = doc.createElement("div");
  loadMeter.className = "inspector-meter";
  setDisplay(loadMeter, "none");
  const loadLabelRow = doc.createElement("div");
  loadLabelRow.className = "inspector-meter-label";
  const loadTitle = doc.createElement("span");
  loadTitle.textContent = "熱負荷 (センサー保護上限 55%)";
  const loadValue = doc.createElement("span");
  loadLabelRow.appendChild(loadTitle);
  loadLabelRow.appendChild(loadValue);
  const loadBar = doc.createElement("div");
  loadBar.className = "inspector-load-bar";
  loadBar.setAttribute?.("data-testid", "inspector-load-bar");
  loadBar.setAttribute?.("role", "progressbar");
  loadBar.setAttribute?.("aria-label", "熱負荷");
  const loadFill = doc.createElement("div");
  loadFill.className = "inspector-load-fill";
  const loadThresholdMarker = doc.createElement("div");
  loadThresholdMarker.className = "inspector-threshold-55";
  loadThresholdMarker.setAttribute?.("data-testid", "inspector-threshold-55");
  loadThresholdMarker.setAttribute?.("data-threshold", String(threshold55Value));
  loadThresholdMarker.setAttribute?.("data-max", String(OVERLOAD_THRESHOLD));
  loadThresholdMarker.setAttribute?.("aria-hidden", "true");
  loadThresholdMarker.title = "センサー保護上限 55%";
  loadBar.appendChild(loadFill);
  loadBar.appendChild(loadThresholdMarker);
  loadMeter.appendChild(loadLabelRow);
  loadMeter.appendChild(loadBar);
  body.appendChild(loadMeter);

  // Fuel remaining meter (.inspector-fuel-bar)
  const fuelMeter = doc.createElement("div");
  fuelMeter.className = "inspector-meter";
  setDisplay(fuelMeter, "none");
  const fuelLabelRow = doc.createElement("div");
  fuelLabelRow.className = "inspector-meter-label";
  const fuelTitle = doc.createElement("span");
  fuelTitle.textContent = "残り燃料";
  const fuelValue = doc.createElement("span");
  fuelLabelRow.appendChild(fuelTitle);
  fuelLabelRow.appendChild(fuelValue);
  const fuelBar = doc.createElement("div");
  fuelBar.className = "inspector-fuel-bar";
  fuelBar.setAttribute?.("data-testid", "inspector-fuel-bar");
  fuelBar.setAttribute?.("role", "progressbar");
  fuelBar.setAttribute?.("aria-label", "残り燃料");
  const fuelFill = doc.createElement("div");
  fuelFill.className = "inspector-fuel-fill";
  fuelBar.appendChild(fuelFill);
  fuelMeter.appendChild(fuelLabelRow);
  fuelMeter.appendChild(fuelBar);
  body.appendChild(fuelMeter);

  // Interactive chip selectors container (.inspector-chips)
  const chipsContainer = doc.createElement("div");
  chipsContainer.className = "inspector-chips";
  setDisplay(chipsContainer, "none");
  body.appendChild(chipsContainer);

  // Recipe chip section
  const recipeSection = doc.createElement("div");
  recipeSection.className = "inspector-chip-section";
  setDisplay(recipeSection, "none");
  const recipeLabel = doc.createElement("div");
  recipeLabel.className = "inspector-section-label";
  recipeLabel.textContent = LABELS.recipe;
  recipeSection.appendChild(recipeLabel);
  const recipeSpecEl = doc.createElement("div");
  recipeSpecEl.className = "inspector-recipe-spec";
  recipeSpecEl.setAttribute?.("data-testid", "inspector-recipe-spec");
  setDisplay(recipeSpecEl, "none");
  recipeSection.appendChild(recipeSpecEl);
  const recipeChipGroup = doc.createElement("div");
  recipeChipGroup.className = "inspector-chip-group";
  recipeChipGroup.setAttribute?.("data-testid", "inspector-recipe-chips");
  recipeSection.appendChild(recipeChipGroup);
  chipsContainer.appendChild(recipeSection);

  // Filter chip section (5x3 grid)
  const filterSection = doc.createElement("div");
  filterSection.className = "inspector-chip-section";
  setDisplay(filterSection, "none");
  const filterLabel = doc.createElement("div");
  filterLabel.className = "inspector-section-label";
  filterLabel.textContent = LABELS.filter;
  filterSection.appendChild(filterLabel);
  const filterChipGrid = doc.createElement("div");
  filterChipGrid.className = "inspector-chip-group filter-chip-grid";
  filterChipGrid.setAttribute?.("data-testid", "inspector-filter-chips");
  filterSection.appendChild(filterChipGrid);
  chipsContainer.appendChild(filterSection);

  // Underground mode chip section
  const undergroundSection = doc.createElement("div");
  undergroundSection.className = "inspector-chip-section";
  setDisplay(undergroundSection, "none");
  const undergroundLabel = doc.createElement("div");
  undergroundLabel.className = "inspector-section-label";
  undergroundLabel.textContent = LABELS.underground;
  undergroundSection.appendChild(undergroundLabel);
  const undergroundChipGroup = doc.createElement("div");
  undergroundChipGroup.className = "inspector-chip-group";
  undergroundChipGroup.setAttribute?.("data-testid", "inspector-underground-chips");
  undergroundSection.appendChild(undergroundChipGroup);
  chipsContainer.appendChild(undergroundSection);

  // Output split mode chip section (2x2 crafters: arc_smelter / press_assembler)
  const outputSplitSection = doc.createElement("div");
  outputSplitSection.className = "inspector-chip-section inspector-output-split";
  outputSplitSection.setAttribute?.("data-testid", "inspector-output-split");
  setDisplay(outputSplitSection, "none");
  const outputSplitLabel = doc.createElement("div");
  outputSplitLabel.className = "inspector-section-label";
  outputSplitLabel.textContent = LABELS.outputSplit;
  outputSplitSection.appendChild(outputSplitLabel);
  const outputSplitChipGroup = doc.createElement("div");
  outputSplitChipGroup.className = "inspector-chip-group";
  outputSplitChipGroup.setAttribute?.("data-testid", "inspector-output-split-chips");
  outputSplitSection.appendChild(outputSplitChipGroup);
  chipsContainer.appendChild(outputSplitSection);

  // Sensor alert display area
  const sensorAlertSection = doc.createElement("div");
  sensorAlertSection.className = "inspector-sensor-section";
  setDisplay(sensorAlertSection, "none");
  const sensorAlertLabel = doc.createElement("div");
  sensorAlertLabel.className = "inspector-section-label";
  sensorAlertLabel.textContent = LABELS.sensor;
  sensorAlertSection.appendChild(sensorAlertLabel);
  const sensorAlertInfo = doc.createElement("div");
  sensorAlertInfo.className = "inspector-sensor-alert";
  sensorAlertInfo.setAttribute?.("data-testid", "inspector-sensor-alert");
  sensorAlertSection.appendChild(sensorAlertInfo);
  body.appendChild(sensorAlertSection);

  // Building performance upgrade section (.inspector-upgrade-section)
  const upgradeSection = doc.createElement("div");
  upgradeSection.className = "inspector-upgrade-section";
  upgradeSection.setAttribute?.("data-testid", "inspector-upgrade-section");
  setDisplay(upgradeSection, "none");

  const upgradeLabel = doc.createElement("div");
  upgradeLabel.className = "inspector-section-label";
  upgradeLabel.textContent = "施設強化";
  upgradeSection.appendChild(upgradeLabel);

  const upgradeSpecEl = doc.createElement("div");
  upgradeSpecEl.id = "inspector-upgrade-spec";
  upgradeSpecEl.className = "inspector-upgrade-spec";
  upgradeSpecEl.setAttribute?.("data-testid", "inspector-upgrade-spec");
  upgradeSection.appendChild(upgradeSpecEl);

  const upgradeCostEl = doc.createElement("div");
  upgradeCostEl.id = "inspector-upgrade-cost";
  upgradeCostEl.className = "inspector-upgrade-cost";
  upgradeCostEl.setAttribute?.("data-testid", "inspector-upgrade-cost");
  upgradeSection.appendChild(upgradeCostEl);

  const upgradeBtn = doc.createElement("button") as HTMLButtonElement;
  upgradeBtn.type = "button";
  upgradeBtn.className = "inspector-upgrade-btn";
  upgradeBtn.setAttribute?.("data-testid", "inspector-upgrade-btn");
  upgradeBtn.setAttribute?.("aria-describedby", "inspector-upgrade-spec inspector-upgrade-cost");
  upgradeBtn.textContent = "強化 Lv.1 → Lv.2";
  upgradeBtn.addEventListener?.("click", () => {
    if (currentCoord && !upgradeBtn.disabled) {
      callbacks.onUpgrade?.(currentCoord.x, currentCoord.y);
    }
  });
  upgradeSection.appendChild(upgradeBtn);
  body.appendChild(upgradeSection);

  // Action footer buttons (.inspector-actions)
  const actionsBar = doc.createElement("div");
  actionsBar.className = "inspector-actions";
  actionsBar.setAttribute?.("data-testid", "inspector-actions");
  setDisplay(actionsBar, "none");

  const rotateBtn = doc.createElement("button") as HTMLButtonElement;
  rotateBtn.type = "button";
  rotateBtn.className = "inspector-action-btn inspector-rotate-btn";
  rotateBtn.setAttribute?.("data-testid", "inspector-rotate-btn");
  rotateBtn.textContent = "↻ 回転";
  rotateBtn.addEventListener?.("click", () => {
    if (currentCoord && !rotateBtn.disabled) {
      callbacks.onRotate?.(currentCoord.x, currentCoord.y);
    }
  });
  actionsBar.appendChild(rotateBtn);

  const eyedropBtn = doc.createElement("button") as HTMLButtonElement;
  eyedropBtn.type = "button";
  eyedropBtn.className = "inspector-action-btn inspector-eyedrop-btn";
  eyedropBtn.setAttribute?.("data-testid", "inspector-eyedrop-btn");
  eyedropBtn.textContent = "スポイト";
  eyedropBtn.addEventListener?.("click", () => {
    if (currentCoord && !eyedropBtn.disabled) {
      callbacks.onEyedrop?.(currentCoord.x, currentCoord.y);
    }
  });
  actionsBar.appendChild(eyedropBtn);

  const demolishBtn = doc.createElement("button") as HTMLButtonElement;
  demolishBtn.type = "button";
  demolishBtn.className = "inspector-action-btn inspector-demolish-btn";
  demolishBtn.setAttribute?.("data-testid", "inspector-demolish-btn");
  demolishBtn.textContent = "✕ 撤去";
  demolishBtn.addEventListener?.("click", () => {
    if (currentCoord && !demolishBtn.disabled) {
      callbacks.onDemolish?.(currentCoord.x, currentCoord.y);
    }
  });
  actionsBar.appendChild(demolishBtn);
  footer.appendChild(actionsBar);

  // Repair button (.inspector-repair-btn, shown when faulted)
  const repairBtn = doc.createElement("button") as HTMLButtonElement;
  repairBtn.type = "button";
  repairBtn.className = "inspector-repair-btn";
  repairBtn.setAttribute?.("data-testid", "inspector-repair-btn");
  const repairIcon = createWrenchSvg(doc);
  const repairLabelSpan = doc.createElement("span");
  repairLabelSpan.className = "inspector-repair-label";
  repairLabelSpan.textContent = LABELS.repair;
  repairBtn.appendChild(repairIcon);
  repairBtn.appendChild(repairLabelSpan);
  setDisplay(repairBtn, "none");
  repairBtn.addEventListener?.("click", () => {
    if (currentCoord) {
      callbacks.onRepair(currentCoord.x, currentCoord.y);
    }
  });
  footer.appendChild(repairBtn);

  // Internal state
  let currentCoord: { x: number; y: number } | null = null;
  let worldStateForRecipeCheck: WorldState | null = null;
  let lastPopulatedRecipeKey: string | null = null;
  let recipeChipEntries: Array<{ id: RecipeId; btn: HTMLButtonElement }> = [];
  let filterChipsPopulated = false;
  let filterChipEntries: Array<{ material: MaterialId | null; btn: HTMLButtonElement }> = [];
  let undergroundChipEntries: Array<{ mode: UndergroundMode; btn: HTMLButtonElement }> = [];
  let outputSplitChipEntries: Array<{ mode: OutputSplitMode; btn: HTMLButtonElement }> = [];
  let lastBuffersSignature = "";

  // Populate underground mode chips once
  for (const [mode, label] of [
    ["in", "入口"],
    ["out", "出口"],
  ] as const) {
    const btn = doc.createElement("button") as HTMLButtonElement;
    btn.type = "button";
    btn.className = "inspector-chip";
    btn.setAttribute?.("data-underground-mode", mode);
    btn.setAttribute?.("aria-pressed", "false");
    btn.textContent = label;
    btn.addEventListener?.("click", () => {
      if (currentCoord) {
        callbacks.onSetUndergroundMode?.(currentCoord.x, currentCoord.y, mode);
      }
    });
    undergroundChipGroup.appendChild(btn);
    undergroundChipEntries.push({ mode, btn });
  }

  // Populate output split chips once
  for (const [mode, label] of [
    ["balanced", "均等"],
    ["slag_right", "右口スラグ"],
  ] as const) {
    const btn = doc.createElement("button") as HTMLButtonElement;
    btn.type = "button";
    btn.className = "inspector-chip inspector-output-split-btn";
    btn.setAttribute?.("data-output-split", mode);
    btn.setAttribute?.("aria-pressed", "false");
    btn.textContent = label;
    btn.addEventListener?.("click", () => {
      if (currentCoord) {
        callbacks.onSetOutputSplit?.(currentCoord.x, currentCoord.y, mode);
      }
    });
    outputSplitChipGroup.appendChild(btn);
    outputSplitChipEntries.push({ mode, btn });
  }

  function populateRecipeChips(
    buildingType: "smelter" | "assembler",
    variantId?: string,
    upgradeLevel: UpgradeLevel = 1
  ): void {
    clearElementChildren(recipeChipGroup);
    recipeChipEntries = [];
    const normalizedVariant = normalizeVariantId(variantId);
    for (const [id, recipe] of Object.entries(RECIPE_CATALOG)) {
      if (recipe.building !== buildingType) continue;
      const btn = doc.createElement("button") as HTMLButtonElement;
      btn.type = "button";
      btn.className = "inspector-chip";
      btn.setAttribute?.("data-recipe-id", id);
      btn.setAttribute?.("aria-pressed", "false");

      const firstOutputMat = Object.keys(recipe.outputs)[0] as MaterialId | undefined;
      if (firstOutputMat) {
        const icon = createMaterialIconCanvas(doc, firstOutputMat, 16);
        icon.setAttribute?.("aria-hidden", "true");
        btn.appendChild(icon);
      }

      const powerKw = getRecipePowerKw(id as RecipeId, buildingType, normalizedVariant, upgradeLevel);

      const textWrap = doc.createElement("span");
      textWrap.className = "inspector-chip-text";

      const nameSpan = doc.createElement("span");
      nameSpan.className = "inspector-chip-name";
      nameSpan.textContent = recipe.nameJa;
      textWrap.appendChild(nameSpan);

      const specSpan = doc.createElement("span");
      specSpan.className = "inspector-chip-spec";
      const uiSummary = formatEffectiveRecipeSummary(
        recipe,
        buildingType,
        normalizedVariant,
        upgradeLevel
      );
      specSpan.textContent = `${uiSummary} · ${powerKw}kW`;
      textWrap.appendChild(specSpan);

      btn.appendChild(textWrap);
      btn.title = `${recipe.nameJa}: ${uiSummary} / 消費 ${powerKw}kW`;

      const recipeId = id as RecipeId;
      btn.disabled = worldStateForRecipeCheck
        ? !isRecipeUnlocked(worldStateForRecipeCheck, recipeId)
        : false;
      btn.addEventListener?.("click", () => {
        if (!btn.disabled && currentCoord) {
          callbacks.onSetRecipe(currentCoord.x, currentCoord.y, recipeId);
        }
      });

      recipeChipGroup.appendChild(btn);
      recipeChipEntries.push({ id: recipeId, btn });
    }
    lastPopulatedRecipeKey = `${buildingType}:${normalizedVariant}:${upgradeLevel}`;
  }

  function populateFilterChips(): void {
    clearElementChildren(filterChipGrid);
    filterChipEntries = [];

    const noneBtn = doc.createElement("button") as HTMLButtonElement;
    noneBtn.type = "button";
    noneBtn.className = "inspector-chip";
    noneBtn.setAttribute?.("data-filter-material", "");
    noneBtn.setAttribute?.("aria-pressed", "false");
    noneBtn.textContent = LABELS.noneChip;
    noneBtn.addEventListener?.("click", () => {
      if (currentCoord) {
        callbacks.onSetFilter?.(currentCoord.x, currentCoord.y, null);
      }
    });
    filterChipGrid.appendChild(noneBtn);
    filterChipEntries.push({ material: null, btn: noneBtn });

    for (const [id, material] of Object.entries(MATERIAL_CATALOG)) {
      const matId = id as MaterialId;
      const btn = doc.createElement("button") as HTMLButtonElement;
      btn.type = "button";
      btn.className = "inspector-chip";
      btn.setAttribute?.("data-filter-material", matId);
      btn.setAttribute?.("aria-pressed", "false");

      const icon = createMaterialIconCanvas(doc, matId, 16);
      icon.setAttribute?.("aria-hidden", "true");
      btn.appendChild(icon);

      const labelSpan = doc.createElement("span");
      labelSpan.textContent = material.nameJa;
      btn.appendChild(labelSpan);

      btn.addEventListener?.("click", () => {
        if (currentCoord) {
          callbacks.onSetFilter?.(currentCoord.x, currentCoord.y, matId);
        }
      });

      filterChipGrid.appendChild(btn);
      filterChipEntries.push({ material: matId, btn });
    }
    filterChipsPopulated = true;
  }

  function updateHeaderIcon(
    type: BuildingState["type"] | null,
    direction: Direction,
    variantId?: BuildingVariantId,
    hubStage?: number
  ): void {
    if (!type) {
      if (currentIconCanvas && currentIconCanvas.parentNode === iconSlot) {
        iconSlot.removeChild(currentIconCanvas);
      }
      currentIconCanvas = null;
      lastIconKey = null;
      return;
    }
    const normalizedVariant = normalizeVariantId(variantId);
    const stageKey = type === "hub" ? `:${hubStage ?? 0}` : "";
    const nextKey = `${type}:${normalizedVariant}:${direction}${stageKey}`;
    if (nextKey === lastIconKey) return;
    if (currentIconCanvas && currentIconCanvas.parentNode === iconSlot) {
      iconSlot.removeChild(currentIconCanvas);
    }
    const extra = type === "hub" && hubStage !== undefined ? { hubStage } : undefined;
    const canvas = createBuildingIconCanvas(doc, type, direction, 32, normalizedVariant, extra);
    canvas.className = "inspector-icon";
    canvas.setAttribute?.("aria-hidden", "true");
    iconSlot.appendChild(canvas);
    currentIconCanvas = canvas;
    lastIconKey = nextKey;
  }

  function updateBuffersDisplay(building: BuildingState | null): void {
    if (!building) {
      if (lastBuffersSignature !== "") {
        clearElementChildren(buffersDiv);
        lastBuffersSignature = "";
      }
      setDisplay(buffersDiv, "none");
      return;
    }

    const inputEntries = Object.entries(building.inputBuffer ?? {}).filter(
      ([, qty]) => typeof qty === "number" && qty > 0
    ) as Array<[MaterialId, number]>;
    const outputEntries = Object.entries(building.outputBuffer ?? {}).filter(
      ([, qty]) => typeof qty === "number" && qty > 0
    ) as Array<[MaterialId, number]>;

    const beltCounts = new Map<MaterialId, number>();
    for (const item of building.beltItems ?? []) {
      beltCounts.set(item.material, (beltCounts.get(item.material) ?? 0) + 1);
    }
    const beltEntries = Array.from(beltCounts.entries());

    if (inputEntries.length === 0 && outputEntries.length === 0 && beltEntries.length === 0) {
      if (lastBuffersSignature !== "") {
        clearElementChildren(buffersDiv);
        lastBuffersSignature = "";
      }
      setDisplay(buffersDiv, "none");
      return;
    }

    const signature = [
      "in:" + inputEntries.map(([m, q]) => `${m}=${q}`).join(","),
      "out:" + outputEntries.map(([m, q]) => `${m}=${q}`).join(","),
      "belt:" + beltEntries.map(([m, q]) => `${m}=${q}`).join(","),
    ].join("|");

    setDisplay(buffersDiv, "flex");
    if (signature === lastBuffersSignature) {
      return;
    }
    lastBuffersSignature = signature;
    clearElementChildren(buffersDiv);

    const renderGroup = (
      kind: "input" | "output" | "belt",
      labelText: string,
      entries: Array<[MaterialId, number]>
    ): void => {
      if (entries.length === 0) return;
      const group = doc.createElement("div");
      group.className = "inspector-buffer-group";
      group.setAttribute?.("data-buffer-kind", kind);
      const groupLabel = doc.createElement("span");
      groupLabel.textContent = labelText;
      group.appendChild(groupLabel);
      for (const [matId, qty] of entries) {
        const chip = doc.createElement("span");
        chip.className = "inspector-buffer-chip";
        chip.setAttribute?.("data-material-id", matId);
        const icon = createMaterialIconCanvas(doc, matId, 16);
        icon.setAttribute?.("aria-hidden", "true");
        chip.appendChild(icon);
        const text = doc.createElement("span");
        const matName = MATERIAL_CATALOG[matId]?.nameJa ?? matId;
        text.textContent = `${matName} ×${qty}`;
        chip.appendChild(text);
        group.appendChild(chip);
      }
      buffersDiv.appendChild(group);
    };

    renderGroup("input", "入力:", inputEntries);
    renderGroup("output", "出力:", outputEntries);
    renderGroup("belt", "搬送:", beltEntries);
  }

  function updateSensorAlerts(world: WorldState, coord: { x: number; y: number }): void {
    const sensorTile = world.tiles[coord.y]?.[coord.x];
    const sensor = sensorTile?.buildingId ? world.buildings[sensorTile.buildingId] : undefined;
    if (sensor?.faulted) {
      sensorAlertInfo.textContent = "センサー故障中";
      sensorAlertInfo.setAttribute?.("data-alert-state", "fault");
      return;
    }
    if ((world.power?.powerRatio ?? 1) < SENSOR_MIN_POWER_RATIO) {
      sensorAlertInfo.textContent = "電力不足のため停止";
      sensorAlertInfo.setAttribute?.("data-alert-state", "warn");
      return;
    }

    const alerts: string[] = [];
    const seenBuildings = new Set<string>();
    const range = sensor ? getEffectiveSensorRange(sensor) : 1;

    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = coord.x + dx;
        const ny = coord.y + dy;
        if (nx < 0 || nx >= world.width || ny < 0 || ny >= world.height) continue;

        const tile = world.tiles[ny]?.[nx];
        if (!tile?.buildingId) continue;
        const building = world.buildings[tile.buildingId];
        if (!building || seenBuildings.has(building.id)) continue;
        seenBuildings.add(building.id);

        const buildingName = getVariantDisplayName(building.type, building.variantId);
        const label = `${buildingName}(${building.x},${building.y})`;

        if (building.faulted) {
          alerts.push(`${label}:故障`);
        }
        if (!building.faulted && building.load >= OVERLOAD_THRESHOLD * SENSOR_HIGH_LOAD_ALERT_RATIO) {
          alerts.push(`${label}:高負荷`);
        }
        if (building.blockedTicks >= JAM_ALERT_THRESHOLD) {
          alerts.push(`${label}:詰まり`);
        }
        if (building.type === "miner") {
          const minerTile = world.tiles[building.y]?.[building.x];
          const deposit = minerTile?.deposit;
          if (deposit) {
            if (deposit.remaining <= 0) {
              alerts.push(`${label}:枯渇`);
            } else if (
              deposit.initialAmount > 0 &&
              deposit.remaining / deposit.initialAmount < SENSOR_LOW_DEPOSIT_RATIO
            ) {
              alerts.push(`${label}:鉱脈残少`);
            }
          }
        }
      }
    }

    if (alerts.length > 0) {
      sensorAlertInfo.textContent = alerts.join(", ");
      sensorAlertInfo.setAttribute?.("data-alert-state", "warn");
    } else {
      sensorAlertInfo.textContent = "異常なし";
      sensorAlertInfo.setAttribute?.("data-alert-state", "ok");
    }
  }

  function safeVariantDef(type: BuildingState["type"], variantId?: string): BuildingVariantDef | undefined {
    return findVariantDef(type, variantId) ?? findVariantDef(type, "standard");
  }

  function computeLedStatus(
    building: BuildingState,
    deposit: ResourceDeposit | null
  ): "ok" | "warn" | "fault" {
    if (building.faulted) return "fault";
    const variantDef = safeVariantDef(building.type, building.variantId);
    if (
      building.load >= threshold55Value ||
      building.blockedTicks >= JAM_ALERT_THRESHOLD ||
      (building.type === "miner" &&
        deposit &&
        (deposit.remaining <= 0 ||
          (deposit.initialAmount > 0 &&
            deposit.remaining / deposit.initialAmount < SENSOR_LOW_DEPOSIT_RATIO))) ||
      (building.type === "coal_generator" &&
        !variantDef?.fuelFree &&
        (building.fuelTicksRemaining ?? 0) <= 0)
    ) {
      return "warn";
    }
    return "ok";
  }

  function updateBuildingInfo(
    world: WorldState,
    building: BuildingState | null,
    coord: { x: number; y: number } | null,
    deposit: ResourceDeposit | null
  ): void {
    // Deposit readout & meter
    if (deposit) {
      const materialName = MATERIAL_CATALOG[deposit.material]?.nameJa ?? deposit.material;
      const pct =
        deposit.initialAmount > 0
          ? Math.max(0, Math.min(100, Math.round((deposit.remaining / deposit.initialAmount) * 100)))
          : 0;
      depositInfo.textContent = `鉱脈: ${materialName} / 残量 ${deposit.remaining} (${pct}%)`;
      setDisplay(depositInfo, "block");

      depositMeterTitle.textContent = `鉱脈残量 (${materialName})`;
      depositMeterValue.textContent = `${deposit.remaining} / ${deposit.initialAmount} (${pct}%)`;
      if (depositFill.style) depositFill.style.width = `${pct}%`;
      depositBar.setAttribute?.("aria-valuemax", String(deposit.initialAmount));
      depositBar.setAttribute?.("aria-valuenow", String(deposit.remaining));
      setDisplay(depositMeter, "flex");
    } else {
      depositInfo.textContent = "";
      setDisplay(depositInfo, "none");
      setDisplay(depositMeter, "none");
    }

    const displayCoord = building ? { x: building.x, y: building.y } : coord;
    const coordText = displayCoord ? ` (${displayCoord.x}, ${displayCoord.y})` : "";
    if (displayCoord) {
      coordEl.textContent = `(${displayCoord.x}, ${displayCoord.y})`;
      setDisplay(coordEl, "");
    } else {
      coordEl.textContent = "";
      setDisplay(coordEl, "none");
    }

    if (!building) {
      updateHeaderIcon(null, "E");
      titleEl.textContent = deposit ? "鉱脈" : LABELS.none;
      dirBadgeEl.textContent = "";
      setDisplay(dirBadgeEl, "none");
      footprintBadgeEl.textContent = "";
      setDisplay(footprintBadgeEl, "none");
      levelBadgeEl.textContent = "";
      setDisplay(levelBadgeEl, "none");
      setDisplay(ledEl, "none");

      infoDiv.textContent = deposit && coord ? `${LABELS.none}${coordText}` : LABELS.none;
      infoDiv.removeAttribute?.("data-lakeside");
      setDisplay(utilizationDiv, "none");
      updateBuffersDisplay(null);
      setDisplay(craftMeter, "none");
      setDisplay(loadMeter, "none");
      setDisplay(fuelMeter, "none");
      setDisplay(chipsContainer, "none");
      setDisplay(recipeSection, "none");
      setDisplay(filterSection, "none");
      setDisplay(undergroundSection, "none");
      setDisplay(outputSplitSection, "none");
      setDisplay(sensorAlertSection, "none");
      setDisplay(upgradeSection, "none");
      setDisplay(actionsBar, "none");
      setDisplay(repairBtn, "none");
      setDisplay(footer, "none");
      return;
    }

    const variantId = normalizeVariantId(building.variantId);
    const upgradeLevel = getBuildingUpgradeLevel(building);
    const variantDef = safeVariantDef(building.type, variantId);
    const footprint = variantDef ? getBuildingFootprint(building.type, variantId) : { width: 1, height: 1 };
    const displayName = getVariantDisplayName(building.type, variantId);
    const hubStage = building.type === "hub" ? getHubEvolutionStage(world) : undefined;
    updateHeaderIcon(building.type, building.direction, variantId, hubStage);
    titleEl.textContent = displayName;
    dirBadgeEl.textContent = building.direction;
    setDisplay(dirBadgeEl, "");

    if (footprint.width > 1 || footprint.height > 1) {
      footprintBadgeEl.textContent = `${footprint.width}×${footprint.height}`;
      setDisplay(footprintBadgeEl, "");
    } else {
      footprintBadgeEl.textContent = "";
      setDisplay(footprintBadgeEl, "none");
    }

    if (isBuildingUpgradeable(building.type)) {
      levelBadgeEl.textContent = `Lv.${upgradeLevel}`;
      levelBadgeEl.setAttribute?.("data-level", String(upgradeLevel));
      setDisplay(levelBadgeEl, "");
    } else {
      levelBadgeEl.textContent = "";
      setDisplay(levelBadgeEl, "none");
    }

    setLedStatus(ledEl, computeLedStatus(building, deposit));
    setDisplay(ledEl, "");

    let infoText = displayName + coordText + (building.faulted ? ` ${LABELS.faulted}` : "");
    infoDiv.removeAttribute?.("data-lakeside");
    if (building.type === "coal_generator") {
      const supplyKw = getEffectivePowerSupplyKw(world, building);
      if (variantDef?.fuelFree) {
        infoText += ` | 燃料不要 (+${supplyKw} kW)`;
      } else {
        const fuelTicks = Math.max(0, Math.round(building.fuelTicksRemaining ?? 0));
        const burnMult = Math.max(1e-6, getEffectiveFuelBurnMultiplier(building));
        const fuelSeconds = (fuelTicks / (TICKS_PER_SECOND * burnMult)).toFixed(1);
        if (variantId === "steam_turbine") {
          const lakeside = isSteamTurbineLakeside(world, building);
          infoDiv.setAttribute?.("data-lakeside", lakeside ? "true" : "false");
          infoText += lakeside ? ` | 湖畔 +${supplyKw} kW` : ` | 内陸 +${supplyKw} kW`;
        }
        infoText += ` | 残り燃料: ${fuelSeconds}秒`;
      }
    } else if (building.type === "belt") {
      const ratePerMin = Math.round(3600 / getBeltMoveInterval(building));
      const capacity = getBeltCapacity(building);
      const kw = getEffectiveActivePowerKw(building);
      infoText +=
        kw > 0
          ? ` | ${ratePerMin}/分 · 容量 ${capacity} (${kw}kW)`
          : ` | ${ratePerMin}/分 · 容量 ${capacity}`;
    } else if (building.type === "miner") {
      const ratePerTile = Math.round(60 * getEffectiveSpeedMultiplier(building));
      infoText +=
        variantId === "strip_excavator"
          ? ` | ${ratePerTile}/分/マス (最大 ${ratePerTile * 4}/分)`
          : ` | ${ratePerTile}/分`;
    } else if (building.type === "sensor") {
      const span = getEffectiveSensorRange(building) * 2 + 1;
      const heatRedPct = Math.round((1 - getEffectiveSensorHeatFactor(building)) * 100);
      const clampRatio = getEffectiveSensorClampRatio(building);
      infoText +=
        clampRatio !== undefined
          ? ` | ${span}×${span} 監視 / 熱負荷 -${heatRedPct}% (上限${Math.round(clampRatio * 100)}%)`
          : ` | ${span}×${span} 監視 / 熱負荷 -${heatRedPct}% (上限保護なし)`;
    } else if (building.type === "underground_belt") {
      const range = getUndergroundRange(building);
      const ratePerMin = Math.round(3600 / getBeltMoveInterval(building));
      const kw = getEffectiveActivePowerKw(building);
      infoText +=
        kw > 0
          ? ` | 最大 ${range} マス / ${ratePerMin}/分 (${kw}kW/端)`
          : ` | 最大 ${range} マス / ${ratePerMin}/分`;
    } else if (building.type === "recycler") {
      const ratePerMin = Math.round(120 * getEffectiveSpeedMultiplier(building));
      if (variantId === "refining_separator") {
        const interval = getEffectiveRecycleExtractInterval(building);
        const processed = building.recycleExtractCounter ?? 0;
        const extractedPlates = Math.floor(processed / interval);
        const mod = processed % interval;
        const nextBonus = (extractedPlates + 1) % 2 === 0 ? "銅板" : "鉄板";
        infoText += ` | ${ratePerMin}/分 · 抽出済: ${extractedPlates}枚 (${mod}/${interval} → 次:${nextBonus})`;
      } else {
        infoText += ` | ${ratePerMin}/分`;
      }
    } else if (building.type === "hub") {
      infoText += ` | Stage ${(hubStage ?? 0) + 1}/5`;
    }
    infoDiv.textContent = infoText;

    // 600-tick rolling utilization readout (omitted for sensor/hub)
    const util = getBuildingUtilization(world, building);
    if (util) {
      const utilState =
        util.utilizationPct >= 60
          ? "ok"
          : util.starvedPct > 0 || util.blockedPct > 0
            ? "warn"
            : "idle";
      utilizationDiv.setAttribute?.("data-util-state", utilState);
      utilizationRateEl.textContent = `稼働率: ${util.utilizationPct}% (不足 ${util.starvedPct}% / 詰まり ${util.blockedPct}%)`;
      utilizationOutputEl.textContent =
        building.type === "coal_generator"
          ? `理論出力: ${util.theoreticalPerMin}kW (実効 ${util.actualPerMin}kW)`
          : `理論出力: ${util.theoreticalPerMin}/分 (実効 ${util.actualPerMin}/分)`;
      setDisplay(utilizationDiv, "flex");
    } else {
      setDisplay(utilizationDiv, "none");
    }

    // Input/output buffers
    updateBuffersDisplay(building);

    // Craft progress bar
    let craftTicks: number | null = null;
    if (building.type === "smelter" || building.type === "assembler") {
      craftTicks = building.recipeId ? (RECIPE_CATALOG[building.recipeId]?.craftTicks ?? 60) : 60;
      craftTitle.textContent = "加工進捗";
    } else if (building.type === "miner") {
      craftTicks = MINING_INTERVAL;
      craftTitle.textContent = "採掘進捗";
    } else if (building.type === "recycler") {
      craftTicks = RECYCLER_CRAFT_TICKS;
      craftTitle.textContent = "処理進捗";
    }
    if (craftTicks !== null) {
      const progress = Math.max(0, Math.round(building.craftProgress));
      const pct = Math.max(0, Math.min(100, Math.round((progress / craftTicks) * 100)));
      craftValue.textContent = `${pct}%`;
      if (craftFill.style) craftFill.style.width = `${pct}%`;
      craftBar.setAttribute?.("aria-valuemax", String(craftTicks));
      craftBar.setAttribute?.("aria-valuenow", String(progress));
      setDisplay(craftMeter, "flex");
    } else {
      setDisplay(craftMeter, "none");
    }

    // Thermal load bar with sensor-gated threshold marker
    if (ACTIVE_MACHINE_TYPES.has(building.type) || building.load > 0) {
      const loadVal = Math.max(0, Math.round(building.load));
      const pct = Math.max(0, Math.min(100, Math.round((loadVal / OVERLOAD_THRESHOLD) * 100)));
      const protection = getSensorProtectionInfo(world, building);
      const protectedBySensor = protection.mode !== "none";
      if (protectedBySensor && protection.clampRatio !== undefined) {
        const clampPct = Math.round(protection.clampRatio * 100);
        const clampThresholdVal = Math.round(OVERLOAD_THRESHOLD * protection.clampRatio);
        loadTitle.textContent = `熱負荷 (センサー保護上限 ${clampPct}%)`;
        loadThresholdMarker.title = `センサー保護上限 ${clampPct}%`;
        loadThresholdMarker.setAttribute?.("data-threshold", String(clampThresholdVal));
        if (loadThresholdMarker.style) {
          loadThresholdMarker.style.left = `${clampPct}%`;
        }
        setDisplay(loadThresholdMarker, "block");
      } else if (protectedBySensor) {
        loadTitle.textContent = "熱負荷 (広域レーダー監視中)";
        setDisplay(loadThresholdMarker, "none");
      } else {
        loadTitle.textContent = "熱負荷 (センサー未保護)";
        setDisplay(loadThresholdMarker, "none");
      }
      loadValue.textContent = `${pct}%`;
      if (loadFill.style) loadFill.style.width = `${pct}%`;
      loadBar.setAttribute?.("aria-valuemax", String(OVERLOAD_THRESHOLD));
      loadBar.setAttribute?.("aria-valuenow", String(loadVal));
      setDisplay(loadMeter, "flex");
    } else {
      setDisplay(loadMeter, "none");
    }

    // Fuel remaining bar (fuel-consuming coal_generator / steam_turbine)
    if (building.type === "coal_generator" && !variantDef?.fuelFree) {
      const fuelTicks = Math.max(0, Math.round(building.fuelTicksRemaining ?? 0));
      const burnMult = Math.max(1e-6, getEffectiveFuelBurnMultiplier(building));
      const fuelSeconds = (fuelTicks / (TICKS_PER_SECOND * burnMult)).toFixed(1);
      const pct = Math.max(0, Math.min(100, Math.round((fuelTicks / COAL_FUEL_TICKS) * 100)));
      fuelValue.textContent = `${fuelSeconds}秒 (${pct}%)`;
      if (fuelFill.style) fuelFill.style.width = `${pct}%`;
      fuelBar.setAttribute?.("aria-valuemax", String(COAL_FUEL_TICKS));
      fuelBar.setAttribute?.("aria-valuenow", String(fuelTicks));
      setDisplay(fuelMeter, "flex");
    } else {
      setDisplay(fuelMeter, "none");
    }

    // Interactive chip controls
    if (building.type === "smelter" || building.type === "assembler") {
      setDisplay(chipsContainer, "flex");
      setDisplay(recipeSection, "block");
      setDisplay(filterSection, "none");
      setDisplay(undergroundSection, "none");
      setDisplay(sensorAlertSection, "none");

      const expectedRecipeKey = `${building.type}:${variantId}:${upgradeLevel}`;
      if (expectedRecipeKey !== lastPopulatedRecipeKey) {
        populateRecipeChips(building.type, variantId, upgradeLevel);
      }
      const activeRecipe =
        building.recipeId && Object.prototype.hasOwnProperty.call(RECIPE_CATALOG, building.recipeId)
          ? RECIPE_CATALOG[building.recipeId]
          : undefined;
      if (activeRecipe && activeRecipe.building === building.type) {
        const powerKw = getRecipePowerKw(activeRecipe.id, building.type, variantId, upgradeLevel);
        const uiSummary = formatEffectiveRecipeSummary(
          activeRecipe,
          building.type,
          variantId,
          upgradeLevel
        );
        recipeSpecEl.textContent = `${activeRecipe.nameJa}: ${uiSummary} · ${powerKw}kW`;
        setDisplay(recipeSpecEl, "block");
      } else {
        recipeSpecEl.textContent = "";
        setDisplay(recipeSpecEl, "none");
      }
      for (const entry of recipeChipEntries) {
        entry.btn.disabled = worldStateForRecipeCheck
          ? !isRecipeUnlocked(worldStateForRecipeCheck, entry.id)
          : false;
        setButtonActive(entry.btn, "inspector-chip", building.recipeId === entry.id);
      }

      if (supportsOutputSplit(building)) {
        setDisplay(outputSplitSection, "block");
        const activeSplit: OutputSplitMode = building.outputSplit ?? "balanced";
        outputSplitSection.setAttribute?.("data-output-split", activeSplit);
        for (const entry of outputSplitChipEntries) {
          setButtonActive(
            entry.btn,
            "inspector-chip inspector-output-split-btn",
            entry.mode === activeSplit
          );
        }
      } else {
        setDisplay(outputSplitSection, "none");
      }
    } else if (building.type === "filter_splitter") {
      setDisplay(chipsContainer, "flex");
      setDisplay(recipeSection, "none");
      setDisplay(filterSection, "block");
      setDisplay(undergroundSection, "none");
      setDisplay(outputSplitSection, "none");
      setDisplay(sensorAlertSection, "none");

      if (!filterChipsPopulated) {
        populateFilterChips();
      }
      const activeFilter = building.filterMaterial ?? null;
      for (const entry of filterChipEntries) {
        setButtonActive(entry.btn, "inspector-chip", entry.material === activeFilter);
      }
    } else if (building.type === "underground_belt") {
      setDisplay(chipsContainer, "flex");
      setDisplay(recipeSection, "none");
      setDisplay(filterSection, "none");
      setDisplay(undergroundSection, "block");
      setDisplay(outputSplitSection, "none");
      setDisplay(sensorAlertSection, "none");

      const activeMode: UndergroundMode = building.undergroundMode ?? "in";
      for (const entry of undergroundChipEntries) {
        setButtonActive(entry.btn, "inspector-chip", entry.mode === activeMode);
      }
    } else if (building.type === "sensor" && coord) {
      setDisplay(chipsContainer, "none");
      setDisplay(recipeSection, "none");
      setDisplay(filterSection, "none");
      setDisplay(undergroundSection, "none");
      setDisplay(outputSplitSection, "none");
      setDisplay(sensorAlertSection, "block");
    } else {
      setDisplay(chipsContainer, "none");
      setDisplay(recipeSection, "none");
      setDisplay(filterSection, "none");
      setDisplay(undergroundSection, "none");
      setDisplay(outputSplitSection, "none");
      setDisplay(sensorAlertSection, "none");
    }

    // Upgrade section (shown for all upgradeable building types)
    if (isBuildingUpgradeable(building.type)) {
      setDisplay(upgradeSection, "flex");
      if (upgradeLevel >= MAX_UPGRADE_LEVEL) {
        upgradeSpecEl.textContent = `最大強化済み (Lv.${MAX_UPGRADE_LEVEL})`;
        upgradeCostEl.textContent = "";
        setDisplay(upgradeCostEl, "none");
        upgradeBtn.textContent = `最大強化済み (Lv.${MAX_UPGRADE_LEVEL})`;
        upgradeBtn.disabled = true;
        upgradeBtn.setAttribute?.("data-upgrade-state", "max");
      } else {
        const nextLevel = (upgradeLevel + 1) as 2 | 3;
        const stepCost = getUpgradeStepCost(building.type, variantId, nextLevel);
        const missingParts: string[] = [];
        for (const [mat, amt] of Object.entries(stepCost)) {
          if (amt === undefined || amt <= 0) continue;
          const have = world.stockpile?.[mat as MaterialId] ?? 0;
          if (have < amt) {
            missingParts.push(`${MATERIAL_CATALOG[mat as MaterialId]?.nameJa ?? mat} ${have}/${amt}`);
          }
        }
        upgradeSpecEl.textContent = formatUpgradeEffectSummaryJa(
          building.type,
          variantId,
          upgradeLevel,
          nextLevel
        );
        const costText = formatMaterialCostText(stepCost);
        upgradeCostEl.textContent =
          missingParts.length > 0
            ? `必要資材: ${costText} (不足: ${missingParts.join(" ")})`
            : `必要資材: ${costText}`;
        setDisplay(upgradeCostEl, "block");

        if (building.faulted) {
          upgradeBtn.textContent = "修理後に強化可能";
          upgradeBtn.disabled = true;
          upgradeBtn.setAttribute?.("data-upgrade-state", "faulted");
        } else if (missingParts.length > 0) {
          upgradeBtn.textContent = `資材不足 (Lv.${upgradeLevel} → Lv.${nextLevel})`;
          upgradeBtn.disabled = true;
          upgradeBtn.setAttribute?.("data-upgrade-state", "insufficient");
        } else {
          upgradeBtn.textContent = `強化 Lv.${upgradeLevel} → Lv.${nextLevel} [U]`;
          upgradeBtn.disabled = false;
          upgradeBtn.setAttribute?.("data-upgrade-state", "ready");
        }
      }
    } else {
      setDisplay(upgradeSection, "none");
    }

    // Action footer buttons
    const isHub = building.type === "hub";
    rotateBtn.disabled = isHub;
    eyedropBtn.disabled = isHub;
    demolishBtn.disabled = isHub;
    setDisplay(actionsBar, "flex");
    setDisplay(footer, "flex");

    // Repair button (shown when faulted) with repair cost
    if (building.faulted) {
      const repairCostText = formatRepairCostText(building.type, variantId, upgradeLevel);
      repairLabelSpan.textContent = `${LABELS.repair} (${repairCostText})`;
      repairBtn.title = `修理に必要: ${repairCostText}`;
    } else {
      repairLabelSpan.textContent = LABELS.repair;
      repairBtn.title = "";
    }
    setDisplay(repairBtn, building.faulted ? "block" : "none");
  }

  function update(world: WorldState, coord: { x: number; y: number } | null): void {
    currentCoord = coord;
    worldStateForRecipeCheck = world;
    let building: BuildingState | null = null;
    let deposit: ResourceDeposit | null = null;
    if (
      coord &&
      coord.x >= 0 &&
      coord.x < world.width &&
      coord.y >= 0 &&
      coord.y < world.height
    ) {
      building = resolveBuildingAt(world, coord.x, coord.y) ?? null;
      const tile = world.tiles[coord.y]?.[coord.x];
      if (tile?.deposit) {
        deposit = tile.deposit;
      } else if (building?.type === "miner") {
        const fpTiles = getFootprintTiles(
          building.x,
          building.y,
          building.type,
          building.variantId
        );
        for (const ft of fpTiles) {
          const candidate = world.tiles[ft.y]?.[ft.x]?.deposit;
          if (candidate) {
            if (!deposit || (deposit.remaining <= 0 && candidate.remaining > 0)) {
              deposit = candidate;
            }
          }
        }
      }
    }

    updateBuildingInfo(world, building, coord, deposit);

    if (!coord || (!building && !deposit)) {
      setDisplay(panel, "none");
    } else {
      setDisplay(panel, "");
    }

    if (building?.type === "sensor" && coord) {
      updateSensorAlerts(world, coord);
    }
  }

  function destroy(): void {
    if (panel.parentNode) {
      panel.parentNode.removeChild(panel);
    }
  }

  return { update, destroy };
}
