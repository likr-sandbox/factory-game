// Regression test for touch tap eyedropPending flow in FactoryScene + main.ts
import { describe, it, expect, vi } from "vitest";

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
      },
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
      createCanvas: vi.fn().mockImplementation((_key: string, width: number, height: number) => ({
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
      })),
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
  };

  return {
    AUTO: "auto",
    Game: vi.fn(),
    Scene: MockScene,
    GameObjects: { Sprite: class {} },
    Types: { Core: {} },
  };
});

import { FactoryScene } from "../../src/game/FactoryScene";
import { createWorld } from "../../src/sim/world";
import { placeBuilding } from "../../src/sim/actions";
import { createInputState } from "../../src/game/input";
import { tileToScreen } from "../../src/game/iso";

describe("Touch eyedropPending regression", () => {
  it("should NOT emit actionFailed (OCCUPIED) when tapping a non-belt building with eyedropPending in inspect mode", () => {
    const scene = new FactoryScene();
    const world = createWorld(42);
    const placed = placeBuilding(world, {
      x: 4,
      y: 6,
      type: "smelter",
      direction: "S",
      recipeId: "copper_plate",
    });
    expect(placed.success).toBe(true);

    const input = createInputState();
    input.mode = "inspect";
    input.eyedropPending = true;

    scene.setContext(world, input);
    scene.create();

    const downCall = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "pointerdown"
    );
    const upCall = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "pointerup"
    );
    expect(downCall).toBeDefined();
    expect(upCall).toBeDefined();

    const pt = tileToScreen(4, 6);
    const touchEvt = {
      button: 0,
      worldX: pt.x,
      worldY: pt.y,
      x: pt.x,
      y: pt.y,
      pointerType: "touch",
    };

    (downCall![1] as (p: unknown) => void)(touchEvt);
    (upCall![1] as (p: unknown) => void)(touchEvt);

    expect(input.eyedropPending).toBe(false);
    expect(input.mode).toBe("place");
    expect(input.selectedBuilding).toBe("smelter");
    expect(input.selectedRecipe).toBe("copper_plate");

    const failedCalls = (scene.events.emit as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c: unknown[]) => c[0] === "actionFailed"
    );
    expect(failedCalls).toHaveLength(0);
  });

  it("pans without triggering inspect/eyedrop when dragging beyond DRAG_THRESHOLD on touch in inspect mode", () => {
    const scene = new FactoryScene();
    const world = createWorld(42);
    placeBuilding(world, {
      x: 4,
      y: 6,
      type: "smelter",
      direction: "S",
      recipeId: "copper_plate",
    });

    const input = createInputState();
    input.mode = "inspect";
    input.eyedropPending = true;

    scene.setContext(world, input);
    scene.create();

    const downCall = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "pointerdown"
    );
    const moveCall = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "pointermove"
    );
    const upCall = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "pointerup"
    );

    const pt = tileToScreen(4, 6);
    (downCall![1] as (p: unknown) => void)({
      button: 0,
      worldX: pt.x,
      worldY: pt.y,
      x: pt.x,
      y: pt.y,
      pointerType: "touch",
    });
    // Drag > DRAG_THRESHOLD (12px) to enter pan mode, then move further to pan camera
    (moveCall![1] as (p: unknown) => void)({
      button: 0,
      worldX: pt.x + 30,
      worldY: pt.y + 30,
      x: pt.x + 30,
      y: pt.y + 30,
      pointerType: "touch",
    });
    (moveCall![1] as (p: unknown) => void)({
      button: 0,
      worldX: pt.x + 60,
      worldY: pt.y + 60,
      x: pt.x + 60,
      y: pt.y + 60,
      pointerType: "touch",
    });
    (upCall![1] as (p: unknown) => void)({
      button: 0,
      worldX: pt.x + 60,
      worldY: pt.y + 60,
      x: pt.x + 60,
      y: pt.y + 60,
      pointerType: "touch",
    });

    // Should have panned camera without executing eyedrop or inspect
    expect(input.mode).toBe("inspect");
    expect(input.eyedropPending).toBe(true);
    expect(input.inspectedCoord).toBeNull();
    expect(scene.cameras.main.scrollX).not.toBe(0);
  });

  it("handles mouse click with eyedropPending while in place (belt) mode without starting belt drag", () => {
    const scene = new FactoryScene();
    const world = createWorld(42);
    placeBuilding(world, {
      x: 5,
      y: 7,
      type: "assembler",
      direction: "W",
      recipeId: "iron_gear",
    });

    const input = createInputState();
    input.mode = "place";
    input.selectedBuilding = "belt";
    input.eyedropPending = true;

    scene.setContext(world, input);
    scene.create();

    const downCall = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "pointerdown"
    );
    const upCall = (scene.input.on as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => c[0] === "pointerup"
    );

    const pt = tileToScreen(5, 7);
    const mouseEvt = {
      button: 0,
      worldX: pt.x,
      worldY: pt.y,
      x: pt.x,
      y: pt.y,
      pointerType: "mouse",
    };

    (downCall![1] as (p: unknown) => void)(mouseEvt);
    expect(input.isDraggingBelt).toBe(false);
    expect(input.eyedropPending).toBe(false);
    expect(input.selectedBuilding).toBe("assembler");
    expect(input.direction).toBe("W");
    expect(input.selectedRecipe).toBe("iron_gear");

    (upCall![1] as (p: unknown) => void)(mouseEvt);
    const failedCalls = (scene.events.emit as ReturnType<typeof vi.fn>).mock.calls.filter(
      (c: unknown[]) => c[0] === "actionFailed"
    );
    expect(failedCalls).toHaveLength(0);
  });
});
