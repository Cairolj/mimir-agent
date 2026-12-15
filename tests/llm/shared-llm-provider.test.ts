import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SharedLLMProvider, FallbackProvider } from '../../src/agents/llm.js';
import { MessageBus } from '../../src/agents/bus.js';

describe('SharedLLMProvider', () => {
  const originalEnv = process.env.MIMIR_LLM_PROVIDER;

  beforeEach(() => {
    delete process.env.MIMIR_LLM_PROVIDER;
  });

  afterEach(() => {
    if (originalEnv !== undefined) {
      process.env.MIMIR_LLM_PROVIDER = originalEnv;
    } else {
      delete process.env.MIMIR_LLM_PROVIDER;
    }
  });

  it('uses fallback provider when no LLM config is set', async () => {
    const provider = new SharedLLMProvider();
    const steps = await provider.decompose('echo hello');
    expect(steps.length).toBeGreaterThan(0);
    expect(steps[0].agentType).toBe('executor');
    expect(steps[0].command).toBe('echo hello');
  });

  it('falls back to keyword decomposition for search: commands', async () => {
    const provider = new SharedLLMProvider();
    const steps = await provider.decompose('search: node.js');
    expect(steps.length).toBe(1);
    expect(steps[0].agentType).toBe('investigator');
    expect(steps[0].command).toBe('search: node.js');
  });

  it('falls back to keyword decomposition for http URLs', async () => {
    const provider = new SharedLLMProvider();
    const steps = await provider.decompose('https://example.com');
    expect(steps.length).toBe(1);
    expect(steps[0].agentType).toBe('investigator');
    expect(steps[0].command).toBe('https://example.com');
  });

  it('splits && commands into dependent steps', async () => {
    const provider = new SharedLLMProvider();
    const steps = await provider.decompose('echo first && echo second');
    expect(steps.length).toBe(2);
    expect(steps[0].agentType).toBe('executor');
    expect(steps[1].agentType).toBe('executor');
    expect(steps[1].dependsOn).toContain(steps[0].id);
  });

  it('FallbackProvider can be used independently', async () => {
    const provider = new FallbackProvider();
    const steps = await provider.decompose('npm install');
    expect(steps.length).toBe(1);
    expect(steps[0].agentType).toBe('executor');
    expect(steps[0].command).toBe('npm install');
  });

  it('uses SamplingProvider when mcpServer is provided and no external config', async () => {
    const mcpServer = {
      createMessage: vi.fn().mockResolvedValue({
        content: {
          type: 'text',
          text: JSON.stringify([{ agentType: 'executor', command: 'node --version', description: 'check version', dependsOn: [] }]),
        },
      }),
    } as any;

    const provider = new SharedLLMProvider(mcpServer);
    const steps = await provider.decompose('check node version');

    expect(mcpServer.createMessage).toHaveBeenCalledTimes(1);
    expect(steps.length).toBe(1);
    expect(steps[0].agentType).toBe('executor');
    expect(steps[0].command).toBe('node --version');
  });

  it('falls back to keywords when external provider is configured but unavailable', async () => {
    process.env.MIMIR_LLM_PROVIDER = 'ollama';

    const provider = new SharedLLMProvider();
    // OllamaProvider intentará conectar a localhost:11434, que no está disponible.
    // El SharedLLMProvider debe hacer fallback a keywords (no rechazar).
    const steps = await provider.decompose('echo hello');
    expect(steps.length).toBeGreaterThan(0);
    expect(steps[0].agentType).toBe('executor');
    expect(steps[0].command).toBe('echo hello');
  });
});
