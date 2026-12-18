// Unit tests for WebMCP tool schemas
import { describe, it, expect } from "vitest";
import {
  ALL_TOOL_NAMES,
  READ_TOOL_NAMES,
  MUTATE_TOOL_NAMES,
  TOOL_SCHEMAS,
  buildActiveToolSchemas,
} from "../../src/webmcp/schemas";
import { createWorld } from "../../src/sim/world";
import { TOOL_NODE_ORDER, manualUnlockToolNode } from "../../src/sim/agentPolicy";
import {
  BUILDING_CATALOG,
  MATERIAL_CATALOG,
  RECIPE_CATALOG,
  TECH_CATALOG,
} from "../../src/sim/catalog";

describe("WebMCP Tool Names", () => {
  it("should have exactly 13 tools in ALL_TOOL_NAMES", () => {
    expect(ALL_TOOL_NAMES).toHaveLength(13);
  });

  it("should have exactly 5 read tools", () => {
    expect(READ_TOOL_NAMES).toHaveLength(5);
    expect(READ_TOOL_NAMES).toEqual(
      expect.arrayContaining([
        "get_factory_summary",
        "inspect_region",
        "find_resources",
        "list_recipes",
        "get_metrics",
      ])
    );
  });

  it("should have exactly 8 mutate tools", () => {
    expect(MUTATE_TOOL_NAMES).toHaveLength(8);
    expect(MUTATE_TOOL_NAMES).toEqual(
      expect.arrayContaining([
        "place_building",
        "place_belt_line",
        "remove_area",
        "set_recipe",
        "rotate_building",
        "repair_all",
        "batch_actions",
        "unlock_tech",
      ])
    );
  });

  it("should not have duplicate tool names", () => {
    const uniqueNames = new Set(ALL_TOOL_NAMES);
    expect(uniqueNames.size).toBe(13);
  });
});

describe("Tool Schema Structure", () => {
  it("should have a schema entry for every tool name", () => {
    for (const toolName of ALL_TOOL_NAMES) {
      expect(TOOL_SCHEMAS[toolName]).toBeDefined();
    }
  });

  it("should have non-empty English descriptions for all tools", () => {
    for (const toolName of ALL_TOOL_NAMES) {
      const schema = TOOL_SCHEMAS[toolName];
      expect(schema.description).toBeDefined();
      expect(typeof schema.description).toBe("string");
      expect(schema.description.length).toBeGreaterThan(0);
      // Verify description is in English (no Japanese characters)
      expect(schema.description).not.toMatch(/[\u3040-\u309F\u30A0-\u30FF]/);
    }
  });

  it("should have valid JSON Schema object structure", () => {
    for (const toolName of ALL_TOOL_NAMES) {
      const schema = TOOL_SCHEMAS[toolName];
      expect(schema.inputSchema).toBeDefined();
      expect(typeof schema.inputSchema).toBe("object");
      expect((schema.inputSchema as Record<string, unknown>).type).toBe("object");
      expect((schema.inputSchema as Record<string, unknown>).properties).toBeDefined();
      expect(typeof (schema.inputSchema as Record<string, unknown>).properties).toBe("object");
    }
  });
});

describe("Read Tool Schemas", () => {
  it("get_factory_summary should have empty properties", () => {
    const schema = TOOL_SCHEMAS.get_factory_summary;
    const props = schema.inputSchema as Record<string, unknown>;
    expect(props.properties).toEqual({});
    expect(Array.isArray(props.required)).toBe(true);
    expect((props.required as string[]).length).toBe(0);
  });

  it("inspect_region should require x, y, width, height", () => {
    const schema = TOOL_SCHEMAS.inspect_region;
    const props = schema.inputSchema as Record<string, unknown>;
    expect(props.required).toEqual(["x", "y", "width", "height"]);
  });

  it("find_resources should have optional material (4 ores only), onlyAvailable, limit, and groupByCluster properties", () => {
    const schema = TOOL_SCHEMAS.find_resources;
    const props = schema.inputSchema as Record<string, unknown>;
    const properties = props.properties as Record<string, Record<string, unknown>>;
    expect(properties.material?.enum).toEqual(["iron_ore", "copper_ore", "coal", "silica_sand"]);
    expect(properties.onlyAvailable).toBeDefined();
    expect(properties.limit?.type).toBe("integer");
    expect(properties.groupByCluster?.type).toBe("boolean");
    expect(Array.isArray(props.required)).toBe(true);
    expect((props.required as string[]).length).toBe(0);
  });

  it("list_recipes should have optional onlyUnlocked property", () => {
    const schema = TOOL_SCHEMAS.list_recipes;
    const props = schema.inputSchema as Record<string, unknown>;
    expect((props.properties as Record<string, unknown>)?.onlyUnlocked).toBeDefined();
  });

  it("get_metrics should have optional windowTicks property", () => {
    const schema = TOOL_SCHEMAS.get_metrics;
    const props = schema.inputSchema as Record<string, unknown>;
    expect((props.properties as Record<string, unknown>)?.windowTicks).toBeDefined();
  });
});

describe("Mutate Tool Schemas", () => {
  it("place_building should require x, y, type, direction", () => {
    const schema = TOOL_SCHEMAS.place_building;
    const props = schema.inputSchema as Record<string, unknown>;
    expect(props.required).toEqual(["x", "y", "type", "direction"]);
  });

  it("place_building type should dynamically match BUILDING_CATALOG excluding 'hub' and including 'coal_generator'", () => {
    const schema = TOOL_SCHEMAS.place_building;
    const props = schema.inputSchema as Record<string, unknown>;
    const properties = props.properties as Record<string, Record<string, unknown>>;
    const typeEnum = properties.type?.enum as string[];
    const expectedTypes = Object.keys(BUILDING_CATALOG).filter((t) => t !== "hub");
    expect(typeEnum).toEqual(expectedTypes);
    expect(typeEnum).toContain("coal_generator");
    expect(typeEnum).not.toContain("hub");
    expect(properties.x?.type).toBe("integer");
    expect(properties.y?.type).toBe("integer");
    expect(properties.undergroundMode?.enum).toEqual(["in", "out"]);
  });

  it("place_building direction should have N, E, S, W and optional boolean replace", () => {
    const schema = TOOL_SCHEMAS.place_building;
    const props = schema.inputSchema as Record<string, unknown>;
    const properties = props.properties as Record<string, Record<string, unknown>>;
    const dirEnum = properties.direction?.enum as string[];
    expect(dirEnum).toEqual(["N", "E", "S", "W"]);
    expect(properties.replace?.type).toBe("boolean");
  });

  it("place_belt_line should require startX, startY, endX, endY, support optional direction, and document in-place belt updates", () => {
    const schema = TOOL_SCHEMAS.place_belt_line;
    const props = schema.inputSchema as Record<string, unknown>;
    const properties = props.properties as Record<string, Record<string, unknown>>;
    expect(props.required).toEqual(["startX", "startY", "endX", "endY"]);
    expect(properties.direction?.enum).toEqual(["N", "E", "S", "W"]);
    expect(schema.description).toContain("in-place");
  });

  it("remove_area should require x, y, width, height and document repair/thermal maintenance deductions", () => {
    const schema = TOOL_SCHEMAS.remove_area;
    const props = schema.inputSchema as Record<string, unknown>;
    expect(props.required).toEqual(["x", "y", "width", "height"]);
    expect(schema.description).toContain("faulted");
    expect(schema.description).toContain("high-heat");
  });

  it("set_recipe should require x, y, support filterMaterial anyOf (all materials + null), recipeId dynamic enum, and undergroundMode", () => {
    const schema = TOOL_SCHEMAS.set_recipe;
    const props = schema.inputSchema as Record<string, unknown>;
    const properties = props.properties as Record<string, Record<string, unknown>>;
    expect(props.required).toEqual(["x", "y"]);
    expect(properties.recipeId?.enum).toEqual(Object.keys(RECIPE_CATALOG));
    expect(properties.filterMaterial?.anyOf).toEqual([
      { type: "string", enum: Object.keys(MATERIAL_CATALOG) },
      { type: "null" },
    ]);
    expect(properties.undergroundMode?.enum).toEqual(["in", "out"]);
  });

  it("rotate_building and repair_all should expose valid schemas with integer coords", () => {
    const rot = TOOL_SCHEMAS.rotate_building.inputSchema as Record<string, unknown>;
    const rotProps = rot.properties as Record<string, Record<string, unknown>>;
    expect(rot.required).toEqual(["x", "y"]);
    expect(rotProps.x?.type).toBe("integer");
    expect(rotProps.y?.type).toBe("integer");
    expect(rotProps.direction?.enum).toEqual(["N", "E", "S", "W"]);

    const rep = TOOL_SCHEMAS.repair_all.inputSchema as Record<string, unknown>;
    expect(rep.properties).toEqual({});
    expect(rep.required).toEqual([]);
  });

  it("batch_actions should require actions array and support rotate_building and unlock_tech", () => {
    const schema = TOOL_SCHEMAS.batch_actions;
    const props = schema.inputSchema as Record<string, unknown>;
    const items = ((props.properties as Record<string, unknown>)?.actions as Record<string, unknown>)?.items as Record<string, unknown>;
    const kindEnum = ((items?.properties as Record<string, unknown>)?.kind as Record<string, unknown>)?.enum as string[];
    expect(kindEnum).toEqual([
      "place_building",
      "place_belt_line",
      "remove_area",
      "set_recipe",
      "rotate_building",
      "unlock_tech",
    ]);
    expect(props.required).toEqual(["actions"]);
    expect((props.properties as Record<string, unknown>)?.atomic).toBeDefined();
  });

  it("unlock_tech should require techId", () => {
    const schema = TOOL_SCHEMAS.unlock_tech;
    const props = schema.inputSchema as Record<string, unknown>;
    expect(props.required).toEqual(["techId"]);
  });

  it("unlock_tech techId should dynamically match TECH_CATALOG + endless_mining + endless_crafting", () => {
    const schema = TOOL_SCHEMAS.unlock_tech;
    const props = schema.inputSchema as Record<string, unknown>;
    const techIdEnum = ((props.properties as Record<string, unknown>)?.techId as Record<string, unknown>)
      .enum as string[];
    expect(techIdEnum).toEqual([
      ...Object.keys(TECH_CATALOG),
      "endless_mining",
      "endless_crafting",
    ]);
  });

  it("uses type: 'integer' on all coordinate, dimension, limit, and windowTicks properties", () => {
    const checkInt = (tool: keyof typeof TOOL_SCHEMAS, prop: string) => {
      const schema = TOOL_SCHEMAS[tool].inputSchema as Record<string, unknown>;
      const p = (schema.properties as Record<string, Record<string, unknown>>)[prop];
      expect(p?.type).toBe("integer");
    };
    checkInt("inspect_region", "x");
    checkInt("inspect_region", "y");
    checkInt("inspect_region", "width");
    checkInt("inspect_region", "height");
    checkInt("get_metrics", "windowTicks");
    checkInt("place_belt_line", "startX");
    checkInt("place_belt_line", "endY");
    checkInt("remove_area", "width");
    checkInt("remove_area", "height");
    checkInt("set_recipe", "x");
    checkInt("set_recipe", "y");
  });
});

describe("Schema additionalProperties constraint", () => {
  it("all schemas should have additionalProperties set to false", () => {
    for (const toolName of ALL_TOOL_NAMES) {
      const schema = TOOL_SCHEMAS[toolName];
      const props = schema.inputSchema as Record<string, unknown>;
      expect(props.additionalProperties).toBe(false);
    }
  });
});

describe("buildActiveToolSchemas", () => {
  it("returns 7 baseline tools with 7x7 inspect limit on fresh world and expands dynamically as nodes unlock", () => {
    const world = createWorld(42);
    world.researchPoints = 5000;
    world.stockpile = {
      iron_plate: 500,
      copper_plate: 500,
      iron_gear: 500,
      copper_wire: 500,
      steel_plate: 500,
      circuit_board: 500,
    };

    const baseline = buildActiveToolSchemas(world);
    expect(baseline.map((s) => s.name)).toEqual([
      "get_factory_summary",
      "inspect_region",
      "list_recipes",
      "place_building",
      "remove_area",
      "set_recipe",
      "unlock_tech",
    ]);
    const inspectBase = baseline.find((s) => s.name === "inspect_region")!;
    expect(inspectBase.description).toContain("7x7");

    expect(manualUnlockToolNode(world, "tool_survey").success).toBe(true);
    const afterSurvey = buildActiveToolSchemas(world);
    expect(afterSurvey.map((s) => s.name)).toContain("find_resources");
    expect(afterSurvey.find((s) => s.name === "inspect_region")!.description).toContain("11x11");

    for (const nodeId of TOOL_NODE_ORDER) {
      manualUnlockToolNode(world, nodeId);
    }
    const allUnlocked = buildActiveToolSchemas(world);
    expect(allUnlocked).toHaveLength(13);
    expect(allUnlocked.find((s) => s.name === "inspect_region")!.description).toContain("24x24");
    expect(allUnlocked.find((s) => s.name === "remove_area")!.description).toContain("16x16");
    expect(allUnlocked.find((s) => s.name === "batch_actions")!.description).toContain("32");

    for (const schema of allUnlocked) {
      expect(schema.description).not.toMatch(/[\u3040-\u309F\u30A0-\u30FF]/);
    }
  });

  it("includes Wave 1 variantId and outputSplit schemas on place_building, place_belt_line, and set_recipe", () => {
    const pbProps = (TOOL_SCHEMAS.place_building.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
    expect(pbProps.variantId?.enum).toEqual(
      expect.arrayContaining([
        "standard",
        "strip_excavator",
        "deep_bore",
        "arc_smelter",
        "recuperative_kiln",
        "press_assembler",
        "cleanroom_fab",
        "express_belt",
        "buffer_belt",
        "steam_turbine",
        "solar_array",
      ])
    );
    expect(pbProps.outputSplit?.enum).toEqual(["balanced", "slag_right"]);

    const pblProps = (TOOL_SCHEMAS.place_belt_line.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
    expect(pblProps.variantId?.enum).toEqual(["standard", "express_belt", "buffer_belt"]);

    const srProps = (TOOL_SCHEMAS.set_recipe.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;
    expect(srProps.outputSplit?.enum).toEqual(["balanced", "slag_right"]);
  });

  it("attaches readOnlyHint annotations across TOOL_SCHEMAS and buildActiveToolSchemas without leaking mutations", () => {
    const expectedRead = {
      readOnlyHint: true,
      consequentialHint: false,
      untrustedContentHint: false,
    };
    const expectedMutate = {
      readOnlyHint: false,
      consequentialHint: false,
      untrustedContentHint: false,
    };

    for (const name of READ_TOOL_NAMES) {
      expect(TOOL_SCHEMAS[name].annotations).toEqual(expectedRead);
    }
    for (const name of MUTATE_TOOL_NAMES) {
      expect(TOOL_SCHEMAS[name].annotations).toEqual(expectedMutate);
    }

    const world = createWorld(42);
    world.researchPoints = 5000;
    world.stockpile = {
      iron_plate: 500,
      copper_plate: 500,
      iron_gear: 500,
      copper_wire: 500,
      steel_plate: 500,
      circuit_board: 500,
    };
    for (const nodeId of TOOL_NODE_ORDER) {
      expect(manualUnlockToolNode(world, nodeId).success).toBe(true);
    }

    const active = buildActiveToolSchemas(world);
    expect(active).toHaveLength(13);
    for (const schema of active) {
      if ((READ_TOOL_NAMES as readonly string[]).includes(schema.name)) {
        expect(schema.annotations).toEqual(expectedRead);
      } else {
        expect(schema.annotations).toEqual(expectedMutate);
      }
    }

    // Mutating returned annotations must not affect TOOL_SCHEMAS
    const summarySchema = active.find((s) => s.name === "get_factory_summary")!;
    summarySchema.annotations.readOnlyHint = false;
    summarySchema.annotations.consequentialHint = true;
    expect(TOOL_SCHEMAS.get_factory_summary.annotations).toEqual(expectedRead);
  });
});
