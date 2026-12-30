import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  createInvoice,
  fetchInvoice,
  fetchInvoices,
  updateInvoice,
  updateInvoiceStatus,
} from '../../api';
import { finMoneyColor, FIN_INK } from '../../finColors.js';
import {
  DEFAULT_BROKER_LEGAL_NAME,
  PAYMENT_INSTRUCTIONS,
  agreementReference,
  emptyInvoiceDraft,
  floorApplied,
  formatInvoiceMoney,
  formatShortDate,
  invoiceLineTotal,
  statusLabel,
} from '@shared/invoiceMath.mjs';
import './invoices.css';

const STATUSES = [
  ['draft', 'Draft'],
  ['sent', 'Sent'],
  ['paid', 'Paid'],
];

function Field({ label, children, span }) {
  return (
    <div className={`field-group${span ? ' span-2' : ''}`} style={{ marginBottom: 0 }}>
      <label>{label}</label>
      {children}
    </div>
  );
}

function InvoiceList() {
  const navigate = useNavigate();
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetchInvoices();
      setInvoices(res.data || []);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not load invoices');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const changeStatus = async (id, status) => {
    try {
      const res = await updateInvoiceStatus(id, status);
      setInvoices((rows) => rows.map((row) => (row.id === id ? res.data : row)));
    } catch (err) {
      setError(err.response?.data?.error || 'Could not update status');
    }
  };

  return (
    <div className="page-content invoices-page">
      <div className="page-header">
        <div>
          <div className="page-title">Invoices</div>
          <div className="page-subtitle">Closing invoices for title companies and closing attorneys.</div>
        </div>
        <div className="page-header-actions invoices-toolbar">
          <button type="button" className="btn-primary btn-lg" onClick={() => navigate('/invoices/new')}>
            New Invoice
          </button>
        </div>
      </div>

      {error ? <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div> : null}

      <div className="card">
        <div className="card-header">
          <span className="card-title">Saved invoices</span>
          <span style={{ fontSize: 12, color: '#57534e' }}>{loading ? 'Loading…' : `${invoices.length} total`}</span>
        </div>
        {loading ? (
          <div className="card-body" style={{ textAlign: 'center', color: '#57534e' }}>Loading invoices…</div>
        ) : invoices.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-icon">🧾</div>
            <div className="empty-state-title">No invoices yet</div>
            <p>Create a closing invoice here, or generate one from the Commission Calculator.</p>
          </div>
        ) : (
          <div className="invoices-table-wrap">
            <table className="data-table invoices-table">
              <thead>
                <tr>
                  <th>Invoice #</th>
                  <th>Date</th>
                  <th>Bill to</th>
                  <th>Business / seller</th>
                  <th className="num">Gross commission</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="nowrap">{invoice.invoice_number}</td>
                    <td className="nowrap">{formatShortDate(invoice.invoice_date)}</td>
                    <td>{invoice.bill_to_company || '—'}</td>
                    <td>{invoice.business_name || invoice.seller_legal_entity || '—'}</td>
                    <td className="num nowrap" style={{ color: finMoneyColor(invoice.line_total) }}>
                      {formatInvoiceMoney(invoice.line_total)}
                    </td>
                    <td className="nowrap">
                      <span className={`badge badge-${invoice.status === 'paid' ? 'closed' : invoice.status === 'sent' ? 'under_contract' : 'draft'}`}>
                        {statusLabel(invoice.status)}
                      </span>
                    </td>
                    <td>
                      <div className="invoices-actions">
                        <button type="button" className="btn-ghost btn-sm" onClick={() => navigate(`/invoices/${invoice.id}`)}>
                          Open
                        </button>
                        <button type="button" className="btn-ghost btn-sm" onClick={() => navigate(`/invoices/${invoice.id}/print`)}>
                          Download PDF
                        </button>
                        <select
                          aria-label={`Status for ${invoice.invoice_number}`}
                          value={invoice.status}
                          onChange={(e) => changeStatus(invoice.id, e.target.value)}
                        >
                          {STATUSES.map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </select>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function toForm(data = {}) {
  const draft = emptyInvoiceDraft(data);
  if (!Number(draft.min_commission)) draft.min_commission = '';
  if (draft.purchase_price === 0) draft.purchase_price = '';
  if (draft.commission_pct === 0) draft.commission_pct = '';
  return draft;
}

function InvoiceForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isNew = !id || id === 'new';
  const prefill = location.state?.prefill || null;

  const [form, setForm] = useState(() => emptyInvoiceDraft(prefill ? {
    business_name: prefill.business_name || '',
    purchase_price: prefill.purchase_price ?? '',
    commission_pct: prefill.commission_pct ?? '',
    min_commission: prefill.min_commission ?? '',
  } : {}));
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isNew) return undefined;
    let cancelled = false;
    setLoading(true);
    fetchInvoice(id)
      .then((res) => {
        if (cancelled) return;
        setForm(toForm(res.data));
        setInvoiceNumber(res.data.invoice_number || '');
        setError('');
      })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.error || 'Could not load invoice'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id, isNew]);

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const total = useMemo(() => invoiceLineTotal({
    purchasePrice: form.purchase_price,
    commissionPct: form.commission_pct,
    minCommission: form.min_commission,
  }), [form.purchase_price, form.commission_pct, form.min_commission]);

  const minInEffect = floorApplied({
    purchasePrice: form.purchase_price,
    commissionPct: form.commission_pct,
    minCommission: form.min_commission,
  });

  const agreement = agreementReference({
    agreementParagraph: form.agreement_paragraph,
    agreementDate: form.agreement_date,
  });

  const save = async (e) => {
    e?.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = { ...form };
      const res = isNew ? await createInvoice(payload) : await updateInvoice(id, payload);
      setInvoiceNumber(res.data.invoice_number);
      setForm(toForm(res.data));
      if (isNew) navigate(`/invoices/${res.data.id}`, { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save invoice');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="page-content invoices-page"><div className="card-body">Loading invoice…</div></div>;
  }

  return (
    <div className="page-content invoices-page">
      <div className="page-header">
        <div>
          <div className="page-title">{isNew ? 'New Invoice' : (invoiceNumber || 'Invoice')}</div>
          <div className="page-subtitle">Gross commission due to Peterson Acquisitions at closing.</div>
        </div>
        <div className="page-header-actions invoices-toolbar">
          <button type="button" className="btn-ghost" onClick={() => navigate('/invoices')}>Back to list</button>
          {!isNew && (
            <button type="button" className="btn-ghost" onClick={() => navigate(`/invoices/${id}/print`)}>
              Download PDF
            </button>
          )}
          <button type="button" className="btn-primary" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save invoice'}
          </button>
        </div>
      </div>

      {error ? <div className="alert alert-error" style={{ marginBottom: 16 }}>{error}</div> : null}

      <form onSubmit={save} className="stack">
        <div className="card invoice-span">
          <div className="card-header"><span className="card-title">Invoice</span></div>
          <div className="card-body invoice-fields">
            <Field label="Invoice date">
              <input type="date" value={form.invoice_date} onChange={(e) => set('invoice_date', e.target.value)} />
            </Field>
            <Field label="Invoice number">
              <input type="text" className="invoice-readonly" value={invoiceNumber || 'Assigned on save'} readOnly />
            </Field>
            <Field label="Status">
              <select value={form.status} onChange={(e) => set('status', e.target.value)}>
                {STATUSES.map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Field>
            <Field label="Due terms">
              <input type="text" value={form.due_terms} onChange={(e) => set('due_terms', e.target.value)} />
            </Field>
          </div>
        </div>

        <div className="invoice-form-grid">
          <div className="card">
            <div className="card-header"><span className="card-title">Bill to</span></div>
            <div className="card-body invoice-fields">
              <Field label="Contact name" span>
                <input type="text" value={form.bill_to_contact} onChange={(e) => set('bill_to_contact', e.target.value)} placeholder="Closing team member" />
              </Field>
              <Field label="Company" span>
                <input type="text" value={form.bill_to_company} onChange={(e) => set('bill_to_company', e.target.value)} placeholder="Title company or law firm" />
              </Field>
              <Field label="Street address" span>
                <input type="text" value={form.bill_to_street} onChange={(e) => set('bill_to_street', e.target.value)} />
              </Field>
              <Field label="City / state / ZIP" span>
                <input type="text" value={form.bill_to_city_state_zip} onChange={(e) => set('bill_to_city_state_zip', e.target.value)} />
              </Field>
              <Field label="Phone">
                <input type="tel" value={form.bill_to_phone} onChange={(e) => set('bill_to_phone', e.target.value)} />
              </Field>
              <Field label="Email">
                <input type="email" value={form.bill_to_email} onChange={(e) => set('bill_to_email', e.target.value)} />
              </Field>
              <Field label="Closing / escrow file number (optional)" span>
                <input type="text" value={form.closing_file_number} onChange={(e) => set('closing_file_number', e.target.value)} />
              </Field>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><span className="card-title">Deal info</span></div>
            <div className="card-body invoice-fields">
              <Field label="Broker legal name" span>
                <input type="text" value={form.broker_legal_name} onChange={(e) => set('broker_legal_name', e.target.value)} placeholder={DEFAULT_BROKER_LEGAL_NAME} />
              </Field>
              <Field label="Business name" span>
                <input type="text" value={form.business_name} onChange={(e) => set('business_name', e.target.value)} />
              </Field>
              <Field label="Seller legal entity" span>
                <input type="text" value={form.seller_legal_entity} onChange={(e) => set('seller_legal_entity', e.target.value)} />
              </Field>
              <Field label="Buyer legal entity" span>
                <input type="text" value={form.buyer_legal_entity} onChange={(e) => set('buyer_legal_entity', e.target.value)} />
              </Field>
              <Field label="Expected closing date" span>
                <input type="date" value={form.expected_closing_date} onChange={(e) => set('expected_closing_date', e.target.value)} />
              </Field>
            </div>
          </div>
        </div>

        <div className="card invoice-span">
          <div className="card-header"><span className="card-title">Line item</span></div>
          <div className="card-body">
            <div className="invoices-table-wrap">
              <table className="invoice-line-table">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th className="num">Purchase price</th>
                    <th className="num">Commission %</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <input type="text" value={form.line_description} onChange={(e) => set('line_description', e.target.value)} />
                    </td>
                    <td className="num">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={form.purchase_price}
                        onChange={(e) => set('purchase_price', e.target.value)}
                        style={{ color: FIN_INK }}
                      />
                    </td>
                    <td className="num">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={form.commission_pct}
                        onChange={(e) => set('commission_pct', e.target.value)}
                        style={{ color: FIN_INK }}
                      />
                    </td>
                    <td className="num" style={{ color: finMoneyColor(total), fontWeight: 700 }}>
                      {formatInvoiceMoney(total)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div className="invoice-fields" style={{ marginTop: 16 }}>
              <Field label="Minimum commission (optional floor)">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.min_commission}
                  onChange={(e) => set('min_commission', e.target.value)}
                  style={{ color: FIN_INK }}
                />
              </Field>
            </div>
            {minInEffect ? (
              <div style={{ marginTop: 8, fontSize: 12, color: '#57534e' }}>
                Minimum commission is in effect, so the total uses that floor.
              </div>
            ) : null}
            <div className="invoice-total-row" style={{ marginTop: 12, borderTop: '1px solid #e6dfd6' }}>
              <span>Balance Due</span>
              <span className="num" style={{ color: finMoneyColor(total) }}>{formatInvoiceMoney(total)}</span>
            </div>
          </div>
        </div>

        <div className="card invoice-span">
          <div className="card-header"><span className="card-title">Agreement and remarks</span></div>
          <div className="card-body invoice-fields">
            <Field label="Engagement agreement date">
              <input type="date" value={form.agreement_date} onChange={(e) => set('agreement_date', e.target.value)} />
            </Field>
            <Field label="Paragraph">
              <input type="text" value={form.agreement_paragraph} onChange={(e) => set('agreement_paragraph', e.target.value)} placeholder="Three" />
            </Field>
            {agreement ? (
              <div className="span-2" style={{ fontSize: 13, color: '#1c1917' }}>{agreement}</div>
            ) : null}
            <Field label="Notes / remarks (optional)" span>
              <textarea value={form.notes} onChange={(e) => set('notes', e.target.value)} />
            </Field>
            <div className="span-2" style={{ fontSize: 13, color: '#44403c' }}>{PAYMENT_INSTRUCTIONS}</div>
          </div>
        </div>
      </form>
    </div>
  );
}

export default function InvoicesApp() {
  const { id } = useParams();
  const location = useLocation();
  if (location.pathname === '/invoices') return <InvoiceList />;
  return <InvoiceForm key={id || 'new'} />;
}
