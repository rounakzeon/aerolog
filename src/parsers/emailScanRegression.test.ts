// Regression suite for every known way the email scan could miss a legitimate flight or invent one.
// Each test names the failure mode it guards against.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEmailMessage, parseEmailText, classifyDuplicateOrScheduleChange } from './emailParser';
import { collectGmailMessageParts } from '../services/gmailMessage';
import { buildGmailFlightQuery } from '../utils/flightMath';
import { removeHallucinatedFlights } from '../utils/flightValidation';
import { CURATED_AIRPORTS } from '../data/airports';
import { CURATED_AIRLINES } from '../data/airlines';
import type { FlightRecord, ScannedCandidate } from '../types';
import {
  AIR_ASTANA_HTML,
  AIR_ASTANA_PDF_TEXT,
  AIR_ASTANA_PNR,
  AIR_ASTANA_SENT_AT,
  AIR_ASTANA_SUBJECT
} from './__fixtures__/airAstanaBoardingPass';

const TODAY = '2026-11-30';
const opts = { todayIso: TODAY, airports: CURATED_AIRPORTS, airlines: CURATED_AIRLINES };

function text(raw: string, sentAt?: string): ScannedCandidate[] {
  return parseEmailMessage({ textParts: [raw], sentAt }, opts);
}

function summary(c: ScannedCandidate): string {
  return `${c.flightNo} ${c.from}-${c.to} ${c.date}`;
}

// ---------------------------------------------------------------------------------------------
// The real-world miss: Air Astana boarding pass (microdata + BCBP in attribute + names, no codes)
// ---------------------------------------------------------------------------------------------

test('Air Astana boarding pass: full message (HTML microdata + PDF) yields exactly one correct flight', () => {
  const res = parseEmailMessage(
    {
      subject: AIR_ASTANA_SUBJECT,
      htmlParts: [AIR_ASTANA_HTML],
      pdfTexts: [AIR_ASTANA_PDF_TEXT],
      sentAt: AIR_ASTANA_SENT_AT
    },
    opts
  );
  assert.equal(res.length, 1, JSON.stringify(res.map(summary)));
  const f = res[0];
  assert.equal(f.flightNo, 'KC 858');
  assert.equal(f.airline, 'KC');
  assert.equal(f.from, 'SCO');
  assert.equal(f.to, 'ALA');
  assert.equal(f.date, '2026-01-01');
  assert.equal(f.depTime, '09:45');
  assert.equal(f.arrTime, '12:50');
  assert.equal(f.pnr, AIR_ASTANA_PNR);
  assert.equal(f.seat, '13K');
  assert.equal(f.status, 'past');
  assert.equal(f.isCancelled, false);
  assert.equal(f.evidence, 'structured');
  assert.equal(f.selected, true);
  assert.ok((f.passengers || []).some((p) => /alex/i.test(p) && /morgan/i.test(p)));
});

test('Air Astana: Schema.org microdata alone is parsed (not only JSON-LD)', () => {
  const html = AIR_ASTANA_HTML.replace(/<meta itemprop="ticketToken"[^\n]*\n/, '');
  const res = parseEmailMessage({ htmlParts: [html], sentAt: AIR_ASTANA_SENT_AT }, opts);
  assert.equal(res.length, 1);
  assert.equal(summary(res[0]), 'KC 858 SCO-ALA 2026-01-01');
  assert.equal(res[0].evidence, 'structured');
});

test('Air Astana: BCBP barcode hidden in an HTML attribute is decoded with the year taken from the email date', () => {
  // Strip microdata props except the ticketToken so only the barcode remains as structured evidence
  const html = AIR_ASTANA_HTML.replace(/itemprop="(?!ticketToken)[^"]*"/g, '').replace(/<div id="hkitLayer_body"[\s\S]*$/, '');
  const res = parseEmailMessage({ htmlParts: [html], sentAt: AIR_ASTANA_SENT_AT }, opts);
  assert.equal(res.length, 1);
  assert.equal(summary(res[0]), 'KC 858 SCO-ALA 2026-01-01'); // not 2027-01-01 (nearest to "today")
  assert.equal(res[0].seat, '13K');
  assert.equal(res[0].pnr, AIR_ASTANA_PNR);
  assert.equal(res[0].evidence, 'boarding_pass');
});

test('Air Astana: visible text only (airport names, no IATA codes) still resolves the route and skips boarding time', () => {
  const visible = AIR_ASTANA_HTML.replace(/<div itemscope[\s\S]*?<div id="hkitLayer_body"/, '<div id="hkitLayer_body"');
  const res = parseEmailMessage({ htmlParts: [visible], sentAt: AIR_ASTANA_SENT_AT }, opts);
  assert.equal(res.length, 1, JSON.stringify(res.map(summary)));
  assert.equal(summary(res[0]), 'KC 858 SCO-ALA 2026-01-01');
  assert.equal(res[0].depTime, '09:45'); // not the 09:05 "Latest Boarding Time"
  assert.equal(res[0].arrTime, '12:50');
  assert.equal(res[0].pnr, AIR_ASTANA_PNR);
  assert.equal(res[0].evidence, 'text');
});

test('Air Astana: PDF boarding pass ("CITY/CODE", year-less "01JAN") combined with body PNR', () => {
  const res = parseEmailMessage(
    { textParts: [`Booking Reference: ${AIR_ASTANA_PNR}`], pdfTexts: [AIR_ASTANA_PDF_TEXT], sentAt: AIR_ASTANA_SENT_AT },
    opts
  );
  assert.equal(res.length, 1, JSON.stringify(res.map(summary)));
  assert.equal(summary(res[0]), 'KC 858 SCO-ALA 2026-01-01');
  assert.equal(res[0].pnr, AIR_ASTANA_PNR);
});

test('Labelled "FROM: CITY/CODE TO: CITY/CODE" on one line keeps the direction', () => {
  const res = text(`Air Astana Booking Reference: ${AIR_ASTANA_PNR}\nFROM: AKTAU/SCO TO: ALMATY INTL/ALA\n01 Jan 2026 KC858`);
  assert.deepEqual(res.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
  const reversed = text(`Air Astana Booking Reference: ${AIR_ASTANA_PNR}\nTO: ALMATY INTL/ALA FROM: AKTAU/SCO\n01 Jan 2026 KC858`);
  assert.deepEqual(reversed.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
});

test('Gmail MIME extraction keeps raw HTML (attributes intact), plain text, PDFs and text attachments', () => {
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
  const payload = {
    mimeType: 'multipart/mixed',
    headers: [
      { name: 'Subject', value: AIR_ASTANA_SUBJECT },
      { name: 'Date', value: 'Wed, 31 Dec 2025 06:22:53 +0000' }
    ],
    parts: [
      {
        mimeType: 'multipart/alternative',
        parts: [
          { mimeType: 'text/plain', headers: [], body: { data: b64('plain body') } },
          { mimeType: 'text/html', headers: [{ name: 'Content-Type', value: 'text/html; charset=UTF-8' }], body: { data: b64(AIR_ASTANA_HTML) } }
        ]
      },
      { mimeType: 'application/pdf', filename: 'BoardingPass.pdf', body: { attachmentId: 'pdf1' } },
      { mimeType: 'application/octet-stream', filename: 'eticket.PDF', body: { attachmentId: 'pdf2' } },
      { mimeType: 'text/calendar', filename: 'flight.ics', body: { attachmentId: 'ics1' } },
      { mimeType: 'text/html', filename: '', body: { attachmentId: 'bigHtml' } },
      { mimeType: 'image/png', filename: 'logo.png', body: { attachmentId: 'img1' } }
    ]
  };
  const parts = collectGmailMessageParts(payload);
  assert.equal(parts.subject, AIR_ASTANA_SUBJECT);
  assert.equal(parts.htmlParts.length, 1);
  assert.ok(parts.htmlParts[0].includes('itemprop="ticketToken"'));
  assert.deepEqual(parts.textParts, ['plain body']);
  assert.deepEqual(parts.pdfAttachments.map((p) => p.attachmentId), ['pdf1', 'pdf2']);
  assert.deepEqual(
    parts.textAttachments.map((p) => `${p.attachmentId}:${p.kind}`),
    ['ics1:text', 'bigHtml:html']
  );
});

test('Gmail MIME extraction honours non-UTF-8 charsets', () => {
  const latin1 = Buffer.from('Caf\xe9 PNR: K7MQ2Z', 'latin1').toString('base64url');
  const parts = collectGmailMessageParts({
    mimeType: 'text/plain',
    headers: [{ name: 'Content-Type', value: 'text/plain; charset="iso-8859-1"' }],
    body: { data: latin1 }
  });
  assert.equal(parts.textParts[0], 'Café PNR: K7MQ2Z');
});

// ---------------------------------------------------------------------------------------------
// Gmail search must not require one of a handful of airline brand names
// ---------------------------------------------------------------------------------------------

test('Gmail query: airline names are optional context, core flight terms always searched', () => {
  const q = buildGmailFlightQuery({ tickets: ['PNR'], airlines: ['IndiGo', 'Air India'] });
  assert.equal(
    q,
    '{"boarding pass" "e-ticket" eticket "electronic ticket" itinerary PNR "booking reference" "booking confirmation" ' +
      '"flight confirmation" "flight booking" "flight ticket" "record locator" "confirmation code" "travel documents" ' +
      '"web check-in" "online check-in"} OR ((flight OR flights) (booking OR confirmation OR confirmed OR reservation OR ticket OR itinerary OR "check-in")) ' +
      'OR ((IndiGo OR "Air India") (flight OR booking OR ticket OR itinerary OR reservation OR PNR))'
  );
  // Empty user keywords still produce a useful query
  assert.ok(buildGmailFlightQuery({ tickets: [], airlines: [] }).includes('"boarding pass"'));
});

// ---------------------------------------------------------------------------------------------
// Flight-number detection misses
// ---------------------------------------------------------------------------------------------

test('Airline codes that are English words (AC, AS, AM, MS, PC, ME, TO) are found when the airline is named or labelled', () => {
  const cases: Array<[string, string]> = [
    ['Air Canada booking. Booking reference: K7MQ2Z\nAC 849 YYZ - LHR 15 Jan 2027 18:30 06:45', 'AC 849 YYZ-LHR 2027-01-15'],
    ['Alaska Airlines Confirmation code: K7MQ2Z\nAS 1 SEA - JFK 15 Jan 2027 07:00 15:20', 'AS 1 SEA-JFK 2027-01-15'],
    ['EgyptAir PNR: K7MQ2Z\nMS 985 CAI -> JFK 15 Jan 2027 10:00 15:30', 'MS 985 CAI-JFK 2027-01-15'],
    ['Pegasus Airlines PNR: K7MQ2Z\nFlight number: PC 1234 SAW -> AYT 15 Jan 2027 07:15 08:45', 'PC 1234 SAW-AYT 2027-01-15']
  ];
  for (const [raw, expected] of cases) {
    const res = text(raw);
    assert.deepEqual(res.map(summary), [expected], raw);
  }
});

test('Single-digit flight numbers (EK 1, QF 1) are recognised', () => {
  assert.deepEqual(
    text('Emirates Booking reference: K7MQ2Z\nFlight EK 1 DXB -> LHR 15 Jan 2027 07:45 11:40').map(summary),
    ['EK 1 DXB-LHR 2027-01-15']
  );
});

test('HTML entities / NBSP / zero-width characters inside flight numbers and arrows are normalised', () => {
  const html = '<p>IndiGo PNR: K7MQ2Z</p><p>6E&#160;201 BLR &#x2192; DEL 15&nbsp;Jan&nbsp;2027 06:15 08:55</p><p>6E​202 DEL &rarr; BLR 20 Jan 2027</p>';
  const res = parseEmailMessage({ htmlParts: [html] }, opts);
  assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15', '6E 202 DEL-BLR 2027-01-20']);
});

// ---------------------------------------------------------------------------------------------
// Route detection misses
// ---------------------------------------------------------------------------------------------

test('Real airports whose codes look like words (MAD, SAW, ADD, SEA, MAN, CAN, LED) are not discarded', () => {
  const cases: Array<[string, string]> = [
    ['Iberia. Booking code: K7MQ2Z\nFlight IB 3166 MAD -> LHR 15 Jan 2027 07:15 08:45', 'IB 3166 MAD-LHR 2027-01-15'],
    ['Ethiopian Airlines PNR: K7MQ2Z\nFlight ET 690 Addis Ababa (ADD) - Mumbai (BOM) 15 Jan 2027', 'ET 690 ADD-BOM 2027-01-15'],
    ['British Airways Booking reference: K7MQ2Z\nBA 1395 LHR → MAN 15 Jan 2027 10:10 11:15', 'BA 1395 LHR-MAN 2027-01-15']
  ];
  for (const [raw, expected] of cases) {
    assert.deepEqual(text(raw).map(summary), [expected], raw);
  }
});

test('Route written with em dash, ✈, ">" or "/" separators', () => {
  for (const sep of ['—', '✈', '>', '/', '➔', 'to']) {
    const res = text(`IndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR ${sep} DEL 15 Jan 2027 06:15 08:55`);
    assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15'], `separator ${sep}`);
  }
});

test('Table rows without arrows ("BLR 06:15  DEL 08:55") are understood', () => {
  const res = text('IndiGo PNR: K7MQ2Z\n6E 201 15 Jan 2027 BLR 06:15 DEL 08:55\n6E 202 20 Jan 2027 DEL 18:00 BLR 20:45');
  assert.deepEqual(
    res.map((c) => `${summary(c)} ${c.depTime}-${c.arrTime}`),
    ['6E 201 BLR-DEL 2027-01-15 06:15-08:55', '6E 202 DEL-BLR 2027-01-20 18:00-20:45']
  );
});

test('City names without IATA codes are resolved through the airport catalog (unique matches only)', () => {
  assert.deepEqual(
    text('IndiGo PNR: K7MQ2Z\nFlight 6E 201 Bengaluru to Kolkata on 15 Jan 2027 06:15 08:55').map(summary),
    ['6E 201 BLR-CCU 2027-01-15']
  );
  assert.deepEqual(
    text('Air India PNR: K7MQ2Z\nAI 2806\nDeparture: Bangalore 09:30\nArrival: Delhi 12:15\nDate: 18 Dec 2027').map(summary),
    ['AI 2806 BLR-DEL 2027-12-18']
  );
  // Ambiguous city (two Bangkok airports) is never guessed
  assert.equal(text('Thai AirAsia PNR: K7MQ2Z\nFD 3001 Bangkok to Chiang Mai 15 Jan 2027').length, 0);
});

test('Parenthesised codes far apart (long address blocks) still pair up', () => {
  const filler = 'Terminal 1, Kempegowda International Airport Road, Devanahalli, Bengaluru, Karnataka 560300, India. '.repeat(3);
  const res = text(`IndiGo PNR: K7MQ2Z\nFlight 6E 201 on 15 Jan 2027\nDeparture: Bengaluru (BLR) ${filler}\nArrival: New Delhi (DEL) Terminal 1`);
  assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15']);
});

// ---------------------------------------------------------------------------------------------
// Date misses and wrong dates
// ---------------------------------------------------------------------------------------------

test('Date formats: 15 Jan\'27, 15th January 2027, 15.01.2027, 2027-01-15, Jan 15th 2027, 15JAN27', () => {
  const formats = ["Fri, 15 Jan'27", "15 Jan ’27", '15th January 2027', '15.01.2027', '2027-01-15', 'Jan 15th, 2027', '15JAN27', 'Friday 15 January, 2027'];
  for (const d of formats) {
    const res = text(`IndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL ${d} 06:15 08:55`);
    assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15'], d);
  }
});

test('Year-less dates are inferred from the email date, never from a time like "06:15"', () => {
  const res = text('IndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL Sat, 15 Jan 06:15', '2026-12-20');
  assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15']);
  const pastReceipt = text('IndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL 28 Dec 06:15', '2027-01-03');
  assert.deepEqual(pastReceipt.map(summary), ['6E 201 BLR-DEL 2026-12-28']);
});

test('Booking / issue / birth dates are never used as the flight date', () => {
  const res = text(
    'Booked on: 02 Nov 2026\nDate of issue: 02 Nov 2026\nPassenger DOB: 12 Mar 1990\nIndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL 06:15 08:55\nTravel date: 15 Jan 2027'
  );
  assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15']);
  // Only a booking date present => no flight date => nothing invented
  assert.equal(text('Booking Date: 02 Nov 2026\nIndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL').length, 0);
});

test('Impossible calendar dates are rejected', () => {
  assert.equal(text('IndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL 30 Feb 2027').length, 0);
});

test('Round trip with dates printed before each flight assigns the right date to each leg', () => {
  const res = text(`MakeMyTrip Booking ID NF7AB12345 | IndiGo PNR: K7MQ2Z
Onward: Sat, 15 Jan 2027
IndiGo 6E-201 Bengaluru (BLR) 06:15 → New Delhi (DEL) 08:55
Return: Thu, 20 Jan 2027
IndiGo 6E-202 New Delhi (DEL) 18:00 → Bengaluru (BLR) 20:45`);
  assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15', '6E 202 DEL-BLR 2027-01-20']);
  assert.deepEqual(res.map((c) => `${c.depTime}-${c.arrTime}`), ['06:15-08:55', '18:00-20:45']);
});

test('Schedule change: the revised date/time wins over the original one', () => {
  const res = text(`IndiGo schedule change for PNR K7MQ2Z
Original flight: 6E 201 BLR -> DEL 15 Jan 2027 06:15 08:55
Revised flight: 6E 201 BLR -> DEL 16 Jan 2027 07:30 10:10`);
  assert.deepEqual(res.map((c) => `${summary(c)} ${c.depTime}`), ['6E 201 BLR-DEL 2027-01-16 07:30']);
});

// ---------------------------------------------------------------------------------------------
// PNR misses and invented PNRs
// ---------------------------------------------------------------------------------------------

test('PNR label variants: Confirmation #, Booking code, Booking reference (PNR), "is", next line', () => {
  const labels = [
    'Confirmation #: K7MQ2Z',
    'Confirmation: K7MQ2Z',
    'Booking code: K7MQ2Z',
    'Booking reference (PNR): K7MQ2Z',
    'Your booking reference is K7MQ2Z',
    'Airline Reference\nK7MQ2Z',
    'Booking Ref. K7MQ2Z',
    'Reservation number: K7MQ2Z'
  ];
  for (const label of labels) {
    const res = text(`IndiGo\n${label}\nFlight 6E 201 BLR -> DEL 15 Jan 2027 06:15 08:55`);
    assert.equal(res.length, 1, label);
    assert.equal(res[0].pnr, 'K7MQ2Z', label);
  }
});

test('Lower-case words and label fragments are never taken as a PNR', () => {
  assert.equal(text('Your reservation code below\nIndiGo Flight 6E 201 BLR -> DEL 15 Jan 2027').length, 0);
  const res = text('Booking reference (PNR): K7MQ2Z\nQatar Airways Flight QR 573 BLR -> DOH 15 Jan 2027 04:00 06:15');
  assert.equal(res[0].pnr, 'K7MQ2Z'); // was "ERENCE"
});

test('Each leg keeps its own PNR when an itinerary has two bookings', () => {
  const res = text(`IndiGo
PNR: K7MQ2Z
Flight 6E 201 BLR -> DEL 15 Jan 2027 06:15 08:55
PNR: P4RT9W
Flight 6E 202 DEL -> BLR 20 Jan 2027 18:00 20:45`);
  assert.deepEqual(res.map((c) => `${c.flightNo}:${c.pnr}`), ['6E 201:K7MQ2Z', '6E 202:P4RT9W']);
});

// ---------------------------------------------------------------------------------------------
// Cancellation false positives / negatives
// ---------------------------------------------------------------------------------------------

test('Boilerplate about cancellations does not mark a confirmed booking as cancelled', () => {
  const res = text(`IndiGo booking confirmed. PNR: K7MQ2Z
Flight 6E 201 BLR -> DEL 15 Jan 2027 06:15 08:55
If your flight is cancelled by the airline you will get a full refund.
Cancellation charges apply. In case of cancelled flights please contact us. Your booking will be cancelled if payment is not received.`);
  assert.equal(res.length, 1);
  assert.equal(res[0].isCancelled, false);
  assert.equal(res[0].selected, true);
});

test('Real cancellations are still detected', () => {
  const cancelled = [
    'Your booking has been cancelled.',
    'This is to confirm that your flight booking is cancelled and a refund has been initiated.',
    'Cancellation confirmation'
  ];
  for (const phrase of cancelled) {
    const res = parseEmailMessage(
      { subject: phrase.includes('confirmation') ? phrase : 'Booking update', textParts: [`${phrase}\nIndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL 15 Jan 2027`] },
      opts
    );
    assert.equal(res.length, 1, phrase);
    assert.equal(res[0].isCancelled, true, phrase);
    assert.equal(res[0].selected, false, phrase);
  }
});

// ---------------------------------------------------------------------------------------------
// Times, cabin, seat
// ---------------------------------------------------------------------------------------------

test('12-hour times are converted and boarding/gate-closing times are skipped', () => {
  const res = text(
    'IndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL 15 Jan 2027\nBoarding time 5:35 AM. Gate closes 05:55\nDeparts 6:15 AM, arrives 8:55 PM'
  );
  assert.equal(res[0].depTime, '06:15');
  assert.equal(res[0].arrTime, '20:55');
});

test('Cabin is only read from class context ("7 business days", "First name" are ignored)', () => {
  const res = text('First name: Alex\nIndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL 15 Jan 2027\nRefunds take 7 business days.');
  assert.equal(res[0].cabin, 'Economy');
  const biz = text('Qatar Airways PNR: K7MQ2Z\nFlight QR 573 BLR -> DOH 15 Jan 2027 Business Class Seat 2K');
  assert.equal(biz[0].cabin, 'Business');
  assert.equal(biz[0].seat, '2K');
});

// ---------------------------------------------------------------------------------------------
// Unusual but real flights are surfaced for review instead of silently dropped
// ---------------------------------------------------------------------------------------------

test('Codeshares / fifth-freedom routes of a named airline are surfaced for review, not dropped', () => {
  const codeshare = text('Air India PNR: K7MQ2Z\nFlight AI 8473 FRA -> MUC 15 Jan 2027 (operated by Lufthansa)');
  assert.deepEqual(codeshare.map(summary), ['AI 8473 FRA-MUC 2027-01-15']);
  assert.equal(codeshare[0].selected, false);
  assert.ok((codeshare[0].reviewReasons || []).length > 0);

  const scoot = text('Scoot Booking reference: K7MQ2Z\nFlight TR 868 BKK -> TPE 15 Jan 2027 06:00 10:40');
  assert.deepEqual(scoot.map(summary), ['TR 868 BKK-TPE 2027-01-15']);
  assert.equal(scoot[0].selected, false);
});

test('Structured data is authoritative: unusual routes and non-curated airlines are accepted and selected', () => {
  const html = `<script type="application/ld+json">${JSON.stringify({
    '@context': 'http://schema.org',
    '@type': 'FlightReservation',
    reservationNumber: 'K7MQ2Z',
    reservationFor: [
      {
        '@type': 'Flight',
        flightNumber: 'TR868',
        airline: { '@type': 'Airline', name: 'Scoot' },
        departureAirport: { '@type': 'Airport', iataCode: 'BKK' },
        arrivalAirport: { '@type': 'Airport', iataCode: 'TPE' },
        departureTime: '2027-01-15T06:00:00+07:00',
        arrivalTime: '2027-01-15T10:40:00+08:00'
      },
      {
        '@type': 'Flight',
        flightNumber: '9',
        airline: { '@type': 'Airline', iataCode: 'tr' },
        departureAirport: { '@type': 'Airport', iataCode: 'TPE' },
        arrivalAirport: { '@type': 'Airport', iataCode: 'NRT' },
        departureTime: '2027-01-16T08:00:00+08:00'
      }
    ]
  })}</script><p>Scoot</p>`;
  const res = parseEmailMessage({ htmlParts: [html] }, opts);
  assert.deepEqual(res.map(summary), ['TR 868 BKK-TPE 2027-01-15', 'TR 9 TPE-NRT 2027-01-16']);
  assert.ok(res.every((c) => c.selected && c.evidence === 'structured'));
});

test('Structured data plus extra text legs are merged instead of short-circuiting', () => {
  const html = `<script type="application/ld+json">${JSON.stringify({
    '@type': 'FlightReservation',
    reservationNumber: 'K7MQ2Z',
    reservationFor: {
      '@type': 'Flight',
      flightNumber: '201',
      airline: { iataCode: '6E' },
      departureAirport: { iataCode: 'BLR' },
      arrivalAirport: { iataCode: 'DEL' },
      departureTime: '2027-01-15T06:15:00+05:30'
    }
  })}</script>
  <p>IndiGo PNR: K7MQ2Z</p><p>Flight 6E 201 BLR -> DEL 15 Jan 2027 06:15</p><p>Flight 6E 202 DEL -> BLR 20 Jan 2027 18:00</p>`;
  const res = parseEmailMessage({ htmlParts: [html] }, opts);
  assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15', '6E 202 DEL-BLR 2027-01-20']);
  assert.equal(res[0].evidence, 'structured');
});

test('Multi-leg BCBP boarding pass decodes every leg', () => {
  const name = 'SHARMA/ALEX'.padEnd(20, ' ');
  const leg1 = 'K7MQ2Z BLRDEL6E 0201 015Y012A0001 100';
  const leg2 = 'K7MQ2Z DELDXB6E 1409 015Y014C0002 100';
  const res = text(`M2${name}E${leg1}${leg2}`, '2027-01-10');
  assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15', '6E 1409 DEL-DXB 2027-01-15']);
  assert.deepEqual(res.map((c) => c.seat), ['12A', '14C']);
});

// ---------------------------------------------------------------------------------------------
// No hallucinations: things that look flight-ish but are not the user's flight
// ---------------------------------------------------------------------------------------------

test('No hallucinations: promotions, trains, buses, hotels, card statements, aircraft types, status alerts', () => {
  const negatives: Record<string, string> = {
    promo: 'Fly IndiGo 6E 201 BLR → DEL from ₹2,999! Book by 15 Jan 2027. Use code FLY500.',
    train: 'IRCTC e-ticket. PNR: 4512345678 Train 12301 HWH → NDLS Journey date 15 Jan 2027',
    trainAlpha: 'Rail booking. PNR: E8F2K1 Train RJ 1234 VIE -> SZG 15 Jan 2027',
    bus: 'redBus ticket. Booking ID: TK7MQ2Z. Bus from Bangalore to Chennai on 15 Jan 2027 departs 21:30',
    hotel: 'Hotel booking confirmation number: K7MQ2Z. Check-in 15 Jan 2027 near DEL airport.',
    card: 'Card statement 15 JAN 2027 INDIGO 6E BLR INR 4,500.00 AIR INDIA DEL 2,300',
    newsletter: 'Air Astana news: new route SCO - ALA from 01 Jan 2026! Flight KC 858 daily.',
    statusAlert: 'Flight status: 6E 201 BLR -> DEL on 15 Jan 2027 is on time. Gate 12.'
  };
  for (const [name, raw] of Object.entries(negatives)) {
    assert.equal(text(raw).length, 0, `${name}: ${JSON.stringify(text(raw).map(summary))}`);
  }
});

test('No hallucinations: price alerts / promotions with a promo "code" are not bookings', () => {
  assert.equal(
    text('Price drop! BLR → DEL on 15 Jan 2027, IndiGo 6E 201 now ₹3,499. Booking code: SAVE50 for app users.', '2026-11-20').length,
    0
  );
  // ...but a real booking with a promotional footer is still a booking
  const real = text(
    'Your IndiGo booking is confirmed. PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL 15 Jan 2027 06:15\nExclusive offer: 20% off hotels, book now!',
    '2026-11-20'
  );
  assert.deepEqual(real.map(summary), ['6E 201 BLR-DEL 2027-01-15']);
});

test('Rebooking: the cancelled original flight is flagged cancelled, the new flight is selected', () => {
  const res = parseEmailMessage(
    {
      subject: 'Schedule change for your booking',
      textParts: [
        'IndiGo PNR: R7TQ2K\nYour flight 6E 201 BLR -> DEL on 15 Jan 2027 has been cancelled due to operational reasons.\nYou have been rebooked on 6E 205 BLR -> DEL on 15 Jan 2027 09:10 11:55.'
      ],
      sentAt: '2026-11-01'
    },
    opts
  );
  const byNo = Object.fromEntries(res.map((c) => [c.flightNo, c]));
  assert.equal(byNo['6E 205'].isCancelled, false);
  assert.equal(byNo['6E 205'].selected, true);
  assert.equal(byNo['6E 201'].isCancelled, true);
  assert.equal(byNo['6E 201'].selected, false);
});

test('No hallucinations: aircraft types (A320, B737) and years are not flight numbers', () => {
  const res = text(
    'IndiGo PNR: K7MQ2Z\nFlight 6E 201 BLR -> DEL 15 Jan 2027 06:15 08:55\nAircraft: Airbus A320neo / A320. Equipment B737. EK 2027 summer schedule.'
  );
  assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15']);
});

test('No hallucinations: a flight number with no route evidence is never paired with another leg\'s route', () => {
  const res = text(`IndiGo PNR: K7MQ2Z
Flight 6E 201 BLR -> DEL 15 Jan 2027 06:15 08:55
Lounge offer: earn points on 6E 999 next time.`);
  assert.deepEqual(res.map(summary), ['6E 201 BLR-DEL 2027-01-15']);
});

test('Legacy entry point parseEmailText still works with an email date', () => {
  const res = parseEmailText(
    `Booking Reference: ${AIR_ASTANA_PNR}\n${AIR_ASTANA_PDF_TEXT}`,
    'Paste',
    [],
    CURATED_AIRPORTS,
    CURATED_AIRLINES,
    TODAY,
    undefined,
    AIR_ASTANA_SENT_AT
  );
  assert.deepEqual(res.map(summary), ['KC 858 SCO-ALA 2026-01-01']);
});

// ---------------------------------------------------------------------------------------------
// Downstream: schedule-update matching and the hallucination purge must not lose real flights
// ---------------------------------------------------------------------------------------------

test('Same PNR + route on a different flight two weeks later is a new flight, not a schedule update', () => {
  const existing: FlightRecord[] = [
    { id: 'f1', date: '2027-01-05', airline: '6E', flightNo: '6E 201', from: 'BLR', to: 'DEL', depTime: '06:15', arrTime: '08:55', pnr: 'K7MQ2Z', seat: '', cabin: 'Economy', status: 'upcoming' }
  ];
  const c = classifyDuplicateOrScheduleChange(
    { cid: 'x', source: 's', airline: '6E', flightNo: '6E 5310', from: 'BLR', to: 'DEL', routeMissing: false, date: '2027-01-19', depTime: '21:00', arrTime: '23:40', pnr: 'K7MQ2Z', seat: '', cabin: 'Economy', status: 'upcoming', isCancelled: false, evidence: 'text' },
    existing
  );
  assert.equal(c.isScheduleUpdate, undefined);
  assert.equal(c.updateExistingId, undefined);
  assert.equal(c.isDuplicate, false);
});

test('Purge never deletes manual, verified, or catalog-unknown flights', () => {
  const base = { depTime: '', arrTime: '', seat: '', cabin: 'Economy', status: 'past' as const };
  const flights: FlightRecord[] = [
    { ...base, id: 'manual_unusual', date: '2025-05-01', airline: 'TR', flightNo: 'TR 868', from: 'BKK', to: 'TPE', pnr: '', source: 'manual' },
    { ...base, id: 'manual_generic', date: '2025-05-02', airline: 'AI', flightNo: 'AI FLIGHT', from: 'BLR', to: 'DEL', pnr: '', source: 'manual' },
    { ...base, id: 'verified_scan', date: '2025-05-03', airline: 'AI', flightNo: 'AI 8473', from: 'FRA', to: 'MUC', pnr: 'K7MQ2Z', source: 'scan', verified: true },
    { ...base, id: 'unknown_airport', date: '2025-05-04', airline: '6E', flightNo: '6E 7102', from: 'BLR', to: 'ZZQ', pnr: 'K7MQ2Z', source: 'scan' },
    { ...base, id: 'unknown_airline', date: '2025-05-05', airline: 'Q9', flightNo: 'Q9 100', from: 'BLR', to: 'DEL', pnr: 'K7MQ2Z', source: 'scan' },
    { ...base, id: 'junk', date: '2025-05-06', airline: '9I', flightNo: '9I 811', from: 'JFK', to: 'LHR', pnr: 'K7MQ2Z', source: 'scan' }
  ];
  const res = removeHallucinatedFlights(flights, CURATED_AIRPORTS, CURATED_AIRLINES);
  assert.deepEqual(res.removedFlights.map((f) => f.id), ['junk']);
});
