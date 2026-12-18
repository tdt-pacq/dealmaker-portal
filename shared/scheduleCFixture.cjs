// Synthetic Schedule C text in the shape pdf-parse emits from the IRS form:
// the line label, a repeated line number, then the amount. Traps sit where a
// shared 1120 line map or a loose "income" / "interest" match would grab them.

function money(value) {
  if (value == null || value === '') return '';
  const amount = Number(value);
  const sign = amount < 0 ? '-' : '';
  const body = Math.abs(amount).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return ` ${sign}${body}`;
}

function scheduleCText(year, lines, options = {}) {
  const interestLayout = options.interestLayout === '2026' ? '2026' : '2025';
  const showTraps = options.traps !== false;
  const at = (id) => money(lines[id]);
  const interestLines = interestLayout === '2026'
    ? `16 Interest (see instructions):
16 aMortgage (paid to banks, etc.) .16a${at('16a')}
16 b Vehicle loan ......16b${at('16b')}
16
cOther ........
16c${at('16c')}
`
    : `16 Interest (see instructions):
aMortgage (paid to banks, etc.)16a${at('16a')}
b Other ......16b${at('16b')}
`;
  const form1040Interest = showTraps ? (options.form1040Interest ?? '4,400') : '';
  const form1040TotalIncome = showTraps ? (options.form1040TotalIncome ?? '888,888') : '';
  const part3Purchases = showTraps ? (options.part3Purchases ?? '999,111') : '';
  const section179 = showTraps ? (options.section179 ?? (lines['13'] ? money(lines['13']).trim() : '18,450')) : '';
  const part5Amortization = showTraps ? (options.part5Amortization ?? '3,000') : '';

  return `Form 1040
2b Taxable interest ${form1040Interest}
9 Total income ${form1040TotalIncome}

SCHEDULE C
(Form 1040)
${year}
Profit or Loss From Business
(Sole Proprietorship)
G Did you "materially participate" in the operation of this business during ${year}? If "No," see instructions for limit on losses
Part I Income
1 Gross receipts or sales. See instructions for line 1 and check the box if this income was reported to you on
Form W-2 and the "Statutory employee" box on that form was checked ......... 1${at('1')}
2 Returns and allowances .........................2${at('2')}
3 Subtract line 2 from line 1........................3${at('3')}
4 Cost of goods sold (from line 42) ......................4${at('4')}
5 Gross profit. Subtract line 4 from line 3 ....................5${at('5')}
6 Other income, including federal and state gasoline or fuel tax credit or refund (see instructions)....6${at('6')}
7 Gross income. Add lines 5 and 6 ......................7${at('7')}
Part II Expenses. Enter expenses for business use of your home only on line 30.
8 Advertising .....8${at('8')}
9 Car and truck expenses (see instructions) ...9${at('9')}
10 Commissions and fees .10${at('10')}
11 Contract labor (see instructions)11${at('11')}
12 Depletion .....12${at('12')}
13
Depreciation and section 179
expense deduction (not
included in Part III) (see
instructions) ....
13${at('13')}
14 Employee benefit programs (other than on line 19) .14${at('14')}
15 Insurance (other than health) 15${at('15')}
${interestLines}17 Legal and professional services17${at('17')}
18 Office expense (see instructions) .18${at('18')}
19 Pension and profit-sharing plans .19${at('19')}
20 Rent or lease (see instructions):
aVehicles, machinery, and equipment 20a${at('20a')}
b Other business property ...20b${at('20b')}
21 Repairs and maintenance ...21${at('21')}
22 Supplies (not included in Part III) . 22${at('22')}
23 Taxes and licenses .....23${at('23')}
26 Wages (less employment credits)  26${at('26')}
27 a Energy efficient commercial bldgs deduction (attach Form 7205) ..27a${at('27a')}
bOther expenses (from line 48) ..27b${at('27b')}
28 Total expenses before expenses for business use of home. Add lines 8 through 27b .......28${at('28')}
29 Tentative profit or (loss). Subtract line 28 from line 7.................29${at('29')}
31 Net profit or (loss). Subtract line 30 from line 29.
• If a profit, enter on both Schedule 1 (Form 1040), line 3, and on Schedule SE, line 2.
31${at('31')}
Part III Cost of Goods Sold
35 Inventory at beginning of year 35 50,000
36 Purchases less cost of items withdrawn for personal use 36 ${part3Purchases}
37 Cost of labor. Do not include any amounts paid to yourself 37 40,000
42 Cost of goods sold. Subtract line 41 from line 40. Enter the result here and on line 4 42${at('4')}
Part IV Information on Your Vehicle
44 a Business 12,500
Part V Other Expenses. List below business expenses not included on lines 8-27a, or line 30.
Amortization ${part5Amortization}
48 Total other expenses. Enter here and on line 27b 48${at('27b')}
Form 4562 Depreciation and Amortization
1 Section 179 expense deduction ${section179}
13 Depreciation ${section179}
`;
}

const YEAR_2024_LINES = {
  1: 486200,
  2: 1200,
  3: 485000,
  4: 132400,
  5: 352600,
  6: '',
  7: 352600,
  9: 6400,
  12: 500,
  13: 18450,
  15: 6200,
  '16a': '',
  '16b': '',
  17: 900,
  '20a': 8000,
  '20b': 24000,
  26: 88000,
  28: 241000,
  31: 111600,
};

const YEAR_2025_LINES = {
  1: 620000,
  2: 10000,
  3: 610000,
  4: 200000,
  5: 410000,
  6: 5000,
  7: 415000,
  9: 4200,
  12: '',
  13: 22000,
  15: 7100,
  '16a': 2100,
  '16b': 3000,
  17: 1500,
  '20a': 1500,
  '20b': 30000,
  26: 96000,
  28: 300000,
  31: 130000,
};

function year2024Text() {
  return scheduleCText(2024, YEAR_2024_LINES, {
    form1040Interest: '4,400',
    form1040TotalIncome: '888,888',
    part3Purchases: '999,111',
    section179: '18,450',
    part5Amortization: '3,000',
  });
}

function year2025Text() {
  return scheduleCText(2025, YEAR_2025_LINES, {
    form1040Interest: '9,999',
    form1040TotalIncome: '777,777',
    part3Purchases: '888,222',
    section179: '22,000',
    part5Amortization: '4,500',
  });
}

module.exports = {
  scheduleCText,
  year2024Text,
  year2025Text,
  YEAR_2024_LINES,
  YEAR_2025_LINES,
};
