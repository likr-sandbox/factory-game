import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

async function readRepoFile(relativeFromTest: string): Promise<string> {
  const fsSpec = ["node", "fs"].join(":");
  const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
    readFileSync: (path: URL, encoding: string) => string;
  };
  return fsMod.readFileSync(new URL(relativeFromTest, import.meta.url), "utf8");
}

// Mock Phaser accurately to real Phaser 3.88.2 boot timing:
// Scene.events is undefined right after `new Phaser.Scene()` / `new Phaser.Game(...)`
// and is only created when Phaser boots the scene before calling `create()`.
const createdScenes: Array<{
  events?: {
    _listeners: Record<string, Array<(...args: unknown[]) => void>>;
    on: (ev: string, fn: (...args: unknown[]) => void) => void;
    emit: (ev: string, ...args: unknown[]) => void;
  };
  create?: () => void;
}> = [];

vi.mock("phaser", () => ({
  AUTO: "auto",
  Game: vi.fn().mockImplementation((config: { scene?: unknown }) => {
    const scenes = Array.isArray(config?.scene) ? config.scene : config?.scene ? [config.scene] : [];
    for (const s of scenes) {
      createdScenes.push(s as (typeof createdScenes)[number]);
    }
    return {
      config,
      scale: { resize: vi.fn() },
      destroy: vi.fn(),
    };
  }),
  Scene: class Scene {
    // Real Phaser Scene does NOT populate this.events until SceneManager boots the scene
    public events:
      | {
          _listeners: Record<string, Array<(...args: unknown[]) => void>>;
          on: (ev: string, fn: (...args: unknown[]) => void) => void;
          emit: (ev: string, ...args: unknown[]) => void;
        }
      | undefined = undefined;
    public children = { list: [] as unknown[] };
    public cameras = {
      main: {
        setBounds: vi.fn(),
        setZoom: vi.fn(),
        setSize: vi.fn(),
        centerOn: vi.fn(),
        scrollX: 0,
        scrollY: 0,
        zoom: 1,
        width: 800,
        height: 600,
        worldView: { x: 0, y: 0, width: 800, height: 600, right: 800, bottom: 600 },
      },
    };
    public input = {
      on: vi.fn(),
      mouse: { disableContextMenu: vi.fn() },
      keyboard: {
        createCursorKeys: vi.fn().mockReturnValue({ left: { isDown: false }, right: { isDown: false }, up: { isDown: false }, down: { isDown: false } }),
        addKey: vi.fn().mockReturnValue({ isDown: false }),
        on: vi.fn(),
      },
    };
    public textures = {
      createCanvas: vi.fn().mockImplementation((_key: string, w = 64, h = 64) => ({
        width: w,
        height: h,
        getContext: () =>
          new Proxy(
            {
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
          ),
        refresh: vi.fn(),
      })),
      exists: vi.fn().mockReturnValue(true),
    };
    public add = {
      sprite: vi.fn().mockReturnValue({ setDepth: vi.fn(), setName: vi.fn(), setAlpha: vi.fn(), destroy: vi.fn() }),
      image: vi.fn().mockReturnValue({ setDepth: vi.fn(), destroy: vi.fn() }),
      graphics: vi.fn().mockReturnValue({
        setDepth: vi.fn(),
        fillStyle: vi.fn(),
        fillRect: vi.fn(),
        fillPoints: vi.fn(),
        lineStyle: vi.fn(),
        beginPath: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        strokePath: vi.fn(),
        clear: vi.fn(),
        destroy: vi.fn(),
      }),
    };
  },
  GameObjects: {
    Sprite: class Sprite {},
    Image: class Image {},
    Graphics: class Graphics {},
  },
  Types: { Core: {} },
}));

vi.mock("../../src/style.css", () => ({}));

import { initGame } from "../../src/main";
import { FactoryScene } from "../../src/game/FactoryScene";

function extractMaxZIndexForSelector(css: string, selectorRegex: RegExp): number[] {
  const matches: number[] = [];
  const blockRe = /([^{}]+)\{([^{}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(css)) !== null) {
    const header = m[1]!;
    const body = m[2]!;
    if (selectorRegex.test(header)) {
      const zMatch = body.match(/z-index\s*:\s*(\d+)/i);
      if (zMatch) {
        matches.push(Number(zMatch[1]));
      }
    }
  }
  return matches;
}

function hasFlexShrinkZero(css: string, className: string): boolean {
  const blockRe = /([^{}]+)\{([^{}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(css)) !== null) {
    const header = m[1]!;
    const body = m[2]!;
    if (header.includes(`.${className}`) && /flex-shrink\s*:\s*0\b/i.test(body)) {
      return true;
    }
  }
  return false;
}

describe("Phase 5 Browser QA regressions", () => {
  it("ensures #hud-container stacking context sits above all #game-container overlays so .save-popover and .tech-drawer are never obscured", async () => {
    const cssSource = await readRepoFile("../../src/style.css");
    const hudZs = extractMaxZIndexForSelector(cssSource, /#hud-container\b/);
    expect(hudZs.length).toBeGreaterThan(0);
    const hudZ = Math.min(...hudZs);

    const overlaySelectors = [
      /#tutorial-card-container\b/,
      /#camera-controls\b/,
      /\.minimap-container\b/,
      /#inspector-container\b/,
      /#webmcp-container\b/,
      /\.touch-quick-pill\b/,
      /\.palette-preselect-bar\b/,
      /\.ai-action-banner\b/,
      /\.tile-hover-readout\b/,
    ];
    for (const selRe of overlaySelectors) {
      const overlayZs = extractMaxZIndexForSelector(cssSource, selRe);
      for (const z of overlayZs) {
        expect(hudZ).toBeGreaterThan(z);
      }
    }
  });

  it("eliminates inline style.cssText, legacy palette hex colors, and tofu emoji characters from UI files and main.ts", async () => {
    const files = [
      "../../src/ui/hud.ts",
      "../../src/ui/paletteBar.ts",
      "../../src/ui/inspector.ts",
      "../../src/main.ts",
    ];
    const forbiddenRe = /cssText|#1a1a2e|#16213e|#0f3460|#e94560|#4a4a6a|⏸|🔧/i;
    for (const relPath of files) {
      const src = await readRepoFile(relPath);
      expect(src).not.toMatch(forbiddenRe);
    }
  });

  it("prevents palette buttons from shrinking and overlapping adjacent labels on narrow mobile/tablet viewports", async () => {
    const cssSource = await readRepoFile("../../src/style.css");
    const paletteBarSource = await readRepoFile("../../src/ui/paletteBar.ts");
    const btnCssShrinkZero = hasFlexShrinkZero(cssSource, "palette-btn");
    const actionCssShrinkZero = hasFlexShrinkZero(cssSource, "palette-action-btn");
    const inlineShrinkZero =
      paletteBarSource.includes("flex-shrink:0") &&
      /palette-btn[\s\S]{0,400}flex-shrink\s*:\s*0/.test(paletteBarSource) &&
      /palette-action-btn[\s\S]{0,400}flex-shrink\s*:\s*0/.test(paletteBarSource);

    expect(btnCssShrinkZero || inlineShrinkZero).toBe(true);
    expect(actionCssShrinkZero || inlineShrinkZero).toBe(true);
  });

  it("ensures desktop inspector clears camera controls and expanded tutorial card, and mobile expanded tutorial clears camera/webmcp", async () => {
    const cssSource = await readRepoFile("../../src/style.css");
    // Desktop inspector sits below camera controls (+60px) and shifts left of expanded tutorial card (right: 344px)
    expect(cssSource).toMatch(/#inspector-container\s*\{[^}]*top:\s*calc\(var\(--hud-height,\s*44px\)\s*\+\s*60px\)/);
    expect(cssSource).toMatch(/#app:has\(\.tutorial-card:not\(\.collapsed\)\)\s+#inspector-container\.inspector-side-right\s*\{[^}]*right:\s*344px/);
    // Mobile/tablet shifts minimap above visible touch-quick-pill and mobile expanded tutorial clears camera/webmcp
    expect(cssSource).toMatch(/#app:has\(\.touch-quick-pill\.visible\)\s+\.minimap-container\s*\{[^}]*bottom:\s*62px/);
    expect(cssSource).toMatch(/@media\s*\(max-width:\s*600px\)[\s\S]*#tutorial-card-container:has\(\.tutorial-card:not\(\.collapsed\)\)\s*\{[^}]*top:\s*124px/);
    expect(cssSource).toMatch(/@media\s*\(max-width:\s*600px\)[\s\S]*#app:has\(\.tutorial-card:not\(\.collapsed\)\)\s+\.minimap-container\s*\{[^}]*display:\s*none\s*!important/);
  });

  describe("delayed Phaser scene boot event subscription", () => {
    let origRAF: typeof globalThis.requestAnimationFrame;
    let origPerf: typeof globalThis.performance;

    class DomElement {
      public tagName: string;
      public id = "";
      public className = "";
      public value = "";
      public disabled = false;
      public title = "";
      public type = "";
      public accept = "";
      public textContent = "";
      public style: Record<string, string> = {};
      public children: DomElement[] = [];
      public parentNode: DomElement | null = null;
      public ownerDocument: DomDocument;
      public clientWidth = 1280;
      public clientHeight = 720;
      public attributes = new Map<string, string>();
      private listeners: Record<string, Array<(e: unknown) => void>> = {};

      constructor(tag: string, doc: DomDocument) {
        this.tagName = tag.toLowerCase();
        this.ownerDocument = doc;
      }

      get innerHTML(): string {
        return "";
      }
      set innerHTML(_v: string) {
        for (const c of this.children) c.parentNode = null;
        this.children = [];
      }
      appendChild(child: DomElement): DomElement {
        child.parentNode = this;
        this.children.push(child);
        return child;
      }
      insertBefore(newNode: DomElement, refNode: DomElement | null): DomElement {
        newNode.parentNode = this;
        const idx = refNode ? this.children.indexOf(refNode) : -1;
        if (idx === -1) this.children.push(newNode);
        else this.children.splice(idx, 0, newNode);
        return newNode;
      }
      removeChild(child: DomElement): DomElement {
        const idx = this.children.indexOf(child);
        if (idx !== -1) {
          this.children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      }
      contains(node: unknown): boolean {
        return node instanceof DomElement && (node === this || this.children.some((c) => c.contains(node)));
      }
      setAttribute(k: string, v: string): void {
        this.attributes.set(k, v);
      }
      getAttribute(k: string): string | null {
        return this.attributes.get(k) ?? null;
      }
      classList = {
        add: (cls: string) => {
          if (!this.className.split(/\s+/).includes(cls)) {
            this.className = this.className ? `${this.className} ${cls}` : cls;
          }
        },
        remove: (cls: string) => {
          this.className = this.className.split(/\s+/).filter((c) => c && c !== cls).join(" ");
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
      querySelectorAll(sel: string): DomElement[] {
        const out: DomElement[] = [];
        const cls = sel.startsWith(".") ? sel.slice(1) : null;
        const walk = (n: DomElement) => {
          for (const c of n.children) {
            if (cls ? c.className.split(/\s+/).includes(cls) : c.tagName === sel) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      }
      querySelector(sel: string): DomElement | null {
        return this.querySelectorAll(sel)[0] ?? null;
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
    }

    class DomDocument {
      public containers: Record<string, DomElement> = {};
      public body: DomElement;
      constructor() {
        this.body = new DomElement("body", this);
        for (const id of ["game-container", "hud-container", "palette-container", "webmcp-container"]) {
          const el = new DomElement("div", this);
          el.id = id;
          this.containers[id] = el;
        }
      }
      getElementById(id: string): DomElement | null {
        return this.containers[id] ?? null;
      }
      createElement(tag: string): DomElement {
        return new DomElement(tag, this);
      }
    }

    beforeEach(() => {
      createdScenes.length = 0;
      origRAF = globalThis.requestAnimationFrame;
      origPerf = globalThis.performance;
      globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof globalThis.requestAnimationFrame;
      globalThis.performance = { now: vi.fn().mockReturnValue(0) } as unknown as typeof globalThis.performance;
    });

    afterEach(() => {
      globalThis.requestAnimationFrame = origRAF;
      globalThis.performance = origPerf;
      vi.restoreAllMocks();
    });

    it("receives xRayChanged and actionFailed from FactoryScene even when scene.events is initialized asynchronously on Phaser scene boot", () => {
      vi.spyOn(FactoryScene.prototype, "syncWorld").mockImplementation(() => {});
      vi.spyOn(FactoryScene.prototype, "renderTerrainTilemap").mockImplementation(() => {});
      vi.spyOn(FactoryScene.prototype, "centerCameraOnHub").mockImplementation(() => {});

      const doc = new DomDocument();
      initGame(doc as unknown as Document);

      expect(createdScenes.length).toBe(1);
      const scene = createdScenes[0]!;
      expect(scene.events).toBeUndefined();

      // Simulate Phaser SceneManager booting the scene after initGame() returns
      const listeners: Record<string, Array<(...args: unknown[]) => void>> = {};
      scene.events = {
        _listeners: listeners,
        on: (ev: string, fn: (...args: unknown[]) => void) => {
          (listeners[ev] ??= []).push(fn);
        },
        emit: (ev: string, ...args: unknown[]) => {
          for (const fn of listeners[ev] ?? []) {
            fn(...args);
          }
        },
      };
      scene.create?.();

      // Now simulate V-key X-Ray toggle & failed placement in FactoryScene
      (scene as unknown as FactoryScene).toggleXRay();
      const hudEl = doc.containers["hud-container"]!;
      const paletteEl = doc.containers["palette-container"]!;
      expect(hudEl.querySelector(".xray-btn")!.getAttribute("data-active")).toBe("true");
      expect(paletteEl.querySelector(".palette-xray-btn")!.classList.contains("active")).toBe(true);

      scene.events.emit("actionFailed", { code: "NO_DEPOSIT" });
      expect(paletteEl.querySelector(".palette-feedback")!.textContent).toBe("鉱脈がありません");
    });
  });
});
