import { AgentRuntimeRenderer } from '../../src/configuration/agent-runtime-renderer.js';
import { createProductionRuntimeBindings } from '../../src/configuration/production-runtime-bindings.js';
import { parseAnyFusionConfigurationV2 } from '../../src/configuration/schema.js';

/** One auto-routed analyst with a different model for each reasoning level. */
export async function preparePiReasoningFixture(root: string, baseUrl: string) {
  const levels = ['high', 'medium', 'low', 'xhigh', 'auto', 'disabled'];
  const config = parseAnyFusionConfigurationV2({
    schemaVersion: 2, runtimePolicy: {}, gateway: {},
    providers: { p: { protocol: 'openai-compatible', baseUrl,
      region: 'international', enabled: true, apiKeyRef: 'file-secret:fixture' } },
    models: Object.fromEntries(levels.map(reasoning => [reasoning, {
      providerRef: 'p', modelId: `model-${reasoning}`, reasoning, capabilities: [], enabled: true,
    }])),
    harnesses: { pi: { kind: 'executor', transport: 'local-cli', driverId: 'pi-cli', command: 'pi',
      args: [], supportsProbe: true, supportsAbort: true, supportsContinuation: false, enabled: true } },
    agentClasses: { analyst: { kind: 'executor', harnessRef: 'pi', generatedRuntimeRef: 'analyst',
      permissionProfileRef: 'standard', enabled: true,
      modelPolicy: { mode: 'auto', allowedModelRefs: levels, defaultModelRef: 'high' } } },
    permissionProfiles: { standard: { profileId: 'standard-agent', version: 1, parameters: {} } },
  });
  const snapshot = { revisionId: 'rev', contentHash: 'fixture', config };
  const readOnly = async () => { throw new Error('Unexpected credential change'); };
  const bindings = createProductionRuntimeBindings({ snapshot,
    secretStore: { get: async () => 'fixture', put: readOnly, delete: readOnly } });
  await new AgentRuntimeRenderer(root).render(snapshot);

  async function resolve(modelRef: string) {
    const binding = { agentClassRef: 'analyst', harnessRef: 'pi', configurationRevision: 'rev',
      providerRef: 'p', modelRef, permissionProfileRef: 'standard' };
    const runtime = await bindings.getRuntimeBinding(binding);
    const modelId = config.models[modelRef].modelId;
    return { binding, runtime, modelId };
  }
  return { levels, resolve };
}
