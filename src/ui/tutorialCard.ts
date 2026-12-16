// Collapsible tutorial mission guide card
// Pure TypeScript - DOM elements via container.ownerDocument only, ZERO Phaser imports

import type { WorldState } from "../sim/types";
import {
  getTutorialProgress,
  getTutorialStepsForPhase,
  type TutorialPhase,
  type TutorialStep,
} from "../sim/progression";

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

  const cardEl = doc.createElement("div");
  cardEl.className = "tutorial-card";
  cardEl.setAttribute("data-phase", "0");
  cardEl.setAttribute("data-complete", "false");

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
  toggleBtn.setAttribute("type", "button");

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
  completeEl.style.display = "none";
  completeEl.textContent = "全フェーズ完了！自動化ラインをさらに拡張しましょう。";

  bodyEl.appendChild(descriptionEl);
  bodyEl.appendChild(checklistEl);
  bodyEl.appendChild(completeEl);

  cardEl.appendChild(headerEl);
  cardEl.appendChild(bodyEl);
  container.appendChild(cardEl);

  function applyCollapsedState(): void {
    bodyEl.style.display = isCollapsed ? "none" : "";
    toggleBtn.textContent = isCollapsed ? "展開" : "折りたたみ";
    toggleBtn.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
    cardEl.setAttribute("data-collapsed", isCollapsed ? "true" : "false");
    if (isCollapsed) {
      cardEl.classList?.add?.("collapsed");
    } else {
      cardEl.classList?.remove?.("collapsed");
    }
  }

  function rebuildChecklist(phase: TutorialPhase): void {
    for (const entry of stepNodes) {
      if (entry.li.parentNode === checklistEl) {
        checklistEl.removeChild(entry.li);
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
      li.setAttribute("data-step-id", step.id);
      li.setAttribute("data-completed", "false");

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
      stepNodes.push({ step, li, checkEl });
    }
  }

  toggleBtn.addEventListener("click", () => {
    isCollapsed = !isCollapsed;
    applyCollapsedState();
    options.onToggle?.(isCollapsed);
  });

  applyCollapsedState();

  return {
    update(world: WorldState): void {
      const progress = getTutorialProgress(world);
      const completedSet = new Set(world.completedTutorialSteps ?? []);

      cardEl.setAttribute("data-phase", String(progress.phase));
      cardEl.setAttribute("data-complete", progress.isComplete ? "true" : "false");

      if (progress.phase !== renderedPhase) {
        rebuildChecklist(progress.phase);
      }

      if (progress.phase === 0) {
        phaseEl.textContent = "未開始";
        progressEl.textContent = "0/0";
        descriptionEl.textContent = "チュートリアル未開始";
        completeEl.style.display = "none";
        return;
      }

      phaseEl.textContent = progress.isComplete
        ? `Phase ${progress.phase}/4 完了`
        : `Phase ${progress.phase}/4`;
      progressEl.textContent = `${progress.completedSteps}/${progress.totalStepsInPhase}`;

      if (progress.isComplete) {
        descriptionEl.textContent = "全フェーズのミッションを達成しました！";
        completeEl.style.display = "";
        cardEl.classList?.add?.("is-complete");
      } else {
        completeEl.style.display = "none";
        cardEl.classList?.remove?.("is-complete");
        descriptionEl.textContent = progress.currentStep
          ? progress.currentStep.descriptionJa
          : `Phase ${progress.phase} 進行中`;
      }

      for (const entry of stepNodes) {
        const isDone = completedSet.has(entry.step.id);
        const isActive = !isDone && progress.currentStep?.id === entry.step.id;

        entry.li.setAttribute("data-completed", isDone ? "true" : "false");
        entry.li.setAttribute("data-active", isActive ? "true" : "false");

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
    },

    setCollapsed(collapsed: boolean): void {
      isCollapsed = collapsed;
      applyCollapsedState();
    },

    destroy(): void {
      if (cardEl.parentNode === container) {
        container.removeChild(cardEl);
      } else {
        cardEl.remove?.();
      }
    },
  };
}
