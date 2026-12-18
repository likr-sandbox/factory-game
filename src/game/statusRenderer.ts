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
import { canAcceptBeltItem, canAcceptFromDirection } from "../sim/buffers";
import {
  OVERLOAD_THRESHOLD,
  HIGH_LOAD_WARNING_RATIO,
  MAX_UNDERGROUND_TRANSIT,
  type UndergroundPair,
} from "../sim/reliability";
import { directionDelta, inBounds } from "../sim/world";
import {
  tileToScreen,
  directionToIsoDelta,
  STATUS_DEPTH,
  getParticleDepth,
  getHubDepth,
} from "./iso";
import { SHADING_PALETTE, SC2K_PALETTE, UI_PALETTE, getMaterialColor } from "./palette";
import type { BeltCurve } from "./sprites/buildings";
import { sampleBeltBezier } from "./sprites/logistics";
import type { GameObjects, Scene } from "phaser";
type Graphics = GameObjects.Graphics;

// ============================================================================
// Constants
// ============================================================================

export const TILE_SIZE = 32;
export const BLOCKED_TICKS_THRESHOLD = 10;
export const XRAY_TALL_ALPHA = 0.42;
export const BELT_ITEM_SCALE = 0.75;
export const BELT_SURFACE_Z = 3;
export const STOP_FRONT_U = 5 / 6;
export const TERMINAL_STOP_FRONT_U = 0.92;
export const SLOT_SPACING_U = 1 / 3;
export const UNDERGROUND_DIVE_SCALE = 0.35;
export const UNDERGROUND_TRANSIT_EDGE_TICKS = 5;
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
 * - `belt` uses 4-frame directional scroll synced to BELT_MOVE_INTERVAL (10 ticks):
 *   Math.floor(((world.tick % BELT_MOVE_INTERVAL) / BELT_MOVE_INTERVAL) * 4) % 4 (0..3)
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
    const normalizedTick =
      ((world.tick % BELT_MOVE_INTERVAL) + BELT_MOVE_INTERVAL) % BELT_MOVE_INTERVAL;
    return (Math.floor((normalizedTick / BELT_MOVE_INTERVAL) * 4) % 4) as BuildingAnimFrame;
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

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function clampRange(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export interface BeltItemScreenPos {
  x: number;
  y: number;
  scale: number;
  alpha: number;
}

export function projectBeltLocalToScreen(
  building: BuildingState,
  forward: number,
  right: number,
  z: number = BELT_SURFACE_Z
): { x: number; y: number } {
  const base = tileToScreen(building.x, building.y);
  const fwd = directionToIsoDelta(building.direction);
  const rightVec = directionToIsoDelta(rightDirection(building.direction));
  return {
    x: base.x + fwd.dx * forward + rightVec.dx * right,
    y: base.y + fwd.dy * forward + rightVec.dy * right - z,
  };
}

function getBeltDownstreamState(
  world: WorldState,
  building: BuildingState,
  frontMaterial?: MaterialId,
  undergroundPairs?: Map<string, UndergroundPair>
): { hasReceiver: boolean; canAcceptNow: boolean } {
  if (building.type === "underground_belt" && (building.undergroundMode ?? "in") === "in") {
    const pair = undergroundPairs?.get(building.id);
    if (!pair) {
      return { hasReceiver: false, canAcceptNow: false };
    }
    const transitCount = building.undergroundTransit?.length ?? 0;
    return {
      hasReceiver: true,
      canAcceptNow: transitCount < MAX_UNDERGROUND_TRANSIT,
    };
  }

  const { dx, dy } = directionDelta(building.direction);
  const targetX = building.x + dx;
  const targetY = building.y + dy;
  if (!inBounds(world, targetX, targetY)) {
    return { hasReceiver: false, canAcceptNow: false };
  }

  const targetTile = world.tiles[targetY]?.[targetX];
  if (!targetTile?.buildingId) {
    return { hasReceiver: false, canAcceptNow: false };
  }

  const target = world.buildings[targetTile.buildingId];
  if (!target) {
    return { hasReceiver: false, canAcceptNow: false };
  }

  const hasReceiver = canAcceptFromDirection(target, building.direction);
  if (!hasReceiver) {
    return { hasReceiver: false, canAcceptNow: false };
  }

  const canAcceptNow =
    frontMaterial !== undefined
      ? canAcceptBeltItem(target, frontMaterial, building.direction)
      : false;
  return { hasReceiver, canAcceptNow };
}

interface TrackedBeltSlot {
  u: number;
  material: MaterialId;
  movedAtTick: number;
}

interface TrackedBeltState {
  lastSentTick: number | undefined;
  slots: TrackedBeltSlot[];
}

/**
 * 2-Regime Belt Visual Tracker:
 * - Regime A (free-flow single item): u in [0, 1] across the full tile span.
 * - Regime B (multi-item queuing, blocked/terminal stopping, full-belt discharge):
 *   stops front item at STOP_FRONT_U (5/6) or terminal (0.92), maintains 1/3 slot
 *   spacing, staggers batch insertions, and hands off (u_prev - 1) across tile
 *   discharges so queued belts glide smoothly without snapping backward.
 */
export class BeltVisualTracker {
  private belts: Map<string, TrackedBeltState> = new Map();
  private lastWorldTick = -1;
  private lastEffectiveTick = -1;

  reset(): void {
    this.belts.clear();
    this.lastWorldTick = -1;
    this.lastEffectiveTick = -1;
  }

  getSlotU(buildingId: string, index: number): number | undefined {
    return this.belts.get(buildingId)?.slots[index]?.u;
  }

  getSlotUs(buildingId: string): ReadonlyArray<number> | undefined {
    const slots = this.belts.get(buildingId)?.slots;
    return slots ? slots.map((s) => s.u) : undefined;
  }

  sync(
    world: WorldState,
    subTickAlpha: number = 0,
    undergroundPairs?: Map<string, UndergroundPair>
  ): void {
    if (this.lastWorldTick >= 0 && world.tick < this.lastWorldTick) {
      this.reset();
    }

    const clampedAlpha = clampRange(subTickAlpha, 0, 0.999);
    const effectiveTick = world.tick + clampedAlpha;
    const dt =
      this.lastEffectiveTick >= 0
        ? Math.max(0, effectiveTick - this.lastEffectiveTick)
        : 0;

    const pendingHandoffs = new Map<string, number>();
    const shiftOffsets = new Map<string, number>();

    // Pass 1: Detect discharges & queue shifts from previous frame
    for (const [id, prev] of this.belts.entries()) {
      const building = world.buildings[id];
      if (!building || (building.type !== "belt" && building.type !== "underground_belt")) {
        this.belts.delete(id);
        continue;
      }

      const prevSent = prev.lastSentTick ?? -Infinity;
      const curSent = building.lastSentTick ?? -Infinity;
      let sentAdvanced = curSent > prevSent && prev.slots.length > 0;

      // Fallback shift detection when beltItems.shift() was called without updating lastSentTick
      if (!sentAdvanced && prev.slots.length > 0) {
        const firstCurrent = building.beltItems[0];
        const prev0 = prev.slots[0]!;
        const prev1 = prev.slots[1];
        if (
          building.beltItems.length === 0 ||
          (firstCurrent &&
            (firstCurrent.material !== prev0.material ||
              firstCurrent.movedAtTick !== prev0.movedAtTick) &&
            prev1 &&
            firstCurrent.material === prev1.material &&
            firstCurrent.movedAtTick === prev1.movedAtTick)
        ) {
          sentAdvanced = true;
        }
      }

      if (sentAdvanced && prev.slots.length > 0) {
        shiftOffsets.set(id, 1);
        const isUgIn =
          building.type === "underground_belt" &&
          (building.undergroundMode ?? "in") === "in";
        if (!isUgIn) {
          const projectedPrevU = prev.slots[0]!.u + dt / BELT_MOVE_INTERVAL;
          const handoffU = Math.max(0, projectedPrevU - 1);
          const { dx, dy } = directionDelta(building.direction);
          const nx = building.x + dx;
          const ny = building.y + dy;
          if (inBounds(world, nx, ny)) {
            const targetId = world.tiles[ny]?.[nx]?.buildingId;
            if (targetId) {
              const target = world.buildings[targetId];
              if (
                target &&
                (target.type === "belt" ||
                  (target.type === "underground_belt" &&
                    (target.undergroundMode ?? "in") === "in"))
              ) {
                const existingHandoff = pendingHandoffs.get(targetId);
                pendingHandoffs.set(
                  targetId,
                  existingHandoff !== undefined
                    ? Math.max(existingHandoff, handoffU)
                    : handoffU
                );
              }
            }
          }
        }
      } else {
        shiftOffsets.set(id, 0);
      }
    }

    // Pass 2: Compute updated visual slot positions for every belt & underground_belt
    for (const building of Object.values(world.buildings)) {
      if (building.type !== "belt" && building.type !== "underground_belt") {
        continue;
      }

      const items = building.beltItems;
      if (items.length === 0) {
        this.belts.set(building.id, {
          lastSentTick: building.lastSentTick,
          slots: [],
        });
        continue;
      }

      const prev = this.belts.get(building.id);
      const shiftOffset = shiftOffsets.get(building.id) ?? 0;
      const frontItem = items[0]!;
      const downstream = getBeltDownstreamState(
        world,
        building,
        frontItem.material,
        undergroundPairs
      );

      let frontMaxU: number;
      if (!downstream.hasReceiver) {
        frontMaxU = TERMINAL_STOP_FRONT_U;
      } else if (downstream.canAcceptNow) {
        frontMaxU = 1;
      } else {
        frontMaxU = STOP_FRONT_U;
      }

      // Match existing tracked slots by shiftOffset + (material, movedAtTick)
      const matchedPrev: Array<TrackedBeltSlot | undefined> = new Array(items.length);
      let firstNewIdx = items.length;
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        const candidate = prev?.slots[i + shiftOffset];
        if (
          candidate &&
          candidate.material === item.material &&
          candidate.movedAtTick === item.movedAtTick
        ) {
          matchedPrev[i] = candidate;
        } else if (firstNewIdx === items.length) {
          firstNewIdx = i;
        }
      }

      // Count same-tick batch groups among newly seen items to prevent overlap
      const batchCounts = new Map<number, number>();
      const batchSeen = new Map<number, number>();
      for (let i = 0; i < items.length; i++) {
        if (matchedPrev[i]) continue;
        const tickKey = items[i]!.movedAtTick;
        batchCounts.set(tickKey, (batchCounts.get(tickKey) ?? 0) + 1);
      }

      const handoffU = pendingHandoffs.get(building.id) ?? 0;
      const nextSlots: TrackedBeltSlot[] = [];

      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        const prevSlot = matchedPrev[i];
        const naturalU = clampUnit((effectiveTick - item.movedAtTick) / BELT_MOVE_INTERVAL);
        const maxAllowedU =
          i === 0
            ? frontMaxU
            : Math.max(0, nextSlots[i - 1]!.u - SLOT_SPACING_U);

        let nextU: number;
        if (prevSlot) {
          const targetU = Math.min(naturalU, maxAllowedU);
          if (prevSlot.u > targetU) {
            // Never snap backward while item remains on the same belt
            nextU = prevSlot.u;
          } else {
            nextU = Math.min(targetU, prevSlot.u + dt / BELT_MOVE_INTERVAL);
          }
        } else {
          const groupTotal = batchCounts.get(item.movedAtTick) ?? 1;
          const groupIndex = batchSeen.get(item.movedAtTick) ?? 0;
          batchSeen.set(item.movedAtTick, groupIndex + 1);
          const batchOffset =
            groupTotal > 1 ? (groupTotal - 1 - groupIndex) * SLOT_SPACING_U : 0;

          const startU =
            i === items.length - 1
              ? Math.max(naturalU + batchOffset, handoffU)
              : naturalU + batchOffset;
          nextU = Math.min(maxAllowedU, startU);
        }

        nextSlots.push({
          u: clampUnit(nextU),
          material: item.material,
          movedAtTick: item.movedAtTick,
        });
      }

      this.belts.set(building.id, {
        lastSentTick: building.lastSentTick,
        slots: nextSlots,
      });
    }

    this.lastWorldTick = world.tick;
    this.lastEffectiveTick = effectiveTick;
  }
}

/**
 * Compute the 2:1 isometric screen position { x, y, scale, alpha } for a belt item.
 * Uses full-span normalized progress u in [0, 1]:
 * - Straight: f = -0.5 + u, r = 0 (0px seam between adjacent tiles)
 * - Curved: sampleBeltBezier(curve, u) across full t in [0, 1]
 * Projects onto belt rubber surface height BELT_SURFACE_Z = 3.
 */
export function computeBeltItemPosition(
  building: BuildingState,
  item: BeltItem,
  index: number,
  total: number,
  worldTick: number,
  curve: BeltCurve = "straight",
  subTickAlpha: number = 0,
  overrideU?: number
): BeltItemScreenPos {
  const effectiveTick = worldTick + clampRange(subTickAlpha, 0, 0.999);
  let u: number;
  if (overrideU !== undefined) {
    u = clampUnit(overrideU);
  } else {
    const naturalU = clampUnit((effectiveTick - item.movedAtTick) / BELT_MOVE_INTERVAL);
    if (total <= 1) {
      u = naturalU;
    } else {
      const slotMaxU = Math.max(0, STOP_FRONT_U - index * SLOT_SPACING_U);
      const batchOffset = Math.max(0, total - 1 - index) * SLOT_SPACING_U;
      u = Math.min(slotMaxU, naturalU + batchOffset);
    }
  }

  let f: number;
  let r: number;
  if (curve === "straight") {
    f = -0.5 + u;
    r = 0;
  } else {
    const sample = sampleBeltBezier(curve, u);
    f = sample.f;
    r = sample.r;
  }

  const pos = projectBeltLocalToScreen(building, f, r, BELT_SURFACE_Z);
  return {
    x: pos.x,
    y: pos.y,
    scale: BELT_ITEM_SCALE,
    alpha: 1,
  };
}

/**
 * Position for an item traveling along an underground_belt "in" surface entry ramp
 * f in [-0.5, -0.15] at z = BELT_SURFACE_Z (3).
 */
export function computeUndergroundEntryItemPosition(
  building: BuildingState,
  item: BeltItem,
  index: number,
  total: number,
  worldTick: number,
  subTickAlpha: number = 0,
  overrideU?: number
): BeltItemScreenPos {
  const effectiveTick = worldTick + clampRange(subTickAlpha, 0, 0.999);
  let u: number;
  if (overrideU !== undefined) {
    u = clampUnit(overrideU);
  } else {
    const naturalU = clampUnit((effectiveTick - item.movedAtTick) / BELT_MOVE_INTERVAL);
    if (total <= 1) {
      u = naturalU;
    } else {
      const slotMaxU = Math.max(0, STOP_FRONT_U - index * SLOT_SPACING_U);
      const batchOffset = Math.max(0, total - 1 - index) * SLOT_SPACING_U;
      u = Math.min(slotMaxU, naturalU + batchOffset);
    }
  }

  const f = -0.5 + 0.35 * u;
  const pos = projectBeltLocalToScreen(building, f, 0, BELT_SURFACE_Z);
  return {
    x: pos.x,
    y: pos.y,
    scale: BELT_ITEM_SCALE,
    alpha: 1,
  };
}

/**
 * Position for an item diving into an underground_belt "in" portal during the first 5 ticks
 * after entering undergroundTransit (0 <= elapsed <= 5).
 * Continuous from f = -0.15, z = 3, scale = 0.75, alpha = 1 -> f = -0.02, z = 0, scale = 0.35, alpha = 0.
 */
export function computeUndergroundDivePosition(
  inBelt: BuildingState,
  readyAtTick: number,
  transitDuration: number,
  worldTick: number,
  subTickAlpha: number = 0
): BeltItemScreenPos | null {
  const effectiveTick = worldTick + clampRange(subTickAlpha, 0, 0.999);
  const enteredAtTick = readyAtTick - transitDuration;
  const elapsed = effectiveTick - enteredAtTick;
  if (elapsed < 0 || elapsed > UNDERGROUND_TRANSIT_EDGE_TICKS) {
    return null;
  }

  const p = clampUnit(elapsed / UNDERGROUND_TRANSIT_EDGE_TICKS);
  const f = -0.15 + (-0.02 - -0.15) * p;
  const z = BELT_SURFACE_Z * (1 - p);
  const scale = BELT_ITEM_SCALE + (UNDERGROUND_DIVE_SCALE - BELT_ITEM_SCALE) * p;
  const alpha = 1 - p;

  const pos = projectBeltLocalToScreen(inBelt, f, 0, z);
  return {
    x: pos.x,
    y: pos.y,
    scale,
    alpha,
  };
}

/**
 * Position for an item emerging from an underground_belt "out" hood during the final 5 ticks
 * before readyAtTick (0 <= remaining <= 5).
 * Continuous from f = +0.02, z = 0, scale = 0.35, alpha = 0 -> f = +0.5, z = 3, scale = 0.75, alpha = 1.
 */
export function computeUndergroundEmergePosition(
  exitBelt: BuildingState,
  readyAtTick: number,
  worldTick: number,
  subTickAlpha: number = 0
): BeltItemScreenPos | null {
  const effectiveTick = worldTick + clampRange(subTickAlpha, 0, 0.999);
  const remaining = readyAtTick - effectiveTick;
  if (remaining < 0 || remaining > UNDERGROUND_TRANSIT_EDGE_TICKS) {
    return null;
  }

  const p = clampUnit(1 - remaining / UNDERGROUND_TRANSIT_EDGE_TICKS);
  const f = 0.02 + (0.5 - 0.02) * p;
  const z = BELT_SURFACE_Z * p;
  const scale = UNDERGROUND_DIVE_SCALE + (BELT_ITEM_SCALE - UNDERGROUND_DIVE_SCALE) * p;
  const alpha = p;

  const pos = projectBeltLocalToScreen(exitBelt, f, 0, z);
  return {
    x: pos.x,
    y: pos.y,
    scale,
    alpha,
  };
}

/**
 * Position for a buffered item resting on an underground_belt "out" exit ramp
 * when downstream is blocked: f in [0.04, 0.5], z in [0, 3], scale = 0.75, alpha = 1.
 */
export function computeUndergroundExitItemPosition(
  exitBelt: BuildingState,
  item: BeltItem,
  index: number,
  total: number,
  worldTick: number,
  subTickAlpha: number = 0,
  overrideU?: number
): BeltItemScreenPos {
  const effectiveTick = worldTick + clampRange(subTickAlpha, 0, 0.999);
  let u: number;
  if (overrideU !== undefined) {
    u = clampUnit(overrideU);
  } else {
    const naturalU = clampUnit((effectiveTick - item.movedAtTick) / BELT_MOVE_INTERVAL);
    if (total <= 1) {
      u = naturalU;
    } else {
      const slotMaxU = Math.max(0, STOP_FRONT_U - index * SLOT_SPACING_U);
      const batchOffset = Math.max(0, total - 1 - index) * SLOT_SPACING_U;
      u = Math.min(slotMaxU, naturalU + batchOffset);
    }
  }

  const f = 0.04 + 0.46 * u;
  const z = BELT_SURFACE_Z * u;
  const pos = projectBeltLocalToScreen(exitBelt, f, 0, z);
  return {
    x: pos.x,
    y: pos.y,
    scale: BELT_ITEM_SCALE,
    alpha: 1,
  };
}

// ============================================================================
// Status Overlay Visibility Check
// ============================================================================

/**
 * Determine if a status overlay should be shown for a building.
 */
export function shouldShowStatusOverlay(
  building: BuildingState,
  isUnpairedUnderground: boolean = false
): boolean {
  if (building.recipeId !== undefined) {
    return true;
  }
  if (building.filterMaterial !== undefined) {
    return true;
  }
  if (building.craftProgress > 0) {
    return true;
  }
  if (!building.faulted && building.blockedTicks >= BLOCKED_TICKS_THRESHOLD) {
    return true;
  }
  if (!building.faulted && building.load >= OVERLOAD_THRESHOLD * HIGH_LOAD_WARNING_RATIO) {
    return true;
  }
  if (building.type === "underground_belt" && !building.faulted && isUnpairedUnderground) {
    return true;
  }
  return false;
}

// ============================================================================
// Differential Overlay Helpers (STATUS_DEPTH = 2500+)
// ============================================================================

export const FAULT_BADGE_COLOR = 0xef4444;
export const DEPLETED_BADGE_BG = 0x1e242e;
export const DEPLETED_BADGE_STROKE = 0x94a3b8;
export const JAM_BADGE_COLOR = 0xf59e0b;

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

  overlay.clear();

  const localY = isHub ? -48 : -28;
  const localX = 0;

  // Smooth pulse animation while staying visibly distinct red/crimson (#EF4444)
  const pulse =
    0.65 + 0.35 * (0.5 + 0.5 * Math.sin(((worldTick % 60) / 60) * Math.PI * 2));
  const outlineColor = parseInt(SHADING_PALETTE.outline.hex.substring(1), 16);
  const whiteColor = 0xffffff;

  overlay.fillStyle(FAULT_BADGE_COLOR, pulse);
  overlay.lineStyle(2, outlineColor, pulse);

  overlay.beginPath();
  overlay.moveTo(localX - 9, localY + 7);
  overlay.lineTo(localX + 9, localY + 7);
  overlay.lineTo(localX, localY - 9);
  overlay.closePath();
  overlay.fillPath();
  overlay.strokePath();

  overlay.fillStyle(whiteColor, pulse);
  overlay.fillRect(localX - 1.5, localY - 4, 3, 6);
  overlay.fillRect(localX - 1.5, localY + 3.5, 3, 2);
}

/**
 * Sync depleted overlay for a tile using isometric tileToScreen projection.
 * Elevated neutral gray/slate empty-ore badge above the miner/deposit sprite.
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

  const localY = -26;

  // Neutral dark badge (#1E242E) with slate (#94A3B8) outline & hollow diamond/empty-ore mark
  overlay.fillStyle(DEPLETED_BADGE_BG, 0.94);
  overlay.fillCircle(0, localY, 9);
  overlay.lineStyle(1.5, DEPLETED_BADGE_STROKE, 1);
  overlay.strokeCircle(0, localY, 9);

  overlay.beginPath();
  overlay.moveTo(0, localY - 5);
  overlay.lineTo(5, localY);
  overlay.lineTo(0, localY + 5);
  overlay.lineTo(-5, localY);
  overlay.closePath();
  overlay.moveTo(-4, localY + 4);
  overlay.lineTo(4, localY - 4);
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
  posY: number,
  options?: { isUnpairedUnderground?: boolean }
): void {
  const isUnpairedUnderground = Boolean(options?.isUnpairedUnderground);
  const shouldShow = shouldShowStatusOverlay(building, isUnpairedUnderground);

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

  if (!building.faulted && building.blockedTicks >= BLOCKED_TICKS_THRESHOLD) {
    // Elevated amber/orange (#F59E0B) pause/backlog badge with || bars above sprite
    const jamY = -26;
    overlay.fillStyle(JAM_BADGE_COLOR, 0.96);
    overlay.fillCircle(0, jamY, 8);
    overlay.lineStyle(1.5, outlineColor, 1);
    overlay.strokeCircle(0, jamY, 8);

    overlay.fillStyle(DEPLETED_BADGE_BG, 1);
    overlay.fillRect(-3.5, jamY - 4, 2.5, 8);
    overlay.fillRect(1, jamY - 4, 2.5, 8);
  }

  if (
    building.type === "underground_belt" &&
    isUnpairedUnderground &&
    !building.faulted
  ) {
    const ugY = building.blockedTicks >= BLOCKED_TICKS_THRESHOLD ? -40 : -20;
    overlay.fillStyle(DEPLETED_BADGE_BG, 0.88);
    overlay.fillCircle(0, ugY, 6);
    overlay.lineStyle(1.5, JAM_BADGE_COLOR, 0.95);
    overlay.strokeCircle(0, ugY, 6);
    overlay.fillStyle(JAM_BADGE_COLOR, 0.95);
    overlay.fillRect(-1, ugY - 3, 2, 3.5);
    overlay.fillRect(-1, ugY + 1.5, 2, 1.5);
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
  depth: number,
  alpha: number = 1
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
  const clampedAlpha = Math.max(0, Math.min(1, alpha));

  shadow.fillStyle(shadowColor, 0.38 * clampedAlpha);
  shadow.fillEllipse(0, 3, ellipseRadiusX * 2, ellipseRadiusY * 2);
}

// ============================================================================
// Lightweight Pooled Particles (Smoke, Steam, Hub Delivery Sparkles)
// ============================================================================

export type ParticleKind =
  | "smoke"
  | "steam"
  | "sparkle"
  | "dust"
  | "spark"
  | "ring"
  | "beam";

export interface ParticleSpawnOptions {
  vx?: number;
  vy?: number;
  gravity?: number;
  maxAge?: number;
  size?: number;
  endSize?: number;
  color?: number;
  timeMode?: "sim" | "wall";
}

interface PooledParticle {
  active: boolean;
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  age: number;
  maxAge: number;
  size: number;
  endSize: number | undefined;
  color: number;
  depth: number;
  timeMode: "sim" | "wall";
  graphics: Graphics | null;
}

export const DEFAULT_MAX_PARTICLES = 160;
const WALL_FRAME_MS = 1000 / 60;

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
        gravity: 0,
        age: 0,
        maxAge: 24,
        size: 3,
        endSize: undefined,
        color: 0xffffff,
        depth,
        timeMode: "sim",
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
    slot.gravity = options.gravity ?? defaults.gravity;
    slot.age = 0;
    slot.maxAge = options.maxAge ?? defaults.maxAge;
    slot.size = options.size ?? defaults.size;
    slot.endSize = options.endSize;
    slot.color = options.color ?? defaults.color;
    slot.depth = depth;
    slot.timeMode = options.timeMode ?? "sim";

    if (slot.graphics) {
      slot.graphics.x = x;
      slot.graphics.y = y;
      slot.graphics.setDepth(depth);
      slot.graphics.setVisible?.(true);
      this.drawParticle(slot);
    }

    return true;
  }

  private getKindDefaults(kind: ParticleKind): {
    vx: number;
    vy: number;
    gravity: number;
    maxAge: number;
    size: number;
    color: number;
  } {
    switch (kind) {
      case "smoke":
        return { vx: 0.25, vy: -0.55, gravity: 0, maxAge: 28, size: 3.5, color: 0x858d99 };
      case "steam":
        return { vx: 0.15, vy: -0.7, gravity: 0, maxAge: 24, size: 3.5, color: 0xdce4ee };
      case "sparkle":
        return {
          vx: 0,
          vy: -0.45,
          gravity: 0,
          maxAge: 20,
          size: 3,
          color: parseInt(UI_PALETTE.info.hex.substring(1), 16),
        };
      case "dust":
        return { vx: 0, vy: -0.4, gravity: 0.08, maxAge: 16, size: 3, color: 0xb8a890 };
      case "spark":
        return { vx: 0, vy: -0.9, gravity: 0.12, maxAge: 14, size: 3.5, color: 0x38bdf8 };
      case "ring":
        return { vx: 0, vy: 0, gravity: 0, maxAge: 14, size: 6, color: 0xe8a838 };
      case "beam":
        return { vx: 0, vy: 0, gravity: 0, maxAge: 8.5, size: 42, color: 0x38bdf8 };
    }
  }

  private drawParticleToGraphics(
    g: Graphics,
    p: PooledParticle,
    offsetX: number,
    offsetY: number
  ): void {
    const progress = p.maxAge > 0 ? Math.min(1, p.age / p.maxAge) : 1;
    const alpha = Math.max(0, 1 - progress);

    if (p.kind === "sparkle" || p.kind === "spark") {
      const r = Math.max(1, p.size * (1 - progress * 0.4));
      g.fillStyle?.(p.color, alpha);
      g.fillRect?.(offsetX - r, offsetY - 1, r * 2, 2);
      g.fillRect?.(offsetX - 1, offsetY - r, 2, r * 2);
      g.fillStyle?.(0xffffff, alpha);
      g.fillRect?.(offsetX - 1, offsetY - 1, 2, 2);
    } else if (p.kind === "ring") {
      const startR = p.size;
      const endR = p.endSize ?? p.size * 2.5;
      const radius = Math.max(1, startR + (endR - startR) * progress);
      const lineW = Math.max(1, 2 * (1 - progress * 0.4));
      g.lineStyle?.(lineW, p.color, alpha * 0.9);
      g.strokeCircle?.(offsetX, offsetY, radius);
    } else if (p.kind === "beam") {
      const height = Math.max(2, p.size * (1 - progress * 0.2));
      const width = Math.max(1, 4 * (1 - progress * 0.55));
      g.fillStyle?.(p.color, alpha * 0.6);
      g.fillRect?.(offsetX - width * 0.5, offsetY - height, width, height);
      g.fillStyle?.(0xffffff, alpha * 0.85);
      g.fillRect?.(offsetX - 1, offsetY - height, 2, height);
    } else if (p.kind === "dust") {
      const radius = p.size * (0.8 + progress * 0.5);
      g.fillStyle?.(p.color, alpha * 0.72);
      g.fillCircle?.(offsetX, offsetY, radius);
    } else {
      const radius = p.size * (0.7 + progress * 0.8);
      g.fillStyle?.(p.color, alpha * 0.65);
      g.fillCircle?.(offsetX, offsetY, radius);
    }
  }

  private drawParticle(p: PooledParticle): void {
    const g = p.graphics;
    if (!g) return;
    g.clear?.();
    this.drawParticleToGraphics(g, p, 0, 0);
  }

  /**
   * Render all active particles onto a shared Graphics object (or refresh individual pooled graphics).
   */
  render(graphics?: Graphics): void {
    if (graphics) {
      graphics.clear?.();
      for (const p of this.pool) {
        if (!p.active) continue;
        this.drawParticleToGraphics(graphics, p, p.x, p.y);
      }
      return;
    }
    for (const p of this.pool) {
      if (!p.active) continue;
      this.drawParticle(p);
    }
  }

  private stepMode(dt: number, targetMode: "sim" | "wall"): void {
    if (dt <= 0) return;
    for (const p of this.pool) {
      if (!p.active || p.timeMode !== targetMode) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.graphics?.clear?.();
        p.graphics?.setVisible?.(false);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.graphics) {
        p.graphics.x = p.x;
        p.graphics.y = p.y;
        this.drawParticle(p);
      }
    }
  }

  /** Advance active simulation-clock particles by `stepFrames` and deactivate expired slots. */
  update(stepFrames: number = 1): void {
    const dt = Math.max(0, stepFrames);
    this.stepMode(dt, "sim");
  }

  /** Advance active wall-clock particles by `dtMs` milliseconds (runs even when sim is paused at 0x). */
  updateWallClock(dtMs: number): void {
    if (!Number.isFinite(dtMs) || dtMs <= 0) return;
    const dtFrames = dtMs / WALL_FRAME_MS;
    this.stepMode(dtFrames, "wall");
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
