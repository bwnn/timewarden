/**
 * Typed messaging helpers for communication between
 * background script and UI pages (popup, settings, dashboard, blocked).
 *
 * Uses browser.runtime.sendMessage / onMessage.
 */

import type {
    BlockedStatusResponse,
    DailyUsage,
    DomainConfig,
    GlobalSettings,
    Message,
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
    | { success: boolean; error?: string };

export interface DashboardData {
    usage: DailyUsage[];
    domains: DomainConfig[];
    settings: GlobalSettings;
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

export async function togglePause(domain: string): Promise<{ success: boolean }> {
    return sendMessage<{ success: boolean }>({ type: 'TOGGLE_PAUSE', domain });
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

export async function getBlockedStatus(domain: string): Promise<BlockedStatusResponse> {
    return sendMessage<BlockedStatusResponse>({ type: 'GET_BLOCKED_STATUS', domain });
}
