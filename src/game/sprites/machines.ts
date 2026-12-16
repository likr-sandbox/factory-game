// Isometric 64x64 SC2K-style production & utility machines:
// miner, smelter, assembler, recycler, sensor, coal_generator.
// All use 315° NW 3-face shading, #1E222A outlines, and native 64x64 bottom diamond at (32, 48).

import type { Direction } from "../../sim/types";
import { BUILDING_PALETTE, SC2K_PALETTE, SHADING_PALETTE, UI_PALETTE } from "../palette";
import {
  drawIsoBox,
  drawIsoCylinder,
  drawIsoDiamond,
  drawIsoSawtoothRoof,
  drawIsoTaperedChimney,
  shadeHex,
} from "./isoPrimitives";
import {
  drawFaultBadge,
  drawIsoChevron,
  drawIsoFoundation,
  drawIsoOutputChute,
  drawIsoPolygon,
  localToIso,
  makeShadingColors,
} from "./buildingHelpers";

const CX = 32;
const CY = 48;

const CHEVRON_GOLD = "#E8B838";
const FLAME_ORANGE = "#E86F1A";
const FLAME_YELLOW = "#FFD166";
const GLASS_BLUE = "#78A9C8";

function validateTwoFrame(name: string, frame: number): void {
  if (frame !== 0 && frame !== 1) {
    throw new Error(`${name}: invalid frame ${frame}`);
  }
}

// ============================================================================
// 1. Miner — Steel Drill Derrick
// ============================================================================

export function drawMiner(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateTwoFrame("drawMiner", frame);
  ctx.clearRect(0, 0, 64, 64);

  const steelColors = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const rigColors = makeShadingColors(BUILDING_PALETTE.miner.hex);
  const darkSteel = makeShadingColors(SHADING_PALETTE.metalDark.hex);

  // Foundation slab & output chute
  drawIsoFoundation(ctx, CX, CY, 26, 13, 4, steelColors);
  drawIsoOutputChute(ctx, CX, CY, dir, rigColors, CHEVRON_GOLD, 0);

  // Dark bore pit on platform top (z = 4 -> cy = 44)
  drawIsoDiamond(ctx, CX, 44, 10, 5, SC2K_PALETTE.outline);

  // 4-leg derrick corners on platform (base) and crown (top)
  const bN = { x: CX, y: 36 };
  const bE = { x: CX + 16, y: 44 };
  const bS = { x: CX, y: 52 };
  const bW = { x: CX - 16, y: 44 };

  const crownY = 17;
  const tN = { x: CX, y: crownY - 3.5 };
  const tE = { x: CX + 7, y: crownY };
  const tS = { x: CX, y: crownY + 3.5 };
  const tW = { x: CX - 7, y: crownY };

  const drawStrut = (
    a: { x: number; y: number },
    b: { x: number; y: number },
    color: string,
    width = 2
  ): void => {
    ctx.save();
    ctx.strokeStyle = SC2K_PALETTE.outline;
    ctx.lineWidth = width + 1.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  };

  // Back derrick leg (N)
  drawStrut(bN, tN, rigColors.right, 2);

  // Central rotary drill shaft & helical auger (animated frame 0/1)
  const drillJitter = frame === 0 ? 0 : 1;
  drawIsoCylinder(ctx, CX, 44 + drillJitter, 4, 2, 26, darkSteel);
  ctx.fillStyle = SHADING_PALETTE.metalLight.hex;
  for (let y = 22; y < 42; y += 6) {
    const shift = frame === 0 ? 0 : 2;
    ctx.fillRect(CX - 3, y + shift, 6, 2);
  }

  // Side & front derrick legs
  drawStrut(bW, tW, rigColors.left, 2);
  drawStrut(bE, tE, rigColors.right, 2);
  drawStrut(bS, tS, rigColors.left, 2);

  // Cross-braces on front two bays
  const midW = { x: (bW.x + tW.x) * 0.5, y: (bW.y + tW.y) * 0.5 };
  const midS = { x: (bS.x + tS.x) * 0.5, y: (bS.y + tS.y) * 0.5 };
  const midE = { x: (bE.x + tE.x) * 0.5, y: (bE.y + tE.y) * 0.5 };
  drawStrut(midW, midS, rigColors.top, 1.5);
  drawStrut(midS, midE, rigColors.right, 1.5);

  // Top crown motor housing
  drawIsoBox(ctx, CX, crownY + 2, 8, 4, 5, rigColors);

  // Direction indicator on platform
  drawIsoChevron(ctx, CX, CY, dir, CHEVRON_GOLD, 4.5, 0.25, 0.11, SC2K_PALETTE.outline);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// 2. Smelter — Brick Blast Furnace + Flame + Tapered Chimney
// ============================================================================

export function drawSmelter(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateTwoFrame("drawSmelter", frame);
  ctx.clearRect(0, 0, 64, 64);

  const stoneColors = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  const brickColors = makeShadingColors(BUILDING_PALETTE.smelter.hex);
  const stackColors = makeShadingColors(shadeHex(BUILDING_PALETTE.smelter.hex, 0.85));

  // Stone foundation & output chute
  drawIsoFoundation(ctx, CX, CY, 27, 13.5, 3, stoneColors);
  drawIsoOutputChute(ctx, CX, CY, dir, stoneColors, CHEVRON_GOLD, 0);

  // Main brick furnace body (cy = 45, height = 18 -> roof cy = 27)
  drawIsoBox(ctx, CX, 45, 21, 10.5, 18, brickColors);

  // Iron tension bands around brick furnace
  const bandColor = SHADING_PALETTE.metalDark.hex;
  drawIsoPolygon(
    ctx,
    [
      { x: 11, y: 34 },
      { x: 32, y: 44.5 },
      { x: 53, y: 34 },
      { x: 53, y: 36 },
      { x: 32, y: 46.5 },
      { x: 11, y: 36 },
    ],
    bandColor
  );

  // Subtle brick mortar lines on SW sunlit wall
  ctx.fillStyle = brickColors.right;
  for (let row = 0; row < 3; row++) {
    const yOff = 30 + row * 4;
    ctx.fillRect(14 + row * 2, yOff, 3, 1);
    ctx.fillRect(22 + row * 2, yOff + 4, 3, 1);
  }

  // Molten hearth opening on sunlit SW face
  drawIsoPolygon(
    ctx,
    [
      { x: 16, y: 38 },
      { x: 26, y: 43 },
      { x: 26, y: 51 },
      { x: 16, y: 46 },
    ],
    SC2K_PALETTE.outline
  );
  const flamePeak = frame === 0 ? 0 : 2;
  drawIsoPolygon(
    ctx,
    [
      { x: 18, y: 42 - flamePeak },
      { x: 24, y: 45 - flamePeak },
      { x: 24, y: 50 },
      { x: 18, y: 47 },
    ],
    FLAME_ORANGE
  );
  drawIsoPolygon(
    ctx,
    [
      { x: 19.5, y: 44 - flamePeak },
      { x: 22.5, y: 45.5 - flamePeak },
      { x: 22.5, y: 49 },
      { x: 19.5, y: 47.5 },
    ],
    FLAME_YELLOW
  );

  // Tapered brick smokestack rising from roof back-right
  drawIsoTaperedChimney(ctx, 39, 24, 5.5, 3.8, 17, stackColors);

  // Subtle chimney smoke wisp (animated frame 0/1)
  ctx.fillStyle = "rgba(180, 188, 200, 0.55)";
  const puffX = frame === 0 ? 38 : 40;
  const puffY = frame === 0 ? 4 : 2;
  ctx.fillRect(puffX, puffY, 4, 3);
  ctx.fillRect(puffX + 3, puffY - 2, 3, 2);

  // Roof directional chevron
  drawIsoChevron(ctx, CX, CY, dir, CHEVRON_GOLD, 21.5, 0, 0.13, SC2K_PALETTE.outline);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// 3. Assembler — Sawtooth-Roof SC2K Factory
// ============================================================================

export function drawAssembler(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateTwoFrame("drawAssembler", frame);
  ctx.clearRect(0, 0, 64, 64);

  const concreteColors = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const wallColors = makeShadingColors(BUILDING_PALETTE.assembler.hex);
  const roofColors = makeShadingColors(SHADING_PALETTE.metalLight.hex);

  // Foundation & output chute
  drawIsoFoundation(ctx, CX, CY, 27, 13.5, 3, concreteColors);
  drawIsoOutputChute(ctx, CX, CY, dir, wallColors, CHEVRON_GOLD, 0);

  // Main factory hall
  drawIsoBox(ctx, CX, 45, 23, 11.5, 13, wallColors);

  // Clerestory industrial windows on SW & SE walls
  for (let i = 0; i < 3; i++) {
    const t = 0.22 + i * 0.28;
    // SW wall windows
    const wx = 9 + t * 23;
    const wy = 34 + t * 11.5;
    drawIsoPolygon(
      ctx,
      [
        { x: wx, y: wy },
        { x: wx + 4, y: wy + 2 },
        { x: wx + 4, y: wy + 6 },
        { x: wx, y: wy + 4 },
      ],
      frame === 0 ? GLASS_BLUE : "#9BD0EC",
      SC2K_PALETTE.outline
    );
    // SE wall windows
    const ex = 32 + t * 23;
    const ey = 45.5 - t * 11.5;
    drawIsoPolygon(
      ctx,
      [
        { x: ex, y: ey },
        { x: ex + 4, y: ey - 2 },
        { x: ex + 4, y: ey + 2 },
        { x: ex, y: ey + 4 },
      ],
      "#476C82",
      SC2K_PALETTE.outline
    );
  }

  // Signature 3-bay sawtooth factory roof
  drawIsoSawtoothRoof(ctx, CX, 32, 23, 11.5, 3, 7, roofColors);

  // Animated robotic assembly arm / vent beacon on side roof bay
  const armX = frame === 0 ? 22 : 25;
  ctx.fillStyle = SHADING_PALETTE.alertAmber.hex;
  ctx.fillRect(armX, 22, 3, 4);
  ctx.fillStyle =
    frame === 0
      ? SHADING_PALETTE.statusGreen.hex
      : SHADING_PALETTE.alertAmber.hex;
  ctx.fillRect(42, 24, 3, 3);

  // Clear directional chevron near output
  drawIsoChevron(ctx, CX, CY, dir, CHEVRON_GOLD, 16.5, 0.22, 0.11, SC2K_PALETTE.outline);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// 4. Recycler — Rotating Crusher Drum + Cyclone Separator
// ============================================================================

export function drawRecycler(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateTwoFrame("drawRecycler", frame);
  ctx.clearRect(0, 0, 64, 64);

  const steelColors = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const mossColors = makeShadingColors(BUILDING_PALETTE.recycler.hex);
  const drumColors = makeShadingColors(SHADING_PALETTE.metalDark.hex);

  // Foundation & output chute
  drawIsoFoundation(ctx, CX, CY, 27, 13.5, 3, steelColors);
  drawIsoOutputChute(ctx, CX, CY, dir, mossColors, CHEVRON_GOLD, 0);

  // Crusher base chassis
  drawIsoBox(ctx, CX, 45, 22, 11, 10, mossColors);

  // Hazard warning trim along SW front skirt
  for (let i = 0; i < 4; i++) {
    const hx = 13 + i * 4.5;
    const hy = 41 + i * 2.25;
    ctx.fillStyle =
      i % 2 === 0 ? SHADING_PALETTE.alertAmber.hex : SC2K_PALETTE.outline;
    ctx.fillRect(hx, hy, 3, 3);
  }

  // Left: Rotating crusher drum cylinder
  drawIsoCylinder(ctx, 24, 34, 9, 4.5, 8, drumColors);

  // Animated crusher teeth around drum top rim
  const toothCount = 4;
  for (let i = 0; i < toothCount; i++) {
    const angle = (i * Math.PI) / 2 + (frame === 0 ? 0.2 : 0.9);
    const tx = 24 + Math.cos(angle) * 6;
    const ty = 26 + Math.sin(angle) * 3;
    ctx.fillStyle = SHADING_PALETTE.metalLight.hex;
    ctx.fillRect(tx - 1.5, ty - 1, 3, 2);
  }

  // Right: Tall cyclone dust/slag separator cone
  drawIsoTaperedChimney(ctx, 43, 36, 6.5, 4, 18, steelColors);
  drawIsoBox(ctx, 43, 18, 5, 2.5, 3, mossColors);

  // Direction indicator
  drawIsoChevron(ctx, CX, CY, dir, CHEVRON_GOLD, 13.5, 0.2, 0.11, SC2K_PALETTE.outline);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// 5. Sensor — Radar Lattice Tower
// ============================================================================

export function drawSensor(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateTwoFrame("drawSensor", frame);
  ctx.clearRect(0, 0, 64, 64);

  const steelColors = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const indigoColors = makeShadingColors(BUILDING_PALETTE.sensor.hex);
  const dishColors = makeShadingColors(SHADING_PALETTE.metalLight.hex);

  // Foundation & compact observation bunker
  drawIsoFoundation(ctx, CX, CY, 25, 12.5, 3, steelColors);
  drawIsoBox(ctx, CX, 45, 17, 8.5, 8, indigoColors);

  // Status LED on bunker face
  ctx.fillStyle = faulted
    ? UI_PALETTE.fault.hex
    : SHADING_PALETTE.statusGreen.hex;
  ctx.fillRect(21, 41, 3, 3);

  // Open 4-leg radar lattice mast (from bunker roof cy=37 up to summit cy=15)
  const drawMastStrut = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string
  ): void => {
    ctx.save();
    ctx.strokeStyle = SC2K_PALETTE.outline;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  };

  const bN = { x: CX, y: 32 };
  const bW = { x: CX - 10, y: 37 };
  const bE = { x: CX + 10, y: 37 };
  const bS = { x: CX, y: 42 };
  const topPt = { x: CX, y: 16 };

  drawMastStrut(bN.x, bN.y, topPt.x, topPt.y, steelColors.right);
  drawMastStrut(bW.x, bW.y, topPt.x, topPt.y, steelColors.left);
  drawMastStrut(bE.x, bE.y, topPt.x, topPt.y, steelColors.right);
  drawMastStrut(bS.x, bS.y, topPt.x, topPt.y, steelColors.left);

  // Horizontal lattice collar
  drawMastStrut(CX - 5, 27, CX, 29.5, steelColors.top);
  drawMastStrut(CX, 29.5, CX + 5, 27, steelColors.right);

  // Radar rotary turret & parabolic dish at summit
  drawIsoCylinder(ctx, CX, 17, 4, 2, 4, indigoColors);

  const sweepShift = frame === 0 ? -2 : 2;
  const dirVec = localToIso(0, 0, dir, 1, 0, 0);
  const normLen = Math.hypot(dirVec.x, dirVec.y) || 1;
  const dx = (dirVec.x / normLen) * 6 + sweepShift * 0.5;
  const dy = (dirVec.y / normLen) * 6;

  // Parabolic radar dish
  ctx.save();
  ctx.fillStyle = dishColors.top;
  ctx.strokeStyle = SC2K_PALETTE.outline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(CX + dx * 0.35, 11 + dy * 0.35, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Feed horn & active scan beam pulse
  ctx.fillStyle =
    frame === 0
      ? SHADING_PALETTE.statusGreen.hex
      : SHADING_PALETTE.highlight.hex;
  ctx.fillRect(CX + dx * 0.85 - 1.5, 11 + dy * 0.85 - 1.5, 3, 3);
  ctx.restore();

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// 6. Coal Generator — Twin-Chimney SC2K Power Plant + Glowing Firebox
// ============================================================================

export function drawCoalGenerator(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  validateTwoFrame("drawCoalGenerator", frame);
  void dir;
  ctx.clearRect(0, 0, 64, 64);

  const concreteColors = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  const plantColors = makeShadingColors(BUILDING_PALETTE.coal_generator.hex);
  const stackColors = makeShadingColors("#704C44");

  // Grounded concrete pad
  drawIsoFoundation(ctx, CX, CY, 27, 13.5, 3, concreteColors);

  // Main charcoal-steel turbine/boiler hall
  drawIsoBox(ctx, CX, 45, 23, 11.5, 15, plantColors);

  // Structural steel ribs on SE wall
  for (let i = 1; i <= 2; i++) {
    const rx = 32 + i * 7.5;
    const ry = 42 - i * 3.75;
    ctx.fillStyle = SC2K_PALETTE.outline;
    ctx.fillRect(rx, ry, 2, 12);
  }

  // Glowing firebox grate on sunlit SW wall
  drawIsoPolygon(
    ctx,
    [
      { x: 13, y: 36 },
      { x: 27, y: 43 },
      { x: 27, y: 52 },
      { x: 13, y: 45 },
    ],
    SC2K_PALETTE.outline
  );
  const glowShift = frame === 0 ? 0 : 1.5;
  drawIsoPolygon(
    ctx,
    [
      { x: 15, y: 39 - glowShift },
      { x: 25, y: 44 - glowShift },
      { x: 25, y: 50 },
      { x: 15, y: 45 },
    ],
    frame === 0 ? FLAME_ORANGE : FLAME_YELLOW
  );
  // Firebox grate bars
  ctx.fillStyle = SC2K_PALETTE.outline;
  ctx.fillRect(18, 41, 1.5, 7);
  ctx.fillRect(22, 43, 1.5, 7);

  // Twin SC2K tapered smokestacks
  drawIsoTaperedChimney(ctx, 25, 25, 5, 3.5, 16, stackColors);
  drawIsoTaperedChimney(ctx, 39, 25, 5, 3.5, 16, stackColors);

  // Twin steam/smoke wisps (animated frame 0/1)
  ctx.fillStyle = "rgba(210, 218, 228, 0.65)";
  const sy = frame === 0 ? 5 : 3;
  const sxOff = frame === 0 ? 0 : 2;
  ctx.fillRect(23 + sxOff, sy, 4, 3);
  ctx.fillRect(37 + sxOff, sy, 4, 3);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}
