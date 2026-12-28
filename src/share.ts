/** Versioned pipeline JSON serialization, strict XSS-safe validation, localStorage persistence, and deflate-raw URL sharing. */
import type { Config, Step, Tables } from './core.ts'
import { isValidKind, topological } from './core.ts'

export const PIPELINE_SCHEMA_VERSION = 2
export const MAX_DECOMPRESSED_SHARE_BYTES = 512 * 1024 // 512 KiB zip-bomb guard
export const MAX_SHARE_NODES = 200
const STORAGE_KEY = 'flowsql.workspace.v2'
const PREFS_KEY = 'flowsql.prefs.v2'

export type SerializedSourceMeta = {
  name: string
  format: 'csv' | 'parquet' | 'json'
  isUpload: boolean
}

export type SerializedPipeline = {
  schemaVersion: number
  title: string
  scenarioId?: string
  updatedAt: string
  steps: Step[]
  sources?: Record<string, SerializedSourceMeta>
}

export type UserPrefs = {
  theme: 'dark' | 'light'
  lens: 'health' | 'delta' | 'timing' | 'lineage'
  minimap: boolean
  drawerSize?: number
}

export function hasCustomSQL(steps: Step[]): boolean {
  return steps.some(s => s.kind === 'sql' && !!(s.cfg.query || '').trim())
}

function sanitizeConfig(raw: unknown): Config {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  // Deep clone via JSON round-trip to strip prototype pollution keys (__proto__, constructor)
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
    if (v === undefined) continue
    clean[k] = v
  }
  return clean as Config
}

/** Strict runtime validator preventing DOM XSS, NaN coordinates, invalid kinds, or cyclic graphs on load/import. */
export function validatePipelinePayload(raw: unknown): SerializedPipeline {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Error('Invalid FlowSQL pipeline file: expected JSON object.')
  }
  const obj = raw as Record<string, unknown>
  const rawSteps = obj.steps ?? obj.nodes
  if (!Array.isArray(rawSteps)) throw Error('Invalid FlowSQL pipeline: missing steps array.')
  if (rawSteps.length > MAX_SHARE_NODES) throw Error('Pipeline exceeds maximum of ' + MAX_SHARE_NODES + ' nodes.')

  const steps: Step[] = rawSteps.map((item, idx) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw Error('Invalid node at index ' + idx)
    }
    const n = item as Record<string, unknown>
    const id = typeof n.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(n.id) ? n.id : 'node_' + (idx + 1)
    if (!isValidKind(n.kind)) throw Error('Unsupported node kind: ' + String(n.kind))
    const label = typeof n.label === 'string' ? n.label.slice(0, 80) : n.kind
    const x = typeof n.x === 'number' && Number.isFinite(n.x) ? Math.max(-20000, Math.min(20000, n.x)) : 40 + idx * 240
    const y = typeof n.y === 'number' && Number.isFinite(n.y) ? Math.max(-20000, Math.min(20000, n.y)) : 60
    const inputs = Array.isArray(n.inputs)
      ? n.inputs.slice(0, 4).map(v => (typeof v === 'string' && /^[a-zA-Z0-9_-]{0,64}$/.test(v) ? v : ''))
      : []
    return { id, kind: n.kind, label, x, y, inputs, cfg: sanitizeConfig(n.cfg) }
  })

  // Validate acyclic graph & unique IDs
  topological(steps, false)

  const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 100) : 'Imported Pipeline'
  const scenarioId = typeof obj.scenarioId === 'string' ? obj.scenarioId.slice(0, 40) : undefined
  const updatedAt = typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString()

  return {
    schemaVersion: PIPELINE_SCHEMA_VERSION,
    title,
    scenarioId,
    updatedAt,
    steps,
    sources: obj.sources && typeof obj.sources === 'object' ? (obj.sources as Record<string, SerializedSourceMeta>) : undefined,
  }
}

export function serializePipeline(title: string, steps: Step[], tables: Tables, scenarioId?: string): SerializedPipeline {
  const sources: Record<string, SerializedSourceMeta> = {}
  for (const [k, t] of Object.entries(tables)) {
    sources[k] = { name: t.name, format: t.format || 'csv', isUpload: !!t.bytes }
  }
  return {
    schemaVersion: PIPELINE_SCHEMA_VERSION,
    title: title.slice(0, 100),
    scenarioId,
    updatedAt: new Date().toISOString(),
    steps: JSON.parse(JSON.stringify(steps)) as Step[],
    sources,
  }
}

function bytesToBase64Url(bytes: Uint8Array): string {
  const maybeModern = bytes as Uint8Array & { toBase64?: (opts: { alphabet: string; omitPadding: boolean }) => string }
  if (typeof maybeModern.toBase64 === 'function') {
    return maybeModern.toBase64({ alphabet: 'base64url', omitPadding: true })
  }
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function base64UrlToBytes(input: string): Uint8Array {
  const maybeStatic = Uint8Array as typeof Uint8Array & { fromBase64?: (s: string, opts: { alphabet: string }) => Uint8Array }
  if (typeof maybeStatic.fromBase64 === 'function') {
    return maybeStatic.fromBase64(input, { alphabet: 'base64url' })
  }
  const padded = input.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((input.length + 3) % 4)
  const bin = atob(padded)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export async function encodeShareHash(payload: SerializedPipeline): Promise<string> {
  const json = JSON.stringify({
    v: PIPELINE_SCHEMA_VERSION,
    t: payload.title,
    s: payload.scenarioId,
    n: payload.steps,
  })
  const raw = new TextEncoder().encode(json)
  if (typeof CompressionStream === 'function' && typeof Blob === 'function') {
    const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer())
    return '#flow=1.' + bytesToBase64Url(compressed)
  }
  return '#flow=0.' + bytesToBase64Url(raw)
}

export async function decodeShareHash(hash: string): Promise<SerializedPipeline | null> {
  const match = hash.match(/#flow=([01])\.([A-Za-z0-9_-]+)/)
  if (!match) return null
  const mode = match[1]
  const bytes = base64UrlToBytes(match[2])
  let text: string
  if (mode === '1') {
    if (typeof DecompressionStream !== 'function' || typeof Blob !== 'function') {
      throw Error('This browser cannot decode compressed share links.')
    }
    const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        total += value.byteLength
        if (total > MAX_DECOMPRESSED_SHARE_BYTES) {
          await reader.cancel().catch(() => {})
          throw Error('Shared link payload exceeds safe decompression limit (512 KiB).')
        }
        chunks.push(value)
      }
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const c of chunks) {
      merged.set(c, offset)
      offset += c.byteLength
    }
    text = new TextDecoder().decode(merged)
  } else {
    if (bytes.byteLength > MAX_DECOMPRESSED_SHARE_BYTES) {
      throw Error('Shared link payload exceeds 512 KiB.')
    }
    text = new TextDecoder().decode(bytes)
  }

  const parsed = JSON.parse(text) as { v?: number; t?: string; s?: string; n?: unknown }
  return validatePipelinePayload({
    schemaVersion: parsed.v ?? PIPELINE_SCHEMA_VERSION,
    title: parsed.t ?? 'Shared Pipeline',
    scenarioId: parsed.s,
    steps: parsed.n,
  })
}

export function loadPrefs(): UserPrefs {
  const fallback: UserPrefs = { theme: 'dark', lens: 'health', minimap: true }
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return fallback
    const p = JSON.parse(raw) as Partial<UserPrefs>
    return {
      theme: p.theme === 'light' ? 'light' : 'dark',
      lens: ['health', 'delta', 'timing', 'lineage'].includes(p.lens || '') ? (p.lens as UserPrefs['lens']) : 'health',
      minimap: p.minimap !== false,
      drawerSize: typeof p.drawerSize === 'number' && Number.isFinite(p.drawerSize) ? p.drawerSize : undefined,
    }
  } catch {
    return fallback
  }
}

export function savePrefs(prefs: Partial<UserPrefs>): void {
  try {
    const merged = { ...loadPrefs(), ...prefs }
    localStorage.setItem(PREFS_KEY, JSON.stringify(merged))
  } catch {
    // Ignore private-mode / quota errors
  }
}

export function saveWorkspaceToStorage(payload: SerializedPipeline): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore quota errors
  }
}

export function loadWorkspaceFromStorage(): SerializedPipeline | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    return validatePipelinePayload(JSON.parse(raw))
  } catch {
    return null
  }
}

export function clearWorkspaceStorage(): void {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}
