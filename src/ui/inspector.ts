// Japanese building inspector panel with repair button and recipe selector
import type { WorldState, BuildingState, RecipeId, MaterialId, UndergroundMode, ResourceDeposit } from "../sim/types";
import { RECIPE_CATALOG, MATERIAL_CATALOG } from "../sim/catalog";
import { TICKS_PER_SECOND } from "../sim/constants";
import { isRecipeUnlocked } from "../sim/progression";
import {
  OVERLOAD_THRESHOLD,
  SENSOR_MIN_POWER_RATIO,
  SENSOR_HIGH_LOAD_ALERT_RATIO,
  SENSOR_LOW_DEPOSIT_RATIO,
  JAM_ALERT_THRESHOLD,
} from "../sim/reliability";

export interface InspectorCallbacks {
  onRepair: (x: number, y: number) => void;
  onSetRecipe: (x: number, y: number, recipeId: RecipeId) => void;
  onSetFilter?: (x: number, y: number, material: MaterialId | null) => void;
  onSetUndergroundMode?: (x: number, y: number, mode: UndergroundMode) => void;
  onClose?: () => void;
}

export interface InspectorHandle {
  update: (world: WorldState, coord: { x: number; y: number } | null) => void;
  destroy: () => void;
}

const LABELS = {
  repair: "修理",
  recipe: "レシピ選択",
  none: "建物なし",
  faulted: "(故障)",
  blank: "- なし -",
};

const BUILDING_NAMES: Record<string, string> = {
  smelter: "溶鉱炉", assembler: "組立機", miner: "採掘ドリル",
  belt: "コンベアベルト", splitter: "分配機", hub: "中枢納品ハブ",
  filter_splitter: "フィルター分配機", underground_belt: "交差ブリッジ",
  recycler: "不純物処理炉", sensor: "センサー", coal_generator: "石炭火力発電所",
};

export function createInspector(container: HTMLElement, callbacks: InspectorCallbacks): InspectorHandle {
  const doc = container.ownerDocument;
  const panel = doc.createElement("div");
  panel.className = "inspector-panel";
  panel.style.cssText = "background:rgba(22,33,62,0.95);border:2px solid #4a4a6a;border-radius:8px;padding:12px;min-width:220px;color:#eaeaea;font-family:'Segoe UI',sans-serif";
  
  // Header with close button
  const header = doc.createElement("div");
  header.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-bottom:8px";
  panel.appendChild(header);
  
  const headerTitle = doc.createElement("span");
  headerTitle.textContent = "インスペクタ";
  headerTitle.style.cssText = "font-size:14px;font-weight:bold;color:#eaeaea";
  header.appendChild(headerTitle);
  
  const closeBtn = doc.createElement("button");
  closeBtn.className = "inspector-close-btn";
  closeBtn.setAttribute?.("data-testid", "inspector-close-btn");
  closeBtn.textContent = "×";
  closeBtn.style.cssText = "background:none;border:none;color:#eaeaea;cursor:pointer;font-size:18px;padding:0 4px";
  closeBtn.addEventListener?.("click", () => callbacks.onClose?.());
  header.appendChild(closeBtn);
  
  container.appendChild(panel);

  const infoDiv = doc.createElement("div");
  infoDiv.className = "inspector-info";
  infoDiv.style.cssText = "margin-bottom:8px;padding:8px;background:rgba(15,52,96,0.9);border-radius:4px;min-height:24px";
  panel.appendChild(infoDiv);

  const depositInfo = doc.createElement("div");
  depositInfo.className = "inspector-deposit-info";
  depositInfo.setAttribute?.("data-testid", "inspector-deposit-info");
  depositInfo.style.cssText = "display:none;margin-bottom:8px;padding:6px 8px;background:rgba(15,52,96,0.75);border-radius:4px;font-size:12px;color:#d6e4ff";
  panel.appendChild(depositInfo);

  const repairBtn = doc.createElement("button");
  repairBtn.className = "inspector-repair-btn";
  repairBtn.setAttribute?.("data-testid", "inspector-repair-btn");
  repairBtn.textContent = LABELS.repair;
  repairBtn.style.cssText = "display:none;width:100%;padding:8px;margin-bottom:8px;background:#e94560;color:white;border:none;border-radius:4px;cursor:pointer;font-size:14px";
  repairBtn.addEventListener?.("click", () => currentCoord && callbacks.onRepair(currentCoord.x, currentCoord.y));
  panel.appendChild(repairBtn);

  const recipeLabel = doc.createElement("div");
  recipeLabel.textContent = LABELS.recipe;
  recipeLabel.style.cssText = "display:none;font-size:12px;margin-bottom:4px;color:#b8b8b8";
  panel.appendChild(recipeLabel);

  const recipeSelect = doc.createElement("select");
  recipeSelect.className = "inspector-recipe-select";
  recipeSelect.setAttribute?.("data-testid", "inspector-recipe-select");
  recipeSelect.style.cssText = "display:none;width:100%;padding:6px;background:rgba(15,52,96,0.9);color:#eaeaea;border:1px solid #4a4a6a;border-radius:4px;font-size:13px";
  recipeSelect.addEventListener?.("change", (e) => {
    const target = e.target as HTMLSelectElement;
    currentCoord && target.value && callbacks.onSetRecipe(currentCoord.x, currentCoord.y, target.value as RecipeId);
  });
  panel.appendChild(recipeSelect);

  // Filter material selector for filter_splitter
  const filterLabel = doc.createElement("div");
  filterLabel.textContent = "フィルター素材:";
  filterLabel.style.cssText = "display:none;font-size:12px;margin-bottom:4px;color:#b8b8b8";
  panel.appendChild(filterLabel);

  const filterSelect = doc.createElement("select");
  filterSelect.className = "inspector-filter-select";
  filterSelect.setAttribute?.("data-testid", "inspector-filter-select");
  filterSelect.style.cssText = "display:none;width:100%;padding:6px;background:rgba(15,52,96,0.9);color:#eaeaea;border:1px solid #4a4a6a;border-radius:4px;font-size:13px";
  filterSelect.addEventListener?.("change", (e) => {
    const target = e.target as HTMLSelectElement;
    currentCoord && callbacks.onSetFilter?.(currentCoord.x, currentCoord.y, target.value === "" ? null : target.value as MaterialId);
  });
  panel.appendChild(filterSelect);

  // Underground mode switcher for underground_belt
  const undergroundLabel = doc.createElement("div");
  undergroundLabel.textContent = "交差ブリッジモード:";
  undergroundLabel.style.cssText = "display:none;font-size:12px;margin-bottom:4px;color:#b8b8b8";
  panel.appendChild(undergroundLabel);

  const undergroundSelect = doc.createElement("select");
  undergroundSelect.className = "inspector-underground-select";
  undergroundSelect.setAttribute?.("data-testid", "inspector-underground-select");
  undergroundSelect.style.cssText = "display:none;width:100%;padding:6px;background:rgba(15,52,96,0.9);color:#eaeaea;border:1px solid #4a4a6a;border-radius:4px;font-size:13px";
  {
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
    if (currentCoord && (target.value === "in" || target.value === "out")) {
      callbacks.onSetUndergroundMode?.(currentCoord.x, currentCoord.y, target.value);
    }
  });
  panel.appendChild(undergroundSelect);

  // Sensor alert display area
  const sensorAlertLabel = doc.createElement("div");
  sensorAlertLabel.textContent = "センサー情報:";
  sensorAlertLabel.style.cssText = "display:none;font-size:12px;margin-bottom:4px;color:#b8b8b8";
  panel.appendChild(sensorAlertLabel);

  const sensorAlertInfo = doc.createElement("div");
  sensorAlertInfo.className = "inspector-sensor-alert";
  sensorAlertInfo.style.cssText = "display:none;font-size:11px;color:#ffeb3b;padding:4px;background:rgba(255,235,59,0.1);border-radius:4px;min-height:20px";
  panel.appendChild(sensorAlertInfo);

  let currentCoord: { x: number; y: number } | null = null;
  let lastPopulatedType: "smelter" | "assembler" | null = null;
  let filterMaterialsPopulated = false;

  function populateRecipes(buildingType: "smelter" | "assembler"): void {
    recipeSelect.innerHTML = "";
    const empty = doc.createElement("option");
    empty.value = ""; empty.textContent = LABELS.blank;
    recipeSelect.appendChild(empty);
    for (const [id, recipe] of Object.entries(RECIPE_CATALOG)) {
      if (recipe.building === buildingType) {
        const opt = doc.createElement("option");
        opt.value = id; opt.textContent = recipe.nameJa;
        // Disable options for recipes that are not unlocked
        if (worldStateForRecipeCheck) {
          opt.disabled = !isRecipeUnlocked(worldStateForRecipeCheck, id as RecipeId);
        } else {
          opt.disabled = false; // Default to enabled when no world state available
        }
        recipeSelect.appendChild(opt);
      }
    }
    lastPopulatedType = buildingType;
  }

  // Store world state for recipe unlock checking
  let worldStateForRecipeCheck: WorldState | null = null;

  function populateFilterMaterials(): void {
    filterSelect.innerHTML = "";
    const empty = doc.createElement("option");
    empty.value = ""; empty.textContent = "- なし -";
    filterSelect.appendChild(empty);
    for (const [id, material] of Object.entries(MATERIAL_CATALOG)) {
      const opt = doc.createElement("option");
      opt.value = id; opt.textContent = material.nameJa;
      filterSelect.appendChild(opt);
    }
  }

  function updateSensorAlerts(world: WorldState, coord: { x: number; y: number }): void {
    const sensorTile = world.tiles[coord.y]?.[coord.x];
    const sensor = sensorTile?.buildingId ? world.buildings[sensorTile.buildingId] : undefined;
    if (sensor?.faulted) {
      sensorAlertInfo.textContent = "センサー故障中";
      return;
    }
    if ((world.power?.powerRatio ?? 1) < SENSOR_MIN_POWER_RATIO) {
      sensorAlertInfo.textContent = "電力不足のため停止";
      return;
    }

    // Check 3x3 Chebyshev neighborhood (excluding center) for alerts
    const alerts: string[] = [];
    const seenBuildings = new Set<string>();

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = coord.x + dx;
        const ny = coord.y + dy;
        if (nx < 0 || nx >= world.width || ny < 0 || ny >= world.height) continue;

        const tile = world.tiles[ny]?.[nx];
        if (!tile?.buildingId) continue;
        const building = world.buildings[tile.buildingId];
        if (!building || seenBuildings.has(building.id)) continue;
        seenBuildings.add(building.id);

        const buildingName = BUILDING_NAMES[building.type] ?? building.type;
        const label = `${buildingName}(${nx},${ny})`;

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
    } else {
      sensorAlertInfo.textContent = "異常なし";
    }
  }

  function updateBuildingInfo(
    building: BuildingState | null,
    coord: { x: number; y: number } | null,
    deposit: ResourceDeposit | null
  ): void {
    if (deposit) {
      const materialName = MATERIAL_CATALOG[deposit.material]?.nameJa ?? deposit.material;
      const pct = deposit.initialAmount > 0
        ? Math.max(0, Math.min(100, Math.round((deposit.remaining / deposit.initialAmount) * 100)))
        : 0;
      depositInfo.textContent = `鉱脈: ${materialName} / 残量 ${deposit.remaining} (${pct}%)`;
      depositInfo.style.display = "block";
    } else {
      depositInfo.textContent = "";
      depositInfo.style.display = "none";
    }

    if (!building) {
      const coordText = coord ? ` (${coord.x}, ${coord.y})` : "";
      infoDiv.textContent = deposit && coord ? `${LABELS.none}${coordText}` : LABELS.none;
      repairBtn.style.display = recipeLabel.style.display = recipeSelect.style.display = "none";
      filterLabel.style.display = filterSelect.style.display = "none";
      undergroundLabel.style.display = undergroundSelect.style.display = "none";
      sensorAlertLabel.style.display = sensorAlertInfo.style.display = "none";
      lastPopulatedType = null;
      return;
    }
    const coordText = coord ? ` (${coord.x}, ${coord.y})` : "";
    let infoText = (BUILDING_NAMES[building.type] ?? building.type) + coordText + (building.faulted ? ` ${LABELS.faulted}` : "");
    if (building.type === "coal_generator") {
      const fuelTicks = Math.max(0, Math.round(building.fuelTicksRemaining ?? 0));
      const fuelSeconds = (fuelTicks / TICKS_PER_SECOND).toFixed(1);
      infoText += ` | 残り燃料: ${fuelTicks}t (${fuelSeconds}秒)`;
    }
    infoDiv.textContent = infoText;
    repairBtn.style.display = building.faulted ? "block" : "none";

    if (building.type === "smelter" || building.type === "assembler") {
      recipeLabel.style.display = recipeSelect.style.display = "block";
      filterLabel.style.display = filterSelect.style.display = "none";
      undergroundLabel.style.display = undergroundSelect.style.display = "none";
      sensorAlertLabel.style.display = sensorAlertInfo.style.display = "none";
      if (building.type !== lastPopulatedType) {
        populateRecipes(building.type);
        lastPopulatedType = building.type;
      }
      if (worldStateForRecipeCheck) {
        const optionList = (recipeSelect as unknown as {
          options?: ArrayLike<HTMLOptionElement>;
          children?: ArrayLike<HTMLOptionElement>;
        }).options ?? (recipeSelect as unknown as { children?: ArrayLike<HTMLOptionElement> }).children ?? [];
        for (const opt of Array.from(optionList)) {
          if (!opt.value) continue;
          opt.disabled = !isRecipeUnlocked(worldStateForRecipeCheck, opt.value as RecipeId);
        }
      }
      const desiredValue = building.recipeId ?? "";
      if (recipeSelect.value !== desiredValue) {
        recipeSelect.value = desiredValue;
      }
    } else if (building.type === "filter_splitter") {
      recipeLabel.style.display = recipeSelect.style.display = "none";
      filterLabel.style.display = filterSelect.style.display = "block";
      undergroundLabel.style.display = undergroundSelect.style.display = "none";
      sensorAlertLabel.style.display = sensorAlertInfo.style.display = "none";
      if (!filterMaterialsPopulated) {
        populateFilterMaterials();
        filterMaterialsPopulated = true;
      }
      // Set current filter material value
      const currentFilter = building.filterMaterial ?? "";
      if (filterSelect.value !== currentFilter) {
        filterSelect.value = currentFilter;
      }
      lastPopulatedType = null;
    } else if (building.type === "underground_belt") {
      recipeLabel.style.display = recipeSelect.style.display = "none";
      filterLabel.style.display = filterSelect.style.display = "none";
      undergroundLabel.style.display = undergroundSelect.style.display = "block";
      sensorAlertLabel.style.display = sensorAlertInfo.style.display = "none";
      const desiredMode: UndergroundMode = building.undergroundMode ?? "in";
      if (undergroundSelect.value !== desiredMode) {
        undergroundSelect.value = desiredMode;
      }
      lastPopulatedType = null;
    } else if (building.type === "sensor" && coord) {
      recipeLabel.style.display = recipeSelect.style.display = "none";
      filterLabel.style.display = filterSelect.style.display = "none";
      undergroundLabel.style.display = undergroundSelect.style.display = "none";
      sensorAlertLabel.style.display = sensorAlertInfo.style.display = "block";
      lastPopulatedType = null;
    } else {
      recipeLabel.style.display = recipeSelect.style.display = "none";
      filterLabel.style.display = filterSelect.style.display = "none";
      undergroundLabel.style.display = undergroundSelect.style.display = "none";
      sensorAlertLabel.style.display = sensorAlertInfo.style.display = "none";
      lastPopulatedType = null;
    }
  }

  function update(world: WorldState, coord: { x: number; y: number } | null): void {
    currentCoord = coord;
    worldStateForRecipeCheck = world;
    let building: BuildingState | null = null;
    let deposit: ResourceDeposit | null = null;
    if (coord && coord.x >= 0 && coord.x < world.width && coord.y >= 0 && coord.y < world.height) {
      const tile = world.tiles[coord.y]?.[coord.x];
      if (tile?.buildingId) building = world.buildings[tile.buildingId] ?? null;
      if (tile?.deposit) deposit = tile.deposit;
    }
    updateBuildingInfo(building, coord, deposit);
    
    // Auto-hide panel only when neither building nor deposit is present (or coord === null)
    if (!coord || (!building && !deposit)) {
      panel.style.display = "none";
    } else {
      panel.style.display = "";
    }
    
    // Update sensor alerts if sensor is selected
    if (building?.type === "sensor" && coord) {
      updateSensorAlerts(world, coord);
    }
  }

  function destroy(): void { if (panel.parentNode) panel.parentNode.removeChild(panel); }
  return { update, destroy };
}
