import { EventEmitter } from 'events'

// Barramento interno pro CRM emitir eventos de tempo real sem depender do
// Redis: ao contrário do worker (processo separado, precisa de Redis pra
// falar com a API — AP-009), o módulo crm roda dentro da própria API, então
// index.ts escuta este bus e repassa pro Socket.IO direto.
export const realtimeBus = new EventEmitter()
