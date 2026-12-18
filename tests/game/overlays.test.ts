// Tests for overlays.ts - PlacementGhost, BeltDragPreview, and ModeOverlay
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock Phaser before importing
const mockGraphics = {
  clear: vi.fn(),
  setDepth: vi.fn(),
  lineStyle: vi.fn(),
  strokeRect: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  closePath: vi.fn(),
  fillStyle: vi.fn(),
  fillRect: vi.fn(),
  fillPath: vi.fn(),
  setVisible: vi.fn(),
  destroy: vi.fn(),
  beginPath: vi.fn(),
  strokePath: vi.fn(),
};

const mockSprite = {
  setAlpha: vi.fn(),
  setDepth: vi.fn(),
  setOrigin: vi.fn(),
  setPosition: vi.fn(),
  setVisible: vi.fn(),
  setTexture: vi.fn(),
  destroy: vi.fn(),
};

const mockCamera = {
  scrollX: 0,
  scrollY: 0,
  width: 800,
  height: 600,
  zoom: 1,
  worldView: {
    x: 1600,
    y: 0,
    right: 2500,
    bottom: 900,
    width: 900,
    height: 900,
  },
};

vi.mock("phaser", () => {
  class MockScene {
    cameras = { main: mockCamera };
    add = {
      sprite: vi.fn(() => mockSprite),
      graphics: vi.fn(() => mockGraphics),
    };
  }
  return {
    Scene: MockScene,
    GameObjects: {
      Sprite: class MockSprite {},
      Graphics: class MockGraphics {},
    },
  };
});

import type { Direction, BuildingType } from "../../src/sim/types";
import { createWorld } from "../../src/sim/world";
import { placeBuilding } from "../../src/sim/actions";
import {
  PlacementGhost,
  BeltDragPreview,
  ModeOverlay,
  getBuildingPortSpec,
  analyzeUndergroundGhostLink,
  type BeltPathTile,
} from "../../src/game/overlays";
import { getTileDiamondPoints, tileToScreen, GHOST_DEPTH, OVERLAY_DEPTH, WEBMCP_HIGHLIGHT_DEPTH } from "../../src/game/iso";

// Import the mocked Scene class
import { Scene } from "phaser";

describe("PlacementGhost", () => {
  let scene: any;
  let ghost: PlacementGhost;

  beforeEach(() => {
    // Reset mocks
    vi.clearAllMocks();
    scene = new Scene();
    ghost = new PlacementGhost(scene);
  });

  afterEach(() => {
    ghost.destroy();
  });

  it("should create a placement ghost sprite with _ok texture suffix and isometric origin (0.5, 0.75)", () => {
    ghost.show(5, 5, "belt" as BuildingType, "E" as Direction, true);
    
    expect(scene.add.sprite).toHaveBeenCalledWith(0, 0, expect.stringMatching(/_ok$/));
    expect(mockSprite.setOrigin).toHaveBeenCalledWith(0.5, 0.75);
    expect(mockSprite.setDepth).toHaveBeenCalledWith(GHOST_DEPTH);
    expect(scene.add.graphics).toHaveBeenCalled();

    vi.clearAllMocks();
    ghost.show(6, 6, "smelter" as BuildingType, "N" as Direction, false);
    expect(mockSprite.setTexture).toHaveBeenCalledWith(expect.stringMatching(/_ok$/));
  });

  it("should show green isometric diamond highlight frame when valid is true", () => {
    ghost.show(5, 5, "belt" as BuildingType, "E" as Direction, true);
    
    const pts = getTileDiamondPoints(5, 5);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0x00FF00, 0.85);
    expect(mockGraphics.moveTo).toHaveBeenCalledWith(pts[0].x, pts[0].y);
    expect(mockGraphics.lineTo).toHaveBeenCalledWith(pts[1].x, pts[1].y);
    expect(mockGraphics.strokePath).toHaveBeenCalled();
  });

  it("should show red highlight frame when valid is false", () => {
    ghost.show(5, 5, "belt" as BuildingType, "E" as Direction, false);
    
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0xFF0000, 0.85);
  });

  it("should have default valid=true parameter for backward compatibility", () => {
    // Call without valid parameter to test default
    ghost.show(5, 5, "belt" as BuildingType, "E" as Direction);
    
    // Should use green (valid) by default
    const greenCalls = mockGraphics.lineStyle.mock.calls.filter(
      (c: any[]) => c[1] === 0x00FF00
    );
    expect(greenCalls.length).toBeGreaterThan(0);
  });

  it("should draw direction arrow for each direction", () => {
    const directions: Direction[] = ["N", "E", "S", "W"];
    
    for (const dir of directions) {
      vi.clearAllMocks();
      ghost.show(5, 5, "belt" as BuildingType, dir, true);
      expect(mockGraphics.moveTo).toHaveBeenCalled();
      expect(mockGraphics.lineTo).toHaveBeenCalled();
    }
  });

  it("should hide the ghost sprite and graphics", () => {
    ghost.show(5, 5, "belt" as BuildingType, "E" as Direction, true);
    ghost.hide();
    
    expect(mockGraphics.clear).toHaveBeenCalled();
    expect(mockGraphics.setVisible).toHaveBeenCalledWith(false);
  });

  it("should update ghost position and validity", () => {
    ghost.update(5, 5, "belt" as BuildingType, "E" as Direction, true);
    expect(scene.add.sprite).toHaveBeenCalled();
    
    // Second update should call setTexture (sprite already exists)
    vi.clearAllMocks();
    ghost.update(6, 6, "smelter" as BuildingType, "N" as Direction, false);
    expect(mockSprite.setTexture).toHaveBeenCalled();
    expect(mockSprite.setPosition).toHaveBeenCalled();
  });

  it("should destroy sprite and graphics", () => {
    ghost.show(5, 5, "belt" as BuildingType, "E" as Direction, true);
    ghost.destroy();
    
    expect(mockSprite.destroy).toHaveBeenCalled();
    expect(mockGraphics.destroy).toHaveBeenCalled();
  });

  it("should show amber highlight frame when status is 'replace'", () => {
    ghost.show(5, 5, "smelter" as BuildingType, "E" as Direction, "replace");

    expect(mockGraphics.fillStyle).toHaveBeenCalledWith(0xe8a838, 0.14);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0xe8a838, 0.85);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(3, 0xe8a838, 0.85);
  });

  it("should draw 3x3 Chebyshev perimeter outline when building is 'sensor'", () => {
    ghost.show(10, 10, "sensor" as BuildingType, "E" as Direction, "valid");

    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(1.5, 0x34b89a, 0.65);
  });

  it("should draw dashed partner connection line for underground_belt within UNDERGROUND_RANGE", () => {
    const world = createWorld(42);
    world.unlockedTechs.push("underground_belt");
    world.stockpile = { iron_plate: 100, iron_gear: 100 };
    for (let x = 10; x <= 16; x++) {
      world.tiles[10]![x]!.terrain = "grass";
      world.tiles[10]![x]!.deposit = null;
    }
    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "underground_belt",
      direction: "E",
      undergroundMode: "in",
    });
    expect(res.success).toBe(true);

    vi.clearAllMocks();
    ghost.show(13, 10, "underground_belt" as BuildingType, "E" as Direction, "valid", {
      world,
      undergroundMode: null,
    });
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0x34b89a, 0.85);

    // Out of range (>4 tiles) should not draw partner link
    vi.clearAllMocks();
    ghost.show(16, 10, "underground_belt" as BuildingType, "E" as Direction, "valid", {
      world,
      undergroundMode: "out",
    });
    const linkCalls = mockGraphics.lineStyle.mock.calls.filter(
      (c: any[]) => c[0] === 2 && c[1] === 0x34b89a
    );
    expect(linkCalls.length).toBe(0);
  });
});

describe("BeltDragPreview", () => {
  let scene: any;
  let preview: BeltDragPreview;

  beforeEach(() => {
    vi.clearAllMocks();
    scene = new Scene();
    preview = new BeltDragPreview(scene);
  });

  afterEach(() => {
    preview.destroy();
  });

  it("should create belt drag preview graphics", () => {
    const path: BeltPathTile[] = [
      { x: 5, y: 5, valid: true },
      { x: 6, y: 5, valid: true },
      { x: 7, y: 5, valid: false },
    ];
    
    preview.show(5, 5, 7, 5, path);
    
    expect(scene.add.graphics).toHaveBeenCalled();
  });

  it("should draw green semi-transparent isometric diamond ghosts for valid tiles", () => {
    const path: BeltPathTile[] = [
      { x: 5, y: 5, valid: true },
    ];
    
    preview.show(5, 5, 5, 5, path);
    
    expect(mockGraphics.fillStyle).toHaveBeenCalledWith(0x00FF00, 0.24);
    expect(mockGraphics.fillPath).toHaveBeenCalled();
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0x00FF00, 0.65);
  });

  it("should draw red semi-transparent isometric diamond ghosts for invalid tiles", () => {
    const path: BeltPathTile[] = [
      { x: 5, y: 5, valid: false },
    ];
    
    preview.show(5, 5, 5, 5, path);
    
    expect(mockGraphics.fillStyle).toHaveBeenCalledWith(0xFF0000, 0.24);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0xFF0000, 0.65);
  });

  it("should handle L-shaped paths with multiple diamond tiles and showDemolishRect", () => {
    const path: BeltPathTile[] = [
      { x: 5, y: 5, valid: true },
      { x: 6, y: 5, valid: true },
      { x: 7, y: 5, valid: true },
      { x: 7, y: 6, valid: true },
      { x: 7, y: 7, valid: false },
    ];
    
    preview.show(5, 5, 7, 7, path);
    
    expect(mockGraphics.fillStyle).toHaveBeenCalledTimes(5);
    expect(mockGraphics.fillPath).toHaveBeenCalledTimes(5);
    expect(mockGraphics.strokePath).toHaveBeenCalledTimes(5);

    vi.clearAllMocks();
    preview.showDemolishRect({ x: 4, y: 4, width: 3, height: 2 });
    expect(mockGraphics.fillStyle).toHaveBeenCalledWith(0xFF0000, 0.22);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0xFF0000, 0.9);
    expect(mockGraphics.fillPath).toHaveBeenCalledTimes(6);
  });

  it("should hide the preview", () => {
    const path: BeltPathTile[] = [{ x: 5, y: 5, valid: true }];
    preview.show(5, 5, 5, 5, path);
    preview.hide();
    
    expect(mockGraphics.clear).toHaveBeenCalled();
    expect(mockGraphics.setVisible).toHaveBeenCalledWith(false);
  });

  it("should destroy graphics", () => {
    const path: BeltPathTile[] = [{ x: 5, y: 5, valid: true }];
    preview.show(5, 5, 5, 5, path);
    preview.destroy();
    expect(mockGraphics.destroy).toHaveBeenCalled();
  });
});

describe("ModeOverlay", () => {
  let scene: any;
  let overlay: ModeOverlay;

  beforeEach(() => {
    vi.clearAllMocks();
    scene = new Scene();
    overlay = new ModeOverlay(scene);
  });

  afterEach(() => {
    overlay.destroy();
  });

  it("should create mode overlay graphics", () => {
    overlay.setMode("place");
    
    expect(scene.add.graphics).toHaveBeenCalled();
  });

  it("should draw grid in place mode", () => {
    overlay.setMode("place");
    
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(1, 0xFFFFFF, 0.15);
    expect(mockGraphics.moveTo).toHaveBeenCalled();
    expect(mockGraphics.lineTo).toHaveBeenCalled();
  });

  it("should draw grid in demolish mode", () => {
    overlay.setMode("demolish");
    
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(1, 0xFFFFFF, 0.15);
  });

  it("should not draw grid in inspect mode", () => {
    vi.clearAllMocks();
    overlay.setMode("inspect");
    
    // Grid should not be drawn, only selection frame
    const whiteLineStyleCalls = mockGraphics.lineStyle.mock.calls.filter(
      (c: any[]) => c[1] === 0xFFFFFF
    );
    expect(whiteLineStyleCalls.length).toBe(0);
  });

  it("should draw red dashed frame for demolish hover", () => {
    overlay.setMode("demolish");
    overlay.setHoveredTile(5, 5);
    
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0xFF0000, 0.85);
    expect(mockGraphics.moveTo).toHaveBeenCalled();
    expect(mockGraphics.lineTo).toHaveBeenCalled();
  });

  it("should draw cyan solid isometric diamond frame for inspect selection", () => {
    vi.clearAllMocks();
    overlay.setMode("inspect");
    overlay.setSelectedTile(10, 10);
    
    const pts = getTileDiamondPoints(10, 10);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(3, 0x00FFFF, 0.9);
    expect(mockGraphics.moveTo).toHaveBeenCalledWith(pts[0].x, pts[0].y);
    expect(mockGraphics.strokePath).toHaveBeenCalled();
  });

  it("should update hovered tile in demolish mode", () => {
    overlay.setMode("demolish");
    overlay.setHoveredTile(5, 5);
    // Dashed frame uses moveTo/lineTo, not strokeRect
    expect(mockGraphics.moveTo).toHaveBeenCalled();
    expect(mockGraphics.lineTo).toHaveBeenCalled();
    
    vi.clearAllMocks();
    overlay.setHoveredTile(6, 6);
    expect(mockGraphics.moveTo).toHaveBeenCalled();
    
    vi.clearAllMocks();
    overlay.setHoveredTile(null, null); // Clear - should clear graphics
    expect(mockGraphics.clear).toHaveBeenCalled();
  });

  it("should update selected tile in inspect mode", () => {
    vi.clearAllMocks();
    overlay.setMode("inspect");
    overlay.setSelectedTile(5, 5);
    overlay.setSelectedTile(10, 10);
    overlay.setSelectedTile(null, null); // Clear
    
    expect(mockGraphics.strokePath).toHaveBeenCalledTimes(2); // Two positions
  });

  it("should hide all overlays", () => {
    overlay.setMode("place");
    overlay.setHoveredTile(5, 5);
    overlay.hide();
    
    expect(mockGraphics.clear).toHaveBeenCalled();
    expect(mockGraphics.setVisible).toHaveBeenCalledWith(false);
  });

  it("should destroy graphics", () => {
    overlay.setMode("place");
    overlay.destroy();
    
    expect(mockGraphics.destroy).toHaveBeenCalled();
  });

  it("should clear previous hover when switching modes", () => {
    overlay.setMode("demolish");
    overlay.setHoveredTile(5, 5);
    
    vi.clearAllMocks();
    overlay.setMode("inspect");
    // In inspect mode, no hover frame should be drawn
    const redCalls = mockGraphics.lineStyle.mock.calls.filter(
      (c: any[]) => c[1] === 0xFF0000
    );
    expect(redCalls.length).toBe(0);
  });

  it("should skip redundant redraws when mode, hover, selection, and camera viewport are unchanged", () => {
    overlay.setMode("place");
    overlay.setHoveredTile(5, 5);
    vi.clearAllMocks();

    // Repeated calls with unchanged state and unchanged viewport should not clear/redraw
    overlay.setMode("place");
    overlay.setHoveredTile(5, 5);
    overlay.setSelectedTile(null, null);
    expect(mockGraphics.clear).not.toHaveBeenCalled();

    // Changing camera worldView/viewport in grid mode triggers a redraw even if hovered tile is unchanged
    mockCamera.worldView.x = 1800;
    mockCamera.worldView.right = 2700;
    overlay.setHoveredTile(5, 5);
    expect(mockGraphics.clear).toHaveBeenCalledTimes(1);
    mockCamera.worldView.x = 1600;
    mockCamera.worldView.right = 2500;
  });

  it("renders WebMCP highlight overlay at WEBMCP_HIGHLIGHT_DEPTH (2800)", () => {
    overlay.highlightTile(12, 14, 1500);
    expect(mockGraphics.setDepth).toHaveBeenCalledWith(WEBMCP_HIGHLIGHT_DEPTH);
    expect(mockGraphics.strokePath).toHaveBeenCalled();
    expect(OVERLAY_DEPTH).toBe(2000);
  });

  it("queues up to 8 concurrent pulsing WebMCP highlights with 400ms fade-out and pruning", () => {
    for (let i = 0; i < 10; i++) {
      overlay.highlightTile(i, i, 1000, 1000);
    }
    expect(overlay.getActiveHighlightCount()).toBe(8);

    // Within final 400ms fade window, still active with reduced alpha
    vi.clearAllMocks();
    overlay.updateHighlight(1800);
    expect(overlay.getActiveHighlightCount()).toBe(8);
    expect(mockGraphics.fillStyle).toHaveBeenCalledWith(0x38bdf8, expect.any(Number));
    const fillCalls = mockGraphics.fillStyle.mock.calls.filter((c: any[]) => c[0] === 0x38bdf8);
    expect(fillCalls[0]?.[1]).toBeCloseTo(0.18 * 0.5, 4);

    // Once expired, clears highlights and hides graphics
    overlay.updateHighlight(2000);
    expect(overlay.getActiveHighlightCount()).toBe(0);
    expect(mockGraphics.setVisible).toHaveBeenCalledWith(false);
  });
});

describe("QA 2.7.2, 2.7.3, 2.7.4 Overlays Port Indicators, Underground Reach & Belt Arrows", () => {
  it("getBuildingPortSpec aligns strictly with canAcceptFromDirection rules", () => {
    expect(getBuildingPortSpec("miner", "E")).toEqual({ inputs: [], outputs: ["E"] });
    expect(getBuildingPortSpec("sensor", "E")).toEqual({ inputs: [], outputs: [] });
    expect(getBuildingPortSpec("hub", "S")).toEqual({
      inputs: ["N", "E", "S", "W"],
      outputs: [],
    });
    expect(getBuildingPortSpec("coal_generator", "N")).toEqual({
      inputs: ["N", "E", "S", "W"],
      outputs: [],
    });
    expect(getBuildingPortSpec("underground_belt", "E", "in")).toEqual({
      inputs: ["N", "S", "W"],
      outputs: [],
    });
    expect(getBuildingPortSpec("underground_belt", "E", "out")).toEqual({
      inputs: [],
      outputs: ["E"],
    });
    expect(getBuildingPortSpec("smelter", "E")).toEqual({
      inputs: ["N", "S", "W"],
      outputs: ["E"],
    });
    expect(getBuildingPortSpec("assembler", "S")).toEqual({
      inputs: ["N", "E", "W"],
      outputs: ["S"],
    });
  });

  it("analyzeUndergroundGhostLink detects paired (1..4), out_of_range (5..8), and chain-blocked/unpaired states", () => {
    const world = createWorld(42);
    world.unlockedTechs.push("underground_belt");
    world.stockpile = { iron_plate: 100, iron_gear: 100 };
    for (let x = 10; x <= 20; x++) {
      world.tiles[10]![x]!.terrain = "grass";
      world.tiles[10]![x]!.deposit = null;
    }
    expect(
      placeBuilding(world, {
        x: 10,
        y: 10,
        type: "underground_belt",
        direction: "E",
        undergroundMode: "in",
      }).success
    ).toBe(true);

    // Distance 4 -> paired
    const paired = analyzeUndergroundGhostLink(world, 14, 10, "E", "out");
    expect(paired?.status).toBe("paired");
    expect(paired?.distance).toBe(4);
    expect(paired?.guideEndTile).toEqual({ x: 10, y: 10 });

    // Distance 6 -> out_of_range
    const outOfRange = analyzeUndergroundGhostLink(world, 16, 10, "E", "out");
    expect(outOfRange?.status).toBe("out_of_range");
    expect(outOfRange?.distance).toBe(6);

    // Intervening same-mode "out" at (13, 10) blocks pairing from (16, 10) -> unpaired
    expect(
      placeBuilding(world, {
        x: 13,
        y: 10,
        type: "underground_belt",
        direction: "E",
        undergroundMode: "out",
      }).success
    ).toBe(true);
    const blocked = analyzeUndergroundGhostLink(world, 16, 10, "E", "out");
    expect(blocked?.status).toBe("unpaired");
    expect(blocked?.partner).toBeNull();
  });

  it("PlacementGhost draws existing sensors' 3x3 zones when placing a thermal machine and red dashed line when underground partner is out of range", () => {
    const scene: any = new Scene();
    const ghost = new PlacementGhost(scene);
    const world = createWorld(42);
    world.unlockedTechs.push("sensor", "underground_belt");
    world.stockpile = { iron_plate: 100, iron_gear: 100, copper_wire: 100 };
    for (let x = 8; x <= 18; x++) {
      world.tiles[10]![x]!.terrain = "grass";
      world.tiles[10]![x]!.deposit = null;
    }
    expect(placeBuilding(world, { x: 8, y: 10, type: "sensor", direction: "E" }).success).toBe(true);
    expect(
      placeBuilding(world, {
        x: 10,
        y: 10,
        type: "underground_belt",
        direction: "E",
        undergroundMode: "in",
      }).success
    ).toBe(true);

    vi.clearAllMocks();
    ghost.show(12, 10, "smelter", "E", "valid", { world });
    // Existing sensor 3x3 zone drawn + cyan IN chevrons + emerald OUT arrow
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(1.5, 0x34b89a, expect.any(Number));
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0x38bdf8, expect.any(Number));
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0x34d399, expect.any(Number));

    vi.clearAllMocks();
    ghost.show(16, 10, "underground_belt", "E", "valid", { world, undergroundMode: "out" });
    // Out-of-range (6 tiles) red dashed line + 4-tile reach guide
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0xef4444, 0.9);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(1.5, 0x94a3b8, 0.45);
    ghost.destroy();
  });

  it("BeltDragPreview renders directional arrows when BeltPathTile.direction is provided", () => {
    const scene: any = new Scene();
    const preview = new BeltDragPreview(scene);
    const path: BeltPathTile[] = [
      { x: 5, y: 5, valid: true, direction: "E" },
      { x: 6, y: 5, valid: true, direction: "S" },
    ];
    vi.clearAllMocks();
    preview.show(5, 5, 6, 5, path);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0xd9f99d, 0.92);
    expect(mockGraphics.strokePath).toHaveBeenCalledTimes(4); // 2 diamonds + 2 arrows
    preview.destroy();
  });

  it("ModeOverlay.setInspectionContext draws port markers and sensor 3x3 protection zones for inspected thermal/sensor buildings", () => {
    const scene: any = new Scene();
    const overlay = new ModeOverlay(scene);
    const world = createWorld(42);
    world.unlockedTechs.push("sensor");
    world.stockpile = { iron_plate: 100, iron_gear: 100, copper_wire: 100 };
    world.tiles[10]![10]!.terrain = "grass";
    world.tiles[10]![11]!.terrain = "grass";
    expect(placeBuilding(world, { x: 10, y: 10, type: "sensor", direction: "E" }).success).toBe(true);
    const smRes = placeBuilding(world, {
      x: 11,
      y: 10,
      type: "smelter",
      direction: "E",
      recipeId: "iron_plate",
    });
    expect(smRes.success).toBe(true);
    if (!smRes.success) throw new Error("Expected smelter placement to succeed");
    const smelter = world.buildings[smRes.buildingId!]!;

    vi.clearAllMocks();
    overlay.setInspectionContext(world, smelter, null);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(1.5, 0x34b89a, 0.65);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0x38bdf8, 0.92);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0x34d399, 0.95);
    overlay.destroy();
  });
});

describe("P3-B 2x2 Footprints, 6-in/2-out Ports, & Variant Overlays", () => {
  it("PlacementGhost renders 2x2 diamond, center anchor (x+0.5, y+0.5), and 6-input / 2-output ports for arc_smelter", () => {
    const scene: any = new Scene();
    const ghost = new PlacementGhost(scene);
    const world = createWorld(42);

    vi.clearAllMocks();
    ghost.show(12, 14, "smelter", "E", "valid", { world, variantId: "arc_smelter" });

    expect(scene.add.sprite).toHaveBeenCalledWith(0, 0, "smelter__arc_smelter_E_0_ok");
    const expectedPos = tileToScreen(12.5, 14.5);
    expect(mockSprite.setPosition).toHaveBeenCalledWith(expectedPos.x, expectedPos.y);

    // 2x2 diamond top corner at tileCorner(12,14), right at (14,14), bottom at (14,16), left at (12,16)
    const topCenter = tileToScreen(12, 14);
    expect(mockGraphics.moveTo).toHaveBeenCalledWith(topCenter.x, topCenter.y - 16);

    // 6 cyan input chevrons (each calls moveTo/lineTo/lineTo/strokePath) + 2 emerald output arrows
    const cyanInputCalls = mockGraphics.lineStyle.mock.calls.filter(
      (c: any[]) => c[0] === 2 && c[1] === 0x38bdf8
    );
    const emeraldOutputCalls = mockGraphics.lineStyle.mock.calls.filter(
      (c: any[]) => c[0] === 2 && c[1] === 0x34d399
    );
    expect(cyanInputCalls.length).toBe(1);
    expect(emeraldOutputCalls.length).toBe(1);
    // 1 diamond fill + 1 diamond stroke + 6 input chevrons + 2 output arrows + 1 direction arrow = 10 strokePaths
    expect(mockGraphics.strokePath).toHaveBeenCalledTimes(10);

    ghost.destroy();
  });

  it("PlacementGhost uses inland vs lakeside steam_turbine texture keys and solar_array has 0 ports", () => {
    const scene: any = new Scene();
    const ghost = new PlacementGhost(scene);
    const world = createWorld(42);
    for (let dy = -1; dy <= 2; dy++) {
      for (let dx = -1; dx <= 2; dx++) {
        world.tiles[10 + dy]![10 + dx]!.terrain = "grass";
      }
    }

    ghost.show(10, 10, "coal_generator", "S", "valid", { world, variantId: "steam_turbine" });
    expect(scene.add.sprite).toHaveBeenCalledWith(0, 0, "coal_generator__steam_turbine_N_0_inland_ok");

    // Place water adjacent to perimeter -> lakeside texture
    world.tiles[9]![10]!.terrain = "water";
    vi.clearAllMocks();
    ghost.show(10, 10, "coal_generator", "S", "valid", { world, variantId: "steam_turbine" });
    expect(mockSprite.setTexture).toHaveBeenCalledWith("coal_generator__steam_turbine_N_0_ok");

    expect(getBuildingPortSpec("coal_generator", "N", null, "solar_array")).toEqual({
      inputs: [],
      outputs: [],
    });
    ghost.destroy();
  });

  it("ModeOverlay resolves 2x2 footprints for inspect selection, demolish hover, WebMCP highlightTile, and 6-in/2-out inspection context", () => {
    const scene: any = new Scene();
    const overlay = new ModeOverlay(scene);
    const world = createWorld(42);
    world.unlockedTechs.push("heavy_industry", "sensor");
    world.stockpile = { iron_plate: 200, iron_gear: 200, copper_wire: 200 };
    for (let y = 10; y <= 14; y++) {
      for (let x = 10; x <= 14; x++) {
        world.tiles[y]![x]!.terrain = "grass";
        world.tiles[y]![x]!.deposit = null;
      }
    }
    const res = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "S",
      recipeId: "iron_plate",
    });
    expect(res.success).toBe(true);
    if (!res.success) throw new Error("Expected arc_smelter placement to succeed");
    const arc = world.buildings[res.buildingId!]!;

    // Inspect selection on bottom-right subtile (11, 11) resolves full 2x2 diamond anchored at (10, 10)
    vi.clearAllMocks();
    overlay.setMode("inspect");
    overlay.setSelectedTile(11, 11, world);
    const top10 = tileToScreen(10, 10);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(3, 0x00ffff, 0.9);
    expect(mockGraphics.moveTo).toHaveBeenCalledWith(top10.x, top10.y - 16);

    // Demolish hover on (11, 10) resolves full 2x2 red dashed diamond
    vi.clearAllMocks();
    overlay.setMode("demolish");
    overlay.setHoveredTile(11, 10, world);
    expect(mockGraphics.lineStyle).toHaveBeenCalledWith(2, 0xff0000, 0.85);
    expect(mockGraphics.moveTo).toHaveBeenCalledWith(top10.x, top10.y - 16);

    // Inspection context draws 6-in/2-out port markers (8 strokePaths total)
    vi.clearAllMocks();
    overlay.setInspectionContext(world, arc, null);
    expect(mockGraphics.strokePath).toHaveBeenCalledTimes(8);

    // WebMCP highlightTile on (11, 11) expands to full 2x2 diamond
    vi.clearAllMocks();
    overlay.highlightTile(11, 11, 1500, 1000, world);
    expect(mockGraphics.moveTo).toHaveBeenCalledWith(top10.x, top10.y - 16);

    overlay.destroy();
  });
});
