// AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
// Loads the Roots, Boots & Animal Poops courses, prices, picnic settings and page wording that
// the owner edits in booking-admin.html, and applies them to the page. The HTML already holds
// the same content, so if the database cannot be reached the page still works as written.

import { supabase } from '../supabase-client.js';
import { el } from './booking-common.js';

export const money = (cents) => '$' + (cents / 100).toFixed(cents % 100 ? 2 : 0);

export async function loadCatalog() {
  const [subjects, offerings, settings, copyFull] = await Promise.all([
    supabase.from('rbap_subjects').select('*').eq('active', true).order('sort_order').order('name'),
    supabase.from('rbap_offerings').select('*').eq('active', true).order('sort_order'),
    supabase.from('rbap_settings').select('*').eq('id', true).maybeSingle(),
    supabase.from('rbap_copy').select('key,value,hidden'),
  ]);
  // Before the 2026-12-10 update the "hidden" column does not exist yet: read without it.
  const copy = copyFull.error ? await supabase.from('rbap_copy').select('key,value') : copyFull;
  const err = [subjects, offerings, settings, copy].find((r) => r.error)?.error;
  if (err || !settings.data || !subjects.data?.length) return null;
  return {
    subjects: subjects.data.map((s) => ({ ...s, offerings: offerings.data.filter((o) => o.subject_id === s.id) }))
      .filter((s) => s.offerings.length),
    // Labs stand on their own (no subject): shown in the Tuition & Fee Schedule and course details, the PEP documents (2026-12-24).
    labs: offerings.data.filter((o) => !o.subject_id && o.kind === 'lab'),
    settings: settings.data,
    copy: Object.fromEntries(copy.data.map((c) => [c.key, c.value])),
    hidden: new Set((copy.data || []).filter((c) => c.hidden).map((c) => c.key)),
  };
}

/** Wording from the back office, or the built-in fallback. */
export const copyText = (cat, key, fallback) => (cat && cat.copy[key] && !cat.hidden?.has(key) ? cat.copy[key] : fallback);

const paragraphs = (text) => String(text || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

export function optionLabel(subject, offering) {
  return `${subject.name} · ${offering.format} (${money(offering.price_cents)} ${offering.price_unit})`;
}

/** Writes the database content into the page. */
export function applyCatalog(cat) {
  for (const node of document.querySelectorAll('[data-rbap-copy]')) {
    const key = node.dataset.rbapCopy;
    if (cat.hidden.has(key)) {
      // Hide the whole link or button when only its label was marked hidden.
      const target = node.tagName === 'SPAN' && node.parentElement.closest('a,button') ? node.parentElement.closest('a,button') : node;
      target.hidden = true;
      target.setAttribute('data-rbap-hidden', '');
      continue;
    }
    const value = cat.copy[key];
    if (value != null && value !== '') node.textContent = value;
  }
  // Owner-editable link addresses (Page Wording). Only https links are used.
  for (const link of document.querySelectorAll('[data-rbap-href]')) {
    const key = link.dataset.rbapHref;
    if (cat.hidden.has(key)) { link.closest('p')?.setAttribute('hidden', ''); continue; }
    const url = String(cat.copy[key] || '').trim();
    if (/^https:\/\/\S+$/.test(url)) link.href = url;
  }
  for (const list of document.querySelectorAll('[data-rbap-list]')) {
    if (cat.hidden.has(list.dataset.rbapList)) { list.hidden = true; list.setAttribute('data-rbap-hidden', ''); continue; }
    const lines = String(cat.copy[list.dataset.rbapList] || '').split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length) list.replaceChildren(...lines.map((line) => el('li', {}, line)));
  }

  const showBios = !!cat.settings.show_bios;
  for (const link of document.querySelectorAll('[data-rbap-bios]')) {
    if (!cat.hidden.has(link.dataset.rbapCopy)) link.hidden = !showBios;
  }

  const intro = cat.subjects.flatMap((s) => s.offerings.filter((o) => o.sessions === 1)).map((o) => o.price_cents);
  if (intro.length) for (const node of document.querySelectorAll('[data-rbap-from-price]')) node.textContent = money(Math.min(...intro));

  const course = cat.subjects.flatMap((s) => s.offerings.filter((o) => o.sessions === 4)).map((o) => o.price_cents);
  if (course.length) for (const node of document.querySelectorAll('[data-rbap-course-price]')) node.textContent = money(Math.min(...course));

  const st = cat.settings;
  if (st.picnic_active) {
    const price = `${money(st.picnic_base_cents)} per group (up to ${st.picnic_included_guests} guests)`
      + (st.picnic_max_guests > st.picnic_included_guests ? ` · ${money(st.picnic_extra_guest_cents)} each additional guest, up to ${st.picnic_max_guests}` : '');
    for (const node of document.querySelectorAll('[data-rbap-picnic-price]')) node.textContent = price;
  }

  const cards = document.querySelector('#rb-course-cards');
  cards?.replaceChildren(...cat.subjects.map((s) => {
    const from = Math.min(...s.offerings.map((o) => o.price_cents));
    const unit = s.offerings.find((o) => o.price_cents === from)?.price_unit || 'per student';
    return el('article', { class: 'rb-course-card' },
      el('h3', {}, s.name),
      paragraphs(s.description)[0] && !cat.hidden.has('card_details') ? el('details', { class: 'rb-course-more' }, el('summary', {}, copyText(cat, 'card_details', 'Details')), el('p', {}, paragraphs(s.description)[0])) : null,
      el('p', { class: 'rb-course-price' }, 'From ', el('strong', {}, money(from)), ' ' + unit),
      // Classes are not booked online (DEC-033, DEC-040): until dates are set the button asks for information.
      el('a', { class: 'rb-button', href: 'contact.html?about=' + encodeURIComponent(s.name) }, copyText(cat, 'card_button', 'Request Info') + ' ', el('span', { 'aria-hidden': 'true' }, '→')));
  }));

  const links = (name) => el('div', { class: 'rb-learning-links' },
    el('a', { href: '#rb-tuition', 'data-rb-dialog': '', 'aria-haspopup': 'dialog' }, cat.copy.tuition_heading || 'Tuition & Fee Schedule'),
    cat.settings.show_bios
      ? el('a', { href: '#rb-bios', 'data-rb-subject': name, 'data-rb-dialog': '', 'aria-haspopup': 'dialog' }, cat.copy.bios_heading || 'Instructor Bios')
      : null);

  const labs = cat.labs || [];
  const courses = document.querySelector('#rb-courses-list');
  courses?.replaceChildren(...cat.subjects.map((s) => el('details', { name: 'rb-course' },
    el('summary', {}, s.name), ...paragraphs(s.description).map((p) => el('p', {}, p)), links(s.name))),
    ...labs.map((o) => el('details', { name: 'rb-course' },
      el('summary', {}, o.title || o.format), ...paragraphs(o.description).map((p) => el('p', {}, p)), links(o.title || o.format))));

  const tuition = document.querySelector('#rb-tuition-list');
  tuition?.replaceChildren(...cat.subjects.map((s) => el('article', {}, el('h3', {}, s.name),
    el('dl', {}, ...s.offerings.map((o) => el('div', {}, el('dt', {}, o.short_label || o.format), el('dd', {}, money(o.price_cents))))))),
    ...labs.map((o) => el('article', {}, el('h3', {}, o.title || o.format),
      el('dl', {}, el('div', {}, el('dt', {}, o.format), el('dd', {}, `${money(o.price_cents)} ${o.price_unit}`))))));

  const bios = document.querySelector('#rb-bios-list');
  bios?.replaceChildren(...cat.subjects.filter((s) => s.instructor_bio || s.instructor_name).map((s) => el('details', { name: 'rb-instructor' },
    el('summary', {}, s.name),
    s.instructor_photo_url ? el('img', { class: 'rb-bio-photo', src: s.instructor_photo_url, alt: s.instructor_name ? `Photo of ${s.instructor_name}` : 'Instructor photo', loading: 'lazy', width: '160', height: '160' }) : null,
    s.instructor_name ? el('p', {}, el('strong', {}, s.instructor_name)) : null,
    ...paragraphs(s.instructor_bio).map((p) => el('p', {}, p)))));

  const select = document.querySelector('#rb-enrollment select[name="offering"]');
  if (select) {
    select.replaceChildren(el('option', { value: '' }, 'Select an offering'));
    for (const s of cat.subjects) {
      for (const o of s.offerings) {
        const label = optionLabel(s, o);
        select.append(el('option', {
          value: label,
          'data-event': s.event_type_id || '',
          'data-offering': o.id,
          'data-price': String(o.price_cents),
          'data-sessions': String(o.sessions),
        }, label));
      }
    }
  }

  const grid = document.querySelector('#rb-offering-steps .rb-offering-grid');
  grid?.replaceChildren(...cat.subjects.map((s) => el('article', { class: 'rb-offering-card' },
    el('button', { type: 'button', 'data-rb-subject': '' }, s.name))));

  const students = document.querySelector('#rb-enrollment input[name="students"]');
  if (students) students.max = String(cat.settings.max_students);
}
