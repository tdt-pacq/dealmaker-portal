/**
 * Closing invoice persistence.
 *
 * Any signed-in portal user can create and view invoices. Numbers are assigned
 * here, inside a SQLite transaction, so two saves cannot receive the same
 * PACQ-YYYY-NNN value. Sequence restarts at 001 each invoice-date year.
 */

const { v4: uuidv4 } = require('uuid');
const { getDb } = require('./database');
const {
  DEFAULT_BROKER_LEGAL_NAME,
  DEFAULT_DUE_TERMS,
  DEFAULT_LINE_DESCRIPTION,
  invoiceLineTotal,
  roundCents,
  yearFromInvoiceDate,
  formatInvoiceNumber,
  todayIsoDate,
  isInvoiceStatus,
} = require('../shared/invoiceMath.mjs');

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

function bad(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function notFound() {
  const err = new Error('Invoice not found');
  err.status = 404;
  return err;
}

function cleanText(value, max) {
  if (value == null) return '';
  return String(value).trim().slice(0, max);
}

function cleanDate(value, { required = false, field = 'Date' } = {}) {
  const text = String(value || '').trim();
  if (!text) {
    if (required) throw bad(`${field} is required`);
    return '';
  }
  if (!yearFromInvoiceDate(text)) throw bad(`${field} must be YYYY-MM-DD`);
  return text;
}

function cleanMoney(value, field) {
  if (value === '' || value == null) return 0;
  const n = Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 1e12) throw bad(`${field} must be a non-negative number`);
  return roundCents(n);
}

function cleanPct(value) {
  if (value === '' || value == null) return 0;
  const n = Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(n) || n < 0 || n > 100) throw bad('Commission % must be between 0 and 100');
  return roundCents(n);
}

function cleanStatus(value) {
  const status = String(value || 'draft').trim().toLowerCase();
  if (!isInvoiceStatus(status)) throw bad('Status must be Draft, Sent, or Paid');
  return status;
}

function assertId(id) {
  const text = String(id || '');
  if (!ID_RE.test(text)) throw bad('Invalid id');
  return text;
}

function normalizePayload(body = {}) {
  const invoice_date = cleanDate(body.invoice_date || todayIsoDate(), { required: true, field: 'Invoice date' });
  const purchase_price = cleanMoney(body.purchase_price, 'Purchase price');
  const commission_pct = cleanPct(body.commission_pct);
  const min_commission = cleanMoney(body.min_commission, 'Minimum commission');
  const line_total = invoiceLineTotal({
    purchasePrice: purchase_price,
    commissionPct: commission_pct,
    minCommission: min_commission,
  });

  return {
    invoice_date,
    status: cleanStatus(body.status),
    due_terms: cleanText(body.due_terms, 200) || DEFAULT_DUE_TERMS,
    bill_to_contact: cleanText(body.bill_to_contact, 200),
    bill_to_company: cleanText(body.bill_to_company, 200),
    bill_to_street: cleanText(body.bill_to_street, 200),
    bill_to_city_state_zip: cleanText(body.bill_to_city_state_zip, 200),
    bill_to_phone: cleanText(body.bill_to_phone, 50),
    bill_to_email: cleanText(body.bill_to_email, 200),
    closing_file_number: cleanText(body.closing_file_number, 80),
    broker_legal_name: cleanText(body.broker_legal_name, 200) || DEFAULT_BROKER_LEGAL_NAME,
    business_name: cleanText(body.business_name, 200),
    seller_legal_entity: cleanText(body.seller_legal_entity, 200),
    buyer_legal_entity: cleanText(body.buyer_legal_entity, 200),
    expected_closing_date: cleanDate(body.expected_closing_date, { field: 'Expected closing date' }),
    line_description: cleanText(body.line_description, 200) || DEFAULT_LINE_DESCRIPTION,
    purchase_price,
    commission_pct,
    min_commission,
    line_total,
    agreement_date: cleanDate(body.agreement_date, { field: 'Engagement agreement date' }),
    agreement_paragraph: cleanText(body.agreement_paragraph, 80),
    notes: cleanText(body.notes, 4000),
  };
}

function rowToInvoice(row) {
  if (!row) return null;
  return {
    id: row.id,
    invoice_number: row.invoice_number,
    invoice_date: row.invoice_date,
    status: row.status,
    due_terms: row.due_terms,
    bill_to_contact: row.bill_to_contact,
    bill_to_company: row.bill_to_company,
    bill_to_street: row.bill_to_street,
    bill_to_city_state_zip: row.bill_to_city_state_zip,
    bill_to_phone: row.bill_to_phone,
    bill_to_email: row.bill_to_email,
    closing_file_number: row.closing_file_number,
    broker_legal_name: row.broker_legal_name,
    business_name: row.business_name,
    seller_legal_entity: row.seller_legal_entity,
    buyer_legal_entity: row.buyer_legal_entity,
    expected_closing_date: row.expected_closing_date,
    line_description: row.line_description,
    purchase_price: row.purchase_price,
    commission_pct: row.commission_pct,
    min_commission: row.min_commission,
    line_total: row.line_total,
    agreement_date: row.agreement_date,
    agreement_paragraph: row.agreement_paragraph,
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
    created_by_user_id: row.created_by_user_id,
    created_by_display_name: row.created_by_display_name,
  };
}

function nextInvoiceNumber(db, invoiceDate) {
  const year = yearFromInvoiceDate(invoiceDate);
  if (!year) throw bad('Invoice date must be YYYY-MM-DD');
  const current = db.prepare('SELECT last_seq FROM invoice_sequences WHERE year = ?').get(year);
  const seq = current ? current.last_seq + 1 : 1;
  if (current) {
    db.prepare('UPDATE invoice_sequences SET last_seq = ? WHERE year = ?').run(seq, year);
  } else {
    db.prepare('INSERT INTO invoice_sequences (year, last_seq) VALUES (?, ?)').run(year, seq);
  }
  return formatInvoiceNumber(year, seq);
}

function listInvoices() {
  return getDb()
    .prepare('SELECT * FROM invoices ORDER BY invoice_date DESC, invoice_number DESC')
    .all()
    .map(rowToInvoice);
}

function getInvoice(id) {
  const row = getDb().prepare('SELECT * FROM invoices WHERE id = ?').get(assertId(id));
  if (!row) throw notFound();
  return rowToInvoice(row);
}

function createInvoice(body, user) {
  const data = normalizePayload(body);
  const db = getDb();
  const now = new Date().toISOString();
  const id = uuidv4();

  const insert = db.transaction(() => {
    const invoice_number = nextInvoiceNumber(db, data.invoice_date);
    db.prepare(`
      INSERT INTO invoices (
        id, invoice_number, invoice_date, status, due_terms,
        bill_to_contact, bill_to_company, bill_to_street, bill_to_city_state_zip,
        bill_to_phone, bill_to_email, closing_file_number,
        broker_legal_name, business_name, seller_legal_entity, buyer_legal_entity,
        expected_closing_date, line_description, purchase_price, commission_pct,
        min_commission, line_total, agreement_date, agreement_paragraph, notes,
        created_at, updated_at, created_by_user_id, created_by_display_name
      ) VALUES (
        @id, @invoice_number, @invoice_date, @status, @due_terms,
        @bill_to_contact, @bill_to_company, @bill_to_street, @bill_to_city_state_zip,
        @bill_to_phone, @bill_to_email, @closing_file_number,
        @broker_legal_name, @business_name, @seller_legal_entity, @buyer_legal_entity,
        @expected_closing_date, @line_description, @purchase_price, @commission_pct,
        @min_commission, @line_total, @agreement_date, @agreement_paragraph, @notes,
        @created_at, @updated_at, @created_by_user_id, @created_by_display_name
      )
    `).run({
      id,
      invoice_number,
      ...data,
      created_at: now,
      updated_at: now,
      created_by_user_id: user?.id || null,
      created_by_display_name: user?.display_name || null,
    });
    return invoice_number;
  });

  insert();
  return getInvoice(id);
}

function updateInvoice(id, body) {
  const existing = getInvoice(id);
  const data = normalizePayload({ ...existing, ...body, invoice_date: body.invoice_date || existing.invoice_date });
  const now = new Date().toISOString();
  getDb().prepare(`
    UPDATE invoices SET
      invoice_date = @invoice_date,
      status = @status,
      due_terms = @due_terms,
      bill_to_contact = @bill_to_contact,
      bill_to_company = @bill_to_company,
      bill_to_street = @bill_to_street,
      bill_to_city_state_zip = @bill_to_city_state_zip,
      bill_to_phone = @bill_to_phone,
      bill_to_email = @bill_to_email,
      closing_file_number = @closing_file_number,
      broker_legal_name = @broker_legal_name,
      business_name = @business_name,
      seller_legal_entity = @seller_legal_entity,
      buyer_legal_entity = @buyer_legal_entity,
      expected_closing_date = @expected_closing_date,
      line_description = @line_description,
      purchase_price = @purchase_price,
      commission_pct = @commission_pct,
      min_commission = @min_commission,
      line_total = @line_total,
      agreement_date = @agreement_date,
      agreement_paragraph = @agreement_paragraph,
      notes = @notes,
      updated_at = @updated_at
    WHERE id = @id
  `).run({
    id: existing.id,
    ...data,
    updated_at: now,
  });
  return getInvoice(existing.id);
}

function updateInvoiceStatus(id, status) {
  const existing = getInvoice(id);
  const next = cleanStatus(status);
  getDb().prepare('UPDATE invoices SET status = ?, updated_at = ? WHERE id = ?')
    .run(next, new Date().toISOString(), existing.id);
  return getInvoice(existing.id);
}

module.exports = {
  listInvoices,
  getInvoice,
  createInvoice,
  updateInvoice,
  updateInvoiceStatus,
  nextInvoiceNumber,
  normalizePayload,
};
