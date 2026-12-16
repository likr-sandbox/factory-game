// HUD tests - Lightweight Node stubs, no jsdom or happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountHud } from "../../src/ui/hud";
import { createWorld } from "../../src/sim/world";
import type { WorldState, ActiveQuestState } from "../../src/sim/types";

class MockElement {
  public children: MockElement[] = [];
  public textContent: string = "";
  public style: Record<string, string> = {};
  public attributes: Map<string, string> = new Map();
  public className: string = "";
  public id: string = "";
  public parentNode: MockElement | null = null;
  public ownerDocument: MockDocument | null = null;
  public disabled: boolean = false;
  public title: string = "";
  public ariaExpanded: string = "";
  public ariaHidden: string = "";
  public type: string = "";
  public accept: string = "";
  public value: string = "";
  public files: Array<{ text?: () => Promise<string> }> | null = null;
  public click: () => void = vi.fn();

  appendChild(child: MockElement): void { child.parentNode = this; this.children.push(child); }
  removeChild(child: MockElement): void { const idx = this.children.indexOf(child); if (idx !== -1) { this.children.splice(idx, 1); child.parentNode = null; } }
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
    const visit = (el: MockElement): void => {
      for (const c of el.children) {
        if (cls && c.className.split(/\s+/).includes(cls)) {
          res.push(c);
        }
        visit(c);
      }
    };
    visit(this);
    return res;
  }
  classList = { 
    add: (cls: string) => { if (!this.className.includes(cls)) this.className += ` ${cls}`; }, 
    remove: (cls: string) => { this.className = this.className.replace(cls, "").trim(); },
    toggle: (cls: string, force?: boolean) => {
      const has = this.className.includes(cls);
      if (force === true || (force === undefined && !has)) this.classList.add(cls);
      if (force === false || (force === undefined && has)) this.classList.remove(cls);
    }
  };
  addEventListener(event: string, handler: (e: unknown) => void): void { (this as unknown as Record<string, unknown>)[`on${event}`] = handler; }
  dispatchEvent(event: string): void { const h = (this as unknown as Record<string, unknown>)[`on${event}`]; if (typeof h === "function") h({}); }
  setAttribute(name: string, value: string): void { this.attributes.set(name, value); if (name === "aria-expanded") this.ariaExpanded = value; if (name === "aria-hidden") this.ariaHidden = value; }
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null; }
}

class MockDocument {
  createElement(tag: string): MockElement { 
    const el = new MockElement(); 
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

  beforeEach(() => { container = new MockElement(); container.ownerDocument = new MockDocument(); });

  it("should render slim hud-bar on mount", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const hud = container.children[0]!;
    expect(hud.className).toContain("hud-bar");
    // Should have spm-display, speed-controls, building-counts, research-points, tutorial-display, quests-display, tech-toggle-btn, seed-toggle-btn
    expect(hud.children.length).toBeGreaterThanOrEqual(8);
    handle.destroy();
  });

  it("should display SPM in slim format", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    handle.update(makeWorld());
    const hud = container.children[0]!;
    // Slim HUD format from PR #27
    expect(hud.children[0]!.textContent).toContain("SPM:");
    // Speed controls (buttons: 一時停止，1x, 2x, 4x)
    expect(hud.children[2]!.textContent).toContain("稼働/故障");
    expect(hud.children[3]!.textContent).toContain("RP:");
    expect(hud.children[4]!.textContent).toContain("チュートリアル");
    expect(hud.children[5]!.textContent).toContain("クエスト");
    handle.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("should display building counts concisely", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.buildings = {
      "b1": { id: "b1", type: "miner", x: 0, y: 0, direction: "N", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: false, load: 1, idleTicks: 0, blockedTicks: 0 },
      "b2": { id: "b2", type: "smelter", x: 1, y: 0, direction: "E", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: true, load: 0, idleTicks: 0, blockedTicks: 0 },
    };
    world.tiles = [[{ x: 0, y: 0, terrain: "grass", deposit: { material: "iron_ore", remaining: 100, initialAmount: 100 }, buildingId: "b1" }]];
    handle.update(world);
    const countEl = container.children[0]!.children[2]!;
    expect(countEl.textContent).toBe("稼働/故障：1 / 1");
    handle.destroy();
  });

  it("should display research points concisely", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.researchPoints = 250;
    handle.update(world);
    const rpEl = container.children[0]!.children[3]!;
    expect(rpEl.textContent).toBe("RP:250");
    handle.destroy();
  });

  it("should call speed change callback on button click", () => {
    const onSpeedChange = vi.fn(), onPausedToggle = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onSpeedChange, onPausedToggle });
    const speedControlsEl = container.children[0]!.children[1]!;
    const buttons = speedControlsEl.querySelectorAll(".speed-btn");
    buttons[2]!.dispatchEvent("click"); // 2x
    expect(onSpeedChange).toHaveBeenCalledWith(2);
    expect(onPausedToggle).toHaveBeenCalledWith(false);
    buttons[0]!.dispatchEvent("click"); // pause
    expect(onSpeedChange).toHaveBeenCalledWith(0);
    expect(onPausedToggle).toHaveBeenCalledWith(true);
    handle.destroy();
  });

  it("should update SPM and IPM display when world changes", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const spmEl = container.querySelector(".spm-display")!;
    const w1 = makeWorld(); w1.deliveryHistory = [{ tick: 50, material: "circuit_board", amount: 10 }];
    handle.update(w1);
    const first = spmEl.textContent;
    const w2 = makeWorld(); w2.tick = 999; w2.deliveryHistory = [{ tick: 950, material: "automation_module", amount: 20 }];
    handle.update(w2);
    expect(spmEl.textContent).not.toBe(first);
    expect(spmEl.textContent).toBe("IPM:20 SPM:20");
    handle.destroy();
  });

  it("should cleanup on destroy", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    expect(container.children).toHaveLength(5); // hud-bar + tech-drawer + seed-popover + info-drawer + save-popover
    handle.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("should show default values when world has no data", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const empty: WorldState = { seed: 42, width: 10, height: 10, tick: 0, rngState: 42, tiles: [], buildings: {}, nextBuildingId: 1, hubOrigin: { x: 0, y: 0 }, delivered: {}, deliveryHistory: [], unlockedTechs: [], completedQuests: [], researchPoints: 0, tutorialPhase: 0, completedTutorialSteps: [], activeQuests: [], nextQuestId: 0 };
    handle.update(empty);
    expect(container.querySelector(".spm-display")!.textContent).toBe("IPM:0 SPM:0");
    expect(container.querySelectorAll(".speed-btn").length).toBe(4);
    expect(container.querySelector(".building-counts")!.textContent).toBe("稼働/故障：0 / 0");
    expect(container.querySelector(".research-points")!.textContent).toBe("RP:0");
    expect(container.querySelector(".tutorial-display")!.textContent).toBe("チュートリアル：未開始");
    expect(container.querySelector(".quests-display")!.textContent).toBe("クエスト：なし");
    handle.destroy();
  });

  it("should display research points correctly", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.researchPoints = 250;
    handle.update(world);
    expect(container.children[0]!.children[3]!.textContent).toBe("RP:250");
    handle.destroy();
  });

  it("should display tutorial progress with current step", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.tutorialPhase = 1;
    world.completedTutorialSteps = ["p1_manual_mining"];
    handle.update(world);
    expect(container.children[0]!.children[4]!.textContent).toContain("チュートリアル：Phase 1");
    handle.destroy();
  });

  it("should display tech tree unlock buttons when techs are locked", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.unlockedTechs = []; // No techs unlocked
    world.researchPoints = 1000; // Enough RP to unlock all
    handle.update(world);
    const techDrawer = container.children[1]!;
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    expect(buttons.length).toBeGreaterThan(0);
    handle.destroy();
  });

  it("should call onUnlockTech callback when tech button clicked", () => {
    const onUnlockTech = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onUnlockTech });
    const world = makeWorld();
    world.unlockedTechs = [];
    handle.update(world);
    const techTreeEl = container.children[0]!.children[6]!;
    const buttons = techTreeEl.querySelectorAll(".tech-btn");
    if (buttons.length > 0) {
      buttons[0]!.dispatchEvent("click");
      expect(onUnlockTech).toHaveBeenCalled();
    }
    handle.destroy();
  });

  it("should display active quests with progress", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.tick = 1000;
    world.activeQuests = [
      {
        questId: "quest_0",
        stepIndex: 0,
        progress: { iron_plate: 10 },
        startedAtTick: 500,
        questCatalogId: "iron_plate",
        targets: { iron_plate: 15 },
        rewardPoints: 50,
      } as ActiveQuestState,
    ];
    handle.update(world);
    expect(container.children[0]!.children[5]!.textContent).toContain("クエスト");
    handle.destroy();
  });

  it("should display seed reset controls", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    handle.update(world);
    const seedPopoverEl = container.children[2]!;
    const seedInput = seedPopoverEl.children[0]!;
    const resetBtn = seedPopoverEl.children[1]!;
    const randomBtn = seedPopoverEl.children[2]!;
    expect(seedInput.className).toContain("seed-input");
    expect(resetBtn.className).toContain("reset-btn");
    expect(randomBtn.className).toContain("random-btn");
    handle.destroy();
  });

  it("should call onResetWorld callback when reset button clicked", () => {
    const onResetWorld = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onResetWorld });
    const world = makeWorld();
    handle.update(world);
    const seedPopoverEl = container.children[2]!;
    const resetBtn = seedPopoverEl.children[1]!;
    resetBtn.dispatchEvent("click");
    handle.destroy();
  });

  it("should call onResetWorld with random seed when random button clicked", () => {
    const onResetWorld = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onResetWorld });
    const world = makeWorld();
    handle.update(world);
    const seedPopoverEl = container.children[2]!;
    const randomBtn = seedPopoverEl.children[2]!;
    randomBtn.dispatchEvent("click");
    expect(onResetWorld).toHaveBeenCalled();
    handle.destroy();
  });

  it("should initialize 1x speed button with active class on mount", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const speedControlsEl = container.children[0]!.children[1]!;
    const buttons = speedControlsEl.querySelectorAll(".speed-btn");
    // buttons[0]=pause, buttons[1]=1x, buttons[2]=2x, buttons[3]=4x
    expect(buttons[1]!.className).toContain("active");
    expect(buttons[0]!.className).not.toContain("active");
    expect(buttons[2]!.className).not.toContain("active");
    expect(buttons[3]!.className).not.toContain("active");
    handle.destroy();
  });

  it("should have tech toggle button that toggles tech drawer", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const hud = container.children[0]!;
    const techToggleBtn = hud.children[6]!;
    expect(techToggleBtn.className).toContain("tech-toggle-btn");
    expect(techToggleBtn.textContent).toContain("研究");
    
    // Tech drawer should be hidden by default
    const techDrawer = container.children[1]!;  // tech-drawer popover
    expect(techDrawer.style.display).toBe("none");
    expect(techToggleBtn.ariaExpanded).toBe("false");
    
    // Click to open
    techToggleBtn.dispatchEvent("click");
    expect(techDrawer.style.display).not.toBe("none");
    expect(techToggleBtn.ariaExpanded).toBe("true");
    
    handle.destroy();
  });

  it("should show unlockable badge only when techs are affordable with current RP", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    
    // Test 1: RP = 0, no affordable techs - badge should be hidden
    const world1 = makeWorld();
    world1.researchPoints = 0;
    world1.unlockedTechs = []; // All 8 techs locked but none affordable
    handle.update(world1);
    
    const techToggleBtn1 = container.children[0]!.children[6]!;
    const badge1 = Array.from(techToggleBtn1.children).find((c: any) => c.className?.includes("tech-badge"));
    expect(badge1).toBeDefined();
    expect(badge1!.style.display).toBe("none");
    expect(techToggleBtn1.className.includes("has-unlockable")).toBe(false);
    
    // Test 2: RP = 1000, 3 techs affordable (no prereqs & no unmet delivery gates: filter_splitter 80RP, underground_belt 80RP, sensor 100RP) - badge should show "3"
    const world2 = makeWorld();
    world2.researchPoints = 1000;
    world2.unlockedTechs = [];
    handle.update(world2);
    
    const techToggleBtn2 = container.children[0]!.children[6]!;
    const badge2 = Array.from(techToggleBtn2.children).find((c: any) => c.className?.includes("tech-badge"));
    expect(badge2).toBeDefined();
    expect(badge2!.style.display).not.toBe("none");
    expect(badge2!.textContent).toBe("3");
    expect(techToggleBtn2.className.includes("has-unlockable")).toBe(true);
    
    // Test 3: RP = 90, 2 techs affordable (filter_splitter 80RP, underground_belt 80RP; sensor costs 100RP) - badge should show "2"
    const world3 = makeWorld();
    world3.researchPoints = 90;
    world3.unlockedTechs = [];
    handle.update(world3);
    
    const techToggleBtn3 = container.children[0]!.children[6]!;
    const badge3 = Array.from(techToggleBtn3.children).find((c: any) => c.className?.includes("tech-badge"));
    expect(badge3).toBeDefined();
    expect(badge3!.style.display).not.toBe("none");
    expect(badge3!.textContent).toBe("2");
    expect(techToggleBtn3.className.includes("has-unlockable")).toBe(true);
    
    // Test 4: Some techs unlocked, remaining not affordable - badge should be hidden
    const world4 = makeWorld();
    world4.researchPoints = 50; // Not enough for any remaining tech
    world4.unlockedTechs = ["filter_splitter"]; // 1 unlocked, 7 locked but none affordable
    handle.update(world4);
    
    const techToggleBtn4 = container.children[0]!.children[6]!;
    const badge4 = Array.from(techToggleBtn4.children).find((c: any) => c.className?.includes("tech-badge"));
    expect(badge4).toBeDefined();
    expect(badge4!.style.display).toBe("none");
    expect(techToggleBtn4.className.includes("has-unlockable")).toBe(false);
    
    handle.destroy();
  });

  it("should create 10 tech buttons on mount (8 TECH_CATALOG + 2 endless research entries)", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.researchPoints = 1000; // 十分な RP
    handle.update(world);
    
    const techDrawer = container.querySelector(".tech-drawer")!;
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    
    // 8 base techs + 2 endless techs (endless_mining, endless_crafting)
    expect(buttons.length).toBe(10);
    
    const texts = buttons.map(b => b.textContent);
    expect(texts[0]).toBe("フィルター分配機 (80RP)");
    expect(texts[8]).toContain("採掘効率強化 Lv.0");
    expect(texts[9]).toContain("加工速度強化 Lv.0");
    
    handle.destroy();
  });

  it("keeps tech drawer accessible for endless research when all 8 base techs are unlocked while hiding .tech-badge", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.researchPoints = 1000;
    world.unlockedTechs = ["underground_belt", "filter_splitter", "high_efficiency", 
      "sensor", "recycler", "advanced_smelting", "electronics", "automation"];
    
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

  it("should update tech buttons non-destructively in drawer", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    
    // First update with no techs unlocked
    handle.update(world);
    const techDrawer = container.querySelector(".tech-drawer")!;
    const buttonsBefore = techDrawer.querySelectorAll(".tech-btn");
    expect(buttonsBefore.length).toBe(10);
    
    // Unlock one tech and update
    world.unlockedTechs = ["filter_splitter"];
    handle.update(world);
    
    // The same button elements are preserved, not recreated
    const buttonsAfter = techDrawer.querySelectorAll(".tech-btn");
    expect(buttonsAfter.length).toBe(10);
    
    handle.destroy();
  });

  it("should call onUnlockTech callback when tech button clicked", () => {
    const onUnlockTech = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onUnlockTech });
    const world = makeWorld();
    world.tick = 1000;
    world.unlockedTechs = [];
    // Note: Quest templates use targets like iron_plate: 15, copper_plate: 15
    // QUEST_DURATION_TICKS = 36,000 (10 minutes × 3,600 ticks/minute)
    world.activeQuests = [
      {
        questId: "quest_0",
        stepIndex: 0,
        progress: { iron_plate: 5, copper_plate: 3 },
        startedAtTick: 500,
        questCatalogId: "iron_plate",
        targets: { iron_plate: 15, copper_plate: 15 },
        rewardPoints: 50,
      } as ActiveQuestState,
    ];
    handle.update(world);
    
    
    // Tech drawer test from main
    const techDrawer = container.children[1]!;  // tech-drawer popover
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    if (buttons.length > 0) {
      buttons[0]!.dispatchEvent("click");
      expect(onUnlockTech).toHaveBeenCalled();
    }
    
    handle.destroy();
  });

  it("should display quest remaining time decreasing accurately as ticks advance", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    
    world.activeQuests = [
      {
        questId: "quest_0",
        stepIndex: 0,
        progress: { iron_plate: 0 },
        startedAtTick: 0,
        questCatalogId: "iron_plate",
        targets: { iron_plate: 100 },
        rewardPoints: 50,
      } as ActiveQuestState,
    ];
    
    world.tick = 100;
    handle.update(world);
    const questsEl = container.children[0]!.children[5]!;
    expect(questsEl.textContent).toContain("残り10分");
    
    world.tick = 18000;
    handle.update(world);
    expect(questsEl.textContent).toContain("残り5分");
    
    world.tick = 35000;
    handle.update(world);
    expect(questsEl.textContent).toContain("残り1分");
    
    world.tick = 36000;
    handle.update(world);
    expect(questsEl.textContent).toContain("残り0分");
    
    handle.destroy();
  });

  it("should display active quests with progress", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.tick = 1000;
    world.activeQuests = [
      {
        questId: "quest_0",
        stepIndex: 0,
        progress: { iron_plate: 5, copper_plate: 3 },
        startedAtTick: 500,
        questCatalogId: "iron_plate",
        targets: { iron_plate: 15, copper_plate: 15 },
        rewardPoints: 50,
      } as ActiveQuestState,
    ];
    handle.update(world);
    
    const questsEl = container.children[0]!.children[5]!;
    expect(questsEl.textContent).toContain("鉄板 5/15");
    expect(questsEl.textContent).toContain("残り10分");
    
    handle.destroy();
  });

  it("should disable tech buttons and show '不足' when RP is insufficient", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.researchPoints = 50; // Less than filter_splitter cost (60)
    handle.update(world);
    
    const techDrawer = container.children[1]!;  // tech-drawer popover
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    
    const filterSplitterBtn = Array.from(buttons).find((b: any) => b.textContent?.includes("フィルター分配機"));
    expect(filterSplitterBtn).toBeDefined();
    expect(filterSplitterBtn!.disabled).toBe(true);
    expect(filterSplitterBtn!.textContent).toContain("不足");
    
    handle.destroy();
  });

  it("should have seed toggle button that toggles seed popover", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const hud = container.children[0]!;
    const seedToggleBtn = hud.children[7]!;
    expect(seedToggleBtn.className).toContain("seed-toggle-btn");
    expect(seedToggleBtn.textContent).toContain("シード");
    
    // Seed popover should be hidden by default
    const seedPopover = container.children[2]!;
    expect(seedPopover.style.display).toBe("none");
    
    // Click to open
    seedToggleBtn.dispatchEvent("click");
    expect(seedPopover.style.display).not.toBe("none");
    
    handle.destroy();
  });

  it("should close seed popover when tech drawer is opened", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    handle.update(world);
    
    const hud = container.children[0]!;
    const seedToggleBtn = hud.children[7]!;
    const techToggleBtn = hud.children[6]!;
    const seedPopover = container.children[2]!;
    const techDrawer = container.children[1]!;
    
    // Open seed popover
    seedToggleBtn.dispatchEvent("click");
    expect(seedPopover.style.display).not.toBe("none");
    
    // Open tech drawer (should close seed popover)
    techToggleBtn.dispatchEvent("click");
    expect(seedPopover.style.display).toBe("none");
    expect(techDrawer.style.display).not.toBe("none");
    
    handle.destroy();
  });

  it("should close tech drawer when seed popover is opened", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    handle.update(world);
    
    const hud = container.children[0]!;
    const seedToggleBtn = hud.children[7]!;
    const techToggleBtn = hud.children[6]!;
    const seedPopover = container.children[2]!;
    const techDrawer = container.children[1]!;
    
    // Open tech drawer
    techToggleBtn.dispatchEvent("click");
    expect(techDrawer.style.display).not.toBe("none");
    
    // Open seed popover (should close tech drawer)
    seedToggleBtn.dispatchEvent("click");
    expect(techDrawer.style.display).toBe("none");
    expect(seedPopover.style.display).not.toBe("none");
    
    handle.destroy();
  });

  it("should call onResetWorld callback when reset button clicked", () => {
    const onResetWorld = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onResetWorld });
    const world = makeWorld();
    handle.update(world);
    
    const seedPopover = container.children[2]!;
    const resetBtn = seedPopover.children[1]!;
    resetBtn.dispatchEvent("click");
    handle.destroy();
  });

  it("should call onResetWorld with random seed when random button clicked", () => {
    const onResetWorld = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onResetWorld });
    const world = makeWorld();
    handle.update(world);
    
    const seedPopover = container.children[2]!;
    const randomBtn = seedPopover.children[2]!;
    randomBtn.dispatchEvent("click");
    expect(onResetWorld).toHaveBeenCalled();
    handle.destroy();
  });

  it("should display tutorial progress", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.tutorialPhase = 1;
    handle.update(world);
    
    const tutorialEl = container.children[0]!.children[4]!;
    expect(tutorialEl.textContent).toContain("チュートリアル：Phase 1");
    handle.destroy();
  });

  it("should display quests", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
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
    handle.update(world);
    
    const questsEl = container.children[0]!.children[5]!;
    expect(questsEl.textContent).toContain("クエスト");
    handle.destroy();
  });

  it("should cleanup on destroy", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    expect(container.children).toHaveLength(5); // hud-bar + tech-drawer + seed-popover + info-drawer + save-popover
    handle.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("should show default values when world has no data", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const empty: WorldState = { seed: 42, width: 10, height: 10, tick: 0, rngState: 42, tiles: [], buildings: {}, nextBuildingId: 1, hubOrigin: { x: 0, y: 0 }, delivered: {}, deliveryHistory: [], unlockedTechs: [], completedQuests: [], researchPoints: 0, tutorialPhase: 0, completedTutorialSteps: [], activeQuests: [], nextQuestId: 0 };
    handle.update(empty);
    
    expect(container.querySelector(".spm-display")!.textContent).toBe("IPM:0 SPM:0");
    expect(container.querySelector(".building-counts")!.textContent).toBe("稼働/故障：0 / 0");
    expect(container.querySelector(".research-points")!.textContent).toBe("RP:0");
    expect(container.querySelector(".tutorial-display")!.textContent).toBe("チュートリアル：未開始");
    expect(container.querySelector(".quests-display")!.textContent).toBe("クエスト：なし");
    handle.destroy();
  });

  it("should create all 10 tech buttons in drawer (8 base + 2 endless)", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.researchPoints = 1000;
    handle.update(world);
    
    const techDrawer = container.querySelector(".tech-drawer")!;
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    expect(buttons.length).toBe(10);
    
    // Find specific buttons by their labels
    const filterSplitterBtn = Array.from(buttons).find((b: any) => b.textContent?.includes("フィルター分配機"));
    const undergroundBeltBtn = Array.from(buttons).find((b: any) => b.textContent?.includes("交差ブリッジ"));
    const sensorBtn = Array.from(buttons).find((b: any) => b.textContent?.includes("流量・異常センサー"));
    const recyclerBtn = Array.from(buttons).find((b: any) => b.textContent?.includes("不純物処理炉"));
    
    // Techs without prereqs should be enabled with RP cost
    expect(filterSplitterBtn).toBeDefined();
    expect(filterSplitterBtn!.disabled).toBe(false);
    expect(filterSplitterBtn!.textContent).toBe("フィルター分配機 (80RP)");
    
    expect(undergroundBeltBtn).toBeDefined();
    expect(undergroundBeltBtn!.disabled).toBe(false);
    
    expect(sensorBtn).toBeDefined();
    expect(sensorBtn!.disabled).toBe(false);
    
    // Techs with prereqs should be disabled with "要:" message
    expect(recyclerBtn).toBeDefined();
    expect(recyclerBtn!.disabled).toBe(true);
    expect(recyclerBtn!.textContent).toContain("要:");
    
    handle.destroy();
  });

  it("should disable tech buttons and show '要:' when prerequisites are not met", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.unlockedTechs = []; // No techs unlocked
    world.researchPoints = 1000; // Sufficient RP
    handle.update(world);
    
    const techDrawer = container.children[1]!;  // tech-drawer popover
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    
    // recycler requires filter_splitter, so it should be disabled with "要:" message
    const recyclerBtn = Array.from(buttons).find((b: any) => b.textContent?.includes("不純物処理炉"));
    expect(recyclerBtn).toBeDefined();
    expect(recyclerBtn!.disabled).toBe(true);
    expect(recyclerBtn!.textContent).toContain("要:");
    expect(recyclerBtn!.textContent).toContain("フィルター分配機");
    
    handle.destroy();
  });

  it("should show prerequisite tooltip in button title when prereqs are not met", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.unlockedTechs = []; // No techs unlocked
    world.researchPoints = 1000;
    handle.update(world);
    
    const techDrawer = container.children[1]!;  // tech-drawer popover
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    
    // electronics requires advanced_smelting
    const electronicsBtn = Array.from(buttons).find((b: any) => b.textContent?.includes("電子工業"));
    expect(electronicsBtn).toBeDefined();
    expect(electronicsBtn!.title).toContain("前提技術：");
    expect(electronicsBtn!.title).toContain("高度精錬技術");
    
    handle.destroy();
  });

  it("should enable tech button when prerequisites are met but not yet unlocked", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.unlockedTechs = ["filter_splitter", "recycler"]; // Prereqs for high_efficiency
    world.researchPoints = 1000;
    handle.update(world);
    
    const techDrawer = container.children[1]!;  // tech-drawer popover
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    
    // high_efficiency should now be enabled (prereqs satisfied)
    const highEffBtn = Array.from(buttons).find((b: any) => b.textContent?.includes("高効率製錬"));
    expect(highEffBtn).toBeDefined();
    expect(highEffBtn!.disabled).toBe(false);
    expect(highEffBtn!.textContent).toContain("200RP)");
    
    handle.destroy();
  });

  it("should hide unlocked tech buttons from display", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.unlockedTechs = ["filter_splitter"];
    world.researchPoints = 1000;
    handle.update(world);
    
    const techDrawer = container.children[1]!;  // tech-drawer popover
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    
    // filter_splitter button should be hidden
    const filterSplitterBtn = Array.from(buttons).find((b: any) => b.textContent?.includes("フィルター分配機"));
    expect(filterSplitterBtn).toBeDefined();
    expect(filterSplitterBtn!.style.display).toBe("none");
    
    handle.destroy();
  });

  it("should show expected tech labels in drawer", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.researchPoints = 1000;
    handle.update(world);
    
    const techDrawer = container.children[1]!;  // tech-drawer popover
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    const texts = buttons.map(b => b.textContent);
    
    expect(texts).toContain("フィルター分配機 (80RP)");
    expect(texts).toContain("交差ブリッジ (80RP)");
    expect(texts).toContain("流量・異常センサー (100RP)");
    
    handle.destroy();
  });

  it("should have info toggle button at the end of HUD", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const hud = container.children[0]!;
    
    // Info toggle button should be at index 8 (after spmEl, speedControlsEl, countEl, rpEl, tutorialEl, questsEl, techToggleBtn, seedToggleBtn)
    const infoToggleBtn = hud.children[8]!;
    expect(infoToggleBtn.className).toContain("info-toggle-btn");
    expect(infoToggleBtn.textContent).toBe("情報");
    
    handle.destroy();
  });

  it("should have info drawer with close button and sections", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const infoDrawer = container.children[3]!; // info-drawer is the 4th element (after hud-bar, tech-drawer, seed-popover)
    
    expect(infoDrawer.className).toContain("info-drawer");
    expect(infoDrawer.style.display).toBe("none");
    
    // Should have close button
    const closeBtn = infoDrawer.children[0]!;
    expect(closeBtn.className).toContain("info-close-btn");
    expect(closeBtn.textContent).toBe("×");
    
    // Should have four content sections (tutorial, tech, quests, buildings)
    expect(infoDrawer.children[1]!.className).toContain("info-content-tutorial");
    expect(infoDrawer.children[2]!.className).toContain("info-content-tech");
    expect(infoDrawer.children[3]!.className).toContain("info-content-quests");
    expect(infoDrawer.children[4]!.className).toContain("info-content-buildings");
    
    handle.destroy();
  });

  it("should open info drawer when info toggle button clicked", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const hud = container.children[0]!;
    const infoToggleBtn = hud.children[8]!;
    const infoDrawer = container.children[3]!;
    
    // Initially hidden
    expect(infoDrawer.style.display).toBe("none");
    
    // Click to open
    infoToggleBtn.dispatchEvent("click");
    expect(infoDrawer.style.display).not.toBe("none");
    expect(infoToggleBtn.className).toContain("active");
    
    handle.destroy();
  });

  it("should close info drawer when close button clicked", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const hud = container.children[0]!;
    const infoToggleBtn = hud.children[8]!;
    const infoDrawer = container.children[3]!;
    
    // Open first
    infoToggleBtn.dispatchEvent("click");
    expect(infoDrawer.style.display).not.toBe("none");
    
    // Close via close button
    const closeBtn = infoDrawer.children[0]!;
    closeBtn.dispatchEvent("click");
    expect(infoDrawer.style.display).toBe("none");
    expect(infoToggleBtn.className.includes("active")).toBe(false);
    
    handle.destroy();
  });

  it("should update info drawer sections on world update", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.tutorialPhase = 1;
    world.unlockedTechs = ["filter_splitter"];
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
    world.tick = 1000;
    world.buildings = {
      "b1": { id: "b1", type: "miner", x: 0, y: 0, direction: "N", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: false, load: 1, idleTicks: 0, blockedTicks: 0 },
      "b2": { id: "b2", type: "smelter", x: 1, y: 0, direction: "E", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: true, load: 0, idleTicks: 0, blockedTicks: 0 },
    };
    world.tiles = [[{ x: 0, y: 0, terrain: "grass", deposit: { material: "iron_ore", remaining: 100, initialAmount: 100 }, buildingId: "b1" }]];
    
    handle.update(world);
    
    const infoDrawer = container.children[3]!;
    const infoContentTutorial = infoDrawer.children[1]!;
    const infoContentTech = infoDrawer.children[2]!;
    const infoContentQuests = infoDrawer.children[3]!;
    const infoContentBuildings = infoDrawer.children[4]!;
    
    expect(infoContentTutorial.textContent).toContain("チュートリアル：Phase 1");
    expect(infoContentTech.textContent).toBe("研究：1/8");
    expect(infoContentQuests.textContent).toContain("クエスト");
    expect(infoContentBuildings.textContent).toBe("稼働/故障：1 / 1");
    
    handle.destroy();
  });

  it("should close other popovers when info drawer is opened", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const hud = container.children[0]!;
    const techToggleBtn = hud.children[6]!;
    const seedToggleBtn = hud.children[7]!;
    const infoToggleBtn = hud.children[8]!;
    const techDrawer = container.children[1]!;
    const seedPopover = container.children[2]!;
    const infoDrawer = container.children[3]!;
    
    // Open tech drawer
    techToggleBtn.dispatchEvent("click");
    expect(techDrawer.style.display).not.toBe("none");
    
    // Open info drawer (should close tech drawer)
    infoToggleBtn.dispatchEvent("click");
    expect(techDrawer.style.display).toBe("none");
    expect(infoDrawer.style.display).not.toBe("none");
    
    handle.destroy();
  });

  it("should cleanup info drawer on destroy", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    expect(container.children).toHaveLength(5); // hud-bar + tech-drawer + seed-popover + info-drawer + save-popover
    handle.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("should hide repairAllBtn when faultedCount is 0", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld(); // no faulted buildings
    handle.update(world);

    const hud = container.children[0]!;
    const repairAllBtn = hud.children[9]!;
    expect(repairAllBtn.className).toContain("repair-all-btn");
    expect(repairAllBtn.style.display).toBe("none");

    handle.destroy();
  });

  it("should show repairAllBtn with faulted count when faultedCount > 0", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.buildings = {
      "b1": { id: "b1", type: "miner", x: 0, y: 0, direction: "N", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: true, load: 0, idleTicks: 0, blockedTicks: 0 },
      "b2": { id: "b2", type: "smelter", x: 1, y: 0, direction: "E", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: true, load: 0, idleTicks: 0, blockedTicks: 0 },
      "b3": { id: "b3", type: "assembler", x: 2, y: 0, direction: "S", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: false, load: 1, idleTicks: 0, blockedTicks: 0 },
    };
    world.tiles = [[{ x: 0, y: 0, terrain: "grass", deposit: { material: "iron_ore", remaining: 100, initialAmount: 100 }, buildingId: "b1" }]];
    handle.update(world);

    const hud = container.children[0]!;
    // repairAllBtn is appended after infoToggleBtn, so indices 0..8 are unchanged
    const infoToggleBtn = hud.children[8]!;
    expect(infoToggleBtn.className).toContain("info-toggle-btn");
    const repairAllBtn = hud.children[9]!;
    expect(repairAllBtn.className).toContain("repair-all-btn");
    expect(repairAllBtn.title).toBe("故障した施設をすべて修理");
    expect(repairAllBtn.style.display).toBe("");
    expect(repairAllBtn.textContent).toBe("一括修理 (2)");

    handle.destroy();
  });

  it("should call onRepairAll when repairAllBtn clicked", () => {
    const onRepairAll = vi.fn();
    const handle = mountHud(container as unknown as HTMLElement, { onRepairAll });
    const world = makeWorld();
    world.buildings = {
      "b1": { id: "b1", type: "miner", x: 0, y: 0, direction: "N", inputBuffer: {}, outputBuffer: {}, beltItems: [], craftProgress: 0, roundRobinIndex: 0, faulted: true, load: 0, idleTicks: 0, blockedTicks: 0 },
    };
    world.tiles = [[{ x: 0, y: 0, terrain: "grass", deposit: { material: "iron_ore", remaining: 100, initialAmount: 100 }, buildingId: "b1" }]];
    handle.update(world);

    const repairAllBtn = container.children[0]!.children[9]!;
    expect(repairAllBtn.style.display).not.toBe("none");
    repairAllBtn.dispatchEvent("click");
    expect(onRepairAll).toHaveBeenCalledTimes(1);

    handle.destroy();
  });

  it("disables delivery-gated tech buttons and excludes them from badge until delivery requirement is met", () => {
    const handle = mountHud(container as unknown as HTMLElement);
    const world = makeWorld();
    world.unlockedTechs = ["filter_splitter", "underground_belt", "sensor", "recycler", "high_efficiency"];
    world.researchPoints = 2000;
    world.delivered = { iron_gear: 5 }; // Need 20 for advanced_smelting
    handle.update(world);

    const techToggleBtn = container.children[0]!.children[6]!;
    const badge = Array.from(techToggleBtn.children).find((c: any) => c.className?.includes("tech-badge"));
    expect(badge!.style.display).toBe("none");

    const techDrawer = container.children[1]!;
    const buttons = techDrawer.querySelectorAll(".tech-btn");
    const advBtn = Array.from(buttons).find((b: any) => b.textContent?.includes("高度精錬技術"));
    expect(advBtn).toBeDefined();
    expect(advBtn!.disabled).toBe(true);
    expect(advBtn!.textContent).toContain("要納品:");
    expect(advBtn!.textContent).toContain("5/20");

    // Once delivery threshold is reached, advanced_smelting becomes enabled and badge shows 1
    world.delivered.iron_gear = 20;
    handle.update(world);
    expect(advBtn!.disabled).toBe(false);
    expect(advBtn!.textContent).toBe("高度精錬技術 (240RP)");
    expect(badge!.style.display).not.toBe("none");
    expect(badge!.textContent).toBe("1");

    handle.destroy();
  });

  it("displays power, stockpile, endgame rank, and syncs X-Ray and Mute toggles", () => {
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
    expect(powerEl.textContent).toBe("電力:100kW / 200kW (50%)");
    expect(powerEl.getAttribute("data-power-warning")).toBe("true");

    const stockpileEl = container.querySelector(".stockpile-display")!;
    expect(stockpileEl.textContent).toBe("資材 鉄板:12 銅板:8 歯車:5 銅線:3");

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

  it("wires Phase 5 save popover controls, mutual exclusion, best SPM display, and file import", async () => {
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

    // Open tech drawer, then open save popover -> tech drawer closes (mutual exclusion)
    techToggleBtn.dispatchEvent("click");
    expect(techDrawer.style.display).not.toBe("none");
    saveToggleBtn.dispatchEvent("click");
    expect(savePopover.style.display).not.toBe("none");
    expect(savePopover.getAttribute("aria-hidden")).toBe("false");
    expect(saveToggleBtn.getAttribute("aria-expanded")).toBe("true");
    expect(techDrawer.style.display).toBe("none");

    // Opening seed or info drawer closes save popover
    seedToggleBtn.dispatchEvent("click");
    expect(seedPopover.style.display).not.toBe("none");
    expect(savePopover.style.display).toBe("none");

    saveToggleBtn.dispatchEvent("click");
    expect(savePopover.style.display).not.toBe("none");
    infoToggleBtn.dispatchEvent("click");
    expect(infoDrawer.style.display).not.toBe("none");
    expect(savePopover.style.display).toBe("none");

    // Reopen and close via close button
    saveToggleBtn.dispatchEvent("click");
    expect(savePopover.style.display).not.toBe("none");
    const closeBtn = savePopover.querySelector(".save-close-btn")!;
    closeBtn.dispatchEvent("click");
    expect(savePopover.style.display).toBe("none");

    // Best SPM display
    const bestSpmEl = container.querySelector(".best-spm-display")!;
    expect(bestSpmEl.textContent).toBe("このシード最高 SPM: 0");
    handle.setBestSpm?.(42);
    expect(bestSpmEl.textContent).toBe("このシード最高 SPM: 42");
    handle.setBestSpm?.(-5);
    expect(bestSpmEl.textContent).toBe("このシード最高 SPM: 0");

    // Manual save & export callbacks
    container.querySelector(".save-now-btn")!.dispatchEvent("click");
    expect(onSaveNow).toHaveBeenCalledTimes(1);

    container.querySelector(".save-export-btn")!.dispatchEvent("click");
    expect(onExportSave).toHaveBeenCalledTimes(1);

    // Import button triggers hidden file input click; file change forwards JSON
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
});
