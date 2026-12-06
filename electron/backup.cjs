'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const BACKUP_FORMAT = 'lumina-backup'
const BACKUP_VERSION = 1
const BACKUP_ITEMS = [
    { key: 'env', relativePath: '.env' },
    { key: 'config', relativePath: 'config.json' },
    { key: 'sessionsDb', relativePath: path.join('sessions', 'sessions.db') },
    { key: 'runHistory', relativePath: path.join('config', 'run-history.json') },
    { key: 'desktopSettings', relativePath: 'desktop-settings.json' }
]

function checkpointSessionsDb(dbPath, appRoot) {
    if (!fs.existsSync(dbPath)) return
    try {
        const sessionDb = require(path.join(appRoot, 'scripts', 'lib', 'sessionDatabase.cjs'))
        const db = sessionDb.openSessionDb(dbPath)
        sessionDb.closeSessionDb(db, { checkpoint: true })
    } catch {
        // Proceed with raw file copy if database is busy or unavailable
    }
}

function collectFilesFromDir(sourceDir, appRoot, keys = null) {
    const files = {}
    for (const item of BACKUP_ITEMS) {
        if (keys && !keys.includes(item.key)) continue
        const fullPath = path.join(sourceDir, item.relativePath)
        if (!fs.existsSync(fullPath)) continue
        if (item.key === 'sessionsDb') {
            checkpointSessionsDb(fullPath, appRoot)
        }
        const stat = fs.statSync(fullPath)
        if (!stat.isFile()) continue
        files[item.key] = {
            relativePath: item.relativePath.replace(/\\/g, '/'),
            size: stat.size,
            dataBase64: fs.readFileSync(fullPath).toString('base64')
        }
    }
    return files
}

const FALLBACK_MESSAGES = {
    'electron.backupMinPass': 'Informe uma senha com pelo menos 4 caracteres para proteger o backup.',
    'electron.backupNeedPass': 'Informe a senha do backup.',
    'electron.backupInvalidFile': 'Arquivo de backup inválido ou corrompido.',
    'electron.backupUnknownFormat': 'Formato de backup não reconhecido pelo Lumina.',
    'electron.backupUnsupportedCipher': 'Algoritmo de criptografia não suportado neste backup.',
    'electron.backupInvalidInner': 'Estrutura interna do backup inválida.',
    'electron.backupWrongPass': 'Senha incorreta ou arquivo de backup alterado/corrompido.',
    'electron.backupNoFiles': 'Nenhum arquivo de dados encontrado para exportar ainda.',
    'electron.backupEmptyRestored': 'O backup não contém arquivos válidos do Lumina.',
    'electron.backupSameFolder': 'A pasta selecionada já é a pasta de dados ativa do Lumina.',
    'electron.backupFolderEmpty':
        'Nenhum arquivo do Microsoft Rewards (.env, config.json, sessions/sessions.db ou config/run-history.json) encontrado nessa pasta.'
}

function msg(t, key) {
    return typeof t === 'function' ? t(key) : FALLBACK_MESSAGES[key] || key
}

function encryptBackupPayload(payload, password, t) {
    if (typeof password !== 'string' || password.length < 4) {
        throw new Error(msg(t, 'electron.backupMinPass'))
    }
    const salt = crypto.randomBytes(32)
    const iv = crypto.randomBytes(12)
    const key = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 })
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
    const plaintext = Buffer.from(JSON.stringify(payload), 'utf8')
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
    const tag = cipher.getAuthTag()

    const envelope = {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        kdf: 'scrypt',
        cipher: 'aes-256-gcm',
        salt: salt.toString('base64'),
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        ciphertext: encrypted.toString('base64')
    }
    return Buffer.from(JSON.stringify(envelope, null, 2) + '\n', 'utf8')
}

function decryptBackupPayload(rawBuffer, password, t) {
    if (typeof password !== 'string' || !password.length) {
        throw new Error(msg(t, 'electron.backupNeedPass'))
    }
    let envelope
    try {
        envelope = JSON.parse(rawBuffer.toString('utf8'))
    } catch {
        throw new Error(msg(t, 'electron.backupInvalidFile'))
    }
    if (!envelope || envelope.format !== BACKUP_FORMAT || envelope.version !== BACKUP_VERSION) {
        throw new Error(msg(t, 'electron.backupUnknownFormat'))
    }
    if (envelope.cipher !== 'aes-256-gcm' || envelope.kdf !== 'scrypt') {
        throw new Error(msg(t, 'electron.backupUnsupportedCipher'))
    }
    try {
        const salt = Buffer.from(envelope.salt, 'base64')
        const iv = Buffer.from(envelope.iv, 'base64')
        const tag = Buffer.from(envelope.tag, 'base64')
        const ciphertext = Buffer.from(envelope.ciphertext, 'base64')
        const key = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 })
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
        decipher.setAuthTag(tag)
        const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
        const payload = JSON.parse(plaintext.toString('utf8'))
        if (!payload || typeof payload !== 'object' || !payload.files || typeof payload.files !== 'object') {
            throw new Error('__INVALID_INNER__')
        }
        return payload
    } catch (error) {
        if (error instanceof Error && error.message === '__INVALID_INNER__') {
            throw new Error(msg(t, 'electron.backupInvalidInner'))
        }
        throw new Error(msg(t, 'electron.backupWrongPass'))
    }
}

function snapshotExistingData(dataDir) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const snapshotDir = path.join(dataDir, 'backups', `pre-restore-${stamp}`)
    let copied = 0
    for (const item of BACKUP_ITEMS) {
        const src = path.join(dataDir, item.relativePath)
        if (!fs.existsSync(src)) continue
        const dest = path.join(snapshotDir, item.relativePath)
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.copyFileSync(src, dest)
        copied++
    }
    return copied > 0 ? snapshotDir : null
}

function writeFileAtomicBytes(targetPath, buffer) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    const tmp = `${targetPath}.${process.pid}.${crypto.randomUUID()}.tmp`
    try {
        fs.writeFileSync(tmp, buffer, { mode: 0o600 })
        fs.renameSync(tmp, targetPath)
    } finally {
        fs.rmSync(tmp, { force: true })
    }
}

function restoreFilesToDataDir(dataDir, filesMap) {
    const snapshotDir = snapshotExistingData(dataDir)
    const restored = []

    for (const item of BACKUP_ITEMS) {
        const entry = filesMap[item.key]
        if (!entry || typeof entry.dataBase64 !== 'string') continue
        const target = path.join(dataDir, item.relativePath)
        if (item.key === 'sessionsDb') {
            // Remove stale SQLite WAL/SHM sidecar files before replacing sessions.db
            fs.rmSync(`${target}-wal`, { force: true })
            fs.rmSync(`${target}-shm`, { force: true })
        }
        const bytes = Buffer.from(entry.dataBase64, 'base64')
        writeFileAtomicBytes(target, bytes)
        restored.push(item.relativePath.replace(/\\/g, '/'))
    }

    return { restored, snapshotDir }
}

function exportEncryptedBackup({ dataDir, appRoot, appVersion, password, outputPath, t }) {
    const files = collectFilesFromDir(dataDir, appRoot)
    const keys = Object.keys(files)
    if (!keys.length) {
        throw new Error(msg(t, 'electron.backupNoFiles'))
    }
    const payload = {
        exportedAt: new Date().toISOString(),
        appVersion,
        files
    }
    const encryptedBuffer = encryptBackupPayload(payload, password, t)
    writeFileAtomicBytes(outputPath, encryptedBuffer)
    return {
        outputPath,
        fileCount: keys.length,
        files: Object.values(files).map(f => f.relativePath),
        bytes: encryptedBuffer.length
    }
}

function importEncryptedBackup({ dataDir, inputPath, password, t }) {
    const raw = fs.readFileSync(inputPath)
    const payload = decryptBackupPayload(raw, password, t)
    const { restored, snapshotDir } = restoreFilesToDataDir(dataDir, payload.files)
    if (!restored.length) {
        throw new Error(msg(t, 'electron.backupEmptyRestored'))
    }
    return {
        restored,
        snapshotDir,
        exportedAt: payload.exportedAt ?? null,
        appVersion: payload.appVersion ?? null
    }
}

function inspectFolderForImport(folderPath) {
    const found = []
    for (const item of BACKUP_ITEMS) {
        const fullPath = path.join(folderPath, item.relativePath)
        if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
            found.push({
                key: item.key,
                relativePath: item.relativePath.replace(/\\/g, '/'),
                size: fs.statSync(fullPath).size
            })
        }
    }
    return found
}

function importFromLocalFolder({ dataDir, appRoot, folderPath, t }) {
    const resolvedSrc = path.resolve(folderPath)
    const resolvedDest = path.resolve(dataDir)
    if (resolvedSrc.toLowerCase() === resolvedDest.toLowerCase()) {
        throw new Error(msg(t, 'electron.backupSameFolder'))
    }
    const files = collectFilesFromDir(resolvedSrc, appRoot)
    if (!Object.keys(files).length) {
        throw new Error(msg(t, 'electron.backupFolderEmpty'))
    }
    const { restored, snapshotDir } = restoreFilesToDataDir(dataDir, files)
    return { restored, snapshotDir }
}

module.exports = {
    BACKUP_ITEMS,
    encryptBackupPayload,
    decryptBackupPayload,
    exportEncryptedBackup,
    importEncryptedBackup,
    inspectFolderForImport,
    importFromLocalFolder
}
