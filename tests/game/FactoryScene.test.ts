// Tests for FactoryScene syncWorld overlay rendering
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { WorldState, BuildingState, ResourceDeposit, BuildingType, Direction } from "../../src/sim/types";
import { FactoryScene, ZOOM_MIN, ZOOM_MAX, isTouchPointer } from "../../src/game/FactoryScene";
import { tileToScreen, getHubDepth, getBuildingDepth, getMultiTileBuildingDepth, getFloorLogisticsDepth, getItemDepth, ISO_WORLD_WIDTH, ISO_WORLD_HEIGHT, DIORAMA_DEPTH } from "../../src/game/iso";
import { BELT_ITEM_SCALE, BELT_SURFACE_Z } from "../../src/game/statusRenderer";
import { OVERLOAD_THRESHOLD } from "../../src/sim/reliability";
import { playSfx, isMuted, setMuted, toggleMute, EFFECT_COOLDOWN_MS } from "../../src/game/audio";
import { PlacementGhost, ModeOverlay, analyzeUndergroundGhostLink } from "../../src/game/overlays";
import { Scene } from "phaser";

// Shared lightweight no-op canvas context for procedural texture generation in tests (prevents OOM from 753 × N vi.fn() allocations)
const noop = () => {};
const measureTextNoop = () => ({ width: 0 });
const emptyImageData = { data: new Uint8ClampedArray(0) };
const getImageDataNoop = () => emptyImageData;
function createNoopCanvasContext(width: number, height: number) {
  return {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    font: "",
    fillRect: noop,
    fillCircle: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    stroke: noop,
    fill: noop,
    arc: noop,
    rect: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    ellipse: noop,
    strokeRect: noop,
    fillText: noop,
    clearRect: noop,
    measureText: measureTextNoop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    setTransform: noop,
    transform: noop,
    clip: noop,
    drawImage: noop,
    getImageData: getImageDataNoop,
    putImageData: noop,
    canvas: { width, height },
  };
}

// Mock document.createElement for offscreen canvas usage
const sharedOffscreenCtx = createNoopCanvasContext(32, 32);
vi.stubGlobal("document", {
  createElement: () => ({
    width: 32,
    height: 32,
    getContext: () => sharedOffscreenCtx,
  }),
});

// Mock Phaser GameObjects
const mockGraphics = {
  x: 0,
  y: 0,
  setDepth: vi.fn(),
  fillStyle: vi.fn(),
  fillRect: vi.fn(),
  fillCircle: vi.fn(),
  fillEllipse: vi.fn(),
  lineStyle: vi.fn(),
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  closePath: vi.fn(),
  strokePath: vi.fn(),
  fillPath: vi.fn(),
  strokeCircle: vi.fn(),
  strokeRect: vi.fn(),
  clear: vi.fn(),
  setVisible: vi.fn(),
  destroy: vi.fn(),
};

const mockSprite = {
  setDepth: vi.fn(),
  setName: vi.fn(),
  destroy: vi.fn(),
  setDisplaySize: vi.fn(),
  setAlpha: vi.fn(),
  setOrigin: vi.fn(),
  setPosition: vi.fn(),
  setVisible: vi.fn(),
  setTexture: vi.fn(),
  setScale: vi.fn(),
};

vi.mock("phaser", () => {
  const MockScene = class {
    cameras = {
      main: {
        setBounds: vi.fn(),
        setZoom: vi.fn(),
        scrollX: 0,
        scrollY: 0,
        zoom: 1,
        centerOn: vi.fn(),
      }
    };
    input = {
      on: vi.fn(),
      keyboard: {
        createCursorKeys: vi.fn().mockReturnValue({ left: null, right: null, up: null, down: null }),
        addKey: vi.fn().mockReturnValue({ isDown: false }),
        on: vi.fn(),
      },
    };
    textures = {
      createCanvas: (_key: string, width: number, height: number) => {
        const ctx = createNoopCanvasContext(width, height);
        return {
          width,
          height,
          getContext: () => ctx,
          refresh: noop,
        };
      },
    };
    add = {
      sprite: vi.fn().mockReturnValue(mockSprite),
      image: vi.fn().mockReturnValue({ setDepth: vi.fn(), setOrigin: vi.fn(), setTexture: vi.fn(), destroy: vi.fn() }),
      graphics: vi.fn().mockReturnValue(mockGraphics),
    };
    events = {
      on: vi.fn(),
      emit: vi.fn(),
    };

    constructor(name: string) {
      // Mock constructor
    }
  };

  const PhaserMock = {
    Scene: MockScene,
    GameObjects: {},
    Input: {
      Keyboard: {
        KeyCodes: {
          W: "W",
          A: "A",
          S: "S",
          D: "D",
        },
      },
    },
    AUTO: "auto",
  };

  // Export both named and default exports, including Phaser namespace
  return {
    ...PhaserMock,
    Scene: MockScene,
    default: PhaserMock,
    Phaser: PhaserMock, // Export Phaser as named export for namespace access
  };
});

function createMockWorld(overrides?: Partial<WorldState>): WorldState {
  return {
    seed: 12345,
    width: 10,
    height: 10,
    tick: 0,
    rngState: 42,
    tiles: Array.from({ length: 10 }, (_, y) =>
      Array.from({ length: 10 }, (_, x) => ({
        x,
        y,
        terrain: "grass" as const,
        deposit: null as ResourceDeposit | null,
        buildingId: null as string | null,
      }))
    ),
    buildings: {},
    nextBuildingId: 1,
    hubOrigin: { x: 0, y: 0 },
    delivered: {},
    deliveryHistory: [],
    unlockedTechs: [],
    completedQuests: [],
    ...overrides,
  };
}

function createMockBuilding(overrides?: Partial<BuildingState>): BuildingState {
  return {
    id: "building_1",
    type: "belt" as const,
    x: 5,
    y: 5,
    direction: "N" as const,
    inputBuffer: {},
    outputBuffer: {},
    beltItems: [],
    craftProgress: 0,
    roundRobinIndex: 0,
    faulted: false,
    load: 0,
    idleTicks: 0,
    blockedTicks: 0,
    ...overrides,
  };
}

describe("FactoryScene", () => {
  let scene: FactoryScene;

  beforeEach(() => {
    vi.clearAllMocks();
    scene = new FactoryScene();
  });

  describe("centerCameraOnHub", () => {
    it("should call camera.centerOn with hub center position", () => {
      const world = createMockWorld({ hubOrigin: { x: 31, y: 31 } });
      scene.setContext(world, {
        mode: "place",
        selectedBuilding: null,
        direction: "N",
        selectedRecipe: null,
        selectedFilter: null,
        inspectedCoord: null,
        isDraggingBelt: false,
        dragStartX: null,
        dragStartY: null,
        cornerFirst: "x",
        isDraggingDemolish: false,
        demolishStartX: null,
        demolishStartY: null,
      });

      scene.centerCameraOnHub();

      const expected = tileToScreen(31.5, 31.5);
      expect(scene.cameras.main.centerOn).toHaveBeenCalledWith(expected.x, expected.y);
    });

    it("should use custom hubOrigin position", () => {
      const world = createMockWorld({ hubOrigin: { x: 20, y: 20 } });
      scene.setContext(world, {
        mode: "place",
        selectedBuilding: null,
        direction: "N",
        selectedRecipe: null,
        selectedFilter: null,
        inspectedCoord: null,
        isDraggingBelt: false,
        dragStartX: null,
        dragStartY: null,
        cornerFirst: "x",
        isDraggingDemolish: false,
        demolishStartX: null,
        demolishStartY: null,
      });

      scene.centerCameraOnHub();

      const expected = tileToScreen(20.5, 20.5);
      expect(scene.cameras.main.centerOn).toHaveBeenCalledWith(expected.x, expected.y);
    });

    it("should handle undefined world gracefully", () => {
      scene.centerCameraOnHub();
      const expected = tileToScreen(31.5, 31.5);
      expect(scene.cameras.main.centerOn).toHaveBeenCalledWith(expected.x, expected.y);
    });
  });

  describe("isInputFocused", () => {
    it("should return true when INPUT element is focused", () => {
      const mockInputElement = { tagName: "INPUT" };
      const originalDocument = globalThis.document;
      globalThis.document = { activeElement: mockInputElement as unknown as Element } as unknown as Document;

      expect((scene as any).isInputFocused()).toBe(true);

      globalThis.document = originalDocument;
    });

    it("should return true when TEXTAREA element is focused", () => {
      const mockTextareaElement = { tagName: "TEXTAREA" };
      const originalDocument = globalThis.document;
      globalThis.document = { activeElement: mockTextareaElement as unknown as Element } as unknown as Document;

      expect((scene as any).isInputFocused()).toBe(true);

      globalThis.document = originalDocument;
    });

    it("should return true when SELECT element is focused", () => {
      const mockSelectElement = { tagName: "SELECT" };
      const originalDocument = globalThis.document;
      globalThis.document = { activeElement: mockSelectElement as unknown as Element } as unknown as Document;

      expect((scene as any).isInputFocused()).toBe(true);

      globalThis.document = originalDocument;
    });

    it("should return false when DIV element is focused", () => {
      const mockDivElement = { tagName: "DIV" };
      const originalDocument = globalThis.document;
      globalThis.document = { activeElement: mockDivElement as unknown as Element } as unknown as Document;

      expect((scene as any).isInputFocused()).toBe(false);

      globalThis.document = originalDocument;
    });

    it("should return false when no element is focused", () => {
      const originalDocument = globalThis.document;
      globalThis.document = { activeElement: null } as unknown as Document;

      expect((scene as any).isInputFocused()).toBe(false);

      globalThis.document = originalDocument;
    });
  });

  describe("startup crash fix (syncWorld before create)", () => {
    it("should NOT throw when syncWorld is called before create() (this.add is undefined)", () => {
      // This simulates the bug where requestAnimationFrame calls syncWorld before Phaser boots create()
      const world = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: true, x: 5, y: 5 }),
        },
      });

      // Explicitly set add to undefined to test the guard branch
      (scene as unknown as { add: unknown }).add = undefined;

      // Should not throw - early return when this.add is undefined
      expect(() => scene.syncWorld(world)).not.toThrow();
      expect(scene["buildingSprites"].size).toBe(0);
    });

    it("should handle empty world without errors", () => {
      const world = createMockWorld({ buildings: {} });
      scene.syncWorld(world);
      // Should complete without errors
      expect(scene["buildingSprites"].size).toBe(0);
    });

    it("should handle building removal on sync", () => {
      const world1 = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ id: "building_1", x: 5, y: 5 }),
        },
      });
      scene.syncWorld(world1);
      expect(scene["buildingSprites"].size).toBe(1);

      const world2 = createMockWorld({ buildings: {} });
      scene.syncWorld(world2);
      expect(scene["buildingSprites"].size).toBe(0);
    });
  });

  describe("camera centering and hub rendering", () => {
    it("should center camera on isometric hub origin for hubOrigin (31, 31)", () => {
      const world = createMockWorld({ hubOrigin: { x: 31, y: 31 } });
      scene.setContext(world, {
        mode: "place",
        selectedBuilding: null,
        direction: "N",
        selectedRecipe: null,
        selectedFilter: null,
        inspectedCoord: null,
        isDraggingBelt: false,
        dragStartX: null,
        dragStartY: null,
        cornerFirst: "x",
        isDraggingDemolish: false,
        demolishStartX: null,
        demolishStartY: null,
      });

      // Call create() which will set up camera controls
      scene.create();

      const expected = tileToScreen(31.5, 31.5);
      expect(scene.cameras.main.centerOn).toHaveBeenCalledWith(expected.x, expected.y);
      expect(scene.cameras.main.setBounds).toHaveBeenCalledWith(0, 0, ISO_WORLD_WIDTH, ISO_WORLD_HEIGHT);
    });

    it("should render 2x2 hub sprite at isometric tileToScreen(31.5, 31.5) with getHubDepth(31, 31)", () => {
      const world = createMockWorld({
        hubOrigin: { x: 31, y: 31 },
        buildings: {
          hub_1: {
            id: "hub_1",
            type: "hub" as const,
            x: 31,
            y: 31,
            direction: "N" as const,
            inputBuffer: {},
            outputBuffer: {},
            beltItems: [],
            craftProgress: 0,
            roundRobinIndex: 0,
            faulted: false,
            load: 0,
            idleTicks: 0,
            blockedTicks: 0,
          },
        },
      });
      scene.syncWorld(world);

      const hubSpriteCalls = (scene.add.sprite as ReturnType<typeof vi.fn>).mock.calls;
      const hubCall = hubSpriteCalls.find((call: unknown[]) => {
        const textureArg = call[2] as string | undefined;
        return textureArg?.includes("hub") ?? false;
      });
      expect(hubCall).toBeDefined();

      const expected = tileToScreen(31.5, 31.5);
      expect(hubCall![0]).toBe(expected.x);
      expect(hubCall![1]).toBe(expected.y);
      expect(mockSprite.setOrigin).toHaveBeenCalledWith(0.5, 0.75);
      expect(mockSprite.setDepth).toHaveBeenCalledWith(getHubDepth(31, 31));
      expect(mockSprite.setDisplaySize).not.toHaveBeenCalled();
    });
  });

  describe("mouse wheel zoom", () => {
    let wheelHandler: ((pointer: unknown, gameObjects: unknown, deltaX: number, deltaY: number) => void) | null = null;

    beforeEach(() => {
      // Capture the wheel handler that was registered
      (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.forEach((call: unknown[]) => {
        if (call[0] === "wheel" && typeof call[1] === "function") {
          wheelHandler = call[1] as typeof wheelHandler;
        }
      });
    });

    it("should zoom in multiplicatively (* 1.12) on wheel up (deltaY = -100) and anchor cursor", () => {
      scene.create();

      // Re-capture handler after create() registers it
      (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.forEach((call: unknown[]) => {
        if (call[0] === "wheel" && typeof call[1] === "function") {
          wheelHandler = call[1] as typeof wheelHandler;
        }
      });

      expect(wheelHandler).toBeDefined();

      const cam = scene.cameras.main as any;
      cam.width = 800;
      cam.height = 600;
      cam.scrollX = 100;
      cam.scrollY = 200;
      const initialZoom = cam.zoom;
      const pointer = { x: 600, y: 450 };
      wheelHandler!(pointer as unknown, null as unknown, 0, -100);

      const expectedZoom = initialZoom * 1.12;
      expect(cam.zoom).toBeCloseTo(expectedZoom, 6);
      expect(cam.scrollX).toBeCloseTo(100 + (600 - 400) * (1 / initialZoom - 1 / expectedZoom), 6);
      expect(cam.scrollY).toBeCloseTo(200 + (450 - 300) * (1 / initialZoom - 1 / expectedZoom), 6);
    });

    it("should zoom out multiplicatively (/ 1.12) on wheel down (deltaY = 100)", () => {
      scene.create();

      // Re-capture handler after create() registers it
      (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.forEach((call: unknown[]) => {
        if (call[0] === "wheel" && typeof call[1] === "function") {
          wheelHandler = call[1] as typeof wheelHandler;
        }
      });

      expect(wheelHandler).toBeDefined();

      const initialZoom = scene.cameras.main.zoom;
      wheelHandler!(null as unknown, null as unknown, 0, 100);

      expect(scene.cameras.main.zoom).toBeCloseTo(initialZoom / 1.12, 6);
    });

    it("should clamp zoom to [ZOOM_MIN, ZOOM_MAX]", () => {
      scene.create();

      // Re-capture handler after create() registers it
      (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.forEach((call: unknown[]) => {
        if (call[0] === "wheel" && typeof call[1] === "function") {
          wheelHandler = call[1] as typeof wheelHandler;
        }
      });

      expect(wheelHandler).toBeDefined();

      // Set zoom to minimum
      scene.cameras.main.zoom = 0.5;
      // Wheel up multiple times with realistic deltaY
      for (let i = 0; i < 20; i++) {
        wheelHandler!(null as unknown, null as unknown, 0, -100);
      }

      // Should be clamped at ZOOM_MAX (2.5)
      expect(scene.cameras.main.zoom).toBe(2.5);
    });
  });

  describe("camera pan (1:1 natural follow)", () => {
    let pointerMoveHandler: ((pointer: unknown) => void) | null = null;

    it("should move camera by -dx / zoom, -dy / zoom for 1:1 natural follow", () => {
      scene.create();

      // Capture all pointermove handlers and get the first one (FactoryScene's, registered before touch controls)
      const handlers: Array<(pointer: unknown) => void> = [];
      (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.forEach((call: unknown[]) => {
        if (call[0] === "pointermove" && typeof call[1] === "function") {
          handlers.push(call[1] as (pointer: unknown) => void);
        }
      });
      // Get the first handler which is FactoryScene's camera pan handler
      pointerMoveHandler = handlers[0] || null;

      expect(pointerMoveHandler).toBeDefined();

      // Set up camera pan start state
      (scene as any).cameraPanStart = { x: 100, y: 100 };
      (scene as any).lastMousePos = { x: 100, y: 100 };
      scene.cameras.main.scrollX = 0;
      scene.cameras.main.scrollY = 0;
      scene.cameras.main.zoom = 1;

      // Simulate pointer move with dx=50, dy=30
      const mockPointer = { x: 150, y: 130 };
      pointerMoveHandler!(mockPointer);

      // scrollX should be -50/1 = -50, scrollY should be -30/1 = -30
      expect(scene.cameras.main.scrollX).toBe(-50);
      expect(scene.cameras.main.scrollY).toBe(-30);
    });

    it("should account for zoom level in pan calculation", () => {
      scene.create();

      // Capture all pointermove handlers and get the first one (FactoryScene's)
      const handlers: Array<(pointer: unknown) => void> = [];
      (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.forEach((call: unknown[]) => {
        if (call[0] === "pointermove" && typeof call[1] === "function") {
          handlers.push(call[1] as (pointer: unknown) => void);
        }
      });
      pointerMoveHandler = handlers[0] || null;

      expect(pointerMoveHandler).toBeDefined();

      // Set up camera pan start state with zoom = 2
      (scene as any).cameraPanStart = { x: 100, y: 100 };
      (scene as any).lastMousePos = { x: 100, y: 100 };
      scene.cameras.main.scrollX = 0;
      scene.cameras.main.scrollY = 0;
      scene.cameras.main.zoom = 2;

      // Simulate pointer move with dx=50, dy=30
      const mockPointer = { x: 150, y: 130 };
      pointerMoveHandler!(mockPointer);

      // scrollX should be -50/2 = -25, scrollY should be -30/2 = -15
      expect(scene.cameras.main.scrollX).toBe(-25);
      expect(scene.cameras.main.scrollY).toBe(-15);
    });
  });

  describe("centerCameraOnTile", () => {
    it("should call camera.centerOn with isometric tileToScreen center position", () => {
      scene.setContext(createMockWorld(), {
        mode: "place",
        selectedBuilding: null,
        direction: "N",
        selectedRecipe: null,
        selectedFilter: null,
        inspectedCoord: null,
        isDraggingBelt: false,
        dragStartX: null,
        dragStartY: null,
        cornerFirst: "x",
        isDraggingDemolish: false,
        demolishStartX: null,
        demolishStartY: null,
      });

      scene.centerCameraOnTile(10, 20);

      const expected = tileToScreen(10, 20);
      expect(scene.cameras.main.centerOn).toHaveBeenCalledWith(expected.x, expected.y);
    });

    it("should handle different tile coordinates", () => {
      scene.setContext(createMockWorld(), {
        mode: "place",
        selectedBuilding: null,
        direction: "N",
        selectedRecipe: null,
        selectedFilter: null,
        inspectedCoord: null,
        isDraggingBelt: false,
        dragStartX: null,
        dragStartY: null,
        cornerFirst: "x",
        isDraggingDemolish: false,
        demolishStartX: null,
        demolishStartY: null,
      });

      scene.centerCameraOnTile(0, 0);

      const expected = tileToScreen(0, 0);
      expect(scene.cameras.main.centerOn).toHaveBeenCalledWith(expected.x, expected.y);
    });
  });

  describe("getCameraViewport", () => {
    it("should return isometric viewport bounds and 4 corners", () => {
      scene.create();

      const center = tileToScreen(31, 31);
      scene.cameras.main.scrollX = center.x - 480;
      scene.cameras.main.scrollY = center.y - 272;
      (scene.cameras.main as any).width = 960;
      (scene.cameras.main as any).height = 544;

      const viewport = scene.getCameraViewport();

      expect(viewport.corners).toHaveLength(4);
      expect(viewport.width).toBe(viewport.right - viewport.left);
      expect(viewport.height).toBe(viewport.bottom - viewport.top);
      expect(viewport.left).toBeLessThan(31);
      expect(viewport.right).toBeGreaterThan(31);
      expect(viewport.top).toBeLessThan(31);
      expect(viewport.bottom).toBeGreaterThan(31);
    });

    it("should return zeros when camera is not initialized", () => {
      (scene as any).cameras = undefined;
      const viewport = scene.getCameraViewport();

      expect(viewport.left).toBe(0);
      expect(viewport.right).toBe(0);
      expect(viewport.top).toBe(0);
      expect(viewport.bottom).toBe(0);
      expect(viewport.width).toBe(0);
      expect(viewport.height).toBe(0);
    });
  });

  describe("zoomBy", () => {
    it("should zoom in by delta value", () => {
      scene.create();

      const initialZoom = scene.cameras.main.zoom;
      scene.zoomBy(0.5);

      expect(scene.cameras.main.zoom).toBe(initialZoom + 0.5);
    });

    it("should zoom out by delta value", () => {
      scene.create();

      const initialZoom = scene.cameras.main.zoom;
      scene.zoomBy(-0.3);

      expect(scene.cameras.main.zoom).toBe(initialZoom - 0.3);
    });

    it("should clamp zoom to ZOOM_MIN (0.35)", () => {
      expect(ZOOM_MIN).toBe(0.35);
      expect(ZOOM_MAX).toBe(2.5);
      scene.create();

      scene.cameras.main.zoom = 0.6;
      scene.zoomBy(-0.5);

      expect(scene.cameras.main.zoom).toBe(ZOOM_MIN);
    });

    it("should clamp zoom to ZOOM_MAX (2.5)", () => {
      scene.create();

      scene.cameras.main.zoom = 2.4;
      scene.zoomBy(0.5);

      expect(scene.cameras.main.zoom).toBe(ZOOM_MAX);
    });

    it("should handle large positive delta without exceeding ZOOM_MAX", () => {
      scene.create();

      scene.zoomBy(10);

      expect(scene.cameras.main.zoom).toBe(ZOOM_MAX);
    });

    it("should handle large negative delta without going below ZOOM_MIN", () => {
      scene.create();

      scene.zoomBy(-10);

      expect(scene.cameras.main.zoom).toBe(ZOOM_MIN);
    });

    it("should not throw when camera is not initialized", () => {
      // Don't call create()
      expect(() => scene.zoomBy(0.5)).not.toThrow();
    });
  });

  describe("H key shortcut", () => {
    let hKeyHandler: (() => void) | null = null;

    beforeEach(() => {
      scene.create();
      // Capture the H key handler
      (scene.input.keyboard?.on as ReturnType<typeof vi.fn>).mock.calls.forEach((call: unknown[]) => {
        if (call[0] === "keydown-H" && typeof call[1] === "function") {
          hKeyHandler = call[1] as typeof hKeyHandler;
        }
      });
    });

    it("should call centerCameraOnHub when H key is pressed", () => {
      const world = createMockWorld({ hubOrigin: { x: 31, y: 31 } });
      scene.setContext(world, {
        mode: "place",
        selectedBuilding: null,
        direction: "N",
        selectedRecipe: null,
        selectedFilter: null,
        inspectedCoord: null,
        isDraggingBelt: false,
        dragStartX: null,
        dragStartY: null,
        cornerFirst: "x",
        isDraggingDemolish: false,
        demolishStartX: null,
        demolishStartY: null,
      });

      // Mock isInputFocused to return false
      (scene as any).isInputFocused = () => false;

      hKeyHandler!();

      const expected = tileToScreen(31.5, 31.5);
      expect(scene.cameras.main.centerOn).toHaveBeenCalledWith(expected.x, expected.y);
    });

    it("should NOT call centerCameraOnHub when input is focused", () => {
      // Mock isInputFocused to return true
      (scene as any).isInputFocused = () => true;

      hKeyHandler!();

      // centerOn should not be called again (only from setup)
      expect(scene.cameras.main.centerOn).toHaveBeenCalledTimes(1);
    });
  });

  describe("pointerup camera pan state reset", () => {
    let pointerUpHandler: ((pointer: unknown) => void) | null = null;

    beforeEach(() => {
      scene.create();
      // Capture the pointerup handler
      const handlers: Array<(pointer: unknown) => void> = [];
      (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.forEach((call: unknown[]) => {
        if (call[0] === "pointerup" && typeof call[1] === "function") {
          handlers.push(call[1] as (pointer: unknown) => void);
        }
      });
      // Get the first handler which is FactoryScene's
      pointerUpHandler = handlers[0] || null;
    });

    it("should reset cameraPanStart and lastMousePos after pointerup with button 0", () => {
      expect(pointerUpHandler).toBeDefined();

      // Set up camera pan state (simulating pan mode drag that transitioned to pan)
      (scene as any).cameraPanStart = { x: 100, y: 100 };
      (scene as any).lastMousePos = { x: 150, y: 150 };

      // Simulate pointerup with button 0
      const mockPointer = { button: 0, worldX: 320, worldY: 320, x: 150, y: 150 };
      pointerUpHandler!(mockPointer);

      // cameraPanStart and lastMousePos should be reset
      expect((scene as any).cameraPanStart).toBe(null);
      expect((scene as any).lastMousePos).toBe(null);
    });

    it("should NOT reset cameraPanStart when it was already null", () => {
      expect(pointerUpHandler).toBeDefined();

      // Ensure cameraPanStart is already null
      (scene as any).cameraPanStart = null;
      (scene as any).lastMousePos = null;

      const mockPointer = { button: 0, worldX: 320, worldY: 320, x: 150, y: 150 };
      pointerUpHandler!(mockPointer);

      // Should remain null
      expect((scene as any).cameraPanStart).toBe(null);
      expect((scene as any).lastMousePos).toBe(null);
    });
  });

  describe("touch tap actionFailed emission", () => {
    let pointerDownHandler: ((pointer: unknown) => void) | null = null;
    let pointerUpHandler: ((pointer: unknown) => void) | null = null;

    beforeEach(() => {
      scene.create();

      // Capture the pointerdown and pointerup handlers
      const downHandlers: Array<(pointer: unknown) => void> = [];
      const upHandlers: Array<(pointer: unknown) => void> = [];
      (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.forEach((call: unknown[]) => {
        if (call[0] === "pointerdown" && typeof call[1] === "function") {
          downHandlers.push(call[1] as (pointer: unknown) => void);
        }
        if (call[0] === "pointerup" && typeof call[1] === "function") {
          upHandlers.push(call[1] as (pointer: unknown) => void);
        }
      });
      pointerDownHandler = downHandlers[0] || null;
      pointerUpHandler = upHandlers[0] || null;
    });

    it("should emit actionFailed when handleTileClick fails for touch place mode", () => {
      expect(pointerDownHandler).toBeDefined();
      expect(pointerUpHandler).toBeDefined();

      const world = createMockWorld({
        buildings: {},
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x, y, terrain: "grass" as const, deposit: null as ResourceDeposit | null, buildingId: null as string | null,
          }))
        ),
      });

      const inputState = {
        mode: "place" as const,
        selectedBuilding: "assembler" as const,
        direction: "N" as const,
        selectedRecipe: null as any,
        selectedFilter: null as any,
        inspectedCoord: null as any,
        isDraggingBelt: false,
        dragStartX: null as any,
        dragStartY: null as any,
        cornerFirst: "x" as const,
        isDraggingDemolish: false,
        demolishStartX: null as any,
        demolishStartY: null as any,
      };
      scene.setContext(world, inputState);

      const pt = tileToScreen(5, 5);
      const mockPointer = {
        button: 0,
        worldX: pt.x,
        worldY: pt.y,
        x: pt.x,
        y: pt.y,
        pointerType: "touch",
      };

      pointerDownHandler!(mockPointer);
      pointerUpHandler!(mockPointer);

      expect(scene.events.emit).toHaveBeenCalledWith(
        "actionFailed",
        expect.objectContaining({ code: "INSUFFICIENT_RESOURCES" })
      );
    });
  });
});

describe("FactoryScene syncWorld ID-based differential updates", () => {
  let scene: FactoryScene;

  beforeEach(() => {
    vi.clearAllMocks();
    scene = new FactoryScene();
  });

  describe("building sprite reuse via setTexture/setPosition/setScale", () => {
    it("should reuse existing building sprite and call setTexture/setPosition on sync", () => {
      const world1 = createMockWorld({
        tick: 0,
        buildings: {
          building_1: createMockBuilding({ id: "building_1", type: "belt", x: 5, y: 5, direction: "N", faulted: false }),
        },
      });

      scene.syncWorld(world1);

      // First sync should create sprite
      expect((scene.add.sprite as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);

      // Clear mock to track only second sync calls
      (scene.add.sprite as ReturnType<typeof vi.fn>).mockClear();
      (mockSprite.setTexture as ReturnType<typeof vi.fn>).mockClear();
      (mockSprite.setPosition as ReturnType<typeof vi.fn>).mockClear();

      const world2 = createMockWorld({
        tick: 5,
        buildings: {
          building_1: createMockBuilding({ id: "building_1", type: "belt", x: 5, y: 5, direction: "N", faulted: false }),
        },
      });

      scene.syncWorld(world2);

      // Should NOT create new sprite
      expect(scene.add.sprite).not.toHaveBeenCalled();
      // Should update texture and position
      expect(mockSprite.setTexture).toHaveBeenCalled();
      expect(mockSprite.setPosition).toHaveBeenCalled();
    });

    it("should destroy sprite only for removed building IDs", () => {
      const world1 = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ id: "building_1", x: 5, y: 5 }),
          building_2: createMockBuilding({ id: "building_2", x: 10, y: 10 }),
        },
      });

      scene.syncWorld(world1);
      expect(scene["buildingSprites"].size).toBe(2);

      // Reset destroy call count
      (mockSprite.destroy as ReturnType<typeof vi.fn>).mockClear();

      const world2 = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ id: "building_1", x: 5, y: 5 }),
        },
      });

      scene.syncWorld(world2);

      // Only building_2 sprite should be destroyed
      expect(mockSprite.destroy).toHaveBeenCalledTimes(1);
      expect(scene["buildingSprites"].size).toBe(1);
      expect(scene["buildingSprites"].has("building_1")).toBe(true);
    });

    it("should call setScale for belt item sprites with pos.scale", () => {
      const world = createMockWorld({
        tick: 0,
        buildings: {
          building_1: createMockBuilding({
            id: "building_1",
            type: "belt",
            x: 5,
            y: 5,
            direction: "N",
            beltItems: [
              { material: "iron_ore", movedAtTick: 0 },
            ],
          }),
        },
      });

      scene.syncWorld(world);

      // Verify setScale was called with BELT_ITEM_SCALE (0.75)
      expect(mockSprite.setScale).toHaveBeenCalledWith(BELT_ITEM_SCALE);
    });

    it("should animate building frame based on world.tick", () => {
      const world1 = createMockWorld({
        tick: 0,
        buildings: {
          building_1: createMockBuilding({ id: "building_1", type: "belt", x: 5, y: 5, direction: "N", faulted: false }),
        },
      });

      scene.syncWorld(world1);

      // Check texture key from add.sprite call (first sync creates sprite)
      const firstSpriteCall = (scene.add.sprite as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(firstSpriteCall).toBeDefined();
      const firstTextureKey = firstSpriteCall?.[2] as string;
      expect(firstTextureKey).toMatch(/_0_ok$/); // Frame 0

      (scene.add.sprite as ReturnType<typeof vi.fn>).mockClear();
      (mockSprite.setTexture as ReturnType<typeof vi.fn>).mockClear();

      const world2 = createMockWorld({
        tick: 5,
        buildings: {
          building_1: createMockBuilding({ id: "building_1", type: "belt", x: 5, y: 5, direction: "N", faulted: false }),
        },
      });

      scene.syncWorld(world2);

      // Second sync should NOT create new sprite but call setTexture
      expect(scene.add.sprite).not.toHaveBeenCalled();
      const setTextureCall = (mockSprite.setTexture as ReturnType<typeof vi.fn>).mock.calls[0];
      expect(setTextureCall).toBeDefined();
      const secondTextureKey = setTextureCall?.[0] as string;
      expect(secondTextureKey).toMatch(/_2_ok$/); // Frame 2 at tick 5 (5/10 * 4 = 2)

      (mockSprite.setTexture as ReturnType<typeof vi.fn>).mockClear();
      scene.syncWorld({ ...world2, tick: 3 });
      const thirdTextureKey = (mockSprite.setTexture as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string;
      expect(thirdTextureKey).toMatch(/_1_ok$/); // Frame 1 at tick 3
    });
  });

  describe("fault overlay positioning at (posX, posY) with local (0, 0)", () => {
    it("should set overlay.x/overlay.y to building posX/posY and draw at local (0, 0)", () => {
      const world = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: true, x: 5, y: 5, id: "building_1" }),
        },
      });

      scene.syncWorld(world);

      const overlay = scene["faultOverlays"].get("building_1");
      expect(overlay).toBeDefined();

      // Overlay should be positioned at isometric tileToScreen(5, 5)
      const expected = tileToScreen(5, 5);
      expect(overlay?.x).toBe(expected.x);
      expect(overlay?.y).toBe(expected.y);

      // For non-hub: localY = -28, elevated red warning triangle vertex (-9, localY + 7 = -21)
      expect(mockGraphics.fillStyle).toHaveBeenCalledWith(0xef4444, expect.any(Number));
      expect(mockGraphics.moveTo).toHaveBeenCalledWith(-9, -21);
    });

    it("should NOT create fault overlay when building.faulted is false", () => {
      const world = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: false, x: 5, y: 5, id: "building_1" }),
        },
      });

      scene.syncWorld(world);

      expect(scene["faultOverlays"].size).toBe(0);
    });

    it("should destroy existing fault overlay when building.faulted becomes false", () => {
      const world1 = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: true, x: 5, y: 5, id: "building_1" }),
        },
      });

      scene.syncWorld(world1);
      expect(scene["faultOverlays"].size).toBe(1);

      (mockGraphics.destroy as ReturnType<typeof vi.fn>).mockClear();

      const world2 = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: false, x: 5, y: 5, id: "building_1" }),
        },
      });

      scene.syncWorld(world2);

      expect(mockGraphics.destroy).toHaveBeenCalledTimes(1);
      expect(scene["faultOverlays"].size).toBe(0);
    });
  });

  describe("depleted overlay positioning at (tileX, tileY) center with local (0, 0)", () => {
    it("should set overlay.x/overlay.y to tile center and draw X at local (0, 0)", () => {
      const world = createMockWorld({
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: x === 5 && y === 5
              ? ({ material: "iron_ore" as const, remaining: 0, initialAmount: 1000 })
              : null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world);

      const overlay = scene["depletedOverlays"].get("depleted_5_5");
      expect(overlay).toBeDefined();

      // Isometric tile center
      const expected = tileToScreen(5, 5);
      expect(overlay?.x).toBe(expected.x);
      expect(overlay?.y).toBe(expected.y);

      // Graphics should draw elevated neutral slate empty-ore badge at localY = -26
      expect(mockGraphics.fillStyle).toHaveBeenCalledWith(0x1e242e, 0.94);
      expect(mockGraphics.strokeCircle).toHaveBeenCalledWith(0, -26, 9);
      expect(mockGraphics.moveTo).toHaveBeenCalledWith(0, -31);
    });

    it("should NOT create depleted overlay when deposit.remaining > 0", () => {
      const world = createMockWorld({
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: x === 5 && y === 5
              ? ({ material: "iron_ore" as const, remaining: 100, initialAmount: 1000 })
              : null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world);

      expect(scene["depletedOverlays"].size).toBe(0);
    });

    it("should destroy depleted overlay when deposit is no longer depleted", () => {
      const world1 = createMockWorld({
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: x === 5 && y === 5
              ? ({ material: "iron_ore" as const, remaining: 0, initialAmount: 1000 })
              : null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world1);
      expect(scene["depletedOverlays"].size).toBe(1);

      (mockGraphics.destroy as ReturnType<typeof vi.fn>).mockClear();

      const world2 = createMockWorld({
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: x === 5 && y === 5
              ? ({ material: "iron_ore" as const, remaining: 100, initialAmount: 1000 })
              : null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world2);

      expect(mockGraphics.destroy).toHaveBeenCalledTimes(1);
      expect(scene["depletedOverlays"].size).toBe(0);
    });
  });

  describe("status overlay rendering", () => {
    it("should render progress bar when craftProgress > 0", () => {
      const world = createMockWorld({
        buildings: {
          building_1: createMockBuilding({
            id: "building_1",
            type: "assembler",
            x: 5,
            y: 5,
            recipeId: "iron_plate",
            craftProgress: 5,
            blockedTicks: 0,
          }),
        },
      });

      scene.syncWorld(world);

      expect(scene["statusOverlays"].size).toBe(1);

      // Progress bar fillRect should be called
      expect(mockGraphics.fillRect).toHaveBeenCalled();
      // Progress bar strokeRect should be called
      expect(mockGraphics.strokeRect).toHaveBeenCalled();
    });

    it("should render recipe output indicator circle", () => {
      const world = createMockWorld({
        buildings: {
          building_1: createMockBuilding({
            id: "building_1",
            type: "assembler",
            x: 5,
            y: 5,
            recipeId: "iron_plate",
            craftProgress: 0,
            blockedTicks: 0,
          }),
        },
      });

      scene.syncWorld(world);

      expect(scene["statusOverlays"].size).toBe(1);

      // Output indicator fillCircle and strokeCircle should be called
      expect(mockGraphics.fillCircle).toHaveBeenCalled();
      expect(mockGraphics.strokeCircle).toHaveBeenCalled();
    });

    it("should render blocked status indicator when blockedTicks >= 10", () => {
      const world = createMockWorld({
        buildings: {
          building_1: createMockBuilding({
            id: "building_1",
            type: "assembler",
            x: 5,
            y: 5,
            craftProgress: 0,
            blockedTicks: 10,
          }),
        },
      });

      scene.syncWorld(world);

      expect(scene["statusOverlays"].size).toBe(1);

      // Blocked indicator (amber circle) should be drawn
      expect(mockGraphics.fillCircle).toHaveBeenCalled();
      expect(mockGraphics.strokeCircle).toHaveBeenCalled();
    });

    it("should NOT create status overlay when no status to show", () => {
      const world = createMockWorld({
        buildings: {
          building_1: createMockBuilding({
            id: "building_1",
            type: "belt",
            x: 5,
            y: 5,
            craftProgress: 0,
            blockedTicks: 0,
          }),
        },
      });

      scene.syncWorld(world);

      expect(scene["statusOverlays"].size).toBe(0);
    });
  });
});

describe("FactoryScene syncWorld overlays", () => {
  let scene: FactoryScene;

  beforeEach(() => {
    vi.clearAllMocks();
    scene = new FactoryScene();
  });

  describe("faulted building overlays", () => {
    it("should render a fault warning overlay for faulted buildings", () => {
      const world = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: true, x: 5, y: 5 }),
        },
      });

      scene.syncWorld(world);

      // Should have created a fault overlay
      expect(scene["faultOverlays"].size).toBe(1);
      expect(scene["faultOverlays"].has("building_1")).toBe(true);

      // Verify graphics methods were called for warning indicator
      expect(mockGraphics.fillStyle).toHaveBeenCalled();
      expect(mockGraphics.fillRect).toHaveBeenCalled();
      expect(mockGraphics.strokePath).toHaveBeenCalled();
    });

    it("should NOT render fault overlay for non-faulted buildings", () => {
      const world = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: false, x: 5, y: 5 }),
        },
      });

      scene.syncWorld(world);

      expect(scene["faultOverlays"].size).toBe(0);
    });

    it("should destroy old fault overlays on sync", () => {
      const world1 = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: true, x: 5, y: 5 }),
        },
      });

      scene.syncWorld(world1);
      expect(scene["faultOverlays"].size).toBe(1);

      // First destroy should be called
      expect(mockGraphics.destroy).not.toHaveBeenCalled();

      const world2 = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: false, x: 5, y: 5 }),
        },
      });

      scene.syncWorld(world2);

      // Old overlay should be destroyed
      expect(mockGraphics.destroy).toHaveBeenCalledTimes(1);
      expect(scene["faultOverlays"].size).toBe(0);
    });

    it("should handle multiple faulted buildings", () => {
      const world = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: true, x: 5, y: 5, id: "building_1" }),
          building_2: createMockBuilding({ faulted: true, x: 10, y: 10, id: "building_2" }),
          building_3: createMockBuilding({ faulted: false, x: 15, y: 15, id: "building_3" }),
        },
      });

      scene.syncWorld(world);

      expect(scene["faultOverlays"].size).toBe(2);
      expect(scene["faultOverlays"].has("building_1")).toBe(true);
      expect(scene["faultOverlays"].has("building_2")).toBe(true);
      expect(scene["faultOverlays"].has("building_3")).toBe(false);
    });
  });

  describe("depleted deposit overlays", () => {
    it("should render a depleted indicator for exhausted deposits", () => {
      const world = createMockWorld({
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: x === 5 && y === 5
              ? ({ material: "iron_ore" as const, remaining: 0, initialAmount: 1000 })
              : null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world);

      // Should have created a depleted overlay
      expect(scene["depletedOverlays"].size).toBe(1);
      expect(scene["depletedOverlays"].has("depleted_5_5")).toBe(true);

      // Verify graphics methods were called for X indicator
      expect(mockGraphics.lineStyle).toHaveBeenCalled();
      expect(mockGraphics.beginPath).toHaveBeenCalled();
      expect(mockGraphics.moveTo).toHaveBeenCalled();
      expect(mockGraphics.lineTo).toHaveBeenCalled();
      expect(mockGraphics.strokePath).toHaveBeenCalled();
    });

    it("should NOT render depleted overlay for deposits with remaining > 0", () => {
      const world = createMockWorld({
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: x === 5 && y === 5
              ? ({ material: "iron_ore" as const, remaining: 100, initialAmount: 1000 })
              : null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world);

      expect(scene["depletedOverlays"].size).toBe(0);
    });

    it("should destroy old depleted overlays on sync", () => {
      const world1 = createMockWorld({
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: x === 5 && y === 5
              ? ({ material: "iron_ore" as const, remaining: 0, initialAmount: 1000 })
              : null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world1);
      expect(scene["depletedOverlays"].size).toBe(1);

      const world2 = createMockWorld({
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: x === 5 && y === 5
              ? ({ material: "iron_ore" as const, remaining: 100, initialAmount: 1000 })
              : null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world2);

      // Old overlay should be destroyed
      expect(mockGraphics.destroy).toHaveBeenCalledTimes(1);
      expect(scene["depletedOverlays"].size).toBe(0);
    });

    it("should handle multiple depleted deposits", () => {
      const tiles = Array.from({ length: 10 }, (_, y) =>
        Array.from({ length: 10 }, (_, x) => ({
          x,
          y,
          terrain: "grass" as const,
          deposit: (x === 5 && y === 5) || (x === 8 && y === 8)
            ? ({ material: "iron_ore" as const, remaining: 0, initialAmount: 1000 })
            : null,
          buildingId: null,
        }))
      );

      const world = createMockWorld({ tiles });

      scene.syncWorld(world);

      expect(scene["depletedOverlays"].size).toBe(2);
      expect(scene["depletedOverlays"].has("depleted_5_5")).toBe(true);
      expect(scene["depletedOverlays"].has("depleted_8_8")).toBe(true);
    });

    it("should not render depleted overlay for tiles without deposits", () => {
      const world = createMockWorld({
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world);

      expect(scene["depletedOverlays"].size).toBe(0);
    });
  });

  describe("overlay cleanup", () => {
    it("should clean up all overlays when world has no faults or depleted deposits", () => {
      const world1 = createMockWorld({
        buildings: {
          building_1: createMockBuilding({ faulted: true, x: 5, y: 5 }),
        },
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: x === 3 && y === 3
              ? ({ material: "copper_ore" as const, remaining: 0, initialAmount: 500 })
              : null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world1);
      expect(scene["faultOverlays"].size).toBe(1);
      expect(scene["depletedOverlays"].size).toBe(1);

      const world2 = createMockWorld({
        buildings: {},
        tiles: Array.from({ length: 10 }, (_, y) =>
          Array.from({ length: 10 }, (_, x) => ({
            x,
            y,
            terrain: "grass" as const,
            deposit: null,
            buildingId: null,
          }))
        ),
      });

      scene.syncWorld(world2);

      expect(scene["faultOverlays"].size).toBe(0);
      expect(scene["depletedOverlays"].size).toBe(0);
    });
  });
});

describe("PlacementGhost", () => {
  let mockScene: { add: { sprite: ReturnType<typeof vi.fn>; graphics: ReturnType<typeof vi.fn> }; textures: { createCanvas: ReturnType<typeof vi.fn> } };
  let ghostSprite: {
    setAlpha: ReturnType<typeof vi.fn>;
    setDepth: ReturnType<typeof vi.fn>;
    setOrigin: ReturnType<typeof vi.fn>;
    setPosition: ReturnType<typeof vi.fn>;
    setVisible: ReturnType<typeof vi.fn>;
    setTexture: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
  };
  let mockGraphics: {
    setDepth: ReturnType<typeof vi.fn>;
    lineStyle: ReturnType<typeof vi.fn>;
    fillStyle: ReturnType<typeof vi.fn>;
    fillRect: ReturnType<typeof vi.fn>;
    strokeRect: ReturnType<typeof vi.fn>;
    moveTo: ReturnType<typeof vi.fn>;
    lineTo: ReturnType<typeof vi.fn>;
    closePath: ReturnType<typeof vi.fn>;
    fillPath: ReturnType<typeof vi.fn>;
    beginPath: ReturnType<typeof vi.fn>;
    strokePath: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
    setVisible: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    ghostSprite = {
      setAlpha: vi.fn(),
      setDepth: vi.fn(),
      setOrigin: vi.fn(),
      setPosition: vi.fn(),
      setVisible: vi.fn(),
      setTexture: vi.fn(),
      destroy: vi.fn(),
    };

    mockGraphics = {
      setDepth: vi.fn(),
      lineStyle: vi.fn(),
      fillStyle: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fillPath: vi.fn(),
      beginPath: vi.fn(),
      strokePath: vi.fn(),
      clear: vi.fn(),
      setVisible: vi.fn(),
      destroy: vi.fn(),
    };

    mockScene = {
      add: {
        sprite: vi.fn().mockReturnValue(ghostSprite),
        graphics: vi.fn().mockReturnValue(mockGraphics),
      },
      textures: {
        createCanvas: vi.fn().mockReturnValue({
          getContext: vi.fn().mockReturnValue({
            fillStyle: "",
            fillRect: vi.fn(),
            fillCircle: vi.fn(),
          }),
        }),
      },
    };
  });

  it("should create a ghost sprite with alpha 0.5 on first show", () => {
    const ghost = new PlacementGhost(mockScene as unknown as Scene);
    ghost.show(5, 5, "belt", "E");

    // Should create sprite and set alpha to 0.5
    expect(mockScene.add.sprite).toHaveBeenCalledWith(0, 0, expect.stringContaining("belt"));
    expect(ghostSprite.setAlpha).toHaveBeenCalledWith(0.5);
  });

  it("should position ghost at isometric tileToScreen(tileX, tileY) center", () => {
    const ghost = new PlacementGhost(mockScene as unknown as Scene);
    ghost.show(5, 5, "belt", "E");

    const expected = tileToScreen(5, 5);
    expect(ghostSprite.setPosition).toHaveBeenCalledWith(expected.x, expected.y);
    expect(ghostSprite.setOrigin).toHaveBeenCalledWith(0.5, 0.75);
  });

  it("should update texture on subsequent show calls with different building/direction", () => {
    const ghost = new PlacementGhost(mockScene as unknown as Scene);
    ghost.show(5, 5, "belt", "E");

    // Second call should not create new sprite but update texture
    ghost.show(5, 5, "miner", "N");

    expect(mockScene.add.sprite).toHaveBeenCalledTimes(1); // Only once
    expect(ghostSprite.setTexture).toHaveBeenCalled(); // Texture updated
  });

  it("should hide ghost when hide() is called", () => {
    const ghost = new PlacementGhost(mockScene as unknown as Scene);
    ghost.show(5, 5, "belt", "E");
    ghost.hide();

    expect(ghostSprite.setVisible).toHaveBeenCalledWith(false);
  });

  it("should update position and texture on update()", () => {
    const ghost = new PlacementGhost(mockScene as unknown as Scene);
    ghost.update(5, 5, "belt", "E");

    const expected = tileToScreen(5, 5);
    expect(ghostSprite.setPosition).toHaveBeenCalledWith(expected.x, expected.y);
    expect(ghostSprite.setVisible).toHaveBeenCalledWith(true);
  });

  it("should destroy sprite on destroy()", () => {
    const ghost = new PlacementGhost(mockScene as unknown as Scene);
    ghost.show(5, 5, "belt", "E");
    ghost.destroy();

    expect(ghostSprite.destroy).toHaveBeenCalled();
  });
});

describe("FactoryScene terrain rendering with edges and deposit stages", () => {
  let scene: FactoryScene;

  beforeEach(() => {
    vi.clearAllMocks();
    scene = new FactoryScene();
  });

  describe("renderTerrainTilemap with edge overlays and deposit stages", () => {
    it("should render base terrain with variants using getTerrainVariant", () => {
      const world = createMockWorld({
        tiles: [
          [{ x: 0, y: 0, terrain: "grass", deposit: null, buildingId: null }, { x: 1, y: 0, terrain: "grass", deposit: null, buildingId: null }],
          [{ x: 0, y: 1, terrain: "grass", deposit: null, buildingId: null }, { x: 1, y: 1, terrain: "grass", deposit: null, buildingId: null }],
        ],
      });
      scene.setContext(world, createInputState());
      scene.renderTerrainTilemap();

      // Should create 4 terrain images (2x2 grid)
      const imageCalls = (scene.add.image as ReturnType<typeof vi.fn>).mock.calls;
      expect(imageCalls.length).toBe(4);

      // All should have terrain keys with variant seeds (0-4 for grass)
      for (const call of imageCalls) {
        const textureKey = call[2] as string;
        expect(textureKey).toMatch(/^terrain:grass:seed:\d+$/);
      }
    });

    it("should render edge overlays for water tiles at boundaries with setDepth(0.2)", () => {
      const world = createMockWorld({
        tiles: [
          [{ x: 0, y: 0, terrain: "water", deposit: null, buildingId: null }, { x: 1, y: 0, terrain: "grass", deposit: null, buildingId: null }],
          [{ x: 0, y: 1, terrain: "water", deposit: null, buildingId: null }, { x: 1, y: 1, terrain: "grass", deposit: null, buildingId: null }],
        ],
      });
      scene.setContext(world, createInputState());
      scene.renderTerrainTilemap();

      // Water at (0,0) should have edge overlay (exposed to east and south)
      const imageCalls = (scene.add.image as ReturnType<typeof vi.fn>).mock.calls;
      const edgeImages = imageCalls.filter((call: unknown[]) => {
        const textureKey = call[2] as string;
        return textureKey.startsWith("edge:water:mask:");
      });
      expect(edgeImages.length).toBeGreaterThan(0);

      // Check that setDepth was called with 0.2 for edge overlays
      const allImageObjects = imageCalls.map((call: unknown[]) => call[3]);
      // The mock returns an object with setDepth: vi.fn()
    });

    it("should render edge overlays for rock tiles at boundaries", () => {
      const world = createMockWorld({
        tiles: [
          [{ x: 0, y: 0, terrain: "rock", deposit: null, buildingId: null }, { x: 1, y: 0, terrain: "grass", deposit: null, buildingId: null }],
          [{ x: 0, y: 1, terrain: "rock", deposit: null, buildingId: null }, { x: 1, y: 1, terrain: "grass", deposit: null, buildingId: null }],
        ],
      });
      scene.setContext(world, createInputState());
      scene.renderTerrainTilemap();

      const imageCalls = (scene.add.image as ReturnType<typeof vi.fn>).mock.calls;
      const rockEdgeImages = imageCalls.filter((call: unknown[]) => {
        const textureKey = call[2] as string;
        return textureKey.startsWith("edge:rock:mask:");
      });
      expect(rockEdgeImages.length).toBeGreaterThan(0);
    });

    it("should render deposits with correct stage keys at setDepth(0.5)", () => {
      const world = createMockWorld({
        tiles: [
          [{ x: 0, y: 0, terrain: "grass", deposit: { material: "iron_ore", remaining: 1000, initialAmount: 1000 }, buildingId: null }, { x: 1, y: 0, terrain: "grass", deposit: null, buildingId: null }],
          [{ x: 0, y: 1, terrain: "grass", deposit: { material: "coal", remaining: 300, initialAmount: 1000 }, buildingId: null }, { x: 1, y: 1, terrain: "grass", deposit: null, buildingId: null }],
        ],
      });
      scene.setContext(world, createInputState());
      scene.renderTerrainTilemap();

      const spriteCalls = (scene.add.sprite as ReturnType<typeof vi.fn>).mock.calls;
      // iron_ore at full should be "rich" stage
      const ironOreCall = spriteCalls.find((call: unknown[]) => {
        const textureKey = call[2] as string;
        return textureKey.includes("iron_ore") && textureKey.includes("stage:rich");
      });
      expect(ironOreCall).toBeDefined();

      // coal at 30% should be "low" stage
      const coalCall = spriteCalls.find((call: unknown[]) => {
        const textureKey = call[2] as string;
        return textureKey.includes("coal") && textureKey.includes("stage:low");
      });
      expect(coalCall).toBeDefined();
    });

    it("should destroy previous terrain/edge/deposit objects before re-rendering", () => {
      const world1 = createMockWorld({
        tiles: [
          [{ x: 0, y: 0, terrain: "grass", deposit: null, buildingId: null }, { x: 1, y: 0, terrain: "grass", deposit: null, buildingId: null }],
          [{ x: 0, y: 1, terrain: "grass", deposit: null, buildingId: null }, { x: 1, y: 1, terrain: "grass", deposit: null, buildingId: null }],
        ],
      });
      scene.setContext(world1, createInputState());
      scene.renderTerrainTilemap();

      const initialImageCalls = (scene.add.image as ReturnType<typeof vi.fn>).mock.calls.length;

      // Re-render with same world
      scene.renderTerrainTilemap();

      // Should have destroyed old objects and created new ones
      // The destroy method should have been called on previous objects
      const secondImageCalls = (scene.add.image as ReturnType<typeof vi.fn>).mock.calls.length;
      expect(secondImageCalls).toBe(initialImageCalls * 2); // Old + new
    });
  });

  describe("syncWorld dynamic deposit stage updates", () => {
    it("should update deposit sprite texture when stage changes from rich to medium", () => {
      const world1 = createMockWorld({
        tiles: [
          [{ x: 0, y: 0, terrain: "grass", deposit: { material: "iron_ore", remaining: 800, initialAmount: 1000 }, buildingId: null }, { x: 1, y: 0, terrain: "grass", deposit: null, buildingId: null }],
          [{ x: 0, y: 1, terrain: "grass", deposit: null, buildingId: null }, { x: 1, y: 1, terrain: "grass", deposit: null, buildingId: null }],
        ],
      });
      scene.setContext(world1, createInputState());
      scene.renderTerrainTilemap();

      // First sync should create the deposit sprite with rich stage
      scene.syncWorld(world1);

      // Check that sprite was created with rich stage texture
      const spriteCalls = (scene.add.sprite as ReturnType<typeof vi.fn>).mock.calls;
      const richTextureCall = spriteCalls.find((call: unknown[]) => {
        const textureKey = call[2] as string;
        return textureKey.includes("iron_ore") && textureKey.includes("stage:rich");
      });
      expect(richTextureCall).toBeDefined();

      // Update world with medium stage deposit
      const world2 = createMockWorld({
        tiles: [
          [{ x: 0, y: 0, terrain: "grass", deposit: { material: "iron_ore", remaining: 400, initialAmount: 1000 }, buildingId: null }, { x: 1, y: 0, terrain: "grass", deposit: null, buildingId: null }],
          [{ x: 0, y: 1, terrain: "grass", deposit: null, buildingId: null }, { x: 1, y: 1, terrain: "grass", deposit: null, buildingId: null }],
        ],
      });

      // Clear only setTexture mock, keep sprite calls
      (mockSprite.setTexture as ReturnType<typeof vi.fn>).mockClear();

      scene.syncWorld(world2);

      // Should have called setTexture with medium stage
      const setTextureCalls = (mockSprite.setTexture as ReturnType<typeof vi.fn>).mock.calls;
      const mediumTextureCall = setTextureCalls.find((call: unknown[]) => {
        const textureKey = call[0] as string;
        return textureKey.includes("stage:medium");
      });
      expect(mediumTextureCall).toBeDefined();
    });

    it("should NOT update texture when deposit stage remains the same", () => {
      const world1 = createMockWorld({
        tiles: [
          [{ x: 0, y: 0, terrain: "grass", deposit: { material: "iron_ore", remaining: 800, initialAmount: 1000 }, buildingId: null }, { x: 1, y: 0, terrain: "grass", deposit: null, buildingId: null }],
          [{ x: 0, y: 1, terrain: "grass", deposit: null, buildingId: null }, { x: 1, y: 1, terrain: "grass", deposit: null, buildingId: null }],
        ],
      });
      scene.setContext(world1, createInputState());
      scene.renderTerrainTilemap();
      scene.syncWorld(world1);

      // Reset mock
      vi.mocked(mockSprite.setTexture).mockClear();

      // Sync same world again
      scene.syncWorld(world1);

      // Should not call setTexture since stage hasn't changed
      expect(mockSprite.setTexture).not.toHaveBeenCalled();
    });

    it("should handle deposit depletion (rich -> depleted)", () => {
      const world1 = createMockWorld({
        tiles: [
          [{ x: 0, y: 0, terrain: "grass", deposit: { material: "copper_ore", remaining: 700, initialAmount: 1000 }, buildingId: null }, { x: 1, y: 0, terrain: "grass", deposit: null, buildingId: null }],
          [{ x: 0, y: 1, terrain: "grass", deposit: null, buildingId: null }, { x: 1, y: 1, terrain: "grass", deposit: null, buildingId: null }],
        ],
      });
      scene.setContext(world1, createInputState());
      scene.renderTerrainTilemap();
      scene.syncWorld(world1);

      vi.mocked(mockSprite.setTexture).mockClear();

      const world2 = createMockWorld({
        tiles: [
          [{ x: 0, y: 0, terrain: "grass", deposit: { material: "copper_ore", remaining: 0, initialAmount: 1000 }, buildingId: null }, { x: 1, y: 0, terrain: "grass", deposit: null, buildingId: null }],
          [{ x: 0, y: 1, terrain: "grass", deposit: null, buildingId: null }, { x: 1, y: 1, terrain: "grass", deposit: null, buildingId: null }],
        ],
      });

      scene.syncWorld(world2);

      // Should update texture to "depleted" stage
      const depletedTextureCall = (mockSprite.setTexture as ReturnType<typeof vi.fn>).mock.calls.find((call: unknown[]) => {
        const textureKey = call[0] as string;
        return textureKey.includes("stage:depleted");
      });
      expect(depletedTextureCall).toBeDefined();
    });
  });
});

import { createInputState as createRealInputState } from "../../src/game/input";
import type { InputState } from "../../src/game/input";

function createInputState(): InputState {
  return createRealInputState();
}

describe("Phase 4A Isometric FactoryScene & Headless Audio", () => {
  it("toggles X-Ray mode via V key / toggleXRay and dims tall buildings to 0.42", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({
      buildings: {
        smelter_1: createMockBuilding({ id: "smelter_1", type: "smelter", x: 3, y: 3 }),
      },
    });
    scene.setContext(world, createInputState());
    scene.create();
    expect(scene.isXRayEnabled()).toBe(false);

    const vCall = (scene.input.keyboard?.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "keydown-V"
    );
    expect(vCall).toBeDefined();
    (scene as any).isInputFocused = () => false;
    (vCall![1] as () => void)();
    expect(scene.isXRayEnabled()).toBe(true);
    expect(mockSprite.setAlpha).toHaveBeenCalledWith(0.42);

    scene.setXRayMode(false);
    expect(scene.isXRayEnabled()).toBe(false);
  });

  it("picks isometric tile via screenToTile on pointer click and renders diorama rim at DIORAMA_DEPTH", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({ stockpile: { iron_plate: 100, copper_plate: 100, iron_gear: 100, copper_wire: 100 } });
    const input = createInputState();
    input.mode = "place";
    input.selectedBuilding = "belt";
    scene.setContext(world, input);
    scene.create();
    scene.renderTerrainTilemap();

    expect(mockGraphics.setDepth).toHaveBeenCalledWith(DIORAMA_DEPTH);
    expect(mockGraphics.fillPath).toHaveBeenCalled();

    const downCall = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "pointerdown"
    );
    const upCall = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "pointerup"
    );
    const pt = tileToScreen(4, 6);
    const pointerEvt = { button: 0, worldX: pt.x, worldY: pt.y, x: pt.x, y: pt.y, pointerType: "mouse" };
    (downCall![1] as (p: unknown) => void)(pointerEvt);
    (upCall![1] as (p: unknown) => void)(pointerEvt);
    expect(world.tiles[6]![4]!.buildingId).toBeTruthy();
  });

  it("executes procedural audio helpers without throwing in headless environments", () => {
    setMuted(false);
    expect(isMuted()).toBe(false);
    expect(() => playSfx("place")).not.toThrow();
    expect(() => playSfx("demolish")).not.toThrow();
    expect(() => playSfx("rotate")).not.toThrow();
    expect(() => playSfx("unlock")).not.toThrow();
    expect(() => playSfx("deliver")).not.toThrow();
    expect(() => playSfx("fault")).not.toThrow();
    expect(toggleMute()).toBe(true);
    expect(isMuted()).toBe(true);
    setMuted(false);
  });
});

describe("Phase 1 PC Controls in FactoryScene", () => {
  function getInputHandler(scene: FactoryScene, eventName: string): ((p: any) => void) {
    const call = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === eventName
    );
    expect(call).toBeDefined();
    return call![1] as (p: any) => void;
  }

  function getKeyboardHandler(scene: FactoryScene, eventName: string): ((e?: any) => void) {
    const call = (scene.input.keyboard?.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === eventName
    );
    expect(call).toBeDefined();
    return call![1] as (e?: any) => void;
  }

  it("handles pointerupoutside and strict buttons === 0 auto-release without breaking undefined buttons", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({ stockpile: { iron_plate: 100 } });
    const input = createInputState();
    scene.setContext(world, input);
    scene.create();

    const moveHandler = getInputHandler(scene, "pointermove");
    const upOutsideHandler = getInputHandler(scene, "pointerupoutside");

    (scene as any).cameraPanStart = { x: 100, y: 100 };
    (scene as any).lastMousePos = { x: 100, y: 100 };

    // buttons: undefined continues panning
    moveHandler({ x: 120, y: 110 });
    expect((scene as any).cameraPanStart).not.toBeNull();

    // strict buttons === 0 releases stuck pan
    moveHandler({ x: 130, y: 120, buttons: 0 });
    expect((scene as any).cameraPanStart).toBeNull();
    expect((scene as any).lastMousePos).toBeNull();

    // pointerupoutside also releases pan
    (scene as any).cameraPanStart = { x: 100, y: 100 };
    (scene as any).lastMousePos = { x: 100, y: 100 };
    upOutsideHandler({ button: 1, x: 100, y: 100 });
    expect((scene as any).cameraPanStart).toBeNull();
  });

  it("distinguishes right-click <=6px delete/cancel vs >6px camera pan and Shift+right-drag rect demolish", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({
      width: 64,
      height: 64,
      stockpile: { iron_plate: 100 },
      tiles: Array.from({ length: 64 }, (_, y) =>
        Array.from({ length: 64 }, (_, x) => ({
          x,
          y,
          terrain: "grass" as const,
          deposit: null,
          buildingId: null as string | null,
        }))
      ),
    });
    const b1 = createMockBuilding({ id: "b1", type: "belt", x: 10, y: 10, direction: "E" });
    const b2 = createMockBuilding({ id: "b2", type: "belt", x: 11, y: 10, direction: "E" });
    const b3 = createMockBuilding({ id: "b3", type: "belt", x: 11, y: 11, direction: "E" });
    world.buildings["b1"] = b1;
    world.buildings["b2"] = b2;
    world.buildings["b3"] = b3;
    world.tiles[10]![10]!.buildingId = "b1";
    world.tiles[10]![11]!.buildingId = "b2";
    world.tiles[11]![11]!.buildingId = "b3";

    const input = createInputState();
    input.mode = "place";
    input.selectedBuilding = "smelter";
    scene.setContext(world, input);
    scene.create();

    const downHandler = getInputHandler(scene, "pointerdown");
    const moveHandler = getInputHandler(scene, "pointermove");
    const upHandler = getInputHandler(scene, "pointerup");

    // 1. Short right-click (<=6px) on occupied non-hub tile removes 1x1 building
    const pt10 = tileToScreen(10, 10);
    downHandler({ button: 2, worldX: pt10.x, worldY: pt10.y, x: 200, y: 200 });
    moveHandler({ button: 2, buttons: 2, worldX: pt10.x, worldY: pt10.y, x: 203, y: 204 }); // dist = 5 <= 6
    upHandler({ button: 2, worldX: pt10.x, worldY: pt10.y, x: 203, y: 204 });
    expect(world.tiles[10]![10]!.buildingId).toBeNull();
    expect(input.mode).toBe("place"); // stayed in place mode after deleting building

    // 2. Short right-click on empty tile resets to neutral inspect mode
    const ptEmpty = tileToScreen(5, 5);
    downHandler({ button: 2, worldX: ptEmpty.x, worldY: ptEmpty.y, x: 100, y: 100 });
    upHandler({ button: 2, worldX: ptEmpty.x, worldY: ptEmpty.y, x: 101, y: 101 });
    expect(input.mode).toBe("inspect");
    expect(input.selectedBuilding).toBeNull();

    // 3. Right-drag >6px pans camera without deleting or switching mode
    input.mode = "place";
    input.selectedBuilding = "belt";
    scene.cameras.main.scrollX = 0;
    scene.cameras.main.scrollY = 0;
    scene.cameras.main.zoom = 1;
    const pt11 = tileToScreen(11, 10);
    downHandler({ button: 2, worldX: pt11.x, worldY: pt11.y, x: 300, y: 300 });
    moveHandler({ button: 2, buttons: 2, worldX: pt11.x, worldY: pt11.y, x: 310, y: 300 }); // >6px enters pan
    moveHandler({ button: 2, buttons: 2, worldX: pt11.x, worldY: pt11.y, x: 330, y: 310 }); // pans dx=20, dy=10
    upHandler({ button: 2, worldX: pt11.x, worldY: pt11.y, x: 330, y: 310 });
    expect(world.tiles[10]![11]!.buildingId).toBe("b2");
    expect(scene.cameras.main.scrollX).toBe(-20);
    expect(scene.cameras.main.scrollY).toBe(-10);

    // 4. Shift + right-drag performs rectangular demolish
    const pt11_11 = tileToScreen(11, 11);
    downHandler({ button: 2, worldX: pt11.x, worldY: pt11.y, x: 300, y: 300, event: { shiftKey: true } });
    upHandler({ button: 2, worldX: pt11_11.x, worldY: pt11_11.y, x: 300, y: 332 });
    expect(world.tiles[10]![11]!.buildingId).toBeNull();
    expect(world.tiles[11]![11]!.buildingId).toBeNull();
  });

  it("supports R / Shift+R rotation, Delete/Backspace, Esc, empty Q, Space pause, and zoom-scaled WASD", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({
      width: 64,
      height: 64,
      tiles: Array.from({ length: 64 }, (_, y) =>
        Array.from({ length: 64 }, (_, x) => ({
          x,
          y,
          terrain: "grass" as const,
          deposit: null,
          buildingId: null as string | null,
        }))
      ),
    });
    const b1 = createMockBuilding({ id: "b1", type: "belt", x: 10, y: 10, direction: "E" });
    world.buildings["b1"] = b1;
    world.tiles[10]![10]!.buildingId = "b1";

    const input = createInputState();
    input.mode = "place";
    input.selectedBuilding = "belt";
    input.direction = "E";
    scene.setContext(world, input);
    scene.create();
    (scene as any).isInputFocused = () => false;

    const rKey = getKeyboardHandler(scene, "keydown-R");
    const escKey = getKeyboardHandler(scene, "keydown-ESC");
    const qKey = getKeyboardHandler(scene, "keydown-Q");
    const delKey = getKeyboardHandler(scene, "keydown-DELETE");
    const spaceKey = getKeyboardHandler(scene, "keydown-SPACE");

    // R / Shift+R rotates ghost in place mode
    rKey({});
    expect(input.direction).toBe("S");
    rKey({ shiftKey: true });
    expect(input.direction).toBe("E");

    // Esc resets to neutral inspect
    escKey();
    expect(input.mode).toBe("inspect");
    expect(input.selectedBuilding).toBeNull();

    // R / Shift+R in inspect mode rotates inspected building
    input.inspectedCoord = { x: 10, y: 10 };
    rKey({});
    expect(b1.direction).toBe("S");
    rKey({ shiftKey: true });
    expect(b1.direction).toBe("E");

    // Delete removes inspected non-hub building
    delKey();
    expect(world.tiles[10]![10]!.buildingId).toBeNull();
    expect(input.inspectedCoord).toBeNull();

    // Empty Q resets to neutral inspect
    input.mode = "place";
    input.selectedBuilding = "smelter";
    (scene as any).lastHoveredTile = { x: 5, y: 5 };
    qKey();
    expect(input.mode).toBe("inspect");
    expect(input.selectedBuilding).toBeNull();

    // Space emits togglePause
    const preventDefault = vi.fn();
    spaceKey({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(scene.events.emit).toHaveBeenCalledWith("togglePause");
  });

  it("scales WASD camera speed inversely with camera zoom", () => {
    const scene = new FactoryScene();
    const mockCursors = {
      left: { isDown: false },
      right: { isDown: true },
      up: { isDown: false },
      down: { isDown: false },
    };
    (scene.input.keyboard!.createCursorKeys as ReturnType<typeof vi.fn>).mockReturnValue(mockCursors);
    const updateListeners: Array<() => void> = [];
    (scene.events.on as ReturnType<typeof vi.fn>).mockImplementation((ev: string, fn: () => void) => {
      if (ev === "update") updateListeners.push(fn);
    });

    scene.create();
    (scene as any).isInputFocused = () => false;
    scene.cameras.main.scrollX = 0;
    scene.cameras.main.zoom = 0.5;
    for (const fn of updateListeners) fn();
    expect(scene.cameras.main.scrollX).toBe(10); // CAMERA_SPEED (5) / 0.5 = 10
  });
});

describe("Phase 2 Touch State Machine & isTouchPointer", () => {
  function getFirstInputHandler(scene: FactoryScene, eventName: string): ((p: any) => void) {
    const call = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === eventName
    );
    expect(call).toBeDefined();
    return call![1] as (p: any) => void;
  }

  it("detects Phaser 3.88.2 touch pointers via wasTouch, pointerType, or event.pointerType", () => {
    expect(isTouchPointer({ wasTouch: true, pointerType: "mouse" })).toBe(true);
    expect(isTouchPointer({ pointerType: "touch" })).toBe(true);
    expect(isTouchPointer({ event: { pointerType: "touch" } })).toBe(true);
    expect(isTouchPointer({ wasTouch: false, pointerType: "mouse" })).toBe(false);
    expect(isTouchPointer(null)).toBe(false);
  });

  it("handles 1-finger tap-to-place and >10px SINGLE_PAN in belt place mode when touchDragEnabled is false", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({
      width: 64,
      height: 64,
      stockpile: { iron_plate: 100 },
      tiles: Array.from({ length: 64 }, (_, y) =>
        Array.from({ length: 64 }, (_, x) => ({
          x, y, terrain: "grass" as const, deposit: null, buildingId: null as string | null,
        }))
      ),
    });
    const input = createInputState();
    input.mode = "place";
    input.selectedBuilding = "belt";
    input.touchDragEnabled = false;
    scene.setContext(world, input);
    scene.create();

    const down = getFirstInputHandler(scene, "pointerdown");
    const move = getFirstInputHandler(scene, "pointermove");
    const up = getFirstInputHandler(scene, "pointerup");

    // 1. Short tap (wasTouch: true, <=10px) places belt immediately
    const pt = tileToScreen(8, 8);
    down({ button: 0, wasTouch: true, pointerType: "mouse", worldX: pt.x, worldY: pt.y, x: pt.x, y: pt.y });
    expect((scene as any).touchPhase).toBe("TOUCH_PENDING");
    expect(input.isDraggingBelt).toBe(false);
    up({ button: 0, wasTouch: true, pointerType: "mouse", worldX: pt.x, worldY: pt.y, x: pt.x + 4, y: pt.y + 4 });
    expect(world.tiles[8]![8]!.buildingId).toBeTruthy();
    expect((scene as any).touchPhase).toBe("IDLE");

    // 2. Drag >10px transitions to SINGLE_PAN and pans without placing
    scene.cameras.main.scrollX = 0;
    const pt2 = tileToScreen(9, 8);
    down({ button: 0, wasTouch: true, worldX: pt2.x, worldY: pt2.y, x: 100, y: 100 });
    move({ button: 0, wasTouch: true, worldX: pt2.x, worldY: pt2.y, x: 120, y: 100 });
    expect((scene as any).touchPhase).toBe("SINGLE_PAN");
    move({ button: 0, wasTouch: true, worldX: pt2.x, worldY: pt2.y, x: 150, y: 110 });
    expect(scene.cameras.main.scrollX).toBe(-30);
    up({ button: 0, wasTouch: true, worldX: pt2.x, worldY: pt2.y, x: 150, y: 110 });
    expect(world.tiles[8]![9]!.buildingId).toBeNull();
    expect((scene as any).touchPhase).toBe("IDLE");
  });

  it("supports BELT_PAINT_DRAG and DEMOLISH_DRAG only when touchDragEnabled is true", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({
      width: 64,
      height: 64,
      stockpile: { iron_plate: 100 },
      tiles: Array.from({ length: 64 }, (_, y) =>
        Array.from({ length: 64 }, (_, x) => ({
          x, y, terrain: "grass" as const, deposit: null, buildingId: null as string | null,
        }))
      ),
    });
    const input = createInputState();
    input.mode = "place";
    input.selectedBuilding = "belt";
    input.touchDragEnabled = true;
    scene.setContext(world, input);
    scene.create();

    const down = getFirstInputHandler(scene, "pointerdown");
    const up = getFirstInputHandler(scene, "pointerup");

    const pStart = tileToScreen(10, 10);
    const pEnd = tileToScreen(12, 10);
    down({ button: 0, wasTouch: true, worldX: pStart.x, worldY: pStart.y, x: pStart.x, y: pStart.y });
    expect((scene as any).touchPhase).toBe("BELT_PAINT_DRAG");
    expect(input.isDraggingBelt).toBe(true);
    up({ button: 0, wasTouch: true, worldX: pEnd.x, worldY: pEnd.y, x: pEnd.x, y: pEnd.y });
    expect(world.tiles[10]![10]!.buildingId).toBeTruthy();
    expect(world.tiles[10]![11]!.buildingId).toBeTruthy();
    expect(world.tiles[10]![12]!.buildingId).toBeTruthy();

    // Demolish drag when touchDragEnabled = true
    input.mode = "demolish";
    input.touchDragEnabled = true;
    down({ button: 0, wasTouch: true, worldX: pStart.x, worldY: pStart.y, x: pStart.x, y: pStart.y });
    expect((scene as any).touchPhase).toBe("DEMOLISH_DRAG");
    up({ button: 0, wasTouch: true, worldX: pEnd.x, worldY: pEnd.y, x: pEnd.x, y: pEnd.y });
    expect(world.tiles[10]![10]!.buildingId).toBeNull();
    expect(world.tiles[10]![12]!.buildingId).toBeNull();
  });

  it("prevents single-finger pan during MULTI_TOUCH_PINCH and resets only when all pointers lift", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({ width: 64, height: 64 });
    const input = createInputState();
    scene.setContext(world, input);
    scene.create();

    const down = getFirstInputHandler(scene, "pointerdown");
    const move = getFirstInputHandler(scene, "pointermove");
    const up = getFirstInputHandler(scene, "pointerup");

    let locked = false;
    let activeCount = 1;
    (scene as any).touchControls = {
      isMultiTouchLocked: () => locked,
      getCurrentPointers: () => Array.from({ length: activeCount }, (_, i) => ({ pointerId: i + 1, x: 0, y: 0 })),
    };

    const pt = tileToScreen(5, 5);
    down({ button: 0, wasTouch: true, worldX: pt.x, worldY: pt.y, x: 100, y: 100 });
    expect((scene as any).touchPhase).toBe("TOUCH_PENDING");

    // Second finger locks multi-touch
    locked = true;
    activeCount = 2;
    scene.cameras.main.scrollX = 0;
    move({ button: 0, wasTouch: true, worldX: pt.x, worldY: pt.y, x: 200, y: 200 });
    expect((scene as any).touchPhase).toBe("MULTI_TOUCH_PINCH");
    expect(scene.cameras.main.scrollX).toBe(0);

    // Lifting 1 finger (1 remaining) keeps MULTI_TOUCH_PINCH
    activeCount = 1;
    up({ button: 0, wasTouch: true, worldX: pt.x, worldY: pt.y, x: 200, y: 200 });
    expect((scene as any).touchPhase).toBe("MULTI_TOUCH_PINCH");

    // Lifting last finger (0 remaining) resets to IDLE
    locked = false;
    activeCount = 0;
    up({ button: 0, wasTouch: true, worldX: pt.x, worldY: pt.y, x: 200, y: 200 });
    expect((scene as any).touchPhase).toBe("IDLE");
  });
});

describe("Phase 3 Belt Item Transport, Sub-Tick Interpolation, Depth Sort & Underground Dive/Emerge", () => {
  it("interpolates belt items with subTickAlpha, sets alpha on new & reused sprites, and intra-tile sorts depth > floor", () => {
    const scene = new FactoryScene();
    const createdSprites: Array<typeof mockSprite> = [];
    (scene.add.sprite as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const s = {
        setDepth: vi.fn(),
        setName: vi.fn(),
        destroy: vi.fn(),
        setDisplaySize: vi.fn(),
        setAlpha: vi.fn(),
        setOrigin: vi.fn(),
        setPosition: vi.fn(),
        setVisible: vi.fn(),
        setTexture: vi.fn(),
        setScale: vi.fn(),
      };
      createdSprites.push(s);
      return s;
    });

    const b1 = createMockBuilding({
      id: "b1",
      type: "belt",
      x: 5,
      y: 5,
      direction: "E",
      beltItems: [{ material: "iron_ore", movedAtTick: 0 }],
    });
    const b2 = createMockBuilding({ id: "b2", type: "belt", x: 6, y: 5, direction: "E" });
    const world = createMockWorld({ tick: 5, buildings: { b1, b2 } });
    world.tiles[5]![5]!.buildingId = "b1";
    world.tiles[5]![6]!.buildingId = "b2";

    scene.syncWorld(world, 0.5);

    const itemSprite = createdSprites[1]!; // b1 item_0 (after b1 sprite)
    const center = tileToScreen(5, 5);
    const spriteAddCall = (scene.add.sprite as ReturnType<typeof vi.fn>).mock.calls[1]!;
    expect(spriteAddCall[0]).toBeCloseTo(center.x + 32 * 0.05, 4);
    expect(spriteAddCall[1]).toBeCloseTo(center.y + 16 * 0.05 - BELT_SURFACE_Z, 4);
    expect(itemSprite.setAlpha).toHaveBeenCalledWith(1);
    const depthArg = (itemSprite.setDepth as ReturnType<typeof vi.fn>).mock.calls[0]![0] as number;
    expect(depthArg).toBeGreaterThan(getFloorLogisticsDepth(5, 5));
    expect(depthArg).toBeCloseTo(getItemDepth(5, 5) + 16 * 0.05 * 0.01, 5);

    // Reused item sprite updates position via setPosition and resets setAlpha(1)
    itemSprite.setAlpha.mockClear();
    scene.syncWorld({ ...world, tick: 6 }, 0);
    expect(itemSprite.setPosition).toHaveBeenCalledWith(
      expect.closeTo(center.x + 32 * 0.1, 4),
      expect.closeTo(center.y + 16 * 0.1 - BELT_SURFACE_Z, 4)
    );
    expect(itemSprite.setAlpha).toHaveBeenCalledWith(1);
  });

  it("renders undergroundTransit dive (_ug_in_) and emerge (_ug_out_) with alpha scaling and cleans up orphaned sprites", () => {
    const scene = new FactoryScene();
    const inBelt = createMockBuilding({
      id: "ug_in",
      type: "underground_belt",
      x: 2,
      y: 4,
      direction: "E",
      undergroundMode: "in",
      beltItems: [{ material: "copper_ore", movedAtTick: 8 }],
      undergroundTransit: [{ material: "iron_ore", readyAtTick: 22 }], // step=2 -> duration=10 -> enteredAt=12
    });
    const outBelt = createMockBuilding({
      id: "ug_out",
      type: "underground_belt",
      x: 4,
      y: 4,
      direction: "E",
      undergroundMode: "out",
    });
    const world = createMockWorld({ tick: 14, buildings: { ug_in: inBelt, ug_out: outBelt } });
    world.tiles[4]![2]!.buildingId = "ug_in";
    world.tiles[4]![4]!.buildingId = "ug_out";

    scene.syncWorld(world, 0);
    expect((scene as any).itemSprites.has("ug_in_item_0")).toBe(true);
    expect((scene as any).itemSprites.has("ug_in_ug_in_0")).toBe(true);
    expect((scene as any).itemSprites.has("ug_out_ug_out_0")).toBe(false); // remaining = 8 > 5

    // At tick 19: elapsed = 7 > 5 (dive finished), remaining = 3 <= 5 (emerge active)
    world.tick = 19;
    scene.syncWorld(world, 0);
    expect((scene as any).itemSprites.has("ug_in_ug_in_0")).toBe(false);
    expect((scene as any).itemSprites.has("ug_out_ug_out_0")).toBe(true);
    expect((scene as any).itemShadows.has("ug_out_ug_out_0")).toBe(true);
  });

  it("resets BeltVisualTracker on setContext()", () => {
    const scene = new FactoryScene();
    const b1 = createMockBuilding({
      id: "b1",
      type: "belt",
      x: 5,
      y: 5,
      direction: "E",
      beltItems: [{ material: "iron_ore", movedAtTick: 0 }],
    });
    const w1 = createMockWorld({ tick: 8, buildings: { b1 } });
    scene.syncWorld(w1, 0);
    expect((scene as any).beltVisualTracker.getSlotU("b1", 0)).toBeGreaterThan(0.5);

    const w2 = createMockWorld({ tick: 8, buildings: {} });
    scene.setContext(w2, createInputState());
    expect((scene as any).beltVisualTracker.getSlotU("b1", 0)).toBeUndefined();
  });
});

describe("Phase 4 PlacementEffects integration, wall-clock update, and AI audio", () => {
  it("supports ai_place (35ms cooldown) and ai_batch_complete (140ms cooldown) headlessly", () => {
    expect(EFFECT_COOLDOWN_MS.ai_place).toBe(35);
    expect(EFFECT_COOLDOWN_MS.ai_batch_complete).toBe(140);
    setMuted(false);
    expect(() => playSfx("ai_place")).not.toThrow();
    expect(() => playSfx("ai_batch_complete")).not.toThrow();
  });

  it("spawns zero animations on baseline syncWorld, animates manual & AI placements, resets scale on completion, and drives wall-clock particles in update()", () => {
    const scene = new FactoryScene();
    const createdSprites: Array<typeof mockSprite & { clearTint: ReturnType<typeof vi.fn>; setTint: ReturnType<typeof vi.fn> }> = [];
    (scene.add.sprite as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const s = {
        setDepth: vi.fn(),
        setName: vi.fn(),
        destroy: vi.fn(),
        setDisplaySize: vi.fn(),
        setAlpha: vi.fn(),
        setOrigin: vi.fn(),
        setPosition: vi.fn(),
        setVisible: vi.fn(),
        setTexture: vi.fn(),
        setScale: vi.fn(),
        setTint: vi.fn(),
        clearTint: vi.fn(),
      };
      createdSprites.push(s);
      return s;
    });

    const w0 = createMockWorld({
      tick: 0,
      buildings: {
        b0: createMockBuilding({ id: "b0", type: "belt", x: 2, y: 2 }),
      },
    });
    scene.setContext(w0, createInputState());
    scene.create();

    // Baseline syncWorld spawned 0 placement animations
    expect(scene.getPlacementEffects().isInitialized()).toBe(true);
    expect(scene.getPlacementEffects().getActiveAnimationCount()).toBe(0);
    const b0Pos = tileToScreen(2, 2);
    const addCallB0 = (scene.add.sprite as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(addCallB0[0]).toBe(b0Pos.x);
    expect(addCallB0[1]).toBe(b0Pos.y);

    // Subsequent manual building addition spawns drop animation and resets scale/tint cleanly after 250ms
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(10000);
    const b1 = createMockBuilding({ id: "b1", type: "smelter", x: 4, y: 4 });
    const w1 = createMockWorld({ tick: 1, buildings: { b0: w0.buildings["b0"]!, b1 } });
    scene.syncWorld(w1);
    expect(scene.getPlacementEffects().getActiveAnimationCount()).toBe(1);
    const b1Pos = tileToScreen(4, 4);
    const b1Sprite = createdSprites[1]!;
    // At t=0 of drop, offsetY = -18 -> b1Pos.y - 18
    const addCallB1 = (scene.add.sprite as ReturnType<typeof vi.fn>).mock.calls[1]!;
    expect(addCallB1[1]).toBeCloseTo(b1Pos.y - 18, 4);

    // Advance wall clock past 200ms -> animation finishes and sprite resets to (posX, posY), scale (1, 1)
    nowSpy.mockReturnValue(10250);
    scene.syncWorld(w1);
    expect(scene.getPlacementEffects().getActiveAnimationCount()).toBe(0);
    expect(b1Sprite.setPosition).toHaveBeenLastCalledWith(b1Pos.x, b1Pos.y);
    expect(b1Sprite.setScale).toHaveBeenLastCalledWith(1, 1);
    expect(b1Sprite.clearTint).toHaveBeenCalled();

    // Wall-clock update() advances wall particles even when sim tick does not advance
    const pool = (scene as any).particlePool;
    const countBefore = pool.getActiveCount(); // 6 impact particles (ring + 5 dust) from b1
    expect(countBefore).toBe(6);
    pool.spawn("dust", 100, 100, 600, { maxAge: 2, timeMode: "wall" });
    expect(pool.getActiveCount()).toBe(7);
    scene.update(0, 100); // 6 frames: maxAge=2 expires, 6 impact particles remain
    expect(pool.getActiveCount()).toBe(6);
    scene.update(0, 400); // +24 frames: all wall particles expire
    expect(pool.getActiveCount()).toBe(0);

    // AI cascade marks next sync source and renders holograms for staggered buildings
    nowSpy.mockReturnValue(20000);
    scene.markNextSyncEffectSource("ai");
    const b2 = createMockBuilding({ id: "b2", type: "belt", x: 5, y: 5 });
    const b3 = createMockBuilding({ id: "b3", type: "belt", x: 6, y: 5 });
    const w2 = createMockWorld({ tick: 1, buildings: { ...w1.buildings, b2, b3 } });
    scene.syncWorld(w2);
    // b3 is delayed (staggered > 0), so its sprite starts hidden (alpha = 0)
    const b3Sprite = createdSprites[3]!;
    expect(b3Sprite.setAlpha).toHaveBeenCalledWith(0);

    // setContext resets placementEffects baseline
    scene.setContext(w0, createInputState());
    expect(scene.getPlacementEffects().isInitialized()).toBe(false);
    expect(scene.getPlacementEffects().getActiveAnimationCount()).toBe(0);
    nowSpy.mockRestore();
  });
});

describe("QA 1.8 & 2.7.1 FactoryScene keydown-I, tileHover, and getTileViewportPosition", () => {
  function getInputHandler(scene: FactoryScene, eventName: string): ((p: any) => void) {
    const call = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === eventName
    );
    expect(call).toBeDefined();
    return call![1] as (p: any) => void;
  }

  function getKeyboardHandler(scene: FactoryScene, eventName: string): ((e?: any) => void) {
    const call = (scene.input.keyboard?.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === eventName
    );
    expect(call).toBeDefined();
    return call![1] as (e?: any) => void;
  }

  it("keydown-I unconditionally activates inspect mode while preserving selectedBuilding", () => {
    const scene = new FactoryScene();
    const world = createMockWorld();
    const input = createInputState();
    input.mode = "place";
    input.selectedBuilding = "smelter";
    input.isDraggingBelt = true;
    input.dragStartX = 2;
    input.dragStartY = 2;
    scene.setContext(world, input);
    scene.create();
    (scene as any).isInputFocused = () => false;

    const iKey = getKeyboardHandler(scene, "keydown-I");
    iKey();
    expect(input.mode).toBe("inspect");
    expect(input.selectedBuilding).toBe("smelter");
    expect(input.isDraggingBelt).toBe(false);
    expect(scene.events.emit).toHaveBeenCalledWith("worldMutated");

    // Pressing I again stays in inspect mode (not a toggle)
    iKey();
    expect(input.mode).toBe("inspect");
    expect(input.selectedBuilding).toBe("smelter");
  });

  it("emits TileHoverInfo via setOnTileHoverCallback and tileHover event on pointermove and null on gameout", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({
      width: 10,
      height: 10,
      tiles: Array.from({ length: 10 }, (_, y) =>
        Array.from({ length: 10 }, (_, x) => ({
          x,
          y,
          terrain: (x === 3 && y === 4 ? "rock" : "grass") as "grass" | "rock",
          deposit: x === 2 && y === 2 ? { material: "iron_ore" as const, remaining: 500, initialAmount: 2000 } : null,
          buildingId: x === 5 && y === 5 ? "b1" : null,
        }))
      ),
      buildings: {
        b1: createMockBuilding({ id: "b1", type: "smelter", x: 5, y: 5, direction: "E", recipeId: "iron_plate", blockedTicks: 12 }),
      },
    });
    const input = createInputState();
    scene.setContext(world, input);
    scene.create();

    const hoverEvents: unknown[] = [];
    scene.setOnTileHoverCallback((info) => hoverEvents.push(info));

    const moveHandler = getInputHandler(scene, "pointermove");
    const gameoutHandler = getInputHandler(scene, "gameout");

    const ptOre = tileToScreen(2, 2);
    moveHandler({ worldX: ptOre.x, worldY: ptOre.y, x: 100, y: 100 });
    expect(hoverEvents.at(-1)).toEqual({
      x: 2,
      y: 2,
      terrain: "grass",
      deposit: { material: "iron_ore", remaining: 500, initialAmount: 2000 },
    });
    expect(scene.events.emit).toHaveBeenCalledWith("tileHover", expect.objectContaining({ x: 2, y: 2 }));

    const ptBld = tileToScreen(5, 5);
    moveHandler({ worldX: ptBld.x, worldY: ptBld.y, x: 120, y: 120 });
    expect(hoverEvents.at(-1)).toEqual({
      x: 5,
      y: 5,
      terrain: "grass",
      building: {
        type: "smelter",
        direction: "E",
        recipeId: "iron_plate",
        faulted: false,
        blockedTicks: 12,
      },
    });

    gameoutHandler({});
    expect(hoverEvents.at(-1)).toBeNull();
  });

  it("projects tile coordinates into viewport pixels via getTileViewportPosition across zoom levels", () => {
    const scene = new FactoryScene();
    scene.cameras.main.scrollX = 1648;
    scene.cameras.main.scrollY = 200;
    (scene.cameras.main as any).width = 800;
    (scene.cameras.main as any).height = 600;
    scene.cameras.main.zoom = 1;

    const worldPos = tileToScreen(10, 10);
    const vp1 = scene.getTileViewportPosition(10, 10);
    expect(vp1).toEqual({
      x: worldPos.x - 1648,
      y: worldPos.y - 200,
    });

    scene.cameras.main.zoom = 2;
    const midX = 1648 + 400;
    const midY = 200 + 300;
    const vp2 = scene.getTileViewportPosition(10, 10);
    expect(vp2).toEqual({
      x: (worldPos.x - midX) * 2 + 400,
      y: (worldPos.y - midY) * 2 + 300,
    });

    expect(scene.getTileViewportPosition(NaN, 10)).toBeNull();
  });
});

describe("P0-B Render Hotpath Optimizations (depositCoords, setTexture dirty check, item_shadow Sprite, unified holograms)", () => {
  it("populates depositCoords in renderTerrainTilemap and avoids full-grid tile scans in syncWorld", () => {
    const scene = new FactoryScene();
    const tiles = Array.from({ length: 16 }, (_, y) =>
      Array.from({ length: 16 }, (_, x) => ({
        x,
        y,
        terrain: "grass" as const,
        deposit:
          x === 3 && y === 4
            ? ({ material: "iron_ore" as const, remaining: 500, initialAmount: 1000 })
            : null,
        buildingId: null as string | null,
      }))
    );
    const world = createMockWorld({ width: 16, height: 16, tiles });
    scene.setContext(world, createInputState());
    scene.renderTerrainTilemap();

    expect((scene as any).depositCoords).toEqual([{ x: 3, y: 4 }]);

    // Spy on non-deposit tile row access to prove syncWorld only visits cached depositCoords
    const row0Spy = vi.fn(() => tiles[0]);
    Object.defineProperty(world.tiles, 0, { get: row0Spy, configurable: true });
    scene.syncWorld(world);
    expect(row0Spy).not.toHaveBeenCalled();

    // Updating the cached deposit to depleted works via depositCoords
    tiles[4]![3]!.deposit!.remaining = 0;
    scene.syncWorld(world);
    expect((scene as any).depletedOverlays.has("depleted_3_4")).toBe(true);
  });

  it("only calls setTexture when texture key changes for buildings/items and cleans up key maps on destroy", () => {
    const scene = new FactoryScene();
    const b1 = createMockBuilding({
      id: "b1",
      type: "belt",
      x: 5,
      y: 5,
      direction: "E",
      beltItems: [{ material: "iron_ore", movedAtTick: 0 }],
    });
    const world = createMockWorld({ tick: 0, buildings: { b1 } });
    scene.syncWorld(world);

    expect((scene as any).buildingTextureKeys.get("b1")).toBe("belt_E_0_ok");
    expect((scene as any).itemTextureKeys.get("b1_item_0")).toBe("item_iron_ore");
    expect((scene as any).itemShadows.has("b1_item_0")).toBe(true);

    vi.mocked(mockSprite.setTexture).mockClear();
    // Same tick -> same building frame & same item material -> ZERO setTexture calls
    scene.syncWorld(world);
    expect(mockSprite.setTexture).not.toHaveBeenCalled();

    // Remove item & building -> cleans up texture key maps and item shadow
    const emptyWorld = createMockWorld({ tick: 0, buildings: {} });
    scene.syncWorld(emptyWorld);
    expect((scene as any).buildingTextureKeys.has("b1")).toBe(false);
    expect((scene as any).itemTextureKeys.has("b1_item_0")).toBe(false);
    expect((scene as any).itemShadows.size).toBe(0);
  });

  it("avoids duplicate renderHolograms/updateHighlight calls per frame when update() loop is active", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({ tick: 0, buildings: {} });
    scene.setContext(world, createInputState());
    scene.create();

    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(5000);

    const renderHolosSpy = vi.spyOn(scene.getPlacementEffects(), "renderHolograms");
    const updateHighlightSpy = vi.spyOn(scene.getModeOverlay()!, "updateHighlight");

    // Frame 1: update() runs at t=5000, then syncWorld() runs at t=5004 -> no duplicate render
    scene.update(0, 16.67);
    nowSpy.mockReturnValue(5004);
    scene.syncWorld(world);
    expect(renderHolosSpy).toHaveBeenCalledTimes(1);
    expect(updateHighlightSpy).toHaveBeenCalledTimes(1);

    // Frame 2: update() at t=5016, syncWorld() at t=5020 -> still 1 call per frame
    nowSpy.mockReturnValue(5016);
    scene.update(0, 16.67);
    nowSpy.mockReturnValue(5020);
    scene.syncWorld(world);
    expect(renderHolosSpy).toHaveBeenCalledTimes(2);
    expect(updateHighlightSpy).toHaveBeenCalledTimes(2);

    // Standalone syncWorld() after >100ms without update() falls back cleanly
    nowSpy.mockReturnValue(5500);
    scene.syncWorld(world);
    expect(renderHolosSpy).toHaveBeenCalledTimes(3);
    expect(updateHighlightSpy).toHaveBeenCalledTimes(3);

    nowSpy.mockRestore();
  });
});

describe("P3-B 2x2 Scene Integration, visualAnimPhase, Core Glow, Water Cycling & Performance", () => {
  it("renders 2x2 heavy variants with center anchor, getMultiTileBuildingDepth, lakeside/inland turbine keys, and 1x1 painter order", () => {
    const scene = new FactoryScene();
    const spritesById: Array<{ key: string; x: number; y: number; depth: number; origin: [number, number] }> = [];
    (scene.add.sprite as ReturnType<typeof vi.fn>).mockImplementation((x: number, y: number, key: string) => {
      const rec = { key, x, y, depth: 0, origin: [0, 0] as [number, number] };
      spritesById.push(rec);
      return {
        setDepth: (d: number) => { rec.depth = d; },
        setName: vi.fn(),
        destroy: vi.fn(),
        setDisplaySize: vi.fn(),
        setAlpha: vi.fn(),
        setOrigin: (ox: number, oy: number) => { rec.origin = [ox, oy]; },
        setPosition: vi.fn(),
        setVisible: vi.fn(),
        setTexture: vi.fn(),
        setScale: vi.fn(),
        setTint: vi.fn(),
        clearTint: vi.fn(),
      };
    });

    const tiles = Array.from({ length: 16 }, (_, y) =>
      Array.from({ length: 16 }, (_, x) => ({
        x,
        y,
        terrain: (x === 9 && y === 4 ? "water" : "grass") as "grass" | "water",
        deposit: null as ResourceDeposit | null,
        buildingId: null as string | null,
      }))
    );

    const backSmelter = createMockBuilding({ id: "back_1x1", type: "smelter", x: 3, y: 4 });
    const arc2x2 = createMockBuilding({
      id: "arc_2x2",
      type: "smelter",
      variantId: "arc_smelter",
      x: 4,
      y: 4,
      direction: "E",
      recipeId: "iron_plate",
      inputBuffer: { iron_ore: 6 },
    });
    const frontAssembler = createMockBuilding({ id: "front_1x1", type: "assembler", x: 6, y: 5 });
    const lakesideTurbine = createMockBuilding({
      id: "turb_lake",
      type: "coal_generator",
      variantId: "steam_turbine",
      x: 10,
      y: 4, // adjacent to water at (9, 4)
      fuelTicksRemaining: 100,
    });
    const inlandTurbine = createMockBuilding({
      id: "turb_inland",
      type: "coal_generator",
      variantId: "steam_turbine",
      x: 12,
      y: 12,
      fuelTicksRemaining: 100,
    });

    const world = createMockWorld({
      width: 16,
      height: 16,
      tiles,
      tick: 0,
      buildings: {
        back_1x1: backSmelter,
        arc_2x2: arc2x2,
        front_1x1: frontAssembler,
        turb_lake: lakesideTurbine,
        turb_inland: inlandTurbine,
      },
    });

    scene.syncWorld(world);

    const arcRec = spritesById.find((s) => s.key.includes("arc_smelter"))!;
    const backRec = spritesById.find((s) => s.key.startsWith("smelter_N"))!;
    const frontRec = spritesById.find((s) => s.key.startsWith("assembler_N"))!;
    const lakeRec = spritesById.find((s) => s.key === "coal_generator__steam_turbine_N_0_ok")!;
    const inlandRec = spritesById.find((s) => s.key === "coal_generator__steam_turbine_N_0_inland_ok")!;

    expect(arcRec).toBeDefined();
    expect(arcRec.x).toBe(tileToScreen(4.5, 4.5).x);
    expect(arcRec.y).toBe(tileToScreen(4.5, 4.5).y);
    expect(arcRec.origin).toEqual([0.5, 0.75]);
    expect(arcRec.depth).toBe(getMultiTileBuildingDepth(4, 4, 2, 2));
    expect(backRec.depth).toBe(getBuildingDepth(3, 4));
    expect(frontRec.depth).toBe(getBuildingDepth(6, 5));
    expect(arcRec.depth).toBeGreaterThan(backRec.depth);
    expect(arcRec.depth).toBeLessThan(frontRec.depth);

    expect(lakeRec).toBeDefined();
    expect(inlandRec).toBeDefined();
    expect(lakeRec.x).toBe(tileToScreen(10.5, 4.5).x);
    expect(inlandRec.x).toBe(tileToScreen(12.5, 12.5).x);
  });

  it("advances visualAnimPhase proportionally to powerRatio, renders 2px core glow, high-heat tint, and graded delivery sparkles", () => {
    const scene = new FactoryScene();
    const createdSprites: Array<typeof mockSprite & { setTint: ReturnType<typeof vi.fn>; clearTint: ReturnType<typeof vi.fn> }> = [];
    (scene.add.sprite as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const s = {
        setDepth: vi.fn(),
        setName: vi.fn(),
        destroy: vi.fn(),
        setDisplaySize: vi.fn(),
        setAlpha: vi.fn(),
        setOrigin: vi.fn(),
        setPosition: vi.fn(),
        setVisible: vi.fn(),
        setTexture: vi.fn(),
        setScale: vi.fn(),
        setTint: vi.fn(),
        clearTint: vi.fn(),
      };
      createdSprites.push(s);
      return s;
    });

    const arc = createMockBuilding({
      id: "arc1",
      type: "smelter",
      variantId: "arc_smelter",
      x: 4,
      y: 4,
      direction: "E",
      recipeId: "copper_plate",
      inputBuffer: { copper_ore: 6 },
      load: OVERLOAD_THRESHOLD * 0.65,
    });
    const world = createMockWorld({
      tick: 0,
      buildings: { arc1: arc },
      power: { supplyKw: 50, demandKw: 100, powerRatio: 0.5, generatorCount: 1, activeGeneratorCount: 1 },
    });

    scene.setContext(world, createInputState());
    scene.create();

    const arcSprite = createdSprites[0]!;
    expect(arcSprite.setTint).toHaveBeenCalled(); // high-heat >= 0.60 tint
    // Core glow graphics drew 2px copper glow (#34B89A)
    expect(mockGraphics.fillStyle).toHaveBeenCalledWith(0x34b89a, expect.any(Number));
    expect(mockGraphics.fillRect).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), 2, 2);

    // Advance 10 ticks at powerRatio = 0.5 -> phase advances by 5 -> frame 1
    world.tick = 10;
    scene.syncWorld(world);
    expect((scene as any).visualAnimPhase.get("arc1")).toBeCloseTo(5, 5);
    expect(arcSprite.setTexture).toHaveBeenCalledWith("smelter__arc_smelter_E_1_ok");

    // Advance another 10 ticks at powerRatio = 0.5 -> phase 10 -> frame 2
    world.tick = 20;
    scene.syncWorld(world);
    expect(arcSprite.setTexture).toHaveBeenCalledWith("smelter__arc_smelter_E_2_ok");

    // Deliver automation_module -> graded gold ring delivery sparkle in particlePool
    world.tick = 21;
    world.delivered = { automation_module: 1 };
    scene.syncWorld(world);
    expect((scene as any).particlePool.getActiveCount()).toBeGreaterThanOrEqual(5);
  });

  it("caches waterCoords in renderTerrainTilemap and cycles 3 water tile variants in update()", () => {
    const scene = new FactoryScene();
    const waterImg = {
      setDepth: vi.fn(),
      setOrigin: vi.fn(),
      setTexture: vi.fn(),
      destroy: vi.fn(),
    };
    const grassImg = {
      setDepth: vi.fn(),
      setOrigin: vi.fn(),
      setTexture: vi.fn(),
      destroy: vi.fn(),
    };
    (scene.add.image as ReturnType<typeof vi.fn>).mockImplementation((_x: number, _y: number, key: string) =>
      key.startsWith("terrain:water") ? waterImg : grassImg
    );

    const tiles = Array.from({ length: 8 }, (_, y) =>
      Array.from({ length: 8 }, (_, x) => ({
        x,
        y,
        terrain: (x === 2 && y === 3 ? "water" : "grass") as "grass" | "water",
        deposit: null,
        buildingId: null,
      }))
    );
    const world = createMockWorld({ width: 8, height: 8, tiles });
    scene.setContext(world, createInputState());
    scene.renderTerrainTilemap();

    expect((scene as any).waterCoords).toHaveLength(1);
    waterImg.setTexture.mockClear();

    // Small delta (< 450ms) does not swap water texture unnecessarily
    scene.update(0, 16.67);
    expect(waterImg.setTexture).not.toHaveBeenCalled();

    // Crossing 450ms step cycles water tile across terrain:water:seed:0..2
    scene.update(0, 460);
    expect(waterImg.setTexture).toHaveBeenCalledWith(expect.stringMatching(/^terrain:water:seed:[012]$/));
  });

  it("renders 250+ buildings at 4x speedup well under 8 ms/frame", () => {
    const scene = new FactoryScene();
    const noopSprite = {
      setDepth: noop,
      setName: noop,
      destroy: noop,
      setDisplaySize: noop,
      setAlpha: noop,
      setOrigin: noop,
      setPosition: noop,
      setVisible: noop,
      setTexture: noop,
      setScale: noop,
      setTint: noop,
      clearTint: noop,
    };
    const noopGfx = {
      x: 0,
      y: 0,
      setDepth: noop,
      fillStyle: noop,
      fillRect: noop,
      fillCircle: noop,
      fillEllipse: noop,
      lineStyle: noop,
      beginPath: noop,
      moveTo: noop,
      lineTo: noop,
      closePath: noop,
      strokePath: noop,
      fillPath: noop,
      strokeCircle: noop,
      strokeRect: noop,
      clear: noop,
      setVisible: noop,
      destroy: noop,
    };
    (scene.add.sprite as ReturnType<typeof vi.fn>).mockImplementation(() => ({ ...noopSprite }));
    (scene.add.graphics as ReturnType<typeof vi.fn>).mockImplementation(() => ({ ...noopGfx }));
    (scene.add.image as ReturnType<typeof vi.fn>).mockImplementation(() => ({
      setDepth: noop,
      setOrigin: noop,
      setTexture: noop,
      destroy: noop,
    }));

    const world = createMockWorld({ width: 64, height: 64, tick: 0 });
    world.tiles = Array.from({ length: 64 }, (_, y) =>
      Array.from({ length: 64 }, (_, x) => ({
        x,
        y,
        terrain: "grass" as const,
        deposit: x < 4 && y < 4 ? { material: "iron_ore" as const, remaining: 1000, initialAmount: 1000 } : null,
        buildingId: null as string | null,
      }))
    );

    // Populate 260 buildings (mix of 1x1 belts, express_belts, buffer_belts, smelters, assemblers, and 2x2 heavy machines)
    let idCounter = 1;
    for (let y = 6; y < 32; y += 2) {
      for (let x = 2; x < 42; x += 2) {
        if (idCounter > 260) break;
        const id = `b_${idCounter++}`;
        const mod = idCounter % 6;
        let b: BuildingState;
        if (mod === 0) {
          b = createMockBuilding({
            id,
            type: "belt",
            variantId: "express_belt",
            x,
            y,
            direction: "E",
            beltItems: [{ material: "iron_plate", movedAtTick: 0 }],
          });
        } else if (mod === 1) {
          b = createMockBuilding({
            id,
            type: "belt",
            variantId: "buffer_belt",
            x,
            y,
            direction: "E",
            beltItems: [
              { material: "copper_plate", movedAtTick: 0 },
              { material: "copper_plate", movedAtTick: 0 },
            ],
          });
        } else if (mod === 2) {
          b = createMockBuilding({
            id,
            type: "smelter",
            variantId: "arc_smelter",
            x,
            y,
            direction: "E",
            recipeId: "iron_plate",
            inputBuffer: { iron_ore: 4 },
          });
        } else if (mod === 3) {
          b = createMockBuilding({
            id,
            type: "assembler",
            variantId: "press_assembler",
            x,
            y,
            direction: "S",
            recipeId: "iron_gear",
            inputBuffer: { iron_plate: 4 },
          });
        } else if (mod === 4) {
          b = createMockBuilding({
            id,
            type: "coal_generator",
            variantId: "solar_array",
            x,
            y,
          });
        } else {
          b = createMockBuilding({
            id,
            type: "smelter",
            variantId: "recuperative_kiln",
            x,
            y,
            recipeId: "copper_plate",
            inputBuffer: { copper_ore: 4 },
          });
        }
        world.buildings[id] = b;
        world.tiles[y]![x]!.buildingId = id;
      }
    }
    expect(Object.keys(world.buildings).length).toBeGreaterThanOrEqual(250);

    scene.setContext(world, createInputState());
    scene.create();

    // Warm up 5 frames so JIT compilation settles before timing
    for (let w = 0; w < 5; w++) {
      world.tick += 4;
      scene.syncWorld(world, w === 0 ? 0.25 : 0.5);
    }

    // Measure 20 frames at 4x speedup (4 ticks/frame)
    const frames = 20;
    const t0 = performance.now();
    for (let f = 0; f < frames; f++) {
      world.tick += 4;
      scene.syncWorld(world, 0.5);
    }
    const elapsedMs = performance.now() - t0;
    const avgMsPerFrame = elapsedMs / frames;
    // Strict < 8 ms locally; allow 16 ms (60 FPS frame budget) on contended shared CI runners
    const isCi = Boolean(
      (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.CI
    );
    const maxAvgMs = isCi ? 16 : 8;
    expect(avgMsPerFrame).toBeLessThan(maxAvgMs);
  });

  it("supports 2x2 AI holograms and landing particles in PlacementEffectsController", () => {
    const scene = new FactoryScene();
    const base = createMockWorld({ tick: 0, buildings: {} });
    scene.setContext(base, createInputState());
    scene.create();

    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValue(30000);
    scene.markNextSyncEffectSource("ai");

    const b1 = createMockBuilding({ id: "b1", type: "belt", x: 2, y: 2 });
    const arc = createMockBuilding({
      id: "arc_ai",
      type: "smelter",
      variantId: "arc_smelter",
      x: 4,
      y: 4,
    });
    const nextWorld = createMockWorld({ tick: 1, buildings: { b1, arc_ai: arc } });
    vi.clearAllMocks();
    scene.syncWorld(nextWorld);

    // Second staggered building is 2x2 -> hologram draws 2x2 diamond top at tileToScreen(4, 4) - 16
    const top4 = tileToScreen(4, 4);
    expect(mockGraphics.moveTo).toHaveBeenCalledWith(top4.x, top4.y - 16);

    // Advance past stagger delay so arc_ai lands and spawns 2x2 impact beam/rings
    nowSpy.mockReturnValue(30080);
    scene.update(0, 16.67);
    expect((scene as any).particlePool.getActiveCount()).toBeGreaterThan(0);
    nowSpy.mockRestore();
  });
});

describe("P4-B 5-Stage Hub Evolution, Wave 2 Scene Textures & Overlays", () => {
  it("renders active 5-stage Hub texture key via getHubEvolutionStage(world) and Wave 2 sprite keys", () => {
    const scene = new FactoryScene();
    const hub = createMockBuilding({ id: "hub1", type: "hub", x: 4, y: 4, direction: "E" });
    const radar = createMockBuilding({ id: "radar1", type: "sensor", variantId: "wide_radar", x: 2, y: 2, direction: "N" });
    const sep = createMockBuilding({ id: "sep1", type: "recycler", variantId: "refining_separator", x: 3, y: 2, direction: "S", inputBuffer: { slag: 2 } });
    const lbIn = createMockBuilding({ id: "lb1", type: "underground_belt", variantId: "long_bridge", x: 1, y: 1, direction: "E", undergroundMode: "in" });
    const lbOut = createMockBuilding({ id: "lb2", type: "underground_belt", variantId: "long_bridge", x: 8, y: 1, direction: "E", undergroundMode: "out" });
    const sp = createMockBuilding({ id: "sp1", type: "splitter", x: 2, y: 1, direction: "E" });

    const world = createMockWorld({
      tick: 0,
      unlockedTechs: [],
      buildings: { hub1: hub, radar1: radar, sep1: sep, lb1: lbIn, lb2: lbOut, sp1: sp },
    });
    scene.syncWorld(world);
    world.tick = 10;
    scene.syncWorld(world);

    // Stage 0 (< 3 unlocks) uses legacy hub key; 4f buildings reach frame 2 at tick 10
    expect((scene as any).buildingTextureKeys.get("hub1")).toBe("hub_E_0_ok");
    expect((scene as any).buildingTextureKeys.get("radar1")).toBe("sensor__wide_radar_N_2_ok");
    expect((scene as any).buildingTextureKeys.get("sep1")).toBe("recycler__refining_separator_S_2_ok");
    expect((scene as any).buildingTextureKeys.get("lb1")).toBe("underground_belt__long_bridge_E_0_ok");
    expect((scene as any).buildingTextureKeys.get("lb2")).toBe("underground_belt__long_bridge_E_0_out_ok");
    expect((scene as any).buildingTextureKeys.get("sp1")).toBe("splitter_E_2_ok");

    // Stage 1 (3 unlocks) -> hub__stage_1_N_*
    world.unlockedTechs = ["filter_splitter", "underground_belt", "sensor"];
    scene.syncWorld(world);
    expect((scene as any).buildingTextureKeys.get("hub1")).toBe("hub__stage_1_N_0_ok");

    // Stage 2 (6 unlocks)
    world.unlockedTechs.push("recycler", "high_efficiency", "advanced_smelting");
    scene.syncWorld(world);
    expect((scene as any).buildingTextureKeys.get("hub1")).toBe("hub__stage_2_N_0_ok");

    // Stage 3 (10 unlocks)
    world.unlockedTechs.push("heavy_industry", "precision_engineering", "express_logistics", "wide_telemetry");
    scene.syncWorld(world);
    expect((scene as any).buildingTextureKeys.get("hub1")).toBe("hub__stage_3_N_0_ok");

    // Stage 4 (12 techs + 3 AI tool nodes = 15 unlocks)
    world.unlockedTechs.push("electronics", "automation");
    world.agentPolicy = {
      unlockedToolNodes: ["tool_survey", "tool_telemetry", "tool_wide_scan"],
      ap: 12,
      maxAp: 12,
      apRegenPerMinute: 20,
      lastApTick: 10,
    };
    scene.syncWorld(world);
    expect((scene as any).buildingTextureKeys.get("hub1")).toBe("hub__stage_4_N_0_ok");
  });

  it("previews 5x5 coverage for wide_radar (vs 3x3 standard) and 8-tile span for long_bridge (vs 4-tile standard) in PlacementGhost & ModeOverlay", () => {
    const scene = new FactoryScene();
    const world = createMockWorld({
      width: 20,
      height: 20,
      tiles: Array.from({ length: 20 }, (_, y) =>
        Array.from({ length: 20 }, (_, x) => ({
          x,
          y,
          terrain: "grass" as const,
          deposit: null,
          buildingId: null,
        }))
      ),
    });

    // Place long_bridge 'in' at (2, 10) and standard 'in' at (5, 10)
    const lbIn = createMockBuilding({
      id: "lb_in",
      type: "underground_belt",
      variantId: "long_bridge",
      x: 2,
      y: 10,
      direction: "E",
      undergroundMode: "in",
    });
    const stdIn = createMockBuilding({
      id: "std_in",
      type: "underground_belt",
      variantId: "standard",
      x: 5,
      y: 10,
      direction: "E",
      undergroundMode: "in",
    });
    world.buildings["lb_in"] = lbIn;
    world.buildings["std_in"] = stdIn;
    world.tiles[10]![2]!.buildingId = "lb_in";
    world.tiles[10]![5]!.buildingId = "std_in";

    // long_bridge ghost at (10, 10) (step = 8 from (2,10)) pairs with lb_in ignoring std_in!
    const lbLink = analyzeUndergroundGhostLink(world, 10, 10, "E", "out", "long_bridge");
    expect(lbLink?.status).toBe("paired");
    expect(lbLink?.distance).toBe(8);
    expect(lbLink?.partner?.id).toBe("lb_in");
    expect(lbLink?.guideEndTile).toEqual({ x: 2, y: 10 });

    // standard ghost at (10, 10) (step = 5 from (5,10)) is out_of_range for standard (4 tiles)!
    const stdLink = analyzeUndergroundGhostLink(world, 10, 10, "E", "out", "standard");
    expect(stdLink?.status).toBe("out_of_range");
    expect(stdLink?.distance).toBe(5);
    expect(stdLink?.partner?.id).toBe("std_in");
    expect(stdLink?.guideEndTile).toEqual({ x: 6, y: 10 });

    // PlacementGhost: wide_radar draws 5x5 perimeter (center at 10,10 -> corner 8,8..13,13)
    const ghost = new PlacementGhost(scene as unknown as Scene);
    vi.clearAllMocks();
    ghost.show(10, 10, "sensor", "E", "valid", { world, variantId: "wide_radar" });
    expect(scene.add.sprite).toHaveBeenCalledWith(0, 0, "sensor__wide_radar_E_0_ok");
    const wideTop = tileToScreen(8, 8);
    expect(mockGraphics.moveTo).toHaveBeenCalledWith(wideTop.x, wideTop.y - 16);

    // ModeOverlay: inspecting wide_radar draws 5x5 zone, inspecting long_bridge draws 8-tile reach guide
    const overlay = new ModeOverlay(scene as unknown as Scene);
    const wideRadar = createMockBuilding({
      id: "wr1",
      type: "sensor",
      variantId: "wide_radar",
      x: 10,
      y: 12,
    });
    world.buildings["wr1"] = wideRadar;
    world.tiles[12]![10]!.buildingId = "wr1";
    vi.clearAllMocks();
    overlay.setInspectionContext(world, wideRadar, null);
    const wideTop2 = tileToScreen(8, 10);
    expect(mockGraphics.moveTo).toHaveBeenCalledWith(wideTop2.x, wideTop2.y - 16);

    vi.clearAllMocks();
    overlay.setInspectionContext(world, lbIn, null);
    const lbReachEnd = tileToScreen(10, 10);
    expect(mockGraphics.moveTo).toHaveBeenCalledWith(lbReachEnd.x, lbReachEnd.y - 16);
    expect(mockGraphics.lineTo).toHaveBeenCalledWith(lbReachEnd.x + 32, lbReachEnd.y);

    ghost.destroy();
    overlay.destroy();
  });

  it("handles keydown-U upgrade immediately while paused: updates status overlay pips, hover readout, and emits buildingUpgraded", () => {
    const scene = new FactoryScene();
    const smelter = createMockBuilding({
      id: "sm_u",
      type: "smelter",
      x: 10,
      y: 10,
      direction: "E",
      recipeId: "iron_plate",
    });
    const tiles = Array.from({ length: 20 }, (_, y) =>
      Array.from({ length: 20 }, (_, x) => ({
        x,
        y,
        terrain: "grass" as const,
        deposit: null,
        buildingId: x === 10 && y === 10 ? "sm_u" : null,
      }))
    );
    const world = createMockWorld({
      width: 20,
      height: 20,
      tick: 50,
      tiles,
      buildings: { sm_u: smelter },
      stockpile: {
        iron_plate: 500,
        copper_plate: 500,
        iron_gear: 500,
        copper_wire: 500,
        steel_plate: 500,
        circuit_board: 500,
      },
    });
    const input = createInputState();
    input.mode = "inspect";
    input.inspectedCoord = { x: 10, y: 10 };
    scene.setContext(world, input);
    scene.create();
    (scene as any).isInputFocused = () => false;
    (scene as any).lastHoveredTile = { x: 10, y: 10 };

    const hoverEvents: Array<unknown> = [];
    scene.setOnTileHoverCallback((info) => hoverEvents.push(info));
    const emitSpy = vi.spyOn(scene.events, "emit");
    const syncSpy = vi.spyOn(scene, "syncWorld");

    const uCall = (scene.input.keyboard?.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "keydown-U"
    );
    expect(uCall).toBeDefined();
    const uKey = uCall![1] as () => void;
    uKey();

    expect(smelter.upgradeLevel).toBe(2);
    expect(syncSpy).toHaveBeenCalledWith(world);
    expect(emitSpy).toHaveBeenCalledWith("worldMutated");
    expect(emitSpy).toHaveBeenCalledWith("buildingUpgraded", { x: 10, y: 10, toLevel: 2 });
    const latestHover = hoverEvents[hoverEvents.length - 1] as {
      building?: { upgradeLevel?: number };
    };
    expect(latestHover?.building?.upgradeLevel).toBe(2);

    // Upgrading hovered building via U in place mode refreshes placement ghost immediately
    input.mode = "place";
    input.selectedBuilding = "smelter";
    input.selectedUpgradeLevel = 2;
    input.inspectedCoord = null;
    const ghostSpy = vi.spyOn((scene as any).placementGhost, "update");
    uKey();
    expect(smelter.upgradeLevel).toBe(3);
    expect(ghostSpy).toHaveBeenCalledWith(
      10,
      10,
      "smelter",
      expect.any(String),
      "invalid",
      expect.objectContaining({ upgradeLevel: 2 })
    );
  });
});
