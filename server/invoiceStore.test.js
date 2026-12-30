const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dbFile = path.join(os.tmpdir(), `pacq-invoices-${process.pid}.db`);
for (const suffix of ['', '-shm', '-wal']) {
  try { fs.unlinkSync(dbFile + suffix); } catch (_) { /* fresh file */ }
}
process.env.DB_PATH = dbFile;
process.env.NODE_ENV = 'test';

const store = require('./invoiceStore');
const { getDb } = require('./database');

function draft(overrides = {}) {
  return {
    invoice_date: '2027-01-15',
    status: 'draft',
    due_terms: 'Due at closing',
    bill_to_company: 'ATA National Title Group',
    business_name: 'Woodstock Furniture',
    seller_legal_entity: 'WOODSTOCK FURNITURE LLC',
    buyer_legal_entity: 'WOODSTOCK HOLDINGS LLC',
    purchase_price: 5000000,
    commission_pct: 10,
    ...overrides,
  };
}

test('invoice numbers use PACQ-YYYY-NNN from the invoice date year', () => {
  const first = store.createInvoice(draft({ invoice_date: '2027-02-01' }), { display_name: 'Michael' });
  assert.equal(first.invoice_number, 'PACQ-2027-001');
  assert.match(first.invoice_number, /^PACQ-\d{4}-\d{3}$/);
  assert.equal(first.line_total, 500000);
  assert.equal(first.broker_legal_name, 'Peterson Acquisitions');
});

test('saving an existing invoice keeps its stored broker legal name', () => {
  const created = store.createInvoice(draft({
    invoice_date: '2027-04-01',
    broker_legal_name: 'Peterson LAMPS HQ LLC dba Peterson Acquisitions',
  }));
  const updated = store.updateInvoice(created.id, {
    ...created,
    bill_to_company: 'Updated Title',
  });
  assert.equal(updated.broker_legal_name, 'Peterson LAMPS HQ LLC dba Peterson Acquisitions');
});

test('sequence restarts at 001 each year and keeps going within a year', () => {
  const a = store.createInvoice(draft({ invoice_date: '2027-03-01', business_name: 'Year keep 1' }));
  const b = store.createInvoice(draft({ invoice_date: '2026-12-31', business_name: 'Prior year' }));
  const c = store.createInvoice(draft({ invoice_date: '2027-03-02', business_name: 'Year keep 2' }));
  assert.equal(b.invoice_number, 'PACQ-2026-001');
  assert.equal(a.invoice_number.startsWith('PACQ-2027-'), true);
  assert.equal(c.invoice_number.startsWith('PACQ-2027-'), true);
  const seqA = Number(a.invoice_number.slice(-3));
  const seqC = Number(c.invoice_number.slice(-3));
  assert.equal(seqC, seqA + 1);
});

test('saved invoice numbers stay unique', () => {
  const numbers = [];
  for (let i = 0; i < 25; i += 1) {
    numbers.push(store.createInvoice(draft({
      invoice_date: '2028-06-01',
      business_name: `Deal ${i}`,
    })).invoice_number);
  }
  assert.equal(new Set(numbers).size, numbers.length);
  assert.deepEqual(numbers, numbers.slice().sort());
  const rows = getDb().prepare('SELECT invoice_number FROM invoices').all().map((r) => r.invoice_number);
  assert.equal(new Set(rows).size, rows.length);
});

test('updating an invoice does not assign a new number', () => {
  const created = store.createInvoice(draft({ invoice_date: '2029-01-01', business_name: 'Keep number' }));
  const updated = store.updateInvoice(created.id, {
    ...created,
    invoice_date: '2029-02-02',
    bill_to_company: 'Updated Title',
  });
  assert.equal(updated.invoice_number, created.invoice_number);
  assert.equal(updated.bill_to_company, 'Updated Title');
});

test('stored total uses the minimum commission floor when it applies', () => {
  const invoice = store.createInvoice(draft({
    invoice_date: '2030-01-01',
    purchase_price: 100000,
    commission_pct: 10,
    min_commission: 15000,
  }));
  assert.equal(invoice.line_total, 15000);
});

test('status can move among Draft, Sent, and Paid', () => {
  const invoice = store.createInvoice(draft({ invoice_date: '2031-01-01' }));
  assert.equal(store.updateInvoiceStatus(invoice.id, 'sent').status, 'sent');
  assert.equal(store.updateInvoiceStatus(invoice.id, 'paid').status, 'paid');
  assert.equal(store.updateInvoiceStatus(invoice.id, 'draft').status, 'draft');
});
