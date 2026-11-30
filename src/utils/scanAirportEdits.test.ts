import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlightRecord, ScannedCandidate } from '../types';
import { CURATED_AIRPORTS } from '../data/airports';
import {
  applyAirportEdit,
  applySavedAirportCorrections,
  rememberAirportCorrections,
  resolveAirportInput
} from './scanAirportEdits';

function cand(cid: string, flightNo: string, from: string, to: string, extra: Partial<ScannedCandidate> = {}): ScannedCandidate {
  return {
    cid,
    source: 'Gmail',
    airline: flightNo.slice(0, 2),
    flightNo,
    from,
    to,
    routeMissing: false,
    date: '2026-01-01',
    depTime: '09:45',
    arrTime: '12:50',
    pnr: 'QX4TRB',
    seat: '',
    cabin: 'Economy',
    status: 'past',
    isCancelled: false,
    isDuplicate: false,
    evidence: 'text',
    selected: false,
    ...extra
  };
}

const ctx = { airports: CURATED_AIRPORTS, existingFlights: [] as FlightRecord[] };
const routes = (list: ScannedCandidate[]) => list.map((c) => `${c.cid}:${c.from}-${c.to}`);

test('resolveAirportInput accepts codes, autocomplete values and city names', () => {
  assert.equal(resolveAirportInput('ala', CURATED_AIRPORTS), 'ALA');
  assert.equal(resolveAirportInput(' ALA — Almaty Intl (KZ) ', CURATED_AIRPORTS), 'ALA');
  assert.equal(resolveAirportInput('Almaty', CURATED_AIRPORTS), 'ALA');
  assert.equal(resolveAirportInput('Aktau', CURATED_AIRPORTS), 'SCO');
  assert.equal(resolveAirportInput('QQZ', CURATED_AIRPORTS), 'QQZ'); // typed code kept even if unknown
  assert.equal(resolveAirportInput('', CURATED_AIRPORTS), '');
  assert.equal(resolveAirportInput('zzzzzzzz', CURATED_AIRPORTS), '');
});

test('bulk "set route" changes only the selected flights and makes them ready to import', () => {
  const list = [
    cand('a', 'KC 858', 'SCO', 'AKX', { reviewReasons: ['unusual_route', 'year_inferred'] }),
    cand('b', 'KC 859', 'ALA', 'AKX', { reviewReasons: ['unusual_route'] }),
    cand('c', '6E 201', 'BLR', 'DEL')
  ];
  const out = applyAirportEdit(list, new Set(['a', 'b']), { kind: 'set', to: 'ALA' }, ctx);
  assert.equal(out.changed, 1); // b would become ALA-ALA
  assert.equal(out.sameAirport, 1);
  assert.deepEqual(routes(out.candidates), ['a:SCO-ALA', 'b:ALA-AKX', 'c:BLR-DEL']);
  const a = out.candidates[0];
  assert.deepEqual(a.originalRoute, { from: 'SCO', to: 'AKX' });
  assert.deepEqual(a.reviewReasons, ['year_inferred'], 'route flag cleared, unrelated flag kept');
  assert.equal(a.selected, false, 'bulk edits keep the user\'s ticks');
  assert.equal(out.candidates[2], list[2], 'untargeted flight untouched');
});

test('fixing one flight inline ticks it for import; bulk replace keeps unticked rows unticked', () => {
  const list = [
    cand('a', 'KC 858', 'SCO', 'AKX', { reviewReasons: ['unusual_route'] }),
    cand('b', 'KC 859', 'AKX', 'SCO', { selected: false }),
    cand('c', 'KC 860', 'AKX', 'NQZ', { selected: true })
  ];
  const inline = applyAirportEdit(list, new Set(['a']), { kind: 'set', to: 'ALA' }, ctx, { selectEdited: true });
  assert.equal(inline.candidates[0].selected, true);
  const replaced = applyAirportEdit(list, null, { kind: 'replace', find: 'AKX', replaceWith: 'ALA' }, ctx);
  assert.deepEqual(
    replaced.candidates.map((c) => c.selected),
    [false, false, true]
  );
});

test('bulk "set route" with both codes, and an empty box keeps the existing code', () => {
  const list = [cand('a', 'KC 858', 'SCO', 'ALA'), cand('b', 'KC 860', 'NQZ', 'ALA')];
  const out = applyAirportEdit(list, new Set(['a', 'b']), { kind: 'set', from: 'TSE' }, ctx);
  assert.deepEqual(routes(out.candidates), ['a:TSE-ALA', 'b:TSE-ALA']);
  const both = applyAirportEdit(list, new Set(['b']), { kind: 'set', from: 'ALA', to: 'NQZ' }, ctx);
  assert.deepEqual(routes(both.candidates), ['a:SCO-ALA', 'b:ALA-NQZ']);
});

test('swap direction fixes return legs read backwards', () => {
  const list = [cand('a', 'KC 858', 'ALA', 'SCO'), cand('b', 'KC 859', 'SCO', 'ALA')];
  const out = applyAirportEdit(list, new Set(['a']), { kind: 'swap' }, ctx);
  assert.deepEqual(routes(out.candidates), ['a:SCO-ALA', 'b:SCO-ALA']);
});

test('replace a wrong code in every listed flight, origin or destination', () => {
  const list = [
    cand('a', 'KC 858', 'SCO', 'AKX'),
    cand('b', 'KC 859', 'AKX', 'SCO'),
    cand('c', '6E 201', 'BLR', 'DEL'),
    cand('d', 'KC 861', 'ALA', 'AKX')
  ];
  const out = applyAirportEdit(list, null, { kind: 'replace', find: 'AKX', replaceWith: 'ALA' }, ctx);
  assert.equal(out.changed, 2);
  assert.equal(out.sameAirport, 1); // d would become ALA-ALA
  assert.deepEqual(routes(out.candidates), ['a:SCO-ALA', 'b:ALA-SCO', 'c:BLR-DEL', 'd:ALA-AKX']);
});

test('a fixed route that is already in the log is marked "Already Logged", not re-imported', () => {
  const logged: FlightRecord = {
    id: 'f1',
    date: '2026-01-01',
    airline: 'KC',
    flightNo: 'KC 858',
    from: 'SCO',
    to: 'ALA',
    depTime: '09:45',
    arrTime: '12:50',
    pnr: 'QX4TRB',
    seat: '',
    cabin: 'Economy',
    aircraft: '',
    operatingAirline: '',
    status: 'past',
    source: 'scan'
  };
  const list = [cand('a', 'KC 858', 'SCO', 'AKX', { reviewReasons: ['unusual_route'] })];
  const out = applyAirportEdit(list, new Set(['a']), { kind: 'set', to: 'ALA' }, { ...ctx, existingFlights: [logged] });
  assert.equal(out.nowDuplicate, 1);
  assert.equal(out.candidates[0].isDuplicate, true);
  assert.equal(out.candidates[0].selected, false);
});

test('codes missing from the airport catalog are accepted but flagged for review', () => {
  const list = [cand('a', 'KC 858', 'SCO', 'AKX')];
  const out = applyAirportEdit(list, null, { kind: 'set', to: 'QQZ' }, ctx);
  assert.deepEqual(out.unknownCodes, ['QQZ']);
  assert.deepEqual(out.candidates[0].reviewReasons, ['airport_not_in_catalog']);
  assert.throws(() => applyAirportEdit(list, null, { kind: 'set', to: 'Q1' }, ctx));
});

test('cancelled flights keep their selection when their route is fixed', () => {
  const list = [cand('a', 'KC 858', 'SCO', 'AKX', { isCancelled: true, selected: false })];
  const out = applyAirportEdit(list, null, { kind: 'set', to: 'ALA' }, ctx, { selectEdited: true });
  assert.equal(out.candidates[0].to, 'ALA');
  assert.equal(out.candidates[0].selected, false);
});

test('editing back to the email route clears the "edited" marker', () => {
  const list = [cand('a', 'KC 858', 'SCO', 'AKX')];
  const once = applyAirportEdit(list, null, { kind: 'set', to: 'ALA' }, ctx).candidates;
  const twice = applyAirportEdit(once, null, { kind: 'set', to: 'NQZ' }, ctx).candidates;
  assert.deepEqual(twice[0].originalRoute, { from: 'SCO', to: 'AKX' }, 'original kept across edits');
  const back = applyAirportEdit(twice, null, { kind: 'set', to: 'AKX' }, ctx).candidates;
  assert.equal(back[0].originalRoute, undefined);
});

test('an imported fix is re-applied on the next scan of the same email', () => {
  const edited = applyAirportEdit(
    [cand('a', 'KC 858', 'SCO', 'AKX', { reviewReasons: ['unusual_route'] })],
    null,
    { kind: 'set', to: 'ALA' },
    ctx
  ).candidates;
  const store = rememberAirportCorrections({}, edited);
  assert.equal(Object.keys(store).length, 1);

  // Re-scan before import was finished: the fix applies and the flight is ready
  const rescanned = [cand('z', 'KC858', 'SCO', 'AKX', { reviewReasons: ['unusual_route'] }), cand('y', '6E 201', 'BLR', 'DEL')];
  const fixed = applySavedAirportCorrections(rescanned, store, ctx);
  assert.deepEqual(routes(fixed), ['z:SCO-ALA', 'y:BLR-DEL']);
  assert.equal(fixed[0].reviewReasons, undefined);
  assert.equal(fixed[0].selected, true, 'no review flags left, so it is ready to import');
  assert.equal(fixed[1], rescanned[1]);

  // After import, the re-scan recognises it as already logged instead of offering SCO-AKX again
  const logged: FlightRecord = { ...edited[0], id: 'f1', aircraft: '', operatingAirline: '', source: 'scan' };
  const afterImport = applySavedAirportCorrections(rescanned, store, { ...ctx, existingFlights: [logged] });
  assert.equal(afterImport[0].isDuplicate, true);
});
