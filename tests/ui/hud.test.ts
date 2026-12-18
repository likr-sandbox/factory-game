// HUD tests - Lightweight Node stubs, no jsdom or happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountHud } from "../../src/ui/hud";
import { createWorld } from "../../src/sim/world";
import type { WorldState, ActiveQuestState } from "../../src/sim/types";

class MockElement {
  public tagName: string;
  public children: MockElement[] = [];
  private _textContent = "";
  public style: Record<string, string> = {};
  public attributes: Map<string, string> = new Map();
  public className = "";
  public id = "";
  public parentNode: MockElement | null = null;
  public ownerDocument: MockDocument | null = null;
  public disabled = false;
  public title = "";
  public ariaExpanded = "";
  public ariaHidden = "";
  public type = "";
  public accept = "";
  public value = "";
  public width = 0;
  public height = 0;
  public files: Array<{ text?: () => Promise<string> }> | null = null;
  public click: () => void = vi.fn();

  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
  }

  get textContent(): string {
    if (this.children.length === 0) return this._textContent;
    let out = this._textContent;
    for (const c of this.children) {
      out += c.textContent;
    }
    return out;
  }

  set textContent(v: string) {
    this._textContent = v;
    while (this.children.length > 0) {
      this.removeChild(this.children[this.children.length - 1]!);
    }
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

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  contains(child: MockElement | Node): boolean {
    if (!(child instanceof MockElement)) return false;
    let current: MockElement | null = child;
    while (current && current.parentNode !== this) {
      current = current.parentNode;
    }
    return current?.parentNode === this;
  }

  querySelector(sel: string): MockElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }

  querySelectorAll(sel: string): MockElement[] {
    const res: MockElement[] = [];
    const cls = sel.startsWith(".") ? sel.slice(1) : null;
    const attrMatch = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
    const visit = (el: MockElement): void => {
      for (const c of el.children) {
        if (cls && c.className.split(/\s+/).includes(cls)) {
          res.push(c);
        } else if (attrMatch && c.getAttribute(attrMatch[1]!) === attrMatch[2]) {
          res.push(c);
        } else if (!cls && !attrMatch && c.tagName === sel.toUpperCase()) {
          res.push(c);
        }
        visit(c);
      }
    };
    visit(this);
    return res;
  }

  classList = {
    add: (cls: string) => {
      const list = this.className.split(/\s+/).filter(Boolean);
      if (!list.includes(cls)) {
        list.push(cls);
        this.className = list.join(" ");
      }
    },
    remove: (cls: string) => {
      this.className = this.className
        .split(/\s+/)
        .filter((c) => c && c !== cls)
        .join(" ");
    },
    contains: (cls: string) => this.className.split(/\s+/).includes(cls),
    toggle: (cls: string, force?: boolean) => {
      const has = this.className.split(/\s+/).includes(cls);
      const next = force ?? !has;
      if (next) this.classList.add(cls);
      else this.classList.remove(cls);
    },
  };

  addEventListener(event: string, handler: (e: unknown) => void): void {
    (this as unknown as Record<string, unknown>)[`on${event}`] = handler;
  }

  dispatchEvent(event: string): void {
    const h = (this as unknown as Record<string, unknown>)[`on${event}`];
    if (typeof h === "function") h({});
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "aria-expanded") this.ariaExpanded = value;
    if (name === "aria-hidden") this.ariaHidden = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
}

class MockDocument {
  createElement(tag: string): MockElement {
    const el = new MockElement(tag);
    el.ownerDocument = this;
    return el;
  }
}

function makeWorld(): WorldState {
  const w = createWorld(42);
  w.tick = 100;
  w.delivered = { iron_plate: 10, copper_plate: 5, iron_gear: 3, copper_wire: 8 };
  w.researchPoints = 0;
  w.tutorialPhase = 0;
  w.completedTutorialSteps = [];
  w.activeQuests = [];
  w.nextQuestId = 0;
  return w;
}

describe("mountHud", () => {
  let container: MockElement;

  beforeEach(() => {
    container = new MockElement("div");
    container.ownerDocument = new MockDocument();
  });

  it("renders streamlined industrial hud-bar without tutorial/quests clutter on desktop", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const hud = container.querySelector(".hud-bar")!;
    expect(hud).toBeTruthy();
    expect(hud.querySelector(".hud-power-gauge")).toBeTruthy();
    expect(hud.querySelector(".stockpile-display")).toBeTruthy();
    expect(hud.querySelector(".spm-display")).toBeTruthy();
    expect(hud.querySelector(".rank-display")).toBeTruthy();
    expect(hud.querySelector(".building-counts")).toBeTruthy();
    expect(hud.querySelector(".research-points")).toBeTruthy();
    expect(hud.querySelector(".speed-controls")).toBeTruthy();
    expect(hud.querySelector(".tech-toggle-btn")).toBeTruthy();
    expect(hud.querySelector(".xray-btn")).toBeTruthy();
    expect(hud.querySelector(".mute-btn")).toBeTruthy();
    expect(hud.querySelector(".seed-toggle-btn")).toBeTruthy();
    expect(hud.querySelector(".save-toggle-btn")).toBeTruthy();
    expect(hud.querySelector(".info-toggle-btn")).toBeTruthy();

    // Duplicate tutorial-display & quests-display removed from top bar
    expect(hud.querySelector(".tutorial-display")).toBeNull();
    expect(hud.querySelector(".quests-display")).toBeNull();

    handle.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("displays power gauge bar, 4 stockpile chips with 16x16 icons, SPM/IPM, building counts, and RP", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.researchPoints = 250;
    world.buildings = {
      b1: {
        id: "b1",
        type: "miner",
        x: 0,
        y: 0,
        direction: "N",
        inputBuffer: {},
        outputBuffer: {},
        beltItems: [],
        craftProgress: 0,
        roundRobinIndex: 0,
        faulted: false,
        load: 1,
        idleTicks: 0,
        blockedTicks: 0,
      },
      b2: {
        id: "b2",
        type: "smelter",
        x: 1,
        y: 0,
        direction: "E",
        inputBuffer: {},
        outputBuffer: {},
        beltItems: [],
        craftProgress: 0,
        roundRobinIndex: 0,
        faulted: true,
        load: 0,
        idleTicks: 0,
        blockedTicks: 0,
      },
    };
    world.tiles = [
      [
        {
          x: 0,
          y: 0,
          terrain: "grass",
          deposit: { material: "iron_ore", remaining: 100, initialAmount: 100 },
          buildingId: "b1",
        },
      ],
    ];
    handle.update(world);

    expect(container.querySelector(".spm-display")!.textContent).toContain("SPM:");
    expect(container.querySelector(".building-counts")!.textContent).toBe("稼働/故障:1/1");
    expect(container.querySelector(".research-points")!.textContent).toBe("RP:250");

    const chips = container.querySelectorAll(".hud-stockpile-chip");
    expect(chips).toHaveLength(4);
    for (const chip of chips) {
      const icon = chip.querySelector("canvas");
      expect(icon).toBeTruthy();
      expect(icon!.width).toBe(16);
      expect(icon!.height).toBe(16);
    }

    handle.destroy();
  });

  it("calls speed change callback on button click and initializes 1x active", () => {
    const onSpeedChange = vi.fn();
    const onPausedToggle = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onSpeedChange, onPausedToggle });
    const speedControlsEl = container.querySelector(".speed-controls")!;
    const buttons = speedControlsEl.querySelectorAll(".speed-btn");
    expect(buttons).toHaveLength(4);
    expect(buttons[1]!.className).toContain("active");
    expect(buttons[0]!.className).not.toContain("active");

    buttons[2]!.dispatchEvent("click"); // 2x
    expect(onSpeedChange).toHaveBeenCalledWith(2);
    expect(onPausedToggle).toHaveBeenCalledWith(false);
    expect(buttons[2]!.className).toContain("active");

    buttons[0]!.dispatchEvent("click"); // pause
    expect(onSpeedChange).toHaveBeenCalledWith(0);
    expect(onPausedToggle).toHaveBeenCalledWith(true);
    expect(buttons[0]!.className).toContain("active");

    handle.destroy();
  });

  it("updates SPM and IPM display when world changes", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const spmEl = container.querySelector(".spm-display")!;
    const w1 = makeWorld();
    w1.deliveryHistory = [{ tick: 50, material: "circuit_board", amount: 10 }];
    handle.update(w1);
    const first = spmEl.textContent;
    const w2 = makeWorld();
    w2.tick = 999;
    w2.deliveryHistory = [{ tick: 950, material: "automation_module", amount: 20 }];
    handle.update(w2);
    expect(spmEl.textContent).not.toBe(first);
    expect(spmEl.textContent).toBe("IPM:20 SPM:20");
    handle.destroy();
  });

  it("shows default values when world has no data", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const empty: WorldState = {
      seed: 42,
      width: 10,
      height: 10,
      tick: 0,
      rngState: 42,
      tiles: [],
      buildings: {},
      nextBuildingId: 1,
      hubOrigin: { x: 0, y: 0 },
      delivered: {},
      deliveryHistory: [],
      unlockedTechs: [],
      completedQuests: [],
      researchPoints: 0,
      tutorialPhase: 0,
      completedTutorialSteps: [],
      activeQuests: [],
      nextQuestId: 0,
    };
    handle.update(empty);
    expect(container.querySelector(".spm-display")!.textContent).toBe("IPM:0 SPM:0");
    expect(container.querySelectorAll(".speed-btn")).toHaveLength(4);
    expect(container.querySelector(".building-counts")!.textContent).toBe("稼働/故障:0/0");
    expect(container.querySelector(".research-points")!.textContent).toBe("RP:0");
    handle.destroy();
  });

  it("cleanup removes all 5 mounted root elements on destroy", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    expect(container.children).toHaveLength(5); // hud-bar + tech-drawer + seed-popover + info-drawer + save-popover
    handle.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("renders structured Tier 1->3 + Endless tech cards and calls onUnlockTech", () => {
    const onUnlockTech = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onUnlockTech });
    const world = makeWorld();
    world.unlockedTechs = [];
    world.researchPoints = 1000;
    handle.update(world);

    const techDrawer = container.querySelector(".tech-drawer")!;
    const tiers = techDrawer.querySelectorAll(".tech-tier-section");
    expect(tiers).toHaveLength(5);

    const cards = techDrawer.querySelectorAll(".tech-card");
    expect(cards).toHaveLength(14); // 12 TECH_CATALOG + 2 endless

    // Verify 3 Wave 1 branch techs are rendered with Japanese labels
    expect(techDrawer.querySelector('[data-tech-id="heavy_industry"]')!.querySelector(".tech-card-title")!.textContent).toBe("重工業機械化");
    expect(techDrawer.querySelector('[data-tech-id="precision_engineering"]')!.querySelector(".tech-card-title")!.textContent).toBe("精密省エネ工学");
    expect(techDrawer.querySelector('[data-tech-id="express_logistics"]')!.querySelector(".tech-card-title")!.textContent).toBe("高速物流ネットワーク");

    const filterSplitterBtn = techDrawer.querySelector('[data-tech-id="filter_splitter"]')!;
    expect(filterSplitterBtn.disabled).toBe(false);
    expect(filterSplitterBtn.getAttribute("data-unlockable")).toBe("true");
    expect(filterSplitterBtn.querySelector(".tech-card-title")!.textContent).toBe("フィルター分配機");
    expect(filterSplitterBtn.querySelector(".tech-card-status")!.textContent).toBe("解放可");

    filterSplitterBtn.dispatchEvent("click");
    expect(onUnlockTech).toHaveBeenCalledWith("filter_splitter");

    handle.destroy();
  });

  it("keeps unlocked tech cards visible with '済' badge and data-unlocked='true'", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.unlockedTechs = ["filter_splitter"];
    world.researchPoints = 1000;
    handle.update(world);

    const techDrawer = container.querySelector(".tech-drawer")!;
    const filterSplitterBtn = techDrawer.querySelector('[data-tech-id="filter_splitter"]')!;
    expect(filterSplitterBtn.style.display).not.toBe("none");
    expect(filterSplitterBtn.disabled).toBe(true);
    expect(filterSplitterBtn.getAttribute("data-unlocked")).toBe("true");
    expect(filterSplitterBtn.querySelector(".tech-card-status")!.textContent).toBe("済");

    handle.destroy();
  });

  it("updates tech buttons non-destructively in drawer", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    handle.update(world);
    const techDrawer = container.querySelector(".tech-drawer")!;
    const buttonsBefore = techDrawer.querySelectorAll(".tech-btn");
    expect(buttonsBefore).toHaveLength(14);

    world.unlockedTechs = ["filter_splitter"];
    handle.update(world);

    const buttonsAfter = techDrawer.querySelectorAll(".tech-btn");
    expect(buttonsAfter).toHaveLength(14);
    expect(buttonsAfter[0]).toBe(buttonsBefore[0]);
    handle.destroy();
  });

  it("shows unlockable badge only when techs are affordable and prerequisites/deliveries are met", () => {
    const handle = mountHud(container as unknown as HTMLElement);

    const world1 = makeWorld();
    world1.researchPoints = 0;
    world1.unlockedTechs = [];
    handle.update(world1);

    const techToggleBtn = container.querySelector(".tech-toggle-btn")!;
    const badge = container.querySelector(".tech-badge")!;
    expect(badge.style.display).toBe("none");
    expect(techToggleBtn.className).not.toContain("has-unlockable");

    const world2 = makeWorld();
    world2.researchPoints = 1000;
    world2.unlockedTechs = [];
    handle.update(world2);
    expect(badge.style.display).not.toBe("none");
    expect(badge.textContent).toBe("3");
    expect(techToggleBtn.className).toContain("has-unlockable");

    const world3 = makeWorld();
    world3.researchPoints = 90;
    world3.unlockedTechs = [];
    handle.update(world3);
    expect(badge.style.display).not.toBe("none");
    expect(badge.textContent).toBe("2");

    const world4 = makeWorld();
    world4.researchPoints = 50;
    world4.unlockedTechs = ["filter_splitter"];
    handle.update(world4);
    expect(badge.style.display).toBe("none");
    expect(techToggleBtn.className).not.toContain("has-unlockable");

    handle.destroy();
  });

  it("keeps tech drawer accessible for endless research when all 12 base techs are unlocked", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.researchPoints = 1000;
    world.unlockedTechs = [
      "underground_belt",
      "filter_splitter",
      "high_efficiency",
      "sensor",
      "recycler",
      "advanced_smelting",
      "electronics",
      "automation",
      "heavy_industry",
      "precision_engineering",
      "express_logistics",
      "wide_telemetry",
    ];
    handle.update(world);

    const techToggleBtn = container.querySelector(".tech-toggle-btn")!;
    const badge = container.querySelector(".tech-badge")!;
    const endlessBtns = container.querySelectorAll(".endless-tech-btn");
    expect(techToggleBtn.style.display).not.toBe("none");
    expect(badge.style.display).toBe("none");
    expect(endlessBtns).toHaveLength(2);
    expect(endlessBtns[0]!.disabled).toBe(false);
    expect(endlessBtns[0]!.textContent).toContain("300RP");

    handle.destroy();
  });

  it("renders material icons and progress bars for delivery-gated techs and updates badge", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.unlockedTechs = [
      "filter_splitter",
      "underground_belt",
      "sensor",
      "recycler",
      "high_efficiency",
      "express_logistics",
      "heavy_industry",
    ];
    world.researchPoints = 2000;
    world.delivered = { iron_gear: 5 }; // Need 20 for advanced_smelting
    handle.update(world);

    const badge = container.querySelector(".tech-badge")!;
    expect(badge.style.display).toBe("none");

    const advCard = container.querySelector('[data-tech-id="advanced_smelting"]')!;
    expect(advCard.disabled).toBe(true);
    expect(advCard.querySelector(".tech-card-status")!.textContent).toBe("要納品");

    const deliveryRow = advCard.querySelector(".tech-delivery-row")!;
    expect(deliveryRow.querySelector("canvas")).toBeTruthy();
    expect(deliveryRow.textContent).toContain("5/20");
    expect(deliveryRow.querySelector(".tech-delivery-fill")!.style.width).toBe("25%");

    world.delivered.iron_gear = 20;
    handle.update(world);
    expect(advCard.disabled).toBe(false);
    expect(advCard.querySelector(".tech-card-status")!.textContent).toBe("解放可");
    expect(deliveryRow.querySelector(".tech-delivery-fill")!.style.width).toBe("100%");
    expect(badge.style.display).not.toBe("none");
    expect(badge.textContent).toBe("1");

    handle.destroy();
  });

  it("disables tech cards when prerequisites or RP are insufficient", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.unlockedTechs = [];
    world.researchPoints = 50;
    handle.update(world);

    const filterBtn = container.querySelector('[data-tech-id="filter_splitter"]')!;
    expect(filterBtn.disabled).toBe(true);
    expect(filterBtn.querySelector(".tech-card-status")!.textContent).toBe("RP不足");

    world.researchPoints = 1000;
    handle.update(world);
    const recyclerBtn = container.querySelector('[data-tech-id="recycler"]')!;
    expect(recyclerBtn.disabled).toBe(true);
    expect(recyclerBtn.querySelector(".tech-card-status")!.textContent).toBe("要前提");
    expect(recyclerBtn.textContent).toContain("フィルター分配機");

    const electronicsBtn = container.querySelector('[data-tech-id="electronics"]')!;
    expect(electronicsBtn.title).toContain("前提技術：");
    expect(electronicsBtn.title).toContain("高度精錬技術");

    handle.destroy();
  });

  it("wires seed popover, tech drawer, and mutual exclusion cleanly", () => {
    const onResetWorld = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onResetWorld });
    const world = makeWorld();
    handle.update(world);

    const techToggleBtn = container.querySelector(".tech-toggle-btn")!;
    const techDrawer = container.querySelector(".tech-drawer")!;
    const seedToggleBtn = container.querySelector(".seed-toggle-btn")!;
    const seedPopover = container.querySelector(".seed-popover")!;

    expect(techDrawer.style.display).toBe("none");
    expect(seedPopover.style.display).toBe("none");
    expect(techToggleBtn.ariaExpanded).toBe("false");

    techToggleBtn.dispatchEvent("click");
    expect(techDrawer.style.display).not.toBe("none");
    expect(techToggleBtn.ariaExpanded).toBe("true");

    seedToggleBtn.dispatchEvent("click");
    expect(techDrawer.style.display).toBe("none");
    expect(seedPopover.style.display).not.toBe("none");

    techToggleBtn.dispatchEvent("click");
    expect(seedPopover.style.display).toBe("none");
    expect(techDrawer.style.display).not.toBe("none");

    const seedInput = seedPopover.querySelector(".seed-input")!;
    const seedCurrentValue = seedPopover.querySelector('[data-testid="seed-current-value"]')!;
    const seedConfirmBox = seedPopover.querySelector('[data-testid="seed-confirm-box"]')!;
    const seedConfirmBtn = seedPopover.querySelector('[data-testid="seed-confirm-btn"]')!;
    const seedCancelBtn = seedPopover.querySelector('[data-testid="seed-cancel-btn"]')!;

    expect(seedCurrentValue.textContent).toBe("現在のシード: 42");
    expect(seedConfirmBox.style.display).toBe("none");

    // Open seedPopover, then test confirmation & cancel
    seedToggleBtn.dispatchEvent("click");
    expect(seedPopover.style.display).not.toBe("none");

    seedInput.value = "123";
    seedInput.dispatchEvent("input");
    seedPopover.querySelector(".reset-btn")!.dispatchEvent("click");
    expect(onResetWorld).not.toHaveBeenCalled();
    expect(seedConfirmBox.style.display).not.toBe("none");

    // Editing seedInput while confirmation is open clears stale pending confirmation
    seedInput.value = "456";
    seedInput.dispatchEvent("input");
    expect(seedConfirmBox.style.display).toBe("none");
    seedConfirmBtn.dispatchEvent("click");
    expect(onResetWorld).not.toHaveBeenCalled();

    // Cancel aborts reset, clears seedInputDirty, and restores current seed
    seedPopover.querySelector(".random-btn")!.dispatchEvent("click");
    expect(seedConfirmBox.style.display).not.toBe("none");
    seedCancelBtn.dispatchEvent("click");
    expect(seedConfirmBox.style.display).toBe("none");
    expect(seedInput.value).toBe("42");
    expect(onResetWorld).not.toHaveBeenCalled();

    // Closing popover after dirty input resets seedInputDirty so reopening prefills world.seed
    seedInput.value = "999";
    seedInput.dispatchEvent("input");
    seedToggleBtn.dispatchEvent("click"); // close
    expect(seedPopover.style.display).toBe("none");
    seedToggleBtn.dispatchEvent("click"); // reopen
    expect(seedPopover.style.display).not.toBe("none");
    expect(seedInput.value).toBe("42");

    // Confirm invokes onResetWorld(123)
    seedInput.value = "123";
    seedInput.dispatchEvent("input");
    seedPopover.querySelector(".reset-btn")!.dispatchEvent("click");
    seedConfirmBtn.dispatchEvent("click");
    expect(onResetWorld).toHaveBeenCalledWith(123);

    // Random seed also requires confirmation
    seedToggleBtn.dispatchEvent("click");
    seedPopover.querySelector(".random-btn")!.dispatchEvent("click");
    expect(onResetWorld).toHaveBeenCalledTimes(1);
    expect(seedConfirmBox.style.display).not.toBe("none");
    seedConfirmBtn.dispatchEvent("click");
    expect(onResetWorld).toHaveBeenCalledTimes(2);

    handle.destroy();
  });

  it("shows repairAllBtn only when faultedCount > 0 and calls onRepairAll", () => {
    const onRepairAll = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onRepairAll });
    const world = makeWorld();
    handle.update(world);

    const repairAllBtn = container.querySelector(".repair-all-btn")!;
    expect(repairAllBtn.style.display).toBe("none");

    world.buildings = {
      b1: {
        id: "b1",
        type: "miner",
        x: 0,
        y: 0,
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
      },
      b2: {
        id: "b2",
        type: "smelter",
        x: 1,
        y: 0,
        direction: "E",
        inputBuffer: {},
        outputBuffer: {},
        beltItems: [],
        craftProgress: 0,
        roundRobinIndex: 0,
        faulted: true,
        load: 0,
        idleTicks: 0,
        blockedTicks: 0,
      },
    };
    world.tiles = [
      [
        {
          x: 0,
          y: 0,
          terrain: "grass",
          deposit: { material: "iron_ore", remaining: 100, initialAmount: 100 },
          buildingId: "b1",
        },
      ],
    ];
    handle.update(world);

    expect(repairAllBtn.style.display).toBe("");
    expect(repairAllBtn.textContent).toBe("一括修理 (2)");
    expect(repairAllBtn.title).toContain("鉄板×3");
    repairAllBtn.dispatchEvent("click");
    expect(onRepairAll).toHaveBeenCalledTimes(1);

    handle.destroy();
  });

  it("renders SVG pause icon (no emoji tofu), tech recipe specs, and mobile info-drawer IPM/SPM", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.deliveryHistory = [{ tick: 50, material: "automation_module", amount: 12 }];
    handle.update(world);

    const pauseBtn = container.querySelector('[data-speed="0"]')!;
    expect(pauseBtn.querySelector("svg")).toBeTruthy();
    expect(pauseBtn.textContent).not.toContain("⏸");
    expect(pauseBtn.getAttribute("aria-label")).toBe("一時停止");

    const infoSpm = container.querySelector(".info-content-spm")!;
    expect(infoSpm.textContent).toBe("IPM:12 SPM:12");

    const advCard = container.querySelector('[data-tech-id="advanced_smelting"]')!;
    const recipeSpecs = advCard.querySelector(".tech-card-recipes")!;
    expect(recipeSpecs.textContent).toContain("鋼板製造");
    expect(recipeSpecs.textContent).toContain("30/分");
    expect(recipeSpecs.textContent).toContain("スラグ 25%");
    expect(recipeSpecs.textContent).not.toContain("鉱滓");
    expect(recipeSpecs.textContent).not.toContain("->");

    handle.destroy();
  });

  it("displays power gauge, stockpile chips, endgame rank, and syncs X-Ray and Mute toggles", () => {
    const onToggleXRay = vi.fn();
    const onToggleMute = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onToggleXRay, onToggleMute });

    const world = makeWorld();
    world.tick = 1000;
    world.power = { supplyKw: 100, demandKw: 200, powerRatio: 0.5, generatorCount: 0, activeGeneratorCount: 0 };
    world.stockpile = { iron_plate: 12, copper_plate: 8, iron_gear: 5, copper_wire: 3 };
    world.deliveryHistory = [{ tick: 900, material: "automation_module", amount: 30 }];
    handle.update(world);

    const powerEl = container.querySelector(".power-display")!;
    expect(powerEl.querySelector(".hud-power-text")!.textContent).toBe("電力:100/200kW (50%)");
    expect(powerEl.querySelector(".hud-power-fill")!.style.width).toBe("50%");
    expect(powerEl.getAttribute("data-power-warning")).toBe("true");

    expect(container.querySelector('[data-material="iron_plate"]')!.querySelector(".hud-stockpile-count")!.textContent).toBe("12");
    expect(container.querySelector('[data-material="copper_plate"]')!.querySelector(".hud-stockpile-count")!.textContent).toBe("8");
    expect(container.querySelector('[data-material="iron_gear"]')!.querySelector(".hud-stockpile-count")!.textContent).toBe("5");
    expect(container.querySelector('[data-material="copper_wire"]')!.querySelector(".hud-stockpile-count")!.textContent).toBe("3");

    const rankEl = container.querySelector(".rank-display")!;
    expect(rankEl.textContent).toBe("ランク:Silver");
    expect(rankEl.getAttribute("data-rank")).toBe("silver");

    const xrayBtn = container.querySelector(".xray-btn")!;
    xrayBtn.dispatchEvent("click");
    expect(onToggleXRay).toHaveBeenCalledTimes(1);
    expect(xrayBtn.getAttribute("data-active")).toBe("true");
    handle.setXRayActive?.(false);
    expect(xrayBtn.getAttribute("data-active")).toBe("false");

    const muteBtn = container.querySelector(".mute-btn")!;
    muteBtn.dispatchEvent("click");
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    expect(muteBtn.textContent).toBe("ミュート");
    handle.setMuted?.(false);
    expect(muteBtn.textContent).toBe("音声");

    handle.destroy();
  });

  it("wires save popover controls, mutual exclusion, best SPM display, and file import", async () => {
    const onSaveNow = vi.fn();
    const onExportSave = vi.fn();
    const onImportSave = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, {
      onSaveNow,
      onExportSave,
      onImportSave,
    });

    const saveToggleBtn = container.querySelector(".save-toggle-btn")!;
    const savePopover = container.querySelector(".save-popover")!;
    const techToggleBtn = container.querySelector(".tech-toggle-btn")!;
    const techDrawer = container.querySelector(".tech-drawer")!;
    const seedToggleBtn = container.querySelector(".seed-toggle-btn")!;
    const seedPopover = container.querySelector(".seed-popover")!;
    const infoToggleBtn = container.querySelector(".info-toggle-btn")!;
    const infoDrawer = container.querySelector(".info-drawer")!;

    expect(savePopover.style.display).toBe("none");
    expect(savePopover.getAttribute("aria-hidden")).toBe("true");
    expect(saveToggleBtn.getAttribute("aria-expanded")).toBe("false");

    techToggleBtn.dispatchEvent("click");
    expect(techDrawer.style.display).not.toBe("none");
    saveToggleBtn.dispatchEvent("click");
    expect(savePopover.style.display).not.toBe("none");
    expect(savePopover.getAttribute("aria-hidden")).toBe("false");
    expect(saveToggleBtn.getAttribute("aria-expanded")).toBe("true");
    expect(techDrawer.style.display).toBe("none");

    seedToggleBtn.dispatchEvent("click");
    expect(seedPopover.style.display).not.toBe("none");
    expect(savePopover.style.display).toBe("none");

    saveToggleBtn.dispatchEvent("click");
    expect(savePopover.style.display).not.toBe("none");
    infoToggleBtn.dispatchEvent("click");
    expect(infoDrawer.style.display).not.toBe("none");
    expect(savePopover.style.display).toBe("none");

    saveToggleBtn.dispatchEvent("click");
    expect(savePopover.style.display).not.toBe("none");
    savePopover.querySelector(".save-close-btn")!.dispatchEvent("click");
    expect(savePopover.style.display).toBe("none");

    const bestSpmEl = container.querySelector(".best-spm-display")!;
    expect(bestSpmEl.textContent).toBe("このシード最高 SPM: 0");
    handle.setBestSpm?.(42);
    expect(bestSpmEl.textContent).toBe("このシード最高 SPM: 42");
    handle.setBestSpm?.(-5);
    expect(bestSpmEl.textContent).toBe("このシード最高 SPM: 0");

    container.querySelector(".save-now-btn")!.dispatchEvent("click");
    expect(onSaveNow).toHaveBeenCalledTimes(1);

    container.querySelector(".save-export-btn")!.dispatchEvent("click");
    expect(onExportSave).toHaveBeenCalledTimes(1);

    const fileInput = container.querySelector(".save-file-input")!;
    container.querySelector(".save-import-btn")!.dispatchEvent("click");
    expect(fileInput.click).toHaveBeenCalledTimes(1);

    fileInput.value = "C:\\fakepath\\save.json";
    fileInput.files = [{ text: async () => '{"version":1,"world":{}}' }];
    fileInput.dispatchEvent("change");
    await Promise.resolve();
    expect(fileInput.value).toBe("");
    expect(onImportSave).toHaveBeenCalledWith('{"version":1,"world":{}}');

    handle.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("updates active speed button via setSpeed()", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const speedBtns = container.querySelectorAll(".speed-btn");
    expect(speedBtns[1]!.className).toContain("active");

    handle.setSpeed?.(0);
    expect(speedBtns[0]!.className).toContain("active");
    expect(speedBtns[1]!.className).not.toContain("active");

    handle.setSpeed?.(4);
    expect(speedBtns[3]!.className).toContain("active");
    expect(speedBtns[0]!.className).not.toContain("active");

    handle.setSpeed?.(1);
    expect(speedBtns[1]!.className).toContain("active");
    expect(speedBtns[3]!.className).not.toContain("active");

    handle.destroy();
  });

  it("renders mobile info-drawer sections, quest progress, RP/Rank readouts, and synced action buttons", () => {
    const onToggleXRay = vi.fn();
    const onToggleMute = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onToggleXRay, onToggleMute });

    const world = makeWorld();
    world.tutorialPhase = 1;
    world.unlockedTechs = ["filter_splitter"];
    world.researchPoints = 420;
    world.tick = 1000;
    world.activeQuests = [
      {
        questId: "quest_0",
        stepIndex: 0,
        progress: { iron_plate: 5 },
        startedAtTick: 500,
        questCatalogId: "iron_plate",
        targets: { iron_plate: 15 },
        rewardPoints: 50,
      } as ActiveQuestState,
    ];
    world.deliveryHistory = [{ tick: 90, material: "automation_module", amount: 30 }];
    handle.update(world);

    const infoDrawer = container.querySelector(".info-drawer")!;
    expect(infoDrawer.querySelector(".info-content-tutorial")!.textContent).toContain("チュートリアル：Phase 1");
    expect(infoDrawer.querySelector(".info-content-tech")!.textContent).toBe("研究：1/12");
    expect(infoDrawer.querySelector(".info-content-quests")!.textContent).toContain("鉄板 5/15");
    expect(infoDrawer.querySelector(".info-content-quests")!.textContent).toContain("残り10分");
    expect(infoDrawer.querySelector(".info-content-rp")!.textContent).toBe("RP:420");
    expect(infoDrawer.querySelector(".info-content-rank")!.textContent).toBe("ランク:Silver");

    const infoXrayBtn = infoDrawer.querySelector(".info-xray-btn")!;
    infoXrayBtn.dispatchEvent("click");
    expect(onToggleXRay).toHaveBeenCalledTimes(1);
    expect(infoXrayBtn.getAttribute("data-active")).toBe("true");
    expect(container.querySelector(".xray-btn")!.getAttribute("data-active")).toBe("true");

    const infoMuteBtn = infoDrawer.querySelector(".info-mute-btn")!;
    infoMuteBtn.dispatchEvent("click");
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    expect(infoMuteBtn.textContent).toBe("ミュート");
    expect(container.querySelector(".mute-btn")!.textContent).toBe("ミュート");

    container.querySelector(".info-toggle-btn")!.dispatchEvent("click");
    expect(infoDrawer.style.display).not.toBe("none");
    infoDrawer.querySelector(".info-seed-btn")!.dispatchEvent("click");
    expect(infoDrawer.style.display).toBe("none");
    expect(container.querySelector(".seed-popover")!.style.display).not.toBe("none");

    container.querySelector(".info-toggle-btn")!.dispatchEvent("click");
    infoDrawer.querySelector(".info-save-btn")!.dispatchEvent("click");
    expect(infoDrawer.style.display).toBe("none");
    expect(container.querySelector(".save-popover")!.style.display).not.toBe("none");

    infoDrawer.querySelector(".info-close-btn")!.dispatchEvent("click");
    expect(infoDrawer.style.display).toBe("none");

    handle.destroy();
  });

  it("renders 2-tab tech drawer with AI ツール拡張（手動） tab, 3 branches / 8 nodes, AP gauge, and onUnlockToolNode callback", () => {
    const onUnlockToolNode = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onUnlockToolNode });
    const world = makeWorld();
    world.researchPoints = 200;
    world.stockpile = { iron_plate: 50, copper_plate: 50, iron_gear: 20, copper_wire: 20 };
    handle.update(world);

    const techDrawer = container.querySelector(".tech-drawer")!;
    const factoryTabBtn = techDrawer.querySelector('[data-tab="factory"]')!;
    const aiToolsTabBtn = techDrawer.querySelector('[data-tab="ai-tools"]')!;
    const factoryPanel = techDrawer.querySelector('[data-tab-panel="factory"]')!;
    const aiToolsPanel = techDrawer.querySelector('[data-tab-panel="ai-tools"]')!;

    expect(factoryTabBtn.textContent).toBe("工場テック");
    expect(aiToolsTabBtn.textContent).toBe("AI ツール拡張（手動）");
    expect(factoryPanel.style.display).not.toBe("none");
    expect(aiToolsPanel.style.display).toBe("none");

    // Switch to AI tools tab
    aiToolsTabBtn.dispatchEvent("click");
    expect(factoryPanel.style.display).toBe("none");
    expect(aiToolsPanel.style.display).not.toBe("none");
    expect(aiToolsTabBtn.getAttribute("aria-selected")).toBe("true");
    expect(factoryTabBtn.getAttribute("aria-selected")).toBe("false");

    // 3 branches and 8 tool nodes
    expect(aiToolsPanel.querySelectorAll(".ai-tool-branch-section")).toHaveLength(3);
    expect(aiToolsPanel.querySelectorAll(".ai-tool-card")).toHaveLength(8);
    expect(aiToolsPanel.querySelector('[data-testid="ai-ap-status"]')!.textContent).toContain("AP: 12/12");

    // tool_survey should be unlockable, tool_telemetry should require prereq
    const surveyCard = aiToolsPanel.querySelector('[data-tool-node-id="tool_survey"]')!;
    const telemetryCard = aiToolsPanel.querySelector('[data-tool-node-id="tool_telemetry"]')!;
    expect(surveyCard.disabled).toBe(false);
    expect(surveyCard.getAttribute("data-unlockable")).toBe("true");
    expect(surveyCard.querySelector(".ai-tool-card-status")!.textContent).toBe("解放可");
    expect(telemetryCard.disabled).toBe(true);
    expect(telemetryCard.querySelector(".ai-tool-card-status")!.textContent).toBe("要前提");

    surveyCard.dispatchEvent("click");
    expect(onUnlockToolNode).toHaveBeenCalledWith("tool_survey");

    // Mark tool_survey unlocked and check non-destructive status update
    world.agentPolicy = {
      unlockedToolNodes: ["tool_survey"],
      ap: 12,
      maxAp: 12,
      apRegenPerMinute: 20,
      lastApTick: world.tick,
    };
    handle.update(world);
    expect(surveyCard.disabled).toBe(true);
    expect(surveyCard.getAttribute("data-unlocked")).toBe("true");
    expect(surveyCard.querySelector(".ai-tool-card-status")!.textContent).toBe("済");
    expect(telemetryCard.disabled).toBe(false);
    expect(telemetryCard.querySelector(".ai-tool-card-status")!.textContent).toBe("解放可");

    handle.destroy();
  });

  it("renders wide_telemetry (170 RP, prereq sensor + advanced_smelting) in factory tech drawer and triggers unlock", () => {
    const onUnlockTech = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onUnlockTech });
    const world = makeWorld();
    world.researchPoints = 300;
    world.unlockedTechs = ["filter_splitter", "sensor"];
    handle.update(world);

    const wideCard = container.querySelector('[data-tech-id="wide_telemetry"]')!;
    expect(wideCard).toBeTruthy();
    expect(wideCard.disabled).toBe(true);
    expect(wideCard.querySelector(".tech-card-status")!.textContent).toBe("要前提");
    expect(wideCard.textContent).toContain("170RP");

    world.unlockedTechs.push("advanced_smelting");
    handle.update(world);
    expect(wideCard.disabled).toBe(false);
    expect(wideCard.querySelector(".tech-card-status")!.textContent).toBe("解放可");
    wideCard.dispatchEvent("click");
    expect(onUnlockTech).toHaveBeenCalledWith("wide_telemetry");

    handle.destroy();
  });
});
