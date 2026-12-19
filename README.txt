ORCHESTRA TICKETS (Flutterwave version)

Event: Orchestrate to Dominate 2.0: Going Beyond Award Ceremony
Date: Tuesday, 9 February 2027    Venue: Ibadan City (exact location to be announced)

HOW IT WORKS
Person pays on the page > Flutterwave confirms to the webhook > the webhook re-checks the payment with
Flutterwave > emails the payer a ticket with a signed QR code (and BCCs the organizer).
If someone pays less than their status price (or not in Naira), no ticket is sent and the organizer gets an alert email.

FILES
public/index.html                          the payment page (edit CONFIG at the top of the script)
netlify/functions/flutterwave-webhook.js   the webhook that emails the tickets
netlify.toml                               tells Netlify to publish "public" and find the function

SETUP
1. Flutterwave dashboard > Settings > API Keys. Use the V3 keys (Public, Secret, Encryption).
   Start in TEST mode.
2. In public/index.html, CONFIG.publicKey = your Flutterwave PUBLIC key (FLWPUBK_TEST-... for now).
   Never put the secret key in this file.
3. Netlify > Project configuration > Environment variables. Add:

   FLW_SECRET_KEY     your Flutterwave SECRET key (FLWSECK_TEST-... for now)
   FLW_SECRET_HASH    any long random text you make up (you will paste the SAME text in Flutterwave, step 4)
   TICKET_SECRET      any other long random text (signs the QR codes)
   SMTP_HOST          smtp.gmail.com
   SMTP_PORT          465
   SMTP_USER          support.orchestra.team@gmail.com
   SMTP_PASS          the 16-letter Gmail App Password (no spaces)
   FROM_EMAIL         Orchestra Support <support.orchestra.team@gmail.com>
   ORGANIZER_EMAIL    support.orchestra.team@gmail.com
   SUPPORT_EMAIL      support.orchestra.team@gmail.com
   (optional) EVENT_NAME, EVENT_DATE, EVENT_VENUE to change the wording in the ticket email

4. Flutterwave dashboard > Settings > Webhooks:
   URL:          https://YOUR-SITE.netlify.app/.netlify/functions/flutterwave-webhook
   Secret hash:  the same text as FLW_SECRET_HASH
   Turn on "Receive webhook responses" / retries if shown. Save.
   (Test and live modes have separate webhook settings. Fill both.)
5. Redeploy on Netlify, then make a test payment with Flutterwave's test card/bank details (see their docs).
   Check that the ticket email arrives and the QR code shows.

GOING LIVE
- Flutterwave: business verification complete, switch to LIVE mode.
- Replace the public key in index.html with the live one (FLWPUBK-...).
- Replace FLW_SECRET_KEY in Netlify with the live secret key.
- Set the webhook URL + secret hash in LIVE mode too, then redeploy and make one small real payment.
- Replace the PLACEHOLDER prices in BOTH public/index.html (tiers) and netlify/functions/flutterwave-webhook.js (TIERS).
  Keep them identical and in the same order.

NOTES
- Gmail sends about 500 emails/day. For more, use Brevo, Zoho or Resend SMTP (change SMTP_* values only).
- This uses the Flutterwave V3 API. If your dashboard offers "Switch to v4 API keys", do not switch.
- Delete the old netlify/functions/paystack-webhook.js (no longer used).
