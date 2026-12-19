import React, { useEffect, useState } from 'react';
import { collateralFromState, fmtMoney, fmtPct } from '@shared/dealReport.mjs';
import { finMoneyColor } from '../../finColors.js';
import { COLLATERAL_DEFAULTS } from '@shared/collateral.mjs';

const DEFAULTS = COLLATERAL_DEFAULTS;

function NumberField({ label, value, onChange, placeholder }) {
  const [disp, setDisp] = useState('');
  useEffect(() => {
    if (value === '' || value == null) {
      setDisp('');
      return;
    }
    const n = parseFloat(String(value).replace(/[$,%\s]/g, ''));
    setDisp(Number.isNaN(n) ? '' : n.toLocaleString('en-US'));
  }, [value]);
  return (
    <label className="az-collateral-field">
      <span className="lbl">{label}</span>
      <input
        className="input-field"
        inputMode="decimal"
        value={disp}
        placeholder={placeholder}
        onChange={e => {
          setDisp(e.target.value);
          const n = parseFloat(e.target.value.replace(/[$,%\s]/g, ''));
          onChange(Number.isNaN(n) ? '' : n);
        }}
        onBlur={() => {
          const n = parseFloat(String(disp).replace(/[$,%\s]/g, ''));
          setDisp(Number.isNaN(n) ? '' : n.toLocaleString('en-US'));
        }}
      />
    </label>
  );
}

function flagClass(flag) {
  if (flag === 'red') return 'az-collateral-flag az-collateral-flag-red';
  if (flag === 'amber') return 'az-collateral-flag az-collateral-flag-amber';
  return 'az-collateral-flag az-collateral-flag-none';
}

function flagLabel(result) {
  if (result.status !== 'checked') return 'Needs assets';
  if (result.flag === 'red') return 'Red';
  if (result.flag === 'amber') return 'Amber';
  return 'No flag';
}

function coverageText(result) {
  if (result.coverage == null) return '—';
  return fmtPct(result.coverage * 100, 1);
}

export function CollateralReportBlock({ collateral }) {
  if (!collateral) return null;
  const checked = collateral.status === 'checked';
  return (
    <section className="deal-report-section deal-report-collateral" aria-label="Collateral gap">
      <header className="deal-report-collateral-head">
        <h2>Collateral gap</h2>
        <span className={flagClass(checked ? collateral.flag : 'none')}>{flagLabel(collateral)}</span>
      </header>
      {!checked ? (
        <p>Add asset values to check collateral. Real estate, inventory, and accounts receivable come from Sources &amp; Uses. Equipment is entered on the analyzer summary and is not added to the loan.</p>
      ) : (
        <>
          <p>
            {collateral.reason || 'The senior loan is inside the collateral limits.'}
            {' '}The senior loan is the Sources &amp; Uses bank loan, including real estate financing and any pari passu loan. The seller note is not included.
          </p>
          <div className="deal-report-collateral-lines">
            {collateral.lines.map(line => (
              <div className="deal-report-kv" key={line.key}>
                <span>
                  {line.label}
                  {' · '}
                  {fmtMoney(line.gross)}
                  {' at '}
                  {fmtPct(line.rate * 100, 0)}
                  {line.included ? '' : ' · not included'}
                </span>
                <span style={{ color: finMoneyColor(line.included ? line.lendable : 0) }}>{line.included ? fmtMoney(line.lendable) : '$0'}</span>
              </div>
            ))}
            <div className="deal-report-kv">
              <span>Lendable collateral</span>
              <span style={{ color: finMoneyColor(collateral.lendableCollateral) }}>{fmtMoney(collateral.lendableCollateral)}</span>
            </div>
            <div className="deal-report-kv">
              <span>Senior loan</span>
              <span style={{ color: finMoneyColor(collateral.seniorLoan) }}>{fmtMoney(collateral.seniorLoan)}</span>
            </div>
            <div className="deal-report-kv">
              <span>Airball</span>
              <span style={{ color: collateral.airball > 0 ? '#b91c1c' : finMoneyColor(collateral.airball) }}>{fmtMoney(collateral.airball)}</span>
            </div>
            <div className="deal-report-kv">
              <span>Coverage</span>
              <span>{coverageText(collateral)}</span>
            </div>
          </div>
          {collateral.airball > 0 && collateral.ways && (
            <>
              <h3>Ways to close the gap</h3>
              <p>These amounts are not applied to the deal.</p>
              <div className="deal-report-kv">
                <span>Seller note on full standby</span>
                <span style={{ color: finMoneyColor(collateral.ways.sellerNoteOnStandby) }}>{fmtMoney(collateral.ways.sellerNoteOnStandby)}</span>
              </div>
              <div className="deal-report-kv">
                <span>More buyer equity</span>
                <span style={{ color: finMoneyColor(collateral.ways.buyerEquity) }}>{fmtMoney(collateral.ways.buyerEquity)}</span>
              </div>
              <div className="deal-report-kv">
                <span>Additional real estate</span>
                <span style={{ color: collateral.ways.realEstate == null ? '#1c1917' : finMoneyColor(collateral.ways.realEstate) }}>{collateral.ways.realEstate == null ? '—' : fmtMoney(collateral.ways.realEstate)}</span>
              </div>
              <div className="deal-report-kv">
                <span>Price reduction</span>
                <span style={{ color: collateral.ways.priceReduction == null ? '#1c1917' : finMoneyColor(collateral.ways.priceReduction) }}>{collateral.ways.priceReduction == null ? '—' : fmtMoney(collateral.ways.priceReduction)}</span>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

export default function CollateralGapCard({ state, set }) {
  const result = collateralFromState(state);
  const col = state.collateral || {};
  const rates = col.rates || {};
  const thresholds = col.thresholds || {};
  const checked = result.status === 'checked';

  const patch = partial => set({
    ...state,
    collateral: { ...col, ...partial },
  });
  const patchRate = (key, value) => patch({ rates: { ...rates, [key]: value } });
  const patchThreshold = (key, value) => patch({ thresholds: { ...thresholds, [key]: value } });

  return (
    <section className="card az-collateral" aria-label="Collateral gap">
      <div className="az-collateral-head">
        <div>
          <h2 className="az-collateral-title">Collateral gap</h2>
          <p className="az-collateral-lead">
            Lendable collateral is each asset at its advance rate. Airball is the senior loan minus that collateral. It cannot go below zero.
          </p>
        </div>
        <span className={flagClass(checked ? result.flag : 'none')}>{flagLabel(result)}</span>
      </div>

      {!checked ? (
        <p className="az-collateral-empty">Add asset values to check collateral.</p>
      ) : (
        <>
          {result.reason ? <p className="az-collateral-reason">{result.reason}</p> : null}
          <div className="az-collateral-assets" role="table" aria-label="Lendable collateral">
            <div className="az-collateral-asset az-collateral-asset-head" role="row">
              <span>Asset</span>
              <span>Value</span>
              <span>Advance</span>
              <span>Lendable</span>
            </div>
            {result.lines.map(line => (
              <div className="az-collateral-asset" role="row" key={line.key}>
                <span>
                  {line.label}
                  {!line.included ? <small> Not counted until it transfers</small> : null}
                </span>
                <span>{fmtMoney(line.gross)}</span>
                <span>{fmtPct(line.rate * 100, 0)}</span>
                <span style={{ color: finMoneyColor(line.lendable) }}>{fmtMoney(line.lendable)}</span>
              </div>
            ))}
          </div>
          <div className="az-collateral-figures">
            <div className="az-collateral-figure">
              <span className="lbl">Lendable collateral</span>
              <strong style={{ color: finMoneyColor(result.lendableCollateral) }}>{fmtMoney(result.lendableCollateral)}</strong>
            </div>
            <div className="az-collateral-figure">
              <span className="lbl">Senior loan</span>
              <strong style={{ color: finMoneyColor(result.seniorLoan) }}>{fmtMoney(result.seniorLoan)}</strong>
            </div>
            <div className={`az-collateral-figure ${result.flag === 'red' ? 'is-red' : result.flag === 'amber' ? 'is-amber' : ''}`}>
              <span className="lbl">Airball</span>
              <strong style={{ color: result.airball > 0 ? '#b91c1c' : finMoneyColor(result.airball) }}>{fmtMoney(result.airball)}</strong>
            </div>
            <div className="az-collateral-figure">
              <span className="lbl">Coverage</span>
              <strong>{coverageText(result)}</strong>
            </div>
          </div>
          {result.airball > 0 && result.ways && (
            <div className="az-collateral-close">
              <h3>Ways to close the gap</h3>
              <p>
                These amounts would close the gap. They do not change this deal.
                {result.ways.priceClosesGap ? '' : ' The price reduction is larger than the current price, or other senior debt would remain, so a price cut alone does not close it.'}
              </p>
              <div className="az-collateral-ways">
                <div className="az-collateral-figure">
                  <span className="lbl">Seller note on full standby</span>
                  <strong style={{ color: finMoneyColor(result.ways.sellerNoteOnStandby) }}>{fmtMoney(result.ways.sellerNoteOnStandby)}</strong>
                </div>
                <div className="az-collateral-figure">
                  <span className="lbl">More buyer equity</span>
                  <strong style={{ color: finMoneyColor(result.ways.buyerEquity) }}>{fmtMoney(result.ways.buyerEquity)}</strong>
                </div>
                <div className="az-collateral-figure">
                  <span className="lbl">Additional real estate</span>
                  <strong style={{ color: result.ways.realEstate == null ? '#1c1917' : finMoneyColor(result.ways.realEstate) }}>{result.ways.realEstate == null ? '—' : fmtMoney(result.ways.realEstate)}</strong>
                </div>
                <div className="az-collateral-figure">
                  <span className="lbl">Price reduction</span>
                  <strong style={{ color: result.ways.priceReduction == null ? '#1c1917' : finMoneyColor(result.ways.priceReduction) }}>{result.ways.priceReduction == null ? '—' : fmtMoney(result.ways.priceReduction)}</strong>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <div className="az-collateral-edit">
        <h3>Deal inputs</h3>
        <p className="az-collateral-note">
          Real estate, inventory, and accounts receivable come from Sources &amp; Uses. Equipment is collateral only and does not change the loan. A blank rate or threshold keeps the company default.
        </p>
        <div className="az-collateral-fields">
          <NumberField
            label="Equipment / FF&E"
            value={col.ffe ?? ''}
            placeholder="0"
            onChange={value => patch({ ffe: value })}
          />
          <label className="az-collateral-toggle">
            <input
              type="checkbox"
              checked={col.arTransfers === true}
              onChange={e => patch({ arTransfers: e.target.checked })}
            />
            <span>Accounts receivable transfer with the sale</span>
          </label>
        </div>
        <h3>Advance rates and flag thresholds</h3>
        <div className="az-collateral-fields">
          <NumberField label="Real estate %" value={rates.realEstate ?? ''} placeholder={String(DEFAULTS.rates.realEstate * 100)} onChange={value => patchRate('realEstate', value)} />
          <NumberField label="Equipment %" value={rates.equipment ?? ''} placeholder={String(DEFAULTS.rates.equipment * 100)} onChange={value => patchRate('equipment', value)} />
          <NumberField label="Inventory %" value={rates.inventory ?? ''} placeholder={String(DEFAULTS.rates.inventory * 100)} onChange={value => patchRate('inventory', value)} />
          <NumberField label="Receivables %" value={rates.accountsReceivable ?? ''} placeholder={String(DEFAULTS.rates.accountsReceivable * 100)} onChange={value => patchRate('accountsReceivable', value)} />
          <NumberField label="Red above" value={thresholds.redSeniorLoan ?? ''} placeholder={DEFAULTS.thresholds.redSeniorLoan.toLocaleString('en-US')} onChange={value => patchThreshold('redSeniorLoan', value)} />
          <NumberField label="Amber above" value={thresholds.amberSeniorLoan ?? ''} placeholder={DEFAULTS.thresholds.amberSeniorLoan.toLocaleString('en-US')} onChange={value => patchThreshold('amberSeniorLoan', value)} />
          <NumberField label="Amber coverage below %" value={thresholds.amberCoverage ?? ''} placeholder={String(DEFAULTS.thresholds.amberCoverage * 100)} onChange={value => patchThreshold('amberCoverage', value)} />
        </div>
      </div>
    </section>
  );
}
