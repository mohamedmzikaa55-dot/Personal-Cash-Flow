// Personal Cash Flow — data layer.
// The state lives in memory and is persisted to IndexedDB (localStorage is the
// fallback), so the app works fully offline and attachments are stored as real
// binary Blobs instead of base64 inside the save.

import { createBackend, createLocalBackend, storageInfo, requestPersistent, dataUrlSize, LOCAL_KEY } from './storage.js'

export const WALLET_TYPES = ['In Hand', 'Digital Wallet', 'Safe']
export const WALLET_STATUS = ['Available', 'Freezed']
export const WALLET_CURRENCY = ['', '$', 'E£', 'EGP', '€', 'SAR', 'AED']
// Glyphs a wallet's tile can show. The names map to SVGs in app.js.
export const WALLET_ICONS = ['wallet', 'cash', 'card', 'bank', 'safe', 'phone', 'piggy', 'gem']
// Glyphs a category's tile can show. The names map to SVGs in app.js. A
// category with no icon falls back to the first letter of its name.
export const CATEGORY_ICONS = [
  'tag', 'cart', 'food', 'coffee', 'car', 'bus', 'home', 'bolt', 'tv',
  'music', 'dumbbell', 'health', 'pill', 'book', 'shirt', 'gift', 'plane',
  'piggy', 'coins', 'pet', 'baby', 'wifi', 'phone', 'game', 'repeat',
  'more', 'handcoin'
]
// Colours offered when picking a wallet's tile colour. Muted to match the UI
// gallery palette so tiles sit naturally on the near-black green surfaces.
export const WALLET_COLORS = [
  '#43cf94', '#88aeda', '#a697cc', '#d6b779', '#df817b', '#68b5a1',
  '#c7a669', '#86aaca', '#56c497', '#cf807a', '#a798c9', '#d98fb8'
]

// Currencies a wallet's second balance can be kept in. `$`/`E£`/`€`/`£` are
// shown as symbols because that is how they appear in the exports, but every
// rate is stored under the ISO code (see currencyCode) so a symbol and its code
// always match.
export const CURRENCY_CHOICES = [
  '$', 'E£', 'EGP', '€', '£', 'SAR', 'AED', 'USD', 'EUR', 'GBP',
  'KWD', 'QAR', 'OMR', 'BHD', 'JOD', 'TRY', 'MAD', 'TND', 'DZD',
  'LYD', 'SDG', 'IQD', 'LBP', 'ILS', 'CNY', 'JPY', 'INR', 'PKR',
  'CAD', 'AUD', 'CHF', 'SEK', 'NOK', 'DKK', 'RUB', 'BRL', 'ZAR',
  'NGN', 'KES', 'GHS', 'SGD', 'MYR', 'IDR', 'THB', 'PHP', 'KRW', 'MXN'
]

// Fallback colours for categories without a saved one, in the same muted range
// as the gallery so charts and tiles stay on-palette.
const PALETTE = [
  '#43cf94', '#88aeda', '#a697cc', '#d6b779', '#df817b', '#68b5a1',
  '#c7a669', '#86aaca', '#57c99a', '#cf807a', '#a798c9', '#d98fb8',
  '#88aeda'
]

// Seed data mirrors the Notion export this app was built from: the wallet
// list, expense categories and their monthly budgets, and income sources.
// `start` is the wallet's opening balance in the main currency, `foreign` is a
// balance held in another currency (converted with the saved rate).
const DEFAULT_WALLETS = [
  { name: 'Mini Pocket', type: 'In Hand', status: 'Available', start: 200 },
  { name: 'Cashed', type: 'In Hand', status: 'Available', start: 3110 },
  { name: 'Saved Cash', type: 'Safe', status: 'Available', start: 21000 },
  { name: 'RedToPay Virtual Card', type: 'Digital Wallet', status: 'Available', start: 0, foreign: 1.6, currency: '$' },
  { name: 'SproutGigs Wallet', type: 'Digital Wallet', status: 'Freezed', start: 0, foreign: 2.97, currency: '$' },
  { name: 'EasyPay Visa Card', type: 'Digital Wallet', status: 'Available', start: 42 },
  { name: '5amsat Wallet', type: 'Digital Wallet', status: 'Freezed', start: 0, foreign: 20, currency: '$' },
  { name: 'PayPal Wallet', type: 'Digital Wallet', status: 'Available', start: 0 },
  { name: 'Etisalat Cash', type: 'Digital Wallet', status: 'Available', start: 41.7 },
  { name: 'Vodafone Cash', type: 'Digital Wallet', status: 'Available', start: 783 },
  { name: 'AAIB Visa Card', type: 'Digital Wallet', status: 'Available', start: 1662 }
]

const DEFAULT_CATEGORIES = [
  { name: 'Other', budget: 1000, icon: 'more' },
  { name: 'Debt', budget: 500, icon: 'handcoin' },
  { name: 'Entertainment', budget: 4000, icon: 'game' },
  { name: 'Transportation', budget: 600, icon: 'bus' },
  { name: 'Bills', budget: 3000, icon: 'bolt' },
  { name: 'Subscription', budget: 1000, icon: 'repeat' },
  { name: 'Rent', budget: 1000, icon: 'home' },
  { name: 'Work Transportation', budget: 800, icon: 'car' },
  { name: 'Sport', budget: 1000, icon: 'dumbbell' },
  { name: 'Health Care', budget: 500, icon: 'health' },
  { name: 'Food & Drink', budget: 3000, icon: 'food' },
  { name: 'Gym', budget: 200, icon: 'dumbbell' },
  { name: 'Investment', budget: 5000, icon: 'piggy' }
]

const DEFAULT_SOURCES = [
  'Earned/Active Income',
  'Passive Income',
  'Business Income',
  'Side/Extra Income',
  'Government/Transfer Income',
  'Assets Selling'
]

// Names in the export carry little typos; map them onto the clean seed names
// so a re-import never creates duplicate categories.
const CATEGORY_ALIASES = {
  entertianment: 'Entertainment',
  entertainment: 'Entertainment',
  subscribtion: 'Subscription',
  subscription: 'Subscription',
  dept: 'Debt',
  debt: 'Debt',
  'work transport': 'Work Transportation',
  'work transportation': 'Work Transportation',
  health: 'Health Care',
  'health care': 'Health Care',
  food: 'Food & Drink',
  'food & drink': 'Food & Drink',
  'food and drink': 'Food & Drink'
}

// ---------- small helpers ----------

let _seq = 0
function uid(prefix) {
  _seq += 1
  return `${prefix || 'id'}_${Date.now().toString(36)}${_seq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`
}

// An optional attachment on a transaction. In memory `data` is a data URL so
// every screen can render it directly; on disk only the descriptor and an id
// are kept, and the bytes live in the attachments store (see storage.js). Old
// records have no attachment (null).
function normalizeAttachment(value) {
  if (value == null || value === '') return null
  let att = value
  if (typeof value === 'string') {
    try { att = JSON.parse(value) } catch { return null }
  }
  if (!att || typeof att !== 'object') return null
  const kind = att.kind === 'pdf' ? 'pdf' : 'image'
  const data = String(att.data == null ? '' : att.data)
  const id = str(att.id, 80)
  // A descriptor read back from disk has an id but no bytes until hydration.
  if (!id && !data) return null
  const size = Number(att.size) > 0 ? Math.round(Number(att.size)) : dataUrlSize(data)
  return {
    id: id || uid('att'),
    kind,
    name: str(att.name, 120) || 'attachment',
    mime: str(att.mime, 80) || (kind === 'pdf' ? 'application/pdf' : 'image/webp'),
    size,
    data
  }
}

function str(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max || 200)
}

export function todayISO(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function nowTime(date = new Date()) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

// A pending record — transfer, income or expense — only moves money when the
// user opts to count them.
function recordCounts(record) {
  return !record.pending || state.settings.pendingAffectsBalance === true
}

// An excluded wallet keeps its money out of the total balance, so records in
// it count for nothing in the global income / expense / category totals either.
// They still live in the wallet's own history and in the Activity list.
function walletExcluded(record) {
  const wallet = state.wallets.find((w) => w.id === record.walletId)
  return Boolean(wallet && wallet.excluded)
}

// A skipped occurrence of a recurring series is kept for the calendar but does
// not count towards balances, totals or activity.
function isActive(record) {
  return record.skipped !== true
}

// A released pending transfer counts from the day it was released — that is
// when the money actually moved — not from its original scheduled date.
function effectiveDate(record) {
  return record.releasedDate || record.date
}

function isDue(record, now = new Date()) {
  const date = effectiveDate(record)
  const today = todayISO(now)
  if (date < today) return true
  if (date > today) return false
  return String(record.time || '00:00') <= nowTime(now)
}

export function monthKey(dateISO) {
  return String(dateISO || todayISO()).slice(0, 7)
}

export function parseMoney(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  let raw = String(value == null ? '' : value).trim()
  if (!raw) return 0
  let negative = false
  if (/^\(.*\)$/.test(raw)) {
    negative = true
    raw = raw.slice(1, -1)
  }
  const cleaned = raw.replace(/[^0-9.\-]/g, '')
  const n = Number(cleaned)
  if (!Number.isFinite(n)) return 0
  return negative ? -Math.abs(n) : n
}

function isValidISO(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
}

function two(n) {
  return String(n).padStart(2, '0')
}

export function parseDate(value) {
  const raw = str(value, 40)
  if (!raw) return ''
  if (isValidISO(raw)) return raw
  // dd/mm/yyyy (the export's short form) or d/m/yyyy.
  const dmy = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/)
  if (dmy) {
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]
    return `${year}-${two(dmy[2])}-${two(dmy[1])}`
  }
  const parsed = new Date(raw)
  if (!Number.isNaN(parsed.getTime())) return todayISO(parsed)
  return ''
}

// "AAIB Visa Card (AAIB%20Visa%20Card%20...md)" -> "AAIB Visa Card"
export function refName(value) {
  return str(value, 200).replace(/\s*\([^()]*\)\s*$/, '').replace(/%20/g, ' ').trim()
}

function normName(value) {
  return str(value, 120).toLowerCase()
}

// A "#rgb"-style colour, or '' when nothing usable was given.
function hexColor(color) {
  const c = str(color, 20)
  return /^#[0-9a-f]{3,8}$/i.test(c) ? c : ''
}

function clampColor(color, index) {
  return hexColor(color) || PALETTE[index % PALETTE.length]
}

// The ISO code a currency symbol or code maps to, so "$" and "USD" land on the
// same key. Returns '' when nothing usable is left (an unmappable symbol).
const CODE_BY_SYMBOL = {
  '$': 'USD',
  'US$': 'USD',
  USD: 'USD',
  'E£': 'EGP',
  EGP: 'EGP',
  '£': 'GBP',
  GBP: 'GBP',
  '€': 'EUR',
  EUR: 'EUR',
  '﷼': 'SAR',
  SAR: 'SAR',
  AED: 'AED',
  KWD: 'KWD',
  QAR: 'QAR',
  OMR: 'OMR',
  BHD: 'BHD',
  JOD: 'JOD',
  '¥': 'JPY',
  JPY: 'JPY',
  CNY: 'CNY'
}

function currencyCode(value) {
  const raw = str(value, 12)
  if (!raw) return ''
  if (CODE_BY_SYMBOL[raw]) return CODE_BY_SYMBOL[raw]
  if (CODE_BY_SYMBOL[raw.toUpperCase()]) return CODE_BY_SYMBOL[raw.toUpperCase()]
  const letters = raw.replace(/[^A-Za-z]/g, '').toUpperCase()
  return letters ? letters.slice(0, 6) : ''
}

// A wallet's second-balance currency must look like a currency. Older exports
// stuffed a dollar *amount* into this field ("?1.60"), which is not a currency
// — those strings are dropped so the amount can be entered as the second
// balance instead.
function sanitizeCurrency(value) {
  const c = str(value, 12)
  if (!c) return ''
  if (/[\d.,]/.test(c)) return ''
  return c
}

// One currency held by a wallet: its opening amount and whether it is converted
// into the main currency and added to the wallet total. `include` defaults to
// true so every wallet from an older backup keeps counting as before.
function normalizeWalletCurrency(entry) {
  const source = entry && typeof entry === 'object' ? entry : {}
  return {
    code: sanitizeCurrency(source.code != null ? source.code : source.currency),
    start: parseMoney(source.start != null ? source.start : source.amount),
    include: source.include !== false && source.addToTotal !== false
  }
}

// A wallet may hold any number of currencies. The legacy `foreign` / `currency`
// pair is kept as the first entry so old forms, imports and backups keep working;
// its amount wins for that entry while a saved "include" checkbox is preserved.
function normalizeWalletCurrencies(wallet) {
  const out = []
  const add = (code, start, include) => {
    const clean = sanitizeCurrency(code)
    if (!clean) return
    const key = currencyCode(clean)
    const found = out.find((c) => currencyCode(c.code) === key)
    if (found) {
      found.start = parseMoney(start)
      return
    }
    out.push({ code: clean, start: parseMoney(start), include: include !== false })
  }
  if (Array.isArray(wallet.currencies)) {
    wallet.currencies.forEach((entry) => {
      const item = normalizeWalletCurrency(entry)
      add(item.code, item.start, item.include)
    })
  }
  const legacy = sanitizeCurrency(wallet.currency)
  if (legacy) add(legacy, wallet.foreign, true)
  return out
}

function normalizeWallet(wallet) {
  const currencies = normalizeWalletCurrencies(wallet)
  const first = currencies[0] || null
  return {
    id: wallet.id || uid('w'),
    accountId: str(wallet.accountId, 60),
    name: str(wallet.name, 60) || 'Wallet',
    type: WALLET_TYPES.includes(wallet.type) ? wallet.type : 'In Hand',
    status: WALLET_STATUS.includes(wallet.status) ? wallet.status : 'Available',
    // What the wallet began with, in the MAIN currency (`opening` is the legacy
    // name it was imported/backed up under).
    start: parseMoney(wallet.start != null ? wallet.start : wallet.opening),
    // Extra amount the owner allows themselves to use from this wallet.
    allowable: Math.max(0, parseMoney(wallet.allowable)),
    // Every balance held in another currency. `foreign` / `currency` are mirrors
    // of the first entry and stay in place for older saved data.
    currencies,
    foreign: first ? first.start : parseMoney(wallet.foreign),
    currency: first ? first.code : sanitizeCurrency(wallet.currency),
    // The wallet's own tile look. Empty means "derive it": the colour from the
    // wallet's name, the glyph from its type.
    color: hexColor(wallet.color),
    icon: WALLET_ICONS.includes(str(wallet.icon, 20)) ? str(wallet.icon, 20) : '',
    // Kept out of the total balance when excluded: the wallet still tracks its
    // own balance and history, the totals just ignore it.
    excluded: wallet.excluded === true,
    note: str(wallet.note, 200)
  }
}

function normalizeCategory(category, index) {
  return {
    id: category.id || uid('c'),
    accountId: str(category.accountId, 60),
    name: str(category.name, 40) || 'Category',
    budget: Math.max(0, parseMoney(category.budget)),
    color: clampColor(category.color, index || 0),
    icon: CATEGORY_ICONS.includes(str(category.icon, 20)) ? str(category.icon, 20) : ''
  }
}

function normalizeSource(source) {
  return { id: source.id || uid('s'), accountId: str(source.accountId, 60), name: str(source.name, 60) || 'Source' }
}

function normalizeAccount(account) {
  const type = account.type === 'business' ? 'business' : 'personal'
  return {
    id: account.id || uid('ac'),
    name: str(account.name, 60) || (type === 'business' ? 'Business' : 'Personal'),
    type
  }
}

// An amount entered in another currency is kept twice: `amount` is what the
// wallet actually moved (always in the app's main currency) and
// `originalAmount` / `currency` / `rate` remember what the user typed, so the
// editor and the lists can show "100 USD" while every total stays in main money.
function moneyFields(rec) {
  const currency = sanitizeCurrency(rec.currency)
  const savedAmount = Math.abs(parseMoney(rec.amount))
  const original = rec.originalAmount != null ? Math.abs(parseMoney(rec.originalAmount)) : savedAmount
  const rate = currency ? (Number(rec.rate) > 0 ? Number(rec.rate) : 0) : 0
  // `originalAmount` + `rate` are the source of truth; the main-currency amount
  // is derived from them so an older/raw caller can never store a half-converted
  // record. Without a rate the saved amount is kept as-is.
  const amount = currency && rate > 0 && rec.originalAmount != null ? round2(original * rate) : savedAmount
  return {
    amount,
    originalAmount: original,
    currency,
    rate
  }
}

// Line items on an income / expense. Each amount is in the transaction's own
// currency, so the sum of them is the amount typed into the amount box.
function normalizeItems(value) {
  if (!Array.isArray(value)) return []
  return value.slice(0, 50).map((item) => ({
    name: str(item && item.name, 80),
    amount: Math.abs(parseMoney(item && item.amount))
  })).filter((item) => item.name || item.amount > 0)
}

function itemsTotal(items) {
  return round2((Array.isArray(items) ? items : []).reduce((sum, item) => sum + Math.abs(parseMoney(item.amount)), 0))
}

// A saved balance snapshot, or null when the record predates this feature.
function storedBalance(value) {
  if (value === '' || value == null) return null
  const n = Number(value)
  return Number.isFinite(n) ? round2(n) : null
}

function baseRecord(rec) {
  return {
    id: rec.id || uid('t'),
    accountId: str(rec.accountId, 60),
    name: str(rec.name, 120) || 'Entry',
    ...moneyFields(rec),
    // Main-currency wallet balance captured the moment this record was saved.
    balanceAfter: storedBalance(rec.balanceAfter),
    attachment: normalizeAttachment(rec.attachment),
    items: normalizeItems(rec.items),
    date: isValidISO(rec.date) ? rec.date : todayISO(),
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(rec.time || '')) ? rec.time : nowTime(),
    walletId: str(rec.walletId, 60),
    note: str(rec.note, 400),
    // Income and expense can be marked pending, exactly like a transfer: the
    // money only moves once the record is released.
    pending: rec.pending === true,
    releasedDate: isValidISO(rec.releasedDate) ? rec.releasedDate : '',
    createdAt: rec.createdAt || new Date().toISOString()
  }
}

function recurringDates(fields) {
  const start = isValidISO(fields.date) ? String(fields.date) : todayISO()
  const repeat = String(fields.repeat || 'none')
  if (repeat === 'none') return [start]
  const out = []
  const begin = new Date(`${start}T00:00:00`)
  const limit = new Date(begin)
  limit.setFullYear(limit.getFullYear() + 1)
  if (repeat === 'weekly') {
    let days = Array.isArray(fields.weekDays) ? fields.weekDays.map(Number).filter((d) => d >= 0 && d <= 6) : []
    if (!days.length) days = [begin.getDay()]
    for (let d = new Date(begin); d <= limit && out.length < 104; d.setDate(d.getDate() + 1)) {
      if (days.includes(d.getDay())) out.push(todayISO(d))
    }
    return out.length ? out : [start]
  }
  if (repeat === 'monthly') {
    const dayOfMonth = Math.min(31, Math.max(1, Number(fields.monthDay) || begin.getDate()))
    for (let i = 0; i < 12; i++) {
      const months = begin.getMonth() + i
      // Clamp to the last day of shorter months (e.g. day 31 -> Feb 28/29)
      // instead of skipping those months entirely.
      const lastDay = new Date(begin.getFullYear(), months + 1, 0).getDate()
      const d = new Date(begin.getFullYear(), months, Math.min(dayOfMonth, lastDay))
      if (d < begin) continue
      out.push(todayISO(d))
    }
    return out.length ? out : [start]
  }
  if (repeat === 'custom') {
    const step = Math.max(1, Math.min(365, Math.round(Number(fields.customDays) || 0)) || 7)
    for (let d = new Date(begin); d <= limit && out.length < 52; d.setDate(d.getDate() + step)) {
      out.push(todayISO(d))
    }
    return out.length ? out : [start]
  }
  return [start]
}

function normalizeIncome(rec) {
  return { ...baseRecord(rec), ...normalizeRecurrence(rec), sourceId: str(rec.sourceId, 60) }
}

function normalizeExpense(rec) {
  return { ...baseRecord(rec), ...normalizeRecurrence(rec), categoryId: str(rec.categoryId, 60) }
}

function normalizeRecurrence(rec) {
  const repeat = ['weekly', 'monthly', 'custom'].includes(rec.repeat) ? rec.repeat : 'none'
  return {
    repeat,
    repeatGroupId: str(rec.repeatGroupId, 60),
    weekDays: Array.isArray(rec.weekDays) ? rec.weekDays.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6) : [],
    monthDay: Math.min(31, Math.max(0, Number(rec.monthDay) || 0)),
    customDays: Math.min(365, Math.max(0, Number(rec.customDays) || 0)),
    excepted: rec.excepted === true,
    skipped: rec.skipped === true
  }
}

function normalizeTransfer(rec) {
  const money = moneyFields(rec)
  const originalFee = rec.originalFee != null ? Math.abs(parseMoney(rec.originalFee)) : Math.abs(parseMoney(rec.fee))
  const fee = money.currency && money.rate > 0 && rec.originalFee != null
    ? round2(originalFee * money.rate)
    : Math.abs(parseMoney(rec.fee))
  return {
    id: rec.id || uid('tr'),
    accountId: str(rec.accountId, 60),
    ...money,
    fee,
    originalFee,
    fromId: str(rec.fromId, 60),
    toId: str(rec.toId, 60),
    // A transfer snapshots both sides: what was left in `from` and what landed
    // in `to`, after the amount and the fee were applied.
    fromBalanceAfter: storedBalance(rec.fromBalanceAfter),
    toBalanceAfter: storedBalance(rec.toBalanceAfter),
    attachment: normalizeAttachment(rec.attachment),
    date: isValidISO(rec.date) ? rec.date : todayISO(),
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(rec.time || '')) ? rec.time : nowTime(),
    note: str(rec.note, 400),
    pending: rec.pending === true,
    releasedDate: isValidISO(rec.releasedDate) ? rec.releasedDate : '',
    createdAt: rec.createdAt || new Date().toISOString()
  }
}

function normalizeAsset(asset) {
  const selling = parseMoney(asset.sellingPrice)
  return {
    id: asset.id || uid('a'),
    accountId: str(asset.accountId, 60),
    name: str(asset.name, 120) || 'Asset',
    buyingPrice: Math.abs(parseMoney(asset.buyingPrice)),
    sellingPrice: Math.abs(selling),
    // Only the "sold" tick marks an asset sold — a filled-in selling price on
    // its own no longer flips it, so unticking the box actually keeps it unsold.
    sold: asset.sold === true,
    walletId: str(asset.walletId, 60),
    date: isValidISO(asset.date) ? asset.date : '',
    sort: str(asset.sort, 40),
    note: str(asset.note, 400)
  }
}

// The four ways money moves for a debt:
//   Lent    — you hand money from a wallet to a person (to be collected back).
//   Collect — that person pays you back into the wallet.
//   Borrow  — you take money from a person into a wallet (to be returned).
//   Return  — you pay that person back from the wallet.
// Lent/Return take money OUT of the wallet; Collect/Borrow bring money IN.
const DEBT_DIRECTIONS = ['Lent', 'Collect', 'Borrow', 'Return']
const DEBT_WALLET_SIGN = { Lent: -1, Collect: 1, Borrow: 1, Return: -1 }

// Map a free-text Type / Status column onto one of the four debt directions.
function debtDirectionFrom(value) {
  const raw = String(value == null ? '' : value).toLowerCase()
  if (raw.includes('borrow')) return 'Borrow'
  if (raw.includes('return')) return 'Return'
  if (raw.includes('collect')) return 'Collect'
  return 'Lent'
}

function normalizeDebt(debt) {
  const direction = DEBT_DIRECTIONS.includes(debt.direction) ? debt.direction : 'Lent'
  const linked = direction === 'Collect' || direction === 'Return'
  return {
    id: debt.id || uid('d'),
    accountId: str(debt.accountId, 60),
    // A short description of what the debt was for, plus a phone / reference
    // number kept with the person.
    name: str(debt.name != null ? debt.name : debt.description, 120),
    person: str(debt.person, 80) || 'Someone',
    number: str(debt.number, 40),
    ...moneyFields(debt),
    direction,
    // A Collect points at the Lent it settles; a Return at the Borrow. The
    // Lent / Borrow itself carries no parent.
    parentId: linked ? str(debt.parentId, 60) : '',
    // Lent / Borrow only: leave the chosen wallet's balance alone. A linked
    // Collect / Return follows its parent's choice (see debtAffectsWallet).
    excludeFromWallet: !linked && debt.excludeFromWallet === true,
    walletId: str(debt.walletId, 60),
    date: isValidISO(debt.date) ? debt.date : '',
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(debt.time || '')) ? debt.time : '',
    expectedDate: isValidISO(debt.expectedDate) ? debt.expectedDate : '',
    property: Boolean(debt.property),
    note: str(debt.note, 300),
    attachment: normalizeAttachment(debt.attachment),
    settled: debt.settled === true
  }
}

// A goal with no month applies to every month; otherwise it is pinned to a
// single YYYY-MM key and only counts expenses inside that month.
function normalizeGoalMonth(value) {
  const raw = str(value, 7)
  if (!/^\d{4}-\d{2}$/.test(raw)) return ''
  return Number(raw.slice(5)) >= 1 && Number(raw.slice(5)) <= 12 ? raw : ''
}

// A goal is an optional monthly spending limit. It can watch every expense,
// or only those hitting one wallet / one category. `strict` goals refuse the
// expense entirely; soft goals just ask for confirmation. `month` pins the goal
// to one month — empty means "every month".
function normalizeGoal(goal) {
  return {
    id: goal.id || uid('g'),
    accountId: str(goal.accountId, 60),
    name: str(goal.name, 60) || 'Monthly goal',
    limit: Math.max(0, parseMoney(goal.limit)),
    walletId: str(goal.walletId, 60),
    categoryId: str(goal.categoryId, 60),
    month: normalizeGoalMonth(goal.month),
    strict: goal.strict !== false,
    createdAt: goal.createdAt || new Date().toISOString()
  }
}

function defaultState() {
  return {
    version: 1,
    // `rates` maps an ISO currency code to what one unit costs in the main
    // currency. `exchangeRate`/`rateUpdatedAt` stay as the mirrored entry for
    // the secondary currency, so older backups keep working.
    settings: {
      currency: '$',
      theme: 'dark',
      mainCurrency: 'EGP',
      secondaryCurrency: '$',
      // Currencies the owner has typed in that are not in the built-in list.
      // Keeping them here means a custom code stays selectable and rate-editable
      // even after the wallet or transaction that first used it is deleted.
      knownCurrencies: [],
      rates: {},
      exchangeRate: null,
      rateUpdatedAt: '',
      ratesUpdatedAt: '',
      pendingAffectsBalance: false,
      reminderEnabled: false,
      reminderTime: '20:00',
      activeAccountId: ''
    },
    accounts: [],
    wallets: [],
    categories: [],
    sources: [],
    goals: [],
    incomes: [],
    expenses: [],
    transfers: [],
    assets: [],
    debts: []
  }
}

// A brand-new install starts with no sample data at all: no wallets, budgets,
// income sources, goals or transactions. Only the default settings remain.
function emptyState() {
  const fresh = defaultState()
  return {
    ...fresh,
    accounts: [],
    wallets: [],
    categories: [],
    sources: [],
    goals: [],
    incomes: [],
    expenses: [],
    transfers: [],
    assets: [],
    debts: []
  }
}

// Only positive numbers survive, and they are stored under the currency's ISO
// code so a symbol ("$") and its code ("USD") share one entry.
function normalizeRates(raw) {
  const out = {}
  if (raw && typeof raw === 'object') {
    Object.keys(raw).forEach((key) => {
      const code = currencyCode(key)
      const value = Number(raw[key])
      if (code && Number.isFinite(value) && value > 0) out[code] = roundRate(value)
    })
  }
  return out
}

function migrate(raw) {
  if (!raw || typeof raw !== 'object') return defaultState()
  const out = defaultState()
  out.settings = {
    currency: str(raw.settings && raw.settings.currency, 6) || '$',
    theme: raw.settings && raw.settings.theme === 'light' ? 'light' : 'dark',
    mainCurrency: str(raw.settings && raw.settings.mainCurrency, 12) || 'EGP',
    secondaryCurrency: str(raw.settings && raw.settings.secondaryCurrency, 12) || '$',
    knownCurrencies: [...new Set((Array.isArray(raw.settings && raw.settings.knownCurrencies)
      ? raw.settings.knownCurrencies : [])
      .map((c) => currencyCode(c)).filter(Boolean))].slice(0, 60),
    rates: normalizeRates(raw.settings && raw.settings.rates),
    exchangeRate: Number(raw.settings && raw.settings.exchangeRate) > 0 ? Number(raw.settings.exchangeRate) : null,
    rateUpdatedAt: str(raw.settings && raw.settings.rateUpdatedAt, 40),
    ratesUpdatedAt: str(raw.settings && raw.settings.ratesUpdatedAt, 40),
    pendingAffectsBalance: raw.settings && raw.settings.pendingAffectsBalance === true,
    reminderEnabled: raw.settings && raw.settings.reminderEnabled === true,
    reminderTime: (raw.settings && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw.settings.reminderTime || ''))) ? raw.settings.reminderTime : '20:00',
    activeAccountId: str(raw.settings && raw.settings.activeAccountId, 60)
  }
  // A saved single rate for the secondary currency becomes an entry in the map.
  const legacyCode = currencyCode(out.settings.secondaryCurrency)
  if (legacyCode && Number(out.settings.exchangeRate) > 0) {
    out.settings.rates[legacyCode] = roundRate(out.settings.exchangeRate)
  }
  // An explicitly present collection wins even when it is empty: a cleared
  // app (or a backup that deliberately holds none of something) must stay
  // empty instead of quietly growing the starter wallets back on reload.
  if (Array.isArray(raw.wallets)) out.wallets = raw.wallets.map(normalizeWallet)
  if (Array.isArray(raw.categories)) {
    const oldDefaultIcons = {
      other: ['tag', 'more'],
      debt: ['coins', 'handcoin'],
      dept: ['coins', 'handcoin'],
      subscription: ['tv', 'repeat']
    }
    out.categories = raw.categories.map((category) => {
      const normalized = normalizeCategory(category)
      const oldDefault = oldDefaultIcons[normalized.name.toLowerCase()]
      if (oldDefault && normalized.icon === oldDefault[0]) normalized.icon = oldDefault[1]
      return normalized
    })
  }
  if (Array.isArray(raw.sources)) out.sources = raw.sources.map(normalizeSource)
  out.accounts = Array.isArray(raw.accounts) ? raw.accounts.map(normalizeAccount) : []
  out.goals = Array.isArray(raw.goals) ? raw.goals.map(normalizeGoal) : []
  out.incomes = Array.isArray(raw.incomes) ? raw.incomes.map(normalizeIncome) : []
  out.expenses = Array.isArray(raw.expenses) ? raw.expenses.map(normalizeExpense) : []
  out.transfers = Array.isArray(raw.transfers) ? raw.transfers.map(normalizeTransfer) : []
  out.assets = Array.isArray(raw.assets) ? raw.assets.map(normalizeAsset) : []
  out.debts = Array.isArray(raw.debts) ? raw.debts.map(normalizeDebt) : []

  // Accounts are required. Legacy data (before accounts existed) is attached to a default account.
  const hasData = out.wallets.length || out.incomes.length || out.expenses.length || out.transfers.length || out.debts.length || out.assets.length || out.categories.length || out.sources.length || out.goals.length
  if (!out.accounts.length && hasData) {
    out.accounts = [normalizeAccount({ id: 'ac_default', name: 'Personal', type: 'personal' })]
  }
  if (!out.accounts.some((a) => a.id === out.settings.activeAccountId)) {
    out.settings.activeAccountId = out.accounts.length ? out.accounts[0].id : ''
  }
  const defaultAccountId = out.settings.activeAccountId || (out.accounts[0] && out.accounts[0].id) || ''
  const attachAccount = (list) => { list.forEach((r) => { if (r && !r.accountId) r.accountId = defaultAccountId }) }
  if (defaultAccountId) {
    attachAccount(out.wallets); attachAccount(out.categories); attachAccount(out.sources); attachAccount(out.goals)
    attachAccount(out.incomes); attachAccount(out.expenses); attachAccount(out.transfers); attachAccount(out.assets); attachAccount(out.debts)
  }
  // An old update path once let the same save run twice, which wrote the same
  // record twice and made the wallet charge it again. Drop exact doubles —
  // same kind, fields AND created within two seconds of each other — while
  // keeping the earliest copy, so genuine quick re-entries stay untouched.
  const dedupe = (list, keyFields) => {
    const seen = new Map()
    const kept = []
    list.forEach((rec) => {
      const key = keyFields.map((f) => String(rec[f] == null ? '' : rec[f])).join('|')
      const prior = seen.get(key)
      if (prior !== undefined) {
        const gap = Math.abs(new Date(rec.createdAt || 0).getTime() - new Date(list[prior].createdAt || 0).getTime())
        if (gap <= 2000) return
      }
      seen.set(key, kept.length)
      kept.push(rec)
    })
    return kept
  }
  out.incomes = dedupe(out.incomes, ['name', 'amount', 'date', 'time', 'walletId', 'sourceId', 'pending', 'releasedDate'])
  out.expenses = dedupe(out.expenses, ['name', 'amount', 'date', 'time', 'walletId', 'categoryId', 'pending', 'releasedDate'])
  out.transfers = dedupe(out.transfers, ['amount', 'fee', 'date', 'time', 'fromId', 'toId', 'pending', 'releasedDate'])
  return out
}

// ---------- persistence ----------
//
// The app keeps working the way it always has: mutate `state`, then call
// save(). Only the destination changed. save() marks the state dirty and lets a
// microtask write it, so the dozens of save() calls in a CSV import collapse
// into one pass and no screen ever waits on a disk write.

let state = emptyState()
let backend = null
let ready = false
let flushing = false
let flushQueued = false
let saveErrorHandler = null
let loadFailed = false
// Memoized derived lists for large datasets (20k+ transactions). Invalidated on any save/init/restore.
let txCache = null
function invalidateCaches() { txCache = null }
let bc = null
const syncId = Math.random().toString(36).slice(2)
function setupSync() {
  try {
    bc = new BroadcastChannel('pcf-sync')
    bc.onmessage = async (e) => {
      if (!e?.data || e.data.type !== 'changed' || e.data.from === syncId) return
      try {
        const loaded = await backend.load()
        if (loaded && loaded.data && typeof loaded.data === 'object') {
          state = migrate(loaded.data)
          hydrateAttachments(loaded.attachmentData)
          invalidateCaches()
          try { window.dispatchEvent(new CustomEvent('pcf:synced')) } catch {}
        }
      } catch {}
    }
  } catch { bc = null }
}
function postSync() { try { bc && bc.postMessage({ type: 'changed', from: syncId }) } catch {} }

function readLegacy() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function removeLegacy() {
  try {
    localStorage.removeItem(LOCAL_KEY)
  } catch {
    // Nothing to clean up.
  }
}

// Attachments are stored as Blobs; hydrate puts the bytes back into memory as
// data URLs so the rest of the app never has to think about it.
function hydrateAttachments(map) {
  if (!map) return
  const apply = (list) => (Array.isArray(list) ? list : []).forEach((rec) => {
    const att = rec && rec.attachment
    if (!att || !att.id) return
    const data = map.get(att.id)
    if (data) att.data = data
    else rec.attachment = null
  })
  apply(state.incomes)
  apply(state.expenses)
  apply(state.transfers)
  apply(state.debts)
}

async function init() {
  if (ready) return
  try {
    backend = await createBackend()
  } catch {
    backend = null
  }

  if (!backend) {
    ready = true
    return
  }

  try {
    const loaded = await backend.load()

    if (backend.kind === 'idb' && loaded.empty) {
      // First run on IndexedDB: adopt the existing localStorage save once,
      // then remove it only after the write has been read back successfully.
      const legacy = readLegacy()
      if (legacy) {
        state = migrate(legacy)
        await backend.save(state)
        const stored = await backend.count('wallets')
        if (stored === state.wallets.length) removeLegacy()
      } else {
        state = emptyState()
      }
      // The data URLs are already in memory; nothing to hydrate.
    } else if (loaded.data && typeof loaded.data === 'object') {
      state = migrate(loaded.data)
      hydrateAttachments(loaded.attachmentData)
    } else {
      state = emptyState()
    }
  } catch {
    // Never start empty on top of existing data. Fall back to the localStorage
    // copy and leave the IndexedDB contents untouched so a later fix can still
    // read them.
    loadFailed = true
    try {
      backend = createLocalBackend()
      const local = await backend.load()
      state = local.data ? migrate(local.data) : emptyState()
    } catch {
      state = emptyState()
    }
  }

  ready = true
  invalidateCaches()
  extendRecurringSeries()
  setupSync()
}

function reportSaveError(err) {
  if (typeof saveErrorHandler === 'function') {
    try { saveErrorHandler(err) } catch { /* the handler must never break saving */ }
  }
}

async function writeState() {
  if (!backend) return
  await backend.save(state)
  postSync()
}

function save() {
  if (!backend || !ready) return
  invalidateCaches()
  if (flushing) {
    flushQueued = true
    return
  }
  flushing = true
  // A microtask runs once the current synchronous burst is done, so a loop of
  // save() calls writes once, and render() is never blocked.
  Promise.resolve().then(async () => {
    try {
      await writeState()
    } catch (err) {
      reportSaveError(err)
    } finally {
      flushing = false
      if (flushQueued) {
        flushQueued = false
        save()
      }
    }
  })
}

// Used when the page is going away: write immediately instead of waiting.
async function flushNow() {
  if (!backend) return
  flushQueued = false
  try {
    await writeState()
  } catch (err) {
    reportSaveError(err)
  }
}

// A restore or a clear replaces every collection at once, so the next write
// must not trust the diff cache.
function saveAll() {
  invalidateCaches()
  if (backend && typeof backend.markForce === 'function') backend.markForce()
  save()
}

// Recurring income/expense series only pre-generate a limited window of dates
// when they are created (~12 months). Without this, a monthly salary would
// silently stop appearing after a year. Top up any series that is running low
// (or has run out) so it keeps repeating indefinitely. Series that were ended
// explicitly have repeat === 'none' on every record, so they are never topped
// back up.
function extendRecurringSeries() {
  const soon = todayISO(new Date(Date.now() + 60 * 24 * 60 * 60 * 1000))
  let changed = false
  const extend = (list, kind) => {
    const groups = new Map()
    list.forEach((rec) => {
      if (!rec.repeatGroupId || rec.repeat === 'none') return
      if (!groups.has(rec.repeatGroupId)) groups.set(rec.repeatGroupId, [])
      groups.get(rec.repeatGroupId).push(rec)
    })
    groups.forEach((recs) => {
      recs.sort((a, b) => (a.date < b.date ? -1 : 1))
      const last = recs[recs.length - 1]
      const futureCount = recs.filter((r) => !isDue(r)).length
      // Still has plenty of upcoming dates — nothing to do.
      if (futureCount > 0 && last.date >= soon) return
      const existing = new Set(recs.map((r) => r.date))
      const more = recurringDates({
        date: last.date,
        repeat: last.repeat,
        weekDays: last.weekDays,
        monthDay: last.monthDay,
        customDays: last.customDays
      }).filter((d) => d > last.date && !existing.has(d))
      more.forEach((date) => {
        const fresh = { ...last, id: '', date, createdAt: new Date().toISOString(), excepted: false, skipped: false }
        list.push(kind === 'income' ? normalizeIncome(fresh) : normalizeExpense(fresh))
        changed = true
      })
    })
  }
  extend(state.incomes, 'income')
  extend(state.expenses, 'expense')
  if (changed) save()
}


// ---------- lookups ----------

function walletName(id) {
  const w = state.wallets.find((item) => item.id === id)
  return w ? w.name : ''
}
function categoryName(id) {
  const c = state.categories.find((item) => item.id === id)
  return c ? c.name : ''
}
function sourceName(id) {
  const s = state.sources.find((item) => item.id === id)
  return s ? s.name : ''
}

function findByName(list, name) {
  const key = normName(name)
  return list.find((item) => normName(item.name) === key) || null
}

function ensureWallet(name) {
  const clean = str(name, 60)
  if (!clean) return ''
  const found = findByName(state.wallets, clean)
  if (found) return found.id
  const created = normalizeWallet({ name: clean })
  state.wallets.push(created)
  return created.id
}

function ensureCategory(name) {
  let clean = str(name, 40)
  if (!clean) return ''
  const alias = CATEGORY_ALIASES[normName(clean)]
  if (alias) clean = alias
  const found = findByName(state.categories, clean)
  if (found) return found.id
  const created = normalizeCategory({ name: clean }, state.categories.length)
  state.categories.push(created)
  return created.id
}

function ensureSource(name) {
  const clean = str(name, 60)
  if (!clean) return ''
  const found = findByName(state.sources, clean)
  if (found) return found.id
  const created = normalizeSource({ name: clean })
  state.sources.push(created)
  return created.id
}

// A transaction in a currency the wallet does not hold yet gives that wallet a
// new (third, fourth, …) balance, marked to count towards the total. The code is
// also remembered as a known currency so it stays selectable and rate-editable
// even when no record uses it any more.
function ensureWalletCurrency(walletId, currency) {
  const code = currencyCode(currency)
  if (!code || !walletId || code === currencyCode(state.settings.mainCurrency)) return false
  const wallet = state.wallets.find((w) => w.id === walletId)
  if (!wallet) return false
  if (!Array.isArray(wallet.currencies)) wallet.currencies = []
  let created = false
  if (!wallet.currencies.some((c) => currencyCode(c.code) === code)) {
    wallet.currencies.push({ code, start: 0, include: true })
    created = true
  }
  if (!(state.settings.knownCurrencies || []).includes(code)) {
    state.settings.knownCurrencies = [...(state.settings.knownCurrencies || []), code]
    created = true
  }
  return created
}

// ---------- computed ----------

// Rates can be small (1 EGP is a fraction of a cent), so they keep more
// decimals than money does.
function roundRate(n) {
  return Math.round((Number(n) || 0) * 1000000) / 1000000
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

// What one unit of `currency` costs in the main currency, or 0 when the rate
// has not been saved yet.
function currencyRate(currency) {
  const code = currencyCode(currency)
  if (!code) return 0
  const main = currencyCode(state.settings.mainCurrency)
  if (main && code === main) return 1
  const saved = Number(state.settings.rates && state.settings.rates[code])
  // The single secondary-currency rate is honoured for older saved data.
  if (saved > 0) return saved
  if (code === currencyCode(state.settings.secondaryCurrency) && Number(state.settings.exchangeRate) > 0) {
    return Number(state.settings.exchangeRate)
  }
  return 0
}

// Currencies worth fetching a rate for: the secondary currency, every currency
// a wallet keeps a second balance in, and anything already saved.
function rateCurrencies() {
  const main = currencyCode(state.settings.mainCurrency)
  const codes = new Set()
  const add = (code) => {
    if (code && (!main || code !== main)) codes.add(code)
  }
  add(currencyCode(state.settings.secondaryCurrency))
  // Every currency a wallet holds gets a rate row, even at zero: the owner can
  // save the rate before the first income or expense arrives in it.
  state.wallets.forEach((w) => {
    walletCurrencies(w.id).forEach((c) => add(currencyCode(c.code)))
  })
  ;(state.settings.knownCurrencies || []).forEach(add)
  // A transaction saved in another currency keeps its own rate, but the rate is
  // still offered in Settings so it can be edited or fetched again.
  const addRecords = (list) => list.forEach((r) => {
    if (parseMoney(r.originalAmount) !== 0) add(currencyCode(r.currency))
  })
  addRecords(state.incomes)
  addRecords(state.expenses)
  addRecords(state.transfers)
  addRecords(state.debts)
  Object.keys(state.settings.rates || {}).forEach(add)
  return [...codes]
}

// Convert an amount in `currency` into the app's main currency using the rate
// saved in Settings. Returns null when no rate is known for that currency, so
// callers can say so instead of silently adding a wrong number. An amount with
// no currency at all is already in the main currency.
function toMainCurrency(amount, currency) {
  const value = parseMoney(amount)
  const from = str(currency, 12)
  if (!from) return value
  const main = str(state.settings.mainCurrency, 12)
  if (from === main || currencyCode(from) === currencyCode(main)) return value
  const rate = currencyRate(from)
  if (rate <= 0) return null
  return round2(value * rate)
}

// Convert an amount the user typed in `currency` into main money, using a
// freshly typed rate when the saved one is missing. Returns null when no rate
// is known at all, so the sheet can ask for one instead of saving a wrong
// number.
function convertAmount(amount, currency, rateOverride) {
  const value = Math.abs(parseMoney(amount))
  const code = currencyCode(currency)
  if (!code) return { amount: value, originalAmount: value, currency: '', rate: 0 }
  const mainCode = currencyCode(state.settings.mainCurrency)
  if (mainCode && code === mainCode) {
    return { amount: value, originalAmount: value, currency: state.settings.mainCurrency, rate: 1 }
  }
  const typed = Number(rateOverride)
  const rate = typed > 0 ? typed : currencyRate(code)
  if (!(rate > 0)) return null
  return { amount: round2(value * rate), originalAmount: value, currency: code, rate }
}

// ---------- debt linking ----------

// A Collect / Return may be linked to the Lent / Borrow it settles.
function debtParent(debt) {
  if (!debt || !debt.parentId) return null
  return state.debts.find((d) => d.id === debt.parentId) || null
}

// Whether a debt record moves the wallet it points at. A linked Collect /
// Return follows its parent's "exclude from wallet" choice, so money that never
// left the wallet is never added back into it either.
function debtAffectsWallet(debt) {
  if (!debt) return false
  if (debt.direction === 'Collect' || debt.direction === 'Return') {
    const parent = debtParent(debt)
    return parent ? parent.excludeFromWallet !== true : true
  }
  return debt.excludeFromWallet !== true
}

// How much of a Lent / Borrow has been collected / returned so far. `excludeId`
// leaves one record out, so an edited Collect sees the room it itself occupies.
function debtSettledAmount(id, excludeId) {
  return round2(state.debts
    .filter((d) => d.parentId === id && d.id !== excludeId && (d.direction === 'Collect' || d.direction === 'Return'))
    .reduce((sum, d) => sum + d.amount, 0))
}

function debtRemaining(debtOrId, excludeId) {
  const debt = typeof debtOrId === 'string'
    ? state.debts.find((d) => d.id === debtOrId)
    : debtOrId
  if (!debt) return 0
  if (debt.direction !== 'Lent' && debt.direction !== 'Borrow') return debt.amount
  return round2(Math.max(0, debt.amount - debtSettledAmount(debt.id, excludeId)))
}

// A Lent / Borrow is Done once nothing is left to collect / return.
function debtStatus(debt) {
  if (!debt || (debt.direction !== 'Lent' && debt.direction !== 'Borrow')) return 'Done'
  return debtRemaining(debt) <= 0.005 ? 'Done' : 'Open'
}

// A debt record with the running figures the screens show.
function debtWithProgress(debt) {
  const parent = debtParent(debt)
  return {
    ...debt,
    settled: debtSettledAmount(debt.id),
    remaining: debtRemaining(debt),
    status: debtStatus(debt),
    parentPerson: parent ? parent.person : '',
    parentName: parent ? parent.name : ''
  }
}

function walletBalance(id) {
  const wallet = state.wallets.find((w) => w.id === id)
  if (!wallet) return 0
  let total = parseMoney(wallet.start)
  state.incomes.forEach((r) => {
    if (r.walletId === id && isDue(r) && isActive(r) && recordCounts(r)) total += r.amount
  })
  state.expenses.forEach((r) => {
    if (r.walletId === id && isDue(r) && isActive(r) && recordCounts(r)) total -= r.amount
  })
  state.transfers.forEach((t) => {
    if (!recordCounts(t) || !isDue(t)) return
    if (t.fromId === id) total -= t.amount + t.fee
    if (t.toId === id) total += t.amount
  })
  state.assets.forEach((a) => {
    if (a.walletId !== id) return
    total -= a.buyingPrice
    if (a.sold) total += a.sellingPrice
  })
  state.debts.forEach((d) => {
    if (d.walletId !== id) return
    if (!debtAffectsWallet(d)) return
    total += (DEBT_WALLET_SIGN[d.direction] || -1) * d.amount
  })
  return round2(total)
}

// Freeze the wallet balance(s) into a transaction at the moment it is saved.
// The figures are permanent: editing anything later — including the amount —
// keeps the original snapshot instead of rewriting history.
function stampBalanceAfter(rec, kind) {
  if (!rec) return
  if (kind === 'transfer') {
    rec.fromBalanceAfter = walletBalance(rec.fromId)
    rec.toBalanceAfter = walletBalance(rec.toId)
  } else {
    rec.balanceAfter = walletBalance(rec.walletId)
  }
}

// Delete changes the balance of every later transaction. Replay the ledger in
// date order and re-freeze each snapshot at the point its own record hit the
// wallet, so the newest card shows the true balance after the deletion.
function refreshBalanceSnapshots() {
  const events = []
  // Clear stale snapshots first so records that no longer count (pending/skipped/excluded by date rules)
  // don't keep an old frozen balance.
  state.incomes.forEach((r) => { r.balanceAfter = null })
  state.expenses.forEach((r) => { r.balanceAfter = null })
  state.transfers.forEach((t) => { t.fromBalanceAfter = null; t.toBalanceAfter = null })
  state.debts.forEach((d) => { d.balanceAfter = null })
  const push = (rec, walletId, delta, snapshotKey) => {
    if (!walletId || !isDue(rec) || !isActive(rec) || !recordCounts(rec)) return
    events.push({
      rec,
      walletId,
      delta,
      snapshotKey,
      date: effectiveDate(rec) || '',
      time: String(rec.time || ''),
      createdAt: String(rec.createdAt || '')
    })
  }
  state.incomes.forEach((r) => push(r, r.walletId, r.amount, 'balanceAfter'))
  state.expenses.forEach((r) => push(r, r.walletId, -r.amount, 'balanceAfter'))
  state.transfers.forEach((t) => {
    push(t, t.fromId, -(t.amount + t.fee), 'fromBalanceAfter')
    push(t, t.toId, t.amount, 'toBalanceAfter')
  })
  state.assets.forEach((a) => push(a, a.walletId, -a.buyingPrice + (a.sold ? a.sellingPrice : 0), ''))
  state.debts.forEach((d) => {
    if (!debtAffectsWallet(d)) return
    push(d, d.walletId, (DEBT_WALLET_SIGN[d.direction] || -1) * d.amount, 'balanceAfter')
  })
  events.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    if (a.time !== b.time) return a.time < b.time ? -1 : 1
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
    return 0
  })
  const running = new Map()
  state.wallets.forEach((w) => running.set(w.id, round2(parseMoney(w.start))))
  events.forEach((event) => {
    const value = round2((running.get(event.walletId) || 0) + event.delta)
    running.set(event.walletId, value)
    if (event.snapshotKey && event.rec) event.rec[event.snapshotKey] = value
  })
}

// The currencies a wallet holds: the ones configured on it, plus any currency
// an income/expense in that wallet used (so imported or hand-edited data never
// hides a balance). Main-currency records are excluded — they are already in
// walletBalance().
function walletCurrencies(id) {
  const wallet = state.wallets.find((w) => w.id === id)
  if (!wallet) return []
  const list = (Array.isArray(wallet.currencies) ? wallet.currencies : []).map((c) => ({ ...c }))
  const seen = new Set(list.map((c) => currencyCode(c.code)))
  const main = currencyCode(state.settings.mainCurrency)
  const addFrom = (records) => records.forEach((r) => {
    const code = currencyCode(r.currency)
    if (!code || code === main || seen.has(code)) return
    seen.add(code)
    list.push({ code, start: 0, include: true })
  })
  addFrom(state.incomes.filter((r) => r.walletId === id))
  addFrom(state.expenses.filter((r) => r.walletId === id))
  return list
}

// The balance in one of a wallet's currencies: its opening amount plus every
// counted income (+) / expense (−) typed in that currency. The same transactions
// also move the main balance through their converted `amount` — both balances
// change on purpose.
function walletCurrencyBalance(id, currency) {
  const wallet = state.wallets.find((w) => w.id === id)
  if (!wallet) return 0
  const code = currencyCode(currency)
  if (!code || code === currencyCode(state.settings.mainCurrency)) return 0
  const entry = walletCurrencies(id).find((c) => currencyCode(c.code) === code)
  let total = entry ? parseMoney(entry.start) : 0
  const move = (rec, sign) => {
    if (rec.walletId !== id || currencyCode(rec.currency) !== code) return 0
    if (!isDue(rec) || !isActive(rec) || !recordCounts(rec)) return 0
    return sign * Math.abs(parseMoney(rec.originalAmount))
  }
  state.incomes.forEach((r) => { total += move(r, 1) })
  state.expenses.forEach((r) => { total += move(r, -1) })
  return round2(total)
}

// What the wallet is worth in the MAIN currency: the running balance, the amount
// the owner allows themselves to use, and every other-currency balance whose
// "Add to total" mark is on. A currency with no known rate is left out, and an
// unmarked one is tracked but never converted into the total.
function walletTotal(id) {
  const wallet = state.wallets.find((w) => w.id === id)
  if (!wallet) return 0
  let total = walletBalance(id) + Math.max(0, parseMoney(wallet.allowable))
  walletCurrencies(id).forEach((c) => {
    if (c.include === false) return
    const converted = toMainCurrency(walletCurrencyBalance(id, c.code), c.code)
    if (converted !== null) total += converted
  })
  return round2(total)
}

// How much a wallet can cover: its running balance, the amount the owner allows
// themselves to use, and any second-currency balance converted at the saved
// rate. Transactions are checked against this, so the allowance is what lets an
// expense through even when the balance alone would not.
function walletSpendable(id) {
  return walletTotal(id)
}

// The same, minus an amount that is already counted in the wallet's balance —
// used when editing an existing expense.
function walletSpendableExcluding(id, amount) {
  return round2(walletSpendable(id) - Math.abs(parseMoney(amount)))
}

// Per-wallet parts of the total, so screens can show what it is made of and
// warn when a currency cannot be converted. Wallets marked excluded stay out of
// every piece — they are summed separately so screens can still say how much
// money is being left out.
function walletTotals() {
  const acc = { main: 0, allowable: 0, foreign: 0, unrated: 0, currencies: [], excluded: 0, excludedCount: 0 }
  const seen = {}
  state.wallets.filter(inCurrentAccount).forEach((w) => {
    if (w.excluded) {
      acc.excluded += walletTotal(w.id)
      acc.excludedCount += 1
      return
    }
    acc.main += walletBalance(w.id)
    acc.allowable += Math.max(0, parseMoney(w.allowable))
    walletCurrencies(w.id).forEach((item) => {
      const code = currencyCode(item.code)
      const amount = walletCurrencyBalance(w.id, item.code)
      if (!code || !amount) return
      if (!seen[code]) {
        seen[code] = { code, amount: 0, main: 0, rated: true, included: false }
        acc.currencies.push(seen[code])
      }
      const row = seen[code]
      row.amount += amount
      if (item.include !== false) {
        row.included = true
        const converted = toMainCurrency(amount, item.code)
        if (converted === null) { row.rated = false; acc.unrated += 1 }
        else row.main += converted
      }
    })
  })
  acc.currencies.forEach((c) => {
    c.amount = round2(c.amount)
    c.main = round2(c.main)
    if (c.rated) acc.foreign += c.main
  })
  return {
    main: round2(acc.main),
    allowable: round2(acc.allowable),
    foreign: round2(acc.foreign),
    unrated: acc.unrated,
    currencies: acc.currencies,
    excluded: round2(acc.excluded),
    excludedCount: acc.excludedCount
  }
}

function monthItems(month) {
  const inMonth = (date) => monthKey(date) === month
  return {
    incomes: state.incomes.filter((r) => inCurrentAccount(r) && inMonth(effectiveDate(r)) && isDue(r) && isActive(r) && recordCounts(r) && !walletExcluded(r)),
    expenses: state.expenses.filter((r) => inCurrentAccount(r) && inMonth(effectiveDate(r)) && isDue(r) && isActive(r) && recordCounts(r) && !walletExcluded(r)),
    transfers: state.transfers.filter((r) => inCurrentAccount(r) && inMonth(effectiveDate(r)) && isDue(r) && recordCounts(r))
  }
}

function monthSummary(month) {
  const { incomes, expenses } = monthItems(month)
  const income = incomes.reduce((sum, r) => sum + r.amount, 0)
  const expense = expenses.reduce((sum, r) => sum + r.amount, 0)
  const net = income - expense
  const rate = income > 0 ? Math.round((net / income) * 100) : (expense > 0 ? -100 : 0)
  return { month, income, expense, net, rate }
}

function categoryTotals(month) {
  const totals = {}
  state.expenses.forEach((r) => {
    if (!inCurrentAccount(r) || monthKey(effectiveDate(r)) !== month || !isDue(r) || !isActive(r) || !recordCounts(r) || walletExcluded(r)) return
    totals[r.categoryId] = (totals[r.categoryId] || 0) + r.amount
  })
  return totals
}

function sourceTotals(month) {
  const totals = {}
  state.incomes.forEach((r) => {
    if (!inCurrentAccount(r) || monthKey(effectiveDate(r)) !== month || !isDue(r) || !isActive(r) || !recordCounts(r) || walletExcluded(r)) return
    totals[r.sourceId] = (totals[r.sourceId] || 0) + r.amount
  })
  return totals
}

// ---------- goals ----------

// Expenses that fall inside a goal's scope during `month`.
function goalExpenses(goal, month) {
  return state.expenses.filter((r) => {
    if (monthKey(effectiveDate(r)) !== month || !isDue(r) || !isActive(r) || !recordCounts(r) || walletExcluded(r)) return false
    if (goal.walletId && r.walletId !== goal.walletId) return false
    if (goal.categoryId && r.categoryId !== goal.categoryId) return false
    return true
  })
}

function goalProgress(goal, month) {
  const spent = goalExpenses(goal, month).reduce((sum, r) => sum + r.amount, 0)
  const limit = Math.max(0, Number(goal.limit) || 0)
  const pct = limit > 0 ? Math.round((spent / limit) * 100) : 0
  return {
    spent,
    limit,
    pct,
    remaining: Math.max(0, limit - spent),
    over: Math.max(0, spent - limit),
    hit: limit > 0 && spent >= limit
  }
}

function goalScopeText(goal) {
  const bits = []
  bits.push(goal.walletId ? walletName(goal.walletId) : 'All wallets')
  if (goal.categoryId) bits.push(categoryName(goal.categoryId))
  return bits.join(' · ')
}

// Would saving this expense push any goal to (or past) its monthly limit?
// Returns one entry per affected goal so the UI can explain each one.
function goalsHitByExpense(fields, excludeTxId) {
  const amount = Math.abs(parseMoney(fields && fields.amount))
  if (!amount) return []
  // Spending from an excluded wallet counts towards no goal.
  if (walletExcluded(fields)) return []
  const start = isValidISO(fields && fields.date) ? fields.date : todayISO()
  // Editing an existing record only re-checks its own date; a brand new
  // recurring series is checked for every generated occurrence.
  const dates = excludeTxId
    ? [start]
    : recurringDates({ ...fields, date: start })
  const months = [...new Set(dates.map(monthKey))]
  const hits = []
  state.goals.forEach((goal) => {
    if (!goal.limit) return
    if (goal.walletId && goal.walletId !== str(fields && fields.walletId, 60)) return
    if (goal.categoryId && goal.categoryId !== str(fields && fields.categoryId, 60)) return
    let worst = null
    months.forEach((m) => {
      const spent = goalExpenses(goal, m)
        .filter((r) => r.id !== excludeTxId)
        .reduce((sum, r) => sum + r.amount, 0)
      const next = spent + amount
      if (next < goal.limit) return
      if (!worst || next - goal.limit > worst.over) {
        worst = { goal, month: m, spent, next, over: next - goal.limit, remaining: Math.max(0, goal.limit - spent) }
      }
    })
    if (worst) hits.push(worst)
  })
  return hits
}

function currentAccountId() { return str(state.settings.activeAccountId, 60) }
function inCurrentAccount(rec) {
  const id = currentAccountId()
  if (!id) return false
  return str(rec && rec.accountId, 60) === id
}

function allTransactions() {
  // Cache the merged+sorted list. With large histories (20k+ records) this avoids
  // rebuilding and re-sorting on every render/filter call. Invalidated on save/init.
  if (txCache) return txCache
  const list = []
  const acc = currentAccountId()
  if (!acc) { txCache = list; return list }
  for (let i = 0; i < state.incomes.length; i++) {
    const r = state.incomes[i]
    if (str(r.accountId, 60) === acc && isDue(r) && isActive(r) && recordCounts(r)) list.push({ ...r, kind: 'income', effDate: effectiveDate(r) })
  }
  for (let i = 0; i < state.expenses.length; i++) {
    const r = state.expenses[i]
    if (str(r.accountId, 60) === acc && isDue(r) && isActive(r) && recordCounts(r)) list.push({ ...r, kind: 'expense', effDate: effectiveDate(r) })
  }
  for (let i = 0; i < state.transfers.length; i++) {
    const t = state.transfers[i]
    if (str(t.accountId, 60) === acc && isDue(t) && recordCounts(t)) list.push({ ...t, kind: 'transfer', effDate: effectiveDate(t) })
  }
  list.sort((a, b) => {
    const da = a.effDate || a.date
    const db = b.effDate || b.date
    return da === db
      ? String(b.time || '').localeCompare(String(a.time || ''))
      : (da < db ? 1 : -1)
  })
  txCache = list
  return list
}

function byDateTimeAsc(a, b) {
  return a.date === b.date
    ? String(a.time || '').localeCompare(String(b.time || ''))
    : (a.date < b.date ? -1 : 1)
}

function allScheduleGroups(kind) {
  const records = (kind === 'income' ? state.incomes : state.expenses).filter(inCurrentAccount)
  const groups = new Map()

  records.forEach((record) => {
    if (!record.repeatGroupId || record.repeat === 'none') return
    if (!groups.has(record.repeatGroupId)) {
      groups.set(record.repeatGroupId, { id: record.repeatGroupId, kind, repeat: record.repeat, records: [] })
    }
    groups.get(record.repeatGroupId).records.push(record)
  })

  const legacyGroups = new Map()
  records.forEach((record) => {
    if (record.repeatGroupId) return
    const createdAt = String(record.createdAt || '').slice(0, 19)
    const signature = JSON.stringify([
      createdAt,
      record.name,
      record.amount,
      record.walletId,
      kind === 'income' ? record.sourceId : record.categoryId
    ])
    if (!legacyGroups.has(signature)) legacyGroups.set(signature, [])
    legacyGroups.get(signature).push(record)
  })
  legacyGroups.forEach((items, signature) => {
    if (items.length < 2 || new Set(items.map((item) => item.date)).size < 2) return
    if (!items.some((item) => !isDue(item))) return
    groups.set(`legacy-${kind}-${signature}`, { id: `legacy-${kind}-${signature}`, kind, repeat: 'scheduled', records: items })
  })

  return [...groups.values()].map((group) => {
    const future = group.records.filter((record) => !isDue(record)).sort(byDateTimeAsc)
    const upcoming = future.filter(isActive)
    return { ...group, future, upcoming, skipped: future.length - upcoming.length, next: upcoming[0] || future[0] }
  })
}

function repeatingSchedules(kind) {
  // Keep a schedule visible while any future occurrence remains (even if all of
  // them are currently skipped) so it can still be managed from the calendar.
  return allScheduleGroups(kind).filter((group) => group.future.length > 0)
}

function nextScheduledAt() {
  const now = new Date()
  const pending = [...state.incomes, ...state.expenses, ...state.transfers]
    .filter((record) => recordCounts(record) && isActive(record) && !isDue(record))
    .map((record) => new Date(`${effectiveDate(record)}T${record.time || '00:00'}:00`))
    .filter((date) => Number.isFinite(date.getTime()) && date > now)
  const earliest = pending.reduce((timestamp, date) => Math.min(timestamp, date.getTime()), Infinity)
  return Number.isFinite(earliest) ? earliest : null
}

// Roll-up of every debt transaction: what is still owed to you (Lent not yet
// collected) and what you still owe (Borrow not yet returned).
function debtSummary() {
  const totals = { Lent: 0, Collect: 0, Borrow: 0, Return: 0 }
  state.debts.filter(inCurrentAccount).forEach((d) => { totals[d.direction] = (totals[d.direction] || 0) + d.amount })
  return {
    lent: round2(totals.Lent),
    collected: round2(totals.Collect),
    borrowed: round2(totals.Borrow),
    returned: round2(totals.Return),
    outstanding: round2(Math.max(0, totals.Lent - totals.Collect)),
    payable: round2(Math.max(0, totals.Borrow - totals.Return))
  }
}

// Per-person roll-up so a Lent can be collected, or a Borrow returned, in as
// many pieces as needed — each Collect / Return simply reduces the balance for
// that person.
function debtPeople() {
  const rows = new Map()
  state.debts.filter(inCurrentAccount).forEach((d) => {
    const person = d.person || 'Someone'
    if (!rows.has(person)) {
      rows.set(person, { person, lent: 0, collected: 0, borrowed: 0, returned: 0, count: 0, last: '' })
    }
    const row = rows.get(person)
    row.count += 1
    if (d.direction === 'Lent') row.lent += d.amount
    else if (d.direction === 'Collect') row.collected += d.amount
    else if (d.direction === 'Borrow') row.borrowed += d.amount
    else if (d.direction === 'Return') row.returned += d.amount
    if ((d.date || '') > row.last) row.last = d.date || ''
  })
  return [...rows.values()].map((row) => ({
    ...row,
    lent: round2(row.lent),
    collected: round2(row.collected),
    borrowed: round2(row.borrowed),
    returned: round2(row.returned),
    receivable: round2(Math.max(0, row.lent - row.collected)),
    payable: round2(Math.max(0, row.borrowed - row.returned))
  }))
}

function netWorth() {
  const totals = walletTotals()
  const cash = round2(totals.main + totals.allowable + totals.foreign)
  const assets = state.assets.filter((a) => inCurrentAccount(a) && !a.sold).reduce((sum, a) => sum + a.buyingPrice, 0)
  // Only debts that moved a wallet are counted, so an "exclude from wallet"
  // Lent / Borrow never inflates or deflates the net worth.
  const counted = state.debts.filter((d) => inCurrentAccount(d) && debtAffectsWallet(d))
  const lent = counted.filter((d) => d.direction === 'Lent').reduce((sum, d) => sum + d.amount, 0)
  const collected = counted.filter((d) => d.direction === 'Collect').reduce((sum, d) => sum + d.amount, 0)
  const borrowed = counted.filter((d) => d.direction === 'Borrow').reduce((sum, d) => sum + d.amount, 0)
  const returned = counted.filter((d) => d.direction === 'Return').reduce((sum, d) => sum + d.amount, 0)
  const receivable = round2(Math.max(0, lent - collected))
  const payable = round2(Math.max(0, borrowed - returned))
  return {
    cash,
    ...totals,
    assets,
    receivable,
    payable,
    total: round2(cash + assets + receivable - payable)
  }
}

// ---------- formatting ----------

function formatMoney(value, withSign) {
  const n = Number(value) || 0
  const sign = n < 0 ? '-' : (withSign && n > 0 ? '+' : '')
  const abs = Math.abs(n)
  const formatted = abs.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${sign}${state.settings.currency || '$'}${formatted}`
}

function formatDate(dateISO) {
  if (!isValidISO(dateISO)) return 'No date'
  const d = new Date(`${dateISO}T00:00:00`)
  if (Number.isNaN(d.getTime())) return dateISO
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function monthLabel(month) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) return 'This month'
  const d = new Date(`${month}-01T00:00:00`)
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
}

// ---------- CSV ----------

function parseCSV(text) {
  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  const src = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        field += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field.length || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ''))
}

function objectRows(rows) {
  if (!rows.length) return []
  const header = rows[0].map((h) => String(h).trim().toLowerCase())
  return rows.slice(1).map((cells) => {
    const obj = {}
    header.forEach((key, i) => {
      obj[key] = cells[i] == null ? '' : cells[i]
    })
    return obj
  })
}

function pick(obj, ...keys) {
  for (const key of keys) {
    const found = Object.keys(obj).find((k) => k.replace(/\s+/g, ' ').toLowerCase() === key.toLowerCase())
    if (found !== undefined && obj[found] !== '') return obj[found]
  }
  return ''
}

function importWallets(text) {
  let created = 0
  objectRows(parseCSV(text)).forEach((row) => {
    const name = refName(pick(row, 'Name'))
    if (!name) return
    const opening = parseMoney(pick(row, 'Startup Balance'))
    const balance = parseMoney(pick(row, 'Balance'))
    const type = pick(row, 'Tybe', 'Type')
    const status = pick(row, 'Transaction Status')
    // The export's "Dollar Currency" column held a dollar *amount*, not a
    // currency — it lands in the wallet's second balance, in dollars.
    const dollarAmount = parseMoney(pick(row, 'Dollar Currency', 'Foreign Balance'))
    const existing = findByName(state.wallets, name)
    const payload = {
      name,
      type: WALLET_TYPES.includes(type) ? type : (existing ? existing.type : 'In Hand'),
      status: WALLET_STATUS.includes(status) ? status : (existing ? existing.status : 'Available'),
      start: opening || balance || (existing ? existing.start : 0),
      foreign: dollarAmount || (existing ? existing.foreign : 0),
      currency: dollarAmount ? '$' : (existing ? existing.currency : '')
    }
    if (existing) Object.assign(existing, normalizeWallet({ ...existing, ...payload }))
    else {
      state.wallets.push(normalizeWallet(payload))
      created += 1
    }
  })
  save()
  return created
}

function importIncome(text) {
  let created = 0
  objectRows(parseCSV(text)).forEach((row) => {
    const name = str(pick(row, 'Name'), 120)
    const amount = parseMoney(pick(row, 'Amount'))
    if (!name || !amount) return
    const walletId = ensureWallet(refName(pick(row, 'Wallet_I', 'Wallet')))
    const sourceId = ensureSource(refName(pick(row, 'Source')))
    state.incomes.push(normalizeIncome({
      name,
      amount,
      walletId,
      sourceId,
      date: parseDate(pick(row, 'Date', 'Income Recorded time')),
      note: str(pick(row, 'Details_I'), 400)
    }))
    created += 1
  })
  save()
  return created
}

function importExpense(text) {
  let created = 0
  objectRows(parseCSV(text)).forEach((row) => {
    const name = str(pick(row, 'Name'), 120)
    const amount = parseMoney(pick(row, 'Amount'))
    if (!name || !amount) return
    const walletId = ensureWallet(refName(pick(row, 'Wallet_E', 'Wallet')))
    const categoryId = ensureCategory(refName(pick(row, 'Catagories', 'Categories', 'Category')))
    state.expenses.push(normalizeExpense({
      name,
      amount,
      walletId,
      categoryId,
      date: parseDate(pick(row, 'Date', 'Expense Recorded time')),
      note: str(pick(row, 'Details_E', 'Details'), 400)
    }))
    created += 1
  })
  save()
  return created
}

function importTransfers(text) {
  let created = 0
  objectRows(parseCSV(text)).forEach((row) => {
    const amount = parseMoney(pick(row, 'Amount'))
    if (!amount) return
    const fromId = ensureWallet(refName(pick(row, 'From', 'Wallets from')))
    const toId = ensureWallet(refName(pick(row, 'To', 'Wallets to')))
    if (!fromId || !toId) return
    state.transfers.push(normalizeTransfer({
      amount,
      fromId,
      toId,
      date: parseDate(pick(row, 'Date', 'Realtime')),
      fee: parseMoney(pick(row, 'Fee Amount')),
      note: str(pick(row, 'Transfrer Transcation', 'Transfer Transaction'), 400)
    }))
    created += 1
  })
  save()
  return created
}

function importBudget(text) {
  let touched = 0
  objectRows(parseCSV(text)).forEach((row) => {
    const name = refName(pick(row, 'Categories', 'Category', 'Name'))
    if (!name) return
    const budget = parseMoney(pick(row, 'Budget'))
    const id = ensureCategory(name)
    const category = state.categories.find((c) => c.id === id)
    if (category) {
      category.budget = Math.max(0, budget)
      touched += 1
    }
  })
  save()
  return touched
}

function importDebts(text) {
  let created = 0
  objectRows(parseCSV(text)).forEach((row) => {
    const person = str(pick(row, 'Person'), 80)
    const amount = Math.abs(parseMoney(pick(row, 'Amount')))
    if (!person || !amount) return
    state.debts.push(normalizeDebt({
      person,
      name: str(pick(row, 'Description', 'Name'), 120),
      number: str(pick(row, 'Number', 'Phone'), 40),
      amount,
      direction: debtDirectionFrom(pick(row, 'Type', 'Status', 'Collect/Return')),
      walletId: ensureWallet(refName(pick(row, 'Wallets', 'Wallet'))),
      date: parseDate(pick(row, 'Date')),
      expectedDate: parseDate(pick(row, 'Expecting Date')),
      property: /yes/i.test(pick(row, 'Property')),
      settled: false
    }))
    created += 1
  })
  save()
  return created
}

// Auto-detect which exporter produced a CSV by its header row.
function detectKind(text) {
  const first = String(text || '').split('\n')[0].toLowerCase()
  if (first.includes('startup balance') || (first.includes('tybe') && first.includes('balance'))) return 'wallets'
  if (first.includes('wallet_i') || (first.includes('source') && first.includes('amount'))) return 'income'
  if (first.includes('wallet_e') || first.includes('catagories') || first.includes('category budget')) return 'expense'
  if (first.includes('wallets from') || (first.includes('from') && first.includes('to') && first.includes('amount'))) return 'transfer'
  if (first.includes('budget') && first.includes('categories')) return 'budget'
  if (first.includes('person') && first.includes('amount')) return 'debts'
  return ''
}

export function importCSVText(text) {
  const kind = detectKind(text)
  if (!kind) return { ok: false, reason: 'Could not recognise this CSV. Expected a Wallets, Income, Expense, Transfer or Budget export.' }
  let count = 0
  if (kind === 'wallets') count = importWallets(text)
  else if (kind === 'income') count = importIncome(text)
  else if (kind === 'expense') count = importExpense(text)
  else if (kind === 'transfer') count = importTransfers(text)
  else if (kind === 'budget') count = importBudget(text)
  else if (kind === 'debts') count = importDebts(text)
  if (count && kind !== 'wallets' && kind !== 'budget') refreshBalanceSnapshots()
  return { ok: true, kind, count }
}

// ---------- public API ----------

export const store = {
  todayISO,
  nowTime,
  isDue,
  monthKey,
  monthLabel,
  parseMoney,

  getState() {
    return state
  },
  getSettings() {
    return state.settings
  },
  setCurrency(value) {
    state.settings.currency = str(value, 6) || '$'
    save()
  },
  setMainCurrency(value) {
    state.settings.mainCurrency = str(value, 12) || 'EGP'
    // Every saved rate means "cost in the main currency", so they all stop
    // being valid the moment the main currency changes. Drop them and let the
    // rates be fetched again rather than converting with the wrong numbers.
    state.settings.rates = {}
    state.settings.ratesUpdatedAt = ''
    state.settings.exchangeRate = null
    state.settings.rateUpdatedAt = ''
    save()
  },
  setSecondaryCurrency(value) {
    state.settings.secondaryCurrency = str(value, 12) || '$'
    save()
  },
  // Register a currency code the built-in list does not know yet. Custom codes
  // stay in Settings so a rate can be saved for them and they remain selectable.
  addCurrency(value) {
    const code = currencyCode(value)
    if (!code) return ''
    if (!(state.settings.knownCurrencies || []).includes(code)) {
      state.settings.knownCurrencies = [...(state.settings.knownCurrencies || []), code]
      save()
    }
    return code
  },
  // Typed by hand when the online rate cannot be fetched — wallet balances in
  // another currency are converted with it. Anything invalid is ignored so a
  // stray keystroke can never wipe a working rate.
  setExchangeRate(value) {
    const n = Number(value)
    if (!Number.isFinite(n) || n <= 0) return
    state.settings.exchangeRate = roundRate(n)
    state.settings.rateUpdatedAt = new Date().toISOString()
    this.setRate(state.settings.secondaryCurrency, n)
  },
  // Save the rate for one currency by symbol or code. The secondary currency's
  // entry is mirrored onto the legacy single-rate fields so older saved data
  // and the Settings summary stay consistent.
  setRate(currency, value) {
    const code = currencyCode(currency)
    const n = Number(value)
    if (!code || !Number.isFinite(n) || n <= 0) return
    state.settings.rates[code] = roundRate(n)
    state.settings.ratesUpdatedAt = new Date().toISOString()
    if (code === currencyCode(state.settings.secondaryCurrency)) {
      state.settings.exchangeRate = state.settings.rates[code]
      state.settings.rateUpdatedAt = state.settings.ratesUpdatedAt
    }
    save()
  },
  getRates() {
    return { ...state.settings.rates }
  },
  rateFor(currency) {
    return currencyRate(currency)
  },
  rateCurrencies,
  rateUpdatedAt() {
    return state.settings.ratesUpdatedAt || state.settings.rateUpdatedAt || ''
  },
  // Fetch live rates for every currency the wallets use. One request against
  // the main currency gives all of them at once.
  async refreshRate() {
    const main = currencyCode(state.settings.mainCurrency) || 'EGP'
    const wanted = rateCurrencies()
    if (!wanted.length) return { ok: false, reason: 'No other currency in use' }
    try {
      const res = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(main)}`)
      const data = await res.json()
      if (data && data.result === 'success' && data.rates) {
        let updated = 0
        wanted.forEach((code) => {
          const perUnit = Number(data.rates[code])
          if (Number.isFinite(perUnit) && perUnit > 0) {
            state.settings.rates[code] = roundRate(1 / perUnit)
            updated += 1
          }
        })
        if (!updated) return { ok: false, reason: 'Rate not available' }
        state.settings.ratesUpdatedAt = new Date().toISOString()
        // Mirror the secondary currency onto the legacy single-rate fields.
        const secondaryCode = currencyCode(state.settings.secondaryCurrency)
        if (secondaryCode && state.settings.rates[secondaryCode]) {
          state.settings.exchangeRate = state.settings.rates[secondaryCode]
          state.settings.rateUpdatedAt = state.settings.ratesUpdatedAt
        }
        save()
        return { ok: true, count: updated }
      }
      return { ok: false, reason: 'Rate not available' }
    } catch {
      return { ok: false, reason: 'Offline' }
    }
  },
  getTheme() {
    return state.settings.theme
  },
  setTheme(mode) {
    state.settings.theme = mode === 'light' ? 'light' : 'dark'
    save()
  },
  setPendingAffectsBalance(value) {
    state.settings.pendingAffectsBalance = value === true
    save()
  },
  setReminder(enabled, time) {
    state.settings.reminderEnabled = enabled === true
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time || ''))) state.settings.reminderTime = time
    save()
  },
  recordCounts,
  walletExcluded,

  // Wallets
  getWallets() {
    return state.wallets.filter(inCurrentAccount).map((w) => ({ ...w, current: walletBalance(w.id) }))
  },
  findWallet(id) {
    return state.wallets.find((w) => w.id === id) || null
  },
  walletName,
  walletBalance,
  walletCurrencies,
  walletCurrencyBalance,
  walletTotal,
  walletSpendable,
  walletSpendableExcluding,
  walletTotals,
  toMainCurrency,
  convertAmount,
  currencyCode,
  // Every currency a transaction can be entered in, as unique ISO codes with
  // the main currency first.
  transactionCurrencyChoices() {
    const seen = new Set()
    const out = []
    const add = (value) => {
      const code = currencyCode(value)
      if (code && !seen.has(code)) {
        seen.add(code)
        out.push(code)
      }
    }
    add(state.settings.mainCurrency)
    CURRENCY_CHOICES.forEach(add)
    ;(state.settings.knownCurrencies || []).forEach(add)
    Object.keys(state.settings.rates || {}).forEach(add)
    add(state.settings.secondaryCurrency)
    // Keep an already-saved record's currency selectable even if it is no longer
    // in the built-in list.
    ;[...state.incomes, ...state.expenses, ...state.transfers, ...state.debts].forEach((r) => add(r.currency))
    return out
  },
  // Every currency the wallet form can offer: the built-in list plus the ones
  // configured in Settings, so a rate is always available for them.
  currencyChoices() {
    const extra = [
      state.settings.mainCurrency,
      state.settings.secondaryCurrency,
      ...[...(state.settings.knownCurrencies || []), ...rateCurrencies()].map((code) => {
        const symbol = Object.keys(CODE_BY_SYMBOL).find((key) => CODE_BY_SYMBOL[key] === code)
        return symbol || code
      })
    ]
    const all = CURRENCY_CHOICES.concat(extra).filter(Boolean)
    return all.filter((c, i) => all.indexOf(c) === i)
  },
  addWallet(fields) {
    const acc = currentAccountId()
    if (!acc) return null
    const wallet = normalizeWallet({ ...fields, accountId: acc })
    state.wallets.push(wallet)
    save()
    return wallet
  },
  updateWallet(id, fields) {
    const wallet = state.wallets.find((w) => w.id === id)
    if (!wallet) return
    const patch = { ...fields, id }
    // Keep the mirrors in step with the first currency row so an old caller that
    // only writes `foreign` / `currency` cannot resurrect a stale balance.
    if (Array.isArray(fields.currencies) && fields.currencies.length) {
      const first = normalizeWalletCurrency(fields.currencies[0])
      patch.foreign = first.start
      patch.currency = first.code
    }
    Object.assign(wallet, normalizeWallet({ ...wallet, ...patch }))
    save()
  },
  removeWallet(id) {
    state.wallets = state.wallets.filter((w) => w.id !== id)
    save()
  },
  // Nudge a wallet up (-1) or down (+1) in the list. The array order is what
  // every screen shows, so moving within it reorders the wallets everywhere.
  moveWallet(id, delta) {
    const from = state.wallets.findIndex((w) => w.id === id)
    if (from < 0) return
    const to = from + Math.sign(delta || 0)
    if (to < 0 || to >= state.wallets.length || to === from) return
    const [wallet] = state.wallets.splice(from, 1)
    state.wallets.splice(to, 0, wallet)
    save()
  },

  // Categories / budgets
  getCategories() {
    return state.categories.filter(inCurrentAccount).map((c) => ({ ...c }))
  },
  findCategory(id) {
    return state.categories.find((c) => c.id === id) || null
  },
  categoryName,
  addCategory(fields) {
    const acc = currentAccountId()
    if (!acc) return null
    const category = normalizeCategory({ ...fields, accountId: acc }, state.categories.filter(inCurrentAccount).length)
    state.categories.push(category)
    save()
    return category
  },
  updateCategory(id, fields) {
    const category = state.categories.find((c) => c.id === id)
    if (!category) return
    Object.assign(category, normalizeCategory({ ...category, ...fields, id }, state.categories.indexOf(category)))
    save()
  },
  removeCategory(id) {
    state.categories = state.categories.filter((c) => c.id !== id)
    state.expenses.forEach((e) => {
      if (e.categoryId === id) e.categoryId = ''
    })
    save()
  },

  // Income sources
  getSources() {
    return state.sources.filter(inCurrentAccount).map((s) => ({ ...s }))
  },
  sourceName,
  addSource(fields) {
    const acc = currentAccountId()
    if (!acc) return null
    const source = normalizeSource({ ...fields, accountId: acc })
    state.sources.push(source)
    save()
    return source
  },
  updateSource(id, fields) {
    const source = state.sources.find((s) => s.id === id)
    if (!source) return
    source.name = str(fields.name, 60) || source.name
    save()
  },
  removeSource(id) {
    state.sources = state.sources.filter((s) => s.id !== id)
    state.incomes.forEach((r) => {
      if (r.sourceId === id) r.sourceId = ''
    })
    save()
  },
  ensureSource,

  // Transactions
  getIncomes() {
    return state.incomes.filter(inCurrentAccount).slice().sort((a, b) => (a.date < b.date ? 1 : -1))
  },
  getExpenses() {
    return state.expenses.filter(inCurrentAccount).slice().sort((a, b) => (a.date < b.date ? 1 : -1))
  },
  getTransfers() {
    return state.transfers.filter(inCurrentAccount).slice().sort((a, b) => (a.date < b.date ? 1 : -1))
  },
  // Everything waiting to be released: transfers, income and expense that were
  // saved as pending. They stay out of balances and totals until released.
  getPending() {
    const rows = [
      ...state.transfers.filter((t) => inCurrentAccount(t) && t.pending).map((t) => ({ ...t, kind: 'transfer' })),
      ...state.incomes.filter((r) => inCurrentAccount(r) && r.pending).map((r) => ({ ...r, kind: 'income' })),
      ...state.expenses.filter((r) => inCurrentAccount(r) && r.pending).map((r) => ({ ...r, kind: 'expense' }))
    ]
    return rows.sort(byDateTimeAsc)
  },
  getTransactions() {
    return allTransactions()
  },
  getRepeatingSchedules(kind) {
    return repeatingSchedules(kind)
  },
  getSchedule(kind, groupId) {
    return allScheduleGroups(kind).find((group) => group.id === groupId) || null
  },
  skipTransaction(kind, id, skipped) {
    const target = this.findTransaction(kind, id)
    if (!target) return
    target.skipped = skipped !== false
    refreshBalanceSnapshots()
    save()
  },
  nextScheduledAt,
  isDue,
  findTransaction(kind, id) {
    if (kind === 'income') return state.incomes.find((r) => r.id === id) || null
    if (kind === 'expense') return state.expenses.find((r) => r.id === id) || null
    if (kind === 'transfer') return state.transfers.find((r) => r.id === id) || null
    return null
  },
  releasePendingRecords(items) {
    const today = todayISO()
    let n = 0
    ;(items || []).forEach(({ kind, id }) => {
      const target = this.findTransaction(kind, id)
      if (!target || !target.pending) return
      target.pending = false
      target.releasedDate = today
      n++
    })
    if (n) { refreshBalanceSnapshots(); save() }
    return n
  },
  deletePendingRecords(items) {
    let n = 0
    ;(items || []).forEach(({ kind, id }) => {
      if (kind === 'income') {
        const before = state.incomes.length
        state.incomes = state.incomes.filter((r) => !(r.id === id && r.pending))
        if (state.incomes.length !== before) n++
      } else if (kind === 'expense') {
        const before = state.expenses.length
        state.expenses = state.expenses.filter((r) => !(r.id === id && r.pending))
        if (state.expenses.length !== before) n++
      } else if (kind === 'transfer') {
        const before = state.transfers.length
        state.transfers = state.transfers.filter((r) => !(r.id === id && r.pending))
        if (state.transfers.length !== before) n++
      }
    })
    if (n) { refreshBalanceSnapshots(); save() }
    return n
  },
  addIncome(fields) {
    const acc = currentAccountId()
    if (!acc) return null
    const dates = recurringDates(fields)
    const repeatGroupId = fields.repeat && fields.repeat !== 'none' ? uid('rp') : ''
    const made = dates.map((date, index) => normalizeIncome({ ...fields, accountId: acc, repeatGroupId, date, attachment: index === 0 ? fields.attachment : null, name: fields.name || sourceName(fields.sourceId) || 'Income' }))
    state.incomes.push(...made)
    made.forEach((rec) => ensureWalletCurrency(rec.walletId, rec.currency))
    made.forEach((rec) => stampBalanceAfter(rec, 'income'))
    save()
    return made[0]
  },
  addExpense(fields) {
    const acc = currentAccountId()
    if (!acc) return null
    const dates = recurringDates(fields)
    const repeatGroupId = fields.repeat && fields.repeat !== 'none' ? uid('rp') : ''
    const made = dates.map((date, index) => normalizeExpense({ ...fields, accountId: acc, repeatGroupId, date, attachment: index === 0 ? fields.attachment : null, name: fields.name || categoryName(fields.categoryId) || 'Expense' }))
    state.expenses.push(...made)
    made.forEach((rec) => ensureWalletCurrency(rec.walletId, rec.currency))
    made.forEach((rec) => stampBalanceAfter(rec, 'expense'))
    save()
    return made[0]
  },
  addTransfer(fields) {
    const acc = currentAccountId()
    if (!acc) return null
    const rec = normalizeTransfer({ ...fields, accountId: acc })
    state.transfers.push(rec)
    stampBalanceAfter(rec, 'transfer')
    save()
    return rec
  },
  updateTransaction(kind, id, fields) {
    const target = this.findTransaction(kind, id)
    if (!target) return
    if (kind === 'income') Object.assign(target, normalizeIncome({ ...target, ...fields, id }))
    else if (kind === 'expense') Object.assign(target, normalizeExpense({ ...target, ...fields, id }))
    else Object.assign(target, normalizeTransfer({ ...target, ...fields, id }))
    if ((kind === 'income' || kind === 'expense') && target.repeatGroupId && target.repeat !== 'none') target.excepted = true
    if (kind === 'income' || kind === 'expense') ensureWalletCurrency(target.walletId, target.currency)
    // Recompute frozen balance snapshots because edits (wallet/amount/date/pending) can shift history.
    refreshBalanceSnapshots()
    save()
  },
  updateSeries(kind, id, fields) {
    const target = this.findTransaction(kind, id)
    if (!target || !target.repeatGroupId || target.repeat === 'none') return this.updateTransaction(kind, id, fields)
    const groupId = target.repeatGroupId
    const fromDate = target.date
    const list = kind === 'income' ? state.incomes : state.expenses
    list.forEach((rec) => {
      if (rec.repeatGroupId !== groupId || rec.date < fromDate) return
      const patch = { ...rec }
      if (fields.name !== undefined) patch.name = fields.name
      if (fields.amount !== undefined) {
        patch.amount = fields.amount
        patch.originalAmount = fields.originalAmount
        patch.currency = fields.currency
        patch.rate = fields.rate
      }
      if (fields.time !== undefined) patch.time = fields.time
      if (fields.walletId !== undefined) patch.walletId = fields.walletId
      if (fields.note !== undefined) patch.note = fields.note
      if (fields.items !== undefined) patch.items = fields.items
      if (kind === 'income' && fields.sourceId !== undefined) patch.sourceId = fields.sourceId
      if (kind === 'expense' && fields.categoryId !== undefined) patch.categoryId = fields.categoryId
      patch.excepted = false
      Object.assign(rec, kind === 'income' ? normalizeIncome(patch) : normalizeExpense(patch))
      ensureWalletCurrency(rec.walletId, rec.currency)
    })
    // Amount/wallet/time changes affect frozen balance snapshots.
    refreshBalanceSnapshots()
    save()
  },
  removeTransaction(kind, id) {
    if (kind === 'transfer') {
      state.transfers = state.transfers.filter((t) => t.id !== id)
      refreshBalanceSnapshots()
      save()
      return
    }
    const list = kind === 'income' ? state.incomes : state.expenses
    const target = list.find((r) => r.id === id)
    const groupId = target && target.repeatGroupId ? target.repeatGroupId : ''
    if (kind === 'income') state.incomes = state.incomes.filter((r) => r.id !== id)
    else state.expenses = state.expenses.filter((r) => r.id !== id)
    // Removing the last upcoming occurrence of a series means the series is
    // finished — mark it ended so the auto-top-up never resurrects it.
    if (groupId) {
      const remaining = (kind === 'income' ? state.incomes : state.expenses).filter((r) => r.repeatGroupId === groupId)
      if (remaining.length && !remaining.some((r) => !isDue(r))) {
        remaining.forEach((r) => { r.repeat = 'none' })
      }
    }
    refreshBalanceSnapshots()
    save()
  },
  // End a whole recurring series: drop every upcoming occurrence and keep the
  // past ones (which already happened) as ordinary transactions.
  endSeries(kind, groupId) {
    const group = allScheduleGroups(kind).find((g) => g.id === groupId)
    if (!group) return 0
    const futureIds = new Set(group.future.map((r) => r.id))
    const groupIds = new Set(group.records.map((r) => r.id))
    const list = kind === 'income' ? state.incomes : state.expenses
    let removed = 0
    const kept = list.filter((r) => {
      if (futureIds.has(r.id)) {
        removed += 1
        return false
      }
      if (groupIds.has(r.id)) r.repeat = 'none'
      return true
    })
    if (kind === 'income') state.incomes = kept
    else state.expenses = kept
    save()
    return removed
  },
  ensureRecurring: extendRecurringSeries,

  // Accounts (personal / business)
  getAccounts() {
    return state.accounts.map((a) => ({ ...a }))
  },
  getActiveAccount() {
    return state.accounts.find((a) => a.id === state.settings.activeAccountId) || null
  },
  addAccount(fields) {
    const account = normalizeAccount(fields)
    state.accounts.push(account)
    if (!state.settings.activeAccountId || fields.active === true) state.settings.activeAccountId = account.id
    // First account on a fresh app: seed starter wallets/categories/sources for convenience.
    const accId = account.id
    const hasAnyData = state.wallets.length || state.categories.length || state.sources.length || state.incomes.length || state.expenses.length || state.transfers.length || state.debts.length || state.assets.length || state.goals.length
    if (state.accounts.length === 1 && !hasAnyData) {
      state.wallets = DEFAULT_WALLETS.map((w) => normalizeWallet({ ...w, accountId: accId }))
      state.categories = DEFAULT_CATEGORIES.map((c, i) => normalizeCategory({ ...c, accountId: accId }, i))
      state.sources = DEFAULT_SOURCES.map((name) => normalizeSource({ name, accountId: accId }))
    }
    save()
    return account
  },
  updateAccount(id, fields) {
    const account = state.accounts.find((a) => a.id === id)
    if (!account) return
    Object.assign(account, normalizeAccount({ ...account, ...fields, id }))
    if (fields.active === true) state.settings.activeAccountId = account.id
    save()
  },
  removeAccount(id) {
    state.accounts = state.accounts.filter((a) => a.id !== id)
    // Remove records that belonged to the deleted account.
    const keep = (r) => str(r.accountId, 60) !== id
    state.wallets = state.wallets.filter(keep)
    state.categories = state.categories.filter(keep)
    state.sources = state.sources.filter(keep)
    state.goals = state.goals.filter(keep)
    state.incomes = state.incomes.filter(keep)
    state.expenses = state.expenses.filter(keep)
    state.transfers = state.transfers.filter(keep)
    state.assets = state.assets.filter(keep)
    state.debts = state.debts.filter(keep)
    if (state.settings.activeAccountId === id) {
      state.settings.activeAccountId = state.accounts.length ? state.accounts[0].id : ''
    }
    refreshBalanceSnapshots()
    save()
  },
  setActiveAccount(id) {
    if (!state.accounts.some((a) => a.id === id)) return
    state.settings.activeAccountId = id
    save()
  },

  // Assets
  getAssets() {
    return state.assets.filter(inCurrentAccount).map((a) => ({ ...a }))
  },
  addAsset(fields) {
    const acc = currentAccountId()
    if (!acc) return null
    const asset = normalizeAsset({ ...fields, accountId: acc })
    state.assets.push(asset)
    save()
    return asset
  },
  updateAsset(id, fields) {
    const asset = state.assets.find((a) => a.id === id)
    if (!asset) return
    Object.assign(asset, normalizeAsset({ ...asset, ...fields, id }))
    save()
  },
  removeAsset(id) {
    state.assets = state.assets.filter((a) => a.id !== id)
    refreshBalanceSnapshots()
    save()
  },

  // Debts
  getDebts() {
    return state.debts.filter(inCurrentAccount).slice().sort((a, b) => {
      const da = a.date || ''
      const db = b.date || ''
      return da === db
        ? String(b.time || '').localeCompare(String(a.time || ''))
        : (da < db ? 1 : -1)
    }).map(debtWithProgress)
  },
  findDebt(id) {
    return state.debts.find((d) => d.id === id) || null
  },
  // The Lent / Borrow a new Collect / Return can be pointed at. Only the ones
  // with something left are offered, so a fully settled record disappears.
  openDebtParents(direction) {
    const want = direction === 'Collect' ? 'Lent' : 'Borrow'
    return state.debts
      .filter((d) => inCurrentAccount(d) && d.direction === want)
      .map(debtWithProgress)
      .filter((d) => d.status === 'Open' && d.remaining > 0.005)
  },
  debtRemaining,
  debtStatus,
  debtSettledAmount,
  addDebt(fields) {
    const acc = currentAccountId()
    if (!acc) return null
    const debt = normalizeDebt({ ...fields, accountId: acc })
    state.debts.push(debt)
    stampBalanceAfter(debt, 'debt')
    save()
    return debt
  },
  updateDebt(id, fields) {
    const debt = state.debts.find((d) => d.id === id)
    if (!debt) return
    Object.assign(debt, normalizeDebt({ ...debt, ...fields, id }))
    save()
  },
  removeDebt(id) {
    // A Lent / Borrow takes its Collect / Return records with it, otherwise they
    // would be left pointing at nothing.
    state.debts = state.debts.filter((d) => d.id !== id && d.parentId !== id)
    refreshBalanceSnapshots()
    save()
  },
  debtSummary,
  debtPeople,

  // Goals (optional monthly spending limits)
  getGoals(month) {
    const target = monthKey(month || todayISO())
    // Goals pinned to another month stay out of this view; goals without a
    // month are shown everywhere.
    return state.goals
      .filter((g) => inCurrentAccount(g) && (!g.month || g.month === target))
      .map((g) => ({ ...g, progress: goalProgress(g, target), scope: goalScopeText(g) }))
  },
  findGoal(id) {
    return state.goals.find((g) => g.id === id) || null
  },
  goalProgress,
  goalScopeText,
  goalsHitByExpense,
  addGoal(fields) {
    const acc = currentAccountId()
    if (!acc) return null
    const goal = normalizeGoal({ ...fields, accountId: acc })
    state.goals.push(goal)
    save()
    return goal
  },
  updateGoal(id, fields) {
    const goal = state.goals.find((g) => g.id === id)
    if (!goal) return
    Object.assign(goal, normalizeGoal({ ...goal, ...fields, id }))
    save()
  },
  removeGoal(id) {
    state.goals = state.goals.filter((g) => g.id !== id)
    save()
  },

  // Analytics
  monthSummary,
  categoryTotals,
  sourceTotals,
  netWorth,
  totalCash() {
    return state.wallets.filter((w) => !w.excluded).reduce((sum, w) => sum + walletBalance(w.id), 0)
  },
  // Last `count` months ending with the current month (oldest first).
  monthlyTrend(count = 6) {
    const out = []
    const byMonth = new Map()
    const now = new Date()
    for (let i = count - 1; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      const row = { month: key, label: d.toLocaleDateString(undefined, { month: 'short' }), income: 0, expense: 0, net: 0 }
      out.push(row)
      byMonth.set(key, row)
    }
    const add = (list, field) => {
      for (let i = 0; i < list.length; i++) {
        const r = list[i]
        if (!inCurrentAccount(r) || !isDue(r) || !isActive(r) || !recordCounts(r) || walletExcluded(r)) continue
        const row = byMonth.get(monthKey(effectiveDate(r)))
        if (row) row[field] += r.amount
      }
    }
    add(state.incomes, 'income')
    add(state.expenses, 'expense')
    out.forEach((row) => { row.net = row.income - row.expense })
    return out
  },
  // Everything that touched a wallet: incomes, expenses and both sides of a
  // transfer, with transfers tagged in/out relative to this wallet.
  walletTransactions(id) {
    const rows = []
    state.incomes.forEach((r) => {
      if (r.walletId === id && isDue(r) && isActive(r) && recordCounts(r)) rows.push({ ...r, kind: 'income', effDate: effectiveDate(r) })
    })
    state.expenses.forEach((r) => {
      if (r.walletId === id && isDue(r) && isActive(r) && recordCounts(r)) rows.push({ ...r, kind: 'expense', effDate: effectiveDate(r) })
    })
    state.transfers.forEach((t) => {
      if (isDue(t) && (t.fromId === id || t.toId === id)) rows.push({ ...t, kind: 'transfer', dir: t.toId === id ? 'in' : 'out', effDate: effectiveDate(t) })
    })
    state.debts.forEach((d) => {
      // Debts that were kept out of the wallet are not part of its history.
      if (d.walletId === id && isActive(d) && debtAffectsWallet(d)) rows.push({ ...debtWithProgress(d), kind: 'debt' })
    })
    return rows.sort((a, b) => {
      const da = a.effDate || a.date
      const db = b.effDate || b.date
      return da === db ? 0 : (da < db ? 1 : -1)
    })
  },

  // Formatting
  formatMoney,
  formatDate,

  // Data in/out
  importCSVText,
  importReport() {
    const id = currentAccountId()
    const pick = (list) => (Array.isArray(list) ? list : []).filter((r) => !id || str(r.accountId, 60) === id)
    return {
      wallets: pick(state.wallets).length,
      accounts: state.accounts.length,
      incomes: pick(state.incomes).length,
      expenses: pick(state.expenses).length,
      transfers: pick(state.transfers).length,
      categories: pick(state.categories).length,
      sources: pick(state.sources).length,
      goals: pick(state.goals).length,
      assets: pick(state.assets).length,
      debts: pick(state.debts).length
    }
  },
  exportBackup() {
    // Account-scoped backup: only the active account and its data.
    const acc = this.getActiveAccount()
    const id = acc ? acc.id : ''
    const pick = (list) => (Array.isArray(list) ? list : []).filter((r) => !id || str(r.accountId, 60) === id)
    const data = {
      ...state,
      accounts: acc ? [acc] : [],
      wallets: pick(state.wallets),
      categories: pick(state.categories),
      sources: pick(state.sources),
      goals: pick(state.goals),
      incomes: pick(state.incomes),
      expenses: pick(state.expenses),
      transfers: pick(state.transfers),
      assets: pick(state.assets),
      debts: pick(state.debts),
      settings: { ...state.settings, activeAccountId: id }
    }
    return JSON.stringify({ app: 'Personal Cash Flow', kind: 'account-backup', version: 2, exportedAt: new Date().toISOString(), accountId: id, accountName: acc ? acc.name : '', data }, null, 2)
  },
  importBackup(payload) {
    const data = payload && payload.data && typeof payload.data === 'object' ? payload.data : payload
    if (!data || typeof data !== 'object') return false
    const allowed = ['wallets', 'accounts', 'categories', 'sources', 'goals', 'incomes', 'expenses', 'transfers', 'assets', 'debts']
    if (!allowed.some((key) => Array.isArray(data[key]))) return false

    // New account-scoped backups merge into current app (upsert account data).
    if (payload && (payload.kind === 'account-backup' || payload.version === 2)) {
      const restored = migrate(data)
      allowed.forEach((key) => { if (Array.isArray(data[key]) && data[key].length === 0) restored[key] = [] })
      const acc = (restored.accounts && restored.accounts[0]) || null
      if (!acc) return false
      const accId = acc.id
      // Replace this account's records, keep other accounts.
      const keep = (r) => str(r.accountId, 60) !== accId
      state.accounts = state.accounts.filter((a) => a.id !== accId).concat([acc])
      state.wallets = state.wallets.filter(keep).concat(restored.wallets.map((r) => ({ ...r, accountId: accId })))
      state.categories = state.categories.filter(keep).concat(restored.categories.map((r) => ({ ...r, accountId: accId })))
      state.sources = state.sources.filter(keep).concat(restored.sources.map((r) => ({ ...r, accountId: accId })))
      state.goals = state.goals.filter(keep).concat(restored.goals.map((r) => ({ ...r, accountId: accId })))
      state.incomes = state.incomes.filter(keep).concat(restored.incomes.map((r) => ({ ...r, accountId: accId })))
      state.expenses = state.expenses.filter(keep).concat(restored.expenses.map((r) => ({ ...r, accountId: accId })))
      state.transfers = state.transfers.filter(keep).concat(restored.transfers.map((r) => ({ ...r, accountId: accId })))
      state.assets = state.assets.filter(keep).concat(restored.assets.map((r) => ({ ...r, accountId: accId })))
      state.debts = state.debts.filter(keep).concat(restored.debts.map((r) => ({ ...r, accountId: accId })))
      state.settings.activeAccountId = accId
      refreshBalanceSnapshots()
      saveAll()
      return true
    }

    // Legacy full backup: restore whole state.
    const restored = migrate(data)
    // migrate() falls back to the starter data when a collection is empty, so a
    // backup that deliberately holds none of something is restored exactly.
    allowed.forEach((key) => {
      if (Array.isArray(data[key]) && data[key].length === 0) restored[key] = []
    })
    state = restored
    saveAll()
    return true
  },
  // True "clear app data": every collection goes empty and only the default
  // settings survive. migrate() keeps an explicitly empty collection empty,
  // so this is also what comes back after the next reload.
  clearAll() {
    state = emptyState()
    saveAll()
  },

  // ---------- storage ----------
  init,
  flushNow,
  isReady() {
    return ready
  },
  loadFailed() {
    return loadFailed
  },
  storageKind() {
    return backend ? backend.kind : 'none'
  },
  onSaveError(handler) {
    saveErrorHandler = handler
  },
  storageInfo,
  requestPersistent,
  // What the attachment store holds, for the Data screen.
  attachmentStats() {
    let count = 0
    let bytes = 0
    const scan = (list) => (Array.isArray(list) ? list : []).forEach((rec) => {
      const att = rec && rec.attachment
      if (!att || !att.id) return
      count += 1
      bytes += Number(att.size) > 0 ? Number(att.size) : dataUrlSize(att.data)
    })
    scan(state.incomes)
    scan(state.expenses)
    scan(state.transfers)
    scan(state.debts)
    return { count, bytes }
  }
}

export default store
