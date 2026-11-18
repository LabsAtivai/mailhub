<template>
  <div class="ag-layout">
    <header class="ag-header">
      <div class="header-left">
        <span class="logo"><span class="logo-ativa">ATIVA</span><span class="logo-ai">.ai</span></span>
        <span class="ag-title"><i class="pi pi-android"></i> Agente</span>
      </div>
      <div class="header-right">
        <Button icon="pi pi-chart-bar" text size="small" label="Métricas" @click="router.push('/metricas')" />
        <Button icon="pi pi-inbox" text size="small" label="MailHub" @click="router.push('/')" />
      </div>
    </header>

    <div class="ag-body" :class="{ 'has-selection': !!selectedId }">
      <!-- ── Caixas ─────────────────────────────────────────────── -->
      <aside class="roster" aria-label="Caixas">
        <div class="roster-top">
          <IconField>
            <InputIcon class="pi pi-search" />
            <InputText v-model="query" placeholder="Buscar caixa ou cliente" fluid aria-label="Buscar caixa ou cliente" />
          </IconField>
          <div class="chips" role="group" aria-label="Filtrar por situação">
            <button v-for="c in chips" :key="c.key" class="chip" :class="[c.key, { on: filter === c.key }]"
              :aria-pressed="filter === c.key" @click="filter = c.key">
              <span v-if="c.dot" class="dot" :class="c.key"></span>
              {{ c.label }} <span class="num">{{ c.count }}</span>
            </button>
          </div>
        </div>

        <div class="roster-list">
          <div v-if="rosterLoading" class="roster-empty"><Skeleton v-for="n in 6" :key="n" height="2.4rem" class="mb" /></div>
          <p v-else-if="rosterError" class="roster-empty error-text">{{ rosterError }}</p>
          <p v-else-if="!groups.length" class="roster-empty">Nenhuma caixa com esse filtro.</p>
          <section v-for="g in groups" :key="g.name" class="group">
            <h2 class="group-name">{{ g.name }} <span class="num">{{ g.items.length }}</span></h2>
            <button v-for="a in g.items" :key="a.id" class="row" :class="{ sel: a.id === selectedId }"
              :aria-current="a.id === selectedId" @click="pick(a.id)">
              <span class="dot" :class="summaries[a.id]?.mode ?? 'unknown'"></span>
              <span class="row-main">
                <span class="row-email">{{ a.emailAddress }}</span>
                <span class="row-sub">
                  {{ summaries[a.id] ? modeLabel(summaries[a.id].mode) : 'carregando' }}
                  <template v-if="summaries[a.id] && summaries[a.id].blockers"> · {{ summaries[a.id].blockers }} pendência(s)</template>
                </span>
              </span>
            </button>
          </section>
        </div>
      </aside>

      <!-- ── Editor ─────────────────────────────────────────────── -->
      <main class="editor">
        <div v-if="!selectedId" class="placeholder">Escolha uma caixa para ajustar o agente.</div>

        <template v-else>
          <div v-if="loading" class="pad"><Skeleton v-for="n in 5" :key="n" height="2.6rem" class="mb" /></div>
          <div v-else-if="loadError" class="pad"><Message severity="error" :closable="false">{{ loadError }}</Message></div>

          <template v-else-if="profile">
            <div class="ed-head">
              <Button class="back" icon="pi pi-arrow-left" text rounded size="small" aria-label="Voltar para as caixas" @click="selectedId = null" />
              <div class="ed-id">
                <h1>{{ profile.email }}</h1>
                <p>
                  <span class="mode-pill" :class="form.mode">{{ modeLabel(form.mode) }}</span>
                  <span v-if="profile.content.shared" class="muted">usa o conteúdo de {{ profile.content.email }}</span>
                  <span v-else class="muted">conteúdo próprio</span>
                </p>
              </div>
            </div>

            <Message v-if="!profile.envEnabled" severity="warn" :closable="false" class="env-warn">
              O agente está desligado globalmente no servidor (AUTOREPLY_ENABLED). Nenhuma caixa responde até um administrador ligar.
            </Message>

            <div class="areas" role="tablist" aria-label="Áreas de ajuste">
              <button v-for="t in areas" :key="t.key" role="tab" class="area" :class="{ on: area === t.key }"
                :aria-selected="area === t.key" @click="area = t.key">
                <i :class="t.icon"></i>
                <span><b>{{ t.label }}</b><small>{{ t.sub }}</small></span>
              </button>
            </div>

            <div class="scroll">
              <!-- FUNCIONALIDADES -->
              <div v-show="area === 'func'" role="tabpanel" class="panel">
                <section class="sec">
                  <h2>Modo de operação</h2>
                  <p class="desc">Avance uma etapa de cada vez. O modo ao vivo só libera sem pendências.</p>
                  <div class="rail" role="radiogroup" aria-label="Modo de operação">
                    <div class="rail-line"><div class="rail-fill" :style="{ transform: `scaleX(${railFill})` }"></div></div>
                    <button v-for="(m, i) in modes" :key="m.value" role="radio" class="step"
                      :class="[m.value, { on: form.mode === m.value, past: i < modeIndex, locked: liveLocked && m.value === 'live' }]"
                      :aria-checked="form.mode === m.value" :aria-disabled="liveLocked && m.value === 'live'"
                      @click="setMode(m.value)">
                      <span class="node"><i v-if="liveLocked && m.value === 'live'" class="pi pi-lock"></i><i v-else-if="i < modeIndex" class="pi pi-check"></i></span>
                      <span class="step-label">{{ m.label }}</span>
                      <span class="step-hint">{{ m.hint }}</span>
                    </button>
                  </div>
                  <p v-if="liveBlockedNote" class="note warn">{{ liveBlockedNote }}</p>

                  <div v-if="form.mode === 'test'" class="field">
                    <label for="ag-test">E-mail(s) de teste *</label>
                    <InputText id="ag-test" v-model="form.testRecipient" fluid placeholder="voce@empresa.com, outro@empresa.com" />
                    <span class="hint">As respostas vão só para esses endereços (até 10, separados por vírgula), nunca para o lead.</span>
                  </div>
                </section>

                <section class="sec">
                  <h2>Limites e compartilhamento</h2>
                  <div class="two">
                    <div class="field">
                      <label for="ag-limit">Limite de respostas por dia</label>
                      <InputNumber input-id="ag-limit" v-model="form.dailyLimit" :min="1" :max="500" show-buttons fluid />
                    </div>
                    <div class="field">
                      <label for="ag-owner">Conteúdo compartilhado com</label>
                      <Select input-id="ag-owner" v-model="form.knowledgeAccountId" :options="ownerOptions" option-label="label" option-value="value" fluid />
                    </div>
                  </div>
                  <span class="hint">Caixas do mesmo cliente usam a base e a apresentação de uma caixa dona. Em “Esta caixa” o conteúdo é próprio.</span>
                </section>

                <section class="sec">
                  <h2>Prontidão para o modo ao vivo</h2>
                  <ul class="checks">
                    <li v-if="profile.readiness.ok" class="ok"><i class="pi pi-check-circle"></i> Tudo certo para operar ao vivo.</li>
                    <li v-for="b in profile.readiness.blockers" :key="b.code + b.message" class="bad"><i class="pi pi-times-circle"></i> {{ b.message }}</li>
                    <li v-for="w in profile.readiness.warnings" :key="w.code + w.message" class="warn"><i class="pi pi-exclamation-circle"></i> {{ w.message }}</li>
                  </ul>
                  <p class="hint tabnum">{{ profile.readiness.stats.drafts }} rascunhos · {{ profile.readiness.stats.testSent }} respostas de teste · {{ profile.readiness.stats.chunks }} trechos na base</p>
                </section>

                <section class="sec">
                  <h2>Testar o agente</h2>
                  <p class="desc">Simula a chegada de um e-mail. Só funciona em sombra ou teste; nada é enviado a lead.</p>
                  <div class="two">
                    <div class="field"><label for="ag-s1">De</label><InputText id="ag-s1" v-model="sim.fromEmail" fluid placeholder="lead@empresa.com" /></div>
                    <div class="field"><label for="ag-s2">Assunto</label><InputText id="ag-s2" v-model="sim.subject" fluid placeholder="Assunto" /></div>
                  </div>
                  <div class="field"><label for="ag-s3">Mensagem do lead</label><Textarea id="ag-s3" v-model="sim.body" rows="3" fluid auto-resize /></div>
                  <div><Button label="Simular resposta" icon="pi pi-play" outlined size="small" :loading="busy === 'sim'"
                    :disabled="!sim.fromEmail.trim() || !sim.subject.trim() || !sim.body.trim()" @click="simulate" /></div>
                  <Message v-if="simError" severity="error" :closable="false">{{ simError }}</Message>
                  <div v-if="simResult" class="sim">
                    <div class="sim-meta">
                      <span class="mode-pill" :class="simResult.status === 'shadow' ? 'shadow' : 'test'">{{ simResult.status }}</span>
                      <span v-if="simResult.reason" class="muted">{{ simResult.reason }}</span>
                      <span v-if="simResult.sentTo" class="muted">enviado para {{ simResult.sentTo }}</span>
                      <span v-if="simResult.attachment" class="attach"><i class="pi pi-paperclip"></i> {{ simResult.attachment }}</span>
                    </div>
                    <pre v-if="simResult.draft" class="draft">{{ simResult.draft }}</pre>
                  </div>
                </section>
              </div>

              <!-- INFORMAÇÕES -->
              <div v-show="area === 'info'" role="tabpanel" class="panel">
                <section class="sec">
                  <h2>Identidade nas respostas</h2>
                  <div class="field">
                    <label for="ag-name">Nome do cliente</label>
                    <InputText id="ag-name" v-model="form.clientName" fluid placeholder="Como a empresa aparece nas respostas" />
                  </div>
                  <div class="sig-grid">
                    <div class="field">
                      <label for="ag-sig">Assinatura</label>
                      <Textarea id="ag-sig" v-model="form.signature" rows="4" fluid auto-resize placeholder="Nome&#10;Cargo | Empresa" />
                      <span class="hint">Vai no fim de toda resposta, exatamente como escrita aqui.</span>
                    </div>
                    <div class="mail" aria-label="Pré-visualização do e-mail">
                      <div class="mail-bar">Pré-visualização</div>
                      <div class="mail-body">
                        <p class="ghost">Olá! Obrigado pelo contato…</p>
                        <p class="ghost">(texto gerado pelo agente)</p>
                        <pre class="sig">{{ form.signature.trim() || 'Sem assinatura' }}</pre>
                        <span v-if="profile.assets[0]" class="attach"><i class="pi pi-paperclip"></i> {{ profile.assets[0].filename }}</span>
                      </div>
                    </div>
                  </div>
                </section>

                <section class="sec">
                  <h2>Apresentação anexada</h2>
                  <p v-if="profile.content.shared" class="desc">Guardada na caixa dona: {{ profile.content.email }}</p>
                  <div v-if="!profile.assets.length" class="empty">Nenhuma apresentação. O agente responde sem anexo.</div>
                  <div v-for="a in profile.assets" :key="a.kind" class="rec">
                    <i class="pi pi-file-pdf"></i>
                    <div class="rec-info"><span class="rec-name">{{ a.filename }}</span><span class="rec-sub tabnum">{{ formatSize(a.size) }}</span></div>
                    <Button icon="pi pi-trash" text rounded size="small" severity="danger" aria-label="Remover apresentação"
                      :loading="busy === 'asset:' + a.kind" @click="removeAsset(a.kind)" />
                  </div>
                  <input ref="fileInput" type="file" accept="application/pdf" hidden @change="onFile" />
                  <div><Button :label="hasPresentation ? 'Substituir PDF' : 'Enviar PDF'" icon="pi pi-upload" outlined size="small"
                    :loading="busy === 'upload'" @click="fileInput?.click()" /></div>
                  <Message v-if="assetError" severity="error" :closable="false">{{ assetError }}</Message>
                </section>

                <section class="sec">
                  <h2>Base de conhecimento</h2>
                  <p v-if="profile.content.shared" class="desc">Guardada na caixa dona: {{ profile.content.email }}</p>
                  <div v-if="!profile.knowledge.length" class="empty">Base vazia. O agente não tem o que dizer sobre a empresa.</div>
                  <div v-for="k in profile.knowledge" :key="k.source" class="rec">
                    <i class="pi pi-book"></i>
                    <div class="rec-info"><span class="rec-name">{{ k.source }}</span><span class="rec-sub tabnum">{{ k.chunks }} trecho(s)</span></div>
                    <Button icon="pi pi-trash" text rounded size="small" severity="danger" aria-label="Remover fonte"
                      :loading="busy === 'src:' + k.source" @click="removeSource(k.source)" />
                  </div>
                  <div class="add">
                    <InputText v-model="doc.source" fluid placeholder="Nome da fonte (reenviar o mesmo nome substitui)" aria-label="Nome da fonte" />
                    <Textarea v-model="doc.text" rows="5" fluid auto-resize aria-label="Texto da fonte"
                      placeholder="Cole aqui o que o agente pode dizer ao lead: oferta, diferenciais, cases, o que nunca prometer..." />
                    <Button label="Adicionar à base" icon="pi pi-plus" outlined size="small" :loading="busy === 'doc'"
                      :disabled="!doc.source.trim() || !doc.text.trim()" @click="addDoc" />
                  </div>
                  <Message v-if="docError" severity="error" :closable="false">{{ docError }}</Message>
                </section>
              </div>
            </div>

            <footer class="savebar" :class="{ dirty }">
              <template v-if="pendingId">
                <span class="sb-text">Há alterações não salvas nesta caixa.</span>
                <Button label="Continuar editando" text size="small" @click="pendingId = null" />
                <Button label="Descartar e trocar" severity="danger" size="small" @click="discardAndSwitch" />
              </template>
              <template v-else>
                <span class="sb-text" role="status">
                  <template v-if="saveError"><i class="pi pi-times-circle"></i> {{ saveError }}</template>
                  <template v-else-if="saved && !dirty"><i class="pi pi-check-circle"></i> Configuração salva.</template>
                  <template v-else-if="missingRecipient"><i class="pi pi-exclamation-circle"></i> Informe o e-mail de teste para salvar no modo Teste.</template>
                  <template v-else-if="dirty">Alterações não salvas.</template>
                  <template v-else>Nenhuma alteração.</template>
                </span>
                <Button v-if="dirty" label="Descartar" text size="small" @click="discard" />
                <Button label="Salvar agente" icon="pi pi-check" size="small" :loading="saving" :disabled="!canSave" @click="save" />
              </template>
              <ul v-if="blockers.length" class="sb-blockers">
                <li v-for="b in blockers" :key="b.code + b.message">{{ b.message }}</li>
              </ul>
            </footer>
          </template>
        </template>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import InputIcon from 'primevue/inputicon'
import IconField from 'primevue/iconfield'
import Textarea from 'primevue/textarea'
import Select from 'primevue/select'
import Button from 'primevue/button'
import Message from 'primevue/message'
import Skeleton from 'primevue/skeleton'
import { api } from '../services/api'
import { extractError } from '../services/errorMessage'
import { useAgent, MODES as modes, formatSize, type AgentProfile } from '../composables/useAgent'

interface Acc { id: string; emailAddress: string }
interface Summary { mode: string; clientName: string; blockers: number; ok: boolean }

const router = useRouter()
const accounts = ref<Acc[]>([])
const summaries = ref<Record<string, Summary>>({})
const rosterLoading = ref(true)
const rosterError = ref('')
const query = ref('')
const filter = ref('all')
const selectedId = ref<string | null>(null)
const pendingId = ref<string | null>(null)
const area = ref<'func' | 'info'>('func')
const fileInput = ref<HTMLInputElement | null>(null)

const areas = [
  { key: 'func' as const, label: 'Funcionalidades', sub: 'Como o agente se comporta', icon: 'pi pi-sliders-h' },
  { key: 'info' as const, label: 'Informações', sub: 'O que ele assina e sabe', icon: 'pi pi-database' },
]

const {
  profile, loading, loadError, form, saving, saved, saveError, blockers, busy, assetError, docError, doc, sim,
  simError, simResult, ownerOptions, hasPresentation, dirty, missingRecipient, canSave, load, save, uploadPdf, removeAsset, addDoc, removeSource, simulate,
} = useAgent(selectedId, ref(true))

const modeLabel = (m: string) => modes.find(x => x.value === m)?.label ?? m
const modeIndex = computed(() => Math.max(0, modes.findIndex(m => m.value === form.mode)))
const railFill = computed(() => modeIndex.value / (modes.length - 1))
const liveLocked = computed(() => !!profile.value && !profile.value.readiness.ok)
const liveBlockedNote = computed(() => {
  if (!profile.value || !liveLocked.value) return ''
  const n = profile.value.readiness.blockers.length
  return `Ao vivo bloqueado: ${n} pendência(s) em “Prontidão” abaixo.`
})

function setMode(m: string) {
  if (m === 'live' && liveLocked.value) return
  form.mode = m
}

function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  uploadPdf(file)
}

function discard() { if (profile.value) { void load() } }

function pick(id: string) {
  if (id === selectedId.value) return
  if (dirty.value) { pendingId.value = id; return }
  selectedId.value = id; area.value = 'func'
}
function discardAndSwitch() { selectedId.value = pendingId.value; pendingId.value = null; area.value = 'func' }

function toSummary(p: AgentProfile): Summary {
  return { mode: p.config?.mode ?? 'off', clientName: p.config?.clientName ?? '', blockers: p.readiness.blockers.length, ok: p.readiness.ok }
}
// A lista lateral acompanha o que foi salvo ou reenviado no editor.
watch(profile, p => { if (p) summaries.value = { ...summaries.value, [p.accountId]: toSummary(p) } })

const NONE = 'Sem cliente definido'
const clientOf = (a: Acc) => summaries.value[a.id]?.clientName || NONE

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return accounts.value.filter(a => {
    const s = summaries.value[a.id]
    if (q && !(a.emailAddress.toLowerCase().includes(q) || clientOf(a).toLowerCase().includes(q))) return false
    if (filter.value === 'all') return true
    if (filter.value === 'blocked') return !!s && !s.ok && s.mode !== 'off'
    return s?.mode === filter.value
  })
})
const groups = computed(() => {
  const map = new Map<string, Acc[]>()
  for (const a of filtered.value) {
    const k = clientOf(a)
    if (!map.has(k)) map.set(k, [])
    map.get(k)!.push(a)
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a === NONE ? 1 : b === NONE ? -1 : a.localeCompare(b, 'pt-BR')))
    .map(([name, items]) => ({ name, items: items.sort((x, y) => x.emailAddress.localeCompare(y.emailAddress)) }))
})
const count = (fn: (s: Summary) => boolean) => accounts.value.filter(a => summaries.value[a.id] && fn(summaries.value[a.id])).length
const chips = computed(() => [
  { key: 'all', label: 'Todas', count: accounts.value.length, dot: false },
  { key: 'live', label: 'Ao vivo', count: count(s => s.mode === 'live'), dot: true },
  { key: 'test', label: 'Teste', count: count(s => s.mode === 'test'), dot: true },
  { key: 'shadow', label: 'Sombra', count: count(s => s.mode === 'shadow'), dot: true },
  { key: 'off', label: 'Desligado', count: count(s => s.mode === 'off'), dot: true },
  { key: 'blocked', label: 'Com pendência', count: count(s => !s.ok && s.mode !== 'off'), dot: false },
])

async function loadRoster() {
  try {
    accounts.value = (await api.get<Acc[]>('/accounts')).data
  } catch (e: unknown) {
    rosterError.value = extractError(e, 'Não foi possível carregar as caixas')
    rosterLoading.value = false
    return
  }
  rosterLoading.value = false
  if (accounts.value.length) selectedId.value = accounts.value[0].id
  const queue = accounts.value.map(a => a.id)
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const { data } = await api.get<AgentProfile>(`/accounts/${id}/auto-reply`)
        summaries.value = { ...summaries.value, [id]: toSummary(data) }
      } catch { /* a caixa fica sem resumo */ }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
}

onMounted(loadRoster)
</script>

<style scoped>
.ag-layout { display: flex; flex-direction: column; height: 100vh; background: #f5f6fa; color: #1a1a1a; }
.ag-header { display: flex; align-items: center; justify-content: space-between; padding: .5rem 1.2rem; background: #fff; border-bottom: 1px solid #e0e0e0; flex-shrink: 0; }
.header-left { display: flex; align-items: center; gap: .8rem; }
.logo { font-weight: 700; font-size: 1.1rem; }
.logo-ativa { color: #111; }
.logo-ai { color: #F47A20; }
.ag-title { font-size: .85rem; color: #666; font-weight: 500; display: flex; align-items: center; gap: .4rem; }
.header-right { display: flex; gap: .2rem; }

.ag-body { flex: 1; min-height: 0; display: grid; grid-template-columns: 340px minmax(0, 1fr); }

/* roster */
.roster { display: flex; flex-direction: column; min-height: 0; background: #fff; border-right: 1px solid #e0e0e0; }
.roster-top { padding: .9rem .9rem .6rem; display: flex; flex-direction: column; gap: .6rem; border-bottom: 1px solid #eee; }
.chips { display: flex; flex-wrap: wrap; gap: .35rem; }
.chip { display: inline-flex; align-items: center; gap: .35rem; padding: .22rem .6rem; border-radius: 999px; border: 1px solid #e0e0e0; background: #fff; color: #555; font: inherit; font-size: .75rem; font-weight: 500; cursor: pointer; transition: background .15s, border-color .15s, color .15s; }
.chip:hover { background: #f5f6fa; }
.chip.on { background: #1a1a1a; border-color: #1a1a1a; color: #fff; }
.chip:focus-visible, .row:focus-visible, .step:focus-visible, .area:focus-visible { outline: 2px solid #F47A20; outline-offset: 2px; }
.num { font-variant-numeric: tabular-nums; opacity: .7; }
.roster-list { flex: 1; overflow-y: auto; padding: .4rem .5rem 1rem; }
.roster-empty { font-size: .85rem; color: #6b6b6b; padding: .8rem .5rem; margin: 0; }
.group { margin-top: .7rem; }
.group-name { font-size: .72rem; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; color: #6b6b6b; margin: 0 0 .25rem; padding: 0 .5rem; display: flex; gap: .4rem; }
.row { width: 100%; display: flex; align-items: center; gap: .65rem; padding: .5rem .5rem; border: 0; border-radius: 8px; background: transparent; text-align: left; font: inherit; cursor: pointer; transition: background .12s; }
.row:hover { background: #f5f6fa; }
.row.sel { background: #fff3e8; box-shadow: inset 0 0 0 1px #f9c79c; }
.row-main { display: flex; flex-direction: column; min-width: 0; }
.row-email { font-size: .83rem; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-sub { font-size: .72rem; color: #6b6b6b; }
.dot { width: .6rem; height: .6rem; border-radius: 50%; background: #c8c8c8; flex-shrink: 0; }
.dot.live { background: #1e7e34; } .dot.test { background: #d98a00; } .dot.shadow { background: #1a56c4; } .dot.off { background: #b5b5b5; }
.dot.unknown { background: #e3e3e3; animation: pulse 1.4s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .4; } }

/* editor */
.editor { display: flex; flex-direction: column; min-height: 0; min-width: 0; }
.placeholder { margin: auto; color: #6b6b6b; font-size: .9rem; }
.pad { padding: 1.2rem; }
.mb { margin-bottom: .6rem; }
.ed-head { display: flex; align-items: center; gap: .5rem; padding: 1rem 1.4rem .6rem; }
.ed-id h1 { font-size: 1.15rem; font-weight: 650; margin: 0; overflow-wrap: anywhere; }
.ed-id p { margin: .3rem 0 0; display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; font-size: .8rem; }
.back { display: none; }
.muted { color: #6b6b6b; }
.mode-pill { padding: .12rem .6rem; border-radius: 999px; font-size: .72rem; font-weight: 600; background: #eee; color: #555; }
.mode-pill.live { background: #e6f4ea; color: #1e7e34; } .mode-pill.test { background: #fff4e0; color: #8f5600; } .mode-pill.shadow { background: #e8f0fe; color: #1a56c4; }
.env-warn { margin: 0 1.4rem .5rem; }

.areas { display: grid; grid-template-columns: 1fr 1fr; gap: .6rem; padding: .4rem 1.4rem .8rem; max-width: calc(820px + 2.8rem); width: 100%; box-sizing: border-box; }
.area { display: flex; align-items: center; gap: .8rem; padding: .7rem .9rem; border: 1px solid #e0e0e0; border-radius: 10px; background: #fff; font: inherit; text-align: left; cursor: pointer; transition: border-color .15s, background .15s; }
.area i { font-size: 1.1rem; color: #6b6b6b; }
.area b { display: block; font-size: .9rem; font-weight: 600; }
.area small { display: block; font-size: .75rem; color: #6b6b6b; margin-top: 1px; }
.area:hover { border-color: #cfcfcf; }
.area.on { border-color: #F47A20; background: #fff3e8; }
.area.on i { color: #c85d0a; }

.scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 0 1.4rem 1.4rem; }
.panel { display: flex; flex-direction: column; gap: 1rem; max-width: 820px; }
.sec { background: #fff; border-radius: 10px; padding: 1.1rem 1.2rem; box-shadow: 0 1px 3px rgba(0,0,0,.08); display: flex; flex-direction: column; gap: .8rem; }
.sec h2 { font-size: .95rem; font-weight: 650; margin: 0; }
.desc { font-size: .8rem; color: #6b6b6b; margin: -.4rem 0 0; }
.hint { font-size: .75rem; color: #6b6b6b; margin: 0; }
.field { display: flex; flex-direction: column; gap: .35rem; min-width: 0; }
.field label { font-size: .8rem; font-weight: 500; }
.two { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: .8rem; }
.tabnum { font-variant-numeric: tabular-nums; }
.note.warn { margin: 0; font-size: .8rem; color: #8f5600; }
.empty { font-size: .83rem; color: #6b6b6b; }

/* rollout rail */
.rail { position: relative; display: grid; grid-template-columns: repeat(4, 1fr); gap: .5rem; padding-top: .2rem; }
.rail-line { position: absolute; top: calc(.2rem + 11px); left: 12.5%; right: 12.5%; height: 2px; background: #e3e3e3; }
.rail-fill { width: 100%; height: 100%; background: #F47A20; transform-origin: left; transition: transform .35s cubic-bezier(.16, 1, .3, 1); }
.step { position: relative; display: flex; flex-direction: column; align-items: center; gap: .25rem; padding: 0 .3rem; border: 0; background: transparent; font: inherit; text-align: center; cursor: pointer; }
.node { width: 22px; height: 22px; border-radius: 50%; background: #fff; border: 2px solid #cfcfcf; display: grid; place-items: center; font-size: .6rem; color: #fff; transition: background .2s, border-color .2s, transform .2s cubic-bezier(.16, 1, .3, 1); }
.step.past .node { background: #F47A20; border-color: #F47A20; }
.step.on .node { background: #F47A20; border-color: #F47A20; transform: scale(1.25); box-shadow: 0 0 0 4px #fde2cc; }
.step.locked { cursor: not-allowed; }
.step.locked .node { background: #f1f1f1; color: #8a8a8a; }
.step-label { font-size: .82rem; font-weight: 600; }
.step.on .step-label { color: #c85d0a; }
.step-hint { font-size: .7rem; color: #6b6b6b; line-height: 1.3; }
.step.locked .step-label, .step.locked .step-hint { opacity: .65; }

.checks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: .4rem; font-size: .83rem; }
.checks li { display: flex; gap: .5rem; align-items: baseline; }
.checks .ok { color: #1e7e34; } .checks .bad { color: #b3261e; } .checks .warn { color: #8f5600; }

.sim { display: flex; flex-direction: column; gap: .5rem; }
.sim-meta { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; font-size: .8rem; }
.draft { white-space: pre-wrap; background: #f7f7f9; border: 1px solid #ececf0; padding: .7rem .8rem; border-radius: 8px; margin: 0; font-family: inherit; font-size: .83rem; line-height: 1.5; }
.attach { display: inline-flex; align-items: center; gap: .3rem; font-size: .75rem; padding: .12rem .55rem; border-radius: 999px; background: #fff4e0; color: #8f5600; }

/* informações */
.sig-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 1rem; align-items: start; }
.mail { border: 1px solid #e3e3e8; border-radius: 10px; overflow: hidden; background: #fff; }
.mail-bar { padding: .35rem .8rem; font-size: .7rem; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; color: #6b6b6b; background: #f7f7f9; border-bottom: 1px solid #e3e3e8; }
.mail-body { padding: .8rem; display: flex; flex-direction: column; gap: .5rem; align-items: flex-start; font-size: .83rem; }
.mail-body p { margin: 0; }
.ghost { color: #8a8a8a; }
.sig { margin: .3rem 0 0; font: inherit; white-space: pre-wrap; overflow-wrap: anywhere; color: #1a1a1a; }
.rec { display: flex; align-items: center; gap: .7rem; padding: .5rem .7rem; border: 1px solid #ececf0; border-radius: 8px; }
.rec > i { color: #6b6b6b; }
.rec-info { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.rec-name { font-size: .85rem; font-weight: 500; overflow-wrap: anywhere; }
.rec-sub { font-size: .72rem; color: #6b6b6b; }
.add { display: flex; flex-direction: column; gap: .5rem; align-items: flex-start; }
.add :deep(.p-inputtext), .add :deep(.p-textarea) { width: 100%; }

/* barra de salvar */
.savebar { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: .5rem; padding: .7rem 1.4rem; background: #fff; border-top: 1px solid #e0e0e0; }
.savebar.dirty { background: #fffaf4; border-top-color: #f9c79c; }
.sb-text { margin-right: auto; font-size: .82rem; color: #555; display: inline-flex; gap: .4rem; align-items: center; }
.sb-blockers { flex-basis: 100%; margin: 0; padding-left: 1.1rem; font-size: .78rem; color: #b3261e; }
.error-text { color: #b3261e; }

@media (max-width: 900px) {
  .ag-body { grid-template-columns: 1fr; }
  .ag-body.has-selection .roster { display: none; }
  .ag-body:not(.has-selection) .editor { display: none; }
  .back { display: inline-flex; }
  .ed-head { padding: .8rem 1rem .5rem; }
  .areas { padding: .3rem 1rem .6rem; }
  .scroll { padding: 0 1rem 1rem; }
  .savebar { padding: .6rem 1rem; }
  .step-hint { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .rail-fill, .node, .chip, .row, .area { transition: none; }
  .dot.unknown { animation: none; }
}
</style>
