import { ref, reactive, computed, watch, type Ref } from 'vue'
import { api } from '../services/api'
import { extractError } from '../services/errorMessage'

export interface Finding { code: string; message: string }
export interface AgentProfile {
  accountId: string; email: string; envEnabled: boolean
  config: { mode: string; clientName: string; signature: string; dailyLimit: number; testRecipient: string | null; knowledgeAccountId: string | null } | null
  content: { accountId: string; email: string; shared: boolean }
  assets: Array<{ kind: string; filename: string; mimeType: string; size: number }>
  knowledge: Array<{ source: string; chunks: number }>
  readiness: { ok: boolean; blockers: Finding[]; warnings: Finding[]; stats: { chunks: number; drafts: number; testSent: number } }
  ownerCandidates: Array<{ accountId: string; email: string }>
}
export interface SimResult { status: string; reason: string | null; draft: string | null; sentTo: string | null; attachment: string | null }

// PrimeVue Select trata null e '' como "sem seleção", então a própria caixa usa um valor sentinela.
export const SELF = 'self'
const MAX_PDF = 15 * 1024 * 1024

export const MODES = [
  { value: 'off', label: 'Desligado', hint: 'O agente não faz nada nesta caixa.' },
  { value: 'shadow', label: 'Sombra', hint: 'Gera rascunhos para revisão, sem enviar nada.' },
  { value: 'test', label: 'Teste', hint: 'Envia as respostas só para os e-mails de teste.' },
  { value: 'live', label: 'Ao vivo', hint: 'Responde os leads de verdade. Exige a prontidão sem bloqueios.' },
]

export function formatSize(n: number) {
  return n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/** Estado e ações do agente de uma caixa. Usado pelo diálogo da conta e pela página Agente. */
export function useAgent(accountId: Ref<string | null>, active: Ref<boolean>) {
  const profile = ref<AgentProfile | null>(null)
  const loading = ref(false)
  const loadError = ref('')
  const form = reactive({ mode: 'off', clientName: '', signature: '', dailyLimit: 30, testRecipient: '', knowledgeAccountId: SELF })
  const baseline = ref('')
  const saving = ref(false)
  const saved = ref(false)
  const saveError = ref('')
  const blockers = ref<Finding[]>([])
  const busy = ref('')
  const assetError = ref('')
  const docError = ref('')
  const doc = reactive({ source: '', text: '' })
  const sim = reactive({ fromEmail: '', subject: '', body: '' })
  const simError = ref('')
  const simResult = ref<SimResult | null>(null)

  const ownerOptions = computed(() => [
    { value: SELF, label: 'Esta caixa (conteúdo próprio)' },
    ...(profile.value?.ownerCandidates ?? []).map(c => ({ value: c.accountId, label: c.email })),
  ])
  const hasPresentation = computed(() => !!profile.value?.assets.some(a => a.kind === 'presentation'))
  const snapshot = () => JSON.stringify(form)
  const dirty = computed(() => snapshot() !== baseline.value)
  const missingRecipient = computed(() => form.mode === 'test' && !form.testRecipient.trim())
  const canSave = computed(() => dirty.value && !missingRecipient.value)
  // A confirmação some assim que o formulário volta a ser editado.
  watch(dirty, d => { if (d) saved.value = false })

  function fillForm(p: AgentProfile) {
    const c = p.config
    Object.assign(form, {
      mode: c?.mode ?? 'off', clientName: c?.clientName ?? '', signature: c?.signature ?? '',
      dailyLimit: c?.dailyLimit ?? 30, testRecipient: c?.testRecipient ?? '', knowledgeAccountId: c?.knowledgeAccountId ?? SELF,
    })
    baseline.value = snapshot()
  }

  async function load(keepForm = false) {
    if (!accountId.value) return
    loading.value = !profile.value
    loadError.value = ''
    try {
      const { data } = await api.get<AgentProfile>(`/accounts/${accountId.value}/auto-reply`)
      profile.value = data
      if (!keepForm) fillForm(data)
    } catch (e: unknown) {
      loadError.value = extractError(e, 'Erro ao carregar o agente')
    } finally {
      loading.value = false
    }
  }

  function reset() {
    saved.value = false; saveError.value = ''; blockers.value = []; simResult.value = null
    assetError.value = ''; docError.value = ''; simError.value = ''
  }

  watch(() => [accountId.value, active.value] as const, ([id, isActive]) => {
    if (!id) { profile.value = null; return }
    if (isActive) { profile.value = null; reset(); load() }
  }, { immediate: true })

  async function save() {
    if (!accountId.value) return
    saving.value = true; saved.value = false; saveError.value = ''; blockers.value = []
    try {
      await api.put(`/accounts/${accountId.value}/auto-reply`, {
        mode: form.mode,
        clientName: form.clientName.trim(),
        signature: form.signature.trim(),
        dailyLimit: form.dailyLimit,
        testRecipient: form.mode === 'test' ? form.testRecipient.trim() : (form.testRecipient.trim() || null),
        knowledgeAccountId: form.knowledgeAccountId === SELF ? null : form.knowledgeAccountId,
      })
      saved.value = true
      await load()
    } catch (e: unknown) {
      saveError.value = extractError(e, 'Erro ao salvar o agente')
      const r = (e as { response?: { data?: { readiness?: { blockers?: Finding[] } } } }).response?.data?.readiness
      if (r?.blockers) blockers.value = r.blockers
    } finally {
      saving.value = false
    }
  }

  async function uploadPdf(file: File | undefined) {
    if (!file || !accountId.value) return
    assetError.value = ''
    if (file.type !== 'application/pdf') { assetError.value = 'Envie um arquivo PDF'; return }
    if (file.size > MAX_PDF) { assetError.value = 'Arquivo acima de 15 MB'; return }
    busy.value = 'upload'
    try {
      await api.post(`/accounts/${accountId.value}/auto-reply/assets`, {
        kind: 'presentation', filename: file.name, mimeType: 'application/pdf', contentBase64: await toBase64(file),
      }, { timeout: 120000 })
      await load(true)
    } catch (err: unknown) {
      assetError.value = extractError(err, 'Erro ao enviar o PDF')
    } finally {
      busy.value = ''
    }
  }

  async function removeAsset(kind: string) {
    if (!accountId.value) return
    busy.value = 'asset:' + kind; assetError.value = ''
    try {
      await api.delete(`/accounts/${accountId.value}/auto-reply/assets/${encodeURIComponent(kind)}`)
      await load(true)
    } catch (e: unknown) {
      assetError.value = extractError(e, 'Erro ao remover o arquivo')
    } finally {
      busy.value = ''
    }
  }

  async function addDoc() {
    if (!accountId.value) return
    busy.value = 'doc'; docError.value = ''
    try {
      await api.post(`/accounts/${accountId.value}/auto-reply/knowledge`,
        { source: doc.source.trim(), text: doc.text.trim() }, { timeout: 180000 })
      doc.source = ''; doc.text = ''
      await load(true)
    } catch (e: unknown) {
      docError.value = extractError(e, 'Erro ao adicionar à base')
    } finally {
      busy.value = ''
    }
  }

  async function removeSource(source: string) {
    if (!accountId.value) return
    busy.value = 'src:' + source; docError.value = ''
    try {
      await api.delete(`/accounts/${accountId.value}/auto-reply/knowledge`, { params: { source } })
      await load(true)
    } catch (e: unknown) {
      docError.value = extractError(e, 'Erro ao remover a fonte')
    } finally {
      busy.value = ''
    }
  }

  async function simulate() {
    if (!accountId.value) return
    busy.value = 'sim'; simError.value = ''; simResult.value = null
    try {
      const { data } = await api.post<SimResult>(`/accounts/${accountId.value}/auto-reply/simulate`,
        { fromEmail: sim.fromEmail.trim(), subject: sim.subject.trim(), body: sim.body.trim() }, { timeout: 120000 })
      simResult.value = data
    } catch (e: unknown) {
      simError.value = extractError(e, 'Erro ao simular')
    } finally {
      busy.value = ''
    }
  }

  return {
    profile, loading, loadError, form, saving, saved, saveError, blockers, busy, assetError, docError, doc, sim,
    simError, simResult, ownerOptions, hasPresentation, dirty, missingRecipient, canSave, load, save, uploadPdf, removeAsset, addDoc, removeSource, simulate,
  }
}
