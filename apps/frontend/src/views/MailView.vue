<template>
  <div class="mail-layout">

    <!-- ── sidebar ──────────────────────────────────────────────────────── -->
    <aside class="sidebar">
      <div class="sidebar-header">
        <span class="logo"><span class="logo-ativa">ATIVA</span><span class="logo-ai">.ai</span></span>
        <Button icon="pi pi-sign-out" text rounded size="small"
          v-tooltip="'Sair'" @click="logout" />
      </div>

      <Button label="Compor" icon="pi pi-pencil" class="compose-btn" @click="openCompose(null)" />

      <div class="search-wrap">
        <span class="p-input-icon-left" style="width:100%">
          <i class="pi pi-search" style="position:absolute;left:.6rem;top:50%;transform:translateY(-50%);color:#888;font-size:.8rem" />
          <InputText v-model="searchInput" placeholder="Buscar..." style="width:100%;padding-left:2rem"
            @keydown.enter="doSearch" @input="onSearchInput" />
        </span>
      </div>

      <!-- caixa geral: INBOX de todas as contas numa lista só -->
      <ul class="folder-list unified-list">
        <li :class="{ active: mail.unifiedActive }" @click="selectUnifiedInbox">
          <i class="pi pi-inbox" style="font-size:.8rem;width:14px"></i>
          <span class="folder-name">Caixa Geral</span>
          <span v-if="unifiedUnreadCount > 0" class="unread-badge">{{ unifiedUnreadCount }}</span>
        </li>
      </ul>

      <Divider style="margin:.5rem 0" />

      <!-- accounts + folders -->
      <div v-for="acc in mail.accounts" :key="acc.id" class="account-section">
        <div class="account-header" @click="toggleAccount(acc.id)">
          <i class="pi pi-chevron-right expand-icon" :class="{ expanded: expandedAccounts.has(acc.id) }"></i>
          <span class="account-email" :title="acc.displayName || acc.emailAddress">{{ acc.displayName || acc.emailAddress }}</span>
          <span v-if="acc.syncState === 'SYNCING'" class="sync-badge">↻</span>
          <span v-else-if="acc.syncState === 'ERROR'" class="err-badge" :title="acc.lastError ?? ''">!</span>
          <button class="icon-btn" v-tooltip="'Editar conta'" @click.stop="openEditAccount(acc)">
            <i class="pi pi-cog" style="font-size:.65rem"></i>
          </button>
        </div>

        <div v-if="acc.syncState === 'SYNCING' && mail.syncProgress[acc.id]" class="sync-progress">
          <div class="sync-bar" :style="{ width: (mail.syncProgress[acc.id]?.progress ?? 0) + '%' }"></div>
          <span class="sync-label">{{ mail.syncProgress[acc.id]?.currentFolder ?? 'Sincronizando...' }}</span>
        </div>

        <ul v-show="expandedAccounts.has(acc.id)" class="folder-list">
          <li v-for="folder in mail.foldersByAccount[acc.id] ?? []" :key="folder.id"
            :class="{ active: folder.id === mail.selectedFolderId }"
            @click="mail.selectFolder(acc.id, folder.id); searchInput = ''; activeLabelId = null">
            <i :class="folderIcon(folder.specialUse)" style="font-size:.8rem;width:14px"></i>
            <span class="folder-name">{{ folder.name }}</span>
            <span v-if="folder.unreadCount > 0" class="unread-badge">{{ folder.unreadCount }}</span>
          </li>
        </ul>
      </div>

      <Divider style="margin:.5rem 0" />

      <div class="sidebar-section-title">
        <span>Etiquetas</span>
        <button class="icon-btn" v-tooltip="'Gerenciar etiquetas'" @click="showLabelManager = true">
          <i class="pi pi-cog"></i>
        </button>
      </div>

      <ul class="folder-list" v-if="labelStore.labels.length > 0">
        <li v-for="label in labelStore.labels" :key="label.id"
          :class="{ active: activeLabelId === label.id }"
          draggable="true"
          @dragstart="onLabelDragStart($event, label)"
          @dragend="onLabelDragEnd"
          @click="selectLabel(label.id)">
          <span class="label-dot-sm" :style="{ background: label.color }"></span>
          <span class="folder-name">{{ label.name }}</span>
          <span v-if="label.messageCount > 0" class="unread-badge" :style="{ background: label.color }">
            {{ label.messageCount }}
          </span>
        </li>
      </ul>
      <button v-else class="add-label-btn" @click="showLabelManager = true">
        + Nova etiqueta
      </button>

      <Divider style="margin:.5rem 0" />
      <button class="add-label-btn" @click="showAddAccount = true">+ Conta IMAP</button>

      <button class="add-label-btn admin-btn" @click="router.push('/negativacao')">
        <i class="pi pi-ban" style="font-size:.8rem"></i> Negativação
      </button>

      <button class="add-label-btn admin-btn" @click="router.push('/metricas')">
        <i class="pi pi-android" style="font-size:.8rem"></i> Métricas
      </button>

      <button class="add-label-btn admin-btn" @click="router.push('/agente')">
        <i class="pi pi-sliders-h" style="font-size:.8rem"></i> Agente
      </button>

      <button class="add-label-btn admin-btn" @click="router.push('/crm')">
        <i class="pi pi-sitemap" style="font-size:.8rem"></i> CRM
      </button>

      <button v-if="auth.isAdmin" class="add-label-btn admin-btn" @click="router.push('/admin')">
        <i class="pi pi-cog" style="font-size:.8rem"></i> Painel Admin
      </button>

      <div class="socket-status" :class="{ connected: mail.connected }">
        <i class="pi" :class="mail.connected ? 'pi-circle-fill' : 'pi-circle'" style="font-size:.6rem"></i>
        {{ mail.connected ? 'Tempo real' : 'Reconectando...' }}
      </div>
    </aside>

    <!-- ── message list ──────────────────────────────────────────────────── -->
    <section class="msg-list">
      <div class="msg-list-header" :class="{ 'has-selection': mail.selectedIds.size > 0 }">
        <div class="header-row1">
          <input type="checkbox" class="select-all-cb"
            :checked="allVisibleSelected" ref="selectAllRef"
            v-tooltip="'Selecionar todos'"
            @change="toggleSelectAll" />
          <template v-if="mail.selectedIds.size > 0">
            <span class="bulk-count">{{ mail.selectedIds.size }} selecionado(s)</span>
            <Button icon="pi pi-times" text rounded size="small"
              v-tooltip="'Limpar seleção'" @click="mail.clearSelection()" />
          </template>
          <template v-else>
            <span class="folder-title">{{ listTitle }}</span>
            <span class="msg-count">{{ displayMessages.length }}</span>
            <Button v-if="!searchInput && !activeLabelId && mail.selectedAccountId"
              :icon="isSelectedAccountSyncing ? 'pi pi-spinner pi-spin' : 'pi pi-refresh'"
              text rounded size="small" :disabled="isSelectedAccountSyncing"
              v-tooltip="'Atualizar'" @click="refreshSelectedAccount" />
          </template>
        </div>
        <div v-if="mail.selectedIds.size > 0" class="header-row2 bulk-actions">
          <Button icon="pi pi-eye" text rounded size="small"
            v-tooltip="'Marcar como lido'" @click="mail.bulkMarkRead([...mail.selectedIds], true)" />
          <Button icon="pi pi-eye-slash" text rounded size="small"
            v-tooltip="'Marcar como não lido'" @click="mail.bulkMarkRead([...mail.selectedIds], false)" />
          <Button v-if="isViewingSpam" icon="pi pi-inbox" text rounded size="small"
            v-tooltip="'Não é spam (mover para a Caixa de entrada)'" @click="onBulkNotSpam" />
          <Button icon="pi pi-trash" text rounded size="small" severity="danger"
            v-tooltip="'Excluir selecionados'" @click="onBulkDelete" />
          <select class="bulk-label-select" @change="onBulkLabelSelect($event)">
            <option value="">Aplicar etiqueta...</option>
            <option v-for="l in labelStore.labels" :key="l.id" :value="l.id">{{ l.name }}</option>
          </select>
        </div>
      </div>

      <div class="msg-items" @scroll="onListScroll">
        <template v-if="mail.loadingMessages && displayMessages.length === 0">
          <div v-for="n in 8" :key="n" class="msg-skeleton">
            <div class="sk-line w60"></div>
            <div class="sk-line w90"></div>
            <div class="sk-line w80"></div>
          </div>
        </template>

        <div v-else-if="displayMessages.length === 0 && !mail.loadingMessages" class="empty-list">
          <i class="pi pi-inbox"></i>
          <span>{{ searchInput ? 'Nenhum resultado' : 'Pasta vazia' }}</span>
        </div>

        <div v-for="msg in displayMessages" :key="msg.id"
          class="msg-item"
          :class="{ unread: !msg.isRead, selected: msg.id === mail.selectedMessage?.id, 'drop-target': dragOverMsgId === msg.id }"
          @dragover.prevent="onMsgDragOver($event, msg.id)"
          @dragleave="onMsgDragLeave(msg.id)"
          @drop.prevent="onMsgDrop($event, msg.id)"
          @click="mail.selectMessage(msg.id)">
          <input type="checkbox" class="msg-checkbox"
            :checked="mail.selectedIds.has(msg.id)"
            @click.stop
            @change="mail.toggleSelectMessage(msg.id)" />
          <div class="msg-content">
            <div class="msg-row1">
              <span class="msg-sender">{{ isViewingSentOrDrafts
                ? `Para: ${formatAddresses(msg.toJson) || '(sem destinatário)'}`
                : (msg.fromName || msg.fromEmail || '(sem remetente)') }}</span>
              <span class="msg-date">{{ formatDate(msg.date) }}</span>
            </div>
            <div class="msg-subject">{{ msg.subject || '(sem assunto)' }}</div>
            <div v-if="(mail.unifiedActive && accountLabelFor(msg)) || msg.inReplyTo || msg.isAnswered || msg.labels?.length" class="msg-badges">
              <span v-if="mail.unifiedActive && accountLabelFor(msg)" class="account-chip">
                <i class="pi pi-at"></i> {{ accountLabelFor(msg) }}
              </span>
              <span v-if="msg.inReplyTo" class="reply-chip">
                <i class="pi pi-reply"></i> Resposta
              </span>
              <span v-if="msg.isAnswered" class="answered-chip">
                <i class="pi pi-check"></i> Respondido
              </span>
              <span v-for="l in msg.labels" :key="l.id" class="msg-label-chip"
                :style="{ background: l.color + '22', borderColor: l.color, color: l.color }">
                {{ l.name }}
              </span>
            </div>
            <div class="msg-row3">
              <span class="msg-preview">{{ msg.preview || '' }}</span>
              <i v-if="msg.hasAttachments" class="pi pi-paperclip att-icon"></i>
              <i class="pi read-btn"
                :class="msg.isRead ? 'pi-envelope' : 'pi-envelope-open read-unread'"
                :title="msg.isRead ? 'Marcar como não lido' : 'Marcar como lido'"
                @click.stop="mail.toggleRead(msg.id, !msg.isRead)"></i>
              <i class="pi flag-btn"
                :class="msg.isFlagged ? 'pi-star-fill flagged' : 'pi-star'"
                @click.stop="mail.toggleFlag(msg.id, !msg.isFlagged)"></i>
            </div>
          </div>
        </div>

        <div v-if="mail.nextCursor && !searchInput && !activeLabelId && !mail.unifiedActive" class="load-more">
          <Button label="Carregar mais" text size="small"
            :loading="mail.loadingMessages" @click="mail.loadMessages(true)" />
        </div>

        <div v-if="mail.nextCursor && activeLabelId" class="load-more">
          <Button label="Carregar mais" text size="small"
            :loading="loadingMoreLabels" @click="loadMoreLabelMessages" />
        </div>

        <div v-if="mail.nextCursor && mail.unifiedActive" class="load-more">
          <Button label="Carregar mais" text size="small"
            :loading="mail.loadingMessages" @click="mail.loadMoreUnified" />
        </div>
      </div>
    </section>

    <!-- ── message viewer ────────────────────────────────────────────────── -->
    <section class="msg-viewer" v-if="mail.selectedMessage">
      <div class="viewer-header">
        <Button icon="pi pi-arrow-left" text rounded size="small" @click="mail.selectedMessage = null" />
        <div class="viewer-actions">
          <LabelPicker
            :message-id="mail.selectedMessage.id"
            :initial-labels="mail.selectedMessage.labels ?? []"
            @manage="showLabelManager = true"
            @change="onLabelPickerChange" />
          <Button icon="pi pi-reply" text size="small" label="Responder" @click="openCompose(mail.selectedMessage)" />
          <Button icon="pi pi-reply" text size="small" label="Resp. todos" @click="openReplyAll(mail.selectedMessage!)" v-tooltip="'Responder a todos'" />
          <Button icon="pi pi-forward" text size="small" label="Enc." @click="openForward(mail.selectedMessage)" />
          <Button icon="pi pi-sitemap" text size="small" label="Pipeline" @click="showLinkToCrm = true" v-tooltip="'Adicionar ao pipeline'" />
          <Button :icon="mail.selectedMessage.isFlagged ? 'pi-star-fill' : 'pi-star'"
            text rounded size="small"
            :class="{ 'star-active': mail.selectedMessage.isFlagged }"
            @click="mail.toggleFlag(mail.selectedMessage!.id, !mail.selectedMessage!.isFlagged)"
            v-tooltip="mail.selectedMessage.isFlagged ? 'Remover favorito' : 'Favoritar'">
            <i :class="['pi', mail.selectedMessage.isFlagged ? 'pi-star-fill' : 'pi-star']"></i>
          </Button>
          <Button text rounded size="small"
            @click="mail.toggleRead(mail.selectedMessage!.id, !mail.selectedMessage!.isRead)"
            v-tooltip="mail.selectedMessage.isRead ? 'Marcar como não lido' : 'Marcar como lido'">
            <i :class="['pi', mail.selectedMessage.isRead ? 'pi-envelope' : 'pi-envelope-open']"></i>
          </Button>
          <Button v-if="isViewingSpam" icon="pi pi-inbox" text size="small" label="Não é spam"
            @click="onNotSpam(mail.selectedMessage!.id)" v-tooltip="'Mover para a Caixa de entrada'" />
          <Button icon="pi pi-trash" text rounded size="small" severity="danger"
            @click="mail.deleteMessage(mail.selectedMessage!.id)" v-tooltip="'Lixeira'" />
        </div>
      </div>

      <div class="viewer-subject">
        <span v-if="mail.selectedMessage.inReplyTo" class="reply-chip reply-chip-viewer">
          <i class="pi pi-reply"></i> Resposta
        </span>
        <span v-if="mail.selectedMessage.isAnswered" class="answered-chip answered-chip-viewer">
          <i class="pi pi-check"></i> Respondido
        </span>
        {{ mail.selectedMessage.subject || '(sem assunto)' }}
      </div>

      <div class="viewer-meta">
        <div class="sender-avatar">{{ senderInitial }}</div>
        <div class="sender-info">
          <div class="sender-line">
            <b>{{ mail.selectedMessage.fromName || mail.selectedMessage.fromEmail }}</b>
            <span v-if="mail.selectedMessage.fromName" class="from-addr">&lt;{{ mail.selectedMessage.fromEmail }}&gt;</span>
          </div>
          <div class="viewer-to">Para: {{ formatAddresses(mail.selectedMessage.toJson) }}</div>
        </div>
        <span class="viewer-date">{{ formatDateFull(mail.selectedMessage.date) }}</span>
      </div>

      <!-- label chips -->
      <div v-if="(mail.selectedMessage.labels ?? []).length > 0" class="viewer-labels">
        <span v-for="l in mail.selectedMessage.labels" :key="l.id"
          class="label-chip"
          :style="{ background: l.color + '22', borderColor: l.color, color: l.color }">
          {{ l.name }}
        </span>
      </div>

      <Divider style="margin:.4rem 0" />

      <!-- attachments -->
      <div v-if="visibleAttachments.length > 0" class="attachments">
        <div v-for="att in visibleAttachments" :key="att.id" class="att-chip">
          <i class="pi pi-file" style="font-size:.75rem"></i>
          <span>{{ att.filename }}</span>
          <span class="att-size">{{ formatSize(att.size) }}</span>
          <Button icon="pi pi-download" text rounded size="small" @click="downloadAttachment(att)" />
        </div>
      </div>

      <!-- body -->
      <div v-if="mail.loadingMessage || mail.selectedMessage.bodyFetching" class="body-loading">
        <i class="pi pi-spin pi-spinner"></i> Carregando...
      </div>
      <div v-else class="viewer-body">
        <!-- remote images banner -->
        <div v-if="mail.selectedMessage.htmlBody && !showRemoteImages" class="images-banner">
          <i class="pi pi-image"></i>
          <span>Imagens externas bloqueadas para sua segurança.</span>
          <button class="show-images-btn" @click="showRemoteImages = true">Exibir imagens</button>
        </div>

        <iframe v-if="mail.selectedMessage.htmlBody"
          :srcdoc="styledBody"
          sandbox="allow-same-origin"
          class="html-frame"
          ref="frameRef"
          @load="resizeFrame" />
        <div v-else-if="mail.selectedMessage.textBody" class="text-body" v-html="renderTextBody(mail.selectedMessage.textBody)"></div>
        <div v-else class="no-body">Corpo não disponível.</div>
      </div>
    </section>

    <section class="viewer-empty" v-else>
      <i class="pi pi-envelope-open"></i>
      <p>Selecione uma mensagem</p>
    </section>

    <!-- dialogs -->
    <AddAccountDialog v-model:visible="showAddAccount" @added="mail.fetchAccounts()" />
    <EditAccountDialog v-model:visible="showEditAccount" :account="editingAccount" @saved="mail.fetchAccounts()" />
    <ComposeDialog v-model:visible="showCompose" :reply-to="replyTo" :forward-msg="forwardMsg" :reply-all="replyAllMode" @sent="showCompose = false" />
    <LabelManagerDialog v-model:visible="showLabelManager" @update:visible="onLabelManagerClose" />
    <LinkToCrmDialog v-if="mail.selectedMessage?.accountId" v-model:visible="showLinkToCrm"
      :account-id="mail.selectedMessage.accountId" :message-id="mail.selectedMessage.id"
      :rfc-message-id="mail.selectedMessage.messageId" :default-name="mail.selectedMessage.subject || '(sem assunto)'" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, nextTick, watch, watchEffect } from 'vue'
import Button from 'primevue/button'
import Divider from 'primevue/divider'
import InputText from 'primevue/inputtext'
import { sanitizeEmailHtml } from '../lib/sanitizeEmail'
import { useAuthStore } from '../stores/auth'
import { useMailStore, type MessageDetail, type MessageSummary, type Attachment } from '../stores/mail'
import { useLabelStore, type Label } from '../stores/labels'
import AddAccountDialog from '../components/AddAccountDialog.vue'
import EditAccountDialog from '../components/EditAccountDialog.vue'
import ComposeDialog from '../components/ComposeDialog.vue'
import LabelManagerDialog from '../components/LabelManagerDialog.vue'
import LinkToCrmDialog from '../components/LinkToCrmDialog.vue'
import LabelPicker from '../components/LabelPicker.vue'
import { api } from '../services/api'
import { useRouter } from 'vue-router'
import { useToast } from 'primevue/usetoast'

const auth = useAuthStore()
const mail = useMailStore()
const labelStore = useLabelStore()
const router = useRouter()
const toast = useToast()

const showAddAccount = ref(false)
const showEditAccount = ref(false)
const editingAccount = ref<import('../stores/mail').MailAccount | null>(null)
const showCompose = ref(false)
const showLabelManager = ref(false)
const showLinkToCrm = ref(false)
const replyTo = ref<MessageDetail | null>(null)
const forwardMsg = ref<MessageDetail | null>(null)
const replyAllMode = ref(false)
const frameRef = ref<HTMLIFrameElement | null>(null)
const showRemoteImages = ref(false)

watch(() => mail.selectedMessage?.id, () => {
  showRemoteImages.value = false
})
const searchInput = ref('')
const activeLabelId = ref<string | null>(null)
const expandedAccounts = ref(new Set<string>())
const draggingLabel = ref<Label | null>(null)
const dragOverMsgId = ref<string | null>(null)
const loadingMoreLabels = ref(false)

onMounted(async () => {
  await mail.fetchAccounts()
  await labelStore.fetchLabels()
  mail.accounts.forEach(acc => expandedAccounts.value.add(acc.id))
})

const EMAIL_BASE_CSS = `
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
    font-size: 14px; line-height: 1.6; color: #1a1a1a;
    word-wrap: break-word; overflow-wrap: break-word;
    -webkit-text-size-adjust: 100%;
  }
  body { padding: 4px 0; }
  img { max-width: 100%; height: auto; }
  table { max-width: 100%; }
  a { color: #1a73e8; text-decoration: none; }
  a:hover { text-decoration: underline; }
  blockquote {
    margin: 8px 0; padding: 4px 12px;
    border-left: 3px solid #dadce0; color: #5f6368;
  }
  pre, code {
    font-family: 'Cascadia Code', 'Fira Code', Consolas, monospace;
    font-size: 13px; background: #f8f9fa; border-radius: 4px;
  }
  pre { padding: 12px; overflow-x: auto; }
  code { padding: 2px 4px; }
  hr { border: none; border-top: 1px solid #e0e0e0; margin: 16px 0; }
  p { margin: 0 0 8px; }
  h1, h2, h3, h4, h5, h6 { margin: 16px 0 8px; line-height: 1.3; }
</style>`

const sanitizedBody = computed(() => {
  const html = mail.selectedMessage?.htmlBody
  if (!html) return ''
  return sanitizeEmailHtml(html, { blockRemoteImages: !showRemoteImages.value })
})

const styledBody = computed(() => {
  if (!sanitizedBody.value) return ''
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${EMAIL_BASE_CSS}</head><body>${sanitizedBody.value}</body></html>`
})

function renderTextBody(text: string): string {
  const escaped = text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const withLinks = escaped.replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
  )
  const withEmails = withLinks.replace(
    /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
    '<a href="mailto:$1">$1</a>'
  )
  return withEmails.replace(/\n/g, '<br>')
}

const displayMessages = computed(() =>
  searchInput.value ? mail.searchResults : mail.messages
)

// ── seleção em lote ─────────────────────────────────────────────────────────
const selectAllRef = ref<HTMLInputElement | null>(null)
const allVisibleSelected = computed(() =>
  displayMessages.value.length > 0 && displayMessages.value.every(m => mail.selectedIds.has(m.id))
)
const someVisibleSelected = computed(() =>
  displayMessages.value.some(m => mail.selectedIds.has(m.id))
)
watchEffect(() => {
  if (selectAllRef.value) {
    selectAllRef.value.indeterminate = someVisibleSelected.value && !allVisibleSelected.value
  }
})
function toggleSelectAll() {
  if (allVisibleSelected.value) mail.clearSelection()
  else mail.selectAllMessages(displayMessages.value.map(m => m.id))
}
async function onBulkLabelSelect(e: Event) {
  const labelId = (e.target as HTMLSelectElement).value
  ;(e.target as HTMLSelectElement).value = ''
  if (!labelId) return
  const ids = [...mail.selectedIds]
  const label = labelStore.labels.find(l => l.id === labelId)
  try {
    await Promise.all(ids.map(async id => {
      const updated = await labelStore.assignLabel(id, labelId)
      mail.messages = mail.messages.map(m => m.id === id ? { ...m, labels: updated } : m)
      mail.searchResults = mail.searchResults.map(m => m.id === id ? { ...m, labels: updated } : m)
    }))
    toast.add({ severity: 'success', summary: `"${label?.name ?? 'Etiqueta'}" aplicada a ${ids.length} mensagem(ns)`, life: 2500 })
  } catch {
    toast.add({ severity: 'error', summary: 'Erro ao aplicar etiqueta em lote', life: 3000 })
  }
}

const listTitle = computed(() => {
  if (searchInput.value) return `"${searchInput.value}"`
  if (mail.unifiedActive) return 'Caixa Geral'
  if (activeLabelId.value) {
    return labelStore.labels.find(l => l.id === activeLabelId.value)?.name ?? 'Etiqueta'
  }
  for (const folders of Object.values(mail.foldersByAccount)) {
    const f = folders.find(x => x.id === mail.selectedFolderId)
    if (f) return f.name
  }
  return 'Caixa de entrada'
})

// Soma o não-lido da INBOX de cada conta — mesmo critério de fallback
// (specialUse/path/nome) usado em todo o resto do app pra achar a INBOX.
const unifiedUnreadCount = computed(() => {
  let total = 0
  for (const folders of Object.values(mail.foldersByAccount)) {
    const inbox = folders.find(f => f.specialUse === '\\Inbox' || f.path === 'INBOX' || f.name.toLowerCase() === 'inbox')
    if (inbox) total += inbox.unreadCount
  }
  return total
})

// Mostra de qual conta a mensagem chegou, só faz sentido na Caixa Geral
// (fora dela já dá pra saber olhando qual conta/pasta está selecionada).
function accountLabelFor(msg: MessageSummary): string {
  if (!mail.unifiedActive || !msg.accountId) return ''
  const acc = mail.accounts.find(a => a.id === msg.accountId)
  return acc ? (acc.displayName || acc.emailAddress) : ''
}

// Em Enviados/Rascunhos o remetente é sempre a própria conta — mostrar quem
// mandou não ajuda em nada. Mostra o destinatário, como no Gmail.
const isViewingSentOrDrafts = computed(() => {
  for (const folders of Object.values(mail.foldersByAccount)) {
    const f = folders.find(x => x.id === mail.selectedFolderId)
    if (f) return f.specialUse === '\\Sent' || f.specialUse === '\\Drafts'
  }
  return false
})

// Pasta Spam/Junk: habilita "Não é spam". Servidores nem sempre anunciam \Junk,
// então cai no nome/caminho como fallback.
const SPAM_NAMES = new Set(['spam', 'junk', 'junk e-mail', 'junk email', 'inbox.spam', 'inbox.junk', '[gmail]/spam'])
// Devolve a conta dona da pasta Spam aberta: selectedAccountId fica null em
// busca/etiqueta/caixa unificada, então a conta vem da própria pasta.
const spamContext = computed<{ accountId: string } | null>(() => {
  for (const [accountId, folders] of Object.entries(mail.foldersByAccount)) {
    const f = folders.find(x => x.id === mail.selectedFolderId)
    if (f) {
      const isSpam = f.specialUse === '\\Junk'
        || SPAM_NAMES.has(f.path.toLowerCase())
        || SPAM_NAMES.has(f.name.toLowerCase())
      return isSpam ? { accountId } : null
    }
  }
  return null
})
const isViewingSpam = computed(() => spamContext.value !== null)

const visibleAttachments = computed(() =>
  (mail.selectedMessage?.attachments ?? []).filter(a => !a.isInline)
)

const isSelectedAccountSyncing = computed(() =>
  mail.accounts.find(a => a.id === mail.selectedAccountId)?.syncState === 'SYNCING'
)

async function refreshSelectedAccount() {
  if (!mail.selectedAccountId) return
  try {
    await mail.refreshAccount(mail.selectedAccountId)
  } catch (e: unknown) {
    const err = e as { response?: { status?: number; data?: { error?: string } } }
    if (err?.response?.status === 429) {
      toast.add({ severity: 'info', summary: err.response.data?.error ?? 'Aguarde um pouco antes de atualizar de novo', life: 2500 })
    } else {
      toast.add({ severity: 'error', summary: 'Erro ao atualizar', life: 2500 })
    }
  }
}

const senderInitial = computed(() => {
  const name = mail.selectedMessage?.fromName || mail.selectedMessage?.fromEmail || '?'
  return name.charAt(0).toUpperCase()
})

function openEditAccount(acc: import('../stores/mail').MailAccount) {
  editingAccount.value = acc
  showEditAccount.value = true
}

function toggleAccount(id: string) {
  if (expandedAccounts.value.has(id)) expandedAccounts.value.delete(id)
  else expandedAccounts.value.add(id)
  // trigger reactivity
  expandedAccounts.value = new Set(expandedAccounts.value)
}

function folderIcon(specialUse: string | null): string {
  const map: Record<string, string> = {
    '\\Inbox': 'pi pi-inbox', '\\Sent': 'pi pi-send',
    '\\Drafts': 'pi pi-file-edit', '\\Trash': 'pi pi-trash',
    '\\Junk': 'pi pi-ban', '\\Archive': 'pi pi-box', '\\Flagged': 'pi pi-star',
  }
  return map[specialUse || ''] || 'pi pi-folder'
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })
}

function formatDateFull(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

function formatAddresses(json: string): string {
  try {
    const parsed = JSON.parse(json) as Array<{ address?: string; name?: string }>
    return parsed.map(x => x.address || x.name || String(x)).join(', ')
  } catch { return json }
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)}KB`
  return `${(bytes / 1048576).toFixed(1)}MB`
}

function resizeFrame() {
  nextTick(() => {
    const iframe = frameRef.value
    if (!iframe?.contentDocument?.body) return
    const doc = iframe.contentDocument
    const h = Math.max(
      doc.body.scrollHeight,
      doc.documentElement.scrollHeight,
      doc.body.offsetHeight,
      200
    )
    iframe.style.height = h + 16 + 'px'

    const images = doc.querySelectorAll('img')
    if (images.length > 0) {
      let loaded = 0
      images.forEach(img => {
        if (img.complete) return
        img.addEventListener('load', () => {
          loaded++
          if (loaded >= images.length) {
            iframe.style.height = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight, 200) + 16 + 'px'
          }
        }, { once: true })
      })
    }
  })
}

function onListScroll(e: Event) {
  const el = e.target as HTMLElement
  if (el.scrollHeight - el.scrollTop - el.clientHeight > 100) return
  if (!mail.nextCursor || mail.loadingMessages || searchInput.value) return
  if (activeLabelId.value) {
    if (!loadingMoreLabels.value) loadMoreLabelMessages()
  } else if (mail.unifiedActive) {
    mail.loadMoreUnified()
  } else {
    mail.loadMessages(true)
  }
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
function onSearchInput() {
  clearTimeout(searchTimer)
  activeLabelId.value = null
  if (!searchInput.value) { mail.search(''); return }
  searchTimer = setTimeout(doSearch, 400)
}
function doSearch() { if (searchInput.value) mail.search(searchInput.value) }

async function selectUnifiedInbox() {
  activeLabelId.value = null
  searchInput.value = ''
  await mail.loadUnifiedInbox()
}

async function selectLabel(labelId: string | undefined | null) {
  if (!labelId || labelId === 'undefined') return
  activeLabelId.value = labelId
  searchInput.value = ''
  mail.selectedMessage = null
  try {
    const result = await labelStore.fetchLabelMessages(labelId)
    await mail.loadLabelMessages(labelId, result.items, result.nextCursor)
  } catch {
    toast.add({ severity: 'error', summary: 'Erro ao carregar mensagens da etiqueta', life: 3000 })
  }
}

async function onBulkDelete() {
  const { total, failed } = await mail.bulkDelete([...mail.selectedIds])
  if (failed > 0) {
    toast.add({
      severity: failed === total ? 'error' : 'warn',
      summary: failed === total ? 'Falha ao excluir mensagens' : 'Algumas mensagens não foram excluídas',
      detail: `${failed} de ${total} exclusões falharam`,
      life: 4000,
    })
  }
}

function spamTargetInboxId(): string | null {
  const accountId = spamContext.value?.accountId
  const inboxId = accountId ? mail.inboxFolderIdFor(accountId) : null
  if (!inboxId) {
    toast.add({ severity: 'error', summary: 'Caixa de entrada não encontrada nesta conta', life: 4000 })
  }
  return inboxId
}

async function onNotSpam(id: string) {
  const inboxId = spamTargetInboxId()
  if (!inboxId) return
  try {
    await mail.moveMessage(id, inboxId)
    toast.add({ severity: 'success', summary: 'Movida para a Caixa de entrada', life: 2500 })
  } catch {
    toast.add({ severity: 'error', summary: 'Falha ao mover mensagem', life: 4000 })
  }
}

async function onBulkNotSpam() {
  const inboxId = spamTargetInboxId()
  if (!inboxId) return
  const { total, failed } = await mail.bulkMove([...mail.selectedIds], inboxId)
  if (failed > 0) {
    toast.add({
      severity: failed === total ? 'error' : 'warn',
      summary: failed === total ? 'Falha ao mover mensagens' : 'Algumas mensagens não foram movidas',
      detail: `${failed} de ${total} movimentações falharam; elas continuam selecionadas para tentar de novo`,
      life: 4000,
    })
  } else {
    toast.add({ severity: 'success', summary: `${total} mensagem(ns) movida(s) para a Caixa de entrada`, life: 2500 })
  }
}

async function loadMoreLabelMessages() {
  if (!activeLabelId.value || !mail.nextCursor) return
  loadingMoreLabels.value = true
  try {
    const result = await labelStore.fetchLabelMessages(activeLabelId.value, mail.nextCursor)
    mail.messages = [...mail.messages, ...result.items]
    mail.nextCursor = result.nextCursor
  } finally {
    loadingMoreLabels.value = false
  }
}

function onLabelPickerChange(updatedLabels: Array<{ id: string; name: string; color: string }>) {
  if (!mail.selectedMessage) return
  const id = mail.selectedMessage.id
  mail.selectedMessage = { ...mail.selectedMessage, labels: updatedLabels }
  mail.messages = mail.messages.map(m => m.id === id ? { ...m, labels: updatedLabels } : m)
  mail.searchResults = mail.searchResults.map(m => m.id === id ? { ...m, labels: updatedLabels } : m)
}

function onLabelManagerClose(visible: boolean) {
  if (!visible) labelStore.fetchLabels()
}

// ── drag-and-drop: arrastar etiqueta para mensagem ──────────────────────
function onLabelDragStart(e: DragEvent, label: Label) {
  if (!label.id) { e.preventDefault(); return }
  draggingLabel.value = label
  e.dataTransfer!.effectAllowed = 'copy'
  e.dataTransfer!.setData('text/plain', label.id)
}

function onLabelDragEnd() {
  draggingLabel.value = null
  dragOverMsgId.value = null
}

function onMsgDragOver(e: DragEvent, msgId: string) {
  if (!draggingLabel.value) return
  e.dataTransfer!.dropEffect = 'copy'
  dragOverMsgId.value = msgId
}

function onMsgDragLeave(msgId: string) {
  if (dragOverMsgId.value === msgId) dragOverMsgId.value = null
}

async function onMsgDrop(_e: DragEvent, msgId: string) {
  dragOverMsgId.value = null
  const label = draggingLabel.value
  draggingLabel.value = null
  if (!label?.id || !msgId) return
  try {
    await labelStore.assignLabel(msgId, label.id)
    toast.add({ severity: 'success', summary: `"${label.name}" aplicada`, life: 2000 })
    if (mail.selectedMessage?.id === msgId) mail.refreshMessage(msgId)
  } catch {
    toast.add({ severity: 'error', summary: 'Erro ao aplicar etiqueta', life: 3000 })
  }
}

function openCompose(msg: MessageDetail | null) {
  replyTo.value = msg; forwardMsg.value = null; replyAllMode.value = false; showCompose.value = true
}
function openReplyAll(msg: MessageDetail) {
  replyTo.value = msg; forwardMsg.value = null; replyAllMode.value = true; showCompose.value = true
}
function openForward(msg: MessageDetail) {
  forwardMsg.value = msg; replyTo.value = null; replyAllMode.value = false; showCompose.value = true
}

function logout() {
  auth.logout()
  router.push('/login')
}

async function downloadAttachment(att: Attachment) {
  try {
    // 202 = ainda preparando (worker buscando no IMAP); qualquer outro 2xx
    // já vem com o arquivo de verdade no corpo. Checar pelo status em vez de
    // "o blob tem mais de 50 bytes" — isso classificava até a resposta JSON
    // de "preparando" como se fosse o arquivo.
    const response = await api.get(`/attachments/${att.id}/download`, { responseType: 'blob' })
    if (response.status === 202) {
      toast.add({ severity: 'info', summary: 'Download solicitado', detail: 'O anexo está sendo preparado. Tente novamente em instantes.', life: 4000 })
      return
    }
    const url = URL.createObjectURL(response.data)
    const a = document.createElement('a')
    a.href = url; a.download = att.filename; a.click()
    URL.revokeObjectURL(url)
  } catch {
    toast.add({ severity: 'error', summary: 'Erro ao baixar anexo', life: 3000 })
  }
}
</script>

<style scoped>
.mail-layout {
  display: grid;
  grid-template-columns: 228px minmax(260px, 320px) 1fr;
  height: 100vh; overflow: hidden; background: var(--p-surface-0);
}

/* ── sidebar ─────────────────────────────────────────────────────────────── */
.sidebar {
  display: flex; flex-direction: column; gap: .3rem;
  border-right: 1px solid var(--p-surface-200);
  padding: .6rem .5rem; overflow-y: auto; min-width: 0;
  background: var(--p-surface-50);
}
.sidebar-header { display: flex; align-items: center; justify-content: space-between; padding: .15rem .25rem; }
.logo { font-weight: 700; font-size: 1.1rem; letter-spacing: -.01em; }
.logo-ativa { color: #111111; }
.logo-ai { color: #F47A20; }
.compose-btn { width: 100%; justify-content: center; font-size: .85rem; margin-top: .1rem; }
.search-wrap { position: relative; margin: .1rem 0; }

.account-section { margin-top: .2rem; }
.account-header {
  display: flex; align-items: center; gap: .35rem; padding: .3rem .4rem;
  border-radius: 6px; cursor: pointer; font-size: .72rem; color: var(--p-text-muted-color);
  user-select: none;
}
.account-header:hover { background: var(--p-surface-100); }
.expand-icon { font-size: .6rem; transition: transform .15s; }
.expand-icon.expanded { transform: rotate(90deg); }
.account-email { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sync-badge { font-size: .7rem; color: var(--p-blue-500); animation: spin 1s linear infinite; }
.err-badge { font-size: .7rem; color: var(--p-red-500); font-weight: 700; cursor: help; }
@keyframes spin { to { transform: rotate(360deg); } }

.sync-progress { padding: 0 .4rem 2px; }
.sync-bar { height: 2px; background: var(--p-primary-color); border-radius: 1px; transition: width .4s; }
.sync-label { font-size: .62rem; color: var(--p-text-muted-color); display: block; margin-top: 1px; }

.folder-list { list-style: none; margin: 0; padding: 0; }
.folder-list li {
  display: flex; align-items: center; gap: .4rem;
  padding: .32rem .6rem; border-radius: 7px; cursor: pointer;
  font-size: .82rem; transition: background .1s; user-select: none;
}
.folder-list li:hover { background: var(--p-surface-100); }
.folder-list li.active { background: var(--p-primary-100); color: var(--p-primary-600); font-weight: 600; }
.folder-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.unread-badge {
  font-size: .65rem; font-weight: 700; min-width: 18px; height: 18px;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--p-primary-500); color: #fff; border-radius: 9px; padding: 0 5px;
}

.sidebar-section-title {
  display: flex; align-items: center; justify-content: space-between;
  padding: .15rem .4rem; font-size: .68rem; font-weight: 600;
  text-transform: uppercase; letter-spacing: .06em; color: var(--p-text-muted-color);
}
.label-dot-sm { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
.folder-list li[draggable="true"] { cursor: grab; }
.folder-list li[draggable="true"]:active { cursor: grabbing; }
.icon-btn {
  background: none; border: none; cursor: pointer; padding: 2px 4px;
  border-radius: 4px; color: var(--p-text-muted-color); font-size: .8rem;
}
.icon-btn:hover { background: var(--p-surface-200); }
.add-label-btn {
  background: none; border: none; cursor: pointer; text-align: left;
  padding: .3rem .6rem; font-size: .8rem; color: var(--p-primary-color);
  border-radius: 6px; width: 100%;
}
.add-label-btn:hover { background: var(--p-surface-100); }
.admin-btn { display: flex; align-items: center; gap: .4rem; color: var(--p-orange-600); }
.socket-status {
  margin-top: auto; display: flex; align-items: center; gap: .35rem;
  font-size: .68rem; color: var(--p-text-muted-color); padding: .4rem .5rem;
}
.socket-status.connected { color: #25D366; }

/* ── message list ─────────────────────────────────────────────────────────── */
.msg-list { display: flex; flex-direction: column; overflow: hidden; border-right: 1px solid var(--p-surface-200); }
.msg-list-header {
  display: flex; flex-direction: column; gap: .3rem;
  padding: .55rem .9rem; border-bottom: 1px solid var(--p-surface-200);
  flex-shrink: 0; min-height: 42px;
}
.header-row1 { display: flex; align-items: center; gap: .5rem; }
.header-row2 { display: flex; align-items: center; gap: .3rem; flex-wrap: wrap; }
.folder-title { font-weight: 600; font-size: .88rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.msg-count { font-size: .72rem; color: var(--p-text-muted-color); margin-left: .5rem; white-space: nowrap; }
.select-all-cb { flex-shrink: 0; cursor: pointer; width: 14px; height: 14px; accent-color: var(--p-primary-color); }
.bulk-count { font-size: .78rem; font-weight: 600; white-space: nowrap; flex: 1; }
.bulk-actions :deep(.p-button) { padding: .35rem; }
.bulk-label-select {
  font-size: .72rem; border: 1px solid var(--p-surface-300); border-radius: 6px;
  padding: .25rem .4rem; background: var(--p-surface-0); color: inherit;
}

.msg-items { flex: 1; overflow-y: auto; }
.empty-list {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: .5rem; height: 160px; color: var(--p-text-muted-color); font-size: .85rem;
}
.empty-list i { font-size: 1.8rem; opacity: .25; }

/* skeleton */
.msg-skeleton { padding: .65rem .9rem; border-bottom: 1px solid var(--p-surface-100); }
.sk-line { height: 10px; border-radius: 5px; background: var(--p-surface-200); margin-bottom: 6px; }
.sk-line.w60 { width: 60%; }
.sk-line.w90 { width: 90%; }
.sk-line.w80 { width: 80%; }

.msg-item {
  display: flex; align-items: flex-start; gap: .5rem;
  padding: .55rem .9rem; border-bottom: 1px solid var(--p-surface-100);
  cursor: pointer; transition: background .08s, box-shadow .15s;
}
.msg-checkbox { flex-shrink: 0; cursor: pointer; width: 14px; height: 14px; margin-top: .3rem; accent-color: var(--p-primary-color); }
.msg-content { flex: 1; min-width: 0; }
.msg-item:hover { background: var(--p-surface-50); }
.msg-item.selected { background: var(--p-primary-50); }
.msg-item.drop-target {
  background: var(--p-primary-50);
  box-shadow: inset 3px 0 0 var(--p-primary-color);
}
.msg-item.unread .msg-sender, .msg-item.unread .msg-subject { font-weight: 700; }
.msg-row1 { display: flex; align-items: baseline; justify-content: space-between; gap: .5rem; }
.msg-sender { font-size: .84rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.msg-date { font-size: .7rem; color: var(--p-text-muted-color); white-space: nowrap; }
.msg-subject { font-size: .79rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin: 1px 0; }
.msg-row3 { display: flex; align-items: center; gap: .4rem; }
.msg-preview { font-size: .74rem; color: var(--p-text-muted-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.att-icon { font-size: .72rem; color: var(--p-text-muted-color); }
.msg-badges { display: flex; flex-wrap: wrap; gap: .2rem; margin: 2px 0 1px; }
.msg-label-chip {
  font-size: .62rem; padding: .05rem .38rem; border-radius: 10px; border: 1px solid;
  white-space: nowrap; font-weight: 500; line-height: 1.5;
}
.reply-chip {
  display: inline-flex; align-items: center; gap: .2rem;
  font-size: .62rem; padding: .05rem .38rem; border-radius: 10px;
  border: 1px solid #16a34a; background: #f0fdf4; color: #16a34a;
  white-space: nowrap; font-weight: 600; line-height: 1.5;
}
.reply-chip i { font-size: .58rem; }
.reply-chip-viewer {
  font-size: .72rem; padding: .08rem .5rem; vertical-align: middle; margin-right: .4rem;
}
.answered-chip {
  display: inline-flex; align-items: center; gap: .2rem;
  font-size: .62rem; padding: .05rem .38rem; border-radius: 10px;
  border: 1px solid #2563eb; background: #eff6ff; color: #2563eb;
  white-space: nowrap; font-weight: 600; line-height: 1.5;
}
.answered-chip i { font-size: .58rem; }
.answered-chip-viewer {
  font-size: .72rem; padding: .08rem .5rem; vertical-align: middle; margin-right: .4rem;
}
.account-chip {
  display: inline-flex; align-items: center; gap: .2rem;
  font-size: .62rem; padding: .05rem .38rem; border-radius: 10px;
  border: 1px solid #F47A20; background: #FFF1E4; color: #C2570C;
  white-space: nowrap; font-weight: 600; line-height: 1.5;
}
.account-chip i { font-size: .58rem; }
.read-btn { font-size: .78rem; color: var(--p-text-muted-color); cursor: pointer; flex-shrink: 0; opacity: 0; transition: opacity .1s; }
.msg-item:hover .read-btn { opacity: 1; }
.read-btn.read-unread { color: #F47A20; opacity: 1; }
.flag-btn { font-size: .78rem; color: var(--p-text-muted-color); cursor: pointer; flex-shrink: 0; }
.flag-btn.flagged { color: #F59E0B; }
.load-more { padding: .6rem; text-align: center; }

/* ── viewer ──────────────────────────────────────────────────────────────── */
.msg-viewer { display: flex; flex-direction: column; overflow: hidden; min-width: 0; }
.viewer-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: .5rem; color: var(--p-text-muted-color);
}
.viewer-empty i { font-size: 2.5rem; opacity: .2; }
.viewer-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: .35rem .75rem; border-bottom: 1px solid var(--p-surface-200); flex-shrink: 0;
}
.viewer-actions { display: flex; align-items: center; gap: .1rem; }
.star-active i { color: #F59E0B; }
.viewer-subject { font-size: 1.15rem; font-weight: 600; padding: .65rem 1rem .35rem; flex-shrink: 0; line-height: 1.35; }
.viewer-meta {
  display: flex; align-items: flex-start; gap: .65rem;
  padding: .2rem 1rem .35rem; flex-shrink: 0;
}
.sender-avatar {
  width: 36px; height: 36px; border-radius: 50%; flex-shrink: 0;
  background: var(--p-primary-100); color: var(--p-primary-600);
  display: flex; align-items: center; justify-content: center;
  font-weight: 700; font-size: .9rem; margin-top: 1px;
}
.sender-info { flex: 1; min-width: 0; }
.sender-line { font-size: .84rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.from-addr { color: var(--p-text-muted-color); font-size: .76rem; margin-left: .3rem; }
.viewer-date { font-size: .72rem; color: var(--p-text-muted-color); white-space: nowrap; margin-top: 2px; }
.viewer-to { font-size: .76rem; color: var(--p-text-muted-color); margin-top: 1px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.viewer-labels { display: flex; flex-wrap: wrap; gap: .3rem; padding: 0 1rem .4rem; flex-shrink: 0; }
.label-chip {
  display: inline-flex; align-items: center; gap: .25rem;
  padding: .1rem .5rem; border-radius: 20px; border: 1px solid;
  font-size: .73rem; font-weight: 500; white-space: nowrap;
}
.attachments {
  display: flex; flex-wrap: wrap; gap: .4rem;
  padding: .35rem 1rem; border-bottom: 1px solid var(--p-surface-100); flex-shrink: 0;
}
.att-chip {
  display: inline-flex; align-items: center; gap: .35rem;
  background: var(--p-surface-50); border: 1px solid var(--p-surface-200);
  border-radius: 8px; padding: .3rem .6rem;
  font-size: .78rem; max-width: 280px; transition: background .1s;
}
.att-chip:hover { background: var(--p-surface-100); }
.att-size { color: var(--p-text-muted-color); white-space: nowrap; font-size: .7rem; }
.body-loading {
  display: flex; align-items: center; gap: .5rem;
  padding: 1.5rem 1rem; color: var(--p-text-muted-color); font-size: .85rem;
}
.viewer-body { flex: 1; overflow-y: auto; padding: .5rem 1rem 1.5rem; }

.images-banner {
  display: flex; align-items: center; gap: .5rem;
  padding: .45rem .8rem; margin-bottom: .5rem;
  background: #fff8e1; border: 1px solid #ffe082; border-radius: 6px;
  font-size: .78rem; color: #5d4037;
}
.images-banner i { font-size: .85rem; color: #f9a825; }
.show-images-btn {
  background: none; border: none; cursor: pointer;
  color: #1a73e8; font-weight: 600; font-size: .78rem;
  padding: 0; margin-left: .3rem;
}
.show-images-btn:hover { text-decoration: underline; }

.html-frame {
  width: 100%; border: none; min-height: 200px; display: block;
  border-radius: 4px; background: #fff;
}
.text-body {
  font-size: .875rem; line-height: 1.7; font-family: inherit;
  margin: 0; color: #1a1a1a; word-wrap: break-word; overflow-wrap: break-word;
}
.text-body :deep(a) { color: #1a73e8; text-decoration: none; }
.text-body :deep(a:hover) { text-decoration: underline; }
.no-body { color: var(--p-text-muted-color); font-size: .875rem; padding: 1rem 0; }

/* ── responsive ────────────────────────────────────────────────────────────── */
@media (max-width: 860px) {
  .mail-layout { grid-template-columns: 200px 1fr; }
  .msg-viewer, .viewer-empty { display: none; }
}
@media (max-width: 580px) {
  .mail-layout { grid-template-columns: 1fr; }
  .sidebar { display: none; }
}
</style>