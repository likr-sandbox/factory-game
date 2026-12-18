// Unit tests for Japanese paletteBar and inspector
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountPaletteBar } from "../../src/ui/paletteBar";
import { createInspector } from "../../src/ui/inspector";
import { createWorld } from "../../src/sim/world";
import { createInputState, setSelectedVariant } from "../../src/game/input";
import { MATERIAL_CATALOG } from "../../src/sim/catalog";

// Lightweight DOM stub with parentNode tracking and recursive querySelector
class MockElement {
  public children: MockElement[] = [];
  private _textContent = "";
  public style: Record<string, string> = {};
  public parentNode: MockElement | null = null;
  public ownerDocument: MockDocument | null = null;
  public dataset: Record<string, string> = {};
  public disabled = false;
  public title = "";
  public value = "";
  public type = "";
  public width = 0;
  public height = 0;
  private classListArr: string[] = [];
  private _classList: {
    add(...cls: string[]): void;
    remove(...cls: string[]): void;
    contains(cls: string): boolean;
    toggle(cls: string, force?: boolean): void;
  };

  constructor() {
    this._classList = {
      add: (...cls) => {
        cls.forEach((c) => {
          if (!this.classListArr.includes(c)) this.classListArr.push(c);
        });
      },
      remove: (...cls) => {
        cls.forEach((c) => {
          const i = this.classListArr.indexOf(c);
          if (i !== -1) this.classListArr.splice(i, 1);
        });
      },
      contains: (c) => this.classListArr.includes(c),
      toggle: (c, force) => {
        if (force !== undefined) {
          if (force) {
            if (!this.classListArr.includes(c)) this.classListArr.push(c);
          } else {
            const i = this.classListArr.indexOf(c);
            if (i !== -1) this.classListArr.splice(i, 1);
          }
        } else {
          const i = this.classListArr.indexOf(c);
          if (i === -1) this.classListArr.push(c);
          else this.classListArr.splice(i, 1);
        }
      },
    };
  }

  get classList() {
    return this._classList;
  }
  get className(): string {
    return this.classListArr.join(" ");
  }
  set className(v: string) {
    this.classListArr = v.trim() ? v.split(/\s+/) : [];
  }

  get innerHTML(): string {
    return "";
  }
  set innerHTML(_v: string) {
    while (this.children.length > 0) {
      this.removeChild(this.children[this.children.length - 1]!);
    }
  }

  get textContent(): string {
    let text = this._textContent;
    for (const child of this.children) {
      text += child.textContent;
    }
    return text;
  }
  set textContent(v: string) {
    this._textContent = v;
    while (this.children.length > 0) {
      const child = this.children[this.children.length - 1]!;
      this.removeChild(child);
    }
  }

  appendChild(child: MockElement): void {
    child.parentNode = this;
    this.children.push(child);
  }
  removeChild(child: MockElement): void {
    const i = this.children.indexOf(child);
    if (i !== -1) {
      this.children.splice(i, 1);
      child.parentNode = null;
    }
  }
  remove(): void {
    this.parentNode?.removeChild(this);
  }
  public attributes: Map<string, string> = new Map();
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  querySelector(sel: string): MockElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  querySelectorAll(sel: string): MockElement[] {
    const res: MockElement[] = [];
    const attrMatch = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
    const checkMatch = (el: MockElement): void => {
      if (sel === "button" && el.tagName === "BUTTON") res.push(el);
      else if (sel === "canvas" && el.tagName === "CANVAS") res.push(el);
      else if (sel.startsWith(".") && el.className.split(/\s+/).includes(sel.slice(1))) res.push(el);
      else if (attrMatch && el.getAttribute(attrMatch[1]!) === attrMatch[2]) res.push(el);
      for (const c of el.children) checkMatch(c);
    };
    for (const c of this.children) checkMatch(c);
    return res;
  }
  addEventListener(evt: string, h: (e: unknown) => void): void {
    (this as unknown as Record<string, unknown>)["on" + evt] = h;
  }
  dispatchEvent(evt: string, payload: unknown = {}): void {
    const h = (this as unknown as Record<string, unknown>)["on" + evt];
    if (typeof h === "function") h(payload);
  }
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
  let container: MockElement;
  let doc: MockDocument;
  beforeEach(() => {
    doc = new MockDocument();
    container = doc.createElement("div");
  });

  it("renders industrial building buttons with dividers, hotkeys, icons, actions, and chip pre-selection bar", () => {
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

    const buildingBtns = container.querySelectorAll(".palette-btn");
    expect(buildingBtns).toHaveLength(10);
    expect(container.querySelectorAll(".palette-divider")).toHaveLength(2);
    expect(container.querySelectorAll(".palette-action-btn")).toHaveLength(7);
    expect(container.querySelectorAll(".quick-pill-btn")).toHaveLength(4);

    expect(container.querySelector('[data-building="miner"]')!.querySelector(".palette-label")!.textContent).toBe("採掘ドリル");
    expect(container.querySelector('[data-building="miner"]')!.querySelector(".palette-hotkey")!.textContent).toBe("1");
    expect(container.querySelector('[data-building="miner"]')!.querySelector(".palette-meta")!.textContent).toContain("10kW");
    expect(container.querySelector('[data-building="filter_splitter"]')!.querySelector(".palette-label")!.textContent).toBe("フィルター分配機");
    expect(container.querySelector('[data-building="coal_generator"]')!.querySelector(".palette-label")!.textContent).toBe("石炭火力発電所");
    expect(container.querySelector('[data-building="coal_generator"]')!.querySelector(".palette-meta")!.textContent).toContain("+150kW");
    expect(container.querySelector('[data-building="recycler"]')!.querySelector(".palette-meta")!.textContent).toContain("25kW");
    expect(container.querySelector('[data-building="coal_generator"]')!.querySelector(".palette-hotkey")!.textContent).toBe("0");
    expect(container.querySelector(".palette-inspect-btn")!.textContent).toBe("調査 [I]");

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

    // Pre-selection sub-tray with chip selectors: smelter recipe, filter_splitter 5x3 grid, underground_belt mode
    const world = createWorld(42);
    world.unlockedTechs.push("filter_splitter", "underground_belt");
    const s = createInputState();
    s.mode = "place";
    s.selectedBuilding = "smelter";
    s.selectedRecipe = "iron_plate";
    handle.sync(world, s);

    const preselectBar = container.querySelector(".palette-preselect-bar")!;
    const recipeChipsEl = container.querySelector(".palette-recipe-chips")!;
    const filterChipsEl = container.querySelector(".palette-filter-chips")!;
    const ugChipsEl = container.querySelector(".palette-underground-chips")!;
    expect(preselectBar.className).toContain("visible");
    expect(preselectBar.getAttribute("data-visible")).toBe("true");
    expect(recipeChipsEl.style.display).not.toBe("none");
    expect(filterChipsEl.style.display).toBe("none");
    expect(ugChipsEl.style.display).toBe("none");

    const copperChip = recipeChipsEl.querySelector('[data-recipe-id="copper_plate"]')!;
    expect(copperChip.querySelector("canvas")).toBeTruthy();
    expect(copperChip.querySelector(".preselect-chip-spec")!.textContent).toContain("60/分");
    copperChip.dispatchEvent("click");
    expect(onSelectRecipe).toHaveBeenCalledWith("copper_plate");

    // Locked recipe chip should be disabled and ignore click
    const steelChip = recipeChipsEl.querySelector('[data-recipe-id="steel_plate"]')!;
    expect(steelChip.disabled).toBe(true);
    steelChip.dispatchEvent("click");
    expect(onSelectRecipe).toHaveBeenCalledTimes(1);

    // Filter splitter 5x3 grid: なし + all 14 materials = 15 chips
    s.selectedBuilding = "filter_splitter";
    handle.sync(world, s);
    expect(filterChipsEl.style.display).not.toBe("none");
    expect(filterChipsEl.className).toContain("filter-chip-grid");
    const filterChips = filterChipsEl.querySelectorAll(".palette-filter-chip");
    expect(filterChips).toHaveLength(1 + Object.keys(MATERIAL_CATALOG).length);

    const slagChip = filterChipsEl.querySelector('[data-filter-material="slag"]')!;
    expect(slagChip.querySelector("canvas")).toBeTruthy();
    slagChip.dispatchEvent("click");
    expect(onSelectFilter).toHaveBeenCalledWith("slag");

    const noneFilterChip = filterChipsEl.querySelector('[data-filter-material=""]')!;
    noneFilterChip.dispatchEvent("click");
    expect(onSelectFilter).toHaveBeenCalledWith(null);

    // Underground belt mode chips
    s.selectedBuilding = "underground_belt";
    handle.sync(world, s);
    expect(ugChipsEl.style.display).not.toBe("none");
    const ugOutChip = ugChipsEl.querySelector('[data-underground-mode="out"]')!;
    ugOutChip.dispatchEvent("click");
    expect(onSelectUndergroundMode).toHaveBeenCalledWith("out");

    const ugAutoChip = ugChipsEl.querySelector('[data-underground-mode=""]')!;
    ugAutoChip.dispatchEvent("click");
    expect(onSelectUndergroundMode).toHaveBeenCalledWith(null);

    handle.destroy();
  });

  it("includes 移動 (pan) button in action group and highlights via .selected class", () => {
    const onPanMode = vi.fn();
    const inputState = createInputState();
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
      onPanMode,
    });

    const world = createWorld(42);
    handle.sync(world, inputState);

    const panBtn = container.querySelector(".palette-pan-btn")!;
    expect(panBtn.textContent).toBe("移動");
    expect(panBtn.className).toContain("palette-action-btn");
    expect(panBtn.className).not.toContain("selected");

    panBtn.dispatchEvent("click");
    expect(onPanMode).toHaveBeenCalled();

    inputState.mode = "pan";
    handle.sync(world, inputState);
    expect(panBtn.className).toContain("selected");
    expect(panBtn.getAttribute("aria-pressed")).toBe("true");

    handle.destroy();
  });

  it("toggles rotation [R] and demolish [X] mode on action button clicks", () => {
    let rotateCalled = false;
    let demolishCalled = false;
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: () => (rotateCalled = true),
      onDemolish: () => (demolishCalled = true),
      onInspectToggle: vi.fn(),
    });
    const rotBtn = container.querySelector(".palette-rotate-btn")!;
    const demBtn = container.querySelector(".palette-demolish-btn")!;
    rotBtn.dispatchEvent("click");
    expect(rotateCalled).toBe(true);
    demBtn.dispatchEvent("click");
    expect(demolishCalled).toBe(true);
    handle.destroy();
  });

  it("highlights selected building and inspect/demolish modes via CSS classes (no legacy inline hex colors)", () => {
    const inputState = createInputState();
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
    });
    handle.sync(createWorld(42), inputState);

    const beltBtn = container.querySelector('[data-building="belt"]')!;
    expect(beltBtn.className).toContain("selected");
    expect(beltBtn.style.borderColor).toBeUndefined();

    inputState.mode = "inspect";
    inputState.selectedBuilding = null;
    handle.sync(createWorld(42), inputState);
    const inspectBtn = container.querySelector(".palette-inspect-btn")!;
    expect(inspectBtn.className).toContain("selected");
    expect(beltBtn.className).not.toContain("selected");

    handle.destroy();
  });

  it("destroy() removes wrapper from parent", () => {
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
    });
    expect(container.children.length).toBe(1);
    handle.destroy();
    expect(container.children.length).toBe(0);
  });

  it("updates direction indicator with N/E/S/W via sync()", () => {
    const inputState = createInputState();
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
    });

    handle.sync(createWorld(42), inputState);
    const directionIndicator = container.querySelector(".direction-indicator")!;
    expect(directionIndicator.textContent).toContain("向き：E");

    inputState.direction = "N";
    handle.sync(createWorld(42), inputState);
    expect(directionIndicator.textContent).toContain("向き：N");

    inputState.direction = "S";
    handle.sync(createWorld(42), inputState);
    expect(directionIndicator.textContent).toContain("向き：S");

    inputState.direction = "W";
    handle.sync(createWorld(42), inputState);
    expect(directionIndicator.textContent).toContain("向き：W");

    handle.destroy();
  });

  it("disables locked building buttons with .locked class and applies .insufficient-cost when stockpile lacks resources", () => {
    const world = createWorld(42);
    world.unlockedTechs = ["underground_belt"];
    world.stockpile = { iron_plate: 2 }; // Enough for belt (1), short for miner (6 iron_plate, 2 iron_gear)

    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
    });
    handle.sync(world, createInputState());

    const sensorBtn = container.querySelector('[data-building="sensor"]')!;
    const recyclerBtn = container.querySelector('[data-building="recycler"]')!;
    const beltBtn = container.querySelector('[data-building="belt"]')!;
    const minerBtn = container.querySelector('[data-building="miner"]')!;

    expect(sensorBtn.disabled).toBe(true);
    expect(sensorBtn.className).toContain("locked");
    expect(sensorBtn.title).toContain("未解放（テック研究が必要）");
    expect(recyclerBtn.disabled).toBe(true);
    expect(recyclerBtn.className).toContain("locked");

    expect(beltBtn.disabled).toBe(false);
    expect(beltBtn.className).not.toContain("insufficient-cost");
    expect(minerBtn.disabled).toBe(false);
    expect(minerBtn.className).toContain("insufficient-cost");
    expect(minerBtn.getAttribute("data-insufficient-cost")).toBe("true");

    handle.destroy();
  });

  it("shows and hides .palette-tooltip with cost and power info on hover/focus", () => {
    const world = createWorld(42);
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
    });
    handle.sync(world, createInputState());

    const tooltip = container.querySelector(".palette-tooltip")!;
    const minerBtn = container.querySelector('[data-building="miner"]')!;
    expect(tooltip.className).not.toContain("visible");

    minerBtn.dispatchEvent("mouseenter");
    expect(tooltip.className).toContain("visible");
    expect(tooltip.textContent).toContain("採掘ドリル");
    expect(tooltip.textContent).toContain("10kW");

    minerBtn.dispatchEvent("mouseleave");
    expect(tooltip.className).not.toContain("visible");

    // Reposition tooltip above preselectBar when sync() runs with preselectBar visible
    const smelterBtn = container.querySelector('[data-building="smelter"]')!;
    const preselectBar = container.querySelector(".palette-preselect-bar")!;
    (smelterBtn as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () =>
      ({ left: 300, top: 650, right: 380, bottom: 710, width: 80, height: 60 } as DOMRect);
    (preselectBar as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () =>
      ({ left: 200, top: 560, right: 700, bottom: 630, width: 500, height: 70 } as DOMRect);
    smelterBtn.dispatchEvent("mouseenter");
    const s = createInputState();
    s.mode = "place";
    s.selectedBuilding = "smelter";
    handle.sync(world, s);
    expect(parseInt(tooltip.style.top!, 10)).toBeLessThan(560);

    handle.destroy();
  });

  it("setFeedback displays and clears feedback messages with tone and 2500ms auto-dismiss", () => {
    vi.useFakeTimers();
    try {
      const handle = mountPaletteBar(container as unknown as HTMLElement, {
        onBuildingSelect: vi.fn(),
        onRotate: vi.fn(),
        onDemolish: vi.fn(),
        onInspectToggle: vi.fn(),
      });

      const feedbackElement = container.querySelector(".palette-feedback")!;

      handle.setFeedback("鉱床外");
      expect(feedbackElement.textContent).toBe("鉱床外");
      expect(feedbackElement.getAttribute("data-tone")).toBe("error");
      expect(feedbackElement.className).toContain("visible");

      vi.advanceTimersByTime(2500);
      expect(feedbackElement.textContent).toBe("");
      expect(feedbackElement.className).not.toContain("visible");

      handle.setFeedback("コピーする建物をクリック", "info");
      expect(feedbackElement.getAttribute("data-tone")).toBe("info");
      expect(feedbackElement.className).toContain("tone-info");

      handle.setFeedback("セーブしました", "success");
      expect(feedbackElement.getAttribute("data-tone")).toBe("success");
      expect(feedbackElement.className).toContain("tone-success");
      expect(feedbackElement.className).not.toContain("tone-info");

      handle.setFeedback(null);
      expect(feedbackElement.textContent).toBe("");
      expect(feedbackElement.className).not.toContain("visible");

      handle.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("syncs .touch-quick-pill visibility, belt drag toggle, demolish range toggle, and cancel callback", () => {
    const onRotate = vi.fn();
    const onFlipCorner = vi.fn();
    const onToggleTouchDrag = vi.fn();
    const onCancelMode = vi.fn();

    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate,
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
      onFlipCorner,
      onToggleTouchDrag,
      onCancelMode,
    });

    const world = createWorld(42);
    const s = createInputState();
    s.mode = "place";
    s.selectedBuilding = "belt";
    s.direction = "N";
    s.touchDragEnabled = true;
    handle.sync(world, s);

    const pill = container.querySelector(".touch-quick-pill")!;
    expect(pill.className).toContain("visible");
    expect(pill.getAttribute("data-visible")).toBe("true");
    const rotBtn = container.querySelector(".quick-pill-rotate-btn")!;
    const dragBtn = container.querySelector(".quick-pill-drag-btn")!;
    const cornerBtn = container.querySelector(".quick-pill-corner-btn")!;
    const cancelBtn = container.querySelector(".quick-pill-cancel-btn")!;

    expect(rotBtn.textContent).toBe("向き:N ↻");
    expect(dragBtn.textContent).toBe("連続敷設");
    expect(dragBtn.className).toContain("active");
    expect(cornerBtn.style.display).toBe("");

    rotBtn.dispatchEvent("click");
    dragBtn.dispatchEvent("click");
    cornerBtn.dispatchEvent("click");
    cancelBtn.dispatchEvent("click");
    expect(onRotate).toHaveBeenCalledTimes(1);
    expect(onToggleTouchDrag).toHaveBeenCalledTimes(1);
    expect(onFlipCorner).toHaveBeenCalledTimes(1);
    expect(onCancelMode).toHaveBeenCalledTimes(1);

    s.mode = "demolish";
    s.touchDragEnabled = false;
    handle.sync(world, s);
    expect(pill.className).toContain("visible");
    expect(rotBtn.style.display).toBe("none");
    expect(cornerBtn.style.display).toBe("none");
    expect(dragBtn.textContent).toBe("範囲解体");
    expect(dragBtn.className).not.toContain("active");

    s.mode = "inspect";
    s.selectedBuilding = null;
    handle.sync(world, s);
    expect(pill.className).not.toContain("visible");
    expect(pill.getAttribute("data-visible")).toBe("false");

    handle.destroy();
  });

  it("creates 32x32 canvas icons, hotkeys, and label spans for building buttons safely", () => {
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
    });

    const buildingBtns = container.querySelectorAll(".palette-btn");
    expect(buildingBtns.length).toBe(10);

    for (const btn of buildingBtns) {
      expect(btn.children.length).toBeGreaterThanOrEqual(3);
      const hotkey = btn.querySelector(".palette-hotkey");
      expect(hotkey).toBeDefined();
      const canvas = btn.querySelector(".palette-icon");
      expect(canvas).toBeDefined();
      expect(canvas!.tagName).toBe("CANVAS");
      expect(canvas!.width).toBe(32);
      expect(canvas!.height).toBe(32);
      const label = btn.querySelector(".palette-label");
      expect(label).toBeDefined();
      expect(label!.tagName).toBe("SPAN");
    }

    handle.destroy();
  });

  it("renders Wave 1 .palette-variant-chips (32x32 icons, Japanese names, locked/unlocked) and .palette-output-split-chips while keeping 10 slots", () => {
    const onSelectVariant = vi.fn();
    const onSelectOutputSplit = vi.fn();
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
      onSelectVariant,
      onSelectOutputSplit,
    });

    // Bottom palette strictly stays 10 slots
    expect(container.querySelectorAll(".palette-btn")).toHaveLength(10);

    const world = createWorld(42);
    const s = createInputState();
    s.mode = "place";
    s.selectedBuilding = "miner";
    handle.sync(world, s);

    const variantChipsEl = container.querySelector('[data-testid="palette-variant-chips"]')!;
    const outputSplitChipsEl = container.querySelector('[data-testid="palette-output-split-chips"]')!;
    expect(variantChipsEl.style.display).not.toBe("none");
    expect(outputSplitChipsEl.style.display).toBe("none");

    const minerVariants = variantChipsEl.querySelectorAll(".palette-variant-chip");
    expect(minerVariants).toHaveLength(3);

    const stripChip = variantChipsEl.querySelector('[data-variant-id="strip_excavator"]')!;
    expect(stripChip.disabled).toBe(true);
    expect(stripChip.getAttribute("data-locked")).toBe("true");
    expect(stripChip.querySelector(".preselect-chip-name")!.textContent).toContain("大型露天掘削機");
    const iconCanvas = stripChip.querySelector("canvas")!;
    expect(iconCanvas.width).toBe(32);
    expect(iconCanvas.height).toBe(32);
    expect(iconCanvas.getAttribute("data-variant-id")).toBe("strip_excavator");

    // Clicking locked variant does not dispatch
    stripChip.dispatchEvent("click");
    expect(onSelectVariant).not.toHaveBeenCalled();

    // Unlock heavy_industry, select smelter -> arc_smelter becomes selectable and shows outputSplit selector
    world.unlockedTechs.push("heavy_industry");
    s.selectedBuilding = "smelter";
    setSelectedVariant(s, "smelter", "arc_smelter");
    s.selectedOutputSplit = "slag_right";
    handle.sync(world, s);

    const arcChip = variantChipsEl.querySelector('[data-variant-id="arc_smelter"]')!;
    expect(arcChip.disabled).toBe(false);
    expect(arcChip.getAttribute("data-locked")).toBe("false");
    expect(arcChip.className).toContain("active");
    arcChip.dispatchEvent("click");
    expect(onSelectVariant).toHaveBeenCalledWith("smelter", "arc_smelter");

    expect(outputSplitChipsEl.style.display).not.toBe("none");
    const balancedChip = outputSplitChipsEl.querySelector('[data-output-split="balanced"]')!;
    const slagRightChip = outputSplitChipsEl.querySelector('[data-output-split="slag_right"]')!;
    expect(balancedChip.textContent).toContain("均等");
    expect(slagRightChip.textContent).toContain("右口スラグ");
    expect(slagRightChip.className).toContain("active");

    balancedChip.dispatchEvent("click");
    expect(onSelectOutputSplit).toHaveBeenCalledWith("balanced");

    handle.destroy();
  });

  it("renders Wave 2 variant chips for underground_belt, sensor, and recycler with 32x32 icons and tech gates", () => {
    const onSelectVariant = vi.fn();
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
      onSelectVariant,
    });

    const world = createWorld(42);
    world.unlockedTechs.push("underground_belt", "sensor", "recycler", "filter_splitter");
    const s = createInputState();
    s.mode = "place";

    // 1. underground_belt -> standard + long_bridge
    s.selectedBuilding = "underground_belt";
    handle.sync(world, s);
    const variantChipsEl = container.querySelector('[data-testid="palette-variant-chips"]')!;
    expect(variantChipsEl.style.display).not.toBe("none");
    expect(variantChipsEl.querySelectorAll(".palette-variant-chip")).toHaveLength(2);
    const longChip = variantChipsEl.querySelector('[data-variant-id="long_bridge"]')!;
    expect(longChip.disabled).toBe(true); // locked before express_logistics
    expect(longChip.querySelector("canvas")!.getAttribute("data-variant-id")).toBe("long_bridge");

    world.unlockedTechs.push("express_logistics");
    handle.sync(world, s);
    expect(longChip.disabled).toBe(false);
    longChip.dispatchEvent("click");
    expect(onSelectVariant).toHaveBeenCalledWith("underground_belt", "long_bridge");

    // 2. sensor -> standard + wide_radar
    s.selectedBuilding = "sensor";
    handle.sync(world, s);
    expect(variantChipsEl.querySelectorAll(".palette-variant-chip")).toHaveLength(2);
    const radarChip = variantChipsEl.querySelector('[data-variant-id="wide_radar"]')!;
    expect(radarChip.disabled).toBe(true);
    expect(radarChip.querySelector("canvas")!.getAttribute("data-variant-id")).toBe("wide_radar");

    world.unlockedTechs.push("wide_telemetry");
    handle.sync(world, s);
    expect(radarChip.disabled).toBe(false);
    radarChip.dispatchEvent("click");
    expect(onSelectVariant).toHaveBeenCalledWith("sensor", "wide_radar");

    // 3. recycler -> standard + refining_separator
    s.selectedBuilding = "recycler";
    handle.sync(world, s);
    expect(variantChipsEl.querySelectorAll(".palette-variant-chip")).toHaveLength(2);
    const sepChip = variantChipsEl.querySelector('[data-variant-id="refining_separator"]')!;
    expect(sepChip.disabled).toBe(true);
    expect(sepChip.querySelector("canvas")!.getAttribute("data-variant-id")).toBe("refining_separator");

    world.unlockedTechs.push("precision_engineering");
    handle.sync(world, s);
    expect(sepChip.disabled).toBe(false);
    sepChip.dispatchEvent("click");
    expect(onSelectVariant).toHaveBeenCalledWith("recycler", "refining_separator");

    handle.destroy();
  });
});

describe("createInspector", () => {
  let container: MockElement;
  let doc: MockDocument;
  beforeEach(() => {
    doc = new MockDocument();
    container = doc.createElement("div");
  });

  it("shows repair button for faulted building and recipe chips for smelter/assembler", () => {
    const onRepair = vi.fn();
    const onSetRecipe = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, { onRepair, onSetRecipe });
    const world = createWorld(42);
    world.tiles[31]![31]!.buildingId = "smelter1";
    world.buildings["smelter1"] = {
      id: "smelter1",
      type: "smelter",
      x: 31,
      y: 31,
      direction: "N",
      inputBuffer: {},
      outputBuffer: {},
      beltItems: [],
      craftProgress: 0,
      roundRobinIndex: 0,
      faulted: true,
      load: 0,
      idleTicks: 0,
      blockedTicks: 0,
      recipeId: "iron_plate",
    };
    handle.update(world, { x: 31, y: 31 });
    const panel = container.children[0]!;
    const repairBtn = panel.querySelector(".inspector-repair-btn")!;
    expect(repairBtn.style.display).toBe("block");
    const recipeChips = panel.querySelector('[data-testid="inspector-recipe-chips"]')!;
    expect(recipeChips).toBeTruthy();
    expect(recipeChips.style.display).not.toBe("none");
    handle.destroy();
  });

  it("displays building name with coordinates and fault status", () => {
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe: vi.fn(),
    });
    const world = createWorld(42);
    world.tiles[20]![10]!.buildingId = "assembler1";
    world.buildings["assembler1"] = {
      id: "assembler1",
      type: "assembler",
      x: 10,
      y: 20,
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
      recipeId: "copper_wire",
    };
    handle.update(world, { x: 10, y: 20 });
    const panel = container.children[0]!;
    const infoDiv = panel.querySelector(".inspector-info")!;
    expect(infoDiv.textContent).toContain("組立機 (10, 20)");
    handle.destroy();
  });

  it("calls onRepair callback when repair button clicked", () => {
    const onRepair = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair,
      onSetRecipe: vi.fn(),
    });
    const world = createWorld(42);
    world.tiles[5]![5]!.buildingId = "smelter1";
    world.buildings["smelter1"] = {
      id: "smelter1",
      type: "smelter",
      x: 5,
      y: 5,
      direction: "N",
      inputBuffer: {},
      outputBuffer: {},
      beltItems: [],
      craftProgress: 0,
      roundRobinIndex: 0,
      faulted: true,
      load: 0,
      idleTicks: 0,
      blockedTicks: 0,
      recipeId: "iron_plate",
    };
    handle.update(world, { x: 5, y: 5 });
    const repairBtn = container.querySelector(".inspector-repair-btn")!;
    repairBtn.dispatchEvent("click");
    expect(onRepair).toHaveBeenCalledWith(5, 5);
    handle.destroy();
  });

  it("calls onSetRecipe callback when recipe chip clicked", () => {
    const onSetRecipe = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe,
    });
    const world = createWorld(42);
    world.tiles[12]![8]!.buildingId = "smelter1";
    world.buildings["smelter1"] = {
      id: "smelter1",
      type: "smelter",
      x: 8,
      y: 12,
      direction: "N",
      inputBuffer: {},
      outputBuffer: {},
      beltItems: [],
      craftProgress: 0,
      roundRobinIndex: 0,
      faulted: false,
      load: 0,
      idleTicks: 0,
      blockedTicks: 0,
      recipeId: "iron_plate",
    };
    handle.update(world, { x: 8, y: 12 });
    const copperChip = container.querySelector('[data-recipe-id="copper_plate"]')!;
    copperChip.dispatchEvent("click");
    expect(onSetRecipe).toHaveBeenCalledWith(8, 12, "copper_plate");
    handle.destroy();
  });

  it("destroy() removes panel from parent", () => {
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe: vi.fn(),
    });
    expect(container.children.length).toBe(1);
    handle.destroy();
    expect(container.children.length).toBe(0);
  });

  it("hides inspector panel when coord is null or tile has no building, and shows when selected", () => {
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe: vi.fn(),
    });
    const world = createWorld(42);

    const panel = container.children[0]!;
    expect(panel.style.display).not.toBe("none");

    handle.update(world, null);
    expect(panel.style.display).toBe("none");

    handle.update(world, { x: 10, y: 10 });
    expect(panel.style.display).toBe("none");

    world.tiles[15]![15]!.buildingId = "smelter1";
    world.buildings["smelter1"] = {
      id: "smelter1",
      type: "smelter",
      x: 15,
      y: 15,
      direction: "N",
      inputBuffer: {},
      outputBuffer: {},
      beltItems: [],
      craftProgress: 0,
      roundRobinIndex: 0,
      faulted: false,
      load: 0,
      idleTicks: 0,
      blockedTicks: 0,
      recipeId: "iron_plate",
    };
    handle.update(world, { x: 15, y: 15 });
    expect(panel.style.display).not.toBe("none");

    handle.destroy();
  });

  it("includes close (×) button and calls onClose callback when clicked", () => {
    const onClose = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe: vi.fn(),
      onClose,
    });

    const closeBtn = container.querySelector(".inspector-close-btn")!;
    expect(closeBtn).toBeDefined();
    expect(closeBtn.textContent).toBe("×");

    closeBtn.dispatchEvent("click");
    expect(onClose).toHaveBeenCalled();

    handle.destroy();
  });

  it("renders Wave 1 .palette-variant-chips (32x32 icons, Japanese names, locked/unlocked) and .palette-output-split-chips while keeping 10 slots", () => {
    const onSelectVariant = vi.fn();
    const onSelectOutputSplit = vi.fn();
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
      onSelectVariant,
      onSelectOutputSplit,
    });

    // Bottom palette strictly stays 10 slots
    expect(container.querySelectorAll(".palette-btn")).toHaveLength(10);

    const world = createWorld(42);
    const s = createInputState();
    s.mode = "place";
    s.selectedBuilding = "miner";
    handle.sync(world, s);

    const variantChipsEl = container.querySelector('[data-testid="palette-variant-chips"]')!;
    const outputSplitChipsEl = container.querySelector('[data-testid="palette-output-split-chips"]')!;
    expect(variantChipsEl.style.display).not.toBe("none");
    expect(outputSplitChipsEl.style.display).toBe("none");

    const minerVariants = variantChipsEl.querySelectorAll(".palette-variant-chip");
    expect(minerVariants).toHaveLength(3);

    const stripChip = variantChipsEl.querySelector('[data-variant-id="strip_excavator"]')!;
    expect(stripChip.disabled).toBe(true);
    expect(stripChip.getAttribute("data-locked")).toBe("true");
    expect(stripChip.querySelector(".preselect-chip-name")!.textContent).toContain("大型露天掘削機");
    const iconCanvas = stripChip.querySelector("canvas")!;
    expect(iconCanvas.width).toBe(32);
    expect(iconCanvas.height).toBe(32);
    expect(iconCanvas.getAttribute("data-variant-id")).toBe("strip_excavator");

    // Clicking locked variant does not dispatch
    stripChip.dispatchEvent("click");
    expect(onSelectVariant).not.toHaveBeenCalled();

    // Unlock heavy_industry, select smelter -> arc_smelter becomes selectable and shows outputSplit selector
    world.unlockedTechs.push("heavy_industry");
    s.selectedBuilding = "smelter";
    setSelectedVariant(s, "smelter", "arc_smelter");
    s.selectedOutputSplit = "slag_right";
    handle.sync(world, s);

    const arcChip = variantChipsEl.querySelector('[data-variant-id="arc_smelter"]')!;
    expect(arcChip.disabled).toBe(false);
    expect(arcChip.getAttribute("data-locked")).toBe("false");
    expect(arcChip.className).toContain("active");
    arcChip.dispatchEvent("click");
    expect(onSelectVariant).toHaveBeenCalledWith("smelter", "arc_smelter");

    expect(outputSplitChipsEl.style.display).not.toBe("none");
    const balancedChip = outputSplitChipsEl.querySelector('[data-output-split="balanced"]')!;
    const slagRightChip = outputSplitChipsEl.querySelector('[data-output-split="slag_right"]')!;
    expect(balancedChip.textContent).toContain("均等");
    expect(slagRightChip.textContent).toContain("右口スラグ");
    expect(slagRightChip.className).toContain("active");

    balancedChip.dispatchEvent("click");
    expect(onSelectOutputSplit).toHaveBeenCalledWith("balanced");

    handle.destroy();
  });

  it("renders Wave 2 variant chips for underground_belt, sensor, and recycler with 32x32 icons and tech gates", () => {
    const onSelectVariant = vi.fn();
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
      onSelectVariant,
    });

    const world = createWorld(42);
    world.unlockedTechs.push("underground_belt", "sensor", "recycler", "filter_splitter");
    const s = createInputState();
    s.mode = "place";

    // 1. underground_belt -> standard + long_bridge
    s.selectedBuilding = "underground_belt";
    handle.sync(world, s);
    const variantChipsEl = container.querySelector('[data-testid="palette-variant-chips"]')!;
    expect(variantChipsEl.style.display).not.toBe("none");
    expect(variantChipsEl.querySelectorAll(".palette-variant-chip")).toHaveLength(2);
    const longChip = variantChipsEl.querySelector('[data-variant-id="long_bridge"]')!;
    expect(longChip.disabled).toBe(true); // locked before express_logistics
    expect(longChip.querySelector("canvas")!.getAttribute("data-variant-id")).toBe("long_bridge");

    world.unlockedTechs.push("express_logistics");
    handle.sync(world, s);
    expect(longChip.disabled).toBe(false);
    longChip.dispatchEvent("click");
    expect(onSelectVariant).toHaveBeenCalledWith("underground_belt", "long_bridge");

    // 2. sensor -> standard + wide_radar
    s.selectedBuilding = "sensor";
    handle.sync(world, s);
    expect(variantChipsEl.querySelectorAll(".palette-variant-chip")).toHaveLength(2);
    const radarChip = variantChipsEl.querySelector('[data-variant-id="wide_radar"]')!;
    expect(radarChip.disabled).toBe(true);
    expect(radarChip.querySelector("canvas")!.getAttribute("data-variant-id")).toBe("wide_radar");

    world.unlockedTechs.push("wide_telemetry");
    handle.sync(world, s);
    expect(radarChip.disabled).toBe(false);
    radarChip.dispatchEvent("click");
    expect(onSelectVariant).toHaveBeenCalledWith("sensor", "wide_radar");

    // 3. recycler -> standard + refining_separator
    s.selectedBuilding = "recycler";
    handle.sync(world, s);
    expect(variantChipsEl.querySelectorAll(".palette-variant-chip")).toHaveLength(2);
    const sepChip = variantChipsEl.querySelector('[data-variant-id="refining_separator"]')!;
    expect(sepChip.disabled).toBe(true);
    expect(sepChip.querySelector("canvas")!.getAttribute("data-variant-id")).toBe("refining_separator");

    world.unlockedTechs.push("precision_engineering");
    handle.sync(world, s);
    expect(sepChip.disabled).toBe(false);
    sepChip.dispatchEvent("click");
    expect(onSelectVariant).toHaveBeenCalledWith("recycler", "refining_separator");

    handle.destroy();
  });
});
