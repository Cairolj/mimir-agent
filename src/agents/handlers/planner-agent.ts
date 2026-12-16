import { AutonomousAgent } from '../agent.js';
import { MessageBus, Message } from '../bus.js';
import { PlannerHandler } from './planner.js';
import type { TaskStep } from '../types.js';

const PRIORITY_WEIGHT: Record<string, number> = { high: 3, normal: 2, low: 1 };

export class PlannerAgent extends AutonomousAgent {
  readonly agentType = 'planner';
  private planner: PlannerHandler;
  private pending: Message[] = [];

  constructor(bus: MessageBus, planner: PlannerHandler, llm?: any) {
    super(bus, llm);
    this.planner = planner;
    bus.subscribe('task:new', (msg) => this.pending.push(msg));
  }

  protected poll(): Message[] {
    const msgs = [...this.pending];
    this.pending = [];
    // Sort by priority (high first)
    msgs.sort((a, b) => {
      const pa = (a.payload as { priority?: string }).priority ?? 'normal';
      const pb = (b.payload as { priority?: string }).priority ?? 'normal';
      return PRIORITY_WEIGHT[pb] - PRIORITY_WEIGHT[pa];
    });
    return msgs;
  }

  protected async cycle(messages: Message[]): Promise<void> {
    for (const msg of messages) {
      const { taskId, description, priority } = msg.payload as {
        taskId: string;
        description: string;
        priority?: string;
      };
      const steps = await this.planner.decompose(description);
      for (const step of steps) {
        this.bus.publish('step:ready', this.agentType, { taskId, step, priority: priority ?? 'normal' });
      }
    }
  }
}
