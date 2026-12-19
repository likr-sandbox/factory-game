// WebMCP Panel UI - Pure TypeScript, ZERO Phaser dependencies
import type { ToolCallLogEntry, WebMcpHandle } from "../webmcp/types";

export interface WebMcpPanelOptions {
  onJumpToCoord?: (x: number, y: number) => void;
  onCopySummary?: () => string;
}

const MAX_LOG_DOM_ENTRIES = 50;

const TOOL_SUCCESS_FALLBACK_JA: Record<string, string> = {
  get_factory_summary: "工場サマリーを取得",
  inspect_region: "指定エリアを調査",
  find_resources: "鉱脈を探索",
  list_recipes: "レシピ一覧を取得",
  get_metrics: "稼働計測データを取得",
  place_building: "施設を配置",
  place_belt_line: "ベルトラインを敷設",
  remove_area: "施設を撤去",
  set_recipe: "施設設定を更新",
  rotate_building: "施設の向きを変更",
  repair_all: "故障施設を一括修理",
  batch_actions: "一括操作を実行",
  unlock_tech: "技術を研究解放",
};

const ERROR_CODE_SUMMARY_JA: ReadonlyArray<readonly [string, string]> = [
  ["INSUFFICIENT_AP", "AI 行動ポイント(AP)不足"],
  ["MAX_UPGRADE_LEVEL", "既に最大強化段階です"],
  ["TOOL_LOCKED", "未解放のツール機能"],
  ["VARIANT_LOCKED", "未解放の施設仕様"],
  ["TECH_LOCKED", "未解放の技術が必要"],
  ["PREREQUISITE_NOT_MET", "前提技術が未解放"],
  ["DELIVERY_GATE_NOT_MET", "納品条件が未達成"],
  ["INSUFFICIENT_RESOURCES", "資材備蓄が不足"],
  ["INSUFFICIENT_POINTS", "研究ポイントが不足"],
  ["SIZE_MISMATCH_ON_REPLACE", "サイズが異なり置換不可"],
  ["OCCUPIED", "配置先に既存施設あり"],
  ["COLLISION", "他の施設と干渉"],
  ["HUB_PROTECTED", "中枢納品ハブは保護対象"],
  ["NO_DEPOSIT", "対象タイルに鉱脈なし"],
  ["INVALID_TERRAIN", "配置できない地形"],
  ["OUT_OF_BOUNDS", "マップ範囲外"],
  ["ALREADY_UNLOCKED", "既に解放済み"],
  ["NO_BUILDING", "対象位置に施設なし"],
  ["BUILDING_NOT_FOUND", "施設が見つかりません"],
  ["INVALID_RECIPE", "無効なレシピ指定"],
  ["MISSING_RECIPE", "レシピが未指定"],
  ["INCOMPATIBLE_BUILDING", "この施設には設定不可"],
  ["ROTATE_FAILED", "回転できない施設"],
  ["INVALID_TECH", "無効な研究指定"],
  ["INVALID_STATE", "現在の状態では操作不可"],
  ["BATCH_FAILED", "一括操作の一部が失敗"],
  ["UNKNOWN_ACTION", "未対応の操作"],
  ["INVALID_INPUT", "入力パラメータが不正"],
];

const ERROR_MESSAGE_FALLBACK_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/insufficient ap/i, "AI 行動ポイント(AP)不足"],
  [/out of bounds/i, "マップ範囲外"],
  [/already has building|occupied/i, "配置先に既存施設あり"],
  [/collision|overlaps/i, "他の施設と干渉"],
  [/\bhub\b/i, "中枢納品ハブは保護対象"],
  [/no deposit|requires .*deposit/i, "対象タイルに鉱脈なし"],
  [/invalid terrain|water|cannot place .*terrain/i, "配置できない地形"],
  [/insufficient (research )?points/i, "研究ポイントが不足"],
  [/insufficient (resources?|stockpile)/i, "資材備蓄が不足"],
  [/already unlocked/i, "既に解放済み"],
  [/no building at/i, "対象位置に施設なし"],
  [/not unlocked|requires unlock|requires technology/i, "未解放の機能が必要"],
];

const HAS_JAPANESE_RE = /[\u3040-\u30ff\u3400-\u9fff]/;
const LEAKED_INTERNAL_RE = /[{}\[\]]|\bticks?\b|\b[a-z]+_[a-z]+\b/i;

function isSafeJapaneseSummary(text: string): boolean {
  return text.length > 0 && HAS_JAPANESE_RE.test(text) && !LEAKED_INTERNAL_RE.test(text);
}

/**
 * Convert raw tool log resultSummary (often serialized JSON from bridge) into
 * concise player-facing Japanese text so internal JSON or raw English errors never leak into the UI.
 */
export function formatWebMcpLogSummary(entry: ToolCallLogEntry): string {
  const raw = (entry.resultSummary ?? "").trim();
  if (!entry.success) {
    const codeHint = (entry.errorCode ?? "").trim();
    const errorText = (entry.error ?? "").trim();
    if (codeHint) {
      for (const [code, labelJa] of ERROR_CODE_SUMMARY_JA) {
        if (codeHint === code || codeHint.includes(code)) return labelJa;
      }
    }
    for (const [code, labelJa] of ERROR_CODE_SUMMARY_JA) {
      if (raw.includes(code) || errorText.includes(code)) return labelJa;
    }
    const combinedRaw = `${raw} ${errorText}`;
    for (const [pattern, labelJa] of ERROR_MESSAGE_FALLBACK_PATTERNS) {
      if (pattern.test(combinedRaw)) return labelJa;
    }
    return isSafeJapaneseSummary(raw) ? raw : "操作に失敗しました";
  }

  if (!raw.startsWith("{") && !raw.startsWith("[")) {
    if (!isSafeJapaneseSummary(raw)) {
      return TOOL_SUCCESS_FALLBACK_JA[entry.toolName] ?? "実行完了";
    }
    return raw;
  }

  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const changes =
      parsed && typeof parsed.changes === "object" && parsed.changes !== null
        ? (parsed.changes as Record<string, unknown>)
        : undefined;
    if (changes) {
      if (typeof changes.placedCount === "number") {
        return `ベルト ${changes.placedCount}マス敷設`;
      }
      if (typeof changes.removedCount === "number") {
        return `施設 ${changes.removedCount}棟を撤去`;
      }
      if (typeof changes.repairedCount === "number") {
        return `故障施設 ${changes.repairedCount}棟を修理`;
      }
      if (changes.upgraded === true && typeof changes.toLevel === "number") {
        return `施設を Lv.${changes.toLevel} に強化`;
      }
      if (changes.repaired === true) {
        return "施設を修理";
      }
      if (Array.isArray(changes.results)) {
        return `一括操作 ${changes.results.length}件を完了`;
      }
      if (typeof changes.unlockedTech === "string") {
        return "技術研究を解放";
      }
      if (typeof changes.buildingId === "string") {
        return "施設を配置";
      }
    }
    if (Array.isArray(parsed.resources)) {
      return `鉱脈 ${parsed.resources.length}件を検出`;
    }
    if (Array.isArray(parsed.clusters)) {
      return `鉱脈群 ${parsed.clusters.length}件を検出`;
    }
    if (Array.isArray(parsed.recipes)) {
      return `レシピ ${parsed.recipes.length}件を取得`;
    }
  } catch {
    // Truncated JSON from 200-char log summary slice: fall through to tool fallback
  }

  return TOOL_SUCCESS_FALLBACK_JA[entry.toolName] ?? "実行完了";
}

/**
 * Extract target tile coordinates (x, y) from a tool call's input payload.
 * Supports x/y, startX/startY, or nested batch_actions entries.
 */
export function extractLogCoord(input: unknown): { x: number; y: number } | null {
  if (!input || typeof input !== "object") {
    return null;
  }
  const obj = input as Record<string, unknown>;
  if (
    typeof obj.x === "number" &&
    Number.isFinite(obj.x) &&
    typeof obj.y === "number" &&
    Number.isFinite(obj.y)
  ) {
    return { x: obj.x, y: obj.y };
  }
  if (
    typeof obj.startX === "number" &&
    Number.isFinite(obj.startX) &&
    typeof obj.startY === "number" &&
    Number.isFinite(obj.startY)
  ) {
    return { x: obj.startX, y: obj.startY };
  }
  if (Array.isArray(obj.actions)) {
    for (const action of obj.actions) {
      if (action && typeof action === "object" && "input" in action) {
        const nested = extractLogCoord((action as { input?: unknown }).input);
        if (nested) {
          return nested;
        }
      }
    }
  }
  return null;
}

/**
 * Mounts the collapsible Japanese WebMCP status and real-time call log panel.
 * @param container - The container element to mount the panel into
 * @param handle - The WebMCP handle for status and log subscription
 * @param options - Optional callbacks for coordinate jump and summary copy
 * @returns Unsubscribe/cleanup function
 */
export function mountWebMcpPanel(
  container: HTMLElement,
  handle: WebMcpHandle,
  options: WebMcpPanelOptions = {}
): () => void {
  const doc = container.ownerDocument;

  // Create panel wrapper
  const panel = doc.createElement("div");
  panel.className = "webmcp-panel";

  // Header with title, always-visible compact badge, and toggle
  const header = doc.createElement("div");
  header.className = "webmcp-panel-header";

  const title = doc.createElement("span");
  title.className = "webmcp-panel-title";
  title.textContent = "WebMCP 連携";

  // Compact status badge placed inside header so it stays visible even when collapsed
  const badge = doc.createElement("span");
  badge.className = handle.detected
    ? "webmcp-panel-badge webmcp-panel-badge-compact connected"
    : "webmcp-panel-badge webmcp-panel-badge-compact manual";
  badge.textContent = handle.detected ? "接続済み" : "手動";
  badge.setAttribute?.("data-connected", handle.detected ? "true" : "false");

  const toggleBtn = doc.createElement("button");
  toggleBtn.className = "webmcp-panel-toggle";
  toggleBtn.setAttribute?.("type", "button");
  toggleBtn.textContent = "展開";
  toggleBtn.setAttribute?.("aria-expanded", "false");

  header.appendChild(title);
  header.appendChild(badge);
  header.appendChild(toggleBtn);
  panel.appendChild(header);

  // Content area (status + copy button + log list)
  const content = doc.createElement("div");
  content.className = "webmcp-panel-content";

  // Status text (full description shown when expanded)
  const status = doc.createElement("div");
  status.className = "webmcp-panel-status";
  updateStatus();

  // Copy factory summary button
  const copySummaryBtn = doc.createElement("button");
  copySummaryBtn.className = "webmcp-copy-summary-btn";
  copySummaryBtn.setAttribute?.("type", "button");
  copySummaryBtn.textContent = "工場状況サマリーをコピー";
  let copyResetTimer: ReturnType<typeof setTimeout> | null = null;
  copySummaryBtn.addEventListener?.("click", () => {
    const summaryText = options.onCopySummary?.();
    if (typeof summaryText !== "string") {
      return;
    }
    copySummaryBtn.setAttribute?.("data-copied", "true");
    copySummaryBtn.textContent = "サマリーをコピーしました";
    if (copyResetTimer !== null) {
      clearTimeout(copyResetTimer);
    }
    copyResetTimer = setTimeout(() => {
      copyResetTimer = null;
      copySummaryBtn.setAttribute?.("data-copied", "false");
      copySummaryBtn.textContent = "工場状況サマリーをコピー";
    }, 1800);
    try {
      const nav =
        typeof navigator !== "undefined"
          ? navigator
          : (globalThis as { navigator?: Navigator }).navigator;
      const writePromise = nav?.clipboard?.writeText?.(summaryText);
      if (writePromise && typeof (writePromise as Promise<void>).catch === "function") {
        void (writePromise as Promise<void>).catch(() => {});
      }
    } catch {
      // Safe no-op in headless or restricted clipboard environments
    }
  });

  // Log list container
  const logList = doc.createElement("ul");
  logList.className = "webmcp-panel-log-list";

  content.appendChild(status);
  content.appendChild(copySummaryBtn);
  content.appendChild(logList);
  panel.appendChild(content);

  // Initial render of existing logs
  renderLogs(handle.getLogs());

  // Toggle collapse/expand (collapsed by default)
  let isExpanded = false;
  if (content.style) {
    content.style.display = "none";
  }
  panel.classList?.add?.("collapsed");
  panel.setAttribute?.("data-collapsed", "true");
  toggleBtn.addEventListener?.("click", () => {
    isExpanded = !isExpanded;
    if (isExpanded) {
      if (content.style) {
        content.style.display = "";
      }
      toggleBtn.textContent = "折りたたみ";
      toggleBtn.setAttribute?.("aria-expanded", "true");
      panel.classList?.remove?.("collapsed");
      panel.setAttribute?.("data-collapsed", "false");
    } else {
      if (content.style) {
        content.style.display = "none";
      }
      toggleBtn.textContent = "展開";
      toggleBtn.setAttribute?.("aria-expanded", "false");
      panel.classList?.add?.("collapsed");
      panel.setAttribute?.("data-collapsed", "true");
    }
  });

  // Subscribe to real-time log updates
  const unsubscribe = handle.subscribe((entry) => {
    addLogEntry(entry);
  });

  // Append panel to container
  container.appendChild(panel);

  function updateStatus(): void {
    if (handle.detected) {
      status.textContent = `WebMCP 接続済み (${handle.source})`;
    } else {
      status.textContent = "WebMCP 未検出（手動プレイモード）";
    }
  }

  function renderLogs(entries: readonly ToolCallLogEntry[]): void {
    if (logList.children) {
      while (logList.children.length > 0) {
        logList.removeChild(logList.children[0]!);
      }
    } else {
      logList.innerHTML = "";
    }
    const recent = entries.length > MAX_LOG_DOM_ENTRIES
      ? entries.slice(-MAX_LOG_DOM_ENTRIES)
      : entries;
    for (const entry of recent) {
      addLogEntryInternal(entry);
    }
  }

  function addLogEntry(entry: ToolCallLogEntry): void {
    addLogEntryInternal(entry);
  }

  function addLogEntryInternal(entry: ToolCallLogEntry): void {
    const coord = extractLogCoord(entry.input);

    const li = doc.createElement("li");
    li.className = coord
      ? "webmcp-log-entry webmcp-log-jumpable"
      : "webmcp-log-entry";
    li.setAttribute?.("data-success", entry.success ? "true" : "false");

    const time = doc.createElement("span");
    time.className = "webmcp-log-time";
    time.textContent = formatTimestamp(entry.timestamp);

    const tool = doc.createElement("span");
    tool.className = "webmcp-log-tool";
    tool.textContent = entry.toolName;

    const statusSpan = doc.createElement("span");
    statusSpan.className = "webmcp-log-status";
    statusSpan.setAttribute?.("data-success", entry.success ? "true" : "false");
    statusSpan.textContent = entry.success ? "成功" : "失敗";

    const duration = doc.createElement("span");
    duration.className = "webmcp-log-duration";
    duration.textContent = `${Math.round(entry.durationMs)}ms`;

    const summary = doc.createElement("span");
    summary.className = "webmcp-log-summary";
    summary.textContent = formatWebMcpLogSummary(entry);

    li.appendChild(time);
    li.appendChild(tool);
    li.appendChild(statusSpan);
    li.appendChild(duration);
    li.appendChild(summary);

    if (coord) {
      li.setAttribute?.("data-coord-x", String(coord.x));
      li.setAttribute?.("data-coord-y", String(coord.y));
      li.title = `(${coord.x}, ${coord.y}) にカメラを移動`;
      const coordBtn = doc.createElement("button") as HTMLButtonElement;
      coordBtn.className = "webmcp-log-coord";
      coordBtn.setAttribute?.("type", "button");
      coordBtn.setAttribute?.("aria-label", `(${coord.x}, ${coord.y}) にカメラを移動`);
      coordBtn.textContent = `(${coord.x},${coord.y})`;
      coordBtn.addEventListener?.("click", (e?: unknown) => {
        (e as { stopPropagation?: () => void } | undefined)?.stopPropagation?.();
        options.onJumpToCoord?.(coord.x, coord.y);
      });
      li.appendChild(coordBtn);

      li.addEventListener?.("click", () => {
        options.onJumpToCoord?.(coord.x, coord.y);
      });
    }

    logList.appendChild(li);

    // Cap DOM nodes at MAX_LOG_DOM_ENTRIES using logList.children[0]
    while (logList.children && logList.children.length > MAX_LOG_DOM_ENTRIES) {
      logList.removeChild(logList.children[0]!);
    }
  }

  function formatTimestamp(isoString: string): string {
    const date = new Date(isoString);
    return date.toLocaleTimeString("ja-JP", { hour12: false });
  }

  return () => {
    if (copyResetTimer !== null) {
      clearTimeout(copyResetTimer);
      copyResetTimer = null;
    }
    unsubscribe();
    if (panel.parentNode === container) {
      container.removeChild(panel);
    } else {
      panel.remove?.();
    }
  };
}
