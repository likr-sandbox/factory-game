// Procedural 2:1 isometric terrain and ore deposit sprite drawers (SC2K daylight style)
// - drawGrassTile: 64x32 isometric ground diamond (5 variants)
// - drawWaterTile: 64x48 (cy=24) sunken -4px clear blue water (3 variants)
// - drawRockTile:  64x48 (cy=24) raised +6px faceted rock outcrop (4 variants)
// - Ore deposits:  64x32 isometric mineral clusters (rich, medium, low, depleted)

import type { TerrainType, MaterialId } from "../../sim/types";
import { getTerrainColor, getDepositColor, SC2K_PALETTE, SHADING_PALETTE } from "../palette";
import { shadeHex } from "./isoPrimitives";

export type DepositStage = "rich" | "medium" | "low" | "depleted";
export const DEPOSIT_STAGES: DepositStage[] = ["rich", "medium", "low", "depleted"] as const;
export const TERRAIN_VARIANT_COUNTS: Record<TerrainType, number> = { grass: 5, rock: 4, water: 3 };

export function getTerrainVariant(x: number, y: number, worldSeed: number, terrain: TerrainType): number {
  const combined = x * 73856093 ^ y * 19349663 ^ worldSeed * 83492791;
  const hash = Math.sin(combined) * 43758.5453;
  const variant = Math.floor((hash - Math.floor(hash)) * TERRAIN_VARIANT_COUNTS[terrain]);
  return Math.max(0, Math.min(variant, TERRAIN_VARIANT_COUNTS[terrain] - 1));
}

export function getDepositStage(remaining: number, initialAmount: number): DepositStage {
  if (initialAmount <= 0 || remaining <= 0) return "depleted";
  const ratio = remaining / initialAmount;
  if (ratio > 0.66) return "rich";
  if (ratio > 0.33) return "medium";
  return "low";
}

export function getTerrainTextureKey(terrain: TerrainType, seed: number = 0): string {
  return `terrain:${terrain}:seed:${seed}`;
}

export function getDepositTextureKey(deposit: MaterialId, seed: number = 0, stage: DepositStage = "rich"): string {
  return `deposit:${deposit}:seed:${seed}:stage:${stage}`;
}

function seededRandom(seed: number, x: number, y: number): number {
  const n = Math.sin(seed * 12.9898 + x * 57.234 + y * 31.456) * 43758.5453;
  return n - Math.floor(n);
}

function rgbFromCss(css: string): [number, number, number] {
  const match = css.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (match && match[1] !== undefined && match[2] !== undefined && match[3] !== undefined) {
    return [parseInt(match[1], 10), parseInt(match[2], 10), parseInt(match[3], 10)];
  }
  return [128, 128, 128];
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(1, 3), 16),
      parseInt(clean.slice(3, 5), 16),
      parseInt(clean.slice(5, 7), 16),
    ];
  }
  return [128, 128, 128];
}

function rgbCss(r: number, g: number, b: number): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return `rgb(${cr}, ${cg}, ${cb})`;
}

function scaleRgb(rgb: [number, number, number], factor: number): string {
  return rgbCss(rgb[0] * factor, rgb[1] * factor, rgb[2] * factor);
}

/** Return [xStart, width] for row `row` (0..31) of a 64x32 isometric diamond. */
function getDiamondRowSpan(row: number): [number, number] {
  const r = row < 16 ? row : 31 - row;
  const xStart = 30 - 2 * r;
  const width = 4 + 4 * r;
  return [xStart, width];
}

/** Check whether (x, y) lies inside a 64x32 diamond centered at (32, cy) with optional inset. */
function inIsoDiamond(x: number, y: number, cy: number, inset: number = 0): boolean {
  const row = y - (cy - 16);
  if (row < 0 || row >= 32) return false;
  const [xStart, width] = getDiamondRowSpan(row);
  return x >= xStart + inset && x < xStart + width - inset;
}

/** Fill a 64x32 isometric diamond centered at (32, cy) with a solid color. */
function fillIsoDiamondSpan(
  ctx: CanvasRenderingContext2D,
  cy: number,
  color: string,
  inset: number = 0
): void {
  ctx.fillStyle = color;
  for (let row = 0; row < 32; row++) {
    const y = cy - 16 + row;
    if (y < 0) continue;
    const [xStart, width] = getDiamondRowSpan(row);
    const rx = xStart + inset;
    const rw = width - inset * 2;
    if (rw > 0) {
      ctx.fillRect(rx, y, rw, 1);
    }
  }
}

/** Fill a scaled smaller isometric diamond centered at (cx, cy) with half-extents (hw, hh). */
function fillSmallIsoDiamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  hw: number,
  hh: number,
  color: string,
  maxW: number,
  maxH: number
): void {
  ctx.fillStyle = color;
  for (let dy = -hh; dy < hh; dy++) {
    const y = Math.round(cy + dy);
    if (y < 0 || y >= maxH) continue;
    const t = 1 - Math.abs(dy + 0.5) / hh;
    const halfSpan = Math.max(1, Math.round(hw * t));
    const x0 = Math.max(0, Math.round(cx - halfSpan));
    const x1 = Math.min(maxW, Math.round(cx + halfSpan));
    if (x1 > x0) {
      ctx.fillRect(x0, y, x1 - x0, 1);
    }
  }
}

/**
 * Draw a 64x32 SC2K sunlit olive grass tile with subtle dithering & 5 blade variants.
 */
export function drawGrassTile(ctx: CanvasRenderingContext2D, seed: number = 0): void {
  const baseRgb = rgbFromCss(getTerrainColor("grass").css);
  const variant = getTerrainVariant(0, 0, seed, "grass");
  const variantShift = (variant - 2) * 0.018;

  // Base solid diamond fill
  fillIsoDiamondSpan(ctx, 16, scaleRgb(baseRgb, 1 + variantShift));

  // Subtle SC2K checkerboard + organic pixel dithering inside the diamond
  const lightDither = scaleRgb(baseRgb, 1.06 + variantShift);
  const darkDither = scaleRgb(baseRgb, 0.93 + variantShift);

  for (let row = 0; row < 32; row++) {
    const [xStart, width] = getDiamondRowSpan(row);
    for (let x = xStart; x < xStart + width; x += 2) {
      const n = seededRandom(seed + variant * 13, x, row);
      if (n > 0.78) {
        ctx.fillStyle = lightDither;
        ctx.fillRect(x, row, 1, 1);
      } else if (n < 0.20) {
        ctx.fillStyle = darkDither;
        ctx.fillRect(x + ((row & 1) === 0 ? 0 : 1), row, 1, 1);
      }
    }
  }

  // Variant-specific grass tufts / sunlit patches
  const bladeDark = scaleRgb(baseRgb, 0.78);
  const bladeLight = scaleRgb(baseRgb, 1.14);

  if (variant === 0) {
    // Tall olive meadow tufts
    for (let i = 0; i < 16; i++) {
      const bx = 8 + Math.floor(seededRandom(seed + i * 3, 1, 0) * 48);
      const by = 4 + Math.floor(seededRandom(seed + i * 3 + 50, 0, 1) * 24);
      if (inIsoDiamond(bx, by, 16, 2) && inIsoDiamond(bx, by + 1, 16, 2)) {
        ctx.fillStyle = bladeDark;
        ctx.fillRect(bx, by, 1, 2);
        ctx.fillStyle = bladeLight;
        ctx.fillRect(bx + 1, by, 1, 1);
      }
    }
  } else if (variant === 1) {
    // Sunlit clover & horizontal turf bands
    for (let i = 0; i < 14; i++) {
      const bx = 8 + Math.floor(seededRandom(seed + i * 5, 2, 0) * 46);
      const by = 5 + Math.floor(seededRandom(seed + i * 5 + 70, 0, 2) * 22);
      if (inIsoDiamond(bx, by, 16, 2) && inIsoDiamond(bx + 2, by, 16, 2)) {
        ctx.fillStyle = i % 2 === 0 ? bladeLight : bladeDark;
        ctx.fillRect(bx, by, 2, 1);
      }
    }
  } else if (variant === 2) {
    // Sunlit olive patches
    for (let i = 0; i < 8; i++) {
      const bx = 12 + Math.floor(seededRandom(seed + i * 7, 3, 0) * 38);
      const by = 6 + Math.floor(seededRandom(seed + i * 7 + 90, 0, 3) * 18);
      if (inIsoDiamond(bx, by, 16, 3) && inIsoDiamond(bx + 3, by + 1, 16, 3)) {
        ctx.fillStyle = bladeLight;
        ctx.fillRect(bx, by, 3, 1);
        ctx.fillStyle = bladeDark;
        ctx.fillRect(bx + 1, by + 1, 2, 1);
      }
    }
  } else if (variant === 3) {
    // Wild speckled turf
    for (let i = 0; i < 20; i++) {
      const bx = 6 + Math.floor(seededRandom(seed + i * 11, 4, 0) * 52);
      const by = 4 + Math.floor(seededRandom(seed + i * 11 + 110, 0, 4) * 24);
      if (inIsoDiamond(bx, by, 16, 2) && inIsoDiamond(bx + 1, by + 1, 16, 2)) {
        ctx.fillStyle = i % 3 === 0 ? bladeLight : bladeDark;
        ctx.fillRect(bx, by, 2, 1);
      }
    }
  } else {
    // Fine mowed lawn flecks with diagonal grain
    for (let i = 0; i < 18; i++) {
      const bx = 8 + Math.floor(seededRandom(seed + i * 13, 5, 0) * 48);
      const by = 4 + Math.floor(seededRandom(seed + i * 13 + 130, 0, 5) * 24);
      if (inIsoDiamond(bx, by, 16, 2)) {
        ctx.fillStyle = i % 2 === 0 ? bladeLight : bladeDark;
        ctx.fillRect(bx, by, 1, 1);
      }
    }
  }
}

/**
 * Draw a 64x48 (cy=24) sunken (-4px, so water surface cy=28) SC2K clear blue water tile (3 variants).
 */
export function drawWaterTile(ctx: CanvasRenderingContext2D, seed: number = 0): void {
  const baseRgb = rgbFromCss(getTerrainColor("water").css);
  const variant = getTerrainVariant(0, 0, seed, "water");
  const waterCy = 28; // -4px sunken relative to ground cy=24

  // Base water diamond at cy=28 (rows y=12..43)
  fillIsoDiamondSpan(ctx, waterCy, scaleRgb(baseRgb, 1.0));

  // Subtle depth shading (NW sunlit top-left slightly lighter, center/SE deeper)
  const nwTint = scaleRgb(baseRgb, 1.09);
  const deepTint = scaleRgb(baseRgb, 0.90);
  for (let row = 0; row < 32; row++) {
    const y = waterCy - 16 + row;
    const [xStart, width] = getDiamondRowSpan(row);
    if (row < 10) {
      ctx.fillStyle = nwTint;
      ctx.fillRect(xStart, y, Math.max(1, Math.floor(width * 0.55)), 1);
    } else if (row >= 12 && row <= 22) {
      ctx.fillStyle = deepTint;
      const dx = Math.floor(width * 0.25);
      ctx.fillRect(xStart + dx, y, Math.max(1, width - dx * 2), 1);
    }
  }

  // 3 sparkle / wave variants
  const rippleLight = rgbCss(baseRgb[0] + 46, baseRgb[1] + 54, baseRgb[2] + 50);
  const sparkleBright = rgbCss(baseRgb[0] + 92, baseRgb[1] + 96, Math.min(255, baseRgb[2] + 82));

  if (variant === 0) {
    // Isometric diagonal wavelets
    for (let i = 0; i < 8; i++) {
      const wx = 14 + Math.floor(seededRandom(seed + i * 7, 1, 0) * 34);
      const wy = 18 + Math.floor(seededRandom(seed + i * 7 + 40, 0, 1) * 18);
      if (inIsoDiamond(wx, wy, waterCy, 3) && inIsoDiamond(wx + 3, wy - 1, waterCy, 3)) {
        ctx.fillStyle = rippleLight;
        ctx.fillRect(wx, wy, 2, 1);
        ctx.fillRect(wx + 2, wy - 1, 2, 1);
      }
    }
  } else if (variant === 1) {
    // Crisp sunlit water sparkles
    for (let i = 0; i < 10; i++) {
      const sx = 10 + Math.floor(seededRandom(seed + i * 9, 2, 0) * 44);
      const sy = 16 + Math.floor(seededRandom(seed + i * 9 + 60, 0, 2) * 22);
      if (inIsoDiamond(sx, sy, waterCy, 3)) {
        ctx.fillStyle = i % 3 === 0 ? sparkleBright : rippleLight;
        ctx.fillRect(sx, sy, i % 2 === 0 ? 2 : 1, 1);
      }
    }
  } else {
    // Stepped current ripples
    for (let row = 17; row <= 37; row += 5) {
      const offset = Math.floor(seededRandom(seed + row, 3, 0) * 6);
      for (let x = 14 + offset; x < 48; x += 10) {
        if (inIsoDiamond(x, row, waterCy, 4) && inIsoDiamond(x + 2, row, waterCy, 4)) {
          ctx.fillStyle = rippleLight;
          ctx.fillRect(x, row, 3, 1);
        }
      }
    }
    ctx.fillStyle = sparkleBright;
    ctx.fillRect(28, 25, 2, 1);
    ctx.fillRect(36, 30, 1, 1);
  }
}

/**
 * Draw a 64x48 (cy=24) raised (+6px) faceted SC2K rock outcrop (4 variants) with 315° 3-face shading and #1E222A outlines.
 */
export function drawRockTile(ctx: CanvasRenderingContext2D, seed: number = 0): void {
  const rockHex = getTerrainColor("rock").hex;
  const topColor = rgbCss(...hexToRgbTuple(shadeHex(rockHex, SC2K_PALETTE.sunTopFactor)));
  const leftColor = rgbCss(...hexToRgbTuple(shadeHex(rockHex, SC2K_PALETTE.sunWestFactor)));
  const rightColor = rgbCss(...hexToRgbTuple(shadeHex(rockHex, SC2K_PALETTE.shadeEastFactor)));
  const darkCrevice = rgbCss(...hexToRgbTuple(shadeHex(rockHex, 0.56)));
  const highlightCap = rgbCss(...hexToRgbTuple(shadeHex(rockHex, 1.24)));
  const outlineCss = SHADING_PALETTE.outline.css;
  const variant = getTerrainVariant(0, 0, seed, "rock");

  const groundCy = 24;
  const topCy = 18; // +6px raised plateau

  // 1. Extruded 6px rock walls (SW sunlit left face, SE shadowed right face) from topCy=18 down to groundCy=24
  for (let x = 0; x < 64; x++) {
    if (x < 32) {
      const row = Math.floor(x / 2); // 0..15 from Left(0,18) to Bottom(32,34)
      const yTop = topCy + row;
      const yBot = groundCy + row;
      ctx.fillStyle = leftColor;
      ctx.fillRect(x, yTop, 1, yBot - yTop);
      ctx.fillStyle = outlineCss;
      ctx.fillRect(x, yBot, 1, 1);
    } else {
      const row = 15 - Math.floor((x - 32) / 2); // 15..0 from Bottom(32,34) to Right(64,18)
      const yTop = topCy + row;
      const yBot = groundCy + row;
      ctx.fillStyle = rightColor;
      ctx.fillRect(x, yTop, 1, yBot - yTop);
      ctx.fillStyle = outlineCss;
      ctx.fillRect(x, yBot, 1, 1);
    }
  }

  // 2. Raised top plateau diamond at cy=18 (y=2..33)
  fillIsoDiamondSpan(ctx, topCy, topColor);

  // Subtle top-plateau outline along NW/NE/SW/SE ridge edges
  ctx.fillStyle = outlineCss;
  for (let row = 0; row < 16; row++) {
    const [xStart, width] = getDiamondRowSpan(row);
    // NW/NE upper rim
    ctx.fillRect(xStart, topCy - 16 + row, 2, 1);
    ctx.fillRect(xStart + width - 2, topCy - 16 + row, 2, 1);
  }
  ctx.fillStyle = highlightCap;
  for (let row = 1; row < 15; row++) {
    const [xStart] = getDiamondRowSpan(row);
    ctx.fillRect(xStart + 2, topCy - 16 + row, 2, 1);
  }

  // 3. Faceted upper rock outcrop (4 variants) with 315° 3-face shading
  const drawFacetBlock = (
    cx: number,
    cy: number,
    hw: number,
    hh: number,
    h: number
  ): void => {
    // SW face (x: cx-hw .. cx-1) & SE face (x: cx .. cx+hw-1)
    for (let dx = -hw; dx < hw; dx++) {
      const x = cx + dx;
      if (x < 2 || x >= 62) continue;
      const ratio = 1 - Math.abs(dx + 0.5) / hw;
      const yEdge = Math.round(cy + hh * ratio);
      const yTopEdge = yEdge - h;
      if (yTopEdge >= 1 && yEdge < 42) {
        ctx.fillStyle = dx < 0 ? leftColor : rightColor;
        ctx.fillRect(x, yTopEdge, 1, yEdge - yTopEdge);
        ctx.fillStyle = outlineCss;
        ctx.fillRect(x, yEdge, 1, 1);
      }
    }
    // Top sunlit facet
    fillSmallIsoDiamond(ctx, cx, cy - h, hw, hh, highlightCap, 64, 48);
    // Crisp top-edge outline on NW/NE
    ctx.fillStyle = outlineCss;
    for (let dy = -hh; dy < 0; dy++) {
      const y = Math.round(cy - h + dy);
      if (y < 1 || y >= 46) continue;
      const t = 1 - Math.abs(dy + 0.5) / hh;
      const halfSpan = Math.max(1, Math.round(hw * t));
      ctx.fillRect(Math.max(1, cx - halfSpan), y, 1, 1);
      ctx.fillRect(Math.min(62, cx + halfSpan - 1), y, 1, 1);
    }
  };

  if (variant === 0) {
    // Central faceted limestone spire
    drawFacetBlock(32, 18, 14, 7, 5);
    drawFacetBlock(28, 15, 7, 4, 3);
  } else if (variant === 1) {
    // Diagonal fractured ridge
    drawFacetBlock(26, 17, 10, 5, 4);
    drawFacetBlock(38, 19, 9, 4, 3);
    ctx.fillStyle = darkCrevice;
    ctx.fillRect(30, 19, 4, 1);
    ctx.fillRect(34, 20, 3, 1);
  } else if (variant === 2) {
    // Twin boulders on raised shelf
    drawFacetBlock(23, 18, 8, 4, 4);
    drawFacetBlock(39, 17, 9, 5, 5);
  } else {
    // Broad weathered plateau with fissure & shadow cracks
    drawFacetBlock(33, 17, 15, 7, 3);
    ctx.fillStyle = darkCrevice;
    ctx.fillRect(24, 15, 6, 1);
    ctx.fillRect(29, 16, 5, 1);
    ctx.fillRect(34, 17, 4, 1);
  }

  // Rock texture flecks on plateau
  for (let i = 0; i < 10; i++) {
    const fx = 14 + Math.floor(seededRandom(seed + i * 5, 4, 1) * 36);
    const fy = 9 + Math.floor(seededRandom(seed + i * 5 + 30, 1, 4) * 18);
    if (inIsoDiamond(fx, fy, topCy, 4)) {
      ctx.fillStyle = i % 2 === 0 ? darkCrevice : highlightCap;
      ctx.fillRect(fx, fy, 1, 1);
    }
  }
}

/**
 * Draw a faceted 3D isometric mineral chunk at (x, y) within a 64x32 deposit sprite.
 */
function drawIsoMineralChunk(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  baseRgb: [number, number, number],
  lightRgb: [number, number, number],
  darkRgb: [number, number, number],
  specularRgb?: [number, number, number]
): void {
  const cw = Math.max(2, w);
  const ch = Math.max(2, h);
  const ox = Math.max(1, Math.min(62 - cw, x));
  const oy = Math.max(1, Math.min(30 - ch, y));

  // #1E222A outer outline box
  ctx.fillStyle = SHADING_PALETTE.outline.css;
  ctx.fillRect(ox - 1, oy, cw + 2, ch);
  ctx.fillRect(ox, oy - 1, cw, ch + 2);

  // Base body
  ctx.fillStyle = rgbCss(...baseRgb);
  ctx.fillRect(ox, oy, cw, ch);

  // NW sunlit top/left bevel facet
  ctx.fillStyle = rgbCss(...lightRgb);
  ctx.fillRect(ox, oy, Math.max(1, Math.ceil(cw * 0.65)), 1);
  if (ch >= 3) {
    ctx.fillRect(ox, oy + 1, 1, ch - 1);
  }

  // Crisp 315° NW specular glint pixel on larger facets
  if (specularRgb && cw >= 3) {
    ctx.fillStyle = rgbCss(...specularRgb);
    ctx.fillRect(ox, oy, 2, 1);
  }

  // SE shadowed right/bottom bevel facet
  ctx.fillStyle = rgbCss(...darkRgb);
  ctx.fillRect(ox + cw - 1, oy + 1, 1, Math.max(1, ch - 1));
  if (cw >= 3) {
    ctx.fillRect(ox + 1, oy + ch - 1, cw - 1, 1);
  }
}

/**
 * Draw excavated quarry crater for depleted ore deposits inside 64x32 diamond.
 */
function drawDepletedCrater(
  ctx: CanvasRenderingContext2D,
  seed: number,
  outerSoil: string,
  pitWallDark: string,
  pitFloor: string,
  rimHighlight: string
): void {
  // Outer disturbed earth oval diamond
  fillSmallIsoDiamond(ctx, 32, 16, 15, 7, outerSoil, 64, 32);
  // Inner shaded crater depression
  fillSmallIsoDiamond(ctx, 32, 17, 11, 5, pitWallDark, 64, 32);
  fillSmallIsoDiamond(ctx, 33, 18, 9, 4, pitFloor, 64, 32);
  // SE inner sunlit lip
  ctx.fillStyle = rimHighlight;
  ctx.fillRect(26, 20, 12, 1);
  ctx.fillRect(36, 18, 4, 1);
  // Tiny leftover mineral specks
  ctx.fillStyle = pitWallDark;
  for (let i = 0; i < 3; i++) {
    const sx = 24 + Math.floor(seededRandom(seed + i * 7, 0, 0) * 16);
    const sy = 14 + Math.floor(seededRandom(seed + i * 7 + 100, 0, 0) * 6);
    ctx.fillRect(sx, sy, 1, 1);
  }
}

export function drawIronOreDeposit(ctx: CanvasRenderingContext2D, seed: number = 0, stage: DepositStage = "rich"): void {
  const baseRgb = rgbFromCss(getDepositColor("iron_ore").css);
  const lightRgb: [number, number, number] = [
    Math.min(255, Math.round(baseRgb[0] * 1.42)),
    Math.min(255, Math.round(baseRgb[1] * 1.42)),
    Math.min(255, Math.round(baseRgb[2] * 1.45)),
  ];
  const specRgb: [number, number, number] = [
    Math.min(255, Math.round(baseRgb[0] * 1.72)),
    Math.min(255, Math.round(baseRgb[1] * 1.72)),
    Math.min(255, Math.round(baseRgb[2] * 1.75)),
  ];
  const darkRgb: [number, number, number] = [
    Math.round(baseRgb[0] * 0.62),
    Math.round(baseRgb[1] * 0.62),
    Math.round(baseRgb[2] * 0.65),
  ];

  if (stage === "depleted") {
    drawDepletedCrater(ctx, seed, "rgb(98, 84, 62)", "rgb(66, 56, 42)", "rgb(52, 44, 34)", "rgb(122, 106, 82)");
    return;
  }

  const count = stage === "rich" ? 11 : stage === "medium" ? 7 : 4;
  const hw = stage === "rich" ? 18 : stage === "medium" ? 14 : 10;
  const hh = stage === "rich" ? 9 : stage === "medium" ? 7 : 5;
  fillSmallIsoDiamond(ctx, 32, 16, hw, hh, "rgb(128, 108, 82)", 64, 32);
  // Subtle NW bevel rim on mineral bed
  fillSmallIsoDiamond(ctx, 31, 15, Math.max(4, hw - 4), Math.max(2, hh - 2), "rgb(142, 121, 94)", 64, 32);

  for (let i = 0; i < count; i++) {
    const rx = 14 + Math.floor(seededRandom(seed + i * 7, 0, 0) * 32);
    const ry = 8 + Math.floor(seededRandom(seed + i * 7 + 100, 0, 0) * 14);
    if (inIsoDiamond(rx, ry, 16, 6)) {
      const sizeW = stage === "rich" ? 4 : stage === "medium" ? 3 : 2;
      const sizeH = stage === "rich" ? 3 : 2;
      drawIsoMineralChunk(ctx, rx, ry, sizeW, sizeH, baseRgb, lightRgb, darkRgb, specRgb);
    }
  }
}

export function drawCopperOreDeposit(ctx: CanvasRenderingContext2D, seed: number = 0, stage: DepositStage = "rich"): void {
  const baseRgb = rgbFromCss(getDepositColor("copper_ore").css);
  const lightRgb: [number, number, number] = [
    Math.min(255, Math.round(baseRgb[0] * 1.24)),
    Math.min(255, Math.round(baseRgb[1] * 1.44)),
    Math.min(255, Math.round(baseRgb[2] * 1.42)),
  ];
  const specRgb: [number, number, number] = [
    Math.min(255, Math.round(baseRgb[0] * 1.32)),
    Math.min(255, Math.round(baseRgb[1] * 1.72)),
    Math.min(255, Math.round(baseRgb[2] * 1.75)),
  ];
  const darkRgb: [number, number, number] = [
    Math.round(baseRgb[0] * 0.60),
    Math.round(baseRgb[1] * 0.58),
    Math.round(baseRgb[2] * 0.58),
  ];

  if (stage === "depleted") {
    drawDepletedCrater(ctx, seed, "rgb(106, 82, 58)", "rgb(72, 54, 38)", "rgb(56, 42, 30)", "rgb(134, 102, 74)");
    return;
  }

  const count = stage === "rich" ? 13 : stage === "medium" ? 9 : 5;
  const hw = stage === "rich" ? 18 : stage === "medium" ? 14 : 10;
  const hh = stage === "rich" ? 9 : stage === "medium" ? 7 : 5;
  fillSmallIsoDiamond(ctx, 32, 16, hw, hh, "rgb(134, 104, 76)", 64, 32);
  fillSmallIsoDiamond(ctx, 31, 15, Math.max(4, hw - 4), Math.max(2, hh - 2), "rgb(148, 116, 86)", 64, 32);

  for (let i = 0; i < count; i++) {
    const rx = 14 + Math.floor(seededRandom(seed + i * 5, 0, 0) * 32);
    const ry = 8 + Math.floor(seededRandom(seed + i * 5 + 100, 0, 0) * 14);
    if (inIsoDiamond(rx, ry, 16, 6)) {
      const size = stage === "rich" ? 3 : 2;
      drawIsoMineralChunk(ctx, rx, ry, size, size, baseRgb, lightRgb, darkRgb, specRgb);
    }
  }
}

export function drawCoalDeposit(ctx: CanvasRenderingContext2D, seed: number = 0, stage: DepositStage = "rich"): void {
  const rgb = rgbFromCss(getDepositColor("coal").css);
  // Keep all non-outline channels < 100 for coal
  const baseRgb: [number, number, number] = [Math.min(rgb[0], 68), Math.min(rgb[1], 72), Math.min(rgb[2], 78)];
  const lightRgb: [number, number, number] = [Math.min(96, baseRgb[0] + 46), Math.min(98, baseRgb[1] + 48), Math.min(99, baseRgb[2] + 50)];
  const darkRgb: [number, number, number] = [Math.max(16, baseRgb[0] - 10), Math.max(18, baseRgb[1] - 10), Math.max(22, baseRgb[2] - 10)];

  if (stage === "depleted") {
    drawDepletedCrater(ctx, seed, "rgb(54, 52, 50)", "rgb(38, 36, 35)", "rgb(28, 26, 26)", "rgb(72, 70, 68)");
    return;
  }

  const count = stage === "rich" ? 15 : stage === "medium" ? 10 : 6;
  const hw = stage === "rich" ? 17 : stage === "medium" ? 13 : 9;
  const hh = stage === "rich" ? 8 : stage === "medium" ? 6 : 4;
  fillSmallIsoDiamond(ctx, 32, 16, hw, hh, "rgb(62, 56, 52)", 64, 32);

  for (let i = 0; i < count; i++) {
    const rx = 15 + Math.floor(seededRandom(seed + i * 4, 0, 0) * 30);
    const ry = 9 + Math.floor(seededRandom(seed + i * 4 + 100, 0, 0) * 13);
    if (inIsoDiamond(rx, ry, 16, 6)) {
      const size = stage === "low" ? 2 : 2;
      drawIsoMineralChunk(ctx, rx, ry, size, size, baseRgb, lightRgb, darkRgb);
    }
  }
}

export function drawSilicaSandDeposit(ctx: CanvasRenderingContext2D, seed: number = 0, stage: DepositStage = "rich"): void {
  const rgb = rgbFromCss(getDepositColor("silica_sand").css);
  // Keep non-outline channels bright (> 150) for silica sand
  const baseRgb: [number, number, number] = [Math.max(rgb[0], 176), Math.max(rgb[1], 164), Math.max(rgb[2], 152)];
  const lightRgb: [number, number, number] = [Math.min(255, baseRgb[0] + 24), Math.min(255, baseRgb[1] + 26), Math.min(255, baseRgb[2] + 32)];
  const darkRgb: [number, number, number] = [Math.max(154, baseRgb[0] - 34), Math.max(152, baseRgb[1] - 30), Math.max(151, baseRgb[2] - 18)];

  if (stage === "depleted") {
    drawDepletedCrater(ctx, seed, "rgb(184, 168, 152)", "rgb(162, 154, 152)", "rgb(154, 151, 151)", "rgb(212, 198, 174)");
    return;
  }

  const count = stage === "rich" ? 13 : stage === "medium" ? 9 : 5;
  const hw = stage === "rich" ? 18 : stage === "medium" ? 14 : 10;
  const hh = stage === "rich" ? 9 : stage === "medium" ? 7 : 5;
  fillSmallIsoDiamond(ctx, 32, 16, hw, hh, rgbCss(...baseRgb), 64, 32);

  // Subtle sand dune ridge highlight
  if (stage !== "low") {
    fillSmallIsoDiamond(ctx, 30, 14, Math.floor(hw * 0.6), Math.floor(hh * 0.5), rgbCss(...lightRgb), 64, 32);
  }

  for (let i = 0; i < count; i++) {
    const rx = 15 + Math.floor(seededRandom(seed + i * 6, 0, 0) * 30);
    const ry = 9 + Math.floor(seededRandom(seed + i * 6 + 100, 0, 0) * 13);
    if (inIsoDiamond(rx, ry, 16, 6)) {
      drawIsoMineralChunk(ctx, rx, ry, 2, 2, baseRgb, lightRgb, darkRgb);
    }
  }
}

export function drawOreDeposit(ctx: CanvasRenderingContext2D, material: MaterialId, seed: number = 0, stage: DepositStage = "rich"): void {
  switch (material) {
    case "iron_ore": drawIronOreDeposit(ctx, seed, stage); break;
    case "copper_ore": drawCopperOreDeposit(ctx, seed, stage); break;
    case "coal": drawCoalDeposit(ctx, seed, stage); break;
    case "silica_sand": drawSilicaSandDeposit(ctx, seed, stage); break;
    default: {
      const baseRgb = rgbFromCss(getDepositColor(material).css);
      const lightRgb: [number, number, number] = [Math.min(255, baseRgb[0] + 28), Math.min(255, baseRgb[1] + 28), Math.min(255, baseRgb[2] + 28)];
      const darkRgb: [number, number, number] = [Math.round(baseRgb[0] * 0.72), Math.round(baseRgb[1] * 0.72), Math.round(baseRgb[2] * 0.72)];
      fillSmallIsoDiamond(ctx, 32, 16, 15, 7, "rgb(120, 105, 85)", 64, 32);
      for (let i = 0; i < 10; i++) {
        const rx = 15 + Math.floor(seededRandom(seed + i, 0, 0) * 30);
        const ry = 8 + Math.floor(seededRandom(seed + i + 100, 0, 0) * 14);
        if (inIsoDiamond(rx, ry, 16, 6)) {
          drawIsoMineralChunk(ctx, rx, ry, 3, 2, baseRgb, lightRgb, darkRgb);
        }
      }
    }
  }
}

export function drawTerrainTile(ctx: CanvasRenderingContext2D, terrain: TerrainType, deposit: MaterialId | null = null, seed: number = 0): void {
  if (terrain === "grass") drawGrassTile(ctx, seed);
  else if (terrain === "rock") drawRockTile(ctx, seed);
  else drawWaterTile(ctx, seed);
  if (deposit) drawOreDeposit(ctx, deposit, seed + 1000);
}
