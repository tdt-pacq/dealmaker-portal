// Schedule C (Form 1040) income-statement reader for the Market Price Analyzer.
//
// The analyzer used to ask one model prompt to read every return type. That
// prompt mixes 1120-S line numbers (interest is line 13, total deductions is
// line 21) with Schedule C, where line 13 is depreciation and the expense
// total is line 28. It also told the model to drop Section 179 from Schedule C
// line 13, which is a single combined "Depreciation and section 179" line.
// This reader uses only Schedule C Part I and Part II, so a blank line is 0
// and a number from Form 1040, Form 4562, or Part III cannot fill a field.

const ANCHORS = [
  { id: '1', label: /gross receipts or sales/i },
  { id: '2', label: /returns and allowances/i },
  { id: '3', label: /subtract line 2 from line 1/i },
  { id: '4', label: /cost of goods sold/i },
  { id: '5', label: /gross profit/i },
  { id: '6', label: /other income/i },
  { id: '7', label: /gross income/i },
  { id: '8', label: /\badvertising\b/i },
  { id: '9', label: /car and truck expenses/i },
  { id: '12', label: /\bdepletion\b/i },
  { id: '13', label: /depreciation and section 179/i },
  { id: '14', label: /employee benefit programs/i },
  { id: '15', label: /insurance \(other than health\)/i },
  { id: '16a', label: /mortgage \(paid to banks/i },
  { id: '16b', label: /16\s*b\b/i },
  { id: '16c', label: /16\s*c\b/i },
  { id: '17', label: /legal and professional/i },
  { id: '20a', label: /vehicles, machinery, and equipment/i },
  { id: '20b', label: /other business property/i },
  { id: '26', label: /wages \(less employment credits\)/i },
  { id: '28', label: /total expenses before expenses for business use of home/i },
  { id: '29', label: /tentative profit or \(loss\)/i },
  { id: '31', label: /net profit or \(loss\)/i },
];

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function maskKeepWidth(text) {
  const patterns = [
    /section\s+179/gi,
    /\bforms?\s*\(?s\)?\s*\d+[a-z-]*/gi,
    /\bw-\d+/gi,
    /\bpart\s+[ivx\d]+/gi,
    /\blines?\s+\d+[a-z]?\s*(?:through|to|and)\s+\d+[a-z]?/gi,
    /\bline\s+\d+[a-z]?/gi,
    /\bschedule\s+\d+\b/gi,
  ];
  let out = String(text || '');
  for (const re of patterns) {
    out = out.replace(re, (match) => ' '.repeat(match.length));
  }
  return out;
}

function searchAt(text, re, from) {
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  const copy = new RegExp(re.source, flags);
  copy.lastIndex = Math.max(0, from || 0);
  return copy.exec(text);
}

function markerPattern(id) {
  const match = /^(\d+)([a-z])?$/i.exec(String(id || ''));
  if (!match) return /$^/;
  const num = match[1];
  const suffix = match[2];
  if (suffix) return new RegExp(`(?<![\\d])${num}\\s*${suffix}\\b`, 'ig');
  return new RegExp(`(?<![\\d])${num}(?!\\s*[a-zA-Z]|\\d)`, 'g');
}

function firstToken(text, id, from, to) {
  const re = markerPattern(id);
  re.lastIndex = Math.max(0, from || 0);
  const match = re.exec(text);
  if (!match || match.index >= to) return null;
  return match;
}

function locateScheduleC(text) {
  const source = String(text || '');
  const head = /schedule\s+c\b/ig;
  let match;
  while ((match = head.exec(source))) {
    const window = source.slice(match.index, match.index + 1500);
    if (!/form\s+1040/i.test(window)) continue;
    if (!/profit or loss from business/i.test(window)) continue;
    const rest = source.slice(match.index);
    // Line 13 says "not included in Part III". The part itself is "Part III Cost of Goods Sold".
    const part3 = rest.search(/\bpart\s+iii\s+cost of goods sold\b/i);
    const face = rest.slice(0, part3 >= 0 ? part3 : Math.min(rest.length, 24000));
    if (!/gross receipts/i.test(face) || !/total expenses/i.test(face)) continue;
    return { header: window, face };
  }
  return null;
}

function extractYear(header) {
  const blob = String(header || '');
  const patterns = [
    /\(form\s+1040\)\s*(19\d{2}|20\d{2})\b/i,
    /\bduring\s+(19\d{2}|20\d{2})\b/i,
    /schedule\s+c\s*\(form\s+1040\)\s*(19\d{2}|20\d{2})\b/i,
  ];
  for (const re of patterns) {
    const match = blob.match(re);
    if (match) return Number(match[1]);
  }
  return null;
}

function pickAmount(masked, id) {
  const idNum = String(id).replace(/[a-z]/ig, '');
  const re = /\(\s*\$?\s*(\d[\d,]*(?:\.\d{2})?)\s*\)|\$\s*(\d[\d,]*(?:\.\d{2})?)|(\d{1,3}(?:,\d{3})+(?:\.\d{2})?)|(\d+\.\d{2})|(\d+)/g;
  const found = [];
  let match;
  while ((match = re.exec(masked))) {
    const raw = match[1] || match[2] || match[3] || match[4] || match[5];
    const bare = Boolean(match[5]);
    const amount = Number(String(raw).replace(/,/g, ''));
    if (!Number.isFinite(amount)) continue;
    if (bare && (raw === idNum || amount <= 48)) continue;
    found.push(match[1] ? -amount : amount);
  }
  if (!found.length) return 0;
  return found[found.length - 1];
}

function flushAmountBefore(text, index) {
  const slice = text.slice(Math.max(0, index - 24), index);
  const match = slice.match(/(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+\.\d{2}|\$\s*\d+|\d{3,})\s*\.*\s*$/);
  if (!match) return null;
  const amount = Number(match[1].replace(/[$,]/g, ''));
  return Number.isFinite(amount) ? amount : null;
}

function readAnchors(face) {
  const found = [];
  let from = 0;
  for (const anchor of ANCHORS) {
    const match = searchAt(face, anchor.label, from);
    if (!match) continue;
    found.push({
      id: anchor.id,
      labelIndex: match.index,
      labelEnd: match.index + match[0].length,
    });
    from = match.index + match[0].length;
  }
  return found;
}

function readLines(face) {
  const found = readAnchors(face);
  const values = {};
  for (let i = 0; i < found.length; i += 1) {
    const line = found[i];
    const prevEnd = i === 0 ? 0 : found[i - 1].labelEnd;
    const nextLabel = i + 1 < found.length ? found[i + 1].labelIndex : face.length;
    const token = firstToken(face, line.id, Math.max(prevEnd, line.labelIndex - 80), Math.min(nextLabel, line.labelIndex + 220));
    const start = token ? token.index : line.labelIndex;
    const raw = face.slice(start, nextLabel);
    let amount = pickAmount(maskKeepWidth(raw), line.id);
    if (!amount && token) {
      const before = flushAmountBefore(face, token.index);
      if (before != null) amount = before;
    }
    values[line.id] = round2(amount || 0);
  }
  return values;
}

function line(values, id) {
  const amount = values[id];
  return amount == null || Number.isNaN(amount) ? 0 : amount;
}

/**
 * Read a Schedule C income statement from pdf-parse text.
 * Returns null when the text is not a Schedule C face.
 * Mapped amounts are 0 when that line is blank. Amortization is null because
 * Part V is not an add-back source for any return type.
 */
function parseScheduleC(text) {
  const located = locateScheduleC(text);
  if (!located) return null;
  const values = readLines(located.face);
  const gross = line(values, '1');
  const returns = line(values, '2');
  const netReceipts = line(values, '3');
  const revenue = (gross !== 0 || returns !== 0) ? round2(gross - returns) : netReceipts;
  return {
    entityType: 'Schedule C',
    year: extractYear(`${located.header}\n${located.face.slice(0, 800)}`),
    revenue,
    cogs: line(values, '4'),
    otherIncome: line(values, '6'),
    opx: line(values, '28'),
    interest: round2(line(values, '16a') + line(values, '16b') + line(values, '16c')),
    depreciation: line(values, '13'),
    amortization: null,
    ownerComp: null,
    taxes: null,
    rent: line(values, '20b'),
  };
}

module.exports = {
  parseScheduleC,
  locateScheduleC,
};
