// AI-Agent: Claude (claude-opus-5-6) · Session: Audit public website against standards (2026-12-26)
// Long forms, one short step at a time (owner, 2026-12-26). Styles: "Shared RRM form" in assets/css/public-surface.css.
//   <form class="rrm-form" data-steps> with two or more <fieldset class="rrm-step"> a
//   <p class="rrm-step-count" aria-live="polite">Step 1 of N</p> before them, and a .rrm-form-buttons row holding the submit button.
// Without this script the whole form shows and still works. Sending is left to branded-forms.js.
//   <button data-open-dialog="dialog-id"> opens a pop-up; data-set-field="name" data-set-value="…" fills a field (or ticks a box) in it.
(function () {
  document.querySelectorAll('form[data-steps]').forEach((form) => {
    const steps = [...form.querySelectorAll('.rrm-step')];
    const row = form.querySelector('.rrm-form-buttons');
    const submit = row.querySelector('[type="submit"]');
    if (steps.length < 2) return;
    let at = 0;

    const count = form.querySelector('.rrm-step-count');
    form.dataset.ready = '';
    const button = (text, key) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.dataset[key] = '';
      return b;
    };
    const back = button('Back', 'stepBack');
    const next = button('Next', 'stepNext');
    row.prepend(back, next);

    const show = (i, focus) => {
      at = i;
      steps.forEach((s, n) => { s.hidden = n !== i; });
      count.textContent = `Step ${i + 1} of ${steps.length}`;
      back.hidden = i === 0;
      next.hidden = i === steps.length - 1;
      submit.hidden = i !== steps.length - 1;
      if (focus) steps[i].querySelector('input, select, textarea')?.focus();
    };
    // Show the browser's own message on the first field that needs attention in this step.
    const stepOk = (i) => {
      const bad = [...steps[i].querySelectorAll('input, select, textarea')].find((f) => !f.checkValidity());
      if (bad) { if (i !== at) show(i); bad.reportValidity(); }
      return !bad;
    };

    form.noValidate = true;
    next.addEventListener('click', () => { if (stepOk(at)) show(at + 1, true); });
    back.addEventListener('click', () => show(at - 1, true));
    form.addEventListener('submit', (event) => {
      if (at < steps.length - 1) {
        event.preventDefault(); // Enter key in an early step means "next"
        if (stepOk(at)) show(at + 1, true);
      } else if (!steps.every((_, i) => stepOk(i))) event.preventDefault();
    });
    show(0);
  });

  document.addEventListener('click', (event) => {
    const opener = event.target.closest('[data-open-dialog]');
    if (opener) {
      const dialog = document.getElementById(opener.dataset.openDialog);
      if (opener.dataset.setField) {
        const fields = [...dialog.querySelectorAll(`[name="${opener.dataset.setField}"]`)];
        if (fields[0]?.type === 'checkbox') fields.forEach((f) => { f.checked = f.checked || f.value === opener.dataset.setValue; });
        else if (fields[0]) fields[0].value = opener.dataset.setValue;
      }
      dialog.showModal();
      return;
    }
    const dialog = event.target.closest('dialog.rrm-dialog');
    if (dialog && (event.target === dialog || event.target.closest('.rrm-dialog-close'))) dialog.close();
  });
})();
