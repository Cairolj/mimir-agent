import { exec } from 'child_process';
import { nanoid } from 'nanoid';
import type { TaskStep, StepResult } from '../types.js';
import { ResultCache } from '../../cache/ResultCache.js';

export class ExecutorHandler {
  private timeoutMs: number;
  private cache: ResultCache | null = null;

  constructor(timeoutMs = 30_000, cache?: ResultCache) {
    this.timeoutMs = timeoutMs;
    this.cache = cache ?? null;
  }

  get type() { return 'executor' as const; }

  execute(step: TaskStep): Promise<StepResult> {
    // Check cache for identical command
    const cacheKey = ResultCache.hash(step.command);
    if (this.cache) {
      const cached = this.cache.get<StepResult>(cacheKey);
      if (cached) {
        return Promise.resolve({
          ...cached.result,
          stepId: step.id,
          agentId: `executor-${nanoid(8)}`,
          duration: cached.result.duration,
        });
      }
    }

    return new Promise((resolve) => {
      const start = Date.now();
      const child = exec(step.command, { timeout: this.timeoutMs, windowsHide: true }, (error, stdout, stderr) => {
        const duration = Date.now() - start;
        let result: StepResult;
        if (error) {
          const isTimeout = !!error.killed || error.message.includes('timeout');
          result = {
            stepId: step.id,
            agentId: `executor-${nanoid(8)}`,
            agentType: 'executor',
            status: 'failure',
            output: stderr || stdout,
            error: isTimeout ? `timeout after ${this.timeoutMs}ms` : error.message,
            duration,
          };
        } else {
          result = {
            stepId: step.id,
            agentId: `executor-${nanoid(8)}`,
            agentType: 'executor',
            status: 'success',
            output: stdout,
            duration,
          };
        }

        // Cache successful results
        if (this.cache && result.status === 'success') {
          this.cache.set(cacheKey, step.command, result, 3_600_000); // 1 hour TTL
        }

        resolve(result);
      });
    });
  }

  /**
   * Invalidate cache entry for a specific command.
   */
  invalidateCache(command: string): boolean {
    if (!this.cache) return false;
    return this.cache.invalidate(ResultCache.hash(command));
  }
}
