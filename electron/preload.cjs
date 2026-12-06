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
    hideToTray: () => ipcRenderer.invoke('desktop:window-hide-to-tray'),
    isMaximized: () => ipcRenderer.invoke('desktop:window-is-maximized'),
    onMaximizedChange: callback => subscribe('desktop:maximized', callback),

    openDataFolder: () => ipcRenderer.invoke('desktop:open-data-folder'),
    openExternal: url => ipcRenderer.invoke('desktop:open-external', url),

    getUpdateState: () => ipcRenderer.invoke('desktop:update-get-state'),
    checkForUpdates: () => ipcRenderer.invoke('desktop:update-check'),
    downloadUpdate: () => ipcRenderer.invoke('desktop:update-download'),
    installUpdate: () => ipcRenderer.invoke('desktop:update-install'),
    onUpdateStatus: callback => subscribe('desktop:update-status', callback),

    getBrowserStatus: () => ipcRenderer.invoke('desktop:browser-status'),
    installBrowser: () => ipcRenderer.invoke('desktop:browser-install'),
    onBrowserSetup: callback => subscribe('desktop:browser-setup', callback)
})
