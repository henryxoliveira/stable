/**
 * Marks the tab for the current page in the top bar (aria-current="page"),
 * which the stylesheet underlines. A tab matches its own path and anything
 * below it, so /listings/42 still highlights "Browse listings".
 *
 * A static file because the CSP allows scripts from this site only (no inline scripts).
 */
document.addEventListener('DOMContentLoaded', () => {
  const here = window.location.pathname.replace(/\/+$/, '') || '/';
  const tabs = document.querySelectorAll('.topbar .tabs a[href]');

  // The longest matching href wins, so /admin/listings beats /listings.
  let best = null;
  tabs.forEach((tab) => {
    const href = tab.getAttribute('href');
    const matches = here === href || here.startsWith(`${href}/`);
    if (matches && (!best || href.length > best.getAttribute('href').length)) best = tab;
  });
  if (best) best.setAttribute('aria-current', 'page');
});
