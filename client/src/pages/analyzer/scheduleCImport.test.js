import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyImportedIncome, blankYear, blankBs } from './taxImport.js';

const require = createRequire(import.meta.url);
const { parseScheduleC } = require('../../../../shared/scheduleC.cjs');
const { year2024Text, year2025Text } = require('../../../../shared/scheduleCFixture.cjs');

function emptyDeal() {
  return {
    mostRecentYear: 2025,
    lookback: 3,
    years: [blankYear(2023), blankYear(2024), blankYear(2025)],
    bs: [blankBs(), blankBs(), blankBs()],
    yearArchive: {},
  };
}

function column(state, year) {
  return state.years.find(row => Number(row.year) === year);
}

test('two Schedule C years import into their own columns', () => {
  const first = parseScheduleC(year2024Text());
  const second = parseScheduleC(year2025Text());
  // Both clicks are on column 0. The year on the return, not the button, picks the column.
  let state = applyImportedIncome(emptyDeal(), first, 0, { blankYear, blankBs }).state;
  state = applyImportedIncome(state, second, 0, { blankYear, blankBs }).state;

  const y2024 = column(state, 2024);
  const y2025 = column(state, 2025);
  assert.ok(y2024);
  assert.ok(y2025);
  assert.equal(y2024.entityType, 'Schedule C');
  assert.equal(y2024.revenue, 485000);
  assert.equal(y2024.cogs, 132400);
  assert.equal(y2024.opx, 241000);
  assert.equal(y2024.depreciation, 18450);
  assert.equal(y2024.interest, 0);
  assert.equal(y2025.entityType, 'Schedule C');
  assert.equal(y2025.revenue, 610000);
  assert.equal(y2025.cogs, 200000);
  assert.equal(y2025.opx, 300000);
  assert.equal(y2025.depreciation, 22000);
  assert.equal(y2025.interest, 5100);
  assert.notEqual(y2025.opx, 620000);
  assert.notEqual(y2025.opx, 410000);
  assert.notEqual(y2025.opx, 415000);
  assert.notEqual(y2025.opx, y2024.revenue);
  assert.notEqual(y2024.opx, y2025.revenue);
  assert.equal(column(state, 2023).revenue, '');
  assert.equal(column(state, 2023).opx, '');
});

test('importing the newer Schedule C first still keeps each year on its column', () => {
  const newer = parseScheduleC(year2025Text());
  const older = parseScheduleC(year2024Text());
  let state = applyImportedIncome(emptyDeal(), newer, 2, { blankYear, blankBs }).state;
  state = applyImportedIncome(state, older, 2, { blankYear, blankBs }).state;
  const y2024 = column(state, 2024);
  const y2025 = column(state, 2025);
  assert.equal(y2025.revenue, 610000);
  assert.equal(y2025.cogs, 200000);
  assert.equal(y2025.opx, 300000);
  assert.equal(y2025.depreciation, 22000);
  assert.equal(y2025.interest, 5100);
  assert.equal(y2024.revenue, 485000);
  assert.equal(y2024.cogs, 132400);
  assert.equal(y2024.opx, 241000);
  assert.equal(y2024.depreciation, 18450);
  assert.equal(y2024.interest, 0);
});
