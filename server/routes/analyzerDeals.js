'use strict';

const express = require('express');
const { listAnalyzerDeals, getAnalyzerDeal } = require('../analyzerLibrary');

const router = express.Router();

function readonlyOnly(req, res, next) {
  if (req.user?.role !== 'readonly') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}

function sendError(res, err) {
  const status = err.status || 500;
  if (status >= 500 && status !== 503) console.error('[Analyzer]', err.message);
  const hideDetail = status === 500 || status === 502;
  res.status(status).json({
    error: hideDetail ? 'Could not read analyzer deals' : (err.message || 'Could not read analyzer deals'),
  });
}

// Reads only. Writes are rejected for every account, including advisors,
// so this proxy cannot become a Firestore write path.
router.get('/deals', readonlyOnly, async (req, res) => {
  try {
    const result = await listAnalyzerDeals();
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

router.get('/deals/:id', readonlyOnly, async (req, res) => {
  try {
    const deal = await getAnalyzerDeal(req.params.id);
    res.json(deal);
  } catch (err) {
    sendError(res, err);
  }
});

router.all('/deals', (req, res) => {
  res.status(403).json({ error: 'Analyzer deals are read-only' });
});

router.all('/deals/:id', (req, res) => {
  res.status(403).json({ error: 'Analyzer deals are read-only' });
});

module.exports = router;
