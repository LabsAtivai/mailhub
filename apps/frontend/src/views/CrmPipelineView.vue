<template>
  <div class="crm-pipeline" v-if="crm.currentPipeline">
    <header class="crm-header">
      <Button icon="pi pi-arrow-left" text rounded @click="router.push('/crm')" v-tooltip="'Pipelines'" />
      <h1>{{ crm.currentPipeline.name }}</h1>
      <Tag :value="`${crm.currentPipeline.boxCount} caixas`" severity="secondary" />
      <Tag v-if="crm.currentPipeline.myRole !== 'viewer'" :value="roleLabel" />
      <Button icon="pi pi-plus" label="Nova etapa" text @click="showNewStage = true" v-if="crm.currentPipeline.myRole !== 'viewer'" />
      <Button icon="pi pi-download" label="Exportar" text @click="crm.exportCsv(pipelineId)" />
      <Button icon="pi pi-upload" label="Importar CSV" text v-if="crm.currentPipeline.myRole !== 'viewer'" @click="fileInput?.click()" />
      <input ref="fileInput" type="file" accept=".csv" hidden @change="onFileSelected" />
      <Button :icon="viewMode === 'list' ? 'pi pi-table' : 'pi pi-th-large'"
        :label="viewMode === 'list' ? 'Lista' : 'Kanban'" text
        v-tooltip="'Trocar visualização'" @click="viewMode = viewMode === 'list' ? 'kanban' : 'list'" />
    </header>

    <!-- filtro e ordenação (RF11) — aplicado a todas as etapas visíveis -->
    <div class="filter-bar">
      <InputText v-model="searchQ" placeholder="Buscar por nome ou anotações..." @keydown.enter="applyFilter" style="flex:1;min-width:200px" />
      <Select v-model="sortBy" :options="sortOptions" optionLabel="label" optionValue="value" @update:modelValue="applyFilter" />
      <Button :icon="sortDir === 'asc' ? 'pi pi-sort-amount-up' : 'pi pi-sort-amount-down'" text
        v-tooltip="sortDir === 'asc' ? 'Crescente' : 'Decrescente'" @click="toggleSortDir" />
      <Button label="Buscar" size="small" @click="applyFilter" />
    </div>

    <!-- barra de ação em lote: só aparece com alguma caixa selecionada -->
    <div class="batch-bar" v-if="selectedIds.size > 0">
      <span>{{ selectedIds.size }} selecionada{{ selectedIds.size === 1 ? '' : 's' }}</span>
      <Select v-model="batchStageId" :options="crm.currentPipeline.stages" optionLabel="name" optionValue="id"
        placeholder="Mover para etapa..." style="min-width:200px" />
      <Button label="Mover" size="small" :disabled="!batchStageId" :loading="batchLoading" @click="applyBatchStage" />
      <MultiSelect v-model="batchAssigneeIds" :options="crm.users" optionLabel="name" optionValue="id"
        display="chip" placeholder="Atribuir a..." style="min-width:220px" />
      <Button label="Atribuir" size="small" :disabled="!batchAssigneeIds.length" :loading="batchLoading" @click="applyBatchAssignees" />
      <Button label="Cancelar seleção" text size="small" @click="clearSelection" />
    </div>

    <!-- faixa de etapas (só faz sentido na lista — no Kanban todas aparecem lado a lado) -->
    <div class="stage-strip" v-if="viewMode === 'list'">
      <button v-for="s in crm.currentPipeline.stages" :key="s.id"
        class="stage-chip" :class="{ bucket: s.kind === 'bucket', active: s.id === focusedStageId }"
        :style="{ borderColor: s.color }" @click="focusStage(s.id)">
        <span class="stage-chip-name">{{ s.name }}</span>
        <span class="stage-chip-count">{{ s.boxCount }}</span>
      </button>
    </div>

    <!-- Kanban: todas as etapas lado a lado, arrastar e soltar nativo (sem
         biblioteca) pra mover um box de etapa. -->
    <div class="kanban-board" v-if="viewMode === 'kanban'">
      <div v-for="s in crm.currentPipeline.stages" :key="s.id" class="kanban-col"
        @dragover.prevent @drop="onKanbanDrop($event, s.id)">
        <div class="kanban-col-header">
          <span class="stage-dot" :style="{ background: s.color }"></span>
          <span class="stage-group-name">{{ s.name }}</span>
          <span class="stage-group-count">{{ s.boxCount }}</span>
        </div>
        <div class="kanban-cards">
          <div v-for="box in crm.stageList(s.id).items" :key="box.id" class="kanban-card"
            :draggable="crm.currentPipeline.myRole !== 'viewer'"
            @dragstart="onKanbanDragStart($event, box.id)"
            @click="router.push(`/crm/${pipelineId}/box/${box.id}`)">
            <div class="kanban-card-name">{{ box.name }}</div>
            <div class="kanban-card-meta">
              <span v-for="a in box.assignees" :key="a.userId" class="assignee-chip">{{ a.user.name || a.user.email }}</span>
              <span class="kanban-card-activity">
                <i class="pi pi-comments" /> {{ box._count.activities }}
                <template v-if="box._count.emailLinks"><i class="pi pi-envelope" /> {{ box._count.emailLinks }}</template>
              </span>
            </div>
          </div>
          <Button v-if="crm.stageList(s.id).nextCursor" label="Carregar mais" text size="small"
            :loading="crm.stageList(s.id).loading" @click="crm.fetchBoxes(pipelineId, s.id, currentFetchOpts())" />
        </div>
        <div class="add-box-row" v-if="crm.currentPipeline.myRole !== 'viewer'">
          <InputText v-model="newBoxName[s.id]" placeholder="Adicionar caixa" @keydown.enter="submitNewBox(s.id)" fluid />
        </div>
      </div>
    </div>

    <div class="stage-groups" v-else>
      <div v-for="s in visibleStages" :key="s.id" class="stage-group">
        <div class="stage-group-header">
          <span class="stage-dot" :style="{ background: s.color }"></span>
          <span class="stage-group-name">{{ s.name }}</span>
          <span class="stage-group-count">{{ s.boxCount }}</span>
          <Button v-if="crm.currentPipeline.myRole !== 'viewer'" icon="pi pi-trash" text rounded size="small"
            severity="danger" v-tooltip="'Excluir etapa'" @click="confirmDeleteStage(s)" />
        </div>

        <div class="box-grid-row box-grid-header">
          <span class="select-col" v-if="crm.currentPipeline.myRole !== 'viewer'">
            <Checkbox :modelValue="allSelectedIn(s.id)" binary @update:modelValue="v => toggleSelectStage(s.id, v)" />
          </span>
          <span v-else class="select-col"></span>
          <span>Nome</span>
          <span>Responsáveis</span>
          <span>Anotações</span>
          <span>Atividade</span>
          <span>E-mails</span>
        </div>

        <!-- Virtualiza só quando compensa (grupos grandes, ex. um pipeline
             migrado do Streak com milhares de boxes) — abaixo disso, fica
             no fluxo normal da página (sem altura fixa/scroll próprio). -->
        <VirtualScroller :items="crm.stageList(s.id).items" :itemSize="37"
          :disabled="crm.stageList(s.id).items.length <= 30"
          :style="crm.stageList(s.id).items.length > 30 ? 'height:420px' : undefined" class="box-scroller">
          <template #item="{ item: box }">
            <div class="box-grid-row box-row" @click="router.push(`/crm/${pipelineId}/box/${box.id}`)">
              <span class="select-col" v-if="crm.currentPipeline.myRole !== 'viewer'" @click.stop>
                <Checkbox :modelValue="selectedIds.has(box.id)" binary @update:modelValue="v => toggleSelect(box.id, v)" />
              </span>
              <span v-else class="select-col"></span>
              <span class="cell-ellipsis">{{ box.name }}</span>
              <span class="cell-ellipsis">
                <span v-for="a in box.assignees" :key="a.userId" class="assignee-chip">{{ a.user.name || a.user.email }}</span>
              </span>
              <span class="notes-preview cell-ellipsis">{{ box.notes ? box.notes.slice(0, 60) : '—' }}</span>
              <span><i class="pi pi-comments" /> {{ box._count.activities }}</span>
              <span class="email-col" v-tooltip="box._count.emailLinks ? `${box._count.emailLinks} e-mail(s), último em ${lastEmailLabel(box)}` : 'nenhum e-mail vinculado'">
                <i class="pi pi-envelope" /> {{ box._count.emailLinks }}<template v-if="box._count.emailLinks"> · {{ lastEmailLabel(box) }}</template>
              </span>
            </div>
          </template>
        </VirtualScroller>

        <div class="add-box-row" v-if="crm.currentPipeline.myRole !== 'viewer'">
          <InputText v-model="newBoxName[s.id]" placeholder="Adicionar caixa"
            @keydown.enter="submitNewBox(s.id)" />
        </div>

        <div class="load-more-row" v-if="crm.stageList(s.id).nextCursor">
          <Button label="Carregar mais" text size="small" :loading="crm.stageList(s.id).loading"
            @click="crm.fetchBoxes(pipelineId, s.id, currentFetchOpts())" />
        </div>
      </div>
    </div>

    <Dialog v-model:visible="showNewStage" header="Nova etapa" modal style="width:380px">
      <div class="field">
        <label>Nome</label>
        <InputText v-model="newStageName" fluid @keydown.enter="submitNewStage" />
      </div>
      <Message v-if="stageError" severity="error" :closable="false">{{ stageError }}</Message>
      <template #footer>
        <Button label="Cancelar" text @click="showNewStage = false" />
        <Button label="Criar" @click="submitNewStage" />
      </template>
    </Dialog>

    <Dialog v-model:visible="showImportPreview" header="Importar CSV" modal style="width:460px">
      <div v-if="importPreview">
        <p>{{ importPreview.totalRows }} linha(s) lidas do arquivo.</p>
        <p><strong>{{ importPreview.toCreate }}</strong> caixa(s) nova(s) seriam criadas.</p>
        <p v-if="importPreview.toSkip"><strong>{{ importPreview.toSkip }}</strong> já importada(s) antes — não serão duplicadas.</p>
        <p v-if="importPreview.rejectedCount" class="import-rejected">
          {{ importPreview.rejectedCount }} linha(s) rejeitada(s), por exemplo:
          <span v-for="r in importPreview.rejected.slice(0, 5)" :key="r.line">linha {{ r.line }}: {{ r.reason }}; </span>
        </p>
      </div>
      <template #footer>
        <Button label="Cancelar" text @click="cancelImport" />
        <Button label="Confirmar importação" :loading="importing" @click="confirmImport" />
      </template>
    </Dialog>

    <ConfirmDialog group="crm-stage" />
  </div>
  <div v-else class="loading-state">
    <ProgressSpinner style="width:40px;height:40px" />
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import Tag from 'primevue/tag'
import Select from 'primevue/select'
import MultiSelect from 'primevue/multiselect'
import Checkbox from 'primevue/checkbox'
import VirtualScroller from 'primevue/virtualscroller'
import ProgressSpinner from 'primevue/progressspinner'
import ConfirmDialog from 'primevue/confirmdialog'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { useCrmStore, type CrmStage, type CrmBoxSummary } from '../stores/crm'
import { extractError } from '../services/errorMessage'

// RF24: coluna calculada de e-mail, direto do que já vem no box
// (emailLinks ordenado desc + _count.emailLinks), sem endpoint próprio.
function lastEmailLabel(box: CrmBoxSummary) {
  const d = box.emailLinks?.[0]?.date
  return d ? new Date(d).toLocaleDateString('pt-BR') : '—'
}

const route = useRoute()
const router = useRouter()
const crm = useCrmStore()
const confirm = useConfirm()
const toast = useToast()

const pipelineId = computed(() => route.params.pipelineId as string)
const focusedStageId = ref<string | null>(null)
const viewMode = ref<'list' | 'kanban'>('list')
let draggedBoxId: string | null = null

function onKanbanDragStart(e: DragEvent, boxId: string) {
  draggedBoxId = boxId
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}

async function onKanbanDrop(_e: DragEvent, targetStageId: string) {
  const boxId = draggedBoxId
  draggedBoxId = null
  if (!boxId) return
  const box = (crm.currentPipeline?.stages ?? []).flatMap(s => crm.stageList(s.id).items).find(b => b.id === boxId)
  if (!box || box.stageId === targetStageId) return
  try {
    await crm.updateBox(boxId, { stageId: targetStageId })
  } catch (e) {
    toast.add({ severity: 'error', summary: 'Não foi possível mover a caixa', detail: extractError(e, 'Tente de novo'), life: 5000 })
  }
}
const showNewStage = ref(false)
const newStageName = ref('')
const stageError = ref('')
const newBoxName = reactive<Record<string, string>>({})
const fileInput = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const showImportPreview = ref(false)
const importing = ref(false)
const importPreview = ref<{ totalRows: number; toCreate: number; toSkip: number; rejected: { line: number; reason: string }[]; rejectedCount: number } | null>(null)

const selectedIds = reactive(new Set<string>())
const batchStageId = ref<string | null>(null)
const batchAssigneeIds = ref<string[]>([])
const batchLoading = ref(false)

const searchQ = ref('')
const sortBy = ref<'position' | 'name' | 'updatedAt' | 'createdAt'>('position')
const sortDir = ref<'asc' | 'desc'>('asc')
const sortOptions = [
  { label: 'Ordem do pipeline', value: 'position' },
  { label: 'Nome', value: 'name' },
  { label: 'Atualizado em', value: 'updatedAt' },
  { label: 'Criado em', value: 'createdAt' },
]

function currentFetchOpts() {
  return { q: searchQ.value.trim() || undefined, sortBy: sortBy.value, sortDir: sortDir.value }
}

function toggleSortDir() {
  sortDir.value = sortDir.value === 'asc' ? 'desc' : 'asc'
  applyFilter()
}

async function applyFilter() {
  for (const s of crm.currentPipeline?.stages ?? []) {
    await crm.fetchBoxes(pipelineId.value, s.id, { reset: true, ...currentFetchOpts() })
  }
}

// Sem etapa focada: mostra as primeiras com boxes ativos (ou todas, se poucas),
// pra não tentar paginar 10+ grupos de uma vez. Clicar numa etapa na faixa foca só ela.
const visibleStages = computed<CrmStage[]>(() => {
  const stages = crm.currentPipeline?.stages ?? []
  if (focusedStageId.value) return stages.filter(s => s.id === focusedStageId.value)
  return stages
})

function focusStage(id: string) {
  focusedStageId.value = focusedStageId.value === id ? null : id
}

async function loadAll() {
  clearSelection()
  searchQ.value = ''
  sortBy.value = 'position'
  sortDir.value = 'asc'
  await crm.fetchPipelineDetail(pipelineId.value)
  crm.joinPipeline(pipelineId.value)
  await crm.fetchUsers()
  for (const s of crm.currentPipeline?.stages ?? []) {
    await crm.fetchBoxes(pipelineId.value, s.id, { reset: true, ...currentFetchOpts() })
  }
}

function toggleSelect(boxId: string, checked: boolean) {
  if (checked) selectedIds.add(boxId)
  else selectedIds.delete(boxId)
}

function allSelectedIn(stageId: string): boolean {
  const items = crm.stageList(stageId).items
  return items.length > 0 && items.every(b => selectedIds.has(b.id))
}

function toggleSelectStage(stageId: string, checked: boolean) {
  for (const b of crm.stageList(stageId).items) {
    if (checked) selectedIds.add(b.id)
    else selectedIds.delete(b.id)
  }
}

function clearSelection() {
  selectedIds.clear()
  batchStageId.value = null
  batchAssigneeIds.value = []
}

// batchUpdateBoxes() já limpa o cache de boxes de todas as etapas (igual
// fetchPipelineDetail faz) — precisa recarregar depois, senão a lista some.
async function refreshLoadedStages() {
  for (const s of crm.currentPipeline?.stages ?? []) {
    await crm.fetchBoxes(pipelineId.value, s.id, { reset: true, ...currentFetchOpts() })
  }
}

async function applyBatchStage() {
  if (!batchStageId.value) return
  batchLoading.value = true
  try {
    await crm.batchUpdateBoxes(pipelineId.value, [...selectedIds], { stageId: batchStageId.value })
    await refreshLoadedStages()
    clearSelection()
  } catch (e) {
    toast.add({ severity: 'error', summary: 'Não foi possível mover as caixas', detail: extractError(e, 'Tente de novo'), life: 6000 })
  } finally {
    batchLoading.value = false
  }
}

async function applyBatchAssignees() {
  if (!batchAssigneeIds.value.length) return
  batchLoading.value = true
  try {
    await crm.batchUpdateBoxes(pipelineId.value, [...selectedIds], { assigneeIds: batchAssigneeIds.value })
    await refreshLoadedStages()
    clearSelection()
  } catch (e) {
    toast.add({ severity: 'error', summary: 'Não foi possível atribuir as caixas', detail: extractError(e, 'Tente de novo'), life: 6000 })
  } finally {
    batchLoading.value = false
  }
}

async function submitNewBox(stageId: string) {
  const name = (newBoxName[stageId] ?? '').trim()
  if (!name) return
  newBoxName[stageId] = ''
  try {
    await crm.createBox(pipelineId.value, stageId, name)
  } catch (e) {
    newBoxName[stageId] = name
    toast.add({ severity: 'error', summary: 'Não foi possível criar a caixa', detail: extractError(e, 'Tente de novo'), life: 5000 })
  }
}

async function submitNewStage() {
  if (!newStageName.value.trim()) { stageError.value = 'Nome obrigatório'; return }
  stageError.value = ''
  try {
    const stage = await crm.createStage(pipelineId.value, { name: newStageName.value.trim() })
    await crm.fetchBoxes(pipelineId.value, stage.id, { reset: true, ...currentFetchOpts() })
    newStageName.value = ''
    showNewStage.value = false
  } catch (e) {
    stageError.value = extractError(e, 'Erro ao criar etapa')
  }
}

function confirmDeleteStage(stage: CrmStage) {
  confirm.require({
    group: 'crm-stage',
    message: `Excluir a etapa "${stage.name}"? Só funciona se não houver caixas nela.`,
    header: 'Confirmar exclusão',
    icon: 'pi pi-trash',
    acceptClass: 'p-button-danger',
    acceptLabel: 'Excluir',
    rejectLabel: 'Cancelar',
    accept: async () => {
      try {
        await crm.deleteStage(pipelineId.value, stage.id)
      } catch (e) {
        // 409 (tem boxes) não muda nada no servidor — nada a recarregar aqui.
        // fetchPipelineDetail() limpa boxesByStage de TODAS as etapas (é
        // pensado pra troca de pipeline), então chamá-lo aqui sem recarregar
        // os boxes de novo deixava a lista inteira em branco até um F5.
        toast.add({ severity: 'error', summary: 'Não foi possível excluir a etapa', detail: extractError(e, 'Tente de novo'), life: 5000 })
      }
    },
  })
}

async function onFileSelected(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (fileInput.value) fileInput.value.value = ''
  if (!file) return
  selectedFile.value = file
  try {
    importPreview.value = await crm.previewImport(pipelineId.value, file)
    showImportPreview.value = true
  } catch (err) {
    toast.add({ severity: 'error', summary: 'Não foi possível ler o CSV', detail: extractError(err, 'Verifique o arquivo e tente de novo'), life: 6000 })
    selectedFile.value = null
  }
}

function cancelImport() {
  showImportPreview.value = false
  importPreview.value = null
  selectedFile.value = null
}

async function confirmImport() {
  if (!selectedFile.value) return
  importing.value = true
  try {
    await crm.commitImport(pipelineId.value, selectedFile.value)
    for (const s of crm.currentPipeline?.stages ?? []) await crm.fetchBoxes(pipelineId.value, s.id, { reset: true, ...currentFetchOpts() })
    cancelImport()
  } catch (e) {
    toast.add({ severity: 'error', summary: 'Não foi possível importar', detail: extractError(e, 'Tente de novo'), life: 6000 })
  } finally {
    importing.value = false
  }
}

const roleLabel = computed(() => {
  const r = crm.currentPipeline?.myRole
  return r === 'owner' ? 'Dono' : r === 'editor' ? 'Editor' : 'Leitura'
})

watch(pipelineId, loadAll)
onMounted(loadAll)
onUnmounted(() => crm.leavePipeline())
</script>

<style scoped>
.crm-pipeline { padding: 1.25rem 1.5rem; max-width: 1200px; margin: 0 auto; }
.crm-header { display: flex; align-items: center; gap: .6rem; margin-bottom: 1rem; }
.crm-header h1 { font-size: 1.2rem; margin: 0; flex: 1; }
.loading-state { display: flex; justify-content: center; padding: 3rem; }

.stage-strip { display: flex; gap: .5rem; overflow-x: auto; padding-bottom: .5rem; margin-bottom: 1rem; }
.stage-chip {
  display: flex; flex-direction: column; align-items: center; gap: .15rem;
  min-width: 90px; padding: .4rem .6rem; border-radius: 8px; border: 2px solid var(--p-surface-300);
  background: var(--p-surface-0); cursor: pointer; flex-shrink: 0;
}
.stage-chip.active { background: var(--p-surface-100); }
.stage-chip.bucket { opacity: .75; }
.stage-chip-name { font-size: .72rem; font-weight: 600; white-space: nowrap; }
.stage-chip-count { font-size: .9rem; font-weight: 700; }

.stage-groups { display: flex; flex-direction: column; gap: 1.25rem; }
.stage-group-header {
  display: flex; align-items: center; gap: .5rem; padding: .3rem .7rem;
  background: var(--p-surface-50); border-radius: 6px; margin-bottom: .4rem;
}
.stage-dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
.stage-group-name { font-weight: 600; }
.stage-group-count { color: var(--p-text-muted-color); font-size: .85rem; flex: 1; }

/* Lista como grid de divs (não <table>) — o VirtualScroller precisa
   posicionar cada linha livremente (translateY), o que não funciona com
   layout nativo de tabela (linhas/colunas calculadas pelo navegador). */
.box-grid-row {
  display: grid; grid-template-columns: 2rem 1fr 180px 220px 90px 120px;
  align-items: center; gap: .4rem; font-size: .85rem; padding: .4rem .5rem;
  border-bottom: 1px solid var(--p-surface-100);
}
.email-col { color: var(--p-text-muted-color); font-size: .78rem; white-space: nowrap; }
.box-grid-header {
  font-weight: 500; color: var(--p-text-muted-color); font-size: .72rem;
  border-bottom: 1px solid var(--p-surface-200); padding: .3rem .5rem;
}
.box-row { cursor: pointer; }
.box-row:hover { background: var(--p-surface-50); }
.cell-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.notes-preview { color: var(--p-text-muted-color); }
.assignee-chip {
  display: inline-block; background: var(--p-surface-100); border-radius: 10px;
  padding: .05rem .5rem; font-size: .72rem; margin-right: .25rem;
}
.box-scroller { overflow-y: auto; }

.kanban-board { display: flex; gap: .75rem; overflow-x: auto; padding-bottom: .5rem; align-items: flex-start; }
.kanban-col {
  flex: 0 0 260px; background: var(--p-surface-50); border-radius: 8px;
  padding: .5rem; display: flex; flex-direction: column; gap: .4rem; max-height: 70vh;
}
.kanban-col-header { display: flex; align-items: center; gap: .4rem; padding: 0 .2rem .3rem; }
.kanban-cards { display: flex; flex-direction: column; gap: .4rem; overflow-y: auto; }
.kanban-card {
  background: var(--p-surface-0); border: 1px solid var(--p-surface-200); border-radius: 6px;
  padding: .5rem .6rem; cursor: grab; font-size: .82rem;
}
.kanban-card:active { cursor: grabbing; }
.kanban-card-name { font-weight: 500; margin-bottom: .3rem; }
.kanban-card-meta { display: flex; align-items: center; flex-wrap: wrap; gap: .3rem; font-size: .72rem; color: var(--p-text-muted-color); }
.kanban-card-activity { margin-left: auto; }
.add-box-row { padding: .4rem .5rem; }
.load-more-row { padding: .3rem .5rem; }
.field { display: flex; flex-direction: column; gap: .35rem; margin-bottom: 1rem; }
.field label { font-size: .8rem; font-weight: 500; }
.import-rejected { font-size: .8rem; color: var(--p-text-muted-color); }

.filter-bar {
  display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; margin-bottom: .75rem;
}
.batch-bar {
  display: flex; align-items: center; gap: .6rem; flex-wrap: wrap;
  padding: .5rem .75rem; margin-bottom: .75rem; border-radius: 8px;
  background: var(--p-primary-50); border: 1px solid var(--p-primary-200);
  font-size: .85rem; font-weight: 500;
}
.select-col { width: 2rem; text-align: center; }
</style>
