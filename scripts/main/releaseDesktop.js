import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import projectFiles from '../lib/projectFiles.cjs'
import { parseArgs, findUnknownOptions } from '../lib/args.js'
import logging from '../lib/logging.cjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = projectFiles.getProjectRoot(__dirname)

function printHelp() {
    console.log(`
Microsoft Rewards Desktop Release (local build + GitHub CLI upload)

Usage:
  npm run desktop:release -- [--repo <owner/repo>] [--notes <text>] [--skip-build] [--draft]

Options:
  --repo        GitHub repository in owner/repo format (defaults to package.json build.publish).
  --notes       Release notes markdown string. Defaults to auto-generated summary.
  --skip-build  Skip npm run build / electron-builder and upload existing release/ artifacts.
  --draft       Create release as draft instead of publishing immediately.
  --help        Show this help.

Examples:
  npm run desktop:release
  npm run desktop:release -- --skip-build
  npm run desktop:release -- --notes "Correções de buscas e melhorias na UI"
`)
}

function runStep(cmd, args, { cwd = projectRoot, allowFail = false } = {}) {
    const label = [cmd, ...args].join(' ')
    logging.logMessage('release', 'INFO', `Running: ${label}`)
    const isWinCmd = process.platform === 'win32' && (cmd === 'npm' || cmd === 'npx')
    const result = spawnSync(cmd, args, {
        cwd,
        stdio: 'inherit',
        shell: isWinCmd
    })
    if (result.error) throw result.error
    if (result.status !== 0 && !allowFail) {
        throw new Error(`Command failed with exit code ${result.status}: ${label}`)
    }
    return result.status ?? 0
}

const args = parseArgs(process.argv.slice(2), { boolean: ['help', 'h', 'skip-build', 'draft'] })
if (args.help || args.h) {
    printHelp()
    process.exit(0)
}

const unknown = findUnknownOptions(args, ['repo', 'notes', 'skip-build', 'draft', 'help', 'h'])
if (unknown.length) {
    logging.exitWithUsage(`Unknown option(s): ${unknown.map(v => `--${v}`).join(', ')}`, printHelp, (lvl, ...m) =>
        logging.logMessage('release', lvl, ...m)
    )
}

const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))
const version = pkg.version
const tag = `v${version}`
const publishCfg = Array.isArray(pkg.build?.publish) ? pkg.build.publish[0] : pkg.build?.publish
const defaultRepo = publishCfg?.owner && publishCfg?.repo ? `${publishCfg.owner}/${publishCfg.repo}` : ''
const repo = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : defaultRepo

if (!repo) {
    logging.logMessage('release', 'ERROR', 'Could not determine GitHub repo. Pass --repo owner/repo.')
    process.exit(1)
}

// Verify gh CLI authentication
const authStatus = spawnSync('gh', ['auth', 'status'], { cwd: projectRoot, stdio: 'inherit' })
if (authStatus.status !== 0) {
    logging.logMessage('release', 'ERROR', 'GitHub CLI (gh) is not authenticated. Run `gh auth login` first.')
    process.exit(1)
}

if (!args['skip-build']) {
    runStep('npm', ['run', 'build'])
    runStep('npm', ['run', 'check:api'])
    runStep('npx', ['electron-builder', '--win', 'nsis', '--publish', 'never'])
}

const releaseDir = path.join(projectRoot, 'release')
const productPrefix = String(pkg.build?.productName || 'Lumina').replace(/\s+/g, '-')
const setupFile = path.join(releaseDir, `${productPrefix}-Setup-${version}.exe`)
const blockmapFile = path.join(releaseDir, `${productPrefix}-Setup-${version}.exe.blockmap`)
const latestYml = path.join(releaseDir, 'latest.yml')

for (const file of [setupFile, blockmapFile, latestYml]) {
    if (!fs.existsSync(file)) {
        logging.logMessage('release', 'ERROR', `Expected release artifact missing: ${file}`)
        process.exit(1)
    }
}

const artifacts = [setupFile, blockmapFile, latestYml]
const defaultNotes = [
    `## Lumina ${tag}`,
    '',
    '- **Agendador Automático Nativo** com variação aleatória (jitter humano), catch-up automático se o PC estava desligado, iniciar minimizado com o Windows e proteção contra hibernação durante coletas.',
    '- **Bandeja do Sistema & Taskbar**: minimizar para a bandeja ao fechar, controle rápido de Iniciar/Parar na bandeja e barra de progresso nativa no ícone da Taskbar.',
    '- **Notificações Nativas do Windows + Webhooks**: alertas Toast clicáveis (resumo, erros/intervenção, atualizações, modo silencioso) e painel visual de Discord, Telegram e Ntfy com botão de teste.',
    '- **Analytics, Detalhamento & Meta de Resgate**: gráfico Liquid Glass de 7/30 dias, detalhamento de pontos por fonte ao clicar na conta e barra de meta individual com previsão em dias.',
    '- **Recuperação Inteligente & Backup Criptografado**: botão manual "Reexecutar pendentes", diagnóstico de saúde por conta e exportação/importação protegida por senha (`.lumina`, AES-256-GCM) + migração de pasta local.',
    '',
    '### Instalação',
    `Baixe e execute **\`${productPrefix}-Setup-${version}.exe\`**. Quem já usa o Lumina recebe a atualização automaticamente pela barra superior.`
].join('\n')

const notes = typeof args.notes === 'string' && args.notes.trim() ? args.notes.trim() : defaultNotes
const notesFile = path.join(releaseDir, `release-notes-${version}.md`)
fs.writeFileSync(notesFile, notes + '\n', 'utf8')

// Check if release tag already exists
const existing = spawnSync('gh', ['release', 'view', tag, '--repo', repo], { cwd: projectRoot, stdio: 'ignore' })

try {
    if (existing.status === 0) {
        logging.logMessage('release', 'INFO', `Release ${tag} already exists on ${repo}; uploading updated artifacts…`)
        runStep('gh', ['release', 'upload', tag, ...artifacts, '--repo', repo, '--clobber'])
        runStep('gh', [
            'release',
            'edit',
            tag,
            '--repo',
            repo,
            '--notes-file',
            notesFile,
            ...(args.draft ? [] : ['--latest'])
        ])
    } else {
        logging.logMessage('release', 'INFO', `Creating GitHub Release ${tag} on ${repo}…`)
        const createArgs = [
            'release',
            'create',
            tag,
            ...artifacts,
            '--repo',
            repo,
            '--title',
            `Lumina ${tag}`,
            '--notes-file',
            notesFile,
            ...(args.draft ? ['--draft'] : ['--latest'])
        ]
        runStep('gh', createArgs)
    }
} finally {
    fs.rmSync(notesFile, { force: true })
}

logging.logMessage(
    'release',
    'INFO',
    `Release ${tag} published cleanly to https://github.com/${repo}/releases/tag/${tag}`
)
