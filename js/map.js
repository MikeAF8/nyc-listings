'use strict';

/* ============================================================
   MAP.JS — LEAFLET MAP AND LOCATION PICKING
   ============================================================

   Contains:
   - Leaflet map creation
   - OpenStreetMap tiles
   - zoom controls
   - reverse geocoding
   - Pick location on map
   - listing markers and marker clicks

   These are normal browser scripts rather than ES modules.
   index.html loads them in dependency order.
   ============================================================ */

/* ============================================================
   9. LEAFLET MAP
   ============================================================ */
const ZOOM_MIN = 9;
const ZOOM_MAX = 19;
const map = L.map('map', {
  zoomControl: false,            // replaced by the custom vertical slider control
  minZoom: ZOOM_MIN,
  maxZoom: ZOOM_MAX,
  scrollWheelZoom: true,
  wheelPxPerZoomLevel: 200,      // default is 60 — much gentler wheel zoom
  wheelDebounceTime: 40,
  zoomSnap: 0.25,                // allow fine-grained zoom levels
  zoomDelta: 0.5
}).setView([40.7128, -74.006], 11);
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

/* --- Vertical zoom slider: slider drives the map; wheel/buttons/fitBounds drive the slider --- */
const zslider = document.getElementById('zslider');
function syncZoomSlider() {
  const currentZoom = map.getZoom();

  if (
    Number.isFinite(currentZoom) &&
    Number(zslider.value) !== currentZoom
  ) {
    zslider.value = currentZoom;
  }
}

zslider.addEventListener('input', () => {
  const requestedZoom = Number(zslider.value);

  const safeZoom = Math.max(
    ZOOM_MIN,
    Math.min(ZOOM_MAX, requestedZoom)
  );

  if (map.getZoom() !== safeZoom) {
    map.setZoom(
      safeZoom,
      { animate: false }
    );
  }
});

map.on(
  'zoom zoomend',
  syncZoomSlider
);

document.getElementById('zoomInBtn').onclick = () => {
  map.setZoom(
    Math.min(
      ZOOM_MAX,
      map.getZoom() + 1
    )
  );
};

document.getElementById('zoomOutBtn').onclick = () => {
  map.setZoom(
    Math.max(
      ZOOM_MIN,
      map.getZoom() - 1
    )
  );
};

const legend = L.control({ position: 'bottomleft' });
legend.onAdd = function() {
  const legendElement =
    L.DomUtil.create('div', 'legend');

  legendElement.innerHTML = `
    <b>Opportunity score (borough-relative)</b><br>

    <span class="dot" style="background:#16a34a"></span>
    Strong (70–100)<br>

    <span class="dot" style="background:#d97706"></span>
    Moderate (50–69)<br>

    <span class="dot" style="background:#64748b"></span>
    Lower (0–49)<br>

    <span
      class="dot"
      style="background:#fff;border:2px dashed #6d28d9;width:8px;height:8px;"
    ></span>
    Dashed ring = Pending (under contract)<br>

    <span style="color:var(--secondary-text-color)">
      Color reflects relative value within each borough — <b>not</b> price.
      ★ = shortlisted.
    </span>
  `;

  return legendElement;
};
legend.addTo(map);

/*
  Ask our Node server to turn coordinates into an approximate street address.

  The browser does NOT call the public geocoding provider directly.
*/
async function reverseGeocodeMapPoint(lat, lng) {
  const query =
    new URLSearchParams({
      lat: String(lat),
      lng: String(lng)
    });

  const response =
    await fetch(
      '/api/reverse-geocode?' +
      query.toString(),
      {
        method: 'GET',
        credentials: 'same-origin'
      }
    );

  let payload = {};

  try {
    payload =
      await response.json();
  } catch (error) {
    payload = {};
  }

  if (!response.ok) {
    const message =
      payload.error ||
      'The address lookup failed.';

    const lookupError =
      new Error(message);

    lookupError.status =
      response.status;

    throw lookupError;
  }

  return payload;
}

map.on('click', async event => {
  if (!pickingLocation) {
    return;
  }

  const lat =
    event.latlng.lat;

  const lng =
    event.latlng.lng;

  const latitudeInput =
    document.getElementById('inLat');

  const longitudeInput =
    document.getElementById('inLng');

  const addressInput =
    document.getElementById('inAddress');

  const neighborhoodInput =
    document.getElementById('inNeighborhood');

  const boroughInput =
    document.getElementById('inBorough');

  const pickHint =
    document.getElementById('pickHint');

  const formModal =
    document.getElementById('formModal');

  /*
    Coordinates are always filled immediately.

    Even if the address service is temporarily unavailable, the user's map
    selection is never lost.
  */
  latitudeInput.value =
    lat.toFixed(6);

  longitudeInput.value =
    lng.toFixed(6);

  pickingLocation = false;

  /*
    Reopen the form immediately so the user is not left waiting on the map.
  */
  formModal.classList.add('open');

  pickHint.textContent =
    'Looking up street and neighborhood from OpenStreetMap…';

  pickHint.style.display =
    'block';

  toast(
    'Coordinates set. Looking up the address…'
  );

  try {
    const location = await reverseGeocodeMapPoint(lat, lng);

    let fieldsFilled = 0;

    if (location.streetAddress) {
      addressInput.value = location.streetAddress;

      fieldsFilled += 1;
    }

    if (location.neighborhood) {
      neighborhoodInput.value = location.neighborhood;

      fieldsFilled += 1;
    }

    /*
      If the reverse lookup can confidently identify one of our five boroughs,
      update the borough field too. The normal geographic validation still
      runs when the listing is saved.
    */
    if (location.borough && BOROUGHS.includes(location.borough)) {
      boroughInput.value = location.borough;
    }

    if (fieldsFilled === 2) {
      toast('Street and neighborhood filled from the map location.');
    } else if (fieldsFilled === 1) {
      toast('Some address information was filled. Please verify the remaining field.');
    } else {
      toast('Coordinates were set, but no street or neighborhood was found. Enter them manually.');
    }

    pickHint.textContent = 'Address lookup uses OpenStreetMap. ' +
      'Please verify the filled street and neighborhood before saving.';
  } catch (error) {
    console.error('Address lookup failed:', error);

    /*
      If the admin session expired, update the visible admin state.
      The coordinates remain in the form either way.
    */
    if (error.status === 401) {
      setAdminMode(false);
    }

    pickHint.textContent =
      'Coordinates were set, but the automatic address lookup was unavailable. ' +
      'Enter the street and neighborhood manually.';

    toast('Coordinates set. Automatic address lookup was unavailable.');
  }
});

function drawMarkers(list) {
  const listingIdsToKeep = new Set(
    list.map(record => record.id)
  );

  /* Remove markers for listings that are no longer visible. */
  for (const id in markers) {
    if (!listingIdsToKeep.has(id)) {
      map.removeLayer(markers[id]);
      delete markers[id];
    }
  }

  for (const record of list) {
    const isSelected = record.id === selectedId;

    const isShortlisted = shortlist.has(record.id);

    const markerOptions = {
      radius: isSelected ? 11 : 8,
      fillColor: tierColor(record.score),
      fillOpacity: 0.88,
      color: isSelected
        ? '#0f172a'
        : (
            record.status === 'Pending'
              ? '#6d28d9'
              : '#ffffff'
          ),
      weight: isSelected ? 3 : 2,
      dashArray:
        record.status === 'Pending'
          ? '3,3'
          : null
    };

    const existingMarker = markers[record.id];

    if (existingMarker) {
      existingMarker.setLatLng([record.lat, record.lng])
        .setStyle(markerOptions)
        .setRadius(markerOptions.radius);
    } else {
      const newMarker = L.circleMarker(
        [record.lat, record.lng],
        markerOptions
      ).addTo(map);

      newMarker.on('click', () => {
        if (!pickingLocation) {
          selectListing(record.id, false);
        }
      });

      markers[record.id] = newMarker;
    }

    const tooltipHtml = `
      ${isShortlisted ? '★ ' : ''}${esc(record.address)}<br>
      ${esc(record.neighborhood)}, ${esc(record.borough)}<br>
      ${fmtMoney(record.price)} · Score ${record.score}
    `;

    markers[record.id].bindTooltip(
      tooltipHtml,
      {
        direction: 'top',
        offset: [0, -6]
      }
    );
  }
}
