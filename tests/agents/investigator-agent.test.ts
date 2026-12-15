import { describe, it, expect } from 'vitest';
import { MessageBus } from '../../src/agents/bus.js';
import { InvestigatorHandler } from '../../src/agents/handlers/investigator.js';
import { InvestigatorAgent } from '../../src/agents/handlers/investigator-agent.js';

describe('InvestigatorAgent', () => {
  it('publishes failure when no WebSearchService for search: commands', async () => {
    const bus = new MessageBus();
    const published: any[] = [];
    bus.subscribe('step:done', (m) => published.push(m));

    const agent = new InvestigatorAgent(bus, new InvestigatorHandler(), undefined as any);
    await agent['cycle']([{
      channel: 'step:ready',
      sender: 'planner',
      payload: {
        taskId: 't1',
        step: { id: 's1', agentType: 'investigator', command: 'search: nodejs', description: 'search', dependsOn: [] },
      },
      timestamp: 1,
    }]);

    expect(published.length).toBe(1);
    expect(published[0].channel).toBe('step:done');
    expect(published[0].payload.status).toBe('failure');
  });

  it('skips non-investigator steps', async () => {
    const bus = new MessageBus();
    const published: any[] = [];
    bus.subscribe('step:done', (m) => published.push(m));

    const agent = new InvestigatorAgent(bus, new InvestigatorHandler(), undefined as any);
    await agent['cycle']([{
      channel: 'step:ready',
      sender: 'planner',
      payload: {
        taskId: 't1',
        step: { id: 's1', agentType: 'executor', command: 'echo x', description: 'echo', dependsOn: [] },
      },
      timestamp: 1,
    }]);

    expect(published.length).toBe(0);
  });
});
