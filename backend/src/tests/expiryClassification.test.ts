
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyExpiry } from '../services/expiryClassification';

const today = '2026-12-27';
const asOf = new Date('2026-12-27T12:00:00.000Z');

function expiryAfterDays(days: number): Date {
    const date = new Date(`${today}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date;
}

function expiryOn(date: string): Date {
    return new Date(`${date}T00:00:00.000Z`);
}

test('classifies expiry within 6 calendar months as CRITICAL', () => {
    assert.equal(
        classifyExpiry(expiryOn('2027-06-27'), asOf).category,
        'CRITICAL'
    );
});

test('classifies expiry after 6 but within 9 months as WARNING', () => {
    assert.equal(
        classifyExpiry(expiryOn('2027-09-27'), asOf).category,
        'WARNING'
    );
});

test('classifies expiry after 9 but within 12 months as ALERT', () => {
    assert.equal(
        classifyExpiry(expiryOn('2027-12-27'), asOf).category,
        'ALERT'
    );
});

test('uses only configured thresholds [12, 6]', () => {
    assert.equal(
        classifyExpiry(expiryOn('2027-06-27'), asOf, [12, 6]).category,
        'CRITICAL'
    );

    assert.equal(
        classifyExpiry(expiryOn('2027-09-27'), asOf, [12, 6]).category,
        'ALERT'
    );
});

test('supports configured thresholds [9, 6]', () => {
    assert.equal(
        classifyExpiry(expiryOn('2027-09-27'), asOf, [9, 6]).category,
        'WARNING'
    );
});

test('classifies yesterday as EXPIRED', () => {
    assert.deepEqual(
        classifyExpiry(expiryAfterDays(-1), asOf),
        { category: 'EXPIRED', daysUntilExpiry: -1 }
    );
});

test('rejects expiry beyond configured alert period', () => {
    assert.throws(
        () => classifyExpiry(expiryOn('2028-01-01'), asOf),
        /outside the expiry alert period/
    );
});

test('handles calendar month-end dates correctly', () => {
    const monthEndAsOf = new Date('2026-01-31T12:00:00.000Z');

    assert.equal(
        classifyExpiry(
            expiryOn('2026-07-31'),
            monthEndAsOf,
            [6]
        ).category,
        'CRITICAL'
    );
});

test('rejects invalid expiry dates', () => {
    assert.throws(
        () => classifyExpiry(new Date('invalid'), asOf),
        /Invalid expiry or evaluation date/
    );
});

test('rejects invalid evaluation dates', () => {
    assert.throws(
        () => classifyExpiry(expiryAfterDays(10), new Date('invalid')),
        /Invalid expiry or evaluation date/
    );
});

test('rejects invalid expiry alert settings', () => {
    assert.throws(
        () => classifyExpiry(expiryAfterDays(10), asOf, []),
        /Invalid expiry alert month settings/
    );

    assert.throws(
        () => classifyExpiry(expiryAfterDays(10), asOf, [12, 3]),
        /Invalid expiry alert month settings/
    );
});
