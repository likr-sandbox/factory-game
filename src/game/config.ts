// Phaser game configuration
import * as Phaser from "phaser";
import { FactoryScene } from "./FactoryScene";

/**
 * Detect headless/software WebGL environments (e.g. SwiftShader/llvmpipe) where
 * Chromium's compositor performs slow GPU->CPU ReadPixels on WebGL backbuffers.
 * Returns false in non-browser/test environments or when hardware WebGL is available.
 */
export function isSoftwareWebGL(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  try {
    const canvas = document.createElement("canvas");
    if (typeof canvas.getContext !== "function") {
      return false;
    }
    const baseGl =
      (canvas.getContext("webgl") as WebGLRenderingContext | null) ||
      (canvas.getContext("experimental-webgl") as WebGLRenderingContext | null);
    if (!baseGl || typeof baseGl.getExtension !== "function") {
      // Non-browser stub or no WebGL support at all: let Phaser.AUTO handle it normally
      return false;
    }
    const dbg = baseGl.getExtension("WEBGL_debug_renderer_info");
    if (dbg && typeof baseGl.getParameter === "function") {
      const renderer = String(baseGl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? "");
      if (/SwiftShader|llvmpipe|Software/i.test(renderer)) {
        return true;
      }
    }
    // Also detect software WebGL via failIfMajorPerformanceCaveat on a fresh canvas
    const probeCanvas = document.createElement("canvas");
    const hwGl =
      typeof probeCanvas.getContext === "function"
        ? (probeCanvas.getContext("webgl", {
            failIfMajorPerformanceCaveat: true,
          }) as WebGLRenderingContext | null)
        : null;
    if (!hwGl) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Create Phaser game configuration
 * @param parent - Parent container element or ID (defaults to "game-container")
 * @param sceneInstance - Optional scene instance to use instead of FactoryScene class
 * @returns Phaser GameConfig object
 */
export function createPhaserConfig(
  parent?: string | HTMLElement,
  sceneInstance?: FactoryScene
): Phaser.Types.Core.GameConfig {
  // Safely get window dimensions with fallbacks for non-browser environments
  const width = typeof window !== "undefined" ? window.innerWidth : 800;
  const height = typeof window !== "undefined" ? window.innerHeight : 600;
  const hasCanvasConst = Object.keys(Phaser).includes("CANVAS");
  const rendererType =
    hasCanvasConst && isSoftwareWebGL() && typeof Phaser.CANVAS === "number"
      ? Phaser.CANVAS
      : Phaser.AUTO;

  const config: Phaser.Types.Core.GameConfig = {
    type: rendererType,
    parent: parent ?? "game-container",
    width,
    height,
    pixelArt: true,
    roundPixels: true,
    antialias: false,
    disableContextMenu: true,
    backgroundColor: "#141923",
    scene: sceneInstance ?? [FactoryScene],
    render: {
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    },
  };

  return config;
}
