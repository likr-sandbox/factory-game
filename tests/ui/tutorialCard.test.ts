// Unit tests for collapsible tutorial mission guide card
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mountTutorialCard } from "../../src/ui/tutorialCard";
import { createWorld } from "../../src/sim/world";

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
});
