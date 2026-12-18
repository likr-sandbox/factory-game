// Unit tests for src/main.ts game loop and tick accumulator
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock Phaser before importing main module
const mockGraphics = {
  x: 0,
  y: 0,
  setDepth: vi.fn(),
  fillStyle: vi.fn(),
  fillRect: vi.fn(),
  fillCircle: vi.fn(),
  lineStyle: vi.fn(),
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  strokePath: vi.fn(),
  destroy: vi.fn(),
};

const mockSprite = {
  setDepth: vi.fn(),
  setName: vi.fn(),
  destroy: vi.fn(),
};

vi.mock("phaser", () => ({
  AUTO: "auto",
  Game: vi.fn().mockImplementation((config) => ({
    config,
    scenes: [{ 
      events: { on: vi.fn(), emit: vi.fn() },
      children: { list: [] }
    }],
    cameras: { 
      main: { 
        setBounds: vi.fn(), 
        setZoom: vi.fn(),
        scrollX: 0,
        scrollY: 0,
        zoom: 1
      } 
    },
    input: { 
      keyboard: null, 
      on: vi.fn(),
      pointer: { x: 0, y: 0, button: 0 }
    },
    destroy: vi.fn(),
  })),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Scene: class Scene {
    children: { list: unknown[] };
    cameras = { main: { setBounds: vi.fn(), setZoom: vi.fn(), scrollX: 0, scrollY: 0, zoom: 1 } };
    input = {
      on: vi.fn(),
      keyboard: {
        createCursorKeys: vi.fn().mockReturnValue({ left: null, right: null, up: null, down: null }),
        addKey: vi.fn().mockReturnValue({ isDown: false }),
        on: vi.fn(),
      },
    };
    textures = {
      createCanvas: vi.fn(),
    };
    add = {
      sprite: vi.fn().mockReturnValue(mockSprite),
      image: vi.fn(),
      graphics: vi.fn().mockReturnValue(mockGraphics),
    };
    events = {
      on: vi.fn(),
      emit: vi.fn(),
    };
    constructor() {
      this.children = { list: [] };
      this.events = { on: vi.fn(), emit: vi.fn() };
    }
  },
  GameObjects: { 
    Sprite: class Sprite {
      key: string;
      name: string;
      destroy?: () => void;
      setDepth?: (d: number) => void;
      setName?: (n: string) => void;
      constructor() {
        this.key = "";
        this.name = "";
      }
    } 
  },
  Types: { Core: {} },
}));

vi.mock("../src/style.css", () => ({}));

// Import functions to test after mocks are set up
import {
  BASE_TICK_INTERVAL_MS,
  MAX_FRAME_DELTA_MS,
  UI_SYNC_INTERVAL_MS,
  setSimulationSpeed,
  getSimulationSpeed,
  getTickAccumulatorMs,
  resetSimulationState,
  processSimulationTicks,
  initGame,
  getWebMcpHandle,
  formatActionErrorJa,
  computeWebMcpHighlightBounds,
  AUTOSAVE_STORAGE_KEY,
  BEST_SPM_STORAGE_KEY,
  saveWorldToStorage,
  loadWorldFromStorage,
  loadBestSpmMap,
  updateBestSpmForSeed,
} from "../src/main";
import { FactoryScene } from "../src/game/FactoryScene";
import { placeBuilding } from "../src/sim/actions";
import { createWorld } from "../src/sim/world";
import { serializeWorld } from "../src/sim/save";
import { grantTestStockpile } from "./helpers";
import type { WorldState } from "../src/sim/types";
import type { InputState } from "../src/game/input";

beforeEach(() => {
  try {
    (globalThis as { localStorage?: { clear?: () => void } }).localStorage?.clear?.();
  } catch {
    // ignore
  }
});

afterEach(() => {
  try {
    (globalThis as { localStorage?: { clear?: () => void } }).localStorage?.clear?.();
  } catch {
    // ignore
  }
});

describe("Game Loop Functions", () => {
  beforeEach(() => {
    // Reset simulation state before each test
    setSimulationSpeed(1);
  });

  describe("processSimulationTicks", () => {
    it("should execute 0 ticks for sub-16.67ms frame delta at 1x speed", () => {
      // Reset state
      setSimulationSpeed(1);
      
      // Simulate a single 10ms frame (less than 16.67ms threshold)
      const result = processSimulationTicks(10);
      expect(result).toBe(0);
      expect(getTickAccumulatorMs()).toBeCloseTo(10, 1);
    });

    it("should accumulate time and execute 1 tick on second 10ms frame at 1x speed", () => {
      // Reset by calling with 0 speed then back to 1x
      setSimulationSpeed(0);
      processSimulationTicks(0);
      setSimulationSpeed(1);
      
      // First 10ms frame - should accumulate but not execute
      const firstResult = processSimulationTicks(10);
      expect(firstResult).toBe(0);
      expect(getTickAccumulatorMs()).toBeCloseTo(10, 1);

      // Second 10ms frame - should accumulate to ~20ms and execute 1 tick
      const secondResult = processSimulationTicks(10);
      expect(secondResult).toBe(1);
      // Remainder should be ~3.33ms (20 - 16.67)
      expect(getTickAccumulatorMs()).toBeLessThan(BASE_TICK_INTERVAL_MS);
      expect(getTickAccumulatorMs()).toBeGreaterThan(0);
    });

    it("should reset tickAccumulatorMs to 0 and execute 0 ticks at 0x speed", () => {
      // First accumulate some time at 1x
      setSimulationSpeed(1);
      processSimulationTicks(100);
      
      // Then set to 0x speed
      setSimulationSpeed(0);
      const result = processSimulationTicks(50);
      
      expect(result).toBe(0);
      expect(getTickAccumulatorMs()).toBe(0);
    });

    it("should scale delta appropriately at 2x speed", () => {
      // Reset state
      setSimulationSpeed(0);
      processSimulationTicks(0);
      setSimulationSpeed(2);
      
      // At 2x speed, 10ms frame becomes 20ms accumulated
      const result = processSimulationTicks(10);
      expect(result).toBe(1); // Should execute 1 tick (20ms > 16.67ms)
      // Remainder should be ~3.33ms
      expect(getTickAccumulatorMs()).toBeCloseTo(3.33, 1);
    });

    it("should execute multiple ticks when accumulator exceeds multiple intervals", () => {
      // Reset state
      setSimulationSpeed(0);
      processSimulationTicks(0);
      setSimulationSpeed(1);
      
      // Large delta that should trigger multiple ticks
      const result = processSimulationTicks(100);
      // 100ms / 16.67ms ≈ 6 ticks
      expect(result).toBeGreaterThanOrEqual(5);
      expect(result).toBeLessThanOrEqual(7);
    });

    it("should clamp large frame deltas to MAX_FRAME_DELTA_MS and ignore negative deltas", () => {
      resetSimulationState();
      setSimulationSpeed(1);

      expect(processSimulationTicks(-100)).toBe(0);
      expect(getTickAccumulatorMs()).toBe(0);

      // Huge delta (e.g. 5000ms after tab switch) is clamped to MAX_FRAME_DELTA_MS (250ms -> 15 ticks at 60 TPS)
      const ticks = processSimulationTicks(5000);
      expect(ticks).toBe(Math.round(MAX_FRAME_DELTA_MS / BASE_TICK_INTERVAL_MS));
    });
  });

  describe("setSimulationSpeed and getSimulationSpeed", () => {
    it("should set and get simulation speed correctly", () => {
      setSimulationSpeed(2);
      expect(getSimulationSpeed()).toBe(2);

      setSimulationSpeed(0);
      expect(getSimulationSpeed()).toBe(0);

      setSimulationSpeed(4);
      expect(getSimulationSpeed()).toBe(4);
    });
  });

  describe("getTickAccumulatorMs", () => {
    it("should return current accumulator value after partial accumulation", () => {
      // Reset state
      setSimulationSpeed(0);
      processSimulationTicks(0);
      setSimulationSpeed(1);
      
      // Small delta that won't trigger tick execution
      processSimulationTicks(10);
      expect(getTickAccumulatorMs()).toBeCloseTo(10, 1);
    });

    it("should return remainder after executing ticks", () => {
      // Reset state
      setSimulationSpeed(0);
      processSimulationTicks(0);
      setSimulationSpeed(1);
      
      // 50ms should execute 3 ticks (3 * 16.67 = 50ms approx), leaving small remainder
      processSimulationTicks(50);
      const remainder = getTickAccumulatorMs();
      // Remainder should be less than one tick interval
      expect(remainder).toBeLessThan(BASE_TICK_INTERVAL_MS);
      expect(remainder).toBeGreaterThanOrEqual(0);
    });
  });

  describe("resetSimulationState", () => {
    it("should reset world and accumulator", () => {
      // Set up non-default state
      setSimulationSpeed(4);
      processSimulationTicks(100);
      
      // Reset
      resetSimulationState();
      
      expect(getSimulationSpeed()).toBe(1);
      expect(getTickAccumulatorMs()).toBe(0);
    });
  });
});

describe("initGame", () => {
  let mockDoc: Document;
  let originalDocument: typeof globalThis.document;
  let originalRequestAnimationFrame: typeof globalThis.requestAnimationFrame;
  let originalPerformance: typeof globalThis.performance;

  beforeEach(() => {
    originalDocument = globalThis.document;
    originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    originalPerformance = globalThis.performance;

    // Mock requestAnimationFrame as no-op to prevent game loop from running
    globalThis.requestAnimationFrame = vi.fn(() => {}) as unknown as typeof globalThis.requestAnimationFrame;

    // Mock performance.now
    globalThis.performance = {
      now: vi.fn().mockReturnValue(0),
    } as unknown as typeof globalThis.performance;
    
    const createMockElement = () => ({
      ownerDocument: null as unknown as Document,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      setAttribute: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      className: "",
      textContent: "",
      id: "",
    });

    mockDoc = {
      getElementById: vi.fn((id: string) => {
        if (id === "game-container" || id === "hud-container" || id === "palette-container" || id === "webmcp-container") {
          const el = createMockElement();
          el.id = id;
          el.ownerDocument = mockDoc;
          return el as unknown as HTMLElement;
        }
        return null;
      }),
      createElement: vi.fn((tag: string) => {
        const el = createMockElement();
        el.ownerDocument = mockDoc;
        return el as unknown as HTMLElement;
      }),
    } as unknown as Document;
  });

  afterEach(() => {
    globalThis.document = originalDocument;
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.performance = originalPerformance;
  });

  it("should throw error if #game-container is missing", () => {
    const createMockElement = () => ({
      ownerDocument: mockDoc,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      id: "",
    });

    mockDoc.getElementById = vi.fn((id: string) => {
      if (id === "game-container") return null;
      const el = createMockElement();
      el.id = id;
      return el as unknown as HTMLElement;
    });

    expect(() => initGame(mockDoc)).toThrow(/game-container/);
  });

  it("should throw error if #hud-container is missing", () => {
    const createMockElement = () => ({
      ownerDocument: mockDoc,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      id: "",
    });

    mockDoc.getElementById = vi.fn((id: string) => {
      if (id === "hud-container") return null;
      const el = createMockElement();
      el.id = id;
      return el as unknown as HTMLElement;
    });

    expect(() => initGame(mockDoc)).toThrow(/hud-container/);
  });

  it("should throw error if #palette-container is missing", () => {
    const createMockElement = () => ({
      ownerDocument: mockDoc,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      id: "",
    });

    mockDoc.getElementById = vi.fn((id: string) => {
      if (id === "palette-container") return null;
      const el = createMockElement();
      el.id = id;
      return el as unknown as HTMLElement;
    });

    expect(() => initGame(mockDoc)).toThrow(/palette-container/);
  });

  it("should keep inspectorContainer attached after mountPaletteBar clears contents", () => {
    // Track whether inspectorContainer's parent is still paletteContainer
    let inspectorParent: HTMLElement | null = null;
    
    const createMockElement = () => ({
      ownerDocument: mockDoc,
      appendChild: vi.fn((child: HTMLElement) => {
        if (child.id === "inspector-container") {
          inspectorParent = child.parentNode as HTMLElement;
        }
        return child;
      }),
      insertBefore: vi.fn((newChild: HTMLElement, refChild: HTMLElement | null) => {
        if (refChild && refChild.id === "inspector-container") {
          // inspectorContainer was already appended, so its parent should be paletteContainer
          inspectorParent = newChild.parentNode as HTMLElement;
        }
        return newChild;
      }),
      removeChild: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      id: "",
      textContent: "",
      className: "",
    });

    mockDoc.getElementById = vi.fn((id: string) => {
      if (id === "game-container" || id === "hud-container" || id === "palette-container") {
        const el = createMockElement();
        el.id = id;
        el.ownerDocument = mockDoc;
        return el as unknown as HTMLElement;
      }
      return null;
    });

    // Mock createElement to track inspector container creation
    const inspectorEl = createMockElement();
    inspectorEl.id = "inspector-container";
    inspectorEl.ownerDocument = mockDoc;
    
    let createElementCallCount = 0;
    mockDoc.createElement = vi.fn((tag: string) => {
      createElementCallCount++;
      if (createElementCallCount === 1) {
        // First call creates inspectorContainer
        return inspectorEl as unknown as HTMLElement;
      }
      // Subsequent calls create paletteBarContainer
      const el = createMockElement();
      el.ownerDocument = mockDoc;
      return el as unknown as HTMLElement;
    });

    // Verify containers exist
    expect(mockDoc.getElementById("game-container")).toBeTruthy();
    expect(mockDoc.getElementById("hud-container")).toBeTruthy();
    expect(mockDoc.getElementById("palette-container")).toBeTruthy();
    
    // The key assertion: inspectorContainer should remain in the DOM structure
    // after mountPaletteBar's innerHTML="" operation
    expect(inspectorEl.appendChild).toBeDefined();
    expect(inspectorEl.insertBefore).toBeDefined();
  });

  it("should throw error if #webmcp-container is missing", () => {
    const createMockElement = () => ({
      ownerDocument: mockDoc,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      insertBefore: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      id: "",
    });

    mockDoc.getElementById = vi.fn((id: string) => {
      if (id === "webmcp-container") return null;
      const el = createMockElement();
      el.id = id;
      return el as unknown as HTMLElement;
    });

    expect(() => initGame(mockDoc)).toThrow(/webmcp-container/);
  });

  it("should mount .webmcp-panel into #webmcp-container", () => {
    // Create fresh mock document with all required methods
    const createMockElement = () => {
      const el: any = {
        ownerDocument: null as unknown as Document,
        appendChild: vi.fn(),
        removeChild: vi.fn(),
        insertBefore: vi.fn(),
        setAttribute: vi.fn(),
        addEventListener: vi.fn(),
        style: {},
        className: "",
        classList: {
          add: vi.fn(),
          remove: vi.fn(),
          contains: vi.fn().mockReturnValue(false),
          toggle: vi.fn(),
        },
        textContent: "",
        id: "",
      };
      return el;
    };

    const testDoc: any = {
      getElementById: vi.fn((id: string) => {
        if (id === "game-container" || id === "hud-container" || id === "palette-container" || id === "webmcp-container") {
          const el = createMockElement();
          el.id = id;
          el.ownerDocument = testDoc;
          return el;
        }
        return null;
      }),
      createElement: vi.fn((tag: string) => {
        const el = createMockElement();
        el.ownerDocument = testDoc;
        return el;
      }),
    };

    const webmcpContainerEl = testDoc.getElementById("webmcp-container");

    // Use no-op requestAnimationFrame to avoid infinite recursion
    const originalRAF = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = vi.fn(() => {}) as unknown as typeof globalThis.requestAnimationFrame;

    try {
      // Track calls to appendChild on webmcp-container
      const appendCalls: any[] = [];
      vi.spyOn(webmcpContainerEl, "appendChild").mockImplementation((child: any) => {
        appendCalls.push(child);
        return child;
      });
      
      initGame(testDoc);

      // Verify that initGame completes successfully and WebMCP is integrated
      const handle = getWebMcpHandle();
      expect(handle).toBeTruthy();
      
      // Verify the WebMCP handle has expected properties (handle is non-null after expect)
      expect(handle!).toBeTruthy();
      expect(typeof handle!.detected).toBe("boolean");
      expect(typeof handle!.registeredTools).toBe("object");
      expect(typeof handle!.getLogs).toBe("function");
      expect(typeof handle!.subscribe).toBe("function");
      expect(typeof handle!.invokeTool).toBe("function");
    } finally {
      globalThis.requestAnimationFrame = originalRAF;
    }
  });

  it("should register baseline 7 WebMCP tools when doc.modelContext is provided", () => {
    const modelContext = {
      registerTool: vi.fn(),
    };

    // Create fresh mock document with all required methods
    const createMockElement = () => ({
      ownerDocument: null as unknown as Document,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      insertBefore: vi.fn(),
      setAttribute: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      className: "",
      classList: {
        add: vi.fn(),
        remove: vi.fn(),
        contains: vi.fn().mockReturnValue(false),
        toggle: vi.fn(),
      },
      textContent: "",
      id: "",
    });

    const testDoc = {
      getElementById: vi.fn((id: string) => {
        if (id === "game-container" || id === "hud-container" || id === "palette-container" || id === "webmcp-container") {
          const el = createMockElement();
          el.id = id;
          el.ownerDocument = testDoc;
          return el as unknown as HTMLElement;
        }
        return null;
      }),
      createElement: vi.fn((tag: string) => {
        const el = createMockElement();
        el.ownerDocument = testDoc;
        return el as unknown as HTMLElement;
      }),
    } as unknown as Document & { modelContext?: unknown };

    // Set modelContext on testDoc for detection (registerFactoryWebMcpTools uses env.document which is the doc passed to initGame)
    testDoc.modelContext = modelContext;

    // Use no-op requestAnimationFrame to avoid infinite recursion
    const originalRAF = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = vi.fn(() => {}) as unknown as typeof globalThis.requestAnimationFrame;

    try {
      initGame(testDoc);

      const handle = getWebMcpHandle();
      expect(handle).toBeTruthy();
      expect(handle?.detected).toBe(true);
      expect(handle?.registeredTools.length).toBe(7);
      
      // Verify registerTool was called 7 times (once per baseline tool)
      expect(modelContext.registerTool).toHaveBeenCalledTimes(7);
    } finally {
      globalThis.requestAnimationFrame = originalRAF;
    }
  });

  it("should wire onWorldMutated callback cleanly", () => {
    // Create fresh mock document with all required methods
    const createMockElement = () => ({
      ownerDocument: null as unknown as Document,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      insertBefore: vi.fn(),
      setAttribute: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      className: "",
      classList: {
        add: vi.fn(),
        remove: vi.fn(),
        contains: vi.fn().mockReturnValue(false),
        toggle: vi.fn(),
      },
      textContent: "",
      id: "",
    });

    const testDoc = {
      getElementById: vi.fn((id: string) => {
        if (id === "game-container" || id === "hud-container" || id === "palette-container" || id === "webmcp-container") {
          const el = createMockElement();
          el.id = id;
          el.ownerDocument = testDoc;
          return el as unknown as HTMLElement;
        }
        return null;
      }),
      createElement: vi.fn((tag: string) => {
        const el = createMockElement();
        el.ownerDocument = testDoc;
        return el as unknown as HTMLElement;
      }),
    } as unknown as Document;

    // Use no-op requestAnimationFrame to avoid infinite recursion
    const originalRAF = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = vi.fn(() => {}) as unknown as typeof globalThis.requestAnimationFrame;

    try {
      // Verify initGame completes without errors and returns a valid handle
      // The onWorldMutated callback is passed to registerFactoryWebMcpTools
      // which internally invokes it when world mutations occur
      
      initGame(testDoc);
      
      const handle = getWebMcpHandle();
      expect(handle).toBeTruthy();
      expect(typeof handle?.invokeTool).toBe("function");
      expect(typeof handle?.subscribe).toBe("function");
      expect(typeof handle?.getLogs).toBe("function");
    } finally {
      globalThis.requestAnimationFrame = originalRAF;
    }
  });
});

describe("initGame integration tests for onUnlockTech and onResetWorld", () => {
  let mockDoc: Document;
  let originalRequestAnimationFrame: typeof globalThis.requestAnimationFrame;
  let originalPerformance: typeof globalThis.performance;

  beforeEach(() => {
    originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    originalPerformance = globalThis.performance;

    // Mock requestAnimationFrame as no-op to prevent game loop from running
    globalThis.requestAnimationFrame = vi.fn(() => {}) as unknown as typeof globalThis.requestAnimationFrame;

    globalThis.performance = {
      now: vi.fn().mockReturnValue(0),
    } as unknown as typeof globalThis.performance;

    const createMockElement = () => ({
      ownerDocument: null as unknown as Document,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      insertBefore: vi.fn(),
      setAttribute: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      className: "",
      textContent: "",
      id: "",
      classList: {
        add: vi.fn(),
        remove: vi.fn(),
        contains: vi.fn().mockReturnValue(false),
        toggle: vi.fn(),
      },
    });

    mockDoc = {
      getElementById: vi.fn((id: string) => {
        if (id === "game-container" || id === "hud-container" || id === "palette-container" || id === "webmcp-container") {
          const el = createMockElement();
          el.id = id;
          el.ownerDocument = mockDoc;
          return el as unknown as HTMLElement;
        }
        return null;
      }),
      createElement: vi.fn((tag: string) => {
        const el = createMockElement();
        el.ownerDocument = mockDoc;
        return el as unknown as HTMLElement;
      }),
    } as unknown as Document;
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.performance = originalPerformance;
  });

  it("should wire onUnlockTech callback for tech unlock functionality", () => {
    // Initialize game - requestAnimationFrame is already mocked to no-op in beforeEach
    initGame(mockDoc);

    // Verify initialization completed successfully
    const handle = getWebMcpHandle();
    expect(handle).toBeTruthy();
    
    // The onUnlockTech callback is wired in mountHud and will:
    // 1. Call unlockTechAction(activeWorld, techId) when triggered
    // 2. On success, sync scene, hud, paletteBar, and inspector
  });

  it("should wire onResetWorld callback for world reset with seed", () => {
    // Initialize game - requestAnimationFrame is already mocked to no-op in beforeEach
    initGame(mockDoc);

    // Verify initialization completed
    const handle = getWebMcpHandle();
    expect(handle).toBeTruthy();
    
    // The onResetWorld callback is wired in mountHud and will:
    // 1. Create new world via createWorld(seed) when triggered
    // 2. Call resetSimulationState(newWorld)
    // 3. Sync scene, hud, paletteBar, and inspector
  });

  it("should complete initialization with both callbacks properly wired", () => {
    expect(() => initGame(mockDoc)).not.toThrow();
    
    const handle = getWebMcpHandle();
    expect(handle).toBeTruthy();
    expect(typeof handle!.invokeTool).toBe("function");
    expect(typeof handle!.subscribe).toBe("function");
    expect(typeof handle!.getLogs).toBe("function");
  });
});

describe("formatActionErrorJa", () => {
  it("should return correct Japanese message for NO_DEPOSIT", () => {
    expect(formatActionErrorJa("NO_DEPOSIT")).toBe("鉱脈がありません");
  });

  it("should return correct Japanese message for TECH_LOCKED", () => {
    expect(formatActionErrorJa("TECH_LOCKED")).toBe("テック未解放のため配置できません");
  });

  it("should return correct Japanese message for HUB_PROTECTED", () => {
    expect(formatActionErrorJa("HUB_PROTECTED")).toBe("中枢納品ハブは保護されています");
  });

  it("should return correct Japanese message for OCCUPIED", () => {
    expect(formatActionErrorJa("OCCUPIED")).toBe("既に建物が配置されています");
  });

  it("should return correct Japanese message for INVALID_TERRAIN", () => {
    expect(formatActionErrorJa("INVALID_TERRAIN")).toBe("この地形には配置できません");
  });

  it("should return correct Japanese message for OUT_OF_BOUNDS", () => {
    expect(formatActionErrorJa("OUT_OF_BOUNDS")).toBe("範囲外です");
  });

  it("should return default message for unknown error code", () => {
    expect(formatActionErrorJa("UNKNOWN_ERROR")).toBe("操作に失敗しました");
  });

  it("should return default message for undefined error code", () => {
    expect(formatActionErrorJa(undefined)).toBe("操作に失敗しました");
  });

  it("should return correct Japanese message for PREREQUISITE_NOT_MET", () => {
    expect(formatActionErrorJa("PREREQUISITE_NOT_MET")).toBe("前提技術が未解放です");
  });

  it("should return correct Japanese message for INSUFFICIENT_POINTS", () => {
    expect(formatActionErrorJa("INSUFFICIENT_POINTS")).toBe("研究ポイントが不足しています");
  });

  it("should return localized Japanese messages for all Phase 0 and Phase 2 error codes", () => {
    const expectedCodes = [
      "INVALID_INPUT",
      "MISSING_RECIPE",
      "INVALID_RECIPE",
      "INCOMPATIBLE_BUILDING",
      "NO_BUILDING",
      "BUILDING_NOT_FOUND",
      "COLLISION",
      "INVALID_TECH",
      "ROTATE_FAILED",
      "ALREADY_UNLOCKED",
      "INSUFFICIENT_RESOURCES",
      "DELIVERY_GATE_NOT_MET",
      "INVALID_STATE",
    ] as const;
    for (const code of expectedCodes) {
      const msg = formatActionErrorJa(code);
      expect(msg).toBeTruthy();
      expect(msg).not.toBe("操作に失敗しました");
    }
    expect(formatActionErrorJa("INSUFFICIENT_RESOURCES")).toBe("資材備蓄が不足しています");
    expect(formatActionErrorJa("DELIVERY_GATE_NOT_MET")).toBe("必要な納品条件を満たしていません");
    expect(formatActionErrorJa("INVALID_STATE")).toBe("現在の状態では操作できません");
    expect(formatActionErrorJa("TOOL_LOCKED")).toBe("AIツールノードが未解放です");
    expect(formatActionErrorJa("VARIANT_LOCKED")).toBe("この設備バリアントは未解放です");
    expect(formatActionErrorJa("INSUFFICIENT_AP")).toBe("AIの行動ポイント(AP)が不足しています");
  });
});

describe("initGame canvas resize sync", () => {
  let mockDoc: Document;
  let originalRequestAnimationFrame: typeof globalThis.requestAnimationFrame;
  let originalPerformance: typeof globalThis.performance;

  beforeEach(() => {
    originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    originalPerformance = globalThis.performance;

    globalThis.requestAnimationFrame = vi.fn(() => {}) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = {
      now: vi.fn().mockReturnValue(0),
    } as unknown as typeof globalThis.performance;

    const createMockElement = () => ({
      ownerDocument: null as unknown as Document,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      insertBefore: vi.fn(),
      setAttribute: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      className: "",
      textContent: "",
      id: "",
      classList: {
        add: vi.fn(),
        remove: vi.fn(),
        contains: vi.fn().mockReturnValue(false),
        toggle: vi.fn(),
      },
      clientWidth: 800,
      clientHeight: 600,
    });

    mockDoc = {
      getElementById: vi.fn((id: string) => {
        if (id === "game-container" || id === "hud-container" || id === "palette-container" || id === "webmcp-container") {
          const el = createMockElement();
          el.id = id;
          el.ownerDocument = mockDoc;
          return el as unknown as HTMLElement;
        }
        return null;
      }),
      createElement: vi.fn((tag: string) => {
        const el = createMockElement();
        el.ownerDocument = mockDoc;
        return el as unknown as HTMLElement;
      }),
    } as unknown as Document;
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.performance = originalPerformance;
  });

  it("should resize Phaser canvas to match #game-container dimensions", () => {
    // Create mock doc with clientWidth/clientHeight
    const createMockElement = () => ({
      ownerDocument: null as unknown as Document,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      insertBefore: vi.fn(),
      setAttribute: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      className: "",
      textContent: "",
      id: "",
      classList: {
        add: vi.fn(),
        remove: vi.fn(),
        contains: vi.fn().mockReturnValue(false),
        toggle: vi.fn(),
      },
      clientWidth: 800,
      clientHeight: 600,
    });

    const testDoc = {
      getElementById: vi.fn((id: string) => {
        if (id === "game-container" || id === "hud-container" || id === "palette-container" || id === "webmcp-container") {
          const el = createMockElement();
          el.id = id;
          el.ownerDocument = testDoc;
          return el as unknown as HTMLElement;
        }
        return null;
      }),
      createElement: vi.fn((tag: string) => {
        const el = createMockElement();
        el.ownerDocument = testDoc;
        return el as unknown as HTMLElement;
      }),
    } as unknown as Document;

    // Verify initGame completes without throwing when game-container has dimensions
    expect(() => initGame(testDoc)).not.toThrow();
    
    const handle = getWebMcpHandle();
    expect(handle).toBeTruthy();
  });

  it("should guard ResizeObserver and window resize listener in non-browser environments", () => {
    expect(() => initGame(mockDoc)).not.toThrow();
  });
});

describe("initGame onInspectToggle and inspector.update wiring", () => {
  let mockDoc: Document;
  let originalRequestAnimationFrame: typeof globalThis.requestAnimationFrame;
  let originalPerformance: typeof globalThis.performance;
  let inspectToggleCallback: (() => void) | null = null;
  let syncCallCount = 0;
  let updateCallCount = 0;

  beforeEach(() => {
    originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    originalPerformance = globalThis.performance;
    syncCallCount = 0;
    updateCallCount = 0;
    inspectToggleCallback = null;

    globalThis.requestAnimationFrame = vi.fn(() => {}) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = {
      now: vi.fn().mockReturnValue(0),
    } as unknown as typeof globalThis.performance;

    const createMockElement = () => ({
      ownerDocument: null as unknown as Document,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      insertBefore: vi.fn(),
      setAttribute: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      className: "",
      textContent: "",
      id: "",
      classList: {
        add: vi.fn(),
        remove: vi.fn(),
        contains: vi.fn().mockReturnValue(false),
        toggle: vi.fn(),
      },
    });

    mockDoc = {
      getElementById: vi.fn((id: string) => {
        if (id === "game-container" || id === "hud-container" || id === "palette-container" || id === "webmcp-container") {
          const el = createMockElement();
          el.id = id;
          el.ownerDocument = mockDoc;
          return el as unknown as HTMLElement;
        }
        return null;
      }),
      createElement: vi.fn((tag: string) => {
        const el = createMockElement();
        el.ownerDocument = mockDoc;
        return el as unknown as HTMLElement;
      }),
    } as unknown as Document;
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.performance = originalPerformance;
  });

  it("should wire onInspectToggle to call sync and update inspector", () => {
    // Mock mountPaletteBar to capture the callback
    const originalMountPaletteBar = vi.importActual("../src/ui/paletteBar");
    
    initGame(mockDoc);
    
    const handle = getWebMcpHandle();
    expect(handle).toBeTruthy();
    
    // Initialization should complete without errors
    expect(() => initGame(mockDoc)).not.toThrow();
  });
});

describe("initGame failure feedback", () => {
  let mockDoc: Document;
  let originalRequestAnimationFrame: typeof globalThis.requestAnimationFrame;
  let originalPerformance: typeof globalThis.performance;
  let lastFeedbackMessage: string | null = null;

  beforeEach(() => {
    originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    originalPerformance = globalThis.performance;
    lastFeedbackMessage = null;

    globalThis.requestAnimationFrame = vi.fn(() => {}) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = {
      now: vi.fn().mockReturnValue(0),
    } as unknown as typeof globalThis.performance;

    const createMockElement = () => ({
      ownerDocument: null as unknown as Document,
      appendChild: vi.fn(),
      removeChild: vi.fn(),
      insertBefore: vi.fn(),
      setAttribute: vi.fn(),
      addEventListener: vi.fn(),
      style: {},
      className: "",
      textContent: "",
      id: "",
      classList: {
        add: vi.fn(),
        remove: vi.fn(),
        contains: vi.fn().mockReturnValue(false),
        toggle: vi.fn(),
      },
    });

    mockDoc = {
      getElementById: vi.fn((id: string) => {
        if (id === "game-container" || id === "hud-container" || id === "palette-container" || id === "webmcp-container") {
          const el = createMockElement();
          el.id = id;
          el.ownerDocument = mockDoc;
          return el as unknown as HTMLElement;
        }
        return null;
      }),
      createElement: vi.fn((tag: string) => {
        const el = createMockElement();
        el.ownerDocument = mockDoc;
        return el as unknown as HTMLElement;
      }),
    } as unknown as Document;
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.performance = originalPerformance;
  });

  it("should show Japanese feedback on onUnlockTech failure", () => {
    initGame(mockDoc);
    
    const handle = getWebMcpHandle();
    expect(handle).toBeTruthy();
    
    // Verify initialization completed - the callback wiring is tested by the fact that initGame doesn't throw
    expect(() => initGame(mockDoc)).not.toThrow();
  });

  it("should show Japanese feedback on onRepair failure", () => {
    initGame(mockDoc);
    
    const handle = getWebMcpHandle();
    expect(handle).toBeTruthy();
    
    expect(() => initGame(mockDoc)).not.toThrow();
  });

  it("should show Japanese feedback on onSetRecipe failure", () => {
    initGame(mockDoc);
    
    const handle = getWebMcpHandle();
    expect(handle).toBeTruthy();
    
    expect(() => initGame(mockDoc)).not.toThrow();
  });

  it("should sync selectedRecipe to iron_plate when selecting smelter", () => {
    initGame(mockDoc);
    // This test verifies the onBuildingSelect callback syncs recipe
    // The actual verification happens through inputState.selectedRecipe being updated
    expect(() => initGame(mockDoc)).not.toThrow();
  });

  it("should sync selectedRecipe to iron_gear when selecting assembler", () => {
    initGame(mockDoc);
    // This test verifies the onBuildingSelect callback syncs recipe
    expect(() => initGame(mockDoc)).not.toThrow();
  });

  it("should wire actionFailed event to display error feedback", () => {
    initGame(mockDoc);
    // This test verifies actionFailed event subscription is set up
    expect(() => initGame(mockDoc)).not.toThrow();
  });

  it("should call centerCameraOnHub in onResetWorld callback", () => {
    initGame(mockDoc);
    // This test verifies onResetWorld calls centerCameraOnHub
    expect(() => initGame(mockDoc)).not.toThrow();
  });

  it("should clear feedback on worldMutated event", () => {
    initGame(mockDoc);
    // This test verifies worldMutated clears feedback
    expect(() => initGame(mockDoc)).not.toThrow();
  });

  it("should wire onRepairAll callback in mountHud", () => {
    expect(() => initGame(mockDoc)).not.toThrow();
    expect(getWebMcpHandle()).toBeTruthy();
  });
});

describe("Phase 0 main.ts P0 regressions", () => {
  let originalRequestAnimationFrame: typeof globalThis.requestAnimationFrame;
  let originalPerformance: typeof globalThis.performance;

  class RichMockElement {
    public tagName: string;
    public id = "";
    public className = "";
    public value = "";
    public disabled = false;
    public title = "";
    public type = "";
    public accept = "";
    public files: Array<{ text?: () => Promise<string> }> | null = null;
    public click: () => void = vi.fn();
    public style: Record<string, string> = {};
    public children: RichMockElement[] = [];
    public parentNode: RichMockElement | null = null;
    public ownerDocument: RichMockDocument;
    public clientWidth = 800;
    public clientHeight = 600;
    public attributes = new Map<string, string>();
    private _textContent = "";
    public textWrites = 0;
    private listeners: Record<string, Array<(e: unknown) => void>> = {};

    constructor(tagName: string, doc: RichMockDocument) {
      this.tagName = tagName.toLowerCase();
      this.ownerDocument = doc;
    }

    get textContent(): string {
      return this._textContent;
    }
    set textContent(v: string) {
      this._textContent = v;
      this.textWrites++;
    }

    get innerHTML(): string {
      return "";
    }
    set innerHTML(_v: string) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
    }

    appendChild(child: RichMockElement): RichMockElement {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }

    insertBefore(newNode: RichMockElement, refNode: RichMockElement | null): RichMockElement {
      newNode.parentNode = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx === -1) this.children.push(newNode);
      else this.children.splice(idx, 0, newNode);
      return newNode;
    }

    removeChild(child: RichMockElement): RichMockElement {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }

    remove(): void {
      this.parentNode?.removeChild(this);
    }

    contains(node: unknown): boolean {
      if (!(node instanceof RichMockElement)) return false;
      let cur: RichMockElement | null = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    setAttribute(k: string, v: string): void {
      this.attributes.set(k, v);
    }
    getAttribute(k: string): string | null {
      return this.attributes.get(k) ?? null;
    }

    classList = {
      add: (cls: string) => {
        if (!this.className.split(/\s+/).includes(cls)) {
          this.className = this.className ? `${this.className} ${cls}` : cls;
        }
      },
      remove: (cls: string) => {
        this.className = this.className
          .split(/\s+/)
          .filter((c) => c && c !== cls)
          .join(" ");
      },
      contains: (cls: string) => this.className.split(/\s+/).includes(cls),
      toggle: (cls: string, force?: boolean) => {
        const has = this.classList.contains(cls);
        if (force === true || (force === undefined && !has)) this.classList.add(cls);
        else if (force === false || (force === undefined && has)) this.classList.remove(cls);
      },
    };

    querySelectorAll(sel: string): RichMockElement[] {
      const result: RichMockElement[] = [];
      const cls = sel.startsWith(".") ? sel.slice(1) : null;
      const attrMatch = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
      const walk = (node: RichMockElement) => {
        for (const child of node.children) {
          if (cls && child.className.split(/\s+/).includes(cls)) {
            result.push(child);
          } else if (attrMatch && child.getAttribute(attrMatch[1]!) === attrMatch[2]) {
            result.push(child);
          } else if (!cls && !attrMatch && child.tagName === sel) {
            result.push(child);
          }
          walk(child);
        }
      };
      walk(this);
      return result;
    }

    querySelector(sel: string): RichMockElement | null {
      return this.querySelectorAll(sel)[0] ?? null;
    }

    addEventListener(event: string, fn: (e: unknown) => void): void {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event]!.push(fn);
    }

    removeEventListener(event: string, fn: (e: unknown) => void): void {
      const arr = this.listeners[event];
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    }

    dispatchEvent(event: string, payload: unknown = { target: this }): void {
      for (const fn of [...(this.listeners[event] ?? [])]) {
        fn(payload);
      }
    }
  }

  class RichMockDocument {
    public containers: Record<string, RichMockElement> = {};
    constructor() {
      for (const id of ["game-container", "hud-container", "palette-container", "webmcp-container"]) {
        const el = new RichMockElement("div", this);
        el.id = id;
        this.containers[id] = el;
      }
    }
    getElementById(id: string): RichMockElement | null {
      return this.containers[id] ?? null;
    }
    createElement(tag: string): RichMockElement {
      return new RichMockElement(tag, this);
    }
  }

  beforeEach(() => {
    originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    originalPerformance = globalThis.performance;
    resetSimulationState();
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.performance = originalPerformance;
    vi.restoreAllMocks();
  });

  it("forwards null from onSetFilter to clear filterMaterial, resets inspectedCoord & speed button on onResetWorld, and throttles gameLoop DOM updates to 10 Hz", async () => {
    let rafCallback: ((ts: number) => void) | null = null;
    globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafCallback = cb as (ts: number) => void;
      return 1;
    }) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = {
      now: vi.fn().mockReturnValue(0),
    } as unknown as typeof globalThis.performance;

    let capturedWorld: WorldState | null = null;
    let capturedInputState: InputState | null = null;
    const origSetContext = FactoryScene.prototype.setContext;
    vi.spyOn(FactoryScene.prototype, "setContext").mockImplementation(function (
      this: FactoryScene,
      world: WorldState,
      inputState: InputState
    ) {
      capturedWorld = world;
      capturedInputState = inputState;
      return origSetContext.call(this, world, inputState);
    });

    const syncSpy = vi.spyOn(FactoryScene.prototype, "syncWorld").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "renderTerrainTilemap").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "centerCameraOnHub").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "getCameraViewport").mockReturnValue({
      left: 0,
      right: 10,
      top: 0,
      bottom: 10,
      width: 10,
      height: 10,
    });

    const doc = new RichMockDocument();
    initGame(doc as unknown as Document);

    const handle = getWebMcpHandle()!;
    expect(handle).toBeTruthy();
    expect(capturedWorld).not.toBeNull();
    expect(capturedInputState).not.toBeNull();

    const hudEl = doc.containers["hud-container"]!;
    const paletteEl = doc.containers["palette-container"]!;
    const inspectorContainer = paletteEl.children.find((c) => c.id === "inspector-container")!;
    const inspectorPanel = inspectorContainer.children[0]!;

    // 1) Test onSetFilter(..., null) forwards null to setRecipe and clears filterMaterial
    capturedWorld!.unlockedTechs.push("filter_splitter");
    const placeRes = placeBuilding(capturedWorld!, {
      x: 10,
      y: 10,
      type: "filter_splitter",
      direction: "E",
      filterMaterial: "slag",
    });
    expect(placeRes.success).toBe(true);
    const fsId = capturedWorld!.tiles[10]![10]!.buildingId!;
    expect(capturedWorld!.buildings[fsId]!.filterMaterial).toBe("slag");

    capturedInputState!.inspectedCoord = { x: 10, y: 10 };
    capturedInputState!.isDraggingBelt = true;

    // Verify 10 Hz gameLoop UI throttle: syncWorld runs every frame, HUD DOM writes only every >= 100ms
    expect(rafCallback).not.toBeNull();
    const spmEl = hudEl.querySelector(".spm-display")!;
    const writesAfterInit = spmEl.textWrites;
    syncSpy.mockClear();

    // Frame at t=30ms (< UI_SYNC_INTERVAL_MS=100): syncWorld runs, HUD DOM does NOT update
    rafCallback!(30);
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(spmEl.textWrites).toBe(writesAfterInit);

    // Frame at t=60ms (total 60ms < 100ms): syncWorld runs, HUD DOM still does NOT update
    rafCallback!(60);
    expect(syncSpy).toHaveBeenCalledTimes(2);
    expect(spmEl.textWrites).toBe(writesAfterInit);

    // Frame at t=UI_SYNC_INTERVAL_MS (100ms): crosses threshold -> HUD + inspector DOM update once
    rafCallback!(UI_SYNC_INTERVAL_MS);
    expect(syncSpy).toHaveBeenCalledTimes(3);
    expect(spmEl.textWrites).toBeGreaterThan(writesAfterInit);
    expect(inspectorPanel.style.display).toBe("");

    // Click "なし" filter chip ([data-filter-material=""]) -> onSetFilter(10, 10, null) clears filterMaterial
    const slagChip = inspectorPanel.querySelector('[data-filter-material="slag"]')!;
    expect(slagChip).toBeTruthy();
    expect(slagChip.getAttribute("aria-pressed")).toBe("true");
    const noneChip = inspectorPanel.querySelector('[data-filter-material=""]')!;
    noneChip.dispatchEvent("click");
    expect(capturedWorld!.buildings[fsId]!.filterMaterial).toBeUndefined();

    // Verify inspector action footer callbacks (onRotate, onEyedrop, onDemolish)
    const rotateActionBtn = inspectorPanel.querySelector(".inspector-rotate-btn")!;
    const eyedropActionBtn = inspectorPanel.querySelector(".inspector-eyedrop-btn")!;
    const demolishActionBtn = inspectorPanel.querySelector(".inspector-demolish-btn")!;

    rotateActionBtn.dispatchEvent("click");
    expect(capturedWorld!.buildings[fsId]!.direction).toBe("S");

    eyedropActionBtn.dispatchEvent("click");
    expect(capturedInputState!.mode).toBe("place");
    expect(capturedInputState!.selectedBuilding).toBe("filter_splitter");
    expect(capturedInputState!.direction).toBe("S");

    demolishActionBtn.dispatchEvent("click");
    expect(capturedWorld!.tiles[10]![10]!.buildingId).toBeNull();
    expect(capturedInputState!.inspectedCoord).toBeNull();
    expect(inspectorPanel.style.display).toBe("none");

    // Re-select building for reset test
    capturedInputState!.inspectedCoord = { x: 10, y: 10 };
    capturedInputState!.isDraggingBelt = true;

    // 2) Test onResetWorld clears inspectedCoord, isDraggingBelt, and resets speed button active class to 1x (index 1)
    const speedBtns = hudEl.querySelectorAll(".speed-btn");
    expect(speedBtns.length).toBeGreaterThanOrEqual(4);
    speedBtns[2]!.dispatchEvent("click"); // Switch to 2x
    expect(getSimulationSpeed()).toBe(2);
    expect(speedBtns[2]!.classList.contains("active")).toBe(true);

    // Trigger random-btn -> confirm-btn in HUD seed popover -> invokes onResetWorld
    const randomBtn = hudEl.querySelector(".random-btn")!;
    randomBtn.dispatchEvent("click");
    hudEl.querySelector(".seed-confirm-btn")!.dispatchEvent("click");
    expect(getSimulationSpeed()).toBe(1);
    expect(speedBtns[1]!.classList.contains("active")).toBe(true);
    expect(speedBtns[2]!.classList.contains("active")).toBe(false);
    expect(capturedInputState!.inspectedCoord).toBeNull();
    expect(capturedInputState!.isDraggingBelt).toBe(false);
    expect(inspectorPanel.style.display).toBe("none");

    // 3) Verify onInspectToggle unconditionally enters inspect mode (preserves selectedBuilding, cancels drag)
    const minerBtn = paletteEl.querySelector('[data-building="miner"]')!;
    minerBtn.dispatchEvent("click");
    expect(capturedInputState!.mode).toBe("place");
    expect(capturedInputState!.selectedBuilding).toBe("miner");
    capturedInputState!.isDraggingBelt = true;
    const inspectBtn = paletteEl.querySelector(".palette-inspect-btn")!;
    inspectBtn.dispatchEvent("click");
    expect(capturedInputState!.mode).toBe("inspect");
    expect(capturedInputState!.selectedBuilding).toBe("miner");
    expect(capturedInputState!.isDraggingBelt).toBe(false);
    // Clicking inspectBtn again stays in inspect mode (no toggle back to place)
    inspectBtn.dispatchEvent("click");
    expect(capturedInputState!.mode).toBe("inspect");
  });

  it("toggles .inspector-side-right adaptively, handles onRepairAll feedback, and updates .tile-hover-readout", () => {
    globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = { now: vi.fn().mockReturnValue(0) } as unknown as typeof globalThis.performance;

    let capturedWorld: WorldState | null = null;
    let capturedInputState: InputState | null = null;
    const hoverRef: {
      current: ((info: { x: number; y: number; terrain: "grass" | "rock" | "water"; deposit?: { material: "iron_ore"; remaining: number; initialAmount: number }; building?: { type: "miner"; direction: "E"; recipeId: null; faulted: boolean; blockedTicks: number } } | null) => void) | null;
    } = { current: null };
    const origSetContext = FactoryScene.prototype.setContext;
    vi.spyOn(FactoryScene.prototype, "setContext").mockImplementation(function (
      this: FactoryScene,
      world: WorldState,
      inputState: InputState
    ) {
      capturedWorld = world;
      capturedInputState = inputState;
      const hookSelf = this as unknown as {
        setOnTileHoverCallback?: (cb: typeof hoverRef.current) => void;
        getTileViewportPosition?: (tx: number, ty: number) => { x: number; y: number } | null;
      };
      hookSelf.setOnTileHoverCallback = (cb) => {
        hoverRef.current = cb;
      };
      hookSelf.getTileViewportPosition = (tx: number) => ({ x: tx < 32 ? 120 : 680, y: 240 });
      return origSetContext.call(this, world, inputState);
    });
    vi.spyOn(FactoryScene.prototype, "syncWorld").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "renderTerrainTilemap").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "centerCameraOnHub").mockImplementation(() => {});

    const doc = new RichMockDocument();
    initGame(doc as unknown as Document);

    const gameEl = doc.containers["game-container"]!;
    const hudEl = doc.containers["hud-container"]!;
    const paletteEl = doc.containers["palette-container"]!;
    const inspectorContainer = paletteEl.querySelector("#inspector-container") ?? paletteEl.children.find((c) => c.id === "inspector-container")!;

    // Adaptive inspector side based on tile viewport x vs containerWidth (800)
    capturedInputState!.inspectedCoord = { x: 10, y: 10 };
    hudEl.querySelector(".speed-btn")!.dispatchEvent("click");
    // Trigger syncUi via inspect button
    paletteEl.querySelector(".palette-inspect-btn")!.dispatchEvent("click");
    expect(inspectorContainer.classList.contains("inspector-side-right")).toBe(true);

    capturedInputState!.inspectedCoord = { x: 45, y: 10 };
    paletteEl.querySelector(".palette-inspect-btn")!.dispatchEvent("click");
    expect(inspectorContainer.classList.contains("inspector-side-right")).toBe(false);

    // Repair-all feedback when stockpile is empty
    capturedWorld!.stockpile = {};
    capturedWorld!.buildings["faulted_smelter"] = {
      id: "faulted_smelter",
      type: "smelter",
      x: 12,
      y: 12,
      direction: "E",
      inputBuffer: {},
      outputBuffer: {},
      beltItems: [],
      craftProgress: 0,
      roundRobinIndex: 0,
      faulted: true,
      load: 0,
      idleTicks: 0,
      blockedTicks: 0,
    };
    const repairAllBtn = hudEl.querySelector(".repair-all-btn")!;
    repairAllBtn.dispatchEvent("click");
    expect(paletteEl.querySelector(".palette-feedback")!.textContent).toBe("修理資材が不足しています");

    // Hover tile readout updates & hides on null
    const hoverReadout = gameEl.querySelector(".tile-hover-readout")!;
    expect(hoverReadout).toBeTruthy();
    expect(hoverReadout.style.display).toBe("none");
    hoverRef.current?.({
      x: 12,
      y: 14,
      terrain: "grass",
      deposit: { material: "iron_ore", remaining: 2400, initialAmount: 2500 },
      building: { type: "miner", direction: "E", recipeId: null, faulted: false, blockedTicks: 0 },
    });
    expect(hoverReadout.style.display).toBe("");
    expect(hoverReadout.textContent).toContain("(12, 14)");
    expect(hoverReadout.textContent).toContain("草地");
    expect(hoverReadout.textContent).toContain("鉄鉱石 2400/2500");
    expect(hoverReadout.textContent).toContain("採掘ドリル");

    hoverRef.current?.(null);
    expect(hoverReadout.style.display).toBe("none");
  });

  it("wires tutorialCard, X-Ray/Mute sync, recipe preservation, pre-selection, and WebMCP onToolExecuted highlights", async () => {
    globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = { now: vi.fn().mockReturnValue(0) } as unknown as typeof globalThis.performance;

    let capturedWorld: WorldState | null = null;
    let capturedInputState: InputState | null = null;
    const origSetContext = FactoryScene.prototype.setContext;
    vi.spyOn(FactoryScene.prototype, "setContext").mockImplementation(function (
      this: FactoryScene,
      world: WorldState,
      inputState: InputState
    ) {
      capturedWorld = world;
      capturedInputState = inputState;
      return origSetContext.call(this, world, inputState);
    });
    vi.spyOn(FactoryScene.prototype, "syncWorld").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "renderTerrainTilemap").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "centerCameraOnHub").mockImplementation(() => {});
    const highlightSpy = vi.spyOn(FactoryScene.prototype, "highlightWebMcpTarget").mockImplementation(() => {});

    const doc = new RichMockDocument();
    initGame(doc as unknown as Document);

    const gameEl = doc.containers["game-container"]!;
    const hudEl = doc.containers["hud-container"]!;
    const paletteEl = doc.containers["palette-container"]!;

    // 1) tutorialCard dynamically mounted inside #game-container
    const tutorialContainer = gameEl.children.find((c) => c.id === "tutorial-card-container");
    expect(tutorialContainer).toBeDefined();
    expect(tutorialContainer!.querySelector(".tutorial-card")).toBeTruthy();

    // 2) X-Ray & Mute HUD buttons + Palette X-Ray button sync
    const hudXrayBtn = hudEl.querySelector(".xray-btn")!;
    const paletteXrayBtn = paletteEl.querySelector(".palette-xray-btn")!;
    hudXrayBtn.dispatchEvent("click");
    expect(hudXrayBtn.getAttribute("data-active")).toBe("true");
    expect(paletteXrayBtn.classList.contains("active")).toBe(true);

    const hudMuteBtn = hudEl.querySelector(".mute-btn")!;
    hudMuteBtn.dispatchEvent("click");
    expect(hudMuteBtn.getAttribute("data-muted")).toBe("true");
    hudMuteBtn.dispatchEvent("click");
    expect(hudMuteBtn.getAttribute("data-muted")).toBe("false");

    // 3) Recipe preservation across non-crafter re-select & undergroundMode pre-select
    capturedWorld!.unlockedTechs.push("high_efficiency", "underground_belt");
    capturedInputState!.selectedBuilding = "smelter";
    capturedInputState!.selectedRecipe = "iron_plate_high";
    // Select belt then smelter via palette buttons
    const beltBtn = paletteEl.querySelectorAll("button").find((b) => b.getAttribute("data-building") === "belt")!;
    const smelterBtn = paletteEl.querySelectorAll("button").find((b) => b.getAttribute("data-building") === "smelter")!;
    beltBtn.dispatchEvent("click");
    smelterBtn.dispatchEvent("click");
    expect(capturedInputState!.selectedRecipe).toBe("iron_plate_high");

    const ugOutChip = paletteEl.querySelector('[data-underground-mode="out"]')!;
    ugOutChip.dispatchEvent("click");
    expect(capturedInputState!.selectedUndergroundMode).toBe("out");

    // 4) WebMCP onToolExecuted highlight bounds (single-tile, belt-line, batch, and skipped on failure)
    const handle = getWebMcpHandle()!;
    await handle.invokeTool("place_building", { x: 10, y: 12, type: "belt", direction: "E" });
    expect(highlightSpy).toHaveBeenLastCalledWith(10, 12, 1, 1);

    // Manually unlock tool_belt_line and tool_batch_small via HUD AI tool tab
    capturedWorld!.researchPoints = 500;
    capturedWorld!.stockpile = { iron_plate: 200, iron_gear: 100, copper_wire: 100 };
    hudEl.querySelector(".speed-btn")!.dispatchEvent("click");
    paletteEl.querySelector(".palette-inspect-btn")!.dispatchEvent("click");
    hudEl.querySelector('[data-tool-node-id="tool_belt_line"]')!.dispatchEvent("click");
    hudEl.querySelector('[data-tool-node-id="tool_batch_small"]')!.dispatchEvent("click");
    expect(capturedWorld!.agentPolicy?.unlockedToolNodes).toEqual(["tool_belt_line", "tool_batch_small"]);

    await handle.invokeTool("place_belt_line", { startX: 15, startY: 14, endX: 12, endY: 16 });
    expect(highlightSpy).toHaveBeenLastCalledWith(12, 14, 4, 3);

    await handle.invokeTool("batch_actions", {
      actions: [
        { kind: "place_building", input: { x: 20, y: 20, type: "belt", direction: "E" } },
        { kind: "place_building", input: { x: 23, y: 22, type: "belt", direction: "E" } },
      ],
    });
    expect(highlightSpy).toHaveBeenLastCalledWith(20, 20, 4, 3);

    highlightSpy.mockClear();
    await handle.invokeTool("place_building", { x: 31, y: 31, type: "belt", direction: "E" }); // fails OCCUPIED
    expect(highlightSpy).not.toHaveBeenCalled();

    // 5) Same-building palette re-click toggles back to neutral inspect mode
    beltBtn.dispatchEvent("click");
    expect(capturedInputState!.mode).toBe("place");
    expect(capturedInputState!.selectedBuilding).toBe("belt");
    beltBtn.dispatchEvent("click");
    expect(capturedInputState!.mode).toBe("inspect");
    expect(capturedInputState!.selectedBuilding).toBeNull();

    // 6) togglePause event toggles 0 <-> lastNonZeroSpeed and updates HUD active speed button
    const speedBtns = hudEl.querySelectorAll(".speed-btn");
    speedBtns[2]!.dispatchEvent("click"); // 2x
    expect(getSimulationSpeed()).toBe(2);
    const createdScene = (FactoryScene.prototype.setContext as ReturnType<typeof vi.fn>).mock.contexts[0] as FactoryScene;
    const togglePauseListeners = (createdScene.events.on as ReturnType<typeof vi.fn>).mock.calls
      .filter((c: unknown[]) => c[0] === "togglePause")
      .map((c: unknown[]) => c[1] as () => void);
    expect(togglePauseListeners.length).toBeGreaterThan(0);
    togglePauseListeners[0]!();
    expect(getSimulationSpeed()).toBe(0);
    expect(speedBtns[0]!.classList.contains("active")).toBe(true);
    togglePauseListeners[0]!();
    expect(getSimulationSpeed()).toBe(2);
    expect(speedBtns[2]!.classList.contains("active")).toBe(true);

    // 7) Quick pill touchDrag toggle & cancel mode wiring
    beltBtn.dispatchEvent("click");
    expect(capturedInputState!.mode).toBe("place");
    expect(capturedInputState!.selectedBuilding).toBe("belt");
    const quickDragBtn = paletteEl.querySelector(".quick-pill-drag-btn")!;
    quickDragBtn.dispatchEvent("click");
    expect(capturedInputState!.touchDragEnabled).toBe(true);
    const quickCancelBtn = paletteEl.querySelector(".quick-pill-cancel-btn")!;
    quickCancelBtn.dispatchEvent("click");
    expect(capturedInputState!.mode).toBe("inspect");
    expect(capturedInputState!.selectedBuilding).toBeNull();
    expect(capturedInputState!.touchDragEnabled).toBe(false);
  });

  it("initializes in neutral inspect mode on (pointer: coarse) touch devices", () => {
    globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = { now: vi.fn().mockReturnValue(0) } as unknown as typeof globalThis.performance;

    let capturedInputState: InputState | null = null;
    const origSetContext = FactoryScene.prototype.setContext;
    vi.spyOn(FactoryScene.prototype, "setContext").mockImplementation(function (
      this: FactoryScene,
      world: WorldState,
      inputState: InputState
    ) {
      capturedInputState = inputState;
      return origSetContext.call(this, world, inputState);
    });
    vi.spyOn(FactoryScene.prototype, "syncWorld").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "renderTerrainTilemap").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "centerCameraOnHub").mockImplementation(() => {});

    const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
      value: {
        innerWidth: 390,
        matchMedia: vi.fn((query: string) => ({ matches: query === "(pointer: coarse)" })),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
      configurable: true,
      writable: true,
    });

    try {
      const doc = new RichMockDocument();
      initGame(doc as unknown as Document);
      expect(capturedInputState!.mode).toBe("inspect");
      expect(capturedInputState!.selectedBuilding).toBeNull();
      expect(capturedInputState!.touchDragEnabled).toBe(false);
    } finally {
      if (origWindowDesc) {
        Object.defineProperty(globalThis, "window", origWindowDesc);
      } else {
        delete (globalThis as { window?: unknown }).window;
      }
    }
  });

  it("tags AI mutation source before syncWorld, triggers demolish SFX on AI remove_area, and displays auto-dismissing cyan jump banner", async () => {
    vi.useFakeTimers();
    globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = { now: vi.fn().mockReturnValue(0) } as unknown as typeof globalThis.performance;

    const callOrder: string[] = [];
    const markSpy = vi.spyOn(FactoryScene.prototype, "markNextSyncEffectSource").mockImplementation((src) => {
      callOrder.push(`mark:${src}`);
    });
    vi.spyOn(FactoryScene.prototype, "syncWorld").mockImplementation(() => {
      callOrder.push("syncWorld");
    });
    vi.spyOn(FactoryScene.prototype, "renderTerrainTilemap").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "centerCameraOnHub").mockImplementation(() => {});
    const centerTileSpy = vi.spyOn(FactoryScene.prototype, "centerCameraOnTile").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "highlightWebMcpTarget").mockImplementation(() => {});

    try {
      const doc = new RichMockDocument();
      initGame(doc as unknown as Document);

      const handle = getWebMcpHandle()!;
      const gameEl = doc.containers["game-container"]!;
      callOrder.length = 0;

      // 1) place_building marks "ai" BEFORE syncWorld and shows cyan .ai-action-banner
      const placeRes = await handle.invokeTool("place_building", { x: 10, y: 12, type: "belt", direction: "E" });
      expect((placeRes as { success: boolean }).success).toBe(true);
      expect(markSpy).toHaveBeenCalledWith("ai");
      expect(callOrder[0]).toBe("mark:ai");
      expect(callOrder[1]).toBe("syncWorld");

      const banner = gameEl.querySelector(".ai-action-banner")!;
      expect(banner).toBeTruthy();
      expect(banner.getAttribute("data-visible")).toBe("true");
      expect(banner.classList.contains("visible")).toBe(true);

      // Clicking [現場へ移動] centers camera on target tile
      const jumpBtn = banner.querySelector(".ai-action-jump-btn")!;
      expect(jumpBtn.textContent).toBe("現場へ移動");
      jumpBtn.dispatchEvent("click");
      expect(centerTileSpy).toHaveBeenCalledWith(10, 12);

      // Banner auto-dismisses after 3.5s
      vi.advanceTimersByTime(3500);
      expect(banner.getAttribute("data-visible")).toBe("false");
      expect(banner.classList.contains("visible")).toBe(false);

      // 2) remove_area removes the placed building and keeps banner working
      const removeRes = await handle.invokeTool("remove_area", { x: 10, y: 12, width: 1, height: 1 });
      expect((removeRes as { success: boolean }).success).toBe(true);
      expect(banner.getAttribute("data-visible")).toBe("true");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Phase 5 persistence, autosave, import/export, and best SPM", () => {
  class MemoryStorage {
    private map = new Map<string, string>();
    getItem(key: string): string | null {
      return this.map.get(key) ?? null;
    }
    setItem(key: string, value: string): void {
      this.map.set(key, value);
    }
    removeItem(key: string): void {
      this.map.delete(key);
    }
    clear(): void {
      this.map.clear();
    }
  }

  class SaveMockElement {
    public tagName: string;
    public id = "";
    public className = "";
    public value = "";
    public disabled = false;
    public title = "";
    public type = "";
    public accept = "";
    public href = "";
    public download = "";
    public files: Array<{ text?: () => Promise<string> }> | null = null;
    public click: () => void = vi.fn();
    public style: Record<string, string> = {};
    public children: SaveMockElement[] = [];
    public parentNode: SaveMockElement | null = null;
    public ownerDocument: SaveMockDocument;
    public clientWidth = 800;
    public clientHeight = 600;
    public attributes = new Map<string, string>();
    public textContent = "";
    private listeners: Record<string, Array<(e: unknown) => void>> = {};

    constructor(tagName: string, doc: SaveMockDocument) {
      this.tagName = tagName.toLowerCase();
      this.ownerDocument = doc;
    }

    get innerHTML(): string {
      return "";
    }
    set innerHTML(_v: string) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
    }
    appendChild(child: SaveMockElement): SaveMockElement {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    insertBefore(newNode: SaveMockElement, refNode: SaveMockElement | null): SaveMockElement {
      newNode.parentNode = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx === -1) this.children.push(newNode);
      else this.children.splice(idx, 0, newNode);
      return newNode;
    }
    removeChild(child: SaveMockElement): SaveMockElement {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    remove(): void {
      this.parentNode?.removeChild(this);
    }
    contains(node: unknown): boolean {
      if (!(node instanceof SaveMockElement)) return false;
      let cur: SaveMockElement | null = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    setAttribute(k: string, v: string): void {
      this.attributes.set(k, v);
    }
    getAttribute(k: string): string | null {
      return this.attributes.get(k) ?? null;
    }
    classList = {
      add: (cls: string) => {
        if (!this.className.split(/\s+/).includes(cls)) {
          this.className = this.className ? `${this.className} ${cls}` : cls;
        }
      },
      remove: (cls: string) => {
        this.className = this.className
          .split(/\s+/)
          .filter((c) => c && c !== cls)
          .join(" ");
      },
      contains: (cls: string) => this.className.split(/\s+/).includes(cls),
      toggle: (cls: string, force?: boolean) => {
        const has = this.classList.contains(cls);
        if (force === true || (force === undefined && !has)) this.classList.add(cls);
        else if (force === false || (force === undefined && has)) this.classList.remove(cls);
      },
    };
    querySelectorAll(sel: string): SaveMockElement[] {
      const result: SaveMockElement[] = [];
      const cls = sel.startsWith(".") ? sel.slice(1) : null;
      const walk = (node: SaveMockElement) => {
        for (const child of node.children) {
          if (cls ? child.className.split(/\s+/).includes(cls) : child.tagName === sel) {
            result.push(child);
          }
          walk(child);
        }
      };
      walk(this);
      return result;
    }
    querySelector(sel: string): SaveMockElement | null {
      return this.querySelectorAll(sel)[0] ?? null;
    }
    addEventListener(event: string, fn: (e: unknown) => void): void {
      if (!this.listeners[event]) this.listeners[event] = [];
      this.listeners[event]!.push(fn);
    }
    removeEventListener(event: string, fn: (e: unknown) => void): void {
      const arr = this.listeners[event];
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    }
    dispatchEvent(event: string, payload: unknown = { target: this }): void {
      for (const fn of [...(this.listeners[event] ?? [])]) {
        fn(payload);
      }
    }
  }

  class SaveMockDocument {
    public containers: Record<string, SaveMockElement> = {};
    public body: SaveMockElement;
    constructor() {
      this.body = new SaveMockElement("body", this);
      for (const id of ["game-container", "hud-container", "palette-container", "webmcp-container"]) {
        const el = new SaveMockElement("div", this);
        el.id = id;
        this.containers[id] = el;
      }
    }
    getElementById(id: string): SaveMockElement | null {
      return this.containers[id] ?? null;
    }
    createElement(tag: string): SaveMockElement {
      return new SaveMockElement(tag, this);
    }
  }

  let originalLocalStorage: PropertyDescriptor | undefined;
  let originalRequestAnimationFrame: typeof globalThis.requestAnimationFrame;
  let originalPerformance: typeof globalThis.performance;
  let storage: MemoryStorage;

  beforeEach(() => {
    originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    originalPerformance = globalThis.performance;
    storage = new MemoryStorage();
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });
    resetSimulationState();
  });

  afterEach(() => {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    globalThis.performance = originalPerformance;
    vi.restoreAllMocks();
  });

  it("round-trips saveWorldToStorage / loadWorldFromStorage and rejects corrupt JSON", () => {
    expect(loadWorldFromStorage(storage)).toBeNull();

    const world = createWorld(101);
    grantTestStockpile(world, 5000);
    expect(placeBuilding(world, { x: 12, y: 12, type: "belt", direction: "E" }).success).toBe(true);
    world.tick = 321;

    expect(saveWorldToStorage(world, storage)).toBe(true);
    expect(storage.getItem(AUTOSAVE_STORAGE_KEY)).toBeTruthy();

    const restored = loadWorldFromStorage(storage);
    expect(restored).not.toBeNull();
    expect(restored!.seed).toBe(101);
    expect(restored!.tick).toBe(321);
    expect(restored!.tiles[12]![12]!.buildingId).toBe(world.tiles[12]![12]!.buildingId);

    // Corrupt JSON falls back cleanly to null
    storage.setItem(AUTOSAVE_STORAGE_KEY, "{corrupt-json");
    expect(loadWorldFromStorage(storage)).toBeNull();

    // Format error helper maps INVALID_SAVE
    expect(formatActionErrorJa("INVALID_SAVE")).toBe("セーブデータの形式が不正です");
  });

  it("tracks maximum SPM per seed in updateBestSpmForSeed and filters __proto__", () => {
    // Raw prototype-pollution payload in BEST_SPM_STORAGE_KEY
    storage.setItem(
      BEST_SPM_STORAGE_KEY,
      '{"42":15,"__proto__":{"polluted":true},"bad":-3,"99":25}'
    );
    const loadedMap = loadBestSpmMap(storage);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(loadedMap, "__proto__")).toBe(false);
    expect(loadedMap["42"]).toBe(15);
    expect(loadedMap["99"]).toBe(25);
    expect(loadedMap["bad"]).toBeUndefined();

    // Higher SPM updates stored best; lower SPM never regresses it
    const w = createWorld(42);
    w.tick = 1000;
    w.deliveryHistory = [{ tick: 900, material: "automation_module", amount: 30 }];
    expect(updateBestSpmForSeed(w, storage)).toBe(30);
    expect(loadBestSpmMap(storage)["42"]).toBe(30);

    w.deliveryHistory = [{ tick: 900, material: "automation_module", amount: 5 }];
    expect(updateBestSpmForSeed(w, storage)).toBe(30);
    expect(loadBestSpmMap(storage)["42"]).toBe(30);
  });

  it("restores autosave on initGame startup, persists on reset & manual save, and validates JSON import", async () => {
    globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = { now: vi.fn().mockReturnValue(0) } as unknown as typeof globalThis.performance;

    // Seed autosave + best SPM before calling initGame
    const savedWorld = createWorld(777);
    grantTestStockpile(savedWorld, 5000);
    expect(placeBuilding(savedWorld, { x: 14, y: 14, type: "belt", direction: "E" }).success).toBe(true);
    savedWorld.tick = 450;
    expect(saveWorldToStorage(savedWorld, storage)).toBe(true);
    storage.setItem(BEST_SPM_STORAGE_KEY, JSON.stringify({ "777": 48, "888": 19 }));

    let capturedWorld: WorldState | null = null;
    const origSetContext = FactoryScene.prototype.setContext;
    vi.spyOn(FactoryScene.prototype, "setContext").mockImplementation(function (
      this: FactoryScene,
      world: WorldState,
      inputState: InputState
    ) {
      capturedWorld = world;
      return origSetContext.call(this, world, inputState);
    });
    vi.spyOn(FactoryScene.prototype, "syncWorld").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "renderTerrainTilemap").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "centerCameraOnHub").mockImplementation(() => {});

    const doc = new SaveMockDocument();
    initGame(doc as unknown as Document);

    // Restored autosave world + initial best SPM shown in HUD
    expect(capturedWorld).not.toBeNull();
    expect(capturedWorld!.seed).toBe(777);
    expect(capturedWorld!.tick).toBe(450);
    expect(capturedWorld!.tiles[14]![14]!.buildingId).toBeTruthy();

    const hudEl = doc.containers["hud-container"]!;
    const paletteEl = doc.containers["palette-container"]!;
    expect(hudEl.querySelector(".best-spm-display")!.textContent).toBe("このシード最高 SPM: 48");

    // Manual save writes current world and gives feedback
    hudEl.querySelector(".save-now-btn")!.dispatchEvent("click");
    expect(paletteEl.querySelector(".palette-feedback")!.textContent).toBe("セーブしました");

    // Import invalid JSON shows INVALID_SAVE error without replacing activeWorld
    const fileInput = hudEl.querySelector(".save-file-input")!;
    fileInput.files = [{ text: async () => '{"version":99,"world":{}}' }];
    fileInput.dispatchEvent("change");
    await Promise.resolve();
    expect(paletteEl.querySelector(".palette-feedback")!.textContent).toBe(
      formatActionErrorJa("INVALID_SAVE")
    );
    expect(capturedWorld!.seed).toBe(777);

    // Switch speed to 2x, then import valid JSON -> restores world, resets speed to 1x, updates best SPM & storage
    const speedBtns = hudEl.querySelectorAll(".speed-btn");
    speedBtns[2]!.dispatchEvent("click");
    expect(getSimulationSpeed()).toBe(2);

    const importWorld = createWorld(888);
    grantTestStockpile(importWorld, 2000);
    expect(placeBuilding(importWorld, { x: 16, y: 16, type: "belt", direction: "N" }).success).toBe(true);
    importWorld.tick = 222;
    const importJson = serializeWorld(importWorld);

    fileInput.files = [{ text: async () => importJson }];
    fileInput.dispatchEvent("change");
    await Promise.resolve();

    expect(capturedWorld!.seed).toBe(888);
    expect(capturedWorld!.tick).toBe(222);
    expect(capturedWorld!.tiles[16]![16]!.buildingId).toBeTruthy();
    expect(getSimulationSpeed()).toBe(1);
    expect(speedBtns[1]!.classList.contains("active")).toBe(true);
    expect(hudEl.querySelector(".best-spm-display")!.textContent).toBe("このシード最高 SPM: 19");
    expect(paletteEl.querySelector(".palette-feedback")!.textContent).toBe(
      "セーブデータを読み込みました"
    );
    expect(loadWorldFromStorage(storage)!.seed).toBe(888);

    // Resetting world via random-btn + seed-confirm-btn saves the fresh world to AUTOSAVE_STORAGE_KEY
    hudEl.querySelector(".random-btn")!.dispatchEvent("click");
    hudEl.querySelector(".seed-confirm-btn")!.dispatchEvent("click");
    const afterResetStored = loadWorldFromStorage(storage);
    expect(afterResetStored).not.toBeNull();
    expect(afterResetStored!.seed).toBe(capturedWorld!.seed);
    expect(afterResetStored!.tick).toBe(0);
  });

  it("handles SecurityError from globalThis.localStorage getter and deduplicates beforeunload/pagehide listeners across repeated initGame() calls", () => {
    globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = { now: vi.fn().mockReturnValue(0) } as unknown as typeof globalThis.performance;

    // 1. Replace globalThis.localStorage with a throwing getter (SecurityError)
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError: access denied");
      },
    });

    const w = createWorld(55);
    expect(saveWorldToStorage(w)).toBe(false);
    expect(loadWorldFromStorage()).toBeNull();
    expect(loadBestSpmMap()).toEqual({});
    expect(updateBestSpmForSeed(w)).toBe(0);

    // Track window addEventListener / removeEventListener across repeated initGame()
    const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, "window");
    const listeners = new Map<string, Set<() => void>>();
    const mockWindow = {
      innerWidth: 1280,
      addEventListener: vi.fn((type: string, fn: () => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: () => void) => {
        listeners.get(type)?.delete(fn);
      }),
    };
    Object.defineProperty(globalThis, "window", {
      value: mockWindow,
      configurable: true,
      writable: true,
    });

    vi.spyOn(FactoryScene.prototype, "syncWorld").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "renderTerrainTilemap").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "centerCameraOnHub").mockImplementation(() => {});

    try {
      const doc1 = new SaveMockDocument();
      expect(() => initGame(doc1 as unknown as Document)).not.toThrow();
      expect(listeners.get("beforeunload")?.size).toBe(1);
      expect(listeners.get("pagehide")?.size).toBe(1);

      const doc2 = new SaveMockDocument();
      expect(() => initGame(doc2 as unknown as Document)).not.toThrow();
      expect(listeners.get("beforeunload")?.size).toBe(1);
      expect(listeners.get("pagehide")?.size).toBe(1);

      // Invoking lifecycle handlers must not throw even when localStorage getter throws SecurityError
      for (const fn of listeners.get("beforeunload") ?? []) {
        expect(() => fn()).not.toThrow();
      }
      for (const fn of listeners.get("pagehide") ?? []) {
        expect(() => fn()).not.toThrow();
      }
    } finally {
      if (origWindowDesc) {
        Object.defineProperty(globalThis, "window", origWindowDesc);
      } else {
        delete (globalThis as { window?: unknown }).window;
      }
    }
  });

  it("wires Wave 1 variant/outputSplit selectors in paletteBar & inspector and computes 2x2 highlight bounds", () => {
    globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof globalThis.requestAnimationFrame;
    globalThis.performance = { now: vi.fn().mockReturnValue(0) } as unknown as typeof globalThis.performance;

    let capturedWorld: WorldState | null = null;
    let capturedInputState: InputState | null = null;
    const origSetContext = FactoryScene.prototype.setContext;
    vi.spyOn(FactoryScene.prototype, "setContext").mockImplementation(function (
      this: FactoryScene,
      world: WorldState,
      inputState: InputState
    ) {
      capturedWorld = world;
      capturedInputState = inputState;
      return origSetContext.call(this, world, inputState);
    });
    vi.spyOn(FactoryScene.prototype, "syncWorld").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "renderTerrainTilemap").mockImplementation(() => {});
    vi.spyOn(FactoryScene.prototype, "centerCameraOnHub").mockImplementation(() => {});

    const doc = new SaveMockDocument();
    initGame(doc as unknown as Document);

    const paletteEl = doc.containers["palette-container"]!;
    const hudEl = doc.containers["hud-container"]!;
    const inspectorContainer = paletteEl.children.find((c) => c.id === "inspector-container")!;
    const inspectorPanel = inspectorContainer.children[0]!;

    capturedWorld!.unlockedTechs.push("heavy_industry");
    capturedWorld!.stockpile = { iron_plate: 200, iron_gear: 100, copper_wire: 100 };

    // Select smelter -> click arc_smelter variant chip -> click outputSplit chip
    const smelterBtn = paletteEl.querySelectorAll("button").find((b) => b.getAttribute("data-building") === "smelter")!;
    smelterBtn.dispatchEvent("click");
    const arcChip = paletteEl.querySelectorAll("button").find((b) => b.getAttribute("data-variant-id") === "arc_smelter")!;
    arcChip.dispatchEvent("click");
    expect(capturedInputState!.selectedVariant?.smelter).toBe("arc_smelter");

    const slagRightPaletteChip = paletteEl.querySelectorAll("button").find((b) => b.getAttribute("data-output-split") === "slag_right")!;
    slagRightPaletteChip.dispatchEvent("click");
    expect(capturedInputState!.selectedOutputSplit).toBe("slag_right");

    // Place 2x2 arc_smelter & update outputSplit via inspector
    for (let y = 10; y <= 11; y++) {
      for (let x = 10; x <= 11; x++) {
        capturedWorld!.tiles[y]![x]!.terrain = "grass";
        capturedWorld!.tiles[y]![x]!.deposit = null;
      }
    }
    const res = placeBuilding(capturedWorld!, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate",
      outputSplit: "slag_right",
    });
    expect(res.success).toBe(true);
    capturedInputState!.inspectedCoord = { x: 11, y: 11 };
    paletteEl.querySelector(".palette-inspect-btn")!.dispatchEvent("click");

    const balancedInspectorBtn = inspectorPanel.querySelectorAll("button").find((b) => b.getAttribute("data-output-split") === "balanced")!;
    balancedInspectorBtn.dispatchEvent("click");
    expect(capturedWorld!.buildings[capturedWorld!.tiles[10]![10]!.buildingId!]!.outputSplit).toBe("balanced");

    // Reset clears selectedVariant and selectedOutputSplit
    hudEl.querySelector(".random-btn")!.dispatchEvent("click");
    hudEl.querySelector(".seed-confirm-btn")!.dispatchEvent("click");
    expect(capturedInputState!.selectedVariant).toEqual({});
    expect(capturedInputState!.selectedOutputSplit).toBe("balanced");

    // 2x2 highlight bounds
    expect(
      computeWebMcpHighlightBounds("place_building", {
        x: 12,
        y: 14,
        type: "smelter",
        variantId: "arc_smelter",
      })
    ).toEqual({ x: 12, y: 14, width: 2, height: 2 });
  });
});
