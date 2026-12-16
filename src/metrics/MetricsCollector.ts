/**
 * MetricsCollector - Tracks LLM tokens, web searches, shell commands, and costs.
 *
 * Stores metrics in SQLite `task_metrics` table and provides
 * aggregated statistics for the dashboard `/api/stats` endpoint.
 *
 * Pricing estimates (USD per 1K tokens):
 *   - OpenAI GPT-3.5: input $0.0015, output $0.002
 *   - OpenAI GPT-4: input $0.03, output $0.06
 *   - Anthropic Claude: input $0.008, output $0.024
 *   - Ollama: free (local)
 *   - Web search (DuckDuckGo): free
 *   - Shell commands: free (local)
 */

import type { MemoryStore } from '../memory/store.js';
import { nanoid } from 'nanoid';

export interface CostBreakdown {
  llmCalls: number;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  shellCommands: number;
  durationMs: number;
  estimatedCostUsd: number;
}

export interface TaskMetricsEntry {
  taskId: string;
  llmCalls: number;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  shellCommands: number;
  durationMs: number;
  estimatedCostUsd: number;
  createdAt: string;
}

export interface AggregateStats {
  totalTasks: number;
  totalLlmCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalWebSearches: number;
  totalShellCommands: number;
  totalDurationMs: number;
  totalCostUsd: number;
  avgCostPerTask: number;
  avgDurationMs: number;
  byAgent: Record<string, CostBreakdown>;
}

const PRICING: Record<string, { inputPer1k: number; outputPer1k: number }> = {
  'gpt-3.5-turbo': { inputPer1k: 0.0015, outputPer1k: 0.002 },
  'gpt-4': { inputPer1k: 0.03, outputPer1k: 0.06 },
  'gpt-4-turbo': { inputPer1k: 0.01, outputPer1k: 0.03 },
  'claude-3-haiku': { inputPer1k: 0.00025, outputPer1k: 0.00125 },
  'claude-3-sonnet': { inputPer1k: 0.003, outputPer1k: 0.015 },
  'claude-3-opus': { inputPer1k: 0.015, outputPer1k: 0.075 },
  'ollama': { inputPer1k: 0, outputPer1k: 0 },
  'mcp_sampling': { inputPer1k: 0, outputPer1k: 0 }, // Free via editor
};

export class MetricsCollector {
  private readonly store: MemoryStore;

  constructor(store: MemoryStore) {
    this.store = store;
    this.ensureTables();
  }

  private ensureTables(): void {
    const db = (this.store as any).db;
    if (!db) return;

    // task_metrics table already created in store.ts schema
  }

  /**
   * Record metrics for a completed task.
   */
  recordTask(entry: {
    taskId: string;
    llmCalls?: number;
    inputTokens?: number;
    outputTokens?: number;
    webSearches?: number;
    shellCommands?: number;
    durationMs?: number;
    model?: string;
  }): void {
    const db = (this.store as any).db;
    if (!db) return;

    const llmCalls = entry.llmCalls ?? 0;
    const inputTokens = entry.inputTokens ?? 0;
    const outputTokens = entry.outputTokens ?? 0;
    const webSearches = entry.webSearches ?? 0;
    const shellCommands = entry.shellCommands ?? 0;
    const durationMs = entry.durationMs ?? 0;
    const model = entry.model ?? 'mcp_sampling';

    // Calculate estimated cost
    const pricing = PRICING[model] ?? PRICING['mcp_sampling'];
    const estimatedCostUsd =
      (inputTokens / 1000) * pricing.inputPer1k +
      (outputTokens / 1000) * pricing.outputPer1k;

    try {
      db.prepare(`
        INSERT INTO task_metrics (id, task_id, llm_calls, input_tokens, output_tokens, web_searches, shell_commands, duration_ms, estimated_cost_usd, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        nanoid(),
        entry.taskId,
        llmCalls,
        inputTokens,
        outputTokens,
        webSearches,
        shellCommands,
        durationMs,
        estimatedCostUsd,
        new Date().toISOString()
      );
    } catch (err) {
      console.error(`Metrics record error: ${(err as Error).message}`);
    }
  }

  /**
   * Get metrics for a specific task.
   */
  getTaskMetrics(taskId: string): TaskMetricsEntry | undefined {
    const db = (this.store as any).db;
    if (!db) return undefined;

    try {
      const row = db.prepare(
        'SELECT * FROM task_metrics WHERE task_id = ? ORDER BY created_at DESC LIMIT 1'
      ).get(taskId) as {
        id: string;
        task_id: string;
        llm_calls: number;
        input_tokens: number;
        output_tokens: number;
        web_searches: number;
        shell_commands: number;
        duration_ms: number;
        estimated_cost_usd: number;
        created_at: string;
      } | undefined;

      if (!row) return undefined;

      return {
        taskId: row.task_id,
        llmCalls: row.llm_calls,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        webSearches: row.web_searches,
        shellCommands: row.shell_commands,
        durationMs: row.duration_ms,
        estimatedCostUsd: row.estimated_cost_usd,
        createdAt: row.created_at,
      };
    } catch (err) {
      console.error(`Metrics read error: ${(err as Error).message}`);
      return undefined;
    }
  }

  /**
   * Get aggregate statistics across all tasks.
   */
  getAggregateStats(): AggregateStats {
    const db = (this.store as any).db;
    if (!db) {
      return this.emptyStats();
    }

    try {
      const row = db.prepare(`
        SELECT
          COUNT(*) as totalTasks,
          COALESCE(SUM(llm_calls), 0) as totalLlmCalls,
          COALESCE(SUM(input_tokens), 0) as totalInputTokens,
          COALESCE(SUM(output_tokens), 0) as totalOutputTokens,
          COALESCE(SUM(web_searches), 0) as totalWebSearches,
          COALESCE(SUM(shell_commands), 0) as totalShellCommands,
          COALESCE(SUM(duration_ms), 0) as totalDurationMs,
          COALESCE(SUM(estimated_cost_usd), 0) as totalCostUsd
        FROM task_metrics
      `).get() as {
        totalTasks: number;
        totalLlmCalls: number;
        totalInputTokens: number;
        totalOutputTokens: number;
        totalWebSearches: number;
        totalShellCommands: number;
        totalDurationMs: number;
        totalCostUsd: number;
      };

      const totalTasks = row.totalTasks;
      const totalCostUsd = row.totalCostUsd;
      const totalDurationMs = row.totalDurationMs;

      // Get per-agent breakdown
      const byAgentRows = db.prepare(`
        SELECT
          task_id as agent_type,
          COUNT(*) as llmCalls,
          COALESCE(SUM(input_tokens), 0) as inputTokens,
          COALESCE(SUM(output_tokens), 0) as outputTokens,
          COALESCE(SUM(web_searches), 0) as webSearches,
          COALESCE(SUM(shell_commands), 0) as shellCommands,
          COALESCE(SUM(duration_ms), 0) as durationMs,
          COALESCE(SUM(estimated_cost_usd), 0) as estimatedCostUsd
        FROM task_metrics
        GROUP BY task_id
      `).all() as Array<{
        agent_type: string;
        llmCalls: number;
        inputTokens: number;
        outputTokens: number;
        webSearches: number;
        shellCommands: number;
        durationMs: number;
        estimatedCostUsd: number;
      }>;

      const byAgent: Record<string, CostBreakdown> = {};
      for (const r of byAgentRows) {
        byAgent[r.agent_type] = {
          llmCalls: r.llmCalls,
          inputTokens: r.inputTokens,
          outputTokens: r.outputTokens,
          webSearches: r.webSearches,
          shellCommands: r.shellCommands,
          durationMs: r.durationMs,
          estimatedCostUsd: r.estimatedCostUsd,
        };
      }

      return {
        totalTasks,
        totalLlmCalls: row.totalLlmCalls,
        totalInputTokens: row.totalInputTokens,
        totalOutputTokens: row.totalOutputTokens,
        totalWebSearches: row.totalWebSearches,
        totalShellCommands: row.totalShellCommands,
        totalDurationMs,
        totalCostUsd,
        avgCostPerTask: totalTasks > 0 ? totalCostUsd / totalTasks : 0,
        avgDurationMs: totalTasks > 0 ? totalDurationMs / totalTasks : 0,
        byAgent,
      };
    } catch (err) {
      console.error(`Metrics aggregate error: ${(err as Error).message}`);
      return this.emptyStats();
    }
  }

  private emptyStats(): AggregateStats {
    return {
      totalTasks: 0,
      totalLlmCalls: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalWebSearches: 0,
      totalShellCommands: 0,
      totalDurationMs: 0,
      totalCostUsd: 0,
      avgCostPerTask: 0,
      avgDurationMs: 0,
      byAgent: {},
    };
  }

  /**
   * Estimate cost for an LLM call.
   */
  estimateCost(tokens: number, model: string, isOutput: boolean = false): number {
    const pricing = PRICING[model] ?? PRICING['mcp_sampling'];
    const rate = isOutput ? pricing.outputPer1k : pricing.inputPer1k;
    return (tokens / 1000) * rate;
  }
}
