/* Shared carousel behavior — docs/rrm-visual-rules.md "Carousels" (owner decision 2026-12-20).
   Arrow buttons move one card; they disable at the ends and hide when everything already fits.
   Swipe, trackpad scroll and Tab-to-card work natively through the scrolling track.
   No automatic sliding. Respects the visitor's reduce-motion setting.
   AI-Agent: Claude (claude-opus-5-5) · Session: PEP/HEIP structure for RBAP & RRA offerings (2026-12-20) */
(() => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  document.querySelectorAll('.rrm-carousel').forEach((carousel) => {
    const track = carousel.querySelector('.rrm-carousel__track');
    const buttons = [...carousel.querySelectorAll('.rrm-carousel__btn')];
    if (!track) return;
    const step = () => {
      const first = track.children[0];
      if (!first) return track.clientWidth;
      const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
      return first.getBoundingClientRect().width + gap;
    };
    const update = () => {
      const max = track.scrollWidth - track.clientWidth;
      const overflow = max > 2;
      carousel.classList.toggle('no-overflow', !overflow);
      buttons.forEach((b) => {
        const dir = Number(b.dataset.dir);
        b.disabled = !overflow || (dir < 0 ? track.scrollLeft <= 2 : track.scrollLeft >= max - 2);
      });
    };
    buttons.forEach((b) => b.addEventListener('click', () => {
      track.scrollBy({ left: Number(b.dataset.dir) * step(), behavior: reduce.matches ? 'auto' : 'smooth' });
    }));
    track.addEventListener('scroll', update, { passive: true });
    if ('ResizeObserver' in window) new ResizeObserver(update).observe(track);
    window.addEventListener('resize', update);
    carousel.classList.add('is-ready');
    update();
  });
})();
