import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MessageBus } from '../../src/agents/bus.js';
import { SupervisorAgent } from '../../src/agents/supervisor.js';

describe('SupervisorAgent', () => {
  let bus: MessageBus;
    let supervisor: SupervisorAgent;

  beforeEach(() => {
    bus = new MessageBus();
    supervisor = new SupervisorAgent(bus, undefined as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('completes a task through the full step lifecycle', async () => {
    const completed: any[] = [];
    const failed: any[] = [];
    bus.subscribe('task:complete', (m) => completed.push(m));
    bus.subscribe('task:failed', (m) => failed.push(m));

    bus.publish('task:new', 'external', { taskId: 't1', description: 'demo task' });
    // planner registers steps via step:ready
    bus.publish('step:ready', 'planner', { taskId: 't1', step: { id: 's1', agentType: 'executor', command: 'echo a', description: 'a', dependsOn: [] } });
    bus.publish('step:ready', 'planner', { taskId: 't1', step: { id: 's2', agentType: 'executor', command: 'echo b', description: 'b', dependsOn: ['s1'] } });

    // executor finishes both
    bus.publish('step:done', 'executor', { taskId: 't1', stepId: 's1', output: 'ok', status: 'success' });
    bus.publish('step:done', 'executor', { taskId: 't1', stepId: 's2', output: 'ok', status: 'success' });
    // validator verifies
    bus.publish('step:verified', 'validator', { taskId: 't1', stepId: 's1' });
    bus.publish('step:verified', 'validator', { taskId: 't1', stepId: 's2' });
    // critic reviews
    bus.publish('step:reviewed', 'critic', { taskId: 't1', stepId: 's1' });
    bus.publish('step:reviewed', 'critic', { taskId: 't1', stepId: 's2' });

    expect(completed.length).toBe(1);
    expect(completed[0].channel).toBe('task:complete');
    expect(completed[0].payload.taskId).toBe('t1');
    expect(failed.length).toBe(0);
  });

  it('fails a task after 3 retries on a failing step', async () => {
    const failed: any[] = [];
    bus.subscribe('task:failed', (m) => failed.push(m));

    bus.publish('task:new', 'external', { taskId: 't2', description: 'flaky task' });
    bus.publish('step:ready', 'planner', { taskId: 't2', step: { id: 's1', agentType: 'executor', command: 'flaky', description: 'f', dependsOn: [] } });

    // step fails 3 times -> each step:failed increments retries and republishes step:ready
    for (let i = 0; i < 3; i++) {
      bus.publish('step:failed', 'validator', { taskId: 't2', stepId: 's1' });
    }

    expect(failed.length).toBe(1);
    expect(failed[0].channel).toBe('task:failed');
    expect(failed[0].payload.taskId).toBe('t2');
    expect(failed[0].payload.error).toContain('after 3 retries');
  });

  it('fails an idle task after the timeout', async () => {
    vi.useFakeTimers();
    const idleBus = new MessageBus();
    const idleSup = new SupervisorAgent(idleBus, undefined as any);
    const failed: any[] = [];
    idleBus.subscribe('task:failed', (m) => failed.push(m));

    idleBus.publish('task:new', 'external', { taskId: 't3', description: 'idle task' });
    idleBus.publish('step:ready', 'planner', { taskId: 't3', step: { id: 's1', agentType: 'executor', command: 'echo x', description: 'x', dependsOn: [] } });

    // advance past the idle timeout, then run the heartbeat check
    vi.advanceTimersByTime(60_001);
    (idleSup as any).checkIdle();

    expect(failed.length).toBe(1);
    expect(failed[0].channel).toBe('task:failed');
    expect(failed[0].payload.error).toContain('idle timeout');
    vi.useRealTimers();
  });
});
