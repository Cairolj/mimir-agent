import { describe, it, expect, vi } from 'vitest';
import { MessageBus } from '../../src/agents/bus.js';
import { PlannerHandler } from '../../src/agents/handlers/planner.js';
import { PlannerAgent } from '../../src/agents/handlers/planner-agent.js';

describe('PlannerAgent', () => {
  it('decomposes a task and publishes step:ready for each step', async () => {
    const bus = new MessageBus();
    const published: any[] = [];
    bus.subscribe('step:ready', (msg) => published.push(msg));

    const planner = new PlannerHandler(); // no mcpServer -> keyword fallback
    const agent = new PlannerAgent(bus, planner as any);

    // Manually feed a task:new message (simulating poll)
    agent['cycle']([{ channel: 'task:new', sender: 'supervisor', payload: { taskId: 't1', description: 'echo hello && echo world' }, timestamp: 1 }]);

    await new Promise((r) => setTimeout(r, 10));

    expect(published.length).toBeGreaterThanOrEqual(1);
    const channels = published.map((m) => m.channel);
    expect(channels.every((c) => c === 'step:ready')).toBe(true);
    expect(published[0].payload.step.id).toBeDefined();
    expect(published[0].payload.step.agentType).toBe('executor');
  });
});
