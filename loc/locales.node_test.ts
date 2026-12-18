import test from 'node:test';
import assert from 'node:assert/strict';
import { locales } from './base';
import { en_GB } from './en_GB';

function flattenTranslations(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
    const out = new Map<string, string>();
    for (const [key, value] of Object.entries(obj)) {
        const fullKey = prefix ? `${prefix}.${key}` : key;
        if (typeof value === 'string') {
            out.set(fullKey, value);
        } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
            for (const [k, v] of flattenTranslations(value as Record<string, unknown>, fullKey)) {
                out.set(k, v);
            }
        } else {
            assert.fail(`Unexpected value type at ${fullKey}: ${typeof value}`);
        }
    }
    return out;
}

function extractPlaceholders(str: string): string[] {
    const matches = str.match(/\{\{[^}]+\}\}/g) ?? [];
    return [...matches].sort();
}

test('all 8 locales have complete key parity, non-empty strings, and matching placeholders with en-GB', () => {
    const baseFlat = flattenTranslations(en_GB.translations as unknown as Record<string, unknown>);
    assert.ok(baseFlat.size >= 870, `Expected >= 870 keys in en-GB, got ${baseFlat.size}`);
    assert.equal(locales.length, 8, 'Expected 8 locales registered in loc/base.ts');

    for (const locale of locales) {
        assert.ok(locale.language_code.trim().length > 0, 'Missing language_code');
        assert.ok(locale.display_name.trim().length > 0, `Missing display_name for ${locale.language_code}`);

        const locFlat = flattenTranslations(locale.translations as unknown as Record<string, unknown>);
        const missing: string[] = [];
        const extra: string[] = [];
        const empty: string[] = [];
        const placeholderMismatches: string[] = [];

        for (const [key, baseVal] of baseFlat.entries()) {
            const locVal = locFlat.get(key);
            if (locVal === undefined) {
                missing.push(key);
                continue;
            }
            if (locVal.trim().length === 0) {
                empty.push(key);
            }
            const baseVars = extractPlaceholders(baseVal);
            const locVars = extractPlaceholders(locVal);
            if (JSON.stringify(baseVars) !== JSON.stringify(locVars)) {
                placeholderMismatches.push(`${key}: expected ${JSON.stringify(baseVars)}, got ${JSON.stringify(locVars)}`);
            }
        }

        for (const key of locFlat.keys()) {
            if (!baseFlat.has(key)) {
                extra.push(key);
            }
        }

        assert.deepEqual(missing, [], `[${locale.language_code}] missing keys`);
        assert.deepEqual(extra, [], `[${locale.language_code}] extra keys`);
        assert.deepEqual(empty, [], `[${locale.language_code}] empty translations`);
        assert.deepEqual(placeholderMismatches, [], `[${locale.language_code}] placeholder mismatches`);
    }
});
