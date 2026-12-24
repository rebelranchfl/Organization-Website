// AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
// Pig Adventures booking on experiences.html (owner decisions 2026-12-23/24).
// One farm visit: about 1 hour, private, 1 to 4 people, every day at 10:00 a.m.
// Price comes from the back office (rbap_settings): $75 for one, $165 for 2 to 4; pig snack jars $5 each.
// The request holds the date right away (rbap_request_create, kind "visit"); the family and the owner get the
// automatic email (rbap-notify). If that email can't be sent, the form also goes to the owner through Formspree.
// The database recalculates the price; the total on the page is only shown to the family.

import { supabase } from '../supabase-client.js';
import { createSlotPicker, el, formatWhen } from './booking-common.js';

const timezone = 'America/New_York';
const form = document.getElementById('pig-form');
const closed = document.getElementById('pig-closed');
const money = (c) => '$' + (c / 100).toFixed(c % 100 ? 2 : 0);

async function loadSettings() {
  const { data, error } = await supabase.from('rbap_settings')
    .select('visit_active, visit_event_type_id, visit_one_cents, visit_group_cents, visit_max_people, snack_jar_cents, snack_jar_max')
    .eq('id', true).maybeSingle();
  return error ? null : data;
}

function requestError(error) {
  const text = error?.message || '';
  if (text.includes('rbap:slot')) return 'That date was just booked or is no longer open. Please choose another.';
  if (text.includes('rbap:limit')) return 'We already have several requests from this email today. Please contact us and we’ll help.';
  if (text.includes('rbap:email')) return 'Please enter a valid email address.';
  if (text.includes('rbap:name')) return 'Please enter your name.';
  if (text.includes('rbap:party')) return 'Please check the number of people (1 to 4).';
  if (text.includes('rbap:snacks')) return 'Please check the number of snack jars.';
  if (text.includes('rbap:times') || text.includes('rbap:count')) return 'Please choose your date.';
  if (text.includes('rbap:membership')) return 'Please tick the membership box to continue (it’s free).';
  if (text.includes('rbap:offering')) return 'Online booking is closed right now. Please contact us to book.';
  return null;
}

async function formspreeBackup() {
  try {
    const res = await fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } });
    return res.ok;
  } catch { return false; }
}

async function start() {
  if (!form) return;
  const cfg = await loadSettings().catch(() => null);
  if (!cfg || !cfg.visit_active || !cfg.visit_event_type_id) {
    form.hidden = true;
    if (closed) closed.hidden = false;
    return;
  }
  const people = form.elements.people;
  const jars = form.elements.snack_jars;
  people.max = String(cfg.visit_max_people);
  jars.max = String(cfg.snack_jar_max);
  const totalEl = document.getElementById('pig-total');
  const chosenEl = document.getElementById('pig-chosen');
  const statusEl = form.querySelector('.pig-status');
  const button = form.querySelector('button[type="submit"]');
  const chosen = new Map();

  const count = (input, max) => Math.min(max, Math.max(0, Math.floor(Number(input.value) || 0)));
  const visitCents = () => (count(people, cfg.visit_max_people) <= 1 ? cfg.visit_one_cents : cfg.visit_group_cents);
  const total = () => visitCents() + count(jars, cfg.snack_jar_max) * cfg.snack_jar_cents;

  function render() {
    const n = Math.max(1, count(people, cfg.visit_max_people));
    const j = count(jars, cfg.snack_jar_max);
    const when = [...chosen.values()][0];
    totalEl.replaceChildren(
      el('span', {}, `Pig Adventures, ${n} ${n === 1 ? 'person' : 'people'}: ${money(visitCents())}`),
      j ? el('br') : '', j ? el('span', {}, `Snack jars × ${j}: ${money(j * cfg.snack_jar_cents)}`) : '',
      el('br'), el('strong', {}, `Total: ${money(total())}`),
      when ? el('br') : '', when ? el('span', {}, when) : '');
    form.elements.message.value = [when || '', `People: ${n}`, `Snack jars: ${j}`, `Quoted total: ${money(total())}`,
      'Review and confirm: https://rebelranchministries.org/booking-admin.html (RBAP Requests tab)'].join('\n');
    button.disabled = chosen.size !== 1;
    chosenEl.replaceChildren();
    if (!chosen.size) return;
    const [startAt, label] = [...chosen][0];
    chosenEl.append(el('strong', {}, 'Your date'), el('ul', {}, el('li', {}, label, ' ',
      el('button', { type: 'button', 'aria-label': 'Remove ' + label, onclick: () => { chosen.delete(startAt); render(); picker.refresh(); } }, 'Remove'))));
  }

  const picker = createSlotPicker({
    mount: document.getElementById('pig-calendar'),
    tz: timezone,
    heading: 'Choose your date',
    loadSlots: async (from, to) => {
      const { data, error } = await supabase.rpc('rbap_day_blocks', { p_event_type_id: cfg.visit_event_type_id, p_from: from, p_to: to });
      if (error || !Array.isArray(data)) throw new Error('The calendar could not load. Please try again.');
      return data.map((b) => ({ start_at: b.start_at, end_at: b.end_at, status: b.status })).sort((a, b) => a.start_at.localeCompare(b.start_at));
    },
    isPicked: (slot) => chosen.has(slot.start_at),
    onPick(slot) {
      if (chosen.has(slot.start_at)) chosen.delete(slot.start_at);
      else { chosen.clear(); chosen.set(slot.start_at, formatWhen(slot.start_at, slot.end_at, timezone)); }
      render();
    },
  });

  people.addEventListener('input', render);
  jars.addEventListener('input', render);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (chosen.size !== 1 || !form.reportValidity()) return;
    button.disabled = true;
    statusEl.textContent = 'Sending…';
    const labels = [...chosen.values()];
    const { data: requestId, error } = await supabase.rpc('rbap_request_create', { p: {
      kind: 'visit',
      name: form.elements.name.value,
      email: form.elements.email.value,
      party_size: Math.max(1, count(people, cfg.visit_max_people)),
      snack_jars: count(jars, cfg.snack_jar_max),
      preferred_starts: [...chosen.keys()],
      membership_accepted: !!form.elements.membership_ok?.checked,
      membership_role: form.elements.membership_role?.value === 'member' ? 'member' : 'associate',
    } });
    if (error) {
      const problem = requestError(error);
      if (problem) {
        statusEl.textContent = problem;
        button.disabled = false;
        if (error.message?.includes('rbap:slot')) { chosen.clear(); render(); picker.refresh(); }
        return;
      }
    }
    let emailed = false;
    if (requestId) {
      try {
        const { data } = await supabase.functions.invoke('rbap-notify', { body: { requestId, event: 'received' } });
        emailed = !!(data && data.owner);
      } catch { emailed = false; }
    }
    if (!emailed && !(await formspreeBackup()) && !requestId) {
      statusEl.textContent = 'Sorry, something went wrong sending your request. Please try again or contact us.';
      button.disabled = false;
      return;
    }
    const email = form.elements.email.value;
    const panel = el('div', { class: 'card rb-done', role: 'status', tabindex: '-1' },
      el('h3', {}, 'Request received. Your date is held!'),
      el('p', {}, `We’ve held your date and sent a copy to ${email}. We’ll email you shortly to confirm.`),
      el('ul', {}, ...labels.map((label) => el('li', {}, label))));
    form.hidden = true;
    form.after(panel);
    panel.focus();
  });

  render();
}

start();
