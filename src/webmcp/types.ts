// WebMCP type definitions for factory game simulation
// Pure TypeScript - ZERO Phaser dependencies

// ============================================================================
// Tool Name Types
// ============================================================================

export type ReadToolName =
  | "get_factory_summary"
  | "inspect_region"
  | "find_resources"
  | "list_recipes"
  | "get_metrics";

export type MutateToolName =
  | "place_building"
  | "place_belt_line"
  | "remove_area"
  | "set_recipe"
  | "rotate_building"
  | "repair_all"
  | "batch_actions"
  | "unlock_tech";

export type WebMcpToolName = ReadToolName | MutateToolName;

// ============================================================================
// Model Context Types
// ============================================================================

export interface ModelContextToolAnnotations {
  readOnlyHint?: boolean;
  consequentialHint?: boolean;
  untrustedContentHint?: boolean;
  debugging?: boolean;
}

export interface ModelContextToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: ModelContextToolAnnotations;
  execute: (input: Record<string, unknown>) => Promise<unknown> | unknown;
}

export interface ModelContextRegisterOptions {
  signal?: AbortSignal;
}

export interface ModelContextLike {
  registerTool: (
    tool: ModelContextToolDefinition,
    options?: ModelContextRegisterOptions
  ) => void | Promise<void>;
  unregisterTool?: (name: string) => void | Promise<void>;
  waitForToolsUntil?: (promise: Promise<unknown>) => void;
}

// ============================================================================
// Detection Types
// ============================================================================

export interface WebMcpDetectionResult {
  detected: boolean;
  source: "document.modelContext" | "navigator.modelContext" | "none";
  context: ModelContextLike | null;
}

// ============================================================================
// Logging and Handle Types
// ============================================================================

export interface ToolCallLogEntry {
  id: number;
  timestamp: string;
  toolName: string;
  input: Record<string, unknown>;
  success: boolean;
  durationMs: number;
  resultSummary: string;
  error?: string;
  errorCode?: string;
}

export type ToolCallLogListener = (entry: ToolCallLogEntry) => void;

export interface WebMcpHandle {
  detected: boolean;
  source: WebMcpDetectionResult["source"];
  registeredTools: string[];
  getLogs: () => readonly ToolCallLogEntry[];
  subscribe: (listener: ToolCallLogListener) => () => void;
  invokeTool: (toolName: string, input?: Record<string, unknown>) => Promise<unknown>;
  syncTools?: () => void;
}
