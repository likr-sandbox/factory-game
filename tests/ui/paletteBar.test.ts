// Unit tests for Japanese paletteBar and inspector
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountPaletteBar } from "../../src/ui/paletteBar";
import { createInspector } from "../../src/ui/inspector";
import { createWorld } from "../../src/sim/world";
import { createInputState } from "../../src/game/input";

// Lightweight DOM stub with parentNode tracking and recursive querySelector
class MockElement {
  public children: MockElement[] = [];
  private _textContent: string = "";
  public style: Record<string, string> = {};
  public parentNode: MockElement | null = null;
  public ownerDocument: MockDocument | null = null;
  public dataset: Record<string, string> = {};
  public disabled: boolean = false;
  public title: string = "";
  public value: string = "";
  private classListArr: string[] = [];
  private _classList: { add(...cls: string[]): void; remove(...cls: string[]): void; toggle(cls: string, force?: boolean): void };

  constructor() {
    this._classList = {
      add: (...cls) => { cls.forEach(c => { if (!this.classListArr.includes(c)) this.classListArr.push(c); }); },
      remove: (...cls) => { cls.forEach(c => { const i = this.classListArr.indexOf(c); if (i !== -1) this.classListArr.splice(i, 1); }); },
      toggle: (c, force) => { if (force !== undefined) force ? !this.classListArr.includes(c) && this.classListArr.push(c) : this.classListArr.splice(this.classListArr.indexOf(c), 1); else { const i = this.classListArr.indexOf(c); i === -1 ? this.classListArr.push(c) : this.classListArr.splice(i, 1); } },
    };
  }

  get classList(): { add(...cls: string[]): void; remove(...cls: string[]): void; toggle(cls: string, force?: boolean): void } {
    return this._classList;
  }
  get className(): string { return this.classListArr.join(" "); }
  set className(v: string) { this.classListArr = v.trim() ? v.split(/\s+/) : []; }

  get textContent(): string {
    let text = this._textContent;
    for (const child of this.children) {
      text += child.textContent;
    }
    return text;
  }
  set textContent(v: string) {
    this._textContent = v;
    // Clear children when setting textContent directly
    while (this.children.length > 0) {
      const child = this.children[this.children.length - 1]!;
      this.removeChild(child);
    }
  }

  appendChild(child: MockElement): void { child.parentNode = this; this.children.push(child); }
  removeChild(child: MockElement): void { const i = this.children.indexOf(child); if (i !== -1) { this.children.splice(i, 1); child.parentNode = null; } }
  public attributes: Map<string, string> = new Map();
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
  querySelector(sel: string): MockElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  querySelectorAll(sel: string): MockElement[] {
    const res: MockElement[] = [];
    const attrMatch = sel.match(/^\[([^=\]]+)="([^"]+)"\]$/);
    const checkMatch = (el: MockElement): void => {
      if (sel === "button" && el.tagName === "BUTTON") res.push(el);
      else if (sel.startsWith(".") && el.className.split(/\s+/).includes(sel.slice(1))) res.push(el);
      else if (attrMatch && el.getAttribute(attrMatch[1]!) === attrMatch[2]) res.push(el);
      for (const c of el.children) checkMatch(c);
    };
    for (const c of this.children) checkMatch(c);
    return res;
  }
  addEventListener(evt: string, h: (e: unknown) => void): void { (this as unknown as Record<string, unknown>)["on" + evt] = h; }
  dispatchEvent(evt: string, payload: unknown = {}): void { const h = (this as unknown as Record<string, unknown>)["on" + evt]; if (typeof h === "function") h(payload); }
  tagName = "DIV";
}

class MockDocument {
  createElement(tag: string): MockElement { 
    const el = new MockElement(); 
    el.ownerDocument = this; 
    el.tagName = tag.toUpperCase(); 
    return el; 
  }
}

describe("mountPaletteBar", () => {
  let container: MockElement; let doc: MockDocument;
  beforeEach(() => { doc = new MockDocument(); container = doc.createElement("div"); });

  it("renders Japanese building buttons via semantic queries including quick actions and pre-selection bar", () => {
    const onBuildingSelect = vi.fn();
    const onFlipCorner = vi.fn();
    const onEyedropMode = vi.fn();
    const onToggleXRay = vi.fn();
    const onSelectRecipe = vi.fn();
    const onSelectFilter = vi.fn();
    const onSelectUndergroundMode = vi.fn();

    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect,
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
      onFlipCorner,
      onEyedropMode,
      onToggleXRay,
      onSelectRecipe,
      onSelectFilter,
      onSelectUndergroundMode,
    });

    const allBtns = container.querySelectorAll("button");
    expect(allBtns.length).toBe(17); // 10 building + 7 action (移動, 回転, 撤去, 調査, コーナー切替, スポイト, 透過)

    const buildingBtns = container.querySelectorAll(".palette-btn");
    expect(buildingBtns).toHaveLength(10);
    expect(container.querySelector('[data-building="miner"]')!.textContent).toBe("採掘機");
    expect(container.querySelector('[data-building="filter_splitter"]')!.textContent).toBe("フィルター分配機");
    expect(container.querySelector('[data-building="coal_generator"]')!.textContent).toBe("石炭火力");

    container.querySelector('[data-building="coal_generator"]')!.dispatchEvent("click");
    expect(onBuildingSelect).toHaveBeenCalledWith("coal_generator");

    // Quick action buttons
    container.querySelector(".palette-corner-btn")!.dispatchEvent("click");
    expect(onFlipCorner).toHaveBeenCalledTimes(1);
    container.querySelector(".palette-eyedrop-btn")!.dispatchEvent("click");
    expect(onEyedropMode).toHaveBeenCalledTimes(1);
    const xrayBtn = container.querySelector(".palette-xray-btn")!;
    xrayBtn.dispatchEvent("click");
    expect(onToggleXRay).toHaveBeenCalledTimes(1);
    handle.setXRayActive?.(true);
    expect(xrayBtn.className).toContain("active");

    // Pre-selection bar: smelter recipe, filter_splitter filter, underground_belt mode
    const world = createWorld(42);
    world.unlockedTechs.push("filter_splitter", "underground_belt");
    const s = createInputState();
    s.mode = "place";
    s.selectedBuilding = "smelter";
    s.selectedRecipe = "iron_plate";
    handle.sync(world, s);

    const preselectBar = container.querySelector(".palette-preselect-bar")!;
    const recipeSel = container.querySelector(".palette-recipe-select")!;
    const filterSel = container.querySelector(".palette-filter-select")!;
    const ugSel = container.querySelector(".palette-underground-select")!;
    expect(preselectBar.style.display).toBe("flex");
    expect(recipeSel.style.display).not.toBe("none");
    expect(filterSel.style.display).toBe("none");

    recipeSel.value = "copper_plate";
    recipeSel.dispatchEvent("change", { target: recipeSel });
    expect(onSelectRecipe).toHaveBeenCalledWith("copper_plate");

    s.selectedBuilding = "filter_splitter";
    handle.sync(world, s);
    expect(filterSel.style.display).not.toBe("none");
    filterSel.value = "slag";
    filterSel.dispatchEvent("change", { target: filterSel });
    expect(onSelectFilter).toHaveBeenCalledWith("slag");

    s.selectedBuilding = "underground_belt";
    handle.sync(world, s);
    expect(ugSel.style.display).not.toBe("none");
    ugSel.value = "out";
    ugSel.dispatchEvent("change", { target: ugSel });
    expect(onSelectUndergroundMode).toHaveBeenCalledWith("out");

    handle.destroy();
  });

  it("includes 移動 (pan) button in action group", () => {
    const onPanMode = vi.fn();
    const handle = mountPaletteBar(container as unknown as HTMLElement, { onBuildingSelect: vi.fn(), onRotate: vi.fn(), onDemolish: vi.fn(), onInspectToggle: vi.fn(), onPanMode });
    const wrapper = container.children[0]!;
    const actionGroup = wrapper.children[1]!;
    const panBtn = Array.from(actionGroup.children).find(b => b.textContent === "移動") as MockElement;
    expect(panBtn).toBeDefined();
    expect(panBtn!.className).toContain("palette-action-btn");
    
    panBtn!.dispatchEvent("click");
    expect(onPanMode).toHaveBeenCalled();
    
    handle.destroy();
  });

  it("highlights 移動 button when inputState.mode is 'pan'", () => {
    const inputState = createInputState();
    const handle = mountPaletteBar(container as unknown as HTMLElement, { onBuildingSelect: vi.fn(), onRotate: vi.fn(), onDemolish: vi.fn(), onInspectToggle: vi.fn(), onPanMode: vi.fn() });
    
    const world = createWorld(42);
    handle.sync(world, inputState);
    
    const wrapper = container.children[0]!;
    const actionGroup = wrapper.children[1]!;
    const panBtn = Array.from(actionGroup.children).find(b => b.textContent === "移動") as MockElement;
    
    // Initially not highlighted
    expect(panBtn!.className).not.toContain("selected");
    expect(panBtn!.style.borderColor).toBe("");
    
    // Set to pan mode and sync
    inputState.mode = "pan";
    handle.sync(world, inputState);
    
    // Should be highlighted
    expect(panBtn!.className).toContain("selected");
    expect(panBtn!.style.borderColor).toBe("#e94560");
    
    handle.destroy();
  });

  it("toggles rotation [R] and demolish [X] mode on action button clicks", () => {
    let rotateCalled = false, demolishCalled = false;
    const handle = mountPaletteBar(container as unknown as HTMLElement, { onBuildingSelect: vi.fn(), onRotate: () => rotateCalled = true, onDemolish: () => demolishCalled = true, onInspectToggle: vi.fn() });
    const rotBtn = Array.from(container.children[0]!.children[1]!.children).find(b => b.textContent === "回転 [R]") as MockElement;
    const demBtn = Array.from(container.children[0]!.children[1]!.children).find(b => b.textContent === "撤去 [X]") as MockElement;
    rotBtn!.dispatchEvent("click"); expect(rotateCalled).toBe(true);
    demBtn!.dispatchEvent("click"); expect(demolishCalled).toBe(true);
    handle.destroy();
  });

  it("highlights selected building and inspect/demolish modes via sync()", () => {
    const inputState = createInputState();
    const handle = mountPaletteBar(container as unknown as HTMLElement, { onBuildingSelect: vi.fn(), onRotate: vi.fn(), onDemolish: vi.fn(), onInspectToggle: vi.fn() });
    handle.sync(createWorld(42), inputState);
    // Access belt button directly via buildingGroup (wrapper.children[0])
    const wrapper = container.children[0]!;
    const buildingGroup = wrapper.children[0]!;
    const beltBtn = buildingGroup.children[1] as MockElement; // Second button is "コンベア"
    // Check that belt button has selected styling (borderColor set to #e94560)
    expect(beltBtn.style.borderColor).toBe("#e94560");
    inputState.mode = "inspect"; inputState.selectedBuilding = null;
    handle.sync(createWorld(42), inputState);
    const actionGroup = wrapper.children[1]!;
    const inspectBtn = Array.from(actionGroup.children).find(b => b.textContent === "調査") as MockElement;
    expect(inspectBtn!.className).toContain("selected");
    handle.destroy();
  });

  it("destroy() removes wrapper from parent", () => {
    const handle = mountPaletteBar(container as unknown as HTMLElement, { onBuildingSelect: vi.fn(), onRotate: vi.fn(), onDemolish: vi.fn(), onInspectToggle: vi.fn() });
    expect(container.children.length).toBe(1);
    handle.destroy();
    expect(container.children.length).toBe(0);
  });

  it("updates direction indicator with N/E/S/W via sync()", () => {
    const inputState = createInputState();
    const handle = mountPaletteBar(container as unknown as HTMLElement, { onBuildingSelect: vi.fn(), onRotate: vi.fn(), onDemolish: vi.fn(), onInspectToggle: vi.fn() });
    
    // Call sync to initialize direction indicator
    handle.sync(createWorld(42), inputState);
    
    // Check initial direction (default is E)
    const wrapper = container.children[0]!;
    const actionGroup = wrapper.children[1]!;
    const directionIndicator = Array.from(actionGroup.children).find(c => c.className.includes("direction-indicator")) as MockElement;
    expect(directionIndicator!.textContent).toContain("向き：E");
    
    // Update to different directions
    inputState.direction = "N";
    handle.sync(createWorld(42), inputState);
    expect(directionIndicator!.textContent).toContain("向き：N");
    
    inputState.direction = "S";
    handle.sync(createWorld(42), inputState);
    expect(directionIndicator!.textContent).toContain("向き：S");
    
    inputState.direction = "W";
    handle.sync(createWorld(42), inputState);
    expect(directionIndicator!.textContent).toContain("向き：W");
    
    handle.destroy();
  });

  it("disables locked building buttons with opacity and tooltip", () => {
    const world = createWorld(42);
    // Only unlock underground_belt tech, so filter_splitter, sensor, recycler remain locked
    world.unlockedTechs = ["underground_belt"];
    
    const handle = mountPaletteBar(container as unknown as HTMLElement, { onBuildingSelect: vi.fn(), onRotate: vi.fn(), onDemolish: vi.fn(), onInspectToggle: vi.fn() });
    handle.sync(world, createInputState());
    
    const allBtns = container.querySelectorAll("button");
    const sensorBtn = Array.from(allBtns).find(b => b.textContent === "センサー") as MockElement;
    const recyclerBtn = Array.from(allBtns).find(b => b.textContent === "不純物処理炉") as MockElement;
    
    // Locked buttons should be disabled with dimmed style
    expect(sensorBtn!.disabled).toBe(true);
    expect(sensorBtn!.style.opacity).toBe("0.5");
    expect(sensorBtn!.title).toBe("未解放（テック研究が必要）");
    expect(sensorBtn!.className).toContain("locked");
    
    expect(recyclerBtn!.disabled).toBe(true);
    expect(recyclerBtn!.style.opacity).toBe("0.5");
    
    handle.destroy();
  });

  it("setFeedback displays and clears feedback messages", () => {
    const handle = mountPaletteBar(container as unknown as HTMLElement, { onBuildingSelect: vi.fn(), onRotate: vi.fn(), onDemolish: vi.fn(), onInspectToggle: vi.fn() });
    
    const wrapper = container.children[0]!;
    const feedbackElement = Array.from(wrapper.children).find(c => c.className.includes("palette-feedback")) as MockElement;
    
    // Set feedback message
    handle.setFeedback("鉱床外");
    expect(feedbackElement!.textContent).toBe("鉱床外");
    
    // Clear feedback
    handle.setFeedback(null);
    expect(feedbackElement!.textContent).toBe("");
    
    handle.destroy();
  });

  it("creates canvas icon elements and label spans for building buttons without crashing in Node DOM stub", () => {
    const onBuildingSelect = vi.fn();
    const handle = mountPaletteBar(container as unknown as HTMLElement, { onBuildingSelect, onRotate: vi.fn(), onDemolish: vi.fn(), onInspectToggle: vi.fn() });
    
    const allBtns = container.querySelectorAll("button");
    expect(allBtns.length).toBe(17); // 10 building + 7 action
    
    // Verify building buttons have canvas icons and labels (10 .palette-btn buttons)
    const buildingBtns = container.querySelectorAll(".palette-btn");
    expect(buildingBtns.length).toBe(10);
    
    for (const btn of buildingBtns) {
      // Each building button should have at least 2 children: canvas and span
      expect(btn.children.length).toBeGreaterThanOrEqual(2);
      
      // Check for canvas.icon element
      const canvas = btn.querySelector(".palette-icon");
      expect(canvas).toBeDefined();
      expect(canvas!.tagName).toBe("CANVAS");
      
      // Check for label span
      const label = btn.querySelector(".palette-label");
      expect(label).toBeDefined();
      expect(label!.tagName).toBe("SPAN");
    }
    
    // Verify text content still works correctly (combines child text)
    const minerBtn = allBtns[0]!;
    expect(minerBtn.textContent).toContain("採掘機");
    
    handle.destroy();
  });
});

describe("createInspector", () => {
  let container: MockElement; let doc: MockDocument;
  beforeEach(() => { doc = new MockDocument(); container = doc.createElement("div"); });

  it("shows repair button for faulted building and recipe select for smelter/assembler", () => {
    const onRepair = vi.fn(), onSetRecipe = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, { onRepair, onSetRecipe });
    const world = createWorld(42);
    world.tiles[31]![31]!.buildingId = "smelter1";
    world.buildings["smelter1"] = { id: "smelter1", type: "smelter", x: 31, y: 31, direction: "N", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: true, load: 0, idleTicks: 0, blockedTicks: 0, recipeId: "iron_plate" };
    handle.update(world, { x: 31, y: 31 });
    const panel = container.children[0]!;
    const repairBtn = panel.children.find(c => c.textContent === "修理") as MockElement;
    expect(repairBtn!.style.display).toBe("block");
    const recipeSel = panel.children.find(c => c.tagName === "SELECT") as MockElement;
    expect(recipeSel).toBeDefined();
    handle.destroy();
  });

  it("displays building name with coordinates and fault status", () => {
    const onRepair = vi.fn(), onSetRecipe = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, { onRepair, onSetRecipe });
    const world = createWorld(42);
    // Set building at (10, 20) - ensure tile exists and building is linked
    world.tiles[20]![10]!.buildingId = "assembler1";
    world.buildings["assembler1"] = { id: "assembler1", type: "assembler", x: 10, y: 20, direction: "E", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: false, load: 0, idleTicks: 0, blockedTicks: 0, recipeId: "copper_wire" };
    handle.update(world, { x: 10, y: 20 });
    const panel = container.children[0]!;
    const infoDiv = panel.children[1]!; // Header is now children[0], infoDiv is children[1]
    expect(infoDiv.textContent).toContain("組立機 (10, 20)");
    handle.destroy();
  });

  it("calls onRepair callback when repair button clicked", () => {
    const onRepair = vi.fn(), onSetRecipe = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, { onRepair, onSetRecipe });
    const world = createWorld(42);
    world.tiles[5]![5]!.buildingId = "smelter1";
    world.buildings["smelter1"] = { id: "smelter1", type: "smelter", x: 5, y: 5, direction: "N", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: true, load: 0, idleTicks: 0, blockedTicks: 0, recipeId: "iron_plate" };
    handle.update(world, { x: 5, y: 5 });
    const panel = container.children[0]!;
    const repairBtn = panel.children.find(c => c.textContent === "修理") as MockElement;
    repairBtn!.dispatchEvent("click");
    expect(onRepair).toHaveBeenCalledWith(5, 5);
    handle.destroy();
  });

  it("calls onSetRecipe callback when recipe selected", () => {
    const onRepair = vi.fn(), onSetRecipe = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, { onRepair, onSetRecipe });
    const world = createWorld(42);
    world.tiles[12]![8]!.buildingId = "smelter1";
    world.buildings["smelter1"] = { id: "smelter1", type: "smelter", x: 8, y: 12, direction: "N", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: false, load: 0, idleTicks: 0, blockedTicks: 0, recipeId: "iron_plate" };
    handle.update(world, { x: 8, y: 12 });
    const panel = container.children[0]!;
    const recipeSelect = panel.children.find(c => c.tagName === "SELECT") as MockElement;
    // Find an existing recipe option from the populated select
    const options = recipeSelect.querySelectorAll("option");
    if (options.length > 1) {
      // Use second option (first is blank)
      const selOption = options[1]!;
      recipeSelect.value = (selOption as unknown as Record<string, string>).value || "copper_wire";
    } else {
      recipeSelect.value = "copper_wire";
    }
    const handler = (recipeSelect as unknown as Record<string, (e: unknown) => void | undefined>).onchange;
    if (handler) handler({ target: recipeSelect });
    expect(onSetRecipe).toHaveBeenCalledWith(8, 12, recipeSelect.value);
    handle.destroy();
  });

  it("destroy() removes panel from parent", () => {
    const handle = createInspector(container as unknown as HTMLElement, { onRepair: vi.fn(), onSetRecipe: vi.fn() });
    expect(container.children.length).toBe(1);
    handle.destroy();
    expect(container.children.length).toBe(0);
  });

  it("hides inspector panel when coord is null", () => {
    const onRepair = vi.fn(), onSetRecipe = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, { onRepair, onSetRecipe });
    const world = createWorld(42);
    
    // Initially panel should be visible
    const panel = container.children[0]!;
    expect(panel.style.display).not.toBe("none");
    
    // Hide when coord is null
    handle.update(world, null);
    expect(panel.style.display).toBe("none");
    
    handle.destroy();
  });

  it("hides inspector panel when tile has no building", () => {
    const onRepair = vi.fn(), onSetRecipe = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, { onRepair, onSetRecipe });
    const world = createWorld(42);
    
    // Update with coord but no building on that tile
    handle.update(world, { x: 10, y: 10 });
    const panel = container.children[0]!;
    expect(panel.style.display).toBe("none");
    
    handle.destroy();
  });

  it("shows inspector panel when a building is selected", () => {
    const onRepair = vi.fn(), onSetRecipe = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, { onRepair, onSetRecipe });
    const world = createWorld(42);
    
    // First hide the panel
    handle.update(world, null);
    const panel = container.children[0]!;
    expect(panel.style.display).toBe("none");
    
    // Show panel when building is selected
    world.tiles[15]![15]!.buildingId = "smelter1";
    world.buildings["smelter1"] = { id: "smelter1", type: "smelter", x: 15, y: 15, direction: "N", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: false, load: 0, idleTicks: 0, blockedTicks: 0, recipeId: "iron_plate" };
    handle.update(world, { x: 15, y: 15 });
    expect(panel.style.display).not.toBe("none");
    
    handle.destroy();
  });

  it("includes close (×) button and calls onClose callback when clicked", () => {
    const onClose = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, { onRepair: vi.fn(), onSetRecipe: vi.fn(), onClose });
    
    const panel = container.children[0]!;
    const closeBtn = panel.querySelector(".inspector-close-btn") as MockElement;
    expect(closeBtn).toBeDefined();
    expect(closeBtn!.textContent).toBe("×");
    
    closeBtn!.dispatchEvent("click");
    expect(onClose).toHaveBeenCalled();
    
    handle.destroy();
  });
});
