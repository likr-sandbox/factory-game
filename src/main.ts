// Main game entry point - connects simulation, UI, and Phaser rendering
import "./style.css";
import * as Phaser from "phaser";
import { createWorld, isHubTile } from "./sim/world";
import { unlockTechAction, repairAllBuildings, setRecipe, rotateBuilding, removeArea, upgradeBuilding } from "./sim/actions";
import { manualUnlockToolNode } from "./sim/agentPolicy";
import { isBuildingUnlocked } from "./sim/progression";
import type { WorldState, AnyTechId, BuildingType, ToolNodeId, RepairAllChanges, TileHoverInfo, UpgradeLevel } from "./sim/types";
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
  setSelectedVariant,
  setSelectedOutputSplit,
  setSelectedUpgradeLevel,
} from "./game/input";
import { BUILDING_CATALOG, MATERIAL_CATALOG, RECIPE_CATALOG } from "./sim/catalog";
import { isRecipeUnlocked } from "./sim/progression";
import { getBuildingFootprint, isValidVariantForType, isVariantTechUnlocked } from "./sim/variants";
import { getFactorySummary } from "./sim/query";
import { isMuted, toggleMute, playSfx } from "./game/audio";
import { mountHud, type HudHandle } from "./ui/hud";
import { mountPaletteBar, type PaletteBarHandle } from "./ui/paletteBar";
import { createInspector, type InspectorHandle } from "./ui/inspector";
import { mountTutorialCard, type TutorialCardHandle } from "./ui/tutorialCard";
import { registerFactoryWebMcpTools } from "./webmcp/bridge";
import { mountWebMcpPanel } from "./ui/webmcpPanel";
import { getVariantDisplayName } from "./ui/iconHelpers";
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

const TERRAIN_NAMES_JA: Record<TileHoverInfo["terrain"], string> = {
  grass: "草地",
  rock: "岩地",
  water: "水辺",
};

type FactorySceneViewportHooks = FactoryScene & {
  setOnTileHoverCallback?: (callback: ((info: TileHoverInfo | null) => void) | null) => void;
  getTileViewportPosition?: (tx: number, ty: number) => { x: number; y: number } | null;
};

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
 * Compute sub-tick interpolation alpha in [0, 0.999] for smooth 60 FPS belt item rendering.
 * Returns 0 when simulation is paused (simulationSpeed <= 0).
 */
export function getSubTickAlpha(): number {
  if (simulationSpeed <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(0.999, tickAccumulatorMs / BASE_TICK_INTERVAL_MS));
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
  paletteContainer.insertBefore(paletteBarContainer, inspectorContainer);

  // Attempt startup restore from localStorage before binding scene
  const restoredWorld = loadWorldFromStorage(getSafeLocalStorage());
  if (restoredWorld) {
    resetSimulationState(restoredWorld);
  }

  // On coarse-pointer touch devices, start in neutral inspect mode so 1-finger pan works immediately
  const isCoarsePointer =
    typeof globalThis.window !== "undefined" &&
    typeof globalThis.window.matchMedia === "function" &&
    globalThis.window.matchMedia("(pointer: coarse)")?.matches === true;
  if (isCoarsePointer) {
    inputState.mode = "inspect";
    inputState.selectedBuilding = null;
    inputState.touchDragEnabled = false;
  }

  // Create scene instance (shared between main loop and Phaser)
  scene = new FactoryScene();
  
  // Bind the active world and input state to the scene
  scene.setContext(activeWorld, inputState);

  let autosaveAccumulatorMs = 0;
  let lastNonZeroSpeed = 1;
  let hideAiActionBanner: (() => void) | null = null;

  const resetTransientInputState = (): void => {
    inputState.inspectedCoord = null;
    inputState.isDraggingBelt = false;
    inputState.dragStartX = null;
    inputState.dragStartY = null;
    inputState.isDraggingDemolish = false;
    inputState.demolishStartX = null;
    inputState.demolishStartY = null;
    inputState.selectedVariant = {};
    inputState.selectedUpgradeLevel = 1;
    inputState.selectedOutputSplit = "balanced";
    inputState.selectedRecipe = "iron_plate";
    inputState.selectedFilter = null;
    inputState.selectedUndergroundMode = null;
    inputState.eyedropPending = false;
    inputState.touchDragEnabled = false;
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

  const syncLayoutCssVars = (): void => {
    const rootStyle = (doc as unknown as { documentElement?: { style?: { setProperty?: (k: string, v: string) => void } } }).documentElement?.style;
    if (!rootStyle || typeof rootStyle.setProperty !== "function") return;
    const hudHeight = (hudContainer as unknown as { offsetHeight?: number }).offsetHeight;
    const paletteHeight = (paletteContainer as unknown as { offsetHeight?: number }).offsetHeight;
    if (typeof hudHeight === "number" && hudHeight > 0) {
      rootStyle.setProperty("--hud-height", `${hudHeight}px`);
    }
    if (typeof paletteHeight === "number" && paletteHeight > 0) {
      rootStyle.setProperty("--palette-height", `${paletteHeight}px`);
    }
  };

  const updateInspectorSide = (): void => {
    const coord = inputState.inspectedCoord;
    if (!coord) {
      inspectorContainer.classList?.remove?.("inspector-side-right");
      return;
    }
    const viewportPos = (scene as FactorySceneViewportHooks | null)?.getTileViewportPosition?.(
      coord.x,
      coord.y
    );
    const containerWidth =
      gameContainer.clientWidth ||
      (typeof globalThis.window !== "undefined" && typeof globalThis.window.innerWidth === "number"
        ? globalThis.window.innerWidth
        : 1280);
    const isLeftHalf =
      viewportPos && Number.isFinite(viewportPos.x)
        ? viewportPos.x < containerWidth / 2
        : coord.x < activeWorld.width / 2;
    inspectorContainer.classList?.toggle?.("inspector-side-right", isLeftHalf);
  };

  const syncUi = (syncOptions?: { syncScene?: boolean; syncMinimap?: boolean }): void => {
    if (syncOptions?.syncScene) {
      scene?.syncWorld(activeWorld);
    }
    hud?.update(activeWorld);
    paletteBar?.sync(activeWorld, inputState);
    inspector?.update(activeWorld, inputState.inspectedCoord);
    updateInspectorSide();
    tutorialCard?.update(activeWorld);
    syncLayoutCssVars();
    if (syncOptions?.syncMinimap) {
      minimapHandle?.update(activeWorld, scene?.getCameraViewport());
    }
  };

  // Mount UI components
  hud = mountHud(hudContainer, {
    onSpeedChange: (speed) => {
      setSimulationSpeed(speed);
      if (speed > 0) {
        lastNonZeroSpeed = speed;
      }
    },
    onPausedToggle: (paused) => {
      setSimulationSpeed(paused ? 0 : lastNonZeroSpeed);
    },
    onUnlockTech: (techId) => {
      const result = unlockTechAction(activeWorld, techId as AnyTechId);
      if (result.success) {
        syncUi({ syncScene: true });
        paletteBar?.setFeedback(null);
      } else {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      }
    },
    onUnlockToolNode: (nodeId: ToolNodeId) => {
      const result = manualUnlockToolNode(activeWorld, nodeId);
      if (result.success) {
        webmcpHandle?.syncTools?.();
        syncUi({ syncScene: true });
        paletteBar?.setFeedback(null);
      } else {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      }
    },
    onResetWorld: (seed) => {
      const newWorld = createWorld(seed);
      resetSimulationState(newWorld);
      lastNonZeroSpeed = 1;
      autosaveAccumulatorMs = 0;
      resetTransientInputState();
      hideAiActionBanner?.();
      paletteBar?.setFeedback(null);
      hud?.setSpeed?.(1);
      saveWorldToStorage(activeWorld, getSafeLocalStorage());
      webmcpHandle?.syncTools?.();
      scene?.setContext(activeWorld, inputState);
      scene?.renderTerrainTilemap();
      syncUi({ syncScene: true, syncMinimap: true });
      refreshHudBestSpm();
      scene?.centerCameraOnHub();
    },
    onRepairAll: () => {
      const res = repairAllBuildings(activeWorld);
      syncUi({ syncScene: true });
      const changes = (res.success && res.changes ? res.changes : {}) as Partial<RepairAllChanges>;
      const repairedCount = changes.repairedCount ?? 0;
      const skippedCount = changes.skippedCount ?? 0;
      if (skippedCount > 0 && repairedCount === 0) {
        paletteBar?.setFeedback("修理資材が不足しています", "error");
      } else if (skippedCount > 0) {
        paletteBar?.setFeedback(`${repairedCount}棟修理（資材不足で${skippedCount}棟保留）`, "info");
      } else if (repairedCount > 0) {
        paletteBar?.setFeedback(`${repairedCount}棟を修理しました`, "success");
      } else {
        paletteBar?.setFeedback(null);
      }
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
        paletteBar?.setFeedback("セーブしました", "success");
      } else {
        paletteBar?.setFeedback("セーブに失敗しました", "error");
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
        paletteBar?.setFeedback("JSON を書き出しました", "success");
      } catch {
        paletteBar?.setFeedback("JSON の書き出しに失敗しました", "error");
      }
    },
    onImportSave: (json) => {
      const res = deserializeWorld(json);
      if (!res.success) {
        paletteBar?.setFeedback(formatActionErrorJa("INVALID_SAVE"), "error");
        return;
      }
      resetSimulationState(res.world);
      lastNonZeroSpeed = 1;
      autosaveAccumulatorMs = 0;
      resetTransientInputState();
      hideAiActionBanner?.();
      hud?.setSpeed?.(1);
      saveWorldToStorage(activeWorld, getSafeLocalStorage());
      webmcpHandle?.syncTools?.();
      scene?.setContext(activeWorld, inputState);
      scene?.renderTerrainTilemap();
      syncUi({ syncScene: true, syncMinimap: true });
      refreshHudBestSpm();
      scene?.centerCameraOnHub();
      paletteBar?.setFeedback("セーブデータを読み込みました", "success");
    },
  });
  refreshHudBestSpm();

  // Mount palette bar into dedicated container (not paletteContainer directly)
  paletteBar = mountPaletteBar(paletteBarContainer, {
    onBuildingSelect: (building) => {
      if (inputState.mode === "place" && inputState.selectedBuilding === building) {
        scene?.resetToNeutralInspect?.();
        inputState.mode = "inspect";
        inputState.selectedBuilding = null;
        inputState.eyedropPending = false;
        inputState.touchDragEnabled = false;
        inputState.inspectedCoord = null;
        scene?.getModeOverlay?.()?.setMode("inspect");
        scene?.getModeOverlay?.()?.setSelectedTile(null, null);
        paletteBar?.sync(activeWorld, inputState);
        inspector?.update(activeWorld, null);
        paletteBar?.setFeedback(null);
        syncLayoutCssVars();
        return;
      }
      inputState.selectedBuilding = building;
      inputState.mode = "place";
      inputState.eyedropPending = false;
      if (building !== "belt") {
        inputState.touchDragEnabled = false;
      }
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
      syncLayoutCssVars();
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
      inputState.touchDragEnabled = false;
      inputState.mode = "demolish";
      paletteBar?.sync(activeWorld, inputState);
      paletteBar?.setFeedback(null);
      syncLayoutCssVars();
    },
    onInspectToggle: () => {
      inputState.eyedropPending = false;
      inputState.touchDragEnabled = false;
      inputState.isDraggingBelt = false;
      inputState.dragStartX = null;
      inputState.dragStartY = null;
      inputState.isDraggingDemolish = false;
      inputState.demolishStartX = null;
      inputState.demolishStartY = null;
      inputState.mode = "inspect";
      scene?.getModeOverlay?.()?.setMode("inspect");
      paletteBar?.sync(activeWorld, inputState);
      paletteBar?.setFeedback(null);
      if (inputState.inspectedCoord) {
        inspector?.update(activeWorld, inputState.inspectedCoord);
        updateInspectorSide();
      }
      syncLayoutCssVars();
    },
    onPanMode: () => {
      inputState.eyedropPending = false;
      inputState.touchDragEnabled = false;
      inputState.mode = "pan";
      paletteBar?.sync(activeWorld, inputState);
      syncLayoutCssVars();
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
    onSelectVariant: (buildingType, variantId) => {
      setSelectedVariant(inputState, buildingType, variantId);
      paletteBar?.sync(activeWorld, inputState);
      syncLayoutCssVars();
      if (!isVariantTechUnlocked(activeWorld, buildingType, variantId)) {
        paletteBar?.setFeedback(formatActionErrorJa("VARIANT_LOCKED"));
      } else {
        paletteBar?.setFeedback(null);
      }
    },
    onSelectUpgradeLevel: (level: UpgradeLevel) => {
      setSelectedUpgradeLevel(inputState, level);
      paletteBar?.sync(activeWorld, inputState);
      syncLayoutCssVars();
    },
    onSelectOutputSplit: (mode) => {
      setSelectedOutputSplit(inputState, mode);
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
          paletteBar?.setFeedback("コピーする施設をクリック/タップしてください", "info");
        }
      } else {
        inputState.eyedropPending = true;
        inputState.mode = "inspect";
        paletteBar?.setFeedback("コピーする施設をクリック/タップしてください", "info");
      }
      paletteBar?.sync(activeWorld, inputState);
      syncLayoutCssVars();
    },
    onToggleXRay: () => {
      const enabled = scene?.toggleXRay?.();
      if (typeof enabled === "boolean") {
        hud?.setXRayActive?.(enabled);
        paletteBar?.setXRayActive?.(enabled);
      }
    },
    onToggleTouchDrag: () => {
      inputState.touchDragEnabled = !inputState.touchDragEnabled;
      paletteBar?.sync(activeWorld, inputState);
    },
    onCancelMode: () => {
      scene?.resetToNeutralInspect?.();
      inputState.mode = "inspect";
      inputState.selectedBuilding = null;
      inputState.eyedropPending = false;
      inputState.touchDragEnabled = false;
      inputState.inspectedCoord = null;
      scene?.getModeOverlay?.()?.setMode("inspect");
      scene?.getModeOverlay?.()?.setSelectedTile(null, null);
      paletteBar?.sync(activeWorld, inputState);
      inspector?.update(activeWorld, null);
      paletteBar?.setFeedback(null);
      syncLayoutCssVars();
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
    onSetOutputSplit: (x, y, outputSplit) => {
      const result = setRecipe(activeWorld, { x, y, outputSplit });
      if (!result.success) {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      } else {
        paletteBar?.setFeedback(null);
      }
      syncUi({ syncScene: true });
    },
    onUpgrade: (x, y) => {
      const result = upgradeBuilding(activeWorld, { x, y });
      if (!result.success) {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      } else {
        playSfx("unlock");
        const toLevel = Number(
          (result.changes as { toLevel?: number } | undefined)?.toLevel ?? 2
        );
        paletteBar?.setFeedback(`施設を Lv.${toLevel} に強化しました`, "success");
      }
      syncUi({ syncScene: true });
    },
    onRotate: (x, y) => {
      const result = rotateBuilding(activeWorld, { x, y });
      if (!result.success) {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      } else {
        playSfx("rotate");
        paletteBar?.setFeedback(null);
      }
      syncUi({ syncScene: true });
    },
    onEyedrop: (x, y) => {
      const ok = eyedropAt(activeWorld, inputState, x, y);
      if (ok) {
        scene?.getModeOverlay?.()?.setMode(inputState.mode);
        scene?.getModeOverlay?.()?.setSelectedTile(null, null);
        paletteBar?.setFeedback(null);
      } else {
        paletteBar?.setFeedback(formatActionErrorJa("NO_BUILDING"));
      }
      syncUi({ syncScene: true });
    },
    onDemolish: (x, y) => {
      if (isHubTile(activeWorld, x, y)) {
        paletteBar?.setFeedback(formatActionErrorJa("HUB_PROTECTED"));
        syncUi({ syncScene: true });
        return;
      }
      const result = removeArea(activeWorld, { x, y, width: 1, height: 1 });
      if (!result.success) {
        paletteBar?.setFeedback(formatActionErrorJa(result.error.code));
      } else {
        const removedCount = Number(
          (result.changes as { removedCount?: number } | undefined)?.removedCount ?? 0
        );
        if (removedCount > 0) {
          playSfx("demolish");
          inputState.inspectedCoord = null;
          scene?.getModeOverlay?.()?.setSelectedTile(null, null);
        }
        paletteBar?.setFeedback(null);
      }
      syncUi({ syncScene: true, syncMinimap: true });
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
  const isCompactInitialViewport =
    typeof globalThis.window !== "undefined" &&
    ((typeof globalThis.window.matchMedia === "function" &&
      (globalThis.window.matchMedia("(max-width: 900px)").matches ||
        globalThis.window.matchMedia("(max-height: 540px)").matches)) ||
      (typeof globalThis.window.innerWidth === "number" &&
        globalThis.window.innerWidth > 0 &&
        globalThis.window.innerWidth <= 900) ||
      (typeof globalThis.window.innerHeight === "number" &&
        globalThis.window.innerHeight > 0 &&
        globalThis.window.innerHeight <= 540));
  if (tutorialCardContainer) {
    tutorialCard = mountTutorialCard(tutorialCardContainer, {
      initialCollapsed: isCompactInitialViewport,
    });
  }

  // Non-blocking tile hover readout chip (hidden on coarse pointers via CSS)
  const hoverReadoutEl = doc.createElement("div");
  hoverReadoutEl.className = "tile-hover-readout";
  hoverReadoutEl.setAttribute?.("data-testid", "tile-hover-readout");
  hoverReadoutEl.setAttribute?.("aria-hidden", "true");
  if (hoverReadoutEl.style) {
    hoverReadoutEl.style.display = "none";
  }
  gameContainer?.appendChild?.(hoverReadoutEl);

  const updateTileHoverReadout = (info: TileHoverInfo | null): void => {
    if (!info) {
      hoverReadoutEl.textContent = "";
      if (hoverReadoutEl.style) {
        hoverReadoutEl.style.display = "none";
      }
      return;
    }
    const terrainJa = TERRAIN_NAMES_JA[info.terrain] ?? info.terrain;
    const parts = [`(${info.x}, ${info.y}) ${terrainJa}`];
    if (info.deposit) {
      const matJa = MATERIAL_CATALOG[info.deposit.material]?.nameJa ?? info.deposit.material;
      parts.push(`${matJa} ${info.deposit.remaining}/${info.deposit.initialAmount}`);
    }
    if (info.building) {
      const bldJa = getVariantDisplayName(info.building.type, info.building.variantId);
      const lvlTag =
        info.building.upgradeLevel && info.building.upgradeLevel > 1
          ? ` Lv.${info.building.upgradeLevel}`
          : "";
      const statusJa = info.building.faulted
        ? "故障"
        : info.building.blockedTicks >= 10
          ? "詰まり"
          : "稼働";
      parts.push(`${bldJa}${lvlTag} [${statusJa}]`);
    }
    hoverReadoutEl.textContent = parts.join(" | ");
    if (hoverReadoutEl.style) {
      hoverReadoutEl.style.display = "";
    }
  };
  (scene as FactorySceneViewportHooks).setOnTileHoverCallback?.(updateTileHoverReadout);

  // AI action cyan jump banner (created lazily inside #game-container on WebMCP mutations)
  let aiBannerEl: HTMLElement | null = null;
  let aiBannerTextEl: HTMLElement | null = null;
  let aiBannerTimer: ReturnType<typeof setTimeout> | null = null;
  let aiBannerTarget: { x: number; y: number } = { x: 31, y: 31 };

  hideAiActionBanner = (): void => {
    if (aiBannerTimer !== null) {
      clearTimeout(aiBannerTimer);
      aiBannerTimer = null;
    }
    if (!aiBannerEl) return;
    aiBannerEl.className = "ai-action-banner";
    aiBannerEl.classList?.remove?.("visible");
    aiBannerEl.setAttribute?.("data-visible", "false");
  };

  const showAiActionBanner = (label: string, cx: number, cy: number): void => {
    if (!gameContainer || typeof doc.createElement !== "function") return;
    if (!aiBannerEl) {
      const banner = doc.createElement("div");
      banner.className = "ai-action-banner";
      banner.setAttribute?.("data-visible", "false");
      const textSpan = doc.createElement("span");
      textSpan.className = "ai-action-banner-text";
      const jumpBtn = doc.createElement("button");
      jumpBtn.type = "button";
      jumpBtn.className = "ai-action-jump-btn";
      jumpBtn.textContent = "現場へ移動";
      jumpBtn.addEventListener?.("click", () => {
        scene?.centerCameraOnTile(aiBannerTarget.x, aiBannerTarget.y);
      });
      banner.appendChild?.(textSpan);
      banner.appendChild?.(jumpBtn);
      gameContainer.appendChild?.(banner);
      aiBannerEl = banner;
      aiBannerTextEl = textSpan;
    }

    aiBannerTarget = { x: cx, y: cy };
    if (aiBannerTextEl) {
      aiBannerTextEl.textContent = label;
    }
    aiBannerEl.className = "ai-action-banner visible";
    aiBannerEl.classList?.add?.("visible");
    aiBannerEl.setAttribute?.("data-visible", "true");

    if (aiBannerTimer !== null) {
      clearTimeout(aiBannerTimer);
    }
    aiBannerTimer = setTimeout(() => {
      hideAiActionBanner?.();
    }, 3500);
  };

  // Register WebMCP tools and mount panel
  webmcpHandle = registerFactoryWebMcpTools({
    getWorld: () => activeWorld,
    onWorldMutated: () => {
      scene?.markNextSyncEffectSource?.("ai");
      syncUi({ syncScene: true, syncMinimap: true });
    },
    onToolExecuted: (entry: ToolCallLogEntry) => {
      if (!entry.success) return;
      if (hasDemolitionInToolEntry(entry)) {
        playSfx("demolish");
      }
      const bounds = computeWebMcpHighlightBounds(entry.toolName, entry.input);
      if (bounds) {
        scene?.highlightWebMcpTarget?.(bounds.x, bounds.y, bounds.width, bounds.height);
        if (AI_BANNER_MUTATION_TOOLS.has(entry.toolName)) {
          const cx = Math.floor(bounds.x + bounds.width / 2);
          const cy = Math.floor(bounds.y + bounds.height / 2);
          showAiActionBanner(formatAiActionBannerLabel(entry.toolName, cx, cy), cx, cy);
        }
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

  // Create camera controls container inside gameContainer (styled via #camera-controls in src/style.css)
  const cameraControlsContainer = doc.createElement("div");
  cameraControlsContainer.id = "camera-controls";
  gameContainer?.appendChild(cameraControlsContainer);

  // Zoom in button
  const zoomInBtn = doc.createElement("button");
  zoomInBtn.type = "button";
  zoomInBtn.textContent = "+";
  zoomInBtn.id = "camera-zoom-in";
  zoomInBtn.title = "ズームイン";
  zoomInBtn.setAttribute?.("aria-label", "ズームイン");
  zoomInBtn.addEventListener("click", () => {
    scene?.zoomBy(0.25);
  });
  cameraControlsContainer.appendChild(zoomInBtn);

  // Zoom out button
  const zoomOutBtn = doc.createElement("button");
  zoomOutBtn.type = "button";
  zoomOutBtn.textContent = "-";
  zoomOutBtn.id = "camera-zoom-out";
  zoomOutBtn.title = "ズームアウト";
  zoomOutBtn.setAttribute?.("aria-label", "ズームアウト");
  zoomOutBtn.addEventListener("click", () => {
    scene?.zoomBy(-0.25);
  });
  cameraControlsContainer.appendChild(zoomOutBtn);

  // Center hub button
  const centerHubBtn = doc.createElement("button");
  centerHubBtn.type = "button";
  centerHubBtn.textContent = "⌂";
  centerHubBtn.id = "camera-center-hub";
  centerHubBtn.title = "ハブへ移動";
  centerHubBtn.setAttribute?.("aria-label", "ハブへ移動");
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
      syncLayoutCssVars();
      updateInspectorSide();
    });
    resizeObserver.observe(gameContainer);
    resizeObserver.observe(hudContainer);
    resizeObserver.observe(paletteContainer);

    globalThis.window.addEventListener("resize", () => {
      const rw = gameContainer.clientWidth;
      const rh = gameContainer.clientHeight;
      if (rw > 0 && rh > 0) {
        phaserGame.scale?.resize(rw, rh);
        scene?.cameras?.main?.setSize?.(rw, rh);
      }
      syncLayoutCssVars();
      updateInspectorSide();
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

    // Subscribe to buildingUpgraded events (U hotkey) to show success feedback symmetrically with Inspector button
    scene.events.on("buildingUpgraded", (payload: unknown) => {
      const toLevel = Number((payload as { toLevel?: number } | undefined)?.toLevel ?? 2);
      paletteBar?.setFeedback(`施設を Lv.${toLevel} に強化しました`, "success");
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

    // Subscribe to Space pause toggle shortcut
    scene.events.on("togglePause", () => {
      const current = getSimulationSpeed();
      if (current > 0) {
        lastNonZeroSpeed = current;
        setSimulationSpeed(0);
        hud?.setSpeed?.(0);
      } else {
        const next = lastNonZeroSpeed > 0 ? lastNonZeroSpeed : 1;
        setSimulationSpeed(next);
        hud?.setSpeed?.(next);
      }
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
      scene.syncWorld(activeWorld, getSubTickAlpha());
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
      return "既に施設が配置されています";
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
      return "無効な研究項目です";
    case "ROTATE_FAILED":
      return "この施設は回転できません";
    case "ALREADY_UNLOCKED":
      return "この技術は既に解放済みです";
    case "TOOL_LOCKED":
      return "AIツール拡張が未解放です";
    case "VARIANT_LOCKED":
      return "この施設仕様は未解放です";
    case "INSUFFICIENT_AP":
      return "AIの行動ポイント(AP)が不足しています";
    case "MAX_UPGRADE_LEVEL":
      return "既に最大強化段階です";
    case "INVALID_SAVE":
      return "セーブデータの形式が不正です";
    default:
      return "操作に失敗しました";
  }
}

const AI_BANNER_MUTATION_TOOLS: ReadonlySet<string> = new Set([
  "place_building",
  "place_belt_line",
  "remove_area",
  "set_recipe",
  "rotate_building",
  "batch_actions",
]);

function hasDemolitionInToolEntry(entry: ToolCallLogEntry): boolean {
  if (typeof entry.resultSummary !== "string") return false;
  const matches = entry.resultSummary.matchAll(/"removedCount"\s*:\s*(\d+)/g);
  for (const m of matches) {
    if (Number(m[1]) > 0) return true;
  }
  return false;
}

function formatAiActionBannerLabel(toolName: string, cx: number, cy: number): string {
  switch (toolName) {
    case "place_building":
      return `AI: 建設 (${cx}, ${cy})`;
    case "place_belt_line":
      return `AI: ベルト敷設 (${cx}, ${cy})`;
    case "remove_area":
      return `AI: 撤去 (${cx}, ${cy})`;
    case "set_recipe":
      return `AI: 設定変更 (${cx}, ${cy})`;
    case "rotate_building":
      return `AI: 回転 (${cx}, ${cy})`;
    case "batch_actions":
      return `AI: 一括操作 (${cx}, ${cy})`;
    default:
      return `AI: 操作実行 (${cx}, ${cy})`;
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
    case "place_building": {
      if (isFiniteNumber(input.x) && isFiniteNumber(input.y)) {
        let width = 1;
        let height = 1;
        if (
          typeof input.type === "string" &&
          Object.prototype.hasOwnProperty.call(BUILDING_CATALOG, input.type) &&
          typeof input.variantId === "string" &&
          isValidVariantForType(input.type as BuildingType, input.variantId)
        ) {
          const fp = getBuildingFootprint(input.type as BuildingType, input.variantId);
          width = fp.width;
          height = fp.height;
        }
        return { x: input.x, y: input.y, width, height };
      }
      return null;
    }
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
