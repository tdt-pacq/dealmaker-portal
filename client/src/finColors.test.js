import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIN_INK, FIN_POS, FIN_NEG,
  finMoneyColor, finPctColor, finFormattedColor, parseFinNumber,
} from './finColors.js';

test('positive calculated dollars are green and negatives are red', () => {
  assert.equal(finMoneyColor(335846), FIN_POS);
  assert.equal(finMoneyColor(83331), FIN_POS);
  assert.equal(finMoneyColor(-149654), FIN_NEG);
  assert.equal(finMoneyColor(-586381), FIN_NEG);
  assert.equal(finMoneyColor(0), FIN_INK);
});

test('deductions stay red unless they are zero', () => {
  assert.equal(finMoneyColor(12000, { deduction: true }), FIN_NEG);
  assert.equal(finMoneyColor(0, { deduction: true }), FIN_INK);
});

test('negative percentages are red and non-negative percentages stay ink', () => {
  assert.equal(finPctColor(-15), FIN_NEG);
  assert.equal(finPctColor(-1.6), FIN_NEG);
  assert.equal(finPctColor(8.6), FIN_INK);
  assert.equal(finPctColor(0), FIN_INK);
  assert.equal(finPctColor(41.4), FIN_INK);
});

test('formatted report cells follow the same money and percent rules', () => {
  assert.equal(parseFinNumber('-$149,654'), -149654);
  assert.equal(parseFinNumber('-15.0%'), -15);
  assert.equal(finFormattedColor('$83,331'), FIN_POS);
  assert.equal(finFormattedColor('-$586,381'), FIN_NEG);
  assert.equal(finFormattedColor('-72.3%'), FIN_NEG);
  assert.equal(finFormattedColor('8.6%'), FIN_INK);
  assert.equal(finFormattedColor('$0'), FIN_INK);
  assert.equal(finFormattedColor('$997,693', { calculated: false }), FIN_INK);
  assert.equal(finFormattedColor('3.5×', { money: false }), FIN_INK);
  assert.equal(finFormattedColor('1.25'), FIN_INK);
  assert.equal(finFormattedColor('-0.40'), FIN_NEG);
});
