import { describe, it, expect } from "vitest";
import {
  canAcceptFromDirection,
  canAcceptItem,
  canAcceptBeltItem,
  transferItem,
  addItemToBuilding,
} from "../../src/sim/buffers";
import { MATERIAL_CATALOG, MAX_OUTPUT_BUFFER, BELT_CAPACITY } from "../../src/sim/catalog";
import { oppositeDirection } from "../../src/sim/world";
import type { BuildingState, BuildingType, Direction, MaterialId, RecipeId } from "../../src/sim/types";

const ALL_DIRECTIONS: Direction[] = ["N", "E", "S", "W"];
const ALL_MATERIALS = Object.keys(MATERIAL_CATALOG) as MaterialId[];

function makeBuilding(
  type: BuildingType,
  direction: Direction = "E",
  recipeId?: RecipeId
): BuildingState {
  return {
    id: `test_${type}_${direction}`,
    type,
    x: 5,
    y: 5,
    direction,
    recipeId,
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

describe("buffers directional port rules & capacity", () => {
  describe("canAcceptFromDirection", () => {
    it("rejects all directions for miner and sensor", () => {
      for (const type of ["miner", "sensor"] as const) {
        for (const facing of ALL_DIRECTIONS) {
          const building = makeBuilding(type, facing);
          for (const moveDir of ALL_DIRECTIONS) {
            expect(canAcceptFromDirection(building, moveDir)).toBe(false);
          }
        }
      }
    });

    it("accepts all 4 directions for hub", () => {
      for (const facing of ALL_DIRECTIONS) {
        const hub = makeBuilding("hub", facing);
        for (const moveDir of ALL_DIRECTIONS) {
          expect(canAcceptFromDirection(hub, moveDir)).toBe(true);
        }
      }
    });

    it("rejects head-on opposing direction and accepts aligned + side-merges for belt", () => {
      for (const facing of ALL_DIRECTIONS) {
        const belt = makeBuilding("belt", facing);
        const opp = oppositeDirection(facing);
        for (const moveDir of ALL_DIRECTIONS) {
          expect(canAcceptFromDirection(belt, moveDir)).toBe(moveDir !== opp);
        }
      }
    });

    it.each([
      "smelter",
      "assembler",
      "recycler",
      "splitter",
      "filter_splitter",
      "underground_belt",
    ] as const)(
      "rejects front-face backflow (oppositeDirection) and accepts rear + 2 sides for %s",
      (type) => {
        for (const facing of ALL_DIRECTIONS) {
          const building = makeBuilding(type, facing);
          const opp = oppositeDirection(facing);
          for (const moveDir of ALL_DIRECTIONS) {
            expect(canAcceptFromDirection(building, moveDir)).toBe(moveDir !== opp);
          }
        }
      }
    );

    it("rejects surface inputs from all 4 directions for underground_belt with undergroundMode='out'", () => {
      for (const facing of ALL_DIRECTIONS) {
        const exitUg = makeBuilding("underground_belt", facing);
        exitUg.undergroundMode = "out";
        for (const moveDir of ALL_DIRECTIONS) {
          expect(canAcceptFromDirection(exitUg, moveDir)).toBe(false);
        }
      }
    });
  });

  describe("canAcceptItem and canAcceptBeltItem", () => {
    it("rejects all items for miner and sensor regardless of direction", () => {
      for (const type of ["miner", "sensor"] as const) {
        const b = makeBuilding(type, "E");
        expect(canAcceptItem(b, "iron_ore")).toBe(false);
        expect(canAcceptBeltItem(b, "iron_ore")).toBe(false);
        for (const dir of ALL_DIRECTIONS) {
          expect(canAcceptItem(b, "iron_ore", dir)).toBe(false);
          expect(canAcceptBeltItem(b, "iron_ore", dir)).toBe(false);
        }
      }
    });

    it("hub accepts all non-slag materials from all 4 directions and rejects slag", () => {
      const hub = makeBuilding("hub", "S");
      for (const mat of ALL_MATERIALS) {
        for (const dir of ALL_DIRECTIONS) {
          const expected = mat !== "slag";
          expect(canAcceptItem(hub, mat, dir)).toBe(expected);
          expect(canAcceptBeltItem(hub, mat, dir)).toBe(expected);
        }
      }

      hub.inputBuffer.iron_plate = MAX_OUTPUT_BUFFER;
      expect(canAcceptItem(hub, "iron_plate", "N")).toBe(false);
    });

    it("belt enforces directional entry and capacity 3", () => {
      const belt = makeBuilding("belt", "E");
      expect(canAcceptItem(belt, "iron_ore", "W")).toBe(false);
      expect(canAcceptBeltItem(belt, "iron_ore", "W")).toBe(false);
      expect(canAcceptItem(belt, "iron_ore", "E")).toBe(true);
      expect(canAcceptItem(belt, "iron_ore", "N")).toBe(true);
      expect(canAcceptItem(belt, "iron_ore", "S")).toBe(true);

      belt.beltItems = [
        { material: "iron_ore", movedAtTick: 0 },
        { material: "iron_ore", movedAtTick: 0 },
        { material: "iron_ore", movedAtTick: 0 },
      ];
      expect(canAcceptItem(belt, "iron_ore", "E")).toBe(false);
    });

    it("smelter and assembler accept rear + 2 sides for recipe inputs, reject backflow and wrong materials", () => {
      const smelter = makeBuilding("smelter", "E", "iron_plate");
      expect(canAcceptItem(smelter, "iron_ore", "E")).toBe(true);
      expect(canAcceptItem(smelter, "iron_ore", "N")).toBe(true);
      expect(canAcceptItem(smelter, "iron_ore", "S")).toBe(true);
      expect(canAcceptItem(smelter, "iron_ore", "W")).toBe(false);
      expect(canAcceptItem(smelter, "copper_ore", "E")).toBe(false);

      const assembler = makeBuilding("assembler", "N", "iron_gear");
      expect(canAcceptItem(assembler, "iron_plate", "N")).toBe(true);
      expect(canAcceptItem(assembler, "iron_plate", "E")).toBe(true);
      expect(canAcceptItem(assembler, "iron_plate", "W")).toBe(true);
      expect(canAcceptItem(assembler, "iron_plate", "S")).toBe(false);
      expect(canAcceptItem(assembler, "copper_plate", "N")).toBe(false);
    });

    it("recycler only accepts slag and rejects front-face backflow", () => {
      const recycler = makeBuilding("recycler", "S");
      expect(canAcceptItem(recycler, "slag", "S")).toBe(true);
      expect(canAcceptItem(recycler, "slag", "E")).toBe(true);
      expect(canAcceptItem(recycler, "slag", "W")).toBe(true);
      expect(canAcceptItem(recycler, "slag", "N")).toBe(false);

      for (const mat of ALL_MATERIALS) {
        if (mat !== "slag") {
          expect(canAcceptItem(recycler, mat, "S")).toBe(false);
        }
      }
    });

    it.each(["splitter", "filter_splitter"] as const)(
      "%s rejects front-face backflow and respects MAX_OUTPUT_BUFFER",
      (type) => {
        const building = makeBuilding(type, "W");
        expect(canAcceptItem(building, "iron_plate", "E")).toBe(false);
        expect(canAcceptItem(building, "iron_plate", "W")).toBe(true);
        expect(canAcceptItem(building, "iron_plate", "N")).toBe(true);
        expect(canAcceptItem(building, "iron_plate", "S")).toBe(true);

        building.inputBuffer.iron_plate = MAX_OUTPUT_BUFFER;
        expect(canAcceptItem(building, "iron_plate", "W")).toBe(false);
      }
    );

    it("underground_belt 'in' accepts up to BELT_CAPACITY (3) FIFO from non-front sides; 'out' rejects all surface pushes", () => {
      const ugIn = makeBuilding("underground_belt", "W");
      ugIn.undergroundMode = "in";
      expect(canAcceptItem(ugIn, "iron_plate", "E")).toBe(false);
      expect(canAcceptItem(ugIn, "iron_plate", "W")).toBe(true);
      expect(canAcceptItem(ugIn, "iron_plate", "N")).toBe(true);
      expect(canAcceptItem(ugIn, "iron_plate", "S")).toBe(true);

      ugIn.beltItems = [
        { material: "iron_plate", movedAtTick: 1 },
        { material: "iron_plate", movedAtTick: 2 },
        { material: "iron_plate", movedAtTick: 3 },
      ];
      expect(canAcceptItem(ugIn, "iron_plate", "W")).toBe(false);
      expect(canAcceptBeltItem(ugIn, "iron_plate", "N")).toBe(false);

      const ugOut = makeBuilding("underground_belt", "W");
      ugOut.undergroundMode = "out";
      expect(canAcceptItem(ugOut, "iron_plate")).toBe(false);
      for (const dir of ALL_DIRECTIONS) {
        expect(canAcceptItem(ugOut, "iron_plate", dir)).toBe(false);
        expect(canAcceptBeltItem(ugOut, "iron_plate", dir)).toBe(false);
      }
    });
  });

  describe("transferItem and addItemToBuilding", () => {
    it("transferItem blocks invalid direction, miner/sensor, and hub+slag without consuming source", () => {
      const src: Partial<Record<MaterialId, number>> = { iron_ore: 5, slag: 5 };

      const miner = makeBuilding("miner", "E");
      expect(transferItem(src, miner, "iron_ore", 2, 10, "E")).toBe(0);
      expect(src.iron_ore).toBe(5);

      const sensor = makeBuilding("sensor", "E");
      expect(transferItem(src, sensor, "iron_ore", 2, 10, "E")).toBe(0);
      expect(src.iron_ore).toBe(5);

      const hub = makeBuilding("hub", "E");
      expect(transferItem(src, hub, "slag", 2, 10, "E")).toBe(0);
      expect(src.slag).toBe(5);
      expect(transferItem(src, hub, "iron_ore", 2, 10, "W")).toBe(2);
      expect(src.iron_ore).toBe(3);
      expect(hub.inputBuffer.iron_ore).toBe(2);

      const belt = makeBuilding("belt", "E");
      expect(transferItem(src, belt, "iron_ore", 2, 15, "W")).toBe(0);
      expect(src.iron_ore).toBe(3);
      expect(belt.beltItems).toHaveLength(0);

      expect(transferItem(src, belt, "iron_ore", 2, 15, "E")).toBe(2);
      expect(src.iron_ore).toBe(1);
      expect(belt.beltItems).toEqual([
        { material: "iron_ore", movedAtTick: 15 },
        { material: "iron_ore", movedAtTick: 15 },
      ]);
    });

    it("addItemToBuilding ignores miner, sensor, and hub+slag, and pushes to belt or inputBuffer", () => {
      const miner = makeBuilding("miner", "E");
      addItemToBuilding(miner, "iron_ore", 5);
      expect(miner.inputBuffer).toEqual({});

      const sensor = makeBuilding("sensor", "E");
      addItemToBuilding(sensor, "iron_ore", 5);
      expect(sensor.inputBuffer).toEqual({});

      const hub = makeBuilding("hub", "E");
      addItemToBuilding(hub, "slag", 5);
      expect(hub.inputBuffer.slag).toBeUndefined();
      addItemToBuilding(hub, "iron_plate", 5);
      expect(hub.inputBuffer.iron_plate).toBe(1);

      const belt = makeBuilding("belt", "N");
      addItemToBuilding(belt, "coal", 42);
      expect(belt.beltItems).toEqual([{ material: "coal", movedAtTick: 42 }]);

      // underground_belt "in" pushes FIFO into beltItems capped at BELT_CAPACITY
      const ugIn = makeBuilding("underground_belt", "E");
      ugIn.undergroundMode = "in";
      const ugSrc: Partial<Record<MaterialId, number>> = { copper_ore: 5 };
      expect(transferItem(ugSrc, ugIn, "copper_ore", 5, 20, "E")).toBe(BELT_CAPACITY);
      expect(ugSrc.copper_ore).toBe(2);
      expect(ugIn.beltItems).toHaveLength(BELT_CAPACITY);

      // underground_belt "out" rejects both transferItem and addItemToBuilding
      const ugOut = makeBuilding("underground_belt", "E");
      ugOut.undergroundMode = "out";
      expect(transferItem(ugSrc, ugOut, "copper_ore", 2, 20, "E")).toBe(0);
      expect(ugSrc.copper_ore).toBe(2);
      addItemToBuilding(ugOut, "copper_ore", 20);
      expect(ugOut.beltItems).toHaveLength(0);
      expect(ugOut.inputBuffer).toEqual({});
    });
  });
});
