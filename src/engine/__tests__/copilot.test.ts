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
