import { store, WALLET_TYPES, WALLET_STATUS, WALLET_CURRENCY, WALLET_ICONS, WALLET_COLORS, CATEGORY_ICONS } from './store.js'
import { compressPdfFile } from './compress.js'
import { dataUrlSize, blobToDataUrl } from './storage.js'

const app = document.getElementById('app')

// Boot is asynchronous now: IndexedDB has to open (and, on the first run, adopt
// an existing localStorage save) before any screen can read the state. Until
// then render() shows a loading shell instead of an empty dashboard.
let appReady = false

let screen = 'home'
let modal = null
let modalPayload = null
let walletDetail = null
let deferredInstall = null
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; render() })
let month = store.monthKey(store.todayISO())
let txFilter = 'all'
let txPeriod = 'month'
// Activity list: free-text search, sort order and the optional wallet filter.
let txSearch = ''
let txSort = 'date-desc'
let txWallet = ''
// The Activity list shows a fixed page of 10; the pager surfaces the rest.
const TX_PAGE_SIZE = 10
let txPage = 1
// Debts and Receivables list: show 5 groups per page.
const DEBT_PAGE_SIZE = 5
let debtPage = 1
let pendingSelected = new Set()
// Wallet detail activity: show 6 transactions per page.
const WALLET_TX_PAGE_SIZE = 6
let walletTxPage = 1
// Budgets breakdown charts: 'month' or 'year' — Year makes the topbar arrows
// step twelve months at a time, like the Activity screen's year view.
let chartPeriod = 'month'
// Budgets screen: when on, every category / income source row shows its
// edit & delete controls instead of hiding them behind the edit form.
let budgetEdit = false
let dueRefreshTimer = null
// One hide-timer for the whole toast, so a second message shown while the
// first is still up is not cut short by the first message's timer.
let toastTimer = null
// Last outcome of "Check for update". It is kept in state and shown in the
// Backup row, because the toast only lives 1.9s — a check whose result only
// ever appears in a toast reads as "nothing happened".
let updateStatus = ''
let updateChecking = false
let calMonth = null
let calSelected = null
// Budgets tab: its own calendar month and selected day, kept apart from the
// breakdown charts' period so browsing days never changes the donut.
let budgetCal = null
let budgetCalDay = null
// When on, the Budget calendar and statistics ignore transactions in wallets
// marked "Exclude from total balance".
let budgetExcludeWallets = true
// Activity tab: which debt-person groups are expanded (collapsed by default).
let debtOpenPeople = new Set()
// More tab: which sections are expanded. Every section starts collapsed, so
// the tab opens as an index instead of one endless settings page — this set is
// what keeps a section open while you work inside it, because every action
// re-renders the whole screen.
let moreOpen = new Set()


const TUTORIAL_STEPS = [
  { title:'Welcome to Personal Cash Flow', body:'This guided tour shows every page and key feature. The app is frozen during the tour so you can look around safely. Use Next/Back, or Cancel anytime.', screen:'home', selector:'.hero' },
  { title:'Home / Total balance', body:'Home shows your total balance, net worth, and this month?s income, expense and save rate.', screen:'home', selector:'.hero' },
  { title:'Quick add tiles', body:'Tap Income or Expense here to add a record fast. (Frozen during tour.)', screen:'home', selector:'.hero-tiles' },
  { title:'Bottom navigation', body:'Use these tabs to move between Home, Activity, Wallets, Budgets, Plan and More.', screen:'home', selector:'.tabbar' },
  { title:'Add button (+)', body:'The + button opens quick actions for income, expense, transfer, debt and more.', screen:'home', selector:'.fab' },
  { title:'Add menu (overlay)', body:'This overlay lets you choose what to add. We?ll preview it, then continue.', screen:'home', modal:'choose', selector:'.sheet' },
  { title:'Activity', body:'Activity shows transactions (10 per page) with search, filters, sort, wallet filter, and month switching.', screen:'activity', selector:'.filter-bar' },
  { title:'Activity list & pages', body:'Transactions are grouped by date. Use pagination to surf pages.', screen:'activity', selector:'#tx-pager' },
  { title:'Debts and Receivables', body:'Track Lent/Collect/Borrow/Return. Groups are paged (5 per page) and can be settled over time.', screen:'activity', selector:'.debts-section' },
  { title:'Wallets', body:'Wallets hold balances (including other currencies), start/allowable amounts, and status. Tap a wallet for details.', screen:'wallets', selector:'.list' },
  { title:'Wallet detail & month switch', body:'Inside a wallet you can switch months and browse activity (6 per page) plus snapshots per transaction.', screen:'wallets', selector:'.topbar' },
  { title:'Budgets', body:'Budgets shows spending vs budget, breakdown charts, monthly calendar, and statistics.', screen:'budgets', selector:'.hero' },
  { title:'Budget breakdown & stats', body:'Charts and stats help you understand where money goes by month/year.', screen:'budgets', selector:'.chart-grid' },
  { title:'Plan', body:'Plan is where you manage Categories, Income Sources, Monthly Goals, Assets, Debts/Receivables and Repeated schedules (per account).', screen:'plan', selector:'.topbar' },
  { title:'Plan sections', body:'Open a section to add/edit categories, sources, goals, assets, debts and repeated income/expenses.', screen:'plan', selector:'.section' },
  { title:'More / Accounts', body:'More contains account settings, tutorial, preferences, currency, backup and updates. You must have an account before adding data.', screen:'more', selector:'.topbar' },
  { title:'Account settings', body:'Create/switch personal or business accounts. Data is attached to the active account.', screen:'more', selector:'[data-action="new-account"]' },
  { title:'Backup (account data)', body:'Export/restore backs up this account?s data (wallets, categories, sources, goals, assets, debts, transactions).', screen:'more', selector:'[data-action="export-backup"]' },
  { title:'Finished', body:'Tour complete. You can restart it anytime from More ? Tutorial. All app functions are now unfrozen.', screen:'home', selector:'.topbar' }
]

let tutorialStepIndex = -1
let tutorialPrevScreen = 'home'
let tutorialPrevModal = null
let tutorialPrevPayload = null

function currentTutorialStep() {
  return TUTORIAL_STEPS[Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, tutorialStepIndex))]
}

function tutorialCleanupTransient() {
  // close modals opened by tour
  if (modal && modal === 'choose') { modal = null; modalPayload = null }
}

function applyTutorialStep() {
  const step = currentTutorialStep()
  tutorialCleanupTransient()
  if (step.screen) screen = step.screen
  // open modal only for explicit modal steps
  if (step.modal) {
    modal = step.modal
    modalPayload = step.modal === 'choose' ? null : (step.payload || {})
  } else {
    modal = null
    modalPayload = null
  }
  render()
  positionTutorialSpotlight()
}

function ensureTutorialOverlay() {
  if (tutorialOverlay) return tutorialOverlay
  tutorialOverlay = document.createElement('div')
  tutorialOverlay.className = 'tutorial-root'
  tutorialOverlay.innerHTML = `
    <div class="tutorial-blocker" aria-hidden="true"></div>
    <div class="tutorial-spotlight" aria-hidden="true"></div>
    <div class="tutorial-card tutorial-float" role="dialog" aria-modal="true" aria-labelledby="tutorial-title">
      <div class="tutorial-top">
        <span class="tutorial-kicker" id="tutorial-kicker"></span>
        <button type="button" class="icon-btn sm" data-tutorial="close" aria-label="Close tutorial">${icon('close')}</button>
      </div>
      <h2 id="tutorial-title"></h2>
      <p class="tutorial-body" id="tutorial-body"></p>
      <p class="muted tight" id="tutorial-hint" style="margin:0 0 10px">App is frozen during tour. Use Next/Back or Cancel.</p>
      <div class="tutorial-dots" id="tutorial-dots" aria-hidden="true"></div>
      <div class="tutorial-actions">
        <button type="button" class="ghost-btn compact" data-tutorial="prev" id="tutorial-prev">Back</button>
        <button type="button" class="ghost-btn compact" data-tutorial="close">Cancel</button>
        <button type="button" class="primary-btn compact" data-tutorial="next" id="tutorial-next">Next</button>
      </div>
    </div>`
  document.body.appendChild(tutorialOverlay)
  tutorialOverlay.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-tutorial]')
    if (!btn) {
      event.preventDefault(); event.stopPropagation();
      return
    }
    event.preventDefault(); event.stopPropagation()
    const cmd = btn.dataset.tutorial
    if (cmd === 'close') closeTutorial()
    else if (cmd === 'next') {
      if (tutorialStepIndex >= TUTORIAL_STEPS.length - 1) closeTutorial()
      else { tutorialStepIndex++; applyTutorialStep() }
    } else if (cmd === 'prev') {
      tutorialStepIndex = Math.max(0, tutorialStepIndex - 1)
      applyTutorialStep()
    }
  }, true)
  return tutorialOverlay
}

function positionTutorialSpotlight() {
  if (!tutorialOverlay || tutorialStepIndex < 0) return
  const step = currentTutorialStep()
  const total = TUTORIAL_STEPS.length
  const n = tutorialStepIndex + 1
  const last = tutorialStepIndex >= total - 1
  const kicker = tutorialOverlay.querySelector('#tutorial-kicker')
  const title = tutorialOverlay.querySelector('#tutorial-title')
  const body = tutorialOverlay.querySelector('#tutorial-body')
  const dots = tutorialOverlay.querySelector('#tutorial-dots')
  const prev = tutorialOverlay.querySelector('#tutorial-prev')
  const next = tutorialOverlay.querySelector('#tutorial-next')
  if (kicker) kicker.textContent = `Tutorial ? ${n} / ${total}`
  if (title) title.textContent = step.title
  if (body) body.textContent = step.body
  if (dots) dots.innerHTML = TUTORIAL_STEPS.map((_, i) => `<span class="tutorial-dot ${i === tutorialStepIndex ? 'on' : ''} ${i < tutorialStepIndex ? 'done' : ''}"></span>`).join('')
  if (prev) prev.disabled = tutorialStepIndex <= 0
  if (next) next.textContent = last ? 'Done' : 'Next'

  const spot = tutorialOverlay.querySelector('.tutorial-spotlight')
  const card = tutorialOverlay.querySelector('.tutorial-card')
  let target = null
  if (step.selector) target = document.querySelector(step.selector)
  if (target && spot) {
    const r = target.getBoundingClientRect()
    const pad = 8
    const top = Math.max(8, r.top - pad)
    const left = Math.max(8, r.left - pad)
    const width = Math.min(window.innerWidth - left - 8, r.width + pad * 2)
    const height = Math.min(window.innerHeight - top - 8, r.height + pad * 2)
    spot.style.display = 'block'
    spot.style.top = top + 'px'
    spot.style.left = left + 'px'
    spot.style.width = width + 'px'
    spot.style.height = height + 'px'
    if (card) {
      const spaceBelow = window.innerHeight - (top + height)
      card.style.top = (spaceBelow > 260 ? (top + height + 14) : 16) + 'px'
      card.style.left = '16px'
      card.style.right = '16px'
      card.style.bottom = 'auto'
      card.style.position = 'fixed'
      card.style.maxWidth = '520px'
      card.style.margin = '0 auto'
    }
  } else {
    if (spot) spot.style.display = 'none'
    if (card) {
      card.style.position = 'fixed'
      card.style.left = '16px'; card.style.right = '16px'; card.style.bottom = '24px'; card.style.top = 'auto'
      card.style.maxWidth = '520px'; card.style.margin = '0 auto'
    }
  }
}

function renderTutorial() { positionTutorialSpotlight() }

function goTutorial(index) {
  tutorialStepIndex = Math.max(0, Math.min(TUTORIAL_STEPS.length - 1, index))
  applyTutorialStep()
}

function openTutorial() {
  if (tutorialOverlay) return
  tutorialPrevScreen = screen
  tutorialPrevModal = modal
  tutorialPrevPayload = modalPayload
  tutorialStepIndex = 0
  ensureTutorialOverlay()
  document.body.classList.add('tutorial-open')
  applyTutorialStep()
}

function closeTutorial() {
  if (tutorialOverlay) { tutorialOverlay.remove(); tutorialOverlay = null }
  tutorialStepIndex = -1
  document.body.classList.remove('tutorial-open')
  modal = tutorialPrevModal
  modalPayload = tutorialPrevPayload
  screen = tutorialPrevScreen || 'more'
  render()
}

window.addEventListener('resize', () => { if (tutorialOverlay) positionTutorialSpotlight() })
window.addEventListener('scroll', () => { if (tutorialOverlay) positionTutorialSpotlight() }, true)

// ---------- overlay history ----------
// Every modal / drill-down pushes a history entry so the Android back button,
// the iOS edge-swipe and the browser Back all dismiss it instead of leaving
// the app (or, on Android, closing it outright).
let pushedOverlays = 0
let suppressPop = false

// ---------- tutorial tour ----------
let tutorialOverlay = null

function pushOverlay() {
  try {
    history.pushState({ pcf: 'overlay' }, '')
    pushedOverlays += 1
  } catch {}
}

function openModal(name, payload, replace) {
  if (!replace) pushOverlay()
  modal = name
  modalPayload = payload || null
  render()
}

function openWalletDetail(id) {
  walletDetail = id
  screen = 'wallets'
  walletTxPage = 1
  pushOverlay()
  render()
}

// Close exactly one overlay layer (the modal on top, else the drill-down).
function closeTopOverlay() {
  if (modal) {
    modal = null
    modalPayload = null
    return true
  }
  if (walletDetail) {
    walletDetail = null
    return true
  }
  return false
}

function goBack() {
  if (!closeTopOverlay()) return
  if (pushedOverlays > 0) {
    pushedOverlays -= 1
    suppressPop = true
    try { history.back() } catch { suppressPop = false }
  }
  render()
}

window.addEventListener('popstate', () => {
  // A pop we triggered ourselves from goBack() — already handled.
  if (suppressPop) {
    suppressPop = false
    return
  }
  // The calculator is the top overlay: the back navigation that opened this pop
  // is its dismissal, so just take it away. The sheet underneath was never
  // re-rendered, so every field the user already filled in is still there —
  // deliberately no render() here, it would wipe the open form.
  if (calcOverlay) {
    calcOverlay.remove()
    calcOverlay = null
    pushedOverlays = Math.max(0, pushedOverlays - 1)
    return
  }
  if (closeTopOverlay()) {
    pushedOverlays = Math.max(0, pushedOverlays - 1)
    render()
  }
})

// Keep the open sheet's focused field visible above the on-screen keyboard:
// when a field gains focus the sheet scrolls just enough to bring it above the
// middle (and down again once it leaves), so the top title and the Cancel /
// Save actions stay reachable while the keyboard is open.
document.addEventListener('focusin', (event) => {
  const field = event.target
  const sheet = field && field.closest ? field.closest('.sheet') : null
  if (!sheet) return
  const rect = field.getBoundingClientRect()
  const box = sheet.getBoundingClientRect()
  const top = sheet.scrollTop
  const visibleTop = rect.top - box.top + top
  const visibleBottom = visibleTop + (rect.height || 46)
  const margin = 12
  let target = top
  if (visibleTop < top + margin) target = Math.max(0, visibleTop - margin)
  else if (visibleBottom > top + sheet.clientHeight - margin) target = visibleBottom - sheet.clientHeight + margin
  if (Math.abs(sheet.scrollTop - target) > 0.5) sheet.scrollTo({ top: target })
})

// ---------- tiny helpers ----------

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .split('&').join('&amp;')
    .split('<').join('&lt;')
    .split('>').join('&gt;')
    .split('"').join('&quot;')
}

function money(value, withSign) {
  return store.formatMoney(value, withSign)
}

// Big totals rendered gallery-style: small currency symbol, tighter major
// digits, smaller decimals — plus the count-up hooks (data-countup / data-from)
// that the engine at the bottom of this file animates when the value appears
// on screen or changes.
function moneyPreview(value, countKey) {
  const n = Number(value) || 0
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n)
  const major = Math.floor(abs).toLocaleString()
  const decimal = abs.toFixed(2).slice(-2)
  const symbol = escapeHtml(store.getSettings().currency || '$')
  return `<span class="money-preview" data-countup="${n}" data-count-key="${escapeHtml(String(countKey))}" data-from="${counterTotals.get(countKey) ?? 0}" aria-label="${escapeHtml(money(n))}"><span class="currency">${sign}${symbol}</span><span class="major">${major}</span><span class="decimal">.${decimal}</span></span>`
}

// Plain number with no currency symbol — for amounts that already carry their
// own currency code next to them (a wallet's second-currency balance).
function plainMoney(value) {
  return (Number(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// Whether a transaction was entered in a currency other than the app's main
// one. Its `amount` is always main money; `originalAmount` keeps what was typed.
function hasForeignAmount(rec) {
  const code = store.currencyCode(rec && rec.currency)
  return Boolean(code && code !== store.currencyCode(store.getSettings().mainCurrency) && Number(rec.originalAmount) > 0)
}

// The main-currency balance frozen onto a record when it was saved. Older
// records have no snapshot, in which case nothing extra is shown.
function hasBalanceSnapshot(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
}

// Read-only snapshot shown in the editor so the figure recorded at entry is
// visible even though it cannot be edited.
function balanceAfterFormHtml(rec, kind) {
  if (!rec || !rec.id) return ''
  if (kind === 'transfer') {
    if (!hasBalanceSnapshot(rec.fromBalanceAfter) && !hasBalanceSnapshot(rec.toBalanceAfter)) return ''
    const bits = []
    if (hasBalanceSnapshot(rec.fromBalanceAfter)) bits.push(`from ${money(rec.fromBalanceAfter)}`)
    if (hasBalanceSnapshot(rec.toBalanceAfter)) bits.push(`to ${money(rec.toBalanceAfter)}`)
    return `<p class="muted tight" style="margin-top:-4px">Balance after this transfer: ${escapeHtml(bits.join(' · '))} — frozen when it was saved.</p>`
  }
  if (kind !== 'income' && kind !== 'expense') return ''
  return hasBalanceSnapshot(rec.balanceAfter)
    ? `<p class="muted tight" style="margin-top:-4px">Balance after this transaction: ${escapeHtml(money(rec.balanceAfter))} — frozen when it was saved.</p>`
    : ''
}

// ---------- income / expense line items ----------

// Editable rows for the items that make up an income or expense. Amounts are in
// the transaction's chosen currency, exactly like the amount box.
function itemsHtml(items) {
  const rows = Array.isArray(items) && items.length ? items : [{ name: '', amount: 0 }]
  return rows.map((item) => `
    <div class="tx-item-row" data-item-row>
      <input name="itemName" type="text" maxlength="80" value="${escapeHtml(item.name || '')}" placeholder="Item name" aria-label="Item name" />
      <input name="itemAmount" type="number" step="0.01" inputmode="decimal" value="${Number(item.amount) > 0 ? Number(item.amount) : ''}" placeholder="0.00" aria-label="Item amount" />
      <button type="button" class="mini-btn danger" data-action="tx-remove-item" aria-label="Remove item">${icon('trash')}</button>
    </div>`).join('')
}

function readItemRows(form) {
  if (!form) return []
  return Array.from(form.querySelectorAll('[data-item-row]')).map((row) => {
    const nameEl = row.querySelector('input[name="itemName"]')
    const amountEl = row.querySelector('input[name="itemAmount"]')
    return {
      name: String((nameEl && nameEl.value) || '').trim(),
      amount: Math.abs(store.parseMoney(amountEl && amountEl.value))
    }
  }).filter((item) => item.name || item.amount > 0)
}

// Keep the amount box in step with the items: their sum is the transaction
// amount, and the box is locked while items are in use so the two can't drift.
function syncItemsTotal(form) {
  if (!form) return
  const items = readItemRows(form)
  const amountInput = form.querySelector('input[name="amount"]')
  const note = form.querySelector('[data-items-note]')
  const currencySel = form.querySelector('[data-amount-currency]')
  const code = store.currencyCode(currencySel && currencySel.value) || store.currencyCode(store.getSettings().mainCurrency)
  if (!items.length) {
    if (amountInput) amountInput.removeAttribute('readonly')
    if (note) note.textContent = ''
    return
  }
  const total = items.reduce((sum, item) => sum + item.amount, 0)
  // Fill the amount from the items and keep it locked while they are in use,
  // so the total and the item list can never drift apart.
  if (amountInput) {
    amountInput.value = String(Math.round(total * 100) / 100)
    amountInput.setAttribute('readonly', 'readonly')
    amountInput.dispatchEvent(new Event('input', { bubbles: true }))
  }
  if (note) note.textContent = `${items.length} item${items.length === 1 ? '' : 's'} · total ${plainMoney(total)} ${code} (${code} is the transaction currency).`
}

function itemsSectionHtml(items) {
  const list = Array.isArray(items) ? items : []
  return `
      <div class="seg-field split-items" data-items-section>
        <div class="split-items-head">
          <span class="seg-label">${icon('list')} Split items</span>
          <span class="split-count">${list.length} item${list.length === 1 ? '' : 's'}</span>
          <button type="button" class="ghost-btn compact" data-action="tx-add-item">+ Add item</button>
        </div>
        <div data-items-list>${itemsHtml(list)}</div>
        <p class="muted tight" data-items-note style="margin-top:4px"></p>
        <p class="muted tight split-note">Sum locks the total amount box automatically.</p>
      </div>`
}

// The frozen balance snapshot shown on a transaction card. Inside one wallet
// only that wallet's side of a transfer is relevant; everywhere else both
// sides are shown.
function snapshotLine(tx, walletId) {
  let bits = []
  if (tx.kind === 'transfer') {
    if (walletId) {
      const arrived = tx.toId === walletId
      const value = arrived ? tx.toBalanceAfter : tx.fromBalanceAfter
      if (hasBalanceSnapshot(value)) bits.push(`${arrived ? 'to' : 'from'} ${money(value)}`)
    } else {
      if (hasBalanceSnapshot(tx.fromBalanceAfter)) bits.push(`from ${money(tx.fromBalanceAfter)}`)
      if (hasBalanceSnapshot(tx.toBalanceAfter)) bits.push(`to ${money(tx.toBalanceAfter)}`)
    }
  } else if (hasBalanceSnapshot(tx.balanceAfter)) {
    bits = [money(tx.balanceAfter)]
  }
  if (!bits.length) return ''
  return `
    <div class="tx-snapshot-chip" title="Frozen when this transaction was saved">
      <span>Snapshot: <span class="mono">${escapeHtml(bits.join(' · '))}</span> after</span>
      <span class="badge">${tx.kind === 'transfer' ? 'Transfer frozen' : 'Locked'}</span>
    </div>`
}

// Short summary put in a transaction row's meta line.
function itemsSummary(rec) {
  const items = Array.isArray(rec && rec.items) ? rec.items : []
  if (!items.length) return ''
  const code = hasForeignAmount(rec) ? rec.currency : ''
  const label = (item) => {
    const amount = code ? `${plainMoney(item.amount)} ${escapeHtml(code)}` : money(item.amount)
    return `${escapeHtml(item.name || 'Item')} ${amount}`
  }
  const parts = items.slice(0, 3).map(label)
  if (items.length > 3) parts.push(`+${items.length - 3} more`)
  return ` · ${parts.join(', ')}`
}

// The amount as the user entered it: "100.00 USD" for a foreign record, or the
// usual main-money figure otherwise.
function amountLabel(rec) {
  return hasForeignAmount(rec) ? `${plainMoney(rec.originalAmount)} ${escapeHtml(rec.currency)}` : money(rec.amount)
}

// "≈ $4,850.00" under a foreign amount, so the main-currency value the wallet
// and every total used is still visible.
function amountMainNote(rec, sign) {
  return hasForeignAmount(rec) ? ` ≈ ${money(sign ? Math.abs(rec.amount) : rec.amount)}` : ''
}

// A foreign amount's main-money value as a second line inside the amount cell.
function amountMainLine(rec) {
  return hasForeignAmount(rec)
    ? `<span class="amount-main">≈ ${money(rec.amount)}</span>`
    : ''
}

// The symbol an ISO code is shown as, so the Settings rate rows read "1 $ = 48.5 E£".
const SYMBOL_BY_CODE = {
  USD: '$',
  EGP: 'E£',
  EUR: '€',
  GBP: '£',
  SAR: 'SAR',
  AED: 'AED',
  JPY: '¥'
}

function currencyLabel(code) {
  const key = String(code || '').toUpperCase()
  return SYMBOL_BY_CODE[key] || key
}

// One editable rate per currency the wallet balances actually use: the secondary
// currency plus every wallet that keeps a second balance in another currency.
function rateRowsHtml() {
  const settings = store.getSettings()
  const codes = store.rateCurrencies()
  if (!codes.length) {
    return '<p class="muted tight" style="margin-top:10px">No other currency is in use yet — give a wallet a balance in another currency and its rate shows up here.</p>'
  }
  const rows = codes.map((code) => {
    const label = currencyLabel(code)
    const rate = store.rateFor(code)
    return `
      <div class="rate-row">
        <span class="rate-name">1 ${escapeHtml(label)}</span>
        <input data-rate="${escapeHtml(code)}" type="number" step="0.0001" min="0" inputmode="decimal" value="${rate ? escapeHtml(String(rate)) : ''}" placeholder="0.0000" aria-label="Rate for ${escapeHtml(label)}" />
        <span class="muted tight">${escapeHtml(settings.mainCurrency)}</span>
      </div>`
  }).join('')
  return `<div class="rate-list">${rows}</div>`
}

function ratesUpdatedLabel() {
  const stamp = store.rateUpdatedAt()
  const codes = store.rateCurrencies()
  if (!codes.length) return 'Nothing to convert yet'
  const known = codes.filter((code) => store.rateFor(code) > 0).length
  const when = stamp ? ` · updated ${escapeHtml(store.formatDate(String(stamp).slice(0, 10)))}` : ''
  return `${known} of ${codes.length} rate${codes.length === 1 ? '' : 's'} saved${when}`
}

function repeatLabel(repeat) {
  if (repeat === 'weekly') return 'Every week'
  if (repeat === 'monthly') return 'Every month'
  if (repeat === 'custom') return 'Custom schedule'
  return 'Scheduled series'
}

function repeatingScheduleRow(schedule) {
  const { kind, next, upcoming, skipped, repeat, id } = schedule
  const isIncome = kind === 'income'
  const detail = isIncome
    ? store.sourceName(next.sourceId) || 'Income'
    : store.categoryName(next.categoryId) || 'Uncategorised'
  return `
    <article class="item tx-card repeat-card">
      <div class="tx-card-top">
        <span class="avatar" style="background:${isIncome ? 'var(--green)' : 'var(--red)'}">${icon(isIncome ? 'up' : 'down')}</span>
        <div class="body">
          <div class="title">${escapeHtml(next.name)} <span class="badge ${isIncome ? 'green' : 'red'}">${isIncome ? 'Income' : 'Expense'}</span></div>
          <div class="meta">${escapeHtml(repeatLabel(repeat))} · next ${escapeHtml(store.formatDate(next.date))} at ${escapeHtml(next.time || '00:00')}</div>
          <div class="meta">${escapeHtml(detail)} · ${upcoming.length} remaining${skipped ? ` · ${skipped} skipped` : ''}</div>
        </div>
        <div class="amount ${isIncome ? 'pos' : 'neg'} mono">${isIncome ? '+' : '−'}${amountLabel(next)}${amountMainLine(next)}</div>
      </div>
      ${snapshotLine({ ...next, kind }, '')}
      <div class="row-actions" style="margin-top:8px">
        <button class="mini-btn" type="button" data-action="edit-transaction" data-kind="${kind}" data-id="${next.id}" aria-label="Edit schedule" title="Edit this schedule">${icon('edit')}</button>
        <button class="mini-btn" type="button" data-action="open-schedule" data-kind="${kind}" data-id="${escapeHtml(id)}" aria-label="Manage dates" title="Open calendar">${icon('cal')}</button>
        <button class="mini-btn danger" type="button" data-action="end-series" data-kind="${kind}" data-id="${escapeHtml(id)}" aria-label="End recurring series" title="End this recurring series">${icon('trash')}</button>
      </div>
    </article>
  `
}

function repeatingScheduleDisclosure(kind, label) {
  const schedules = store.getRepeatingSchedules(kind)
  return `
    <details class="repeat-disclosure">
      <summary>
        <span>${label}</span>
        <span class="badge">${schedules.length} schedule${schedules.length === 1 ? '' : 's'}</span>
      </summary>
      <div class="list">
        ${schedules.length ? schedules.map(repeatingScheduleRow).join('') : emptyState(`No repeated ${kind} scheduled.`, 'cal')}
      </div>
    </details>
  `
}

function icon(name) {
  const icons = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>',
    wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 7a2 2 0 0 1 2-2h11v3"/><path d="M4 7v10a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1H6"/><circle cx="16.5" cy="13" r="1.2" fill="currentColor" stroke="none"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20V10M10 20V5M16 20v-7M22 20H2"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    calc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8.5 7.5h7M8.5 12h7M8.5 16.5h4"/></svg>',
    edit: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L20 8l-4-4L4 16z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>',
    up: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg>',
    transfer: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13l-3-3M20 16H7l3 3"/></svg>',
    cal: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 9h18M8 3v4M16 3v4"/></svg>',
    left: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>',
    right: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
    target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/></svg>',
    warn: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17h.01"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5 9.5 18 20 6.5"/></svg>',
    inbox: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13h4l1.5 3h5L16 13h4"/><path d="M5.5 5h13l1.5 8v5a2 2 0 0 1-2 2h-12a2 2 0 0 1-2-2v-5z"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>',
    bell: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 16v-5a6 6 0 1 0-12 0v5l-1.5 2h15z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>',
    // Wallet / account type glyphs used by the wallet cards.
    cash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 12h.01M18 12h.01"/></svg>',
    card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/><path d="M6 15h4"/></svg>',
    bank: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10 12 4l9 6"/><path d="M5 10v9M10 10v9M14 10v9M19 10v9"/><path d="M3 20h18"/></svg>',
    safe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="12" cy="12" r="3.4"/><path d="M12 5.5v3M12 15.5v3"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2.5" width="12" height="19" rx="2.6"/><path d="M10.5 18.5h3"/></svg>',
    piggy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13a6 6 0 0 1 6-6h4.5a5.5 5.5 0 0 1 5.5 5.5V15a2 2 0 0 1-2 2h-1v1.5a1 1 0 0 1-1 1h-1.6a1 1 0 0 1-1-1V18H9v1.5a1 1 0 0 1-1 1H6.8a1 1 0 0 1-1-1V17.6A5.4 5.4 0 0 1 4 14.6V13Z"/><path d="M8.5 8 7 4.5M15.5 12h.01"/></svg>',
    gem: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12l3 5-9 13L3 8l3-5Z"/><path d="M3 8h18M9.5 8 12 21 14.5 8M6 3l3.5 5M18 3l-3.5 5"/></svg>',
    // Category glyphs, offered by the category editor's icon picker.
    tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h6.6l9.4 9.4-6.6 6.6L4 10.6z"/><circle cx="8.4" cy="8.4" r="1.2"/></svg>',
    cart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4h2.2l2.2 11.4h11.4L21 7.6H6.4"/><circle cx="9.2" cy="19.2" r="1.4"/><circle cx="17.6" cy="19.2" r="1.4"/></svg>',
    food: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3v5.5a2 2 0 0 0 4 0V3"/><path d="M9 11v10"/><path d="M17 3c-1.7 0-3 1.8-3 4s1.3 4 3 4v10"/></svg>',
    coffee: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5h13V13a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 9.5h1.8a2.5 2.5 0 0 1 0 5H17"/><path d="M8 3.2v2.4M12 3.2v2.4"/></svg>',
    car: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 14.5 5 9.6A2 2 0 0 1 6.9 8.2h10.2a2 2 0 0 1 1.9 1.4L20.5 14.5v4.3h-2.6v-1.7H6.1v1.7H3.5z"/><circle cx="7.2" cy="14.6" r="1.2"/><circle cx="16.8" cy="14.6" r="1.2"/></svg>',
    bus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4.5" width="16" height="12.5" rx="2.5"/><path d="M4 10.5h16M8.5 4.5v6M15.5 4.5v6"/><circle cx="8" cy="19" r="1.2"/><circle cx="16" cy="19" r="1.2"/></svg>',
    bolt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2.5 4.5 13.5H11l-1 8 8.5-11H12z"/></svg>',
    tv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8.5 21h7M12 17v4"/></svg>',
    music: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17.5V6l10-2.2v11.7"/><circle cx="6.5" cy="17.8" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/></svg>',
    dumbbell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4M6.5 8.5v7M17.5 8.5v7M20 10v4M6.5 12h11"/></svg>',
    health: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20s-7-4.6-7-9.5A3.9 3.9 0 0 1 12 6.9a3.9 3.9 0 0 1 7 3.6c0 4.9-7 9.5-7 9.5z"/></svg>',
    pill: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="8" rx="4"/><path d="M12 8v8"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h11a2 2 0 0 1 2 2V20H8a2 2 0 0 1-2-2z"/><path d="M9.5 3.5V20"/></svg>',
    shirt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 3 4 5.8l1.8 3 1.7-.9V20h9V7.9l1.7.9 1.8-3L15.5 3a3.5 3.5 0 0 1-7 0z"/></svg>',
    gift: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="9" width="16" height="11" rx="1.5"/><path d="M4 13.2h16M12 9v11"/><path d="M12 9C10.3 9 8 8.2 8 6.3A2.3 2.3 0 0 1 12 5a2.3 2.3 0 0 1 4 1.3C16 8.2 13.7 9 12 9z"/></svg>',
    plane: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 3.5 3.8 11l6 2.2 2.2 6z"/><path d="m9.8 13.2 10.7-9.7"/></svg>',
    coins: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="7" rx="6.5" ry="3.2"/><path d="M5.5 7v4.5c0 1.8 2.9 3.2 6.5 3.2s6.5-1.4 6.5-3.2V7"/><path d="M5.5 11.5V16c0 1.8 2.9 3.2 6.5 3.2s6.5-1.4 6.5-3.2v-4.5"/></svg>',
    pet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="7" cy="9.5" r="1.7"/><circle cx="12" cy="7.6" r="1.7"/><circle cx="17" cy="9.5" r="1.7"/><path d="M12 20c-2.9 0-5-1.7-5-3.9 0-1.6 1.3-2.9 3-2.9h4c1.7 0 3 1.3 3 2.9 0 2.2-2.1 3.9-5 3.9z"/></svg>',
    baby: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 10.3h.01M15 10.3h.01"/><path d="M9 15c.8.9 1.9 1.4 3 1.4s2.2-.5 3-1.4"/></svg>',
    wifi: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5a12 12 0 0 1 16 0"/><path d="M7 13a8 8 0 0 1 10 0"/><path d="M10 16.4a4 4 0 0 1 4 0"/><circle cx="12" cy="19.4" r="1"/></svg>',
    game: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="8" width="19" height="9.5" rx="4.5"/><path d="M7 11v3M5.5 12.5h3"/><circle cx="16" cy="11.6" r="1"/><circle cx="18.2" cy="13.8" r="1"/></svg>',
    repeat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5M4 17v-5h5M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2"/></svg>',
    handcoin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="16" cy="6" r="3"/><path d="M16 4.5v3M17.2 5.4c0-.5-.5-.8-1.2-.8s-1.2.3-1.2.8.5.7 1.2.8 1.2.3 1.2.8-.5.8-1.2.8-1.2-.3-1.2-.8"/><path d="M3 13h5l3 3h4l5-5a1.5 1.5 0 0 0-2-2l-3 2h-2"/></svg>',
    person: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.6"/><path d="M4.6 20a7.4 7.4 0 0 1 14.8 0"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>'
  }
  if (icons[name]) return icons[name]
  if (name && String(name).trim()) {
    return `<span class="custom-icon" aria-hidden="true">${escapeHtml(String(name).trim().slice(0, 8))}</span>`
  }
  return ''
}

// Friendly empty state with an optional icon so lists never look broken.
function emptyState(text, iconName) {
  return `<div class="empty">${iconName ? `<span class="empty-ico">${icon(iconName)}</span>` : ''}<span>${escapeHtml(text)}</span></div>`
}

function shiftMonth(delta) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// On Activity with the Year filter the arrows step a year at a time.
function monthStep() {
  if (screen === 'activity' && txPeriod === 'year') return 12
  // Budgets breakdown charts in year mode step the topbar pager by a year too.
  if (screen === 'budgets' && chartPeriod === 'year') return 12
  return 1
}

function walletSelect(selected, name, required = true) {
  return `<select name="${name}" ${required ? 'required' : ''}>
    <option value="">${required ? 'Choose wallet…' : 'No wallet'}</option>
    ${store.getWallets().map((w) => `<option value="${w.id}" ${w.id === selected ? 'selected' : ''}>${escapeHtml(w.name)} · ${money(store.walletTotal(w.id))}</option>`).join('')}
  </select>`
}

// Which weekday boxes the weekly repeat panel should pre-check. Editing an
// existing series uses its stored days; older records whose days were lost
// (the boxes were never checked before) fall back to the occurrence's own
// weekday so a plain save no longer wipes the schedule.
function weeklyDaysFor(r) {
  if (Array.isArray(r.weekDays) && r.weekDays.length) {
    return r.weekDays.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  }
  if (r.date && r.repeat === 'weekly') {
    const dow = new Date(`${r.date}T00:00:00`).getDay()
    return Number.isInteger(dow) ? [dow] : []
  }
  return []
}

// Modal kind -> state collection used for the edit lookup.
const COLLECTIONS = {
  wallet: 'wallets',
  category: 'categories',
  source: 'sources',
  account: 'accounts',
  asset: 'assets',
  debt: 'debts',
  goal: 'goals',
  income: 'incomes',
  expense: 'expenses',
  transfer: 'transfers'
}

function findRecord(kind, id) {
  const list = store.getState()[COLLECTIONS[kind]] || []
  return list.find((item) => item.id === id) || null
}

// A row of tappable chips standing in for the source / category select, like
// the "Source Category" chips in the prototype. A hidden input keeps the real
// form field that the save handler already reads.
function chipPickerHtml(list, selected, name, label, glyph) {
  return `
    <div class="chip-picker" data-chip-picker>
      <div class="chip-picker-head">
        <span class="field-label">${escapeHtml(label)}</span>
        <span class="chip-picker-count">${list.length} available</span>
      </div>
      <div class="chip-picker-row">
        ${list.map((item) => `
          <button type="button" class="picker-chip ${item.id === selected ? 'on' : ''}" data-action="pick-chip" data-target="${name}" data-value="${escapeHtml(item.id)}" aria-pressed="${item.id === selected ? 'true' : 'false'}">
            ${icon(glyph)}<span>${escapeHtml(item.name)}</span>
          </button>`).join('') || '<span class="muted tight">Add one from the Plan tab first.</span>'}
      </div>
      <input type="hidden" name="${name}" value="${escapeHtml(selected || '')}" />
    </div>`
}

// Optional attachment on a transaction: an image or PDF. Images are re-encoded
// to WebP and PDFs are rebuilt smaller before saving; shown lazily.
function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function attachmentKindLabel(att) {
  if (!att) return ''
  const size = Number(att.size) > 0 ? ` · ${formatBytes(att.size)}` : ''
  if (att.kind === 'pdf') return `PDF${size}`
  return `${att.mime === 'image/png' ? 'image (PNG)' : 'image (WebP)'}${size}`
}

function attachmentFieldHtml(rec) {
  const att = (rec && rec.attachment) || null
  const json = att ? JSON.stringify(att) : ''
  return `
    <div class="attachment-field" data-attachment-section>
      <span class="field-label">Attachment (optional)</span>
      <div class="attachment-controls">
        <input type="file" data-attachment-input accept="image/*,application/pdf" aria-label="Add image or PDF" />
        <button type="button" class="ghost-btn compact" data-action="attachment-clear" ${att ? '' : 'hidden'}>Remove</button>
      </div>
      <input type="hidden" name="attachmentJson" value="${escapeHtml(json)}" data-attachment-json />
      <p class="muted tight" data-attachment-note style="margin-top:4px">${att ? escapeHtml(att.name + ' · ' + attachmentKindLabel(att)) : 'Add an image or PDF (PDF up to 25 MB). Images and PDFs are compressed automatically.'}</p>
      <div data-attachment-preview>${attachmentPreviewHtml(att)}</div>
    </div>`
}

function attachmentPreviewHtml(att) {
  if (!att || !att.data) return ''
  if (att.kind === 'pdf') return `<span class="tx-attachment-pdf">📎 ${escapeHtml(att.name || 'document.pdf')}</span>`
  return `<img class="tx-attachment-img" loading="lazy" src="${escapeHtml(att.data)}" alt="${escapeHtml(att.name || 'attachment')}" />`
}

function attachmentLine(tx, kind) {
  const att = tx && tx.attachment
  if (!att || !att.data) return ''
  const k = kind || tx.kind || 'debt'
  const attr = `data-action="view-attachment" data-att-kind="${escapeHtml(k)}" data-att-id="${escapeHtml(tx.id || '')}"`
  const inner = att.kind === 'pdf'
    ? `<a class="tx-attachment-pdf" href="#" ${attr}>📎 ${escapeHtml(att.name || 'document.pdf')}</a>`
    : `<a class="tx-attachment-link" href="#" ${attr}><img class="tx-attachment-img" loading="lazy" src="${escapeHtml(att.data)}" alt="${escapeHtml(att.name || 'attachment')}" /></a>`
  return `<div class="tx-attachment">${inner}</div>`
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}

// Turn a saved data URL back into a Blob, so it can be downloaded or opened
// without hitting the browser's data: navigation limits.
function dataUrlToBlob(dataUrl) {
  const parts = String(dataUrl || '').split(',')
  const head = parts[0] || ''
  const body = parts.slice(1).join(',')
  const mimeMatch = /data:([^;]+)/.exec(head)
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream'
  const binary = atob(body)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: mime })
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

function newAttachmentId() {
  return `att_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

// Re-encode a canvas as WebP, stepping the quality down until it fits the
// target. A browser without WebP support gets a PNG instead.
function encodeCanvas(canvas, target) {
  let mime = 'image/webp'
  let quality = 0.82
  let data = canvas.toDataURL(mime, quality)
  if (!data.startsWith('data:image/webp')) {
    mime = 'image/png'
    data = canvas.toDataURL(mime)
    return { data, mime }
  }
  let steps = 0
  while (dataUrlSize(data) > target && quality > 0.5 && steps < 4) {
    quality = Math.round((quality - 0.1) * 100) / 100
    data = canvas.toDataURL(mime, quality)
    steps += 1
  }
  return { data, mime }
}

// Read an image / PDF and compress it before saving. Returns a normalized
// attachment or null.
async function processAttachmentFile(file) {
  if (!file) return null
  const maxPdf = 25 * 1024 * 1024
  const maxImage = 20 * 1024 * 1024
  const looksPdf = file.type === 'application/pdf' || /\.pdf$/i.test(String(file.name || ''))

  if (looksPdf) {
    if (file.size > maxPdf) throw new Error('PDF is too large — keep it under 25 MB.')
    let data = ''
    // Rebuild the PDF from compressed page images. Best-effort: a scanned
    // document shrinks a lot, a text PDF usually keeps its original bytes.
    try {
      const packed = await compressPdfFile(file)
      if (packed) {
        const blob = new Blob([packed.bytes], { type: 'application/pdf' })
        data = await blobToDataUrl(blob)
      }
    } catch {
      // The compressor is optional; keep the original file if it fails.
    }
    // Only read the original when compression did not produce a replacement.
    if (!data) data = await fileToDataUrl(file)
    return {
      id: newAttachmentId(),
      kind: 'pdf',
      name: file.name,
      mime: 'application/pdf',
      size: dataUrlSize(data),
      data
    }
  }

  if (!file.type.startsWith('image/')) return null
  if (file.size > maxImage) throw new Error('Image is too large — keep it under 20 MB.')
  const original = await fileToDataUrl(file)
  const img = await loadImage(original)
  const max = 1280
  const target = 300 * 1024
  let w = img.width
  let h = img.height
  if (w > max || h > max) {
    const scale = max / Math.max(w, h)
    w = Math.round(w * scale)
    h = Math.round(h * scale)
  }

  const render = (cw, ch) => {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, cw)
    canvas.height = Math.max(1, ch)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return encodeCanvas(canvas, target)
  }

  let { data, mime } = render(w, h)
  // A very detailed photo can stay above the target even at the lowest
  // quality, so shrink it once or twice more rather than storing a 500 KB image.
  let scale = 1
  while (mime === 'image/webp' && dataUrlSize(data) > target && scale > 0.55) {
    scale *= 0.8
    const next = render(Math.round(w * scale), Math.round(h * scale))
    data = next.data
    mime = next.mime
  }

  const ext = mime === 'image/png' ? '.png' : '.webp'
  const name = String(file.name || 'image').replace(/\.[^.]+$/, '') + ext
  return {
    id: newAttachmentId(),
    kind: 'image',
    name,
    mime,
    size: dataUrlSize(data),
    data
  }
}

function setAttachmentOnField(section, att) {
  const json = section.querySelector('[data-attachment-json]')
  const note = section.querySelector('[data-attachment-note]')
  const preview = section.querySelector('[data-attachment-preview]')
  const clearBtn = section.querySelector('[data-action="attachment-clear"]')
  if (json) json.value = att ? JSON.stringify(att) : ''
  if (note) note.textContent = att ? `${att.name} · ${attachmentKindLabel(att)}` : 'Add an image or PDF (PDF up to 25 MB). Images and PDFs are compressed automatically.'
  if (preview) preview.innerHTML = attachmentPreviewHtml(att)
  if (clearBtn) clearBtn.hidden = !att
}

function wireAttachments() {
  document.querySelectorAll('[data-attachment-input]').forEach((input) => {
    input.addEventListener('change', async () => {
      const section = input.closest('[data-attachment-section]')
      const file = input.files && input.files[0]
      if (!file) return
      try {
        if (section) section.dataset.processing = '1'
        const att = await processAttachmentFile(file)
        if (att) setAttachmentOnField(section, att)
        else if (section) {
          const note = section.querySelector('[data-attachment-note]')
          if (note) note.textContent = 'Please choose an image or a PDF.'
        }
      } catch (err) {
        const note = section && section.querySelector('[data-attachment-note]')
        if (note) note.textContent = (err && err.message) || 'Could not read that file.'
      } finally {
        if (section) delete section.dataset.processing
      }
    })
  })
}

function pendingSwitchHtml(checked, label, hint) {
  return `
    <label class="pending-switch">
      <span class="pending-switch-text">
        <span class="pending-switch-title">${escapeHtml(label)} <span class="pending-help" title="${escapeHtml(hint)}">?</span></span>
        <span class="muted">${escapeHtml(hint)}</span>
      </span>
      <input type="checkbox" name="pending" ${checked ? 'checked' : ''} />
      <span class="switch-track"><span class="switch-knob"></span></span>
    </label>`
}

function optionSelect(list, selected, name) {
  return `<select name="${name}">
    <option value="">—</option>
    ${list.map((item) => `<option value="${item.id}" ${item.id === selected ? 'selected' : ''}>${escapeHtml(item.name)}</option>`).join('')}
  </select>`
}

function walletIsZero(id) {
  if (Math.abs(store.walletBalance(id)) > 0.005) return false
  return store.walletCurrencies(id).every((c) => Math.abs(store.walletCurrencyBalance(id, c.code)) <= 0.005)
}

// ---------- screens ----------

function renderDashboard() {
  const totals = store.netWorth()
  const summary = store.monthSummary(month)
  const wallets = store.getWallets()
  const catTotals = store.categoryTotals(month)
  const budgets = store.getCategories()
    .map((c) => ({ ...c, spent: catTotals[c.id] || 0 }))
    .filter((c) => c.budget > 0)
    .sort((a, b) => (b.spent / (b.budget || 1)) - (a.spent / (a.budget || 1)))
    .slice(0, 4)
  const recent = store.getTransactions().slice(0, 6)

  return `
    <div class="topbar">
      <div>
        <p class="kicker">Personal Cash Flow</p>
        <h1>Overview</h1>
      </div>
      <button class="ghost-btn compact" data-screen="more">Settings</button>
    </div>
    <section class="hero">
      <div class="hero-top">
        <div>
          <span class="label">Total balance</span>
          <div class="value mono">${moneyPreview(totals.cash, 'home-total')}</div>
          <div class="sub">${wallets.length} wallets · net worth ${money(totals.total)}</div>
        </div>
        <span class="pill ${summary.net >= 0 ? 'pos' : 'neg'}">${summary.net >= 0 ? '▲' : '▼'} ${money(summary.net)}</span>
      </div>
      <div class="hero-tiles">
        <button type="button" class="tile income" data-action="open-income" aria-label="Add income">
          <span class="tile-label">${icon('up')} Income</span>
          <span class="tile-figure mono">${moneyPreview(summary.income, 'home-income')}</span>
        </button>
        <button type="button" class="tile expense" data-action="open-expense" aria-label="Add expense">
          <span class="tile-label">${icon('down')} Expense</span>
          <span class="tile-figure mono">${moneyPreview(summary.expense, 'home-expense')}</span>
        </button>
        <div class="tile rate ${summary.net < 0 ? 'neg' : ''}">
          <span class="tile-label">Save rate</span>
          <span class="ring" role="img" aria-label="Save rate ${summary.rate}%" style="--p:${summary.net < 0 ? 100 : Math.max(0, Math.min(100, summary.rate))}%"><span>${summary.rate}%</span></span>
          <span class="tile-figure">${summary.net < 0 ? `${money(Math.abs(summary.net))} over` : `${money(summary.net)} kept`}</span>
        </div>
      </div>
      <p class="sub" style="margin-top:12px">${escapeHtml(store.monthLabel(month))} · assets ${money(totals.assets)} · receivable ${money(totals.receivable)}${totals.payable ? ` · payable ${money(totals.payable)}` : ''}</p>
      ${walletsTotalsLine(totals)}
    </section>

    ${renderTrend()}

    ${renderGoalsCompact()}

    <section class="section">
      <div class="section-head">
        <h2>Wallets</h2>
        <button class="ghost-btn compact" data-screen="wallets">View all</button>
      </div>
      <div class="list">
        ${wallets.length ? wallets.slice(0, 4).map(walletRow).join('') : emptyState('No wallets yet. Add one from the Wallets tab.', 'wallet')}
      </div>
    </section>

    ${budgets.length ? `
    <section class="section">
      <div class="section-head"><h2>Budget usage</h2></div>
      <div class="list">${budgets.map(budgetBar).join('')}</div>
    </section>` : ''}

    <section class="section">
      <div class="section-head">
        <h2>Recent activity</h2>
        <button class="ghost-btn compact" data-screen="activity">View all</button>
      </div>
      <div class="list">${recent.length ? recent.map(txRow).join('') : emptyState('No transactions yet. Tap + to add income, an expense or a transfer.', 'inbox')}</div>
    </section>
  `
}

// Wallet colours: the palette the app assigns to categories too, so every
// wallet card in the list gets its own tile colour.
// Stable per wallet name, so a restored backup keeps the same colours.
function walletColor(wallet) {
  if (wallet && wallet.color) return wallet.color
  const key = String((wallet && (wallet.name || wallet.id)) || '')
  let sum = 0
  for (let i = 0; i < key.length; i += 1) sum = (sum + key.charCodeAt(i) * (i + 1)) % 9973
  return WALLET_COLORS[sum % WALLET_COLORS.length]
}

// Soft tint of a hex colour, for the tile behind the wallet glyph.
function softColor(hex, alpha) {
  const raw = String(hex || '').replace('#', '')
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw
  const num = Number.parseInt(full.slice(0, 6), 16)
  if (!Number.isFinite(num)) return 'var(--accent-soft)'
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${alpha == null ? 0.16 : alpha})`
}

// Glyph for the wallet's type, used when the user has not picked an icon.
function walletTypeIcon(wallet) {
  const type = String(wallet && wallet.type || '')
  if (type === 'Safe') return icon('safe')
  if (type === 'Digital Wallet') return icon('card')
  return icon('cash')
}

// The wallet's glyph: the icon the user picked, else one for its type.
function walletIcon(wallet) {
  if (wallet && wallet.icon && WALLET_ICONS.includes(wallet.icon)) return icon(wallet.icon)
  return walletTypeIcon(wallet)
}

function walletCardStyle(wallet) {
  const color = walletColor(wallet)
  return `--wc:${color};--wc-soft:${softColor(color)}`
}

function walletAvatar(wallet) {
  const frozen = wallet.status === 'Freezed'
  const color = frozen ? 'var(--muted)' : walletColor(wallet)
  const background = frozen ? 'var(--card-2)' : softColor(color)
  return `<span class="avatar ${frozen ? 'frozen' : ''}" style="background:${background};color:${color}">${walletIcon(wallet)}</span>`
}

// Explain what each of a wallet's other-currency balances is worth in the main
// currency — and say so plainly when its mark is off or no rate is known.
function walletForeignHint(wallet) {
  const main = store.getSettings().mainCurrency
  const list = Array.isArray(wallet.currencies) && wallet.currencies.length
    ? wallet.currencies
    : (wallet.currency ? [{ code: wallet.currency, start: Number(wallet.foreign) || 0, include: true }] : [])
  if (!list.length) return 'Add a balance in another currency to have it counted in the wallet total.'
  return list.map((entry) => {
    const amount = Number(entry.start) || 0
    const currency = entry.code || ''
    const mark = entry.include === false ? ' — not added to the wallet total' : ', counted in the wallet total'
    if (!currency) return `A balance with no currency is counted as ${escapeHtml(main)}.`
    if (store.currencyCode(currency) === store.currencyCode(main)) {
      return `${plainMoney(amount)} ${escapeHtml(currency)} is already your main currency${mark}.`
    }
    const converted = store.toMainCurrency(amount, currency)
    if (converted === null) {
      return `No rate saved for ${escapeHtml(currency)} → ${escapeHtml(main)}, so it is left out of the total${mark}.`
    }
    return `${plainMoney(amount)} ${escapeHtml(currency)} ≈ ${money(converted)} ${escapeHtml(main)} (1 ${escapeHtml(currency)} = ${store.rateFor(currency)})${mark}.`
  }).join(' ')
}

// Rows currently in the wallet form, including ones just added by the user.
function collectWalletCurrencyRows(form) {
  return [...form.querySelectorAll('[data-currency-row]')].map((row) => ({
    code: (row.querySelector('[data-wc-code]') || {}).value || '',
    start: Number((row.querySelector('[data-wc-amount]') || {}).value) || 0,
    include: (row.querySelector('[data-wc-include]') || {}).checked !== false
  }))
}

// Live version used while the wallet form is being filled in.
function refreshWalletForeignHint() {
  const hint = document.getElementById('wallet-foreign-hint')
  if (!hint) return
  const form = hint.closest('form')
  if (!form) return
  hint.innerHTML = walletForeignHint({ currencies: collectWalletCurrencyRows(form) })
}

// One editable currency row in the wallet form. A currency code may be typed
// that is not in the list — saving the wallet creates it.
function walletCurrencyRowsHtml(wallet) {
  const list = Array.isArray(wallet.currencies) && wallet.currencies.length
    ? wallet.currencies
    : (wallet.currency ? [{ code: wallet.currency, start: Number(wallet.foreign) || 0, include: true }] : [])
  if (!list.length) return '<p class="muted tight">No other currency yet. Add one to keep a balance in it.</p>'
  return list.map((c) => `
    <div class="wallet-currency-row" data-currency-row style="display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin-top:8px">
      <label style="flex:1 1 150px">Balance in another currency<input name="cAmount" type="number" step="0.01" data-wc-amount value="${Number(c.start) || 0}" /></label>
      <label style="flex:1 1 130px">That currency<input name="cCurrency" list="wallet-currency-options" data-wc-code maxlength="12" value="${escapeHtml(c.code || '')}" placeholder="USD" /></label>
      <label style="flex:0 0 auto;display:flex;align-items:center;gap:6px;color:var(--text);padding-bottom:11px">
        <input type="checkbox" name="cInclude" data-wc-include ${c.include !== false ? 'checked' : ''} style="width:auto" />
        <span>Add to total</span>
      </label>
      <button type="button" class="icon-btn sm" data-action="wallet-remove-currency" title="Remove currency" aria-label="Remove ${escapeHtml(c.code || 'currency')}" style="margin-bottom:0">${icon('trash')}</button>
    </div>`).join('')
}

// Wallet total split into the pieces the totals are built from.
function walletBreakdown(wallet) {
  const currencies = store.walletCurrencies(wallet.id).map((c) => {
    const amount = store.walletCurrencyBalance(wallet.id, c.code)
    return {
      code: c.code,
      amount,
      include: c.include !== false,
      rate: store.rateFor(c.code),
      converted: store.toMainCurrency(amount, c.code)
    }
  })
  const first = currencies[0] || { code: '', amount: 0, include: true, rate: 0, converted: 0 }
  return {
    balance: store.walletBalance(wallet.id),
    allowable: Math.max(0, Number(wallet.allowable) || 0),
    spendable: store.walletSpendable(wallet.id),
    currencies,
    // Mirrors of the first currency, kept for older call sites.
    foreign: first.amount,
    currency: first.code,
    rate: first.rate,
    converted: first.converted,
    total: store.walletTotal(wallet.id)
  }
}

function walletBreakdownText(parts) {
  const bits = [`Start + moves ${money(parts.balance)}`]
  if (parts.allowable) bits.push(`allowable ${money(parts.allowable)}`)
  parts.currencies.forEach((c) => {
    if (!c.amount) return
    const label = `${plainMoney(c.amount)} ${escapeHtml(c.code)}`
    if (c.include === false) bits.push(`${label} (not in total)`)
    else bits.push(c.converted === null ? `${label} (no rate)` : `${label} ≈ ${money(c.converted)}`)
  })
  return bits.join(' · ')
}

// What the total balance is made of: the wallet balances in the main currency,
// the amount allowed on top of them, and any second balance held in another
// currency. Wallets whose other currency has no saved rate are counted out
// rather than silently added up wrong.
function walletsTotalsLine(totals) {
  const settings = store.getSettings()
  const main = escapeHtml(settings.mainCurrency)
  const bits = [`${main} balance ${money(totals.main)}`]
  if (totals.allowable) bits.push(`allowable ${money(totals.allowable)}`)
  totals.currencies.forEach((c) => {
    const label = currencyLabel(c.code)
    if (!c.included) bits.push(`${label} ${plainMoney(c.amount)} (not in total)`)
    else bits.push(c.rated
      ? `${label} ${plainMoney(c.amount)} ≈ ${money(c.main)}`
      : `${label} ${plainMoney(c.amount)} (no rate)`)
  })
  if (totals.unrated) bits.push(`${totals.unrated} wallet${totals.unrated === 1 ? '' : 's'} not converted — set the rate in Settings`)
  if (totals.excludedCount) bits.push(`${totals.excludedCount} wallet${totals.excludedCount === 1 ? '' : 's'} excluded (${money(totals.excluded)})`)
  return `<p class="sub" style="margin-top:4px">Wallets: ${bits.join(' · ')}</p>`
}

function walletRow(wallet) {
  const parts = walletBreakdown(wallet)
  return `
    <article class="item" data-action="open-wallet" data-id="${wallet.id}">
      ${walletAvatar(wallet)}
      <div class="body">
        <div class="title">${escapeHtml(wallet.name)}</div>
        <div class="meta"><span class="badge ${wallet.status === 'Freezed' ? 'red' : 'green'}">${wallet.status}</span>${wallet.excluded ? '<span class="badge">Excluded</span>' : ''}${escapeHtml(wallet.type)}${parts.currencies.filter((c) => c.amount).map((c) => ` · ${escapeHtml(c.code)} ${plainMoney(c.amount)}${c.include === false ? ' (not in total)' : ''}`).join('')}</div>
        <div class="meta">${walletBreakdownText(parts)}</div>
      </div>
      <div class="amount ${parts.total < 0 ? 'neg' : ''} mono">${money(parts.total)}</div>
    </article>
  `
}

function renderTrend() {
  const data = store.monthlyTrend(6)
  const max = Math.max(1, ...data.map((d) => Math.max(d.income, d.expense)))
  return `
    <section class="section">
      <div class="section-head"><h2>Cash flow</h2><span class="item-meta">${data.length} months</span></div>
      <div class="card">
        <div class="chart">
          ${data.map((d) => `
            <div class="chart-col" title="${escapeHtml(store.monthLabel(d.month))}: +${money(d.income)} / -${money(d.expense)}">
              <div class="chart-bars">
                <i style="height:${Math.max(3, Math.round((d.income / max) * 100))}%;background:var(--green)"></i>
                <i style="height:${Math.max(3, Math.round((d.expense / max) * 100))}%;background:var(--red)"></i>
              </div>
              <span class="chart-x">${escapeHtml(d.label)}</span>
            </div>
          `).join('')}
        </div>
        <div class="legend">
          <span><i style="background:var(--green)"></i>Income ${money(data.reduce((s, d) => s + d.income, 0))}</span>
          <span><i style="background:var(--red)"></i>Expense ${money(data.reduce((s, d) => s + d.expense, 0))}</span>
        </div>
      </div>
    </section>
  `
}

function budgetBar(category) {
  const pct = category.budget > 0 ? Math.round((category.spent / category.budget) * 100) : 0
  const state = pct >= 100 ? 'over' : pct >= 80 ? 'warn' : ''
  const over = category.budget > 0 && category.spent > category.budget
  const displayPct = Math.min(999, pct)
  // The chosen icon, or the category's initial when none is set.
  const glyph = category.icon
    ? icon(category.icon)
    : escapeHtml((category.name || '?').trim().charAt(0).toUpperCase())
  return `
    <div class="budget-row">
      <div class="top">
        <span class="cat-name">
          <span class="cat-tile" style="background:${softColor(category.color)};color:${escapeHtml(category.color)}">${glyph}</span>
          <span class="cat-name-text">${escapeHtml(category.name)}</span>
        </span>
        <span class="pct ${state}">${displayPct}%</span>
      </div>
      <div class="bar"><span class="${state}" style="width:${Math.min(100, pct)}%"></span></div>
      <div class="split">
        <span class="mono"><b>${money(category.spent)}</b><span class="muted"> / ${money(category.budget)}</span></span>
        <span class="left ${over ? 'over' : ''}">${over ? `${money(category.spent - category.budget)} over` : `${money(Math.max(0, category.budget - category.spent))} left`}</span>
      </div>
    </div>
  `
}

// How each debt type moves money, and how its rows should read. Lent / Return
// take money out of a wallet; Collect / Borrow bring money in.
const DEBT_TYPES = {
  Lent: { label: 'Lent', badge: 'red', avatar: 'expense', glyph: 'up', sign: 'neg', hint: 'You gave this from the wallet. Collect it back from the person — in one go or in pieces.' },
  Collect: { label: 'Collect', badge: 'green', avatar: 'income', glyph: 'down', sign: 'pos', hint: 'This person paid you back, so the money goes into the wallet.' },
  Borrow: { label: 'Borrow', badge: 'gold', avatar: 'income', glyph: 'down', sign: 'pos', hint: 'You took this from the person into the wallet. Return it later — in one go or in pieces.' },
  Return: { label: 'Return', badge: 'red', avatar: 'expense', glyph: 'up', sign: 'neg', hint: 'You paid the person back, so the money leaves the wallet.' }
}

function debtTypeInfo(direction) {
  return DEBT_TYPES[direction] || DEBT_TYPES.Lent
}

// ---------- debt linking helpers ----------

// The record currently open in the debt form, so a linked Collect / Return does
// not count its own amount against the room it is allowed to use.
function currentDebtFormId() {
  const form = document.querySelector('form[data-form="debt"]')
  return form ? (form.dataset.id || '') : ''
}

// Options for the "Collect from" / "Return against" picker. Open Lent / Borrow
// records come first; an already-linked parent is kept even once it is settled,
// so editing an old Collect doesn't lose its target.
function debtParentOptionsHtml(direction, selected, excludeId) {
  const want = direction === 'Collect' ? 'Lent' : 'Borrow'
  const skip = excludeId || ''
  const list = store.openDebtParents(direction).map((p) => ({ id: p.id, person: p.person, name: p.name }))
  if (selected && !list.some((p) => p.id === selected)) {
    const current = store.findDebt(selected)
    if (current && current.direction === want) {
      list.unshift({ id: current.id, person: current.person, name: current.name })
    }
  }
  const options = list.map((p) => {
    const left = store.debtRemaining(p.id, skip)
    return `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${escapeHtml(p.person)}${p.name ? ` — ${escapeHtml(p.name)}` : ''} · ${money(left)} left</option>`
  }).join('')
  const placeholder = list.length
    ? 'Choose…'
    : `No open ${want === 'Lent' ? 'Lent' : 'Borrow'} transactions`
  return `<option value="">${placeholder}</option>${options}`
}

// Keep the amount box in step with the picked Lent / Borrow: it can never be
// more than what is left to collect / return.
function updateDebtAmountLimit() {
  const form = document.querySelector('form[data-form="debt"]')
  if (!form) return
  const hint = document.getElementById('debt-amount-limit')
  const dirField = form.querySelector('select[name="direction"]')
  const direction = dirField ? dirField.value : 'Lent'
  const amount = form.querySelector('input[name="amount"]')
  const select = form.querySelector('select[data-debt-parent]')
  if (!amount || !select) return
  if (direction !== 'Collect' && direction !== 'Return') {
    if (hint) hint.textContent = ''
    return
  }
  const parent = select.value ? store.findDebt(select.value) : null
  if (!parent) {
    amount.removeAttribute('max')
    if (hint) hint.textContent = 'Choose which transaction this settles.'
    return
  }
  const remaining = store.debtRemaining(parent.id, currentDebtFormId())
  // The amount box is in whichever currency is picked, so the cap follows it.
  const currencySel = form.querySelector('[data-amount-currency]')
  const code = store.currencyCode(currencySel ? currencySel.value : '')
  const mainCode = store.currencyCode(store.getSettings().mainCurrency)
  const rate = code && code !== mainCode ? store.rateFor(code) : 1
  const shown = rate > 0 ? Math.floor((remaining / rate) * 100) / 100 : remaining
  amount.max = shown
  if (hint) {
    const word = direction === 'Collect' ? 'to collect' : 'to return'
    const extra = code && code !== mainCode && rate > 0 ? ` (${plainMoney(shown)} ${code})` : ''
    hint.textContent = `${money(remaining)} still ${word} on this record${extra} — you can ${direction === 'Collect' ? 'collect' : 'return'} up to that.`
  }
}

// Show / hide the parent picker and the wallet-exclusion box as the type changes.
function syncDebtTypeFields(direction) {
  const hint = document.getElementById('debt-type-hint')
  if (hint) hint.textContent = debtTypeInfo(direction).hint
  const linked = direction === 'Collect' || direction === 'Return'
  const wrap = document.getElementById('debt-parent-wrap')
  if (wrap) wrap.style.display = linked ? '' : 'none'
  const excludeWrap = document.getElementById('debt-exclude-wrap')
  if (excludeWrap) excludeWrap.style.display = linked ? 'none' : ''
  const label = document.getElementById('debt-parent-label')
  if (label && label.firstChild) {
    label.firstChild.textContent = direction === 'Return' ? 'Return against (Borrow)' : 'Collect from (Lent)'
  }
  const select = document.getElementById('debt-parent-select')
  if (select) {
    select.required = linked
    if (linked) select.innerHTML = debtParentOptionsHtml(direction, '', currentDebtFormId())
    else select.value = ''
  }
  updateDebtAmountLimit()
}

// One debt row with its Collect / Return action, shared by the Debts section on
// the More screen and the Debt transactions section on the Activity tab. The row
// itself opens the editor when tapped.
function debtTxRow(d) {
  const info = debtTypeInfo(d.direction)
  const title = escapeHtml(d.name || d.person)
  const personBit = d.name ? ` <span class="muted">· ${escapeHtml(d.person)}</span>` : ''
  const linked = d.direction === 'Collect' || d.direction === 'Return'
  const parent = linked && d.parentId ? store.findDebt(d.parentId) : null
  let stateBit = ''
  if (d.direction === 'Lent' || d.direction === 'Borrow') {
    const word = d.direction === 'Lent' ? 'to collect' : 'to return'
    stateBit = d.status === 'Done'
      ? '<span class="badge green">Done</span>'
      : `<span class="badge gold">${money(d.remaining)} ${word}</span>`
  } else if (parent) {
    stateBit = `<span class="muted">against ${escapeHtml(parent.person)}${parent.name ? ` · ${escapeHtml(parent.name)}` : ''}</span>`
  }
  const walletBit = d.walletId
    ? `${escapeHtml(store.walletName(d.walletId))}${d.excludeFromWallet ? ' (excluded)' : ''}`
    : ''
  const bits = [
    `<span class="badge ${info.badge}">${info.label}</span>`,
    `${info.sign === 'pos' ? '+' : '−'}${amountLabel(d)}${amountMainNote(d)}`,
    d.date ? `${store.formatDate(d.date)}${d.time ? ` · ${d.time}` : ''}` : '',
    d.expectedDate ? `due ${store.formatDate(d.expectedDate)}` : '',
    walletBit,
    d.number ? `☎ ${escapeHtml(d.number)}` : ''
  ].filter(Boolean)
  const canCollect = d.direction === 'Lent' && d.status !== 'Done'
  const canReturn = d.direction === 'Borrow' && d.status !== 'Done'
  const actions = [canCollect || canReturn ? `
      <div class="row-actions debt-actions">
        ${canCollect ? `<button class="ghost-btn compact" data-action="debt-collect" data-id="${d.id}">Collect</button>` : ''}
        ${canReturn ? `<button class="ghost-btn compact" data-action="debt-return" data-id="${d.id}">Return</button>` : ''}
      </div>` : ''].join('')
  return `
    <article class="item" data-action="edit-debt" data-id="${d.id}">
      <span class="avatar ${info.avatar}">${icon(info.glyph)}</span>
      <div class="body">
        <div class="title">${title}${personBit}</div>
        <div class="meta">${bits.join(' · ')}${stateBit ? ' · ' + stateBit : ''}</div>
        ${attachmentLine(d, 'debt')}
      </div>
      ${actions}
    </article>
  `
}

function txRow(tx, walletId) {
  let avatar = ''
  let title = ''
  let meta = ''
  let amount = ''
  let badge = ''
  let note = ''
  if (tx.kind === 'income') {
    avatar = `<span class="avatar income">${icon('up')}</span>`
    title = escapeHtml(tx.name)
    badge = '<span class="badge kind-income">Income</span>'
    meta = `${escapeHtml(store.sourceName(tx.sourceId) || 'Income')} · ${escapeHtml(store.walletName(tx.walletId) || 'No wallet')}`
    amount = `<div class="amount pos mono" ${tx.pending ? 'style="opacity:.55"' : ''}>+${amountLabel(tx)}${amountMainLine(tx)}</div>`
    note = `${tx.time ? `${tx.time} · ` : ''}${store.formatDate(tx.date)}${itemsSummary(tx)}`
  } else if (tx.kind === 'expense') {
    avatar = `<span class="avatar expense">${icon('down')}</span>`
    title = escapeHtml(tx.name)
    badge = '<span class="badge kind-expense">Expense</span>'
    meta = `${escapeHtml(store.categoryName(tx.categoryId) || 'Uncategorised')} · ${escapeHtml(store.walletName(tx.walletId) || 'No wallet')}`
    amount = `<div class="amount neg mono" ${tx.pending ? 'style="opacity:.55"' : ''}>-${amountLabel(tx)}${amountMainLine(tx)}</div>`
    note = `${tx.time ? `${tx.time} · ` : ''}${store.formatDate(tx.date)}${itemsSummary(tx)}`
  } else if (tx.kind === 'debt') {
    const info = debtTypeInfo(tx.direction)
    avatar = `<span class="avatar ${info.avatar}">${icon(info.glyph)}</span>`
    title = escapeHtml(tx.name || tx.person)
    badge = `<span class="badge ${info.badge}">${info.label}</span>`
    meta = `${escapeHtml(tx.person)} · ${escapeHtml(store.walletName(tx.walletId) || 'No wallet')}`
    amount = `<div class="amount ${info.sign} mono">${info.sign === 'pos' ? '+' : '-'}${amountLabel(tx)}${amountMainLine(tx)}</div>`
    note = `${store.formatDate(tx.date)}${tx.time ? ` · ${tx.time}` : ''}`
  } else {
    avatar = `<span class="avatar transfer">${icon('transfer')}</span>`
    title = 'Transfer'
    badge = '<span class="badge kind-transfer">Transfer</span>'
    meta = `${escapeHtml(store.walletName(tx.fromId) || '?')} → ${escapeHtml(store.walletName(tx.toId) || '?')}`
    amount = `<div class="amount mono" ${tx.pending ? 'style="opacity:.55"' : ''}>${amountLabel(tx)}${amountMainLine(tx)}</div>`
    note = `${store.formatDate(tx.date)}${tx.time ? ` · ${tx.time}` : ''}${tx.releasedDate ? ` · released ${store.formatDate(tx.releasedDate)}` : ''}${tx.fee ? ` · fee ${hasForeignAmount(tx) ? `${plainMoney(tx.originalFee)} ${escapeHtml(tx.currency)}` : money(tx.fee)}` : ''}`
  }
  const pendingBadge = tx.pending ? ' <span class="badge gold">Pending</span>' : ''
  return `
    <article class="item tx-card" data-action="${tx.kind === 'debt' ? 'edit-debt' : 'edit-transaction'}" data-kind="${tx.kind}" data-id="${tx.id}">
      <div class="tx-card-top">
        ${avatar}
        <div class="body">
          <div class="title">${title}${badge}${pendingBadge}</div>
          <div class="meta">${meta}</div>
        </div>
        ${amount}
      </div>
      <div class="tx-card-note">${escapeHtml(note)}</div>
      ${attachmentLine(tx)}
      ${snapshotLine(tx, walletId)}
    </article>
  `
}

// One row in the Pending list: a transfer, or an income / expense saved as
// pending. Releasing it marks the record as moved today.
function pendingRow(rec) {
  const key = `${rec.kind}:${rec.id}`
  const checked = pendingSelected.has(key)
  const actions = `
      <div class="row-actions">
        <button class="mini-btn" data-action="edit-transaction" data-kind="${rec.kind}" data-id="${rec.id}" title="Edit" aria-label="Edit pending ${rec.kind}">${icon('edit')}</button>
        <button class="ghost-btn compact" data-action="release-pending" data-kind="${rec.kind}" data-id="${rec.id}">Release</button>
      </div>`
  if (rec.kind === 'transfer') {
    return `
      <article class="item pending-row">
        <label class="pending-select"><input type="checkbox" data-action="toggle-pending-select" data-key="${key}" ${checked ? 'checked' : ''} aria-label="Select pending transaction"></label>
        <span class="avatar pending-amber">${icon('up')}</span>
        <div class="body">
          <div class="title">${escapeHtml(store.walletName(rec.fromId) || '?')} → ${escapeHtml(store.walletName(rec.toId) || '?')}</div>
          <div class="meta">${amountLabel(rec)}${rec.fee ? ` + fee ${hasForeignAmount(rec) ? `${plainMoney(rec.originalFee)} ${escapeHtml(rec.currency)}` : money(rec.fee)}` : ''}${amountMainNote(rec)} · ${store.formatDate(rec.date)}${rec.time ? ' · ' + rec.time : ''}</div>
          ${attachmentLine(rec, 'transfer')}
          ${snapshotLine({ ...rec, kind: 'transfer' })}
        </div>
        ${actions}
      </article>
    `
  }
  const isIncome = rec.kind === 'income'
  const meta = [
    `${isIncome ? '+' : '−'}${amountLabel(rec)}${amountMainNote(rec)}`,
    isIncome ? (store.sourceName(rec.sourceId) || 'Income') : (store.categoryName(rec.categoryId) || 'Uncategorised'),
    store.walletName(rec.walletId) || 'No wallet',
    `${store.formatDate(rec.date)}${rec.time ? ' · ' + rec.time : ''}`
  ].map((bit) => escapeHtml(bit)).join(' · ') + itemsSummary(rec)
  return `
    <article class="item pending-row">
      <label class="pending-select"><input type="checkbox" data-action="toggle-pending-select" data-key="${key}" ${checked ? 'checked' : ''} aria-label="Select pending transaction"></label>
      <span class="avatar pending-amber ${isIncome ? 'income' : 'expense'}">${icon(isIncome ? 'up' : 'down')}</span>
      <div class="body">
        <div class="title">${escapeHtml(rec.name)} <span class="badge gold">Pending</span></div>
        <div class="meta">${meta}</div>
        ${attachmentLine(rec)}
        ${snapshotLine(rec)}
      </div>
      ${actions}
    </article>
  `
}

// ---------- activity period filters ----------

// Day/Week always follow today; Month/Year follow the month the user has
// navigated to, so the arrows still work (year steps by 12 months).
function periodRange(period) {
  const today = store.todayISO()
  if (period === 'day') return { from: today, to: today }
  if (period === 'week') {
    const start = new Date(`${today}T00:00:00`)
    start.setDate(start.getDate() - start.getDay())
    const end = new Date(start)
    end.setDate(start.getDate() + 6)
    return { from: store.todayISO(start), to: store.todayISO(end) }
  }
  if (period === 'year') {
    const y = month.slice(0, 4)
    return { from: `${y}-01-01`, to: `${y}-12-31` }
  }
  const [y, m] = month.split('-').map(Number)
  const lastDay = new Date(y, m, 0).getDate()
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }
}

function periodTitle(period, range) {
  if (period === 'day') return store.formatDate(range.from)
  if (period === 'week') return `${store.formatDate(range.from)} – ${store.formatDate(range.to)}`
  if (period === 'year') return range.from.slice(0, 4)
  return store.monthLabel(month)
}

function periodWord(period) {
  if (period === 'day') return 'today'
  if (period === 'week') return 'this week'
  if (period === 'year') return 'this year'
  return 'this month'
}

// ---------- activity filtering / sorting ----------

const TX_SORTS = [
  ['date-desc', 'Date: newest first'],
  ['date-asc', 'Date: oldest first'],
  ['amount-desc', 'Amount: high to low'],
  ['amount-asc', 'Amount: low to high']
]

// Free-text search covers the description, its category / income source, the
// wallets involved, the kind, the date and the amount.
function txHaystack(t) {
  const bits = [t.name, t.kind]
  if (t.kind === 'income') bits.push(store.sourceName(t.sourceId))
  if (t.kind === 'expense') bits.push(store.categoryName(t.categoryId))
  if (t.kind === 'transfer') bits.push(store.walletName(t.fromId), store.walletName(t.toId))
  if (t.kind === 'debt') bits.push(t.person, t.number, t.direction)
  bits.push(store.walletName(t.walletId), t.effDate || t.date, String(t.amount), String(t.originalAmount || ''), t.currency || '')
  return bits.filter(Boolean).join(' ').toLowerCase()
}

// Transactions matching the active period, kind, wallet and search — already
// sorted in the chosen order.
let _visCache = { src: null, key: '', list: null }
function visibleTransactions() {
  const src = store.getTransactions()
  const key = `${txPeriod}\0${txFilter}\0${txWallet}\0${txSearch}\0${txSort}\0${month}`
  if (_visCache.src === src && _visCache.key === key) return _visCache.list
  const range = periodRange(txPeriod)
  const q = txSearch.trim().toLowerCase()
  const list = []
  for (let i = 0; i < src.length; i++) {
    const t = src[i]
    const d = t.effDate || t.date
    if (d < range.from || d > range.to) continue
    if (txFilter !== 'all' && t.kind !== txFilter) continue
    if (txWallet) {
      const ids = t.kind === 'transfer' ? [t.fromId, t.toId] : [t.walletId]
      if (!ids.includes(txWallet)) continue
    }
    if (q && !txHaystack(t).includes(q)) continue
    list.push(t)
  }
  const amount = (t) => Math.abs(Number(t.amount) || 0)
  const dateOf = (t) => t.effDate || t.date
  const byDateDesc = (a, b) => (dateOf(a) === dateOf(b)
    ? String(b.time || '').localeCompare(String(a.time || ''))
    : (dateOf(a) < dateOf(b) ? 1 : -1))
  // Default sort matches store.getTransactions() order (date desc), so skip re-sort.
  if (txSort === 'date-asc') {
    list.sort((a, b) => (dateOf(a) === dateOf(b)
      ? String(a.time || '').localeCompare(String(b.time || ''))
      : (dateOf(a) < dateOf(b) ? -1 : 1)))
  } else if (txSort === 'amount-desc') {
    list.sort((a, b) => amount(b) - amount(a) || byDateDesc(a, b))
  } else if (txSort === 'amount-asc') {
    list.sort((a, b) => amount(a) - amount(b) || byDateDesc(a, b))
  }
  _visCache = { src, key, list }
  return list
}

function sortOptions() {
  return TX_SORTS.map(([value, label]) =>
    `<option value="${value}" ${txSort === value ? 'selected' : ''}>${label}</option>`).join('')
}

function walletFilterOptions() {
  const list = store.getWallets().map((w) =>
    `<option value="${w.id}" ${txWallet === w.id ? 'selected' : ''}>${escapeHtml(w.name)}</option>`).join('')
  return `<option value="" ${txWallet ? '' : 'selected'}>All wallets</option>${list}`
}

// Period label + income / expense / net for whatever the list currently shows.
// Records sitting in excluded wallets are still listed below, but they are
// left out of the figures — the wallet opted out of every total.
function txSummaryHtml() {
  const range = periodRange(txPeriod)
  const inPeriod = store.getTransactions().filter((t) => {
    const d = t.effDate || t.date
    return d >= range.from && d <= range.to
  })
  const list = visibleTransactions()
  const counted = (t) => !store.walletExcluded(t)
  const income = list.filter((t) => t.kind === 'income' && counted(t)).reduce((s, t) => s + t.amount, 0)
  const expense = list.filter((t) => t.kind === 'expense' && counted(t)).reduce((s, t) => s + t.amount, 0)
  const net = income - expense
  const excludedCount = inPeriod.filter((t) => (t.kind === 'income' || t.kind === 'expense') && !counted(t)).length
  const count = list.length === inPeriod.length
    ? `${inPeriod.length} transaction${inPeriod.length === 1 ? '' : 's'}`
    : `${list.length} of ${inPeriod.length} transactions`
  return `
    <p class="muted tight" style="margin-bottom:8px">${escapeHtml(periodTitle(txPeriod, range))} · ${count}${excludedCount ? ` · ${excludedCount} in excluded wallets not counted` : ''}</p>
    <div class="hero-tiles" style="margin-top:0">
      <div class="tile income">
        <span class="tile-label">${icon('up')} Income</span>
        <span class="tile-figure mono">${moneyPreview(income, 'act-income')}</span>
      </div>
      <div class="tile expense">
        <span class="tile-label">${icon('down')} Expense</span>
        <span class="tile-figure mono">${moneyPreview(expense, 'act-expense')}</span>
      </div>
      <div class="tile">
        <span class="tile-label">Net</span>
        <span class="tile-figure mono ${net >= 0 ? '' : 'neg'}">${moneyPreview(net, 'act-net')}</span>
      </div>
    </div>
  `
}

function txDateLabel(key) {
  const today = store.todayISO()
  const d = new Date(`${today}T00:00:00`)
  d.setDate(d.getDate() - 1)
  const yesterday = store.todayISO(d)
  const prefix = key === today ? 'Today' : key === yesterday ? 'Yesterday' : ''
  return `${prefix ? `${prefix} — ` : ''}${store.formatDate(key)}`
}

function txListHtml() {
  const all = visibleTransactions()
  if (!all.length) {
    const q = txSearch.trim()
    const reason = q
      ? `No transactions match "${q.length > 40 ? `${q.slice(0, 40)}…` : q}".`
      : `No ${txFilter === 'all' ? '' : `${txFilter} `}transactions ${periodWord(txPeriod)}${txWallet ? ' in this wallet' : ''}.`
    return emptyState(reason, 'inbox')
  }
  const pages = Math.max(1, Math.ceil(all.length / TX_PAGE_SIZE))
  txPage = Math.min(Math.max(1, txPage), pages)
  const page = all.slice((txPage - 1) * TX_PAGE_SIZE, txPage * TX_PAGE_SIZE)
  const groups = []
  page.forEach((t) => {
    const key = t.effDate || t.date
    let group = groups.find((g) => g.key === key)
    if (!group) {
      group = { key, rows: [], net: 0 }
      groups.push(group)
    }
    group.rows.push(t)
    if (t.kind === 'income') group.net += t.amount
    else if (t.kind === 'expense') group.net -= t.amount
  })
  return groups.map((g) => `
    <div class="tx-group">
      <div class="tx-group-head">
        <span class="label-caps">${escapeHtml(txDateLabel(g.key))}</span>
        <span class="mono">${g.net >= 0 ? '+' : '−'}${money(Math.abs(g.net))} net</span>
      </div>
      ${g.rows.map(txRow).join('')}
    </div>`).join('')
}

// Pager below the list. The select lets you jump straight to a page.
function txPageHtml() {
  const total = visibleTransactions().length
  const pages = Math.max(1, Math.ceil(total / TX_PAGE_SIZE))
  if (total <= TX_PAGE_SIZE) return ''
  txPage = Math.min(Math.max(1, txPage), pages)
  const from = (txPage - 1) * TX_PAGE_SIZE + 1
  const to = Math.min(total, txPage * TX_PAGE_SIZE)
  return `
    <div class="pager-info">Showing ${from}–${to} of ${total}</div>
    <div class="pager-controls">
      <button class="ghost-btn compact" type="button" data-action="tx-page-prev" ${txPage <= 1 ? 'disabled' : ''}>Previous</button>
      <label class="pager-jump">Page
        <select id="tx-page-select">
          ${Array.from({ length: pages }, (_, i) => `<option value="${i + 1}" ${i + 1 === txPage ? 'selected' : ''}>${i + 1} of ${pages}</option>`).join('')}
        </select>
      </label>
      <button class="ghost-btn compact" type="button" data-action="tx-page-next" ${txPage >= pages ? 'disabled' : ''}>Next</button>
    </div>`
}

function resetTxPage() {
  txPage = 1
}

// Live search / sort / wallet changes only swap the results in place, so the
// text field never loses focus or its caret.
function patchTxView() {
  const summary = document.getElementById('tx-results')
  if (summary) summary.innerHTML = txSummaryHtml()
  const list = document.getElementById('tx-list')
  if (list) list.innerHTML = txListHtml()
  const pager = document.getElementById('tx-pager')
  if (pager) pager.innerHTML = txPageHtml()
}

function renderTransactions() {
  const pending = store.getPending()
  const showsMonthNav = txPeriod === 'month' || txPeriod === 'year'
  const periodChips = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']]
  const kindChips = [['all', 'All'], ['income', 'Income'], ['expense', 'Expense'], ['transfer', 'Transfers']]
  return `
    <div class="topbar topbar-inline">
      <div>
        <p class="kicker">Cash flow</p>
        <h1>Activity</h1>
      </div>
      <div class="topbar-actions">
        ${showsMonthNav ? monthNav() : `<span class="pill">${txPeriod === 'day' ? 'Today' : 'This week'}</span>`}
      </div>
    </div>

    <section class="hero" style="padding:14px">
      <div id="tx-results">${txSummaryHtml()}</div>
    </section>

    <div class="filter-bar">
      <div class="search-field">
        ${icon('search')}
        <input id="tx-search" type="text" placeholder="Search description, category, wallet, amount…" aria-label="Search transactions" value="${escapeHtml(txSearch)}" autocomplete="off" />
        <button class="search-clear" type="button" data-action="clear-search" aria-label="Clear search" tabindex="-1">${icon('close')}</button>
      </div>
      <div class="chip-row segmented">
        ${periodChips.map(([value, label]) =>
          `<button class="chip ${txPeriod === value ? 'on' : ''}" data-action="set-period" data-period="${value}">${label}</button>`
        ).join('')}
      </div>
      <div class="chip-row">
        ${kindChips.map(([value, label]) =>
          `<button class="chip ${txFilter === value ? 'on' : ''}" data-action="set-filter" data-filter="${value}">${label}</button>`
        ).join('')}
      </div>
      <div class="row2">
        <label>Sort by<select id="tx-sort">${sortOptions()}</select></label>
        <label>Wallet<select id="tx-wallet">${walletFilterOptions()}</select></label>
      </div>
    </div>

    <div class="list" id="tx-list">
      ${txListHtml()}
    </div>
    <div class="pager" id="tx-pager">
      ${txPageHtml()}
    </div>

    ${pending.length ? `
    <section class="section pending-section" style="margin-top:18px">
      <div class="section-head">
        <h2><span class="pending-dot"></span> Pending (${pending.length})</h2>
        <div class="row-actions" style="gap:6px;flex-wrap:wrap">
          <button class="ghost-btn compact" data-action="pending-select-all">Select all</button>
          <button class="ghost-btn compact" data-action="pending-select-none">Clear</button>
        </div>
      </div>
      <p class="muted tight" style="margin-bottom:10px">Pending entries do not impact wallet balances until explicitly released into the ledger. After release, balance snapshots are re-frozen.</p>
      <div class="list">
        ${pending.map(pendingRow).join('')}
      </div>
      <div class="row-actions" style="margin-top:10px;gap:8px;flex-wrap:wrap">
        <button class="ghost-btn compact pending-release-all" data-action="release-selected-pending">Release selected</button>
        <button class="ghost-btn compact danger" data-action="delete-selected-pending">Delete selected</button>
        <button class="ghost-btn compact" data-action="release-all-pending">Release all</button>
      </div>
    </section>` : ''}

    ${debtSectionHtml()}
  `
}

// Debt transactions get their own section on the Activity tab: a Lent can be
// collected, a Borrow returned, and a fully settled record is marked Done so it
// no longer offers an action. The records are grouped into one card per person
// that the user can collapse and expand; groups keep date order (the newest
// record of each person decides where it sits) and people are matched without
// regard to case or extra spaces, so "Ali" and "ali " land on one card.
function debtPageHtml(total) {
  const pages = Math.max(1, Math.ceil(total / DEBT_PAGE_SIZE))
  if (total <= DEBT_PAGE_SIZE) return ''
  debtPage = Math.min(Math.max(1, debtPage), pages)
  const from = (debtPage - 1) * DEBT_PAGE_SIZE + 1
  const to = Math.min(total, debtPage * DEBT_PAGE_SIZE)
  return `
    <div class="pager" id="debt-pager" style="margin-top:10px">
      <div class="pager-info">Showing ${from}–${to} of ${total}</div>
      <div class="pager-controls">
        <button class="ghost-btn compact" type="button" data-action="debt-page-prev" ${debtPage <= 1 ? 'disabled' : ''}>Previous</button>
        <label class="pager-jump">Page
          <select id="debt-page-select">
            ${Array.from({ length: pages }, (_, i) => `<option value="${i + 1}" ${i + 1 === debtPage ? 'selected' : ''}>${i + 1} of ${pages}</option>`).join('')}
          </select>
        </label>
        <button class="ghost-btn compact" type="button" data-action="debt-page-next" ${debtPage >= pages ? 'disabled' : ''}>Next</button>
      </div>
    </div>`
}

function debtSectionHtml() {
  const debts = store.getDebts()
  const summary = store.debtSummary()
  const open = debts.filter((d) => d.status === 'Open' && (d.direction === 'Lent' || d.direction === 'Borrow')).length
  const parts = [
    `Lent ${money(summary.lent)} · collected ${money(summary.collected)} · to collect ${money(summary.outstanding)}`,
    (summary.borrowed || summary.returned)
      ? `Borrowed ${money(summary.borrowed)} · returned ${money(summary.returned)} · to return ${money(summary.payable)}`
      : ''
  ].filter(Boolean)
  const groups = debtGroupsByPerson(debts)
  const pages = Math.max(1, Math.ceil(groups.length / DEBT_PAGE_SIZE))
  debtPage = Math.min(Math.max(1, debtPage), pages)
  const pageGroups = groups.slice((debtPage - 1) * DEBT_PAGE_SIZE, debtPage * DEBT_PAGE_SIZE)
  return `
    <section class="section debts-section" style="margin-top:18px">
      <div class="section-head">
        <h2>${icon('person')} Debts and Receivables</h2>
        <button class="ghost-btn compact" data-action="new-debt">+ Add</button>
      </div>
      <div class="debts-metrics">
        <div><span>Lent / to collect</span><b class="mono pos">${money(summary.lent)} <small>· ${money(summary.outstanding)}</small></b></div>
        <div><span>Borrowed / to return</span><b class="mono neg">${money(summary.borrowed)} <small>· ${money(summary.payable)}</small></b></div>
      </div>
      <p class="muted tight" style="margin-bottom:10px">${open} still open · ${parts.join(' · ')}</p>
      <div class="list">
        ${pageGroups.length ? pageGroups.map(debtGroupCard).join('') : emptyState('No debt transactions yet.', 'inbox')}
      </div>
      ${debtPageHtml(groups.length)}
    </section>
  `
}

// Fold the debt records into one group per person, in first-appearance order.
function debtGroupsByPerson(debts) {
  const byPerson = new Map()
  debts.forEach((d) => {
    const person = d.person || 'Someone'
    const key = person.trim().toLowerCase() || 'someone'
    if (!byPerson.has(key)) {
      byPerson.set(key, { key, person, rows: [], lent: 0, collected: 0, borrowed: 0, returned: 0 })
    }
    const group = byPerson.get(key)
    group.rows.push(d)
    if (d.direction === 'Lent') group.lent += d.amount
    else if (d.direction === 'Collect') group.collected += d.amount
    else if (d.direction === 'Borrow') group.borrowed += d.amount
    else if (d.direction === 'Return') group.returned += d.amount
  })
  return [...byPerson.values()].map((g) => ({
    ...g,
    receivable: roundMoney(Math.max(0, g.lent - g.collected)),
    payable: roundMoney(Math.max(0, g.borrowed - g.returned))
  }))
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100
}

// One person card: a header with the running balance, and the person's debt
// records underneath when it is expanded.
function debtGroupCard(group) {
  const isOpen = debtOpenPeople.has(group.key)
  const summaryBits = [
    group.receivable > 0 ? `owes you ${money(group.receivable)}` : '',
    group.payable > 0 ? `you owe ${money(group.payable)}` : '',
    `${group.rows.length} record${group.rows.length === 1 ? '' : 's'}`
  ].filter(Boolean).join(' · ')
  return `
    <div class="debt-group ${isOpen ? 'open' : ''}">
      <button type="button" class="debt-group-head" data-action="toggle-debt-person" data-person="${escapeHtml(group.key)}" aria-expanded="${isOpen}">
        <span class="avatar debt">${icon('person')}</span>
        <div class="body">
          <div class="title">${escapeHtml(group.person)}</div>
          <div class="meta">${summaryBits || 'No records'}</div>
        </div>
        <span class="debt-group-chev" aria-hidden="true">${icon('right')}</span>
      </button>
      ${isOpen ? `<div class="debt-group-body">${group.rows.map(debtTxRow).join('')}</div>` : ''}
    </div>
  `
}

// Short pager caption. The full "November 2026" made the month row too wide
// for a phone topbar, so it wrapped underneath the page title; the full label
// still shows in the hero and section headers.
function monthNavLabel() {
  if (monthStep() === 12) return month.slice(0, 4)
  const d = new Date(`${month}-01T00:00:00`)
  if (Number.isNaN(d.getTime())) return store.monthLabel(month)
  return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
}

function monthNav() {
  return `
    <div class="month-nav">
      <button class="icon-btn sm" data-action="month-prev" aria-label="Previous month">${icon('left')}</button>
      <button class="ghost-btn compact month-nav-label" data-action="month-now" title="${escapeHtml(monthStep() === 12 ? `Jump to ${month.slice(0, 4)}` : store.monthLabel(month))}">${escapeHtml(monthNavLabel())}</button>
      <button class="icon-btn sm" data-action="month-next" aria-label="Next month">${icon('right')}</button>
    </div>
  `
}

// ---------- goals ----------

// Months a goal can be pinned to: "Every month" plus a two-year window around
// the current month, so a one-off budget is as easy to set as a standing one.
function goalMonthOptions(selected) {
  const [y, m] = store.monthKey(store.todayISO()).split('-').map(Number)
  const options = [`<option value="" ${selected ? '' : 'selected'}>Every month</option>`]
  for (let i = -12; i <= 11; i += 1) {
    const d = new Date(y, m - 1 + i, 1)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    options.push(`<option value="${key}" ${key === selected ? 'selected' : ''}>${escapeHtml(store.monthLabel(key))}</option>`)
  }
  return options.join('')
}

function goalCard(goal) {
  const p = goal.progress
  const pct = p.limit > 0 ? Math.min(100, Math.round((p.spent / p.limit) * 100)) : 0
  const level = p.over > 0 ? 'over' : p.hit ? 'warn' : 'ok'
  const status = p.over > 0
    ? `${money(p.over)} over limit`
    : p.hit
      ? 'Limit reached'
      : `${money(p.remaining)} left`
  return `
    <article class="goal-card ${level}">
      <div class="goal-top">
        <span class="avatar goal-ico">${icon('target')}</span>
        <div class="body">
          <div class="title">${escapeHtml(goal.name)}${goal.month ? ` <span class="badge gold" title="This goal only counts spending in ${escapeHtml(store.monthLabel(goal.month))}">${escapeHtml(store.monthLabel(goal.month))} only</span>` : ''}</div>
          <div class="meta">${escapeHtml(goal.scope || 'All wallets')} · ${goal.strict ? 'Blocks when full' : 'Warns when full'}</div>
        </div>
        <div class="row-actions">
          <button class="mini-btn" data-action="edit-goal" data-id="${goal.id}" title="Edit goal" aria-label="Edit goal">${icon('edit')}</button>
          <button class="mini-btn danger" data-action="delete-goal" data-id="${goal.id}" title="Delete goal" aria-label="Delete goal">${icon('trash')}</button>
        </div>
      </div>
      <div class="goal-figures">
        <span class="goal-spent mono">${money(p.spent)} <span class="muted">of ${money(p.limit)}</span></span>
        <span class="goal-right">
          <span class="goal-pct">${pct}%</span>
          <span class="goal-status">${status}</span>
        </span>
      </div>
      <div class="bar"><span class="${level === 'over' ? 'over' : level === 'warn' ? 'warn' : ''}" style="width:${pct}%"></span></div>
    </article>
  `
}

function renderGoalsSection() {
  const goals = store.getGoals(month)
  const over = goals.filter((g) => g.progress.over > 0).length
  const near = goals.filter((g) => g.progress.hit && g.progress.over === 0).length
  const alertBits = []
  if (over) alertBits.push(`${over} over the limit`)
  if (near) alertBits.push(`${near} at the limit`)
  return `
    <section class="section">
      <div class="section-head">
        <h2>${icon('target')} Goals</h2>
        <div class="head-actions">
          <span class="item-meta">${escapeHtml(store.monthLabel(month))}</span>
        </div>
      </div>
      <p class="muted tight" style="margin:-2px 0 10px">Optional monthly limits — an expense that would pass a goal's limit is blocked, or asks first.</p>
      <div class="list">
        ${goals.length ? goals.map(goalCard).join('') : emptyState(`No goals for ${escapeHtml(store.monthLabel(month))}. Add a monthly limit to keep spending in check.`, 'target')}
      </div>
      <button class="goal-add-btn" type="button" data-action="new-goal">${icon('plus')}<span>New goal</span></button>
      ${alertBits.length ? `<p class="goal-alert">${icon('warn')}<span>${alertBits.join(' · ')}</span></p>` : ''}
    </section>
  `
}

function renderGoalsCompact() {
  const goals = store.getGoals(month)
  if (!goals.length) return ''
  const top = goals.slice(0, 2)
  return `
    <section class="section">
      <div class="section-head">
        <h2>${icon('target')} Monthly goals</h2>
        <button class="ghost-btn compact" data-screen="plan">Manage</button>
      </div>
      <div class="list">${top.map(goalCard).join('')}</div>
    </section>
  `
}

function renderWallets() {
  const wallets = store.getWallets()
  // Excluded wallets are listed as usual but stay out of the total balance.
  const counted = wallets.filter((w) => !w.excluded)
  const total = counted.reduce((sum, w) => sum + store.walletTotal(w.id), 0)
  const totals = store.walletTotals()
  return `
    <div class="topbar">
      <div>
        <p class="kicker">Accounts</p>
        <h1>Wallets</h1>
      </div>
      <div class="topbar-actions">
        <button class="ghost-btn compact" data-action="new-wallet">+ Add wallet</button>
      </div>
    </div>
    <section class="hero">
      <div class="hero-top">
        <div>
          <span class="label">Total balance</span>
          <div class="value mono">${moneyPreview(total, 'wallets-total')}</div>
          <div class="sub">${counted.length} of ${wallets.length} wallet${wallets.length === 1 ? '' : 's'} · spendable ${money(counted.reduce((sum, w) => sum + store.walletSpendable(w.id), 0))}</div>
        </div>
        <span class="pill ${total >= 0 ? 'pos' : 'neg'}">${total >= 0 ? '▲' : '▼'} ${money(total)}</span>
      </div>
      ${walletsTotalsLine(totals)}
    </section>
    <div class="list">
      ${wallets.length ? wallets.map((w, i) => walletDetailRow(w, i, wallets.length)).join('') : emptyState('No wallets yet. Tap + to add one.', 'wallet')}
    </div>
  `
}

function walletDetailRow(wallet, index, total) {
  const parts = walletBreakdown(wallet)
  const monthTx = store.walletTransactions(wallet.id).filter((r) => store.monthKey(r.date) === month)
  const income = monthTx.filter((r) => r.kind === 'income').reduce((s, r) => s + r.amount, 0)
  const expense = monthTx.filter((r) => r.kind === 'expense').reduce((s, r) => s + r.amount, 0)
  const note = []
  if (income || expense) note.push(`this month +${money(income)} / −${money(expense)}`)
  parts.currencies.forEach((c) => {
    if (!c.amount) return
    note.push(c.include === false
      ? `${plainMoney(c.amount)} ${escapeHtml(c.code)} (not in total)`
      : (c.converted === null
        ? `${plainMoney(c.amount)} ${escapeHtml(c.code)} (no rate)`
        : `${plainMoney(c.amount)} ${escapeHtml(c.code)} ≈ ${money(c.converted)}`))
  })
  return `
    <article class="wallet-card" style="${walletCardStyle(wallet)}" data-action="open-wallet" data-id="${wallet.id}">
      <span class="wallet-tile">${walletIcon(wallet)}</span>
      <div class="body">
        <div class="wallet-name">${escapeHtml(wallet.name)}</div>
        <div class="wallet-kind">
          <span class="badge ${wallet.status === 'Freezed' ? 'red' : 'green'}">${wallet.status}</span>
          ${wallet.excluded ? '<span class="badge">Excluded</span>' : ''}
          <span>${escapeHtml(wallet.type)}</span>
          ${note.length ? `<span>· ${note.join(' · ')}</span>` : ''}
        </div>
      </div>
      <div class="wallet-figure">
        <b class="mono ${parts.total < 0 ? 'neg' : ''}">${money(parts.total)}</b>
        <div class="row-actions">
          <button class="mini-btn" data-action="wallet-up" data-id="${wallet.id}" title="Move up" aria-label="Move ${escapeHtml(wallet.name)} up" ${index === 0 ? 'disabled' : ''}>${icon('up')}</button>
          <button class="mini-btn" data-action="wallet-down" data-id="${wallet.id}" title="Move down" aria-label="Move ${escapeHtml(wallet.name)} down" ${index === total - 1 ? 'disabled' : ''}>${icon('down')}</button>
          <button class="mini-btn" data-action="edit-wallet" data-id="${wallet.id}" title="Edit" aria-label="Edit wallet">${icon('edit')}</button>
          <button class="mini-btn danger" data-action="delete-wallet" data-id="${wallet.id}" title="Delete" aria-label="Delete wallet">${icon('trash')}</button>
        </div>
      </div>
    </article>
  `
}

function renderWalletDetail() {
  const wallet = store.findWallet(walletDetail)
  if (!wallet) {
    walletDetail = null
    return renderWallets()
  }
  const tx = store.walletTransactions(wallet.id)
  const income = tx.filter((r) => r.kind === 'income').reduce((s, r) => s + r.amount, 0)
  const expense = tx.filter((r) => r.kind === 'expense').reduce((s, r) => s + r.amount, 0)
  const inflow = tx.filter((r) => r.kind === 'transfer' && r.dir === 'in' && store.recordCounts(r)).reduce((s, r) => s + r.amount, 0)
  const outflow = tx.filter((r) => r.kind === 'transfer' && r.dir === 'out' && store.recordCounts(r)).reduce((s, r) => s + r.amount + (r.fee || 0), 0)
  const walletGoals = store.getGoals(month).filter((g) => g.walletId === wallet.id)
  const parts = walletBreakdown(wallet)
  const txMonth = tx.filter((r) => store.monthKey(r.effDate || r.date) === month)
  const monthIncome = txMonth.filter((r) => r.kind === 'income').reduce((s, r) => s + r.amount, 0)
  const monthExpense = txMonth.filter((r) => r.kind === 'expense').reduce((s, r) => s + r.amount, 0)
  const walletTxPages = Math.max(1, Math.ceil(txMonth.length / WALLET_TX_PAGE_SIZE))
  walletTxPage = Math.min(Math.max(1, walletTxPage), walletTxPages)
  const txMonthShown = txMonth.slice((walletTxPage - 1) * WALLET_TX_PAGE_SIZE, walletTxPage * WALLET_TX_PAGE_SIZE)
  const walletTxFrom = txMonth.length ? ((walletTxPage - 1) * WALLET_TX_PAGE_SIZE + 1) : 0
  const walletTxTo = Math.min(txMonth.length, walletTxPage * WALLET_TX_PAGE_SIZE)
  return `
    <div class="topbar">
      <div style="display:flex;align-items:center;gap:10px">
        <button class="icon-btn" data-action="wallet-back" aria-label="Back">${icon('left')}</button>
        <span class="wallet-tile sm" style="${wallet.status === 'Freezed' ? '--wc:var(--muted);--wc-soft:var(--card-2)' : walletCardStyle(wallet)}">${walletIcon(wallet)}</span>
        <div>
          <p class="kicker">${escapeHtml(wallet.type)}</p>
          <h1 style="font-size:24px">${escapeHtml(wallet.name)}</h1>
        </div>
      </div>
      <button class="mini-btn" data-action="edit-wallet" data-id="${wallet.id}" aria-label="Edit wallet">${icon('edit')}</button>
    </div>

    <section class="hero">
      <div class="hero-top">
        <div>
          <span class="label">Total in ${escapeHtml(store.getSettings().mainCurrency)}</span>
          <div class="value mono" style="font-size:34px">${moneyPreview(parts.total, `wallet-${wallet.id}`)}</div>
          <div class="sub">Balance ${money(parts.balance)}${parts.allowable ? ` · allowable ${money(parts.allowable)}` : ''}${parts.currencies.filter((c) => c.amount).map((c) => ` · ${escapeHtml(c.code)} ${plainMoney(c.amount)}${c.include === false ? ' (not in total)' : (c.converted === null ? ' (no rate)' : ` ≈ ${money(c.converted)}`)}`).join('')}</div>
          <div class="sub" style="margin-top:4px">You can spend up to ${money(parts.spendable)} from this wallet</div>
        </div>
        <span class="pill ${wallet.status === 'Freezed' ? 'neg' : 'pos'}">${wallet.status}</span>
      </div>
      ${wallet.excluded ? `<p class="sub" style="margin-top:8px">${icon('warn')} Excluded from the total balance — this wallet's money is not counted in it.</p>` : ''}
      <div class="stat-grid">
        <div class="stat"><span class="muted">Income</span><b class="pos mono">${money(income)}</b></div>
        <div class="stat"><span class="muted">Expense</span><b class="neg mono">${money(expense)}</b></div>
        <div class="stat"><span class="muted">Transfers</span><b class="mono">${money(inflow - outflow)}</b></div>
      </div>
      <div class="stat-grid" style="margin-top:10px">
        <div class="stat"><span class="muted">Start (main)</span><b class="mono">${Number(wallet.start) || 0}</b></div>
        <div class="stat"><span class="muted">Allowable</span><b class="mono">${money(parts.allowable)}</b></div>
        <div class="stat"><span class="muted">Spendable</span><b class="mono">${money(parts.spendable)}</b></div>
      </div>
      ${parts.currencies.length ? `<div class="stat-grid" style="margin-top:10px">
        ${parts.currencies.map((c) => `
          <div class="stat"><span class="muted">${escapeHtml(c.code)} balance${c.include === false ? ' (not in total)' : ''}</span><b class="mono">${plainMoney(c.amount)}</b></div>
          <div class="stat"><span class="muted">Worth in ${escapeHtml(store.getSettings().mainCurrency)}</span><b class="mono">${c.include === false ? '—' : (c.converted === null ? 'no rate' : money(c.converted))}</b></div>
          <div class="stat"><span class="muted">Rate</span><b class="mono">${c.rate ? `1 ${escapeHtml(c.code)} = ${c.rate}` : '—'}</b></div>`).join('')}
      </div>` : ''}
      ${parts.spendable < 0 ? `<p class="goal-alert" style="margin-top:12px">${icon('warn')}<span>Spending has passed what this wallet allows</span></p>` : ''}
    </section>

    ${walletGoals.length ? `
    <section class="section">
      <div class="section-head"><h2>${icon('target')} Goals on this wallet</h2></div>
      <div class="list">${walletGoals.map(goalCard).join('')}</div>
    </section>` : ''}

    <section class="section">
      <div class="section-head">
        <div>
          <h2>Activity</h2>
          <p class="muted tight" style="margin:4px 0 0">${escapeHtml(store.monthLabel(month))} · ${txMonth.length} item${txMonth.length === 1 ? '' : 's'} · +${money(monthIncome)} / -${money(monthExpense)}</p>
        </div>
        <div class="head-actions">${monthNav()}</div>
      </div>
      <div class="list">
        ${txMonthShown.length ? txMonthShown.map((row) => txRow(row, wallet.id)).join('') : emptyState(`No transactions for this wallet in ${escapeHtml(store.monthLabel(month))}.`, 'inbox')}
      </div>
      ${txMonth.length > WALLET_TX_PAGE_SIZE ? `
      <div class="pager" style="margin-top:10px">
        <div class="pager-info">Showing ${walletTxFrom}–${walletTxTo} of ${txMonth.length}</div>
        <div class="pager-controls">
          <button class="ghost-btn compact" type="button" data-action="wallet-tx-page-prev" ${walletTxPage <= 1 ? 'disabled' : ''}>Previous</button>
          <label class="pager-jump">Page
            <select id="wallet-tx-page-select">
              ${Array.from({ length: walletTxPages }, (_, i) => `<option value="${i + 1}" ${i + 1 === walletTxPage ? 'selected' : ''}>${i + 1} of ${walletTxPages}</option>`).join('')}
            </select>
          </label>
          <button class="ghost-btn compact" type="button" data-action="wallet-tx-page-next" ${walletTxPage >= walletTxPages ? 'disabled' : ''}>Next</button>
        </div>
      </div>` : ''}
    </section>
  `
}

// ---------- breakdown charts ----------

// Income sources carry no colour of their own, so give the donut a fixed set.
const SOURCE_COLORS = ['#6ea8ff', '#f4b942', '#3ddc84', '#a06bff', '#22b07d', '#f472b6', '#38bdf8', '#fb923c', '#a3e635', '#e879f9', '#f87171', '#60a5fa', '#e8a51c', '#14b8a6']

// Month or year totals keyed by category (expenses) or source (income).
function breakdownTotals(kind, period) {
  const { from, to } = periodRange(period)
  const wanted = kind === 'expense' ? 'expense' : 'income'
  const totals = new Map()
  store.getTransactions().forEach((t) => {
    if (t.kind !== wanted) return
    if (store.walletExcluded(t)) return
    const d = t.effDate || t.date
    if (d < from || d > to) return
    const key = wanted === 'expense' ? (t.categoryId || '') : (t.sourceId || '')
    totals.set(key, (totals.get(key) || 0) + t.amount)
  })
  return totals
}

function breakdownItems(kind, period) {
  const totals = breakdownTotals(kind, period)
  const records = kind === 'expense' ? store.getCategories() : store.getSources()
  const items = [...totals.entries()].map(([id, value], i) => {
    const rec = records.find((r) => r.id === id)
    return {
      id,
      label: rec ? rec.name : (kind === 'expense' ? 'Uncategorised' : 'Unassigned'),
      value,
      color: kind === 'expense' ? (rec ? rec.color : 'var(--muted)') : SOURCE_COLORS[i % SOURCE_COLORS.length]
    }
  })
  return items.sort((a, b) => b.value - a.value)
}

// Short caption shown inside the ring: "Nov 2026" for a month, "2026" a year.
function chartRangeLabel(period) {
  if (period === 'year') return month.slice(0, 4)
  const d = new Date(`${month}-01T00:00:00`)
  if (Number.isNaN(d.getTime())) return store.monthLabel(month)
  return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
}

function donutChart(items) {
  const total = items.reduce((s, it) => s + it.value, 0)
  const radius = 42
  const circumference = 2 * Math.PI * radius
  let offset = 0
  const segments = items.map((it) => {
    const len = total > 0 ? (it.value / total) * circumference : 0
    const seg = `<circle cx="50" cy="50" r="${radius}" fill="none" stroke-width="15" style="stroke:${it.color}" stroke-dasharray="${len.toFixed(2)} ${(circumference - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 50 50)" />`
    offset += len
    return seg
  }).join('')
  const range = chartRangeLabel(chartPeriod)
  return `
    <div class="donut-wrap">
      <svg class="donut" viewBox="0 0 100 100" role="img" aria-label="${escapeHtml(`${money(total)} in ${range}`)}">
        <circle cx="50" cy="50" r="${radius}" fill="none" style="stroke:var(--card-2)" stroke-width="15" />
        ${segments}
      </svg>
      <div class="donut-center">
        <b class="mono">${money(total)}</b>
        <span>${escapeHtml(range)}</span>
      </div>
    </div>
  `
}

function donutLegend(items, total) {
  const rows = items.slice(0, 8).map((it) => `
    <div class="legend-row">
      <span class="legend-dot" style="background:${it.color}"></span>
      <span class="legend-name" title="${escapeHtml(it.label)}">${escapeHtml(it.label)}</span>
      <span class="legend-val mono">${money(it.value)}</span>
      <span class="legend-pct">${total > 0 ? Math.round((it.value / total) * 100) : 0}%</span>
    </div>
  `)
  const rest = items.slice(8)
  if (rest.length) {
    const restTotal = rest.reduce((s, it) => s + it.value, 0)
    rows.push(`
      <div class="legend-row muted">
        <span class="legend-dot" style="background:var(--card-2)"></span>
        <span class="legend-name">Other (${rest.length})</span>
        <span class="legend-val mono">${money(restTotal)}</span>
        <span class="legend-pct">${total > 0 ? Math.round((restTotal / total) * 100) : 0}%</span>
      </div>
    `)
  }
  return `<div class="chart-legend">${rows.join('')}</div>`
}

function breakdownCard(kind, title) {
  const items = breakdownItems(kind, chartPeriod)
  const total = items.reduce((s, it) => s + it.value, 0)
  const range = chartRangeLabel(chartPeriod)
  return `
    <div class="card donut-card">
      <h3 class="donut-title">${escapeHtml(title)}</h3>
      ${items.length ? `${donutChart(items)}${donutLegend(items, total)}`
        : `<p class="muted tight">No ${kind === 'expense' ? 'spending' : 'income'} recorded in ${escapeHtml(range)}.</p>`}
    </div>
  `
}

// How many past expenses / incomes still point at this category or source,
// so the delete prompt can say exactly what will survive the deletion.
function categoryUsage(id) {
  return store.getTransactions().filter((t) => t.kind === 'expense' && t.categoryId === id).length
}

function sourceUsage(id) {
  return store.getTransactions().filter((t) => t.kind === 'income' && t.sourceId === id).length
}

// The month the Budgets calendar is showing: its own choice, else the month the
// rest of the Budgets tab is on.
function budgetCalKey() {
  return budgetCal || month || store.monthKey(store.todayISO())
}

function shiftBudgetCal(delta) {
  const [y, m] = budgetCalKey().split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  budgetCal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  budgetCalDay = null
}

function budgetCalLabel(key) {
  const d = new Date(`${key}-01T00:00:00`)
  if (Number.isNaN(d.getTime())) return store.monthLabel(key)
  return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
}

// Everything the calendar and the statistics cards need for one month: the
// transactions, per-day totals, and the derived averages / extremes.
function budgetMonthStats(key) {
  // Excluded wallets are left out unless the "Exclude excluded wallets" switch
  // on the Budget page is turned off.
  const list = store.getTransactions().filter((t) => {
    if (store.monthKey(t.effDate || t.date) !== key) return false
    return !budgetExcludeWallets || !store.walletExcluded(t)
  })
  const dayTotals = new Map()
  const catTotals = new Map()
  let income = 0
  let expense = 0
  list.forEach((t) => {
    const d = t.effDate || t.date
    const day = dayTotals.get(d) || { income: 0, expense: 0, count: 0 }
    if (t.kind === 'income') {
      income += t.amount
      day.income += t.amount
    } else if (t.kind === 'expense') {
      expense += t.amount
      day.expense += t.amount
      const id = t.categoryId || ''
      catTotals.set(id, (catTotals.get(id) || 0) + t.amount)
    }
    day.count += 1
    dayTotals.set(d, day)
  })
  let topCategory = null
  catTotals.forEach((value, id) => {
    if (!topCategory || value > topCategory.value) topCategory = { id, value }
  })
  const [y, m] = key.split('-').map(Number)
  const daysInMonth = new Date(y, m, 0).getDate()
  const spentDays = [...dayTotals.values()].filter((d) => d.expense > 0).length
  const busiest = [...dayTotals.entries()].filter(([, d]) => d.expense > 0).sort((a, b) => b[1].expense - a[1].expense)[0]
  return {
    key,
    list,
    income,
    expense,
    net: income - expense,
    dayTotals,
    topCategory,
    daysInMonth,
    spentDays,
    avgPerDay: daysInMonth ? expense / daysInMonth : 0,
    avgPerSpentDay: spentDays ? expense / spentDays : 0,
    busiest: busiest ? { date: busiest[0], ...busiest[1] } : null
  }
}

// A month grid of daily income-minus-spending, with the tapped day's
// transactions below. Reuses the schedule calendar's styling.
function renderBudgetCalendar() {
  const key = budgetCalKey()
  const stats = budgetMonthStats(key)
  const [y, m] = key.split('-').map(Number)
  const startDow = new Date(y, m - 1, 1).getDay()
  const cells = []
  for (let i = 0; i < startDow; i += 1) cells.push(null)
  for (let d = 1; d <= stats.daysInMonth; d += 1) {
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    cells.push({ day: d, iso, totals: stats.dayTotals.get(iso) || null })
  }
  const selectedTx = budgetCalDay
    ? stats.list.filter((t) => (t.effDate || t.date) === budgetCalDay)
    : []
  return `
    <section class="section">
      <div class="section-head">
        <h2>${icon('cal')} Calendar</h2>
        <div class="month-nav">
          <button class="icon-btn sm" type="button" data-action="budget-cal-prev" aria-label="Previous month">${icon('left')}</button>
          <button class="ghost-btn compact month-nav-label" type="button" data-action="budget-cal-now" title="${escapeHtml(store.monthLabel(key))}">${escapeHtml(budgetCalLabel(key))}</button>
          <button class="icon-btn sm" type="button" data-action="budget-cal-next" aria-label="Next month">${icon('right')}</button>
        </div>
      </div>
      <label class="row2" style="grid-template-columns:auto 1fr;align-items:center;color:var(--text);margin-top:10px">
        <input type="checkbox" id="budget-exclude-wallets" ${budgetExcludeWallets ? 'checked' : ''} style="width:auto" />
        <span>Exclude transactions from excluded wallets</span>
      </label>
      <div class="cal-grid">
        ${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<span class="cal-dow">${d}</span>`).join('')}
        ${cells.map((cell) => {
          if (!cell) return '<span class="cal-day blank"></span>'
          const totals = cell.totals
          if (!totals) return `<span class="cal-day"><span class="cal-num">${cell.day}</span></span>`
          const net = totals.income - totals.expense
          const cls = ['cal-day', 'has']
          if (budgetCalDay === cell.iso) cls.push('sel')
          return `<button class="${cls.join(' ')}" type="button" data-action="budget-cal-select" data-date="${cell.iso}">
            <span class="cal-num">${cell.day}</span>
            <i class="cal-amt" style="color:${net >= 0 ? 'var(--green)' : 'var(--red)'}">${net >= 0 ? '+' : '−'}${plainMoney(Math.abs(net))}</i>
          </button>`
        }).join('')}
      </div>
      <p class="muted tight" style="margin-top:8px">Income minus spending for each day. Tap a highlighted day to see what happened.</p>
      ${budgetCalDay ? `
      <div class="cal-detail">
        <div class="cal-detail-top">
          <b>${escapeHtml(store.formatDate(budgetCalDay))}</b>
          <span class="muted">${selectedTx.length} transaction${selectedTx.length === 1 ? '' : 's'}</span>
        </div>
        <div class="list">${selectedTx.length ? selectedTx.map(txRow).join('') : emptyState('Nothing happened on this day.', 'inbox')}</div>
      </div>` : ''}
    </section>
  `
}

function renderBudgetStats() {
  const key = budgetCalKey()
  const s = budgetMonthStats(key)
  const topCat = s.topCategory ? (store.categoryName(s.topCategory.id) || 'Uncategorised') : '—'
  return `
    <section class="section">
      <div class="section-head">
        <h2>${icon('chart')} Statistics</h2>
        <span class="item-meta">${escapeHtml(store.monthLabel(key))}</span>
      </div>
      <div class="stat-grid">
        <div class="stat"><span class="muted">Income</span><b class="pos mono">${money(s.income)}</b></div>
        <div class="stat"><span class="muted">Expense</span><b class="neg mono">${money(s.expense)}</b></div>
        <div class="stat"><span class="muted">Net</span><b class="mono ${s.net < 0 ? 'neg' : ''}">${money(s.net)}</b></div>
      </div>
      <div class="stat-grid" style="margin-top:10px">
        <div class="stat"><span class="muted">Avg / day</span><b class="mono">${money(s.avgPerDay)}</b></div>
        <div class="stat"><span class="muted">Avg / spending day</span><b class="mono">${money(s.avgPerSpentDay)}</b></div>
        <div class="stat"><span class="muted">Spending days</span><b class="mono">${s.spentDays} / ${s.daysInMonth}</b></div>
      </div>
      <div class="stat-grid" style="margin-top:10px">
        <div class="stat"><span class="muted">Transactions</span><b class="mono">${s.list.length}</b></div>
        <div class="stat"><span class="muted">Top category</span><b style="font-size:13px">${escapeHtml(topCat)}</b></div>
        <div class="stat"><span class="muted">Biggest day</span><b style="font-size:13px">${s.busiest ? `${money(s.busiest.expense)} · ${escapeHtml(store.formatDate(s.busiest.date))}` : '—'}</b></div>
      </div>
      <p class="muted tight" style="margin-top:10px">Averages cover the whole month (${s.daysInMonth} days). Spending days are days with at least one expense.</p>
    </section>
  `
}

function renderBudgets() {
  const catTotals = store.categoryTotals(month)
  const categories = store.getCategories().map((c) => ({ ...c, spent: catTotals[c.id] || 0 }))
  const spent = categories.reduce((s, c) => s + c.spent, 0)
  const budget = categories.reduce((s, c) => s + c.budget, 0)

  return `
    <div class="topbar topbar-inline">
      <div>
        <p class="kicker">Planning</p>
        <h1>Budgets</h1>
      </div>
      <div class="topbar-actions">
        ${monthNav()}
      </div>
    </div>

    <section class="hero" style="padding:16px">
      <span class="label">Spent this month</span>
      <div class="value mono" style="font-size:30px">${moneyPreview(spent, 'budgets-spent')}</div>
      <div class="sub">of ${money(budget)} budgeted</div>
      <div class="progress-track"><div class="progress-fill" style="width:${budget ? Math.min(100, Math.round((spent / budget) * 100)) : 0}%"></div></div>
    </section>

    <section class="section">
      <div class="section-head">
        <h2>${icon('chart')} Breakdown</h2>
        <div class="chip-row segmented">
          <button class="chip ${chartPeriod === 'month' ? 'on' : ''}" type="button" data-action="chart-period" data-value="month">Month</button>
          <button class="chip ${chartPeriod === 'year' ? 'on' : ''}" type="button" data-action="chart-period" data-value="year">Year</button>
        </div>
      </div>
      <div class="chart-grid">
        ${breakdownCard('expense', 'Spending by category')}
        ${breakdownCard('income', 'Income by source')}
      </div>
    </section>

    ${renderBudgetStats()}

    ${renderBudgetCalendar()}
  `
}

// A settings block: an icon tile beside the title, then its controls. This is
// the shape the showcase's Settings tab uses (icon + label + value).
function settingsRow(iconName, title, body) {
  return `
    <div class="budget-row settings-row">
      <div class="top">
        <span><span class="settings-ico">${icon(iconName)}</span>${escapeHtml(title)}</span>
        ${icon('chevron')}
      </div>
      ${body}
    </div>
  `
}

// ---------- storage panel ----------

let storageSnapshot = null
let storageSnapshotAt = 0
let storagePending = false

function storageBodyHtml() {
  const kind = store.storageKind()
  const engine = kind === 'idb' ? 'IndexedDB' : kind === 'local' ? 'localStorage (fallback)' : 'memory only'
  const att = store.attachmentStats()
  const count = `${att.count} attachment${att.count === 1 ? '' : 's'} · ${formatBytes(att.bytes)}`
  const s = storageSnapshot
  let usage = '<p class="muted tight">Measuring device storage…</p>'
  if (s && s.quota > 0) {
    const pct = Math.min(100, Math.round((s.usage / s.quota) * 100))
    usage = `
      <p class="muted tight">Device storage: ${formatBytes(s.usage)} used of ${formatBytes(s.quota)}</p>
      <div class="storage-bar" role="img" aria-label="${pct}% of device storage used"><span style="width:${pct}%"></span></div>`
  }
  return `
    <p class="muted tight">Engine: ${engine}</p>
    <p class="muted tight">${count}</p>
    ${usage}
    <button class="ghost-btn" data-action="persist-storage" style="margin-top:8px">Keep data on this device</button>`
}

function refreshStorageSnapshot(panel) {
  if (storagePending) return
  storagePending = true
  store.storageInfo().then((info) => {
    storageSnapshot = info
    storageSnapshotAt = Date.now()
    if (panel && panel.isConnected) panel.innerHTML = storageBodyHtml()
  }).catch(() => {
    // Leave the "measuring" line rather than showing a wrong number.
  }).finally(() => { storagePending = false })
}

// Symbol quick-picks plus the main / secondary currency and their rates.
function currencySettingsHtml(settings, currencies) {
  return `
    <div class="chip-row">
      ${WALLET_CURRENCY.filter(Boolean).concat(['$', 'E£', '€']).filter((v, i, a) => a.indexOf(v) === i).map((c) =>
        `<button class="chip ${settings.currency === c ? 'on' : ''}" data-action="set-currency" data-value="${escapeHtml(c)}">${escapeHtml(c)}</button>`
      ).join('')}
    </div>
    <div class="row2" style="margin-top:10px">
      <label>Main currency<select id="main-currency">
        ${currencies.map((c) => `<option value="${escapeHtml(c)}" ${settings.mainCurrency === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
      </select></label>
      <label>Secondary currency<select id="secondary-currency">
        ${currencies.map((c) => `<option value="${escapeHtml(c)}" ${settings.secondaryCurrency === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
      </select></label>
    </div>
    <p class="muted tight" style="margin-top:8px">Every balance a wallet keeps in another currency is turned into ${escapeHtml(settings.mainCurrency)} with these rates. Fetch them online, or type them yourself when you are offline.</p>
    ${rateRowsHtml()}
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;flex-wrap:wrap">
      <p class="muted tight" style="margin:0">${ratesUpdatedLabel()}</p>
      <button class="ghost-btn compact" data-action="refresh-rate">Update rates</button>
    </div>
  `
}

// One collapsible block of the More tab. The head is the whole row (title,
// one-line summary of what is inside, chevron, optional + Add), and the body
// only exists while the section is open — the same shape as the debt groups on
// the Activity tab, which also start collapsed.
function moreSection({ key, title, meta = '', action = '', actionLabel = '', body = '' }) {
  const open = moreOpen.has(key)
  return `
    <section class="section">
      <div class="section-head collapsible${open ? ' open' : ''}" data-action="toggle-more" data-key="${key}">
        <div class="section-head-text">
          <h2><button type="button" class="section-toggle" aria-expanded="${open}">${title}</button></h2>
          ${meta ? `<span class="section-meta">${meta}</span>` : ''}
        </div>
        ${action ? `<button type="button" class="ghost-btn compact" data-action="${action}">${actionLabel}</button>` : ''}
        <span class="chev" aria-hidden="true">${icon('chevron')}</span>
      </div>
      ${open ? `<div class="section-body">${body}</div>` : ''}
    </section>
  `
}

// ---------- plan ----------

// Assets, debts, categories, income sources, goals and recurring schedules live on their own tab.
function renderPlan() {
  const debts = store.debtSummary()
  const debtList = store.getDebts()
  const debtPeople = store.debtPeople().filter((p) => p.receivable > 0 || p.payable > 0)
  const assets = store.getAssets()
  const repeatCount = store.getRepeatingSchedules('income').length + store.getRepeatingSchedules('expense').length
  const worth = assets.filter((a) => !a.sold).reduce((s, a) => s + a.buyingPrice, 0)
  const catTotals = store.categoryTotals(month)
  const categories = store.getCategories().map((c) => ({ ...c, spent: catTotals[c.id] || 0 }))
  const prevMonth = (() => {
    const [y, m] = String(month).split('-').map(Number)
    const d = new Date(y, m - 2, 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })()
  const sourceNow = store.sourceTotals(month)
  const sourcePrev = store.sourceTotals(prevMonth)
  const goals = store.getGoals(month)

  return `
    <div class="topbar topbar-inline">
      <div>
        <p class="kicker">Planning</p>
        <h1>Plan</h1>
      </div>
      <div class="topbar-actions">
        <button class="chip edit-toggle ${budgetEdit ? 'on' : ''}" type="button" data-action="toggle-budget-edit" aria-pressed="${budgetEdit ? 'true' : 'false'}">${budgetEdit ? icon('check') : icon('edit')}<span>${budgetEdit ? 'Done' : 'Edit'}</span></button>
        ${monthNav()}
      </div>
    </div>
    <p class="muted tight">Categories, income sources, goals, assets, debts and repeated income &amp; expenses are kept together here.</p>
    ${budgetEdit ? `<p class="muted tight" style="margin:6px 0 0">Edit mode — edit or delete a category or income source straight from its row. Deleting keeps past transactions in your history.</p>` : ''}

    ${moreSection({
      key: 'plan-categories',
      title: 'Categories',
      meta: `${categories.length} categor${categories.length === 1 ? 'y' : 'ies'} · ${escapeHtml(store.monthLabel(month))}`,
      action: 'new-category',
      actionLabel: '+ Add',
      body: `<div class="list">
        ${categories.length ? categories.map((c) => `
          <article class="budget-cat" data-action="edit-category" data-id="${c.id}">
            ${budgetBar(c)}
            ${budgetEdit ? `
              <div class="row-actions">
                <button class="mini-btn" type="button" data-action="edit-category" data-id="${c.id}" title="Edit category" aria-label="Edit ${escapeHtml(c.name)}">${icon('edit')}</button>
                <button class="mini-btn danger" type="button" data-action="delete-category" data-id="${c.id}" data-count="${categoryUsage(c.id)}" title="Delete category" aria-label="Delete ${escapeHtml(c.name)}">${icon('trash')}</button>
              </div>` : ''}
          </article>
        `).join('') : emptyState('No categories yet. Add one to plan your spending.', 'tag')}
      </div>`
    })}

    ${moreSection({
      key: 'plan-sources',
      title: 'Income sources',
      meta: `${store.getSources().length} source${store.getSources().length === 1 ? '' : 's'}`,
      action: 'new-source',
      actionLabel: '+ Add',
      body: `<div class="list">
        ${store.getSources().length ? store.getSources().map((s) => {
          const now = sourceNow[s.id] || 0
          const prev = sourcePrev[s.id] || 0
          return `
          <article class="item" data-action="edit-source" data-id="${s.id}">
            <span class="avatar source">${escapeHtml(s.name.charAt(0).toUpperCase())}</span>
            <div class="body">
              <div class="title">${escapeHtml(s.name)}</div>
              <div class="meta">Last month ${money(prev)} · ${escapeHtml(store.monthLabel(month))} ${money(now)}</div>
            </div>
            ${budgetEdit ? `
              <div class="row-actions">
                <button class="mini-btn" type="button" data-action="edit-source" data-id="${s.id}" title="Edit source" aria-label="Edit ${escapeHtml(s.name)}">${icon('edit')}</button>
                <button class="mini-btn danger" type="button" data-action="delete-source" data-id="${s.id}" data-count="${sourceUsage(s.id)}" title="Delete source" aria-label="Delete ${escapeHtml(s.name)}">${icon('trash')}</button>
              </div>` : `<div class="amount mono">${money(prev)}</div>`}
          </article>`
        }).join('') : emptyState('No income sources yet.', 'tag')}
      </div>`
    })}

    ${moreSection({
      key: 'plan-goals',
      title: 'Monthly goals',
      meta: `${goals.length} goal${goals.length === 1 ? '' : 's'} · ${escapeHtml(store.monthLabel(month))}`,
      action: 'new-goal',
      actionLabel: '+ Add',
      body: `
        <p class="muted tight" style="margin:0 0 10px">Optional monthly limits — an expense that would pass a goal's limit is blocked, or asks first.</p>
        <div class="list">
          ${goals.length ? goals.map(goalCard).join('') : emptyState(`No goals for ${escapeHtml(store.monthLabel(month))}. Add a monthly limit to keep spending in check.`, 'target')}
        </div>
        ${(() => { const over = goals.filter((g) => g.progress.over > 0).length; const near = goals.filter((g) => g.progress.hit && g.progress.over === 0).length; const bits = []; if (over) bits.push(`${over} over the limit`); if (near) bits.push(`${near} at the limit`); return bits.length ? `<p class="goal-alert">${icon('warn')}<span>${bits.join(' · ')}</span></p>` : '' })()}
      `
    })}

    ${moreSection({
      key: 'plan-assets',
      title: 'Assets',
      meta: `${assets.length} item${assets.length === 1 ? '' : 's'} · worth ${money(worth)}`,
      action: 'new-asset',
      actionLabel: '+ Add',
      body: `<div class="list">
        ${assets.length ? assets.map((a) => `
          <article class="item" data-action="edit-asset" data-id="${a.id}">
            <span class="avatar asset">${escapeHtml((a.name || '?').charAt(0).toUpperCase())}</span>
            <div class="body">
              <div class="title">${escapeHtml(a.name)} ${a.sold ? '<span class="badge green">Sold</span>' : ''}</div>
              <div class="meta">Bought ${money(a.buyingPrice)}${a.date ? ` · ${store.formatDate(a.date)}` : ''}</div>
            </div>
            <div class="amount mono">${a.sold ? money(a.sellingPrice) : money(a.buyingPrice)}</div>
          </article>
        `).join('') : emptyState('No assets tracked.', 'inbox')}
      </div>`
    })}

    ${moreSection({
      key: 'plan-debts',
      title: 'Debts and Receivables',
      meta: `Lent ${money(debts.lent)} · collected ${money(debts.collected)} · still to collect ${money(debts.outstanding)}`,
      action: 'new-debt',
      actionLabel: '+ Add',
      body: `
        ${(debts.borrowed || debts.returned) ? `<p class="muted tight" style="margin-bottom:10px">Borrowed ${money(debts.borrowed)} · returned ${money(debts.returned)} · still to return ${money(debts.payable)}</p>` : ''}
        ${debtPeople.length ? `
        <div class="list" style="margin-bottom:10px">
          ${debtPeople.map((p) => `
            <article class="item">
              <span class="avatar debt">${icon('person')}</span>
              <div class="body">
                <div class="title">${escapeHtml(p.person)}</div>
                <div class="meta">${[p.receivable ? `owes you ${money(p.receivable)}` : '', p.payable ? `you owe ${money(p.payable)}` : '', `${p.count} record${p.count === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</div>
              </div>
            </article>
          `).join('')}
        </div>` : ''}
        <div class="list">
          ${debtList.length ? debtList.map(debtTxRow).join('') : emptyState('No debts tracked.', 'inbox')}
        </div>
      `
    })}

    ${moreSection({
      key: 'plan-repeat',
      title: 'Repeated income &amp; expenses',
      meta: `${repeatCount} schedule${repeatCount === 1 ? '' : 's'}`,
      body: `
        <div class="repeat-disclosures">
          ${repeatingScheduleDisclosure('income', 'Repeated income')}
          ${repeatingScheduleDisclosure('expense', 'Repeated expense')}
        </div>
      `
    })}
  `
}

function renderMore() {
  const settings = store.getSettings()
  const accounts = store.getAccounts()
  const active = store.getActiveAccount()
  const report = store.importReport()
  // The same currency list the wallet form offers, so a main/secondary
  // currency can always be picked for the balances already in use.
  const currencies = store.currencyChoices()
  return `
    <div class="topbar">
      <div>
        <p class="kicker">Manage</p>
        <h1>More</h1>
        <p class="muted tight" style="margin:4px 0 0">App version: V 1.0.0</p>
      </div>
      <button class="ghost-btn compact" data-action="set-theme">${settings.theme === 'light' ? 'Dark' : 'Light'} mode</button>
    </div>

    <section class="hero" style="padding:16px; margin-bottom:14px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div style="display:flex;align-items:center;gap:12px;min-width:0">
          <span class="avatar ${active ? (active.type === 'business' ? 'debt' : 'income') : 'wallet'}">${icon('person')}</span>
          <div style="min-width:0">
            <div class="title" style="margin:0">${active ? escapeHtml(active.name) : 'No active account'}</div>
            <div class="meta">${active ? `${active.type === 'business' ? 'Business' : 'Personal'} account · data is stored per account` : 'Create an account to start using the app'}</div>
          </div>
        </div>
        <button class="ghost-btn compact" data-action="${active ? 'set-active-account' : 'new-account'}" data-id="${active ? active.id : ''}" ${active ? 'disabled' : ''}>${active ? 'Active' : '+ Create'}</button>
      </div>
    </section>

    ${moreSection({
      key: 'account',
      title: 'Account Settings',
      meta: `${accounts.length} account${accounts.length === 1 ? '' : 's'}${active ? ` · Active: ${active.name}` : ''}`,
      action: 'new-account',
      actionLabel: '+ Add account',
      body: `<div class="list">
        ${accounts.length ? accounts.map((a) => `
          <article class="item" data-action="edit-account" data-id="${a.id}">
            <span class="avatar ${a.type === 'business' ? 'debt' : 'income'}">${icon('person')}</span>
            <div class="body">
              <div class="title">${escapeHtml(a.name)} <span class="badge ${a.id === (active && active.id) ? 'green' : ''}">${a.type === 'business' ? 'Business' : 'Personal'}</span>${a.id === (active && active.id) ? ' <span class="badge">Active</span>' : ''}</div>
              <div class="meta">${a.id === (active && active.id) ? 'Currently selected' : 'Tap to edit'}</div>
            </div>
            <button class="ghost-btn compact" type="button" data-action="set-active-account" data-id="${a.id}" ${a.id === (active && active.id) ? 'disabled' : ''}>Use</button>
          </article>
        `).join('') : emptyState('No accounts yet. Create a personal or business account.', 'inbox')}
      </div>`
    })}

    ${moreSection({
      key: 'tutorial',
      title: 'Tutorial',
      meta: 'Full app tour',
      body: `
        <p class="muted tight">Take a guided tour of every screen: home, activity, wallets, budgets, plan, accounts, currency, pending, snapshots, split items, repeated entries, backups and offline use.</p>
        <button class="primary-btn" type="button" data-action="open-tutorial">Start tutorial</button>
      `
    })}

    ${moreSection({
      key: 'prefs',
      title: 'Preferences',
      meta: `Pending ${settings.pendingAffectsBalance ? 'counts as moved' : 'waits for release'} · Reminder ${settings.reminderEnabled ? `on at ${escapeHtml(settings.reminderTime || '20:00')}` : 'off'}`,
      body: `<div class="list">
        ${settingsRow('cal', 'Pending transactions', `
          <p class="muted tight">Choose what a transfer, income or expense marked “Pending” does: wait until you release it, or move the money right away.</p>
          <div class="chip-row">
            <button class="chip ${settings.pendingAffectsBalance ? '' : 'on'}" data-action="set-pending-behavior" data-value="wait">Don't move money yet</button>
            <button class="chip ${settings.pendingAffectsBalance ? 'on' : ''}" data-action="set-pending-behavior" data-value="count">Count as moved</button>
          </div>
        `)}
        ${settingsRow('bell', 'Daily reminder', `
          <p class="muted tight">Get a notification to record today's transactions.</p>
          <div class="chip-row">
            <button class="chip ${settings.reminderEnabled ? 'on' : ''}" data-action="set-reminder-enabled" data-value="on">On</button>
            <button class="chip ${settings.reminderEnabled ? '' : 'on'}" data-action="set-reminder-enabled" data-value="off">Off</button>
          </div>
          <label class="muted tight" style="display:block;margin-top:8px">Time
            <input type="time" data-action="set-reminder-time" value="${escapeHtml(settings.reminderTime || '20:00')}" />
          </label>
        `)}
      </div>`
    })}

    ${moreSection({
      key: 'data',
      title: 'Data',
      meta: 'Backup · CSV import · Currency',
      body: `<div class="list">
        ${settingsRow('check', 'App status', `
          <p class="muted tight">Works fully offline · updates automatically when online · an automatic data backup is exported before every update.</p>
          <button class="ghost-btn" data-action="install-app">${deferredInstall ? 'Install app' : 'Install app (browser menu)'}</button>
        `)}
        ${settingsRow('safe', 'Backup', `
          <p class="muted tight">A backup holds this account's data: wallets, categories, income sources, goals, assets, debts and every transaction.</p>
          <p class="muted tight">${report.wallets} wallets · ${report.accounts} accounts · ${report.categories} budgets · ${report.sources} income sources · ${report.goals} goals · ${report.incomes} income · ${report.expenses} expenses · ${report.transfers} transfers · ${report.debts} debts · ${report.assets} assets</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
             <button class="ghost-btn" data-action="export-backup">Export account backup</button>
             <button class="ghost-btn" data-action="export-backup-pick">Export to location…</button>
             <button class="ghost-btn" data-action="import-backup">Restore backup</button>
             <button class="ghost-btn" data-action="check-update">Check for update</button>
             <button class="ghost-btn danger" data-action="clear-app-data">Clear app data</button>
           </div>
           <p class="tight update-status" id="update-status" role="status" ${updateStatus ? '' : 'hidden'}>${escapeHtml(updateStatus)}</p>
          <input type="file" id="backup-input" accept=".json,application/json" hidden />
        `)}
        ${settingsRow('chart', 'Storage', `<div data-storage-panel>${storageBodyHtml()}</div>`)}
        ${settingsRow('cash', 'Currency', currencySettingsHtml(settings, currencies))}
      </div>`
    })}

    <p class="muted tight" style="text-align:center;margin-top:8px">Personal Cash Flow · offline · saved on this device</p>
  `
}

// ---------- schedule calendar ----------

function shiftCal(delta) {
  const base = calMonth || store.monthKey(store.todayISO())
  const [y, m] = base.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  calMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function scheduleModalHtml() {
  const { kind, groupId } = modalPayload || {}
  // Legacy groups (auto-detected from imported data) have no repeatGroupId on
  // their records, so look them up through the schedule API instead.
  let records
  if (String(groupId || '').startsWith('legacy-')) {
    const group = store.getSchedule(kind, groupId)
    records = group ? group.records : []
  } else {
    records = (store.getState()[kind === 'income' ? 'incomes' : 'expenses'] || [])
      .filter((r) => r.repeatGroupId === groupId)
  }
  const byDate = {}
  records.forEach((r) => { byDate[r.date] = r })
  if (!calMonth) calMonth = store.monthKey(store.todayISO())
  const [y, m] = calMonth.split('-').map(Number)
  const startDow = new Date(y, m - 1, 1).getDay()
  const daysInMonth = new Date(y, m, 0).getDate()
  const cells = []
  for (let i = 0; i < startDow; i += 1) cells.push(null)
  for (let d = 1; d <= daysInMonth; d += 1) {
    const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    cells.push({ day: d, iso, record: byDate[iso] || null })
  }
  const selected = calSelected && byDate[calSelected] ? byDate[calSelected] : null
  const isIncome = kind === 'income'
  return `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="sheet">
        <div class="handle"></div>
        <h2>${isIncome ? 'Income' : 'Expense'} schedule</h2>
        <div class="cal-head">
          <button class="icon-btn" type="button" data-action="cal-prev" aria-label="Previous month">${icon('left')}</button>
          <b>${escapeHtml(store.monthLabel(calMonth))}</b>
          <button class="icon-btn" type="button" data-action="cal-next" aria-label="Next month">${icon('right')}</button>
        </div>
        <div class="cal-grid">
          ${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d) => `<span class="cal-dow">${d}</span>`).join('')}
          ${cells.map((cell) => {
            if (!cell) return '<span class="cal-day blank"></span>'
            const rec = cell.record
            if (!rec) return `<span class="cal-day"><span class="cal-num">${cell.day}</span></span>`
            const cls = ['cal-day', 'has']
            if (rec.skipped) cls.push('skipped')
            if (rec.excepted) cls.push('edited')
            if (calSelected === cell.iso) cls.push('sel')
            return `<button class="${cls.join(' ')}" type="button" data-action="cal-select" data-date="${cell.iso}">
              <span class="cal-num">${cell.day}</span>
              <i class="cal-amt">${amountLabel(rec)}</i>
            </button>`
          }).join('')}
        </div>
        <p class="muted tight">Tap a highlighted day to skip it, restore it or replace it.</p>
        ${selected ? `
        <div class="cal-detail">
          <div class="cal-detail-top">
            <b>${escapeHtml(store.formatDate(selected.date))}</b>
            <span class="mono ${isIncome ? 'pos' : 'neg'}">${isIncome ? '+' : '−'}${amountLabel(selected)}</span>
            ${selected.skipped ? '<span class="badge gold">Skipped</span>' : ''}
            ${selected.excepted ? '<span class="badge">Edited</span>' : ''}
          </div>
          ${snapshotLine({ ...selected, kind }, '')}
          <div class="row-actions">
            <button class="ghost-btn compact" type="button" data-action="cal-toggle-skip" data-kind="${kind}" data-id="${selected.id}">${selected.skipped ? 'Restore' : 'Skip'}</button>
            <button class="ghost-btn compact" type="button" data-action="cal-replace" data-kind="${kind}" data-id="${selected.id}">Replace</button>
            <button class="ghost-btn compact danger" type="button" data-action="cal-delete" data-kind="${kind}" data-id="${selected.id}">Delete</button>
          </div>
        </div>` : ''}
        <div class="form-actions">
          <button class="ghost-btn" type="button" data-action="close-modal">Done</button>
        </div>
      </div>
    </div>
  `
}

// ---------- calculator ----------

// The simple in-sheet calculator used next to the amount fields: add, subtract,
// multiply, divide, clear, negate and backspace. Enough for quick "split this"
// or "how much did I spend" sums without leaving the app.
let calc = { current: '0', acc: null, op: null, fresh: true, expr: '', error: false }

// Start the pad from the number already typed in the amount box, so opening the
// calculator never throws away what the user just entered.
function calcSeedFromAmount() {
  const form = document.querySelector(`form[data-form="${modal || ''}"]`)
  const input = form ? form.querySelector('input[name="amount"]') : null
  const raw = String((input && input.value) || '').trim()
  if (!raw) return ''
  const cleaned = raw.replace(/[^0-9.\-]/g, '')
  if (!cleaned || !Number.isFinite(Number(cleaned))) return ''
  return cleaned
}

function calcReset() {
  calc.current = '0'
  calc.acc = null
  calc.op = null
  calc.fresh = true
  calc.expr = ''
  calc.error = false
}

function calcRound(n) {
  return Math.round((Number(n) || 0) * 100) / 100
}

function calcApply(a, b, op) {
  const x = Number(a) || 0
  const y = Number(b) || 0
  if (op === '+') return x + y
  if (op === '-') return x - y
  if (op === '×') return x * y
  // Division by zero used to be reported as a confident 0. Fail loudly instead:
  // a made-up 0 is a wrong amount waiting to be saved.
  if (op === '÷') return y === 0 ? NaN : x / y
  return y
}

// Evaluate one pending operation. The finiteness check has to happen before
// calcRound(): calcRound(NaN) coerces its input with || 0 and would happily
// turn the failed division into a perfectly saveable 0.
function calcStep(acc, input, op) {
  const raw = calcApply(acc, input, op)
  if (!Number.isFinite(raw)) return NaN
  return calcRound(raw)
}

// Lock the pad after a non-finite result. Only C takes it out again, so a
// broken sum can never be handed to the amount field.
function calcFail() {
  calc.error = true
  calc.expr = 'Cannot divide by zero'
  calc.acc = null
  calc.op = null
  calc.current = '0'
  calc.fresh = true
}

// Two decimals, because that is the precision the amount fields accept
// (step="0.01") — a longer value would be rejected by the form on save.
function calcValue() {
  const n = Number(parseFloat(calc.current))
  return Number.isFinite(n) ? calcRound(n) : 0
}

// Show the entry exactly as typed, grouped for readability ("12345.6" →
// "12,345.6"). Only presentation: calc.current stays raw, so the decimal point
// you just pressed and a third decimal digit are both really there.
function formatCalcEntry(text) {
  const raw = String(text)
  if (/e/i.test(raw)) {
    const n = Number(raw)
    return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 20 }) : raw
  }
  const negative = raw.startsWith('-')
  const body = negative ? raw.slice(1) : raw
  const [whole, decimals] = body.split('.')
  const grouped = (whole || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const out = decimals === undefined ? grouped : `${grouped}.${decimals}`
  return negative ? `-${out}` : out
}

function calcDisplayText() {
  if (calc.error) return { head: calc.expr, value: 'Error' }
  const head = (calc.op && calc.acc !== null)
    ? `${formatCalcEntry(String(calcRound(calc.acc)))} ${calc.op}`
    : (calc.expr || '')
  return { head, value: formatCalcEntry(calc.current) }
}

function calcRenderDisplay() {
  const valueEl = document.getElementById('calc-value')
  const exprEl = document.getElementById('calc-expr')
  if (!valueEl && !exprEl) return
  const display = calcDisplayText()
  if (valueEl) valueEl.textContent = display.value
  if (exprEl) exprEl.textContent = display.head || '\u00A0'
}

function calcPress(key) {
  if (calc.error) {
    // A failed calculation ignores every key but C — no half-broken state.
    if (key === 'C') { calcReset(); calcRenderDisplay() }
    return
  }
  if (key === 'C') { calcReset(); calcRenderDisplay(); return }
  if (key === '⌫') {
    if (calc.fresh) return
    const next = String(calc.current).slice(0, -1)
    calc.current = next === '' || next === '-' ? '0' : next
    if (calc.current === '0') { calc.fresh = true; calc.expr = '' }
    calcRenderDisplay()
    return
  }
  if (key === '±') {
    // Toggle, don't force negative: the old -Math.abs() left -5 as -5, so a
    // negative number could never be turned back into a positive one.
    const raw = String(calc.current)
    const next = raw.startsWith('-') ? raw.slice(1) : `-${raw}`
    calc.current = Number(next) === 0 && !next.includes('.') ? '0' : next
    calc.expr = ''
    calcRenderDisplay()
    return
  }
  if (key === '+' || key === '-' || key === '×' || key === '÷') {
    const input = Number(parseFloat(calc.current)) || 0
    if (calc.op && calc.acc !== null && !calc.fresh) {
      const result = calcStep(calc.acc, input, calc.op)
      if (!Number.isFinite(result)) { calcFail(); calcRenderDisplay(); return }
      calc.acc = result
      calc.current = String(result)
    } else {
      calc.acc = input
    }
    calc.op = key
    calc.fresh = true
    calc.expr = `${formatCalcEntry(String(calcRound(calc.acc)))} ${key}`
    calcRenderDisplay()
    return
  }
  if (key === '=') {
    if (calc.op && calc.acc !== null) {
      const right = Number(parseFloat(calc.current)) || 0
      const result = calcStep(calc.acc, right, calc.op)
      if (!Number.isFinite(result)) { calcFail(); calcRenderDisplay(); return }
      calc.expr = `${formatCalcEntry(String(calcRound(calc.acc)))} ${calc.op} ${formatCalcEntry(String(calcRound(right)))} =`
      calc.current = String(result)
      calc.acc = null
      calc.op = null
      calc.fresh = true
    }
    calcRenderDisplay()
    return
  }
  if (key === '.') {
    if (calc.fresh) { calc.current = '0.'; calc.fresh = false; calc.expr = '' }
    else if (!String(calc.current).includes('.')) calc.current = `${calc.current}.`
    calcRenderDisplay()
    return
  }
  // Starting a new number drops the finished equation ("5 + 3 ="), otherwise it
  // stayed on screen next to the next result.
  if (calc.fresh) { calc.current = key; calc.fresh = false; calc.expr = '' }
  // A typed 0 is a placeholder: 05 is not a number anybody meant to enter.
  else if (calc.current === '0' || calc.current === '-0') calc.current = calc.current.startsWith('-') ? `-${key}` : key
  else if (String(calc.current).replace(/[-.]/g, '').length < 12) calc.current += key
  calcRenderDisplay()
}

// The calculator mounts as its own overlay on top of the sheet that opened it
// (the transaction form) instead of replacing that sheet. Going through
// render() with modal = 'calc' used to throw the whole open form away — the
// form is rebuilt from modalPayload on the way back, so the description,
// wallet, date, note and every other field the user had already filled in came
// back blank. Keeping the pad in its own element means the form DOM simply
// stays put while it is open.
let calcOverlay = null

function calcOpen() {
  if (calcOverlay) return
  calcReset()
  const seed = calcSeedFromAmount()
  if (seed) {
    calc.current = seed
    // A typed 0 should still be replaced by the first digit, like a fresh pad.
    calc.fresh = seed === '0' || seed === '-0'
  }
  // Leave the amount field first so the on-screen keyboard cannot sit on top
  // of the pad's own keys.
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur()
  pushOverlay()
  const host = document.createElement('div')
  host.innerHTML = calcModalHtml()
  calcOverlay = host.firstElementChild
  document.body.appendChild(calcOverlay)
  // Numbers can be typed or pasted straight into the calculator screen.
  const pasteInput = calcOverlay.querySelector('#calc-paste')
  if (pasteInput) {
    pasteInput.addEventListener('input', () => {
      const raw = String(pasteInput.value || '').trim()
      if (!raw) return
      const cleaned = raw.replace(/[^0-9.\-]/g, '')
      if (!cleaned || !Number.isFinite(Number(cleaned))) return
      calc.error = false
      calc.expr = ''
      calc.acc = null
      calc.op = null
      calc.current = cleaned
      calc.fresh = cleaned === '0' || cleaned === '-0'
      calcRenderDisplay()
    })
  }
}

// Close the calculator. When a value is passed the amount field of the sheet we
// came from (income / expense / transfer / debt) is filled in and focused.
function calcClose(value) {
  // Already gone (double tap, or the back button beat us to it): never pop a
  // second history entry, that one belongs to the sheet underneath.
  if (!calcOverlay) return
  calcOverlay.remove()
  calcOverlay = null
  if (pushedOverlays > 0) {
    pushedOverlays -= 1
    suppressPop = true
    try { history.back() } catch { suppressPop = false }
  }
  if (value === undefined || !Number.isFinite(value)) return
  const form = document.querySelector(`form[data-form="${modal || ''}"]`)
  const input = form ? form.querySelector('input[name="amount"]') : null
  if (!input) return
  input.value = String(value)
  // Wake the form up: without the events its own listeners (the debt room
  // hint, the wallet preview) would keep showing the pre-calculation number.
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
  input.focus()
  updateDebtAmountLimit()
}

function calcModalHtml() {
  const keys = [
    ['C', 'calc-clear', 'calc-key util'], ['⌫', 'calc-key', 'calc-key util'], ['±', 'calc-key', 'calc-key util'], ['÷', 'calc-key', 'calc-key op'],
    ['7', 'calc-key', 'calc-key'], ['8', 'calc-key', 'calc-key'], ['9', 'calc-key', 'calc-key'], ['×', 'calc-key', 'calc-key op'],
    ['4', 'calc-key', 'calc-key'], ['5', 'calc-key', 'calc-key'], ['6', 'calc-key', 'calc-key'], ['-', 'calc-key', 'calc-key op'],
    ['1', 'calc-key', 'calc-key'], ['2', 'calc-key', 'calc-key'], ['3', 'calc-key', 'calc-key'], ['+', 'calc-key', 'calc-key op'],
    ['0', 'calc-key', 'calc-key wide'], ['.', 'calc-key', 'calc-key'], ['=', 'calc-key', 'calc-key equals']
  ]
  const grid = keys.map(([k, action, cls]) => `<button type="button" class="${cls}" data-action="${action}" data-key="${k}" aria-label="${action === 'calc-clear' ? 'Clear' : k}">${k}</button>`).join('')
  const display = calcDisplayText()
  return `
    <div class="modal-backdrop" data-action="close-calc">
      <div class="sheet">
        <div class="handle"></div>
        <h2>Calculator</h2>
        <div class="calc">
          <div class="calc-display">
            <div class="calc-expr" id="calc-expr">${escapeHtml(display.head || '\u00A0')}</div>
            <div class="calc-value mono" id="calc-value">${escapeHtml(display.value)}</div>
          </div>
          <label class="calc-paste">Paste a number here
            <input id="calc-paste" type="text" inputmode="decimal" placeholder="e.g. 1250.75" aria-label="Paste a number into the calculator" />
          </label>
          <div class="calc-grid">${grid}</div>
          <div class="form-actions">
            <button class="ghost-btn" type="button" data-action="calc-cancel">Cancel</button>
            <button class="primary-btn" type="button" data-action="calc-add">Add</button>
          </div>
        </div>
      </div>
    </div>
  `
}

// ---------- modal ----------

// Amount box shared by income, expense, transfer and debt sheets: the number,
// a currency picker (main currency first, and selected by default) and the
// calculator. `rec` is the record being edited, if any.
function amountFieldHtml(rec) {
  const mainCode = store.currencyCode(store.getSettings().mainCurrency)
  const choices = store.transactionCurrencyChoices()
  const selected = store.currencyCode(rec && rec.currency) || mainCode
  const entered = rec && Number(rec.originalAmount) > 0 ? Number(rec.originalAmount) : (rec && rec.amount ? Number(rec.amount) : '')
  return `
    <span class="amount-field">
      <input name="amount" type="number" step="0.01" inputmode="decimal" required aria-label="Amount" value="${entered}" placeholder="0.00" />
      <select name="currency" class="amount-currency" data-amount-currency data-saved-currency="${escapeHtml(store.currencyCode(rec && rec.currency))}" data-saved-rate="${rec && Number(rec.rate) > 0 ? Number(rec.rate) : ''}" title="Currency for this amount" aria-label="Amount currency">
        ${choices.map((code) => {
          const label = currencyLabel(code)
          return `<option value="${escapeHtml(code)}" ${code === selected ? 'selected' : ''}>${escapeHtml(label !== code ? `${code} · ${label}` : code)}</option>`
        }).join('')}
      </select>
      <button class="icon-btn sm calc-btn" type="button" data-action="open-calc" aria-label="Open calculator">${icon('calc')}</button>
    </span>`
}

// The line under the amount that explains the conversion, plus a rate box that
// only appears when the chosen currency has no saved rate yet.
function amountCurrencyExtraHtml(rec, kind) {
  return `
    <div class="entry-divider"><span>Entry details</span></div>
    <p class="muted tight amount-currency-note" data-amount-note style="margin-top:-2px"></p>
    <label data-rate-wrap style="display:none"><span data-rate-label>Rate</span><input name="rate" type="number" step="0.0001" min="0" inputmode="decimal" placeholder="0.0000" /></label>
    ${balanceAfterFormHtml(rec, kind)}
    ${kind === 'income' || kind === 'expense' ? itemsSectionHtml(rec && rec.items) : ''}`
}

function refreshAmountCurrencyHint(form) {
  if (!form) return
  const select = form.querySelector('[data-amount-currency]')
  const amountInput = form.querySelector('input[name="amount"]')
  const note = form.querySelector('[data-amount-note]')
  const rateWrap = form.querySelector('[data-rate-wrap]')
  const rateInput = form.querySelector('input[name="rate"]')
  const rateLabel = form.querySelector('[data-rate-label]')
  if (!select || !note) return
  const main = store.getSettings().mainCurrency
  const mainCode = store.currencyCode(main)
  const code = store.currencyCode(select.value) || mainCode
  const amount = Math.abs(Number(String((amountInput && amountInput.value) || '').replace(',', '.')) || 0)
  if (code === mainCode) {
    if (rateWrap) rateWrap.style.display = 'none'
    note.textContent = `Amount in ${main} — your main currency.`
    return
  }
  let rate = store.rateFor(code)
  const savedCode = select.dataset.savedCurrency || ''
  const savedRate = Number(select.dataset.savedRate) || 0
  // Editing a foreign record keeps the rate it was saved with, so changing only
  // the note never re-values the amount. A new currency uses the current rate.
  if (code === savedCode && savedRate > 0) rate = savedRate
  const typed = rateInput ? Number(rateInput.value) : 0
  if (!(rate > 0)) {
    rate = typed > 0 ? typed : 0
    if (rateWrap) rateWrap.style.display = ''
    if (rateLabel) rateLabel.textContent = `Exchange rate — 1 ${code} = ? ${main}`
  } else if (rateWrap) {
    rateWrap.style.display = 'none'
  }
  note.textContent = rate > 0
    ? `1 ${code} = ${rate} ${main} · ${plainMoney(amount)} ${code} ≈ ${store.formatMoney(amount * rate)}`
    : `No rate saved for ${code} → ${main}. Enter today's rate below to convert this amount.`
  if (form.dataset.form === 'income' || form.dataset.form === 'expense') {
    note.textContent += ` The ${code} balance of the chosen wallet moves too.`
  }
  if (form.dataset.form === 'debt') updateDebtAmountLimit()
}

function wireAmountCurrencyForm() {
  const form = document.querySelector('form[data-form="income"], form[data-form="expense"], form[data-form="transfer"], form[data-form="debt"]')
  if (!form) return
  const select = form.querySelector('[data-amount-currency]')
  const amountInput = form.querySelector('input[name="amount"]')
  const rateInput = form.querySelector('input[name="rate"]')
  if (select) {
    const currencyChanged = () => {
      // A rate typed for one currency must not silently convert another.
      const savedCode = select.dataset.savedCurrency || ''
      if (rateInput && select.value !== savedCode) rateInput.value = ''
      refreshAmountCurrencyHint(form)
    }
    select.addEventListener('change', currencyChanged)
    select.addEventListener('input', currencyChanged)
  }
  if (amountInput) amountInput.addEventListener('input', () => refreshAmountCurrencyHint(form))
  if (rateInput) rateInput.addEventListener('input', () => refreshAmountCurrencyHint(form))
  const itemsList = form.querySelector('[data-items-list]')
  if (itemsList) {
    itemsList.addEventListener('input', (event) => {
      if (event.target.matches('input')) syncItemsTotal(form)
    })
    itemsList.addEventListener('keydown', (event) => {
      // Enter in an item row should never save the whole sheet by accident.
      if (event.key === 'Enter') { event.preventDefault(); event.target.blur() }
    })
  }
  syncItemsTotal(form)
  refreshAmountCurrencyHint(form)
}

function renderModal() {
  if (!modal) return ''

  if (modal === 'schedule') return scheduleModalHtml()

  // A saved attachment opened from a transaction card: images are shown as the
  // WebP that was stored, PDFs inside a frame with a download fallback.
  if (modal === 'attachment') {
    const att = (modalPayload && modalPayload.attachment) || null
    if (!att || !att.data) return ''
    const isPdf = att.kind === 'pdf'
    return `
      <div class="modal-backdrop attachment-backdrop" data-action="close-modal">
        <div class="sheet attachment-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(att.name || 'Attachment')}">
          <div class="handle"></div>
          <div class="attachment-view-head">
            <span class="attachment-view-title">${escapeHtml(att.name || (isPdf ? 'Document' : 'Image'))}</span>
            <button type="button" class="icon-btn sm" data-action="close-modal" aria-label="Close attachment">${icon('close')}</button>
          </div>
          ${isPdf
            ? `<iframe class="attachment-frame" src="${escapeHtml(att.data)}" title="${escapeHtml(att.name || 'PDF')}"></iframe>`
            : `<img class="attachment-view-img" src="${escapeHtml(att.data)}" alt="${escapeHtml(att.name || 'attachment')}" />`}
          <div class="form-actions">
            <button type="button" class="ghost-btn" data-action="download-attachment">Download</button>
            <button type="button" class="primary-btn" data-action="close-modal">Close</button>
          </div>
        </div>
      </div>
    `
  }

  if (modal === 'choose') {
    return `
      <div class="modal-backdrop" data-action="close-modal">
        <div class="sheet">
          <div class="handle"></div>
          <h2>Add to cash flow</h2>
          <p class="muted tight" style="margin-top:4px">Pick what you want to record.</p>
          <div class="choose-list choose-grid">
            <button class="choose-item" data-action="open-income">
              <span class="avatar income">${icon('up')}</span>
              <span class="choose-body"><b>Income</b><span class="muted">Money coming in</span></span>
            </button>
            <button class="choose-item" data-action="open-expense">
              <span class="avatar expense">${icon('down')}</span>
              <span class="choose-body"><b>Expense</b><span class="muted">Money going out</span></span>
            </button>
            <button class="choose-item" data-action="open-transfer">
              <span class="avatar transfer">${icon('transfer')}</span>
              <span class="choose-body"><b>Transfer</b><span class="muted">Move between wallets</span></span>
            </button>
            <button class="choose-item" data-action="open-debt">
              <span class="avatar debt">${icon('person')}</span>
              <span class="choose-body"><b>Debt</b><span class="muted">Lend, collect, borrow or return</span></span>
            </button>
            <button class="choose-item choose-wide" data-action="new-goal">
              <span class="avatar goal">${icon('target')}</span>
              <span class="choose-body"><b>Spending Goal</b><span class="muted">A monthly spending limit</span></span>
            </button>
          </div>
          <div class="form-actions">
            <button class="ghost-btn" type="button" data-action="close-modal">Cancel</button>
          </div>
        </div>
      </div>
    `
  }

  if (modal === 'confirm-delete-wallet') {
    const p = modalPayload || {}
    return `
      <div class="modal-backdrop" data-action="close-modal">
        <form class="sheet" data-form="confirm-delete-wallet" data-id="${escapeHtml(p.id || '')}">
          <div class="handle"></div>
          <h2>${icon('warn')} Delete wallet?</h2>
          <div class="form">
            <p class="muted tight" style="margin-top:0">Are you sure you want to delete <b>${escapeHtml(p.name || 'this wallet')}</b>? This cannot be undone. Transactions keep pointing at it but show no name.</p>
            <p class="muted tight">The wallet must be <b>zero</b> before deleting. Current balance: <span class="mono">${money(p.balance || 0)}</span>. Move or settle any remaining money first.</p>
            <label>Reason for deleting (max 40 letters)
              <input name="reason" type="text" maxlength="40" required placeholder="e.g. Closed account" autocomplete="off" />
            </label>
            <div class="form-actions">
              <button class="ghost-btn danger" type="submit">Delete wallet</button>
              <button class="ghost-btn" type="button" data-action="close-modal">Cancel</button>
            </div>
          </div>
        </form>
      </div>
    `
  }

  // A destructive confirmation gets its own sheet instead of a native
  // confirm(): the warning reads as part of the app, and the buttons can
  // offer a last-moment backup before anything is thrown away.
  if (modal === 'confirm-clear') {
    return `
      <div class="modal-backdrop" data-action="close-modal">
        <div class="sheet">
          <div class="handle"></div>
          <h2>${icon('warn')} Are you sure?</h2>
          <div class="form">
            <p class="muted tight" style="margin-top:0">Clearing the app data removes every wallet, budget, income source, goal, asset, debt and transaction stored on this device. <b>This cannot be undone.</b></p>
            <p class="muted tight" style="margin-top:0">Export a backup first if you think you may need this data again.</p>
            <div class="form-actions">
              <button class="ghost-btn" type="button" data-action="export-backup">Export backup first</button>
              <button class="ghost-btn danger" type="button" data-action="confirm-clear">Yes, clear app data</button>
              <button class="ghost-btn" type="button" data-action="close-modal">Cancel</button>
            </div>
          </div>
        </div>
      </div>
    `
  }

  const isEdit = Boolean(modalPayload && modalPayload.id)
  let title = ''
  let body = ''

  if (modal === 'wallet') {
    const w = modalPayload || {}
    const currencies = store.currencyChoices()
    title = `${isEdit ? 'Edit' : 'New'} wallet`
    body = `
      <label>Wallet name<input name="name" required maxlength="60" value="${escapeHtml(w.name || '')}" placeholder="Cash, Visa, PayPal…" /></label>
      <div class="row2">
        <label>Type<select name="type">${WALLET_TYPES.map((t) => `<option ${w.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Status<select name="status">${WALLET_STATUS.map((s) => `<option ${w.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
      </div>
      <div class="row2">
        <label>Start (main) balance<input name="start" type="number" step="0.01" value="${Number(w.start) || 0}" /></label>
        <label>Allowable balance<input name="allowable" type="number" step="0.01" min="0" value="${Number(w.allowable) || 0}" /></label>
      </div>
      <p class="muted tight" style="margin-top:-4px">Start (main) is what the wallet began with in your main currency; allowable is the extra amount you allow yourself to use from it.</p>
      <div class="seg-field">
        <span class="seg-label">Currencies in this wallet</span>
        <div id="wallet-currency-rows">${walletCurrencyRowsHtml(w)}</div>
        <datalist id="wallet-currency-options">
          ${currencies.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('')}
        </datalist>
        <button type="button" class="ghost-btn compact" data-action="wallet-add-currency" style="margin-top:8px">+ Add currency</button>
        <p class="muted tight" id="wallet-foreign-hint" style="margin-top:8px">${walletForeignHint(w)}</p>
        <p class="muted tight" style="margin-top:-2px">Tick “Add to total” to convert a balance into ${escapeHtml(store.getSettings().mainCurrency)} and include it in the wallet total. Unticked balances are still tracked here but left out. Type a code that is not in the list to create a new currency.</p>
      </div>
      <label class="row2" style="grid-template-columns:auto 1fr;align-items:center;color:var(--text)">
        <input type="checkbox" name="excluded" ${w.excluded ? 'checked' : ''} style="width:auto" />
        <span>Exclude from total balance</span>
      </label>
      <p class="muted tight" style="margin-top:-4px">This wallet and everything in it stays out of the total balance, spendable and net worth — its own balance is still tracked here.</p>
      <div class="seg-field">
        <span class="seg-label">Tile colour</span>
        <div class="swatch-row">
          <button type="button" class="swatch auto ${w.color ? '' : 'on'}" data-action="wallet-auto-color" title="Automatic colour" aria-label="Automatic colour">A</button>
          ${WALLET_COLORS.map((c) => `<button type="button" class="swatch ${w.color === c ? 'on' : ''}" data-action="wallet-color" data-value="${c}" style="--sw:${c}" aria-label="Colour ${c}"></button>`).join('')}
          <label class="swatch custom ${w.color && !WALLET_COLORS.includes(w.color) ? 'on' : ''}" title="Custom colour" style="--sw:${escapeHtml(w.color || '#35d997')}">
            <input type="color" data-wallet-color value="${escapeHtml(w.color || '#35d997')}" aria-label="Custom colour" />
          </label>
          <input type="hidden" name="color" value="${escapeHtml(w.color || '')}" />
        </div>
      </div>
      <div class="seg-field">
        <span class="seg-label">Tile icon</span>
        <div class="icon-row" id="wallet-icon-row">
          ${WALLET_ICONS.map((name) => `<button type="button" class="icon-pick ${w.icon === name ? 'on' : ''}" data-action="wallet-icon" data-value="${name}" aria-label="${name}">${icon(name)}</button>`).join('')}
          <input type="hidden" name="icon" value="${escapeHtml(w.icon || '')}" />
        </div>
        <p class="muted tight" id="wallet-look-hint">Pick a colour and an icon. Tap “A” or the chosen icon again to let the app decide from the wallet's name and type.</p>
      </div>
    `
  } else if (modal === 'category') {
    const c = modalPayload || {}
    title = `${isEdit ? 'Edit' : 'New'} category`
    body = `
      <label>Category name<input name="name" required maxlength="40" value="${escapeHtml(c.name || '')}" placeholder="Groceries" /></label>
      <div class="row2">
        <label>Monthly budget<input name="budget" type="number" step="0.01" value="${Number(c.budget) || 0}" /></label>
        <label>Colour<input name="color" type="color" value="${escapeHtml(c.color || '#5b8cff')}" style="padding:4px;height:46px" /></label>
      </div>
      <div class="seg-field">
        <span class="seg-label">Tile icon</span>
        <div class="icon-row" id="category-icon-row">
          ${CATEGORY_ICONS.map((name) => `<button type="button" class="icon-pick ${c.icon === name ? 'on' : ''}" data-action="category-icon" data-value="${name}" aria-label="${name}">${icon(name)}</button>`).join('')}
          <input type="hidden" name="icon" value="${escapeHtml(c.icon || '')}" />
        </div>
        <label style="margin-top:8px;display:block">Custom icon (emoji / keyboard)
          <input type="text" id="category-icon-custom" maxlength="8" value="${escapeHtml((c.icon && !CATEGORY_ICONS.includes(c.icon)) ? c.icon : '')}" placeholder="e.g. ?? ?? ??" />
        </label>
        <p class="muted tight" id="category-icon-hint">${c.icon ? `Showing the "${escapeHtml(c.icon)}" icon on this category's tile.` : "Pick an icon or type/paste your own emoji. Leave blank to show the first letter."}</p>
      </div>
    `
  } else if (modal === 'source') {
    const s = modalPayload || {}
    title = `${isEdit ? 'Edit' : 'New'} income source`
    body = `<label>Source name<input name="name" required maxlength="60" value="${escapeHtml(s.name || '')}" placeholder="Salary" /></label>`
  } else if (modal === 'account') {
    const a = modalPayload || {}
    const type = a.type === 'business' ? 'business' : 'personal'
    title = `${isEdit ? 'Edit' : 'New'} account`
    body = `
      <p class="muted tight">Create a personal or business account to keep your money separate.</p>
      <label>Account name<input name="name" required maxlength="60" value="${escapeHtml(a.name || '')}" placeholder="Personal" /></label>
      <label>Type<select name="type">
        <option value="personal" ${type === 'personal' ? 'selected' : ''}>Personal</option>
        <option value="business" ${type === 'business' ? 'selected' : ''}>Business</option>
      </select></label>
      <label class="row2" style="grid-template-columns:auto 1fr;align-items:center;color:var(--text)">
        <input type="checkbox" name="active" ${isEdit ? '' : 'checked'} style="width:auto" /> Make this the active account
      </label>`
  } else if (modal === 'goal') {
    const g = modalPayload || {}
    title = `${isEdit ? 'Edit' : 'New'} monthly goal`
    body = `
      <p class="muted tight">A goal caps how much you can spend in one month. Leave wallet &amp; category empty to watch everything.</p>
      <label>Goal name<input name="name" required maxlength="60" value="${escapeHtml(g.name || '')}" placeholder="Monthly spending cap…" /></label>
      <label>Monthly limit<input name="limit" type="number" step="0.01" min="0.01" required value="${g.limit ? Number(g.limit) : ''}" placeholder="0.00" /></label>
      <label>Applies to<select name="month">${goalMonthOptions(g.month)}</select></label>
      <p class="muted tight" style="margin-top:-6px">Pick “Every month” to keep this limit running all the time, or a single month for a one-off budget.</p>
      <div class="row2">
        <label>Watch wallet<select name="walletId">
          <option value="">All wallets</option>
          ${store.getWallets().map((w) => `<option value="${w.id}" ${w.id === g.walletId ? 'selected' : ''}>${escapeHtml(w.name)}</option>`).join('')}
        </select></label>
        <label>Watch category<select name="categoryId">
          <option value="">All spending</option>
          ${store.getCategories().map((c) => `<option value="${c.id}" ${c.id === g.categoryId ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select></label>
      </div>
      <div class="seg-field">
        <span class="seg-label">When the limit is reached</span>
        <div class="chip-row segmented">
          <button type="button" class="chip ${g.strict === false ? '' : 'on'}" data-action="goal-mode" data-value="block">Block the expense</button>
          <button type="button" class="chip ${g.strict === false ? 'on' : ''}" data-action="goal-mode" data-value="warn">Ask me first</button>
        </div>
        <input type="hidden" name="strict" value="${g.strict === false ? 'warn' : 'block'}" />
        <p class="muted tight" id="goal-mode-hint">${g.strict === false ? 'A matching expense asks for confirmation before it is saved.' : 'A matching expense is refused while the goal is full.'}</p>
      </div>
    `
  } else if (modal === 'income') {
    const r = modalPayload || {}
    const weeklyDays = weeklyDaysFor(r)
    title = `${isEdit ? 'Edit' : 'New'} income`
    body = `
      <div class="row2">
        <div class="field" style="grid-column:1/-1"><span class="field-label">Amount</span>
          ${amountFieldHtml(r)}
        </div>
      </div>
      ${amountCurrencyExtraHtml(r, 'income')}
      <label class="description-field">Description<input name="name" required maxlength="120" value="${escapeHtml(r.name || '')}" placeholder="Salary, refund…" /></label>
      <div class="row2">
        <label>Date<input name="date" type="date" value="${r.date || store.todayISO()}" /></label>
        <label>Time<input name="time" type="time" value="${escapeHtml(r.time || store.nowTime())}" /></label>
      </div>
      <label>Repeat<select name="repeat" data-repeat>
          <option value="none" ${!r.repeat || r.repeat === 'none' ? 'selected' : ''}>One time</option>
          <option value="weekly" ${r.repeat === 'weekly' ? 'selected' : ''}>Every week</option>
          <option value="monthly" ${r.repeat === 'monthly' ? 'selected' : ''}>Every month</option>
          <option value="custom" ${r.repeat === 'custom' ? 'selected' : ''}>Custom (every N days)</option>
        </select></label>
      <div data-repeat-panel="weekly" style="display:none">
        <div class="muted tight" style="margin-bottom:4px">On these days:</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d, i) => `<label style="display:flex;align-items:center;gap:4px;font-size:13px"><input type="checkbox" name="weekDay" value="${i}" ${weeklyDays.includes(i) ? 'checked' : ''} style="width:auto" /> ${d}</label>`).join('')}</div>
      </div>
      <div data-repeat-panel="monthly" style="display:none">
        <label>Day of month<input name="monthDay" type="number" min="1" max="31" value="${r.monthDay || ''}" placeholder="Same as start date" /></label>
      </div>
      <div data-repeat-panel="custom" style="display:none">
        <label>Every how many days<input name="customDays" type="number" min="1" max="365" value="${r.customDays || 7}" /></label>
      </div>
      <div class="row2">
        <label>Wallet${walletSelect(r.walletId, 'walletId')}</label>
      </div>
      ${chipPickerHtml(store.getSources(), r.sourceId, 'sourceId', 'Source category', 'up')}
      <label>Note (optional)<textarea name="note" maxlength="400">${escapeHtml(r.note || '')}</textarea></label>
      ${attachmentFieldHtml(r)}
      ${pendingSwitchHtml(Boolean(r.pending), 'Pending transaction', "Don't move money yet")}
      ${isEdit && r.repeatGroupId ? `
      <p class="muted tight">This income is part of a repeated series. Saving changes only this occurrence — it becomes an exception.</p>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px">
        <input type="checkbox" name="applySeries" style="width:auto" /> Apply amount, description, time, wallet &amp; source to this and all upcoming occurrences
      </label>` : ''}
    `
  } else if (modal === 'expense') {
    const r = modalPayload || {}
    const weeklyDays = weeklyDaysFor(r)
    title = `${isEdit ? 'Edit' : 'New'} expense`
    body = `
      <div class="row2">
        <div class="field" style="grid-column:1/-1"><span class="field-label">Amount</span>
          ${amountFieldHtml(r)}
        </div>
      </div>
      ${amountCurrencyExtraHtml(r, 'expense')}
      <label class="description-field">Description<input name="name" required maxlength="120" value="${escapeHtml(r.name || '')}" placeholder="Groceries, rent…" /></label>
      <div class="row2">
        <label>Date<input name="date" type="date" value="${r.date || store.todayISO()}" /></label>
        <label>Time<input name="time" type="time" value="${escapeHtml(r.time || store.nowTime())}" /></label>
      </div>
      <label>Repeat<select name="repeat" data-repeat>
          <option value="none" ${!r.repeat || r.repeat === 'none' ? 'selected' : ''}>One time</option>
          <option value="weekly" ${r.repeat === 'weekly' ? 'selected' : ''}>Every week</option>
          <option value="monthly" ${r.repeat === 'monthly' ? 'selected' : ''}>Every month</option>
          <option value="custom" ${r.repeat === 'custom' ? 'selected' : ''}>Custom (every N days)</option>
        </select></label>
      <div data-repeat-panel="weekly" style="display:none">
        <div class="muted tight" style="margin-bottom:4px">On these days:</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d, i) => `<label style="display:flex;align-items:center;gap:4px;font-size:13px"><input type="checkbox" name="weekDay" value="${i}" ${weeklyDays.includes(i) ? 'checked' : ''} style="width:auto" /> ${d}</label>`).join('')}</div>
      </div>
      <div data-repeat-panel="monthly" style="display:none">
        <label>Day of month<input name="monthDay" type="number" min="1" max="31" value="${r.monthDay || ''}" placeholder="Same as start date" /></label>
      </div>
      <div data-repeat-panel="custom" style="display:none">
        <label>Every how many days<input name="customDays" type="number" min="1" max="365" value="${r.customDays || 7}" /></label>
      </div>
      <div class="row2">
        <label>Wallet${walletSelect(r.walletId, 'walletId')}</label>
      </div>
      ${chipPickerHtml(store.getCategories(), r.categoryId, 'categoryId', 'Spending category', 'tag')}
      <label>Note (optional)<textarea name="note" maxlength="400">${escapeHtml(r.note || '')}</textarea></label>
      ${attachmentFieldHtml(r)}
      ${pendingSwitchHtml(Boolean(r.pending), 'Pending transaction', "Don't move money yet")}
      ${isEdit && r.repeatGroupId ? `
      <p class="muted tight">This expense is part of a repeated series. Saving changes only this occurrence — it becomes an exception.</p>
      <label style="display:flex;align-items:center;gap:8px;font-size:13px">
        <input type="checkbox" name="applySeries" style="width:auto" /> Apply amount, description, time, wallet &amp; category to this and all upcoming occurrences
      </label>` : ''}
    `
  } else if (modal === 'transfer') {
    const r = modalPayload || {}
    title = `${isEdit ? 'Edit' : 'New'} transfer`
    body = `
      <div class="row2">
        <div class="field" style="grid-column:1/-1"><span class="field-label">Amount</span>
          ${amountFieldHtml(r)}
        </div>
      </div>
      ${amountCurrencyExtraHtml(r, 'transfer')}
      <div class="row2">
        <label>Date<input name="date" type="date" value="${r.date || store.todayISO()}" /></label>
        <label>Fee (optional)<input name="fee" type="number" step="0.01" value="${hasForeignAmount(r) && Number(r.originalFee) > 0 ? Number(r.originalFee) : (r.fee ? Number(r.fee) : '')}" placeholder="0.00" /></label>
      </div>
      <p class="muted tight" style="margin-top:-4px">The fee is paid by the sender on top of the amount. It does not change the transaction amount.</p>
      <div class="row2">
        <label>From${walletSelect(r.fromId, 'fromId')}</label>
        <label>To${walletSelect(r.toId, 'toId')}</label>
      </div>
      ${pendingSwitchHtml(Boolean(r.pending), 'Pending transfer', "Don't move money yet")}
      <label>Note (optional)<textarea name="note" maxlength="400">${escapeHtml(r.note || '')}</textarea></label>
      ${attachmentFieldHtml(r)}
    `
  } else if (modal === 'asset') {
    const a = modalPayload || {}
    title = `${isEdit ? 'Edit' : 'New'} asset`
    body = `
      <label>Asset name<input name="name" required maxlength="120" value="${escapeHtml(a.name || '')}" placeholder="Laptop, phone…" /></label>
      <div class="row2">
        <label>Buying price<input name="buyingPrice" type="number" step="0.01" value="${a.buyingPrice ? Number(a.buyingPrice) : ''}" /></label>
        <label>Selling price<input name="sellingPrice" type="number" step="0.01" value="${a.sellingPrice ? Number(a.sellingPrice) : ''}" /></label>
      </div>
      <div class="row2">
        <label>Paid from wallet${walletSelect(a.walletId, 'walletId', false)}</label>
        <label>Date<input name="date" type="date" value="${a.date || ''}" /></label>
      </div>
      <label class="row2" style="grid-template-columns:auto 1fr;align-items:center;color:var(--text)">
        <input type="checkbox" name="sold" ${a.sold ? 'checked' : ''} style="width:auto" /> Mark as sold
      </label>
    `
  } else if (modal === 'debt') {
    const d = modalPayload || {}
    const direction = DEBT_TYPES[d.direction] ? d.direction : 'Lent'
    const linked = direction === 'Collect' || direction === 'Return'
    title = `${isEdit ? 'Edit' : 'New'} debt transaction`
    body = `
      <div class="row2">
        <div class="field" style="grid-column:1/-1"><span class="field-label">Amount</span>
          ${amountFieldHtml(d)}
        </div>
      </div>
      ${amountCurrencyExtraHtml(d, 'debt')}
      <label class="description-field">Description<input name="name" maxlength="120" value="${escapeHtml(d.name || '')}" placeholder="What is this debt for?" /></label>
      <div class="row2">
        <label>Person<input name="person" required maxlength="80" value="${escapeHtml(d.person || '')}" placeholder="Who?" /></label>
        <label>Number<input name="number" maxlength="40" value="${escapeHtml(d.number || '')}" placeholder="Phone or reference" /></label>
      </div>
      <label>Type<select name="direction" data-debt-direction>
          ${Object.keys(DEBT_TYPES).map((key) => `<option value="${key}" ${key === direction ? 'selected' : ''}>${key}</option>`).join('')}
        </select></label>
      <p class="muted tight" id="debt-type-hint" style="margin-top:-4px">${escapeHtml(debtTypeInfo(direction).hint)}</p>
      <div id="debt-parent-wrap" style="display:${linked ? '' : 'none'}">
        <label id="debt-parent-label">${direction === 'Return' ? 'Return against (Borrow)' : 'Collect from (Lent)'}<select name="parentId" id="debt-parent-select" data-debt-parent ${linked ? 'required' : ''}>
          ${debtParentOptionsHtml(direction, d.parentId || '', d.id || '')}
        </select></label>
        <p class="muted tight" id="debt-amount-limit" style="margin-top:-4px"></p>
      </div>
      <div class="row2">
        <label>Date<input name="date" type="date" value="${d.date || store.todayISO()}" /></label>
        <label>Time<input name="time" type="time" value="${escapeHtml(d.time || store.nowTime())}" /></label>
      </div>
      <div class="row2">
        <label>Wallet${walletSelect(d.walletId, 'walletId', false)}</label>
        <label>Expected date<input name="expectedDate" type="date" value="${d.expectedDate || ''}" /></label>
      </div>
      <label id="debt-exclude-wrap" class="row2" style="display:${linked ? 'none' : ''};grid-template-columns:auto 1fr;align-items:center;color:var(--text)">
        <input type="checkbox" name="excludeFromWallet" ${d.excludeFromWallet ? 'checked' : ''} style="width:auto" /> Exclude from the selected wallet
      </label>
      <p class="muted tight" style="margin-top:-4px">Lent and Return take money out of the wallet; Collect and Borrow put it in. Collect a Lent back — or return a Borrow — in one go or in several records; the record is marked Done once nothing is left.</p>
      ${attachmentFieldHtml(d)}
    `
  }

  const deleteActions = {
    wallet: 'delete-wallet',
    category: 'delete-category',
    account: 'delete-account',
    income: 'delete-transaction',
    expense: 'delete-transaction',
    transfer: 'delete-transaction',
    asset: 'delete-asset',
    debt: 'delete-debt',
    goal: 'delete-goal'
  }
  const deleteAction = isEdit ? deleteActions[modal] : ''

  return `
    <div class="modal-backdrop" data-action="close-modal">
      <form class="sheet" data-form="${modal}" data-id="${(modalPayload && modalPayload.id) || ''}">
        <div class="handle"></div>
        <h2>${title}</h2>
        <div class="form">
          ${body}
          <div class="form-actions">
            <button class="primary-btn" type="submit">Save</button>
            ${deleteAction ? `<button class="ghost-btn danger" type="button" data-action="${deleteAction}" ${modal === 'income' || modal === 'expense' || modal === 'transfer' ? `data-kind="${modal}"` : ''} data-id="${escapeHtml((modalPayload && modalPayload.id) || '')}">Delete</button>` : ''}
            <button class="ghost-btn" type="button" data-action="close-modal">Cancel</button>
          </div>
        </div>
      </form>
    </div>
  `
}

// ---------- app shell ----------

function render() {
  if (!app) return
  if (!appReady) {
    app.innerHTML = `
      <div class="app-shell">
        <main aria-busy="true">
          <div class="boot-skel" role="status" aria-live="polite" aria-label="Loading your data">
            <div class="skel skel-kicker"></div>
            <div class="skel skel-title"></div>
            <div class="skel skel-hero"></div>
            <div class="skel-row">
              <div class="skel skel-card"></div>
              <div class="skel skel-card"></div>
            </div>
            <div class="skel skel-section"></div>
            <div class="skel skel-line"></div>
            <div class="skel skel-line"></div>
            <div class="skel skel-line short"></div>
            <p class="boot-skel-text">Loading your data…</p>
          </div>
        </main>
        <nav class="tabbar tabs-6" aria-hidden="true">
          ${['Home','Activity','Wallets','Budgets','Plan','More'].map((label) => `<span class="tab"><span class="skel skel-tab-ico"></span><span>${label}</span></span>`).join('')}
        </nav>
      </div>`
    return
  }
  const activeAccount = store.getActiveAccount()
  const needsAccount = !activeAccount && screen !== 'more'
  const showFab = screen !== 'more' && !walletDetail && !needsAccount
  app.innerHTML = `
    <div class="app-shell">
      <main>
        ${needsAccount ? `
          <div class="topbar">
            <div>
              <p class="kicker">Welcome</p>
              <h1>Create an account</h1>
            </div>
          </div>
          <section class="hero" style="padding:18px">
            <p class="muted" style="margin:0 0 12px">You need an account before adding wallets and transactions. Accounts keep your wallets and transactions separate.</p>
            <button class="primary-btn" type="button" data-action="new-account">Create account</button>
          </section>
          <section class="section">
            <div class="list">${emptyState('No account yet. Create one to get started.', 'wallet')}</div>
          </section>
        ` : `
        ${screen === 'home' ? renderDashboard() : ''}
        ${screen === 'activity' ? renderTransactions() : ''}
        ${screen === 'wallets' ? (walletDetail ? renderWalletDetail() : renderWallets()) : ''}
        ${screen === 'budgets' ? renderBudgets() : ''}
        ${screen === 'plan' ? renderPlan() : ''}
        ${screen === 'more' ? renderMore() : ''}
        `}
      </main>
      ${showFab ? `<button class="fab" data-action="open-add" aria-label="Add income, expense, transfer, debt or wallet">${icon('plus')}</button>` : ''}
      <nav class="tabbar tabs-6">
        ${[
          ['home', 'Home', 'home'],
          ['activity', 'Activity', 'list'],
          ['wallets', 'Wallets', 'wallet'],
          ['budgets', 'Budgets', 'chart'],
          ['plan', 'Plan', 'target'],
          ['more', 'More', 'more']
        ].map(([key, label, ico]) => `<button class="tab ${screen === key ? 'active' : ''}" data-screen="${key}" ${screen === key ? 'aria-current="page"' : ''}>${icon(ico)}<span>${label}</span></button>`).join('')}
      </nav>
    </div>
    ${renderModal()}
  `
  document.body.classList.toggle('modal-open', Boolean(modal))
  const repeatSel = document.querySelector('select[data-repeat]')
  if (repeatSel) syncRepeatPanels(repeatSel.value)
  // Live search patches only the results, so the field keeps its caret.
  const searchInput = document.getElementById('tx-search')
  if (searchInput) searchInput.addEventListener('input', (event) => {
    txSearch = event.target.value || ''
    resetTxPage()
    patchTxView()
  })
  mountCounters()
  // The wallet form recalculates its currency hints as rows are edited or added.
  const walletForm = document.querySelector('form[data-form="wallet"]')
  if (walletForm) {
    const rowsWrap = walletForm.querySelector('#wallet-currency-rows')
    if (rowsWrap) {
      rowsWrap.addEventListener('input', refreshWalletForeignHint)
      rowsWrap.addEventListener('change', refreshWalletForeignHint)
    }
    // A custom colour from the native picker takes over from the swatches.
    const colorField = walletForm.querySelector('input[data-wallet-color]')
    if (colorField) colorField.addEventListener('input', () => {
      const row = colorField.closest('.swatch-row')
      if (!row) return
      const hidden = row.querySelector('input[name="color"]')
      if (hidden) hidden.value = colorField.value
      const label = colorField.closest('.swatch')
      if (label) label.style.setProperty('--sw', colorField.value)
      row.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('on', s === label))
    })
  }
  // The debt form swaps between a wallet-exclusion box and a Lent / Borrow
  // picker as its type changes, and keeps the amount box within the open balance.
  const debtForm = document.querySelector('form[data-form="debt"]')
  if (debtForm) {
    const parentSel = debtForm.querySelector('select[data-debt-parent]')
    if (parentSel) parentSel.addEventListener('change', updateDebtAmountLimit)
    updateDebtAmountLimit()
  }
  wireAmountCurrencyForm()
  wireAttachments()
  const customCatIcon = document.getElementById('category-icon-custom')
  if (customCatIcon) {
    customCatIcon.addEventListener('input', () => {
      const val = customCatIcon.value.trim().slice(0, 8)
      const hidden = document.querySelector('#category-icon-row input[name="icon"]')
      if (hidden) hidden.value = val
      const row = document.getElementById('category-icon-row')
      if (row) row.querySelectorAll('.icon-pick').forEach((b) => b.classList.toggle('on', !!val && b.dataset.value === val))
      const hint = document.getElementById('category-icon-hint')
      if (hint) hint.textContent = val ? `Showing custom icon "${val}" on this category's tile.` : "Pick an icon or type/paste your own emoji. Leave blank to show the first letter."
    })
  }
  // The Storage row measures asynchronously; patch it once the numbers arrive
  // instead of blocking the whole screen on navigator.storage.estimate().
  const storagePanel = document.querySelector('[data-storage-panel]')
  if (storagePanel) {
    storagePanel.innerHTML = storageBodyHtml()
    if (!storageSnapshot || Date.now() - storageSnapshotAt > 5000) refreshStorageSnapshot(storagePanel)
  }
  scheduleDueRefresh()
}

function scheduleDueRefresh() {
  if (dueRefreshTimer) clearTimeout(dueRefreshTimer)
  dueRefreshTimer = null
  if (modal) return
  const next = store.nextScheduledAt()
  if (next === null) return
  const delay = Math.min(2147483647, Math.max(0, next - Date.now() + 50))
  dueRefreshTimer = setTimeout(() => render(), delay)
}

function syncRepeatPanels(value) {
  ;['weekly', 'monthly', 'custom'].forEach((name) => {
    const p = document.querySelector(`[data-repeat-panel="${name}"]`)
    if (p) p.style.display = value === name ? '' : 'none'
  })
}

function toast(message) {
  const el = document.getElementById('toast')
  if (!el) return
  el.textContent = message
  el.classList.add('show')
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    el.classList.remove('show')
    toastTimer = null
  }, 1900)
}

// Patch the status line under "Check for update" in place. render() would be
// wrong here: it scrolls the settings list back to the top while the check is
// still running. The element is recreated by any render(), so it is rebuilt
// from `updateStatus` and only patched when it happens to be on screen.
function setUpdateStatus(message) {
  updateStatus = message
  const el = document.getElementById('update-status')
  if (el) {
    el.textContent = message
    el.hidden = false
  }
}

function applyTheme() {
  const theme = store.getTheme() === 'light' ? 'light' : 'dark'
  document.documentElement.dataset.theme = theme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.content = theme === 'light' ? '#f1f5fb' : '#0c1324'
  const scheme = document.querySelector('meta[name="color-scheme"]')
  if (scheme) scheme.content = theme
}

// ---------- events ----------

document.addEventListener('click', (event) => {
  const screenBtn = event.target.closest('[data-screen]')
  if (screenBtn) {
    screen = screenBtn.dataset.screen
    if (screen !== 'wallets') walletDetail = null
    // Edit mode only makes sense while the Budgets screen is open.
    if (screen !== 'budgets') budgetEdit = false
    window.scrollTo({ top: 0 })
    render()
    return
  }

  const actionEl = event.target.closest('[data-action]')
  if (!actionEl) return
  const action = actionEl.dataset.action

  if (action === 'close-modal') {
    if (event.target.classList.contains('modal-backdrop') || actionEl.tagName === 'BUTTON') goBack()
    return
  }
  if (action === 'wallet-back') { goBack(); return }

  if (action === 'tx-add-item') {
    const form = actionEl.closest('form')
    const list = form && form.querySelector('[data-items-list]')
    if (list) list.insertAdjacentHTML('beforeend', itemsHtml([{ name: '', amount: 0 }]))
    syncItemsTotal(form)
    return
  }
  if (action === 'tx-remove-item') {
    const row = actionEl.closest('[data-item-row]')
    const form = actionEl.closest('form')
    if (row) row.remove()
    if (form && !form.querySelector('[data-item-row]')) {
      const list = form.querySelector('[data-items-list]')
      if (list) list.insertAdjacentHTML('beforeend', itemsHtml([{ name: '', amount: 0 }]))
    }
    syncItemsTotal(form)
    return
  }

  if (action === 'month-prev') { shiftMonth(monthStep() * -1); walletTxPage = 1; render(); return }
  if (action === 'month-next') { shiftMonth(monthStep()); walletTxPage = 1; render(); return }
  if (action === 'month-now') { month = store.monthKey(store.todayISO()); walletTxPage = 1; render(); return }
  if (action === 'toggle-budget-edit') { budgetEdit = !budgetEdit; render(); return }
  if (action === 'toggle-debt-person') {
    const key = actionEl.dataset.person || ''
    if (debtOpenPeople.has(key)) debtOpenPeople.delete(key)
    else debtOpenPeople.add(key)
    render()
    return
  }
  if (action === 'toggle-more') {
    const key = actionEl.dataset.key || ''
    if (moreOpen.has(key)) moreOpen.delete(key)
    else moreOpen.add(key)
    render()
    return
  }
  if (action === 'set-filter') { txFilter = actionEl.dataset.filter; resetTxPage(); render(); return }
  if (action === 'set-period') { txPeriod = actionEl.dataset.period || 'month'; resetTxPage(); render(); return }
  if (action === 'clear-search') { txSearch = ''; resetTxPage(); render(); return }
  if (action === 'tx-page-prev') { txPage = Math.max(1, txPage - 1); render(); return }
  if (action === 'tx-page-next') { txPage += 1; render(); return }
  if (action === 'debt-page-prev') { debtPage = Math.max(1, debtPage - 1); render(); return }
  if (action === 'debt-page-next') { debtPage += 1; render(); return }
  if (action === 'wallet-tx-page-prev') { walletTxPage = Math.max(1, walletTxPage - 1); render(); return }
  if (action === 'wallet-tx-page-next') { walletTxPage += 1; render(); return }
  if (action === 'attachment-clear') {
    const section = actionEl.closest('[data-attachment-section]')
    if (section) {
      const input = section.querySelector('[data-attachment-input]')
      if (input) input.value = ''
      setAttachmentOnField(section, null)
    }
    return
  }
  if (action === 'view-attachment') {
    event.preventDefault()
    event.stopPropagation()
    const kind = actionEl.dataset.attKind || ''
    const id = actionEl.dataset.attId || ''
    const rec = kind === 'debt' ? store.findDebt(id) : store.findTransaction(kind, id)
    const att = rec && rec.attachment
    if (att && att.data) openModal('attachment', { attachment: att })
    return
  }
  if (action === 'download-attachment') {
    const att = modalPayload && modalPayload.attachment
    if (!att || !att.data) return
    try {
      const url = URL.createObjectURL(dataUrlToBlob(att.data))
      const a = document.createElement('a')
      a.href = url
      a.download = att.name || (att.kind === 'pdf' ? 'document.pdf' : 'image.webp')
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    } catch {
      toast('Could not download that attachment')
    }
    return
  }

  if (action === 'pick-chip') {
    const form = actionEl.closest('form')
    const hidden = form && form.querySelector(`input[name="${actionEl.dataset.target}"]`)
    if (!hidden) return
    hidden.value = hidden.value === actionEl.dataset.value ? '' : actionEl.dataset.value
    const wrap = actionEl.closest('[data-chip-picker]')
    if (wrap) wrap.querySelectorAll('[data-action="pick-chip"]').forEach((b) => {
      const on = b.dataset.value === hidden.value
      b.classList.toggle('on', on)
      b.setAttribute('aria-pressed', on ? 'true' : 'false')
    })
    return
  }
  if (action === 'chart-period') { chartPeriod = actionEl.dataset.value === 'year' ? 'year' : 'month'; render(); return }
  if (action === 'budget-cal-prev') { shiftBudgetCal(-1); render(); return }
  if (action === 'budget-cal-next') { shiftBudgetCal(1); render(); return }
  if (action === 'budget-cal-now') { budgetCal = null; budgetCalDay = null; render(); return }
  if (action === 'budget-cal-select') {
    budgetCalDay = budgetCalDay === actionEl.dataset.date ? null : actionEl.dataset.date
    render()
    return
  }
  if (action === 'set-theme') { store.setTheme(store.getTheme() === 'light' ? 'dark' : 'light'); applyTheme(); render(); return }
  if (action === 'set-pending-behavior') { store.setPendingAffectsBalance(actionEl.dataset.value === 'count'); toast('Preference saved'); render(); return }
  if (action === 'set-reminder-enabled') {
    const enabled = actionEl.dataset.value === 'on'
    store.setReminder(enabled, store.getSettings().reminderTime)
    if (enabled && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().then(() => scheduleReminder())
    else scheduleReminder()
    toast(enabled ? 'Reminder on' : 'Reminder off'); render(); return
  }
  if (action === 'set-reminder-time') {
    store.setReminder(store.getSettings().reminderEnabled, actionEl.value)
    scheduleReminder()
    return
  }
  if (action === 'set-currency') { store.setCurrency(actionEl.dataset.value); render(); return }
  if (action === 'wallet-add-currency') {
    const form = actionEl.closest('form')
    const wrap = form && form.querySelector('#wallet-currency-rows')
    if (!wrap) return
    wrap.insertAdjacentHTML('beforeend', walletCurrencyRowsHtml({ currencies: [{ code: '', start: 0, include: true }] }))
    const added = wrap.querySelector('[data-currency-row]:last-child [data-wc-code]')
    if (added) added.focus()
    refreshWalletForeignHint()
    return
  }
  if (action === 'wallet-remove-currency') {
    const row = actionEl.closest('[data-currency-row]')
    if (!row) return
    row.remove()
    refreshWalletForeignHint()
    return
  }
  if (action === 'wallet-color' || action === 'wallet-auto-color') {
    const row = actionEl.closest('.swatch-row')
    if (!row) return
    const field = row.querySelector('input[name="color"]')
    if (field) field.value = action === 'wallet-color' ? actionEl.dataset.value : ''
    row.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('on', s === actionEl))
    return
  }
  if (action === 'wallet-icon') {
    const row = actionEl.closest('.icon-row')
    if (!row) return
    const hidden = row.querySelector('input[name="icon"]')
    // Tapping the active icon clears it, back to the glyph for the wallet type.
    const next = hidden && hidden.value === actionEl.dataset.value ? '' : actionEl.dataset.value
    if (hidden) hidden.value = next
    row.querySelectorAll('.icon-pick').forEach((b) => b.classList.toggle('on', b.dataset.value === next))
    const hint = document.getElementById('wallet-look-hint')
    if (hint) hint.textContent = next
      ? `Showing the “${next}” icon on this wallet's tile.`
      : "Pick a colour and an icon. Tap “A” or the chosen icon again to let the app decide from the wallet's name and type."
    return
  }
  if (action === 'category-icon') {
    const row = actionEl.closest('.icon-row')
    if (!row) return
    const hidden = row.querySelector('input[name="icon"]')
    // Tapping the active icon clears it, back to the name's first letter.
    const next = hidden && hidden.value === actionEl.dataset.value ? '' : actionEl.dataset.value
    if (hidden) hidden.value = next
    row.querySelectorAll('.icon-pick').forEach((b) => b.classList.toggle('on', b.dataset.value === next))
    const custom = document.getElementById('category-icon-custom')
    if (custom && next) custom.value = ''
    const hint = document.getElementById('category-icon-hint')
    if (hint) hint.textContent = next
      ? `Showing the "${next}" icon on this category's tile.`
      : "Pick an icon or type/paste your own emoji. Leave blank to show the first letter."
    return
  }
  if (action === 'goal-mode') {
    const wrap = actionEl.closest('.seg-field')
    if (!wrap) return
    wrap.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === actionEl))
    const hidden = wrap.querySelector('input[name="strict"]')
    const hint = wrap.querySelector('#goal-mode-hint')
    if (hidden) hidden.value = actionEl.dataset.value
    if (hint) hint.textContent = actionEl.dataset.value === 'warn'
      ? 'A matching expense asks for confirmation before it is saved.'
      : 'A matching expense is refused while the goal is full.'
    return
  }
  if (action === 'refresh-rate') {
    store.refreshRate().then((res) => {
      toast(res.ok ? `Rate${res.count === 1 ? '' : 's'} updated` : (res.reason || 'Could not update'))
      render()
    })
    return
  }
  if (action === 'persist-storage') {
    store.requestPersistent().then((granted) => {
      toast(granted ? 'Storage will be kept on this device' : 'The browser declined persistent storage')
      storageSnapshot = null
      render()
    })
    return
  }
  if (action === 'check-update') {
    // Three ways this can be dead, and only one of them is the browser's:
    //  · an insecure origin — service workers only exist on https:// or
    //    localhost, so on a plain http://<LAN IP> address the browser hides the
    //    API entirely. Check this first, or it gets misreported as a browser
    //    that does not support updates.
    //  · no Service Worker API at all — a browser that really lacks it.
    //  · offline — the check cannot reach the server.
    const OFFLINE = "You're offline — reconnect to check for updates"
    const fail = (message) => { setUpdateStatus(message); toast(message) }
    if (!window.isSecureContext) {
      fail(`Updates need HTTPS or localhost — this page is open on ${location.hostname || 'an insecure address'}`)
      return
    }
    if (!('serviceWorker' in navigator)) { fail('Updates are not supported in this browser'); return }
    if (!navigator.onLine) { fail(OFFLINE); return }
    if (updateChecking) return
    updateChecking = true

    // Every outcome lands in both places: the toast is the immediate ping, the
    // status line under the button is what is left after the toast fades. A
    // result that exists for only 1.9s reads as "nothing happened".
    let settled = false
    const finish = (message) => {
      if (settled) return
      settled = true
      updateChecking = false
      fail(message)
    }
    // A path that goes on to act on its own (installing, reloading) — record
    // where it got to without letting the deadline speak over it later.
    const proceed = (message) => {
      if (settled) return
      settled = true
      updateChecking = false
      setUpdateStatus(message)
    }
    setUpdateStatus('Checking for updates…')
    toast('Checking for updates…')

    // Hard deadline across the whole chain. register() and fetch() both hang
    // without limit when the server accepts connections but never answers, and
    // then the button never reports anything at all — this guarantees an answer.
    const deadline = new Promise((resolve) => setTimeout(() => resolve('__deadline__'), 15000))
    Promise.race([
      ensureRegistration()
        .then(() => checkForUpdate())
        .then(async (state) => {
          if (state === 'none') { finish('Updates are not supported in this browser'); return }
          if (state === 'failed') { finish(navigator.onLine ? 'Update check failed — try again in a moment' : OFFLINE); return }
          if (state === 'ready') {
            const worker = swReg && (swReg.waiting || swReg.installing)
            proceed(worker ? 'Update ready — installing…' : 'Loading the new version…')
            if (worker) applyUpdate(worker)
            else window.location.reload()
            return
          }
          // The browser found nothing through the normal path. Before telling the
          // user they are current, prove it against the server: if sw.js there is
          // a different release than the worker running this page, the update path
          // is stuck and a hard refresh is what actually gets them the new files.
          const serverVersion = swVersionOf(await fetchSwScript())
          const runningVersion = await runningSwVersion()
          if (settled) return
          if (!serverVersion) {
            // The server's sw.js could not be read (offline, or the host answers
            // every path with the app shell) — "up to date" would be a guess.
            finish(navigator.onLine ? 'Could not read the app server to compare versions' : OFFLINE)
            return
          }
          if (runningVersion && serverVersion !== runningVersion) {
            proceed('New version found — refreshing…')
            toast('New version found — refreshing')
            forceRefresh()
            return
          }
          finish('App is up to date')
        }),
      deadline,
    ])
      .then((res) => { if (res === '__deadline__') finish('The app server did not answer — check it is running') })
      .catch((err) => {
        // A timeout here means the request never came back, not that anything
        // is wrong with the browser — say which it is.
        if (/timed out|abort/i.test(String((err && err.message) || ''))) finish('The app server did not answer — check it is running')
        else finish(navigator.onLine ? 'Could not check for updates' : OFFLINE)
      })
    return
  }

  if (action === 'open-wallet') { openWalletDetail(actionEl.dataset.id); return }
  if (action === 'open-add') {
    if (!store.getActiveAccount()) { toast('Create an account first'); openModal('account', {}); return }
    openModal('choose', null)
    return
  }
  if (action === 'open-tutorial') { openTutorial(); return }
  const opens = {
    'new-wallet': 'wallet', 'edit-wallet': 'wallet',
    'new-category': 'category', 'edit-category': 'category',
    'new-source': 'source', 'edit-source': 'source',
    'new-account': 'account', 'edit-account': 'account',
    'new-asset': 'asset', 'edit-asset': 'asset',
    'new-debt': 'debt', 'edit-debt': 'debt',
    'new-goal': 'goal', 'edit-goal': 'goal'
  }
  if (opens[action]) {
    const kind = opens[action]
    const id = actionEl.dataset.id
    if (!id && kind !== 'account' && !store.getActiveAccount()) {
      toast('Create an account first')
      openModal('account', {})
      return
    }
    // Opening from the "+" sheet replaces it so Back does not stack sheets.
    openModal(kind, id ? (findRecord(kind, id) || {}) : {}, modal === 'choose')
    return
  }

  // Choosing a type from the "+" sheet replaces the sheet, so it does not add
  // a second history layer.
  const fromChoose = modal === 'choose'
  if (action === 'open-income') {
    if (!store.getActiveAccount()) { toast('Create an account first'); openModal('account', {}); return }
    openModal('income', {}, fromChoose); return
  }
  if (action === 'open-expense') {
    if (!store.getActiveAccount()) { toast('Create an account first'); openModal('account', {}); return }
    openModal('expense', {}, fromChoose); return
  }
  if (action === 'open-transfer') {
    if (!store.getActiveAccount()) { toast('Create an account first'); openModal('account', {}); return }
    openModal('transfer', {}, fromChoose); return
  }
  if (action === 'open-debt') {
    if (!store.getActiveAccount()) { toast('Create an account first'); openModal('account', {}); return }
    openModal('debt', {}, fromChoose); return
  }
  if (action === 'debt-collect' || action === 'debt-return') {
    const src = store.findDebt(actionEl.dataset.id)
    if (!src) return
    const direction = action === 'debt-collect' ? 'Collect' : 'Return'
    const remaining = store.debtRemaining(src.id)
    if (remaining <= 0.005) {
      toast(`Nothing left to ${direction === 'Collect' ? 'collect' : 'return'}`)
      render()
      return
    }
    // Pre-fill a fresh Collect / Return for this Lent / Borrow, capped at what
    // is still outstanding.
    openModal('debt', {
      direction,
      parentId: src.id,
      person: src.person,
      name: src.name,
      number: src.number,
      walletId: src.walletId,
      amount: remaining
    })
    return
  }
  if (action === 'open-choose') { openModal('choose', null); return }
  if (action === 'open-wallet-new') { openModal('wallet', {}, fromChoose); return }
  if (action === 'open-calc') { calcOpen(); return }
  if (action === 'close-calc') {
    // Only a tap on the dimmed backdrop dismisses it. Everything else inside
    // the sheet — the display, the title, the gaps between keys — used to
    // bubble up here too and silently throw the calculation away.
    if (event.target.classList.contains('modal-backdrop')) calcClose()
    return
  }
  if (action === 'calc-cancel') { calcClose(); return }
  if (action === 'calc-add') {
    if (calc.error) return
    const value = calcValue()
    // 0 is a legitimate result (5 - 5 =). It used to be skipped here, which
    // left the Add button doing nothing at all.
    if (Number.isFinite(value)) calcClose(value)
    return
  }
  if (action === 'calc-clear') { calcReset(); calcRenderDisplay(); return }
  if (action === 'calc-key') { calcPress(actionEl.dataset.key); return }

  if (action === 'edit-transaction') {
    const kind = actionEl.dataset.kind
    const rec = store.findTransaction(kind, actionEl.dataset.id)
    if (!rec) return
    openModal(kind, { ...rec })
    return
  }
  if (action === 'open-schedule') {
    calMonth = store.monthKey(store.todayISO())
    calSelected = null
    openModal('schedule', { kind: actionEl.dataset.kind, groupId: actionEl.dataset.id })
    return
  }
  if (action === 'cal-prev') { shiftCal(-1); calSelected = null; render(); return }
  if (action === 'cal-next') { shiftCal(1); calSelected = null; render(); return }
  if (action === 'cal-select') { calSelected = actionEl.dataset.date; render(); return }
  if (action === 'cal-toggle-skip') {
    const kind = actionEl.dataset.kind
    const rec = store.findTransaction(kind, actionEl.dataset.id)
    if (!rec) { render(); return }
    store.skipTransaction(kind, actionEl.dataset.id, !rec.skipped)
    toast(!rec.skipped ? 'Occurrence skipped' : 'Occurrence restored')
    render()
    return
  }
  if (action === 'cal-replace') {
    const kind = actionEl.dataset.kind
    const rec = store.findTransaction(kind, actionEl.dataset.id)
    if (!rec) return
    calSelected = null
    openModal(kind, { ...rec }, true)
    return
  }
  if (action === 'cal-delete') {
    const kind = actionEl.dataset.kind
    if (!window.confirm('Delete this occurrence?')) return
    store.removeTransaction(kind, actionEl.dataset.id)
    calSelected = null
    const groupId = modalPayload && modalPayload.groupId
    const remaining = String(groupId || '').startsWith('legacy-')
      ? (store.getSchedule(kind, groupId) ? store.getSchedule(kind, groupId).records : [])
      : (store.getState()[kind === 'income' ? 'incomes' : 'expenses'] || []).filter((r) => r.repeatGroupId === groupId)
    toast('Occurrence deleted')
    if (!remaining.length) { goBack(); return }
    render()
    return
  }
  if (action === 'end-series') {
    const kind = actionEl.dataset.kind
    const label = kind === 'income' ? 'income' : 'expense'
    if (!window.confirm(`End this recurring ${label} series? Upcoming occurrences will be removed — past ones stay in your history.`)) return
    const removed = store.endSeries(kind, actionEl.dataset.id)
    toast(`Series ended · ${removed} upcoming occurrence${removed === 1 ? '' : 's'} removed`)
    render()
    return
  }
  if (action === 'delete-category') {
    // Expenses keep pointing at their category, so deleting is always safe:
    // they simply fall back to "Uncategorised" in the history.
    const id = actionEl.dataset.id
    const cat = store.findCategory(id)
    const name = cat ? cat.name : 'this category'
    const count = Number(actionEl.dataset.count) || categoryUsage(id)
    const detail = count > 0
      ? `\n\nIts ${count} expense${count === 1 ? '' : 's'} stay in your history as uncategorised.`
      : ''
    if (!window.confirm(`Delete "${name}"?${detail}`)) return
    store.removeCategory(id)
    toast('Category deleted')
    if (modal) goBack()
    else render()
    return
  }
  if (action === 'delete-wallet') {
    const id = actionEl.dataset.id
    const wallet = store.findWallet(id)
    if (!wallet) return
    if (!walletIsZero(id)) {
      toast('Make the wallet zero before deleting')
      return
    }
    const payload = { id, name: wallet.name, balance: store.walletBalance(id) }
    openModal('confirm-delete-wallet', payload, Boolean(modal))
    return
  }
  if (action === 'wallet-up') { store.moveWallet(actionEl.dataset.id, -1); render(); return }
  if (action === 'wallet-down') { store.moveWallet(actionEl.dataset.id, 1); render(); return }
  if (action === 'delete-source') {
    const id = actionEl.dataset.id
    const name = store.sourceName(id) || 'this income source'
    const count = Number(actionEl.dataset.count) || sourceUsage(id)
    const detail = count > 0
      ? `\n\nIts ${count} income record${count === 1 ? '' : 's'} stay in your history as plain income.`
      : ''
    if (!window.confirm(`Delete "${name}"?${detail}`)) return
    store.removeSource(id)
    toast('Source deleted')
    render()
    return
  }
  if (action === 'delete-goal') {
    if (!window.confirm('Delete this goal? Your spending will no longer be limited.')) return
    store.removeGoal(actionEl.dataset.id)
    toast('Goal deleted')
    if (modal) goBack()
    else render()
    return
  }
  if (action === 'delete-upcoming-repeat') {
    const kind = actionEl.dataset.kind
    const record = store.findTransaction(kind, actionEl.dataset.id)
    if (!record || !['income', 'expense'].includes(kind)) {
      toast('That scheduled item is no longer available')
      render()
      return
    }
    if (store.isDue(record)) {
      toast('That item is due already and was not deleted')
      render()
      return
    }
    const label = kind === 'income' ? 'income' : 'expense'
    const when = `${store.formatDate(record.date)} at ${record.time || '00:00'}`
    if (!window.confirm(`Delete the upcoming ${label} "${record.name}" scheduled for ${when}? Other scheduled occurrences will remain.`)) return
    store.removeTransaction(kind, record.id)
    toast('Upcoming occurrence deleted')
    render()
    return
  }
  if (action === 'toggle-pending-select') {
    const key = actionEl.dataset.key || ''
    if (actionEl.checked) pendingSelected.add(key)
    else pendingSelected.delete(key)
    return
  }
  if (action === 'pending-select-all') {
    store.getPending().forEach((r) => pendingSelected.add(`${r.kind}:${r.id}`))
    render()
    return
  }
  if (action === 'pending-select-none') {
    pendingSelected.clear()
    render()
    return
  }
  if (action === 'release-selected-pending') {
    const items = [...pendingSelected].map((k) => { const [kind, id] = k.split(':'); return { kind, id } })
    if (!items.length) { toast('Select pending transactions first'); return }
    const n = store.releasePendingRecords(items)
    pendingSelected.clear()
    toast(`Released ${n} transaction${n === 1 ? '' : 's'} (snapshots re-frozen)`)
    render()
    return
  }
  if (action === 'delete-selected-pending') {
    const items = [...pendingSelected].map((k) => { const [kind, id] = k.split(':'); return { kind, id } })
    if (!items.length) { toast('Select pending transactions first'); return }
    if (!window.confirm(`Delete ${items.length} selected pending transaction${items.length === 1 ? '' : 's'}?`)) return
    const n = store.deletePendingRecords(items)
    pendingSelected.clear()
    toast(`Deleted ${n} pending transaction${n === 1 ? '' : 's'}`)
    render()
    return
  }
  if (action === 'release-pending') {
    const kind = actionEl.dataset.kind || 'transfer'
    store.updateTransaction(kind, actionEl.dataset.id, { pending: false, releasedDate: store.todayISO() })
    pendingSelected.delete(`${kind}:${actionEl.dataset.id}`)
    toast('Released (snapshot re-frozen)')
    render()
    return
  }
  if (action === 'release-all-pending') {
    const waiting = store.getPending()
    const n = store.releasePendingRecords(waiting.map((r) => ({ kind: r.kind, id: r.id })))
    pendingSelected.clear()
    toast(`Released ${n} transaction${n === 1 ? '' : 's'} (snapshots re-frozen)`)
    render()
    return
  }
  if (action === 'delete-transaction') {
    if (!window.confirm('Delete this transaction?')) return
    store.removeTransaction(actionEl.dataset.kind, actionEl.dataset.id)
    toast('Deleted')
    goBack()
    return
  }
  if (action === 'delete-account') {
    if (!window.confirm('Delete this account?')) return
    store.removeAccount(actionEl.dataset.id)
    toast('Account deleted')
    goBack()
    return
  }
  if (action === 'set-active-account') {
    store.setActiveAccount(actionEl.dataset.id)
    toast('Active account changed')
    render()
    return
  }
  if (action === 'delete-asset') {
    if (!window.confirm('Delete this asset?')) return
    store.removeAsset(actionEl.dataset.id)
    toast('Asset deleted')
    goBack()
    return
  }
  if (action === 'delete-debt') {
    const target = store.findDebt(actionEl.dataset.id)
    const linkedCount = target && (target.direction === 'Lent' || target.direction === 'Borrow')
      ? store.getDebts().filter((d) => d.parentId === target.id).length
      : 0
    const message = linkedCount
      ? `Delete this debt and its ${linkedCount} linked ${target.direction === 'Lent' ? 'collect' : 'return'} record${linkedCount === 1 ? '' : 's'}?`
      : 'Delete this debt record?'
    if (!window.confirm(message)) return
    store.removeDebt(actionEl.dataset.id)
    toast('Debt deleted')
    goBack()
    return
  }

  if (action === 'export-backup') {
    try {
      downloadBackup(`personal-cash-flow-backup-${store.todayISO()}.json`)
      toast('Backup exported')
    } catch (err) {
      toast('Export failed — ' + ((err && err.message) || 'try again'))
    }
    return
  }
  if (action === 'install-app') {
    if (deferredInstall) {
      deferredInstall.prompt()
      deferredInstall.userChoice.then((r) => { deferredInstall = null; render() })
    } else {
      toast('Use your browser menu → Add to Home screen / Install app')
    }
    return
  }
  if (action === 'export-backup-pick') {
    pickBackupLocation()
    return
  }
  if (action === 'import-backup') { openFilePicker('backup-input', importBackupFile); return }
  if (action === 'clear-app-data') { openModal('confirm-clear'); return }
  if (action === 'confirm-clear') {
    store.clearAll()
    goBack()
    toast('App data cleared')
    return
  }
})

document.addEventListener('submit', (event) => {
  const form = event.target.closest('[data-form]')
  if (!form) return
  event.preventDefault()
  // A second submit on the same sheet must not run again — that is how the same
  // transaction used to be written twice and charged the wallet twice.
  if (form.dataset.saving === '1') return
  form.dataset.saving = '1'
  const type = form.dataset.form
  const id = form.dataset.id
  const data = new FormData(form)
  // An attachment that is still being compressed must not be saved as "none".
  if (form.querySelector('[data-attachment-section][data-processing="1"]')) {
    form.dataset.saving = '0'
    toast('Preparing the attachment — try again in a moment')
    return
  }
  const get = (key) => String(data.get(key) || '').trim()
  const num = (key) => store.parseMoney(get(key))
  // Amount + currency from a sheet, converted to the app's main currency. A
  // foreign currency with no saved rate yet still gets one chance: the rate box
  // in the sheet is read here and saved for next time.
  const amountFields = () => {
    const raw = Math.abs(store.parseMoney(get('amount')))
    const code = store.currencyCode(get('currency'))
    const mainCode = store.currencyCode(store.getSettings().mainCurrency)
    if (!code || code === mainCode) {
      return { amount: raw, originalAmount: raw, currency: mainCode, rate: 1 }
    }
    const select = form.querySelector('[data-amount-currency]')
    const savedCode = (select && select.dataset.savedCurrency) || ''
    const savedRate = Number(select && select.dataset.savedRate) || 0
    const typed = Number(String(data.get('rate') || '').replace(',', '.'))
    // Keep a record's own rate while its currency is unchanged; a newly picked
    // currency is converted with today's saved rate (or the one typed below).
    const rateToUse = typed > 0 ? typed : (code === savedCode && savedRate > 0 ? savedRate : 0)
    const info = store.convertAmount(raw, code, rateToUse)
    if (!info) return null
    if (typed > 0 && !(store.rateFor(code) > 0)) store.setRate(code, typed)
    return info
  }
  // Pending income / expense / transfer: re-ticking clears any earlier release,
  // and unticking releases it today — the day the money actually moves.
  const pendingFields = (kind) => {
    const pending = data.get('pending') === 'on'
    const existing = id ? store.findTransaction(kind, id) : null
    if (pending) return { pending: true, releasedDate: '' }
    return existing && existing.pending
      ? { pending: false, releasedDate: store.todayISO() }
      : { pending: false }
  }
  // Attachments arrive as JSON in a hidden field. Images are already compressed
  // and re-encoded to WebP in the sheet; PDFs keep their data URL. Empty = none.
  const attachmentField = () => {
    const raw = get('attachmentJson')
    if (!raw) return null
    try { return JSON.parse(raw) } catch { return null }
  }

  if (type === 'confirm-delete-wallet') {
    const walletId = form.dataset.id || ''
    const reason = get('reason').trim()
    if (!reason) { form.dataset.saving = '0'; return }
    if (reason.length > 40) { form.dataset.saving = '0'; toast('Reason must be 40 letters or fewer'); return }
    const wallet = store.findWallet(walletId)
    if (!wallet) { form.dataset.saving = '0'; return }
    if (!walletIsZero(walletId)) { form.dataset.saving = '0'; toast('Make the wallet zero before deleting'); return }
    store.removeWallet(walletId)
    toast(`Wallet deleted: ${reason}`)
    if (walletDetail === walletId) walletDetail = null
    goBack()
    return
  }

  if (type === 'wallet') {
    const currencies = collectWalletCurrencyRows(form)
    // A typed code that the app does not know yet becomes a real currency, so a
    // rate can be saved for it and it stays selectable in transaction sheets.
    currencies.forEach((c) => { if (c.code) store.addCurrency(c.code) })
    const first = currencies[0] || { code: '', start: 0 }
    const fields = {
      name: get('name'), type: get('type'), status: get('status'),
      start: num('start'), allowable: num('allowable'),
      currencies, foreign: first.start, currency: first.code,
      color: get('color'), icon: get('icon'), excluded: data.get('excluded') === 'on'
    }
    if (!fields.name) return
    if (id) store.updateWallet(id, fields)
    else store.addWallet(fields)
    toast(id ? 'Wallet updated' : 'Wallet added')
  } else if (type === 'category') {
    const fields = { name: get('name'), budget: num('budget'), color: get('color'), icon: get('icon') }
    if (!fields.name) return
    if (id) store.updateCategory(id, fields)
    else store.addCategory(fields)
    toast(id ? 'Category updated' : 'Category added')
  } else if (type === 'source') {
    const fields = { name: get('name') }
    if (!fields.name) return
    if (id) store.updateSource(id, fields)
    else store.addSource(fields)
    toast(id ? 'Source updated' : 'Source added')
  } else if (type === 'account') {
    const fields = { name: get('name'), type: get('type') === 'business' ? 'business' : 'personal', active: data.get('active') === 'on' }
    if (!fields.name) return
    if (id) store.updateAccount(id, fields)
    else store.addAccount(fields)
    toast(id ? 'Account updated' : 'Account added')
  } else if (type === 'goal') {
    const fields = { name: get('name'), limit: num('limit'), walletId: get('walletId'), categoryId: get('categoryId'), strict: get('strict') !== 'warn', month: get('month') }
    if (!fields.name) return
    if (!fields.limit) { toast('Enter a monthly limit'); return }
    if (id) store.updateGoal(id, fields)
    else store.addGoal(fields)
    toast(id ? 'Goal updated' : 'Goal added')
  } else if (type === 'income') {
    const items = readItemRows(form)
    if (items.length) data.set('amount', String(items.reduce((sum, item) => sum + item.amount, 0)))
    const amountInfo = amountFields()
    if (!amountInfo) { form.dataset.saving = '0'; refreshAmountCurrencyHint(form); toast(`Enter a rate for ${get('currency')}`); return }
    const fields = { name: get('name') || 'Income', ...amountInfo, items, date: get('date'), time: get('time'), walletId: get('walletId'), sourceId: get('sourceId'), note: get('note'), attachment: attachmentField(), repeat: get('repeat'), weekDays: data.getAll('weekDay'), monthDay: num('monthDay'), customDays: num('customDays'), ...pendingFields('income') }
    if (!fields.amount) { toast('Enter an amount'); return }
    if (fields.repeat === 'weekly' && !fields.weekDays.length) {
      const existing = id ? store.findTransaction('income', id) : null
      if (existing && Array.isArray(existing.weekDays) && existing.weekDays.length) fields.weekDays = existing.weekDays
      else if (fields.date) fields.weekDays = [new Date(`${fields.date}T00:00:00`).getDay()]
    }
    if (id && data.get('applySeries') === 'on') store.updateSeries('income', id, fields)
    else if (id) store.updateTransaction('income', id, fields)
    else store.addIncome(fields)
    toast(id ? 'Income updated' : (fields.pending ? 'Pending income added' : 'Income added'))
  } else if (type === 'expense') {
    const items = readItemRows(form)
    if (items.length) data.set('amount', String(items.reduce((sum, item) => sum + item.amount, 0)))
    const amountInfo = amountFields()
    if (!amountInfo) { form.dataset.saving = '0'; refreshAmountCurrencyHint(form); toast(`Enter a rate for ${get('currency')}`); return }
    const fields = { name: get('name') || 'Expense', ...amountInfo, items, date: get('date'), time: get('time'), walletId: get('walletId'), categoryId: get('categoryId'), note: get('note'), attachment: attachmentField(), repeat: get('repeat'), weekDays: data.getAll('weekDay'), monthDay: num('monthDay'), customDays: num('customDays'), ...pendingFields('expense') }
    if (!fields.amount) { toast('Enter an amount'); return }
    if (fields.repeat === 'weekly' && !fields.weekDays.length) {
      const existing = id ? store.findTransaction('expense', id) : null
      if (existing && Array.isArray(existing.weekDays) && existing.weekDays.length) fields.weekDays = existing.weekDays
      else if (fields.date) fields.weekDays = [new Date(`${fields.date}T00:00:00`).getDay()]
    }
    // Monthly goals: a strict goal refuses the expense outright; a soft goal
    // asks for confirmation before it is saved.
    // A pending expense does not move money yet, so it is not weighed against
    // the month's goals or the wallet balance until it is released.
    const hits = fields.pending ? [] : store.goalsHitByExpense(fields, id || '')
    if (hits.length) {
      const lines = hits.map((h) => `• ${h.goal.name}: ${money(h.next)} of ${money(h.goal.limit)}${store.monthLabel(h.month) ? ` in ${store.monthLabel(h.month)}` : ''}`).join('\n')
      if (hits.some((h) => h.goal.strict)) {
        window.alert(`Blocked by a monthly goal:\n\n${lines}\n\nRaise the goal's limit, lower this expense, or change the goal to "Ask me first".`)
        toast('Expense blocked by goal limit')
        return
      }
      if (!window.confirm(`This expense reaches a monthly goal limit:\n\n${lines}\n\nAdd it anyway?`)) {
        toast('Expense not saved')
        return
      }
    }
    // The wallet's allowable amount is what lets an expense through even when
    // the balance alone would not cover it — ask before going past it.
    const spentOn = !fields.pending && fields.walletId ? store.findWallet(fields.walletId) : null
    if (spentOn) {
      const existing = id ? store.findTransaction('expense', id) : null
      const room = existing && existing.walletId === fields.walletId
        ? store.walletSpendableExcluding(spentOn.id, existing.amount)
        : store.walletSpendable(spentOn.id)
      if (fields.amount > room + 0.01) {
        const over = fields.amount - room
        if (!window.confirm(`This expense is ${money(over)} more than ${escapeHtml(spentOn.name)} allows.\n\nBalance + allowable: ${money(room)}\nAdd it anyway?`)) {
          toast('Expense not saved')
          return
        }
      }
    }
    if (id && data.get('applySeries') === 'on') store.updateSeries('expense', id, fields)
    else if (id) store.updateTransaction('expense', id, fields)
    else store.addExpense(fields)
    toast(id ? 'Expense updated' : (fields.pending ? 'Pending expense added' : 'Expense added'))
  } else if (type === 'transfer') {
    const fromId = get('fromId')
    const toId = get('toId')
    if (!fromId || !toId || fromId === toId) { toast('Pick two different wallets'); return }
    const amountInfo = amountFields()
    if (!amountInfo) { form.dataset.saving = '0'; refreshAmountCurrencyHint(form); toast(`Enter a rate for ${get('currency')}`); return }
    const rawFee = Math.abs(num('fee'))
    const feeInfo = store.convertAmount(rawFee, amountInfo.currency, amountInfo.rate)
    const fields = { ...amountInfo, fee: feeInfo ? feeInfo.amount : rawFee, originalFee: rawFee, fromId, toId, date: get('date'), note: get('note'), attachment: attachmentField(), ...pendingFields('transfer') }
    if (!fields.amount) { toast('Enter an amount'); return }
    if (id) store.updateTransaction('transfer', id, fields)
    else store.addTransfer(fields)
    toast(id ? 'Transfer updated' : (fields.pending ? 'Pending transfer added' : 'Transfer added'))
  } else if (type === 'asset') {
    const fields = { name: get('name'), buyingPrice: num('buyingPrice'), sellingPrice: num('sellingPrice'), walletId: get('walletId'), date: get('date'), sold: data.get('sold') === 'on' }
    if (!fields.name) return
    if (id) store.updateAsset(id, fields)
    else store.addAsset(fields)
    toast(id ? 'Asset updated' : 'Asset added')
  } else if (type === 'debt') {
    const direction = get('direction')
    const linked = direction === 'Collect' || direction === 'Return'
    const amountInfo = amountFields()
    if (!amountInfo) { form.dataset.saving = '0'; refreshAmountCurrencyHint(form); toast(`Enter a rate for ${get('currency')}`); return }
    const fields = {
      name: get('name'),
      person: get('person'),
      number: get('number'),
      ...amountInfo,
      direction,
      parentId: linked ? get('parentId') : '',
      excludeFromWallet: !linked && data.get('excludeFromWallet') === 'on',
      walletId: get('walletId'),
      date: get('date'),
      time: get('time'),
      expectedDate: get('expectedDate'),
      attachment: attachmentField()
    }
    if (linked) {
      const parent = fields.parentId ? store.findDebt(fields.parentId) : null
      if (!parent) { toast(`Choose the ${direction === 'Collect' ? 'Lent' : 'Borrow'} transaction to settle`); return }
      // What is left to collect / return, leaving this record out when editing.
      const remaining = store.debtRemaining(parent.id, id || '')
      if (fields.amount > remaining + 0.005) {
        toast(`You can ${direction === 'Collect' ? 'collect' : 'return'} at most ${money(remaining)}`)
        return
      }
      // Follow the parent, so the record reads against the right person and wallet.
      if (!fields.person) fields.person = parent.person
      if (!fields.walletId) fields.walletId = parent.walletId
    }
    if (!fields.person) { toast('Enter a person'); return }
    if (!fields.amount) { toast('Enter an amount'); return }
    if (id) store.updateDebt(id, fields)
    else store.addDebt(fields)
    toast(id ? 'Debt updated' : (linked ? `${direction} recorded` : 'Debt added'))
  }

  // Save closes the sheet and pops the overlay history entry.
  goBack()
})

document.addEventListener('change', (event) => {
  const el = event.target
  if (el && el.id === 'tx-sort') {
    txSort = TX_SORTS.some(([value]) => value === el.value) ? el.value : 'date-desc'
    resetTxPage()
    patchTxView()
    return
  }
  if (el && el.id === 'tx-wallet') {
    txWallet = el.value || ''
    resetTxPage()
    patchTxView()
    return
  }
  if (el && el.id === 'tx-page-select') {
    txPage = Math.max(1, Number(el.value) || 1)
    patchTxView()
    return
  }
  if (el && el.id === 'debt-page-select') {
    debtPage = Math.max(1, Number(el.value) || 1)
    render()
    return
  }
  if (el && el.id === 'wallet-tx-page-select') {
    walletTxPage = Math.max(1, Number(el.value) || 1)
    render()
    return
  }
  if (el && el.id === 'budget-exclude-wallets') {
    budgetExcludeWallets = el.checked !== false
    render()
    return
  }
  if (el && el.id === 'main-currency') {
    store.setMainCurrency(el.value)
    store.refreshRate().then((res) => { if (res.ok) toast('Rates updated'); render() })
    return
  }
  if (el && el.id === 'secondary-currency') {
    store.setSecondaryCurrency(el.value)
    store.refreshRate().then((res) => { if (res.ok) toast('Rates updated'); render() })
    return
  }
  if (el && el.dataset && el.dataset.rate) {
    const value = Number(el.value)
    if (!el.value || !Number.isFinite(value) || value <= 0) { toast('Enter a rate above zero'); render(); return }
    store.setRate(el.dataset.rate, value)
    toast('Rate saved')
    render()
    return
  }
  if (el && el.matches && el.matches('select[data-debt-direction]')) {
    syncDebtTypeFields(el.value)
    return
  }
  if (el && el.matches && el.matches('select[data-debt-parent]')) {
    updateDebtAmountLimit()
    return
  }
  if (el && el.matches && el.matches('select[data-repeat]')) {
    syncRepeatPanels(el.value)
    // Picking "Every week" with nothing ticked yet: tick the start date's own
    // weekday so a weekly series is never created with an empty day set.
    if (el.value === 'weekly') {
      const boxes = Array.from(document.querySelectorAll('input[name="weekDay"]'))
      if (boxes.length && !boxes.some((b) => b.checked)) {
        const dateInput = document.querySelector('input[name="date"]')
        const raw = dateInput && dateInput.value ? dateInput.value : store.todayISO()
        const dow = new Date(`${raw}T00:00:00`).getDay()
        boxes.forEach((b) => { b.checked = Number(b.value) === dow })
      }
    }
    return
  }
  if (el && el.id === 'backup-input') {
    // Handled by openFilePicker()'s own listener on the input.
    return
  }
})

// ---------- file pickers ----------
// Opening a file picker sends the page into the background, and the
// visibilitychange re-render below rebuilds #app the moment we come back —
// before the input's change event has had a chance to reach a document-level
// listener. The event then fires on a detached element and is lost in silence,
// which is why "Restore backup" used to do nothing at all. Binding the handler
// straight onto the input makes it survive any re-render, and the flag holds
// that one visibility re-render back until the chosen file has arrived.
let filePickerOpen = false
let pendingPickerCleanup = null

function openFilePicker(inputId, onFile) {
  const input = document.getElementById(inputId)
  if (!input) { toast('Reopen this section and try again'); return }
  if (pendingPickerCleanup) pendingPickerCleanup()
  filePickerOpen = true
  const onChange = () => {
    const file = input.files && input.files[0]
    cleanup()
    input.value = ''
    if (file) onFile(file)
  }
  // Not every browser fires "cancel"; when it does, the next visibility
  // return clears the flag instead, so a cancelled picker can never wedge it.
  const onCancel = () => cleanup()
  function cleanup() {
    input.removeEventListener('change', onChange)
    input.removeEventListener('cancel', onCancel)
    if (pendingPickerCleanup === cleanup) pendingPickerCleanup = null
    filePickerOpen = false
  }
  pendingPickerCleanup = cleanup
  input.addEventListener('change', onChange)
  input.addEventListener('cancel', onCancel)
  input.click()
}

function importBackupFile(file) {
  // An empty file is the classic symptom of an object URL revoked too early
  // during export — say so plainly instead of reporting bad JSON.
  if (!file.size) { toast('That backup file is empty — export again'); render(); return }
  const reader = new FileReader()
  reader.onload = () => {
    try {
      // A byte-order mark left by another app would break JSON.parse.
      const raw = String(reader.result || '')
      const text = (raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw).trim()
      const ok = store.importBackup(JSON.parse(text))
      toast(ok ? 'Backup restored' : 'That file is not a Cash Flow backup')
    } catch {
      toast('That file is not valid JSON')
    }
    render()
  }
  reader.onerror = () => toast("Couldn't read that file")
  reader.readAsText(file)
}

function downloadBackup(filename) {
  const blob = new Blob([store.exportBackup()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  // Safari and iOS ignore the click on an anchor that was never attached.
  document.body.appendChild(a)
  a.click()
  // Revoking straight away (or after a couple of seconds) is what left some
  // phones with a 0-byte file: the download is still reading the blob.
  setTimeout(() => {
    URL.revokeObjectURL(url)
    if (a.parentNode) a.parentNode.removeChild(a)
  }, 30000)
}

async function pickBackupLocation() {
  const filename = `personal-cash-flow-backup-${store.todayISO()}.json`
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: 'Cash Flow backup (JSON)', accept: { 'application/json': ['.json'] } }]
      })
      const writable = await handle.createWritable()
      await writable.write(new Blob([store.exportBackup()], { type: 'application/json' }))
      await writable.close()
      toast('Backup exported')
      return
    } catch (err) {
      if (err && err.name === 'AbortError') return
      // Anything else (permission denied, unsupported) falls through to the
      // plain download rather than dying silently.
    }
  }
  try {
    downloadBackup(filename)
    toast('Backup exported')
  } catch (err) {
    toast('Export failed — ' + ((err && err.message) || 'try again'))
  }
}

// Daily reminder to record transactions. While the app is open its timer fires
// the notification at the chosen time and reschedules for the next day.
function scheduleReminder() {
  try {
    if (!('Notification' in window)) return
    const s = store.getSettings()
    if (!s.reminderEnabled) return
    if (Notification.permission !== 'granted') return
    const [h, m] = String(s.reminderTime || '20:00').split(':').map(Number)
    const now = new Date()
    const target = new Date()
    target.setHours(h, m, 0, 0)
    if (target <= now) target.setDate(target.getDate() + 1)
    const delay = target.getTime() - now.getTime()
    if (window.__pcfReminder) clearTimeout(window.__pcfReminder)
    window.__pcfReminder = setTimeout(() => {
      try { new Notification('Personal Cash Flow', { body: 'Time to record today\'s transactions.', icon: './icon.svg' }) } catch {}
      scheduleReminder()
    }, delay)
  } catch { /* reminders are best-effort */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  // Returning from a file picker: the listener bound to the input itself
  // (openFilePicker) still has to receive the chosen file, and it is the one
  // that re-renders afterwards. Rebuilding #app here would detach that input
  // and the file would be lost without a single message.
  const pendingFile = filePickerOpen
  filePickerOpen = false
  if (modal || pendingFile) return
  store.ensureRecurring()
  render()
})

// ---------- count-up animation on total numbers ----------
// Total figures render through moneyPreview(): the final value is already in
// the markup, and this plays the UI-gallery count-up when a total first
// appears on screen — or counts from its previous number up (or down) to the
// new one after a change. counterTotals remembers the last animated value per
// key, so the frequent re-renders (every tap re-runs render()) don't replay
// the animation for unchanged totals.
const counterTotals = new Map()
const COUNTER_REDUCE = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
let counterIo = null

function renderCounter(el, value) {
  const major = el.querySelector('.major')
  const decimal = el.querySelector('.decimal')
  const abs = Math.abs(Number(value) || 0)
  if (major) major.textContent = Math.floor(abs).toLocaleString()
  if (decimal) decimal.textContent = '.' + abs.toFixed(2).slice(-2)
}

function animateCounter(el) {
  const key = el.dataset.countKey
  const to = Number(el.dataset.countup) || 0
  const from = Number(el.dataset.from ?? 0) || 0
  counterTotals.set(key, to)
  if (COUNTER_REDUCE || from === to) { renderCounter(el, to); return }
  el.classList.add('counting')
  const duration = 1100
  const start = performance.now()
  function frame(now) {
    const p = Math.min((now - start) / duration, 1)
    const eased = 1 - Math.pow(1 - p, 3) // easeOutCubic, like the UI gallery
    renderCounter(el, from + (to - from) * eased)
    if (p < 1) requestAnimationFrame(frame)
    else {
      el.classList.remove('counting')
      el.classList.add('counted')
      renderCounter(el, to)
    }
  }
  requestAnimationFrame(frame)
}

function mountCounters() {
  if (!app) return
  const els = app.querySelectorAll('[data-countup]')
  if (!els.length) return
  if (COUNTER_REDUCE || !('IntersectionObserver' in window)) {
    els.forEach((el) => counterTotals.set(el.dataset.countKey, Number(el.dataset.countup) || 0))
    return
  }
  if (!counterIo) {
    counterIo = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          counterIo.unobserve(entry.target)
          animateCounter(entry.target)
        }
      })
    }, { threshold: 0.4 })
  }
  els.forEach((el) => {
    if (counterTotals.get(el.dataset.countKey) === (Number(el.dataset.countup) || 0)) return
    counterIo.observe(el)
  })
}

// ---------- boot ----------

// Tell the owner when a write did not reach the device instead of losing it
// silently. A toast is the only place this can surface.
store.onSaveError(() => {
  toast('Could not save — device storage is full or unavailable')
})

// Flush on the way out. A write started during pagehide is best-effort, but it
// is still better than dropping the last change.
window.addEventListener('pagehide', () => { store.flushNow() })
document.addEventListener('visibilitychange', () => {
  if (document.hidden) store.flushNow()
})

// Show the loading shell immediately so the boot watchdog never mistakes a
// slow first-time migration for a crash.
render()

async function boot() {
  try {
    await store.init()
  } catch {
    // init() falls back internally; this is a last resort.
  }
  appReady = true
  if (store.loadFailed()) toast('Could not read the saved data — opened the backup copy instead')
  applyTheme()
  render()
  scheduleReminder()

  // Rates are refreshed after the first paint so a slow network never blocks
  // the app from opening.
  const stamp = store.rateUpdatedAt()
  const stale = !stamp || Date.now() - new Date(stamp).getTime() > 12 * 60 * 60 * 1000
  if (stale) store.refreshRate().then((res) => { if (res.ok) render() })
}

window.addEventListener('pcf:synced', () => { if (appReady && !modal) { render() } })
boot()

let swReg = null
// Set once an update has reloaded the page, so the safety-net timer below does
// not trigger a second reload.
let updateReloaded = false

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // updateViaCache: 'none' keeps the worker script itself out of the HTTP
    // cache, so an update check on a host that caches .js for a long time still
    // sees the new release instead of the stale copy.
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      swReg = reg
      if (reg.waiting) toast('Update ready — tap Check for update in Settings')
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing
        if (!worker) return
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            toast('Update available — tap Check for update in Settings')
          }
        })
      })
    }).catch(() => {})

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updateReloaded) return
      updateReloaded = true
      // A new worker took over: reload so the page runs the new files.
      window.location.reload()
    })
  })
}

// Register on demand so the button still works when the load-time registration
// has not resolved yet (or failed). updateViaCache: 'none' keeps the worker
// script out of the HTTP cache, so a host that caches .js for a long time still
// hands the update check the new release.
// The deadline matters: register() fetches sw.js, and a server that accepts
// connections but never answers leaves that promise pending forever — without
// a limit the button then never reports anything at all.
function ensureRegistration(timeout = 6000) {
  if (swReg) return Promise.resolve(swReg)
  const pending = navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
  // Keep the eventual answer for later even if this call gives up waiting.
  pending.then((reg) => { if (reg && !swReg) swReg = reg }, () => {})
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('registration timed out')), timeout)
    pending.then(
      (reg) => { clearTimeout(timer); if (reg) swReg = reg; resolve(swReg) },
      (err) => { clearTimeout(timer); reject(err) }
    )
  })
}

// The version constant baked into a copy of sw.js.
function swVersionOf(text) {
  const m = String(text || '').match(/VERSION\s*=\s*['"]([^'"]+)['"]/)
  return m ? m[1] : ''
}

// sw.js straight from the server, bypassing the HTTP cache. The worker itself
// never caches sw.js, so this reaches the network. Bounded, because this runs
// after the browser's own check and an unanswered request would otherwise leave
// the button with nothing to report — ever.
function fetchSwScript(timeout = 4000) {
  const canAbort = typeof AbortController === 'function'
  const controller = canAbort ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeout) : null
  return fetch('./sw.js', controller ? { cache: 'reload', signal: controller.signal } : { cache: 'reload' })
    .then((res) => (res && res.ok ? res.text() : ''))
    .catch(() => '')
    .then((text) => {
      if (timer) clearTimeout(timer)
      return text
    })
}

// The version of the worker that is actually running this page. Answered over a
// MessageChannel, so a worker too old to know the message simply times out.
function runningSwVersion(timeout = 1500) {
  const target = navigator.serviceWorker.controller || (swReg && swReg.active)
  if (!target) return Promise.resolve('')
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    let done = false
    const finish = (value) => { if (done) return; done = true; resolve(value) }
    channel.port1.onmessage = (event) => {
      const data = event.data || {}
      finish(data.type === 'VERSION' ? String(data.version || '') : '')
    }
    setTimeout(() => finish(''), timeout)
    try { target.postMessage({ type: 'GET_VERSION' }, [channel.port2]) } catch { finish('') }
  })
}

// Ask the browser to re-check the worker script and resolve only when the answer
// is unambiguous:
//   'ready'    — a new or already-installed worker can take over
//   'uptodate' — the browser checked and found nothing new
//   'failed'   — the check errored, or the new worker went redundant
//   'none'     — there is no registration to check
// registration.update()'s own promise settles the moment the *check* finishes,
// often a beat before `registration.installing` is populated — trusting that
// alone is what used to flash "App is up to date" the instant a real update
// appeared.
function checkForUpdate() {
  const reg = swReg
  if (!reg) return Promise.resolve('none')
  return new Promise((resolve) => {
    let settled = false
    let safety = 0
    let grace = 0
    const finish = (state) => {
      if (settled) return
      settled = true
      reg.removeEventListener('updatefound', onFound)
      clearTimeout(safety)
      clearTimeout(grace)
      resolve(state)
    }
    const onFound = () => {
      const worker = reg.installing || reg.waiting
      if (!worker) { finish('ready'); return }
      if (worker.state === 'installed' || worker.state === 'activated') { finish('ready'); return }
      if (worker.state === 'redundant') { finish('failed'); return }
      whenWorkerInstalled(worker, () => finish('ready'), () => finish('failed'))
    }
    // A worker left waiting by an earlier visit needs no further check.
    if (reg.waiting) { finish('ready'); return }
    reg.addEventListener('updatefound', onFound)
    safety = setTimeout(() => finish(reg.waiting ? 'ready' : 'uptodate'), 8000)
    Promise.resolve()
      .then(() => reg.update())
      .then(() => {
        if (reg.installing || reg.waiting) { onFound(); return }
        // Give the browser a beat to populate `installing` after update().
        grace = setTimeout(() => {
          if (!settled && !reg.installing && !reg.waiting) finish('uptodate')
        }, 800)
      })
      .catch(() => finish('failed'))
  })
}

// Last resort: the update path is stuck, so drop the registration and every
// cache we own, then reload onto whatever the server serves.
async function forceRefresh() {
  try { if (swReg) await swReg.unregister() } catch {}
  try {
    const keys = await caches.keys()
    await Promise.all(keys.filter((k) => k.startsWith('pcf-')).map((k) => caches.delete(k)))
  } catch {}
  window.location.reload()
}

// Resolve once a worker finishes installing (or fails). The update check can
// find a new worker that is still downloading the app files, and reporting
// "up to date" at that point is what made updates look broken.
function whenWorkerInstalled(worker, done, onFail) {
  if (!worker) { done(); return }
  if (worker.state === 'installed' || worker.state === 'activated') { done(); return }
  let settled = false
  const onChange = () => {
    if (settled) return
    if (worker.state === 'installed' || worker.state === 'activated') {
      settled = true
      worker.removeEventListener('statechange', onChange)
      done()
    } else if (worker.state === 'redundant') {
      settled = true
      worker.removeEventListener('statechange', onChange)
      if (onFail) onFail()
    }
  }
  worker.addEventListener('statechange', onChange)
}

// Export a safety backup, then let the fresh service worker take over. Once it
// activates it claims the page, and that reloads the app onto the new files.
function applyUpdate(worker) {
  try {
    downloadBackup(`personal-cash-flow-autobackup-${store.todayISO()}.json`)
    toast('Backup exported before update')
  } catch {}
  let asked = false
  const activate = () => {
    if (asked) return
    asked = true
    try { worker.postMessage({ type: 'SKIP_WAITING' }) } catch {}
  }
  // skipWaiting() is accepted while the worker installs, so a worker that has
  // only just been found can still be nudged straight away — one that is still
  // downloading gets the nudge once it settles.
  if (worker.state === 'installing') {
    whenWorkerInstalled(worker, activate, () => toast('Update failed — nothing changed'))
  } else {
    activate()
  }
  // Safety net: if the new worker never claims this page, reload anyway — by
  // then it is active and serves the fresh files.
  setTimeout(() => {
    if (!updateReloaded) window.location.reload()
  }, 3000)
}

const bootError = document.getElementById('boot-error')
if (bootError && app && app.hasChildNodes()) bootError.hidden = true
