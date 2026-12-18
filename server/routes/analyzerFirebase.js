/**
 * GET /api/analyzer/firebase-token
 * Mint a Firebase custom token for the signed-in portal user so the Market
 * Price Analyzer can call signInWithCustomToken. Portal Basic Auth is applied
 * to all /api routes in index.js before this router runs.
 */

const express = require('express');
const { mintPortalFirebaseToken, FirebaseTokenConfigError } = require('../firebaseCustomToken');

const router = express.Router();

router.get('/firebase-token', (req, res) => {
  if (!req.user?.id) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    const minted = mintPortalFirebaseToken(req.user);
    res.set('Cache-Control', 'no-store');
    return res.json(minted);
  } catch (err) {
    if (err instanceof FirebaseTokenConfigError || err?.code === 'FIREBASE_TOKEN_CONFIG') {
      return res.status(503).json({ error: 'Market Price Analyzer sign-in is not configured.' });
    }
    console.error('[analyzer] custom token failed:', err && err.message ? err.message : err);
    return res.status(500).json({ error: 'Could not sign in to the Market Price Analyzer.' });
  }
});

module.exports = router;
