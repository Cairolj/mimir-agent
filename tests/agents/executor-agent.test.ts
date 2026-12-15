import { describe, it, expect } from 'vitest';
import { MessageBus } from '../../src/agents/bus.js';
import { ExecutorHandler } from '../../src/agents/handlers/executor.js';
import { ExecutorAgent } from '../../src/agents/handlers/executor-agent.js';

describe('ExecutorAgent', () => {
  it('executes executor steps and publishes step:done', async () => {
    const bus = new MessageBus();
    const published: any[] = [];
    bus.subscribe('step:done', (m) => published.push(m));

    const agent = new ExecutorAgent(bus, new ExecutorHandler(), undefined as any);
    await agent['cycle']([{
      channel: 'step:ready',
      sender: 'planner',
      payload: {
        taskId: 't1',
        step: { id: 's1', agentType: 'executor', command: 'echo hello', description: 'echo', dependsOn: [] },
      },
      timestamp: 1,
    }]);

    expect(published.length).toBe(1);
    expect(published[0].channel).toBe('step:done');
    expect(published[0].payload.status).toBe('success');
    expect(published[0].payload.output).toContain('hello');
    expect(published[0].payload.taskId).toBe('t1');
  });

  it('skips non-executor steps', async () => {
    const bus = new MessageBus();
    const published: any[] = [];
    bus.subscribe('step:done', (m) => published.push(m));

    const agent = new ExecutorAgent(bus, new ExecutorHandler(), undefined as any);
    await agent['cycle']([{
      channel: 'step:ready',
      sender: 'planner',
      payload: {
        taskId: 't1',
        step: { id: 's1', agentType: 'investigator', command: 'search: x', description: 'search', dependsOn: [] },
      },
      timestamp: 1,
    }]);

    expect(published.length).toBe(0);
  });
});
