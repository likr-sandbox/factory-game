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
import { OVERLOAD_THRESHOLD, HIGH_LOAD_WARNING_RATIO } from "../sim/reliability";
import { SHADING_PALETTE, getMaterialColor } from "./palette";
import type { GameObjects } from "phaser";
type Graphics = GameObjects.Graphics;

// ============================================================================
// Constants
// ============================================================================

export const TILE_SIZE = 32;
export const BLOCKED_TICKS_THRESHOLD = 10;
export { HIGH_LOAD_WARNING_RATIO } from "../sim/reliability";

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
 */
export function computeBuildingAnimFrame(
  building: BuildingState,
  world: WorldState
): 0 | 1 {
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
      const tile = world.tiles[building.y]?.[building.x];
      if (!tile?.deposit || tile.deposit.remaining <= 0) {
        return 0;
      }
      return frameFromTick;
    }

    case "smelter":
    case "assembler": {
      const hasInputBuffer = Object.values(building.inputBuffer).some(
        (v) => (v ?? 0) > 0
      );
      if (building.craftProgress > 0 || hasInputBuffer) {
        return frameFromTick;
      }
      return 0;
    }

    case "recycler":
    case "sensor":
    case "hub":
      return frameFromTick;

    case "coal_generator":
      return (building.fuelTicksRemaining ?? 0) > 0 ? frameFromTick : 0;

    default:
      return 0;
  }
}

// ============================================================================
// Belt Item Position Calculation
// ============================================================================

/**
 * Compute the screen position { x, y, scale } for a belt item.
 */
export function computeBeltItemPosition(
  building: BuildingState,
  item: BeltItem,
  index: number,
  total: number,
  worldTick: number
): { x: number; y: number; scale: number } {
  const scale = 0.58;
  const slotSpacing = TILE_SIZE * 0.25;

  const baseX = building.x * TILE_SIZE + TILE_SIZE / 2;
  const baseY = building.y * TILE_SIZE + TILE_SIZE / 2;

  let offsetX = 0;
  let offsetY = 0;

  const positionInLine = index - (total - 1) / 2;

  switch (building.direction) {
    case "N":
      offsetY = positionInLine * slotSpacing;
      break;
    case "E":
      offsetX = -positionInLine * slotSpacing;
      break;
    case "S":
      offsetY = -positionInLine * slotSpacing;
      break;
    case "W":
      offsetX = positionInLine * slotSpacing;
      break;
  }

  const ticksSinceMove = Math.max(0, worldTick - item.movedAtTick);
  const interpolationFactor = Math.min(ticksSinceMove / BELT_MOVE_INTERVAL, 1);

  const moveDistance = TILE_SIZE * 0.15;
  switch (building.direction) {
    case "N":
      offsetY -= interpolationFactor * moveDistance; // N moves up (-Y in Phaser)
      break;
    case "E":
      offsetX += interpolationFactor * moveDistance;
      break;
    case "S":
      offsetY += interpolationFactor * moveDistance; // S moves down (+Y in Phaser)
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
  if (!building.faulted && building.load >= OVERLOAD_THRESHOLD * HIGH_LOAD_WARNING_RATIO) {
    return true;
  }
  return false;
}

// ============================================================================
// Differential Overlay Helpers
// ============================================================================

/**
 * Sync fault overlay for a building. Only draws if building.faulted is true.
 */
export function syncFaultOverlay(
  createGraphics: () => Graphics,
  faultOverlays: FaultOverlayMap,
  building: BuildingState,
  posX: number,
  posY: number,
  isHub: boolean,
  worldTick: number
): void {
  const key = building.id;

  // If not faulted, remove existing overlay and return
  if (!building.faulted) {
    const existing = faultOverlays.get(key);
    if (existing) {
      existing.destroy();
      faultOverlays.delete(key);
    }
    return;
  }

  let overlay = faultOverlays.get(key);

  if (!overlay) {
    overlay = createGraphics();
    faultOverlays.set(key, overlay);
  }

  overlay.x = posX;
  overlay.y = posY;
  overlay.setDepth(502);

  const blinkPhase = (worldTick % 60) < 30;
  if (!blinkPhase) {
    overlay.clear();
    return;
  }

  overlay.clear();

  const localY = isHub ? -TILE_SIZE : -TILE_SIZE / 2;
  const localX = 0;

  const amberColor = parseInt(SHADING_PALETTE.alertAmber.hex.substring(1), 16);
  const outlineColor = parseInt(SHADING_PALETTE.outline.hex.substring(1), 16);
  const whiteColor = 0xFFFFFF;

  overlay.fillStyle(amberColor, 1);
  overlay.lineStyle(2, outlineColor, 1);

  overlay.beginPath();
  overlay.moveTo(localX - 8, localY + 8);
  overlay.lineTo(localX + 8, localY + 8);
  overlay.lineTo(localX, localY - 8);
  overlay.closePath();
  overlay.fillPath();
  overlay.strokePath();

  overlay.fillStyle(whiteColor, 1);
  overlay.fillRect(localX - 2, localY - 2, 4, 6);
}

/**
 * Sync depleted overlay for a tile.
 */
export function syncDepletedOverlay(
  createGraphics: () => Graphics,
  depletedOverlays: DepletedOverlayMap,
  key: string,
  tileX: number,
  tileY: number,
  isDepleted: boolean
): void {
  if (!isDepleted) {
    const overlay = depletedOverlays.get(key);
    if (overlay) {
      overlay.destroy();
      depletedOverlays.delete(key);
    }
    return;
  }

  let overlay = depletedOverlays.get(key);

  if (!overlay) {
    overlay = createGraphics();
    depletedOverlays.set(key, overlay);
  }

  overlay.x = tileX * TILE_SIZE + TILE_SIZE / 2;
  overlay.y = tileY * TILE_SIZE + TILE_SIZE / 2;
  overlay.setDepth(500);

  overlay.clear();

  const redColor = parseInt(SHADING_PALETTE.alertRed.hex.substring(1), 16);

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
 */
export function syncBuildingStatusOverlay(
  createGraphics: () => Graphics,
  statusOverlays: StatusOverlayMap,
  building: BuildingState,
  posX: number,
  posY: number
): void {
  const shouldShow = shouldShowStatusOverlay(building);

  if (!shouldShow) {
    const overlay = statusOverlays.get(building.id);
    if (overlay) {
      overlay.destroy();
      statusOverlays.delete(building.id);
    }
    return;
  }

  let overlay = statusOverlays.get(building.id);

  if (!overlay) {
    overlay = createGraphics();
    statusOverlays.set(building.id, overlay);
  }

  overlay.x = posX;
  overlay.y = posY;
  overlay.setDepth(501);

  overlay.clear();

  const darkGrayColor = 0x333333;
  const greenColor = parseInt(SHADING_PALETTE.statusGreen.hex.substring(1), 16);
  const outlineColor = parseInt(SHADING_PALETTE.outline.hex.substring(1), 16);
  const amberColor = parseInt(SHADING_PALETTE.alertAmber.hex.substring(1), 16);

  if (building.craftProgress > 0 && building.recipeId) {
    const recipe = RECIPE_CATALOG[building.recipeId];
    if (recipe) {
      const progressBarWidth = 24;
      const progressBarHeight = 4;
      const progressRatio = Math.min(building.craftProgress / recipe.craftTicks, 1);

      overlay.fillStyle(darkGrayColor, 1);
      overlay.fillRect(-progressBarWidth / 2, -10, progressBarWidth, progressBarHeight);

      overlay.fillStyle(greenColor, 1);
      overlay.fillRect(
        -progressBarWidth / 2,
        -10,
        progressBarWidth * progressRatio,
        progressBarHeight
      );

      overlay.lineStyle(1, outlineColor, 1);
      overlay.strokeRect(-progressBarWidth / 2, -10, progressBarWidth, progressBarHeight);
    }
  }

  let indicatorMaterial: MaterialId | undefined;
  if (building.recipeId) {
    const recipe = RECIPE_CATALOG[building.recipeId];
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

    overlay.fillStyle(materialColor, 1);
    overlay.fillCircle(8, -6, 3);
    overlay.lineStyle(1, outlineColor, 1);
    overlay.strokeCircle(8, -6, 3);
  }

  if (building.blockedTicks >= BLOCKED_TICKS_THRESHOLD) {
    overlay.fillStyle(amberColor, 1);
    overlay.fillCircle(-8, -6, 3);
    overlay.lineStyle(1, outlineColor, 1);
    overlay.strokeCircle(-8, -6, 3);
  }

  if (!building.faulted && building.load >= OVERLOAD_THRESHOLD * HIGH_LOAD_WARNING_RATIO) {
    const warningBarWidth = 24;
    const warningBarHeight = 3;
    const loadRatio = Math.min(building.load / OVERLOAD_THRESHOLD, 1);

    overlay.fillStyle(darkGrayColor, 1);
    overlay.fillRect(-warningBarWidth / 2, 8, warningBarWidth, warningBarHeight);

    overlay.fillStyle(amberColor, 1);
    overlay.fillRect(
      -warningBarWidth / 2,
      8,
      warningBarWidth * loadRatio,
      warningBarHeight
    );

    overlay.lineStyle(1, outlineColor, 1);
    overlay.strokeRect(-warningBarWidth / 2, 8, warningBarWidth, warningBarHeight);
  }
}

/**
 * Sync item shadow for a belt item.
 */
export function syncItemShadow(
  createGraphics: () => Graphics,
  itemShadows: ItemShadowMap,
  shadowKey: string,
  x: number,
  y: number,
  scale: number,
  depth: number
): void {
  let shadow = itemShadows.get(shadowKey);

  if (!shadow) {
    shadow = createGraphics();
    itemShadows.set(shadowKey, shadow);
  }

  shadow.x = x;
  shadow.y = y;
  shadow.setDepth(depth);

  shadow.clear();

  const shadowColor = parseInt(SHADING_PALETTE.dropShadow.hex.substring(1), 16);

  const ellipseRadiusX = 6 * scale;
  const ellipseRadiusY = 3 * scale;

  shadow.fillStyle(shadowColor, 1);
  shadow.fillEllipse(0, 2, ellipseRadiusX * 2, ellipseRadiusY * 2);
}
