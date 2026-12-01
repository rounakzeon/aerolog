import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyDuplicateOrScheduleChange,
  inferNearestYearForJulianDay,
  parseEmailText,
  parseIataBcbpString,
  parseJsonLdFlights
} from './emailParser';
import { CURATED_AIRPORTS } from '../data/airports';
import { CURATED_AIRLINES } from '../data/airlines';
import { SAMPLE_EMAILS } from './sampleEmails.fixture';
import type { FlightRecord } from '../types';

test('Tier 1 JSON-LD parser extracts Schema.org FlightReservation details', () => {
  const html = `
    <html><head>
      <script type="application/ld+json">
      {
        "@context": "http://schema.org",
        "@type": "FlightReservation",
        "reservationNumber": "K9Z4LM",
        "reservationStatus": "http://schema.org/ReservationConfirmed",
        "airplaneSeat": "14A",
        "reservationFor": {
          "@type": "Flight",
          "flightNumber": "308",
          "airline": { "@type": "Airline", "iataCode": "SQ" },
          "departureAirport": { "@type": "Airport", "iataCode": "SIN" },
          "arrivalAirport": { "@type": "Airport", "iataCode": "LHR" },
          "departureTime": "2027-02-14T09:05:00+08:00",
          "arrivalTime": "2027-02-14T15:40:00+00:00"
        }
      }
      </script>
    </head><body>Confirmed</body></html>
  `;

  const parsed = parseJsonLdFlights(html, 'Gmail', [], '2026-11-30');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].airline, 'SQ');
  assert.equal(parsed[0].flightNo, 'SQ 308');
  assert.equal(parsed[0].from, 'SIN');
  assert.equal(parsed[0].to, 'LHR');
  assert.equal(parsed[0].date, '2027-02-14');
  assert.equal(parsed[0].depTime, '09:05');
  assert.equal(parsed[0].arrTime, '15:40');
  assert.equal(parsed[0].pnr, 'K9Z4LM');
  assert.equal(parsed[0].seat, '14A');
  assert.equal(parsed[0].status, 'upcoming');
  assert.equal(parsed[0].isCancelled, false);
});

test('Tier 2 IATA BCBP parser decodes boarding pass and handles Dec/Jan year rollover', () => {
  // Passenger (20 chars) + E-ticket flag (1 char) + PNR (7 chars) + FROM (3) + TO (3) + Carrier (3) + Flight# (5) + JulianDay (3) + Cabin (1) + Seat (4)
  const bcbp = 'M1DOE/JOHN            EXYZ123 BLRSIN6E 0051 005Y014A';
  const year = inferNearestYearForJulianDay(5, '2026-12-28');
  assert.equal(year, 2027);

  const parsed = parseIataBcbpString(bcbp, 'PDF Pass', [], '2026-12-28');
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].pnr, 'XYZ123');
  assert.equal(parsed[0].from, 'BLR');
  assert.equal(parsed[0].to, 'SIN');
  assert.equal(parsed[0].airline, '6E');
  assert.equal(parsed[0].flightNo, '6E 51');
  assert.equal(parsed[0].date, '2027-01-05');
  assert.equal(parsed[0].seat, '14A');
});

test('Tier 3 parser ignores common English stopwords like "to 10", "pm 20", and "May 12"', () => {
  const noiseEmail = `
    Hello! Remember to arrive 2 hours prior. Counters close at pm 20 before departure.
    Please reply to 10 days before travel in May 12 if your plans change.
    For assistance see ALL NEW FAQ on OUR WEB APP.
  `;
  const parsed = parseEmailText(noiseEmail, 'Noise', [], CURATED_AIRPORTS, CURATED_AIRLINES, '2026-11-30');
  assert.equal(parsed.length, 0);
});

test('Tier 3 parser extracts multi-leg itineraries, sample emails, and cancelled bookings', () => {
  const multiLeg = `
    IndiGo Booking Confirmed - PNR: M9Q2PL
    Date: 15 Jan 2027
    Flight 6E 201: BLR -> DEL 06:15 - 08:55
    Flight 6E 1409: DEL -> DXB 11:20 - 13:50
    Seat 12C
  `;
  const legs = parseEmailText(multiLeg, 'IndiGo', [], CURATED_AIRPORTS, CURATED_AIRLINES, '2026-11-30');
  assert.equal(legs.length, 2);
  assert.deepEqual(
    legs.map((l) => `${l.flightNo}:${l.from}->${l.to}:${l.depTime}-${l.arrTime}`),
    ['6E 201:BLR->DEL:06:15-08:55', '6E 1409:DEL->DXB:11:20-13:50']
  );

  const cancelled = parseEmailText(
    SAMPLE_EMAILS.cancelled,
    'Sample Cancelled',
    [],
    CURATED_AIRPORTS,
    CURATED_AIRLINES,
    '2026-11-30'
  );
  assert.equal(cancelled.length, 1);
  assert.equal(cancelled[0].isCancelled, true);
  assert.equal(cancelled[0].selected, false);
});

test('Duplicate & schedule-change detector distinguishes exact duplicate vs rescheduled time', () => {
  const existing: FlightRecord[] = [
    {
      id: 'f1',
      date: '2027-02-14',
      airline: 'AI',
      flightNo: 'AI 133',
      from: 'BLR',
      to: 'CCU',
      depTime: '09:00',
      arrTime: '11:30',
      pnr: 'F27CGF',
      seat: '4A',
      cabin: 'Economy',
      status: 'upcoming'
    }
  ];

  const dup = classifyDuplicateOrScheduleChange(
    {
      cid: 'c1',
      source: 'Gmail',
      airline: 'AI',
      flightNo: 'AI 133',
      from: 'BLR',
      to: 'CCU',
      routeMissing: false,
      date: '2027-02-14',
      depTime: '09:00',
      arrTime: '11:30',
      pnr: 'F27CGF',
      seat: '4A',
      cabin: 'Economy',
      status: 'upcoming',
      isCancelled: false,
      evidence: 'text'
    },
    existing
  );
  assert.equal(dup.isDuplicate, true);
  assert.equal(dup.selected, false);

  const rescheduled = classifyDuplicateOrScheduleChange(
    {
      cid: 'c2',
      source: 'Gmail',
      airline: 'AI',
      flightNo: 'AI 133',
      from: 'BLR',
      to: 'CCU',
      routeMissing: false,
      date: '2027-02-14',
      depTime: '10:15',
      arrTime: '12:45',
      pnr: 'F27CGF',
      seat: '4A',
      cabin: 'Economy',
      status: 'upcoming',
      isCancelled: false,
      evidence: 'text'
    },
    existing
  );
  assert.equal(rescheduled.isScheduleUpdate, true);
  assert.equal(rescheduled.updateExistingId, 'f1');
  assert.equal(rescheduled.selected, true);
});

test('Parser rejects flights missing PNR or with bogus routes, and extracts parenthesized carrier codes & HTML tables cleanly', () => {
  const missingPnr = `
    IndiGo Flight 6E 201
    Date: 15 Jan 2027
    Route: BLR -> DEL 06:15 - 08:55
  `;
  assert.equal(
    parseEmailText(missingPnr, 'No PNR', [], CURATED_AIRPORTS, CURATED_AIRLINES, '2026-11-30').length,
    0
  );

  const bogusRoute = `
    PNR: M9Q2PL
    Date: 15 Jan 2027
    Flight 9I 101: JFK -> LHR 06:15 - 18:10
  `;
  assert.equal(
    parseEmailText(bogusRoute, 'Bogus Route', [], CURATED_AIRPORTS, CURATED_AIRLINES, '2026-11-30').length,
    0
  );

  const htmlTableTicket = `
    <html><body>
      <h2>Booking Confirmed</h2>
      <table>
        <tr><td>PNR:</td><td><strong>K9M4TR</strong></td></tr>
        <tr><td>Passenger:</td><td>Ms. Aditi Verma</td></tr>
        <tr><td>Date:</td><td>19 Feb 2027</td></tr>
        <tr><td>Flight:</td><td>IndiGo (6E) 7313</td></tr>
        <tr><td>Route:</td><td>CCU</td><td>-></td><td>SHL</td></tr>
        <tr><td>Time:</td><td>10:00</td><td>11:15</td></tr>
      </table>
    </body></html>
  `;
  const tableMatched = parseEmailText(
    htmlTableTicket,
    'HTML Table',
    [],
    CURATED_AIRPORTS,
    CURATED_AIRLINES,
    '2026-11-30',
    { enabled: true, keyword: 'ADITI' }
  );
  assert.equal(tableMatched.length, 1);
  assert.equal(tableMatched[0].flightNo, '6E 7313');
  assert.equal(tableMatched[0].from, 'CCU');
  assert.equal(tableMatched[0].to, 'SHL');
  assert.equal(tableMatched[0].pnr, 'K9M4TR');
  assert.equal(tableMatched[0].passengerMatchStatus, 'matched');
  assert.equal(tableMatched[0].selected, true);

  const tableMismatch = parseEmailText(
    htmlTableTicket,
    'HTML Table',
    [],
    CURATED_AIRPORTS,
    CURATED_AIRLINES,
    '2026-11-30',
    { enabled: true, keyword: 'Jordan' }
  );
  assert.equal(tableMismatch.length, 1);
  assert.equal(tableMismatch[0].passengerMatchStatus, 'mismatch');
  assert.equal(tableMismatch[0].selected, false);

  const cancelledSample = parseEmailText(
    SAMPLE_EMAILS.cancelled,
    'Sample Cancelled',
    [],
    CURATED_AIRPORTS,
    CURATED_AIRLINES,
    '2026-11-30'
  );
  assert.equal(cancelledSample[0].flightNo, '6E 7313');
  assert.equal(cancelledSample[0].pnr, 'E21B8F');
});
