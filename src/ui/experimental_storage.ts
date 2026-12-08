import {
    deserializeExperimentalWorkspaceState,
    IDefaultPanelTitles,
    IExperimentalActionBarState,
    IExperimentalDockState,
    IPersistedExperimentalWorkspaceState,
    serializeExperimentalWorkspaceState,
} from '../experimental_dock_state';
import { IExperimentalNodeGraphState } from '../experimental_node_graph';

const EXPERIMENTAL_STORAGE_KEY = 'ots.experimental.workspace.v1';

interface IDesktopSettingsBridge {
    readSync?: () => string | null;
    write?: (rawJson: string) => Promise<boolean> | boolean;
}

function getDesktopBridge(): IDesktopSettingsBridge | null {
    if (typeof window === 'undefined') {
        return null;
    }
    const candidate = (window as unknown as { otsDesktopSettings?: IDesktopSettingsBridge }).otsDesktopSettings;
    return candidate ?? null;
}

export function loadExperimentalWorkspaceState(
    defaultTitles: string | Partial<IDefaultPanelTitles>,
): IPersistedExperimentalWorkspaceState {
    const desktopBridge = getDesktopBridge();
    if (desktopBridge && typeof desktopBridge.readSync === 'function') {
        try {
            const desktopRaw = desktopBridge.readSync();
            if (typeof desktopRaw === 'string' && desktopRaw.length > 0) {
                if (typeof window !== 'undefined' && window.localStorage) {
                    try {
                        window.localStorage.setItem(EXPERIMENTAL_STORAGE_KEY, desktopRaw);
                    } catch {
                        // Ignore localStorage quota failures in desktop mode
                    }
                }
                return deserializeExperimentalWorkspaceState(desktopRaw, defaultTitles);
            }
        } catch {
            // Fall through to localStorage fallback
        }
    }

    if (typeof window !== 'undefined' && window.localStorage) {
        try {
            const localRaw = window.localStorage.getItem(EXPERIMENTAL_STORAGE_KEY);
            if (localRaw) {
                return deserializeExperimentalWorkspaceState(localRaw, defaultTitles);
            }
        } catch {
            // Ignore private mode / storage restrictions
        }
    }

    return deserializeExperimentalWorkspaceState(null, defaultTitles);
}

export function saveExperimentalWorkspaceState(snapshot: {
    isActive: boolean;
    dockState: IExperimentalDockState;
    graphsByPanelId: Record<string, IExperimentalNodeGraphState>;
    actionBar?: IExperimentalActionBarState;
}): void {
    const serialized = serializeExperimentalWorkspaceState(snapshot);

    if (typeof window !== 'undefined' && window.localStorage) {
        try {
            window.localStorage.setItem(EXPERIMENTAL_STORAGE_KEY, serialized);
        } catch {
            // Ignore storage quota errors
        }
    }

    const desktopBridge = getDesktopBridge();
    if (desktopBridge && typeof desktopBridge.write === 'function') {
        try {
            void desktopBridge.write(serialized);
        } catch {
            // Ignore IPC write failures
        }
    }
}
