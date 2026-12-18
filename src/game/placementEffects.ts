// PlacementEffectsController: Diff-based building placement, replacement, demolition,
// and staggered AI construction hologram cascade animations.

import type { GameObjects } from "phaser";
import type { BuildingType, Direction, WorldState } from "../sim/types";
import { getBuildingFootprint } from "../sim/variants";
import type { SoundEffect } from "./audio";
import {
  ISO_HALF_H,
  ISO_HALF_W,
  ISO_ORIGIN_X,
  ISO_ORIGIN_Y,
  getMultiTileBuildingDepth,
  getTileDiamondPoints,
  tileToScreen,
  type Point,
} from "./iso";
import type { ParticlePool } from "./statusRenderer";

export type EffectSource = "manual" | "ai";
export type PlacementEffectKind = "place" | "replace" | "demolish";

export interface BuildingSnapshot {
  type: BuildingType;
  variantId?: string;
  x: number;
  y: number;
  direction: Direction;
}

export interface BuildingVisualOverride {
  offsetY: number;
  scaleX: number;
  scaleY: number;
  alpha: number;
  tint?: number;
}

export interface PlacementAnimationState {
  id: string;
  kind: "place" | "replace";
  source: EffectSource;
  type: BuildingType;
  variantId?: string;
  width: number;
  height: number;
  x: number;
  y: number;
  startMs: number;
  delayMs: number;
  durationMs: number;
  landed: boolean;
  impactSpawned: boolean;
  batchId?: number;
}

function getFootprintDiamondPoints(
  x: number,
  y: number,
  width: number,
  height: number
): [Point, Point, Point, Point] {
  if (width <= 1 && height <= 1) {
    return getTileDiamondPoints(x, y);
  }
  const corner = (tx: number, ty: number): Point => ({
    x: ISO_ORIGIN_X + (tx - ty) * ISO_HALF_W,
    y: ISO_ORIGIN_Y + (tx + ty) * ISO_HALF_H,
  });
  return [
    corner(x, y),
    corner(x + width, y),
    corner(x + width, y + height),
    corner(x, y + height),
  ];
}

interface AiBatchState {
  id: number;
  initialTotal: number;
  total: number;
  landedCount: number;
  completed: boolean;
}

export const MANUAL_PLACE_DURATION_MS = 200;
export const MANUAL_DEMOLISH_DURATION_MS = 140;
export const AI_DROP_DURATION_MS = 190;
export const AI_BEAM_DURATION_MS = 140;
export const DROP_OFFSET_Y = -18;

export const AMBER_ACCENT_COLOR = 0xe8a838;
export const AI_CYAN_COLOR = 0x38bdf8;
export const RUBBLE_DUST_COLOR = 0xa89f91;

const WALL_FRAME_MS = 1000 / 60;

export function computeAiStaggerMs(count: number): number {
  return Math.max(24, Math.min(48, 900 / Math.max(1, count)));
}

export function sortAiCascadeEntries<T extends { x: number; y: number }>(
  entries: readonly T[]
): T[] {
  return [...entries].sort(
    (a, b) => a.x + a.y - (b.x + b.y) || a.y - b.y || a.x - b.x
  );
}

export interface PlacementEffectsOptions {
  particlePool?: ParticlePool | null;
  playSfx?: (effect: SoundEffect) => void;
}

export class PlacementEffectsController {
  private knownBuildings: Map<string, BuildingSnapshot> = new Map();
  private initialized = false;
  private nextSyncEffectSource: EffectSource = "manual";
  private activeAnimations: Map<string, PlacementAnimationState> = new Map();
  private aiBatches: Map<number, AiBatchState> = new Map();
  private nextBatchId = 1;
  private particlePool: ParticlePool | null;
  private playSfx?: (effect: SoundEffect) => void;

  constructor(options: PlacementEffectsOptions = {}) {
    this.particlePool = options.particlePool ?? null;
    this.playSfx = options.playSfx;
  }

  setParticlePool(pool: ParticlePool | null): void {
    this.particlePool = pool;
  }

  setPlaySfx(playSfx: ((effect: SoundEffect) => void) | undefined): void {
    this.playSfx = playSfx;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  getNextSyncEffectSource(): EffectSource {
    return this.nextSyncEffectSource;
  }

  markNextSyncEffectSource(source: EffectSource): void {
    this.nextSyncEffectSource = source;
  }

  getActiveAnimationCount(): number {
    return this.activeAnimations.size;
  }

  getActiveAnimations(): ReadonlyMap<string, PlacementAnimationState> {
    return this.activeAnimations;
  }

  getKnownBuildingCount(): number {
    return this.knownBuildings.size;
  }

  reset(): void {
    this.knownBuildings.clear();
    this.activeAnimations.clear();
    this.aiBatches.clear();
    this.initialized = false;
    this.nextSyncEffectSource = "manual";
  }

  sync(world: WorldState, nowMs: number = Date.now()): void {
    // Unconditionally consume & reset source on every sync, even when diff is empty
    const source = this.nextSyncEffectSource;
    this.nextSyncEffectSource = "manual";

    if (!this.initialized) {
      this.knownBuildings.clear();
      for (const id in world.buildings) {
        const b = world.buildings[id];
        if (!b) continue;
        this.knownBuildings.set(id, {
          type: b.type,
          variantId: b.variantId,
          x: b.x,
          y: b.y,
          direction: b.direction,
        });
      }
      this.initialized = true;
      return;
    }

    // Fast path: steady-state frame with no additions or removals (avoids per-frame Map/Set/object churn)
    let hasRemovals = false;
    for (const id of this.knownBuildings.keys()) {
      if (!(id in world.buildings)) {
        hasRemovals = true;
        break;
      }
    }
    let hasAdditions = false;
    for (const id in world.buildings) {
      if (!this.knownBuildings.has(id)) {
        hasAdditions = true;
        break;
      }
    }
    if (!hasRemovals && !hasAdditions) {
      for (const id in world.buildings) {
        const b = world.buildings[id];
        const snap = this.knownBuildings.get(id);
        if (b && snap && snap.direction !== b.direction) {
          snap.direction = b.direction;
        }
      }
      return;
    }

    const removedByCoord = new Map<
      string,
      Array<{ id: string; snapshot: BuildingSnapshot }>
    >();
    const removedList: Array<{ id: string; snapshot: BuildingSnapshot }> = [];
    for (const [id, snapshot] of this.knownBuildings.entries()) {
      if (!(id in world.buildings)) {
        const coordKey = `${snapshot.x},${snapshot.y}`;
        let list = removedByCoord.get(coordKey);
        if (!list) {
          list = [];
          removedByCoord.set(coordKey, list);
        }
        const entry = { id, snapshot };
        list.push(entry);
        removedList.push(entry);
        const prevAnim = this.activeAnimations.get(id);
        this.activeAnimations.delete(id);
        if (prevAnim?.batchId !== undefined) {
          this.handleBatchMemberRemoved(prevAnim.batchId);
        }
      }
    }

    const placedEntries: Array<{
      id: string;
      kind: "place" | "replace";
      type: BuildingType;
      variantId?: string;
      width: number;
      height: number;
      x: number;
      y: number;
    }> = [];

    const matchedRemovedIds = new Set<string>();
    for (const id in world.buildings) {
      const b = world.buildings[id];
      if (!b) continue;
      if (!this.knownBuildings.has(id)) {
        const coordKey = `${b.x},${b.y}`;
        const candidates = removedByCoord.get(coordKey);
        const paired = candidates?.shift();
        const fp = getBuildingFootprint(b.type, b.variantId);
        if (paired) {
          matchedRemovedIds.add(paired.id);
          placedEntries.push({
            id,
            kind: "replace",
            type: b.type,
            variantId: b.variantId,
            width: fp.width,
            height: fp.height,
            x: b.x,
            y: b.y,
          });
        } else {
          placedEntries.push({
            id,
            kind: "place",
            type: b.type,
            variantId: b.variantId,
            width: fp.width,
            height: fp.height,
            x: b.x,
            y: b.y,
          });
        }
      }
    }

    const demolishedEntries = removedList.filter(
      (entry) => !matchedRemovedIds.has(entry.id)
    );

    // Update baseline cache only for changed entries
    for (const { id } of removedList) {
      this.knownBuildings.delete(id);
    }
    for (const id in world.buildings) {
      const b = world.buildings[id];
      if (!b) continue;
      const existing = this.knownBuildings.get(id);
      if (existing) {
        existing.direction = b.direction;
      } else {
        this.knownBuildings.set(id, {
          type: b.type,
          variantId: b.variantId,
          x: b.x,
          y: b.y,
          direction: b.direction,
        });
      }
    }

    // Spawn demolition rubble/ring particles immediately at cached coords
    for (const { snapshot } of demolishedEntries) {
      this.spawnDemolishParticles(snapshot, source);
    }

    if (placedEntries.length === 0) {
      return;
    }

    if (source === "ai") {
      const sorted = sortAiCascadeEntries(placedEntries);
      const staggerMs = computeAiStaggerMs(sorted.length);
      const batchId = this.nextBatchId++;
      this.aiBatches.set(batchId, {
        id: batchId,
        initialTotal: sorted.length,
        total: sorted.length,
        landedCount: 0,
        completed: false,
      });

      for (let i = 0; i < sorted.length; i++) {
        const entry = sorted[i]!;
        this.activeAnimations.set(entry.id, {
          id: entry.id,
          kind: entry.kind,
          source: "ai",
          type: entry.type,
          variantId: entry.variantId,
          width: entry.width,
          height: entry.height,
          x: entry.x,
          y: entry.y,
          startMs: nowMs,
          delayMs: i * staggerMs,
          durationMs: AI_DROP_DURATION_MS,
          landed: false,
          impactSpawned: false,
          batchId,
        });
      }
    } else {
      for (const entry of placedEntries) {
        this.activeAnimations.set(entry.id, {
          id: entry.id,
          kind: entry.kind,
          source: "manual",
          type: entry.type,
          variantId: entry.variantId,
          width: entry.width,
          height: entry.height,
          x: entry.x,
          y: entry.y,
          startMs: nowMs,
          delayMs: 0,
          durationMs: MANUAL_PLACE_DURATION_MS,
          landed: true,
          impactSpawned: false,
        });
      }
    }
  }

  update(nowMs: number = Date.now()): void {
    for (const [id, anim] of this.activeAnimations.entries()) {
      const elapsed = nowMs - anim.startMs;

      if (anim.source === "ai") {
        if (elapsed < anim.delayMs) {
          continue;
        }

        if (!anim.landed) {
          anim.landed = true;
          this.spawnAiLandingParticles(anim);
          this.playSfx?.("ai_place");
        }

        const dropElapsed = elapsed - anim.delayMs;
        if (dropElapsed >= anim.durationMs) {
          this.activeAnimations.delete(id);
          if (anim.batchId !== undefined) {
            const batch = this.aiBatches.get(anim.batchId);
            if (batch) {
              batch.landedCount++;
              this.tryCompleteBatch(batch);
            }
          }
        }
      } else {
        const progress = anim.durationMs > 0 ? elapsed / anim.durationMs : 1;
        if (!anim.impactSpawned && progress >= 0.55) {
          anim.impactSpawned = true;
          this.spawnManualImpactParticles(anim);
        }
        if (progress >= 1) {
          this.activeAnimations.delete(id);
        }
      }
    }
  }

  getBuildingOverride(
    buildingId: string,
    nowMs: number = Date.now()
  ): BuildingVisualOverride | null {
    const anim = this.activeAnimations.get(buildingId);
    if (!anim) return null;

    const elapsed = Math.max(0, nowMs - anim.startMs);
    if (anim.source === "ai" && elapsed < anim.delayMs) {
      return {
        offsetY: 0,
        scaleX: 1,
        scaleY: 1,
        alpha: 0,
      };
    }

    const localElapsed = elapsed - anim.delayMs;
    const progress = anim.durationMs > 0 ? localElapsed / anim.durationMs : 1;
    if (progress >= 1) {
      return null;
    }

    if (progress < 0.55) {
      const t = progress / 0.55;
      const easeOut = 1 - Math.pow(1 - t, 2);
      const offsetY = DROP_OFFSET_Y * (1 - easeOut);
      const scaleX = 0.94 + 0.06 * t;
      const scaleY = 1.06 - 0.06 * t;
      const alpha = 0.7 + 0.3 * t;
      return anim.source === "ai"
        ? { offsetY, scaleX, scaleY, alpha, tint: AI_CYAN_COLOR }
        : { offsetY, scaleX, scaleY, alpha };
    }

    const t = (progress - 0.55) / 0.45;
    const settle = 1 - Math.pow(1 - t, 2);
    const scaleX = 1.14 - 0.14 * settle;
    const scaleY = 0.86 + 0.14 * settle;
    return {
      offsetY: 0,
      scaleX,
      scaleY,
      alpha: 1,
    };
  }

  renderHolograms(
    graphics: GameObjects.Graphics | null | undefined,
    nowMs: number = Date.now()
  ): void {
    if (!graphics) return;
    graphics.clear?.();

    const holograms: PlacementAnimationState[] = [];
    for (const anim of this.activeAnimations.values()) {
      if (anim.source === "ai" && nowMs - anim.startMs < anim.delayMs) {
        holograms.push(anim);
      }
    }

    if (holograms.length === 0) {
      graphics.setVisible?.(false);
      return;
    }

    const scanT = ((nowMs * 0.004) % 1 + 1) % 1;

    for (const anim of holograms) {
      const diamond = getFootprintDiamondPoints(anim.x, anim.y, anim.width, anim.height);
      graphics.fillStyle?.(AI_CYAN_COLOR, 0.12);
      graphics.beginPath?.();
      graphics.moveTo?.(diamond[0].x, diamond[0].y);
      graphics.lineTo?.(diamond[1].x, diamond[1].y);
      graphics.lineTo?.(diamond[2].x, diamond[2].y);
      graphics.lineTo?.(diamond[3].x, diamond[3].y);
      graphics.closePath?.();
      graphics.fillPath?.();

      graphics.lineStyle?.(1.5, AI_CYAN_COLOR, 0.85);
      graphics.beginPath?.();
      graphics.moveTo?.(diamond[0].x, diamond[0].y);
      graphics.lineTo?.(diamond[1].x, diamond[1].y);
      graphics.lineTo?.(diamond[2].x, diamond[2].y);
      graphics.lineTo?.(diamond[3].x, diamond[3].y);
      graphics.closePath?.();
      graphics.strokePath?.();

      // Animated horizontal scanline across isometric diamond
      const [topPt, rightPt, bottomPt, leftPt] = diamond;
      const scanY = topPt.y + (bottomPt.y - topPt.y) * scanT;
      const leftX =
        scanY <= leftPt.y
          ? topPt.x + (leftPt.x - topPt.x) * ((scanY - topPt.y) / Math.max(1, leftPt.y - topPt.y))
          : leftPt.x + (bottomPt.x - leftPt.x) * ((scanY - leftPt.y) / Math.max(1, bottomPt.y - leftPt.y));
      const rightX =
        scanY <= rightPt.y
          ? topPt.x + (rightPt.x - topPt.x) * ((scanY - topPt.y) / Math.max(1, rightPt.y - topPt.y))
          : rightPt.x + (bottomPt.x - rightPt.x) * ((scanY - rightPt.y) / Math.max(1, bottomPt.y - rightPt.y));
      if (rightX - leftX > 2) {
        graphics.lineStyle?.(2, 0x93e2ff, 0.9);
        graphics.beginPath?.();
        graphics.moveTo?.(leftX, scanY);
        graphics.lineTo?.(rightX, scanY);
        graphics.strokePath?.();
      }
    }

    graphics.setVisible?.(true);
  }

  private handleBatchMemberRemoved(batchId: number): void {
    const batch = this.aiBatches.get(batchId);
    if (!batch) return;
    batch.total = Math.max(0, batch.total - 1);
    if (batch.total <= 0) {
      this.aiBatches.delete(batchId);
      return;
    }
    this.tryCompleteBatch(batch);
  }

  private tryCompleteBatch(batch: AiBatchState): void {
    if (!batch.completed && batch.landedCount >= batch.total) {
      batch.completed = true;
      if (batch.initialTotal >= 2 && batch.total > 0) {
        this.playSfx?.("ai_batch_complete");
      }
      this.aiBatches.delete(batch.id);
    }
  }

  private getScreenPos(
    type: BuildingType,
    x: number,
    y: number,
    variantId?: string
  ): { x: number; y: number } {
    const { width, height } = getBuildingFootprint(type, variantId);
    return tileToScreen(x + (width - 1) * 0.5, y + (height - 1) * 0.5);
  }

  private getParticleDepthForBuilding(
    type: BuildingType,
    x: number,
    y: number,
    variantId?: string
  ): number {
    const { width, height } = getBuildingFootprint(type, variantId);
    return getMultiTileBuildingDepth(x, y, width, height) + 2;
  }

  private spawnManualImpactParticles(anim: PlacementAnimationState): void {
    if (!this.particlePool) return;
    const pos = this.getScreenPos(anim.type, anim.x, anim.y, anim.variantId);
    const depth = this.getParticleDepthForBuilding(anim.type, anim.x, anim.y, anim.variantId);
    const isMultiTile = anim.width > 1 || anim.height > 1;
    const ringScale = isMultiTile ? 1.6 : 1;

    this.particlePool.spawn("ring", pos.x, pos.y, depth, {
      size: 6 * ringScale,
      endSize: 20 * ringScale,
      maxAge: 14,
      color: AMBER_ACCENT_COLOR,
      timeMode: "wall",
    });

    const isReplace = anim.kind === "replace";
    const kind = isReplace ? "spark" : "dust";
    const color = isReplace ? AMBER_ACCENT_COLOR : RUBBLE_DUST_COLOR;
    const velocities = [
      { vx: -1.1, vy: -0.6 },
      { vx: 1.1, vy: -0.6 },
      { vx: -0.6, vy: -1.0 },
      { vx: 0.6, vy: -1.0 },
      { vx: 0, vy: -1.2 },
    ];
    for (const v of velocities) {
      this.particlePool.spawn(kind, pos.x, pos.y, depth, {
        vx: v.vx * (isMultiTile ? 1.3 : 1),
        vy: v.vy,
        gravity: 0.12,
        maxAge: 15,
        size: isReplace ? 3.5 : 3,
        color,
        timeMode: "wall",
      });
    }
  }

  private spawnDemolishParticles(
    snapshot: BuildingSnapshot,
    source: EffectSource
  ): void {
    if (!this.particlePool) return;
    const pos = this.getScreenPos(snapshot.type, snapshot.x, snapshot.y, snapshot.variantId);
    const depth = this.getParticleDepthForBuilding(snapshot.type, snapshot.x, snapshot.y, snapshot.variantId);
    const { width, height } = getBuildingFootprint(snapshot.type, snapshot.variantId);
    const isMultiTile = width > 1 || height > 1;
    const ringScale = isMultiTile ? 1.6 : 1;
    const maxAge = Math.round(MANUAL_DEMOLISH_DURATION_MS / WALL_FRAME_MS);

    this.particlePool.spawn("ring", pos.x, pos.y, depth, {
      size: 16 * ringScale,
      endSize: 3 * ringScale,
      maxAge,
      color: source === "ai" ? AI_CYAN_COLOR : 0xd9303e,
      timeMode: "wall",
    });

    const rubbleVelocities = [
      { vx: -1.2, vy: -0.9, kind: "dust" as const },
      { vx: 1.2, vy: -0.9, kind: "dust" as const },
      { vx: -0.7, vy: -1.3, kind: "spark" as const },
      { vx: 0.7, vy: -1.3, kind: "spark" as const },
      { vx: 0, vy: -0.7, kind: "dust" as const },
    ];
    for (const p of rubbleVelocities) {
      this.particlePool.spawn(p.kind, pos.x, pos.y, depth, {
        vx: p.vx * (isMultiTile ? 1.3 : 1),
        vy: p.vy,
        gravity: 0.14,
        maxAge: maxAge + 4,
        size: 3,
        color:
          p.kind === "spark"
            ? source === "ai"
              ? AI_CYAN_COLOR
              : AMBER_ACCENT_COLOR
            : RUBBLE_DUST_COLOR,
        timeMode: "wall",
      });
    }
  }

  private spawnAiLandingParticles(anim: PlacementAnimationState): void {
    if (!this.particlePool) return;
    const pos = this.getScreenPos(anim.type, anim.x, anim.y, anim.variantId);
    const depth = this.getParticleDepthForBuilding(anim.type, anim.x, anim.y, anim.variantId);
    const isMultiTile = anim.width > 1 || anim.height > 1;
    const ringScale = isMultiTile ? 1.6 : 1;

    // Vertical cyan beam (140ms)
    this.particlePool.spawn("beam", pos.x, pos.y, depth, {
      maxAge: AI_BEAM_DURATION_MS / WALL_FRAME_MS,
      size: isMultiTile ? 56 : 44,
      color: AI_CYAN_COLOR,
      timeMode: "wall",
    });

    // Double expanding cyan ring
    this.particlePool.spawn("ring", pos.x, pos.y, depth, {
      size: 6 * ringScale,
      endSize: 22 * ringScale,
      maxAge: 14,
      color: AI_CYAN_COLOR,
      timeMode: "wall",
    });
    this.particlePool.spawn("ring", pos.x, pos.y, depth, {
      size: 3 * ringScale,
      endSize: 14 * ringScale,
      maxAge: 11,
      color: 0x93e2ff,
      timeMode: "wall",
    });

    // Cyan spark burst
    const sparkVelocities = [
      { vx: -1.3, vy: -1.1 },
      { vx: 1.3, vy: -1.1 },
      { vx: -0.7, vy: -1.5 },
      { vx: 0.7, vy: -1.5 },
    ];
    for (const v of sparkVelocities) {
      this.particlePool.spawn("spark", pos.x, pos.y, depth, {
        vx: v.vx * (isMultiTile ? 1.3 : 1),
        vy: v.vy,
        gravity: 0.13,
        maxAge: 13,
        size: 3.5,
        color: AI_CYAN_COLOR,
        timeMode: "wall",
      });
    }
  }
}
