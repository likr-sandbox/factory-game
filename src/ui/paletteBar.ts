// Japanese bottom building palette bar for building selection and actions
import type { WorldState, BuildingType, RecipeId, MaterialId, Direction } from "../sim/types";
import type { InputState } from "../game/input";
import type { InspectorHandle } from "./inspector";
import { isBuildingUnlocked } from "../sim/progression";
import { drawBuilding } from "../game/sprites/buildings";

export interface PaletteBarOptions {
  onBuildingSelect: (building: "miner" | "belt" | "splitter" | "filter_splitter" | "underground_belt" | "smelter" | "assembler" | "recycler" | "sensor") => void;
  onRotate: () => void;
  onDemolish: () => void;
  onInspectToggle: () => void;
  onPanMode?: () => void;
}

export interface PaletteBarHandle {
  sync: (world: WorldState, inputState: InputState) => void;
  setFeedback: (message: string | null) => void;
  destroy: () => void;
}

const BUILDING_LABELS: Record<string, string> = {
  miner: "採掘機", belt: "コンベア", splitter: "分配器",
  filter_splitter: "フィルター分配機", underground_belt: "交差ブリッジ",
  smelter: "溶鉱炉", assembler: "組立機", recycler: "不純物処理炉", sensor: "センサー",
};

const ACTION_LABELS = {
  rotate: "回転 [R]", demolish: "撤去 [X]", inspect: "調査",
};

export function mountPaletteBar(container: HTMLElement, options: PaletteBarOptions): PaletteBarHandle {
  const doc = container.ownerDocument;
  container.innerHTML = "";

  const wrapper = doc.createElement("div");
  wrapper.className = "palette-wrapper";
  wrapper.style.cssText = "display:flex;align-items:center;flex-wrap:nowrap;overflow-x:auto;gap:6px;width:100%;height:64px;min-height:64px";
  container.appendChild(wrapper);

  const buildingGroup = doc.createElement("div");
  buildingGroup.className = "palette-building-group";
  buildingGroup.style.cssText = "display:flex;gap:6px;flex-shrink:0";
  wrapper.appendChild(buildingGroup);

  const buildingButtons: Record<string, HTMLButtonElement> = {};
  const buildingTypes: Array<"miner" | "belt" | "splitter" | "filter_splitter" | "underground_belt" | "smelter" | "assembler" | "recycler" | "sensor"> = ["miner", "belt", "splitter", "filter_splitter", "underground_belt", "smelter", "assembler", "recycler", "sensor"];

  for (const type of buildingTypes) {
    const btn = doc.createElement("button");
    btn.className = "palette-btn";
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
    btn.addEventListener("click", () => options.onBuildingSelect(type));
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
  panBtn.className = "palette-action-btn";
  panBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px";
  panBtn.addEventListener("click", () => options.onPanMode?.());
  actionGroup.appendChild(panBtn);

  const directionIndicator = doc.createElement("span");
  directionIndicator.className = "direction-indicator";
  directionIndicator.style.cssText = "font-size:12px;color:#eaeaea;margin-right:4px";
  actionGroup.appendChild(directionIndicator);

  const rotateBtn = doc.createElement("button");
  rotateBtn.textContent = ACTION_LABELS.rotate;
  rotateBtn.className = "palette-action-btn";
  rotateBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px";
  rotateBtn.addEventListener("click", options.onRotate);
  actionGroup.appendChild(rotateBtn);

  const demolishBtn = doc.createElement("button");
  demolishBtn.textContent = ACTION_LABELS.demolish;
  demolishBtn.className = "palette-action-btn";
  demolishBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px";
  demolishBtn.addEventListener("click", options.onDemolish);
  actionGroup.appendChild(demolishBtn);

  const inspectBtn = doc.createElement("button");
  inspectBtn.textContent = ACTION_LABELS.inspect;
  inspectBtn.className = "palette-action-btn";
  inspectBtn.style.cssText = "padding:4px 8px;background:#0f3460;color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;font-size:12px";
  inspectBtn.addEventListener("click", options.onInspectToggle);
  actionGroup.appendChild(inspectBtn);

  const feedbackElement = doc.createElement("span");
  feedbackElement.className = "palette-feedback";
  feedbackElement.style.cssText = "font-size:12px;color:#ff6b6b;margin-left:8px";
  wrapper.appendChild(feedbackElement);

  function updateClasses(inputState: InputState): void {
    for (const type of buildingTypes) {
      const btn = buildingButtons[type];
      if (!btn) continue;
      if (inputState.selectedBuilding === type && inputState.mode === "place") {
        btn.classList.add("selected");
        btn.style.borderColor = "#e94560";
        btn.style.boxShadow = "0 0 8px #e94560";
      } else {
        btn.classList.remove("selected");
        btn.style.borderColor = "";
        btn.style.boxShadow = "";
      }
    }

    // Pan mode button highlighting
    const isPan = inputState.mode === "pan";
    panBtn.style.borderColor = isPan ? "#e94560" : "";
    panBtn.style.boxShadow = isPan ? "0 0 8px #e94560" : "";
    panBtn.classList.toggle("selected", isPan);

    const isInspect = inputState.mode === "inspect";
    inspectBtn.style.borderColor = isInspect ? "#e94560" : "";
    inspectBtn.style.boxShadow = isInspect ? "0 0 8px #e94560" : "";
    inspectBtn.classList.toggle("selected", isInspect);

    const isDemolish = inputState.mode === "demolish";
    demolishBtn.style.borderColor = isDemolish ? "#e94560" : "";
    demolishBtn.style.boxShadow = isDemolish ? "0 0 8px #e94560" : "";
    demolishBtn.classList.toggle("selected", isDemolish);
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
      btn.classList.toggle("locked", !unlocked);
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
  }

  function setFeedback(message: string | null): void {
    if (message) {
      feedbackElement.textContent = message;
      feedbackElement.classList.add("visible");
    } else {
      feedbackElement.textContent = "";
      feedbackElement.classList.remove("visible");
    }
  }

  function destroy(): void {
    if (wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
  }

  return { sync, setFeedback, destroy };
}
