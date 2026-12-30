/**
 * Closing invoices
 *
 * GET    /api/invoices
 * POST   /api/invoices
 * GET    /api/invoices/:id
 * PUT    /api/invoices/:id
 * PATCH  /api/invoices/:id/status
 *
 * Auth: basic auth is applied to all /api routes in index.js. Any signed-in
 * portal user can create and view invoices.
 */

const express = require('express');
const store = require('../invoiceStore');

const router = express.Router();

function send(res, fn) {
  try {
    return fn();
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[Invoices]', err);
    return res.status(status).json({ error: status >= 500 ? 'Server error' : err.message });
  }
}

router.get('/', (req, res) => {
  send(res, () => res.json(store.listInvoices()));
});

router.post('/', (req, res) => {
  send(res, () => res.status(201).json(store.createInvoice(req.body || {}, req.user)));
});

router.get('/:id', (req, res) => {
  send(res, () => res.json(store.getInvoice(req.params.id)));
});

router.put('/:id', (req, res) => {
  send(res, () => res.json(store.updateInvoice(req.params.id, req.body || {})));
});

router.patch('/:id/status', (req, res) => {
  send(res, () => res.json(store.updateInvoiceStatus(req.params.id, req.body?.status)));
});

module.exports = router;
