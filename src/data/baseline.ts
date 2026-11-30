import type { FlightRecord, ScanKeywords } from '../types';

export const DEFAULT_SCAN_KEYWORDS: ScanKeywords = {
  tickets: ['e-ticket', 'itinerary', 'boarding pass', 'PNR', 'flight confirmation'],
  airlines: [
    'IndiGo',
    'Air India',
    'Akasa',
    'SpiceJet',
    'Vistara',
    'MakeMyTrip',
    'Yatra',
    'Cleartrip',
    'Goibibo',
    'Emirates',
    'Singapore',
    'Lufthansa',
    'Qatar',
    'Etihad',
    'Malaysia',
    'Thai',
    'British Airways',
    'Virgin Atlantic'
  ]
};

// Demo sample baseline (non-sensitive route examples for first-time exploration; can be cleared permanently)
export const BASELINE_FLIGHTS: FlightRecord[] = [
  { id: 'f_20181017_uk732', date: '2018-10-17', airline: 'UK', flightNo: 'UK 732', from: 'CCU', to: 'MAA', depTime: '20:50', arrTime: '23:15', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20190407_sg750', date: '2019-04-07', airline: 'SG', flightNo: 'SG 750', from: 'CCU', to: 'HYD', depTime: '09:55', arrTime: '12:05', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20190413_sg751', date: '2019-04-13', airline: 'SG', flightNo: 'SG 751', from: 'HYD', to: 'CCU', depTime: '16:45', arrTime: '18:55', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20200306_g8103', date: '2020-03-06', airline: 'G8', flightNo: 'G8 103', from: 'DEL', to: 'CCU', depTime: '19:25', arrTime: '21:45', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20211119_6e7296', date: '2021-11-19', airline: '6E', flightNo: '6E 7296', from: 'CCJ', to: 'BLR', depTime: '18:50', arrTime: '20:25', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20211119_6e952', date: '2021-11-19', airline: '6E', flightNo: '6E 952', from: 'BLR', to: 'CCU', depTime: '23:25', arrTime: '01:55', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20220420_g8227', date: '2022-04-20', airline: 'G8', flightNo: 'G8 227', from: 'CCU', to: 'DEL', depTime: '05:45', arrTime: '08:05', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20220601_sg8263', date: '2022-06-01', airline: 'SG', flightNo: 'SG 8263', from: 'DEL', to: 'CCU', depTime: '07:05', arrTime: '09:05', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20220612_i5588', date: '2022-06-12', airline: 'I5', flightNo: 'I5 588', from: 'CCU', to: 'BLR', depTime: '14:55', arrTime: '17:20', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20220612_6e6028', date: '2022-06-12', airline: '6E', flightNo: '6E 6028', from: 'BLR', to: 'CCJ', depTime: '19:35', arrTime: '20:30', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20221215_6e565', date: '2022-12-15', airline: '6E', flightNo: '6E 565', from: 'CCJ', to: 'BLR', depTime: '19:30', arrTime: '20:25', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20221215_6e975', date: '2022-12-15', airline: '6E', flightNo: '6E 975', from: 'BLR', to: 'CCU', depTime: '22:00', arrTime: '00:25', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20221222_6e371', date: '2022-12-22', airline: '6E', flightNo: '6E 371', from: 'CCU', to: 'MAA', depTime: '22:50', arrTime: '01:15', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20221223_6e7001', date: '2022-12-23', airline: '6E', flightNo: '6E 7001', from: 'MAA', to: 'CCJ', depTime: '04:55', arrTime: '06:50', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20230409_6e5396', date: '2023-04-09', airline: '6E', flightNo: '6E 5396', from: 'CCJ', to: 'BOM', depTime: '08:25', arrTime: '10:10', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20230409_6e5289', date: '2023-04-09', airline: '6E', flightNo: '6E 5289', from: 'BOM', to: 'CCU', depTime: '12:10', arrTime: '14:50', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20240316_qp1104', date: '2024-03-16', airline: 'QP', flightNo: 'QP 1104', from: 'BLR', to: 'BOM', depTime: '11:45', arrTime: '13:30', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20240317_i5670', date: '2024-03-17', airline: 'I5', flightNo: 'I5 670', from: 'BOM', to: 'BLR', depTime: '20:35', arrTime: '22:20', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20240407_6e1071', date: '2024-04-07', airline: '6E', flightNo: '6E 1071', from: 'BOM', to: 'HKT', depTime: '03:55', arrTime: '08:35', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20240414_6e1072', date: '2024-04-14', airline: '6E', flightNo: '6E 1072', from: 'HKT', to: 'BOM', depTime: '09:35', arrTime: '13:55', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20240726_6e833', date: '2024-07-26', airline: '6E', flightNo: '6E 833', from: 'CCU', to: 'MAA', depTime: '11:30', arrTime: '13:40', pnr: '', seat: '', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20240811_uk766', date: '2024-08-11', airline: 'UK', flightNo: 'UK 766', from: 'CCU', to: 'BLR', depTime: '19:55', arrTime: '22:35', pnr: '', seat: '12B', cabin: 'Economy', aircraft: '', status: 'past' },
  { id: 'f_20251203_6e975', date: '2025-12-03', airline: '6E', flightNo: '6E 975', from: 'BLR', to: 'CCU', depTime: '20:45', arrTime: '23:15', pnr: '', seat: '2A', cabin: 'Economy', aircraft: 'A321', status: 'past' },
  { id: 'f_20251214_6e6314', date: '2025-12-14', airline: '6E', flightNo: '6E 6314', from: 'CCU', to: 'BLR', depTime: '20:15', arrTime: '23:05', pnr: '', seat: '2F', cabin: 'Economy', aircraft: 'A321', status: 'past' }
];

export const SAMPLE_EMAILS: Record<string, string> = {
  ai_upcoming: `Subject: Air India E-Ticket Confirmation - PNR 7K9M2P
Dear Traveller,
Your booking is CONFIRMED.
Flight: AI 2806 (Air India)
Date: 18 Dec 2027
Departure: Bengaluru (BLR) 09:30
Arrival: New Delhi (DEL) 12:15
Cabin: Premium Economy
Seat: 8A
Booking Reference / PNR: 7K9M2P`,
  sq_upcoming: `Subject: Singapore Airlines Electronic Ticket - Booking Ref SQ884K
Passenger: Alex Sharma
Flight SQ 503
28 Mar 2027
BLR - SIN
Departure 23:10 Bengaluru (BLR) -> Arrival 06:10 Singapore (SIN)
Seat: 42K
PNR: SQ884K`,
  cancelled: `Subject: Flight Ticket Cancellation Acknowledgement - PNR E21B8F
Flight Number: Indigo (6E) 7313
06 Dec 2025 Netaji Subhas Chandra, Kolkata (CCU) 13:40 -> Barapani, Shillong (SHL) 15:25
We have received flight ticket cancellation request for the above booking. Full refund initiated.`
};
