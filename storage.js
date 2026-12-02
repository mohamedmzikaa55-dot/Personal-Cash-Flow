// Personal Cash Flow — persistence layer.
//
// IndexedDB is the primary store: one object store per collection, so a change
// writes only the collection it touched, and attachments live as real Blobs
// instead of base64 inside the JSON (which costs a third of their size).
//
// localStorage stays as a fallback for browsers that block IndexedDB (some
// private modes). The app must always open, so if opening the database fails we
// quietly keep using the old single-key save.
//
// The in-memory state in store.js stays synchronous — this module only moves
// bytes.

const DB_NAME = 'personal-cash-flow'
const DB_VERSION = 1

export const COLLECTIONS = [
  'wallets', 'accounts', 'categories', 'sources', 'goals',
  'incomes', 'expenses', 'transfers', 'assets', 'debts'
]

export const LOCAL_KEY = 'personal-cash-flow-v1'

// ---------- IndexedDB plumbing ----------

function req(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed'))
  })
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'))
  })
}

export function idbSupported() {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null
  } catch {
    return false
  }
}

export function openDB() {
  return new Promise((resolve, reject) => {
    let open
    try {
      open = indexedDB.open(DB_NAME, DB_VERSION)
    } catch (err) {
      reject(err)
      return
    }
    open.onupgradeneeded = () => {
      const db = open.result
      if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings')
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta')
      if (!db.objectStoreNames.contains('attachments')) db.createObjectStore('attachments', { keyPath: 'id' })
      COLLECTIONS.forEach((name) => {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' })
      })
    }
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error || new Error('Could not open IndexedDB'))
    open.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'))
  })
}

// ---------- attachment helpers ----------

// Approximate byte size of a base64 (or percent-encoded) data URL.
export function dataUrlSize(data) {
  const text = String(data || '')
  const comma = text.indexOf(',')
  if (comma < 0) return 0
  const payload = text.length - comma - 1
  if (!/;base64/i.test(text.slice(0, comma))) return payload
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((payload * 3) / 4) - padding)
}

export function dataUrlToBlob(dataUrl) {
  const text = String(dataUrl || '')
  const comma = text.indexOf(',')
  if (comma < 0) return null
  const header = text.slice(0, comma)
  const meta = /^data:([^;,]+)?(;base64)?/i.exec(header) || []
  const mime = meta[1] || 'application/octet-stream'
  const isBase64 = Boolean(meta[2])
  const payload = text.slice(comma + 1)
  try {
    let bytes
    if (isBase64) {
      const bin = atob(payload)
      bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(payload))
    }
    return new Blob([bytes], { type: mime })
  } catch {
    return null
  }
}

export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('Could not read attachment'))
    reader.readAsDataURL(blob)
  })
}

// What a record keeps on disk: everything but the bytes, which are stored once
// in the attachments store and referenced by id.
export function attachmentDiskShape(att) {
  if (!att) return null
  return {
    id: att.id || '',
    kind: att.kind === 'pdf' ? 'pdf' : 'image',
    name: att.name || 'attachment',
    mime: att.mime || '',
    size: Number(att.size) > 0 ? Math.round(Number(att.size)) : dataUrlSize(att.data)
  }
}

function recordsForDisk(records) {
  return (Array.isArray(records) ? records : []).map((rec) => {
    if (!rec || !rec.attachment) return rec
    return { ...rec, attachment: attachmentDiskShape(rec.attachment) }
  })
}

// ---------- IndexedDB backend ----------

class IdbBackend {
  constructor(db) {
    this.db = db
    this.kind = 'idb'
    this.cache = new Map()
    this.storedAttachments = new Set()
    this.force = false
    this.forceAttachments = false
  }

  markForce() {
    this.force = true
    this.forceAttachments = true
  }

  async load() {
    const settings = await req(this.db.transaction('settings', 'readonly').objectStore('settings').get('app'))
    this.cache.set('settings', JSON.stringify(settings || {}))

    const data = { settings: settings || null }
    let empty = settings == null
    for (const name of COLLECTIONS) {
      const rows = await req(this.db.transaction(name, 'readonly').objectStore(name).getAll())
      data[name] = rows
      this.cache.set(name, JSON.stringify(rows))
      if (rows.length) empty = false
    }

    const attachmentData = new Map()
    const rows = await req(this.db.transaction('attachments', 'readonly').objectStore('attachments').getAll())
    for (const row of rows) {
      if (!row || !row.id || !row.blob) continue
      this.storedAttachments.add(row.id)
      try {
        attachmentData.set(row.id, await blobToDataUrl(row.blob))
      } catch {
        // A blob that cannot be read is treated as missing; the record keeps
        // its descriptor and the attachment is dropped on hydration.
      }
    }

    return { data, attachmentData, empty }
  }

  async save(state) {
    const force = this.force
    const forceAttachments = this.forceAttachments
    this.force = false
    this.forceAttachments = false

    // 1. Write any attachment bytes that are not on disk yet.
    const referenced = new Set()
    const pending = []
    const collect = (list) => (Array.isArray(list) ? list : []).forEach((rec) => {
      const att = rec && rec.attachment
      if (!att || !att.id) return
      referenced.add(att.id)
      if (!att.data) return
      if (!forceAttachments && this.storedAttachments.has(att.id)) return
      const blob = dataUrlToBlob(att.data)
      if (blob) pending.push({ id: att.id, meta: attachmentDiskShape(att), blob })
    })
    collect(state.incomes)
    collect(state.expenses)
    collect(state.transfers)
    collect(state.debts)

    if (pending.length) {
      const tx = this.db.transaction('attachments', 'readwrite')
      const store = tx.objectStore('attachments')
      pending.forEach((item) => store.put({ id: item.id, ...item.meta, blob: item.blob }))
      await txDone(tx)
      pending.forEach((item) => this.storedAttachments.add(item.id))
    }

    // 2. Drop bytes nothing points at any more.
    const orphans = [...this.storedAttachments].filter((id) => !referenced.has(id))
    if (orphans.length) {
      const tx = this.db.transaction('attachments', 'readwrite')
      const store = tx.objectStore('attachments')
      orphans.forEach((id) => store.delete(id))
      await txDone(tx)
      orphans.forEach((id) => this.storedAttachments.delete(id))
    }

    // 3. Write only the collections whose contents changed.
    for (const name of COLLECTIONS) {
      const rows = recordsForDisk(state[name])
      const serialized = JSON.stringify(rows)
      if (!force && this.cache.get(name) === serialized) continue
      const tx = this.db.transaction(name, 'readwrite')
      const store = tx.objectStore(name)
      store.clear()
      rows.forEach((row) => store.put(row))
      await txDone(tx)
      this.cache.set(name, serialized)
    }

    // 4. Settings.
    const settings = state.settings || {}
    const settingsSerialized = JSON.stringify(settings)
    if (force || this.cache.get('settings') !== settingsSerialized) {
      const tx = this.db.transaction('settings', 'readwrite')
      tx.objectStore('settings').put(settings, 'app')
      await txDone(tx)
      this.cache.set('settings', settingsSerialized)
    }
  }

  async count(name) {
    return req(this.db.transaction(name, 'readonly').objectStore(name).count())
  }

  async clear() {
    const names = ['settings', 'meta', 'attachments', ...COLLECTIONS]
    for (const name of names) {
      const tx = this.db.transaction(name, 'readwrite')
      tx.objectStore(name).clear()
      await txDone(tx)
    }
    this.cache.clear()
    this.storedAttachments.clear()
  }
}

// ---------- localStorage fallback ----------

class LocalBackend {
  constructor() {
    this.kind = 'local'
  }

  markForce() {}

  async load() {
    let raw = null
    try {
      raw = localStorage.getItem(LOCAL_KEY)
    } catch {
      raw = null
    }
    let data = null
    if (raw) {
      try {
        data = JSON.parse(raw)
      } catch {
        data = null
      }
    }
    return { data, attachmentData: null, empty: !data }
  }

  async save(state) {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(state))
    } catch (err) {
      // Rethrown so store.js can tell the owner the save did not happen.
      throw err
    }
  }

  async clear() {
    try {
      localStorage.removeItem(LOCAL_KEY)
    } catch {
      // Nothing to do.
    }
  }
}

export async function createBackend() {
  if (idbSupported()) {
    try {
      const db = await openDB()
      return new IdbBackend(db)
    } catch {
      // Blocked / disabled: fall through to localStorage.
    }
  }
  return new LocalBackend()
}

// Used when IndexedDB opened but could not be read: the app keeps working from
// the localStorage copy instead of starting empty and overwriting real data.
export function createLocalBackend() {
  return new LocalBackend()
}

// ---------- storage reporting ----------

export async function storageInfo() {
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate()
      return { usage: Number(est.usage) || 0, quota: Number(est.quota) || 0 }
    }
  } catch {
    // Not supported: report nothing rather than a wrong number.
  }
  return { usage: 0, quota: 0 }
}

export async function requestPersistent() {
  try {
    if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist()
  } catch {
    // Ignore; the button just reports that it could not be granted.
  }
  return false
}
