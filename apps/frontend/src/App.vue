<template>
  <div class="app-shell">
    <div class="app-content"><RouterView /></div>
    <AppRail v-if="auth.isLoggedIn" />
  </div>
  <Toast position="top-right" />
</template>

<script setup lang="ts">
import { RouterView } from 'vue-router'
import Toast from 'primevue/toast'
import AppRail from './components/AppRail.vue'
import { useAuthStore } from './stores/auth'

const auth = useAuthStore()
</script>

<style>
*, *::before, *::after { box-sizing: border-box; }
body {
  margin: 0;
  font-family: 'Montserrat', system-ui, sans-serif;
  color: #111111;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
a { color: #F47A20; }
a:hover { color: #EA680C; }

.app-shell { display: flex; height: 100vh; }
.app-content { flex: 1; min-width: 0; height: 100vh; overflow: auto; }
</style>
