// Personal Cash Flow — attachment compression.
//
// Images are re-encoded in app.js (canvas). PDFs need a real renderer, so this
// module loads pdf.js on demand (vendored under ./vendor/pdfjs, never a CDN —
// the app must work offline) and turns each page into a JPEG. Those pages are
// then written into a fresh PDF with a tiny built-in writer, so the attachment
// stays a single PDF and the existing viewer keeps working.
//
// Compression is best-effort: if anything fails, or the rebuilt file is not
// meaningfully smaller, the caller keeps the original.

import { dataUrlToBlob } from './storage.js'

const PDF_SCRIPT = './vendor/pdfjs/pdf.min.js'
const PDF_WORKER = './vendor/pdfjs/pdf.worker.min.js'

let pdfjsPromise = null

function loadPdfJs() {
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER
    return Promise.resolve(window.pdfjsLib)
  }
  if (pdfjsPromise) return pdfjsPromise
  pdfjsPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = PDF_SCRIPT
    script.async = true
    script.onload = () => {
      const lib = window.pdfjsLib
      if (!lib) {
        reject(new Error('Could not load the PDF engine'))
        return
      }
      lib.GlobalWorkerOptions.workerSrc = PDF_WORKER
      resolve(lib)
    }
    script.onerror = () => reject(new Error('Could not load the PDF engine'))
    document.head.appendChild(script)
  }).catch((err) => {
    pdfjsPromise = null
    throw err
  })
  return pdfjsPromise
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    if (canvas.toBlob) {
      canvas.toBlob((blob) => resolve(blob), type, quality)
      return
    }
    resolve(dataUrlToBlob(canvas.toDataURL(type, quality)))
  })
}

// ---------- minimal PDF writer ----------
//
// A PDF is a header, a list of numbered objects, a cross-reference table with
// each object's byte offset, and a trailer. JPEG data can be embedded as-is
// with the DCTDecode filter, so no re-encoding is needed here.

function buildPdf(pages) {
  const chunks = []
  let length = 0
  const offsets = []
  const encoder = new TextEncoder()

  const push = (data) => {
    const bytes = typeof data === 'string' ? encoder.encode(data) : data
    chunks.push(bytes)
    length += bytes.length
  }
  const startObj = (num) => {
    offsets[num] = length
    push(`${num} 0 obj\n`)
  }
  const endObj = () => push('\nendobj\n')

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')

  const count = pages.length
  // 1 = catalog, 2 = pages, then three objects per page (page, contents, image).
  const pageObj = (i) => 3 + i * 3
  const contentObj = (i) => 4 + i * 3
  const imageObj = (i) => 5 + i * 3
  const total = 2 + count * 3

  startObj(1)
  push('<< /Type /Catalog /Pages 2 0 R >>')
  endObj()

  startObj(2)
  push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] /Count ${count} >>`)
  endObj()

  pages.forEach((page, i) => {
    // MediaBox is in points; the image is drawn to fill the page. 150 DPI keeps
    // the page the same physical size as the scan it came from.
    const w = Math.max(1, Math.round((page.width * 72) / 150))
    const h = Math.max(1, Math.round((page.height * 72) / 150))

    startObj(pageObj(i))
    push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im${i} ${imageObj(i)} 0 R >> >> /Contents ${contentObj(i)} 0 R >>`)
    endObj()

    const content = encoder.encode(`q ${w} 0 0 ${h} 0 0 cm /Im${i} Do Q`)
    startObj(contentObj(i))
    push(`<< /Length ${content.length} >>\nstream\n`)
    push(content)
    push('\nendstream')
    endObj()

    startObj(imageObj(i))
    push(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`)
    push(page.jpeg)
    push('\nendstream')
    endObj()
  })

  const xrefStart = length
  push(`xref\n0 ${total + 1}\n`)
  push('0000000000 65535 f \n')
  for (let i = 1; i <= total; i += 1) {
    push(`${String(offsets[i] || 0).padStart(10, '0')} 00000 n \n`)
  }
  push(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`)

  const out = new Uint8Array(length)
  let at = 0
  chunks.forEach((chunk) => {
    out.set(chunk, at)
    at += chunk.length
  })
  return out
}

// ---------- PDF compression ----------

// Returns { bytes, mime, name, pages } when the rebuilt PDF is at least
// `minSaving` smaller than the original, or null to keep the original.
export async function compressPdfFile(file, options = {}) {
  if (!file || file.type !== 'application/pdf') return null
  const maxPages = options.maxPages || 10
  const dpi = options.dpi || 150
  const quality = options.quality || 0.75
  const minSaving = options.minSaving == null ? 0.2 : options.minSaving

  const lib = await loadPdfJs()
  const source = new Uint8Array(await file.arrayBuffer())
  const doc = await lib.getDocument({
    data: source,
    // Everything needed to render is embedded in the PDF, so no cmap or font
    // files are fetched from a CDN.
    isEvalSupported: false
  }).promise

  try {
    // Never truncate a document: if it has more pages than we are willing to
    // render, leave it untouched instead of silently dropping pages.
    if (doc.numPages > maxPages) return null

    const pages = []
    for (let index = 1; index <= doc.numPages; index += 1) {
      const page = await doc.getPage(index)
      const viewport = page.getViewport({ scale: dpi / 72 })
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      // JPEG has no transparency; a white base stops blank pages turning black.
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvasContext: ctx, viewport }).promise
      const blob = await canvasToBlob(canvas, 'image/jpeg', quality)
      if (!blob) return null
      pages.push({
        jpeg: new Uint8Array(await blob.arrayBuffer()),
        width: canvas.width,
        height: canvas.height
      })
      page.cleanup()
    }

    if (!pages.length) return null
    const bytes = buildPdf(pages)
    // Keep the original when the rebuild is not clearly better: a text PDF
    // rasterised to images can easily grow.
    if (!bytes.length || bytes.length >= file.size * (1 - minSaving)) return null
    return { bytes, mime: 'application/pdf', name: file.name, pages: pages.length }
  } finally {
    try { await doc.destroy() } catch { /* already gone */ }
  }
}
