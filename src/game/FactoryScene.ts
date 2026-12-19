// FactoryScene: Main Phaser scene for 2:1 isometric SC2K-style factory rendering and interaction
import { Scene, GameObjects } from "phaser";
import type { WorldState, BuildingType, BuildingState, MaterialId, TileHoverInfo } from "../sim/types";
import type { InputState } from "./input";
import { removeArea, resolveBuildingAt, rotateBuilding } from "../sim/actions";
import { RECIPE_CATALOG, getBeltMoveInterval, getUndergroundTransitTicks } from "../sim/catalog";
import { getHubEvolutionStage } from "../sim/progression";
import { findUndergroundPairs } from "../sim/reliability";
import { getBuildingFootprint, isSteamTurbineLakeside } from "../sim/variants";
import { inBounds, getTile, isHubTile } from "../sim/world";
import { registerAllTextures } from "./textures";
import {
  getTerrainTextureKey,
  getDepositTextureKey,
  getTerrainVariant,
  getDepositStage,
  TERRAIN_VARIANT_COUNTS,
  type DepositStage,
} from "./sprites/terrain";
import { getBuildingTextureKey, computeBeltCurve, type BuildingKeyExtra } from "./sprites/buildings";
import { getItemTextureKey } from "./sprites/items";
import {
  BELT_SURFACE_Z,
  BeltVisualTracker,
  advanceVisualAnimPhases,
  computeBuildingAnimFrame,
  computeBeltItemPosition,
  computeUndergroundEntryItemPosition,
  computeUndergroundDivePosition,
  computeUndergroundEmergePosition,
  computeUndergroundExitItemPosition,
  getBuildingDisplayAlpha,
  getBuildingHeatTint,
  ParticlePool,
  renderRecipeCoreGlows,
  syncFaultOverlay,
  syncDepletedOverlay,
  syncBuildingStatusOverlay,
  syncItemShadow,
  type BeltItemScreenPos,
  type VisualAnimPhaseMap,
} from "./statusRenderer";
import {
  computeExposedEdgeMask,
  getWaterEdgeTextureKey,
  getRockEdgeTextureKey,
} from "./sprites/terrainEdges";
import {
  handleTileClick,
  startBeltDrag,
  endBeltDrag,
  rotateDirection,
  rotateCounterClockwise,
  computeBeltPreviewPath,
  getPlacementStatus,
  cancelBeltDrag,
  flipCornerFirst,
  eyedropAt,
  demolishDragStart,
  demolishDragEnd,
  cancelDemolishDrag,
  computeDemolishRect,
  getSelectedVariant,
  getSelectedUpgradeLevel,
  upgradeBuildingAt,
} from "./input";
import { getBuildingUpgradeLevel } from "../sim/upgrades";
import {
  ISO_HALF_W,
  ISO_HALF_H,
  ISO_WORLD_WIDTH,
  ISO_WORLD_HEIGHT,
  DIORAMA_DEPTH,
  OVERLAY_DEPTH,
  GHOST_DEPTH,
  tileToScreen,
  screenToTile,
  getTerrainDepth,
  getTerrainEdgeDepth,
  getDepositDepth,
  getFloorLogisticsDepth,
  getItemShadowDepth,
  getItemDepth,
  getMultiTileBuildingDepth,
  getHubDepth,
  type Point,
} from "./iso";
import { SC2K_PALETTE } from "./palette";
import { PlacementGhost, BeltDragPreview, ModeOverlay } from "./overlays";
import { TouchControls } from "./touchControls";
import { playSfx } from "./audio";
import { PlacementEffectsController } from "./placementEffects";

export const TILE_SIZE = 32;

// Re-export zoom constants for external use
export const ZOOM_MIN = 0.35;
export const ZOOM_MAX = 2.5;
export const ZOOM_SENSITIVITY = 0.1;

// Touch input thresholds
const TAP_THRESHOLD = 10;  // Max pixels moved to be considered a tap

export type TouchPhase =
  | "IDLE"
  | "TOUCH_PENDING"
  | "SINGLE_PAN"
  | "BELT_PAINT_DRAG"
  | "DEMOLISH_DRAG"
  | "MULTI_TOUCH_PINCH";

export function isTouchPointer(pointer: unknown): boolean {
  const p = pointer as {
    wasTouch?: boolean;
    pointerType?: string;
    event?: { pointerType?: string };
  } | null | undefined;
  return Boolean(p?.wasTouch || p?.pointerType === "touch" || p?.event?.pointerType === "touch");
}

const CAMERA_SPEED = 5;

const HOTKEY_BUILDINGS: ReadonlyArray<Exclude<BuildingType, "hub">> = [
  "miner",
  "belt",
  "splitter",
  "filter_splitter",
  "underground_belt",
  "smelter",
  "assembler",
  "recycler",
  "sensor",
  "coal_generator",
];

function parseHexColor(hex: string): number {
  return parseInt(hex.substring(1), 16);
}

export interface CameraViewportBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
  corners?: [Point, Point, Point, Point];
}

export class FactoryScene extends Scene {
  private cameraPanStart: { x: number; y: number } | null = null;
  private lastMousePos: { x: number; y: number } | null = null;
  private lastHoveredTile: { x: number; y: number } | null = null;
  private dragStartTile: { x: number; y: number } | null = null;
  private rightMouseTrack: {
    startX: number;
    startY: number;
    tileX: number;
    tileY: number;
    isPanning: boolean;
    shiftKey: boolean;
  } | null = null;
  private activeContextMenuHandler: ((e: Event) => void) | null = null;
  private activeWindowBlurHandler: (() => void) | null = null;
  private touchPhase: TouchPhase = "IDLE";
  private activeTouchPointerId: number | null = null;
  private touchPendingStart: { x: number; y: number; tileX: number; tileY: number } | null = null;
  private world: WorldState | null = null;
  private inputState: InputState | null = null;
  private xRayEnabled = false;
  private onWorldMutatedCallback: (() => void) | null = null;
  private onTileHoverCallback: ((info: TileHoverInfo | null) => void) | null = null;
  private activePointerLeaveHandler: (() => void) | null = null;

  // Explicit sprite tracking to prevent leaks
  private buildingSprites: Map<string, GameObjects.Sprite> = new Map();
  private buildingTextureKeys: Map<string, string> = new Map();
  private itemSprites: Map<string, GameObjects.Sprite> = new Map();
  private itemTextureKeys: Map<string, string> = new Map();

  // Terrain/edge/deposit/diorama tracking for tilemap rendering
  private dioramaGraphics: GameObjects.Graphics | null = null;
  private terrainObjects: GameObjects.Image[] = [];
  private edgeObjects: Map<string, GameObjects.Image> = new Map();
  private depositSprites: Map<string, GameObjects.Sprite> = new Map();
  private depositStageCache: Map<string, DepositStage> = new Map();
  private depositTextureKeys: Map<string, string> = new Map();
  private depositCoords: Array<{ x: number; y: number }> = [];
  private depositCoordsCached = false;
  private waterCoords: Array<{
    x: number;
    y: number;
    image: GameObjects.Image;
    baseVariant: number;
    lastVariant: number;
  }> = [];
  private waterRippleElapsedMs = 0;
  private waterRippleStep = 0;

  // Status overlay tracking for faulted buildings and depleted deposits
  private faultOverlays: Map<string, GameObjects.Graphics> = new Map();
  private depletedOverlays: Map<string, GameObjects.Graphics> = new Map();
  private itemShadows: Map<string, GameObjects.Sprite> = new Map();
  private statusOverlays: Map<string, GameObjects.Graphics> = new Map();
  private coreGlowGraphics: GameObjects.Graphics | null = null;
  private visualAnimPhase: VisualAnimPhaseMap = new Map();
  private lastAnimWorldTick = -1;

  // Pooled particle emitter (smelter smoke, coal_generator steam, hub delivery sparkles, placement effects)
  private particlePool: ParticlePool | null = null;
  // Placement & AI batch construction effects controller
  private placementEffects: PlacementEffectsController = new PlacementEffectsController({ playSfx });
  private hologramGraphics: GameObjects.Graphics | null = null;
  private lastUpdateCallMs = -1;
  private lastHologramRenderMs = -1;
  // 2-regime belt item visual tracker (queuing, full-belt discharge handoffs)
  private beltVisualTracker: BeltVisualTracker = new BeltVisualTracker();

  // Audio edge-trigger caches (reset on setContext to prevent reset SFX misfires)
  private audioCacheInitialized = false;
  private lastDeliveredTotal = 0;
  private lastUnlockedTechCount = 0;
  private lastFaultedIds: Set<string> = new Set();

  // Placement ghost preview
  private placementGhost: PlacementGhost | null = null;
  // Belt drag & demolish rect preview
  private beltDragPreview: BeltDragPreview | null = null;
  // Mode overlay (grid, hover, selection frames, WebMCP AI highlight)
  private modeOverlay: ModeOverlay | null = null;
  // Touch controls for multi-touch gestures
  private touchControls: TouchControls | null = null;

  constructor() {
    super("FactoryScene");
  }

  init(): void {
    if (!this.cameras) {
      throw new Error("Camera system not initialized");
    }
  }

  /**
   * Bind the active world state and input state for this scene.
   * Resets particle & audio edge-trigger caches so world resets never misfire SFX or stale particles.
   */
  setContext(world: WorldState, inputState: InputState): void {
    this.world = world;
    this.inputState = inputState;
    this.depositCoords = [];
    this.depositCoordsCached = false;
    this.waterCoords = [];
    this.waterRippleElapsedMs = 0;
    this.waterRippleStep = 0;
    this.visualAnimPhase.clear();
    this.lastAnimWorldTick = -1;
    this.lastUpdateCallMs = -1;
    this.lastHologramRenderMs = -1;
    this.particlePool?.reset();
    this.beltVisualTracker.reset();
    this.placementEffects.reset();
    this.hologramGraphics?.clear?.();
    this.hologramGraphics?.setVisible?.(false);
    this.coreGlowGraphics?.clear?.();
    this.coreGlowGraphics?.setVisible?.(false);
    this.modeOverlay?.setWorld(world);
    this.syncAudioEdgeCache(world);
  }

  /**
   * Tag the next syncWorld() diff as originating from manual input or WebMCP AI.
   */
  markNextSyncEffectSource(source: "manual" | "ai"): void {
    this.placementEffects.markNextSyncEffectSource(source);
  }

  /**
   * Return the PlacementEffectsController instance for testing/inspection.
   */
  getPlacementEffects(): PlacementEffectsController {
    return this.placementEffects;
  }

  private syncAudioEdgeCache(world: WorldState): void {
    this.lastDeliveredTotal = Object.values(world.delivered).reduce(
      (sum, count) => sum + (count ?? 0),
      0
    );
    this.lastUnlockedTechCount = world.unlockedTechs.length;
    this.lastFaultedIds = new Set(
      Object.values(world.buildings)
        .filter((b) => b.faulted)
        .map((b) => b.id)
    );
    this.audioCacheInitialized = true;
  }

  /**
   * Toggle X-Ray mode (semi-transparent tall buildings so hidden belts/ports are visible).
   */
  toggleXRay(): boolean {
    this.xRayEnabled = !this.xRayEnabled;
    if (this.world) {
      this.syncWorld(this.world);
    }
    this.events?.emit?.("xRayChanged", this.xRayEnabled);
    return this.xRayEnabled;
  }

  /**
   * Explicitly set X-Ray mode on or off.
   */
  setXRayMode(enabled: boolean): void {
    if (this.xRayEnabled === enabled) return;
    this.xRayEnabled = enabled;
    if (this.world) {
      this.syncWorld(this.world);
    }
    this.events?.emit?.("xRayChanged", this.xRayEnabled);
  }

  /**
   * Return whether X-Ray transparency mode is currently active.
   */
  isXRayEnabled(): boolean {
    return this.xRayEnabled;
  }

  /**
   * Highlight a tile or rectangular region for WebMCP AI target feedback.
   */
  highlightWebMcpTarget(
    x: number,
    y: number,
    width: number = 1,
    height: number = 1
  ): void {
    if (width === 1 && height === 1 && this.world) {
      const building = resolveBuildingAt(this.world, x, y);
      if (building) {
        const fp = getBuildingFootprint(building.type, building.variantId);
        if (fp.width > 1 || fp.height > 1) {
          this.modeOverlay?.highlightRect(building.x, building.y, fp.width, fp.height);
          return;
        }
      }
    }
    this.modeOverlay?.highlightRect(x, y, width, height);
  }

  /**
   * Return the scene's ModeOverlay controller if initialized.
   */
  getModeOverlay(): ModeOverlay | null {
    return this.modeOverlay;
  }

  /**
   * Register an optional callback invoked whenever scene input mutates the world.
   */
  setOnWorldMutatedCallback(callback: (() => void) | null): void {
    this.onWorldMutatedCallback = callback;
  }

  /**
   * Register an optional callback invoked whenever pointer moves across tiles or leaves canvas.
   */
  setOnTileHoverCallback(callback: ((info: TileHoverInfo | null) => void) | null): void {
    this.onTileHoverCallback = callback;
  }

  /**
   * Project a tile coordinate (tx, ty) through the main camera into #game-container CSS pixels.
   */
  getTileViewportPosition(tx: number, ty: number): { x: number; y: number } | null {
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return null;
    const camera = this.cameras?.main as
      | {
          scrollX: number;
          scrollY: number;
          width?: number;
          height?: number;
          zoom?: number;
        }
      | undefined;
    if (!camera) return null;

    const worldPos = tileToScreen(tx, ty);
    const zoom = camera.zoom || 1;
    const camW = camera.width ?? 0;
    const camH = camera.height ?? 0;
    const midX = camera.scrollX + camW * 0.5;
    const midY = camera.scrollY + camH * 0.5;

    let vx = (worldPos.x - midX) * zoom + camW * 0.5;
    let vy = (worldPos.y - midY) * zoom + camH * 0.5;

    const canvas = this.game?.canvas as
      | { getBoundingClientRect?: () => { width: number; height: number } }
      | undefined;
    if (canvas && typeof canvas.getBoundingClientRect === "function" && camW > 0 && camH > 0) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        vx *= rect.width / camW;
        vy *= rect.height / camH;
      }
    }

    return { x: vx, y: vy };
  }

  private buildTileHoverInfo(tx: number, ty: number): TileHoverInfo | null {
    if (!this.world || !Number.isInteger(tx) || !Number.isInteger(ty) || !inBounds(this.world, tx, ty)) {
      return null;
    }
    const tile = getTile(this.world, tx, ty);
    if (!tile) return null;

    const info: TileHoverInfo = {
      x: tx,
      y: ty,
      terrain: tile.terrain,
    };

    if (tile.deposit) {
      info.deposit = {
        material: tile.deposit.material,
        remaining: tile.deposit.remaining,
        initialAmount: tile.deposit.initialAmount,
      };
    }

    if (tile.buildingId) {
      const building = this.world.buildings[tile.buildingId];
      if (building) {
        const lvl = getBuildingUpgradeLevel(building);
        info.building = {
          type: building.type,
          ...(building.variantId && building.variantId !== "standard"
            ? { variantId: building.variantId }
            : {}),
          ...(lvl > 1 ? { upgradeLevel: lvl } : {}),
          direction: building.direction,
          recipeId: building.recipeId ?? null,
          faulted: building.faulted,
          blockedTicks: building.blockedTicks,
        };
      }
    }

    return info;
  }

  private emitTileHover(info: TileHoverInfo | null): void {
    this.events?.emit?.("tileHover", info);
    this.onTileHoverCallback?.(info);
  }

  private refreshModeOverlayDetails(): void {
    if (!this.modeOverlay) return;
    if (!this.world) {
      this.modeOverlay.setInspectionContext(null, null, null);
      return;
    }

    let inspectedBuilding: BuildingState | null = null;
    if (
      (this.inputState?.mode === "inspect" || this.inputState?.mode === "pan") &&
      this.inputState.inspectedCoord
    ) {
      const { x, y } = this.inputState.inspectedCoord;
      if (inBounds(this.world, x, y)) {
        const tile = getTile(this.world, x, y);
        if (tile?.buildingId) {
          inspectedBuilding = this.world.buildings[tile.buildingId] ?? null;
        }
      }
    }

    let hoveredBuilding: BuildingState | null = null;
    if (this.lastHoveredTile && inBounds(this.world, this.lastHoveredTile.x, this.lastHoveredTile.y)) {
      const tile = getTile(this.world, this.lastHoveredTile.x, this.lastHoveredTile.y);
      if (tile?.buildingId) {
        hoveredBuilding = this.world.buildings[tile.buildingId] ?? null;
      }
    }

    this.modeOverlay.setInspectionContext(this.world, inspectedBuilding, hoveredBuilding);
  }

  private emitWorldMutated(): void {
    this.events?.emit?.("worldMutated");
    this.onWorldMutatedCallback?.();
  }

  /**
   * Center camera on hub center in 2:1 isometric world coordinates.
   */
  centerCameraOnHub(): void {
    if (!this.cameras?.main) return;
    const camera = this.cameras.main;
    const hubOrigin = this.world?.hubOrigin ?? { x: 31, y: 31 };
    const pos = tileToScreen(hubOrigin.x + 0.5, hubOrigin.y + 0.5);
    camera.centerOn(pos.x, pos.y);
  }

  /**
   * Center camera on a specific tile in 2:1 isometric world coordinates.
   */
  centerCameraOnTile(tx: number, ty: number): void {
    if (!this.cameras?.main) return;
    const camera = this.cameras.main;
    const pos = tileToScreen(tx, ty);
    camera.centerOn(pos.x, pos.y);
  }

  /**
   * Zoom camera by a delta factor, clamped to [ZOOM_MIN, ZOOM_MAX].
   */
  zoomBy(delta: number): void {
    if (!this.cameras?.main) return;
    const camera = this.cameras.main;
    const newZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, camera.zoom + delta));
    camera.zoom = newZoom;
  }

  /**
   * Get the current camera viewport bounds in tile coordinates.
   * Projects camera.worldView 4 corners [TL, TR, BR, BL] via screenToTile,
   * preserving scrollX/scrollY/width/height/zoom fallback when worldView is absent.
   */
  getCameraViewport(): CameraViewportBounds {
    if (!this.cameras?.main) {
      return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
    }
    const camera = this.cameras.main as {
      scrollX: number;
      scrollY: number;
      width?: number;
      height?: number;
      zoom?: number;
      worldView?: {
        x: number;
        y: number;
        right: number;
        bottom: number;
        width: number;
        height: number;
      };
    };

    const wv = camera.worldView;
    let minWx: number;
    let minWy: number;
    let maxWx: number;
    let maxWy: number;

    if (
      wv &&
      Number.isFinite(wv.width) &&
      Number.isFinite(wv.height) &&
      wv.width > 0 &&
      wv.height > 0
    ) {
      minWx = wv.x;
      minWy = wv.y;
      maxWx = wv.right;
      maxWy = wv.bottom;
    } else {
      const zoom = camera.zoom || 1;
      minWx = camera.scrollX;
      minWy = camera.scrollY;
      maxWx = camera.scrollX + (camera.width || 0) / zoom;
      maxWy = camera.scrollY + (camera.height || 0) / zoom;
    }

    const tl = screenToTile(minWx, minWy);
    const tr = screenToTile(maxWx, minWy);
    const br = screenToTile(maxWx, maxWy);
    const bl = screenToTile(minWx, maxWy);
    const corners: [Point, Point, Point, Point] = [tl, tr, br, bl];

    const left = Math.min(tl.x, tr.x, br.x, bl.x);
    const right = Math.max(tl.x, tr.x, br.x, bl.x) + 1;
    const top = Math.min(tl.y, tr.y, br.y, bl.y);
    const bottom = Math.max(tl.y, tr.y, br.y, bl.y) + 1;

    return {
      left,
      right,
      top,
      bottom,
      width: right - left,
      height: bottom - top,
      corners,
    };
  }

  /**
   * Check if keyboard shortcuts should be blocked due to input focus.
   */
  private isInputFocused(): boolean {
    const activeEl = globalThis.document?.activeElement as
      | { tagName?: string; isContentEditable?: boolean }
      | null
      | undefined;
    if (!activeEl) return false;
    const tagName = activeEl.tagName?.toUpperCase();
    return (
      tagName === "INPUT" ||
      tagName === "TEXTAREA" ||
      tagName === "SELECT" ||
      Boolean(activeEl.isContentEditable)
    );
  }

  create(): void {
    // Register all procedural isometric textures
    registerAllTextures(this);

    // Render 64x64 isometric terrain tilemap & SW/SE diorama rim
    this.renderTerrainTilemap();

    // Setup camera controls
    this.setupCameraControls();

    // Setup keyboard shortcuts
    this.setupKeyboardControls();

    // Initialize placement ghost
    this.placementGhost = new PlacementGhost(this);
    // Initialize belt drag & demolish rect preview
    this.beltDragPreview = new BeltDragPreview(this);
    // Initialize mode overlay
    this.modeOverlay = new ModeOverlay(this);
    this.modeOverlay.setWorld(this.world);
    // Initialize particle pool & placement effects
    this.particlePool = new ParticlePool(this);
    this.placementEffects.setParticlePool(this.particlePool);
    this.placementEffects.reset();
    if (typeof this.add?.graphics === "function") {
      this.hologramGraphics = this.add.graphics();
      this.hologramGraphics.setDepth?.(GHOST_DEPTH + 2);
      this.hologramGraphics.setVisible?.(false);
      this.coreGlowGraphics = this.add.graphics();
      this.coreGlowGraphics.setDepth?.(OVERLAY_DEPTH - 50);
      this.coreGlowGraphics.setVisible?.(false);
    }
    // Initialize touch controls
    this.touchControls = new TouchControls(this);
    this.touchControls.enable(this);

    // Set up touch gesture callbacks
    this.touchControls.setGestureCallback((type, value) => {
      if (type === "zoom") {
        this.cameras.main.zoom = value;
      } else if (type === "pan") {
        if (value === 0) {
          // Tap handled by pointerup in setupCameraControls
        }
      }
    });
    this.touchControls.setOnCancelInteractionCallback(() => {
      this.touchPhase = "MULTI_TOUCH_PINCH";
      this.activeTouchPointerId = null;
      this.cameraPanStart = null;
      this.lastMousePos = null;
      this.touchPendingStart = null;
      if (this.inputState?.isDraggingBelt) {
        cancelBeltDrag(this.inputState);
      }
      if (this.inputState?.isDraggingDemolish) {
        cancelDemolishDrag(this.inputState);
      }
      this.dragStartTile = null;
      this.beltDragPreview?.hide();
      this.placementGhost?.hide();
    });

    // Sync the initial world state now that Phaser is ready
    if (this.world) {
      this.syncAudioEdgeCache(this.world);
      this.syncWorld(this.world);
    }
  }

  /**
   * Render SW (y = height - 1) and SE (x = width - 1) SC2K diorama cut-away topsoil + bedrock rim.
   */
  private renderDioramaRim(width: number, height: number): void {
    if (typeof this.add?.graphics !== "function" || width <= 0 || height <= 0) return;

    const g = this.add.graphics();
    g.setDepth?.(DIORAMA_DEPTH);
    this.dioramaGraphics = g;

    const topsoilColor = parseHexColor(SC2K_PALETTE.topsoil);
    const topsoilShadeColor = parseHexColor(SC2K_PALETTE.topsoilShade);
    const bedrockColor = parseHexColor(SC2K_PALETTE.bedrock);
    const bedrockShadeColor = parseHexColor(SC2K_PALETTE.bedrockShade);
    const outlineColor = parseHexColor(SC2K_PALETTE.outline);

    const topsoilHeight = 10;
    const totalDepth = 28;

    const drawQuad = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      x3: number,
      y3: number,
      fillColor: number
    ) => {
      g.fillStyle(fillColor, 1);
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.lineTo(x2, y2);
      g.lineTo(x3, y3);
      g.closePath();
      g.fillPath?.();
    };

    // SW outer cut-away face (y = height - 1, Left -> Bottom vertex)
    const swY = height - 1;
    for (let x = 0; x < width; x++) {
      const { x: cx, y: cy } = tileToScreen(x, swY);
      const lx = cx - ISO_HALF_W;
      const ly = cy;
      const bx = cx;
      const by = cy + ISO_HALF_H;

      drawQuad(
        lx, ly,
        bx, by,
        bx, by + topsoilHeight,
        lx, ly + topsoilHeight,
        topsoilColor
      );
      drawQuad(
        lx, ly + topsoilHeight,
        bx, by + topsoilHeight,
        bx, by + totalDepth,
        lx, ly + totalDepth,
        bedrockColor
      );

      g.lineStyle(1, outlineColor, 0.9);
      g.beginPath();
      g.moveTo(lx, ly);
      g.lineTo(bx, by);
      g.moveTo(lx, ly + topsoilHeight);
      g.lineTo(bx, by + topsoilHeight);
      g.moveTo(lx, ly + totalDepth);
      g.lineTo(bx, by + totalDepth);
      if (x === 0) {
        g.moveTo(lx, ly);
        g.lineTo(lx, ly + totalDepth);
      }
      g.strokePath?.();
    }

    // SE outer cut-away face (x = width - 1, Bottom -> Right vertex)
    const seX = width - 1;
    for (let y = 0; y < height; y++) {
      const { x: cx, y: cy } = tileToScreen(seX, y);
      const bx = cx;
      const by = cy + ISO_HALF_H;
      const rx = cx + ISO_HALF_W;
      const ry = cy;

      drawQuad(
        bx, by,
        rx, ry,
        rx, ry + topsoilHeight,
        bx, by + topsoilHeight,
        topsoilShadeColor
      );
      drawQuad(
        bx, by + topsoilHeight,
        rx, ry + topsoilHeight,
        rx, ry + totalDepth,
        bx, by + totalDepth,
        bedrockShadeColor
      );

      g.lineStyle(1, outlineColor, 0.9);
      g.beginPath();
      g.moveTo(bx, by);
      g.lineTo(rx, ry);
      g.moveTo(bx, by + topsoilHeight);
      g.lineTo(rx, ry + topsoilHeight);
      g.moveTo(bx, by + totalDepth);
      g.lineTo(rx, ry + totalDepth);
      if (y === height - 1) {
        g.moveTo(bx, by);
        g.lineTo(bx, by + totalDepth);
      }
      if (y === 0) {
        g.moveTo(rx, ry);
        g.lineTo(rx, ry + totalDepth);
      }
      g.strokePath?.();
    }
  }

  /**
   * Render the 64x64 isometric terrain tilemap, edge overlays, ore deposits, and diorama rim.
   */
  renderTerrainTilemap(): void {
    if (!this.add) {
      return;
    }

    // Destroy previous diorama/terrain/edge/deposit objects to prevent leaks
    if (this.dioramaGraphics) {
      this.dioramaGraphics.destroy();
      this.dioramaGraphics = null;
    }
    for (const obj of this.terrainObjects) {
      obj.destroy();
    }
    this.terrainObjects = [];
    for (const edge of this.edgeObjects.values()) {
      edge.destroy();
    }
    this.edgeObjects.clear();
    for (const sprite of this.depositSprites.values()) {
      sprite.destroy();
    }
    this.depositSprites.clear();
    this.depositStageCache.clear();
    this.depositTextureKeys.clear();
    this.depositCoords = [];
    this.depositCoordsCached = false;
    this.waterCoords = [];
    this.waterRippleElapsedMs = 0;
    this.waterRippleStep = 0;

    const worldWidth = 64;
    const worldHeight = 64;

    if (this.world && this.world.tiles.length > 0) {
      this.renderDioramaRim(this.world.width, this.world.height);

      const terrainTypesGrid = this.world.tiles.map((row) =>
        row.map((t) => t.terrain)
      );

      for (let y = 0; y < this.world.height; y++) {
        for (let x = 0; x < this.world.width; x++) {
          const tile = this.world.tiles[y]?.[x];
          if (!tile) continue;

          const screenPos = tileToScreen(x, y);

          // Render base terrain with variant
          const variant = getTerrainVariant(x, y, this.world.seed, tile.terrain);
          const terrainKey = getTerrainTextureKey(tile.terrain, variant);
          const terrainObj = this.add.image(screenPos.x, screenPos.y, terrainKey);
          terrainObj.setOrigin?.(0.5, 0.5);
          terrainObj.setDepth?.(getTerrainDepth(x, y));
          this.terrainObjects.push(terrainObj);
          if (tile.terrain === "water") {
            this.waterCoords.push({
              x,
              y,
              image: terrainObj,
              baseVariant: variant,
              lastVariant: variant,
            });
          }

          // Compute and render edge overlays for water and rock
          const mask = computeExposedEdgeMask(terrainTypesGrid, x, y, tile.terrain);
          if (mask > 0) {
            let edgeKey = "";
            if (tile.terrain === "water") {
              edgeKey = getWaterEdgeTextureKey(mask);
            } else if (tile.terrain === "rock") {
              edgeKey = getRockEdgeTextureKey(mask);
            }
            if (edgeKey) {
              const edgeObj = this.add.image(screenPos.x, screenPos.y, edgeKey);
              edgeObj.setOrigin?.(0.5, 0.5);
              edgeObj.setDepth?.(getTerrainEdgeDepth(x, y));
              this.edgeObjects.set(`${edgeKey}_${x}_${y}`, edgeObj);
            }
          }

          // Render ore deposit with stage
          if (tile.deposit) {
            this.depositCoords.push({ x, y });
            const stage = getDepositStage(
              tile.deposit.remaining,
              tile.deposit.initialAmount
            );
            const depositKey = getDepositTextureKey(tile.deposit.material, 0, stage);
            const depositSprite = this.add.sprite(screenPos.x, screenPos.y, depositKey);
            depositSprite.setOrigin?.(0.5, 0.5);
            depositSprite.setDepth?.(getDepositDepth(x, y));
            const depositKeyWithPos = `${tile.deposit.material}_${x}_${y}`;
            this.depositSprites.set(depositKeyWithPos, depositSprite);
            this.depositStageCache.set(depositKeyWithPos, stage);
            this.depositTextureKeys.set(depositKeyWithPos, depositKey);
          }
        }
      }
      this.depositCoordsCached = true;
    } else {
      this.renderDioramaRim(worldWidth, worldHeight);
      // Fallback: render placeholder grass grid when world not yet bound
      for (let y = 0; y < worldHeight; y++) {
        for (let x = 0; x < worldWidth; x++) {
          const screenPos = tileToScreen(x, y);
          const terrainKey = getTerrainTextureKey("grass", 0);
          const img = this.add.image(screenPos.x, screenPos.y, terrainKey);
          img.setOrigin?.(0.5, 0.5);
          img.setDepth?.(getTerrainDepth(x, y));
          this.terrainObjects.push(img);
        }
      }
    }
  }

  private syncItemRenderObject(
    activeItemKeys: Set<string>,
    activeShadowKeys: Set<string>,
    spriteKey: string,
    material: MaterialId,
    itemPos: BeltItemScreenPos,
    basePosY: number,
    itemDepth: number,
    itemShadowDepth: number
  ): void {
    activeItemKeys.add(spriteKey);
    const itemKey = getItemTextureKey(material);
    const sortedDepth =
      itemDepth + (itemPos.y - (basePosY - BELT_SURFACE_Z)) * 0.01;

    const existingItemSprite = this.itemSprites.get(spriteKey);
    if (existingItemSprite) {
      existingItemSprite.setPosition(itemPos.x, itemPos.y);
      if (this.itemTextureKeys.get(spriteKey) !== itemKey) {
        existingItemSprite.setTexture(itemKey);
        this.itemTextureKeys.set(spriteKey, itemKey);
      }
      existingItemSprite.setScale(itemPos.scale);
      existingItemSprite.setDepth(sortedDepth);
      existingItemSprite.setOrigin?.(0.5, 0.5);
      existingItemSprite.setAlpha?.(itemPos.alpha);
    } else {
      const itemSprite = this.add.sprite(itemPos.x, itemPos.y, itemKey);
      itemSprite.setOrigin?.(0.5, 0.5);
      itemSprite.setScale(itemPos.scale);
      itemSprite.setDepth(sortedDepth);
      itemSprite.setAlpha?.(itemPos.alpha);
      this.itemSprites.set(spriteKey, itemSprite);
      this.itemTextureKeys.set(spriteKey, itemKey);
    }

    syncItemShadow(
      (sx, sy, tex) => this.add.sprite(sx, sy, tex),
      this.itemShadows,
      spriteKey,
      itemPos.x,
      itemPos.y,
      itemPos.scale,
      itemShadowDepth,
      itemPos.alpha
    );
    activeShadowKeys.add(spriteKey);
  }

  /**
   * Sync world state to isometric game objects using ID-based differential updates.
   */
  syncWorld(world: WorldState, subTickAlpha: number = 0): void {
    // Guard: if Phaser has not yet booted create(), this.add will be undefined
    if (!this.add) {
      return;
    }

    // Audio edge-trigger detection (deliver, unlock, fault)
    const totalDelivered = Object.values(world.delivered).reduce(
      (sum, count) => sum + (count ?? 0),
      0
    );
    const unlockedTechCount = world.unlockedTechs.length;
    const currentFaultedIds = new Set<string>();
    let newlyFaulted = false;
    let hasUndergroundBelt = false;
    for (const id in world.buildings) {
      const building = world.buildings[id];
      if (!building) continue;
      if (building.type === "underground_belt") {
        hasUndergroundBelt = true;
      }
      if (building.faulted) {
        currentFaultedIds.add(building.id);
        if (this.audioCacheInitialized && !this.lastFaultedIds.has(building.id)) {
          newlyFaulted = true;
        }
      }
    }

    if (!this.audioCacheInitialized) {
      this.lastDeliveredTotal = totalDelivered;
      this.lastUnlockedTechCount = unlockedTechCount;
      this.lastFaultedIds = currentFaultedIds;
      this.audioCacheInitialized = true;
    } else {
      if (totalDelivered > this.lastDeliveredTotal) {
        playSfx("deliver");
      }
      if (unlockedTechCount > this.lastUnlockedTechCount) {
        playSfx("unlock");
      }
      if (newlyFaulted) {
        playSfx("fault");
      }
      this.lastDeliveredTotal = totalDelivered;
      this.lastUnlockedTechCount = unlockedTechCount;
      this.lastFaultedIds = currentFaultedIds;
    }

    const activeBuildingIds = new Set<string>();
    const activeItemKeys = new Set<string>();
    const activeShadowKeys = new Set<string>();
    const activeDepletedKeys = new Set<string>();

    const createGraphics = () => this.add.graphics();
    if (!this.particlePool) {
      this.particlePool = new ParticlePool(this);
    }
    this.placementEffects.setParticlePool(this.particlePool);
    const nowMs = Date.now();
    this.placementEffects.sync(world, nowMs);

    this.modeOverlay?.setWorld(world);

    let animTickDelta = 0;
    if (this.lastAnimWorldTick < 0 || world.tick < this.lastAnimWorldTick) {
      this.visualAnimPhase.clear();
    } else {
      animTickDelta = world.tick - this.lastAnimWorldTick;
    }
    advanceVisualAnimPhases(this.visualAnimPhase, world, animTickDelta);
    this.lastAnimWorldTick = world.tick;

    const undergroundPairs = hasUndergroundBelt
      ? findUndergroundPairs(world)
      : new Map<string, { exit: BuildingState; step: number }>();
    const exitToInPair = new Map<string, { inBelt: BuildingState; step: number }>();
    if (hasUndergroundBelt) {
      for (const [inId, pair] of undergroundPairs.entries()) {
        const inBelt = world.buildings[inId];
        if (inBelt) {
          exitToInPair.set(pair.exit.id, { inBelt, step: pair.step });
        }
      }
    }
    this.beltVisualTracker.sync(world, subTickAlpha, undergroundPairs);

    for (const id in world.buildings) {
      const building = world.buildings[id];
      if (!building) continue;
      activeBuildingIds.add(building.id);

      const fp = getBuildingFootprint(building.type, building.variantId);
      const isMultiTile = fp.width > 1 || fp.height > 1;
      const phase = this.visualAnimPhase.get(building.id);
      const frame = computeBuildingAnimFrame(building, world, phase);
      const beltCurve =
        building.type === "belt" ? computeBeltCurve(world, building) : "straight";

      const beltVariant = building.type === "belt" ? beltCurve : undefined;
      const ugMode =
        building.type === "underground_belt"
          ? (building.undergroundMode ?? "in")
          : undefined;
      const keyExtra: BuildingKeyExtra | undefined =
        building.type === "hub"
          ? { hubStage: getHubEvolutionStage(world) }
          : building.type === "coal_generator" && building.variantId === "steam_turbine"
            ? { inland: !isSteamTurbineLakeside(world, building) }
            : undefined;

      const key = getBuildingTextureKey(
        building.type,
        building.direction,
        frame,
        beltVariant,
        ugMode,
        building.faulted,
        building.variantId,
        keyExtra
      );

      const screenPos = tileToScreen(
        building.x + (fp.width - 1) * 0.5,
        building.y + (fp.height - 1) * 0.5
      );
      const posX = screenPos.x;
      const posY = screenPos.y;

      const depth =
        building.type === "belt" || building.type === "underground_belt"
          ? getFloorLogisticsDepth(building.x, building.y)
          : getMultiTileBuildingDepth(building.x, building.y, fp.width, fp.height);

      const alpha = getBuildingDisplayAlpha(
        building.type,
        this.xRayEnabled,
        building.variantId
      );
      const override = this.placementEffects.getBuildingOverride(building.id, nowMs);
      const finalPosY = posY + (override?.offsetY ?? 0);
      const finalAlpha = override ? alpha * override.alpha : alpha;
      const scaleX = override?.scaleX ?? 1;
      const scaleY = override?.scaleY ?? 1;
      const effectiveTint =
        override?.tint !== undefined ? override.tint : getBuildingHeatTint(building);

      const existingSprite = this.buildingSprites.get(building.id);
      if (existingSprite) {
        if (this.buildingTextureKeys.get(building.id) !== key) {
          existingSprite.setTexture(key);
          this.buildingTextureKeys.set(building.id, key);
        }
        existingSprite.setPosition(posX, finalPosY);
        existingSprite.setDepth(depth);
        existingSprite.setAlpha?.(finalAlpha);
        existingSprite.setScale?.(scaleX, scaleY);
        if (effectiveTint !== undefined) {
          existingSprite.setTint?.(effectiveTint);
        } else {
          existingSprite.clearTint?.();
        }
      } else {
        const sprite = this.add.sprite(posX, finalPosY, key);
        sprite.setOrigin?.(0.5, 0.75);
        sprite.setDepth(depth);
        sprite.setAlpha?.(finalAlpha);
        sprite.setScale?.(scaleX, scaleY);
        if (effectiveTint !== undefined) {
          sprite.setTint?.(effectiveTint);
        } else {
          sprite.clearTint?.();
        }
        this.buildingSprites.set(building.id, sprite);
        this.buildingTextureKeys.set(building.id, key);
      }

      // Sync fault & status overlays
      syncFaultOverlay(
        createGraphics,
        this.faultOverlays,
        building,
        posX,
        posY,
        isMultiTile,
        world.tick
      );
      const isUnpairedUnderground =
        building.type === "underground_belt" &&
        ((building.undergroundMode ?? "in") === "in"
          ? !undergroundPairs.has(building.id)
          : !exitToInPair.has(building.id));
      syncBuildingStatusOverlay(
        createGraphics,
        this.statusOverlays,
        building,
        posX,
        posY,
        { isUnpairedUnderground }
      );

      // Sync belt items and shadows
      const itemDepth = getItemDepth(building.x, building.y);
      const itemShadowDepth = getItemShadowDepth(building.x, building.y);

      if (building.type === "underground_belt") {
        const ugMode = building.undergroundMode ?? "in";

        for (let i = 0; i < building.beltItems.length; i++) {
          const item = building.beltItems[i]!;
          const overrideU = this.beltVisualTracker.getSlotU(building.id, i);
          const itemPos =
            ugMode === "out"
              ? computeUndergroundExitItemPosition(
                  building,
                  item,
                  i,
                  building.beltItems.length,
                  world.tick,
                  subTickAlpha,
                  overrideU
                )
              : computeUndergroundEntryItemPosition(
                  building,
                  item,
                  i,
                  building.beltItems.length,
                  world.tick,
                  subTickAlpha,
                  overrideU
                );
          this.syncItemRenderObject(
            activeItemKeys,
            activeShadowKeys,
            `${building.id}_item_${i}`,
            item.material,
            itemPos,
            posY,
            itemDepth,
            itemShadowDepth
          );
        }

        if (ugMode === "in" && building.undergroundTransit) {
          const pair = undergroundPairs.get(building.id);
          const transitDuration = pair
            ? getUndergroundTransitTicks(building, pair.step)
            : getBeltMoveInterval(building);
          for (let idx = 0; idx < building.undergroundTransit.length; idx++) {
            const transit = building.undergroundTransit[idx]!;
            const divePos = computeUndergroundDivePosition(
              building,
              transit.readyAtTick,
              transitDuration,
              world.tick,
              subTickAlpha
            );
            if (divePos) {
              this.syncItemRenderObject(
                activeItemKeys,
                activeShadowKeys,
                `${building.id}_ug_in_${idx}`,
                transit.material,
                divePos,
                posY,
                itemDepth,
                itemShadowDepth
              );
            }
          }
        } else if (ugMode === "out") {
          const inInfo = exitToInPair.get(building.id);
          const transitList = inInfo?.inBelt.undergroundTransit;
          if (transitList) {
            for (let idx = 0; idx < transitList.length; idx++) {
              const transit = transitList[idx]!;
              const emergePos = computeUndergroundEmergePosition(
                building,
                transit.readyAtTick,
                world.tick,
                subTickAlpha
              );
              if (emergePos) {
                this.syncItemRenderObject(
                  activeItemKeys,
                  activeShadowKeys,
                  `${building.id}_ug_out_${idx}`,
                  transit.material,
                  emergePos,
                  posY,
                  itemDepth,
                  itemShadowDepth
                );
              }
            }
          }
        }
      } else {
        for (let i = 0; i < building.beltItems.length; i++) {
          const item = building.beltItems[i]!;
          const overrideU = this.beltVisualTracker.getSlotU(building.id, i);
          const itemPos = computeBeltItemPosition(
            building,
            item,
            i,
            building.beltItems.length,
            world.tick,
            beltCurve,
            subTickAlpha,
            overrideU
          );
          this.syncItemRenderObject(
            activeItemKeys,
            activeShadowKeys,
            `${building.id}_item_${i}`,
            item.material,
            itemPos,
            posY,
            itemDepth,
            itemShadowDepth
          );
        }
      }
    }

    // Sync depleted overlays & deposit sprite textures via depositCoords cache
    const syncDepositAt = (x: number, y: number): void => {
      const tile = world.tiles[y]?.[x];
      if (!tile || !tile.deposit) return;

      const depletedKey = `depleted_${x}_${y}`;
      syncDepletedOverlay(
        createGraphics,
        this.depletedOverlays,
        depletedKey,
        x,
        y,
        tile.deposit.remaining <= 0
      );

      if (tile.deposit.remaining <= 0) {
        activeDepletedKeys.add(depletedKey);
      }

      const depositKeyWithPos = `${tile.deposit.material}_${x}_${y}`;
      const newStage = getDepositStage(
        tile.deposit.remaining,
        tile.deposit.initialAmount
      );
      const cachedStage = this.depositStageCache.get(depositKeyWithPos);

      if (cachedStage !== newStage) {
        const sprite = this.depositSprites.get(depositKeyWithPos);
        if (sprite) {
          const newTextureKey = getDepositTextureKey(
            tile.deposit.material,
            0,
            newStage
          );
          if (this.depositTextureKeys.get(depositKeyWithPos) !== newTextureKey) {
            sprite.setTexture(newTextureKey);
            this.depositTextureKeys.set(depositKeyWithPos, newTextureKey);
          }
          this.depositStageCache.set(depositKeyWithPos, newStage);
        }
      }
    };

    if (this.depositCoordsCached) {
      for (const { x, y } of this.depositCoords) {
        syncDepositAt(x, y);
      }
    } else {
      for (let y = 0; y < world.height; y++) {
        for (let x = 0; x < world.width; x++) {
          syncDepositAt(x, y);
        }
      }
    }

    // Destroy orphaned sprites & overlays
    for (const [id, sprite] of this.buildingSprites.entries()) {
      if (!activeBuildingIds.has(id)) {
        sprite.destroy();
        this.buildingSprites.delete(id);
        this.buildingTextureKeys.delete(id);
      }
    }
    for (const [key, sprite] of this.itemSprites.entries()) {
      if (!activeItemKeys.has(key)) {
        sprite.destroy();
        this.itemSprites.delete(key);
        this.itemTextureKeys.delete(key);
      }
    }
    for (const [key, shadow] of this.itemShadows.entries()) {
      if (!activeShadowKeys.has(key)) {
        shadow.destroy();
        this.itemShadows.delete(key);
      }
    }
    for (const [key, overlay] of this.faultOverlays.entries()) {
      if (!activeBuildingIds.has(key)) {
        overlay.destroy();
        this.faultOverlays.delete(key);
      }
    }
    for (const [key, overlay] of this.statusOverlays.entries()) {
      if (!activeBuildingIds.has(key)) {
        overlay.destroy();
        this.statusOverlays.delete(key);
      }
    }
    for (const [key, overlay] of this.depletedOverlays.entries()) {
      if (!activeDepletedKeys.has(key)) {
        overlay.destroy();
        this.depletedOverlays.delete(key);
      }
    }

    // Update pooled particles, shared 2px recipe core glow layer, plus standalone fallback for AI holograms / highlights
    if (!this.hologramGraphics && typeof this.add.graphics === "function") {
      this.hologramGraphics = this.add.graphics();
      this.hologramGraphics.setDepth?.(GHOST_DEPTH + 2);
    }
    if (!this.coreGlowGraphics && typeof this.add.graphics === "function") {
      this.coreGlowGraphics = this.add.graphics();
      this.coreGlowGraphics.setDepth?.(OVERLAY_DEPTH - 50);
    }
    renderRecipeCoreGlows(this.coreGlowGraphics, world, this.xRayEnabled);
    const needsStandaloneEffectsUpdate =
      this.lastUpdateCallMs < 0 ||
      nowMs < this.lastUpdateCallMs ||
      nowMs - this.lastUpdateCallMs > 100;
    if (needsStandaloneEffectsUpdate) {
      this.placementEffects.update(nowMs);
      this.placementEffects.renderHolograms(this.hologramGraphics, nowMs);
      this.modeOverlay?.updateHighlight(nowMs);
      this.lastHologramRenderMs = nowMs;
    }
    this.particlePool.emitForWorld(world);
    this.refreshModeOverlayDetails();
  }

  private attachRightDragSuppression(): void {
    if (
      typeof globalThis.window === "undefined" ||
      typeof globalThis.window.addEventListener !== "function"
    ) {
      return;
    }
    if (!this.activeContextMenuHandler) {
      const handler = (e: Event) => {
        e.preventDefault?.();
      };
      this.activeContextMenuHandler = handler;
      globalThis.window.addEventListener("contextmenu", handler);
    }
    if (!this.activeWindowBlurHandler) {
      const onBlur = () => {
        this.cameraPanStart = null;
        this.lastMousePos = null;
        this.rightMouseTrack = null;
        if (this.inputState?.isDraggingBelt) {
          cancelBeltDrag(this.inputState);
        }
        if (this.inputState?.isDraggingDemolish) {
          cancelDemolishDrag(this.inputState);
        }
        this.dragStartTile = null;
        this.beltDragPreview?.hide();
        this.detachRightDragSuppression();
      };
      this.activeWindowBlurHandler = onBlur;
      globalThis.window.addEventListener("blur", onBlur);
    }
  }

  private detachRightDragSuppression(): void {
    if (
      typeof globalThis.window === "undefined" ||
      typeof globalThis.window.removeEventListener !== "function"
    ) {
      return;
    }
    if (this.activeContextMenuHandler) {
      globalThis.window.removeEventListener("contextmenu", this.activeContextMenuHandler);
      this.activeContextMenuHandler = null;
    }
    if (this.activeWindowBlurHandler) {
      globalThis.window.removeEventListener("blur", this.activeWindowBlurHandler);
      this.activeWindowBlurHandler = null;
    }
  }

  private isTouchMultiLocked(): boolean {
    const tc = this.touchControls as {
      isMultiTouchLocked?: () => boolean;
      isMultiTouch?: () => boolean;
    } | null;
    if (!tc) return false;
    if (typeof tc.isMultiTouchLocked === "function") {
      return tc.isMultiTouchLocked();
    }
    return Boolean(tc.isMultiTouch?.());
  }

  private isCanvasPointer(pointer: Phaser.Input.Pointer): boolean {
    const canvas = this.game?.canvas;
    const downEl = (pointer as { downElement?: unknown }).downElement;
    return !(canvas && downEl && downEl !== canvas);
  }

  private matchesActiveTouchPointer(pointer: Phaser.Input.Pointer): boolean {
    if (
      this.activeTouchPointerId !== null &&
      pointer.id !== undefined &&
      pointer.id !== this.activeTouchPointerId
    ) {
      return false;
    }
    return true;
  }

  /**
   * Reset active drags/selection/build tool back to neutral inspect mode.
   */
  resetToNeutralInspect(): void {
    if (!this.inputState) return;
    cancelBeltDrag(this.inputState);
    cancelDemolishDrag(this.inputState);
    this.dragStartTile = null;
    this.beltDragPreview?.hide();

    this.inputState.mode = "inspect";
    this.inputState.selectedBuilding = null;
    this.inputState.eyedropPending = false;
    this.inputState.touchDragEnabled = false;
    this.inputState.inspectedCoord = null;

    this.placementGhost?.hide();
    this.modeOverlay?.setMode("inspect");
    this.modeOverlay?.setHoveredTile(null, null);
    this.modeOverlay?.setSelectedTile(null, null);
    this.refreshModeOverlayDetails();
    this.emitWorldMutated();
  }

  private refreshPlacementGhost(): void {
    if (!this.placementGhost || !this.inputState) return;
    if (
      this.inputState.mode === "place" &&
      this.inputState.selectedBuilding &&
      this.lastHoveredTile
    ) {
      const status = this.world
        ? getPlacementStatus(
            this.world,
            this.inputState,
            this.lastHoveredTile.x,
            this.lastHoveredTile.y
          ).status
        : "invalid";
      this.placementGhost.update(
        this.lastHoveredTile.x,
        this.lastHoveredTile.y,
        this.inputState.selectedBuilding,
        this.inputState.direction,
        status,
        {
          world: this.world ?? undefined,
          undergroundMode: this.inputState.selectedUndergroundMode,
          variantId: getSelectedVariant(this.inputState, this.inputState.selectedBuilding),
          upgradeLevel: getSelectedUpgradeLevel(this.inputState),
        }
      );
    } else {
      this.placementGhost.hide();
    }
  }

  private selectBuildingByHotkey(building: Exclude<BuildingType, "hub">): void {
    if (!this.inputState) return;
    cancelBeltDrag(this.inputState);
    cancelDemolishDrag(this.inputState);
    this.dragStartTile = null;
    this.beltDragPreview?.hide();

    this.inputState.mode = "place";
    this.inputState.selectedBuilding = building;
    if (building !== "belt") {
      this.inputState.touchDragEnabled = false;
    }

    if (building === "smelter") {
      const cur = this.inputState.selectedRecipe;
      if (!cur || RECIPE_CATALOG[cur]?.building !== "smelter") {
        this.inputState.selectedRecipe = "iron_plate";
      }
    } else if (building === "assembler") {
      const cur = this.inputState.selectedRecipe;
      if (!cur || RECIPE_CATALOG[cur]?.building !== "assembler") {
        this.inputState.selectedRecipe = "iron_gear";
      }
    }

    this.modeOverlay?.setMode("place");
    this.refreshPlacementGhost();
    this.refreshModeOverlayDetails();
    this.emitWorldMutated();
  }

  /**
   * Setup camera pan, zoom, and isometric pointer picking controls.
   */
  private setupCameraControls(): void {
    const camera = this.cameras.main;
    camera.setBounds(0, 0, ISO_WORLD_WIDTH, ISO_WORLD_HEIGHT);
    camera.setZoom(1);

    // Center camera on hub in 2:1 isometric coordinates
    const hubOrigin = this.world?.hubOrigin ?? { x: 31, y: 31 };
    const hubPos = tileToScreen(hubOrigin.x + 0.5, hubOrigin.y + 0.5);
    camera.centerOn(hubPos.x, hubPos.y);

    // Track mouse pan-mode drag start for threshold-based tap vs pan
    let mousePanStart: { x: number; y: number } | null = null;

    const executeSingleTileClick = (
      tileX: number,
      tileY: number,
      showGhostAfterEyedrop: boolean
    ): void => {
      if (!this.world || !this.inputState) {
        console.warn("FactoryScene: world or inputState not bound yet");
        return;
      }
      const prevMode = this.inputState.mode;
      const wasEyedrop = Boolean(this.inputState.eyedropPending);
      const result = handleTileClick(
        this.world,
        this.inputState,
        tileX,
        tileY
      );
      if (result.success) {
        const isUnchanged = Boolean(
          (result.changes as { unchanged?: boolean } | undefined)?.unchanged
        );
        if (isUnchanged) {
          return;
        }
        if (!wasEyedrop && prevMode === "place") {
          playSfx("place");
        } else if (!wasEyedrop && prevMode === "demolish") {
          const removedCount = Number(
            (result.changes as { removedCount?: number } | undefined)
              ?.removedCount ?? 0
          );
          if (removedCount > 0) {
            playSfx("demolish");
          }
        }
        if (
          this.inputState.mode === "inspect" &&
          this.modeOverlay &&
          this.inputState.inspectedCoord
        ) {
          this.modeOverlay.setMode("inspect");
          this.modeOverlay.setSelectedTile(
            this.inputState.inspectedCoord.x,
            this.inputState.inspectedCoord.y
          );
        } else if (wasEyedrop && this.inputState.mode === "place") {
          this.modeOverlay?.setMode("place");
          this.modeOverlay?.setHoveredTile(null, null);
          this.modeOverlay?.setSelectedTile(null, null);
          if (showGhostAfterEyedrop) {
            this.refreshPlacementGhost();
          } else {
            this.placementGhost?.hide();
          }
        }
        this.refreshModeOverlayDetails();
        this.emitWorldMutated();
      } else {
        this.events.emit("actionFailed", result.error);
      }
    };

    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (pointer.button === 1) {
        // Middle mouse button - immediate 1:1 camera pan
        this.cameraPanStart = { x: pointer.x, y: pointer.y };
        this.lastMousePos = { x: pointer.x, y: pointer.y };
      } else if (pointer.button === 2) {
        // Right mouse button - Shift+drag rect demolish, >6px drag pan, <=6px short click delete/cancel
        this.attachRightDragSuppression();
        const { x: tileX, y: tileY } = screenToTile(
          pointer.worldX,
          pointer.worldY
        );
        const shiftKey = Boolean(
          (pointer as { event?: { shiftKey?: boolean } }).event?.shiftKey
        );
        if (shiftKey && this.inputState) {
          cancelBeltDrag(this.inputState);
          this.dragStartTile = null;
          demolishDragStart(this.inputState, tileX, tileY);
          this.beltDragPreview?.showDemolishRect(
            computeDemolishRect(tileX, tileY, tileX, tileY)
          );
          this.rightMouseTrack = {
            startX: pointer.x,
            startY: pointer.y,
            tileX,
            tileY,
            isPanning: false,
            shiftKey: true,
          };
        } else {
          this.rightMouseTrack = {
            startX: pointer.x,
            startY: pointer.y,
            tileX,
            tileY,
            isPanning: false,
            shiftKey: false,
          };
        }
      } else if (pointer.button === 0) {
        const { x: tileX, y: tileY } = screenToTile(
          pointer.worldX,
          pointer.worldY
        );

        if (isTouchPointer(pointer)) {
          if (!this.isCanvasPointer(pointer)) {
            return;
          }
          // Suppress hover ghost during touch interactions
          this.placementGhost?.hide();

          if (this.isTouchMultiLocked()) {
            this.touchPhase = "MULTI_TOUCH_PINCH";
            this.activeTouchPointerId = null;
            this.cameraPanStart = null;
            this.lastMousePos = null;
            this.touchPendingStart = null;
            this.dragStartTile = null;
            if (this.inputState?.isDraggingBelt) {
              cancelBeltDrag(this.inputState);
            }
            if (this.inputState?.isDraggingDemolish) {
              cancelDemolishDrag(this.inputState);
            }
            this.beltDragPreview?.hide();
            return;
          }

          if (
            !this.inputState?.eyedropPending &&
            Boolean(this.inputState?.touchDragEnabled) &&
            this.inputState?.mode === "place" &&
            this.inputState.selectedBuilding === "belt"
          ) {
            this.touchPhase = "BELT_PAINT_DRAG";
            this.activeTouchPointerId = pointer.id ?? null;
            startBeltDrag(this.inputState, tileX, tileY);
            this.dragStartTile = { x: tileX, y: tileY };
            return;
          }

          if (
            !this.inputState?.eyedropPending &&
            Boolean(this.inputState?.touchDragEnabled) &&
            this.inputState?.mode === "demolish"
          ) {
            this.touchPhase = "DEMOLISH_DRAG";
            this.activeTouchPointerId = pointer.id ?? null;
            demolishDragStart(this.inputState, tileX, tileY);
            this.beltDragPreview?.showDemolishRect(
              computeDemolishRect(tileX, tileY, tileX, tileY)
            );
            return;
          }

          this.touchPhase = "TOUCH_PENDING";
          this.activeTouchPointerId = pointer.id ?? null;
          this.touchPendingStart = { x: pointer.x, y: pointer.y, tileX, tileY };
          return;
        }

        if (this.inputState?.mode === "pan") {
          mousePanStart = { x: pointer.x, y: pointer.y };
          return;
        }

        if (
          !this.inputState?.eyedropPending &&
          this.inputState?.mode === "place" &&
          this.inputState.selectedBuilding === "belt"
        ) {
          startBeltDrag(this.inputState, tileX, tileY);
          this.dragStartTile = { x: tileX, y: tileY };
        } else if (
          !this.inputState?.eyedropPending &&
          this.inputState?.mode === "demolish"
        ) {
          demolishDragStart(this.inputState, tileX, tileY);
          this.beltDragPreview?.showDemolishRect(
            computeDemolishRect(tileX, tileY, tileX, tileY)
          );
        } else {
          executeSingleTileClick(tileX, tileY, true);
        }
      }
    });

    this.input.on("pointermove", (pointer: Phaser.Input.Pointer) => {
      const touchInput = isTouchPointer(pointer);
      const multiLocked = this.isTouchMultiLocked();

      // Strict check: only auto-release mouse drags when buttons === 0 (never !pointer.buttons, since unit tests omit buttons)
      if (!touchInput && (pointer as { buttons?: number }).buttons === 0) {
        if (
          this.cameraPanStart ||
          this.lastMousePos ||
          this.rightMouseTrack ||
          mousePanStart ||
          this.inputState?.isDraggingBelt ||
          this.inputState?.isDraggingDemolish
        ) {
          this.cameraPanStart = null;
          this.lastMousePos = null;
          this.rightMouseTrack = null;
          mousePanStart = null;
          if (this.inputState?.isDraggingBelt) {
            cancelBeltDrag(this.inputState);
          }
          if (this.inputState?.isDraggingDemolish) {
            cancelDemolishDrag(this.inputState);
          }
          this.dragStartTile = null;
          this.beltDragPreview?.hide();
          this.detachRightDragSuppression();
        }
      }

      if (touchInput) {
        if (!this.isCanvasPointer(pointer)) {
          return;
        }
        this.placementGhost?.hide();

        if (multiLocked) {
          if (this.touchPhase !== "MULTI_TOUCH_PINCH") {
            this.touchPhase = "MULTI_TOUCH_PINCH";
            this.activeTouchPointerId = null;
            this.cameraPanStart = null;
            this.lastMousePos = null;
            this.touchPendingStart = null;
            this.dragStartTile = null;
            if (this.inputState?.isDraggingBelt) {
              cancelBeltDrag(this.inputState);
            }
            if (this.inputState?.isDraggingDemolish) {
              cancelDemolishDrag(this.inputState);
            }
            this.beltDragPreview?.hide();
          }
        } else {
          if (!this.matchesActiveTouchPointer(pointer)) {
            return;
          }
          if (this.touchPhase === "TOUCH_PENDING" && this.touchPendingStart) {
            const dx = pointer.x - this.touchPendingStart.x;
            const dy = pointer.y - this.touchPendingStart.y;
            if (Math.hypot(dx, dy) > TAP_THRESHOLD) {
              this.touchPhase = "SINGLE_PAN";
              this.cameraPanStart = { x: pointer.x, y: pointer.y };
              this.lastMousePos = { x: pointer.x, y: pointer.y };
              this.touchPendingStart = null;
            }
          }
        }
      } else {
        if (
          this.rightMouseTrack &&
          !this.rightMouseTrack.shiftKey &&
          !this.rightMouseTrack.isPanning
        ) {
          const rightDist = Math.hypot(
            pointer.x - this.rightMouseTrack.startX,
            pointer.y - this.rightMouseTrack.startY
          );
          if (rightDist > 6) {
            this.rightMouseTrack.isPanning = true;
            this.cameraPanStart = { x: pointer.x, y: pointer.y };
            this.lastMousePos = { x: pointer.x, y: pointer.y };
            if (this.inputState?.isDraggingBelt) {
              cancelBeltDrag(this.inputState);
              this.dragStartTile = null;
              this.beltDragPreview?.hide();
            }
          }
        }

        if (mousePanStart && this.inputState?.mode === "pan") {
          const dx = pointer.x - mousePanStart.x;
          const dy = pointer.y - mousePanStart.y;
          if (Math.hypot(dx, dy) > TAP_THRESHOLD) {
            this.cameraPanStart = { x: pointer.x, y: pointer.y };
            this.lastMousePos = { x: pointer.x, y: pointer.y };
            mousePanStart = null;
          }
        }
      }

      if (
        this.cameraPanStart &&
        this.lastMousePos &&
        !multiLocked &&
        this.touchPhase !== "MULTI_TOUCH_PINCH"
      ) {
        const dx = pointer.x - this.lastMousePos.x;
        const dy = pointer.y - this.lastMousePos.y;
        // 1:1 natural follow: move camera in opposite direction by dx / zoom
        camera.scrollX -= dx / camera.zoom;
        camera.scrollY -= dy / camera.zoom;
        this.lastMousePos = { x: pointer.x, y: pointer.y };
      }

      const { x: tileX, y: tileY } = screenToTile(
        pointer.worldX,
        pointer.worldY
      );
      this.lastHoveredTile = { x: tileX, y: tileY };
      if (!touchInput && Number.isFinite(pointer.worldX) && Number.isFinite(pointer.worldY)) {
        this.emitTileHover(this.buildTileHoverInfo(tileX, tileY));
      } else if (touchInput) {
        this.emitTileHover(null);
      }

      // Update placement ghost preview when in place mode (mouse only)
      if (touchInput) {
        this.placementGhost?.hide();
      } else {
        this.refreshPlacementGhost();
      }

      // Sync mode overlay mode and hover/selection highlights
      if (this.modeOverlay) {
        this.modeOverlay.setMode(this.inputState?.mode ?? "place");
        if (this.inputState?.mode === "demolish") {
          this.modeOverlay.setHoveredTile(tileX, tileY);
        } else if (this.inputState?.mode === "inspect") {
          this.modeOverlay.setHoveredTile(null, null);
          if (this.inputState.inspectedCoord) {
            this.modeOverlay.setSelectedTile(
              this.inputState.inspectedCoord.x,
              this.inputState.inspectedCoord.y
            );
          } else {
            this.modeOverlay.setSelectedTile(null, null);
          }
        } else {
          this.modeOverlay.setHoveredTile(null, null);
          this.modeOverlay.setSelectedTile(null, null);
        }
        this.refreshModeOverlayDetails();
      }

      if (multiLocked || this.touchPhase === "MULTI_TOUCH_PINCH") {
        this.beltDragPreview?.hide();
        return;
      }

      // Show belt L-path drag preview or rectangular demolish drag preview
      if (
        this.inputState?.isDraggingBelt &&
        this.beltDragPreview &&
        this.world &&
        this.dragStartTile
      ) {
        const pathResult = computeBeltPreviewPath(
          this.world,
          this.dragStartTile.x,
          this.dragStartTile.y,
          tileX,
          tileY,
          this.inputState
        );
        this.beltDragPreview.show(
          this.dragStartTile.x,
          this.dragStartTile.y,
          tileX,
          tileY,
          pathResult.path
        );
      } else if (
        this.inputState?.isDraggingDemolish &&
        this.beltDragPreview &&
        this.inputState.demolishStartX !== null &&
        this.inputState.demolishStartY !== null
      ) {
        const rect = computeDemolishRect(
          this.inputState.demolishStartX,
          this.inputState.demolishStartY,
          tileX,
          tileY
        );
        this.beltDragPreview.showDemolishRect(rect);
      } else if (this.beltDragPreview) {
        this.beltDragPreview.hide();
      }
    });

    const handlePointerUp = (pointer: Phaser.Input.Pointer, isOutside: boolean) => {
      if (pointer.button === 1) {
        this.cameraPanStart = null;
        this.lastMousePos = null;
      } else if (pointer.button === 2) {
        this.detachRightDragSuppression();
        const track = this.rightMouseTrack;
        this.rightMouseTrack = null;
        this.cameraPanStart = null;
        this.lastMousePos = null;

        if (track?.shiftKey) {
          if (this.inputState?.isDraggingDemolish) {
            if (!isOutside && this.world) {
              const { x: endTileX, y: endTileY } = screenToTile(
                pointer.worldX,
                pointer.worldY
              );
              const result = demolishDragEnd(
                this.world,
                this.inputState,
                endTileX,
                endTileY
              );
              if (result.success) {
                const removedCount = Number(
                  (result.changes as { removedCount?: number } | undefined)
                    ?.removedCount ?? 0
                );
                if (removedCount > 0) {
                  playSfx("demolish");
                }
                this.emitWorldMutated();
              } else {
                this.events.emit("actionFailed", result.error);
              }
            } else {
              cancelDemolishDrag(this.inputState);
            }
            this.beltDragPreview?.hide();
          }
          return;
        }

        if (track && !track.isPanning && !isOutside) {
          // Short right-click (<= 6px): 1) cancel active drag/eyedrop, 2) demolish non-hub 1x1, 3) resetToNeutralInspect
          if (
            this.inputState &&
            (this.inputState.isDraggingBelt ||
              this.inputState.isDraggingDemolish ||
              this.inputState.eyedropPending)
          ) {
            cancelBeltDrag(this.inputState);
            cancelDemolishDrag(this.inputState);
            this.inputState.eyedropPending = false;
            this.dragStartTile = null;
            this.beltDragPreview?.hide();
            this.emitWorldMutated();
            return;
          }

          const targetX = track.tileX;
          const targetY = track.tileY;
          if (this.world && inBounds(this.world, targetX, targetY)) {
            const tile = getTile(this.world, targetX, targetY);
            const existing = tile?.buildingId
              ? this.world.buildings[tile.buildingId]
              : undefined;
            if (
              tile?.buildingId &&
              !isHubTile(this.world, targetX, targetY) &&
              existing &&
              existing.type !== "hub"
            ) {
              const res = removeArea(this.world, {
                x: targetX,
                y: targetY,
                width: 1,
                height: 1,
              });
              if (res.success) {
                const removedCount = Number(
                  (res.changes as { removedCount?: number } | undefined)
                    ?.removedCount ?? 0
                );
                if (removedCount > 0) {
                  playSfx("demolish");
                }
                if (
                  this.inputState?.inspectedCoord &&
                  this.inputState.inspectedCoord.x === targetX &&
                  this.inputState.inspectedCoord.y === targetY
                ) {
                  this.inputState.inspectedCoord = null;
                  this.modeOverlay?.setSelectedTile(null, null);
                }
                this.refreshPlacementGhost();
                this.emitWorldMutated();
              }
              return;
            }
          }

          this.resetToNeutralInspect();
        }
      } else if (pointer.button === 0) {
        if (isTouchPointer(pointer)) {
          if (!this.isCanvasPointer(pointer)) {
            return;
          }
          this.placementGhost?.hide();

          if (this.touchPhase === "MULTI_TOUCH_PINCH") {
            if ((this.touchControls?.getCurrentPointers().length ?? 0) === 0) {
              this.touchPhase = "IDLE";
              this.activeTouchPointerId = null;
              this.cameraPanStart = null;
              this.lastMousePos = null;
              this.touchPendingStart = null;
            }
            return;
          }

          if (!this.matchesActiveTouchPointer(pointer)) {
            return;
          }

          if (this.touchPhase === "TOUCH_PENDING") {
            const pending = this.touchPendingStart;
            this.touchPendingStart = null;
            this.touchPhase = "IDLE";
            this.activeTouchPointerId = null;

            if (!isOutside && pending && this.world && this.inputState) {
              const dx = pointer.x - pending.x;
              const dy = pointer.y - pending.y;
              if (Math.hypot(dx, dy) <= TAP_THRESHOLD) {
                const { x: tileX, y: tileY } = screenToTile(
                  pointer.worldX,
                  pointer.worldY
                );
                executeSingleTileClick(tileX, tileY, false);
              }
            }
            return;
          }

          if (this.touchPhase === "SINGLE_PAN") {
            this.cameraPanStart = null;
            this.lastMousePos = null;
            this.touchPhase = "IDLE";
            this.activeTouchPointerId = null;
            return;
          }

          if (this.touchPhase === "BELT_PAINT_DRAG") {
            this.touchPhase = "IDLE";
            this.activeTouchPointerId = null;
            if (this.inputState?.isDraggingBelt && this.dragStartTile) {
              if (!isOutside && this.world) {
                const { x: endTileX, y: endTileY } = screenToTile(
                  pointer.worldX,
                  pointer.worldY
                );
                const result = endBeltDrag(
                  this.world,
                  this.inputState,
                  endTileX,
                  endTileY
                );
                if (result.success) {
                  playSfx("place");
                  this.emitWorldMutated();
                } else {
                  this.events.emit("actionFailed", result.error);
                }
              } else if (this.inputState) {
                cancelBeltDrag(this.inputState);
              }
            }
            this.beltDragPreview?.hide();
            this.dragStartTile = null;
            return;
          }

          if (this.touchPhase === "DEMOLISH_DRAG") {
            this.touchPhase = "IDLE";
            this.activeTouchPointerId = null;
            if (this.inputState?.isDraggingDemolish) {
              if (!isOutside && this.world) {
                const { x: endTileX, y: endTileY } = screenToTile(
                  pointer.worldX,
                  pointer.worldY
                );
                const result = demolishDragEnd(
                  this.world,
                  this.inputState,
                  endTileX,
                  endTileY
                );
                if (result.success) {
                  const removedCount = Number(
                    (result.changes as { removedCount?: number } | undefined)
                      ?.removedCount ?? 0
                  );
                  if (removedCount > 0) {
                    playSfx("demolish");
                  }
                  this.emitWorldMutated();
                } else {
                  this.events.emit("actionFailed", result.error);
                }
              } else if (this.inputState) {
                cancelDemolishDrag(this.inputState);
              }
            }
            this.beltDragPreview?.hide();
            return;
          }

          this.activeTouchPointerId = null;
          this.cameraPanStart = null;
          this.lastMousePos = null;
          this.touchPendingStart = null;
          return;
        }

        // Mouse pointerup (button 0)
        if (this.cameraPanStart && this.lastMousePos) {
          this.cameraPanStart = null;
          this.lastMousePos = null;
        }

        if (mousePanStart) {
          const start = mousePanStart;
          mousePanStart = null;
          if (
            !isOutside &&
            this.world &&
            this.inputState &&
            this.inputState.mode === "pan"
          ) {
            const dx = pointer.x - start.x;
            const dy = pointer.y - start.y;
            if (Math.hypot(dx, dy) <= TAP_THRESHOLD) {
              const { x: tileX, y: tileY } = screenToTile(
                pointer.worldX,
                pointer.worldY
              );
              const result = handleTileClick(
                this.world,
                this.inputState,
                tileX,
                tileY
              );
              if (result.success) {
                if (
                  (this.inputState.mode as string) === "inspect" &&
                  this.modeOverlay &&
                  this.inputState.inspectedCoord
                ) {
                  this.modeOverlay.setMode("inspect");
                  this.modeOverlay.setSelectedTile(
                    this.inputState.inspectedCoord.x,
                    this.inputState.inspectedCoord.y
                  );
                }
                this.emitWorldMutated();
              }
            }
          }
        }

        // Handle belt drag end
        if (this.inputState?.isDraggingBelt && this.dragStartTile) {
          if (!isOutside && this.world) {
            const { x: endTileX, y: endTileY } = screenToTile(
              pointer.worldX,
              pointer.worldY
            );
            const result = endBeltDrag(
              this.world,
              this.inputState,
              endTileX,
              endTileY
            );
            if (result.success) {
              playSfx("place");
              this.emitWorldMutated();
            } else {
              this.events.emit("actionFailed", result.error);
            }
          } else if (this.inputState) {
            cancelBeltDrag(this.inputState);
          }
          this.beltDragPreview?.hide();
          this.dragStartTile = null;
        }

        // Handle rectangular demolish drag end
        if (this.inputState?.isDraggingDemolish) {
          if (!isOutside && this.world) {
            const { x: endTileX, y: endTileY } = screenToTile(
              pointer.worldX,
              pointer.worldY
            );
            const result = demolishDragEnd(
              this.world,
              this.inputState,
              endTileX,
              endTileY
            );
            if (result.success) {
              const removedCount = Number(
                (result.changes as { removedCount?: number } | undefined)
                  ?.removedCount ?? 0
              );
              if (removedCount > 0) {
                playSfx("demolish");
              }
              this.emitWorldMutated();
            } else {
              this.events.emit("actionFailed", result.error);
            }
          } else if (this.inputState) {
            cancelDemolishDrag(this.inputState);
          }
          this.beltDragPreview?.hide();
        }
      }
    };

    this.input.on("pointerup", (pointer: Phaser.Input.Pointer) => {
      handlePointerUp(pointer, false);
    });

    this.input.on("pointerupoutside", (pointer: Phaser.Input.Pointer) => {
      handlePointerUp(pointer, true);
    });

    this.input.on("pointercancel", () => {
      this.cameraPanStart = null;
      this.lastMousePos = null;
      this.rightMouseTrack = null;
      this.touchPhase = "IDLE";
      this.activeTouchPointerId = null;
      this.touchPendingStart = null;
      mousePanStart = null;
      this.dragStartTile = null;
      if (this.inputState?.isDraggingBelt) {
        cancelBeltDrag(this.inputState);
      }
      if (this.inputState?.isDraggingDemolish) {
        cancelDemolishDrag(this.inputState);
      }
      this.beltDragPreview?.hide();
      this.detachRightDragSuppression();
    });

    const handlePointerLeaveCanvas = () => {
      this.lastHoveredTile = null;
      this.placementGhost?.hide();
      this.refreshModeOverlayDetails();
      this.emitTileHover(null);
    };
    this.input.on("gameout", handlePointerLeaveCanvas);
    const canvasEl = this.game?.canvas as
      | {
          addEventListener?: (type: string, fn: () => void) => void;
          removeEventListener?: (type: string, fn: () => void) => void;
        }
      | undefined;
    if (canvasEl && typeof canvasEl.addEventListener === "function") {
      this.activePointerLeaveHandler = handlePointerLeaveCanvas;
      canvasEl.addEventListener("pointerleave", handlePointerLeaveCanvas);
    }

    const cleanupSceneListeners = () => {
      this.cameraPanStart = null;
      this.lastMousePos = null;
      this.rightMouseTrack = null;
      this.touchPhase = "IDLE";
      this.activeTouchPointerId = null;
      this.touchPendingStart = null;
      this.detachRightDragSuppression();
      if (this.activePointerLeaveHandler) {
        const el = this.game?.canvas as
          | { removeEventListener?: (type: string, fn: () => void) => void }
          | undefined;
        el?.removeEventListener?.("pointerleave", this.activePointerLeaveHandler);
        this.activePointerLeaveHandler = null;
      }
    };
    this.events?.once?.("shutdown", cleanupSceneListeners);
    this.events?.once?.("destroy", cleanupSceneListeners);

    // Cursor-anchored multiplicative mouse wheel zoom
    this.input.on(
      "wheel",
      (
        pointer: Phaser.Input.Pointer,
        _gameObjects: unknown,
        _deltaX: number,
        deltaY: number
      ) => {
        if (deltaY === 0) return;
        const oldZoom = camera.zoom || 1;
        const factor = deltaY < 0 ? 1.12 : 1 / 1.12;
        const newZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, oldZoom * factor));
        if (newZoom === oldZoom) return;
        const cx = (camera.width || 0) * 0.5;
        const cy = (camera.height || 0) * 0.5;
        const px = pointer?.x ?? cx;
        const py = pointer?.y ?? cy;
        camera.zoom = newZoom;
        camera.scrollX += (px - cx) * (1 / oldZoom - 1 / newZoom);
        camera.scrollY += (py - cy) * (1 / oldZoom - 1 / newZoom);
      }
    );
  }

  /**
   * Setup keyboard controls (WASD/arrows, R, X, H, V, Q, Tab, I, Esc, 1-9/0).
   */
  private setupKeyboardControls(): void {
    const cursors = this.input.keyboard?.createCursorKeys();
    const wKey = this.input.keyboard?.addKey("W");
    const aKey = this.input.keyboard?.addKey("A");
    const sKey = this.input.keyboard?.addKey("S");
    const dKey = this.input.keyboard?.addKey("D");

    if (this.input.keyboard) {
      this.input.keyboard.on("keydown-R", (event?: { shiftKey?: boolean }) => {
        if (this.isInputFocused()) return;
        if (!this.inputState) return;
        const isCounterClockwise = Boolean(event?.shiftKey);
        if (this.inputState.mode === "place" && this.inputState.selectedBuilding) {
          this.inputState.direction = isCounterClockwise
            ? rotateCounterClockwise(this.inputState.direction)
            : rotateDirection(this.inputState.direction);
          playSfx("rotate");
          this.refreshPlacementGhost();
          this.emitWorldMutated();
        } else if (this.world) {
          const target = this.inputState.inspectedCoord ?? this.lastHoveredTile;
          if (!target || !inBounds(this.world, target.x, target.y)) return;
          if (isHubTile(this.world, target.x, target.y)) return;
          const tile = getTile(this.world, target.x, target.y);
          const building = tile?.buildingId
            ? this.world.buildings[tile.buildingId]
            : undefined;
          if (!building || building.type === "hub") return;
          const targetDir = isCounterClockwise
            ? rotateCounterClockwise(building.direction)
            : rotateDirection(building.direction);
          const res = rotateBuilding(this.world, {
            x: target.x,
            y: target.y,
            direction: targetDir,
          });
          if (res.success) {
            playSfx("rotate");
            this.refreshModeOverlayDetails();
            this.emitWorldMutated();
          }
        }
      });

      this.input.keyboard.on("keydown-X", () => {
        if (this.isInputFocused()) return;
        if (!this.inputState) return;
        cancelBeltDrag(this.inputState);
        cancelDemolishDrag(this.inputState);
        this.dragStartTile = null;
        this.beltDragPreview?.hide();

        this.inputState.mode = "demolish";
        this.inputState.touchDragEnabled = false;
        this.placementGhost?.hide();
        this.modeOverlay?.setMode("demolish");
        this.refreshModeOverlayDetails();
        this.emitWorldMutated();
      });

      this.input.keyboard.on("keydown-H", () => {
        if (this.isInputFocused()) return;
        this.centerCameraOnHub();
      });

      this.input.keyboard.on("keydown-V", () => {
        if (this.isInputFocused()) return;
        this.toggleXRay();
      });

      this.input.keyboard.on("keydown-Q", () => {
        if (this.isInputFocused()) return;
        if (!this.world || !this.inputState) return;
        if (
          !this.lastHoveredTile ||
          !inBounds(this.world, this.lastHoveredTile.x, this.lastHoveredTile.y)
        ) {
          this.resetToNeutralInspect();
          return;
        }
        const ok = eyedropAt(
          this.world,
          this.inputState,
          this.lastHoveredTile.x,
          this.lastHoveredTile.y
        );
        if (ok) {
          this.dragStartTile = null;
          this.beltDragPreview?.hide();
          this.modeOverlay?.setMode(this.inputState.mode);
          this.modeOverlay?.setHoveredTile(null, null);
          this.modeOverlay?.setSelectedTile(null, null);
          this.refreshPlacementGhost();
          this.refreshModeOverlayDetails();
          this.emitWorldMutated();
        } else {
          this.resetToNeutralInspect();
        }
      });

      this.input.keyboard.on(
        "keydown-TAB",
        (event?: { preventDefault?: () => void }) => {
          if (this.isInputFocused()) return;
          event?.preventDefault?.();
          if (!this.inputState) return;
          flipCornerFirst(this.inputState);
          if (
            this.inputState.isDraggingBelt &&
            this.beltDragPreview &&
            this.world &&
            this.dragStartTile &&
            this.lastHoveredTile
          ) {
            const pathResult = computeBeltPreviewPath(
              this.world,
              this.dragStartTile.x,
              this.dragStartTile.y,
              this.lastHoveredTile.x,
              this.lastHoveredTile.y,
              this.inputState
            );
            this.beltDragPreview.show(
              this.dragStartTile.x,
              this.dragStartTile.y,
              this.lastHoveredTile.x,
              this.lastHoveredTile.y,
              pathResult.path
            );
          }
        }
      );

      this.input.keyboard.on("keydown-I", () => {
        if (this.isInputFocused()) return;
        if (!this.inputState) return;
        cancelBeltDrag(this.inputState);
        cancelDemolishDrag(this.inputState);
        this.dragStartTile = null;
        this.beltDragPreview?.hide();

        this.inputState.mode = "inspect";
        this.inputState.eyedropPending = false;
        this.inputState.touchDragEnabled = false;
        this.placementGhost?.hide();
        this.modeOverlay?.setMode("inspect");
        if (this.inputState.inspectedCoord) {
          this.modeOverlay?.setSelectedTile(
            this.inputState.inspectedCoord.x,
            this.inputState.inspectedCoord.y
          );
        }
        this.refreshModeOverlayDetails();
        this.emitWorldMutated();
      });

      this.input.keyboard.on("keydown-U", () => {
        if (this.isInputFocused()) return;
        if (!this.world || !this.inputState) return;
        const targetCoord = this.inputState.inspectedCoord ?? this.lastHoveredTile;
        if (!targetCoord) return;
        const res = upgradeBuildingAt(this.world, targetCoord.x, targetCoord.y);
        if (res.success) {
          playSfx("unlock");
          this.syncWorld(this.world);
          this.refreshPlacementGhost();
          this.refreshModeOverlayDetails();
          if (this.lastHoveredTile) {
            this.emitTileHover(
              this.buildTileHoverInfo(this.lastHoveredTile.x, this.lastHoveredTile.y)
            );
          }
          this.emitWorldMutated();
          const toLevel = Number(
            (res.changes as { toLevel?: number } | undefined)?.toLevel ?? 2
          );
          this.events?.emit?.("buildingUpgraded", {
            x: targetCoord.x,
            y: targetCoord.y,
            toLevel,
          });
        } else {
          this.events?.emit?.("actionFailed", res.error);
        }
      });

      this.input.keyboard.on("keydown-ESC", () => {
        if (this.isInputFocused()) return;
        if (!this.inputState) return;
        cancelBeltDrag(this.inputState);
        cancelDemolishDrag(this.inputState);
        this.dragStartTile = null;
        this.beltDragPreview?.hide();
        if (
          this.inputState.mode === "place" ||
          this.inputState.mode === "demolish" ||
          this.inputState.mode === "pan" ||
          this.inputState.eyedropPending
        ) {
          this.resetToNeutralInspect();
        } else {
          this.placementGhost?.hide();
          this.emitWorldMutated();
        }
      });

      const handleDeleteSelected = () => {
        if (this.isInputFocused()) return;
        if (!this.world || !this.inputState?.inspectedCoord) return;
        const { x, y } = this.inputState.inspectedCoord;
        if (!inBounds(this.world, x, y) || isHubTile(this.world, x, y)) return;
        const tile = getTile(this.world, x, y);
        const building = tile?.buildingId
          ? this.world.buildings[tile.buildingId]
          : undefined;
        if (!building || building.type === "hub") return;
        const res = removeArea(this.world, { x, y, width: 1, height: 1 });
        if (res.success) {
          const removedCount = Number(
            (res.changes as { removedCount?: number } | undefined)?.removedCount ?? 0
          );
          if (removedCount > 0) {
            playSfx("demolish");
          }
          this.inputState.inspectedCoord = null;
          this.modeOverlay?.setSelectedTile(null, null);
          this.refreshPlacementGhost();
          this.refreshModeOverlayDetails();
          this.emitWorldMutated();
        }
      };
      this.input.keyboard.on("keydown-DELETE", handleDeleteSelected);
      this.input.keyboard.on("keydown-BACKSPACE", handleDeleteSelected);

      this.input.keyboard.on(
        "keydown-SPACE",
        (event?: { preventDefault?: () => void }) => {
          if (this.isInputFocused()) return;
          event?.preventDefault?.();
          this.events?.emit?.("togglePause");
        }
      );

      const numberKeys = [
        "ONE",
        "TWO",
        "THREE",
        "FOUR",
        "FIVE",
        "SIX",
        "SEVEN",
        "EIGHT",
        "NINE",
        "ZERO",
      ] as const;
      numberKeys.forEach((keyName, idx) => {
        const building = HOTKEY_BUILDINGS[idx];
        if (!building) return;
        this.input.keyboard?.on(`keydown-${keyName}`, () => {
          if (this.isInputFocused()) return;
          this.selectBuildingByHotkey(building);
        });
      });
    }

    // Camera movement with WASD / arrows (zoom-scaled)
    this.events.on("update", () => {
      if (this.isInputFocused()) return;
      const camera = this.cameras.main;
      const step = CAMERA_SPEED / (camera.zoom || 1);
      if (cursors?.left.isDown || aKey?.isDown) {
        camera.scrollX -= step;
      }
      if (cursors?.right.isDown || dKey?.isDown) {
        camera.scrollX += step;
      }
      if (cursors?.up.isDown || wKey?.isDown) {
        camera.scrollY -= step;
      }
      if (cursors?.down.isDown || sKey?.isDown) {
        camera.scrollY += step;
      }
    });
  }

  update(_time: number = 0, delta: number = 16.6667): void {
    const nowMs = Date.now();
    this.lastUpdateCallMs = nowMs;
    this.particlePool?.updateWallClock(delta);
    if (this.waterCoords.length > 0 && Number.isFinite(delta) && delta > 0) {
      this.waterRippleElapsedMs += delta;
      const step = Math.floor(this.waterRippleElapsedMs / 450);
      if (step !== this.waterRippleStep) {
        this.waterRippleStep = step;
        const count = TERRAIN_VARIANT_COUNTS.water;
        for (const entry of this.waterCoords) {
          const phase = (entry.x * 3 + entry.y * 5) % count;
          const nextVariant = (entry.baseVariant + step + phase) % count;
          if (nextVariant !== entry.lastVariant) {
            entry.image.setTexture?.(getTerrainTextureKey("water", nextVariant));
            entry.lastVariant = nextVariant;
          }
        }
      }
    }
    if (this.lastHologramRenderMs !== nowMs) {
      this.placementEffects.update(nowMs);
      this.placementEffects.renderHolograms(this.hologramGraphics, nowMs);
      this.modeOverlay?.updateHighlight(nowMs);
      this.lastHologramRenderMs = nowMs;
    }
    this.events.emit("update");
  }
}
