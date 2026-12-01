/**
 * Sends a file-upload form (same-origin script, allowed by the default CSP).
 *
 * Why a script: the app checks the CSRF token before routes run, and at that
 * point the `_csrf` field of a multipart form can't be read yet. So this sends
 * the token in the x-csrf-token header instead. Without JavaScript the form stays
 * hidden and a <noscript> note explains why.
 *
 * Use: <form data-upload data-busy-label="Uploading…" enctype="multipart/form-data" hidden>
 * with one file input, a submit button, a hidden `_csrf` input, and an element
 * marked `data-upload-status` for messages. On success the server answers
 * { location } and the page goes there.
 */
(() => {
  const MAX_BYTES = 5 * 1024 * 1024;

  document.querySelectorAll('form[data-upload]').forEach((form) => {
    form.hidden = false;
    const status = form.querySelector('[data-upload-status]');
    const button = form.querySelector('button[type="submit"]');
    const idleLabel = button.textContent;

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const file = form.querySelector('input[type="file"]').files[0];
      status.textContent = '';
      if (!file) return void (status.textContent = 'Choose a file to upload.');
      if (file.size > MAX_BYTES) {
        return void (status.textContent = 'That file is over 5 MB. Choose a smaller one.');
      }
      button.disabled = true;
      button.textContent = form.dataset.busyLabel || 'Uploading…';
      try {
        const res = await fetch(form.action, {
          method: 'POST',
          body: new FormData(form),
          headers: {
            'x-csrf-token': form.querySelector('input[name="_csrf"]').value,
            Accept: 'application/json',
          },
          credentials: 'same-origin',
        });
        const body = await res.json().catch(() => null);
        if (res.ok && body && body.location) return void window.location.assign(body.location);
        // textContent, never innerHTML: the message is shown as plain text.
        status.textContent =
          (body && body.error && body.error.message) || 'Something went wrong. Please try again.';
      } catch {
        status.textContent = 'Network problem. Please try again.';
      }
      button.disabled = false;
      button.textContent = idleLabel;
    });
  });
})();
