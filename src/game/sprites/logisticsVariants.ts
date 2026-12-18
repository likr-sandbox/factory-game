// Isometric 64x64 Wave 1 belt variants (4 frames, straight & curve_left / curve_right):
// - express_belt: silver-blue aluminum frame + chrome rollers + cyan side guide LEDs
// - buffer_belt: dark-iron heavy slats + yellow-black safety guards + wide storage deck

import type { Direction, UndergroundMode } from "../../sim/types";
import { SC2K_PALETTE, SHADING_PALETTE, VARIANT_PALETTE } from "../palette";
import {
  drawFaultBadge,
  drawIsoChevron,
  drawIsoFoundation,
  drawIsoPolygon,
  localToIso,
  makeShadingColors,
} from "./buildingHelpers";
import { sampleBeltBezier, type BeltCurve, type CurveSample } from "./logistics";

const CX = 32;
const CY = 48;

const EXPRESS_TRACK = "#1F2833";
const EXPRESS_ROLLER = "#D8E2EC";
const EXPRESS_CHEVRON = "#47D1F5";
const BUFFER_TRACK = "#23272F";
const BUFFER_SLAT = "#596270";
const BUFFER_CHEVRON = "#E6AE2E";

function validateFourFrame(name: string, frame: number): void {
  if (frame !== 0 && frame !== 1 && frame !== 2 && frame !== 3) {
    throw new Error(`${name}: invalid frame ${frame}`);
  }
}

function drawCurveStrip(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  samples: readonly CurveSample[],
  halfWidth: number,
  zTop: number,
  frameColors: ReturnType<typeof makeShadingColors>,
  trackColor: string
): void {
  const buildStripPolygon = (
    hw: number,
    z: number,
    cxOffset = 0,
    cyOffset = 0
  ): Array<{ x: number; y: number }> => {
    const leftPts: Array<{ x: number; y: number }> = [];
    const rightPts: Array<{ x: number; y: number }> = [];
    for (const s of samples) {
      leftPts.push(
        localToIso(
          CX + cxOffset,
          CY + cyOffset,
          dir,
          s.f - s.nf * hw,
          s.r - s.nr * hw,
          z
        )
      );
      rightPts.push(
        localToIso(
          CX + cxOffset,
          CY + cyOffset,
          dir,
          s.f + s.nf * hw,
          s.r + s.nr * hw,
          z
        )
      );
    }
    return [...leftPts, ...rightPts.reverse()];
  };

  drawIsoPolygon(ctx, buildStripPolygon(halfWidth, 0, 2, 1), SC2K_PALETTE.shadowRgba);
  drawIsoPolygon(ctx, buildStripPolygon(halfWidth, 0), frameColors.right, frameColors.outline);

  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i]!;
    const b = samples[i + 1]!;
    for (const side of [-halfWidth, halfWidth] as const) {
      const topA = localToIso(CX, CY, dir, a.f + a.nf * side, a.r + a.nr * side, zTop);
      const topB = localToIso(CX, CY, dir, b.f + b.nf * side, b.r + b.nr * side, zTop);
      const botB = localToIso(CX, CY, dir, b.f + b.nf * side, b.r + b.nr * side, 0);
      const botA = localToIso(CX, CY, dir, a.f + a.nf * side, a.r + a.nr * side, 0);
      drawIsoPolygon(
        ctx,
        [topA, topB, botB, botA],
        side > 0 ? frameColors.right : frameColors.left
      );
    }
  }

  drawIsoPolygon(ctx, buildStripPolygon(halfWidth, zTop), frameColors.top, frameColors.outline);
  drawIsoPolygon(
    ctx,
    buildStripPolygon(halfWidth * 0.72, zTop),
    trackColor,
    SC2K_PALETTE.outline
  );
}

function drawCurvedChevron(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  sPri: CurveSample,
  zTop: number,
  color: string,
  size = 0.12
): void {
  const tip = localToIso(
    CX,
    CY,
    dir,
    sPri.f + sPri.tf * size * 0.85,
    sPri.r + sPri.tr * size * 0.85,
    zTop
  );
  const lw = localToIso(
    CX,
    CY,
    dir,
    sPri.f - sPri.tf * size * 0.5 - sPri.nf * size * 0.9,
    sPri.r - sPri.tr * size * 0.5 - sPri.nr * size * 0.9,
    zTop
  );
  const rw = localToIso(
    CX,
    CY,
    dir,
    sPri.f - sPri.tf * size * 0.5 + sPri.nf * size * 0.9,
    sPri.r - sPri.tr * size * 0.5 + sPri.nr * size * 0.9,
    zTop
  );
  const notch = localToIso(
    CX,
    CY,
    dir,
    sPri.f - sPri.tf * size * 0.05,
    sPri.r - sPri.tr * size * 0.05,
    zTop
  );
  drawIsoPolygon(ctx, [tip, rw, notch, lw], color);
}

function drawCurvedRib(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  s: CurveSample,
  halfTrack: number,
  zTop: number,
  color: string
): void {
  const p0 = localToIso(CX, CY, dir, s.f - s.nf * halfTrack - s.tf * 0.025, s.r - s.nr * halfTrack - s.tr * 0.025, zTop);
  const p1 = localToIso(CX, CY, dir, s.f + s.nf * halfTrack - s.tf * 0.025, s.r + s.nr * halfTrack - s.tr * 0.025, zTop);
  const p2 = localToIso(CX, CY, dir, s.f + s.nf * halfTrack + s.tf * 0.025, s.r + s.nr * halfTrack + s.tr * 0.025, zTop);
  const p3 = localToIso(CX, CY, dir, s.f - s.nf * halfTrack + s.tf * 0.025, s.r - s.nr * halfTrack + s.tr * 0.025, zTop);
  drawIsoPolygon(ctx, [p0, p1, p2, p3], color);
}

// ============================================================================
// 1. Express Belt — Silver-blue Aluminum Frame + Chrome Rollers + Cyan LEDs
// ============================================================================

export function drawExpressBelt(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean,
  curve: BeltCurve = "straight"
): void {
  validateFourFrame("drawExpressBelt", frame);
  ctx.clearRect(0, 0, 64, 64);

  const frameColors = makeShadingColors(VARIANT_PALETTE.expressAluminum.hex);
  const cyanLed = VARIANT_PALETTE.expressCyanLed.hex;
  const zTop = 3.5;

  if (curve === "straight") {
    const s0 = localToIso(CX + 2, CY + 1, dir, -0.48, -0.32, 0);
    const s1 = localToIso(CX + 2, CY + 1, dir, 0.48, -0.32, 0);
    const s2 = localToIso(CX + 2, CY + 1, dir, 0.48, 0.32, 0);
    const s3 = localToIso(CX + 2, CY + 1, dir, -0.48, 0.32, 0);
    drawIsoPolygon(ctx, [s0, s1, s2, s3], SC2K_PALETTE.shadowRgba);

    const bFL = localToIso(CX, CY, dir, -0.5, -0.31, 0);
    const bFR = localToIso(CX, CY, dir, 0.5, -0.31, 0);
    const bBL = localToIso(CX, CY, dir, -0.5, 0.31, 0);
    const bBR = localToIso(CX, CY, dir, 0.5, 0.31, 0);
    const tFL = localToIso(CX, CY, dir, -0.5, -0.31, zTop);
    const tFR = localToIso(CX, CY, dir, 0.5, -0.31, zTop);
    const tBL = localToIso(CX, CY, dir, -0.5, 0.31, zTop);
    const tBR = localToIso(CX, CY, dir, 0.5, 0.31, zTop);

    if (dir === "N" || dir === "W") {
      drawIsoPolygon(ctx, [tBL, tBR, bBR, bBL], dir === "N" ? frameColors.right : frameColors.left, frameColors.outline);
    } else {
      drawIsoPolygon(ctx, [tFL, tFR, bFR, bFL], dir === "E" ? frameColors.right : frameColors.left, frameColors.outline);
    }

    drawIsoPolygon(ctx, [tFL, tFR, tBR, tBL], frameColors.top, frameColors.outline);

    // High-speed dark track
    const r0 = localToIso(CX, CY, dir, -0.5, -0.22, zTop);
    const r1 = localToIso(CX, CY, dir, 0.5, -0.22, zTop);
    const r2 = localToIso(CX, CY, dir, 0.5, 0.22, zTop);
    const r3 = localToIso(CX, CY, dir, -0.5, 0.22, zTop);
    drawIsoPolygon(ctx, [r0, r1, r2, r3], EXPRESS_TRACK, SC2K_PALETTE.outline);

    // Chrome roller ribs (3 evenly spaced scrolling rollers)
    const phase = frame * 0.25;
    for (let i = 0; i < 3; i++) {
      const fRoller = -0.5 + ((0.1 + i * 0.33 + phase) % 1);
      const rb0 = localToIso(CX, CY, dir, fRoller - 0.022, -0.2, zTop);
      const rb1 = localToIso(CX, CY, dir, fRoller + 0.022, -0.2, zTop);
      const rb2 = localToIso(CX, CY, dir, fRoller + 0.022, 0.2, zTop);
      const rb3 = localToIso(CX, CY, dir, fRoller - 0.022, 0.2, zTop);
      drawIsoPolygon(ctx, [rb0, rb1, rb2, rb3], EXPRESS_ROLLER);
    }

    // Twin cyan fast chevrons
    const f1 = -0.5 + ((0.16 + phase) % 1);
    const f2 = -0.5 + ((0.66 + phase) % 1);
    drawIsoChevron(ctx, CX, CY, dir, EXPRESS_CHEVRON, zTop + 0.3, f1, 0.12);
    drawIsoChevron(ctx, CX, CY, dir, "#FFFFFF", zTop + 0.3, f2, 0.1);

    // Cyan side guide LEDs pulsing along aluminum rails
    for (let i = 0; i < 2; i++) {
      const fLed = -0.26 + i * 0.52;
      const lit = (i + frame) % 2 === 0;
      const ledL = localToIso(CX, CY, dir, fLed, -0.27, zTop + 0.2);
      const ledR = localToIso(CX, CY, dir, fLed, 0.27, zTop + 0.2);
      ctx.fillStyle = lit ? cyanLed : SHADING_PALETTE.metalDark.hex;
      ctx.fillRect(Math.round(ledL.x) - 1, Math.round(ledL.y) - 1, 2, 2);
      ctx.fillRect(Math.round(ledR.x) - 1, Math.round(ledR.y) - 1, 2, 2);
    }
  } else {
    const steps = 8;
    const samples: CurveSample[] = [];
    for (let i = 0; i <= steps; i++) {
      samples.push(sampleBeltBezier(curve, i / steps));
    }
    drawCurveStrip(ctx, dir, samples, 0.31, zTop, frameColors, EXPRESS_TRACK);

    const phase = frame * 0.25;
    drawCurvedRib(ctx, dir, sampleBeltBezier(curve, (0.2 + phase) % 1), 0.19, zTop, EXPRESS_ROLLER);
    drawCurvedRib(ctx, dir, sampleBeltBezier(curve, (0.7 + phase) % 1), 0.19, zTop, EXPRESS_ROLLER);
    drawCurvedChevron(ctx, dir, sampleBeltBezier(curve, (0.125 + phase) % 1), zTop + 0.3, EXPRESS_CHEVRON, 0.12);
    drawCurvedChevron(ctx, dir, sampleBeltBezier(curve, (0.625 + phase) % 1), zTop + 0.3, "#FFFFFF", 0.09);

    // Cyan guide LEDs on curve rails
    const ledSample = sampleBeltBezier(curve, (0.25 + (frame % 2) * 0.5));
    for (const side of [-0.27, 0.27]) {
      const p = localToIso(CX, CY, dir, ledSample.f + ledSample.nf * side, ledSample.r + ledSample.nr * side, zTop + 0.2);
      ctx.fillStyle = cyanLed;
      ctx.fillRect(Math.round(p.x) - 1, Math.round(p.y) - 1, 2, 2);
    }
  }

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// 2. Buffer Belt — Dark-Iron Heavy Slats + Yellow-Black Safety Guards
// ============================================================================

export function drawBufferBelt(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean,
  curve: BeltCurve = "straight"
): void {
  validateFourFrame("drawBufferBelt", frame);
  ctx.clearRect(0, 0, 64, 64);

  const frameColors = makeShadingColors(VARIANT_PALETTE.bufferIron.hex);
  const hazard = VARIANT_PALETTE.bufferHazard.hex;
  const zTop = 4;

  if (curve === "straight") {
    const s0 = localToIso(CX + 2, CY + 1, dir, -0.49, -0.37, 0);
    const s1 = localToIso(CX + 2, CY + 1, dir, 0.49, -0.37, 0);
    const s2 = localToIso(CX + 2, CY + 1, dir, 0.49, 0.37, 0);
    const s3 = localToIso(CX + 2, CY + 1, dir, -0.49, 0.37, 0);
    drawIsoPolygon(ctx, [s0, s1, s2, s3], SC2K_PALETTE.shadowRgba);

    // Wide heavy chassis
    const bFL = localToIso(CX, CY, dir, -0.5, -0.36, 0);
    const bFR = localToIso(CX, CY, dir, 0.5, -0.36, 0);
    const bBL = localToIso(CX, CY, dir, -0.5, 0.36, 0);
    const bBR = localToIso(CX, CY, dir, 0.5, 0.36, 0);
    const tFL = localToIso(CX, CY, dir, -0.5, -0.36, zTop);
    const tFR = localToIso(CX, CY, dir, 0.5, -0.36, zTop);
    const tBL = localToIso(CX, CY, dir, -0.5, 0.36, zTop);
    const tBR = localToIso(CX, CY, dir, 0.5, 0.36, zTop);

    if (dir === "N" || dir === "W") {
      drawIsoPolygon(ctx, [tBL, tBR, bBR, bBL], dir === "N" ? frameColors.right : frameColors.left, frameColors.outline);
    } else {
      drawIsoPolygon(ctx, [tFL, tFR, bFR, bFL], dir === "E" ? frameColors.right : frameColors.left, frameColors.outline);
    }

    drawIsoPolygon(ctx, [tFL, tFR, tBR, tBL], frameColors.top, frameColors.outline);

    // Yellow-black hazard safety guard segments along both side rails
    for (let i = 0; i < 4; i++) {
      const f0 = -0.46 + i * 0.23;
      const f1 = f0 + 0.14;
      const col = i % 2 === 0 ? hazard : SC2K_PALETTE.outline;
      for (const side of [-0.31, 0.31] as const) {
        const g0 = localToIso(CX, CY, dir, f0, side - 0.03, zTop + 0.4);
        const g1 = localToIso(CX, CY, dir, f1, side - 0.03, zTop + 0.4);
        const g2 = localToIso(CX, CY, dir, f1, side + 0.03, zTop + 0.4);
        const g3 = localToIso(CX, CY, dir, f0, side + 0.03, zTop + 0.4);
        drawIsoPolygon(ctx, [g0, g1, g2, g3], col);
      }
    }

    // Wide heavy track bed
    const r0 = localToIso(CX, CY, dir, -0.5, -0.25, zTop);
    const r1 = localToIso(CX, CY, dir, 0.5, -0.25, zTop);
    const r2 = localToIso(CX, CY, dir, 0.5, 0.25, zTop);
    const r3 = localToIso(CX, CY, dir, -0.5, 0.25, zTop);
    drawIsoPolygon(ctx, [r0, r1, r2, r3], BUFFER_TRACK, SC2K_PALETTE.outline);

    // Heavy iron slats scrolling slowly (4 frames)
    const phase = frame * 0.25;
    for (let i = 0; i < 3; i++) {
      const fSlat = -0.5 + ((0.08 + i * 0.33 + phase) % 1);
      const sl0 = localToIso(CX, CY, dir, fSlat - 0.04, -0.23, zTop);
      const sl1 = localToIso(CX, CY, dir, fSlat + 0.04, -0.23, zTop);
      const sl2 = localToIso(CX, CY, dir, fSlat + 0.04, 0.23, zTop);
      const sl3 = localToIso(CX, CY, dir, fSlat - 0.04, 0.23, zTop);
      drawIsoPolygon(ctx, [sl0, sl1, sl2, sl3], BUFFER_SLAT, SC2K_PALETTE.outline);
    }

    const fChev = -0.5 + ((0.22 + phase) % 1);
    drawIsoChevron(ctx, CX, CY, dir, BUFFER_CHEVRON, zTop + 0.4, fChev, 0.14);
  } else {
    const steps = 8;
    const samples: CurveSample[] = [];
    for (let i = 0; i <= steps; i++) {
      samples.push(sampleBeltBezier(curve, i / steps));
    }
    drawCurveStrip(ctx, dir, samples, 0.35, zTop, frameColors, BUFFER_TRACK);

    // Yellow-black safety guard markers along outer rail
    for (let i = 1; i < steps; i += 2) {
      const s = samples[i]!;
      const col = i % 4 === 1 ? hazard : SC2K_PALETTE.outline;
      for (const side of [-0.31, 0.31]) {
        const p = localToIso(CX, CY, dir, s.f + s.nf * side, s.r + s.nr * side, zTop + 0.3);
        ctx.fillStyle = col;
        ctx.fillRect(Math.round(p.x) - 1, Math.round(p.y) - 1, 3, 2);
      }
    }

    const phase = frame * 0.25;
    drawCurvedRib(ctx, dir, sampleBeltBezier(curve, (0.1 + phase) % 1), 0.22, zTop, BUFFER_SLAT);
    drawCurvedRib(ctx, dir, sampleBeltBezier(curve, (0.45 + phase) % 1), 0.22, zTop, BUFFER_SLAT);
    drawCurvedRib(ctx, dir, sampleBeltBezier(curve, (0.8 + phase) % 1), 0.22, zTop, BUFFER_SLAT);
    drawCurvedChevron(ctx, dir, sampleBeltBezier(curve, (0.25 + phase) % 1), zTop + 0.4, BUFFER_CHEVRON, 0.13);
  }

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// 3. Long Bridge (64x64, 2f, "in" / "out"): Steel Truss Arch Elevated Gate + Cyan Guide Lights
// ============================================================================

function drawLongBridgeRamp(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  fStart: number,
  fEnd: number,
  zStart: number,
  zEnd: number
): void {
  const frameColors = makeShadingColors(VARIANT_PALETTE.expressAluminum.hex);
  const cyanLed = VARIANT_PALETTE.expressCyanLed.hex;

  const l0 = localToIso(CX, CY, dir, fStart, -0.28, zStart);
  const l1 = localToIso(CX, CY, dir, fEnd, -0.28, zEnd);
  const r1 = localToIso(CX, CY, dir, fEnd, 0.28, zEnd);
  const r0 = localToIso(CX, CY, dir, fStart, 0.28, zStart);
  drawIsoPolygon(ctx, [l0, l1, r1, r0], frameColors.top, SC2K_PALETTE.outline);

  const b0 = localToIso(CX, CY, dir, fStart, -0.19, zStart);
  const b1 = localToIso(CX, CY, dir, fEnd, -0.19, zEnd);
  const b2 = localToIso(CX, CY, dir, fEnd, 0.19, zEnd);
  const b3 = localToIso(CX, CY, dir, fStart, 0.19, zStart);
  drawIsoPolygon(ctx, [b0, b1, b2, b3], EXPRESS_TRACK, SC2K_PALETTE.outline);

  // High-speed animated cyan chevron along ramp
  const t = frame === 0 ? 0.3 : 0.72;
  const fChev = fStart + (fEnd - fStart) * t;
  const zChev = zStart + (zEnd - zStart) * t;
  drawIsoChevron(ctx, CX, CY, dir, cyanLed, zChev, fChev, 0.12);
}

function drawTrussArchGate(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  fMin: number,
  fMax: number,
  mouthFace: "back" | "front"
): void {
  const steelColors = makeShadingColors("#3E789E");
  const trussColors = makeShadingColors(VARIANT_PALETTE.expressAluminum.hex);
  const cyanLed = VARIANT_PALETTE.expressCyanLed.hex;
  const height = 16;

  const pBL = localToIso(CX, CY, dir, fMin, -0.34, 0);
  const pBR = localToIso(CX, CY, dir, fMin, 0.34, 0);
  const pFL = localToIso(CX, CY, dir, fMax, -0.34, 0);
  const pFR = localToIso(CX, CY, dir, fMax, 0.34, 0);

  const tBL = localToIso(CX, CY, dir, fMin, -0.34, height);
  const tBR = localToIso(CX, CY, dir, fMin, 0.34, height);
  const tFL = localToIso(CX, CY, dir, fMax, -0.34, height);
  const tFR = localToIso(CX, CY, dir, fMax, 0.34, height);

  const faces: Array<{ pts: Array<{ x: number; y: number }>; fill: string; isMouth?: boolean }> = [
    { pts: [tBL, tBR, pBR, pBL], fill: steelColors.left, isMouth: mouthFace === "back" },
    { pts: [tFL, tFR, pFR, pFL], fill: steelColors.right, isMouth: mouthFace === "front" },
    { pts: [tBL, tFL, pFL, pBL], fill: steelColors.left },
    { pts: [tBR, tFR, pFR, pBR], fill: steelColors.right },
  ];

  faces.sort((a, b) => {
    const ay = a.pts.reduce((s, p) => s + p.y, 0) / a.pts.length;
    const by = b.pts.reduce((s, p) => s + p.y, 0) / b.pts.length;
    return ay - by;
  });

  for (const face of faces) {
    drawIsoPolygon(ctx, face.pts, face.fill, steelColors.outline);
    if (face.isMouth) {
      const fMouth = mouthFace === "back" ? fMin : fMax;
      const mBL = localToIso(CX, CY, dir, fMouth, -0.22, 0);
      const mBR = localToIso(CX, CY, dir, fMouth, 0.22, 0);
      const mTL = localToIso(CX, CY, dir, fMouth, -0.22, height - 4);
      const mTR = localToIso(CX, CY, dir, fMouth, 0.22, height - 4);
      drawIsoPolygon(ctx, [mTL, mTR, mBR, mBL], "#0E1218", SC2K_PALETTE.outline);
    }
  }

  // Elevated steel truss arch crown beam over gate
  const aBL = localToIso(CX, CY, dir, fMin, -0.36, height);
  const aBR = localToIso(CX, CY, dir, fMin, 0.36, height);
  const aFL = localToIso(CX, CY, dir, fMax, -0.36, height);
  const aFR = localToIso(CX, CY, dir, fMax, 0.36, height);
  drawIsoPolygon(ctx, [aBL, aFL, aFR, aBR], trussColors.top, trussColors.outline);

  // Diagonal truss cross-bracing lines on elevated arch roof
  ctx.save();
  ctx.strokeStyle = SC2K_PALETTE.outline;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(aBL.x, aBL.y);
  ctx.lineTo(aFR.x, aFR.y);
  ctx.moveTo(aBR.x, aBR.y);
  ctx.lineTo(aFL.x, aFL.y);
  ctx.stroke();

  // Elevated cyan guide lights on left & right arch pillars (alternating brightness per frame)
  const fGuide = mouthFace === "back" ? fMin + 0.06 : fMax - 0.06;
  for (const side of [-0.32, 0.32] as const) {
    const p = localToIso(CX, CY, dir, fGuide, side, height + 1.5);
    const active = frame === 0 ? side < 0 : side > 0;
    ctx.fillStyle = SC2K_PALETTE.outline;
    ctx.fillRect(Math.round(p.x) - 2, Math.round(p.y) - 2, 4, 4);
    ctx.fillStyle = active ? "#FFFFFF" : cyanLed;
    ctx.fillRect(Math.round(p.x) - 1, Math.round(p.y) - 1, 2, 2);
  }
  ctx.restore();
}

export function drawLongBridge(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean,
  mode: UndergroundMode = "in"
): void {
  if (frame !== 0 && frame !== 1) {
    throw new Error(`drawLongBridge: invalid frame ${frame}`);
  }
  ctx.clearRect(0, 0, 64, 64);

  const darkSteel = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  drawIsoFoundation(ctx, CX, CY, 27, 13.5, 2, darkSteel);

  if (mode === "in") {
    const rampFront = dir === "S" || dir === "W";
    if (!rampFront) {
      drawLongBridgeRamp(ctx, dir, frame, -0.5, 0.04, 3.5, 0);
      drawTrussArchGate(ctx, dir, frame, -0.02, 0.44, "back");
    } else {
      drawTrussArchGate(ctx, dir, frame, -0.02, 0.44, "back");
      drawLongBridgeRamp(ctx, dir, frame, -0.5, 0.04, 3.5, 0);
    }
    drawIsoChevron(ctx, CX, CY, dir, VARIANT_PALETTE.expressCyanLed.hex, 16.5, 0.22, 0.11);
  } else {
    const rampFront = dir === "E" || dir === "S";
    if (!rampFront) {
      drawLongBridgeRamp(ctx, dir, frame, -0.04, 0.5, 0, 3.5);
      drawTrussArchGate(ctx, dir, frame, -0.44, 0.02, "front");
    } else {
      drawTrussArchGate(ctx, dir, frame, -0.44, 0.02, "front");
      drawLongBridgeRamp(ctx, dir, frame, -0.04, 0.5, 0, 3.5);
    }
    drawIsoChevron(ctx, CX, CY, dir, SHADING_PALETTE.statusGreen.hex, 16.5, -0.2, 0.11);
  }

  if (faulted) {
    drawFaultBadge(ctx);
  }
}
