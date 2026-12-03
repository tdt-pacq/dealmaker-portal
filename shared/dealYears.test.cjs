const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  priorCalendarYear, yearWindow, weightPhrase, weightedSum, lookbackCap,
  migrateDealYears, applyYearWindow, inferMostRecentYear,
} = require('./dealYears.mjs');
const { buildDealReport, computeNetProceeds, wtdSDE, recentSDE } = require('./dealReport.mjs');
const { willowAshSampleState } = require('./willowAshSample.cjs');

const TODAY = new Date('2026-12-03T15:00:00Z');
const round = n => Math.round(n);

const blankYear = yr => ({
  year: yr, entityType: '1120-S', revenue: '', cogs: '', opx: '', otherIncome: '',
  interest: '', taxes: '', depreciation: '', amortization: '', ownerComp: '', addBacks: [],
});
const blankBs = () => ({ cash: '', ar: '', inv: '', ca: '', ta: '', ap: '', cl: '', tl: '', nw: '', capex: '' });

test('most recent year for a new deal is the prior calendar year', () => {
  assert.equal(priorCalendarYear(TODAY), 2025);
  assert.equal(priorCalendarYear(new Date('2026-01-01T00:00:00Z')), 2025);
  assert.deepEqual(yearWindow(priorCalendarYear(TODAY), 3), [2023, 2024, 2025]);
  assert.deepEqual(yearWindow(2024, 3), [2022, 2023, 2024]);
  assert.deepEqual(yearWindow(2025, 5), [2021, 2022, 2023, 2024, 2025]);
  assert.equal(yearWindow(2025, 3).at(-1), 2025);
  assert.equal(yearWindow(2025, 5).at(-1), 2025);
});

test('weighted SDE for three years stays 3×/2×/1× ÷ 6, and five years uses 5× through 1× ÷ 15', () => {
  assert.equal(weightPhrase(3), '(3×/2×/1×) ÷ 6');
  assert.equal(weightPhrase(5), '(5×/4×/3×/2×/1×) ÷ 15');
  assert.equal(lookbackCap(undefined), 3);
  assert.equal(lookbackCap(3), 3);
  assert.equal(lookbackCap(5), 5);

  // Newest first: 300, 200, 100 → (900 + 400 + 100) / 6.
  assert.equal(weightedSum([300, 200, 100]), 1400 / 6);
  assert.equal(weightedSum([500, 400, 300, 200, 100]), (2500 + 1600 + 900 + 400 + 100) / 15);
  assert.equal(weightedSum([80, 40]), (160 + 40) / 3);
  assert.equal(weightedSum([42]), 42);

  const five = [2021, 2022, 2023, 2024, 2025].map((year, i) => ({
    year, entityType: '1120-S', revenue: (i + 1) * 100, cogs: '', opx: '', addBacks: [],
  }));
  const three = five.slice(2);
  assert.equal(wtdSDE(three), wtdSDE(three, 3));
  assert.equal(wtdSDE(five), wtdSDE(five, 3));
  assert.equal(wtdSDE(five, 3), wtdSDE(three, 3));
  assert.notEqual(wtdSDE(five, 5), wtdSDE(five, 3));
  assert.equal(wtdSDE(five, 5), weightedSum([500, 400, 300, 200, 100]));
  assert.equal(recentSDE(five), 500);
  assert.equal(recentSDE(three), 500);
});

test('a saved 3-year deal keeps its years when opened in a later calendar year', () => {
  const saved = {
    dealName: 'Older roofing deal',
    years: [
      { year: 2022, revenue: 10, cogs: 1, opx: 1, addBacks: [] },
      { year: 2023, revenue: 20, cogs: 1, opx: 1, addBacks: [] },
      { year: 2024, revenue: 30, cogs: 1, opx: 1, addBacks: [{ amount: 4 }] },
    ],
    bs: [{ cash: '1' }, { cash: '2' }, { cash: '3' }],
    su: { marketPrice: 90000 },
  };
  const opened = migrateDealYears(saved, { now: TODAY, blankYear, blankBs });
  assert.equal(opened.mostRecentYear, 2024);
  assert.equal(opened.lookback, 3);
  assert.deepEqual(opened.years.map(y => y.year), [2022, 2023, 2024]);
  assert.equal(opened.years[2].revenue, 30);
  assert.equal(opened.years[2].addBacks[0].amount, 4);
  assert.deepEqual(opened.bs.map(b => b.cash), ['1', '2', '3']);
  assert.notDeepEqual(opened.years.map(y => y.year), yearWindow(priorCalendarYear(TODAY), 3));
});

test('non-contiguous saved years are not relabeled', () => {
  const saved = {
    years: [
      { year: 2020, revenue: 5, addBacks: [] },
      { year: 2022, revenue: 8, addBacks: [] },
      { year: 2025, revenue: 13, addBacks: [] },
    ],
  };
  const opened = migrateDealYears(saved, { now: TODAY, blankYear, blankBs });
  assert.deepEqual(opened.years.map(y => [y.year, y.revenue]), [[2020, 5], [2022, 8], [2025, 13]]);
  assert.equal(opened.mostRecentYear, 2025);
  assert.equal(opened.lookback, 3);
  assert.equal(inferMostRecentYear(opened.years, 1999), 2025);
});

test('old fixed year keys migrate into year columns without dropping values', () => {
  const fromMap = migrateDealYears({
    years: {
      2025: { revenue: 300, ownerComp: 7 },
      2023: { revenue: 100 },
      2024: { revenue: 200 },
    },
  }, { now: TODAY, blankYear, blankBs });
  assert.deepEqual(fromMap.years.map(y => [Number(y.year), y.revenue]), [[2023, 100], [2024, 200], [2025, 300]]);
  assert.equal(fromMap.years[2].ownerComp, 7);
  assert.equal(fromMap.mostRecentYear, 2025);
  assert.equal(fromMap.lookback, 3);

  const fromKeys = migrateDealYears({
    y2022: { revenue: 11, cogs: 1 },
    y2023: { revenue: 22, cogs: 2 },
    year2024: { revenue: 33, cogs: 3 },
    dealName: 'Keyed deal',
  }, { now: TODAY, blankYear, blankBs });
  assert.equal(fromKeys.dealName, 'Keyed deal');
  assert.deepEqual(fromKeys.years.map(y => [Number(y.year), y.revenue, y.cogs]), [[2022, 11, 1], [2023, 22, 2], [2024, 33, 3]]);
  assert.equal(fromKeys.mostRecentYear, 2024);
});

test('an array of years wins over stray year keys', () => {
  const opened = migrateDealYears({
    years: [{ year: 2023, revenue: 9 }, { year: 2024, revenue: 8 }, { year: 2025, revenue: 7 }],
    y2020: { revenue: 1 },
  }, { now: TODAY, blankYear, blankBs });
  assert.deepEqual(opened.years.map(y => y.revenue), [9, 8, 7]);
});

test('Willow Ash migration keeps price, seller net, SDE, and DSCR', () => {
  const original = willowAshSampleState();
  delete original.mostRecentYear;
  delete original.lookback;
  const before = buildDealReport(original, { preparedDate: '2026-11-07' });
  const opened = migrateDealYears(original, { now: TODAY, blankYear, blankBs });
  const after = buildDealReport(opened, { preparedDate: '2026-11-07' });

  assert.deepEqual(opened.years.map(y => y.year), [2023, 2024, 2025]);
  assert.equal(opened.mostRecentYear, 2025);
  assert.equal(opened.lookback, 3);
  assert.equal(opened.years[0].revenue, 761030);
  assert.equal(opened.years[2].revenue, 1303393);
  assert.equal(round(before.marketPrice), 458708);
  assert.equal(round(after.marketPrice), 458708);
  assert.equal(round(before.proceeds.net), 412837);
  assert.equal(round(after.proceeds.net), 412837);
  assert.equal(round(computeNetProceeds(opened).net), 412837);
  assert.equal(round(after.sde.rawRecent), round(before.sde.rawRecent));
  assert.equal(round(after.sde.rawWeighted), round(before.sde.rawWeighted));
  assert.equal(round(after.sde.rawRecent), 152903);
  assert.equal(round(after.sde.rawWeighted), 111623);
  const y2025 = after.dscr.rows.find(r => r.year === '2025');
  const before2025 = before.dscr.rows.find(r => r.year === '2025');
  assert.equal(y2025.ratio.toFixed(2), before2025.ratio.toFixed(2));
  assert.equal(y2025.ratio.toFixed(2), '2.20');
  assert.equal(y2025.assessment, 'Strong');
  assert.deepEqual(after.spread.groups[0].columns, ['2023', '% Rev', '2024', '% Rev', '2025', '% Rev']);
  assert.equal(after.mostRecentYear, 2025);
});

test('a 5-year lookback adds two older columns and changes only the weighted average', () => {
  const base = migrateDealYears(willowAshSampleState(), { now: TODAY, blankYear, blankBs });
  const widened = applyYearWindow(base, 2025, 5, { blankYear, blankBs });
  assert.deepEqual(widened.years.map(y => y.year), [2021, 2022, 2023, 2024, 2025]);
  assert.equal(widened.years[2].revenue, 761030);
  assert.equal(widened.years[4].revenue, 1303393);
  assert.equal(widened.years[0].revenue, '');
  assert.equal(widened.bs.length, 5);

  const three = buildDealReport(base);
  const five = buildDealReport(widened);
  assert.equal(round(five.marketPrice), 458708);
  assert.equal(round(five.proceeds.net), 412837);
  assert.equal(round(five.sde.rawRecent), round(three.sde.rawRecent));
  assert.notEqual(round(five.sde.rawWeighted), round(three.sde.rawWeighted));
  assert.equal(five.dscr.rows.length, 5);
  assert.deepEqual(five.dscr.rows.map(r => r.year), ['2021', '2022', '2023', '2024', '2025']);
  const same = five.dscr.rows.find(r => r.year === '2025');
  const prior = three.dscr.rows.find(r => r.year === '2025');
  assert.equal(same.ratio.toFixed(2), prior.ratio.toFixed(2));
  assert.equal(five.sde.weightPhrase, '(5×/4×/3×/2×/1×) ÷ 15');
  assert.equal(three.sde.weightPhrase, '(3×/2×/1×) ÷ 6');
  const yearCols = five.spread.groups.flatMap(g => g.columns.filter(c => c !== '% Rev'));
  assert.deepEqual(yearCols, ['2021', '2022', '2023', '2024', '2025']);

  widened.years[0] = { ...widened.years[0], revenue: 400000, cogs: 100000, opx: 50000 };
  widened.bs[0] = { ...blankBs(), cash: '4242' };
  const narrowed = applyYearWindow(widened, 2025, 3, { blankYear, blankBs });
  assert.deepEqual(narrowed.years.map(y => y.year), [2023, 2024, 2025]);
  assert.equal(round(buildDealReport(narrowed).sde.rawWeighted), round(three.sde.rawWeighted));
  assert.equal(round(buildDealReport(narrowed).proceeds.net), 412837);
  const restored = applyYearWindow(narrowed, 2025, 5, { blankYear, blankBs });
  assert.equal(restored.years[0].revenue, 400000);
  assert.equal(restored.bs[0].cash, '4242');
  assert.equal(restored.years[4].revenue, 1303393);
});

test('moving the most recent year keeps each return on its calendar year', () => {
  const base = migrateDealYears(willowAshSampleState(), { now: TODAY, blankYear, blankBs });
  const shifted = applyYearWindow(base, 2024, 3, { blankYear, blankBs });
  assert.deepEqual(shifted.years.map(y => y.year), [2022, 2023, 2024]);
  assert.equal(shifted.years[1].revenue, 761030);
  assert.equal(shifted.years[2].revenue, 1565547);
  const back = applyYearWindow(shifted, 2025, 3, { blankYear, blankBs });
  assert.equal(back.years[2].revenue, 1303393);
  assert.equal(round(buildDealReport(back).marketPrice), 458708);
  assert.equal(round(buildDealReport(back).proceeds.net), 412837);
});
