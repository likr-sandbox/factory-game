// Inspector UI tests - Lightweight Node stubs, no jsdom or happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createInspector } from "../../src/ui/inspector";
import { createWorld } from "../../src/sim/world";
import { MATERIAL_CATALOG, RECIPE_CATALOG } from "../../src/sim/catalog";
import type { BuildingState, WorldState } from "../../src/sim/types";

class MockElement {
  public tagName: string;
  public children: MockElement[] = [];
  public textContent = "";
  public value = "";
  public disabled = false;
  public className = "";
  public style: Record<string, string> = {};
  public parentNode: MockElement | null = null;
  public ownerDocument: MockDocument | null = null;
  private listeners: Record<string, Array<(e: unknown) => void>> = {};

  constructor(tagName = "div") {
    this.tagName = tagName.toLowerCase();
  }

  get innerHTML(): string {
    return "";
  }
  set innerHTML(_v: string) {
    for (const child of this.children) {
      child.parentNode = null;
    }
    this.children = [];
  }

  appendChild(child: MockElement): MockElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child: MockElement): MockElement {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  addEventListener(event: string, handler: (e: unknown) => void): void {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event]!.push(handler);
  }

  dispatchEvent(event: string, payload: unknown = { target: this }): void {
    for (const handler of this.listeners[event] ?? []) {
      handler(payload);
    }
  }
}

class MockDocument {
  createElement(tag: string): MockElement {
    const el = new MockElement(tag);
    el.ownerDocument = this;
    return el;
  }
}

function addBuilding(
  world: WorldState,
  x: number,
  y: number,
  type: BuildingState["type"],
  extra: Partial<BuildingState> = {}
): BuildingState {
  const id = `b_${world.nextBuildingId++}`;
  const b: BuildingState = {
    id,
    type,
    x,
    y,
    direction: "E",
    inputBuffer: {},
    outputBuffer: {},
    beltItems: [],
    craftProgress: 0,
    roundRobinIndex: 0,
    faulted: false,
    load: 0,
    idleTicks: 0,
    blockedTicks: 0,
    ...extra,
  };
  world.buildings[id] = b;
  world.tiles[y]![x]!.buildingId = id;
  return b;
}

describe("createInspector", () => {
  let container: MockElement;

  beforeEach(() => {
    container = new MockElement("div");
    container.ownerDocument = new MockDocument();
  });

  it("populates filter_splitter select with all 14 materials including slag and dispatches null for '- なし -'", () => {
    const onRepair = vi.fn();
    const onSetRecipe = vi.fn();
    const onSetFilter = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair,
      onSetRecipe,
      onSetFilter,
    });

    const world = createWorld(42);
    addBuilding(world, 5, 5, "filter_splitter", { filterMaterial: "slag" });

    handle.update(world, { x: 5, y: 5 });

    const panel = container.children[0]!;
    const selects = panel.children.filter((c) => c.tagName === "select");
    const filterSelect = selects[1]!;

    const allMaterials = Object.keys(MATERIAL_CATALOG);
    expect(allMaterials).toHaveLength(14);

    // First option is "- なし -" with value "", followed by all 14 materials
    expect(filterSelect.children).toHaveLength(1 + allMaterials.length);
    expect(filterSelect.children[0]!.value).toBe("");
    expect(filterSelect.children[0]!.textContent).toBe("- なし -");

    const optionValues = filterSelect.children.slice(1).map((opt) => opt.value);
    expect(optionValues).toEqual(expect.arrayContaining(allMaterials));
    expect(optionValues).toContain("slag");
    expect(filterSelect.value).toBe("slag");

    // Selecting "- なし -" dispatches onSetFilter(5, 5, null)
    filterSelect.value = "";
    filterSelect.dispatchEvent("change", { target: filterSelect });
    expect(onSetFilter).toHaveBeenCalledWith(5, 5, null);

    // Selecting a concrete material dispatches that MaterialId
    filterSelect.value = "copper_wire";
    filterSelect.dispatchEvent("change", { target: filterSelect });
    expect(onSetFilter).toHaveBeenCalledWith(5, 5, "copper_wire");

    handle.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("refreshes recipe option.disabled dynamically after tech unlock without crashing on empty '' placeholder option", () => {
    const onRepair = vi.fn();
    const onSetRecipe = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair,
      onSetRecipe,
    });

    const world = createWorld(42);
    addBuilding(world, 6, 6, "smelter", { recipeId: "iron_plate" });

    // Initial update: steel_plate is locked
    handle.update(world, { x: 6, y: 6 });

    const panel = container.children[0]!;
    const recipeSelect = panel.children.find((c) => c.tagName === "select")!;
    const emptyOpt = recipeSelect.children.find((o) => o.value === "")!;
    const steelOptBefore = recipeSelect.children.find((o) => o.value === "steel_plate")!;
    const ironOptBefore = recipeSelect.children.find((o) => o.value === "iron_plate")!;

    expect(emptyOpt).toBeTruthy();
    expect(emptyOpt.disabled).toBe(false);
    expect(ironOptBefore.disabled).toBe(false);
    expect(steelOptBefore.disabled).toBe(true);

    // Unlock advanced_smelting (which unlocks steel_plate & silicon_wafer) and update SAME smelter type
    world.unlockedTechs.push("advanced_smelting");
    expect(() => handle.update(world, { x: 6, y: 6 })).not.toThrow();

    const steelOptAfter = recipeSelect.children.find((o) => o.value === "steel_plate")!;
    expect(steelOptAfter.disabled).toBe(false);
    expect(emptyOpt.disabled).toBe(false);

    // Also verify all smelter recipes are represented
    const smelterRecipeIds = Object.values(RECIPE_CATALOG)
      .filter((r) => r.building === "smelter")
      .map((r) => r.id);
    const renderedIds = recipeSelect.children.slice(1).map((o) => o.value);
    expect(renderedIds).toEqual(expect.arrayContaining(smelterRecipeIds));

    handle.destroy();
  });

  it("handles .options array on select elements, repair button, close button, and unknown building type fallback", () => {
    const onRepair = vi.fn();
    const onSetRecipe = vi.fn();
    const onClose = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair,
      onSetRecipe,
      onClose,
    });

    const panel = container.children[0]!;
    const recipeSelect = panel.children.find((c) => c.tagName === "select")!;
    // Simulate browser HTMLSelectElement where .options mirrors .children
    Object.defineProperty(recipeSelect, "options", {
      get: () => recipeSelect.children,
    });

    const world = createWorld(42);
    addBuilding(world, 7, 7, "assembler", { faulted: true });
    handle.update(world, { x: 7, y: 7 });

    const circuitOpt = recipeSelect.children.find((o) => o.value === "circuit_board")!;
    expect(circuitOpt.disabled).toBe(true);

    world.unlockedTechs.push("electronics");
    handle.update(world, { x: 7, y: 7 });
    expect(circuitOpt.disabled).toBe(false);

    // Repair button & close button callbacks
    const repairBtn = panel.children.find((c) => c.tagName === "button" && c.textContent === "修理")!;
    repairBtn.dispatchEvent("click");
    expect(onRepair).toHaveBeenCalledWith(7, 7);

    const header = panel.children[0]!;
    const closeBtn = header.children.find((c) => c.className === "inspector-close-btn")!;
    closeBtn.dispatchEvent("click");
    expect(onClose).toHaveBeenCalledTimes(1);

    // Unknown building type falls back to building.type string instead of throwing
    addBuilding(world, 8, 8, "custom_machine" as unknown as BuildingState["type"]);
    handle.update(world, { x: 8, y: 8 });
    const infoDiv = panel.children[1]!;
    expect(infoDiv.textContent).toContain("custom_machine");

    // coal_generator displays remaining fuel ticks and seconds
    addBuilding(world, 9, 9, "coal_generator", { fuelTicksRemaining: 120 });
    handle.update(world, { x: 9, y: 9 });
    expect(infoDiv.textContent).toContain("石炭火力");
    expect(infoDiv.textContent).toContain("120t");
    expect(infoDiv.textContent).toContain("2.0秒");

    // sensor displays 3x3 alerts, clean status, low power pause, and sensor fault status
    const sensorWorld = createWorld(42);
    const sensor = addBuilding(sensorWorld, 10, 10, "sensor");
    const sensorAlertDiv = panel.children[panel.children.length - 1]!;
    // Clean initially
    handle.update(sensorWorld, { x: 10, y: 10 });
    expect(sensorAlertDiv.textContent).toContain("異常なし");

    // 3x3 neighbor high_load, jam, low_deposit
    addBuilding(sensorWorld, 9, 9, "smelter", { load: 5000 });
    addBuilding(sensorWorld, 11, 10, "belt", { blockedTicks: 180 });
    sensorWorld.tiles[11]![10]!.deposit = { material: "iron_ore", remaining: 5, initialAmount: 100 };
    addBuilding(sensorWorld, 10, 11, "miner");
    handle.update(sensorWorld, { x: 10, y: 10 });
    expect(sensorAlertDiv.textContent).toContain("高負荷");
    expect(sensorAlertDiv.textContent).toContain("詰まり");
    expect(sensorAlertDiv.textContent).toContain("鉱脈残少");

    // Low power pauses sensor
    sensorWorld.power = { supplyKw: 10, demandKw: 100, powerRatio: 0.4, generatorCount: 0, activeGeneratorCount: 0 };
    handle.update(sensorWorld, { x: 10, y: 10 });
    expect(sensorAlertDiv.textContent).toContain("電力不足のため停止");

    // Faulted sensor overrides alerts
    sensor.faulted = true;
    handle.update(sensorWorld, { x: 10, y: 10 });
    expect(sensorAlertDiv.textContent).toContain("センサー故障中");

    // Mineral deposit readout on empty tile without building + undergroundMode switcher callback
    const onSetUndergroundMode = vi.fn();
    const ugContainer = new MockElement("div");
    ugContainer.ownerDocument = new MockDocument();
    const ugHandle = createInspector(ugContainer as unknown as HTMLElement, {
      onRepair,
      onSetRecipe,
      onSetUndergroundMode,
    });
    const ugWorld = createWorld(42);
    ugWorld.tiles[4]![4]!.deposit = { material: "copper_ore", remaining: 300, initialAmount: 600 };
    ugWorld.tiles[4]![4]!.buildingId = null;
    ugHandle.update(ugWorld, { x: 4, y: 4 });

    const ugPanel = ugContainer.children[0]!;
    expect(ugPanel.style.display).toBe("");
    const depositDiv = ugPanel.children.find((c) => c.className === "inspector-deposit-info")!;
    expect(depositDiv.style.display).toBe("block");
    expect(depositDiv.textContent).toContain("銅鉱石");
    expect(depositDiv.textContent).toContain("300");
    expect(depositDiv.textContent).toContain("50%");

    addBuilding(ugWorld, 5, 4, "underground_belt", { undergroundMode: "in" });
    ugHandle.update(ugWorld, { x: 5, y: 4 });
    const ugSelect = ugPanel.children.find((c) => c.className === "inspector-underground-select")!;
    expect(ugSelect.style.display).toBe("block");
    expect(ugSelect.value).toBe("in");
    ugSelect.value = "out";
    ugSelect.dispatchEvent("change", { target: ugSelect });
    expect(onSetUndergroundMode).toHaveBeenCalledWith(5, 4, "out");
    ugHandle.destroy();

    handle.destroy();
  });
});
