import { AutonomousAgent } from '../agent.js';
import { MessageBus, Message } from '../bus.js';
import { ValidatorHandler } from './validator.js';
import type { TaskStep, StepResult } from '../types.js';

const IN_CHANNEL = 'step:done';
const VERIFIED_CHANNEL = 'step:verified';
const FAILED_CHANNEL = 'step:failed';

const PRIORITY_WEIGHT: Record<string, number> = { high: 3, normal: 2, low: 1 };

export class ValidatorAgent extends AutonomousAgent {
  readonly agentType = 'validator';
  private handler: ValidatorHandler;
  private pending: Message[] = [];

  constructor(bus: MessageBus, handler: ValidatorHandler, llm?: any) {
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
      const { taskId, stepId, output, error, duration, status, agentType, agentId, priority } =
        msg.payload as { taskId: string; stepId: string; output: string; error?: string; duration: number; status: 'success' | 'failure'; agentType: string; agentId: string; priority?: string };

      const validation = this.handler.validate(output, error ?? '');
      const passed = validation.status === 'success' && status === 'success';

      if (passed) {
        this.bus.publish(VERIFIED_CHANNEL, this.agentType, {
          taskId,
          stepId,
          output,
          verified: true,
          duration,
          status,
          agentType,
          agentId,
          priority: priority ?? 'normal',
        });
      } else {
        this.bus.publish(FAILED_CHANNEL, this.agentType, {
          taskId,
          stepId,
          output,
          error: error ?? 'validation failed',
          duration,
          status,
          agentType,
          agentId,
          checks: validation.checks,
          priority: priority ?? 'normal',
        });
      }
    }
  }
}
