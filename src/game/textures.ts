// Procedural 2:1 isometric CanvasTexture registration for Phaser game
// Uses SC2K-style isometric sprite drawers from src/game/sprites/{terrain,terrainEdges,buildings,items}.ts

import type { Scene } from "phaser";
import type { TerrainType, MaterialId, BuildingType, Direction, UndergroundMode } from "../sim/types";
import {
  ISO_TILE_WIDTH,
  ISO_TILE_HEIGHT,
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
  drawBuildingSprite,
  getBuildingTextureKey,
  getVariantSpriteDimensions,
  type BeltCurve,
  type BuildingKeyExtra,
  type BuildingVariant,
} from "./sprites/buildings";
import {
  drawItemSprite,
  getItemTextureKey,
} from "./sprites/items";
import { SC2K_PALETTE } from "./palette";
import {
  drawWaterEdgeOverlay,
  drawRockEdgeOverlay,
  getWaterEdgeTextureKey,
  getRockEdgeTextureKey,
} from "./sprites/terrainEdges";

export const ITEM_SHADOW_TEXTURE_KEY = "item_shadow";
const ITEM_SHADOW_WIDTH = 16;
const ITEM_SHADOW_HEIGHT = 8;
const ELEVATED_TERRAIN_HEIGHT = 48;

const ALL_DIRECTIONS: readonly Direction[] = ["N", "E", "S", "W"];
const CANONICAL_DIRECTIONS: readonly Direction[] = ["N"];
const TWO_FRAMES: readonly number[] = [0, 1];
const FOUR_FRAMES: readonly number[] = [0, 1, 2, 3];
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
const UNDERGROUND_MODES: readonly UndergroundMode[] = ["in", "out"];

interface BuildingTextureEntry {
  key: string;
  type: BuildingType;
  dir: Direction;
  frame: number;
  faulted: boolean;
  variant?: BuildingVariant;
  variantId?: string;
  extra?: BuildingKeyExtra;
  width: number;
  height: number;
}

interface BuildingRegistrationSpec {
  type: BuildingType;
  variantId?: string;
  dirs: readonly Direction[];
  frames: readonly number[];
  curves?: readonly BeltCurve[];
  ugModes?: readonly UndergroundMode[];
  inlandStates?: readonly boolean[];
  hubStages?: readonly number[];
}

const BUILDING_REGISTRATION_SPECS: readonly BuildingRegistrationSpec[] = [
  // Miners (16 standard + 32 strip_excavator + 32 deep_bore = 80)
  { type: "miner", dirs: ALL_DIRECTIONS, frames: TWO_FRAMES },
  { type: "miner", variantId: "strip_excavator", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES },
  { type: "miner", variantId: "deep_bore", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES },
  // Belts (96 standard + 96 express_belt + 96 buffer_belt = 288)
  { type: "belt", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES, curves: BELT_CURVES },
  { type: "belt", variantId: "express_belt", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES, curves: BELT_CURVES },
  { type: "belt", variantId: "buffer_belt", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES, curves: BELT_CURVES },
  // Splitters (4f) & Underground Belts (32 + 32 + 32 + 32 = 128)
  { type: "splitter", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES },
  { type: "filter_splitter", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES },
  { type: "underground_belt", dirs: ALL_DIRECTIONS, frames: TWO_FRAMES, ugModes: UNDERGROUND_MODES },
  { type: "underground_belt", variantId: "long_bridge", dirs: ALL_DIRECTIONS, frames: TWO_FRAMES, ugModes: UNDERGROUND_MODES },
  // Smelters (16 standard + 32 arc_smelter + 32 recuperative_kiln = 80)
  { type: "smelter", dirs: ALL_DIRECTIONS, frames: TWO_FRAMES },
  { type: "smelter", variantId: "arc_smelter", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES },
  { type: "smelter", variantId: "recuperative_kiln", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES },
  // Assemblers (16 standard + 32 press_assembler + 32 cleanroom_fab = 80)
  { type: "assembler", dirs: ALL_DIRECTIONS, frames: TWO_FRAMES },
  { type: "assembler", variantId: "press_assembler", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES },
  { type: "assembler", variantId: "cleanroom_fab", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES },
  // Recyclers & Sensors (16 + 32 refining_separator + 16 + 32 wide_radar = 96)
  { type: "recycler", dirs: ALL_DIRECTIONS, frames: TWO_FRAMES },
  { type: "recycler", variantId: "refining_separator", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES },
  { type: "sensor", dirs: ALL_DIRECTIONS, frames: TWO_FRAMES },
  { type: "sensor", variantId: "wide_radar", dirs: ALL_DIRECTIONS, frames: FOUR_FRAMES },
  // Generators (16 standard + 16 steam_turbine [lakeside+inland] + 8 solar_array = 40)
  { type: "coal_generator", dirs: ALL_DIRECTIONS, frames: TWO_FRAMES },
  { type: "coal_generator", variantId: "steam_turbine", dirs: CANONICAL_DIRECTIONS, frames: FOUR_FRAMES, inlandStates: [false, true] },
  { type: "coal_generator", variantId: "solar_array", dirs: CANONICAL_DIRECTIONS, frames: FOUR_FRAMES },
  // Hub (16 stage 0 + 16 stages 1..4 = 32)
  { type: "hub", dirs: ALL_DIRECTIONS, frames: TWO_FRAMES },
  { type: "hub", dirs: CANONICAL_DIRECTIONS, frames: TWO_FRAMES, hubStages: [1, 2, 3, 4] },
];

function enumerateBuildingTextureEntries(): BuildingTextureEntry[] {
  const faultStates = [false, true];
  const entries: BuildingTextureEntry[] = [];

  for (const spec of BUILDING_REGISTRATION_SPECS) {
    const { width, height } = getVariantSpriteDimensions(spec.type, spec.variantId);
    const curves = spec.curves ?? [undefined];
    const ugModes = spec.ugModes ?? [undefined];
    const inlandStates = spec.inlandStates ?? [undefined];
    const hubStages = spec.hubStages ?? [undefined];

    for (const hubStage of hubStages) {
      for (const inland of inlandStates) {
        const extra: BuildingKeyExtra | undefined =
          inland !== undefined || hubStage !== undefined
            ? {
                ...(inland !== undefined ? { inland } : {}),
                ...(hubStage !== undefined ? { hubStage } : {}),
              }
            : undefined;
        for (const curve of curves) {
          for (const ugMode of ugModes) {
            const variant: BuildingVariant | undefined = curve ?? ugMode;
            for (const dir of spec.dirs) {
              for (const frame of spec.frames) {
                for (const faulted of faultStates) {
                  const key = getBuildingTextureKey(
                    spec.type,
                    dir,
                    frame,
                    curve,
                    ugMode,
                    faulted,
                    spec.variantId,
                    extra
                  );
                  entries.push({
                    key,
                    type: spec.type,
                    dir,
                    frame,
                    faulted,
                    variant,
                    variantId: spec.variantId,
                    extra,
                    width,
                    height,
                  });
                }
              }
            }
          }
        }
      }
    }
  }

  return entries;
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

  // Register building textures (824 isometric building variants: 304 standard + 408 Wave 1 + 112 Wave 2 & 5-Stage Hub)
  registerBuildingTextures(textures);

  // Register item textures (all 14 MaterialId values at 16x16)
  registerItemTextures(textures);

  // Register item shadow texture (16x8 elliptical shadow)
  registerItemShadowTexture(textures);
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
  const entries = enumerateBuildingTextureEntries();

  for (const entry of entries) {
    const canvas = createPixelCanvasTexture(textures, entry.key, entry.width, entry.height);
    const ctx = canvas.getContext();
    drawBuildingSprite(
      ctx,
      entry.type,
      entry.dir,
      entry.frame,
      entry.faulted,
      entry.variant,
      entry.variantId,
      entry.extra
    );
    canvas.refresh();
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

/** Register procedural 16x8 elliptical item shadow texture */
function registerItemShadowTexture(textures: Phaser.Textures.TextureManager): void {
  const canvas = createPixelCanvasTexture(
    textures,
    ITEM_SHADOW_TEXTURE_KEY,
    ITEM_SHADOW_WIDTH,
    ITEM_SHADOW_HEIGHT
  );
  const ctx = canvas.getContext();
  const cx = ITEM_SHADOW_WIDTH / 2;
  const cy = ITEM_SHADOW_HEIGHT / 2;
  const rx = 6;
  const ry = 3;

  ctx.fillStyle = SC2K_PALETTE.bg;
  for (let y = 0; y < ITEM_SHADOW_HEIGHT; y++) {
    const dy = y + 0.5 - cy;
    const ny = dy / ry;
    if (ny * ny >= 1) continue;
    const halfSpan = Math.round(rx * Math.sqrt(1 - ny * ny));
    if (halfSpan <= 0) continue;
    ctx.fillRect(cx - halfSpan, y, halfSpan * 2, 1);
  }

  canvas.refresh();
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

/** Get all expected building texture keys (824 total: 304 standard + 408 Wave 1 + 112 Wave 2 & Hub stages) */
export function getExpectedBuildingKeys(): string[] {
  return enumerateBuildingTextureEntries().map((entry) => entry.key);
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
    ITEM_SHADOW_TEXTURE_KEY,
  ];
}

/** Count expected textures (897 total) */
export function getExpectedTextureCount(): number {
  return getAllExpectedTextureKeys().length;
}
