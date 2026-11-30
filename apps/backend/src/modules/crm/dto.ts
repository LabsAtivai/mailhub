import { z } from 'zod'

export const VISIBILITIES = ['private', 'members', 'team'] as const
export const ROLES = ['owner', 'editor', 'viewer'] as const
export const STAGE_KINDS = ['active', 'bucket'] as const
export const COLUMN_TYPES = ['text', 'number', 'date', 'checkbox', 'dropdown', 'tag', 'user'] as const
export const ACTIVITY_TYPES = ['comment', 'task', 'call_log', 'meeting_note', 'stage_change', 'import'] as const
export const FOLLOWER_LEVELS = ['full', 'mentions'] as const

export const CreatePipelineSchema = z.object({
  name: z.string().min(1).max(120),
  visibility: z.enum(VISIBILITIES).default('team'),
})

export const UpdatePipelineSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  visibility: z.enum(VISIBILITIES).optional(),
})

export const MembersSchema = z.object({
  members: z.array(z.object({
    userId: z.string().uuid(),
    role: z.enum(['editor', 'viewer']),
  })).max(200),
})

export const CreateStageSchema = z.object({
  name: z.string().min(1).max(120),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  kind: z.enum(STAGE_KINDS).optional(),
})

export const UpdateStageSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  kind: z.enum(STAGE_KINDS).optional(),
  position: z.number().int().min(0).optional(),
})

const ColumnConfigSchema = z.object({
  options: z.array(z.object({ id: z.string().min(1), label: z.string().min(1) })).max(100).optional(),
}).default({})

export const CreateColumnSchema = z.object({
  name: z.string().min(1).max(120),
  type: z.enum(COLUMN_TYPES),
  config: ColumnConfigSchema.optional(),
})

export const UpdateColumnSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  config: ColumnConfigSchema.optional(),
  position: z.number().int().min(0).optional(),
})

export const CreateBoxSchema = z.object({
  name: z.string().min(1).max(255),
  stageId: z.string().uuid().optional(),
})

// version é obrigatório: impede sobrescrever edição concorrente (RN06/AT05).
export const UpdateBoxSchema = z.object({
  version: z.number().int().min(1),
  name: z.string().min(1).max(255).optional(),
  stageId: z.string().uuid().nullable().optional(),
  notes: z.string().max(50_000).optional(),
  fields: z.record(z.string(), z.unknown()).optional(),
  assigneeIds: z.array(z.string().uuid()).max(50).optional(),
  followers: z.array(z.object({ userId: z.string().uuid(), level: z.enum(FOLLOWER_LEVELS) })).max(50).optional(),
  linkedBoxIds: z.array(z.string().uuid()).max(50).optional(),
})

export const BatchUpdateBoxesSchema = z.object({
  boxIds: z.array(z.string().uuid()).min(1).max(500),
  set: z.object({
    stageId: z.string().uuid().optional(),
    assigneeIds: z.array(z.string().uuid()).max(50).optional(),
  }).refine(v => v.stageId !== undefined || v.assigneeIds !== undefined, 'nada para atualizar'),
})

export const CreateActivitySchema = z.object({
  type: z.enum(ACTIVITY_TYPES),
  content: z.record(z.string(), z.unknown()).default({}),
  dueAt: z.string().datetime().optional(),
})

export const ListBoxesQuerySchema = z.object({
  stageId: z.string().uuid().optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  includeDeleted: z.coerce.boolean().default(false),
})
