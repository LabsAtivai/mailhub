import 'dotenv/config'
import { initSentry, Sentry, sentryEnabled } from './lib/sentry'
initSentry()
import express from 'express'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import helmet from 'helmet'
import http from 'http'
import nodemailer from 'nodemailer'
import { Server as SocketServer } from 'socket.io'
import { redis } from './lib/redis'
import { prisma } from './lib/prisma'
import { verifyAccess } from './lib/jwt'
import { decrypt } from './lib/crypto'
import { logger } from './lib/logger'
import { isPrivateHost } from './lib/ssrf'

import authRoutes from './modules/auth/routes'
import accountRoutes from './modules/accounts/routes'
import folderRoutes from './modules/folders/routes'
import messageRoutes from './modules/messages/routes'
import labelRoutes from './modules/labels/routes'
import adminRoutes from './modules/admin/routes'
import autoReplyRoutes from './modules/autoReply/routes'
import { onNewMessage as autoReplyOnNew, onBodyReady as autoReplyOnBody } from './modules/autoReply/agent'
import { syncPendingSuppressions } from './modules/autoReply/snov'
import negativacaoRoutes from './modules/negativacao/routes'
import largeAttachmentRoutes from './modules/largeAttachments/routes'
import crmRoutes from './modules/crm/routes'
import { realtimeBus } from './lib/realtimeBus'
import { crmRepository } from './modules/crm/repository'
import { crmUseCases } from './modules/crm/useCases'

const app = express()
app.set('trust proxy', 1)
const server = http.createServer(app)

const io = new SocketServer(server, {
  cors: { origin: process.env.CORS_ORIGIN, credentials: true },
})

// BigInt serialization via Express json replacer (no global prototype mutation)
app.set('json replacer', (_key: string, value: unknown) =>
  typeof value === 'bigint' ? value.toString() : value
)

// ── middleware ──────────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      connectSrc: ["'self'", 'wss:', 'ws:'],
      imgSrc: ["'self'", 'data:'],
      frameSrc: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}))
app.use(cors({ origin: process.env.CORS_ORIGIN, credentials: true }))
app.use(express.json({ limit: '28mb' })) // acomoda anexos de até 20MB (base64 infla ~33%)
app.use(cookieParser())

// ── healthcheck (antes das rotas autenticadas) ──────────────────────────────
app.get('/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`
    await redis.ping()
    res.json({ ok: true })
  } catch {
    res.status(503).json({ ok: false })
  }
})

// ── routes ──────────────────────────────────────────────────────────────────
app.use('/auth', authRoutes)
app.use('/accounts', accountRoutes)
app.use('/accounts', folderRoutes)
// ANTES de messageRoutes: o router dele aplica requireAuth globalmente (roda
// pra qualquer path, mesmo sem rota interna batendo) — se largeAttachmentRoutes
// viesse depois, o download público (destinatário do e-mail, sem JWT) seria
// barrado com 401 antes de nunca alcançar a rota /large-attachments/:token.
app.use('/', largeAttachmentRoutes)
app.use('/', messageRoutes)
app.use('/labels', labelRoutes)
app.use('/negativacao', negativacaoRoutes)
app.use('/', autoReplyRoutes)
app.use('/crm', crmRoutes)
app.use('/admin', adminRoutes)

if (sentryEnabled) Sentry.setupExpressErrorHandler(app)

// Nenhuma rota tinha isso antes: um throw síncrono ou uma Promise rejeitada
// não capturada num handler async (Express 4 não repassa isso pra next()
// sozinho) virava página de erro padrão do Express — ou, em alguns casos,
// unhandledRejection sem handler nenhum. Isso garante resposta 500 previsível
// e loga (e reporta ao Sentry, se configurado) em vez de vazar stack trace.
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  logger.error({ err: err.message, stack: err.stack }, 'unhandled route error')
  if (res.headersSent) return
  res.status(500).json({ error: 'Erro interno' })
})

// ── Socket.IO auth ──────────────────────────────────────────────────────────
io.use((socket, next) => {
  const token = socket.handshake.auth?.token
  if (!token) return next(new Error('Unauthorized'))
  try {
    const payload = verifyAccess(token)
    socket.data.userId = payload.userId
    next()
  } catch {
    next(new Error('Invalid token'))
  }
})

io.on('connection', (socket) => {
  socket.on('join:account', async (accountId: string) => {
    if (!accountId || typeof accountId !== 'string') return
    const account = await prisma.mailAccount.findFirst({
      where: { id: accountId, userId: socket.data.userId },
      select: { id: true },
    })
    if (!account) return
    socket.join(`account:${accountId}`)
  })

  socket.on('leave:account', (accountId: string) => {
    socket.leave(`account:${accountId}`)
  })

  socket.on('join:pipeline', async (pipelineId: string) => {
    if (!pipelineId || typeof pipelineId !== 'string') return
    const pipeline = await crmRepository.findPipelineRaw(pipelineId)
    if (!pipeline) return
    const membership = await crmRepository.findMembership(pipelineId, socket.data.userId)
    if (!crmRepository.resolveRole(pipeline, socket.data.userId, membership)) return
    socket.join(`pipeline:${pipelineId}`)
  })

  socket.on('leave:pipeline', (pipelineId: string) => {
    socket.leave(`pipeline:${pipelineId}`)
  })
})

// ── CRM → Socket.IO (dentro do mesmo processo, sem passar por Redis) ───────
realtimeBus.on('crm:box', (payload: { pipelineId: string }) => {
  io.to(`pipeline:${payload.pipelineId}`).emit('crm:box', payload)
})
realtimeBus.on('crm:pipeline', (payload: { pipelineId: string }) => {
  io.to(`pipeline:${payload.pipelineId}`).emit('crm:pipeline', payload)
})

// ── Redis → Socket.IO relay ─────────────────────────────────────────────────
const redisSub = redis.duplicate()
redisSub.on('error', (err: Error) => logger.error({ err: err.message }, 'redis sub connection error'))

const EVENTS = [
  'mail:new', 'mail:updated', 'mail:deleted', 'mail:bodyReady',
  'folder:counts', 'account:syncState',
]

redisSub.subscribe(...EVENTS, (err) => {
  if (err) logger.error({ err }, 'redis subscribe error')
})

redisSub.on('message', (channel: string, message: string) => {
  try {
    const payload = JSON.parse(message)
    if (!payload.accountId) {
      logger.warn({ channel }, 'redis message missing accountId')
      return
    }
    io.to(`account:${payload.accountId}`).emit(channel, payload)

    if (channel === 'mail:new' && payload.messageId) {
      autoReplyOnNew(payload).catch(err =>
        logger.error({ err, accountId: payload.accountId, messageId: payload.messageId }, 'auto-reply new error')
      )
      // CRM — RF22: resposta de conversa já vinculada a um box entra nele.
      // RF23: nunca cria box sozinho, só anexa quando já existe vínculo.
      if (payload.inReplyTo) {
        crmUseCases.autoAttachReply(payload.accountId, payload.messageId, payload.inReplyTo).catch(err =>
          logger.error({ err, accountId: payload.accountId, messageId: payload.messageId }, 'crm auto-attach reply error')
        )
      }
    }

    if (channel === 'mail:bodyReady' && payload.messageId) {
      autoReplyOnBody(payload.accountId, payload.messageId).catch(err =>
        logger.error({ err, accountId: payload.accountId, messageId: payload.messageId }, 'auto-reply body error')
      )
      forwardIfEnabled(payload.accountId, payload.messageId).catch(err =>
        logger.error({ err, accountId: payload.accountId, messageId: payload.messageId }, 'auto-forward error')
      )
    }
  } catch (err) {
    logger.error({ channel, err }, 'redis message parse error')
  }
})

async function forwardIfEnabled(accountId: string, messageId: string) {
  const account = await prisma.mailAccount.findFirst({
    where: { id: accountId, forwardEnabled: true },
    select: {
      forwardTo: true, displayName: true, emailAddress: true,
      outgoingHost: true, outgoingPort: true, tlsMode: true,
      username: true, encryptedPassword: true,
    },
  })
  if (!account?.forwardTo) return

  const msg = await prisma.message.findUnique({
    where: { id: messageId },
    select: { subject: true, fromName: true, fromEmail: true, htmlBody: true, textBody: true, messageId: true },
  })
  if (!msg) return

  const isSendGrid = account.outgoingHost === 'smtp.sendgrid.net'
  if (!isSendGrid && await isPrivateHost(account.outgoingHost)) {
    logger.error({ accountId, host: account.outgoingHost }, 'forward blocked: host inválido (SSRF)')
    return
  }
  const smtpAuth = isSendGrid
    ? { user: 'apikey', pass: process.env.SENDGRID_API_KEY ?? '' }
    : { user: account.username, pass: decrypt(account.encryptedPassword) }

  const transporter = nodemailer.createTransport({
    host: account.outgoingHost,
    port: account.outgoingPort,
    secure: account.tlsMode === 'TLS',
    auth: smtpAuth,
  })

  const from = msg.fromName ? `${msg.fromName} <${msg.fromEmail}>` : msg.fromEmail
  try {
    await transporter.sendMail({
      from: `${account.displayName} <${account.emailAddress}>`,
      to: account.forwardTo,
      subject: `Fwd: ${msg.subject ?? '(sem assunto)'}`,
      html: msg.htmlBody ?? msg.textBody ?? '',
      text: msg.textBody ?? '',
      replyTo: from ?? undefined,
    })
    logger.info({ accountId, messageId, forwardTo: account.forwardTo }, 'email auto-forwarded')
  } finally {
    transporter.close()
  }
}

// ── global error handler ────────────────────────────────────────────────────
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  logger.error({ err }, 'unhandled route error')
  if (!res.headersSent) {
    res.status(500).json({ error: 'Internal server error' })
  }
})

const PORT = process.env.PORT || 3001
server.listen(PORT, () => logger.info({ port: PORT }, 'mailhub-backend listening'))

// Retentativa do espelho de descadastros no Do-Not-Email do Snov.io (a cada 10 min).
setInterval(() => {
  syncPendingSuppressions().catch(err => logger.warn({ err }, 'snov suppression retry failed'))
}, 10 * 60 * 1000).unref()

// ── graceful shutdown ───────────────────────────────────────────────────────
async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down')
  server.close()
  redisSub.disconnect()
  redis.disconnect()
  await prisma.$disconnect()
  process.exit(0)
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

process.on('uncaughtException', (err: Error) => {
  logger.error({ err: err.message, stack: err.stack }, 'uncaught exception')
  Sentry.captureException(err)
})
process.on('unhandledRejection', (reason: unknown) => {
  logger.error({ err: reason instanceof Error ? reason.message : String(reason) }, 'unhandled rejection')
  Sentry.captureException(reason)
})
