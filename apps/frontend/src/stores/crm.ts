import { defineStore } from 'pinia'
import { ref, reactive } from 'vue'
import { api } from '../services/api'
import { getSocket } from '../services/socket'

export interface CrmUser { id: string; name: string; email: string }

export interface CrmPipelineSummary {
  id: string; name: string; visibility: string; ownerId: string
  owner: CrmUser; boxCount: number; createdAt: string
}

export interface CrmStage {
  id: string; pipelineId: string; name: string; color: string; kind: string
  position: number; boxCount: number
}

export interface CrmColumn {
  id: string; pipelineId: string; name: string; type: string
  config: { options?: { id: string; label: string }[] }; position: number
}

export interface CrmPipelineDetail {
  id: string; name: string; visibility: string; owner: CrmUser; myRole: 'owner' | 'editor' | 'viewer'
  boxCount: number; stages: CrmStage[]; columns: CrmColumn[]
  members: { userId: string; role: string; user: CrmUser }[]
}

export interface CrmFile {
  id: string; boxId: string; filename: string; mimeType: string; size: number
  createdAt: string; uploadedBy: CrmUser
}

export interface CrmBoxSummary {
  id: string; pipelineId: string; stageId: string | null; name: string
  notes: string; fields: Record<string, unknown>; position: number; version: number
  createdById: string; createdAt: string; updatedAt: string; deletedAt: string | null
  stage: CrmStage | null
  assignees: { userId: string; user: CrmUser }[]
  followers: { userId: string; level: string; user: CrmUser }[]
  linksFrom: { linkedBoxId: string; linkedBox: { id: string; name: string; pipelineId: string } }[]
  files: CrmFile[]
  // Ordenado por data desc no backend (ver boxInclude em repository.ts) —
  // emailLinks[0] é sempre o e-mail mais recente, usado pra RF24.
  emailLinks: { id: string; subject: string | null; fromEmail: string | null; date: string | null }[]
  _count: { activities: number; files: number; emailLinks: number }
}

export interface CrmActivity {
  id: string; boxId: string; authorId: string | null; type: string
  content: Record<string, unknown>; dueAt: string | null; doneAt: string | null
  createdAt: string; author: CrmUser | null
}

interface StageBoxList { items: CrmBoxSummary[]; nextCursor: string | null; loading: boolean }

export const useCrmStore = defineStore('crm', () => {
  const pipelines = ref<CrmPipelineSummary[]>([])
  const loadingPipelines = ref(false)
  const currentPipeline = ref<CrmPipelineDetail | null>(null)
  const boxesByStage = reactive<Record<string, StageBoxList>>({})
  const currentBox = ref<CrmBoxSummary | null>(null)
  const activities = ref<CrmActivity[]>([])
  const activitiesNextCursor = ref<string | null>(null)
  const users = ref<CrmUser[]>([])
  let joinedPipelineId: string | null = null
  let listenersBound = false

  const NO_STAGE = '_none'
  const stageKey = (stageId: string | null) => stageId ?? NO_STAGE

  // ── pipelines ───────────────────────────────────────────────────────────
  async function fetchPipelines() {
    loadingPipelines.value = true
    try {
      const { data } = await api.get('/crm/pipelines')
      // Se o proxy (dev ou produção) cair no fallback do SPA por engano, a
      // API devolve o HTML da própria página como string — sem essa checagem,
      // o v-for itera caractere por caractere e enche a tela de cards vazios.
      pipelines.value = Array.isArray(data) ? data : []
    } finally {
      loadingPipelines.value = false
    }
  }

  async function createPipeline(name: string, visibility: string) {
    const { data } = await api.post('/crm/pipelines', { name, visibility })
    pipelines.value = [data, ...pipelines.value]
    return data as { id: string }
  }

  async function deletePipeline(id: string) {
    await api.delete(`/crm/pipelines/${id}`)
    pipelines.value = pipelines.value.filter(p => p.id !== id)
  }

  async function fetchPipelineDetail(id: string) {
    const { data } = await api.get(`/crm/pipelines/${id}`)
    currentPipeline.value = data
    for (const key of Object.keys(boxesByStage)) delete boxesByStage[key]
    return data as CrmPipelineDetail
  }

  async function updatePipeline(id: string, patch: { name?: string; visibility?: string }) {
    const { data } = await api.patch(`/crm/pipelines/${id}`, patch)
    if (currentPipeline.value?.id === id) Object.assign(currentPipeline.value, data)
    return data
  }

  async function setMembers(id: string, members: { userId: string; role: string }[]) {
    await api.put(`/crm/pipelines/${id}/members`, { members })
    await fetchPipelineDetail(id)
  }

  // ── stages ──────────────────────────────────────────────────────────────
  async function createStage(pipelineId: string, data: { name: string; color?: string; kind?: string }) {
    const { data: stage } = await api.post(`/crm/pipelines/${pipelineId}/stages`, data)
    if (currentPipeline.value) currentPipeline.value.stages.push({ ...stage, boxCount: 0 })
    return stage as CrmStage
  }

  async function updateStage(pipelineId: string, stageId: string, patch: Partial<Pick<CrmStage, 'name' | 'color' | 'kind' | 'position'>>) {
    const { data } = await api.patch(`/crm/pipelines/${pipelineId}/stages/${stageId}`, patch)
    if (currentPipeline.value) {
      const idx = currentPipeline.value.stages.findIndex(s => s.id === stageId)
      if (idx >= 0) currentPipeline.value.stages[idx] = { ...currentPipeline.value.stages[idx], ...data }
    }
  }

  async function deleteStage(pipelineId: string, stageId: string) {
    await api.delete(`/crm/pipelines/${pipelineId}/stages/${stageId}`)
    if (currentPipeline.value) {
      currentPipeline.value.stages = currentPipeline.value.stages.filter(s => s.id !== stageId)
    }
  }

  // ── columns ─────────────────────────────────────────────────────────────
  async function createColumn(pipelineId: string, data: { name: string; type: string; config?: Record<string, unknown> }) {
    const { data: column } = await api.post(`/crm/pipelines/${pipelineId}/columns`, data)
    if (currentPipeline.value) currentPipeline.value.columns.push(column)
    return column as CrmColumn
  }

  async function deleteColumn(pipelineId: string, columnId: string) {
    await api.delete(`/crm/pipelines/${pipelineId}/columns/${columnId}`)
    if (currentPipeline.value) {
      currentPipeline.value.columns = currentPipeline.value.columns.filter(c => c.id !== columnId)
    }
  }

  // ── boxes ───────────────────────────────────────────────────────────────
  function stageList(stageId: string | null): StageBoxList {
    const key = stageKey(stageId)
    if (!boxesByStage[key]) boxesByStage[key] = { items: [], nextCursor: null, loading: false }
    return boxesByStage[key]
  }

  async function fetchBoxes(pipelineId: string, stageId: string | null, opts: {
    reset?: boolean; q?: string; sortBy?: 'position' | 'name' | 'updatedAt' | 'createdAt'; sortDir?: 'asc' | 'desc'
  } = {}) {
    const list = stageList(stageId)
    if (list.loading) return
    if (opts.reset) { list.items = []; list.nextCursor = null }
    list.loading = true
    try {
      const params: Record<string, string | number> = { limit: 50 }
      if (stageId) params.stageId = stageId
      if (list.nextCursor) params.cursor = list.nextCursor
      if (opts.q) params.q = opts.q
      if (opts.sortBy) params.sortBy = opts.sortBy
      if (opts.sortDir) params.sortDir = opts.sortDir
      const { data } = await api.get(`/crm/pipelines/${pipelineId}/boxes`, { params })
      list.items = opts.reset ? data.items : [...list.items, ...data.items]
      list.nextCursor = data.nextCursor
    } finally {
      list.loading = false
    }
  }

  async function createBox(pipelineId: string, stageId: string | null, name: string) {
    const { data: box } = await api.post(`/crm/pipelines/${pipelineId}/boxes`, { name, stageId: stageId ?? undefined })
    const list = stageList(box.stageId)
    // O próprio servidor ecoa esse box de volta por Socket.IO (mesma sala em
    // que este cliente está) — num cliente rápido, esse evento pode chegar
    // ANTES desta resposta HTTP resolver e já ter adicionado o box via
    // patchLocalBox. Sem checar, isso duplicava a linha na lista.
    const idx = list.items.findIndex(b => b.id === box.id)
    if (idx >= 0) list.items[idx] = box
    else list.items = [...list.items, box]
    const stage = currentPipeline.value?.stages.find(s => s.id === box.stageId)
    if (stage && idx < 0) stage.boxCount += 1
    if (currentPipeline.value?.id === pipelineId && idx < 0) currentPipeline.value.boxCount += 1
    return box as CrmBoxSummary
  }

  function patchLocalBox(box: CrmBoxSummary, previousStageId?: string | null) {
    for (const key of Object.keys(boxesByStage)) {
      const idx = boxesByStage[key].items.findIndex(b => b.id === box.id)
      if (idx >= 0) {
        if (stageKey(box.stageId) === key) boxesByStage[key].items[idx] = box
        else boxesByStage[key].items.splice(idx, 1)
      }
    }
    const targetKey = stageKey(box.stageId)
    if (boxesByStage[targetKey] && !boxesByStage[targetKey].items.some(b => b.id === box.id)) {
      boxesByStage[targetKey].items.unshift(box)
    }
    if (currentBox.value?.id === box.id) currentBox.value = box
    if (previousStageId !== undefined && previousStageId !== box.stageId && currentPipeline.value) {
      const from = currentPipeline.value.stages.find(s => s.id === previousStageId)
      const to = currentPipeline.value.stages.find(s => s.id === box.stageId)
      if (from) from.boxCount = Math.max(0, from.boxCount - 1)
      if (to) to.boxCount += 1
    }
  }

  async function fetchBox(boxId: string) {
    const { data } = await api.get(`/crm/boxes/${boxId}`)
    currentBox.value = data
    return data as CrmBoxSummary
  }

  async function updateBox(boxId: string, patch: Partial<{
    name: string; stageId: string | null; notes: string; fields: Record<string, unknown>
    assigneeIds: string[]; followers: { userId: string; level: string }[]; linkedBoxIds: string[]
  }>) {
    if (!currentBox.value || currentBox.value.id !== boxId) await fetchBox(boxId)
    const version = currentBox.value!.version
    const previousStageId = currentBox.value!.stageId
    const { data } = await api.patch(`/crm/boxes/${boxId}`, { version, ...patch })
    patchLocalBox(data, previousStageId)
    return data as CrmBoxSummary
  }

  async function deleteBox(boxId: string, pipelineId?: string) {
    await api.delete(`/crm/boxes/${boxId}`)
    let removedStageId: string | null | undefined
    for (const key of Object.keys(boxesByStage)) {
      const found = boxesByStage[key].items.find(b => b.id === boxId)
      if (found) removedStageId = found.stageId
      boxesByStage[key].items = boxesByStage[key].items.filter(b => b.id !== boxId)
    }
    if (pipelineId && currentPipeline.value?.id === pipelineId) {
      currentPipeline.value.boxCount = Math.max(0, currentPipeline.value.boxCount - 1)
      const stage = currentPipeline.value.stages.find(s => s.id === removedStageId)
      if (stage) stage.boxCount = Math.max(0, stage.boxCount - 1)
    }
  }

  async function restoreBox(boxId: string, stageId: string) {
    const { data } = await api.post(`/crm/boxes/${boxId}/restore`, { stageId })
    patchLocalBox(data)
    return data as CrmBoxSummary
  }

  async function batchUpdateBoxes(pipelineId: string, boxIds: string[], set: { stageId?: string; assigneeIds?: string[] }) {
    await api.patch(`/crm/pipelines/${pipelineId}/boxes/batch`, { boxIds, set })
    await fetchPipelineDetail(pipelineId)
    for (const key of Object.keys(boxesByStage)) delete boxesByStage[key]
  }

  // ── activities ──────────────────────────────────────────────────────────
  async function fetchActivities(boxId: string, opts: { reset?: boolean } = {}) {
    if (opts.reset) { activities.value = []; activitiesNextCursor.value = null }
    const params: Record<string, string> = {}
    if (activitiesNextCursor.value) params.cursor = activitiesNextCursor.value
    const { data } = await api.get(`/crm/boxes/${boxId}/activities`, { params })
    activities.value = opts.reset ? data.items : [...activities.value, ...data.items]
    activitiesNextCursor.value = data.nextCursor
  }

  async function createActivity(boxId: string, type: string, content: Record<string, unknown>) {
    const { data } = await api.post(`/crm/boxes/${boxId}/activities`, { type, content })
    activities.value = [data, ...activities.value]
    if (currentBox.value?.id === boxId) currentBox.value._count.activities += 1
    return data as CrmActivity
  }

  // Lista plana de boxes de um pipeline (sem filtrar por etapa), pra telas
  // que precisam escolher um box já existente (ex.: vincular e-mail) sem
  // mexer no cache por etapa que a tela do pipeline usa.
  async function listAllBoxes(pipelineId: string, limit = 100) {
    const { data } = await api.get(`/crm/pipelines/${pipelineId}/boxes`, { params: { limit } })
    return data.items as CrmBoxSummary[]
  }

  // ── arquivos (RF20) ─────────────────────────────────────────────────────
  async function uploadFile(boxId: string, file: File) {
    const form = new FormData()
    form.append('file', file)
    const { data } = await api.post(`/crm/boxes/${boxId}/files`, form)
    if (currentBox.value?.id === boxId) {
      currentBox.value.files = [data, ...currentBox.value.files]
      currentBox.value._count.files += 1
    }
    return data as CrmFile
  }

  async function deleteFile(boxId: string, fileId: string) {
    await api.delete(`/crm/files/${fileId}`)
    if (currentBox.value?.id === boxId) {
      currentBox.value.files = currentBox.value.files.filter(f => f.id !== fileId)
      currentBox.value._count.files = Math.max(0, currentBox.value._count.files - 1)
    }
  }

  // Rota exige auth (Bearer); um <a href> comum não manda esse header, então
  // baixa via axios (que o interceptor já autentica) e dispara o download
  // pelo navegador manualmente — mesmo padrão do exportCsv().
  async function downloadFile(fileId: string, filename: string) {
    const { data } = await api.get(`/crm/files/${fileId}`, { responseType: 'blob' })
    const url = URL.createObjectURL(data as Blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  // ── vínculo com e-mail (RF21-25) ────────────────────────────────────────
  async function linkEmail(boxId: string, accountId: string, messageId: string) {
    const { data } = await api.post(`/crm/boxes/${boxId}/emails`, { accountId, messageId })
    return data
  }

  async function unlinkEmail(boxId: string, linkId: string) {
    await api.delete(`/crm/boxes/${boxId}/emails/${linkId}`)
  }

  async function boxesForMessage(accountId: string, rfcMessageId: string) {
    const { data } = await api.get('/crm/emails/boxes', { params: { accountId, rfcMessageId } })
    return data as { boxId: string; pipelineId: string; boxName: string }[]
  }

  // ── import/export CSV ──────────────────────────────────────────────────
  async function previewImport(pipelineId: string, file: File) {
    const form = new FormData()
    form.append('file', file)
    const { data } = await api.post(`/crm/pipelines/${pipelineId}/import`, form, { params: { mode: 'preview' } })
    return data as { totalRows: number; toCreate: number; toSkip: number; rejected: { line: number; reason: string }[]; rejectedCount: number }
  }

  async function commitImport(pipelineId: string, file: File) {
    const form = new FormData()
    form.append('file', file)
    const { data } = await api.post(`/crm/pipelines/${pipelineId}/import`, form, { params: { mode: 'commit' } })
    await fetchPipelineDetail(pipelineId)
    return data as { totalRows: number; created: number; toSkip: number }
  }

  async function exportCsv(pipelineId: string) {
    const { data } = await api.get(`/crm/pipelines/${pipelineId}/export`, { responseType: 'blob' })
    const url = URL.createObjectURL(data as Blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `pipeline-${pipelineId}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  // ── pessoas ─────────────────────────────────────────────────────────────
  async function fetchUsers() {
    if (users.value.length) return
    const { data } = await api.get('/crm/users')
    users.value = data
  }

  // ── tempo real ──────────────────────────────────────────────────────────
  function joinPipeline(pipelineId: string) {
    const socket = getSocket()
    if (joinedPipelineId && joinedPipelineId !== pipelineId) socket.emit('leave:pipeline', joinedPipelineId)
    joinedPipelineId = pipelineId
    socket.emit('join:pipeline', pipelineId)
    if (!listenersBound) {
      listenersBound = true
      socket.on('connect', () => { if (joinedPipelineId) socket.emit('join:pipeline', joinedPipelineId) })
      socket.on('crm:box', (payload: { pipelineId: string; type: string; box?: CrmBoxSummary; boxId?: string }) => {
        if (payload.pipelineId !== joinedPipelineId) return
        if (payload.type === 'deleted' && payload.boxId) {
          for (const key of Object.keys(boxesByStage)) {
            boxesByStage[key].items = boxesByStage[key].items.filter(b => b.id !== payload.boxId)
          }
          return
        }
        if (payload.box) patchLocalBox(payload.box)
      })
      socket.on('crm:pipeline', (payload: { pipelineId: string }) => {
        if (payload.pipelineId === joinedPipelineId) void fetchPipelineDetail(payload.pipelineId)
      })
    }
  }

  function leavePipeline() {
    if (joinedPipelineId) getSocket().emit('leave:pipeline', joinedPipelineId)
    joinedPipelineId = null
  }

  return {
    pipelines, loadingPipelines, currentPipeline, boxesByStage, currentBox,
    activities, activitiesNextCursor, users, NO_STAGE,
    fetchPipelines, createPipeline, deletePipeline, fetchPipelineDetail, updatePipeline, setMembers,
    createStage, updateStage, deleteStage, createColumn, deleteColumn,
    stageList, fetchBoxes, createBox, fetchBox, updateBox, deleteBox, restoreBox, batchUpdateBoxes,
    fetchActivities, createActivity, fetchUsers, joinPipeline, leavePipeline,
    previewImport, commitImport, exportCsv,
    linkEmail, unlinkEmail, boxesForMessage, listAllBoxes,
    uploadFile, deleteFile, downloadFile,
  }
})
