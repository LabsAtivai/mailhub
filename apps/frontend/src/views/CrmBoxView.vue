<template>
  <div class="crm-box" v-if="crm.currentBox">
    <header class="crm-header">
      <Button icon="pi pi-arrow-left" text rounded @click="router.push(`/crm/${pipelineId}`)" v-tooltip="'Voltar ao pipeline'" />
      <h1>{{ crm.currentBox.name }}</h1>
      <Button v-if="!readOnly" icon="pi pi-trash" text rounded severity="danger" v-tooltip="'Excluir caixa'" @click="confirmDelete" />
    </header>

    <div class="box-layout">
      <!-- esquerda: atividade -->
      <section class="activity-col">
        <div class="activity-composer" v-if="!readOnly">
          <Textarea v-model="newComment" rows="2" autoResize placeholder="Comentar... (@menciona por nome, por enquanto só texto)" fluid />
          <div class="composer-actions">
            <Button label="Tarefa" text size="small" @click="addActivity('task')" />
            <Button label="Ligação" text size="small" @click="addActivity('call_log')" />
            <Button label="Nota de reunião" text size="small" @click="addActivity('meeting_note')" />
            <Button label="Comentar" size="small" icon="pi pi-send" :disabled="!newComment.trim()" @click="addActivity('comment')" />
          </div>
        </div>

        <div class="activity-list">
          <div v-for="a in crm.activities" :key="a.id" class="activity-item">
            <div class="activity-head">
              <strong>{{ a.author?.name || a.author?.email || 'Sistema' }}</strong>
              <span class="activity-type">{{ activityLabel(a) }}</span>
              <span class="activity-time">{{ formatTime(a.createdAt) }}</span>
            </div>
            <p v-if="activityText(a)" class="activity-body">{{ activityText(a) }}</p>
          </div>
          <Button v-if="crm.activitiesNextCursor" label="Carregar mais" text size="small"
            @click="crm.fetchActivities(boxId)" />
        </div>
      </section>

      <!-- direita: propriedades -->
      <aside class="props-col">
        <div class="field">
          <label>Etapa</label>
          <Select :modelValue="crm.currentBox.stageId" :options="stageOptions" optionLabel="name" optionValue="id"
            fluid :disabled="readOnly" @update:modelValue="onStageChange" />
        </div>

        <div class="field">
          <label>Responsáveis</label>
          <MultiSelect :modelValue="assigneeIds" :options="crm.users" optionLabel="name" optionValue="id"
            fluid display="chip" :disabled="readOnly" @update:modelValue="onAssigneesChange" />
        </div>

        <div class="field">
          <label>Seguidores</label>
          <MultiSelect :modelValue="followerIds" :options="crm.users" optionLabel="name" optionValue="id"
            fluid display="chip" :disabled="readOnly" @update:modelValue="onFollowersChange" />
        </div>

        <div class="field" v-for="col in crm.currentPipeline?.columns ?? []" :key="col.id">
          <label>{{ col.name }}</label>
          <InputText v-if="col.type === 'text' || col.type === 'number'"
            :modelValue="fieldValue(col.id)" :disabled="readOnly"
            @update:modelValue="v => onFieldChange(col.id, v)" fluid />
          <DatePicker v-else-if="col.type === 'date'" :modelValue="fieldDate(col.id)" :disabled="readOnly"
            dateFormat="dd/mm/yy" fluid @update:modelValue="v => onFieldChange(col.id, v ? (v as Date).toISOString() : null)" />
          <Checkbox v-else-if="col.type === 'checkbox'" :modelValue="fieldBool(col.id)" binary :disabled="readOnly"
            @update:modelValue="v => onFieldChange(col.id, v)" />
          <Select v-else-if="col.type === 'dropdown' || col.type === 'tag'"
            :modelValue="fieldValue(col.id)" :options="col.config?.options ?? []" optionLabel="label" optionValue="id"
            showClear fluid :disabled="readOnly" @update:modelValue="v => onFieldChange(col.id, v)" />
          <InputText v-else :modelValue="fieldValue(col.id)" :disabled="readOnly" @update:modelValue="v => onFieldChange(col.id, v)" fluid />
        </div>

        <div class="field">
          <label>Boxes ligados</label>
          <ul class="file-list" v-if="crm.currentBox.linksFrom.length">
            <li v-for="l in crm.currentBox.linksFrom" :key="l.linkedBoxId" class="file-row">
              <i class="pi pi-link"></i>
              <RouterLink :to="`/crm/${l.linkedBox.pipelineId}/box/${l.linkedBox.id}`" class="file-name">{{ l.linkedBox.name }}</RouterLink>
              <Button v-if="!readOnly" icon="pi pi-times" text rounded size="small" severity="danger"
                v-tooltip="'Desligar'" @click="unlinkBox(l.linkedBoxId)" />
            </li>
          </ul>
          <span v-else class="file-empty">Nenhum</span>
          <Select v-if="!readOnly" :modelValue="null" :options="linkableBoxes" optionLabel="name" optionValue="id"
            filter fluid placeholder="Ligar a outro box..." :loading="loadingLinkable"
            @update:modelValue="addLinkedBox" @show="loadLinkableBoxes" />
        </div>

        <div class="field">
          <label>E-mails vinculados</label>
          <ul class="file-list" v-if="crm.currentBox.emailLinks.length">
            <li v-for="e in crm.currentBox.emailLinks" :key="e.id" class="file-row">
              <i class="pi pi-envelope"></i>
              <span class="file-name" v-tooltip="e.fromEmail ?? ''">{{ e.subject || '(sem assunto)' }}</span>
              <span class="file-size">{{ e.date ? new Date(e.date).toLocaleDateString('pt-BR') : '' }}</span>
              <Button v-if="!readOnly" icon="pi pi-times" text rounded size="small" severity="danger"
                v-tooltip="'Desvincular'" @click="removeEmailLink(e.id)" />
            </li>
          </ul>
          <span v-else class="file-empty">Nenhum e-mail vinculado</span>
        </div>

        <div class="field">
          <label>Anotações</label>
          <Textarea v-model="notesDraft" rows="6" autoResize fluid :disabled="readOnly" @blur="saveNotes" />
        </div>

        <div class="field">
          <label>Arquivos</label>
          <ul class="file-list" v-if="crm.currentBox.files.length">
            <li v-for="f in crm.currentBox.files" :key="f.id" class="file-row">
              <i class="pi pi-file"></i>
              <a href="#" class="file-name" @click.prevent="crm.downloadFile(f.id, f.filename)">{{ f.filename }}</a>
              <span class="file-size">{{ formatSize(f.size) }}</span>
              <Button v-if="!readOnly" icon="pi pi-trash" text rounded size="small" severity="danger"
                v-tooltip="'Excluir arquivo'" @click="removeFile(f.id)" />
            </li>
          </ul>
          <span v-else class="file-empty">Nenhum arquivo</span>
          <Button v-if="!readOnly" label="Anexar arquivo" icon="pi pi-paperclip" text size="small"
            :loading="uploadingFile" @click="fileInput?.click()" />
          <input ref="fileInput" type="file" hidden @change="onFileSelected" />
        </div>
      </aside>
    </div>

    <ConfirmDialog group="crm-box" />
  </div>
  <div v-else class="loading-state">
    <ProgressSpinner style="width:40px;height:40px" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import Select from 'primevue/select'
import MultiSelect from 'primevue/multiselect'
import DatePicker from 'primevue/datepicker'
import Checkbox from 'primevue/checkbox'
import ProgressSpinner from 'primevue/progressspinner'
import ConfirmDialog from 'primevue/confirmdialog'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { useCrmStore, type CrmActivity, type CrmBoxSummary } from '../stores/crm'
import { extractError } from '../services/errorMessage'

const route = useRoute()
const router = useRouter()
const crm = useCrmStore()
const confirm = useConfirm()
const toast = useToast()

// Conflito de versão (409, AT05) ou qualquer outra falha ao salvar: sem isso,
// a edição falhava em silêncio — o campo parecia salvo mas não tinha ido.
async function withErrorToast(action: () => Promise<unknown>, what: string) {
  try {
    await action()
  } catch (e) {
    toast.add({ severity: 'error', summary: `Não foi possível ${what}`, detail: extractError(e, 'Recarregue a página e tente de novo'), life: 6000 })
  }
}

const pipelineId = computed(() => route.params.pipelineId as string)
const boxId = computed(() => route.params.boxId as string)
const readOnly = computed(() => crm.currentPipeline?.myRole === 'viewer')

const notesDraft = ref('')
const newComment = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const uploadingFile = ref(false)
const linkableBoxes = ref<CrmBoxSummary[]>([])
const loadingLinkable = ref(false)

const stageOptions = computed(() => crm.currentPipeline?.stages ?? [])
const assigneeIds = computed(() => crm.currentBox?.assignees.map(a => a.userId) ?? [])
const followerIds = computed(() => crm.currentBox?.followers.map(f => f.userId) ?? [])

function fieldValue(columnId: string): string | null {
  const v = crm.currentBox?.fields?.[columnId]
  return v === undefined || v === null ? null : String(v)
}
function fieldBool(columnId: string): boolean {
  return !!crm.currentBox?.fields?.[columnId]
}
function fieldDate(columnId: string) {
  const v = fieldValue(columnId)
  return v ? new Date(v as string) : null
}

async function load() {
  if (!crm.currentPipeline || crm.currentPipeline.id !== pipelineId.value) {
    await crm.fetchPipelineDetail(pipelineId.value)
  }
  await crm.fetchUsers()
  await crm.fetchBox(boxId.value)
  notesDraft.value = crm.currentBox?.notes ?? ''
  await crm.fetchActivities(boxId.value, { reset: true })
}

async function saveNotes() {
  if (readOnly.value || notesDraft.value === crm.currentBox?.notes) return
  await withErrorToast(() => crm.updateBox(boxId.value, { notes: notesDraft.value }), 'salvar as anotações')
}

async function onStageChange(stageId: string) {
  await withErrorToast(() => crm.updateBox(boxId.value, { stageId }), 'mudar a etapa')
}

async function onAssigneesChange(ids: string[]) {
  await withErrorToast(() => crm.updateBox(boxId.value, { assigneeIds: ids }), 'atualizar os responsáveis')
}

async function onFollowersChange(ids: string[]) {
  await withErrorToast(() => crm.updateBox(boxId.value, { followers: ids.map(userId => ({ userId, level: 'full' })) }), 'atualizar os seguidores')
}

async function onFieldChange(columnId: string, value: unknown) {
  const fields = { ...(crm.currentBox?.fields ?? {}), [columnId]: value }
  await withErrorToast(() => crm.updateBox(boxId.value, { fields }), 'salvar o campo')
}

async function addActivity(type: string) {
  if (type === 'comment') {
    if (!newComment.value.trim()) return
    await withErrorToast(async () => {
      await crm.createActivity(boxId.value, 'comment', { text: newComment.value.trim() })
      newComment.value = ''
    }, 'comentar')
  } else {
    await withErrorToast(() => crm.createActivity(boxId.value, type, {}), 'registrar a atividade')
  }
}

function activityLabel(a: CrmActivity) {
  return { comment: 'comentou', task: 'tarefa', call_log: 'registrou ligação', meeting_note: 'nota de reunião', stage_change: 'mudou etapa', import: 'importado' }[a.type] ?? a.type
}
function activityText(a: CrmActivity) {
  if (a.type === 'comment') return a.content?.text as string
  if (a.type === 'stage_change') {
    const from = stageOptions.value.find(s => s.id === a.content?.from)?.name ?? '—'
    const to = stageOptions.value.find(s => s.id === a.content?.to)?.name ?? '—'
    return `${from} → ${to}`
  }
  return ''
}
function formatTime(iso: string) {
  return new Date(iso).toLocaleString('pt-BR')
}
function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

async function onFileSelected(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (fileInput.value) fileInput.value.value = ''
  if (!file) return
  uploadingFile.value = true
  await withErrorToast(() => crm.uploadFile(boxId.value, file), 'anexar o arquivo')
  uploadingFile.value = false
}

async function removeFile(fileId: string) {
  await withErrorToast(() => crm.deleteFile(boxId.value, fileId), 'excluir o arquivo')
}

async function loadLinkableBoxes() {
  if (linkableBoxes.value.length || !crm.currentBox) return
  loadingLinkable.value = true
  try {
    linkableBoxes.value = (await crm.listAllBoxes(pipelineId.value))
      .filter(b => b.id !== crm.currentBox!.id && !crm.currentBox!.linksFrom.some(l => l.linkedBoxId === b.id))
  } catch { linkableBoxes.value = [] }
  finally { loadingLinkable.value = false }
}

async function addLinkedBox(targetId: string | null) {
  if (!targetId || !crm.currentBox) return
  const ids = [...crm.currentBox.linksFrom.map(l => l.linkedBoxId), targetId]
  linkableBoxes.value = []
  await withErrorToast(() => crm.updateBox(boxId.value, { linkedBoxIds: ids }), 'ligar os boxes')
}

async function unlinkBox(targetId: string) {
  if (!crm.currentBox) return
  const ids = crm.currentBox.linksFrom.map(l => l.linkedBoxId).filter(id => id !== targetId)
  await withErrorToast(() => crm.updateBox(boxId.value, { linkedBoxIds: ids }), 'desligar os boxes')
}

async function removeEmailLink(linkId: string) {
  if (!crm.currentBox) return
  await withErrorToast(async () => {
    await crm.unlinkEmail(boxId.value, linkId)
    if (crm.currentBox) {
      crm.currentBox.emailLinks = crm.currentBox.emailLinks.filter(e => e.id !== linkId)
      crm.currentBox._count.emailLinks = Math.max(0, crm.currentBox._count.emailLinks - 1)
    }
  }, 'desvincular o e-mail')
}

function confirmDelete() {
  confirm.require({
    group: 'crm-box',
    message: 'Excluir esta caixa? Dá pra restaurar depois, escolhendo a etapa de novo.',
    header: 'Confirmar exclusão',
    icon: 'pi pi-trash',
    acceptClass: 'p-button-danger',
    acceptLabel: 'Excluir',
    rejectLabel: 'Cancelar',
    accept: async () => {
      await withErrorToast(async () => {
        await crm.deleteBox(boxId.value, pipelineId.value)
        router.push(`/crm/${pipelineId.value}`)
      }, 'excluir a caixa')
    },
  })
}

watch(boxId, load)
onMounted(load)
</script>

<style scoped>
.crm-box { padding: 1.25rem 1.5rem; max-width: 1200px; margin: 0 auto; }
.crm-header { display: flex; align-items: center; gap: .6rem; margin-bottom: 1rem; }
.crm-header h1 { font-size: 1.2rem; margin: 0; flex: 1; }
.loading-state { display: flex; justify-content: center; padding: 3rem; }

.box-layout { display: grid; grid-template-columns: 1fr 320px; gap: 1.5rem; align-items: start; }
@media (max-width: 860px) { .box-layout { grid-template-columns: 1fr; } }

.activity-composer { display: flex; flex-direction: column; gap: .5rem; margin-bottom: 1rem; }
.composer-actions { display: flex; gap: .4rem; justify-content: flex-end; flex-wrap: wrap; }
.activity-list { display: flex; flex-direction: column; gap: .6rem; }
.activity-item { border: 1px solid var(--p-surface-200); border-radius: 8px; padding: .5rem .7rem; }
.activity-head { display: flex; gap: .5rem; align-items: baseline; font-size: .8rem; }
.activity-type { color: var(--p-text-muted-color); }
.activity-time { margin-left: auto; color: var(--p-text-muted-color); font-size: .72rem; }
.activity-body { margin: .3rem 0 0; font-size: .85rem; white-space: pre-wrap; }

.props-col { display: flex; flex-direction: column; gap: .9rem; position: sticky; top: 1rem; }
.field { display: flex; flex-direction: column; gap: .3rem; }
.field label { font-size: .75rem; font-weight: 600; color: var(--p-text-muted-color); }

.file-list { list-style: none; margin: 0 0 .4rem; padding: 0; display: flex; flex-direction: column; gap: .2rem; }
.file-row { display: flex; align-items: center; gap: .4rem; font-size: .82rem; }
.file-name { color: var(--p-primary-color); text-decoration: none; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file-size { color: var(--p-text-muted-color); font-size: .72rem; flex-shrink: 0; }
.file-empty { color: var(--p-text-muted-color); font-size: .8rem; }
</style>
