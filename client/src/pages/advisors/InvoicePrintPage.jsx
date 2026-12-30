import React, { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { fetchInvoice } from '../../api';
import {
  PAYMENT_INSTRUCTIONS,
  agreementReference,
  formatInvoiceMoney,
  formatInvoicePct,
  formatLongDate,
  invoiceLineTotal,
} from '@shared/invoiceMath.mjs';
import './invoices.css';

function PrintRow({ label, value }) {
  if (!String(value || '').trim()) return null;
  return (
    <div>
      {label ? <span className="invoice-print-k">{label} </span> : null}
      {value}
    </div>
  );
}

export default function InvoicePrintPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const [invoice, setInvoice] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchInvoice(id)
      .then((res) => { if (!cancelled) setInvoice(res.data); })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.error || 'Could not load invoice'); });
    return () => { cancelled = true; };
  }, [id]);

  useEffect(() => {
    if (invoice && params.get('autoprint') === '1') {
      const t = setTimeout(() => window.print(), 250);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [invoice, params]);

  const total = invoice
    ? (invoice.line_total != null ? invoice.line_total : invoiceLineTotal({
      purchasePrice: invoice.purchase_price,
      commissionPct: invoice.commission_pct,
      minCommission: invoice.min_commission,
    }))
    : 0;

  const agreement = invoice ? agreementReference({
    agreementParagraph: invoice.agreement_paragraph,
    agreementDate: invoice.agreement_date,
  }) : '';

  return (
    <div className="invoice-print-shell">
      <div className="invoice-print-toolbar">
        <Link to={invoice ? `/invoices/${invoice.id}` : '/invoices'} className="btn-ghost invoice-print-back">Back to invoice</Link>
        <button type="button" className="btn-primary" onClick={() => window.print()} disabled={!invoice}>
          Download PDF
        </button>
      </div>
      {error ? <div className="alert alert-error">{error}</div> : null}
      {!invoice && !error ? <div className="card-body">Loading invoice…</div> : null}
      {invoice ? (
        <article className="invoice-print-doc">
          <div className="invoice-print-brand">
            <img src="/phoenix-icon.svg" alt="" width="42" height="48" />
            <div className="invoice-print-wordmark">Peterson Acquisitions</div>
          </div>
          <div className="invoice-print-title-row">
            <h1>INVOICE</h1>
            <div className="invoice-print-meta">
              <div><span className="invoice-print-k">Invoice number</span>{invoice.invoice_number}</div>
              <div><span className="invoice-print-k">Invoice date</span>{formatLongDate(invoice.invoice_date)}</div>
              <div><span className="invoice-print-k">Due terms</span>{invoice.due_terms || 'Due at closing'}</div>
            </div>
          </div>
          <div className="invoice-print-cols">
            <div>
              <h2>Bill to</h2>
              <PrintRow value={invoice.bill_to_contact} />
              <PrintRow value={invoice.bill_to_company} />
              <PrintRow value={invoice.bill_to_street} />
              <PrintRow value={invoice.bill_to_city_state_zip} />
              <PrintRow value={invoice.bill_to_phone} />
              <PrintRow value={invoice.bill_to_email} />
              <PrintRow label="File" value={invoice.closing_file_number} />
            </div>
            <div>
              <h2>Deal info</h2>
              <PrintRow label="Broker" value={invoice.broker_legal_name} />
              <PrintRow label="Business" value={invoice.business_name} />
              <PrintRow label="Seller" value={invoice.seller_legal_entity} />
              <PrintRow label="Buyer" value={invoice.buyer_legal_entity} />
              <PrintRow label="Expected closing" value={formatLongDate(invoice.expected_closing_date)} />
            </div>
          </div>
          <table className="invoice-print-table">
            <thead>
              <tr>
                <th>Description</th>
                <th className="num">Purchase Price</th>
                <th className="num">Commission %</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{invoice.line_description || 'Broker Commission'}</td>
                <td className="num">{formatInvoiceMoney(invoice.purchase_price)}</td>
                <td className="num">{formatInvoicePct(invoice.commission_pct)}</td>
                <td className="num">{formatInvoiceMoney(total)}</td>
              </tr>
            </tbody>
          </table>
          {agreement ? <p className="invoice-print-note">{agreement}</p> : null}
          {invoice.notes ? <p className="invoice-print-note">{invoice.notes}</p> : null}
          <div className="invoice-print-pay">{PAYMENT_INSTRUCTIONS}</div>
          <div className="invoice-print-balance">
            <div>Balance Due</div>
            <div className="num">{formatInvoiceMoney(total)}</div>
          </div>
          <div className="invoice-print-footer">Peterson Acquisitions · petersonacquisitions.com</div>
        </article>
      ) : null}
    </div>
  );
}
