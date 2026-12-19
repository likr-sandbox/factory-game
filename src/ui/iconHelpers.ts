// Icon Canvas & Catalog Name Helpers - Pure TypeScript, ZERO Phaser dependencies
// 100% safe in Node Vitest DOM stubs where Canvas2D or style properties may be partial

import type { BuildingType, BuildingVariantId, Direction, MaterialId, UpgradeLevel } from "../sim/types";
import { BUILDING_CATALOG, formatRecipeSpec, type RecipeDefinition } from "../sim/catalog";
import { TICKS_PER_MINUTE, TICKS_PER_SECOND } from "../sim/constants";
import { findVariantDef, normalizeVariantId } from "../sim/variants";
import { getEffectiveSlagChance, getEffectiveSpeedMultiplier } from "../sim/upgrades";
import { drawItemSprite } from "../game/sprites/items";
import {
  drawBuildingSprite,
  getVariantSpriteDimensions,
  type BuildingKeyExtra,
} from "../game/sprites/buildings";

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Create an SVG element safely in both real browser DOM and Node MockDocument stubs.
 */
export function createSvgElement(doc: Document, tag: string): SVGElement {
  if (typeof doc.createElementNS === "function") {
    return doc.createElementNS(SVG_NS, tag) as SVGElement;
  }
  return doc.createElement(tag) as unknown as SVGElement;
}

/**
 * Create an inline SVG pause icon (replaces Unicode emoji ⏸ that renders as tofu on headless Linux).
 */
export function createPauseSvg(doc: Document): SVGElement {
  const svg = createSvgElement(doc, "svg");
  svg.setAttribute?.("viewBox", "0 0 16 16");
  svg.setAttribute?.("width", "14");
  svg.setAttribute?.("height", "14");
  svg.setAttribute?.("fill", "currentColor");
  svg.setAttribute?.("aria-hidden", "true");
  svg.setAttribute?.("class", "ui-icon ui-icon-pause");

  const leftBar = createSvgElement(doc, "rect");
  leftBar.setAttribute?.("x", "3");
  leftBar.setAttribute?.("y", "2.5");
  leftBar.setAttribute?.("width", "3.5");
  leftBar.setAttribute?.("height", "11");
  leftBar.setAttribute?.("rx", "0.75");

  const rightBar = createSvgElement(doc, "rect");
  rightBar.setAttribute?.("x", "9.5");
  rightBar.setAttribute?.("y", "2.5");
  rightBar.setAttribute?.("width", "3.5");
  rightBar.setAttribute?.("height", "11");
  rightBar.setAttribute?.("rx", "0.75");

  svg.appendChild?.(leftBar);
  svg.appendChild?.(rightBar);
  return svg;
}

/**
 * Create an inline SVG wrench icon (replaces Unicode emoji 🔧 that renders as tofu on headless Linux).
 */
export function createWrenchSvg(doc: Document): SVGElement {
  const svg = createSvgElement(doc, "svg");
  svg.setAttribute?.("viewBox", "0 0 16 16");
  svg.setAttribute?.("width", "14");
  svg.setAttribute?.("height", "14");
  svg.setAttribute?.("fill", "currentColor");
  svg.setAttribute?.("aria-hidden", "true");
  svg.setAttribute?.("class", "ui-icon ui-icon-wrench");

  const path = createSvgElement(doc, "path");
  path.setAttribute?.(
    "d",
    "M14.2 3.8a3.8 3.8 0 0 1-5 3.6L4.4 12.2a1.3 1.3 0 0 1-1.8-1.8l4.8-4.8a3.8 3.8 0 0 1 5-4.9L10.3 2.8l1.1 2.1 2.1 1.1 1.7-2.2z"
  );
  svg.appendChild?.(path);
  return svg;
}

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
    const ctx =
      typeof canvas.getContext === "function"
        ? canvas.getContext("2d", { willReadFrequently: true })
        : null;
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
 * Handles 128x128 hub & 2x2 variants (0.25x) and 64x64 1x1 variants (0.5x) cleanly.
 * Routes through `drawBuildingSprite(..., variantId)` so palette chips show true SC2K variant sprites.
 */
export function createBuildingIconCanvas(
  doc: Document,
  buildingType: BuildingType,
  direction: Direction = "E",
  size: number = 32,
  variantId?: BuildingVariantId,
  extra?: BuildingKeyExtra
): HTMLCanvasElement {
  const canvas = doc.createElement("canvas") as HTMLCanvasElement;
  const safeSize = Number.isFinite(size) && size > 0 ? Math.round(size) : 32;
  canvas.width = safeSize;
  canvas.height = safeSize;
  if (canvas.style) {
    canvas.style.imageRendering = "pixelated";
  }
  const normalizedVariant = normalizeVariantId(variantId);
  if (variantId !== undefined) {
    canvas.setAttribute?.("data-variant-id", normalizedVariant);
  }

  try {
    const ctx =
      typeof canvas.getContext === "function"
        ? canvas.getContext("2d", { willReadFrequently: true })
        : null;
    if (ctx) {
      ctx.clearRect?.(0, 0, safeSize, safeSize);
      const { width: nativeSize } = getVariantSpriteDimensions(buildingType, normalizedVariant);
      const isHandledByDrawBuilding =
        safeSize === 32 &&
        ctx.canvas?.width === 32 &&
        ctx.canvas?.height === 32;

      if (isHandledByDrawBuilding) {
        drawBuildingSprite(ctx, buildingType, direction, 0, false, undefined, normalizedVariant, extra);
      } else {
        ctx.save?.();
        const scale = safeSize / nativeSize;
        ctx.scale?.(scale, scale);
        try {
          drawBuildingSprite(ctx, buildingType, direction, 0, false, undefined, normalizedVariant, extra);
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

/**
 * Canonical Japanese display name for a building variant.
 */
export function getVariantDisplayName(type: BuildingType, variantId?: string): string {
  if (!variantId || variantId === "standard") {
    return getBuildingDisplayName(type);
  }
  const def = findVariantDef(type, variantId);
  return def?.nameJa ?? getBuildingDisplayName(type);
}

/**
 * Format a catalog recipe summary string for player-facing UI display
 * (converts ASCII arrow `->` to typographic arrow `→` and unifies `鉱滓` to `スラグ`).
 */
export function formatRecipeSummaryForUi(summaryText: string): string {
  return summaryText.replace(/\s*->\s*/g, " → ").replace(/鉱滓/g, "スラグ");
}

/**
 * Format a recipe summary string reflecting effective speed and slag chance
 * for a given building variant and upgrade level (Lv.1–Lv.3).
 * Shared by both Inspector and PaletteBar preselect chips.
 */
export function formatEffectiveRecipeSummary(
  recipe: RecipeDefinition,
  buildingType: "smelter" | "assembler",
  variantId?: string,
  upgradeLevel: UpgradeLevel = 1
): string {
  const baseSpec = formatRecipeSpec(recipe);
  const probe = {
    type: buildingType,
    variantId: normalizeVariantId(variantId),
    upgradeLevel,
  };
  const speed = getEffectiveSpeedMultiplier(probe);
  const effectiveSlag = getEffectiveSlagChance(probe, recipe.slagChance);
  if (speed === 1 && Math.abs(effectiveSlag - (recipe.slagChance ?? 0)) < 1e-9) {
    return formatRecipeSummaryForUi(baseSpec.summaryText);
  }
  const effectiveSeconds = recipe.craftTicks / (TICKS_PER_SECOND * speed);
  const secondsRounded = Math.round(effectiveSeconds * 100) / 100;
  const craftSecondsText =
    Math.round(secondsRounded * 100) % 10 === 0
      ? `${secondsRounded.toFixed(1)}秒`
      : `${secondsRounded.toFixed(2)}秒`;
  const totalOutputQty = Object.values(recipe.outputs).reduce((sum, qty) => sum + (qty ?? 0), 0);
  const ratePerMin =
    recipe.craftTicks > 0 ? (TICKS_PER_MINUTE / recipe.craftTicks) * totalOutputQty * speed : 0;
  const roundedRate = Math.round(ratePerMin * 10) / 10;
  const ratePerMinText = `${Number.isInteger(roundedRate) ? roundedRate : roundedRate.toFixed(1)}/分`;
  const metaParts = [craftSecondsText, ratePerMinText];
  if (effectiveSlag > 0) {
    metaParts.push(`スラグ ${Math.round(effectiveSlag * 100)}%`);
  }
  return `${baseSpec.inputsText} → ${baseSpec.outputsText} (${metaParts.join(", ")})`;
}
