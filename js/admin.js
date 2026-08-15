'use strict';

/* ============================================================
   ADMIN.JS — LOGIN AND CUSTOM LISTINGS
   ============================================================

   Contains:
   - admin session handling
   - sign-in/sign-out
   - login modal
   - add/edit/delete custom listings
   - custom listing form
   - admin-only server requests

   These are normal browser scripts rather than ES modules.
   index.html loads them in dependency order.
   ============================================================ */

/* ============================================================
   ADMIN SESSION
   ============================================================

   The browser never knows the administrator password.
   It sends the username/password to server.js over the same origin.
   On success the server creates an HttpOnly session cookie.

   JavaScript can ask whether the session is valid, but it cannot read
   the cookie itself. That is intentional.
   ============================================================ */

function setAdminMode(enabled, username = null, expiresAt = null) {
  isAdmin = Boolean(enabled);
  adminUsername = isAdmin ? username : null;
  adminSessionExpiresAt = isAdmin ? expiresAt : null;

  if (adminExpiryTimer){
    clearTimeout(adminExpiryTimer);
    adminExpiryTimer = null;
  }

  document.body.classList.toggle('admin', isAdmin);

  const adminButton = document.getElementById('adminBtn');
  const adminBadge = document.getElementById('adminBadge');

  if (isAdmin){
    adminButton.textContent = 'Sign out';
    adminButton.classList.add('admin-on');
    adminBadge.textContent = adminUsername ? `ADMIN - ${adminUsername}` : 'ADMIN';

    if (adminSessionExpiresAt){
      const expires = new Date(adminSessionExpiresAt);

      if (!Number.isNaN(expires.getTime())){
        adminBadge.title = `Administrator session expires ${expires.toLocaleString('en-US')}`;

        const delay = expires.getTime() - Date.now() + 500;

        if (delay > 0){
          adminExpiryTimer = setTimeout(
              async () => {
                const status = await getAdminStatus();

                if (!status.authenticated){
                  setAdminMode(false);
                  renderAll();

                  toast('Administrator session expired. Sign in again to continue.');
                }
              },
              Math.min(delay, 2147483000)
            );
        }
      }
    }
  } else {
    adminButton.textContent = 'Admin sign in';
    adminButton.classList.remove('admin-on');
    adminBadge.textContent = 'ADMIN';
    adminBadge.removeAttribute('title');
  }
}

async function getAdminStatus(){
  try {
    const response = await fetch(ADMIN_STATUS_URL, {
          credentials: 'same-origin'
        }
    );

    if (!response.ok){
      throw new Error(`Admin status request failed (${response.status}).`);
    }

    return await response.json();
  } catch (error){
    console.error(error);

    return {
      authenticated: false,
      configured: true,
      error:
        'Could not contact the admin login service.'
    };
  }
}

async function restoreAdminSession(){
  const status = await getAdminStatus();

  setAdminMode(status.authenticated, status.username, status.expiresAt);

  return status;
}

function showLoginError(message) {
  const box = document.getElementById('loginErr');

  box.textContent = message || '';
  box.classList.toggle('show', Boolean(message));
}

async function openLoginModal(){
  loginReturnEl = document.activeElement;

  const status = await getAdminStatus();

  if (status.authenticated){
    setAdminMode(true, status.username, status.expiresAt);
    toast(`Already signed in as ${status.username}.`);

    return;
  }

  if (status.configured === false){
    toast('Administrator login is not configured on the server.');
  }

  showLoginError('');

  const modal = document.getElementById('loginModal');
  const usernameInput = document.getElementById('adminUsername');
  const passwordInput = document.getElementById('adminPassword');

  usernameInput.value = adminUsername || '';

  passwordInput.value = '';
  document.getElementById('showAdminPassword').checked = false;
  passwordInput.type = 'password';
  modal.classList.add('open');

  setTimeout(() => {
    usernameInput.focus();
  }, 0);
}

function closeLoginModal() {
  document.getElementById('loginModal').classList.remove('open');

  showLoginError('');

  refocus(loginReturnEl,'#adminBtn');

  loginReturnEl = null;
}

async function signInAdmin(username, password){
  const response =
    await fetch(
      ADMIN_LOGIN_URL,
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type':
            'application/json'
        },
        body: JSON.stringify({
          username,
          password
        })
      }
    );

  let payload = {};

  try {
    payload = await response.json();
  } catch (error){
    payload = {};
  }

  if (!response.ok){
    const message = payload.error || `Sign-in failed (${response.status}).`;

    const error = new Error(message);
    error.status = response.status;
    error.payload = payload;

    throw error;
  }

  setAdminMode(true, payload.username, payload.expiresAt);

  return payload;
}

async function signOutAdmin(){
  try {
    await fetch(
      ADMIN_LOGOUT_URL,
      {
        method: 'POST',
        credentials: 'same-origin'
      }
    );
  } catch (error){
    console.error(error);
  }

  setAdminMode(false);
  renderAll();

  toast('Signed out of administrator mode.');
}

async function ensureAdminSession(){
  const status = await getAdminStatus();

  if (status.authenticated){
    setAdminMode(true, status.username, status.expiresAt);

    return true;
  }

  setAdminMode(false);
  renderAll();

  toast('Your administrator session is not active. Please sign in.');

  await openLoginModal();

  return false;
}



/* ============================================================
   11. ADMIN / CUSTOM LISTING ACTIONS
   ============================================================ */

document.getElementById('adminBtn').onclick = async () => {
  if (isAdmin){
    await signOutAdmin();
  } else {
    await openLoginModal();
  }
};

document.getElementById('loginCancel').onclick = closeLoginModal;

document.getElementById('loginModal').addEventListener('click', event => {
  if (event.target === document.getElementById('loginModal')){
    closeLoginModal();
  }
});

document.getElementById('showAdminPassword').onchange = event => {
  document.getElementById('adminPassword').type = event.target.checked ? 'text' : 'password';
};

document.getElementById('loginForm').onsubmit = async event => {
  event.preventDefault();

  const submitButton = document.getElementById('loginSubmit');
  const username = document.getElementById('adminUsername').value.trim();
  const password = document.getElementById('adminPassword').value;

  if (!username || !password){
    showLoginError('Enter both a username and password.');
    return;
  }

  showLoginError('');

  submitButton.disabled = true;
  submitButton.textContent = 'Signing in...';

  try {
    const session = await signInAdmin(username, password);

    closeLoginModal();
    renderAll();

    toast(`Administrator mode enabled for ${session.username}.`);
  } catch (error){
    let message = error.message || 'Could not sign in.';

    if (error.payload && Number.isFinite(error.payload.attemptsRemaining)) {
      message +=
        ` ${error.payload.attemptsRemaining} attempt`+ (
          error.payload.attemptsRemaining === 1 ? '' : 's'
        )
        + ' remaining before temporary lockout.';
    }

    if (error.payload && Number.isFinite(error.payload.retryAfterSeconds)) {
      const minutes = Math.max(1, Math.ceil(error.payload.retryAfterSeconds / 60));

      message += ` Try again in about ${minutes} minute` + (minutes === 1 ? '.' : 's.');
    }

    showLoginError(message);

    document.getElementById('adminPassword').select();
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = 'Sign in';
  }
};

async function saveCustomListingToServer(record){
  const editing = Boolean(editingId);
  const url = editing
    ? CUSTOM_LISTINGS_URL + '/' + encodeURIComponent(editingId)
    : CUSTOM_LISTINGS_URL;

  const response = await fetch(
    url,
    {
      method: editing ? 'PUT' : 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(record)
    }
  );

  const payload = await response.json().catch(() => ({}));

  if (!response.ok){
    if (response.status === 401){
      setAdminMode(false);
    }

    throw new Error(
      payload.error ||
      `Could not save custom listing (${response.status}).`
    );
  }

  return payload.listing;
}

/* ---------- Add / Edit form ---------- */
function fillSelect(elementId, options) {
  const selectElement = document.getElementById(elementId);

  selectElement.innerHTML = options.map(option => `<option>${esc(option)}</option>`).join('');
}

fillSelect('inStatus', STATUSES);
fillSelect('inBorough', BOROUGHS);
fillSelect('inType', TYPES);
fillSelect('inParking', PARKING);

function openForm(id) {
  if (id) {
    const existingRecord = data.find(record => record.id === id);

    if (!existingRecord || existingRecord.source !== 'Custom') {
      toast('RentCast listings are read-only. ' + 'Add a separate custom listing instead.');
      return;
    }
  }

  formReturnEl = document.activeElement;
  editingId = id || null;

  document.getElementById('formTitle').textContent =
    id ? 'Edit custom listing ' + id : 'Add custom listing';

  document.getElementById('formErr').style.display = 'none';

  const pickHint = document.getElementById('pickHint');

  pickHint.style.display = 'none';

  pickHint.textContent = 'Click anywhere on the map to set coordinates and look up the street and neighborhood…';

  function getElement(elementId) {
    return document.getElementById(elementId);
  }

  if (id) {
    const record = data.find(
      item => item.id === id
    );

    getElement('inId').value = record.id;
    getElement('inStatus').value = record.status;
    getElement('inAddress').value = record.address;
    getElement('inBorough').value = record.borough;
    getElement('inNeighborhood').value = record.neighborhood;
    getElement('inLat').value = record.lat;
    getElement('inLng').value = record.lng;
    getElement('inType').value = record.type;
    getElement('inYear').value = record.year;
    getElement('inBeds').value = record.beds;
    getElement('inBaths').value = record.baths;
    getElement('inSqft').value = record.sqft;
    getElement('inPrice').value = record.price;
    getElement('inDom').value = record.dom;
    getElement('inHoa').value = record.hoa;
    getElement('inParking').value = record.parking;

    getElement('inTransit').value = Number.isFinite(Number(record.transit)) ? record.transit : '';

    getElement('inAmen').value = record.amenities;
  } else {
    getElement('inId').value = nextId();

    const fieldsToClear = [
      'inAddress',
      'inNeighborhood',
      'inLat',
      'inLng',
      'inYear',
      'inBeds',
      'inBaths',
      'inSqft',
      'inPrice',
      'inDom',
      'inHoa',
      'inTransit',
      'inAmen'
    ];

    fieldsToClear.forEach(elementId => {
      getElement(elementId).value = '';
    });

    getElement('inStatus').value = 'Active';
    getElement('inBorough').value = 'Manhattan';
    getElement('inType').value = 'Condo';
    getElement('inParking').value = 'None';
  }

  document.getElementById('formModal').classList.add('open');

  const firstField = document.getElementById('inStatus');

  if (firstField) {
    firstField.focus();
  }
}

document.getElementById('addBtn').onclick = async () => {
  const hasAdminSession = await ensureAdminSession();

  if (hasAdminSession) {
    openForm(null);
  }
};
document.getElementById('formCancel').onclick = () => {
  document.getElementById('formModal').classList.remove('open');

  pickingLocation = false;
  document.getElementById('pickHint').style.display = 'none';

  refocus(formReturnEl, selectedId ? '#detailClose' : '.tab.active');

  formReturnEl = null;
};
document.getElementById('pickOnMap').onclick = () => {
  pickingLocation = true;

  const pickHint = document.getElementById('pickHint');

  pickHint.textContent = 'Click anywhere on the map. Street and neighborhood will be looked up automatically.';

  pickHint.style.display = 'block';

  document.getElementById('formModal').classList.remove('open');

  document.getElementById('mapwrap').scrollIntoView({
    behavior: 'smooth',
    block: 'nearest'
  });

  toast('Click on the map. The app will set coordinates and look up the address.');
};

document.getElementById('formSave').onclick = async () => {
  const hasAdminSession = await ensureAdminSession();

  if (!hasAdminSession) {
    return;
  }

  function getFormValue(elementId) {
    return document.getElementById(elementId).value;
  }

  const errs = [];

  const address = getFormValue('inAddress').trim();

  const neigh = getFormValue('inNeighborhood').trim();

  const lat = parseFloat(getFormValue('inLat'));

  const lng = parseFloat(getFormValue('inLng'));

  const year = parseInt(getFormValue('inYear'));

  const beds = parseInt(getFormValue('inBeds'));

  const baths = parseFloat(getFormValue('inBaths'));

  const sqft = parseFloat(getFormValue('inSqft'));

  const price = parseFloat(getFormValue('inPrice'));

  const dom = parseInt(getFormValue('inDom'));

  const hoa = parseFloat(getFormValue('inHoa'));

  const transitText = getFormValue('inTransit').trim();

  const transit = transitText === '' ? null : parseFloat(transitText);

  if (!address) {
    errs.push('Street address is required.');
  }

  if (!neigh) {
    errs.push('Neighborhood is required.');
  }

  if (!Number.isFinite(lat) || lat < NYC_BOUNDS.latMin || lat > NYC_BOUNDS.latMax) {
    errs.push('Latitude must be within NYC (40.45 to 40.95).');
  }

  if (!Number.isFinite(lng) || lng < NYC_BOUNDS.lngMin || lng > NYC_BOUNDS.lngMax) {
    errs.push('Longitude must be within NYC (-74.30 to -73.65).');
  }

  if (!Number.isFinite(year) || year < 1800 || year > 2026) {
    errs.push('Year built must be 1800–2026.');
  }

  if (!Number.isFinite(beds) || beds < 0) {
    errs.push('Bedrooms must be 0 or more.');
  }

  if (!Number.isFinite(baths) || baths < 0) {
    errs.push('Bathrooms must be 0 or more.');
  }

  if (!Number.isFinite(sqft) || sqft <= 0) {
    errs.push('Square feet must be greater than 0.');
  }

  if (!Number.isFinite(price) || price <= 0) {
    errs.push('Listing price must be greater than 0.');
  }

  if (!Number.isFinite(dom) || dom < 0) {
    errs.push('Days on market must be 0 or more.');
  }

  if (!Number.isFinite(hoa) || hoa < 0) {
    errs.push('HOA monthly must be 0 or more.');
  }

  if (transit !== null && (
      !Number.isFinite(transit) || transit < 0 || transit > 100)) {
    errs.push('Transit score must be blank or between 0 and 100.');
  }

  /* --- Geographic consistency: coordinates must fall inside the selected borough --- */
  const selBorough = getFormValue('inBorough');
  let suggestedBorough = null;
  const coordinatesAreInsideNycBounds = Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= NYC_BOUNDS.latMin && lat <= NYC_BOUNDS.latMax &&
    lng >= NYC_BOUNDS.lngMin && lng <= NYC_BOUNDS.lngMax;

  if (coordinatesAreInsideNycBounds) {
    const found = boroughsAt(lat, lng);
    
    if (!found.includes(selBorough)) {
      if (found.length) {
        suggestedBorough = found[0];
        errs.push('Geographic mismatch: the coordinates (' +
          lat.toFixed(5) + ', ' + lng.toFixed(5) +
          ') fall inside ' + found.join(' / ') +
          ', but the selected borough is ' + selBorough +
          '. Fix the borough or move the location before saving.'
        );
      } else {
        errs.push('Geographic mismatch: the coordinates (' +
          lat.toFixed(5) + ', ' + lng.toFixed(5) +
          ') do not fall inside any NYC borough boundary ' +
          '(they may be in the water or outside the city). ' +
          'Use “Pick location on map” to choose a point inside ' +
          selBorough + '.'
        );
      }
    } else {
      /* Neighborhood cross-check: block names this dataset ties exclusively to a different borough */
      const sameName = data.filter(record => {
        const isDifferentRecord = record.id !== editingId;

        const neighborhoodMatches = record.neighborhood.trim().toLowerCase() === neigh.toLowerCase();

        return isDifferentRecord && neighborhoodMatches;
      });
      const neighborhoodExistsOnlyInOtherBoroughs = sameName.length > 0 &&
        !sameName.some(record => record.borough === selBorough);

      if (neighborhoodExistsOnlyInOtherBoroughs) {
        const neighborhoodBoroughs = [
          ...new Set(
            sameName.map(record => record.borough)
          )
        ];

        errs.push('Neighborhood mismatch: in this dataset “' +
          neigh + '” is a ' +
          neighborhoodBoroughs.join(' / ') +
          ' neighborhood, but this listing is set to ' +
          selBorough +
          '. Rename the neighborhood or correct the borough/location.'
        );
      }
    }
  }

  if (errs.length) {
    const e = document.getElementById('formErr');
    const fixBoroughButton = suggestedBorough
      ? `
          <br>
          <button
            type="button"
            class="btn fix-borough-button"
            id="fixBoroughBtn"
          >
            ✓ Change borough to ${esc(suggestedBorough)} and re-check
          </button>
        ` : '';

    e.innerHTML = errs.map(esc).join('<br>') + fixBoroughButton;
    e.style.display = 'block';
    
    const fixBoroughButtonElement = document.getElementById('fixBoroughBtn');

    if (fixBoroughButtonElement) {
      fixBoroughButtonElement.onclick = () => {
        document.getElementById('inBorough').value = suggestedBorough;

        document.getElementById('formSave').click();
      };
    }
    return;
  }
  const rec = {
    borough: getFormValue('inBorough'),
    neighborhood: neigh,
    address,
    lat,
    lng,
    type: getFormValue('inType'),
    beds,
    baths,
    sqft,
    price,
    status: getFormValue('inStatus'),
    dom,
    year,
    hoa,
    parking: getFormValue('inParking'),
    transit,
    amenities:
      getFormValue('inAmen')
        .split(';')
        .map(value => value.trim())
        .filter(Boolean)
        .join('; '),
    note: editingId
      ? (data.find(record => record.id === editingId) || {}).note || 'Custom listing.'
      : 'Custom listing added by an administrator.'
  };

  try {
    const wasEditing = Boolean(editingId);
    const saved = await saveCustomListingToServer(rec);

    document.getElementById('formModal').classList.remove('open');
    editingId = null;
    selectedId = saved.id;

    await fetchLiveListings(false);

    refocus(formReturnEl, selectedId ? '#detailClose' : '.tab.active');

    formReturnEl = null;
    map.panTo([saved.lat, saved.lng]);

    toast(wasEditing ? `${saved.id} updated in custom_listings.csv.`
        : `${saved.id} added to custom_listings.csv.`
    );

  } catch (error){
    const e = document.getElementById('formErr');
    e.textContent = error.message || 'Could not save the custom listing.';
    e.style.display = 'block';
  }
};
