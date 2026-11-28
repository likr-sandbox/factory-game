/**
 * Status Renderer - Animation frame calculation, belt item positioning,
 * and differential overlay drawing helpers for FactoryScene.syncWorld.
 *
 * All drawing operations use local coordinates (0, 0) based after setting
 * overlay.x/overlay.y to world coordinates.
 */

import type { BuildingState, WorldState, MaterialId, BeltItem } from "../sim/types";
import { BELT_MOVE_INTERVAL } from "../sim/catalog";
import { RECIPE_CATALOG } from "../sim/catalog";
import { SHADING_PALETTE, getMaterialColor } from "./palette";
import type { GameObjects } from "phaser";
type Graphics = GameObjects.Graphics;

// ============================================================================
// Constants
// ============================================================================

export const TILE_SIZE = 32;
export const BLOCKED_TICKS_THRESHOLD = 10;

// ============================================================================
// Overlay Map Types
// ============================================================================

export type FaultOverlayMap = Map<string, Graphics>;
export type DepletedOverlayMap = Map<string, Graphics>;
export type StatusOverlayMap = Map<string, Graphics>;
export type ItemShadowMap = Map<string, Graphics>;

// ============================================================================
// Animation Frame Calculation
// ============================================================================

/**
 * Compute the animation frame (0 or 1) for a building based on its state and world tick.
 *
 * Rules:
 * - If building.faulted is true, always return 0.
 * - Belt/underground_belt/splitter/filter_splitter: Math.floor(world.tick / 5) % 2
 * - Miner: Only animate if tile has deposit with remaining > 0
 * - Smelter/assembler: Only animate if craftProgress > 0 or inputBuffer has items
 * - Recycler/sensor/hub: Always animate with world.tick
 */
export function computeBuildingAnimFrame(
  building: BuildingState,
  world: WorldState
): 0 | 1 {
  // Faulted buildings always show frame 0
  if (building.faulted) {
    return 0;
  }

  const frameFromTick = Math.floor(world.tick / 5) % 2 as 0 | 1;

  switch (building.type) {
    case "belt":
    case "underground_belt":
    case "splitter":
    case "filter_splitter":
      return frameFromTick;

    case "miner": {
      // IMPORTANT: Use world.tiles[building.y]?.[building.x] (NOT reversed!)
      const tile = world.tiles[building.y]?.[building.x];
      if (!tile?.deposit || tile.deposit.remaining <= 0) {
        return 0; // Depleted or no deposit
      }
      return frameFromTick;
    }

    case "smelter":
    case "assembler": {
      // Animate only if actively crafting or has input buffer items
      const hasInputBuffer = Object.values(building.inputBuffer).some(
        (v) => (v ?? 0) > 0
      );
      if (building.craftProgress > 0 || hasInputBuffer) {
        return frameFromTick;
      }
      return 0; // Idle/waiting
    }

    case "recycler":
    case "sensor":
    case "hub":
      return frameFromTick;

    default:
      // Should not reach here with exhaustive BuildingType
      return 0;
  }
}

// ============================================================================
// Belt Item Position Calculation
// ============================================================================

/**
 * Compute the screen position { x, y, scale } for a belt item.
 *
 * @param building - The belt building containing the item
 * @param item - The belt item to position
 * @param index - Index of the item in the building's beltItems array
 * @param total - Total number of belt items in this building
 * @param worldTick - Current world tick for interpolation
 * @returns Position object with x, y, scale
 */
export function computeBeltItemPosition(
  building: BuildingState,
  item: BeltItem,
  index: number,
  total: number,
  worldTick: number
): { x: number; y: number; scale: number } {
  // Fixed scale for belt items (~18.5px at 32px tile size)
  const scale = 0.58;

  // Calculate slot spacing along the belt direction
  const slotSpacing = TILE_SIZE * 0.9; // ~90% of tile size for nice spacing

  // Base position at tile center
  const baseX = building.x * TILE_SIZE + TILE_SIZE / 2;
  const baseY = building.y * TILE_SIZE + TILE_SIZE / 2;

  // Direction-based offset calculation
  let offsetX = 0;
  let offsetY = 0;

  // Distribute items along the direction axis
  const positionInLine = index - (total - 1) / 2; // Center items around 0

  switch (building.direction) {
    case "N":
      offsetY = positionInLine * slotSpacing;
      break;
    case "E":
      offsetX = positionInLine * slotSpacing;
      break;
    case "S":
      offsetY = positionInLine * slotSpacing;
      break;
    case "W":
      offsetX = positionInLine * slotSpacing;
      break;
  }

  // Interpolation offset based on movement progress within BELT_MOVE_INTERVAL
  const ticksSinceMove = worldTick - item.movedAtTick;
  const interpolationFactor = Math.min(ticksSinceMove / BELT_MOVE_INTERVAL, 1);

  // Apply interpolation based on direction (items move forward along direction)
  const moveDistance = slotSpacing * 0.3; // Partial movement between slots
  switch (building.direction) {
    case "N":
      offsetY += interpolationFactor * moveDistance;
      break;
    case "E":
      offsetX += interpolationFactor * moveDistance;
      break;
    case "S":
      offsetY -= interpolationFactor * moveDistance;
      break;
    case "W":
      offsetX -= interpolationFactor * moveDistance;
      break;
  }

  return {
    x: baseX + offsetX,
    y: baseY + offsetY,
    scale,
  };
}

// ============================================================================
// Status Overlay Visibility Check
// ============================================================================

/**
 * Determine if a status overlay should be shown for a building.
 *
 * Returns true if any of:
 * - building.recipeId is defined
 * - building.filterMaterial is defined
 * - building.craftProgress > 0
 * - building.blockedTicks >= BLOCKED_TICKS_THRESHOLD
 */
export function shouldShowStatusOverlay(building: BuildingState): boolean {
  if (building.recipeId !== undefined) {
    return true;
  }
  if (building.filterMaterial !== undefined) {
    return true;
  }
  if (building.craftProgress > 0) {
    return true;
  }
  if (building.blockedTicks >= BLOCKED_TICKS_THRESHOLD) {
    return true;
  }
  return false;
}

// ============================================================================
// Differential Overlay Helpers
// ============================================================================

/**
 * Sync fault overlay for a building.
 * Draws warning icon at local coordinate (0, isHub ? -TILE_SIZE : -TILE_SIZE / 2).
 *
 * @param graphics - The Phaser Graphics object to draw on
 * @param faultOverlays - Map tracking fault overlays by building key
 * @param building - The building state
 * @param posX - World X position for overlay.x
 * @param posY - World Y position for overlay.y
 * @param isHub - Whether this is a hub building (affects vertical offset)
 * @param worldTick - Current tick for blink effect
 */
export function syncFaultOverlay(
  graphics: Graphics,
  faultOverlays: FaultOverlayMap,
  building: BuildingState,
  posX: number,
  posY: number,
  isHub: boolean,
  worldTick: number
): void {
  const key = building.id;
  let overlay = faultOverlays.get(key);

  // Create overlay if it doesn't exist
  if (!overlay) {
    overlay = graphics.scene.add.graphics();
    faultOverlays.set(key, overlay);
  }

  // Set world position
  overlay.x = posX;
  overlay.y = posY;

  // Calculate blink visibility (50% duty cycle, 60 tick period)
  const blinkPhase = (worldTick % 60) < 30;
  if (!blinkPhase) {
    // Hidden during off phase
    overlay.clear();
    return;
  }

  // Clear and redraw at local coordinates
  overlay.clear();

  // Local coordinate origin is (0, 0), draw warning icon above building
  const localY = isHub ? -TILE_SIZE : -TILE_SIZE / 2;
  const localX = 0;

  // Parse hex color to Phaser format (0xRRGGBB)
  const amberColor = parseInt(SHADING_PALETTE.alertAmber.hex.substring(1), 16);
  const outlineColor = parseInt(SHADING_PALETTE.outline.hex.substring(1), 16);
  const whiteColor = 0xFFFFFF;

  // Draw warning triangle (exclamation mark style)
  overlay.fillStyle(amberColor, 1);
  overlay.lineStyle(2, outlineColor, 1);

  // Triangle base
  overlay.beginPath();
  overlay.moveTo(localX - 8, localY + 8);
  overlay.lineTo(localX + 8, localY + 8);
  overlay.lineTo(localX, localY - 8);
  overlay.closePath();
  overlay.fillPath();
  overlay.strokePath();

  // Exclamation mark (vertical bar)
  overlay.fillStyle(whiteColor, 1);
  overlay.fillRect(localX - 2, localY - 2, 4, 6);
}

/**
 * Sync depleted overlay for a tile.
 * Draws red X at local coordinate (0, 0) center.
 *
 * @param graphics - The Phaser Graphics object to draw on
 * @param depletedOverlays - Map tracking depleted overlays by tile key
 * @param key - Unique key for the overlay
 * @param tileX - Tile X coordinate
 * @param tileY - Tile Y coordinate
 * @param isDepleted - Whether the deposit is depleted (false removes overlay)
 */
export function syncDepletedOverlay(
  graphics: Graphics,
  depletedOverlays: DepletedOverlayMap,
  key: string,
  tileX: number,
  tileY: number,
  isDepleted: boolean
): void {
  if (!isDepleted) {
    // Remove overlay if not depleted
    const overlay = depletedOverlays.get(key);
    if (overlay) {
      overlay.destroy();
      depletedOverlays.delete(key);
    }
    return;
  }

  let overlay = depletedOverlays.get(key);

  // Create overlay if it doesn't exist
  if (!overlay) {
    overlay = graphics.scene.add.graphics();
    depletedOverlays.set(key, overlay);
  }

  // Set world position (tile center)
  overlay.x = tileX * TILE_SIZE + TILE_SIZE / 2;
  overlay.y = tileY * TILE_SIZE + TILE_SIZE / 2;

  // Clear and redraw at local coordinates
  overlay.clear();

  // Parse hex color to Phaser format
  const redColor = parseInt(SHADING_PALETTE.alertRed.hex.substring(1), 16);

  // Draw red X at local coordinate (0, 0)
  overlay.lineStyle(3, redColor, 1);

  overlay.beginPath();
  overlay.moveTo(-6, -6);
  overlay.lineTo(6, 6);
  overlay.moveTo(6, -6);
  overlay.lineTo(-6, 6);
  overlay.strokePath();
}

/**
 * Sync status overlay for a building.
 * Shows recipe progress bar, material color indicator, and blocked amber indicator.
 *
 * @param graphics - The Phaser Graphics object to draw on
 * @param statusOverlays - Map tracking status overlays by building key
 * @param building - The building state
 * @param posX - World X position for overlay.x
 * @param posY - World Y position for overlay.y
 */
export function syncBuildingStatusOverlay(
  graphics: Graphics,
  statusOverlays: StatusOverlayMap,
  building: BuildingState,
  posX: number,
  posY: number
): void {
  const shouldShow = shouldShowStatusOverlay(building);

  if (!shouldShow) {
    // Remove overlay if should not show
    const overlay = statusOverlays.get(building.id);
    if (overlay) {
      overlay.destroy();
      statusOverlays.delete(building.id);
    }
    return;
  }

  let overlay = statusOverlays.get(building.id);

  // Create overlay if it doesn't exist
  if (!overlay) {
    overlay = graphics.scene.add.graphics();
    statusOverlays.set(building.id, overlay);
  }

  // Set world position
  overlay.x = posX;
  overlay.y = posY;

  // Clear and redraw at local coordinates
  overlay.clear();

  // Parse colors to Phaser format
  const darkGrayColor = 0x333333;
  const greenColor = parseInt(SHADING_PALETTE.statusGreen.hex.substring(1), 16);
  const outlineColor = parseInt(SHADING_PALETTE.outline.hex.substring(1), 16);
  const amberColor = parseInt(SHADING_PALETTE.alertAmber.hex.substring(1), 16);

  // Draw progress bar if craftProgress > 0 and recipe exists
  if (building.craftProgress > 0 && building.recipeId) {
    const recipe = RECIPE_CATALOG[building.recipeId];
    if (recipe) {
      const progressBarWidth = 24;
      const progressBarHeight = 4;
      const progressRatio = Math.min(building.craftProgress / recipe.craftTicks, 1);

      // Background at local (0, -10)
      overlay.fillStyle(darkGrayColor, 1);
      overlay.fillRect(-progressBarWidth / 2, -10, progressBarWidth, progressBarHeight);

      // Progress fill
      overlay.fillStyle(greenColor, 1);
      overlay.fillRect(
        -progressBarWidth / 2,
        -10,
        progressBarWidth * progressRatio,
        progressBarHeight
      );

      // Outline
      overlay.lineStyle(1, outlineColor, 1);
      overlay.strokeRect(-progressBarWidth / 2, -10, progressBarWidth, progressBarHeight);
    }
  }

  // Draw material color indicator (recipe or filter)
  let indicatorMaterial: MaterialId | undefined;
  if (building.recipeId) {
    const recipe = RECIPE_CATALOG[building.recipeId];
    // Use first output material as indicator
    const outputs = Object.keys(recipe?.outputs ?? {});
    if (outputs.length > 0) {
      indicatorMaterial = outputs[0] as MaterialId;
    }
  } else if (building.filterMaterial) {
    indicatorMaterial = building.filterMaterial;
  }

  if (indicatorMaterial) {
    const colorEntry = getMaterialColor(indicatorMaterial);
    const materialColor = parseInt(colorEntry.hex.substring(1), 16);
    
    // Draw material indicator circle at local (8, -6)
    overlay.fillStyle(materialColor, 1);
    overlay.fillCircle(8, -6, 3);
    overlay.lineStyle(1, outlineColor, 1);
    overlay.strokeCircle(8, -6, 3);
  }

  // Draw amber blocked indicator if blockedTicks >= threshold
  if (building.blockedTicks >= BLOCKED_TICKS_THRESHOLD) {
    // Draw blocked indicator circle at local (-8, -6)
    overlay.fillStyle(amberColor, 1);
    overlay.fillCircle(-8, -6, 3);
    overlay.lineStyle(1, outlineColor, 1);
    overlay.strokeCircle(-8, -6, 3);
  }
}

/**
 * Sync item shadow for a belt item.
 * Draws drop shadow at local coordinate (0, 0) base.
 *
 * @param graphics - The Phaser Graphics object to draw on
 * @param itemShadows - Map tracking item shadows by shadow key
 * @param shadowKey - Unique key for the shadow (${building.id}_item_${index})
 * @param x - World X position for shadow.x
 * @param y - World Y position for shadow.y
 * @param scale - Scale factor for the shadow
 * @param depth - Depth offset (not used in simple implementation)
 */
export function syncItemShadow(
  graphics: Graphics,
  itemShadows: ItemShadowMap,
  shadowKey: string,
  x: number,
  y: number,
  scale: number,
  depth: number
): void {
  let shadow = itemShadows.get(shadowKey);

  // Create shadow if it doesn't exist
  if (!shadow) {
    shadow = graphics.scene.add.graphics();
    itemShadows.set(shadowKey, shadow);
  }

  // Set world position
  shadow.x = x;
  shadow.y = y;

  // Clear and redraw at local coordinates
  shadow.clear();

  // Parse shadow color to Phaser format
  const shadowColor = parseInt(SHADING_PALETTE.dropShadow.hex.substring(1), 16);

  // Draw elliptical drop shadow at local (0, 0)
  const ellipseRadiusX = 6 * scale;
  const ellipseRadiusY = 3 * scale;

  shadow.fillStyle(shadowColor, 1);
  shadow.fillEllipse(0, 2, ellipseRadiusX * 2, ellipseRadiusY * 2);
}
