// AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
// Enrollment and Private Picnic requests on roots-boots-animal-poops.html.
// Courses, prices, picnic pricing, hours and wording come from the back office (rbap-catalog.js).
// Each request holds its date(s) right away (saved for the owner's Requests tab), the family and the
// owner get an automatic email (rbap-notify), and the family stays on the page with a confirmation.
// If the automatic email cannot be sent, the request is also sent to the owner through Formspree.

import { supabase } from '../supabase-client.js';
import { callBooking, createSlotPicker, el, formatWhen } from './booking-common.js';
import { applyCatalog, copyText, loadCatalog, money } from './rbap-catalog.js?v=science-lab-1';

const timezone = 'America/New_York';
const REVIEW_LINE = 'Review and confirm: https://rebelranchministries.org/booking-admin.html (RBAP Requests tab)';
let cat = null;
try {
  cat = await loadCatalog();
  if (cat) applyCatalog(cat);
} catch { cat = null; }

const localDay = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date(iso));
const localHour = (iso) => Number(new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(new Date(iso)));

/** Every block for a booking type with open/booked status; falls back to open times only. */
async function loadBlocks(event_type_id, from, to) {
  if (cat) {
    const { data, error } = await supabase.rpc('rbap_day_blocks', { p_event_type_id: event_type_id, p_from: from, p_to: to });
    if (!error && Array.isArray(data)) {
      return data.map((b) => ({ start_at: b.start_at, end_at: b.end_at, status: b.status }))
        .sort((a, b) => a.start_at.localeCompare(b.start_at));
    }
  }
  const result = await callBooking('booking-availability', { event_type_id, from, to });
  if (!result.enabled) throw new Error('The availability calendar is currently closed.');
  return result.slots;
}

function requestError(error) {
  const text = error?.message || '';
  if (text.includes('rbap:slot')) return 'One of your chosen times was just booked or is no longer open. Please choose again.';
  if (text.includes('rbap:limit')) return 'We already have several requests from this email today. Please contact us and we’ll help.';
  if (text.includes('rbap:email')) return 'Please enter a valid email address.';
  if (text.includes('rbap:name')) return 'Please enter your name.';
  if (text.includes('rbap:party')) return 'Please check the number of people.';
  if (text.includes('rbap:times')) return 'Please choose your date.';
  if (text.includes('rbap:count')) return 'Please pick the number of dates shown above.';
  if (text.includes('rbap:membership')) return 'Please tick the membership box to continue (it’s free).';
  if (text.includes('rbap:pizza_notice')) return 'Pizza needs more notice for that date. Remove the pizza or pick a later date.';
  if (text.includes('rbap:pizza')) return 'Please check your pizza order (it may be over the limit or not available right now).';
  return null;
}

/** Sends the form to Formspree in the background (no page change). Used only as a backup. */
async function formspreeBackup(form) {
  try {
    const res = await fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } });
    return res.ok;
  } catch { return false; }
}

/** Branded confirmation shown in place of the form. */
function showDone(form, email, heldLabels) {
  const heading = copyText(cat, 'done_heading', 'Request received. Your date is held!');
  const text = copyText(cat, 'done_text', 'We’ve held your date and sent a copy to {email}. We’ll email you shortly to confirm.').replaceAll('{email}', email);
  const panel = el('div', { class: 'rb-done', role: 'status', tabindex: '-1' },
    el('h3', {}, heading), el('p', {}, text),
    heldLabels.length ? el('ul', {}, ...heldLabels.map((label) => el('li', {}, label))) : null,
    el('button', { type: 'button', class: 'rb-button', onclick: () => form.closest('dialog')?.close() }, 'Close'));
  form.hidden = true;
  form.style.setProperty('display', 'none', 'important');
  form.after(panel);
  form.closest('dialog')?.addEventListener('close', () => { panel.remove(); form.hidden = false; form.style.removeProperty('display'); form.reset(); form.dispatchEvent(new Event('rbap:reset')); }, { once: true });
  panel.focus();
}

/** Saves the request (which holds the dates), sends the automatic emails, then shows the confirmation. */
async function sendRequest(form, button, statusEl, payload, heldLabels, onRejected) {
  // Membership (owner decision 2026-12-11): every booking joins the family as a free Member or Associate.
  payload.membership_accepted = !!form.elements.membership_ok?.checked;
  payload.membership_role = form.elements.membership_role?.value === 'member' ? 'member' : 'associate';
  button.disabled = true;
  statusEl.textContent = 'Sending…';
  let requestId = null;
  if (cat) {
    const { data, error } = await supabase.rpc('rbap_request_create', { p: payload });
    if (error) {
      const problem = requestError(error);
      if (problem) {
        statusEl.textContent = problem;
        button.disabled = false;
        onRejected?.();
        return;
      }
    } else {
      requestId = data;
    }
  }
  let emailed = false;
  if (requestId) {
    try {
      const { data } = await supabase.functions.invoke('rbap-notify', { body: { requestId, event: 'received' } });
      emailed = !!(data && data.owner);
    } catch { emailed = false; }
  }
  // Backup: make sure the owner hears about it even if the automatic email failed.
  if (!emailed && !(await formspreeBackup(form)) && !requestId) {
    statusEl.textContent = 'Sorry, something went wrong sending your request. Please try again or contact us.';
    button.disabled = false;
    return;
  }
  statusEl.textContent = '';
  button.disabled = false;
  showDone(form, payload.email, requestId ? heldLabels : []);
  onRejected?.(); // refresh the calendar so the held date now shows Booked
}

// ---------------------------------------------------------------------------
// Course enrollment
// ---------------------------------------------------------------------------
const form = document.querySelector('#rb-enrollment .rb-enrollment-form');
const calendar = document.querySelector('#rb-enrollment-calendar');
const selections = document.querySelector('#rb-enrollment-selections');
const offering = form.elements.offering;
const message = form.elements.message;
const students = form.elements.students;
const submit = form.querySelector('button[type="submit"]');
const sendStatus = el('p', { role: 'status', 'aria-live': 'polite' });
submit.after(sendStatus);
const preferred = new Map();
let picker = null;

const addonWrap = document.querySelector('#rb-addon');
const addonBox = addonWrap?.querySelector('input[type="checkbox"]');
const addonPrice = document.querySelector('#rb-addon-price');
const addonOn = () => !!(cat && cat.settings.addon_active && cat.settings.picnic_active);
if (addonOn() && addonPrice) addonPrice.textContent = ` (+${money(cat.settings.addon_price_cents)} for your group)`;

function updateAddon() {
  if (!addonWrap) return;
  const morning = [...preferred.keys()].some((start) => localHour(start) < 12);
  addonWrap.hidden = !(addonOn() && morning);
  if (addonWrap.hidden && addonBox) addonBox.checked = false;
}

const needed = () => Number(offering.selectedOptions[0]?.dataset.sessions) || 1;

function renderSelections() {
  updateAddon();
  const lines = [...preferred.keys()].sort().map((start) => preferred.get(start).label);
  if (addonBox?.checked) lines.push(`Picnic add-on after class: Yes (+${money(cat.settings.addon_price_cents)} for the group)`);
  const option = offering.selectedOptions[0];
  if (option?.dataset.price && preferred.size) {
    const total = Number(option.dataset.price) * (Number(students.value) || 1) + (addonBox?.checked ? cat.settings.addon_price_cents : 0);
    lines.push(`Quoted total: ${money(total)}`);
  }
  message.value = [...lines, REVIEW_LINE].join('\n');
  const need = needed();
  submit.disabled = preferred.size !== need;
  selections.replaceChildren();
  if (offering.value && need > 1) selections.append(el('p', { class: 'rb-pick-count' }, `Pick ${need} dates (${preferred.size} of ${need} picked).`));
  if (!preferred.size) return;

  const list = el('ul');
  for (const [start, { label }] of [...preferred].sort(([a], [b]) => a.localeCompare(b))) {
    list.append(el('li', {}, label, ' ', el('button', {
      type: 'button',
      'aria-label': 'Remove ' + label,
      onclick: () => { preferred.delete(start); renderSelections(); picker?.refresh(); },
    }, 'Remove')));
  }
  selections.append(el('strong', {}, need > 1 ? 'Your dates' : 'Your date'), list);
}
addonBox?.addEventListener('change', renderSelections);
students.addEventListener('input', renderSelections);

function loadCalendar() {
  preferred.clear();
  renderSelections();
  calendar.replaceChildren();
  picker = null;
  const event_type_id = offering.selectedOptions[0]?.dataset.event;
  if (!event_type_id) return;

  const month = el('div');
  calendar.append(month);
  picker = createSlotPicker({
    mount: month,
    tz: timezone,
    heading: copyText(cat, 'enroll_calendar_heading', 'Choose your date and time'),
    loadSlots: (from, to) => loadBlocks(event_type_id, from, to),
    isPicked: (slot) => preferred.has(slot.start_at),
    onPick(slot) {
      const need = needed();
      if (preferred.has(slot.start_at)) preferred.delete(slot.start_at);
      else {
        if (need === 1) preferred.clear();
        else if (preferred.size >= need) { sendStatus.textContent = `You’ve picked all ${need} dates. Remove one to choose a different date.`; return; }
        if ([...preferred.keys()].some((k) => localDay(k) === localDay(slot.start_at))) {
          sendStatus.textContent = 'Please pick a different day for each session.'; return;
        }
        preferred.set(slot.start_at, { label: formatWhen(slot.start_at, slot.end_at, timezone) });
      }
      sendStatus.textContent = '';
      renderSelections();
    },
  });
}

const steps = document.querySelector('#rb-offering-steps');
const subjects = new Map();
for (const option of [...offering.options].slice(1)) {
  const [subject, format] = option.textContent.split(' · ');
  if (!subjects.has(subject)) subjects.set(subject, []);
  subjects.get(subject).push({ format, value: option.value, option });
}

function subjectDetails(subject) {
  const disclosure = el('details', {}, el('summary', {}, 'View details'));
  const source = [...document.querySelectorAll('#rb-courses details')]
    .find((item) => item.querySelector('summary').textContent === subject);
  if (source) {
    for (const child of [...source.children].slice(1)) disclosure.append(child.cloneNode(true));
  }
  return disclosure;
}

function resetOffering() {
  offering.value = '';
  loadCalendar();
}

function showSubjects(moveFocus = false) {
  resetOffering();
  const heading = el('h3', { tabindex: '-1' }, copyText(cat, 'step_subject', 'Choose a subject'));
  const grid = el('div', { class: 'rb-offering-grid' });
  for (const [subject, formats] of subjects) {
    grid.append(el('article', { class: 'rb-offering-card' },
      el('button', { type: 'button', onclick: () => showFormats(subject, formats) }, subject),
      subjectDetails(subject)));
  }
  steps.replaceChildren(heading, grid);
  if (moveFocus) heading.focus();
}

function priceOf({ option, format }) {
  if (option.dataset.price) return Number(option.dataset.price) / 100;
  return Number(format.match(/\$(\d+)/)?.[1]);
}

function showFormats(subject, formats) {
  resetOffering();
  const heading = el('h3', { tabindex: '-1' }, copyText(cat, 'step_format', 'Choose a format'));
  const prices = formats.map(priceOf);
  const sessions = formats.map(({ option }) => Number(option.dataset.sessions) || (/four/i.test(option.textContent) ? 4 : 1));
  const difference = formats.length === 2 ? prices[0] * sessions[1] - prices[1] : 0;
  const cards = formats.map(({ format, value }, index) => el('button', {
    type: 'button',
    onclick: () => {
      offering.value = value;
      loadCalendar();
      const summary = el('h3', { tabindex: '-1', class: 'rb-selected-offering' }, '✓ Selected: ' + value);
      steps.replaceChildren(summary, el('button', {
        type: 'button', onclick: () => showFormats(subject, formats),
      }, 'Change selection'));
      summary.focus();
      summary.scrollIntoView({ block: 'nearest' });
    },
  }, format, index === 1 && difference > 0
    ? el('strong', { style: 'display:block;margin-top:.35rem' }, copyText(cat, 'savings_note', '{amount} less per student than four individual workshops').replace('{amount}', '$' + difference))
    : null));
  steps.replaceChildren(el('p', { class: 'rb-selected-offering' }, '✓ Selected subject: ' + subject),
    heading, el('div', { class: 'rb-offering-grid' }, cards),
    el('button', { type: 'button', onclick: () => showSubjects(true) }, 'Change subject'));
  if (prices[0] > 89 && !cat?.hidden.has('compare_note')) {
    steps.append(el('p', {}, copyText(cat, 'compare_note', 'This compares tuition totals. The four-session course includes one take-home system per student.')));
  }
  heading.focus();
  heading.scrollIntoView({ block: 'nearest' });
}

offering.closest('label').hidden = true;
offering.required = false;
form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!offering.value || !preferred.size || !form.reportValidity()) return;
  const option = offering.selectedOptions[0];
  if (form.elements.picnic_addon) form.elements.picnic_addon.value = addonBox?.checked ? 'Yes' : 'No';
  if (preferred.size !== needed()) return;
  sendRequest(form, submit, sendStatus, {
    kind: 'course',
    offering_id: option.dataset.offering,
    name: form.elements.name.value,
    email: form.elements.email.value,
    party_size: Number(students.value) || 1,
    picnic_addon: !!addonBox?.checked,
    preferred_starts: [...preferred.keys()],
  }, [...preferred.keys()].sort().map((k) => preferred.get(k).label), () => picker?.refresh());
});
form.addEventListener('rbap:reset', () => { showSubjects(); });
// "See more" on a shortened list.
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-rb-more]');
  if (!button) return;
  const list = document.getElementById(button.dataset.rbMore);
  const open = !list.classList.contains('is-open');
  list.classList.toggle('is-open', open);
  button.setAttribute('aria-expanded', String(open));
  button.textContent = open ? 'See less' : copyText(cat, 'see_more', 'See more');
});

// "Choose Dates" on a course card: open enrollment with that course already chosen.
document.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-rb-enroll]');
  if (!trigger) return;
  const subject = trigger.dataset.rbEnroll;
  const dialog = document.querySelector('#rb-enrollment');
  if (!subjects.has(subject) || !dialog) return;
  if (!dialog.open) {
    dialog.addEventListener('close', () => trigger.focus({ preventScroll: true }), { once: true });
    dialog.showModal();
  }
  showFormats(subject, subjects.get(subject));
});
for (const button of steps.querySelectorAll('[data-rb-subject]')) {
  const subject = button.textContent;
  button.addEventListener('click', () => showFormats(subject, subjects.get(subject)));
  button.parentElement.append(subjectDetails(subject));
}
loadCalendar();

// ---------------------------------------------------------------------------
// Private Picnic on the Farm
// ---------------------------------------------------------------------------
const picnicForm = document.querySelector('.rb-picnic-form');
if (picnicForm) setUpPicnic();

function setUpPicnic() {
  const cfg = cat?.settings;
  const ready = !!(cfg && cfg.picnic_active && cfg.picnic_event_type_id);
  document.querySelector('#rb-picnic-fallback').hidden = ready;
  picnicForm.hidden = !ready;
  if (!ready) return;

  const guests = picnicForm.elements.guests;
  const priceEl = document.querySelector('#rb-picnic-price');
  const totalEl = document.querySelector('#rb-picnic-total');
  const chosen = new Map();
  const list = document.querySelector('#rb-picnic-selections');
  const button = picnicForm.querySelector('button[type="submit"]');
  const statusEl = el('p', { role: 'status', 'aria-live': 'polite' });
  button.after(statusEl);
  guests.max = String(cfg.picnic_max_guests);
  priceEl.textContent = `${money(cfg.picnic_base_cents)} per group (up to ${cfg.picnic_included_guests} guests)`
    + (cfg.picnic_max_guests > cfg.picnic_included_guests
      ? ` · ${money(cfg.picnic_extra_guest_cents)} each additional guest, up to ${cfg.picnic_max_guests}` : '');
  // Pizza add-on (owner switch in Picnic & Groups). Needs notice so the dough can be made ahead.
  const pizzaBox = picnicForm.querySelector('.rb-pizza');
  const pizzaOn = !!(cfg.pizza_active && pizzaBox);
  const cheese = picnicForm.elements.pizza_cheese;
  const pepperoni = picnicForm.elements.pizza_pepperoni;
  const pizzaNote = picnicForm.querySelector('.rb-pizza-note');
  if (pizzaBox) pizzaBox.hidden = !pizzaOn;
  if (pizzaOn) {
    for (const input of [cheese, pepperoni]) input.max = String(cfg.pizza_max);
    // Wording follows the back-office settings: {notice} = the notice set in Picnic & Groups, {max} = pizza limit.
    const hours = Math.max(0, Number(cfg.pizza_notice_hours ?? 24));
    const notice = hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? '' : 's'}` : `${hours} hour${hours === 1 ? '' : 's'}`;
    for (const node of pizzaBox.querySelectorAll('[data-rbap-fill]')) {
      node.textContent = node.textContent.replaceAll('{notice}', notice).replaceAll('{max}', String(cfg.pizza_max));
    }
    picnicForm.querySelector('[data-pizza-price="cheese"]').textContent = `(${money(cfg.pizza_cheese_cents)})`;
    picnicForm.querySelector('[data-pizza-price="pepperoni"]').textContent = `(${money(cfg.pizza_pepperoni_cents)})`;
  }
  const count = (input) => Math.max(0, Math.floor(Number(input?.value) || 0));
  const pizzaCount = () => (pizzaOn ? count(cheese) + count(pepperoni) : 0);
  const pizzaTotal = () => (pizzaOn ? count(cheese) * cfg.pizza_cheese_cents + count(pepperoni) * cfg.pizza_pepperoni_cents : 0);
  const tooSoon = () => {
    const start = [...chosen.keys()][0];
    return !!start && new Date(start).getTime() < Date.now() + (cfg.pizza_notice_hours ?? 24) * 3600000;
  };
  const total = () => cfg.picnic_base_cents + Math.max(0, (Number(guests.value) || 1) - cfg.picnic_included_guests) * cfg.picnic_extra_guest_cents + pizzaTotal();

  function render() {
    if (pizzaOn) {
      const soon = tooSoon();
      for (const input of [cheese, pepperoni]) {
        input.disabled = soon;
        if (soon) input.value = '0';
      }
      pizzaNote.hidden = !soon || pizzaNote.hasAttribute('data-rbap-hidden');
      cheese.setCustomValidity(pizzaCount() > cfg.pizza_max ? `Up to ${cfg.pizza_max} pizzas per picnic.` : '');
    }
    totalEl.textContent = `Total for ${Number(guests.value) || 1} guest${Number(guests.value) === 1 ? '' : 's'}${pizzaCount() ? ' with pizza' : ''}: ${money(total())}`;
    const lines = [...chosen.keys()].sort().map((k) => chosen.get(k));
    const pizzaLine = pizzaCount() ? [`Pizza: ${count(cheese)} cheese, ${count(pepperoni)} pepperoni`] : [];
    picnicForm.elements.message.value = [...lines, `Guests: ${guests.value}`, ...pizzaLine, `Quoted total: ${money(total())}`, REVIEW_LINE].join('\n');
    button.disabled = chosen.size !== 1;
    list.replaceChildren();
    if (!chosen.size) return;
    const ul = el('ul');
    for (const [start, label] of [...chosen].sort(([a], [b]) => a.localeCompare(b))) {
      ul.append(el('li', {}, label, ' ', el('button', {
        type: 'button', 'aria-label': 'Remove ' + label,
        onclick: () => { chosen.delete(start); render(); picnicPicker.refresh(); },
      }, 'Remove')));
    }
    list.append(el('strong', {}, 'Your date'), ul);
  }
  guests.addEventListener('input', render);
  if (pizzaOn) for (const input of [cheese, pepperoni]) input.addEventListener('input', render);

  const mount = document.querySelector('#rb-picnic-calendar');
  const picnicPicker = createSlotPicker({
    mount,
    tz: timezone,
    heading: copyText(cat, 'picnic_calendar_heading', 'Choose your date'),
    loadSlots: (from, to) => loadBlocks(cfg.picnic_event_type_id, from, to),
    isPicked: (slot) => chosen.has(slot.start_at),
    onPick(slot) {
      if (chosen.has(slot.start_at)) chosen.delete(slot.start_at);
      else { chosen.clear(); chosen.set(slot.start_at, formatWhen(slot.start_at, slot.end_at, timezone)); }
      render();
    },
  });

  picnicForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!chosen.size || !picnicForm.reportValidity()) return;
    sendRequest(picnicForm, button, statusEl, {
      kind: 'picnic',
      name: picnicForm.elements.name.value,
      email: picnicForm.elements.email.value,
      party_size: Number(guests.value) || 1,
      pizza_cheese: pizzaOn ? count(cheese) : 0,
      pizza_pepperoni: pizzaOn ? count(pepperoni) : 0,
      preferred_starts: [...chosen.keys()],
    }, [...chosen.values()], () => picnicPicker.refresh());
  });
  picnicForm.addEventListener('rbap:reset', () => {
    chosen.clear();
    if (pizzaOn) { cheese.value = '0'; pepperoni.value = '0'; }
    render();
    picnicPicker.refresh();
  });
  render();
}


// ---------------------------------------------------------------------------
// Waitlist (owner decision 2026-12-11): saved to the back office, and the owner is still emailed.
// ---------------------------------------------------------------------------
for (const waitForm of document.querySelectorAll('.rb-waitlist form')) {
  waitForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const btn = waitForm.querySelector('button[type="submit"]');
    let note = waitForm.querySelector('.rb-waitlist-status');
    if (!note) { note = el('p', { class: 'rb-waitlist-status', role: 'status', 'aria-live': 'polite' }); btn.after(note); }
    btn.disabled = true;
    note.textContent = 'Sending…';
    const kind = /picnic/i.test(waitForm.elements.waitlist_for?.value || '') ? 'picnic' : 'course';
    const dialog = waitForm.closest('dialog');
    const courseLabel = dialog?.querySelector('select[name="offering"]')?.selectedOptions?.[0]?.textContent || '';
    let saved = false;
    try {
      const { error } = await supabase.rpc('rbap_waitlist_add', { p: {
        kind,
        name: waitForm.elements.name.value,
        email: waitForm.elements.email.value,
        wanted: waitForm.elements.wanted_dates.value,
        offering_label: kind === 'course' && courseLabel && !/^Select/.test(courseLabel) ? courseLabel : null,
      } });
      saved = !error;
    } catch { saved = false; }
    const emailed = await formspreeBackup(waitForm);
    btn.disabled = false;
    if (!saved && !emailed) { note.textContent = 'Sorry, something went wrong. Please try again or contact us.'; return; }
    waitForm.reset();
    note.textContent = copyText(cat, 'waitlist_done', 'You’re on the waitlist. We’ll email you if that date opens up.');
  });
}
