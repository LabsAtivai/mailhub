import { describe, it, expect, beforeEach, vi } from 'vitest'

const publish = vi.hoisted(() => vi.fn())
const repo = vi.hoisted(() => ({
  findPipelineRaw: vi.fn(),
  findMembership: vi.fn(),
  resolveRole: vi.fn(),
  findStageByName: vi.fn(),
  maxStagePosition: vi.fn(),
  createStage: vi.fn(),
  findStage: vi.fn(),
  activeBoxCountForStage: vi.fn(),
  deleteStage: vi.fn(),
  findBoxWithPipeline: vi.fn(),
  updateBoxVersioned: vi.fn(),
  findBox: vi.fn(),
  setAssignees: vi.fn(),
  setFollowers: vi.fn(),
  setLinkedBoxes: vi.fn(),
  batchUpdateBoxes: vi.fn(),
  setAssigneesBatch: vi.fn(),
  createFile: vi.fn(),
  findFile: vi.fn(),
  removeFile: vi.fn(),
  listBoxes: vi.fn(),
}))

vi.mock('../../../lib/minio', () => ({
  minio: { putObject: vi.fn(), getObject: vi.fn(), removeObject: vi.fn().mockResolvedValue(undefined) },
  ensureBucket: vi.fn().mockResolvedValue(undefined),
  LARGE_ATTACHMENTS_BUCKET: 'test-bucket',
}))

vi.mock('../realtime', () => ({ publish }))
vi.mock('../repository', () => ({
  crmRepository: repo,
  // resolveRole real implementation needed by access checks; keep logic inline
}))
// useCases.ts importa NotFoundError/ForbiddenError de messages/useCases.ts, que
// importa lib/crypto.ts de verdade — e esse módulo valida ENCRYPTION_KEY ao
// carregar. Sem mock, falha em qualquer ambiente sem essa env var (ex.: CI).
vi.mock('../../../lib/crypto', () => ({ decrypt: vi.fn(), encrypt: vi.fn() }))

import { crmUseCases as uc } from '../useCases'
import { NotFoundError, ForbiddenError } from '../../messages/useCases'
import { ConflictError } from '../../labels/useCases'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PIPE = U(1), OWNER = U(2), OTHER_USER = U(3), STAGE = U(4), BOX = U(5)

function pipeline(overrides: Partial<{ ownerId: string; visibility: string }> = {}) {
  return { id: PIPE, ownerId: OWNER, visibility: 'private', ...overrides }
}

// resolveRole é lógica pura do repositório real; reimplementamos aqui igual
// ao original pra não depender do mock cobrir tudo.
function realResolveRole(p: { ownerId: string; visibility: string }, userId: string, membership: { role: string } | null) {
  if (p.ownerId === userId) return 'owner'
  if (membership) return membership.role
  if (p.visibility === 'team') return 'viewer'
  return null
}

beforeEach(() => {
  vi.clearAllMocks()
  repo.resolveRole.mockImplementation(realResolveRole)
})

describe('AT04 — acesso negado a pipeline privado', () => {
  it('rejeita quem não é dono nem membro', async () => {
    repo.findPipelineRaw.mockResolvedValue(pipeline({ visibility: 'private' }))
    repo.findMembership.mockResolvedValue(null)
    await expect(uc.createStage(PIPE, OTHER_USER, { name: 'Nova' })).rejects.toBeInstanceOf(ForbiddenError)
    expect(repo.createStage).not.toHaveBeenCalled()
  })

  it('pipeline inexistente (ou já excluído) dá 404, nunca vaza dado', async () => {
    repo.findPipelineRaw.mockResolvedValue(null)
    await expect(uc.createStage(PIPE, OTHER_USER, { name: 'Nova' })).rejects.toBeInstanceOf(NotFoundError)
  })

  it('viewer não pode criar etapa (precisa de editor)', async () => {
    repo.findPipelineRaw.mockResolvedValue(pipeline({ visibility: 'team' }))
    repo.findMembership.mockResolvedValue(null) // team => viewer implícito
    await expect(uc.createStage(PIPE, OTHER_USER, { name: 'Nova' })).rejects.toBeInstanceOf(ForbiddenError)
  })
})

describe('AT03 — proteção de etapas', () => {
  it('bloqueia exclusão de etapa com boxes ativos', async () => {
    repo.findPipelineRaw.mockResolvedValue(pipeline())
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.findStage.mockResolvedValue({ id: STAGE, pipelineId: PIPE })
    repo.activeBoxCountForStage.mockResolvedValue(3)
    await expect(uc.deleteStage(PIPE, STAGE, OWNER)).rejects.toBeInstanceOf(ConflictError)
    expect(repo.deleteStage).not.toHaveBeenCalled()
  })

  it('bloqueia nome de etapa duplicado', async () => {
    repo.findPipelineRaw.mockResolvedValue(pipeline())
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.findStageByName.mockResolvedValue({ id: U(9) })
    await expect(uc.createStage(PIPE, OWNER, { name: 'Lead' })).rejects.toBeInstanceOf(ConflictError)
    expect(repo.createStage).not.toHaveBeenCalled()
  })

  it('permite excluir etapa sem boxes ativos', async () => {
    repo.findPipelineRaw.mockResolvedValue(pipeline())
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.findStage.mockResolvedValue({ id: STAGE, pipelineId: PIPE })
    repo.activeBoxCountForStage.mockResolvedValue(0)
    await uc.deleteStage(PIPE, STAGE, OWNER)
    expect(repo.deleteStage).toHaveBeenCalledWith(STAGE)
  })
})

describe('AT05 — edição concorrente', () => {
  it('versão desatualizada devolve 409 e não publica', async () => {
    repo.findBoxWithPipeline.mockResolvedValue({ id: BOX, pipelineId: PIPE, stageId: STAGE })
    repo.findPipelineRaw.mockResolvedValue(pipeline())
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.updateBoxVersioned.mockResolvedValue(false) // ninguém casou a versão
    await expect(uc.updateBox(BOX, OWNER, { version: 1, notes: 'texto novo' })).rejects.toBeInstanceOf(ConflictError)
    expect(publish).not.toHaveBeenCalled()
  })

  it('versão correta aplica e publica', async () => {
    repo.findBoxWithPipeline.mockResolvedValue({ id: BOX, pipelineId: PIPE, stageId: STAGE })
    repo.findPipelineRaw.mockResolvedValue(pipeline())
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.updateBoxVersioned.mockResolvedValue(true)
    repo.findBox.mockResolvedValue({ id: BOX, version: 2 })
    const result = await uc.updateBox(BOX, OWNER, { version: 1, notes: 'texto novo' })
    expect(result).toEqual({ id: BOX, version: 2 })
    expect(publish).toHaveBeenCalledTimes(1)
  })
})

describe('RF20 — arquivos', () => {
  it('viewer não pode subir arquivo (precisa de editor)', async () => {
    repo.findBoxWithPipeline.mockResolvedValue({ id: BOX, pipelineId: PIPE })
    repo.findPipelineRaw.mockResolvedValue(pipeline({ visibility: 'team' }))
    repo.findMembership.mockResolvedValue(null) // team => viewer implícito
    await expect(uc.uploadFile(BOX, OTHER_USER, { originalname: 'a.pdf', mimetype: 'application/pdf', size: 10, buffer: Buffer.from('x') }))
      .rejects.toBeInstanceOf(ForbiddenError)
    expect(repo.createFile).not.toHaveBeenCalled()
  })

  it('recusa arquivo acima do limite', async () => {
    repo.findBoxWithPipeline.mockResolvedValue({ id: BOX, pipelineId: PIPE })
    repo.findPipelineRaw.mockResolvedValue(pipeline())
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    const big = Buffer.alloc(1)
    await expect(uc.uploadFile(BOX, OWNER, { originalname: 'a.pdf', mimetype: 'application/pdf', size: 21 * 1024 * 1024, buffer: big }))
      .rejects.toBeInstanceOf(ConflictError)
    expect(repo.createFile).not.toHaveBeenCalled()
  })

  it('download exige acesso ao pipeline do box dono do arquivo', async () => {
    repo.findFile.mockResolvedValue({ id: U(10), storageKey: 'k', filename: 'a.pdf', mimeType: 'application/pdf', size: 1, box: { id: BOX, pipelineId: PIPE } })
    repo.findPipelineRaw.mockResolvedValue(pipeline({ visibility: 'private' }))
    repo.findMembership.mockResolvedValue(null)
    await expect(uc.downloadFile(U(10), OTHER_USER)).rejects.toBeInstanceOf(ForbiddenError)
  })

  it('excluir arquivo chama removeFile só com acesso de editor', async () => {
    repo.findFile.mockResolvedValue({ id: U(10), storageKey: 'k', filename: 'a.pdf', mimeType: 'application/pdf', size: 1, box: { id: BOX, pipelineId: PIPE } })
    repo.findPipelineRaw.mockResolvedValue(pipeline())
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    await uc.deleteFile(U(10), OWNER)
    expect(repo.removeFile).toHaveBeenCalledWith(U(10))
  })
})

describe('RF11 — filtro e ordenação da lista de boxes', () => {
  beforeEach(() => {
    repo.findPipelineRaw.mockResolvedValue(pipeline({ visibility: 'team' }))
    repo.findMembership.mockResolvedValue(null) // team => viewer basta pra listar
  })

  it('repassa q, sortBy e sortDir pro repositório', async () => {
    repo.listBoxes.mockResolvedValue([])
    await uc.listBoxes(PIPE, OTHER_USER, { limit: 10, includeDeleted: false, q: 'acme', sortBy: 'name', sortDir: 'desc' })
    expect(repo.listBoxes).toHaveBeenCalledWith(PIPE, expect.objectContaining({ q: 'acme', sortBy: 'name', sortDir: 'desc' }))
  })

  it('nextCursor codifica o valor do campo de ordenação, não só a posição', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => ({ id: U(20 + i), position: i, name: `b${i}`, updatedAt: new Date(), createdAt: new Date() }))
    repo.listBoxes.mockResolvedValue(rows) // 3 > limit(2) => tem próxima página
    const result = await uc.listBoxes(PIPE, OTHER_USER, { limit: 2, includeDeleted: false, sortBy: 'name', sortDir: 'asc' })
    expect(result.items).toHaveLength(2)
    expect(result.nextCursor).toBeTruthy()
    const decoded = JSON.parse(Buffer.from(result.nextCursor as string, 'base64url').toString('utf8'))
    expect(decoded).toEqual(['b1', U(21)]) // valor do campo "name" do último item da página, não a posição
  })
})

describe('AT06 — lote tudo ou nada', () => {
  it('não move nada se um box for de outro pipeline', async () => {
    repo.findPipelineRaw.mockResolvedValue(pipeline())
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.findStage.mockResolvedValue({ id: STAGE, pipelineId: PIPE })
    repo.batchUpdateBoxes.mockResolvedValue(null) // repo detectou id de fora
    await expect(uc.batchUpdateBoxes(PIPE, OWNER, [BOX, U(999)], { stageId: STAGE }))
      .rejects.toBeInstanceOf(ConflictError)
    expect(repo.setAssigneesBatch).not.toHaveBeenCalled()
  })

  it('move todos quando todos pertencem ao pipeline', async () => {
    repo.findPipelineRaw.mockResolvedValue(pipeline())
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.findStage.mockResolvedValue({ id: STAGE, pipelineId: PIPE })
    repo.batchUpdateBoxes.mockResolvedValue(2)
    const count = await uc.batchUpdateBoxes(PIPE, OWNER, [BOX, U(6)], { stageId: STAGE })
    expect(count).toBe(2)
  })
})
