const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  COLLATERAL_DEFAULTS,
  SBA_FEE_FACTOR,
  evaluateCollateral,
  resolvePolicy,
  waysToCloseGap,
} = require('./collateral.mjs');
const { buildDealReport, computeNetProceeds } = require('./dealReport.mjs');
const { willowAshSampleState } = require('./willowAshSample.cjs');

const round = n => Math.round(n);

function financing(over = {}) {
  return {
    seniorLoan: 2324062.5,
    baseLoan: 2250000,
    closing: 15000,
    ppLoan: 0,
    downPaymentFraction: 0.1,
    assets: { realEstate: 0, equipment: 250000, inventory: 100000, accountsReceivable: 0 },
    arTransfers: false,
    ...over,
  };
}

test('lendable collateral is asset value times the company advance rate', () => {
  const result = evaluateCollateral(financing());
  const equipment = result.lines.find(line => line.key === 'equipment');
  const inventory = result.lines.find(line => line.key === 'inventory');
  assert.equal(equipment.rate, 0.5);
  assert.equal(equipment.lendable, 125000);
  assert.equal(inventory.lendable, 50000);
  assert.equal(result.lendableCollateral, 175000);
  assert.equal(result.rates.realEstate, COLLATERAL_DEFAULTS.rates.realEstate);
  assert.equal(result.rates.accountsReceivable, 0.7);
});

test('accounts receivable count only when they transfer with the sale', () => {
  const off = evaluateCollateral(financing({
    assets: { realEstate: 0, equipment: 0, inventory: 0, accountsReceivable: 200000 },
    arTransfers: false,
  }));
  assert.equal(off.status, 'checked');
  assert.equal(off.lines.find(line => line.key === 'accountsReceivable').lendable, 0);
  assert.equal(off.lendableCollateral, 0);

  const on = evaluateCollateral(financing({
    assets: { realEstate: 0, equipment: 0, inventory: 0, accountsReceivable: 200000 },
    arTransfers: true,
  }));
  assert.equal(on.lines.find(line => line.key === 'accountsReceivable').included, true);
  assert.equal(on.lendableCollateral, 140000);
});

test('airball is the senior loan minus lendable collateral, floored at zero', () => {
  const short = evaluateCollateral(financing());
  assert.equal(short.airball, 2324062.5 - 175000);
  assert.equal(round(short.coverage * 1000), 75);

  const covered = evaluateCollateral(financing({
    seniorLoan: 100000,
    assets: { realEstate: 200000, equipment: 0, inventory: 0, accountsReceivable: 0 },
  }));
  assert.equal(covered.lendableCollateral, 150000);
  assert.equal(covered.airball, 0);
  assert.equal(covered.coverage, 1.5);
});

test('red, amber, and clear flags follow the thresholds, and red wins', () => {
  const red = evaluateCollateral(financing());
  assert.equal(red.flag, 'red');
  assert.ok(red.seniorLoan > 2000000);
  assert.ok(red.airball > 0);

  const overTwoMillionButCovered = evaluateCollateral(financing({
    seniorLoan: 2100000,
    assets: { realEstate: 2800000, equipment: 0, inventory: 0, accountsReceivable: 0 },
  }));
  assert.equal(overTwoMillionButCovered.airball, 0);
  assert.equal(overTwoMillionButCovered.flag, 'amber');

  const watchLoan = evaluateCollateral(financing({
    seniorLoan: 1500000.01,
    assets: { realEstate: 2000000, equipment: 0, inventory: 0, accountsReceivable: 0 },
  }));
  assert.equal(watchLoan.coverage > 0.5, true);
  assert.equal(watchLoan.flag, 'amber');

  const thinCoverage = evaluateCollateral(financing({
    seniorLoan: 400000,
    assets: { realEstate: 200000, equipment: 0, inventory: 0, accountsReceivable: 0 },
  }));
  assert.equal(thinCoverage.seniorLoan < 1500000, true);
  assert.ok(thinCoverage.coverage < 0.5);
  assert.equal(thinCoverage.flag, 'amber');

  const clear = evaluateCollateral(financing({
    seniorLoan: 400000,
    assets: { realEstate: 0, equipment: 500000, inventory: 0, accountsReceivable: 0 },
  }));
  assert.equal(clear.lendableCollateral, 250000);
  assert.equal(clear.coverage, 0.625);
  assert.equal(clear.flag, 'none');
});

test('thresholds use strict greater-than and coverage under 50 percent', () => {
  const atTwoMillion = evaluateCollateral(financing({
    seniorLoan: 2000000,
    assets: { realEstate: 0, equipment: 100000, inventory: 0, accountsReceivable: 0 },
  }));
  assert.ok(atTwoMillion.airball > 0);
  assert.equal(atTwoMillion.flag, 'amber');

  const justOverTwoMillion = evaluateCollateral(financing({
    seniorLoan: 2000000.01,
    assets: { realEstate: 0, equipment: 100000, inventory: 0, accountsReceivable: 0 },
  }));
  assert.equal(justOverTwoMillion.flag, 'red');

  const atWatch = evaluateCollateral(financing({
    seniorLoan: 1500000,
    assets: { realEstate: 1000000, equipment: 0, inventory: 0, accountsReceivable: 0 },
  }));
  assert.equal(atWatch.coverage, 0.5);
  assert.equal(atWatch.flag, 'none');

  const justOverWatch = evaluateCollateral(financing({
    seniorLoan: 1500000.01,
    assets: { realEstate: 1200000, equipment: 0, inventory: 0, accountsReceivable: 0 },
  }));
  assert.ok(justOverWatch.coverage > 0.5);
  assert.equal(justOverWatch.flag, 'amber');

  const justUnderHalf = evaluateCollateral(financing({
    seniorLoan: 1000000,
    assets: { realEstate: 0, equipment: 999999, inventory: 0, accountsReceivable: 0 },
  }));
  assert.ok(justUnderHalf.coverage < 0.5);
  assert.equal(justUnderHalf.flag, 'amber');
});

test('a deal with no asset values does not raise a flag', () => {
  const empty = evaluateCollateral(financing({
    seniorLoan: 3500000,
    assets: { realEstate: '', equipment: '', inventory: 0, accountsReceivable: null },
  }));
  assert.equal(empty.status, 'needs-assets');
  assert.equal(empty.flag, 'none');
  assert.equal(empty.airball, null);
  assert.equal(empty.message, 'Add asset values to check collateral');
  assert.equal(empty.ways, null);
});

test('per-deal rates and thresholds override the company defaults', () => {
  const custom = evaluateCollateral(financing({
    seniorLoan: 1800000,
    assets: { realEstate: 1000000, equipment: 0, inventory: 0, accountsReceivable: 0 },
    rates: { realEstate: 40 },
    thresholds: { redSeniorLoan: 1500000, amberSeniorLoan: 1000000, amberCoverage: 80 },
  }));
  assert.equal(custom.rates.realEstate, 0.4);
  assert.equal(custom.lendableCollateral, 400000);
  assert.equal(custom.thresholds.redSeniorLoan, 1500000);
  assert.equal(custom.thresholds.amberCoverage, 0.8);
  assert.equal(custom.flag, 'red');

  const defaults = resolvePolicy({});
  assert.deepEqual(defaults.rates, COLLATERAL_DEFAULTS.rates);
  assert.deepEqual(defaults.thresholds, COLLATERAL_DEFAULTS.thresholds);
  assert.equal(resolvePolicy({ rates: { inventory: '' } }).rates.inventory, 0.5);
});

test('ways to close the gap are dollar amounts and do not assume the deal changed', () => {
  const result = evaluateCollateral(financing());
  const ways = result.ways;
  assert.ok(ways.sellerNoteOnStandby > 0);
  assert.equal(ways.sellerNoteOnStandby, ways.buyerEquity);
  assert.ok(Math.abs(ways.realEstate - result.airball / 0.75) < 0.01);
  assert.equal(ways.priceClosesGap, true);
  assert.equal(ways.structureClosesGap, true);

  const tooBig = evaluateCollateral({
    seniorLoan: 2490315,
    baseLoan: 2412000,
    closing: 15000,
    ppLoan: 0,
    downPaymentFraction: 0.1,
    marketPrice: 2400000,
    assets: { realEstate: 0, equipment: 250000, inventory: 100000, accountsReceivable: 180000 },
    arTransfers: false,
  });
  assert.equal(tooBig.ways.priceClosesGap, false);
  assert.ok(tooBig.ways.priceReduction > 2400000);

  const baseCut = ways.buyerEquity;
  const newBase = 2250000 - baseCut;
  const newSenior = newBase * SBA_FEE_FACTOR + 15000;
  const newAirball = Math.max(0, newSenior - result.lendableCollateral);
  assert.ok(newAirball < 1, `equity leaves airball ${newAirball}`);

  const priceCut = ways.priceReduction;
  const newProject = 2500000 - priceCut;
  const newBaseFromPrice = newProject * 0.9;
  const seniorAfterPrice = newBaseFromPrice * SBA_FEE_FACTOR + 15000;
  const airballAfterPrice = Math.max(0, seniorAfterPrice - result.lendableCollateral);
  assert.ok(airballAfterPrice < 1, `price cut leaves airball ${airballAfterPrice}`);
  assert.equal(financing().seniorLoan, 2324062.5);
});

test('additional real estate is the gross value that covers the airball at the advance rate', () => {
  const ways = waysToCloseGap(300000, {
    baseLoan: 2000000,
    closing: 15000,
    ppLoan: 0,
    downPaymentFraction: 0.1,
    realEstateRate: 0.75,
  });
  assert.equal(ways.realEstate, 400000);
  const halfRate = waysToCloseGap(300000, {
    baseLoan: 2000000,
    closing: 15000,
    ppLoan: 0,
    downPaymentFraction: 0.1,
    realEstateRate: 0.5,
  });
  assert.equal(halfRate.realEstate, 600000);
});

test('pari passu is senior and a seller note is not, and real estate in the project stays in the loan', () => {
  const state = willowAshSampleState();
  state.su = { ...state.su, marketPrice: 1000000, reVal: 400000, invVal: 0, arVal: 0, wc: 0, closing: 15000, sellerFin: 250000 };
  state.ppLoan = 100000;
  state.collateral = { ffe: 0, arTransfers: false };
  const report = buildDealReport(state);
  assert.equal(report.collateral.seniorLoan, report.sources.sbaLoan + 100000);
  assert.ok(report.sources.reVal === 400000);
  assert.ok(report.collateral.seniorLoan > report.sources.sbaLoan);
  assert.equal(report.sources.sellerNote, 250000);
  const withoutNote = buildDealReport({ ...state, su: { ...state.su, sellerFin: '' } });
  assert.equal(report.sources.sbaLoan, withoutNote.sources.sbaLoan);
});

test('equipment value and collateral overrides do not change price, SDE, DSCR, or seller net', () => {
  const before = buildDealReport(willowAshSampleState(), { preparedDate: '2026-11-07' });
  const state = willowAshSampleState();
  state.collateral = {
    ffe: 800000,
    arTransfers: true,
    rates: { realEstate: 60, equipment: 40 },
    thresholds: { redSeniorLoan: 1000000 },
  };
  state.su = { ...state.su, reVal: 100000, invVal: 50000, arVal: 25000 };
  const afterAssetsInLoan = buildDealReport(state, { preparedDate: '2026-11-07' });
  const sameLoanDifferentEquipment = buildDealReport({
    ...state,
    collateral: { ...state.collateral, ffe: 50000, arTransfers: false },
  }, { preparedDate: '2026-11-07' });

  assert.equal(before.marketPrice, 458708);
  assert.equal(round(before.sde.rawRecent), 152903);
  assert.equal(round(before.sde.rawWeighted), 111623);
  assert.equal(round(before.dscr.deal.loanAmount), 438674);
  assert.equal(round(before.dscr.deal.annual), 69565);
  assert.equal(round(before.proceeds.net), 412837);
  assert.equal(before.collateral.status, 'needs-assets');
  assert.equal(before.collateral.flag, 'none');

  assert.equal(afterAssetsInLoan.sde.rawRecent, before.sde.rawRecent);
  assert.equal(afterAssetsInLoan.marketPrice, before.marketPrice);
  assert.notEqual(afterAssetsInLoan.sources.sbaLoan, before.sources.sbaLoan);
  assert.equal(sameLoanDifferentEquipment.sources.sbaLoan, afterAssetsInLoan.sources.sbaLoan);
  assert.equal(sameLoanDifferentEquipment.dscr.deal.annual, afterAssetsInLoan.dscr.deal.annual);
  assert.equal(sameLoanDifferentEquipment.proceeds.net, afterAssetsInLoan.proceeds.net);
  assert.equal(round(computeNetProceeds(state).net), round(afterAssetsInLoan.proceeds.net));
  assert.notEqual(sameLoanDifferentEquipment.collateral.lendableCollateral, afterAssetsInLoan.collateral.lendableCollateral);
  assert.equal(/\bLOI\b/.test(afterAssetsInLoan.collateral.message), false);
});
