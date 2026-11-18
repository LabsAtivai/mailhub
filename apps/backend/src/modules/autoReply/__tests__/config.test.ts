import { describe, it, expect } from 'vitest'
import { ConfigSchema } from '../config'

describe('ConfigSchema (aba Agente / PUT admin)', () => {
  it('aceita só o modo, com os demais campos opcionais', () => {
    expect(ConfigSchema.safeParse({ mode: 'shadow' }).success).toBe(true)
  })
  it('exige destinatário de teste no modo test', () => {
    expect(ConfigSchema.safeParse({ mode: 'test' }).success).toBe(false)
    expect(ConfigSchema.safeParse({ mode: 'test', testRecipient: 'a@x.com, b@x.com' }).success).toBe(true)
  })
  it('rejeita modo inválido, limite fora da faixa e dona que não é uuid', () => {
    expect(ConfigSchema.safeParse({ mode: 'auto' }).success).toBe(false)
    expect(ConfigSchema.safeParse({ mode: 'live', dailyLimit: 0 }).success).toBe(false)
    expect(ConfigSchema.safeParse({ mode: 'live', dailyLimit: 501 }).success).toBe(false)
    expect(ConfigSchema.safeParse({ mode: 'shadow', knowledgeAccountId: 'abc' }).success).toBe(false)
    expect(ConfigSchema.safeParse({ mode: 'shadow', knowledgeAccountId: null }).success).toBe(true)
  })
  it('limita a assinatura a 2000 caracteres', () => {
    expect(ConfigSchema.safeParse({ mode: 'off', signature: 'x'.repeat(2001) }).success).toBe(false)
  })
})
