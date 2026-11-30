import test from 'node:test';
import assert from 'node:assert/strict';
import { CURATED_AIRLINES } from './airlines';
import { CURATED_AIRPORTS } from './airports';
import { searchAirlines, searchAirports } from './catalogSync';

test('CURATED_AIRLINES exhaustively covers major & LCC airlines across all continents while preserving 9 India active carriers', () => {
  const indiaActive = Object.values(CURATED_AIRLINES).filter(
    (a) => a.country === 'IN' && a.active && !a.isCatalogOnly
  );
  assert.equal(indiaActive.length, 9);

  const totalAirlines = Object.keys(CURATED_AIRLINES).length;
  assert.ok(totalAirlines >= 150, `Expected >= 150 curated airlines, got ${totalAirlines}`);

  // Verify global major & LCC representation across regions
  const expectedCodes = [
    '6E', 'AI', 'IX', 'QP', 'SG', // India
    'FR', 'U2', 'W6', 'VY', 'LH', 'BA', 'AF', 'KL', 'TK', 'PC', // Europe
    'DL', 'UA', 'AA', 'WN', 'B6', 'NK', 'F9', 'AC', 'WS', 'Y4', 'VB', // North America
    'LA', 'G3', 'AD', 'AR', 'AV', 'CM', // Latin America
    'EK', 'EY', 'FZ', 'QR', 'SV', 'XY', 'F3', // Middle East
    'SQ', 'TR', 'AK', 'FD', 'VJ', '5J', 'NH', 'JL', 'MM', 'KE', '7C', 'CA', '9C', // Asia
    'ET', 'KQ', 'MS', 'AT', 'SA', 'FA', // Africa
    'QF', 'JQ', 'VA', 'NZ' // Oceania
  ];
  for (const code of expectedCodes) {
    assert.ok(CURATED_AIRLINES[code], `Missing curated airline ${code}`);
    assert.match(CURATED_AIRLINES[code].code, /^[A-Z0-9]{2}$/);
  }
});

test('CURATED_AIRPORTS exhaustively covers Indian and global commercial airports', () => {
  const totalAirports = Object.keys(CURATED_AIRPORTS).length;
  assert.ok(totalAirports >= 250, `Expected >= 250 curated airports, got ${totalAirports}`);

  const indianAirports = Object.values(CURATED_AIRPORTS).filter((a) => a.country === 'IN');
  assert.ok(indianAirports.length >= 90, `Expected >= 90 Indian airports, got ${indianAirports.length}`);

  for (const ap of Object.values(CURATED_AIRPORTS)) {
    assert.match(ap.code, /^[A-Z]{3}$/);
    assert.ok(Number.isFinite(ap.lat) && Math.abs(ap.lat) <= 90, `Invalid lat for ${ap.code}`);
    assert.ok(Number.isFinite(ap.lng) && Math.abs(ap.lng) <= 180, `Invalid lng for ${ap.code}`);
  }
});

test('searchAirlines and searchAirports support country, LCC, and city alias queries', () => {
  const ryanair = searchAirlines('Ryanair', CURATED_AIRLINES);
  assert.equal(ryanair[0]?.code, 'FR');

  const lccResults = searchAirlines('LCC', CURATED_AIRLINES, 50);
  assert.ok(lccResults.length >= 20);

  const blrAlias = searchAirports('Bangalore', CURATED_AIRPORTS);
  assert.equal(blrAlias[0]?.code, 'BLR');
});
