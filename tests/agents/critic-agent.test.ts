import { describe, it, expect } from 'vitest';
import { MessageBus } from '../../src/agents/bus.js';
import { CriticHandler } from '../../src/agents/handlers/critic.js';
import { CriticAgent } from '../../src/agents/handlers/critic-agent.js';

describe('CriticAgent', () => {
  it('publishes step:reviewed with a score', async () => {
    const bus = new MessageBus();
    const reviewed: any[] = [];
    bus.subscribe('step:reviewed', (m) => reviewed.push(m));

    const agent = new CriticAgent(bus, new CriticHandler(), undefined as any);
    await agent['cycle']([{
      channel: 'step:verified',
      sender: 'validator',
      payload: { taskId: 't1', stepId: 's1', output: 'clean output here' },
      timestamp: 1,
    }]);

    expect(reviewed.length).toBe(1);
    expect(reviewed[0].channel).toBe('step:reviewed');
    expect(typeof reviewed[0].payload.score).toBe('number');
    expect(reviewed[0].payload.taskId).toBe('t1');
  });
});
