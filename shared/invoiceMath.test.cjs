const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_BROKER_LEGAL_NAME,
  emptyInvoiceDraft,
  invoiceLineTotal,
  floorApplied,
  formatInvoiceMoney,
  formatInvoiceNumber,
  agreementReference,
  yearFromInvoiceDate,
} = require('./invoiceMath.mjs');
const { buildInvoicePrintHtml } = require('./invoicePrint.mjs');

test('line total is price times commission percent', () => {
  assert.equal(invoiceLineTotal({ purchasePrice: 5000000, commissionPct: 10 }), 500000);
  assert.equal(invoiceLineTotal({ purchasePrice: '1,200,000', commissionPct: '8.5' }), 102000);
  assert.equal(invoiceLineTotal({ purchasePrice: 0, commissionPct: 10 }), 0);
});

test('minimum commission floor replaces price times rate when it applies', () => {
  const input = { purchasePrice: 100000, commissionPct: 10, minCommission: 15000 };
  assert.equal(invoiceLineTotal(input), 15000);
  assert.equal(floorApplied(input), true);
  assert.equal(invoiceLineTotal({ purchasePrice: 200000, commissionPct: 10, minCommission: 15000 }), 20000);
  assert.equal(floorApplied({ purchasePrice: 200000, commissionPct: 10, minCommission: 15000 }), false);
});

test('invoice money formatting keeps cents', () => {
  assert.equal(formatInvoiceMoney(500000), '$500,000.00');
  assert.equal(formatInvoiceMoney(5000000), '$5,000,000.00');
});

test('invoice number format is PACQ-YYYY-NNN', () => {
  assert.equal(formatInvoiceNumber(2027, 1), 'PACQ-2027-001');
  assert.equal(formatInvoiceNumber(2026, 12), 'PACQ-2026-012');
  assert.equal(yearFromInvoiceDate('2027-03-04'), 2027);
});

test('agreement reference matches the closing sentence', () => {
  assert.equal(
    agreementReference({ agreementParagraph: 'Three', agreementDate: '2024-05-24' }),
    'Pursuant to Paragraph Three of the Engagement Agreement dated May 24, 2024.'
  );
});

test('new invoice drafts default the broker legal name to Peterson Acquisitions', () => {
  assert.equal(DEFAULT_BROKER_LEGAL_NAME, 'Peterson Acquisitions');
  assert.equal(emptyInvoiceDraft().broker_legal_name, 'Peterson Acquisitions');
});

test('print view shows gross commission only and omits leftover template rows', () => {
  const html = buildInvoicePrintHtml({
    invoice_number: 'PACQ-2027-001',
    invoice_date: '2027-01-15',
    due_terms: 'Due at closing',
    bill_to_contact: 'Sara Webb or Closing Team Member',
    bill_to_company: 'ATA National Title Group',
    bill_to_street: '1298 N. State St.',
    bill_to_city_state_zip: 'Greenfield, IN 46140',
    bill_to_phone: '317-477-7545',
    bill_to_email: 'swebb@atatitle.com',
    broker_legal_name: 'Peterson Acquisitions',
    business_name: 'Woodstock Furniture',
    seller_legal_entity: 'WOODSTOCK FURNITURE LLC',
    buyer_legal_entity: 'WOODSTOCK HOLDINGS LLC',
    line_description: 'Broker Commission',
    purchase_price: 5000000,
    commission_pct: 10,
    line_total: 500000,
    agreement_paragraph: 'Three',
    agreement_date: '2024-05-24',
  });

  assert.match(html, /Peterson Acquisitions/);
  assert.match(html, /PACQ-2027-001/);
  assert.match(html, /\$500,000\.00/);
  assert.match(html, /\$5,000,000\.00/);
  assert.match(html, /Payable to Peterson Acquisitions at closing\. W-9 available upon request\./);
  assert.match(html, /Pursuant to Paragraph Three of the Engagement Agreement dated May 24, 2024\./);
  assert.match(html, /petersonacquisitions\.com/);
  assert.match(html, /Balance Due/);
  assert.doesNotMatch(html, /The Deal Team/i);
  assert.doesNotMatch(html, /advisor net|referral|brokerage retention|team split/i);
  assert.doesNotMatch(html, /SHIPPING|DISCOUNT|TAX RATE|SUBTOTAL LESS/i);
  assert.doesNotMatch(html, /\bABA\b|\bSWIFT\b|routing|account number|\bwire\b/i);
  const logoIndex = html.indexOf('<img');
  const wordmarkIndex = html.indexOf('Peterson Acquisitions');
  assert.ok(logoIndex >= 0 && logoIndex < wordmarkIndex);
});
