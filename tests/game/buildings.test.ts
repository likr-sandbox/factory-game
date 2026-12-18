import { describe, it, expect } from "vitest";
import {
  drawBelt, drawSplitter, drawFilterSplitter, drawUndergroundBelt,
  drawMiner, drawSmelter, drawAssembler, drawRecycler, drawSensor,
  drawHub, drawBuilding, drawBuildingSprite, getBuildingTextureKey,
  getVariantSpriteDimensions,
} from "../../src/game/sprites/buildings";
import type { Direction, BuildingType } from "../../src/sim/types";

class MockCanvas {
  public width: number; public height: number;
  constructor(w = 32, h = 32) { this.width = w; this.height = h; }
  getContext(id: string): MockCtx | null { return id === "2d" ? new MockCtx(this.width, this.height) : null; }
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
  constructor(w = 64, h = 64) { this.canvas = new MockCanvas(w, h); }
  private tx(x: number): number { return x * this.sx; }
  private ty(y: number): number { return y * this.sy; }
  private plot(x: number, y: number, c: string): void {
    const cx = Math.floor(x), cy = Math.floor(y);
    if (cx >= 0 && cx < this.canvas.width && cy >= 0 && cy < this.canvas.height) {
      this.pixels.set(`${cx},${cy}`, c);
    }
  }
  clearRect(x: number, y: number, w: number, h: number): void {
    const x0 = Math.floor(this.tx(x)), y0 = Math.floor(this.ty(y));
    const x1 = Math.ceil(this.tx(x + w)), y1 = Math.ceil(this.ty(y + h));
    for (let cy = y0; cy < y1; cy++) for (let cx = x0; cx < x1; cx++)
      if (cx >= 0 && cx < this.canvas.width && cy >= 0 && cy < this.canvas.height) this.pixels.delete(`${cx},${cy}`);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    const c = this.fillStyle;
    const x0 = Math.floor(this.tx(x)), y0 = Math.floor(this.ty(y));
    const x1 = Math.max(x0 + 1, Math.ceil(this.tx(x + w))), y1 = Math.max(y0 + 1, Math.ceil(this.ty(y + h)));
    for (let cy = y0; cy < y1; cy++)
      for (let cx = x0; cx < x1; cx++)
        this.plot(cx, cy, c);
  }
  strokeRect(x: number, y: number, w: number, h: number): void {
    const c = this.strokeStyle;
    const x0 = Math.floor(this.tx(x)), y0 = Math.floor(this.ty(y));
    const x1 = Math.floor(this.tx(x + w)), y1 = Math.floor(this.ty(y + h));
    for (let cx = x0; cx <= x1; cx++) { this.plot(cx, y0, c); this.plot(cx, y1, c); }
    for (let cy = y0; cy <= y1; cy++) { this.plot(x0, cy, c); this.plot(x1, cy, c); }
  }
  set fillStyle(c: string) { this.styles.push(c); }
  get fillStyle(): string { return this.styles[this.styles.length - 1] ?? "#000"; }
  set strokeStyle(c: string) { this.strokeStyles.push(c); }
  get strokeStyle(): string { return this.strokeStyles[this.strokeStyles.length - 1] ?? "#000"; }
  save() { this.scaleStack.push([this.sx, this.sy]); }
  restore() { const prev = this.scaleStack.pop(); if (prev) { this.sx = prev[0]; this.sy = prev[1]; } }
  translate() {} rotate() {} drawImage() {} clip() {}
  scale(sx: number, sy: number) { this.scaleCalls.push([sx, sy]); this.sx *= sx; this.sy *= sy; }
  beginPath() { this.pathPts = []; }
  closePath() {}
  moveTo(x: number, y: number) { this.pathPts.push({ x: this.tx(x), y: this.ty(y) }); }
  lineTo(x: number, y: number) { this.pathPts.push({ x: this.tx(x), y: this.ty(y) }); }
  quadraticCurveTo(_cx: number, _cy: number, x: number, y: number) { this.pathPts.push({ x: this.tx(x), y: this.ty(y) }); }
  bezierCurveTo(_c1x: number, _c1y: number, _c2x: number, _c2y: number, x: number, y: number) { this.pathPts.push({ x: this.tx(x), y: this.ty(y) }); }
  rect(x: number, y: number, w: number, h: number) {
    this.pathPts.push(
      { x: this.tx(x), y: this.ty(y) },
      { x: this.tx(x + w), y: this.ty(y) },
      { x: this.tx(x + w), y: this.ty(y + h) },
      { x: this.tx(x), y: this.ty(y + h) }
    );
  }
  arc(x: number, y: number, r: number) {
    const px = this.tx(x), py = this.ty(y), prx = r * this.sx, pry = r * this.sy;
    this.pathPts.push({ x: px - prx, y: py - pry }, { x: px + prx, y: py + pry });
    const x0 = Math.floor(px - prx), y0 = Math.floor(py - pry);
    const x1 = Math.max(x0 + 1, Math.ceil(px + prx)), y1 = Math.max(y0 + 1, Math.ceil(py + pry));
    for (let cy = y0; cy < y1; cy++) for (let cx = x0; cx < x1; cx++) this.plot(cx, cy, this.fillStyle);
  }
  ellipse(x: number, y: number, rx: number, ry: number) {
    const px = this.tx(x), py = this.ty(y), prx = rx * this.sx, pry = ry * this.sy;
    this.pathPts.push({ x: px - prx, y: py - pry }, { x: px + prx, y: py + pry });
    const x0 = Math.floor(px - prx), y0 = Math.floor(py - pry);
    const x1 = Math.max(x0 + 1, Math.ceil(px + prx)), y1 = Math.max(y0 + 1, Math.ceil(py + pry));
    for (let cy = y0; cy < y1; cy++) for (let cx = x0; cx < x1; cx++) this.plot(cx, cy, this.fillStyle);
  }
  fill() {
    if (this.pathPts.length === 0) return;
    const c = this.fillStyle;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of this.pathPts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      this.plot(p.x, p.y, c);
    }
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    this.plot(cx, cy, c);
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
  getPixelCoords() { return Array.from(this.pixels.keys()).map(k => { const [x,y]=k.split(",").map(Number); return {x:x??0,y:y??0}; }); }
  count() { return this.pixels.size; }
}

const mockDoc = { createElement: (t: string) => t === "canvas" ? new MockCanvas(32, 32) : {} };
(globalThis as unknown as { document?: unknown }).document = mockDoc as typeof mockDoc;

describe("Building Sprites", () => {
  it("getBuildingTextureKey generates unique keys with optional curve/mode variants and composite Wave 1 keys", () => {
    expect(getBuildingTextureKey("miner", "N", 0)).toBe("miner_N_0");
    expect(getBuildingTextureKey("hub", "W", 1)).toBe("hub_W_1");
    expect(getBuildingTextureKey("belt", "E", 2, "straight")).toBe("belt_E_2");
    expect(getBuildingTextureKey("belt", "E", 2, "curve_left")).toBe("belt_E_2_curve_left");
    expect(getBuildingTextureKey("belt", "E", 2, "curve_right")).toBe("belt_E_2_curve_right");
    expect(getBuildingTextureKey("underground_belt", "S", 0, "in")).toBe("underground_belt_S_0");
    expect(getBuildingTextureKey("underground_belt", "S", 0, "out")).toBe("underground_belt_S_0_out");

    // Standard explicit + faulted
    expect(getBuildingTextureKey("miner", "N", 0, undefined, undefined, false, "standard")).toBe("miner_N_0_ok");
    expect(getBuildingTextureKey("miner", "N", 0, undefined, undefined, true, "standard")).toBe("miner_N_0_faulted");
    expect(getBuildingTextureKey("underground_belt", "E", 1, undefined, "out", false)).toBe("underground_belt_E_1_out_ok");

    // Wave 1 non-standard directional variants
    expect(getBuildingTextureKey("miner", "E", 2, undefined, undefined, false, "strip_excavator")).toBe("miner__strip_excavator_E_2_ok");
    expect(getBuildingTextureKey("belt", "S", 3, "curve_left", undefined, false, "express_belt")).toBe("belt__express_belt_S_3_curve_left_ok");
    expect(getBuildingTextureKey("belt", "W", 1, "straight", undefined, true, "buffer_belt")).toBe("belt__buffer_belt_W_1_faulted");

    // Direction-invariant variants canonicalize to N
    expect(getBuildingTextureKey("coal_generator", "E", 2, undefined, undefined, false, "solar_array")).toBe("coal_generator__solar_array_N_2_ok");
    expect(getBuildingTextureKey("coal_generator", "S", 1, undefined, undefined, false, "steam_turbine")).toBe("coal_generator__steam_turbine_N_1_ok");
    expect(getBuildingTextureKey("coal_generator", "W", 3, undefined, undefined, true, "steam_turbine", { inland: true })).toBe("coal_generator__steam_turbine_N_3_inland_faulted");

    // Hub stage 0 preserves legacy key; stage >= 1 uses composite stage key
    expect(getBuildingTextureKey("hub", "E", 0, undefined, undefined, false, "standard", { hubStage: 0 })).toBe("hub_E_0_ok");
    expect(getBuildingTextureKey("hub", "E", 1, undefined, undefined, false, "standard", { hubStage: 2 })).toBe("hub__stage_2_N_1_ok");
  });

  it("getVariantSpriteDimensions returns 128x128 for hub and 2x2 variants, 64x64 for 1x1", () => {
    expect(getVariantSpriteDimensions("hub")).toEqual({ width: 128, height: 128 });
    expect(getVariantSpriteDimensions("miner", "strip_excavator")).toEqual({ width: 128, height: 128 });
    expect(getVariantSpriteDimensions("smelter", "arc_smelter")).toEqual({ width: 128, height: 128 });
    expect(getVariantSpriteDimensions("assembler", "press_assembler")).toEqual({ width: 128, height: 128 });
    expect(getVariantSpriteDimensions("coal_generator", "steam_turbine")).toEqual({ width: 128, height: 128 });
    expect(getVariantSpriteDimensions("miner", "deep_bore")).toEqual({ width: 64, height: 64 });
    expect(getVariantSpriteDimensions("coal_generator", "solar_array")).toEqual({ width: 64, height: 64 });
    expect(getVariantSpriteDimensions("belt", "express_belt")).toEqual({ width: 64, height: 64 });
  });

  it("drawBuildingSprite scales 0.25x for 2x2 variants in 32x32 preview", () => {
    const mini = new MockCtx(32, 32);
    drawBuildingSprite(mini as unknown as CanvasRenderingContext2D, "smelter", "E", 0, false, undefined, "arc_smelter");
    expect(mini.scaleCalls).toContainEqual([0.25, 0.25]);
    expect(mini.count()).toBeGreaterThan(20);
  });

  const buildings1x1: Array<{type: BuildingType; name: string}> = [
    {type:"miner",name:"Miner"},{type:"belt",name:"Belt"},{type:"splitter",name:"Splitter"},
    {type:"filter_splitter",name:"Filter Splitter"},{type:"underground_belt",name:"Underground Belt"},
    {type:"smelter",name:"Smelter"},{type:"assembler",name:"Assembler"},{type:"recycler",name:"Recycler"},
    {type:"sensor",name:"Sensor"},{type:"coal_generator",name:"Coal Generator"},
  ];
  const dirs: Direction[] = ["N","E","S","W"];

  for (const {type,name} of buildings1x1) {
    describe(`${name} (${type})`, () => {
      it(`renders in 64×64 isometric bounds for all directions`, () => {
        for (const dir of dirs) {
          const ctx = new MockCtx(64, 64);
          drawBuilding(ctx as unknown as CanvasRenderingContext2D, type, dir, 0, false);
          for (const {x,y} of ctx.getPixelCoords()) {
            expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(64);
            expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThan(64);
          }
          expect(ctx.count()).toBeGreaterThan(20);
        }
      });
      it(`renders with frame 0 and 1`, () => {
        const c0 = new MockCtx(64, 64), c1 = new MockCtx(64, 64);
        drawBuilding(c0 as unknown as CanvasRenderingContext2D, type, "E", 0, false);
        drawBuilding(c1 as unknown as CanvasRenderingContext2D, type, "E", 1, false);
        expect(c0.count()).toBeGreaterThan(0); expect(c1.count()).toBeGreaterThan(0);
      });
      it(`handles faulted=true`, () => {
        const ctx = new MockCtx(64, 64);
        expect(() => drawBuilding(ctx as unknown as CanvasRenderingContext2D, type, "E", 0, true)).not.toThrow();
        expect(ctx.count()).toBeGreaterThan(0);
      });
      it(`supports 32×32 scaled fallback for paletteBar`, () => {
        const ctx = new MockCtx(32, 32);
        expect(() => drawBuilding(ctx as unknown as CanvasRenderingContext2D, type, "E", 0, false)).not.toThrow();
        expect(ctx.scaleCalls).toContainEqual([0.5, 0.5]);
      });
    });
  }

  describe("drawBelt isometric coverage, 4-frame scroll & curves", () => {
    it("renders within 64×64 diamond bounds for all directions and 4 frames", () => {
      for (const dir of ["N", "E", "S", "W"] as Direction[]) {
        const frames = [0, 1, 2, 3].map((f) => {
          const ctx = new MockCtx(64, 64);
          drawBelt(ctx as unknown as CanvasRenderingContext2D, dir, f, false);
          expect(ctx.count()).toBeGreaterThan(100);
          return ctx.pixels;
        });
        expect(frames[0]).not.toEqual(frames[1]);
      }
    });
    it("distinguishes curve_left and curve_right from straight belts", () => {
      const straight = new MockCtx(64, 64);
      const left = new MockCtx(64, 64);
      const right = new MockCtx(64, 64);
      drawBelt(straight as unknown as CanvasRenderingContext2D, "E", 0, false, "straight");
      drawBelt(left as unknown as CanvasRenderingContext2D, "E", 0, false, "curve_left");
      drawBelt(right as unknown as CanvasRenderingContext2D, "E", 0, false, "curve_right");
      expect(left.pixels).not.toEqual(straight.pixels);
      expect(right.pixels).not.toEqual(straight.pixels);
      expect(left.pixels).not.toEqual(right.pixels);
    });
  });

  describe("drawUndergroundBelt direction and in/out modes", () => {
    it("renders within 64×64 and distinguishes 'in' tunnel vs 'out' ramp", () => {
      for (const dir of ["N", "E", "S", "W"] as Direction[]) {
        const cIn = new MockCtx(64, 64);
        const cOut = new MockCtx(64, 64);
        drawUndergroundBelt(cIn as unknown as CanvasRenderingContext2D, dir, 0, false, "in");
        drawUndergroundBelt(cOut as unknown as CanvasRenderingContext2D, dir, 0, false, "out");
        expect(cIn.count()).toBeGreaterThan(100);
        expect(cOut.count()).toBeGreaterThan(100);
        expect(cIn.pixels).not.toEqual(cOut.pixels);
      }
    });
  });

  describe("drawHub 128×128", () => {
    it("renders within 128×128 with coords > 64 and scales 0.25x in 32×32 preview", () => {
      const ctx = new MockCtx(128, 128);
      drawHub(ctx as unknown as CanvasRenderingContext2D, "E", 0, false);
      for (const {x,y} of ctx.getPixelCoords()) {
        expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(128);
        expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThan(128);
      }
      expect(ctx.getPixelCoords().some(p=>p.x>64||p.y>64)).toBe(true);
      expect(ctx.count()).toBeGreaterThan(500);

      const mini = new MockCtx(32, 32);
      drawBuilding(mini as unknown as CanvasRenderingContext2D, "hub", "E", 0, false);
      expect(mini.scaleCalls).toContainEqual([0.25, 0.25]);
    });
    it("handles faulted", () => {
      const ctx = new MockCtx(128, 128);
      expect(() => drawHub(ctx as unknown as CanvasRenderingContext2D, "E", 0, true)).not.toThrow();
      expect(ctx.count()).toBeGreaterThan(500);
    });
  });

  describe("drawBuilding dispatcher", () => {
    it("routes all types correctly", () => {
      const types: BuildingType[] = ["miner","belt","splitter","filter_splitter","underground_belt","smelter","assembler","recycler","sensor","coal_generator","hub"];
      for (const t of types) {
        const size = t === "hub" ? 128 : 64;
        const ctx = new MockCtx(size, size);
        expect(() => drawBuilding(ctx as unknown as CanvasRenderingContext2D, t, "E", 0, false)).not.toThrow();
        expect(ctx.count()).toBeGreaterThan(0);
      }
    });
    it("throws on invalid frame", () => {
      const ctx = new MockCtx(64, 64);
      expect(() => drawBuilding(ctx as unknown as CanvasRenderingContext2D, "smelter", "E", 2, false)).toThrow();
      expect(() => drawBuilding(ctx as unknown as CanvasRenderingContext2D, "belt", "E", 4, false)).toThrow();
    });
  });

  describe("Direction handling", () => {
    for (const t of ["miner","splitter","smelter"] as BuildingType[]) {
      it(`handles all directions for ${t}`, () => {
        for (const d of dirs) {
          const ctx = new MockCtx(64, 64);
          expect(() => drawBuilding(ctx as unknown as CanvasRenderingContext2D, t, d, 0, false)).not.toThrow();
          expect(ctx.count()).toBeGreaterThan(0);
        }
      });
    }
  });
});
