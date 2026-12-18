// 2:1 Isometric projection constants, coordinate transforms, and painter's depth helpers.
// Pure TypeScript — ZERO Phaser runtime dependency.

import type { Direction } from "../sim/types";

// ============================================================================
// Isometric Tile & Sprite Constants
// ============================================================================

export const ISO_TILE_WIDTH = 64;
export const ISO_TILE_HEIGHT = 32;
export const ISO_HALF_W = 32;
export const ISO_HALF_H = 16;

export const ISO_BUILDING_WIDTH = 64;
export const ISO_BUILDING_HEIGHT = 64;

export const ISO_HUB_WIDTH = 128;
export const ISO_HUB_HEIGHT = 128;

export const ISO_ITEM_SIZE = 16;

export const ISO_ORIGIN_X = 2048;
export const ISO_ORIGIN_Y = 96;

export const ISO_WORLD_WIDTH = 4096;
export const ISO_WORLD_HEIGHT = 2240;

// ============================================================================
// Fixed Render Depth Bands
// ============================================================================

export const DIORAMA_DEPTH = 0;
export const OVERLAY_DEPTH = 2000;
export const GHOST_DEPTH = 2100;
export const STATUS_DEPTH = 2500;
export const WEBMCP_HIGHLIGHT_DEPTH = 2800;

// ============================================================================
// Geometry Types
// ============================================================================

export interface Point {
  x: number;
  y: number;
}

export interface IsoDelta {
  dx: number;
  dy: number;
}

// ============================================================================
// Projection & Picking
// ============================================================================

/**
 * Project tile coordinates (tx, ty) to the screen-space center (cx, cy) of its
 * 64x32 isometric ground diamond.
 * Bottom anchor of the diamond is (cx, cy + ISO_HALF_H).
 */
export function tileToScreen(tx: number, ty: number): Point {
  const cx = ISO_ORIGIN_X + (tx - ty) * ISO_HALF_W;
  const cy = ISO_ORIGIN_Y + (tx + ty + 1) * ISO_HALF_H;
  return {
    x: cx || 0,
    y: cy || 0,
  };
}

/**
 * Return the 4 vertices [Top, Right, Bottom, Left] of the tile's isometric diamond.
 */
export function getTileDiamondPoints(
  tx: number,
  ty: number
): [Point, Point, Point, Point] {
  const { x: cx, y: cy } = tileToScreen(tx, ty);
  return [
    { x: cx, y: cy - ISO_HALF_H },
    { x: cx + ISO_HALF_W, y: cy },
    { x: cx, y: cy + ISO_HALF_H },
    { x: cx - ISO_HALF_W, y: cy },
  ];
}

/**
 * Inverse-project world/screen coordinates (wx, wy) to integer tile coordinates.
 * Exact round-trip for tileToScreen(tx, ty) across all grid coordinates 0..63.
 */
export function screenToTile(wx: number, wy: number): Point {
  const dx = wx - ISO_ORIGIN_X;
  const dy = wy - ISO_ORIGIN_Y;
  const u = (dx / ISO_HALF_W + dy / ISO_HALF_H) / 2;
  const v = (dy / ISO_HALF_H - dx / ISO_HALF_W) / 2;
  return {
    x: Math.floor(u) || 0,
    y: Math.floor(v) || 0,
  };
}

/**
 * Screen-space step vector for moving one full tile in a cardinal direction.
 * N = top-right (+32, -16), E = bottom-right (+32, +16),
 * S = bottom-left (-32, +16), W = top-left (-32, -16).
 */
export function directionToIsoDelta(dir: Direction): IsoDelta {
  switch (dir) {
    case "N":
      return { dx: ISO_HALF_W, dy: -ISO_HALF_H };
    case "E":
      return { dx: ISO_HALF_W, dy: ISO_HALF_H };
    case "S":
      return { dx: -ISO_HALF_W, dy: ISO_HALF_H };
    case "W":
      return { dx: -ISO_HALF_W, dy: -ISO_HALF_H };
  }
}

// ============================================================================
// Painter's Algorithm Depth Helpers
// ============================================================================

export function getTerrainDepth(tx: number, ty: number): number {
  return 100 + (tx + ty);
}

export function getTerrainEdgeDepth(tx: number, ty: number): number {
  return 100 + (tx + ty) + 0.5;
}

export function getDepositDepth(tx: number, ty: number): number {
  return 300 + (tx + ty);
}

export function getFloorLogisticsDepth(tx: number, ty: number): number {
  return 500 + (tx + ty) * 10;
}

export function getItemShadowDepth(tx: number, ty: number): number {
  return 500 + (tx + ty) * 10 + 2;
}

export function getItemDepth(tx: number, ty: number): number {
  return 500 + (tx + ty) * 10 + 3;
}

export function getBuildingDepth(tx: number, ty: number): number {
  return 500 + (tx + ty) * 10 + 5;
}

/**
 * Generalized painter's depth for a building of footprint (width x height)
 * anchored at top-left tile (ox, oy).
 * Evaluates to 500 + (ox + oy + (width - 1) * 0.75 + (height - 1) * 0.75) * 10 + 5.
 * For 1x1 returns 500 + (ox + oy) * 10 + 5; for 2x2 returns 500 + (ox + oy + 1.5) * 10 + 5.
 */
export function getMultiTileBuildingDepth(
  ox: number,
  oy: number,
  width: number = 1,
  height: number = 1
): number {
  return 500 + (ox + oy + (width - 1) * 0.75 + (height - 1) * 0.75) * 10 + 5;
}

/**
 * Painter's depth for the 2x2 Hub anchored at top-left tile (ox, oy).
 * Evaluates to 500 + (ox + oy + 1.5) * 10 + 5 so it sorts behind front neighbors
 * (ox+2, oy+1)/(ox+1, oy+2) and in front of back neighbors & its own 4 tiles.
 */
export function getHubDepth(ox: number, oy: number): number {
  return getMultiTileBuildingDepth(ox, oy, 2, 2);
}

export function getParticleDepth(tx: number, ty: number): number {
  return 500 + (tx + ty) * 10 + 7;
}
