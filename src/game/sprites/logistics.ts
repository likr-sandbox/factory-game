// Isometric 64x64 logistics sprites: belt (straight & curved, 4 frames),
// splitter, filter_splitter, and underground_belt ("in" / "out" variants).

import type {
  BuildingState,
  Direction,
  UndergroundMode,
  WorldState,
} from "../../sim/types";
import { directionDelta, inBounds, oppositeDirection } from "../../sim/world";
import { BUILDING_PALETTE, SC2K_PALETTE, SHADING_PALETTE, UI_PALETTE } from "../palette";
import { drawIsoBox } from "./isoPrimitives";
import {
  drawFaultBadge,
  drawIsoChevron,
  drawIsoFoundation,
  drawIsoOutputChute,
  drawIsoPolygon,
  leftDirection,
  localToIso,
  makeShadingColors,
  rightDirection,
} from "./buildingHelpers";

export type BeltCurve = "straight" | "curve_left" | "curve_right";

const CX = 32;
const CY = 48;

const BELT_RUBBER = "#2A303A";
const BELT_RUBBER_ALT = "#353D49";
const BELT_CHEVRON = "#E8B838";
const BELT_TREAD = "#505A68";
const HAZARD_AMBER = "#D9822B";
const TUNNEL_VOID = "#0E1218";

// ============================================================================
// Auto-Curve Computation
// ============================================================================

function doesNeighborFeedDirection(
  neighbor: BuildingState,
  moveDir: Direction
): boolean {
  switch (neighbor.type) {
    case "miner":
    case "belt":
    case "smelter":
    case "assembler":
    case "recycler":
      return neighbor.direction === moveDir;
    case "underground_belt":
      return (
        neighbor.undergroundMode === "out" && neighbor.direction === moveDir
      );
    case "splitter":
    case "filter_splitter":
      return moveDir !== oppositeDirection(neighbor.direction);
    case "sensor":
    case "coal_generator":
    case "hub":
      return false;
  }
}

/**
 * Determine whether a belt should render straight, curved from its left side,
 * or curved from its right side based on adjacent incoming buildings.
 */
export function computeBeltCurve(
  world: WorldState,
  building: BuildingState
): BeltCurve {
  const dir = building.direction;

  const hasIncomingFrom = (
    neighborOffsetDir: Direction,
    incomingMoveDir: Direction
  ): boolean => {
    const { dx, dy } = directionDelta(neighborOffsetDir);
    const nx = building.x + dx;
    const ny = building.y + dy;
    if (!inBounds(world, nx, ny)) return false;
    const tile = world.tiles[ny]?.[nx];
    if (!tile?.buildingId) return false;
    const neighbor = world.buildings[tile.buildingId];
    if (!neighbor) return false;
    return doesNeighborFeedDirection(neighbor, incomingMoveDir);
  };

  // Back neighbor moves forward in `dir`
  const hasBack = hasIncomingFrom(oppositeDirection(dir), dir);
  if (hasBack) return "straight";

  // Left neighbor enters moving toward `rightDirection(dir)`
  const hasLeft = hasIncomingFrom(leftDirection(dir), rightDirection(dir));
  // Right neighbor enters moving toward `leftDirection(dir)`
  const hasRight = hasIncomingFrom(rightDirection(dir), leftDirection(dir));

  if (hasLeft && !hasRight) return "curve_left";
  if (hasRight && !hasLeft) return "curve_right";
  return "straight";
}

// ============================================================================
// Belt (64x64, 4 frames, straight & curve_left / curve_right)
// ============================================================================

function drawStraightBelt(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number
): void {
  const frameColors = makeShadingColors(BUILDING_PALETTE.belt.hex);
  const zTop = 3;

  // Ground shadow footprint
  const s0 = localToIso(CX + 2, CY + 1, dir, -0.48, -0.32, 0);
  const s1 = localToIso(CX + 2, CY + 1, dir, 0.48, -0.32, 0);
  const s2 = localToIso(CX + 2, CY + 1, dir, 0.48, 0.32, 0);
  const s3 = localToIso(CX + 2, CY + 1, dir, -0.48, 0.32, 0);
  drawIsoPolygon(ctx, [s0, s1, s2, s3], SC2K_PALETTE.shadowRgba);

  // Side skirt (extruded 3px height for 3D depth)
  const bFL = localToIso(CX, CY, dir, -0.5, -0.3, 0);
  const bFR = localToIso(CX, CY, dir, 0.5, -0.3, 0);
  const bBL = localToIso(CX, CY, dir, -0.5, 0.3, 0);
  const bBR = localToIso(CX, CY, dir, 0.5, 0.3, 0);

  const tFL = localToIso(CX, CY, dir, -0.5, -0.3, zTop);
  const tFR = localToIso(CX, CY, dir, 0.5, -0.3, zTop);
  const tBL = localToIso(CX, CY, dir, -0.5, 0.3, zTop);
  const tBR = localToIso(CX, CY, dir, 0.5, 0.3, zTop);

  // Draw visible lower sides according to isometric facing
  if (dir === "N" || dir === "W") {
    drawIsoPolygon(
      ctx,
      [tBL, tBR, bBR, bBL],
      dir === "N" ? frameColors.right : frameColors.left,
      frameColors.outline
    );
  } else {
    drawIsoPolygon(
      ctx,
      [tFL, tFR, bFR, bFL],
      dir === "E" ? frameColors.right : frameColors.left,
      frameColors.outline
    );
  }

  // Outer metal frame deck
  drawIsoPolygon(ctx, [tFL, tFR, tBR, tBL], frameColors.top, frameColors.outline);

  // Inner dark rubber belt track
  const r0 = localToIso(CX, CY, dir, -0.5, -0.21, zTop);
  const r1 = localToIso(CX, CY, dir, 0.5, -0.21, zTop);
  const r2 = localToIso(CX, CY, dir, 0.5, 0.21, zTop);
  const r3 = localToIso(CX, CY, dir, -0.5, 0.21, zTop);
  drawIsoPolygon(ctx, [r0, r1, r2, r3], BELT_RUBBER, SC2K_PALETTE.outline);

  // 4-frame scrolling tread bar + directional chevron
  const tPrimary = (0.125 + frame * 0.25) % 1;
  const tSecondary = (tPrimary + 0.5) % 1;
  const fPrimary = -0.5 + tPrimary;
  const fSecondary = -0.5 + tSecondary;

  // Secondary tread rib
  const tr0 = localToIso(CX, CY, dir, fSecondary - 0.03, -0.18, zTop);
  const tr1 = localToIso(CX, CY, dir, fSecondary + 0.03, -0.18, zTop);
  const tr2 = localToIso(CX, CY, dir, fSecondary + 0.03, 0.18, zTop);
  const tr3 = localToIso(CX, CY, dir, fSecondary - 0.03, 0.18, zTop);
  drawIsoPolygon(ctx, [tr0, tr1, tr2, tr3], BELT_TREAD);

  // Primary directional gold chevron
  drawIsoChevron(ctx, CX, CY, dir, BELT_CHEVRON, zTop, fPrimary, 0.13);
}

export interface CurveSample {
  f: number;
  r: number;
  tf: number;
  tr: number;
  nf: number;
  nr: number;
}

export function sampleBeltBezier(curve: "curve_left" | "curve_right", t: number): CurveSample {
  const rStart = curve === "curve_left" ? -0.5 : 0.5;
  const p0 = { f: 0, r: rStart };
  const p1 = { f: 0, r: 0 };
  const p2 = { f: 0.5, r: 0 };

  const omt = 1 - t;
  const f = omt * omt * p0.f + 2 * omt * t * p1.f + t * t * p2.f;
  const r = omt * omt * p0.r + 2 * omt * t * p1.r + t * t * p2.r;

  const df = 2 * omt * (p1.f - p0.f) + 2 * t * (p2.f - p1.f);
  const dr = 2 * omt * (p1.r - p0.r) + 2 * t * (p2.r - p1.r);
  const len = Math.hypot(df, dr) || 1;
  const tf = df / len;
  const tr = dr / len;

  return { f, r, tf, tr, nf: -tr, nr: tf };
}

function drawCurvedBelt(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  curve: "curve_left" | "curve_right"
): void {
  const frameColors = makeShadingColors(BUILDING_PALETTE.belt.hex);
  const zTop = 3;
  const steps = 8;

  const samples: CurveSample[] = [];
  for (let i = 0; i <= steps; i++) {
    samples.push(sampleBeltBezier(curve, i / steps));
  }

  const buildStripPolygon = (
    halfWidth: number,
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
          s.f - s.nf * halfWidth,
          s.r - s.nr * halfWidth,
          z
        )
      );
      rightPts.push(
        localToIso(
          CX + cxOffset,
          CY + cyOffset,
          dir,
          s.f + s.nf * halfWidth,
          s.r + s.nr * halfWidth,
          z
        )
      );
    }
    return [...leftPts, ...rightPts.reverse()];
  };

  // Shadow underneath
  drawIsoPolygon(ctx, buildStripPolygon(0.3, 0, 2, 1), SC2K_PALETTE.shadowRgba);

  // Base skirt extrusion (draw bottom polygon at z=0 then top frame at z=3)
  drawIsoPolygon(
    ctx,
    buildStripPolygon(0.3, 0),
    frameColors.right,
    frameColors.outline
  );
  // Side wall connectors per segment
  for (let i = 0; i < steps; i++) {
    const a = samples[i]!;
    const b = samples[i + 1]!;
    for (const side of [-0.3, 0.3] as const) {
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

  // Outer metal guide frame
  drawIsoPolygon(
    ctx,
    buildStripPolygon(0.3, zTop),
    frameColors.top,
    frameColors.outline
  );

  // Inner dark rubber belt track
  drawIsoPolygon(
    ctx,
    buildStripPolygon(0.21, zTop),
    BELT_RUBBER,
    SC2K_PALETTE.outline
  );

  // 4-frame scrolling tread bar & directional chevron along curve tangent
  const tPrimary = (0.125 + frame * 0.25) % 1;
  const tSecondary = (tPrimary + 0.5) % 1;

  const sSec = sampleBeltBezier(curve, tSecondary);
  const rib0 = localToIso(
    CX,
    CY,
    dir,
    sSec.f - sSec.nf * 0.17 - sSec.tf * 0.025,
    sSec.r - sSec.nr * 0.17 - sSec.tr * 0.025,
    zTop
  );
  const rib1 = localToIso(
    CX,
    CY,
    dir,
    sSec.f + sSec.nf * 0.17 - sSec.tf * 0.025,
    sSec.r + sSec.nr * 0.17 - sSec.tr * 0.025,
    zTop
  );
  const rib2 = localToIso(
    CX,
    CY,
    dir,
    sSec.f + sSec.nf * 0.17 + sSec.tf * 0.025,
    sSec.r + sSec.nr * 0.17 + sSec.tr * 0.025,
    zTop
  );
  const rib3 = localToIso(
    CX,
    CY,
    dir,
    sSec.f - sSec.nf * 0.17 + sSec.tf * 0.025,
    sSec.r - sSec.nr * 0.17 + sSec.tr * 0.025,
    zTop
  );
  drawIsoPolygon(ctx, [rib0, rib1, rib2, rib3], BELT_TREAD);

  // Primary directional chevron aligned to curve tangent
  const sPri = sampleBeltBezier(curve, tPrimary);
  const chevSize = 0.12;
  const tip = localToIso(
    CX,
    CY,
    dir,
    sPri.f + sPri.tf * chevSize * 0.85,
    sPri.r + sPri.tr * chevSize * 0.85,
    zTop
  );
  const lw = localToIso(
    CX,
    CY,
    dir,
    sPri.f - sPri.tf * chevSize * 0.5 - sPri.nf * chevSize * 0.9,
    sPri.r - sPri.tr * chevSize * 0.5 - sPri.nr * chevSize * 0.9,
    zTop
  );
  const rw = localToIso(
    CX,
    CY,
    dir,
    sPri.f - sPri.tf * chevSize * 0.5 + sPri.nf * chevSize * 0.9,
    sPri.r - sPri.tr * chevSize * 0.5 + sPri.nr * chevSize * 0.9,
    zTop
  );
  const notch = localToIso(
    CX,
    CY,
    dir,
    sPri.f - sPri.tf * chevSize * 0.05,
    sPri.r - sPri.tr * chevSize * 0.05,
    zTop
  );
  drawIsoPolygon(ctx, [tip, rw, notch, lw], BELT_CHEVRON);
}

export function drawBelt(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean,
  curve: BeltCurve = "straight"
): void {
  if (frame !== 0 && frame !== 1 && frame !== 2 && frame !== 3) {
    throw new Error(`drawBelt: invalid frame ${frame}`);
  }
  ctx.clearRect(0, 0, 64, 64);

  if (curve === "straight") {
    drawStraightBelt(ctx, dir, frame);
  } else {
    drawCurvedBelt(ctx, dir, frame, curve);
  }

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// Splitter (64x64, 4 frames)
// ============================================================================

export function drawSplitter(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  if (frame !== 0 && frame !== 1 && frame !== 2 && frame !== 3) {
    throw new Error(`drawSplitter: invalid frame ${frame}`);
  }
  ctx.clearRect(0, 0, 64, 64);

  const steelColors = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const bodyColors = makeShadingColors(BUILDING_PALETTE.splitter.hex);

  // Foundation slab
  drawIsoFoundation(ctx, CX, CY, 27, 13.5, 3, steelColors);

  // Input port stub at back (-dir) & 3 output chutes (forward, left, right)
  drawIsoOutputChute(ctx, CX, CY, oppositeDirection(dir), steelColors, BELT_TREAD, 0);
  drawIsoOutputChute(ctx, CX, CY, dir, steelColors, BELT_CHEVRON, 0);
  drawIsoOutputChute(ctx, CX, CY, leftDirection(dir), steelColors, BELT_CHEVRON, 0);
  drawIsoOutputChute(ctx, CX, CY, rightDirection(dir), steelColors, BELT_CHEVRON, 0);

  // Main SC2K plum-steel splitter housing
  drawIsoBox(ctx, CX, CY - 3, 20, 10, 13, bodyColors);

  // Top roof distribution manifold & 4-frame animated diverter gate
  const roofZ = 16;
  drawIsoChevron(
    ctx,
    CX,
    CY,
    dir,
    frame === 0 || frame === 2 ? BELT_CHEVRON : "#FFE394",
    roofZ,
    0.08,
    0.14,
    SC2K_PALETTE.outline
  );
  drawIsoChevron(
    ctx,
    CX,
    CY,
    leftDirection(dir),
    frame === 0 || frame === 1 ? BELT_CHEVRON : SHADING_PALETTE.metalLight.hex,
    roofZ,
    0.1,
    0.1
  );
  drawIsoChevron(
    ctx,
    CX,
    CY,
    rightDirection(dir),
    frame === 2 || frame === 3 ? BELT_CHEVRON : SHADING_PALETTE.metalLight.hex,
    roofZ,
    0.1,
    0.1
  );

  // Center rotary diverter gear turret (4-frame rotating gear teeth)
  const capColors = makeShadingColors(SHADING_PALETTE.metalLight.hex);
  drawIsoBox(ctx, CX, CY - roofZ, 6, 3, 3, capColors);

  const gearCenter = { x: CX, y: CY - roofZ - 3 };
  const angleOffset = frame * (Math.PI / 8);
  for (let i = 0; i < 4; i++) {
    const a = angleOffset + (i * Math.PI) / 2;
    const tx = Math.round(gearCenter.x + Math.cos(a) * 5);
    const ty = Math.round(gearCenter.y + Math.sin(a) * 2.5);
    ctx.fillStyle = SC2K_PALETTE.outline;
    ctx.fillRect(tx - 1, ty - 1, 3, 3);
    ctx.fillStyle = i % 2 === 0 ? BELT_CHEVRON : SHADING_PALETTE.highlight.hex;
    ctx.fillRect(tx, ty, 2, 2);
  }

  // Status beacon
  const statusColor = faulted
    ? UI_PALETTE.fault.hex
    : SHADING_PALETTE.statusGreen.hex;
  const led = localToIso(CX, CY, dir, -0.15, 0.15, roofZ + 0.5);
  ctx.fillStyle = statusColor;
  ctx.fillRect(led.x - 1.5, led.y - 1.5, 3, 3);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// Filter Splitter (64x64, 4 frames)
// ============================================================================

export function drawFilterSplitter(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean
): void {
  if (frame !== 0 && frame !== 1 && frame !== 2 && frame !== 3) {
    throw new Error(`drawFilterSplitter: invalid frame ${frame}`);
  }
  ctx.clearRect(0, 0, 64, 64);

  const steelColors = makeShadingColors(SHADING_PALETTE.metalMid.hex);
  const ochreColors = makeShadingColors(BUILDING_PALETTE.filter_splitter.hex);
  const goldColors = makeShadingColors(SHADING_PALETTE.alertAmber.hex);

  // Foundation slab
  drawIsoFoundation(ctx, CX, CY, 27, 13.5, 3, steelColors);

  // Input port + overflow sides + highlighted forward filter chute
  drawIsoOutputChute(ctx, CX, CY, oppositeDirection(dir), steelColors, BELT_TREAD, 0);
  drawIsoOutputChute(ctx, CX, CY, leftDirection(dir), steelColors, SHADING_PALETTE.metalLight.hex, 0);
  drawIsoOutputChute(ctx, CX, CY, rightDirection(dir), steelColors, SHADING_PALETTE.metalLight.hex, 0);
  drawIsoOutputChute(ctx, CX, CY, dir, goldColors, BELT_CHEVRON, 0);

  // Main ochre-steel housing
  drawIsoBox(ctx, CX, CY - 3, 20, 10, 14, ochreColors);

  // Top optical sorting visor & filter gate module
  const visorColors = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  drawIsoBox(ctx, CX, CY - 17, 12, 6, 4, visorColors);

  // 4-frame sweeping optical scanner strip on roof + rotating sorting gear teeth
  const roofZ = 21;
  const activeStep = frame % 4;
  for (let i = -1; i <= 1; i++) {
    const p = localToIso(CX, CY, dir, 0, i * 0.12, roofZ);
    const active = activeStep === 3 ? true : i + 1 === activeStep;
    ctx.fillStyle = active
      ? (activeStep === 3 ? "#7FD4FF" : SHADING_PALETTE.statusGreen.hex)
      : SHADING_PALETTE.metalDark.hex;
    ctx.fillRect(Math.round(p.x) - 1, Math.round(p.y) - 1, 2, 2);
  }

  // Rotating optical diverter gear pips around visor rim (4 frames)
  const gearAngle = frame * (Math.PI / 4);
  const gx = Math.round(CX + Math.cos(gearAngle) * 7);
  const gy = Math.round(CY - 17 + Math.sin(gearAngle) * 3.5);
  ctx.fillStyle = SC2K_PALETTE.outline;
  ctx.fillRect(gx - 1, gy - 1, 3, 3);
  ctx.fillStyle = BELT_CHEVRON;
  ctx.fillRect(gx, gy, 2, 2);

  // Forward filter pass emblem
  drawIsoChevron(ctx, CX, CY, dir, BELT_CHEVRON, 17, 0.18, 0.12, SC2K_PALETTE.outline);

  if (faulted) {
    drawFaultBadge(ctx);
  }
}

// ============================================================================
// Underground Belt (64x64, 2 frames, "in" descending portal vs "out" exit ramp)
// ============================================================================

function drawSlopedBeltRamp(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  fStart: number,
  fEnd: number,
  zStart: number,
  zEnd: number
): void {
  const frameColors = makeShadingColors(BUILDING_PALETTE.belt.hex);

  const l0 = localToIso(CX, CY, dir, fStart, -0.26, zStart);
  const l1 = localToIso(CX, CY, dir, fEnd, -0.26, zEnd);
  const r1 = localToIso(CX, CY, dir, fEnd, 0.26, zEnd);
  const r0 = localToIso(CX, CY, dir, fStart, 0.26, zStart);
  drawIsoPolygon(ctx, [l0, l1, r1, r0], frameColors.top, SC2K_PALETTE.outline);

  const b0 = localToIso(CX, CY, dir, fStart, -0.18, zStart);
  const b1 = localToIso(CX, CY, dir, fEnd, -0.18, zEnd);
  const b2 = localToIso(CX, CY, dir, fEnd, 0.18, zEnd);
  const b3 = localToIso(CX, CY, dir, fStart, 0.18, zStart);
  drawIsoPolygon(ctx, [b0, b1, b2, b3], BELT_RUBBER_ALT, SC2K_PALETTE.outline);

  // Animated chevron along ramp slope
  const t = frame === 0 ? 0.35 : 0.7;
  const fChev = fStart + (fEnd - fStart) * t;
  const zChev = zStart + (zEnd - zStart) * t;
  drawIsoChevron(ctx, CX, CY, dir, BELT_CHEVRON, zChev, fChev, 0.11);
}

function drawTunnelHood(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  fMin: number,
  fMax: number,
  mouthFace: "back" | "front"
): void {
  const hoodColors = makeShadingColors(BUILDING_PALETTE.underground_belt.hex);
  const height = 13;

  const pBL = localToIso(CX, CY, dir, fMin, -0.32, 0);
  const pBR = localToIso(CX, CY, dir, fMin, 0.32, 0);
  const pFL = localToIso(CX, CY, dir, fMax, -0.32, 0);
  const pFR = localToIso(CX, CY, dir, fMax, 0.32, 0);

  const tBL = localToIso(CX, CY, dir, fMin, -0.32, height);
  const tBR = localToIso(CX, CY, dir, fMin, 0.32, height);
  const tFL = localToIso(CX, CY, dir, fMax, -0.32, height);
  const tFR = localToIso(CX, CY, dir, fMax, 0.32, height);

  // Back/hidden faces first, then front-most faces in painter's order
  const faces: Array<{ pts: Array<{ x: number; y: number }>; fill: string; isMouth?: boolean }> = [
    { pts: [tBL, tBR, pBR, pBL], fill: hoodColors.left, isMouth: mouthFace === "back" },
    { pts: [tFL, tFR, pFR, pFL], fill: hoodColors.right, isMouth: mouthFace === "front" },
    { pts: [tBL, tFL, pFL, pBL], fill: hoodColors.left },
    { pts: [tBR, tFR, pFR, pBR], fill: hoodColors.right },
  ];

  // Sort side faces back-to-front by average screen Y
  faces.sort((a, b) => {
    const ay = a.pts.reduce((s, p) => s + p.y, 0) / a.pts.length;
    const by = b.pts.reduce((s, p) => s + p.y, 0) / b.pts.length;
    return ay - by;
  });

  for (const face of faces) {
    drawIsoPolygon(ctx, face.pts, face.fill, hoodColors.outline);
    if (face.isMouth) {
      // Dark recessed tunnel portal opening
      const fMouth = mouthFace === "back" ? fMin : fMax;
      const mBL = localToIso(CX, CY, dir, fMouth, -0.2, 0);
      const mBR = localToIso(CX, CY, dir, fMouth, 0.2, 0);
      const mTL = localToIso(CX, CY, dir, fMouth, -0.2, height - 4);
      const mTR = localToIso(CX, CY, dir, fMouth, 0.2, height - 4);
      drawIsoPolygon(ctx, [mTL, mTR, mBR, mBL], TUNNEL_VOID, SC2K_PALETTE.outline);
    }
  }

  // Hood roof
  drawIsoPolygon(ctx, [tBL, tFL, tFR, tBR], hoodColors.top, hoodColors.outline);

  // Safety hazard stripe trim near mouth edge
  const fStripe = mouthFace === "back" ? fMin + 0.06 : fMax - 0.06;
  const s0 = localToIso(CX, CY, dir, fStripe - 0.03, -0.28, height);
  const s1 = localToIso(CX, CY, dir, fStripe + 0.03, -0.28, height);
  const s2 = localToIso(CX, CY, dir, fStripe + 0.03, 0.28, height);
  const s3 = localToIso(CX, CY, dir, fStripe - 0.03, 0.28, height);
  drawIsoPolygon(ctx, [s0, s1, s2, s3], HAZARD_AMBER);
}

export function drawUndergroundBelt(
  ctx: CanvasRenderingContext2D,
  dir: Direction,
  frame: number,
  faulted: boolean,
  mode: UndergroundMode = "in"
): void {
  if (frame !== 0 && frame !== 1) {
    throw new Error(`drawUndergroundBelt: invalid frame ${frame}`);
  }
  ctx.clearRect(0, 0, 64, 64);

  const steelColors = makeShadingColors(SHADING_PALETTE.metalDark.hex);
  drawIsoFoundation(ctx, CX, CY, 27, 13.5, 2, steelColors);

  if (mode === "in") {
    // Descending belt enters from back edge (-0.5) into dark portal at (0.0)
    // Order carefully based on whether hood or ramp is closer to viewer
    const rampFront = dir === "S" || dir === "W";
    if (!rampFront) {
      drawSlopedBeltRamp(ctx, dir, frame, -0.5, 0.04, 3, 0);
      drawTunnelHood(ctx, dir, -0.02, 0.44, "back");
    } else {
      drawTunnelHood(ctx, dir, -0.02, 0.44, "back");
      drawSlopedBeltRamp(ctx, dir, frame, -0.5, 0.04, 3, 0);
    }
    // Roof descent chevron (amber)
    drawIsoChevron(ctx, CX, CY, dir, BELT_CHEVRON, 13.5, 0.22, 0.11);
  } else {
    // "out": tunnel hood covers back (-0.44..0.02), belt ramp ascends out toward +0.5
    const rampFront = dir === "E" || dir === "S";
    if (!rampFront) {
      drawSlopedBeltRamp(ctx, dir, frame, -0.04, 0.5, 0, 3);
      drawTunnelHood(ctx, dir, -0.44, 0.02, "front");
    } else {
      drawTunnelHood(ctx, dir, -0.44, 0.02, "front");
      drawSlopedBeltRamp(ctx, dir, frame, -0.04, 0.5, 0, 3);
    }
    // Roof emergence chevron (teal-green exit marker)
    drawIsoChevron(
      ctx,
      CX,
      CY,
      dir,
      SHADING_PALETTE.statusGreen.hex,
      13.5,
      -0.2,
      0.11
    );
  }

  if (faulted) {
    drawFaultBadge(ctx);
  }
}
