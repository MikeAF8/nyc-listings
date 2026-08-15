'use strict';

/* ============================================================
   MAIN.JS — EVENT WIRING, THEMES, AND STARTUP
   ============================================================

   Load this file last.

   Contains:
   - tabs
   - filter input event handlers
   - clear-filters behavior
   - detail-panel keyboard behavior
   - theme selection
   - initializeApp()

   These are normal browser scripts rather than ES modules.
   index.html loads them in dependency order.
   ============================================================ */

/* ============================================================
   13. EVENT LISTENERS / UI WIRING
   ============================================================ */
document.querySelectorAll('.tab').forEach(tab => {
  tab.onclick = () => {
    document.querySelectorAll('.tab').forEach(otherTab => {
      otherTab.classList.remove('active');
      otherTab.setAttribute('aria-selected', 'false');
    });

    document.querySelectorAll('.tabpane').forEach(pane => {
      pane.classList.remove('active');
    });

    tab.classList.add('active');
    tab.setAttribute('aria-selected', 'true');

    document
      .getElementById('pane-' + tab.dataset.tab)
      .classList.add('active');
  };
});

document.querySelector('.tabs').addEventListener(
  'keydown',
  event => {
    const isArrowKey =
      event.key === 'ArrowLeft' ||
      event.key === 'ArrowRight';

    if (!isArrowKey) {
      return;
    }

    const tabs = [
      ...document.querySelectorAll('.tab')
    ];

    const currentIndex =
      tabs.indexOf(document.activeElement);

    if (currentIndex < 0) {
      return;
    }

    const direction =
      event.key === 'ArrowRight'
        ? 1
        : tabs.length - 1;

    const nextIndex =
      (currentIndex + direction) % tabs.length;

    const nextTab = tabs[nextIndex];

    nextTab.focus();
    nextTab.click();
  }
);

document.getElementById('detailClose').onclick = closeDetail;

/* Keep wheel scrolling inside the detail panel: never let it chain to the page or map.
   overscroll-behavior handles most browsers; this covers wheel events at the scroll
   extremes and over non-scrollable parts of the panel. Attached once — the panel
   element persists; only its inner HTML is re-rendered. */
document.getElementById('detail').addEventListener(
  'wheel',
  event => {
    event.stopPropagation();

    const scrollArea =
      event.target.closest('.dbody');

    if (!scrollArea) {
      event.preventDefault();
      return;
    }

    const isAtTop =
      scrollArea.scrollTop <= 0 &&
      event.deltaY < 0;

    const isAtBottom =
      scrollArea.scrollTop + scrollArea.clientHeight >=
        scrollArea.scrollHeight - 1 &&
      event.deltaY > 0;

    if (isAtTop || isAtBottom) {
      event.preventDefault();
    }
  },
  { passive: false }
);

/* Search box */
document.getElementById('fSearch').oninput = event => {
  filters.search = event.target.value;
  renderAll();
};

/* Minimum price */
document.getElementById('fPriceMin').oninput = event => {
  filters.priceMin =
    event.target.value === ''
      ? null
      : Number(event.target.value);

  renderAll();
};

/* Maximum price */
document.getElementById('fPriceMax').oninput = event => {
  filters.priceMax =
    event.target.value === ''
      ? null
      : Number(event.target.value);

  renderAll();
};

/* Minimum bedrooms */
document.getElementById('fBeds').onchange = event => {
  filters.beds = Number(event.target.value);
  renderAll();
};

/* Minimum opportunity score */
document.getElementById('fScore').oninput = event => {
  filters.score = Number(event.target.value);

  document.getElementById('fScoreVal').textContent =
    event.target.value;

  renderAll();
};

/* Fetched/provider listing checkbox */
document.getElementById(
  'fSourceFetched'
).onchange = event => {
  filters.showFetchedListings =
    event.target.checked;

  renderAll();
};

/* Custom listing checkbox */
document.getElementById(
  'fSourceCustom'
).onchange = event => {
  filters.showCustomListings =
    event.target.checked;

  renderAll();
};

/* Shortlisted-only checkbox */
document.getElementById('fShortlist').onchange = event => {
  filters.shortlistOnly = event.target.checked;
  renderAll();
};

/* Sort menu */
document.getElementById('sortSel').onchange = () => {
  renderAll();
};

/* Clear every filter and reset the matching form controls. */
document.getElementById('clearFilters').onclick = () => {
  filters.boroughs.clear();
  filters.types.clear();
  filters.statuses.clear();

  filters.priceMin = null;
  filters.priceMax = null;
  filters.beds = 0;
  filters.score = 0;

  filters.showFetchedListings = true;
  filters.showCustomListings = true;

  filters.shortlistOnly = false;
  filters.search = '';

  document.getElementById('fSearch').value = '';
  document.getElementById('fPriceMin').value = '';
  document.getElementById('fPriceMax').value = '';
  document.getElementById('fBeds').value = '0';
  document.getElementById('fScore').value = '0';
  document.getElementById('fScoreVal').textContent = '0';

  document.getElementById(
    'fSourceFetched'
  ).checked = true;

  document.getElementById(
    'fSourceCustom'
  ).checked = true;

  document.getElementById('fShortlist').checked = false;

  renderChips();
  renderAll();
};

/* ============================================================
   14. THEMES AND APP STARTUP
   ============================================================ */
const THEME_KEY = 'nycAcqReview_theme_v1';
const THEMES = [
  'light',
  'night',
  'blueprint',
  'contrast'
];
const themeSel = document.getElementById('themeSel');
function applyTheme(theme) {
  if (!THEMES.includes(theme)) {
    theme = 'light';
  }

  document.documentElement.dataset.theme = theme;
  themeSel.value = theme;

  try {
    localStorage.setItem(
      THEME_KEY,
      theme
    );
  } catch (error) {
    console.warn(
      'Theme preference could not be saved.',
      error
    );
  }

  if (appReady) {
    /* Marker and score colors depend on the selected theme. */
    renderAll();
  }
}
themeSel.onchange = () => {
  applyTheme(themeSel.value);
};

function loadSavedTheme() {
  try {
    return localStorage.getItem(THEME_KEY) || 'light';
  } catch (error) {
    return 'light';
  }
}

applyTheme(
  loadSavedTheme()
);

/* ---------- Init ---------- */
async function initializeApp(){
  renderChips();

  /* Restore an existing HttpOnly admin session if it is still valid. */
  await restoreAdminSession();

  /* Every page load reads the merged server dataset. server.js decides
     whether the RentCast CSV is due for its once-per-day update. */
  renderAll();
  await fetchLiveListings(false);

  appReady = true;
  renderAll();
}

initializeApp();
