// Classic SimCity 2000 (SC2K) daylight color palettes for 2:1 isometric rendering
// Strictly separated colors for terrain, deposits, buildings, and materials
// 4-layer Figure-Ground visibility hierarchy with 315° NW 3-face shading tokens

import type { TerrainType, BuildingType, MaterialId } from "../sim/types";

// ============================================================================
// Palette Type Definitions
// ============================================================================

export interface PaletteEntry {
  hex: string;
  css: string;
}

export type TerrainPalette = Record<TerrainType, PaletteEntry>;
export type DepositPalette = Record<MaterialId, PaletteEntry>;
export type BuildingPalette = Record<BuildingType, PaletteEntry>;
export type MaterialPalette = Record<MaterialId, PaletteEntry>;

function entry(hex: string): PaletteEntry {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return {
    hex,
    css: `rgb(${r}, ${g}, ${b})`,
  };
}

// ============================================================================
// SC2K Daylight & Diorama Constants
// ============================================================================

export const SC2K_PALETTE = {
  bg: "#141923",
  outline: "#1E222A",
  sunTopFactor: 1.12,
  sunWestFactor: 0.96,
  shadeEastFactor: 0.72,
  shadowRgba: "rgba(20, 25, 35, 0.34)",
  topsoil: "#6E5539",
  topsoilShade: "#4F3B26",
  bedrock: "#3A404B",
  bedrockShade: "#262B33",
} as const;

// ============================================================================
// Shading Palette (common shading tokens)
// ============================================================================

export const SHADING_PALETTE = {
  outline: entry("#1E222A"),       // Deep slate navy outline
  highlight: entry("#ECEEF2"),     // Daylight highlight
  shadow: entry("#4B5260"),        // Mid cool shadow
  dropShadow: entry("#282D38"),    // Grounded drop shadow
  metalLight: entry("#C4CAD4"),    // Light steel
  metalMid: entry("#858D99"),      // Mid steel
  metalDark: entry("#525965"),     // Dark structural steel
  alertRed: entry("#C92A3E"),      // Industrial alert red
  alertAmber: entry("#E8961E"),    // Warning amber
  statusGreen: entry("#34B89A"),   // Status green (teal-toned)
};

// ============================================================================
// Terrain Palettes (Layer 1: SC2K sunlit olive grass, clear blue water, slate rock)
// ============================================================================

export const TERRAIN_PALETTE: TerrainPalette = {
  grass: entry("#638C3D"),         // Sunlit SC2K olive grass (G=140 < 180)
  rock: entry("#747C86"),          // Weathered limestone/slate outcrop
  water: entry("#2E6EA3"),         // Clear SC2K daylight blue (avg=106.3 < 150)
};

// ============================================================================
// Ore Deposit Palettes (Layer 2: distinct mineral colors, clearly visible on terrain)
// ============================================================================

export const DEPOSIT_PALETTE: DepositPalette = {
  iron_ore: entry("#4A657A"),          // Cool steel blue-silver
  copper_ore: entry("#C25E34"),        // Warm red-copper orange
  coal: entry("#1C1F24"),              // Jet charcoal black
  silica_sand: entry("#E6D3A3"),       // Bright warm beige
  iron_plate: entry("#B4BDC7"),        // Silver-gray plate
  copper_plate: entry("#A35731"),      // Rich copper brown
  iron_gear: entry("#6D7880"),         // Gunmetal gray gear
  copper_wire: entry("#CC8038"),       // Bronze copper wire
  steel_plate: entry("#5B6B78"),       // Slate steel plate
  silicon_wafer: entry("#5BA8DC"),     // Silicate blue wafer
  circuit_board: entry("#335C22"),     // Forest green PCB
  microchip: entry("#BA8B18"),         // Dark gold chip
  automation_module: entry("#4C6080"), // Steel blue module
  slag: entry("#3F4247"),              // Dark gray slag
};

// ============================================================================
// Building Palettes (Layer 3: SC2K brick, steel & functional industrial tones)
// ============================================================================

export const BUILDING_PALETTE: BuildingPalette = {
  miner: entry("#3A649C"),             // SC2K cobalt steel rig
  belt: entry("#7A6348"),              // Weathered bronze-tan conveyor
  splitter: entry("#7D4E8D"),          // Muted plum steel splitter
  filter_splitter: entry("#C97A2E"),   // Industrial ochre filter
  underground_belt: entry("#3E789E"),  // Slate cyan-steel tunnel
  smelter: entry("#B84A39"),           // SC2K kiln terracotta brick
  assembler: entry("#4E7F52"),         // SC2K industrial sage-green bay
  recycler: entry("#6A7B46"),          // Olive-moss rotary drum
  sensor: entry("#4B548B"),            // Radar indigo-steel tower
  coal_generator: entry("#5A626E"),    // SC2K power plant charcoal steel
  hub: entry("#9E3430"),               // SC2K arcology crimson brick
};

// ============================================================================
// Material Item Palettes (Layer 4: high contrast for 16x16 belt items)
// ============================================================================

export const MATERIAL_PALETTE: MaterialPalette = {
  iron_ore: entry("#706256"),          // Brown-gray iron ore
  copper_ore: entry("#944B1E"),        // Saddle brown copper ore
  coal: entry("#2E3138"),              // Charcoal coal
  silica_sand: entry("#F2DCAD"),       // Wheat sand
  iron_plate: entry("#D4DAE0"),        // Light gray plate
  copper_plate: entry("#D18647"),      // Warm copper plate
  iron_gear: entry("#7B8C9C"),         // Light steel blue gear
  copper_wire: entry("#BA763A"),       // Copper wire
  steel_plate: entry("#6E7F91"),       // Slate gray steel
  silicon_wafer: entry("#9EE6EB"),     // Pale silicate wafer
  circuit_board: entry("#196B28"),     // Dark green PCB
  microchip: entry("#F5CC27"),         // Gold microchip
  automation_module: entry("#685CC7"), // Slate indigo module
  slag: entry("#666A70"),              // Dim gray slag
};

// ============================================================================
// UI/Fault Indicators (high contrast, non-neon)
// ============================================================================

export const UI_PALETTE = {
  fault: entry("#D9303E"),     // Crimson fault
  warning: entry("#EB8C1A"),   // Amber warning
  success: entry("#2F9460"),   // Emerald success
  info: entry("#2B82D9"),      // Cobalt blue info
};

// ============================================================================
// Wave 1 Variant Palettes (cohesive SC2K daylight industrial tones)
// ============================================================================

export const VARIANT_PALETTE = {
  excavatorYellow: entry("#E2AC2A"),     // Construction yellow gantry
  excavatorCharcoal: entry("#3B424D"),   // Heavy crawler undercarriage
  arcGunmetal: entry("#4A5563"),         // Electric arc furnace shell
  arcCopper: entry("#C46A34"),           // Copper transformer coils
  arcDischarge: entry("#8EE8FF"),        // Blue-white electric arc
  pressOrange: entry("#D4622A"),         // Heavy hydraulic press gantry
  pressSteel: entry("#363D48"),          // Dark structural press frame
  turbineConcrete: entry("#9EA6B2"),     // Hyperbolic concrete cooling tower
  turbineHall: entry("#4E6378"),         // Steel turbine hall
  radiatorFin: entry("#6D7A8C"),         // Dry radiator fin bank
  deepBoreTeal: entry("#2E788A"),        // Precision deep bore chassis
  deepBoreCyan: entry("#5ED3E8"),        // Depth sensor cyan ring
  kilnCream: entry("#D9CDB4"),           // Refractory ceramic dome
  kilnCopper: entry("#C46F38"),          // Heat-recovery copper piping
  cleanroomWhite: entry("#E6ECF2"),      // Cleanroom white cladding
  cleanroomGlass: entry("#6BC4DC"),      // Cyan cleanroom dome glass
  solarNavy: entry("#1E3C72"),           // Photovoltaic dark navy cell
  solarFrame: entry("#B6C0CC"),          // Aluminum rack frame
  expressAluminum: entry("#9EB2C7"),     // Silver-blue aluminum rail
  expressCyanLed: entry("#47D1F5"),      // High-speed cyan guide LED
  bufferIron: entry("#444B56"),          // Dark-iron heavy belt slats
  bufferHazard: entry("#E6AE2E"),        // Safety guard amber-yellow
};

// ============================================================================
// Helper Functions
// ============================================================================

/** Get terrain color entry */
export function getTerrainColor(terrain: TerrainType): PaletteEntry {
  return TERRAIN_PALETTE[terrain];
}

/** Get deposit color entry */
export function getDepositColor(material: MaterialId): PaletteEntry {
  return DEPOSIT_PALETTE[material];
}

/** Get building color entry */
export function getBuildingColor(type: BuildingType): PaletteEntry {
  return BUILDING_PALETTE[type];
}

/** Get material item color entry */
export function getMaterialColor(material: MaterialId): PaletteEntry {
  return MATERIAL_PALETTE[material];
}
