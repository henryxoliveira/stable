/**
 * The scroll-built house on the landing page (#build).
 *
 * Without this script (or with prefers-reduced-motion) the page shows the
 * finished house and all four stages stacked. With it, the section becomes tall,
 * the house sticks in view, and scrolling through the section builds it in four
 * stages (foundation, walls, roof, keys), showing one stage's text at a time.
 *
 * The math matches the design canvas: progress p (0 to 1) through the section
 * gives s = p * 4. Each part i fades in and drops into place as s passes i - 0.5,
 * and the current stage is floor(s), capped at the last one.
 *
 * A static file because the CSP allows scripts from this site only.
 */
(() => {
  const section = document.getElementById('build');
  if (!section) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const parts = [...section.querySelectorAll('.house-part')];
  const steps = [...section.querySelectorAll('.build-step')];
  const dots = [...section.querySelectorAll('.build-progress li')];
  const house = section.querySelector('.house');
  const kickers = steps.map((step) => step.querySelector('.build-kicker').textContent.trim());

  section.classList.add('is-animated');

  let lastStage = -1;
  let frame = 0;

  /** How far the visitor has scrolled through the section, from 0 to 1. */
  function progress() {
    const rect = section.getBoundingClientRect();
    const total = rect.height - window.innerHeight;
    return total > 0 ? Math.min(1, Math.max(0, -rect.top / total)) : 0;
  }

  function render() {
    frame = 0;
    const s = progress() * 4;
    const stage = Math.min(3, Math.floor(s));

    parts.forEach((part, i) => {
      const t = Math.min(1, Math.max(0, (s - i + 0.5) * 1.5));
      part.style.opacity = t.toFixed(2);
      part.style.transform = `translateY(${Math.round((1 - t) * -40)}px)`;
    });

    if (stage === lastStage) return;
    lastStage = stage;

    steps.forEach((step, i) => {
      const current = i === stage;
      step.classList.toggle('is-current', current);
      step.classList.toggle('is-before', i < stage);
      step.setAttribute('aria-hidden', String(!current));
      // Hidden stages can't be reached with the keyboard either.
      step.inert = !current;
    });
    dots.forEach((dot, i) => dot.classList.toggle('is-done', i <= stage));
    house.setAttribute(
      'aria-label',
      `House at stage ${stage + 1} of 4: ${kickers[stage].toLowerCase()}`,
    );
  }

  function schedule() {
    if (!frame) frame = window.requestAnimationFrame(render);
  }

  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  render();
})();
