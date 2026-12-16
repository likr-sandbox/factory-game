// Real TouchControls tests with Phaser scene/input mock
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("phaser", () => ({
  Scene: class MockScene {},
  default: {
    Scene: class MockScene {},
  },
}));

import type { Scene } from "phaser";
import { TouchControls } from "../../src/game/touchControls";
import { ZOOM_MIN, ZOOM_MAX } from "../../src/game/FactoryScene";

interface MockPointer {
  id: number;
  x: number;
  y: number;
  isDown: boolean;
  downElement?: unknown;
}

function createMockScene() {
  const listeners: Record<string, Array<(p: MockPointer) => void>> = {};
  const canvas = { tagName: "CANVAS" };
  const pointer1: MockPointer = { id: 1, x: 0, y: 0, isDown: false, downElement: canvas };
  const pointer2: MockPointer = { id: 2, x: 0, y: 0, isDown: false, downElement: canvas };
  const pointer3: MockPointer = { id: 3, x: 0, y: 0, isDown: false, downElement: canvas };

  const camera = {
    zoom: 1,
    scrollX: 0,
    scrollY: 0,
    width: 800,
    height: 600,
  };

  const input = {
    pointer1,
    pointer2,
    pointer3,
    addPointer: vi.fn(),
    on: vi.fn((event: string, fn: (p: MockPointer) => void) => {
      if (!listeners[event]) listeners[event] = [];
      listeners[event]!.push(fn);
    }),
    off: vi.fn((event: string, fn: (p: MockPointer) => void) => {
      const arr = listeners[event];
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    }),
    emit(event: string, pointer: MockPointer) {
      for (const fn of [...(listeners[event] ?? [])]) {
        fn(pointer);
      }
    },
  };

  const scene = {
    game: { canvas },
    cameras: { main: camera },
    input,
  };

  return { scene, canvas, camera, input, pointer1, pointer2, pointer3, listeners };
}

describe("TouchControls", () => {
  let mock: ReturnType<typeof createMockScene>;
  let tc: TouchControls;

  beforeEach(() => {
    mock = createMockScene();
    tc = new TouchControls();
  });

  it("registers and cleanly removes all 5 pointer listeners on enable/disable", () => {
    tc.enable(mock.scene as unknown as Scene);
    expect(tc.getState().enabled).toBe(true);
    expect(mock.input.addPointer).toHaveBeenCalledWith(2);
    expect(mock.listeners.pointerdown).toHaveLength(1);
    expect(mock.listeners.pointermove).toHaveLength(1);
    expect(mock.listeners.pointerup).toHaveLength(1);
    expect(mock.listeners.pointerupoutside).toHaveLength(1);
    expect(mock.listeners.pointercancel).toHaveLength(1);

    // Re-enabling calls disable() first so listeners do not leak
    tc.enable(mock.scene as unknown as Scene);
    expect(mock.listeners.pointerdown).toHaveLength(1);
    expect(mock.listeners.pointermove).toHaveLength(1);
    expect(mock.listeners.pointerup).toHaveLength(1);
    expect(mock.listeners.pointerupoutside).toHaveLength(1);
    expect(mock.listeners.pointercancel).toHaveLength(1);

    tc.disable();
    expect(tc.getState().enabled).toBe(false);
    expect(mock.listeners.pointerdown).toHaveLength(0);
    expect(mock.listeners.pointermove).toHaveLength(0);
    expect(mock.listeners.pointerup).toHaveLength(0);
    expect(mock.listeners.pointerupoutside).toHaveLength(0);
    expect(mock.listeners.pointercancel).toHaveLength(0);
  });

  it("guards against initialDistance === 0 during two-finger pinch without producing NaN", () => {
    tc.enable(mock.scene as unknown as Scene);

    mock.pointer1.isDown = true;
    mock.pointer1.x = 200;
    mock.pointer1.y = 200;
    mock.pointer2.isDown = true;
    mock.pointer2.x = 200;
    mock.pointer2.y = 200;

    mock.input.emit("pointerdown", mock.pointer2);
    expect(tc.getState().initialDistance).toBe(0);

    mock.pointer2.x = 250;
    mock.input.emit("pointermove", mock.pointer2);

    expect(Number.isNaN(mock.camera.zoom)).toBe(false);
    expect(Number.isNaN(mock.camera.scrollX)).toBe(false);
    expect(Number.isNaN(mock.camera.scrollY)).toBe(false);
    expect(mock.camera.zoom).toBe(1);
  });

  it("applies midpoint-anchored zoom scroll formula and clamps zoom to [ZOOM_MIN, ZOOM_MAX]", () => {
    const onGesture = vi.fn();
    tc.setGestureCallback(onGesture);
    tc.enable(mock.scene as unknown as Scene);

    // Camera center is (400, 300). Place two fingers centered at midpoint (600, 450), distance 100
    mock.camera.zoom = 1;
    mock.camera.scrollX = 100;
    mock.camera.scrollY = 50;

    mock.pointer1.isDown = true;
    mock.pointer1.x = 550;
    mock.pointer1.y = 450;
    mock.pointer2.isDown = true;
    mock.pointer2.x = 650;
    mock.pointer2.y = 450;
    mock.input.emit("pointerdown", mock.pointer2);

    // Pinch out to distance 200 around the same midpoint (600, 450) -> newZoom = 2
    mock.pointer1.x = 500;
    mock.pointer2.x = 700;
    mock.input.emit("pointermove", mock.pointer2);

    expect(mock.camera.zoom).toBe(2);
    expect(onGesture).toHaveBeenCalledWith("zoom", 2);
    // Expected scrollX: 100 + (600 - 400) * (1/1 - 1/2) = 100 + 200 * 0.5 = 200
    // Expected scrollY: 50 + (450 - 300) * (1/1 - 1/2) = 50 + 150 * 0.5 = 125
    expect(mock.camera.scrollX).toBeCloseTo(200, 6);
    expect(mock.camera.scrollY).toBeCloseTo(125, 6);

    // Extreme pinch out clamps to ZOOM_MAX
    mock.pointer1.x = 0;
    mock.pointer2.x = 1200;
    mock.input.emit("pointermove", mock.pointer2);
    expect(mock.camera.zoom).toBe(ZOOM_MAX);

    // Extreme pinch in clamps to ZOOM_MIN
    mock.pointer1.x = 595;
    mock.pointer2.x = 605;
    mock.input.emit("pointermove", mock.pointer2);
    expect(mock.camera.zoom).toBe(ZOOM_MIN);
  });

  it("clears midpoint and multi-touch state on pointerup, pointercancel, and single-finger pointerdown", () => {
    const onCancelInteraction = vi.fn();
    tc.setOnCancelInteractionCallback(onCancelInteraction);
    tc.enable(mock.scene as unknown as Scene);

    // Start 2-finger pinch
    mock.pointer1.isDown = true;
    mock.pointer1.x = 100;
    mock.pointer1.y = 100;
    mock.pointer2.isDown = true;
    mock.pointer2.x = 200;
    mock.pointer2.y = 100;
    mock.input.emit("pointerdown", mock.pointer2);
    expect(onCancelInteraction).toHaveBeenCalledTimes(1);
    expect(tc.isMultiTouch()).toBe(true);

    mock.pointer2.x = 250;
    mock.input.emit("pointermove", mock.pointer2);
    expect(tc.getState().initialMidpoint).not.toBeNull();
    expect(tc.getState().previousMidpoint).not.toBeNull();

    // Lift one finger -> remaining 1 finger clears secondary/midpoint state
    mock.pointer2.isDown = false;
    mock.input.emit("pointerup", mock.pointer2);
    expect(tc.isMultiTouch()).toBe(false);
    expect(tc.getState().initialMidpoint).toBeNull();
    expect(tc.getState().previousMidpoint).toBeNull();
    expect(tc.getState().initialDistance).toBeNull();

    // Start 2-finger again then pointercancel -> resets all state
    mock.pointer2.isDown = true;
    mock.input.emit("pointerdown", mock.pointer2);
    mock.input.emit("pointermove", mock.pointer2);
    mock.input.emit("pointercancel", mock.pointer2);
    expect(tc.isMultiTouch()).toBe(false);
    expect(tc.getState().primaryPointerId).toBeNull();
    expect(tc.getState().initialMidpoint).toBeNull();
    expect(tc.getState().previousMidpoint).toBeNull();

    // Single finger down clears any stale midpoint state and detects drag vs tap
    mock.pointer2.isDown = false;
    mock.pointer1.isDown = true;
    mock.pointer1.x = 300;
    mock.pointer1.y = 300;
    mock.input.emit("pointerdown", mock.pointer1);
    expect(tc.getState().initialMidpoint).toBeNull();
    expect(tc.getState().previousMidpoint).toBeNull();
    expect(tc.isDragging()).toBe(false);

    mock.pointer1.x = 320;
    mock.input.emit("pointermove", mock.pointer1);
    expect(tc.isDragging()).toBe(true);
  });

  it("clamps pinch zoom within ZOOM_MIN (0.35) and ZOOM_MAX (2.5)", () => {
    expect(ZOOM_MIN).toBe(0.35);
    expect(ZOOM_MAX).toBe(2.5);
    tc.enable(mock.scene as unknown as Scene);

    mock.pointer1.isDown = true;
    mock.pointer1.x = 100;
    mock.pointer1.y = 100;
    mock.pointer2.isDown = true;
    mock.pointer2.x = 200;
    mock.pointer2.y = 100;
    mock.input.emit("pointerdown", mock.pointer2);

    // Extreme zoom in -> clamped at ZOOM_MAX (2.5)
    mock.pointer2.x = 2000;
    mock.input.emit("pointermove", mock.pointer2);
    expect(mock.camera.zoom).toBe(ZOOM_MAX);

    // Extreme zoom out -> clamped at ZOOM_MIN (0.35)
    mock.pointer2.x = 101;
    mock.input.emit("pointermove", mock.pointer2);
    expect(mock.camera.zoom).toBe(ZOOM_MIN);
  });

  it("excludes UI-originating pointers (downElement !== canvas) from active pointers and multi-touch", () => {
    const onCancel = vi.fn();
    tc.setOnCancelInteractionCallback(onCancel);
    tc.enable(mock.scene as unknown as Scene);

    const uiButton = { tagName: "BUTTON" };
    mock.pointer1.isDown = true;
    mock.pointer1.x = 100;
    mock.pointer1.y = 100;
    mock.pointer1.downElement = mock.canvas;
    mock.input.emit("pointerdown", mock.pointer1);

    // Second pointer starts on a HUD/palette button -> ignored
    mock.pointer2.isDown = true;
    mock.pointer2.x = 20;
    mock.pointer2.y = 20;
    mock.pointer2.downElement = uiButton;
    mock.input.emit("pointerdown", mock.pointer2);

    expect(tc.getCurrentPointers()).toHaveLength(1);
    expect(tc.isMultiTouch()).toBe(false);
    expect(tc.isMultiTouchLocked()).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();

    // Moving pointers still does not trigger pinch zoom
    mock.pointer2.x = 400;
    mock.input.emit("pointermove", mock.pointer2);
    expect(mock.camera.zoom).toBe(1);
  });

  it("supports >= 2 fingers using first two active canvas pointers and immediately initializes midpoints", () => {
    tc.enable(mock.scene as unknown as Scene);

    mock.pointer1.isDown = true;
    mock.pointer1.x = 100;
    mock.pointer1.y = 200;
    mock.pointer2.isDown = true;
    mock.pointer2.x = 300;
    mock.pointer2.y = 200;
    mock.input.emit("pointerdown", mock.pointer2);

    // Both midpoints initialized immediately on multi-touch pointerdown
    expect(tc.getState().initialMidpoint).toEqual({ x: 200, y: 200 });
    expect(tc.getState().previousMidpoint).toEqual({ x: 200, y: 200 });
    expect(tc.isMultiTouchLocked()).toBe(true);

    // Third finger touches down -> multi-touch continues smoothly with first two pointers
    mock.pointer3.isDown = true;
    mock.pointer3.x = 500;
    mock.pointer3.y = 500;
    mock.input.emit("pointerdown", mock.pointer3);
    expect(tc.isMultiTouch()).toBe(true);
    expect(tc.isMultiTouchLocked()).toBe(true);

    // Pinch out with first two pointers while 3rd finger rests
    mock.pointer1.x = 0;
    mock.pointer2.x = 400;
    mock.input.emit("pointermove", mock.pointer2);
    expect(mock.camera.zoom).toBe(2);

    // Lifting 3rd finger keeps 2-finger multi-touch active
    mock.pointer3.isDown = false;
    mock.input.emit("pointerup", mock.pointer3);
    expect(tc.isMultiTouch()).toBe(true);
    expect(tc.isMultiTouchLocked()).toBe(true);
  });

  it("maintains isMultiTouchLocked() hysteresis until all fingers lift, pointerupoutside, pointercancel, or disable", () => {
    const onGesture = vi.fn();
    tc.setGestureCallback(onGesture);
    tc.enable(mock.scene as unknown as Scene);

    // 2 fingers down -> locked
    mock.pointer1.isDown = true;
    mock.pointer1.x = 100;
    mock.pointer1.y = 100;
    mock.pointer2.isDown = true;
    mock.pointer2.x = 200;
    mock.pointer2.y = 100;
    mock.input.emit("pointerdown", mock.pointer2);
    expect(tc.isMultiTouch()).toBe(true);
    expect(tc.isMultiTouchLocked()).toBe(true);

    // Lift one finger -> isMultiTouch() is false, but isMultiTouchLocked() stays true
    mock.pointer2.isDown = false;
    mock.input.emit("pointerup", mock.pointer2);
    expect(tc.isMultiTouch()).toBe(false);
    expect(tc.isMultiTouchLocked()).toBe(true);

    // Moving remaining finger while locked must not emit single-finger pan/tap
    onGesture.mockClear();
    mock.pointer1.x = 150;
    mock.input.emit("pointermove", mock.pointer1);
    expect(onGesture).not.toHaveBeenCalled();

    // Lift final finger outside canvas (pointerupoutside) -> clears lock without firing tap
    mock.pointer1.isDown = false;
    mock.input.emit("pointerupoutside", mock.pointer1);
    expect(tc.isMultiTouchLocked()).toBe(false);
    expect(onGesture).not.toHaveBeenCalled();

    // Verify disable() also clears multiTouchLock
    mock.pointer1.isDown = true;
    mock.pointer2.isDown = true;
    mock.input.emit("pointerdown", mock.pointer2);
    expect(tc.isMultiTouchLocked()).toBe(true);
    tc.disable();
    expect(tc.isMultiTouchLocked()).toBe(false);
  });
});
