import { Router, Response } from 'express'
import multer from 'multer'
import { requireAuth, AuthRequest } from '../../middleware/auth'
import { crmUseCases as uc } from './useCases'
import { NotFoundError, ForbiddenError } from '../messages/useCases'
import { ConflictError } from '../labels/useCases'
import {
  CreatePipelineSchema, UpdatePipelineSchema, MembersSchema,
  CreateStageSchema, UpdateStageSchema,
  CreateColumnSchema, UpdateColumnSchema,
  CreateBoxSchema, UpdateBoxSchema, BatchUpdateBoxesSchema,
  CreateActivitySchema, ListBoxesQuerySchema,
} from './dto'
import { scope } from '../../lib/logger'

const log = scope('crm')
const router = Router()
router.use(requireAuth)

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024, files: 1 } })

function handle(res: Response, err: unknown) {
  if (err instanceof NotFoundError) { res.status(404).json({ error: err.message }); return }
  if (err instanceof ForbiddenError) { res.status(403).json({ error: err.message }); return }
  if (err instanceof ConflictError) { res.status(409).json({ error: err.message }); return }
  log.error({ err }, 'unhandled error in crm module')
  res.status(500).json({ error: 'Internal server error' })
}

function parse<T>(schema: { safeParse: (v: unknown) => { success: boolean; data?: T; error?: unknown } }, body: unknown, res: Response): T | undefined {
  const parsed = schema.safeParse(body)
  if (!parsed.success) { res.status(400).json({ error: (parsed.error as { flatten: () => unknown }).flatten() }); return undefined }
  return parsed.data
}

// ── pipelines ────────────────────────────────────────────────────────────
router.get('/pipelines', async (req: AuthRequest, res: Response) => {
  try { res.json(await uc.listPipelines(req.userId!)) } catch (err) { handle(res, err) }
})

router.post('/pipelines', async (req: AuthRequest, res: Response) => {
  const data = parse(CreatePipelineSchema, req.body, res); if (!data) return
  try { res.status(201).json(await uc.createPipeline(req.userId!, data.name, data.visibility)) }
  catch (err) { handle(res, err) }
})

router.get('/pipelines/:id', async (req: AuthRequest, res: Response) => {
  try { res.json(await uc.pipelineDetail(req.params.id, req.userId!)) } catch (err) { handle(res, err) }
})

router.patch('/pipelines/:id', async (req: AuthRequest, res: Response) => {
  const data = parse(UpdatePipelineSchema, req.body, res); if (!data) return
  try { res.json(await uc.updatePipeline(req.params.id, req.userId!, data)) } catch (err) { handle(res, err) }
})

router.delete('/pipelines/:id', async (req: AuthRequest, res: Response) => {
  try { await uc.deletePipeline(req.params.id, req.userId!); res.json({ ok: true }) } catch (err) { handle(res, err) }
})

router.put('/pipelines/:id/members', async (req: AuthRequest, res: Response) => {
  const data = parse(MembersSchema, req.body, res); if (!data) return
  try { await uc.setMembers(req.params.id, req.userId!, data.members); res.json({ ok: true }) } catch (err) { handle(res, err) }
})

// ── stages ───────────────────────────────────────────────────────────────
router.post('/pipelines/:id/stages', async (req: AuthRequest, res: Response) => {
  const data = parse(CreateStageSchema, req.body, res); if (!data) return
  try { res.status(201).json(await uc.createStage(req.params.id, req.userId!, data)) } catch (err) { handle(res, err) }
})

router.patch('/pipelines/:id/stages/:stageId', async (req: AuthRequest, res: Response) => {
  const data = parse(UpdateStageSchema, req.body, res); if (!data) return
  try { res.json(await uc.updateStage(req.params.id, req.params.stageId, req.userId!, data)) } catch (err) { handle(res, err) }
})

router.delete('/pipelines/:id/stages/:stageId', async (req: AuthRequest, res: Response) => {
  try { await uc.deleteStage(req.params.id, req.params.stageId, req.userId!); res.json({ ok: true }) } catch (err) { handle(res, err) }
})

// ── columns ──────────────────────────────────────────────────────────────
router.post('/pipelines/:id/columns', async (req: AuthRequest, res: Response) => {
  const data = parse(CreateColumnSchema, req.body, res); if (!data) return
  try { res.status(201).json(await uc.createColumn(req.params.id, req.userId!, data)) } catch (err) { handle(res, err) }
})

router.patch('/pipelines/:id/columns/:columnId', async (req: AuthRequest, res: Response) => {
  const data = parse(UpdateColumnSchema, req.body, res); if (!data) return
  try { res.json(await uc.updateColumn(req.params.id, req.params.columnId, req.userId!, data)) } catch (err) { handle(res, err) }
})

router.delete('/pipelines/:id/columns/:columnId', async (req: AuthRequest, res: Response) => {
  try { await uc.deleteColumn(req.params.id, req.params.columnId, req.userId!); res.json({ ok: true }) } catch (err) { handle(res, err) }
})

// ── boxes ────────────────────────────────────────────────────────────────
router.get('/pipelines/:id/boxes', async (req: AuthRequest, res: Response) => {
  const query = parse(ListBoxesQuerySchema, req.query, res); if (!query) return
  try { res.json(await uc.listBoxes(req.params.id, req.userId!, query)) } catch (err) { handle(res, err) }
})

router.post('/pipelines/:id/boxes', async (req: AuthRequest, res: Response) => {
  const data = parse(CreateBoxSchema, req.body, res); if (!data) return
  try { res.status(201).json(await uc.createBox(req.params.id, req.userId!, data)) } catch (err) { handle(res, err) }
})

router.patch('/pipelines/:id/boxes/batch', async (req: AuthRequest, res: Response) => {
  const data = parse(BatchUpdateBoxesSchema, req.body, res); if (!data) return
  try { res.json({ updated: await uc.batchUpdateBoxes(req.params.id, req.userId!, data.boxIds, data.set) }) }
  catch (err) { handle(res, err) }
})

router.get('/boxes/:id', async (req: AuthRequest, res: Response) => {
  try { res.json(await uc.getBox(req.params.id, req.userId!)) } catch (err) { handle(res, err) }
})

router.patch('/boxes/:id', async (req: AuthRequest, res: Response) => {
  const data = parse(UpdateBoxSchema, req.body, res); if (!data) return
  try { res.json(await uc.updateBox(req.params.id, req.userId!, data)) } catch (err) { handle(res, err) }
})

router.delete('/boxes/:id', async (req: AuthRequest, res: Response) => {
  try { await uc.deleteBox(req.params.id, req.userId!); res.json({ ok: true }) } catch (err) { handle(res, err) }
})

router.post('/boxes/:id/restore', async (req: AuthRequest, res: Response) => {
  const stageId = typeof req.body?.stageId === 'string' ? req.body.stageId : undefined
  if (!stageId) { res.status(400).json({ error: 'stageId é obrigatório' }); return }
  try { res.json(await uc.restoreBox(req.params.id, req.userId!, stageId)) } catch (err) { handle(res, err) }
})

// ── activities ───────────────────────────────────────────────────────────
router.get('/boxes/:id/activities', async (req: AuthRequest, res: Response) => {
  const limit = Math.min(Number(req.query.limit) || 50, 100)
  try { res.json(await uc.listActivities(req.params.id, req.userId!, limit, req.query.cursor as string | undefined)) }
  catch (err) { handle(res, err) }
})

router.post('/boxes/:id/activities', async (req: AuthRequest, res: Response) => {
  const data = parse(CreateActivitySchema, req.body, res); if (!data) return
  try { res.status(201).json(await uc.createActivity(req.params.id, req.userId!, data)) } catch (err) { handle(res, err) }
})

// ── arquivos (RF20) ────────────────────────────────────────────────────────
router.post('/boxes/:id/files', upload.single('file'), async (req: AuthRequest, res: Response) => {
  if (!req.file) { res.status(400).json({ error: 'Envie o arquivo no campo "file"' }); return }
  try { res.status(201).json(await uc.uploadFile(req.params.id, req.userId!, req.file)) }
  catch (err) { handle(res, err) }
})

router.get('/files/:fileId', async (req: AuthRequest, res: Response) => {
  try {
    const { stream, filename, mimeType, size } = await uc.downloadFile(req.params.fileId, req.userId!)
    res.setHeader('content-type', mimeType)
    res.setHeader('content-length', String(size))
    res.setHeader('content-disposition', `attachment; filename="${encodeURIComponent(filename)}"`)
    stream.on('error', () => { if (!res.headersSent) res.status(500).json({ error: 'Erro ao ler arquivo' }) })
    stream.pipe(res)
  } catch (err) { handle(res, err) }
})

router.delete('/files/:fileId', async (req: AuthRequest, res: Response) => {
  try { await uc.deleteFile(req.params.fileId, req.userId!); res.json({ ok: true }) }
  catch (err) { handle(res, err) }
})

// ── vínculo com e-mail (RF21-25) ───────────────────────────────────────────
router.post('/boxes/:id/emails', async (req: AuthRequest, res: Response) => {
  const { accountId, messageId } = req.body ?? {}
  if (typeof accountId !== 'string' || typeof messageId !== 'string') {
    res.status(400).json({ error: 'accountId e messageId são obrigatórios' }); return
  }
  try { res.status(201).json(await uc.linkEmail(req.params.id, req.userId!, accountId, messageId)) }
  catch (err) { handle(res, err) }
})

router.delete('/boxes/:id/emails/:linkId', async (req: AuthRequest, res: Response) => {
  try { await uc.unlinkEmail(req.params.id, req.userId!, req.params.linkId); res.json({ ok: true }) }
  catch (err) { handle(res, err) }
})

router.get('/emails/boxes', async (req: AuthRequest, res: Response) => {
  const accountId = req.query.accountId
  const rfcMessageId = req.query.rfcMessageId
  if (typeof accountId !== 'string' || typeof rfcMessageId !== 'string') {
    res.status(400).json({ error: 'accountId e rfcMessageId são obrigatórios' }); return
  }
  try { res.json(await uc.listBoxesForMessage(req.userId!, accountId, rfcMessageId)) }
  catch (err) { handle(res, err) }
})

// ── import/export CSV (RF26/RF27) ─────────────────────────────────────────
router.post('/pipelines/:id/import', upload.single('file'), async (req: AuthRequest, res: Response) => {
  if (!req.file) { res.status(400).json({ error: 'Envie o arquivo CSV no campo "file"' }); return }
  const mode = req.query.mode === 'commit' ? 'commit' : 'preview'
  try { res.json(await uc.importCsv(req.params.id, req.userId!, req.file.buffer, mode)) }
  catch (err) { handle(res, err) }
})

router.get('/pipelines/:id/export', async (req: AuthRequest, res: Response) => {
  try {
    const csv = await uc.exportCsv(req.params.id, req.userId!)
    res.setHeader('content-type', 'text/csv; charset=utf-8')
    res.setHeader('content-disposition', `attachment; filename="pipeline-${req.params.id}.csv"`)
    res.send(csv)
  } catch (err) { handle(res, err) }
})

// ── pessoas (pra montar seletor de membros/responsáveis) ─────────────────
router.get('/users', async (_req: AuthRequest, res: Response) => {
  try { res.json(await uc.listUsers()) } catch (err) { handle(res, err) }
})

export default router
