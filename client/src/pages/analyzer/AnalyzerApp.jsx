import React from 'react';
import './analyzer.css';
import { getAnalyzerFirebase, signOutAnalyzer } from './analyzerFirebase.js';
import {
  pn, isPT, calcSDE, isYtdYear, yearNum, sortedByYear, uniquifyYears,
  mostRecentYearData, mostRecentYear, wtdSDE, recentSDE, fairMarketSde,
  rentNormalization, preserveRentModel,
} from './sdeBasis.js';
import {
  dealSlug, toSavedAtMillis, stripDealMeta, dealForExport,
  savedByLabel, formatSavedAt, isOwnWrite, decideDealSync,
} from './dealSync.js';
import ProjectionsTab from './ProjectionsTab.jsx';
import { analyzerSessionUser, fallbackSignInProvider, ownsSavedDeal } from './analyzerAccess.js';
import { fetchPortalFirebaseToken } from './portalFirebaseAuth.js';

const firebase = getAnalyzerFirebase();
import industryBenchmarks from '../../../../shared/industryBenchmarks.cjs';
import { IndustryExtraSections, IndustryReviewExtras } from './IndustryExtras.jsx';
import DealReportView from './DealReportView.jsx';
import { buildDealReport, collateralFromState, computeNetProceeds, buildNlb, workingMarketPrice, marketPriceDrift, stressPrices, maxPriceForEarnings } from '@shared/dealReport.mjs';
import CollateralGapCard from './CollateralGapCard.jsx';
import { priorCalendarYear, weightPhrase, lookbackCap, applyYearWindow, migrateDealYears } from '@shared/dealYears.mjs';
import { applyImportedIncome, blankYear, blankBs } from './taxImport.js';
import { FIN_INK, FIN_NEG, FIN_POS, finMoneyColor, finPctColor, isCalculatedSpreadRow } from '../../finColors.js';

const { useState, useEffect, useMemo, useRef } = React;

/* ── Utilities ─────────────────────────────────────── */
const fmtD = (n, d=0) => {
  const v = Number(n);
  if (isNaN(v)) return '$0';
  const s = Math.abs(v).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
  return v < 0 ? `-$${s}` : `$${s}`;
};
const isRecentCol = (year, mostRecent) => (
  mostRecent != null && mostRecent !== '' && String(year).toUpperCase() !== 'YTD' && Number(year) === Number(mostRecent)
);
const RecentTag = ({ show }) => show ? <span className="az-recent-tag">Most recent</span> : null;

/* ── YTD annualization helpers ─────────────────────────────────────────────── */
// Returns months elapsed from a "YYYY-MM" string (1–11; 12 = full year, treated as-is)
const ytdMonthsFromStr = through => {
  if (!through) return 0;
  const m = Number(through.split('-')[1]);
  return (m >= 1 && m <= 11) ? m : 0;
};
// Scale all numeric fields of a year-data object by (12 / months)
const annualizeYTD = (yd, months) => {
  if (!months) return yd;
  const f = 12 / months;
  const sc = v => String(Math.round(pn(v) * f));
  return {
    ...yd,
    revenue: sc(yd.revenue), cogs: sc(yd.cogs), opx: sc(yd.opx),
    otherIncome: sc(yd.otherIncome||0), interest: sc(yd.interest),
    taxes: sc(yd.taxes), depreciation: sc(yd.depreciation),
    amortization: sc(yd.amortization), ownerComp: sc(yd.ownerComp),
    addBacks: (yd.addBacks||[]).map(ab=>({...ab, amount: sc(ab.amount)})),
    rent: sc(yd.rent||0), rentAdj: sc(yd.rentAdj||0),
    fairMarketRent: yd.fairMarketRent===''||yd.fairMarketRent==null ? yd.fairMarketRent : sc(yd.fairMarketRent),
    reNormValue: yd.reNormValue,
    capRate: yd.capRate,
    reIncluded: yd.reIncluded,
    rentNormMethod: yd.rentNormMethod,
    rentNormMode: yd.rentNormMode,
  };
};
// Returns annualized SDE from ytdData + through string, or 0 if not computable
const annYTDSDE = (ytdData, ytdThrough) => {
  const m = ytdMonthsFromStr(ytdThrough);
  return m > 0 ? calcSDE(annualizeYTD(ytdData, m)).sde : 0;
};
// Central SDE resolver — used by all tabs
// Buyer's Salary (normalization set on the Income Statement tab, defaults to $75,000) is a
// forward-looking replacement-owner cost. It is subtracted from DSCR and cash-flow figures
// only. Fair market multiples use rawBasis (the latest year column's SDE, or the weighted
// average) — the same number that column shows — and do not subtract this salary.
const resolveSDE = (state) => {
  const buyerSalary = pn(state.buyerSalary);
  const rawWt  = wtdSDE(state.years, state.lookback);
  const rawRec = recentSDE(state.years);
  const rawAnn = (state.ytdEnabled && state.ytdThrough) ? annYTDSDE(state.ytdData, state.ytdThrough) : 0;
  // Market price uses Weighted Avg or Most Recent completed tax year only.
  // YTD is trend-only — never a valuation basis (legacy 'ytd' basis falls back to recent).
  const basisKey = state.sdeBasis === 'weighted' ? 'weighted' : 'recent';
  const rawBasis = fairMarketSde(state.years, basisKey, state.lookback);
  const wt  = rawWt - buyerSalary;
  const rec = rawRec - buyerSalary;
  const ann = rawAnn ? rawAnn - buyerSalary : 0;
  const basis = rawBasis - buyerSalary;
  return { wt, rec, ann, basis, rawWt, rawRec, rawAnn, rawBasis, buyerSalary, basisKey };
};
const MONTH_NAMES = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

/* ── Financial Performance Spread (shared: Income Statement + Deal Report) ── */
const SPREAD_ROWS = [
  ['Revenue',               y=>calcSDE(y).rev,   false],
  ['COGS / Cost of Sales',  y=>calcSDE(y).cogs,  false],
  ['Gross Profit',          y=>calcSDE(y).gp,    true],
  ['Operating Expenses',    y=>calcSDE(y).opx,   false],
  ['Net Operating Income',  y=>calcSDE(y).noi,   true],
  ['+ Interest',            y=>calcSDE(y).int,   false],
  ['+ Taxes',               y=>calcSDE(y).taxes, false],
  ['+ Depreciation',        y=>calcSDE(y).dep,   false],
  ['+ Amortization',        y=>calcSDE(y).amor,  false],
  ['EBITDA',                y=>calcSDE(y).ebitda,true],
  ["Owner's Compensation",  y=>calcSDE(y).oc,    false],
  ['Adjusted EBITDA',       y=>calcSDE(y).adjE,  true],
  ['Add-Backs',             y=>calcSDE(y).ab,    false],
  ['Rent adjustment',       y=>calcSDE(y).rentAB,false],
  ["Seller's Discretionary Earnings",y=>calcSDE(y).sde,true],
];

const FinancialSpreadTable = ({years, ytdThrough='', mostRecentYear=null}) => {
  const months = ytdMonthsFromStr(ytdThrough);
  const wide = years.filter(y => !isYtdYear(y)).length > 3;
  return (
  <div className="az-hscroll">
  <table className="az-spread-table" style={{width:'100%', minWidth: wide ? 180 + years.length * 150 : undefined, fontSize:11, borderCollapse:'collapse'}}>
    <thead>
      <tr style={{borderBottom:'2px solid #e6dfd6'}}>
        <th style={{textAlign:'left',padding:'5px 0',color:'#44403c',fontSize:10,textTransform:'uppercase',letterSpacing:'0.06em',fontWeight:600,width:wide?180:'36%',minWidth:wide?180:undefined}}>Metric</th>
        {years.map((y,i)=>{
          const isYTD = isYtdYear(y);
          const hasAnn = isYTD && months > 0;
          return [
            <th key={'y'+i} style={{textAlign:'right',padding:'5px 8px',color:'#44403c',fontSize:10,textTransform:'uppercase',fontWeight:600}}>
              {isYTD && months > 0 ? `YTD (${months}mo)` : (isYTD ? 'YTD' : y.year)}
              <RecentTag show={isRecentCol(y.year, mostRecentYear)} />
            </th>,
            hasAnn
              ? <th key={'y'+i+'ann'} style={{textAlign:'right',padding:'5px 8px',color:'#6d28d9',fontSize:9,fontWeight:600,textTransform:'uppercase',letterSpacing:'0.04em'}}>Ann.</th>
              : null,
            <th key={'y'+i+'p'} style={{textAlign:'right',padding:'5px 12px 5px 0',color:'#44403c',fontSize:9,fontWeight:400}}>% Rev</th>
          ];
        })}
      </tr>
    </thead>
    <tbody>
      {SPREAD_ROWS.map(([lbl,fn,bold])=>{
        const isSDE=lbl.startsWith("Seller");
        const calculated=isCalculatedSpreadRow(lbl, bold, isSDE);
        return (
          <tr key={lbl} style={{borderBottom:`1px solid ${bold?'#e6dfd6':'#efe8e0'}`,background:isSDE?'#f8efe8':bold?'#f8efe8':'transparent'}}>
            <td style={{padding:'5px 0',color:isSDE?'#C4592F':bold?'#44403c':'#57534e',fontWeight:bold?600:400,fontSize:11}}>{lbl}</td>
            {years.map((y,i)=>{
              const isYTD = isYtdYear(y);
              const hasAnn = isYTD && months > 0;
              const annYd = hasAnn ? annualizeYTD(y, months) : null;
              const v=fn(y), rev=calcSDE(y).rev;
              const va = hasAnn ? fn(annYd) : null;
              const annRev = hasAnn ? calcSDE(annYd).rev : 0;
              const pctVal=lbl==='Revenue'?100:(rev>0?(v/rev*100):null);
              const p=lbl==='Revenue'?'100%':(rev>0?`${(v/rev*100).toFixed(1)}%`:'—');
              const annPctVal=hasAnn?(lbl==='Revenue'?100:(annRev>0?(va/annRev*100):null)):null;
              const pa=hasAnn?(lbl==='Revenue'?'100%':(annRev>0?`${(va/annRev*100).toFixed(1)}%`:'—')):null;
              const moneyColor=calculated?finMoneyColor(v):FIN_INK;
              const annMoneyColor=calculated?finMoneyColor(va):FIN_INK;
              const pctColor=pctVal==null?FIN_INK:finPctColor(pctVal);
              const annPctColor=annPctVal==null?FIN_INK:finPctColor(annPctVal);
              return [
                <td key={'y'+i} className={v<0?'rpt-red':calculated&&v>0?'rpt-green':''} style={{textAlign:'right',padding:'5px 8px',fontFamily:'monospace',color:moneyColor,fontWeight:bold?600:400}}>{fmtD(v)}</td>,
                hasAnn
                  ? <td key={'y'+i+'ann'} className={va<0?'rpt-red':calculated&&va>0?'rpt-green':''} style={{textAlign:'right',padding:'5px 8px',fontFamily:'monospace',color:annMoneyColor,fontWeight:bold?600:400,fontSize:10,fontStyle:'italic'}}>{fmtD(va)}</td>
                  : null,
                <td key={'y'+i+'p'} className={(hasAnn?annPctVal:pctVal)<0?'rpt-red':''} style={{textAlign:'right',padding:'5px 12px 5px 0',fontFamily:'monospace',color:hasAnn?annPctColor:pctColor,fontSize:10}}>{hasAnn ? pa : p}</td>
              ];
            })}
          </tr>
        );
      })}
    </tbody>
  </table>
  </div>
  );
};

/* ── Default state ─────────────────────────────────── */
const initState = () => {
  const mostRecentYear = priorCalendarYear();
  const lookback = 3;
  return {
  dealName:'', advisorName:'', ytdEnabled:false, ytdThrough:'',
  mostRecentYear, lookback,
  years:[blankYear(mostRecentYear-2),blankYear(mostRecentYear-1),blankYear(mostRecentYear)],
  ytdData:blankYear('YTD'),
  sdeBasis:'recent', customMults:[], dscrMin:1.25,
  loanRate:10.75, loanAmort:10, dpPct:10, reAmort:25,
  loanStructure:'7a', re504Rate:6.5, ppLoan:0, ppRate:7.5, ppAmort:10,
  su:{marketPrice:'',sellerFin:'',sfRate:'',sfAmort:'',reVal:'',wc:'',arVal:'',invVal:'',closing:15000},
  bs:[blankBs(),blankBs(),blankBs()],
  np:{gross:'',cash:'',ap:'',ltd:'',mortgage:'',commission:'10',legal:'',sbaFee:'',closingCosts:'',taxRate:'',customDeds:[]},
  nlb:{pct:20,nextSDE:''},
  ind:{name:'',naics:'',source:'',reportYear:'',grossMarginPct:'',cogsPct:'',preTaxProfitPct:'',netMarginPct:'',sdeMult:'',revenueMultPct:'',ebitMult:'',ebitdaMult:'',sdeMultUnder1M:'',sdeMult1to5M:'',sdeMultOver5M:'',ebitdaMultUnder1M:'',ebitdaMult1to5M:'',ebitdaMultOver5M:'',financialRatios:null,expertRatings:null,expertExpenses:null,expertBenchmarks:null,expertInsights:null},
  roi:{growthPct:'0',exitYears:'10',exitMultiple:''},
  seller:{askingPrice:'',contingencyPct:'10'},
  buyerSalary:'75000',
  notes:'',
  yearArchive:{},
  collateral:{ffe:'',arTransfers:false,rates:{},thresholds:{}},
  _net:0,
};};

function readAnalyzerPreview() {
  if (!import.meta.env.DEV) return null;
  try {
    const raw = window.__ANALYZER_PREVIEW__;
    if (!raw || raw.token !== 'collateral-sample') return null;
    return raw;
  } catch {
    return null;
  }
}

function collateralBadge(deal) {
  try {
    const flag = collateralFromState(deal).flag;
    return flag === 'red' || flag === 'amber' ? flag : null;
  } catch {
    return null;
  }
}

const ANALYZER_DRAFT_KEY = 'analyzer_draft';

function saveDraft(data) {
  try { localStorage.setItem(ANALYZER_DRAFT_KEY, JSON.stringify(data)); } catch { /* storage full */ }
}

function loadDraft() {
  try { return JSON.parse(localStorage.getItem(ANALYZER_DRAFT_KEY) || 'null'); } catch { return null; }
}

function clearDraft() {
  try { localStorage.removeItem(ANALYZER_DRAFT_KEY); } catch { /* */ }
}

/* ── Number Input ──────────────────────────────────── */
const NI = ({value,onChange,placeholder='',disabled=false,cls=''}) => {
  const [disp,setDisp]=useState('');
  useEffect(()=>{
    if(value===''||value===null||value===undefined){setDisp('');return;}
    const n=parseFloat(String(value).replace(/[$,]/g,''));
    setDisp(isNaN(n)?'':n.toLocaleString('en-US'));
  },[value]);
  return <input type="text" value={disp} disabled={disabled}
    className={`input-field ${cls}`} placeholder={placeholder}
    onChange={e=>{setDisp(e.target.value);const n=parseFloat(e.target.value.replace(/[$,]/g,''));onChange(isNaN(n)?'':n);}}
    onBlur={()=>{const n=parseFloat(String(disp).replace(/[$,]/g,''));setDisp(isNaN(n)?'':n.toLocaleString('en-US'));}}/>;
};

/* ── Calc display ──────────────────────────────────── */
const CF = ({v,neg=false,deduction=false}) => <div className="calc-field" style={{color:deduction?finMoneyColor(v,{deduction:true}):finMoneyColor(v)}}>{(v===''||v===undefined)?'—':fmtD(v)}</div>;

/* ── Toggle ────────────────────────────────────────── */
const Tog = ({on,set,label}) => (
  <label className="flex items-center gap-2 cursor-pointer select-none">
    <div className="relative w-10 h-5">
      <input type="checkbox" className="sr-only" checked={on} onChange={e=>set(e.target.checked)}/>
      <div className={`w-10 h-5 rounded-full transition-colors ${on?'bg-blue-600':'bg-gray-700'}`}/>
      <div className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${on?'translate-x-5':''}`}/>
    </div>
    {label&&<span className="text-sm text-gray-300">{label}</span>}
  </label>
);

/* ── SVG Bar Chart ─────────────────────────────────── */
const BarChart = ({data,dataKey,color=FIN_POS,label='',fmtAxis}) => {
  const W=340,H=168,PAD={t:16,r:16,b:36,l:72};
  const vals=data.map(d=>d[dataKey]||0);
  const maxV=Math.max(...vals,1);
  const minV=Math.min(...vals,0);
  const range=maxV-minV||1;
  const innerW=W-PAD.l-PAD.r, innerH=H-PAD.t-PAD.b;
  const bw=Math.floor(innerW/data.length*0.6);
  const gap=innerW/data.length;
  const scaleY=v=>(innerH*(1-(v-minV)/range));
  const zeroY=scaleY(0);
  const fmtTick=fmtAxis||(v=>{ const a=Math.abs(v); if(a>=1000000)return '$'+(v/1000000).toFixed(1)+'M'; if(a>=1000)return '$'+(v/1000).toFixed(0)+'k'; return '$'+v; });
  const ticks=4;
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{overflow:'hidden'}}>
      {Array.from({length:ticks+1},(_,i)=>{
        const v=minV+(range/ticks)*i;
        const y=PAD.t+scaleY(v);
        return <g key={i}><line x1={PAD.l} x2={PAD.l+innerW} y1={y} y2={y} stroke="#a8a29e" strokeDasharray="3 3"/><text x={PAD.l-8} y={y+4} textAnchor="end" fontSize="9" fill="#57534e">{fmtTick(v)}</text></g>;
      })}
      {data.map((d,i)=>{
        const x=PAD.l+gap*i+gap/2-bw/2;
        const val=d[dataKey]||0;
        const barH=Math.abs(scaleY(val)-zeroY);
        const by=PAD.t+Math.min(scaleY(val),zeroY);
        return (
          <g key={i}>
            <rect x={x} y={by} width={bw} height={Math.max(barH,1)} fill={val<0?FIN_NEG:color} rx="2"/>
            <text x={x+bw/2} y={PAD.t+innerH+18} textAnchor="middle" fontSize="10" fill="#57534e">{d.year}</text>
          </g>
        );
      })}
      <line x1={PAD.l} x2={PAD.l} y1={PAD.t} y2={PAD.t+innerH} stroke="#44403c"/>
      <line x1={PAD.l} x2={PAD.l+innerW} y1={PAD.t+zeroY} y2={PAD.t+zeroY} stroke="#44403c"/>
    </svg>
  );
};

/* ── SVG Line Chart ────────────────────────────────── */
const LineChart = ({data,dataKey,color=FIN_POS}) => {
  const W=340,H=148,PAD={t:16,r:16,b:36,l:72};
  const vals=data.map(d=>d[dataKey]||0);
  const maxV=Math.max(...vals,1),minV=Math.min(...vals,0);
  const range=maxV-minV||1;
  const innerW=W-PAD.l-PAD.r, innerH=H-PAD.t-PAD.b;
  const gap=innerW/(data.length-1||1);
  const scaleY=v=>innerH*(1-(v-minV)/range);
  const fmtTick=v=>{ const a=Math.abs(v); if(a>=1000000)return '$'+(v/1000000).toFixed(1)+'M'; if(a>=1000)return '$'+(v/1000).toFixed(0)+'k'; return '$'+v; };
  const pts=data.map((d,i)=>`${PAD.l+gap*i},${PAD.t+scaleY(d[dataKey]||0)}`).join(' ');
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{overflow:'hidden'}}>
      {[0,1,2,3,4].map(i=>{
        const v=minV+(range/4)*i; const y=PAD.t+scaleY(v);
        return <g key={i}><line x1={PAD.l} x2={PAD.l+innerW} y1={y} y2={y} stroke="#a8a29e" strokeDasharray="3 3"/><text x={PAD.l-8} y={y+4} textAnchor="end" fontSize="9" fill="#57534e">{fmtTick(v)}</text></g>;
      })}
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2"/>
      {data.map((d,i)=>(
        <g key={i}>
          <circle cx={PAD.l+gap*i} cy={PAD.t+scaleY(d[dataKey]||0)} r="4" fill={(d[dataKey]||0)<0?FIN_NEG:color}/>
          <text x={PAD.l+gap*i} y={PAD.t+innerH+18} textAnchor="middle" fontSize="10" fill="#57534e">{d.year}</text>
        </g>
      ))}
      <line x1={PAD.l} x2={PAD.l} y1={PAD.t} y2={PAD.t+innerH} stroke="#44403c"/>
      <line x1={PAD.l} x2={PAD.l+innerW} y1={PAD.t+innerH} y2={PAD.t+innerH} stroke="#44403c"/>
    </svg>
  );
};

/* ── SVG Stacked Bar ───────────────────────────────── */
const StackedBar = ({data}) => {
  const W=480,H=228,PAD={t:16,r:128,b:44,l:72};
  const keys=[{k:'ebitda',c:FIN_POS,l:'EBITDA'},{k:'oc',c:'#1d4ed8',l:"Owner's Comp"},{k:'ab',c:'#b45309',l:'Add-backs'},{k:'rent',c:'#6d28d9',l:'Rent adj'}];
  const posOf=d=>keys.reduce((s,k)=>s+Math.max(0,d[k.k]||0),0);
  const negOf=d=>Math.min(0,d.rent||0);
  const maxV=Math.max(...data.map(posOf),1);
  const minV=Math.min(...data.map(negOf),0);
  const range=maxV-minV||1;
  const innerW=W-PAD.l-PAD.r, innerH=H-PAD.t-PAD.b;
  const yAt=v=>PAD.t+innerH*(1-(v-minV)/range);
  const zeroY=yAt(0);
  const bw=Math.floor(innerW/data.length*0.55);
  const gap=innerW/data.length;
  const tick=v=>{const a=Math.abs(v);return (v<0?'-':'')+(a>=1000000?'$'+(a/1000000).toFixed(1)+'M':a>=1000?'$'+(a/1000).toFixed(0)+'k':'$'+Math.round(a));};
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{overflow:'hidden'}}>
      {[0,1,2,3,4].map(i=>{
        const v=minV+(range/4)*i; const y=yAt(v);
        return <g key={i}><line x1={PAD.l} x2={PAD.l+innerW} y1={y} y2={y} stroke="#a8a29e" strokeDasharray="3 3"/><text x={PAD.l-8} y={y+4} textAnchor="end" fontSize="9" fill="#57534e">{tick(v)}</text></g>;
      })}
      {data.map((d,i)=>{
        const x=PAD.l+gap*i+gap/2-bw/2;
        let cum=0;
        const rent=d.rent||0;
        return <g key={i}>
          {keys.map(k=>{
            const val=Math.max(0,d[k.k]||0);
            if(!val) return null;
            const top=yAt(cum+val);
            const height=yAt(cum)-top;
            cum+=val;
            return <rect key={k.k} x={x} y={top} width={bw} height={Math.max(height,0)} fill={k.c} rx="1"/>;
          })}
          {rent<0 && (
            <rect x={x} y={zeroY} width={bw} height={Math.max(yAt(rent)-zeroY,1)} fill="#6d28d9" rx="1"/>
          )}
          <text x={x+bw/2} y={PAD.t+innerH+16} textAnchor="middle" fontSize="10" fill="#57534e">{d.year}</text>
        </g>;
      })}
      <line x1={PAD.l} x2={PAD.l} y1={PAD.t} y2={PAD.t+innerH} stroke="#44403c"/>
      <line x1={PAD.l} x2={PAD.l+innerW} y1={zeroY} y2={zeroY} stroke="#44403c"/>
      {/* Legend */}
      {keys.map((k,i)=>(
        <g key={k.k} transform={`translate(${PAD.l+innerW+10},${PAD.t+i*22})`}>
          <rect width="10" height="10" fill={k.c} rx="2"/>
          <text x="14" y="9" fontSize="10" fill="#57534e">{k.l}</text>
        </g>
      ))}
    </svg>
  );
};

/* ── Rent normalization ────────────────────────────── */
const RentNormBlock = ({yd, onChange, reVal=0}) => {
  const norm = rentNormalization(yd);
  const legacy = yd.rentNormMode !== 'rule';
  const method = yd.rentNormMethod === 'cap' ? 'cap' : 'fmr';
  const adopt = patch => onChange({
    ...yd,
    rentNormMode: 'rule',
    rentNormMethod: method,
    reIncluded: !!yd.reIncluded,
    ...patch,
  });
  return (
    <div className="border-t border-gray-800">
      <div style={{marginBottom:'var(--gap-field)'}}>
        <span className="text-sm font-semibold text-gray-400 uppercase tracking-wide">Rent normalization</span>
        <p style={{fontSize:12,color:'#57534e',lineHeight:1.45,margin:'6px 0 0'}}>
          Actual rent is already inside operating expenses. SDE changes by the difference between that rent and a normalized occupancy cost. Above-market rent is added back. Below-market rent is deducted. If the real estate is purchased with the business, the full rent is added back.
        </p>
      </div>
      {legacy && (
        <div role="status" style={{background:'#fff7ed',border:'1px solid #b45309',borderRadius:6,padding:'10px 12px',fontSize:12,color:'#c2410c',lineHeight:1.45,marginBottom:'var(--gap-field)'}}>
          Saved rent adjustment of {fmtD(norm.adjustment)} is kept, so this year’s SDE does not change. Enter a market rent, a cap rate, or include the real estate to use the normalization rule.
        </div>
      )}
      {reVal>0 && !yd.reIncluded && (
        <div style={{background:'rgba(217,119,6,0.08)',border:'1px solid rgba(217,119,6,0.2)',borderRadius:6,padding:'10px 12px',fontSize:12,color:'#b45309',lineHeight:1.45,marginBottom:'var(--gap-field)'}}>
          Sources &amp; Uses includes real estate of {fmtD(reVal)}. Turn on “Real estate included in the sale” when the buyer will own it and the rent should be added back.
        </div>
      )}
      <div className="az-rent-grid">
        <div className="field-group">
          <span className="lbl">Actual rent paid (already in OpEx)</span>
          <NI value={yd.rent} onChange={v=>adopt({rent:v})}/>
        </div>
        <div className="field-group">
          <span className="lbl">Real estate included in the sale</span>
          <Tog on={!!yd.reIncluded} set={v=>adopt({reIncluded:v})} label={yd.reIncluded ? 'Yes — full rent added back' : 'No'}/>
        </div>
      </div>
      <div className="field-group">
        <span className="lbl">Normalized occupancy cost</span>
        <div className="az-seg" role="group" aria-label="Normalization method">
          {[['fmr','Fair market rent'],['cap','Value × cap rate']].map(([id,label])=>(
            <button key={id} type="button" className="az-seg-btn"
              aria-pressed={method===id}
              onClick={()=>adopt({rentNormMethod:id})}
              style={{background:method===id?'#1d4ed8':'#f7f3ee',color:method===id?'#fff':'#57534e',border:'none',cursor:'pointer'}}>
              {label}
            </button>
          ))}
        </div>
        <p style={{fontSize:12,color:'#57534e',lineHeight:1.45,margin:'6px 0 0'}}>
          Value × cap rate is optional in every case, including when the real estate is included in the sale. While the real estate is included, the add-back is still the full rent.
        </p>
      </div>
      {method==='fmr' ? (
        <div className="az-rent-grid">
          <div className="field-group">
            <span className="lbl">Fair market rent</span>
            <NI value={yd.fairMarketRent} placeholder={yd.rent ? 'Same as actual until entered' : '0'} onChange={v=>adopt({fairMarketRent:v})}/>
          </div>
          <div className="field-group">
            <span className="lbl">Normalized occupancy cost</span>
            <CF v={norm.normalizedCost==null ? '' : (norm.includedInSale ? 0 : norm.normalizedCost)}/>
          </div>
        </div>
      ) : (
        <div className="az-rent-grid">
          <div className="field-group">
            <span className="lbl">Real estate value</span>
            <NI value={yd.reNormValue} placeholder="0" onChange={v=>adopt({reNormValue:v})}/>
          </div>
          <div className="field-group">
            <span className="lbl">Cap rate (%)</span>
            <NI value={yd.capRate} placeholder="8" onChange={v=>adopt({capRate:v})}/>
            <p style={{fontSize:12,color:'#57534e',lineHeight:1.45,margin:'6px 0 0'}}>8 means 8%. Occupancy cost = value × cap rate.</p>
          </div>
        </div>
      )}
      <div className="az-rent-grid">
        <div className="field-group">
          <span className="lbl">Rent adjustment to SDE</span>
          <CF v={norm.adjustment}/>
          <p style={{fontSize:12,color:'#57534e',lineHeight:1.45,margin:'6px 0 0'}}>
            {legacy
              ? 'Saved adjustment. It stays until a market rent, a cap rate, or included real estate is entered.'
              : norm.includedInSale
                ? 'Full rent is added back. Occupancy cost becomes debt service.'
                : norm.complete
                  ? 'Actual rent minus the normalized occupancy cost.'
                  : 'Enter a market rent or a value and cap rate. Until then the adjustment is zero.'}
          </p>
        </div>
      </div>
    </div>
  );
};

/* ── Year Section ──────────────────────────────────── */
const pctRev=(v,rev)=>rev>0?`${(v/rev*100).toFixed(1)}%`:'';
const PctBadge=({v,rev})=>{ const p=pctRev(v,rev); const n=rev>0?(Number(v)/Number(rev))*100:null; return p?<span style={{fontSize:9,color:n==null?FIN_INK:finPctColor(n),marginLeft:4}}>({p})</span>:null; };

const YearSec = ({yd,onChange,onImport,reVal=0,yearEditable=true,mostRecentYear=null}) => {
  const c=calcSDE(yd);
  const set=(f,v)=>onChange({...yd,[f]:v});
  const addAB=()=>{const sid=Date.now();onChange({...yd,addBacks:[...(yd.addBacks||[]),{id:sid,sharedId:sid,label:'',amount:''}]});};
  const rmAB=id=>onChange({...yd,addBacks:(yd.addBacks||[]).filter(a=>a.id!==id)});
  const upAB=(id,k,v)=>onChange({...yd,addBacks:(yd.addBacks||[]).map(a=>a.id===id?{...a,[k]:v}:a)});
  const isYTD = String(yd.year).toUpperCase()==='YTD';
  return (
    <div className="card az-year">
      <div className="az-year-head flex items-center justify-between cursor-pointer select-none hover:bg-gray-900 rounded-lg"
        onClick={()=>set('expanded',!yd.expanded)}>
        <div className="az-year-main">
          <span className="text-gray-500 text-sm" style={{transition:'transform .15s',display:'inline-block',transform:yd.expanded?'rotate(90deg)':'rotate(0deg)'}}>▶</span>
          {yearEditable && !isYTD ? (
            <input
              className="input-field py-1.5"
              style={{fontSize:15,fontWeight:700,color:'#1d4ed8',width:78,textAlign:'center'}}
              value={yd.year}
              onClick={e=>e.stopPropagation()}
              onChange={e=>{
                e.stopPropagation();
                const v=e.target.value.replace(/\D/g,'').slice(0,4);
                if(v==='') return;
                set('year', Number(v));
              }}
              title="Tax year (completed return)"
            />
          ) : (
            <span className="font-bold text-blue-300 text-base">{isYTD?'YTD':yd.year}<RecentTag show={isRecentCol(yd.year, mostRecentYear)} /></span>
          )}
          <select className="input-field py-1.5" style={{fontSize:13,width:120}} value={yd.entityType}
            onClick={e=>e.stopPropagation()} onChange={e=>{e.stopPropagation();set('entityType',e.target.value);}}>
            {['1120-S','1065','1120','Schedule C'].map(t=><option key={t}>{t}</option>)}
          </select>
        </div>
        <div className="az-year-actions flex items-center gap-4">
          {onImport&&<button className="az-import-btn" onClick={e=>{e.stopPropagation();onImport();}} style={{background:'rgba(255,255,255,0.94)',color:'#57534e',border:'1px solid #e4dcd2',borderRadius:4,cursor:'pointer',whiteSpace:'nowrap'}}>Import PDF</button>}
          <div className="az-year-sde">
            <span className="text-sm text-gray-500">SDE</span>
            <span className="mono font-bold text-base" style={{color:finMoneyColor(c.sde)}}>{(pn(yd.revenue)||c.sde)?fmtD(c.sde):'—'}</span>
          </div>
        </div>
      </div>
      {yd.expanded&&(
        <div className="az-year-body border-t border-gray-800">
          <div className="grid grid-cols-2 gap-4">
            <div><span className="lbl">Total Sales / Revenue</span><NI value={yd.revenue} onChange={v=>set('revenue',v)}/></div>
            <div><span className="lbl">COGS<PctBadge v={c.cogs} rev={c.rev}/></span><NI value={yd.cogs} onChange={v=>set('cogs',v)}/></div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div><span className="lbl">Gross Profit (auto)<PctBadge v={c.gp} rev={c.rev}/></span><CF v={c.gp}/></div>
            <div><span className="lbl">Operating Expenses (OpX)<PctBadge v={c.opx} rev={c.rev}/></span><NI value={yd.opx} onChange={v=>set('opx',v)}/></div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className="lbl">Other Income <span style={{fontSize:11,color:'#44403c'}}>(Line 5 / Stmt 1)</span></span>
              <NI value={yd.otherIncome} placeholder="0" onChange={v=>set('otherIncome',v)}/>
            </div>
            <div/>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div><span className="lbl">Ordinary Income (auto)</span><CF v={c.noi} neg/></div>
            <div><span className="lbl">Interest</span><NI value={yd.interest} onChange={v=>set('interest',v)}/></div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div><span className="lbl">Depreciation</span><NI value={yd.depreciation} onChange={v=>set('depreciation',v)}/></div>
            <div><span className="lbl">Amortization</span><NI value={yd.amortization} onChange={v=>set('amortization',v)}/></div>
          </div>
          {!isPT(yd.entityType)&&(
            <div className="grid grid-cols-2 gap-4">
              <div><span className="lbl">Taxes (C-Corp)</span><NI value={yd.taxes} onChange={v=>set('taxes',v)}/></div>
              <div/>
            </div>
          )}
          <div className="grid grid-cols-2 gap-4">
            <div><span className="lbl">EBITDA (auto)</span><CF v={c.ebitda}/></div>
            <div><span className="lbl">Owner's Compensation<PctBadge v={c.oc} rev={c.rev}/></span><NI value={yd.ownerComp} onChange={v=>{
              const comp=pn(v);
              const existing=(yd.addBacks||[]).findIndex(a=>/payroll.?tax/i.test(a.label));
              const taxAmt=Math.round(comp*0.0765*100)/100;
              const newABs=[...(yd.addBacks||[])];
              if(comp>0){
                if(existing>=0){newABs[existing]={...newABs[existing],amount:taxAmt};}
                else{const sid=Date.now();newABs.push({id:sid,sharedId:sid,label:'Owner payroll tax (7.65%)',amount:taxAmt});}
              }
              onChange({...yd,ownerComp:v,addBacks:newABs});
            }}/></div>
          </div>
          <div><span className="lbl">Adjusted EBITDA (auto)</span><CF v={c.adjE}/></div>
          {/* Rent normalization. Actual rent stays inside OpEx. */}
          <RentNormBlock yd={yd} onChange={onChange} reVal={reVal}/>
          {/* Add-Backs */}
          <div className="mt-3 border-t border-gray-800 pt-3">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-semibold text-gray-400 uppercase tracking-wide">Normalizations / Add-Backs<PctBadge v={c.ab} rev={c.rev}/></span>
              <button onClick={addAB} className="text-sm bg-blue-900 hover:bg-blue-800 text-blue-300 px-3 py-1.5 rounded">+ Add Item</button>
            </div>
            {(yd.addBacks||[]).map(ab=>(
              <div key={ab.id} className="grid grid-cols-5 gap-2 mb-2 items-center">
                <input className="input-field col-span-3" style={{fontSize:13}} placeholder="Description" value={ab.label} onChange={e=>upAB(ab.id,'label',e.target.value)}/>
                <NI value={ab.amount} onChange={v=>upAB(ab.id,'amount',v)} placeholder="0"/>
                <button onClick={()=>rmAB(ab.id)} className="text-red-500 hover:text-red-400 text-center text-base">✕</button>
              </div>
            ))}
            {(yd.addBacks||[]).length>0&&(
              <div className="grid grid-cols-2 gap-4 mt-2">
                <div><span className="lbl">Total Add-Backs (auto)</span><CF v={c.ab}/></div>
              </div>
            )}
          </div>
          <div className="mt-3 pt-3 border-t border-blue-900">
            <span className="lbl text-blue-400">SDE — Seller's Discretionary Earnings</span>
            <div className="calc-field text-lg font-bold mono" style={{color:finMoneyColor(c.sde)}}>{fmtD(c.sde)}</div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ── Analysis Panel ────────────────────────────────── */
const Analysis = ({state,set,primeRate}) => {
  const {years,sdeBasis,customMults,loanRate,loanAmort,dpPct}=state;
  const hasData=years.some(y=>pn(y.revenue)||calcSDE(y).sde);
  const {basis,rawBasis,buyerSalary,basisKey}=resolveSDE(state);
  // Fair market range is a multiple of the latest-year (or weighted) SDE itself.
  const base=rawBasis;
  const mults=[2.5,3.0,3.5,...(customMults||[]).map(m=>parseFloat(m)).filter(m=>m>0)];
  const r=(loanRate||10.75)/100/12, n=(loanAmort||10)*12;
  const pmt=loan=>r===0?loan/n:loan*r*Math.pow(1+r,n)/(Math.pow(1+r,n)-1);
  const dpFrac=(100-(dpPct||10))/100;
  const recentYr=mostRecentYear(years);
  return (
    <div className="card az-panel">
      <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider mb-4 pb-2 border-b border-gray-700">Analysis</h3>
      {!hasData?(
        <div>
          <p className="text-gray-500 text-sm italic mb-3">Enter tax return data to see valuation analysis</p>
          <div className="bg-gray-900 rounded p-4 text-sm text-gray-400 mono leading-6">Revenue − COGS − OpX<br/>+ ITDA + Owner's Comp<br/>+ Add-Backs = SDE</div>
        </div>
      ):(
        <>
          <div className="mb-4">
            <span className="lbl">SDE Basis</span>
            <div className="az-seg flex rounded overflow-hidden border border-gray-700 text-sm">
              {['weighted','recent'].map(b=>(
                <button key={b} onClick={()=>set({...state,sdeBasis:b})}
                  className={`az-seg-btn flex-1 py-2 transition-colors ${(basisKey===b)?'bg-blue-700 text-white':'bg-gray-900 text-gray-400 hover:bg-gray-800'}`}>
                  {b==='weighted'?'Weighted Avg':'Most Recent'}
                </button>
              ))}
            </div>
          </div>
          <div className="bg-gray-900 rounded p-4 mb-4">
            <span className="lbl">Selected SDE</span>
            <div className="text-2xl font-bold mono" style={{color:finMoneyColor(base)}}>{fmtD(base)}</div>
            <div className="text-sm text-gray-500 mt-1">
              {basisKey==='weighted'?`Weighted Avg SDE ${weightPhrase(Math.min(years.filter(y=>!isYtdYear(y)).length, lookbackCap(state.lookback)))}`:`Most Recent SDE${recentYr?` (${recentYr.year})`:''}`}
            </div>
            {buyerSalary>0&&(
              <div className="text-xs text-gray-600 mt-1">Buyer's salary {fmtD(buyerSalary)} is subtracted for coverage and cash flow ({fmtD(basis)}), not from this SDE multiple.</div>
            )}
            {marketPriceDrift(state)&&(
              <div role="status" style={{marginTop:8,padding:'10px 12px',background:'#fff7ed',border:'1px solid #b45309',borderRadius:6,fontSize:12,color:'#c2410c',lineHeight:1.45}}>
                Saved market price {fmtD(marketPriceDrift(state).stored)} is {marketPriceDrift(state).multiple.toFixed(2)}× SDE. It does not match a listed multiple, and it was left as entered.
              </div>
            )}
            <div className="text-xs text-gray-600 mt-1">Market price uses completed tax years only — not YTD.</div>
          </div>
          <div className="mb-4">
            <span className="lbl text-blue-400 mb-2 block">Fair Market Value Range</span>
            {mults.map(m=>(
              <div key={m} className="az-fmv-row bg-gray-900 rounded mb-1.5">
                <span className="text-sm text-gray-400">{m.toFixed(1)}× SDE</span>
                <span className="mono text-base font-semibold" style={{color:finMoneyColor(base*m)}}>{fmtD(base*m)}</span>
              </div>
            ))}
            <button className="text-sm text-blue-400 hover:text-blue-300 mt-2"
              onClick={()=>{const m=prompt('Enter custom multiplier (e.g. 4.0):');if(m&&!isNaN(parseFloat(m)))set({...state,customMults:[...(customMults||[]),m]});}}>
              + Add Custom Multiplier
            </button>
          </div>
          <div className="border-t border-gray-700 pt-4">
            <span className="lbl text-green-400 mb-2 block">SBA Loan Analysis</span>
            <div className="az-rate-grid grid grid-cols-2 gap-3 mb-4">
              <div><span className="lbl">Rate (%)</span><NI value={loanRate} onChange={v=>set({...state,loanRate:v})}/>{primeRate&&<div className="text-xs text-gray-600 mt-1">Prime {primeRate}% + 2.75%</div>}</div>
              <div><span className="lbl">Amort (yrs)</span><NI value={loanAmort} onChange={v=>set({...state,loanAmort:v})}/></div>
            </div>
            {mults.map(m=>{
              const price=base*m, loan=price*dpFrac;
              const mo=pmt(loan), ann=mo*12;
              return (
                <div key={m} className="bg-gray-900 rounded p-3 mb-2 text-sm">
                  <div className="text-gray-300 font-semibold mb-2">{m.toFixed(1)}× — <span style={{color:finMoneyColor(price)}}>{fmtD(price)}</span></div>
                  <div className="az-loan-rows grid grid-cols-2 gap-x-2 gap-y-1">
                    <span className="text-gray-500">Loan ({100-(dpPct||10)}% LTV):</span><span className="mono" style={{color:finMoneyColor(loan)}}>{fmtD(loan)}</span>
                    <span className="text-gray-500">Monthly Pmt:</span><span className="mono" style={{color:finMoneyColor(mo,{deduction:true})}}>{fmtD(mo)}</span>
                    <span className="text-gray-500">Annual DS:</span><span className="mono" style={{color:finMoneyColor(ann,{deduction:true})}}>{fmtD(ann)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};

function YearWindowControls({ state, set }) {
  const lookback = state.lookback === 5 ? 5 : 3;
  const [draft, setDraft] = useState(String(state.mostRecentYear ?? ''));
  useEffect(() => { setDraft(String(state.mostRecentYear ?? '')); }, [state.mostRecentYear]);
  const commitYear = raw => {
    const digits = String(raw).replace(/\D/g, '').slice(0, 4);
    setDraft(digits);
    if (digits.length !== 4) return;
    const year = Number(digits);
    if (year < 1900 || year > 2100) return;
    if (year === Number(state.mostRecentYear)) return;
    set(applyYearWindow(state, year, lookback, { blankYear, blankBs }));
  };
  const pickLookback = lb => {
    if (lb === lookback) return;
    const year = Number(state.mostRecentYear);
    if (!Number.isFinite(year)) return;
    set(applyYearWindow(state, year, lb, { blankYear, blankBs }));
  };
  return (
    <div className="az-year-controls">
      <div className="field-group">
        <span className="lbl">Most recent year</span>
        <input className="input-field" inputMode="numeric" aria-label="Most recent year" value={draft} onChange={e => commitYear(e.target.value)} />
      </div>
      <div className="field-group">
        <span className="lbl">Lookback</span>
        <div className="az-seg" role="group" aria-label="Lookback">
          {[3, 5].map(n => (
            <button key={n} type="button" className="az-seg-btn" aria-pressed={lookback === n} onClick={() => pickLookback(n)}
              style={{background:lookback===n?'var(--accent)':'var(--accent-soft)',color:lookback===n?'#fff':'var(--accent-ink)',border:'none',cursor:'pointer'}}>
              {n} years
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── Tab 1: Data Input ─────────────────────────────── */
const T1 = ({state,set,primeRate,importTaxReturn}) => {
  // Sync add-backs (add/remove/relabel) across all sections — the 3 tax-return
  // years plus YTD when enabled — so a change to any one carries over to the rest.
  const syncSection=(idx, newYd)=>{
    const sections=state.ytdEnabled?[...state.years,{...state.ytdData,year:'YTD'}]:[...state.years];
    const oldYd=sections[idx];
    sections[idx]=idx<state.years.length?newYd:{...newYd,year:'YTD'};
    const oldABs=oldYd.addBacks||[], newABs=newYd.addBacks||[];
    const added=newABs.filter(na=>na.sharedId&&!oldABs.find(oa=>oa.sharedId===na.sharedId));
    const removed=oldABs.filter(oa=>oa.sharedId&&!newABs.find(na=>na.sharedId===oa.sharedId)).map(a=>a.sharedId);
    const relabeled=newABs.filter(na=>{ const o=oldABs.find(oa=>oa.sharedId===na.sharedId); return o&&o.label!==na.label; });
    let next=sections;
    if(added.length||removed.length||relabeled.length){
      next=sections.map((y,i)=>{
        if(i===idx) return y;
        let abs=[...(y.addBacks||[])];
        added.forEach(ab=>{ if(!abs.find(a=>a.sharedId===ab.sharedId)) abs=[...abs,{id:Date.now()+i+Math.random(),sharedId:ab.sharedId,label:ab.label,amount:''}]; });
        removed.forEach(sid=>{ abs=abs.filter(a=>a.sharedId!==sid); });
        relabeled.forEach(lc=>{ abs=abs.map(a=>a.sharedId===lc.sharedId?{...a,label:lc.label}:a); });
        return {...y,addBacks:abs};
      });
    }
    const newYearNum=Number(newYd.year);
    const yearChanged=!isYtdYear(newYd) && Number.isFinite(newYearNum) && String(newYd.year).length===4 && newYearNum!==Number(oldYd.year);
    if(state.ytdEnabled){
      const years=yearChanged?uniquifyYears(next.slice(0,-1)):next.slice(0,-1);
      set({...state,years,ytdData:{...next[next.length-1],year:'YTD'}});
    } else {
      set({...state,years:yearChanged?uniquifyYears(next):next});
    }
  };
  const upY=(yearIdx, newYd)=>syncSection(yearIdx, newYd);
  const upYTD=newYd=>syncSection(state.years.length, {...newYd, year:'YTD'});
  const hasDupYears=(()=>{
    const labels=state.years.map(y=>String(y.year));
    return new Set(labels).size!==labels.length;
  })();
  return (
    <div className="az-input-layout">
      <div className="az-input-main">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-lg font-bold text-white">Data Input &amp; Setup</h2>
            <p className="text-xs text-gray-500">SDE + DSCR Analysis — {state.lookback === 5 ? '5' : '3'}-Year Tax Return Spread</p>
          </div>
          <Tog on={state.ytdEnabled} set={v=>set({...state,ytdEnabled:v,ytdThrough:v?state.ytdThrough:'',sdeBasis:state.sdeBasis==='ytd'?'recent':state.sdeBasis})} label="YTD"/>
        </div>
        <YearWindowControls state={state} set={set} />
        {hasDupYears&&(
          <div style={{marginBottom:12,padding:'10px 12px',background:'#fff7ed',border:'1px solid #b45309',borderRadius:6,fontSize:12,color:'#c2410c'}}>
            Duplicate tax years detected. Set Most recent year so each completed return keeps its own year — valuations use the most recent completed tax year, not YTD.
          </div>
        )}
        {state.years.map((yd,i)=><YearSec key={'yr-'+i} yd={yd} onChange={yd=>upY(i,yd)} onImport={()=>importTaxReturn(i)} reVal={pn(state.su?.reVal)} mostRecentYear={state.mostRecentYear} yearEditable={false}/>)}
        {state.ytdEnabled&&(()=>{
          const months=ytdMonthsFromStr(state.ytdThrough);
          const annSDE=months>0?annYTDSDE(state.ytdData,state.ytdThrough):0;
          return (
            <div>
              {/* YTD through-date row — trend analysis only, never valuation basis */}
              <div style={{display:'flex',alignItems:'center',gap:12,padding:'10px 16px',background:'#f7f3ee',borderRadius:'8px 8px 0 0',border:'1px solid #e6dfd6',borderBottom:'none',marginTop:8}}>
                <span style={{fontSize:11,color:'#57534e',fontWeight:600,textTransform:'uppercase',letterSpacing:'0.06em'}}>YTD Through</span>
                <input type="month" value={state.ytdThrough||''}
                  onChange={e=>set({...state,ytdThrough:e.target.value})}
                  style={{background:'rgba(255,255,255,0.94)',color:'#1c1917',border:'1px solid #e4dcd2',borderRadius:4,padding:'3px 8px',fontSize:12,outline:'none'}}/>
                {months>0&&<span style={{fontSize:11,color:'#57534e'}}>{months} month{months!==1?'s':''} of data</span>}
                {annSDE>0&&(
                  <span style={{marginLeft:'auto',fontSize:12,color:finMoneyColor(annSDE),fontWeight:700}}>
                    ✦ Annualized SDE: <span style={{fontFamily:'monospace'}}>{fmtD(annSDE)}</span>
                    <span style={{fontSize:10,color:FIN_INK,fontWeight:400,marginLeft:6}}>
                      ({fmtD(calcSDE(state.ytdData).sde)} × {(12/months).toFixed(2)})
                    </span>
                  </span>
                )}
                {state.ytdThrough&&months===0&&<span style={{marginLeft:'auto',fontSize:11,color:'#dc2626'}}>Full-year — no annualization applied</span>}
              </div>
              <div style={{padding:'8px 16px',background:'#f7f3ee',borderLeft:'1px solid #e6dfd6',borderRight:'1px solid #e6dfd6',fontSize:11,color:'#57534e'}}>
                YTD is for trend checking only. Market price and valuations use Weighted Avg or Most Recent completed tax year.
              </div>
              <div style={{borderRadius:'0 0 8px 8px',overflow:'hidden'}}>
                <YearSec yd={{...state.ytdData, year:'YTD'}} onChange={upYTD} onImport={null} reVal={pn(state.su?.reVal)} yearEditable={false}/>
              </div>
            </div>
          );
        })()}
        {/* Buyer's Salary Normalization */}
        <div className="card p-5" style={{marginBottom:20}}>
          <div style={{fontSize:14,fontWeight:800,color:'#292524',marginBottom:4}}>Buyer's Salary Normalization</div>
          <p style={{fontSize:12,color:'#57534e',marginBottom:12}}>
            A replacement-owner salary the new buyer will need to pay themselves. Defaults to $75,000 and can be edited. Fair-market multiples use SDE before this salary. Coverage and cash left on the DSCR tab subtract it, the same way Seller Scenario does. Year-by-year DSCR stays on SDE before this salary.
          </p>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className="lbl">Buyer's Salary</span>
              <NI value={state.buyerSalary} placeholder="75,000" onChange={v=>set({...state,buyerSalary:v})}/>
            </div>
          </div>
        </div>
        {/* Financial Performance Spread */}
        <div className="card p-5" style={{marginBottom:20}}>
          <div style={{fontSize:14,fontWeight:800,color:'#292524',marginBottom:14}}>Financial Performance &amp; Seller's Discretionary Earnings</div>
          <FinancialSpreadTable years={state.ytdEnabled?[...state.years,{...state.ytdData,year:'YTD'}]:state.years} ytdThrough={state.ytdEnabled?state.ytdThrough:''} mostRecentYear={state.mostRecentYear}/>
        </div>
        {/* Advisor Notes */}
        <div style={{marginTop:20,padding:16,background:'#f7f3ee',borderRadius:8,border:'1px solid #e6dfd6'}}>
          <div style={{fontSize:12,color:'#57534e',marginBottom:8,fontWeight:700,letterSpacing:1,textTransform:'uppercase'}}>Advisor Notes</div>
          <textarea
            value={state.notes||''}
            onChange={e=>set({...state,notes:e.target.value})}
            placeholder="Deal context, conditions, assumptions, red flags, RE details..."
            style={{width:'100%',minHeight:100,background:'rgba(255,255,255,0.94)',color:'#1c1917',border:'1px solid #e4dcd2',borderRadius:6,padding:'10px 12px',fontSize:14,fontFamily:'inherit',resize:'vertical',boxSizing:'border-box'}}
          />
        </div>
      </div>
      <div className="az-input-side"><Analysis state={state} set={set} primeRate={primeRate}/></div>
    </div>
  );
};

/* ── Tab 2: Dashboard ──────────────────────────────── */
const T2 = ({state, set}) => {
  const {years,ytdData,ytdEnabled}=state;
  const base=[...years];
  if(ytdEnabled)base.push({...ytdData,year:'YTD'});
  const data=base.map(y=>{const c=calcSDE(y);return{year:String(y.year),revenue:c.rev,cogs:c.cogs,opx:c.opx,sde:c.sde};});
  const charts=[{k:'revenue',l:'Total Sales / Revenue',c:FIN_POS},{k:'cogs',l:'COGS / Cost of Sales',c:FIN_NEG},{k:'opx',l:'Operating Expenses',c:FIN_NEG},{k:'sde',l:'SDE Trend',c:FIN_POS}];
  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-4">Dashboard</h2>
      <div className="grid grid-cols-2 gap-4">
        {charts.map(ch=>(
          <div key={ch.k} className="card p-4">
            <h3 className="text-sm font-semibold text-gray-300 mb-3">{ch.l}</h3>
            <BarChart data={data} dataKey={ch.k} color={ch.c}/>
          </div>
        ))}
      </div>
      {!(import.meta.env.DEV && typeof window !== 'undefined' && window.__ANALYZER_PREVIEW__?.hideCollateral) && (
        <CollateralGapCard state={state} set={set} />
      )}
    </div>
  );
};

/* ── Tab 3: SDE Charts ─────────────────────────────── */
const T3 = ({state}) => {
  const {years,ytdData,ytdEnabled}=state;
  const base=[...years];
  if(ytdEnabled)base.push({...ytdData,year:'YTD'});
  const data=base.map(y=>{const c=calcSDE(y);return{year:String(y.year),ebitda:Math.max(0,c.ebitda),oc:Math.max(0,c.oc),ab:Math.max(0,c.ab),rent:c.rentAB,sde:c.sde};});
  const wtd=wtdSDE(years, state.lookback), recent=recentSDE(years);
  const yearCards=data.filter(d=>d.year!=='YTD');
  const chartData=data;
  // Margin % chart data
  const marginData=base.map(y=>{const c=calcSDE(y);const r=c.rev;return{year:String(y.year),gm:r>0?+(c.gp/r*100).toFixed(1):0,em:r>0?+(c.ebitda/r*100).toFixed(1):0,sm:r>0?+(c.sde/r*100).toFixed(1):0,rev:c.rev};});
  const pctFmt=v=>v.toFixed(1)+'%';
  // YoY revenue growth
  const sortedRevYears=[...years].sort((a,b)=>yearNum(a)-yearNum(b));
  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-4">SDE Charts</h2>
      <div className={yearCards.length > 3 ? 'az-hscroll mb-4' : 'mb-4'}>
      <div className={yearCards.length > 3 ? 'az-card-row' : 'grid grid-cols-4 gap-4'}>
        {yearCards.map((d,i)=>(
          <div key={'yc-'+i} className="card p-5">
            <div className="text-base font-bold text-white mb-4">{d.year}<RecentTag show={isRecentCol(d.year, state.mostRecentYear)} /></div>
            <div className="space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-sm text-gray-400">EBITDA</span>
                <span className="mono text-base font-semibold" style={{color:finMoneyColor(d.ebitda)}}>{fmtD(d.ebitda)}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-sm text-gray-400">Owner's Comp</span>
                <span className="mono text-base font-semibold" style={{color:FIN_INK}}>{fmtD(d.oc)}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-sm text-gray-400">Add-Backs</span>
                <span className="mono text-base font-semibold" style={{color:finMoneyColor(d.ab)}}>{fmtD(d.ab)}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-sm text-gray-400">Rent adjustment</span>
                <span className="mono text-base font-semibold" style={{color:finMoneyColor(d.rent)}}>{fmtD(d.rent)}</span>
              </div>
              <div className="flex justify-between items-center border-t border-gray-700 pt-3 mt-1">
                <span className="text-base font-bold text-white">SDE</span>
                <span className="mono text-xl font-bold" style={{color:finMoneyColor(d.sde)}}>{fmtD(d.sde)}</span>
              </div>
            </div>
          </div>
        ))}
        <div className="card p-5" style={{borderColor:'#e8cfc3'}}>
          <div className="text-base font-bold mb-4" style={{color:'#C4592F'}}>SDE Summary</div>
          <div className="space-y-3">
            <div>
              <div className="text-sm text-gray-400 mb-1">Weighted Avg SDE</div>
              <div className="mono font-bold text-xl" style={{color:finMoneyColor(wtd)}}>{fmtD(wtd)}</div>
            </div>
            <div className="border-t border-gray-700 pt-3">
              <div className="text-sm text-gray-400 mb-1">Most Recent SDE</div>
              <div className="mono font-bold text-xl" style={{color:finMoneyColor(recent)}}>{fmtD(recent)}</div>
            </div>
            {/* Revenue growth */}
            {sortedRevYears.length>=2&&(()=>{
              const rows=sortedRevYears.filter(y=>calcSDE(y).rev>0);
              return rows.length>=2?(
                <div className="border-t border-gray-700 pt-3">
                  <div className="text-sm text-gray-400 mb-1">Revenue Growth</div>
                  {rows.slice(1).map((y,i)=>{
                    const prev=calcSDE(rows[i]).rev, cur=calcSDE(y).rev;
                    const g=prev>0?((cur-prev)/prev*100):0;
                    return <div key={y.year} style={{fontSize:11,fontFamily:'monospace',color:finPctColor(g)}}>{rows[i].year}→{y.year}: {g>=0?'+':''}{g.toFixed(1)}%</div>;
                  })}
                </div>
              ):null;
            })()}
          </div>
        </div>
      </div>
      </div>
      <div className="grid grid-cols-2 gap-4 mb-4">
        <div className="card p-4">
          <h3 className="text-sm font-semibold text-gray-300 mb-3">SDE Components (Stacked)</h3>
          <StackedBar data={chartData}/>
        </div>
        <div className="card p-4">
          <h3 className="text-sm font-semibold text-gray-300 mb-3">SDE Trend</h3>
          <LineChart data={chartData} dataKey="sde" color={FIN_POS}/>
        </div>
      </div>
      {/* Margin % Trends */}
      <div style={{marginBottom:4}}>
        <div style={{fontSize:11,fontWeight:700,color:'#44403c',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:10}}>Margin Trends</div>
        <div className="grid grid-cols-3 gap-4">
          {[{label:'Gross Margin %',k:'gm',color:'#1d4ed8'},{label:'EBITDA Margin %',k:'em',color:'#6d28d9'},{label:'SDE Margin %',k:'sm',color:FIN_POS}].map(ch=>(
            <div key={ch.k} className="card p-4">
              <h3 className="text-sm font-semibold text-gray-300 mb-3">{ch.label}</h3>
              <BarChart data={marginData} dataKey={ch.k} color={ch.color} fmtAxis={pctFmt}/>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ── Tab: Ratio Analysis ───────────────────────────── */
const TRatios = ({state}) => {
  const {years,bs,ind}=state;
  const yearData=sortedByYear(years).map(y=>{
    const origIdx=years.indexOf(y);
    const b=(bs&&bs[origIdx>=0?origIdx:0])||{};
    const bv={cash:pn(b.cash),ar:pn(b.ar),inv:pn(b.inv),ca:pn(b.ca),ta:pn(b.ta),cl:pn(b.cl),tl:pn(b.tl),nw:pn(b.nw)};
    return{year:y.year,c:calcSDE(y),b:bv};
  });
  const hasBs=d=>d.b.ta>0||d.b.ca>0||d.b.cl>0;
  const rat=(n,d)=>d>0?n/d:null;
  const pct=(n,d)=>d>0?n/d*100:null;
  const days=(n,d)=>d>0?n/d*365:null;
  // color: green/yellow/red for ascending thresholds
  const gc=(v)=>v==null?'#44403c':finPctColor(v);
  // Non-money calculated ratios stay ink unless negative.
  const rc=(v)=>v==null?'#44403c':finPctColor(v);
  const fP=v=>v==null?'—':v.toFixed(1)+'%';
  const fR=v=>v==null?'—':v.toFixed(2)+'x';
  const fD=v=>v==null?'—':v.toFixed(0)+' d';

  const SH=({title})=>(
    <tr><td colSpan={yearData.length+1} style={{padding:'12px 0 4px',color:'#1d4ed8',fontSize:10,fontWeight:700,textTransform:'uppercase',letterSpacing:'0.08em',borderTop:'1px solid #e6dfd6'}}>{title}</td></tr>
  );
  const Row=({label,hint,vals,cols,fmt})=>(
    <tr style={{borderBottom:'1px solid #e6dfd6'}}>
      <td style={{padding:'7px 0',fontSize:11,width:'42%'}}>
        <span style={{color:'#57534e'}}>{label}</span>
        {hint&&<div style={{fontSize:9,color:'#44403c',marginTop:1}}>{hint}</div>}
      </td>
      {yearData.map((d,i)=>(
        <td key={d.year} style={{textAlign:'right',padding:'7px 10px',fontFamily:'monospace',fontSize:12,color:cols?cols[i]:'#57534e',fontWeight:600}}>{fmt(vals[i])}</td>
      ))}
    </tr>
  );

  const indGM=pn(ind.grossMarginPct),indCOGS=pn(ind.cogsPct),indPT=pn(ind.preTaxProfitPct),indNM=pn(ind.netMarginPct);
  const hasIndPct=indGM>0||indCOGS>0||indPT>0||indNM>0;

  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-1">Financial Ratio Analysis</h2>
      <p style={{fontSize:12,color:'#44403c',marginBottom:20}}>Ratios marked — require Balance Sheet data (populate the Balance Sheet tab to unlock them).</p>
      <div className="card p-5">
        <div className="az-hscroll">
        <table style={{width:'100%', minWidth: yearData.length > 3 ? 220 + yearData.length * 120 : undefined, borderCollapse:'collapse'}}>
          <thead>
            <tr style={{borderBottom:'2px solid #e6dfd6'}}>
              <th style={{textAlign:'left',fontSize:10,color:'#44403c',textTransform:'uppercase',letterSpacing:'0.06em',fontWeight:600,paddingBottom:8,width:'42%'}}>Ratio</th>
              {yearData.map(d=><th key={d.year} style={{textAlign:'right',padding:'0 10px 8px',fontSize:10,color:'#44403c',textTransform:'uppercase',fontWeight:600}}>{d.year}<RecentTag show={isRecentCol(d.year, state.mostRecentYear)} /></th>)}
            </tr>
          </thead>
          <tbody>
            <SH title="Profitability"/>
            <Row label="Gross Margin %" hint="(Revenue − COGS) ÷ Revenue"
              vals={yearData.map(d=>pct(d.c.gp,d.c.rev))}
              cols={yearData.map(d=>gc(pct(d.c.gp,d.c.rev),40,25))} fmt={fP}/>
            <Row label="EBITDA Margin %" hint="EBITDA ÷ Revenue · >15% strong"
              vals={yearData.map(d=>pct(d.c.ebitda,d.c.rev))}
              cols={yearData.map(d=>gc(pct(d.c.ebitda,d.c.rev),15,8))} fmt={fP}/>
            <Row label="SDE Margin %" hint="SDE ÷ Revenue"
              vals={yearData.map(d=>pct(d.c.sde,d.c.rev))}
              cols={yearData.map(d=>gc(pct(d.c.sde,d.c.rev),20,10))} fmt={fP}/>
            <Row label="Return on Assets" hint="NOI ÷ Total Assets · requires BS"
              vals={yearData.map(d=>hasBs(d)&&d.b.ta>0?pct(d.c.noi,d.b.ta):null)}
              cols={yearData.map(d=>gc(hasBs(d)&&d.b.ta>0?pct(d.c.noi,d.b.ta):null,10,5))} fmt={fP}/>
            <Row label="Return on Equity" hint="NOI ÷ Net Worth · requires BS"
              vals={yearData.map(d=>d.b.nw>0?pct(d.c.noi,d.b.nw):null)}
              cols={yearData.map(d=>gc(d.b.nw>0?pct(d.c.noi,d.b.nw):null,15,10))} fmt={fP}/>
            <SH title="Liquidity (requires Balance Sheet)"/>
            <Row label="Current Ratio" hint="Current Assets ÷ Current Liabilities · >1.5 healthy"
              vals={yearData.map(d=>d.b.cl>0?rat(d.b.ca,d.b.cl):null)}
              cols={yearData.map(d=>gc(d.b.cl>0?rat(d.b.ca,d.b.cl):null,1.5,1.0))} fmt={fR}/>
            <Row label="Quick Ratio" hint="(Cash + A/R) ÷ Current Liabilities · >1.0 healthy"
              vals={yearData.map(d=>d.b.cl>0?rat(d.b.cash+d.b.ar,d.b.cl):null)}
              cols={yearData.map(d=>gc(d.b.cl>0?rat(d.b.cash+d.b.ar,d.b.cl):null,1.0,0.8))} fmt={fR}/>
            <SH title="Efficiency (requires Balance Sheet)"/>
            <Row label="Asset Turnover" hint="Revenue ÷ Total Assets · >1.0 efficient"
              vals={yearData.map(d=>d.b.ta>0?rat(d.c.rev,d.b.ta):null)}
              cols={yearData.map(d=>gc(d.b.ta>0?rat(d.c.rev,d.b.ta):null,1.5,0.8))} fmt={fR}/>
            <Row label="A/R Days" hint="A/R ÷ Revenue × 365 · <30 days efficient"
              vals={yearData.map(d=>d.b.ar>0&&d.c.rev>0?days(d.b.ar,d.c.rev):null)}
              cols={yearData.map(d=>rc(d.b.ar>0&&d.c.rev>0?days(d.b.ar,d.c.rev):null,30,45))} fmt={fD}/>
            <Row label="Inventory Days" hint="Inventory ÷ COGS × 365 · lower is faster"
              vals={yearData.map(d=>d.b.inv>0&&d.c.cogs>0?days(d.b.inv,d.c.cogs):null)}
              cols={yearData.map(d=>rc(d.b.inv>0&&d.c.cogs>0?days(d.b.inv,d.c.cogs):null,30,60))} fmt={fD}/>
            <SH title="Leverage & Solvency (requires Balance Sheet)"/>
            <Row label="Debt-to-Equity" hint="Total Liabilities ÷ Net Worth · <1.0 conservative"
              vals={yearData.map(d=>d.b.nw>0?rat(d.b.tl,d.b.nw):null)}
              cols={yearData.map(d=>rc(d.b.nw>0?rat(d.b.tl,d.b.nw):null,1.0,2.0))} fmt={fR}/>
            <Row label="Debt-to-Assets" hint="Total Liabilities ÷ Total Assets"
              vals={yearData.map(d=>d.b.ta>0?pct(d.b.tl,d.b.ta):null)}
              cols={yearData.map(d=>rc(d.b.ta>0?pct(d.b.tl,d.b.ta):null,50,70))}
              fmt={v=>v==null?'—':v.toFixed(1)+'%'}/>
          </tbody>
        </table>
        </div>
        {hasIndPct&&(
          <div style={{marginTop:16,padding:'10px 14px',background:'#f7f3ee',borderRadius:6,border:'1px solid #e6dfd6'}}>
            <div style={{fontSize:10,color:'#6d28d9',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:6}}>Industry Avg — {ind.name||'Imported'}</div>
            <div style={{display:'flex',gap:20,flexWrap:'wrap'}}>
              {indGM>0&&<span style={{fontSize:11}}><span style={{color:'#57534e'}}>Gross Margin: </span><span style={{fontFamily:'monospace',color:'#1c1917',fontWeight:600}}>{indGM.toFixed(1)}%</span></span>}
              {indCOGS>0&&<span style={{fontSize:11}}><span style={{color:'#57534e'}}>COGS: </span><span style={{fontFamily:'monospace',color:'#1c1917',fontWeight:600}}>{indCOGS.toFixed(1)}%</span></span>}
              {indPT>0&&<span style={{fontSize:11}}><span style={{color:'#57534e'}}>Pre-Tax Profit: </span><span style={{fontFamily:'monospace',color:'#1c1917',fontWeight:600}}>{indPT.toFixed(1)}%</span></span>}
              {indNM>0&&<span style={{fontSize:11}}><span style={{color:'#57534e'}}>Net Margin: </span><span style={{fontFamily:'monospace',color:'#1c1917',fontWeight:600}}>{indNM.toFixed(1)}%</span></span>}
            </div>
          </div>
        )}
        <div style={{marginTop:12,fontSize:10,color:'#44403c'}}>🟠 On target · 🟡 Monitor · 🔴 Below target · — Balance sheet data not yet entered</div>
      </div>
    </div>
  );
};

/* ── Tab 4: Sources & Uses ─────────────────────────── */
const T4 = ({state,set}) => {
  const {years,sdeBasis,customMults,loanRate,loanAmort,dpPct,reAmort,su,loanStructure,re504Rate,ppLoan,ppRate,ppAmort}=state;
  const base=fairMarketSde(years, sdeBasis, state.lookback);
  const mults=[2.5,3.0,3.5,...(customMults||[]).map(m=>parseFloat(m)).filter(m=>m>0)];
  const setSU=(f,v)=>set({...state,su:{...su,[f]:v}});
  const storedMp=pn(su.marketPrice);
  const mp=workingMarketPrice(state);
  const usingAuto=!(storedMp>0)&&mp>0;
  const drift=marketPriceDrift(state);

  const dp=(dpPct||10)/100;
  const reVal=pn(su.reVal), wcVal=pn(su.wc), arVal=pn(su.arVal), invVal=pn(su.invVal);
  const totalProject=mp+reVal+wcVal+arVal+invVal;
  const down=totalProject*dp;
  const baseLoan=totalProject*(1-dp);
  const guarFee=baseLoan*0.75*0.035;
  const closingAmt=su.closing===''?0:pn(su.closing);
  const totalLoan=baseLoan+guarFee+closingAmt;

  // SBA monthly payment
  const r=(loanRate||10.75)/100/12, n=(loanAmort||10)*12;
  const pmtFn=loan=>r===0?loan/n:loan*r*Math.pow(1+r,n)/(Math.pow(1+r,n)-1);
  const rePct=totalProject>0?(reVal/totalProject)*100:0;
  let bizMoPmt=0, reMoPmt=0, blendedAmort=loanAmort||10;
  if(loanStructure==='504'&&reVal>0){
    const r504=(re504Rate||6.5)/100/12, n504=(reAmort||25)*12;
    const pmt504=loan=>r504===0?loan/n504:loan*r504*Math.pow(1+r504,n504)/(Math.pow(1+r504,n504)-1);
    bizMoPmt=pmtFn((totalProject-reVal)*(1-dp)+guarFee+closingAmt);
    reMoPmt=pmt504(reVal*(1-dp));
  } else {
    blendedAmort=reVal>0
      ?Math.min(25,Math.max(10,Math.round((reVal/totalProject)*(reAmort||25)+((totalProject-reVal)/totalProject)*(loanAmort||10))))
      :(loanAmort||10);
    const nB=blendedAmort*12;
    bizMoPmt=(loan=>r===0?loan/nB:loan*r*Math.pow(1+r,nB)/(Math.pow(1+r,nB)-1))(totalLoan);
  }
  const rPP=(ppRate||7.5)/100/12, nPP=(ppAmort||10)*12;
  const ppMo=(ppLoan||0)>0?(rPP===0?(ppLoan||0)/nPP:(ppLoan||0)*rPP*Math.pow(1+rPP,nPP)/(Math.pow(1+rPP,nPP)-1)):0;
  const monthlyLoan=bizMoPmt+reMoPmt+ppMo;

  // Seller note
  const sfAmt=pn(su.sellerFin);
  const sfR=(pn(su.sfRate)||0)/100/12;
  const sfN=(pn(su.sfAmort)||0)*12;
  const sfPmt=(sfAmt>0&&sfR>0&&sfN>0)?sfAmt*sfR*Math.pow(1+sfR,sfN)/(Math.pow(1+sfR,sfN)-1):0;
  const sfAnn=sfPmt*12;

  const totalUses=totalProject+guarFee+closingAmt;
  const totalSrc=totalLoan+down+sfAmt;

  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-1">Sources &amp; Uses</h2>
      <div className="flex items-center gap-3 mb-4">
        <span className="text-xs text-gray-400">SDE Basis:</span>
        <div className="flex rounded overflow-hidden border border-gray-700 text-xs">
          {['weighted','recent'].map(b=>(
            <button key={b} onClick={()=>set({...state,sdeBasis:b})}
              className={`py-1 px-3 transition-colors ${sdeBasis===b?'bg-blue-700 text-white':'bg-gray-900 text-gray-400 hover:bg-gray-800'}`}>
              {b==='weighted'?'Weighted Avg':'Most Recent'}
            </button>
          ))}
        </div>
      </div>
      <div className="card p-4 mb-4">
        <span className="lbl text-blue-400 mb-2 block">Fair Market Value Range — Click to set Market Price</span>
        <div className="flex gap-2 flex-wrap">
          {mults.map(m=>(
            <button key={m} onClick={()=>setSU('marketPrice',Math.round(base*m))}
              className={`px-3 py-2 rounded text-sm transition-colors ${(usingAuto?m===3:Math.abs(storedMp-base*m)<1)?'bg-blue-700 text-white':'bg-gray-800 text-blue-300 hover:bg-blue-900'}`}>
              {m.toFixed(1)}× — {fmtD(base*m)}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        {/* Sources */}
        <div className="card p-4">
          <h3 className="text-sm font-bold text-green-400 mb-3 uppercase tracking-wide">Sources (Financing)</h3>
          <div className="space-y-3">
            <div>
              <span className="lbl">SBA Loan (auto — fee &amp; closing financed)</span>
              <CF v={totalLoan}/>
              {totalLoan>0&&(
              <div>
                {loanStructure==='504'&&reVal>0?(
                  <>
                    <div className="text-xs text-gray-500 mt-0.5">{fmtD(bizMoPmt)}/mo 7(a) ({loanAmort}yr) + {fmtD(reMoPmt)}/mo 504 ({reAmort||25}yr @ {re504Rate||6.5}%)</div>
                    <div className="text-xs font-bold mt-0.5" style={{color:finMoneyColor(bizMoPmt+reMoPmt,{deduction:true})}}>= {fmtD(bizMoPmt+reMoPmt)}/mo SBA</div>
                  </>
                ):(
                  <div className="text-xs text-gray-500 mt-0.5">
                    {fmtD(bizMoPmt)}/mo @ {loanRate}%{reVal>0?` / ${blendedAmort}yr blended`:`/ ${loanAmort}yr`}
                    {reVal>0&&<span className="ml-1 text-gray-600">({rePct.toFixed(0)}% RE×{reAmort||25}yr + {(100-rePct).toFixed(0)}% biz×{loanAmort}yr)</span>}
                  </div>
                )}
                {ppMo>0&&<div className="text-xs text-gray-500 mt-0.5">+ {fmtD(ppMo)}/mo pari passu ({ppAmort}yr @ {ppRate}%)</div>}
                {(ppMo>0||reMoPmt>0)&&<div className="text-xs font-bold mt-0.5" style={{color:finMoneyColor(monthlyLoan,{deduction:true})}}>= {fmtD(monthlyLoan)}/mo total</div>}
              </div>
            )}
            </div>
            <div>
              <span className="lbl">Buyer Down Payment (auto, {dpPct}% of total project)</span>
              <CF v={down}/>
            </div>
            <div className="border-t border-gray-700 pt-3">
              <span className="text-xs font-semibold text-yellow-400 mb-2 block">Seller Financing (optional)</span>
              <div className="space-y-2">
                <div><span className="lbl">Note Amount</span><NI value={su.sellerFin} onChange={v=>setSU('sellerFin',v)} placeholder="0"/></div>
                {sfAmt>0&&<>
                  <div className="grid grid-cols-2 gap-2">
                    <div><span className="lbl">Note Rate (%)</span><NI value={su.sfRate} onChange={v=>setSU('sfRate',v)} placeholder="0.00"/></div>
                    <div><span className="lbl">Term (yrs)</span><NI value={su.sfAmort} onChange={v=>setSU('sfAmort',v)} placeholder="0"/></div>
                  </div>
                  {sfPmt>0&&<div><span className="lbl">Monthly Payment (auto)</span><CF v={sfPmt} deduction/><div className="text-xs text-gray-500 mt-0.5">{fmtD(sfAnn)}/yr — included in DSCR</div></div>}
                </>}
              </div>
            </div>
            <div className="border-t border-gray-700 pt-2 flex justify-between">
              <span className="text-xs font-bold text-gray-300">Total Sources</span>
              <span className="mono font-bold" style={{color:finMoneyColor(totalSrc)}}>{fmtD(totalSrc)}</span>
            </div>
          </div>
        </div>
        {/* Uses */}
        <div className="card p-4">
          <h3 className="text-sm font-bold text-red-400 mb-3 uppercase tracking-wide">Uses (Deal Costs)</h3>
          <div className="space-y-2">
            <div>
              <span className="lbl">Market Price</span>
              <NI value={su.marketPrice} onChange={v=>setSU('marketPrice',v)} placeholder={usingAuto?Math.round(mp).toLocaleString('en-US'):'0'}/>
              {usingAuto&&<div className="text-xs text-gray-500 mt-1">No price saved. Using most recent or weighted SDE × 3: {fmtD(mp)}. Typing a price keeps it.</div>}
              {drift&&(
                <div role="status" style={{marginTop:8,padding:'10px 12px',background:'#fff7ed',border:'1px solid #b45309',borderRadius:6,fontSize:12,color:'#c2410c',lineHeight:1.45}}>
                  Saved market price {fmtD(drift.stored)} is {drift.multiple.toFixed(2)}× SDE ({fmtD(drift.sde)}). It does not match a listed multiple. The price stays as entered.
                </div>
              )}
            </div>
            <div><span className="lbl">Real Estate (if applicable)</span><NI value={su.reVal} onChange={v=>setSU('reVal',v)} placeholder="0"/></div>
            <div><span className="lbl">Working Capital</span><NI value={su.wc} onChange={v=>setSU('wc',v)} placeholder="0"/></div>
            <div><span className="lbl">Accounts Receivable (if applicable)</span><NI value={su.arVal} onChange={v=>setSU('arVal',v)} placeholder="0"/></div>
            <div><span className="lbl">Inventory (if applicable)</span><NI value={su.invVal} onChange={v=>setSU('invVal',v)} placeholder="0"/></div>
            <div><span className="lbl">SBA Guarantee Fee (auto, 3.5% of 75% of loan)</span><CF v={guarFee} deduction/></div>
            <div><span className="lbl">Closing Costs / Fees</span><NI value={su.closing} onChange={v=>setSU('closing',v)} placeholder="15,000"/></div>
            <div className="border-t border-gray-700 pt-2 flex justify-between">
              <span className="text-xs font-bold text-gray-300">Total Uses</span>
              <span className="mono font-bold" style={{color:finMoneyColor(totalUses,{deduction:true})}}>{fmtD(totalUses)}</span>
            </div>
          </div>
        </div>
      </div>
      <div className="card p-3 mt-3 flex justify-between items-center">
        <span className="text-xs text-gray-400">Sources vs. Uses Variance</span>
        <span className="mono font-bold" style={{color:finMoneyColor(totalSrc-totalUses)}}>{fmtD(totalSrc-totalUses)}</span>
      </div>

      {/* Loan Structure & Pari Passu */}
      <div className="card p-4 mt-3 space-y-4">
        {reVal>0&&(
          <div>
            <span className="text-xs font-semibold text-gray-300 uppercase tracking-wide mb-2 block">SBA Loan Structure</span>
            <div className="flex rounded overflow-hidden border border-gray-700 text-xs mb-2">
              {[['7a','7(a) Blended'],['504','7(a) + SBA 504']].map(([v,l])=>(
                <button key={v} onClick={()=>set({...state,loanStructure:v})}
                  className={`flex-1 py-2 transition-colors ${(loanStructure||'7a')===v?'bg-blue-700 text-white':'bg-gray-900 text-gray-400 hover:bg-gray-800'}`}>
                  {l}
                </button>
              ))}
            </div>
            {loanStructure==='7a'&&reVal>0&&(
              <div className="text-xs text-gray-500">Blended term: {blendedAmort}yr ({rePct.toFixed(0)}% RE × {reAmort||25}yr + {(100-rePct).toFixed(0)}% biz × {loanAmort}yr)</div>
            )}
            {loanStructure==='504'&&(
              <div className="mt-2">
                <span className="lbl">SBA 504 Debenture Rate (%)</span>
                <NI value={re504Rate||6.5} onChange={v=>set({...state,re504Rate:v})} placeholder="6.50"/>
                <div className="text-xs text-gray-500 mt-1">Fixed rate for the 504 CDC/SBA debenture (RE portion only)</div>
              </div>
            )}
          </div>
        )}
        <div>
          <span className="text-xs font-semibold text-gray-300 uppercase tracking-wide mb-2 block">
            Pari Passu Loan <span className="text-gray-600 font-normal normal-case">(optional — conventional bank loan alongside 7(a))</span>
          </span>
          <div className="grid grid-cols-3 gap-3">
            <div><span className="lbl">Loan Amount</span><NI value={ppLoan||''} onChange={v=>set({...state,ppLoan:v})} placeholder="0"/></div>
            <div><span className="lbl">Rate (%)</span><NI value={ppRate||7.5} onChange={v=>set({...state,ppRate:v})} placeholder="7.50"/></div>
            <div><span className="lbl">Term (yrs)</span><NI value={ppAmort||10} onChange={v=>set({...state,ppAmort:v})} placeholder="10"/></div>
          </div>
          {ppMo>0&&<div className="text-xs mt-1" style={{color:finMoneyColor(ppMo,{deduction:true})}}>{fmtD(ppMo)}/mo pari passu — included in all debt service calculations</div>}
        </div>
      </div>
    </div>
  );
};

/* ── Tab 5: DSCR ───────────────────────────────────── */
const T5 = ({state,set,primeRate}) => {
  const {years,loanRate,loanAmort,dpPct,reAmort,sdeBasis,su,loanStructure,re504Rate,ppLoan,ppRate,ppAmort}=state;
  const dscrMin=state.dscrMin||1.25;
  // Per-year DSCR cards use completed tax years only — YTD is trend-only.
  const all=years;
  const r=(loanRate||10.75)/100/12, n=(loanAmort||10)*12;
  const pmt=loan=>r===0?loan/n:loan*r*Math.pow(1+r,n)/(Math.pow(1+r,n)-1);
  const dp=(dpPct||10)/100;
  const grossBasis=resolveSDE(state).rawBasis;
  const buyerSalary=pn(state.buyerSalary);
  const stress=stressPrices(state);
  const maxForYear=sde=>maxPriceForEarnings(state, sde-buyerSalary);
  // Thresholds track Required DSCR so Strong / Marginal / Below Min update when the field changes.
  // Green is a cushion above the required minimum; yellow is exactly the required floor.
  const hasBuyerSalary=pn(state.buyerSalary)>0;
  const yellow=dscrMin;
  const thresholds=hasBuyerSalary
    ? [
        {green:dscrMin+0.25,yellow},
        {green:dscrMin+0.25,yellow},
        {green:dscrMin+0.25,yellow},
      ]
    : [
        {green:Math.max(1.5, dscrMin+0.25),yellow}, // oldest year
        {green:Math.max(1.7, dscrMin+0.45),yellow}, // middle year
        {green:Math.max(2.0, dscrMin+0.55),yellow}, // most recent year
      ];
  const dcFor=(d,idx)=>{ const t=thresholds[idx]||thresholds[2]; return d>=t.green?'text-green-400':d>=t.yellow?'text-yellow-400':'text-red-400'; };
  const dbgFor=(d,idx)=>{ const t=thresholds[idx]||thresholds[2]; return d>=t.green?'bg-green-900/30':d>=t.yellow?'bg-yellow-900/30':'bg-red-900/30'; };
  const labelFor=(d,idx)=>{ const t=thresholds[idx]||thresholds[2]; return d>=t.green?'✓ Strong':d>=t.yellow?'⚠ Marginal':'✗ Below Min'; };
  const reVal=pn(su?.reVal);
  const storedMp=pn(su?.marketPrice);
  const mp5=workingMarketPrice(state);
  const priceIsAuto=!(storedMp>0)&&mp5>0;
  const totalProjectEst=mp5+reVal;
  const rePct=totalProjectEst>0?(reVal/totalProjectEst)*100:0;
  // Seller note debt service (from Sources & Uses)
  const sfAmt=pn(su?.sellerFin), sfR=(pn(su?.sfRate)||0)/100/12, sfN=(pn(su?.sfAmort)||0)*12;
  const sfPmt=(sfAmt>0&&sfR>0&&sfN>0)?sfAmt*sfR*Math.pow(1+sfR,sfN)/(Math.pow(1+sfR,sfN)-1):0;
  const sfAnn=sfPmt*12;
  // Deal DSCR — actual loan from Sources & Uses
  const wcVal5=pn(su?.wc), arVal5=pn(su?.arVal), invVal5=pn(su?.invVal);
  const totalProject5=mp5+reVal+wcVal5+arVal5+invVal5;
  const baseLoan5=totalProject5*(1-dp);
  const guarFee5=baseLoan5*0.75*0.035;
  const closingAmt5=su?.closing===''?0:(pn(su?.closing)||15000);
  const totalLoan5=baseLoan5+guarFee5+closingAmt5;
  let dealBizMo=0, dealREMo=0, blended5=loanAmort||10;
  if(loanStructure==='504'&&reVal>0){
    const r504=(re504Rate||6.5)/100/12, n504=(reAmort||25)*12;
    const pmt504=loan=>r504===0?loan/n504:loan*r504*Math.pow(1+r504,n504)/(Math.pow(1+r504,n504)-1);
    dealBizMo=pmt((totalProject5-reVal)*(1-dp)+guarFee5+closingAmt5);
    dealREMo=pmt504(reVal*(1-dp));
  } else {
    blended5=reVal>0
      ?Math.min(25,Math.max(10,Math.round((reVal/totalProject5)*(reAmort||25)+((totalProject5-reVal)/totalProject5)*(loanAmort||10))))
      :(loanAmort||10);
    const nB5=blended5*12;
    dealBizMo=(loan=>r===0?loan/nB5:loan*r*Math.pow(1+r,nB5)/(Math.pow(1+r,nB5)-1))(totalLoan5);
  }
  const rPP5=(ppRate||7.5)/100/12, nPP5=(ppAmort||10)*12;
  const ppMo5=(ppLoan||0)>0?(rPP5===0?(ppLoan||0)/nPP5:(ppLoan||0)*rPP5*Math.pow(1+rPP5,nPP5)/(Math.pow(1+rPP5,nPP5)-1)):0;
  const dealMonthly=dealBizMo+dealREMo+ppMo5;
  const dealAnn=dealMonthly*12+sfAnn;
  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-1">DSCR Analysis</h2>
      <div className="flex items-center gap-3 mb-3">
        <span className="text-xs text-gray-400">SDE Basis:</span>
        <div className="flex rounded overflow-hidden border border-gray-700 text-xs">
          {['weighted','recent'].map(b=>(
            <button key={b} onClick={()=>set({...state,sdeBasis:b})}
              className={`py-1 px-3 transition-colors ${(sdeBasis==='weighted'?b==='weighted':b==='recent')?'bg-blue-700 text-white':'bg-gray-900 text-gray-400 hover:bg-gray-800'}`}>
              {b==='weighted'?'Weighted Avg':'Most Recent'}
            </button>
          ))}
        </div>
      </div>
      <div className="card p-4 mb-3">
        <div className="grid grid-cols-3 gap-4">
          <div><span className="lbl">Interest Rate (%)</span><NI value={loanRate} onChange={v=>set({...state,loanRate:v})}/><div className="text-xs text-gray-500 mt-1">{primeRate?`WSJ Prime (${primeRate}%) + 2.75% = ${(primeRate+2.75).toFixed(2)}%`:'WSJ Prime + 2.75%'}</div></div>
          <div><span className="lbl">Amortization (yrs)</span><NI value={loanAmort} onChange={v=>set({...state,loanAmort:v})}/></div>
          <div><span className="lbl">Down Payment (%)</span><NI value={dpPct} onChange={v=>set({...state,dpPct:v})}/></div>
          <div><span className="lbl">Required DSCR</span><NI value={dscrMin} onChange={v=>set({...state,dscrMin:v||1.25})} placeholder="1.25"/><div className="text-xs text-gray-500 mt-1">SBA min: 1.25× · Conservative: 1.35–1.5×</div></div>
        </div>
      </div>
      {reVal>0&&(
        <div className="card p-4 mb-3" style={{borderColor:'#e6dfd6'}}>
          <div className="grid grid-cols-3 gap-4 items-start">
            <div>
              <span className="lbl">RE Amortization (yrs)</span>
              <NI value={reAmort||25} onChange={v=>set({...state,reAmort:Math.min(25,Math.max(1,v))})}/>
              <div className="text-xs text-gray-500 mt-1">SBA max: 25 yrs for real estate</div>
            </div>
            <div>
              <span className="lbl">Real Estate % of Project</span>
              <div style={{fontSize:18,fontWeight:700,color:'#57534e',fontFamily:'monospace'}}>{rePct.toFixed(1)}%</div>
              <div className="text-xs text-gray-500 mt-1">{fmtD(reVal)} of {fmtD(totalProjectEst)} total</div>
            </div>
            <div>
              <span className="lbl">Loan Structure</span>
              <div style={{fontSize:14,fontWeight:700,color:'#1d4ed8',fontFamily:'monospace'}}>{(loanStructure||'7a')==='504'?'7(a) + 504':'7(a) Blended'}</div>
              {(loanStructure||'7a')==='7a'?(
                <div className="text-xs text-gray-500 mt-1">Blended term: {blended5}yr<br/>({rePct.toFixed(0)}% RE×{reAmort||25}yr + {(100-rePct).toFixed(0)}% biz×{loanAmort}yr)</div>
              ):(
                <div className="text-xs text-gray-500 mt-1">7(a): {loanAmort}yr · 504: {reAmort||25}yr @ {re504Rate||6.5}%</div>
              )}
            </div>
          </div>
        </div>
      )}
      {mp5>0?(
        <div className="mb-4">
          <div className="text-xs font-semibold mb-1" style={{color:'#1d4ed8'}}>Deal DSCR — {priceIsAuto?'Assumed':'Saved'} market price {fmtD(mp5)}{reVal>0?` (includes ${fmtD(reVal)} RE)`:''}. Each year uses SDE before buyer salary.</div>
          {reVal>0&&(loanStructure||'7a')==='504'&&(
            <div className="text-xs text-gray-500 mb-2">{fmtD(dealBizMo)}/mo 7(a) ({loanAmort}yr @ {loanRate}%) + {fmtD(dealREMo)}/mo 504 ({reAmort||25}yr @ {re504Rate||6.5}%){sfAnn>0?` + ${fmtD(sfPmt)}/mo seller note`:''}</div>
          )}
          {reVal>0&&(loanStructure||'7a')==='7a'&&blended5!==(loanAmort||10)&&(
            <div className="text-xs text-gray-500 mb-2">Blended {blended5}yr term · {rePct.toFixed(0)}% RE × {reAmort||25}yr + {(100-rePct).toFixed(0)}% biz × {loanAmort}yr{sfAnn>0?` + ${fmtD(sfPmt)}/mo seller note`:''}</div>
          )}
          {ppMo5>0&&<div className="text-xs text-gray-500 mb-2">+ {fmtD(ppMo5)}/mo pari passu ({ppAmort}yr @ {ppRate}%) included in debt service</div>}
          <div className={all.length > 3 ? 'az-hscroll' : ''}>
          <div className={all.length > 3 ? 'az-dscr-row' : 'grid grid-cols-3 gap-3'}>
            {all.map((yd,i)=>{
              const c=calcSDE(yd), sde=c.sde;
              const dscr=dealAnn>0?sde/dealAnn:0;
              const mp=maxForYear(sde);
              const dc=dcFor(dscr,i), dbg=dbgFor(dscr,i), lbl=labelFor(dscr,i);
              const t=thresholds[i]||thresholds[2];
              return (
                <div key={`dscr-${i}`} className={`card p-4 ${dbg}`}>
                  <div className="flex items-center justify-between mb-3">
                    <span className="font-bold text-white text-base">{yd.year}<RecentTag show={isRecentCol(yd.year, state.mostRecentYear)} /></span>
                    <div className="text-right"><div className="text-xs text-gray-400">{yd.year} SDE</div><div className="mono font-bold" style={{color:finMoneyColor(sde)}}>{fmtD(sde)}</div></div>
                  </div>
                  <div className="space-y-2 text-xs">
                    <div><span className="lbl">Deal Monthly Payment</span><div className="mono" style={{color:finMoneyColor(dealMonthly,{deduction:true})}}>{fmtD(dealMonthly)}</div></div>
                    <div><span className="lbl">Deal Annual Debt Service</span><div className="mono" style={{color:finMoneyColor(dealAnn,{deduction:true})}}>{fmtD(dealAnn)}</div></div>
                    {sfAnn>0&&<div><span className="lbl">Incl. Seller Note Annual Service</span><div className="mono" style={{color:finMoneyColor(sfAnn,{deduction:true})}}>{fmtD(sfAnn)}</div></div>}
                    <div className="border-t border-gray-700 pt-2">
                      <span className="lbl">DSCR ({yd.year} SDE before buyer salary ÷ debt service)</span>
                      <div className="mono font-bold text-xl" style={{color:finPctColor(dscr)}}>{dscr>0?dscr.toFixed(2):'—'}</div>
                      <div className={`text-xs ${dc}`}>{lbl}</div>
                      <div className="text-gray-600 mt-1">≥{t.green} on target · ≥{t.yellow} monitor · below minimum</div>
                    </div>
                    <div><span className="lbl">Max price @ {dscrMin}× after buyer salary</span><div className="mono" style={{color:mp>0?finMoneyColor(mp):FIN_INK}}>{mp>0?fmtD(mp):'—'}</div></div>
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        </div>
      ):(
        <div className={all.length > 3 ? 'az-hscroll mb-4' : 'mb-4'}>
        <div className={all.length > 3 ? 'az-dscr-row' : 'grid grid-cols-3 gap-3'}>
          {all.map((yd,i)=>{
            const c=calcSDE(yd), sde=c.sde;
            const mp=maxForYear(sde);
            const dc=dcFor(0,i), dbg=dbgFor(0,i), lbl=labelFor(0,i);
            const t=thresholds[i]||thresholds[2];
            return (
              <div key={`dscr2-${i}`} className={`card p-4 ${dbg}`}>
                <div className="flex items-center justify-between mb-3">
                  <span className="font-bold text-white text-base">{yd.year}<RecentTag show={isRecentCol(yd.year, state.mostRecentYear)} /></span>
                  <div className="text-right"><div className="text-xs text-gray-400">{yd.year} SDE before salary</div><div className="mono font-bold" style={{color:finMoneyColor(sde)}}>{fmtD(sde)}</div></div>
                </div>
                <div className="space-y-2 text-xs">
                  <div className="border-t border-gray-700 pt-2">
                    <span className="lbl">DSCR</span>
                    <div className="mono font-bold text-xl" style={{color:FIN_INK}}>—</div>
                    <div className={`text-xs ${dc}`}>{lbl}</div>
                    <div className="text-gray-600 mt-1">≥{t.green} on target · ≥{t.yellow} monitor · below minimum. No market price and no SDE, so no debt service is calculated.</div>
                  </div>
                  <div><span className="lbl">Max price @ {dscrMin}× after buyer salary</span><div className="mono" style={{color:mp>0?finMoneyColor(mp):FIN_INK}}>{mp>0?fmtD(mp):'—'}</div></div>
                </div>
              </div>
            );
          })}
        </div>
        </div>
      )}
      <div className="card p-4 mb-4" style={{borderColor:'#e8cfc3'}}>
        <div className="text-xs font-semibold" style={{color:'#C4592F'}}>
          Coverage at the market price — {(sdeBasis==='weighted'?'Weighted Avg':'Most Recent')} SDE {fmtD(grossBasis)} before buyer salary
        </div>
        <div className="text-xs text-gray-500 mt-1" style={{lineHeight:1.45}}>
          Price is gross SDE × the multiple{priceIsAuto?' (3× until a price is saved)':''}. DSCR and cash left subtract the {fmtD(buyerSalary)} buyer salary, the same way Seller Scenario does. Year-by-year ratios above stay on SDE before salary. Payments here are on price × down-payment, before the guarantee fee and closing costs.
        </div>
        {stress.atWorkingPrice&&stress.atWorkingPrice.price>0&&(
          <div className="az-rent-grid" style={{marginTop:'var(--gap-field)'}}>
            <div><span className="lbl">Market price</span><div className="mono font-bold" style={{color:finMoneyColor(stress.atWorkingPrice.price)}}>{fmtD(stress.atWorkingPrice.price)}</div></div>
            <div><span className="lbl">SDE after buyer salary</span><div className="mono font-bold" style={{color:finMoneyColor(stress.after)}}>{fmtD(stress.after)}</div></div>
            <div><span className="lbl">DSCR after buyer salary</span><div className="mono font-bold" style={{color:stress.atWorkingPrice.dscrAfterSalary==null?FIN_INK:finPctColor(stress.atWorkingPrice.dscrAfterSalary)}}>{stress.atWorkingPrice.dscrAfterSalary==null?'—':stress.atWorkingPrice.dscrAfterSalary.toFixed(2)}</div></div>
            <div><span className="lbl">Cash left after salary, debt, {stress.contingencyPct}% contingency</span><div className="mono font-bold" style={{color:finMoneyColor(stress.atWorkingPrice.cashLeft)}}>{fmtD(stress.atWorkingPrice.cashLeft)}</div></div>
          </div>
        )}
      </div>
      {years.some(y=>calcSDE(y).sde>0)&&(
        <div className="card p-4 mt-2" style={{overflowX:'auto'}}>
          <h3 className="text-sm font-bold text-gray-300 mb-1">DSCR sensitivity — gross SDE × multiple</h3>
          <p className="text-xs text-gray-500 mb-3" style={{lineHeight:1.45}}>Changing the buyer salary changes coverage and cash left. It does not change these prices.</p>
          <table className="w-full text-xs">
            <thead><tr className="text-gray-500 border-b border-gray-700">
              <th className="text-left py-1 pr-3">Mult</th><th className="text-right py-1 pr-3">Price</th><th className="text-right py-1 pr-3">Loan</th><th className="text-right py-1 pr-3">Monthly</th><th className="text-right py-1 pr-3">Ann. DS</th><th className="text-right py-1 pr-3">DSCR after salary</th><th className="text-right py-1">Cash left</th>
            </tr></thead>
            <tbody>
              {stress.rows.map(row=>{
                const dscr=row.dscrAfterSalary||0;
                return (
                  <tr key={row.multiple} className="border-b border-gray-800">
                    <td className="py-1.5 pr-3 text-gray-400">{row.multiple.toFixed(1)}×</td>
                    <td className="py-1.5 pr-3 text-right mono" style={{color:finMoneyColor(row.price)}}>{fmtD(row.price)}</td>
                    <td className="py-1.5 pr-3 text-right mono" style={{color:finMoneyColor(row.loan)}}>{fmtD(row.loan)}</td>
                    <td className="py-1.5 pr-3 text-right mono" style={{color:finMoneyColor(row.monthly,{deduction:true})}}>{fmtD(row.monthly)}</td>
                    <td className="py-1.5 pr-3 text-right mono" style={{color:finMoneyColor(row.annual,{deduction:true})}}>{fmtD(row.annual)}</td>
                    <td className="py-1.5 pr-3 text-right mono font-bold" style={{color:dscr?finPctColor(dscr):FIN_INK}}>{dscr?dscr.toFixed(2):'—'}</td>
                    <td className="py-1.5 text-right mono" style={{color:finMoneyColor(row.cashLeft)}}>{fmtD(row.cashLeft)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

/* ── Tab 6: Balance Sheet ──────────────────────────── */
const T6 = ({state,set,importBalanceSheet}) => {
  const bsArr=state.bs;
  const setBS=(yi,f,v)=>{const nb=state.years.map((_,i)=>bsArr[i]?{...bsArr[i]}:blankBs());nb[yi]={...nb[yi],[f]:v};set({...state,bs:nb});};
  const assetFields=[['cash','Cash'],['ar','Accounts Receivable'],['inv','Inventory'],['ca','Total Current Assets'],['ta','Total Assets']];
  const liabFields=[['ap','Accounts Payable'],['cl','Total Current Liabilities'],['tl','Total Liabilities'],['nw','Net Worth / Equity'],['capex','Capital Expenditures']];
  const ratioRow=(label,vals,money=false)=>(
    <tr key={label} className="border-b border-gray-800">
      <td className="py-2 text-gray-400 text-xs pr-4" style={{width:'40%'}}>{label}</td>
      {vals.map((v,i)=>{
        const text=String(v??'');
        const negative=text.startsWith('-')||text.startsWith('(');
        const zero=text==='—'||text==='$0'||text==='0';
        const color=negative?FIN_NEG:(money&&!zero?finMoneyColor(1):FIN_INK);
        return <td key={i} className="py-2 text-right mono text-xs px-2" style={{color}}>{v}</td>;
      })}
    </tr>
  );
  const ratios=bsArr.map((bs,i)=>{
    const rev=pn(state.years[i]?.revenue), cogs=pn(state.years[i]?.cogs);
    const ar=pn(bs.ar), ap=pn(bs.ap), inv=pn(bs.inv), ca=pn(bs.ca), cl=pn(bs.cl);
    const dAR=rev>0?(ar/rev)*365:0, dAP=cogs>0?(ap/cogs)*365:0, dInv=cogs>0?(inv/cogs)*365:0;
    const nwChg=i>0?pn(bs.nw)-pn(bsArr[i-1].nw):null;
    return {dAR,dAP,dInv,wc:ca-cl,nwChg,nw:pn(bs.nw)};
  });
  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-4">Balance Sheet</h2>
      <div className="card p-4 mb-4">
        <div className="az-hscroll">
        <div style={{display:'grid',gridTemplateColumns:state.years.length>3?`180px repeat(${state.years.length}, minmax(132px, 1fr))`:'180px repeat(3, 1fr)',gap:'0 12px',minWidth:state.years.length>3?180+state.years.length*148:undefined}}>
          <div/>
          {state.years.map((y,i)=>(
            <div key={i} style={{textAlign:'center',paddingBottom:8,borderBottom:'1px solid #e6dfd6',marginBottom:8}}>
              <div style={{fontWeight:700,color:'#1d4ed8',fontSize:13,marginBottom:4}}>{y.year}<RecentTag show={isRecentCol(y.year, state.mostRecentYear)} /></div>
              <button onClick={()=>importBalanceSheet(i)} style={{fontSize:10,padding:'3px 8px',background:'rgba(255,255,255,0.94)',color:'#57534e',border:'1px solid #e4dcd2',borderRadius:4,cursor:'pointer'}}> Import PDF</button>
            </div>
          ))}
          <div style={{gridColumn:'1/-1',borderBottom:'1px solid #e6dfd6',marginBottom:6}}/>
          <div style={{fontSize:11,fontWeight:700,color:'#1d4ed8',padding:'4px 0',gridColumn:'1/-1'}}>Assets</div>
          {assetFields.map(([f,l])=>[
            <div key={f+'l'} style={{fontSize:11,color:'#57534e',display:'flex',alignItems:'center',padding:'3px 0'}}>{l}</div>,
            ...bsArr.map((bs,i)=><div key={f+i}><NI value={bs[f]} onChange={v=>setBS(i,f,v)}/></div>)
          ])}
          <div style={{fontSize:11,fontWeight:700,color:'#dc2626',padding:'8px 0 4px',gridColumn:'1/-1'}}>Liabilities &amp; Equity</div>
          {liabFields.map(([f,l])=>[
            <div key={f+'l'} style={{fontSize:11,color:'#57534e',display:'flex',alignItems:'center',padding:'3px 0'}}>{l}</div>,
            ...bsArr.map((bs,i)=><div key={f+i}><NI value={bs[f]} onChange={v=>setBS(i,f,v)}/></div>)
          ])}
        </div>
        </div>
      </div>
      <div className="card p-4">
        <h3 className="text-sm font-bold text-gray-300 mb-3">Benchmark Ratios</h3>
        <div className="az-hscroll">
        <table className="w-full" style={{minWidth:state.years.length>3?160+state.years.length*110:undefined}}>
          <thead><tr className="border-b border-gray-700">
            <th style={{textAlign:'left',fontSize:11,color:'#44403c',fontWeight:600,paddingBottom:6,width:'40%'}}>Metric</th>
            {state.years.map((y,i)=><th key={i} style={{textAlign:'right',fontSize:11,color:'#1d4ed8',fontWeight:700,paddingBottom:6,paddingLeft:8}}>{y.year}<RecentTag show={isRecentCol(y.year, state.mostRecentYear)} /></th>)}
          </tr></thead>
          <tbody>
            {ratioRow('Days Receivables',ratios.map(r=>r.dAR>0?r.dAR.toFixed(1)+' d':'—'))}
            {ratioRow('Days Payable',ratios.map(r=>r.dAP>0?r.dAP.toFixed(1)+' d':'—'))}
            {ratioRow('Days Inventory',ratios.map(r=>r.dInv>0?r.dInv.toFixed(1)+' d':'—'))}
            {ratioRow('Operating Cycle',ratios.map(r=>(r.dAR+r.dInv)>0?(r.dAR+r.dInv).toFixed(1)+' d':'—'))}
            {ratioRow('Working Capital',ratios.map(r=>r.wc!==0?fmtD(r.wc):'—'), true)}
            {ratioRow('Net Worth Chg',ratios.map(r=>r.nwChg!==null?fmtD(r.nwChg):'—'), true)}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
};

/* ── Tab: Industry Benchmarks ──────────────────────── */
const TIndustry = ({state,set,importIndustryReport}) => {
  const ind=state.ind||{};
  const setInd=(f,v)=>set({...state,ind:{...ind,[f]:v}});
  const years=state.years;

  // Compute actuals per year
  const actuals=years.map((yd,i)=>{
    const s=calcSDE(yd);
    const bs=state.bs[i]||{};
    return {
      rev:s.rev,
      grossMarginPct:s.rev>0?(s.gp/s.rev)*100:null,
      cogsPct:s.rev>0?(s.cogs/s.rev)*100:null,
      ebitdaPct:s.rev>0?(s.ebitda/s.rev)*100:null,
      netMarginPct:s.rev>0?(s.noi/s.rev)*100:null,
      sdeMult:workingMarketPrice(state)>0&&s.sde>0?workingMarketPrice(state)/s.sde:null,
      ebitdaMult:workingMarketPrice(state)>0&&s.ebitda>0?workingMarketPrice(state)/s.ebitda:null,
    };
  });

  // Pick correct revenue-tier multiples based on most recent completed tax year
  const recY=mostRecentYearData(years)||years[years.length-1];
  const recRev=recY?calcSDE(recY).rev:0;
  const tierSDE=recRev>5000000?pn(ind.sdeMultOver5M):recRev>1000000?pn(ind.sdeMult1to5M):pn(ind.sdeMultUnder1M);
  const tierEBITDA=recRev>5000000?pn(ind.ebitdaMultOver5M):recRev>1000000?pn(ind.ebitdaMult1to5M):pn(ind.ebitdaMultUnder1M);
  const tierLabel=recRev>5000000?'Over $5M':recRev>1000000?'$1M–$5M':'Under $1M';

  const badge=(actual,bench,higherBetter=true)=>{
    if(actual===null||actual===undefined||!bench)return null;
    const better=higherBetter?actual>=bench:actual<=bench;
    return <span style={{marginLeft:6,fontSize:10,fontWeight:700,color:better?'#C4592F':'#dc2626'}}>{better?'▲':'▼'}</span>;
  };

  const pct=(v,dec=1)=>v!=null?v.toFixed(dec)+'%':'—';
  const mult=(v,dec=2)=>v!=null?v.toFixed(dec)+'×':'—';
  const row=(label,bench,yearVals,fmt=pct,higherBetter=true)=>(
    <tr key={label} className="border-b border-gray-800">
      <td className="py-2 text-gray-400 text-xs pr-3" style={{width:'30%'}}>{label}</td>
      <td className="py-2 text-right mono text-purple-300 text-xs px-2" style={{width:'17%'}}>{bench!=null&&bench!==''?fmt(pn(bench)):'—'}</td>
      {yearVals.map((v,i)=>(
        <td key={i} className="py-2 text-right mono text-xs px-2" style={{width:'17%',color:v!==null?finPctColor(v):'#44403c'}}>
          {v!==null?fmt(v):'—'}{badge(v,pn(bench),higherBetter)}
        </td>
      ))}
    </tr>
  );

  const hasData=ind.name||ind.grossMarginPct||ind.sdeMult;
  const askPrice=workingMarketPrice(state);
  const recSDE=recY?calcSDE(recY).sde:0;
  const recEBITDA=recY?calcSDE(recY).ebitda:0;

  return (
    <div>
      <div className="card p-4 mb-4">
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:12}}>
          <div>
            <h2 className="text-lg font-bold text-white mb-1">Industry Benchmarks</h2>
            {ind.name&&<div style={{color:'#6d28d9',fontSize:13,fontWeight:600}}>{ind.name}{ind.naics?` · NAICS ${ind.naics}`:''}</div>}
            {ind.source&&<div style={{color:'#57534e',fontSize:11,marginTop:2}}>{ind.source}{ind.reportYear?` · ${ind.reportYear}`:''}</div>}
          </div>
          <button onClick={importIndustryReport} style={{fontSize:11,padding:'6px 12px',background:'rgba(255,255,255,0.94)',color:'#57534e',border:'1px solid #e4dcd2',borderRadius:6,cursor:'pointer',whiteSpace:'nowrap'}}> Import Industry PDF</button>
        </div>
        {!hasData&&(
          <div style={{color:'#44403c',fontSize:12,fontStyle:'italic',padding:'12px 0'}}>No industry data yet. Click "Import Industry PDF" to upload a Business Brokerage Press or BizMiner report and extract benchmarks automatically.</div>
        )}
        {/* Manual overrides */}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr 1fr',gap:8,marginTop:8}}>
          {[['name','Industry Name'],['naics','NAICS Code'],['source','Report Source'],['reportYear','Report Year']].map(([f,l])=>(
            <div key={f}>
              <div style={{fontSize:10,color:'#57534e',marginBottom:3}}>{l}</div>
              <input className="input-field" style={{fontSize:11}} value={ind[f]||''} onChange={e=>setInd(f,e.target.value)} placeholder={l}/>
            </div>
          ))}
        </div>
      </div>

      {/* Income Comparison */}
      <div className="card p-4 mb-4">
        <h3 className="text-sm font-bold text-gray-300 mb-3">Income Statement Comparison</h3>
        <div className="az-hscroll">
        <table className="w-full" style={{minWidth:years.length>3?280+years.length*110:undefined}}>
          <thead><tr className="border-b border-gray-700">
            <th style={{textAlign:'left',fontSize:10,color:'#44403c',fontWeight:600,paddingBottom:6,width:'30%'}}>Metric</th>
            <th style={{textAlign:'right',fontSize:10,color:'#6d28d9',fontWeight:700,paddingBottom:6,paddingLeft:8,width:'17%'}}>Industry Avg</th>
            {years.map((y,i)=><th key={i} style={{textAlign:'right',fontSize:10,color:'#1d4ed8',fontWeight:700,paddingBottom:6,paddingLeft:8,width:years.length>3?undefined:'17%'}}>{y.year}<RecentTag show={isRecentCol(y.year, state.mostRecentYear)} /></th>)}
          </tr></thead>
          <tbody>
            {row('Gross Margin %',ind.grossMarginPct,actuals.map(a=>a.grossMarginPct))}
            {row('COGS %',ind.cogsPct,actuals.map(a=>a.cogsPct),pct,false)}
            {row('EBITDA %',null,actuals.map(a=>a.ebitdaPct))}
            {row('Pre-Tax Profit %',ind.preTaxProfitPct,actuals.map(a=>a.netMarginPct))}
            {row('Net Income %',ind.netMarginPct,actuals.map(a=>a.netMarginPct))}
          </tbody>
        </table>
        </div>
        <div style={{fontSize:10,color:'#44403c',marginTop:8}}>▲ above benchmark · ▼ below benchmark · Industry Avg from imported report</div>
      </div>

      {/* Valuation Comparison */}
      <div className="card p-4 mb-4">
        <h3 className="text-sm font-bold text-gray-300 mb-1">Valuation Comparison</h3>
        {recRev>0&&<div style={{fontSize:10,color:'#57534e',marginBottom:10}}>Revenue tier: <span style={{color:'#1d4ed8',fontWeight:600}}>{tierLabel}</span> (based on most recent year revenue {fmtD(recRev)})</div>}
        <table className="w-full">
          <thead><tr className="border-b border-gray-700">
            <th style={{textAlign:'left',fontSize:10,color:'#44403c',fontWeight:600,paddingBottom:6,width:'40%'}}>Metric</th>
            <th style={{textAlign:'right',fontSize:10,color:'#6d28d9',fontWeight:700,paddingBottom:6,paddingLeft:8}}>Industry</th>
            <th style={{textAlign:'right',fontSize:10,color:'#1d4ed8',fontWeight:700,paddingBottom:6,paddingLeft:8}}>This Deal</th>
          </tr></thead>
          <tbody>
            <tr className="border-b border-gray-800">
              <td className="py-2 text-gray-400 text-xs pr-3">Rules of Thumb — x SDE</td>
              <td className="py-2 text-right mono text-purple-300 text-xs px-2">{ind.sdeMult?pn(ind.sdeMult)+'×':'—'}</td>
              <td className="py-2 text-right mono text-xs px-2" style={{color:'#1c1917'}}>{askPrice>0&&recSDE>0?(askPrice/recSDE).toFixed(2)+'×':'—'}</td>
            </tr>
            <tr className="border-b border-gray-800">
              <td className="py-2 text-gray-400 text-xs pr-3">Rules of Thumb — x EBITDA</td>
              <td className="py-2 text-right mono text-purple-300 text-xs px-2">{ind.ebitdaMult?pn(ind.ebitdaMult)+'×':'—'}</td>
              <td className="py-2 text-right mono text-xs px-2" style={{color:'#1c1917'}}>{askPrice>0&&recEBITDA>0?(askPrice/recEBITDA).toFixed(2)+'×':'—'}</td>
            </tr>
            <tr className="border-b border-gray-800">
              <td className="py-2 text-gray-400 text-xs pr-3">Rules of Thumb — % of Annual Sales</td>
              <td className="py-2 text-right mono text-purple-300 text-xs px-2">{ind.revenueMultPct?pn(ind.revenueMultPct)+'%':'—'}</td>
              <td className="py-2 text-right mono text-xs px-2" style={{color:'#1c1917'}}>{askPrice>0&&recRev>0?pct(askPrice/recRev*100):'—'}</td>
            </tr>
            <tr className="border-b border-gray-800">
              <td className="py-2 text-gray-400 text-xs pr-3">MVIC/SDE — {tierLabel} tier</td>
              <td className="py-2 text-right mono text-purple-300 text-xs px-2">{tierSDE>0?tierSDE.toFixed(2)+'×':'—'}</td>
              <td className="py-2 text-right mono text-xs px-2" style={{color:'#1c1917'}}>{askPrice>0&&recSDE>0?(askPrice/recSDE).toFixed(2)+'×':'—'}</td>
            </tr>
            <tr className="border-b border-gray-800">
              <td className="py-2 text-gray-400 text-xs pr-3">MVIC/EBITDA — {tierLabel} tier</td>
              <td className="py-2 text-right mono text-purple-300 text-xs px-2">{tierEBITDA>0?tierEBITDA.toFixed(2)+'×':'—'}</td>
              <td className="py-2 text-right mono text-xs px-2" style={{color:'#1c1917'}}>{askPrice>0&&recEBITDA>0?(askPrice/recEBITDA).toFixed(2)+'×':'—'}</td>
            </tr>
          </tbody>
        </table>
        {/* Implied values from industry multiples */}
        {(tierSDE>0||pn(ind.sdeMult)>0)&&recSDE>0&&(
          <div style={{marginTop:12,padding:'10px 12px',background:'#f7f3ee',borderRadius:6,border:'1px solid #e6dfd6'}}>
            <div style={{fontSize:10,color:'#57534e',marginBottom:6,fontWeight:600}}>IMPLIED VALUE RANGE (based on most recent SDE of {fmtD(recSDE)})</div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:8}}>
              {pn(ind.sdeMultUnder1M)>0&&<div style={{textAlign:'center'}}><div style={{fontSize:9,color:'#57534e'}}>Under $1M tier</div><div style={{color:finMoneyColor(recSDE*pn(ind.sdeMultUnder1M)),fontWeight:700,fontSize:13}}>{fmtD(recSDE*pn(ind.sdeMultUnder1M))}</div><div style={{fontSize:9,color:'#44403c'}}>{pn(ind.sdeMultUnder1M).toFixed(2)}× SDE</div></div>}
              {pn(ind.sdeMult1to5M)>0&&<div style={{textAlign:'center'}}><div style={{fontSize:9,color:'#57534e'}}>$1M–$5M tier</div><div style={{color:finMoneyColor(recSDE*pn(ind.sdeMult1to5M)),fontWeight:700,fontSize:13}}>{fmtD(recSDE*pn(ind.sdeMult1to5M))}</div><div style={{fontSize:9,color:'#44403c'}}>{pn(ind.sdeMult1to5M).toFixed(2)}× SDE</div></div>}
              {pn(ind.sdeMultOver5M)>0&&<div style={{textAlign:'center'}}><div style={{fontSize:9,color:'#57534e'}}>Over $5M tier</div><div style={{color:finMoneyColor(recSDE*pn(ind.sdeMultOver5M)),fontWeight:700,fontSize:13}}>{fmtD(recSDE*pn(ind.sdeMultOver5M))}</div><div style={{fontSize:9,color:'#44403c'}}>{pn(ind.sdeMultOver5M).toFixed(2)}× SDE</div></div>}
            </div>
            {askPrice>0&&<div style={{marginTop:8,paddingTop:8,borderTop:'1px solid #e6dfd6',fontSize:11,color:'#57534e'}}>
              Asking price: <span style={{color:FIN_INK,fontWeight:700}}>{fmtD(askPrice)}</span>
              {tierSDE>0&&<span style={{marginLeft:12}}>vs. {tierLabel} tier implied: <span style={{fontWeight:700,color:finMoneyColor(recSDE*tierSDE)}}>{fmtD(recSDE*tierSDE)}</span></span>}
            </div>}
          </div>
        )}
      </div>

      {/* All Multiples Reference */}
      {(pn(ind.sdeMultUnder1M)||pn(ind.sdeMult1to5M)||pn(ind.sdeMultOver5M))>0&&(
        <div className="card p-4">
          <h3 className="text-sm font-bold text-gray-300 mb-3">Industry Multiples — All Tiers</h3>
          <table className="w-full">
            <thead><tr className="border-b border-gray-700">
              <th style={{textAlign:'left',fontSize:10,color:'#44403c',fontWeight:600,paddingBottom:6}}>Revenue Tier</th>
              <th style={{textAlign:'right',fontSize:10,color:'#1d4ed8',fontWeight:700,paddingBottom:6}}>MVIC/SDE</th>
              <th style={{textAlign:'right',fontSize:10,color:'#C4592F',fontWeight:700,paddingBottom:6}}>MVIC/EBITDA</th>
            </tr></thead>
            <tbody>
              {[['Under $1M','sdeMultUnder1M','ebitdaMultUnder1M'],['$1M – $5M','sdeMult1to5M','ebitdaMult1to5M'],['Over $5M','sdeMultOver5M','ebitdaMultOver5M']].map(([label,sF,eF])=>(
                <tr key={label} className="border-b border-gray-800">
                  <td className="py-2 text-gray-400 text-xs">{label}{tierLabel===label.replace(' Net Sales','')&&<span style={{marginLeft:6,fontSize:9,color:'#1d4ed8',fontWeight:700}}>← this deal</span>}</td>
                  <td className="py-2 text-right mono text-blue-300 text-xs">{pn(ind[sF])>0?pn(ind[sF]).toFixed(2)+'×':'—'}</td>
                  <td className="py-2 text-right mono text-green-300 text-xs">{pn(ind[eF])>0?pn(ind[eF]).toFixed(2)+'×':'—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <IndustryExtraSections ind={ind} fin={industryFin(state, recY)} />
    </div>
  );
};

function industryFin(state, recY) {
  const years = state.years || [];
  const recIdx = recY ? years.findIndex((year) => year === recY) : -1;
  const bs = (recIdx >= 0 ? state.bs?.[recIdx] : null) || {};
  const calc = recY ? calcSDE(recY) : {};
  return {
    rev: calc.rev, cogs: calc.cogs, ebitda: calc.ebitda, interest: calc.int,
    dep: calc.dep, amor: calc.amor, ownerComp: calc.oc,
    cash: bs.cash, ar: bs.ar, inv: bs.inv, ca: bs.ca, ta: bs.ta,
    ap: bs.ap, cl: bs.cl, tl: bs.tl, nw: bs.nw,
  };
}

/* ── Buyer ROI Tab ─────────────────────────────────── */
const TBuyerROI = ({state,set}) => {
  const {years,loanRate,loanAmort,dpPct,sdeBasis,su,ind,roi={}}=state;
  const setROI=(f,v)=>set({...state,roi:{...roi,[f]:v}});

  // Loan mechanics (same pattern as T5)
  const r=(loanRate||10.75)/100/12, n=(loanAmort||10)*12;
  const pmtFn=loan=>r===0?loan/n:loan*r*Math.pow(1+r,n)/(Math.pow(1+r,n)-1);
  const dp=(dpPct||10)/100;

  // Deal amounts from S&U
  const mp=workingMarketPrice(state);
  const dpAmt=mp*dp;
  const sfAmt=pn(su?.sellerFin);
  const sbaLoan=Math.max(0,mp*(1-dp)-sfAmt);
  const sbaMonthly=pmtFn(sbaLoan);
  const sbaAnnual=sbaMonthly*12;
  const sfR=(pn(su?.sfRate)||0)/100/12, sfN=(pn(su?.sfAmort)||0)*12;
  const sfMonthly=sfAmt>0&&sfR>0&&sfN>0?sfAmt*sfR*Math.pow(1+sfR,sfN)/(Math.pow(1+sfR,sfN)-1):0;
  const sfAnnual=sfMonthly*12;
  const totalDS=sbaAnnual+sfAnnual;
  const closing=(su?.closing===''||su?.closing===undefined)?15000:pn(su?.closing);
  const sbaFeeAmt=sbaLoan*0.75*0.035;
  const totalCash=dpAmt+closing+sbaFeeAmt+pn(su?.wc);
  const leverage=totalCash>0?mp/totalCash:0;

  // SDE
  const sde=resolveSDE(state).basis;
  const basisLabel=sdeBasis==='weighted'?'Weighted Avg':'Most Recent';
  const netCF=sde-totalDS;
  const cashOnCash=totalCash>0?netCF/totalCash*100:0;

  // Year-1 loan paydown (principal paid in first 12 payments)
  const yr1Prin=(loan,rate,monthly)=>{
    let bal=loan,prin=0;
    if(!rate||!monthly)return 0;
    for(let m=0;m<12;m++){const int=bal*rate;const p=monthly-int;prin+=p;bal-=p;if(bal<=0)break;}
    return Math.max(0,prin);
  };
  const sbaEquityY1=yr1Prin(sbaLoan,r,sbaMonthly);
  const sfEquityY1=sfAmt>0&&sfR>0?yr1Prin(sfAmt,sfR,sfMonthly):0;
  const totalEquityY1=sbaEquityY1+sfEquityY1;
  const totalReturnY1=netCF+totalEquityY1;
  const effectiveROI=totalCash>0?totalReturnY1/totalCash*100:0;
  const paybackYrs=netCF>0?totalCash/netCF:null;

  // Remaining loan balance after N years
  const remBal=(loan,rate,monthly,yrs)=>{
    if(!rate||!monthly||loan<=0)return 0;
    let bal=loan;
    for(let m=0;m<yrs*12;m++){const int=bal*rate;bal-=(monthly-int);if(bal<=0)return 0;}
    return Math.max(0,bal);
  };

  // Projection
  const growth=pn(roi.growthPct||'0')/100;
  const exitYrs=Math.min(30,Math.max(1,pn(roi.exitYears||'10')));
  const autoMult=pn(ind?.sdeMult)||3.5;
  const exitMult=pn(roi.exitMultiple)||autoMult;
  let cumulativeCF=0;
  const yearRows=[];
  for(let y=1;y<=exitYrs;y++){
    const yearSDE=sde*Math.pow(1+growth,y-1);
    const yearCF=yearSDE-totalDS;
    cumulativeCF+=Math.max(0,yearCF);
    yearRows.push({y,yearSDE,yearCF,cumulativeCF});
  }
  const exitSDE=sde*Math.pow(1+growth,exitYrs-1);
  const terminalValue=exitSDE*exitMult;
  const sbaRem=remBal(sbaLoan,r,sbaMonthly,exitYrs);
  const sfRem=sfAmt>0&&sfR>0?remBal(sfAmt,sfR,sfMonthly,exitYrs):0;
  const netExitProceeds=terminalValue-sbaRem-sfRem;
  const totalWealth=cumulativeCF+netExitProceeds;
  const totalROI=totalCash>0?totalWealth/totalCash*100:0;
  const cagr=totalCash>0&&exitYrs>0?Math.pow(totalWealth/totalCash,1/exitYrs)-1:0;

  // Exit scenarios
  const scenarios=[
    {label:'Conservative',mult:Math.max(1,exitMult-1)},
    {label:'Market',mult:exitMult},
    {label:'Premium',mult:exitMult+1},
  ];
  const scenarioCalc=mult=>{
    const tv=exitSDE*mult;
    const net=tv-sbaRem-sfRem;
    const total=cumulativeCF+net;
    const roi2=totalCash>0?total/totalCash*100:0;
    const cagr2=totalCash>0&&exitYrs>0?Math.pow(total/totalCash,1/exitYrs)-1:0;
    return {tv,net,total,roi2,cagr2};
  };

  const noData=mp===0||sde===0;
  const stat=(label,val,color='#1c1917',sub)=>(
    <div style={{textAlign:'center',padding:'12px 16px',background:'#f7f3ee',borderRadius:8,border:'1px solid #e6dfd6'}}>
      <div style={{fontSize:10,color:'#57534e',marginBottom:4,fontWeight:600,textTransform:'uppercase',letterSpacing:'.04em'}}>{label}</div>
      <div style={{fontFamily:'monospace',fontWeight:800,fontSize:18,color}}>{val}</div>
      {sub&&<div style={{fontSize:10,color:'#44403c',marginTop:3}}>{sub}</div>}
    </div>
  );

  if(noData) return (
    <div>
      <h2 className="text-lg font-bold text-white mb-4">Buyer ROI Analysis</h2>
      <div className="card p-6" style={{textAlign:'center',color:'#44403c',fontSize:13}}>
        Enter deal data in <strong style={{color:'#57534e'}}>Sources & Uses</strong> (market price) and <strong style={{color:'#57534e'}}>Income Statement</strong> (SDE) to see buyer ROI analysis.
      </div>
    </div>
  );

  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-1">Buyer ROI Analysis</h2>
      <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:16,flexWrap:'wrap'}}>
        <span style={{fontSize:11,color:'#57534e'}}>SDE Basis:</span>
        <div style={{display:'flex',borderRadius:4,overflow:'hidden',border:'1px solid #e4dcd2'}}>
          {['weighted','recent'].map(b=>(
            <button key={b} onClick={()=>set({...state,sdeBasis:b})}
              style={{padding:'2px 10px',fontSize:11,cursor:'pointer',background:sdeBasis===b?'#1d4ed8':'#f7f3ee',color:sdeBasis===b?'#fff':'#57534e',border:'none'}}>
              {b==='weighted'?'Weighted Avg':'Most Recent'}
            </button>
          ))}
        </div>
        <span style={{fontSize:11,color:finMoneyColor(sde),fontFamily:'monospace'}}>{fmtD(sde)}</span>
        <span style={{fontSize:11,color:'#57534e',marginLeft:4}}>· Asking Price: <span style={{color:FIN_INK}}>{fmtD(mp)}</span></span>
      </div>

      {/* Card 1 — Investment Summary */}
      <div className="card p-4 mb-4">
        <h3 className="text-sm font-bold text-gray-300 mb-3">Investment Summary — Cash to Close</h3>
        <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr) 1.3fr',gap:8,marginBottom:12}}>
          {[
            ['Down Payment',dpAmt,`${dpPct||10}% of price`],
            ['SBA Guarantee Fee',sbaFeeAmt,'0.75% × loan × 3.5%'],
            ['Closing Costs',closing,'Est. closing/legal'],
            ['Working Capital',pn(su?.wc)||0,'From S&U'],
            ['Total Cash to Close',totalCash,'All-in investment'],
          ].map(([l,v,s],i)=>(
            <div key={i} style={{textAlign:'center',padding:'10px 8px',background:i===4?'#f8efe8':'#f7f3ee',borderRadius:7,border:`1px solid ${i===4?'#e8cfc3':'#e6dfd6'}`}}>
              <div style={{fontSize:9,color:'#57534e',marginBottom:3,fontWeight:600,textTransform:'uppercase'}}>{l}</div>
              <div style={{fontFamily:'monospace',fontWeight:700,fontSize:14,color:finMoneyColor(v)}}>{fmtD(v)}</div>
              <div style={{fontSize:9,color:'#44403c',marginTop:2}}>{s}</div>
            </div>
          ))}
        </div>
        <div style={{background:'#f7f3ee',borderRadius:6,padding:'10px 14px',border:'1px solid #e4dcd2',display:'flex',alignItems:'center',gap:8}}>
          <span style={{fontSize:18}}></span>
          <span style={{fontSize:12,color:'#1d4ed8'}}>
            <strong style={{color:finMoneyColor(totalCash)}}>{fmtD(totalCash)}</strong> invested controls a <strong style={{color:finMoneyColor(mp)}}>{fmtD(mp)}</strong> business — <strong style={{color:FIN_INK}}>{leverage.toFixed(1)}:1 leverage</strong> via SBA financing
          </span>
        </div>
      </div>

      {/* Card 2 — Year 1 Returns */}
      <div className="card p-4 mb-4">
        <h3 className="text-sm font-bold text-gray-300 mb-3">Year 1 Returns</h3>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:16}}>
          {/* Waterfall */}
          <table style={{width:'100%',borderCollapse:'collapse',fontSize:12}}>
            <thead><tr style={{borderBottom:'1px solid #e6dfd6'}}>
              <th style={{textAlign:'left',color:'#44403c',paddingBottom:6,fontSize:10,fontWeight:600}}>Component</th>
              <th style={{textAlign:'right',color:'#57534e',paddingBottom:6,fontSize:10}}>Annual</th>
              <th style={{textAlign:'right',color:'#57534e',paddingBottom:6,fontSize:10}}>Monthly</th>
            </tr></thead>
            <tbody>
              <tr style={{borderBottom:'1px solid #e6dfd6'}}>
                <td style={{padding:'6px 0',color:'#57534e'}}>Seller's Discretionary Earnings</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(sde),paddingLeft:8}}>{fmtD(sde)}</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(sde/12),paddingLeft:8}}>{fmtD(sde/12)}</td>
              </tr>
              <tr style={{borderBottom:'1px solid #e6dfd6'}}>
                <td style={{padding:'6px 0',color:'#57534e',paddingLeft:8}}>− SBA Loan Payment</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(sbaAnnual,{deduction:true}),paddingLeft:8}}>({fmtD(sbaAnnual)})</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(sbaMonthly,{deduction:true}),paddingLeft:8}}>({fmtD(sbaMonthly)})</td>
              </tr>
              {sfAnnual>0&&<tr style={{borderBottom:'1px solid #e6dfd6'}}>
                <td style={{padding:'6px 0',color:'#57534e',paddingLeft:8}}>− Seller Financing</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(sfAnnual,{deduction:true}),paddingLeft:8}}>({fmtD(sfAnnual)})</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(sfMonthly,{deduction:true}),paddingLeft:8}}>({fmtD(sfMonthly)})</td>
              </tr>}
              <tr style={{borderBottom:'1px solid #e6dfd6',background:'#f8efe8'}}>
                <td style={{padding:'7px 0',color:'#C4592F',fontWeight:700}}>Net Cash Flow</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(netCF),fontWeight:700,paddingLeft:8}}>{netCF>=0?fmtD(netCF):`(${fmtD(Math.abs(netCF))})`}</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(netCF/12),fontWeight:700,paddingLeft:8}}>{netCF>=0?fmtD(netCF/12):`(${fmtD(Math.abs(netCF)/12)})`}</td>
              </tr>
              <tr style={{borderBottom:'1px solid #e6dfd6'}}>
                <td style={{padding:'6px 0',color:'#57534e'}}>+ Equity Built (Loan Paydown)</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(totalEquityY1),paddingLeft:8}}>{fmtD(totalEquityY1)}</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(totalEquityY1/12),paddingLeft:8}}>{fmtD(totalEquityY1/12)}</td>
              </tr>
              <tr style={{background:'#f7f3ee'}}>
                <td style={{padding:'7px 0',color:'#1c1917',fontWeight:700}}>Total Economic Return</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(totalReturnY1),fontWeight:700,paddingLeft:8}}>{fmtD(totalReturnY1)}</td>
                <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(totalReturnY1/12),fontWeight:700,paddingLeft:8}}>{fmtD(totalReturnY1/12)}</td>
              </tr>
            </tbody>
          </table>
          {/* Headline metrics */}
          <div style={{display:'flex',flexDirection:'column',gap:8,justifyContent:'center'}}>
            {stat('Cash-on-Cash Return',cashOnCash.toFixed(1)+'%',finPctColor(cashOnCash),'Net CF ÷ Total Cash Invested')}
            {stat('Total ROI (incl. equity)',effectiveROI.toFixed(1)+'%',finPctColor(effectiveROI),'CF + Loan Paydown ÷ Investment')}
            {stat('Payback Period',paybackYrs?paybackYrs.toFixed(1)+' yrs':'N/A',FIN_INK,'Years to recover full investment')}
          </div>
        </div>
      </div>

      {/* Card 3 — Projection */}
      <div className="card p-4 mb-4">
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:12}}>
          <h3 className="text-sm font-bold text-gray-300">{exitYrs}-Year Wealth Projection</h3>
          <div style={{display:'flex',gap:8,alignItems:'center'}}>
            {[['growthPct','Growth %','0'],['exitYears','Exit Yr','10'],['exitMultiple',`Exit Mult (auto: ${autoMult}×)`,'']].map(([f,l,ph])=>(
              <div key={f} style={{display:'flex',flexDirection:'column',alignItems:'center'}}>
                <div style={{fontSize:9,color:'#57534e',marginBottom:2}}>{l}</div>
                <input className="input-field" style={{width:70,fontSize:11,textAlign:'center'}}
                  value={roi[f]??''} onChange={e=>setROI(f,e.target.value)} placeholder={ph}/>
              </div>
            ))}
          </div>
        </div>
        <div style={{maxHeight:220,overflowY:'auto',marginBottom:12}}>
          <table className="w-full" style={{fontSize:11}}>
            <thead style={{position:'sticky',top:0,background:'rgba(255,255,255,0.92)'}}>
              <tr style={{borderBottom:'1px solid #e6dfd6'}}>
                <th style={{textAlign:'left',color:'#44403c',fontWeight:600,paddingBottom:5,paddingRight:8}}>Yr</th>
                <th style={{textAlign:'right',color:'#1d4ed8',fontWeight:600,paddingBottom:5,paddingLeft:8}}>SDE</th>
                <th style={{textAlign:'right',color:'#57534e',fontWeight:600,paddingBottom:5,paddingLeft:8}}>Annual CF</th>
                <th style={{textAlign:'right',color:'#57534e',fontWeight:600,paddingBottom:5,paddingLeft:8}}>Cumulative CF</th>
              </tr>
            </thead>
            <tbody>
              {yearRows.map(({y,yearSDE,yearCF,cumulativeCF:cumCF})=>(
                <tr key={y} style={{borderBottom:'1px solid #e6dfd6',background:y===exitYrs?'#f7f3ee':'transparent'}}>
                  <td style={{padding:'4px 8px 4px 0',color:y===exitYrs?'#b45309':'#57534e',fontWeight:y===exitYrs?700:400}}>{y}{y===exitYrs&&' ★'}</td>
                  <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(yearSDE),paddingLeft:8}}>{fmtD(yearSDE)}</td>
                  <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(yearCF),paddingLeft:8}}>{yearCF>=0?fmtD(yearCF):`(${fmtD(Math.abs(yearCF))})`}</td>
                  <td style={{textAlign:'right',fontFamily:'monospace',color:finMoneyColor(cumCF),paddingLeft:8}}>{fmtD(cumCF)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{background:'#f8efe8',borderRadius:7,padding:'12px 14px',border:'1px solid #e8cfc3'}}>
          <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:8}}>
            {[
              ['Cumulative Cash Flow',fmtD(cumulativeCF),finMoneyColor(cumulativeCF)],
              ['+ Net Exit Proceeds',fmtD(netExitProceeds),finMoneyColor(netExitProceeds)],
              ['= Total Wealth Created',fmtD(totalWealth),finMoneyColor(totalWealth)],
              ['Annualized CAGR',(cagr*100).toFixed(1)+'%',finPctColor(cagr*100)],
            ].map(([l,v,c])=>(
              <div key={l} style={{textAlign:'center'}}>
                <div style={{fontSize:9,color:'#57534e',marginBottom:3,fontWeight:600,textTransform:'uppercase'}}>{l}</div>
                <div style={{fontFamily:'monospace',fontWeight:800,fontSize:15,color:c}}>{v}</div>
              </div>
            ))}
          </div>
          <div style={{fontSize:10,color:'#44403c',marginTop:8}}>Exit value = {exitYrs}-yr SDE × {exitMult}× multiple · Remaining debt deducted · Based on {basisLabel} SDE of {fmtD(sde)}</div>
        </div>
      </div>

      {/* Card 4 — Exit Scenarios */}
      <div className="card p-4">
        <h3 className="text-sm font-bold text-gray-300 mb-3">Exit Scenarios — Year {exitYrs}</h3>
        <table className="w-full" style={{fontSize:12}}>
          <thead><tr style={{borderBottom:'1px solid #e6dfd6'}}>
            <th style={{textAlign:'left',color:'#44403c',fontWeight:600,paddingBottom:6,width:'35%'}}></th>
            {scenarios.map(s=>(
              <th key={s.label} style={{textAlign:'center',color:s.label==='Market'?'#b45309':'#57534e',fontWeight:700,paddingBottom:6,paddingLeft:8}}>{s.label}<div style={{fontSize:9,fontWeight:400,color:'#44403c'}}>{s.mult.toFixed(1)}× SDE</div></th>
            ))}
          </tr></thead>
          <tbody>
            {[
              ['Business Value at Exit', s=>fmtD(exitSDE*s.mult), s=>finMoneyColor(exitSDE*s.mult)],
              ['− Remaining Debt', ()=>`(${fmtD(sbaRem+sfRem)})`, ()=>finMoneyColor(sbaRem+sfRem,{deduction:true})],
              ['+ Cumulative Cash Flow', ()=>fmtD(cumulativeCF), ()=>finMoneyColor(cumulativeCF)],
              ['= Total Return', s=>fmtD(scenarioCalc(s.mult).total), s=>finMoneyColor(scenarioCalc(s.mult).total), true],
              ['Total ROI on Investment', s=>scenarioCalc(s.mult).roi2.toFixed(0)+'%', s=>finPctColor(scenarioCalc(s.mult).roi2), true],
              ['Annualized CAGR', s=>(scenarioCalc(s.mult).cagr2*100).toFixed(1)+'%', s=>finPctColor(scenarioCalc(s.mult).cagr2*100), true],
            ].map(([label,valFn,colorFn,bold])=>(
              <tr key={label} style={{borderBottom:'1px solid #e6dfd6'}}>
                <td style={{padding:'6px 0',color:'#57534e',fontSize:11}}>{label}</td>
                {scenarios.map(s=>{
                  const v=typeof valFn==='function'?valFn(s):valFn;
                  const color=typeof colorFn==='function'?colorFn(s):FIN_INK;
                  return <td key={s.label} style={{textAlign:'center',fontFamily:'monospace',paddingLeft:8,color,fontWeight:bold?700:400}}>{v}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{fontSize:10,color:'#44403c',marginTop:10}}>* Exit SDE = {fmtD(exitSDE)} (Year {exitYrs} with {(growth*100).toFixed(1)}% annual growth) · Remaining SBA loan balance: {fmtD(sbaRem)}</div>
      </div>
    </div>
  );
};

/* ── Tab: Seller Reality Check ─────────────────────── */
const TSeller = ({state, set}) => {
  const {years, sdeBasis, loanRate, loanAmort, dpPct, reAmort, su, loanStructure, re504Rate, ppLoan, ppRate, ppAmort} = state;
  const dscrMin = state.dscrMin || 1.25;
  const seller = state.seller || {askingPrice:'', contingencyPct:'10'};
  const setSeller = (f, v) => set({...state, seller:{...seller, [f]:v}});

  // Raw (pre-buyer-salary) SDE — this tab does its own salary breakdown below,
  // so it needs the unadjusted figure to avoid subtracting buyer's salary twice.
  const sde = resolveSDE(state).rawBasis;
  const basisLabel = sdeBasis==='weighted' ? 'Weighted Avg' : 'Most Recent';
  const dp = (dpPct||10)/100;
  const r = (loanRate||10.75)/100/12, n = (loanAmort||10)*12;
  const pmtFn = loan => r===0 ? loan/n : loan*r*Math.pow(1+r,n)/(Math.pow(1+r,n)-1);
  const reVal = pn(su?.reVal);

  // Blended amort based on actual S&U totalProject
  const mp5S=workingMarketPrice(state);
  const totalProjectS=mp5S+reVal+pn(su?.wc)+pn(su?.arVal)+pn(su?.invVal);
  const blendedAmortS=totalProjectS>0&&reVal>0
    ?Math.min(25,Math.max(10,Math.round((reVal/totalProjectS)*(reAmort||25)+((totalProjectS-reVal)/totalProjectS)*(loanAmort||10))))
    :(loanAmort||10);
  const nBlendS=blendedAmortS*12;
  const blendedPmtS=loan=>r===0?loan/nBlendS:loan*r*Math.pow(1+r,nBlendS)/(Math.pow(1+r,nBlendS)-1);
  const r504S=(re504Rate||6.5)/100/12, n504S=(reAmort||25)*12;
  const pmt504S=loan=>r504S===0?loan/n504S:loan*r504S*Math.pow(1+r504S,n504S)/(Math.pow(1+r504S,n504S)-1);
  const rPPS=(ppRate||7.5)/100/12, nPPS=(ppAmort||10)*12;
  const ppMoS=(ppLoan||0)>0?(rPPS===0?(ppLoan||0)/nPPS:(ppLoan||0)*rPPS*Math.pow(1+rPPS,nPPS)/(Math.pow(1+rPPS,nPPS)-1)):0;

  const monthlyAtPrice = price => {
    if(!price||price<=0) return ppMoS;
    if((loanStructure||'7a')==='504'&&reVal>0){
      const reComp=Math.min(reVal,price), bizComp=price-reComp;
      return pmtFn(bizComp*(1-dp))+pmt504S(reComp*(1-dp))+ppMoS;
    }
    return blendedPmtS(price*(1-dp))+ppMoS;
  };

  const askingPrice = pn(seller.askingPrice);
  const advisorPrice = workingMarketPrice(state);
  const buyerSalary = pn(state.buyerSalary);
  const contingencyPct = pn(seller.contingencyPct) || 10;

  const maxSupportable = (dscrTarget, salary) => {
    const adjSDE = sde - salary;
    if(adjSDE <= 0) return 0;
    let lo=0,hi=20000000,iters=0;
    while(hi-lo>100&&iters++<60){
      const mid=(lo+hi)/2;
      if(monthlyAtPrice(mid)*12<adjSDE/dscrTarget) lo=mid; else hi=mid;
    }
    return (lo+hi)/2;
  };

  const dscrMetrics = price => {
    if(!price||price<=0) return null;
    const monthlyPmt = monthlyAtPrice(price);
    const annualDS = monthlyPmt*12;
    const rawDSCR = annualDS>0 ? sde/annualDS : 0;
    const adjDSCR = annualDS>0 ? (sde-buyerSalary)/annualDS : 0;
    const contingencyAmt = sde*(contingencyPct/100);
    const cashLeft = sde - buyerSalary - annualDS - contingencyAmt;
    return {loan:price*(1-dp), monthlyPmt, annualDS, rawDSCR, adjDSCR, contingencyAmt, cashLeft};
  };

  const max125 = maxSupportable(dscrMin, buyerSalary);
  const askMetrics = dscrMetrics(askingPrice);
  const advisorMetrics = dscrMetrics(advisorPrice);
  const max125Metrics = dscrMetrics(max125);

  const dscrColor = d => finPctColor(d);
  const cashColor = v => finMoneyColor(v);
  const statusBadge = m => {
    if(!m) return <span style={{color:'#44403c'}}>—</span>;
    if(m.adjDSCR>=1.5) return <span style={{color:'#C4592F',fontWeight:700}}>✅ Strong</span>;
    if(m.adjDSCR>=dscrMin) return <span style={{color:'#b45309',fontWeight:700}}>⚠ Marginal</span>;
    return <span style={{color:'#dc2626',fontWeight:700}}>❌ Below Min</span>;
  };

  const prices = [askingPrice, advisorPrice, max125];
  const mets = [askMetrics, advisorMetrics, max125Metrics];
  const colLabels = ["Seller's Price", "Advisor's Price", `Max @ ${dscrMin}×`];
  const colColors = ['#dc2626', '#C4592F', '#1d4ed8'];

  const adjSDE = sde - buyerSalary;
  const contAmt = sde * (contingencyPct/100);

  const tRow = (lbl, vals, getColor, bold=false, isDscr=false) => (
    <tr style={{borderBottom:'1px solid #efe8e0', background:bold?'#f8efe8':'transparent'}}>
      <td style={{padding:'5px 0',color:'#57534e',fontSize:11,fontWeight:bold?700:400,paddingLeft:bold?0:8}}>{lbl}</td>
      {vals.map((v,i) => v==null
        ? <td key={i} style={{textAlign:'right',color:'#44403c',padding:'5px 12px'}}>—</td>
        : <td key={i} style={{textAlign:'right',fontFamily:'monospace',fontSize:isDscr?13:11,fontWeight:isDscr||bold?700:400,color:getColor?getColor(v,i):'#1c1917',padding:'5px 12px'}}>
            {isDscr ? v.toFixed(2) : fmtD(v)}
          </td>
      )}
    </tr>
  );

  const talkingPoints = () => {
    if(!sde) return 'Enter financial data on the Income Statement tab to generate talking points.';
    const lines = [];
    if(askingPrice>0&&askMetrics){
      lines.push(`At your asking price of ${fmtD(askingPrice)}, the raw DSCR is ${askMetrics.rawDSCR.toFixed(2)}${askMetrics.rawDSCR<dscrMin?` — well below the ${dscrMin}× minimum required`:askMetrics.rawDSCR<1.5?` — near the required minimum of ${dscrMin}×`:''}.`);
      if(buyerSalary>0) lines.push(`After accounting for a ${fmtD(buyerSalary)} buyer salary, the adjusted DSCR drops to ${askMetrics.adjDSCR.toFixed(2)}${askMetrics.adjDSCR<dscrMin?', which would make this loan very difficult to approve':''}.`);
      if(askMetrics.cashLeft<0) lines.push(`At the seller's price, after debt service, salary, and a ${contingencyPct}% contingency reserve, the buyer would be ${fmtD(Math.abs(askMetrics.cashLeft))} short — the deal has a cash-flow deficit.`);
    }
    if(max125>0) lines.push(`The maximum price this business can support at ${dscrMin}× DSCR${buyerSalary>0?` with a ${fmtD(buyerSalary)} buyer salary`:''} is ${fmtD(max125)}.`);
    if(advisorPrice>0&&advisorMetrics&&advisorMetrics.adjDSCR>=dscrMin) lines.push(`The advisor's recommended price of ${fmtD(advisorPrice)} produces an adjusted DSCR of ${advisorMetrics.adjDSCR.toFixed(2)}, which meets lender requirements${advisorMetrics.cashLeft>0?` and leaves the buyer with ${fmtD(advisorMetrics.cashLeft)} after all obligations`:''}.`);
    if(askingPrice>0&&max125>0&&askingPrice>max125) lines.push(`To make this deal lendable, the price would need to decrease by ${fmtD(askingPrice-max125)} (${((( askingPrice-max125)/askingPrice)*100).toFixed(0)}% reduction).`);
    return lines.join(' ') || 'Enter a seller asking price above to generate talking points.';
  };

  const [copied, setCopied] = React.useState(false);
  const copyTP = () => { navigator.clipboard.writeText(talkingPoints()).then(()=>{setCopied(true);setTimeout(()=>setCopied(false),2000);}); };

  const dscrTargets = [
    {label:`${dscrMin}×`, sub:'Required', value:dscrMin},
    {label:'1.50×', sub:'Comfortable', value:1.50},
    {label:'2.00×', sub:'Strong', value:2.00},
  ];

  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-1">Seller Reality Check</h2>
      <div style={{display:'flex',alignItems:'center',gap:10,marginBottom:16,flexWrap:'wrap'}}>
        <span style={{fontSize:11,color:'#57534e'}}>SDE Basis:</span>
        <div style={{display:'flex',borderRadius:4,overflow:'hidden',border:'1px solid #e4dcd2'}}>
          {['weighted','recent'].map(b=>(
            <button key={b} onClick={()=>set({...state,sdeBasis:b})}
              style={{padding:'2px 10px',fontSize:11,cursor:'pointer',background:sdeBasis===b?'#1d4ed8':'#f7f3ee',color:sdeBasis===b?'#fff':'#57534e',border:'none'}}>
              {b==='weighted'?'Weighted Avg':'Most Recent'}
            </button>
          ))}
        </div>
        <span style={{fontSize:11,color:finMoneyColor(sde),fontFamily:'monospace'}}>{basisLabel} — {fmtD(sde)}</span>
        {advisorPrice>0&&<span style={{fontSize:11,color:'#57534e'}}>· Advisor: <span style={{color:FIN_INK}}>{fmtD(advisorPrice)}</span></span>}
        <span style={{fontSize:11,color:'#44403c'}}>· {loanRate||10.75}% / {(loanStructure||'7a')==='504'?`7(a)+504`:`${blendedAmortS}yr`} / {dpPct||10}% down</span>
      </div>

      {/* Section 1 — Inputs */}
      <div className="card p-4 mb-4">
        <h3 className="text-sm font-bold text-gray-300 mb-3">Scenario Inputs</h3>
        <div className="grid grid-cols-3 gap-4">
          <div>
            <span className="lbl">Seller's Asking Price</span>
            <NI value={seller.askingPrice} onChange={v=>setSeller('askingPrice',v)} placeholder="1,200,000"/>
          </div>
          <div>
            <span className="lbl">Buyer Annual Salary Requirement</span>
            <NI value={state.buyerSalary} onChange={v=>set({...state,buyerSalary:v})} placeholder="75,000"/>
          </div>
          <div>
            <span className="lbl">Contingency Reserve %</span>
            <input type="text" className="input-field" value={seller.contingencyPct}
              onChange={e=>setSeller('contingencyPct',e.target.value)} placeholder="10"/>
          </div>
        </div>
        <div style={{fontSize:10,color:'#44403c',marginTop:8}}>
          Buyer's Salary is set globally on the Income Statement tab's normalization section — editing it here updates it everywhere. Loan terms (rate, amortization, down payment %) are pulled from Sources & Uses / DSCR tab. Advisor's recommended price is pulled from Sources & Uses.
        </div>
      </div>

      {/* Section 2 — Three-Column Comparison */}
      <div className="card p-4 mb-4">
        <h3 className="text-sm font-bold text-gray-300 mb-3">Price Comparison</h3>
        {sde===0 ? (
          <div style={{color:'#44403c',fontSize:13,textAlign:'center',padding:'20px 0'}}>
            Enter financial data in the Income Statement tab to enable this analysis.
          </div>
        ) : (
          <div style={{overflowX:'auto'}}>
            <table style={{width:'100%',borderCollapse:'collapse',fontSize:12}}>
              <thead>
                <tr style={{borderBottom:'2px solid #e6dfd6'}}>
                  <th style={{textAlign:'left',color:'#44403c',fontSize:10,fontWeight:600,textTransform:'uppercase',letterSpacing:'0.06em',padding:'6px 0',width:'36%'}}>Metric</th>
                  {colLabels.map((l,i)=>(
                    <th key={i} style={{textAlign:'right',color:colColors[i],fontSize:11,fontWeight:700,padding:'6px 12px',textTransform:'uppercase',letterSpacing:'0.04em'}}>{l}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tRow('Asking Price', prices.map(p=>p>0?p:null), ()=>'#1c1917', true)}
                {tRow(`Down Payment (${dpPct||10}%)`, prices.map(p=>p>0?p*dp:null), v=>finMoneyColor(v))}
                {tRow('SBA Loan', prices.map(p=>p>0?p*(1-dp):null), v=>finMoneyColor(v))}
                {tRow('Monthly Payment', mets.map(m=>m?m.monthlyPmt:null), v=>finMoneyColor(v,{deduction:true}))}
                <tr style={{borderBottom:'2px solid #e6dfd6'}}>
                  <td style={{padding:'5px 0',color:'#57534e',fontSize:11}}>Annual Debt Service</td>
                  {mets.map((m,i)=> m
                    ? <td key={i} style={{textAlign:'right',fontFamily:'monospace',fontSize:11,color:finMoneyColor(m.annualDS,{deduction:true}),padding:'5px 12px'}}>{fmtD(m.annualDS)}</td>
                    : <td key={i} style={{textAlign:'right',color:'#44403c',padding:'5px 12px'}}>—</td>
                  )}
                </tr>
                {tRow('SDE Available', prices.map(()=>sde), ()=>finMoneyColor(sde), true)}
                {tRow('− Buyer Salary', prices.map(()=>buyerSalary>0?buyerSalary:0), v=>finMoneyColor(v,{deduction:true}))}
                <tr style={{borderBottom:'2px solid #e6dfd6', background:'#f8efe8'}}>
                  <td style={{padding:'5px 0',color:'#57534e',fontSize:11,fontWeight:700}}>= Adjusted SDE</td>
                  {prices.map((_,i)=>(
                    <td key={i} style={{textAlign:'right',fontFamily:'monospace',fontSize:11,fontWeight:700,color:finMoneyColor(adjSDE),padding:'5px 12px'}}>{fmtD(adjSDE)}</td>
                  ))}
                </tr>
                {tRow('Raw DSCR', mets.map(m=>m?m.rawDSCR:null), (v)=>dscrColor(v), false, true)}
                <tr style={{borderBottom:'2px solid #e6dfd6'}}>
                  <td style={{padding:'5px 0',color:'#57534e',fontSize:11,fontWeight:700}}>Adj. DSCR (salary-adjusted)</td>
                  {mets.map((m,i)=> m
                    ? <td key={i} style={{textAlign:'right',fontFamily:'monospace',fontSize:14,fontWeight:800,color:dscrColor(m.adjDSCR),padding:'5px 12px'}}>{m.adjDSCR.toFixed(2)}</td>
                    : <td key={i} style={{textAlign:'right',color:'#44403c',padding:'5px 12px'}}>—</td>
                  )}
                </tr>
                {tRow(`− Contingency Reserve (${contingencyPct}%)`, prices.map(()=>contAmt), v=>finMoneyColor(v,{deduction:true}))}
                <tr style={{borderBottom:'1px solid #e6dfd6', background:'#f8efe8'}}>
                  <td style={{padding:'5px 0',color:'#57534e',fontSize:11,fontWeight:700}}>= Cash Left Over</td>
                  {mets.map((m,i)=> m
                    ? <td key={i} style={{textAlign:'right',fontFamily:'monospace',fontSize:14,fontWeight:800,color:cashColor(m.cashLeft),padding:'5px 12px'}}>{fmtD(m.cashLeft)}</td>
                    : <td key={i} style={{textAlign:'right',color:'#44403c',padding:'5px 12px'}}>—</td>
                  )}
                </tr>
                <tr>
                  <td style={{padding:'7px 0',color:'#57534e',fontSize:11,fontWeight:700}}>Lender Status</td>
                  {mets.map((m,i)=>(
                    <td key={i} style={{textAlign:'right',padding:'7px 12px'}}>{statusBadge(m)}</td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Section 3 — What Price Works? */}
      <div className="card p-4 mb-4">
        <h3 className="text-sm font-bold text-gray-300 mb-1">What Price Works?</h3>
        <p style={{fontSize:11,color:'#57534e',marginBottom:12}}>Maximum supportable price at each DSCR target, with and without buyer salary</p>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
          {dscrTargets.map(t=>(
            <React.Fragment key={t.value}>
              <div style={{background:'#f7f3ee',border:'1px solid #e6dfd6',borderRadius:8,padding:'12px 14px'}}>
                <div style={{fontSize:9,color:'#57534e',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:4}}>
                  {t.label} {t.sub} — No Salary
                </div>
                <div style={{fontFamily:'monospace',fontWeight:800,fontSize:18,color:sde>0?finMoneyColor(maxSupportable(t.value,0)):'#44403c'}}>
                  {sde>0 ? fmtD(maxSupportable(t.value,0)) : '—'}
                </div>
                <div style={{fontSize:10,color:'#44403c',marginTop:3}}>without buyer salary</div>
              </div>
              <div style={{background:buyerSalary>0?'#f8efe8':'#ffffff',border:`1px solid ${buyerSalary>0?'#e8cfc3':'#e6dfd6'}`,borderRadius:8,padding:'12px 14px'}}>
                <div style={{fontSize:9,color:'#57534e',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.06em',marginBottom:4}}>
                  {t.label} {t.sub} — With Salary
                </div>
                <div style={{fontFamily:'monospace',fontWeight:800,fontSize:18,color:sde>0&&buyerSalary>0?finMoneyColor(maxSupportable(t.value,buyerSalary)):'#44403c'}}>
                  {sde>0 ? fmtD(maxSupportable(t.value,buyerSalary)) : '—'}
                </div>
                <div style={{fontSize:10,color:'#44403c',marginTop:3}}>
                  {buyerSalary>0 ? `after ${fmtD(buyerSalary)}/yr salary` : 'enter salary above'}
                </div>
              </div>
            </React.Fragment>
          ))}
        </div>
        <div style={{marginTop:8,fontSize:10,color:'#44403c'}}>
          Based on {basisLabel} SDE of {fmtD(sde)} · {loanRate||10.75}% / {loanAmort||10}yr / {dpPct||10}% down
        </div>
      </div>

      {/* Section 4 — Advisor Talking Points */}
      <div className="card p-4">
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}>
          <h3 className="text-sm font-bold text-gray-300">Advisor Talking Points</h3>
          <button onClick={copyTP}
            style={{fontSize:11,background:'#C4592F',color:'#ffffff',border:'1px solid #e8cfc3',borderRadius:5,padding:'5px 12px',cursor:'pointer'}}>
            {copied ? '✓ Copied!' : ' Copy'}
          </button>
        </div>
        <div style={{background:'#fff7f3',border:'1px solid #e8cfc3',borderRadius:7,padding:'14px 16px',fontSize:13,color:'#57534e',lineHeight:1.9,fontStyle:'italic'}}>
          {talkingPoints()}
        </div>
      </div>
    </div>
  );
};

/* ── Tab 7: Net Proceeds ───────────────────────────── */
const T7 = ({state,set}) => {
  const np=state.np||{}, setNP=(f,v)=>set({...state,np:{...np,[f]:v}});

  const computed = computeNetProceeds(state);
  const gross = computed.gross;
  const grossIsAuto = computed.grossIsAuto;
  const grossLabel = computed.grossLabel;
  const cashAdj = computed.cash;
  const apDeduct = computed.ap;
  const ltdDeduct = computed.ltd;
  const mort = computed.mortgage;
  const commPct = computed.commissionRate;
  const commAmt = computed.commissionAmt;
  const legal = computed.legal;
  const sbaFeeVal = computed.sbaFee;
  const sbaIsAuto = computed.sbaIsAuto;
  const autoSbaFee = computed.autoSbaFee;
  const closingVal = computed.closing;
  const closingIsAuto = computed.closingIsAuto;
  const autoClosing = computed.autoClosing;
  const taxRate = computed.taxRate;
  const taxAmt = computed.taxAmt;
  const customDeds = computed.customDeds;
  const preTax = computed.preTax;
  const net = computed.net;
  useEffect(()=>{set(prev=>({...prev,_net:net}));},[net]);

  const addDed=()=>set({...state,np:{...np,customDeds:[...customDeds,{id:Date.now(),label:'',amount:''}]}});
  const updDed=(id,f,v)=>set({...state,np:{...np,customDeds:customDeds.map(d=>d.id===id?{...d,[f]:v}:d)}});
  const remDed=id=>set({...state,np:{...np,customDeds:customDeds.filter(d=>d.id!==id)}});

  // Waterfall rows for right panel
  const wf=[
    {l:'Gross Sale Price',v:gross,c:finMoneyColor(gross),sign:'+'},
    ...(cashAdj>0?[{l:'Cash (Balance Sheet)',v:cashAdj,c:finMoneyColor(cashAdj),sign:'+'}]:[]),
    ...(mort>0?[{l:'Less: Mortgage / Debt Payoff',v:mort,c:finMoneyColor(mort,{deduction:true}),sign:'-'}]:[]),
    ...(apDeduct>0?[{l:'Less: Accounts Payable',v:apDeduct,c:finMoneyColor(apDeduct,{deduction:true}),sign:'-'}]:[]),
    ...(ltdDeduct>0?[{l:'Less: Long-Term Debt',v:ltdDeduct,c:finMoneyColor(ltdDeduct,{deduction:true}),sign:'-'}]:[]),
    ...(commAmt>0?[{l:`Less: Commission (${(commPct*100).toFixed(0)}%)`,v:commAmt,c:finMoneyColor(commAmt,{deduction:true}),sign:'-'}]:[]),
    ...(legal>0?[{l:'Less: Legal / Attorney Fees',v:legal,c:finMoneyColor(legal,{deduction:true}),sign:'-'}]:[]),
    ...(computed.sellerClosingEntered?[{l:'Less: Seller Closing Costs',v:computed.sellerClosing,c:finMoneyColor(computed.sellerClosing,{deduction:true}),sign:'-'}]:[]),
    ...customDeds.filter(d=>pn(d.amount)>0).map(d=>({l:`Less: ${d.label||'Custom'}`,v:pn(d.amount),c:finMoneyColor(pn(d.amount),{deduction:true}),sign:'-'})),
    {l:'Pre-Tax Proceeds',v:preTax,c:finMoneyColor(preTax),sign:'+',bold:true},
    ...(taxAmt>0?[{l:`Less: Tax on Gain (${(taxRate*100).toFixed(0)}%)`,v:taxAmt,c:finMoneyColor(taxAmt,{deduction:true}),sign:'-'}]:[]),
  ];

  const Sec=({label,color='#C4592F',children})=>(
    <div className="card p-4">
      <div className="text-xs font-bold uppercase tracking-wider mb-3" style={{color}}>{label}</div>
      {children}
    </div>
  );

  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-1">Net Proceeds to Seller</h2>
      <p className="text-xs text-gray-500 mb-4">Estimate seller's take-home after all closing deductions</p>
      <div className="grid grid-cols-2 gap-4">

        {/* ── Left: Inputs ── */}
        <div className="space-y-3">

          {/* Gross Sale Price */}
          <Sec label="Gross Sale Price" color="#C4592F">
            {grossIsAuto
              ?<><div className="calc-field font-bold" style={{color:finMoneyColor(gross)}}>{fmtD(gross)}</div>
                 <div className="text-xs text-gray-500 mt-1">{grossLabel}</div></>
              :<><NI value={np.gross} onChange={v=>setNP('gross',v)} placeholder="0"/>
                 <div className="text-xs text-gray-500 mt-1">Set market price in Sources &amp; Uses to auto-fill</div></>
            }
          </Sec>

          {/* Working Capital Add-back */}
          <Sec label="Working Capital Additions" color="#C4592F">
            <div>
              <span className="lbl">Cash — Most Recent Balance Sheet</span>
              <NI value={np.cash} onChange={v=>setNP('cash',v)} placeholder="0"/>
              <div className="text-xs text-gray-600 mt-0.5">Cash the seller retains from the business at closing</div>
            </div>
          </Sec>

          {/* Deductions */}
          <Sec label="Deductions at Closing" color="#dc2626">
            <div className="space-y-3">
              <div>
                <span className="lbl">Accounts Payable</span>
                <NI value={np.ap} onChange={v=>setNP('ap',v)} placeholder="0"/>
                <div className="text-xs text-gray-600 mt-0.5">Vendor balances assumed or settled at closing</div>
              </div>
              <div>
                <span className="lbl">Long-Term Debt / Notes Payable</span>
                <NI value={np.ltd} onChange={v=>setNP('ltd',v)} placeholder="0"/>
              </div>
              <div>
                <span className="lbl">Existing Mortgage / Debt Payoff</span>
                <NI value={np.mortgage} onChange={v=>setNP('mortgage',v)} placeholder="0"/>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="lbl">Broker Commission (%)</span>
                  <NI value={np.commission} onChange={v=>setNP('commission',v)} placeholder="10"/>
                </div>
                <div>
                  <span className="lbl">Commission Amount (auto)</span>
                  <CF v={commAmt} deduction/>
                </div>
              </div>
              <div>
                <span className="lbl">Legal / Attorney Fees</span>
                <NI value={np.legal} onChange={v=>setNP('legal',v)} placeholder="0"/>
              </div>
              <div>
                <span className="lbl">SBA Guarantee Fee{sbaIsAuto&&<span className="text-gray-600 font-normal"> — buyer cost from S&amp;U</span>}</span>
                {sbaIsAuto
                  ?<><CF v={sbaFeeVal}/><div className="text-xs text-gray-600 mt-0.5">Buyer financing cost. Not deducted from the seller. <NI value={np.sbaFee} onChange={v=>setNP('sbaFee',v)} placeholder={`${Math.round(autoSbaFee)} (auto)`}/></div></>
                  :<><NI value={np.sbaFee} onChange={v=>setNP('sbaFee',v)} placeholder={autoSbaFee>0?`${Math.round(autoSbaFee)} (auto)`:'0'}/><div className="text-xs text-gray-600 mt-0.5">Buyer financing cost. Not deducted from the seller.</div></>
                }
              </div>
              <div>
                <span className="lbl">Buyer Closing Costs{closingIsAuto&&<span className="text-gray-600 font-normal"> — from S&amp;U</span>}</span>
                <CF v={computed.buyerClosing}/>
                <div className="text-xs text-gray-600 mt-0.5">Stays in Sources &amp; Uses and buyer cash to close. Not deducted from the seller.</div>
              </div>
              <div>
                <span className="lbl">Seller Closing Costs</span>
                <NI value={np.closingCosts} onChange={v=>setNP('closingCosts',v)} placeholder="0"/>
                <div className="text-xs text-gray-600 mt-0.5">Deducted only when a seller closing cost is entered.</div>
              </div>
            </div>
          </Sec>

          {/* Custom Deductions */}
          <Sec label="Additional Deductions" color="#57534e">
            <div className="space-y-2">
              {customDeds.map(d=>(
                <div key={d.id} className="flex gap-2 items-end">
                  <div style={{flex:'0 0 50%'}}>
                    <span className="lbl">Description</span>
                    <input className="input-field" value={d.label} onChange={e=>updDed(d.id,'label',e.target.value)} placeholder="e.g. Equipment Lien"/>
                  </div>
                  <div className="flex-1">
                    <span className="lbl">Amount</span>
                    <NI value={d.amount} onChange={v=>updDed(d.id,'amount',v)} placeholder="0"/>
                  </div>
                  <button onClick={()=>remDed(d.id)} className="text-red-400 hover:text-red-300 text-base mb-1 flex-shrink-0">✕</button>
                </div>
              ))}
              <button onClick={addDed}
                style={{display:'block',width:'100%',marginTop:4,padding:'6px',fontSize:11,background:'#ffffff',color:'#57534e',border:'1px dashed #e4dcd2',borderRadius:5,cursor:'pointer'}}>
                + Add Deduction Field
              </button>
            </div>
          </Sec>

          {/* Tax */}
          <Sec label="Tax on Gain" color="#dc2626">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="lbl">Tax Rate (%)</span>
                <NI value={np.taxRate} onChange={v=>setNP('taxRate',v)} placeholder="0"/>
                <div className="text-xs text-gray-600 mt-0.5">Federal + state combined</div>
              </div>
              <div>
                <span className="lbl">Tax Amount (auto)</span>
                  <CF v={taxAmt} deduction/>
              </div>
            </div>
          </Sec>
        </div>

        {/* ── Right: Waterfall Summary ── */}
        <div>
          <div className="card p-4" style={{position:'sticky',top:0}}>
            <div className="text-xs font-bold uppercase tracking-wider mb-3" style={{color:'#C4592F'}}>Proceeds Waterfall</div>
            <div className="space-y-1">
              {wf.map((item,i)=>(
                <div key={i} className={`flex justify-between items-baseline text-xs${item.bold?' border-t border-gray-700 pt-2 mt-1':''}`}>
                  <span className="text-gray-400">{item.l}</span>
                  <span className="mono font-semibold" style={{color:item.c}}>
                    {item.sign==='-'?`(${fmtD(item.v)})`:fmtD(item.v)}
                  </span>
                </div>
              ))}
            </div>
            <div className="border-t-2 mt-3 pt-3" style={{borderColor:'#e8cfc3'}}>
              <div className="flex justify-between items-center">
                <span className="text-sm font-bold text-white">Net Proceeds to Seller</span>
                <span className="mono text-2xl font-bold" style={{color:finMoneyColor(net)}}>{fmtD(net)}</span>
              </div>
              {gross>0&&<div className="text-xs text-gray-500 mt-1 text-right">{((net/gross)*100).toFixed(1)}% of gross sale price</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ── Tab 8: QSI NLB ────────────────────────────────── */
const T8 = ({state,set}) => {
  const nlb=state.nlb, setNLB=(f,v)=>set({...state,nlb:{...nlb,[f]:v}});
  const model=buildNlb(state, computeNetProceeds(state));
  const pct=model.pct;
  const dp=model.available?model.downPayment:undefined;
  const target=model.available?model.target:undefined;
  const estNext=model.available&&model.nextSdeEstimated?model.nextSDE:(model.available?model.target/3:0);
  const nextSDE=model.available?model.nextSDE:undefined;
  const curSDE=model.curSDE;
  const delta=model.incomeIncrease;
  const money=v=>(v==null||!Number.isFinite(v))?'—':fmtD(v);
  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-1">QSI™ NLB — Next Larger Business</h2>
      <p className="text-xs text-gray-500 mb-4">Scenario modeler: reinvest proceeds into a quantum-leap acquisition</p>
      <div className="grid grid-cols-2 gap-4">
        <div className="card p-4 space-y-4">
          <div><span className="lbl">Net Proceeds</span><div className="calc-field font-bold" style={{color:finMoneyColor(model.net)}}>{money(model.net)}</div>{!model.available&&<div className="text-xs text-gray-500 mt-1">{model.reason}</div>}</div>
          <div>
            <span className="lbl">% of Proceeds as Down Payment</span>
            <div className="flex items-center gap-3 mt-1">
              <input type="range" min="5" max="100" step="5" value={pct} onChange={e=>setNLB('pct',e.target.value)}/>
              <span className="mono w-12 text-right flex-shrink-0" style={{color:FIN_INK}}>{pct}%</span>
            </div>
          </div>
          <div><span className="lbl">Down Payment Amount (auto)</span><CF v={dp}/></div>
          <div><span className="lbl">Target Acquisition Price (auto, ÷10%)</span><CF v={target}/></div>
          <div>
            <span className="lbl">Estimated Next Business SDE</span>
            <NI value={nlb.nextSDE||Math.round(estNext)} onChange={v=>setNLB('nextSDE',v)} placeholder={Math.round(estNext)}/>
            <div className="text-xs text-gray-500 mt-1">Default: Target Price ÷ 3× multiple</div>
          </div>
        </div>
        <div className="card p-4">
          <h3 className="text-sm font-bold text-gray-300 mb-4">Business Comparison</h3>
          <div className="grid grid-cols-2 gap-3 mb-4">
            <div className="bg-gray-900 rounded p-3 text-center">
              <div className="text-xs text-gray-400 mb-2">Current Business SDE</div>
              <div className="mono text-xl font-bold" style={{color:finMoneyColor(curSDE)}}>{fmtD(curSDE)}</div>
              <div className="text-xs text-gray-500 mt-1">Most recent year</div>
            </div>
            <div className="rounded p-3 text-center border border-blue-700/50" style={{background:'rgba(196,89,47,0.15)'}}>
              <div className="text-xs text-blue-300 mb-2">Next Business SDE</div>
              <div className="mono text-xl font-bold" style={{color:finMoneyColor(nextSDE)}}>{money(nextSDE)}</div>
              <div className="text-xs text-gray-500 mt-1">Estimated</div>
            </div>
          </div>
          <div className="bg-gray-900 rounded p-3 mb-4">
            <span className="lbl">Annual Cash Flow Increase</span>
            <div className="mono text-xl font-bold" style={{color:finMoneyColor(delta)}}>{money(delta)}</div>
            {model.available&&delta>0&&curSDE>0&&<div className="text-xs text-gray-400 mt-1">+{((delta/curSDE)*100).toFixed(0)}% vs current</div>}
          </div>
          <div className="text-xs space-y-1 text-gray-400">
            <div className="flex justify-between"><span>Net Proceeds</span><span className="mono" style={{color:finMoneyColor(model.net)}}>{money(model.net)}</span></div>
            <div className="flex justify-between"><span>Down Payment ({pct}%)</span><span className="mono" style={{color:finMoneyColor(dp)}}>{money(dp)}</span></div>
            <div className="flex justify-between"><span>Target Acquisition</span><span className="mono" style={{color:finMoneyColor(target)}}>{money(target)}</span></div>
            <div className="flex justify-between"><span>Remaining Proceeds</span><span className="mono" style={{color:finMoneyColor(model.available?model.remaining:0)}}>{money(model.available?model.remaining:undefined)}</span></div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ── Narrative text renderer (shared by TNarrative + T9) ── */
const renderNarrative=text=>text.split('\n').map((line,i)=>{
  const bold=line.match(/^\*\*(.+?)\*\*$/);
  if(bold) return <div key={i} style={{fontSize:13,fontWeight:800,color:'#1c1917',marginTop:i>0?18:0,marginBottom:6,borderBottom:'1px solid #e6dfd6',paddingBottom:4}}>{bold[1]}</div>;
  const mixed=line.replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>');
  if(!line.trim()) return <div key={i} style={{height:6}}/>;
  return <div key={i} style={{fontSize:12,color:'#57534e',lineHeight:1.8}} dangerouslySetInnerHTML={{__html:mixed}}/>;
});

/* ── Waterfall (Revenue → SDE Bridge) ─────────────── */
const WaterfallChart = ({steps}) => {
  const W=720,H=210,PAD={t:24,r:20,b:48,l:70};
  const innerW=W-PAD.l-PAD.r, innerH=H-PAD.t-PAD.b;
  // Compute bar extents
  let running=0;
  const bars=steps.map(s=>{
    let lo,hi;
    if(s.type==='start'){lo=0;hi=s.val;running=s.val;}
    else if(s.type==='step'){if(s.val>=0){lo=running;hi=running+s.val;}else{hi=running;lo=running+s.val;}running+=s.val;}
    else{lo=0;hi=running;}
    return{...s,lo:Math.min(lo,hi),hi:Math.max(lo,hi),running};
  });
  const maxV=Math.max(...bars.map(b=>b.hi),1);
  const minV=Math.min(...bars.map(b=>b.lo),0);
  const range=maxV-minV||1;
  const sy=v=>innerH*(1-(v-minV)/range);
  const fk=v=>{const a=Math.abs(v);return(v<0?'−':'')+(a>=1000000?'$'+(a/1000000).toFixed(1)+'M':a>=1000?'$'+(a/1000).toFixed(0)+'k':'$'+a);};
  const bw=Math.max(24,Math.floor(innerW/steps.length*0.55));
  const gap=innerW/steps.length;
  const barColor=s=>{
    if(s.type==='total'){
      if(s.label==='SDE') return s.val<0||s.running<0?FIN_NEG:FIN_POS;
      if(s.label==='EBITDA') return '#6d28d9';
      if(s.label.includes('Profit')) return '#1d4ed8';
      return '#1d4ed8';
    }
    if(s.val<0) return '#dc2626';
    if(s.label.includes('OC')||s.label.includes('Owner')) return '#1d4ed8';
    if(s.label.includes('Add')) return '#b45309';
    return '#44403c';
  };
  const ticks=4;
  return (
    <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{overflow:'visible'}}>
      {Array.from({length:ticks+1},(_,i)=>{const v=minV+(range/ticks)*i;const y=PAD.t+sy(v);return(<g key={i}><line x1={PAD.l} x2={PAD.l+innerW} y1={y} y2={y} stroke="#e6dfd6" strokeDasharray="3 3"/><text x={PAD.l-5} y={y+4} textAnchor="end" fontSize="9" fill="#57534e">{fk(v)}</text></g>);})}
      {/* Connector dashes between bars */}
      {bars.slice(0,-1).map((b,i)=>{
        const x1=PAD.l+gap*i+gap/2+bw/2, x2=PAD.l+gap*(i+1)+gap/2-bw/2;
        const cy=PAD.t+sy(b.running);
        return <line key={i} x1={x1} x2={x2} y1={cy} y2={cy} stroke="#44403c" strokeWidth="1" strokeDasharray="4 2"/>;
      })}
      {bars.map((b,i)=>{
        const x=PAD.l+gap*i+gap/2-bw/2;
        const yTop=PAD.t+sy(b.hi), yBot=PAD.t+sy(b.lo);
        const bh=Math.max(Math.abs(yBot-yTop),2);
        const col=barColor(b);
        const isTotal=b.type==='start'||b.type==='total';
        const dispVal=isTotal?b.running:b.val;
        return (<g key={i}>
          <rect x={x} y={yTop} width={bw} height={bh} fill={col} rx="2" opacity={isTotal?1:0.8}/>
          <text x={x+bw/2} y={yTop-4} textAnchor="middle" fontSize="9" fill={col} fontWeight={isTotal?700:400}>{fk(dispVal)}</text>
          <text x={x+bw/2} y={PAD.t+innerH+14} textAnchor="middle" fontSize="9" fill={isTotal?'#57534e':'#44403c'}>{b.label}</text>
        </g>);
      })}
      <line x1={PAD.l} x2={PAD.l} y1={PAD.t} y2={PAD.t+innerH} stroke="#44403c"/>
      <line x1={PAD.l} x2={PAD.l+innerW} y1={PAD.t+sy(0)} y2={PAD.t+sy(0)} stroke="#44403c"/>
    </svg>
  );
};

/* ── Tab: Narrative Report ─────────────────────────── */
const TNarrative = ({state,narrative,setNarrative,narrativeStatus,setNarrativeStatus}) => {
  const [status,setStatus]=[narrativeStatus,setNarrativeStatus];
  const [copied,setCopied]=useState(false);

  // Data prep — newest first from sortedByYear
  const withData=[...sortedByYear(state.years)].filter(y=>pn(y.revenue)>0);
  const hasData=withData.length>0;
  const c0=hasData?calcSDE(withData[0]):null;   // most recent
  const c1=withData.length>1?calcSDE(withData[1]):null; // previous
  // Chart data: oldest→newest for left-right display
  const chartData=[...withData].reverse().map(y=>{const c=calcSDE(y);return{year:String(y.year),revenue:c.rev,sde:c.sde,gm:c.rev>0?+(c.gp/c.rev*100).toFixed(1):0,em:c.rev>0?+(c.ebitda/c.rev*100).toFixed(1):0,sm:c.rev>0?+(c.sde/c.rev*100).toFixed(1):0};});
  const pctFmt=v=>v.toFixed(1)+'%';
  // YoY helper
  const yoy=(cur,prev)=>prev&&Math.abs(prev)>0?((cur-prev)/Math.abs(prev)*100):null;
  // Waterfall steps for most recent year
  const wfSteps=c0?(()=>{
    const idao=c0.int+c0.taxes+c0.dep+c0.amor;
    const steps=[
      {label:'Revenue',val:c0.rev,type:'start'},
      {label:'− COGS',val:-c0.cogs,type:'step'},
      {label:'Gr. Profit',val:c0.gp,type:'total'},
      {label:'− OpEx',val:-c0.opx,type:'step'},
      {label:'NOI',val:c0.noi,type:'total'},
    ];
    if(idao>0) steps.push({label:'+I/T/D&A',val:idao,type:'step'});
    steps.push({label:'EBITDA',val:c0.ebitda,type:'total'});
    if(c0.oc>0) steps.push({label:'+OC',val:c0.oc,type:'step'});
    if(c0.ab!==0) steps.push({label:'+Add-Backs',val:c0.ab,type:'step'});
    if(c0.rentAB!==0) steps.push({label:c0.rentAB<0?'−Rent adj':'+Rent adj',val:c0.rentAB,type:'step'});
    steps.push({label:'SDE',val:c0.sde,type:'total'});
    return steps;
  })():[];

  const generate=async()=>{
    setStatus('loading');
    const auth=sessionStorage.getItem('pacq_auth');
    const headers={'Content-Type':'application/json'};
    if(auth) headers['Authorization']=`Basic ${auth}`;
    const yearSummaries=sortedByYear(state.years).map(y=>{
      const c=calcSDE(y);
      return{year:y.year,entityType:y.entityType,revenue:c.rev,cogs:c.cogs,grossProfit:c.gp,opx:c.opx,ebitda:c.ebitda,ownerComp:c.oc,addBacks:c.ab,sde:c.sde,
        grossMarginPct:c.rev>0?(c.gp/c.rev*100).toFixed(1):null,
        ebitdaMarginPct:c.rev>0?(c.ebitda/c.rev*100).toFixed(1):null,
        sdeMarginPct:c.rev>0?(c.sde/c.rev*100).toFixed(1):null};
    });
    try{
      const resp=await fetch('/api/extract/narrative',{method:'POST',headers,body:JSON.stringify({dealName:state.dealName,years:yearSummaries,bs:state.bs,ind:state.ind,notes:state.notes})});
      if(!resp.ok){const e=await resp.json().catch(()=>({}));throw new Error(e.error||`Server error ${resp.status}`);}
      const data=await resp.json();
      setNarrative(data.narrative);
      setStatus('done');
    }catch(err){setStatus('error');}
  };

  const copy=()=>{navigator.clipboard.writeText(narrative);setCopied(true);setTimeout(()=>setCopied(false),2000);};
  const btnStyle=(bg,c)=>({padding:'8px 16px',background:bg,color:c,border:'none',borderRadius:6,fontSize:12,cursor:'pointer',fontWeight:600});

  // KPI card
  const KpiCard=({label,value,pctOfRev,yoyPct,color='#1c1917'})=>{
    const up=yoyPct!=null&&yoyPct>=0;
    return (
      <div className="card p-4" style={{flex:1}}>
        <div style={{fontSize:10,color:'#44403c',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:6}}>{label}</div>
        <div style={{fontFamily:'monospace',fontSize:18,fontWeight:800,color,marginBottom:4}}>{value}</div>
        <div style={{display:'flex',gap:8,flexWrap:'wrap'}}>
          {pctOfRev!=null&&<span style={{fontSize:10,color:finPctColor(pctOfRev)}}>{pctOfRev.toFixed(1)}% of rev</span>}
          {yoyPct!=null&&<span style={{fontSize:10,color:finPctColor(yoyPct),fontWeight:600}}>{up?'▲':'▼'}{Math.abs(yoyPct).toFixed(1)}% YoY</span>}
        </div>
      </div>
    );
  };

  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-1">Financial Narrative Report</h2>
      <p style={{fontSize:12,color:'#44403c',marginBottom:16}}>Visual performance summary + AI-generated analysis — suitable for inclusion in a CBR or deal package.</p>

      {/* ── Visual Dashboard (always visible when data exists) ── */}
      {hasData&&(
        <>
          {/* KPI Cards */}
          <div style={{display:'flex',gap:12,marginBottom:16}}>
            <KpiCard label="Revenue" value={fmtD(c0.rev)} yoyPct={yoy(c0.rev,c1?.rev)} color={FIN_INK}/>
            <KpiCard label="Gross Profit" value={fmtD(c0.gp)} pctOfRev={c0.rev>0?c0.gp/c0.rev*100:null} yoyPct={yoy(c0.gp,c1?.gp)} color={finMoneyColor(c0.gp)}/>
            <KpiCard label="EBITDA" value={fmtD(c0.ebitda)} pctOfRev={c0.rev>0?c0.ebitda/c0.rev*100:null} yoyPct={yoy(c0.ebitda,c1?.ebitda)} color={finMoneyColor(c0.ebitda)}/>
            <KpiCard label="SDE" value={fmtD(c0.sde)} pctOfRev={c0.rev>0?c0.sde/c0.rev*100:null} yoyPct={yoy(c0.sde,c1?.sde)} color={finMoneyColor(c0.sde)}/>
          </div>

          {/* Trend Charts */}
          <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr 1fr',gap:12,marginBottom:12}}>
            <div className="card p-4">
              <div style={{fontSize:11,color:'#57534e',fontWeight:600,marginBottom:8}}>Revenue Trend</div>
              <BarChart data={chartData} dataKey="revenue" color="#1d4ed8"/>
            </div>
            <div className="card p-4">
              <div style={{fontSize:11,color:'#57534e',fontWeight:600,marginBottom:8}}>Gross Margin %</div>
              <BarChart data={chartData} dataKey="gm" color="#1d4ed8" fmtAxis={pctFmt}/>
            </div>
            <div className="card p-4">
              <div style={{fontSize:11,color:'#57534e',fontWeight:600,marginBottom:8}}>EBITDA Margin %</div>
              <BarChart data={chartData} dataKey="em" color="#6d28d9" fmtAxis={pctFmt}/>
            </div>
            <div className="card p-4">
              <div style={{fontSize:11,color:'#57534e',fontWeight:600,marginBottom:8}}>SDE Trend</div>
              <BarChart data={chartData} dataKey="sde" color={FIN_POS}/>
            </div>
          </div>

          {/* SDE Waterfall */}
          {wfSteps.length>0&&(
            <div className="card p-5" style={{marginBottom:20}}>
              <div style={{fontSize:11,color:'#57534e',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:12}}>
                Revenue → SDE Bridge — {withData[0]?.year}
              </div>
              <WaterfallChart steps={wfSteps}/>
              <div style={{display:'flex',gap:16,marginTop:10,flexWrap:'wrap'}}>
                {[['#dc2626','Subtraction'],['#44403c','I/T/D&A Addbacks'],['#1d4ed8','Owner Comp'],['#b45309','Other Add-Backs'],['#6d28d9','EBITDA'],[FIN_POS,'SDE']].map(([c,l])=>(
                  <span key={l} style={{fontSize:10,color:'#57534e',display:'flex',alignItems:'center',gap:5}}>
                    <span style={{width:10,height:10,borderRadius:2,background:c,display:'inline-block'}}/>
                    {l}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* ── AI Narrative ── */}
      <div style={{borderTop:'1px solid #e6dfd6',paddingTop:20,marginTop:4}}>
        <div style={{fontSize:11,color:'#44403c',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:12}}>AI Narrative Analysis</div>
        {status==='idle'&&(
          <button onClick={generate} style={{...btnStyle('#C4592F','#ffffff'),fontSize:13,padding:'10px 24px'}}>{hasData?'Generate Narrative Report':'Enter income statement data first'}</button>
        )}
        {status==='loading'&&(
          <div style={{padding:32,textAlign:'center'}}>
            <div style={{color:'#C4592F',fontSize:13,marginBottom:6}}>Generating narrative…</div>
            <div style={{color:'#44403c',fontSize:11}}>Claude is analyzing the financials. This takes 15–25 seconds.</div>
          </div>
        )}
        {status==='error'&&(
          <div>
            <div style={{color:'#dc2626',marginBottom:12,fontSize:13}}>Generation failed. Check that income statement data is entered and try again.</div>
            <button onClick={generate} style={btnStyle('#C4592F','#ffffff')}>Retry</button>
          </div>
        )}
        {status==='done'&&(
          <div>
            <div style={{display:'flex',gap:8,marginBottom:14,justifyContent:'flex-end'}}>
              <button onClick={()=>setStatus('idle')} style={btnStyle('#44403c','#57534e')}>Regenerate</button>
              <button onClick={copy} style={btnStyle(copied?'#C4592F':'#f4efe9',copied?'#ffffff':'#1c1917')}>{copied?'✓ Copied':'Copy Text'}</button>
            </div>
            <div className="card p-6">{renderNarrative(narrative)}</div>
          </div>
        )}
      </div>
    </div>
  );
};

/* ── Tab 9: Deal Report ────────────────────────────── */
const REPORT_SECTIONS=[
  {id:'spread',    label:'Financial Performance',   seller:false},
  {id:'fmv',       label:'Fair Market Value Range',  seller:false},
  {id:'industry',  label:'Industry Comparison',      seller:false},
  {id:'dscr',      label:'DSCR Summary',             seller:false},
  {id:'seller',    label:'Seller Reality Check',     seller:false},
  {id:'roi',       label:'Buyer ROI Summary',        seller:false},
  {id:'sources',   label:'Sources & Uses',           seller:false},
  {id:'proceeds',  label:'Net Proceeds to Seller',   seller:true},
  {id:'nlb',       label:'QSI™ NLB',                seller:true},
  {id:'narrative', label:'Narrative Analysis',       seller:false},
];
const T9 = ({state,narrative,narrativeStatus}) => {
  const [vis,setVis]=useState(()=>Object.fromEntries(REPORT_SECTIONS.map(s=>[s.id,true])));
  const [downloading,setDownloading]=useState(false);
  const [downloadError,setDownloadError]=useState(false);
  const toggle=id=>setVis(v=>({...v,[id]:!v[id]}));
  const setBuyer=()=>setVis(Object.fromEntries(REPORT_SECTIONS.map(s=>[s.id,!s.seller])));
  const setSeller=()=>setVis(Object.fromEntries(REPORT_SECTIONS.map(s=>[s.id,true])));
  const narrativeText=narrativeStatus==='done'?narrative:'';
  const report=useMemo(()=>buildDealReport(state,{sections:vis,narrative:narrativeText}),[state,vis,narrativeText]);
  const download=async()=>{
    setDownloading(true);
    setDownloadError(false);
    try{
      const auth=sessionStorage.getItem('pacq_auth');
      const headers={'Content-Type':'application/json'};
      if(auth) headers.Authorization=`Basic ${auth}`;
      const res=await fetch('/api/analyzer/report.pdf',{
        method:'POST',
        headers,
        body:JSON.stringify({state,narrative:narrativeText,sections:vis}),
      });
      if(!res.ok) throw new Error('pdf');
      const blob=await res.blob();
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');
      a.href=url;
      a.download=`${report.meta.fileSlug}-market-price-report.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    }catch{
      setDownloadError(true);
    }finally{
      setDownloading(false);
    }
  };
  return (
    <div>
      <div className="no-print card p-4 mb-4" style={{borderColor:'#e8cfc3'}}>
        <div className="flex items-center justify-between mb-3">
          <span className="text-xs font-semibold" style={{color:'#C4592F'}}>Report Sections</span>
          <div className="flex gap-2">
            <button onClick={setBuyer} className="text-xs px-3 py-1 rounded bg-gray-800 hover:bg-gray-700 text-gray-300">Buyer Report</button>
            <button onClick={setSeller} className="text-xs px-3 py-1 rounded text-white" style={{background:'#C4592F'}}>Seller Report</button>
          </div>
        </div>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {REPORT_SECTIONS.map(s=>(
            <label key={s.id} className="flex items-center gap-2 cursor-pointer select-none text-xs">
              <input type="checkbox" checked={!!vis[s.id]} onChange={()=>toggle(s.id)} className="accent-green-500"/>
              <span className={vis[s.id]?'text-gray-200':'text-gray-500'}>{s.label}</span>
              {s.seller&&<span className="text-yellow-600 text-xs">(seller)</span>}
            </label>
          ))}
        </div>
      </div>
      <DealReportView report={report} onDownload={download} downloading={downloading} downloadError={downloadError}/>
    </div>
  );
};

/* ── Load Modal ────────────────────────────────────── */
const LoadModal = ({onClose, onLoad, user, previewDeals}) => {
  const [deals, setDeals] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [deleting, setDeleting] = React.useState(null);

  React.useEffect(()=>{
    if (Array.isArray(previewDeals)) {
      setDeals(previewDeals);
      setLoading(false);
      return undefined;
    }
    const db = firebase.firestore();
    db.collection('deals').orderBy('_savedAt','desc').get()
      .then(snap=>{
        const rows = snap.docs.map(d=>({id:d.id, ...d.data()}));
        setDeals(rows);
      })
      .catch(()=>setDeals([]))
      .finally(()=>setLoading(false));
  },[]);

  const handleDelete = async (id, nm) => {
    if(!window.confirm(`Delete "${nm}" from shared library?`)) return;
    setDeleting(id);
    try {
      await firebase.firestore().collection('deals').doc(id).delete();
      localStorage.removeItem(`deal_${nm}`);
      setDeals(d=>d.filter(x=>x.id!==id));
    } catch(e){ alert('Delete failed: '+e.message); }
    setDeleting(null);
  };

  const rel = ts => {
    if(!ts) return '';
    try {
      const millis = typeof ts === 'number' ? ts : ts.toMillis();
      const secs = Math.floor((Date.now() - millis)/1000);
      if(secs<60) return 'just now';
      if(secs<3600) return `${Math.floor(secs/60)}m ago`;
      if(secs<86400) return `${Math.floor(secs/3600)}h ago`;
      return `${Math.floor(secs/86400)}d ago`;
    } catch(e){ return ''; }
  };

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(48, 32, 22, 0.4)',zIndex:1000,display:'flex',alignItems:'center',justifyContent:'center'}}
         onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
      <div style={{background:'rgba(255,255,255,0.92)',border:'1px solid #e6dfd6',borderRadius:10,padding:24,width:560,maxHeight:'75vh',display:'flex',flexDirection:'column'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:16}}>
          <span style={{fontWeight:700,fontSize:15,color:'#1c1917'}}>Shared Deal Library</span>
          <button onClick={onClose} style={{background:'none',border:'none',color:'#57534e',fontSize:20,cursor:'pointer',lineHeight:1}}>&times;</button>
        </div>
        {loading ? (
          <div style={{textAlign:'center',padding:32,color:'#57534e'}}>Loading deals...</div>
        ) : deals.length===0 ? (
          <div style={{textAlign:'center',padding:32,color:'#57534e'}}>No deals in shared library yet.</div>
        ) : (
          <div style={{overflowY:'auto',flex:1}}>
            {deals.map(d=>(
              <div key={d.id} style={{display:'flex',alignItems:'center',gap:8,padding:'9px 6px',borderBottom:'1px solid #e6dfd6'}}>
                <div style={{flex:1,minWidth:0}}>
                  <div style={{fontWeight:600,fontSize:13,color:'#1c1917',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>
                    {d.dealName||d.id}
                  </div>
                  <div style={{fontSize:11,color:'#57534e',marginTop:2}}>
                    {d._savedByName||d._savedBy||'Unknown'} &middot; {rel(d._savedAt)}
                  </div>
                </div>
                {collateralBadge(d)==='red' && <span className="az-collateral-badge az-collateral-badge-red">Airball</span>}
                {collateralBadge(d)==='amber' && <span className="az-collateral-badge az-collateral-badge-amber">Amber</span>}
                <button onClick={()=>onLoad(d)}
                  style={{background:'#C4592F',color:'#ffffff',border:'none',borderRadius:5,padding:'5px 12px',cursor:'pointer',fontSize:12,flexShrink:0}}>
                  Load
                </button>
                {ownsSavedDeal(d._savedBy, user?.email) && (
                  <button onClick={()=>handleDelete(d.id, d.dealName||d.id)}
                    disabled={deleting===d.id}
                    style={{background:'#fef2f2',color:'#dc2626',border:'none',borderRadius:5,padding:'5px 10px',cursor:'pointer',fontSize:12,flexShrink:0,opacity:deleting===d.id?0.5:1}}>
                    {deleting===d.id?'...':'Delete'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

/* ── PDF Extraction ────────────────────────────────── */
const INCOME_PROMPT=`Extract income statement data from this business tax return. Return ONLY a valid JSON object with these exact keys (use null for any field not found — do not guess):
{"entityType":"1120-S or 1065 or 1120 or Schedule C","year":number,"revenue":number or null,"cogs":number or null,"otherIncome":number or null,"opx":number or null,"interest":number or null,"depreciation":number or null,"amortization":number or null,"ownerComp":number or null,"taxes":number or null,"rent":number or null}
IMPORTANT: Only populate the "taxes" field if this is a 1120 C-Corp return. For 1120-S, 1065, or Schedule C returns, always set "taxes" to null regardless of any tax amounts shown.
IMPORTANT: For "revenue", use ONLY the gross receipts/net sales line — AFTER subtracting returns and allowances but BEFORE subtracting cost of goods sold. Exact lines: 1120-S Line 1c (Balance column) · 1065 Line 1c · 1120 Line 1c · Schedule C Line 1 net of Line 2 returns. Do NOT use "Total income", "Gross income", or any line that already nets out COGS or adds in other income items.
IMPORTANT: For "otherIncome", capture ONLY the "Other income (loss)" line — NOT net gain/loss from Form 4797. Exact lines: 1120-S Line 5 only (do NOT use Line 4 net gain/loss from Form 4797) · 1065 Lines 5–7 · 1120 Lines 9–10 · Schedule C Line 6. Sum all qualifying other income items into a single number. Use null if none present. Do NOT include the ordinary business income/loss line and do NOT include Form 4797 gains/losses.
IMPORTANT: For "interest", extract ONLY the interest expense deduction from the front page. Exact lines: 1120-S Line 13 · 1065 Line 15 · 1120 Line 18. Do NOT use advertising (1120-S Line 16), rent, or any other deduction line. For Schedule C, sum only Part II interest sublines 16a and 16b, plus 16c when the form prints it. A blank subline is 0. Do not use Schedule C line 13, Form 1040 taxable interest, Schedule B, or any amount that is not on those interest sublines.
IMPORTANT: For "depreciation", only extract the depreciation amount from the front page of the return (e.g. 1120-S Line 14, 1065 Line 16c, 1120 Line 20). For 1120-S, 1065, and 1120, do NOT include Section 179 depreciation — set it to null if only Section 179 is shown and no regular depreciation is present. For Schedule C, line 13 is one combined amount, "Depreciation and section 179 expense deduction". Use that full amount, including section 179. Do not subtract section 179, do not read Form 4562, and do not add depletion from line 12. If line 13 is blank, use 0.
IMPORTANT: For "opx" (operating expenses), use the TOTAL DEDUCTIONS line from the front page of the return only — the single line that sums ALL ordinary business expense lines together. Use these exact lines: 1120-S Line 21 (Total deductions) · 1065 Line 22 (Total deductions) · 1120 Line 27 (Total deductions) · Schedule C Line 28 (Total expenses). This total INCLUDES officer compensation, salaries, interest, depreciation, amortization, and all other expense lines — do NOT subtract any of them. Do NOT use net income, ordinary income, or any profit/loss line. Report the raw total deductions figure even though interest, depreciation, and owner compensation are also extracted in separate fields. For Schedule C, that total is line 28 only ("Total expenses before expenses for business use of home"). Do not use line 1 gross receipts, line 5 gross profit, line 7 gross income, line 31 net profit, or Form 1040 total income or adjusted gross income. If line 28 is blank, use 0.
IMPORTANT: For "rent" (rent expense paid by the business for its operating space), look for a "Rent" or "Rent expense" line in the deductions/expenses section or an attached Other Deductions schedule. Common locations: Schedule C line 20b ("Other business property"). Do not use line 20a, which is vehicles, machinery, and equipment. For 1120-S, 1065, and 1120, use the attached Other Deductions schedule line showing "Rent". Use null if not clearly identified as rent expense for the business premises.
IMPORTANT: For "ownerComp", extract Officer Compensation from 1120-S Line 7, Partners' Guaranteed Payments from 1065 Line 10, or Officer Compensation from 1120 Line 12. For Schedule C returns, always set "ownerComp" to null — Schedule C has no separate officer compensation deduction line; the net profit of the business is the owner's effective compensation and must not be double-counted. For Schedule C, "cogs" is line 4 only — do not use Part III inventory, purchases, labor, or materials. For Schedule C, set amortization to null — do not take a figure from Part V Other expenses. For Schedule C, "year" is the calendar year printed on that Schedule C, not the digits in "Form 1040". Wages (line 26) and car and truck expenses (line 9) are not separate import fields.`;

const BS_PROMPT=`Extract balance sheet data from this business tax return or financial statement. Return ONLY a valid JSON object with these exact keys (use null for any field not found — do not guess):
{"cash":number or null,"ar":number or null,"inv":number or null,"ca":number or null,"ta":number or null,"ap":number or null,"cl":number or null,"tl":number or null,"nw":number or null}`;

const COMBINED_PROMPT=`Extract income statement AND balance sheet data from this business tax return. Return ONLY a valid JSON object with exactly this structure (use null for any field not found — do not guess):
{"income":{"entityType":"1120-S or 1065 or 1120 or Schedule C","year":number,"revenue":number or null,"cogs":number or null,"otherIncome":number or null,"opx":number or null,"interest":number or null,"depreciation":number or null,"amortization":number or null,"ownerComp":number or null,"taxes":number or null,"rent":number or null},"balance":{"cash":number or null,"ar":number or null,"inv":number or null,"ca":number or null,"ta":number or null,"ap":number or null,"cl":number or null,"tl":number or null,"nw":number or null}}
IMPORTANT: Only populate income.taxes if this is a 1120 C-Corp return. For 1120-S, 1065, or Schedule C, always set income.taxes to null.
IMPORTANT: For income.revenue, use ONLY the gross receipts/net sales line — AFTER subtracting returns and allowances but BEFORE subtracting cost of goods sold. Exact lines: 1120-S Line 1c (Balance column) · 1065 Line 1c · 1120 Line 1c · Schedule C Line 1 net of Line 2 returns. Do NOT use "Total income", "Gross income", or any line that already nets out COGS or adds in other income items.
IMPORTANT: For income.otherIncome, capture ONLY the "Other income (loss)" line — NOT net gain/loss from Form 4797. Exact lines: 1120-S Line 5 only (do NOT use Line 4 net gain/loss from Form 4797) · 1065 Lines 5–7 · 1120 Lines 9–10 · Schedule C Line 6. Sum all qualifying other income items into a single number. Use null if none present. Do NOT include the ordinary business income/loss line and do NOT include Form 4797 gains/losses.
IMPORTANT: For income.interest, extract ONLY the interest expense deduction from the front page. Exact lines: 1120-S Line 13 · 1065 Line 15 · 1120 Line 18. Do NOT use advertising (1120-S Line 16), rent, or any other deduction line. For Schedule C, sum only Part II interest sublines 16a and 16b, plus 16c when the form prints it. A blank subline is 0. Do not use Schedule C line 13, Form 1040 taxable interest, Schedule B, or any amount that is not on those interest sublines.
IMPORTANT: For income.depreciation, only extract the depreciation amount from the front page of the return (e.g. 1120-S Line 14, 1065 Line 16c, 1120 Line 20). For 1120-S, 1065, and 1120, do NOT include Section 179 depreciation — set it to null if only Section 179 is shown and no regular depreciation is present. For Schedule C, line 13 is one combined amount, "Depreciation and section 179 expense deduction". Use that full amount, including section 179. Do not subtract section 179, do not read Form 4562, and do not add depletion from line 12. If line 13 is blank, use 0.
IMPORTANT: For income.opx (operating expenses), use the TOTAL DEDUCTIONS line from the front page of the return only — the single line that sums ALL ordinary business expense lines together. Use these exact lines: 1120-S Line 21 (Total deductions) · 1065 Line 22 (Total deductions) · 1120 Line 27 (Total deductions) · Schedule C Line 28 (Total expenses). This total INCLUDES officer compensation, salaries, interest, depreciation, amortization, and all other expense lines — do NOT subtract any of them. Do NOT use net income, ordinary income, or any profit/loss line. Report the raw total deductions figure even though interest, depreciation, and owner compensation are also extracted in separate fields. For Schedule C, that total is line 28 only ("Total expenses before expenses for business use of home"). Do not use line 1 gross receipts, line 5 gross profit, line 7 gross income, line 31 net profit, or Form 1040 total income or adjusted gross income. If line 28 is blank, use 0.
IMPORTANT: For income.rent (rent expense paid by the business for its operating space), look for a "Rent" or "Rent expense" line in the deductions/expenses section or an attached Other Deductions schedule. Common locations: Schedule C line 20b ("Other business property"). Do not use line 20a, which is vehicles, machinery, and equipment. For 1120-S, 1065, and 1120, use the attached Other Deductions schedule line showing "Rent". Use null if not clearly identified as rent expense for the business premises.
IMPORTANT: For income.ownerComp, extract Officer Compensation from 1120-S Line 7, Partners' Guaranteed Payments from 1065 Line 10, or Officer Compensation from 1120 Line 12. For Schedule C returns, always set income.ownerComp to null — Schedule C has no separate officer compensation deduction line; the net profit of the business is the owner's effective compensation and must not be double-counted. For Schedule C, "cogs" is line 4 only — do not use Part III inventory, purchases, labor, or materials. For Schedule C, set amortization to null — do not take a figure from Part V Other expenses. For Schedule C, "year" is the calendar year printed on that Schedule C, not the digits in "Form 1040". Wages (line 26) and car and truck expenses (line 9) are not separate import fields.`;

const INDUSTRY_PROMPT=`Extract industry benchmark data from this business reference or industry report. Return ONLY a valid JSON object with exactly this structure (use null for any field not found — do not guess):
{"name":"industry name as shown in the report","naics":"NAICS or SIC code if shown, otherwise null","source":"report publisher and edition (e.g. Business Brokerage Press 2026, BizMiner 2025, RMA Annual Statement Studies)","reportYear":number or null,"grossMarginPct":number or null,"cogsPct":number or null,"preTaxProfitPct":number or null,"netMarginPct":number or null,"sdeMult":number or null,"revenueMultPct":number or null,"ebitMult":number or null,"ebitdaMult":number or null,"sdeMultUnder1M":number or null,"sdeMult1to5M":number or null,"sdeMultOver5M":number or null,"ebitdaMultUnder1M":number or null,"ebitdaMult1to5M":number or null,"ebitdaMultOver5M":number or null}
FIELD DEFINITIONS:
- grossMarginPct: Gross Profit as % of revenue (e.g. 35.1 for 35.1%). Look in "Financial Ratios" Income Statement section or "Expenses" section for Gross Profit %.
- cogsPct: Cost of Goods / Cost of Sales as % of revenue (e.g. 64.9). Look in the same income-statement section as gross margin. If that table has Gross Profit as a percent of net sales and no cost-of-goods line, set cogsPct to 100 minus grossMarginPct.
- preTaxProfitPct: Pre-tax profit as % of revenue. In an "Income Data (as a percentage of Net Sales)" table, use Profit Before Taxes from the most recent year (rightmost column). If that table has no pretax line, use "Profit (pretax)" from "Expenses (% of Annual Sales)".
- netMarginPct: Net income as % of revenue. Use Net Income or Net Profit from the income-data table (most recent year). If the report has a single 3-year or 5-year average column and no year columns, use that average. Leave null when only pretax profit is shown.
- sdeMult: SDE multiple from a "Rules of Thumb" section only when it states one figure (e.g. 2.5 for "2.5 x SDE"). Leave null for a range ("3 to 3.5 x SDE") or when the report only gives tiered MVIC/SDE ratios.
- revenueMultPct: Revenue/sales multiple from Rules of Thumb "% of annual sales" (e.g. 42 for "42% of annual sales"). Leave null when the report only gives tiered MVIC/Net Sales ratios.
- ebitMult: EBIT multiple from Rules of Thumb when it states one figure (e.g. 4 for "4 x EBIT"). Do not use an EBITDA multiple here.
- ebitdaMult: EBITDA multiple from Rules of Thumb when it states one figure (e.g. 4.5 for "4.5 x EBITDA"). Do not copy a tiered MVIC/EBITDA ratio into this field.
- sdeMultUnder1M: MVIC/SDE for the under $1 million net sales tier in "Industry Multiples".
- sdeMult1to5M: MVIC/SDE for the $1 million–$5 million net sales tier.
- sdeMultOver5M: MVIC/SDE for the over $5 million net sales tier.
- ebitdaMultUnder1M: MVIC/EBITDA for the under $1 million net sales tier.
- ebitdaMult1to5M: MVIC/EBITDA for the $1 million–$5 million net sales tier.
- ebitdaMultOver5M: MVIC/EBITDA for the over $5 million net sales tier.
DEAL STUDIO / BUSINESS REFERENCE GUIDE LAYOUT:
- name is the industry title above "Industry Quick View".
- naics is the code in that quick view or beside a NAICS/SIC label.
- source is the copyright publisher and edition year, such as "Business Brokerage Press 2026". reportYear is that year.
- Map each Industry Multiples block ("Under $1 Million Net Sales", "$1 Million - $5 Million Net Sales", "Over $5 Million Net Sales") to the matching tier fields. A page break may put the tier heading at the bottom of one page and the MVIC ratios on the next.
- Ignore narrative pricing tips and expert ranges. Do not guess.
IMPORTANT: All percentage fields (grossMarginPct, cogsPct, preTaxProfitPct, netMarginPct, revenueMultPct) are plain percentage numbers like 35.1, not decimals like 0.351. Multiples are plain numbers like 1.66.
ALSO include these keys when the report shows them. Use null when a section is not in the report. Do not guess. Do not add MVIC/Net Sales or MVIC/Gross Profit.
"financialRatios": {"years":["2023-24","2024-25","2025-26"],"rows":[{"label":"Current","upper":[number or null, number or null, number or null],"median":[...],"lower":[...]}]} or null
Include every ratio row in the upper/median/lower table (current, quick, days receivable, days inventory, days payables, EBIT/interest, debt/worth, fixed/worth, sales/assets, EBITDA/sales, owner or officer compensation as a percent of sales, and any other row printed there). Values stay in the report's units. One entry per year, left to right.
"expertRatings": [{"label":"Amount of Competition","score":3.5,"scale":"Very low = 0.0 : Very high = 4.0"}] or null. Scores are on the report's 0 to 4 scale.
"expertExpenses": {"cogsPct":38,"occupancyPct":1,"payrollPct":25,"preTaxProfitPct":10} or null. These are the separate "Expenses (% of Annual Sales) from Our Industry Experts" figures, not the income-statement table.
"expertBenchmarks": ["one expert benchmark statement"] or null.
"expertInsights": [{"heading":"Pricing tips","text":"one bullet per line"}] or null. Summarize only narrative sections that are present: pricing tips, financing and deal terms, industry trends and forecast, advice for buyers and sellers, expert due-diligence questions, business model, advantages, disadvantages. Omit empty sections. Plain business language. Never write "LOI" or "letter of intent"; write "offer".`;

const fileToBase64=file=>new Promise((res,rej)=>{
  const r=new FileReader();
  r.onload=()=>res(r.result.split(',')[1]);
  r.onerror=rej;
  r.readAsDataURL(file);
});

const ReviewModal=({reviewData,onApply,onCancel})=>{
  const isCombined=reviewData.type==='combined';
  const isIncome=reviewData.type==='income';
  const isIndustry=reviewData.type==='industry';
  const incomeFields=[['entityType','Entity Type'],['year','Tax Year'],['revenue','Revenue (Line 1c)'],['cogs','COGS'],['otherIncome','Other Income (Line 5)'],['opx','Total Deductions'],['interest','Interest'],['depreciation','Depreciation'],['amortization','Amortization'],['ownerComp',"Owner's Compensation"],['taxes','Taxes (C-Corp)']];
  const bsFields=[['cash','Cash'],['ar','Accounts Receivable'],['inv','Inventory'],['ca','Total Current Assets'],['ta','Total Assets'],['ap','Accounts Payable'],['cl','Total Current Liabilities'],['tl','Total Liabilities'],['nw','Net Worth / Equity']];
  const industryFields=[
    ['name','Industry Name'],['naics','NAICS / SIC Code'],['source','Report Source'],['reportYear','Report Year'],
    ['grossMarginPct','Gross Margin % Benchmark'],['cogsPct','COGS % Benchmark'],['preTaxProfitPct','Pre-Tax Profit % Benchmark'],['netMarginPct','Net Income % Benchmark'],
    ['sdeMult','SDE Multiple (Rules of Thumb)'],['revenueMultPct','Revenue Multiple — % of Annual Sales'],['ebitMult','EBIT Multiple'],['ebitdaMult','EBITDA Multiple'],
    ['sdeMultUnder1M','MVIC/SDE — Under $1M Revenue'],['sdeMult1to5M','MVIC/SDE — $1M–$5M Revenue'],['sdeMultOver5M','MVIC/SDE — Over $5M Revenue'],
    ['ebitdaMultUnder1M','MVIC/EBITDA — Under $1M Revenue'],['ebitdaMult1to5M','MVIC/EBITDA — $1M–$5M Revenue'],['ebitdaMultOver5M','MVIC/EBITDA — Over $5M Revenue'],
  ];
  const fields=isIncome?incomeFields:bsFields;
  const [incVals,setIncVals]=useState(reviewData.income||{});
  const [bsVals,setBsVals]=useState(reviewData.balance||{});
  const [vals,setVals]=useState(isCombined?{}:{...(reviewData.data||{})});
  const overlay={position:'fixed',inset:0,background:'rgba(48, 32, 22, 0.4)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:2000,padding:'24px 16px'};
  const modal={background:'rgba(255,255,255,0.92)',border:'1px solid #e6dfd6',borderRadius:10,padding:24,width:isIndustry?'min(920px, calc(100vw - 48px))':480,maxWidth:'100%',maxHeight:'85vh',overflowY:'auto',boxSizing:'border-box'};
  const btnBase={border:'none',borderRadius:5,padding:'7px 16px',fontSize:12,fontWeight:600,cursor:'pointer'};
  const renderField=(k,label,valObj,setValObj)=>(
    <div key={k} style={{marginBottom:10}}>
      <div style={{fontSize:11,color:'#57534e',marginBottom:3}}>
        {label}{valObj[k]===null&&<span style={{color:'#b45309'}}> — not found</span>}
      </div>
      <input className="input-field" style={{borderColor:valObj[k]===null?'#b45309':undefined}}
        value={valObj[k]??''} onChange={e=>setValObj({...valObj,[k]:e.target.value})}/>
    </div>
  );
  const handleApply=()=>isCombined?onApply({income:incVals,balance:bsVals}):onApply(vals);
  const title=isIndustry?'Review Industry Benchmarks':'Review Extracted Data';
  const subtitle=isIndustry?'Confirm the benchmarks extracted from the report. Edit any values before applying.':'Review and correct values before applying.';
  return (
    <div style={overlay}>
      <div style={modal}>
        <div style={{fontWeight:700,fontSize:14,color:'#1c1917',marginBottom:4}}>{title}</div>
        <div style={{fontSize:11,color:'#57534e',marginBottom:16}}>{subtitle} <span style={{color:'#b45309'}}>Yellow fields</span> were not found in the PDF.</div>
        {isCombined?(
          <>
            <div style={{fontSize:12,fontWeight:700,color:'#1d4ed8',marginBottom:10,paddingBottom:6,borderBottom:'1px solid #e6dfd6'}}>Income Statement</div>
            {incomeFields.map(([k,label])=>renderField(k,label,incVals,setIncVals))}
            <div style={{fontSize:12,fontWeight:700,color:'#C4592F',margin:'16px 0 10px',paddingBottom:6,borderBottom:'1px solid #e6dfd6'}}>Balance Sheet</div>
            {bsFields.map(([k,label])=>renderField(k,label,bsVals,setBsVals))}
          </>
        ):isIndustry?(
          <>
            <div style={{fontSize:12,fontWeight:700,color:'#6d28d9',marginBottom:10,paddingBottom:6,borderBottom:'1px solid #e6dfd6'}}>Industry Info</div>
            {industryFields.slice(0,4).map(([k,label])=>renderField(k,label,vals,setVals))}
            <div style={{fontSize:12,fontWeight:700,color:'#1d4ed8',margin:'16px 0 10px',paddingBottom:6,borderBottom:'1px solid #e6dfd6'}}>Income Benchmarks</div>
            {industryFields.slice(4,8).map(([k,label])=>renderField(k,label,vals,setVals))}
            <div style={{fontSize:12,fontWeight:700,color:'#b45309',margin:'16px 0 10px',paddingBottom:6,borderBottom:'1px solid #e6dfd6'}}>Valuation — Rules of Thumb</div>
            {industryFields.slice(8,12).map(([k,label])=>renderField(k,label,vals,setVals))}
            <div style={{fontSize:12,fontWeight:700,color:'#C4592F',margin:'16px 0 10px',paddingBottom:6,borderBottom:'1px solid #e6dfd6'}}>Valuation — MVIC/SDE by Revenue Tier</div>
            {industryFields.slice(12,15).map(([k,label])=>renderField(k,label,vals,setVals))}
            <div style={{fontSize:12,fontWeight:700,color:'#dc2626',margin:'16px 0 10px',paddingBottom:6,borderBottom:'1px solid #e6dfd6'}}>Valuation — MVIC/EBITDA by Revenue Tier</div>
            {industryFields.slice(15).map(([k,label])=>renderField(k,label,vals,setVals))}
            <IndustryReviewExtras vals={vals} setVals={setVals}/>
          </>
        ):(
          fields.map(([k,label])=>(
            <div key={k} style={{marginBottom:10}}>
              <div style={{fontSize:11,color:'#57534e',marginBottom:3}}>
                {label}{vals[k]===null&&<span style={{color:'#b45309'}}> — not found</span>}
              </div>
              <input className="input-field" style={{borderColor:vals[k]===null?'#b45309':undefined}}
                value={vals[k]??''} onChange={e=>setVals({...vals,[k]:e.target.value})}/>
            </div>
          ))
        )}
        <div style={{display:'flex',gap:8,marginTop:18}}>
          <button style={{...btnBase,background:'#C4592F',color:'#ffffff'}} onClick={handleApply}>Apply to Form</button>
          <button style={{...btnBase,background:'rgba(255,255,255,0.94)',color:'#57534e'}} onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
};

/* ── Auth ──────────────────────────────────────────── */
const serviceSignInMessage = err => {
  switch (err && err.code) {
    case 'auth/invalid-email':
      return 'That email address does not look valid. Check it and try again.';
    case 'auth/user-disabled':
      return 'This account is disabled. Contact your administrator.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'Email or password is incorrect.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Could not reach the sign-in service. Check your connection and try again.';
    case 'auth/operation-not-allowed':
      return 'Email sign-in is not turned on yet. Contact your administrator.';
    case 'auth/missing-password':
      return 'Enter the email and password.';
    default:
      return 'Sign-in failed. Check the email and password and try again.';
  }
};

const resolveSignIn = async user => {
  try {
    const token = await user.getIdTokenResult();
    const provider = token && typeof token.signInProvider === 'string' && token.signInProvider
      ? token.signInProvider
      : fallbackSignInProvider(user);
    return { provider, claims: token && token.claims ? token.claims : {} };
  } catch (_) { /* use linked providers below */ }
  return { provider: fallbackSignInProvider(user), claims: {} };
};

async function dropStalePortalSession() {
  const current = firebase.auth().currentUser;
  if (!current) return;
  try {
    const { provider, claims } = await resolveSignIn(current);
    if (provider === 'custom' && claims && claims.portalUser === true) {
      await signOutAnalyzer();
    }
  } catch (_) { /* access check still gates whatever session remains */ }
}

const SignInScreen = ({denied}) => {
  const [serviceEmail, setServiceEmail] = useState('');
  const [servicePassword, setServicePassword] = useState('');
  const [serviceError, setServiceError] = useState('');
  const [serviceSubmitting, setServiceSubmitting] = useState(false);
  const signIn = () => {
    const p = new firebase.auth.GoogleAuthProvider();
    firebase.auth().signInWithPopup(p).catch(()=>{});
  };
  const signInWithServiceAccount = async (e) => {
    e.preventDefault();
    if (serviceSubmitting) return;
    const trimmed = serviceEmail.trim();
    if (!trimmed || !servicePassword) {
      setServiceError('Enter the email and password.');
      return;
    }
    setServiceError('');
    setServiceSubmitting(true);
    try {
      await firebase.auth().signInWithEmailAndPassword(trimmed, servicePassword);
    } catch (err) {
      setServiceError(serviceSignInMessage(err));
    } finally {
      setServiceSubmitting(false);
    }
  };
  return (
    <div style={{display:'flex',minHeight:'100%',alignItems:'center',justifyContent:'center',background:'transparent',padding:'var(--space-6) var(--space-4)',boxSizing:'border-box'}}>
      <div className="card p-10 text-center" style={{width:'100%',maxWidth:360,padding:40}}>
        <div style={{fontSize:18,fontWeight:800,color:'#C4592F',marginBottom:4}}>QSI™ Market Price Analyzer</div>
        <div style={{fontSize:12,color:'#44403c',marginBottom:28}}>SBA Acquisition Tool</div>
        {denied && (
          <div style={{background:'#fef2f2',border:'1px solid #e6dfd6',borderRadius:6,padding:'8px 12px',fontSize:12,color:'#dc2626',marginBottom:16}}>
            Your Google account is not authorized.<br/>Contact your administrator.
          </div>
        )}
        <button onClick={signIn}
          style={{display:'flex',alignItems:'center',gap:10,margin:'0 auto',background:'#fff',color:'#44403c',border:'none',borderRadius:6,padding:'10px 20px',fontSize:13,fontWeight:600,cursor:'pointer',boxShadow:'0 1px 3px rgba(0,0,0,0.3)'}}>
          <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" width="18" height="18"/>
          Sign in with Google
        </button>
        <div style={{marginTop:'var(--gap-section)',paddingTop:'var(--gap-section)',borderTop:'1px solid #e6dfd6',textAlign:'left'}}>
          <div style={{fontSize:12,fontWeight:600,color:'#57534e',textAlign:'center',marginBottom:'var(--gap-field)'}}>Team service sign-in</div>
          <form onSubmit={signInWithServiceAccount}>
            <div className="field-group">
              <label htmlFor="analyzer-service-email" style={{textTransform:'none',letterSpacing:'normal'}}>Email</label>
              <input
                id="analyzer-service-email"
                className="input-field"
                type="email"
                name="email"
                autoComplete="username"
                value={serviceEmail}
                onChange={e => { setServiceEmail(e.target.value); if (serviceError) setServiceError(''); }}
              />
            </div>
            <div className="field-group">
              <label htmlFor="analyzer-service-password" style={{textTransform:'none',letterSpacing:'normal'}}>Password</label>
              <input
                id="analyzer-service-password"
                className="input-field"
                type="password"
                name="password"
                autoComplete="current-password"
                value={servicePassword}
                onChange={e => { setServicePassword(e.target.value); if (serviceError) setServiceError(''); }}
              />
            </div>
            {serviceError && (
              <div role="alert" style={{background:'#fef2f2',border:'1px solid #e6dfd6',borderRadius:6,padding:'var(--pad-field-y) var(--pad-field-x)',fontSize:12,color:'#dc2626',marginBottom:'var(--gap-field)',lineHeight:1.45}}>
                {serviceError}
              </div>
            )}
            <button
              type="submit"
              disabled={serviceSubmitting}
              style={{display:'block',width:'100%',background:'#fff',color:'#44403c',border:'1px solid #e4dcd2',borderRadius:6,padding:'10px 12px',fontSize:13,fontWeight:600,cursor:'pointer'}}
            >
              {serviceSubmitting ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

/* ── Acquisition Calculator ─────────────────────────── */
const TAcqCalc = ({state}) => {
  const mpaSDE = resolveSDE(state).basis;
  const [c,setC] = useState(() => ({
    liquidity: 113000,
    dpPct: state.dpPct || 10,
    carryPct: 5,
    carryRate: 6,
    carryTerm: 2,
    sbaRate: state.loanRate || 10.75,
    sbaTerm: state.loanAmort || 10,
    multiple: 3.0,
    carryMode: 'standby',
    mode: 'liquidity',  // 'liquidity' | 'sde'
  }));
  const upd = (k,v) => setC(p=>({...p,[k]:v}));

  // Core calculations
  const dpFrac = (c.dpPct||10)/100;
  const carryFrac = (c.carryPct||0)/100;
  const price = c.mode==='sde' ? mpaSDE * (c.multiple||3) : (c.liquidity||0) / dpFrac;
  const sde = c.mode==='sde' ? mpaSDE : price / (c.multiple||3);
  const downAmt = price * dpFrac;
  const sellerNote = price * carryFrac;
  const sbaLoanPct = Math.max(0, 100 - (c.dpPct||10) - (c.carryPct||0));
  const sbaLoan = price * sbaLoanPct / 100;

  // SBA payment
  const r = (c.sbaRate||10.75)/100/12, n = (c.sbaTerm||10)*12;
  const sbaMoPmt = r===0 ? sbaLoan/n : sbaLoan * r * Math.pow(1+r,n) / (Math.pow(1+r,n)-1);
  const sbaAnnual = sbaMoPmt * 12;

  // Seller carry payment
  let carryAnnual = 0;
  if (sellerNote > 0) {
    if (c.carryMode==='standby') {
      carryAnnual = sellerNote * ((c.carryRate||6)/100);
    } else {
      const rc=(c.carryRate||6)/100/12, nc=(c.carryTerm||2)*12;
      const cmo = rc===0 ? sellerNote/nc : sellerNote*rc*Math.pow(1+rc,nc)/(Math.pow(1+rc,nc)-1);
      carryAnnual = cmo * 12;
    }
  }

  const totalDS = sbaAnnual + carryAnnual;
  const cfAfterDS = sde - totalDS;
  const cfPositive = cfAfterDS >= 0;

  // 5-year equity buildup
  const equityRows = [];
  let bal = sbaLoan;
  let cumPrin = 0;
  for (let y=1; y<=5; y++) {
    const balStart = bal;
    const intPaid = balStart * (c.sbaRate||10.75)/100/12 * 12;
    const principal = Math.max(0, sbaAnnual - intPaid);
    bal = Math.max(0, balStart - principal);
    cumPrin += principal;
    equityRows.push({y, balStart, intPaid, principal, balEnd: bal, equity: downAmt + cumPrin});
  }

  const btnBase = {border:'none',borderRadius:5,padding:'7px 16px',fontSize:13,fontWeight:600,cursor:'pointer',transition:'all 0.12s'};
  const modeBtn = (id,label) => (
    <button style={{...btnBase,
      background: c.mode===id ? '#C4592F' : '#1e2d45',
      color: c.mode===id ? '#fff' : '#57534e',
    }} onClick={()=>upd('mode',id)}>{label}</button>
  );
  const carryBtn = (id,label) => (
    <button style={{...btnBase,
      background: c.carryMode===id ? '#C4592F' : '#1e2d45',
      color: c.carryMode===id ? '#fff' : '#57534e',
      padding:'5px 12px', fontSize:12,
    }} onClick={()=>upd('carryMode',id)}>{label}</button>
  );

  const MetricTile = ({label,sub,value,isCFAD}) => (
    <div className="card p-4" style={isCFAD ? {borderColor: cfPositive?'#C4592F':'#b91c1c'} : {}}>
      <div className="lbl" style={{marginBottom:3}}>{label}</div>
      {sub&&<div style={{fontSize:11,color:'#57534e',marginBottom:6}}>{sub}</div>}
      <div className="calc-field mono" style={{
        fontSize:18,fontWeight:700,textAlign:'right',
        color: isCFAD ? finMoneyColor(value) : (label.startsWith('Annual Debt') ? finMoneyColor(value,{deduction:true}) : finMoneyColor(value)),
        background: isCFAD && !cfPositive ? '#fef2f2' : undefined,
        borderColor: isCFAD && !cfPositive ? '#5e1a1a' : undefined,
      }}>{fmtD(value)}</div>
    </div>
  );

  return (
    <div style={{color:'#1c1917'}}>
      {/* Header */}
      <div style={{marginBottom:20}}>
        <div style={{fontSize:22,fontWeight:700,color:'#1c1917',marginBottom:4}}>Acquisition Calculator</div>
        <div style={{fontSize:13,color:'#57534e'}}>
          SBA 7(a) — {c.sbaTerm}yr @ {c.sbaRate}% — {c.dpPct}% buyer down / {c.carryPct}% seller carry
        </div>
      </div>

      {/* Row 1 — Liquidity + Mode Toggle */}
      <div className="card p-5" style={{marginBottom:12}}>
        <div style={{display:'grid',gridTemplateColumns:'1fr auto',gap:24,alignItems:'start'}}>
          <div>
            <span className="lbl">{c.mode==='sde' ? 'Required Down Payment' : 'Buyer Liquidity'}</span>
            <div style={{display:'flex',alignItems:'center',gap:12}}>
              <input
                type="text"
                className="input-field mono"
                style={{width:160,fontSize:16,fontWeight:600}}
                value={c.mode==='sde' ? fmtD(downAmt).replace(/[^0-9]/g,'') : c.liquidity}
                readOnly={c.mode==='sde'}
                onChange={e=>upd('liquidity',pn(e.target.value)||0)}
              />
              {c.mode==='liquidity' && (
                <input type="range" min={25000} max={500000} step={5000}
                  value={c.liquidity}
                  onChange={e=>upd('liquidity',+e.target.value)}
                  style={{flex:1,accentColor:'#C4592F'}}
                />
              )}
              {c.mode==='sde' && (
                <div style={{fontSize:12,color:'#57534e',flex:1}}>Driven by MPA SDE × {c.multiple}× multiple</div>
              )}
            </div>
            {c.mode==='liquidity' && (
              <div style={{display:'flex',justifyContent:'space-between',fontSize:11,color:'#57534e',marginTop:4}}>
                <span>$25k</span><span>$500k</span>
              </div>
            )}
          </div>
          <div>
            <span className="lbl">Calculation Mode</span>
            <div style={{display:'flex',gap:6}}>
              {modeBtn('liquidity','💰 Liquidity')}
              {modeBtn('sde','📊 SDE')}
            </div>
          </div>
        </div>
      </div>

      {/* Row 2 — Parameters */}
      <div className="card p-5" style={{marginBottom:12}}>
        <div style={{fontSize:11,fontWeight:600,color:'#C4592F',textTransform:'uppercase',letterSpacing:'0.08em',marginBottom:12}}>Deal Parameters</div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:16,marginBottom:14}}>
          <div>
            <span className="lbl">Buyer Down %</span>
            <NI value={c.dpPct} onChange={v=>upd('dpPct',v)}/>
          </div>
          <div>
            <span className="lbl">Seller Carry %</span>
            <NI value={c.carryPct} onChange={v=>upd('carryPct',v)}/>
          </div>
          <div>
            <span className="lbl">Carry Rate %</span>
            <NI value={c.carryRate} onChange={v=>upd('carryRate',v)}/>
          </div>
          <div>
            <span className="lbl">Carry Term (yr)</span>
            <NI value={c.carryTerm} onChange={v=>upd('carryTerm',v)}/>
          </div>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:16,alignItems:'end'}}>
          <div>
            <span className="lbl">SBA Rate %</span>
            <NI value={c.sbaRate} onChange={v=>upd('sbaRate',v)}/>
          </div>
          <div>
            <span className="lbl">SBA Term (yr)</span>
            <NI value={c.sbaTerm} onChange={v=>upd('sbaTerm',v)}/>
          </div>
          <div>
            <span className="lbl">SDE Multiple</span>
            <NI value={c.multiple} onChange={v=>upd('multiple',v)}/>
          </div>
          <div>
            <span className="lbl">Seller Carry Type</span>
            <div style={{display:'flex',gap:6}}>
              {carryBtn('standby','Standby')}
              {carryBtn('amortizing','Amortizing')}
            </div>
          </div>
        </div>
      </div>

      {/* Row 3 — Big metric cards */}
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:12}}>
        <div className="card p-5">
          <div className="lbl" style={{marginBottom:6}}>Business Purchase Price</div>
          <div className="calc-field mono" style={{fontSize:24,fontWeight:800,textAlign:'right',marginBottom:6,color:finMoneyColor(price)}}>{fmtD(price)}</div>
          <div style={{fontSize:12,color:'#57534e'}}>Based on {c.dpPct}% buyer equity injection</div>
        </div>
        <div className="card p-5" style={{borderColor:'#C4592F'}}>
          <div className="lbl" style={{marginBottom:6}}>Annual Cash Flow (SDE)</div>
          <div className="calc-field mono" style={{fontSize:24,fontWeight:800,textAlign:'right',marginBottom:6,color:finMoneyColor(sde)}}>{fmtD(sde)}</div>
          <div style={{fontSize:12,color:'#57534e'}}>Valued at {(c.multiple||3).toFixed(1)}× cash flow</div>
        </div>
      </div>

      {/* Row 4 — Four metric tiles */}
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:12}}>
        <MetricTile
          label={`SBA Loan (${sbaLoanPct}%)`}
          sub={`${c.sbaRate}% / ${c.sbaTerm}yr — ${fmtD(sbaMoPmt)}/mo`}
          value={sbaLoan}
        />
        <MetricTile
          label={`Seller Note (${c.carryPct}%)`}
          sub={c.carryMode==='standby' ? 'Interest-only standby per SBA' : `Amortizing ${c.carryTerm}yr @ ${c.carryRate}%`}
          value={sellerNote}
        />
        <MetricTile
          label="Annual Debt Service"
          sub={`SBA ${fmtD(sbaAnnual)} + Carry ${fmtD(carryAnnual)}`}
          value={totalDS}
        />
        <MetricTile
          label="Cash Flow After Debt Service"
          value={cfAfterDS}
          isCFAD={true}
        />
      </div>

      {/* Row 5 — Equity buildup table */}
      <div className="card" style={{marginBottom:16}}>
        <div style={{padding:'14px 16px 10px',borderBottom:'1px solid #e6dfd6'}}>
          <div style={{fontSize:11,fontWeight:600,color:'#C4592F',textTransform:'uppercase',letterSpacing:'0.08em'}}>5-Year Equity Buildup (SBA Loan Amortization)</div>
        </div>
        <div style={{overflowX:'auto'}}>
          <table style={{width:'100%',borderCollapse:'collapse',fontSize:13}}>
            <thead>
              <tr style={{background:'#f7f3ee'}}>
                {['Year','Loan Bal Start','Interest Paid','Principal Paid','Loan Bal End','Total Equity Built'].map(h=>(
                  <th key={h} style={{padding:'9px 14px',textAlign:'right',fontSize:11,fontWeight:600,color:'#57534e',textTransform:'uppercase',letterSpacing:'0.06em',whiteSpace:'nowrap',borderBottom:'1px solid #e6dfd6'}}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {equityRows.map((row,i)=>(
                <tr key={row.y} style={{background: i%2===0?'rgba(255,255,255,0.92)':'#ffffff'}}>
                  <td style={{padding:'9px 14px',color:'#1c1917',fontWeight:600,textAlign:'right'}}>{row.y}</td>
                  <td style={{padding:'9px 14px',color:'#1c1917',fontFamily:'monospace',textAlign:'right'}}>{fmtD(row.balStart)}</td>
                  <td style={{padding:'9px 14px',color:finMoneyColor(row.intPaid,{deduction:true}),fontFamily:'monospace',textAlign:'right'}}>{fmtD(row.intPaid)}</td>
                  <td style={{padding:'9px 14px',color:finMoneyColor(row.principal),fontFamily:'monospace',textAlign:'right'}}>{fmtD(row.principal)}</td>
                  <td style={{padding:'9px 14px',color:'#1c1917',fontFamily:'monospace',textAlign:'right'}}>{fmtD(row.balEnd)}</td>
                  <td style={{padding:'9px 14px',color:finMoneyColor(row.equity),fontFamily:'monospace',fontWeight:700,textAlign:'right'}}>{fmtD(row.equity)}</td>
                </tr>
              ))}
              <tr style={{background:'#f7f3ee',borderTop:'1px solid #e6dfd6'}}>
                <td colSpan={6} style={{padding:'9px 14px',fontSize:11,color:'#57534e',fontStyle:'italic'}}>
                  Illustrative only. Actual SBA terms, multiples, and cash flow vary by deal. Equity buildup includes buyer down payment of {fmtD(downAmt)}.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

/* ── App ───────────────────────────────────────────── */
const TABS=[
  {id:'dashboard',label:'Dashboard',icon:'📊'},
  {id:'input',label:'Income Statement',icon:'📋'},
  {id:'balance',label:'Balance Sheet',icon:'⚖️'},
  {id:'ratios',label:'Ratio Analysis',icon:'📐'},
  {id:'industry',label:'Industry',icon:'🏭'},
  {id:'sde',label:'SDE Charts',icon:'📈'},
  {id:'sources',label:'Sources & Uses',icon:'💰'},
  {id:'dscr',label:'DSCR Analysis',icon:'🏦'},
  {id:'seller',label:'Seller Scenario',icon:'🔍'},
  {id:'projections',label:'Projections',icon:'🔮',badge:'NEW'},
  {id:'roi',label:'Buyer ROI',icon:'💹'},
  {id:'proceeds',label:'Net Proceeds',icon:'💵'},
  {id:'nlb',label:'QSI™ NLB',icon:'⭐'},
  {id:'narrative',label:'Narrative Report',icon:'✍️'},
  {id:'report',label:'Deal Report',icon:'📄'},
];

function migrateBs(d) {
  if (d.bs && !Array.isArray(d.bs)) {
    const o = d.bs;
    d = { ...d, bs: [
      { cash: o.cash || '', ar: o.ar || '', inv: o.inv || '', ca: o.ca || '', ta: o.ta || '', ap: o.ap || '', cl: o.cl || '', tl: o.tl || '', nw: o.nw || '', capex: o.capex || '' },
      blankBs(), blankBs(),
    ]};
  }
  return d;
}
function migrateBuyerSalary(d) {
  if ((d.buyerSalary === undefined || d.buyerSalary === '') && d.seller?.buyerSalary) {
    d = { ...d, buyerSalary: d.seller.buyerSalary };
  }
  return d;
}
function prepareDealState(raw) {
  if (!raw || typeof raw !== 'object') return initState();
  const step = migrateBuyerSalary(migrateBs({ ...raw }));
  const ytdData = preserveRentModel({ ...(step.ytdData || blankYear('YTD')), year: 'YTD' });
  const sdeBasis = step.sdeBasis === 'ytd' ? 'recent' : (step.sdeBasis || 'recent');
  const source = { ...step, ytdData, sdeBasis };
  if (Array.isArray(source.years)) source.years = uniquifyYears(source.years).map(preserveRentModel);
  const stamped = migrateDealYears(source, { now: new Date(), blankYear, blankBs });
  const stampedYears = uniquifyYears(stamped.years || []).map(preserveRentModel);
  const fresh = initState();
  return {
    ...fresh,
    ...stamped,
    years: stampedYears.length ? stampedYears : fresh.years,
    bs: Array.isArray(stamped.bs) && stamped.bs.length ? stamped.bs : fresh.bs,
    ytdData,
    sdeBasis,
    mostRecentYear: stamped.mostRecentYear ?? fresh.mostRecentYear,
    lookback: stamped.lookback === 5 ? 5 : 3,
    yearArchive: stamped.yearArchive || {},
    _net: 0,
  };
}

function App() {
  const preview=useRef(readAnalyzerPreview()).current;
  const [tab,setTab]=useState(preview?.tab || 'dashboard');
  const [state,setState]=useState(()=>preview?.state ? prepareDealState(preview.state) : prepareDealState(loadDraft()));
  const [showLoad,setShowLoad]=useState(!!preview?.openLibrary);
  const [saveStatus,setSaveStatus]=useState('idle');
  const [statusNote,setStatusNote]=useState('');
  const [conflict,setConflict]=useState(null);
  const [syncReady,setSyncReady]=useState(false);
  const saveTimer=useRef(null);
  const baseSavedAtRef=useRef(state._baseSavedAt ?? null);
  const writeIdRef=useRef(null);
  const ourWriteIdsRef=useRef(new Set());
  const cleanStateRef=useRef(null);
  const inflightRef=useRef(null);
  const editGenRef=useRef(0);
  const stateRef=useRef(state);
  const userRef=useRef(null);
  const conflictRef=useRef(null);
  const dirtyRef=useRef(true);
  const [primeRate,setPrimeRate]=useState(null);
  const [user,setUser]=useState(preview ? { email:'preview@petersonacquisitions.com', displayName:'Preview' } : null);
  const [authLoading,setAuthLoading]=useState(!preview);
  const [authDenied,setAuthDenied]=useState(false);
  const [extracting,setExtracting]=useState(false);
  const [reviewData,setReviewData]=useState(null);
  const [narrative,setNarrative]=useState('');
  const [narrativeStatus,setNarrativeStatus]=useState('idle');
  useEffect(()=>{
    if(preview) return undefined;
    let alive = true;
    let unsub = () => {};
    let blocked = false;
    let sawUser = false;
    const watchAuth = () => {
      unsub = firebase.auth().onAuthStateChanged(async u=>{
        if(!alive) return;
        if(!u){
          if(sawUser && !blocked && sessionStorage.getItem('pacq_auth')){
            sawUser = false;
            const again = await fetchPortalFirebaseToken();
            if(!alive) return;
            if(again.status === 'ok'){
              try {
                await firebase.auth().signInWithCustomToken(again.token);
                return;
              } catch (_) { /* show the manual sign-in screen */ }
            }
          }
          setUser(null);
          setAuthLoading(false);
          return;
        }
        const { provider, claims } = await resolveSignIn(u);
        if(!alive) return;
        if(firebase.auth().currentUser?.uid !== u.uid){
          setAuthLoading(false);
          return;
        }
        const session = analyzerSessionUser(u, provider, claims);
        if(session){
          sawUser = true;
          setUser(session);
          setAuthDenied(false);
        } else {
          blocked = true;
          sawUser = false;
          setUser(null);
          setAuthDenied(true);
          signOutAnalyzer();
        }
        setAuthLoading(false);
      });
    };
    (async () => {
      try {
        const portalAuth = sessionStorage.getItem('pacq_auth');
        if(portalAuth){
          const result = await fetchPortalFirebaseToken();
          if(!alive || !sessionStorage.getItem('pacq_auth')){
            if(!sessionStorage.getItem('pacq_auth')) signOutAnalyzer();
            return;
          }
          if(result.status === 'ok'){
            try {
              await firebase.auth().signInWithCustomToken(result.token);
            } catch (_) {
              await dropStalePortalSession();
            }
          } else {
            await dropStalePortalSession();
          }
          if(!alive || !sessionStorage.getItem('pacq_auth')){
            if(!sessionStorage.getItem('pacq_auth')) signOutAnalyzer();
            return;
          }
        }
      } catch (_) {
        if(alive) setAuthLoading(false);
      }
      if(alive) watchAuth();
    })();
    return ()=>{
      alive = false;
      unsub();
      if(!sessionStorage.getItem('pacq_auth')) signOutAnalyzer();
    };
  },[]);
  stateRef.current=state;
  userRef.current=user;
  dirtyRef.current=state!==cleanStateRef.current;
  // Keep a local draft for every change, including work without a deal/advisor name.
  useEffect(()=>{
    saveDraft(state);
  },[state]);
  useEffect(()=>{
    fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=PRIME')
      .then(r=>r.text())
      .then(csv=>{
        const lines=csv.trim().split('\n').filter(l=>!l.startsWith('DATE')&&l.trim());
        const last=lines[lines.length-1];
        const prime=parseFloat(last.split(',')[1]);
        if(prime>0&&prime<30){
          setPrimeRate(prime);
          setState(prev=>({...prev,loanRate:+(prime+2.75).toFixed(2)}));
        }
      })
      .catch(()=>{});
  },[]);
  // Older saved deals stored buyer's salary under seller.buyerSalary (Seller Reality Check tab only).
  // prepareDealState carries that value and the old single balance-sheet object forward.
  const hydrateDeal=data=>prepareDealState(stripDealMeta(data||{}));
  const flashUpdated=name=>{
    setStatusNote(name||'someone else');
    setSaveStatus('updated');
    setTimeout(()=>setSaveStatus(s=>s==='updated'?'idle':s),3000);
  };
  const showConflict=data=>{
    const banner={
      savedByName:savedByLabel(data),
      savedAt:toSavedAtMillis(data&&data._savedAt),
      data,
    };
    conflictRef.current=banner;
    if(saveTimer.current){clearTimeout(saveTimer.current);saveTimer.current=null;}
    setConflict(banner);
    setSaveStatus(s=>s==='saving'?'idle':s);
  };
  const applyShared=data=>{
    const savedAt=toSavedAtMillis(data&&data._savedAt);
    const next=hydrateDeal(data||{});
    if(savedAt!=null) next._baseSavedAt=savedAt;
    baseSavedAtRef.current=savedAt??null;
    cleanStateRef.current=next;
    inflightRef.current=null;
    editGenRef.current+=1;
    conflictRef.current=null;
    if(saveTimer.current){clearTimeout(saveTimer.current);saveTimer.current=null;}
    setConflict(null);
    setState(next);
  };
  const rememberBase=millis=>{
    const nextBase=millis??null;
    baseSavedAtRef.current=nextBase;
    const anchor=inflightRef.current;
    inflightRef.current=null;
    setState(prev=>{
      const wasInflight=anchor!=null&&prev===anchor;
      const wasClean=prev===cleanStateRef.current;
      const same=(prev._baseSavedAt??null)===nextBase;
      if(wasInflight||wasClean){
        const stamped=same?prev:{...prev,_baseSavedAt:nextBase};
        cleanStateRef.current=stamped;
        return stamped;
      }
      if(same) return prev;
      return {...prev,_baseSavedAt:nextBase};
    });
  };
  const commitDeal=async({force=false,gen=null}={})=>{
    const named=stateRef.current;
    if(!named.dealName?.trim()||!named.advisorName?.trim()) return 'skipped';
    if(!force && gen!=null && gen!==editGenRef.current) return 'stale';
    const nm=named.dealName.trim();
    const slug=dealSlug(nm);
    localStorage.setItem(`deal_${nm}`,JSON.stringify(named));
    const ref=firebase.firestore().collection('deals').doc(slug);
    const writeId=(globalThis.crypto&&typeof crypto.randomUUID==='function')
      ?crypto.randomUUID()
      :`w_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    try{
      await firebase.firestore().runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if(!force && gen!=null && gen!==editGenRef.current){
          const err=new Error('stale'); err.code='stale'; throw err;
        }
        if(!force && snap.exists){
          const remote=snap.data()||{};
          const stillOurWrite=remote._writeId&&ourWriteIdsRef.current.has(remote._writeId);
          if(!stillOurWrite){
            const decision=decideDealSync({
              intent:'write',
              hasSharedDoc:true,
              baseSavedAt:baseSavedAtRef.current,
              sharedSavedAt:remote._savedAt,
            });
            if(decision.action==='conflict'){
              const err=new Error('conflict'); err.code='conflict'; err.data=remote; throw err;
            }
          }
        }
        const written=stateRef.current;
        inflightRef.current=written;
        writeIdRef.current=writeId;
        ourWriteIdsRef.current.add(writeId);
        if(ourWriteIdsRef.current.size>30){
          const oldest=ourWriteIdsRef.current.values().next().value;
          ourWriteIdsRef.current.delete(oldest);
        }
        tx.set(ref,{
          ...stripDealMeta(written),
          _writeId:writeId,
          _savedAt:firebase.firestore.FieldValue.serverTimestamp(),
          _savedBy:userRef.current?.email||'',
          _savedByName:userRef.current?.displayName||written.advisorName||'',
        });
      });
    }catch(e){
      if(e&&(e.code==='conflict'||e.message==='conflict')){showConflict(e.data);return 'conflict';}
      if(e&&(e.code==='stale'||e.message==='stale')) return 'stale';
      throw e;
    }
    conflictRef.current=null;
    setConflict(null);
    setSaveStatus('saved');
    setTimeout(()=>setSaveStatus(s=>s==='saved'?'idle':s),3000);
    return 'saved';
  };
  // Shared copy wins for a named deal once the advisor is signed in.
  // A failed read (offline) leaves the local draft in place.
  useEffect(()=>{
    if(preview){setSyncReady(true);return;}
    if(!user){setSyncReady(false);return;}
    let cancelled=false;
    const draft=stateRef.current;
    const name=draft.dealName?.trim();
    const advisor=draft.advisorName?.trim();
    if(!name||!advisor){setSyncReady(true);return;}
    (async()=>{
      try{
        const snap=await firebase.firestore().collection('deals').doc(dealSlug(name)).get();
        if(cancelled) return;
        const data=snap.exists?(snap.data()||{}):null;
        const decision=decideDealSync({
          fetchError:false,
          hasSharedDoc:!!snap.exists,
          baseSavedAt:draft._baseSavedAt??null,
          sharedSavedAt:data?data._savedAt:null,
          localDirty:false,
        });
        if(decision.action==='adopt'&&data) applyShared(data);
      }catch{
        /* offline — keep the local draft */
      }finally{
        if(!cancelled) setSyncReady(true);
      }
    })();
    return()=>{cancelled=true;};
  },[user]);
  // Live updates for the open deal. Resubscribe when the name changes.
  useEffect(()=>{
    if(preview) return;
    if(!user||!syncReady) return;
    const name=state.dealName?.trim();
    if(!name) return;
    const unsub=firebase.firestore().collection('deals').doc(dealSlug(name)).onSnapshot(snap=>{
      if(!snap.exists) return;
      const data=snap.data()||{};
      const pending=!!(snap.metadata&&snap.metadata.hasPendingWrites);
      const fromThisBrowser=!!(data._writeId&&ourWriteIdsRef.current.has(data._writeId));
      const own=fromThisBrowser||isOwnWrite({
        hasPendingWrites:pending,
        writeId:data._writeId,
        pendingWriteId:writeIdRef.current,
        savedBy:data._savedBy,
        currentUser:userRef.current?.email||'',
        sharedSavedAt:data._savedAt,
        baseSavedAt:baseSavedAtRef.current,
      });
      if(own&&!pending&&fromThisBrowser){
        if(data._writeId===writeIdRef.current) writeIdRef.current=null;
        const savedAt=toSavedAtMillis(data._savedAt);
        if(savedAt!=null) rememberBase(savedAt);
        return;
      }
      const decision=decideDealSync({
        hasSharedDoc:true,
        baseSavedAt:baseSavedAtRef.current,
        sharedSavedAt:data._savedAt,
        localDirty:!!saveTimer.current||dirtyRef.current,
        hasPendingWrites:pending,
        ownWrite:own,
      });
      if(decision.action==='adopt'){
        applyShared(data);
        flashUpdated(savedByLabel(data));
      }else if(decision.action==='conflict'){
        showConflict(data);
      }
    },()=>{/* offline — keep local */});
    return()=>unsub();
  },[user,syncReady,state.dealName]);
  // Autosave only after the startup read, and only when this draft is not the shared version.
  useEffect(()=>{
    if(preview) return;
    if(!syncReady||!user) return;
    if(state===cleanStateRef.current) return;
    if(conflictRef.current) return;
    if(!state.dealName?.trim()||!state.advisorName?.trim()) return;
    editGenRef.current+=1;
    const gen=editGenRef.current;
    if(saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current=setTimeout(async()=>{
      saveTimer.current=null;
      if(conflictRef.current) return;
      if(gen!==editGenRef.current) return;
      setSaveStatus('saving');
      try{
        const result=await commitDeal({force:false,gen});
        if(result==='conflict'||result==='stale'||result==='skipped'){
          setSaveStatus(s=>s==='saving'?'idle':s);
        }
      }catch{
        setSaveStatus('error');
      }
    },2500);
    return()=>{
      if(saveTimer.current){clearTimeout(saveTimer.current);saveTimer.current=null;}
    };
  },[state,syncReady,user]);
  const save=async()=>{
    if(!state.dealName?.trim()){alert('Please enter a Deal Name before saving.');return;}
    if(!state.advisorName?.trim()){alert('Please enter an Advisor Name before saving.');return;}
    if(saveTimer.current){clearTimeout(saveTimer.current);saveTimer.current=null;}
    setSaveStatus('saving');
    try{
      const result=await commitDeal({force:false,gen:editGenRef.current});
      if(result==='conflict'||result==='stale'||result==='skipped'){
        setSaveStatus(s=>s==='saving'?'idle':s);
      }
    }catch(e){
      setSaveStatus('error');
      alert(`Cloud sync failed: ${e.message}`);
    }
  };
  const loadLatest=()=>{
    const data=conflictRef.current&&conflictRef.current.data;
    if(!data) return;
    applyShared(data);
    flashUpdated(savedByLabel(data));
  };
  const keepMine=async()=>{
    if(!window.confirm('Overwrite the newer shared version with your copy? This replaces the other version of this deal.')) return;
    if(saveTimer.current){clearTimeout(saveTimer.current);saveTimer.current=null;}
    setSaveStatus('saving');
    try{
      await commitDeal({force:true});
    }catch(e){
      setSaveStatus('error');
      alert(`Cloud sync failed: ${e.message}`);
    }
  };
  const load=data=>{
    applyShared(data);
    setShowLoad(false);
    setTab('dashboard');
  };
  const newDeal=()=>{
    if(window.confirm('Start a new deal? Unsaved data will be lost.')){
      clearDraft();
      const next=initState();
      baseSavedAtRef.current=null;
      cleanStateRef.current=next;
      inflightRef.current=null;
      writeIdRef.current=null;
      editGenRef.current+=1;
      conflictRef.current=null;
      if(saveTimer.current){clearTimeout(saveTimer.current);saveTimer.current=null;}
      setConflict(null);
      setState(next);
    }
  };
  const exportDeal=()=>{
    const blob=new Blob([JSON.stringify(dealForExport(state),null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;
    a.download=`${(state.dealName||'deal').replace(/[^a-z0-9]/gi,'-')}-${new Date().toISOString().slice(0,10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };
  const importDeal=()=>{
    const input=document.createElement('input');
    input.type='file'; input.accept='.json';
    input.onchange=e=>{
      const file=e.target.files[0]; if(!file) return;
      const reader=new FileReader();
      reader.onload=ev=>{
        try{
          let data=JSON.parse(ev.target.result);
          const next=hydrateDeal(data);
          baseSavedAtRef.current=null;
          cleanStateRef.current=null;
          inflightRef.current=null;
          editGenRef.current+=1;
          conflictRef.current=null;
          setConflict(null);
          setState(next);
          setTab('dashboard');
        }
        catch{alert('Invalid deal file — could not import.');}
      };
      reader.readAsText(file);
    };
    input.click();
  };
  const extractFromPDF=async(file,prompt)=>{
    // Send file as multipart — server extracts text with pdf-parse, sends text to Claude
    // Avoids base64 encoding which bloats token count past Claude's 200K context limit
    const auth=sessionStorage.getItem('pacq_auth');
    const form=new FormData();
    form.append('file',file);
    form.append('prompt',prompt);
    const headers={};
    if(auth) headers['Authorization']=`Basic ${auth}`;
    const resp=await fetch('/api/extract/pdf',{method:'POST',headers,body:form});
    if(!resp.ok){const e=await resp.json().catch(()=>({}));throw new Error(e.error||`Server error ${resp.status}`);}
    const json=await resp.json();
    return JSON.parse(json.result);
  };
  const importTaxReturn=yi=>{
    const input=document.createElement('input');
    input.type='file';input.accept='.pdf';
    input.onchange=async e=>{
      const file=e.target.files[0];if(!file)return;
      setExtracting(true);
      try{const data=await extractFromPDF(file,COMBINED_PROMPT);setReviewData({type:'combined',yearIndex:yi,income:data.income,balance:data.balance});}
      catch(err){alert('Extraction failed: '+err.message);}
      finally{setExtracting(false);}
    };
    input.click();
  };
  const importIndustryReport=()=>{
    const input=document.createElement('input');
    input.type='file';input.accept='.pdf';
    input.onchange=async e=>{
      const file=e.target.files[0];if(!file)return;
      setExtracting('industry');
      try{
        const data=await extractFromPDF(file,INDUSTRY_PROMPT);
        if(!industryBenchmarks.industryExtractionIsUseful(data)){
          alert(industryBenchmarks.INDUSTRY_EXTRACT_FAILED);
          return;
        }
        setReviewData({type:'industry',data});
      }
      catch(err){alert('Extraction failed: '+err.message);}
      finally{setExtracting(false);}
    };
    input.click();
  };
  const importBalanceSheet=yi=>{
    const input=document.createElement('input');
    input.type='file';input.accept='.pdf';
    input.onchange=async e=>{
      const file=e.target.files[0];if(!file)return;
      setExtracting(true);
      try{const data=await extractFromPDF(file,BS_PROMPT);setReviewData({type:'balance',yearIndex:yi,data});}
      catch(err){alert('Extraction failed: '+err.message);}
      finally{setExtracting(false);}
    };
    input.click();
  };
  const applyReview=confirmed=>{
    if(reviewData.type==='combined'){
      setState(prev=>{
        const {state:next,targetIdx}=applyImportedIncome(prev,confirmed.income,reviewData.yearIndex,{blankYear,blankBs});
        const newBS=[...(next.bs||[])];
        while(newBS.length<next.years.length) newBS.push(blankBs());
        newBS[targetIdx]={...(newBS[targetIdx]||blankBs()),...Object.fromEntries(Object.entries(confirmed.balance).filter(([,v])=>v!==null&&v!==''))};
        return {...next,bs:newBS};
      });
    } else if(reviewData.type==='income'){
      setState(prev=>applyImportedIncome(prev,confirmed,reviewData.yearIndex,{blankYear,blankBs}).state);
    } else if(reviewData.type==='industry'){
      setState(prev=>({...prev,ind:{...prev.ind,...Object.fromEntries(Object.entries(confirmed).filter(([,v])=>v!==null&&v!==''))}}));
    } else {
      setState(prev=>{const newBS=[...prev.bs];newBS[reviewData.yearIndex]={...newBS[reviewData.yearIndex],...Object.fromEntries(Object.entries(confirmed).filter(([,v])=>v!==null&&v!==''))};return {...prev,bs:newBS};});
    }
    setReviewData(null);
  };
  if(authLoading) return (
    <div style={{display:'flex',height:'100vh',alignItems:'center',justifyContent:'center',background:'transparent'}}>
      <div style={{color:'#C4592F',fontSize:13}}>Loading…</div>
    </div>
  );
  if(!user) return <SignInScreen denied={authDenied}/>;
  return (
    <div className="az-shell" style={{display:'flex',height:'100vh',background:'transparent',overflow:'hidden'}}>
      {/* Sidebar */}
      <div className="no-print" style={{width:220,flexShrink:0,display:'flex',flexDirection:'column',background:'#ffffff',borderRight:'1px solid #e6dfd6',overflowY:'auto'}}>
        <div style={{padding:'16px 16px 12px',borderBottom:'1px solid #e6dfd6'}}>
          <div style={{fontSize:13,fontWeight:700,color:'#C4592F',letterSpacing:'.03em'}}>QSI™ Market Price Analyzer</div>
          <div style={{fontSize:11,color:'#44403c'}}>SBA Acquisition Tool</div>
        </div>
        <div style={{padding:'16px',borderBottom:'1px solid #e6dfd6'}}>
          <div className="mb-2">
            <span className="lbl">Deal Name</span>
            <input className="input-field" value={state.dealName} onChange={e=>setState({...state,dealName:e.target.value})} placeholder="Enter deal name..."/>
          </div>
          <div>
            <span className="lbl">Advisor</span>
            <input className="input-field" value={state.advisorName} onChange={e=>setState({...state,advisorName:e.target.value})} placeholder="Advisor name..."/>
          </div>
        </div>
        <div style={{padding:'12px 16px',borderBottom:'1px solid #e6dfd6'}}>
          {[['+ New Deal',newDeal,'#f4efe9','#1c1917'],['Save Deal',save,'#C4592F','#ffffff'],['Load Deal',()=>setShowLoad(true),'#f4efe9','#1c1917']].map(([l,fn,bg,c])=>(
            <button key={l} onClick={fn} style={{display:'block',width:'100%',marginBottom:4,fontSize:12,background:bg,color:c,border:'none',borderRadius:5,padding:'7px 8px',cursor:'pointer',textAlign:'center'}}
              onMouseEnter={e=>{e.target.style.filter='brightness(1.2)';}} onMouseLeave={e=>{e.target.style.filter='';}}>{l}</button>
          ))}
          {saveStatus!=='idle'&&(
            <div style={{fontSize:10,textAlign:'center',padding:'var(--space-2) var(--space-3)',marginTop:'var(--space-1)',borderRadius:4,lineHeight:1.4,
              background:saveStatus==='error'?'#fef2f2':saveStatus==='saving'?'rgba(255,255,255,0.94)':'rgba(196,89,47,0.12)',
              color:saveStatus==='error'?'#dc2626':saveStatus==='saving'?'#57534e':'#C4592F'}}>
              {saveStatus==='saving'?'Saving...':saveStatus==='saved'?'✓ Saved':saveStatus==='updated'?`Updated from ${statusNote}`:'⚠ Save failed'}
            </div>
          )}
          <div style={{borderTop:'1px solid #e6dfd6',marginTop:4,paddingTop:6}}>
            {[['↓ Export Deal',exportDeal,'#fff7f3','#9A4022'],['↑ Import Deal',importDeal,'#fff7f3','#9A4022']].map(([l,fn,bg,c])=>(
              <button key={l} onClick={fn} style={{display:'block',width:'100%',marginBottom:4,fontSize:12,background:bg,color:c,border:'1px solid #e8cfc3',borderRadius:5,padding:'7px 8px',cursor:'pointer',textAlign:'center'}}
                onMouseEnter={e=>{e.target.style.filter='brightness(1.2)';}} onMouseLeave={e=>{e.target.style.filter='';}}>{l}</button>
            ))}
          </div>
        </div>
        <nav style={{flex:1,padding:'6px 0'}}>
          {TABS.map(t=>(
            <button key={t.id} onClick={()=>setTab(t.id)}
              className={`sidebar-btn w-full text-left`}
              style={{display:'flex',alignItems:'center',gap:8,padding:'10px 16px',fontSize:13,background:tab===t.id?'rgba(196,89,47,0.10)':'transparent',borderLeft:tab===t.id?'3px solid #C4592F':'3px solid transparent',color:tab===t.id?'#C4592F':'#57534e',cursor:'pointer',border:'none',outline:'none',width:'100%',borderRadius:0}}>
              <span>{t.icon}</span><span style={{minWidth:0}}>{t.label}</span>{t.badge?<span className="az-nav-badge">{t.badge}</span>:null}
            </button>
          ))}
        </nav>
        <div style={{padding:'12px 16px',borderTop:'1px solid #e6dfd6'}}>
          {user?.portalUser ? (
            <div style={{fontSize:11,textAlign:'center',color:'#57534e',padding:'var(--space-2) var(--space-3)',lineHeight:1.45,overflowWrap:'anywhere',minWidth:0}}>
              Signed in as {user.email}
            </div>
          ) : (
            <button onClick={()=>firebase.auth().signOut()}
              style={{display:'block',width:'100%',marginBottom:4,fontSize:10,background:'rgba(255,255,255,0.94)',color:'#57534e',border:'none',borderRadius:5,padding:'6px 8px',cursor:'pointer',textAlign:'center'}}
              onMouseEnter={e=>{e.target.style.filter='brightness(1.2)';}} onMouseLeave={e=>{e.target.style.filter='';}}>
              Sign Out ({user?.email})
            </button>
          )}
        </div>
        <div style={{padding:'8px 16px 12px',fontSize:10,color:'#44403c'}}>v1.0 — QSI™ Market Price Analyzer</div>
      </div>
      {/* Content */}
      <div className="az-main" style={{flex:1,display:'flex',flexDirection:'column',overflow:'hidden'}}>
      <div className="az-scroll" style={{flex:1,overflowY:'auto'}}>
        {conflict&&(
          <div className="deal-sync-banner no-print" role="status">
            <p className="deal-sync-banner-text">
              A newer version of this deal was saved by {conflict.savedByName} at {formatSavedAt(conflict.savedAt)}.
            </p>
            <div className="deal-sync-banner-actions">
              <button type="button" className="deal-sync-btn deal-sync-btn-primary" onClick={loadLatest}>Load latest</button>
              <button type="button" className="deal-sync-btn" onClick={keepMine}>Keep my version and overwrite</button>
            </div>
          </div>
        )}
        {tab==='input'&&<T1 state={state} set={setState} primeRate={primeRate} importTaxReturn={importTaxReturn}/>}
        {tab==='dashboard'&&<T2 state={state} set={setState}/>}
        {tab==='sde'&&<T3 state={state}/>}
        {tab==='ratios'&&<TRatios state={state}/>}
        {tab==='sources'&&<T4 state={state} set={setState}/>}
        {tab==='dscr'&&<T5 state={state} set={setState} primeRate={primeRate}/>}
        {tab==='seller'&&<TSeller state={state} set={setState}/>}
        {tab==='projections'&&<ProjectionsTab state={state} set={setState} onSave={save}/>}
        {tab==='roi'&&<TBuyerROI state={state} set={setState}/>}
        {tab==='balance'&&<T6 state={state} set={setState} importBalanceSheet={importBalanceSheet}/>}
        {tab==='industry'&&<TIndustry state={state} set={setState} importIndustryReport={importIndustryReport}/>}
        {tab==='proceeds'&&<T7 state={state} set={setState}/>}
        {tab==='nlb'&&<T8 state={state} set={setState}/>}
        {tab==='narrative'&&<TNarrative state={state} narrative={narrative} setNarrative={setNarrative} narrativeStatus={narrativeStatus} setNarrativeStatus={setNarrativeStatus}/>}
        {tab==='report'&&<T9 state={state} narrative={narrative} narrativeStatus={narrativeStatus}/>}
      </div>
      </div>
      {showLoad&&<LoadModal onClose={()=>setShowLoad(false)} onLoad={load} user={user} previewDeals={preview?.deals || null}/>}
      {extracting&&(
        <div style={{position:'fixed',inset:0,background:'rgba(48, 32, 22, 0.4)',display:'flex',alignItems:'center',justifyContent:'center',zIndex:2000}}>
          <div style={{background:'rgba(255,255,255,0.92)',border:'1px solid #e6dfd6',borderRadius:10,padding:32,textAlign:'center'}}>
            <div style={{color:'#C4592F',fontSize:14,marginBottom:8}}>Extracting data from PDF…</div>
            <div style={{color:'#44403c',fontSize:11}}>{extracting==='industry'?'Reading the industry report. Image-only files can take up to a minute.':'Claude is reading your tax return. This takes 10–20 seconds.'}</div>
          </div>
        </div>
      )}
      {reviewData&&<ReviewModal reviewData={reviewData} onApply={applyReview} onCancel={()=>setReviewData(null)}/>}
    </div>
  );
}

export default function AnalyzerApp() {
  return (
    <div id="analyzer-root" style={{minHeight:'100%',display:'flex',flexDirection:'column'}}>
      <App />
    </div>
  );
}
