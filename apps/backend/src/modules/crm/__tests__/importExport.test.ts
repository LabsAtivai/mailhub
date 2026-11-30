import { describe, it, expect } from 'vitest'
import { parseCsvBuffer, mapFields, buildCsv } from '../importExport'

describe('parseCsvBuffer', () => {
  it('lê nome, etapa e anotações por cabeçalhos variados, e o resto vira campo', () => {
    const csv = 'Nome,Etapa,Anotações,Telefone\nJoão,Lead,Ligar amanhã,11999999999\n'
    const rows = parseCsvBuffer(Buffer.from(csv, 'utf-8'))
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('João')
    expect(rows[0].stageName).toBe('Lead')
    expect(rows[0].notes).toBe('Ligar amanhã')
    expect(rows[0].raw['Telefone']).toBe('11999999999')
  })

  it('AT09: a mesma linha reimportada gera a mesma importKey', () => {
    const csv = 'Nome,Etapa\nMaria,Lead\n'
    const first = parseCsvBuffer(Buffer.from(csv, 'utf-8'))
    const second = parseCsvBuffer(Buffer.from(csv, 'utf-8'))
    expect(first[0].importKey).toBe(second[0].importKey)
  })

  it('linhas com conteúdo diferente geram importKey diferente', () => {
    const a = parseCsvBuffer(Buffer.from('Nome,Etapa\nMaria,Lead\n', 'utf-8'))
    const b = parseCsvBuffer(Buffer.from('Nome,Etapa\nMaria,Proposta\n', 'utf-8'))
    expect(a[0].importKey).not.toBe(b[0].importKey)
  })

  it('coluna id explícita vira a importKey (prioridade sobre o hash)', () => {
    const rows = parseCsvBuffer(Buffer.from('id,Nome\nABC123,Maria\n', 'utf-8'))
    expect(rows[0].importKey).toBe('k:ABC123')
  })
})

describe('mapFields', () => {
  it('ignora nome/etapa/anotações e casa o resto por nome de coluna', () => {
    const row = parseCsvBuffer(Buffer.from('Nome,Etapa,Telefone,ColunaDesconhecida\nJoão,Lead,11999,x\n', 'utf-8'))[0]
    const columnByName = new Map([['telefone', 'col-telefone-id']])
    const fields = mapFields(row, columnByName)
    expect(fields).toEqual({ 'col-telefone-id': '11999' })
  })
})

describe('buildCsv', () => {
  it('escapa vírgula, aspas e quebra de linha', () => {
    const csv = buildCsv(['Nome'], [['Empresa, Ltda'], ['Diz "oi"'], ['linha\nquebrada']])
    expect(csv).toContain('"Empresa, Ltda"')
    expect(csv).toContain('"Diz ""oi"""')
    expect(csv).toContain('"linha\nquebrada"')
  })
})
