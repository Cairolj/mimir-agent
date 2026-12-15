import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MessageBus } from '../../src/agents/bus.js';
import { AutonomousAgent } from '../../src/agents/agent.js';

class TestAgent extends AutonomousAgent {
  readonly agentType = 'test';
  cycles = 0;
  lastMessages: any[] = [];

  protected poll() {
    return this._messages;
  }

  protected async cycle(messages: any[]) {
    this.cycles++;
    this.lastMessages = messages;
    if (this._stopAfterCycle) {
      this.stop();
    }
  }

  _messages: any[] = [];
  _stopAfterCycle = false;
}

describe('AutonomousAgent', () => {
  let bus: MessageBus;
  let agent: TestAgent;

  beforeEach(() => {
    bus = new MessageBus();
    agent = new TestAgent(bus, undefined as any);
  });

  it('runs one cycle when messages are available', async () => {
    agent._messages = [{ channel: 'task:new', sender: 'ext', payload: {}, timestamp: 1 }];
    agent._stopAfterCycle = true;

    await agent.start();

    expect(agent.cycles).toBe(1);
    expect(agent.lastMessages.length).toBe(1);
  });

  it('stops when stop() is called', async () => {
    agent._messages = [{ channel: 'task:new', sender: 'ext', payload: {}, timestamp: 1 }];
    agent._stopAfterCycle = false;

    // start in background, stop immediately
    const promise = agent.start();
    agent.stop();
    await promise;

    expect(agent.cycles).toBeLessThanOrEqual(1);
  });

  it('sleeps between empty cycles and keeps running', async () => {
    let calls = 0;
    const originalSleep = (AutonomousAgent as any).sleep;
    (AutonomousAgent as any).sleep = async () => {
      calls++;
      if (calls > 2) agent.stop();
    };

    agent.start();
    await new Promise((r) => setTimeout(r, 50));
    (AutonomousAgent as any).sleep = originalSleep;

    expect(agent.cycles).toBe(0); // no messages -> no cycle
  });
});
