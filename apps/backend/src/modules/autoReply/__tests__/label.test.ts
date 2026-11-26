import { beforeEach, describe, expect, it, vi } from 'vitest'

const labelUpsert = vi.fn()
const linkUpsert = vi.fn()
vi.mock('../../../lib/prisma', () => ({
  prisma: {
    label: { upsert: (...a: unknown[]) => labelUpsert(...a) },
    messageLabel: { upsert: (...a: unknown[]) => linkUpsert(...a) },
  },
}))

import { AGENT_LABEL_NAME, tagAnsweredByAgent } from '../label'

describe('etiqueta "Respondido por agente"', () => {
  beforeEach(() => {
    labelUpsert.mockReset().mockResolvedValue({ id: 'label-1' })
    linkUpsert.mockReset().mockResolvedValue({})
  })

  it('cria a etiqueta do usuário e liga à mensagem', async () => {
    await tagAnsweredByAgent('user-1', 'msg-1')
    expect(labelUpsert.mock.calls[0][0].where.userId_name).toEqual({ userId: 'user-1', name: AGENT_LABEL_NAME })
    expect(linkUpsert.mock.calls[0][0].create).toEqual({ messageId: 'msg-1', labelId: 'label-1' })
  })

  it('não propaga falha, para o envio já feito não virar erro', async () => {
    linkUpsert.mockRejectedValue(new Error('mensagem removida'))
    await expect(tagAnsweredByAgent('user-1', 'msg-1')).resolves.toBeUndefined()
  })
})
