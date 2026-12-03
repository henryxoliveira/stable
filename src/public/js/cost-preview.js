/**
 * Live preview for the cost calculator form (costs/index.ejs).
 *
 * Uses the same math as the server, so the preview matches the saved estimate:
 * - amounts are parsed like parseDollarsToCents() in src/utils/money.js
 *   (1250, 1250.50, $1,250.50; at most 2 decimals; at most $100,000), into cents;
 * - total = rent + utilities + parking;
 * - like splitCents() in src/services/cost.service.js, everyone pays
 *   floor(total / people) and the leftover cents go one each to the first
 *   people, so the largest share is that plus 1 cent when there is a leftover;
 * - like computeEstimate(): per lease = largest share × months, and on campus =
 *   quarterly cost × quarters.
 * Blank people uses the chosen group's size (data-members on its option); blank
 * lease months is 12 and blank quarters is 3, the server's defaults.
 *
 * Without JavaScript the preview card stays hidden. A static file because the
 * CSP allows scripts from this site only.
 */
(() => {
  const form = document.querySelector('[data-cost-form]');
  const card = document.querySelector('[data-cost-preview]');
  if (!form || !card) return;

  const MAX_AMOUNT_CENTS = 100000_00;
  // Mirrors MAX_GROUP_SEATS in src/config/limits.js: change both together.
  const MAX_PEOPLE = 16;
  // Mirrors AMOUNT_PATTERN in src/utils/money.js: change both together.
  const AMOUNT_PATTERN = /^\$?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;

  const field = (name) => form.elements.namedItem(name);
  const result = card.querySelector('[data-preview-result]');
  const empty = card.querySelector('[data-preview-empty]');
  const out = (name) => card.querySelector(`[data-out="${name}"]`);

  /** "$1,250.50" → 125050, or null if it isn't an amount the server would accept. */
  function toCents(text) {
    const t = String(text ?? '').trim();
    if (t === '' || t.includes('-') || /\.\d{3,}$/.test(t)) return null;
    const match = AMOUNT_PATTERN.exec(t);
    if (!match) return null;
    const dollars = match[1].replaceAll(',', '');
    if (dollars.replace(/^0+/, '').length > 6) return null;
    const cents = Number(dollars) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
    return cents > MAX_AMOUNT_CENTS ? null : cents;
  }

  /** 240050 → "$2,400.50" (integer math, like formatCents()). */
  function formatCents(cents) {
    const sign = cents < 0 ? '-' : '';
    const abs = Math.abs(cents);
    return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`;
  }

  /** A whole number from min to max, the fallback when blank, or null if invalid. */
  function wholeNumber(text, min, max, fallback) {
    const t = String(text ?? '').trim();
    if (t === '') return fallback;
    if (!/^\d+$/.test(t)) return null;
    const n = Number(t);
    return n >= min && n <= max ? n : null;
  }

  /** The chosen group's member count, or null when no group is chosen. */
  function groupSize() {
    const option = field('groupId').selectedOptions[0];
    const n = option ? Number(option.dataset.members) : NaN;
    return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_PEOPLE) : null;
  }

  function render() {
    const rent = toCents(field('rent').value);
    const utilities = toCents(field('utilities').value);
    const parking = toCents(field('parking').value);
    const people = wholeNumber(field('people').value, 1, MAX_PEOPLE, groupSize());
    const months = wholeNumber(field('leaseMonths').value, 1, 24, 12);

    if (rent === null || utilities === null || parking === null || !people || !months) {
      result.hidden = true;
      empty.hidden = false;
      return;
    }

    const total = rent + utilities + parking;
    const base = Math.floor(total / people);
    const leftover = total % people;
    const largest = base + (leftover > 0 ? 1 : 0);
    const perLease = largest * months;

    out('share').textContent = formatCents(largest);
    out('total').textContent = formatCents(total);
    out('people').textContent = `${people} ${people === 1 ? 'person' : 'people'}`;
    out('lease').textContent =
      `${formatCents(perLease)} (${months} ${months === 1 ? 'month' : 'months'})`;
    out('cents').textContent =
      leftover > 0
        ? `${leftover} ${leftover === 1 ? 'person pays' : 'people pay'} one cent more, so the shares add up exactly to ${formatCents(total)}.`
        : 'Everyone pays the same amount.';

    const quarterly = toCents(field('onCampusQuarterly').value);
    const quarters = wholeNumber(field('quarters').value, 1, 4, 3);
    const compare = out('compare');
    if (quarterly !== null && quarters) {
      const onCampus = quarterly * quarters;
      const diff = perLease - onCampus;
      const q = `${quarters} ${quarters === 1 ? 'quarter' : 'quarters'}`;
      compare.textContent =
        diff === 0
          ? `The same as living on campus for ${q}.`
          : `${formatCents(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} per person than ${q} on campus (${formatCents(onCampus)}).`;
      compare.hidden = false;
    } else {
      compare.hidden = true;
    }

    result.hidden = false;
    empty.hidden = true;
  }

  card.hidden = false;
  form.addEventListener('input', render);
  form.addEventListener('change', render);
  render();
})();
