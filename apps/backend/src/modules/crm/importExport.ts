import { createHash } from 'crypto'
import { parse } from 'csv-parse/sync'

export interface ParsedRow {
  raw: Record<string, string>
  name: string
  stageName: string | null
  notes: string
  importKey: string
}

const NAME_KEYS = ['name', 'nome']
const STAGE_KEYS = ['stage', 'etapa', 'fase']
const NOTES_KEYS = ['notes', 'anotacoes', 'anotações', 'anotação']

function pick(row: Record<string, string>, keys: string[]): string | undefined {
  const normalizedEntries = Object.entries(row).map(([k, v]) => [k.trim().toLowerCase(), v] as const)
  for (const key of keys) {
    const hit = normalizedEntries.find(([k]) => k === key)
    if (hit && hit[1]?.trim()) return hit[1].trim()
  }
  return undefined
}

// importKey estável: mesmo arquivo reimportado gera as mesmas chaves, então
// RF27/AT09 (reimportar não duplica) funciona sem precisar de coluna de id
// externo — mas uma coluna "id"/"key" no CSV, se existir, tem prioridade.
function computeImportKey(row: Record<string, string>): string {
  const explicit = pick(row, ['id', 'key', 'importkey'])
  if (explicit) return `k:${explicit}`
  const normalized = Object.keys(row).sort().map(k => `${k}=${(row[k] ?? '').trim()}`).join('|')
  return `h:${createHash('sha1').update(normalized).digest('hex')}`
}

export function parseCsvBuffer(buffer: Buffer): ParsedRow[] {
  const records: Record<string, string>[] = parse(buffer, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
  })
  return records.map(raw => ({
    raw,
    name: pick(raw, NAME_KEYS) ?? '',
    stageName: pick(raw, STAGE_KEYS) ?? null,
    notes: pick(raw, NOTES_KEYS) ?? '',
    importKey: computeImportKey(raw),
  }))
}

const RESERVED_KEYS = new Set([...NAME_KEYS, ...STAGE_KEYS, ...NOTES_KEYS, 'id', 'key', 'importkey'])

// Sobra do CSV que não é nome/etapa/anotações vira valor de coluna, casado
// por nome (sem diferenciar maiúsculas/acentos à parte — comparação simples
// por enquanto; nomes de coluna iguais aos do Streak batem direto).
export function mapFields(row: ParsedRow, columnsByName: Map<string, string>): Record<string, string> {
  const fields: Record<string, string> = {}
  for (const [key, value] of Object.entries(row.raw)) {
    const normalized = key.trim().toLowerCase()
    if (RESERVED_KEYS.has(normalized) || !value?.trim()) continue
    const columnId = columnsByName.get(normalized)
    if (columnId) fields[columnId] = value.trim()
  }
  return fields
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

export function buildCsv(header: string[], rows: string[][]): string {
  const lines = [header, ...rows].map(cols => cols.map(csvEscape).join(','))
  return '﻿' + lines.join('\r\n')
}
