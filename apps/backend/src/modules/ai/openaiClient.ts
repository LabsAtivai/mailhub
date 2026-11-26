export const EMBEDDING_MODEL = process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small'
const CHAT_MODEL = process.env.OPENAI_MODEL || 'gpt-4.1-mini'

export class OpenAiError extends Error {}

function apiKey(): string {
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new OpenAiError('OPENAI_API_KEY não configurada')
  return key
}

export async function embedText(text: string): Promise<number[]> {
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey()}` },
    body: JSON.stringify({ model: EMBEDDING_MODEL, input: text }),
  })
  const data: any = await res.json().catch(() => null)
  if (!res.ok) throw new OpenAiError(data?.error?.message || `Erro da OpenAI ao gerar embedding (${res.status})`)
  const vector = data?.data?.[0]?.embedding
  if (!Array.isArray(vector)) throw new OpenAiError('OpenAI não retornou embedding válido')
  return vector
}

// Chamada genérica com instruções próprias (usada pelo respondedor automático).
export async function generateWithInstructions(instructions: string, input: string, maxOutputTokens?: number): Promise<string> {
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey()}` },
    // Sem max_output_tokens por padrão: a resposta do agente não tem teto de tamanho.
    body: JSON.stringify({ model: CHAT_MODEL, instructions, input, ...(maxOutputTokens ? { max_output_tokens: maxOutputTokens } : {}) }),
  })
  const raw = await res.text()
  let data: any = null
  try { data = raw ? JSON.parse(raw) : null } catch { data = null }
  if (!res.ok) throw new OpenAiError(data?.error?.message || `Erro da OpenAI (${res.status})`)
  const text: string | undefined = data?.output_text?.trim() || extractTextFromResponse(data)
  if (!text) throw new OpenAiError('A OpenAI respondeu sem texto final')
  return text
}

function extractTextFromResponse(data: any): string {
  try {
    const texts: string[] = []
    for (const item of data?.output ?? []) {
      for (const content of item?.content ?? []) {
        if (content?.type === 'output_text' && content?.text) texts.push(content.text)
      }
    }
    return texts.join('\n').trim()
  } catch {
    return ''
  }
}
