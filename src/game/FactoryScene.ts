// FactoryScene: Main Phaser scene for 2:1 isometric SC2K-style factory rendering and interaction
import { Scene, GameObjects } from "phaser";
import type { WorldState, BuildingType } from "../sim/types";
import type { InputState } from "./input";
import { RECIPE_CATALOG } from "../sim/catalog";
import { inBounds } from "../sim/world";
import { registerAllTextures } from "./textures";
import {
  getTerrainTextureKey,
  getDepositTextureKey,
  getTerrainVariant,
  getDepositStage,
  type DepositStage,
} from "./sprites/terrain";
import { getBuildingTextureKey, computeBeltCurve, type BuildingVariant } from "./sprites/buildings";
import { getItemTextureKey } from "./sprites/items";
import {
  computeBuildingAnimFrame,
  computeBeltItemPosition,
  getBuildingDisplayAlpha,
  ParticlePool,
  syncFaultOverlay,
  syncDepletedOverlay,
  syncBuildingStatusOverlay,
  syncItemShadow,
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
  computeBeltPreviewPath,
  canPlaceBuildingAt,
  cancelBeltDrag,
  flipCornerFirst,
  eyedropAt,
  demolishDragStart,
  demolishDragEnd,
  cancelDemolishDrag,
  computeDemolishRect,
} from "./input";
import {
  ISO_HALF_W,
  ISO_HALF_H,
  ISO_WORLD_WIDTH,
  ISO_WORLD_HEIGHT,
  DIORAMA_DEPTH,
  tileToScreen,
  screenToTile,
  getTerrainDepth,
  getTerrainEdgeDepth,
  getDepositDepth,
  getFloorLogisticsDepth,
  getItemShadowDepth,
  getItemDepth,
  getBuildingDepth,
  getHubDepth,
  type Point,
} from "./iso";
import { SC2K_PALETTE } from "./palette";
import { PlacementGhost, BeltDragPreview, ModeOverlay } from "./overlays";
import { TouchControls } from "./touchControls";
import { playSfx } from "./audio";

export const TILE_SIZE = 32;

// Re-export zoom constants for external use
export const ZOOM_MIN = 0.35;
export const ZOOM_MAX = 2.5;
export const ZOOM_SENSITIVITY = 0.1;

// Touch input thresholds
const TAP_THRESHOLD = 10;  // Max pixels moved to be considered a tap
const DRAG_THRESHOLD = 12; // Min pixels moved to be considered a drag (for touch placement)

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
  private world: WorldState | null = null;
  private inputState: InputState | null = null;
  private xRayEnabled = false;
  private onWorldMutatedCallback: (() => void) | null = null;

  // Explicit sprite tracking to prevent leaks
  private buildingSprites: Map<string, GameObjects.Sprite> = new Map();
  private itemSprites: Map<string, GameObjects.Sprite> = new Map();

  // Terrain/edge/deposit/diorama tracking for tilemap rendering
  private dioramaGraphics: GameObjects.Graphics | null = null;
  private terrainObjects: GameObjects.Image[] = [];
  private edgeObjects: Map<string, GameObjects.Image> = new Map();
  private depositSprites: Map<string, GameObjects.Sprite> = new Map();
  private depositStageCache: Map<string, DepositStage> = new Map();

  // Status overlay tracking for faulted buildings and depleted deposits
  private faultOverlays: Map<string, GameObjects.Graphics> = new Map();
  private depletedOverlays: Map<string, GameObjects.Graphics> = new Map();
  private itemShadows: Map<string, GameObjects.Graphics> = new Map();
  private statusOverlays: Map<string, GameObjects.Graphics> = new Map();

  // Pooled particle emitter (smelter smoke, coal_generator steam, hub delivery sparkles)
  private particlePool: ParticlePool | null = null;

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
    this.particlePool?.reset();
    this.syncAudioEdgeCache(world);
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
    const activeEl = globalThis.document?.activeElement;
    if (!activeEl) return false;
    const tagName = activeEl.tagName?.toUpperCase();
    return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT";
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
    // Initialize particle pool
    this.particlePool = new ParticlePool(this);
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
      if (this.inputState?.isDraggingBelt) {
        cancelBeltDrag(this.inputState);
      }
      if (this.inputState?.isDraggingDemolish) {
        cancelDemolishDrag(this.inputState);
      }
      this.dragStartTile = null;
      this.beltDragPreview?.hide();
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
          }
        }
      }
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

  /**
   * Sync world state to isometric game objects using ID-based differential updates.
   */
  syncWorld(world: WorldState): void {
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
    for (const building of Object.values(world.buildings)) {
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

    for (const building of Object.values(world.buildings)) {
      activeBuildingIds.add(building.id);

      const isHub = building.type === "hub";
      const frame = computeBuildingAnimFrame(building, world);
      const beltCurve =
        building.type === "belt" ? computeBeltCurve(world, building) : "straight";

      let variant: BuildingVariant | undefined;
      if (building.type === "belt") {
        variant = beltCurve;
      } else if (building.type === "underground_belt") {
        variant = building.undergroundMode ?? "in";
      }

      const baseKey = getBuildingTextureKey(
        building.type,
        building.direction,
        frame,
        variant
      );
      const key = `${baseKey}_${building.faulted ? "faulted" : "ok"}`;

      const screenPos = isHub
        ? tileToScreen(building.x + 0.5, building.y + 0.5)
        : tileToScreen(building.x, building.y);
      const posX = screenPos.x;
      const posY = screenPos.y;

      const depth = isHub
        ? getHubDepth(building.x, building.y)
        : building.type === "belt" || building.type === "underground_belt"
          ? getFloorLogisticsDepth(building.x, building.y)
          : getBuildingDepth(building.x, building.y);

      const alpha = getBuildingDisplayAlpha(building.type, this.xRayEnabled);

      const existingSprite = this.buildingSprites.get(building.id);
      if (existingSprite) {
        existingSprite.setTexture(key);
        existingSprite.setOrigin?.(0.5, 0.75);
        existingSprite.setPosition(posX, posY);
        existingSprite.setDepth(depth);
        existingSprite.setAlpha?.(alpha);
      } else {
        const sprite = this.add.sprite(posX, posY, key);
        sprite.setOrigin?.(0.5, 0.75);
        sprite.setDepth(depth);
        sprite.setAlpha?.(alpha);
        this.buildingSprites.set(building.id, sprite);
      }

      // Sync fault & status overlays
      syncFaultOverlay(
        createGraphics,
        this.faultOverlays,
        building,
        posX,
        posY,
        isHub,
        world.tick
      );
      syncBuildingStatusOverlay(
        createGraphics,
        this.statusOverlays,
        building,
        posX,
        posY
      );

      // Sync belt items and shadows
      const itemDepth = getItemDepth(building.x, building.y);
      const itemShadowDepth = getItemShadowDepth(building.x, building.y);

      for (let i = 0; i < building.beltItems.length; i++) {
        const item = building.beltItems[i]!;
        const spriteKey = `${building.id}_item_${i}`;
        activeItemKeys.add(spriteKey);

        const itemPos = computeBeltItemPosition(
          building,
          item,
          i,
          building.beltItems.length,
          world.tick,
          beltCurve
        );
        const itemKey = getItemTextureKey(item.material);

        const existingItemSprite = this.itemSprites.get(spriteKey);
        if (existingItemSprite) {
          existingItemSprite.setPosition(itemPos.x, itemPos.y);
          existingItemSprite.setTexture(itemKey);
          existingItemSprite.setScale(itemPos.scale);
          existingItemSprite.setDepth(itemDepth);
          existingItemSprite.setOrigin?.(0.5, 0.5);
        } else {
          const itemSprite = this.add.sprite(itemPos.x, itemPos.y, itemKey);
          itemSprite.setOrigin?.(0.5, 0.5);
          itemSprite.setScale(itemPos.scale);
          itemSprite.setDepth(itemDepth);
          this.itemSprites.set(spriteKey, itemSprite);
        }

        syncItemShadow(
          createGraphics,
          this.itemShadows,
          spriteKey,
          itemPos.x,
          itemPos.y,
          itemPos.scale,
          itemShadowDepth
        );
        activeShadowKeys.add(spriteKey);
      }
    }

    // Sync depleted overlays for all tiles
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const tile = world.tiles[y]?.[x];
        if (!tile || !tile.deposit) continue;

        const key = `depleted_${x}_${y}`;
        syncDepletedOverlay(
          createGraphics,
          this.depletedOverlays,
          key,
          x,
          y,
          tile.deposit.remaining <= 0
        );

        if (tile.deposit.remaining <= 0) {
          activeDepletedKeys.add(key);
        }
      }
    }

    // Update deposit sprite textures when stage changes
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const tile = world.tiles[y]?.[x];
        if (!tile || !tile.deposit) continue;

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
            sprite.setTexture(newTextureKey);
            this.depositStageCache.set(depositKeyWithPos, newStage);
          }
        }
      }
    }

    // Destroy orphaned sprites & overlays
    for (const [id, sprite] of this.buildingSprites.entries()) {
      if (!activeBuildingIds.has(id)) {
        sprite.destroy();
        this.buildingSprites.delete(id);
      }
    }
    for (const [key, sprite] of this.itemSprites.entries()) {
      if (!activeItemKeys.has(key)) {
        sprite.destroy();
        this.itemSprites.delete(key);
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

    // Update pooled particles & WebMCP highlight expiration
    if (!this.particlePool) {
      this.particlePool = new ParticlePool(this);
    }
    this.particlePool.emitForWorld(world);
    this.modeOverlay?.updateHighlight();
  }

  private refreshPlacementGhost(): void {
    if (!this.placementGhost || !this.inputState) return;
    if (
      this.inputState.mode === "place" &&
      this.inputState.selectedBuilding &&
      this.lastHoveredTile
    ) {
      const canPlace = this.world
        ? canPlaceBuildingAt(
            this.world,
            this.inputState,
            this.lastHoveredTile.x,
            this.lastHoveredTile.y
          ).success
        : false;
      this.placementGhost.update(
        this.lastHoveredTile.x,
        this.lastHoveredTile.y,
        this.inputState.selectedBuilding,
        this.inputState.direction,
        canPlace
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

    // Track touch drag state for threshold-based confirmation
    let touchDragStartPosition: { x: number; y: number } | null = null;
    let isTouchDragTracking = false;

    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (pointer.button === 1 || pointer.button === 2) {
        // Middle or right mouse button - start camera pan
        this.cameraPanStart = { x: pointer.x, y: pointer.y };
        this.lastMousePos = { x: pointer.x, y: pointer.y };
      } else if (pointer.button === 0) {
        const { x: tileX, y: tileY } = screenToTile(
          pointer.worldX,
          pointer.worldY
        );

        const isTouchInput =
          (pointer as { pointerType?: string }).pointerType === "touch";
        if (isTouchInput || this.inputState?.mode === "pan") {
          touchDragStartPosition = { x: pointer.x, y: pointer.y };
          isTouchDragTracking = true;

          if (this.inputState?.mode === "pan") {
            return;
          }
          if (
            this.inputState?.mode === "place" &&
            this.inputState.selectedBuilding !== "belt"
          ) {
            return;
          }
          if (this.inputState?.mode === "demolish") {
            return;
          }
          if (
            isTouchInput &&
            (this.inputState?.mode === "inspect" || this.inputState?.eyedropPending)
          ) {
            return;
          }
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
          if (!this.world || !this.inputState) {
            console.warn("FactoryScene: world or inputState not bound yet");
            return;
          }
          const prevMode = this.inputState.mode;
          const wasEyedrop = this.inputState.eyedropPending;
          const result = handleTileClick(
            this.world,
            this.inputState,
            tileX,
            tileY
          );
          if (result.success) {
            if (!wasEyedrop && prevMode === "place") {
              playSfx("place");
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
              this.refreshPlacementGhost();
            }
            this.emitWorldMutated();
          } else {
            this.events.emit("actionFailed", result.error);
          }
        }
      }
    });

    this.input.on("pointermove", (pointer: Phaser.Input.Pointer) => {
      if (this.cameraPanStart && this.lastMousePos) {
        const dx = pointer.x - this.lastMousePos.x;
        const dy = pointer.y - this.lastMousePos.y;
        // 1:1 natural follow: move camera in opposite direction by dx / zoom
        camera.scrollX -= dx / camera.zoom;
        camera.scrollY -= dy / camera.zoom;
        this.lastMousePos = { x: pointer.x, y: pointer.y };
      }

      if (isTouchDragTracking && touchDragStartPosition) {
        const dx = pointer.x - touchDragStartPosition.x;
        const dy = pointer.y - touchDragStartPosition.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        if (this.inputState?.mode === "pan" && distance > TAP_THRESHOLD) {
          this.cameraPanStart = { x: pointer.x, y: pointer.y };
          this.lastMousePos = { x: pointer.x, y: pointer.y };
          isTouchDragTracking = false;
        }

        const isTouchInput =
          (pointer as { pointerType?: string }).pointerType === "touch";
        if (isTouchInput && distance > DRAG_THRESHOLD) {
          this.cameraPanStart = { x: pointer.x, y: pointer.y };
          this.lastMousePos = { x: pointer.x, y: pointer.y };
          isTouchDragTracking = false;
          touchDragStartPosition = null;
        }
      }

      const { x: tileX, y: tileY } = screenToTile(
        pointer.worldX,
        pointer.worldY
      );
      this.lastHoveredTile = { x: tileX, y: tileY };

      // Update placement ghost preview when in place mode
      this.refreshPlacementGhost();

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

    this.input.on("pointerup", (pointer: Phaser.Input.Pointer) => {
      if (pointer.button === 1 || pointer.button === 2) {
        this.cameraPanStart = null;
        this.lastMousePos = null;
      } else if (pointer.button === 0) {
        if (this.cameraPanStart && this.lastMousePos) {
          this.cameraPanStart = null;
          this.lastMousePos = null;
        }

        // Handle tap detection for pan mode and touch placement/demolition
        if (
          isTouchDragTracking &&
          touchDragStartPosition &&
          !this.inputState?.isDraggingBelt &&
          !this.inputState?.isDraggingDemolish
        ) {
          const dx = pointer.x - touchDragStartPosition.x;
          const dy = pointer.y - touchDragStartPosition.y;
          const distance = Math.sqrt(dx * dx + dy * dy);

          if (distance <= TAP_THRESHOLD) {
            const { x: tileX, y: tileY } = screenToTile(
              pointer.worldX,
              pointer.worldY
            );

            if (this.world && this.inputState) {
              if (this.inputState.mode === "pan") {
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
              } else {
                const isTouchInput =
                  (pointer as { pointerType?: string }).pointerType === "touch";
                if (isTouchInput) {
                  if (
                    this.inputState.mode === "inspect" ||
                    this.inputState.eyedropPending
                  ) {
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
                      } else if ((this.inputState.mode as string) === "place") {
                        this.modeOverlay?.setMode("place");
                        this.modeOverlay?.setHoveredTile(null, null);
                        this.modeOverlay?.setSelectedTile(null, null);
                        this.refreshPlacementGhost();
                      }
                      this.emitWorldMutated();
                    } else {
                      this.events.emit("actionFailed", result.error);
                    }
                  } else if (
                    this.inputState.mode === "place" &&
                    this.inputState.selectedBuilding !== "belt"
                  ) {
                    const result = handleTileClick(
                      this.world,
                      this.inputState,
                      tileX,
                      tileY
                    );
                    if (result.success) {
                      playSfx("place");
                      this.emitWorldMutated();
                    } else {
                      this.events.emit("actionFailed", result.error);
                    }
                  } else if (this.inputState.mode === "demolish") {
                    const result = handleTileClick(
                      this.world,
                      this.inputState,
                      tileX,
                      tileY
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
                  }
                }
              }
            }
          }

          isTouchDragTracking = false;
          touchDragStartPosition = null;
        }

        // Handle belt drag end
        if (this.inputState?.isDraggingBelt && this.dragStartTile) {
          const { x: endTileX, y: endTileY } = screenToTile(
            pointer.worldX,
            pointer.worldY
          );

          if (this.world && this.inputState) {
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
          }
          this.beltDragPreview?.hide();
          this.dragStartTile = null;
        }

        // Handle rectangular demolish drag end
        if (this.inputState?.isDraggingDemolish) {
          const { x: endTileX, y: endTileY } = screenToTile(
            pointer.worldX,
            pointer.worldY
          );

          if (this.world && this.inputState) {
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
    });

    this.input.on("pointercancel", () => {
      this.cameraPanStart = null;
      this.lastMousePos = null;
      isTouchDragTracking = false;
      touchDragStartPosition = null;
      this.dragStartTile = null;
      if (this.inputState?.isDraggingBelt) {
        cancelBeltDrag(this.inputState);
      }
      if (this.inputState?.isDraggingDemolish) {
        cancelDemolishDrag(this.inputState);
      }
      this.beltDragPreview?.hide();
    });

    // Mouse wheel zoom
    this.input.on(
      "wheel",
      (
        _pointer: Phaser.Input.Pointer,
        _gameObjects: unknown,
        _deltaX: number,
        deltaY: number
      ) => {
        if (deltaY === 0) return;
        const currentZoom = camera.zoom;
        const newZoom = currentZoom - Math.sign(deltaY) * ZOOM_SENSITIVITY;
        camera.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, newZoom));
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
      this.input.keyboard.on("keydown-R", () => {
        if (this.isInputFocused()) return;
        if (!this.inputState) return;
        this.inputState.direction = rotateDirection(this.inputState.direction);
        playSfx("rotate");
        this.refreshPlacementGhost();
        this.emitWorldMutated();
      });

      this.input.keyboard.on("keydown-X", () => {
        if (this.isInputFocused()) return;
        if (!this.inputState) return;
        cancelBeltDrag(this.inputState);
        cancelDemolishDrag(this.inputState);
        this.dragStartTile = null;
        this.beltDragPreview?.hide();

        this.inputState.mode = "demolish";
        this.placementGhost?.hide();
        this.modeOverlay?.setMode("demolish");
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
        if (!this.world || !this.inputState || !this.lastHoveredTile) return;
        if (!inBounds(this.world, this.lastHoveredTile.x, this.lastHoveredTile.y)) {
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
          this.emitWorldMutated();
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

        this.inputState.mode =
          this.inputState.mode === "inspect" ? "place" : "inspect";
        this.placementGhost?.hide();
        this.modeOverlay?.setMode(this.inputState.mode);
        this.emitWorldMutated();
      });

      this.input.keyboard.on("keydown-ESC", () => {
        if (this.isInputFocused()) return;
        if (!this.inputState) return;
        cancelBeltDrag(this.inputState);
        cancelDemolishDrag(this.inputState);
        this.dragStartTile = null;
        this.beltDragPreview?.hide();
        this.placementGhost?.hide();
        this.emitWorldMutated();
      });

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

    // Camera movement with WASD / arrows
    this.events.on("update", () => {
      if (this.isInputFocused()) return;
      const camera = this.cameras.main;
      if (cursors?.left.isDown || aKey?.isDown) {
        camera.scrollX -= CAMERA_SPEED;
      }
      if (cursors?.right.isDown || dKey?.isDown) {
        camera.scrollX += CAMERA_SPEED;
      }
      if (cursors?.up.isDown || wKey?.isDown) {
        camera.scrollY -= CAMERA_SPEED;
      }
      if (cursors?.down.isDown || sKey?.isDown) {
        camera.scrollY += CAMERA_SPEED;
      }
    });
  }

  update(): void {
    this.modeOverlay?.updateHighlight();
    this.events.emit("update");
  }
}
