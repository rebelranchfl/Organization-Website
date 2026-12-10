// AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
// Enrollment and Private Picnic requests on roots-boots-animal-poops.html.
// Courses, prices, picnic pricing, hours and wording come from the back office (rbap-catalog.js).
// Each request is saved for the owner's Requests tab and also emailed through Formspree.

import { supabase } from '../supabase-client.js';
import { callBooking, createSlotPicker, el, formatWhen } from './booking-common.js';
import { applyCatalog, copyText, loadCatalog, money } from './rbap-catalog.js';

const timezone = 'America/New_York';
const REVIEW_LINE = 'Review and confirm: https://rebelranchministries.org/booking-admin.html (RBAP Requests tab)';
let cat = null;
try {
  cat = await loadCatalog();
  if (cat) applyCatalog(cat);
} catch { cat = null; }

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
  if (text.includes('rbap:times')) return 'Please choose at least one time.';
  return null; // anything else: still send the email request
}

/** Saves the request (when the back office is connected), then sends the email form. */
async function sendRequest(form, button, statusEl, payload, onRejected) {
  if (cat) {
    button.disabled = true;
    statusEl.textContent = 'Sending…';
    const { error } = await supabase.rpc('rbap_request_create', { p: payload });
    const problem = error ? requestError(error) : null;
    if (problem) {
      statusEl.textContent = problem;
      button.disabled = false;
      onRejected?.();
      return;
    }
  }
  HTMLFormElement.prototype.submit.call(form);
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
  submit.disabled = preferred.size === 0;
  selections.replaceChildren();
  if (!preferred.size) return;

  const list = el('ul');
  for (const [start, { label }] of [...preferred].sort(([a], [b]) => a.localeCompare(b))) {
    list.append(el('li', {}, label, ' ', el('button', {
      type: 'button',
      'aria-label': 'Remove ' + label,
      onclick: () => { preferred.delete(start); renderSelections(); picker?.refresh(); },
    }, 'Remove')));
  }
  selections.append(el('strong', {}, 'Your preferred times'), list);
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
    heading: cat?.copy.enroll_calendar_heading || 'Choose preferred dates and times',
    loadSlots: (from, to) => loadBlocks(event_type_id, from, to),
    isPicked: (slot) => preferred.has(slot.start_at),
    onPick(slot) {
      if (preferred.has(slot.start_at)) preferred.delete(slot.start_at);
      else preferred.set(slot.start_at, { label: formatWhen(slot.start_at, slot.end_at, timezone) });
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
  sendRequest(form, submit, sendStatus, {
    kind: 'course',
    offering_id: option.dataset.offering,
    name: form.elements.name.value,
    email: form.elements.email.value,
    party_size: Number(students.value) || 1,
    picnic_addon: !!addonBox?.checked,
    preferred_starts: [...preferred.keys()],
  }, () => picker?.refresh());
});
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
  const total = () => cfg.picnic_base_cents + Math.max(0, (Number(guests.value) || 1) - cfg.picnic_included_guests) * cfg.picnic_extra_guest_cents;

  function render() {
    totalEl.textContent = `Total for ${Number(guests.value) || 1} guest${Number(guests.value) === 1 ? '' : 's'}: ${money(total())}`;
    const lines = [...chosen.keys()].sort().map((k) => chosen.get(k));
    picnicForm.elements.message.value = [...lines, `Guests: ${guests.value}`, `Quoted total: ${money(total())}`, REVIEW_LINE].join('\n');
    button.disabled = chosen.size === 0;
    list.replaceChildren();
    if (!chosen.size) return;
    const ul = el('ul');
    for (const [start, label] of [...chosen].sort(([a], [b]) => a.localeCompare(b))) {
      ul.append(el('li', {}, label, ' ', el('button', {
        type: 'button', 'aria-label': 'Remove ' + label,
        onclick: () => { chosen.delete(start); render(); picnicPicker.refresh(); },
      }, 'Remove')));
    }
    list.append(el('strong', {}, 'Your preferred dates'), ul);
  }
  guests.addEventListener('input', render);

  const mount = document.querySelector('#rb-picnic-calendar');
  const picnicPicker = createSlotPicker({
    mount,
    tz: timezone,
    heading: cat.copy.picnic_calendar_heading || 'Choose preferred dates',
    loadSlots: (from, to) => loadBlocks(cfg.picnic_event_type_id, from, to),
    isPicked: (slot) => chosen.has(slot.start_at),
    onPick(slot) {
      if (chosen.has(slot.start_at)) chosen.delete(slot.start_at);
      else chosen.set(slot.start_at, formatWhen(slot.start_at, slot.end_at, timezone));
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
      preferred_starts: [...chosen.keys()],
    }, () => picnicPicker.refresh());
  });
  render();
}

