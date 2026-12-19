// Japanese bottom building palette dock with category dividers, icons, tooltips, and chip sub-tray
import type {
  WorldState,
  BuildingType,
  BuildingVariantId,
  OutputSplitMode,
  RecipeId,
  MaterialId,
  UndergroundMode,
  UpgradeLevel,
} from "../sim/types";
import {
  getSelectedOutputSplit,
  getSelectedUpgradeLevel,
  getSelectedVariant,
  type InputState,
} from "../game/input";
import {
  BUILDING_CATALOG,
  RECIPE_CATALOG,
  MATERIAL_CATALOG,
  TECH_CATALOG,
} from "../sim/catalog";
import { isBuildingUnlocked, isRecipeUnlocked } from "../sim/progression";
import {
  type BuildingVariantDef,
  getBuildingVariants,
  isVariantUnlocked,
  supportsOutputSplit,
} from "../sim/variants";
import {
  UPGRADE_LEVELS,
  formatPaletteUpgradeLevelLabelJa,
  getEffectiveActivePowerKw,
  getTotalBuildingCost,
  isBuildingUpgradeable,
} from "../sim/upgrades";
import {
  createBuildingIconCanvas,
  createMaterialIconCanvas,
  formatEffectiveRecipeSummary,
  getBuildingDisplayName,
  getVariantDisplayName,
} from "./iconHelpers";

export interface PaletteBarOptions {
  onBuildingSelect: (building: Exclude<BuildingType, "hub">) => void;
  onRotate: () => void;
  onDemolish: () => void;
  onInspectToggle: () => void;
  onPanMode?: () => void;
  onSelectRecipe?: (recipeId: RecipeId | null) => void;
  onSelectFilter?: (material: MaterialId | null) => void;
  onSelectUndergroundMode?: (mode: UndergroundMode | null) => void;
  onSelectVariant?: (buildingType: Exclude<BuildingType, "hub">, variantId: BuildingVariantId) => void;
  onSelectUpgradeLevel?: (level: UpgradeLevel) => void;
  onSelectOutputSplit?: (mode: OutputSplitMode) => void;
  onFlipCorner?: () => void;
  onEyedropMode?: () => void;
  onToggleXRay?: () => void;
  onToggleTouchDrag?: () => void;
  onCancelMode?: () => void;
}

export type FeedbackTone = "error" | "info" | "success";

export interface PaletteBarHandle {
  sync: (world: WorldState, inputState: InputState) => void;
  setFeedback: (message: string | null, tone?: FeedbackTone) => void;
  setXRayActive?: (active: boolean) => void;
  destroy: () => void;
}

const BUILDING_GROUPS: ReadonlyArray<ReadonlyArray<Exclude<BuildingType, "hub">>> = [
  ["miner", "belt", "splitter", "filter_splitter", "underground_belt"],
  ["smelter", "assembler", "recycler"],
  ["sensor", "coal_generator"],
];

const BUILDING_TYPES: ReadonlyArray<Exclude<BuildingType, "hub">> = BUILDING_GROUPS.flat();

const BUILDING_HOTKEYS: Record<Exclude<BuildingType, "hub">, string> = {
  miner: "1",
  belt: "2",
  splitter: "3",
  filter_splitter: "4",
  underground_belt: "5",
  smelter: "6",
  assembler: "7",
  recycler: "8",
  sensor: "9",
  coal_generator: "0",
};

const BUILDING_POWER_TEXT: Record<Exclude<BuildingType, "hub">, string> = {
  miner: "消費 10kW",
  belt: "消費 0kW",
  splitter: "消費 0kW",
  filter_splitter: "消費 0kW",
  underground_belt: "消費 0kW",
  smelter: "消費 20–30kW",
  assembler: "消費 20–35kW",
  recycler: "消費 25kW",
  sensor: "消費 5kW",
  coal_generator: "発電 +150kW",
};

const BUILDING_POWER_SHORT: Record<Exclude<BuildingType, "hub">, string> = {
  miner: "10kW",
  belt: "0kW",
  splitter: "0kW",
  filter_splitter: "0kW",
  underground_belt: "0kW",
  smelter: "20-30kW",
  assembler: "20-35kW",
  recycler: "25kW",
  sensor: "5kW",
  coal_generator: "+150kW",
};

const COMPACT_MATERIAL_ABBR: Partial<Record<MaterialId, string>> = {
  iron_plate: "鉄",
  copper_plate: "銅",
  iron_gear: "歯",
  copper_wire: "線",
  steel_plate: "鋼",
  silicon_wafer: "ウェハ",
  circuit_board: "基板",
  microchip: "チップ",
};

function formatCompactCostMap(cost: Partial<Record<MaterialId, number>>): string {
  const entries = Object.entries(cost).filter(([, amount]) => typeof amount === "number" && amount > 0);
  if (entries.length === 0) return "無料";
  return entries
    .map(([mat, amount]) => {
      const abbr =
        COMPACT_MATERIAL_ABBR[mat as MaterialId] ??
        MATERIAL_CATALOG[mat as MaterialId]?.nameJa ??
        mat;
      return `${abbr}${amount}`;
    })
    .join(" ");
}

function formatCompactBuildingCost(type: Exclude<BuildingType, "hub">): string {
  return formatCompactCostMap(BUILDING_CATALOG[type]?.cost ?? {});
}

function formatVariantPowerShort(def: BuildingVariantDef): string {
  if (def.id === "standard") {
    return BUILDING_POWER_SHORT[def.buildingType as Exclude<BuildingType, "hub">] ?? "0kW";
  }
  if (def.id === "strip_excavator") return "45-90kW";
  if (def.id === "express_belt") return "1kW · 600/分";
  if (def.id === "buffer_belt") return "0kW · 容量6";
  if (def.id === "long_bridge") return "3kW · 8マス";
  if (def.id === "wide_radar") return "18kW · 5×5";
  if (def.id === "refining_separator") return "35kW · 60/分";
  if (def.powerSupplyLakesideKw !== undefined && def.powerSupplyInlandKw !== undefined) {
    return `+${def.powerSupplyLakesideKw}/${def.powerSupplyInlandKw}kW`;
  }
  if (def.powerSupplyKw !== undefined) {
    return `+${def.powerSupplyKw}kW`;
  }
  if (def.activePowerBasicKw !== undefined && def.activePowerAdvKw !== undefined) {
    return `${def.activePowerBasicKw}-${def.activePowerAdvKw}kW`;
  }
  if (def.activePowerKw !== undefined) {
    return `${def.activePowerKw}kW`;
  }
  return "0kW";
}

function blurIfPointerClick(btn: HTMLButtonElement, event?: unknown): void {
  const detail = (event as { detail?: number } | undefined)?.detail;
  if (typeof detail === "number" && detail > 0) {
    btn.blur?.();
  }
}

function setActionButtonLabel(
  doc: Document,
  btn: HTMLButtonElement,
  label: string,
  hotkey?: string
): void {
  if (!hotkey) {
    btn.textContent = label;
    return;
  }
  const textSpan = doc.createElement("span");
  textSpan.className = "palette-action-text";
  textSpan.textContent = label;
  const keySpan = doc.createElement("span");
  keySpan.className = "palette-action-key";
  keySpan.textContent = ` [${hotkey}]`;
  btn.appendChild?.(textSpan);
  btn.appendChild?.(keySpan);
}

function createPreselectGroupLabel(doc: Document, text: string): HTMLElement {
  const el = doc.createElement("span");
  el.className = "preselect-group-label";
  el.textContent = text;
  return el;
}

const ACTION_SPECS = {
  pan: { label: "移動" },
  rotate: { label: "回転", hotkey: "R" },
  demolish: { label: "撤去", hotkey: "X" },
  inspect: { label: "調査", hotkey: "I" },
  corner: { label: "L字", hotkey: "Tab" },
  eyedrop: { label: "スポイト", hotkey: "Q" },
  xray: { label: "透過", hotkey: "V" },
} as const;

function formatCostMapJa(cost: Partial<Record<MaterialId, number>>): string {
  const entries = Object.entries(cost).filter(([, amount]) => typeof amount === "number" && amount > 0);
  if (entries.length === 0) {
    return "コスト: なし";
  }
  return entries
    .map(([mat, amount]) => `${MATERIAL_CATALOG[mat as MaterialId]?.nameJa ?? mat}×${amount}`)
    .join(" ");
}

function formatBuildingCost(type: Exclude<BuildingType, "hub">): string {
  return formatCostMapJa(BUILDING_CATALOG[type]?.cost ?? {});
}

function getMissingCostPartsForMap(
  world: WorldState,
  cost: Partial<Record<MaterialId, number>>
): string[] {
  const stockpile = world.stockpile ?? {};
  const missing: string[] = [];
  for (const [mat, req] of Object.entries(cost)) {
    if (typeof req !== "number" || req <= 0) continue;
    const have = stockpile[mat as MaterialId] ?? 0;
    if (have < req) {
      const matName = MATERIAL_CATALOG[mat as MaterialId]?.nameJa ?? mat;
      missing.push(`${matName} -${req - have}`);
    }
  }
  return missing;
}

function getMissingCostParts(world: WorldState, type: Exclude<BuildingType, "hub">): string[] {
  return getMissingCostPartsForMap(world, BUILDING_CATALOG[type]?.cost ?? {});
}

export function mountPaletteBar(container: HTMLElement, options: PaletteBarOptions): PaletteBarHandle {
  const doc = container.ownerDocument;
  container.innerHTML = "";

  const wrapper = doc.createElement("div");
  wrapper.className = "palette-wrapper";
  container.appendChild?.(wrapper);

  const buildingGroup = doc.createElement("div");
  buildingGroup.className = "palette-building-group";
  buildingGroup.setAttribute?.("role", "toolbar");
  buildingGroup.setAttribute?.("aria-label", "施設パレット");
  wrapper.appendChild?.(buildingGroup);

  const tooltipEl = doc.createElement("div");
  tooltipEl.className = "palette-tooltip";
  tooltipEl.setAttribute?.("role", "tooltip");
  tooltipEl.setAttribute?.("aria-hidden", "true");
  wrapper.appendChild?.(tooltipEl);

  let lastWorld: WorldState | null = null;
  let lastInputState: InputState | null = null;
  let hoveredBuilding: Exclude<BuildingType, "hub"> | null = null;
  let hoveredButton: HTMLButtonElement | null = null;

  function buildTooltipText(
    type: Exclude<BuildingType, "hub">,
    world: WorldState | null,
    inputState: InputState | null = lastInputState
  ): string {
    const isActiveSelection =
      inputState !== null && inputState.mode === "place" && inputState.selectedBuilding === type;
    const rawVariant = isActiveSelection ? getSelectedVariant(inputState, type) : "standard";
    const activeVariant: BuildingVariantId =
      world && isVariantUnlocked(world, type, rawVariant) ? rawVariant : "standard";
    const activeLevel: UpgradeLevel =
      isActiveSelection && isBuildingUpgradeable(type)
        ? getSelectedUpgradeLevel(inputState)
        : 1;
    const useExpandedSelection = isActiveSelection && (activeVariant !== "standard" || activeLevel > 1);

    const name = useExpandedSelection
      ? getVariantDisplayName(type, activeVariant)
      : getBuildingDisplayName(type);
    const levelSuffix = useExpandedSelection && activeLevel > 1 ? ` Lv.${activeLevel}` : "";
    const hotkey = BUILDING_HOTKEYS[type];
    const effectiveCost = useExpandedSelection
      ? getTotalBuildingCost(type, activeVariant, activeLevel)
      : (BUILDING_CATALOG[type]?.cost ?? {});
    const costText = formatCostMapJa(effectiveCost);
    const powerText = BUILDING_POWER_TEXT[type];
    const lines = [
      `${name}${levelSuffix} [${hotkey}]`,
      useExpandedSelection ? `合計コスト: ${costText}` : `${costText} / ${powerText}`,
    ];
    if (world) {
      if (!isBuildingUnlocked(world, type)) {
        lines.push("未解放（テック研究が必要）");
      } else {
        const missing = getMissingCostPartsForMap(world, effectiveCost);
        if (missing.length > 0) {
          lines.push(`資材不足: ${missing.join(", ")}`);
        }
      }
    }
    return lines.join("\n");
  }

  function repositionTooltip(): void {
    if (!hoveredButton || !hoveredBuilding) return;
    const btnRect = hoveredButton.getBoundingClientRect?.();
    if (!btnRect || !tooltipEl.style || !Number.isFinite(btnRect.left) || !Number.isFinite(btnRect.top)) {
      return;
    }
    const isPreselectVisible =
      preselectBar.getAttribute?.("data-visible") === "true" ||
      Boolean(preselectBar.classList?.contains?.("visible"));
    const preselectRect = isPreselectVisible ? preselectBar.getBoundingClientRect?.() : null;
    const anchorTop =
      preselectRect && Number.isFinite(preselectRect.top) && preselectRect.height > 0
        ? Math.min(btnRect.top, preselectRect.top)
        : btnRect.top;
    const tooltipHeight = (tooltipEl as { offsetHeight?: number }).offsetHeight || 58;
    const tooltipWidth = (tooltipEl as { offsetWidth?: number }).offsetWidth || 220;
    const winWidth =
      typeof globalThis.window !== "undefined" &&
      typeof globalThis.window.innerWidth === "number" &&
      globalThis.window.innerWidth > 0
        ? globalThis.window.innerWidth
        : 1280;
    const hudRect = doc.getElementById?.("hud-container")?.getBoundingClientRect?.();
    const minTop =
      hudRect && Number.isFinite(hudRect.bottom) && hudRect.bottom > 0
        ? Math.max(8, Math.ceil(hudRect.bottom) + 6)
        : 8;
    const aboveTrayTop = Math.round(anchorTop - tooltipHeight - 8);
    const resolvedTop =
      aboveTrayTop >= minTop
        ? aboveTrayTop
        : Math.max(minTop, Math.round(btnRect.top - tooltipHeight - 8));
    tooltipEl.style.left = `${Math.max(8, Math.min(winWidth - tooltipWidth - 8, Math.round(btnRect.left)))}px`;
    tooltipEl.style.top = `${resolvedTop}px`;
  }

  function showTooltipFor(type: Exclude<BuildingType, "hub">, btn: HTMLButtonElement): void {
    hoveredBuilding = type;
    hoveredButton = btn;
    tooltipEl.textContent = buildTooltipText(type, lastWorld);
    tooltipEl.classList?.add?.("visible");
    tooltipEl.setAttribute?.("aria-hidden", "false");
    repositionTooltip();
  }

  function hideTooltip(): void {
    hoveredBuilding = null;
    hoveredButton = null;
    tooltipEl.classList?.remove?.("visible");
    tooltipEl.setAttribute?.("aria-hidden", "true");
  }

  const buildingButtons: Record<string, HTMLButtonElement> = {};

  BUILDING_GROUPS.forEach((group, groupIndex) => {
    if (groupIndex > 0) {
      const divider = doc.createElement("span");
      divider.className = "palette-divider";
      divider.setAttribute?.("role", "separator");
      divider.setAttribute?.("aria-orientation", "vertical");
      buildingGroup.appendChild?.(divider);
    }

    for (const type of group) {
      const btn = doc.createElement("button") as HTMLButtonElement;
      btn.type = "button";
      btn.className = "palette-btn";
      btn.setAttribute?.("data-building", type);
      btn.setAttribute?.("data-testid", `palette-building-${type}`);
      btn.setAttribute?.("data-hotkey", BUILDING_HOTKEYS[type]);
      btn.setAttribute?.("aria-pressed", "false");

      const hotkeySpan = doc.createElement("span");
      hotkeySpan.className = "palette-hotkey";
      hotkeySpan.textContent = BUILDING_HOTKEYS[type];

      const canvas = createBuildingIconCanvas(doc, type, "E", 32);
      canvas.className = "palette-icon";

      const label = doc.createElement("span");
      label.className = "palette-label";
      label.textContent = getBuildingDisplayName(type);

      const meta = doc.createElement("span");
      meta.className = "palette-meta";
      meta.textContent = `${formatCompactBuildingCost(type)} · ${BUILDING_POWER_SHORT[type]}`;

      btn.title = `${getBuildingDisplayName(type)} [${BUILDING_HOTKEYS[type]}] - ${formatBuildingCost(type)} / ${BUILDING_POWER_TEXT[type]}`;
      btn.appendChild?.(hotkeySpan);
      btn.appendChild?.(canvas);
      btn.appendChild?.(label);
      btn.appendChild?.(meta);

      btn.addEventListener?.("click", (e?: unknown) => {
        blurIfPointerClick(btn, e);
        options.onBuildingSelect(type);
      });
      btn.addEventListener?.("mouseenter", () => showTooltipFor(type, btn));
      btn.addEventListener?.("mouseleave", () => hideTooltip());
      btn.addEventListener?.("focus", () => showTooltipFor(type, btn));
      btn.addEventListener?.("blur", () => hideTooltip());

      buildingGroup.appendChild?.(btn);
      buildingButtons[type] = btn;
    }
  });

  const actionGroup = doc.createElement("div");
  actionGroup.className = "palette-action-group";
  actionGroup.setAttribute?.("role", "toolbar");
  actionGroup.setAttribute?.("aria-label", "操作ツール");
  wrapper.appendChild?.(actionGroup);

  const panBtn = doc.createElement("button") as HTMLButtonElement;
  panBtn.type = "button";
  setActionButtonLabel(doc, panBtn, ACTION_SPECS.pan.label);
  panBtn.className = "palette-action-btn palette-pan-btn";
  panBtn.setAttribute?.("data-testid", "palette-pan-btn");
  panBtn.setAttribute?.("aria-pressed", "false");
  panBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(panBtn, e);
    options.onPanMode?.();
  });
  actionGroup.appendChild?.(panBtn);

  const directionIndicator = doc.createElement("span");
  directionIndicator.className = "direction-indicator";
  directionIndicator.textContent = "向き：E";
  actionGroup.appendChild?.(directionIndicator);

  const rotateBtn = doc.createElement("button") as HTMLButtonElement;
  rotateBtn.type = "button";
  setActionButtonLabel(doc, rotateBtn, ACTION_SPECS.rotate.label, ACTION_SPECS.rotate.hotkey);
  rotateBtn.className = "palette-action-btn palette-rotate-btn";
  rotateBtn.setAttribute?.("data-testid", "palette-rotate-btn");
  rotateBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(rotateBtn, e);
    options.onRotate();
  });
  actionGroup.appendChild?.(rotateBtn);

  const demolishBtn = doc.createElement("button") as HTMLButtonElement;
  demolishBtn.type = "button";
  setActionButtonLabel(doc, demolishBtn, ACTION_SPECS.demolish.label, ACTION_SPECS.demolish.hotkey);
  demolishBtn.className = "palette-action-btn palette-demolish-btn";
  demolishBtn.setAttribute?.("data-testid", "palette-demolish-btn");
  demolishBtn.setAttribute?.("aria-pressed", "false");
  demolishBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(demolishBtn, e);
    options.onDemolish();
  });
  actionGroup.appendChild?.(demolishBtn);

  const inspectBtn = doc.createElement("button") as HTMLButtonElement;
  inspectBtn.type = "button";
  setActionButtonLabel(doc, inspectBtn, ACTION_SPECS.inspect.label, ACTION_SPECS.inspect.hotkey);
  inspectBtn.className = "palette-action-btn palette-inspect-btn";
  inspectBtn.setAttribute?.("data-testid", "palette-inspect-btn");
  inspectBtn.setAttribute?.("aria-pressed", "false");
  inspectBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(inspectBtn, e);
    options.onInspectToggle();
  });
  actionGroup.appendChild?.(inspectBtn);

  const cornerBtn = doc.createElement("button") as HTMLButtonElement;
  cornerBtn.type = "button";
  setActionButtonLabel(doc, cornerBtn, ACTION_SPECS.corner.label, ACTION_SPECS.corner.hotkey);
  cornerBtn.className = "palette-action-btn palette-corner-btn";
  cornerBtn.setAttribute?.("data-testid", "palette-corner-btn");
  cornerBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(cornerBtn, e);
    options.onFlipCorner?.();
  });
  actionGroup.appendChild?.(cornerBtn);

  const eyedropBtn = doc.createElement("button") as HTMLButtonElement;
  eyedropBtn.type = "button";
  setActionButtonLabel(doc, eyedropBtn, ACTION_SPECS.eyedrop.label, ACTION_SPECS.eyedrop.hotkey);
  eyedropBtn.className = "palette-action-btn palette-eyedrop-btn";
  eyedropBtn.setAttribute?.("data-testid", "palette-eyedrop-btn");
  eyedropBtn.setAttribute?.("aria-pressed", "false");
  eyedropBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(eyedropBtn, e);
    options.onEyedropMode?.();
  });
  actionGroup.appendChild?.(eyedropBtn);

  const xrayBtn = doc.createElement("button") as HTMLButtonElement;
  xrayBtn.type = "button";
  setActionButtonLabel(doc, xrayBtn, ACTION_SPECS.xray.label, ACTION_SPECS.xray.hotkey);
  xrayBtn.className = "palette-action-btn palette-xray-btn";
  xrayBtn.setAttribute?.("data-testid", "palette-xray-btn");
  xrayBtn.setAttribute?.("aria-pressed", "false");
  xrayBtn.addEventListener?.("click", (e?: unknown) => {
    blurIfPointerClick(xrayBtn, e);
    options.onToggleXRay?.();
  });
  actionGroup.appendChild?.(xrayBtn);

  // Anchored floating sub-tray for variant / outputSplit / recipe / filter / undergroundMode chip selectors
  const preselectBar = doc.createElement("div");
  preselectBar.className = "palette-preselect-bar";
  preselectBar.setAttribute?.("data-testid", "palette-preselect-bar");
  preselectBar.setAttribute?.("data-visible", "false");
  wrapper.appendChild?.(preselectBar);

  // Variant chip row (Wave 1 categories with >1 variants)
  const variantChipsEl = doc.createElement("div");
  variantChipsEl.className = "preselect-chip-row palette-variant-chips";
  variantChipsEl.setAttribute?.("data-testid", "palette-variant-chips");
  if (variantChipsEl.style) {
    variantChipsEl.style.display = "none";
  }
  preselectBar.appendChild?.(variantChipsEl);

  const variantChipMap: Record<string, HTMLButtonElement> = {};
  let lastVariantBuilding: Exclude<BuildingType, "hub"> | null = null;

  function populatePreselectVariants(buildingType: Exclude<BuildingType, "hub">): void {
    variantChipsEl.innerHTML = "";
    for (const key of Object.keys(variantChipMap)) {
      delete variantChipMap[key];
    }
    variantChipsEl.appendChild?.(createPreselectGroupLabel(doc, "仕様"));
    const variants = getBuildingVariants(buildingType);
    for (const def of variants) {
      const chip = doc.createElement("button") as HTMLButtonElement;
      chip.type = "button";
      chip.className = "preselect-chip palette-variant-chip";
      chip.setAttribute?.("data-variant-id", def.id);
      chip.setAttribute?.("data-building-type", buildingType);
      chip.setAttribute?.("aria-pressed", "false");

      const icon = createBuildingIconCanvas(doc, buildingType, "E", 32, def.id);
      icon.className = "palette-variant-icon";
      chip.appendChild?.(icon);

      const textWrap = doc.createElement("span");
      textWrap.className = "preselect-chip-text";

      const labelEl = doc.createElement("span");
      labelEl.className = "preselect-chip-name";
      labelEl.textContent = def.width > 1 || def.height > 1 ? `${def.nameJa} (${def.width}×${def.height})` : def.nameJa;
      textWrap.appendChild?.(labelEl);

      const specEl = doc.createElement("span");
      specEl.className = "preselect-chip-spec";
      specEl.textContent = `${formatCompactCostMap(def.cost)} · ${formatVariantPowerShort(def)}`;
      textWrap.appendChild?.(specEl);

      chip.appendChild?.(textWrap);

      chip.addEventListener?.("click", (e?: unknown) => {
        blurIfPointerClick(chip, e);
        if (chip.disabled) return;
        options.onSelectVariant?.(buildingType, def.id);
      });

      variantChipsEl.appendChild?.(chip);
      variantChipMap[def.id] = chip;
    }
    lastVariantBuilding = buildingType;
  }

  // Upgrade level chip row (Lv.1 / Lv.2 / Lv.3 for upgradeable building categories)
  const levelChipsEl = doc.createElement("div");
  levelChipsEl.className = "preselect-chip-row palette-level-chips";
  levelChipsEl.setAttribute?.("data-testid", "palette-level-chips");
  if (levelChipsEl.style) {
    levelChipsEl.style.display = "none";
  }
  preselectBar.appendChild?.(levelChipsEl);

  levelChipsEl.appendChild?.(createPreselectGroupLabel(doc, "強化段階"));
  const levelChipMap: Record<UpgradeLevel, { btn: HTMLButtonElement; specEl: HTMLElement }> = {} as Record<
    UpgradeLevel,
    { btn: HTMLButtonElement; specEl: HTMLElement }
  >;
  for (const level of UPGRADE_LEVELS) {
    const chip = doc.createElement("button") as HTMLButtonElement;
    chip.type = "button";
    chip.className = "preselect-chip palette-level-chip";
    chip.setAttribute?.("data-upgrade-level", String(level));
    chip.setAttribute?.("aria-pressed", level === 1 ? "true" : "false");

    const textWrap = doc.createElement("span");
    textWrap.className = "preselect-chip-text";

    const nameEl = doc.createElement("span");
    nameEl.className = "preselect-chip-name";
    nameEl.textContent = `Lv.${level}`;
    textWrap.appendChild?.(nameEl);

    const specEl = doc.createElement("span");
    specEl.className = "preselect-chip-spec";
    specEl.textContent = level === 1 ? "標準" : "";
    textWrap.appendChild?.(specEl);

    chip.appendChild?.(textWrap);
    chip.addEventListener?.("click", (e?: unknown) => {
      blurIfPointerClick(chip, e);
      options.onSelectUpgradeLevel?.(level);
    });
    levelChipsEl.appendChild?.(chip);
    levelChipMap[level] = { btn: chip, specEl };
  }

  // Output split mode chips (for 2x2 crafters: arc_smelter / press_assembler)
  const outputSplitChipsEl = doc.createElement("div");
  outputSplitChipsEl.className = "preselect-chip-row palette-output-split-chips";
  outputSplitChipsEl.setAttribute?.("data-testid", "palette-output-split-chips");
  if (outputSplitChipsEl.style) {
    outputSplitChipsEl.style.display = "none";
  }
  preselectBar.appendChild?.(outputSplitChipsEl);

  const outputSplitChipMap: Record<OutputSplitMode, HTMLButtonElement> = {} as Record<
    OutputSplitMode,
    HTMLButtonElement
  >;
  outputSplitChipsEl.appendChild?.(createPreselectGroupLabel(doc, "出力分配"));
  for (const [mode, label] of [
    ["balanced", "均等"],
    ["slag_right", "右口スラグ"],
  ] as const) {
    const chip = doc.createElement("button") as HTMLButtonElement;
    chip.type = "button";
    chip.className = "preselect-chip palette-output-split-chip";
    chip.setAttribute?.("data-output-split", mode);
    chip.setAttribute?.("aria-pressed", mode === "balanced" ? "true" : "false");
    chip.textContent = label;
    chip.addEventListener?.("click", (e?: unknown) => {
      blurIfPointerClick(chip, e);
      options.onSelectOutputSplit?.(mode);
    });
    outputSplitChipsEl.appendChild?.(chip);
    outputSplitChipMap[mode] = chip;
  }

  // Recipe chip row (smelter / assembler)
  const recipeChipsEl = doc.createElement("div");
  recipeChipsEl.className = "preselect-chip-row palette-recipe-chips";
  recipeChipsEl.setAttribute?.("data-testid", "palette-recipe-chips");
  if (recipeChipsEl.style) {
    recipeChipsEl.style.display = "none";
  }
  preselectBar.appendChild?.(recipeChipsEl);

  const recipeChipMap: Record<string, { btn: HTMLButtonElement; specEl: HTMLElement }> = {};
  let lastRecipeSpecKey: string | null = null;

  function populatePreselectRecipes(buildingType: "smelter" | "assembler"): void {
    recipeChipsEl.innerHTML = "";
    for (const key of Object.keys(recipeChipMap)) {
      delete recipeChipMap[key];
    }
    recipeChipsEl.appendChild?.(createPreselectGroupLabel(doc, "レシピ"));
    for (const [id, recipe] of Object.entries(RECIPE_CATALOG)) {
      if (recipe.building !== buildingType) continue;
      const chip = doc.createElement("button") as HTMLButtonElement;
      chip.type = "button";
      chip.className = "preselect-chip palette-recipe-chip";
      chip.setAttribute?.("data-recipe-id", id);
      chip.setAttribute?.("aria-pressed", "false");

      const firstOutputMat = Object.keys(recipe.outputs)[0] as MaterialId | undefined;
      if (firstOutputMat) {
        const icon = createMaterialIconCanvas(doc, firstOutputMat, 16);
        chip.appendChild?.(icon);
      }

      const textWrap = doc.createElement("span");
      textWrap.className = "preselect-chip-text";

      const labelEl = doc.createElement("span");
      labelEl.className = "preselect-chip-name";
      labelEl.textContent = recipe.nameJa;
      textWrap.appendChild?.(labelEl);

      const specEl = doc.createElement("span");
      specEl.className = "preselect-chip-spec";
      const uiSummary = formatEffectiveRecipeSummary(recipe, buildingType, "standard", 1);
      const powerKw = getEffectiveActivePowerKw({
        type: buildingType,
        variantId: "standard",
        recipeId: id as RecipeId,
        upgradeLevel: 1,
      });
      specEl.textContent = `${uiSummary} · ${powerKw}kW`;
      textWrap.appendChild?.(specEl);

      chip.appendChild?.(textWrap);

      chip.addEventListener?.("click", (e?: unknown) => {
        blurIfPointerClick(chip, e);
        if (chip.disabled) return;
        options.onSelectRecipe?.(id as RecipeId);
      });

      recipeChipsEl.appendChild?.(chip);
      recipeChipMap[id] = { btn: chip, specEl };
    }
    lastRecipeBuilding = buildingType;
    lastRecipeSpecKey = null;
  }

  // Filter chip 5x3 grid (なし + 14 materials)
  const filterChipsEl = doc.createElement("div");
  filterChipsEl.className = "filter-chip-grid palette-filter-chips";
  filterChipsEl.setAttribute?.("data-testid", "palette-filter-chips");
  if (filterChipsEl.style) {
    filterChipsEl.style.display = "none";
  }
  preselectBar.appendChild?.(filterChipsEl);

  const filterChipMap: Record<string, HTMLButtonElement> = {};
  {
    filterChipsEl.appendChild?.(createPreselectGroupLabel(doc, "選別素材"));
    const noneChip = doc.createElement("button") as HTMLButtonElement;
    noneChip.type = "button";
    noneChip.className = "preselect-chip palette-filter-chip";
    noneChip.setAttribute?.("data-filter-material", "");
    noneChip.setAttribute?.("aria-pressed", "true");
    noneChip.textContent = "なし";
    noneChip.addEventListener?.("click", () => options.onSelectFilter?.(null));
    filterChipsEl.appendChild?.(noneChip);
    filterChipMap[""] = noneChip;

    for (const [id, material] of Object.entries(MATERIAL_CATALOG)) {
      const chip = doc.createElement("button") as HTMLButtonElement;
      chip.type = "button";
      chip.className = "preselect-chip palette-filter-chip";
      chip.setAttribute?.("data-filter-material", id);
      chip.setAttribute?.("aria-pressed", "false");

      const icon = createMaterialIconCanvas(doc, id as MaterialId, 16);
      const labelEl = doc.createElement("span");
      labelEl.textContent = material.nameJa;

      chip.appendChild?.(icon);
      chip.appendChild?.(labelEl);
      chip.addEventListener?.("click", () => options.onSelectFilter?.(id as MaterialId));
      filterChipsEl.appendChild?.(chip);
      filterChipMap[id] = chip;
    }
  }

  // Underground mode chips (自動 / 入口 / 出口)
  const undergroundChipsEl = doc.createElement("div");
  undergroundChipsEl.className = "preselect-chip-row palette-underground-chips";
  undergroundChipsEl.setAttribute?.("data-testid", "palette-underground-chips");
  if (undergroundChipsEl.style) {
    undergroundChipsEl.style.display = "none";
  }
  preselectBar.appendChild?.(undergroundChipsEl);

  undergroundChipsEl.appendChild?.(createPreselectGroupLabel(doc, "接続方向"));
  const undergroundModes: ReadonlyArray<{ value: UndergroundMode | null; attr: string; label: string }> = [
    { value: null, attr: "", label: "自動" },
    { value: "in", attr: "in", label: "入口" },
    { value: "out", attr: "out", label: "出口" },
  ];
  const undergroundChipMap: Record<string, HTMLButtonElement> = {};
  for (const modeOpt of undergroundModes) {
    const chip = doc.createElement("button") as HTMLButtonElement;
    chip.type = "button";
    chip.className = "preselect-chip palette-underground-chip";
    chip.setAttribute?.("data-underground-mode", modeOpt.attr);
    chip.setAttribute?.("aria-pressed", modeOpt.value === null ? "true" : "false");
    chip.textContent = modeOpt.label;
    chip.addEventListener?.("click", () => options.onSelectUndergroundMode?.(modeOpt.value));
    undergroundChipsEl.appendChild?.(chip);
    undergroundChipMap[modeOpt.attr] = chip;
  }

  // Feedback toast
  const feedbackElement = doc.createElement("span");
  feedbackElement.className = "palette-feedback";
  feedbackElement.setAttribute?.("role", "status");
  feedbackElement.setAttribute?.("aria-live", "polite");
  wrapper.appendChild?.(feedbackElement);

  // Mobile/coarse-pointer floating thumb quick pill (shown in place / demolish modes)
  const touchQuickPill = doc.createElement("div");
  touchQuickPill.className = "touch-quick-pill";
  touchQuickPill.setAttribute?.("data-testid", "touch-quick-pill");

  const quickRotateBtn = doc.createElement("button") as HTMLButtonElement;
  quickRotateBtn.type = "button";
  quickRotateBtn.className = "quick-pill-btn quick-pill-rotate-btn";
  quickRotateBtn.textContent = "向き:E ↻";
  quickRotateBtn.addEventListener?.("click", () => options.onRotate());
  touchQuickPill.appendChild?.(quickRotateBtn);

  const quickDragBtn = doc.createElement("button") as HTMLButtonElement;
  quickDragBtn.type = "button";
  quickDragBtn.className = "quick-pill-btn quick-pill-drag-btn";
  quickDragBtn.textContent = "連続敷設";
  quickDragBtn.addEventListener?.("click", () => options.onToggleTouchDrag?.());
  touchQuickPill.appendChild?.(quickDragBtn);

  const quickCornerBtn = doc.createElement("button") as HTMLButtonElement;
  quickCornerBtn.type = "button";
  quickCornerBtn.className = "quick-pill-btn quick-pill-corner-btn";
  quickCornerBtn.textContent = "L字反転";
  quickCornerBtn.addEventListener?.("click", () => options.onFlipCorner?.());
  touchQuickPill.appendChild?.(quickCornerBtn);

  const quickCancelBtn = doc.createElement("button") as HTMLButtonElement;
  quickCancelBtn.type = "button";
  quickCancelBtn.className = "quick-pill-btn quick-pill-cancel-btn";
  quickCancelBtn.textContent = "✕ 解除";
  quickCancelBtn.addEventListener?.("click", () => options.onCancelMode?.());
  touchQuickPill.appendChild?.(quickCancelBtn);

  wrapper.appendChild?.(touchQuickPill);

  let lastRecipeBuilding: "smelter" | "assembler" | null = null;
  let xrayActive = false;
  let feedbackTimer: ReturnType<typeof setTimeout> | null = null;

  populatePreselectRecipes("smelter");

  const handleKeyDown = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      hideTooltip();
    }
  };
  doc.addEventListener?.("keydown", handleKeyDown);

  function applyXRayStyle(): void {
    xrayBtn.classList?.toggle?.("active", xrayActive);
    xrayBtn.classList?.toggle?.("selected", xrayActive);
    xrayBtn.setAttribute?.("aria-pressed", xrayActive ? "true" : "false");
  }

  function updateClasses(inputState: InputState): void {
    for (const type of BUILDING_TYPES) {
      const btn = buildingButtons[type];
      if (!btn) continue;
      const isSelected = inputState.selectedBuilding === type && inputState.mode === "place";
      btn.classList?.toggle?.("selected", isSelected);
      btn.setAttribute?.("aria-pressed", isSelected ? "true" : "false");
    }

    const isPan = inputState.mode === "pan";
    panBtn.classList?.toggle?.("selected", isPan);
    panBtn.setAttribute?.("aria-pressed", isPan ? "true" : "false");

    const isInspect = inputState.mode === "inspect";
    inspectBtn.classList?.toggle?.("selected", isInspect);
    inspectBtn.setAttribute?.("aria-pressed", isInspect ? "true" : "false");

    const isDemolish = inputState.mode === "demolish";
    demolishBtn.classList?.toggle?.("selected", isDemolish);
    demolishBtn.setAttribute?.("aria-pressed", isDemolish ? "true" : "false");

    cornerBtn.setAttribute?.("data-corner", inputState.cornerFirst);
    cornerBtn.title = `L字経路優先: ${inputState.cornerFirst === "x" ? "横方向先 (X→Y)" : "縦方向先 (Y→X)"}`;

    const isEyedrop = Boolean(inputState.eyedropPending);
    eyedropBtn.classList?.toggle?.("selected", isEyedrop);
    eyedropBtn.setAttribute?.("aria-pressed", isEyedrop ? "true" : "false");

    applyXRayStyle();
  }

  function sync(world: WorldState, inputState: InputState): void {
    lastWorld = world;
    lastInputState = inputState;
    updateClasses(inputState);

    directionIndicator.textContent = `向き：${inputState.direction}`;

    // Building lock & insufficient-cost affordance
    for (const type of BUILDING_TYPES) {
      const btn = buildingButtons[type];
      if (!btn) continue;
      const unlocked = isBuildingUnlocked(world, type);
      if (!unlocked) {
        btn.disabled = true;
        btn.classList?.add?.("locked");
        btn.classList?.remove?.("insufficient-cost");
        btn.setAttribute?.("data-insufficient-cost", "false");
        btn.title = `${getBuildingDisplayName(type)} - 未解放（テック研究が必要）`;
      } else {
        const missing = getMissingCostParts(world, type);
        const insufficient = missing.length > 0;
        btn.disabled = false;
        btn.classList?.remove?.("locked");
        btn.classList?.toggle?.("insufficient-cost", insufficient);
        btn.setAttribute?.("data-insufficient-cost", insufficient ? "true" : "false");
        const baseTitle = `${getBuildingDisplayName(type)} [${BUILDING_HOTKEYS[type]}] - ${formatBuildingCost(type)} / ${BUILDING_POWER_TEXT[type]}`;
        btn.title = insufficient ? `${baseTitle} (不足: ${missing.join(", ")})` : baseTitle;
      }
    }

    if (hoveredBuilding) {
      tooltipEl.textContent = buildTooltipText(hoveredBuilding, world, inputState);
    }

    // Sync anchored pre-selection chip tray
    const isPlace = inputState.mode === "place";
    const selected = inputState.selectedBuilding;
    const variantsForSelected = selected ? getBuildingVariants(selected) : [];
    const showVariants = isPlace && selected !== null && variantsForSelected.length > 1;
    const showUpgradeLevel = isPlace && selected !== null && isBuildingUpgradeable(selected);
    const rawSelectedVariant = selected ? getSelectedVariant(inputState, selected) : "standard";
    const activeVariant: BuildingVariantId =
      selected && isVariantUnlocked(world, selected, rawSelectedVariant)
        ? rawSelectedVariant
        : "standard";
    const showOutputSplit =
      isPlace && selected !== null && supportsOutputSplit({ type: selected, variantId: activeVariant });
    const showRecipe = isPlace && (selected === "smelter" || selected === "assembler");
    const showFilter = isPlace && selected === "filter_splitter";
    const showUnderground = isPlace && selected === "underground_belt";
    const showPreselect =
      showVariants || showUpgradeLevel || showOutputSplit || showRecipe || showFilter || showUnderground;

    preselectBar.classList?.toggle?.("visible", showPreselect);
    preselectBar.setAttribute?.("data-visible", showPreselect ? "true" : "false");

    if (showVariants && selected) {
      if (lastVariantBuilding !== selected) {
        populatePreselectVariants(selected);
      }
      for (const def of variantsForSelected) {
        const chip = variantChipMap[def.id];
        if (!chip) continue;
        const unlocked = isVariantUnlocked(world, selected, def.id);
        const isActive = unlocked && def.id === activeVariant;
        chip.disabled = !unlocked;
        chip.classList?.toggle?.("locked", !unlocked);
        chip.setAttribute?.("data-locked", unlocked ? "false" : "true");
        chip.setAttribute?.("aria-disabled", unlocked ? "false" : "true");
        chip.classList?.toggle?.("active", isActive);
        chip.setAttribute?.("aria-pressed", isActive ? "true" : "false");
        if (!unlocked && def.requiredTech) {
          const reqTechName = TECH_CATALOG[def.requiredTech]?.nameJa ?? def.requiredTech;
          chip.title = `${def.nameJa} - 要研究: ${reqTechName} (${def.descriptionJa})`;
        } else {
          chip.title = `${def.nameJa} - ${def.descriptionJa}`;
        }
      }
      if (variantChipsEl.style) {
        variantChipsEl.style.display = "";
      }
    } else if (variantChipsEl.style) {
      variantChipsEl.style.display = "none";
    }

    if (showUpgradeLevel && selected) {
      const activeLevel = getSelectedUpgradeLevel(inputState);
      for (const level of UPGRADE_LEVELS) {
        const entry = levelChipMap[level];
        if (!entry) continue;
        const isActive = level === activeLevel;
        entry.btn.classList?.toggle?.("active", isActive);
        entry.btn.setAttribute?.("aria-pressed", isActive ? "true" : "false");
        const ratioLabel = formatPaletteUpgradeLevelLabelJa(selected, activeVariant, level);
        const totalCost = getTotalBuildingCost(selected, activeVariant, level);
        const affordable = Object.entries(totalCost).every(
          ([mat, amt]) => (world.stockpile?.[mat as MaterialId] ?? 0) >= (amt ?? 0)
        );
        entry.specEl.textContent = `${ratioLabel} · ${formatCompactCostMap(totalCost)}`;
        entry.btn.classList?.toggle?.("insufficient-cost", !affordable);
        entry.btn.title = `Lv.${level} (${ratioLabel}) — 合計コスト: ${formatCompactCostMap(totalCost)}`;
      }
      if (levelChipsEl.style) {
        levelChipsEl.style.display = "";
      }
    } else if (levelChipsEl.style) {
      levelChipsEl.style.display = "none";
    }

    if (showOutputSplit) {
      const activeSplit = getSelectedOutputSplit(inputState);
      for (const [modeKey, chip] of Object.entries(outputSplitChipMap)) {
        const isActive = modeKey === activeSplit;
        chip.classList?.toggle?.("active", isActive);
        chip.setAttribute?.("aria-pressed", isActive ? "true" : "false");
      }
      if (outputSplitChipsEl.style) {
        outputSplitChipsEl.style.display = "";
      }
    } else if (outputSplitChipsEl.style) {
      outputSplitChipsEl.style.display = "none";
    }

    if (showRecipe && (selected === "smelter" || selected === "assembler")) {
      if (lastRecipeBuilding !== selected) {
        populatePreselectRecipes(selected);
      }
      const activeLevel = getSelectedUpgradeLevel(inputState);
      const specKey = `${selected}:${activeVariant}:${activeLevel}`;
      const specChanged = specKey !== lastRecipeSpecKey;
      const defaultRecipe: RecipeId = selected === "smelter" ? "iron_plate" : "iron_gear";
      const candidate = inputState.selectedRecipe;
      const validSelected =
        candidate &&
        RECIPE_CATALOG[candidate]?.building === selected &&
        isRecipeUnlocked(world, candidate)
          ? candidate
          : defaultRecipe;

      for (const [id, entry] of Object.entries(recipeChipMap)) {
        const chip = entry.btn;
        const recipe = RECIPE_CATALOG[id as RecipeId];
        const unlocked = isRecipeUnlocked(world, id as RecipeId);
        const isActive = id === validSelected;
        chip.disabled = !unlocked;
        chip.setAttribute?.("aria-disabled", unlocked ? "false" : "true");
        chip.classList?.toggle?.("active", isActive);
        chip.setAttribute?.("aria-pressed", isActive ? "true" : "false");
        if (recipe) {
          const uiSummary = formatEffectiveRecipeSummary(recipe, selected, activeVariant, activeLevel);
          const powerKw = getEffectiveActivePowerKw({
            type: selected,
            variantId: activeVariant,
            recipeId: id as RecipeId,
            upgradeLevel: activeLevel,
          });
          if (specChanged) {
            entry.specEl.textContent = `${uiSummary} · ${powerKw}kW`;
          }
          chip.title = unlocked
            ? `${recipe.nameJa}: ${uiSummary} / 消費 ${powerKw}kW`
            : `要研究 (${uiSummary} / 消費 ${powerKw}kW)`;
        } else {
          chip.title = unlocked ? id : "要研究";
        }
      }
      lastRecipeSpecKey = specKey;
      if (recipeChipsEl.style) {
        recipeChipsEl.style.display = "";
      }
    } else if (recipeChipsEl.style) {
      recipeChipsEl.style.display = "none";
    }

    if (showFilter) {
      const activeFilter = inputState.selectedFilter ?? "";
      for (const [matKey, chip] of Object.entries(filterChipMap)) {
        const isActive = matKey === activeFilter;
        chip.classList?.toggle?.("active", isActive);
        chip.setAttribute?.("aria-pressed", isActive ? "true" : "false");
      }
      if (filterChipsEl.style) {
        filterChipsEl.style.display = "";
      }
    } else if (filterChipsEl.style) {
      filterChipsEl.style.display = "none";
    }

    if (showUnderground) {
      const activeMode = inputState.selectedUndergroundMode ?? "";
      for (const [modeKey, chip] of Object.entries(undergroundChipMap)) {
        const isActive = modeKey === activeMode;
        chip.classList?.toggle?.("active", isActive);
        chip.setAttribute?.("aria-pressed", isActive ? "true" : "false");
      }
      if (undergroundChipsEl.style) {
        undergroundChipsEl.style.display = "";
      }
    } else if (undergroundChipsEl.style) {
      undergroundChipsEl.style.display = "none";
    }

    // Sync mobile thumb quick pill
    const showQuickPill =
      (inputState.mode === "place" && inputState.selectedBuilding !== null) ||
      inputState.mode === "demolish";
    touchQuickPill.classList?.toggle?.("visible", showQuickPill);
    touchQuickPill.setAttribute?.("data-visible", showQuickPill ? "true" : "false");

    quickRotateBtn.textContent = `向き:${inputState.direction} ↻`;
    if (quickRotateBtn.style) {
      quickRotateBtn.style.display = inputState.mode === "place" ? "" : "none";
    }

    const isBelt = inputState.mode === "place" && inputState.selectedBuilding === "belt";
    const isDemolish = inputState.mode === "demolish";
    const showDragToggle = isBelt || isDemolish;
    if (quickDragBtn.style) {
      quickDragBtn.style.display = showDragToggle ? "" : "none";
    }
    quickDragBtn.textContent = isDemolish ? "範囲解体" : "連続敷設";
    const dragActive = Boolean(inputState.touchDragEnabled);
    quickDragBtn.classList?.toggle?.("active", dragActive);
    quickDragBtn.setAttribute?.("aria-pressed", dragActive ? "true" : "false");

    if (quickCornerBtn.style) {
      quickCornerBtn.style.display = isBelt ? "" : "none";
    }
    quickCornerBtn.setAttribute?.("data-corner", inputState.cornerFirst);

    if (hoveredBuilding) {
      repositionTooltip();
    }
  }

  function setFeedback(message: string | null, tone: FeedbackTone = "error"): void {
    if (feedbackTimer !== null) {
      clearTimeout(feedbackTimer);
      feedbackTimer = null;
    }
    feedbackElement.classList?.remove?.("tone-error");
    feedbackElement.classList?.remove?.("tone-info");
    feedbackElement.classList?.remove?.("tone-success");
    if (message) {
      feedbackElement.textContent = message;
      feedbackElement.setAttribute?.("data-tone", tone);
      feedbackElement.classList?.add?.("visible");
      feedbackElement.classList?.add?.(`tone-${tone}`);
      feedbackTimer = setTimeout(() => {
        feedbackTimer = null;
        feedbackElement.textContent = "";
        feedbackElement.setAttribute?.("data-tone", "");
        feedbackElement.classList?.remove?.("visible");
        feedbackElement.classList?.remove?.("tone-error");
        feedbackElement.classList?.remove?.("tone-info");
        feedbackElement.classList?.remove?.("tone-success");
      }, 2500);
    } else {
      feedbackElement.textContent = "";
      feedbackElement.setAttribute?.("data-tone", "");
      feedbackElement.classList?.remove?.("visible");
    }
  }

  function setXRayActive(active: boolean): void {
    xrayActive = active;
    applyXRayStyle();
  }

  function destroy(): void {
    if (feedbackTimer !== null) {
      clearTimeout(feedbackTimer);
      feedbackTimer = null;
    }
    doc.removeEventListener?.("keydown", handleKeyDown);
    if (wrapper.parentNode === container) {
      container.removeChild?.(wrapper);
    } else {
      wrapper.remove?.();
    }
  }

  return { sync, setFeedback, setXRayActive, destroy };
}
