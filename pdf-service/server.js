// Dushow : mini-service PDF pour Speckle.
//   GET/HEAD /pdf/<projectId>/<modelId>.pdf  -> sert le PDF
//   PUT      /pdf/<projectId>/<modelId>.pdf  -> enregistre le PDF (propriétaire/contributeur du projet uniquement)
// Aucune dépendance : Node 18+ suffit.
const http = require('http')
const fs = require('fs')
const path = require('path')

const PORT = Number(process.env.PORT || 8080)
const DATA_DIR = process.env.DATA_DIR || '/data'
const SPECKLE_URL = (process.env.SPECKLE_URL || 'http://speckle-server:3000').replace(/\/$/, '')
const MAX_BYTES = Number(process.env.MAX_MB || 200) * 1024 * 1024
const ID_RE = /^[A-Za-z0-9_-]{4,64}$/
const ROUTE_RE = /^\/pdf\/([^/]+)\/([^/]+)\.pdf$/

const send = (res, code, msg) => {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end(msg)
}

// Vérifie auprès de Speckle que le jeton donne un droit d'écriture sur le projet.
async function canWrite(token, projectId) {
  try {
    const r = await fetch(`${SPECKLE_URL}/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        query: 'query($id:String!){ project(id:$id){ id role } }',
        variables: { id: projectId }
      })
    })
    const j = await r.json()
    const role = j?.data?.project?.role || ''
    return /owner|contributor/.test(role)
  } catch (e) {
    console.error('Vérification Speckle impossible :', e.message)
    return false
  }
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const m = ROUTE_RE.exec(decodeURIComponent(url.pathname))
    if (!m || !ID_RE.test(m[1]) || !ID_RE.test(m[2])) return send(res, 404, 'Not found')
    const [, projectId, modelId] = m
    const file = path.join(DATA_DIR, projectId, `${modelId}.pdf`)

    if (req.method === 'GET' || req.method === 'HEAD') {
      fs.stat(file, (err, st) => {
        if (err || !st.isFile()) return send(res, 404, 'Not found')
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': st.size,
          'Cache-Control': 'no-cache'
        })
        if (req.method === 'HEAD') return res.end()
        fs.createReadStream(file).pipe(res)
      })
      return
    }

    if (req.method === 'PUT') {
      const auth = req.headers.authorization || ''
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
      if (!token) return send(res, 401, 'Connexion requise')
      if (!(await canWrite(token, projectId))) return send(res, 403, 'Droits insuffisants sur ce projet')

      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 })
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
      const out = fs.createWriteStream(tmp, { mode: 0o644 })
      let size = 0
      let head = Buffer.alloc(0)
      let aborted = false
      const fail = (code, msg) => {
        if (aborted) return
        aborted = true
        out.destroy()
        fs.unlink(tmp, () => {})
        send(res, code, msg)
      }
      req.on('data', (chunk) => {
        if (aborted) return
        size += chunk.length
        if (head.length < 5) head = Buffer.concat([head, chunk]).subarray(0, 5)
        if (size > MAX_BYTES) return fail(413, 'Fichier trop volumineux')
        if (head.length >= 5 && head.toString('latin1') !== '%PDF-') return fail(415, "Ce n'est pas un PDF")
        out.write(chunk)
      })
      req.on('end', () => {
        if (aborted) return
        if (size === 0 || head.toString('latin1') !== '%PDF-') return fail(415, "Ce n'est pas un PDF")
        out.end(() => {
          fs.rename(tmp, file, (err) => {
            if (err) return fail(500, 'Écriture impossible')
            console.log(`PDF enregistré : ${projectId}/${modelId}.pdf (${size} octets)`)
            send(res, 200, 'OK')
          })
        })
      })
      req.on('error', () => fail(400, 'Envoi interrompu'))
      return
    }

    res.setHeader('Allow', 'GET, HEAD, PUT')
    send(res, 405, 'Method not allowed')
  })
  .listen(PORT, () => console.log(`pdf-service sur le port ${PORT}, données dans ${DATA_DIR}`))
