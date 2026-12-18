// WebMCP bridge tests
import { describe, it, expect, vi } from "vitest";
import { detectModelContext, RingBufferLogHistory, registerFactoryWebMcpTools } from "../../src/webmcp/bridge";
import { ALL_TOOL_NAMES, READ_TOOL_NAMES, MUTATE_TOOL_NAMES } from "../../src/webmcp/schemas";
import { BASELINE_TOOLS, TOOL_NODE_ORDER, manualUnlockToolNode } from "../../src/sim/agentPolicy";
import type { ModelContextLike, ModelContextToolDefinition } from "../../src/webmcp/types";
import { createWorld } from "../../src/sim/world";

describe("detectModelContext", () => {
  it("should detect document.modelContext", () => {
    const mockContext = { registerTool: vi.fn() };
    const env = { document: { modelContext: mockContext } };
    const result = detectModelContext(env);
    expect(result).toEqual({ detected: true, source: "document.modelContext", context: mockContext });
  });

  it("should fallback to navigator.modelContext when document is absent", () => {
    const mockContext = { registerTool: vi.fn() };
    const env = { navigator: { modelContext: mockContext } };
    const result = detectModelContext(env);
    expect(result).toEqual({ detected: true, source: "navigator.modelContext", context: mockContext });
  });

  it("should prefer document over navigator", () => {
    const docContext = { registerTool: vi.fn() };
    const navContext = { registerTool: vi.fn() };
    const env = { document: { modelContext: docContext }, navigator: { modelContext: navContext } };
    const result = detectModelContext(env);
    expect(result.source).toBe("document.modelContext");
    expect(result.context).toBe(docContext);
  });

  it("should reject non-callable registerTool contexts and return safe no-op when context is absent", () => {
    expect(detectModelContext({ document: { modelContext: {} as unknown as ModelContextLike } }).detected).toBe(false);
    expect(detectModelContext({ navigator: { modelContext: { registerTool: "bad" } as unknown as ModelContextLike } }).detected).toBe(false);
    const result = detectModelContext();
    expect(result).toEqual({ detected: false, source: "none", context: null });
  });

  it("should handle undefined env gracefully", () => {
    const result = detectModelContext(undefined);
    expect(result.detected).toBe(false);
    expect(result.source).toBe("none");
  });
});

describe("RingBufferLogHistory", () => {
  it("should push and retrieve entries", () => {
    const buffer = new RingBufferLogHistory(50);
    const entry: Parameters<typeof buffer.push>[0] = {
      id: 1,
      timestamp: "2024-01-01T00:00:00Z",
      toolName: "get_factory_summary",
      input: {},
      success: true,
      durationMs: 10,
      resultSummary: "test",
    };
    buffer.push(entry);
    expect(buffer.getEntries()).toHaveLength(1);
    expect(buffer.getEntries()[0]).toBe(entry);
  });

  it("should evict oldest entries past capacity", () => {
    const buffer = new RingBufferLogHistory(3);
    for (let i = 0; i < 5; i++) {
      buffer.push({
        id: i,
        timestamp: `2024-01-01T00:00:${i}Z`,
        toolName: "test",
        input: {},
        success: true,
        durationMs: 1,
        resultSummary: `entry ${i}`,
      });
    }
    const entries = buffer.getEntries();
    expect(entries.length).toBe(3);
    expect(entries[0]?.id).toBe(2); // Oldest remaining
    expect(entries[2]?.id).toBe(4); // Newest
  });

  it("should notify subscribers on push", () => {
    const buffer = new RingBufferLogHistory(50);
    const listener = vi.fn();
    const unsubscribe = buffer.subscribe(listener);
    
    const entry: Parameters<typeof buffer.push>[0] = {
      id: 1,
      timestamp: "2024-01-01T00:00:00Z",
      toolName: "test",
      input: {},
      success: true,
      durationMs: 1,
      resultSummary: "test",
    };
    buffer.push(entry);
    
    expect(listener).toHaveBeenCalledWith(entry);
    
    unsubscribe();
    const listener2 = vi.fn();
    buffer.subscribe(listener2);
    buffer.push({ ...entry, id: 2 });
    expect(listener).toHaveBeenCalledTimes(1); // listener should still only have been called once
    expect(listener2).toHaveBeenCalledTimes(1); // listener2 should have been called for the second push
  });
});

describe("registerFactoryWebMcpTools", () => {
  const getWorld = () => createWorld(42);

  it("should register baseline 7 tools initially and all 13 tools after unlocking all nodes", () => {
    const world = createWorld(42);
    world.researchPoints = 5000;
    world.stockpile = {
      iron_plate: 500,
      copper_plate: 500,
      iron_gear: 500,
      copper_wire: 500,
      steel_plate: 500,
      circuit_board: 500,
    };
    const unregisterTool = vi.fn();
    const mockContext = { registerTool: vi.fn(), unregisterTool };
    const env = { document: { modelContext: mockContext } };
    const handle = registerFactoryWebMcpTools({ getWorld: () => world, env });

    expect(handle.detected).toBe(true);
    expect(handle.registeredTools).toHaveLength(7);
    expect(handle.registeredTools).toEqual(BASELINE_TOOLS);
    expect(mockContext.registerTool).toHaveBeenCalledTimes(7);

    for (const nodeId of TOOL_NODE_ORDER) {
      expect(manualUnlockToolNode(world, nodeId).success).toBe(true);
    }
    handle.syncTools?.();

    expect(unregisterTool).toHaveBeenCalledTimes(7);
    expect(handle.registeredTools).toHaveLength(13);
    expect(handle.registeredTools).toEqual(ALL_TOOL_NAMES);
  });

  it("should be a safe no-op when detection.context is absent", () => {
    const handle = registerFactoryWebMcpTools({ getWorld });
    expect(handle.detected).toBe(false);
    expect(handle.registeredTools).toHaveLength(0);
  });

  it("should invokeTool record logs and notify subscribers", async () => {
    const handle = registerFactoryWebMcpTools({ getWorld, maxLogEntries: 50 });
    const listener = vi.fn();
    handle.subscribe(listener);
    
    const summary = await handle.invokeTool("get_factory_summary", {});
    expect(summary).toBeDefined();
    
    const logs = handle.getLogs();
    expect(logs.length).toBe(1);
    expect(logs[0]?.toolName).toBe("get_factory_summary");
    expect(logs[0]?.success).toBe(true);
    expect(listener).toHaveBeenCalled();
  });

  it("should log failed calls with success: false", async () => {
    const handle = registerFactoryWebMcpTools({ getWorld });
    
    // place_building on hub (31, 31) should fail but not throw
    const result = await handle.invokeTool("place_building", {
      x: 31,
      y: 31,
      type: "miner",
      direction: "N",
    });
    
    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: "OCCUPIED" }) });
    
    const logs = handle.getLogs();
    const failedLog = logs.find((l) => l.toolName === "place_building");
    expect(failedLog).toBeDefined();
    expect(failedLog?.success).toBe(false);
  });

  it("should track timing for each tool execution", async () => {
    const handle = registerFactoryWebMcpTools({ getWorld });
    await handle.invokeTool("get_metrics", {});
    
    const logs = handle.getLogs();
    expect(logs.length).toBe(1);
    expect(logs[0]?.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("should register unlock_tech tool with AbortSignal option", () => {
    const mockContext = { registerTool: vi.fn() };
    const env = { document: { modelContext: mockContext } };
    const handle = registerFactoryWebMcpTools({ getWorld, env });
    
    expect(handle.registeredTools).toContain("unlock_tech");
    expect(mockContext.registerTool).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "unlock_tech",
        description: expect.any(String),
        inputSchema: expect.any(Object),
      }),
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      })
    );
  });

  it("should invoke unlock_tech and log successful tech unlock", async () => {
    const handle = registerFactoryWebMcpTools({ getWorld });
    const listener = vi.fn();
    handle.subscribe(listener);
    
    // Unlock underground_belt tech (should succeed if research points available)
    const result = await handle.invokeTool("unlock_tech", { techId: "underground_belt" });
    
    expect(result).toBeDefined();
    expect(typeof result === "object" && result !== null && "success" in result).toBe(true);
    
    const logs = handle.getLogs();
    const unlockLog = logs.find((l) => l.toolName === "unlock_tech");
    expect(unlockLog).toBeDefined();
    expect(unlockLog?.input).toEqual({ techId: "underground_belt" });
    expect(listener).toHaveBeenCalled();
  });

  it("should log failed unlock_tech calls with invalid tech ID", async () => {
    const handle = registerFactoryWebMcpTools({ getWorld });
    
    const result = await handle.invokeTool("unlock_tech", { techId: "invalid_tech" });
    
    expect(result).toEqual({ 
      success: false, 
      error: expect.objectContaining({ 
        code: "INVALID_TECH",
        message: expect.stringContaining("Unknown tech ID")
      }) 
    });
    
    const logs = handle.getLogs();
    const failedLog = logs.find((l) => l.toolName === "unlock_tech");
    expect(failedLog).toBeDefined();
    expect(failedLog?.success).toBe(false);
    expect(failedLog?.error).toBeTruthy();
  });

  it("should populate entry.error on failure and fire onToolExecuted callback for invokeTool & registerTool", async () => {
    const onToolExecuted = vi.fn();
    let registeredPlaceHandler: ((input: Record<string, unknown>) => unknown) | undefined;
    const mockContext: ModelContextLike = {
      registerTool: vi.fn((tool: ModelContextToolDefinition) => {
        if (tool.name === "place_building") {
          registeredPlaceHandler = tool.execute;
        }
      }),
    };
    const handle = registerFactoryWebMcpTools({
      getWorld,
      env: { document: { modelContext: mockContext } },
      onToolExecuted,
    });

    await handle.invokeTool("place_building", { x: 31, y: 31, type: "miner", direction: "N" });
    expect(onToolExecuted).toHaveBeenCalledTimes(1);
    expect(onToolExecuted.mock.calls[0]![0]).toMatchObject({
      toolName: "place_building",
      success: false,
      error: expect.any(String),
    });

    expect(registeredPlaceHandler).toBeDefined();
    await registeredPlaceHandler!({ x: 10, y: 10, type: "belt", direction: "E" });
    expect(onToolExecuted).toHaveBeenCalledTimes(2);
    expect(onToolExecuted.mock.calls[1]![0]).toMatchObject({
      toolName: "place_building",
      success: true,
    });
  });

  it("should pass readOnlyHint annotations to registerTool for read and mutate tools", () => {
    const world = createWorld(42);
    world.researchPoints = 5000;
    world.stockpile = {
      iron_plate: 500,
      copper_plate: 500,
      iron_gear: 500,
      copper_wire: 500,
      steel_plate: 500,
      circuit_board: 500,
    };
    for (const nodeId of TOOL_NODE_ORDER) {
      expect(manualUnlockToolNode(world, nodeId).success).toBe(true);
    }

    const registeredDefs = new Map<string, ModelContextToolDefinition>();
    const mockContext: ModelContextLike = {
      registerTool: vi.fn((tool: ModelContextToolDefinition) => {
        registeredDefs.set(tool.name, tool);
      }),
    };

    registerFactoryWebMcpTools({
      getWorld: () => world,
      env: { document: { modelContext: mockContext } },
    });

    expect(registeredDefs.size).toBe(13);
    for (const name of READ_TOOL_NAMES) {
      expect(registeredDefs.get(name)?.annotations).toEqual({
        readOnlyHint: true,
        consequentialHint: false,
        untrustedContentHint: false,
      });
    }
    for (const name of MUTATE_TOOL_NAMES) {
      expect(registeredDefs.get(name)?.annotations).toEqual({
        readOnlyHint: false,
        consequentialHint: false,
        untrustedContentHint: false,
      });
    }
  });

  it("should notify waitForToolsUntil for async registerTool and settle only after all registrations complete", async () => {
    const resolvers: Array<() => void> = [];
    const waitPromises: Array<Promise<unknown>> = [];
    const mockContext: ModelContextLike = {
      registerTool: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolvers.push(resolve);
          })
      ),
      waitForToolsUntil: vi.fn((promise: Promise<unknown>) => {
        waitPromises.push(promise);
      }),
    };

    registerFactoryWebMcpTools({
      getWorld,
      env: { document: { modelContext: mockContext } },
    });

    expect(mockContext.registerTool).toHaveBeenCalledTimes(7);
    expect(mockContext.waitForToolsUntil).toHaveBeenCalledTimes(1);
    expect(waitPromises).toHaveLength(1);

    let settled = false;
    void waitPromises[0]!.then(() => {
      settled = true;
    });

    // Resolve first 6 registrations -> waitForToolsUntil promise must remain pending
    for (let i = 0; i < 6; i++) {
      resolvers[i]!();
    }
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);

    // Resolve final registration -> waitForToolsUntil promise settles
    resolvers[6]!();
    await waitPromises[0]!;
    expect(settled).toBe(true);
  });

  it("should catch async registerTool/unregisterTool rejections safely and suppress warnings for aborted syncs", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const world = createWorld(42);
      const firstRejectors: Array<(err: unknown) => void> = [];
      const waitPromises: Array<Promise<unknown>> = [];
      let phase = 1;

      const mockContext: ModelContextLike = {
        registerTool: vi.fn(() => {
          if (phase === 1) {
            return new Promise<void>((_resolve, reject) => {
              firstRejectors.push(reject);
            });
          }
          return Promise.reject(new Error("async register failed"));
        }),
        unregisterTool: vi.fn(() => Promise.reject(new Error("async unregister failed"))),
        waitForToolsUntil: vi.fn((promise: Promise<unknown>) => {
          waitPromises.push(promise);
        }),
      };

      const handle = registerFactoryWebMcpTools({
        getWorld: () => world,
        env: { document: { modelContext: mockContext } },
      });

      expect(waitPromises).toHaveLength(1);

      // Rapid re-invocation aborts prior syncTools signal before its promises reject
      phase = 2;
      handle.syncTools?.();
      expect(waitPromises).toHaveLength(2);

      // Reject all promises from the superseded first sync -> no warning should be emitted
      for (const reject of firstRejectors) {
        reject(new Error("aborted sync failure"));
      }
      await Promise.all([waitPromises[0]!, waitPromises[1]!]);

      // Warnings should only come from active phase 2 (7 unregister + 7 register rejections)
      expect(warnSpy).toHaveBeenCalledTimes(14);
      for (const call of warnSpy.mock.calls) {
        const err = call[1] as Error;
        expect(err.message).not.toBe("aborted sync failure");
      }
    } finally {
      vi.restoreAllMocks();
    }
  });
});
