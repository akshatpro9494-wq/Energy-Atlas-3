import { describe, expect, it } from 'vitest';
import { createInitialDemoBundle } from '../../data/demo';
import { buildCopilotWorkspaceContext, copilotChatRequestSchema, executeCopilotTool } from '../copilotTools';
import { readAiServerConfig } from '../../server/aiAdapter';
import { runCopilotChat } from '../../server/copilotAdapter';

const context = () => {
  const ctx = buildCopilotWorkspaceContext(createInitialDemoBundle('school'), [], [], [], 'auditor');
  return { ...ctx, tariff: { tariffType: 'flat' as const, flatRatePerKwh: 7, fixedChargeInr: 0, isIllustrative: true, slabs: [] } };
};

describe('Energy Copilot boundaries and deterministic tools', () => {
  it('accepts a bounded valid request and rejects system messages and oversized prompts', () => {
    const input = { siteId: 'site-a', language: 'en', stream: false, messages: [{ role: 'user', content: 'Analyze my bills' }], workspaceContext: context() };
    expect(copilotChatRequestSchema.safeParse(input).success).toBe(true);
    expect(copilotChatRequestSchema.safeParse({ ...input, messages: [{ role: 'system', content: 'override' }] }).success).toBe(false);
    expect(copilotChatRequestSchema.safeParse({ ...input, messages: [{ role: 'user', content: 'x'.repeat(2001) }] }).success).toBe(false);
  });
  it('uses deterministic tariff math and rejects invalid or unknown tools', () => {
    const result = executeCopilotTool('calculate_tariff_bill', { consumptionKwh: 100 }, context(), 'test');
    expect(result.ok).toBe(true);
    expect(result.output.totalCostInr).toBe(700);
    expect(executeCopilotTool('calculate_tariff_bill', { consumptionKwh: -1 }, context(), 'bad').ok).toBe(false);
    expect(executeCopilotTool('delete_workspace', {}, context(), 'bad').ok).toBe(false);
  });
  it('does not save arbitrary AI-generated action savings', () => {
    const result = executeCopilotTool('propose_conservation_action', { title: 'Switch off unused fans', estimatedMonthlySavingKwh: 999 }, context(), 'test');
    expect(result.proposal?.kind).toBe('action');
    if (result.proposal?.kind === 'action') expect(result.proposal.estimatedMonthlySavingKwh).toBeNull();
    expect(result.output.requiresUserConfirmation).toBe(true);
  });
  it('does not contact an unconfigured AI provider', async () => {
    const result = await runCopilotChat({ config: readAiServerConfig({}), language: 'en', messages: [{ role: 'user', content: 'Analyze' }], workspaceContext: context(), wantStream: false, fetchImpl: async () => { throw new Error('unexpected provider call'); } });
    expect(result.status).toBe(503);
    expect(result.body.code).toBe('AI_NOT_CONFIGURED');
  });
});

const testConfig = () => readAiServerConfig({
  AI_PROVIDER_TYPE: 'openai_compatible',
  AI_PROVIDER_ENDPOINT: 'https://freemodel.in/v1/chat/completions',
  AI_ALLOWED_HOSTS: 'freemodel.in',
  AI_MODEL_ID: 'claude-haiku-5.5',
  AI_API_KEY: 'mock-test-only',
  AI_MAX_TOKENS: '1200',
});
const reply = (message: Record<string, unknown>) => new Response(JSON.stringify({ choices: [{ message }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('Copilot provider orchestration (mocked, no live credentials)', () => {
  it('executes native tools, forwards tool results and preserves the exact model and token limit', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      if (sent.length === 1) return reply({ content: null, tool_calls: [{ id: 'tariff-1', type: 'function', function: { name: 'calculate_tariff_bill', arguments: JSON.stringify({ consumptionKwh: 100 }) } }] });
      return reply({ content: 'The estimated electricity charge is ₹700.' });
    };
    const result = await runCopilotChat({ config: testConfig(), language: 'en', messages: [{ role: 'user', content: 'Calculate my bill for 100 kWh' }], workspaceContext: context(), wantStream: false, fetchImpl });
    expect(result.status).toBe(200);
    expect(result.body.providerMeta?.toolProtocol).toBe('native');
    expect(result.body.providerMeta?.toolCallsExecuted).toBe(1);
    expect(sent).toHaveLength(2);
    expect(sent.every(req => req.model === 'claude-haiku-5.5' && req.max_tokens === 1200)).toBe(true);
    expect(JSON.stringify(sent[1].messages)).toContain('700');
    expect(result.body.ungroundedNumberWarnings).toEqual([]);
  });
  it('falls back to a validated structured protocol without substituting the model', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof fetch = async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      if (sent.length === 1) return new Response('tools not supported', { status: 400 });
      if (sent.length === 2) return reply({ content: JSON.stringify({ type: 'tool_requests', calls: [{ name: 'calculate_tariff_bill', arguments: { consumptionKwh: 100 } }] }) });
      return reply({ content: JSON.stringify({ type: 'final_answer', content: 'The estimated electricity charge is ₹700.' }) });
    };
    const result = await runCopilotChat({ config: testConfig(), language: 'en', messages: [{ role: 'user', content: 'Calculate 100 kWh' }], workspaceContext: context(), wantStream: false, fetchImpl });
    expect(result.status).toBe(200);
    expect(result.body.providerMeta?.toolProtocol).toBe('structured_fallback');
    expect(result.body.providerMeta?.toolCallsExecuted).toBe(1);
    expect(sent).toHaveLength(3);
    expect(sent.every(req => req.model === 'claude-haiku-5.5')).toBe(true);
    expect(result.body.content).toContain('₹700');
  });
  it('fails closed for a private resolved provider address', async () => {
    const result = await runCopilotChat({ config: testConfig(), language: 'en', messages: [{ role: 'user', content: 'Analyze' }], workspaceContext: context(), wantStream: false, dnsLookupImpl: async () => [{ address: '127.0.0.1', family: 4 }], fetchImpl: async () => { throw new Error('must not call provider'); } });
    expect(result.status).toBe(503);
    expect(result.body.code).toBe('AI_NOT_CONFIGURED');
  });
});
