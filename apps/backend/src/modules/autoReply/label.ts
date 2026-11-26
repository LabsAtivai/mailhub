import { prisma } from '../../lib/prisma'
import { scope } from '../../lib/logger'

const log = scope('autoReply')

export const AGENT_LABEL_NAME = 'Respondido por agente'
const AGENT_LABEL_COLOR = '#607D8B'

// Marca o e-mail recebido que o agente respondeu de verdade. Nunca lança erro: a resposta já
// saiu, e uma falha aqui não pode transformar o envio em `error` no AutoReplyLog.
export async function tagAnsweredByAgent(userId: string, messageId: string): Promise<void> {
  try {
    const label = await prisma.label.upsert({
      where: { userId_name: { userId, name: AGENT_LABEL_NAME } },
      create: { userId, name: AGENT_LABEL_NAME, color: AGENT_LABEL_COLOR },
      update: {},
    })
    await prisma.messageLabel.upsert({
      where: { messageId_labelId: { messageId, labelId: label.id } },
      create: { messageId, labelId: label.id },
      update: {},
    })
  } catch (err) {
    log.warn({ messageId, reason: err instanceof Error ? err.message : String(err) }, 'agent label failed')
  }
}
