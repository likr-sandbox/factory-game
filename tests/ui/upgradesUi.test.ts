import { describe, it, expect, vi } from "vitest";
import { createWorld } from "../../src/sim/world";
import { placeBuilding } from "../../src/sim/actions";
import { unlockTech } from "../../src/sim/progression";
import { VARIANT_CATALOG } from "../../src/sim/variants";
import {
  UPGRADEABLE_BUILDING_TYPES,
  formatUpgradeEffectSummaryJa,
} from "../../src/sim/upgrades";
import { createInspector } from "../../src/ui/inspector";
import { mountPaletteBar } from "../../src/ui/paletteBar";
import {
  computeBeltPreviewPath,
  createInputState,
  eyedropAt,
  getPlacementStatus,
  getSelectedUpgradeLevel,
  handleTileClick,
  setSelectedUpgradeLevel,
  setSelectedVariant,
} from "../../src/game/input";
import { ModeOverlay } from "../../src/game/overlays";
import { OVERLOAD_THRESHOLD } from "../../src/sim/catalog";
import {
  shouldShowStatusOverlay,
  syncBuildingStatusOverlay,
  type StatusOverlayMap,
} from "../../src/game/statusRenderer";
import { grantTestStockpile } from "../helpers";
import type { BuildingState, BuildingType, WorldState } from "../../src/sim/types";

function grantUpgradeStockpile(world: WorldState, amount = 5000): WorldState {
  grantTestStockpile(world, amount);
  world.stockpile = {
    ...(world.stockpile ?? {}),
    steel_plate: amount,
    circuit_board: amount,
    silicon_wafer: amount,
    microchip: amount,
  };
  return world;
}

class StubEl {
  public tagName: string;
  public id = "";
  public className = "";
  public textContent = "";
  public value = "";
  public title = "";
  public type = "";
  public disabled = false;
  public width = 0;
  public height = 0;
  public style: Record<string, string> = {};
  public children: StubEl[] = [];
  public parentNode: StubEl | null = null;
  public ownerDocument: StubDoc;
  public attributes = new Map<string, string>();
  private listeners: Record<string, Array<(e: unknown) => void>> = {};

  constructor(tag: string, doc: StubDoc) {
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

  appendChild(c: StubEl): StubEl {
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  removeChild(c: StubEl): StubEl {
    const i = this.children.indexOf(c);
    if (i !== -1) {
      this.children.splice(i, 1);
      c.parentNode = null;
    }
    return c;
  }
  remove(): void {
    this.parentNode?.removeChild(this);
  }
  setAttribute(k: string, v: string): void {
    this.attributes.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attributes.get(k) ?? null;
  }
  removeAttribute(k: string): void {
    this.attributes.delete(k);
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
  dispatchEvent(ev: string, payload: unknown = { target: this }): void {
    for (const fn of this.listeners[ev] ?? []) fn(payload);
  }
  querySelectorAll(sel: string): StubEl[] {
    const out: StubEl[] = [];
    const matches = (el: StubEl): boolean => {
      const attrExact = sel.match(/^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/);
      if (attrExact) return el.getAttribute(attrExact[1]!) === attrExact[2]!;
      if (sel.startsWith(".")) return el.classList.contains(sel.slice(1));
      return el.tagName === sel.toUpperCase();
    };
    const walk = (n: StubEl) => {
      for (const c of n.children) {
        if (matches(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel: string): StubEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  getAllText(): string {
    return [this.textContent, ...this.children.map((c) => c.getAllText())].filter(Boolean).join(" ");
  }
}

class StubDoc {
  createElement(tag: string): StubEl {
    return new StubEl(tag, this);
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

const FORBIDDEN_PATTERNS: ReadonlyArray<RegExp> = [
  /->/,
  /鉱床|鉱滓|クランプ|アンロック|ノード|バリアント|バッチ|設備|建物/,
  /\b\d+\s*t\b|\/s\b|\/秒/,
];

describe("Upgrade UI, Input, StatusRenderer & Design Guidelines Compliance", () => {
  it("formats upgrade effect summaries for every upgradeable variant with zero design-guideline violations", () => {
    for (const type of UPGRADEABLE_BUILDING_TYPES) {
      const variants = VARIANT_CATALOG[type as BuildingType];
      for (const def of Object.values(variants)) {
        for (const [fromL, toL] of [[1, 2], [2, 3]] as const) {
          const summary = formatUpgradeEffectSummaryJa(type, def.id, fromL, toL);
          expect(summary.length).toBeGreaterThan(0);
          expect(summary).toContain("→");
          for (const re of FORBIDDEN_PATTERNS) {
            expect(summary, `${type}:${def.id} Lv.${fromL}->${toL} violated ${re}: ${summary}`).not.toMatch(re);
          }
        }
      }
    }
  });

  it("renders inspector level badge and upgrade section, triggers onUpgrade, handles insufficient/faulted/max states, and updates effective stats", () => {
    const doc = new StubDoc();
    const container = doc.createElement("div");
    const onUpgrade = vi.fn();
    const handle = createInspector(container as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe: vi.fn(),
      onUpgrade,
    });

    const world = createWorld(42);
    world.researchPoints = 5000;
    world.delivered = { iron_gear: 30 };
    unlockTech(world, "sensor");
    unlockTech(world, "heavy_industry");
    grantUpgradeStockpile(world, 5000);
    world.tiles[10]![10]!.terrain = "grass";
    world.tiles[10]![11]!.terrain = "grass";
    world.tiles[11]![10]!.terrain = "grass";
    world.tiles[11]![11]!.terrain = "grass";
    world.tiles[12]![10]!.terrain = "water";

    const placed = placeBuilding(world, {
      x: 10,
      y: 10,
      type: "coal_generator",
      variantId: "steam_turbine",
      direction: "N",
    });
    expect(placed.success).toBe(true);
    if (!placed.success || !placed.buildingId) throw new Error("expected placed buildingId");
    const turbine = world.buildings[placed.buildingId]!;

    // Lv.1 ready to upgrade -> button enabled & aria-describedby linked
    handle.update(world, { x: 10, y: 10 });
    const panel = container.children[0]!;
    const badge = panel.querySelector('[data-testid="inspector-level-badge"]')!;
    const section = panel.querySelector('[data-testid="inspector-upgrade-section"]')!;
    const btn = panel.querySelector('[data-testid="inspector-upgrade-btn"]')!;
    const spec = panel.querySelector('[data-testid="inspector-upgrade-spec"]')!;

    expect(badge.textContent).toBe("Lv.1");
    expect(section.style.display).toBe("flex");
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute("data-upgrade-state")).toBe("ready");
    expect(btn.getAttribute("aria-describedby")).toBe("inspector-upgrade-spec inspector-upgrade-cost");
    expect(spec.textContent).toContain("+720→+1260kW");

    btn.dispatchEvent("click");
    expect(onUpgrade).toHaveBeenCalledWith(10, 10);

    // Faulted state blocks upgrade
    turbine.faulted = true;
    handle.update(world, { x: 10, y: 10 });
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("data-upgrade-state")).toBe("faulted");
    expect(btn.textContent).toContain("修理後に強化可能");

    // Lv.3 maxed state displays updated lakeside +1800 kW and disables button
    turbine.faulted = false;
    turbine.upgradeLevel = 3;
    handle.update(world, { x: 10, y: 10 });
    expect(badge.textContent).toBe("Lv.3");
    expect(badge.getAttribute("data-level")).toBe("3");
    expect(panel.querySelector(".inspector-info")!.textContent).toContain("湖畔 +1800 kW");
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute("data-upgrade-state")).toBe("max");

    // Check zero design-guideline violations across rendered inspector text
    const allText = panel.getAllText();
    for (const re of FORBIDDEN_PATTERNS) {
      expect(allText).not.toMatch(re);
    }

    // Hub hides upgrade section & level badge
    handle.update(world, { x: world.hubOrigin.x, y: world.hubOrigin.y });
    expect(section.style.display).toBe("none");
    expect(badge.style.display).toBe("none");

    handle.destroy();
  });

  it("renders palette preselect level chips (Lv.1/Lv.2/Lv.3) with strictly higher scaling on 2x2 variants and keeps palette button counts intact", () => {
    const doc = new StubDoc();
    const container = doc.createElement("div");
    const onSelectUpgradeLevel = vi.fn();
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
      onSelectUpgradeLevel,
    });

    expect(container.querySelectorAll(".palette-btn")).toHaveLength(10);
    expect(container.querySelectorAll(".palette-action-btn")).toHaveLength(7);

    const world = createWorld(42);
    world.unlockedTechs.push("sensor", "heavy_industry");
    grantUpgradeStockpile(world, 5000);
    const state = createInputState();
    state.mode = "place";
    state.selectedBuilding = "assembler";
    state.selectedVariant = { assembler: "press_assembler" };
    setSelectedUpgradeLevel(state, 2);

    handle.sync(world, state);
    const levelRow = container.querySelector('[data-testid="palette-level-chips"]')!;
    expect(levelRow.style.display).not.toBe("none");
    const lv3Chip = levelRow.querySelector('[data-upgrade-level="3"]')!;
    expect(lv3Chip.querySelector(".preselect-chip-spec")!.textContent).toContain("性能×3");
    lv3Chip.dispatchEvent("click");
    expect(onSelectUpgradeLevel).toHaveBeenCalledWith(3);

    // Splitter is non-upgradeable -> hides level chips
    state.selectedBuilding = "splitter";
    handle.sync(world, state);
    expect(levelRow.style.display).toBe("none");

    handle.destroy();
  });

  it("integrates selectedUpgradeLevel across handleTileClick, eyedropAt, getPlacementStatus, and statusRenderer upgrade pips", () => {
    const world: WorldState = createWorld(42);
    grantUpgradeStockpile(world, 5000);
    world.tiles[10]![10]!.terrain = "grass";
    world.tiles[10]![10]!.deposit = null;

    const state = createInputState();
    state.mode = "place";
    state.selectedBuilding = "smelter";
    state.selectedRecipe = "iron_plate";
    setSelectedUpgradeLevel(state, 3);

    const clickRes = handleTileClick(world, state, 10, 10);
    expect(clickRes.success).toBe(true);
    if (!clickRes.success || !clickRes.buildingId) throw new Error("expected clickRes buildingId");
    const placed = world.buildings[clickRes.buildingId]!;
    expect(placed.upgradeLevel).toBe(3);

    // Selecting Lv.2 on a Lv.3 smelter shows invalid status (prevents accidental downgrade)
    setSelectedUpgradeLevel(state, 2);
    const statusDowngrade = getPlacementStatus(world, state, 10, 10);
    expect(statusDowngrade.status).toBe("invalid");
    expect(statusDowngrade.error?.code).toBe("INVALID_STATE");

    // Eyedrop copies upgradeLevel = 3
    setSelectedUpgradeLevel(state, 1);
    expect(eyedropAt(world, state, 10, 10)).toBe(true);
    expect(getSelectedUpgradeLevel(state)).toBe(3);

    // Status overlay shows upgrade pips for Lv.2 and Lv.3 buildings even without recipe/progress
    const lv2Miner: BuildingState = {
      id: "m_lv2",
      type: "miner",
      upgradeLevel: 2,
      x: 5,
      y: 5,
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
    };
    expect(shouldShowStatusOverlay(lv2Miner)).toBe(true);

    const fillRect = vi.fn();
    const mockGfx = {
      x: 0,
      y: 0,
      setDepth: vi.fn(),
      clear: vi.fn(),
      fillStyle: vi.fn(),
      fillRect,
      lineStyle: vi.fn(),
      strokeRect: vi.fn(),
      fillCircle: vi.fn(),
      strokeCircle: vi.fn(),
      destroy: vi.fn(),
    };
    const overlays: StatusOverlayMap = new Map();
    syncBuildingStatusOverlay(() => mockGfx as never, overlays, lv2Miner, 100, 100);
    expect(fillRect).toHaveBeenCalledTimes(1); // 1 pip for Lv.2

    lv2Miner.upgradeLevel = 3;
    fillRect.mockClear();
    syncBuildingStatusOverlay(() => mockGfx as never, overlays, lv2Miner, 100, 100);
    expect(fillRect).toHaveBeenCalledTimes(2); // 2 pips for Lv.3 (cache invalidated!)
  });

  it("verifies regression fixes: non-overlapping 2x2/1x1 canvas pips, long_bridge auto-mode click, ModeOverlay upgraded span, sensor palette labels, inspector effective recipe/fuel/clamp readouts, and computeBeltPreviewPath guards", async () => {
    const world = createWorld(42);
    world.researchPoints = 10000;
    world.delivered = { iron_gear: 50, copper_wire: 50, steel_plate: 50, silicon_wafer: 50 };
    for (const t of [
      "filter_splitter",
      "underground_belt",
      "sensor",
      "recycler",
      "high_efficiency",
      "advanced_smelting",
      "heavy_industry",
      "express_logistics",
      "wide_telemetry",
    ] as const) {
      unlockTech(world, t);
    }
    grantUpgradeStockpile(world, 20000);
    for (let y = 8; y <= 26; y++) {
      for (let x = 8; x <= 26; x++) {
        world.tiles[y]![x]!.terrain = "grass";
        world.tiles[y]![x]!.deposit = null;
      }
    }

    // 1) handleTileClick passes variantId to inferUndergroundMode (long_bridge Lv.3 at distance 12 auto-pairs as "out")
    expect(
      placeBuilding(world, {
        x: 10,
        y: 10,
        type: "underground_belt",
        variantId: "long_bridge",
        direction: "E",
        undergroundMode: "in",
        upgradeLevel: 3,
      }).success
    ).toBe(true);
    const clickState = createInputState();
    clickState.mode = "place";
    clickState.selectedBuilding = "underground_belt";
    setSelectedVariant(clickState, "underground_belt", "long_bridge");
    clickState.direction = "E";
    clickState.selectedUndergroundMode = null; // Auto
    const exitClick = handleTileClick(world, clickState, 22, 10); // step = 12!
    expect(exitClick.success).toBe(true);
    const exitB = world.buildings[world.tiles[10]![22]!.buildingId!]!;
    expect(exitB.undergroundMode).toBe("out");

    // 2) ModeOverlay.drawUndergroundInspectionSpan passes building.upgradeLevel so Lv.3 12-tile span draws paired green line (0x34b89a)
    const lineColors: number[] = [];
    const mockDetailGfx = {
      setDepth: vi.fn(),
      clear: vi.fn(),
      setVisible: vi.fn(),
      fillStyle: vi.fn(),
      fillPath: vi.fn(),
      lineStyle: vi.fn((_w: number, color: number) => lineColors.push(color)),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      strokePath: vi.fn(),
      destroy: vi.fn(),
    };
    const mockScene = { add: { graphics: vi.fn(() => mockDetailGfx) } };
    const modeOverlay = new ModeOverlay(mockScene as never);
    const inB = world.buildings[world.tiles[10]![10]!.buildingId!]!;
    modeOverlay.setInspectionContext(world, inB, null);
    expect(lineColors).toContain(0x34b89a); // Paired green dashed link drawn at distance 12!

    // 3) Status overlay pips NEVER overlap craft progress bar [-12,12]x[-16,-12] on 2x2 or 1x1 Lv.3 crafters, and use emerald 0x34b89a
    for (const variantId of ["standard", "arc_smelter"] as const) {
      const rects: Array<{ x: number; y: number; w: number; h: number; color: number }> = [];
      let currentFill = 0;
      const g = {
        x: 0,
        y: 0,
        setDepth: vi.fn(),
        clear: vi.fn(),
        fillStyle: vi.fn((c: number) => {
          currentFill = c;
        }),
        fillRect: vi.fn((x: number, y: number, w: number, h: number) =>
          rects.push({ x, y, w, h, color: currentFill })
        ),
        lineStyle: vi.fn(),
        strokeRect: vi.fn(),
        fillCircle: vi.fn(),
        strokeCircle: vi.fn(),
        destroy: vi.fn(),
      };
      const crafter: BuildingState = {
        id: `c_${variantId}`,
        type: "smelter",
        variantId,
        upgradeLevel: 3,
        x: 12,
        y: 14,
        direction: "E",
        recipeId: "iron_plate",
        inputBuffer: {},
        outputBuffer: {},
        beltItems: [],
        craftProgress: 30,
        roundRobinIndex: 0,
        faulted: false,
        load: OVERLOAD_THRESHOLD * 0.7,
        idleTicks: 0,
        blockedTicks: 20,
      };
      syncBuildingStatusOverlay(() => g as never, new Map(), crafter, 100, 100);
      const pipRects = rects.filter((r) => r.w === 4 && r.h === 4);
      expect(pipRects).toHaveLength(2);
      for (const pip of pipRects) {
        expect(pip.color).toBe(0x34b89a); // Emerald (--status-ok), NOT AI cyan!
        // Must NOT overlap craft progress bar [-12, 12] x [-16, -12]
        const overlapsProgress =
          pip.x < 12 && pip.x + pip.w > -12 && pip.y < -12 && pip.y + pip.h > -16;
        expect(overlapsProgress).toBe(false);
        // Must NOT overlap recipe dot bbox [6, 12] x [-13, -7]
        const overlapsRecipeDot =
          pip.x < 12 && pip.x + pip.w > 6 && pip.y < -7 && pip.y + pip.h > -13;
        expect(overlapsRecipeDot).toBe(false);
        // Must NOT overlap high-load bar [-12, 12] x [8, 11]
        const overlapsLoadBar =
          pip.x < 12 && pip.x + pip.w > -12 && pip.y < 11 && pip.y + pip.h > 8;
        expect(overlapsLoadBar).toBe(false);
      }
    }

    // 4) PaletteBar sensor Lv.2/Lv.3 chips show accurate thermal/range specs (never "範囲×1") and tooltip reflects selected Lv.3
    const pDoc = new StubDoc();
    const pContainer = pDoc.createElement("div");
    const pHandle = mountPaletteBar(pContainer as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
    });
    const pState = createInputState();
    pState.mode = "place";
    pState.selectedBuilding = "sensor";
    setSelectedVariant(pState, "sensor", "standard");
    setSelectedUpgradeLevel(pState, 2);
    pHandle.sync(world, pState);
    const sensorLv2Text = pContainer
      .querySelector('[data-upgrade-level="2"]')!
      .querySelector(".preselect-chip-spec")!.textContent;
    const sensorLv3Text = pContainer
      .querySelector('[data-upgrade-level="3"]')!
      .querySelector(".preselect-chip-spec")!.textContent;
    expect(sensorLv2Text).toContain("3×3 熱-60%");
    expect(sensorLv2Text).not.toContain("範囲×1");
    expect(sensorLv3Text).toContain("5×5 熱-65%");

    // Hovering selected building button shows Lv.2 total cost
    const sensorBtn = pContainer.querySelector('[data-building="sensor"]')!;
    sensorBtn.dispatchEvent("mouseenter");
    const tooltip = pContainer.querySelector(".palette-tooltip")!;
    expect(tooltip.textContent).toContain("Lv.2");
    expect(tooltip.textContent).toContain("合計コスト");
    pHandle.destroy();

    // 5) Inspector effective recipe spec, dynamic sensor clamp marker, fuel burn seconds, and belt specs
    const iDoc = new StubDoc();
    const iContainer = iDoc.createElement("div");
    const iHandle = createInspector(iContainer as unknown as HTMLElement, {
      onRepair: vi.fn(),
      onSetRecipe: vi.fn(),
    });
    placeBuilding(world, {
      x: 14,
      y: 14,
      type: "smelter",
      variantId: "arc_smelter",
      direction: "E",
      recipeId: "iron_plate_high",
      upgradeLevel: 3,
    });
    placeBuilding(world, { x: 16, y: 14, type: "sensor", direction: "N", upgradeLevel: 3 });
    iHandle.update(world, { x: 14, y: 14 });
    const iPanel = iContainer.children[0]!;
    const recipeSpec = iPanel.querySelector('[data-testid="inspector-recipe-spec"]')!.textContent;
    expect(recipeSpec).toContain("960/分");
    expect(recipeSpec).toContain("スラグ 25%");
    expect(recipeSpec).toContain("320kW");
    const thresholdMarker = iPanel.querySelector('[data-testid="inspector-threshold-55"]')!;
    expect(thresholdMarker.title).toBe("センサー保護上限 45%");
    expect(thresholdMarker.getAttribute("data-threshold")).toBe(String(Math.round(OVERLOAD_THRESHOLD * 0.45)));

    // Steam turbine Lv.3 fuel seconds accounts for 8x fuelBurnMultiplier (240t -> 0.5s, not 4.0s)
    const turbPlace = placeBuilding(world, {
      x: 18,
      y: 18,
      type: "coal_generator",
      variantId: "steam_turbine",
      direction: "N",
      upgradeLevel: 3,
    });
    expect(turbPlace.success).toBe(true);
    if (turbPlace.success && turbPlace.buildingId) {
      world.buildings[turbPlace.buildingId]!.fuelTicksRemaining = 240;
    }
    iHandle.update(world, { x: 18, y: 18 });
    expect(iPanel.querySelector(".inspector-info")!.textContent).toContain("残り燃料: 0.5秒");

    // Express belt Lv.3 info displays upgraded throughput & capacity
    placeBuilding(world, { x: 14, y: 20, type: "belt", variantId: "express_belt", direction: "E", upgradeLevel: 3 });
    iHandle.update(world, { x: 14, y: 20 });
    expect(iPanel.querySelector(".inspector-info")!.textContent).toContain("1200/分");
    expect(iPanel.querySelector(".inspector-info")!.textContent).toContain("容量 4");
    iHandle.destroy();

    // 6) computeBeltPreviewPath flags belt downgrade & buffer_belt capacity shrink as invalid
    const beltPreviewState = createInputState();
    beltPreviewState.mode = "place";
    beltPreviewState.selectedBuilding = "belt";
    setSelectedVariant(beltPreviewState, "belt", "express_belt");
    setSelectedUpgradeLevel(beltPreviewState, 2);
    const previewDown = computeBeltPreviewPath(world, 14, 20, 14, 20, beltPreviewState);
    expect(previewDown.valid).toBe(false);
    expect(previewDown.path[0]?.error?.code).toBe("INVALID_STATE");

    // 7) CSS Lv.3 badge respects strict player vs AI color separation (--status-ok, not --accent-ai)
    const fsSpec = ["node", "fs"].join(":");
    const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (path: URL, enc: string) => string;
    };
    const css = fsMod.readFileSync(new URL("../../src/style.css", import.meta.url), "utf8");
    const lv3Rule = css.match(/\.inspector-level-badge\[data-level="3"\]\s*\{[^}]*\}/)?.[0] ?? "";
    expect(lv3Rule).toContain("--status-ok");
    expect(lv3Rule).not.toContain("--accent-ai");
  });

  it("syncs palette preselect recipe chips with selected variant and upgrade level (Lv.1-Lv.3) for effective rate, slag chance, and power", () => {
    const doc = new StubDoc();
    const container = doc.createElement("div");
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
    });

    const world = createWorld(42);
    world.researchPoints = 10000;
    world.delivered = { iron_gear: 50, copper_wire: 50, steel_plate: 50, silicon_wafer: 50 };
    for (const t of [
      "filter_splitter",
      "sensor",
      "recycler",
      "high_efficiency",
      "heavy_industry",
      "precision_engineering",
    ] as const) {
      unlockTech(world, t);
    }
    grantUpgradeStockpile(world, 10000);

    const state = createInputState();
    state.mode = "place";
    state.selectedBuilding = "smelter";

    const getRecipeSpec = (recipeId: string): { spec: string; title: string } => {
      const chip = container
        .querySelector('[data-testid="palette-recipe-chips"]')!
        .querySelector(`[data-recipe-id="${recipeId}"]`)!;
      return {
        spec: chip.querySelector(".preselect-chip-spec")!.textContent,
        title: chip.title,
      };
    };

    // 1) Smelter standard Lv.1 -> Lv.3
    setSelectedVariant(state, "smelter", "standard");
    setSelectedUpgradeLevel(state, 1);
    handle.sync(world, state);
    expect(getRecipeSpec("iron_plate").spec).toContain("60/分");
    expect(getRecipeSpec("iron_plate").spec).toContain("20kW");
    expect(getRecipeSpec("iron_plate").spec).not.toContain("スラグ");

    setSelectedUpgradeLevel(state, 3);
    handle.sync(world, state);
    expect(getRecipeSpec("iron_plate").spec).toContain("120/分");
    expect(getRecipeSpec("iron_plate").spec).toContain("36kW");
    expect(getRecipeSpec("iron_plate").title).toContain("120/分");
    expect(getRecipeSpec("iron_plate").title).toContain("消費 36kW");

    // 2) Smelter arc_smelter Lv.1 -> Lv.2 -> Lv.3 (speed & additive slagBonus +10% -> +7% -> +5%)
    setSelectedVariant(state, "smelter", "arc_smelter");
    setSelectedUpgradeLevel(state, 1);
    handle.sync(world, state);
    expect(getRecipeSpec("iron_plate").spec).toContain("180/分");
    expect(getRecipeSpec("iron_plate").spec).toContain("スラグ 10%");
    expect(getRecipeSpec("iron_plate").spec).toContain("110kW");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("360/分");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("スラグ 30%");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("160kW");

    setSelectedUpgradeLevel(state, 2);
    handle.sync(world, state);
    expect(getRecipeSpec("iron_plate").spec).toContain("330/分");
    expect(getRecipeSpec("iron_plate").spec).toContain("スラグ 7%");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("660/分");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("スラグ 27%");

    setSelectedUpgradeLevel(state, 3);
    handle.sync(world, state);
    expect(getRecipeSpec("iron_plate").spec).toContain("480/分");
    expect(getRecipeSpec("iron_plate").spec).toContain("スラグ 5%");
    expect(getRecipeSpec("iron_plate").spec).toContain("220kW");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("960/分");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("スラグ 25%");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("320kW");
    // Locked recipe (steel_plate) still reflects effective arc_smelter Lv.3 stats
    expect(getRecipeSpec("steel_plate").spec).toContain("240/分");
    expect(getRecipeSpec("steel_plate").spec).toContain("スラグ 30%");
    expect(getRecipeSpec("steel_plate").title).toContain("要研究");
    expect(getRecipeSpec("steel_plate").title).toContain("240/分");

    // 3) Smelter recuperative_kiln Lv.1 -> Lv.3 (slagMultiplier 0.50 -> 0.20)
    setSelectedVariant(state, "smelter", "recuperative_kiln");
    setSelectedUpgradeLevel(state, 1);
    handle.sync(world, state);
    expect(getRecipeSpec("iron_plate_high").spec).toContain("90/分");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("スラグ 10%");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("20kW");

    setSelectedUpgradeLevel(state, 3);
    handle.sync(world, state);
    expect(getRecipeSpec("iron_plate_high").spec).toContain("150/分");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("スラグ 4%");
    expect(getRecipeSpec("iron_plate_high").spec).toContain("30kW");

    // 4) Switching to assembler press_assembler Lv.3 & cleanroom_fab Lv.1
    state.selectedBuilding = "assembler";
    setSelectedVariant(state, "assembler", "press_assembler");
    setSelectedUpgradeLevel(state, 3);
    handle.sync(world, state);
    expect(getRecipeSpec("iron_gear").spec).toContain("540/分");
    expect(getRecipeSpec("iron_gear").spec).toContain("231kW");
    expect(getRecipeSpec("copper_wire").spec).toContain("1080/分");

    setSelectedVariant(state, "assembler", "cleanroom_fab");
    setSelectedUpgradeLevel(state, 1);
    handle.sync(world, state);
    expect(getRecipeSpec("iron_gear").spec).toContain("45/分");
    expect(getRecipeSpec("iron_gear").spec).toContain("13kW");

    // 5) Edge case: if heavy_industry is NOT unlocked, preselect falls back to standard specs
    const lockedWorld = createWorld(42);
    state.selectedBuilding = "smelter";
    setSelectedVariant(state, "smelter", "arc_smelter");
    setSelectedUpgradeLevel(state, 1);
    handle.sync(lockedWorld, state);
    expect(getRecipeSpec("iron_plate").spec).toContain("60/分");
    expect(getRecipeSpec("iron_plate").spec).toContain("20kW");
    expect(getRecipeSpec("iron_plate").spec).not.toContain("スラグ");

    // 6) Verify zero UI design-guideline violations in rendered recipe chips
    const allRecipeText = container.querySelector('[data-testid="palette-recipe-chips"]')!.getAllText();
    for (const re of FORBIDDEN_PATTERNS) {
      expect(allRecipeText).not.toMatch(re);
    }

    handle.destroy();
  });

  it("enforces multi-viewport 4-row preselect-bar CSS layout contracts verified in Headless Chrome", async () => {
    const fsSpec = ["node", "fs"].join(":");
    const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (path: URL, enc: string) => string;
    };
    const css = fsMod.readFileSync(new URL("../../src/style.css", import.meta.url), "utf8");

    // 1) .palette-level-chip white-space: normal appears AFTER .preselect-chip { white-space: nowrap } so Lv.3 costs wrap inside their button
    const preselectNowrapIdx = css.search(/\.preselect-chip\s*\{[^}]*white-space:\s*nowrap/);
    const levelNormalIdx = css.search(/\.palette-recipe-chip,\s*\.palette-level-chip\s*\{[^}]*white-space:\s*normal/);
    expect(preselectNowrapIdx).toBeGreaterThan(-1);
    expect(levelNormalIdx).toBeGreaterThan(preselectNowrapIdx);

    // 2) Mobile portrait (#palette-container) allows all 4 preselect rows without vertical clipping (not legacy 248px cap)
    expect(css).toMatch(/@media\s*\(max-width:\s*768px\)[\s\S]*#palette-container\s*\{[^}]*max-height:\s*min\(356px,\s*54dvh\)/);

    // 3) Short-height landscape (780x493) clears camera/webmcp/tutorial at top and places WebMCP beside camera controls
    expect(css).toMatch(/@media\s*\(max-height:\s*540px\)[\s\S]*\.palette-preselect-bar\s*\{[^}]*max-height:\s*calc\(100dvh\s*-\s*var\(--hud-height,\s*40px\)\s*-\s*var\(--palette-height,\s*60px\)\s*-\s*62px\)/);
    expect(css).toMatch(/@media\s*\(max-height:\s*540px\)[\s\S]*\.palette-preselect-bar\s*\{[^}]*scrollbar-gutter:\s*stable/);
    expect(css).toMatch(/@media\s*\(max-height:\s*540px\)[\s\S]*#app:has\(\.palette-preselect-bar\.visible\)\s+#webmcp-container\s*\{[^}]*left:\s*128px/);

    // 4) Short-height touch-quick-pill clearance is scoped to coarse/mobile landscape (667x375), not desktop 780x493
    expect(css).toMatch(
      /@media\s*\(max-height:\s*540px\)\s+and\s+\(pointer:\s*coarse\),\s*\(max-height:\s*540px\)\s+and\s+\(max-width:\s*768px\)[\s\S]*#app:has\(\.touch-quick-pill\.visible\)\s+\.palette-preselect-bar\s*\{[^}]*max-height:\s*calc\(100dvh\s*-\s*var\(--hud-height,\s*40px\)\s*-\s*var\(--palette-height,\s*60px\)\s*-\s*126px\)/
    );

    // 5) Expanded WebMCP + preselect side-by-side layout on 1024x768 and 780x493
    expect(css).toMatch(
      /@media\s*\(max-width:\s*1220px\)\s+and\s+\(min-width:\s*769px\)[\s\S]*#app:has\(\.palette-preselect-bar\.visible\):has\(\.webmcp-panel:not\(\.collapsed\)\)\s+\.palette-preselect-bar\s*\{[^}]*left:\s*280px/
    );
    expect(css).toMatch(
      /@media\s*\(max-height:\s*540px\)[\s\S]*#app:has\(\.palette-preselect-bar\.visible\):has\(\.webmcp-panel:not\(\.collapsed\)\)\s+\.palette-preselect-bar\s*\{[^}]*left:\s*260px/
    );

    // 6) Mobile filter_splitter uses 2-row horizontal scrollable grid (no vertical clipping)
    expect(css).toMatch(
      /@media\s*\(max-width:\s*768px\)[\s\S]*\.palette-filter-chips\s*\{[^}]*grid-auto-flow:\s*column[^}]*overflow-x:\s*auto/
    );

    // 7) Mobile expanded WebMCP clears touch-quick-pill, <=600px expanded Minimap hides tutorial & compacts canvas, 667x375 expanded Tutorial clears touch-quick-pill, and Inspector + preselect never overlap or clip into HUD
    expect(css).toMatch(
      /@media\s*\(max-width:\s*768px\)[\s\S]*#app:has\(\.touch-quick-pill\.visible\)\s+\.webmcp-panel:not\(\.collapsed\)\s*\{[^}]*max-height:/
    );
    expect(css).toMatch(
      /@media\s*\(max-width:\s*768px\)[\s\S]*#app:has\(\.touch-quick-pill\.visible\)\s+\.inspector-panel\s*\{[^}]*max-height:\s*min\(40dvh,\s*calc\(100dvh\s*-\s*var\(--hud-height,\s*108px\)\s*-\s*var\(--palette-height,\s*128px\)\s*-\s*80px\)\)/
    );
    expect(css).toMatch(
      /@media\s*\(max-width:\s*600px\)[\s\S]*#app:has\(\.minimap-container:not\(\[data-collapsed="true"\]\)\)\s+#tutorial-card-container\s*\{[^}]*display:\s*none/
    );
    expect(css).toMatch(
      /@media\s*\(max-height:\s*540px\)[\s\S]*#app:has\(\.palette-preselect-bar\.visible\):has\(#inspector-container:not\(\.inspector-side-right\)\s+\.inspector-panel:not\(\[style\*="display:\s*none"\]\)\)\s+\.palette-preselect-bar\s*\{[^}]*left:\s*284px/
    );
    expect(css).toMatch(
      /@media\s*\(max-height:\s*540px\)\s+and\s+\(pointer:\s*coarse\),\s*\(max-height:\s*540px\)\s+and\s+\(max-width:\s*768px\)[\s\S]*#app:has\(\.touch-quick-pill\.visible\)\s+#tutorial-card-container:has\(\.tutorial-card:not\(\.collapsed\)\)\s*\{[^}]*max-height:\s*calc\(100%\s*-\s*68px\)/
    );
  });

  it("keeps palette hover tooltip strictly below #hud-container on short viewports when preselect tray sits close to HUD", () => {
    const world = createWorld(42);
    grantUpgradeStockpile(world, 5000);
    const state = createInputState();
    state.mode = "place";
    state.selectedBuilding = "smelter";
    setSelectedUpgradeLevel(state, 3);

    // Palette tooltip repositions below HUD (anchored above hovered button) when preselect tray sits close to HUD on 780x493
    const doc = new StubDoc();
    const hudStub = doc.createElement("div");
    (hudStub as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 780, bottom: 40, width: 780, height: 40 }) as DOMRect;
    (doc as unknown as { getElementById: (id: string) => unknown }).getElementById = (id: string) =>
      id === "hud-container" ? hudStub : null;

    const container = doc.createElement("div");
    const handle = mountPaletteBar(container as unknown as HTMLElement, {
      onBuildingSelect: vi.fn(),
      onRotate: vi.fn(),
      onDemolish: vi.fn(),
      onInspectToggle: vi.fn(),
    });
    handle.sync(world, state);

    const preselect = container.querySelector('[data-testid="palette-preselect-bar"]')!;
    (preselect as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () =>
      ({ left: 20, top: 90, right: 760, bottom: 426, width: 740, height: 336 }) as DOMRect;
    const smelterBtn = container.querySelector('[data-building="smelter"]')!;
    (smelterBtn as unknown as { getBoundingClientRect: () => DOMRect }).getBoundingClientRect = () =>
      ({ left: 438, top: 440, right: 510, bottom: 486, width: 72, height: 46 }) as DOMRect;
    const tooltip = container.querySelector(".palette-tooltip")!;
    (tooltip as unknown as { offsetHeight: number; offsetWidth: number }).offsetHeight = 62;
    (tooltip as unknown as { offsetHeight: number; offsetWidth: number }).offsetWidth = 260;

    smelterBtn.dispatchEvent("mouseenter");
    const computedTop = parseInt(tooltip.style.top ?? "0", 10);
    // 90 - 62 - 8 = 20 < minTop (46) -> must fall back above btnRect.top (440 - 62 - 8 = 370), strictly below HUD (40)!
    expect(computedTop).toBeGreaterThanOrEqual(46);
    expect(computedTop).toBe(370);

    handle.destroy();
  });
});
