import type {
  ModelCapability,
  PlannerExecutorCapabilityManual,
  SkillDescriptor,
} from '../configuration/types.js';
import {
  buildExecutorCapabilityManual,
} from './executor-capability-manual.js';
import {
  compileExecutorCapabilityProfileCore,
  type ExecutorCapabilityProfileInput,
} from './executor-capability-profile-core.js';

export interface ExecutorCapabilityProfile {
  schemaVersion: 1;
  agentClassRef: string;
  configurationRevision: string;
  sourceFingerprint: string;
  routableCapabilities: PlannerExecutorCapabilityManual['routableCapabilities'];
  capabilities: PlannerExecutorCapabilityManual['capabilities'];
  modelCapabilities: Record<string, ModelCapability[]>;
  /** 本 Executor 携带的技能及其描述。 */
  skills: readonly SkillDescriptor[];
  manual: PlannerExecutorCapabilityManual;
}

export function compileExecutorCapabilityProfile(
  input: ExecutorCapabilityProfileInput,
): ExecutorCapabilityProfile {
  const core = compileExecutorCapabilityProfileCore(input);
  const manual = buildExecutorCapabilityManual(input);
  if (manual.sourceFingerprint !== core.sourceFingerprint) {
    throw new Error(
      `Executor capability profile fingerprint mismatch: ${input.agentClassRef}`,
    );
  }
  if (!sameCapabilities(manual.routableCapabilities, core.routableCapabilities)) {
    throw new Error(
      `Executor capability profile routing projection mismatch: ${input.agentClassRef}`,
    );
  }
  if (!sameSkills(manual.skills ?? [], core.skills)) {
    throw new Error(
      `Executor capability profile skill projection mismatch: ${input.agentClassRef}`,
    );
  }
  return {
    schemaVersion: 1,
    agentClassRef: core.agentClassRef,
    configurationRevision: core.configurationRevision,
    sourceFingerprint: core.sourceFingerprint,
    routableCapabilities: core.routableCapabilities,
    capabilities: core.capabilities,
    modelCapabilities: core.modelCapabilities,
    skills: core.skills,
    manual,
  };
}

function sameCapabilities(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return left.length === right.length
    && left.every((capability, index) => capability === right[index]);
}

function sameSkills(
  left: readonly SkillDescriptor[],
  right: readonly SkillDescriptor[],
): boolean {
  return left.length === right.length
    && left.every((skill, index) => (
      skill.name === right[index]?.name
      && skill.description === right[index]?.description
    ));
}
