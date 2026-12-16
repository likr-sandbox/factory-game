// Japanese bottom building palette bar for building selection and actions
import type { WorldState, BuildingType, RecipeId, MaterialId, UndergroundMode } from "../sim/types";
import type { InputState } from "../game/input";
import { RECIPE_CATALOG, MATERIAL_CATALOG } from "../sim/catalog";
import { isBuildingUnlocked, isRecipeUnlocked } from "../sim/progression";
import { drawBuilding } from "../game/sprites/buildings";

export interface PaletteBarOptions {
  onBuildingSelect: (building: Exclude<BuildingType, "hub">) => void;
  onRotate: () => void;
  onDemolish: () => void;
  onInspectToggle: () => void;
  onPanMode?: () => void;
  onSelectRecipe?: (recipeId: RecipeId | null) => void;
  onSelectFilter?: (material: MaterialId | null) => void;
  onSelectUndergroundMode?: (mode: UndergroundMode | null) => void;
  onFlipCorner?: () => void;
  onEyedropMode?: () => void;
  onToggleXRay?: () => void;
}

export interface PaletteBarHandle {
  sync: (world: WorldState, inputState: InputState) => void;
  setFeedback: (message: string | null) => void;
  setXRayActive?: (active: boolean) => void;
  destroy: () => void;
}

const BUILDING_LABELS: Record<string, string> = {
  miner: "採掘機", belt: "コンベア", splitter: "分配器",
  filter_splitter: "フィルター分配機", underground_belt: "交差ブリッジ",
  smelter: "溶鉱炉", assembler: "組立機", recycler: "不純物処理炉", sensor: "センサー",
  coal_generator: "石炭火力",
};

const ACTION_LABELS = {
  rotate: "回転 [R]",
  demolish: "撤去 [X]",
  inspect: "調査",
  corner: "コーナー切替 [Tab]",
  eyedrop: "スポイト [Q]",
  xray: "透過 [V]",
};

export function mountPaletteBar(container: HTMLElement, options: PaletteBarOptions): PaletteBarHandle {
  const doc = container.ownerDocument;
  container.innerHTML = "";

  const wrapper = doc.createElement("div");
  wrapper.className = "palette-wrapper";
  wrapper.style.cssText = "display:flex;align-items:center;flex-wrap:nowrap;overflow-x:auto;gap:6px;width:100%";
  container.appendChild(wrapper);

  const buildingGroup = doc.createElement("div");
  buildingGroup.className = "palette-building-group";
  buildingGroup.style.cssText = "display:flex;gap:6px;flex-shrink:0";
  wrapper.appendChild(buildingGroup);

  const buildingButtons: Record<string, HTMLButtonElement> = {};
  const buildingTypes: Array<Exclude<BuildingType, "hub">> = ["miner", "belt", "splitter", "filter_splitter", "underground_belt", "smelter", "assembler", "recycler", "sensor", "coal_generator"];

  for (const type of buildingTypes) {
    const btn = doc.createElement("button");
    btn.className = "palette-btn";
    btn.setAttribute?.("data-building", type);
    btn.setAttribute?.("data-testid", `palette-building-${type}`);
    btn.style.cssText = "display:flex;align-items:center;gap:6px;padding:6px 10px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px;font-family:'Segoe UI',sans-serif;white-space:nowrap";
    
    // Create canvas icon (32x32) with safe DOM stub handling
    const canvas = doc.createElement("canvas");
    canvas.width = 32;
    canvas.height = 32;
    canvas.className = "palette-icon";
    
    // Draw building preview if canvas context is available
    if (typeof (canvas as unknown as Record<string, unknown>).getContext === "function" || typeof HTMLCanvasElement !== "undefined") {
      try {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          drawBuilding(ctx, type, "E", 0, false);
        }
      } catch {
        // Safe fallback: skip drawing in stub environments
      }
    }
    
    // Create label span
    const label = doc.createElement("span");
    label.className = "palette-label";
    label.textContent = BUILDING_LABELS[type] ?? type;
    
    btn.appendChild(canvas);
    btn.appendChild(label);
    btn.addEventListener?.("click", () => options.onBuildingSelect(type));
    buildingGroup.appendChild(btn);
    buildingButtons[type] = btn;
  }

  const actionGroup = doc.createElement("div");
  actionGroup.className = "palette-action-group";
  actionGroup.style.cssText = "display:flex;gap:6px;flex-shrink:0;align-items:center";
  wrapper.appendChild(actionGroup);

  // Pan mode button (移動)
  const panBtn = doc.createElement("button");
  panBtn.textContent = "移動";
  panBtn.className = "palette-action-btn palette-pan-btn";
  panBtn.setAttribute?.("data-testid", "palette-pan-btn");
  panBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px;white-space:nowrap";
  panBtn.addEventListener?.("click", () => options.onPanMode?.());
  actionGroup.appendChild(panBtn);

  const directionIndicator = doc.createElement("span");
  directionIndicator.className = "direction-indicator";
  directionIndicator.style.cssText = "font-size:12px;color:#eaeaea;margin-right:4px;white-space:nowrap";
  actionGroup.appendChild(directionIndicator);

  const rotateBtn = doc.createElement("button");
  rotateBtn.textContent = ACTION_LABELS.rotate;
  rotateBtn.className = "palette-action-btn palette-rotate-btn";
  rotateBtn.setAttribute?.("data-testid", "palette-rotate-btn");
  rotateBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px;white-space:nowrap";
  rotateBtn.addEventListener?.("click", options.onRotate);
  actionGroup.appendChild(rotateBtn);

  const demolishBtn = doc.createElement("button");
  demolishBtn.textContent = ACTION_LABELS.demolish;
  demolishBtn.className = "palette-action-btn palette-demolish-btn";
  demolishBtn.setAttribute?.("data-testid", "palette-demolish-btn");
  demolishBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px;white-space:nowrap";
  demolishBtn.addEventListener?.("click", options.onDemolish);
  actionGroup.appendChild(demolishBtn);

  const inspectBtn = doc.createElement("button");
  inspectBtn.textContent = ACTION_LABELS.inspect;
  inspectBtn.className = "palette-action-btn palette-inspect-btn";
  inspectBtn.setAttribute?.("data-testid", "palette-inspect-btn");
  inspectBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px;white-space:nowrap";
  inspectBtn.addEventListener?.("click", options.onInspectToggle);
  actionGroup.appendChild(inspectBtn);

  const cornerBtn = doc.createElement("button");
  cornerBtn.textContent = ACTION_LABELS.corner;
  cornerBtn.className = "palette-action-btn palette-corner-btn";
  cornerBtn.setAttribute?.("data-testid", "palette-corner-btn");
  cornerBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px;white-space:nowrap";
  cornerBtn.addEventListener?.("click", () => options.onFlipCorner?.());
  actionGroup.appendChild(cornerBtn);

  const eyedropBtn = doc.createElement("button");
  eyedropBtn.textContent = ACTION_LABELS.eyedrop;
  eyedropBtn.className = "palette-action-btn palette-eyedrop-btn";
  eyedropBtn.setAttribute?.("data-testid", "palette-eyedrop-btn");
  eyedropBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px;white-space:nowrap";
  eyedropBtn.addEventListener?.("click", () => options.onEyedropMode?.());
  actionGroup.appendChild(eyedropBtn);

  const xrayBtn = doc.createElement("button");
  xrayBtn.textContent = ACTION_LABELS.xray;
  xrayBtn.className = "palette-action-btn palette-xray-btn";
  xrayBtn.setAttribute?.("data-testid", "palette-xray-btn");
  xrayBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px;white-space:nowrap";
  xrayBtn.addEventListener?.("click", () => options.onToggleXRay?.());
  actionGroup.appendChild(xrayBtn);

  // Pre-selection bar for recipe / filter / undergroundMode before placing
  const preselectBar = doc.createElement("div");
  preselectBar.className = "palette-preselect-bar";
  preselectBar.setAttribute?.("data-testid", "palette-preselect-bar");
  preselectBar.style.cssText = "display:none;align-items:center;gap:6px;flex-shrink:0";
  wrapper.appendChild(preselectBar);

  const recipeSelect = doc.createElement("select");
  recipeSelect.className = "palette-recipe-select";
  recipeSelect.setAttribute?.("data-testid", "palette-recipe-select");
  recipeSelect.style.cssText = "display:none;padding:4px 6px;background:#0f3460;color:#eaeaea;border:1px solid #4a4a6a;border-radius:4px;font-size:12px";
  recipeSelect.addEventListener?.("change", (e) => {
    const target = e.target as HTMLSelectElement;
    options.onSelectRecipe?.(target.value ? (target.value as RecipeId) : null);
  });
  preselectBar.appendChild(recipeSelect);

  const filterSelect = doc.createElement("select");
  filterSelect.className = "palette-filter-select";
  filterSelect.setAttribute?.("data-testid", "palette-filter-select");
  filterSelect.style.cssText = "display:none;padding:4px 6px;background:#0f3460;color:#eaeaea;border:1px solid #4a4a6a;border-radius:4px;font-size:12px";
  {
    const noneOpt = doc.createElement("option");
    noneOpt.value = "";
    noneOpt.textContent = "フィルター: なし";
    filterSelect.appendChild(noneOpt);
    for (const [id, material] of Object.entries(MATERIAL_CATALOG)) {
      const opt = doc.createElement("option");
      opt.value = id;
      opt.textContent = material.nameJa;
      filterSelect.appendChild(opt);
    }
  }
  filterSelect.addEventListener?.("change", (e) => {
    const target = e.target as HTMLSelectElement;
    options.onSelectFilter?.(target.value ? (target.value as MaterialId) : null);
  });
  preselectBar.appendChild(filterSelect);

  const undergroundSelect = doc.createElement("select");
  undergroundSelect.className = "palette-underground-select";
  undergroundSelect.setAttribute?.("data-testid", "palette-underground-select");
  undergroundSelect.style.cssText = "display:none;padding:4px 6px;background:#0f3460;color:#eaeaea;border:1px solid #4a4a6a;border-radius:4px;font-size:12px";
  {
    const autoOpt = doc.createElement("option");
    autoOpt.value = "";
    autoOpt.textContent = "自動";
    undergroundSelect.appendChild(autoOpt);

    const inOpt = doc.createElement("option");
    inOpt.value = "in";
    inOpt.textContent = "入口 (in)";
    undergroundSelect.appendChild(inOpt);

    const outOpt = doc.createElement("option");
    outOpt.value = "out";
    outOpt.textContent = "出口 (out)";
    undergroundSelect.appendChild(outOpt);
  }
  undergroundSelect.addEventListener?.("change", (e) => {
    const target = e.target as HTMLSelectElement;
    options.onSelectUndergroundMode?.(
      target.value === "in" || target.value === "out" ? target.value : null
    );
  });
  preselectBar.appendChild(undergroundSelect);

  const feedbackElement = doc.createElement("span");
  feedbackElement.className = "palette-feedback";
  feedbackElement.style.cssText = "font-size:12px;color:#ff6b6b;margin-left:8px";
  wrapper.appendChild(feedbackElement);

  let lastRecipeBuilding: "smelter" | "assembler" | null = null;
  let xrayActive = false;

  function populatePreselectRecipes(buildingType: "smelter" | "assembler"): void {
    recipeSelect.innerHTML = "";
    for (const [id, recipe] of Object.entries(RECIPE_CATALOG)) {
      if (recipe.building === buildingType) {
        const opt = doc.createElement("option");
        opt.value = id;
        opt.textContent = recipe.nameJa;
        recipeSelect.appendChild(opt);
      }
    }
    lastRecipeBuilding = buildingType;
  }

  populatePreselectRecipes("smelter");

  function applyXRayStyle(): void {
    xrayBtn.classList?.toggle?.("active", xrayActive);
    xrayBtn.classList?.toggle?.("selected", xrayActive);
    xrayBtn.style.borderColor = xrayActive ? "#e94560" : "";
    xrayBtn.style.boxShadow = xrayActive ? "0 0 8px #e94560" : "";
    xrayBtn.setAttribute?.("aria-pressed", xrayActive ? "true" : "false");
  }

  function updateClasses(inputState: InputState): void {
    for (const type of buildingTypes) {
      const btn = buildingButtons[type];
      if (!btn) continue;
      if (inputState.selectedBuilding === type && inputState.mode === "place") {
        btn.classList?.add?.("selected");
        btn.style.borderColor = "#e94560";
        btn.style.boxShadow = "0 0 8px #e94560";
      } else {
        btn.classList?.remove?.("selected");
        btn.style.borderColor = "";
        btn.style.boxShadow = "";
      }
    }

    // Pan mode button highlighting
    const isPan = inputState.mode === "pan";
    panBtn.style.borderColor = isPan ? "#e94560" : "";
    panBtn.style.boxShadow = isPan ? "0 0 8px #e94560" : "";
    panBtn.classList?.toggle?.("selected", isPan);

    const isInspect = inputState.mode === "inspect";
    inspectBtn.style.borderColor = isInspect ? "#e94560" : "";
    inspectBtn.style.boxShadow = isInspect ? "0 0 8px #e94560" : "";
    inspectBtn.classList?.toggle?.("selected", isInspect);

    const isDemolish = inputState.mode === "demolish";
    demolishBtn.style.borderColor = isDemolish ? "#e94560" : "";
    demolishBtn.style.boxShadow = isDemolish ? "0 0 8px #e94560" : "";
    demolishBtn.classList?.toggle?.("selected", isDemolish);

    // Quick action button states
    cornerBtn.setAttribute?.("data-corner", inputState.cornerFirst);
    cornerBtn.title = `L字経路優先: ${inputState.cornerFirst === "x" ? "X→Y" : "Y→X"}`;

    const isEyedrop = Boolean(inputState.eyedropPending);
    eyedropBtn.style.borderColor = isEyedrop ? "#e94560" : "";
    eyedropBtn.style.boxShadow = isEyedrop ? "0 0 8px #e94560" : "";
    eyedropBtn.classList?.toggle?.("selected", isEyedrop);

    applyXRayStyle();
  }

  function sync(world: WorldState, inputState: InputState): void {
    updateClasses(inputState);

    // Update direction indicator
    directionIndicator.textContent = `向き：${inputState.direction}`;

    // Handle locked building buttons
    for (const type of buildingTypes) {
      const btn = buildingButtons[type];
      if (!btn) continue;
      const unlocked = isBuildingUnlocked(world, type);
      btn.disabled = !unlocked;
      btn.classList?.toggle?.("locked", !unlocked);
      if (!unlocked) {
        btn.style.opacity = "0.5";
        btn.style.cursor = "not-allowed";
        btn.title = "未解放（テック研究が必要）";
      } else {
        btn.style.opacity = "";
        btn.style.cursor = "";
        btn.title = "";
      }
    }

    // Sync pre-selection controls
    const isPlace = inputState.mode === "place";
    const selected = inputState.selectedBuilding;
    const showRecipe = isPlace && (selected === "smelter" || selected === "assembler");
    const showFilter = isPlace && selected === "filter_splitter";
    const showUnderground = isPlace && selected === "underground_belt";

    preselectBar.style.display = showRecipe || showFilter || showUnderground ? "flex" : "none";

    if (showRecipe && (selected === "smelter" || selected === "assembler")) {
      if (lastRecipeBuilding !== selected) {
        populatePreselectRecipes(selected);
      }
      const optionList =
        (recipeSelect as unknown as {
          options?: ArrayLike<HTMLOptionElement>;
          children?: ArrayLike<HTMLOptionElement>;
        }).options ??
        (recipeSelect as unknown as { children?: ArrayLike<HTMLOptionElement> }).children ??
        [];
      for (const opt of Array.from(optionList)) {
        if (!opt.value) continue;
        opt.disabled = !isRecipeUnlocked(world, opt.value as RecipeId);
      }

      const defaultRecipe: RecipeId = selected === "smelter" ? "iron_plate" : "iron_gear";
      const candidate = inputState.selectedRecipe;
      const validSelected =
        candidate &&
        RECIPE_CATALOG[candidate]?.building === selected &&
        isRecipeUnlocked(world, candidate)
          ? candidate
          : defaultRecipe;
      recipeSelect.value = validSelected;
      recipeSelect.disabled = false;
      recipeSelect.style.display = "";
    } else {
      recipeSelect.disabled = true;
      recipeSelect.style.display = "none";
    }

    if (showFilter) {
      filterSelect.value = inputState.selectedFilter ?? "";
      filterSelect.disabled = false;
      filterSelect.style.display = "";
    } else {
      filterSelect.disabled = true;
      filterSelect.style.display = "none";
    }

    if (showUnderground) {
      undergroundSelect.value = inputState.selectedUndergroundMode ?? "";
      undergroundSelect.disabled = false;
      undergroundSelect.style.display = "";
    } else {
      undergroundSelect.disabled = true;
      undergroundSelect.style.display = "none";
    }
  }

  function setFeedback(message: string | null): void {
    if (message) {
      feedbackElement.textContent = message;
      feedbackElement.classList?.add?.("visible");
    } else {
      feedbackElement.textContent = "";
      feedbackElement.classList?.remove?.("visible");
    }
  }

  function setXRayActive(active: boolean): void {
    xrayActive = active;
    applyXRayStyle();
  }

  function destroy(): void {
    if (wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
  }

  return { sync, setFeedback, setXRayActive, destroy };
}
