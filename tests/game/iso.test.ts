import { describe, it, expect } from "vitest";
import {
  ISO_TILE_WIDTH,
  ISO_TILE_HEIGHT,
  ISO_HALF_W,
  ISO_HALF_H,
  ISO_BUILDING_WIDTH,
  ISO_BUILDING_HEIGHT,
  ISO_HUB_WIDTH,
  ISO_HUB_HEIGHT,
  ISO_ITEM_SIZE,
  ISO_ORIGIN_X,
  ISO_ORIGIN_Y,
  ISO_WORLD_WIDTH,
  ISO_WORLD_HEIGHT,
  DIORAMA_DEPTH,
  OVERLAY_DEPTH,
  GHOST_DEPTH,
  STATUS_DEPTH,
  WEBMCP_HIGHLIGHT_DEPTH,
  tileToScreen,
  screenToTile,
  getTileDiamondPoints,
  directionToIsoDelta,
  getTerrainDepth,
  getTerrainEdgeDepth,
  getDepositDepth,
  getFloorLogisticsDepth,
  getItemShadowDepth,
  getItemDepth,
  getBuildingDepth,
  getMultiTileBuildingDepth,
  getHubDepth,
  getParticleDepth,
} from "../../src/game/iso";

describe("Isometric Projection & Depth Banding (iso.ts)", () => {
  it("exports exact isometric dimensions and fixed depth band constants", () => {
    expect(ISO_TILE_WIDTH).toBe(64);
    expect(ISO_TILE_HEIGHT).toBe(32);
    expect(ISO_HALF_W).toBe(32);
    expect(ISO_HALF_H).toBe(16);
    expect(ISO_BUILDING_WIDTH).toBe(64);
    expect(ISO_BUILDING_HEIGHT).toBe(64);
    expect(ISO_HUB_WIDTH).toBe(128);
    expect(ISO_HUB_HEIGHT).toBe(128);
    expect(ISO_ITEM_SIZE).toBe(16);
    expect(ISO_ORIGIN_X).toBe(2048);
    expect(ISO_ORIGIN_Y).toBe(96);
    expect(ISO_WORLD_WIDTH).toBe(4096);
    expect(ISO_WORLD_HEIGHT).toBe(2240);

    expect(DIORAMA_DEPTH).toBe(0);
    expect(OVERLAY_DEPTH).toBe(2000);
    expect(GHOST_DEPTH).toBe(2100);
    expect(STATUS_DEPTH).toBe(2500);
    expect(WEBMCP_HIGHLIGHT_DEPTH).toBe(2800);
  });

  it("round-trips screenToTile(tileToScreen(tx, ty)) across all corners, Hub, and full 0..63 grid", () => {
    // Corners & Hub
    for (const [tx, ty] of [
      [0, 0],
      [63, 0],
      [0, 63],
      [63, 63],
      [31, 31],
      [32, 31],
      [31, 32],
      [32, 32],
    ] as const) {
      const screen = tileToScreen(tx, ty);
      expect(screenToTile(screen.x, screen.y)).toEqual({ x: tx, y: ty });
    }

    // Exhaustive 64x64 grid
    for (let ty = 0; ty < 64; ty++) {
      for (let tx = 0; tx < 64; tx++) {
        const { x, y } = tileToScreen(tx, ty);
        expect(screenToTile(x, y)).toEqual({ x: tx, y: ty });
      }
    }
  });

  it("computes exact diamond vertices around tileToScreen center", () => {
    const { x: cx, y: cy } = tileToScreen(10, 20);
    expect(getTileDiamondPoints(10, 20)).toEqual([
      { x: cx, y: cy - 16 },
      { x: cx + 32, y: cy },
      { x: cx, y: cy + 16 },
      { x: cx - 32, y: cy },
    ]);
  });

  it("returns exact directionToIsoDelta vectors for N, E, S, W", () => {
    expect(directionToIsoDelta("N")).toEqual({ dx: 32, dy: -16 });
    expect(directionToIsoDelta("E")).toEqual({ dx: 32, dy: 16 });
    expect(directionToIsoDelta("S")).toEqual({ dx: -32, dy: 16 });
    expect(directionToIsoDelta("W")).toEqual({ dx: -32, dy: -16 });
  });

  it("maintains strict painter's depth occlusion invariants for single tiles, front/back neighbors, and 2x2 Hub", () => {
    const tx = 15;
    const ty = 22;

    expect(getParticleDepth(tx, ty)).toBeGreaterThan(getBuildingDepth(tx, ty));
    expect(getBuildingDepth(tx, ty)).toBeGreaterThan(getItemDepth(tx, ty));
    expect(getItemDepth(tx, ty)).toBeGreaterThan(getItemShadowDepth(tx, ty));
    expect(getItemShadowDepth(tx, ty)).toBeGreaterThan(getFloorLogisticsDepth(tx, ty));
    expect(getFloorLogisticsDepth(tx, ty)).toBeGreaterThan(getDepositDepth(tx, ty));
    expect(getDepositDepth(tx, ty)).toBeGreaterThan(getTerrainEdgeDepth(tx, ty));
    expect(getTerrainEdgeDepth(tx, ty)).toBeGreaterThan(getTerrainDepth(tx, ty));

    // Front neighbors (+x or +y) always occlude back tile (tx, ty)
    expect(getBuildingDepth(tx + 1, ty)).toBeGreaterThan(getBuildingDepth(tx, ty));
    expect(getBuildingDepth(tx, ty + 1)).toBeGreaterThan(getBuildingDepth(tx, ty));
    expect(getTerrainDepth(tx + 1, ty)).toBeGreaterThan(getTerrainDepth(tx, ty));
    expect(getTerrainDepth(tx, ty + 1)).toBeGreaterThan(getTerrainDepth(tx, ty));

    // 2x2 Hub at (31, 31): depth 1140 sits behind front neighbors (33,32)/(32,33)=1155 and in front of back neighbors (30,31)/(31,30)=1115 & footprint tiles
    const hubDepth = getHubDepth(31, 31);
    expect(hubDepth).toBe(1140);
    expect(getBuildingDepth(33, 32)).toBe(1155);
    expect(getBuildingDepth(32, 33)).toBe(1155);
    expect(hubDepth).toBeLessThan(getBuildingDepth(33, 32));
    expect(hubDepth).toBeLessThan(getBuildingDepth(32, 33));
    expect(hubDepth).toBeGreaterThan(getBuildingDepth(30, 31));
    expect(hubDepth).toBeGreaterThan(getBuildingDepth(31, 30));
    expect(hubDepth).toBeGreaterThan(getFloorLogisticsDepth(31, 31));
    expect(hubDepth).toBeGreaterThan(getFloorLogisticsDepth(32, 31));
    expect(hubDepth).toBeGreaterThan(getFloorLogisticsDepth(31, 32));
    expect(hubDepth).toBeGreaterThanOrEqual(getFloorLogisticsDepth(32, 32));
    expect(hubDepth).toBeGreaterThan(getDepositDepth(32, 32));
    expect(hubDepth).toBeGreaterThan(getTerrainDepth(32, 32));
  });

  it("generalizes multi-tile depth via getMultiTileBuildingDepth for 1x1 and 2x2 buildings with strict painter ordering", () => {
    expect(getMultiTileBuildingDepth(10, 14)).toBe(getBuildingDepth(10, 14));
    expect(getMultiTileBuildingDepth(10, 14, 1, 1)).toBe(getBuildingDepth(10, 14));
    expect(getMultiTileBuildingDepth(31, 31, 2, 2)).toBe(getHubDepth(31, 31));
    expect(getMultiTileBuildingDepth(10, 10, 2, 2)).toBe(500 + (10 + 10 + 1.5) * 10 + 5);

    const heavyDepth = getMultiTileBuildingDepth(10, 10, 2, 2); // 720
    // Back 1x1 neighbors sort strictly behind 2x2
    expect(getBuildingDepth(9, 10)).toBeLessThan(heavyDepth);
    expect(getBuildingDepth(10, 9)).toBeLessThan(heavyDepth);
    expect(getBuildingDepth(9, 11)).toBeLessThan(heavyDepth);
    expect(getBuildingDepth(11, 9)).toBeLessThan(heavyDepth);

    // Front 1x1 neighbors sort strictly in front of 2x2
    expect(getBuildingDepth(12, 10)).toBeGreaterThan(heavyDepth);
    expect(getBuildingDepth(10, 12)).toBeGreaterThan(heavyDepth);
    expect(getBuildingDepth(12, 11)).toBeGreaterThan(heavyDepth);
    expect(getBuildingDepth(11, 12)).toBeGreaterThan(heavyDepth);
  });
});
