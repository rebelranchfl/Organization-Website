# Creation Station: agreement, children's privacy and deletion

Owner decisions: December 25 and 26, 2026. This page says what the system does and where it lives.

## The rules

- Kids take part only under an adult's paid membership. There are no free accounts for kids.
- An adult reads the children's privacy notice and the member agreement, signs, then pays with PayPal. The payment is the proof of permission.
- Parents own and sell everything. Rebel Ranch Ministries never handles family sales or their money.
- No personal information about a child. A nickname and an age group are enough. Photos show the item, not the child.
- A family that breaks the rules is closed and cannot rejoin.
- The Studio page goes offline when the membership ends. Everything else is deleted 30 days later, after a warning email.

## Where each part lives

| Part | Place |
|---|---|
| Wording of the notice and agreement | `creation_agreements` table, newest `version` is current |
| Mailing address, phone and email in the notice | `creation_station_settings`. Kids' sign-up closes if the address is blank |
| Signatures, with the exact words signed | `creation_agreement_signatures` |
| Signing page | `creation-station-agreement.html` |
| Same notice on the privacy page | `privacy-policy.html#children`. Update it by hand when the notice changes |
| No checkout without a signature | trigger `creation_checkout_guard` |
| No child profile, project, photo or page without a parent or guardian signature. No email address or phone number in a child's text | trigger `creation_rules_guard` |
| Cancel, delete a child, signed copy, page reports, closing an account, daily cleanup | Edge Function `creation-station-family` |
| Daily cleanup schedule | cron job `creation-station-daily`, 14:25 UTC |
| Page reports | Dashboard, Admin view, "Reported pages" |

## Changing the agreement

Add a row to `creation_agreements` with the next version number. Members must sign the new version before they can add or change anything. Never edit a version someone has signed.

## Live sessions

Club, both Club plans and the $15 session sell only while a published live session is on the calendar with a start time in the future. Schedule one in Dashboard, Admin view, "Schedule session", and check "Published". The buttons open by themselves.

## Prices

The daily job compares each PayPal plan with the price on the membership page and emails the owner if they differ. When a price changes, change the page, the PayPal plan, `PAGE_PRICES` in the function, and `PLANS` in `assets/js/creation-station-member-controls.js` together.
