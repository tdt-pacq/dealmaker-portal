// Accessible financial number colors from Commission Calculator PR #43.
// Positive calculated dollars: green. Any negative calculated number: red.
// Inputs, zeros, and non-negative non-money figures: portal ink.

export const FIN_INK = '#1c1917';
export const FIN_POS = '#166534';
export const FIN_NEG = '#b91c1c';

export function finMoneyColor(n, { deduction = false } = {}) {
  const v = Number(n);
  if (!Number.isFinite(v) || v === 0) return FIN_INK;
  if (deduction || v < 0) return FIN_NEG;
  return FIN_POS;
}

export function finPctColor(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v >= 0) return FIN_INK;
  return FIN_NEG;
}

export function parseFinNumber(text) {
  if (text == null) return null;
  const s = String(text).trim();
  if (!s || s === '—' || s === '-' || s === 'N/A') return null;
  const negative = s.startsWith('-') || s.startsWith('(') || s.startsWith('−') || s.includes('-$');
  const n = parseFloat(s.replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(n)) return null;
  return negative ? -Math.abs(n) : n;
}

export function finFormattedColor(text, { calculated = true, money } = {}) {
  const s = String(text ?? '').trim();
  if (!s || s === '—') return FIN_INK;
  const isMoney = /\$/.test(s) || /^\(.*\)$/.test(s);
  const n = parseFinNumber(s);
  if (n == null) return FIN_INK;
  if (!isMoney || money === false) return finPctColor(n);
  if (!calculated) return FIN_INK;
  return finMoneyColor(n);
}

export function isCalculatedSpreadRow(label, bold, isSde) {
  if (bold || isSde) return true;
  return label === 'Add-Backs' || label === 'Rent adjustment';
}
