// AI-Agent: Claude (Opus 5.5) · Session: RBAP back-office booking & Private Picnic (2026-12-09)
// Owner-approved 2026-12-10: keep visitors on our own site after sending any form.
//
// Every form that posts to Formspree is sent in the background instead of opening Formspree's
// "thanks" page. When it succeeds, the form is replaced by a thank-you message on our page.
// Optional per form: data-success-title="…" and data-success-text="…".
// Forms whose page script already handles sending (it cancels the normal submit) are left alone,
// as are forms marked data-native-submit. If the background send fails because of the network,
// the form falls back to the normal Formspree submit so nothing is ever lost.

(function () {
  if (window.__brandedForms) return;
  window.__brandedForms = true;

  const style = document.createElement('style');
  style.textContent = [
    '.rr-form-done{margin:12px 0;padding:20px 22px;border:1px solid rgba(127,127,127,.35);border-left:5px solid currentColor;border-radius:8px;background:rgba(127,127,127,.08)}',
    '.rr-form-done h3{margin:0 0 6px;font-size:1.35rem;line-height:1.2}',
    '.rr-form-done p{margin:0}',
    '.rr-form-error{margin:10px 0 0;font-weight:700;color:#a1261b}',
  ].join('');
  document.head.appendChild(style);

  // data-signup="join|visits|local-buy|local-sell|program" also saves the person to the one sign-up list the back
  // office counts (rbap_waitlist). The email to the owner has already gone out, so a failure here loses nothing.
  async function saveSignup(form) {
    const value = (key) => (form.elements[key] && form.elements[key].value || '').trim();
    const picked = new FormData(form).getAll('interests[]').join(', ');
    const person = {
      kind: form.dataset.signup, name: value('name'), email: value('email'),
      wanted: [value('wanted'), value('who'), picked, value('message')].filter(Boolean).join(' · '),
      offering_label: form.dataset.signupLabel || '',
    };
    try {
      const { supabase } = await import(new URL('assets/js/supabase-client.js', document.baseURI).href);
      await supabase.rpc('rbap_waitlist_add', { p: person });
    } catch { /* the emailed copy is enough */ }
  }

  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (event.defaultPrevented || form.hasAttribute('data-native-submit')) return;
    if (!/formspree\.io\//.test(form.action)) return;
    event.preventDefault();

    const button = form.querySelector('[type="submit"]');
    const oldError = form.querySelector('.rr-form-error');
    if (oldError) oldError.remove();
    if (button) button.disabled = true;

    let response;
    try {
      response = await fetch(form.action, { method: 'POST', body: new FormData(form), headers: { Accept: 'application/json' } });
    } catch {
      // Network problem: fall back to the normal submit so the message still goes through.
      form.setAttribute('data-native-submit', '');
      HTMLFormElement.prototype.submit.call(form);
      return;
    }
    if (button) button.disabled = false;

    if (!response.ok) {
      const error = document.createElement('p');
      error.className = 'rr-form-error';
      error.setAttribute('role', 'alert');
      error.textContent = 'Sorry, that didn’t go through. Please check the form and try again.';
      (button || form.lastElementChild || form).after(error);
      return;
    }

    if (form.dataset.signup) saveSignup(form);

    const name = (form.elements.name && form.elements.name.value || '').trim().split(/\s+/)[0];
    const panel = document.createElement('div');
    panel.className = 'rr-form-done';
    panel.setAttribute('role', 'status');
    panel.tabIndex = -1;
    const title = document.createElement('h3');
    title.textContent = form.dataset.successTitle || (name ? `Thank you, ${name}!` : 'Thank you!');
    const text = document.createElement('p');
    text.textContent = form.dataset.successText || 'We received your message and will reply by email soon.';
    panel.append(title, text);
    form.hidden = true;
    form.style.setProperty('display', 'none', 'important');
    form.after(panel);
    panel.focus();
  });
})();
