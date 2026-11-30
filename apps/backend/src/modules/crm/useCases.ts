import { crmRepository as repo, CrmRole } from './repository'
import { NotFoundError, ForbiddenError } from '../messages/useCases'
import { ConflictError } from '../labels/useCases'
import { publish } from './realtime'
import { BoxSortField } from './dto'
import { Prisma } from '@prisma/client'
import { parseCsvBuffer, mapFields, buildCsv, ParsedRow } from './importExport'
import { minio, ensureBucket, LARGE_ATTACHMENTS_BUCKET } from '../../lib/minio'
import crypto from 'crypto'

const MAX_IMPORT_ROWS = 20_000
export const MAX_CRM_FILE_BYTES = 20 * 1024 * 1024

type Access = { pipeline: { id: string; ownerId: string; visibility: string }; role: CrmRole }

async function requireAccess(pipelineId: string, userId: string, minRole: CrmRole = 'viewer'): Promise<Access> {
  const pipeline = await repo.findPipelineRaw(pipelineId)
  if (!pipeline) throw new NotFoundError('Pipeline não encontrado')
  const membership = await repo.findMembership(pipelineId, userId)
  const role = repo.resolveRole(pipeline, userId, membership)
  if (!role) throw new ForbiddenError('Sem acesso a este pipeline')
  if (minRole === 'editor' && role === 'viewer') throw new ForbiddenError('Acesso de leitura apenas')
  if (minRole === 'owner' && role !== 'owner') throw new ForbiddenError('Só o dono pode fazer isso')
  return { pipeline, role }
}

export const crmUseCases = {
  // ── pipelines ─────────────────────────────────────────────────────────
  async listPipelines(userId: string) {
    const pipelines = await repo.listForUser(userId)
    return pipelines.map(p => ({
      id: p.id, name: p.name, visibility: p.visibility, ownerId: p.ownerId,
      owner: p.owner, boxCount: p._count.boxes, createdAt: p.createdAt,
    }))
  },

  async createPipeline(userId: string, name: string, visibility: string) {
    return repo.createPipeline(userId, name, visibility)
  },

  async pipelineDetail(pipelineId: string, userId: string) {
    const { role } = await requireAccess(pipelineId, userId)
    const detail = await repo.pipelineDetail(pipelineId)
    if (!detail) throw new NotFoundError('Pipeline não encontrado')
    const counts = await repo.stageBoxCounts(pipelineId)
    return {
      id: detail.id, name: detail.name, visibility: detail.visibility, owner: detail.owner,
      myRole: role, boxCount: detail._count.boxes,
      stages: detail.stages.map(s => ({ ...s, boxCount: counts[s.id] ?? 0 })),
      columns: detail.columns,
      members: detail.members.map(m => ({ userId: m.userId, role: m.role, user: m.user })),
    }
  },

  async updatePipeline(pipelineId: string, userId: string, data: { name?: string; visibility?: string }) {
    await requireAccess(pipelineId, userId, 'owner')
    return repo.updatePipeline(pipelineId, data)
  },

  async deletePipeline(pipelineId: string, userId: string) {
    await requireAccess(pipelineId, userId, 'owner')
    await repo.softDeletePipeline(pipelineId)
  },

  async setMembers(pipelineId: string, userId: string, members: { userId: string; role: string }[]) {
    await requireAccess(pipelineId, userId, 'owner')
    await repo.setMembers(pipelineId, members)
  },

  // ── stages ────────────────────────────────────────────────────────────
  async createStage(pipelineId: string, userId: string, data: { name: string; color?: string; kind?: string }) {
    await requireAccess(pipelineId, userId, 'editor')
    if (await repo.findStageByName(pipelineId, data.name)) throw new ConflictError('Já existe etapa com este nome')
    const position = (await repo.maxStagePosition(pipelineId)) + 1
    return repo.createStage(pipelineId, { ...data, position })
  },

  async updateStage(pipelineId: string, stageId: string, userId: string, data: { name?: string; color?: string; kind?: string; position?: number }) {
    await requireAccess(pipelineId, userId, 'editor')
    const stage = await repo.findStage(stageId)
    if (!stage || stage.pipelineId !== pipelineId) throw new NotFoundError('Etapa não encontrada')
    if (data.name && await repo.findStageByName(pipelineId, data.name, stageId)) {
      throw new ConflictError('Já existe etapa com este nome')
    }
    return repo.updateStage(stageId, data)
  },

  async deleteStage(pipelineId: string, stageId: string, userId: string) {
    await requireAccess(pipelineId, userId, 'editor')
    const stage = await repo.findStage(stageId)
    if (!stage || stage.pipelineId !== pipelineId) throw new NotFoundError('Etapa não encontrada')
    const activeBoxes = await repo.activeBoxCountForStage(stageId)
    if (activeBoxes > 0) throw new ConflictError(`Etapa tem ${activeBoxes} caixa(s) ativa(s) e não pode ser excluída`)
    await repo.deleteStage(stageId)
  },

  // ── columns ───────────────────────────────────────────────────────────
  async createColumn(pipelineId: string, userId: string, data: { name: string; type: string; config?: Record<string, unknown> }) {
    await requireAccess(pipelineId, userId, 'editor')
    if (await repo.findColumnByName(pipelineId, data.name)) throw new ConflictError('Já existe coluna com este nome')
    const position = (await repo.maxColumnPosition(pipelineId)) + 1
    return repo.createColumn(pipelineId, { name: data.name, type: data.type, config: (data.config ?? {}) as Prisma.InputJsonValue, position })
  },

  async updateColumn(pipelineId: string, columnId: string, userId: string, data: { name?: string; config?: Record<string, unknown>; position?: number }) {
    await requireAccess(pipelineId, userId, 'editor')
    const column = await repo.findColumn(columnId)
    if (!column || column.pipelineId !== pipelineId) throw new NotFoundError('Coluna não encontrada')
    if (data.name && await repo.findColumnByName(pipelineId, data.name, columnId)) {
      throw new ConflictError('Já existe coluna com este nome')
    }
    return repo.updateColumn(columnId, { ...data, config: data.config as Prisma.InputJsonValue | undefined })
  },

  async deleteColumn(pipelineId: string, columnId: string, userId: string) {
    await requireAccess(pipelineId, userId, 'editor')
    const column = await repo.findColumn(columnId)
    if (!column || column.pipelineId !== pipelineId) throw new NotFoundError('Coluna não encontrada')
    await repo.deleteColumn(columnId)
  },

  // ── boxes ─────────────────────────────────────────────────────────────
  async listBoxes(pipelineId: string, userId: string, opts: {
    stageId?: string; cursor?: string; limit: number; includeDeleted: boolean
    q?: string; sortBy: BoxSortField; sortDir: 'asc' | 'desc'
  }) {
    await requireAccess(pipelineId, userId)
    const cursor = opts.cursor ? decodeBoxCursor(opts.cursor) : undefined
    const rows = await repo.listBoxes(pipelineId, {
      stageId: opts.stageId, cursor, limit: opts.limit, includeDeleted: opts.includeDeleted,
      q: opts.q, sortBy: opts.sortBy, sortDir: opts.sortDir,
    })
    const hasMore = rows.length > opts.limit
    const items = hasMore ? rows.slice(0, opts.limit) : rows
    const last = items[items.length - 1]
    const nextCursor = hasMore && last ? encodeBoxCursor(sortValueOf(last, opts.sortBy), last.id) : null
    return { items, nextCursor }
  },

  async createBox(pipelineId: string, userId: string, data: { name: string; stageId?: string }) {
    await requireAccess(pipelineId, userId, 'editor')
    let stageId = data.stageId ?? null
    if (stageId) {
      const stage = await repo.findStage(stageId)
      if (!stage || stage.pipelineId !== pipelineId) throw new NotFoundError('Etapa não encontrada')
    } else {
      const pipeline = await repo.pipelineDetail(pipelineId)
      stageId = pipeline?.stages[0]?.id ?? null
    }
    const position = (await repo.maxBoxPosition(pipelineId, stageId)) + 1
    const box = await repo.createBox({ pipelineId, stageId, name: data.name, createdById: userId, position })
    publish('crm:box', { pipelineId, type: 'created', box })
    return box
  },

  async getBox(boxId: string, userId: string) {
    const box = await repo.findBoxWithPipeline(boxId)
    if (!box) throw new NotFoundError('Caixa não encontrada')
    await requireAccess(box.pipelineId, userId)
    const full = await repo.findBox(boxId)
    return full
  },

  async updateBox(boxId: string, userId: string, data: {
    version: number; name?: string; stageId?: string | null; notes?: string
    fields?: Record<string, unknown>; assigneeIds?: string[]
    followers?: { userId: string; level: string }[]; linkedBoxIds?: string[]
  }) {
    const existing = await repo.findBoxWithPipeline(boxId)
    if (!existing) throw new NotFoundError('Caixa não encontrada')
    await requireAccess(existing.pipelineId, userId, 'editor')

    if (data.stageId) {
      const stage = await repo.findStage(data.stageId)
      if (!stage || stage.pipelineId !== existing.pipelineId) throw new NotFoundError('Etapa não encontrada')
    }

    const patch: Record<string, unknown> = {}
    if (data.name !== undefined) patch.name = data.name
    if (data.stageId !== undefined) patch.stageId = data.stageId
    if (data.notes !== undefined) patch.notes = data.notes
    if (data.fields !== undefined) patch.fields = data.fields

    const ok = await repo.updateBoxVersioned(boxId, data.version, patch)
    if (!ok) throw new ConflictError('Alguém alterou esta caixa; recarregue antes de salvar de novo')

    if (data.stageId !== undefined && data.stageId !== existing.stageId) {
      await repoCreateStageChangeActivity(boxId, userId, existing.stageId, data.stageId)
    }
    if (data.assigneeIds !== undefined) await repo.setAssignees(boxId, data.assigneeIds)
    if (data.followers !== undefined) await repo.setFollowers(boxId, data.followers)
    if (data.linkedBoxIds !== undefined) await repo.setLinkedBoxes(boxId, data.linkedBoxIds)

    const box = await repo.findBox(boxId)
    publish('crm:box', { pipelineId: existing.pipelineId, type: 'updated', box })
    return box
  },

  async restoreBox(boxId: string, userId: string, stageId: string) {
    const existing = await repo.findBoxWithPipeline(boxId)
    if (!existing) throw new NotFoundError('Caixa não encontrada')
    await requireAccess(existing.pipelineId, userId, 'editor')
    const stage = await repo.findStage(stageId)
    if (!stage || stage.pipelineId !== existing.pipelineId) throw new NotFoundError('Etapa não encontrada')
    const box = await repo.restoreBox(boxId, stageId)
    publish('crm:box', { pipelineId: existing.pipelineId, type: 'updated', box })
    return box
  },

  async deleteBox(boxId: string, userId: string) {
    const existing = await repo.findBoxWithPipeline(boxId)
    if (!existing) throw new NotFoundError('Caixa não encontrada')
    await requireAccess(existing.pipelineId, userId, 'editor')
    await repo.softDeleteBox(boxId)
    publish('crm:box', { pipelineId: existing.pipelineId, type: 'deleted', boxId })
  },

  async batchUpdateBoxes(pipelineId: string, userId: string, boxIds: string[], set: { stageId?: string; assigneeIds?: string[] }) {
    await requireAccess(pipelineId, userId, 'editor')
    if (set.stageId) {
      const stage = await repo.findStage(set.stageId)
      if (!stage || stage.pipelineId !== pipelineId) throw new NotFoundError('Etapa não encontrada')
    }
    const data: Record<string, unknown> = {}
    if (set.stageId) data.stageId = set.stageId
    const count = await repo.batchUpdateBoxes(boxIds, pipelineId, data)
    if (count === null) throw new ConflictError('Um ou mais ids não pertencem a este pipeline; nada foi alterado')
    if (set.assigneeIds) await repo.setAssigneesBatch(boxIds, set.assigneeIds)
    publish('crm:pipeline', { pipelineId, type: 'boxes_batch_updated', boxIds })
    return count
  },

  // ── activities ────────────────────────────────────────────────────────
  async listActivities(boxId: string, userId: string, limit: number, cursor?: string) {
    const box = await repo.findBoxWithPipeline(boxId)
    if (!box) throw new NotFoundError('Caixa não encontrada')
    await requireAccess(box.pipelineId, userId)
    const rows = await repo.listActivities(boxId, limit, cursor)
    const hasMore = rows.length > limit
    const items = hasMore ? rows.slice(0, limit) : rows
    const last = items[items.length - 1]
    return { items, nextCursor: hasMore && last ? last.createdAt.toISOString() : null }
  },

  async createActivity(boxId: string, userId: string, data: { type: string; content: Record<string, unknown>; dueAt?: string }) {
    const box = await repo.findBoxWithPipeline(boxId)
    if (!box) throw new NotFoundError('Caixa não encontrada')
    await requireAccess(box.pipelineId, userId, 'editor')
    const activity = await repo.createActivity(boxId, userId, {
      type: data.type, content: data.content as Prisma.InputJsonValue, dueAt: data.dueAt ? new Date(data.dueAt) : undefined,
    })
    publish('crm:box', { pipelineId: box.pipelineId, type: 'activity', boxId, activity })
    return activity
  },

  async listUsers() {
    return repo.listUsersBasic()
  },

  // ── arquivos (RF20) ───────────────────────────────────────────────────────
  async uploadFile(boxId: string, userId: string, file: { originalname: string; mimetype: string; size: number; buffer: Buffer }) {
    const box = await repo.findBoxWithPipeline(boxId)
    if (!box) throw new NotFoundError('Caixa não encontrada')
    await requireAccess(box.pipelineId, userId, 'editor')
    if (file.size > MAX_CRM_FILE_BYTES) {
      throw new ConflictError(`Arquivo excede o limite de ${MAX_CRM_FILE_BYTES / 1024 / 1024}MB`)
    }

    await ensureBucket()
    // Reaproveita o bucket dos anexos grandes de e-mail, com prefixo próprio
    // — evita provisionar um bucket novo só pra isso.
    const storageKey = `crm/${boxId}/${crypto.randomUUID()}-${file.originalname}`
    await minio.putObject(LARGE_ATTACHMENTS_BUCKET, storageKey, file.buffer, file.size, {
      'Content-Type': file.mimetype || 'application/octet-stream',
    })

    const created = await repo.createFile({
      boxId, filename: file.originalname, mimeType: file.mimetype || 'application/octet-stream',
      size: file.size, storageKey, uploadedById: userId,
    })
    publish('crm:box', { pipelineId: box.pipelineId, type: 'file_added', boxId })
    return created
  },

  async downloadFile(fileId: string, userId: string) {
    const file = await repo.findFile(fileId)
    if (!file) throw new NotFoundError('Arquivo não encontrado')
    await requireAccess(file.box.pipelineId, userId)
    const stream = await minio.getObject(LARGE_ATTACHMENTS_BUCKET, file.storageKey)
    return { stream, filename: file.filename, mimeType: file.mimeType, size: file.size }
  },

  async deleteFile(fileId: string, userId: string) {
    const file = await repo.findFile(fileId)
    if (!file) throw new NotFoundError('Arquivo não encontrado')
    await requireAccess(file.box.pipelineId, userId, 'editor')
    await minio.removeObject(LARGE_ATTACHMENTS_BUCKET, file.storageKey).catch(() => {})
    await repo.removeFile(fileId)
    publish('crm:box', { pipelineId: file.box.pipelineId, type: 'file_removed', boxId: file.box.id })
  },

  // ── vínculo com e-mail (RF21-25) ──────────────────────────────────────────
  async linkEmail(boxId: string, userId: string, accountId: string, messageId: string) {
    const box = await repo.findBoxWithPipeline(boxId)
    if (!box) throw new NotFoundError('Caixa não encontrada')
    await requireAccess(box.pipelineId, userId, 'editor')

    const msg = await repo.findMessageForLink(messageId)
    if (!msg || msg.accountId !== accountId) throw new NotFoundError('E-mail não encontrado')
    // RF21: exige acesso à conta de origem — nunca vincula e-mail de caixa alheia.
    if (msg.folder.account.userId !== userId) throw new ForbiddenError('Sem acesso a esta conta de e-mail')
    if (!msg.messageId) throw new ConflictError('E-mail sem Message-ID; não é possível vincular')

    const link = await repo.createEmailLink({
      boxId, accountId, rfcMessageId: msg.messageId, subject: msg.subject, fromEmail: msg.fromEmail, date: msg.date,
    })
    publish('crm:box', { pipelineId: box.pipelineId, type: 'email_linked', boxId })
    return link
  },

  async unlinkEmail(boxId: string, userId: string, linkId: string) {
    const box = await repo.findBoxWithPipeline(boxId)
    if (!box) throw new NotFoundError('Caixa não encontrada')
    await requireAccess(box.pipelineId, userId, 'editor')
    const link = await repo.findEmailLink(linkId)
    if (!link || link.boxId !== boxId) throw new NotFoundError('Vínculo não encontrado')
    await repo.removeEmailLink(linkId)
    publish('crm:box', { pipelineId: box.pipelineId, type: 'email_unlinked', boxId })
  },

  // RF25: só mostra remetente/assunto/data (o que o CrmEmailLink guarda) —
  // nunca o corpo — e só dos boxes a que o usuário tem acesso.
  async listBoxesForMessage(userId: string, accountId: string, rfcMessageId: string) {
    const links = await repo.findLinkedBoxesForMessage(accountId, rfcMessageId)
    const out: { boxId: string; pipelineId: string; boxName: string }[] = []
    for (const link of links) {
      if (link.box.deletedAt) continue
      const pipeline = await repo.findPipelineRaw(link.box.pipelineId)
      if (!pipeline) continue
      const membership = await repo.findMembership(pipeline.id, userId)
      if (!repo.resolveRole(pipeline, userId, membership)) continue
      out.push({ boxId: link.box.id, pipelineId: link.box.pipelineId, boxName: link.box.name })
    }
    return out
  },

  // Chamado pelo relay de mail:new (index.ts) quando uma resposta chega: se o
  // Message-ID que ela responde (inReplyTo) já está vinculado a algum box,
  // a nova mensagem entra no mesmo box (RF22). Nunca cria box sozinho (RF23).
  async autoAttachReply(accountId: string, messageId: string, inReplyTo: string) {
    const links = await repo.findLinkedBoxesForMessage(accountId, inReplyTo)
    if (!links.length) return
    const msg = await repo.findMessageForLink(messageId)
    if (!msg || !msg.messageId) return
    for (const link of links) {
      if (link.box.deletedAt) continue
      await repo.createEmailLink({
        boxId: link.box.id, accountId, rfcMessageId: msg.messageId, subject: msg.subject, fromEmail: msg.fromEmail, date: msg.date,
      })
      publish('crm:box', { pipelineId: link.box.pipelineId, type: 'email_linked', boxId: link.box.id })
    }
  },

  // ── import/export (RF26/RF27/RF29) ───────────────────────────────────────
  async importCsv(pipelineId: string, userId: string, buffer: Buffer, mode: 'preview' | 'commit') {
    await requireAccess(pipelineId, userId, 'editor')
    const detail = await repo.pipelineDetail(pipelineId)
    if (!detail) throw new NotFoundError('Pipeline não encontrado')

    let rows: ParsedRow[]
    try {
      rows = parseCsvBuffer(buffer)
    } catch {
      throw new ConflictError('CSV inválido ou mal formatado')
    }
    if (rows.length > MAX_IMPORT_ROWS) throw new ConflictError(`CSV tem mais de ${MAX_IMPORT_ROWS} linhas; divida o arquivo`)

    const stageByName = new Map(detail.stages.map(s => [s.name.trim().toLowerCase(), s.id]))
    const columnByName = new Map(detail.columns.map(c => [c.name.trim().toLowerCase(), c.id]))
    const defaultStageId = detail.stages[0]?.id ?? null

    const rejected: { line: number; reason: string }[] = []
    const candidates: { row: ParsedRow; stageId: string | null }[] = []
    rows.forEach((row, i) => {
      if (!row.name) { rejected.push({ line: i + 2, reason: 'nome vazio' }); return }
      let stageId = defaultStageId
      if (row.stageName) {
        const match = stageByName.get(row.stageName.trim().toLowerCase())
        if (!match) { rejected.push({ line: i + 2, reason: `etapa desconhecida: "${row.stageName}"` }); return }
        stageId = match
      }
      candidates.push({ row, stageId })
    })

    const existingKeys = await repo.existingImportKeys(pipelineId, candidates.map(c => c.row.importKey))
    const toCreate = candidates.filter(c => !existingKeys.has(c.row.importKey))
    const toSkip = candidates.length - toCreate.length

    if (mode === 'preview') {
      return {
        totalRows: rows.length, toCreate: toCreate.length, toSkip, rejected: rejected.slice(0, 50),
        rejectedCount: rejected.length,
      }
    }

    let position = (await repo.maxBoxPosition(pipelineId, null)) + 1
    const created = await repo.createImportedBoxes({
      pipelineId, createdById: userId,
      rows: toCreate.map(c => ({
        name: c.row.name, stageId: c.stageId, notes: c.row.notes,
        fields: mapFields(c.row, columnByName) as Prisma.InputJsonValue,
        importKey: c.row.importKey, position: position++,
      })),
    })
    publish('crm:pipeline', { pipelineId, type: 'imported', created })
    return { totalRows: rows.length, created, toSkip, rejected: rejected.slice(0, 50), rejectedCount: rejected.length }
  },

  async exportCsv(pipelineId: string, userId: string) {
    await requireAccess(pipelineId, userId)
    const detail = await repo.pipelineDetail(pipelineId)
    if (!detail) throw new NotFoundError('Pipeline não encontrado')
    const boxes = await repo.boxesForExport(pipelineId)
    const header = ['Nome', 'Etapa', 'Anotações', 'Responsáveis', ...detail.columns.map(c => c.name)]
    const rows = boxes.map(b => [
      b.name,
      b.stage?.name ?? '',
      b.notes,
      b.assignees.map(a => a.user.name || a.user.email).join('; '),
      ...detail.columns.map(c => String((b.fields as Record<string, unknown>)?.[c.id] ?? '')),
    ])
    return buildCsv(header, rows)
  },
}

async function repoCreateStageChangeActivity(boxId: string, authorId: string, from: string | null, to: string | null) {
  await repo.createActivity(boxId, authorId, { type: 'stage_change', content: { from, to } as Prisma.InputJsonValue })
}

// Cursor opaco (base64 de [valor-de-ordenação, id]) — genérico o bastante pra
// qualquer um dos BOX_SORT_FIELDS (número, string ou data), sem depender de um
// separador que poderia aparecer dentro de um nome de box (RF11).
function encodeBoxCursor(value: string | number, id: string): string {
  return Buffer.from(JSON.stringify([value, id])).toString('base64url')
}

function decodeBoxCursor(cursor: string): { value: string | number; id: string } {
  try {
    const [value, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if ((typeof value !== 'string' && typeof value !== 'number') || typeof id !== 'string') throw new Error()
    return { value, id }
  } catch {
    throw new Error('Invalid cursor format')
  }
}

function sortValueOf(box: { position: number; name: string; updatedAt: Date; createdAt: Date }, field: BoxSortField): string | number {
  const v = box[field]
  return v instanceof Date ? v.toISOString() : v
}
