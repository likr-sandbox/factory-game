// Pure Canvas2D 2:1 isometric geometric primitives with 315° NW 3-face shading
// Top face: brightest sunlit | SW (left) face: medium sunlit | SE (right) face: shadowed
// Outlines default to SC2K_PALETTE.outline (#1E222A)

import { SC2K_PALETTE } from "../palette";

export interface IsoShadingColors {
  top: string;
  left: string;
  right: string;
  outline?: string;
}

export interface IsoCylinderColors extends IsoShadingColors {
  mid?: string;
}

/**
 * Scale an #RRGGBB (or #RGB) hex color by `factor`, clamping channels to [0, 255].
 */
export function shadeHex(hex: string, factor: number): string {
  const clean = hex.trim();
  let r: number;
  let g: number;
  let b: number;

  if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
    r = parseInt(clean.slice(1, 3), 16);
    g = parseInt(clean.slice(3, 5), 16);
    b = parseInt(clean.slice(5, 7), 16);
  } else if (/^#[0-9a-fA-F]{3}$/.test(clean)) {
    r = parseInt(clean[1]! + clean[1]!, 16);
    g = parseInt(clean[2]! + clean[2]!, 16);
    b = parseInt(clean[3]! + clean[3]!, 16);
  } else {
    return hex;
  }

  const clamp = (v: number): string =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();

  return `#${clamp(r * factor)}${clamp(g * factor)}${clamp(b * factor)}`;
}

function strokeIfEnabled(
  ctx: CanvasRenderingContext2D,
  outline: string | undefined
): void {
  const color = outline === undefined ? SC2K_PALETTE.outline : outline;
  if (!color || color === "none") return;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.lineJoin = "round";
  ctx.stroke();
}

function tracePolygon(
  ctx: CanvasRenderingContext2D,
  pts: ReadonlyArray<{ x: number; y: number }>
): void {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i]!.x, pts[i]!.y);
  }
  ctx.closePath();
}

function traceEllipse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  startAngle = 0,
  endAngle = Math.PI * 2,
  counterclockwise = false
): void {
  if (typeof ctx.ellipse === "function") {
    ctx.ellipse(cx, cy, rx, ry, 0, startAngle, endAngle, counterclockwise);
    return;
  }
  // Fallback polygon approximation for minimal mock contexts
  const steps = 16;
  const delta = counterclockwise
    ? startAngle - endAngle
    : endAngle - startAngle;
  const dir = counterclockwise ? -1 : 1;
  for (let i = 0; i <= steps; i++) {
    const a = startAngle + dir * (Math.abs(delta) * (i / steps));
    const px = cx + Math.cos(a) * rx;
    const py = cy + Math.sin(a) * ry;
    if (i === 0 && startAngle === 0 && endAngle === Math.PI * 2) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
}

/**
 * Draw a 2:1 isometric diamond centered at (cx, cy).
 */
export function drawIsoDiamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  fillStyle: string,
  strokeStyle?: string
): void {
  ctx.save();
  tracePolygon(ctx, [
    { x: cx, y: cy - halfH },
    { x: cx + halfW, y: cy },
    { x: cx, y: cy + halfH },
    { x: cx - halfW, y: cy },
  ]);
  ctx.fillStyle = fillStyle;
  ctx.fill();
  if (strokeStyle && strokeStyle !== "none") {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = 1;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draw a translucent SE-offset isometric drop shadow beneath a tile/object.
 */
export function drawIsoDropShadow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  offsetX = 4,
  offsetY = 2
): void {
  drawIsoDiamond(
    ctx,
    cx + offsetX,
    cy + offsetY,
    halfW,
    halfH,
    SC2K_PALETTE.shadowRgba
  );
}

/**
 * Draw an extruded isometric box whose bottom diamond is centered at (cx, cy).
 * Top face sits at (cx, cy - height).
 */
export function drawIsoBox(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  height: number,
  colors: IsoShadingColors
): void {
  ctx.save();

  const topCy = cy - height;

  // 1. SW sunlit left face
  tracePolygon(ctx, [
    { x: cx - halfW, y: topCy },
    { x: cx, y: topCy + halfH },
    { x: cx, y: cy + halfH },
    { x: cx - halfW, y: cy },
  ]);
  ctx.fillStyle = colors.left;
  ctx.fill();
  strokeIfEnabled(ctx, colors.outline);

  // 2. SE shadowed right face
  tracePolygon(ctx, [
    { x: cx, y: topCy + halfH },
    { x: cx + halfW, y: topCy },
    { x: cx + halfW, y: cy },
    { x: cx, y: cy + halfH },
  ]);
  ctx.fillStyle = colors.right;
  ctx.fill();
  strokeIfEnabled(ctx, colors.outline);

  // 3. Top sunlit face
  tracePolygon(ctx, [
    { x: cx, y: topCy - halfH },
    { x: cx + halfW, y: topCy },
    { x: cx, y: topCy + halfH },
    { x: cx - halfW, y: topCy },
  ]);
  ctx.fillStyle = colors.top;
  ctx.fill();
  strokeIfEnabled(ctx, colors.outline);

  ctx.restore();
}

/**
 * Draw an isometric vertical cylinder whose base ellipse is centered at (cx, cy).
 */
export function drawIsoCylinder(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radiusX: number,
  radiusY: number,
  height: number,
  colors: IsoCylinderColors
): void {
  ctx.save();

  const topCy = cy - height;
  const rx = Math.max(1, radiusX);
  const ry = Math.max(0.5, radiusY);

  // Main body filled with sunlit SW tone
  ctx.beginPath();
  ctx.moveTo(cx - rx, topCy);
  ctx.lineTo(cx - rx, cy);
  traceEllipse(ctx, cx, cy, rx, ry, Math.PI, 0, true);
  ctx.lineTo(cx + rx, topCy);
  ctx.closePath();
  ctx.fillStyle = colors.mid ?? colors.left;
  ctx.fill();

  // SE shadowed band on the right ~42% of cylinder curvature
  ctx.save();
  ctx.clip();
  ctx.fillStyle = colors.right;
  ctx.fillRect(cx + rx * 0.12, topCy - ry, rx, height + ry * 2);

  // Sunlit NW/SW specular band
  ctx.fillStyle = colors.left;
  ctx.fillRect(cx - rx, topCy - ry, rx * 0.55, height + ry * 2);
  ctx.restore();

  // Outer silhouette stroke for body
  ctx.beginPath();
  ctx.moveTo(cx - rx, topCy);
  ctx.lineTo(cx - rx, cy);
  traceEllipse(ctx, cx, cy, rx, ry, Math.PI, 0, true);
  ctx.lineTo(cx + rx, topCy);
  strokeIfEnabled(ctx, colors.outline);

  // Top ellipse cap
  ctx.beginPath();
  traceEllipse(ctx, cx, topCy, rx, ry, 0, Math.PI * 2, false);
  ctx.closePath();
  ctx.fillStyle = colors.top;
  ctx.fill();
  strokeIfEnabled(ctx, colors.outline);

  ctx.restore();
}

/**
 * Draw a pitched (gabled) roof over the diamond centered at (cx, cy).
 * - axis "x": ridge runs along tile X axis (NW edge midpoint to SE edge midpoint).
 * - axis "y": ridge runs along tile Y axis (NE edge midpoint to SW edge midpoint).
 */
export function drawIsoPitchedRoof(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  ridgeHeight: number,
  axis: "x" | "y",
  colors: IsoShadingColors
): void {
  ctx.save();

  const n = { x: cx, y: cy - halfH };
  const e = { x: cx + halfW, y: cy };
  const s = { x: cx, y: cy + halfH };
  const w = { x: cx - halfW, y: cy };

  if (axis === "x") {
    // Ridge from NW midpoint to SE midpoint
    const r1 = { x: cx - halfW * 0.5, y: cy - halfH * 0.5 - ridgeHeight };
    const r2 = { x: cx + halfW * 0.5, y: cy + halfH * 0.5 - ridgeHeight };

    // NE upper slope
    tracePolygon(ctx, [n, e, r2, r1]);
    ctx.fillStyle = colors.top;
    ctx.fill();
    strokeIfEnabled(ctx, colors.outline);

    // SW sunlit slope
    tracePolygon(ctx, [w, s, r2, r1]);
    ctx.fillStyle = colors.left;
    ctx.fill();
    strokeIfEnabled(ctx, colors.outline);

    // SE shadowed gable end
    tracePolygon(ctx, [s, e, r2]);
    ctx.fillStyle = colors.right;
    ctx.fill();
    strokeIfEnabled(ctx, colors.outline);
  } else {
    // Ridge from NE midpoint to SW midpoint
    const r1 = { x: cx + halfW * 0.5, y: cy - halfH * 0.5 - ridgeHeight };
    const r2 = { x: cx - halfW * 0.5, y: cy + halfH * 0.5 - ridgeHeight };

    // NW sunlit slope (faces 315° NW light directly)
    tracePolygon(ctx, [w, n, r1, r2]);
    ctx.fillStyle = colors.top;
    ctx.fill();
    strokeIfEnabled(ctx, colors.outline);

    // SE shadowed slope
    tracePolygon(ctx, [s, e, r1, r2]);
    ctx.fillStyle = colors.right;
    ctx.fill();
    strokeIfEnabled(ctx, colors.outline);

    // SW sunlit gable end
    tracePolygon(ctx, [w, s, r2]);
    ctx.fillStyle = colors.left;
    ctx.fill();
    strokeIfEnabled(ctx, colors.outline);
  }

  ctx.restore();
}

/**
 * Draw an industrial sawtooth roof over the diamond centered at (cx, cy).
 * Renders `teeth` bays back-to-front along the NW-to-SE span.
 */
export function drawIsoSawtoothRoof(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  teeth: number,
  toothHeight: number,
  colors: IsoShadingColors
): void {
  ctx.save();

  const count = Math.max(1, Math.floor(teeth));
  const n = { x: cx, y: cy - halfH };
  const e = { x: cx + halfW, y: cy };
  const s = { x: cx, y: cy + halfH };
  const w = { x: cx - halfW, y: cy };

  const lerp = (
    a: { x: number; y: number },
    b: { x: number; y: number },
    t: number
  ): { x: number; y: number } => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });

  // Back-to-front (t = 0 is NW back edge W-N, t = 1 is SE front edge S-E)
  for (let i = 0; i < count; i++) {
    const t0 = i / count;
    const t1 = (i + 1) / count;

    const a0 = lerp(w, s, t0);
    const b0 = lerp(n, e, t0);
    const a1Base = lerp(w, s, t1);
    const b1Base = lerp(n, e, t1);
    const a1Peak = { x: a1Base.x, y: a1Base.y - toothHeight };
    const b1Peak = { x: b1Base.x, y: b1Base.y - toothHeight };

    // 1. Sloped roof face (sunlit top)
    tracePolygon(ctx, [a0, b0, b1Peak, a1Peak]);
    ctx.fillStyle = colors.top;
    ctx.fill();
    strokeIfEnabled(ctx, colors.outline);

    // 2. Vertical sawtooth riser / skylight face (SE shadowed)
    tracePolygon(ctx, [a1Peak, b1Peak, b1Base, a1Base]);
    ctx.fillStyle = colors.right;
    ctx.fill();
    strokeIfEnabled(ctx, colors.outline);

    // 3. SW sunlit triangular end cap
    tracePolygon(ctx, [a0, a1Peak, a1Base]);
    ctx.fillStyle = colors.left;
    ctx.fill();
    strokeIfEnabled(ctx, colors.outline);
  }

  ctx.restore();
}

/**
 * Draw an isometric tapered industrial smokestack/chimney centered at base (cx, cy).
 */
export function drawIsoTaperedChimney(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  baseRadius: number,
  topRadius: number,
  height: number,
  colors: IsoShadingColors
): void {
  ctx.save();

  const bRx = Math.max(1.5, baseRadius);
  const bRy = bRx * 0.5;
  const tRx = Math.max(1, topRadius);
  const tRy = tRx * 0.5;
  const topCy = cy - height;

  // Main frustum body (SW sunlit)
  ctx.beginPath();
  ctx.moveTo(cx - tRx, topCy);
  ctx.lineTo(cx - bRx, cy);
  traceEllipse(ctx, cx, cy, bRx, bRy, Math.PI, 0, true);
  ctx.lineTo(cx + tRx, topCy);
  ctx.closePath();
  ctx.fillStyle = colors.left;
  ctx.fill();

  // SE shadowed right side
  ctx.save();
  ctx.clip();
  ctx.fillStyle = colors.right;
  ctx.fillRect(cx + tRx * 0.1, topCy - tRy, bRx + 2, height + bRy * 2);
  ctx.restore();

  // Outer frustum outline
  ctx.beginPath();
  ctx.moveTo(cx - tRx, topCy);
  ctx.lineTo(cx - bRx, cy);
  traceEllipse(ctx, cx, cy, bRx, bRy, Math.PI, 0, true);
  ctx.lineTo(cx + tRx, topCy);
  strokeIfEnabled(ctx, colors.outline);

  // Top rim
  ctx.beginPath();
  traceEllipse(ctx, cx, topCy, tRx, tRy, 0, Math.PI * 2, false);
  ctx.closePath();
  ctx.fillStyle = colors.top;
  ctx.fill();
  strokeIfEnabled(ctx, colors.outline);

  // Dark inner flue opening
  if (tRx >= 2) {
    const flueRx = Math.max(1, tRx * 0.55);
    const flueRy = Math.max(0.5, tRy * 0.55);
    ctx.beginPath();
    traceEllipse(ctx, cx, topCy, flueRx, flueRy, 0, Math.PI * 2, false);
    ctx.closePath();
    ctx.fillStyle = SC2K_PALETTE.outline;
    ctx.fill();
  }

  ctx.restore();
}
