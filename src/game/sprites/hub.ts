// Central Delivery Hub (128×128 2×2 isometric SC2K arcology)
// Bottom diamond 128×64 centered at (64, 96) with origin (0.5, 0.75)

import type { Direction } from "../../sim/types";
import { BUILDING_PALETTE, SC2K_PALETTE, SHADING_PALETTE, UI_PALETTE } from "../palette";
import {
  drawIsoBox,
  drawIsoCylinder,
  drawIsoDiamond,
  drawIsoDropShadow,
  shadeHex,
} from "./isoPrimitives";
import {
  drawFaultBadge64,
  drawIsoChevron,
  drawIsoPolygon,
  localToIso,
  makeShadingColors,
} from "./buildingHelpers";

const CX = 64;
const CY = 96;

const CORE_BLUE = "#2B82D9";
const CORE_GLOW = "#7FD4FF";
const CORE_TIER_GOLD = "#FFD166";
const GLASS_SW = "#78A9C8";
const GLASS_SE = "#476C82";
const GLASS_LIT_SW = "#A8E0FF";
const GLASS_LIT_SE = "#649BBF";
const CHEVRON_GOLD = "#E8B838";
const GOLD_TRIM = "#D4A338";

function drawArcologySpire(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  height: number,
  frame: number,
  withCrossbar = false,
  goldCap = false
): void {
  const steelColors = makeShadingColors(
    goldCap ? GOLD_TRIM : SHADING_PALETTE.metalLight.hex
  );
  drawIsoBox(ctx, x, y, 3, 1.5, 4, steelColors);

  ctx.save();
  ctx.strokeStyle = SC2K_PALETTE.outline;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x, y - 4);
  ctx.lineTo(x, y - height);
  ctx.stroke();

  ctx.strokeStyle = SHADING_PALETTE.metalLight.hex;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y - 4);
  ctx.lineTo(x, y - height);
  ctx.stroke();

  if (withCrossbar) {
    const barY = y - Math.round(height * 0.65);
    ctx.strokeStyle = SC2K_PALETTE.outline;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 4, barY);
    ctx.lineTo(x + 4, barY);
    ctx.stroke();
    ctx.strokeStyle = goldCap ? CORE_TIER_GOLD : SHADING_PALETTE.metalLight.hex;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 3, barY);
    ctx.lineTo(x + 3, barY);
    ctx.stroke();
  }

  // Aircraft warning beacon at spire tip
  ctx.fillStyle = frame === 0 ? UI_PALETTE.fault.hex : SHADING_PALETTE.alertAmber.hex;
  ctx.fillRect(x - 1, y - height - 2, 2, 2);
  ctx.restore();
}

function drawIntakeBays(ctx: CanvasRenderingContext2D): void {
  const bayColors = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  const dirs: Direction[] = ["N", "E", "S", "W"];

  for (const d of dirs) {
    // 2x2 footprint uses tileW = 128, tileH = 64
    const p0 = localToIso(CX, CY, d, 0.34, -0.1, 0, 128, 64);
    const p1 = localToIso(CX, CY, d, 0.49, -0.1, 0, 128, 64);
    const p2 = localToIso(CX, CY, d, 0.49, 0.1, 0, 128, 64);
    const p3 = localToIso(CX, CY, d, 0.34, 0.1, 0, 128, 64);
    drawIsoPolygon(ctx, [p0, p1, p2, p3], bayColors.top, SC2K_PALETTE.outline);

    // Dark recessed conveyor receiver mouth
    const m0 = localToIso(CX, CY, d, 0.34, -0.07, 1, 128, 64);
    const m1 = localToIso(CX, CY, d, 0.46, -0.07, 1, 128, 64);
    const m2 = localToIso(CX, CY, d, 0.46, 0.07, 1, 128, 64);
    const m3 = localToIso(CX, CY, d, 0.34, 0.07, 1, 128, 64);
    drawIsoPolygon(ctx, [m0, m1, m2, m3], "#1E222A");

    // Inward pointing gold chevron (opposite direction into hub)
    const inwardDir: Direction =
      d === "N" ? "S" : d === "S" ? "N" : d === "E" ? "W" : "E";
    const chevPos = localToIso(CX, CY, d, 0.42, 0, 2, 128, 64);
    drawIsoChevron(ctx, chevPos.x, chevPos.y, inwardDir, CHEVRON_GOLD, 0, 0, 0.12);
  }
}

export function drawHub(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean,
  stage: number = 0
): void {
  if (frame !== 0 && frame !== 1) {
    throw new Error(`drawHub: invalid frame ${frame}`);
  }
  if (stage !== 0 && stage !== 1 && stage !== 2 && stage !== 3 && stage !== 4) {
    throw new Error(`drawHub: invalid stage ${stage}`);
  }
  void dir;
  ctx.clearRect(0, 0, 128, 128);

  const concreteColors = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const darkSteel = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  const crimsonColors = makeShadingColors(BUILDING_PALETTE.hub.hex);
  const trimCrimson = makeShadingColors(shadeHex(BUILDING_PALETTE.hub.hex, 0.88));
  const goldColors = makeShadingColors(GOLD_TRIM);

  // 1. Grounded SE drop shadow & 2x2 concrete terrace plinth (halfW = 58, halfH = 29, height = 7)
  drawIsoDropShadow(ctx, CX, CY, 58, 29, 5, 2.5);
  drawIsoBox(ctx, CX, CY, 58, 29, 7, concreteColors);

  // Stage 2+: Gold terrace trim band along plinth perimeter
  if (stage >= 2) {
    drawIsoPolygon(
      ctx,
      [
        { x: 8, y: 90 },
        { x: 64, y: 118 },
        { x: 64, y: 120 },
        { x: 8, y: 92 },
      ],
      GOLD_TRIM,
      SC2K_PALETTE.outline
    );
    drawIsoPolygon(
      ctx,
      [
        { x: 64, y: 118 },
        { x: 120, y: 90 },
        { x: 120, y: 92 },
        { x: 64, y: 120 },
      ],
      shadeHex(GOLD_TRIM, 0.78),
      SC2K_PALETTE.outline
    );
  }

  // 4 conveyor input receiver bays around plinth perimeter
  drawIntakeBays(ctx);

  // 2. Tier 1: SC2K Crimson Brick Arcology Podium (cy = 89, halfW = 46, halfH = 23, height = 22)
  drawIsoBox(ctx, CX, 89, 46, 23, 22, crimsonColors);

  // Stage 2+: Gold cornice band crowning Tier 1 podium
  if (stage >= 2) {
    drawIsoPolygon(
      ctx,
      [
        { x: 18, y: 67 },
        { x: 64, y: 90 },
        { x: 110, y: 67 },
        { x: 110, y: 69 },
        { x: 64, y: 92 },
        { x: 18, y: 69 },
      ],
      GOLD_TRIM
    );
  }

  // Horizontal steel belt band & isometric window strips on SW and SE walls
  const swGlass = stage >= 1 ? GLASS_LIT_SW : GLASS_SW;
  const seGlass = stage >= 1 ? GLASS_LIT_SE : GLASS_SE;
  for (let i = 0; i < 4; i++) {
    const t = 0.14 + i * 0.22;
    // SW wall windows (2 tiers)
    const swX = 18 + t * 46;
    const swY = 71 + t * 23;
    drawIsoPolygon(
      ctx,
      [
        { x: swX, y: swY },
        { x: swX + 6, y: swY + 3 },
        { x: swX + 6, y: swY + 8 },
        { x: swX, y: swY + 5 },
      ],
      stage >= 3 && (i + frame) % 2 === 0 ? "#FFF4CC" : swGlass,
      SC2K_PALETTE.outline
    );
    drawIsoPolygon(
      ctx,
      [
        { x: swX, y: swY + 9 },
        { x: swX + 6, y: swY + 12 },
        { x: swX + 6, y: swY + 17 },
        { x: swX, y: swY + 14 },
      ],
      swGlass,
      SC2K_PALETTE.outline
    );

    // SE wall windows (2 tiers)
    const seX = 64 + t * 46;
    const seY = 94 - t * 23;
    drawIsoPolygon(
      ctx,
      [
        { x: seX, y: seY },
        { x: seX + 6, y: seY - 3 },
        { x: seX + 6, y: seY + 2 },
        { x: seX, y: seY + 5 },
      ],
      stage >= 3 && (i + frame) % 2 === 1 ? "#A8E0FF" : seGlass,
      SC2K_PALETTE.outline
    );
    drawIsoPolygon(
      ctx,
      [
        { x: seX, y: seY + 9 },
        { x: seX + 6, y: seY + 6 },
        { x: seX + 6, y: seY + 11 },
        { x: seX, y: seY + 14 },
      ],
      seGlass,
      SC2K_PALETTE.outline
    );
  }

  // Stage 3+: Gold corner buttress ribs on podium front
  if (stage >= 3) {
    drawIsoBox(ctx, 64, 96, 4, 2, 22, goldColors);
  }

  // Status LEDs on front corner buttresses
  const ledColor = faulted
    ? UI_PALETTE.fault.hex
    : SHADING_PALETTE.statusGreen.hex;
  ctx.fillStyle = ledColor;
  ctx.fillRect(60, 102, 3, 4);
  ctx.fillRect(65, 102, 3, 4);

  // Back corner spire (behind upper tiers)
  const backSpireHeight = 22 + stage * 3;
  drawArcologySpire(ctx, 64, 46, backSpireHeight, frame, stage >= 1, stage >= 3);

  // 3. Tier 2: Stepped Upper Atrium Conservatory (cy = 67, halfW = 30, halfH = 15, height = 18)
  drawIsoBox(ctx, CX, 67, 30, 15, 18, stage >= 4 ? makeShadingColors(shadeHex(BUILDING_PALETTE.hub.hex, 0.96)) : trimCrimson);

  // Stage 4: Gold upper atrium cornice + crown trim
  if (stage >= 4) {
    drawIsoPolygon(
      ctx,
      [
        { x: 34, y: 49 },
        { x: 64, y: 64 },
        { x: 94, y: 49 },
        { x: 94, y: 51 },
        { x: 64, y: 66 },
        { x: 34, y: 51 },
      ],
      CORE_TIER_GOLD
    );
  }

  // Atrium skylight glass facade panels (brighter & lit at higher stages)
  const atriumSwColor = stage >= 2 ? GLASS_LIT_SW : stage === 1 ? "#8CC5E5" : GLASS_SW;
  const atriumSeColor = stage >= 2 ? GLASS_LIT_SE : stage === 1 ? "#588AA8" : GLASS_SE;
  drawIsoPolygon(
    ctx,
    [
      { x: 39, y: 53 },
      { x: 60, y: 63.5 },
      { x: 60, y: 74.5 },
      { x: 39, y: 64 },
    ],
    atriumSwColor,
    SC2K_PALETTE.outline
  );
  drawIsoPolygon(
    ctx,
    [
      { x: 68, y: 63.5 },
      { x: 89, y: 53 },
      { x: 89, y: 64 },
      { x: 68, y: 74.5 },
    ],
    atriumSeColor,
    SC2K_PALETTE.outline
  );
  if (stage >= 2) {
    // Glowing inner atrium mullions
    ctx.fillStyle = stage >= 3 ? "#FFF4CC" : "#D6F2FF";
    ctx.fillRect(46, 59, 2, 7);
    ctx.fillRect(53, 62, 2, 7);
    ctx.fillRect(74, 62, 2, 7);
    ctx.fillRect(81, 59, 2, 7);
  }

  // Left & Right corner communications spires (progressive height & crossbars)
  const sideSpireHeight = 26 + stage * 3;
  drawArcologySpire(ctx, 24, 67, sideSpireHeight, frame, stage >= 1, stage >= 2);
  drawArcologySpire(ctx, 104, 67, sideSpireHeight, frame, stage >= 1, stage >= 2);

  // Stage 2+: Auxiliary stabilizer pylons flanking central core
  if (stage >= 2) {
    drawIsoCylinder(ctx, 44, 52, 4, 2, 8 + stage, stage >= 4 ? goldColors : darkSteel);
    drawIsoCylinder(ctx, 84, 52, 4, 2, 8 + stage, stage >= 4 ? goldColors : darkSteel);
    ctx.fillStyle = frame === 0 ? CORE_GLOW : CORE_TIER_GOLD;
    ctx.fillRect(43, 42 - stage, 2, 2);
    ctx.fillRect(83, 42 - stage, 2, 2);
  }

  // 4. Tier 3: Central Energy Core Tower & Multi-Tier Glowing Dome
  drawIsoBox(ctx, CX, 49, 18, 9, 5, stage >= 2 ? goldColors : darkSteel);
  const coreColors = makeShadingColors(CORE_BLUE);
  const coreHeight = stage >= 3 ? 13 : 10;
  drawIsoCylinder(ctx, CX, 44, 11, 5.5, coreHeight, coreColors);

  // Stage 3+: Second stacked high-energy core ring & telemetry dish
  if (stage >= 3) {
    drawIsoCylinder(ctx, CX, 31, 8, 4, 5, makeShadingColors(CORE_GLOW));
    drawIsoDiamond(ctx, CX, 36, 12, 6, "rgba(0,0,0,0)", CORE_TIER_GOLD);
  }

  // Stage 4: Triple-tier plasma halo ring & gold orbital crown
  if (stage >= 4) {
    drawIsoCylinder(ctx, CX, 26, 6, 3, 4, goldColors);
    drawIsoDiamond(ctx, CX, 24, 14, 7, "rgba(127, 212, 255, 0.28)", CORE_TIER_GOLD);
  }

  // Glowing pulsing energy dome cap (frame 0 vs frame 1)
  const domeBaseY = stage >= 4 ? 22 : stage >= 3 ? 26 : 34;
  const glowRadiusX = (frame === 0 ? 9 : 11) + (stage >= 3 ? 1 : 0);
  const glowRadiusY = (frame === 0 ? 4.5 : 5.5) + (stage >= 3 ? 0.5 : 0);
  drawIsoDiamond(ctx, CX, domeBaseY, glowRadiusX, glowRadiusY, CORE_GLOW, SC2K_PALETTE.outline);
  drawIsoDiamond(ctx, CX, domeBaseY - 1, 5, 2.5, stage >= 4 && frame === 1 ? CORE_TIER_GOLD : "#FFFFFF");

  // Stage 4: Central crown spire needle
  if (stage >= 4) {
    ctx.strokeStyle = SC2K_PALETTE.outline;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(CX, domeBaseY - 2);
    ctx.lineTo(CX, 8);
    ctx.stroke();
    ctx.strokeStyle = CORE_TIER_GOLD;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(CX, domeBaseY - 2);
    ctx.lineTo(CX, 9);
    ctx.stroke();
    ctx.fillStyle = frame === 0 ? "#FFFFFF" : CORE_GLOW;
    ctx.fillRect(CX - 1, 7, 2, 2);
  }

  // Front southern spire
  drawArcologySpire(ctx, 64, 78, 18 + stage * 2, frame, stage >= 2, stage >= 3);

  // Fault warning badge
  if (faulted) {
    drawFaultBadge64(ctx);
  }
}
