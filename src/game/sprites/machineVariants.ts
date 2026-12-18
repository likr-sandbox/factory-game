// Isometric Wave 1 machine variant sprites:
// - 128x128 2x2 Heavy Industry (4 frames): strip_excavator, arc_smelter, press_assembler, steam_turbine (lakeside & inland)
// - 64x64 1x1 Precision Engineering (4 frames): deep_bore, recuperative_kiln, cleanroom_fab, solar_array

import type { Direction } from "../../sim/types";
import { SC2K_PALETTE, SHADING_PALETTE, UI_PALETTE, VARIANT_PALETTE } from "../palette";
import {
  drawIsoBox,
  drawIsoCylinder,
  drawIsoDiamond,
  drawIsoDropShadow,
  drawIsoTaperedChimney,
  shadeHex,
  type IsoShadingColors,
} from "./isoPrimitives";
import {
  drawFaultBadge,
  drawFaultBadge64,
  drawIsoChevron,
  drawIsoFoundation,
  drawIsoOutputChute,
  drawIsoPolygon,
  localToIso,
  makeShadingColors,
} from "./buildingHelpers";

const CX_1 = 32;
const CY_1 = 48;
const CX_2 = 64;
const CY_2 = 96;

const CHEVRON_GOLD = "#E8B838";
const FLAME_ORANGE = "#E86F1A";
const FLAME_YELLOW = "#FFD166";

function validateFourFrame(name: string, frame: number): void {
  if (frame !== 0 && frame !== 1 && frame !== 2 && frame !== 3) {
    throw new Error(`${name}: invalid frame ${frame}`);
  }
}

/**
 * Draw 2 symmetrical front output chutes for 2x2 heavy machines (at right = -0.25, +0.25).
 */
function drawDualOutputChutes(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  colors: IsoShadingColors,
  leftAccent: string,
  rightAccent: string,
  baseZ = 0
): void {
  const offsets = [
    { right: -0.24, accent: leftAccent },
    { right: 0.24, accent: rightAccent },
  ];
  const f0 = 0.28;
  const f1 = 0.49;
  const w = 0.1;
  const h = 7;

  for (const { right, accent } of offsets) {
    const pBL = localToIso(CX_2, CY_2, dir, f0, right - w, baseZ, 128, 64);
    const pBR = localToIso(CX_2, CY_2, dir, f0, right + w, baseZ, 128, 64);
    const pFL = localToIso(CX_2, CY_2, dir, f1, right - w, baseZ, 128, 64);
    const pFR = localToIso(CX_2, CY_2, dir, f1, right + w, baseZ, 128, 64);

    const tBL = localToIso(CX_2, CY_2, dir, f0, right - w, baseZ + h, 128, 64);
    const tBR = localToIso(CX_2, CY_2, dir, f0, right + w, baseZ + h, 128, 64);
    const tFL = localToIso(CX_2, CY_2, dir, f1, right - w, baseZ + h, 128, 64);
    const tFR = localToIso(CX_2, CY_2, dir, f1, right + w, baseZ + h, 128, 64);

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

    drawIsoPolygon(ctx, [tBL, tFL, tFR, tBR], colors.top, colors.outline);

    const cPos = localToIso(CX_2, CY_2, dir, 0.39, right, baseZ + h + 0.5, 128, 64);
    drawIsoChevron(ctx, cPos.x, cPos.y, dir, accent, 0, 0, 0.14);
  }
}

function draw2x2Foundation(
  ctx: CanvasRenderingContext2D,
  colors: IsoShadingColors,
  height = 6
): void {
  drawIsoDropShadow(ctx, CX_2, CY_2, 56, 28, 4, 2);
  drawIsoBox(ctx, CX_2, CY_2, 56, 28, height, colors);
}

// ============================================================================
// 128x128 2x2 Heavy Industry Variants
// ============================================================================

/**
 * 1. strip_excavator (128x128, 4f): Construction yellow x charcoal giant bucket-wheel excavator
 */
export function drawStripExcavator(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateFourFrame("drawStripExcavator", frame);
  ctx.clearRect(0, 0, 128, 128);

  const charcoal = makeShadingColors(VARIANT_PALETTE.excavatorCharcoal.hex);
  const yellow = makeShadingColors(VARIANT_PALETTE.excavatorYellow.hex);
  const steel = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const darkSteel = makeShadingColors(SHADING_PALETTE.metalDark.hex);

  draw2x2Foundation(ctx, charcoal, 6);
  drawDualOutputChutes(ctx, dir, steel, CHEVRON_GOLD, CHEVRON_GOLD, 0);

  // Twin crawler treads on SW/SE base
  drawIsoBox(ctx, 44, 96, 18, 9, 7, darkSteel);
  drawIsoBox(ctx, 84, 96, 18, 9, 7, darkSteel);

  // Slewing central turntable & main yellow machinery deck
  drawIsoCylinder(ctx, CX_2, 88, 22, 11, 8, charcoal);
  drawIsoBox(ctx, CX_2, 80, 32, 16, 18, yellow);

  // Operator cab with tinted window on left corner
  drawIsoBox(ctx, 44, 66, 10, 5, 10, yellow);
  drawIsoPolygon(
    ctx,
    [
      { x: 36, y: 58 },
      { x: 44, y: 62 },
      { x: 44, y: 67 },
      { x: 36, y: 63 },
    ],
    "#5894B8",
    SC2K_PALETTE.outline
  );

  // Counterweight tower + lattice mast
  drawIsoBox(ctx, 82, 68, 12, 6, 16, charcoal);
  ctx.save();
  ctx.strokeStyle = SC2K_PALETTE.outline;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(82, 52);
  ctx.lineTo(64, 24);
  ctx.lineTo(30, 44);
  ctx.stroke();
  ctx.strokeStyle = VARIANT_PALETTE.excavatorYellow.hex;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(82, 52);
  ctx.lineTo(64, 24);
  ctx.lineTo(30, 44);
  ctx.stroke();
  ctx.restore();

  // Giant bucket-wheel boom extending toward SW/forward
  const boomBase = localToIso(CX_2, CY_2, dir, -0.05, 0, 26, 128, 64);
  const wheelCenterRaw = localToIso(CX_2, CY_2, dir, 0.34, -0.14, 34, 128, 64);
  const wheelX = Math.max(22, Math.min(106, Math.round(wheelCenterRaw.x)));
  const wheelY = Math.max(22, Math.min(72, Math.round(wheelCenterRaw.y)));

  // Boom truss beam
  ctx.save();
  ctx.strokeStyle = SC2K_PALETTE.outline;
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(boomBase.x, boomBase.y);
  ctx.lineTo(wheelX, wheelY);
  ctx.stroke();

  ctx.strokeStyle = VARIANT_PALETTE.excavatorYellow.hex;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(boomBase.x, boomBase.y);
  ctx.lineTo(wheelX, wheelY);
  ctx.stroke();

  // Rotating 4-frame bucket cutter wheel
  const rWheel = 14;
  ctx.fillStyle = darkSteel.right;
  ctx.strokeStyle = SC2K_PALETTE.outline;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(wheelX, wheelY, rWheel, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = yellow.top;
  ctx.beginPath();
  ctx.arc(wheelX, wheelY, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 8 rotating buckets around rim
  const angleOffset = frame * (Math.PI / 8);
  for (let i = 0; i < 8; i++) {
    const a = angleOffset + (i * Math.PI) / 4;
    const bx = Math.round(wheelX + Math.cos(a) * rWheel);
    const by = Math.round(wheelY + Math.sin(a) * rWheel);
    ctx.fillStyle = SC2K_PALETTE.outline;
    ctx.fillRect(bx - 3, by - 3, 6, 6);
    ctx.fillStyle = i % 2 === 0 ? VARIANT_PALETTE.excavatorYellow.hex : SHADING_PALETTE.metalLight.hex;
    ctx.fillRect(bx - 2, by - 2, 4, 4);
  }
  ctx.restore();

  // Top status beacon
  ctx.fillStyle = frame % 2 === 0 ? CHEVRON_GOLD : SHADING_PALETTE.alertAmber.hex;
  ctx.fillRect(62, 21, 4, 3);

  if (faulted) {
    drawFaultBadge64(ctx);
  }
}

/**
 * 2. arc_smelter (128x128, 4f): Gunmetal cylindrical electric arc furnace + 3 graphite electrodes + copper transformer + 4f blue-white arc
 */
export function drawArcSmelter(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateFourFrame("drawArcSmelter", frame);
  ctx.clearRect(0, 0, 128, 128);

  const concrete = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  const gunmetal = makeShadingColors(VARIANT_PALETTE.arcGunmetal.hex);
  const copper = makeShadingColors(VARIANT_PALETTE.arcCopper.hex);
  const graphite = makeShadingColors("#2A2F38");

  draw2x2Foundation(ctx, concrete, 6);
  drawDualOutputChutes(ctx, dir, gunmetal, CHEVRON_GOLD, SHADING_PALETTE.alertAmber.hex, 0);

  // Side copper-wound transformer substation block
  drawIsoBox(ctx, 90, 82, 16, 8, 20, gunmetal);
  for (let i = 0; i < 3; i++) {
    drawIsoCylinder(ctx, 84 + i * 5, 64 + i * 2.5, 3, 1.5, 7, copper);
  }

  // Main gunmetal cylindrical electric arc furnace drum
  drawIsoCylinder(ctx, 56, 86, 28, 14, 26, gunmetal);

  // Heavy reinforcing collar ribs around drum
  drawIsoDiamond(ctx, 56, 74, 29, 14.5, "rgba(0,0,0,0)", SC2K_PALETTE.outline);
  drawIsoCylinder(ctx, 56, 60, 26, 13, 4, concrete);

  // Glowing molten furnace hearth window on SW wall (pulsing over 4 frames)
  drawIsoPolygon(
    ctx,
    [
      { x: 35, y: 72 },
      { x: 49, y: 79 },
      { x: 49, y: 88 },
      { x: 35, y: 81 },
    ],
    SC2K_PALETTE.outline
  );
  const glowColor = frame === 1 || frame === 2 ? "#FFFFFF" : frame === 0 ? FLAME_ORANGE : FLAME_YELLOW;
  drawIsoPolygon(
    ctx,
    [
      { x: 37, y: 74 },
      { x: 47, y: 79 },
      { x: 47, y: 86 },
      { x: 37, y: 81 },
    ],
    glowColor
  );

  // 3 vertical graphite electrodes descending through furnace crown
  const electrodes = [
    { x: 47, y: 55 },
    { x: 56, y: 51 },
    { x: 65, y: 55 },
  ];
  const plunge = frame === 1 || frame === 2 ? 2 : 0;
  for (const el of electrodes) {
    drawIsoCylinder(ctx, el.x, el.y + plunge, 3.5, 1.75, 22, graphite);
    // Copper busbar clamp at electrode top
    ctx.fillStyle = copper.top;
    ctx.fillRect(el.x - 4, el.y - 22 + plunge, 8, 3);
  }

  // 4-frame blue-white electric arc discharge
  const arcColor = VARIANT_PALETTE.arcDischarge.hex;
  ctx.save();
  ctx.strokeStyle = arcColor;
  ctx.lineWidth = frame === 1 || frame === 2 ? 2.5 : 1.5;
  ctx.beginPath();
  if (frame === 0) {
    ctx.moveTo(47, 54);
    ctx.lineTo(52, 49);
    ctx.lineTo(56, 52);
  } else if (frame === 1) {
    ctx.moveTo(47, 56);
    ctx.lineTo(51, 47);
    ctx.lineTo(56, 53);
    ctx.lineTo(61, 46);
    ctx.lineTo(65, 56);
  } else if (frame === 2) {
    ctx.moveTo(56, 53);
    ctx.lineTo(60, 44);
    ctx.lineTo(65, 56);
  } else {
    ctx.moveTo(47, 54);
    ctx.lineTo(56, 50);
    ctx.lineTo(65, 54);
  }
  ctx.stroke();

  // Bright core arc flash spark pixels
  ctx.fillStyle = "#FFFFFF";
  const fx = electrodes[frame % 3]!.x;
  const fy = electrodes[frame % 3]!.y - 2;
  ctx.fillRect(fx - 2, fy, 4, 2);
  ctx.restore();

  if (faulted) {
    drawFaultBadge64(ctx);
  }
}

/**
 * 3. press_assembler (128x128, 4f): Industrial orange x black steel gantry with 4-frame vertical hydraulic press strike
 */
export function drawPressAssembler(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateFourFrame("drawPressAssembler", frame);
  ctx.clearRect(0, 0, 128, 128);

  const bedColors = makeShadingColors(VARIANT_PALETTE.pressSteel.hex);
  const orange = makeShadingColors(VARIANT_PALETTE.pressOrange.hex);
  const steel = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const chrome = makeShadingColors(SHADING_PALETTE.metalLight.hex);

  draw2x2Foundation(ctx, bedColors, 6);
  drawDualOutputChutes(ctx, dir, steel, CHEVRON_GOLD, CHEVRON_GOLD, 0);

  // Side feed hoppers (left & right)
  drawIsoBox(ctx, 32, 84, 12, 6, 14, steel);
  drawIsoBox(ctx, 96, 84, 12, 6, 14, steel);

  // Heavy press anvil die bed
  drawIsoBox(ctx, CX_2, 86, 28, 14, 10, bedColors);

  // Animated workpiece + strike spark when ram hits (frame 2)
  drawIsoBox(ctx, CX_2, 74, 10, 5, 3, chrome);
  if (frame === 2) {
    ctx.fillStyle = FLAME_YELLOW;
    ctx.fillRect(50, 70, 5, 2);
    ctx.fillRect(73, 70, 5, 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(60, 71, 8, 2);
  }

  // Back gantry columns
  drawIsoBox(ctx, 64, 70, 6, 3, 38, orange);
  drawIsoBox(ctx, 88, 82, 6, 3, 38, orange);
  drawIsoBox(ctx, 40, 82, 6, 3, 38, orange);

  // Reciprocating hydraulic press ram (frame 0: raised, 1: down, 2: impact, 3: rising)
  const ramDrop = frame === 0 ? 0 : frame === 1 ? 8 : frame === 2 ? 14 : 6;
  drawIsoCylinder(ctx, CX_2, 54 + ramDrop, 7, 3.5, 16, chrome);
  drawIsoBox(ctx, CX_2, 62 + ramDrop, 18, 9, 8, bedColors);

  // Front gantry column & overhead orange hydraulic crown beam
  drawIsoBox(ctx, 64, 94, 6, 3, 36, orange);
  drawIsoBox(ctx, CX_2, 46, 30, 15, 10, orange);

  // Top twin hydraulic accumulator cylinders
  drawIsoCylinder(ctx, 54, 34, 5, 2.5, 10, steel);
  drawIsoCylinder(ctx, 74, 34, 5, 2.5, 10, steel);

  // Status beacon on crown
  ctx.fillStyle = frame === 2 ? FLAME_ORANGE : SHADING_PALETTE.statusGreen.hex;
  ctx.fillRect(62, 39, 4, 3);

  if (faulted) {
    drawFaultBadge64(ctx);
  }
}

/**
 * 4. steam_turbine (128x128, 4f, direction-invariant):
 *    - Lakeside (inland = false): SC2K hyperbolic concrete cooling tower + steel turbine hall + 4f steam plume
 *    - Inland (inland = true): Dry air-cooled finned radiator bank + 3 rotating fans + steel turbine hall
 */
export function drawSteamTurbine(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean,
  inland = false
): void {
  validateFourFrame("drawSteamTurbine", frame);
  void dir;
  ctx.clearRect(0, 0, 128, 128);

  const concrete = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const hall = makeShadingColors(VARIANT_PALETTE.turbineHall.hex);
  const darkSteel = makeShadingColors(SHADING_PALETTE.metalDark.hex);

  draw2x2Foundation(ctx, concrete, 6);

  // Steel turbine generator hall on SW foreground
  drawIsoBox(ctx, 50, 92, 24, 12, 18, hall);
  // Generator rotor housing cylinder on roof
  drawIsoCylinder(ctx, 48, 72, 10, 5, 7, darkSteel);
  // Spinning copper-gold turbine shaft indicator (4 frames)
  const spinOffset = (frame % 2) * 3;
  ctx.fillStyle = CHEVRON_GOLD;
  ctx.fillRect(44 + spinOffset, 67, 4, 2);

  if (!inland) {
    // Lakeside: water intake pipework + iconic hyperbolic concrete cooling tower
    const tower = makeShadingColors(VARIANT_PALETTE.turbineConcrete.hex);

    // Blue cooling water intake pipe along plinth edge
    drawIsoBox(ctx, 32, 92, 8, 4, 5, makeShadingColors("#2E6EA3"));

    // Hyperbolic cooling tower built from stacked tapered concrete tiers
    drawIsoTaperedChimney(ctx, 78, 78, 22, 15, 22, tower);
    drawIsoTaperedChimney(ctx, 78, 56, 15, 13, 14, tower);
    drawIsoTaperedChimney(ctx, 78, 42, 13, 16, 14, tower);

    // Diagonal concrete support struts around tower base
    for (let i = -2; i <= 2; i++) {
      ctx.fillStyle = SC2K_PALETTE.outline;
      ctx.fillRect(77 + i * 7, 74, 2, 6);
    }

    // 4-frame rising white steam plume from cooling tower rim
    const puffY = 18 - frame * 3;
    const puffX = 72 + (frame % 2) * 3;
    ctx.fillStyle = "rgba(236, 242, 248, 0.85)";
    ctx.fillRect(puffX, puffY, 12, 6);
    ctx.fillRect(puffX + 5, puffY - 5, 10, 5);
    ctx.fillRect(70 + frame * 2, 23 - frame * 2, 8, 4);
  } else {
    // Inland: dry air-cooled finned radiator bank + 3 rotating cooling fans
    const radiator = makeShadingColors(VARIANT_PALETTE.radiatorFin.hex);
    const copper = makeShadingColors(VARIANT_PALETTE.arcCopper.hex);

    // Main dry radiator manifold housing
    drawIsoBox(ctx, 80, 82, 24, 12, 24, radiator);

    // Vertical fin louvers on SW & SE faces
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = SC2K_PALETTE.outline;
      ctx.fillRect(60 + i * 5, 68 + i * 2.5, 2, 14);
      ctx.fillStyle = copper.left;
      ctx.fillRect(84 + i * 5, 76 - i * 2.5, 2, 14);
    }

    // 3 rooftop circular cooling fan shrouds with 4-frame spinning blades
    const fanCoords = [
      { x: 72, y: 54 },
      { x: 80, y: 50 },
      { x: 88, y: 54 },
    ];
    for (const fc of fanCoords) {
      drawIsoCylinder(ctx, fc.x, fc.y, 6, 3, 4, darkSteel);
      ctx.fillStyle = SHADING_PALETTE.metalLight.hex;
      if (frame % 2 === 0) {
        ctx.fillRect(fc.x - 4, fc.y - 4, 8, 1);
        ctx.fillRect(fc.x - 1, fc.y - 5, 2, 3);
      } else {
        ctx.fillRect(fc.x - 3, fc.y - 5, 6, 2);
      }
    }

    // Subtle heat vent shimmer above dry radiators
    ctx.fillStyle = "rgba(232, 168, 56, 0.5)";
    ctx.fillRect(74 + frame * 2, 36 - frame * 2, 6, 2);
    ctx.fillRect(82 - frame, 32 - frame * 2, 5, 2);
  }

  if (faulted) {
    drawFaultBadge64(ctx);
  }
}

// ============================================================================
// 64x64 1x1 Precision Engineering Variants
// ============================================================================

/**
 * 5. deep_bore (64x64, 4f): Hydraulic piston + cyan depth ring
 */
export function drawDeepBore(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateFourFrame("drawDeepBore", frame);
  ctx.clearRect(0, 0, 64, 64);

  const steel = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const teal = makeShadingColors(VARIANT_PALETTE.deepBoreTeal.hex);
  const darkSteel = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  const cyan = VARIANT_PALETTE.deepBoreCyan.hex;

  drawIsoFoundation(ctx, CX_1, CY_1, 26, 13, 4, steel);
  drawIsoOutputChute(ctx, CX_1, CY_1, dir, teal, CHEVRON_GOLD, 0);

  // Cyan depth sensor collar ring around borehole
  drawIsoDiamond(ctx, CX_1, 44, 14, 7, cyan, SC2K_PALETTE.outline);
  drawIsoDiamond(ctx, CX_1, 44, 9, 4.5, SC2K_PALETTE.outline);

  // Twin vertical hydraulic guide columns
  drawIsoBox(ctx, 21, 40, 5, 2.5, 22, teal);
  drawIsoBox(ctx, 43, 40, 5, 2.5, 22, teal);

  // Reciprocating 4-frame hydraulic bore piston
  const stroke = frame === 0 ? 0 : frame === 1 ? 3 : frame === 2 ? 5 : 2;
  drawIsoCylinder(ctx, CX_1, 44, 4.5, 2.25, 20 - stroke, darkSteel);
  drawIsoBox(ctx, CX_1, 24 + stroke, 12, 6, 6, teal);

  // Depth telemetry bar pulsing cyan across 4 frames
  ctx.fillStyle = cyan;
  ctx.fillRect(28, 18 + (frame % 2), 8, 2);

  drawIsoChevron(ctx, CX_1, CY_1, dir, CHEVRON_GOLD, 4.5, 0.28, 0.1, SC2K_PALETTE.outline);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

/**
 * 6. recuperative_kiln (64x64, 4f): Cream refractory dome + copper heat pipes + amber hearth
 */
export function drawRecuperativeKiln(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateFourFrame("drawRecuperativeKiln", frame);
  ctx.clearRect(0, 0, 64, 64);

  const stone = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  const cream = makeShadingColors(VARIANT_PALETTE.kilnCream.hex);
  const copper = makeShadingColors(VARIANT_PALETTE.kilnCopper.hex);

  drawIsoFoundation(ctx, CX_1, CY_1, 27, 13.5, 3, stone);
  drawIsoOutputChute(ctx, CX_1, CY_1, dir, copper, CHEVRON_GOLD, 0);

  // Cream cylindrical refractory base + stepped dome
  drawIsoCylinder(ctx, CX_1, 44, 19, 9.5, 13, cream);
  drawIsoCylinder(ctx, CX_1, 31, 14, 7, 7, cream);
  drawIsoCylinder(ctx, CX_1, 24, 8, 4, 4, copper);

  // Copper heat-recovery pipe loop on SE side
  drawIsoBox(ctx, 45, 40, 4, 2, 16, copper);
  drawIsoBox(ctx, 39, 25, 6, 3, 3, copper);

  // 4-frame pulsing amber hearth aperture on SW face
  drawIsoPolygon(
    ctx,
    [
      { x: 18, y: 38 },
      { x: 26, y: 42 },
      { x: 26, y: 49 },
      { x: 18, y: 45 },
    ],
    SC2K_PALETTE.outline
  );
  const hearthColor = frame === 0 ? FLAME_ORANGE : frame === 1 || frame === 2 ? FLAME_YELLOW : "#FFE394";
  const hearthBoost = frame === 1 || frame === 2 ? 1.5 : 0;
  drawIsoPolygon(
    ctx,
    [
      { x: 19.5, y: 40 - hearthBoost },
      { x: 24.5, y: 42.5 - hearthBoost },
      { x: 24.5, y: 47.5 },
      { x: 19.5, y: 45 },
    ],
    hearthColor
  );

  // Subtle vent shimmer
  ctx.fillStyle = "rgba(255, 209, 102, 0.7)";
  ctx.fillRect(30 + (frame % 2), 14 - frame, 4, 2);

  drawIsoChevron(ctx, CX_1, CY_1, dir, CHEVRON_GOLD, 16.5, 0.25, 0.1, SC2K_PALETTE.outline);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

/**
 * 7. cleanroom_fab (64x64, 4f): White cleanroom + cyan glass dome + rooftop HEPA fan
 */
export function drawCleanroomFab(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateFourFrame("drawCleanroomFab", frame);
  ctx.clearRect(0, 0, 64, 64);

  const steel = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const white = makeShadingColors(VARIANT_PALETTE.cleanroomWhite.hex);
  const glass = makeShadingColors(VARIANT_PALETTE.cleanroomGlass.hex);
  const darkSteel = makeShadingColors(SHADING_PALETTE.metalDark.hex);

  drawIsoFoundation(ctx, CX_1, CY_1, 27, 13.5, 3, steel);
  drawIsoOutputChute(ctx, CX_1, CY_1, dir, steel, CHEVRON_GOLD, 0);

  // Crisp white cleanroom module body
  drawIsoBox(ctx, CX_1, 45, 22, 11, 14, white);

  // Cyan sterile glass observation strip on SW & SE walls
  drawIsoPolygon(
    ctx,
    [
      { x: 14, y: 35 },
      { x: 28, y: 42 },
      { x: 28, y: 47 },
      { x: 14, y: 40 },
    ],
    glass.top,
    SC2K_PALETTE.outline
  );
  drawIsoPolygon(
    ctx,
    [
      { x: 36, y: 42 },
      { x: 50, y: 35 },
      { x: 50, y: 40 },
      { x: 36, y: 47 },
    ],
    glass.right,
    SC2K_PALETTE.outline
  );

  // Cyan glass dome skylight on roof
  drawIsoBox(ctx, 27, 30, 12, 6, 5, glass);

  // Rooftop HEPA filtration unit + 4-frame rotating fan
  drawIsoCylinder(ctx, 41, 29, 7, 3.5, 5, darkSteel);
  ctx.fillStyle = SHADING_PALETTE.metalLight.hex;
  if (frame === 0) {
    ctx.fillRect(36, 23, 10, 1);
  } else if (frame === 1) {
    ctx.fillRect(40, 21, 2, 5);
  } else if (frame === 2) {
    ctx.fillRect(37, 22, 8, 2);
  } else {
    ctx.fillRect(39, 21, 4, 4);
  }

  // Sterile status LED
  ctx.fillStyle = faulted ? UI_PALETTE.fault.hex : SHADING_PALETTE.statusGreen.hex;
  ctx.fillRect(29, 39, 2, 2);

  drawIsoChevron(ctx, CX_1, CY_1, dir, CHEVRON_GOLD, 17.5, 0.24, 0.1, SC2K_PALETTE.outline);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

/**
 * 8. solar_array (64x64, 4f, direction-invariant): Tilted dark navy solar panels + aluminum rack + 4f sunlight glint
 */
export function drawSolarArray(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateFourFrame("drawSolarArray", frame);
  void dir;
  ctx.clearRect(0, 0, 64, 64);

  const concrete = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  const aluminum = makeShadingColors(VARIANT_PALETTE.solarFrame.hex);
  const navyTop = shadeHex(VARIANT_PALETTE.solarNavy.hex, 1.15);
  const navyMid = VARIANT_PALETTE.solarNavy.hex;

  // Low-profile concrete & aluminum support base
  drawIsoFoundation(ctx, CX_1, CY_1, 26, 13, 2, concrete);

  // Small inverter junction box on SE corner
  drawIsoBox(ctx, 44, 44, 5, 2.5, 6, aluminum);
  ctx.fillStyle = faulted ? UI_PALETTE.fault.hex : SHADING_PALETTE.statusGreen.hex;
  ctx.fillRect(43, 40, 2, 2);

  // Aluminum mounting stanchions
  drawIsoBox(ctx, 24, 42, 3, 1.5, 8, aluminum);
  drawIsoBox(ctx, 36, 36, 3, 1.5, 8, aluminum);

  // Dual tilted photovoltaic panel rows (back-to-front)
  const drawPanelRow = (cx: number, cy: number): void => {
    const pts = [
      { x: cx - 18, y: cy - 3 },
      { x: cx, y: cy - 12 },
      { x: cx + 18, y: cy - 3 },
      { x: cx, y: cy + 6 },
    ];
    drawIsoPolygon(ctx, pts, aluminum.top, SC2K_PALETTE.outline);

    const inner = [
      { x: cx - 15, y: cy - 3 },
      { x: cx, y: cy - 10.5 },
      { x: cx + 15, y: cy - 3 },
      { x: cx, y: cy + 4.5 },
    ];
    drawIsoPolygon(ctx, inner, navyMid, SC2K_PALETTE.outline);

    // Silver cell grid lines
    ctx.strokeStyle = "#486FA8";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 7.5, cy - 6.75);
    ctx.lineTo(cx + 7.5, cy + 0.75);
    ctx.moveTo(cx - 7.5, cy + 0.75);
    ctx.lineTo(cx + 7.5, cy - 6.75);
    ctx.stroke();
  };

  drawPanelRow(29, 31);
  drawPanelRow(34, 39);

  // 4-frame diagonal sunlight glint sweep across solar cells
  const glintShift = frame * 6;
  ctx.fillStyle = frame % 2 === 0 ? "#9ED8FF" : navyTop;
  ctx.fillRect(21 + glintShift, 26 + Math.floor(glintShift * 0.4), 5, 2);
  ctx.fillRect(25 + glintShift, 34 + Math.floor(glintShift * 0.4), 5, 2);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// Wave 2 64x64 1x1 Support & Refining Variants
// ============================================================================

/**
 * 9. wide_radar (64x64, 4f): Red-white aviation-beacon tall telecom tower + rotating radome + cyan scan ring
 */
export function drawWideRadar(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateFourFrame("drawWideRadar", frame);
  ctx.clearRect(0, 0, 64, 64);

  const steel = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const darkIndigo = makeShadingColors("#36416B");
  const redColors = makeShadingColors(SHADING_PALETTE.alertRed.hex);
  const whiteColors = makeShadingColors("#ECEEF2");
  const radomeColors = makeShadingColors("#DCE4EE");
  const cyanScan = "#47D1F5";

  drawIsoFoundation(ctx, CX_1, CY_1, 25, 12.5, 3, steel);
  drawIsoBox(ctx, CX_1, 45, 16, 8, 7, darkIndigo);

  // Telemetry status LED on bunker face
  ctx.fillStyle = faulted ? UI_PALETTE.fault.hex : cyanScan;
  ctx.fillRect(20, 41, 3, 3);
  ctx.fillStyle = SHADING_PALETTE.statusGreen.hex;
  ctx.fillRect(24, 43, 2, 2);

  // Tall red-and-white striped telecom mast (4 alternating tiers from y=38 up to y=16)
  drawIsoBox(ctx, CX_1, 38, 7, 3.5, 5, redColors);
  drawIsoBox(ctx, CX_1, 33, 6, 3, 5, whiteColors);
  drawIsoBox(ctx, CX_1, 28, 5, 2.5, 5, redColors);
  drawIsoBox(ctx, CX_1, 23, 4, 2, 5, whiteColors);

  // Telemetry dish collar & rotating 4-frame radome assembly
  drawIsoCylinder(ctx, CX_1, 18, 6, 3, 5, radomeColors);

  // Rotating directional radar vane/feed across 4 frames (combining dir + frame)
  const dirBaseAngle = dir === "N" ? -Math.PI / 4 : dir === "E" ? Math.PI / 4 : dir === "S" ? (3 * Math.PI) / 4 : (-3 * Math.PI) / 4;
  const angle = dirBaseAngle + frame * (Math.PI / 2);
  const rx = Math.round(Math.cos(angle) * 7);
  const ry = Math.round(Math.sin(angle) * 3.5);

  ctx.save();
  ctx.strokeStyle = SC2K_PALETTE.outline;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(CX_1, 13);
  ctx.lineTo(CX_1 + rx, 13 + ry);
  ctx.stroke();

  ctx.strokeStyle = SHADING_PALETTE.alertAmber.hex;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(CX_1, 13);
  ctx.lineTo(CX_1 + rx, 13 + ry);
  ctx.stroke();
  ctx.restore();

  // Pulsing cyan scan ring expanding across 4 frames
  const scanRx = 8 + frame * 2.5;
  const scanRy = scanRx * 0.5;
  drawIsoDiamond(ctx, CX_1, 14, scanRx, scanRy, "rgba(71, 209, 245, 0.14)", cyanScan);

  // Top aviation-beacon spire tip
  ctx.fillStyle = SC2K_PALETTE.outline;
  ctx.fillRect(CX_1 - 1, 7, 2, 5);
  ctx.fillStyle = frame % 2 === 0 ? UI_PALETTE.fault.hex : "#FFFFFF";
  ctx.fillRect(CX_1 - 1, 5, 3, 2);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

/**
 * 10. refining_separator (64x64, 4f): Bronze x white-silver twin centrifuge tanks + rotating inspection window + teal indicator
 */
export function drawRefiningSeparator(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateFourFrame("drawRefiningSeparator", frame);
  ctx.clearRect(0, 0, 64, 64);

  const steel = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const bronze = makeShadingColors("#B87333");
  const silver = makeShadingColors("#DCE3EC");
  const darkSteel = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  const teal = SHADING_PALETTE.statusGreen.hex;

  drawIsoFoundation(ctx, CX_1, CY_1, 27, 13.5, 3, steel);
  drawIsoOutputChute(ctx, CX_1, CY_1, dir, bronze, CHEVRON_GOLD, 0);

  // Separator base deck
  drawIsoBox(ctx, CX_1, 45, 22, 11, 8, darkSteel);

  // Twin centrifuge tanks: left bronze (copper extraction), right white-silver (iron extraction)
  drawIsoCylinder(ctx, 23, 37, 7, 3.5, 15, bronze);
  drawIsoCylinder(ctx, 41, 37, 7, 3.5, 15, silver);

  // Overhead cross-manifold bridge linking twin centrifuges
  drawIsoBox(ctx, CX_1, 21, 12, 6, 3, steel);

  // 4-frame rotating inspection windows & spinning centrifuge rotors
  const windowOffsets = [-3, -1, 1, 3];
  const wx = windowOffsets[frame]!;
  // Left tank inspection slit + spinning vane
  ctx.fillStyle = SC2K_PALETTE.outline;
  ctx.fillRect(19, 27, 8, 5);
  ctx.fillStyle = "#E8B838";
  ctx.fillRect(22 + wx, 28, 2, 3);
  // Right tank inspection slit + spinning vane
  ctx.fillStyle = SC2K_PALETTE.outline;
  ctx.fillRect(37, 27, 8, 5);
  ctx.fillStyle = "#7FD4FF";
  ctx.fillRect(40 - wx, 28, 2, 3);

  // Rotating cap markers on tank tops
  const capAngle = frame * (Math.PI / 2);
  const cxOff = Math.round(Math.cos(capAngle) * 3);
  ctx.fillStyle = SC2K_PALETTE.outline;
  ctx.fillRect(22 + cxOff, 21, 2, 2);
  ctx.fillRect(40 - cxOff, 21, 2, 2);

  // Teal purity / separation status indicator strip on front chassis
  ctx.fillStyle = faulted ? UI_PALETTE.fault.hex : teal;
  ctx.fillRect(28, 41, 4, 3);
  ctx.fillStyle = frame % 2 === 0 ? CHEVRON_GOLD : "#D4DAE0";
  ctx.fillRect(33, 41, 3, 3);

  drawIsoChevron(ctx, CX_1, CY_1, dir, CHEVRON_GOLD, 11.5, 0.22, 0.11, SC2K_PALETTE.outline);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}
