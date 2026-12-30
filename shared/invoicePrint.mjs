/**
 * Print-friendly closing invoice HTML.
 * Gross commission only. No tax, discount, shipping, or empty placeholder rows.
 */

import {
  PAYMENT_INSTRUCTIONS,
  formatInvoiceMoney,
  formatInvoicePct,
  formatLongDate,
  agreementReference,
  invoiceLineTotal,
} from './invoiceMath.mjs';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function line(value) {
  const text = String(value || '').trim();
  return text ? `<div>${escapeHtml(text)}</div>` : '';
}

function labeled(label, value) {
  const text = String(value || '').trim();
  if (!text) return '';
  return `<div><span class="k">${escapeHtml(label)}</span> ${escapeHtml(text)}</div>`;
}

function buildInvoicePrintHtml(invoice = {}, { logoSrc = '/phoenix-icon.svg', autoPrint = false } = {}) {
  const total = invoice.line_total != null && invoice.line_total !== ''
    ? Number(invoice.line_total)
    : invoiceLineTotal({
      purchasePrice: invoice.purchase_price,
      commissionPct: invoice.commission_pct,
      minCommission: invoice.min_commission,
    });

  const agreement = agreementReference({
    agreementParagraph: invoice.agreement_paragraph,
    agreementDate: invoice.agreement_date,
  });
  const notes = String(invoice.notes || '').trim();
  const invoiceDate = formatLongDate(invoice.invoice_date) || escapeHtml(invoice.invoice_date || '');
  const closingDate = formatLongDate(invoice.expected_closing_date);
  const number = invoice.invoice_number || 'Assigned on save';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Invoice ${escapeHtml(number)}</title>
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #1c1917; }
  body {
    font-family: Georgia, 'Times New Roman', serif;
    padding: 48px 52px 40px;
    max-width: 816px;
    margin: 0 auto;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 22px;
  }
  .brand img { width: 42px; height: 48px; display: block; }
  .brand-name {
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #1c1917;
  }
  .title-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 24px;
    border-bottom: 2px solid #C4592F;
    padding-bottom: 12px;
    margin-bottom: 22px;
  }
  h1 {
    margin: 0;
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 28px;
    letter-spacing: 0.12em;
    font-weight: 700;
  }
  .meta { text-align: right; font-size: 13px; line-height: 1.55; }
  .meta .k {
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 10px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #57534e;
    display: block;
  }
  .cols {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 28px;
    margin-bottom: 26px;
  }
  .col h2 {
    margin: 0 0 8px;
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 11px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: #57534e;
    border-bottom: 1px solid #e6dfd6;
    padding-bottom: 6px;
  }
  .col { font-size: 13px; line-height: 1.5; min-width: 0; }
  .col .k {
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 10px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: #57534e;
    margin-right: 6px;
  }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 22px; }
  th, td {
    padding: 10px 12px;
    text-align: left;
    font-size: 13px;
    border-bottom: 1px solid #e6dfd6;
    vertical-align: baseline;
  }
  th {
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 10px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #57534e;
    font-weight: 700;
  }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; font-family: 'Courier New', monospace; color: #1c1917; }
  .note { font-size: 13px; line-height: 1.55; margin: 0 0 12px; }
  .pay {
    margin-top: 8px;
    padding: 12px 14px;
    border: 1px solid #e6dfd6;
    font-size: 13px;
    line-height: 1.5;
  }
  .balance {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 16px;
    margin-top: 22px;
    padding-top: 14px;
    border-top: 2px solid #1c1917;
  }
  .balance .label {
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 14px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .balance .amt {
    font-family: 'Courier New', monospace;
    font-size: 28px;
    font-weight: 700;
    color: #1c1917;
    font-variant-numeric: tabular-nums;
  }
  .footer {
    margin-top: 36px;
    padding-top: 12px;
    border-top: 1px solid #e6dfd6;
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 11px;
    color: #57534e;
    text-align: center;
  }
  @media print {
    body { padding: 0; max-width: none; }
    @page { margin: 0.6in; size: letter portrait; }
  }
</style>
</head>
<body>
  <div class="brand">
    <img src="${escapeHtml(logoSrc)}" alt="" width="42" height="48" />
    <div class="brand-name">Peterson Acquisitions</div>
  </div>
  <div class="title-row">
    <h1>INVOICE</h1>
    <div class="meta">
      <div><span class="k">Invoice number</span>${escapeHtml(number)}</div>
      <div><span class="k">Invoice date</span>${invoiceDate}</div>
      <div><span class="k">Due terms</span>${escapeHtml(invoice.due_terms || 'Due at closing')}</div>
    </div>
  </div>
  <div class="cols">
    <div class="col">
      <h2>Bill to</h2>
      ${line(invoice.bill_to_contact)}
      ${line(invoice.bill_to_company)}
      ${line(invoice.bill_to_street)}
      ${line(invoice.bill_to_city_state_zip)}
      ${line(invoice.bill_to_phone)}
      ${line(invoice.bill_to_email)}
      ${labeled('File', invoice.closing_file_number)}
    </div>
    <div class="col">
      <h2>Deal info</h2>
      ${labeled('Broker', invoice.broker_legal_name)}
      ${labeled('Business', invoice.business_name)}
      ${labeled('Seller', invoice.seller_legal_entity)}
      ${labeled('Buyer', invoice.buyer_legal_entity)}
      ${closingDate ? labeled('Expected closing', closingDate) : ''}
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Description</th>
        <th class="num">Purchase Price</th>
        <th class="num">Commission %</th>
        <th class="num">Total</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>${escapeHtml(invoice.line_description || 'Broker Commission')}</td>
        <td class="num">${formatInvoiceMoney(invoice.purchase_price)}</td>
        <td class="num">${formatInvoicePct(invoice.commission_pct)}</td>
        <td class="num">${formatInvoiceMoney(total)}</td>
      </tr>
    </tbody>
  </table>
  ${agreement ? `<p class="note">${escapeHtml(agreement)}</p>` : ''}
  ${notes ? `<p class="note">${escapeHtml(notes)}</p>` : ''}
  <div class="pay">${escapeHtml(PAYMENT_INSTRUCTIONS)}</div>
  <div class="balance">
    <div class="label">Balance Due</div>
    <div class="amt">${formatInvoiceMoney(total)}</div>
  </div>
  <div class="footer">Peterson Acquisitions · petersonacquisitions.com</div>
  ${autoPrint ? '<script>window.onload=function(){window.print();}</script>' : ''}
</body>
</html>`;
}

export { buildInvoicePrintHtml, escapeHtml };
