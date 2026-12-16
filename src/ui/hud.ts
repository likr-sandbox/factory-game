// HUD UI for Japanese slim top bar with collapsible Tech Tree and Seed popovers
// Pure TypeScript - DOM elements via container.ownerDocument only

import type { WorldState, MaterialId, EndgameRank, EndlessTechId } from "../sim/types";
import { getFactorySummary } from "../sim/query";
import {
  getTutorialProgress,
  getMissingPrerequisites,
  getMissingDeliveries,
  getEndlessResearchLevel,
  getEndlessResearchCost,
  type TechId,
} from "../sim/progression";
import { QUEST_DURATION_TICKS, getActiveQuests, getQuestProgress } from "../sim/quests";
import { MATERIAL_CATALOG, TECH_CATALOG } from "../sim/catalog";
import { TICKS_PER_MINUTE } from "../sim/constants";

export interface HudOptions {
  onSpeedChange?: (speed: number) => void;
  onPausedToggle?: (paused: boolean) => void;
  onUnlockTech?: (techId: string) => void;
  onResetWorld?: (seed: number) => void;
  onRepairAll?: () => void;
  onToggleXRay?: () => void;
  onToggleMute?: () => void;
  onSaveNow?: () => void;
  onExportSave?: () => void;
  onImportSave?: (json: string) => void;
}

export interface HudHandle {
  update(world: WorldState): void;
  destroy(): void;
  setXRayActive?(active: boolean): void;
  setMuted?(muted: boolean): void;
  setBestSpm?(bestSpm: number): void;
}

const ENDLESS_TECH_ENTRIES: ReadonlyArray<{
  id: EndlessTechId;
  nameJa: string;
  description: string;
}> = [
  { id: "endless_mining", nameJa: "採掘効率強化", description: "採掘速度 +10% / Lv" },
  { id: "endless_crafting", nameJa: "加工速度強化", description: "加工速度 +10% / Lv" },
];

function formatRankLabel(rank: EndgameRank): string {
  switch (rank) {
    case "gold":
      return "Gold";
    case "silver":
      return "Silver";
    case "bronze":
      return "Bronze";
    default:
      return "—";
  }
}

const SPEEDS = [0, 1, 2, 4] as const;
type SpeedValue = (typeof SPEEDS)[number];

let speedToClass: Record<SpeedValue, string> = {
  0: "speed-0",
  1: "speed-1",
  2: "speed-2",
  4: "speed-4",
};

export function mountHud(container: HTMLElement, options: HudOptions = {}): HudHandle {
  const doc = container.ownerDocument;
  if (!doc) {
    throw new Error("Container must have an ownerDocument");
  }

  // Create HUD container
  const hudEl = doc.createElement("div");
  hudEl.className = "hud-bar";
  hudEl.style.cssText = "display:flex;flex-wrap:nowrap;align-items:center;gap:8px;width:100%;height:100%";

  // SPM / IPM display
  const spmEl = doc.createElement("span");
  spmEl.className = "hud-item spm-display";
  spmEl.textContent = "IPM:-- SPM:--";

  // Speed controls
  const speedControlsEl = doc.createElement("span");
  speedControlsEl.className = "hud-item speed-controls";

  const pauseBtn = doc.createElement("button");
  pauseBtn.className = "speed-btn";
  pauseBtn.textContent = "一時停止";
  pauseBtn.addEventListener("click", () => {
    options.onPausedToggle?.(true);
    setActiveSpeedButton(speedControlsEl, 0);
    options.onSpeedChange?.(0);
  });

  const speed1Btn = doc.createElement("button");
  speed1Btn.className = "speed-btn";
  speed1Btn.textContent = "1x";
  speed1Btn.addEventListener("click", () => {
    options.onPausedToggle?.(false);
    setActiveSpeedButton(speedControlsEl, 1);
    options.onSpeedChange?.(1);
  });

  const speed2Btn = doc.createElement("button");
  speed2Btn.className = "speed-btn";
  speed2Btn.textContent = "2x";
  speed2Btn.addEventListener("click", () => {
    options.onPausedToggle?.(false);
    setActiveSpeedButton(speedControlsEl, 2);
    options.onSpeedChange?.(2);
  });

  const speed4Btn = doc.createElement("button");
  speed4Btn.className = "speed-btn";
  speed4Btn.textContent = "4x";
  speed4Btn.addEventListener("click", () => {
    options.onPausedToggle?.(false);
    setActiveSpeedButton(speedControlsEl, 4);
    options.onSpeedChange?.(4);
  });

  speedControlsEl.appendChild(pauseBtn);
  speedControlsEl.appendChild(speed1Btn);
  speedControlsEl.appendChild(speed2Btn);
  speedControlsEl.appendChild(speed4Btn);

  // Initialize 1x button as active (default speed)
  speed1Btn.classList.add("active");

  // Active/Faulted building counts
  const countEl = doc.createElement("span");
  countEl.className = "hud-item building-counts";
  countEl.textContent = "稼働/故障：0 / 0";

  // Research points display
  const rpEl = doc.createElement("span");
  rpEl.className = "hud-item research-points";
  rpEl.textContent = "RP:0";

  // Tutorial progress display
  const tutorialEl = doc.createElement("span");
  tutorialEl.className = "hud-item tutorial-display";
  tutorialEl.textContent = "チュートリアル：未開始";

  // Quests display
  const questsEl = doc.createElement("span");
  questsEl.className = "hud-item quests-display";
  questsEl.textContent = "クエスト：なし";

  // Tech toggle button
  const techToggleBtn = doc.createElement("button");
  techToggleBtn.className = "tech-toggle-btn";
  techToggleBtn.textContent = "研究";
  techToggleBtn.setAttribute("aria-expanded", "false");
  techToggleBtn.title = "研究ツリーを開く";

  // Tech badge for unlockable count
  const techBadge = doc.createElement("span");
  techBadge.className = "tech-badge";
  techBadge.style.display = "none";
  techBadge.textContent = "0";

  techToggleBtn.appendChild(techBadge);

  // Tech drawer (popover)
  const techDrawerEl = doc.createElement("div");
  techDrawerEl.className = "tech-drawer hud-popover";
  techDrawerEl.style.display = "none";
  techDrawerEl.setAttribute("aria-hidden", "true");

  // Seed toggle button
  const seedToggleBtn = doc.createElement("button");
  seedToggleBtn.className = "seed-toggle-btn";
  seedToggleBtn.textContent = "シード";
  seedToggleBtn.title = "シードリセット";

  // Seed popover
  const seedPopoverEl = doc.createElement("div");
  seedPopoverEl.className = "seed-popover hud-popover";
  seedPopoverEl.style.display = "none";
  seedPopoverEl.setAttribute("aria-hidden", "true");

  const seedInput = doc.createElement("input");
  seedInput.type = "number";
  seedInput.className = "seed-input";
  seedInput.placeholder = "シード値";

  const resetBtn = doc.createElement("button");
  resetBtn.className = "reset-btn";
  resetBtn.textContent = "リセット";
  resetBtn.addEventListener("click", () => {
    const seedVal = parseInt(seedInput.value, 10);
    if (!isNaN(seedVal)) {
      options.onResetWorld?.(seedVal);
    }
  });

  const randomBtn = doc.createElement("button");
  randomBtn.className = "random-btn";
  randomBtn.textContent = "ランダム";
  randomBtn.addEventListener("click", () => {
    const randomSeed = Math.floor(Math.random() * 2147483647);
    seedInput.value = String(randomSeed);
    options.onResetWorld?.(randomSeed);
  });

  seedPopoverEl.appendChild(seedInput);
  seedPopoverEl.appendChild(resetBtn);
  seedPopoverEl.appendChild(randomBtn);

  // Info toggle button (mobile)
  const infoToggleBtn = doc.createElement("button");
  infoToggleBtn.className = "info-toggle-btn";
  infoToggleBtn.textContent = "情報";
  infoToggleBtn.title = "情報ドロワーを開く";
  infoToggleBtn.setAttribute("aria-expanded", "false");

  // Info drawer with sections
  const infoDrawerEl = doc.createElement("div");
  infoDrawerEl.className = "info-drawer hud-popover";
  infoDrawerEl.style.display = "none";
  infoDrawerEl.setAttribute("aria-hidden", "true");

  // Close button for info drawer
  const infoCloseBtn = doc.createElement("button");
  infoCloseBtn.className = "info-close-btn";
  infoCloseBtn.textContent = "×";
  infoCloseBtn.title = "閉じる";
  infoCloseBtn.addEventListener("click", () => {
    isInfoDrawerOpen = false;
    infoDrawerEl.style.display = "none";
    infoDrawerEl.setAttribute("aria-hidden", "true");
    infoToggleBtn.setAttribute("aria-expanded", "false");
    infoToggleBtn.classList?.remove?.("active");
  });

  // Info content sections
  const infoContentTutorial = doc.createElement("div");
  infoContentTutorial.className = "info-section info-content-tutorial";
  infoContentTutorial.textContent = "チュートリアル：未開始";

  const infoContentTech = doc.createElement("div");
  infoContentTech.className = "info-section info-content-tech";
  infoContentTech.textContent = "研究：なし";

  const infoContentQuests = doc.createElement("div");
  infoContentQuests.className = "info-section info-content-quests";
  infoContentQuests.textContent = "クエスト：なし";

  const infoContentBuildings = doc.createElement("div");
  infoContentBuildings.className = "info-section info-content-buildings";
  infoContentBuildings.textContent = "稼働/故障：0 / 0";

  const infoContentPower = doc.createElement("div");
  infoContentPower.className = "info-section info-content-power";
  infoContentPower.textContent = "電力：0kW / 0kW (100%)";

  const infoContentStockpile = doc.createElement("div");
  infoContentStockpile.className = "info-section info-content-stockpile";
  infoContentStockpile.textContent = "資材 鉄板:0 銅板:0 歯車:0 銅線:0";

  infoDrawerEl.appendChild(infoCloseBtn);
  infoDrawerEl.appendChild(infoContentTutorial);
  infoDrawerEl.appendChild(infoContentTech);
  infoDrawerEl.appendChild(infoContentQuests);
  infoDrawerEl.appendChild(infoContentBuildings);
  infoDrawerEl.appendChild(infoContentPower);
  infoDrawerEl.appendChild(infoContentStockpile);

  // Bulk repair button (compact, shown only when there are faulted buildings)
  const repairAllBtn = doc.createElement("button");
  repairAllBtn.className = "repair-all-btn";
  repairAllBtn.textContent = "一括修理";
  repairAllBtn.title = "故障した施設をすべて修理";
  repairAllBtn.style.display = "none";
  repairAllBtn.addEventListener("click", () => {
    options.onRepairAll?.();
  });

  // Endgame Rank display
  const rankEl = doc.createElement("span");
  rankEl.className = "hud-item rank-display";
  rankEl.textContent = "ランク:—";
  rankEl.setAttribute("data-rank", "none");

  // Power display
  const powerEl = doc.createElement("span");
  powerEl.className = "hud-item power-display";
  powerEl.textContent = "電力:0kW / 0kW (100%)";
  powerEl.setAttribute("data-power-warning", "false");

  // Stockpile display
  const stockpileEl = doc.createElement("span");
  stockpileEl.className = "hud-item stockpile-display";
  stockpileEl.textContent = "資材 鉄板:0 銅板:0 歯車:0 銅線:0";

  // X-Ray toggle button
  let isXRayActive = false;
  const xrayBtn = doc.createElement("button");
  xrayBtn.className = "xray-btn";
  xrayBtn.textContent = "X-Ray [V]";
  xrayBtn.title = "建物透過表示を切替 (V)";
  xrayBtn.setAttribute("aria-pressed", "false");
  xrayBtn.setAttribute("data-active", "false");
  xrayBtn.addEventListener("click", () => {
    applyXRayActive(!isXRayActive);
    options.onToggleXRay?.();
  });

  // Mute toggle button
  let isMutedState = false;
  const muteBtn = doc.createElement("button");
  muteBtn.className = "mute-btn";
  muteBtn.textContent = "音声";
  muteBtn.title = "効果音ミュート切替";
  muteBtn.setAttribute("aria-pressed", "false");
  muteBtn.setAttribute("data-muted", "false");
  muteBtn.addEventListener("click", () => {
    applyMutedState(!isMutedState);
    options.onToggleMute?.();
  });

  // Save toggle button & popover
  const saveToggleBtn = doc.createElement("button");
  saveToggleBtn.className = "save-toggle-btn";
  saveToggleBtn.textContent = "セーブ";
  saveToggleBtn.title = "セーブ・JSON 入出力";
  saveToggleBtn.setAttribute("aria-expanded", "false");

  const savePopoverEl = doc.createElement("div");
  savePopoverEl.className = "save-popover hud-popover";
  savePopoverEl.style.display = "none";
  savePopoverEl.setAttribute("aria-hidden", "true");

  const saveCloseBtn = doc.createElement("button");
  saveCloseBtn.className = "save-close-btn";
  saveCloseBtn.textContent = "×";
  saveCloseBtn.title = "閉じる";
  saveCloseBtn.setAttribute("aria-label", "閉じる");
  saveCloseBtn.addEventListener("click", () => {
    closeSavePopover();
  });

  const bestSpmEl = doc.createElement("div");
  bestSpmEl.className = "best-spm-display";
  bestSpmEl.textContent = "このシード最高 SPM: 0";

  const saveNowBtn = doc.createElement("button");
  saveNowBtn.className = "save-now-btn";
  saveNowBtn.textContent = "手動セーブ";
  saveNowBtn.title = "現在の工場をブラウザに保存";
  saveNowBtn.addEventListener("click", () => {
    options.onSaveNow?.();
  });

  const saveExportBtn = doc.createElement("button");
  saveExportBtn.className = "save-export-btn";
  saveExportBtn.textContent = "JSON 書き出し";
  saveExportBtn.title = "セーブデータを JSON ファイルとして保存";
  saveExportBtn.addEventListener("click", () => {
    options.onExportSave?.();
  });

  const saveFileInput = doc.createElement("input");
  saveFileInput.type = "file";
  saveFileInput.accept = ".json,application/json";
  saveFileInput.className = "save-file-input";
  saveFileInput.style.display = "none";
  saveFileInput.addEventListener("change", () => {
    const file = saveFileInput.files?.[0];
    if (!file) {
      saveFileInput.value = "";
      return;
    }
    if (typeof file.text === "function") {
      const textPromise = file.text();
      saveFileInput.value = "";
      void textPromise.then(
        (json) => {
          options.onImportSave?.(json);
        },
        () => {
          // ignore file read errors
        }
      );
    } else if (typeof FileReader !== "undefined") {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          options.onImportSave?.(reader.result);
        }
      };
      reader.readAsText(file);
      saveFileInput.value = "";
    } else {
      saveFileInput.value = "";
    }
  });

  const saveImportBtn = doc.createElement("button");
  saveImportBtn.className = "save-import-btn";
  saveImportBtn.textContent = "JSON 読み込み";
  saveImportBtn.title = "JSON ファイルからセーブデータを読み込み";
  saveImportBtn.addEventListener("click", () => {
    saveFileInput.click?.();
  });

  savePopoverEl.appendChild(saveCloseBtn);
  savePopoverEl.appendChild(bestSpmEl);
  savePopoverEl.appendChild(saveNowBtn);
  savePopoverEl.appendChild(saveExportBtn);
  savePopoverEl.appendChild(saveImportBtn);
  savePopoverEl.appendChild(saveFileInput);

  // Append to HUD bar (maintain existing order for first 10 items, then append new readouts/toggles)
  hudEl.appendChild(spmEl);
  hudEl.appendChild(speedControlsEl);
  hudEl.appendChild(countEl);
  hudEl.appendChild(rpEl);
  hudEl.appendChild(tutorialEl);
  hudEl.appendChild(questsEl);
  hudEl.appendChild(techToggleBtn);
  hudEl.appendChild(seedToggleBtn);
  hudEl.appendChild(infoToggleBtn);
  hudEl.appendChild(repairAllBtn);
  hudEl.appendChild(rankEl);
  hudEl.appendChild(powerEl);
  hudEl.appendChild(stockpileEl);
  hudEl.appendChild(xrayBtn);
  hudEl.appendChild(muteBtn);
  hudEl.appendChild(saveToggleBtn);

  container.appendChild(hudEl);

  // Initialize tech buttons for all TECH_CATALOG entries (one-time generation)
  const techButtonMap: Record<string, { btn: HTMLButtonElement }> = {};
  for (const [techId, tech] of Object.entries(TECH_CATALOG)) {
    const btn = doc.createElement("button");
    btn.className = "tech-btn";
    btn.setAttribute("data-tech-id", techId);
    btn.textContent = `${tech.nameJa} (アンロック)`;
    btn.title = `${tech.nameJa} - RP コスト：${tech.cost}`;
    btn.addEventListener("click", () => {
      options.onUnlockTech?.(techId as keyof typeof TECH_CATALOG);
    });
    techButtonMap[techId] = { btn };
    techDrawerEl.appendChild(btn);
  }

  // Initialize endless research buttons (one-time generation, appended after base techs)
  const endlessButtonMap: Record<EndlessTechId, { btn: HTMLButtonElement; meta: typeof ENDLESS_TECH_ENTRIES[number] }> = {} as Record<EndlessTechId, { btn: HTMLButtonElement; meta: typeof ENDLESS_TECH_ENTRIES[number] }>;
  for (const entry of ENDLESS_TECH_ENTRIES) {
    const btn = doc.createElement("button");
    btn.className = "tech-btn endless-tech-btn";
    btn.setAttribute("data-tech-id", entry.id);
    btn.textContent = `${entry.nameJa} Lv.0`;
    btn.title = `${entry.nameJa} - ${entry.description}`;
    btn.addEventListener("click", () => {
      options.onUnlockTech?.(entry.id);
    });
    endlessButtonMap[entry.id] = { btn, meta: entry };
    techDrawerEl.appendChild(btn);
  }

  // Add close button to tech drawer
  const techCloseBtn = doc.createElement("button");
  techCloseBtn.className = "tech-close-btn";
  techCloseBtn.textContent = "×";
  techCloseBtn.title = "閉じる";
  techCloseBtn.addEventListener("click", () => {
    isTechDrawerOpen = false;
    techDrawerEl.style.display = "none";
    techDrawerEl.setAttribute("aria-hidden", "true");
    techToggleBtn.setAttribute("aria-expanded", "false");
    techToggleBtn.classList?.remove?.("active");
  });
  techDrawerEl.appendChild(techCloseBtn);

  // Append popovers to container (absolute positioned)
  container.appendChild(techDrawerEl);
  container.appendChild(seedPopoverEl);
  container.appendChild(infoDrawerEl);
  container.appendChild(savePopoverEl);

  let currentSpeed: SpeedValue = 1;
  let isTechDrawerOpen = false;
  let isSeedPopoverOpen = false;
  let isInfoDrawerOpen = false;
  let isSavePopoverOpen = false;

  function closeTechDrawer(): void {
    isTechDrawerOpen = false;
    techDrawerEl.style.display = "none";
    techDrawerEl.setAttribute("aria-hidden", "true");
    techToggleBtn.setAttribute("aria-expanded", "false");
    techToggleBtn.classList?.remove?.("active");
  }

  function closeSeedPopover(): void {
    isSeedPopoverOpen = false;
    seedPopoverEl.style.display = "none";
    seedPopoverEl.setAttribute("aria-hidden", "true");
    seedToggleBtn.classList?.remove?.("active");
  }

  function closeInfoDrawer(): void {
    isInfoDrawerOpen = false;
    infoDrawerEl.style.display = "none";
    infoDrawerEl.setAttribute("aria-hidden", "true");
    infoToggleBtn.setAttribute("aria-expanded", "false");
    infoToggleBtn.classList?.remove?.("active");
  }

  function closeSavePopover(): void {
    isSavePopoverOpen = false;
    savePopoverEl.style.display = "none";
    savePopoverEl.setAttribute("aria-hidden", "true");
    saveToggleBtn.setAttribute("aria-expanded", "false");
    saveToggleBtn.classList?.remove?.("active");
  }

  function applyXRayActive(active: boolean): void {
    isXRayActive = active;
    xrayBtn.setAttribute("aria-pressed", active ? "true" : "false");
    xrayBtn.setAttribute("data-active", active ? "true" : "false");
    if (active) {
      xrayBtn.classList?.add?.("active");
    } else {
      xrayBtn.classList?.remove?.("active");
    }
  }

  function applyMutedState(muted: boolean): void {
    isMutedState = muted;
    muteBtn.textContent = muted ? "ミュート" : "音声";
    muteBtn.setAttribute("aria-pressed", muted ? "true" : "false");
    muteBtn.setAttribute("data-muted", muted ? "true" : "false");
    if (muted) {
      muteBtn.classList?.add?.("active");
    } else {
      muteBtn.classList?.remove?.("active");
    }
  }

  function setActiveSpeedButton(parent: HTMLElement, speed: SpeedValue): void {
    const buttons = parent.querySelectorAll?.(".speed-btn") ?? [];
    buttons.forEach((btn, idx) => {
      const btnEl = btn as HTMLElement;
      btnEl.classList?.remove?.("active");
      if (SPEEDS[idx] === speed) {
        btnEl.classList?.add?.("active");
      }
    });
  }

  function countUnlockableTechs(world: WorldState): number {
    const unlockedTechs = new Set(world.unlockedTechs || []);
    let count = 0;
    // Exclude endless repeatable techs so badge does not stay lit whenever RP >= 300
    for (const [techId, tech] of Object.entries(TECH_CATALOG)) {
      if (!unlockedTechs.has(techId) && (world.researchPoints ?? 0) >= tech.cost) {
        // Check prerequisites and delivery gates - only count if all are met
        const missingPrereqs = getMissingPrerequisites(world, techId as TechId);
        const missingDeliveries = getMissingDeliveries(world, techId as TechId);
        if (missingPrereqs.length === 0 && missingDeliveries.length === 0) {
          count++;
        }
      }
    }
    return count;
  }

  // Outside click handler for closing popovers
  function handleOutsideClick(event: MouseEvent): void {
    const target = event.target as Node;

    // Close tech drawer if clicked outside
    if (isTechDrawerOpen && target !== techDrawerEl && !techDrawerEl.contains?.(target) && target !== techToggleBtn && !techToggleBtn.contains?.(target)) {
      closeTechDrawer();
    }

    // Close seed popover if clicked outside
    if (isSeedPopoverOpen && target !== seedPopoverEl && !seedPopoverEl.contains?.(target) && target !== seedToggleBtn && !seedToggleBtn.contains?.(target)) {
      closeSeedPopover();
    }

    // Close info drawer if clicked outside
    if (isInfoDrawerOpen && target !== infoDrawerEl && !infoDrawerEl.contains?.(target) && target !== infoToggleBtn && !infoToggleBtn.contains?.(target)) {
      closeInfoDrawer();
    }

    // Close save popover if clicked outside
    if (isSavePopoverOpen && target !== savePopoverEl && !savePopoverEl.contains?.(target) && target !== saveToggleBtn && !saveToggleBtn.contains?.(target)) {
      closeSavePopover();
    }
  }

  // Attach outside click listener
  doc.addEventListener?.("click", handleOutsideClick);

  // Toggle handlers
  techToggleBtn.addEventListener("click", () => {
    isTechDrawerOpen = !isTechDrawerOpen;
    techDrawerEl.style.display = isTechDrawerOpen ? "" : "none";
    techDrawerEl.setAttribute("aria-hidden", isTechDrawerOpen ? "false" : "true");
    techToggleBtn.setAttribute("aria-expanded", isTechDrawerOpen ? "true" : "false");

    // Close other popovers if open
    if (isSeedPopoverOpen) closeSeedPopover();
    if (isInfoDrawerOpen) closeInfoDrawer();
    if (isSavePopoverOpen) closeSavePopover();

    if (isTechDrawerOpen) {
      techToggleBtn.classList?.add?.("active");
    } else {
      techToggleBtn.classList?.remove?.("active");
    }
  });

  seedToggleBtn.addEventListener("click", () => {
    isSeedPopoverOpen = !isSeedPopoverOpen;
    seedPopoverEl.style.display = isSeedPopoverOpen ? "" : "none";
    seedPopoverEl.setAttribute("aria-hidden", isSeedPopoverOpen ? "false" : "true");

    // Close other popovers if open
    if (isTechDrawerOpen) closeTechDrawer();
    if (isInfoDrawerOpen) closeInfoDrawer();
    if (isSavePopoverOpen) closeSavePopover();

    if (isSeedPopoverOpen) {
      seedToggleBtn.classList?.add?.("active");
    } else {
      seedToggleBtn.classList?.remove?.("active");
    }
  });

  infoToggleBtn.addEventListener("click", () => {
    isInfoDrawerOpen = !isInfoDrawerOpen;
    infoDrawerEl.style.display = isInfoDrawerOpen ? "" : "none";
    infoDrawerEl.setAttribute("aria-hidden", isInfoDrawerOpen ? "false" : "true");
    infoToggleBtn.setAttribute("aria-expanded", isInfoDrawerOpen ? "true" : "false");

    // Close other popovers if open
    if (isTechDrawerOpen) closeTechDrawer();
    if (isSeedPopoverOpen) closeSeedPopover();
    if (isSavePopoverOpen) closeSavePopover();

    if (isInfoDrawerOpen) {
      infoToggleBtn.classList?.add?.("active");
    } else {
      infoToggleBtn.classList?.remove?.("active");
    }
  });

  saveToggleBtn.addEventListener("click", () => {
    isSavePopoverOpen = !isSavePopoverOpen;
    savePopoverEl.style.display = isSavePopoverOpen ? "" : "none";
    savePopoverEl.setAttribute("aria-hidden", isSavePopoverOpen ? "false" : "true");
    saveToggleBtn.setAttribute("aria-expanded", isSavePopoverOpen ? "true" : "false");

    // Close other popovers if open
    if (isTechDrawerOpen) closeTechDrawer();
    if (isSeedPopoverOpen) closeSeedPopover();
    if (isInfoDrawerOpen) closeInfoDrawer();

    if (isSavePopoverOpen) {
      saveToggleBtn.classList?.add?.("active");
    } else {
      saveToggleBtn.classList?.remove?.("active");
    }
  });

  return {
    setXRayActive(active: boolean): void {
      applyXRayActive(active);
    },

    setMuted(muted: boolean): void {
      applyMutedState(muted);
    },

    setBestSpm(bestSpm: number): void {
      const normalized = Number.isFinite(bestSpm) ? Math.max(0, Math.round(bestSpm * 10) / 10) : 0;
      const text = `このシード最高 SPM: ${normalized}`;
      bestSpmEl.textContent = text;
      rankEl.title = text;
    },

    update(world: WorldState): void {
      const summary = getFactorySummary(world);

      // Update IPM / SPM & Rank
      spmEl.textContent = `IPM:${summary.totalIpm} SPM:${summary.spm}`;
      rankEl.textContent = `ランク:${formatRankLabel(summary.endgameRank)}`;
      rankEl.setAttribute("data-rank", summary.endgameRank);

      // Update Power display
      const { supplyKw, demandKw, powerRatio } = summary.power;
      const powerPct = Math.round(powerRatio * 100);
      const isPowerWarning = powerRatio < 1;
      powerEl.textContent = `電力:${supplyKw}kW / ${demandKw}kW (${powerPct}%)`;
      powerEl.title = `電力供給 ${supplyKw}kW / 需要 ${demandKw}kW (${powerPct}%)`;
      powerEl.setAttribute("data-power-warning", isPowerWarning ? "true" : "false");
      if (isPowerWarning) {
        powerEl.classList?.add?.("warning");
      } else {
        powerEl.classList?.remove?.("warning");
      }
      infoContentPower.textContent = `電力：${supplyKw}kW / ${demandKw}kW (${powerPct}%)`;

      // Update Stockpile display
      const sp = summary.stockpile ?? {};
      const stockpileText = `資材 鉄板:${sp.iron_plate ?? 0} 銅板:${sp.copper_plate ?? 0} 歯車:${sp.iron_gear ?? 0} 銅線:${sp.copper_wire ?? 0}`;
      stockpileEl.textContent = stockpileText;
      infoContentStockpile.textContent = stockpileText;

      // Update building counts
      countEl.textContent = `稼働/故障：${summary.activeCount} / ${summary.faultedCount}`;

      // Show bulk repair button only when there are faulted buildings
      if (summary.faultedCount > 0) {
        repairAllBtn.style.display = "";
        repairAllBtn.textContent = `一括修理 (${summary.faultedCount})`;
      } else {
        repairAllBtn.style.display = "none";
      }

      // Update info drawer buildings section (direct reference)
      infoContentBuildings.textContent = `稼働/故障：${summary.activeCount} / ${summary.faultedCount}`;

      // Update research points
      rpEl.textContent = `RP:${summary.researchPoints}`;

      // Update tutorial progress
      const tutorialProg = getTutorialProgress(world);
      if (tutorialProg.phase === 0) {
        tutorialEl.textContent = "チュートリアル：未開始";
      } else {
        const phaseLabel = `Phase ${tutorialProg.phase}`;
        if (tutorialProg.currentStep) {
          tutorialEl.textContent = `チュートリアル：${phaseLabel} - ${tutorialProg.currentStep.titleJa}`;
        } else if (tutorialProg.isComplete) {
          tutorialEl.textContent = `チュートリアル：${phaseLabel} 完了`;
        } else {
          tutorialEl.textContent = `チュートリアル：${phaseLabel}`;
        }
      }

      // Update info drawer tutorial section (direct reference)
      if (tutorialProg.phase === 0) {
        infoContentTutorial.textContent = "チュートリアル：未開始";
      } else {
        const phaseLabel = `Phase ${tutorialProg.phase}`;
        if (tutorialProg.currentStep) {
          infoContentTutorial.textContent = `チュートリアル：${phaseLabel} - ${tutorialProg.currentStep.titleJa}`;
        } else if (tutorialProg.isComplete) {
          infoContentTutorial.textContent = `チュートリアル：${phaseLabel} 完了`;
        } else {
          infoContentTutorial.textContent = `チュートリアル：${phaseLabel}`;
        }
      }

      // Update tech tree buttons non-destructively (keep accessible even after all 8 base techs unlock for endless research)
      const unlockedTechs = new Set(world.unlockedTechs || []);
      techToggleBtn.style.display = "";

      const updateTechBtn = (techId: string) => {
        const entry = techButtonMap[techId];
        if (!entry) return;
        const { btn } = entry;
        const tech = TECH_CATALOG[techId];
        if (!tech) return;
        const cost = tech.cost;

        const missingPrereqs = getMissingPrerequisites(world, techId as TechId);
        const missingDeliveries = getMissingDeliveries(world, techId as TechId);

        if (unlockedTechs.has(techId)) {
          btn.disabled = true;
          btn.style.display = "none";
        } else if (missingPrereqs.length > 0) {
          btn.disabled = true;
          btn.style.display = "";
          const prereqLabels = missingPrereqs.map(p => TECH_CATALOG[p]?.nameJa ?? p).join(", ");
          btn.textContent = `${tech.nameJa} (要:${prereqLabels})`;
          btn.title = `${tech.nameJa} - 前提技術：${prereqLabels}（未解放）`;
        } else if (missingDeliveries.length > 0) {
          btn.disabled = true;
          btn.style.display = "";
          const deliveryLabels = missingDeliveries
            .map(d => `${MATERIAL_CATALOG[d.material]?.nameJa ?? d.material} ${d.delivered}/${d.required}`)
            .join(", ");
          btn.textContent = `${tech.nameJa} (要納品:${deliveryLabels})`;
          btn.title = `${tech.nameJa} - 納品条件未達成：${deliveryLabels}`;
        } else if ((world.researchPoints ?? 0) < cost) {
          btn.disabled = true;
          btn.style.display = "";
          btn.textContent = `${tech.nameJa} (${cost}RP - 不足)`;
          btn.title = `${tech.nameJa} - RP コスト：${cost}（現在：${world.researchPoints ?? 0}）`;
        } else {
          btn.disabled = false;
          btn.style.display = "";
          btn.textContent = `${tech.nameJa} (${cost}RP)`;
          btn.title = `${tech.nameJa} - RP コスト：${cost}`;
        }
      };

      for (const techId of Object.keys(TECH_CATALOG)) {
        updateTechBtn(techId);
      }

      // Update endless research buttons
      for (const entry of ENDLESS_TECH_ENTRIES) {
        const mapped = endlessButtonMap[entry.id];
        if (!mapped) continue;
        const { btn } = mapped;
        const level = getEndlessResearchLevel(world, entry.id);
        const cost = getEndlessResearchCost(world, entry.id);
        const missingPrereqs = getMissingPrerequisites(world, entry.id);

        btn.style.display = "";
        btn.setAttribute("data-level", String(level));
        if (missingPrereqs.length > 0) {
          btn.disabled = true;
          const prereqLabels = missingPrereqs.map(p => TECH_CATALOG[p]?.nameJa ?? p).join(", ");
          btn.textContent = `${entry.nameJa} Lv.${level} (要:${prereqLabels})`;
          btn.title = `${entry.nameJa} Lv.${level} - 前提技術：${prereqLabels}（未解放）`;
        } else if ((world.researchPoints ?? 0) < cost) {
          btn.disabled = true;
          btn.textContent = `${entry.nameJa} Lv.${level} (${cost}RP - 不足)`;
          btn.title = `${entry.nameJa} Lv.${level} → Lv.${level + 1} - RP コスト：${cost}（現在：${world.researchPoints ?? 0}）`;
        } else {
          btn.disabled = false;
          btn.textContent = `${entry.nameJa} Lv.${level} (${cost}RP)`;
          btn.title = `${entry.nameJa} Lv.${level} → Lv.${level + 1} - RP コスト：${cost}`;
        }
      }

      // Update unlockable badge (base techs only, excluding endless research)
      const unlockableCount = countUnlockableTechs(world);
      if (unlockableCount > 0) {
        techBadge.textContent = String(unlockableCount);
        techBadge.style.display = "";
        techToggleBtn.classList?.add?.("has-unlockable");
      } else {
        techBadge.style.display = "none";
        techToggleBtn.classList?.remove?.("has-unlockable");
      }

      // Update info drawer tech section (direct reference)
      const unlockedCount = unlockedTechs.size;
      const totalTechs = Object.keys(TECH_CATALOG).length;
      if (unlockedCount === 0) {
        infoContentTech.textContent = "研究：未開始";
      } else if (unlockedCount === totalTechs) {
        infoContentTech.textContent = "研究：全解放";
      } else {
        infoContentTech.textContent = `研究：${unlockedCount}/${totalTechs}`;
      }

      // Update active quests with material names from MATERIAL_CATALOG
      const activeQuests = getActiveQuests(world);
      if (activeQuests.length === 0) {
        questsEl.textContent = "クエスト：なし";
      } else {
        const questLabels: string[] = [];
        for (const quest of activeQuests) {
          const progress = getQuestProgress(quest);
          const parts: string[] = [];
          for (const [material, prog] of Object.entries(progress)) {
            const matEntry = MATERIAL_CATALOG[material as MaterialId];
            const matName = matEntry ? matEntry.nameJa : material;
            parts.push(`${matName} ${prog.current}/${prog.target}`);
          }
          const remainingTicks = Math.max(0, QUEST_DURATION_TICKS - (world.tick - quest.startedAtTick));
          questLabels.push(`[${parts.join(", ")} 残り${Math.ceil(remainingTicks / TICKS_PER_MINUTE)}分]`);
        }
        questsEl.textContent = `クエスト：${questLabels.join(", ")}`;
      }

      // Update info drawer quests section (direct reference)
      if (activeQuests.length === 0) {
        infoContentQuests.textContent = "クエスト：なし";
      } else {
        const questLabels: string[] = [];
        for (const quest of activeQuests) {
          const progress = getQuestProgress(quest);
          const parts: string[] = [];
          for (const [material, prog] of Object.entries(progress)) {
            const matEntry = MATERIAL_CATALOG[material as MaterialId];
            const matName = matEntry ? matEntry.nameJa : material;
            parts.push(`${matName} ${prog.current}/${prog.target}`);
          }
          questLabels.push(parts.join(", "));
        }
        infoContentQuests.textContent = `クエスト：${questLabels.join(", ")}`;
      }
    },

    destroy(): void {
      // Remove outside click listener
      doc.removeEventListener?.("click", handleOutsideClick);
      closeTechDrawer();
      closeSeedPopover();
      closeInfoDrawer();
      closeSavePopover();

      if (hudEl.parentNode === container) {
        container.removeChild(hudEl);
      }
      if (techDrawerEl.parentNode === container) {
        container.removeChild(techDrawerEl);
      }
      if (seedPopoverEl.parentNode === container) {
        container.removeChild(seedPopoverEl);
      }
      if (infoDrawerEl.parentNode === container) {
        container.removeChild(infoDrawerEl);
      }
      if (savePopoverEl.parentNode === container) {
        container.removeChild(savePopoverEl);
      }
    },
  };
}
