// FactoryScene: Main Phaser scene for the factory game
import { Scene, GameObjects } from "phaser";
import type { WorldState, Direction } from "../sim/types";
import type { InputState } from "./input";
import { registerAllTextures } from "./textures";
import { getTerrainTextureKey, getDepositTextureKey, getTerrainVariant, getDepositStage, type DepositStage } from "./sprites/terrain";
import { getBuildingTextureKey } from "./sprites/buildings";
import { getItemTextureKey } from "./sprites/items";
import {
  computeBuildingAnimFrame,
  computeBeltItemPosition,
  syncFaultOverlay,
  syncDepletedOverlay,
  syncBuildingStatusOverlay,
  syncItemShadow,
} from "./statusRenderer";
import { computeExposedEdgeMask, getWaterEdgeTextureKey, getRockEdgeTextureKey } from "./sprites/terrainEdges";
import {
  handleTileClick,
  startBeltDrag,
  endBeltDrag,
  rotateDirection,
  createInputState,
  computeBeltPreviewPath,
  canPlaceBuildingAt,
  cancelBeltDrag,
} from "./input";
import { UI_PALETTE } from "./palette";
import { PlacementGhost, BeltDragPreview, ModeOverlay } from "./overlays";
import { TouchControls } from "./touchControls";

export const TILE_SIZE = 32;

// Re-export zoom constants for external use
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2.5;
export const ZOOM_SENSITIVITY = 0.1;

// Touch input thresholds
const TAP_THRESHOLD = 10;    // Max pixels moved to be considered a tap
const DRAG_THRESHOLD = 12;   // Min pixels moved to be considered a drag (for touch placement)

const CAMERA_SPEED = 5;

export class FactoryScene extends Scene {
  private cameraPanStart: { x: number; y: number } | null = null;
  private lastMousePos: { x: number; y: number } | null = null;
  private lastHoveredTile: { x: number; y: number } | null = null;
  private world: WorldState | null = null;
  private inputState: InputState | null = null;
  // Explicit sprite tracking to prevent leaks
  private buildingSprites: Map<string, GameObjects.Sprite> = new Map();
  private itemSprites: Map<string, GameObjects.Sprite> = new Map();
  // Terrain/edge/deposit tracking for tilemap rendering
  private terrainObjects: GameObjects.Image[] = [];
  private edgeObjects: Map<string, GameObjects.Image> = new Map();
  private depositSprites: Map<string, GameObjects.Sprite> = new Map();
  private depositStageCache: Map<string, DepositStage> = new Map();
  // Status overlay tracking for faulted buildings and depleted deposits
  private faultOverlays: Map<string, GameObjects.Graphics> = new Map();
  private depletedOverlays: Map<string, GameObjects.Graphics> = new Map();
  private itemShadows: Map<string, GameObjects.Graphics> = new Map();
  private statusOverlays: Map<string, GameObjects.Graphics> = new Map();
  // Placement ghost preview
  private placementGhost: PlacementGhost | null = null;
  // Belt drag preview
  private beltDragPreview: BeltDragPreview | null = null;
  // Mode overlay (grid, hover, selection frames)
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
   * Bind the active world state and input state for this scene
   * Called from src/main.ts initGame() to connect scene to live simulation
   */
  setContext(world: WorldState, inputState: InputState): void {
    this.world = world;
    this.inputState = inputState;
  }

  /**
   * Center camera on hub origin
   * Moves camera to (hubOrigin.x + 1) * TILE_SIZE, (hubOrigin.y + 1) * TILE_SIZE
   */
  centerCameraOnHub(): void {
    if (!this.cameras?.main) return;
    const camera = this.cameras.main;
    const hubOrigin = this.world?.hubOrigin ?? { x: 31, y: 31 };
    camera.centerOn((hubOrigin.x + 1) * TILE_SIZE, (hubOrigin.y + 1) * TILE_SIZE);
  }

  /**
   * Center camera on a specific tile
   * @param tx - Tile X coordinate
   * @param ty - Tile Y coordinate
   */
  centerCameraOnTile(tx: number, ty: number): void {
    if (!this.cameras?.main) return;
    const camera = this.cameras.main;
    camera.centerOn(tx * TILE_SIZE + TILE_SIZE / 2, ty * TILE_SIZE + TILE_SIZE / 2);
  }

  /**
   * Zoom camera by a delta factor
   * @param delta - Zoom delta (positive for zoom in, negative for zoom out)
   */
  zoomBy(delta: number): void {
    if (!this.cameras?.main) return;
    const camera = this.cameras.main;
    const newZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, camera.zoom + delta));
    camera.zoom = newZoom;
  }

  /**
   * Get the current camera viewport bounds in world coordinates
   * @returns Object with left, right, top, bottom, width, height in tiles
   */
  getCameraViewport(): { left: number; right: number; top: number; bottom: number; width: number; height: number } {
    if (!this.cameras?.main) {
      return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
    }
    const camera = this.cameras.main as {
      scrollX: number;
      scrollY: number;
      width?: number;
      height?: number;
      zoom?: number;
      worldView?: { x: number; y: number; right: number; bottom: number; width: number; height: number };
    };
    const wv = camera.worldView;
    if (
      wv &&
      Number.isFinite(wv.width) &&
      Number.isFinite(wv.height) &&
      wv.width > 0 &&
      wv.height > 0
    ) {
      const left = Math.floor(wv.x / TILE_SIZE);
      const top = Math.floor(wv.y / TILE_SIZE);
      const right = Math.ceil(wv.right / TILE_SIZE);
      const bottom = Math.ceil(wv.bottom / TILE_SIZE);
      return {
        left,
        right,
        top,
        bottom,
        width: right - left,
        height: bottom - top,
      };
    }
    const zoom = camera.zoom || 1;
    const left = Math.floor(camera.scrollX / TILE_SIZE);
    const top = Math.floor(camera.scrollY / TILE_SIZE);
    const right = Math.ceil((camera.scrollX + (camera.width || 0) / zoom) / TILE_SIZE);
    const bottom = Math.ceil((camera.scrollY + (camera.height || 0) / zoom) / TILE_SIZE);
    return {
      left,
      right,
      top,
      bottom,
      width: right - left,
      height: bottom - top,
    };
  }

  /**
   * Check if keyboard shortcuts should be blocked due to input focus
   * Returns true if activeElement is INPUT/TEXTAREA/SELECT
   */
  private isInputFocused(): boolean {
    const activeEl = globalThis.document?.activeElement;
    if (!activeEl) return false;
    const tagName = activeEl.tagName?.toUpperCase();
    return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT";
  }

  create(): void {
    // Register all procedural textures
    registerAllTextures(this);

    // Create a 64x64 terrain tilemap (placeholder - actual world data comes from syncWorld)
    this.renderTerrainTilemap();

    // Setup camera controls
    this.setupCameraControls();

    // Setup keyboard shortcuts
    this.setupKeyboardControls();

    // Initialize placement ghost
    this.placementGhost = new PlacementGhost(this);
    // Initialize belt drag preview
    this.beltDragPreview = new BeltDragPreview(this);
    // Initialize mode overlay
    this.modeOverlay = new ModeOverlay(this);
    // Initialize touch controls
    this.touchControls = new TouchControls(this);
    this.touchControls.enable(this);

    // Set up touch gesture callbacks
    this.touchControls.setGestureCallback((type, value) => {
      if (type === "zoom") {
        this.cameras.main.zoom = value;
      } else if (type === "pan") {
        // Pan with value 0 indicates a tap was detected
        if (value === 0) {
          // Tap detected - could trigger inspect or placement confirmation
          // This is handled by the pointerup event in setupCameraControls
        }
      }
    });
    this.touchControls.setOnCancelInteractionCallback(() => {
      // Cancel any ongoing belt drag when multi-touch is detected
      if (this.inputState?.isDraggingBelt) {
        cancelBeltDrag(this.inputState);
      }
    });

    // Sync the initial world state now that Phaser is ready
    if (this.world) {
      this.syncWorld(this.world);
    }
  }

  /**
   * Render the 64x64 terrain tilemap using texture keys from sprites/terrain
   * Renders actual terrain and ore deposits from this.world.tiles when bound
   */
  renderTerrainTilemap(): void {
    // Destroy previous terrain/edge/deposit objects to prevent leaks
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

    // If world is bound, render actual terrain and deposits from world.tiles
    if (this.world && this.world.tiles.length > 0) {
      // Build terrain grid for edge computation (hoisted outside loops to avoid O(N^4) churn)
      const terrainGrid = this.world.tiles;
      const terrainTypesGrid = terrainGrid.map(row => row.map(t => t.terrain));

      for (let y = 0; y < this.world.height; y++) {
        for (let x = 0; x < this.world.width; x++) {
          const tile = this.world.tiles[y]?.[x];
          if (!tile) continue;

          // Render base terrain with variant
          const variant = getTerrainVariant(x, y, this.world.seed, tile.terrain);
          const terrainKey = getTerrainTextureKey(tile.terrain, variant);
          const terrainObj = this.add.image(x * TILE_SIZE + TILE_SIZE / 2, y * TILE_SIZE + TILE_SIZE / 2, terrainKey);
          this.terrainObjects.push(terrainObj);

          // Compute and render edge overlays for water and rock
          const mask = computeExposedEdgeMask(terrainTypesGrid, x, y, tile.terrain);
          if (mask > 0) {
            let edgeKey: string;
            if (tile.terrain === "water") {
              edgeKey = getWaterEdgeTextureKey(mask);
            } else if (tile.terrain === "rock") {
              edgeKey = getRockEdgeTextureKey(mask);
            } else {
              edgeKey = "";
            }
            if (edgeKey) {
              const edgeObj = this.add.image(x * TILE_SIZE + TILE_SIZE / 2, y * TILE_SIZE + TILE_SIZE / 2, edgeKey);
              edgeObj.setDepth?.(0.2); // Edge overlays terrain but below deposits
              const edgeKeyWithPos = `${edgeKey}_${x}_${y}`;
              this.edgeObjects.set(edgeKeyWithPos, edgeObj);
            }
          }

          // Render ore deposit with stage
          if (tile.deposit) {
            const stage = getDepositStage(tile.deposit.remaining, tile.deposit.initialAmount);
            const depositKey = getDepositTextureKey(tile.deposit.material, 0, stage);
            const depositSprite = this.add.sprite(
              x * TILE_SIZE + TILE_SIZE / 2,
              y * TILE_SIZE + TILE_SIZE / 2,
              depositKey
            );
            depositSprite.setDepth(0.5); // Deposit overlays terrain and edges
            const depositKeyWithPos = `${tile.deposit.material}_${x}_${y}`;
            this.depositSprites.set(depositKeyWithPos, depositSprite);
            this.depositStageCache.set(depositKeyWithPos, stage);
          }
        }
      }
    } else {
      // Fallback: render placeholder grass grid when world not yet bound
      for (let y = 0; y < worldHeight; y++) {
        for (let x = 0; x < worldWidth; x++) {
          const terrainKey = getTerrainTextureKey("grass", 0);
          this.terrainObjects.push(this.add.image(x * TILE_SIZE + TILE_SIZE / 2, y * TILE_SIZE + TILE_SIZE / 2, terrainKey));
        }
      }
    }
  }

  /**
   * Sync world state to game objects using ID-based differential updates
   * Reuses existing sprites/overlays where possible, destroys only orphaned entries
   */
  syncWorld(world: WorldState): void {
    // Guard: if Phaser has not yet booted create(), this.add will be undefined
    if (!this.add) {
      return;
    }

    const activeBuildingIds = new Set<string>();
    const activeItemKeys = new Set<string>();
    const activeShadowKeys = new Set<string>();
    const activeDepletedKeys = new Set<string>();

    // Factory function for creating graphics (used by sync* helpers only when needed)
    const createGraphics = () => this.add.graphics();

    // Sync buildings with differential updates
    for (const building of Object.values(world.buildings)) {
      activeBuildingIds.add(building.id);

      // Compute animation frame and texture key
      const frame = computeBuildingAnimFrame(building, world);
      const baseKey = getBuildingTextureKey(building.type, building.direction, frame);
      const key = `${baseKey}_${building.faulted ? "faulted" : "ok"}`;

      // Compute position
      const isHub = building.type === "hub";
      const posX = isHub ? (building.x + 1) * TILE_SIZE : building.x * TILE_SIZE + TILE_SIZE / 2;
      const posY = isHub ? (building.y + 1) * TILE_SIZE : building.y * TILE_SIZE + TILE_SIZE / 2;

      // Reuse or create building sprite
      const existingSprite = this.buildingSprites.get(building.id);
      if (existingSprite) {
        existingSprite.setTexture(key);
        existingSprite.setPosition(posX, posY);
        existingSprite.setDepth(building.y);
      } else {
        const sprite = this.add.sprite(posX, posY, key);
        sprite.setDepth(building.y);
        this.buildingSprites.set(building.id, sprite);
      }

      // Sync fault overlay
      syncFaultOverlay(createGraphics, this.faultOverlays, building, posX, posY, isHub, world.tick);

      // Sync status overlay
      syncBuildingStatusOverlay(createGraphics, this.statusOverlays, building, posX, posY);

      // Sync belt items
      for (let i = 0; i < building.beltItems.length; i++) {
        const item = building.beltItems[i]!;
        const spriteKey = `${building.id}_item_${i}`;
        activeItemKeys.add(spriteKey);

        const itemPos = computeBeltItemPosition(building, item, i, building.beltItems.length, world.tick);
        const itemKey = getItemTextureKey(item.material);

        const existingItemSprite = this.itemSprites.get(spriteKey);
        if (existingItemSprite) {
          existingItemSprite.setPosition(itemPos.x, itemPos.y);
          existingItemSprite.setTexture(itemKey);
          existingItemSprite.setScale(itemPos.scale);
          existingItemSprite.setDepth(building.y + 0.5);
        } else {
          const itemSprite = this.add.sprite(itemPos.x, itemPos.y, itemKey);
          itemSprite.setScale(itemPos.scale);
          itemSprite.setDepth(building.y + 0.5);
          this.itemSprites.set(spriteKey, itemSprite);
        }

        // Sync item shadow
        syncItemShadow(createGraphics, this.itemShadows, spriteKey, itemPos.x, itemPos.y, itemPos.scale, building.y + 0.4);
        activeShadowKeys.add(spriteKey);
      }
    }

    // Sync depleted overlays for all tiles
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        const tile = world.tiles[y]?.[x];
        if (!tile || !tile.deposit) continue;

        const key = `depleted_${x}_${y}`;
        
        syncDepletedOverlay(createGraphics, this.depletedOverlays, key, x, y, tile.deposit.remaining <= 0);
        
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
        const newStage = getDepositStage(tile.deposit.remaining, tile.deposit.initialAmount);
        const cachedStage = this.depositStageCache.get(depositKeyWithPos);

        if (cachedStage !== newStage) {
          const sprite = this.depositSprites.get(depositKeyWithPos);
          if (sprite) {
            const newTextureKey = getDepositTextureKey(tile.deposit.material, 0, newStage);
            sprite.setTexture(newTextureKey);
            this.depositStageCache.set(depositKeyWithPos, newStage);
          }
        }
      }
    }

    // Destroy orphaned building sprites
    for (const [id, sprite] of this.buildingSprites.entries()) {
      if (!activeBuildingIds.has(id)) {
        sprite.destroy();
        this.buildingSprites.delete(id);
      }
    }

    // Destroy orphaned item sprites
    for (const [key, sprite] of this.itemSprites.entries()) {
      if (!activeItemKeys.has(key)) {
        sprite.destroy();
        this.itemSprites.delete(key);
      }
    }

    // Destroy orphaned item shadows
    for (const [key, shadow] of this.itemShadows.entries()) {
      if (!activeShadowKeys.has(key)) {
        shadow.destroy();
        this.itemShadows.delete(key);
      }
    }

    // Destroy orphaned fault overlays
    for (const [key, overlay] of this.faultOverlays.entries()) {
      if (!activeBuildingIds.has(key)) {
        overlay.destroy();
        this.faultOverlays.delete(key);
      }
    }

    // Destroy orphaned status overlays
    for (const [key, overlay] of this.statusOverlays.entries()) {
      if (!activeBuildingIds.has(key)) {
        overlay.destroy();
        this.statusOverlays.delete(key);
      }
    }

    // Destroy orphaned depleted overlays
    for (const [key, overlay] of this.depletedOverlays.entries()) {
      if (!activeDepletedKeys.has(key)) {
        overlay.destroy();
        this.depletedOverlays.delete(key);
      }
    }
  }

  /**
   * Setup camera pan and zoom controls
   */
  private setupCameraControls(): void {
    const camera = this.cameras.main;
    camera.setBounds(0, 0, 64 * TILE_SIZE, 64 * TILE_SIZE);
    camera.setZoom(1);

    // Center camera on hub origin (hub is 2x2 tiles, so center is at (hubOrigin.x + 1) * TILE_SIZE, (hubOrigin.y + 1) * TILE_SIZE)
    const hubOrigin = this.world?.hubOrigin ?? { x: 31, y: 31 };
    camera.centerOn((hubOrigin.x + 1) * TILE_SIZE, (hubOrigin.y + 1) * TILE_SIZE);

    let dragStartTile: { x: number; y: number } | null = null;

    // Track touch drag state for threshold-based confirmation
    let touchDragStartPosition: { x: number; y: number } | null = null;
    let isTouchDragTracking = false;

    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      if (pointer.button === 1 || pointer.button === 2) {
        // Middle or right mouse button - start camera pan
        this.cameraPanStart = { x: pointer.x, y: pointer.y };
        this.lastMousePos = { x: pointer.x, y: pointer.y };
      } else if (pointer.button === 0) {
        const tileX = Math.floor(pointer.worldX / TILE_SIZE);
        const tileY = Math.floor(pointer.worldY / TILE_SIZE);

        // For touch input or pan mode, track drag start position for threshold detection
        // Use type assertion for pointerType as it may not be in Phaser's type definition
        const isTouchInput = (pointer as any).pointerType === "touch";
        if (isTouchInput || this.inputState?.mode === "pan") {
          touchDragStartPosition = { x: pointer.x, y: pointer.y };
          isTouchDragTracking = true;
          
          // For pan mode, don't immediately handle tile click - wait to see if it's a tap or drag
          if (this.inputState?.mode === "pan") {
            return; // Defer click handling until pointerup
          }
          
          // For touch input with non-conveyor operations, track for threshold
          if (this.inputState?.mode === "place" && this.inputState.selectedBuilding !== "belt") {
            return; // Defer placement until pointerup if drag threshold not exceeded
          }
          if (this.inputState?.mode === "demolish") {
            return; // Defer demolition until pointerup if drag threshold not exceeded
          }
        }

        // Check if we're starting a belt drag (holding shift or in place mode with belt selected)
        if (this.inputState?.mode === "place" && this.inputState.selectedBuilding === "belt") {
          startBeltDrag(this.inputState, tileX, tileY);
          dragStartTile = { x: tileX, y: tileY };
        } else {
          // Handle tile click with bound world state (fail fast if not bound)
          if (!this.world || !this.inputState) {
            console.warn("FactoryScene: world or inputState not bound yet");
            return;
          }
          const result = handleTileClick(this.world, this.inputState, tileX, tileY);
          if (result.success) {
            // Immediately update mode overlay selection frame in inspect mode
            if (this.inputState.mode === "inspect" && this.modeOverlay && this.inputState.inspectedCoord) {
              this.modeOverlay.setMode("inspect");
              this.modeOverlay.setSelectedTile(this.inputState.inspectedCoord.x, this.inputState.inspectedCoord.y);
            }
            this.events.emit("worldMutated");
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

      // Handle pan mode 1-finger drag pan and touch drag threshold
      if (isTouchDragTracking && touchDragStartPosition) {
        const dx = pointer.x - touchDragStartPosition.x;
        const dy = pointer.y - touchDragStartPosition.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        // For pan mode: if drag exceeds tap threshold, start camera pan
        if (this.inputState?.mode === "pan" && distance > 10) {
          // Transition to camera pan mode
          this.cameraPanStart = { x: pointer.x, y: pointer.y };
          this.lastMousePos = { x: pointer.x, y: pointer.y };
          isTouchDragTracking = false;
        }

        // For touch placement/demolition: if drag exceeds threshold, transition to camera pan
        const isTouchInput = (pointer as any).pointerType === "touch";
        if (isTouchInput && distance > DRAG_THRESHOLD) {
          // Transition to camera pan to prevent accidental placement/demolition
          this.cameraPanStart = { x: pointer.x, y: pointer.y };
          this.lastMousePos = { x: pointer.x, y: pointer.y };
          isTouchDragTracking = false;
          touchDragStartPosition = null;
        }
      }

      // Track hover position for ghost updates on rotation
      const tileX = Math.floor(pointer.worldX / TILE_SIZE);
      const tileY = Math.floor(pointer.worldY / TILE_SIZE);
      this.lastHoveredTile = { x: tileX, y: tileY };

      // Update placement ghost preview when in place mode with a selected building
      if (this.inputState?.mode === "place" && this.inputState.selectedBuilding && this.placementGhost) {
        const canPlace = this.world ? canPlaceBuildingAt(this.world, this.inputState, tileX, tileY) : { success: false };
        this.placementGhost.update(tileX, tileY, this.inputState.selectedBuilding, this.inputState.direction, canPlace.success);
      } else if (this.placementGhost) {
        this.placementGhost.hide();
      }

      // Sync mode overlay mode with current input state
      if (this.modeOverlay) {
        this.modeOverlay.setMode(this.inputState?.mode ?? "place");
      }

      // Update mode overlay for demolish/inspect modes
      if (this.modeOverlay) {
        if (this.inputState?.mode === "demolish") {
          this.modeOverlay.setHoveredTile(tileX, tileY);
        } else if (this.inputState?.mode === "inspect") {
          this.modeOverlay.setHoveredTile(null, null); // Clear hover in inspect mode
          if (this.inputState.inspectedCoord) {
            this.modeOverlay.setSelectedTile(this.inputState.inspectedCoord.x, this.inputState.inspectedCoord.y);
          } else {
            this.modeOverlay.setSelectedTile(null, null);
          }
        } else {
          this.modeOverlay.setHoveredTile(null, null);
          this.modeOverlay.setSelectedTile(null, null);
        }
      }

      // Show belt drag preview when dragging a belt
      if (this.inputState?.isDraggingBelt && this.beltDragPreview && this.world && dragStartTile) {
        const pathResult = computeBeltPreviewPath(this.world, dragStartTile.x, dragStartTile.y, tileX, tileY);
        this.beltDragPreview.show(dragStartTile.x, dragStartTile.y, tileX, tileY, pathResult.path);
      } else if (this.beltDragPreview) {
        this.beltDragPreview.hide();
      }
    });

    this.input.on("pointerup", (pointer: Phaser.Input.Pointer) => {
      if (pointer.button === 1 || pointer.button === 2) {
        this.cameraPanStart = null;
        this.lastMousePos = null;
      } else if (pointer.button === 0) {
        // Reset camera pan state if it was set during pan mode drag or touch drag
        // This prevents continuous panning after pointer release
        if (this.cameraPanStart && this.lastMousePos) {
          this.cameraPanStart = null;
          this.lastMousePos = null;
        }

        // Handle tap detection for pan mode and touch placement/demolition
        if (isTouchDragTracking && touchDragStartPosition && (!this.inputState?.isDraggingBelt)) {
          const dx = pointer.x - touchDragStartPosition.x;
          const dy = pointer.y - touchDragStartPosition.y;
          const distance = Math.sqrt(dx * dx + dy * dy);
          
          // If movement was within tap threshold, treat as tap
          if (distance <= 10) {
            const tileX = Math.floor(pointer.worldX / TILE_SIZE);
            const tileY = Math.floor(pointer.worldY / TILE_SIZE);
            
            if (this.world && this.inputState) {
              // For pan mode: handle tile click for inspect
              if (this.inputState.mode === "pan") {
                const result = handleTileClick(this.world, this.inputState, tileX, tileY);
                if (result.success) {
                  // After handleTileClick, mode may have changed to "inspect"
                  // Use type assertion to bypass TypeScript narrowing
                  if ((this.inputState.mode as string) === "inspect" && this.modeOverlay && this.inputState.inspectedCoord) {
                    this.modeOverlay.setMode("inspect");
                    this.modeOverlay.setSelectedTile(this.inputState.inspectedCoord.x, this.inputState.inspectedCoord.y);
                  }
                  this.events.emit("worldMutated");
                }
              }
              // For touch placement/demolition: confirm action on tap
              else {
                const isTouchInput = (pointer as any).pointerType === "touch";
                if (isTouchInput) {
                  if (this.inputState.mode === "place" && this.inputState.selectedBuilding !== "belt") {
                    const result = handleTileClick(this.world, this.inputState, tileX, tileY);
                    if (result.success) {
                      this.events.emit("worldMutated");
                    } else {
                      this.events.emit("actionFailed", result.error);
                    }
                  } else if (this.inputState.mode === "demolish") {
                    const result = handleTileClick(this.world, this.inputState, tileX, tileY);
                    if (result.success) {
                      this.events.emit("worldMutated");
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
        if (this.inputState?.isDraggingBelt && dragStartTile) {
          const endTileX = Math.floor(pointer.worldX / TILE_SIZE);
          const endTileY = Math.floor(pointer.worldY / TILE_SIZE);
          
          if (this.world && this.inputState) {
            const result = endBeltDrag(this.world, this.inputState, endTileX, endTileY);
            if (result.success) {
              this.events.emit("worldMutated");
            } else {
              this.events.emit("actionFailed", result.error);
            }
          }
          // Hide belt drag preview
          if (this.beltDragPreview) {
            this.beltDragPreview.hide();
          }
          dragStartTile = null;
        }
      }
    });

    // Mouse wheel zoom - Phaser 3 wheel event signature: (pointer, gameObjects, deltaX, deltaY)
    this.input.on("wheel", (_pointer: Phaser.Input.Pointer, _gameObjects: unknown, _deltaX: number, deltaY: number) => {
      if (deltaY === 0) return;
      const currentZoom = camera.zoom;
      // Negative deltaY = wheel up = zoom in (+ZOOM_SENSITIVITY)
      // Positive deltaY = wheel down = zoom out (-ZOOM_SENSITIVITY)
      const newZoom = currentZoom - Math.sign(deltaY) * ZOOM_SENSITIVITY;
      camera.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, newZoom));
    });
  }

  /**
   * Setup keyboard controls (WASD/arrows for camera, R for rotate, X for demolish)
   */
  private setupKeyboardControls(): void {
    const cursors = this.input.keyboard?.createCursorKeys();
    const wKey = this.input.keyboard?.addKey("W");
    const aKey = this.input.keyboard?.addKey("A");
    const sKey = this.input.keyboard?.addKey("S");
    const dKey = this.input.keyboard?.addKey("D");

    if (this.input.keyboard) {
      this.input.keyboard.on("keydown-R", () => {
        // Skip if input element is focused (e.g., seed-input)
        if (this.isInputFocused()) return;
        if (!this.inputState) return;
        this.inputState.direction = rotateDirection(this.inputState.direction);
        // Update placement ghost preview immediately with new direction and validity check
        if (this.placementGhost && this.inputState.mode === "place" && this.inputState.selectedBuilding && this.lastHoveredTile) {
          const canPlace = this.world ? canPlaceBuildingAt(this.world, this.inputState, this.lastHoveredTile.x, this.lastHoveredTile.y).success : false;
          this.placementGhost.update(this.lastHoveredTile.x, this.lastHoveredTile.y, this.inputState.selectedBuilding, this.inputState.direction, canPlace);
        }
        this.events.emit("worldMutated");
      });

      this.input.keyboard.on("keydown-X", () => {
        // Skip if input element is focused (e.g., seed-input)
        if (this.isInputFocused()) return;
        if (!this.inputState) return;
        this.inputState.mode = "demolish";
        // Hide placement ghost when switching to demolish mode
        if (this.placementGhost) {
          this.placementGhost.hide();
        }
        // Update mode overlay
        if (this.modeOverlay) {
          this.modeOverlay.setMode("demolish");
        }
        this.events.emit("worldMutated");
      });

      this.input.keyboard.on("keydown-H", () => {
        // Skip if input element is focused (e.g., seed-input)
        if (this.isInputFocused()) return;
        this.centerCameraOnHub();
      });
    }

    // Camera movement with WASD
    this.events.on("update", () => {
      // Skip camera movement if input element is focused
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
    this.events.emit("update");
  }
}
