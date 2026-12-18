// Unit tests for collapsible tutorial mission guide card
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountTutorialCard } from "../../src/ui/tutorialCard";
import {
  createMaterialIconCanvas,
  createBuildingIconCanvas,
  createSvgElement,
  createPauseSvg,
  createWrenchSvg,
  getBuildingDisplayName,
} from "../../src/ui/iconHelpers";
import { createWorld } from "../../src/sim/world";
import { QUEST_DURATION_TICKS } from "../../src/sim/quests";
import { TICKS_PER_MINUTE } from "../../src/sim/constants";

class MockElement {
  public children: MockElement[] = [];
  public textContent = "";
  public style: Record<string, string> = {};
  public attributes = new Map<string, string>();
  public parentNode: MockElement | null = null;
  public ownerDocument: MockDocument | null = null;
  public tagName: string;
  private classes = new Set<string>();
  private listeners = new Map<string, Array<(e: unknown) => void>>();

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get className(): string {
    return Array.from(this.classes).join(" ");
  }
  set className(val: string) {
    this.classes = new Set(val.trim() ? val.trim().split(/\s+/) : []);
  }

  classList = {
    add: (cls: string) => this.classes.add(cls),
    remove: (cls: string) => this.classes.delete(cls),
    contains: (cls: string) => this.classes.has(cls),
  };

  appendChild(child: MockElement): void {
    child.parentNode = this;
    this.children.push(child);
  }

  removeChild(child: MockElement): void {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
  }

  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }

  addEventListener(event: string, fn: (e: unknown) => void): void {
    const arr = this.listeners.get(event) ?? [];
    arr.push(fn);
    this.listeners.set(event, arr);
  }

  dispatchEvent(event: string, payload: unknown = {}): void {
    for (const fn of this.listeners.get(event) ?? []) {
      fn(payload);
    }
  }

  querySelector(sel: string): MockElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }

  querySelectorAll(sel: string): MockElement[] {
    const results: MockElement[] = [];
    const cls = sel.startsWith(".") ? sel.slice(1) : null;
    const visit = (el: MockElement) => {
      for (const child of el.children) {
        if ((cls && child.classes.has(cls)) || (!cls && child.tagName === sel.toUpperCase())) {
          results.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return results;
  }
}

class MockDocument {
  createElement(tag: string): MockElement {
    const el = new MockElement(tag);
    el.ownerDocument = this;
    return el;
  }
}

describe("mountTutorialCard", () => {
  let container: MockElement;

  beforeEach(() => {
    const doc = new MockDocument();
    container = doc.createElement("div");
  });

  it("renders phase 1 checklist with RP rewards, collapse/expand toggle, and dynamic updates through completion", () => {
    const onToggle = vi.fn();
    const handle = mountTutorialCard(container as unknown as HTMLElement, { onToggle });

    const card = container.querySelector(".tutorial-card")!;
    const phaseEl = card.querySelector(".tutorial-card-phase")!;
    const progressEl = card.querySelector(".tutorial-card-progress")!;
    const toggleBtn = card.querySelector(".tutorial-card-toggle")!;
    const bodyEl = card.querySelector(".tutorial-card-body")!;
    const completeEl = card.querySelector(".tutorial-card-complete")!;

    const world = createWorld(42);
    world.tutorialPhase = 1;
    world.completedTutorialSteps = ["p1_manual_mining"];
    handle.update(world);

    expect(card.getAttribute("data-phase")).toBe("1");
    expect(card.getAttribute("data-complete")).toBe("false");
    expect(phaseEl.textContent).toBe("Phase 1/4");
    expect(progressEl.textContent).toBe("1/4");

    const steps = card.querySelectorAll(".tutorial-card-step");
    expect(steps).toHaveLength(4);
    expect(steps[0]!.getAttribute("data-completed")).toBe("true");
    expect(steps[0]!.querySelector(".tutorial-step-check")!.textContent).toBe("✓");
    expect(steps[1]!.getAttribute("data-active")).toBe("true");
    expect(steps[1]!.querySelector(".tutorial-step-check")!.textContent).toBe("▶");
    expect(steps[0]!.querySelector(".tutorial-step-reward")!.textContent).toContain("RP");

    // Toggle collapse / expand
    expect(toggleBtn.textContent).toBe("折りたたみ");
    toggleBtn.dispatchEvent("click");
    expect(bodyEl.style.display).toBe("none");
    expect(toggleBtn.textContent).toBe("展開");
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
    expect(onToggle).toHaveBeenCalledWith(true);

    toggleBtn.dispatchEvent("click");
    expect(bodyEl.style.display).toBe("");
    expect(toggleBtn.textContent).toBe("折りたたみ");
    expect(onToggle).toHaveBeenCalledWith(false);

    // Advance to Phase 4 complete state
    world.tutorialPhase = 4;
    world.completedTutorialSteps = [
      "p4_advanced_technology",
      "p4_slag_handling",
      "p4_sensor_deploy",
      "p4_master_delivery",
    ];
    handle.update(world);
    expect(card.getAttribute("data-phase")).toBe("4");
    expect(card.getAttribute("data-complete")).toBe("true");
    expect(phaseEl.textContent).toBe("Phase 4/4 完了");
    expect(completeEl.style.display).toBe("");

    handle.destroy();
    expect(container.children).toHaveLength(0);
  });

  it("handles phase 0 unstarted state and setCollapsed helper", () => {
    const handle = mountTutorialCard(container as unknown as HTMLElement, { initialCollapsed: true });
    const card = container.querySelector(".tutorial-card")!;
    const bodyEl = card.querySelector(".tutorial-card-body")!;
    expect(bodyEl.style.display).toBe("none");

    const world = createWorld(42);
    world.tutorialPhase = 0;
    handle.update(world);
    expect(card.querySelector(".tutorial-card-phase")!.textContent).toBe("未開始");
    expect(card.querySelector(".tutorial-card-progress")!.textContent).toBe("0/0");

    handle.setCollapsed(false);
    expect(bodyEl.style.display).toBe("");
    handle.destroy();
  });

  it("renders integrated active delivery quests inside .tutorial-quests-section with 16x16 icon, progress bar, remaining minutes, and RP reward", () => {
    const handle = mountTutorialCard(container as unknown as HTMLElement);
    const card = container.querySelector(".tutorial-card")!;
    const questsSection = card.querySelector(".tutorial-quests-section")!;
    const emptyEl = card.querySelector(".tutorial-quests-empty")!;

    const world = createWorld(42);
    world.tutorialPhase = 1;
    world.tick = TICKS_PER_MINUTE * 2 + 10; // ~8 minutes remaining out of 10
    world.activeQuests = [
      {
        questId: "quest_0",
        stepIndex: 0,
        progress: { iron_plate: 5 },
        startedAtTick: 0,
        questCatalogId: "iron_plate",
        targets: { iron_plate: 20 },
        rewardPoints: 30,
      } as unknown as NonNullable<typeof world.activeQuests>[number],
    ];

    handle.update(world);

    expect(questsSection.getAttribute("data-has-quests")).toBe("true");
    expect(emptyEl.style.display).toBe("none");

    const rows = card.querySelectorAll(".quest-row");
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.getAttribute("data-quest-id")).toBe("quest_0");
    expect(row.getAttribute("data-material")).toBe("iron_plate");

    const icon = row.querySelector(".quest-icon") as unknown as { width: number; height: number; tagName: string };
    expect(icon).toBeTruthy();
    expect(icon.tagName).toBe("CANVAS");
    expect(icon.width).toBe(16);
    expect(icon.height).toBe(16);

    expect(row.querySelector(".quest-material-name")!.textContent).toBe("鉄板");
    expect(row.querySelector(".quest-count")!.textContent).toBe("5/20");

    const fill = row.querySelector(".quest-progress-fill")!;
    expect(fill.style.width).toBe("25%");

    const expectedMinutes = Math.ceil((QUEST_DURATION_TICKS - world.tick) / TICKS_PER_MINUTE);
    expect(row.querySelector(".quest-time")!.textContent).toBe(`残り${expectedMinutes}分`);
    expect(row.querySelector(".quest-reward")!.textContent).toBe("+30 RP");

    // Clearing active quests restores empty state
    world.activeQuests = [];
    handle.update(world);
    expect(questsSection.getAttribute("data-has-quests")).toBe("false");
    expect(emptyEl.style.display).toBe("");
    expect(card.querySelectorAll(".quest-row")).toHaveLength(0);

    handle.destroy();
  });

  it("displays manual-first Phase 2 batch wording when WebMCP is unavailable/unused", () => {
    const handle = mountTutorialCard(container as unknown as HTMLElement);
    const card = container.querySelector(".tutorial-card")!;
    const world = createWorld(42);
    world.tutorialPhase = 2;
    world.completedTutorialSteps = [];
    world.webmcpActionCount = 0;

    handle.update(world);
    const descEl = card.querySelector(".tutorial-card-description")!;
    const stepDescEl = card.querySelector(".tutorial-step-desc")!;
    expect(descEl.textContent).toBe("採掘ドリル 4・溶鉱炉 2・分配機 1 を設置しましょう");
    expect(stepDescEl.textContent).not.toContain("WebMCP");

    // When WebMCP is used, full wording with WebMCP hint is shown
    world.webmcpActionCount = 1;
    handle.update(world);
    expect(descEl.textContent).toContain("WebMCP");

    handle.destroy();
  });
});

describe("iconHelpers Node stub safety", () => {
  it("creates material & building canvases safely without getContext and resolves catalog display names", () => {
    const doc = new MockDocument() as unknown as Document;

    const matCanvas = createMaterialIconCanvas(doc, "iron_gear");
    expect((matCanvas as unknown as { width: number }).width).toBe(16);
    expect((matCanvas as unknown as { height: number }).height).toBe(16);

    const bldCanvas = createBuildingIconCanvas(doc, "hub", "E");
    expect((bldCanvas as unknown as { width: number }).width).toBe(32);
    expect((bldCanvas as unknown as { height: number }).height).toBe(32);

    expect(getBuildingDisplayName("filter_splitter")).toBe("フィルター分配機");
    expect(getBuildingDisplayName("hub")).toBe("中枢納品ハブ");
  });

  it("scales hub 0.25x and non-hub 0.5x cleanly when 2d context is available", () => {
    const scaleMock = vi.fn();
    const clearRectMock = vi.fn();
    const fillRectMock = vi.fn();
    const stubCtx = {
      canvas: { width: 32, height: 32 },
      save: vi.fn(),
      restore: vi.fn(),
      scale: scaleMock,
      clearRect: clearRectMock,
      fillRect: fillRectMock,
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
    };
    const stubDoc = {
      createElement: () => ({
        width: 0,
        height: 0,
        style: {},
        getContext: () => stubCtx,
      }),
    } as unknown as Document;

    createMaterialIconCanvas(stubDoc, "iron_plate", 16);
    expect(fillRectMock).toHaveBeenCalled();

    scaleMock.mockClear();
    createBuildingIconCanvas(stubDoc, "hub", "E", 32);
    expect(scaleMock).toHaveBeenCalledWith(0.25, 0.25);

    scaleMock.mockClear();
    createBuildingIconCanvas(stubDoc, "miner", "E", 32);
    expect(scaleMock).toHaveBeenCalledWith(0.5, 0.5);
  });

  it("creates inline SVG pause/wrench icons safely on MockDocument without createElementNS and passes willReadFrequently", () => {
    const mockDoc = new MockDocument() as unknown as Document;
    const pauseSvg = createPauseSvg(mockDoc);
    const wrenchSvg = createWrenchSvg(mockDoc);
    expect((pauseSvg as unknown as { tagName: string }).tagName).toBe("SVG");
    expect((wrenchSvg as unknown as { tagName: string }).tagName).toBe("SVG");

    const createElementNS = vi.fn((_ns: string, tag: string) => new MockElement(tag));
    const nsDoc = {
      createElementNS,
      createElement: (tag: string) => new MockElement(tag),
    } as unknown as Document;
    createSvgElement(nsDoc, "svg");
    expect(createElementNS).toHaveBeenCalledWith("http://www.w3.org/2000/svg", "svg");

    const getContextSpy = vi.fn(() => null);
    const canvasDoc = {
      createElement: () => ({ width: 0, height: 0, style: {}, getContext: getContextSpy }),
    } as unknown as Document;
    createMaterialIconCanvas(canvasDoc, "iron_plate", 16);
    expect(getContextSpy).toHaveBeenCalledWith("2d", { willReadFrequently: true });
  });
});
