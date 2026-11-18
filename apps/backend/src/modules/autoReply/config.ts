import { z } from 'zod'
import { prisma } from '../../lib/prisma'
import { TestRecipientSchema } from './recipients'
import { checkReadiness, Readiness } from './readiness'
import { listAssets, AssetMeta } from './assets'
import { knowledgeStats } from './knowledge'

// Regras de negócio da configuração do agente por caixa. Usado pela rota admin
// (/admin/auto-reply/:accountId) e pela aba "Agente" do perfil da conta
// (/accounts/:accountId/auto-reply).

export const ConfigSchema = z.object({
  mode: z.enum(['off', 'shadow', 'test', 'live']),
  testRecipient: TestRecipientSchema.nullable().optional(),
  clientName: z.string().max(200).optional(),
  signature: z.string().max(2000).optional(),
  dailyLimit: z.number().int().min(1).max(500).optional(),
  knowledgeAccountId: z.string().uuid().nullable().optional(),
}).refine(v => v.mode !== 'test' || !!v.testRecipient, { message: 'testRecipient obrigatório no modo test' })

export type ConfigInput = z.infer<typeof ConfigSchema>

export class AutoReplyConfigError extends Error {
  constructor(public status: number, message: string, public extra?: Record<string, unknown>) { super(message) }
}

// Caixa que guarda o conteúdo (base e anexos): a própria, ou a "dona" quando a caixa é filha.
export async function resolveContentAccountId(accountId: string): Promise<string> {
  const cfg = await prisma.autoReplyConfig.findUnique({ where: { accountId }, select: { knowledgeAccountId: true } })
  return cfg?.knowledgeAccountId ?? accountId
}

// `userId` limita a dona do conteúdo a caixas do mesmo usuário (rota do perfil). Admin passa undefined.
export async function applyConfig(accountId: string, input: ConfigInput, userId?: string) {
  const account = await prisma.mailAccount.findUnique({ where: { id: accountId }, select: { id: true } })
  if (!account) throw new AutoReplyConfigError(404, 'Conta não encontrada')

  const owner = input.knowledgeAccountId
  if (owner) {
    if (owner === account.id) throw new AutoReplyConfigError(400, 'knowledgeAccountId não pode ser a própria caixa')
    if (userId && !(await prisma.mailAccount.findFirst({ where: { id: owner, userId }, select: { id: true } }))) {
      throw new AutoReplyConfigError(400, 'Caixa dona do conteúdo não encontrada')
    }
    const ownerCfg = await prisma.autoReplyConfig.findUnique({ where: { accountId: owner }, select: { knowledgeAccountId: true } })
    if (!ownerCfg) throw new AutoReplyConfigError(400, 'Caixa dona do conteúdo não tem configuração do agente')
    if (ownerCfg.knowledgeAccountId) throw new AutoReplyConfigError(400, 'A caixa dona não pode apontar para outra (sem encadeamento)')
  }

  // Modo live só liga depois de passar na verificação de prontidão (bloqueios).
  if (input.mode === 'live') {
    const readiness = await checkReadiness(account.id)
    if (!readiness.ok) throw new AutoReplyConfigError(409, 'Caixa não está pronta para o modo live', { readiness })
  }

  const prev = await prisma.autoReplyConfig.findUnique({ where: { accountId: account.id }, select: { mode: true } })
  const enteringLive = input.mode === 'live' && prev?.mode !== 'live'
  const data = {
    ...input, testRecipient: input.testRecipient ?? null, knowledgeAccountId: input.knowledgeAccountId ?? null,
    ...(enteringLive ? { metricsSince: new Date() } : {}),
  }
  return prisma.autoReplyConfig.upsert({
    where: { accountId: account.id }, create: { accountId: account.id, ...data }, update: data,
  })
}

export interface AgentProfile {
  accountId: string
  email: string
  envEnabled: boolean
  config: {
    mode: string; clientName: string; signature: string; dailyLimit: number
    testRecipient: string | null; knowledgeAccountId: string | null; metricsSince: Date | null
  } | null
  // Caixa que guarda o conteúdo exibido abaixo (a própria ou a dona).
  content: { accountId: string; email: string; shared: boolean }
  assets: AssetMeta[]
  knowledge: Array<{ source: string; chunks: number }>
  readiness: Readiness
  // Outras caixas do usuário que podem ser donas do conteúdo (têm agente e não são filhas).
  ownerCandidates: Array<{ accountId: string; email: string }>
}

export async function getAgentProfile(accountId: string, userId: string): Promise<AgentProfile | null> {
  const account = await prisma.mailAccount.findFirst({
    where: { id: accountId, userId }, select: { id: true, emailAddress: true, autoReplyConfig: true },
  })
  if (!account) return null
  const cfg = account.autoReplyConfig
  const contentId = cfg?.knowledgeAccountId ?? account.id
  const contentAccount = contentId === account.id
    ? { emailAddress: account.emailAddress }
    : await prisma.mailAccount.findUnique({ where: { id: contentId }, select: { emailAddress: true } })

  const [assets, knowledge, readiness, candidates] = await Promise.all([
    listAssets(contentId),
    knowledgeStats(contentId).catch(() => []),
    checkReadiness(account.id),
    prisma.mailAccount.findMany({
      where: { userId, id: { not: account.id }, autoReplyConfig: { is: { knowledgeAccountId: null } } },
      select: { id: true, emailAddress: true }, orderBy: { emailAddress: 'asc' }, take: 200,
    }),
  ])

  return {
    accountId: account.id,
    email: account.emailAddress,
    envEnabled: process.env.AUTOREPLY_ENABLED === 'true',
    config: cfg && {
      mode: cfg.mode, clientName: cfg.clientName, signature: cfg.signature, dailyLimit: cfg.dailyLimit,
      testRecipient: cfg.testRecipient, knowledgeAccountId: cfg.knowledgeAccountId, metricsSince: cfg.metricsSince,
    },
    content: { accountId: contentId, email: contentAccount?.emailAddress ?? '', shared: contentId !== account.id },
    assets, knowledge, readiness,
    ownerCandidates: candidates.map(c => ({ accountId: c.id, email: c.emailAddress })),
  }
}
