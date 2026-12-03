'use strict';

const crypto = require('crypto');

const PROJECT_ID = 'qsi-analyzer';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DATASTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
const LIST_LIMIT = 500;

let tokenCache = { token: '', exp: 0, email: '' };
let configWarn = '';

function warnOnce(message) {
  if (configWarn === message) return;
  configWarn = message;
  console.warn(message);
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function decodeValue(value) {
  if (!value || typeof value !== 'object') return null;
  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return Boolean(value.booleanValue);
  if ('integerValue' in value) {
    const n = Number(value.integerValue);
    return Number.isFinite(n) ? n : String(value.integerValue);
  }
  if ('doubleValue' in value) {
    const n = Number(value.doubleValue);
    return Number.isFinite(n) ? n : null;
  }
  if ('timestampValue' in value) {
    const ms = Date.parse(value.timestampValue);
    return Number.isFinite(ms) ? ms : null;
  }
  if ('mapValue' in value) return decodeFields(value.mapValue && value.mapValue.fields);
  if ('arrayValue' in value) {
    const values = value.arrayValue && Array.isArray(value.arrayValue.values)
      ? value.arrayValue.values
      : [];
    return values.map(decodeValue);
  }
  if ('geoPointValue' in value) return value.geoPointValue;
  if ('referenceValue' in value) return value.referenceValue;
  return null;
}

function decodeFields(fields) {
  const out = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [key, value] of Object.entries(fields)) {
    out[key] = decodeValue(value);
  }
  return out;
}

function documentId(name) {
  const text = String(name || '');
  const slash = text.lastIndexOf('/');
  return slash >= 0 ? text.slice(slash + 1) : text;
}

function decodeDocument(doc) {
  if (!doc || typeof doc !== 'object' || !doc.name) return null;
  const fields = decodeFields(doc.fields);
  return { id: documentId(doc.name), ...fields };
}

function summaryOf(deal) {
  return {
    id: deal.id,
    dealName: deal.dealName || deal.id,
    _savedBy: deal._savedBy || '',
    _savedByName: deal._savedByName || '',
    _savedAt: deal._savedAt ?? null,
  };
}

function parseServiceAccount(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  let jsonText = text;
  if (!text.startsWith('{')) {
    try {
      jsonText = Buffer.from(text, 'base64').toString('utf8');
    } catch {
      return null;
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!parsed || parsed.type !== 'service_account' || !parsed.client_email || !parsed.private_key) {
    return null;
  }
  if (parsed.project_id && parsed.project_id !== PROJECT_ID) {
    warnOnce('[Analyzer] Read-only library is off (service account is not for qsi-analyzer).');
    return null;
  }
  let privateKey = String(parsed.private_key);
  if (privateKey.includes('\\n')) privateKey = privateKey.replace(/\\n/g, '\n');
  return {
    projectId: PROJECT_ID,
    clientEmail: String(parsed.client_email),
    privateKey,
  };
}

function loadServiceAccount(env = process.env) {
  const raw = env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw || !String(raw).trim()) return null;
  const account = parseServiceAccount(raw);
  if (!account) {
    warnOnce('[Analyzer] Read-only library is off (FIREBASE_SERVICE_ACCOUNT_JSON could not be read).');
  }
  return account;
}

function signJwt(account, nowSec) {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64url(JSON.stringify({
    iss: account.clientEmail,
    scope: DATASTORE_SCOPE,
    aud: TOKEN_URL,
    iat: nowSec,
    exp: nowSec + 3600,
  }));
  const data = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(data);
  signer.end();
  return `${data}.${signer.sign(account.privateKey).toString('base64url')}`;
}

function libraryError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function assertDealId(id) {
  const text = String(id || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(text)) {
    throw libraryError(400, 'Invalid deal id');
  }
  return text;
}

async function accessToken(account, fetchImpl, nowMs) {
  const now = Math.floor(nowMs / 1000);
  if (tokenCache.token && tokenCache.email === account.clientEmail && tokenCache.exp - 60 > now) {
    return tokenCache.token;
  }
  const assertion = signJwt(account, now);
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!res.ok) {
    console.error(`[Analyzer] Token request failed (${res.status})`);
    throw libraryError(502, 'Could not read analyzer deals');
  }
  const body = await res.json();
  if (!body || typeof body.access_token !== 'string' || !body.access_token) {
    throw libraryError(502, 'Could not read analyzer deals');
  }
  const expiresIn = Number(body.expires_in) || 3600;
  tokenCache = {
    token: body.access_token,
    exp: now + expiresIn,
    email: account.clientEmail,
  };
  return tokenCache.token;
}

function firestoreBase(projectId) {
  return `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
}

async function authorizedGet(account, url, fetchImpl, nowMs) {
  const token = await accessToken(account, fetchImpl, nowMs);
  const res = await fetchImpl(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  return res;
}

async function runQuery(account, fetchImpl, nowMs) {
  const token = await accessToken(account, fetchImpl, nowMs);
  const url = `${firestoreBase(account.projectId)}:runQuery`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'deals' }],
        orderBy: [{ field: { fieldPath: '_savedAt' }, direction: 'DESCENDING' }],
        limit: LIST_LIMIT,
      },
    }),
  });
  if (!res.ok) {
    console.error(`[Analyzer] Deal list failed (${res.status})`);
    throw libraryError(502, 'Could not read analyzer deals');
  }
  const rows = await res.json();
  const deals = (Array.isArray(rows) ? rows : [])
    .map(row => decodeDocument(row && row.document))
    .filter(Boolean)
    .map(summaryOf);
  return { deals, truncated: deals.length >= LIST_LIMIT };
}

async function readDeal(account, id, fetchImpl, nowMs) {
  const dealId = assertDealId(id);
  const url = `${firestoreBase(account.projectId)}/deals/${encodeURIComponent(dealId)}`;
  const res = await authorizedGet(account, url, fetchImpl, nowMs);
  if (res.status === 404) throw libraryError(404, 'Deal not found');
  if (!res.ok) {
    console.error(`[Analyzer] Deal read failed (${res.status})`);
    throw libraryError(502, 'Could not read analyzer deals');
  }
  const doc = await res.json();
  const deal = decodeDocument(doc);
  if (!deal) throw libraryError(404, 'Deal not found');
  return deal;
}

function resetAnalyzerTokenCache() {
  tokenCache = { token: '', exp: 0, email: '' };
}

async function listAnalyzerDeals(options = {}) {
  const env = options.env || process.env;
  const account = loadServiceAccount(env);
  if (!account) throw libraryError(503, 'Analyzer library is not configured');
  return runQuery(account, options.fetchImpl || fetch, options.nowMs || Date.now());
}

async function getAnalyzerDeal(id, options = {}) {
  const env = options.env || process.env;
  const account = loadServiceAccount(env);
  if (!account) throw libraryError(503, 'Analyzer library is not configured');
  return readDeal(account, id, options.fetchImpl || fetch, options.nowMs || Date.now());
}

module.exports = {
  PROJECT_ID,
  decodeValue,
  decodeFields,
  decodeDocument,
  summaryOf,
  parseServiceAccount,
  listAnalyzerDeals,
  getAnalyzerDeal,
  resetAnalyzerTokenCache,
};
