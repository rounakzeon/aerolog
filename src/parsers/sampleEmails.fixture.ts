/** Made-up confirmation emails used by the parser tests (not shipped in the app). */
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
