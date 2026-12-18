// Tests for procedural texture registration
import { describe, it, expect, vi } from "vitest";
import type { Scene, Textures } from "phaser";
import type { MaterialId } from "../../src/sim/types";
import {
  registerAllTextures,
  getExpectedTerrainKeys,
  getExpectedEdgeKeys,
  getExpectedDepositKeys,
  getExpectedBuildingKeys,
  getExpectedItemKeys,
  getAllExpectedTextureKeys,
  getExpectedTextureCount,
  ITEM_SHADOW_TEXTURE_KEY,
} from "../../src/game/textures";

// Simple mock canvas texture
class MockCanvas {
  key: string;
  width: number;
  height: number;
  private ctx: any;

  constructor(key: string, width: number, height: number) {
    this.key = key;
    this.width = width;
    this.height = height;
    // Create context with reference to this canvas - include all common CanvasRenderingContext2D methods
    this.ctx = {
      fillStyle: "",
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      quadraticCurveTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      strokeRect: vi.fn(),
      lineWidth: 1,
      font: "",
      fillText: vi.fn(),
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      setTransform: vi.fn(),
      transform: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      measureText: vi.fn().mockReturnValue({ width: 0 }),
      drawImage: vi.fn(),
      getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4 * 32 * 32) }),
      putImageData: vi.fn(),
      canvas: { width, height },
    };
  }

  getContext(): any {
    return this.ctx;
  }

  refresh(): void {}
}

// Mock document.createElement for offscreen canvas usage
vi.stubGlobal("document", {
  createElement: vi.fn().mockReturnValue({
    width: 32,
    height: 32,
    getContext: vi.fn().mockReturnValue({
      fillStyle: "",
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      quadraticCurveTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      strokeRect: vi.fn(),
      lineWidth: 1,
      font: "",
      fillText: vi.fn(),
      clearRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      setTransform: vi.fn(),
      transform: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      measureText: vi.fn().mockReturnValue({ width: 0 }),
      drawImage: vi.fn(),
      getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4 * 32 * 32) }),
      putImageData: vi.fn(),
      canvas: { width: 32, height: 32 },
    }),
  }),
});

// Mock texture manager that tracks created canvases
class TestTextureManager {
  canvases = new Map<string, MockCanvas>();

  createCanvas(key: string, width: number, height: number): MockCanvas | null {
    const canvas = new MockCanvas(key, width, height);
    this.canvases.set(key, canvas);
    return canvas;
  }

  has(key: string): boolean {
    return this.canvases.has(key);
  }

  get(key: string): MockCanvas | undefined {
    return this.canvases.get(key);
  }
}

function createMockScene(): Scene {
  const texMgr = new TestTextureManager();
  return {
    textures: texMgr as unknown as Textures.TextureManager,
  } as unknown as Scene;
}

function getCreatedCanvases(scene: Scene): Map<string, MockCanvas> {
  return (scene.textures as unknown as TestTextureManager).canvases;
}

describe("Texture Registration", () => {
  it("should register all expected textures", () => {
    const scene = createMockScene();
    registerAllTextures(scene);

    const canvases = getCreatedCanvases(scene);
    const expectedKeys = getAllExpectedTextureKeys();

    expect(canvases.size).toBe(expectedKeys.length);

    for (const key of expectedKeys) {
      expect(canvases.has(key)).toBe(true);
    }
  });

  it("should create isometric canvases: 64×32 grass/deposit, 64×48 water/rock/edge, 64×64 1×1 building, 128×128 hub & 2×2 variants, 16×16 item, 16×8 item_shadow", () => {
    const scene = createMockScene();
    registerAllTextures(scene);

    const canvases = getCreatedCanvases(scene);
    const is128x128Key = (key: string): boolean =>
      key.includes("hub") ||
      key.includes("__strip_excavator_") ||
      key.includes("__arc_smelter_") ||
      key.includes("__press_assembler_") ||
      key.includes("__steam_turbine_");

    let count128 = 0;
    for (const [key, canvas] of canvases.entries()) {
      if (is128x128Key(key)) {
        expect(canvas.width).toBe(128);
        expect(canvas.height).toBe(128);
        count128++;
      } else if (key === ITEM_SHADOW_TEXTURE_KEY) {
        expect(canvas.width).toBe(16);
        expect(canvas.height).toBe(8);
      } else if (key.startsWith("item_")) {
        expect(canvas.width).toBe(16);
        expect(canvas.height).toBe(16);
      } else if (key.startsWith("terrain:grass:") || key.startsWith("deposit:")) {
        expect(canvas.width).toBe(64);
        expect(canvas.height).toBe(32);
      } else if (key.startsWith("terrain:") || key.startsWith("edge:")) {
        expect(canvas.width).toBe(64);
        expect(canvas.height).toBe(48);
      } else {
        expect(canvas.width).toBe(64);
        expect(canvas.height).toBe(64);
      }
    }
    // 32 hub (16 stage 0 + 16 stages 1..4) + 112 Wave 1 2×2 variants = 144
    expect(count128).toBe(144);
  });

  describe("Terrain textures", () => {
    it("should register all terrain variants", () => {
      const scene = createMockScene();
      registerAllTextures(scene);

      const canvases = getCreatedCanvases(scene);
      const terrainKeys = getExpectedTerrainKeys();

      // 5 grass + 4 rock + 3 water = 12
      expect(terrainKeys).toHaveLength(12);
      
      // Check all grass variants (0-4)
      for (let v = 0; v < 5; v++) {
        expect(terrainKeys).toContain(`terrain:grass:seed:${v}`);
        expect(canvases.has(`terrain:grass:seed:${v}`)).toBe(true);
      }
      
      // Check all rock variants (0-3)
      for (let v = 0; v < 4; v++) {
        expect(terrainKeys).toContain(`terrain:rock:seed:${v}`);
        expect(canvases.has(`terrain:rock:seed:${v}`)).toBe(true);
      }
      
      // Check all water variants (0-2)
      for (let v = 0; v < 3; v++) {
        expect(terrainKeys).toContain(`terrain:water:seed:${v}`);
        expect(canvases.has(`terrain:water:seed:${v}`)).toBe(true);
      }
    });
  });

  describe("Edge textures", () => {
    it("should register all edge overlay masks for water and rock", () => {
      const scene = createMockScene();
      registerAllTextures(scene);

      const canvases = getCreatedCanvases(scene);
      const edgeKeys = getExpectedEdgeKeys();

      // 15 water edges + 15 rock edges = 30
      expect(edgeKeys).toHaveLength(30);

      // Check all water edge masks (1-15)
      for (let mask = 1; mask <= 15; mask++) {
        const key = `edge:water:mask:${mask}`;
        expect(edgeKeys).toContain(key);
        expect(canvases.has(key)).toBe(true);
      }

      // Check all rock edge masks (1-15)
      for (let mask = 1; mask <= 15; mask++) {
        const key = `edge:rock:mask:${mask}`;
        expect(edgeKeys).toContain(key);
        expect(canvases.has(key)).toBe(true);
      }
    });
  });

  describe("Deposit textures", () => {
    it("should register all 4 stages for each deposit type", () => {
      const scene = createMockScene();
      registerAllTextures(scene);

      const canvases = getCreatedCanvases(scene);
      const depositKeys = getExpectedDepositKeys();

      // 4 deposits × 4 stages = 16
      expect(depositKeys).toHaveLength(16);

      const deposits: MaterialId[] = ["iron_ore", "copper_ore", "coal", "silica_sand"];
      const stages = ["rich", "medium", "low", "depleted"];

      for (const deposit of deposits) {
        for (const stage of stages) {
          const key = `deposit:${deposit}:seed:0:stage:${stage}`;
          expect(depositKeys).toContain(key);
          expect(canvases.has(key)).toBe(true);
        }
      }
    });
  });

  describe("Building textures", () => {
    it("should register all standard and Wave 1 building types × directions × frames × fault states without duplicates", () => {
      const scene = createMockScene();
      registerAllTextures(scene);

      const canvases = getCreatedCanvases(scene);
      const buildingKeys = getExpectedBuildingKeys();

      // 304 legacy standard (incl. 4f splitters) + 408 Wave 1 variants + 112 Wave 2 & Hub stages = 824
      expect(buildingKeys).toHaveLength(824);
      expect(new Set(buildingKeys).size).toBe(824);

      // Sample check: miner in all combinations
      for (const dir of ["N", "E", "S", "W"] as const) {
        for (const frame of [0, 1]) {
          for (const faulted of ["ok", "faulted"]) {
            const key = `miner_${dir}_${frame}_${faulted}`;
            expect(canvases.has(key)).toBe(true);
          }
        }
      }

      // 4-frame belt scroll & curved variants + underground "out" variant
      expect(canvases.has("belt_E_3_ok")).toBe(true);
      expect(canvases.has("belt_E_0_curve_left_ok")).toBe(true);
      expect(canvases.has("belt_E_0_curve_right_ok")).toBe(true);
      expect(canvases.has("underground_belt_E_0_out_ok")).toBe(true);

      // Wave 1 128×128 heavy variants & 64×64 precision/logistics variants
      expect(canvases.has("miner__strip_excavator_E_3_ok")).toBe(true);
      expect(canvases.has("miner__deep_bore_N_2_faulted")).toBe(true);
      expect(canvases.has("smelter__arc_smelter_S_1_ok")).toBe(true);
      expect(canvases.has("smelter__recuperative_kiln_W_3_ok")).toBe(true);
      expect(canvases.has("assembler__press_assembler_N_2_ok")).toBe(true);
      expect(canvases.has("assembler__cleanroom_fab_E_1_ok")).toBe(true);
      expect(canvases.has("belt__express_belt_E_2_curve_left_ok")).toBe(true);
      expect(canvases.has("belt__buffer_belt_S_3_curve_right_ok")).toBe(true);
      expect(canvases.has("coal_generator__steam_turbine_N_0_ok")).toBe(true);
      expect(canvases.has("coal_generator__steam_turbine_N_3_inland_faulted")).toBe(true);
      expect(canvases.has("coal_generator__solar_array_N_2_ok")).toBe(true);

      // Wave 2 variants, 4f splitters & 5-stage Hub
      expect(canvases.has("splitter_E_2_ok")).toBe(true);
      expect(canvases.has("splitter_W_3_faulted")).toBe(true);
      expect(canvases.has("filter_splitter_N_2_ok")).toBe(true);
      expect(canvases.has("filter_splitter_S_3_faulted")).toBe(true);
      expect(canvases.has("underground_belt__long_bridge_E_0_ok")).toBe(true);
      expect(canvases.has("underground_belt__long_bridge_E_1_out_faulted")).toBe(true);
      expect(canvases.has("sensor__wide_radar_N_3_ok")).toBe(true);
      expect(canvases.has("recycler__refining_separator_W_2_ok")).toBe(true);
      for (const stage of [1, 2, 3, 4]) {
        expect(canvases.has(`hub__stage_${stage}_N_0_ok`)).toBe(true);
        expect(canvases.has(`hub__stage_${stage}_N_1_faulted`)).toBe(true);
      }
    });
  });

  describe("Item textures", () => {
    it("should register all 14 material items", () => {
      const scene = createMockScene();
      registerAllTextures(scene);

      const canvases = getCreatedCanvases(scene);
      const itemKeys = getExpectedItemKeys();

      expect(itemKeys).toHaveLength(14);

      const expectedItems = [
        "iron_ore",
        "copper_ore",
        "coal",
        "silica_sand",
        "iron_plate",
        "copper_plate",
        "iron_gear",
        "copper_wire",
        "steel_plate",
        "silicon_wafer",
        "circuit_board",
        "microchip",
        "automation_module",
        "slag",
      ];

      for (const material of expectedItems) {
        const key = `item_${material}`;
        expect(itemKeys).toContain(key);
        expect(canvases.has(key)).toBe(true);
      }
    });

    it("should register 16x8 procedural elliptical item_shadow texture", () => {
      const scene = createMockScene();
      registerAllTextures(scene);

      const canvases = getCreatedCanvases(scene);
      expect(ITEM_SHADOW_TEXTURE_KEY).toBe("item_shadow");
      const shadowCanvas = canvases.get(ITEM_SHADOW_TEXTURE_KEY);
      expect(shadowCanvas).toBeDefined();
      expect(shadowCanvas?.width).toBe(16);
      expect(shadowCanvas?.height).toBe(8);
      expect(shadowCanvas?.getContext().fillRect).toHaveBeenCalled();
    });
  });

  describe("Texture count helpers", () => {
    it("should calculate correct total count with zero duplicates", () => {
      const allKeys = getAllExpectedTextureKeys();
      const count = getExpectedTextureCount();
      // 12 terrain (5+4+3) + 30 edge (15+15) + 16 deposit (4×4) + 824 building (304 standard + 408 Wave 1 + 112 Wave 2) + 14 item + 1 item_shadow = 897
      expect(count).toBe(897);
      expect(new Set(allKeys).size).toBe(897);
    });

    it("should return correct counts per category", () => {
      expect(getExpectedTerrainKeys()).toHaveLength(12);
      expect(getExpectedEdgeKeys()).toHaveLength(30);
      expect(getExpectedDepositKeys()).toHaveLength(16);
      expect(getExpectedBuildingKeys()).toHaveLength(824);
      expect(getExpectedItemKeys()).toHaveLength(14);
    });

    it("should register all 897 procedural textures quickly (< 150 ms with plain 2D contexts)", () => {
      const noop = (): void => {};
      const plainScene = {
        textures: {
          createCanvas: (_key: string, width: number, height: number) => {
            const ctx = {
              fillStyle: "",
              strokeStyle: "",
              lineWidth: 1,
              fillRect: noop,
              strokeRect: noop,
              clearRect: noop,
              beginPath: noop,
              moveTo: noop,
              lineTo: noop,
              closePath: noop,
              fill: noop,
              stroke: noop,
              arc: noop,
              ellipse: noop,
              rect: noop,
              save: noop,
              restore: noop,
              clip: noop,
              scale: noop,
              translate: noop,
              rotate: noop,
              canvas: { width, height },
            };
            return { getContext: () => ctx, refresh: noop };
          },
        },
      } as unknown as Scene;

      const t0 = performance.now();
      registerAllTextures(plainScene);
      const elapsedMs = performance.now() - t0;
      // Strict < 150 ms locally; allow headroom on contended shared CI runners
      const isCi = Boolean(
        (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.CI
      );
      const maxInitMs = isCi ? 400 : 150;
      expect(elapsedMs).toBeLessThan(maxInitMs);
    });
  });
});
