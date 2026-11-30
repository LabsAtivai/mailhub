<template>
  <Dialog :visible="visible" @update:visible="$emit('update:visible', $event)"
    header="Adicionar ao pipeline" modal style="width:420px">

    <div v-if="linkedBoxes.length" class="linked-list">
      <span class="linked-label">Já vinculado a:</span>
      <RouterLink v-for="b in linkedBoxes" :key="b.boxId" :to="`/crm/${b.pipelineId}/box/${b.boxId}`" class="linked-chip">
        {{ b.boxName }}
      </RouterLink>
    </div>

    <div class="field">
      <label>Pipeline</label>
      <Select v-model="pipelineId" :options="crm.pipelines" optionLabel="name" optionValue="id" fluid
        @update:modelValue="onPipelineChange" />
    </div>

    <div class="field" v-if="stageOptions.length">
      <label>Etapa</label>
      <Select v-model="stageId" :options="stageOptions" optionLabel="name" optionValue="id" fluid />
    </div>

    <div class="field">
      <label>Nome do novo box</label>
      <InputText v-model="boxName" fluid maxlength="255" />
    </div>

    <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>

    <template #footer>
      <Button label="Cancelar" text @click="$emit('update:visible', false)" />
      <Button label="Criar e vincular" :loading="submitting" :disabled="!pipelineId || !boxName.trim()" @click="submit" />
    </template>
  </Dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { useCrmStore } from '../stores/crm'
import { extractError } from '../services/errorMessage'

const props = defineProps<{
  visible: boolean
  accountId: string
  messageId: string // id interno da mensagem
  rfcMessageId: string | null
  defaultName: string
}>()
const emit = defineEmits(['update:visible', 'linked'])

const crm = useCrmStore()
const pipelineId = ref<string | null>(null)
const stageId = ref<string | null>(null)
const stageOptions = ref<{ id: string; name: string }[]>([])
const boxName = ref('')
const submitting = ref(false)
const error = ref('')
const linkedBoxes = ref<{ boxId: string; pipelineId: string; boxName: string }[]>([])

async function onPipelineChange(id: string) {
  try {
    const detail = await crm.fetchPipelineDetail(id)
    stageOptions.value = detail.stages
    stageId.value = detail.stages[0]?.id ?? null
  } catch (e) {
    error.value = extractError(e, 'Erro ao carregar as etapas do pipeline')
    stageOptions.value = []
    stageId.value = null
  }
}

async function refreshLinked() {
  if (!props.rfcMessageId) { linkedBoxes.value = []; return }
  try { linkedBoxes.value = await crm.boxesForMessage(props.accountId, props.rfcMessageId) }
  catch { linkedBoxes.value = [] }
}

watch(() => props.visible, async (v) => {
  if (!v) return
  error.value = ''
  boxName.value = props.defaultName
  if (!crm.pipelines.length) await crm.fetchPipelines()
  await refreshLinked()
})

async function submit() {
  if (!pipelineId.value || !boxName.value.trim()) return
  submitting.value = true
  error.value = ''
  try {
    const box = await crm.createBox(pipelineId.value, stageId.value, boxName.value.trim())
    await crm.linkEmail(box.id, props.accountId, props.messageId)
    emit('linked', box)
    emit('update:visible', false)
  } catch (e) {
    error.value = extractError(e, 'Erro ao vincular e-mail')
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.field { display: flex; flex-direction: column; gap: .3rem; margin-bottom: .9rem; }
.field label { font-size: .8rem; font-weight: 500; }
.linked-list { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; margin-bottom: 1rem; font-size: .8rem; }
.linked-label { color: var(--p-text-muted-color); }
.linked-chip {
  background: var(--p-surface-100); border-radius: 10px; padding: .1rem .6rem;
  text-decoration: none; color: var(--p-primary-color);
}
</style>
