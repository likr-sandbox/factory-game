// Isometric overlay controllers: PlacementGhost, BeltDragPreview, and ModeOverlay
import type { Scene, GameObjects } from "phaser";
import type { Direction, BuildingType, WorldState, UndergroundMode, BuildingState, UpgradeLevel } from "../sim/types";
import type { DemolishRect, PlacementValidity } from "./input";
import { inferUndergroundMode, resolveBuildingAt } from "../sim/actions";
import { canAcceptFromDirection } from "../sim/buffers";
import { getUndergroundRange } from "../sim/catalog";
import {
  getBuildingFootprint,
  getBuildingFrontOutputPorts,
  isSteamTurbineLakeside,
  normalizeVariantId,
} from "../sim/variants";
import { getBuildingUpgradeLevel, getEffectiveSensorRange } from "../sim/upgrades";
import { directionDelta, getTile, inBounds, oppositeDirection } from "../sim/world";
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

function getPlacementStatusColor(status: PlacementValidity): number {
  switch (status) {
    case "valid":
      return 0x00ff00;
    case "replace":
      return 0xe8a838;
    case "invalid":
      return 0xff0000;
  }
}

const ALL_CARDINAL_DIRECTIONS: readonly Direction[] = ["N", "E", "S", "W"];
const THERMAL_MACHINE_TYPES: ReadonlySet<BuildingType> = new Set([
  "smelter",
  "assembler",
  "recycler",
]);

export interface BuildingPortSpec {
  inputs: Direction[];
  outputs: Direction[];
}

/**
 * Compute input and output port sides for a building footprint, strictly aligned
 * with simulation `canAcceptFromDirection` rules.
 */
export function getBuildingPortSpec(
  type: BuildingType,
  direction: Direction,
  undergroundMode?: UndergroundMode | null,
  variantId?: string
): BuildingPortSpec {
  const probe = {
    type,
    direction,
    variantId,
    undergroundMode: undergroundMode ?? undefined,
  } as BuildingState;

  const inputs: Direction[] = [];
  for (const side of ALL_CARDINAL_DIRECTIONS) {
    if (canAcceptFromDirection(probe, oppositeDirection(side))) {
      inputs.push(side);
    }
  }

  let outputs: Direction[] = [];
  if (
    type === "miner" ||
    type === "belt" ||
    type === "smelter" ||
    type === "assembler" ||
    type === "recycler" ||
    type === "splitter" ||
    type === "filter_splitter" ||
    (type === "underground_belt" && undergroundMode === "out")
  ) {
    outputs = [direction];
  }

  return { inputs, outputs };
}

function drawInputChevronAtTile(
  graphics: GameObjects.Graphics,
  tx: number,
  ty: number,
  side: Direction
): void {
  const center = tileToScreen(tx, ty);
  const iso = directionToIsoDelta(side);
  const len = Math.hypot(iso.dx, iso.dy) || 1;
  const ux = iso.dx / len;
  const uy = iso.dy / len;
  const px = -uy;
  const py = ux;

  const edgeDist = 0.5 * len;
  const mx = center.x + ux * edgeDist;
  const my = center.y + uy * edgeDist;

  const tipX = mx - ux * 2;
  const tipY = my - uy * 2;
  const w1x = mx + ux * 5 + px * 4.5;
  const w1y = my + uy * 5 + py * 4.5;
  const w2x = mx + ux * 5 - px * 4.5;
  const w2y = my + uy * 5 - py * 4.5;

  graphics.beginPath();
  graphics.moveTo(w1x, w1y);
  graphics.lineTo(tipX, tipY);
  graphics.lineTo(w2x, w2y);
  graphics.strokePath();
}

function drawOutputArrowAtTile(
  graphics: GameObjects.Graphics,
  tx: number,
  ty: number,
  side: Direction
): void {
  const center = tileToScreen(tx, ty);
  const iso = directionToIsoDelta(side);
  const len = Math.hypot(iso.dx, iso.dy) || 1;
  const ux = iso.dx / len;
  const uy = iso.dy / len;
  const px = -uy;
  const py = ux;

  const edgeDist = 0.5 * len;
  const mx = center.x + ux * edgeDist;
  const my = center.y + uy * edgeDist;

  const stemX = mx - ux * 2;
  const stemY = my - uy * 2;
  const tipX = mx + ux * 8;
  const tipY = my + uy * 8;
  const w1x = tipX - ux * 4.5 + px * 4;
  const w1y = tipY - uy * 4.5 + py * 4;
  const w2x = tipX - ux * 4.5 - px * 4;
  const w2y = tipY - uy * 4.5 - py * 4;

  graphics.beginPath();
  graphics.moveTo(stemX, stemY);
  graphics.lineTo(tipX, tipY);
  graphics.moveTo(tipX, tipY);
  graphics.lineTo(w1x, w1y);
  graphics.moveTo(tipX, tipY);
  graphics.lineTo(w2x, w2y);
  graphics.strokePath();
}

function drawPortIndicators(
  graphics: GameObjects.Graphics,
  tileX: number,
  tileY: number,
  type: BuildingType,
  direction: Direction,
  undergroundMode?: UndergroundMode | null,
  alphaScale: number = 1,
  variantId?: string
): void {
  const { inputs, outputs } = getBuildingPortSpec(type, direction, undergroundMode, variantId);
  if (inputs.length === 0 && outputs.length === 0) return;

  const { width, height } = getBuildingFootprint(type, variantId);

  // Input chevrons (cyan #38BDF8 pointing INWARD toward building edges)
  if (inputs.length > 0) {
    graphics.lineStyle(2, 0x38bdf8, 0.92 * alphaScale);
    if (width === 1 && height === 1) {
      for (const side of inputs) {
        drawInputChevronAtTile(graphics, tileX, tileY, side);
      }
    } else {
      for (const side of inputs) {
        if (side === "N") {
          for (let dx = 0; dx < width; dx++) {
            drawInputChevronAtTile(graphics, tileX + dx, tileY, "N");
          }
        } else if (side === "E") {
          for (let dy = 0; dy < height; dy++) {
            drawInputChevronAtTile(graphics, tileX + width - 1, tileY + dy, "E");
          }
        } else if (side === "S") {
          for (let dx = 0; dx < width; dx++) {
            drawInputChevronAtTile(graphics, tileX + dx, tileY + height - 1, "S");
          }
        } else if (side === "W") {
          for (let dy = 0; dy < height; dy++) {
            drawInputChevronAtTile(graphics, tileX, tileY + dy, "W");
          }
        }
      }
    }
  }

  // Output arrows (emerald/green #34D399 pointing OUTWARD from building front port edges)
  if (outputs.length > 0) {
    graphics.lineStyle(2, 0x34d399, 0.95 * alphaScale);
    if (width === 1 && height === 1) {
      for (const side of outputs) {
        drawOutputArrowAtTile(graphics, tileX, tileY, side);
      }
    } else {
      const frontPorts = getBuildingFrontOutputPorts({
        x: tileX,
        y: tileY,
        direction,
        type,
        variantId,
      });
      for (const port of frontPorts) {
        drawOutputArrowAtTile(graphics, port.portX, port.portY, port.direction);
      }
    }
  }
}

function drawSensorProtectionZone(
  graphics: GameObjects.Graphics,
  sensorX: number,
  sensorY: number,
  faulted: boolean = false,
  alphaScale: number = 1,
  range: number = 1
): void {
  const span = range * 2 + 1;
  const sensorRange = getRectDiamondPoints(sensorX - range, sensorY - range, span, span);
  const strokeColor = faulted ? 0x64748b : 0x34b89a;
  graphics.fillStyle(strokeColor, 0.08 * alphaScale);
  tracePolygon(graphics, sensorRange);
  graphics.fillPath?.();

  graphics.lineStyle(1.5, strokeColor, 0.65 * alphaScale);
  tracePolygon(graphics, sensorRange);
  graphics.strokePath();
}

export interface UndergroundGhostAnalysis {
  mode: UndergroundMode;
  status: "paired" | "out_of_range" | "unpaired";
  partner: BuildingState | null;
  distance: number | null;
  guideEndTile: { x: number; y: number } | null;
}

/**
 * Analyze underground_belt ghost pairing within variant range (4 tiles standard, 8 tiles long_bridge)
 * and out-of-range scan up to 2× range, following same-variant and chain-blocking rules.
 */
export function analyzeUndergroundGhostLink(
  world: WorldState,
  tileX: number,
  tileY: number,
  direction: Direction,
  undergroundMode?: UndergroundMode | null,
  variantId?: string,
  upgradeLevel?: UpgradeLevel
): UndergroundGhostAnalysis | null {
  if (!Number.isInteger(tileX) || !Number.isInteger(tileY)) return null;
  if (!world.tiles || world.tiles.length === 0 || !inBounds(world, tileX, tileY)) return null;

  const currentTile = getTile(world, tileX, tileY);
  const existing = currentTile?.buildingId ? world.buildings[currentTile.buildingId] : undefined;
  const effectiveVariant = normalizeVariantId(
    variantId ?? (existing?.type === "underground_belt" ? existing.variantId : undefined)
  );
  const effectiveMode: UndergroundMode =
    undergroundMode === "in" || undergroundMode === "out"
      ? undergroundMode
      : existing?.type === "underground_belt"
        ? (existing.undergroundMode ?? "in")
        : inferUndergroundMode(world, tileX, tileY, direction, effectiveVariant);
  const range = getUndergroundRange({
    type: "underground_belt",
    variantId: effectiveVariant,
    upgradeLevel,
  });

  const { dx, dy } = directionDelta(direction);
  const stepSign = effectiveMode === "in" ? 1 : -1;
  const partnerMode: UndergroundMode = effectiveMode === "in" ? "out" : "in";

  let guideEndTile: { x: number; y: number } | null = null;
  for (let step = 1; step <= range; step++) {
    const gx = tileX + dx * step * stepSign;
    const gy = tileY + dy * step * stepSign;
    if (!inBounds(world, gx, gy)) break;
    guideEndTile = { x: gx, y: gy };
  }

  const maxVariantRange = getUndergroundRange({
    type: "underground_belt",
    variantId: effectiveVariant,
    upgradeLevel: 3,
  });
  const maxScan = (effectiveMode === "out" ? Math.max(range, maxVariantRange) : range) * 2;
  for (let step = 1; step <= maxScan; step++) {
    const nx = tileX + dx * step * stepSign;
    const ny = tileY + dy * step * stepSign;
    if (!inBounds(world, nx, ny)) break;

    const targetTile = getTile(world, nx, ny);
    if (!targetTile?.buildingId) continue;

    const target = world.buildings[targetTile.buildingId];
    if (
      !target ||
      target.type !== "underground_belt" ||
      target.direction !== direction ||
      normalizeVariantId(target.variantId) !== effectiveVariant
    ) {
      continue;
    }

    const targetMode: UndergroundMode = target.undergroundMode ?? "in";
    if (targetMode === partnerMode) {
      const effectiveLinkRange = effectiveMode === "out" ? getUndergroundRange(target) : range;
      return {
        mode: effectiveMode,
        status: step <= effectiveLinkRange ? "paired" : "out_of_range",
        partner: target,
        distance: step,
        guideEndTile,
      };
    }

    // Intervening same-direction, same-variant, same-mode underground_belt blocks pairing/chaining
    break;
  }

  return {
    mode: effectiveMode,
    status: "unpaired",
    partner: null,
    distance: null,
    guideEndTile,
  };
}

function drawDashedIsoLine(
  graphics: GameObjects.Graphics,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: number,
  alpha: number,
  lineWidth: number = 2
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  if (dist <= 0) return;

  const dashLen = 6;
  const gapLen = 4;
  const stepLen = dashLen + gapLen;
  graphics.lineStyle(lineWidth, color, alpha);
  graphics.beginPath();
  for (let d = 0; d < dist; d += stepLen) {
    const t0 = d / dist;
    const t1 = Math.min(1, (d + dashLen) / dist);
    graphics.moveTo(x0 + dx * t0, y0 + dy * t0);
    graphics.lineTo(x0 + dx * t1, y0 + dy * t1);
  }
  graphics.strokePath();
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
    validOrStatus: boolean | PlacementValidity = true,
    options?: {
      world?: WorldState;
      undergroundMode?: UndergroundMode | null;
      variantId?: string;
      upgradeLevel?: UpgradeLevel;
    }
  ): void {
    const status: PlacementValidity =
      typeof validOrStatus === "boolean"
        ? (validOrStatus ? "valid" : "invalid")
        : validOrStatus;

    let ugAnalysis: UndergroundGhostAnalysis | null = null;
    if (building === "underground_belt" && options?.world) {
      ugAnalysis = analyzeUndergroundGhostLink(
        options.world,
        tileX,
        tileY,
        direction,
        options.undergroundMode,
        options.variantId,
        options.upgradeLevel
      );
    }

    const variantId = options?.variantId;
    const effectiveUgMode: UndergroundMode | null | undefined =
      building === "underground_belt"
        ? (ugAnalysis?.mode ?? options?.undergroundMode ?? "in")
        : undefined;
    const textureVariant =
      building === "underground_belt" && effectiveUgMode === "out" ? "out" : undefined;
    const steamExtra =
      building === "coal_generator" && variantId === "steam_turbine"
        ? {
            inland: options?.world
              ? !isSteamTurbineLakeside(options.world, {
                  x: tileX,
                  y: tileY,
                  type: building,
                  variantId,
                })
              : false,
          }
        : undefined;
    const textureKey = getBuildingTextureKey(
      building,
      direction,
      0,
      textureVariant,
      effectiveUgMode ?? undefined,
      false,
      variantId,
      steamExtra
    );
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

    const footprint = getBuildingFootprint(building, variantId);
    const isMultiTile = footprint.width > 1 || footprint.height > 1;
    const screenPos = tileToScreen(
      tileX + (footprint.width - 1) * 0.5,
      tileY + (footprint.height - 1) * 0.5
    );
    this.sprite.setPosition(screenPos.x, screenPos.y);
    if (ugAnalysis?.status === "out_of_range") {
      this.sprite.setTint?.(0xf59e0b);
    } else {
      this.sprite.clearTint?.();
    }
    this.sprite.setVisible(true);

    if (!this.graphics) {
      this.graphics = this.scene.add.graphics();
      this.graphics.setDepth(GHOST_DEPTH + 1);
    } else {
      this.graphics.setDepth(GHOST_DEPTH + 1);
    }

    this.graphics.clear();

    const color = getPlacementStatusColor(status);
    const diamond = isMultiTile
      ? getRectDiamondPoints(tileX, tileY, footprint.width, footprint.height)
      : getTileDiamondPoints(tileX, tileY);

    this.graphics.fillStyle(color, 0.14);
    tracePolygon(this.graphics, diamond);
    this.graphics.fillPath?.();

    this.graphics.lineStyle(2, color, 0.85);
    tracePolygon(this.graphics, diamond);
    this.graphics.strokePath();

    // Render existing placed sensors' protection zones when placing a sensor or thermal machine
    if (
      options?.world &&
      (building === "sensor" ||
        THERMAL_MACHINE_TYPES.has(building) ||
        variantId === "strip_excavator")
    ) {
      for (const placed of Object.values(options.world.buildings)) {
        if (placed.type !== "sensor") continue;
        if (building === "sensor" && placed.x === tileX && placed.y === tileY) continue;
        const range = getEffectiveSensorRange(placed);
        drawSensorProtectionZone(this.graphics, placed.x, placed.y, placed.faulted, 0.7, range);
      }
    }

    // Sensor Chebyshev monitoring perimeter outline on placement ghost
    if (building === "sensor") {
      const range = getEffectiveSensorRange({
        type: "sensor",
        variantId,
        upgradeLevel: options?.upgradeLevel,
      });
      const span = range * 2 + 1;
      const sensorRange = getRectDiamondPoints(tileX - range, tileY - range, span, span);
      this.graphics.lineStyle(1.5, 0x34b89a, 0.65);
      tracePolygon(this.graphics, sensorRange);
      this.graphics.strokePath();
    }

    // Underground belt 4-tile reach guide, partner dashed line, out-of-range warning, & unpaired indicator
    if (building === "underground_belt" && ugAnalysis) {
      if (ugAnalysis.guideEndTile) {
        const endPos = tileToScreen(ugAnalysis.guideEndTile.x, ugAnalysis.guideEndTile.y);
        drawDashedIsoLine(
          this.graphics,
          screenPos.x,
          screenPos.y,
          endPos.x,
          endPos.y,
          0x94a3b8,
          0.45,
          1.5
        );
        const reachDiamond = getTileDiamondPoints(
          ugAnalysis.guideEndTile.x,
          ugAnalysis.guideEndTile.y
        );
        this.graphics.lineStyle(1, 0x94a3b8, 0.45);
        tracePolygon(this.graphics, reachDiamond);
        this.graphics.strokePath();
      }

      if (ugAnalysis.status === "paired" && ugAnalysis.partner) {
        const partnerPos = tileToScreen(ugAnalysis.partner.x, ugAnalysis.partner.y);
        const linkColor = status === "replace" ? 0xe8a838 : 0x34b89a;
        drawDashedIsoLine(
          this.graphics,
          screenPos.x,
          screenPos.y,
          partnerPos.x,
          partnerPos.y,
          linkColor,
          0.85,
          2
        );
      } else if (ugAnalysis.status === "out_of_range" && ugAnalysis.partner) {
        const partnerPos = tileToScreen(ugAnalysis.partner.x, ugAnalysis.partner.y);
        drawDashedIsoLine(
          this.graphics,
          screenPos.x,
          screenPos.y,
          partnerPos.x,
          partnerPos.y,
          0xef4444,
          0.9,
          2
        );
        // Out-of-range warning indicator above ghost
        this.graphics.fillStyle(0x1e242e, 0.92);
        this.graphics.fillCircle?.(screenPos.x, screenPos.y - 22, 7);
        this.graphics.lineStyle(2, 0xef4444, 0.95);
        this.graphics.strokeCircle?.(screenPos.x, screenPos.y - 22, 7);
        this.graphics.fillStyle(0xef4444, 1);
        this.graphics.fillRect(screenPos.x - 1, screenPos.y - 26, 2, 4);
        this.graphics.fillRect(screenPos.x - 1, screenPos.y - 20.5, 2, 1.5);
      } else {
        // Subtle amber unpaired indicator on ghost
        this.graphics.fillStyle(0x1e242e, 0.85);
        this.graphics.fillCircle?.(screenPos.x, screenPos.y - 20, 6);
        this.graphics.lineStyle(1.5, 0xf59e0b, 0.9);
        this.graphics.strokeCircle?.(screenPos.x, screenPos.y - 20, 6);
      }
    }

    // Draw directional IN/OUT port indicators aligned with canAcceptFromDirection
    drawPortIndicators(
      this.graphics,
      tileX,
      tileY,
      building,
      direction,
      effectiveUgMode,
      1,
      variantId
    );

    // Draw isometric direction arrow from footprint center (sensor uses 3x3 zone only)
    if (building !== "sensor") {
      this.drawDirectionArrow(direction, screenPos.x, screenPos.y, color);
    }

    this.graphics.setVisible(true);
  }

  /**
   * Draw an isometric arrow indicating the building's direction
   */
  private drawDirectionArrow(
    direction: Direction,
    centerX: number,
    centerY: number,
    arrowColor: number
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
      this.sprite.clearTint?.();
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
    validOrStatus: boolean | PlacementValidity = true,
    options?: {
      world?: WorldState;
      undergroundMode?: UndergroundMode | null;
      variantId?: string;
      upgradeLevel?: UpgradeLevel;
    }
  ): void {
    this.show(tileX, tileY, building, direction, validOrStatus, options);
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
  direction?: Direction;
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

      if (tile.direction) {
        const center = tileToScreen(tile.x, tile.y);
        const delta = directionToIsoDelta(tile.direction);
        const len = Math.hypot(delta.dx, delta.dy) || 1;
        const ux = delta.dx / len;
        const uy = delta.dy / len;
        const px = -uy;
        const py = ux;

        const startX = center.x - ux * 6;
        const startY = center.y - uy * 6;
        const endX = center.x + ux * 10;
        const endY = center.y + uy * 10;
        const hx1 = endX - ux * 5 + px * 4;
        const hy1 = endY - uy * 5 + py * 4;
        const hx2 = endX - ux * 5 - px * 4;
        const hy2 = endY - uy * 5 - py * 4;

        g.lineStyle(2, tile.valid ? 0xd9f99d : 0xfca5a5, 0.92);
        g.beginPath();
        g.moveTo(startX, startY);
        g.lineTo(endX, endY);
        g.moveTo(endX, endY);
        g.lineTo(hx1, hy1);
        g.moveTo(endX, endY);
        g.lineTo(hx2, hy2);
        g.strokePath();
      }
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

const MAX_WEBMCP_HIGHLIGHTS = 8;
const WEBMCP_HIGHLIGHT_FADE_MS = 400;

export interface WebMcpHighlightEntry {
  x: number;
  y: number;
  width: number;
  height: number;
  expiresAt: number;
  durationMs: number;
}

/**
 * ModeOverlay manages mode-specific isometric visual overlays:
 * - camera.worldView-culled isometric tile diamond grid (OVERLAY_DEPTH = 2000)
 * - Red dashed isometric diamond for demolish hover
 * - Cyan solid isometric diamond for inspect selection
 * - WebMCP AI target highlight queue (up to 8 concurrent pulsing highlights, WEBMCP_HIGHLIGHT_DEPTH = 2800)
 */
export class ModeOverlay {
  private graphics: GameObjects.Graphics | null = null;
  private highlightGraphics: GameObjects.Graphics | null = null;
  private detailGraphics: GameObjects.Graphics | null = null;
  private scene: Scene;
  private mode: "place" | "pan" | "demolish" | "inspect" = "place";
  private hoveredTile: { x: number; y: number } | null = null;
  private selectedTile: { x: number; y: number } | null = null;
  private world: WorldState | null = null;
  private lastViewportKey: string | null = null;
  private lastResolvedFootprintKey: string | null = null;
  private isHidden = false;
  private activeHighlights: WebMcpHighlightEntry[] = [];

  constructor(scene: Scene) {
    this.scene = scene;
  }

  /**
   * Bind current WorldState for resolving multi-tile (2x2) building footprints on hover/select/highlight.
   */
  setWorld(world: WorldState | null): void {
    this.world = world;
  }

  private resolveTileFootprint(
    x: number,
    y: number,
    world: WorldState | null = this.world
  ): { x: number; y: number; width: number; height: number } {
    if (world) {
      const building = resolveBuildingAt(world, x, y);
      if (building) {
        const fp = getBuildingFootprint(building.type, building.variantId);
        return { x: building.x, y: building.y, width: fp.width, height: fp.height };
      }
    }
    return { x, y, width: 1, height: 1 };
  }

  private computeActiveFootprintKey(): string {
    if (this.mode === "demolish" && this.hoveredTile) {
      const fp = this.resolveTileFootprint(this.hoveredTile.x, this.hoveredTile.y);
      return `d:${fp.x},${fp.y},${fp.width},${fp.height}`;
    }
    if (this.mode === "inspect" && this.selectedTile) {
      const fp = this.resolveTileFootprint(this.selectedTile.x, this.selectedTile.y);
      return `i:${fp.x},${fp.y},${fp.width},${fp.height}`;
    }
    return "";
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
    if (this.computeActiveFootprintKey() !== this.lastResolvedFootprintKey) {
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
  setHoveredTile(x: number | null, y: number | null, world?: WorldState | null): void {
    if (world !== undefined) {
      this.world = world;
    }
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
  setSelectedTile(x: number | null, y: number | null, world?: WorldState | null): void {
    if (world !== undefined) {
      this.world = world;
    }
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
   * Return the number of currently active WebMCP highlights.
   */
  getActiveHighlightCount(): number {
    return this.activeHighlights.length;
  }

  /**
   * Highlight a single tile (or full multi-tile building footprint if resolved in world) for WebMCP tool feedback
   */
  highlightTile(
    x: number,
    y: number,
    durationMs: number = 1500,
    nowMs: number = Date.now(),
    world?: WorldState | null
  ): void {
    const fp = this.resolveTileFootprint(x, y, world ?? this.world);
    this.highlightRect(fp.x, fp.y, fp.width, fp.height, durationMs, nowMs);
  }

  /**
   * Highlight a rectangular tile area for WebMCP tool feedback (WEBMCP_HIGHLIGHT_DEPTH = 2800).
   * Supports up to 8 concurrent pulsing highlights with smooth 400ms fade-out.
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
    this.activeHighlights = this.activeHighlights.filter((entry) => nowMs < entry.expiresAt);
    this.activeHighlights.push({
      x,
      y,
      width: w,
      height: h,
      expiresAt: nowMs + ttl,
      durationMs: ttl,
    });
    while (this.activeHighlights.length > MAX_WEBMCP_HIGHLIGHTS) {
      this.activeHighlights.shift();
    }

    if (!this.highlightGraphics) {
      this.highlightGraphics = this.scene.add.graphics();
    }
    this.highlightGraphics.setDepth(WEBMCP_HIGHLIGHT_DEPTH);
    this.drawWebMcpHighlight(nowMs);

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
   * Prune expired WebMCP highlights and redraw active pulsing/fading entries
   */
  updateHighlight(nowMs: number = Date.now()): void {
    if (this.activeHighlights.length === 0) return;
    this.activeHighlights = this.activeHighlights.filter((entry) => nowMs < entry.expiresAt);
    if (this.activeHighlights.length === 0) {
      this.clearHighlight();
      return;
    }
    this.drawWebMcpHighlight(nowMs);
  }

  /**
   * Immediately clear the WebMCP highlight graphics
   */
  clearHighlight(): void {
    this.activeHighlights = [];
    if (this.highlightGraphics) {
      this.highlightGraphics.clear();
      this.highlightGraphics.setVisible(false);
    }
  }

  private drawWebMcpHighlight(nowMs: number = Date.now()): void {
    if (!this.highlightGraphics || this.activeHighlights.length === 0) return;

    this.highlightGraphics.clear();

    for (const entry of this.activeHighlights) {
      const remaining = Math.max(0, entry.expiresAt - nowMs);
      const fade =
        remaining < WEBMCP_HIGHLIGHT_FADE_MS
          ? Math.max(0, remaining / WEBMCP_HIGHLIGHT_FADE_MS)
          : 1;
      const pulse = 0.78 + 0.22 * Math.sin(nowMs * 0.01);
      const alpha = Math.max(0, Math.min(1, fade * pulse));

      const diamond = getRectDiamondPoints(entry.x, entry.y, entry.width, entry.height);

      this.highlightGraphics.fillStyle(0x38bdf8, 0.18 * fade);
      tracePolygon(this.highlightGraphics, diamond);
      this.highlightGraphics.fillPath?.();

      this.highlightGraphics.lineStyle(3, 0x38bdf8, 0.95 * alpha);
      tracePolygon(this.highlightGraphics, diamond);
      this.highlightGraphics.strokePath();

      // Inner accent ring
      this.highlightGraphics.lineStyle(1, 0xffd166, 0.85 * alpha);
      const inset = 2;
      const inner: [Point, Point, Point, Point] = [
        { x: diamond[0].x, y: diamond[0].y + inset },
        { x: diamond[1].x - inset * 2, y: diamond[1].y },
        { x: diamond[2].x, y: diamond[2].y - inset },
        { x: diamond[3].x + inset * 2, y: diamond[3].y },
      ];
      tracePolygon(this.highlightGraphics, inner);
      this.highlightGraphics.strokePath();
    }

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

    this.lastResolvedFootprintKey = this.computeActiveFootprintKey();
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
   * Draw a red dashed isometric diamond around the hovered tile/building footprint in demolish mode
   */
  private drawDemolishHover(x: number, y: number): void {
    if (!this.graphics) return;

    const fp = this.resolveTileFootprint(x, y);
    const diamond =
      fp.width > 1 || fp.height > 1
        ? getRectDiamondPoints(fp.x, fp.y, fp.width, fp.height)
        : getTileDiamondPoints(x, y);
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
   * Draw a cyan solid isometric diamond around the selected tile/building footprint in inspect mode
   */
  private drawInspectSelection(x: number, y: number): void {
    if (!this.graphics) return;

    const fp = this.resolveTileFootprint(x, y);
    const diamond =
      fp.width > 1 || fp.height > 1
        ? getRectDiamondPoints(fp.x, fp.y, fp.width, fp.height)
        : getTileDiamondPoints(x, y);
    this.graphics.lineStyle(3, 0x00ffff, 0.9);
    tracePolygon(this.graphics, diamond);
    this.graphics.strokePath();
  }

  /**
   * Update port indicators and sensor protection zones for inspected/hovered buildings.
   */
  setInspectionContext(
    world: WorldState | null,
    inspectedBuilding: BuildingState | null,
    hoveredBuilding: BuildingState | null = null
  ): void {
    this.world = world;
    if (
      this.graphics !== null &&
      !this.isHidden &&
      this.computeActiveFootprintKey() !== this.lastResolvedFootprintKey
    ) {
      this.update();
    }

    const showInspected = inspectedBuilding !== null;
    const showHovered =
      hoveredBuilding !== null &&
      (!inspectedBuilding || hoveredBuilding.id !== inspectedBuilding.id);

    if (!showInspected && !showHovered) {
      if (this.detailGraphics) {
        this.detailGraphics.clear();
        this.detailGraphics.setVisible(false);
      }
      return;
    }

    if (!this.detailGraphics) {
      this.detailGraphics = this.scene.add.graphics();
    }
    this.detailGraphics.setDepth(OVERLAY_DEPTH + 5);
    this.detailGraphics.clear();

    // Render all placed sensors' zones when inspecting any sensor or thermal machine
    const inspectedNeedsSensorZones =
      inspectedBuilding !== null &&
      (inspectedBuilding.type === "sensor" ||
        THERMAL_MACHINE_TYPES.has(inspectedBuilding.type) ||
        inspectedBuilding.variantId === "strip_excavator");
    const hoveredIsSensor = hoveredBuilding?.type === "sensor";

    if (world && inspectedNeedsSensorZones) {
      for (const candidate of Object.values(world.buildings)) {
        if (candidate.type !== "sensor") continue;
        const range = getEffectiveSensorRange(candidate);
        drawSensorProtectionZone(
          this.detailGraphics,
          candidate.x,
          candidate.y,
          candidate.faulted,
          1,
          range
        );
      }
    } else if (hoveredIsSensor && hoveredBuilding) {
      const range = getEffectiveSensorRange(hoveredBuilding);
      drawSensorProtectionZone(
        this.detailGraphics,
        hoveredBuilding.x,
        hoveredBuilding.y,
        hoveredBuilding.faulted,
        0.75,
        range
      );
    }

    if (inspectedBuilding) {
      if (world && inspectedBuilding.type === "underground_belt") {
        this.drawUndergroundInspectionSpan(world, inspectedBuilding, 1);
      }
      drawPortIndicators(
        this.detailGraphics,
        inspectedBuilding.x,
        inspectedBuilding.y,
        inspectedBuilding.type,
        inspectedBuilding.direction,
        inspectedBuilding.undergroundMode,
        1,
        inspectedBuilding.variantId
      );
    }

    if (showHovered && hoveredBuilding) {
      if (world && hoveredBuilding.type === "underground_belt") {
        this.drawUndergroundInspectionSpan(world, hoveredBuilding, 0.75);
      }
      drawPortIndicators(
        this.detailGraphics,
        hoveredBuilding.x,
        hoveredBuilding.y,
        hoveredBuilding.type,
        hoveredBuilding.direction,
        hoveredBuilding.undergroundMode,
        0.75,
        hoveredBuilding.variantId
      );
    }

    this.detailGraphics.setVisible(true);
  }

  private drawUndergroundInspectionSpan(
    world: WorldState,
    building: BuildingState,
    alphaScale: number
  ): void {
    if (!this.detailGraphics) return;
    const analysis = analyzeUndergroundGhostLink(
      world,
      building.x,
      building.y,
      building.direction,
      building.undergroundMode ?? "in",
      building.variantId,
      getBuildingUpgradeLevel(building)
    );
    if (!analysis) return;

    const originPos = tileToScreen(building.x, building.y);
    if (analysis.guideEndTile) {
      const endPos = tileToScreen(analysis.guideEndTile.x, analysis.guideEndTile.y);
      drawDashedIsoLine(
        this.detailGraphics,
        originPos.x,
        originPos.y,
        endPos.x,
        endPos.y,
        0x94a3b8,
        0.45 * alphaScale,
        1.5
      );
      const reachDiamond = getTileDiamondPoints(
        analysis.guideEndTile.x,
        analysis.guideEndTile.y
      );
      this.detailGraphics.lineStyle(1, 0x94a3b8, 0.45 * alphaScale);
      tracePolygon(this.detailGraphics, reachDiamond);
      this.detailGraphics.strokePath();
    }

    if (analysis.status === "paired" && analysis.partner) {
      const partnerPos = tileToScreen(analysis.partner.x, analysis.partner.y);
      drawDashedIsoLine(
        this.detailGraphics,
        originPos.x,
        originPos.y,
        partnerPos.x,
        partnerPos.y,
        0x34b89a,
        0.85 * alphaScale,
        2
      );
    }
  }

  /**
   * Hide all overlays
   */
  hide(): void {
    if (this.graphics) {
      this.graphics.clear();
      this.graphics.setVisible(false);
    }
    if (this.detailGraphics) {
      this.detailGraphics.clear();
      this.detailGraphics.setVisible(false);
    }
    this.clearHighlight();
    this.isHidden = true;
    this.lastViewportKey = null;
    this.lastResolvedFootprintKey = null;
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
    if (this.detailGraphics) {
      this.detailGraphics.destroy();
      this.detailGraphics = null;
    }
    this.activeHighlights = [];
    this.isHidden = false;
    this.lastViewportKey = null;
    this.lastResolvedFootprintKey = null;
    this.world = null;
  }
}
