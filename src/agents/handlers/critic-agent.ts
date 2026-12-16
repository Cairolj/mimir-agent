import { AutonomousAgent } from '../agent.js';
import { MessageBus, Message } from '../bus.js';
import { CriticHandler } from './critic.js';
import type { TaskStep, StepResult } from '../types.js';

const IN_CHANNEL = 'step:verified';
const OUT_CHANNEL = 'step:reviewed';

const PRIORITY_WEIGHT: Record<string, number> = { high: 3, normal: 2, low: 1 };

export class CriticAgent extends AutonomousAgent {
  readonly agentType = 'critic';
  private handler: CriticHandler;
  private pending: Message[] = [];

  constructor(bus: MessageBus, handler: CriticHandler, llm?: any) {
    super(bus, llm);
    this.handler = handler;
    bus.subscribe(IN_CHANNEL, (msg) => this.pending.push(msg));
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
      const { taskId, stepId, output, priority } = msg.payload as {
        taskId: string;
        stepId: string;
        output: string;
        priority?: string;
      };
      const review = this.handler.review(output, [], 0);
      this.bus.publish(OUT_CHANNEL, this.agentType, {
        taskId,
        stepId,
        score: review.score,
        issues: review.issues,
        summary: review.summary,
        priority: priority ?? 'normal',
      });
    }
  }
}
