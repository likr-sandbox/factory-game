// Collapsible tutorial mission guide card with integrated active delivery quests
// Pure TypeScript - DOM elements via container.ownerDocument only, ZERO Phaser imports

import type { MaterialId, WorldState } from "../sim/types";
import {
  getTutorialProgress,
  getTutorialStepsForPhase,
  type TutorialPhase,
  type TutorialStep,
} from "../sim/progression";
import { MATERIAL_CATALOG } from "../sim/catalog";
import { TICKS_PER_MINUTE } from "../sim/constants";
import { getActiveQuests, getQuestProgress, QUEST_DURATION_TICKS } from "../sim/quests";
import { createMaterialIconCanvas } from "./iconHelpers";

export interface TutorialCardOptions {
  onToggle?: (collapsed: boolean) => void;
  initialCollapsed?: boolean;
}

export interface TutorialCardHandle {
  update(world: WorldState): void;
  destroy(): void;
  setCollapsed(collapsed: boolean): void;
}

interface StepNodeEntry {
  step: TutorialStep;
  li: HTMLElement;
  checkEl: HTMLElement;
  descEl: HTMLElement;
}

const MANUAL_P2_BATCH_DESC = "採掘ドリル 4・溶鉱炉 2・分配機 1 を設置しましょう";

function isWebMcpAvailableOrUsed(world: WorldState, doc?: Document | null): boolean {
  if ((world.webmcpActionCount ?? 0) > 0) return true;
  const nav = (globalThis as { navigator?: { modelContext?: unknown } }).navigator;
  if (nav?.modelContext) return true;
  const docCtx = (doc as unknown as { modelContext?: unknown } | null | undefined)?.modelContext;
  return Boolean(docCtx);
}

function getStepDisplayDescription(
  step: TutorialStep,
  world: WorldState,
  doc?: Document | null
): string {
  if (step.id === "p2_batch_building" && !isWebMcpAvailableOrUsed(world, doc)) {
    return MANUAL_P2_BATCH_DESC;
  }
  return step.descriptionJa;
}

export function mountTutorialCard(
  container: HTMLElement,
  options: TutorialCardOptions = {}
): TutorialCardHandle {
  const doc = container.ownerDocument;
  if (!doc) {
    throw new Error("Container must have an ownerDocument");
  }

  let isCollapsed = Boolean(options.initialCollapsed);
  let renderedPhase: TutorialPhase | null = null;
  let stepNodes: StepNodeEntry[] = [];
  let questRowNodes: HTMLElement[] = [];
  let lastQuestsSignature: string | null = null;

  const cardEl = doc.createElement("div");
  cardEl.className = "tutorial-card";
  cardEl.setAttribute?.("data-phase", "0");
  cardEl.setAttribute?.("data-complete", "false");

  // Header
  const headerEl = doc.createElement("div");
  headerEl.className = "tutorial-card-header";

  const titleGroupEl = doc.createElement("div");
  titleGroupEl.className = "tutorial-card-title-group";

  const titleEl = doc.createElement("span");
  titleEl.className = "tutorial-card-title";
  titleEl.textContent = "ミッション";

  const phaseEl = doc.createElement("span");
  phaseEl.className = "tutorial-card-phase";
  phaseEl.textContent = "未開始";

  const progressEl = doc.createElement("span");
  progressEl.className = "tutorial-card-progress";
  progressEl.textContent = "0/0";

  titleGroupEl.appendChild(titleEl);
  titleGroupEl.appendChild(phaseEl);
  titleGroupEl.appendChild(progressEl);

  const toggleBtn = doc.createElement("button");
  toggleBtn.className = "tutorial-card-toggle";
  toggleBtn.setAttribute?.("type", "button");

  headerEl.appendChild(titleGroupEl);
  headerEl.appendChild(toggleBtn);

  // Body
  const bodyEl = doc.createElement("div");
  bodyEl.className = "tutorial-card-body";

  const descriptionEl = doc.createElement("div");
  descriptionEl.className = "tutorial-card-description";
  descriptionEl.textContent = "チュートリアル未開始";

  const checklistEl = doc.createElement("ul");
  checklistEl.className = "tutorial-card-checklist";

  const completeEl = doc.createElement("div");
  completeEl.className = "tutorial-card-complete";
  if (completeEl.style) {
    completeEl.style.display = "none";
  }
  completeEl.textContent = "全フェーズ完了！自動化ラインをさらに拡張しましょう。";

  // Integrated delivery quests section
  const questsSectionEl = doc.createElement("div");
  questsSectionEl.className = "tutorial-quests-section";
  questsSectionEl.setAttribute?.("data-has-quests", "false");

  const questsHeaderEl = doc.createElement("div");
  questsHeaderEl.className = "tutorial-quests-header";
  questsHeaderEl.textContent = "納品リクエスト";

  const questsEmptyEl = doc.createElement("div");
  questsEmptyEl.className = "tutorial-quests-empty";
  questsEmptyEl.textContent = "現在、納品リクエストはありません";

  const questsListEl = doc.createElement("div");
  questsListEl.className = "tutorial-quests-list";
  if (questsListEl.style) {
    questsListEl.style.display = "none";
  }

  questsSectionEl.appendChild(questsHeaderEl);
  questsSectionEl.appendChild(questsEmptyEl);
  questsSectionEl.appendChild(questsListEl);

  bodyEl.appendChild(descriptionEl);
  bodyEl.appendChild(checklistEl);
  bodyEl.appendChild(completeEl);
  bodyEl.appendChild(questsSectionEl);

  cardEl.appendChild(headerEl);
  cardEl.appendChild(bodyEl);
  container.appendChild(cardEl);

  function applyCollapsedState(): void {
    if (bodyEl.style) {
      bodyEl.style.display = isCollapsed ? "none" : "";
    }
    toggleBtn.textContent = isCollapsed ? "展開" : "折りたたみ";
    toggleBtn.setAttribute?.("aria-expanded", isCollapsed ? "false" : "true");
    cardEl.setAttribute?.("data-collapsed", isCollapsed ? "true" : "false");
    if (isCollapsed) {
      cardEl.classList?.add?.("collapsed");
    } else {
      cardEl.classList?.remove?.("collapsed");
    }
  }

  function rebuildChecklist(phase: TutorialPhase): void {
    for (const entry of stepNodes) {
      if (entry.li.parentNode === checklistEl) {
        checklistEl.removeChild?.(entry.li);
      } else {
        entry.li.remove?.();
      }
    }
    stepNodes = [];
    renderedPhase = phase;

    if (phase === 0) {
      return;
    }

    const steps = getTutorialStepsForPhase(phase);
    for (const step of steps) {
      const li = doc.createElement("li");
      li.className = "tutorial-card-step";
      li.setAttribute?.("data-step-id", step.id);
      li.setAttribute?.("data-completed", "false");

      const checkEl = doc.createElement("span");
      checkEl.className = "tutorial-step-check";
      checkEl.textContent = "○";

      const infoEl = doc.createElement("div");
      infoEl.className = "tutorial-step-info";

      const stepTitleEl = doc.createElement("span");
      stepTitleEl.className = "tutorial-step-title";
      stepTitleEl.textContent = step.titleJa;

      const stepDescEl = doc.createElement("span");
      stepDescEl.className = "tutorial-step-desc";
      stepDescEl.textContent = step.descriptionJa;

      infoEl.appendChild(stepTitleEl);
      infoEl.appendChild(stepDescEl);

      const rewardEl = doc.createElement("span");
      rewardEl.className = "tutorial-step-reward";
      rewardEl.textContent = `+${step.rewardPoints} RP`;

      li.appendChild(checkEl);
      li.appendChild(infoEl);
      li.appendChild(rewardEl);

      checklistEl.appendChild(li);
      stepNodes.push({ step, li, checkEl, descEl: stepDescEl });
    }
  }

  function updateQuestsSection(world: WorldState): void {
    const activeQuests = getActiveQuests(world);
    const items: Array<{
      questId: string;
      material: string;
      current: number;
      target: number;
      remainingMinutes: number;
      rewardPoints: number;
      showReward: boolean;
    }> = [];

    for (const quest of activeQuests) {
      const dynQuest = quest as {
        targets?: Record<string, number>;
        rewardPoints?: number;
      };
      if (!dynQuest.targets) {
        continue;
      }
      const progress = getQuestProgress(quest);
      const remainingTicks = Math.max(
        0,
        QUEST_DURATION_TICKS - (world.tick - quest.startedAtTick)
      );
      const remainingMinutes = Math.ceil(remainingTicks / TICKS_PER_MINUTE);
      const rewardPoints = dynQuest.rewardPoints ?? 0;

      let firstTarget = true;
      for (const [material, prog] of Object.entries(progress)) {
        items.push({
          questId: quest.questId,
          material,
          current: prog.current,
          target: prog.target,
          remainingMinutes,
          rewardPoints,
          showReward: firstTarget,
        });
        firstTarget = false;
      }
    }

    const signature = items
      .map(
        (it) =>
          `${it.questId}:${it.material}:${it.current}/${it.target}:${it.remainingMinutes}:${it.rewardPoints}`
      )
      .join("|");

    if (signature === lastQuestsSignature) {
      return;
    }
    lastQuestsSignature = signature;

    for (const row of questRowNodes) {
      if (row.parentNode === questsListEl) {
        questsListEl.removeChild?.(row);
      } else {
        row.remove?.();
      }
    }
    questRowNodes = [];

    if (items.length === 0) {
      questsSectionEl.setAttribute?.("data-has-quests", "false");
      if (questsEmptyEl.style) {
        questsEmptyEl.style.display = "";
      }
      if (questsListEl.style) {
        questsListEl.style.display = "none";
      }
      return;
    }

    questsSectionEl.setAttribute?.("data-has-quests", "true");
    if (questsEmptyEl.style) {
      questsEmptyEl.style.display = "none";
    }
    if (questsListEl.style) {
      questsListEl.style.display = "";
    }

    for (const item of items) {
      const rowEl = doc.createElement("div");
      rowEl.className = "quest-row";
      rowEl.setAttribute?.("data-quest-id", item.questId);
      rowEl.setAttribute?.("data-material", item.material);

      const iconEl = createMaterialIconCanvas(doc, item.material as MaterialId, 16);
      iconEl.className = "quest-icon";

      const infoEl = doc.createElement("div");
      infoEl.className = "quest-info";

      const topRowEl = doc.createElement("div");
      topRowEl.className = "quest-title-row";

      const nameEl = doc.createElement("span");
      nameEl.className = "quest-material-name";
      nameEl.textContent =
        MATERIAL_CATALOG[item.material as MaterialId]?.nameJa ?? item.material;

      const countEl = doc.createElement("span");
      countEl.className = "quest-count";
      countEl.textContent = `${item.current}/${item.target}`;

      topRowEl.appendChild(nameEl);
      topRowEl.appendChild(countEl);

      const barEl = doc.createElement("div");
      barEl.className = "quest-progress-bar";

      const fillEl = doc.createElement("div");
      fillEl.className = "quest-progress-fill";
      const pct =
        item.target > 0
          ? Math.max(0, Math.min(100, Math.round((item.current / item.target) * 100)))
          : 0;
      if (fillEl.style) {
        fillEl.style.width = `${pct}%`;
      }
      fillEl.setAttribute?.("data-percent", String(pct));
      barEl.appendChild(fillEl);

      infoEl.appendChild(topRowEl);
      infoEl.appendChild(barEl);

      const metaEl = doc.createElement("div");
      metaEl.className = "quest-meta";

      const timeEl = doc.createElement("span");
      timeEl.className = "quest-time";
      timeEl.textContent = `残り${item.remainingMinutes}分`;

      const rewardEl = doc.createElement("span");
      rewardEl.className = "quest-reward";
      rewardEl.textContent = item.showReward ? `+${item.rewardPoints} RP` : "";

      metaEl.appendChild(timeEl);
      metaEl.appendChild(rewardEl);

      rowEl.appendChild(iconEl);
      rowEl.appendChild(infoEl);
      rowEl.appendChild(metaEl);

      questsListEl.appendChild(rowEl);
      questRowNodes.push(rowEl);
    }
  }

  toggleBtn.addEventListener?.("click", () => {
    isCollapsed = !isCollapsed;
    applyCollapsedState();
    options.onToggle?.(isCollapsed);
  });

  applyCollapsedState();

  return {
    update(world: WorldState): void {
      const progress = getTutorialProgress(world);
      const completedSet = new Set(world.completedTutorialSteps ?? []);

      cardEl.setAttribute?.("data-phase", String(progress.phase));
      cardEl.setAttribute?.("data-complete", progress.isComplete ? "true" : "false");

      if (progress.phase !== renderedPhase) {
        rebuildChecklist(progress.phase);
      }

      if (progress.phase === 0) {
        phaseEl.textContent = "未開始";
        progressEl.textContent = "0/0";
        descriptionEl.textContent = "チュートリアル未開始";
        if (completeEl.style) {
          completeEl.style.display = "none";
        }
        cardEl.classList?.remove?.("is-complete");
        updateQuestsSection(world);
        return;
      }

      phaseEl.textContent = progress.isComplete
        ? `Phase ${progress.phase}/4 完了`
        : `Phase ${progress.phase}/4`;
      progressEl.textContent = `${progress.completedSteps}/${progress.totalStepsInPhase}`;

      if (progress.isComplete) {
        descriptionEl.textContent = "全フェーズのミッションを達成しました！";
        if (completeEl.style) {
          completeEl.style.display = "";
        }
        cardEl.classList?.add?.("is-complete");
      } else {
        if (completeEl.style) {
          completeEl.style.display = "none";
        }
        cardEl.classList?.remove?.("is-complete");
        descriptionEl.textContent = progress.currentStep
          ? getStepDisplayDescription(progress.currentStep, world, doc)
          : `Phase ${progress.phase} 進行中`;
      }

      for (const entry of stepNodes) {
        entry.descEl.textContent = getStepDisplayDescription(entry.step, world, doc);
        const isDone = completedSet.has(entry.step.id);
        const isActive = !isDone && progress.currentStep?.id === entry.step.id;

        entry.li.setAttribute?.("data-completed", isDone ? "true" : "false");
        entry.li.setAttribute?.("data-active", isActive ? "true" : "false");

        if (isDone) {
          entry.li.classList?.add?.("completed");
          entry.li.classList?.remove?.("active");
          entry.checkEl.textContent = "✓";
        } else if (isActive) {
          entry.li.classList?.remove?.("completed");
          entry.li.classList?.add?.("active");
          entry.checkEl.textContent = "▶";
        } else {
          entry.li.classList?.remove?.("completed");
          entry.li.classList?.remove?.("active");
          entry.checkEl.textContent = "○";
        }
      }

      updateQuestsSection(world);
    },

    setCollapsed(collapsed: boolean): void {
      isCollapsed = collapsed;
      applyCollapsedState();
    },

    destroy(): void {
      if (cardEl.parentNode === container) {
        container.removeChild?.(cardEl);
      } else {
        cardEl.remove?.();
      }
    },
  };
}
