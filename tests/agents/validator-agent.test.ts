import { describe, it, expect } from 'vitest';
import { MessageBus } from '../../src/agents/bus.js';
import { ValidatorHandler } from '../../src/agents/handlers/validator.js';
import { ValidatorAgent } from '../../src/agents/handlers/validator-agent.js';

describe('ValidatorAgent', () => {
  it('publishes step:verified for clean output', async () => {
    const bus = new MessageBus();
    const verified: any[] = [];
    const failed: any[] = [];
    bus.subscribe('step:verified', (m) => verified.push(m));
    bus.subscribe('step:failed', (m) => failed.push(m));

    const agent = new ValidatorAgent(bus, new ValidatorHandler(), undefined as any);
    await agent['cycle']([{
      channel: 'step:done',
      sender: 'executor',
      payload: { taskId: 't1', stepId: 's1', output: 'all good', status: 'success' },
      timestamp: 1,
    }]);

    expect(verified.length).toBe(1);
    expect(verified[0].channel).toBe('step:verified');
    expect(verified[0].payload.verified).toBe(true);
    expect(failed.length).toBe(0);
  });

  it('publishes step:failed for error output', async () => {
    const bus = new MessageBus();
    const verified: any[] = [];
    const failed: any[] = [];
    bus.subscribe('step:verified', (m) => verified.push(m));
    bus.subscribe('step:failed', (m) => failed.push(m));

    const agent = new ValidatorAgent(bus, new ValidatorHandler(), undefined as any);
    await agent['cycle']([{
      channel: 'step:done',
      sender: 'executor',
      payload: { taskId: 't1', stepId: 's1', output: 'error: something failed', status: 'failure' },
      timestamp: 1,
    }]);

    expect(failed.length).toBe(1);
    expect(failed[0].channel).toBe('step:failed');
    expect(verified.length).toBe(0);
  });
});
