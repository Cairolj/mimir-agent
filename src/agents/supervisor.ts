import { AutonomousAgent } from './agent.js';
import { MessageBus, Message } from './bus.js';
import type { TaskStep } from './types.js';

export interface StepRecord {
  step: TaskStep;
  status: 'pending' | 'done' | 'failed';
  retries: number;
}

export interface TaskState {
  id: string;
  description: string;
  priority: 'high' | 'normal' | 'low';
  steps: Map<string, StepRecord>;
  completed: Set<string>;
  result: 'success' | 'failure' | null;
  error?: string;
  lastActivity: number;
}

const MAX_RETRIES = 3;
const IDLE_TIMEOUT_MS = 60_000;
const HEARTBEAT_MS = 1_000;

const PRIORITY_WEIGHT: Record<string, number> = { high: 3, normal: 2, low: 1 };

export class SupervisorAgent extends AutonomousAgent {
  readonly agentType = 'supervisor';
  private tasks = new Map<string, TaskState>();
  private timer: NodeJS.Timeout | null = null;
  private maxConcurrentTasks = 5;
  private maxConcurrentPerAgent = 3;
  private runningTaskCount = 0;
  private agentConcurrency = new Map<string, number>();

  constructor(bus: MessageBus, llm?: any) {
    super(bus, llm);
    this.subscribeAll();
    this.startHeartbeat();
  }

  private subscribeAll(): void {
    this.bus.subscribe('task:new', (m) => this.onTaskNew(m));
    this.bus.subscribe('step:ready', (m) => this.onStepReady(m));
    this.bus.subscribe('step:done', (m) => this.onStepDone(m));
    this.bus.subscribe('step:verified', (m) => this.onStepVerified(m));
    this.bus.subscribe('step:failed', (m) => this.onStepFailed(m));
    this.bus.subscribe('step:reviewed', (m) => this.onStepReviewed(m));
  }

  private startHeartbeat(): void {
    this.timer = setInterval(() => this.checkIdle(), HEARTBEAT_MS);
    if (this.timer.unref) this.timer.unref();
  }

  protected poll(): Message[] { return []; } // reactive via subscriptions
  protected async cycle(): Promise<void> { /* no-op */ }

  private onTaskNew(msg: Message): void {
    const { taskId, description, priority = 'normal' } = msg.payload as {
      taskId: string;
      description: string;
      priority?: 'high' | 'normal' | 'low';
    };
    const now = Date.now();
    this.tasks.set(taskId, {
      id: taskId,
      description,
      priority: (priority as 'high' | 'normal' | 'low') ?? 'normal',
      steps: new Map(),
      completed: new Set(),
      result: null,
      lastActivity: now,
    });
  }

  /**
   * Get task priority weight for sorting (higher = more important).
   */
  getTaskPriority(taskId: string): number {
    const task = this.tasks.get(taskId);
    return task ? PRIORITY_WEIGHT[task.priority] : PRIORITY_WEIGHT.normal;
  }

  /**
   * Check if we can start more tasks (concurrency limit).
   */
  canStartTask(agentType?: string): boolean {
    if (this.runningTaskCount >= this.maxConcurrentTasks) return false;
    if (agentType) {
      const agentCount = this.agentConcurrency.get(agentType) ?? 0;
      if (agentCount >= this.maxConcurrentPerAgent) return false;
    }
    return true;
  }

  /**
   * Increment running task counters.
   */
  startTask(agentType: string): void {
    this.runningTaskCount++;
    const current = this.agentConcurrency.get(agentType) ?? 0;
    this.agentConcurrency.set(agentType, current + 1);
  }

  /**
   * Decrement running task counters.
   */
  endTask(agentType: string): void {
    this.runningTaskCount = Math.max(0, this.runningTaskCount - 1);
    if (agentType) {
      const current = this.agentConcurrency.get(agentType) ?? 0;
      this.agentConcurrency.set(agentType, Math.max(0, current - 1));
    }
  }

  /**
   * Get concurrency stats.
   */
  getConcurrencyStats() {
    return {
      runningTaskCount: this.runningTaskCount,
      maxConcurrentTasks: this.maxConcurrentTasks,
      maxConcurrentPerAgent: this.maxConcurrentPerAgent,
      agentConcurrency: Object.fromEntries(this.agentConcurrency),
    };
  }

  private onStepReady(msg: Message): void {
    const { taskId, step } = msg.payload as { taskId: string; step: TaskStep };
    const task = this.tasks.get(taskId);
    if (!task) return;
    if (!task.steps.has(step.id)) {
      task.steps.set(step.id, { step, status: 'pending', retries: 0 });
    }
    task.lastActivity = Date.now();
  }

  private onStepDone(msg: Message): void {
    const { taskId, stepId } = msg.payload as { taskId: string; stepId: string };
    const task = this.tasks.get(taskId);
    if (!task) return;
    // step:done solo actualiza actividad. La finalización se decide tras step:reviewed.
    task.lastActivity = Date.now();
  }

  private onStepVerified(msg: Message): void {
    const { taskId, stepId } = msg.payload as { taskId: string; stepId: string };
    const task = this.tasks.get(taskId);
    if (!task) return;
    task.completed.add(stepId);
    task.lastActivity = Date.now();
  }

  private onStepFailed(msg: Message): void {
    const { taskId, stepId } = msg.payload as { taskId: string; stepId: string };
    const task = this.tasks.get(taskId);
    if (!task) return;
    const rec = task.steps.get(stepId);
    if (!rec) return;
    rec.retries++;
    task.lastActivity = Date.now();
    if (rec.retries < MAX_RETRIES) {
      rec.status = 'pending';
      task.completed.delete(stepId);
      // republicar para reintento
      this.bus.publish('step:ready', this.agentType, { taskId, step: rec.step });
    } else {
      rec.status = 'failed';
      this.failTask(task, `step ${stepId} failed after ${MAX_RETRIES} retries`);
    }
  }

  private onStepReviewed(msg: Message): void {
    const { taskId, stepId } = msg.payload as { taskId: string; stepId: string };
    const task = this.tasks.get(taskId);
    if (!task) return;
    const rec = task.steps.get(stepId);
    if (rec) rec.status = 'done';
    task.completed.add(stepId);
    task.lastActivity = Date.now();
    this.maybeComplete(task);
  }

  private maybeComplete(task: TaskState): void {
    if (task.result !== null) return;
    const allSteps = Array.from(task.steps.values());
    if (allSteps.length === 0) return;
    const allDone = allSteps.every((r) => r.status === 'done');
    if (allDone && allSteps.length === task.completed.size) {
      this.completeTask(task);
    }
  }

  private completeTask(task: TaskState): void {
    task.result = 'success';
    this.endTask('supervisor');
    this.bus.publish('task:complete', this.agentType, { taskId: task.id, results: Array.from(task.steps.values()).map((r) => ({ stepId: r.step.id, status: r.status })) });
  }

  private failTask(task: TaskState, error: string): void {
    task.result = 'failure';
    task.error = error;
    this.endTask('supervisor');
    this.bus.publish('task:failed', this.agentType, { taskId: task.id, error });
  }

  private checkIdle(): void {
    const now = Date.now();
    for (const task of this.tasks.values()) {
      if (task.result !== null) continue;
      if (now - task.lastActivity > IDLE_TIMEOUT_MS) {
        this.failTask(task, `idle timeout (no progress for ${IDLE_TIMEOUT_MS}ms)`);
      }
    }
  }

  getTask(taskId: string): TaskState | undefined {
    return this.tasks.get(taskId);
  }

  getTasks(): TaskState[] {
    return Array.from(this.tasks.values());
  }
}
