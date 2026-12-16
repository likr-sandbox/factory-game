// Isometric overlay controllers: PlacementGhost, BeltDragPreview, and ModeOverlay
import type { Scene, GameObjects } from "phaser";
import type { Direction, BuildingType } from "../sim/types";
import type { DemolishRect } from "./input";
import { getBuildingTextureKey } from "./sprites/buildings";
import {
  tileToScreen,
  getTileDiamondPoints,
  screenToTile,
  directionToIsoDelta,
  ISO_ORIGIN_X,
  ISO_ORIGIN_Y,
  ISO_HALF_W,
  ISO_HALF_H,
  OVERLAY_DEPTH,
  GHOST_DEPTH,
  WEBMCP_HIGHLIGHT_DEPTH,
  type Point,
} from "./iso";

const MAP_GRID_SIZE = 64;

function tileCornerToScreen(tx: number, ty: number): Point {
  return {
    x: ISO_ORIGIN_X + (tx - ty) * ISO_HALF_W,
    y: ISO_ORIGIN_Y + (tx + ty) * ISO_HALF_H,
  };
}

function getRectDiamondPoints(
  x: number,
  y: number,
  width: number,
  height: number
): [Point, Point, Point, Point] {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  return [
    tileCornerToScreen(x, y),
    tileCornerToScreen(x + w, y),
    tileCornerToScreen(x + w, y + h),
    tileCornerToScreen(x, y + h),
  ];
}

function tracePolygon(
  graphics: GameObjects.Graphics,
  pts: readonly Point[]
): void {
  if (pts.length === 0) return;
  graphics.beginPath();
  graphics.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) {
    graphics.lineTo(pts[i]!.x, pts[i]!.y);
  }
  graphics.closePath();
}

/**
 * PlacementGhost manages a semi-transparent isometric preview sprite for building placement
 */
export class PlacementGhost {
  private sprite: GameObjects.Sprite | null = null;
  private scene: Scene;
  private graphics: GameObjects.Graphics | null = null;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  /**
   * Show the placement ghost at the given tile position
   */
  show(
    tileX: number,
    tileY: number,
    building: BuildingType,
    direction: Direction,
    valid: boolean = true
  ): void {
    const textureKey = `${getBuildingTextureKey(building, direction, 0)}_ok`;
    if (!this.sprite) {
      this.sprite = this.scene.add.sprite(0, 0, textureKey);
      this.sprite.setOrigin?.(0.5, 0.75);
      this.sprite.setAlpha(0.5);
      this.sprite.setDepth(GHOST_DEPTH);
    } else {
      this.sprite.setTexture(textureKey);
      this.sprite.setOrigin?.(0.5, 0.75);
      this.sprite.setDepth(GHOST_DEPTH);
    }

    const isHub = building === "hub";
    const screenPos = isHub
      ? tileToScreen(tileX + 0.5, tileY + 0.5)
      : tileToScreen(tileX, tileY);
    this.sprite.setPosition(screenPos.x, screenPos.y);
    this.sprite.setVisible(true);

    if (!this.graphics) {
      this.graphics = this.scene.add.graphics();
      this.graphics.setDepth(GHOST_DEPTH + 1);
    } else {
      this.graphics.setDepth(GHOST_DEPTH + 1);
    }

    this.graphics.clear();

    const color = valid ? 0x00ff00 : 0xff0000;
    const diamond = isHub
      ? getRectDiamondPoints(tileX, tileY, 2, 2)
      : getTileDiamondPoints(tileX, tileY);

    this.graphics.fillStyle(color, 0.14);
    tracePolygon(this.graphics, diamond);
    this.graphics.fillPath?.();

    this.graphics.lineStyle(2, color, 0.85);
    tracePolygon(this.graphics, diamond);
    this.graphics.strokePath();

    // Draw isometric direction arrow from footprint center
    this.drawDirectionArrow(direction, screenPos.x, screenPos.y, valid);

    this.graphics.setVisible(true);
  }

  /**
   * Draw an isometric arrow indicating the building's direction
   */
  private drawDirectionArrow(
    direction: Direction,
    centerX: number,
    centerY: number,
    valid: boolean
  ): void {
    if (!this.graphics) return;

    const delta = directionToIsoDelta(direction);
    const len = Math.hypot(delta.dx, delta.dy) || 1;
    const ux = delta.dx / len;
    const uy = delta.dy / len;
    const px = -uy;
    const py = ux;

    const startX = centerX - ux * 6;
    const startY = centerY - uy * 6;
    const endX = centerX + ux * 16;
    const endY = centerY + uy * 16;

    const headLen = 6;
    const headWidth = 5;
    const hx1 = endX - ux * headLen + px * headWidth;
    const hy1 = endY - uy * headLen + py * headWidth;
    const hx2 = endX - ux * headLen - px * headWidth;
    const hy2 = endY - uy * headLen - py * headWidth;

    const arrowColor = valid ? 0x00ff00 : 0xff0000;
    this.graphics.lineStyle(3, arrowColor, 0.85);
    this.graphics.beginPath();
    this.graphics.moveTo(startX, startY);
    this.graphics.lineTo(endX, endY);
    this.graphics.moveTo(endX, endY);
    this.graphics.lineTo(hx1, hy1);
    this.graphics.moveTo(endX, endY);
    this.graphics.lineTo(hx2, hy2);
    this.graphics.strokePath();
  }

  /**
   * Hide the placement ghost
   */
  hide(): void {
    if (this.sprite) {
      this.sprite.setVisible(false);
    }
    if (this.graphics) {
      this.graphics.clear();
      this.graphics.setVisible(false);
    }
  }

  /**
   * Update the ghost position and direction
   */
  update(
    tileX: number,
    tileY: number,
    building: BuildingType,
    direction: Direction,
    valid: boolean = true
  ): void {
    this.show(tileX, tileY, building, direction, valid);
  }

  /**
   * Destroy the ghost sprite and graphics
   */
  destroy(): void {
    if (this.sprite) {
      this.sprite.destroy();
      this.sprite = null;
    }
    if (this.graphics) {
      this.graphics.destroy();
      this.graphics = null;
    }
  }
}

/**
 * Tile validity status for belt path
 */
export interface BeltPathTile {
  x: number;
  y: number;
  valid: boolean;
}

/**
 * BeltDragPreview manages isometric diamond previews for L-shaped belt dragging
 * and rectangular drag-demolish areas.
 */
export class BeltDragPreview {
  private graphics: GameObjects.Graphics | null = null;
  private scene: Scene;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  private ensureGraphics(): GameObjects.Graphics {
    if (!this.graphics) {
      this.graphics = this.scene.add.graphics();
      this.graphics.setDepth(OVERLAY_DEPTH + 10);
    } else {
      this.graphics.setDepth(OVERLAY_DEPTH + 10);
    }
    return this.graphics;
  }

  /**
   * Show the belt drag preview along the L-shaped path from start to end
   */
  show(
    _startX: number,
    _startY: number,
    _endX: number,
    _endY: number,
    path: BeltPathTile[]
  ): void {
    const g = this.ensureGraphics();
    g.clear();

    for (const tile of path) {
      const diamond = getTileDiamondPoints(tile.x, tile.y);
      const color = tile.valid ? 0x00ff00 : 0xff0000;

      g.fillStyle(color, 0.24);
      tracePolygon(g, diamond);
      g.fillPath?.();

      g.lineStyle(2, color, 0.65);
      tracePolygon(g, diamond);
      g.strokePath();
    }

    g.setVisible(true);
  }

  /**
   * Show rectangular drag-demolish preview in isometric tile diamonds
   */
  showDemolishRect(rect: DemolishRect): void {
    if (rect.width <= 0 || rect.height <= 0) {
      this.hide();
      return;
    }

    const g = this.ensureGraphics();
    g.clear();

    const startX = Math.max(0, rect.x);
    const startY = Math.max(0, rect.y);
    const endX = Math.min(MAP_GRID_SIZE - 1, rect.x + rect.width - 1);
    const endY = Math.min(MAP_GRID_SIZE - 1, rect.y + rect.height - 1);

    for (let ty = startY; ty <= endY; ty++) {
      for (let tx = startX; tx <= endX; tx++) {
        const diamond = getTileDiamondPoints(tx, ty);
        g.fillStyle(0xff0000, 0.22);
        tracePolygon(g, diamond);
        g.fillPath?.();

        g.lineStyle(1, 0xff0000, 0.5);
        tracePolygon(g, diamond);
        g.strokePath();
      }
    }

    // Crisp outer boundary around entire demolish rectangle
    const outerDiamond = getRectDiamondPoints(
      rect.x,
      rect.y,
      rect.width,
      rect.height
    );
    g.lineStyle(2, 0xff0000, 0.9);
    tracePolygon(g, outerDiamond);
    g.strokePath();

    g.setVisible(true);
  }

  /**
   * Hide the drag preview
   */
  hide(): void {
    if (this.graphics) {
      this.graphics.clear();
      this.graphics.setVisible(false);
    }
  }

  /**
   * Destroy the graphics object
   */
  destroy(): void {
    if (this.graphics) {
      this.graphics.destroy();
      this.graphics = null;
    }
  }
}

/**
 * ModeOverlay manages mode-specific isometric visual overlays:
 * - camera.worldView-culled isometric tile diamond grid (OVERLAY_DEPTH = 2000)
 * - Red dashed isometric diamond for demolish hover
 * - Cyan solid isometric diamond for inspect selection
 * - WebMCP AI target highlight (WEBMCP_HIGHLIGHT_DEPTH = 2800) with timestamp expiry
 */
export class ModeOverlay {
  private graphics: GameObjects.Graphics | null = null;
  private highlightGraphics: GameObjects.Graphics | null = null;
  private scene: Scene;
  private mode: "place" | "pan" | "demolish" | "inspect" = "place";
  private hoveredTile: { x: number; y: number } | null = null;
  private selectedTile: { x: number; y: number } | null = null;
  private lastViewportKey: string | null = null;
  private isHidden = false;
  private activeHighlight: {
    x: number;
    y: number;
    width: number;
    height: number;
    expiresAt: number;
  } | null = null;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  private isGridMode(
    mode: "place" | "pan" | "demolish" | "inspect" = this.mode
  ): boolean {
    return mode === "place" || mode === "pan" || mode === "demolish";
  }

  private getGridBounds(): {
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null {
    const camera = this.scene.cameras?.main as
      | {
          scrollX: number;
          scrollY: number;
          width: number;
          height: number;
          zoom?: number;
          worldView?: {
            x: number;
            y: number;
            right: number;
            bottom: number;
            width: number;
            height: number;
          };
        }
      | undefined;
    if (!camera) return null;

    let minWx: number;
    let minWy: number;
    let maxWx: number;
    let maxWy: number;

    const wv = camera.worldView;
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
      maxWx = camera.scrollX + camera.width / zoom;
      maxWy = camera.scrollY + camera.height / zoom;
    }

    const corners = [
      screenToTile(minWx, minWy),
      screenToTile(maxWx, minWy),
      screenToTile(maxWx, maxWy),
      screenToTile(minWx, maxWy),
    ];

    let minTx = Infinity;
    let maxTx = -Infinity;
    let minTy = Infinity;
    let maxTy = -Infinity;

    for (const c of corners) {
      if (c.x < minTx) minTx = c.x;
      if (c.x > maxTx) maxTx = c.x;
      if (c.y < minTy) minTy = c.y;
      if (c.y > maxTy) maxTy = c.y;
    }

    return {
      left: minTx,
      top: minTy,
      right: maxTx + 1,
      bottom: maxTy + 1,
    };
  }

  private getCurrentViewportKey(): string | null {
    const bounds = this.getGridBounds();
    if (!bounds) return null;
    return `${bounds.left},${bounds.top},${bounds.right},${bounds.bottom}`;
  }

  private canSkipRedraw(propertyUnchanged: boolean): boolean {
    if (this.graphics === null || this.isHidden || !propertyUnchanged) {
      return false;
    }
    if (!this.isGridMode()) {
      return true;
    }
    return this.getCurrentViewportKey() === this.lastViewportKey;
  }

  /**
   * Set the current input mode and update overlay accordingly
   */
  setMode(mode: "place" | "pan" | "demolish" | "inspect"): void {
    const modeUnchanged = this.mode === mode;
    if (this.canSkipRedraw(modeUnchanged)) {
      return;
    }
    this.mode = mode;
    if (this.mode !== "demolish") {
      this.hoveredTile = null;
    }
    this.update();
  }

  /**
   * Update the hovered tile for demolish mode
   */
  setHoveredTile(x: number | null, y: number | null): void {
    const nextHovered = x === null || y === null ? null : { x, y };
    const isSame =
      (this.hoveredTile === null && nextHovered === null) ||
      (this.hoveredTile !== null &&
        nextHovered !== null &&
        this.hoveredTile.x === nextHovered.x &&
        this.hoveredTile.y === nextHovered.y);
    if (this.canSkipRedraw(isSame)) {
      return;
    }
    this.hoveredTile = nextHovered;
    this.update();
  }

  /**
   * Update the selected tile for inspect mode
   */
  setSelectedTile(x: number | null, y: number | null): void {
    const nextSelected = x === null || y === null ? null : { x, y };
    const isSame =
      (this.selectedTile === null && nextSelected === null) ||
      (this.selectedTile !== null &&
        nextSelected !== null &&
        this.selectedTile.x === nextSelected.x &&
        this.selectedTile.y === nextSelected.y);
    if (this.canSkipRedraw(isSame)) {
      return;
    }
    this.selectedTile = nextSelected;
    this.update();
  }

  /**
   * Highlight a single tile for WebMCP tool feedback (WEBMCP_HIGHLIGHT_DEPTH = 2800)
   */
  highlightTile(
    x: number,
    y: number,
    durationMs: number = 1500,
    nowMs: number = Date.now()
  ): void {
    this.highlightRect(x, y, 1, 1, durationMs, nowMs);
  }

  /**
   * Highlight a rectangular tile area for WebMCP tool feedback (WEBMCP_HIGHLIGHT_DEPTH = 2800)
   */
  highlightRect(
    x: number,
    y: number,
    width: number,
    height: number,
    durationMs: number = 1500,
    nowMs: number = Date.now()
  ): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const ttl = Math.max(1, durationMs);
    this.activeHighlight = {
      x,
      y,
      width: w,
      height: h,
      expiresAt: nowMs + ttl,
    };

    if (!this.highlightGraphics) {
      this.highlightGraphics = this.scene.add.graphics();
    }
    this.highlightGraphics.setDepth(WEBMCP_HIGHLIGHT_DEPTH);
    this.drawWebMcpHighlight();

    // Optional Phaser timer cleanup when running inside Phaser scene; never required in headless tests
    const timeApi = (
      this.scene as {
        time?: { delayedCall?: (delay: number, cb: () => void) => unknown };
      }
    ).time;
    timeApi?.delayedCall?.(ttl + 16, () => {
      this.updateHighlight(Date.now());
    });
  }

  /**
   * Clear WebMCP highlight if timestamp has expired
   */
  updateHighlight(nowMs: number = Date.now()): void {
    if (!this.activeHighlight) return;
    if (nowMs >= this.activeHighlight.expiresAt) {
      this.clearHighlight();
    }
  }

  /**
   * Immediately clear the WebMCP highlight graphics
   */
  clearHighlight(): void {
    this.activeHighlight = null;
    if (this.highlightGraphics) {
      this.highlightGraphics.clear();
      this.highlightGraphics.setVisible(false);
    }
  }

  private drawWebMcpHighlight(): void {
    if (!this.highlightGraphics || !this.activeHighlight) return;

    const { x, y, width, height } = this.activeHighlight;
    const diamond = getRectDiamondPoints(x, y, width, height);

    this.highlightGraphics.clear();
    this.highlightGraphics.fillStyle(0x00e5ff, 0.18);
    tracePolygon(this.highlightGraphics, diamond);
    this.highlightGraphics.fillPath?.();

    this.highlightGraphics.lineStyle(3, 0x00e5ff, 0.95);
    tracePolygon(this.highlightGraphics, diamond);
    this.highlightGraphics.strokePath();

    // Inner accent ring
    this.highlightGraphics.lineStyle(1, 0xffd166, 0.85);
    const inset = 2;
    const inner: [Point, Point, Point, Point] = [
      { x: diamond[0].x, y: diamond[0].y + inset },
      { x: diamond[1].x - inset * 2, y: diamond[1].y },
      { x: diamond[2].x, y: diamond[2].y - inset },
      { x: diamond[3].x + inset * 2, y: diamond[3].y },
    ];
    tracePolygon(this.highlightGraphics, inner);
    this.highlightGraphics.strokePath();

    this.highlightGraphics.setVisible(true);
  }

  /**
   * Draw or update all overlays based on current mode and state
   */
  private update(): void {
    if (!this.graphics) {
      this.graphics = this.scene.add.graphics();
      this.graphics.setDepth(OVERLAY_DEPTH);
    } else {
      this.graphics.setDepth(OVERLAY_DEPTH);
    }

    this.graphics.clear();
    this.isHidden = false;

    if (this.isGridMode()) {
      this.drawGrid();
    } else {
      this.lastViewportKey = null;
    }

    if (this.mode === "demolish" && this.hoveredTile) {
      this.drawDemolishHover(this.hoveredTile.x, this.hoveredTile.y);
    }

    if (this.mode === "inspect" && this.selectedTile) {
      this.drawInspectSelection(this.selectedTile.x, this.selectedTile.y);
    }

    this.updateHighlight();
    this.graphics.setVisible(true);
  }

  /**
   * Draw a camera.worldView-culled isometric diamond grid across the visible 64x64 map area
   */
  private drawGrid(): void {
    if (!this.graphics) return;

    const bounds = this.getGridBounds();
    if (!bounds) return;

    this.lastViewportKey = `${bounds.left},${bounds.top},${bounds.right},${bounds.bottom}`;

    const minTx = Math.max(0, bounds.left);
    const maxTx = Math.min(MAP_GRID_SIZE, bounds.right);
    const minTy = Math.max(0, bounds.top);
    const maxTy = Math.min(MAP_GRID_SIZE, bounds.bottom);

    if (minTx >= maxTx || minTy >= maxTy) {
      return;
    }

    this.graphics.lineStyle(1, 0xffffff, 0.15);
    this.graphics.beginPath();

    // Lines along constant tx (NW -> SE / NE -> SW grid axes)
    for (let tx = minTx; tx <= maxTx; tx++) {
      const start = tileCornerToScreen(tx, minTy);
      const end = tileCornerToScreen(tx, maxTy);
      this.graphics.moveTo(start.x, start.y);
      this.graphics.lineTo(end.x, end.y);
    }

    // Lines along constant ty
    for (let ty = minTy; ty <= maxTy; ty++) {
      const start = tileCornerToScreen(minTx, ty);
      const end = tileCornerToScreen(maxTx, ty);
      this.graphics.moveTo(start.x, start.y);
      this.graphics.lineTo(end.x, end.y);
    }

    this.graphics.strokePath();
  }

  /**
   * Draw a red dashed isometric diamond around the hovered tile in demolish mode
   */
  private drawDemolishHover(x: number, y: number): void {
    if (!this.graphics) return;

    const diamond = getTileDiamondPoints(x, y);
    this.graphics.lineStyle(2, 0xff0000, 0.85);
    this.graphics.beginPath();

    const segments = 4;
    for (let edge = 0; edge < 4; edge++) {
      const a = diamond[edge]!;
      const b = diamond[(edge + 1) % 4]!;
      for (let s = 0; s < segments; s++) {
        const t0 = s / segments;
        const t1 = (s + 0.55) / segments;
        this.graphics.moveTo(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0);
        this.graphics.lineTo(a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1);
      }
    }

    this.graphics.strokePath();
  }

  /**
   * Draw a cyan solid isometric diamond around the selected tile in inspect mode
   */
  private drawInspectSelection(x: number, y: number): void {
    if (!this.graphics) return;

    const diamond = getTileDiamondPoints(x, y);
    this.graphics.lineStyle(3, 0x00ffff, 0.9);
    tracePolygon(this.graphics, diamond);
    this.graphics.strokePath();
  }

  /**
   * Hide all overlays
   */
  hide(): void {
    if (this.graphics) {
      this.graphics.clear();
      this.graphics.setVisible(false);
    }
    this.clearHighlight();
    this.isHidden = true;
    this.lastViewportKey = null;
  }

  /**
   * Destroy the graphics objects
   */
  destroy(): void {
    if (this.graphics) {
      this.graphics.destroy();
      this.graphics = null;
    }
    if (this.highlightGraphics) {
      this.highlightGraphics.destroy();
      this.highlightGraphics = null;
    }
    this.activeHighlight = null;
    this.isHidden = false;
    this.lastViewportKey = null;
  }
}
