# NYC Listings

A browser-based NYC residential property listings dashboard built with vanilla HTML, CSS, JavaScript, Node.js, Leaflet, and CSV-backed storage.

The application combines periodically fetched RentCast listings with administrator-created custom listings, displays them on an interactive map, and provides filtering, ranking, summaries, shortlisting, exports, and a protected admin workflow.

---

## Features

### Interactive NYC listings map

- Displays residential listings across all five NYC boroughs:
  - Manhattan
  - Brooklyn
  - Queens
  - Bronx
  - Staten Island
- Leaflet + OpenStreetMap map
- Clickable listing markers
- Listing detail panel
- Custom vertical zoom control
- Borough-relative opportunity scoring

### Listing filters

Filter listings by:

- Search text
- Borough
- Property type
- Status
- Minimum and maximum price
- Minimum bedrooms
- Minimum opportunity score
- Fetched vs. custom listing source
- Shortlisted listings only

The same filters update:

- Map markers
- Listing count
- Summary statistics
- Borough comparison
- Ranked Listings tab

### Two separate listing sources

The project intentionally keeps provider data and manually entered data separate.

```text
RentCast
   |
   v
data/rentcast_listings.csv
   |
   +-------------------+
                       |
                       v
                 NYC Listings
                       ^
                       |
   +-------------------+
   |
data/custom_listings.csv
   ^
   |
Admin Mode
```

#### Fetched listings

Fetched listings are stored in:

```text
data/rentcast_listings.csv
```

They are treated as provider-managed, read-only records inside the application.

#### Custom listings

Listings created through Admin Mode are stored in:

```text
data/custom_listings.csv
```

Custom listings can be:

- Added
- Edited
- Deleted

The RentCast synchronization process never overwrites the custom listing file.

---

## Weekly RentCast refresh

The application is designed to reduce unnecessary API usage.

A new RentCast refresh becomes eligible at the beginning of each week using the `America/New_York` time zone.

The server performs one request for each NYC borough:

```text
Manhattan       -> 1 request
Brooklyn        -> 1 request
Queens          -> 1 request
Bronx           -> 1 request
Staten Island   -> 1 request
----------------------------
Total           -> 5 requests per weekly refresh
```

The current strategy uses focused borough searches and validates returned records by county.

```text
New York County -> Manhattan
Kings County    -> Brooklyn
Queens County   -> Queens
Bronx County    -> Bronx
Richmond County -> Staten Island
```

Manhattan, Brooklyn, Bronx, and Staten Island use focused city/state searches.

Queens uses a geographic search because Queens addresses frequently use locality names such as Astoria, Flushing, Jamaica, and others.

### Merge behavior

A weekly refresh does **not** simply erase the existing CSV.

Instead:

```text
Existing RentCast listing ID
        |
        v
Update provider fields


New RentCast listing ID
        |
        v
Add to CSV


Older listing not returned this week
        |
        v
Keep existing record
```

This allows the saved dataset to grow beyond a single 500-result response.

The server keeps weekly refresh metadata in:

```text
data/rentcast_meta.json
```

Clicking **Check weekly update** does not bypass the normal weekly refresh protection.
If one or more borough requests failed earlier in the same week, the button may
use one protected recovery attempt that retries **only the failed boroughs**.
That recovery is also limited to once per week, so repeated clicks cannot create
an unlimited provider-request loop.

---

## Opportunity score

Listings are assigned a borough-relative opportunity score.

The goal is to compare a listing with other listings in the **same borough** instead of allowing Manhattan prices, for example, to distort Bronx or Staten Island comparisons.

Depending on available data, the score can consider:

- Asking price per square foot
- Seller-motivation signals
- Days on market
- Price reductions
- HOA carrying costs
- Transit score, when a source actually provides one

If square footage or transit information is unavailable, the application does not invent a value. The missing factor is removed and the remaining score weights are rebalanced.

---

## Admin Mode

The public/reviewer side of the site does not require a login.

Admin Mode is protected by server-side authentication.

Admin users can:

- Add custom listings
- Edit custom listings
- Delete custom listings
- Download stored RentCast CSV data
- Download stored custom CSV data
- Export combined CSV/JSON data
- Use map-based address lookup

RentCast-managed listings remain read-only.

### Admin security

The admin username and password are read from environment variables by `server.js`.

They are **not stored in the browser-side `js/` files**.

Successful login creates a server-managed session using an HttpOnly cookie.

The login flow also includes:

- Session expiration
- Sign out
- Failed-login handling
- Temporary lockout after repeated failed attempts

---

## Pick location on map

When adding a custom listing, an administrator can select:

```text
Pick location on map
```

Then click the desired location.

The application fills:

- Latitude
- Longitude
- Street address, when available
- Neighborhood, when available
- Borough, when confidently identified

The reverse lookup is performed through `server.js`.

The default reverse-geocoding provider is OpenStreetMap Nominatim.

The result remains editable because reverse geocoding returns the nearest suitable mapped address and may occasionally identify a nearby address in dense NYC blocks.

The server:

- Allows this endpoint only for authenticated admins
- Limits lookups to the NYC area
- Serializes requests
- Waits more than one second between provider requests
- Caches repeated coordinate lookups in memory

---

## Project structure

```text
NYC-Listings/
|
|-- index.html
|-- server.js
|-- package.json
|-- start-windows.ps1
|-- README.md
|
|-- css/
|   |-- base.css
|   |-- layout.css
|   |-- components.css
|   |-- themes.css
|   `-- responsive.css
|
|-- js/
|   |-- state.js
|   |-- utils.js
|   |-- filters.js
|   |-- data.js
|   |-- map.js
|   |-- listings.js
|   |-- admin.js
|   `-- main.js
|
|-- partials/
|   |-- header.html
|   |-- sidebar.html
|   |-- filters-summary.html
|   |-- listings-panel.html
|   |-- map-and-detail.html
|   |-- admin-login-modal.html
|   |-- custom-listing-modal.html
|   |-- confirmation-modal.html
|   |-- footer.html
|   `-- toast.html
|
|-- data/
|   `-- .gitkeep
|
`-- .gitignore
```

### Runtime `data/` files

The GitHub-ready project deliberately does **not** ship live CSV or sync-state
files. `server.js` creates them automatically when the application runs:

```text
data/rentcast_listings.csv
data/custom_listings.csv
data/rentcast_meta.json
```

Those files are ignored by Git because they are runtime state. Keeping them out
of release/GitHub packages prevents an old snapshot or failed sync marker from
overwriting a newer local dataset when code is updated.

When updating an existing installation, preserve the local `data/` directory.

### `index.html`

`index.html` is intentionally small. It acts as the page shell and contains
include markers such as:

```html
{{> partials/header.html }}
```

`server.js` replaces those marker lines with the matching partial HTML before
the page is sent to the browser.

This gives the project separate, readable HTML files without adding a frontend
template framework or making the browser JavaScript wait for HTML fragments to load.

### `partials/`

- `header.html` — theme selector, title, badges, exports, and admin controls
- `sidebar.html` — tabs, filters, source toggles, summary, borough table, cards container
- `map-and-detail.html` — Leaflet map, zoom controls, and listing detail panel
- `admin-login-modal.html` — administrator sign-in form
- `custom-listing-modal.html` — add/edit custom listing form and map picker
- `confirmation-modal.html` — reusable confirmation dialog
- `footer.html` — footer/status container populated by JavaScript
- `toast.html` — temporary status-message container

### `css/`

The styling is split into five focused files instead of one large stylesheet:

- `base.css` — default variables, reset/global rules, accessibility helpers, and generic form controls
- `layout.css` — header, main layout, sidebar, map container, and footer
- `components.css` — buttons, filters, statistics, cards, detail panel, map controls, admin UI, modals, and toast
- `themes.css` — Night, Blueprint, and High Contrast theme overrides
- `responsive.css` — tablet, mobile, and touch-device rules

They are loaded in that order from `index.html`. Keeping `themes.css` after the
normal component rules and `responsive.css` last makes the CSS cascade easier
to understand and keeps overrides predictable.

### `js/`

The browser JavaScript is split into eight focused files instead of one large
`app.js`. They are normal browser scripts, so no framework, bundler, or
`import`/`export` syntax is required.

They load in this order:

1. `state.js` — constants, NYC geography, shared state, and shortlist storage
2. `utils.js` — formatting, focus handling, confirmations, toast, and helpers
3. `filters.js` — filter state and listing-match logic
4. `data.js` — server loading, browser cache, opportunity scoring, and exports
5. `map.js` — Leaflet, markers, zoom controls, location picking, and reverse geocoding
6. `listings.js` — statistics, cards, details, selection, shortlist, and rendering
7. `admin.js` — admin sessions, login/logout, and custom listing management
8. `main.js` — event wiring, themes, and application startup

`main.js` is intentionally loaded last.

### `server.js`

Runs in Node.js and handles HTML partial assembly, static assets, API secrets,
weekly RentCast synchronization, CSV persistence, admin authentication,
custom listing APIs, reverse geocoding, and stored CSV downloads.

## Requirements

- Node.js 18 or newer
- A RentCast API key for provider listing updates
- Internet access for:
  - RentCast requests
  - OpenStreetMap map tiles
  - Optional Nominatim address lookup

No npm packages are currently required for the application itself.

---

## Local setup

### 1. Clone the repository

```bash
git clone https://github.com/YOUR-USERNAME/nyc-listings.git
cd nyc-listings
```

### 2. Configure environment variables

#### Windows PowerShell

```powershell
$env:RENTCAST_API_KEY="YOUR-RENTCAST-API-KEY"
$env:ADMIN_USERNAME="admin"
$env:ADMIN_PASSWORD="YOUR-ADMIN-PASSWORD"
```

Optional:

```powershell
$env:ADMIN_SESSION_MINUTES="120"
```

### 3. Start the server

```powershell
node server.js
```

or:

```powershell
npm start
```

### 4. Open the site

```text
http://localhost:3000
```

The normal site opens without authentication.

Click **Admin sign in** only when administrator functionality is needed.

---

## macOS / Linux setup

```bash
export RENTCAST_API_KEY="YOUR-RENTCAST-API-KEY"
export ADMIN_USERNAME="admin"
export ADMIN_PASSWORD="YOUR-ADMIN-PASSWORD"

node server.js
```

Then open:

```text
http://localhost:3000
```

---

## Environment variables

| Variable | Required | Default | Purpose |
|---|---:|---|---|
| `RENTCAST_API_KEY` | Yes for live updates | — | RentCast API authentication |
| `ADMIN_USERNAME` | No | `admin` | Admin login username |
| `ADMIN_PASSWORD` | Yes for Admin Mode | — | Admin login password |
| `ADMIN_SESSION_MINUTES` | No | `120` | Admin session lifetime |
| `PORT` | No | `3000` | Node server port |
| `NOMINATIM_BASE_URL` | No | Public Nominatim URL | Reverse-geocoding provider |
| `NOMINATIM_USER_AGENT` | No | App default | Identifies reverse-geocoding requests |

---

## GitHub and sensitive data

The repository's `.gitignore` intentionally excludes runtime data and secret files:

```gitignore
node_modules/
.env
.env.*
*.log
data/rentcast_listings.csv
data/custom_listings.csv
data/rentcast_meta.json
```

This means your locally collected listing CSVs and refresh metadata will not normally be committed.

Your API key and admin password should be supplied through environment variables and should never be placed directly in:

```text
app.js
server.js
index.html
README.md
```

Before every push, it is a good idea to check:

```bash
git status
```

and make sure no secret or runtime-data file is being staged accidentally.

---

## Common Git commands

After the repository has been created:

```bash
git add .
git commit -m "Describe your changes"
git push
```

Example:

```bash
git add .
git commit -m "Add listing source filters"
git push
```

---

## API overview

The browser communicates with the Node server instead of directly exposing provider credentials.

Examples include:

```text
GET  /api/listings
GET  /api/admin/session
POST /api/admin/login
POST /api/admin/logout
GET  /api/reverse-geocode
```

Admin-only custom listing and export operations are also handled by the Node server.

---

## Themes

The interface includes:

- Light
- Night
- Blueprint
- High Contrast

The theme system is built primarily with CSS custom properties such as:

```css
--page-background
--panel-background
--text-color
--primary-color
--border-color
```

Changing the active theme replaces those values without rebuilding the page layout.

---

## Data-source filter

The Filters & Summary tab includes:

```text
[x] Fetched listings
[x] Custom listings
```

Examples:

Only fetched listings:

```text
[x] Fetched listings
[ ] Custom listings
```

Only custom listings:

```text
[ ] Fetched listings
[x] Custom listings
```

This changes what is displayed but does not modify or delete stored records.

---

## CSV and JSON exports

The application supports several exports.

### Public/reviewer

- Export shortlist CSV

### Admin

- Export combined data CSV
- Export combined data JSON
- Download RentCast CSV
- Download Custom CSV

---

## Error recovery

The application includes protection for an empty RentCast dataset.

If metadata says the current week's refresh already ran but the stored RentCast CSV is empty, the server permits one protected recovery attempt.

It does not retry indefinitely on every browser refresh.

If the server temporarily returns no listings but the browser has a previous non-empty cache, the application can preserve that cached data rather than immediately replacing it with an empty result.

Sync warnings are displayed in the interface to make provider problems easier to diagnose.

---

## Deployment

This project requires a Node.js server because `server.js` is responsible for:

- RentCast API secrets
- Weekly synchronization
- CSV storage
- Admin authentication
- Reverse geocoding

Because of that, a static-only host such as GitHub Pages is not sufficient for the complete application.

A Node-capable host can run the application with:

```bash
npm start
```

When deploying, configure secrets using the host's environment-variable settings rather than committing them to GitHub.

### Persistent storage

The application currently stores provider/custom data in CSV files.

If the hosting provider uses an ephemeral filesystem, those files may disappear when the server restarts or redeploys.

For a production deployment, use either:

- Persistent disk/storage supplied by the host, or
- A database/object-storage replacement for the CSV persistence layer

---

## Beginner-friendly codebase

The project is intentionally formatted for readability:

- Descriptive variable names
- Expanded conditionals
- Consistent indentation
- Section comments
- One CSS property per line where practical
- Explanations around more complex logic

A good reading order is:

```text
1. index.html
2. partials/header.html
3. partials/sidebar.html
4. partials/filters-summary.html
5. partials/listings-panel.html
6. partials/map-and-detail.html
7. the modal files in partials/
8. css/base.css
9. css/layout.css
10. css/components.css
11. css/themes.css
12. css/responsive.css
13. js/state.js
14. js/utils.js
15. js/filters.js
16. js/data.js
17. js/map.js
18. js/listings.js
19. js/admin.js
20. js/main.js
21. server.js
```

Start with the small `index.html` shell, then read one partial at a time. After the HTML makes sense, read the five CSS files in load order, read the browser files in `js/` from `state.js` through `main.js`, and finally study the backend/storage/template logic in `server.js`.

---

## Technology

- HTML5
- CSS3
- Vanilla JavaScript
- Node.js
- Leaflet
- OpenStreetMap
- RentCast
- OpenStreetMap Nominatim
- CSV / JSON

---

## Current project goals

The project is designed as a practical NYC property-listing review application while also remaining readable enough to use as a learning project.

Possible future improvements include:

- Database-backed persistence
- User accounts and multiple admin roles
- Historical listing-change tracking
- Saved searches
- More advanced property scoring
- Automated deployment
- Server-side shortlist accounts
- Additional approved real-estate data sources

---

## Disclaimer

Listing availability, pricing, property details, geocoding results, and other provider-supplied information can change or be incomplete.

The application should be treated as a listing review and analysis tool rather than an authoritative property, appraisal, legal, financial, or MLS database.
