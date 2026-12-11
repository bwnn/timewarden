import { describe, expect, it } from 'vitest';
import { parseCommand } from './messages';

describe('parseCommand', () => {
    it('accepts every known command', () => {
        expect(parseCommand({ type: 'exempt.start', tabId: 7 })).toEqual({
            type: 'exempt.start',
            tabId: 7,
        });
        expect(parseCommand({ type: 'exempt.end' })).toEqual({ type: 'exempt.end' });
        expect(parseCommand({ type: 'focus.start', minutes: 25 })).toEqual({
            type: 'focus.start',
            minutes: 25,
        });
        expect(parseCommand({ type: 'focus.extend' })).toEqual({ type: 'focus.extend' });
        expect(parseCommand({ type: 'focus.end' })).toEqual({ type: 'focus.end' });
        expect(parseCommand({ type: 'backup.import', json: '{}', includeDays: true })).toEqual({
            type: 'backup.import',
            json: '{}',
            includeDays: true,
        });
    });

    it('rejects unknown or malformed messages', () => {
        expect(parseCommand(null)).toBeNull();
        expect(parseCommand('focus.end')).toBeNull();
        expect(parseCommand({ type: 'unknown.command' })).toBeNull();
        expect(parseCommand({ type: 'exempt.start' })).toBeNull();
        expect(parseCommand({ type: 'exempt.start', tabId: -1 })).toBeNull();
        expect(parseCommand({ type: 'exempt.start', tabId: 1.5 })).toBeNull();
        expect(parseCommand({ type: 'focus.start', minutes: Number.NaN })).toBeNull();
        expect(parseCommand({ type: 'focus.start', minutes: '15' })).toBeNull();
        expect(parseCommand({ type: 'backup.import', json: '{}' })).toBeNull();
        expect(parseCommand({ type: 'backup.import', json: '{}', includeDays: 'yes' })).toBeNull();
    });
});
