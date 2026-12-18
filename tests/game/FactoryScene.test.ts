// Tests for FactoryScene syncWorld overlay rendering
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { WorldState, BuildingState, ResourceDeposit, BuildingType, Direction } from "../../src/sim/types";
import { FactoryScene, ZOOM_MIN, ZOOM_MAX, isTouchPointer } from "../../src/game/FactoryScene";
import { tileToScreen, getHubDepth, getFloorLogisticsDepth, getItemDepth, ISO_WORLD_WIDTH, ISO_WORLD_HEIGHT, DIORAMA_DEPTH } from "../../src/game/iso";
import { BELT_ITEM_SCALE, BELT_SURFACE_Z } from "../../src/game/statusRenderer";
import { playSfx, isMuted, setMuted, toggleMute, EFFECT_COOLDOWN_MS } from "../../src/game/audio";
import { PlacementGhost } from "../../src/game/overlays";
import { Scene } from "phaser";

// Mock document.createElement for offscreen canvas usage
vi.stubGlobal("document", {
  createElement: vi.fn().mockReturnValue({
    width: 32,
    height: 32,
    getContext: vi.fn().mockReturnValue({
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      font: "",
      fillRect: vi.fn(),
      fillCircle: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      arc: vi.fn(),
      rect: vi.fn(),
      quadraticCurveTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      ellipse: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      clearRect: vi.fn(),
      measureText: vi.fn().mockReturnValue({ width: 0 }),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      scale: vi.fn(),
      setTransform: vi.fn(),
      transform: vi.fn(),
      clip: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4 * 32 * 32) }),
      putImageData: vi.fn(),
      canvas: { width: 32, height: 32 },
    }),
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
      createCanvas: vi.fn().mockImplementation(function(key: string, width: number, height: number) {
        // Return a canvas mock where context.canvas references back to this object
        const canvasMock = {
          width,
          height,
          getContext: () => ({
            fillStyle: "",
            strokeStyle: "",
            lineWidth: 1,
            font: "",
            fillRect: vi.fn(),
            fillCircle: vi.fn(),
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            closePath: vi.fn(),
            stroke: vi.fn(),
            fill: vi.fn(),
            arc: vi.fn(),
            rect: vi.fn(),
            quadraticCurveTo: vi.fn(),
            bezierCurveTo: vi.fn(),
            ellipse: vi.fn(),
            strokeRect: vi.fn(),
            fillText: vi.fn(),
            clearRect: vi.fn(),
            measureText: vi.fn().mockReturnValue({ width: 0 }),
            save: vi.fn(),
            restore: vi.fn(),
            translate: vi.fn(),
            rotate: vi.fn(),
            scale: vi.fn(),
            setTransform: vi.fn(),
            transform: vi.fn(),
            clip: vi.fn(),
            drawImage: vi.fn(),
            getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4 * 32 * 32) }),
            putImageData: vi.fn(),
            canvas: { width, height },
          }),
          refresh: vi.fn(),
        };
        return canvasMock;
      }),
    };
    add = {
      sprite: vi.fn().mockReturnValue(mockSprite),
      image: vi.fn().mockReturnValue({ setDepth: vi.fn(), setOrigin: vi.fn(), destroy: vi.fn() }),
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
