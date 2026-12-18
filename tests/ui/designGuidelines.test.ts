// UI Design Guidelines compliance & anti-leakage regression tests
// Authoritative spec: docs/ui-design-guidelines.md
import { describe, it, expect, vi } from "vitest";
import { TECH_CATALOG, RECIPE_CATALOG, QUEST_CATALOG, formatRecipeSpec } from "../../src/sim/catalog";
import { VARIANT_CATALOG } from "../../src/sim/variants";
import { TOOL_NODE_CATALOG } from "../../src/sim/agentPolicy";
import { getTutorialStepsForPhase, type TutorialPhase } from "../../src/sim/progression";
import { createWorld } from "../../src/sim/world";
import { createInputState } from "../../src/game/input";
import { formatRecipeSummaryForUi } from "../../src/ui/iconHelpers";
import { mountHud } from "../../src/ui/hud";
import { createInspector } from "../../src/ui/inspector";
import { mountPaletteBar } from "../../src/ui/paletteBar";
import { formatWebMcpLogSummary, mountWebMcpPanel } from "../../src/ui/webmcpPanel";
import { registerFactoryWebMcpTools } from "../../src/webmcp/bridge";
import {
  appendUtilizationSample,
  ensureBuildingUtilizationHistory,
  UTILIZATION_STATE_ACTIVE,
  UTILIZATION_STATE_STARVED,
} from "../../src/sim/utilization";
import type { BuildingState, WorldState } from "../../src/sim/types";

vi.mock("phaser", () => ({
  AUTO: "auto",
  Game: vi.fn(),
  Scene: class Scene {},
  GameObjects: { Sprite: class {}, Image: class {}, Graphics: class {} },
  Types: { Core: {} },
}));
vi.mock("../../src/style.css", () => ({}));

import { formatActionErrorJa } from "../../src/main";

async function readRepoFile(relativeFromTest: string): Promise<string> {
  const fsSpec = ["node", "fs"].join(":");
  const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
    readFileSync: (path: URL, encoding: string) => string;
  };
  return fsMod.readFileSync(new URL(relativeFromTest, import.meta.url), "utf8");
}

class StubElement {
  public tagName: string;
  public id = "";
  public className = "";
  public textContent = "";
  public value = "";
  public title = "";
  public type = "";
  public accept = "";
  public disabled = false;
  public width = 0;
  public height = 0;
  public style: Record<string, string> = {};
  public children: StubElement[] = [];
  public parentNode: StubElement | null = null;
  public ownerDocument: StubDocument;
  public attributes = new Map<string, string>();
  public focused = false;
  private listeners: Record<string, Array<(e: unknown) => void>> = {};

  constructor(tag: string, doc: StubDocument) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
  }

  get innerHTML(): string {
    return "";
  }
  set innerHTML(_v: string) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
  }

  focus(): void {
    this.focused = true;
    this.ownerDocument.activeElement = this;
  }

  appendChild(child: StubElement): StubElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child: StubElement): StubElement {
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

  contains(node: unknown): boolean {
    return node instanceof StubElement && (node === this || this.children.some((c) => c.contains(node)));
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

  addEventListener(ev: string, fn: (e: unknown) => void): void {
    (this.listeners[ev] ??= []).push(fn);
  }

  removeEventListener(ev: string, fn: (e: unknown) => void): void {
    const arr = this.listeners[ev];
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i !== -1) arr.splice(i, 1);
  }

  dispatchEvent(ev: string, payload: unknown = { target: this }): void {
    for (const fn of this.listeners[ev] ?? []) {
      fn(payload);
    }
  }

  querySelectorAll(sel: string): StubElement[] {
    const parts = sel.split(",").map((s) => s.trim()).filter(Boolean);
    const matchesPart = (c: StubElement, part: string): boolean => {
      if (part.includes(":not([disabled])") && c.disabled) return false;
      if (part.includes(':not([tabindex="-1"])') && c.getAttribute("tabindex") === "-1") return false;
      const clean = part.replace(/:not\([^)]*\)/g, "").trim();
      const attrExact = clean.match(/^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/);
      if (attrExact) return c.getAttribute(attrExact[1]!) === attrExact[2];
      const attrPresence = clean.match(/^\[([a-zA-Z0-9_-]+)\]$/);
      if (attrPresence) return c.getAttribute(attrPresence[1]!) !== null;
      if (clean.startsWith(".")) return c.classList.contains(clean.slice(1));
      return c.tagName === clean.toUpperCase();
    };
    const out: StubElement[] = [];
    const walk = (n: StubElement) => {
      for (const c of n.children) {
        if (parts.some((p) => matchesPart(c, p))) {
          out.push(c);
        }
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(sel: string): StubElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }

  getAllText(): string {
    const own = this.textContent;
    const childText = this.children.map((c) => c.getAllText()).join(" ");
    return [own, childText].filter(Boolean).join(" ");
  }
}

class StubDocument {
  public activeElement: StubElement | null = null;
  private listeners: Record<string, Array<(e: unknown) => void>> = {};

  createElement(tag: string): StubElement {
    return new StubElement(tag, this);
  }

  addEventListener(ev: string, fn: (e: unknown) => void): void {
    (this.listeners[ev] ??= []).push(fn);
  }

  removeEventListener(ev: string, fn: (e: unknown) => void): void {
    const arr = this.listeners[ev];
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i !== -1) arr.splice(i, 1);
  }

  dispatchEvent(ev: string, payload: unknown): void {
    for (const fn of this.listeners[ev] ?? []) {
      fn(payload);
    }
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

const FORBIDDEN_PLAYER_TEXT_PATTERNS: ReadonlyArray<{ name: string; re: RegExp }> = [
  { name: "internal WebMCP tool identifier", re: /\b(?:find_resources|inspect_region|get_metrics|place_building|place_belt_line|remove_area|set_recipe|rotate_building|repair_all|batch_actions|unlock_tech|wide_telemetry)\b/ },
  { name: "internal field name", re: /\b(?:filterMaterial|undergroundMode|outputSplit|variantId|replace:\s*true|repair:\s*true)\b/ },
  { name: "implementation/math jargon", re: /クランプ|非atomic|atomic|k×90|シナジー|バッチ|ノード|バリアント|メトリクス/i },
  { name: "deprecated terminology", re: /アンロック|鉱床|鉱滓|X-Ray/ },
  { name: "internal tick notation", re: /\b\d+\s*t\b|毎tick|0-AP|600t/i },
  { name: "ASCII arrow", re: /->/ },
  { name: "per-second rate mix", re: /\d+(?:\.\d+)?\/s\b|\d+(?:\.\d+)?\/秒/ },
];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const linear = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexToRgb(hexA));
  const lb = relativeLuminance(hexToRgb(hexB));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe("UI Design Guidelines: Zero Implementation Leakage", () => {
  it("keeps all catalog UI texts (tech, variant, AI tool, quest, tutorial) free of forbidden internal terms", () => {
    const texts: Array<{ source: string; text: string }> = [];

    for (const tech of Object.values(TECH_CATALOG)) {
      texts.push({ source: `TECH:${tech.id}:nameJa`, text: tech.nameJa });
      texts.push({ source: `TECH:${tech.id}:description`, text: tech.description });
    }
    for (const [bType, variants] of Object.entries(VARIANT_CATALOG)) {
      for (const v of Object.values(variants)) {
        texts.push({ source: `VARIANT:${bType}:${v.id}:nameJa`, text: v.nameJa });
        texts.push({ source: `VARIANT:${bType}:${v.id}:descriptionJa`, text: v.descriptionJa });
      }
    }
    for (const node of Object.values(TOOL_NODE_CATALOG)) {
      texts.push({ source: `TOOL_NODE:${node.id}:nameJa`, text: node.nameJa });
      texts.push({ source: `TOOL_NODE:${node.id}:descriptionJa`, text: node.descriptionJa });
    }
    for (const quest of Object.values(QUEST_CATALOG)) {
      texts.push({ source: `QUEST:${quest.id}:nameJa`, text: quest.nameJa });
      texts.push({ source: `QUEST:${quest.id}:description`, text: quest.description });
    }
    for (const phase of [1, 2, 3, 4] as TutorialPhase[]) {
      for (const step of getTutorialStepsForPhase(phase)) {
        texts.push({ source: `TUTORIAL:${step.id}:titleJa`, text: step.titleJa });
        texts.push({ source: `TUTORIAL:${step.id}:descriptionJa`, text: step.descriptionJa });
      }
    }

    for (const { source, text } of texts) {
      for (const { name, re } of FORBIDDEN_PLAYER_TEXT_PATTERNS) {
        expect(text, `${source} leaked ${name}: "${text}"`).not.toMatch(re);
      }
    }
  });

  it("formats every recipe summary for UI with typographic arrows and unified スラグ terminology", () => {
    for (const recipe of Object.values(RECIPE_CATALOG)) {
      const uiSummary = formatRecipeSummaryForUi(formatRecipeSpec(recipe).summaryText);
      expect(uiSummary).toContain(" → ");
      expect(uiSummary).not.toContain("->");
      expect(uiSummary).not.toContain("鉱滓");
      if (recipe.slagChance && recipe.slagChance > 0) {
        expect(uiSummary).toContain("スラグ");
      }
    }
  });

  it("returns clean unified Japanese messages from formatActionErrorJa with zero implementation jargon", () => {
    const codes = [
      "NO_DEPOSIT",
      "TECH_LOCKED",
      "HUB_PROTECTED",
      "OCCUPIED",
      "INVALID_TERRAIN",
      "OUT_OF_BOUNDS",
      "PREREQUISITE_NOT_MET",
      "INSUFFICIENT_POINTS",
      "INSUFFICIENT_RESOURCES",
      "DELIVERY_GATE_NOT_MET",
      "INVALID_STATE",
      "INVALID_INPUT",
      "MISSING_RECIPE",
      "INVALID_RECIPE",
      "INCOMPATIBLE_BUILDING",
      "NO_BUILDING",
      "BUILDING_NOT_FOUND",
      "COLLISION",
      "INVALID_TECH",
      "ROTATE_FAILED",
      "ALREADY_UNLOCKED",
      "TOOL_LOCKED",
      "VARIANT_LOCKED",
      "INSUFFICIENT_AP",
      "INVALID_SAVE",
      "UNKNOWN_CODE",
      undefined,
    ];
    for (const code of codes) {
      const msg = formatActionErrorJa(code);
      expect(msg.length).toBeGreaterThan(0);
      expect(msg).not.toMatch(/建物|設備|ノード|バリアント|アンロック|鉱床|鉱滓/);
    }
  });

  it("sanitizes all WebMCP log summaries so raw JSON and English errors never leak into the UI", () => {
    const base = { id: 1, timestamp: "2026-12-18T00:00:00.000Z", durationMs: 4 };

    expect(
      formatWebMcpLogSummary({
        ...base,
        toolName: "place_building",
        input: { x: 10, y: 10 },
        success: true,
        resultSummary: JSON.stringify({ success: true, worldTick: 42, changes: { buildingId: "b_1" } }),
      })
    ).toBe("施設を配置");

    expect(
      formatWebMcpLogSummary({
        ...base,
        toolName: "place_belt_line",
        input: { startX: 1, startY: 1, endX: 4, endY: 1 },
        success: true,
        resultSummary: JSON.stringify({ success: true, changes: { placedCount: 4 } }),
      })
    ).toBe("ベルト 4マス敷設");

    // Truncated JSON slice must fall back cleanly instead of showing raw JSON
    const truncated = formatWebMcpLogSummary({
      ...base,
      toolName: "get_metrics",
      input: {},
      success: true,
      resultSummary: '{"tick":100,"power":{"supplyKw":100,"demandKw":50',
    });
    expect(truncated).toBe("稼働計測データを取得");
    expect(truncated).not.toContain("{");

    // Failure error codes and raw English validation messages never leak raw JSON or English
    const failedCases = [
      { raw: '{"success":false,"error":{"code":"TECH_LOCKED"}}', expected: "未解放の技術が必要" },
      { raw: '{"success":false,"error":{"code":"PREREQUISITE_NOT_MET"}}', expected: "前提技術が未解放" },
      { raw: '{"success":false,"error":{"code":"DELIVERY_GATE_NOT_MET"}}', expected: "納品条件が未達成" },
      { raw: '{"success":false,"error":{"code":"INVALID_TERRAIN"}}', expected: "配置できない地形" },
      { raw: 'Invalid input: atomic must be a boolean', expected: "操作に失敗しました" },
      { raw: 'place_building: x must be an integer', expected: "操作に失敗しました" },
    ];
    for (const c of failedCases) {
      const out = formatWebMcpLogSummary({
        ...base,
        toolName: "batch_actions",
        input: {},
        success: false,
        resultSummary: c.raw,
      });
      expect(out).toBe(c.expected);
      expect(out).not.toContain("{");
      expect(out).not.toMatch(/\b(?:atomic|integer|boolean)\b/i);
    }
  });

  it("propagates errorCode through registerFactoryWebMcpTools so real live WebMCP failures never leak English prose, hub IDs, or ticks", async () => {
    const world = createWorld(42);
    world.agentPolicy = {
      unlockedToolNodes: [],
      ap: 0,
      maxAp: 12,
      apRegenPerMinute: 20,
      lastApTick: world.tick,
    };
    const mcp = registerFactoryWebMcpTools({ getWorld: () => world });
    const doc = new StubDocument();
    const container = doc.createElement("div");
    const unmount = mountWebMcpPanel(container as unknown as HTMLElement, mcp);

    // Exhausted AP -> must not leak "Insufficient AP" or "ticks"
    await mcp.invokeTool("place_building", { x: 10, y: 10, type: "belt", direction: "E" });

    // Restore AP and trigger real sim/bridge failures with English prose + commas
    world.agentPolicy.ap = 12;
    await mcp.invokeTool("place_building", { x: 31, y: 31, type: "miner", direction: "E" });
    await mcp.invokeTool("place_building", { x: -5, y: 999, type: "belt", direction: "E" });
    await mcp.invokeTool("place_building", { x: 10, y: 10, type: "miner", direction: "E" });
    await mcp.invokeTool("place_building", { x: "bad", y: 10, type: "belt", direction: "E" });

    const logs = mcp.getLogs();
    expect(logs).toHaveLength(5);
    expect(logs[0]!.errorCode).toBe("INSUFFICIENT_AP");
    expect(logs[2]!.errorCode).toBe("OUT_OF_BOUNDS");
    expect(logs[4]!.errorCode).toBe("INVALID_INPUT");

    const summaries = container.querySelectorAll(".webmcp-log-summary").map((el) => el.textContent);
    expect(summaries[0]).toBe("AI 行動ポイント(AP)不足");
    expect(summaries[1]).toMatch(/配置先に既存施設あり|中枢納品ハブは保護対象/);
    expect(summaries[2]).toBe("マップ範囲外");
    expect(summaries[3]).toBe("対象タイルに鉱脈なし");
    expect(summaries[4]).toBe("入力パラメータが不正");

    for (const text of summaries) {
      expect(text).not.toMatch(/Tile|Position|Insufficient|bounds|ticks?|already has|building\s+hub/i);
      expect(text).not.toContain("{");
    }

    unmount();
  });
});

describe("UI Design Guidelines: Unified Panel Anatomy, Terminology & Accessibility", () => {
  it("enforces unified popover chrome, consistent terminology, keyboard tablist navigation, and focus restoration in HUD", () => {
    const doc = new StubDocument();
    const container = doc.createElement("div");
    const handle = mountHud(container as unknown as HTMLElement);
    const world = createWorld(42);
    world.agentPolicy = {
      unlockedToolNodes: ["tool_auto_repair"],
      ap: 8.5,
      maxAp: 12,
      apRegenPerMinute: 20,
      lastApTick: world.tick,
    };
    handle.update(world);

    // Unified X-Ray label ("透過", never "X-Ray")
    expect(container.querySelector(".xray-btn")!.textContent).toBe("透過");
    expect(container.querySelector(".info-xray-btn")!.textContent).toBe("透過");
    // Unified delivery request label in mobile info drawer ("納品リクエスト：", never "クエスト：")
    const questsText = container.querySelector(".info-content-quests")!.textContent;
    expect(questsText).toMatch(/^納品リクエスト：/);
    expect(questsText).not.toMatch(/^クエスト：/);

    // All 4 HUD popovers have role="dialog", .popover-header, .popover-close-btn, and .popover-body
    for (const sel of [".tech-drawer", ".seed-popover", ".info-drawer", ".save-popover"]) {
      const pop = container.querySelector(sel)!;
      expect(pop.getAttribute("role")).toBe("dialog");
      expect(pop.querySelector(".popover-header")).toBeTruthy();
      expect(pop.querySelector(".popover-close-btn")).toBeTruthy();
      expect(pop.querySelector(".popover-body")).toBeTruthy();
    }

    // AI AP bar shows seconds & clean free-op label (zero raw ticks or 0-AP jargon)
    const aiApText = container.querySelector(".ai-ap-text")!.textContent;
    expect(aiApText).toContain("秒");
    expect(aiApText).toContain("軽量操作無料枠あり");
    expect(aiApText).not.toMatch(/\b\d+t\b|0-AP/);

    // Every locked & unlocked card in both tabs renders non-empty description
    for (const desc of container.querySelectorAll(".tech-card-desc")) {
      expect(desc.textContent.trim().length).toBeGreaterThan(0);
    }
    for (const desc of container.querySelectorAll(".ai-tool-card-desc")) {
      expect(desc.textContent.trim().length).toBeGreaterThan(0);
    }

    // WAI-ARIA tablist keyboard navigation (ArrowRight / ArrowLeft / Home / End)
    const factoryTab = container.querySelector('[data-tab="factory"]')!;
    const aiTab = container.querySelector('[data-tab="ai-tools"]')!;
    expect(factoryTab.getAttribute("aria-controls")).toBe("tech-panel-factory");
    expect(aiTab.getAttribute("aria-controls")).toBe("tech-panel-ai-tools");
    expect(factoryTab.getAttribute("tabindex")).toBe("0");
    expect(aiTab.getAttribute("tabindex")).toBe("-1");

    factoryTab.dispatchEvent("keydown", { key: "ArrowRight", preventDefault: vi.fn() });
    expect(aiTab.getAttribute("aria-selected")).toBe("true");
    expect(aiTab.getAttribute("tabindex")).toBe("0");
    expect(doc.activeElement).toBe(aiTab);

    aiTab.dispatchEvent("keydown", { key: "Home", preventDefault: vi.fn() });
    expect(factoryTab.getAttribute("aria-selected")).toBe("true");
    expect(doc.activeElement).toBe(factoryTab);

    // Escape closes open popover and restores focus to its trigger button
    const techToggle = container.querySelector(".tech-toggle-btn")!;
    techToggle.dispatchEvent("click");
    expect(container.querySelector(".tech-drawer")!.style.display).not.toBe("none");
    // Opening Tech drawer moves initial focus inside the dialog to the active tab
    expect(doc.activeElement).toBe(factoryTab);

    // Tab wraps focus inside the open dialog instead of escaping onto the background HUD
    const techClose = container.querySelector(".tech-close-btn")!;
    techClose.focus();
    const tabPrevent = vi.fn();
    doc.dispatchEvent("keydown", { key: "Tab", shiftKey: false, preventDefault: tabPrevent });
    expect(tabPrevent).toHaveBeenCalled();
    expect(container.querySelector(".tech-drawer")!.contains(doc.activeElement)).toBe(true);

    doc.dispatchEvent("keydown", { key: "Escape" });
    expect(container.querySelector(".tech-drawer")!.style.display).toBe("none");
    expect(doc.activeElement).toBe(techToggle);

    // Seed popover initial focus, safe-cancel confirmation with aria-describedby, and Escape restore
    const seedToggle = container.querySelector(".seed-toggle-btn")!;
    const seedInput = container.querySelector(".seed-input")!;
    const randomBtn = container.querySelector(".random-btn")!;
    const seedCancelBtn = container.querySelector(".seed-cancel-btn")!;
    seedToggle.dispatchEvent("click");
    expect(doc.activeElement).toBe(seedInput);
    randomBtn.dispatchEvent("click", { stopPropagation: vi.fn() });
    expect(doc.activeElement).toBe(seedCancelBtn);
    expect(seedCancelBtn.getAttribute("aria-describedby")).toBe("seed-confirm-message");
    seedCancelBtn.dispatchEvent("click", { stopPropagation: vi.fn() });
    expect(doc.activeElement).toBe(seedInput);
    doc.dispatchEvent("keydown", { key: "Escape" });
    expect(doc.activeElement).toBe(seedToggle);

    // Mobile Info Drawer -> Seed/Save -> Escape restores focus to visible info-toggle-btn (not hidden desktop triggers)
    const infoToggle = container.querySelector(".info-toggle-btn")!;
    const infoClose = container.querySelector(".info-close-btn")!;
    const infoSeed = container.querySelector(".info-seed-btn")!;
    const infoSave = container.querySelector(".info-save-btn")!;
    seedToggle.style.display = "none";
    container.querySelector(".save-toggle-btn")!.style.display = "none";
    infoToggle.dispatchEvent("click");
    expect(doc.activeElement).toBe(infoClose);
    infoSeed.dispatchEvent("click", { stopPropagation: vi.fn() });
    expect(doc.activeElement).toBe(seedInput);
    doc.dispatchEvent("keydown", { key: "Escape" });
    expect(doc.activeElement).toBe(infoToggle);

    infoToggle.dispatchEvent("click");
    infoSave.dispatchEvent("click", { stopPropagation: vi.fn() });
    expect(doc.activeElement).toBe(container.querySelector(".save-now-btn")!);
    doc.dispatchEvent("keydown", { key: "Escape" });
    expect(doc.activeElement).toBe(infoToggle);

    // setBestSpm retains rank label context in rank-display title
    handle.setBestSpm?.(32);
    expect(container.querySelector(".rank-display")!.title).toContain("工場評価ランク");
    expect(container.querySelector(".rank-display")!.title).toContain("32");

    handle.destroy();
  });

  it("enforces non-truncating inspector anatomy, semantic utilization state, variant sensor alerts, and zero tick leakage", () => {
    const doc = new StubDocument();
    const container = doc.createElement("div");
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe: vi.fn(),
    });
    const world = createWorld(42);
    const panel = container.children[0]!;

    expect(panel.getAttribute("role")).toBe("region");
    expect(panel.querySelector(".inspector-title-stack")).toBeTruthy();
    expect(panel.querySelector(".inspector-meta-row")).toBeTruthy();
    expect(panel.querySelector(".inspector-body")).toBeTruthy();
    expect(panel.querySelector(".inspector-footer")).toBeTruthy();
    expect(panel.querySelector(".popover-close-btn")).toBeTruthy();

    // Starved smelter -> data-util-state="warn" (never "ok") and zero tick leakage
    const smelter = addBuilding(world, 10, 10, "smelter", {
      variantId: "arc_smelter",
      recipeId: "steel_plate",
      craftProgress: 60,
      load: 3960,
    });
    const hist = ensureBuildingUtilizationHistory(smelter);
    for (let i = 0; i < 10; i++) appendUtilizationSample(hist, UTILIZATION_STATE_STARVED);
    addBuilding(world, 11, 10, "sensor", { variantId: "standard" });

    handle.update(world, { x: 10, y: 10 });
    expect(panel.querySelector('[data-testid="inspector-utilization"]')!.getAttribute("data-util-state")).toBe("warn");
    const allSmelterText = panel.getAllText();
    expect(allSmelterText).not.toMatch(/3960|7200|鉱滓|->|\b\d+t\b/);

    // Healthy utilization -> data-util-state="ok"
    for (let i = 0; i < 600; i++) appendUtilizationSample(hist, UTILIZATION_STATE_ACTIVE);
    handle.update(world, { x: 10, y: 10 });
    expect(panel.querySelector('[data-testid="inspector-utilization"]')!.getAttribute("data-util-state")).toBe("ok");

    // Sensor alert uses variant display name ("アーク電気炉"), origin coordinate, and semantic data-alert-state
    smelter.load = 5500;
    handle.update(world, { x: 11, y: 10 });
    const alertEl = panel.querySelector('[data-testid="inspector-sensor-alert"]')!;
    expect(alertEl.textContent).toContain("アーク電気炉(10,10)");
    expect(alertEl.getAttribute("data-alert-state")).toBe("warn");

    // Normal sensor (no nearby faults/alerts) sets data-alert-state="ok"
    smelter.load = 0;
    handle.update(world, { x: 11, y: 10 });
    expect(alertEl.textContent).toBe("異常なし");
    expect(alertEl.getAttribute("data-alert-state")).toBe("ok");

    // Faulted sensor sets data-alert-state="fault"
    const sensorBuilding = world.buildings[world.tiles[10]![11]!.buildingId!]!;
    sensorBuilding.faulted = true;
    handle.update(world, { x: 11, y: 10 });
    expect(alertEl.textContent).toBe("センサー故障中");
    expect(alertEl.getAttribute("data-alert-state")).toBe("fault");

    // Hub disables rotate/eyedrop/demolish buttons cleanly
    handle.update(world, { x: world.hubOrigin.x, y: world.hubOrigin.y });
    expect(panel.querySelector('[data-testid="inspector-rotate-btn"]')!.disabled).toBe(true);
    expect(panel.querySelector('[data-testid="inspector-eyedrop-btn"]')!.disabled).toBe(true);
    expect(panel.querySelector('[data-testid="inspector-demolish-btn"]')!.disabled).toBe(true);

    handle.destroy();
  });

  it("enforces paletteBar preselect headers, Japanese underground labels, keyboard-accessible WebMCP jump button, and live toast region", async () => {
    const doc = new StubDocument();
    const paletteContainer = doc.createElement("div");
    const handle = mountPaletteBar(paletteContainer as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
    });

    const world = createWorld(42);
    world.unlockedTechs.push("underground_belt", "heavy_industry");
    const state = createInputState();
    state.mode = "place";
    state.selectedBuilding = "underground_belt";
    handle.sync(world, state);

    expect(paletteContainer.querySelector(".palette-building-group")!.getAttribute("aria-label")).toBe("施設パレット");
    const feedback = paletteContainer.querySelector(".palette-feedback")!;
    expect(feedback.getAttribute("role")).toBe("status");
    expect(feedback.getAttribute("aria-live")).toBe("polite");

    // Underground chips use clean Japanese labels (no raw "in"/"out")
    const ugChips = paletteContainer.querySelectorAll(".palette-underground-chip");
    expect(ugChips.map((c) => c.textContent)).toEqual(["自動", "入口", "出口"]);

    // Action button hotkeys are wrapped in .palette-action-key
    expect(paletteContainer.querySelectorAll(".palette-action-key").length).toBeGreaterThanOrEqual(6);

    // Advanced variant preselect chips (e.g. wide_radar) use compact material abbreviations
    world.unlockedTechs.push("sensor", "wide_telemetry");
    state.selectedBuilding = "sensor";
    handle.sync(world, state);
    const sensorVariantSpecs = paletteContainer
      .querySelector(".palette-variant-chips")!
      .querySelectorAll(".preselect-chip-spec")
      .map((el) => el.textContent);
    expect(sensorVariantSpecs.length).toBeGreaterThanOrEqual(2);
    expect(sensorVariantSpecs.some((s) => s.includes("鋼") && s.includes("ウェハ"))).toBe(true);
    expect(sensorVariantSpecs.every((s) => !s.includes("シリコンウェハ") && !s.includes("鋼板"))).toBe(true);

    // WebMCP panel uses keyboard-accessible <button> for coordinate jump and formatted Japanese summary
    const webmcpContainer = doc.createElement("div");
    const onJumpToCoord = vi.fn();
    const mcp = registerFactoryWebMcpTools({ getWorld: () => createWorld(42) });
    const unmount = mountWebMcpPanel(webmcpContainer as unknown as HTMLElement, mcp, { onJumpToCoord });
    await mcp.invokeTool("place_building", { x: 12, y: 15, type: "belt", direction: "E" });

    const coordBtn = webmcpContainer.querySelector(".webmcp-log-coord")!;
    expect(coordBtn.tagName).toBe("BUTTON");
    expect(coordBtn.getAttribute("type")).toBe("button");
    coordBtn.dispatchEvent("click", { stopPropagation: vi.fn() });
    expect(onJumpToCoord).toHaveBeenCalledWith(12, 15);

    const summaryEl = webmcpContainer.querySelector(".webmcp-log-summary")!;
    expect(summaryEl.textContent).not.toContain("{");
    expect(summaryEl.textContent).toBe("施設を配置");

    unmount();
    handle.destroy();
  });
});

describe("UI Design Guidelines: CSS Token System, Contrast & Responsive Contracts", () => {
  it("declares cascade layers, bans raw hex/rgba outside @layer tokens, and bans sub-11px font sizes", async () => {
    const css = await readRepoFile("../../src/style.css");

    expect(css).toMatch(/@layer\s+reset,\s*tokens,\s*base,\s*layout,\s*components,\s*overlays,\s*responsive\s*;/);

    // Strip @layer tokens { ... } block and verify zero raw hex or rgba() literals remain
    const tokensStart = css.indexOf("@layer tokens {");
    const resetStart = css.indexOf("@layer reset {");
    expect(tokensStart).toBeGreaterThan(-1);
    expect(resetStart).toBeGreaterThan(tokensStart);
    const nonTokenCss = css.slice(0, tokensStart) + css.slice(resetStart);

    // Ignore CSS comments before scanning
    const strippedNonToken = nonTokenCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(strippedNonToken).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(strippedNonToken).not.toMatch(/rgba?\s*\(/i);

    // No font-size below 0.6875rem (11px)
    const fontSizes = [...strippedNonToken.matchAll(/font-size\s*:\s*([^;]+);/g)].map((m) => m[1]!.trim());
    for (const val of fontSizes) {
      const remMatch = val.match(/^([\d.]+)rem$/);
      if (remMatch) {
        expect(Number(remMatch[1]), `font-size ${val} is below 0.6875rem (11px)`).toBeGreaterThanOrEqual(0.6875);
      }
      const pxMatch = val.match(/^([\d.]+)px$/);
      if (pxMatch) {
        expect(Number(pxMatch[1]), `font-size ${val} is below 11px`).toBeGreaterThanOrEqual(11);
      }
    }
  });

  it("satisfies WCAG AA (>= 4.5:1) text contrast and WCAG 1.4.11 (>= 3.0:1) scrollbar thumb contrast", async () => {
    const css = await readRepoFile("../../src/style.css");
    const tokenMap = new Map<string, string>();
    for (const m of css.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
      tokenMap.set(m[1]!, m[2]!);
    }

    const getHex = (name: string): string => {
      const val = tokenMap.get(name);
      expect(val, `Missing hex token ${name}`).toBeTruthy();
      return val!;
    };

    const textPairs: Array<[string, string, number]> = [
      ["--text-primary", "--surface-panel", 4.5],
      ["--text-secondary", "--surface-panel", 4.5],
      ["--text-secondary", "--surface-raised", 4.5],
      ["--text-muted", "--surface-disabled", 4.5],
      ["--text-muted", "--surface-recessed", 4.5],
      ["--text-muted", "--surface-panel", 4.5],
      ["--text-on-accent", "--accent-amber", 4.5],
      ["--text-on-accent", "--accent-ai", 4.5],
      ["--status-ok", "--surface-recessed", 4.5],
      ["--accent-ai", "--surface-raised", 4.5],
      ["--accent-amber", "--surface-raised", 4.5],
      ["--text-primary", "--status-danger", 4.5],
      ["--text-primary", "--status-danger-hover", 4.5],
      ["--status-danger-text", "--surface-recessed", 4.5],
      ["--status-danger-text", "--surface-panel", 4.5],
      ["--text-primary", "--toast-info-bg", 4.5],
      ["--text-primary", "--toast-success-bg", 4.5],
      ["--scrollbar-thumb", "--scrollbar-track", 3.0],
      ["--scrollbar-thumb", "--surface-panel", 3.0],
      ["--scrollbar-thumb", "--surface-plate", 3.0],
    ];

    for (const [fg, bg, minRatio] of textPairs) {
      const ratio = contrastRatio(getHex(fg), getHex(bg));
      expect(ratio, `${fg} (${getHex(fg)}) on ${bg} (${getHex(bg)}) = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(minRatio);
    }
  });

  it("includes standards-first scrollbar fallback, motion/forced-colors accessibility, and short-landscape containment", async () => {
    const css = await readRepoFile("../../src/style.css");
    expect(css).toMatch(/scrollbar-color\s*:\s*var\(--scrollbar-thumb\)\s+var\(--scrollbar-track\)/);
    expect(css).toMatch(/@supports\s+not\s*\(\s*scrollbar-color\s*:\s*auto\s*\)[\s\S]*scrollbar-width\s*:\s*auto/);
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
    expect(css).toMatch(/@media\s*\(forced-colors:\s*active\)/);
    expect(css).toMatch(/@media\s*\(max-height:\s*540px\)[\s\S]*\.palette-preselect-bar\s*\{[^}]*position:\s*fixed/);
    expect(css).toMatch(/@media\s*\(max-height:\s*540px\)[\s\S]*\.palette-preselect-bar\s*\{[^}]*overflow-y:\s*auto/);
    expect(css).toMatch(/@media\s*\(max-height:\s*540px\)[\s\S]*\.palette-recipe-chips\s*\{[^}]*display:\s*grid/);
    expect(css).toMatch(/@media\s*\(max-height:\s*540px\)[\s\S]*\.minimap-container\s*\{[^}]*display:\s*none\s*!important/);

    // Regression checks: in-flow .tech-badge, non-overridden .filter-chip-grid, conditional variant divider, >=24px coord btn, uniform coarse HUD targets
    const techBadgeBlock = css.match(/\.tech-badge\s*\{([^}]*)\}/)?.[1] ?? "";
    expect(techBadgeBlock).not.toMatch(/position\s*:\s*absolute/);
    expect(css).toMatch(/\.inspector-chip-group:not\(\.filter-chip-grid\)/);
    expect(css).toMatch(/\.inspector-panel\s+\.filter-chip-grid\s*\{[^}]*display:\s*grid/);
    expect(css).toMatch(/\.palette-variant-chips:has\(~\s*:not\(\[style\*="display:\s*none"\]\)\)/);
    expect(css).toMatch(/\.palette-preselect-bar\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/);
    expect(css).toMatch(/\.webmcp-log-coord\s*\{[^}]*min-block-size:\s*(?:2[4-9]|[3-9]\d)px/);
    expect(css).toMatch(/@media\s*\(pointer:\s*coarse\)[\s\S]*\.tech-toggle-btn[\s\S]*min-height:\s*44px/);
  });
});
