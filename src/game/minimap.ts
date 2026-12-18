// Minimap module for 45-degree rotated isometric diamond visualization on 128x128px canvas
// Matches iso orientation: N=top-right, E=bottom-right, S=bottom-left, W=top-left

import type { WorldState, Tile, BuildingState } from "../sim/types";
import type { Point } from "./iso";
import { TERRAIN_PALETTE, DEPOSIT_PALETTE, BUILDING_PALETTE } from "./palette";

// ============================================================================
// Constants
// ============================================================================

export const MINIMAP_SIZE = 128; // Canvas size in pixels
export const MINIMAP_CENTER_X = 64;
export const MINIMAP_TOP_Y = 8;
export const MINIMAP_SCALE = 56 / 64; // 0.875 px per tile-axis unit
export const MAP_SIZE = 64; // World map size (64x64 tiles)
export const TILE_SCALE = MINIMAP_SIZE / MAP_SIZE; // Legacy 2px constant preserved for compatibility

// Hub is 2x2 tiles
export const HUB_SIZE = 2;

// Camera view rectangle dimensions (in tiles) - typical viewport
export const CAMERA_VIEW_TILES_X = 32;
export const CAMERA_VIEW_TILES_Y = 18;

// ============================================================================
// 45° Rotated Diamond Projection
// ============================================================================

/**
 * Project tile coordinates (tx, ty) to 45° rotated diamond minimap pixel coordinates.
 * (0,0) -> top (64, 8), (64,0) -> right (120, 64), (64,64) -> bottom (64, 120), (0,64) -> left (8, 64).
 */
export function tileToMinimap(tx: number, ty: number): Point {
  return {
    x: MINIMAP_CENTER_X + (tx - ty) * MINIMAP_SCALE || 0,
    y: MINIMAP_TOP_Y + (tx + ty) * MINIMAP_SCALE || 0,
  };
}

/**
 * Inverse-project minimap pixel coordinates (px, py) to integer tile coordinates
 * using Math.floor clamped to [0, maxWidth - 1] x [0, maxHeight - 1].
 */
export function minimapToTile(
  px: number,
  py: number,
  maxWidth: number = MAP_SIZE,
  maxHeight: number = MAP_SIZE
): Point {
  const u = (px - MINIMAP_CENTER_X) / MINIMAP_SCALE;
  const v = (py - MINIMAP_TOP_Y) / MINIMAP_SCALE;
  const rawX = Math.floor((u + v) / 2);
  const rawY = Math.floor((v - u) / 2);
  const maxX = Math.max(0, maxWidth - 1);
  const maxY = Math.max(0, maxHeight - 1);
  return {
    x: Math.max(0, Math.min(maxX, rawX)) || 0,
    y: Math.max(0, Math.min(maxY, rawY)) || 0,
  };
}

// ============================================================================
// Options Type
// ============================================================================

export interface CameraViewport {
  /** Top-left tile coordinates of camera view */
  left: number;
  top: number;
  /** Width and height in tiles */
  width: number;
  height: number;
  /** Optional isometric viewport corners [TL, TR, BR, BL] in tile coordinates */
  corners?: [Point, Point, Point, Point];
}

export interface MinimapOptions {
  /** Callback when user navigates to a tile (click/drag) */
  onNavigate?: (tileX: number, tileY: number) => void;
  /** Current camera position (top-left tile coordinates) - deprecated, use cameraViewport */
  cameraX?: number;
  cameraY?: number;
  /** Whether minimap is visible */
  visible?: boolean;
  /** Whether minimap canvas starts collapsed (display: none) while keeping toggle button visible */
  initialCollapsed?: boolean;
}

// ============================================================================
// Internal State
// ============================================================================

interface TerrainCache {
  canvas: HTMLCanvasElement;
  seed: number;
  width: number;
  height: number;
  tilesRef: Tile[][];
}

interface MinimapState {
  canvas: HTMLCanvasElement;
  doc: Document;
  container: { ownerDocument: Document; appendChild: (child: Node) => void };
  toggleButton: HTMLButtonElement;
  options: MinimapOptions;
  world: WorldState | null;
  isVisible: boolean;
  isCanvasVisible: boolean;
  lastCameraViewport?: CameraViewport;
  terrainCache: TerrainCache | null;
}

let currentMinimap: MinimapState | null = null;

// ============================================================================
// Drawing Functions
// ============================================================================

function drawDiamondPolygon(
  ctx: CanvasRenderingContext2D,
  pts: readonly [Point, Point, Point, Point],
  fillStyle?: string,
  strokeStyle?: string,
  lineWidth = 1
): void {
  if (typeof ctx.moveTo !== "function" || typeof ctx.lineTo !== "function") {
    // Fallback for minimal stub contexts
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fillRect(minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY));
    }
    if (strokeStyle) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.strokeRect(minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY));
    }
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  ctx.lineTo(pts[1].x, pts[1].y);
  ctx.lineTo(pts[2].x, pts[2].y);
  ctx.lineTo(pts[3].x, pts[3].y);
  ctx.closePath?.();

  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

/** Draw terrain with deposit overlay in rotated diamond space */
function drawTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  tile: Tile
): void {
  const center = tileToMinimap(x + 0.5, y + 0.5);

  // Draw terrain tile slightly oversized (clipped to outer diamond when supported) for gapless fill
  const terrainColor = TERRAIN_PALETTE[tile.terrain];
  ctx.fillStyle = terrainColor.hex;
  ctx.fillRect(center.x - 0.9, center.y - 0.9, 1.8, 1.8);

  // Draw deposit if present
  if (tile.deposit) {
    const depositColor = DEPOSIT_PALETTE[tile.deposit.material];
    ctx.fillStyle = depositColor.hex;
    ctx.fillRect(center.x - 0.6, center.y - 0.6, 1.2, 1.2);
  }
}

/** Draw building on tile in rotated diamond space */
function drawBuilding(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  building: BuildingState
): void {
  const center = tileToMinimap(x + 0.5, y + 0.5);
  const buildingColor = BUILDING_PALETTE[building.type];
  ctx.fillStyle = buildingColor.hex;
  ctx.fillRect(center.x - 1, center.y - 1, 2, 2);

  // Direction indicator in isometric orientation
  let dx = 0;
  let dy = 0;
  switch (building.direction) {
    case "N": dy = -0.45; break;
    case "S": dy = 0.45; break;
    case "E": dx = 0.45; break;
    case "W": dx = -0.45; break;
  }
  const tip = tileToMinimap(x + 0.5 + dx, y + 0.5 + dy);
  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, 0.5, 0, Math.PI * 2);
  ctx.fill();

  // Fault indicator
  if (building.faulted) {
    ctx.strokeStyle = "#F46B75";
    ctx.lineWidth = 1;
    ctx.strokeRect(center.x - 1.5, center.y - 1.5, 3, 3);
  }
}

/** Draw hub (2x2 area) as a rotated diamond */
function drawHub(
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number
): void {
  const pts: [Point, Point, Point, Point] = [
    tileToMinimap(originX, originY),
    tileToMinimap(originX + HUB_SIZE, originY),
    tileToMinimap(originX + HUB_SIZE, originY + HUB_SIZE),
    tileToMinimap(originX, originY + HUB_SIZE),
  ];
  drawDiamondPolygon(ctx, pts, BUILDING_PALETTE.hub.hex, "#ECEEF2", 1);
}

/** Draw camera view polygon (from isometric corners or fallback axis-aligned tile rect) */
function drawCameraView(
  ctx: CanvasRenderingContext2D,
  pts: readonly [Point, Point, Point, Point]
): void {
  ctx.setLineDash([3, 2]);
  drawDiamondPolygon(ctx, pts, undefined, "#E8A838", 1);
  ctx.setLineDash([]);
}

/** Draw player/camera center marker */
function drawPlayerMarker(
  ctx: CanvasRenderingContext2D,
  tileX: number,
  tileY: number
): void {
  const { x: pxX, y: pxY } = tileToMinimap(tileX, tileY);

  ctx.fillStyle = "#E8A838";
  ctx.beginPath();
  ctx.arc(pxX, pxY, 2.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#1E222A";
  ctx.lineWidth = 1;
  ctx.stroke();
}

/** Draw N/E/S/W compass labels aligned to NE/SE/SW/NW diamond edges */
function drawCompassLabels(ctx: CanvasRenderingContext2D): void {
  if (typeof ctx.fillText !== "function") return;
  ctx.save?.();
  ctx.font = "bold 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#A4AEBD";
  ctx.fillText("N", 98, 30); // NE edge
  ctx.fillText("E", 98, 98); // SE edge
  ctx.fillText("S", 30, 98); // SW edge
  ctx.fillText("W", 30, 30); // NW edge
  ctx.restore?.();
}

// ============================================================================
// Minimap Rendering
// ============================================================================

/** Render the entire minimap */
function renderMinimap(state: MinimapState, cameraViewport?: CameraViewport): void {
  const ctx = state.canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || !state.world) return;

  const world = state.world;

  // Clear canvas and fill SC2K recessed slate background
  ctx.clearRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);
  ctx.fillStyle = "#13171E";
  ctx.fillRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);

  const worldHeight = world.height;
  const worldWidth = world.width;
  const maxY = Math.min(worldHeight, MAP_SIZE);
  const maxX = Math.min(worldWidth, MAP_SIZE);

  const diamondBounds: [Point, Point, Point, Point] = [
    tileToMinimap(0, 0),
    tileToMinimap(maxX, 0),
    tileToMinimap(maxX, maxY),
    tileToMinimap(0, maxY),
  ];

  const drawTerrainLayer = (targetCtx: CanvasRenderingContext2D) => {
    targetCtx.fillStyle = "#13171E";
    targetCtx.fillRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);

    const hasClip =
      typeof targetCtx.save === "function" &&
      typeof targetCtx.clip === "function" &&
      typeof targetCtx.moveTo === "function" &&
      typeof targetCtx.lineTo === "function";

    if (hasClip) {
      targetCtx.save();
      targetCtx.beginPath();
      targetCtx.moveTo(diamondBounds[0].x, diamondBounds[0].y);
      targetCtx.lineTo(diamondBounds[1].x, diamondBounds[1].y);
      targetCtx.lineTo(diamondBounds[2].x, diamondBounds[2].y);
      targetCtx.lineTo(diamondBounds[3].x, diamondBounds[3].y);
      targetCtx.closePath?.();
      targetCtx.clip();
    }

    for (let y = 0; y < maxY; y++) {
      const row = world.tiles[y];
      if (!row) continue;

      for (let x = 0; x < maxX; x++) {
        const tile = row[x];
        if (!tile) continue;
        drawTile(targetCtx, x, y, tile);
      }
    }

    if (hasClip) {
      targetCtx.restore?.();
    }

    // Diamond perimeter border (SC2K slate frame)
    drawDiamondPolygon(targetCtx, diamondBounds, undefined, "#2D3542", 1);
  };

  // Use offscreen static terrain + deposit cache when Canvas2D drawImage is supported
  const canUseCache = typeof ctx.drawImage === "function";
  if (canUseCache) {
    const cache = state.terrainCache;
    const isCacheValid =
      cache !== null &&
      cache.seed === world.seed &&
      cache.width === world.width &&
      cache.height === world.height &&
      cache.tilesRef === world.tiles;

    if (!isCacheValid) {
      const offCanvas = (cache?.canvas ?? state.doc.createElement("canvas")) as HTMLCanvasElement;
      offCanvas.width = MINIMAP_SIZE;
      offCanvas.height = MINIMAP_SIZE;
      const offCtx = typeof offCanvas.getContext === "function" ? offCanvas.getContext("2d", { willReadFrequently: true }) : null;
      if (offCtx) {
        offCtx.clearRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);
        drawTerrainLayer(offCtx);
        state.terrainCache = {
          canvas: offCanvas,
          seed: world.seed,
          width: world.width,
          height: world.height,
          tilesRef: world.tiles,
        };
      } else {
        state.terrainCache = null;
      }
    }

    if (state.terrainCache) {
      ctx.drawImage(state.terrainCache.canvas, 0, 0);
    } else {
      drawTerrainLayer(ctx);
    }
  } else {
    drawTerrainLayer(ctx);
  }

  // Draw buildings on top of terrain
  for (const building of Object.values(world.buildings)) {
    if (building.x >= 0 && building.x < maxX && building.y >= 0 && building.y < maxY) {
      drawBuilding(ctx, building.x, building.y, building);
    }
  }

  // Draw hub
  drawHub(ctx, world.hubOrigin.x, world.hubOrigin.y);

  // Draw camera view polygon - prefer exact isometric corners when provided
  if (cameraViewport?.corners && cameraViewport.corners.length === 4) {
    const [c0, c1, c2, c3] = cameraViewport.corners;
    const viewPts: [Point, Point, Point, Point] = [
      tileToMinimap(c0.x, c0.y),
      tileToMinimap(c1.x, c1.y),
      tileToMinimap(c2.x, c2.y),
      tileToMinimap(c3.x, c3.y),
    ];
    drawCameraView(ctx, viewPts);
    const centerTileX = (c0.x + c1.x + c2.x + c3.x) / 4;
    const centerTileY = (c0.y + c1.y + c2.y + c3.y) / 4;
    drawPlayerMarker(ctx, centerTileX, centerTileY);
  } else {
    let camLeft = 0;
    let camTop = 0;
    let camWidth = 0;
    let camHeight = 0;

    if (cameraViewport) {
      camLeft = cameraViewport.left;
      camTop = cameraViewport.top;
      camWidth = cameraViewport.width;
      camHeight = cameraViewport.height;
    } else if (state.options.cameraX !== undefined && state.options.cameraY !== undefined) {
      camLeft = state.options.cameraX;
      camTop = state.options.cameraY;
      camWidth = CAMERA_VIEW_TILES_X;
      camHeight = CAMERA_VIEW_TILES_Y;
    }

    if (camWidth > 0 && camHeight > 0) {
      const viewPts: [Point, Point, Point, Point] = [
        tileToMinimap(camLeft, camTop),
        tileToMinimap(camLeft + camWidth, camTop),
        tileToMinimap(camLeft + camWidth, camTop + camHeight),
        tileToMinimap(camLeft, camTop + camHeight),
      ];
      drawCameraView(ctx, viewPts);
      drawPlayerMarker(ctx, camLeft + camWidth / 2, camTop + camHeight / 2);
    }
  }

  // Draw N/E/S/W compass labels aligned to NE/SE/SW/NW edges
  drawCompassLabels(ctx);
}

// ============================================================================
// Event Handlers
// ============================================================================

/** Handle canvas click for navigation (expects already-scaled canvas coordinates) */
function handleClick(
  state: MinimapState,
  canvasPos: { x: number; y: number }
): void {
  const worldWidth = state.world?.width ?? MAP_SIZE;
  const worldHeight = state.world?.height ?? MAP_SIZE;
  const { x: clampedX, y: clampedY } = minimapToTile(
    canvasPos.x,
    canvasPos.y,
    worldWidth,
    worldHeight
  );

  if (state.options.onNavigate && state.world) {
    state.options.onNavigate(clampedX, clampedY);
  }
}

/** Handle canvas drag for navigation (expects already-scaled canvas coordinates) */
function handleDrag(
  state: MinimapState,
  canvasPos: { x: number; y: number }
): void {
  if (!dragState.isDragging) return;
  handleClick(state, canvasPos);
}

// ============================================================================
// Public API
// ============================================================================

interface DragState {
  isDragging: boolean;
  lastX: number;
  lastY: number;
}

const dragState: DragState = {
  isDragging: false,
  lastX: 0,
  lastY: 0,
};

/**
 * Mount minimap to a container element
 * @param container - Parent DOM element to attach minimap
 * @param options - Minimap configuration options
 * @returns Object with update and destroy methods
 */
export function mountMinimap(
  container: { ownerDocument: Document; appendChild: (child: Node) => void },
  options: MinimapOptions = {}
): {
  update: (world: WorldState, cameraViewport?: CameraViewport) => void;
  destroy: () => void;
  setVisible: (visible: boolean) => void;
} {
  const doc = container.ownerDocument;
  
  // Create container wrapper
  const minimapContainer = doc.createElement("div");
  minimapContainer.className = "minimap-container";
  
  // Create canvas
  const canvas = doc.createElement("canvas") as HTMLCanvasElement;
  canvas.width = MINIMAP_SIZE;
  canvas.height = MINIMAP_SIZE;
  canvas.className = "minimap-canvas";
  
  // Create toggle button
  const toggleButton = doc.createElement("button") as HTMLButtonElement;
  toggleButton.className = "minimap-toggle-btn";
  toggleButton.setAttribute?.("type", "button");
  toggleButton.setAttribute?.("aria-label", "ミニマップの表示を切替");
  toggleButton.textContent = "ミニマップ";
  
  // Assemble container
  const headerDiv = doc.createElement("div");
  headerDiv.className = "minimap-header";
  headerDiv.appendChild(toggleButton);
  
  minimapContainer.appendChild(headerDiv);
  minimapContainer.appendChild(canvas);
  container.appendChild(minimapContainer);
  
  // Initial visibility state (container visibility vs canvas collapsed state)
  const isContainerVisible = options.visible ?? true;
  const isInitialCollapsed = options.initialCollapsed ?? false;
  let isCanvasVisible = !isInitialCollapsed;
  if (minimapContainer.style) {
    minimapContainer.style.display = isContainerVisible ? "block" : "none";
  }
  minimapContainer.setAttribute?.("data-collapsed", isInitialCollapsed ? "true" : "false");
  toggleButton.setAttribute?.("aria-expanded", isCanvasVisible ? "true" : "false");
  // If initialCollapsed is true, hide the canvas but keep the container visible
  if (isInitialCollapsed && canvas.style) {
    canvas.style.display = "none";
  }
  
  // Set touchAction to none to prevent scrolling/zooming on mobile during touch interactions
  if (canvas.style) {
    canvas.style.touchAction = "none";
  }
  
  // Helper function to scale coordinates from CSS pixels to internal canvas coordinates
  function scaleCoordinates(
    clientX: number,
    clientY: number,
    rect: DOMRect
  ): { x: number; y: number } {
    // Scale based on the ratio of internal canvas size to displayed CSS size
    const scaleX = rect.width > 0 ? MINIMAP_SIZE / rect.width : 1;
    const scaleY = rect.height > 0 ? MINIMAP_SIZE / rect.height : 1;
    const canvasX = (clientX - rect.left) * scaleX;
    const canvasY = (clientY - rect.top) * scaleY;
    return { x: canvasX, y: canvasY };
  }
  
  // Setup pointer event handlers with pointer capture directly on canvas
  let isPointerDown = false;
  let activePointerId: number | null = null;

  const getCapturableCanvas = (): {
    setPointerCapture?: (id: number) => void;
    releasePointerCapture?: (id: number) => void;
  } =>
    canvas as unknown as {
      setPointerCapture?: (id: number) => void;
      releasePointerCapture?: (id: number) => void;
    };

  const resetPointerDrag = () => {
    isPointerDown = false;
    dragState.isDragging = false;
    activePointerId = null;
  };

  const handlePointerDown = (event: Event) => {
    const pointerEvent = event as PointerEvent;
    if ((event.target !== undefined && event.target !== canvas) || !currentMinimap) return;
    if (typeof pointerEvent.clientX !== "number" || typeof pointerEvent.clientY !== "number") return;

    event.preventDefault?.();

    activePointerId = typeof pointerEvent.pointerId === "number" ? pointerEvent.pointerId : null;
    if (activePointerId !== null) {
      try {
        getCapturableCanvas().setPointerCapture?.(activePointerId);
      } catch {
        // Ignore capture errors for synthetic/mocked pointer events
      }
    }

    const rect = canvas.getBoundingClientRect();
    const scaled = scaleCoordinates(pointerEvent.clientX, pointerEvent.clientY, rect);

    isPointerDown = true;
    dragState.isDragging = true;
    dragState.lastX = scaled.x;
    dragState.lastY = scaled.y;

    handleClick(currentMinimap, scaled);
  };

  const handlePointerMove = (event: Event) => {
    const pointerEvent = event as PointerEvent;
    if (!isPointerDown || !currentMinimap) return;
    if (activePointerId !== null && pointerEvent.pointerId !== activePointerId) return;
    if (typeof pointerEvent.clientX !== "number" || typeof pointerEvent.clientY !== "number") return;

    const rect = canvas.getBoundingClientRect();
    const scaled = scaleCoordinates(pointerEvent.clientX, pointerEvent.clientY, rect);

    dragState.lastX = scaled.x;
    dragState.lastY = scaled.y;

    handleDrag(currentMinimap, scaled);
  };

  const handlePointerEnd = (event: Event) => {
    const pointerEvent = event as PointerEvent;
    if (
      activePointerId !== null &&
      pointerEvent?.pointerId !== undefined &&
      pointerEvent.pointerId !== activePointerId
    ) {
      return;
    }

    if (activePointerId !== null) {
      try {
        getCapturableCanvas().releasePointerCapture?.(activePointerId);
      } catch {
        // Ignore release errors if capture was already released
      }
    }

    resetPointerDrag();
  };

  const handleLostPointerCapture = (event: Event) => {
    const pointerEvent = event as PointerEvent;
    if (
      activePointerId !== null &&
      pointerEvent?.pointerId !== undefined &&
      pointerEvent.pointerId !== activePointerId
    ) {
      return;
    }

    resetPointerDrag();
  };

  canvas.addEventListener("pointerdown", handlePointerDown);
  canvas.addEventListener("pointermove", handlePointerMove);
  canvas.addEventListener("pointerup", handlePointerEnd);
  canvas.addEventListener("pointercancel", handlePointerEnd);
  canvas.addEventListener("lostpointercapture", handleLostPointerCapture);
  
  // Toggle button handler - only hide/show canvas, not the entire container
  const handleToggle = () => {
    isCanvasVisible = !isCanvasVisible;
    if (canvas.style) {
      canvas.style.display = isCanvasVisible ? "block" : "none";
    }
    minimapContainer.setAttribute?.("data-collapsed", isCanvasVisible ? "false" : "true");
    toggleButton.setAttribute?.("aria-expanded", isCanvasVisible ? "true" : "false");
    if (currentMinimap) {
      currentMinimap.isCanvasVisible = isCanvasVisible;
      currentMinimap.isVisible = isCanvasVisible;
      if (isCanvasVisible && currentMinimap.world) {
        renderMinimap(currentMinimap, currentMinimap.lastCameraViewport);
      }
    }
  };
  toggleButton.addEventListener("click", handleToggle);
  
  // Store state
  currentMinimap = {
    canvas,
    doc,
    container,
    toggleButton,
    options,
    world: null,
    isVisible: isCanvasVisible,
    isCanvasVisible,
    lastCameraViewport: undefined,
    terrainCache: null,
  };
  
  return {
    /** Update minimap with new world state and optional camera viewport */
    update(world: WorldState, cameraViewport?: CameraViewport): void {
      if (!currentMinimap) return;
      currentMinimap.world = world;
      currentMinimap.lastCameraViewport = cameraViewport;
      if (!currentMinimap.isCanvasVisible) {
        return;
      }
      renderMinimap(currentMinimap, cameraViewport);
    },
    
    /** Destroy minimap and clean up event listeners */
    destroy(): void {
      canvas.removeEventListener("pointerdown", handlePointerDown);
      canvas.removeEventListener("pointermove", handlePointerMove);
      canvas.removeEventListener("pointerup", handlePointerEnd);
      canvas.removeEventListener("pointercancel", handlePointerEnd);
      canvas.removeEventListener("lostpointercapture", handleLostPointerCapture);

      resetPointerDrag();
      toggleButton.removeEventListener("click", handleToggle);
      minimapContainer.remove();
      currentMinimap = null;
    },
    
    /** Set minimap visibility */
    setVisible(visible: boolean): void {
      isCanvasVisible = visible;
      if (canvas.style) {
        canvas.style.display = visible ? "block" : "none";
      }
      minimapContainer.setAttribute?.("data-collapsed", visible ? "false" : "true");
      toggleButton.setAttribute?.("aria-expanded", visible ? "true" : "false");
      if (currentMinimap) {
        currentMinimap.isCanvasVisible = visible;
        currentMinimap.isVisible = visible;
        if (visible && currentMinimap.world) {
          renderMinimap(currentMinimap, currentMinimap.lastCameraViewport);
        }
      }
    },
  };
}

/** Get current minimap instance */
export function getMinimap(): MinimapState | null {
  return currentMinimap;
}
