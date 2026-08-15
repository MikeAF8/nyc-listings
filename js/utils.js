'use strict';

/* ============================================================
   UTILS.JS — REUSABLE HELPERS
   ============================================================

   Contains:
   - median calculations
   - money formatting
   - HTML escaping
   - focus management
   - confirmation modal
   - toast messages
   - status tags
   - custom listing ID generation

   These are normal browser scripts rather than ES modules.
   index.html loads them in dependency order.
   ============================================================ */

/* ============================================================
   8. SMALL HELPER FUNCTIONS
   ============================================================ */
function median(values) {
  if (!values.length) {
    return null;
  }

  const sortedValues = [...values].sort(
    (first, second) => first - second
  );

  const middleIndex = Math.floor(
    sortedValues.length / 2
  );

  const hasOddNumberOfValues =
    sortedValues.length % 2 === 1;

  if (hasOddNumberOfValues) {
    return sortedValues[middleIndex];
  }

  return (
    sortedValues[middleIndex - 1] +
    sortedValues[middleIndex]
  ) / 2;
}

function fmtMoney(number) {
  if (number == null) {
    return '–';
  }

  if (number >= 1_000_000) {
    return '$' + (number / 1_000_000).toFixed(2).replace(/\.?0+$/, '') + 'M';
  }

  if (number >= 1_000) {
    return '$' + Math.round(number / 1_000) + 'K';
  }

  return '$' + Math.round(number);
}

function fmtMoneyFull(number) {
  return '$' + Math.round(number).toLocaleString('en-US');
}

function esc(value) {
  const htmlCharacters = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };

  return String(value).replace(
    /[&<>"']/g,
    character => htmlCharacters[character]
  );
}

/* ---------- Focus management helpers ---------- */
let confirmReturnEl = null;
let formReturnEl = null;
let detailReturnEl = null;
let detailReturnId = null;
function refocus(element, fallbackSelector) {
  if (element && document.contains(element)) {
    element.focus();
    return;
  }

  if (fallbackSelector) {
    const fallbackElement =
      document.querySelector(fallbackSelector);

    if (fallbackElement) {
      fallbackElement.focus();
    }
  }
}

function trapTab(event, container) {
  const focusableElements = [
    ...container.querySelectorAll(
      'button, input, select, textarea'
    )
  ].filter(element => !element.disabled);

  if (!focusableElements.length) {
    return;
  }

  const firstElement = focusableElements[0];
  const lastElement = focusableElements[focusableElements.length - 1];

  if (event.shiftKey && document.activeElement === firstElement) {
    event.preventDefault();
    lastElement.focus();
    return;
  }

  if (!event.shiftKey && document.activeElement === lastElement) {
    event.preventDefault();
    firstElement.focus();
    return;
  }

  if (!container.contains(document.activeElement)) {
    event.preventDefault();
    firstElement.focus();
  }
}

/* Custom centered confirmation modal (replaces native confirm()) */
let confirmAction = null;

function showConfirm(opts) {
  confirmReturnEl = document.activeElement;
  document.getElementById('confirmTitle').textContent = opts.title || 'Are you sure?';
  document.getElementById('confirmMsg').innerHTML = opts.messageHtml || '';
  document.getElementById('confirmOkBtn').textContent = opts.confirmLabel || 'Confirm';
  confirmAction = opts.onConfirm || null;
  document.getElementById('confirmModal').classList.add('open');
  document.getElementById('confirmCancelBtn').focus();
}

function closeConfirm() {
  document.getElementById('confirmModal').classList.remove('open');
  confirmAction = null;
  refocus(confirmReturnEl, '.tab.active');   // return focus to trigger; fallback if it was removed
  confirmReturnEl = null;
}
document.getElementById('confirmCancelBtn').onclick = closeConfirm;

document.getElementById('confirmOkBtn').onclick = () => {
  const actionToRun = confirmAction;
  confirmAction = null;

  /* Run the action first so refocus() sees the updated page. */
  if (actionToRun) {
    actionToRun();
  }

  closeConfirm();
};

document.getElementById('confirmModal').addEventListener(
  'click',
  event => {
    const clickedBackdrop =
      event.target === document.getElementById('confirmModal');

    if (clickedBackdrop) {
      closeConfirm();
    }
  }
);

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    const confirmModal = document.getElementById('confirmModal');
    const loginModal = document.getElementById('loginModal');
    const formModal = document.getElementById('formModal');
    const detailPanel = document.getElementById('detail');

    if (confirmModal.classList.contains('open')) {
      closeConfirm();
    } else if (loginModal.classList.contains('open')) {
      closeLoginModal();
    } else if (pickingLocation) {
      pickingLocation = false;

      document.getElementById('pickHint').style.display = 'none';
      formModal.classList.add('open');
      document.getElementById('inLat').focus();

      toast('Location picking cancelled.');
    } else if (formModal.classList.contains('open')) {
      document.getElementById('formCancel').click();
    } else if (detailPanel.classList.contains('open')) {
      closeDetail();
    }
  } else if (event.key === 'Tab') {
    const confirmModal = document.getElementById('confirmModal');
    const loginModal = document.getElementById('loginModal');
    const formModal = document.getElementById('formModal');

    if (confirmModal.classList.contains('open')) {
      trapTab(event, confirmModal);
    } else if (loginModal.classList.contains('open')) {
      trapTab(event, loginModal);
    } else if (formModal.classList.contains('open')) {
      trapTab(event, formModal);
    }
  }
});

function toast(message) {
  const toastElement = document.getElementById('toast');

  toastElement.textContent = message;
  toastElement.style.display = 'block';

  clearTimeout(toastElement._h);

  toastElement._h = setTimeout(
    () => {
      toastElement.style.display = 'none';
    }, 2600);
}

function statusTags(record) {
  const tags = [];

  if (record.status === 'Pending') {
    tags.push('<span class="tag pending">PENDING — under contract</span>');
  }

  if (record.status === 'Price Reduced') {
    tags.push('<span class="tag reduced">PRICE REDUCED</span>');
  }

  if (record.status === 'New Listing') {
    tags.push('<span class="tag newl">NEW LISTING</span>');
  }

  if (record.status === 'Inactive') {
    tags.push('<span class="tag inactive">INACTIVE</span>');
  }

  if (record.source === 'Custom') {
    tags.push('<span class="tag custom">CUSTOM</span>');
  }

  if (geoMismatch(record) !== null) {
    tags.push(
      '<span class="tag geo" ' +
      'title="Coordinates do not fall inside the labeled borough — ' +
      'edit this listing to resolve.">' +
      '⚠ GEO MISMATCH</span>'
    );
  }

  return tags.join('');
}

function nextId() {
  let maximumIdNumber = 0;

  for (const record of data) {
    const match = /^CUSTOM-(\d+)$/.exec(record.id);

    if (match) {
      maximumIdNumber = Math.max(maximumIdNumber, Number(match[1]));
    }
  }

  const nextNumber = maximumIdNumber + 1;

  return 'CUSTOM-' + String(nextNumber).padStart(4, '0');
}
