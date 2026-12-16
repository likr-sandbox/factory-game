// Regression tests for multi-touch canvas + HUD pointer race in FactoryScene
import { describe, it, expect, vi } from "vitest";

vi.mock("phaser", () => {
  const MockScene = class {
    game: { canvas?: unknown } = { canvas: { tagName: "CANVAS" } };
    cameras = {
      main: {
        setBounds: vi.fn(),
        setZoom: vi.fn(),
        scrollX: 0,
        scrollY: 0,
        zoom: 1,
        width: 800,
        height: 600,
        centerOn: vi.fn(),
      },
    };
    input = {
      pointer1: { id: 1, x: 0, y: 0, worldX: 0, worldY: 0, isDown: false, button: 0, wasTouch: true },
      pointer2: { id: 2, x: 0, y: 0, worldX: 0, worldY: 0, isDown: false, button: 0, wasTouch: true },
      addPointer: vi.fn(),
      _listeners: {} as Record<string, Array<(...args: unknown[]) => void>>,
      on(event: string, fn: (...args: unknown[]) => void) {
        if (!this._listeners[event]) this._listeners[event] = [];
        this._listeners[event]!.push(fn);
      },
      off(event: string, fn: (...args: unknown[]) => void) {
        const arr = this._listeners[event];
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx !== -1) arr.splice(idx, 1);
      },
      emit(event: string, ...args: unknown[]) {
        for (const fn of [...(this._listeners[event] ?? [])]) {
          fn(...args);
        }
      },
      keyboard: {
        createCursorKeys: vi.fn().mockReturnValue({
          left: { isDown: false },
          right: { isDown: false },
          up: { isDown: false },
          down: { isDown: false },
        }),
        addKey: vi.fn().mockReturnValue({ isDown: false }),
        on: vi.fn(),
      },
    };
    events = {
      _listeners: {} as Record<string, Array<(...args: unknown[]) => void>>,
      on(event: string, fn: (...args: unknown[]) => void) {
        if (!this._listeners[event]) this._listeners[event] = [];
        this._listeners[event]!.push(fn);
      },
      once(event: string, fn: (...args: unknown[]) => void) {
        this.on(event, fn);
      },
      emit(event: string, ...args: unknown[]) {
        for (const fn of [...(this._listeners[event] ?? [])]) {
          fn(...args);
        }
      },
    };
    textures = {
      exists: vi.fn().mockReturnValue(true),
      createCanvas: vi.fn().mockImplementation((_key: string, w: number, h: number) => ({
        width: w,
        height: h,
        getContext: () => ({
          fillStyle: "",
          strokeStyle: "",
          lineWidth: 1,
          font: "",
          fillRect: vi.fn(),
          strokeRect: vi.fn(),
          beginPath: vi.fn(),
          moveTo: vi.fn(),
          lineTo: vi.fn(),
          closePath: vi.fn(),
          fill: vi.fn(),
          stroke: vi.fn(),
          arc: vi.fn(),
          rect: vi.fn(),
          quadraticCurveTo: vi.fn(),
          bezierCurveTo: vi.fn(),
          ellipse: vi.fn(),
          fillText: vi.fn(),
          measureText: vi.fn().mockReturnValue({ width: 0 }),
          clearRect: vi.fn(),
          save: vi.fn(),
          restore: vi.fn(),
          translate: vi.fn(),
          rotate: vi.fn(),
          scale: vi.fn(),
          setTransform: vi.fn(),
          transform: vi.fn(),
          clip: vi.fn(),
          drawImage: vi.fn(),
          getImageData: vi.fn().mockReturnValue({ data: new Uint8ClampedArray(4 * w * h) }),
          putImageData: vi.fn(),
          canvas: { width: w, height: h },
        }),
        refresh: vi.fn(),
      })),
    };
    add = {
      image: vi.fn().mockImplementation(() => ({
        setOrigin: vi.fn().mockReturnThis(),
        setDepth: vi.fn().mockReturnThis(),
        destroy: vi.fn(),
      })),
      sprite: vi.fn().mockImplementation(() => ({
        x: 0,
        y: 0,
        setOrigin: vi.fn().mockReturnThis(),
        setDepth: vi.fn().mockReturnThis(),
        setAlpha: vi.fn().mockReturnThis(),
        setScale: vi.fn().mockReturnThis(),
        setTint: vi.fn().mockReturnThis(),
        clearTint: vi.fn().mockReturnThis(),
        setPosition: vi.fn().mockReturnThis(),
        setTexture: vi.fn().mockReturnThis(),
        setVisible: vi.fn().mockReturnThis(),
        destroy: vi.fn(),
      })),
      graphics: vi.fn().mockImplementation(() => ({
        x: 0,
        y: 0,
        clear: vi.fn().mockReturnThis(),
        setDepth: vi.fn().mockReturnThis(),
        setVisible: vi.fn().mockReturnThis(),
        fillStyle: vi.fn().mockReturnThis(),
        lineStyle: vi.fn().mockReturnThis(),
        fillRect: vi.fn().mockReturnThis(),
        strokeRect: vi.fn().mockReturnThis(),
        fillCircle: vi.fn().mockReturnThis(),
        strokeCircle: vi.fn().mockReturnThis(),
        fillEllipse: vi.fn().mockReturnThis(),
        beginPath: vi.fn().mockReturnThis(),
        moveTo: vi.fn().mockReturnThis(),
        lineTo: vi.fn().mockReturnThis(),
        closePath: vi.fn().mockReturnThis(),
        fillPath: vi.fn().mockReturnThis(),
        strokePath: vi.fn().mockReturnThis(),
        destroy: vi.fn(),
      })),
    };
  };
  return {
    Scene: MockScene,
    default: { Scene: MockScene },
  };
});

import { createWorld, isHubTile } from "../../src/sim/world";
import { createInputState } from "../../src/game/input";
import { FactoryScene } from "../../src/game/FactoryScene";
import { tileToScreen } from "../../src/game/iso";

function findClearTile(world: ReturnType<typeof createWorld>): { x: number; y: number } {
  for (let y = 5; y < 58; y++) {
    for (let x = 5; x < 58; x++) {
      if (isHubTile(world, x, y)) continue;
      const t = world.tiles[y]![x]!;
      if (t.terrain === "grass" && t.buildingId === null && !t.deposit) {
        return { x, y };
      }
    }
  }
  throw new Error("No clear tile found");
}

describe("FactoryScene multi-touch + HUD button race regression", () => {
  it("ignores pointermove and pointerupoutside from a 2nd finger on a HUD button (downElement !== canvas) without jumping camera or aborting canvas tap", () => {
    const scene = new FactoryScene();
    const world = createWorld(42);
    const inputState = createInputState();
    inputState.mode = "place";
    inputState.selectedBuilding = "belt";
    scene.setContext(world, inputState);
    scene.create();

    const canvas = scene.game.canvas;
    const hudBtn = { tagName: "BUTTON" };
    const inp = scene.input as unknown as {
      pointer1: Record<string, unknown>;
      pointer2: Record<string, unknown>;
      emit: (e: string, p: unknown) => void;
    };

    const t1 = findClearTile(world);
    const s1 = tileToScreen(t1.x, t1.y);

    // Finger 1 presses down on canvas
    inp.pointer1 = {
      id: 1,
      isDown: true,
      x: 400,
      y: 300,
      worldX: s1.x,
      worldY: s1.y,
      wasTouch: true,
      button: 0,
      downElement: canvas,
    };
    inp.emit("pointerdown", inp.pointer1);

    // Finger 2 touches HUD button (Phaser emits pointerdownoutside, then pointermove & pointerupoutside)
    inp.pointer2 = {
      id: 2,
      isDown: true,
      x: 20,
      y: 20,
      worldX: s1.x,
      worldY: s1.y,
      wasTouch: true,
      button: 0,
      downElement: hudBtn,
    };
    inp.emit("pointerdownoutside", inp.pointer2);

    // Slight jitter on HUD button emits pointermove on scene.input
    const scrollBefore = scene.cameras.main.scrollX;
    inp.pointer2.x = 22;
    inp.pointer2.y = 22;
    inp.emit("pointermove", inp.pointer2);

    // Lifting finger 2 off HUD button emits pointerupoutside
    inp.pointer2.isDown = false;
    inp.emit("pointerupoutside", inp.pointer2);

    // Finger 1 moves 1px on canvas and lifts -> camera must NOT jump, and belt must be placed at t1
    inp.pointer1.x = 401;
    inp.pointer1.y = 300;
    inp.emit("pointermove", inp.pointer1);
    expect(Math.abs(scene.cameras.main.scrollX - scrollBefore)).toBeLessThan(2);

    inp.pointer1.isDown = false;
    inp.emit("pointerup", inp.pointer1);
    expect(world.tiles[t1.y]![t1.x]!.buildingId).not.toBeNull();
  });

  it("does not cancel an active BELT_PAINT_DRAG when a 2nd finger lifts off a HUD button (downElement !== canvas)", () => {
    const scene = new FactoryScene();
    const world = createWorld(42);
    const inputState = createInputState();
    inputState.mode = "place";
    inputState.selectedBuilding = "belt";
    inputState.touchDragEnabled = true;
    scene.setContext(world, inputState);
    scene.create();

    const canvas = scene.game.canvas;
    const hudBtn = { tagName: "BUTTON" };
    const inp = scene.input as unknown as {
      pointer1: Record<string, unknown>;
      pointer2: Record<string, unknown>;
      emit: (e: string, p: unknown) => void;
    };

    const t1 = findClearTile(world);
    world.tiles[t1.y]![t1.x + 1]!.terrain = "grass";
    world.tiles[t1.y]![t1.x + 1]!.buildingId = null;
    const s1 = tileToScreen(t1.x, t1.y);
    const s1End = tileToScreen(t1.x + 1, t1.y);

    // Finger 1 starts BELT_PAINT_DRAG on canvas
    inp.pointer1 = {
      id: 1,
      isDown: true,
      x: 300,
      y: 300,
      worldX: s1.x,
      worldY: s1.y,
      wasTouch: true,
      button: 0,
      downElement: canvas,
    };
    inp.emit("pointerdown", inp.pointer1);
    expect(inputState.isDraggingBelt).toBe(true);

    // Finger 2 taps a HUD button (e.g. L-flip or quick pill) -> pointerdownoutside + pointerupoutside
    inp.pointer2 = {
      id: 2,
      isDown: true,
      x: 20,
      y: 20,
      worldX: 0,
      worldY: 0,
      wasTouch: true,
      button: 0,
      downElement: hudBtn,
    };
    inp.emit("pointerdownoutside", inp.pointer2);
    inp.pointer2.isDown = false;
    inp.emit("pointerupoutside", inp.pointer2);

    // Finger 1's belt drag must still be active and finish placing the belt line
    expect(inputState.isDraggingBelt).toBe(true);
    inp.pointer1.isDown = false;
    inp.pointer1.worldX = s1End.x;
    inp.pointer1.worldY = s1End.y;
    inp.emit("pointerup", inp.pointer1);
    expect(world.tiles[t1.y]![t1.x]!.buildingId).not.toBeNull();
    expect(world.tiles[t1.y]![t1.x + 1]!.buildingId).not.toBeNull();
  });
});
