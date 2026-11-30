<template>
  <div class="crm-pipelines">
    <header class="crm-header">
      <Button icon="pi pi-arrow-left" text rounded @click="router.push('/')" v-tooltip="'Voltar ao e-mail'" />
      <h1>Pipelines</h1>
      <Button label="Novo pipeline" icon="pi pi-plus" @click="showCreate = true" />
    </header>

    <div v-if="crm.loadingPipelines" class="loading-grid">
      <Skeleton v-for="n in 4" :key="n" height="5.5rem" borderRadius="12px" />
    </div>

    <div v-else-if="loadError" class="empty-state">
      <i class="pi pi-exclamation-triangle" style="font-size:2rem;opacity:.3"></i>
      <span>{{ loadError }}</span>
      <Button label="Tentar de novo" text @click="load" />
    </div>

    <div v-else-if="crm.pipelines.length === 0" class="empty-state">
      <i class="pi pi-sitemap" style="font-size:2rem;opacity:.3"></i>
      <span>Nenhum pipeline ainda. Crie o primeiro.</span>
    </div>

    <div v-else class="pipeline-grid">
      <div v-for="p in crm.pipelines" :key="p.id" class="pipeline-card" @click="router.push(`/crm/${p.id}`)">
        <div class="pipeline-card-title">
          <i class="pi pi-sitemap"></i>
          <span>{{ p.name }}</span>
        </div>
        <div class="pipeline-card-meta">
          <span>{{ p.boxCount }} caixa{{ p.boxCount === 1 ? '' : 's' }}</span>
          <Tag :value="visibilityLabel(p.visibility)" severity="secondary" />
        </div>
        <div class="pipeline-card-owner">Dono: {{ p.owner?.name ?? p.owner?.email }}</div>
      </div>
    </div>

    <Dialog v-model:visible="showCreate" header="Novo pipeline" modal style="width:420px">
      <div class="field">
        <label>Nome</label>
        <InputText v-model="form.name" fluid maxlength="120" @keydown.enter="submit" />
      </div>
      <div class="field">
        <label>Acesso</label>
        <Select v-model="form.visibility" :options="visibilityOptions" optionLabel="label" optionValue="value" fluid />
      </div>
      <Message v-if="formError" severity="error" :closable="false">{{ formError }}</Message>
      <template #footer>
        <Button label="Cancelar" text @click="showCreate = false" />
        <Button label="Criar" icon="pi pi-plus" :loading="submitting" @click="submit" />
      </template>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Message from 'primevue/message'
import Skeleton from 'primevue/skeleton'
import Tag from 'primevue/tag'
import { useCrmStore } from '../stores/crm'
import { extractError } from '../services/errorMessage'

const router = useRouter()
const crm = useCrmStore()

const showCreate = ref(false)
const submitting = ref(false)
const formError = ref('')
const form = reactive({ name: '', visibility: 'team' })

const visibilityOptions = [
  { label: 'Time inteiro', value: 'team' },
  { label: 'Pessoas específicas', value: 'members' },
  { label: 'Privado (só eu)', value: 'private' },
]

function visibilityLabel(v: string) {
  return visibilityOptions.find(o => o.value === v)?.label ?? v
}

async function submit() {
  if (!form.name.trim()) { formError.value = 'Nome obrigatório'; return }
  formError.value = ''
  submitting.value = true
  try {
    const created = await crm.createPipeline(form.name.trim(), form.visibility)
    showCreate.value = false
    form.name = ''
    router.push(`/crm/${created.id}`)
  } catch (e) {
    formError.value = extractError(e, 'Erro ao criar pipeline')
  } finally {
    submitting.value = false
  }
}

const loadError = ref('')
async function load() {
  loadError.value = ''
  try {
    await crm.fetchPipelines()
  } catch (e) {
    loadError.value = extractError(e, 'Erro ao carregar os pipelines')
  }
}

onMounted(load)
</script>

<style scoped>
.crm-pipelines { padding: 1.5rem 2rem; max-width: 1100px; margin: 0 auto; }
.crm-header { display: flex; align-items: center; gap: .75rem; margin-bottom: 1.5rem; }
.crm-header h1 { flex: 1; font-size: 1.3rem; margin: 0; }
.loading-grid, .pipeline-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 1rem; }
.empty-state { display: flex; flex-direction: column; align-items: center; gap: .75rem; padding: 3rem; color: var(--p-text-muted-color); }
.pipeline-card {
  border: 1px solid var(--p-surface-200); border-radius: 12px; padding: 1rem 1.1rem;
  cursor: pointer; transition: border-color .15s, transform .1s; background: var(--p-surface-0);
}
.pipeline-card:hover { border-color: var(--p-primary-400); transform: translateY(-1px); }
.pipeline-card-title { display: flex; align-items: center; gap: .5rem; font-weight: 600; margin-bottom: .5rem; }
.pipeline-card-meta { display: flex; align-items: center; justify-content: space-between; font-size: .8rem; color: var(--p-text-muted-color); margin-bottom: .35rem; }
.pipeline-card-owner { font-size: .75rem; color: var(--p-text-muted-color); }
.field { display: flex; flex-direction: column; gap: .35rem; margin-bottom: 1rem; }
.field label { font-size: .8rem; font-weight: 500; }
</style>
