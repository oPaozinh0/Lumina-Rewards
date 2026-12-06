import fs from 'node:fs'
import path from 'node:path'
import { sendJson } from '../http.js'

const UI_FILES = {
    '/ui': { file: 'index.html', contentType: 'text/html; charset=utf-8' },
    '/ui/index.html': { file: 'index.html', contentType: 'text/html; charset=utf-8' },
    '/ui/styles.css': { file: 'styles.css', contentType: 'text/css; charset=utf-8' },
    '/ui/i18n.js': { file: 'i18n.js', contentType: 'application/javascript; charset=utf-8' },
    '/ui/app.js': { file: 'app.js', contentType: 'application/javascript; charset=utf-8' },
    '/ui/locales/pt-BR.json': {
        file: path.join('locales', 'pt-BR.json'),
        contentType: 'application/json; charset=utf-8'
    },
    '/ui/locales/en.json': { file: path.join('locales', 'en.json'), contentType: 'application/json; charset=utf-8' },
    '/ui/locales/es.json': { file: path.join('locales', 'es.json'), contentType: 'application/json; charset=utf-8' }
}

function resolveUiDir(projectRoot) {
    const distUi = path.join(projectRoot, 'dist', 'ui')
    if (fs.existsSync(path.join(distUi, 'index.html'))) return distUi
    return path.join(projectRoot, 'src', 'ui')
}

export function createUiRoutes({ projectRoot }) {
    return (req, res, _url, method, pathname) => {
        if (method !== 'GET' && method !== 'HEAD') {
            return sendJson(res, 405, { error: 'Method not allowed' })
        }

        const entry = UI_FILES[pathname]
        if (!entry) return sendJson(res, 404, { error: 'UI asset not found', path: pathname })

        const uiDir = resolveUiDir(projectRoot)
        const filePath = path.join(uiDir, entry.file)
        if (!fs.existsSync(filePath)) {
            return sendJson(res, 503, { error: 'UI assets are not built. Run npm run build first.' })
        }

        const content = fs.readFileSync(filePath)
        res.writeHead(200, {
            'Content-Type': entry.contentType,
            'Content-Length': content.length,
            'Cache-Control': 'no-cache'
        })
        if (method === 'HEAD') res.end()
        else res.end(content)
    }
}
