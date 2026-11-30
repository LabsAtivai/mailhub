<template>
  <aside class="app-rail">
    <RouterLink to="/" class="rail-item" :class="{ active: route.path === '/' }" v-tooltip.left="'E-mail'">
      <i class="pi pi-envelope"></i>
    </RouterLink>

    <div class="rail-sep"></div>

    <RouterLink to="/crm" class="rail-item" :class="{ active: isActive('/crm') }" v-tooltip.left="'CRM'">
      <i class="pi pi-sitemap"></i>
    </RouterLink>
    <RouterLink to="/agente" class="rail-item" :class="{ active: isActive('/agente') }" v-tooltip.left="'Agente'">
      <i class="pi pi-sliders-h"></i>
    </RouterLink>
    <RouterLink to="/metricas" class="rail-item" :class="{ active: isActive('/metricas') }" v-tooltip.left="'Métricas'">
      <i class="pi pi-android"></i>
    </RouterLink>
    <RouterLink to="/negativacao" class="rail-item" :class="{ active: isActive('/negativacao') }" v-tooltip.left="'Negativação'">
      <i class="pi pi-ban"></i>
    </RouterLink>

    <div class="rail-spacer"></div>

    <RouterLink v-if="auth.isAdmin" to="/admin" class="rail-item" :class="{ active: isActive('/admin') }" v-tooltip.left="'Painel Admin'">
      <i class="pi pi-cog"></i>
    </RouterLink>
  </aside>
</template>

<script setup lang="ts">
import { useRoute, RouterLink } from 'vue-router'
import { useAuthStore } from '../stores/auth'

const route = useRoute()
const auth = useAuthStore()

function isActive(prefix: string) {
  return route.path === prefix || route.path.startsWith(`${prefix}/`)
}
</script>

<style scoped>
.app-rail {
  width: 60px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: .3rem;
  padding: .75rem .25rem;
  height: 100vh;
  overflow-y: auto;
  border-left: 1px solid var(--p-surface-200);
  background: var(--p-surface-50);
}

.rail-item {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 10px;
  color: var(--p-text-muted-color);
  text-decoration: none;
  font-size: 1.15rem;
  transition: background .12s, color .12s;
  flex-shrink: 0;
}
.rail-item:hover { background: var(--p-surface-100); color: #111111; }
.rail-item.active { background: var(--p-primary-50); color: var(--p-primary-color); }

.rail-sep { width: 28px; height: 1px; background: var(--p-surface-200); margin: .2rem 0; }
.rail-spacer { flex: 1; }

@media (max-width: 580px) {
  .app-rail { display: none; }
}
</style>
