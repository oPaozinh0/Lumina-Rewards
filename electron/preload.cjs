'use strict'

const { contextBridge, ipcRenderer } = require('electron')

function subscribe(channel, callback) {
    if (typeof callback !== 'function') return () => {}
    const listener = (_event, payload) => callback(payload)
    ipcRenderer.on(channel, listener)
    return () => ipcRenderer.removeListener(channel, listener)
}

contextBridge.exposeInMainWorld('desktopApp', {
    isElectron: true,
    platform: process.platform,

    getAppInfo: () => ipcRenderer.invoke('desktop:get-app-info'),
    getApiToken: () => ipcRenderer.invoke('desktop:get-api-token'),

    minimize: () => ipcRenderer.invoke('desktop:window-minimize'),
    toggleMaximize: () => ipcRenderer.invoke('desktop:window-toggle-maximize'),
    close: () => ipcRenderer.invoke('desktop:window-close'),
    quit: () => ipcRenderer.invoke('desktop:quit'),
    hideToTray: () => ipcRenderer.invoke('desktop:window-hide-to-tray'),
    isMaximized: () => ipcRenderer.invoke('desktop:window-is-maximized'),
    onMaximizedChange: callback => subscribe('desktop:maximized', callback),
    onNavigateTab: callback => subscribe('desktop:navigate-tab', callback),

    openDataFolder: () => ipcRenderer.invoke('desktop:open-data-folder'),
    openExternal: url => ipcRenderer.invoke('desktop:open-external', url),

    getDesktopSettings: () => ipcRenderer.invoke('desktop:settings-get'),
    saveDesktopSettings: patch => ipcRenderer.invoke('desktop:settings-save', patch),
    getScheduleState: () => ipcRenderer.invoke('desktop:schedule-get'),
    onScheduleState: callback => subscribe('desktop:schedule-state', callback),
    sendTestNotification: () => ipcRenderer.invoke('desktop:notify-test'),

    exportBackup: password => ipcRenderer.invoke('desktop:backup-export', { password }),
    importBackup: password => ipcRenderer.invoke('desktop:backup-import', { password }),
    importFromFolder: () => ipcRenderer.invoke('desktop:backup-import-folder'),
    onDataRestored: callback => subscribe('desktop:data-restored', callback),

    getUpdateState: () => ipcRenderer.invoke('desktop:update-get-state'),
    checkForUpdates: () => ipcRenderer.invoke('desktop:update-check'),
    downloadUpdate: () => ipcRenderer.invoke('desktop:update-download'),
    installUpdate: () => ipcRenderer.invoke('desktop:update-install'),
    onUpdateStatus: callback => subscribe('desktop:update-status', callback),

    getBrowserStatus: () => ipcRenderer.invoke('desktop:browser-status'),
    installBrowser: () => ipcRenderer.invoke('desktop:browser-install'),
    onBrowserSetup: callback => subscribe('desktop:browser-setup', callback)
})
