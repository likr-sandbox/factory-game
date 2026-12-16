// Shared 2:1 isometric drawing helpers and SC2K shading utilities for buildings
// Uses only Canvas2D API - zero Phaser runtime dependency

import type { Direction } from "../../sim/types";
import { SC2K_PALETTE, UI_PALETTE } from "../palette";
import {
  drawIsoDiamond,
  drawIsoDropShadow,
  shadeHex,
  type IsoShadingColors,
} from "./isoPrimitives";

// ============================================================================
// Basic Pixel / Rect Primitives (backward-compatible exports)
// ============================================================================

/** Draw a single pixel at (x, y) */
export function px(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string
): void {
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    throw new Error(`px: non-integer coordinates (${x}, ${y})`);
  }
  ctx.fillStyle = color;
  ctx.fillRect(x, y, 1, 1);
}

/** Fill an integer-aligned rectangle with color */
export function fill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string
): void {
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    !Number.isInteger(w) ||
    !Number.isInteger(h)
  ) {
    throw new Error(`fill: non-integer parameters (${x}, ${y}, ${w}, ${h})`);
  }
  if (w <= 0 || h <= 0) {
    throw new Error(`fill: non-positive dimensions (${w}×${h})`);
  }
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

export function drawDropShadow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  ctx.fillStyle = SC2K_PALETTE.shadowRgba;
  ctx.fillRect(x + 2, y + 2, w, h);
}

export function drawOutlinedFrame(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  baseColor: string,
  highlightColor: string,
  bevelColor: string,
  outlineColor: string
): void {
  if (w < 4 || h < 4) {
    throw new Error(`drawOutlinedFrame: too small (${w}×${h}), minimum 4×4`);
  }
  fill(ctx, x, y, w, h, outlineColor);
  fill(ctx, x + 1, y + 1, w - 2, h - 2, baseColor);
  fill(ctx, x + 1, y + 1, w - 2, 1, highlightColor);
  fill(ctx, x + 1, y + h - 2, w - 2, 1, bevelColor);
}

// ============================================================================
// SC2K 315° NW 3-Face Shading & Isometric Projection Helpers
// ============================================================================

/**
 * Derive 315° NW 3-face shading colors from a base hex color:
 * - top: sunlit (+12%)
 * - left: SW sunlit (-4%)
 * - right: SE shadowed (-28%)
 */
export function makeShadingColors(
  baseHex: string,
  outline: string = SC2K_PALETTE.outline
): IsoShadingColors {
  return {
    top: shadeHex(baseHex, SC2K_PALETTE.sunTopFactor),
    left: shadeHex(baseHex, SC2K_PALETTE.sunWestFactor),
    right: shadeHex(baseHex, SC2K_PALETTE.shadeEastFactor),
    outline,
  };
}

export function leftDirection(dir: Direction): Direction {
  switch (dir) {
    case "N":
      return "W";
    case "E":
      return "N";
    case "S":
      return "E";
    case "W":
      return "S";
  }
}

export function rightDirection(dir: Direction): Direction {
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
 * Project a direction-relative (forward, right, z) coordinate onto a 2:1 isometric canvas.
 * `forward` & `right` are in tile units [-0.5, +0.5]; `z` is upward pixels.
 * - N -> top-right (+32, -16)
 * - E -> bottom-right (+32, +16)
 * - S -> bottom-left (-32, +16)
 * - W -> top-left (-32, -16)
 */
export function localToIso(
  cx: number,
  cy: number,
  dir: Direction,
  forward: number,
  right: number,
  z = 0,
  tileW = 64,
  tileH = 32
): { x: number; y: number } {
  let u: number;
  let v: number;
  switch (dir) {
    case "N":
      u = right;
      v = -forward;
      break;
    case "E":
      u = forward;
      v = right;
      break;
    case "S":
      u = -right;
      v = forward;
      break;
    case "W":
      u = -forward;
      v = -right;
      break;
  }
  return {
    x: cx + (u - v) * (tileW * 0.5),
    y: cy + (u + v) * (tileH * 0.5) - z,
  };
}

/**
 * Draw a polygon given an array of 2D points.
 */
export function drawIsoPolygon(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<{ x: number; y: number }>,
  fillStyle: string,
  strokeStyle?: string
): void {
  if (pts.length === 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i]!.x, pts[i]!.y);
  }
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  if (strokeStyle && strokeStyle !== "none") {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = 1;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draw a crisp isometric directional chevron on a horizontal surface at (cx, cy, z).
 */
export function drawIsoChevron(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  dir: Direction,
  color: string,
  z = 0,
  forwardCenter = 0,
  size = 0.16,
  outlineColor?: string
): void {
  const tip = localToIso(cx, cy, dir, forwardCenter + size * 0.8, 0, z);
  const leftWing = localToIso(
    cx,
    cy,
    dir,
    forwardCenter - size * 0.5,
    -size * 0.9,
    z
  );
  const rightWing = localToIso(
    cx,
    cy,
    dir,
    forwardCenter - size * 0.5,
    size * 0.9,
    z
  );
  const notch = localToIso(cx, cy, dir, forwardCenter - size * 0.05, 0, z);

  drawIsoPolygon(ctx, [tip, rightWing, notch, leftWing], color, outlineColor);
}

/**
 * Draw an isometric 3D output chute protruding from the building base in `dir`.
 */
export function drawIsoOutputChute(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  dir: Direction,
  colors: IsoShadingColors,
  accentColor: string,
  baseZ = 0
): void {
  const f0 = 0.24;
  const f1 = 0.46;
  const w = 0.15;
  const h = 5;

  const pBL = localToIso(cx, cy, dir, f0, -w, baseZ);
  const pBR = localToIso(cx, cy, dir, f0, w, baseZ);
  const pFL = localToIso(cx, cy, dir, f1, -w, baseZ);
  const pFR = localToIso(cx, cy, dir, f1, w, baseZ);

  const tBL = localToIso(cx, cy, dir, f0, -w, baseZ + h);
  const tBR = localToIso(cx, cy, dir, f0, w, baseZ + h);
  const tFL = localToIso(cx, cy, dir, f1, -w, baseZ + h);
  const tFR = localToIso(cx, cy, dir, f1, w, baseZ + h);

  // Visible side skirts depending on direction orientation
  if (dir === "N" || dir === "E") {
    drawIsoPolygon(ctx, [tBR, tFR, pFR, pBR], colors.right, colors.outline);
  }
  if (dir === "E" || dir === "S") {
    drawIsoPolygon(ctx, [tFL, tFR, pFR, pFL], colors.right, colors.outline);
  }
  if (dir === "S" || dir === "W") {
    drawIsoPolygon(ctx, [tBL, tFL, pFL, pBL], colors.left, colors.outline);
  }
  if (dir === "W" || dir === "N") {
    drawIsoPolygon(ctx, [tFL, tFR, pFR, pFL], colors.left, colors.outline);
  }

  // Top deck of chute
  drawIsoPolygon(ctx, [tBL, tFL, tFR, tBR], colors.top, colors.outline);

  // Directional arrow accent on chute deck
  drawIsoChevron(ctx, cx, cy, dir, accentColor, baseZ + h + 0.5, 0.35, 0.11);
}

/**
 * Draw grounded isometric foundation diamond + SE shadow for 1x1 buildings.
 */
export function drawIsoFoundation(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  height: number,
  colors: IsoShadingColors
): void {
  drawIsoDropShadow(ctx, cx, cy, halfW, halfH, 3, 1.5);

  const topCy = cy - height;
  drawIsoPolygon(
    ctx,
    [
      { x: cx - halfW, y: topCy },
      { x: cx, y: topCy + halfH },
      { x: cx, y: cy + halfH },
      { x: cx - halfW, y: cy },
    ],
    colors.left,
    colors.outline
  );
  drawIsoPolygon(
    ctx,
    [
      { x: cx, y: topCy + halfH },
      { x: cx + halfW, y: topCy },
      { x: cx + halfW, y: cy },
      { x: cx, y: cy + halfH },
    ],
    colors.right,
    colors.outline
  );
  drawIsoDiamond(
    ctx,
    cx,
    topCy,
    halfW,
    halfH,
    colors.top,
    colors.outline ?? SC2K_PALETTE.outline
  );
}

/**
 * Draw isometric roof/wall direction indicator arrow (backward-compatible name).
 */
export function drawDirectionChevron(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  color: string,
  accentColor: string,
  cx = 32,
  cy = 48,
  z = 0
): void {
  drawIsoChevron(ctx, cx, cy, dir, color, z, 0.3, 0.14, SC2K_PALETTE.outline);
  drawIsoChevron(ctx, cx, cy, dir, accentColor, z, 0.32, 0.08);
}

// ============================================================================
// Isometric Fault Warning Badges
// ============================================================================

/**
 * Draw a crisp warning triangle badge for 64×64 1x1 isometric building sprites.
 */
export function drawFaultBadge(ctx: CanvasRenderingContext2D): void {
  const tipX = 52;
  const tipY = 4;
  const halfBase = 8;
  const height = 13;

  // Outer warning triangle
  drawIsoPolygon(
    ctx,
    [
      { x: tipX, y: tipY },
      { x: tipX + halfBase, y: tipY + height },
      { x: tipX - halfBase, y: tipY + height },
    ],
    UI_PALETTE.warning.hex,
    SC2K_PALETTE.outline
  );

  // Inner fault triangle
  drawIsoPolygon(
    ctx,
    [
      { x: tipX, y: tipY + 3 },
      { x: tipX + halfBase - 3, y: tipY + height - 2 },
      { x: tipX - halfBase + 3, y: tipY + height - 2 },
    ],
    UI_PALETTE.fault.hex
  );

  // Exclamation mark
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(tipX - 1, tipY + 5, 2, 4);
  ctx.fillRect(tipX - 1, tipY + 10, 2, 2);
}

/**
 * Draw a scaled warning triangle badge for 128×128 2x2 Hub sprites.
 */
export function drawFaultBadge64(ctx: CanvasRenderingContext2D): void {
  const tipX = 104;
  const tipY = 8;
  const halfBase = 13;
  const height = 22;

  drawIsoPolygon(
    ctx,
    [
      { x: tipX, y: tipY },
      { x: tipX + halfBase, y: tipY + height },
      { x: tipX - halfBase, y: tipY + height },
    ],
    UI_PALETTE.warning.hex,
    SC2K_PALETTE.outline
  );

  drawIsoPolygon(
    ctx,
    [
      { x: tipX, y: tipY + 4 },
      { x: tipX + halfBase - 4, y: tipY + height - 3 },
      { x: tipX - halfBase + 4, y: tipY + height - 3 },
    ],
    UI_PALETTE.fault.hex
  );

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(tipX - 1.5, tipY + 8, 3, 7);
  ctx.fillRect(tipX - 1.5, tipY + 17, 3, 3);
}
