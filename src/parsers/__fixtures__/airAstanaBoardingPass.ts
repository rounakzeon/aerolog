// Sanitized replica of a real Air Astana (Amadeus) "Your Boarding Pass Confirmation" email that the
// scanner used to miss. Structure, markup and layout are preserved verbatim; personal data is fake.
// It exercises: Schema.org *microdata* (not JSON-LD), a BCBP barcode string hidden inside an HTML
// attribute (containing a literal ">"), airport names without IATA codes in the visible text,
// a "Latest Boarding Time" that must not be read as the departure time, and a PDF boarding pass
// whose dates have no year ("01JAN") and whose airports are written "CITY/CODE".

export const AIR_ASTANA_SENT_AT = '2025-12-31';
export const AIR_ASTANA_SUBJECT = 'Your Boarding Pass Confirmation';
export const AIR_ASTANA_PNR = 'QX4TRB';

const bcbpName = 'MORGAN/ALEX'.padEnd(20, ' ');
export const AIR_ASTANA_BCBP =
  `M1${bcbpName}E${AIR_ASTANA_PNR.padEnd(7, ' ')}SCOALAKC 0858 001Y013K0036 348` +
  '>518  M    B                2A                  KC 100000001           N';

export const AIR_ASTANA_HTML = `
    <!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">
    <html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
  <head>
  <title>Air Astana Online check-in</title>
  <style type="text/css">
    @media screen and (max-width:733px) {
	table[class="wrapper"] {
		width:100% !important;
	}
    }
  </style>
  </head>
  <body>
		<div itemscope itemtype="http://schema.org/FlightReservation">
  			<meta itemprop="reservationNumber" content="${AIR_ASTANA_PNR}"/>
			<link itemprop="reservationStatus" href="http://schema.org/Confirmed"/>
  			<div itemprop="underName" itemscope itemtype="http://schema.org/Person">
    				<meta itemprop="name" content="ALEX MORGAN"/>
  			</div>
  			<div itemprop="reservationFor" itemscope itemtype="http://schema.org/Flight">
    				<meta itemprop="flightNumber" content="858"/>
    				<div itemprop="airline" itemscope itemtype="http://schema.org/Airline">
      					<meta itemprop="name" content="JSC AIR ASTANA"/>
      					<meta itemprop="iataCode" content="KC"/>
						<meta itemprop="image" content="https://checkin.example.invalid/KC/airline_logo_google_now.png"/>
    				</div>
    				<div itemprop="departureAirport" itemscope itemtype="http://schema.org/Airport">
      					<meta itemprop="name" content="AKTAU"/>
      					<meta itemprop="iataCode" content="SCO"/>
      					<div itemprop="address" itemscope itemtype="http://schema.org/PostalAddress">
        					<meta itemprop="addressLocality" content="Aktau"/>
      					</div>
    				</div>
    				<meta itemprop="departureTime" content="2026-01-01T09:45:00"/>
    				<div itemprop="arrivalAirport" itemscope itemtype="http://schema.org/Airport">
      					<meta itemprop="name" content="ALMATY INTL"/>
      					<meta itemprop="iataCode" content="ALA"/>
      					<div itemprop="address" itemscope itemtype="http://schema.org/PostalAddress">
        					<meta itemprop="addressLocality" content="Almaty"/>
      					</div>
    				</div>
    				<meta itemprop="arrivalTime" content="2026-01-01T12:50:00"/>
  			</div>
  			<meta itemprop="airplaneSeat" content="13K"/>
  			<div itemprop="airplaneSeatClass" itemscope itemtype="http://schema.org/AirplaneSeatClass">
    				<meta itemprop="name" content="ECONOMY CLASS"/>
  			</div>
  			<meta itemprop="ticketNumber" content="4650000000001"/>
  			<link itemprop="ticketDownloadUrl" href="https://checkin.example.invalid/bp?IFOI=DCS&id=0000&ln=en"/>
			<meta itemprop="ticketToken" content="qrCode:${AIR_ASTANA_BCBP}"/>
		</div>
<div id="hkitLayer_body" class="hkitLayer_body">
<div id="BMain" class="main">
<left>
	<table class="wrapper" border="0" cellpadding="0" cellspacing="0" height="100%" width="733px">
        <tbody>
		<tr><td style="width=733px;">
<table border="0" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
<tr>
    <td align="left"><a href="" target="_blank"><img src="https://example.invalid/KC/logo.png?"></a></td>
    <td align="right"><span style="font-size:21.33px">Your Travel Documents</span></td>
</tr>
</table>
<tr><td style="width:733px;"><hr width="733px" color="#818B93" size="1" align="left"></td></tr>
		</td></tr>
		<tr><td style="width=733px;">
		<div class="spacer"></div>
		<span style="font-weight:bold">Dear Alex Morgan,</span>
			<p><span style="font-size:13px;">
				<strong>We confirm that you have been successfully checked-in.</strong><br><br><strong>Please find enclosed your boarding pass and print it.</strong><br>To do so, double-click on the PDF file attached to this email and print it.<br>You will be required to present your boarding pass at different security checkpoints at the airport.
			</span>
			</p>
		<p>
			<span style="font-size:13px;">
				SSCIKC.EmailMobileBoardingPassLinkText <a href="https://checkin.example.invalid/bp?IFOI=DCS&id=0000&ln=en">https://checkin.example.invalid/bp?IFOI=DCS&amp;id=0000&amp;ln=en</a>
			</span>
			</p>
 	<span style="font-weight:bold;color:#404040"><font size="4" face="trebuchet ms">Booking Details</font></span>
        <hr width="733px" color="#818B93" size="1">
<table width="100%" cellpadding="0" cellspacing="0" border="0">
<tbody>
<tr>
    <td valign="top" colspan="3"></td>
    <td valign="top" colspan="5" rowspan="5"><p>
	<span style="font-size:10.6px">Passenger:</span><br>
	<span style="font-size:17.3px;font-weight:bold">ALEX MORGAN</span><br><br>
	<span style="font-size:10.6px">Booking Reference:</span><br>
	<span style="font-size:17.3px;font-weight:bold">${AIR_ASTANA_PNR}</span><br><br>
	<span style="font-size:10.6px">Flight:</span><br>
	<span style="font-size:17.3px;font-weight:bold">KC858</span><span style="font-size:17.3px"> - </span><span style="font-size:17.3px;font-weight:bold">ECONOMY CLASS</span><br><br>
	<span style="font-size:10.6px">Latest Boarding Time:</span><br><span style="font-size:17.3px;font-weight:bold">09:05</span></p></td>
    <td valign="top" colspan="9"></td>
</tr>
<tr>
    <td valign="top" colspan="3"></td>
    <td valign="top" colspan="3"></td>
    <td valign="top" colspan="2" rowspan="2"><p><span style="font-size:10.6px">From:</span><br>
	<span style="font-size:14.6px;font-weight:bold">AKTAU</span><br>
	<br>
	<span style="font-size:14.6px">01 Jan 2026 - 09:45</span></p></td>
    <td valign="top" colspan="4"></td>
</tr>
<tr>
    <td valign="top" colspan="3"></td>
    <td valign="top"></td>
    <td align="left" valign="top"><img src="https://example.invalid/KC/plane1.png?"></td>
    <td valign="top"></td>
    <td valign="top" colspan="4"></td>
</tr>
<tr>
    <td valign="top" colspan="3"></td>
    <td valign="top" colspan="3"></td>
    <td valign="top" colspan="2" rowspan="2"><p><br><span style="font-size:10.6px">To:</span><br>
	<span style="font-size:14.6px;font-weight:bold">ALMATY INTL</span><br>
	<span style="font-size:14.6px;font-weight:standard">Terminal 1</span><br><br>
	<span style="font-size:14.6px">01 Jan 2026 - 12:50</span></p></td>
    <td valign="top" colspan="4"></td>
</tr>
</tbody>
</table>
<hr width="733px" color="#818B93" size="1">
		<p><span style="font-size:13px;">
			<font size="4" face="trebuchet ms">Baggage Information</font><br><br><strong>If you need to check-in luggage</strong><br>- Please make sure that your baggage comply to the maximum weight and size restrictions on your flight (refer to your boarding pass for more details).
		</span></p>
		<p><span style="font-size:13px;">
			Thank you for choosing Air Astana, we wish you a pleasant journey.
		</span></p>
		</td></tr>
	</tbody></table></left>
    </div>
  </div>
  </body>
<p hidden STYLE = "font-size: 0pt; color: white"> Your Boarding Pass Confirmation </p>
`;

// Text exactly as pdf.js extracts it from the attached BoardingPass.pdf (personal data replaced).
export const AIR_ASTANA_PDF_TEXT = `Morgan Alex Mr
FROM:
TO:
AKTAU/SCO
ALMATY INTL/ALA
01JAN   KC858   09:05   13K
036
ECONOMY CLASS
ECONOMY CLASS
BAG
ETKT   4650000000001
FQTV   100000001
Boarding time
Flight Date
GATE
Security code
Seat
Boarding Pass
For operational reasons your seat might be
changed.
1 pcs   KC100000001
Take your baggage to the Baggage
Drop desk at the latest by 08:45.
Boarding Closes 15 min before departure
${AIR_ASTANA_PNR}
TRAVEL INFORMATION
NEXT STEPS
FREQUENT FLYER
CLASS OF TRAVEL
BOOKING REFERENCE
TICKET
Departure
Air Astana wishes you a
nice flight!
Boarding`;
