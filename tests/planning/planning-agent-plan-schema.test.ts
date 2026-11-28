import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  PlanningAgentPlanOutputSchema,
  PlanningAgentPlanSchema,
} from '../../src/planning/planning-agent-plan-schema.js';

function outputPlan() {
  return {
    id: 'plan_1',
    schemaVersion: 9,
    action: 'plan_work_graph',
    confidence: 0.9,
    reason: 'work is required',
    clarificationQuestion: null,
    noActionCategory: null,
    task: {
      binding: 'new',
      taskId: null,
      control: 'none',
      scope: null,
      title: 'Implement change',
      goal: 'Implement and test the requested change',
      includeRecentConversationContext: false,
      priority: { level: 'normal', reason: 'normal scheduling' },
    },
    risk: { level: 'low', requiresConfirmation: false, reasons: [] },
    authorizationResolution: null,
    workspaceIntent: { targetWorkspaceId: null, targetPaths: ['src/'], operation: 'modify_existing',
      confidence: 0.9, reason: 'implement requested changes' },
    workGraph: {
      schemaVersion: 7,
      configurationRevision: 'revision-2026-08-12',
      reason: 'single implementation delivery',
      subtasks: [{
        id: 'impl',
        title: 'Implement',
        goal: 'Implement and test',
        dependencies: [],
        contextRefs: [{ kind: 'current_user_input' }],
        requiredCapabilities: ['workspace-engineering'],
        workspaceEffect: 'write',
        deliveryKind: 'edit',
        fileOutputs: [] as string[],
        acceptance: [{ key: 'tests_pass', description: 'tests pass', requiredEvidence: ['test result'] }],
        riskLevel: 'low',
      }],
    },
    source: 'anyfusion-planner',
  };
}

describe('PlanningAgent plan schemas', () => {
  it.each([undefined, null, ['/tmp/report.md'], ['../report.md'], ['a/../../report.md'], ['./'], ['/'], ['C:/report.md'], ['a\\b'], ['a//b'], ['*.md'], ['.git/config'], ['.metaclaw/']].map(fileOutputs => ({ fileOutputs })))('rejects absent or unsafe file declarations: $fileOutputs', ({ fileOutputs }) => {
    const plan = outputPlan();
    expect(PlanningAgentPlanSchema.safeParse({ ...plan, workGraph: { ...plan.workGraph,
      subtasks: [{ ...plan.workGraph.subtasks[0], fileOutputs }],
    } }).success).toBe(false);
  });

  it.each([[], ['report.md'], ['演示.pptx', 'assets/']].map(fileOutputs => ({ fileOutputs })))('accepts explicit file declarations: $fileOutputs', ({ fileOutputs }) => {
    const plan = outputPlan();
    plan.workGraph.subtasks[0]!.fileOutputs = fileOutputs;
    expect(PlanningAgentPlanSchema.safeParse(plan).success).toBe(true);
  });

  it('generates a Responses API compatible structured-output schema without oneOf', () => {
    const schema = z.toJSONSchema(PlanningAgentPlanOutputSchema, {
      target: 'draft-7',
      unrepresentable: 'any',
    });

    expect(JSON.stringify(schema)).not.toContain('"oneOf"');
  });

  it('requires capabilities and workspace effects while leaving executor/model selection to the Router', () => {
    const schema = z.toJSONSchema(PlanningAgentPlanOutputSchema, {
      target: 'draft-7',
      unrepresentable: 'any',
    });
    const serialized = JSON.stringify(schema);

    expect(serialized).not.toContain('"executorBindings"');
    expect(serialized).not.toContain('"agentClassRef"');
    expect(serialized).not.toContain('"modelRef"');
    expect(serialized).toContain('"workspaceEffect"');
    expect(serialized).toContain('"requiredCapabilities"');
    expect(serialized).not.toContain('"codex-cli"');
    expect(serialized).not.toContain('"pi-agent"');
  });

  it.each([
    { mode: 'fixed-by-agent-class' },
    { mode: 'agent-class-default' },
    { mode: 'proposed', modelRef: 'review-model', reason: 'best fit for review' },
  ])('rejects retired planner model selection mode $mode', modelSelection => {
    const valid = outputPlan();
    const subtask = valid.workGraph.subtasks[0];

    expect(PlanningAgentPlanSchema.safeParse({
      ...valid,
      workGraph: {
        ...valid.workGraph,
        subtasks: [{
          ...subtask,
          executorBindings: [{
            agentClassRef: 'custom-engineering',
            modelSelection,
          }],
        }],
      },
    }).success).toBe(false);
  });

  it('accepts a stable historical artifact reference without a filesystem path', () => {
    const valid = outputPlan();
    const parsed = PlanningAgentPlanSchema.safeParse({
      ...valid,
      workGraph: {
        ...valid.workGraph,
        subtasks: [{
          ...valid.workGraph.subtasks[0],
          contextRefs: [{ kind: 'artifact', artifactId: 'artifact_generated_image_1' }],
        }],
      },
    });

    expect(parsed.success).toBe(true);
  });

  it('strictly rejects missing nested fields instead of applying semantic defaults', () => {
    const valid = outputPlan();
    const parsed = PlanningAgentPlanSchema.safeParse({
      ...valid,
      task: {
        ...valid.task,
        priority: { level: 'normal' },
      },
    });

    expect(parsed.success).toBe(false);
  });

  it('rejects empty or whitespace-only plan IDs instead of relying on generated defaults', () => {
    const valid = outputPlan();

    expect(PlanningAgentPlanSchema.safeParse({ ...valid, id: '' }).success).toBe(false);
    expect(PlanningAgentPlanSchema.safeParse({ ...valid, id: '   ' }).success).toBe(false);
  });

  it('rejects old schema versions and removed execution-routing fields', () => {
    const valid = outputPlan();
    expect(PlanningAgentPlanSchema.safeParse({
      ...valid,
      schemaVersion: 2,
      execution: { mode: 'single_executor', selectedExecutor: 'codex-cli' },
    }).success).toBe(false);
    expect(PlanningAgentPlanSchema.safeParse({ ...valid, schemaVersion: 7 }).success).toBe(false);

    expect(PlanningAgentPlanSchema.safeParse({
      ...valid,
      workGraph: {
        ...valid.workGraph,
        subtasks: [{ ...valid.workGraph.subtasks[0], dependsOn: [] }],
      },
    }).success).toBe(false);

    const subtask = valid.workGraph.subtasks[0];
    expect(PlanningAgentPlanSchema.safeParse({
      ...valid,
      workGraph: {
        ...valid.workGraph,
        subtasks: [{
          ...subtask,
          requiredAgentClassKind: 'executor',
          candidateAgentClasses: ['codex-cli'],
          preferredAgentClassList: ['codex-cli'],
        }],
      },
    }).success).toBe(false);
  });

  it('rejects malformed executor and model references', () => {
    const valid = outputPlan();
    const subtask = valid.workGraph.subtasks[0];

    for (const binding of [
      {
        agentClassRef: '../codex',
        modelSelection: { mode: 'fixed-by-agent-class' },
      },
      {
        agentClassRef: 'custom-engineering',
        modelSelection: { mode: 'proposed', modelRef: 'Bad Model', reason: 'invalid ref' },
      },
    ]) {
      expect(PlanningAgentPlanSchema.safeParse({
        ...valid,
        workGraph: {
          ...valid.workGraph,
          subtasks: [{ ...subtask, executorBindings: [binding] }],
        },
      }).success).toBe(false);
    }
  });

  it('rejects an empty work graph at the structured-output boundary', () => {
    const valid = outputPlan();
    const parsed = PlanningAgentPlanOutputSchema.safeParse({
      ...valid,
      workGraph: { ...valid.workGraph, subtasks: [] },
    });

    expect(parsed.success).toBe(false);
  });

  it('requires edit delivery for image generation and editing work', () => {
    const valid = outputPlan();
    const subtask = valid.workGraph.subtasks[0];

    for (const requiredCapability of ['image-generation', 'image-editing']) {
      const parsed = PlanningAgentPlanSchema.safeParse({
        ...valid,
        workGraph: {
          ...valid.workGraph,
          subtasks: [{
            ...subtask,
            requiredCapabilities: [requiredCapability],
            deliveryKind: 'report',
          }],
        },
      });

      expect(parsed.success).toBe(false);
    }
  });

  it('requires null workGraph for non-work-graph actions', () => {
    const valid = outputPlan();
    expect(PlanningAgentPlanSchema.safeParse({
      ...valid,
      action: 'direct_reply',
    }).success).toBe(false);
  });

  it('requires a closed noActionCategory for no_action and forbids broad buckets', () => {
    const baseNoAction = {
      ...outputPlan(),
      action: 'no_action' as const,
      reason: 'greeting',
      noActionCategory: 'social_or_greeting' as const,
      task: {
        binding: 'none' as const,
        taskId: null,
        control: 'none' as const,
        scope: null,
        title: null,
        goal: null,
        includeRecentConversationContext: false,
        priority: null,
      },
      workspaceIntent: null,
      workGraph: null,
    };

    for (const category of [
      'social_or_greeting',
      'preference_or_context_ack',
      'metawork_meta_help',
      'explicit_no_work',
    ] as const) {
      expect(PlanningAgentPlanSchema.safeParse({
        ...baseNoAction,
        noActionCategory: category,
      }).success).toBe(true);
    }

    for (const invalid of [null, undefined, 'general_qa', 'other', 'methodology']) {
      expect(PlanningAgentPlanSchema.safeParse({
        ...baseNoAction,
        noActionCategory: invalid,
      }).success).toBe(false);
    }

    expect(PlanningAgentPlanSchema.safeParse({
      ...outputPlan(),
      noActionCategory: 'social_or_greeting',
    }).success).toBe(false);
  });
});
