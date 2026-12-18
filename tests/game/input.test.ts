import { describe, it, expect, beforeEach } from "vitest";
import { createWorld } from "../../src/sim/world";
import { isHubTile } from "../../src/sim/world";
import { placeBuilding } from "../../src/sim/actions";
import type { WorldState } from "../../src/sim/types";
import {
  createInputState, rotateDirection, rotateCounterClockwise, rotateBuildingAt, handleTileClick,
  startBeltDrag, endBeltDrag, cancelBeltDrag, applyRecipe, repairBuilding,
  canPlaceBuildingAt, getPlacementStatus, computeBeltPreviewPath,
  flipCornerFirst, eyedropAt, demolishDragStart, demolishDragEnd, cancelDemolishDrag, computeDemolishRect,
  getSelectedVariant, setSelectedVariant, getSelectedOutputSplit, setSelectedOutputSplit,
} from "../../src/game/input";

describe("Input Controller", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); });

  describe("createInputState", () => {
    it("should create default input state", () => {
      const s = createInputState();
      expect(s).toMatchObject({ mode: "place", selectedBuilding: "belt", direction: "E", selectedRecipe: "iron_plate", isDraggingBelt: false, touchDragEnabled: false });
    });

    it("resets touchDragEnabled on cancelBeltDrag and cancelDemolishDrag", () => {
      const s = createInputState();
      s.touchDragEnabled = true;
      cancelBeltDrag(s);
      expect(s.touchDragEnabled).toBe(false);

      s.touchDragEnabled = true;
      demolishDragStart(s, 2, 2);
      cancelDemolishDrag(s);
      expect(s.touchDragEnabled).toBe(false);
      expect(s.isDraggingDemolish).toBe(false);
    });
  });

  describe("rotateDirection & rotateCounterClockwise", () => {
    it("should rotate N->E->S->W->N", () => {
      expect(rotateDirection("N")).toBe("E");
      expect(rotateDirection("E")).toBe("S");
      expect(rotateDirection("S")).toBe("W");
      expect(rotateDirection("W")).toBe("N");
    });

    it("should rotate counter-clockwise N->W->S->E->N", () => {
      expect(rotateCounterClockwise("N")).toBe("W");
      expect(rotateCounterClockwise("W")).toBe("S");
      expect(rotateCounterClockwise("S")).toBe("E");
      expect(rotateCounterClockwise("E")).toBe("N");
    });
  });

  describe("handleTileClick - placement", () => {
    it("should place a belt on grass tile", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "belt"; s.direction = "E";
      const r = handleTileClick(world, s, 10, 10);
      expect(r.success).toBe(true);
      const t = world.tiles[10]![10]!;
      expect(t.buildingId).toBeDefined();
      expect(world.buildings[t.buildingId!]!.type).toBe("belt");
    });

    it("should place a miner on deposit tile", () => {
      let dx = -1, dy = -1;
      for (let y = 0; y < world.height && dx < 0; y++) {
        const row = world.tiles[y]!;
        for (let x = 0; x < world.width; x++) {
          if (row[x]!.deposit?.material === "iron_ore" && !isHubTile(world, x, y)) { dx = x; dy = y; break; }
        }
      }
      if (dx >= 0) {
        const s = createInputState(); s.mode = "place"; s.selectedBuilding = "miner";
        const r = handleTileClick(world, s, dx, dy);
        expect(r.success).toBe(true);
        expect(world.buildings[world.tiles[dy]![dx]!.buildingId!]!.type).toBe("miner");
      }
    });

    it("should fail to place on hub tile", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "belt";
      const r = handleTileClick(world, s, world.hubOrigin.x, world.hubOrigin.y);
      expect(r.success).toBe(false);
    });

    it("should place a filter_splitter with filterMaterial when selectedFilter is set", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "filter_splitter"; s.direction = "E";
      s.selectedFilter = "iron_plate";
      world.unlockedTechs.push("filter_splitter");
      const r = handleTileClick(world, s, 10, 10);
      expect(r.success).toBe(true);
      const t = world.tiles[10]![10]!;
      expect(t.buildingId).toBeDefined();
      const building = world.buildings[t.buildingId!]!;
      expect(building.type).toBe("filter_splitter");
      expect(building.filterMaterial).toBe("iron_plate");
    });

    it("should place a filter_splitter without filterMaterial when selectedFilter is null", () => {
      const freshWorld = createWorld(123);
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "filter_splitter"; s.direction = "E";
      s.selectedFilter = null;
      freshWorld.unlockedTechs.push("filter_splitter");
      const r = handleTileClick(freshWorld, s, 10, 10);
      expect(r.success).toBe(true);
      const t = freshWorld.tiles[10]![10]!;
      expect(t.buildingId).toBeDefined();
      const building = freshWorld.buildings[t.buildingId!]!;
      expect(building.type).toBe("filter_splitter");
      expect(building.filterMaterial).toBeUndefined();
    });

    it("should place underground_belt, recycler, and sensor buildings", () => {
      world.unlockedTechs.push("underground_belt", "recycler", "sensor");
      const s1 = createInputState(); s1.mode = "place"; s1.selectedBuilding = "underground_belt";
      const r1 = handleTileClick(world, s1, 12, 12);
      expect(r1.success).toBe(true);
      expect(world.buildings[world.tiles[12]![12]!.buildingId!]!.type).toBe("underground_belt");

      const s2 = createInputState(); s2.mode = "place"; s2.selectedBuilding = "recycler";
      const r2 = handleTileClick(world, s2, 13, 13);
      expect(r2.success).toBe(true);
      expect(world.buildings[world.tiles[13]![13]!.buildingId!]!.type).toBe("recycler");

      const s3 = createInputState(); s3.mode = "place"; s3.selectedBuilding = "sensor";
      const r3 = handleTileClick(world, s3, 14, 14);
      expect(r3.success).toBe(true);
      expect(world.buildings[world.tiles[14]![14]!.buildingId!]!.type).toBe("sensor");

      const s4 = createInputState(); s4.mode = "place"; s4.selectedBuilding = "coal_generator";
      const r4 = handleTileClick(world, s4, 15, 14);
      expect(r4.success).toBe(true);
      expect(world.buildings[world.tiles[14]![15]!.buildingId!]!.type).toBe("coal_generator");
    });

    it("should auto-infer undergroundMode for manual underground_belt placement", () => {
      world.unlockedTechs.push("underground_belt");
      for (let x = 10; x <= 25; x++) {
        world.tiles[10]![x]!.terrain = "grass";
        world.tiles[10]![x]!.deposit = null;
      }

      // 1) Initial underground_belt defaults to "in"
      const s = createInputState();
      s.mode = "place";
      s.selectedBuilding = "underground_belt";
      s.direction = "E";
      expect(handleTileClick(world, s, 10, 10).success).toBe(true);
      expect(world.buildings[world.tiles[10]![10]!.buildingId!]!.undergroundMode).toBe("in");

      // Place intermediate smelter and rock tile between (10,10) and (14,10)
      const sm = createInputState();
      sm.mode = "place";
      sm.selectedBuilding = "smelter";
      sm.selectedRecipe = "iron_plate";
      expect(handleTileClick(world, sm, 11, 10).success).toBe(true);
      world.tiles[10]![12]!.terrain = "rock";

      // 2) Placed 4 tiles ahead of unpaired "in" across obstacles -> infers "out"
      expect(handleTileClick(world, s, 14, 10).success).toBe(true);
      expect(world.buildings[world.tiles[10]![14]!.buildingId!]!.undergroundMode).toBe("out");

      // 3) Placed after an already-paired "out" -> infers "in"
      expect(handleTileClick(world, s, 16, 10).success).toBe(true);
      expect(world.buildings[world.tiles[10]![16]!.buildingId!]!.undergroundMode).toBe("in");

      // 4) Placed > 4 tiles ahead (step = 5 from (16,10) -> (21,10)) -> infers "in"
      expect(handleTileClick(world, s, 21, 10).success).toBe(true);
      expect(world.buildings[world.tiles[10]![21]!.buildingId!]!.undergroundMode).toBe("in");

      // 5) Placed 1 tile ahead of unpaired "in" at (21,10) -> infers "out"
      expect(handleTileClick(world, s, 22, 10).success).toBe(true);
      expect(world.buildings[world.tiles[10]![22]!.buildingId!]!.undergroundMode).toBe("out");
    });

    it("should return TECH_LOCKED error when placing filter_splitter without unlocked tech", () => {
      const freshWorld = createWorld(456);
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "filter_splitter"; s.direction = "E";
      const r = handleTileClick(freshWorld, s, 10, 10);
      expect(r.success).toBe(false);
      if (!r.success) {
        expect(r.error.code).toBe("TECH_LOCKED");
      }
    });
  });

  describe("handleTileClick - demolition", () => {
    it("should remove building in demolish mode", () => {
      world = createWorld(42);
      const ps = createInputState(); ps.mode = "place"; ps.selectedBuilding = "belt";
      handleTileClick(world, ps, 5, 5);
      expect(world.tiles[5]![5]!.buildingId).toBeDefined();
      const ds = createInputState(); ds.mode = "demolish";
      const r = handleTileClick(world, ds, 5, 5);
      expect(r.success).toBe(true);
      expect(world.tiles[5]![5]!.buildingId).toBeNull();
    });
  });

  describe("handleTileClick - inspection", () => {
    it("should set inspected coordinate in inspect mode", () => {
      const s = createInputState(); s.mode = "inspect";
      handleTileClick(world, s, 15, 20);
      expect(s.inspectedCoord).toEqual({ x: 15, y: 20 });
    });
  });

  describe("handleTileClick - pan mode", () => {
    it("should set inspectedCoord when clicking on a tile with a building in pan mode", () => {
      world = createWorld(42);
      const ps = createInputState(); ps.mode = "place"; ps.selectedBuilding = "belt";
      handleTileClick(world, ps, 10, 10); // Place a building
      
      const s = createInputState(); s.mode = "pan";
      const r = handleTileClick(world, s, 10, 10);
      expect(r.success).toBe(true);
      expect(s.inspectedCoord).toEqual({ x: 10, y: 10 });
    });

    it("should clear inspectedCoord when clicking on an empty tile in pan mode", () => {
      world = createWorld(42);
      const s = createInputState(); s.mode = "pan"; s.inspectedCoord = { x: 5, y: 5 };
      const r = handleTileClick(world, s, 20, 20);
      expect(r.success).toBe(true);
      expect(s.inspectedCoord).toBeNull();
    });

    it("should return success with worldTick when clicking empty ground in pan mode", () => {
      world = createWorld(42);
      const s = createInputState(); s.mode = "pan";
      const r = handleTileClick(world, s, 25, 30);
      expect(r.success).toBe(true);
      if (r.success) {
        expect(r.worldTick).toBe(world.tick);
      }
    });
  });

  describe("cancelBeltDrag", () => {
    it("should cancel an active belt drag", () => {
      const s = createInputState();
      startBeltDrag(s, 10, 10);
      expect(s.isDraggingBelt).toBe(true);
      expect(s.dragStartX).toBe(10);
      expect(s.dragStartY).toBe(10);
      
      cancelBeltDrag(s);
      expect(s.isDraggingBelt).toBe(false);
      expect(s.dragStartX).toBeNull();
      expect(s.dragStartY).toBeNull();
    });

    it("should handle canceling when no drag is active", () => {
      const s = createInputState();
      expect(s.isDraggingBelt).toBe(false);
      
      cancelBeltDrag(s);
      expect(s.isDraggingBelt).toBe(false);
      expect(s.dragStartX).toBeNull();
      expect(s.dragStartY).toBeNull();
    });
  });

  describe("Belt drag (L-shaped line)", () => {
    it("should place L-shaped belt line from drag", () => {
      world = createWorld(42);
      const s = createInputState();
      startBeltDrag(s, 10, 10);
      const r = endBeltDrag(world, s, 10, 15);
      expect(r.success).toBe(true);
      for (let y = 10; y <= 15; y++) {
        const t = world.tiles[y]![10]!;
        expect(t.buildingId).toBeDefined();
        expect(world.buildings[t.buildingId!]!.type).toBe("belt");
      }
    });

    it("should place horizontal then vertical L-shape", () => {
      world = createWorld(42);
      const s = createInputState();
      startBeltDrag(s, 5, 5);
      const r = endBeltDrag(world, s, 10, 5);
      expect(r.success).toBe(true);
      for (let x = 5; x <= 10; x++) {
        const t = world.tiles[5]![x]!;
        expect(t.buildingId).toBeDefined();
        expect(world.buildings[t.buildingId!]!.type).toBe("belt");
      }
    });

    it("should respect state.direction for single-tile belt drag", () => {
      world = createWorld(42);
      const s = createInputState();
      s.direction = "N";
      startBeltDrag(s, 7, 7);
      const r = endBeltDrag(world, s, 7, 7);
      expect(r.success).toBe(true);
      const b = world.buildings[world.tiles[7]![7]!.buildingId!]!;
      expect(b.type).toBe("belt");
      expect(b.direction).toBe("N");
      expect(s.isDraggingBelt).toBe(false);
    });
  });

  describe("rotateBuildingAt - hub guard", () => {
    it("should not rotate building on hub tile", () => {
      const r = rotateBuildingAt(world, world.hubOrigin.x, world.hubOrigin.y);
      expect(r.success).toBe(false);
    });

    it("should rotate a placed building", () => {
      world = createWorld(42);
      const ps = createInputState(); ps.mode = "place"; ps.selectedBuilding = "belt"; ps.direction = "N";
      handleTileClick(world, ps, 8, 8);
      const b = world.buildings[world.tiles[8]![8]!.buildingId!]!;
      const initialDir = b.direction;
      const r = rotateBuildingAt(world, 8, 8);
      expect(r.success).toBe(true);
      expect(b.direction).toBe(rotateDirection(initialDir));
    });

    it("should not rotate hub building", () => {
      const r = rotateBuildingAt(world, world.hubOrigin.x, world.hubOrigin.y);
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.code).toBe("HUB_PROTECTED");
    });

    it("should return NO_BUILDING and OUT_OF_BOUNDS via actions.ts rotateBuilding", () => {
      const emptyRes = rotateBuildingAt(world, 10, 10);
      expect(emptyRes.success).toBe(false);
      if (!emptyRes.success) expect(emptyRes.error.code).toBe("NO_BUILDING");

      const oobRes = rotateBuildingAt(world, -1, 10);
      expect(oobRes.success).toBe(false);
      if (!oobRes.success) expect(oobRes.error.code).toBe("OUT_OF_BOUNDS");
    });
  });

  describe("applyRecipe", () => {
    it("should set recipe on smelter", () => {
      world = createWorld(42);
      const ps = createInputState(); ps.mode = "place"; ps.selectedBuilding = "smelter"; ps.selectedRecipe = "iron_plate";
      handleTileClick(world, ps, 12, 12);
      const b = world.buildings[world.tiles[12]![12]!.buildingId!]!;
      expect(b.recipeId).toBe("iron_plate");
      const r = applyRecipe(world, 12, 12, "copper_plate");
      expect(r.success).toBe(true);
      expect(b.recipeId).toBe("copper_plate");
    });
  });

  describe("repairBuilding", () => {
    it("should repair a faulted building", () => {
      world = createWorld(42);
      const ps = createInputState(); ps.mode = "place"; ps.selectedBuilding = "smelter"; ps.selectedRecipe = "iron_plate";
      handleTileClick(world, ps, 14, 14);
      const b = world.buildings[world.tiles[14]![14]!.buildingId!]!;
      b.faulted = true;
      const r = repairBuilding(world, 14, 14);
      expect(r.success).toBe(true);
      expect(b.faulted).toBe(false);
    });
  });

  describe("handleTileClick - auto recipe application", () => {
    it("should auto-apply iron_plate default recipe when placing smelter with null selectedRecipe", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "smelter"; s.selectedRecipe = null;
      const r = handleTileClick(world, s, 10, 10);
      expect(r.success).toBe(true);
      const t = world.tiles[10]![10]!;
      const building = world.buildings[t.buildingId!]!;
      expect(building.type).toBe("smelter");
      expect(building.recipeId).toBe("iron_plate");
    });

    it("should auto-apply iron_gear default recipe when placing assembler with null selectedRecipe", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "assembler"; s.selectedRecipe = null;
      const r = handleTileClick(world, s, 10, 10);
      expect(r.success).toBe(true);
      const t = world.tiles[10]![10]!;
      const building = world.buildings[t.buildingId!]!;
      expect(building.type).toBe("assembler");
      expect(building.recipeId).toBe("iron_gear");
    });

    it("should auto-apply iron_plate when placing smelter with mismatched assembler recipe selected", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "smelter"; s.selectedRecipe = "iron_gear";
      const r = handleTileClick(world, s, 10, 10);
      expect(r.success).toBe(true);
      const t = world.tiles[10]![10]!;
      const building = world.buildings[t.buildingId!]!;
      expect(building.type).toBe("smelter");
      expect(building.recipeId).toBe("iron_plate"); // Auto-corrected to smelter default
    });

    it("should auto-apply iron_gear when placing assembler with mismatched smelter recipe selected", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "assembler"; s.selectedRecipe = "iron_plate";
      const r = handleTileClick(world, s, 10, 10);
      expect(r.success).toBe(true);
      const t = world.tiles[10]![10]!;
      const building = world.buildings[t.buildingId!]!;
      expect(building.type).toBe("assembler");
      expect(building.recipeId).toBe("iron_gear"); // Auto-corrected to assembler default
    });

    it("should use matching unlocked recipe when selectedRecipe matches building type", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "smelter"; s.selectedRecipe = "copper_plate";
      const r = handleTileClick(world, s, 10, 10);
      expect(r.success).toBe(true);
      const t = world.tiles[10]![10]!;
      const building = world.buildings[t.buildingId!]!;
      expect(building.type).toBe("smelter");
      expect(building.recipeId).toBe("copper_plate"); // Used selected recipe since it matches
    });

    it("should auto-apply default when selectedRecipe is for wrong building type even if unlocked", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "assembler"; s.selectedRecipe = "copper_plate";
      const r = handleTileClick(world, s, 10, 10);
      expect(r.success).toBe(true);
      const t = world.tiles[10]![10]!;
      const building = world.buildings[t.buildingId!]!;
      expect(building.type).toBe("assembler");
      expect(building.recipeId).toBe("iron_gear"); // Auto-corrected since copper_plate is for smelter
    });
  });
});

describe("canPlaceBuildingAt", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); });

  describe("bounds validation", () => {
    it("should reject placement out of bounds", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "belt";
      const r = canPlaceBuildingAt(world, s, -1, 10);
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.code).toBe("OUT_OF_BOUNDS");
    });

    it("should accept valid in-bounds coordinates", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "belt";
      const r = canPlaceBuildingAt(world, s, 10, 10);
      expect(r.success).toBe(true);
    });
  });

  describe("terrain validation", () => {
    it("should reject placement on water", () => {
      // Find a water tile
      let wx = -1, wy = -1;
      for (let y = 0; y < world.height && wx < 0; y++) {
        const row = world.tiles[y]!;
        for (let x = 0; x < world.width; x++) {
          if (row[x]!.terrain === "water" && !isHubTile(world, x, y)) { wx = x; wy = y; break; }
        }
      }
      if (wx >= 0) {
        const s = createInputState(); s.mode = "place"; s.selectedBuilding = "belt";
        const r = canPlaceBuildingAt(world, s, wx, wy);
        expect(r.success).toBe(false);
        if (!r.success) expect(r.error.code).toBe("INVALID_TERRAIN");
      }
    });

    it("should reject placement on rock", () => {
      // Find a rock tile
      let rx = -1, ry = -1;
      for (let y = 0; y < world.height && rx < 0; y++) {
        const row = world.tiles[y]!;
        for (let x = 0; x < world.width; x++) {
          if (row[x]!.terrain === "rock" && !isHubTile(world, x, y)) { rx = x; ry = y; break; }
        }
      }
      if (rx >= 0) {
        const s = createInputState(); s.mode = "place"; s.selectedBuilding = "belt";
        const r = canPlaceBuildingAt(world, s, rx, ry);
        expect(r.success).toBe(false);
        if (!r.success) expect(r.error.code).toBe("INVALID_TERRAIN");
      }
    });

    it("should accept placement on grass", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "belt";
      const r = canPlaceBuildingAt(world, s, 10, 10);
      expect(r.success).toBe(true);
    });
  });

  describe("occupied tile & smart replacement validation", () => {
    it("should reject placement on tile with incompatible existing machine", () => {
      world = createWorld(42);
      const ps = createInputState(); ps.mode = "place"; ps.selectedBuilding = "assembler";
      handleTileClick(world, ps, 10, 10);

      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "smelter";
      const r = canPlaceBuildingAt(world, s, 10, 10);
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.code).toBe("OCCUPIED");
      expect(getPlacementStatus(world, s, 10, 10).status).toBe("invalid");
    });

    it("should deduct getRepairCost from refund when replacing a faulted building in getPlacementStatus", () => {
      world = createWorld(42);
      world.tiles[10]![10]!.terrain = "grass";
      world.tiles[10]![10]!.deposit = null;
      const beltRes = placeBuilding(world, { x: 10, y: 10, type: "belt", direction: "E" });
      expect(beltRes.success).toBe(true);
      const belt = world.buildings[world.tiles[10]![10]!.buildingId!]!;

      // Smelter costs { iron_plate: 8 }; non-faulted belt refunds { iron_plate: 1 } -> net { iron_plate: 7 }
      world.stockpile = { iron_plate: 7 };
      const s = createInputState();
      s.mode = "place";
      s.selectedBuilding = "smelter";
      expect(getPlacementStatus(world, s, 10, 10).status).toBe("replace");

      // When belt is faulted, repair deduction (1 iron_plate) reduces refund to 0 -> net { iron_plate: 8 }
      belt.faulted = true;
      const faultedStatus = getPlacementStatus(world, s, 10, 10);
      expect(faultedStatus.status).toBe("invalid");
      expect(faultedStatus.error?.code).toBe("INSUFFICIENT_RESOURCES");
      expect(faultedStatus.error?.details).toEqual({
        type: "smelter",
        missing: { iron_plate: 1 },
      });
      // Matches placeBuilding failure
      expect(placeBuilding(world, { x: 10, y: 10, type: "smelter", direction: "E", recipeId: "iron_plate" }).success).toBe(false);

      // With 8 iron_plate, replacement becomes valid again
      world.stockpile.iron_plate = 8;
      expect(getPlacementStatus(world, s, 10, 10).status).toBe("replace");
    });

    it("should allow smart replacement from belt to machine and report status 'replace'", () => {
      world = createWorld(42);
      const ps = createInputState(); ps.mode = "place"; ps.selectedBuilding = "belt";
      handleTileClick(world, ps, 10, 10);

      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "smelter";
      const status = getPlacementStatus(world, s, 10, 10);
      expect(status.status).toBe("replace");
      const r = canPlaceBuildingAt(world, s, 10, 10);
      expect(r.success).toBe(true);
    });

    it("should validate net stockpile cost for smart replacement and 0 cost for same-type overwrite", () => {
      world = createWorld(42);
      const ps = createInputState(); ps.mode = "place"; ps.selectedBuilding = "belt";
      handleTileClick(world, ps, 10, 10);

      // Belt refunds 1 iron_plate; smelter costs 8 iron_plate -> net 7 iron_plate
      world.stockpile = { iron_plate: 7 };
      const sm = createInputState(); sm.mode = "place"; sm.selectedBuilding = "smelter";
      expect(getPlacementStatus(world, sm, 10, 10).status).toBe("replace");

      world.stockpile = { iron_plate: 6 };
      const shortRes = getPlacementStatus(world, sm, 10, 10);
      expect(shortRes.status).toBe("invalid");
      expect(shortRes.error?.code).toBe("INSUFFICIENT_RESOURCES");

      // Same-type belt on belt costs 0 even when stockpile is completely empty
      world.stockpile = {};
      const beltState = createInputState(); beltState.mode = "place"; beltState.selectedBuilding = "belt";
      expect(getPlacementStatus(world, beltState, 10, 10).status).toBe("replace");

      // Empty tile with 0 iron_plate is invalid
      expect(getPlacementStatus(world, beltState, 11, 10).status).toBe("invalid");
    });

    it("should support splitter <-> filter_splitter and underground_belt <-> belt pairs with transit guard", () => {
      world = createWorld(42);
      world.unlockedTechs.push("filter_splitter", "underground_belt");
      world.stockpile = { iron_plate: 100, iron_gear: 100, copper_wire: 100 };

      const sp = createInputState(); sp.mode = "place"; sp.selectedBuilding = "splitter";
      handleTileClick(world, sp, 10, 10);

      const fsp = createInputState(); fsp.mode = "place"; fsp.selectedBuilding = "filter_splitter";
      expect(getPlacementStatus(world, fsp, 10, 10).status).toBe("replace");

      // underground_belt with items in transit cannot be replaced by belt or flipped to 'out'
      const ug = createInputState(); ug.mode = "place"; ug.selectedBuilding = "underground_belt";
      ug.selectedUndergroundMode = "in";
      handleTileClick(world, ug, 12, 10);
      const ugId = world.tiles[10]![12]!.buildingId!;
      world.buildings[ugId]!.undergroundTransit = [{ material: "iron_ore", readyAtTick: 20 }];

      const beltState = createInputState(); beltState.mode = "place"; beltState.selectedBuilding = "belt";
      const ugToBelt = getPlacementStatus(world, beltState, 12, 10);
      expect(ugToBelt.status).toBe("invalid");
      expect(ugToBelt.error?.code).toBe("INVALID_STATE");

      ug.selectedUndergroundMode = "out";
      const ugFlip = getPlacementStatus(world, ug, 12, 10);
      expect(ugFlip.status).toBe("invalid");
      expect(ugFlip.error?.code).toBe("INVALID_STATE");

      // Auto mode (null) on existing underground_belt remains valid ("replace")
      ug.selectedUndergroundMode = null;
      expect(getPlacementStatus(world, ug, 12, 10).status).toBe("replace");
    });

    it("should accept placement on empty tile", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "belt";
      expect(getPlacementStatus(world, s, 10, 10).status).toBe("valid");
      const r = canPlaceBuildingAt(world, s, 10, 10);
      expect(r.success).toBe(true);
    });
  });

  describe("hub protection", () => {
    it("should reject placement on hub tile", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "belt";
      const r = canPlaceBuildingAt(world, s, world.hubOrigin.x, world.hubOrigin.y);
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.code).toBe("HUB_PROTECTED");
    });
  });

  describe("tech unlock validation", () => {
    it("should reject placement when building type is not unlocked", () => {
      const freshWorld = createWorld(42);
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "filter_splitter";
      const r = canPlaceBuildingAt(freshWorld, s, 10, 10);
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.code).toBe("TECH_LOCKED");
    });

    it("should accept placement when building type is unlocked", () => {
      const freshWorld = createWorld(42);
      freshWorld.unlockedTechs.push("filter_splitter");
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "filter_splitter";
      const r = canPlaceBuildingAt(freshWorld, s, 10, 10);
      expect(r.success).toBe(true);
    });
  });

  describe("miner deposit validation", () => {
    it("should reject miner placement on non-deposit tile", () => {
      // Find a grass tile without deposit
      let nx = -1, ny = -1;
      for (let y = 0; y < world.height && nx < 0; y++) {
        const row = world.tiles[y]!;
        for (let x = 0; x < world.width; x++) {
          if (row[x]!.terrain === "grass" && !row[x]!.deposit && !isHubTile(world, x, y)) { nx = x; ny = y; break; }
        }
      }
      if (nx >= 0) {
        const s = createInputState(); s.mode = "place"; s.selectedBuilding = "miner";
        const r = canPlaceBuildingAt(world, s, nx, ny);
        expect(r.success).toBe(false);
        if (!r.success) expect(r.error.code).toBe("NO_DEPOSIT");
      }
    });

    it("should accept miner placement on deposit tile", () => {
      // Find a deposit tile
      let dx = -1, dy = -1;
      for (let y = 0; y < world.height && dx < 0; y++) {
        const row = world.tiles[y]!;
        for (let x = 0; x < world.width; x++) {
          if (row[x]!.deposit && !isHubTile(world, x, y)) { dx = x; dy = y; break; }
        }
      }
      if (dx >= 0) {
        const s = createInputState(); s.mode = "place"; s.selectedBuilding = "miner";
        const r = canPlaceBuildingAt(world, s, dx, dy);
        expect(r.success).toBe(true);
      }
    });

    it("should reject miner placement when deposit remaining is 0", () => {
      // Find a deposit tile and exhaust it
      let dx = -1, dy = -1;
      for (let y = 0; y < world.height && dx < 0; y++) {
        const row = world.tiles[y]!;
        for (let x = 0; x < world.width; x++) {
          if (row[x]!.deposit && !isHubTile(world, x, y)) { dx = x; dy = y; break; }
        }
      }
      if (dx >= 0) {
        world.tiles[dy]![dx]!.deposit!.remaining = 0;
        const s = createInputState(); s.mode = "place"; s.selectedBuilding = "miner";
        const r = canPlaceBuildingAt(world, s, dx, dy);
        expect(r.success).toBe(false);
        if (!r.success) expect(r.error.code).toBe("NO_DEPOSIT");
      }
    });
  });

  describe("smelter/assembler recipe validation", () => {
    it("should accept smelter placement with default recipe", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "smelter"; s.selectedRecipe = null;
      const r = canPlaceBuildingAt(world, s, 10, 10);
      expect(r.success).toBe(true);
    });

    it("should accept assembler placement with default recipe", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "assembler"; s.selectedRecipe = null;
      const r = canPlaceBuildingAt(world, s, 10, 10);
      expect(r.success).toBe(true);
    });

    it("should accept smelter placement with matching unlocked recipe", () => {
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "smelter"; s.selectedRecipe = "copper_plate";
      const r = canPlaceBuildingAt(world, s, 10, 10);
      expect(r.success).toBe(true);
    });

    it("should accept smelter/assembler placement with locked recipe (auto-corrects to default)", () => {
      const freshWorld = createWorld(42);
      // circuit_board is locked but assembler is unlocked by default
      // The function should auto-correct to default recipe iron_gear
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "assembler"; s.selectedRecipe = "circuit_board";
      const r = canPlaceBuildingAt(freshWorld, s, 10, 10);
      expect(r.success).toBe(true);
    });

    it("should reject assembler placement when building type itself is locked", () => {
      // This tests a scenario where even the default recipe's building is locked
      // In current catalog, assembler is unlocked by default, so this is hard to test
      // Instead, test filter_splitter which requires tech unlock
      const freshWorld = createWorld(42);
      const s = createInputState(); s.mode = "place"; s.selectedBuilding = "filter_splitter";
      const r = canPlaceBuildingAt(freshWorld, s, 10, 10);
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.code).toBe("TECH_LOCKED");
    });
  });
});

describe("computeBeltPreviewPath", () => {
  let world: WorldState;
  beforeEach(() => { world = createWorld(42); });

  describe("L-shape path computation", () => {
    it("should compute vertical L-shape path (same X)", () => {
      const result = computeBeltPreviewPath(world, 10, 10, 10, 15);
      expect(result.valid).toBe(true);
      expect(result.path.length).toBe(6); // 10,10 to 10,15 inclusive
      expect(result.path[0]!.x).toBe(10); expect(result.path[0]!.y).toBe(10);
      expect(result.path[5]!.x).toBe(10); expect(result.path[5]!.y).toBe(15);
      result.path.forEach(tile => {
        expect(tile.valid).toBe(true);
      });
    });

    it("should compute horizontal L-shape path (same Y)", () => {
      const result = computeBeltPreviewPath(world, 5, 5, 10, 5);
      expect(result.valid).toBe(true);
      expect(result.path.length).toBe(6); // 5,5 to 10,5 inclusive
      expect(result.path[0]!.x).toBe(5); expect(result.path[0]!.y).toBe(5);
      expect(result.path[5]!.x).toBe(10); expect(result.path[5]!.y).toBe(5);
      result.path.forEach(tile => {
        expect(tile.valid).toBe(true);
      });
    });

    it("should compute diagonal L-shape path going right and down", () => {
      const result = computeBeltPreviewPath(world, 5, 5, 10, 10, "x");
      expect(result.valid).toBe(true);
      // Path: (5,5),(6,5),(7,5),(8,5),(9,5),(10,5),(10,6),(10,7),(10,8),(10,9),(10,10)
      expect(result.path.length).toBe(11);
      expect(result.path[0]!.x).toBe(5); expect(result.path[0]!.y).toBe(5);
      expect(result.path[5]!.x).toBe(10); expect(result.path[5]!.y).toBe(5);
      expect(result.path[10]!.x).toBe(10); expect(result.path[10]!.y).toBe(10);
    });

    it("should compute diagonal L-shape path going down then right with cornerFirst=y", () => {
      const result = computeBeltPreviewPath(world, 5, 5, 10, 10, "y");
      expect(result.valid).toBe(true);
      // Path: (5,5),(5,6),(5,7),(5,8),(5,9),(5,10),(6,10),(7,10),(8,10),(9,10),(10,10)
      expect(result.path.length).toBe(11);
      expect(result.path[0]!.x).toBe(5); expect(result.path[0]!.y).toBe(5);
      expect(result.path[5]!.x).toBe(5); expect(result.path[5]!.y).toBe(10);
      expect(result.path[10]!.x).toBe(10); expect(result.path[10]!.y).toBe(10);
    });

    it("should handle negative direction (left and up)", () => {
      const result = computeBeltPreviewPath(world, 15, 15, 10, 10);
      expect(result.valid).toBe(true);
      expect(result.path[0]!.x).toBe(15); expect(result.path[0]!.y).toBe(15);
      expect(result.path[result.path.length - 1]!.x).toBe(10); expect(result.path[result.path.length - 1]!.y).toBe(10);
      result.path.forEach(tile => {
        expect(tile.valid).toBe(true);
      });
    });
  });

  describe("bounds validation", () => {
    it("should mark tiles out of bounds as invalid", () => {
      const result = computeBeltPreviewPath(world, -1, 10, 5, 10);
      expect(result.valid).toBe(false);
      const invalidTiles = result.path.filter(t => !t.valid);
      expect(invalidTiles.length).toBeGreaterThan(0);
      expect(invalidTiles[0]!.error?.code).toBe("OUT_OF_BOUNDS");
    });

    it("should reject path that goes out of bounds", () => {
      const result = computeBeltPreviewPath(world, 60, 60, 65, 65);
      expect(result.valid).toBe(false);
    });
  });

  describe("terrain validation", () => {
    it("should mark water tiles as invalid", () => {
      // Find a water tile
      let wx = -1, wy = -1;
      for (let y = 0; y < world.height && wx < 0; y++) {
        const row = world.tiles[y]!;
        for (let x = 0; x < world.width; x++) {
          if (row[x]!.terrain === "water" && !isHubTile(world, x, y)) { wx = x; wy = y; break; }
        }
      }
      if (wx >= 0) {
        const result = computeBeltPreviewPath(world, wx, wy, wx + 3, wy);
        expect(result.valid).toBe(false);
        const waterTile = result.path.find(t => t.x === wx && t.y === wy);
        expect(waterTile?.valid).toBe(false);
        expect(waterTile?.error?.code).toBe("INVALID_TERRAIN");
      }
    });

    it("should mark rock tiles as invalid", () => {
      // Find a rock tile
      let rx = -1, ry = -1;
      for (let y = 0; y < world.height && rx < 0; y++) {
        const row = world.tiles[y]!;
        for (let x = 0; x < world.width; x++) {
          if (row[x]!.terrain === "rock" && !isHubTile(world, x, y)) { rx = x; ry = y; break; }
        }
      }
      if (rx >= 0) {
        const result = computeBeltPreviewPath(world, rx, ry, rx + 3, ry);
        expect(result.valid).toBe(false);
        const rockTile = result.path.find(t => t.x === rx && t.y === ry);
        expect(rockTile?.valid).toBe(false);
        expect(rockTile?.error?.code).toBe("INVALID_TERRAIN");
      }
    });
  });

  describe("occupied tile validation", () => {
    it("should mark tiles with non-belt buildings as invalid", () => {
      world = createWorld(42);
      const ps = createInputState(); ps.mode = "place"; ps.selectedBuilding = "smelter";
      handleTileClick(world, ps, 10, 10);

      const result = computeBeltPreviewPath(world, 8, 10, 12, 10);
      expect(result.valid).toBe(false);
      const occupiedTile = result.path.find(t => t.x === 10 && t.y === 10);
      expect(occupiedTile?.valid).toBe(false);
      expect(occupiedTile?.error?.code).toBe("OCCUPIED");
    });

    it("should mark tiles with existing belts as valid for in-place direction update", () => {
      world = createWorld(42);
      const ps = createInputState(); ps.mode = "place"; ps.selectedBuilding = "belt";
      handleTileClick(world, ps, 10, 10);

      const result = computeBeltPreviewPath(world, 8, 10, 12, 10);
      expect(result.valid).toBe(true);
      const existingBeltTile = result.path.find(t => t.x === 10 && t.y === 10);
      expect(existingBeltTile?.valid).toBe(true);
      expect(existingBeltTile?.error).toBeUndefined();
    });
  });

  describe("hub protection", () => {
    it("should mark hub tiles as invalid", () => {
      // Path crosses through hub area at y=31 (hubOrigin.y = 31)
      const result = computeBeltPreviewPath(world, 25, 31, 40, 31);
      expect(result.valid).toBe(false);
      const hubTiles = result.path.filter(t => isHubTile(world, t.x, t.y));
      expect(hubTiles.length).toBeGreaterThan(0);
      hubTiles.forEach(tile => {
        expect(tile.valid).toBe(false);
        expect(tile.error?.code).toBe("HUB_PROTECTED");
      });
    });
  });

  describe("integer validation", () => {
    it("should return empty path for non-integer coordinates", () => {
      const result = computeBeltPreviewPath(world, 10.5, 10, 15, 10);
      expect(result.path).toHaveLength(0);
    });
  });

  describe("Phase 4A input extensions (Q eyedropper, Tab cornerFirst, rectangular demolish)", () => {
    it("eyedropAt copies non-hub building type/direction/recipe/filter and rejects hub", () => {
      world.unlockedTechs.push("filter_splitter");
      const smRes = placeBuilding(world, { x: 12, y: 12, type: "smelter", direction: "S", recipeId: "copper_plate" });
      expect(smRes.success).toBe(true);

      const s = createInputState();
      s.isDraggingBelt = true;
      demolishDragStart(s, 5, 5);

      expect(eyedropAt(world, s, 12, 12)).toBe(true);
      expect(s.mode).toBe("place");
      expect(s.selectedBuilding).toBe("smelter");
      expect(s.direction).toBe("S");
      expect(s.selectedRecipe).toBe("copper_plate");
      expect(s.isDraggingBelt).toBe(false);
      expect(s.isDraggingDemolish).toBe(false);

      // Hub must be rejected by eyedropper
      expect(eyedropAt(world, s, world.hubOrigin.x, world.hubOrigin.y)).toBe(false);
    });

    it("flipCornerFirst toggles L-path bend order between 'x' and 'y'", () => {
      const s = createInputState();
      expect(s.cornerFirst).toBe("x");
      expect(flipCornerFirst(s)).toBe("y");
      expect(computeBeltPreviewPath(world, 10, 10, 12, 12, s.cornerFirst).path.map((p) => `${p.x},${p.y}`)).toEqual([
        "10,10", "10,11", "10,12", "11,12", "12,12",
      ]);
      expect(flipCornerFirst(s)).toBe("x");
    });

    it("demolishDragStart/demolishDragEnd removes rectangular selection", () => {
      const s = createInputState();
      s.mode = "place"; s.selectedBuilding = "belt";
      handleTileClick(world, s, 10, 10);
      handleTileClick(world, s, 11, 10);
      handleTileClick(world, s, 10, 11);

      s.mode = "demolish";
      demolishDragStart(s, 11, 11);
      expect(s.isDraggingDemolish).toBe(true);
      expect(computeDemolishRect(11, 11, 10, 10)).toEqual({ x: 10, y: 10, width: 2, height: 2 });

      const res = demolishDragEnd(world, s, 10, 10);
      expect(res.success).toBe(true);
      expect(s.isDraggingDemolish).toBe(false);
      expect(world.tiles[10]![10]!.buildingId).toBeNull();
      expect(world.tiles[10]![11]!.buildingId).toBeNull();
      expect(world.tiles[11]![10]!.buildingId).toBeNull();
    });

    it("respects selectedUndergroundMode override vs null auto-inference and eyedropPending click flow", () => {
      world.unlockedTechs.push("underground_belt", "filter_splitter");
      for (let x = 10; x <= 20; x++) {
        world.tiles[10]![x]!.terrain = "grass";
        world.tiles[10]![x]!.deposit = null;
      }

      // Override "out" overrides auto-inferred "in"
      const s = createInputState();
      s.mode = "place";
      s.selectedBuilding = "underground_belt";
      s.direction = "E";
      s.selectedUndergroundMode = "out";
      expect(handleTileClick(world, s, 10, 10).success).toBe(true);
      expect(world.buildings[world.tiles[10]![10]!.buildingId!]!.undergroundMode).toBe("out");

      // Null restores auto-inference ("in" at 12,10 then "out" at 14,10)
      s.selectedUndergroundMode = null;
      expect(handleTileClick(world, s, 12, 10).success).toBe(true);
      expect(world.buildings[world.tiles[10]![12]!.buildingId!]!.undergroundMode).toBe("in");
      expect(handleTileClick(world, s, 14, 10).success).toBe(true);
      expect(world.buildings[world.tiles[10]![14]!.buildingId!]!.undergroundMode).toBe("out");

      // Null (自動) on existing underground_belt preserves existing.undergroundMode ("out") on direction overwrite
      s.direction = "S";
      expect(handleTileClick(world, s, 10, 10).success).toBe(true);
      const overwrittenUg = world.buildings[world.tiles[10]![10]!.buildingId!]!;
      expect(overwrittenUg.direction).toBe("S");
      expect(overwrittenUg.undergroundMode).toBe("out");

      // eyedropPending: click copies existing smelter without placing
      const smRes = placeBuilding(world, { x: 16, y: 12, type: "smelter", direction: "W", recipeId: "copper_plate" });
      expect(smRes.success).toBe(true);
      s.selectedBuilding = "belt";
      s.direction = "E";
      s.eyedropPending = true;
      const pickRes = handleTileClick(world, s, 16, 12);
      expect(pickRes.success).toBe(true);
      expect(s.eyedropPending).toBe(false);
      expect(s.selectedBuilding).toBe("smelter");
      expect(s.direction).toBe("W");
      expect(s.selectedRecipe).toBe("copper_plate");
    });

    it("computeBeltPreviewPath computes L-corner directions and auto-rotates multi-tile terminal toward adjacent consumer while preserving 1-tile direction", () => {
      const s = createInputState();
      s.direction = "N";
      s.cornerFirst = "x";

      // Clear grass area and place a smelter at (12, 13) facing E (accepts from N at (12, 12) moving S)
      for (let y = 10; y <= 14; y++) {
        for (let x = 10; x <= 14; x++) {
          world.tiles[y]![x]!.terrain = "grass";
          world.tiles[y]![x]!.deposit = null;
        }
      }
      expect(
        placeBuilding(world, {
          x: 12,
          y: 13,
          type: "smelter",
          direction: "E",
          recipeId: "iron_plate",
        }).success
      ).toBe(true);

      // Multi-tile path from (10, 12) -> (12, 12): segment goes E, smelter at (12, 13) triggers terminal auto-rotation to S
      const multi = computeBeltPreviewPath(world, 10, 12, 12, 12, s);
      expect(multi.valid).toBe(true);
      expect(multi.path.map((t) => t.direction)).toEqual(["E", "E", "S"]);

      // L-path from (10, 10) -> (12, 12) with cornerFirst="x": horizontal E then vertical S
      const lPath = computeBeltPreviewPath(world, 10, 10, 12, 12, s);
      expect(lPath.path.map((t) => `${t.x},${t.y}:${t.direction}`)).toEqual([
        "10,10:E",
        "11,10:E",
        "12,10:S",
        "12,11:S",
        "12,12:S",
      ]);

      // 1-tile path preserves state.direction ("N") even adjacent to smelter
      const single = computeBeltPreviewPath(world, 12, 12, 12, 12, s);
      expect(single.path).toHaveLength(1);
      expect(single.path[0]!.direction).toBe("N");
    });
  });

  describe("Wave 1 variant selection, 2x2 placement/eyedrop/rotate/demolish, and outputSplit", () => {
    it("defaults selectedVariant to 'standard' and selectedOutputSplit to 'balanced', and passes them to placeBuilding/placeBeltLine", () => {
      world.unlockedTechs.push("heavy_industry", "express_logistics");
      world.stockpile = { iron_plate: 300, iron_gear: 150, copper_plate: 150, copper_wire: 150 };
      for (let y = 8; y <= 20; y++) {
        for (let x = 8; x <= 20; x++) {
          world.tiles[y]![x]!.terrain = "grass";
          world.tiles[y]![x]!.deposit = null;
        }
      }

      const s = createInputState();
      expect(getSelectedVariant(s, "smelter")).toBe("standard");
      expect(getSelectedOutputSplit(s)).toBe("balanced");

      setSelectedVariant(s, "smelter", "arc_smelter");
      setSelectedOutputSplit(s, "slag_right");
      s.mode = "place";
      s.selectedBuilding = "smelter";
      s.direction = "E";
      s.selectedRecipe = "iron_plate";

      const res = handleTileClick(world, s, 10, 10);
      expect(res.success).toBe(true);
      const arcId = world.tiles[10]![10]!.buildingId!;
      expect(world.tiles[11]![11]!.buildingId).toBe(arcId);
      expect(world.buildings[arcId]!.variantId).toBe("arc_smelter");
      expect(world.buildings[arcId]!.outputSplit).toBe("slag_right");

      // Belt line drag forwards selected belt variant
      setSelectedVariant(s, "belt", "express_belt");
      s.selectedBuilding = "belt";
      startBeltDrag(s, 10, 15);
      const dragRes = endBeltDrag(world, s, 12, 15);
      expect(dragRes.success).toBe(true);
      expect(world.buildings[world.tiles[15]![11]!.buildingId!]!.variantId).toBe("express_belt");
    });

    it("resolves 2x2 buildings from any of their 4 tiles for eyedropAt, rotate, pan inspect, and demolish", () => {
      world.unlockedTechs.push("heavy_industry");
      world.stockpile = { iron_plate: 300, iron_gear: 150, copper_plate: 150, copper_wire: 150 };
      for (let y = 8; y <= 20; y++) {
        for (let x = 8; x <= 20; x++) {
          world.tiles[y]![x]!.terrain = "grass";
          world.tiles[y]![x]!.deposit = null;
        }
      }

      const placed = placeBuilding(world, {
        x: 10,
        y: 10,
        type: "assembler",
        variantId: "press_assembler",
        direction: "W",
        recipeId: "iron_gear",
        outputSplit: "slag_right",
      });
      expect(placed.success).toBe(true);

      // Eyedrop from bottom-right corner (11, 11)
      const s = createInputState();
      expect(eyedropAt(world, s, 11, 11)).toBe(true);
      expect(s.selectedBuilding).toBe("assembler");
      expect(getSelectedVariant(s, "assembler")).toBe("press_assembler");
      expect(getSelectedOutputSplit(s)).toBe("slag_right");
      expect(s.direction).toBe("W");
      expect(s.selectedRecipe).toBe("iron_gear");

      // Pan mode click on (11, 10) sets inspectedCoord
      s.mode = "pan";
      handleTileClick(world, s, 11, 10);
      expect(s.inspectedCoord).toEqual({ x: 11, y: 10 });

      // Rotate from (10, 11)
      expect(rotateBuildingAt(world, 10, 11).success).toBe(true);
      expect(world.buildings[world.tiles[10]![10]!.buildingId!]!.direction).toBe("N");

      // Demolish from (11, 11) removes all 4 tiles
      s.mode = "demolish";
      expect(handleTileClick(world, s, 11, 11).success).toBe(true);
      expect(world.tiles[10]![10]!.buildingId).toBeNull();
      expect(world.tiles[11]![10]!.buildingId).toBeNull();
      expect(world.tiles[10]![11]!.buildingId).toBeNull();
      expect(world.tiles[11]![11]!.buildingId).toBeNull();
    });

    it("getPlacementStatus checks 2x2 footprint bounds/terrain/size-mismatch and VARIANT_LOCKED", () => {
      for (let y = 8; y <= 20; y++) {
        for (let x = 8; x <= 20; x++) {
          world.tiles[y]![x]!.terrain = "grass";
          world.tiles[y]![x]!.deposit = null;
        }
      }
      world.stockpile = { iron_plate: 300, iron_gear: 150, copper_wire: 150 };

      const s = createInputState();
      s.mode = "place";
      s.selectedBuilding = "smelter";
      setSelectedVariant(s, "smelter", "arc_smelter");

      // Locked variant before heavy_industry
      const locked = getPlacementStatus(world, s, 10, 10);
      expect(locked.status).toBe("invalid");
      expect(locked.error?.code).toBe("VARIANT_LOCKED");

      // Unlock heavy_industry, check terrain obstruction at (11, 11)
      world.unlockedTechs.push("heavy_industry");
      world.tiles[11]![11]!.terrain = "rock";
      const badTerrain = getPlacementStatus(world, s, 10, 10);
      expect(badTerrain.status).toBe("invalid");
      expect(badTerrain.error?.code).toBe("INVALID_TERRAIN");

      // Restore grass, place 1x1 belt at (11, 10) -> SIZE_MISMATCH_ON_REPLACE
      world.tiles[11]![11]!.terrain = "grass";
      expect(placeBuilding(world, { x: 11, y: 10, type: "belt", direction: "E" }).success).toBe(true);
      const sizeMismatch = getPlacementStatus(world, s, 10, 10);
      expect(sizeMismatch.status).toBe("invalid");
      expect(sizeMismatch.error?.code).toBe("SIZE_MISMATCH_ON_REPLACE");
    });
  });
});
