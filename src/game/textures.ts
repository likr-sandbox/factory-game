// Procedural 2:1 isometric CanvasTexture registration for Phaser game
// Uses SC2K-style isometric sprite drawers from src/game/sprites/{terrain,terrainEdges,buildings,items}.ts

import type { Scene } from "phaser";
import type { TerrainType, MaterialId, BuildingType, Direction } from "../sim/types";
import {
  ISO_TILE_WIDTH,
  ISO_TILE_HEIGHT,
  ISO_BUILDING_WIDTH,
  ISO_BUILDING_HEIGHT,
  ISO_HUB_WIDTH,
  ISO_HUB_HEIGHT,
  ISO_ITEM_SIZE,
} from "./iso";
import {
  drawGrassTile,
  drawRockTile,
  drawWaterTile,
  drawIronOreDeposit,
  drawCopperOreDeposit,
  drawCoalDeposit,
  drawSilicaSandDeposit,
  getTerrainTextureKey,
  getDepositTextureKey,
  TERRAIN_VARIANT_COUNTS,
  DEPOSIT_STAGES,
} from "./sprites/terrain";
import {
  drawBuilding,
  getBuildingTextureKey,
  type BeltCurve,
  type BuildingVariant,
} from "./sprites/buildings";
import {
  drawItemSprite,
  getItemTextureKey,
} from "./sprites/items";
import {
  drawWaterEdgeOverlay,
  drawRockEdgeOverlay,
  getWaterEdgeTextureKey,
  getRockEdgeTextureKey,
} from "./sprites/terrainEdges";

const ELEVATED_TERRAIN_HEIGHT = 48;

const ALL_BUILDING_TYPES: readonly BuildingType[] = [
  "miner",
  "belt",
  "splitter",
  "filter_splitter",
  "underground_belt",
  "smelter",
  "assembler",
  "recycler",
  "sensor",
  "coal_generator",
  "hub",
];

const ALL_DIRECTIONS: readonly Direction[] = ["N", "E", "S", "W"];
const ALL_MATERIALS: readonly MaterialId[] = [
  "iron_ore",
  "copper_ore",
  "coal",
  "silica_sand",
  "iron_plate",
  "copper_plate",
  "iron_gear",
  "copper_wire",
  "steel_plate",
  "silicon_wafer",
  "circuit_board",
  "microchip",
  "automation_module",
  "slag",
];
const DEPOSIT_MATERIALS: readonly MaterialId[] = [
  "iron_ore",
  "copper_ore",
  "coal",
  "silica_sand",
];

const BELT_CURVES: readonly BeltCurve[] = ["straight", "curve_left", "curve_right"];
const UNDERGROUND_MODES: readonly BuildingVariant[] = ["in", "out"];

function getBuildingFrames(type: BuildingType): readonly number[] {
  return type === "belt" ? [0, 1, 2, 3] : [0, 1];
}

function getBuildingVariants(type: BuildingType): readonly (BuildingVariant | undefined)[] {
  if (type === "belt") return BELT_CURVES;
  if (type === "underground_belt") return UNDERGROUND_MODES;
  return [undefined];
}

// ============================================================================
// Texture Registration
// ============================================================================

/** Register all procedural isometric CanvasTextures in the given scene */
export function registerAllTextures(scene: Scene): void {
  const textures = scene.textures;

  // Register terrain textures (grass 64x32, rock 64x48, water 64x48)
  registerTerrainTextures(textures);

  // Register edge overlay textures (water and rock 64x48 masks 1..15)
  registerEdgeTextures(textures);

  // Register ore deposit textures (4 materials × 4 stages at 64x32)
  registerDepositTextures(textures);

  // Register building textures (272 isometric building variants)
  registerBuildingTextures(textures);

  // Register item textures (all 14 MaterialId values at 16x16)
  registerItemTextures(textures);
}

/**
 * Create a CanvasTexture backed by a software-readback-friendly 2D context
 * (`willReadFrequently: true`) so Phaser's CanvasTexture constructor (`getImageData`)
 * never triggers GPU->CPU `ReadPixels` stalls when `antialias: false` is set.
 * Falls back to `textures.createCanvas` in unit-test mocks without `addCanvas`.
 */
function createPixelCanvasTexture(
  textures: Phaser.Textures.TextureManager,
  key: string,
  width: number,
  height: number
): Phaser.Textures.CanvasTexture {
  if (typeof document !== "undefined" && typeof textures.addCanvas === "function") {
    const el = document.createElement("canvas");
    el.width = width;
    el.height = height;
    const ctx2d = el.getContext("2d", { willReadFrequently: true });
    if (ctx2d) {
      ctx2d.imageSmoothingEnabled = false;
    }
    const canvas = textures.addCanvas(key, el);
    if (!canvas) throw new Error(`Failed to create canvas: ${key}`);
    return canvas;
  }

  const canvas = textures.createCanvas(key, width, height);
  if (!canvas) throw new Error(`Failed to create canvas: ${key}`);
  return canvas;
}

/** Register terrain base textures with all variants */
function registerTerrainTextures(textures: Phaser.Textures.TextureManager): void {
  const terrains: TerrainType[] = ["grass", "rock", "water"];

  for (const terrain of terrains) {
    const variantCount = TERRAIN_VARIANT_COUNTS[terrain];
    const width = ISO_TILE_WIDTH;
    const height = terrain === "grass" ? ISO_TILE_HEIGHT : ELEVATED_TERRAIN_HEIGHT;

    for (let v = 0; v < variantCount; v++) {
      const key = getTerrainTextureKey(terrain, v);
      const canvas = createPixelCanvasTexture(textures, key, width, height);
      const ctx = canvas.getContext();

      if (terrain === "grass") {
        drawGrassTile(ctx, v);
      } else if (terrain === "rock") {
        drawRockTile(ctx, v);
      } else {
        drawWaterTile(ctx, v);
      }

      canvas.refresh();
    }
  }
}

/** Register edge overlay textures for water and rock autotiling (64x48, cy=24) */
function registerEdgeTextures(textures: Phaser.Textures.TextureManager): void {
  // Register water edge overlays for masks 1-15
  for (let mask = 1; mask <= 15; mask++) {
    const key = getWaterEdgeTextureKey(mask);
    const canvas = createPixelCanvasTexture(textures, key, ISO_TILE_WIDTH, ELEVATED_TERRAIN_HEIGHT);
    const ctx = canvas.getContext();
    drawWaterEdgeOverlay(ctx, mask);
    canvas.refresh();
  }

  // Register rock edge overlays for masks 1-15
  for (let mask = 1; mask <= 15; mask++) {
    const key = getRockEdgeTextureKey(mask);
    const canvas = createPixelCanvasTexture(textures, key, ISO_TILE_WIDTH, ELEVATED_TERRAIN_HEIGHT);
    const ctx = canvas.getContext();
    drawRockEdgeOverlay(ctx, mask);
    canvas.refresh();
  }
}

/** Register ore deposit textures with all stages (64x32) */
function registerDepositTextures(textures: Phaser.Textures.TextureManager): void {
  for (const deposit of DEPOSIT_MATERIALS) {
    for (const stage of DEPOSIT_STAGES) {
      const key = getDepositTextureKey(deposit, 0, stage);
      const canvas = createPixelCanvasTexture(textures, key, ISO_TILE_WIDTH, ISO_TILE_HEIGHT);
      const ctx = canvas.getContext();

      switch (deposit) {
        case "iron_ore":
          drawIronOreDeposit(ctx, 0, stage);
          break;
        case "copper_ore":
          drawCopperOreDeposit(ctx, 0, stage);
          break;
        case "coal":
          drawCoalDeposit(ctx, 0, stage);
          break;
        case "silica_sand":
          drawSilicaSandDeposit(ctx, 0, stage);
          break;
      }

      canvas.refresh();
    }
  }
}

/** Register all building textures with directions, frames, variants, and fault states */
function registerBuildingTextures(textures: Phaser.Textures.TextureManager): void {
  const faultStates = [false, true];

  for (const type of ALL_BUILDING_TYPES) {
    const width = type === "hub" ? ISO_HUB_WIDTH : ISO_BUILDING_WIDTH;
    const height = type === "hub" ? ISO_HUB_HEIGHT : ISO_BUILDING_HEIGHT;
    const frames = getBuildingFrames(type);
    const variants = getBuildingVariants(type);

    for (const variant of variants) {
      for (const dir of ALL_DIRECTIONS) {
        for (const frame of frames) {
          for (const faulted of faultStates) {
            const baseKey = getBuildingTextureKey(type, dir, frame, variant);
            const key = `${baseKey}_${faulted ? "faulted" : "ok"}`;
            const canvas = createPixelCanvasTexture(textures, key, width, height);
            const ctx = canvas.getContext();
            drawBuilding(ctx, type, dir, frame, faulted, variant);
            canvas.refresh();
          }
        }
      }
    }
  }
}

/** Register all item textures (14 MaterialId values at 16x16) */
function registerItemTextures(textures: Phaser.Textures.TextureManager): void {
  for (const material of ALL_MATERIALS) {
    const key = getItemTextureKey(material);
    const canvas = createPixelCanvasTexture(textures, key, ISO_ITEM_SIZE, ISO_ITEM_SIZE);
    const ctx = canvas.getContext();
    drawItemSprite(ctx, material);
    canvas.refresh();
  }
}

// ============================================================================
// Deterministic Key Helpers
// ============================================================================

/** Get all expected terrain texture keys */
export function getExpectedTerrainKeys(): string[] {
  const terrains: TerrainType[] = ["grass", "rock", "water"];
  const keys: string[] = [];

  for (const terrain of terrains) {
    const variantCount = TERRAIN_VARIANT_COUNTS[terrain];
    for (let v = 0; v < variantCount; v++) {
      keys.push(getTerrainTextureKey(terrain, v));
    }
  }

  return keys;
}

/** Get all expected deposit texture keys */
export function getExpectedDepositKeys(): string[] {
  const keys: string[] = [];

  for (const deposit of DEPOSIT_MATERIALS) {
    for (const stage of DEPOSIT_STAGES) {
      keys.push(getDepositTextureKey(deposit, 0, stage));
    }
  }

  return keys;
}

/** Get all expected edge texture keys */
export function getExpectedEdgeKeys(): string[] {
  const keys: string[] = [];

  // Water edge keys for masks 1-15
  for (let mask = 1; mask <= 15; mask++) {
    keys.push(getWaterEdgeTextureKey(mask));
  }

  // Rock edge keys for masks 1-15
  for (let mask = 1; mask <= 15; mask++) {
    keys.push(getRockEdgeTextureKey(mask));
  }

  return keys;
}

/** Get all expected building texture keys (272 total) */
export function getExpectedBuildingKeys(): string[] {
  const faultStates = [false, true];
  const keys: string[] = [];

  for (const type of ALL_BUILDING_TYPES) {
    const frames = getBuildingFrames(type);
    const variants = getBuildingVariants(type);

    for (const variant of variants) {
      for (const dir of ALL_DIRECTIONS) {
        for (const frame of frames) {
          for (const faulted of faultStates) {
            const baseKey = getBuildingTextureKey(type, dir, frame, variant);
            keys.push(`${baseKey}_${faulted ? "faulted" : "ok"}`);
          }
        }
      }
    }
  }

  return keys;
}

/** Get all expected item texture keys */
export function getExpectedItemKeys(): string[] {
  return ALL_MATERIALS.map((m) => getItemTextureKey(m));
}

/** Get all expected texture keys combined */
export function getAllExpectedTextureKeys(): string[] {
  return [
    ...getExpectedTerrainKeys(),
    ...getExpectedEdgeKeys(),
    ...getExpectedDepositKeys(),
    ...getExpectedBuildingKeys(),
    ...getExpectedItemKeys(),
  ];
}

/** Count expected textures (344 total) */
export function getExpectedTextureCount(): number {
  return getAllExpectedTextureKeys().length;
}
