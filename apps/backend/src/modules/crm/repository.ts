import { prisma } from '../../lib/prisma'
import { Prisma } from '@prisma/client'
import { BoxSortField } from './dto'

// ── acesso ──────────────────────────────────────────────────────────────────
// Papel do usuário num pipeline: owner (dono), membro explícito (editor/viewer),
// ou, em pipeline "team", viewer implícito. null = sem acesso nenhum.
export type CrmRole = 'owner' | 'editor' | 'viewer'

export const crmRepository = {
  async findPipelineRaw(id: string) {
    return prisma.crmPipeline.findFirst({ where: { id, deletedAt: null } })
  },

  async findMembership(pipelineId: string, userId: string) {
    return prisma.crmMember.findUnique({ where: { pipelineId_userId: { pipelineId, userId } } })
  },

  resolveRole(pipeline: { ownerId: string; visibility: string }, userId: string, membership: { role: string } | null): CrmRole | null {
    if (pipeline.ownerId === userId) return 'owner'
    if (membership) return membership.role as CrmRole
    if (pipeline.visibility === 'team') return 'viewer'
    return null
  },

  // ── pipelines ───────────────────────────────────────────────────────────
  async listForUser(userId: string) {
    const pipelines = await prisma.crmPipeline.findMany({
      where: {
        deletedAt: null,
        OR: [
          { ownerId: userId },
          { members: { some: { userId } } },
          { visibility: 'team' },
        ],
      },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { boxes: { where: { deletedAt: null } } } },
        owner: { select: { id: true, name: true, email: true } },
      },
    })
    return pipelines
  },

  async createPipeline(ownerId: string, name: string, visibility: string) {
    return prisma.$transaction(async tx => {
      const pipeline = await tx.crmPipeline.create({ data: { ownerId, name, visibility } })
      await tx.crmStage.create({ data: { pipelineId: pipeline.id, name: 'Lead', position: 0 } })
      return pipeline
    })
  },

  async pipelineDetail(id: string) {
    return prisma.crmPipeline.findFirst({
      where: { id, deletedAt: null },
      include: {
        stages: { orderBy: { position: 'asc' } },
        columns: { orderBy: { position: 'asc' } },
        members: { include: { user: { select: { id: true, name: true, email: true } } } },
        owner: { select: { id: true, name: true, email: true } },
        _count: { select: { boxes: { where: { deletedAt: null } } } },
      },
    })
  },

  async stageBoxCounts(pipelineId: string) {
    const rows = await prisma.crmBox.groupBy({
      by: ['stageId'],
      where: { pipelineId, deletedAt: null },
      _count: { _all: true },
    })
    return Object.fromEntries(rows.map(r => [r.stageId ?? '_none', r._count._all]))
  },

  async updatePipeline(id: string, data: { name?: string; visibility?: string }) {
    return prisma.crmPipeline.update({ where: { id }, data })
  },

  async softDeletePipeline(id: string) {
    return prisma.crmPipeline.update({ where: { id }, data: { deletedAt: new Date() } })
  },

  async setMembers(pipelineId: string, members: { userId: string; role: string }[]) {
    return prisma.$transaction(async tx => {
      await tx.crmMember.deleteMany({ where: { pipelineId } })
      if (members.length) {
        await tx.crmMember.createMany({ data: members.map(m => ({ pipelineId, userId: m.userId, role: m.role })) })
      }
    })
  },

  // ── stages ──────────────────────────────────────────────────────────────
  async findStageByName(pipelineId: string, name: string, excludeId?: string) {
    return prisma.crmStage.findFirst({
      where: { pipelineId, name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    })
  },

  async maxStagePosition(pipelineId: string) {
    const r = await prisma.crmStage.aggregate({ where: { pipelineId }, _max: { position: true } })
    return r._max.position ?? -1
  },

  async createStage(pipelineId: string, data: { name: string; color?: string; kind?: string; position: number }) {
    return prisma.crmStage.create({ data: { pipelineId, ...data } })
  },

  async findStage(id: string) {
    return prisma.crmStage.findUnique({ where: { id } })
  },

  async updateStage(id: string, data: { name?: string; color?: string; kind?: string; position?: number }) {
    return prisma.crmStage.update({ where: { id }, data })
  },

  async activeBoxCountForStage(stageId: string) {
    return prisma.crmBox.count({ where: { stageId, deletedAt: null } })
  },

  async deleteStage(id: string) {
    return prisma.crmStage.delete({ where: { id } })
  },

  // ── columns ─────────────────────────────────────────────────────────────
  async findColumnByName(pipelineId: string, name: string, excludeId?: string) {
    return prisma.crmColumn.findFirst({
      where: { pipelineId, name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    })
  },

  async maxColumnPosition(pipelineId: string) {
    const r = await prisma.crmColumn.aggregate({ where: { pipelineId }, _max: { position: true } })
    return r._max.position ?? -1
  },

  async createColumn(pipelineId: string, data: { name: string; type: string; config: Prisma.InputJsonValue; position: number }) {
    return prisma.crmColumn.create({ data: { pipelineId, ...data } })
  },

  async findColumn(id: string) {
    return prisma.crmColumn.findUnique({ where: { id } })
  },

  async updateColumn(id: string, data: { name?: string; config?: Prisma.InputJsonValue; position?: number }) {
    return prisma.crmColumn.update({ where: { id }, data })
  },

  async deleteColumn(id: string) {
    return prisma.crmColumn.delete({ where: { id } })
  },

  // ── boxes ───────────────────────────────────────────────────────────────
  async maxBoxPosition(pipelineId: string, stageId: string | null) {
    const r = await prisma.crmBox.aggregate({ where: { pipelineId, stageId, deletedAt: null }, _max: { position: true } })
    return r._max.position ?? -1
  },

  async createBox(data: { pipelineId: string; stageId: string | null; name: string; createdById: string; position: number }) {
    const box = await prisma.crmBox.create({
      data: { ...data, assignees: { create: [{ userId: data.createdById }] } },
      include: boxInclude,
    })
    await prisma.crmActivity.create({
      data: { boxId: box.id, authorId: data.createdById, type: 'stage_change', content: { to: data.stageId } },
    })
    return box
  },

  async findBox(id: string) {
    return prisma.crmBox.findUnique({ where: { id }, include: boxInclude })
  },

  async findBoxWithPipeline(id: string) {
    return prisma.crmBox.findUnique({ where: { id }, include: { pipeline: true } })
  },

  async listBoxes(pipelineId: string, opts: {
    stageId?: string; cursor?: { value: string | number; id: string }; limit: number
    includeDeleted: boolean; q?: string; sortBy: BoxSortField; sortDir: 'asc' | 'desc'
  }) {
    const and: Prisma.CrmBoxWhereInput[] = [{ pipelineId }]
    if (!opts.includeDeleted) and.push({ deletedAt: null })
    if (opts.stageId) and.push({ stageId: opts.stageId })
    if (opts.q) {
      and.push({ OR: [
        { name: { contains: opts.q, mode: 'insensitive' } },
        { notes: { contains: opts.q, mode: 'insensitive' } },
      ] })
    }
    if (opts.cursor) {
      const dirOp = opts.sortDir === 'asc' ? 'gt' : 'lt'
      and.push({
        OR: [
          { [opts.sortBy]: { [dirOp]: opts.cursor.value } },
          { [opts.sortBy]: opts.cursor.value, id: { gt: opts.cursor.id } },
        ],
      } as Prisma.CrmBoxWhereInput)
    }
    return prisma.crmBox.findMany({
      where: { AND: and },
      orderBy: [{ [opts.sortBy]: opts.sortDir } as Prisma.CrmBoxOrderByWithRelationInput, { id: 'asc' }],
      take: opts.limit + 1,
      include: boxInclude,
    })
  },

  // Atualização versionada: a condição version = esperado garante que, se
  // outra escrita já aconteceu entre a leitura do cliente e esta chamada,
  // count volta 0 e o use case devolve 409 (RN06/AT05) em vez de sobrescrever.
  async updateBoxVersioned(id: string, expectedVersion: number, data: Prisma.CrmBoxUpdateInput) {
    const result = await prisma.crmBox.updateMany({
      where: { id, version: expectedVersion },
      data: { ...data, version: { increment: 1 } },
    })
    return result.count > 0
  },

  async setAssignees(boxId: string, userIds: string[]) {
    await prisma.$transaction([
      prisma.crmBoxAssignee.deleteMany({ where: { boxId } }),
      ...(userIds.length ? [prisma.crmBoxAssignee.createMany({ data: userIds.map(userId => ({ boxId, userId })) })] : []),
    ])
  },

  async setFollowers(boxId: string, followers: { userId: string; level: string }[]) {
    await prisma.$transaction([
      prisma.crmFollower.deleteMany({ where: { boxId } }),
      ...(followers.length ? [prisma.crmFollower.createMany({ data: followers.map(f => ({ boxId, ...f })) })] : []),
    ])
  },

  async setLinkedBoxes(boxId: string, linkedBoxIds: string[]) {
    await prisma.$transaction([
      prisma.crmBoxLink.deleteMany({ where: { boxId } }),
      ...(linkedBoxIds.length ? [prisma.crmBoxLink.createMany({ data: linkedBoxIds.map(linkedBoxId => ({ boxId, linkedBoxId })) })] : []),
    ])
  },

  async softDeleteBox(id: string) {
    return prisma.crmBox.update({ where: { id }, data: { deletedAt: new Date() } })
  },

  async restoreBox(id: string, stageId: string) {
    return prisma.crmBox.update({ where: { id }, data: { deletedAt: null, stageId } })
  },

  async batchUpdateBoxes(boxIds: string[], pipelineId: string, data: Prisma.CrmBoxUpdateManyMutationInput) {
    // Tudo ou nada (AT06): só aplica se TODOS os ids pertencerem a este pipeline.
    const found = await prisma.crmBox.count({ where: { id: { in: boxIds }, pipelineId, deletedAt: null } })
    if (found !== boxIds.length) return null
    const result = await prisma.crmBox.updateMany({ where: { id: { in: boxIds } }, data })
    return result.count
  },

  async setAssigneesBatch(boxIds: string[], userIds: string[]) {
    await prisma.$transaction([
      prisma.crmBoxAssignee.deleteMany({ where: { boxId: { in: boxIds } } }),
      ...(userIds.length
        ? [prisma.crmBoxAssignee.createMany({
            data: boxIds.flatMap(boxId => userIds.map(userId => ({ boxId, userId }))),
          })]
        : []),
    ])
  },

  // ── activities ──────────────────────────────────────────────────────────
  async listActivities(boxId: string, limit: number, cursor?: string) {
    const where: Prisma.CrmActivityWhereInput = { boxId }
    if (cursor) where.createdAt = { lt: new Date(cursor) }
    return prisma.crmActivity.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      include: { author: { select: { id: true, name: true, email: true } } },
    })
  },

  async createActivity(boxId: string, authorId: string, data: { type: string; content: Prisma.InputJsonValue; dueAt?: Date }) {
    return prisma.crmActivity.create({
      data: { boxId, authorId, ...data },
      include: { author: { select: { id: true, name: true, email: true } } },
    })
  },

  // ── import/export ───────────────────────────────────────────────────────
  async existingImportKeys(pipelineId: string, keys: string[]) {
    if (!keys.length) return new Set<string>()
    const rows = await prisma.crmBox.findMany({
      where: { pipelineId, importKey: { in: keys } },
      select: { importKey: true },
    })
    return new Set(rows.map(r => r.importKey).filter((k): k is string => !!k))
  },

  async createImportedBoxes(data: {
    pipelineId: string; createdById: string
    rows: { name: string; stageId: string | null; notes: string; fields: Prisma.InputJsonValue; importKey: string; position: number }[]
  }) {
    if (!data.rows.length) return 0
    const result = await prisma.crmBox.createMany({
      data: data.rows.map(r => ({
        pipelineId: data.pipelineId, createdById: data.createdById,
        name: r.name, stageId: r.stageId, notes: r.notes, fields: r.fields,
        importKey: r.importKey, position: r.position,
      })),
      skipDuplicates: true,
    })
    return result.count
  },

  async boxesForExport(pipelineId: string) {
    return prisma.crmBox.findMany({
      where: { pipelineId, deletedAt: null },
      orderBy: [{ position: 'asc' }],
      include: {
        stage: { select: { name: true } },
        assignees: { include: { user: { select: { name: true, email: true } } } },
      },
    })
  },

  // ── arquivos (RF20) ─────────────────────────────────────────────────────
  async createFile(data: { boxId: string; filename: string; mimeType: string; size: number; storageKey: string; uploadedById: string }) {
    return prisma.crmFile.create({ data, include: { uploadedBy: { select: { id: true, name: true, email: true } } } })
  },

  async findFile(id: string) {
    return prisma.crmFile.findUnique({ where: { id }, include: { box: { select: { id: true, pipelineId: true } } } })
  },

  async removeFile(id: string) {
    return prisma.crmFile.delete({ where: { id } })
  },

  // ── vínculo com e-mail (RF21-25) ────────────────────────────────────────
  async findMessageForLink(messageId: string) {
    return prisma.message.findUnique({
      where: { id: messageId },
      select: {
        id: true, accountId: true, messageId: true, subject: true, fromEmail: true, date: true,
        folder: { select: { account: { select: { userId: true } } } },
      },
    })
  },

  async createEmailLink(data: { boxId: string; accountId: string; rfcMessageId: string; subject: string | null; fromEmail: string | null; date: Date | null }) {
    return prisma.crmEmailLink.upsert({
      where: { boxId_rfcMessageId: { boxId: data.boxId, rfcMessageId: data.rfcMessageId } },
      create: { ...data, threadKey: data.rfcMessageId },
      update: {},
    })
  },

  async findEmailLink(id: string) {
    return prisma.crmEmailLink.findUnique({ where: { id } })
  },

  async removeEmailLink(id: string) {
    return prisma.crmEmailLink.delete({ where: { id } })
  },

  async findLinkedBoxesForMessage(accountId: string, rfcMessageId: string) {
    return prisma.crmEmailLink.findMany({
      where: { accountId, rfcMessageId },
      include: { box: { select: { id: true, name: true, pipelineId: true, deletedAt: true } } },
    })
  },

  // ── pessoas (para montar listas de membros/responsáveis) ──────────────────
  async listUsersBasic() {
    return prisma.user.findMany({ select: { id: true, name: true, email: true }, orderBy: { name: 'asc' } })
  },
}

const boxInclude = {
  stage: true,
  assignees: { include: { user: { select: { id: true, name: true, email: true } } } },
  followers: { include: { user: { select: { id: true, name: true, email: true } } } },
  linksFrom: { select: { linkedBoxId: true, linkedBox: { select: { id: true, name: true, pipelineId: true } } } },
  emailLinks: { orderBy: { date: 'desc' } },
  files: { orderBy: { createdAt: 'desc' }, include: { uploadedBy: { select: { id: true, name: true, email: true } } } },
  _count: { select: { activities: true, files: true, emailLinks: true } },
} satisfies Prisma.CrmBoxInclude
