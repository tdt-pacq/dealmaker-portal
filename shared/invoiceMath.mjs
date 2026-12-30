/**
 * Closing invoice math and display helpers.
 * Totals are gross commission only — never advisor splits or referral fees.
 */

const DEFAULT_BROKER_LEGAL_NAME = 'Peterson LAMPS HQ LLC dba Peterson Acquisitions';
const DEFAULT_DUE_TERMS = 'Due at closing';
const DEFAULT_LINE_DESCRIPTION = 'Broker Commission';
const PAYMENT_INSTRUCTIONS = 'Payable to Peterson Acquisitions at closing. W-9 available upon request.';
const INVOICE_STATUSES = ['draft', 'sent', 'paid'];

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function parseMoney(value) {
  if (value === '' || value == null) return 0;
  const n = Number(String(value).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function roundCents(n) {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

/**
 * Line total = purchase price × commission %.
 * When a minimum commission floor is in effect and exceeds that product,
 * the floor (calculator GCI) is the total.
 */
function invoiceLineTotal({ purchasePrice, commissionPct, minCommission } = {}) {
  const price = parseMoney(purchasePrice);
  const pct = parseMoney(commissionPct);
  const floor = parseMoney(minCommission);
  const raw = roundCents(price * (pct / 100));
  if (floor > 0 && floor > raw) return roundCents(floor);
  return raw;
}

function floorApplied({ purchasePrice, commissionPct, minCommission } = {}) {
  const price = parseMoney(purchasePrice);
  const pct = parseMoney(commissionPct);
  const floor = parseMoney(minCommission);
  const raw = roundCents(price * (pct / 100));
  return floor > 0 && floor > raw;
}

function formatInvoiceMoney(value) {
  const n = roundCents(parseMoney(value));
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.abs(n).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatInvoicePct(value) {
  const n = parseMoney(value);
  if (!Number.isFinite(n)) return '0%';
  const text = Number.isInteger(n) ? String(n) : String(roundCents(n));
  return `${text}%`;
}

function yearFromInvoiceDate(dateStr) {
  const match = /^(\d{4})-\d{2}-\d{2}$/.exec(String(dateStr || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  return year;
}

function formatInvoiceNumber(year, seq) {
  const y = Number(year);
  const n = Number(seq);
  if (!Number.isInteger(y) || !Number.isInteger(n) || n < 1) {
    throw new Error('Invalid invoice number parts');
  }
  return `PACQ-${y}-${String(n).padStart(3, '0')}`;
}

function todayIsoDate(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatLongDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!match) return '';
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return '';
  return `${month} ${Number(match[3])}, ${match[1]}`;
}

function formatShortDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!match) return '—';
  return `${Number(match[2])}/${Number(match[3])}/${match[1]}`;
}

function agreementReference({ agreementParagraph, agreementDate } = {}) {
  const paragraph = String(agreementParagraph || '').trim();
  const date = formatLongDate(agreementDate);
  if (!paragraph && !date) return '';
  if (paragraph && date) {
    return `Pursuant to Paragraph ${paragraph} of the Engagement Agreement dated ${date}.`;
  }
  if (paragraph) {
    return `Pursuant to Paragraph ${paragraph} of the Engagement Agreement.`;
  }
  return `Pursuant to the Engagement Agreement dated ${date}.`;
}

function statusLabel(status) {
  const key = String(status || '').toLowerCase();
  if (key === 'sent') return 'Sent';
  if (key === 'paid') return 'Paid';
  return 'Draft';
}

function isInvoiceStatus(status) {
  return INVOICE_STATUSES.includes(String(status || '').toLowerCase());
}

function emptyInvoiceDraft(overrides = {}) {
  return {
    invoice_date: todayIsoDate(),
    status: 'draft',
    due_terms: DEFAULT_DUE_TERMS,
    bill_to_contact: '',
    bill_to_company: '',
    bill_to_street: '',
    bill_to_city_state_zip: '',
    bill_to_phone: '',
    bill_to_email: '',
    closing_file_number: '',
    broker_legal_name: DEFAULT_BROKER_LEGAL_NAME,
    business_name: '',
    seller_legal_entity: '',
    buyer_legal_entity: '',
    expected_closing_date: '',
    line_description: DEFAULT_LINE_DESCRIPTION,
    purchase_price: '',
    commission_pct: '',
    min_commission: '',
    agreement_date: '',
    agreement_paragraph: '',
    notes: '',
    ...overrides,
  };
}

export {
  DEFAULT_BROKER_LEGAL_NAME,
  DEFAULT_DUE_TERMS,
  DEFAULT_LINE_DESCRIPTION,
  PAYMENT_INSTRUCTIONS,
  INVOICE_STATUSES,
  parseMoney,
  roundCents,
  invoiceLineTotal,
  floorApplied,
  formatInvoiceMoney,
  formatInvoicePct,
  yearFromInvoiceDate,
  formatInvoiceNumber,
  todayIsoDate,
  formatLongDate,
  formatShortDate,
  agreementReference,
  statusLabel,
  isInvoiceStatus,
  emptyInvoiceDraft,
};
