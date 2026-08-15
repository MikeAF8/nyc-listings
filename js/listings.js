'use strict';

/* ============================================================
   LISTINGS.JS — LISTING RENDERING AND DETAILS
   ============================================================

   Contains:
   - filter chips
   - summary statistics
   - borough comparison
   - sorting
   - listing cards
   - detail panel
   - selection
   - shortlisting
   - renderAll()

   These are normal browser scripts rather than ES modules.
   index.html loads them in dependency order.
   ============================================================ */

/* ============================================================
   10. RENDERING THE PAGE
   ============================================================ */
function renderChips() {
  function renderChipGroup(elementId, options, selectedValues) {
    
    const container = document.getElementById(elementId);

    container.innerHTML = options.map(option => {
        const isSelected = selectedValues.has(option);

        return `
          <button
            type="button"
            class="chip${isSelected ? ' on' : ''}"
            data-v="${esc(option)}"
            aria-pressed="${isSelected}"
          >
            ${esc(option)}
          </button>
        `;
      }).join('');

    container.querySelectorAll('.chip').forEach(chip => {
      chip.onclick = () => {
        const value = chip.dataset.v;

        if (selectedValues.has(value)) {
          selectedValues.delete(value);
        } else {
          selectedValues.add(value);
        }

        const isSelected = selectedValues.has(value);

        chip.classList.toggle('on', isSelected);

        chip.setAttribute('aria-pressed', String(isSelected));

        renderAll();
      };
    });
  }

  renderChipGroup('fBorough', BOROUGHS, filters.boroughs);
  renderChipGroup('fType', TYPES, filters.types);
  renderChipGroup('fStatus', STATUSES, filters.statuses);

}

function renderStats(list) {
  const shownCount = list.length;

  /*
    Source counts describe the stored dataset before the other filters apply.
  */
  const fetchedListingCount = data.filter(
      record => record.source !== 'Custom'
    ).length;

  const customListingCount = data.filter(
      record => record.source === 'Custom'
    ).length;

  document.getElementById('fSourceFetchedCount').textContent = fetchedListingCount;

  document.getElementById('fSourceCustomCount').textContent = customListingCount;

  const strongCount = list.filter(
    record => record.score >= 70
  ).length;

  const medianPrice = shownCount ? fmtMoney(
    median(list.map(record => record.price))) : '–';

  const availablePricesPerSqft = list.map(record => record.ppsf)
    .filter(value => Number.isFinite(value));

  const medianPricePerSqft = availablePricesPerSqft.length
    ? '$' + Math.round(median(availablePricesPerSqft)) : '–';

  const medianDaysOnMarket = shownCount ? Math.round(median(list.map(record => record.dom))) + ' days' : '–';

  const totalListingValue = shownCount
    ? fmtMoney(
        list.reduce(
          (total, record) => total + record.price,
          0
        )) : '–';

  document.getElementById('stCount').textContent = shownCount + ' / ' + data.length;
  document.getElementById('stStrong').textContent = strongCount;
  document.getElementById('stMedPrice').textContent = medianPrice;
  document.getElementById('stMedPpsf').textContent = medianPricePerSqft;
  document.getElementById('stMedDom').textContent = medianDaysOnMarket;
  document.getElementById('stTotVal').textContent = totalListingValue;

  document.getElementById('slCount').textContent =
    shortlist.size;

  document.getElementById('listCount').textContent = '(' + shownCount + ')';

  const tableBody = document.querySelector('#boroughTable tbody');

  tableBody.innerHTML = BOROUGHS
    .map(borough => {
      const boroughListings = list.filter(
        record => record.borough === borough
      );

      if (!boroughListings.length) {
        return `
          <tr>
            <td style="color:var(--subtle-color)">${esc(borough)}</td>
            <td>0</td>
            <td>–</td>
            <td>–</td>
            <td>–</td>
          </tr>
        `;
      }

      const boroughPpsfValues = boroughListings.map(record => record.ppsf)
        .filter(value => Number.isFinite(value));

      const boroughMedianPpsf = boroughPpsfValues.length ? '$' + Math.round(median(boroughPpsfValues)) : '–';

      const boroughMedianPrice = fmtMoney(
        median(boroughListings.map(record => record.price))
      );

      const boroughStrongCount = boroughListings.filter(
        record => record.score >= 70
      ).length;

      return `
        <tr
          class="clickable"
          data-b="${esc(borough)}"
          tabindex="0"
          role="button"
          aria-label="Zoom map to ${esc(borough)}: ${boroughListings.length} listings shown"
        >
          <td><b>${esc(borough)}</b></td>
          <td>${boroughListings.length}</td>
          <td>${boroughMedianPpsf}</td>
          <td>${boroughMedianPrice}</td>
          <td>${boroughStrongCount}</td>
        </tr>
      `;
    }).join('');

  tableBody.querySelectorAll('tr.clickable').forEach(row => {
    const zoomToBorough = () => {
      
      const boroughListings = list.filter(
        record => record.borough === row.dataset.b
      );

      if (!boroughListings.length) {
        return;
      }

      const bounds = L.latLngBounds(
        boroughListings.map(record => [record.lat, record.lng])
      ).pad(0.15);

      map.fitBounds(bounds);
    };

    row.onclick = zoomToBorough;

    row.onkeydown = event => {
      const shouldZoom =
        event.key === 'Enter' ||
        event.key === ' ';

      if (shouldZoom) {
        event.preventDefault();
        zoomToBorough();
      }
    };
  });
}

function sortList(list) {
  const selectedSort = document.getElementById('sortSel').value;

  const sortedCopy = [...list];

  const sortingFunctions = {
    score: (first, second) =>
      second.score - first.score,

    ppsf: (first, second) => {
      const firstValue = Number.isFinite(first.ppsf)
        ? first.ppsf
        : Number.POSITIVE_INFINITY;

      const secondValue = Number.isFinite(second.ppsf)
        ? second.ppsf
        : Number.POSITIVE_INFINITY;

      return firstValue - secondValue;
    },

    price_asc: (first, second) => first.price - second.price,

    price_desc: (first, second) => second.price - first.price,

    dom: (first, second) => second.dom - first.dom,

    sqft: (first, second) => {
      const firstValue = Number.isFinite(Number(first.sqft))
        ? Number(first.sqft)
        : -1;

      const secondValue = Number.isFinite(Number(second.sqft))
        ? Number(second.sqft) : -1;

      return secondValue - firstValue;
    }
  };

  const defaultSort = (first, second) => second.score - first.score;

  const sortFunction = sortingFunctions[selectedSort] || defaultSort;

  return sortedCopy.sort(sortFunction);
}

function renderCards(list) {
  const cardsContainer =
    document.getElementById('cards');

  const sortedListings = sortList(list);

  if (!sortedListings.length) {
    cardsContainer.innerHTML =
      '<div class="hint">No listings match the current filters.</div>';
    return;
  }

  cardsContainer.innerHTML = sortedListings
    .map(record => {
      const isSelected =
        record.id === selectedId;

      const isShortlisted =
        shortlist.has(record.id);

      const statusForScreenReader =
        record.status !== 'Active'
          ? ', ' + esc(record.status)
          : '';

      const shortlistForScreenReader =
        isShortlisted
          ? ', shortlisted'
          : '';

      const ariaLabel =
        esc(record.address) + ', ' +
        esc(record.neighborhood) + ', ' +
        esc(record.borough) + '. ' +
        fmtMoneyFull(record.price) +
        ', score ' + record.score + ' ' +
        tierLabel(record.score) +
        statusForScreenReader +
        shortlistForScreenReader +
        '. Opens listing details.';

      const squareFootageText =
        Number.isFinite(Number(record.sqft)) && Number(record.sqft) > 0
          ? Math.round(Number(record.sqft)).toLocaleString() + ' sqft'
          : 'Sqft not provided';

      const pricePerSqftText =
        Number.isFinite(record.ppsf)
          ? `$${Math.round(record.ppsf)}/sqft`
          : '(price/sqft unavailable)';

      const metadata =
        esc(record.neighborhood) + ', ' +
        esc(record.borough) + ' · ' +
        esc(record.type) + ' · ' +
        record.beds + 'bd/' +
        record.baths + 'ba · ' +
        squareFootageText;

      const shortlistLabel = isShortlisted ? 'Remove ' + esc(record.id) + ' from shortlist'
          : 'Add ' + esc(record.id) + ' to shortlist';

      return `
        <div
          class="card${isSelected ? ' sel' : ''}"
          data-id="${esc(record.id)}"
          tabindex="0"
          role="button"
          aria-label="${ariaLabel}"
        >
          <div class="top">
            <div style="flex:1">
              <div class="addr">
                ${esc(record.address)}
              </div>

              <div class="meta">
                ${metadata}
              </div>

              <div class="price">
                ${fmtMoneyFull(record.price)}
                <span style="color:var(--secondary-text-color);font-weight:400">
                  (${pricePerSqftText})
                </span>
              </div>

              <div style="margin-top:4px">
                ${statusTags(record)}
              </div>
            </div>

            <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;">
              <span
                class="scorepill"
                style="background:${tierColor(record.score)}"
                title="Opportunity score ${record.score} — ${tierLabel(record.score)}"
              >
                ${record.score}
                <span class="sr-only">
                  — ${tierLabel(record.score)} opportunity
                </span>
              </span>

              <button
                type="button"
                class="starbtn${isShortlisted ? ' on' : ''}"
                data-star="${esc(record.id)}"
                aria-pressed="${isShortlisted}"
                aria-label="${shortlistLabel}"
                title="Toggle shortlist"
              >
                ${isShortlisted ? '★' : '☆'}
              </button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  cardsContainer.querySelectorAll('.card').forEach(card => {
    const openCard = event => {
      if (event.target.closest('.starbtn')) {
        return;
      }

      selectListing(
        card.dataset.id,
        true
      );
    };

    card.onclick = openCard;

    card.onkeydown = event => {
      const shouldOpen =
        event.key === 'Enter' ||
        event.key === ' ';

      if (shouldOpen) {
        event.preventDefault();
        openCard(event);
      }
    };
  });

  cardsContainer.querySelectorAll('.starbtn').forEach(button => {
    button.onclick = event => {
      event.stopPropagation();
      toggleShortlist(button.dataset.star);
    };
  });
}

function setDetailOpen(open) {
  document.documentElement.classList.toggle('detail-open', open);
}

function renderDetail() {
  const detailPanel = document.getElementById('detail');

  if (!selectedId) {
    detailPanel.classList.remove('open');
    setDetailOpen(false);
    return;
  }

  const record = data.find(
    item => item.id === selectedId
  );

  if (!record) {
    selectedId = null;
    detailPanel.classList.remove('open');
    setDetailOpen(false);
    return;
  }

  const boroughMedian = boroughMedianPpsf(record.borough);

  const hasPricePerSqft = Number.isFinite(record.ppsf);

  const hasBoroughMedian = Number.isFinite(boroughMedian);

  let comparisonClass = 'at';
  let comparisonText = '';

  if (!hasPricePerSqft) {
    comparisonText =
      'Price per square foot is unavailable because this listing does not ' +
      'include square footage. The listing is still shown and the score ' +
      'rebalances around the available factors.';
  } else if (!hasBoroughMedian) {
    comparisonText =
      'There are not enough borough listings with square-footage data to ' +
      'calculate a borough median $/sqft yet.';
  } else {
    const differencePercent = (
        (record.ppsf - boroughMedian) /
        boroughMedian
      ) * 100;

    comparisonText = `About at the ${esc(record.borough)} median $/sqft ` +
      `($${Math.round(boroughMedian)})`;

    if (differencePercent <= -2) {
      comparisonClass = 'below';
      comparisonText =
        `${Math.abs(differencePercent).toFixed(0)}% ` +
        `<b>below</b> the ${esc(record.borough)} median $/sqft ` +
        `($${Math.round(boroughMedian)})`;
    } else if (differencePercent >= 2) {
      comparisonClass = 'above';
      comparisonText =
        `${differencePercent.toFixed(0)}% ` +
        `<b>above</b> the ${esc(record.borough)} median $/sqft ` +
        `($${Math.round(boroughMedian)})`;
    }
  }

  /*
    Most listings receive record.parts inside computeScores().

    Keep a safe fallback here anyway. A single unusual provider record
    should never prevent the entire listing-detail panel from opening.
  */
  const scoreParts = record.parts || {
    value: null,
    transit: null,
    motiv: null,
    carry: null,
    weights: {
      value: 0,
      transit: 0,
      motiv: 0,
      carry: 0
    },
    transitAvailable: false,
    squareFootageAvailable:
      Number.isFinite(Number(record.sqft)) &&
      Number(record.sqft) > 0
  };

  function scoreBar(label, fraction, weight) {
    const hasValue =
      Number.isFinite(Number(fraction));

    const displayedFraction = hasValue
      ? Number(fraction)
      : 0;

    const scoreText = hasValue
      ? Math.round(displayedFraction * 100) + '/100'
      : 'Not provided';

    const weightText = weight > 0
      ? 'weight ' + weight + '%'
      : 'not included in score';

    return `
      <div
        style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--secondary-text-color)"
      >
        <span>${label}</span>
        <span>${scoreText} · ${weightText}</span>
      </div>

      <div class="sbar">
        <div
          style="width:${Math.round(displayedFraction * 100)}%;background:${tierColor(record.score)}"
        ></div>
      </div>
    `;
  }

  const transitDisplay = Number.isFinite(Number(record.transit))
      ? Math.round(Number(record.transit)) + '/100'
      : 'Not provided';

  const squareFootageDisplay = Number.isFinite(Number(record.sqft)) && Number(record.sqft) > 0
      ? Math.round(Number(record.sqft)).toLocaleString()
      : 'Not provided';

  const pricePerSqftDisplay = Number.isFinite(record.ppsf)
      ? '$' + Math.round(record.ppsf) + '/sqft'
      : 'Price/sqft not available';

  const pendingNotice = record.status === 'Pending' ? 
      `
          <div class="cmp at" style="margin-top:10px">
            ⚠ This listing is <b>pending</b> (under contract) —
            treat as reference, not an available opportunity.
          </div>
      ` : '';

  const mismatch = geoMismatch(record);
  let mismatchNotice = '';

  if (mismatch !== null) {
    const coordinateLocation = mismatch.length
      ? 'inside <b>' + esc(mismatch.join(' / ')) + '</b>'
      : 'outside every NYC borough boundary (possibly in the water)';

    mismatchNotice = `
      <div class="cmp above" style="margin-top:10px">
        ⚠ <b>Geographic mismatch:</b>
        this listing is labeled <b>${esc(record.borough)}</b>,
        but its coordinates fall ${coordinateLocation}.
        Its borough-relative score is unreliable until an administrator
        edits the listing to resolve this.
      </div>
    `;
  }

  const amenitiesHtml = record.amenities ? record.amenities .split(';')
        .map(amenity => `<span>${esc(amenity.trim())}</span>`)
        .join('')
    : '<span>None listed</span>';

  const isShortlisted =
    shortlist.has(record.id);

  const shortlistButtonText = isShortlisted
    ? '★ Remove from shortlist'
    : '☆ Add to shortlist';

  let adminControlsHtml = '';

  if (record.source === 'Custom') {
    adminControlsHtml = `
      <div class="btnrow admin-only">
        <button class="btn" id="dEdit">
          ✎ Edit custom listing
        </button>

        <button class="btn warn" id="dDelete">
          🗑 Delete custom listing
        </button>
      </div>
    `;
  } else {
    adminControlsHtml = `
      <div class="hint admin-only" style="margin-top:10px">
        RentCast records are read-only. The weekly RentCast borough sync owns
        this record, so a provider refresh cannot affect your separate
        custom listings.
      </div>
    `;
  }

  document.getElementById('detailHead').innerHTML = `
    <div style="display:flex;gap:8px;align-items:flex-start;">
      <div style="flex:1">
        <div style="font-weight:700;font-size:15px;">
          ${esc(record.address)}
        </div>

        <div class="dsub">
          ${esc(record.neighborhood)}, ${esc(record.borough)} · ${esc(record.id)}
        </div>

        <div style="margin-top:5px">
          ${statusTags(record)}
        </div>
      </div>

      <span
        class="scorepill"
        style="background:${tierColor(record.score)};font-size:13px;padding:4px 11px;"
        title="Opportunity score ${record.score} — ${tierLabel(record.score)} (borough-relative)"
      >
        ${record.score}
        <span class="sr-only">
          — ${tierLabel(record.score)} opportunity
        </span>
      </span>
    </div>
  `;

  document.getElementById('detailBody').innerHTML = `
    <div class="dprice">
      ${fmtMoneyFull(record.price)}
    </div>

    <div class="dsub">
      ${pricePerSqftDisplay} · ${esc(record.type)}
    </div>

    <div class="cmp ${comparisonClass}">
      ${comparisonText}
    </div>

    <div class="facts">
      <span class="k">Bedrooms</span>
      <span>${record.beds ?? 'Not provided'}</span>

      <span class="k">Bathrooms</span>
      <span>${record.baths ?? 'Not provided'}</span>

      <span class="k">Square feet</span>
      <span>${squareFootageDisplay}</span>

      <span class="k">Year built</span>
      <span>${record.year || 'Not provided'}</span>

      <span class="k">Days on market</span>
      <span>${record.dom ?? 'Not provided'}</span>

      <span class="k">HOA monthly</span>
      <span>${record.hoa > 0 ? fmtMoneyFull(record.hoa) : 'None'}</span>

      <span class="k">Parking</span>
      <span>${esc(record.parking || 'Not provided')}</span>

      <span class="k">Transit score</span>
      <span>${transitDisplay}</span>

      <span class="k">Status</span>
      <span>${esc(record.status)}</span>
    </div>

    <div
      class="detail-section-heading"
    >
      Score breakdown — ${tierLabel(record.score)} vs. ${esc(record.borough)} peers
    </div>

    ${scoreBar(
      scoreParts.squareFootageAvailable
        ? 'Price value (lower $/sqft than borough peers)'
        : 'Price value ($/sqft unavailable)',
      scoreParts.value,
      Math.round(scoreParts.weights.value * 100)
    )}

    ${scoreBar(
      scoreParts.transitAvailable
        ? 'Transit access'
        : 'Transit access (not provided by source)',
      scoreParts.transit,
      Math.round(scoreParts.weights.transit * 100)
    )}

    ${scoreBar(
      'Seller motivation (days on market, reductions)',
      scoreParts.motiv,
      Math.round(scoreParts.weights.motiv * 100)
    )}

    ${scoreBar(
      scoreParts.squareFootageAvailable
        ? 'Carrying cost (HOA per sqft vs peers)'
        : 'Carrying cost per sqft (sqft unavailable)',
      scoreParts.carry,
      Math.round(scoreParts.weights.carry * 100)
    )}

    ${pendingNotice}
    ${mismatchNotice}

    <div
      class="detail-section-heading compact"
    >
      Amenities
    </div>

    <div class="amen">
      ${amenitiesHtml}
    </div>

    <div class="btnrow">
      <button
        class="btn ${isShortlisted ? '' : 'primary'}"
        id="dStar"
      >
        ${shortlistButtonText}
      </button>
    </div>

    ${adminControlsHtml}

    <div class="hint" style="margin-top:10px">
      ${esc(record.note || '')}
    </div>
  `;

  detailPanel.classList.add('open');
  setDetailOpen(true);

  document.getElementById('dStar').onclick = () => {
    toggleShortlist(record.id);
  };

  const editButton = document.getElementById('dEdit');
  const deleteButton = document.getElementById('dDelete');

  if (editButton) {
    editButton.onclick = async () => {
      if (record.source !== 'Custom') {
        toast('RentCast listings are read-only.');
        return;
      }

      const hasAdminSession =
        await ensureAdminSession();

      if (hasAdminSession) {
        openForm(record.id);
      }
    };
  }

  if (deleteButton) {
    deleteButton.onclick = async () => {
      if (record.source !== 'Custom') {
        toast('RentCast listings are read-only.');
        return;
      }

      const hasAdminSession =
        await ensureAdminSession();

      if (!hasAdminSession) {
        return;
      }

      showConfirm({
        title: 'Delete this custom listing?',
        messageHtml:
          '<b>' + esc(record.id) + '</b> — ' + esc(record.address) +
          '<br>' + esc(record.neighborhood) + ', ' + esc(record.borough) +
          '<br><br>This deletes only the custom CSV record. ' +
          'RentCast data is not changed.',
        confirmLabel: 'Delete custom listing',
        onConfirm: async () => {
          try {
            const response = await fetch(
              CUSTOM_LISTINGS_URL + '/' + encodeURIComponent(record.id),
              {
                method: 'DELETE',
                credentials: 'same-origin'
              }
            );

            const payload = await response
              .json()
              .catch(() => ({}));

            if (!response.ok) {
              throw new Error(
                payload.error ||
                `Delete failed (${response.status}).`
              );
            }

            shortlist.delete(record.id);
            saveShortlist();
            selectedId = null;

            await fetchLiveListings(false);

            toast(
              `Deleted ${record.id} from custom_listings.csv.`
            );
          } catch (error) {
            toast(
              error.message ||
              'Could not delete the custom listing.'
            );
          }
        }
      });
    };
  }
}

/*
  Update the highlighted listing card without rebuilding the entire
  ranked-list DOM.

  This matters once the dataset contains thousands of listings.
*/
function updateSelectedCard() {
  const selectedCards =
    document.querySelectorAll('.card.sel');

  selectedCards.forEach(card => {
    card.classList.remove('sel');
  });

  if (!selectedId) {
    return;
  }

  const cards =
    document.querySelectorAll('.card');

  for (const card of cards) {
    if (card.dataset.id === selectedId) {
      card.classList.add('sel');
      break;
    }
  }
}

/*
  Open one listing without running renderAll().

  renderAll() rebuilds:
    - every marker
    - every statistic
    - every listing card
    - the detail panel
    - the footer

  That was acceptable with ~100 test records, but it became unnecessarily
  expensive after the live CSV grew to thousands of listings.
*/
function selectListing(id, panToListing) {
  const selectionChanged =
    selectedId !== id;

  if (selectionChanged) {
    const activeElement =
      document.activeElement;

    detailReturnEl = activeElement;

    const activeElementIsCard =
      activeElement &&
      activeElement.classList &&
      activeElement.classList.contains('card');

    detailReturnId = activeElementIsCard
      ? activeElement.dataset.id
      : null;
  }

  selectedId = id;

  const record = data.find(
    item => item.id === id
  );

  if (!record) {
    selectedId = null;
    renderDetail();
    return;
  }

  if (panToListing) {
    map.panTo([
      record.lat,
      record.lng
    ]);
  }

  /*
    Redraw marker styling so the selected circle becomes larger/darker.

    This still loops through the visible markers, but it does NOT rebuild
    thousands of listing cards in the sidebar.
  */
  drawMarkers(
    filtered()
  );

  updateSelectedCard();

  try {
    renderDetail();
  } catch (error) {
    console.error(
      'Could not render listing details:',
      error,
      record
    );

    /*
      Last-resort fallback:
      Even if an unexpected optional field causes a future rendering bug,
      the user can still see the basic listing information.
    */
    const detailPanel =
      document.getElementById('detail');

    const detailHead =
      document.getElementById('detailHead');

    const detailBody =
      document.getElementById('detailBody');

    detailHead.innerHTML = `
      <div style="font-weight:700;font-size:15px;">
        ${esc(record.address || 'Address not provided')}
      </div>

      <div class="dsub">
        ${esc(record.neighborhood || 'Area not provided')},
        ${esc(record.borough || 'NYC')}
      </div>
    `;

    detailBody.innerHTML = `
      <div class="dprice">
        ${fmtMoneyFull(record.price)}
      </div>

      <div class="facts">
        <span class="k">Bedrooms</span>
        <span>${record.beds ?? 'Not provided'}</span>

        <span class="k">Bathrooms</span>
        <span>${record.baths ?? 'Not provided'}</span>

        <span class="k">Square feet</span>
        <span>
          ${
            Number.isFinite(Number(record.sqft)) &&
            Number(record.sqft) > 0
              ? Math.round(Number(record.sqft)).toLocaleString()
              : 'Not provided'
          }
        </span>

        <span class="k">Status</span>
        <span>${esc(record.status || 'Not provided')}</span>
      </div>

      <div class="cmp above" style="margin-top:12px;">
        Some optional details could not be displayed.
        The basic listing information is shown above.
      </div>
    `;

    detailPanel.classList.add('open');
    setDetailOpen(true);
  }

  if (selectionChanged) {
    /*
      Mouse clicks should not unexpectedly move keyboard focus away from
      the map. If selection came from a keyboard-accessible card, focus can
      still be moved to the close button.
    */
    const activeElement =
      document.activeElement;

    const selectedFromKeyboardCard =
      activeElement &&
      activeElement.classList &&
      activeElement.classList.contains('card');

    if (selectedFromKeyboardCard) {
      const closeButton =
        document.getElementById('detailClose');

      if (closeButton) {
        closeButton.focus();
      }
    }
  }
}

function closeDetail() {
  const previousReturnElement =
    detailReturnEl;

  const previousReturnId =
    detailReturnId;

  selectedId = null;

  /*
    Only update the pieces affected by closing a listing.
    Do not rebuild all 2,000+ cards.
  */
  drawMarkers(
    filtered()
  );

  updateSelectedCard();
  renderDetail();

  if (
    previousReturnElement &&
    document.contains(previousReturnElement)
  ) {
    previousReturnElement.focus();
  } else if (previousReturnId) {
    const cards =
      document.querySelectorAll('.card');

    for (const card of cards) {
      if (card.dataset.id === previousReturnId) {
        card.focus();
        break;
      }
    }
  }

  detailReturnEl = null;
  detailReturnId = null;
}

function toggleShortlist(id) {
  const activeElement =
    document.activeElement;

  const starListingId =
    activeElement && activeElement.dataset
      ? activeElement.dataset.star
      : null;

  const detailStarWasFocused =
    activeElement &&
    activeElement.id === 'dStar';

  if (shortlist.has(id)) {
    shortlist.delete(id);
  } else {
    shortlist.add(id);
  }

  saveShortlist();
  renderAll();

  if (starListingId) {
    const starButton = document.querySelector(
      '[data-star="' + starListingId + '"]'
    );

    if (starButton) {
      starButton.focus();
    }
  } else if (detailStarWasFocused) {
    const detailStarButton =
      document.getElementById('dStar');

    if (detailStarButton) {
      detailStarButton.focus();
    }
  }
}

function renderAll() {
  const visibleListings = filtered();

  drawMarkers(visibleListings);
  renderStats(visibleListings);
  renderCards(visibleListings);
  renderDetail();

  const footer = document.getElementById('foot');

  const lastSnapshotText = dataLastUpdated
    ? 'Last successful RentCast snapshot: ' +
      esc(
        new Date(dataLastUpdated).toLocaleString('en-US')
      ) +
      '. '
    : '';

  const nextRefreshText = nextRentCastRefreshWeek
    ? 'Next weekly RentCast refresh begins Monday, ' +
      esc(
        formatWeekDate(nextRentCastRefreshWeek)
      ) +
      '. '
    : '';

  const mismatchCount = data.filter(
    record => geoMismatch(record) !== null
  ).length;

  let mismatchText = '';

  if (mismatchCount) {
    mismatchText =
      '<b style="color:var(--danger-color)">' +
      mismatchCount +
      ' custom listing' +
      (mismatchCount > 1 ? 's have' : ' has') +
      ' a borough/coordinate mismatch (⚠ GEO MISMATCH)</b>. ';
  }

  footer.innerHTML =
    `Stored data: <b>${rentcastCount} RentCast</b> + ` +
    `<b>${customCount} custom</b> listings. ` +
    'RentCast records live in <b>data/rentcast_listings.csv</b>; ' +
    'custom records live in <b>data/custom_listings.csv</b>. ' +
    lastSnapshotText +
    nextRefreshText +
    'The weekly RentCast sync merges only into its own CSV and never overwrites ' +
    'custom listings. ' +
    (
      dataSyncWarning
        ? '<br><b style="color:var(--danger-color)">RentCast sync warning:</b> ' +
          esc(dataSyncWarning) + ' '
        : ''
    ) +
    mismatchText +
    'Transit is omitted from scoring when a source does not provide it.';
}
