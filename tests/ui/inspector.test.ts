// Inspector UI tests - Lightweight Node stubs, no jsdom or happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createInspector } from "../../src/ui/inspector";
import { createWorld } from "../../src/sim/world";
import { MATERIAL_CATALOG, RECIPE_CATALOG } from "../../src/sim/catalog";
import { OVERLOAD_THRESHOLD, SENSOR_NORMAL_CLAMP_RATIO } from "../../src/sim/reliability";
import { appendUtilizationSample, ensureBuildingUtilizationHistory, UTILIZATION_STATE_ACTIVE, UTILIZATION_STATE_BLOCKED, UTILIZATION_STATE_STARVED } from "../../src/sim/utilization";
import type { BuildingState, WorldState } from "../../src/sim/types";

async function readInspectorSource(): Promise<string> {
  const fsSpec = ["node", "fs"].join(":");
  const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
    readFileSync: (path: URL, encoding: string) => string;
  };
  return fsMod.readFileSync(new URL("../../src/ui/inspector.ts", import.meta.url), "utf8");
}

class MockElement {
  public tagName: string;
  public children: MockElement[] = [];
  public textContent = "";
  public value = "";
  public disabled = false;
  public type = "";
  public title = "";
  public width = 0;
  public height = 0;
  public className = "";
  public style: Record<string, string> = {};
  public parentNode: MockElement | null = null;
  public ownerDocument: MockDocument | null = null;
  public attributes = new Map<string, string>();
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

  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }

  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }

  classList = {
    add: (cls: string) => {
      const parts = this.className.split(/\s+/).filter(Boolean);
      if (!parts.includes(cls)) {
        parts.push(cls);
        this.className = parts.join(" ");
      }
    },
    remove: (cls: string) => {
      this.className = this.className
        .split(/\s+/)
        .filter((c) => c && c !== cls)
        .join(" ");
    },
    contains: (cls: string) => this.className.split(/\s+/).includes(cls),
    toggle: (cls: string, force?: boolean): boolean => {
      const has = this.classList.contains(cls);
      const next = force ?? !has;
      if (next) this.classList.add(cls);
      else this.classList.remove(cls);
      return next;
    },
  };

  getContext(): Record<string, unknown> {
    return new Proxy(
      {
        canvas: this,
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 1,
        globalAlpha: 1,
      } as Record<string, unknown>,
      {
        get(target, prop: string) {
          if (prop in target) return target[prop];
          const fn = vi.fn();
          target[prop] = fn;
          return fn;
        },
      }
    );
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

  querySelectorAll(selector: string): MockElement[] {
    const results: MockElement[] = [];
    const matches = (el: MockElement): boolean => {
      const attrExact = selector.match(/^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/);
      if (attrExact) {
        return el.getAttribute(attrExact[1]!) === attrExact[2]!;
      }
      const attrPresence = selector.match(/^\[([a-zA-Z0-9_-]+)\]$/);
      if (attrPresence) {
        return el.getAttribute(attrPresence[1]!) !== null;
      }
      if (selector.startsWith(".")) {
        return el.classList.contains(selector.slice(1));
      }
      return el.tagName === selector.toLowerCase();
    };
    const walk = (node: MockElement) => {
      for (const child of node.children) {
        if (matches(child)) results.push(child);
        walk(child);
      }
    };
    walk(this);
    return results;
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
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

  it("populates filter_splitter 5x3 chip grid with 'なし' + all 14 materials with 16x16 icons and dispatches null / MaterialId", () => {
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
    const filterGrid = panel.querySelector('[data-testid="inspector-filter-chips"]')!;
    expect(filterGrid.classList.contains("filter-chip-grid")).toBe(true);

    const filterChips = filterGrid.querySelectorAll("[data-filter-material]");
    const allMaterials = Object.keys(MATERIAL_CATALOG);
    expect(allMaterials).toHaveLength(14);
    expect(filterChips).toHaveLength(1 + allMaterials.length);

    // First chip is "なし" with data-filter-material=""
    expect(filterChips[0]!.getAttribute("data-filter-material")).toBe("");
    expect(filterChips[0]!.textContent).toBe("なし");

    const chipMaterials = filterChips.slice(1).map((c) => c.getAttribute("data-filter-material"));
    expect(chipMaterials).toEqual(expect.arrayContaining(allMaterials));
    expect(chipMaterials).toContain("slag");

    // Material chips have 16x16 canvas icons
    const slagChip = filterChips.find((c) => c.getAttribute("data-filter-material") === "slag")!;
    const slagIcon = slagChip.querySelector("canvas")!;
    expect(slagIcon).toBeTruthy();
    expect(slagIcon.width).toBe(16);
    expect(slagIcon.height).toBe(16);
    expect(slagChip.classList.contains("active")).toBe(true);
    expect(slagChip.getAttribute("aria-pressed")).toBe("true");

    // Clicking "なし" dispatches onSetFilter(5, 5, null)
    filterChips[0]!.dispatchEvent("click");
    expect(onSetFilter).toHaveBeenCalledWith(5, 5, null);

    // Clicking a concrete material chip dispatches that MaterialId
    const copperWireChip = filterChips.find(
      (c) => c.getAttribute("data-filter-material") === "copper_wire"
    )!;
    copperWireChip.dispatchEvent("click");
    expect(onSetFilter).toHaveBeenCalledWith(5, 5, "copper_wire");

    handle.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("renders recipe chips with 16x16 output icons and refreshes disabled state dynamically after tech unlock", () => {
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
    const recipeGroup = panel.querySelector('[data-testid="inspector-recipe-chips"]')!;
    const chips = recipeGroup.querySelectorAll("[data-recipe-id]");

    const steelChipBefore = chips.find((c) => c.getAttribute("data-recipe-id") === "steel_plate")!;
    const ironChipBefore = chips.find((c) => c.getAttribute("data-recipe-id") === "iron_plate")!;

    expect(ironChipBefore.disabled).toBe(false);
    expect(ironChipBefore.classList.contains("active")).toBe(true);
    expect(ironChipBefore.getAttribute("aria-pressed")).toBe("true");
    expect(steelChipBefore.disabled).toBe(true);

    // Output icon canvas is 16x16
    const ironIcon = ironChipBefore.querySelector("canvas")!;
    expect(ironIcon).toBeTruthy();
    expect(ironIcon.width).toBe(16);
    expect(ironIcon.height).toBe(16);

    // Locked chip click should not dispatch
    steelChipBefore.dispatchEvent("click");
    expect(onSetRecipe).not.toHaveBeenCalled();

    // Unlock advanced_smelting and update SAME smelter type
    world.unlockedTechs.push("advanced_smelting");
    expect(() => handle.update(world, { x: 6, y: 6 })).not.toThrow();

    const steelChipAfter = recipeGroup.querySelector('[data-recipe-id="steel_plate"]')!;
    expect(steelChipAfter.disabled).toBe(false);
    steelChipAfter.dispatchEvent("click");
    expect(onSetRecipe).toHaveBeenCalledWith(6, 6, "steel_plate");

    // Verify all smelter recipes are represented
    const smelterRecipeIds = Object.values(RECIPE_CATALOG)
      .filter((r) => r.building === "smelter")
      .map((r) => r.id);
    const renderedIds = chips.map((c) => c.getAttribute("data-recipe-id"));
    expect(renderedIds).toEqual(expect.arrayContaining(smelterRecipeIds));

    handle.destroy();
  });

  it("renders header 32x32 building icon, LED statuses, repair/close/action callbacks, buffers, meters with 55% threshold, and underground chips", () => {
    const onRepair = vi.fn();
    const onSetRecipe = vi.fn();
    const onRotate = vi.fn();
    const onEyedrop = vi.fn();
    const onDemolish = vi.fn();
    const onClose = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair,
      onSetRecipe,
      onRotate,
      onEyedrop,
      onDemolish,
      onClose,
    });

    const panel = container.children[0]!;
    const world = createWorld(42);
    addBuilding(world, 7, 7, "assembler", {
      direction: "S",
      faulted: true,
      recipeId: "iron_gear",
      craftProgress: 30,
      load: Math.round(OVERLOAD_THRESHOLD * SENSOR_NORMAL_CLAMP_RATIO), // 3960 (55%)
      inputBuffer: { iron_plate: 4 },
      outputBuffer: { iron_gear: 2 },
    });
    handle.update(world, { x: 7, y: 7 });

    // Header 32x32 building preview canvas, title, coord, dir badge, LED, close button
    const header = panel.querySelector(".inspector-header")!;
    const previewCanvas = header.querySelector("canvas")!;
    expect(previewCanvas).toBeTruthy();
    expect(previewCanvas.width).toBe(32);
    expect(previewCanvas.height).toBe(32);
    expect(header.querySelector(".inspector-title")!.textContent).toBe("組立機");
    expect(header.querySelector(".inspector-coord")!.textContent).toBe("(7, 7)");
    expect(header.querySelector(".inspector-dir-badge")!.textContent).toBe("S");
    const led = header.querySelector('[data-testid="inspector-led"]')!;
    expect(led.getAttribute("data-status")).toBe("fault");

    // Input/Output buffers with 16x16 material icons
    const buffers = panel.querySelector('[data-testid="inspector-buffers"]')!;
    expect(buffers.style.display).toBe("flex");
    const bufferChips = buffers.querySelectorAll(".inspector-buffer-chip");
    expect(bufferChips).toHaveLength(2);
    expect(bufferChips[0]!.querySelector("canvas")!.width).toBe(16);
    expect(bufferChips[0]!.querySelector("span")!.textContent).toContain("×4");
    expect(bufferChips[1]!.querySelector("span")!.textContent).toContain("×2");

    // Craft progress & Thermal load bar with 55% threshold marker (3960 / 7200)
    const progressFill = panel.querySelector(".inspector-progress-fill")!;
    expect(progressFill.style.width).toBe("50%");
    const loadFill = panel.querySelector(".inspector-load-fill")!;
    expect(loadFill.style.width).toBe("55%");
    const thresholdMarker = panel.querySelector('[data-testid="inspector-threshold-55"]')!;
    expect(thresholdMarker).toBeTruthy();
    expect(thresholdMarker.getAttribute("data-threshold")).toBe("3960");
    expect(thresholdMarker.getAttribute("data-max")).toBe("7200");

    // Repair button uses SVG wrench icon (no emoji tofu) + repair cost, and action footer buttons
    const repairBtn = panel.querySelector('[data-testid="inspector-repair-btn"]')!;
    expect(repairBtn.style.display).toBe("block");
    expect(repairBtn.querySelector("svg")).toBeTruthy();
    const repairLabel = repairBtn.querySelector(".inspector-repair-label")!;
    expect(repairLabel.textContent).not.toContain("🔧");
    expect(repairLabel.textContent).toContain("修理");
    expect(repairLabel.textContent).toContain("鉄板×2");
    repairBtn.dispatchEvent("click");
    expect(onRepair).toHaveBeenCalledWith(7, 7);

    // Active recipe spec readout & recipe chip spec details
    const recipeSpecEl = panel.querySelector('[data-testid="inspector-recipe-spec"]')!;
    expect(recipeSpecEl.style.display).toBe("block");
    expect(recipeSpecEl.textContent).toContain("鉄歯車製造");
    expect(recipeSpecEl.textContent).toContain("60/分");
    expect(recipeSpecEl.textContent).toContain("20kW");

    const rotateBtn = panel.querySelector('[data-testid="inspector-rotate-btn"]')!;
    const eyedropBtn = panel.querySelector('[data-testid="inspector-eyedrop-btn"]')!;
    const demolishBtn = panel.querySelector('[data-testid="inspector-demolish-btn"]')!;
    rotateBtn.dispatchEvent("click");
    eyedropBtn.dispatchEvent("click");
    demolishBtn.dispatchEvent("click");
    expect(onRotate).toHaveBeenCalledWith(7, 7);
    expect(onEyedrop).toHaveBeenCalledWith(7, 7);
    expect(onDemolish).toHaveBeenCalledWith(7, 7);

    const closeBtn = header.querySelector('[data-testid="inspector-close-btn"]')!;
    closeBtn.dispatchEvent("click");
    expect(onClose).toHaveBeenCalledTimes(1);

    // Non-faulted building without sensor shows "センサー未保護" and hides 55% threshold marker
    addBuilding(world, 7, 8, "smelter", { faulted: false, load: 3960 });
    handle.update(world, { x: 7, y: 8 });
    expect(led.getAttribute("data-status")).toBe("warn");
    expect(panel.querySelector('[data-testid="inspector-threshold-55"]')!.style.display).toBe("none");
    const loadLabelTextUnprotected = panel.querySelector(".inspector-load-bar")!.parentNode!.querySelector(".inspector-meter-label")!.children[0]!.textContent;
    expect(loadLabelTextUnprotected).toContain("センサー未保護");

    // Placing a nearby sensor within 3x3 shows "センサー保護上限 55%" (without raw tick constant 3960) and displays 55% marker
    addBuilding(world, 8, 8, "sensor", { faulted: false });
    handle.update(world, { x: 7, y: 8 });
    expect(panel.querySelector('[data-testid="inspector-threshold-55"]')!.style.display).toBe("block");
    const loadLabelTextProtected = panel.querySelector(".inspector-load-bar")!.parentNode!.querySelector(".inspector-meter-label")!.children[0]!.textContent;
    expect(loadLabelTextProtected).toContain("センサー保護上限 55%");
    expect(loadLabelTextProtected).not.toContain("3960");

    addBuilding(world, 7, 9, "smelter", { faulted: false, load: 100 });
    handle.update(world, { x: 7, y: 9 });
    expect(led.getAttribute("data-status")).toBe("ok");

    // Assembler recipe unlock dynamic refresh
    world.unlockedTechs.push("electronics");
    handle.update(world, { x: 7, y: 7 });
    const circuitChip = panel.querySelector('[data-recipe-id="circuit_board"]')!;
    expect(circuitChip.disabled).toBe(false);

    // Unknown building type falls back to building.type string instead of throwing
    addBuilding(world, 8, 8, "custom_machine" as unknown as BuildingState["type"]);
    handle.update(world, { x: 8, y: 8 });
    const infoDiv = panel.querySelector(".inspector-info")!;
    expect(infoDiv.textContent).toContain("custom_machine");

    // coal_generator displays remaining fuel in seconds (without raw internal ticks) and fuel bar
    addBuilding(world, 9, 9, "coal_generator", { fuelTicksRemaining: 120 });
    handle.update(world, { x: 9, y: 9 });
    expect(infoDiv.textContent).toContain("石炭火力");
    expect(infoDiv.textContent).toContain("残り燃料: 2.0秒");
    expect(infoDiv.textContent).not.toMatch(/\b\d+t\b/);
    expect(panel.querySelector(".inspector-fuel-fill")!.style.width).toBe("50%");

    // sensor displays 3x3 alerts, clean status, low power pause, and sensor fault status
    const sensorWorld = createWorld(42);
    const sensor = addBuilding(sensorWorld, 10, 10, "sensor");
    const sensorAlertDiv = panel.querySelector('[data-testid="inspector-sensor-alert"]')!;
    handle.update(sensorWorld, { x: 10, y: 10 });
    expect(sensorAlertDiv.textContent).toContain("異常なし");

    addBuilding(sensorWorld, 9, 9, "smelter", { load: 5000 });
    addBuilding(sensorWorld, 11, 10, "belt", { blockedTicks: 180 });
    sensorWorld.tiles[11]![10]!.deposit = { material: "iron_ore", remaining: 5, initialAmount: 100 };
    addBuilding(sensorWorld, 10, 11, "miner");
    handle.update(sensorWorld, { x: 10, y: 10 });
    expect(sensorAlertDiv.textContent).toContain("高負荷");
    expect(sensorAlertDiv.textContent).toContain("詰まり");
    expect(sensorAlertDiv.textContent).toContain("鉱脈残少");

    sensorWorld.power = { supplyKw: 10, demandKw: 100, powerRatio: 0.4, generatorCount: 0, activeGeneratorCount: 0 };
    handle.update(sensorWorld, { x: 10, y: 10 });
    expect(sensorAlertDiv.textContent).toContain("電力不足のため停止");

    sensor.faulted = true;
    handle.update(sensorWorld, { x: 10, y: 10 });
    expect(sensorAlertDiv.textContent).toContain("センサー故障中");

    // Mineral deposit readout + bar on empty tile, plus undergroundMode chips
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
    const depositDiv = ugPanel.querySelector('[data-testid="inspector-deposit-info"]')!;
    expect(depositDiv.style.display).toBe("block");
    expect(depositDiv.textContent).toContain("銅鉱石");
    expect(depositDiv.textContent).toContain("300");
    expect(depositDiv.textContent).toContain("50%");
    expect(ugPanel.querySelector(".inspector-deposit-fill")!.style.width).toBe("50%");

    addBuilding(ugWorld, 5, 4, "underground_belt", { undergroundMode: "in" });
    ugHandle.update(ugWorld, { x: 5, y: 4 });
    const inChip = ugPanel.querySelector('[data-underground-mode="in"]')!;
    const outChip = ugPanel.querySelector('[data-underground-mode="out"]')!;
    expect(inChip.classList.contains("active")).toBe(true);
    expect(outChip.classList.contains("active")).toBe(false);
    outChip.dispatchEvent("click");
    expect(onSetUndergroundMode).toHaveBeenCalledWith(5, 4, "out");
    ugHandle.destroy();

    handle.destroy();
  });

  it("contains zero inline style.cssText, zero legacy colors, zero <select> elements, and zero Phaser imports", async () => {
    const source = await readInspectorSource();
    expect(source).not.toMatch(/style\.cssText/);
    expect(source).not.toMatch(/#1a1a2e|#16213e|#0f3460|#e94560|#4a4a6a/i);
    expect(source).not.toMatch(/createElement\(["']select["']\)/);
    expect(source).not.toMatch(/from\s+["']phaser["']/);
    expect(source).not.toMatch(/BUILDING_NAMES/);
  });

  it("displays 600-tick rolling utilization and theoretical output for tracked buildings and omits it for sensor/hub", () => {
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe: vi.fn(),
    });
    const world = createWorld(42);
    const smelter = addBuilding(world, 8, 8, "smelter", { recipeId: "iron_plate" });
    const history = ensureBuildingUtilizationHistory(smelter);
    for (let i = 0; i < 6; i++) appendUtilizationSample(history, UTILIZATION_STATE_ACTIVE);
    for (let i = 0; i < 3; i++) appendUtilizationSample(history, UTILIZATION_STATE_STARVED);
    appendUtilizationSample(history, UTILIZATION_STATE_BLOCKED);

    handle.update(world, { x: 8, y: 8 });
    const panel = container.children[0]!;
    const utilEl = panel.querySelector('[data-testid="inspector-utilization"]')!;
    expect(utilEl.style.display).not.toBe("none");
    expect(utilEl.querySelector(".inspector-utilization-rate")!.textContent).toBe(
      "稼働率: 60% (不足 30% / 詰まり 10%)"
    );
    expect(utilEl.querySelector(".inspector-utilization-output")!.textContent).toContain("理論出力: 60/分");

    addBuilding(world, 9, 9, "coal_generator", { fuelTicksRemaining: 120 });
    handle.update(world, { x: 9, y: 9 });
    expect(utilEl.style.display).not.toBe("none");
    expect(utilEl.querySelector(".inspector-utilization-output")!.textContent).toContain("理論出力: 150kW");

    // Sensor and hub omit utilization
    addBuilding(world, 10, 10, "sensor");
    handle.update(world, { x: 10, y: 10 });
    expect(utilEl.style.display).toBe("none");

    handle.update(world, { x: world.hubOrigin.x, y: world.hubOrigin.y });
    expect(utilEl.style.display).toBe("none");

    handle.destroy();
  });

  it("resolves 2x2 buildings from any of 4 tiles, shows variant name, 2x2 footprint, outputSplit toggle, steam_turbine lakeside/inland, and solar_array fuel-free status", () => {
    const onSetOutputSplit = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe: vi.fn(),
      onSetOutputSplit,
    });

    const world = createWorld(42);
    for (let y = 8; y <= 20; y++) {
      for (let x = 8; x <= 20; x++) {
        world.tiles[y]![x]!.terrain = "grass";
        world.tiles[y]![x]!.deposit = null;
      }
    }

    // Place 2x2 arc_smelter occupying (10,10)..(11,11)
    const arc = addBuilding(world, 10, 10, "smelter", {
      variantId: "arc_smelter",
      recipeId: "iron_plate",
      outputSplit: "balanced",
    });
    world.tiles[10]![11]!.buildingId = arc.id;
    world.tiles[11]![10]!.buildingId = arc.id;
    world.tiles[11]![11]!.buildingId = arc.id;

    // Inspect bottom-right corner (11, 11) -> resolves origin (10, 10)
    handle.update(world, { x: 11, y: 11 });
    const panel = container.children[0]!;
    expect(panel.style.display).not.toBe("none");
    expect(panel.querySelector(".inspector-title")!.textContent).toBe("アーク電気炉");
    expect(panel.querySelector(".inspector-coord")!.textContent).toBe("(10, 10)");
    const fpBadge = panel.querySelector('[data-testid="inspector-footprint"]')!;
    expect(fpBadge.style.display).not.toBe("none");
    expect(fpBadge.textContent).toBe("2×2");

    // Output split toggle chips
    const splitSection = panel.querySelector('[data-testid="inspector-output-split"]')!;
    expect(splitSection.style.display).not.toBe("none");
    const slagRightBtn = splitSection.querySelector('[data-output-split="slag_right"]')!;
    expect(slagRightBtn.textContent).toBe("右口スラグ");
    slagRightBtn.dispatchEvent("click");
    expect(onSetOutputSplit).toHaveBeenCalledWith(11, 11, "slag_right");

    // 2x2 steam_turbine lakeside vs inland
    const turbine = addBuilding(world, 14, 10, "coal_generator", {
      variantId: "steam_turbine",
      fuelTicksRemaining: 120,
    });
    world.tiles[10]![15]!.buildingId = turbine.id;
    world.tiles[11]![14]!.buildingId = turbine.id;
    world.tiles[11]![15]!.buildingId = turbine.id;

    handle.update(world, { x: 15, y: 11 });
    const infoDiv = panel.querySelector(".inspector-info")!;
    expect(panel.querySelector(".inspector-title")!.textContent).toBe("大型蒸気タービン");
    expect(infoDiv.textContent).toContain("内陸 +480 kW");
    expect(panel.querySelector(".inspector-fuel-bar")!.parentNode!.style.display).toBe("flex");

    // Make adjacent water tile at (13, 10) -> lakeside
    world.tiles[10]![13]!.terrain = "water";
    handle.update(world, { x: 14, y: 10 });
    expect(infoDiv.textContent).toContain("湖畔 +720 kW");

    // 1x1 solar_array: fuel-free status, no fuel bar, OK LED even with fuelTicksRemaining=0
    addBuilding(world, 18, 10, "coal_generator", {
      variantId: "solar_array",
      fuelTicksRemaining: 0,
    });
    handle.update(world, { x: 18, y: 10 });
    expect(panel.querySelector(".inspector-title")!.textContent).toBe("太陽光発電アレイ");
    expect(infoDiv.textContent).toContain("燃料不要");
    expect(panel.querySelector(".inspector-fuel-bar")!.parentNode!.style.display).toBe("none");
    expect(panel.querySelector('[data-testid="inspector-led"]')!.getAttribute("data-status")).toBe("ok");

    handle.destroy();
  });

  it("displays Wave 2 variant details (wide_radar 5x5/-20%, long_bridge 8-tile/10/s, refining_separator 60/min & extracted plates) and 5-stage Hub evolution", () => {
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe: vi.fn(),
    });

    const world = createWorld(42);
    const panel = container.children[0]!;
    const infoDiv = panel.querySelector(".inspector-info")!;

    // 1. wide_radar: info readout + 5x5 Chebyshev alert scan (dx=2, dy=2)
    addBuilding(world, 10, 10, "sensor", { variantId: "wide_radar" });
    addBuilding(world, 12, 12, "smelter", { load: 5000 }); // distance 2 -> covered by wide_radar 5x5!
    handle.update(world, { x: 10, y: 10 });
    expect(infoDiv.textContent).toContain("5×5 監視 / 熱負荷 -20%");
    expect(panel.querySelector('[data-testid="inspector-sensor-alert"]')!.textContent).toContain("高負荷");

    // 2. long_bridge: max 8 tiles / 600/分 (unified /分 rate, no /s mix)
    addBuilding(world, 14, 10, "underground_belt", { variantId: "long_bridge", undergroundMode: "in" });
    handle.update(world, { x: 14, y: 10 });
    expect(infoDiv.textContent).toContain("最大 8 マス / 600/分");
    expect(infoDiv.textContent).not.toContain("/s");

    // 3. refining_separator: 60/分 + recycleExtractCounter extracted plates info
    addBuilding(world, 16, 10, "recycler", {
      variantId: "refining_separator",
      recycleExtractCounter: 6,
    });
    handle.update(world, { x: 16, y: 10 });
    expect(infoDiv.textContent).toContain("60/分");
    expect(infoDiv.textContent).toContain("抽出済: 1枚");
    expect(infoDiv.textContent).toContain("2/4");
    expect(infoDiv.textContent).toContain("銅板");

    // 4. hub evolution stage: Stage 1/5 -> Stage 3/5 -> Stage 5/5
    handle.update(world, { x: world.hubOrigin.x, y: world.hubOrigin.y });
    expect(infoDiv.textContent).toContain("Stage 1/5");

    world.unlockedTechs = [
      "filter_splitter",
      "underground_belt",
      "sensor",
      "recycler",
      "high_efficiency",
      "advanced_smelting",
    ];
    handle.update(world, { x: world.hubOrigin.x, y: world.hubOrigin.y });
    expect(infoDiv.textContent).toContain("Stage 3/5");

    world.unlockedTechs.push(
      "electronics",
      "automation",
      "heavy_industry",
      "precision_engineering",
      "express_logistics",
      "wide_telemetry"
    );
    world.agentPolicy = {
      unlockedToolNodes: ["tool_survey", "tool_telemetry", "tool_wide_scan"],
      ap: 12,
      maxAp: 12,
      apRegenPerMinute: 20,
      lastApTick: world.tick,
    };
    handle.update(world, { x: world.hubOrigin.x, y: world.hubOrigin.y });
    expect(infoDiv.textContent).toContain("Stage 5/5");

    handle.destroy();
  });
});
