/**
 * Collateral gap ("airball") for the Market Price Analyzer.
 *
 * There is no company settings screen, so the advance rates and flag
 * thresholds live here. A deal may override any of them. A blank override
 * keeps the company default.
 *
 * Asset values reused from Sources & Uses: real estate (su.reVal),
 * inventory (su.invVal), and accounts receivable (su.arVal).
 * Equipment / FF&E is not captured anywhere else, so it is stored on
 * state.collateral.ffe and is collateral only. It is not added to the
 * loan, the price, SDE, DSCR, or seller net.
 * Balance-sheet book balances stay on the ratio tab. They are a different
 * year's accounting totals, not the assets in this financing.
 *
 * The senior loan is the Sources & Uses bank loan. That figure already
 * includes real estate when real estate is part of the project (7(a)
 * blended or 7(a) + 504). A pari passu bank loan is senior too.
 * The seller note is not senior.
 */

export const COLLATERAL_DEFAULTS = {
  rates: {
    realEstate: 0.75,
    equipment: 0.50,
    inventory: 0.50,
    accountsReceivable: 0.70,
  },
  thresholds: {
    redSeniorLoan: 2000000,
    amberSeniorLoan: 1500000,
    amberCoverage: 0.50,
  },
};

/** Sources & Uses finances 3.5% of 75% of the base loan. Do not change that fee here. */
export const SBA_GUARANTEE_FEE_ON_BASE = 0.75 * 0.035;
export const SBA_FEE_FACTOR = 1 + SBA_GUARANTEE_FEE_ON_BASE;

const ASSET_DEFS = [
  ['realEstate', 'Real estate', 'realEstate'],
  ['equipment', 'Equipment / FF&E', 'equipment'],
  ['inventory', 'Inventory', 'inventory'],
  ['accountsReceivable', 'Accounts receivable', 'accountsReceivable'],
];

function pn(value) {
  const n = parseFloat(String(value ?? '').replace(/[$,%\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

function blank(value) {
  return value === '' || value == null;
}

/** Override fields are percents (75 means 75%). Blank keeps the company default. */
export function resolveRate(override, fallback) {
  if (blank(override)) return fallback;
  const n = pn(override);
  if (!(n >= 0)) return fallback;
  return Math.min(n, 100) / 100;
}

export function resolveDollars(override, fallback) {
  if (blank(override)) return fallback;
  const n = pn(override);
  if (!(n >= 0)) return fallback;
  return n;
}

export function resolvePolicy(overrides = {}) {
  const ratesIn = overrides.rates || {};
  const thresholdsIn = overrides.thresholds || {};
  const d = COLLATERAL_DEFAULTS;
  return {
    rates: {
      realEstate: resolveRate(ratesIn.realEstate, d.rates.realEstate),
      equipment: resolveRate(ratesIn.equipment, d.rates.equipment),
      inventory: resolveRate(ratesIn.inventory, d.rates.inventory),
      accountsReceivable: resolveRate(ratesIn.accountsReceivable, d.rates.accountsReceivable),
    },
    thresholds: {
      redSeniorLoan: resolveDollars(thresholdsIn.redSeniorLoan, d.thresholds.redSeniorLoan),
      amberSeniorLoan: resolveDollars(thresholdsIn.amberSeniorLoan, d.thresholds.amberSeniorLoan),
      amberCoverage: resolveRate(thresholdsIn.amberCoverage, d.thresholds.amberCoverage),
    },
  };
}

/**
 * Dollars of senior principal that must come off the SBA loan to remove
 * `airball` from it. One dollar of base principal also drops the financed
 * guarantee fee, so the cash or standby note is slightly smaller than the
 * airball. Pari passu and a fixed closing cost are paid down dollar for
 * dollar after the fee-bearing SBA principal is gone. A price cut only
 * shrinks the fee-bearing principal, in proportion to (1 − down payment).
 */
export function waysToCloseGap(airball, financing) {
  const gap = Math.max(0, Number(airball) || 0);
  if (!(gap > 0)) {
    return {
      sellerNoteOnStandby: 0,
      buyerEquity: 0,
      realEstate: 0,
      priceReduction: 0,
      priceClosesGap: true,
      structureClosesGap: true,
    };
  }
  const baseLoan = Math.max(0, Number(financing.baseLoan) || 0);
  const closing = Math.max(0, Number(financing.closing) || 0);
  const ppLoan = Math.max(0, Number(financing.ppLoan) || 0);
  const dp = Math.min(1, Math.max(0, Number(financing.downPaymentFraction) || 0));
  const reRate = Number(financing.realEstateRate) || 0;

  let left = gap;
  const fromBase = Math.min(baseLoan, left / SBA_FEE_FACTOR);
  left -= fromBase * SBA_FEE_FACTOR;
  const fromClosing = Math.min(closing, Math.max(0, left));
  left -= fromClosing;
  const fromPp = Math.min(ppLoan, Math.max(0, left));
  left -= fromPp;
  const structure = fromBase + fromClosing + fromPp;
  const financedShare = 1 - dp;
  const priceReduction = financedShare > 0 ? fromBase / financedShare : null;
  const marketPrice = financing.marketPrice == null ? null : Math.max(0, Number(financing.marketPrice) || 0);
  const withinPrice = marketPrice == null || (priceReduction != null && priceReduction <= marketPrice + 0.01);
  const priceClosesGap = financedShare > 0 && fromClosing === 0 && fromPp === 0 && left <= 0.01 && withinPrice;

  return {
    sellerNoteOnStandby: structure,
    buyerEquity: structure,
    realEstate: reRate > 0 ? gap / reRate : null,
    priceReduction,
    priceClosesGap,
    structureClosesGap: left <= 0.01,
  };
}

/**
 * @param {object} input
 * @param {number} input.seniorLoan Bank loan from Sources & Uses, including real estate financing and pari passu.
 * @param {number} input.baseLoan SBA principal before the guarantee fee and closing costs.
 * @param {number} input.closing Financed closing costs.
 * @param {number} input.ppLoan Pari passu principal.
 * @param {number} input.downPaymentFraction Buyer down payment as a fraction of the project.
 * @param {{realEstate:number,equipment:number,inventory:number,accountsReceivable:number}} input.assets Gross asset values.
 * @param {boolean} input.arTransfers Count accounts receivable only when they transfer with the sale.
 * @param {object} [input.rates] Per-deal advance-rate overrides, in percent.
 * @param {object} [input.thresholds] Per-deal flag overrides. Dollars, and coverage in percent.
 */
export function evaluateCollateral(input = {}) {
  const policy = resolvePolicy(input);
  const assets = input.assets || {};
  const gross = {
    realEstate: Math.max(0, pn(assets.realEstate)),
    equipment: Math.max(0, pn(assets.equipment)),
    inventory: Math.max(0, pn(assets.inventory)),
    accountsReceivable: Math.max(0, pn(assets.accountsReceivable)),
  };
  const arTransfers = input.arTransfers === true;
  const hasAssetData = gross.realEstate > 0 || gross.equipment > 0 || gross.inventory > 0 || gross.accountsReceivable > 0;
  const seniorLoan = Math.max(0, pn(input.seniorLoan));

  const lines = ASSET_DEFS.map(([key, label, rateKey]) => {
    const rate = policy.rates[rateKey];
    const included = key === 'accountsReceivable' ? arTransfers : true;
    const lendable = included ? gross[key] * rate : 0;
    return {
      key,
      label,
      gross: gross[key],
      rate,
      included,
      lendable,
    };
  });
  const lendableCollateral = lines.reduce((sum, line) => sum + line.lendable, 0);

  if (!hasAssetData) {
    return {
      status: 'needs-assets',
      flag: 'none',
      message: 'Add asset values to check collateral',
      reason: '',
      seniorLoan,
      lendableCollateral: 0,
      airball: null,
      coverage: null,
      lines,
      arTransfers,
      rates: policy.rates,
      thresholds: policy.thresholds,
      ways: null,
    };
  }

  const airball = Math.max(0, seniorLoan - lendableCollateral);
  const coverage = seniorLoan > 0 ? lendableCollateral / seniorLoan : null;
  const { thresholds } = policy;
  let flag = 'none';
  let reason = '';
  if (seniorLoan > thresholds.redSeniorLoan && airball > 0) {
    flag = 'red';
    reason = 'Senior loan is over the cash-flow ceiling and part of it has no collateral behind it.';
  } else if (seniorLoan > thresholds.amberSeniorLoan || (coverage != null && coverage < thresholds.amberCoverage)) {
    flag = 'amber';
    if (seniorLoan > thresholds.amberSeniorLoan && coverage != null && coverage < thresholds.amberCoverage) {
      reason = 'Senior loan is over the watch level, and lendable collateral covers less than half of it.';
    } else if (seniorLoan > thresholds.amberSeniorLoan) {
      reason = 'Senior loan is over the watch level.';
    } else {
      reason = 'Lendable collateral covers less than half of the senior loan.';
    }
  }

  const ways = airball > 0
    ? waysToCloseGap(airball, {
      baseLoan: input.baseLoan,
      closing: input.closing,
      ppLoan: input.ppLoan,
      downPaymentFraction: input.downPaymentFraction,
      realEstateRate: policy.rates.realEstate,
      marketPrice: input.marketPrice,
    })
    : waysToCloseGap(0, {});

  return {
    status: 'checked',
    flag,
    message: flag === 'none' ? 'No collateral flag' : reason,
    reason,
    seniorLoan,
    lendableCollateral,
    airball,
    coverage,
    lines,
    arTransfers,
    rates: policy.rates,
    thresholds: policy.thresholds,
    ways,
  };
}
