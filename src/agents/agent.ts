import { MessageBus, type Message, type MessageHandler } from './bus.js';

export abstract class AutonomousAgent {
  abstract readonly agentType: string;
  protected running = false;

  constructor(protected bus: MessageBus, protected llm: any) {}

  async start(): Promise<void> {
    this.running = true;
    while (this.running) {
      const messages = this.poll();
      if (messages.length === 0) {
        await AutonomousAgent.sleep(50);
        continue;
      }
      await this.cycle(messages);
    }
  }

  stop(): void {
    this.running = false;
  }

  protected abstract poll(): Message[];
  protected abstract cycle(messages: Message[]): Promise<void>;

  static sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
