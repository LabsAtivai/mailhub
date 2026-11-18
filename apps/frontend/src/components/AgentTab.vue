<template>
  <div class="agent">
    <div v-if="loading" class="loading"><Skeleton v-for="n in 4" :key="n" height="2.2rem" class="mb" /></div>
    <Message v-else-if="loadError" severity="error" :closable="false">{{ loadError }}</Message>

    <template v-else-if="profile">
      <Message v-if="!profile.envEnabled" severity="warn" :closable="false">
        O agente está desligado globalmente no servidor (AUTOREPLY_ENABLED). Nenhuma caixa responde até um administrador ligar.
      </Message>

      <!-- Configuração -->
      <section class="block">
        <h3>Configuração</h3>

        <div class="field">
          <label>Modo</label>
          <Select v-model="form.mode" :options="modes" option-label="label" option-value="value" fluid />
          <span class="hint">{{ modes.find(m => m.value === form.mode)?.hint }}</span>
        </div>

        <div v-if="form.mode === 'test'" class="field">
          <label>E-mail(s) de teste *</label>
          <InputText v-model="form.testRecipient" fluid placeholder="voce@empresa.com, outro@empresa.com" />
          <span class="hint">As respostas vão só para esses endereços (até 10, separados por vírgula), nunca para o lead.</span>
        </div>

        <div class="field">
          <label>Nome do cliente</label>
          <InputText v-model="form.clientName" fluid placeholder="Como a empresa aparece nas respostas" />
        </div>

        <div class="field">
          <label>Assinatura</label>
          <Textarea v-model="form.signature" rows="3" fluid auto-resize placeholder="Nome&#10;Cargo | Empresa" />
        </div>

        <div class="row">
          <div class="field w140">
            <label>Limite por dia</label>
            <InputNumber v-model="form.dailyLimit" :min="1" :max="500" show-buttons fluid />
          </div>
          <div class="field flex-1">
            <label>Conteúdo compartilhado com</label>
            <Select v-model="form.knowledgeAccountId" :options="ownerOptions" option-label="label" option-value="value" fluid />
          </div>
        </div>
        <span class="hint">
          Caixas do mesmo cliente usam a base e a apresentação de uma caixa dona. Em “Esta caixa” o conteúdo é próprio.
        </span>

        <Message v-if="saveError" severity="error" :closable="false">{{ saveError }}</Message>
        <ul v-if="blockers.length" class="issues blockers">
          <li v-for="b in blockers" :key="b.code + b.message">{{ b.message }}</li>
        </ul>
        <Message v-if="saved" severity="success" :closable="false">Configuração salva.</Message>

        <div class="actions">
          <Button label="Salvar agente" icon="pi pi-check" :loading="saving" :disabled="!dirty" @click="save" />
        </div>
      </section>

      <!-- Prontidão -->
      <section class="block">
        <h3>Prontidão para o modo ao vivo</h3>
        <p class="hint">
          <span class="badge" :class="profile.readiness.ok ? 'ok' : 'blocked'">
            {{ profile.readiness.ok ? 'Pronta' : `${profile.readiness.blockers.length} bloqueio(s)` }}
          </span>
          {{ profile.readiness.stats.drafts }} rascunhos · {{ profile.readiness.stats.testSent }} respostas de teste ·
          {{ profile.readiness.stats.chunks }} trechos na base
        </p>
        <ul v-if="profile.readiness.blockers.length" class="issues blockers">
          <li v-for="b in profile.readiness.blockers" :key="b.code + b.message">{{ b.message }}</li>
        </ul>
        <ul v-if="profile.readiness.warnings.length" class="issues warnings">
          <li v-for="w in profile.readiness.warnings" :key="w.code + w.message">{{ w.message }}</li>
        </ul>
      </section>

      <!-- Apresentação -->
      <section class="block">
        <h3>Apresentação anexada</h3>
        <p v-if="profile.content.shared" class="hint">Guardada na caixa dona: {{ profile.content.email }}</p>
        <div v-if="!profile.assets.length" class="empty">Nenhuma apresentação. O agente responde sem anexo.</div>
        <div v-for="a in profile.assets" :key="a.kind" class="item">
          <div class="item-info">
            <span class="item-name">{{ a.filename }}</span>
            <span class="item-sub">{{ a.kind }} · {{ formatSize(a.size) }}</span>
          </div>
          <Button icon="pi pi-trash" text rounded size="small" severity="danger" v-tooltip="'Remover'"
            :loading="busy === 'asset:' + a.kind" @click="removeAsset(a.kind)" />
        </div>
        <input ref="fileInput" type="file" accept="application/pdf" hidden @change="onFile" />
        <Button :label="hasPresentation ? 'Substituir PDF' : 'Enviar PDF'" icon="pi pi-upload" outlined size="small"
          :loading="busy === 'upload'" @click="fileInput?.click()" />
        <Message v-if="assetError" severity="error" :closable="false">{{ assetError }}</Message>
      </section>

      <!-- Base de conhecimento -->
      <section class="block">
        <h3>Base de conhecimento</h3>
        <p v-if="profile.content.shared" class="hint">Guardada na caixa dona: {{ profile.content.email }}</p>
        <div v-if="!profile.knowledge.length" class="empty">Base vazia. O agente não tem o que dizer sobre a empresa.</div>
        <div v-for="k in profile.knowledge" :key="k.source" class="item">
          <div class="item-info">
            <span class="item-name">{{ k.source }}</span>
            <span class="item-sub">{{ k.chunks }} trecho(s)</span>
          </div>
          <Button icon="pi pi-trash" text rounded size="small" severity="danger" v-tooltip="'Remover fonte'"
            :loading="busy === 'src:' + k.source" @click="removeSource(k.source)" />
        </div>

        <div class="add">
          <InputText v-model="doc.source" fluid placeholder="Nome da fonte (reenviar o mesmo nome substitui)" />
          <Textarea v-model="doc.text" rows="5" fluid auto-resize
            placeholder="Cole aqui o que o agente pode dizer ao lead: oferta, diferenciais, cases, o que nunca prometer..." />
          <Button label="Adicionar à base" icon="pi pi-plus" outlined size="small" :loading="busy === 'doc'"
            :disabled="!doc.source.trim() || !doc.text.trim()" @click="addDoc" />
        </div>
        <Message v-if="docError" severity="error" :closable="false">{{ docError }}</Message>
      </section>

      <!-- Simulação -->
      <section class="block">
        <h3>Testar o agente</h3>
        <p class="hint">Simula a chegada de um e-mail. Só funciona em sombra ou teste; nada é enviado a lead.</p>
        <InputText v-model="sim.fromEmail" fluid placeholder="lead@empresa.com" />
        <InputText v-model="sim.subject" fluid placeholder="Assunto" />
        <Textarea v-model="sim.body" rows="3" fluid auto-resize placeholder="Mensagem do lead" />
        <Button label="Simular" icon="pi pi-play" outlined size="small" :loading="busy === 'sim'"
          :disabled="!sim.fromEmail.trim() || !sim.subject.trim() || !sim.body.trim()" @click="simulate" />
        <Message v-if="simError" severity="error" :closable="false">{{ simError }}</Message>
        <div v-if="simResult" class="sim-result">
          <div><b>Status:</b> {{ simResult.status }}<template v-if="simResult.reason"> — {{ simResult.reason }}</template></div>
          <div v-if="simResult.sentTo"><b>Enviado para:</b> {{ simResult.sentTo }}</div>
          <div v-if="simResult.attachment"><b>Anexo:</b> {{ simResult.attachment }}</div>
          <pre v-if="simResult.draft" class="draft">{{ simResult.draft }}</pre>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, toRef } from 'vue'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Textarea from 'primevue/textarea'
import Select from 'primevue/select'
import Button from 'primevue/button'
import Message from 'primevue/message'
import Skeleton from 'primevue/skeleton'
import { useAgent, MODES as modes, formatSize } from '../composables/useAgent'

const props = defineProps<{ accountId: string | null; active: boolean }>()
const fileInput = ref<HTMLInputElement | null>(null)
const {
  profile, loading, loadError, form, saving, saved, saveError, blockers, busy, assetError, docError, doc, sim,
  simError, simResult, ownerOptions, hasPresentation, dirty, save, uploadPdf, removeAsset, addDoc, removeSource, simulate,
} = useAgent(toRef(props, 'accountId'), toRef(props, 'active'))

function onFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  uploadPdf(file)
}
</script>

<style scoped>
.agent { display: flex; flex-direction: column; gap: 1rem; }
.block { display: flex; flex-direction: column; gap: .6rem; padding-bottom: .9rem; border-bottom: 1px solid var(--p-content-border-color); }
.block:last-child { border-bottom: none; }
h3 { margin: 0; font-size: .9rem; font-weight: 600; }
.field { display: flex; flex-direction: column; gap: .35rem; }
.field label { font-size: .8rem; font-weight: 500; }
.row { display: flex; gap: .75rem; align-items: flex-end; }
.flex-1 { flex: 1; min-width: 0; }
.w140 { width: 140px; flex-shrink: 0; }
.hint { font-size: .75rem; color: var(--p-text-muted-color); margin: 0; }
.empty { font-size: .8rem; color: var(--p-text-muted-color); }
.actions { display: flex; justify-content: flex-end; }
.item { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.item-info { display: flex; flex-direction: column; min-width: 0; }
.item-name { font-size: .85rem; font-weight: 500; overflow-wrap: anywhere; }
.item-sub { font-size: .72rem; color: var(--p-text-muted-color); }
.add { display: flex; flex-direction: column; gap: .5rem; align-items: flex-start; }
.badge { display: inline-block; padding: 1px .5rem; border-radius: 999px; font-size: .72rem; font-weight: 600; margin-right: .4rem; }
.badge.ok { background: var(--p-green-100); color: var(--p-green-800); }
.badge.blocked { background: var(--p-red-100); color: var(--p-red-800); }
.issues { margin: 0; padding-left: 1.1rem; font-size: .78rem; }
.issues.blockers { color: var(--p-red-600); }
.issues.warnings { color: var(--p-orange-600); }
.sim-result { font-size: .82rem; display: flex; flex-direction: column; gap: .3rem; }
.draft { white-space: pre-wrap; background: var(--p-content-hover-background); padding: .6rem; border-radius: 6px; margin: 0; font-family: inherit; font-size: .82rem; }
.mb { margin-bottom: .5rem; }
</style>
