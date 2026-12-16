// Procedural 16x16 oblique 3D pixel-art sprite drawers for all 14 MaterialIds
// Uses SC2K palette & #1E222A outlines with 315° NW 3-face shading.

import type { MaterialId } from "../../sim/types";
import { getMaterialColor, SC2K_PALETTE, SHADING_PALETTE, UI_PALETTE } from "../palette";
import { shadeHex } from "./isoPrimitives";

type PixelGrid = readonly string[];

function drawPixelGrid(
  ctx: CanvasRenderingContext2D,
  grid: PixelGrid,
  palette: Record<string, string>
): void {
  const rows = Math.min(16, grid.length);
  for (let y = 0; y < rows; y++) {
    const row = grid[y];
    if (!row) continue;
    const cols = Math.min(16, row.length);
    for (let x = 0; x < cols; x++) {
      const ch = row[x];
      if (!ch || ch === ".") continue;
      const color = palette[ch];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

function makeShadedPalette(
  baseHex: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    O: SC2K_PALETTE.outline,
    H: shadeHex(baseHex, 1.3),
    T: shadeHex(baseHex, SC2K_PALETTE.sunTopFactor),
    B: shadeHex(baseHex, SC2K_PALETTE.sunWestFactor),
    D: shadeHex(baseHex, SC2K_PALETTE.shadeEastFactor),
    ...extra,
  };
}

const IRON_ORE_GRID: PixelGrid = [
  "................",
  "................",
  ".....OOOOO......",
  "...OOHHHTTTOO...",
  "..OHTTTTBBBBDO..",
  "..OHTTTBBBDDDO..",
  ".OHTTTBBBBDDDDO.",
  ".OOBBBBDDDDDDDO.",
  ".OOBBBDDDDDDDDO.",
  "..OOBBDDDDDDDO..",
  "...OOBBDDDDDO...",
  "....OOBDDDDO....",
  ".....OOOOOO.....",
  "................",
  "................",
  "................",
];

const COPPER_ORE_GRID: PixelGrid = [
  "................",
  "......OOO.......",
  "....OOHHTOO.....",
  "...OHTTAATTOO...",
  "..OHTAAABBBBDO..",
  "..OHTABBBAADDO..",
  ".OOBBBBBADDDDDO.",
  ".OOBBBBAADDDDDO.",
  ".OOBBDDDDDDDDDO.",
  "..OOBDDDDDDDDO..",
  "...OOBBDDDDDO...",
  "....OOBDDDDO....",
  ".....OOOOOO.....",
  "................",
  "................",
  "................",
];

const COAL_GRID: PixelGrid = [
  "................",
  "................",
  ".....OOOOO......",
  "....OHHHTTOO....",
  "...OHTTBBBBDO...",
  "..OHTTBBBBDDDO..",
  "..OHBBBDDDDDDO..",
  "..OOBBDDDDDDDO..",
  "...OOBDDDDDDO...",
  "...OOBBDDDDO....",
  "....OOBDDDO.....",
  ".....OOOOO......",
  "................",
  "................",
  "................",
  "................",
];

const SILICA_SAND_GRID: PixelGrid = [
  "................",
  "................",
  ".......OO.......",
  ".....OOTTOO.....",
  "....OTTHHTBO....",
  "...OTTTTTBBDO...",
  "..OHTTTTBBBBDO..",
  "..OOTTTBBBBDDDO.",
  ".OOTTTBBBBDDDDO.",
  ".OOBBBBBDDDDDDO.",
  "..OOBBBBDDDDDO..",
  "...OOOOOOOOOO...",
  "................",
  "................",
  "................",
  "................",
];

const IRON_PLATE_GRID: PixelGrid = [
  "................",
  "................",
  "......OOOO......",
  "....OOHHTTOO....",
  "..OOHHTTTTTTOO..",
  ".OHTTTTDTTTTTDO.",
  ".OOTTTTTTTTTDOO.",
  ".OOBOTTTTTTDOBO.",
  "..OOBBOTTDOOBO..",
  "..OOBBBBBBDDDO..",
  "...OOBBBBDDDO...",
  "....OOBBDDDO....",
  ".....OOOOOO.....",
  "................",
  "................",
  "................",
];

const COPPER_PLATE_GRID: PixelGrid = [
  "................",
  "................",
  "......OOOO......",
  "....OOHHTTOO....",
  "..OOHHTTTTTTOO..",
  ".OHTTHHHHHTTTDO.",
  ".OOTTHBBBHTTTDO.",
  ".OOBOTTTTTTDOBO.",
  "..OOBBOTTDOOBO..",
  "..OOBBBBBBDDDO..",
  "...OOBBBBDDDO...",
  "....OOBBDDDO....",
  ".....OOOOOO.....",
  "................",
  "................",
  "................",
];

const STEEL_PLATE_GRID: PixelGrid = [
  "................",
  "................",
  ".....OOOOOO.....",
  "...OOHHTTTTOO...",
  "..OHTTTTTTTTDO..",
  ".OHTTHHHHHHTTDO.",
  ".OOTTTTTTTTTTDO.",
  ".OOBBTTTTTTDDDO.",
  ".OOBBBBDDDDDDDO.",
  "..OOBBBBDDDDDO..",
  "...OOBBBBDDDO...",
  "....OOOOOOOO....",
  "................",
  "................",
  "................",
  "................",
];

const IRON_GEAR_GRID: PixelGrid = [
  "......OOOO......",
  ".....OHTTOO.....",
  "..OO.OOTTOO.OO..",
  ".OHTTOOOOOOTBDO.",
  ".OTTTTTTTTTBBDO.",
  "..OOTTOOOOTBDO..",
  "OOOOOTOBBOTDOOOO",
  "OHTTTOOOOOOTBBDO",
  "OBBBDTOOOOTBDDDO",
  "OOOOOOTTTTBDOOOO",
  "..OOBTTTTBBDOO..",
  ".OBBDOOOOOOBBDO.",
  "..OO.OOBBDO.OO..",
  ".....OOBBDO.....",
  "......OOOO......",
  "................",
];

const COPPER_WIRE_GRID: PixelGrid = [
  "................",
  "....OOOOOOOO....",
  "..OOHHTTTTBBOO..",
  ".OHTTTTTTTTTBDO.",
  ".OHTTOOOOOOTBDO.",
  ".OOTTOOOOOOTDDO.",
  ".OOTTOOOOOOTDDO.",
  ".OOBBOOOOOOBDDO.",
  ".OOBBBBBBBBBDDDO",
  "..OOBBDDDDDDDO..",
  "..OOBBDDDDDDDO..",
  "...OOBBDDDDDO...",
  "....OOOOOOOO....",
  "................",
  "................",
  "................",
];

const SILICON_WAFER_GRID: PixelGrid = [
  "................",
  ".....OOOOOO.....",
  "...OOHHTTTTOO...",
  "..OHTATHTATBDO..",
  ".OHTTTTTTTTBBDO.",
  ".OHTATHTATBBBDO.",
  ".OOTTTTTTTBBBDO.",
  ".OOBTATHTBBDDDO.",
  "..OOBBBBBDDDDO..",
  "...OOBBDDDDDO...",
  "....OOODODDO....",
  ".....OOOOOO.....",
  "................",
  "................",
  "................",
  "................",
];

const CIRCUIT_BOARD_GRID: PixelGrid = [
  "................",
  "......OOOO......",
  "....OOGTTTOO....",
  "..OOGGTHHTTTGO..",
  ".OOGTTTHOOOTBGO.",
  ".OGTTTHOAAOTBDO.",
  ".OOBTTHOAAODBDO.",
  "..OOBBBOOOOBDO..",
  "..OOBGGGGGBDDO..",
  "...OOBGGGDDDO...",
  "....OOBBDDDO....",
  ".....OOOOOO.....",
  "................",
  "................",
  "................",
  "................",
];

const MICROCHIP_GRID: PixelGrid = [
  "................",
  "......OOOO......",
  "....OOGTTGOO....",
  "...OGTTAAATGGO..",
  "..OOGTTTTTTTGO..",
  "..OGTTTTTTTTDGO.",
  ".OOGTTHHHHTTDGO.",
  ".OGTTTTTTTTDDGO.",
  ".OOBBTTTTDDDDGO.",
  "..OOBBBDDDDDDO..",
  "...OOBBDDDDDO...",
  "....OOBDDDDO....",
  ".....OOOOOO.....",
  "................",
  "................",
  "................",
];

const AUTOMATION_MODULE_GRID: PixelGrid = [
  "......OOOO......",
  "....OOHHTTOO....",
  "..OOHHTTTTTTOO..",
  ".OHTTTTHHHTTTDO.",
  ".OHTTTTTTTTTTDO.",
  ".OBOTTTTTTTDODO.",
  ".OBBOHHTTTDDODO.",
  ".OBAAOBBBDXDDDO.",
  ".OBBBOBBBDXDDDO.",
  ".OBBBOBBBDDDDDO.",
  "..OBBOBBBDDDDO..",
  "...OBOBBDDDDO...",
  "....OOBDDDDO....",
  ".....OOOOOO.....",
  "................",
  "................",
];

const SLAG_GRID: PixelGrid = [
  "................",
  "................",
  ".....OOOOO......",
  "...OOHHTBBOO....",
  "..OHTBBOOBBDO...",
  "..OHTBBDDDBBDO..",
  ".OOBBDOODDDDDO..",
  ".OOBDDDDODDDDO..",
  "..OOBDDDDDDDO...",
  "...OOBBDDDDO....",
  "....OOBDDDO.....",
  ".....OOOOO......",
  "................",
  "................",
  "................",
  "................",
];

/** Draw 16x16 oblique 3D pixel-art item sprite based on material ID */
export function drawItemSprite(ctx: CanvasRenderingContext2D, material: MaterialId): void {
  const baseHex = getMaterialColor(material).hex;

  switch (material) {
    case "iron_ore":
      drawPixelGrid(ctx, IRON_ORE_GRID, makeShadedPalette(baseHex));
      break;
    case "copper_ore":
      drawPixelGrid(
        ctx,
        COPPER_ORE_GRID,
        makeShadedPalette(baseHex, { A: "#E88B4D" })
      );
      break;
    case "coal":
      drawPixelGrid(
        ctx,
        COAL_GRID,
        makeShadedPalette(baseHex, { H: "#737A88", T: "#4A505C", B: "#363A44", D: "#262930" })
      );
      break;
    case "silica_sand":
      drawPixelGrid(
        ctx,
        SILICA_SAND_GRID,
        makeShadedPalette(baseHex, { H: "#FFF4D4" })
      );
      break;
    case "iron_plate":
      drawPixelGrid(ctx, IRON_PLATE_GRID, makeShadedPalette(baseHex));
      break;
    case "copper_plate":
      drawPixelGrid(ctx, COPPER_PLATE_GRID, makeShadedPalette(baseHex));
      break;
    case "steel_plate":
      drawPixelGrid(
        ctx,
        STEEL_PLATE_GRID,
        makeShadedPalette(baseHex, { H: SHADING_PALETTE.metalLight.hex })
      );
      break;
    case "iron_gear":
      drawPixelGrid(ctx, IRON_GEAR_GRID, makeShadedPalette(baseHex));
      break;
    case "copper_wire":
      drawPixelGrid(
        ctx,
        COPPER_WIRE_GRID,
        makeShadedPalette(baseHex, { H: "#E6A05E" })
      );
      break;
    case "silicon_wafer":
      drawPixelGrid(
        ctx,
        SILICON_WAFER_GRID,
        makeShadedPalette(baseHex, { A: SHADING_PALETTE.metalMid.hex })
      );
      break;
    case "circuit_board":
      drawPixelGrid(
        ctx,
        CIRCUIT_BOARD_GRID,
        makeShadedPalette(baseHex, {
          G: "#E0B434",
          H: SHADING_PALETTE.metalLight.hex,
          A: "#303642",
        })
      );
      break;
    case "microchip":
      drawPixelGrid(
        ctx,
        MICROCHIP_GRID,
        {
          O: SC2K_PALETTE.outline,
          H: "#6C7484",
          T: "#383E4A",
          B: "#2B303A",
          D: "#22262E",
          G: baseHex,
          A: UI_PALETTE.fault.hex,
        }
      );
      break;
    case "automation_module":
      drawPixelGrid(
        ctx,
        AUTOMATION_MODULE_GRID,
        makeShadedPalette(baseHex, {
          A: SHADING_PALETTE.statusGreen.hex,
          X: UI_PALETTE.info.hex,
        })
      );
      break;
    case "slag":
      drawPixelGrid(
        ctx,
        SLAG_GRID,
        makeShadedPalette(baseHex, { H: "#8A8F98" })
      );
      break;
  }
}

/** Get texture key for a material */
export function getItemTextureKey(material: MaterialId): string {
  return `item_${material}`;
}
