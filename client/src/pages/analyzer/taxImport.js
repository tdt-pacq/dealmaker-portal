import { pn, calcSDE, uniquifyYears, rentFieldsFromImport } from './sdeBasis.js';
import { applyYearWindow } from '../../../../shared/dealYears.mjs';

export const blankYear = yr => ({
  year: yr,
  entityType: '1120-S',
  revenue: '',
  cogs: '',
  opx: '',
  otherIncome: '',
  interest: '',
  taxes: '',
  depreciation: '',
  amortization: '',
  ownerComp: '',
  addBacks: [],
  rent: '',
  rentAdj: '',
  rentNormMode: 'rule',
  rentNormMethod: 'fmr',
  reIncluded: false,
  fairMarketRent: '',
  reNormValue: '',
  capRate: '',
  expanded: false,
});

export const blankBs = () => ({
  cash: '', ar: '', inv: '', ca: '', ta: '', ap: '', cl: '', tl: '', nw: '', capex: '',
});

/**
 * Place one imported return on its calendar-year column.
 * An empty deal takes the detected year as its most recent year.
 * A return already in the window fills that column. A newer return
 * moves the window forward. Each field stays on the year it was read from.
 */
export function applyImportedIncome(prev, inc, clickedIdx, factories = {}) {
  const makeYear = factories.blankYear || blankYear;
  const makeBs = factories.blankBs || blankBs;
  const fitImportYear = (state, detected) => {
    const n = Number(detected);
    if (!Number.isFinite(n) || n < 1900 || n > 2100) return state;
    const years = state.years || [];
    const hasFigures = years.some(y => pn(y.revenue) || calcSDE(y).sde);
    const inWindow = years.some(y => Number(y.year) === n);
    const lookback = state.lookback === 5 ? 5 : 3;
    if (!hasFigures) return applyYearWindow(state, n, lookback, { blankYear: makeYear, blankBs: makeBs });
    if (inWindow) return state;
    const recent = Number(state.mostRecentYear) || Math.max(...years.map(y => Number(y.year) || 0));
    if (n > recent) return applyYearWindow(state, n, lookback, { blankYear: makeYear, blankBs: makeBs });
    if (lookback === 3 && n >= recent - 4) return applyYearWindow(state, recent, 5, { blankYear: makeYear, blankBs: makeBs });
    return state;
  };

  const extractedYear = inc.year != null && inc.year !== '' ? String(inc.year).replace(/[^\d]/g, '').slice(0, 4) : '';
  const fitted = fitImportYear(prev, extractedYear);
  let yi = clickedIdx;
  if (extractedYear) {
    const matchIdx = fitted.years.findIndex(y => String(y.year) === extractedYear);
    if (matchIdx >= 0) yi = matchIdx;
  }
  if (!fitted.years[yi]) yi = Math.max(0, fitted.years.length - 1);
  const years = [...fitted.years];
  const y = years[yi] || makeYear(extractedYear || fitted.mostRecentYear);
  const importedRent = inc.rent != null ? rentFieldsFromImport(inc.rent) : null;
  let newABs = [...(y.addBacks || [])];
  const newOC = inc.ownerComp ?? y.ownerComp;
  const ocVal = pn(newOC);
  if (inc.ownerComp != null && ocVal > 0) {
    const taxAmt = Math.round(ocVal * 0.0765 * 100) / 100;
    const idx = newABs.findIndex(a => /payroll.?tax/i.test(a.label));
    if (idx >= 0) newABs[idx] = { ...newABs[idx], amount: taxAmt };
    else {
      const sid = Date.now();
      newABs.push({ id: sid, sharedId: sid, label: 'Owner payroll tax (7.65%)', amount: taxAmt });
    }
  }
  const slotHasFigures = pn(y.revenue) || calcSDE(y).sde;
  const nextYear = extractedYear && String(y.year) !== extractedYear && !slotHasFigures
    ? (Number(extractedYear) || y.year)
    : y.year;
  years[yi] = {
    ...y,
    entityType: inc.entityType || y.entityType,
    year: nextYear,
    revenue: inc.revenue ?? y.revenue,
    cogs: inc.cogs ?? y.cogs,
    otherIncome: inc.otherIncome ?? y.otherIncome,
    opx: inc.opx ?? y.opx,
    interest: inc.interest ?? y.interest,
    depreciation: inc.depreciation ?? y.depreciation,
    amortization: inc.amortization ?? y.amortization,
    ownerComp: newOC,
    taxes: inc.taxes ?? y.taxes,
    ...(importedRent || { rent: y.rent, rentAdj: y.rentAdj }),
    addBacks: newABs,
  };
  const labeled = uniquifyYears(years);
  const maxYear = Math.max(...labeled.map(row => Number(row.year) || 0));
  const mostRecent = labeled.some(row => Number(row.year) === Number(fitted.mostRecentYear))
    ? fitted.mostRecentYear
    : maxYear;
  return { state: { ...fitted, years: labeled, mostRecentYear: mostRecent }, targetIdx: yi };
}
