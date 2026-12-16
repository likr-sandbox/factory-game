// Icon Canvas & Catalog Name Helpers - Pure TypeScript, ZERO Phaser dependencies
// 100% safe in Node Vitest DOM stubs where Canvas2D or style properties may be partial

import type { BuildingType, Direction, MaterialId } from "../sim/types";
import { BUILDING_CATALOG } from "../sim/catalog";
import { drawItemSprite } from "../game/sprites/items";
import { drawBuilding } from "../game/sprites/buildings";

/**
 * Create a crisp pixel-art canvas icon for a material (default 16x16).
 */
export function createMaterialIconCanvas(
  doc: Document,
  materialId: MaterialId,
  size: number = 16
): HTMLCanvasElement {
  const canvas = doc.createElement("canvas") as HTMLCanvasElement;
  const safeSize = Number.isFinite(size) && size > 0 ? Math.round(size) : 16;
  canvas.width = safeSize;
  canvas.height = safeSize;
  if (canvas.style) {
    canvas.style.imageRendering = "pixelated";
  }

  try {
    const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (ctx) {
      ctx.clearRect?.(0, 0, safeSize, safeSize);
      if (safeSize !== 16) {
        ctx.save?.();
        const scale = safeSize / 16;
        ctx.scale?.(scale, scale);
        try {
          drawItemSprite(ctx, materialId);
        } finally {
          ctx.restore?.();
        }
      } else {
        drawItemSprite(ctx, materialId);
      }
    }
  } catch {
    // Safe no-op in Node Vitest DOM stubs
  }

  return canvas;
}

/**
 * Create a crisp isometric building preview canvas (default 32x32).
 * Handles 128x128 hub (0.25x) and 64x64 standard buildings (0.5x) cleanly.
 */
export function createBuildingIconCanvas(
  doc: Document,
  buildingType: BuildingType,
  direction: Direction = "E",
  size: number = 32
): HTMLCanvasElement {
  const canvas = doc.createElement("canvas") as HTMLCanvasElement;
  const safeSize = Number.isFinite(size) && size > 0 ? Math.round(size) : 32;
  canvas.width = safeSize;
  canvas.height = safeSize;
  if (canvas.style) {
    canvas.style.imageRendering = "pixelated";
  }

  try {
    const ctx = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (ctx) {
      ctx.clearRect?.(0, 0, safeSize, safeSize);
      const nativeSize = buildingType === "hub" ? 128 : 64;
      const isHandledByDrawBuilding =
        safeSize === 32 &&
        ctx.canvas?.width === 32 &&
        ctx.canvas?.height === 32;

      if (isHandledByDrawBuilding) {
        drawBuilding(ctx, buildingType, direction, 0, false);
      } else {
        ctx.save?.();
        const scale = safeSize / nativeSize;
        ctx.scale?.(scale, scale);
        try {
          drawBuilding(ctx, buildingType, direction, 0, false);
        } finally {
          ctx.restore?.();
        }
      }
    }
  } catch {
    // Safe no-op in Node Vitest DOM stubs
  }

  return canvas;
}

/**
 * Canonical Japanese display name for a building type from BUILDING_CATALOG.
 */
export function getBuildingDisplayName(type: BuildingType): string {
  return BUILDING_CATALOG[type]?.nameJa ?? type;
}
