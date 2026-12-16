// Main game entry point - connects simulation, UI, and Phaser rendering
import "./style.css";
import * as Phaser from "phaser";
import { createWorld } from "./sim/world";
import { unlockTechAction, repairAllBuildings } from "./sim/actions";
import { isBuildingUnlocked } from "./sim/progression";
import type { WorldState, ActionResult, AnyTechId } from "./sim/types";
import { stepTick } from "./sim/engine";
import { createPhaserConfig } from "./game/config";
import { FactoryScene } from "./game/FactoryScene";
import { mountMinimap } from "./game/minimap";
import {
  createInputState,
  type InputState,
  repairBuilding,
  applyRecipe,
  flipCornerFirst,
  eyedropAt,
} from "./game/input";
import { setRecipe } from "./sim/actions";
import { RECIPE_CATALOG } from "./sim/catalog";
import { isRecipeUnlocked } from "./sim/progression";
import { getFactorySummary } from "./sim/query";
import { isMuted, toggleMute } from "./game/audio";
import { mountHud, type HudHandle } from "./ui/hud";
import { mountPaletteBar, type PaletteBarHandle } from "./ui/paletteBar";
import { createInspector, type InspectorHandle } from "./ui/inspector";
import { mountTutorialCard, type TutorialCardHandle } from "./ui/tutorialCard";
import { registerFactoryWebMcpTools } from "./webmcp/bridge";
import { mountWebMcpPanel } from "./ui/webmcpPanel";
import type { ModelContextLike, WebMcpHandle, ToolCallLogEntry } from "./webmcp/types";
import { TICKS_PER_SECOND } from "./sim/constants";
import { serializeWorld, deserializeWorld } from "./sim/save";

// Base tick interval in milliseconds (60 FPS target)
export const BASE_TICK_INTERVAL_MS = 1000 / TICKS_PER_SECOND;
export const MAX_FRAME_DELTA_MS = 250;
export const UI_SYNC_INTERVAL_MS = 100;
export const AUTOSAVE_STORAGE_KEY = "agentcraft_autosave_v1";
export const BEST_SPM_STORAGE_KEY = "agentcraft_best_spm_v1";
export const AUTOSAVE_INTERVAL_MS = 5000;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const FORBIDDEN_STORAGE_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

function getSafeLocalStorage(): StorageLike | null {
  try {
    const storage = (globalThis as { localStorage?: unknown }).localStorage;
    if (
      storage &&
      typeof (storage as StorageLike).getItem === "function" &&
      typeof (storage as StorageLike).setItem === "function"
    ) {
      return storage as StorageLike;
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return null;
}

export function saveWorldToStorage(
  world: WorldState,
  storage?: StorageLike | null
): boolean {
  const target = storage === undefined ? getSafeLocalStorage() : storage;
  if (!target) {
    return false;
  }
  try {
    const json = serializeWorld(world);
    target.setItem(AUTOSAVE_STORAGE_KEY, json);
    return true;
  } catch {
    return false;
  }
}

export function loadWorldFromStorage(
  storage?: StorageLike | null
): WorldState | null {
  const target = storage === undefined ? getSafeLocalStorage() : storage;
  if (!target) {
    return null;
  }
  try {
    const raw = target.getItem(AUTOSAVE_STORAGE_KEY);
    if (typeof raw !== "string" || raw.length === 0) {
      return null;
    }
    const result = deserializeWorld(raw);
    return result.success ? result.world : null;
  } catch {
    return null;
  }
}

export function loadBestSpmMap(
  storage?: StorageLike | null
): Record<string, number> {
  const target = storage === undefined ? getSafeLocalStorage() : storage;
  if (!target) {
    return {};
  }
  try {
    const raw = target.getItem(BEST_SPM_STORAGE_KEY);
    if (typeof raw !== "string" || raw.length === 0) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, number> = {};
    for (const key of Object.keys(parsed)) {
      if (FORBIDDEN_STORAGE_KEYS.has(key)) {
        continue;
      }
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        Object.defineProperty(clean, key, {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function updateBestSpmForSeed(
  world: WorldState,
  storage?: StorageLike | null
): number {
  const target = storage === undefined ? getSafeLocalStorage() : storage;
  const summary = getFactorySummary(world);
  const currentSpm =
    typeof summary.spm === "number" && Number.isFinite(summary.spm) && summary.spm > 0
      ? summary.spm
      : 0;
  const seedKey = String(world.seed);
  const map = loadBestSpmMap(target);
  const prevBest = Object.prototype.hasOwnProperty.call(map, seedKey)
    ? (map[seedKey] ?? 0)
    : 0;
  const nextBest = Math.max(prevBest, currentSpm);

  if (target && nextBest > prevBest && !FORBIDDEN_STORAGE_KEYS.has(seedKey)) {
    Object.defineProperty(map, seedKey, {
      value: nextBest,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    try {
      target.setItem(BEST_SPM_STORAGE_KEY, JSON.stringify(map));
    } catch {
      // Ignore storage write errors
    }
  }

  return nextBest;
}

// Track lifecycle unload listener across repeated initGame() calls
let registeredUnloadWindow: { removeEventListener?: (type: string, fn: () => void) => void } | null = null;
let registeredUnloadHandler: (() => void) | null = null;

// Simulation speed multiplier (default 1x)
let simulationSpeed: number = 1;

// Tick accumulator for fixed-tick simulation
let tickAccumulatorMs: number = 0;

// Active world instance
let activeWorld: WorldState = createWorld();

// Scene instance for sync
let scene: FactoryScene | null = null;

// UI handles
let hud: HudHandle | null = null;
let paletteBar: PaletteBarHandle | null = null;
let inspector: InspectorHandle | null = null;
let tutorialCard: TutorialCardHandle | null = null;
let webmcpHandle: WebMcpHandle | null = null;
let minimapHandle: ReturnType<typeof mountMinimap> | null = null;

// Input state
let inputState: InputState = createInputState();

/**
 * Set simulation speed multiplier
 * @param speed - Speed multiplier (0 = paused, 1 = normal, 2 = 2x, etc.)
 */
export function setSimulationSpeed(speed: number): void {
  simulationSpeed = speed;
}

/**
 * Get current simulation speed multiplier
 * @returns Current speed multiplier
 */
export function getSimulationSpeed(): number {
  return simulationSpeed;
}

/**
 * Get current tick accumulator value in milliseconds
 * @returns Accumulated time in ms
 */
export function getTickAccumulatorMs(): number {
  return tickAccumulatorMs;
}

/**
 * Reset simulation state to initial world
 * @param world - Optional world state to reset to (defaults to new world)
 */
export function resetSimulationState(world?: WorldState): void {
  activeWorld = world ?? createWorld();
  tickAccumulatorMs = 0;
  simulationSpeed = 1;
}

/**
 * Process simulation ticks based on elapsed time
 * @param deltaTimeMs - Elapsed time in milliseconds since last frame
 * @returns Number of ticks executed
 */
export function processSimulationTicks(deltaTimeMs: number): number {
  if (simulationSpeed <= 0) {
    tickAccumulatorMs = 0;
    return 0;
  }

  const clampedDelta = Math.max(0, Math.min(deltaTimeMs, MAX_FRAME_DELTA_MS));
  tickAccumulatorMs += clampedDelta * simulationSpeed;

  let executedTicks = 0;
  while (tickAccumulatorMs >= BASE_TICK_INTERVAL_MS) {
    stepTick(activeWorld);
    tickAccumulatorMs -= BASE_TICK_INTERVAL_MS;
    executedTicks++;
  }

  return executedTicks;
}

/**
 * Initialize the game - creates DOM elements and starts Phaser game
 * @param doc - Optional document object (uses global document if not provided)
 */
export function initGame(doc: Document = globalThis.document as Document): void {
  if (!doc) {
    throw new Error("Document is required for game initialization");
  }

  // Validate required DOM containers
  const gameContainer = doc.getElementById("game-container");
  const hudContainer = doc.getElementById("hud-container");
  const paletteContainer = doc.getElementById("palette-container");
  const webmcpContainer = doc.getElementById("webmcp-container");
  const minimapContainer = doc.getElementById("minimap-container");

  if (!gameContainer) {
    throw new Error("Required DOM element #game-container not found");
  }
  if (!hudContainer) {
    throw new Error("Required DOM element #hud-container not found");
  }
  if (!paletteContainer) {
    throw new Error("Required DOM element #palette-container not found");
  }
  if (!webmcpContainer) {
    throw new Error("Required DOM element #webmcp-container not found");
  }

  // Create inspector container within palette container (must be done before mountPaletteBar clears contents)
  const inspectorContainer = doc.createElement("div");
  inspectorContainer.id = "inspector-container";
  paletteContainer.appendChild(inspectorContainer);

  // Create dedicated palette bar container inside paletteContainer
  // This prevents mountPaletteBar's innerHTML="" from detaching inspectorContainer
  const paletteBarContainer = doc.createElement("div");
  paletteBarContainer.className = "palette-bar-slot";
  // Use responsive flex styling: flex:1 1 auto allows growth/shrink without forcing wrapping, align-items/center for proper layout
  paletteBarContainer.style.cssText = "flex:1 1 auto;min-width:0;width:100%;display:flex;align-items:center;gap:6px;overflow-x:auto;";
  paletteContainer.insertBefore(paletteBarContainer, inspectorContainer);

  // Attempt startup restore from localStorage before binding scene
  const restoredWorld = loadWorldFromStorage(getSafeLocalStorage());
  if (restoredWorld) {
    resetSimulationState(restoredWorld);
  }

  // Create scene instance (shared between main loop and Phaser)
  scene = new FactoryScene();
  
  // Bind the active world and input state to the scene
  scene.setContext(activeWorld, inputState);

  let autosaveAccumulatorMs = 0;

  const resetTransientInputState = (): void => {
    inputState.inspectedCoord = null;
    inputState.isDraggingBelt = false;
    inputState.dragStartX = null;
    inputState.dragStartY = null;
    inputState.isDraggingDemolish = false;
    inputState.demolishStartX = null;
    inputState.demolishStartY = null;
    inputState.selectedRecipe = "iron_plate";
    inputState.selectedFilter = null;
    inputState.selectedUndergroundMode = null;
    inputState.eyedropPending = false;
  };

  const resetSpeedButtonsTo1x = (): void => {
    const speedBtns = hudContainer.querySelectorAll?.(".speed-btn");
    if (speedBtns) {
      speedBtns.forEach((btn, idx) => {
        const btnEl = btn as HTMLElement;
        btnEl.classList?.remove?.("active");
        if (idx === 1) {
          btnEl.classList?.add?.("active");
        }
      });
    }
  };

  const refreshHudBestSpm = (): void => {
    const bestSpmMap = loadBestSpmMap(getSafeLocalStorage());
    const bestSpm = Object.prototype.hasOwnProperty.call(
      bestSpmMap,
      String(activeWorld.seed)
    )
      ? (bestSpmMap[String(activeWorld.seed)] ?? 0)
      : 0;
    hud?.setBestSpm?.(bestSpm);
  };

  const syncUi = (syncOptions?: { syncScene?: boolean; syncMinimap?: boolean }): void => {
    if (syncOptions?.syncScene) {
      scene?.syncWorld(activeWorld);
    }
    hud?.update(activeWorld);
    paletteBar?.sync(activeWorld, inputState);
    inspector?.update(activeWorld, inputState.inspectedCoord);
    tutorialCard?.update(activeWorld);
    if (syncOptions?.syncMinimap) {
      minimapHandle?.update(activeWorld, scene?.getCameraViewport());
    }
  };

  // Mount UI components
  hud = mountHud(hudContainer, {
    onSpeedChange: (speed) => setSimulationSpeed(speed),
    onPausedToggle: (paused) => setSimulationSpeed(paused ? 0 : 1),
    onUnlockTech: (techId) => {
      const result = unlockTechAction(activeWorld, techId as AnyTechId);
      if (result.success) {
        syncUi({ syncScene: true });
        paletteBar?.setFeedback(null);
      } else {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      }
    },
    onResetWorld: (seed) => {
      const newWorld = createWorld(seed);
      resetSimulationState(newWorld);
      autosaveAccumulatorMs = 0;
      resetTransientInputState();
      paletteBar?.setFeedback(null);
      resetSpeedButtonsTo1x();
      saveWorldToStorage(activeWorld, getSafeLocalStorage());
      scene?.setContext(activeWorld, inputState);
      scene?.renderTerrainTilemap();
      syncUi({ syncScene: true, syncMinimap: true });
      refreshHudBestSpm();
      scene?.centerCameraOnHub();
    },
    onRepairAll: () => {
      repairAllBuildings(activeWorld);
      syncUi({ syncScene: true });
      paletteBar?.setFeedback(null);
    },
    onToggleXRay: () => {
      const enabled = scene?.toggleXRay?.();
      if (typeof enabled === "boolean") {
        hud?.setXRayActive?.(enabled);
        paletteBar?.setXRayActive?.(enabled);
      }
    },
    onToggleMute: () => {
      const muted = toggleMute();
      hud?.setMuted?.(muted);
    },
    onSaveNow: () => {
      const saved = saveWorldToStorage(activeWorld, getSafeLocalStorage());
      if (saved) {
        paletteBar?.setFeedback("セーブしました");
      } else {
        paletteBar?.setFeedback("セーブに失敗しました");
      }
    },
    onExportSave: () => {
      try {
        const json = serializeWorld(activeWorld);
        const filename = `agentcraft-seed-${activeWorld.seed}-t${activeWorld.tick}.json`;
        const BlobCtor = (globalThis as { Blob?: typeof Blob }).Blob;
        const UrlObj = (globalThis as { URL?: typeof URL }).URL;
        const blob = BlobCtor
          ? new BlobCtor([json], { type: "application/json" })
          : null;
        const url =
          blob && UrlObj && typeof UrlObj.createObjectURL === "function"
            ? UrlObj.createObjectURL(blob)
            : `data:application/json;charset=utf-8,${encodeURIComponent(json)}`;
        const anchor = doc.createElement("a") as HTMLAnchorElement;
        anchor.href = url;
        anchor.download = filename;
        if (anchor.style) {
          anchor.style.display = "none";
        }
        doc.body?.appendChild?.(anchor);
        anchor.click?.();
        if (typeof anchor.remove === "function") {
          anchor.remove();
        } else {
          doc.body?.removeChild?.(anchor);
        }
        if (blob && UrlObj && typeof UrlObj.revokeObjectURL === "function") {
          UrlObj.revokeObjectURL(url);
        }
        paletteBar?.setFeedback("JSON を書き出しました");
      } catch {
        paletteBar?.setFeedback("JSON の書き出しに失敗しました");
      }
    },
    onImportSave: (json) => {
      const res = deserializeWorld(json);
      if (!res.success) {
        paletteBar?.setFeedback(formatActionErrorJa("INVALID_SAVE"));
        return;
      }
      resetSimulationState(res.world);
      autosaveAccumulatorMs = 0;
      resetTransientInputState();
      resetSpeedButtonsTo1x();
      saveWorldToStorage(activeWorld, getSafeLocalStorage());
      scene?.setContext(activeWorld, inputState);
      scene?.renderTerrainTilemap();
      syncUi({ syncScene: true, syncMinimap: true });
      refreshHudBestSpm();
      scene?.centerCameraOnHub();
      paletteBar?.setFeedback("セーブデータを読み込みました");
    },
  });
  refreshHudBestSpm();

  // Mount palette bar into dedicated container (not paletteContainer directly)
  paletteBar = mountPaletteBar(paletteBarContainer, {
    onBuildingSelect: (building) => {
      inputState.selectedBuilding = building;
      inputState.mode = "place";
      inputState.eyedropPending = false;
      // Preserve selectedRecipe if it belongs to the selected smelter/assembler and is unlocked
      if (building === "smelter" || building === "assembler") {
        const current = inputState.selectedRecipe;
        const isMatchingAndUnlocked =
          current !== null &&
          RECIPE_CATALOG[current]?.building === building &&
          isRecipeUnlocked(activeWorld, current);
        if (!isMatchingAndUnlocked) {
          inputState.selectedRecipe = building === "smelter" ? "iron_plate" : "iron_gear";
        }
      }
      // Immediately sync and check if building is unlocked using read-only check
      paletteBar?.sync(activeWorld, inputState);
      if (!isBuildingUnlocked(activeWorld, building)) {
        paletteBar?.setFeedback("テック未解放のため配置できません");
      } else {
        paletteBar?.setFeedback(null);
      }
    },
    onRotate: () => {
      inputState.direction = rotateDirection(inputState.direction);
      paletteBar?.sync(activeWorld, inputState);
    },
    onDemolish: () => {
      inputState.eyedropPending = false;
      inputState.mode = "demolish";
      paletteBar?.sync(activeWorld, inputState);
      paletteBar?.setFeedback(null);
    },
    onInspectToggle: () => {
      inputState.eyedropPending = false;
      inputState.mode = inputState.mode === "inspect" ? "place" : "inspect";
      paletteBar?.sync(activeWorld, inputState);
      paletteBar?.setFeedback(null);
      // Also update inspector when entering inspect mode
      if (inputState.mode === "inspect" && inputState.inspectedCoord) {
        inspector?.update(activeWorld, inputState.inspectedCoord);
      }
    },
    onPanMode: () => {
      inputState.eyedropPending = false;
      inputState.mode = "pan";
      paletteBar?.sync(activeWorld, inputState);
    },
    onSelectRecipe: (recipeId) => {
      inputState.selectedRecipe = recipeId;
      paletteBar?.sync(activeWorld, inputState);
    },
    onSelectFilter: (material) => {
      inputState.selectedFilter = material;
      paletteBar?.sync(activeWorld, inputState);
    },
    onSelectUndergroundMode: (mode) => {
      inputState.selectedUndergroundMode = mode;
      paletteBar?.sync(activeWorld, inputState);
    },
    onFlipCorner: () => {
      flipCornerFirst(inputState);
      paletteBar?.sync(activeWorld, inputState);
    },
    onEyedropMode: () => {
      if (inputState.inspectedCoord) {
        const ok = eyedropAt(
          activeWorld,
          inputState,
          inputState.inspectedCoord.x,
          inputState.inspectedCoord.y
        );
        if (ok) {
          paletteBar?.setFeedback(null);
        } else {
          inputState.eyedropPending = true;
          inputState.mode = "inspect";
          paletteBar?.setFeedback("コピーする建物をクリック/タップしてください");
        }
      } else {
        inputState.eyedropPending = true;
        inputState.mode = "inspect";
        paletteBar?.setFeedback("コピーする建物をクリック/タップしてください");
      }
      paletteBar?.sync(activeWorld, inputState);
    },
    onToggleXRay: () => {
      const enabled = scene?.toggleXRay?.();
      if (typeof enabled === "boolean") {
        hud?.setXRayActive?.(enabled);
        paletteBar?.setXRayActive?.(enabled);
      }
    },
  });

  inspector = createInspector(inspectorContainer, {
    onRepair: (x, y) => {
      const result = repairBuilding(activeWorld, x, y);
      if (!result.success) {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      } else {
        paletteBar?.setFeedback(null);
      }
      syncUi({ syncScene: true });
    },
    onSetRecipe: (x, y, recipeId) => {
      const result = applyRecipe(activeWorld, x, y, recipeId);
      if (!result.success) {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      } else {
        paletteBar?.setFeedback(null);
      }
      syncUi({ syncScene: true });
    },
    onSetFilter: (x, y, material) => {
      const result = setRecipe(activeWorld, { x, y, filterMaterial: material });
      if (!result.success) {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      } else {
        paletteBar?.setFeedback(null);
      }
      syncUi({ syncScene: true });
    },
    onSetUndergroundMode: (x, y, undergroundMode) => {
      const result = setRecipe(activeWorld, { x, y, undergroundMode });
      if (!result.success) {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      } else {
        paletteBar?.setFeedback(null);
      }
      syncUi({ syncScene: true });
    },
    onClose: () => {
      inputState.inspectedCoord = null;
      inspector?.update(activeWorld, null);
    },
  });

  // Dynamically create tutorial card container inside #game-container (safe with minimal DOM stubs)
  let tutorialCardContainer = doc.getElementById("tutorial-card-container");
  if (!tutorialCardContainer) {
    tutorialCardContainer = doc.createElement("div");
    tutorialCardContainer.id = "tutorial-card-container";
    (gameContainer ?? doc.body)?.appendChild?.(tutorialCardContainer);
  }
  const isNarrowViewport =
    typeof globalThis.window !== "undefined" &&
    (typeof globalThis.window.matchMedia === "function"
      ? globalThis.window.matchMedia("(max-width: 768px)").matches
      : typeof globalThis.window.innerWidth === "number" &&
        globalThis.window.innerWidth > 0 &&
        globalThis.window.innerWidth <= 768);
  if (tutorialCardContainer) {
    tutorialCard = mountTutorialCard(tutorialCardContainer, {
      initialCollapsed: isNarrowViewport,
    });
  }

  // Register WebMCP tools and mount panel
  webmcpHandle = registerFactoryWebMcpTools({
    getWorld: () => activeWorld,
    onWorldMutated: () => {
      syncUi({ syncScene: true, syncMinimap: true });
    },
    onToolExecuted: (entry: ToolCallLogEntry) => {
      if (!entry.success) return;
      const bounds = computeWebMcpHighlightBounds(entry.toolName, entry.input);
      if (bounds) {
        scene?.highlightWebMcpTarget?.(bounds.x, bounds.y, bounds.width, bounds.height);
      }
    },
    env: { document: doc as unknown as { modelContext?: ModelContextLike }, navigator: (globalThis as unknown as { navigator?: { modelContext?: ModelContextLike } }).navigator },
  });

  mountWebMcpPanel(webmcpContainer, webmcpHandle, {
    onJumpToCoord: (x, y) => {
      scene?.centerCameraOnTile(x, y);
    },
    onCopySummary: () => JSON.stringify(getFactorySummary(activeWorld), null, 2),
  });

  // Create camera controls container inside gameContainer
  const cameraControlsContainer = doc.createElement("div");
  cameraControlsContainer.id = "camera-controls";
  cameraControlsContainer.style.cssText = "position:absolute;top:10px;left:10px;z-index:50;display:flex;gap:4px;";
  gameContainer?.appendChild(cameraControlsContainer);
  
  // Zoom in button
  const zoomInBtn = doc.createElement("button");
  zoomInBtn.textContent = "+";
  zoomInBtn.id = "camera-zoom-in";
  zoomInBtn.style.cssText = "width:40px;height:40px;font-size:20px;background:rgba(22,33,62,0.9);color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;";
  zoomInBtn.addEventListener("click", () => {
    scene?.zoomBy(0.25);
  });
  cameraControlsContainer.appendChild(zoomInBtn);
  
  // Zoom out button
  const zoomOutBtn = doc.createElement("button");
  zoomOutBtn.textContent = "-";
  zoomOutBtn.id = "camera-zoom-out";
  zoomOutBtn.style.cssText = "width:40px;height:40px;font-size:20px;background:rgba(22,33,62,0.9);color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;";
  zoomOutBtn.addEventListener("click", () => {
    scene?.zoomBy(-0.25);
  });
  cameraControlsContainer.appendChild(zoomOutBtn);
  
  // Center hub button
  const centerHubBtn = doc.createElement("button");
  centerHubBtn.textContent = "⌂";
  centerHubBtn.id = "camera-center-hub";
  centerHubBtn.style.cssText = "width:40px;height:40px;font-size:18px;background:rgba(22,33,62,0.9);color:#eaeaea;border:2px solid #4a4a6a;border-radius:4px;cursor:pointer;";
  centerHubBtn.addEventListener("click", () => {
    scene?.centerCameraOnHub();
  });
  cameraControlsContainer.appendChild(centerHubBtn);
  
  // Mount minimap - create container inside gameContainer if #minimap-container doesn't exist
  let actualMinimapContainer = minimapContainer;
  if (!actualMinimapContainer && gameContainer) {
    actualMinimapContainer = doc.createElement("div");
    actualMinimapContainer.id = "minimap-container";
    gameContainer.appendChild(actualMinimapContainer);
  }
  if (actualMinimapContainer) {
    minimapHandle = mountMinimap(actualMinimapContainer, {
      onNavigate: (tileX, tileY) => {
        // Center camera on the clicked tile
        scene?.centerCameraOnTile(tileX, tileY);
      },
      visible: true,
      initialCollapsed: true,
    });
  }

  // Create Phaser game instance
  const phaserGame = new Phaser.Game(createPhaserConfig("game-container", scene));

  // Sync canvas dimensions to #game-container immediately after creation
  const w = gameContainer.clientWidth;
  const h = gameContainer.clientHeight;
  if (w > 0 && h > 0) {
    phaserGame.scale?.resize(w, h);
    scene.cameras?.main?.setSize?.(w, h);
  }

  // Attach ResizeObserver / window resize listener for responsive canvas resizing
  // Guard for non-browser test environments
  if (typeof globalThis.ResizeObserver !== "undefined" && typeof globalThis.window !== "undefined") {
    const resizeObserver = new globalThis.ResizeObserver(() => {
      const rw = gameContainer.clientWidth;
      const rh = gameContainer.clientHeight;
      if (rw > 0 && rh > 0) {
        phaserGame.scale?.resize(rw, rh);
        scene?.cameras?.main?.setSize?.(rw, rh);
      }
    });
    resizeObserver.observe(gameContainer);

    globalThis.window.addEventListener("resize", () => {
      const rw = gameContainer.clientWidth;
      const rh = gameContainer.clientHeight;
      if (rw > 0 && rh > 0) {
        phaserGame.scale?.resize(rw, rh);
        scene?.cameras?.main?.setSize?.(rw, rh);
      }
    });
  }

  // Perform initial UI sync immediately after mounting
  syncUi();
  hud?.setMuted?.(isMuted());
  const initialXRay = scene?.isXRayEnabled?.() ?? false;
  hud?.setXRayActive?.(initialXRay);
  paletteBar?.setXRayActive?.(initialXRay);

  // Subscribe to scene events once scene.events is initialized (either eagerly in mocks
  // or asynchronously when Phaser SceneManager boots the scene and invokes create()).
  let sceneEventsAttached = false;
  const attachSceneEventListeners = (): void => {
    if (sceneEventsAttached || typeof scene?.events?.on !== "function") {
      return;
    }
    sceneEventsAttached = true;

    // Subscribe to scene events so canvas clicks (including 調査 tile selection) update UI
    scene.events.on("worldMutated", () => {
      syncUi({ syncMinimap: true });
      paletteBar?.setFeedback(null); // Clear feedback on successful mutation
    });

    // Subscribe to X-Ray changes (V key or UI toggle) to keep HUD and PaletteBar synced
    scene.events.on("xRayChanged", (enabled: unknown) => {
      const active = Boolean(enabled);
      hud?.setXRayActive?.(active);
      paletteBar?.setXRayActive?.(active);
    });

    // Subscribe to actionFailed events to display error messages
    scene.events.on("actionFailed", (err: unknown) => {
      const errorCode = (err as { code?: string })?.code;
      paletteBar?.setFeedback(formatActionErrorJa(errorCode));
    });
  };

  if (typeof scene?.events?.on === "function") {
    attachSceneEventListeners();
  } else if (scene && typeof scene === "object") {
    const targetScene = scene as FactoryScene & {
      create?: (...args: unknown[]) => unknown;
    };
    const origCreate =
      typeof targetScene.create === "function"
        ? targetScene.create.bind(targetScene)
        : undefined;
    targetScene.create = (...args: unknown[]): unknown => {
      const result = origCreate?.(...args);
      attachSceneEventListeners();
      return result;
    };
  }

  // Register lifecycle autosave listeners (deduplicated across repeated initGame calls)
  if (registeredUnloadWindow && registeredUnloadHandler) {
    registeredUnloadWindow.removeEventListener?.("beforeunload", registeredUnloadHandler);
    registeredUnloadWindow.removeEventListener?.("pagehide", registeredUnloadHandler);
    registeredUnloadWindow = null;
    registeredUnloadHandler = null;
  }

  if (
    typeof globalThis.window !== "undefined" &&
    typeof globalThis.window.addEventListener === "function"
  ) {
    const handleLifecycleSave = (): void => {
      const storage = getSafeLocalStorage();
      saveWorldToStorage(activeWorld, storage);
      updateBestSpmForSeed(activeWorld, storage);
    };
    globalThis.window.addEventListener("beforeunload", handleLifecycleSave);
    globalThis.window.addEventListener("pagehide", handleLifecycleSave);
    registeredUnloadWindow = globalThis.window;
    registeredUnloadHandler = handleLifecycleSave;
  }

  // Start animation loop
  let lastTimestamp: number = performance.now();
  let uiSyncAccumulatorMs = 0;

  function gameLoop(timestamp: number): void {
    const deltaTimeMs = timestamp - lastTimestamp;
    lastTimestamp = timestamp;
    const safeDeltaMs = Math.max(0, deltaTimeMs);

    // Process simulation ticks
    processSimulationTicks(deltaTimeMs);

    // Update rendering per-frame
    if (scene) {
      scene.syncWorld(activeWorld);
    }

    // Throttle DOM UI updates to 10 Hz during passive playback
    uiSyncAccumulatorMs += safeDeltaMs;
    if (uiSyncAccumulatorMs >= UI_SYNC_INTERVAL_MS) {
      uiSyncAccumulatorMs %= UI_SYNC_INTERVAL_MS;
      syncUi({ syncMinimap: true });
    }

    // Periodic autosave and best SPM persistence every AUTOSAVE_INTERVAL_MS
    autosaveAccumulatorMs += safeDeltaMs;
    if (autosaveAccumulatorMs >= AUTOSAVE_INTERVAL_MS) {
      autosaveAccumulatorMs %= AUTOSAVE_INTERVAL_MS;
      const storage = getSafeLocalStorage();
      saveWorldToStorage(activeWorld, storage);
      const bestSpm = updateBestSpmForSeed(activeWorld, storage);
      hud?.setBestSpm?.(bestSpm);
    }

    requestAnimationFrame(gameLoop);
  }

  requestAnimationFrame(gameLoop);
}

/**
 * Format action error code to Japanese message
 * @param code - The error code from ActionResult
 * @returns Japanese error message string
 */
export function formatActionErrorJa(code?: string): string {
  switch (code) {
    case "NO_DEPOSIT":
      return "鉱脈がありません";
    case "TECH_LOCKED":
      return "テック未解放のため配置できません";
    case "HUB_PROTECTED":
      return "中枢納品ハブは保護されています";
    case "OCCUPIED":
      return "既に建物が配置されています";
    case "INVALID_TERRAIN":
      return "この地形には配置できません";
    case "OUT_OF_BOUNDS":
      return "範囲外です";
    case "PREREQUISITE_NOT_MET":
      return "前提技術が未解放です";
    case "INSUFFICIENT_POINTS":
      return "研究ポイントが不足しています";
    case "INSUFFICIENT_RESOURCES":
      return "資材備蓄が不足しています";
    case "DELIVERY_GATE_NOT_MET":
      return "必要な納品条件を満たしていません";
    case "INVALID_STATE":
      return "現在の状態では操作できません";
    case "INVALID_INPUT":
      return "入力が不正です";
    case "MISSING_RECIPE":
      return "レシピが指定されていません";
    case "INVALID_RECIPE":
      return "無効なレシピです";
    case "INCOMPATIBLE_BUILDING":
      return "この施設には設定できません";
    case "NO_BUILDING":
      return "この位置に施設がありません";
    case "BUILDING_NOT_FOUND":
      return "施設が見つかりません";
    case "COLLISION":
      return "他の施設と衝突しています";
    case "INVALID_TECH":
      return "無効なテクノロジーです";
    case "ROTATE_FAILED":
      return "この施設は回転できません";
    case "ALREADY_UNLOCKED":
      return "このテクノロジーは既に解放されています";
    case "INVALID_SAVE":
      return "セーブデータの形式が不正です";
    default:
      return "操作に失敗しました";
  }
}

/**
 * Helper to rotate direction clockwise
 */
function rotateDirection(dir: "N" | "E" | "S" | "W"): "N" | "E" | "S" | "W" {
  switch (dir) {
    case "N": return "E";
    case "E": return "S";
    case "S": return "W";
    case "W": return "N";
  }
}

export interface WebMcpHighlightBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Compute tile highlight bounding box for a successful WebMCP tool call.
 */
export function computeWebMcpHighlightBounds(
  toolName: string,
  input: Record<string, unknown> | undefined
): WebMcpHighlightBounds | null {
  if (!input || typeof input !== "object") {
    return null;
  }

  switch (toolName) {
    case "place_building":
    case "set_recipe":
    case "rotate_building": {
      if (isFiniteNumber(input.x) && isFiniteNumber(input.y)) {
        return { x: input.x, y: input.y, width: 1, height: 1 };
      }
      return null;
    }
    case "place_belt_line": {
      if (
        isFiniteNumber(input.startX) &&
        isFiniteNumber(input.startY) &&
        isFiniteNumber(input.endX) &&
        isFiniteNumber(input.endY)
      ) {
        const minX = Math.min(input.startX, input.endX);
        const minY = Math.min(input.startY, input.endY);
        const width = Math.abs(input.endX - input.startX) + 1;
        const height = Math.abs(input.endY - input.startY) + 1;
        return { x: minX, y: minY, width, height };
      }
      return null;
    }
    case "remove_area":
    case "inspect_region": {
      if (
        isFiniteNumber(input.x) &&
        isFiniteNumber(input.y) &&
        isFiniteNumber(input.width) &&
        isFiniteNumber(input.height)
      ) {
        return {
          x: input.x,
          y: input.y,
          width: Math.max(1, input.width),
          height: Math.max(1, input.height),
        };
      }
      return null;
    }
    case "batch_actions": {
      if (!Array.isArray(input.actions)) {
        return null;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const item of input.actions) {
        if (!item || typeof item !== "object") continue;
        const action = item as { kind?: unknown; input?: unknown };
        if (typeof action.kind !== "string" || !action.input || typeof action.input !== "object") {
          continue;
        }
        const sub = computeWebMcpHighlightBounds(
          action.kind,
          action.input as Record<string, unknown>
        );
        if (!sub) continue;
        minX = Math.min(minX, sub.x);
        minY = Math.min(minY, sub.y);
        maxX = Math.max(maxX, sub.x + sub.width);
        maxY = Math.max(maxY, sub.y + sub.height);
      }
      if (
        Number.isFinite(minX) &&
        Number.isFinite(minY) &&
        Number.isFinite(maxX) &&
        Number.isFinite(maxY)
      ) {
        return {
          x: minX,
          y: minY,
          width: Math.max(1, maxX - minX),
          height: Math.max(1, maxY - minY),
        };
      }
      return null;
    }
    default:
      return null;
  }
}

/**
 * Get the WebMCP handle for inspection/testing
 * @returns The WebMCP handle or null if not initialized
 */
export function getWebMcpHandle(): WebMcpHandle | null {
  return webmcpHandle;
}

// Auto-initialize if running in browser environment with required containers
if (typeof globalThis.document !== "undefined" && globalThis.document.getElementById("game-container") && globalThis.document.getElementById("webmcp-container")) {
  initGame(globalThis.document as Document);
}
