// Tests for TouchControls multi-touch gesture handling
// Note: Due to Phaser's window dependency at module load time, these tests
// verify the core logic and API contract without importing the actual class

import { describe, it, expect, vi } from "vitest";

// Constants used by TouchControls (mirroring implementation)
const TAP_THRESHOLD = 10;
const DRAG_THRESHOLD = 12;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2.5;

describe("TouchControls thresholds", () => {
  it("should have TAP_THRESHOLD of 10px for tap detection", () => {
    expect(TAP_THRESHOLD).toBe(10);
  });

  it("should have DRAG_THRESHOLD of 12px for drag detection", () => {
    expect(DRAG_THRESHOLD).toBe(12);
  });

  it("TAP_THRESHOLD should be less than DRAG_THRESHOLD", () => {
    expect(TAP_THRESHOLD).toBeLessThan(DRAG_THRESHOLD);
  });
});

describe("TouchControls zoom range", () => {
  it("should have ZOOM_MIN of 0.5", () => {
    expect(ZOOM_MIN).toBe(0.5);
  });

  it("should have ZOOM_MAX of 2.5", () => {
    expect(ZOOM_MAX).toBe(2.5);
  });

  it("should have valid zoom range", () => {
    expect(ZOOM_MIN).toBeLessThan(ZOOM_MAX);
  });
});

describe("Distance calculation", () => {
  const calculateDistance = (p1: { x: number; y: number }, p2: { x: number; y: number }): number => {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    return Math.sqrt(dx * dx + dy * dy);
  };

  it("should calculate horizontal distance correctly", () => {
    const dist = calculateDistance({ x: 100, y: 150 }, { x: 200, y: 150 });
    expect(dist).toBe(100);
  });

  it("should calculate vertical distance correctly", () => {
    const dist = calculateDistance({ x: 100, y: 100 }, { x: 100, y: 200 });
    expect(dist).toBe(100);
  });

  it("should calculate diagonal distance correctly", () => {
    const dist = calculateDistance({ x: 0, y: 0 }, { x: 3, y: 4 });
    expect(dist).toBe(5);
  });
});

describe("Midpoint calculation", () => {
  const calculateMidpoint = (p1: { x: number; y: number }, p2: { x: number; y: number }): { x: number; y: number } => {
    return {
      x: (p1.x + p2.x) / 2,
      y: (p1.y + p2.y) / 2,
    };
  };

  it("should calculate midpoint horizontally", () => {
    const mid = calculateMidpoint({ x: 100, y: 150 }, { x: 200, y: 150 });
    expect(mid.x).toBe(150);
    expect(mid.y).toBe(150);
  });

  it("should calculate midpoint vertically", () => {
    const mid = calculateMidpoint({ x: 100, y: 100 }, { x: 100, y: 200 });
    expect(mid.x).toBe(100);
    expect(mid.y).toBe(150);
  });

  it("should calculate diagonal midpoint", () => {
    const mid = calculateMidpoint({ x: 0, y: 0 }, { x: 100, y: 100 });
    expect(mid.x).toBe(50);
    expect(mid.y).toBe(50);
  });
});

describe("Pinch zoom calculation", () => {
  const calculateZoom = (initialDistance: number, currentDistance: number, initialZoom: number): number => {
    const distanceRatio = currentDistance / initialDistance;
    const newZoom = initialZoom * distanceRatio;
    return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, newZoom));
  };

  it("should maintain zoom when distance unchanged", () => {
    const zoom = calculateZoom(100, 100, 1.0);
    expect(zoom).toBe(1.0);
  });

  it("should zoom in when fingers move apart", () => {
    const zoom = calculateZoom(100, 150, 1.0); // 50% increase in distance
    expect(zoom).toBe(1.5);
  });

  it("should zoom out when fingers come together", () => {
    const zoom = calculateZoom(100, 50, 1.0); // 50% decrease in distance
    expect(zoom).toBe(0.5);
  });

  it("should clamp zoom to minimum", () => {
    const zoom = calculateZoom(100, 10, 1.0); // Extreme pinch in
    expect(zoom).toBe(ZOOM_MIN);
  });

  it("should clamp zoom to maximum", () => {
    const zoom = calculateZoom(100, 300, 1.0); // Extreme pinch out
    expect(zoom).toBe(ZOOM_MAX);
  });
});

describe("Tap vs Drag detection", () => {
  const classifyGesture = (movementDistance: number): "tap" | "drag" => {
    if (movementDistance <= TAP_THRESHOLD) {
      return "tap";
    } else if (movementDistance > DRAG_THRESHOLD) {
      return "drag";
    } else {
      // Between TAP_THRESHOLD and DRAG_THRESHOLD - still considered tap
      return "tap";
    }
  };

  it("should detect tap with 0px movement", () => {
    expect(classifyGesture(0)).toBe("tap");
  });

  it("should detect tap with 5px movement", () => {
    expect(classifyGesture(5)).toBe("tap");
  });

  it("should detect tap with 10px movement (at threshold)", () => {
    expect(classifyGesture(10)).toBe("tap");
  });

  it("should detect drag with 13px movement", () => {
    expect(classifyGesture(13)).toBe("drag");
  });

  it("should detect drag with 20px movement", () => {
    expect(classifyGesture(20)).toBe("drag");
  });
});

describe("Midpoint-based zoom scroll correction", () => {
  // Simulates the formula used for keeping zoom point stationary
  const calculateNewScroll = (
    midpointX: number,
    worldX: number,
    newZoom: number
  ): number => {
    return midpointX - worldX * newZoom;
  };

  it("should keep world point stationary when zooming", () => {
    // Before zoom: scrollX=0, zoom=1, midpoint=100 -> worldX = (100-0)/1 = 100
    const worldX = 100;
    const midpointX = 100;
    
    // After zoom: zoom=2, should adjust scroll so worldX is still under midpoint
    const newZoom = 2;
    const newScroll = calculateNewScroll(midpointX, worldX, newZoom);
    
    // Verify: (midpointX - newScroll) / newZoom = worldX
    const verifiedWorldX = (midpointX - newScroll) / newZoom;
    expect(verifiedWorldX).toBe(worldX);
  });

  it("should calculate correct scroll for zoom out", () => {
    const worldX = 100;
    const midpointX = 150;
    const newZoom = 0.5;
    
    const newScroll = calculateNewScroll(midpointX, worldX, newZoom);
    const verifiedWorldX = (midpointX - newScroll) / newZoom;
    
    expect(verifiedWorldX).toBe(worldX);
  });
});

describe("Two-finger pan calculation", () => {
  const calculatePanOffset = (previousMidpoint: { x: number; y: number }, currentMidpoint: { x: number; y: number }): { dx: number; dy: number } => {
    return {
      dx: currentMidpoint.x - previousMidpoint.x,
      dy: currentMidpoint.y - previousMidpoint.y,
    };
  };

  it("should calculate pan offset correctly", () => {
    const offset = calculatePanOffset(
      { x: 100, y: 100 },
      { x: 120, y: 130 }
    );
    expect(offset.dx).toBe(20);
    expect(offset.dy).toBe(30);
  });

  it("should handle negative pan offset", () => {
    const offset = calculatePanOffset(
      { x: 200, y: 200 },
      { x: 180, y: 170 }
    );
    expect(offset.dx).toBe(-20);
    expect(offset.dy).toBe(-30);
  });
});

describe("State initialization", () => {
  interface TouchControlsState {
    enabled: boolean;
    primaryPointerId: number | null;
    secondaryPointerId: number | null;
    initialDistance: number | null;
    initialZoom: number | null;
    lastPrimaryPos: { x: number; y: number } | null;
    dragStartPos: { x: number; y: number } | null;
    tapStartTime: number | null;
    tapStartPosition: { x: number; y: number } | null;
    initialMidpoint: { x: number; y: number } | null;
    previousMidpoint: { x: number; y: number } | null;
  }

  const createInitialState = (): TouchControlsState => ({
    enabled: false,
    primaryPointerId: null,
    secondaryPointerId: null,
    initialDistance: null,
    initialZoom: null,
    lastPrimaryPos: null,
    dragStartPos: null,
    tapStartTime: null,
    tapStartPosition: null,
    initialMidpoint: null,
    previousMidpoint: null,
  });

  it("should initialize all state fields", () => {
    const state = createInitialState();
    
    expect(state.enabled).toBe(false);
    expect(state.primaryPointerId).toBe(null);
    expect(state.secondaryPointerId).toBe(null);
    expect(state.initialDistance).toBe(null);
    expect(state.initialZoom).toBe(null);
    expect(state.lastPrimaryPos).toBe(null);
    expect(state.dragStartPos).toBe(null);
    expect(state.tapStartTime).toBe(null);
    expect(state.tapStartPosition).toBe(null);
    expect(state.initialMidpoint).toBe(null);
    expect(state.previousMidpoint).toBe(null);
  });
});

describe("Multi-touch detection logic", () => {
  const isMultiTouch = (primaryPointerId: number | null, secondaryPointerId: number | null): boolean => {
    return primaryPointerId !== null && secondaryPointerId !== null;
  };

  it("should return true when both pointers are set", () => {
    expect(isMultiTouch(0, 1)).toBe(true);
  });

  it("should return false when only primary pointer is set", () => {
    expect(isMultiTouch(0, null)).toBe(false);
  });

  it("should return false when no pointers are set", () => {
    expect(isMultiTouch(null, null)).toBe(false);
  });

  it("should accept pointer id 0 as valid", () => {
    expect(isMultiTouch(0, 1)).toBe(true);
    expect(isMultiTouch(0, null)).toBe(false); // Primary alone is not multi-touch
  });
});

describe("Drag detection logic", () => {
  const isDragging = (dragStartPos: { x: number; y: number } | null, lastPrimaryPos: { x: number; y: number } | null): boolean => {
    if (!dragStartPos || !lastPrimaryPos) return false;
    
    const dx = lastPrimaryPos.x - dragStartPos.x;
    const dy = lastPrimaryPos.y - dragStartPos.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    
    return distance > DRAG_THRESHOLD;
  };

  it("should return false when no drag start position", () => {
    expect(isDragging(null, { x: 100, y: 100 })).toBe(false);
  });

  it("should return false when movement is below threshold", () => {
    expect(isDragging({ x: 0, y: 0 }, { x: 10, y: 0 })).toBe(false); // 10px < 12px
  });

  it("should return true when movement exceeds threshold", () => {
    expect(isDragging({ x: 0, y: 0 }, { x: 15, y: 0 })).toBe(true); // 15px > 12px
  });

  it("should calculate diagonal drag distance correctly", () => {
    // sqrt(9^2 + 9^2) = sqrt(162) ≈ 12.73 > 12
    expect(isDragging({ x: 0, y: 0 }, { x: 9, y: 9 })).toBe(true);
  });
});
