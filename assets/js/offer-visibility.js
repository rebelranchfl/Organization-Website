// AI-Agent: Claude (claude-opus-5-6) · Session: Back office select all, normal days and extra time (2026-12-24)
// Owner rule 2026-12-24: anything switched off in the back office does not show on the website, and it
// comes back by itself when it is switched on.
//
// How to use it: put data-offer="<name>" on anything that advertises an offering. If it is off today, also
// write the hidden attribute in the page, so it never flashes up (and stays hidden if the database can't be reached).
//   picnic            Private Picnic            (Booking admin > Picnic & Groups)
//   visit             Pig Adventures            (Booking admin > Picnic & Groups)
//   level:explore     any offered item of that level: explore, learn (workshops), hands_on (courses), lab
//   offering:<id>     one offering
// Links to book.html?type=<slug> need no mark: they are hidden while that booking type is off.
// Two names separated by a space means "show if either is on".
//
// A whole page can follow a switch: put data-page-offer="visit" on <body>. While it is off, visitors see the page's
// "Coming soon" block and a signed-in administrator still sees the page (owner request 2026-12-24).
// This keeps an unfinished page out of sight. It is not a lock: never put private information on such a page.

import { supabase } from './supabase-client.js';
import { callBooking } from './booking/booking-common.js';

const marked = [...document.querySelectorAll('[data-offer]')];
const bookingLinks = [...document.querySelectorAll('a[href*="book.html?type="]')];

async function offersOn() {
  const [settings, offerings] = await Promise.all([
    supabase.from('rbap_settings').select('picnic_active,picnic_event_type_id,visit_active,visit_event_type_id').eq('id', true).maybeSingle(),
    supabase.from('rbap_offerings').select('id,level,subject_id,rbap_subjects(active)').eq('active', true),
  ]);
  if (settings.error || offerings.error || !settings.data) return null;
  const s = settings.data;
  const on = new Set();
  if (s.picnic_active && s.picnic_event_type_id) on.add('picnic');
  if (s.visit_active && s.visit_event_type_id) on.add('visit');
  for (const o of offerings.data) {
    if (o.subject_id && !o.rbap_subjects?.active) continue; // its course is switched off
    on.add('offering:' + o.id);
    if (o.level) on.add('level:' + o.level);
  }
  return on;
}

async function isAdministrator() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return false;
  const { data, error } = await supabase.from('user_roles').select('role').eq('user_id', session.user.id);
  return !error && data.some((r) => r.role === 'admin');
}

const pageOffer = document.body.dataset.pageOffer;
if (marked.length || pageOffer) {
  offersOn().catch(() => null).then(async (on) => {
    let preview = false;
    if (pageOffer) {
      const pageOn = !!on && on.has(pageOffer);
      preview = !pageOn && await isAdministrator().catch(() => false);
      document.body.dataset.pageState = pageOn ? 'on' : preview ? 'preview' : 'off';
    }
    if (!on) return; // unknown: leave the page as written
    if (preview) on.add(pageOffer); // the owner sees the unfinished parts too
    for (const node of marked) node.hidden = !node.dataset.offer.split(/\s+/).some((name) => on.has(name));
    window.dispatchEvent(new Event('resize')); // carousels re-measure
  });
}

if (bookingLinks.length) {
  callBooking('booking-public-config').catch(() => null).then((cfg) => {
    if (!cfg || !Array.isArray(cfg.event_types)) return;
    const on = new Set(cfg.event_types.map((t) => t.slug));
    for (const link of bookingLinks) {
      const off = !on.has(new URL(link.href).searchParams.get('type'));
      const card = link.closest('.ss-offer'); // a card that only sells this booking goes with it
      (card || link).toggleAttribute('data-offer-off', off);
    }
  });
}
