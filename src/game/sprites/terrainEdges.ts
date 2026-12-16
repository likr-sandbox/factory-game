// Isometric Water/Rock Edge Overlay Drawing Module (64x48, diamond center cy=24)
// Renders 15-mask (1..15) SC2K seawalls for -4px sunken water and cliff faces for +6px raised rock.

import type { TerrainType } from "../../sim/types";
import { SHADING_PALETTE } from "../palette";

export const EDGE_N = 1;
export const EDGE_E = 2;
export const EDGE_S = 4;
export const EDGE_W = 8;

/** Compute exposed edge mask (0-15) for terrain boundary detection. Map boundaries are not exposed. */
export function computeExposedEdgeMask(tiles: TerrainType[][], x: number, y: number, terrain: TerrainType): number {
  const height = tiles.length;
  if (height === 0) return 0;
  const firstRow = tiles[0];
  if (!firstRow) return 0;
  const width = firstRow.length;
  if (y < 0 || y >= height || x < 0 || x >= width) return 0;

  const row = tiles[y];
  if (!row) return 0;
  const current = row[x];
  if (current === undefined || current !== terrain) return 0;

  let mask = 0;
  if (y > 0) { const r = tiles[y - 1]; if (r && r[x] !== undefined && r[x] !== terrain) mask |= EDGE_N; }
  if (x < width - 1 && row[x + 1] !== undefined && row[x + 1] !== terrain) mask |= EDGE_E;
  if (y < height - 1) { const r = tiles[y + 1]; if (r && r[x] !== undefined && r[x] !== terrain) mask |= EDGE_S; }
  if (x > 0 && row[x - 1] !== undefined && row[x - 1] !== terrain) mask |= EDGE_W;
  return mask;
}

export function getWaterEdgeTextureKey(mask: number): string { return `edge:water:mask:${mask}`; }
export function getRockEdgeTextureKey(mask: number): string { return `edge:rock:mask:${mask}`; }

/**
 * Draw 64x48 (cy=24) isometric seawall / shoreline overlay for -4px sunken water.
 */
export function drawWaterEdgeOverlay(ctx: CanvasRenderingContext2D, mask: number): void {
  if ((mask & 15) === 0) return;

  const outline = SHADING_PALETTE.outline.css;
  const wallSunTop = "rgb(214, 194, 144)";
  const wallSunBody = "rgb(164, 142, 106)";
  const wallSunMortar = "rgb(140, 120, 88)";
  const wallShadeTop = "rgb(154, 138, 104)";
  const wallShadeBody = "rgb(94, 86, 70)";
  const wallShadeMortar = "rgb(74, 68, 56)";
  const foamBright = "rgb(96, 174, 228)";
  const foamMid = "rgb(74, 148, 204)";
  const waterlineDark = "rgb(32, 86, 134)";
  const bankDark = "rgb(42, 68, 60)";

  // Back-left (EDGE_W): SE-facing shadowed 4px seawall from ground (y=23..8) down to water (y=27..12)
  if (mask & EDGE_W) {
    for (let x = 0; x < 32; x++) {
      const yGround = 23 - Math.floor(x / 2);
      ctx.fillStyle = wallShadeTop;
      ctx.fillRect(x, yGround, 1, 1);
      ctx.fillStyle = x % 4 === 0 ? wallShadeMortar : wallShadeBody;
      ctx.fillRect(x, yGround + 1, 1, 3);
      ctx.fillStyle = waterlineDark;
      ctx.fillRect(x, yGround + 4, 1, 1);
    }
  }

  // Back-right (EDGE_N): SW-facing sunlit 4px seawall from ground (y=8..23) down to water (y=12..27)
  if (mask & EDGE_N) {
    for (let x = 32; x < 64; x++) {
      const yGround = 8 + Math.floor((x - 32) / 2);
      ctx.fillStyle = wallSunTop;
      ctx.fillRect(x, yGround, 1, 1);
      ctx.fillStyle = x % 4 === 0 ? wallSunMortar : wallSunBody;
      ctx.fillRect(x, yGround + 1, 1, 3);
      ctx.fillStyle = foamMid;
      ctx.fillRect(x, yGround + 4, 1, 1);
    }
  }

  // Front-left (EDGE_S): visible shoreline rim along Bottom-Left edge (y=24..39)
  if (mask & EDGE_S) {
    for (let x = 0; x < 32; x++) {
      const yGround = 24 + Math.floor(x / 2);
      ctx.fillStyle = foamMid;
      ctx.fillRect(x, yGround - 2, 1, 1);
      ctx.fillStyle = foamBright;
      ctx.fillRect(x, yGround - 1, 1, 1);
      ctx.fillStyle = bankDark;
      ctx.fillRect(x, yGround, 1, 1);
    }
  }

  // Front-right (EDGE_E): visible shoreline rim along Bottom-Right edge (y=39..24)
  if (mask & EDGE_E) {
    for (let x = 32; x < 64; x++) {
      const yGround = 39 - Math.floor((x - 32) / 2);
      ctx.fillStyle = waterlineDark;
      ctx.fillRect(x, yGround - 2, 1, 1);
      ctx.fillStyle = foamMid;
      ctx.fillRect(x, yGround - 1, 1, 1);
      ctx.fillStyle = bankDark;
      ctx.fillRect(x, yGround, 1, 1);
    }
  }

  // Corner masonry joints where adjacent edges meet
  if ((mask & EDGE_N) && (mask & EDGE_W)) {
    ctx.fillStyle = outline;
    ctx.fillRect(31, 8, 2, 5);
    ctx.fillStyle = wallSunTop;
    ctx.fillRect(31, 8, 2, 1);
  }
  if ((mask & EDGE_N) && (mask & EDGE_E)) {
    ctx.fillStyle = wallSunTop;
    ctx.fillRect(61, 23, 3, 2);
  }
  if ((mask & EDGE_S) && (mask & EDGE_W)) {
    ctx.fillStyle = wallShadeTop;
    ctx.fillRect(0, 23, 3, 2);
  }
  if ((mask & EDGE_S) && (mask & EDGE_E)) {
    ctx.fillStyle = foamBright;
    ctx.fillRect(30, 38, 4, 1);
    ctx.fillStyle = outline;
    ctx.fillRect(31, 39, 2, 1);
  }
}

/**
 * Draw 64x48 (cy=24) isometric cliff faces & rim bevels for +6px raised rock.
 */
export function drawRockEdgeOverlay(ctx: CanvasRenderingContext2D, mask: number): void {
  if ((mask & 15) === 0) return;

  const outline = SHADING_PALETTE.outline.css;
  const bevelHighlight = "rgb(162, 170, 180)";
  const bevelMid = "rgb(138, 146, 156)";
  const cliffSunlit = "rgb(118, 126, 136)";
  const cliffStrataSun = "rgb(96, 104, 114)";
  const cliffShadow = "rgb(74, 80, 90)";
  const cliffCrevice = "rgb(56, 62, 72)";
  const groundShadow = "rgb(42, 50, 58)";

  // Back-left (EDGE_W): sunlit NW ridge bevel along (0,18)-(32,2)
  if (mask & EDGE_W) {
    for (let x = 0; x < 32; x++) {
      const yRock = 17 - Math.floor(x / 2);
      ctx.fillStyle = outline;
      ctx.fillRect(x, yRock, 1, 1);
      ctx.fillStyle = bevelHighlight;
      ctx.fillRect(x, yRock + 1, 1, 2);
    }
  }

  // Back-right (EDGE_N): upper-right ridge bevel along (32,2)-(64,18)
  if (mask & EDGE_N) {
    for (let x = 32; x < 64; x++) {
      const yRock = 2 + Math.floor((x - 32) / 2);
      ctx.fillStyle = outline;
      ctx.fillRect(x, yRock, 1, 1);
      ctx.fillStyle = bevelMid;
      ctx.fillRect(x, yRock + 1, 1, 1);
    }
  }

  // Front-left (EDGE_S): 6px SW sunlit cliff face from yRock (18..33) down to yGround (24..39)
  if (mask & EDGE_S) {
    for (let x = 0; x < 32; x++) {
      const yGround = 24 + Math.floor(x / 2);
      const yRock = yGround - 6;
      ctx.fillStyle = outline;
      ctx.fillRect(x, yRock, 1, 1);
      ctx.fillStyle = cliffSunlit;
      ctx.fillRect(x, yRock + 1, 1, 5);
      ctx.fillStyle = x % 6 < 3 ? cliffStrataSun : cliffSunlit;
      ctx.fillRect(x, yRock + 3, 1, 1);
      ctx.fillStyle = outline;
      ctx.fillRect(x, yGround, 1, 1);
      ctx.fillStyle = groundShadow;
      ctx.fillRect(x, yGround + 1, 1, 1);
    }
  }

  // Front-right (EDGE_E): 6px SE shadowed cliff face from yRock (33..18) down to yGround (39..24)
  if (mask & EDGE_E) {
    for (let x = 32; x < 64; x++) {
      const yGround = 39 - Math.floor((x - 32) / 2);
      const yRock = yGround - 6;
      ctx.fillStyle = outline;
      ctx.fillRect(x, yRock, 1, 1);
      ctx.fillStyle = cliffShadow;
      ctx.fillRect(x, yRock + 1, 1, 5);
      ctx.fillStyle = x % 5 === 0 ? cliffCrevice : cliffShadow;
      ctx.fillRect(x, yRock + 3, 1, 2);
      ctx.fillStyle = outline;
      ctx.fillRect(x, yGround, 1, 1);
      ctx.fillStyle = groundShadow;
      ctx.fillRect(x, yGround + 1, 1, 2);
    }
  }

  // Corner ridge caps for clean 3D joints
  if ((mask & EDGE_N) && (mask & EDGE_W)) {
    ctx.fillStyle = bevelHighlight;
    ctx.fillRect(30, 3, 4, 2);
  }
  if ((mask & EDGE_S) && (mask & EDGE_E)) {
    ctx.fillStyle = outline;
    ctx.fillRect(31, 34, 2, 6);
  }
  if ((mask & EDGE_S) && (mask & EDGE_W)) {
    ctx.fillStyle = bevelHighlight;
    ctx.fillRect(0, 18, 2, 2);
  }
  if ((mask & EDGE_N) && (mask & EDGE_E)) {
    ctx.fillStyle = cliffShadow;
    ctx.fillRect(62, 18, 2, 2);
  }
}
