/**
 * Typed messaging helpers for communication between
 * background script and UI pages (popup, settings, dashboard, blocked).
 *
 * Uses browser.runtime.sendMessage / onMessage.
 */

import type { BackupFile } from './backup';
import type {
    BlockedStatusResponse,
    DailyUsage,
    DomainConfig,
    FocusStateResponse,
    GlobalSettings,
    Message,
    PauseToggleResponse,
    SiteGroup,
    StatusResponse,
} from './types';

// ============================================================
// Response Types
// ============================================================

export type MessageResponse =
    | StatusResponse
    | StatusResponse[]
    | GlobalSettings
    | DashboardData
    | BackupFile
    | ImportDataResult
    | FocusStateResponse
    | { success: boolean; error?: string };

export interface DashboardData {
    usage: DailyUsage[];
    domains: DomainConfig[];
    settings: GlobalSettings;
    groups: SiteGroup[];
}

/** Result of a completed import. */
export interface ImportDataResult {
    success: true;
    domainCount: number;
    usageDays: number;
}

// ============================================================
// Send (from UI to background)
// ============================================================

/**
 * Send a typed message to the background script and await a response.
 *
 * Background handlers resolve `{ error, type }` instead of rejecting, so a
 * failed message would otherwise look like a successful one. Surface those
 * responses as rejected promises so callers can react to failures.
 */
export async function sendMessage<T = MessageResponse>(message: Message): Promise<T> {
    const response = (await browser.runtime.sendMessage(message)) as unknown;

    if (isErrorResponse(response)) {
        throw new Error(response.error);
    }

    return response as T;
}

/** Narrow a message response to the `{ error: string }` failure shape. */
function isErrorResponse(response: unknown): response is { error: string; type?: string } {
    return (
        typeof response === 'object' &&
        response !== null &&
        'error' in response &&
        typeof (response as { error?: unknown }).error === 'string'
    );
}

// ============================================================
// Convenience senders
// ============================================================

export async function getAllStatus(): Promise<StatusResponse[]> {
    return sendMessage<StatusResponse[]>({ type: 'GET_ALL_STATUS' });
}

export async function togglePause(domain: string): Promise<PauseToggleResponse> {
    return sendMessage<PauseToggleResponse>({ type: 'TOGGLE_PAUSE', domain });
}

export async function getDashboardData(range: '7d' | '14d' | '30d'): Promise<DashboardData> {
    return sendMessage<DashboardData>({ type: 'GET_DASHBOARD_DATA', range });
}

export async function getSettings(): Promise<GlobalSettings> {
    return sendMessage<GlobalSettings>({ type: 'GET_SETTINGS' });
}

export async function saveDomainConfig(config: DomainConfig): Promise<{ success: boolean }> {
    return sendMessage<{ success: boolean }>({ type: 'SAVE_DOMAIN_CONFIG', config });
}

export async function removeDomain(domain: string): Promise<{ success: boolean }> {
    return sendMessage<{ success: boolean }>({ type: 'REMOVE_DOMAIN', domain });
}

export async function saveGlobalSettings(settings: GlobalSettings): Promise<{ success: boolean }> {
    return sendMessage<{ success: boolean }>({ type: 'SAVE_GLOBAL_SETTINGS', settings });
}

export async function saveGroup(group: SiteGroup): Promise<{ success: boolean }> {
    return sendMessage<{ success: boolean }>({ type: 'SAVE_GROUP', group });
}

export async function removeGroup(id: string): Promise<{ success: boolean }> {
    return sendMessage<{ success: boolean }>({ type: 'REMOVE_GROUP', id });
}

export async function getBlockedStatus(domain: string): Promise<BlockedStatusResponse> {
    return sendMessage<BlockedStatusResponse>({ type: 'GET_BLOCKED_STATUS', domain });
}

export async function exportData(): Promise<BackupFile> {
    return sendMessage<BackupFile>({ type: 'EXPORT_DATA' });
}

export async function importData(
    backupJson: string,
    includeUsage: boolean,
): Promise<ImportDataResult> {
    return sendMessage<ImportDataResult>({ type: 'IMPORT_DATA', backupJson, includeUsage });
}

// ============================================================
// Focus mode
// ============================================================

/** Start (or extend) a focus session; the background clamps the duration. */
export async function startFocus(minutes: number): Promise<FocusStateResponse> {
    return sendMessage<FocusStateResponse>({ type: 'START_FOCUS', minutes });
}

/** End a focus session early. */
export async function endFocus(): Promise<{ success: boolean }> {
    return sendMessage<{ success: boolean }>({ type: 'END_FOCUS' });
}

/** Read the current focus session, if any. */
export async function getFocusState(): Promise<FocusStateResponse> {
    return sendMessage<FocusStateResponse>({ type: 'GET_FOCUS_STATE' });
}
