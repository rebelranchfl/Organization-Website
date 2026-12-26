// AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
// Back-office tabs for Roots, Boots & Animal Poops: Courses & Prices, Picnic & Groups,
// Page Wording, and Requests. Loaded by admin.js. Database RLS (private.is_admin()) is the
// security boundary; these screens only present the data.

import { supabase } from '../supabase-client.js';
import { el, formatWhen } from './booking-common.js';

const dollars = (cents) => (cents == null ? '' : (cents / 100).toFixed(2));
const toCents = (value) => Math.round(Number(String(value).replace(/[$,\s]/g, '')) * 100);
const money = (cents) => '$' + (cents / 100).toFixed(cents % 100 ? 2 : 0);

/** Converts a date + time typed in the ranch time zone to an ISO instant. */
function zonedIso(date, time, tz) {
  const guess = new Date(`${date}T${time}:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(guess).map((p) => [p.type, p.value]));
  const seen = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return new Date(guess.getTime() + (guess.getTime() - seen)).toISOString();
}

export function registerRbapAdmin(ctx) {
  const { renderers, $, msg, fail, field, input, checkbox, db, tz } = ctx;
  const rb = { subjects: [], offerings: [], settings: null, copy: [], requests: [] };

  async function load() {
    const results = await Promise.all([
      supabase.from('rbap_subjects').select('*').order('sort_order').order('name'),
      supabase.from('rbap_offerings').select('*').order('sort_order'),
      supabase.from('rbap_settings').select('*').eq('id', true).maybeSingle(),
      supabase.from('rbap_copy').select('*').order('sort_order'),
      supabase.from('rbap_requests').select('*').order('created_at', { ascending: false }).limit(200),
    ]);
    const err = results.find((r) => r.error)?.error;
    if (err) throw err;
    [rb.subjects, rb.offerings, rb.settings, rb.copy, rb.requests] = results.map((r) => r.data);
  }

  const notReady = (panel, error) => panel.replaceChildren(
    el('h2', {}, 'Not set up yet'),
    el('p', { class: 'muted' }, 'These settings need the 2026-12-09 database update (rbap_back_office_catalog_and_day_blocks). Once it is applied, this tab works.'),
    el('p', { class: 'muted' }, error?.message || ''));

  function withData(panelId, render) {
    return async () => {
      const panel = $(panelId);
      panel.replaceChildren(el('p', { class: 'muted' }, 'Loading…'));
      try {
        await load();
        if (!rb.settings) return notReady(panel);
        render(panel);
      } catch (e) {
        notReady(panel, e);
      }
    };
  }
  async function save(promise, okText, rerender) {
    const { error } = await promise;
    if (error) return fail(error);
    await rerender();
    msg(okText, 'success');
  }

  const typeSelect = (value, blankLabel = 'Choose a booking type') => {
    const select = el('select', {}, el('option', { value: '' }, blankLabel));
    for (const t of db.types) select.append(el('option', { value: t.id }, t.name + (t.active ? '' : ' (direct booking off)')));
    select.value = value || '';
    return select;
  };

  // -------------------------------------------------------------------------
  // Courses & Prices
  // -------------------------------------------------------------------------
  // Catalog categories (2026-12-19, decisions DEC-001/006/007/018 in rrm_operations.compliance_decisions).
  // The PEP route is internal: it is never shown on the website.
  const KINDS = [['activity', 'Activity'], ['course', 'Course'], ['lab', 'Lab'], ['kit', 'Take-home kit'], ['experience', 'Experience']];
  const LEVELS = [['', '—'], ['explore', 'Explore'], ['learn', 'Learn'], ['hands_on', 'Hands-On'], ['lab', 'Lab'], ['kit', 'Kit'], ['experience', 'Experience']];
  // Which website door an offering belongs to (DEC-022). Internal.
  const AUDIENCES = [['', '—'], ['homeschool', 'Homeschool'], ['little_ones', 'Little Ones'], ['families', 'Families'],
    ['college', 'College / friends'], ['reconnect', 'Reconnect (1 or 2)'], ['couples', 'Couples'],
    ['learn_to_farm', 'Learn to Live It'], ['gifts', 'Gifts'], ['groups', 'Groups / co-ops']];
  const PEP_TAGS = [
    ['heip_activity', 'HEIP activity'], ['heip_course', 'HEIP course'], ['lab_fee', 'Lab fee'],
    ['elective_equipment', 'Elective equipment (kit)'], ['subscription_kit', 'Subscription kit'], ['none', 'Not PEP'],
  ];
  const choice = (pairs, value) => {
    const select = el('select', {}, ...pairs.map(([v, label]) => el('option', { value: v }, label)));
    select.value = value ?? pairs[0][0];
    return select;
  };

  function offeringRow(o, subject, rerender = renderers.rbcourses) {
    const standalone = !subject;
    const v = o || {
      title: '', description: '', format: '', short_label: '', price_cents: null, price_unit: 'per student', sessions: 1,
      sort_order: 10, active: false, kind: standalone ? 'activity' : 'course', level: '', pep_tag: 'none', invoice_wording: '',
      audience: '', included_people: null, extra_person_cents: null, max_people: null,
    };
    const f = {
      title: input({ type: 'text', value: v.title || '', maxlength: '120' }),
      description: el('textarea', {}, v.description || ''),
      format: input({ type: 'text', value: v.format, maxlength: '120' }),
      short_label: input({ type: 'text', value: v.short_label || '', maxlength: '60', placeholder: 'Shown in the tuition table' }),
      price: input({ type: 'text', inputmode: 'decimal', value: dollars(v.price_cents), placeholder: 'Not priced yet' }),
      unit: input({ type: 'text', value: v.price_unit, maxlength: '40' }),
      sessions: input({ type: 'number', min: '1', max: '52', value: v.sessions }),
      sort: input({ type: 'number', value: v.sort_order }),
      kind: choice(KINDS, v.kind),
      level: choice(LEVELS, v.level || ''),
      pep: choice(PEP_TAGS, v.pep_tag),
      invoice: input({ type: 'text', value: v.invoice_wording || '', maxlength: '200', placeholder: 'Home Education Instructional Program tuition — …' }),
      audience: choice(AUDIENCES, v.audience || ''),
      included: input({ type: 'number', min: '1', max: '50', value: v.included_people ?? '', placeholder: 'e.g. 4' }),
      extra: input({ type: 'text', inputmode: 'decimal', value: dollars(v.extra_person_cents), placeholder: 'No extra guests' }),
      maxPeople: input({ type: 'number', min: '1', max: '50', value: v.max_people ?? '' }),
    };
    const active = checkbox(standalone ? 'Shown on the website' : 'Shown', v.active);
    const label = o ? (o.title || o.format) : 'this offering';
    const saveBtn = el('button', { class: 'btn primary', type: 'button' }, o ? 'Save' : (standalone ? 'Add offering' : 'Add format'));
    saveBtn.addEventListener('click', () => {
      if (standalone && !f.title.value.trim()) return msg('Please enter the offering name.', 'error');
      if (!f.format.value.trim()) return msg('Please enter the format (for example "Lab session").', 'error');
      const priceText = f.price.value.trim();
      const cents = priceText ? toCents(priceText) : null;
      if (cents !== null && (!Number.isFinite(cents) || cents < 0)) return msg('Please enter a price like 75 or 75.00, or leave it empty.', 'error');
      if (active.box.checked && cents === null) return msg('Add a price before switching this on. Offerings without a price stay hidden.', 'error');
      const extraText = f.extra.value.trim();
      const extraCents = extraText ? toCents(extraText) : null;
      if (extraCents !== null && (!Number.isFinite(extraCents) || extraCents < 0)) return msg('Please enter the extra-person price like 25 or 25.00, or leave it empty.', 'error');
      const included = f.included.value ? Number(f.included.value) : null;
      const maxPeople = f.maxPeople.value ? Number(f.maxPeople.value) : null;
      if (included && maxPeople && maxPeople < included) return msg('The most people allowed must be at least the number the price covers.', 'error');
      const row = {
        subject_id: subject ? subject.id : null,
        title: standalone ? f.title.value.trim() : (o?.title ?? null),
        description: standalone ? (f.description.value.trim() || null) : (o?.description ?? null),
        format: f.format.value.trim(), short_label: f.short_label.value.trim() || null,
        price_cents: cents, price_unit: f.unit.value.trim() || 'per student', sessions: Number(f.sessions.value) || 1,
        sort_order: Number(f.sort.value) || 0, active: active.box.checked,
        kind: f.kind.value, level: f.level.value || null, pep_tag: f.pep.value, invoice_wording: f.invoice.value.trim() || null,
        audience: f.audience.value || null, included_people: included, extra_person_cents: extraCents, max_people: maxPeople,
      };
      save(o ? supabase.from('rbap_offerings').update(row).eq('id', o.id) : supabase.from('rbap_offerings').insert(row),
        o ? 'Saved.' : 'Added.', rerender);
    });
    const controls = [active.label, saveBtn];
    if (o) {
      controls.push(el('button', {
        class: 'btn danger', type: 'button',
        onclick: () => {
          const where = subject ? ` from ${subject.name}` : '';
          if (confirm(`Delete "${label}"${where}?`)) save(supabase.from('rbap_offerings').delete().eq('id', o.id), 'Deleted.', rerender);
        },
      }, 'Delete'));
    }
    return el('div', { class: 'detail' },
      standalone ? el('h3', {}, o ? (o.title + (o.active ? '' : (o.price_cents == null ? ' — not priced yet' : ' — not ready'))) : 'New offering') : null,
      el('div', { class: 'form-grid' },
        standalone ? field('Offering name', f.title) : null,
        field('Format', f.format), field('Short label', f.short_label), field('Price ($)', f.price),
        field('Price unit', f.unit), field('Sessions', f.sessions), field('Display order', f.sort),
        field('Type', f.kind), field('Level', f.level), field('Website door (internal)', f.audience),
        field('People the price covers', f.included), field('Each extra person ($)', f.extra), field('Most people allowed', f.maxPeople),
        field('PEP payment route (internal — never shown on the website)', f.pep),
        field('Invoice line wording', f.invoice, 'wide'),
        standalone ? field('Description', f.description, 'wide') : null),
      el('div', { class: 'actions' }, ...controls));
  }

  function standaloneBlock() {
    const list = rb.offerings.filter((x) => !x.subject_id);
    const slot = el('div', {});
    return el('div', { class: 'panel' },
      el('h3', {}, 'Offerings not tied to one course (experiences, Explore, labs, by-request)'),
      el('p', { class: 'muted' }, 'Set a price, then switch on "Ready". These are not listed on the website yet — that comes with the website update. Lab fees are their own line on an invoice; a family can book a lab alone or with a class.'),
      ...list.map((o) => offeringRow(o, null)),
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => slot.replaceChildren(offeringRow(null, null)) }, 'Add an offering')),
      slot);
  }

  function subjectBlock(s) {
    const v = s || { name: '', description: '', instructor_name: '', instructor_bio: '', event_type_id: null, sort_order: (rb.subjects.at(-1)?.sort_order ?? 0) + 10, active: true };
    const f = {
      name: input({ type: 'text', value: v.name, maxlength: '120' }),
      description: el('textarea', {}, v.description || ''),
      instructor: input({ type: 'text', value: v.instructor_name || '', maxlength: '120' }),
      bio: el('textarea', { rows: '8' }, v.instructor_bio || ''),
      type: typeSelect(v.event_type_id),
      sort: input({ type: 'number', value: v.sort_order }),
    };
    const active = checkbox('Shown on the website', v.active);
    const saveBtn = el('button', { class: 'btn primary', type: 'button' }, s ? 'Save course' : 'Add course');
    saveBtn.addEventListener('click', () => {
      if (!f.name.value.trim()) return msg('Please enter the course name.', 'error');
      const row = {
        name: f.name.value.trim(), description: f.description.value.trim() || null,
        instructor_name: f.instructor.value.trim() || null, instructor_bio: f.bio.value.trim() || null,
        event_type_id: f.type.value || null, sort_order: Number(f.sort.value) || 0, active: active.box.checked,
      };
      save(s ? supabase.from('rbap_subjects').update(row).eq('id', s.id) : supabase.from('rbap_subjects').insert(row),
        s ? 'Course saved.' : 'Course added. Now add its formats and prices.', renderers.rbcourses);
    });
    const parts = [
      el('h3', {}, s ? s.name + (s.active ? '' : ' — hidden') : 'New course'),
      el('div', { class: 'form-grid' },
        field('Course name', f.name),
        field('Booking type (its Weekly Hours set this course’s times)', f.type),
        field('Display order (lower first)', f.sort),
        field('Course description (shown on the website)', f.description, 'wide'),
        field('Instructor name', f.instructor),
        field('Instructor bio (leave a blank line between paragraphs)', f.bio, 'wide')),
      el('div', { class: 'actions' }, active.label, saveBtn,
        s ? el('button', {
          class: 'btn danger', type: 'button',
          onclick: () => { if (confirm(`Delete "${s.name}" and its prices? To keep it for later, untick "Shown on the website" instead.`)) save(supabase.from('rbap_subjects').delete().eq('id', s.id), 'Course deleted.', renderers.rbcourses); },
        }, 'Delete course') : null),
    ];
    if (s) {
      parts.push(photoControls(s));
      parts.push(el('h3', {}, 'Formats & prices'));
      for (const o of rb.offerings.filter((x) => x.subject_id === s.id)) parts.push(offeringRow(o, s));
      const slot = el('div', {});
      parts.push(el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => slot.replaceChildren(offeringRow(null, s)) }, 'Add a format')), slot);
    }
    return el('div', { class: 'panel' }, ...parts);
  }

  const PHOTO_BUCKET = 'rbap-instructor-photos';
  function photoControls(s) {
    const file = input({ type: 'file', accept: 'image/png,image/jpeg,image/webp' });
    const upload = el('button', { class: 'btn', type: 'button' }, s.instructor_photo_url ? 'Replace photo' : 'Upload photo');
    upload.addEventListener('click', async () => {
      const chosen = file.files?.[0];
      if (!chosen) return msg('Choose a photo first (PNG, JPG or WebP, up to 5 MB).', 'error');
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(chosen.type)) return msg('Please choose a PNG, JPG or WebP photo.', 'error');
      if (chosen.size > 5 * 1024 * 1024) return msg('That photo is over 5 MB. Please choose a smaller one.', 'error');
      upload.disabled = true;
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[chosen.type];
      const path = `${s.id}/${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, chosen, { contentType: chosen.type });
      if (error) { upload.disabled = false; return fail(error, 'Could not upload the photo'); }
      const url = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
      save(supabase.from('rbap_subjects').update({ instructor_photo_url: url }).eq('id', s.id), 'Photo saved.', renderers.rbcourses);
    });
    const remove = s.instructor_photo_url ? el('button', {
      class: 'btn danger', type: 'button',
      onclick: () => { if (confirm('Remove this instructor photo from the website?')) save(supabase.from('rbap_subjects').update({ instructor_photo_url: null }).eq('id', s.id), 'Photo removed.', renderers.rbcourses); },
    }, 'Remove photo') : null;
    return el('div', { class: 'detail' },
      el('h3', {}, 'Instructor photo'),
      s.instructor_photo_url
        ? el('img', { src: s.instructor_photo_url, alt: 'Current instructor photo', width: '120', height: '120', style: 'width:120px;height:120px;object-fit:cover;border-radius:10px' })
        : el('p', { class: 'muted' }, 'No photo yet.'),
      el('div', { class: 'form-grid' }, field('Photo (PNG, JPG or WebP, up to 5 MB). Shown with the bio when bios are switched on.', file, 'wide')),
      el('div', { class: 'actions' }, upload, remove));
  }

  renderers.rbcourses = withData('panel-rbcourses', (panel) => {
    const addSlot = el('div', {});
    const bios = checkbox('Show instructor bios on the website', !!rb.settings.show_bios);
    const biosSave = el('button', { class: 'btn primary', type: 'button' }, 'Save');
    biosSave.addEventListener('click', () => save(
      supabase.from('rbap_settings').update({ show_bios: bios.box.checked }).eq('id', true),
      bios.box.checked ? 'Instructor bios are now shown on the website.' : 'Instructor bios are now hidden on the website.',
      renderers.rbcourses));
    panel.replaceChildren(
      el('h2', {}, 'Courses & Prices'),
      el('p', { class: 'muted' }, 'Everything here appears on the Roots, Boots & Animal Poops page: course names, descriptions, instructor bios and photos, formats, and prices. Class times come from each course’s booking type in Weekly Hours. Remember to update the matching Zoho item and the PEP Tuition & Fee Schedule when you change a price.'),
      el('div', { class: 'panel' }, el('h3', {}, 'Instructor bios'),
        el('p', { class: 'muted' }, 'When this is off, the "Instructor bios" links are hidden everywhere on the page. Your bio text and photos stay saved below.'),
        el('div', { class: 'actions' }, bios.label, biosSave)),
      ...rb.subjects.map(subjectBlock),
      el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', onclick: () => addSlot.replaceChildren(subjectBlock(null)) }, 'Add a course')),
      addSlot,
      standaloneBlock());
  });

  // -------------------------------------------------------------------------
  // Field Trips (2026-12-19, decision DEC-014): one per-student fee covering admission, instruction
  // and transportation. Food and transport are never separate or optional charges on a trip.
  // -------------------------------------------------------------------------
  const TRIP_BUCKET = 'rbap-field-trip-photos';
  const trips = { list: [] };

  async function loadTrips() {
    const { data, error } = await supabase.from('rbap_field_trips').select('*')
      .order('trip_date', { ascending: true, nullsFirst: true }).order('sort_order');
    if (error) throw error;
    trips.list = data;
  }

  function tripBlock(t) {
    const v = t || {
      title: '', destination: '', destination_address: '', trip_date: '', start_time: '', end_time: '', meet_point: '',
      lesson_objective: '', description: '', included: 'Admission, instruction and transportation', price_cents: null,
      price_unit: 'per student', spots: '', invoice_wording: '', published: false, sort_order: 0,
    };
    const hhmm = (x) => (x ? String(x).slice(0, 5) : '');
    const f = {
      title: input({ type: 'text', value: v.title, maxlength: '120', placeholder: 'For example: Springs Day' }),
      destination: input({ type: 'text', value: v.destination, maxlength: '160' }),
      address: input({ type: 'text', value: v.destination_address || '', maxlength: '300' }),
      date: input({ type: 'date', value: v.trip_date || '' }),
      start: input({ type: 'time', value: hhmm(v.start_time) }),
      end: input({ type: 'time', value: hhmm(v.end_time) }),
      meet: input({ type: 'text', value: v.meet_point || '', maxlength: '300', placeholder: 'Where families meet or drop off' }),
      objective: el('textarea', { rows: '3' }, v.lesson_objective || ''),
      description: el('textarea', { rows: '4' }, v.description || ''),
      included: input({ type: 'text', value: v.included, maxlength: '200' }),
      price: input({ type: 'text', inputmode: 'decimal', value: dollars(v.price_cents), placeholder: 'Not priced yet' }),
      unit: input({ type: 'text', value: v.price_unit, maxlength: '40' }),
      spots: input({ type: 'number', min: '1', max: '200', value: v.spots ?? '' }),
      invoice: input({ type: 'text', value: v.invoice_wording || '', maxlength: '200', placeholder: 'Field trip fee — destination, date' }),
      sort: input({ type: 'number', value: v.sort_order }),
    };
    const published = checkbox('Published (listed on the website once the field-trip listing is built)', v.published);
    const saveBtn = el('button', { class: 'btn primary', type: 'button' }, t ? 'Save trip' : 'Add trip');
    saveBtn.addEventListener('click', () => {
      if (!f.title.value.trim() || !f.destination.value.trim()) return msg('Please enter the trip name and the destination.', 'error');
      const priceText = f.price.value.trim();
      const cents = priceText ? toCents(priceText) : null;
      if (cents !== null && (!Number.isFinite(cents) || cents < 0)) return msg('Please enter a price like 20 or 20.00, or leave it empty.', 'error');
      if (f.start.value && f.end.value && f.end.value <= f.start.value) return msg('The end time must be after the start time.', 'error');
      if (published.box.checked && (!f.date.value || cents === null || !f.objective.value.trim())) {
        return msg('To publish a trip it needs a date, a price, and a lesson objective.', 'error');
      }
      const row = {
        title: f.title.value.trim(), destination: f.destination.value.trim(), destination_address: f.address.value.trim() || null,
        trip_date: f.date.value || null, start_time: f.start.value || null, end_time: f.end.value || null,
        meet_point: f.meet.value.trim() || null, lesson_objective: f.objective.value.trim() || null,
        description: f.description.value.trim() || null,
        included: f.included.value.trim() || 'Admission, instruction and transportation',
        price_cents: cents, price_unit: f.unit.value.trim() || 'per student',
        spots: f.spots.value ? Number(f.spots.value) : null,
        invoice_wording: f.invoice.value.trim() || null, sort_order: Number(f.sort.value) || 0, published: published.box.checked,
      };
      save(t ? supabase.from('rbap_field_trips').update(row).eq('id', t.id) : supabase.from('rbap_field_trips').insert(row),
        t ? 'Trip saved.' : 'Trip added.', renderers.rbtrips);
    });
    const parts = [
      el('h3', {}, t ? `${t.title}${t.trip_date ? ' — ' + t.trip_date : ''}${t.published ? '' : ' (not published)'}` : 'New field trip'),
      el('div', { class: 'form-grid' },
        field('Trip name', f.title), field('Destination', f.destination), field('Destination address', f.address),
        field('Date', f.date), field('Start time', f.start), field('End time', f.end),
        field('Meeting point', f.meet), field('Price per student ($)', f.price), field('Price unit', f.unit),
        field('Spots available', f.spots), field('Display order', f.sort),
        field('What the price includes', f.included, 'wide'),
        field('Lesson objective (what students will learn — required to publish)', f.objective, 'wide'),
        field('Description (shown to families)', f.description, 'wide'),
        field('Invoice line wording', f.invoice, 'wide')),
      el('p', { class: 'muted' }, 'One price per student covers admission, instruction and transportation. Do not list transport or food as separate charges. If a meal is provided, it is free.'),
      el('div', { class: 'actions' }, published.label, saveBtn,
        t ? el('button', {
          class: 'btn danger', type: 'button',
          onclick: () => { if (confirm(`Delete the trip "${t.title}"? To keep it for later, untick "Published" instead.`)) save(supabase.from('rbap_field_trips').delete().eq('id', t.id), 'Trip deleted.', renderers.rbtrips); },
        }, 'Delete trip') : null),
    ];
    if (t) parts.push(tripPhotoControls(t));
    return el('div', { class: 'panel' }, ...parts);
  }

  function tripPhotoControls(t) {
    const file = input({ type: 'file', accept: 'image/png,image/jpeg,image/webp' });
    const upload = el('button', { class: 'btn', type: 'button' }, t.photo_url ? 'Replace photo' : 'Upload photo');
    upload.addEventListener('click', async () => {
      const chosen = file.files?.[0];
      if (!chosen) return msg('Choose a photo first (PNG, JPG or WebP, up to 5 MB).', 'error');
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(chosen.type)) return msg('Please choose a PNG, JPG or WebP photo.', 'error');
      if (chosen.size > 5 * 1024 * 1024) return msg('That photo is over 5 MB. Please choose a smaller one.', 'error');
      upload.disabled = true;
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[chosen.type];
      const path = `${t.id}/${Date.now()}.${ext}`;
      const { error } = await supabase.storage.from(TRIP_BUCKET).upload(path, chosen, { contentType: chosen.type });
      if (error) { upload.disabled = false; return fail(error, 'Could not upload the photo'); }
      const url = supabase.storage.from(TRIP_BUCKET).getPublicUrl(path).data.publicUrl;
      save(supabase.from('rbap_field_trips').update({ photo_url: url }).eq('id', t.id), 'Photo saved.', renderers.rbtrips);
    });
    const remove = t.photo_url ? el('button', {
      class: 'btn danger', type: 'button',
      onclick: () => { if (confirm('Remove this trip photo?')) save(supabase.from('rbap_field_trips').update({ photo_url: null }).eq('id', t.id), 'Photo removed.', renderers.rbtrips); },
    }, 'Remove photo') : null;
    return el('div', { class: 'detail' },
      el('h3', {}, 'Trip photo'),
      t.photo_url
        ? el('img', { src: t.photo_url, alt: `Photo for ${t.title}`, width: '200', height: '130', style: 'width:200px;height:130px;object-fit:cover;border-radius:10px' })
        : el('p', { class: 'muted' }, 'No photo yet.'),
      el('div', { class: 'form-grid' }, field('Photo (PNG, JPG or WebP, up to 5 MB)', file, 'wide')),
      el('div', { class: 'actions' }, upload, remove));
  }

  renderers.rbtrips = async () => {
    const panel = $('panel-rbtrips');
    panel.replaceChildren(el('p', { class: 'muted' }, 'Loading…'));
    try {
      await loadTrips();
    } catch (e) {
      return panel.replaceChildren(el('h2', {}, 'Not set up yet'),
        el('p', { class: 'muted' }, 'Field Trips need the 2026-12-19 database update (rbap_catalog_categories_and_field_trips).'),
        el('p', { class: 'muted' }, e?.message || ''));
    }
    const addSlot = el('div', {});
    panel.replaceChildren(
      el('h2', {}, 'Field Trips'),
      el('p', { class: 'muted' }, 'Add trips here — to the ranch or to other places (springs, parks, museums, partners). A trip can be published once it has a date, a price per student, and a lesson objective. Published trips will be listed on the website once the field-trip listing is built.'),
      ...trips.list.map(tripBlock),
      el('div', { class: 'actions' }, el('button', { class: 'btn primary', type: 'button', onclick: () => addSlot.replaceChildren(tripBlock(null)) }, 'Add a field trip')),
      addSlot);
  };

  // -------------------------------------------------------------------------
  // Picnic & Groups
  // -------------------------------------------------------------------------
  renderers.rbpicnic = withData('panel-rbpicnic', (panel) => {
    const s = rb.settings;
    const f = {
      weekdayGroups: input({ type: 'number', min: '1', max: '50', value: s.max_groups_weekday ?? s.max_groups_per_day ?? 1 }),
      weekendGroups: input({ type: 'number', min: '1', max: '50', value: s.max_groups_weekend ?? s.max_groups_per_day ?? 1 }),
      students: input({ type: 'number', min: '1', max: '50', value: s.max_students }),
      picnicType: typeSelect(s.picnic_event_type_id),
      base: input({ type: 'text', inputmode: 'decimal', value: dollars(s.picnic_base_cents) }),
      included: input({ type: 'number', min: '1', max: '100', value: s.picnic_included_guests }),
      extra: input({ type: 'text', inputmode: 'decimal', value: dollars(s.picnic_extra_guest_cents) }),
      maxGuests: input({ type: 'number', min: '1', max: '100', value: s.picnic_max_guests }),
      addon: input({ type: 'text', inputmode: 'decimal', value: dollars(s.addon_price_cents) }),
      cheese: input({ type: 'text', inputmode: 'decimal', value: dollars(s.pizza_cheese_cents ?? 2000) }),
      pepperoni: input({ type: 'text', inputmode: 'decimal', value: dollars(s.pizza_pepperoni_cents ?? 2200) }),
      pizzaMax: input({ type: 'number', min: '1', max: '20', value: s.pizza_max ?? 2 }),
      pizzaNotice: input({ type: 'number', min: '0', max: '30', value: Math.round((s.pizza_notice_hours ?? 24) / 24) }),
    };
    const hasPizza = 'pizza_active' in s;
    const pizzaOn = checkbox('Offer homemade pizza with Private Picnic reservations', !!s.pizza_active);
    const limitOn = checkbox('Limit how many groups I take per day', 'groups_limit_on' in s ? s.groups_limit_on : s.max_groups_per_day != null);
    const syncLimit = () => { f.weekdayGroups.disabled = !limitOn.box.checked; f.weekendGroups.disabled = !limitOn.box.checked; };
    limitOn.box.addEventListener('change', syncLimit);
    syncLimit();
    const picnicOn = checkbox('Private Picnic is offered', s.picnic_active);
    const hasVisit = 'visit_active' in s;
    const visitOn = checkbox('Pig Adventures is offered', !!s.visit_active);
    const addonOn = checkbox('Offer the picnic add-on to morning class families', s.addon_active);
    const saveBtn = el('button', { class: 'btn primary', type: 'button' }, 'Save');
    saveBtn.addEventListener('click', () => {
      const row = {
        groups_limit_on: limitOn.box.checked,
        max_groups_weekday: Math.min(50, Math.max(1, Number(f.weekdayGroups.value) || 1)),
        max_groups_weekend: Math.min(50, Math.max(1, Number(f.weekendGroups.value) || 1)),
        max_students: Number(f.students.value) || 4,
        picnic_active: picnicOn.box.checked,
        picnic_event_type_id: f.picnicType.value || null,
        picnic_base_cents: toCents(f.base.value),
        picnic_included_guests: Number(f.included.value) || 1,
        picnic_extra_guest_cents: toCents(f.extra.value),
        picnic_max_guests: Number(f.maxGuests.value) || 1,
        addon_active: addonOn.box.checked,
        addon_price_cents: toCents(f.addon.value),
      };
      if (hasVisit) row.visit_active = visitOn.box.checked;
      if (hasPizza) Object.assign(row, {
        pizza_active: pizzaOn.box.checked,
        pizza_cheese_cents: toCents(f.cheese.value),
        pizza_pepperoni_cents: toCents(f.pepperoni.value),
        pizza_max: Math.min(20, Math.max(1, Number(f.pizzaMax.value) || 1)),
        pizza_notice_hours: Math.min(30, Math.max(0, Math.round(Number(f.pizzaNotice.value) || 0))) * 24,
      });
      if ([row.picnic_base_cents, row.picnic_extra_guest_cents, row.addon_price_cents, row.pizza_cheese_cents ?? 0, row.pizza_pepperoni_cents ?? 0].some((c) => !Number.isFinite(c) || c < 0)) {
        return msg('Please enter prices like 70 or 70.00.', 'error');
      }
      if (row.picnic_max_guests < row.picnic_included_guests) return msg('Most guests must be at least the guests included in the base price.', 'error');
      save(supabase.from('rbap_settings').update(row).eq('id', true), 'Saved.', renderers.rbpicnic);
    });
    const example = `Example: ${money(s.picnic_base_cents)} covers ${s.picnic_included_guests}; a group of ${s.picnic_max_guests} pays ${money(s.picnic_base_cents + Math.max(0, s.picnic_max_guests - s.picnic_included_guests) * s.picnic_extra_guest_cents)}.`;
    panel.replaceChildren(
      el('h2', {}, 'Picnic & Groups'),
      el('h3', {}, 'What the website offers'),
      el('p', { class: 'muted' }, 'Turn one off and it disappears from the website. Turn it on and it comes back.'),
      el('div', { class: 'actions' }, picnicOn.label, hasVisit ? visitOn.label : null),
      el('p', { class: 'muted' }, 'Picnic times and days come from the picnic booking type in Weekly Hours (for example, weekdays and weekends 12:00–1:30). Turn days off there or in Blocked Dates.'),
      el('h3', {}, 'Groups per day'),
      el('p', { class: 'muted' }, 'A group is one class booking or one picnic (held requests count too). When a day reaches your number, every other time that day shows “Booked.” Example: a weekday number of 2 lets you run a morning class and an afternoon class on the same day. Turn the switch off to allow as many groups as your hours fit.'),
      el('div', { class: 'actions' }, limitOn.label),
      el('div', { class: 'form-grid' },
        field('Most groups on a weekday (Mon–Fri)', f.weekdayGroups),
        field('Most groups on a weekend day (Sat–Sun)', f.weekendGroups),
        field('Most students per class group', f.students)),
      el('h3', {}, 'Private Picnic on the Farm'),
      el('div', { class: 'form-grid' },
        field('Picnic booking type', f.picnicType),
        field('Price per group ($)', f.base),
        field('Guests included in that price', f.included),
        field('Each additional guest ($)', f.extra),
        field('Most guests per picnic', f.maxGuests)),
      el('p', { class: 'muted' }, example),
      el('h3', {}, 'Picnic add-on for class families'),
      el('div', { class: 'actions' }, addonOn.label),
      el('div', { class: 'form-grid' }, field('Add-on price for the whole group ($)', f.addon)),
      hasPizza ? el('h3', {}, 'Homemade pizza add-on (Private Picnic)') : null,
      hasPizza ? el('p', { class: 'muted' }, 'When this is on, the picnic request shows a pizza choice. Families pick how many cheese and pepperoni pizzas, the price is added to their total, and the order shows on the request and in the emails. Pizza can only be ordered for picnics far enough ahead for the dough. Wording is in Page Wording (Picnic window: pizza lines).') : null,
      hasPizza ? el('div', { class: 'actions' }, pizzaOn.label) : null,
      hasPizza ? el('div', { class: 'form-grid' },
        field('Cheese pizza price ($)', f.cheese),
        field('Pepperoni pizza price ($)', f.pepperoni),
        field('Most pizzas per picnic', f.pizzaMax),
        field('Days of notice needed', f.pizzaNotice)) : null,
      el('div', { class: 'actions' }, saveBtn));
  });

  // -------------------------------------------------------------------------
  // Page Wording
  // -------------------------------------------------------------------------
  renderers.rbwording = withData('panel-rbwording', (panel) => {
    const isShort = (c) => c.value.length <= 70 && !c.value.includes('\n') && !/list/.test(c.key);
    const boxes = rb.copy.filter((c) => !c.key.startsWith('email_')).map((c) => ({
      c,
      box: isShort(c) ? input({ type: 'text', value: c.value, maxlength: '200' }) : el('textarea', { rows: c.value.length > 120 ? '4' : '2' }, c.value),
      hide: checkbox('Hide on page', !!c.hidden),
    }));
    const saveBtn = el('button', { class: 'btn primary', type: 'button' }, 'Save all wording');
    saveBtn.addEventListener('click', async () => {
      const changed = boxes.filter(({ c, box, hide }) => box.value.trim() !== c.value || hide.box.checked !== !!c.hidden);
      if (!changed.length) return msg('No changes to save.');
      saveBtn.disabled = true;
      for (const { c, box, hide } of changed) {
        const row = { value: box.value.trim() };
        if ('hidden' in c) row.hidden = hide.box.checked;
        const { error } = await supabase.from('rbap_copy').update(row).eq('key', c.key);
        if (error) { saveBtn.disabled = false; return fail(error); }
      }
      await renderers.rbwording();
      msg(`Saved ${changed.length} change${changed.length === 1 ? '' : 's'}. Reload the public page to see them.`, 'success');
    });
    panel.replaceChildren(
      el('h2', {}, 'Page Wording'),
      el('p', { class: 'muted' }, 'Every sentence on rebelranchministries.org/roots-boots-animal-poops.html and its booking windows. (The emails families receive are in the Automated Emails tab.) Edit the text, or tick "Hide on page" to remove a line from the page (it stays saved here so you can bring it back). Leaving a box empty keeps the page’s built-in wording. Lists: one item per line.'),
      el('div', { class: 'form-grid' }, ...boxes.map(({ c, box, hide }) => el('div', { class: 'wide' }, field(c.label, box, 'wide'), 'hidden' in c ? hide.label : null))),
      el('div', { class: 'actions' }, saveBtn));
  });

  // -------------------------------------------------------------------------
  // Requests
  // -------------------------------------------------------------------------
  let requestFilter = 'requested';
  /** Sends the family their confirmed / declined email. Returns true when it went out. */
  async function notifyFamily(requestId) {
    try {
      const { data, error } = await supabase.functions.invoke('rbap-notify', { body: { requestId, event: 'decision' } });
      return !error && !!data?.sent;
    } catch { return false; }
  }
  function requestCard(r, after = () => renderers.rbrequests()) {
    const when = (iso) => formatWhen(iso, iso, tz()).replace(/ – .*$/, '');
    const boxes = r.preferred_starts.map((iso) => {
      const c = checkbox(when(iso), r.status === 'requested');
      c.iso = iso;
      return c;
    });
    const extraDate = input({ type: 'date' });
    const extraTime = input({ type: 'time', value: '10:00' });
    const extras = [];
    const extraList = el('ul', {});
    const addExtra = el('button', { class: 'btn', type: 'button' }, 'Add this date/time');
    addExtra.addEventListener('click', () => {
      if (!extraDate.value || !extraTime.value) return msg('Choose a date and time first.', 'error');
      const iso = zonedIso(extraDate.value, extraTime.value, tz());
      extras.push(iso);
      extraList.append(el('li', {}, when(iso)));
    });
    const confirmBtn = el('button', { class: 'btn primary', type: 'button' }, 'Confirm selected times');
    confirmBtn.addEventListener('click', async () => {
      const starts = [...boxes.filter((b) => b.box.checked).map((b) => b.iso), ...extras];
      if (!starts.length) return msg('Tick at least one time to confirm.', 'error');
      if (!confirm(`Confirm ${r.name} for ${starts.length} time${starts.length === 1 ? '' : 's'}? The day${starts.length === 1 ? '' : 's'} will show "Booked" on the website.`)) return;
      confirmBtn.disabled = true;
      const { error } = await supabase.rpc('rbap_request_confirm', { p_request_id: r.id, p_starts: starts });
      confirmBtn.disabled = false;
      if (error) {
        if (/rbap:conflict/.test(error.message)) return msg('One of those times overlaps a booking that is already confirmed. Choose a different time.', 'error');
        return fail(error, 'Could not confirm');
      }
      const emailed = await notifyFamily(r.id);
      await after();
      updateBadges();
      msg(emailed ? 'Confirmed. The family was emailed their confirmation automatically.' : 'Confirmed, but the automatic email could not be sent. Please email the family yourself.', emailed ? 'success' : 'error');
    });
    const declineBtn = el('button', { class: 'btn danger', type: 'button' }, 'Decline');
    declineBtn.addEventListener('click', async () => {
      if (!confirm(`Decline the request from ${r.name}? Their held date(s) will be released and they'll get an automatic email asking them to choose another date.`)) return;
      declineBtn.disabled = true;
      const { error } = await supabase.rpc('rbap_request_decline', { p_request_id: r.id });
      if (error) { declineBtn.disabled = false; return fail(error, 'Could not decline'); }
      const emailed = await notifyFamily(r.id);
      await after();
      updateBadges();
      msg(emailed ? 'Declined. The date is free again and the family was emailed.' : 'Declined and the date is free again, but the automatic email could not be sent. Please email the family yourself.', emailed ? 'success' : 'error');
    });
    const info = el('dl', {},
      el('dt', {}, 'Requested'), el('dd', {}, r.offering_label),
      el('dt', {}, 'From'), el('dd', {}, `${r.name} · ${r.email}`),
      el('dt', {}, r.kind === 'course' ? 'Students' : 'Guests'), el('dd', {}, String(r.party_size)),
      r.kind === 'visit' ? null : el('dt', {}, 'Picnic add-on'), r.kind === 'visit' ? null : el('dd', {}, r.picnic_addon ? 'Yes' : 'No'),
      r.snack_jars ? el('dt', {}, 'Pig snack jars') : null, r.snack_jars ? el('dd', {}, String(r.snack_jars)) : null,
      el('dt', {}, 'Membership'), el('dd', {}, r.membership_role === 'member' ? 'Member' : r.membership_role === 'associate' ? 'Associate' : 'Not recorded (before membership began)'),
      r.pizza_cheese || r.pizza_pepperoni ? el('dt', {}, 'Pizza') : null,
      r.pizza_cheese || r.pizza_pepperoni ? el('dd', {}, `${r.pizza_cheese} cheese, ${r.pizza_pepperoni} pepperoni (make the dough ahead)`) : null,
      el('dt', {}, 'Quoted total'), el('dd', {}, r.quoted_total_cents == null ? '—' : money(r.quoted_total_cents)),
      el('dt', {}, 'Received'), el('dd', {}, new Intl.DateTimeFormat('en-US', { timeZone: tz(), dateStyle: 'medium', timeStyle: 'short' }).format(new Date(r.created_at))),
      el('dt', {}, 'Status'), el('dd', {}, r.status));
    const parts = [el('h3', {}, `${r.name} — ${r.offering_label}`), info];
    if (r.status === 'requested') {
      parts.push(
        el('h3', {}, 'Held times (these are already blocked on the website)'),
        el('p', { class: 'muted' }, 'Untick any time you can’t do. It will be released when you confirm.'),
        el('div', { class: 'actions' }, ...boxes.map((b) => b.label)),
        el('p', { class: 'muted' }, 'Need to move a date? Untick it above and add the new date here:'),
        el('div', { class: 'form-grid' }, field('Date', extraDate), field(`Start time (${tz()})`, extraTime)),
        el('div', { class: 'actions' }, addExtra), extraList,
        el('div', { class: 'actions' }, confirmBtn, declineBtn));
    } else {
      parts.push(el('p', { class: 'muted' }, 'Preferred: ' + r.preferred_starts.map(when).join('; ')));
    }
    return el('div', { class: 'detail' }, ...parts);
  }

  renderers.rbrequests = withData('panel-rbrequests', (panel) => {
    const filter = el('select', {},
      el('option', { value: 'requested' }, 'Waiting for you'),
      el('option', { value: 'confirmed' }, 'Confirmed'),
      el('option', { value: 'declined' }, 'Declined'),
      el('option', { value: 'all' }, 'All'));
    filter.value = requestFilter;
    filter.addEventListener('change', () => { requestFilter = filter.value; renderers.rbrequests(); });
    const shown = rb.requests.filter((r) => requestFilter === 'all' || r.status === requestFilter);
    panel.replaceChildren(
      el('h2', {}, 'Requests'),
      el('p', { class: 'muted' }, 'Enrollment and Private Picnic requests from the Roots, Boots & Animal Poops page. Each request holds its date(s) right away, so nobody else can take them. Confirm to keep them (the family is emailed automatically), or Decline to release them (the family is emailed to choose another date). Held and confirmed dates also appear in the Bookings tab.'),
      el('div', { class: 'actions' }, field('Show', filter)),
      shown.length ? el('div', { class: 'rows' }, ...shown.map((r) => requestCard(r))) : el('p', { class: 'muted' }, 'No requests to show.'));
    updateBadges();
  });

  // -------------------------------------------------------------------------
  // Automated Emails (owner-approved 2026-12-10). Wording lives in rbap_copy (email_* keys) and is
  // read by the rbap-notify Edge Function. The preview mirrors that function's email layout.
  // -------------------------------------------------------------------------
  const EMAILS = [
    { title: 'Request received', when: 'Sent to the family right after they send a request from the website.',
      subject: 'email_received_subject', text: 'email_received_text', lines: ['details', 'email_payment', 'email_signoff'] },
    { title: 'You’re confirmed', when: 'Sent to the family when you click Confirm.',
      subject: 'email_confirmed_subject', text: 'email_confirmed_text', lines: ['details', 'email_location', 'email_payment', 'paypal', 'email_member_welcome', 'email_signoff'] },
    { title: 'Request declined', when: 'Sent to the family when you click Decline. It includes a “Choose another date” link back to the page.',
      subject: 'email_declined_subject', text: 'email_declined_text', lines: ['declined', 'email_signoff'] },
  ];
  const SHARED = [
    { key: 'email_payment', label: 'Payment line', used: 'used in Request received and You’re confirmed' },
    { key: 'email_location', label: 'Location line', used: 'used in You’re confirmed only' },
    { key: 'email_signoff', label: 'Sign-off', used: 'used in all three emails' },
    { key: 'email_member_welcome', label: 'Membership welcome', used: 'used in You’re confirmed' },
    { key: 'email_paypal_label', label: 'PayPal line wording', used: 'used in You’re confirmed, before the link' },
    { key: 'email_paypal_picnic', label: 'PayPal link for picnics', used: 'https only; preview shows this one' },
    { key: 'email_paypal_workshop', label: 'PayPal link for introductory workshops', used: 'https only' },
    { key: 'email_paypal_course', label: 'PayPal link for four-session courses', used: 'https only' },
  ];
  const SAMPLE = { name: 'Jane Smith', course: 'Animal Care & Husbandry · Introductory workshop', when: 'Wednesday, December 30, 2026, 1:30 – 3:30 PM EST' };

  renderers.rbemails = withData('panel-rbemails', (panel) => {
    const rows = new Map(rb.copy.filter((c) => c.key.startsWith('email_')).map((c) => [c.key, c]));
    const box = new Map();
    const hide = new Map();
    const make = (key, long) => {
      const c = rows.get(key);
      if (!c) return null;
      const b = long ? el('textarea', { rows: '4' }, c.value) : input({ type: 'text', value: c.value, maxlength: '200' });
      box.set(key, b);
      return b;
    };
    const val = (key) => {
      if (hide.get(key)?.box.checked) return '';
      return (box.get(key)?.value ?? rows.get(key)?.value ?? '').trim();
    };
    const fill = (t) => t.replaceAll('{name}', SAMPLE.name).replaceAll('{email}', 'jane@example.com');
    const previews = [];
    const renderPreview = (e, mount) => {
      const parts = [
        el('p', { class: 'ep-subject' }, 'Subject: ', el('strong', {}, val(e.subject) || '(empty subject)')),
        el('p', { class: 'ep-brand' }, 'ROOTS, BOOTS & ANIMAL POOPS · REBEL RANCH'),
        val(e.text) ? el('p', {}, fill(val(e.text))) : el('p', { class: 'ep-empty' }, '(no message)'),
      ];
      for (const line of e.lines) {
        if (line === 'details') parts.push(el('p', {}, el('strong', {}, SAMPLE.course), el('br'), 'Students: 2', el('br'), 'Total: $150'), el('ul', {}, el('li', {}, SAMPLE.when)));
        else if (line === 'declined') parts.push(el('p', {}, el('strong', {}, SAMPLE.course)), el('ul', {}, el('li', {}, SAMPLE.when)), el('p', {}, el('a', { href: '#', onclick: (ev) => ev.preventDefault() }, 'Choose another date')));
        else if (line === 'paypal') { if (val('email_paypal_label') && /^https:\/\//.test(val('email_paypal_picnic'))) parts.push(el('p', {}, `${val('email_paypal_label')} `, el('a', { href: '#', onclick: (ev) => ev.preventDefault() }, val('email_paypal_picnic')))); }
        else if (val(line)) parts.push(el('p', {}, val(line)));
      }
      mount.replaceChildren(...parts);
    };
    const cards = EMAILS.map((e) => {
      const subject = make(e.subject, false);
      const text = make(e.text, true);
      const preview = el('div', { class: 'email-preview', 'aria-label': `Preview of the ${e.title} email` });
      previews.push(() => renderPreview(e, preview));
      return el('div', { class: 'email-card' },
        el('h3', {}, e.title),
        el('p', { class: 'muted' }, e.when),
        el('div', { class: 'email-grid' },
          el('div', {},
            subject ? field('Subject line', subject, 'wide') : null,
            text ? field('Message ({name} becomes the family’s name)', text, 'wide') : null,
            el('p', { class: 'muted' }, e.lines.includes('declined')
              ? 'The course, the date they asked for, and the “Choose another date” link are added automatically.'
              : 'The course, number of students, total, and date(s) are added automatically.')),
          el('div', {}, el('p', { class: 'muted' }, 'Preview (sample family)'), preview)));
    });
    const sharedFields = SHARED.map(({ key, label, used }) => {
      const b = make(key, false);
      if (!b) return null;
      const h = checkbox('Leave this line out of the emails', !!rows.get(key).hidden);
      hide.set(key, h);
      h.box.addEventListener('change', () => previews.forEach((fn) => fn()));
      return el('div', { class: 'wide' }, field(`${label} (${used})`, b, 'wide'), h.label);
    });
    for (const b of box.values()) b.addEventListener('input', () => previews.forEach((fn) => fn()));
    previews.forEach((fn) => fn());

    const saveBtn = el('button', { class: 'btn primary', type: 'button' }, 'Save emails');
    saveBtn.addEventListener('click', async () => {
      const changed = [...box.entries()].filter(([key, b]) => b.value.trim() !== rows.get(key).value || (hide.has(key) && hide.get(key).box.checked !== !!rows.get(key).hidden));
      if (!changed.length) return msg('No changes to save.');
      for (const k of ['email_received_subject', 'email_confirmed_subject', 'email_declined_subject']) {
        if (box.has(k) && !box.get(k).value.trim()) return msg('Every email needs a subject line.', 'error');
      }
      saveBtn.disabled = true;
      for (const [key, b] of changed) {
        const row = { value: b.value.trim() };
        if (hide.has(key)) row.hidden = hide.get(key).box.checked;
        const { error } = await supabase.from('rbap_copy').update(row).eq('key', key);
        if (error) { saveBtn.disabled = false; return fail(error); }
      }
      await renderers.rbemails();
      msg(`Saved. The next email${changed.length === 1 ? '' : 's'} families receive will use your new wording.`, 'success');
    });

    panel.replaceChildren(
      el('h2', {}, 'Automated Emails'),
      el('p', { class: 'muted' }, 'The emails families receive automatically from the Roots, Boots & Animal Poops page. Change the wording and watch the preview update. Nothing changes until you click Save emails. (Your own new-request alert is a fixed notice and isn’t edited here.)'),
      ...cards,
      el('div', { class: 'email-card' }, el('h3', {}, 'Lines shared by the emails'), el('div', { class: 'form-grid' }, ...sharedFields)),
      el('div', { class: 'actions' }, saveBtn));
  });

  // -------------------------------------------------------------------------
  // Needs You (owner-approved 2026-12-10): one screen that lists everything waiting on the owner.
  // Counts appear as red badges on the Needs You and RBAP Requests tabs.
  // -------------------------------------------------------------------------
  const EMAIL_NAMES = {
    rbap_received: '“We received your request” email to a family',
    rbap_owner_new_request: 'New-request alert to you',
    rbap_confirmed: '“You’re confirmed” email to a family',
    rbap_declined: '“Request declined” email to a family',
  };
  const localDay = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: tz() }).format(new Date(iso));
  const typeLabel = (id) => db.types.find((t) => t.id === id)?.name ?? 'Booking';

  async function gatherNeeds() {
    const now = new Date();
    const today = localDay(now.toISOString());
    const until = new Date(now.getTime() + 400 * 86400000).toISOString();
    const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString();
    const [pending, bookings, emails, holidays, overrides, waitlist] = await Promise.all([
      supabase.from('rbap_requests').select('*').eq('status', 'requested').order('created_at'),
      supabase.from('booking_bookings').select('*')
        .eq('status', 'confirmed').gte('start_at', now.toISOString()).lte('start_at', until).order('start_at').limit(1000),
      supabase.from('booking_email_log').select('*').in('status', ['failed', 'skipped']).gte('sent_at', weekAgo).order('sent_at', { ascending: false }),
      supabase.rpc('booking_holiday_days', { p_from: today, p_to: until.slice(0, 10) }),
      supabase.from('booking_date_overrides').select('date,closed,event_type_id,note').eq('closed', true).gte('date', today),
      supabase.from('rbap_waitlist').select('*').eq('status', 'open').order('created_at'),
    ]);
    const err = [pending, bookings, emails, overrides].find((r) => r.error)?.error;
    if (err) throw err;
    const holidayOn = new Map((holidays.error ? [] : holidays.data).filter((h) => h.active).map((h) => [h.day, h.name]));
    const closedReason = (b) => {
      const d = localDay(b.start_at);
      if (holidayOn.has(d)) return holidayOn.get(d);
      const o = overrides.data.find((x) => x.date === d && (!x.event_type_id || x.event_type_id === b.event_type_id));
      return o ? `Closed day${o.note ? ` (${o.note})` : ''}` : null;
    };
    const onClosed = bookings.data.map((b) => ({ b, why: closedReason(b) })).filter((x) => x.why);
    const weekEnd = now.getTime() + 7 * 86400000;
    const comingUp = bookings.data.filter((b) => new Date(b.start_at).getTime() <= weekEnd);
    const unpaid = bookings.data.filter(ctx.needsPayment).sort((a, b) => a.created_at.localeCompare(b.created_at));
    return { unpaid, pending: pending.data, onClosed, emailProblems: emails.data, comingUp, waitlist: waitlist.error ? [] : waitlist.data };
  }

  function setBadge(id, n) {
    const b = $(id);
    if (!b) return;
    b.hidden = !n;
    b.textContent = n ? String(n) : '';
    b.setAttribute('aria-label', n ? `${n} need${n === 1 ? 's' : ''} your attention` : '');
  }
  // One sign-up list (rbap_waitlist): what each kind means.
  const SIGNUP_NAMES = { course: 'Class dates', picnic: 'Private Picnic', join: 'Join the Rebellion', visits: 'New experiences', 'local-buy': 'RRM Local: looking for', 'local-sell': 'RRM Local: wants to sell', program: 'Program request' };
  const countNeeds = (n) => n.unpaid.length + n.pending.length + n.onClosed.length + n.emailProblems.length + n.waitlist.length;
  async function updateBadges(needs = null) {
    try {
      const n = needs || await gatherNeeds();
      const total = countNeeds(n);
      setBadge('badge-needs', total);
      setBadge('badge-rbrequests', n.pending.length);
      document.title = `${total ? `(${total}) ` : ''}Scheduling & Booking | Rebel Ranch Ministries`;
    } catch { /* badges are a convenience; the screens still load */ }
  }

  renderers.needs = async () => {
    const panel = $('panel-needs');
    panel.replaceChildren(el('h2', {}, 'Needs You'), el('p', { class: 'muted' }, 'Checking…'));
    let n;
    try {
      [n] = await Promise.all([gatherNeeds(), load()]);
    } catch (e) {
      return panel.replaceChildren(el('h2', {}, 'Needs You'), el('p', { class: 'muted' }, `Could not check right now: ${e.message}`));
    }
    updateBadges(n);
    const total = countNeeds(n);
    const hoursAgo = (iso) => {
      const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3600000);
      return h < 1 ? 'less than an hour' : h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.floor(h / 24)} days`;
    };
    const sections = [];
    if (n.unpaid.length) {
      sections.push(el('div', { class: 'needs-section' },
        el('h3', {}, `Waiting for payment (${n.unpaid.length})`),
        el('p', { class: 'muted' }, 'Tap Mark paid as soon as the money arrives, so the booking is kept.'),
        el('ul', { class: 'needs-list' }, ...n.unpaid.map((b) => el('li', {},
          el('strong', {}, b.name), ` · ${typeLabel(b.event_type_id)} · ${formatWhen(b.start_at, b.end_at, tz())} · booked ${hoursAgo(b.created_at)} ago`,
          b.payment_warning_sent_at ? el('em', {}, ' · warning sent') : null, ' ',
          ctx.markPaidButton(b, () => renderers.needs()))))));
    }
    if (n.pending.length) {
      sections.push(el('div', { class: 'needs-section' },
        el('h3', {}, `Requests waiting for your answer (${n.pending.length})`),
        el('p', { class: 'muted' }, 'Their dates are held until you confirm or decline. Oldest first.'),
        ...n.pending.map((r) => el('div', {},
          el('span', { class: 'waiting' }, `Waiting ${hoursAgo(r.created_at)}`),
          requestCard(r, () => renderers.needs())))));
    }
    if (n.onClosed.length) {
      sections.push(el('div', { class: 'needs-section' },
        el('h3', {}, `Bookings on days you’ve closed (${n.onClosed.length})`),
        el('p', { class: 'muted' }, 'These were booked before the day was closed. Contact the family, or cancel the booking in the Bookings tab (they can be emailed automatically). Re-opening the day also clears this.'),
        el('ul', { class: 'needs-list' }, ...n.onClosed.map(({ b, why }) => el('li', {},
          el('strong', {}, `${b.name}`), ` · ${typeLabel(b.event_type_id)} · ${formatWhen(b.start_at, b.end_at, tz())} · `, el('em', {}, why)))),
        el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => ctx.goTo('bookings') }, 'Open Bookings'))));
    }
    if (n.waitlist.length) {
      sections.push(el('div', { class: 'needs-section' },
        el('h3', {}, `Sign-up list (${n.waitlist.length})`),
        el('p', {}, Object.entries(n.waitlist.reduce((all, w) => { const k = SIGNUP_NAMES[w.kind] || w.kind; all[k] = (all[k] || 0) + 1; return all; }, {}))
          .map(([what, count]) => `${what}: ${count}`).join(' · ')),
        el('p', { class: 'muted' }, 'Everyone who signed up on the website and what they want. Email them when it opens, then mark them handled.'),
        el('ul', { class: 'needs-list' }, ...n.waitlist.map((w) => {
          const done = el('button', { class: 'btn', type: 'button' }, 'Mark handled');
          done.addEventListener('click', async () => {
            done.disabled = true;
            const { error } = await supabase.from('rbap_waitlist').update({ status: 'handled', handled_at: new Date().toISOString() }).eq('id', w.id);
            if (error) { done.disabled = false; return fail(error); }
            await renderers.needs();
            msg(`${w.name} marked handled.`, 'success');
          });
          return el('li', {}, el('strong', {}, w.name), ` · ${w.email} · ${SIGNUP_NAMES[w.kind] || w.kind}${w.offering_label ? ': ' + w.offering_label : ''} · wants: ${w.wanted} · `,
            el('span', { class: 'muted' }, new Intl.DateTimeFormat('en-US', { timeZone: tz(), dateStyle: 'medium' }).format(new Date(w.created_at))), ' ', done);
        }))));
    }
    if (n.emailProblems.length) {
      sections.push(el('div', { class: 'needs-section' },
        el('h3', {}, `Emails that didn’t go out (${n.emailProblems.length})`),
        el('p', { class: 'muted' }, 'From the last 7 days. Please contact these people yourself. This list clears itself after 7 days.'),
        el('ul', { class: 'needs-list' }, ...n.emailProblems.map((e) => el('li', {},
          el('strong', {}, EMAIL_NAMES[e.type] || e.type.replace(/_/g, ' ')), ` to ${e.recipient} · ${new Intl.DateTimeFormat('en-US', { timeZone: tz(), dateStyle: 'medium', timeStyle: 'short' }).format(new Date(e.sent_at))}`,
          e.error ? el('span', { class: 'muted' }, ` (${e.error.slice(0, 120)})`) : null)))));
    }
    sections.push(el('div', { class: 'needs-section info' },
      el('h3', {}, `Coming up in the next 7 days (${n.comingUp.length})`),
      n.comingUp.length
        ? el('ul', { class: 'needs-list' }, ...n.comingUp.map((b) => el('li', {},
          el('strong', {}, formatWhen(b.start_at, b.end_at, tz())), ` · ${b.name} · ${typeLabel(b.event_type_id)} · party of ${b.party_size}`,
          /^HOLD/.test(b.notes || '') ? el('em', {}, ' · held, waiting for your answer') : null)))
        : el('p', { class: 'muted' }, 'Nothing booked in the next 7 days.')));
    panel.replaceChildren(
      el('h2', {}, 'Needs You'),
      el('p', { class: `needs-summary${total ? '' : ' clear'}` }, total
        ? `${total} thing${total === 1 ? '' : 's'} need${total === 1 ? 's' : ''} you.`
        : 'All clear. Nothing needs you right now.'),
      el('p', { class: 'muted' }, 'This screen opens first every time. A red number on a tab means something there is waiting on you.'),
      ...sections);
  };

  // -------------------------------------------------------------------------
  // Members (Membership and Associate Policy, 2026-12-11): who has joined, in which role.
  // -------------------------------------------------------------------------
  renderers.members = async () => {
    const panel = $('panel-members');
    panel.replaceChildren(el('h2', {}, 'Members & Associates'), el('p', { class: 'muted' }, 'Loading…'));
    const { data, error } = await supabase.from('ffn_memberships').select('*').order('joined_at', { ascending: false });
    if (error) return panel.replaceChildren(el('h2', {}, 'Members & Associates'), el('p', { class: 'muted' }, `Could not load: ${error.message}`));
    const active = data.filter((m) => !m.ended_at);
    const fmt = (iso) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: tz(), dateStyle: 'medium' }).format(new Date(iso)) : '—');
    const body = el('tbody', {});
    for (const m of data) {
      const role = el('select', {}, el('option', { value: 'associate' }, 'Associate'), el('option', { value: 'member' }, 'Member'));
      role.value = m.role;
      role.addEventListener('change', async () => {
        const { error: e } = await supabase.from('ffn_memberships').update({ role: role.value }).eq('id', m.id);
        if (e) { role.value = m.role; return fail(e); }
        m.role = role.value;
        msg(`${m.name} is now recorded as ${role.value === 'member' ? 'a Member' : 'an Associate'}.`, 'success');
      });
      const end = el('button', { class: 'btn danger', type: 'button' }, m.ended_at ? 'Restore' : 'End membership');
      end.addEventListener('click', async () => {
        let patch;
        if (m.ended_at) patch = { ended_at: null, end_reason: null };
        else {
          const reason = prompt(`Why is ${m.name}'s membership ending? (kept in the record)`, 'Asked to leave');
          if (reason === null) return;
          patch = { ended_at: new Date().toISOString(), end_reason: reason.slice(0, 300) };
        }
        const { error: e } = await supabase.from('ffn_memberships').update(patch).eq('id', m.id);
        if (e) return fail(e);
        await renderers.members();
        msg('Saved.', 'success');
      });
      body.append(el('tr', {},
        el('td', {}, el('strong', {}, m.name)), el('td', {}, m.email), el('td', {}, role),
        el('td', {}, fmt(m.joined_at)), el('td', {}, m.source), el('td', {}, fmt(m.last_seen_at)),
        el('td', {}, m.ended_at ? `Ended ${fmt(m.ended_at)}${m.end_reason ? ` (${m.end_reason})` : ''}` : 'Active'),
        el('td', {}, end)));
    }
    const csv = el('button', { class: 'btn', type: 'button' }, 'Download list (CSV)');
    csv.addEventListener('click', () => {
      const q = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
      const rows = [['Name', 'Email', 'Role', 'Joined', 'How joined', 'Terms version', 'Last booking', 'Ended', 'End reason'],
        ...data.map((m) => [m.name, m.email, m.role, m.joined_at, m.source, m.terms_version, m.last_seen_at, m.ended_at, m.end_reason])];
      const a = el('a', { href: URL.createObjectURL(new Blob([rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv' })), download: 'ffn-members.csv' });
      a.click();
    });
    panel.replaceChildren(
      el('h2', {}, 'Members & Associates'),
      el('p', { class: 'muted' }, `${active.length} active (${active.filter((m) => m.role === 'member').length} Members, ${active.filter((m) => m.role === 'associate').length} Associates). Everyone who books on the website joins here automatically. These are your membership records under the Membership and Associate Policy: keep them at least 5 years after a membership ends.`),
      data.length ? el('div', { class: 'table-wrap' }, el('table', {},
        el('thead', {}, el('tr', {}, ['Name', 'Email', 'Role', 'Joined', 'How joined', 'Last booking', 'Status', ''].map((x) => el('th', {}, x)))), body))
        : el('p', { class: 'muted' }, 'No one has joined yet.'),
      el('div', { class: 'actions' }, csv));
  };

  return { updateBadges };
}
