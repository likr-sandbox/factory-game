// Building sprite dispatcher - re-exports from specialized modules
// Supports 64×64 1×1 isometric buildings, 128×128 2×2 hub & heavy variants, belt curves,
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

import {
  drawStripExcavator,
  drawArcSmelter,
  drawPressAssembler,
  drawSteamTurbine,
  drawDeepBore,
  drawRecuperativeKiln,
  drawCleanroomFab,
  drawSolarArray,
  drawWideRadar,
  drawRefiningSeparator,
} from "./machineVariants";

import {
  drawExpressBelt,
  drawBufferBelt,
  drawLongBridge,
} from "./logisticsVariants";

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

export {
  drawStripExcavator,
  drawArcSmelter,
  drawPressAssembler,
  drawSteamTurbine,
  drawDeepBore,
  drawRecuperativeKiln,
  drawCleanroomFab,
  drawSolarArray,
  drawWideRadar,
  drawRefiningSeparator,
} from "./machineVariants";

export {
  drawExpressBelt,
  drawBufferBelt,
  drawLongBridge,
} from "./logisticsVariants";

export { drawHub } from "./hub";

export type BuildingVariant = BeltCurve | UndergroundMode;

export interface BuildingKeyExtra {
  inland?: boolean;
  hubStage?: number;
}

const HEAVY_2X2_VARIANTS: ReadonlySet<string> = new Set([
  "strip_excavator",
  "arc_smelter",
  "press_assembler",
  "steam_turbine",
]);

const DIRECTION_INVARIANT_VARIANTS: ReadonlySet<string> = new Set([
  "solar_array",
  "steam_turbine",
]);

/**
 * Return sprite canvas dimensions for a building type + variantId.
 * Returns 128×128 for hub and 2×2 heavy variants, and 64×64 for all 1×1 variants.
 */
export function getVariantSpriteDimensions(
  type: BuildingType,
  variantId?: string
): { width: number; height: number } {
  if (type === "hub" || (variantId !== undefined && HEAVY_2X2_VARIANTS.has(variantId))) {
    return { width: 128, height: 128 };
  }
  return { width: 64, height: 64 };
}

/**
 * Get a unique composite texture key for a building variant.
 * - Preserves legacy `${type}_${dir}_${frame}` (+ `_curve_left`/`_curve_right`/`_out`)
 *   when `variantId` is undefined/"standard" (and hubStage is 0/undefined).
 * - For non-standard Wave 1 variants:
 *   `${type}__${variantId}_${dir}_${frame}` (+ `_${beltCurve}` / `_out` / `_inland`)
 * - When `faulted` is provided (boolean), appends `_${faulted ? "faulted" : "ok"}`.
 */
export function getBuildingTextureKey(
  type: BuildingType,
  dir: Direction,
  frame: number,
  beltCurve?: BuildingVariant,
  undergroundMode?: UndergroundMode,
  faulted?: boolean,
  variantId?: string,
  extra?: BuildingKeyExtra
): string {
  const effectiveCurve: BeltCurve | undefined =
    beltCurve === "curve_left" || beltCurve === "curve_right"
      ? beltCurve
      : undefined;

  const effectiveUgMode: UndergroundMode | undefined =
    undergroundMode ?? (beltCurve === "in" || beltCurve === "out" ? beltCurve : undefined);

  const isStandard = variantId === undefined || variantId === "standard";
  const hubStage = extra?.hubStage;

  let key: string;
  if (type === "hub" && hubStage !== undefined && hubStage >= 1) {
    key = `hub__stage_${hubStage}_N_${frame}`;
  } else if (isStandard) {
    key = `${type}_${dir}_${frame}`;
    if (type === "belt" && effectiveCurve) {
      key = `${key}_${effectiveCurve}`;
    } else if (type === "underground_belt" && effectiveUgMode === "out") {
      key = `${key}_out`;
    } else if (
      type !== "belt" &&
      type !== "underground_belt" &&
      (beltCurve === "curve_left" || beltCurve === "curve_right" || beltCurve === "out")
    ) {
      key = `${key}_${beltCurve}`;
    }
  } else {
    const canonicalDir: Direction = DIRECTION_INVARIANT_VARIANTS.has(variantId) ? "N" : dir;
    key = `${type}__${variantId}_${canonicalDir}_${frame}`;
    if (type === "belt" && effectiveCurve) {
      key = `${key}_${effectiveCurve}`;
    } else if (type === "underground_belt" && effectiveUgMode === "out") {
      key = `${key}_out`;
    }
    if (variantId === "steam_turbine" && extra?.inland) {
      key = `${key}_inland`;
    }
  }

  if (faulted !== undefined) {
    key = `${key}_${faulted ? "faulted" : "ok"}`;
  }
  return key;
}

function dispatchBuildingDraw(
  ctx: CanvasRenderingContext2D,
  type: BuildingType,
  dir: Direction,
  frame: number,
  faulted: boolean,
  variant?: BuildingVariant,
  variantId?: string,
  extra?: BuildingKeyExtra
): void {
  const normalizedVariant = variantId && variantId !== "standard" ? variantId : undefined;

  if (normalizedVariant) {
    switch (normalizedVariant) {
      case "strip_excavator":
        return drawStripExcavator(ctx, dir, frame, faulted);
      case "deep_bore":
        return drawDeepBore(ctx, dir, frame, faulted);
      case "arc_smelter":
        return drawArcSmelter(ctx, dir, frame, faulted);
      case "recuperative_kiln":
        return drawRecuperativeKiln(ctx, dir, frame, faulted);
      case "press_assembler":
        return drawPressAssembler(ctx, dir, frame, faulted);
      case "cleanroom_fab":
        return drawCleanroomFab(ctx, dir, frame, faulted);
      case "steam_turbine":
        return drawSteamTurbine(ctx, dir, frame, faulted, extra?.inland === true);
      case "solar_array":
        return drawSolarArray(ctx, dir, frame, faulted);
      case "express_belt": {
        const curve: BeltCurve =
          variant === "curve_left" || variant === "curve_right" ? variant : "straight";
        return drawExpressBelt(ctx, dir, frame, faulted, curve);
      }
      case "buffer_belt": {
        const curve: BeltCurve =
          variant === "curve_left" || variant === "curve_right" ? variant : "straight";
        return drawBufferBelt(ctx, dir, frame, faulted, curve);
      }
      case "long_bridge": {
        const mode: UndergroundMode = variant === "out" ? "out" : "in";
        return drawLongBridge(ctx, dir, frame, faulted, mode);
      }
      case "wide_radar":
        return drawWideRadar(ctx, dir, frame, faulted);
      case "refining_separator":
        return drawRefiningSeparator(ctx, dir, frame, faulted);
    }
  }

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
      return drawHub(ctx, dir, frame, faulted, extra?.hubStage ?? 0);
  }
}

/**
 * Generic building drawer dispatcher with Wave 1 variant support.
 * Automatically scales 0.5x (0.25x for 128×128 hub & 2×2 variants) when called on a 32×32 canvas
 * for palette icon previews.
 */
export function drawBuildingSprite(
  ctx: CanvasRenderingContext2D,
  type: BuildingType,
  dir: Direction,
  frame: number,
  faulted: boolean,
  variant?: BuildingVariant,
  variantId?: string,
  extra?: BuildingKeyExtra
): void {
  const isMiniPreview =
    ctx.canvas?.width === 32 && ctx.canvas?.height === 32;

  if (isMiniPreview) {
    ctx.save();
    ctx.clearRect(0, 0, 32, 32);
    const { width } = getVariantSpriteDimensions(type, variantId);
    const scale = 32 / width;
    if (typeof ctx.scale === "function") {
      ctx.scale(scale, scale);
    }
    try {
      dispatchBuildingDraw(ctx, type, dir, frame, faulted, variant, variantId, extra);
    } finally {
      ctx.restore();
    }
    return;
  }

  dispatchBuildingDraw(ctx, type, dir, frame, faulted, variant, variantId, extra);
}

/** Backward-compatible alias for drawBuildingSprite */
export const drawBuilding = drawBuildingSprite;
