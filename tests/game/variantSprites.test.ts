import { describe, it, expect } from "vitest";
import type { BuildingType, BuildingVariantId, Direction } from "../../src/sim/types";
import {
  drawBuildingSprite,
  drawStripExcavator,
  drawArcSmelter,
  drawPressAssembler,
  drawSteamTurbine,
  drawDeepBore,
  drawRecuperativeKiln,
  drawCleanroomFab,
  drawSolarArray,
  drawExpressBelt,
  drawBufferBelt,
  drawWideRadar,
  drawRefiningSeparator,
  drawLongBridge,
  drawSplitter,
  drawFilterSplitter,
  drawHub,
  getVariantSpriteDimensions,
} from "../../src/game/sprites/buildings";
import { createBuildingIconCanvas } from "../../src/ui/iconHelpers";

class MockCanvas {
  public width: number;
  public height: number;
  public style: Record<string, string> = {};
  public attrs = new Map<string, string>();
  public lastCtx: MockCtx | null = null;
  constructor(w = 32, h = 32) {
    this.width = w;
    this.height = h;
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  getContext(id: string): MockCtx | null {
    if (id !== "2d") return null;
    this.lastCtx = new MockCtx(this.width, this.height, this);
    return this.lastCtx;
  }
}

class MockCtx {
  public canvas: MockCanvas;
  public pixels = new Map<string, string>();
  public scaleCalls: Array<[number, number]> = [];
  private styles: string[] = [];
  private strokeStyles: string[] = [];
  private pathPts: Array<{ x: number; y: number }> = [];
  private scaleStack: Array<[number, number]> = [];
  private sx = 1;
  private sy = 1;
  constructor(w = 64, h = 64, canvas?: MockCanvas) {
    this.canvas = canvas ?? new MockCanvas(w, h);
  }
  private tx(x: number): number {
    return x * this.sx;
  }
  private ty(y: number): number {
    return y * this.sy;
  }
  private plot(x: number, y: number, c: string): void {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    if (cx >= 0 && cx < this.canvas.width && cy >= 0 && cy < this.canvas.height) {
      this.pixels.set(`${cx},${cy}`, c);
    }
  }
  clearRect(x: number, y: number, w: number, h: number): void {
    const x0 = Math.floor(this.tx(x));
    const y0 = Math.floor(this.ty(y));
    const x1 = Math.ceil(this.tx(x + w));
    const y1 = Math.ceil(this.ty(y + h));
    for (let cy = y0; cy < y1; cy++) {
      for (let cx = x0; cx < x1; cx++) {
        if (cx >= 0 && cx < this.canvas.width && cy >= 0 && cy < this.canvas.height) {
          this.pixels.delete(`${cx},${cy}`);
        }
      }
    }
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    const c = this.fillStyle;
    const x0 = Math.floor(this.tx(x));
    const y0 = Math.floor(this.ty(y));
    const x1 = Math.max(x0 + 1, Math.ceil(this.tx(x + w)));
    const y1 = Math.max(y0 + 1, Math.ceil(this.ty(y + h)));
    for (let cy = y0; cy < y1; cy++) {
      for (let cx = x0; cx < x1; cx++) {
        this.plot(cx, cy, c);
      }
    }
  }
  strokeRect(x: number, y: number, w: number, h: number): void {
    const c = this.strokeStyle;
    const x0 = Math.floor(this.tx(x));
    const y0 = Math.floor(this.ty(y));
    const x1 = Math.floor(this.tx(x + w));
    const y1 = Math.floor(this.ty(y + h));
    for (let cx = x0; cx <= x1; cx++) {
      this.plot(cx, y0, c);
      this.plot(cx, y1, c);
    }
    for (let cy = y0; cy <= y1; cy++) {
      this.plot(x0, cy, c);
      this.plot(x1, cy, c);
    }
  }
  set fillStyle(c: string) {
    this.styles.push(c);
  }
  get fillStyle(): string {
    return this.styles[this.styles.length - 1] ?? "#000";
  }
  set strokeStyle(c: string) {
    this.strokeStyles.push(c);
  }
  get strokeStyle(): string {
    return this.strokeStyles[this.strokeStyles.length - 1] ?? "#000";
  }
  save() {
    this.scaleStack.push([this.sx, this.sy]);
  }
  restore() {
    const prev = this.scaleStack.pop();
    if (prev) {
      this.sx = prev[0];
      this.sy = prev[1];
    }
  }
  translate() {}
  rotate() {}
  drawImage() {}
  clip() {}
  scale(sx: number, sy: number) {
    this.scaleCalls.push([sx, sy]);
    this.sx *= sx;
    this.sy *= sy;
  }
  beginPath() {
    this.pathPts = [];
  }
  closePath() {}
  moveTo(x: number, y: number) {
    this.pathPts.push({ x: this.tx(x), y: this.ty(y) });
  }
  lineTo(x: number, y: number) {
    this.pathPts.push({ x: this.tx(x), y: this.ty(y) });
  }
  quadraticCurveTo(_cx: number, _cy: number, x: number, y: number) {
    this.pathPts.push({ x: this.tx(x), y: this.ty(y) });
  }
  bezierCurveTo(_c1x: number, _c1y: number, _c2x: number, _c2y: number, x: number, y: number) {
    this.pathPts.push({ x: this.tx(x), y: this.ty(y) });
  }
  rect(x: number, y: number, w: number, h: number) {
    this.pathPts.push(
      { x: this.tx(x), y: this.ty(y) },
      { x: this.tx(x + w), y: this.ty(y) },
      { x: this.tx(x + w), y: this.ty(y + h) },
      { x: this.tx(x), y: this.ty(y + h) }
    );
  }
  arc(x: number, y: number, r: number) {
    const px = this.tx(x);
    const py = this.ty(y);
    const prx = r * this.sx;
    const pry = r * this.sy;
    this.pathPts.push({ x: px - prx, y: py - pry }, { x: px + prx, y: py + pry });
    const x0 = Math.floor(px - prx);
    const y0 = Math.floor(py - pry);
    const x1 = Math.max(x0 + 1, Math.ceil(px + prx));
    const y1 = Math.max(y0 + 1, Math.ceil(py + pry));
    for (let cy = y0; cy < y1; cy++) {
      for (let cx = x0; cx < x1; cx++) {
        this.plot(cx, cy, this.fillStyle);
      }
    }
  }
  ellipse(x: number, y: number, rx: number, ry: number) {
    const px = this.tx(x);
    const py = this.ty(y);
    const prx = rx * this.sx;
    const pry = ry * this.sy;
    this.pathPts.push({ x: px - prx, y: py - pry }, { x: px + prx, y: py + pry });
    const x0 = Math.floor(px - prx);
    const y0 = Math.floor(py - pry);
    const x1 = Math.max(x0 + 1, Math.ceil(px + prx));
    const y1 = Math.max(y0 + 1, Math.ceil(py + pry));
    for (let cy = y0; cy < y1; cy++) {
      for (let cx = x0; cx < x1; cx++) {
        this.plot(cx, cy, this.fillStyle);
      }
    }
  }
  fill() {
    if (this.pathPts.length === 0) return;
    const c = this.fillStyle;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of this.pathPts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      this.plot(p.x, p.y, c);
    }
    this.plot((minX + maxX) / 2, (minY + maxY) / 2, c);
    for (let y = Math.floor(minY); y <= Math.floor(maxY); y++) {
      for (let x = Math.floor(minX); x <= Math.floor(maxX); x++) {
        this.plot(x, y, c);
      }
    }
  }
  stroke() {
    const c = this.strokeStyle;
    for (let i = 0; i < this.pathPts.length; i++) {
      const a = this.pathPts[i]!;
      this.plot(a.x, a.y, c);
      if (i > 0) {
        const prev = this.pathPts[i - 1]!;
        const steps = Math.max(1, Math.ceil(Math.hypot(a.x - prev.x, a.y - prev.y)));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          this.plot(prev.x + (a.x - prev.x) * t, prev.y + (a.y - prev.y) * t, c);
        }
      }
    }
  }
  lineWidth = 1;
  getPixelCoords() {
    return Array.from(this.pixels.keys()).map((k) => {
      const [x, y] = k.split(",").map(Number);
      return { x: x ?? 0, y: y ?? 0 };
    });
  }
  count() {
    return this.pixels.size;
  }
}

const mockDoc = {
  createElement: (tag: string) => (tag === "canvas" ? new MockCanvas(32, 32) : {}),
};

interface Wave1VariantSpec {
  type: BuildingType;
  variantId: BuildingVariantId;
  width: number;
  height: number;
  frames: number[];
}

const WAVE1_VARIANTS: readonly Wave1VariantSpec[] = [
  // 5 Standard variants
  { type: "miner", variantId: "standard", width: 64, height: 64, frames: [0, 1] },
  { type: "smelter", variantId: "standard", width: 64, height: 64, frames: [0, 1] },
  { type: "assembler", variantId: "standard", width: 64, height: 64, frames: [0, 1] },
  { type: "belt", variantId: "standard", width: 64, height: 64, frames: [0, 1, 2, 3] },
  { type: "coal_generator", variantId: "standard", width: 64, height: 64, frames: [0, 1] },
  // 4 Heavy 2x2 variants (128x128)
  { type: "miner", variantId: "strip_excavator", width: 128, height: 128, frames: [0, 1, 2, 3] },
  { type: "smelter", variantId: "arc_smelter", width: 128, height: 128, frames: [0, 1, 2, 3] },
  { type: "assembler", variantId: "press_assembler", width: 128, height: 128, frames: [0, 1, 2, 3] },
  { type: "coal_generator", variantId: "steam_turbine", width: 128, height: 128, frames: [0, 1, 2, 3] },
  // 6 Precision & Logistics 1x1 variants (64x64)
  { type: "miner", variantId: "deep_bore", width: 64, height: 64, frames: [0, 1, 2, 3] },
  { type: "smelter", variantId: "recuperative_kiln", width: 64, height: 64, frames: [0, 1, 2, 3] },
  { type: "assembler", variantId: "cleanroom_fab", width: 64, height: 64, frames: [0, 1, 2, 3] },
  { type: "coal_generator", variantId: "solar_array", width: 64, height: 64, frames: [0, 1, 2, 3] },
  { type: "belt", variantId: "express_belt", width: 64, height: 64, frames: [0, 1, 2, 3] },
  { type: "belt", variantId: "buffer_belt", width: 64, height: 64, frames: [0, 1, 2, 3] },
];

const DIRECTIONS: readonly Direction[] = ["N", "E", "S", "W"];

describe("Wave 1 Variant Sprites (15 variants)", () => {
  it("covers all 15 Wave 1 variants with matching sprite dimensions", () => {
    expect(WAVE1_VARIANTS).toHaveLength(15);
    for (const spec of WAVE1_VARIANTS) {
      expect(getVariantSpriteDimensions(spec.type, spec.variantId)).toEqual({
        width: spec.width,
        height: spec.height,
      });
    }
  });

  for (const spec of WAVE1_VARIANTS) {
    describe(`${spec.type}:${spec.variantId} (${spec.width}×${spec.height})`, () => {
      it("renders non-empty pixels within bounds across all 4 directions", () => {
        for (const dir of DIRECTIONS) {
          const ctx = new MockCtx(spec.width, spec.height);
          drawBuildingSprite(
            ctx as unknown as CanvasRenderingContext2D,
            spec.type,
            dir,
            0,
            false,
            undefined,
            spec.variantId
          );
          expect(ctx.count()).toBeGreaterThan(spec.width === 128 ? 500 : 100);
          for (const { x, y } of ctx.getPixelCoords()) {
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThan(spec.width);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(y).toBeLessThan(spec.height);
          }
          if (spec.width === 128) {
            expect(ctx.getPixelCoords().some((p) => p.x > 64 || p.y > 64)).toBe(true);
          }
        }
      });

      it("distinguishes animation frames and faulted state", () => {
        const frameMaps = spec.frames.map((frame) => {
          const ctx = new MockCtx(spec.width, spec.height);
          drawBuildingSprite(
            ctx as unknown as CanvasRenderingContext2D,
            spec.type,
            "E",
            frame,
            false,
            undefined,
            spec.variantId
          );
          return ctx.pixels;
        });
        expect(frameMaps[0]).not.toEqual(frameMaps[1]);
        if (spec.frames.length === 4) {
          // Verify all 4 frames are mutually distinct
          const serialized = frameMaps.map((m) =>
            JSON.stringify(Array.from(m.entries()).sort())
          );
          expect(new Set(serialized).size).toBe(4);
        }

        const faultCtx = new MockCtx(spec.width, spec.height);
        drawBuildingSprite(
          faultCtx as unknown as CanvasRenderingContext2D,
          spec.type,
          "E",
          0,
          true,
          undefined,
          spec.variantId
        );
        expect(faultCtx.pixels).not.toEqual(frameMaps[0]);
      });

      it("renders 32×32 palette icon via createBuildingIconCanvas", () => {
        const canvas = createBuildingIconCanvas(
          mockDoc as unknown as Document,
          spec.type,
          "E",
          32,
          spec.variantId
        ) as unknown as MockCanvas;
        expect(canvas.width).toBe(32);
        expect(canvas.height).toBe(32);
        expect(canvas.getAttribute("data-variant-id")).toBe(spec.variantId);
        expect(canvas.lastCtx?.count()).toBeGreaterThan(15);
        const expectedScale = spec.width === 128 ? 0.25 : 0.5;
        expect(canvas.lastCtx?.scaleCalls).toContainEqual([expectedScale, expectedScale]);
      });
    });
  }

  it("renders distinct 32×32 icons for non-standard variants compared to standard", () => {
    const pairs: Array<[BuildingType, BuildingVariantId]> = [
      ["miner", "strip_excavator"],
      ["miner", "deep_bore"],
      ["smelter", "arc_smelter"],
      ["smelter", "recuperative_kiln"],
      ["assembler", "press_assembler"],
      ["assembler", "cleanroom_fab"],
      ["belt", "express_belt"],
      ["belt", "buffer_belt"],
      ["coal_generator", "steam_turbine"],
      ["coal_generator", "solar_array"],
    ];
    for (const [type, variantId] of pairs) {
      const stdCanvas = createBuildingIconCanvas(
        mockDoc as unknown as Document,
        type,
        "E",
        32,
        "standard"
      ) as unknown as MockCanvas;
      const varCanvas = createBuildingIconCanvas(
        mockDoc as unknown as Document,
        type,
        "E",
        32,
        variantId
      ) as unknown as MockCanvas;
      expect(varCanvas.lastCtx?.pixels).not.toEqual(stdCanvas.lastCtx?.pixels);
    }
  });

  it("distinguishes steam_turbine lakeside (cooling tower) vs inland (dry radiator) sprites", () => {
    for (const frame of [0, 1, 2, 3]) {
      const lakeside = new MockCtx(128, 128);
      const inland = new MockCtx(128, 128);
      drawSteamTurbine(lakeside as unknown as CanvasRenderingContext2D, "N", frame, false, false);
      drawSteamTurbine(inland as unknown as CanvasRenderingContext2D, "N", frame, false, true);
      expect(lakeside.count()).toBeGreaterThan(800);
      expect(inland.count()).toBeGreaterThan(800);
      expect(lakeside.pixels).not.toEqual(inland.pixels);
    }
  });

  it("renders straight, curve_left, and curve_right distinctly for express_belt and buffer_belt", () => {
    for (const drawFn of [drawExpressBelt, drawBufferBelt]) {
      const straight = new MockCtx(64, 64);
      const left = new MockCtx(64, 64);
      const right = new MockCtx(64, 64);
      drawFn(straight as unknown as CanvasRenderingContext2D, "E", 0, false, "straight");
      drawFn(left as unknown as CanvasRenderingContext2D, "E", 0, false, "curve_left");
      drawFn(right as unknown as CanvasRenderingContext2D, "E", 0, false, "curve_right");
      expect(left.pixels).not.toEqual(straight.pixels);
      expect(right.pixels).not.toEqual(straight.pixels);
      expect(left.pixels).not.toEqual(right.pixels);
    }
  });

  it("validates 4-frame bounds for direct Wave 1 sprite drawers", () => {
    const ctx64 = new MockCtx(64, 64);
    const ctx128 = new MockCtx(128, 128);
    expect(() => drawStripExcavator(ctx128 as unknown as CanvasRenderingContext2D, "E", 4, false)).toThrow();
    expect(() => drawArcSmelter(ctx128 as unknown as CanvasRenderingContext2D, "E", -1, false)).toThrow();
    expect(() => drawPressAssembler(ctx128 as unknown as CanvasRenderingContext2D, "E", 4, false)).toThrow();
    expect(() => drawSteamTurbine(ctx128 as unknown as CanvasRenderingContext2D, "N", 4, false)).toThrow();
    expect(() => drawDeepBore(ctx64 as unknown as CanvasRenderingContext2D, "E", 4, false)).toThrow();
    expect(() => drawRecuperativeKiln(ctx64 as unknown as CanvasRenderingContext2D, "E", 4, false)).toThrow();
    expect(() => drawCleanroomFab(ctx64 as unknown as CanvasRenderingContext2D, "E", 4, false)).toThrow();
    expect(() => drawSolarArray(ctx64 as unknown as CanvasRenderingContext2D, "N", 4, false)).toThrow();
    expect(() => drawExpressBelt(ctx64 as unknown as CanvasRenderingContext2D, "E", 4, false)).toThrow();
    expect(() => drawBufferBelt(ctx64 as unknown as CanvasRenderingContext2D, "E", 4, false)).toThrow();
  });
});

describe("Wave 2 Variant Sprites, 4f Splitters & 5-Stage Hub", () => {
  it("renders wide_radar (64×64, 4f), refining_separator (64×64, 4f), and long_bridge (64×64, 2f in/out) within bounds", () => {
    const fourFrameVariants: Array<{
      type: BuildingType;
      variantId: BuildingVariantId;
    }> = [
      { type: "sensor", variantId: "wide_radar" },
      { type: "recycler", variantId: "refining_separator" },
    ];

    for (const spec of fourFrameVariants) {
      expect(getVariantSpriteDimensions(spec.type, spec.variantId)).toEqual({
        width: 64,
        height: 64,
      });

      const frameMaps = [0, 1, 2, 3].map((frame) => {
        const ctx = new MockCtx(64, 64);
        drawBuildingSprite(
          ctx as unknown as CanvasRenderingContext2D,
          spec.type,
          "E",
          frame,
          false,
          undefined,
          spec.variantId
        );
        expect(ctx.count()).toBeGreaterThan(100);
        for (const { x, y } of ctx.getPixelCoords()) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThan(64);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThan(64);
        }
        return JSON.stringify(Array.from(ctx.pixels.entries()).sort());
      });
      expect(new Set(frameMaps).size).toBe(4);

      const faultCtx = new MockCtx(64, 64);
      drawBuildingSprite(
        faultCtx as unknown as CanvasRenderingContext2D,
        spec.type,
        "E",
        0,
        true,
        undefined,
        spec.variantId
      );
      expect(JSON.stringify(Array.from(faultCtx.pixels.entries()).sort())).not.toBe(frameMaps[0]);

      const icon = createBuildingIconCanvas(
        mockDoc as unknown as Document,
        spec.type,
        "E",
        32,
        spec.variantId
      ) as unknown as MockCanvas;
      expect(icon.width).toBe(32);
      expect(icon.height).toBe(32);
      expect(icon.getAttribute("data-variant-id")).toBe(spec.variantId);
      expect(icon.lastCtx?.count()).toBeGreaterThan(15);
    }

    // long_bridge: 4 dirs x in/out x 2f x fault
    for (const dir of DIRECTIONS) {
      const in0 = new MockCtx(64, 64);
      const in1 = new MockCtx(64, 64);
      const out0 = new MockCtx(64, 64);
      drawLongBridge(in0 as unknown as CanvasRenderingContext2D, dir, 0, false, "in");
      drawLongBridge(in1 as unknown as CanvasRenderingContext2D, dir, 1, false, "in");
      drawLongBridge(out0 as unknown as CanvasRenderingContext2D, dir, 0, false, "out");
      expect(in0.count()).toBeGreaterThan(100);
      expect(out0.count()).toBeGreaterThan(100);
      expect(in0.pixels).not.toEqual(in1.pixels);
      expect(in0.pixels).not.toEqual(out0.pixels);
    }

    const lbIcon = createBuildingIconCanvas(
      mockDoc as unknown as Document,
      "underground_belt",
      "E",
      32,
      "long_bridge"
    ) as unknown as MockCanvas;
    expect(lbIcon.getAttribute("data-variant-id")).toBe("long_bridge");
    expect(lbIcon.lastCtx?.count()).toBeGreaterThan(15);

    const ctx64 = new MockCtx(64, 64);
    expect(() => drawWideRadar(ctx64 as unknown as CanvasRenderingContext2D, "E", 4, false)).toThrow();
    expect(() => drawRefiningSeparator(ctx64 as unknown as CanvasRenderingContext2D, "E", 4, false)).toThrow();
    expect(() => drawLongBridge(ctx64 as unknown as CanvasRenderingContext2D, "E", 2, false, "in")).toThrow();
  });

  it("upgrades splitter and filter_splitter to 4 distinct animation frames", () => {
    for (const drawFn of [drawSplitter, drawFilterSplitter]) {
      const frames = [0, 1, 2, 3].map((f) => {
        const ctx = new MockCtx(64, 64);
        drawFn(ctx as unknown as CanvasRenderingContext2D, "E", f, false);
        expect(ctx.count()).toBeGreaterThan(100);
        return JSON.stringify(Array.from(ctx.pixels.entries()).sort());
      });
      expect(new Set(frames).size).toBe(4);
      const ctx64 = new MockCtx(64, 64);
      expect(() => drawFn(ctx64 as unknown as CanvasRenderingContext2D, "E", 4, false)).toThrow();
    }
  });

  it("renders 5 distinct 128×128 Hub evolution stages (0..4) within bounds and 32×32 icons", () => {
    const stageSignatures: string[] = [];
    for (const stage of [0, 1, 2, 3, 4]) {
      const ctx0 = new MockCtx(128, 128);
      const ctx1 = new MockCtx(128, 128);
      drawHub(ctx0 as unknown as CanvasRenderingContext2D, "N", 0, false, stage);
      drawHub(ctx1 as unknown as CanvasRenderingContext2D, "N", 1, false, stage);

      expect(ctx0.count()).toBeGreaterThan(500);
      for (const { x, y } of ctx0.getPixelCoords()) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThan(128);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThan(128);
      }
      expect(ctx0.pixels).not.toEqual(ctx1.pixels);
      stageSignatures.push(JSON.stringify(Array.from(ctx0.pixels.entries()).sort()));

      const mini = createBuildingIconCanvas(
        mockDoc as unknown as Document,
        "hub",
        "N",
        32,
        "standard",
        { hubStage: stage }
      ) as unknown as MockCanvas;
      expect(mini.lastCtx?.scaleCalls).toContainEqual([0.25, 0.25]);
      expect(mini.lastCtx?.count()).toBeGreaterThan(20);
    }
    expect(new Set(stageSignatures).size).toBe(5);

    const ctx128 = new MockCtx(128, 128);
    expect(() => drawHub(ctx128 as unknown as CanvasRenderingContext2D, "N", 0, false, 5)).toThrow();
  });
});
