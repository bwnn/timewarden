import { describe, expect, it } from 'vitest';
import {
    domainForAlarm,
    domainForScheduleAlarm,
    FOCUS_END_ALARM,
    isFocusEndAlarm,
    isScheduleAlarm,
    notifyRuleAlarmName,
    parseNotifyRuleAlarmName,
    scheduleAlarmName,
} from './alarm-names';

describe('parseNotifyRuleAlarmName', () => {
    it('round-trips a simple rule ID and pattern', () => {
        const name = notifyRuleAlarmName('default-10pct', 'youtube.com');
        expect(name).toBe('notify-rule-default-10pct::youtube.com');
        expect(parseNotifyRuleAlarmName(name)).toEqual({
            ruleId: 'default-10pct',
            domain: 'youtube.com',
        });
    });

    it('handles patterns containing "/" and "*"', () => {
        for (const domain of ['youtube.com/shorts', '*.example.com', '*.example.com/r/funny']) {
            const name = notifyRuleAlarmName('rule-1', domain);
            expect(parseNotifyRuleAlarmName(name)).toEqual({ ruleId: 'rule-1', domain });
        }
    });

    it('splits on the first "::" only', () => {
        expect(parseNotifyRuleAlarmName('notify-rule-a::b::example.com/shorts')).toEqual({
            ruleId: 'a',
            domain: 'b::example.com/shorts',
        });
    });

    it('returns null for unrelated or malformed names', () => {
        expect(parseNotifyRuleAlarmName('limit-example.com')).toBeNull();
        expect(parseNotifyRuleAlarmName('notify-rule-rule-1')).toBeNull();
        expect(parseNotifyRuleAlarmName('notify-rule-::example.com')).toBeNull();
        expect(parseNotifyRuleAlarmName('notify-rule-rule-1::')).toBeNull();
    });
});

describe('schedule alarms', () => {
    it('round-trips a site pattern', () => {
        const name = scheduleAlarmName('youtube.com/shorts');
        expect(name).toBe('schedule-youtube.com/shorts');
        expect(isScheduleAlarm(name)).toBe(true);
        expect(domainForScheduleAlarm(name)).toBe('youtube.com/shorts');
    });

    it('rejects unrelated alarms', () => {
        expect(isScheduleAlarm('reset-example.com')).toBe(false);
        expect(domainForScheduleAlarm('reset-example.com')).toBeNull();
        expect(domainForScheduleAlarm('schedule-')).toBeNull();
    });
});

describe('focus alarm', () => {
    it('recognizes the focus-end alarm only', () => {
        expect(FOCUS_END_ALARM).toBe('focus-end');
        expect(isFocusEndAlarm('focus-end')).toBe(true);
        expect(isFocusEndAlarm('focus-end-example.com')).toBe(false);
        expect(isFocusEndAlarm('grace-end-example.com')).toBe(false);
        expect(domainForAlarm(FOCUS_END_ALARM)).toBeNull();
    });
});

describe('domainForAlarm', () => {
    it('extracts patterns from reset and limit alarms', () => {
        expect(domainForAlarm('reset-youtube.com/shorts')).toBe('youtube.com/shorts');
        expect(domainForAlarm('limit-*.example.com')).toBe('*.example.com');
    });

    it('extracts the pattern from blocked-hours alarms', () => {
        expect(domainForAlarm('schedule-youtube.com/shorts')).toBe('youtube.com/shorts');
    });

    it('extracts the pattern from notification rule alarms', () => {
        expect(domainForAlarm('notify-rule-default-10pct::example.com/shorts')).toBe(
            'example.com/shorts',
        );
    });

    it('returns null for unrelated alarms', () => {
        expect(domainForAlarm('badge-refresh')).toBeNull();
        expect(domainForAlarm('pause-end-example.com')).toBeNull();
        expect(domainForAlarm('grace-end-example.com')).toBeNull();
    });
});
