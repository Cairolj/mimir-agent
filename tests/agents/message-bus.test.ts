import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MessageBus } from '../../src/agents/bus.js';

describe('MessageBus', () => {
  let bus: MessageBus;

  beforeEach(() => {
    bus = new MessageBus();
  });

  it('delivers a published message to a single subscriber', () => {
    const handler = vi.fn();
    const unsubscribe = bus.subscribe('task:new', handler);

    bus.publish('task:new', 'supervisor', { taskId: 't1' });

    expect(handler).toHaveBeenCalledTimes(1);
    const msg = handler.mock.calls[0][0];
    expect(msg.channel).toBe('task:new');
    expect(msg.sender).toBe('supervisor');
    expect(msg.payload).toEqual({ taskId: 't1' });
    expect(typeof msg.timestamp).toBe('number');

    unsubscribe();
  });

  it('delivers to multiple subscribers on the same channel', () => {
    const h1 = vi.fn();
    const h2 = vi.fn();
    bus.subscribe('step:done', h1);
    bus.subscribe('step:done', h2);

    bus.publish('step:done', 'executor', { stepId: 's1' });

    expect(h1).toHaveBeenCalledTimes(1);
    expect(h2).toHaveBeenCalledTimes(1);
  });

  it('stops delivering after unsubscribe', () => {
    const handler = vi.fn();
    const unsubscribe = bus.subscribe('step:ready', handler);

    bus.publish('step:ready', 'planner', { stepId: 's1' });
    expect(handler).toHaveBeenCalledTimes(1);

    unsubscribe();
    bus.publish('step:ready', 'planner', { stepId: 's2' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('publishing to a channel with no subscribers does not throw', () => {
    expect(() => bus.publish('unknown:channel', 'nobody', {})).not.toThrow();
  });

  it('unsubscribing a handler that was never subscribed is a no-op', () => {
    const handler = vi.fn();
    expect(() => bus.unsubscribe('task:new', handler)).not.toThrow();
  });

  it('supports multiple independent channels', () => {
    const taskHandler = vi.fn();
    const stepHandler = vi.fn();
    bus.subscribe('task:new', taskHandler);
    bus.subscribe('step:done', stepHandler);

    bus.publish('task:new', 'supervisor', { taskId: 't1' });
    bus.publish('step:done', 'executor', { stepId: 's1' });

    expect(taskHandler).toHaveBeenCalledTimes(1);
    expect(stepHandler).toHaveBeenCalledTimes(1);
    expect(taskHandler.mock.calls[0][0].payload).toEqual({ taskId: 't1' });
    expect(stepHandler.mock.calls[0][0].payload).toEqual({ stepId: 's1' });
  });
});
