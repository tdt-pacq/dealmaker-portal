/**
 * Per-deal tax-year window for the Market Price Analyzer.
 *
 * Columns are real calendar years counted back from "Most recent year".
 * Lookback is 3 (the historical default) or 5. Saved deals that predate
 * these fields keep the year numbers and values already stored on them.
 *
 * Weighted SDE generalizes the 3-year weights. For N years in the window,
 * newest to oldest, the weights are N … 1 and the divisor is N(N+1)/2.
 * N = 3 is (3×/2×/1×) ÷ 6, which is what every existing 3-year deal uses.
 * An omitted lookback still caps the weight at the three newest years so a
 * longer saved array does not change its weighted SDE until the deal opts
 * into a 5-year lookback.
 */

export const MIN_YEAR = 1900;
export const MAX_YEAR = 2100;

export function priorCalendarYear(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  const year = date.getFullYear();
  return Number.isFinite(year) ? year - 1 : 2025;
}

export function normalizeLookback(value) {
  return Number(value) === 5 ? 5 : 3;
}

/** 5 only when the deal explicitly chose it. Omitted stays on the historical cap of 3. */
export function lookbackCap(lookback) {
  return Number(lookback) === 5 ? 5 : 3;
}

export function validYear(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= MIN_YEAR && n <= MAX_YEAR ? n : null;
}

/** Oldest → newest. 2025 × 3 → [2023, 2024, 2025]. 2025 × 5 → [2021 … 2025]. */
export function yearWindow(mostRecentYear, lookback) {
  const end = validYear(mostRecentYear);
  if (end == null) return [];
  const n = normalizeLookback(lookback);
  const years = [];
  for (let i = n - 1; i >= 0; i -= 1) years.push(end - i);
  return years;
}

/** "(3×/2×/1×) ÷ 6" for three years, "(5×/4×/3×/2×/1×) ÷ 15" for five. */
export function weightPhrase(count) {
  const n = Math.max(0, Number(count) || 0);
  if (!n) return '';
  if (n === 1) return '(1×)';
  const parts = [];
  let den = 0;
  for (let w = n; w >= 1; w -= 1) {
    parts.push(`${w}×`);
    den += w;
  }
  return `(${parts.join('/')}) ÷ ${den}`;
}

/** valuesNewestFirst are already ordered newest → oldest. */
export function weightedSum(valuesNewestFirst) {
  const s = valuesNewestFirst || [];
  if (!s.length) return 0;
  let num = 0;
  let den = 0;
  for (let i = 0; i < s.length; i += 1) {
    const w = s.length - i;
    num += Number(s[i]) * w;
    den += w;
  }
  return den ? num / den : 0;
}

function isYearRow(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function fixedYearFromKey(key) {
  const match = /^(?:y|yr|year)?(19\d{2}|20\d{2})$/i.exec(String(key || ''));
  return match ? Number(match[1]) : null;
}

/**
 * Current saves store `years` as an array of row objects.
 * Older saves stored one object per calendar year, either as
 * `years: { "2023": {…}, "2024": {…} }` or as top-level keys `y2023`.
 */
export function yearsFromSaved(source) {
  if (!source || typeof source !== 'object') return [];
  const raw = source.years;
  if (Array.isArray(raw)) return raw.filter(isYearRow);
  if (isYearRow(raw)) {
    const fromMap = Object.entries(raw).map(([key, val]) => {
      const row = isYearRow(val) ? { ...val } : {};
      if (row.year == null || row.year === '') {
        const n = fixedYearFromKey(key) ?? validYear(key);
        if (n != null) row.year = n;
      }
      return row;
    }).filter(row => validYear(row.year) != null || String(row.year).toUpperCase() === 'YTD');
    fromMap.sort((a, b) => (Number(a.year) || 0) - (Number(b.year) || 0));
    if (fromMap.length) return fromMap;
  }
  const keyed = [];
  for (const [key, val] of Object.entries(source)) {
    const year = fixedYearFromKey(key);
    if (year == null || !isYearRow(val)) continue;
    keyed.push({ ...val, year: val.year != null && val.year !== '' ? val.year : year });
  }
  keyed.sort((a, b) => (Number(a.year) || 0) - (Number(b.year) || 0));
  return keyed;
}

export function inferMostRecentYear(years, fallback) {
  let max = null;
  for (const row of years || []) {
    if (String(row?.year).toUpperCase() === 'YTD') continue;
    const n = validYear(row?.year);
    if (n == null) continue;
    if (max == null || n > max) max = n;
  }
  return max == null ? fallback : max;
}

function defaultBlankBs() {
  return { cash: '', ar: '', inv: '', ca: '', ta: '', ap: '', cl: '', tl: '', nw: '', capex: '' };
}

function blankFactories(factories = {}) {
  return {
    blankYear: factories.blankYear || (yr => ({ year: yr })),
    blankBs: factories.blankBs || defaultBlankBs,
  };
}

/**
 * Rebuild the visible columns so they count back from mostRecentYear.
 * A row is kept on its calendar year. Columns that leave the window stay
 * in yearArchive so switching 5 → 3 → 5 does not drop what was typed.
 */
export function applyYearWindow(state, mostRecentYear, lookback, factories) {
  const { blankYear, blankBs } = blankFactories(factories);
  const source = state && typeof state === 'object' ? state : {};
  const end = validYear(mostRecentYear);
  const lb = normalizeLookback(lookback);
  if (end == null) return { ...source, lookback: lb };
  const window = yearWindow(end, lb);
  const archive = { ...(source.yearArchive || {}) };
  const oldYears = yearsFromSaved({ years: source.years });
  const oldBs = Array.isArray(source.bs) ? source.bs : [];
  oldYears.forEach((row, i) => {
    if (String(row?.year).toUpperCase() === 'YTD') return;
    const n = validYear(row?.year);
    if (n == null) return;
    archive[n] = { year: { ...row, year: n }, bs: oldBs[i] ? { ...oldBs[i] } : blankBs() };
  });
  const years = window.map(yr => {
    const saved = archive[yr] && archive[yr].year;
    return saved ? { ...saved, year: yr } : blankYear(yr);
  });
  const bs = window.map(yr => (archive[yr] && archive[yr].bs ? { ...archive[yr].bs } : blankBs()));
  return {
    ...source,
    mostRecentYear: end,
    lookback: lb,
    years,
    bs,
    yearArchive: archive,
  };
}

function explicitLookback(source) {
  if (!source || !Object.prototype.hasOwnProperty.call(source, 'lookback')) return null;
  if (source.lookback === 3 || source.lookback === 5 || source.lookback === '3' || source.lookback === '5') {
    return normalizeLookback(source.lookback);
  }
  return null;
}

function alignBs(bs, count, blankBs) {
  const src = Array.isArray(bs) ? bs : [];
  const next = [];
  for (let i = 0; i < count; i += 1) next.push(src[i] ? src[i] : blankBs());
  return next;
}

/**
 * Open a saved deal on the same years it was saved with.
 * Missing mostRecentYear is the newest saved year, not "today".
 * Missing lookback stays 3 so a 3-year deal's weighted SDE does not move.
 * Both fields already saved, and a window that no longer matches, are
 * rebuilt by calendar year so values stay on the year they were entered.
 */
export function migrateDealYears(state, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const fallback = priorCalendarYear(now);
  const source = state && typeof state === 'object' ? { ...state } : {};
  const saved = yearsFromSaved(source);
  const explicitRecent = Object.prototype.hasOwnProperty.call(source, 'mostRecentYear')
    ? validYear(source.mostRecentYear)
    : null;
  const explicitLb = explicitLookback(source);
  const { blankYear, blankBs } = blankFactories(options);

  if (!saved.length && explicitRecent == null && explicitLb == null) {
    return applyYearWindow({ ...source, years: [], bs: source.bs, yearArchive: {} }, fallback, 3, { blankYear, blankBs });
  }

  const mostRecentYear = explicitRecent != null ? explicitRecent : inferMostRecentYear(saved, fallback);
  const lookback = explicitLb != null ? explicitLb : 3;

  if (explicitRecent == null || explicitLb == null) {
    return {
      ...source,
      years: saved,
      bs: alignBs(source.bs, saved.length, blankBs),
      mostRecentYear,
      lookback,
      yearArchive: source.yearArchive && typeof source.yearArchive === 'object' ? source.yearArchive : {},
    };
  }

  const expected = yearWindow(mostRecentYear, lookback);
  const actual = saved
    .filter(row => String(row.year).toUpperCase() !== 'YTD')
    .map(row => Number(row.year));
  const matches = actual.length === expected.length && actual.every((n, i) => n === expected[i]);
  if (matches) {
    return {
      ...source,
      years: saved,
      mostRecentYear,
      lookback,
      yearArchive: source.yearArchive && typeof source.yearArchive === 'object' ? source.yearArchive : {},
    };
  }
  return applyYearWindow({ ...source, years: saved }, mostRecentYear, lookback, { blankYear, blankBs });
}
