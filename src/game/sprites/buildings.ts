// Building sprite dispatcher - re-exports from specialized modules
// Supports 64×64 1×1 isometric buildings, 128×128 2×2 hub, belt curves,
// underground_belt "in"/"out" variants, and 32×32 scaled fallback for paletteBar.

import type { BuildingType, Direction, UndergroundMode } from "../../sim/types";

import {
  drawBelt,
  drawSplitter,
  drawFilterSplitter,
  drawUndergroundBelt,
  computeBeltCurve,
  type BeltCurve,
} from "./logistics";

import {
  drawMiner,
  drawSmelter,
  drawAssembler,
  drawRecycler,
  drawSensor,
  drawCoalGenerator,
} from "./machines";

import { drawHub } from "./hub";

export {
  drawBelt,
  drawSplitter,
  drawFilterSplitter,
  drawUndergroundBelt,
  computeBeltCurve,
  type BeltCurve,
} from "./logistics";

export {
  drawMiner,
  drawSmelter,
  drawAssembler,
  drawRecycler,
  drawSensor,
  drawCoalGenerator,
} from "./machines";

export { drawHub } from "./hub";

export type BuildingVariant = BeltCurve | UndergroundMode;

/**
 * Get a unique texture key for a building variant.
 * Preserves `${type}_${direction}_${frame}` when `variant` is omitted or `"straight"`/`"in"`,
 * and appends `_${variant}` for `"curve_left"`, `"curve_right"`, and `"out"`.
 */
export function getBuildingTextureKey(
  type: BuildingType,
  direction: Direction,
  frame: number,
  variant?: BuildingVariant
): string {
  const base = `${type}_${direction}_${frame}`;
  if (
    variant === "curve_left" ||
    variant === "curve_right" ||
    variant === "out"
  ) {
    return `${base}_${variant}`;
  }
  return base;
}

function dispatchBuildingDraw(
  ctx: CanvasRenderingContext2D,
  type: BuildingType,
  dir: Direction,
  frame: number,
  faulted: boolean,
  variant?: BuildingVariant
): void {
  switch (type) {
    case "miner":
      return drawMiner(ctx, dir, frame, faulted);
    case "belt": {
      const curve: BeltCurve =
        variant === "curve_left" || variant === "curve_right"
          ? variant
          : "straight";
      return drawBelt(ctx, dir, frame, faulted, curve);
    }
    case "splitter":
      return drawSplitter(ctx, dir, frame, faulted);
    case "filter_splitter":
      return drawFilterSplitter(ctx, dir, frame, faulted);
    case "underground_belt": {
      const mode: UndergroundMode = variant === "out" ? "out" : "in";
      return drawUndergroundBelt(ctx, dir, frame, faulted, mode);
    }
    case "smelter":
      return drawSmelter(ctx, dir, frame, faulted);
    case "assembler":
      return drawAssembler(ctx, dir, frame, faulted);
    case "recycler":
      return drawRecycler(ctx, dir, frame, faulted);
    case "sensor":
      return drawSensor(ctx, dir, frame, faulted);
    case "coal_generator":
      return drawCoalGenerator(ctx, dir, frame, faulted);
    case "hub":
      return drawHub(ctx, dir, frame, faulted);
  }
}

/**
 * Generic building drawer dispatcher.
 * Automatically scales 0.5x (0.25x for 128x128 hub) when called on a 32x32 canvas
 * for backward-compatible palette icon previews.
 */
export function drawBuilding(
  ctx: CanvasRenderingContext2D,
  type: BuildingType,
  dir: Direction,
  frame: number,
  faulted: boolean,
  variant?: BuildingVariant
): void {
  const isMiniPreview =
    ctx.canvas?.width === 32 && ctx.canvas?.height === 32;

  if (isMiniPreview) {
    ctx.save();
    ctx.clearRect(0, 0, 32, 32);
    const scale = type === "hub" ? 0.25 : 0.5;
    if (typeof ctx.scale === "function") {
      ctx.scale(scale, scale);
    }
    try {
      dispatchBuildingDraw(ctx, type, dir, frame, faulted, variant);
    } finally {
      ctx.restore();
    }
    return;
  }

  dispatchBuildingDraw(ctx, type, dir, frame, faulted, variant);
}
