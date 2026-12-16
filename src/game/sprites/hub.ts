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
const GLASS_SW = "#78A9C8";
const GLASS_SE = "#476C82";
const CHEVRON_GOLD = "#E8B838";

function drawArcologySpire(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  height: number,
  frame: number
): void {
  const steelColors = makeShadingColors(SHADING_PALETTE.metalLight.hex);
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
  faulted: boolean
): void {
  if (frame !== 0 && frame !== 1) {
    throw new Error(`drawHub: invalid frame ${frame}`);
  }
  void dir;
  ctx.clearRect(0, 0, 128, 128);

  const concreteColors = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const darkSteel = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  const crimsonColors = makeShadingColors(BUILDING_PALETTE.hub.hex);
  const trimCrimson = makeShadingColors(shadeHex(BUILDING_PALETTE.hub.hex, 0.88));

  // 1. Grounded SE drop shadow & 2x2 concrete terrace plinth (halfW = 58, halfH = 29, height = 7)
  drawIsoDropShadow(ctx, CX, CY, 58, 29, 5, 2.5);
  drawIsoBox(ctx, CX, CY, 58, 29, 7, concreteColors);

  // 4 conveyor input receiver bays around plinth perimeter
  drawIntakeBays(ctx);

  // 2. Tier 1: SC2K Crimson Brick Arcology Podium (cy = 89, halfW = 46, halfH = 23, height = 22)
  drawIsoBox(ctx, CX, 89, 46, 23, 22, crimsonColors);

  // Horizontal steel belt band & isometric window strips on SW and SE walls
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
      GLASS_SW,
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
      GLASS_SW,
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
      GLASS_SE,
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
      GLASS_SE,
      SC2K_PALETTE.outline
    );
  }

  // Status LEDs on front corner buttresses
  const ledColor = faulted
    ? UI_PALETTE.fault.hex
    : SHADING_PALETTE.statusGreen.hex;
  ctx.fillStyle = ledColor;
  ctx.fillRect(60, 102, 3, 4);
  ctx.fillRect(65, 102, 3, 4);

  // Back corner spire (behind upper tiers)
  drawArcologySpire(ctx, 64, 46, 22, frame);

  // 3. Tier 2: Stepped Upper Atrium Conservatory (cy = 67, halfW = 30, halfH = 15, height = 18)
  drawIsoBox(ctx, CX, 67, 30, 15, 18, trimCrimson);

  // Atrium skylight glass facade panels
  drawIsoPolygon(
    ctx,
    [
      { x: 39, y: 53 },
      { x: 60, y: 63.5 },
      { x: 60, y: 74.5 },
      { x: 39, y: 64 },
    ],
    GLASS_SW,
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
    GLASS_SE,
    SC2K_PALETTE.outline
  );

  // Left & Right corner communications spires
  drawArcologySpire(ctx, 24, 67, 26, frame);
  drawArcologySpire(ctx, 104, 67, 26, frame);

  // 4. Tier 3: Central Energy Core Tower & Glowing Dome
  drawIsoBox(ctx, CX, 49, 18, 9, 5, darkSteel);
  const coreColors = makeShadingColors(CORE_BLUE);
  drawIsoCylinder(ctx, CX, 44, 11, 5.5, 10, coreColors);

  // Glowing pulsing energy dome cap (frame 0 vs frame 1)
  const glowRadiusX = frame === 0 ? 9 : 11;
  const glowRadiusY = frame === 0 ? 4.5 : 5.5;
  drawIsoDiamond(ctx, CX, 34, glowRadiusX, glowRadiusY, CORE_GLOW, SC2K_PALETTE.outline);
  drawIsoDiamond(ctx, CX, 33, 5, 2.5, "#FFFFFF");

  // Front southern spire
  drawArcologySpire(ctx, 64, 78, 18, frame);

  // Fault warning badge
  if (faulted) {
    drawFaultBadge64(ctx);
  }
}
