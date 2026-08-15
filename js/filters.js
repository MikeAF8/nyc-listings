'use strict';

/* ============================================================
   FILTERS.JS — FILTER STATE AND MATCHING
   ============================================================

   Contains:
   - filter state
   - fetched/custom source filtering
   - borough/type/status filtering
   - price/bedroom/score filtering
   - search and shortlist filtering

   These are normal browser scripts rather than ES modules.
   index.html loads them in dependency order.
   ============================================================ */

/* ============================================================
   6. FILTERS
   ============================================================ */
const filters = {
  boroughs: new Set(),
  types: new Set(),
  statuses: new Set(),
  priceMin: null,
  priceMax: null,
  beds: 0,
  score: 0,

  /*
    Source filters. Both start on, so the page initially shows everything.
  */
  showFetchedListings: true,
  showCustomListings: true,

  shortlistOnly: false,
  search: ''
};

function filtered() {
  const searchText = filters.search.trim().toLowerCase();

  return data.filter(record => {
    /*
      Records marked Custom were created in Admin Mode. Everything else is
      treated as fetched/provider data so older saved rows remain compatible.
    */
    const isCustomListing = record.source === 'Custom';

    const isFetchedListing = !isCustomListing;

    if (isFetchedListing && !filters.showFetchedListings) {
      return false;
    }

    if (isCustomListing && !filters.showCustomListings) {
      return false;
    }

    if (filters.boroughs.size && !filters.boroughs.has(record.borough)) {
      return false;
    }

    if (filters.types.size && !filters.types.has(record.type)) {
      return false;
    }

    if (filters.statuses.size && !filters.statuses.has(record.status)) {
      return false;
    }

    if (filters.priceMin !== null && record.price < filters.priceMin) {
      return false;
    }

    if (filters.priceMax !== null && record.price > filters.priceMax) {
      return false;
    }

    if (record.beds < filters.beds) {
      return false;
    }

    if (record.score < filters.score) {
      return false;
    }

    if (filters.shortlistOnly && !shortlist.has(record.id)) {
      return false;
    }

    if (searchText) {
      const addressMatches = record.address.toLowerCase().includes(searchText);
      const neighborhoodMatches = record.neighborhood.toLowerCase().includes(searchText);
      const idMatches = record.id.toLowerCase().includes(searchText);

      if (!addressMatches && !neighborhoodMatches && !idMatches) {
        return false;
      }
    }

    return true;
  });
}
