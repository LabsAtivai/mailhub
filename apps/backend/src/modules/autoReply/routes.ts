import { Router, Response } from 'express'
import { z } from 'zod'
import { requireAuth, requireAdmin, AuthRequest } from '../../middleware/auth'
import { prisma } from '../../lib/prisma'
import { scope } from '../../lib/logger'
import { OpenAiError } from '../ai/openaiClient'
import { getAutoReplyMetrics } from './metrics'
import { ingestDocument, knowledgeStats, deleteKnowledgeSource } from './knowledge'
import { checkReadiness } from './readiness'
import { listAssets, upsertAsset, deleteAsset } from './assets'
import { getAutoReplyOverview } from './overview'
import { syncPendingSuppressions, listSnovAccounts } from './snov'
import { simulateIncoming, SimulationError } from './agent'
import { listReferrals, approveReferral, rejectReferral, ReferralError } from './referral'
import { ConfigSchema, applyConfig, getAgentProfile, resolveContentAccountId, AutoReplyConfigError } from './config'

const log = scope('autoReply')
const router = Router()
router.use(requireAuth)

const SnovSchema = z.object({
  snovAccountId: z.string().min(1).max(100),
  listIds: z.array(z.number().int().positive()).min(1).max(10),
})

const DocumentSchema = z.object({
  source: z.string().min(1).max(200),
  text: z.string().min(1).max(500_000),
})

const SimulateSchema = z.object({
  fromEmail: z.string().email(),
  subject: z.string().min(1).max(500),
  body: z.string().min(1).max(20_000),
})

const AssetSchema = z.object({
  kind: z.string().min(1).max(40).regex(/^[a-z0-9_-]+$/),
  filename: z.string().min(1).max(200),
  mimeType: z.string().min(1).max(100).default('application/pdf'),
  contentBase64: z.string().min(1),
  driveFileId: z.string().max(200).nullable().optional(),
})

function fail(res: Response, err: unknown) {
  if (err instanceof AutoReplyConfigError) { res.status(err.status).json({ error: err.message, ...err.extra }); return }
  if (err instanceof OpenAiError) { res.status(502).json({ error: err.message }); return }
  log.error({ err }, 'unhandled error in autoReply module')
  res.status(500).json({ error: 'Internal server error' })
}

async function ownsAccount(userId: string, accountId: string) {
  return !!(await prisma.mailAccount.findFirst({ where: { id: accountId, userId }, select: { id: true } }))
}

// GET /accounts/:accountId/auto-reply/metrics?days=30 — painel "Métricas" da conta.
router.get('/accounts/:accountId/auto-reply/metrics', async (req: AuthRequest, res: Response) => {
  const days = Math.min(Math.max(parseInt(String(req.query.days ?? '30'), 10) || 30, 1), 365)
  try {
    if (!(await ownsAccount(req.userId!, req.params.accountId))) { res.status(404).json({ error: 'Conta não encontrada' }); return }
    res.json(await getAutoReplyMetrics(req.params.accountId, days))
  } catch (err) { fail(res, err) }
})

// GET /accounts/:accountId/auto-reply/readiness — checklist de prontidão para produção.
router.get('/accounts/:accountId/auto-reply/readiness', async (req: AuthRequest, res: Response) => {
  try {
    if (!(await ownsAccount(req.userId!, req.params.accountId))) { res.status(404).json({ error: 'Conta não encontrada' }); return }
    res.json(await checkReadiness(req.params.accountId))
  } catch (err) { fail(res, err) }
})

// ── Aba "Agente" do perfil da conta: o dono da caixa configura o próprio agente ──────────
// Conteúdo (base e anexos) fica na caixa dona; numa caixa filha as rotas de conteúdo
// escrevem na dona, desde que ela também seja do usuário.

async function contentTarget(req: AuthRequest, res: Response): Promise<string | null> {
  const { accountId } = req.params
  if (!(await ownsAccount(req.userId!, accountId))) { res.status(404).json({ error: 'Conta não encontrada' }); return null }
  const contentId = await resolveContentAccountId(accountId)
  if (contentId !== accountId && !(await ownsAccount(req.userId!, contentId))) {
    res.status(403).json({ error: 'O conteúdo desta caixa pertence a outra conta' }); return null
  }
  return contentId
}

// GET /accounts/:accountId/auto-reply — configuração, anexos, base e prontidão numa chamada só.
router.get('/accounts/:accountId/auto-reply', async (req: AuthRequest, res: Response) => {
  try {
    const profile = await getAgentProfile(req.params.accountId, req.userId!)
    if (!profile) { res.status(404).json({ error: 'Conta não encontrada' }); return }
    res.json(profile)
  } catch (err) { fail(res, err) }
})

// PUT /accounts/:accountId/auto-reply — modo, assinatura, limite, destinatário de teste e dona do conteúdo.
router.put('/accounts/:accountId/auto-reply', async (req: AuthRequest, res: Response) => {
  const parsed = ConfigSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return }
  try {
    if (!(await ownsAccount(req.userId!, req.params.accountId))) { res.status(404).json({ error: 'Conta não encontrada' }); return }
    const saved = await applyConfig(req.params.accountId, parsed.data, req.userId!)
    log.info({ accountId: req.params.accountId, userId: req.userId, mode: saved.mode }, 'auto-reply config updated from profile')
    res.json(saved)
  } catch (err) { fail(res, err) }
})

router.post('/accounts/:accountId/auto-reply/assets', async (req: AuthRequest, res: Response) => {
  const parsed = AssetSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return }
  try {
    const contentId = await contentTarget(req, res); if (!contentId) return
    res.json(await upsertAsset(contentId, parsed.data))
  } catch (err) {
    if (err instanceof Error && /Arquivo/.test(err.message)) { res.status(400).json({ error: err.message }); return }
    fail(res, err)
  }
})

router.delete('/accounts/:accountId/auto-reply/assets/:kind', async (req: AuthRequest, res: Response) => {
  try {
    const contentId = await contentTarget(req, res); if (!contentId) return
    if (!(await deleteAsset(contentId, req.params.kind))) { res.status(404).json({ error: 'Arquivo não encontrado' }); return }
    res.json({ ok: true })
  } catch (err) { fail(res, err) }
})

router.post('/accounts/:accountId/auto-reply/knowledge', async (req: AuthRequest, res: Response) => {
  const parsed = DocumentSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return }
  try {
    const contentId = await contentTarget(req, res); if (!contentId) return
    const chunks = await ingestDocument(contentId, parsed.data.source, parsed.data.text)
    res.json({ source: parsed.data.source, chunks })
  } catch (err) { fail(res, err) }
})

// DELETE /accounts/:accountId/auto-reply/knowledge?source=nome — remove uma fonte da base.
router.delete('/accounts/:accountId/auto-reply/knowledge', async (req: AuthRequest, res: Response) => {
  const source = typeof req.query.source === 'string' ? req.query.source : ''
  if (!source || source.length > 200) { res.status(400).json({ error: 'Informe a fonte (source)' }); return }
  try {
    const contentId = await contentTarget(req, res); if (!contentId) return
    const removed = await deleteKnowledgeSource(contentId, source)
    if (!removed) { res.status(404).json({ error: 'Fonte não encontrada' }); return }
    res.json({ ok: true, removed })
  } catch (err) { fail(res, err) }
})

// POST /accounts/:accountId/auto-reply/simulate — testa o agente com um e-mail fictício (só shadow/test).
router.post('/accounts/:accountId/auto-reply/simulate', async (req: AuthRequest, res: Response) => {
  const parsed = SimulateSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return }
  try {
    if (!(await ownsAccount(req.userId!, req.params.accountId))) { res.status(404).json({ error: 'Conta não encontrada' }); return }
    res.json(await simulateIncoming(req.params.accountId, parsed.data))
  } catch (err) {
    if (err instanceof SimulationError) { res.status(409).json({ error: err.message }); return }
    fail(res, err)
  }
})

// GET /admin/auto-reply/overview?emails=a@x,b@y&domain=x.com&withAgent=1&readiness=1
// Dados de todas as caixas para o onboarding (sem credenciais). Declarada antes das rotas com :accountId.
router.get('/admin/auto-reply/overview', requireAdmin, async (req: AuthRequest, res: Response) => {
  const flag = (v: unknown) => v === '1' || v === 'true'
  const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
  try {
    res.json(await getAutoReplyOverview({
      emails: str(req.query.emails)?.split(','),
      domain: str(req.query.domain),
      withAgent: flag(req.query.withAgent),
      readiness: flag(req.query.readiness),
    }))
  } catch (err) { fail(res, err) }
})

// GET /admin/auto-reply/:accountId/readiness — mesma verificação, para qualquer conta.
router.get('/admin/auto-reply/:accountId/readiness', requireAdmin, async (req: AuthRequest, res: Response) => {
  try { res.json(await checkReadiness(req.params.accountId)) } catch (err) { fail(res, err) }
})

// PUT /admin/auto-reply/:accountId — liga/desliga e configura o agente da caixa.
router.put('/admin/auto-reply/:accountId', requireAdmin, async (req: AuthRequest, res: Response) => {
  const parsed = ConfigSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return }
  try {
    res.json(await applyConfig(req.params.accountId, parsed.data))
  } catch (err) { fail(res, err) }
})

// POST /admin/auto-reply/:accountId/metrics/reset — zera o painel de métricas a partir de agora.
// Não apaga o log: readiness, trava de 24h por thread e indicações continuam usando o histórico.
router.post('/admin/auto-reply/:accountId/metrics/reset', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const cfg = await prisma.autoReplyConfig.findUnique({ where: { accountId: req.params.accountId }, select: { accountId: true } })
    if (!cfg) { res.status(404).json({ error: 'Caixa sem configuração do agente' }); return }
    res.json(await prisma.autoReplyConfig.update({
      where: { accountId: cfg.accountId }, data: { metricsSince: new Date() }, select: { accountId: true, mode: true, metricsSince: true },
    }))
  } catch (err) { fail(res, err) }
})

// POST /admin/auto-reply/:accountId/knowledge — ingestão idempotente por `source`.
router.post('/admin/auto-reply/:accountId/knowledge', requireAdmin, async (req: AuthRequest, res: Response) => {
  const parsed = DocumentSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return }
  try {
    const account = await prisma.mailAccount.findUnique({ where: { id: req.params.accountId }, select: { id: true } })
    if (!account) { res.status(404).json({ error: 'Conta não encontrada' }); return }
    const chunks = await ingestDocument(account.id, parsed.data.source, parsed.data.text)
    res.json({ source: parsed.data.source, chunks })
  } catch (err) { fail(res, err) }
})

// POST /admin/auto-reply/:accountId/simulate — injeta um e-mail de lead fictício no agente da caixa.
// Só em shadow/test (nunca live). Em test, a resposta vai para o testRecipient com [TESTE] no assunto.
// Não grava descadastro. Devolve o registro do agente (status, motivo, rascunho).
router.post('/admin/auto-reply/:accountId/simulate', requireAdmin, async (req: AuthRequest, res: Response) => {
  const parsed = SimulateSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return }
  try {
    res.json(await simulateIncoming(req.params.accountId, parsed.data))
  } catch (err) {
    if (err instanceof SimulationError) { res.status(409).json({ error: err.message }); return }
    fail(res, err)
  }
})

// GET /admin/auto-reply/snov-accounts?q= — contas Snov do gerenciador de credenciais (sem segredos).
router.get('/admin/auto-reply/snov-accounts', requireAdmin, async (req: AuthRequest, res: Response) => {
  try { res.json(await listSnovAccounts(typeof req.query.q === 'string' ? req.query.q : undefined)) } catch (err) { fail(res, err) }
})

// PUT /admin/auto-reply/:accountId/snov — vincula o cliente à conta Snov.io dele (accountId = caixa dona).
router.put('/admin/auto-reply/:accountId/snov', requireAdmin, async (req: AuthRequest, res: Response) => {
  const parsed = SnovSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return }
  try {
    const cfg = await prisma.autoReplyConfig.findUnique({ where: { accountId: req.params.accountId }, select: { knowledgeAccountId: true } })
    if (!cfg) { res.status(404).json({ error: 'Caixa sem configuração do agente' }); return }
    if (cfg.knowledgeAccountId) { res.status(400).json({ error: 'Cadastre o Snov na caixa dona do conteúdo, não numa filha' }); return }
    const data = { snovAccountId: parsed.data.snovAccountId, listIds: [...new Set(parsed.data.listIds)] }
    await prisma.clientSnovConfig.upsert({ where: { clientKey: req.params.accountId }, create: { clientKey: req.params.accountId, ...data }, update: data })
    const synced = await syncPendingSuppressions(req.params.accountId)
    res.json({ ok: true, listIds: data.listIds, syncedPending: synced })
  } catch (err) { fail(res, err) }
})

// GET /admin/auto-reply/:accountId/snov — estado, sem segredos.
router.get('/admin/auto-reply/:accountId/snov', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    const key = req.params.accountId
    const cfg = await prisma.clientSnovConfig.findUnique({ where: { clientKey: key }, select: { listIds: true } })
    const [pending, total] = await Promise.all([
      prisma.autoReplySuppression.count({ where: { clientKey: key, snovSyncedAt: null } }),
      prisma.autoReplySuppression.count({ where: { clientKey: key } }),
    ])
    res.json({ configured: !!cfg, listIds: cfg?.listIds ?? [], suppressed: total, pendingSnovSync: pending })
  } catch (err) { fail(res, err) }
})

router.get('/admin/auto-reply/:accountId/knowledge', requireAdmin, async (req: AuthRequest, res: Response) => {
  try { res.json(await knowledgeStats(req.params.accountId)) } catch (err) { fail(res, err) }
})

// POST /admin/auto-reply/:accountId/assets — arquivo que o agente pode anexar (kind "presentation").
router.post('/admin/auto-reply/:accountId/assets', requireAdmin, async (req: AuthRequest, res: Response) => {
  const parsed = AssetSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return }
  try {
    const account = await prisma.mailAccount.findUnique({ where: { id: req.params.accountId }, select: { id: true } })
    if (!account) { res.status(404).json({ error: 'Conta não encontrada' }); return }
    res.json(await upsertAsset(account.id, parsed.data))
  } catch (err) {
    if (err instanceof Error && /Arquivo/.test(err.message)) { res.status(400).json({ error: err.message }); return }
    fail(res, err)
  }
})

router.get('/admin/auto-reply/:accountId/assets', requireAdmin, async (req: AuthRequest, res: Response) => {
  try { res.json(await listAssets(req.params.accountId)) } catch (err) { fail(res, err) }
})

// Indicações com e-mail: em live o agente só gera o rascunho (referral_pending); a pessoa aprova aqui.
// GET /admin/auto-reply/referrals?status=referral_pending
router.get('/admin/auto-reply/referrals', requireAdmin, async (req: AuthRequest, res: Response) => {
  const status = typeof req.query.status === 'string' && /^[a-z_]{3,40}$/.test(req.query.status) ? req.query.status : 'referral_pending'
  try { res.json(await listReferrals(status)) } catch (err) { fail(res, err) }
})

// POST /admin/auto-reply/referrals/:logId/approve  { draft?: string }  — envia ao indicado, com quem indicou em cópia.
router.post('/admin/auto-reply/referrals/:logId/approve', requireAdmin, async (req: AuthRequest, res: Response) => {
  const parsed = z.object({ draft: z.string().min(1).max(20_000).optional() }).safeParse(req.body ?? {})
  if (!parsed.success) { res.status(400).json({ error: parsed.error.flatten() }); return }
  try {
    res.json(await approveReferral(req.params.logId, parsed.data.draft))
  } catch (err) {
    if (err instanceof ReferralError) { res.status(409).json({ error: err.message }); return }
    fail(res, err)
  }
})

router.post('/admin/auto-reply/referrals/:logId/reject', requireAdmin, async (req: AuthRequest, res: Response) => {
  try {
    res.json(await rejectReferral(req.params.logId))
  } catch (err) {
    if (err instanceof ReferralError) { res.status(409).json({ error: err.message }); return }
    fail(res, err)
  }
})

export default router
