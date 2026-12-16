// TouchControls: Multi-touch gesture handling for pinch zoom and two-finger pan
import type { Scene } from "phaser";
import { ZOOM_MIN, ZOOM_MAX } from "./FactoryScene";

export interface TouchPoint {
  pointerId: number;
  x: number;
  y: number;
}

export interface TouchControlsState {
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

/**
 * Thresholds for touch gesture detection
 */
const TAP_THRESHOLD = 10;    // Max pixels moved to be considered a tap
const DRAG_THRESHOLD = 12;   // Min pixels moved to be considered a drag (for touch placement)

/**
 * TouchControls manages multi-touch input for camera controls and building interaction
 * - Two-finger pinch zoom (ZOOM_MIN..ZOOM_MAX scale range) around midpoint
 * - Two-finger 1:1 pan
 * - One-finger pan in "pan" mode
 * - One-finger tap for inspect (in pan mode, <=10px movement)
 * - One-finger drag for building placement/demolition with threshold-based confirmation
 */
export class TouchControls {
  private scene: Scene | null = null;
  private state: TouchControlsState;
  private onGestureCallback: ((type: "zoom" | "pan", value: number) => void) | null = null;
  private onCancelInteractionCallback: (() => void) | null = null;
  private boundPointerDown: ((pointer: Phaser.Input.Pointer) => void) | null = null;
  private boundPointerMove: ((pointer: Phaser.Input.Pointer) => void) | null = null;
  private boundPointerUp: ((pointer: Phaser.Input.Pointer) => void) | null = null;
  private boundPointerUpOutside: ((pointer: Phaser.Input.Pointer) => void) | null = null;
  private boundPointerCancel: ((pointer: Phaser.Input.Pointer) => void) | null = null;
  private multiTouchLock = false;

  constructor(scene: Scene | null = null) {
    this.scene = scene;
    this.state = this.createInitialState();
  }

  private createInitialState(): TouchControlsState {
    return {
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
    };
  }

  /**
   * Enable touch controls on the given scene
   * Must be called after scene.input is available
   */
  enable(scene: Scene): void {
    // Guard: ensure scene.input exists to avoid errors in mock environments
    if (!scene?.input) {
      return;
    }

    if (this.state.enabled || this.scene) {
      this.disable();
    }

    this.scene = scene;
    this.state.enabled = true;

    // Register for multi-touch (2 pointers)
    scene.input.addPointer?.(2);

    // Store bound listener references for proper cleanup on disable()
    this.boundPointerDown = this.handlePointerDown.bind(this);
    this.boundPointerMove = this.handlePointerMove.bind(this);
    this.boundPointerUp = this.handlePointerUp.bind(this);
    this.boundPointerUpOutside = this.handlePointerUp.bind(this);
    this.boundPointerCancel = this.handlePointerCancel.bind(this);

    // Set up touch event handlers
    scene.input.on("pointerdown", this.boundPointerDown);
    scene.input.on("pointermove", this.boundPointerMove);
    scene.input.on("pointerup", this.boundPointerUp);
    scene.input.on("pointerupoutside", this.boundPointerUpOutside);
    scene.input.on("pointercancel", this.boundPointerCancel);
  }

  /**
   * Disable touch controls and clean up listeners
   */
  disable(): void {
    if (!this.scene) return;

    const input = this.scene.input;
    if (input) {
      if (this.boundPointerDown) input.off?.("pointerdown", this.boundPointerDown);
      if (this.boundPointerMove) input.off?.("pointermove", this.boundPointerMove);
      if (this.boundPointerUp) input.off?.("pointerup", this.boundPointerUp);
      if (this.boundPointerUpOutside) input.off?.("pointerupoutside", this.boundPointerUpOutside);
      if (this.boundPointerCancel) input.off?.("pointercancel", this.boundPointerCancel);
    }

    this.boundPointerDown = null;
    this.boundPointerMove = null;
    this.boundPointerUp = null;
    this.boundPointerUpOutside = null;
    this.boundPointerCancel = null;
    this.multiTouchLock = false;
    this.state = this.createInitialState();
    this.scene = null;
  }

  /**
   * Set callback for gesture events
   */
  setGestureCallback(callback: (type: "zoom" | "pan", value: number) => void): void {
    this.onGestureCallback = callback;
  }

  /**
   * Set callback for canceling ongoing interactions (belt drag, etc.)
   */
  setOnCancelInteractionCallback(callback: () => void): void {
    this.onCancelInteractionCallback = callback;
  }

  /**
   * Get current state (for testing/debugging)
   */
  getState(): TouchControlsState {
    return { ...this.state };
  }

  /**
   * Calculate distance between two points
   */
  private calculateDistance(p1: TouchPoint, p2: TouchPoint): number {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /**
   * Get midpoint between two points
   */
  private calculateMidpoint(p1: TouchPoint, p2: TouchPoint): { x: number; y: number } {
    return {
      x: (p1.x + p2.x) / 2,
      y: (p1.y + p2.y) / 2,
    };
  }

  /**
   * Get all active touch pointers originating on the game canvas
   */
  private getActivePointers(): TouchPoint[] {
    if (!this.scene?.input) return [];

    const input = this.scene.input;
    const canvas = this.scene?.game?.canvas;
    const active: TouchPoint[] = [];

    // Check up to 10 possible pointers (Phaser supports multiple pointers via addPointer)
    for (let i = 1; i <= 10; i++) {
      const pointerKey = `pointer${i}` as keyof typeof input;
      const pointer = input[pointerKey] as (Phaser.Input.Pointer & { downElement?: unknown }) | undefined;
      if (pointer && pointer.isDown && pointer.id !== undefined) {
        if (canvas && pointer.downElement && pointer.downElement !== canvas) {
          continue;
        }
        active.push({
          pointerId: pointer.id,
          x: pointer.x,
          y: pointer.y,
        });
      }
    }

    return active;
  }

  /**
   * Handle pointer down event
   */
  private handlePointerDown(pointer: Phaser.Input.Pointer): void {
    if (!this.state.enabled || pointer.id === undefined || pointer.id === null) return;

    const canvas = this.scene?.game?.canvas;
    const pointerWithElement = pointer as Phaser.Input.Pointer & { downElement?: unknown };
    if (canvas && pointerWithElement.downElement && pointerWithElement.downElement !== canvas) {
      return;
    }

    const pointers = this.getActivePointers();

    if (pointers.length >= 2) {
      this.multiTouchLock = true;

      // Multi-touch gesture detected - cancel any ongoing single-finger interaction
      if (this.onCancelInteractionCallback) {
        this.onCancelInteractionCallback();
      }

      // Initialize pinch zoom or two-finger pan using the first two active canvas pointers
      const p1 = pointers[0];
      const p2 = pointers[1];
      if (!p1 || !p2) return;
      const mid = this.calculateMidpoint(p1, p2);
      this.state.primaryPointerId = p1.pointerId;
      this.state.secondaryPointerId = p2.pointerId;
      this.state.initialDistance = this.calculateDistance(p1, p2);
      this.state.initialZoom = this.scene?.cameras?.main?.zoom ?? 1;
      this.state.lastPrimaryPos = { x: p1.x, y: p1.y };
      this.state.dragStartPos = null;
      this.state.tapStartTime = null;
      this.state.tapStartPosition = null;
      this.state.initialMidpoint = mid;
      this.state.previousMidpoint = mid;
    } else if (pointers.length === 1 && !this.multiTouchLock) {
      // Single finger - start tracking for potential tap or drag
      const p = pointers[0]!;
      this.state.primaryPointerId = p.pointerId;
      this.state.secondaryPointerId = null;
      this.state.lastPrimaryPos = { x: p.x, y: p.y };
      this.state.dragStartPos = { x: p.x, y: p.y };
      this.state.tapStartTime = Date.now();
      this.state.tapStartPosition = { x: p.x, y: p.y };
      this.state.initialDistance = null;
      this.state.initialZoom = null;
      this.state.initialMidpoint = null;
      this.state.previousMidpoint = null;
    }
  }

  /**
   * Handle pointer move event
   */
  private handlePointerMove(pointer: Phaser.Input.Pointer): void {
    if (!this.state.enabled || pointer.id === undefined || pointer.id === null) return;

    const pointers = this.getActivePointers();
    const camera = this.scene?.cameras?.main;
    if (!camera) return;

    if (pointers.length >= 2 &&
        this.state.primaryPointerId !== null &&
        this.state.secondaryPointerId !== null &&
        this.state.initialDistance !== null &&
        this.state.initialZoom !== null) {
      if (!this.state.initialDistance || this.state.initialDistance <= 0) return;

      // Multi-touch gesture - pinch zoom or pan using the first two active canvas pointers
      const p1 = pointers[0];
      const p2 = pointers[1];
      if (!p1 || !p2) return;
      const currentDistance = this.calculateDistance(p1, p2);
      const midpoint = this.calculateMidpoint(p1, p2);

      // Ensure initialMidpoint is populated
      if (this.state.initialMidpoint === null) {
        this.state.initialMidpoint = midpoint;
      }

      // Check if primarily pinching (distance changed significantly)
      const distanceRatio = currentDistance / this.state.initialDistance;
      const newZoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, this.state.initialZoom * distanceRatio));
      const oldZoom = camera.zoom || 1;

      // Emit zoom gesture
      if (this.onGestureCallback) {
        this.onGestureCallback("zoom", newZoom);
      }

      // Midpoint-based scroll correction around camera center:
      // keep the world point under midpoint stationary in Phaser world coordinates
      const cx = (camera.width || 0) * 0.5;
      const cy = (camera.height || 0) * 0.5;
      const prevScrollX = camera.scrollX;
      const prevScrollY = camera.scrollY;
      camera.zoom = newZoom;
      camera.scrollX = prevScrollX + (midpoint.x - cx) * (1 / oldZoom - 1 / newZoom);
      camera.scrollY = prevScrollY + (midpoint.y - cy) * (1 / oldZoom - 1 / newZoom);

      // Track previous midpoint for two-finger pan component
      if (this.state.previousMidpoint) {
        const panDx = midpoint.x - this.state.previousMidpoint.x;
        const panDy = midpoint.y - this.state.previousMidpoint.y;
        
        // Apply additional pan based on midpoint movement (compensated for current zoom)
        camera.scrollX -= panDx / newZoom;
        camera.scrollY -= panDy / newZoom;
      }
      this.state.previousMidpoint = midpoint;
    } else if (pointers.length === 1 && this.state.primaryPointerId !== null && !this.multiTouchLock) {
      // Single finger - track movement for tap/drag detection
      const p = pointers[0]!;
      
      if (this.state.dragStartPos) {
        const dx = p.x - this.state.dragStartPos.x;
        const dy = p.y - this.state.dragStartPos.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        // Check if this is a pan gesture (no specific mode, just moving camera)
        // For "pan" mode, we allow tap detection for building inspection
        if (distance > TAP_THRESHOLD) {
          // This is a drag - clear tap tracking
          this.state.tapStartTime = null;
          this.state.tapStartPosition = null;
          
          // Emit pan gesture if callback is set
          if (this.onGestureCallback) {
            this.onGestureCallback("pan", distance);
          }
        }
      }

      this.state.lastPrimaryPos = { x: p.x, y: p.y };
    }
  }

  /**
   * Handle pointer up event
   */
  private handlePointerUp(pointer: Phaser.Input.Pointer): void {
    if (!this.state.enabled || pointer.id === undefined || pointer.id === null) return;

    const pointers = this.getActivePointers();

    if (pointers.length >= 2) {
      // Still 2+ fingers down (e.g. 3rd finger lifted) - keep multi-touch active
      const p1 = pointers[0]!;
      const p2 = pointers[1]!;
      if (this.state.primaryPointerId !== p1.pointerId || this.state.secondaryPointerId !== p2.pointerId) {
        this.state.primaryPointerId = p1.pointerId;
        this.state.secondaryPointerId = p2.pointerId;
        this.state.initialDistance = this.calculateDistance(p1, p2);
        this.state.initialZoom = this.scene?.cameras?.main?.zoom ?? 1;
        const mid = this.calculateMidpoint(p1, p2);
        this.state.initialMidpoint = mid;
        this.state.previousMidpoint = mid;
        this.state.lastPrimaryPos = { x: p1.x, y: p1.y };
      }
    } else if (pointers.length === 1) {
      // One finger still down - update primary and clear two-finger gesture state
      // Note: multiTouchLock remains true until all fingers are lifted
      const p = pointers[0]!;
      this.state.primaryPointerId = p.pointerId;
      this.state.secondaryPointerId = null;
      this.state.initialDistance = null;
      this.state.initialZoom = null;
      this.state.initialMidpoint = null;
      this.state.previousMidpoint = null;
      this.state.lastPrimaryPos = { x: p.x, y: p.y };
    } else if (pointers.length === 0) {
      // All fingers lifted - check for tap gesture (unless locked by multi-touch)
      if (!this.multiTouchLock && this.state.tapStartPosition && this.state.tapStartTime) {
        const currentTime = Date.now();
        const deltaTime = currentTime - this.state.tapStartTime;
        const dx = pointer.x - this.state.tapStartPosition.x;
        const dy = pointer.y - this.state.tapStartPosition.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        // Check if this qualifies as a tap (short duration, minimal movement)
        if (deltaTime < 200 && distance <= TAP_THRESHOLD) {
          // Tap detected - emit tap position for building inspection/placement confirmation
          if (this.onGestureCallback) {
            this.onGestureCallback("pan", 0); // Use pan with 0 to signal tap
          }
        }
      }

      // Reset state and clear multi-touch lock
      this.multiTouchLock = false;
      this.state.primaryPointerId = null;
      this.state.secondaryPointerId = null;
      this.state.initialDistance = null;
      this.state.initialZoom = null;
      this.state.lastPrimaryPos = null;
      this.state.dragStartPos = null;
      this.state.tapStartTime = null;
      this.state.tapStartPosition = null;
      this.state.initialMidpoint = null;
      this.state.previousMidpoint = null;
    }
  }

  /**
   * Handle pointer cancel event
   */
  private handlePointerCancel(_pointer: Phaser.Input.Pointer): void {
    // Reset state and multi-touch lock on cancel
    this.multiTouchLock = false;
    this.state.primaryPointerId = null;
    this.state.secondaryPointerId = null;
    this.state.initialDistance = null;
    this.state.initialZoom = null;
    this.state.lastPrimaryPos = null;
    this.state.dragStartPos = null;
    this.state.tapStartTime = null;
    this.state.tapStartPosition = null;
    this.state.initialMidpoint = null;
    this.state.previousMidpoint = null;
  }

  /**
   * Check if currently in a multi-touch gesture
   */
  isMultiTouch(): boolean {
    return this.state.primaryPointerId !== null && this.state.secondaryPointerId !== null;
  }

  /**
   * Check if multi-touch lock hysteresis is active (stays true until all fingers lift)
   */
  isMultiTouchLocked(): boolean {
    return this.multiTouchLock;
  }

  /**
   * Check if currently dragging (movement exceeds threshold)
   */
  isDragging(): boolean {
    if (!this.state.dragStartPos || !this.state.lastPrimaryPos) return false;
    
    const dx = this.state.lastPrimaryPos.x - this.state.dragStartPos.x;
    const dy = this.state.lastPrimaryPos.y - this.state.dragStartPos.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    
    return distance > DRAG_THRESHOLD;
  }

  /**
   * Get drag start position
   */
  getDragStartPosition(): { x: number; y: number } | null {
    return this.state.dragStartPos ? { ...this.state.dragStartPos } : null;
  }

  /**
   * Get current pointer position(s)
   */
  getCurrentPointers(): TouchPoint[] {
    return this.getActivePointers();
  }
}
