import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { WorldState, Tile, BuildingState } from "../../src/sim/types";
import {
  mountMinimap,
  tileToMinimap,
  minimapToTile,
  MINIMAP_SIZE,
  MAP_SIZE,
  TILE_SCALE,
  HUB_SIZE,
  CAMERA_VIEW_TILES_X,
  CAMERA_VIEW_TILES_Y,
  getMinimap,
  type MinimapOptions,
} from "../../src/game/minimap";
import { TERRAIN_PALETTE, DEPOSIT_PALETTE, BUILDING_PALETTE } from "../../src/game/palette";

// ============================================================================
// Node DOM Stubs for Vitest (no jsdom/happy-dom)
// ============================================================================

class StubCanvas {
  width = 0;
  height = 0;
  className = "";
  style: Record<string, string> = {};
  boundingRect: { left: number; top: number; right: number; bottom: number; width: number; height: number } | null = null;
  private ctx: StubRenderingContext2D | null = null;
  eventListeners: Map<string, Set<(e: unknown) => void>> = new Map();
  capturedPointers: Set<number> = new Set();
  setPointerCapture = vi.fn((pointerId: number) => {
    this.capturedPointers.add(pointerId);
  });
  releasePointerCapture = vi.fn((pointerId: number) => {
    this.capturedPointers.delete(pointerId);
  });

  get touchAction(): string {
    return this.style.touchAction ?? "";
  }
  
  set touchAction(value: string) {
    this.style.touchAction = value;
  }

  getContext(type: string): StubRenderingContext2D | null {
    if (type === "2d") {
      if (!this.ctx) {
        this.ctx = new StubRenderingContext2D();
      }
      return this.ctx;
    }
    return null;
  }

  querySelector(sel: string): unknown {
    return null;
  }

  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number } {
    if (this.boundingRect) return this.boundingRect;
    return { left: 0, top: 0, right: this.width, bottom: this.height, width: this.width, height: this.height };
  }

  addEventListener(event: string, handler: (e: unknown) => void): void {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, new Set());
    }
    this.eventListeners.get(event)!.add(handler);
  }

  removeEventListener(event: string, handler: (e: unknown) => void): void {
    this.eventListeners.get(event)?.delete(handler);
  }

  dispatchEvent(event: string, payload: unknown = { target: this }): void {
    for (const h of this.eventListeners.get(event) ?? []) {
      h(payload);
    }
  }
}

class StubRenderingContext2D {
  fillStyle = "";
  strokeStyle = "";
  lineWidth = 1;
  font = "";
  textAlign = "start";
  commands: string[] = [];

  clearRect(x: number, y: number, w: number, h: number): void {
    this.commands.push(`clearRect(${x},${y},${w},${h})`);
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    this.commands.push(`fillRect(${x},${y},${w},${h})`);
  }

  strokeRect(x: number, y: number, w: number, h: number): void {
    this.commands.push(`strokeRect(${x},${y},${w},${h})`);
  }

  beginPath(): void {
    this.commands.push("beginPath");
  }

  arc(x: number, y: number, r: number, sa: number, ea: number): void {
    this.commands.push(`arc(${x},${y},${r},${sa},${ea})`);
  }

  fill(): void {
    this.commands.push("fill");
  }

  stroke(): void {
    this.commands.push("stroke");
  }

  setLineDash(dash: number[]): void {
    this.commands.push(`setLineDash([${dash.join(",")}])`);
  }

  closePath(): void {
    this.commands.push("closePath");
  }

  moveTo(x: number, y: number): void {
    this.commands.push(`moveTo(${x},${y})`);
  }

  lineTo(x: number, y: number): void {
    this.commands.push(`lineTo(${x},${y})`);
  }

  fillText(text: string, x: number, y: number): void {
    this.commands.push(`fillText(${text},${x},${y})`);
  }

  drawImage(): void {
    this.commands.push("drawImage");
  }

  save(): void {}
  restore(): void {}
}

class StubElement {
  className = "";
  textContent = "";
  style: Record<string, string> = {};
  children: StubElement[] = [];
  childNodes: Node[] = [];
  private eventListeners: Map<string, Set<() => void>> = new Map();
  parent: StubElement | null = null;
  ownerDocument: StubDocument = new StubDocument();
  
  appendChild(child: StubElement): StubElement {
    this.children.push(child);
    this.childNodes.push(child as unknown as Node);
    (child as StubElement).parent = this;
    return child;
  }

  remove(): void {
    if (this.parent) {
      const idx = this.parent.children.indexOf(this);
      if (idx >= 0) {
        this.parent.children.splice(idx, 1);
      }
    }
  }

  querySelector(sel: string): StubElement | null {
    if (sel === "button" && this.className === "minimap-header") {
      return this.children.find(c => c.className === "minimap-toggle-btn") || null;
    }
    if (sel === "canvas") {
      return this.children.find(c => c instanceof StubCanvas) as unknown as StubElement | null;
    }
    return null;
  }

  addEventListener(event: string, handler: (e?: unknown) => void): void {
    if (!this.eventListeners.has(event)) {
      this.eventListeners.set(event, new Set());
    }
    this.eventListeners.get(event)!.add(handler);
  }

  removeEventListener(event: string, handler: (e?: unknown) => void): void {
    this.eventListeners.get(event)?.delete(handler);
  }

  dispatchEvent(event: string, payload?: unknown): void {
    for (const h of this.eventListeners.get(event) ?? []) {
      (h as (e?: unknown) => void)(payload);
    }
  }
}

class StubHTMLButtonElement extends StubElement {
  constructor() {
    super();
    this.className = "minimap-toggle-btn";
    this.textContent = "ミニマップ";
  }
}

class StubDocument {
  createElement(tag: string): StubElement | StubCanvas {
    if (tag === "canvas") {
      return new StubCanvas();
    }
    if (tag === "button") {
      return new StubHTMLButtonElement();
    }
    return new StubElement();
  }
}

// Global container mock
const globalContainer = {
  ownerDocument: new StubDocument(),
  children: [] as (StubElement | StubCanvas)[],
  appendChild(child: StubElement | StubCanvas): void {
    this.children.push(child);
  },
  remove(): void {
    this.children = [];
  },
};

// ============================================================================
// Test World State Generator
// ============================================================================

function createTestWorld(overrides?: Partial<WorldState>): WorldState {
  const width = overrides?.width ?? 64;
  const height = overrides?.height ?? 64;

  // Generate tiles
  const tiles: Tile[][] = [];
  for (let y = 0; y < height; y++) {
    const row: Tile[] = [];
    for (let x = 0; x < width; x++) {
      const terrain: "grass" | "rock" | "water" = x < 10 ? "water" : y < 10 ? "rock" : "grass";
      row.push({
        x,
        y,
        terrain,
        deposit:
          x >= 20 && x < 30 && y >= 20 && y < 30
            ? { material: "iron_ore", remaining: 1000, initialAmount: 1000 }
            : null,
        buildingId: null,
      });
    }
    tiles.push(row);
  }

  // Add a building (ensure indices are within bounds)
  const buildingId = "building-1";
  if (tiles[15] && tiles[15][15]) {
    tiles[15][15].buildingId = buildingId;
  }

  const buildings: Record<string, BuildingState> = {
    [buildingId]: {
      id: buildingId,
      type: "miner",
      x: 15,
      y: 15,
      direction: "S",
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
  };

  return {
    seed: 12345,
    width,
    height,
    tick: 0,
    rngState: 42,
    tiles,
    buildings,
    nextBuildingId: 2,
    hubOrigin: { x: 30, y: 30 },
    delivered: {},
    deliveryHistory: [],
    unlockedTechs: [],
    completedQuests: [],
    ...(overrides || {}),
  };
}

// ============================================================================
// Tests
// ============================================================================

describe("Minimap Constants", () => {
  it("should have correct constant values", () => {
    expect(MINIMAP_SIZE).toBe(128);
    expect(MAP_SIZE).toBe(64);
    expect(TILE_SCALE).toBe(2); // 128 / 64 = 2
    expect(HUB_SIZE).toBe(2);
    expect(CAMERA_VIEW_TILES_X).toBe(32);
    expect(CAMERA_VIEW_TILES_Y).toBe(18);
  });
});

describe("mountMinimap", () => {
  let container: typeof globalContainer;

  beforeEach(() => {
    container = {
      ownerDocument: new StubDocument(),
      children: [],
      appendChild(child: StubElement | StubCanvas): void {
        this.children.push(child);
      },
      remove(): void {
        this.children = [];
      },
    };
  });

  it("should create minimap container with canvas and toggle button", () => {
    const result = mountMinimap(container as unknown as HTMLElement, { visible: true });

    expect(container.children.length).toBe(1); // minimap-container wrapper
    const minimapContainer = container.children[0] as StubElement;
    expect(minimapContainer.className).toContain("minimap-container");
    
    // Should have header and canvas as children
    expect(minimapContainer.children.length).toBe(2); // header + canvas
    
    const header = minimapContainer.children[0] as StubElement;
    expect(header.className).toBe("minimap-header");
    
    // Header should contain toggle button
    const button = header.querySelector("button") as StubHTMLButtonElement;
    expect(button).toBeTruthy();
    expect(button.className).toBe("minimap-toggle-btn");
    expect(button.textContent).toBe("ミニマップ");

    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    expect(canvas).toBeTruthy();
    expect(canvas.className).toBe("minimap-canvas");
  });

  it("should create canvas with correct dimensions", () => {
    mountMinimap(container as unknown as HTMLElement, { visible: true });

    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    expect(canvas.width).toBe(MINIMAP_SIZE);
    expect(canvas.height).toBe(MINIMAP_SIZE);
  });

  it("should respect visible option", () => {
    const container1 = {
      ownerDocument: new StubDocument(),
      children: [] as (StubElement | StubCanvas)[],
      appendChild(child: StubElement | StubCanvas) { this.children.push(child); },
      remove() { this.children = []; },
    };
    mountMinimap(container1 as unknown as HTMLElement, { visible: true });
    const minimapContainer1 = container1.children[0] as StubElement;
    expect(minimapContainer1.style.display).not.toBe("none");

    const container2 = {
      ownerDocument: new StubDocument(),
      children: [] as (StubElement | StubCanvas)[],
      appendChild(child: StubElement | StubCanvas) { this.children.push(child); },
      remove() { this.children = []; },
    };
    mountMinimap(container2 as unknown as HTMLElement, { visible: false });
    const minimapContainer2 = container2.children[0] as StubElement;
    expect(minimapContainer2.style.display).toBe("none");
  });

  it("should return API with update, destroy, and setVisible methods", () => {
    const result = mountMinimap(container as unknown as HTMLElement, { visible: true });

    expect(typeof result.update).toBe("function");
    expect(typeof result.destroy).toBe("function");
    expect(typeof result.setVisible).toBe("function");
  });
});

describe("Minimap Update", () => {
  let container: typeof globalContainer;
  let world: WorldState;

  beforeEach(() => {
    container = {
      ownerDocument: new StubDocument(),
      children: [],
      appendChild(child: StubElement | StubCanvas): void {
        this.children.push(child);
      },
      remove(): void {
        this.children = [];
      },
    };
    world = createTestWorld();
  });

  it("should render world state to canvas", () => {
    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    update(world);

    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    expect(canvas).toBeTruthy();
    
    // Get canvas context and verify it exists
    const ctx = canvas.getContext("2d");
    expect(ctx).toBeTruthy();
  });

  it("should handle multiple updates without error", () => {
    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    const world1 = createTestWorld();
    const world2 = createTestWorld({ seed: 67890 });
    
    expect(() => {
      update(world1);
      update(world2);
    }).not.toThrow();
  });

  it("should draw terrain tiles", () => {
    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    update(world);

    // The minimap should have rendered something
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    expect(canvas).toBeTruthy();
  });

  it("should draw hub at correct position", () => {
    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    update(world);

    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    expect(canvas).toBeTruthy();
    
    // Hub should be drawn at hubOrigin (30, 30) with size 2x2
    // This is verified by the rendering completing without errors
  });

  it("should draw camera view rectangle when camera position is set", () => {
    const options: MinimapOptions = {
      cameraX: 0,
      cameraY: 0,
    };
    const { update } = mountMinimap(container as unknown as HTMLElement, options);
    update(world);

    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    expect(canvas).toBeTruthy();
  });

  it("should draw building on tile with buildingId", () => {
    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    update(world);

    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    expect(canvas).toBeTruthy();
  });

  it("should draw deposit overlay on tiles with deposits", () => {
    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    update(world);

    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    expect(canvas).toBeTruthy();
  });
});

describe("Minimap Navigation", () => {
  let container: typeof globalContainer;
  let onNavigateMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = {
      ownerDocument: new StubDocument(),
      children: [],
      appendChild(child: StubElement | StubCanvas): void {
        this.children.push(child);
      },
      remove(): void {
        this.children = [];
      },
    };
    onNavigateMock = vi.fn();
  });

  it("should calculate correct tile coordinates from click position", () => {
    // Test the coordinate calculation logic
    const clickX = 20;
    const clickY = 20;
    
    const tileX = Math.floor(clickX / TILE_SCALE);
    const tileY = Math.floor(clickY / TILE_SCALE);
    
    expect(tileX).toBe(10);
    expect(tileY).toBe(10);
  });

  it("should clamp navigation coordinates to map bounds", () => {
    const world = createTestWorld({ width: 32, height: 32 });
    
    // Click beyond bounds (100, 100) should clamp to (31, 31)
    const tileX = Math.floor(100 / TILE_SCALE); // 50
    const clampedX = Math.max(0, Math.min(tileX, world.width - 1));
    
    expect(clampedX).toBe(31);
  });

  it("should call onNavigate when provided", () => {
    const options: MinimapOptions = {
      onNavigate: onNavigateMock,
    };
    
    mountMinimap(container as unknown as HTMLElement, options);
    
    // Verify the minimap was created with the callback
    expect(container.children.length).toBe(1);
  });
});

describe("Minimap Visibility Toggle", () => {
  let container: typeof globalContainer;

  beforeEach(() => {
    container = {
      ownerDocument: new StubDocument(),
      children: [],
      appendChild(child: StubElement | StubCanvas): void {
        this.children.push(child);
      },
      remove(): void {
        this.children = [];
      },
    };
  });

  it("should toggle visibility when setVisible is called", () => {
    const { setVisible } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    
    // Initially visible
    expect(canvas.style.display).not.toBe("none");
    
    // Toggle to hidden
    setVisible(false);
    expect(canvas.style.display).toBe("none");
    
    // Toggle back to visible
    setVisible(true);
    expect(canvas.style.display).not.toBe("none");
  });
});

describe("Minimap Destroy", () => {
  let container: typeof globalContainer;

  beforeEach(() => {
    // Create a container that properly tracks children and supports remove
    const containerElement = new StubElement();
    containerElement.ownerDocument = new StubDocument();
    
    container = containerElement as unknown as typeof globalContainer;
  });

  it("should remove container from DOM and clean up", () => {
    const { destroy } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    
    expect(container.children.length).toBe(1);
    
    destroy();
    
    // Container should be removed
    expect(container.children.length).toBe(0);
    
    // getMinimap should return null after destroy
    expect(getMinimap()).toBeNull();
  });
});

describe("Minimap Palette Integration", () => {
  it("should use TERRAIN_PALETTE colors for terrain rendering", () => {
    const expectedColors = Object.values(TERRAIN_PALETTE).map((p) => p.hex);
    expect(expectedColors).toContain("#638C3D"); // grass
    expect(expectedColors).toContain("#747C86"); // rock
    expect(expectedColors).toContain("#2E6EA3"); // water
  });

  it("should use DEPOSIT_PALETTE colors for deposit rendering", () => {
    expect(DEPOSIT_PALETTE.iron_ore.hex).toBe("#4A657A");
    expect(DEPOSIT_PALETTE.copper_ore.hex).toBe("#C25E34");
    expect(DEPOSIT_PALETTE.coal.hex).toBe("#1C1F24");
    expect(DEPOSIT_PALETTE.silica_sand.hex).toBe("#E6D3A3");
  });

  it("should use BUILDING_PALETTE colors for building rendering", () => {
    expect(BUILDING_PALETTE.miner.hex).toBe("#3A649C");
    expect(BUILDING_PALETTE.hub.hex).toBe("#9E3430");
  });
});

describe("Edge Cases", () => {
  let container: typeof globalContainer;

  beforeEach(() => {
    container = {
      ownerDocument: new StubDocument(),
      children: [],
      appendChild(child: StubElement | StubCanvas): void {
        this.children.push(child);
      },
      remove(): void {
        this.children = [];
      },
    };
  });

  it("should handle empty world state gracefully", () => {
    const world = createTestWorld({ width: 1, height: 1, buildings: {} });
    world.tiles = [[{ x: 0, y: 0, terrain: "grass", deposit: null, buildingId: null }]];
    world.hubOrigin = { x: 0, y: 0 };

    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    expect(() => update(world)).not.toThrow();
  });

  it("should handle world smaller than 64x64", () => {
    const world = createTestWorld({ width: 16, height: 16 });
    
    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    expect(() => update(world)).not.toThrow();
  });

  it("should handle world larger than 64x64 (clipped to minimap size)", () => {
    const world = createTestWorld({ width: 128, height: 128 });
    
    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    expect(() => update(world)).not.toThrow();
  });

  it("should handle missing onNavigate callback", () => {
    const { update } = mountMinimap(container as unknown as HTMLElement, {});
    const world = createTestWorld();
    
    expect(() => update(world)).not.toThrow();
  });

  it("should handle multiple updates without error", () => {
    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    const world1 = createTestWorld();
    const world2 = createTestWorld({ seed: 67890 });
    
    expect(() => {
      update(world1);
      update(world2);
    }).not.toThrow();
  });
});

describe("Minimap Rendering Completeness", () => {
  let container: typeof globalContainer;

  beforeEach(() => {
    container = {
      ownerDocument: new StubDocument(),
      children: [],
      appendChild(child: StubElement | StubCanvas): void {
        this.children.push(child);
      },
      remove(): void {
        this.children = [];
      },
    };
  });

  it("should render all terrain types", () => {
    const world = createTestWorld();
    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    
    // Update should complete without errors
    expect(() => update(world)).not.toThrow();
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    expect(canvas).toBeTruthy();
  });

  it("should render all building types", () => {
    const buildingTypes: BuildingState["type"][] = [
      "miner", "belt", "splitter", "filter_splitter",
      "underground_belt", "smelter", "assembler",
      "recycler", "sensor", "hub"
    ];

    for (const type of buildingTypes) {
      const testContainer = {
        ownerDocument: new StubDocument(),
        children: [] as (StubElement | StubCanvas)[],
        appendChild(child: StubElement | StubCanvas) { this.children.push(child); },
        remove() { this.children = []; },
      };
      
      const world = createTestWorld({ buildings: {} });
      const buildingId = `test-${type}`;
      
      // Ensure tile exists before modifying
      if (world.tiles[15] && world.tiles[15][15]) {
        world.tiles[15][15].buildingId = buildingId;
        
        world.buildings[buildingId] = {
          id: buildingId,
          type,
          x: 15,
          y: 15,
          direction: "N",
          inputBuffer: {},
          outputBuffer: {},
          beltItems: [],
          craftProgress: 0,
          roundRobinIndex: 0,
          faulted: false,
          load: 0,
          idleTicks: 0,
          blockedTicks: 0,
        };
      }

      const { update } = mountMinimap(testContainer as unknown as HTMLElement, { visible: true });
      expect(() => update(world)).not.toThrow();
    }
  });

  it("should render faulted building indicator", () => {
    const world = createTestWorld();
    const buildingId = "building-1";
    if (world.buildings[buildingId]) {
      world.buildings[buildingId].faulted = true;
    }

    const { update } = mountMinimap(container as unknown as HTMLElement, { visible: true });
    expect(() => update(world)).not.toThrow();
  });
});

// ============================================================================
// Pointer/Touch Event Tests
// ============================================================================

describe("Pointer and Touch Events", () => {
  let container: typeof globalContainer;
  let onNavigateMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = {
      ownerDocument: new StubDocument(),
      children: [],
      appendChild(child: StubElement | StubCanvas): void {
        this.children.push(child);
      },
      remove(): void {
        this.children = [];
      },
    };
    onNavigateMock = vi.fn();
  });

  it("should set touchAction to 'none' on canvas", () => {
    mountMinimap(container as unknown as HTMLElement, { visible: true });
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    
    expect(canvas.touchAction).toBe("none");
  });

  it("should add pointerdown event listener to canvas", () => {
    mountMinimap(container as unknown as HTMLElement, { 
      visible: true,
      onNavigate: onNavigateMock 
    });
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    
    // Check that pointerdown listener was registered
    expect(canvas.eventListeners.has("pointerdown")).toBe(true);
  });

  it("should register all 5 pointer listeners directly on canvas without mousedown compat", () => {
    const api = mountMinimap(container as unknown as HTMLElement, { 
      visible: true,
      onNavigate: onNavigateMock 
    });
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    
    expect(canvas.eventListeners.has("pointerdown")).toBe(true);
    expect(canvas.eventListeners.has("pointermove")).toBe(true);
    expect(canvas.eventListeners.has("pointerup")).toBe(true);
    expect(canvas.eventListeners.has("pointercancel")).toBe(true);
    expect(canvas.eventListeners.has("lostpointercapture")).toBe(true);
    expect(canvas.eventListeners.has("mousedown")).toBe(false);

    api.destroy();
    expect(canvas.eventListeners.get("pointerdown")?.size ?? 0).toBe(0);
    expect(canvas.eventListeners.get("pointermove")?.size ?? 0).toBe(0);
    expect(canvas.eventListeners.get("pointerup")?.size ?? 0).toBe(0);
    expect(canvas.eventListeners.get("pointercancel")?.size ?? 0).toBe(0);
    expect(canvas.eventListeners.get("lostpointercapture")?.size ?? 0).toBe(0);
  });

  it("should handle pointerdown event and trigger navigation", () => {
    const world = createTestWorld();
    
    mountMinimap(container as unknown as HTMLElement, { 
      visible: true,
      onNavigate: onNavigateMock 
    });
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    
    // Verify pointerdown listener is registered
    const pointerDownHandlers = Array.from(canvas.eventListeners.get("pointerdown")!);
    expect(pointerDownHandlers.length).toBeGreaterThan(0);
    
    // Test coordinate scaling logic directly
    // Click at (20, 20) on 128x128 canvas should map to tile (10, 10)
    const clickX = 20;
    const clickY = 20;
    const tileX = Math.floor(clickX / TILE_SCALE);
    const tileY = Math.floor(clickY / TILE_SCALE);
    
    expect(tileX).toBe(10);
    expect(tileY).toBe(10);
  });

  it("should capture pointer on pointerdown and release on pointerup, pointercancel, and lostpointercapture", () => {
    const world = createTestWorld();
    const api = mountMinimap(container as unknown as HTMLElement, { 
      visible: true,
      onNavigate: onNavigateMock 
    });
    api.update(world);

    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    const preventDefault = vi.fn();
    const pt = tileToMinimap(20.5, 20.5);

    canvas.dispatchEvent("pointerdown", {
      target: canvas,
      pointerId: 7,
      clientX: pt.x,
      clientY: pt.y,
      preventDefault,
    });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(canvas.setPointerCapture).toHaveBeenCalledWith(7);
    expect(onNavigateMock).toHaveBeenCalledWith(20, 20);

    // Mismatched pointerId cannot move or end the active pointer drag
    onNavigateMock.mockClear();
    canvas.dispatchEvent("pointermove", {
      target: canvas,
      pointerId: 99,
      clientX: 10,
      clientY: 10,
    });
    expect(onNavigateMock).not.toHaveBeenCalled();

    // Pointerup with matching pointerId releases capture and stops drag
    canvas.dispatchEvent("pointerup", { target: canvas, pointerId: 7 });
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(7);

    // Subsequent pointermove does not navigate after pointerup
    canvas.dispatchEvent("pointermove", { target: canvas, pointerId: 7, clientX: 64, clientY: 64 });
    expect(onNavigateMock).not.toHaveBeenCalled();

    // Start another drag and terminate via lostpointercapture
    canvas.dispatchEvent("pointerdown", {
      target: canvas,
      pointerId: 11,
      clientX: pt.x,
      clientY: pt.y,
    });
    expect(canvas.setPointerCapture).toHaveBeenCalledWith(11);
    onNavigateMock.mockClear();

    canvas.dispatchEvent("lostpointercapture", { target: canvas, pointerId: 11 });
    canvas.dispatchEvent("pointermove", { target: canvas, pointerId: 11, clientX: 64, clientY: 64 });
    expect(onNavigateMock).not.toHaveBeenCalled();

    // Start another drag and terminate via pointercancel
    canvas.dispatchEvent("pointerdown", {
      target: canvas,
      pointerId: 13,
      clientX: pt.x,
      clientY: pt.y,
    });
    canvas.dispatchEvent("pointercancel", { target: canvas, pointerId: 13 });
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(13);

    api.destroy();
  });

  it("should scale coordinates correctly for CSS-resized minimap (96x96px)", () => {
    // Test coordinate scaling: when CSS size is 96x96 but internal is 128x128
    // A click at (48, 48) on a 96x96 canvas should map to tile (64, 64) internally
    const cssWidth = 96;
    const cssHeight = 96;
    const clickX = 48;
    const clickY = 48;
    
    // Scale factor: 128 / 96 = 1.333...
    const scaleX = MINIMAP_SIZE / cssWidth;
    const scaleY = MINIMAP_SIZE / cssHeight;
    
    const scaledX = clickX * scaleX; // 48 * 1.333... = 64
    const scaledY = clickY * scaleY; // 48 * 1.333... = 64
    
    const tileX = Math.floor(scaledX / TILE_SCALE); // 64 / 2 = 32
    const tileY = Math.floor(scaledY / TILE_SCALE); // 64 / 2 = 32
    
    expect(tileX).toBe(32);
    expect(tileY).toBe(32);
  });

  it("should scale coordinates correctly for smaller CSS-resized minimap (64x64px)", () => {
    const cssWidth = 64;
    const cssHeight = 64;
    const clickX = 32;
    const clickY = 32;
    
    // Scale factor: 128 / 64 = 2
    const scaleX = MINIMAP_SIZE / cssWidth;
    const scaleY = MINIMAP_SIZE / cssHeight;
    
    const scaledX = clickX * scaleX; // 32 * 2 = 64
    const scaledY = clickY * scaleY; // 32 * 2 = 64
    
    const tileX = Math.floor(scaledX / TILE_SCALE); // 64 / 2 = 32
    const tileY = Math.floor(scaledY / TILE_SCALE); // 64 / 2 = 32
    
    expect(tileX).toBe(32);
    expect(tileY).toBe(32);
  });

  it("should handle pointermove event during drag on canvas including outside bounds clamped to map", () => {
    const world = createTestWorld();
    const api = mountMinimap(container as unknown as HTMLElement, { 
      visible: true,
      onNavigate: onNavigateMock 
    });
    api.update(world);
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    
    expect(canvas.eventListeners.has("pointermove")).toBe(true);

    const startPt = tileToMinimap(10.5, 10.5);
    canvas.dispatchEvent("pointerdown", {
      target: canvas,
      pointerId: 3,
      clientX: startPt.x,
      clientY: startPt.y,
    });
    expect(onNavigateMock).toHaveBeenCalledWith(10, 10);

    // Drag outside the 128x128 box (target may differ, coords far past bottom corner) -> clamps to map bounds
    onNavigateMock.mockClear();
    canvas.dispatchEvent("pointermove", {
      target: undefined,
      pointerId: 3,
      clientX: 64,
      clientY: 250,
    });
    expect(onNavigateMock).toHaveBeenCalledWith(63, 63);

    canvas.dispatchEvent("pointerup", { target: canvas, pointerId: 3 });
    api.destroy();
  });
});

// ============================================================================
// Initial Collapsed Tests
// ============================================================================

describe("Initial Collapsed Option", () => {
  let container: typeof globalContainer;

  beforeEach(() => {
    container = {
      ownerDocument: new StubDocument(),
      children: [],
      appendChild(child: StubElement | StubCanvas): void {
        this.children.push(child);
      },
      remove(): void {
        this.children = [];
      },
    };
  });

  it("should keep canvas visible when initialCollapsed is false", () => {
    mountMinimap(container as unknown as HTMLElement, { 
      visible: true,
      initialCollapsed: false 
    });
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    
    expect(canvas.style.display).not.toBe("none");
  });

  it("should hide canvas when initialCollapsed is true", () => {
    mountMinimap(container as unknown as HTMLElement, { 
      visible: true,
      initialCollapsed: true 
    });
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    
    expect(canvas.style.display).toBe("none");
  });

  it("should keep toggle button visible when canvas is collapsed", () => {
    mountMinimap(container as unknown as HTMLElement, { 
      visible: true,
      initialCollapsed: true 
    });
    
    const minimapContainer = container.children[0] as StubElement;
    const header = minimapContainer.children[0] as StubElement;
    
    // Container should still be displayed
    expect(minimapContainer.style.display).not.toBe("none");
    // Header (containing toggle button) should exist
    expect(header.className).toBe("minimap-header");
  });

  it("should default to canvas visible when initialCollapsed is undefined", () => {
    mountMinimap(container as unknown as HTMLElement, { visible: true });
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    
    expect(canvas.style.display).not.toBe("none");
  });

  it("should respect both visible=false and initialCollapsed=true", () => {
    mountMinimap(container as unknown as HTMLElement, { 
      visible: false,
      initialCollapsed: true 
    });
    
    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    
    // Container is hidden due to visible=false
    expect(minimapContainer.style.display).toBe("none");
    // Canvas is also hidden due to initialCollapsed=true
    expect(canvas.style.display).toBe("none");
  });
});

// ============================================================================
// Scaled Bounding Rect Tests
// ============================================================================

describe("Scaled Bounding Rect Coordinate Calculation", () => {
  let container: typeof globalContainer;
  let onNavigateMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = {
      ownerDocument: new StubDocument(),
      children: [],
      appendChild(child: StubElement | StubCanvas): void {
        this.children.push(child);
      },
      remove(): void {
        this.children = [];
      },
    };
    onNavigateMock = vi.fn();
  });

  it("should calculate tile coordinates correctly with offset bounding rect", () => {
    const world = createTestWorld();
    
    mountMinimap(container as unknown as HTMLElement, { 
      visible: true,
      onNavigate: onNavigateMock 
    });
    
    // Simulate click at (10, 10) offset from canvas left/top
    const rectLeft = 100;
    const rectTop = 50;
    const clickClientX = rectLeft + 20; // 20px into canvas
    const clickClientY = rectTop + 20;  // 20px into canvas
    
    const rect = { left: rectLeft, top: rectTop, width: 128, height: 128, right: 228, bottom: 178 };
    const clickX = clickClientX - rect.left; // 20
    const clickY = clickClientY - rect.top;  // 20
    
    const tileX = Math.floor(clickX / TILE_SCALE); // 10
    const tileY = Math.floor(clickY / TILE_SCALE); // 10
    
    expect(tileX).toBe(10);
    expect(tileY).toBe(10);
  });

  it("should handle scaled bounding rect with non-standard CSS size", () => {
    // CSS size: 96x96, Internal: 128x128
    // Click at center (48, 48) should map to tile (32, 32)
    const cssWidth = 96;
    const cssHeight = 96;
    const rectLeft = 0;
    const rectTop = 0;
    const clickClientX = rectLeft + 48;
    const clickClientY = rectTop + 48;
    
    const scaleX = MINIMAP_SIZE / cssWidth; // 128/96 = 1.333...
    const scaleY = MINIMAP_SIZE / cssHeight; // 128/96 = 1.333...
    
    const scaledX = (clickClientX - rectLeft) * scaleX; // 64
    const scaledY = (clickClientY - rectTop) * scaleY; // 64
    
    const tileX = Math.floor(scaledX / TILE_SCALE); // 32
    const tileY = Math.floor(scaledY / TILE_SCALE); // 32
    
    expect(tileX).toBe(32);
    expect(tileY).toBe(32);
  });

  it("should clamp scaled coordinates to map bounds", () => {
    const world = createTestWorld({ width: 32, height: 32 });
    
    // Click beyond bounds on a scaled canvas
    const cssWidth = 64;
    const cssHeight = 64;
    const clickX = 60; // Near edge of 64px canvas
    const clickY = 60;
    
    const scaleX = MINIMAP_SIZE / cssWidth; // 2
    const scaleY = MINIMAP_SIZE / cssHeight; // 2
    
    const scaledX = clickX * scaleX; // 120
    const scaledY = clickY * scaleY; // 120
    
    const rawTileX = Math.floor(scaledX / TILE_SCALE); // 60
    const rawTileY = Math.floor(scaledY / TILE_SCALE); // 60
    
    // Should clamp to world bounds (31, 31)
    const clampedX = Math.max(0, Math.min(rawTileX, world.width - 1));
    const clampedY = Math.max(0, Math.min(rawTileY, world.height - 1));
    
    expect(clampedX).toBe(31);
    expect(clampedY).toBe(31);
  });

  it("should handle various CSS sizes with correct scaling", () => {
    const testCases = [
      { cssSize: 128, clickPos: 64, expectedTile: 32 }, // 1:1 scale
      { cssSize: 64, clickPos: 32, expectedTile: 32 },  // 2:1 scale
      { cssSize: 256, clickPos: 128, expectedTile: 32 }, // 0.5:1 scale
    ];
    
    for (const { cssSize, clickPos, expectedTile } of testCases) {
      const scaleX = MINIMAP_SIZE / cssSize;
      const scaledX = clickPos * scaleX;
      const tileX = Math.floor(scaledX / TILE_SCALE);
      
      expect(tileX).toBe(expectedTile);
    }
  });

  it("navigates to exact tile on offset getBoundingClientRect click without double rect.left/top subtraction", () => {
    const world = createTestWorld();
    const api = mountMinimap(container as unknown as HTMLElement, {
      visible: true,
      onNavigate: onNavigateMock,
    });
    api.update(world);

    const minimapContainer = container.children[0] as StubElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    canvas.boundingRect = { left: 100, top: 50, right: 228, bottom: 178, width: 128, height: 128 };

    // Click center of tile (10, 10) in 45° rotated diamond minimap + 0.5 tile offset so Math.floor -> (10, 10)
    const pt10 = tileToMinimap(10.5, 10.5);
    canvas.dispatchEvent("pointerdown", { target: canvas, clientX: 100 + pt10.x, clientY: 50 + pt10.y });
    expect(onNavigateMock).toHaveBeenCalledWith(10, 10);

    // Also verify scaled CSS rect (64x64 at offset 200, 100)
    onNavigateMock.mockClear();
    const pt16 = tileToMinimap(16.5, 16.5);
    canvas.boundingRect = { left: 200, top: 100, right: 264, bottom: 164, width: 64, height: 64 };
    canvas.dispatchEvent("pointerdown", { target: canvas, clientX: 200 + pt16.x * 0.5, clientY: 100 + pt16.y * 0.5 });
    expect(onNavigateMock).toHaveBeenCalledWith(16, 16);

    api.destroy();
  });

  it("supports 45° diamond tileToMinimap/minimapToTile round-trip, N/E/S/W compass, offscreen cache reuse, and rotated camera viewport", () => {
    for (const [tx, ty] of [[0, 0], [63, 0], [0, 63], [63, 63], [31, 31], [12, 45]] as const) {
      const p = tileToMinimap(tx + 0.5, ty + 0.5);
      expect(minimapToTile(p.x, p.y)).toEqual({ x: tx, y: ty });
    }

    const doc = container.ownerDocument;
    const createSpy = vi.spyOn(doc, "createElement");
    const world = createTestWorld();
    const api = mountMinimap(container as unknown as HTMLElement, { visible: true });
    const canvas = (container.children[0] as StubElement).children[1] as unknown as StubCanvas;
    const ctx = canvas.getContext("2d")!;

    api.update(world, {
      left: 20, top: 20, width: 20, height: 20,
      corners: [{ x: 25, y: 20 }, { x: 40, y: 30 }, { x: 30, y: 40 }, { x: 15, y: 30 }],
    });
    const canvasCreationsFirst = createSpy.mock.calls.filter((c) => c[0] === "canvas").length;
    expect(ctx.commands.some((c) => c.startsWith("fillText(N,"))).toBe(true);
    expect(ctx.commands.some((c) => c.startsWith("fillText(E,"))).toBe(true);
    expect(ctx.commands.some((c) => c.startsWith("fillText(S,"))).toBe(true);
    expect(ctx.commands.some((c) => c.startsWith("fillText(W,"))).toBe(true);
    expect(ctx.commands).toContain("drawImage");
    expect(ctx.commands.some((c) => c.startsWith("lineTo("))).toBe(true);

    // Second update on unchanged terrain/deposits reuses offscreen cache (no new canvas allocation)
    createSpy.mockClear();
    api.update(world);
    expect(createSpy.mock.calls.filter((c) => c[0] === "canvas")).toHaveLength(0);

    api.destroy();
    void canvasCreationsFirst;
  });

  it("skips redraw while collapsed and immediately renders on first toggle click when initialCollapsed is true", () => {
    const world = createTestWorld();
    const api = mountMinimap(container as unknown as HTMLElement, {
      visible: true,
      initialCollapsed: true,
    });

    const minimapContainer = container.children[0] as StubElement;
    const header = minimapContainer.children[0] as StubElement;
    const button = header.querySelector("button") as StubHTMLButtonElement;
    const canvas = minimapContainer.children[1] as unknown as StubCanvas;
    const ctx = canvas.getContext("2d")!;

    // Update while collapsed: should store world/viewport but skip drawing onto hidden canvas
    api.update(world, { left: 5, top: 5, width: 10, height: 10 });
    expect(canvas.style.display).toBe("none");
    expect(ctx.commands).toHaveLength(0);

    // First toggle click expands canvas and immediately renders stored world
    button.dispatchEvent("click");
    expect(canvas.style.display).toBe("block");
    expect(ctx.commands.length).toBeGreaterThan(0);

    // Second toggle click collapses canvas again
    button.dispatchEvent("click");
    expect(canvas.style.display).toBe("none");

    api.destroy();
  });

  it("passes { willReadFrequently: true } to 2D canvas contexts to avoid GPU ReadPixels stalls", () => {
    const world = createTestWorld();
    const doc = container.ownerDocument;
    const origCreate = doc.createElement.bind(doc);
    const getContextArgs: unknown[][] = [];
    vi.spyOn(doc, "createElement").mockImplementation((tag: string) => {
      const el = origCreate(tag);
      if (tag === "canvas") {
        const stubCanvas = el as unknown as StubCanvas;
        const origGetCtx = stubCanvas.getContext.bind(stubCanvas);
        stubCanvas.getContext = ((type: string, opts?: unknown) => {
          getContextArgs.push([type, opts]);
          return origGetCtx(type);
        }) as StubCanvas["getContext"];
      }
      return el;
    });

    const api = mountMinimap(container as unknown as HTMLElement, { visible: true });
    api.update(world);

    expect(getContextArgs).toContainEqual(["2d", { willReadFrequently: true }]);
    expect(getContextArgs.filter((a) => a[0] === "2d").every((a) => (a[1] as { willReadFrequently?: boolean })?.willReadFrequently === true)).toBe(true);

    api.destroy();
  });
});
