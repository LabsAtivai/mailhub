import { describe, it, expect, beforeEach, vi } from 'vitest'

const publish = vi.hoisted(() => vi.fn())
const repo = vi.hoisted(() => ({
  findPipelineRaw: vi.fn(),
  findMembership: vi.fn(),
  resolveRole: vi.fn(),
  findBoxWithPipeline: vi.fn(),
  findMessageForLink: vi.fn(),
  createEmailLink: vi.fn(),
  findEmailLink: vi.fn(),
  removeEmailLink: vi.fn(),
  findLinkedBoxesForMessage: vi.fn(),
}))

vi.mock('../realtime', () => ({ publish }))
vi.mock('../repository', () => ({ crmRepository: repo }))
// Mesma razão do access.test.ts: messages/useCases.ts importa lib/crypto.ts de
// verdade, que valida ENCRYPTION_KEY ao carregar (falha em ambiente sem essa env var).
vi.mock('../../../lib/crypto', () => ({ decrypt: vi.fn(), encrypt: vi.fn() }))

import { crmUseCases as uc } from '../useCases'
import { NotFoundError, ForbiddenError } from '../../messages/useCases'
import { ConflictError } from '../../labels/useCases'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const PIPE = U(1), OWNER = U(2), OTHER_USER = U(3), BOX = U(5), ACC = U(6), MSG = U(7), LINK = U(8)

function realResolveRole(p: { ownerId: string; visibility: string }, userId: string, membership: { role: string } | null) {
  if (p.ownerId === userId) return 'owner'
  if (membership) return membership.role
  if (p.visibility === 'team') return 'viewer'
  return null
}

beforeEach(() => {
  vi.clearAllMocks()
  repo.resolveRole.mockImplementation(realResolveRole)
  repo.findBoxWithPipeline.mockResolvedValue({ id: BOX, pipelineId: PIPE })
  repo.findPipelineRaw.mockResolvedValue({ id: PIPE, ownerId: OWNER, visibility: 'private' })
})

describe('RF21 — vincular e-mail exige acesso à conta de origem', () => {
  it('rejeita quando o e-mail é de conta de outro usuário', async () => {
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.findMessageForLink.mockResolvedValue({
      id: MSG, accountId: ACC, messageId: '<abc@x>', subject: 's', fromEmail: 'a@b.com', date: new Date(),
      folder: { account: { userId: OTHER_USER } }, // conta não é do OWNER
    })
    await expect(uc.linkEmail(BOX, OWNER, ACC, MSG)).rejects.toBeInstanceOf(ForbiddenError)
    expect(repo.createEmailLink).not.toHaveBeenCalled()
  })

  it('vincula quando a conta é do próprio usuário', async () => {
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.findMessageForLink.mockResolvedValue({
      id: MSG, accountId: ACC, messageId: '<abc@x>', subject: 's', fromEmail: 'a@b.com', date: new Date(),
      folder: { account: { userId: OWNER } },
    })
    repo.createEmailLink.mockResolvedValue({ id: LINK })
    await uc.linkEmail(BOX, OWNER, ACC, MSG)
    expect(repo.createEmailLink).toHaveBeenCalledWith(expect.objectContaining({ boxId: BOX, rfcMessageId: '<abc@x>' }))
  })

  it('e-mail sem Message-ID não pode ser vinculado', async () => {
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.findMessageForLink.mockResolvedValue({
      id: MSG, accountId: ACC, messageId: null, subject: 's', fromEmail: 'a@b.com', date: new Date(),
      folder: { account: { userId: OWNER } },
    })
    await expect(uc.linkEmail(BOX, OWNER, ACC, MSG)).rejects.toBeInstanceOf(ConflictError)
  })
})

describe('RF22/RF23 — resposta entra no box vinculado, e-mail nunca cria box sozinho', () => {
  it('sem vínculo prévio, nada acontece (nenhum box é criado)', async () => {
    repo.findLinkedBoxesForMessage.mockResolvedValue([])
    await uc.autoAttachReply(ACC, MSG, '<original@x>')
    expect(repo.createEmailLink).not.toHaveBeenCalled()
    expect(repo.findMessageForLink).not.toHaveBeenCalled()
  })

  it('com vínculo prévio, a resposta entra no mesmo box', async () => {
    repo.findLinkedBoxesForMessage.mockResolvedValue([
      { box: { id: BOX, pipelineId: PIPE, deletedAt: null } },
    ])
    repo.findMessageForLink.mockResolvedValue({
      id: MSG, accountId: ACC, messageId: '<reply@x>', subject: 'Re: s', fromEmail: 'a@b.com', date: new Date(),
    })
    await uc.autoAttachReply(ACC, MSG, '<original@x>')
    expect(repo.createEmailLink).toHaveBeenCalledWith(expect.objectContaining({ boxId: BOX, rfcMessageId: '<reply@x>' }))
  })

  it('ignora box já excluído', async () => {
    repo.findLinkedBoxesForMessage.mockResolvedValue([
      { box: { id: BOX, pipelineId: PIPE, deletedAt: new Date() } },
    ])
    repo.findMessageForLink.mockResolvedValue({ id: MSG, accountId: ACC, messageId: '<reply@x>' })
    await uc.autoAttachReply(ACC, MSG, '<original@x>')
    expect(repo.createEmailLink).not.toHaveBeenCalled()
  })
})

describe('AT08 — privacidade do e-mail vinculado', () => {
  it('listBoxesForMessage só devolve boxId/pipelineId/nome, nunca corpo do e-mail', async () => {
    repo.findLinkedBoxesForMessage.mockResolvedValue([
      { box: { id: BOX, pipelineId: PIPE, name: 'Negócio X', deletedAt: null } },
    ])
    repo.findMembership.mockResolvedValue({ role: 'viewer' })
    const result = await uc.listBoxesForMessage(OTHER_USER, ACC, '<msg@x>')
    expect(result).toEqual([{ boxId: BOX, pipelineId: PIPE, boxName: 'Negócio X' }])
  })

  it('não lista box de pipeline sem acesso', async () => {
    repo.findLinkedBoxesForMessage.mockResolvedValue([
      { box: { id: BOX, pipelineId: PIPE, name: 'Negócio X', deletedAt: null } },
    ])
    repo.findMembership.mockResolvedValue(null)
    repo.findPipelineRaw.mockResolvedValue({ id: PIPE, ownerId: OWNER, visibility: 'private' })
    const result = await uc.listBoxesForMessage(OTHER_USER, ACC, '<msg@x>')
    expect(result).toEqual([])
  })
})

describe('unlinkEmail', () => {
  it('rejeita vínculo de outra caixa', async () => {
    repo.findMembership.mockResolvedValue({ role: 'editor' })
    repo.findEmailLink.mockResolvedValue({ id: LINK, boxId: U(99) })
    await expect(uc.unlinkEmail(BOX, OWNER, LINK)).rejects.toBeInstanceOf(NotFoundError)
    expect(repo.removeEmailLink).not.toHaveBeenCalled()
  })
})
