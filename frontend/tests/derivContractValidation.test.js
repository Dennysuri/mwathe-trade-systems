import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readAvailableContractTypes,
  validateContractAvailability,
  validateProposalQuote,
  evaluatePayoutAdjustedEvidence
} from '../src/services/derivContractValidation.js';

test('contract availability is read from the exact symbol response and deduplicated', () => {
  const response = { contracts_for: { available: [
    { contract_type: 'DIGITOVER' }, { contract_type: 'DIGITDIFF' },
    { contract_type: 'DIGITOVER' }, { display_name: 'not a contract type' }
  ] } };
  assert.deepEqual(readAvailableContractTypes(response), ['DIGITOVER', 'DIGITDIFF']);
  assert.equal(validateContractAvailability({ response, symbol: 'R_10', contractType: 'DIGITOVER' }).valid, true);
  const unavailable = validateContractAvailability({ response, symbol: 'R_10', contractType: 'VANILLALONGCALL' });
  assert.equal(unavailable.valid, false);
  assert.equal(unavailable.reason, 'CONTRACT_NOT_AVAILABLE_FOR_SYMBOL');
});

test('missing symbol, missing contract type and broker errors fail closed', () => {
  assert.equal(validateContractAvailability({ response: {}, contractType: 'CALL' }).reason, 'MISSING_UNDERLYING_SYMBOL');
  assert.equal(validateContractAvailability({ response: {}, symbol: 'R_10' }).reason, 'MISSING_CONTRACT_TYPE');
  assert.equal(validateContractAvailability({ response: { error: { message: 'Denied' } }, symbol: 'R_10', contractType: 'CALL' }).reason, 'CONTRACTS_FOR_ERROR');
});

test('proposal validation requires a fresh quote with a real proposal ID and positive payout edge', () => {
  const proposal = {
    id: 'proposal-123', ask_price: 1, payout: 1.9,
    echo_req: { underlying_symbol: 'R_10', contract_type: 'DIGITOVER' }
  };
  const result = validateProposalQuote(proposal, {
    receivedAt: 10000, now: 11000, maxAgeMs: 5000,
    expectedSymbol: 'R_10', expectedContractType: 'DIGITOVER'
  });
  assert.equal(result.valid, true);
  assert.equal(result.breakEvenProbability, 1 / 1.9);
  assert.equal(validateProposalQuote(proposal, { receivedAt: 1000, now: 7000 }).reason, 'STALE_PROPOSAL');
  assert.equal(validateProposalQuote(proposal, { receivedAt: 10000, now: 11000, expectedSymbol: 'R_100' }).reason, 'PROPOSAL_SYMBOL_MISMATCH');
  assert.equal(validateProposalQuote({ id:'p', ask_price:1, payout:2 }, { receivedAt:10000, now:11000, expectedSymbol:'R_10' }).reason, 'PROPOSAL_SYMBOL_UNVERIFIED');
  const wrapped = validateProposalQuote({ proposal: { id:'p2', ask_price:1, payout:2 }, echo_req: { underlying_symbol:'R_10', contract_type:'DIGITOVER' } }, { receivedAt:10000, now:11000, expectedSymbol:'R_10', expectedContractType:'DIGITOVER' });
  assert.equal(wrapped.valid, true);
});

test('proposal errors, absent IDs and invalid payout fail closed', () => {
  assert.equal(validateProposalQuote({ error: { message: 'Rejected' } }).reason, 'PROPOSAL_ERROR');
  assert.equal(validateProposalQuote({ ask_price: 1, payout: 2 }).reason, 'MISSING_PROPOSAL_ID');
  assert.equal(validateProposalQuote({ id: 'x', ask_price: 2, payout: 1 }).reason, 'INVALID_PAYOUT_OR_ASK');
});

test('payout edge cannot authorize heuristic scores or uncalibrated point estimates', () => {
  const result = evaluatePayoutAdjustedEvidence({
    probabilityLowerBound: 0.99, calibrated: false, sampleSize: 1000,
    askPrice: 1, payout: 1.9
  });
  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'PROBABILITY_NOT_CALIBRATED');
});

test('payout edge requires sample sufficiency and conservative positive expectancy', () => {
  const insufficient = evaluatePayoutAdjustedEvidence({
    probabilityLowerBound: 0.9, calibrated: true, sampleSize: 99,
    askPrice: 1, payout: 1.9
  });
  assert.equal(insufficient.reason, 'INSUFFICIENT_VALIDATED_SAMPLE');
  const negative = evaluatePayoutAdjustedEvidence({
    probabilityLowerBound: 0.5, calibrated: true, sampleSize: 500,
    askPrice: 1, payout: 1.9
  });
  assert.equal(negative.eligible, false);
  const positive = evaluatePayoutAdjustedEvidence({
    probabilityLowerBound: 0.9, calibrated: true, sampleSize: 500,
    askPrice: 1, payout: 1.9
  });
  assert.equal(positive.eligible, true);
  assert.ok(positive.expectedProfitAtLowerBound > 0);
});
