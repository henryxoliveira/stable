/**
 * The map page (same-origin script, allowed by the Content Security Policy).
 * Asks the server for the pins (GET /api/map/listings, with the page's filters)
 * and draws them with Leaflet on OpenStreetMap tiles. The server decides which
 * listings exist for this student; this script only draws what it is given.
 *
 * Every piece of text from the server is put on the page with textContent, so a
 * listing title can never be read as HTML.
 */
(() => {
  const element = document.getElementById('map');
  const status = document.getElementById('map-status');
  if (!element || !window.L) return;
  const L = window.L;

  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

  /** The little card shown when a pin is clicked. */
  function popupFor(listing) {
    const box = document.createElement('div');
    box.className = 'map-popup';
    const link = document.createElement('a');
    link.href = listing.url; // a path on this site, built by the server from the listing id
    link.textContent = listing.title;
    const price = document.createElement('p');
    price.textContent = `About ${dollars.format(listing.perPersonCents / 100)} each with ${listing.beds}, utilities and parking included`;
    const distance = document.createElement('p');
    distance.textContent = `${listing.distanceMiles.toFixed(1)} mi from SCU`;
    box.append(link, price, distance);
    return box;
  }

  async function draw() {
    const response = await fetch(element.dataset.feed, {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
    });
    if (!response.ok) throw new Error(`The server answered ${response.status}`);
    const { campus, listings, unmappedCount } = await response.json();

    const map = L.map(element).setView([campus.lat, campus.lng], 14);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors', // fixed text, not from the server
      // OpenStreetMap's tile servers refuse requests that carry no Referer. The site's
      // own policy is "no-referrer", so the tile images alone send the site's address
      // (the origin only, never the page path or the filters in it).
      referrerPolicy: 'strict-origin-when-cross-origin',
    }).addTo(map);

    // The campus: a gold dot, so it reads differently from the listing pins.
    L.circleMarker([campus.lat, campus.lng], {
      radius: 9,
      color: '#234740',
      fillColor: '#e8b04b',
      fillOpacity: 1,
      weight: 2,
    })
      .addTo(map)
      .bindTooltip('Santa Clara University');

    const points = [[campus.lat, campus.lng]];
    for (const listing of listings) {
      L.marker([listing.lat, listing.lng], { title: listing.title })
        .addTo(map)
        .bindPopup(popupFor(listing));
      points.push([listing.lat, listing.lng]);
    }
    if (listings.length > 0) map.fitBounds(points, { padding: [40, 40], maxZoom: 16 });

    const onMap =
      listings.length === 0
        ? 'No listings with a map location match.'
        : `${listings.length} ${listings.length === 1 ? 'listing' : 'listings'} on the map. Click a pin for details.`;
    // The list can show more than the map: say so, so the two don't look like they disagree.
    const unmapped =
      unmappedCount > 0
        ? ` ${unmappedCount} more ${unmappedCount === 1 ? 'has' : 'have'} no map location (see the list).`
        : '';
    status.textContent = `${onMap}${unmapped} The campus is the gold dot.`;
  }

  draw().catch(() => {
    status.textContent = 'The map could not be loaded. Try again, or use the list of listings.';
  });
})();
