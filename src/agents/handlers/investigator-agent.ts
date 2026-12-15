import { AutonomousAgent } from '../agent.js';
import { MessageBus, Message } from '../bus.js';
import { InvestigatorHandler } from './investigator.js';
import type { TaskStep, StepResult } from '../types.js';

const IN_CHANNEL = 'step:ready';
const OUT_CHANNEL = 'step:done';

export class InvestigatorAgent extends AutonomousAgent {
  readonly agentType = 'investigator';
  private handler: InvestigatorHandler;
  private pending: Message[] = [];

  constructor(bus: MessageBus, handler: InvestigatorHandler, llm?: any) {
    super(bus, llm);
    this.handler = handler;
    bus.subscribe(IN_CHANNEL, (msg) => this.pending.push(msg));
  }

  protected poll(): Message[] {
    const msgs = this.pending;
    this.pending = [];
    return msgs;
  }

  private isInvestigatorStep(step: TaskStep): boolean {
    if (step.agentType === 'investigator') return true;
    const cmd = step.command;
    return cmd.startsWith('http://') || cmd.startsWith('https://') || cmd.startsWith('search:');
  }

  protected async cycle(messages: Message[]): Promise<void> {
    for (const msg of messages) {
      const { taskId, step } = msg.payload as { taskId: string; step: TaskStep };
      if (!this.isInvestigatorStep(step)) continue;
      const result = await this.handler.execute(step);
      this.bus.publish(OUT_CHANNEL, this.agentType, {
        taskId,
        stepId: result.stepId,
        output: result.output,
        error: result.error,
        duration: result.duration,
        status: result.status,
        agentType: result.agentType,
        agentId: result.agentId,
      });
    }
  }
}
