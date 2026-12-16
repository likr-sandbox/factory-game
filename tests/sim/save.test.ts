import { describe, it, expect } from "vitest";
import { createWorld } from "../../src/sim/world";
import { placeBuilding } from "../../src/sim/actions";
import { unlockTech } from "../../src/sim/progression";
import { stepTicks } from "../../src/sim/engine";
import {
  SAVE_FORMAT_VERSION,
  serializeWorldToData,
  serializeWorld,
  deserializeWorld,
} from "../../src/sim/save";
import { grantTestStockpile } from "../helpers";
import type { MaterialId, Tile, WorldState } from "../../src/sim/types";

function placeDepositTile(
  world: WorldState,
  x: number,
  y: number,
  material: Extract<MaterialId, "iron_ore" | "copper_ore" | "coal" | "silica_sand">,
  amount = 5000
): void {
  const tile = world.tiles[y]?.[x];
  if (!tile) throw new Error(`Invalid tile (${x},${y})`);
  tile.terrain = "grass";
  const deposit: NonNullable<Tile["deposit"]> = {
    material,
    remaining: amount,
    initialAmount: amount,
  };
  tile.deposit = deposit;
}

function clearGrassTile(world: WorldState, x: number, y: number): void {
  const tile = world.tiles[y]?.[x];
  if (!tile) throw new Error(`Invalid tile (${x},${y})`);
  tile.terrain = "grass";
  tile.deposit = null;
}

describe("save / load serialization", () => {
  it("replays bit-for-bit deterministically across serializeWorld -> deserializeWorld over 200 + 1000 ticks", () => {
    const world = createWorld(20260401);
    grantTestStockpile(world, 50000);
    world.researchPoints = 5000;
    world.delivered = {
      iron_plate: 500,
      copper_plate: 500,
      iron_gear: 500,
      copper_wire: 500,
      steel_plate: 500,
      silicon_wafer: 500,
      circuit_board: 500,
      microchip: 500,
      automation_module: 500,
    };

    // Unlock core technologies + endless research
    for (const techId of [
      "filter_splitter",
      "underground_belt",
      "sensor",
      "recycler",
      "high_efficiency",
      "advanced_smelting",
      "electronics",
      "automation",
      "endless_mining",
      "endless_crafting",
    ] as const) {
      expect(unlockTech(world, techId)).toBe(true);
    }

    // Clear a clean build zone right next to the Hub (31..32, 31..32)
    for (let y = 24; y <= 38; y++) {
      for (let x = 18; x <= 38; x++) {
        if (x >= 31 && x <= 32 && y >= 31 && y <= 32) continue;
        clearGrassTile(world, x, y);
      }
    }

    // 1) Iron ore miner -> belt -> high-efficiency smelter (slagChance + highLoad) -> filter_splitter -> recycler / hub
    placeDepositTile(world, 22, 31, "iron_ore", 10000);
    expect(placeBuilding(world, { x: 22, y: 31, type: "miner", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 23, y: 31, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 24, y: 31, type: "smelter", direction: "E", recipeId: "iron_plate_high" }).success).toBe(true);
    // Sensor adjacent to high-load smelter & low deposit to generate sensor events
    placeDepositTile(world, 24, 29, "copper_ore", 80);
    expect(placeBuilding(world, { x: 24, y: 30, type: "sensor", direction: "N" }).success).toBe(true);

    expect(placeBuilding(world, { x: 25, y: 31, type: "belt", direction: "E" }).success).toBe(true);
    expect(
      placeBuilding(world, {
        x: 26,
        y: 31,
        type: "filter_splitter",
        direction: "E",
        filterMaterial: "slag",
      }).success
    ).toBe(true);
    // Filtered slag -> South -> recycler -> East -> underground_belt in/out -> belt -> Hub
    expect(placeBuilding(world, { x: 26, y: 32, type: "recycler", direction: "E" }).success).toBe(true);
    expect(
      placeBuilding(world, {
        x: 27,
        y: 32,
        type: "underground_belt",
        direction: "E",
        undergroundMode: "in",
      }).success
    ).toBe(true);
    // Non-belt obstacle between underground belts (sensor)
    expect(placeBuilding(world, { x: 28, y: 32, type: "sensor", direction: "N" }).success).toBe(true);
    expect(
      placeBuilding(world, {
        x: 29,
        y: 32,
        type: "underground_belt",
        direction: "E",
        undergroundMode: "out",
      }).success
    ).toBe(true);
    expect(placeBuilding(world, { x: 30, y: 32, type: "belt", direction: "E" }).success).toBe(true);

    // Non-filtered iron_plate -> East -> splitter -> assembler (iron_gear) & direct belt to Hub
    expect(placeBuilding(world, { x: 27, y: 31, type: "splitter", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 28, y: 31, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 29, y: 31, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 30, y: 31, type: "belt", direction: "E" }).success).toBe(true);

    expect(placeBuilding(world, { x: 27, y: 30, type: "assembler", direction: "E", recipeId: "iron_gear" }).success).toBe(true);
    expect(placeBuilding(world, { x: 28, y: 30, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 29, y: 30, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 30, y: 30, type: "belt", direction: "S" }).success).toBe(true);

    // 2) Coal miner -> belt -> fueled coal_generator
    placeDepositTile(world, 20, 34, "coal", 10000);
    expect(placeBuilding(world, { x: 20, y: 34, type: "miner", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 21, y: 34, type: "belt", direction: "E" }).success).toBe(true);
    expect(placeBuilding(world, { x: 22, y: 34, type: "coal_generator", direction: "N" }).success).toBe(true);

    // Ensure activeQuests includes dynamic quest state as well
    world.activeQuests = [
      ...(world.activeQuests ?? []),
      {
        questId: "dyn_iron_surge",
        questCatalogId: "iron_surge",
        stepIndex: 0,
        progress: { iron_plate: 3 },
        targets: { iron_plate: 25 },
        rewardPoints: 120,
        startedAtTick: 10,
      } as NonNullable<WorldState["activeQuests"]>[number],
    ];

    // Advance 200 ticks
    stepTicks(world, 200);

    // Guarantee undergroundTransit has an active item at serialization boundary
    const ugIn = Object.values(world.buildings).find(
      (b) => b.type === "underground_belt" && b.undergroundMode === "in"
    )!;
    ugIn.undergroundTransit = [
      ...(ugIn.undergroundTransit ?? []),
      { material: "iron_plate", readyAtTick: world.tick + 12 },
    ];

    // Snapshot serialized form and deserialize
    const json = serializeWorld(world, "2026-12-16T09:00:00.000Z");
    const parsedMeta = JSON.parse(json) as { version: number; savedAt: string };
    expect(parsedMeta.version).toBe(SAVE_FORMAT_VERSION);
    expect(parsedMeta.savedAt).toBe("2026-12-16T09:00:00.000Z");

    const loadedRes = deserializeWorld(json);
    expect(loadedRes.success).toBe(true);
    if (!loadedRes.success) throw new Error(loadedRes.error);
    const loaded = loadedRes.world;

    // Run 1,000 more ticks on BOTH original & loaded worlds independently
    stepTicks(world, 1000);
    stepTicks(loaded, 1000);

    expect(loaded.tick).toBe(world.tick);
    expect(loaded.rngState).toBe(world.rngState);
    expect(loaded.delivered).toEqual(world.delivered);
    expect(loaded.stockpile).toEqual(world.stockpile);
    expect(loaded.researchPoints).toBe(world.researchPoints);
    expect(loaded.buildings).toEqual(world.buildings);
    expect(loaded.tiles).toEqual(world.tiles);
    expect(loaded.power).toEqual(world.power);
    expect(loaded.sensorEvents).toEqual(world.sensorEvents);
    expect(loaded.activeQuests).toEqual(world.activeQuests);
    expect(loaded.endlessResearch).toEqual(world.endlessResearch);
    expect(loaded.unlockedTechs).toEqual(world.unlockedTechs);
    expect(loaded.completedQuests).toEqual(world.completedQuests);
  });

  it("defensively clones data in serializeWorldToData without shared mutable references", () => {
    const world = createWorld(42);
    const data = serializeWorldToData(world, "2026-12-16T00:00:00.000Z");
    expect(data.version).toBe(SAVE_FORMAT_VERSION);

    // Mutate source world after serialization
    world.tick = 999;
    world.stockpile = { iron_plate: 9999 };
    world.tiles[0]![0]!.terrain = "water";

    expect(data.world.tick).toBe(0);
    expect(data.world.stockpile?.iron_plate).not.toBe(9999);
    expect(data.world.tiles[0]![0]!.terrain).not.toBe("water");
  });

  it("rejects malformed JSON, unsupported versions, and structural/enum corruption without throwing", () => {
    const baseWorld = createWorld(77);
    grantTestStockpile(baseWorld, 1000);
    expect(placeBuilding(baseWorld, { x: 10, y: 10, type: "belt", direction: "E" }).success).toBe(true);
    const validObj = serializeWorldToData(baseWorld);
    const cloneData = (): { version: unknown; world: Record<string, unknown> } =>
      JSON.parse(JSON.stringify(validObj)) as {
        version: unknown;
        world: Record<string, unknown>;
      };

    const invalidInputs: string[] = [
      "",
      "{not valid json",
      "null",
      "[]",
      "42",
      JSON.stringify({ version: 2, world: validObj.world }),
      JSON.stringify({ version: 0, world: validObj.world }),
      JSON.stringify({ version: "1", world: validObj.world }),
      JSON.stringify({ world: validObj.world }),
      JSON.stringify({ version: 1, world: null }),
    ];

    for (const raw of invalidInputs) {
      const res = deserializeWorld(raw);
      expect(res.success).toBe(false);
    }

    // 1. Out-of-bounds dimensions & mismatched tiles array
    {
      const bad = cloneData();
      bad.world.width = 0;
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      bad.world.width = 1000;
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      (bad.world.tiles as unknown[]).pop();
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      bad.world.hubOrigin = { x: 63, y: 63 };
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }

    // 2. Missing hub, duplicate hub, stray hub tile link
    {
      const bad = cloneData();
      delete (bad.world.buildings as Record<string, unknown>)["hub"];
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const buildings = bad.world.buildings as Record<string, Record<string, unknown>>;
      buildings["hub2"] = { ...buildings["hub"], id: "hub2", x: 1, y: 1 };
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const tiles = bad.world.tiles as Array<Array<Record<string, unknown>>>;
      tiles[0]![0]!.buildingId = "hub";
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }

    // 3. Inconsistent tile <-> building links
    {
      const bad = cloneData();
      const tiles = bad.world.tiles as Array<Array<Record<string, unknown>>>;
      tiles[10]![10]!.buildingId = null;
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const tiles = bad.world.tiles as Array<Array<Record<string, unknown>>>;
      tiles[5]![5]!.buildingId = "does_not_exist";
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }

    // 4. Invalid terrain, deposit, building.type, recipeId, filterMaterial, techId
    {
      const bad = cloneData();
      const tiles = bad.world.tiles as Array<Array<Record<string, unknown>>>;
      tiles[0]![0]!.terrain = "lava";
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const tiles = bad.world.tiles as Array<Array<Record<string, unknown>>>;
      tiles[0]![0]!.deposit = { material: "gold_ore", remaining: 10, initialAmount: 10 };
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const tiles = bad.world.tiles as Array<Array<Record<string, unknown>>>;
      tiles[0]![0]!.deposit = { material: "iron_ore", remaining: -1, initialAmount: 50 };
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const buildings = bad.world.buildings as Record<string, Record<string, unknown>>;
      const beltKey = Object.keys(buildings).find((k) => buildings[k]?.type === "belt")!;
      buildings[beltKey]!.type = "nuclear_reactor";
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const buildings = bad.world.buildings as Record<string, Record<string, unknown>>;
      const beltKey = Object.keys(buildings).find((k) => buildings[k]?.type === "belt")!;
      buildings[beltKey]!.recipeId = "invalid_recipe";
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const buildings = bad.world.buildings as Record<string, Record<string, unknown>>;
      const beltKey = Object.keys(buildings).find((k) => buildings[k]?.type === "belt")!;
      buildings[beltKey]!.filterMaterial = "unobtanium";
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      bad.world.unlockedTechs = ["nonexistent_tech"];
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }

    // 5. Invalid beltItems, undergroundTransit, DynamicQuestState, sensorEvents
    {
      const bad = cloneData();
      const buildings = bad.world.buildings as Record<string, Record<string, unknown>>;
      const beltKey = Object.keys(buildings).find((k) => buildings[k]?.type === "belt")!;
      buildings[beltKey]!.beltItems = [{ material: "iron_ore", movedAtTick: -1 }];
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const buildings = bad.world.buildings as Record<string, Record<string, unknown>>;
      const beltKey = Object.keys(buildings).find((k) => buildings[k]?.type === "belt")!;
      buildings[beltKey]!.beltItems = [{ material: "bad_material", movedAtTick: 1 }];
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const buildings = bad.world.buildings as Record<string, Record<string, unknown>>;
      const beltKey = Object.keys(buildings).find((k) => buildings[k]?.type === "belt")!;
      buildings[beltKey]!.undergroundTransit = [{ material: "bad_material", readyAtTick: 5 }];
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      const buildings = bad.world.buildings as Record<string, Record<string, unknown>>;
      const beltKey = Object.keys(buildings).find((k) => buildings[k]?.type === "belt")!;
      buildings[beltKey]!.undergroundTransit = [{ material: "iron_ore", readyAtTick: -1 }];
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      bad.world.activeQuests = [
        {
          questId: "q1",
          stepIndex: 0,
          progress: { iron_plate: 1 },
          targets: { iron_plate: -5 },
          rewardPoints: 100,
          startedAtTick: 0,
        },
      ];
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
    {
      const bad = cloneData();
      bad.world.sensorEvents = [
        {
          tick: 1,
          type: "meltdown",
          x: 10,
          y: 10,
          buildingId: "b1",
          message: "bad",
        },
      ];
      expect(deserializeWorld(JSON.stringify(bad)).success).toBe(false);
    }
  });

  it("defends against prototype pollution payloads in raw JSON without modifying Object.prototype", () => {
    const world = createWorld(99);
    const baseJson = serializeWorld(world);

    // Inject raw __proto__ keys at top-level and inside nested maps
    const pollutedRaw = baseJson.replace(
      `"version":1,`,
      `"version":1,"__proto__":{"pollutedTop":true},`
    ).replace(
      `"delivered":{}`,
      `"delivered":{"__proto__":123}`
    );

    expect(() => deserializeWorld(pollutedRaw)).not.toThrow();
    const res = deserializeWorld(pollutedRaw);
    expect(({} as Record<string, unknown>).pollutedTop).toBeUndefined();
    // Should either safely reject or cleanly deserialize without __proto__ own property
    if (res.success) {
      expect(Object.prototype.hasOwnProperty.call(res.world.delivered, "__proto__")).toBe(false);
    }

    // Raw __proto__ inside buildings map must not throw or pollute
    const pollutedBuildings = baseJson.replace(
      `"buildings":{`,
      `"buildings":{"__proto__":{"pollutedBuilding":true},`
    );
    expect(() => deserializeWorld(pollutedBuildings)).not.toThrow();
    expect(({} as Record<string, unknown>).pollutedBuilding).toBeUndefined();
  });

  it("maintains strict layer purity in src/sim/save.ts (no browser or Phaser dependencies)", async () => {
    const fsSpec = ["node", "fs"].join(":");
    const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (path: URL, encoding: string) => string;
    };
    const saveSource = fsMod.readFileSync(
      new URL("../../src/sim/save.ts", import.meta.url),
      "utf8"
    );
    expect(saveSource).not.toMatch(/phaser/i);
    expect(saveSource).not.toMatch(/\bwindow\b/);
    expect(saveSource).not.toMatch(/\bdocument\b/);
    expect(saveSource).not.toMatch(/\blocalStorage\b/);
  });
});
