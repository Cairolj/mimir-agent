import { describe, it, expect } from 'vitest';
import { MessageBus } from '../../src/agents/bus.js';
import { PlannerHandler } from '../../src/agents/handlers/planner.js';
import { ExecutorHandler } from '../../src/agents/handlers/executor.js';
import { ValidatorHandler } from '../../src/agents/handlers/validator.js';
import { CriticHandler } from '../../src/agents/handlers/critic.js';
import { PlannerAgent } from '../../src/agents/handlers/planner-agent.js';
import { ExecutorAgent } from '../../src/agents/handlers/executor-agent.js';
import { ValidatorAgent } from '../../src/agents/handlers/validator-agent.js';
import { CriticAgent } from '../../src/agents/handlers/critic-agent.js';
import { SupervisorAgent } from '../../src/agents/supervisor.js';

function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const loop = () => {
      if (condition()) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error('waitFor timeout'));
      setTimeout(loop, 20);
    };
    loop();
  });
}

describe('Collaboration (end-to-end via message bus)', () => {
  it('runs two concurrent tasks through the full agent pipeline', async () => {
    const bus = new MessageBus();

    const plannerHandler = new PlannerHandler(); // keyword fallback, no MCP server
    const plannerAgent = new PlannerAgent(bus, plannerHandler as any);
    const executorAgent = new ExecutorAgent(bus, new ExecutorHandler());
    const validatorAgent = new ValidatorAgent(bus, new ValidatorHandler());
    const criticAgent = new CriticAgent(bus, new CriticHandler());
    const supervisor = new SupervisorAgent(bus);

    // start() runs an infinite loop; fire-and-forget, then let the loops tick
    plannerAgent.start();
    executorAgent.start();
    validatorAgent.start();
    criticAgent.start();
    supervisor.start();
    await new Promise((r) => setTimeout(r, 100));

    try {
      const completes = new Map<string, any>();
      const fails = new Map<string, any>();
      bus.subscribe('task:complete', (m) => completes.set(m.payload.taskId, m));
      bus.subscribe('task:failed', (m) => fails.set(m.payload.taskId, m));

      bus.publish('task:new', 'external', { taskId: 'c1', description: 'echo alpha' });
      bus.publish('task:new', 'external', { taskId: 'c2', description: 'echo beta' });

      await waitFor(() => completes.size === 2, 8000);

      expect(completes.size).toBe(2);
      expect(completes.has('c1')).toBe(true);
      expect(completes.has('c2')).toBe(true);
      expect(fails.size).toBe(0);
      for (const [, m] of completes) {
        expect(m.channel).toBe('task:complete');
      }
    } finally {
      plannerAgent.stop();
      executorAgent.stop();
      validatorAgent.stop();
      criticAgent.stop();
      supervisor.stop();
    }
  });

  it('completes a multi-step dependent task (echo a && echo b)', async () => {
    const bus = new MessageBus();

    const plannerHandler = new PlannerHandler();
    const plannerAgent = new PlannerAgent(bus, plannerHandler as any);
    const executorAgent = new ExecutorAgent(bus, new ExecutorHandler());
    const validatorAgent = new ValidatorAgent(bus, new ValidatorHandler());
    const criticAgent = new CriticAgent(bus, new CriticHandler());
    const supervisor = new SupervisorAgent(bus);

    // start() runs an infinite loop; fire-and-forget, then let the loops tick
    plannerAgent.start();
    executorAgent.start();
    validatorAgent.start();
    criticAgent.start();
    supervisor.start();
    await new Promise((r) => setTimeout(r, 100));

    try {
      const completes = new Map<string, any>();
      bus.subscribe('task:complete', (m) => completes.set(m.payload.taskId, m));

      // '&&' produces two dependent steps: second waits for the first
      bus.publish('task:new', 'external', { taskId: 'd1', description: 'echo first && echo second' });

      await waitFor(() => completes.size === 1, 8000);

      expect(completes.size).toBe(1);
      expect(completes.has('d1')).toBe(true);
      expect(completes.get('d1')!.channel).toBe('task:complete');
    } finally {
      plannerAgent.stop();
      executorAgent.stop();
      validatorAgent.stop();
      criticAgent.stop();
      supervisor.stop();
    }
  });
});
