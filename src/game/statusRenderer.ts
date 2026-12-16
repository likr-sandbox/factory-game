/**
 * Status Renderer - Isometric animation frame calculation, belt item positioning,
 * X-Ray alpha helpers, differential overlay drawing, and pooled particles for FactoryScene.
 *
 * All drawing operations use local coordinates (0, 0) based after setting
 * overlay.x/overlay.y to isometric world coordinates.
 */

import type {
  BuildingState,
  BuildingType,
  Direction,
  WorldState,
  MaterialId,
  BeltItem,
} from "../sim/types";
import { BELT_MOVE_INTERVAL, RECIPE_CATALOG } from "../sim/catalog";
import { OVERLOAD_THRESHOLD, HIGH_LOAD_WARNING_RATIO } from "../sim/reliability";
import {
  tileToScreen,
  directionToIsoDelta,
  STATUS_DEPTH,
  getParticleDepth,
  getHubDepth,
} from "./iso";
import { SHADING_PALETTE, SC2K_PALETTE, UI_PALETTE, getMaterialColor } from "./palette";
import type { BeltCurve } from "./sprites/buildings";
import type { GameObjects, Scene } from "phaser";
type Graphics = GameObjects.Graphics;

// ============================================================================
// Constants
// ============================================================================

export const TILE_SIZE = 32;
export const BLOCKED_TICKS_THRESHOLD = 10;
export const XRAY_TALL_ALPHA = 0.42;
export const BELT_ITEM_SCALE = 0.75;
export { HIGH_LOAD_WARNING_RATIO } from "../sim/reliability";

const TALL_BUILDINGS: ReadonlySet<BuildingType> = new Set([
  "smelter",
  "assembler",
  "recycler",
  "sensor",
  "coal_generator",
  "hub",
]);

// ============================================================================
// Overlay Map Types
// ============================================================================

export type FaultOverlayMap = Map<string, Graphics>;
export type DepletedOverlayMap = Map<string, Graphics>;
export type StatusOverlayMap = Map<string, Graphics>;
export type ItemShadowMap = Map<string, Graphics>;
export type BuildingAnimFrame = 0 | 1 | 2 | 3;

// ============================================================================
// X-Ray Transparency Helpers
// ============================================================================

/** Returns true for tall 3D buildings that can occlude belts/ports behind them. */
export function isTallBuilding(type: BuildingType): boolean {
  return TALL_BUILDINGS.has(type);
}

/** Returns display alpha for a building when X-Ray mode is toggled on/off. */
export function getBuildingDisplayAlpha(
  type: BuildingType,
  xRayEnabled: boolean
): number {
  return xRayEnabled && isTallBuilding(type) ? XRAY_TALL_ALPHA : 1;
}

// ============================================================================
// Animation Frame Calculation
// ============================================================================

/**
 * Compute the animation frame for a building based on its state and world tick.
 * - `belt` uses 4-frame directional scroll: Math.floor(world.tick / 3) % 4 (0..3)
 * - Other animated buildings use 2 frames (0 | 1)
 */
export function computeBuildingAnimFrame(
  building: BuildingState,
  world: WorldState
): BuildingAnimFrame {
  if (building.faulted) {
    return 0;
  }

  if (building.type === "belt") {
    return (Math.floor(world.tick / 3) % 4) as BuildingAnimFrame;
  }

  const frameFromTick = (Math.floor(world.tick / 5) % 2) as 0 | 1;

  switch (building.type) {
    case "underground_belt":
    case "splitter":
    case "filter_splitter":
      return frameFromTick;

    case "miner": {
      const tile = world.tiles[building.y]?.[building.x];
      if (!tile?.deposit || tile.deposit.remaining <= 0) {
        return 0;
      }
      return frameFromTick;
    }

    case "smelter":
    case "assembler": {
      const hasInputBuffer = Object.values(building.inputBuffer).some(
        (v) => (v ?? 0) > 0
      );
      if (building.craftProgress > 0 || hasInputBuffer) {
        return frameFromTick;
      }
      return 0;
    }

    case "recycler":
    case "sensor":
    case "hub":
      return frameFromTick;

    case "coal_generator":
      return (building.fuelTicksRemaining ?? 0) > 0 ? frameFromTick : 0;

    default:
      return 0;
  }
}

// ============================================================================
// Belt Item Position Calculation (2:1 Isometric)
// ============================================================================

function rightDirection(dir: Direction): Direction {
  switch (dir) {
    case "N":
      return "E";
    case "E":
      return "S";
    case "S":
      return "W";
    case "W":
      return "N";
  }
}

/**
 * Compute the 2:1 isometric screen position { x, y, scale } for a belt item.
 * Supports straight belts and smooth Bezier interpolation along curve_left / curve_right.
 */
export function computeBeltItemPosition(
  building: BuildingState,
  item: BeltItem,
  index: number,
  total: number,
  worldTick: number,
  curve: BeltCurve = "straight"
): { x: number; y: number; scale: number } {
  const base = tileToScreen(building.x, building.y);
  const scale = BELT_ITEM_SCALE;

  const slotSpacing = 0.24;
  const moveDistance = 0.16;

  // Index 0 is the front/leading item
  const positionInLine = index - (total - 1) / 2;
  const ticksSinceMove = Math.max(0, worldTick - item.movedAtTick);
  const interpolationFactor = Math.min(ticksSinceMove / BELT_MOVE_INTERVAL, 1);

  // Tile-space progress along the belt axis
  const forwardProgress =
    -positionInLine * slotSpacing + interpolationFactor * moveDistance;

  const fwd = directionToIsoDelta(building.direction);

  if (curve === "straight") {
    return {
      x: base.x + fwd.dx * forwardProgress,
      y: base.y + fwd.dy * forwardProgress,
      scale,
    };
  }

  // Smooth quadratic Bezier matching sampleBeltBezier in sprites/logistics.ts:
  // p0 = (0, rStart), p1 = (0, 0), p2 = (0.5, 0)
  const rStart = curve === "curve_left" ? -0.5 : 0.5;
  const t = Math.max(0, Math.min(1, 0.5 + forwardProgress));
  const omt = 1 - t;
  const curveForward = t * t * 0.5;
  const curveRight = omt * omt * rStart;

  const right = directionToIsoDelta(rightDirection(building.direction));

  return {
    x: base.x + fwd.dx * curveForward + right.dx * curveRight,
    y: base.y + fwd.dy * curveForward + right.dy * curveRight,
    scale,
  };
}

// ============================================================================
// Status Overlay Visibility Check
// ============================================================================

/**
 * Determine if a status overlay should be shown for a building.
 */
export function shouldShowStatusOverlay(building: BuildingState): boolean {
  if (building.recipeId !== undefined) {
    return true;
  }
  if (building.filterMaterial !== undefined) {
    return true;
  }
  if (building.craftProgress > 0) {
    return true;
  }
  if (building.blockedTicks >= BLOCKED_TICKS_THRESHOLD) {
    return true;
  }
  if (!building.faulted && building.load >= OVERLOAD_THRESHOLD * HIGH_LOAD_WARNING_RATIO) {
    return true;
  }
  return false;
}

// ============================================================================
// Differential Overlay Helpers (STATUS_DEPTH = 2500+)
// ============================================================================

/**
 * Sync fault overlay for a building. Only draws if building.faulted is true.
 */
export function syncFaultOverlay(
  createGraphics: () => Graphics,
  faultOverlays: FaultOverlayMap,
  building: BuildingState,
  posX: number,
  posY: number,
  isHub: boolean,
  worldTick: number
): void {
  const key = building.id;

  if (!building.faulted) {
    const existing = faultOverlays.get(key);
    if (existing) {
      existing.destroy();
      faultOverlays.delete(key);
    }
    return;
  }

  let overlay = faultOverlays.get(key);

  if (!overlay) {
    overlay = createGraphics();
    faultOverlays.set(key, overlay);
  }

  overlay.x = posX;
  overlay.y = posY;
  overlay.setDepth(STATUS_DEPTH + 2);

  const blinkPhase = (worldTick % 60) < 30;
  if (!blinkPhase) {
    overlay.clear();
    return;
  }

  overlay.clear();

  const localY = isHub ? -48 : -28;
  const localX = 0;

  const amberColor = parseInt(SHADING_PALETTE.alertAmber.hex.substring(1), 16);
  const outlineColor = parseInt(SHADING_PALETTE.outline.hex.substring(1), 16);
  const whiteColor = 0xFFFFFF;

  overlay.fillStyle(amberColor, 1);
  overlay.lineStyle(2, outlineColor, 1);

  overlay.beginPath();
  overlay.moveTo(localX - 8, localY + 8);
  overlay.lineTo(localX + 8, localY + 8);
  overlay.lineTo(localX, localY - 8);
  overlay.closePath();
  overlay.fillPath();
  overlay.strokePath();

  overlay.fillStyle(whiteColor, 1);
  overlay.fillRect(localX - 2, localY - 2, 4, 6);
}

/**
 * Sync depleted overlay for a tile using isometric tileToScreen projection.
 */
export function syncDepletedOverlay(
  createGraphics: () => Graphics,
  depletedOverlays: DepletedOverlayMap,
  key: string,
  tileX: number,
  tileY: number,
  isDepleted: boolean
): void {
  if (!isDepleted) {
    const overlay = depletedOverlays.get(key);
    if (overlay) {
      overlay.destroy();
      depletedOverlays.delete(key);
    }
    return;
  }

  let overlay = depletedOverlays.get(key);

  if (!overlay) {
    overlay = createGraphics();
    depletedOverlays.set(key, overlay);
  }

  const pos = tileToScreen(tileX, tileY);
  overlay.x = pos.x;
  overlay.y = pos.y;
  overlay.setDepth(STATUS_DEPTH);

  overlay.clear();

  const redColor = parseInt(SHADING_PALETTE.alertRed.hex.substring(1), 16);

  overlay.lineStyle(3, redColor, 1);
  overlay.beginPath();
  overlay.moveTo(-10, -5);
  overlay.lineTo(10, 5);
  overlay.moveTo(10, -5);
  overlay.lineTo(-10, 5);
  overlay.strokePath();
}

/**
 * Sync status overlay for a building at STATUS_DEPTH + 1 (2501).
 */
export function syncBuildingStatusOverlay(
  createGraphics: () => Graphics,
  statusOverlays: StatusOverlayMap,
  building: BuildingState,
  posX: number,
  posY: number
): void {
  const shouldShow = shouldShowStatusOverlay(building);

  if (!shouldShow) {
    const overlay = statusOverlays.get(building.id);
    if (overlay) {
      overlay.destroy();
      statusOverlays.delete(building.id);
    }
    return;
  }

  let overlay = statusOverlays.get(building.id);

  if (!overlay) {
    overlay = createGraphics();
    statusOverlays.set(building.id, overlay);
  }

  overlay.x = posX;
  overlay.y = posY;
  overlay.setDepth(STATUS_DEPTH + 1);

  overlay.clear();

  const darkGrayColor = 0x333333;
  const greenColor = parseInt(SHADING_PALETTE.statusGreen.hex.substring(1), 16);
  const outlineColor = parseInt(SHADING_PALETTE.outline.hex.substring(1), 16);
  const amberColor = parseInt(SHADING_PALETTE.alertAmber.hex.substring(1), 16);

  if (building.craftProgress > 0 && building.recipeId) {
    const recipe = RECIPE_CATALOG[building.recipeId];
    if (recipe) {
      const progressBarWidth = 24;
      const progressBarHeight = 4;
      const progressRatio = Math.min(building.craftProgress / recipe.craftTicks, 1);

      overlay.fillStyle(darkGrayColor, 1);
      overlay.fillRect(-progressBarWidth / 2, -16, progressBarWidth, progressBarHeight);

      overlay.fillStyle(greenColor, 1);
      overlay.fillRect(
        -progressBarWidth / 2,
        -16,
        progressBarWidth * progressRatio,
        progressBarHeight
      );

      overlay.lineStyle(1, outlineColor, 1);
      overlay.strokeRect(-progressBarWidth / 2, -16, progressBarWidth, progressBarHeight);
    }
  }

  let indicatorMaterial: MaterialId | undefined;
  if (building.recipeId) {
    const recipe = RECIPE_CATALOG[building.recipeId];
    const outputs = Object.keys(recipe?.outputs ?? {});
    if (outputs.length > 0) {
      indicatorMaterial = outputs[0] as MaterialId;
    }
  } else if (building.filterMaterial) {
    indicatorMaterial = building.filterMaterial;
  }

  if (indicatorMaterial) {
    const colorEntry = getMaterialColor(indicatorMaterial);
    const materialColor = parseInt(colorEntry.hex.substring(1), 16);

    overlay.fillStyle(materialColor, 1);
    overlay.fillCircle(9, -10, 3);
    overlay.lineStyle(1, outlineColor, 1);
    overlay.strokeCircle(9, -10, 3);
  }

  if (building.blockedTicks >= BLOCKED_TICKS_THRESHOLD) {
    overlay.fillStyle(amberColor, 1);
    overlay.fillCircle(-9, -10, 3);
    overlay.lineStyle(1, outlineColor, 1);
    overlay.strokeCircle(-9, -10, 3);
  }

  if (!building.faulted && building.load >= OVERLOAD_THRESHOLD * HIGH_LOAD_WARNING_RATIO) {
    const warningBarWidth = 24;
    const warningBarHeight = 3;
    const loadRatio = Math.min(building.load / OVERLOAD_THRESHOLD, 1);

    overlay.fillStyle(darkGrayColor, 1);
    overlay.fillRect(-warningBarWidth / 2, 8, warningBarWidth, warningBarHeight);

    overlay.fillStyle(amberColor, 1);
    overlay.fillRect(
      -warningBarWidth / 2,
      8,
      warningBarWidth * loadRatio,
      warningBarHeight
    );

    overlay.lineStyle(1, outlineColor, 1);
    overlay.strokeRect(-warningBarWidth / 2, 8, warningBarWidth, warningBarHeight);
  }
}

/**
 * Sync item shadow for a belt item (elliptical isometric shadow).
 */
export function syncItemShadow(
  createGraphics: () => Graphics,
  itemShadows: ItemShadowMap,
  shadowKey: string,
  x: number,
  y: number,
  scale: number,
  depth: number
): void {
  let shadow = itemShadows.get(shadowKey);

  if (!shadow) {
    shadow = createGraphics();
    itemShadows.set(shadowKey, shadow);
  }

  shadow.x = x;
  shadow.y = y;
  shadow.setDepth(depth);

  shadow.clear();

  const shadowColor = parseInt(SC2K_PALETTE.bg.substring(1), 16);

  const ellipseRadiusX = 6 * scale;
  const ellipseRadiusY = 3 * scale;

  shadow.fillStyle(shadowColor, 0.38);
  shadow.fillEllipse(0, 3, ellipseRadiusX * 2, ellipseRadiusY * 2);
}

// ============================================================================
// Lightweight Pooled Particles (Smoke, Steam, Hub Delivery Sparkles)
// ============================================================================

export type ParticleKind = "smoke" | "steam" | "sparkle";

export interface ParticleSpawnOptions {
  vx?: number;
  vy?: number;
  maxAge?: number;
  size?: number;
  color?: number;
}

interface PooledParticle {
  active: boolean;
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  size: number;
  color: number;
  depth: number;
  graphics: Graphics | null;
}

const DEFAULT_MAX_PARTICLES = 64;

export class ParticlePool {
  private readonly createGraphics: (() => Graphics) | null;
  private readonly maxParticles: number;
  private readonly pool: PooledParticle[] = [];
  private lastTickSeen = -1;
  private lastDeliveryCount = 0;

  constructor(
    sceneOrFactory: Scene | (() => Graphics),
    maxParticles: number = DEFAULT_MAX_PARTICLES
  ) {
    this.maxParticles = Math.max(1, maxParticles);
    if (typeof sceneOrFactory === "function") {
      this.createGraphics = sceneOrFactory;
    } else {
      const scene = sceneOrFactory;
      this.createGraphics = scene.add?.graphics
        ? () => scene.add.graphics()
        : null;
    }
  }

  /** Number of currently active particles. */
  getActiveCount(): number {
    let count = 0;
    for (const p of this.pool) {
      if (p.active) count++;
    }
    return count;
  }

  /** Total allocated particle slots (always <= maxParticles). */
  getPoolSize(): number {
    return this.pool.length;
  }

  /** Spawn a single particle into the pool if capacity allows. */
  spawn(
    kind: ParticleKind,
    x: number,
    y: number,
    depth: number,
    options: ParticleSpawnOptions = {}
  ): boolean {
    if (!this.createGraphics) return false;

    let slot: PooledParticle | undefined;
    for (const p of this.pool) {
      if (!p.active) {
        slot = p;
        break;
      }
    }

    if (!slot) {
      if (this.pool.length >= this.maxParticles) {
        return false;
      }
      slot = {
        active: false,
        kind,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        age: 0,
        maxAge: 24,
        size: 3,
        color: 0xffffff,
        depth,
        graphics: this.createGraphics(),
      };
      this.pool.push(slot);
    }

    const defaults = this.getKindDefaults(kind);
    slot.active = true;
    slot.kind = kind;
    slot.x = x;
    slot.y = y;
    slot.vx = options.vx ?? defaults.vx;
    slot.vy = options.vy ?? defaults.vy;
    slot.age = 0;
    slot.maxAge = options.maxAge ?? defaults.maxAge;
    slot.size = options.size ?? defaults.size;
    slot.color = options.color ?? defaults.color;
    slot.depth = depth;

    if (slot.graphics) {
      slot.graphics.x = x;
      slot.graphics.y = y;
      slot.graphics.setDepth(depth);
      slot.graphics.setVisible(true);
      this.drawParticle(slot);
    }

    return true;
  }

  private getKindDefaults(kind: ParticleKind): {
    vx: number;
    vy: number;
    maxAge: number;
    size: number;
    color: number;
  } {
    switch (kind) {
      case "smoke":
        return { vx: 0.25, vy: -0.55, maxAge: 28, size: 3.5, color: 0x858d99 };
      case "steam":
        return { vx: 0.15, vy: -0.7, maxAge: 24, size: 3.5, color: 0xdce4ee };
      case "sparkle":
        return {
          vx: 0,
          vy: -0.45,
          maxAge: 20,
          size: 3,
          color: parseInt(UI_PALETTE.info.hex.substring(1), 16),
        };
    }
  }

  private drawParticle(p: PooledParticle): void {
    const g = p.graphics;
    if (!g) return;

    g.clear();
    const progress = p.maxAge > 0 ? p.age / p.maxAge : 1;
    const alpha = Math.max(0, 1 - progress);

    if (p.kind === "sparkle") {
      const r = p.size * (1 - progress * 0.4);
      g.fillStyle(p.color, alpha);
      g.fillRect(-r, -1, r * 2, 2);
      g.fillRect(-1, -r, 2, r * 2);
      g.fillStyle(0xffffff, alpha);
      g.fillRect(-1, -1, 2, 2);
    } else {
      const radius = p.size * (0.7 + progress * 0.8);
      g.fillStyle(p.color, alpha * 0.65);
      g.fillCircle(0, 0, radius);
    }
  }

  /** Advance active particles by `stepFrames` and deactivate expired slots. */
  update(stepFrames: number = 1): void {
    const dt = Math.max(0, stepFrames);
    for (const p of this.pool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.graphics?.clear();
        p.graphics?.setVisible(false);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.graphics) {
        p.graphics.x = p.x;
        p.graphics.y = p.y;
        this.drawParticle(p);
      }
    }
  }

  /**
   * Emit smoke, steam, and hub delivery sparkles for the given world state,
   * and advance existing particles when ticks progress.
   */
  emitForWorld(world: WorldState): void {
    if (!this.createGraphics) return;

    const totalDelivered = Object.values(world.delivered).reduce(
      (sum, count) => sum + (count ?? 0),
      0
    );

    const tickAdvanced =
      this.lastTickSeen >= 0 && world.tick > this.lastTickSeen;
    const tickDelta = tickAdvanced
      ? Math.min(world.tick - this.lastTickSeen, 4)
      : 1;

    if (this.lastTickSeen !== world.tick) {
      this.update(tickDelta);

      for (const building of Object.values(world.buildings)) {
        if (building.faulted) continue;

        if (building.type === "smelter") {
          const hasInput = Object.values(building.inputBuffer).some(
            (v) => (v ?? 0) > 0
          );
          if ((building.craftProgress > 0 || hasInput) && (world.tick + building.x + building.y) % 12 === 0) {
            const pos = tileToScreen(building.x, building.y);
            this.spawn("smoke", pos.x + 7, pos.y - 41, getParticleDepth(building.x, building.y));
          }
        } else if (building.type === "coal_generator") {
          if ((building.fuelTicksRemaining ?? 0) > 0 && (world.tick + building.x + building.y) % 10 === 0) {
            const pos = tileToScreen(building.x, building.y);
            const depth = getParticleDepth(building.x, building.y);
            this.spawn("steam", pos.x - 7, pos.y - 39, depth);
            this.spawn("steam", pos.x + 7, pos.y - 39, depth);
          }
        }
      }

      if (this.lastTickSeen >= 0 && totalDelivered > this.lastDeliveryCount) {
        const ox = world.hubOrigin.x;
        const oy = world.hubOrigin.y;
        const hubPos = tileToScreen(ox + 0.5, oy + 0.5);
        const sparkleDepth = getHubDepth(ox, oy) + 2;
        const offsets = [
          { dx: -10, dy: -66, vx: -0.25, vy: -0.55 },
          { dx: 0, dy: -70, vx: 0, vy: -0.65 },
          { dx: 10, dy: -66, vx: 0.25, vy: -0.55 },
        ];
        for (const off of offsets) {
          this.spawn("sparkle", hubPos.x + off.dx, hubPos.y + off.dy, sparkleDepth, {
            vx: off.vx,
            vy: off.vy,
            color: off.dx === 0 ? 0xffd166 : 0x7fd4ff,
          });
        }
      }
    }

    this.lastTickSeen = world.tick;
    this.lastDeliveryCount = totalDelivered;
  }

  /** Reset active particles and edge caches without destroying pooled Graphics. */
  reset(): void {
    for (const p of this.pool) {
      p.active = false;
      p.age = 0;
      p.graphics?.clear();
      p.graphics?.setVisible(false);
    }
    this.lastTickSeen = -1;
    this.lastDeliveryCount = 0;
  }

  /** Destroy all pooled Graphics and release memory. */
  destroy(): void {
    for (const p of this.pool) {
      p.graphics?.destroy();
      p.graphics = null;
      p.active = false;
    }
    this.pool.length = 0;
    this.lastTickSeen = -1;
    this.lastDeliveryCount = 0;
  }
}
