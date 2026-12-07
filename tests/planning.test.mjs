import test from 'node:test';
import assert from 'node:assert/strict';
import {planPeriod, WORKWEEK} from '../planning.js';

test('les lundis et vendredis incluent les bornes et franchissent le changement d’heure', () => {
  const period = planPeriod('2026-03-23', '2026-04-03', [1, 5]);
  assert.equal(period.count, 4);
  assert.deepEqual(period.dates(), ['2026-03-23', '2026-03-27', '2026-03-30', '2026-04-03']);
});

test('deux semaines de congés à cheval sur deux années', () => {
  const period = planPeriod('2026-12-24', '2027-01-06', WORKWEEK);
  assert.equal(period.count, 10);
  assert.deepEqual(period.dates(), [
    '2026-12-24', '2026-12-25', '2026-12-28', '2026-12-29', '2026-12-30',
    '2026-12-31', '2027-01-01', '2027-01-04', '2027-01-05', '2027-01-06'
  ]);
});

test('une seule date, week-end et année bissextile', () => {
  assert.deepEqual(planPeriod('2032-02-29', '2032-02-29', [0]).dates(), ['2032-02-29']);
});

test('aucune écriture pour des sélections vides ou incohérentes', () => {
  for (const [start, end, days] of [
    ['', '2026-01-01', [1]], ['2025-02-29', '2025-03-04', [1]],
    ['2026-12-31', '2026-12-01', [1]], ['2026-03-22','2026-03-22',WORKWEEK],
    ['2026-03-01','2026-03-31',[]]
  ]) assert.ok(planPeriod(start, end, days).error);
});
