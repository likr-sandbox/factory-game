// Minimap module for 64x64 map visualization on 128x128px canvas
// Renders terrain, deposits, buildings, hub, and camera view rectangle

import type { WorldState, Tile, BuildingState, TerrainType } from "../sim/types";
import { TERRAIN_PALETTE, DEPOSIT_PALETTE, BUILDING_PALETTE } from "./palette";

// ============================================================================
// Constants
// ============================================================================

export const MINIMAP_SIZE = 128; // Canvas size in pixels
export const MAP_SIZE = 64; // World map size (64x64 tiles)
export const TILE_SCALE = MINIMAP_SIZE / MAP_SIZE; // 2 pixels per tile

// Hub is 2x2 tiles
export const HUB_SIZE = 2;

// Camera view rectangle dimensions (in tiles) - typical viewport
export const CAMERA_VIEW_TILES_X = 32;
export const CAMERA_VIEW_TILES_Y = 18;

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

/** Draw terrain with deposit overlay */
function drawTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  tile: Tile
): void {
  const pxX = x * TILE_SCALE;
  const pxY = y * TILE_SCALE;
  const size = TILE_SCALE;

  // Draw terrain background
  const terrainColor = TERRAIN_PALETTE[tile.terrain];
  ctx.fillStyle = terrainColor.hex;
  ctx.fillRect(pxX, pxY, size, size);

  // Draw deposit if present
  if (tile.deposit) {
    const depositColor = DEPOSIT_PALETTE[tile.deposit.material];
    // Draw deposit as a slightly darker overlay or center dot
    ctx.fillStyle = depositColor.hex;
    const dotSize = Math.max(1, Math.floor(size / 2));
    const offset = (size - dotSize) / 2;
    ctx.fillRect(pxX + offset, pxY + offset, dotSize, dotSize);
  }
}

/** Draw building on tile */
function drawBuilding(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  building: BuildingState
): void {
  const pxX = x * TILE_SCALE;
  const pxY = y * TILE_SCALE;
  const size = TILE_SCALE;

  const buildingColor = BUILDING_PALETTE[building.type];
  ctx.fillStyle = buildingColor.hex;
  
  // Draw building as filled square with slight border
  // Use margin=0 since size=2 and margin=1 would result in size - margin*2 = 0
  const margin = 0;
  ctx.fillRect(pxX + margin, pxY + margin, size - margin * 2, size - margin * 2);

  // Draw direction indicator (small dot on output side)
  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  const centerX = pxX + size / 2;
  const centerY = pxY + size / 2;
  // Reduce arrowSize to 0.5 to fit within 2x2px tile (original 3px exceeds tile size)
  const arrowOffset = 0.5;
  
  let ax = centerX, ay = centerY;
  switch (building.direction) {
    case "N": ay -= arrowOffset; break;
    case "S": ay += arrowOffset; break;
    case "E": ax += arrowOffset; break;
    case "W": ax -= arrowOffset; break;
  }
  
  ctx.beginPath();
  ctx.arc(ax, ay, 0.5, 0, Math.PI * 2);
  ctx.fill();

  // Fault indicator
  if (building.faulted) {
    ctx.strokeStyle = "#FF0000";
    ctx.lineWidth = 1;
    ctx.strokeRect(pxX, pxY, size, size);
  }
}

/** Draw hub (2x2 area) */
function drawHub(
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number
): void {
  const hubColor = BUILDING_PALETTE.hub.hex;
  ctx.fillStyle = hubColor;

  for (let dy = 0; dy < HUB_SIZE; dy++) {
    for (let dx = 0; dx < HUB_SIZE; dx++) {
      const pxX = (originX + dx) * TILE_SCALE;
      const pxY = (originY + dy) * TILE_SCALE;
      ctx.fillRect(pxX, pxY, TILE_SCALE, TILE_SCALE);
    }
  }

  // Hub outline
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 1;
  ctx.strokeRect(
    originX * TILE_SCALE,
    originY * TILE_SCALE,
    HUB_SIZE * TILE_SCALE,
    HUB_SIZE * TILE_SCALE
  );
}

/** Draw camera view rectangle */
function drawCameraView(
  ctx: CanvasRenderingContext2D,
  cameraX: number,
  cameraY: number,
  viewWidthTiles: number,
  viewHeightTiles: number
): void {
  const viewWidthPx = viewWidthTiles * TILE_SCALE;
  const viewHeightPx = viewHeightTiles * TILE_SCALE;
  
  ctx.strokeStyle = "#00FF00";
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 2]);
  ctx.strokeRect(cameraX * TILE_SCALE, cameraY * TILE_SCALE, viewWidthPx, viewHeightPx);
  ctx.setLineDash([]);
}

/** Draw player/cursor marker */
function drawPlayerMarker(
  ctx: CanvasRenderingContext2D,
  tileX: number,
  tileY: number
): void {
  const pxX = tileX * TILE_SCALE + TILE_SCALE / 2;
  const pxY = tileY * TILE_SCALE + TILE_SCALE / 2;
  
  ctx.fillStyle = "#FFFF00";
  ctx.beginPath();
  ctx.arc(pxX, pxY, 3, 0, Math.PI * 2);
  ctx.fill();
  
  ctx.strokeStyle = "#000000";
  ctx.lineWidth = 1;
  ctx.stroke();
}

// ============================================================================
// Minimap Rendering
// ============================================================================

/** Render the entire minimap */
function renderMinimap(state: MinimapState, cameraViewport?: CameraViewport): void {
  const ctx = state.canvas.getContext("2d");
  if (!ctx || !state.world) return;

  const world = state.world;

  // Clear canvas
  ctx.clearRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);

  // Draw background
  ctx.fillStyle = "#1a1a2e";
  ctx.fillRect(0, 0, MINIMAP_SIZE, MINIMAP_SIZE);

  const worldHeight = world.height;
  const worldWidth = world.width;
  const maxY = Math.min(worldHeight, MAP_SIZE);
  const maxX = Math.min(worldWidth, MAP_SIZE);

  const drawTerrainLayer = (targetCtx: CanvasRenderingContext2D) => {
    for (let y = 0; y < maxY; y++) {
      const row = world.tiles[y];
      if (!row) continue;

      for (let x = 0; x < maxX; x++) {
        const tile = row[x];
        if (!tile) continue;
        drawTile(targetCtx, x, y, tile);
      }
    }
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
      const offCtx = typeof offCanvas.getContext === "function" ? offCanvas.getContext("2d") : null;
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

  // Draw camera view rectangle - use provided viewport or fallback to options
  let camLeft: number, camTop: number, camWidth: number, camHeight: number;
  
  if (cameraViewport) {
    camLeft = cameraViewport.left;
    camTop = cameraViewport.top;
    camWidth = cameraViewport.width;
    camHeight = cameraViewport.height;
  } else if (state.options.cameraX !== undefined && state.options.cameraY !== undefined) {
    // Fallback to deprecated cameraX/cameraY
    camLeft = state.options.cameraX;
    camTop = state.options.cameraY;
    camWidth = CAMERA_VIEW_TILES_X;
    camHeight = CAMERA_VIEW_TILES_Y;
  } else {
    // No camera position specified
    camLeft = camTop = camWidth = camHeight = 0;
  }
  
  if (camWidth > 0 && camHeight > 0) {
    drawCameraView(ctx, camLeft, camTop, camWidth, camHeight);
    
    // Draw player marker at center of camera view
    const playerX = camLeft + Math.floor(camWidth / 2);
    const playerY = camTop + Math.floor(camHeight / 2);
    drawPlayerMarker(ctx, playerX, playerY);
  }
}

// ============================================================================
// Event Handlers
// ============================================================================

/** Handle canvas click for navigation (expects already-scaled canvas coordinates) */
function handleClick(
  state: MinimapState,
  canvasPos: { x: number; y: number }
): void {
  const tileX = Math.floor(canvasPos.x / TILE_SCALE);
  const tileY = Math.floor(canvasPos.y / TILE_SCALE);

  // Clamp to map bounds
  const clampedX = Math.max(0, Math.min(tileX, (state.world?.width ?? 1) - 1));
  const clampedY = Math.max(0, Math.min(tileY, (state.world?.height ?? 1) - 1));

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
  minimapContainer.style.display = isContainerVisible ? "block" : "none";
  // If initialCollapsed is true, hide the canvas but keep the container visible
  if (isInitialCollapsed) {
    canvas.style.display = "none";
  }
  
  // Set touchAction to none to prevent scrolling/zooming on mobile during touch interactions
  canvas.style.touchAction = "none";
  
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
  
  // Setup event handlers
  let isPointerDown = false;
  
  const handlePointerDown = (event: Event) => {
    const pointerEvent = event as PointerEvent | TouchEvent;
    if (event.target !== canvas || !currentMinimap) return;
    
    let clientX: number, clientY: number;
    
    if ("clientX" in pointerEvent && "clientY" in pointerEvent) {
      // PointerEvent or MouseEvent
      clientX = pointerEvent.clientX;
      clientY = pointerEvent.clientY;
    } else if ("touches" in pointerEvent && pointerEvent.touches.length > 0) {
      // TouchEvent
      const touch = pointerEvent.touches[0];
      if (!touch) return;
      clientX = touch.clientX;
      clientY = touch.clientY;
    } else {
      return;
    }
    
    const rect = canvas.getBoundingClientRect();
    const scaled = scaleCoordinates(clientX, clientY, rect);
    
    isPointerDown = true;
    dragState.isDragging = true;
    dragState.lastX = scaled.x;
    dragState.lastY = scaled.y;
    
    handleClick(currentMinimap, scaled);
  };
  
  const handlePointerUp = () => {
    isPointerDown = false;
    dragState.isDragging = false;
  };
  
  const handlePointerMove = (event: Event) => {
    const pointerEvent = event as PointerEvent | TouchEvent;
    if (!isPointerDown || event.target !== canvas || !currentMinimap) return;
    
    let clientX: number, clientY: number;
    
    if ("clientX" in pointerEvent && "clientY" in pointerEvent) {
      // PointerEvent or MouseEvent
      clientX = pointerEvent.clientX;
      clientY = pointerEvent.clientY;
    } else if ("touches" in pointerEvent && pointerEvent.touches.length > 0) {
      // TouchEvent
      const touch = pointerEvent.touches[0];
      if (!touch) return;
      clientX = touch.clientX;
      clientY = touch.clientY;
    } else {
      return;
    }
    
    const rect = canvas.getBoundingClientRect();
    const scaled = scaleCoordinates(clientX, clientY, rect);
    
    handleDrag(currentMinimap, scaled);
  };
  
  const handlePointerCancel = () => {
    isPointerDown = false;
    dragState.isDragging = false;
  };
  
  // Add pointer/touch event listeners to canvas
  canvas.addEventListener("pointerdown", handlePointerDown);
  
  // Keep mousedown for backward compatibility with existing code
  const handleMouseDownCompat = (event: MouseEvent) => {
    if (event.target === canvas && currentMinimap) {
      // Convert mouse coordinates to scaled coordinates
      const rect = canvas.getBoundingClientRect();
      const scaled = scaleCoordinates(event.clientX, event.clientY, rect);
      
      isPointerDown = true;
      dragState.isDragging = true;
      dragState.lastX = scaled.x;
      dragState.lastY = scaled.y;
      
      handleClick(currentMinimap, scaled);
    }
  };
  
  const handleMouseUpCompat = () => {
    isPointerDown = false;
    dragState.isDragging = false;
  };
  
  const handleMouseMoveCompat = (event: MouseEvent) => {
    if (!isPointerDown || event.target !== canvas || !currentMinimap) return;
    
    const rect = canvas.getBoundingClientRect();
    const scaled = scaleCoordinates(event.clientX, event.clientY, rect);
    
    handleDrag(currentMinimap, scaled);
  };
  
  canvas.addEventListener("mousedown", handleMouseDownCompat);
  
  // Only add global event listeners if window is available (browser environment)
  if (typeof window !== "undefined") {
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointercancel", handlePointerCancel);
    
    // Fallback touch event listeners for browsers without full pointer event support
    window.addEventListener("touchstart", handlePointerDown, { passive: false });
    window.addEventListener("touchend", handlePointerUp);
    window.addEventListener("touchmove", handlePointerMove, { passive: false });
    window.addEventListener("touchcancel", handlePointerCancel);
    
    // Mouse compatibility global listeners
    window.addEventListener("mouseup", handleMouseUpCompat);
    window.addEventListener("mousemove", handleMouseMoveCompat);
  }
  
  // Toggle button handler - only hide/show canvas, not the entire container
  const handleToggle = () => {
    isCanvasVisible = !isCanvasVisible;
    canvas.style.display = isCanvasVisible ? "block" : "none";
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
      canvas.removeEventListener("mousedown", handleMouseDownCompat);
      
      // Only remove global event listeners if window is available
      if (typeof window !== "undefined") {
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointercancel", handlePointerCancel);
        
        // Remove touch fallback listeners
        window.removeEventListener("touchstart", handlePointerDown);
        window.removeEventListener("touchend", handlePointerUp);
        window.removeEventListener("touchmove", handlePointerMove);
        window.removeEventListener("touchcancel", handlePointerCancel);
        
        // Remove mouse compatibility listeners
        window.removeEventListener("mouseup", handleMouseUpCompat);
        window.removeEventListener("mousemove", handleMouseMoveCompat);
      }
      
      toggleButton.removeEventListener("click", handleToggle);
      minimapContainer.remove();
      currentMinimap = null;
    },
    
    /** Set minimap visibility */
    setVisible(visible: boolean): void {
      isCanvasVisible = visible;
      canvas.style.display = visible ? "block" : "none";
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
