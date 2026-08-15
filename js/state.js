'use strict';

/* ============================================================
   STATE.JS — CONSTANTS AND SHARED APP STATE
   ============================================================

   Contains:
   - API route constants
   - borough/type/status lists
   - NYC map boundaries and borough polygons
   - geographic helper functions
   - shared app variables
   - shortlist localStorage helpers

   These are normal browser scripts rather than ES modules.
   index.html loads them in dependency order.
   ============================================================ */

/* ============================================================
   LIVE LISTING DATA
   ============================================================

   The old version stored 100 synthetic listings directly inside
   app.js. This version asks our own server for current sale listings.

   Browser:
       app.js
         |
         v
       /api/listings
         |
         v
       server.js
         |
         v
       RentCast API

   IMPORTANT:
   The RentCast API key is ONLY used by server.js. Never put an API
   key in this front-end file because anyone can view browser code.
   ============================================================ */

const LIVE_API_URL = '/api/listings';
const CUSTOM_LISTINGS_URL = '/api/custom-listings';
const RENTCAST_CSV_URL = '/api/export/rentcast.csv';
const CUSTOM_CSV_URL = '/api/export/custom.csv';

const ADMIN_STATUS_URL = '/api/admin/status';
const ADMIN_LOGIN_URL = '/api/admin/login';
const ADMIN_LOGOUT_URL = '/api/admin/logout';

/* Browser storage is now intentionally small:
   - LIVE_CACHE_KEY is only an emergency display fallback if the server is unreachable.
   - SHORTLIST_KEY stores starred listing IDs.

   Listing records themselves are stored by server.js in TWO separate CSV files.
   Custom listings are no longer stored in localStorage. */
const LIVE_CACHE_KEY = 'nycAcqReview_live_cache_v2';
const SHORTLIST_KEY = 'nycAcqReview_shortlist_v1';

const BOROUGHS = [
  'Manhattan',
  'Brooklyn',
  'Queens',
  'Bronx',
  'Staten Island'
];

/* RentCast uses names such as "Single Family".
   normalizePropertyType() converts them into these app-friendly names. */
const TYPES = [
  'Single-Family',
  'Multi-Family',
  'Condo',
  'Townhouse',
  'Apartment',
  'Manufactured',
  'Land',
  'Co-op',
  'Other'
];

const STATUSES = [
  'Active',
  'New Listing',
  'Price Reduced',
  'Inactive',
  'Pending'
];

const PARKING = [
  'Not provided',
  'None',
  'Street',
  'Assigned',
  'Garage'
];

const NYC_BOUNDS = {
  latMin: 40.45,
  latMax: 40.95,
  lngMin: -74.30,
  lngMax: -73.65
};

/* County names are a more reliable way to determine a NYC borough
   for imported records than trying to guess from a street address. */
const COUNTY_TO_BOROUGH = {
  'New York': 'Manhattan',
  'Kings': 'Brooklyn',
  'Queens': 'Queens',
  'Bronx': 'Bronx',
  'Richmond': 'Staten Island'
};

/* Simplified borough polygons are still useful for locally-created
   records and for the map-location validation in admin mode. */
const BOROUGH_POLYGONS = {
  'Manhattan': [
    [40.698, -74.028],
    [40.755, -74.018],
    [40.832, -73.962],
    [40.858, -73.955],
    [40.880, -73.938],
    [40.876, -73.918],
    [40.834, -73.930],
    [40.809, -73.928],
    [40.796, -73.922],
    [40.775, -73.938],
    [40.735, -73.966],
    [40.710, -73.976],
    [40.7005, -74.002]
  ],
  'Bronx': [
    [40.801, -73.931],
    [40.834, -73.928],
    [40.874, -73.916],
    [40.882, -73.940],
    [40.920, -73.920],
    [40.910, -73.845],
    [40.898, -73.782],
    [40.870, -73.765],
    [40.830, -73.775],
    [40.800, -73.845],
    [40.790, -73.905]
  ],
  'Brooklyn': [
    [40.741, -73.962],
    [40.716, -73.940],
    [40.7045, -73.924],
    [40.699, -73.906],
    [40.685, -73.898],
    [40.683, -73.858],
    [40.663, -73.852],
    [40.640, -73.858],
    [40.615, -73.878],
    [40.560, -73.910],
    [40.558, -73.965],
    [40.570, -74.010],
    [40.600, -74.045],
    [40.646, -74.045],
    [40.702, -74.025],
    [40.710, -73.990],
    [40.725, -73.975]
  ],
  'Queens': [
    [40.7385, -73.958],
    [40.770, -73.945],
    [40.786, -73.925],
    [40.790, -73.855],
    [40.805, -73.840],
    [40.792, -73.775],
    [40.775, -73.725],
    [40.755, -73.700],
    [40.720, -73.700],
    [40.650, -73.700],
    [40.590, -73.730],
    [40.535, -73.945],
    [40.555, -73.950],
    [40.585, -73.900],
    [40.610, -73.875],
    [40.640, -73.855],
    [40.665, -73.850],
    [40.685, -73.855],
    [40.688, -73.895],
    [40.699, -73.902],
    [40.706, -73.918],
    [40.718, -73.938]
  ],
  'Staten Island': [
    [40.651, -74.115],
    [40.645, -74.060],
    [40.605, -74.050],
    [40.530, -74.105],
    [40.490, -74.245],
    [40.520, -74.268],
    [40.560, -74.258],
    [40.600, -74.205],
    [40.645, -74.190]
  ]
};

function pointInPoly(latitude, longitude, polygon) {
  let pointIsInside = false;

  for (
    let currentIndex = 0, previousIndex = polygon.length - 1;
    currentIndex < polygon.length;
    previousIndex = currentIndex++
  ) {
    const currentLatitude = polygon[currentIndex][0];
    const currentLongitude = polygon[currentIndex][1];
    const previousLatitude = polygon[previousIndex][0];
    const previousLongitude = polygon[previousIndex][1];

    const crossesLatitude =
      (currentLatitude > latitude) !==
      (previousLatitude > latitude);

    const intersectionLongitude =
      (previousLongitude - currentLongitude) *
      (latitude - currentLatitude) /
      (previousLatitude - currentLatitude) +
      currentLongitude;

    if (
      crossesLatitude &&
      longitude < intersectionLongitude
    ) {
      pointIsInside = !pointIsInside;
    }
  }

  return pointIsInside;
}

function boroughsAt(lat, lng) {
  return BOROUGHS.filter(
    borough => pointInPoly(lat, lng, BOROUGH_POLYGONS[borough])
  );
}

/*
  Check whether a listing's coordinates match its borough.

  Return value:
    null        = everything matches
    []          = coordinates are not inside any NYC borough polygon
    ['Queens']  = coordinates appear to be inside a different borough

  RentCast listings are already checked on the server using their county
  information before they are saved to the CSV. Because of that, we do not
  flag those records again with the simplified map polygons.

  Custom listings DO use this check because an administrator can enter their
  latitude, longitude, and borough manually.
*/
function geoMismatch(record) {
  if (
    record.source === 'RentCast' &&
    record.providerCounty
  ) {
    return null;
  }

  const matchingBoroughs = boroughsAt(
    Number(record.lat),
    Number(record.lng)
  );

  if (matchingBoroughs.includes(record.borough)) {
    return null;
  }

  return matchingBoroughs;
}

/* RentCast normalization now happens in server.js before records are written to CSV. */

/* ---------- Saved shortlist state ---------- */
function loadShortlist() {
  try {
    const raw = localStorage.getItem(SHORTLIST_KEY);

    if (raw){
      return new Set(JSON.parse(raw));
    }
  } catch (error){
    console.warn('Shortlist could not be read.', error);
  }

  return new Set();
}

function saveShortlist() {
  try {
    localStorage.setItem(
      SHORTLIST_KEY,
      JSON.stringify([...shortlist])
    );
  } catch (error){
    console.warn('Shortlist could not be saved.', error);
  }
}

/* ---------- Shared application state ---------- */
let data = [];
let shortlist = loadShortlist();

let isAdmin = false;
let adminUsername = null;
let adminSessionExpiresAt = null;
let adminExpiryTimer = null;
let loginReturnEl = null;
let selectedId = null;
let editingId = null;
let pickingLocation = false;
let markers = {};
let appReady = false;
let loadingLiveData = false;

let dataSourceLabel = 'Loading saved CSV data';

let dataLastUpdated = null;
let nextRentCastRefreshWeek = null;
let rentcastCount = 0;
let customCount = 0;
let dataSyncWarning = '';
