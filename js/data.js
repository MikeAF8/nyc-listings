'use strict';

/* ============================================================
   DATA.JS — SERVER DATA, SCORING, AND EXPORTS
   ============================================================

   Contains:
   - listing validation
   - emergency browser cache
   - /api/listings loading
   - opportunity-score calculations
   - borough medians
   - CSV/JSON export helpers

   These are normal browser scripts rather than ES modules.
   index.html loads them in dependency order.
   ============================================================ */

function isValidAppRecord(record) {
  return (record && typeof record.id === 'string' && Number.isFinite(Number(record.lat)) &&
    Number.isFinite(Number(record.lng)) && Number.isFinite(Number(record.price)) &&
    Number(record.price) > 0
  );
}

function loadLiveCache() {
  try {
    const raw = localStorage.getItem(LIVE_CACHE_KEY);

    if (!raw){
      return null;
    }

    const parsed = JSON.parse(raw);

    if (parsed && Array.isArray(parsed.data) && parsed.data.every(isValidAppRecord)) {
      return parsed;
    }

  } catch (error){
    console.warn('Cached live data could not be read.', error);
  }

  return null;
}

function saveLiveCache(records, fetchedAt) {
  try {
    localStorage.setItem(LIVE_CACHE_KEY, JSON.stringify({
        fetchedAt: fetchedAt,
        data: records
    }));
  } catch (error){
    console.warn('Could not save live-data cache.', error);
  }
}


function setDataBadge(text, state) {
  const badge = document.getElementById('dataSourceBadge');

  if (!badge){
    return;
  }

  badge.textContent = text;
  badge.classList.remove('loading', 'error');

  if (state){
    badge.classList.add(state);
  }
}


/* Convert a server week key such as "2026-08-17" into a readable date.
   We build the Date from year/month/day pieces so browser time-zone rules do
   not accidentally display the previous evening. */
function formatWeekDate(weekKey) {
  if (!weekKey){
    return 'the next Monday';
  }

  const parts = weekKey.split('-').map(Number);

  if (parts.length !== 3 || parts.some(value => !Number.isFinite(value))) {
    return weekKey;
  }

  const localDate = new Date(parts[0], parts[1] - 1, parts[2]);

  return localDate.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }
  );
}

async function fetchLiveListings(userRequestedCheck = false){
  if (loadingLiveData){
    return;
  }

  loadingLiveData = true;

  const refreshButton = document.getElementById('refreshDataBtn');

  if (refreshButton){
    refreshButton.disabled = true;
    refreshButton.textContent = 'Checking saved data...';
  }

  setDataBadge('CHECKING WEEKLY CSV', 'loading');

  try {
    /*
      Normal page load:
        server.js decides whether the regular weekly refresh is due.

      User clicks "Check weekly update":
        retryFailed=1 allows server.js to use the ONE protected same-week
        retry for borough requests that previously failed. The server still
        refuses unnecessary or repeated provider calls.
    */
    const listingRequestUrl = userRequestedCheck
        ? LIVE_API_URL + '?retryFailed=1' : LIVE_API_URL;

    const response = await fetch(listingRequestUrl);

    let payload = null;

    try {
      payload = await response.json();
    } catch (error){
      payload = null;
    }

    if (!response.ok){
      throw new Error(payload && payload.error
          ? payload.error
          : `Listing request failed (${response.status}).`
      );
    }

    const rows = payload && payload.listings;

    if (!Array.isArray(rows)){
      throw new Error('The server returned an unexpected listing response.');
    }

    /* Records arrive already normalized because server.js stores the exact
       app record format in the two CSV files. */
    const normalized = rows.filter(isValidAppRecord);

    dataSyncWarning = payload.warning || '';

    /*
      An NYC active-listing dataset should not legitimately be empty.

      If the server returns zero records but this browser still has a previous
      non-empty cache, keep showing that cache instead of replacing it with
      an empty array. This is only a fallback; the server CSV remains the
      source of truth when it contains data.
    */
    if (normalized.length === 0) {
      const cached = loadLiveCache();

      if (cached && Array.isArray(cached.data) && cached.data.length > 0) {

        data = cached.data;
        dataSourceLabel = 'Browser fallback cache';
        dataLastUpdated = cached.fetchedAt || null;
        nextRentCastRefreshWeek = payload.nextRentCastRefreshWeek || null;

        rentcastCount = data.filter(record => record.source === 'RentCast').length;

        customCount = data.filter(record => record.source === 'Custom').length;

        dataSyncWarning =
          (
            payload.warning
              ? payload.warning + ' '
              : ''
          ) +
          'The server CSV is empty, so the last non-empty browser cache is being shown.';

        selectedId = data.some(
          record => record.id === selectedId
        ) ? selectedId : null;

        computeScores();
        renderAll();

        if (data.length && !appReady) {
          map.fitBounds(
            L.latLngBounds(
              data.map(record => [record.lat, record.lng])
            ).pad(0.05)
          );
        }

        syncZoomSlider();
        setDataBadge('CACHED DATA', 'error');

        if (userRequestedCheck) {
          toast('The server CSV is empty. Showing the last non-empty browser cache.');
        }

        return;
      }
    }

    data = normalized;
    selectedId = data.some(record => record.id === selectedId) ? selectedId : null;

    dataSourceLabel = payload.source || 'Saved CSV data';
    dataLastUpdated = payload.fetchedAt || null;
    nextRentCastRefreshWeek = payload.nextRentCastRefreshWeek || null;
    rentcastCount = Number(payload.rentcastCount || 0);
    customCount = Number(payload.customCount || 0);

    /*
      Never overwrite a useful browser fallback cache with an empty dataset.
    */
    if (data.length > 0) {
      saveLiveCache(data, dataLastUpdated);
    }

    computeScores();
    renderAll();

    if (data.length && !appReady){
      map.fitBounds(
        L.latLngBounds(
          data.map(record => [record.lat, record.lng])
        ).pad(0.05)
      );
    }

    syncZoomSlider();

    if (data.length === 0) {
      setDataBadge(dataSyncWarning ? 'SYNC ERROR' : 'NO LISTINGS', 'error');
    } else if (dataSyncWarning) {
      setDataBadge('SYNC WARNING', 'error');
    } else {
      setDataBadge('WEEKLY CSV', '');
    }

    if (userRequestedCheck){
      if (payload.refreshed){
        toast(`Weekly borough refresh completed. ${rentcastCount} RentCast + ${customCount} custom listings loaded.`);
      }else if (payload.warning) {
        toast(payload.warning);
      }else if(nextRentCastRefreshWeek){
        toast(`No RentCast call needed yet. Next weekly refresh begins Monday, ${formatWeekDate(nextRentCastRefreshWeek)}.`);
      } else {
        toast(`Loaded ${rentcastCount} RentCast + ${customCount} custom listings from CSV.`);
      }
    }

    if (payload.warning){
      console.warn(payload.warning);
    }
  } catch (error){
    console.error(error);

    const cached = loadLiveCache();

    if (!data.length && cached){
      data = cached.data;
      dataLastUpdated = cached.fetchedAt;
      dataSourceLabel = 'Browser fallback cache';

      computeScores();
      renderAll();
      setDataBadge('CACHED DATA', 'error');

      toast('The server could not be reached. Showing the last browser fallback cache.');
    } else {
      setDataBadge('DATA ERROR', 'error');

      toast(error.message || 'Could not load saved listings.');

    }
  } finally {
    loadingLiveData = false;

    if (refreshButton){
      refreshButton.disabled = false;
      refreshButton.textContent = 'Check weekly update';
    }
  }
}

/* ============================================================
   5. OPPORTUNITY SCORING (BOROUGH-RELATIVE)
   ============================================================
   Each component is a percentile rank among listings in the SAME borough:
   - Price value (40%): lower asking $/sqft than borough peers scores higher
   - Transit access (20%): transit score / 100 (already 0-100 scale)
   - Seller motivation (20%): longer days-on-market percentile (70%) + Price Reduced flag (30%)
   - Carrying cost (20%): lower HOA per sqft than borough peers scores higher
   Recomputed from the live dataset whenever listings change. */
function pctRank(values, value) {
  if (values.length <= 1) {
    return 0.5;
  }

  let belowCount = 0;
  let equalCount = 0;

  for (const item of values) {
    if (item < value) {
      belowCount++;
    } else if (item === value) {
      equalCount++;
    }
  }

  return (belowCount + 0.5 * equalCount) / values.length;
}

function computeScores() {
  const byBorough = {};

  for (const record of data) {
    (
      byBorough[record.borough] =
      byBorough[record.borough] || []
    ).push(record);
  }

  for (const borough in byBorough) {
    const group = byBorough[borough];

    /* Calculate $/sqft only for listings that actually have square footage. */
    for (const record of group) {
      const sqft = Number(record.sqft);
      const hasSquareFootage =
        Number.isFinite(sqft) && sqft > 0;

      record.ppsf = hasSquareFootage
        ? record.price / sqft
        : null;
    }

    const pricesPerSqft = group.map(record => record.ppsf)
      .filter(value => Number.isFinite(value));

    const daysOnMarket = group.map(record => Number(record.dom))
      .filter(value => Number.isFinite(value));

    const hoaPerSqft = group
      .filter(record => Number.isFinite(record.ppsf))
      .map(record => Number(record.hoa || 0) / Number(record.sqft));

    for (const record of group) {
      const hasPriceValue =
        Number.isFinite(record.ppsf) &&
        pricesPerSqft.length > 0;

      const value = hasPriceValue
        ? 1 - pctRank(pricesPerSqft, record.ppsf)
        : null;

      const hasMotivation =
        Number.isFinite(Number(record.dom)) &&
        daysOnMarket.length > 0;

      const motivation = hasMotivation ? (
        0.7 * pctRank(daysOnMarket, Number(record.dom)) +
        0.3 * (record.status === 'Price Reduced' ? 1 : 0)
      ) : null;

      const hasCarryingCost = Number.isFinite(record.ppsf) && 
        Number.isFinite(Number(record.hoa)) && hoaPerSqft.length > 0;

      const carryingCost = hasCarryingCost ? 1 - pctRank(
            hoaPerSqft, Number(record.hoa || 0) / Number(record.sqft)
      ) : null;

      const hasTransitScore = record.transit !== null &&
        record.transit !== '' && Number.isFinite(Number(record.transit));

      const transit = hasTransitScore ? Math.max(0,Math.min(100, Number(record.transit))) / 100 : null;

      /*
        Start with the original factor weights, then redistribute any missing
        factor's weight across the factors that ARE available.

        This lets a listing remain visible when square footage is missing
        without pretending that we know its $/sqft.
      */
      const baseWeights = {
        value: 0.40,
        transit: 0.20,
        motiv: 0.20,
        carry: 0.20
      };

      const available = {
        value: Number.isFinite(value),
        transit: Number.isFinite(transit),
        motiv: Number.isFinite(motivation),
        carry: Number.isFinite(carryingCost)
      };

      const availableBaseWeight = Object.keys(baseWeights)
        .filter(key => available[key])
        .reduce(
          (total, key) => total + baseWeights[key], 0
        );

      const weights = {
        value: 0,
        transit: 0,
        motiv: 0,
        carry: 0
      };

      if (availableBaseWeight > 0) {
        for (const key of Object.keys(weights)) {
          if (available[key]) {
            weights[key] = baseWeights[key] / availableBaseWeight;
          }
        }
      }

      const score = weights.value * (value || 0) + weights.transit * (transit || 0) +
        weights.motiv * (motivation || 0) + weights.carry * (carryingCost || 0);

      record.parts = {
        value,
        transit,
        motiv: motivation,
        carry: carryingCost,
        weights,
        transitAvailable: hasTransitScore,
        squareFootageAvailable: Number.isFinite(record.ppsf),
        limitedData:
          !Number.isFinite(record.ppsf) ||
          !hasTransitScore
      };

      record.score = Math.round(100 * score);

    }
  }
}

function boroughMedianPpsf(borough) {
  const pricesPerSqft = data.filter(record => record.borough === borough)
    .map(record => record.ppsf)
    .filter(value => Number.isFinite(value));

  return median(pricesPerSqft);
}

function tier(score) {
  if (score >= 70) {
    return 'strong';
  }

  if (score >= 50) {
    return 'mod';
  }

  return 'low';
}

function tierColor(score) {
  const highContrastMode =
    document.documentElement.dataset.theme === 'contrast';

  if (score >= 70) {
    return highContrastMode ? '#14532d' : '#16a34a';
  }

  if (score >= 50) {
    return highContrastMode ? '#7c2d12' : '#d97706';
  }

  return highContrastMode ? '#1e293b' : '#64748b';
}

function tierLabel(score) {
  if (score >= 70) {
    return 'Strong';
  }

  if (score >= 50) {
    return 'Moderate';
  }

  return 'Lower';
}


/* ============================================================
   12. EXPORTS
   ============================================================ */
const CSV_HEADERS = [
  'Listing_ID',
  'Borough',
  'Neighborhood',
  'Street_Address',
  'City',
  'State',
  'Latitude',
  'Longitude',
  'Property_Type',
  'Bedrooms',
  'Bathrooms',
  'Square_Feet',
  'Listing_Price',
  'Price_per_SqFt',
  'Status',
  'Days_on_Market',
  'Year_Built',
  'HOA_Monthly',
  'Parking',
  'Transit_Score',
  'Amenities',
  'Data_Note'
];

function csvCell(value) {
  const text = String(value ?? '');

  if (/[",\n]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"';
  }

  return text;
}

function toCSV(rows) {
  const lines = [
    CSV_HEADERS.join(',')
  ];

  for (const record of rows) {
    const row = [
      record.id,
      record.borough,
      record.neighborhood,
      record.address,
      'New York',
      'NY',
      record.lat,
      record.lng,
      record.type,
      record.beds,
      record.baths,
      record.sqft ?? '',
      record.price,
      Number.isFinite(record.ppsf)
        ? record.ppsf.toFixed(2)
        : '',
      record.status,
      record.dom,
      record.year,
      record.hoa,
      record.parking,
      record.transit,
      record.amenities,
      record.note || ''
    ];

    lines.push(row.map(csvCell).join(','));
  }

  return lines.join('\r\n');
}

function download(fileName, content, mimeType) {
  const link = document.createElement('a');

  const fileBlob = new Blob([content], { type: mimeType });

  link.href = URL.createObjectURL(fileBlob);
  link.download = fileName;
  link.click();

  setTimeout(() => URL.revokeObjectURL(link.href), 4000);

}

function today() {
  return new Date().toISOString().slice(0, 10);
}
document.getElementById('exportCsvBtn').onclick = async () => {
  const hasAdminSession = await ensureAdminSession();

  if (!hasAdminSession) {
    return;
  }

  download('nyc_listings_' + today() + '.csv', toCSV(data), 'text/csv');

  toast('CSV exported (' + data.length + ' listings).');
};
document.getElementById('exportJsonBtn').onclick = async () => {
  const hasAdminSession = await ensureAdminSession();

  if (!hasAdminSession) {
    return;
  }

  download('nyc_listings_' + today() + '.json', JSON.stringify(data, null, 2), 'application/json');

  toast('JSON exported (' + data.length + ' listings).');
};
document.getElementById('exportShortlistBtn').onclick = () => {
  const shortlistedRows = data.filter(
    record => shortlist.has(record.id)
  );

  if (!shortlistedRows.length) {
    toast('Shortlist is empty — click the ★ on a listing first.');
    return;
  }

  download('nyc_shortlist_' + today() + '.csv', toCSV(shortlistedRows), 'text/csv');

  toast('Shortlist exported (' + shortlistedRows.length + ' listings).');
};

document.getElementById('refreshDataBtn').onclick = () => {
  fetchLiveListings(true);
};

function downloadServerCsv(url) {
  /* The endpoint itself verifies the HttpOnly admin session. */
  window.location.href = url;
}

const rentcastCsvButton = document.getElementById('downloadRentcastCsvBtn');
const customCsvButton = document.getElementById('downloadCustomCsvBtn');

if (rentcastCsvButton){
  rentcastCsvButton.onclick = async () => {
    if (!(await ensureAdminSession())) return;
    downloadServerCsv(RENTCAST_CSV_URL);
  };
}

if (customCsvButton){
  customCsvButton.onclick = async () => {
    if (!(await ensureAdminSession())) return;
    downloadServerCsv(CUSTOM_CSV_URL);
  };
}
