const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseScheduleC } = require('./scheduleC.cjs');
const { scheduleCText, year2024Text, year2025Text } = require('./scheduleCFixture.cjs');

test('Schedule C depreciation is line 13, including section 179, and blank interest is 0', () => {
  const parsed = parseScheduleC(year2024Text());
  assert.equal(parsed.entityType, 'Schedule C');
  assert.equal(parsed.year, 2024);
  assert.equal(parsed.revenue, 485000);
  assert.equal(parsed.cogs, 132400);
  assert.equal(parsed.otherIncome, 0);
  assert.equal(parsed.opx, 241000);
  assert.equal(parsed.depreciation, 18450);
  assert.equal(parsed.interest, 0);
  assert.equal(parsed.rent, 24000);
  assert.equal(parsed.amortization, null);
  assert.equal(parsed.ownerComp, null);
  assert.equal(parsed.taxes, null);
  assert.notEqual(parsed.opx, 352600);
  assert.notEqual(parsed.opx, 888888);
  assert.notEqual(parsed.interest, 18450);
  assert.notEqual(parsed.interest, 4400);
  assert.notEqual(parsed.interest, 6200);
  assert.notEqual(parsed.cogs, 999111);
  assert.notEqual(parsed.depreciation, 18950);
  assert.notEqual(parsed.depreciation, 0);
});

test('Schedule C interest is only 16a plus 16b when those lines have amounts', () => {
  const parsed = parseScheduleC(year2025Text());
  assert.equal(parsed.year, 2025);
  assert.equal(parsed.revenue, 610000);
  assert.equal(parsed.cogs, 200000);
  assert.equal(parsed.otherIncome, 5000);
  assert.equal(parsed.opx, 300000);
  assert.equal(parsed.depreciation, 22000);
  assert.equal(parsed.interest, 5100);
  assert.equal(parsed.rent, 30000);
  assert.notEqual(parsed.opx, 620000);
  assert.notEqual(parsed.opx, 410000);
  assert.notEqual(parsed.opx, 415000);
  assert.notEqual(parsed.opx, 777777);
  assert.notEqual(parsed.interest, 9999);
  assert.notEqual(parsed.revenue, 410000);
});

test('2026 Schedule C adds vehicle-loan interest on 16b and other interest on 16c', () => {
  const text = scheduleCText(2026, {
    1: 100000,
    2: '',
    4: 0,
    13: 5000,
    '16a': 100,
    '16b': 200,
    '16c': 300,
    '20b': 0,
    28: 40000,
  }, { interestLayout: '2026', traps: true, section179: '5,000' });
  const parsed = parseScheduleC(text);
  assert.equal(parsed.year, 2026);
  assert.equal(parsed.interest, 600);
  assert.equal(parsed.depreciation, 5000);
  assert.equal(parsed.opx, 40000);
  assert.equal(parsed.revenue, 100000);
});

test('a line with no amount is 0, including interest printed as the line number only', () => {
  const text = scheduleCText(2023, {
    1: 50000,
    4: '',
    13: '',
    '16a': '',
    '16b': '',
    28: '',
    '20b': '',
  }, { traps: false });
  const parsed = parseScheduleC(text);
  assert.equal(parsed.revenue, 50000);
  assert.equal(parsed.cogs, 0);
  assert.equal(parsed.depreciation, 0);
  assert.equal(parsed.interest, 0);
  assert.equal(parsed.opx, 0);
  assert.equal(parsed.rent, 0);
});

test('1120-S text is not read with the Schedule C line map', () => {
  const text = `
Form 1120-S
1a Gross receipts 100,000
1c Balance 100,000
2 Cost of goods sold 40,000
6 Total income 60,000
13 Interest 5,000
14 Depreciation 9,000
21 Total deductions 40,000
`;
  assert.equal(parseScheduleC(text), null);
});
