import { buildConfigurationCatalog } from '../routing/configuration-catalog.js';
import { compileExecutorCapabilityProfile } from '../routing/executor-capability-profile.js';
import { resolveAgentClassSkills } from '../routing/executor-capability-profile-core.js';
import { mergeKnownModelCapabilities } from './model-capability-catalog.js';
import type {
  ConfigurationSnapshot,
  ControlConfigurationView,
  ModelPolicy,
  PermissionProfile,
  PlannerConfigurationView,
  PlannerExecutorCapabilityManual,
  RuntimeConfigurationView,
} from './types.js';

/** Management previews include disabled assistants, unlike the planning catalog. */
export function buildExecutorManualPreview(
  snapshot: ConfigurationSnapshot,
  agentClassRef: string,
): PlannerExecutorCapabilityManual {
  const agentClass = snapshot.config.agentClasses[agentClassRef];
  if (!agentClass || agentClass.kind !== 'executor') {
    throw new Error(`Executor capability manual not found: ${agentClassRef}`);
  }
  return compileExecutorCapabilityProfile({
    agentClassRef, agentClass,
    models: snapshot.config.models, providers: snapshot.config.providers,
    harness: snapshot.config.harnesses[agentClass.harnessRef],
    configurationRevision: snapshot.revisionId,
    skills: snapshot.skills,
  }).manual;
}

export function buildPlannerConfigurationView(
  snapshot: ConfigurationSnapshot,
): PlannerConfigurationView {
  const models = Object.entries(snapshot.config.models)
    .filter(([, model]) => model.enabled)
    .map(([id, model]) => ({
      id,
      providerRef: model.providerRef,
      modelId: model.modelId,
      ...(model.description ? { description: model.description } : {}),
      ...(model.publicFacts ? { publicFacts: clonePublicFacts(model.publicFacts) } : {}),
      capabilities: mergeKnownModelCapabilities(model.modelId, model.capabilities),
      reasoning: model.reasoning,
      routingNotes: model.routingNotes
        ? cloneModelRoutingNotes(model.routingNotes)
        : undefined,
      region: snapshot.config.providers[model.providerRef]!.region,
      contextLimit: model.contextLimit,

      latencyTier: model.latencyTier,
      qualityTier: model.qualityTier,

    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  const planner = snapshot.config.agentClasses.planner;
  const executorCapabilityProfiles = new Map(Object.entries(snapshot.config.agentClasses)
    .filter(([, agentClass]) => agentClass.kind === 'executor' && agentClass.enabled)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([agentClassRef, agentClass]) => [
      agentClassRef,
      compileExecutorCapabilityProfile({
        agentClassRef,
        agentClass,
        models: snapshot.config.models,
        providers: snapshot.config.providers,
        harness: snapshot.config.harnesses[agentClass.harnessRef],
        configurationRevision: snapshot.revisionId,
        skills: snapshot.skills,
      }),
    ]));
  const executorCapabilityManuals = [...executorCapabilityProfiles.values()]
    .map(profile => profile.manual);

  return deepFreeze({
    revisionId: snapshot.revisionId,
    contentHash: snapshot.contentHash,
    models,
    // The schema guarantees Planner is fixed-only; executor Auto policies do
    // not leak into the Planner projection.
    ...(planner?.kind === 'planner' && planner.enabled ? {
      planner: {
        harnessRef: planner.harnessRef,
        modelPolicy: cloneModelPolicy(planner.modelPolicy),
      },
    } : {}),
    routingCatalog: buildConfigurationCatalog(snapshot, executorCapabilityProfiles),
    executorCapabilityManuals,
  });
}

export function buildControlConfigurationView(
  snapshot: ConfigurationSnapshot,
): ControlConfigurationView {
  const executorCapabilityProfiles = new Map(Object.entries(snapshot.config.agentClasses)
    .filter(([, agentClass]) => agentClass.kind === 'executor' && agentClass.enabled)
    .map(([agentClassRef, agentClass]) => [
      agentClassRef,
      compileExecutorCapabilityProfile({
        agentClassRef,
        agentClass,
        models: snapshot.config.models,
        providers: snapshot.config.providers,
        harness: snapshot.config.harnesses[agentClass.harnessRef],
        configurationRevision: snapshot.revisionId,
        skills: snapshot.skills,
      }),
    ]));
  const agentClasses = Object.fromEntries(
    Object.entries(snapshot.config.agentClasses)
      // Disabled classes may retain stale references. They are not runtime
      // authorities, so omit one whose Harness was removed while keeping
      // well-formed disabled history visible to management projections.
      .filter(([, agentClass]) => agentClass.enabled
        || Boolean(snapshot.config.harnesses[agentClass.harnessRef]))
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, agentClass]) => {
        const harness = snapshot.config.harnesses[agentClass.harnessRef]!;
        return [id, {
        displayName: agentClass.displayName,
          responsibility: agentClass.responsibility,
          plannerAffordances: [...agentClass.plannerAffordances],
          kind: agentClass.kind,
          harnessRef: agentClass.harnessRef,
          driverId: harness.driverId,
          modelPolicy: cloneModelPolicy(agentClass.modelPolicy),
          permissionProfileRef: agentClass.permissionProfileRef ?? null,
          routingCapabilities: agentClass.kind === 'executor'
            ? executorCapabilityProfiles.get(id)?.routableCapabilities ?? []
            : [],
          // 技能约束与物化依据同源：绑定期的 AgentClass 绑定，不取画像描述。
          // 描述来自修订钉住的目录，只作附加信息 —— 名字集合始终等于绑定集合。
          skills: agentClass.kind === 'executor'
            ? resolveAgentClassSkills(agentClass.skills, snapshot.skills)
            : [],
          primaryUseCases: agentClass.kind === 'executor' ? [...(agentClass.primaryUseCases ?? [])] : [],
          avoidUseCases: agentClass.kind === 'executor' ? [...(agentClass.avoidUseCases ?? [])] : [],
          modelCapabilities: agentClass.kind === 'executor'
            ? executorCapabilityProfiles.get(id)?.modelCapabilities ?? {}
            : {},
          enabled: agentClass.enabled,
          transport: harness.transport,
          supportsProbe: harness.supportsProbe,
          supportsAbort: harness.supportsAbort,
          supportsContinuation: harness.supportsContinuation,
        }];
      }),
  );
  const models = Object.fromEntries(
    Object.entries(snapshot.config.models)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, model]) => [id, {
        providerRef: model.providerRef,
        modelId: model.modelId,
        ...(model.description ? { description: model.description } : {}),
        ...(model.publicFacts ? { publicFacts: clonePublicFacts(model.publicFacts) } : {}),
        ...(model.routingNotes ? { routingNotes: cloneModelRoutingNotes(model.routingNotes) } : {}),
        capabilities: mergeKnownModelCapabilities(model.modelId, model.capabilities),
        reasoning: model.reasoning,
        contextLimit: model.contextLimit,

        latencyTier: model.latencyTier,
        qualityTier: model.qualityTier,

        enabled: model.enabled,
      }]),
  );
  const permissionProfiles = Object.fromEntries(
    Object.entries(snapshot.config.permissionProfiles)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, profile]) => [id, clonePermissionProfile(profile)]),
  );
  const providers = Object.fromEntries(
    Object.entries(snapshot.config.providers)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, provider]) => [id, {
        displayName: provider.displayName,
        enabled: provider.enabled,
      }]),
  );

  return deepFreeze({
    revisionId: snapshot.revisionId,
    contentHash: snapshot.contentHash,
    agentClasses,
    models,
    providers,
    permissionProfiles,
    runtimePolicy: { ...snapshot.config.runtimePolicy },
    // Kernel-safe Span policy only: no credential reference, no plaintext key.
    ...(snapshot.config.routing?.span ? {
      spanRouting: {
        enabled: snapshot.config.routing.span.enabled,
        ...(snapshot.config.routing.span.model ? { model: snapshot.config.routing.span.model } : {}),
        ...(snapshot.config.routing.span.providerRef
          ? { providerRef: snapshot.config.routing.span.providerRef } : {}),
        ...(snapshot.config.routing.span.modelRef
          ? { modelRef: snapshot.config.routing.span.modelRef } : {}),
        ...(snapshot.config.routing.span.fallbackModelRefs
          ? { fallbackModelRefs: [...snapshot.config.routing.span.fallbackModelRefs] } : {}),
        timeoutMs: snapshot.config.routing.span.timeoutMs,
      },
    } : {}),
  });
}

export function buildRuntimeConfigurationView(
  snapshot: ConfigurationSnapshot,
): RuntimeConfigurationView {
  return deepFreeze({
    revisionId: snapshot.revisionId,
    contentHash: snapshot.contentHash,
    ...structuredClone(snapshot.config),
    ...(snapshot.skills ? { skills: [...snapshot.skills] } : {}),
  });
}

function cloneModelPolicy(modelPolicy: ModelPolicy): ModelPolicy {
  if (modelPolicy.mode === 'fixed') {
    return { ...modelPolicy };
  }

  return {
    ...modelPolicy,
    allowedModelRefs: [...modelPolicy.allowedModelRefs],
    fallback: modelPolicy.fallback
      ? {
          ...modelPolicy.fallback,
          order: [...modelPolicy.fallback.order],
        }
      : undefined,
  };
}

function clonePermissionProfile(profile: PermissionProfile): PermissionProfile {
  return {
    ...profile,
    parameters: {
      ...profile.parameters,
      allowedPublicDomains: profile.parameters.allowedPublicDomains
        ? [...profile.parameters.allowedPublicDomains]
        : undefined,
    },
  };
}

function cloneModelRoutingNotes(
  notes: NonNullable<import('./types.js').ModelRoutingNotes>,
): NonNullable<import('./types.js').ModelRoutingNotes> {
  return {
    ...notes,
    strengths: notes.strengths ? [...notes.strengths] : undefined,
    limitations: notes.limitations ? [...notes.limitations] : undefined,
    preferredTaskTypes: notes.preferredTaskTypes ? [...notes.preferredTaskTypes] : undefined,
    avoidTaskTypes: notes.avoidTaskTypes ? [...notes.avoidTaskTypes] : undefined,
  };
}

function clonePublicFacts(
  facts: import('./openrouter-model-catalog.js').OpenRouterPublicFacts,
): import('./openrouter-model-catalog.js').OpenRouterPublicFacts {
  return {
    ...facts,
    inputModalities: [...facts.inputModalities],
    outputModalities: [...facts.outputModalities],
    supportedParameters: [...facts.supportedParameters],
    reasoning: facts.reasoning
      ? {
          ...facts.reasoning,
          supportedEfforts: facts.reasoning.supportedEfforts
            ? [...facts.reasoning.supportedEfforts]
            : undefined,
        }
      : undefined,
    benchmarks: facts.benchmarks ? { ...facts.benchmarks } : undefined,
    highlights: [...facts.highlights],
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) {
      deepFreeze(nested);
    }
    Object.freeze(value);
  }
  return value;
}
