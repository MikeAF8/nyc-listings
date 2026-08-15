'use strict';

/* ============================================================
   BEGINNER ROADMAP FOR THIS FILE
   ============================================================

   This is the SERVER-SIDE JavaScript file. Node.js runs this file.
   The browser does NOT run it.

   This server is responsible for things that should stay private or
   persistent:

     1. Reading secret environment variables
     2. Contacting RentCast once per NYC borough at the start of each week
     3. Saving RentCast listings to rentcast_listings.csv
     4. Saving custom listings to custom_listings.csv
     5. Signing administrators in and out
     6. Serving index.html, css/ stylesheets, and js/ browser scripts
     7. Providing /api/... routes used by the browser JavaScript

   Think of the project like this:

     Browser (index.html + css/*.css + js/*.js)
                         |
                         v
                    server.js
                    /       \
                   v         v
              CSV files    RentCast

   ============================================================ */


/* ============================================================
   NYC LISTINGS - LOCAL NODE SERVER
   ============================================================

   This server has two jobs:

   1. Protect the RentCast API key.
   2. Protect administrator sign-in credentials.

   Browser JavaScript
        |
        +---- GET /api/listings ---------> RentCast
        |
        +---- /api/admin/* --------------> Admin session system

   Secrets are read from environment variables. They are never sent
   to the browser and never written into browser JavaScript.
   ============================================================ */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);

/* ============================================================
   1. LISTING DATA STORAGE
   ============================================================

   RentCast data and custom data are deliberately stored separately:

     data/rentcast_listings.csv  <- merged with the weekly RentCast borough sync
     data/custom_listings.csv    <- changed only by authenticated admin actions
     data/rentcast_meta.json     <- remembers which week was already refreshed

   This separation is important: a RentCast refresh can never overwrite a
   custom listing that an administrator added manually.
*/

const DATA_DIR = path.join(__dirname, 'data');
const RENTCAST_CSV_PATH = path.join(DATA_DIR, 'rentcast_listings.csv');
const CUSTOM_CSV_PATH = path.join(DATA_DIR, 'custom_listings.csv');
const RENTCAST_META_PATH = path.join(DATA_DIR, 'rentcast_meta.json');

const RENTCAST_API_KEY = process.env.RENTCAST_API_KEY;

/* ============================================================
   WEEKLY RENTCAST REFRESH RULE
   ============================================================

   A weekly refresh uses exactly ONE provider request for each borough:

     Manhattan      -> 1 request
     Brooklyn       -> 1 request
     Queens         -> 1 request
     Bronx          -> 1 request
     Staten Island  -> 1 request

   That is a maximum of five RentCast requests for a normal weekly refresh.

   The new week begins on MONDAY in the America/New_York time zone.
   If the server is asleep or turned off at midnight, the refresh happens
   the next time the server starts or somebody opens the site.

   Repeated browser refreshes do NOT bypass this weekly guard.
*/
const RENTCAST_TIME_ZONE = 'America/New_York';

/* Prevent two simultaneous page requests from starting the same weekly sync. */
let rentcastRefreshPromise = null;

/*
   BOROUGH SEARCH STRATEGY
   -----------------------

   RentCast supports city/state searches as well as radius searches.

   Manhattan, Brooklyn, the Bronx, and Staten Island have city values that
   map cleanly to the borough names used in listing addresses, so those four
   requests use city + state. This keeps their 500-result allowance focused
   on that borough instead of letting nearby boroughs consume the page.

   Queens is different: many Queens addresses use locality names such as
   Astoria, Flushing, Jamaica, Long Island City, and Forest Hills. For that
   reason Queens keeps a geographic search and is then filtered to Queens
   County.

   Every response is STILL checked by county before it is merged into the
   CSV. That final county check prevents accidental cross-borough records.
*/
const RENTCAST_BOROUGH_SEARCHES = [
  {
    borough: 'Manhattan',
    county: 'New York',
    searchType: 'city',
    city: 'New York',
    state: 'NY'
  },
  {
    borough: 'Brooklyn',
    county: 'Kings',
    searchType: 'city',
    city: 'Brooklyn',
    state: 'NY'
  },
  {
    borough: 'Queens',
    county: 'Queens',
    searchType: 'radius',
    latitude: 40.7282,
    longitude: -73.7949,
    radius: 15
  },
  {
    borough: 'Bronx',
    county: 'Bronx',
    searchType: 'city',
    city: 'Bronx',
    state: 'NY'
  },
  {
    borough: 'Staten Island',
    county: 'Richmond',
    searchType: 'city',
    city: 'Staten Island',
    state: 'NY'
  }
];

/*
   Increment this only when the provider-query strategy changes in a way
   that deserves one immediate refresh. Version 3 also fixes recovery from
   a failed/partial weekly sync and deliberately causes one fresh five-borough
   sync after this update is installed.
*/
const RENTCAST_SYNC_VERSION = 3;

const LISTING_CSV_HEADERS = [
  'id',
  'source',
  'providerCounty',
  'borough',
  'neighborhood',
  'address',
  'lat',
  'lng',
  'type',
  'beds',
  'baths',
  'sqft',
  'price',
  'status',
  'dom',
  'year',
  'hoa',
  'parking',
  'transit',
  'amenities',
  'note',
  'providerListingId',
  'providerLastSeen'
];

/* ============================================================
   2. ADMINISTRATOR CREDENTIALS AND SESSIONS
   ============================================================

   ADMIN_USERNAME is optional and defaults to "admin".
   ADMIN_PASSWORD is REQUIRED before administrator sign-in works.

   Example PowerShell:
     $env:ADMIN_USERNAME="mike"
     $env:ADMIN_PASSWORD="use-a-long-password-here"
*/
const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

/* Admin sessions expire after 2 hours by default.
   You can override this with ADMIN_SESSION_MINUTES. */
const requestedSessionMinutes =
  Number(process.env.ADMIN_SESSION_MINUTES || 120);

const ADMIN_SESSION_MINUTES =
  Number.isFinite(requestedSessionMinutes)
    ? Math.max(15, Math.min(1440, requestedSessionMinutes))
    : 120;

const ADMIN_SESSION_TIME_MS =
  ADMIN_SESSION_MINUTES * 60 * 1000;

const ADMIN_COOKIE_NAME = 'nyc_admin_session';

/* Brute-force protection:
   - Track failures per client IP.
   - Five failed attempts in ten minutes triggers a ten-minute block.
*/
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_BLOCK_TIME_MS = 10 * 60 * 1000;
const MAX_LOGIN_FAILURES = 5;

const sessions = new Map();
const loginAttempts = new Map();

/* ============================================================
   3. SHARED SERVER HELPERS
   ============================================================ */

const STATIC_FILES = new Set([
  '/css/base.css',
  '/css/layout.css',
  '/css/components.css',
  '/css/themes.css',
  '/css/responsive.css',

  '/js/state.js',
  '/js/utils.js',
  '/js/filters.js',
  '/js/data.js',
  '/js/map.js',
  '/js/listings.js',
  '/js/admin.js',
  '/js/main.js'
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8'
};

function sendJson(response, statusCode, value, extraHeaders = {}) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders
  });

  response.end(JSON.stringify(value));
}


/* ============================================================
   3A. MAP CLICK -> STREET / NEIGHBORHOOD LOOKUP
   ============================================================

   When an administrator clicks "Pick location on map", the browser sends
   ONLY that one latitude/longitude pair to this server.

   The server then performs a reverse-geocoding lookup.

   Why do this on the server?
   --------------------------
   1. It lets us identify the application with a proper User-Agent.
   2. It lets us enforce a request-rate limit in one place.
   3. It lets us cache repeated coordinate lookups.
   4. The browser talks only to our own /api/reverse-geocode route.

   The default provider is the public OpenStreetMap Nominatim service.
   If this project later needs another provider, set:

     NOMINATIM_BASE_URL

   without changing the browser JavaScript.
*/

const NOMINATIM_BASE_URL =
  process.env.NOMINATIM_BASE_URL ||
  'https://nominatim.openstreetmap.org';

const NOMINATIM_USER_AGENT =
  process.env.NOMINATIM_USER_AGENT ||
  'NYCListings/1.0 (admin map reverse-geocoding)';

/*
  The public Nominatim service has a strict maximum rate.

  We wait a little more than one second between provider calls.
*/
const NOMINATIM_MIN_INTERVAL_MS = 1100;

/*
  A broad NYC bounding box.

  This is NOT used to decide the borough.
  It simply prevents this NYC-only app from sending accidental lookups
  for coordinates far outside New York City.
*/
const NYC_REVERSE_GEOCODE_BOUNDS = {
  latMin: 40.45,
  latMax: 40.95,
  lngMin: -74.30,
  lngMax: -73.65
};

/*
  Cache coordinates rounded to five decimal places.

  Five decimal places is roughly meter-level precision, which is more
  than enough for avoiding an immediate duplicate lookup after a user
  clicks the same spot again.
*/
const reverseGeocodeCache = new Map();

let reverseGeocodeQueue =
  Promise.resolve();

let lastNominatimRequestAt = 0;

function sleep(milliseconds) {
  return new Promise(resolve => {
    setTimeout(resolve, milliseconds);
  });
}

function coordinateIsInsideNycBounds(lat, lng) {
  return (
    lat >= NYC_REVERSE_GEOCODE_BOUNDS.latMin &&
    lat <= NYC_REVERSE_GEOCODE_BOUNDS.latMax &&
    lng >= NYC_REVERSE_GEOCODE_BOUNDS.lngMin &&
    lng <= NYC_REVERSE_GEOCODE_BOUNDS.lngMax
  );
}

function firstTextValue(values) {
  for (const value of values) {
    const text =
      String(value || '')
        .trim();

    if (text) {
      return text;
    }
  }

  return '';
}

function boroughFromReverseAddress(address) {
  const county =
    String(address.county || '')
      .replace(/\s+County$/i, '')
      .trim();

  const countyMap = {
    'New York': 'Manhattan',
    'Kings': 'Brooklyn',
    'Queens': 'Queens',
    'Bronx': 'Bronx',
    'Richmond': 'Staten Island'
  };

  if (countyMap[county]) {
    return countyMap[county];
  }

  const candidates = [
    address.borough,
    address.city_district,
    address.suburb
  ];

  const boroughAliases = {
    'manhattan': 'Manhattan',
    'brooklyn': 'Brooklyn',
    'queens': 'Queens',
    'bronx': 'Bronx',
    'the bronx': 'Bronx',
    'staten island': 'Staten Island'
  };

  for (const candidate of candidates) {
    const normalized =
      String(candidate || '')
        .trim()
        .toLowerCase();

    if (boroughAliases[normalized]) {
      return boroughAliases[normalized];
    }
  }

  return '';
}

function streetFromReverseAddress(address) {
  const roadName =
    firstTextValue([
      address.road,
      address.pedestrian,
      address.residential,
      address.service,
      address.footway,
      address.path
    ]);

  const houseNumber =
    String(address.house_number || '')
      .trim();

  if (houseNumber && roadName) {
    return `${houseNumber} ${roadName}`;
  }

  return roadName;
}

function neighborhoodFromReverseAddress(address, borough) {
  /*
    OpenStreetMap address tagging can vary by neighborhood.

    Start with the most neighborhood-like values first, then use broader
    settlement values only as fallbacks.
  */
  const candidates = [
    address.neighbourhood,
    address.quarter,
    address.suburb,
    address.hamlet,
    address.village,
    address.town,
    address.city_district
  ];

  for (const candidate of candidates) {
    const text =
      String(candidate || '')
        .trim();

    if (!text) {
      continue;
    }

    const normalized =
      text.toLowerCase();

    /*
      Do not fill "Brooklyn" as both borough AND neighborhood, for example.
    */
    if (
      borough &&
      normalized === borough.toLowerCase()
    ) {
      continue;
    }

    if (
      normalized === 'new york' ||
      normalized === 'new york city'
    ) {
      continue;
    }

    return text;
  }

  return '';
}

function trimReverseCache() {
  /*
    This feature is used only for manual admin clicks, so the cache should
    remain small. Still, cap it so a long-running server cannot grow the
    Map forever.
  */
  const MAX_CACHE_ITEMS = 500;

  while (
    reverseGeocodeCache.size >
    MAX_CACHE_ITEMS
  ) {
    const oldestKey =
      reverseGeocodeCache
        .keys()
        .next()
        .value;

    reverseGeocodeCache.delete(oldestKey);
  }
}

async function reverseGeocodeNycPoint(lat, lng) {
  const cacheKey =
    `${lat.toFixed(5)},${lng.toFixed(5)}`;

  if (reverseGeocodeCache.has(cacheKey)) {
    return {
      ...reverseGeocodeCache.get(cacheKey),
      cached: true
    };
  }

  /*
    Add this lookup to one shared queue.

    Even if two admins click at almost the same time, provider requests are
    sent one at a time and remain more than one second apart.
  */
  const lookupTask =
    reverseGeocodeQueue
      .catch(() => {
        /*
          A failed previous lookup should not permanently break the queue.
        */
      })
      .then(async () => {
        const elapsed =
          Date.now() -
          lastNominatimRequestAt;

        const waitTime =
          NOMINATIM_MIN_INTERVAL_MS -
          elapsed;

        if (waitTime > 0) {
          await sleep(waitTime);
        }

        const providerUrl =
          new URL(
            '/reverse',
            NOMINATIM_BASE_URL
          );

        providerUrl.searchParams.set(
          'format',
          'jsonv2'
        );

        providerUrl.searchParams.set(
          'lat',
          String(lat)
        );

        providerUrl.searchParams.set(
          'lon',
          String(lng)
        );

        providerUrl.searchParams.set(
          'zoom',
          '18'
        );

        providerUrl.searchParams.set(
          'addressdetails',
          '1'
        );

        /*
          Restrict the result to address-related OpenStreetMap objects.
        */
        providerUrl.searchParams.set(
          'layer',
          'address'
        );

        providerUrl.searchParams.set(
          'accept-language',
          'en'
        );

        lastNominatimRequestAt =
          Date.now();

        const providerResponse =
          await fetch(
            providerUrl,
            {
              headers: {
                'Accept':
                  'application/json',
                'User-Agent':
                  NOMINATIM_USER_AGENT
              }
            }
          );

        if (!providerResponse.ok) {
          throw new Error(
            'Address lookup returned HTTP ' +
            providerResponse.status +
            '.'
          );
        }

        const providerResult =
          await providerResponse.json();

        if (
          !providerResult ||
          providerResult.error
        ) {
          throw new Error(
            providerResult &&
            providerResult.error
              ? providerResult.error
              : 'No address was found for that map location.'
          );
        }

        const address =
          providerResult.address || {};

        const borough =
          boroughFromReverseAddress(
            address
          );

        const result = {
          streetAddress:
            streetFromReverseAddress(
              address
            ),

          neighborhood:
            neighborhoodFromReverseAddress(
              address,
              borough
            ),

          borough,

          postcode:
            String(
              address.postcode || ''
            ).trim(),

          displayName:
            String(
              providerResult.display_name || ''
            ).trim(),

          cached: false,

          attribution:
            '© OpenStreetMap contributors'
        };

        reverseGeocodeCache.set(
          cacheKey,
          result
        );

        trimReverseCache();

        return result;
      });

  /*
    Keep the shared queue alive even when this individual request fails.
  */
  reverseGeocodeQueue =
    lookupTask.catch(() => {});

  return lookupTask;
}

async function handleReverseGeocode(
  request,
  response,
  requestUrl
) {
  /*
    This endpoint is intentionally admin-only so the public website cannot
    be used as a general-purpose geocoder.
  */
  if (
    !requireAdminSession(
      request,
      response
    )
  ) {
    return;
  }

  const lat =
    Number(
      requestUrl.searchParams.get('lat')
    );

  const lng =
    Number(
      requestUrl.searchParams.get('lng')
    );

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    sendJson(
      response,
      400,
      {
        error:
          'Latitude and longitude are required.'
      }
    );

    return;
  }

  if (
    !coordinateIsInsideNycBounds(
      lat,
      lng
    )
  ) {
    sendJson(
      response,
      400,
      {
        error:
          'That point is outside the NYC map area.'
      }
    );

    return;
  }

  try {
    const result =
      await reverseGeocodeNycPoint(
        lat,
        lng
      );

    sendJson(
      response,
      200,
      result
    );
  } catch (error) {
    console.error(
      'Reverse-geocoding error:',
      error
    );

    sendJson(
      response,
      502,
      {
        error:
          error.message ||
          'Could not look up the street address.'
      }
    );
  }
}

function requestIsHttps(request) {
  return Boolean(
    request.socket &&
    request.socket.encrypted
  );
}

function buildSessionCookie(request, token, maxAgeSeconds) {
  const pieces = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`
  ];

  /* Secure cookies are required on HTTPS. localhost normally runs over
     HTTP during development, so Secure is added only when HTTPS is used. */
  if (requestIsHttps(request)){
    pieces.push('Secure');
  }

  return pieces.join('; ');
}

function clearSessionCookie(request) {
  return buildSessionCookie(request, '', 0);
}

function parseCookies(request) {
  const result = {};
  const raw = request.headers.cookie || '';

  for (const part of raw.split(';')){
    const separator = part.indexOf('=');

    if (separator < 0){
      continue;
    }

    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();

    try {
      result[name] = decodeURIComponent(value);
    } catch (error){
      result[name] = value;
    }
  }

  return result;
}

function getClientIp(request) {
  return (
    request.socket &&
    request.socket.remoteAddress
  ) || 'unknown';
}

function hashText(value) {
  return crypto
    .createHash('sha256')
    .update(String(value), 'utf8')
    .digest();
}

/* Compare hashes with timingSafeEqual so credential comparisons do not
   stop early when the first character differs. */
function constantTimeEqual(a, b) {
  return crypto.timingSafeEqual(
    hashText(a),
    hashText(b)
  );
}

function cleanupExpiredSessions() {
  const now = Date.now();

  for (const [token, session] of sessions){
    if (session.expiresAt <= now){
      sessions.delete(token);
    }
  }
}

function getAdminSession(request) {
  cleanupExpiredSessions();

  const cookies = parseCookies(request);
  const token = cookies[ADMIN_COOKIE_NAME];

  if (!token){
    return null;
  }

  const session = sessions.get(token);

  if (!session || session.expiresAt <= Date.now()){
    if (session){
      sessions.delete(token);
    }
    return null;
  }

  return {
    token,
    ...session
  };
}

function createAdminSession(username) {
  const token = crypto
    .randomBytes(32)
    .toString('base64url');

  const session = {
    username,
    expiresAt: Date.now() + ADMIN_SESSION_TIME_MS
  };

  sessions.set(token, session);

  return {
    token,
    ...session
  };
}

function removeAdminSession(request) {
  const cookies = parseCookies(request);
  const token = cookies[ADMIN_COOKIE_NAME];

  if (token){
    sessions.delete(token);
  }
}

function getLoginAttemptState(ip) {
  const now = Date.now();
  let state = loginAttempts.get(ip);

  if (!state){
    state = {
      failures: 0,
      windowStartedAt: now,
      blockedUntil: 0
    };

    loginAttempts.set(ip, state);
  }

  if (
    state.blockedUntil &&
    state.blockedUntil <= now
  ){
    state.failures = 0;
    state.windowStartedAt = now;
    state.blockedUntil = 0;
  }

  if (
    now - state.windowStartedAt >
    LOGIN_WINDOW_MS
  ){
    state.failures = 0;
    state.windowStartedAt = now;
  }

  return state;
}

function recordLoginFailure(ip) {
  const state = getLoginAttemptState(ip);
  state.failures += 1;

  if (state.failures >= MAX_LOGIN_FAILURES){
    state.blockedUntil =
      Date.now() + LOGIN_BLOCK_TIME_MS;
  }

  loginAttempts.set(ip, state);

  return state;
}

function clearLoginFailures(ip) {
  loginAttempts.delete(ip);
}

function secondsUntil(unixMilliseconds) {
  return Math.max(
    0,
    Math.ceil(
      (unixMilliseconds - Date.now()) / 1000
    )
  );
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    const MAX_BODY_BYTES = 16 * 1024;

    request.setEncoding('utf8');

    request.on('data', chunk => {
      size += Buffer.byteLength(chunk);

      if (size > MAX_BODY_BYTES){
        reject(
          new Error('Request body is too large.')
        );

        request.destroy();
        return;
      }

      body += chunk;
    });

    request.on('end', () => {
      if (!body.trim()){
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch (error){
        reject(
          new Error('Request body must be valid JSON.')
        );
      }
    });

    request.on('error', reject);
  });
}

/* ============================================================
   4. CSV STORAGE HELPERS
   ============================================================ */

function ensureDataStorage() {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  if (!fs.existsSync(RENTCAST_CSV_PATH)){
    writeListingCsv(RENTCAST_CSV_PATH, []);
  }

  if (!fs.existsSync(CUSTOM_CSV_PATH)){
    writeListingCsv(CUSTOM_CSV_PATH, []);
  }
}

function csvCell(value) {
  if (value === null || value === undefined){
    return '';
  }

  const text = String(value);

  if (/[",\r\n]/.test(text)){
    return '"' + text.replace(/"/g, '""') + '"';
  }

  return text;
}

function listingToCsvRow(record) {
  return LISTING_CSV_HEADERS.map(
    header => csvCell(record[header])
  ).join(',');
}

function writeListingCsv(filePath, records) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  const lines = [
    LISTING_CSV_HEADERS.join(','),
    ...records.map(listingToCsvRow)
  ];

  const temporaryPath = filePath + '.tmp';

  fs.writeFileSync(
    temporaryPath,
    lines.join('\r\n') + '\r\n',
    'utf8'
  );

  fs.renameSync(temporaryPath, filePath);
}

/* Small CSV parser that correctly handles commas, double quotes, and
   line breaks inside quoted cells. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++){
    const ch = text[i];

    if (quoted){
      if (ch === '"'){
        if (text[i + 1] === '"'){
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"'){
      quoted = true;
    }else if(ch === ','){
      row.push(cell);
      cell = '';
    }else if(ch === '\n'){
      if (cell.endsWith('\r')){
        cell = cell.slice(0, -1);
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length || row.length){
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

function numberOr(value, fallback) {
  if (value === '' || value === null || value === undefined){
    return fallback;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function csvRowToListing(row) {
  return {
    id: String(row.id || ''),
    source: String(row.source || ''),
    providerCounty: String(row.providerCounty || ''),
    borough: String(row.borough || ''),
    neighborhood: String(row.neighborhood || ''),
    address: String(row.address || ''),
    lat: numberOr(row.lat, NaN),
    lng: numberOr(row.lng, NaN),
    type: String(row.type || 'Other'),
    beds: numberOr(row.beds, 0),
    baths: numberOr(row.baths, 0),
    sqft: numberOr(row.sqft, null),
    price: numberOr(row.price, 0),
    status: String(row.status || 'Active'),
    dom: numberOr(row.dom, 0),
    year: numberOr(row.year, null),
    hoa: numberOr(row.hoa, 0),
    parking: String(row.parking || 'Not provided'),
    transit: numberOr(row.transit, null),
    amenities: String(row.amenities || ''),
    note: String(row.note || ''),
    providerListingId: String(row.providerListingId || ''),
    providerLastSeen: String(row.providerLastSeen || '')
  };
}

function readListingCsv(filePath) {
  ensureDataStorage();

  const text = fs.readFileSync(filePath, 'utf8');
  const rows = parseCsv(text);

  if (!rows.length){
    return [];
  }

  const headers = rows[0];

  return rows
    .slice(1)
    .filter(row => row.some(cell => String(cell).trim() !== ''))
    .map(values => {
      const object = {};
      headers.forEach((header, index) => {
        object[header] = values[index] ?? '';
      });
      return csvRowToListing(object);
    })
    .filter(record => (
      record.id &&
      Number.isFinite(record.lat) &&
      Number.isFinite(record.lng) &&
      record.price > 0
    ));
}

function readRentCastMeta() {
  try {
    if (!fs.existsSync(RENTCAST_META_PATH)){
      return {};
    }

    const parsed = JSON.parse(
      fs.readFileSync(RENTCAST_META_PATH, 'utf8')
    );

    return parsed && typeof parsed === 'object'
      ? parsed
      : {};
  } catch (error){
    console.warn('Could not read RentCast metadata:', error.message);
    return {};
  }
}

function writeRentCastMeta(meta) {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  fs.writeFileSync(
    RENTCAST_META_PATH,
    JSON.stringify(meta, null, 2) + '\n',
    'utf8'
  );
}

/* ============================================================
   5. RENTCAST -> APP RECORD CONVERSION
   ============================================================ */

const COUNTY_TO_BOROUGH = {
  'New York': 'Manhattan',
  'Kings': 'Brooklyn',
  'Queens': 'Queens',
  'Bronx': 'Bronx',
  'Richmond': 'Staten Island'
};

function cleanCountyName(county) {
  return String(county || '')
    .replace(/\s+County$/i, '')
    .trim();
}

function normalizePropertyType(type) {
  const value = String(type || '').trim();

  const map = {
    'Single Family': 'Single-Family',
    'Multi-Family': 'Multi-Family',
    'Condo': 'Condo',
    'Townhouse': 'Townhouse',
    'Apartment': 'Apartment',
    'Manufactured': 'Manufactured',
    'Land': 'Land'
  };

  return map[value] || 'Other';
}

function hasPastHigherPrice(listing) {
  const currentPrice = Number(listing.price);
  const history = listing.history || {};

  return Object.values(history).some(entry => {
    const oldPrice = Number(entry && entry.price);
    return Number.isFinite(oldPrice) && oldPrice > currentPrice;
  });
}

function daysSince(dateString) {
  const date = new Date(dateString);

  if (Number.isNaN(date.getTime())){
    return 0;
  }

  return Math.max(
    0,
    Math.floor((Date.now() - date.getTime()) / 86400000)
  );
}

function deriveListingStatus(listing, daysOnMarket) {
  if (String(listing.status) === 'Inactive'){
    return 'Inactive';
  }

  if (hasPastHigherPrice(listing)){
    return 'Price Reduced';
  }

  if (Number.isFinite(daysOnMarket) && daysOnMarket <= 7){
    return 'New Listing';
  }

  return 'Active';
}

function normalizeRentCastListing(listing, index) {
  const county = cleanCountyName(listing.county);
  const borough = COUNTY_TO_BOROUGH[county];

  /* A 30-mile NYC search can include nearby NJ/LI listings. County
     filtering guarantees that only the five NYC boroughs are saved. */
  if (!borough){
    return null;
  }

  const lat = Number(listing.latitude);
  const lng = Number(listing.longitude);
  const price = Number(listing.price);
  const rawSqft = Number(listing.squareFootage);

  /*
    Coordinates and asking price are required because this is a listing MAP.

    Square footage is useful, but it is NOT required anymore. A real listing
    should still appear even when RentCast does not provide its living area.
    The browser will show "Not provided" and rebalance the opportunity score
    around the factors that are actually available.
  */
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    !Number.isFinite(price) ||
    price <= 0
  ){
    return null;
  }

  const sqft =
    Number.isFinite(rawSqft) && rawSqft > 0
      ? rawSqft
      : null;

  let dom = Number(listing.daysOnMarket);

  if (!Number.isFinite(dom)){
    dom = daysSince(listing.listedDate);
  }

  const providerListingId = String(
    listing.id ||
    listing.mlsNumber ||
    `listing-${index + 1}`
  );

  const address =
    [listing.addressLine1, listing.addressLine2]
      .filter(Boolean)
      .join(', ') ||
    listing.formattedAddress ||
    'Address not provided';

  const hoaFee = Number(listing.hoa && listing.hoa.fee);

  return {
    id: `RC-${providerListingId}`,
    source: 'RentCast',
    providerCounty: county,
    borough,
    neighborhood: listing.city || 'Area not provided',
    address,
    lat,
    lng,
    type: normalizePropertyType(listing.propertyType),
    beds: Number.isFinite(Number(listing.bedrooms))
      ? Number(listing.bedrooms)
      : 0,
    baths: Number.isFinite(Number(listing.bathrooms))
      ? Number(listing.bathrooms)
      : 0,
    sqft,
    price,
    status: deriveListingStatus(listing, dom),
    dom: Math.max(0, dom),
    year: Number.isFinite(Number(listing.yearBuilt))
      ? Number(listing.yearBuilt)
      : null,
    hoa: Number.isFinite(hoaFee) ? hoaFee : 0,
    parking: 'Not provided',
    transit: null,
    amenities: '',
    note: 'Weekly RentCast listing snapshot. Provider-managed; read-only in this app.',
    providerListingId,
    providerLastSeen: listing.lastSeenDate || ''
  };
}

/* ============================================================
   6. ONCE-PER-WEEK RENTCAST SYNC
   ============================================================

   HOW A WEEKLY REFRESH WORKS
   --------------------------

   At the start of a new NYC week, the server makes five provider calls:
   one for each borough.

   Each borough response can contain up to 500 listings. The server keeps
   only records whose COUNTY matches the borough being refreshed.

   The new provider records are MERGED into rentcast_listings.csv:

     existing RentCast ID -> update its latest fields
     brand-new RentCast ID -> add it
     older ID not returned -> keep it for now

   Keeping older IDs is deliberate. A single 500-result response should not
   erase useful records merely because they fell outside that week's first
   page of results.

   custom_listings.csv is NEVER touched by this sync.
   ============================================================ */

/* Return the YYYY-MM-DD date of Monday for the current NYC-local week.

   We use Intl.DateTimeFormat so this stays tied to New York time even when
   the app is hosted on a server whose operating-system time zone is UTC. */
function newYorkWeekKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat(
    'en-US',
    {
      timeZone: RENTCAST_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }
  ).formatToParts(date);

  const values = {};

  for (const part of parts){
    if (part.type !== 'literal'){
      values[part.type] = part.value;
    }
  }

  const year = Number(values.year);
  const month = Number(values.month);
  const day = Number(values.day);

  /* This temporary UTC date is used only for calendar arithmetic. */
  const localCalendarDate = new Date(
    Date.UTC(year, month - 1, day)
  );

  const dayOfWeek = localCalendarDate.getUTCDay();

  /* JavaScript: Sunday=0, Monday=1, ... Saturday=6.
     Convert that into "days since Monday". */
  const daysSinceMonday = (dayOfWeek + 6) % 7;

  localCalendarDate.setUTCDate(
    localCalendarDate.getUTCDate() - daysSinceMonday
  );

  return localCalendarDate
    .toISOString()
    .slice(0, 10);
}

function nextNewYorkWeekKey(date = new Date()) {
  const currentMonday = new Date(
    newYorkWeekKey(date) + 'T00:00:00Z'
  );

  currentMonday.setUTCDate(
    currentMonday.getUTCDate() + 7
  );

  return currentMonday
    .toISOString()
    .slice(0, 10);
}

function failedRentCastBoroughSearches(meta) {
  const boroughRefreshes =
    meta && meta.lastBoroughRefreshes
      ? meta.lastBoroughRefreshes
      : {};

  return RENTCAST_BOROUGH_SEARCHES.filter(search => {
    const boroughResult =
      boroughRefreshes[search.borough];

    return (
      boroughResult &&
      boroughResult.successful === false
    );
  });
}

function rentCastRefreshIsDue(
  meta,
  currentRecords = [],
  options = {}
) {
  const currentWeekKey =
    newYorkWeekKey();

  const allowFailedRecovery =
    Boolean(options.allowFailedRecovery);

  /*
    Code/search-strategy upgrade.

    A newer sync version gets exactly one normal five-borough refresh even
    when this week's older metadata says an attempt already occurred.
  */
  if (
    meta.syncVersion !==
    RENTCAST_SYNC_VERSION
  ) {
    return true;
  }

  /* Normal weekly refresh. */
  if (
    meta.lastAttemptWeekKey !==
    currentWeekKey
  ) {
    return true;
  }

  /*
    Empty-data recovery.

    If this week's attempt happened but there are zero saved provider rows,
    permit one protected recovery attempt. This behavior already existed and
    remains capped at one extra attempt per week.
  */
  if (
    currentRecords.length === 0 &&
    meta.emptyDatasetRecoveryWeekKey !==
      currentWeekKey
  ) {
    return true;
  }

  /*
    Failed-borough recovery.

    A normal page load NEVER spends extra provider requests here.

    Only the user clicking "Check weekly update" enables
    allowFailedRecovery. If one or more borough requests failed earlier this
    week, that button can retry ONLY those failed boroughs exactly once.

    This prevents one temporary network/API problem from freezing missing
    boroughs until next Monday while still protecting the request budget.
  */
  const failedSearches =
    failedRentCastBoroughSearches(meta);

  if (
    allowFailedRecovery &&
    failedSearches.length > 0 &&
    meta.failedBoroughRecoveryWeekKey !==
      currentWeekKey
  ) {
    return true;
  }

  return false;
}

/* Make ONE RentCast request for ONE borough. */
async function requestRentCastSaleListingsForBorough(search) {
  if (!RENTCAST_API_KEY){
    throw new Error(
      'RENTCAST_API_KEY is not set on the server.'
    );
  }

  const apiUrl = new URL(
    'https://api.rentcast.io/v1/listings/sale'
  );

  if (search.searchType === 'city') {
    apiUrl.searchParams.set('city', search.city);
    apiUrl.searchParams.set('state', search.state);
  } else {
    apiUrl.searchParams.set(
      'latitude',
      String(search.latitude)
    );

    apiUrl.searchParams.set(
      'longitude',
      String(search.longitude)
    );

    apiUrl.searchParams.set(
      'radius',
      String(search.radius)
    );
  }

  apiUrl.searchParams.set('status', 'Active');
  apiUrl.searchParams.set('limit', '500');

  const apiResponse = await fetch(
    apiUrl,
    {
      headers: {
        'Accept': 'application/json',
        'X-Api-Key': RENTCAST_API_KEY
      }
    }
  );

  if (!apiResponse.ok){
    let providerMessage = '';

    try {
      providerMessage = await apiResponse.text();
    } catch (error){
      providerMessage = '';
    }

    throw new Error(
      `${search.borough}: RentCast returned HTTP ${apiResponse.status}`
      + (
        providerMessage
          ? `: ${providerMessage.slice(0, 300)}`
          : ''
      )
    );
  }

  const rawListings = await apiResponse.json();

  if (!Array.isArray(rawListings)){
    throw new Error(
      `${search.borough}: RentCast returned an unexpected response format.`
    );
  }

  /* normalizeRentCastListing() maps county -> borough.
     Then this second filter keeps only the borough this request owns. */
  const records = rawListings
    .map(normalizeRentCastListing)
    .filter(record => (
      record &&
      record.borough === search.borough &&
      record.providerCounty === search.county
    ));

  if (!records.length){
    const returnedCountyCounts = {};

    for (const listing of rawListings) {
      const county = cleanCountyName(listing && listing.county) || 'Unknown';
      returnedCountyCounts[county] =
        (returnedCountyCounts[county] || 0) + 1;
    }

    const countySummary = Object.entries(returnedCountyCounts)
      .sort((first, second) => second[1] - first[1])
      .slice(0, 6)
      .map(([county, count]) => `${county}: ${count}`)
      .join(', ');

    throw new Error(
      `${search.borough}: RentCast returned ${rawListings.length} raw listings, `
      + `but none were usable ${search.county} County records.`
      + (countySummary ? ` Counties returned: ${countySummary}.` : '')
    );
  }

  return records;
}

/* Merge new provider records into the saved provider CSV by listing ID. */
function mergeRentCastRecords(existingRecords, incomingRecords) {
  const recordsById = new Map();

  for (const record of existingRecords){
    recordsById.set(record.id, record);
  }

  for (const record of incomingRecords){
    const oldRecord = recordsById.get(record.id);

    recordsById.set(
      record.id,
      oldRecord
        ? {
            ...oldRecord,
            ...record
          }
        : record
    );
  }

  return [...recordsById.values()]
    .sort((first, second) => {
      const boroughCompare = first.borough.localeCompare(
        second.borough
      );

      if (boroughCompare !== 0){
        return boroughCompare;
      }

      return first.address.localeCompare(second.address);
    });
}

function countRentCastByBorough(records) {
  const counts = {};

  for (const search of RENTCAST_BOROUGH_SEARCHES){
    counts[search.borough] = 0;
  }

  for (const record of records){
    if (Object.hasOwn(counts, record.borough)){
      counts[record.borough] += 1;
    }
  }

  return counts;
}

async function ensureWeeklyRentCastSnapshot(options = {}) {
  ensureDataStorage();

  /* If another request already started this week's five borough calls, wait
     for that same work instead of returning an older CSV mid-refresh. */
  if (rentcastRefreshPromise){
    return await rentcastRefreshPromise;
  }

  const currentMeta = readRentCastMeta();
  const currentRecords = readListingCsv(
    RENTCAST_CSV_PATH
  );

  const allowFailedRecovery =
    Boolean(options.allowFailedRecovery);

  if (!rentCastRefreshIsDue(
    currentMeta,
    currentRecords,
    { allowFailedRecovery }
  )){
    const emptyDataWarning =
      currentRecords.length === 0
        ? (
            'No RentCast listings are currently saved in '
            + 'data/rentcast_listings.csv. '
            + (
                currentMeta.lastError
                  ? 'The last RentCast refresh reported: ' + currentMeta.lastError
                  : 'The weekly refresh has already been attempted.'
              )
          )
        : null;

    return {
      refreshed: false,
      records: currentRecords,
      meta: currentMeta,
      warning: emptyDataWarning
    };
  }

  /* If an API key is not configured but a previous CSV exists, keep
     serving that CSV instead of breaking the whole site. */
  if (!RENTCAST_API_KEY){
    if (currentRecords.length){
      return {
        refreshed: false,
        records: currentRecords,
        meta: currentMeta,
        warning:
          'RentCast API key is not configured; using the saved weekly CSV snapshot.'
      };
    }

    throw new Error(
      'RENTCAST_API_KEY is not set and there is no saved RentCast CSV yet.'
    );
  }

  rentcastRefreshPromise = (async () => {
    const weekKey = newYorkWeekKey();
    const attemptAt = new Date().toISOString();

    const strategyUpgrade =
      currentMeta.syncVersion !==
      RENTCAST_SYNC_VERSION;

    const newWeek =
      currentMeta.lastAttemptWeekKey !==
      weekKey;

    const isEmptyDatasetRecovery =
      !strategyUpgrade &&
      !newWeek &&
      currentRecords.length === 0 &&
      currentMeta.emptyDatasetRecoveryWeekKey !==
        weekKey;

    const failedSearches =
      failedRentCastBoroughSearches(
        currentMeta
      );

    const isFailedBoroughRecovery =
      !strategyUpgrade &&
      !newWeek &&
      !isEmptyDatasetRecovery &&
      allowFailedRecovery &&
      failedSearches.length > 0 &&
      currentMeta.failedBoroughRecoveryWeekKey !==
        weekKey;

    /*
      Normal week / sync-version upgrade / empty recovery:
        query all five boroughs.

      Failed-borough recovery:
        query ONLY the boroughs that failed earlier this week.
    */
    const searchesForThisAttempt =
      isFailedBoroughRecovery
        ? failedSearches
        : RENTCAST_BOROUGH_SEARCHES;

    /*
      Preserve earlier successful borough statuses only during a targeted
      failed-borough recovery. A normal weekly run starts a new status set.
    */
    const startingBoroughResults =
      isFailedBoroughRecovery
        ? {
            ...(
              currentMeta.lastBoroughRefreshes ||
              {}
            )
          }
        : {};

    /*
      Write attempt metadata BEFORE contacting RentCast. This prevents page
      reloads from creating an unlimited request loop if the provider is down.
    */
    const attemptMeta = {
      ...currentMeta,
      syncVersion: RENTCAST_SYNC_VERSION,
      lastAttemptWeekKey: weekKey,
      lastAttemptAt: attemptAt,
      emptyDatasetRecoveryWeekKey:
        isEmptyDatasetRecovery
          ? weekKey
          : currentMeta.emptyDatasetRecoveryWeekKey || null,
      failedBoroughRecoveryWeekKey:
        isFailedBoroughRecovery
          ? weekKey
          : currentMeta.failedBoroughRecoveryWeekKey || null,
      lastError: null,
      lastBoroughRefreshes:
        startingBoroughResults
    };

    writeRentCastMeta(attemptMeta);

    let mergedRecords = [...currentRecords];
    const boroughResults = {
      ...startingBoroughResults
    };
    const errors = [];
    let successfulRequestCount = 0;
    let incomingRecordCount = 0;

    /*
      Requests are sequential and easy to account for.

      Normal weekly cycle: five requests, one per borough.
      Recovery cycle: only the previously failed borough requests.
    */
    for (const search of searchesForThisAttempt){
      const boroughAttemptAt = new Date().toISOString();

      try {
        const freshRecords =
          await requestRentCastSaleListingsForBorough(search);

        mergedRecords = mergeRentCastRecords(
          mergedRecords,
          freshRecords
        );

        successfulRequestCount += 1;
        incomingRecordCount += freshRecords.length;

        boroughResults[search.borough] = {
          attemptedAt: boroughAttemptAt,
          successful: true,
          returnedCount: freshRecords.length,
          error: null
        };
      } catch (error){
        const message = error.message || 'Unknown RentCast error';

        errors.push(message);

        boroughResults[search.borough] = {
          attemptedAt: boroughAttemptAt,
          successful: false,
          returnedCount: 0,
          error: message
        };
      }
    }

    /* If at least one borough succeeded, save the merged provider CSV.
       The custom CSV is completely separate and is never touched here. */
    if (successfulRequestCount > 0){
      writeListingCsv(
        RENTCAST_CSV_PATH,
        mergedRecords
      );
    }

    const finishedAt = new Date().toISOString();

    const allBoroughsSucceeded =
      RENTCAST_BOROUGH_SEARCHES.every(
        search => (
          boroughResults[search.borough] &&
          boroughResults[search.borough].successful === true
        )
      );

    const successfulBoroughCount =
      RENTCAST_BOROUGH_SEARCHES.filter(
        search => (
          boroughResults[search.borough] &&
          boroughResults[search.borough].successful === true
        )
      ).length;

    const unresolvedBoroughs =
      RENTCAST_BOROUGH_SEARCHES.filter(
        search => !(
          boroughResults[search.borough] &&
          boroughResults[search.borough].successful === true
        )
      );

    const unresolvedErrors =
      unresolvedBoroughs
        .map(search => {
          const result =
            boroughResults[search.borough];

          return result && result.error
            ? result.error
            : `${search.borough}: refresh did not complete.`;
        });

    const finalMeta = {
      ...attemptMeta,
      lastSuccessfulRefreshAt:
        successfulRequestCount > 0
          ? finishedAt
          : currentMeta.lastSuccessfulRefreshAt || null,
      lastSuccessfulWeekKey:
        allBoroughsSucceeded
          ? weekKey
          : currentMeta.lastSuccessfulWeekKey || null,
      lastSuccessfulCount:
        successfulRequestCount > 0
          ? mergedRecords.length
          : currentRecords.length,
      lastIncomingRecordCount:
        incomingRecordCount,
      lastSuccessfulRequestCount:
        successfulBoroughCount,
      lastBoroughRefreshes:
        boroughResults,
      lastError:
        unresolvedErrors.length
          ? unresolvedErrors.join(' | ')
          : null
    };

    writeRentCastMeta(finalMeta);

    if (successfulRequestCount === 0){
      if (currentRecords.length){
        const attemptLabel =
          isFailedBoroughRecovery
            ? 'The protected retry of failed RentCast borough requests'
            : 'The RentCast refresh';

        return {
          refreshed: false,
          records: currentRecords,
          meta: finalMeta,
          warning:
            attemptLabel +
            ' failed, so the previous CSV snapshot is still being used.'
        };
      }

      throw new Error(
        errors.join(' | ') ||
        'The RentCast refresh failed.'
      );
    }

    const unresolvedNames =
      unresolvedBoroughs.map(
        search => search.borough
      );

    return {
      refreshed: true,
      records: mergedRecords,
      meta: finalMeta,
      warning:
        unresolvedNames.length
          ? (
              'RentCast data is still missing a successful refresh for: ' +
              unresolvedNames.join(', ') +
              '. Saved rows for those boroughs were kept. ' +
              'Use Check weekly update once to retry the failed borough requests.'
            )
          : null
    };
  })();

  try {
    return await rentcastRefreshPromise;
  } finally {
    rentcastRefreshPromise = null;
  }
}

async function getCombinedListings(options = {}) {
  const allowFailedRecovery =
    Boolean(options.allowFailedRecovery);

  const rentcastState = await ensureWeeklyRentCastSnapshot({
    allowFailedRecovery
  });
  const customRecords = readListingCsv(CUSTOM_CSV_PATH);
  const meta = rentcastState.meta || readRentCastMeta();

  return {
    source: 'Weekly RentCast Borough CSV + Custom CSV',
    fetchedAt:
      rentcastState.records.length > 0
        ? (
            meta.lastSuccessfulRefreshAt ||
            meta.lastAttemptAt ||
            null
          )
        : null,
    lastRentCastAttemptAt: meta.lastAttemptAt || null,
    lastRentCastWeekKey: meta.lastAttemptWeekKey || null,
    nextRentCastRefreshWeek: nextNewYorkWeekKey(),
    refreshDue: rentCastRefreshIsDue(
      meta,
      rentcastState.records,
      { allowFailedRecovery: true }
    ),
    refreshed: Boolean(rentcastState.refreshed),
    warning: rentcastState.warning || meta.lastError || null,
    rentcastCount: rentcastState.records.length,
    rentcastBoroughCounts: countRentCastByBorough(
      rentcastState.records
    ),
    rentcastBoroughRefreshes: meta.lastBoroughRefreshes || {},
    customCount: customRecords.length,
    listings: [
      ...rentcastState.records,
      ...customRecords
    ]
  };
}

/* ============================================================
   7. CUSTOM LISTING STORAGE
   ============================================================ */

function requireAdminSession(request, response) {
  const session = getAdminSession(request);

  if (!session){
    sendJson(
      response,
      401,
      { error: 'Administrator sign-in is required.' }
    );
    return null;
  }

  return session;
}

function nextCustomId(records) {
  let maximum = 0;

  for (const record of records){
    const match = /^CUSTOM-(\d+)$/.exec(record.id);

    if (match){
      maximum = Math.max(maximum, Number(match[1]));
    }
  }

  return `CUSTOM-${String(maximum + 1).padStart(4, '0')}`;
}

function sanitizeCustomListing(input, id) {
  const record = {
    id,
    source: 'Custom',
    providerCounty: '',
    borough: String(input.borough || '').trim(),
    neighborhood: String(input.neighborhood || '').trim(),
    address: String(input.address || '').trim(),
    lat: Number(input.lat),
    lng: Number(input.lng),
    type: String(input.type || 'Other').trim(),
    beds: Number(input.beds),
    baths: Number(input.baths),
    sqft: Number(input.sqft),
    price: Number(input.price),
    status: String(input.status || 'Active').trim(),
    dom: Number(input.dom),
    year: input.year === null || input.year === ''
      ? null
      : Number(input.year),
    hoa: Number(input.hoa || 0),
    parking: String(input.parking || 'Not provided').trim(),
    transit: input.transit === null || input.transit === '' || input.transit === undefined
      ? null
      : Number(input.transit),
    amenities: String(input.amenities || '').trim(),
    note: String(input.note || 'Custom listing added by an administrator.').trim(),
    providerListingId: '',
    providerLastSeen: ''
  };

  const errors = [];
  const boroughs = ['Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'Staten Island'];

  if (!record.address) {
    errors.push('Street address is required.');
  }
  if (!record.neighborhood) {
    errors.push('Neighborhood is required.');
  }
  if (!boroughs.includes(record.borough)) {
    errors.push('A valid NYC borough is required.');
  }
  if (
    !Number.isFinite(record.lat) ||
    record.lat < 40.45 ||
    record.lat > 40.95
  ) {
    errors.push(
      'Latitude must be within NYC.'
    );
  }
  if (
    !Number.isFinite(record.lng) ||
    record.lng < -74.30 ||
    record.lng > -73.65
  ) {
    errors.push(
      'Longitude must be within NYC.'
    );
  }
  if (!Number.isFinite(record.sqft) || record.sqft <= 0) {
    errors.push('Square feet must be greater than 0.');
  }
  if (!Number.isFinite(record.price) || record.price <= 0) {
    errors.push('Listing price must be greater than 0.');
  }
  if (!Number.isFinite(record.beds) || record.beds < 0) {
    errors.push('Bedrooms must be 0 or more.');
  }
  if (!Number.isFinite(record.baths) || record.baths < 0) {
    errors.push('Bathrooms must be 0 or more.');
  }
  if (!Number.isFinite(record.dom) || record.dom < 0) {
    errors.push('Days on market must be 0 or more.');
  }
  if (!Number.isFinite(record.hoa) || record.hoa < 0) {
    errors.push('HOA must be 0 or more.');
  }
  if (
    record.transit !== null &&
    (
      !Number.isFinite(record.transit) ||
      record.transit < 0 ||
      record.transit > 100
    )
  ) {
    errors.push(
      'Transit score must be blank or 0-100.'
    );
  }

  if (errors.length){
    const error = new Error(errors.join(' '));
    error.statusCode = 400;
    throw error;
  }

  return record;
}

async function handleCreateCustomListing(request, response) {
  if (!requireAdminSession(request, response)) {
    return;
  }

  let body;

  try {
    body = await readJsonBody(request);
  } catch (error){
    sendJson(response, 400, { error: error.message });
    return;
  }

  try {
    const records = readListingCsv(CUSTOM_CSV_PATH);
    const record = sanitizeCustomListing(body, nextCustomId(records));

    records.push(record);
    writeListingCsv(CUSTOM_CSV_PATH, records);

    sendJson(response, 201, { listing: record });
  } catch (error){
    sendJson(response, error.statusCode || 500, { error: error.message });
  }
}

async function handleUpdateCustomListing(request, response, id) {
  if (!requireAdminSession(request, response)) {
    return;
  }

  let body;

  try {
    body = await readJsonBody(request);
  } catch (error){
    sendJson(response, 400, { error: error.message });
    return;
  }

  try {
    const records = readListingCsv(CUSTOM_CSV_PATH);
    const index = records.findIndex(record => record.id === id);

    if (index < 0){
      sendJson(response, 404, { error: 'Custom listing not found.' });
      return;
    }

    const updated = sanitizeCustomListing(body, id);
    records[index] = updated;
    writeListingCsv(CUSTOM_CSV_PATH, records);

    sendJson(response, 200, { listing: updated });
  } catch (error){
    sendJson(response, error.statusCode || 500, { error: error.message });
  }
}

function handleDeleteCustomListing(request, response, id) {
  if (!requireAdminSession(request, response)) {
    return;
  }

  const records = readListingCsv(CUSTOM_CSV_PATH);
  const exists = records.some(record => record.id === id);

  if (!exists){
    sendJson(response, 404, { error: 'Custom listing not found.' });
    return;
  }

  writeListingCsv(
    CUSTOM_CSV_PATH,
    records.filter(record => record.id !== id)
  );

  sendJson(response, 200, { deleted: true, id });
}

function sendCsvDownload(request, response, filePath, downloadName) {
  if (!requireAdminSession(request, response)) {
    return;
  }

  ensureDataStorage();

  response.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${downloadName}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });

  fs.createReadStream(filePath).pipe(response);
}

/* ============================================================
   8. ADMIN API
   ============================================================ */

async function handleAdminLogin(request, response) {
  if (!ADMIN_PASSWORD){
    sendJson(
      response,
      503,
      {
        error:
          'Administrator login is not configured. Set ADMIN_PASSWORD on the server.'
      }
    );
    return;
  }

  const ip = getClientIp(request);
  const attemptState =
    getLoginAttemptState(ip);

  if (
    attemptState.blockedUntil >
    Date.now()
  ){
    const retryAfter =
      secondsUntil(
        attemptState.blockedUntil
      );

    sendJson(
      response,
      429,
      {
        error:
          'Too many failed sign-in attempts. Try again later.',
        retryAfterSeconds: retryAfter
      },
      {
        'Retry-After':
          String(retryAfter)
      }
    );

    return;
  }

  let body;

  try {
    body = await readJsonBody(request);
  } catch (error){
    sendJson(
      response,
      400,
      { error: error.message }
    );
    return;
  }

  const username =
    String(body.username || '').trim();

  const password =
    String(body.password || '');

  const usernameMatches =
    constantTimeEqual(
      username,
      ADMIN_USERNAME
    );

  const passwordMatches =
    constantTimeEqual(
      password,
      ADMIN_PASSWORD
    );

  if (
    !usernameMatches ||
    !passwordMatches
  ){
    const state =
      recordLoginFailure(ip);

    if (
      state.blockedUntil >
      Date.now()
    ){
      const retryAfter =
        secondsUntil(
          state.blockedUntil
        );

      sendJson(
        response,
        429,
        {
          error:
            'Too many failed sign-in attempts. Sign-in is temporarily locked.',
          retryAfterSeconds: retryAfter
        },
        {
          'Retry-After':
            String(retryAfter)
        }
      );

      return;
    }

    sendJson(
      response,
      401,
      {
        error:
          'Incorrect username or password.',
        attemptsRemaining:
          Math.max(
            0,
            MAX_LOGIN_FAILURES -
              state.failures
          )
      }
    );

    return;
  }

  clearLoginFailures(ip);

  const session =
    createAdminSession(username);

  sendJson(
    response,
    200,
    {
      authenticated: true,
      username: session.username,
      expiresAt:
        new Date(
          session.expiresAt
        ).toISOString(),
      sessionMinutes:
        ADMIN_SESSION_MINUTES
    },
    {
      'Set-Cookie':
        buildSessionCookie(
          request,
          session.token,
          ADMIN_SESSION_TIME_MS / 1000
        )
    }
  );
}

function handleAdminStatus(request, response) {
  const session =
    getAdminSession(request);

  sendJson(
    response,
    200,
    {
      authenticated:
        Boolean(session),
      configured:
        Boolean(ADMIN_PASSWORD),
      username:
        session
          ? session.username
          : null,
      expiresAt:
        session
          ? new Date(
              session.expiresAt
            ).toISOString()
          : null,
      sessionMinutes:
        ADMIN_SESSION_MINUTES
    }
  );
}

function handleAdminLogout(request, response) {
  removeAdminSession(request);

  sendJson(
    response,
    200,
    {
      authenticated: false
    },
    {
      'Set-Cookie':
        clearSessionCookie(request)
    }
  );
}

/* ============================================================
   9. STATIC FILES
   ============================================================ */

/*
  HTML PARTIALS
  -------------

  index.html is now a small page shell.

  A line such as this in index.html:

    {{> partials/header.html }}

  means: read partials/header.html and place its HTML at that location.

  This happens on the Node server. The browser still receives ONE complete
  HTML document, so the browser JavaScript does not need to wait for separate HTML fetches.
*/
const HTML_INCLUDE_PATTERN =
  /^[ \t]*\{\{>\s*([^}]+?)\s*\}\}[ \t]*$/gm;

function renderHtmlTemplate(templatePath, includeStack = []) {
  const resolvedTemplatePath = path.resolve(templatePath);
  const projectRoot = path.resolve(__dirname);

  /* Never allow an include to escape the project folder. */
  if (
    resolvedTemplatePath !== projectRoot &&
    !resolvedTemplatePath.startsWith(projectRoot + path.sep)
  ) {
    throw new Error('HTML include path is outside the project folder.');
  }

  /* Prevent accidental circular includes such as A -> B -> A. */
  if (includeStack.includes(resolvedTemplatePath)) {
    throw new Error(
      'Circular HTML include detected: ' +
      resolvedTemplatePath
    );
  }

  let html = fs.readFileSync(
    resolvedTemplatePath,
    'utf8'
  );

  const nextStack = [
    ...includeStack,
    resolvedTemplatePath
  ];

  html = html.replace(
    HTML_INCLUDE_PATTERN,
    (wholeMatch, includeName) => {
      const cleanIncludeName =
        String(includeName)
          .trim()
          .replace(/\\/g, '/');

      const includePath = path.resolve(
        __dirname,
        cleanIncludeName
      );

      return renderHtmlTemplate(
        includePath,
        nextStack
      );
    }
  );

  return html;
}

function serveIndexPage(response) {
  try {
    const html = renderHtmlTemplate(
      path.join(__dirname, 'index.html')
    );

    response.writeHead(200, {
      'Content-Type':
        'text/html; charset=utf-8',
      'X-Content-Type-Options':
        'nosniff',
      'Referrer-Policy':
        'same-origin'
    });

    response.end(html);
  } catch (error) {
    console.error(
      'Could not assemble index.html:',
      error
    );

    response.writeHead(500, {
      'Content-Type':
        'text/plain; charset=utf-8'
    });

    response.end(
      'Could not assemble the page.'
    );
  }
}

function serveStaticFile(requestPath, response) {
  let requestedFile = requestPath;

  try {
    requestedFile =
      decodeURIComponent(
        requestedFile
      );
  } catch (error){
    response.writeHead(400);
    response.end('Bad request');
    return;
  }

  /* Only expose browser assets directly. index.html is assembled by
     serveIndexPage(), and the partial HTML files are not individually
     web-served. server.js, README files, and secrets stay private. */
  if (!STATIC_FILES.has(requestedFile)){
    response.writeHead(404, {
      'Content-Type':
        'text/plain; charset=utf-8',
      'X-Content-Type-Options':
        'nosniff'
    });

    response.end('Not found');
    return;
  }

  const fullPath =
    path.join(
      __dirname,
      requestedFile.slice(1)
    );

  fs.stat(
    fullPath,
    (error, stats) => {
      if (
        error ||
        !stats.isFile()
      ){
        response.writeHead(404);
        response.end('Not found');
        return;
      }

      const extension =
        path.extname(fullPath)
          .toLowerCase();

      const contentType =
        MIME_TYPES[extension] ||
        'application/octet-stream';

      response.writeHead(200, {
        'Content-Type':
          contentType,
        'X-Content-Type-Options':
          'nosniff',
        'Referrer-Policy':
          'same-origin'
      });

      fs.createReadStream(fullPath)
        .pipe(response);
    }
  );
}

/* ============================================================
   10. REQUEST ROUTER
   ============================================================ */

const server = http.createServer(
  async (request, response) => {
    const requestUrl =
      new URL(
        request.url,
        `http://${request.headers.host}`
      );

    if (
      request.method === 'GET' &&
      requestUrl.pathname ===
        '/api/reverse-geocode'
    ){
      await handleReverseGeocode(
        request,
        response,
        requestUrl
      );
      return;
    }

    if (
      request.method === 'GET' &&
      requestUrl.pathname ===
        '/api/listings'
    ){
      try {
        const allowFailedRecovery =
          requestUrl.searchParams.get(
            'retryFailed'
          ) === '1';

        const result =
          await getCombinedListings({
            allowFailedRecovery
          });

        sendJson(
          response,
          200,
          result
        );
      } catch (error){
        console.error(error);

        sendJson(
          response,
          502,
          {
            error:
              error.message ||
              'Could not load saved listing data.'
          }
        );
      }

      return;
    }

    if (
      request.method === 'POST' &&
      requestUrl.pathname ===
        '/api/custom-listings'
    ){
      await handleCreateCustomListing(
        request,
        response
      );
      return;
    }

    const customListingMatch =
      /^\/api\/custom-listings\/(CUSTOM-\d+)$/.exec(
        requestUrl.pathname
      );

    if (customListingMatch){
      const customId = customListingMatch[1];

      if (request.method === 'PUT'){
        await handleUpdateCustomListing(
          request,
          response,
          customId
        );
        return;
      }

      if (request.method === 'DELETE'){
        handleDeleteCustomListing(
          request,
          response,
          customId
        );
        return;
      }
    }

    if (
      request.method === 'GET' &&
      requestUrl.pathname ===
        '/api/export/rentcast.csv'
    ){
      sendCsvDownload(
        request,
        response,
        RENTCAST_CSV_PATH,
        'rentcast_listings.csv'
      );
      return;
    }

    if (
      request.method === 'GET' &&
      requestUrl.pathname ===
        '/api/export/custom.csv'
    ){
      sendCsvDownload(
        request,
        response,
        CUSTOM_CSV_PATH,
        'custom_listings.csv'
      );
      return;
    }

    if (
      request.method === 'GET' &&
      requestUrl.pathname ===
        '/api/admin/status'
    ){
      handleAdminStatus(
        request,
        response
      );
      return;
    }

    if (
      request.method === 'POST' &&
      requestUrl.pathname ===
        '/api/admin/login'
    ){
      await handleAdminLogin(
        request,
        response
      );
      return;
    }

    if (
      request.method === 'POST' &&
      requestUrl.pathname ===
        '/api/admin/logout'
    ){
      handleAdminLogout(
        request,
        response
      );
      return;
    }

    if (
      request.method === 'GET' &&
      (
        requestUrl.pathname === '/' ||
        requestUrl.pathname === '/index.html'
      )
    ){
      serveIndexPage(response);
      return;
    }

    if (request.method !== 'GET'){
      response.writeHead(405, {
        'Allow': 'GET, POST, PUT, DELETE'
      });
      response.end('Method not allowed');
      return;
    }

    serveStaticFile(
      requestUrl.pathname,
      response
    );
  }
);

ensureDataStorage();

/* Try the weekly check once when the server starts. Metadata prevents a
   second set of borough calls if this week was already attempted. */
ensureWeeklyRentCastSnapshot()
  .catch(error => {
    console.error('Startup RentCast check failed:', error.message);
  });

/* While the Node process stays awake, check once per hour for a new Monday.
   On sleeping/free hosts, GET /api/listings performs the same check the next
   time the site wakes up. */
const weeklySyncTimer = setInterval(() => {
  ensureWeeklyRentCastSnapshot()
    .catch(error => {
      console.error('Scheduled RentCast check failed:', error.message);
    });
}, 60 * 60 * 1000);

if (typeof weeklySyncTimer.unref === 'function'){
  weeklySyncTimer.unref();
}

server.listen(PORT, () => {
  console.log(
    `NYC Listings running at http://localhost:${PORT}`
  );

  console.log('');
  console.log(
    `Admin username: ${ADMIN_USERNAME}`
  );

  console.log(
    `Admin session: ${ADMIN_SESSION_MINUTES} minutes`
  );

  console.log(
    `RentCast CSV: ${RENTCAST_CSV_PATH}`
  );

  console.log(
    `Custom CSV: ${CUSTOM_CSV_PATH}`
  );

  console.log(
    'RentCast provider refresh: one focused request per borough at the start of each NYC week (Monday)'
  );

  if (!ADMIN_PASSWORD){
    console.log('');
    console.log(
      'WARNING: ADMIN_PASSWORD is not set.'
    );

    console.log(
      'Administrator sign-in will remain disabled until it is configured.'
    );
  }

  if (!RENTCAST_API_KEY){
    console.log('');
    console.log(
      'WARNING: RENTCAST_API_KEY is not set.'
    );

    console.log(
      'The page will load, but live listings cannot be fetched until it is configured.'
    );
  }
});
