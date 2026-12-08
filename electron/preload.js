const { ipcRenderer } = require('electron');

window.otsDesktopSettings = {
    readSync() {
        try {
            return ipcRenderer.sendSync('ots:read-settings-sync');
        } catch {
            return null;
        }
    },
    write(payload) {
        try {
            return ipcRenderer.invoke('ots:write-settings', payload);
        } catch {
            return Promise.resolve(false);
        }
    },
};
