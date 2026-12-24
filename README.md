# gsheets-admin

Automatic no-backend low-config Google-Sheets-backed [CRUD](https://en.wikipedia.org/wiki/Create,_read,_update_and_delete) UIs

_Status: In development ([details](#status))_

<em>
<details>
  <summary><h3>AI Policy</h3></summary>

🧑🏻‍💻 The idea, overall architecture, and this readme (except in sections where otherwise noted) are solely human authored. Yes, I like emojis.

🤖 The code will likely contain significant AI contributions, though all will be scrutinized by a human before merging to `main`. The [`mvp` fork](https://github.com/gsheets-admin/mvp) may contain unreviewed AI-generated code.
  
</details>
</em>

## Usage

1. Visit https://gsheets-admin.github.io and click "Choose from Google Drive" to choose the spreadsheet you'd like to administer.

2. Follow the prompts to authorize the frontend-only `gsheets-admin` application to access the spreadsheet.

3. Voilà! You now have a beautiful and customizable [CRUD](https://en.wikipedia.org/wiki/Create,_read,_update_and_delete) UI automatically derived from the rows and columns in your spreadsheet, allowing you to:
    * list and search records;
    * view/edit/delete individual records on a full page form;
    * manage field or field-value notes via the cell notes feature;
    * and collaborate and communicate in per-record or even per-field comment streams;

    all backed by real Google Sheets data that you can view or edit in the native Google Sheets UI too.

## How it works

The entire application runs solely in the browser as a single-page app (SPA). UI state is stored only in the client-side [URI fragment](https://en.wikipedia.org/wiki/URI_fragment), and data are stored only in the spreadsheet itself.

Authorization is restricted to just the spreadsheet you're loading via the [`drive.file` scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth#benefits) (no granting broad access to all your files), and it uses Google's OAuth 2.0 [token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model) to get short-lived page-specific browser-only authorization tokens.

No data is ever retrieved from or sent anywhere except the Google Sheets API. Customization and configuration data are attached to the spreadsheet via Google Sheets' [developer metadata API](https://developers.google.com/workspace/sheets/api/guides/metadata). Persistent row and field identifiers rely on that same metadata API, which automatically ties metadata to invisible-in-Google-Sheets row/cell _identity_, not A1-based "address". This means permalinks to specific records or even specific fields on a record can stay truly _permanent_ even if the row/cell addresses change due to row deletions or reorderings!

If you'd prefer you can easily fork the repository and set up your own Google Cloud project to serve the project at your own Github Pages URL.

## Known limitations

- Google [caps the total Google Sheets developer metadata size](https://developers.google.com/workspace/sheets/api/guides/metadata#metadata-limits) to 30,000 _characters_ per sheet. Record IDs are generated using a single-character metadata key, so this means each _sheet_ (i.e. each tab within the Google Sheet; there can be multiple) can manage up to 30,000 active rows/records at a time.
- Permanent record IDs use the [`project` visibility setting](https://developers.google.com/workspace/sheets/api/guides/metadata#:~:text=Project%20versus%20document%20visible%20metadata), so they're specific to the _Google Cloud_ project. This means that permalinks in a forked deployment will have different record IDs. (Independent deployments are not expected to interfere with each others' metadata though.)

## Status

> _This section is AI-generated._

✅ = implemented · 🚧 = partial · ⬜ = not yet

- ✅ Open a spreadsheet via a `#/<id>/<gid>` URL, or from the landing page: choose one in the Google Picker, or paste its URL
- ✅ Sheets page (`#/<id>`, also via the spreadsheet's breadcrumb): lists the spreadsheet's sheets in tab order
- ✅ OAuth token-model sign-in with the `drive.file` scope, plus a Google Picker step to grant access to the specific spreadsheet
- ✅ Stay signed in across page reloads and tabs (the access token is kept in `localStorage` until it expires)
- ✅ Switch between sheets (tabs) of a spreadsheet
- ✅ Recent spreadsheets on the landing page when signed in (the `drive.file` scope means Drive lists only files picked for this app)
- ✅ List records (row 1 = field names; every non-empty row below = a record)
- ✅ Client-side search across all fields, kept in the URL (`?q=…`), with a record count
- ✅ Record and sheet IDs shown as `#<id>` links to their pages, and row/sheet positions as plain numbers (in a Sheets-style first column in lists); each shown as an icon link (gsheets-admin's for pages here, Google Sheets' — opening in a new tab — for rows, sheets and spreadsheets)
- ✅ View a record on its own page (`#/<id>/<gid>/<recordId>`), with breadcrumbs and View / Edit tabs
- ⬜ Edit a record on a full-page form. The Edit tab is disabled: an earlier version was removed pending a redesign (see git history)
- ✅ Record name: choose which field names each record (default: its ID). Saved in the sheet as sheet-level developer metadata (`settings`, JSON), pointing at the field's column ID
- ✅ Links shown in lists and on record pages (opening in a new tab; in lists, the rest of the cell still opens the record), including links on only part of a cell's text
- ✅ Smart chips ("pills" linking to Google Drive files, people, etc.) shown as links
- ✅ Create records (`…/new`; appended to the sheet), including "Create and add another"
- ⬜ Delete records (removed for now, pending a redesign; see git history)
- ✅ Permanent record permalinks via row-level developer metadata
- ⬜ Automatic token refresh: access tokens expire after ~1 hour, but once the user has consented, a new one can be requested without a consent prompt as part of a user action (e.g. before the API calls a click triggers). Currently an expired token sends you back to the "Sign in with Google" screen.
- ⬜ Tab-style sheet switcher, like Google Sheets' own tabs (currently a dropdown in the header)
  - ⬜ Refactor: load the spreadsheet's metadata only once, separately from each sheet's records, and decide whether data is already loaded by comparing it with the URL (replacing `loadedSheetKey`)
  - ⬜ Fetch each sheet's order, hidden status and type, and skip chart-only sheets (which currently fail to load)
- 🚧 Permanent per-field identifiers/permalinks (column-level developer metadata, key `c`): assigned only to fields a setting refers to (currently just the title field); no field permalinks yet
- ⬜ Field types/widgets derived from data validation & number formats (dropdowns, checkboxes, dates, …)
- ⬜ Multi-line text fields: the new record form uses single-line inputs, which drop line breaks. Use a `<textarea>` for those.
- ⬜ Customization & configuration stored in spreadsheet-level developer metadata (e.g. which columns show in the list, labels)
- ⬜ Read-only mode for spreadsheets the user can view but not edit (row IDs are currently assigned on load, which needs edit access)
- ✅ Polls Drive's cheap file `version` every 10s (while the tab is visible) and, if the spreadsheet changed elsewhere, shows a small "Refresh" prompt in the page header rather than reloading on its own; the app's own writes don't trigger it
- ⬜ Conflict detection when a row changed in Sheets since it was loaded
- ⬜ Warn before leaving an edit form with unsaved changes
- ⬜ "Last edited" time on the record view page. Sheets' per-cell edit history has no public API (Drive revisions and Drive Activity are file-level only), so record the time when this app saves a record, in the row's developer metadata, and label it as "last edited in gsheets-admin", since edits made directly in Sheets won't update it. Full coverage would need an Apps Script `onEdit` trigger installed in each spreadsheet.
- ⬜ Sorting, pagination / large-sheet performance
- ⬜ Cell notes (field / field-value notes)
- ⬜ Per-record and per-field comment streams

## Development & deployment

> _This section is AI-generated._

The app is plain static files with no build step ([Alpine.js](https://alpinejs.dev) for interactivity and [Pico CSS](https://picocss.com) for components/styling, both loaded from a CDN). The only generated file is `config.js`, which holds the Google Cloud project settings and is not committed.

### Google Cloud setup

1. In a Google Cloud project, enable the **Google Sheets API**, **Google Picker API** and **Google Drive API** (used only to list the spreadsheets you've opened in the app).
2. Configure the OAuth consent screen and add the `https://www.googleapis.com/auth/drive.file` scope.
3. Create an **OAuth client ID** (type "Web application") whose authorized JavaScript origins include where you serve the app (e.g. `http://localhost:8000` and `https://gsheets-admin.github.io`).
4. Create an **API key** and restrict it to the **Google Picker API** only. Don't restrict its websites (HTTP referrers): with the right origins listed, a website-restricted key worked in Chrome but the Picker rejected it in Safari ("The API developer key is invalid"), for reasons not yet understood. The key is public in the page anyway; the OAuth client's authorized JavaScript origins are what limit which sites can sign users in.

None of these values are secrets (they're visible to anyone who loads the page), but they're specific to one deployment, so they stay out of the repo.

### Deploying to GitHub Pages

The [`ci.yml`](.github/workflows/ci.yml) workflow runs the tests on every push, and if they pass on `main`, deploys to GitHub Pages, generating `config.js` from repository variables.

1. In the repo's **Settings → Pages**, set **Source** to **GitHub Actions**.
2. In **Settings → Secrets and variables → Actions → Variables**, add these repository variables:
   - `GOOGLE_APP_ID`: the Cloud project **number**
   - `GOOGLE_CLIENT_ID`: the OAuth client ID
   - `GOOGLE_PICKER_API_KEY`: the API key
3. Push to `main`, or run the workflow manually from the **Actions** tab.

### Local development

1. In Google Cloud, add your local origin (e.g. `http://localhost:8000`) to the OAuth client's **authorized JavaScript origins**.
2. Copy [`config.template.js`](config.template.js) to `config.js` (gitignored) and fill in the values above.
3. Serve the repo root with any static file server, e.g. `python3 -m http.server 8000`.

### Testing

The tests are [Playwright](https://playwright.dev) browser tests of the real app, with Google faked out at the network level, so they need no Google account or authorization:

- The app's files are served straight from disk (no web server), with a fake `config.js`.
- Google's sign-in and Picker libraries are replaced by stubs that grant a token / "pick" the file immediately.
- The Sheets API is replaced by an in-memory fake spreadsheet ([`test/fakes/sheets-api.js`](test/fakes/sheets-api.js)) that tests can seed and inspect.

The fake encodes *our understanding* of the Sheets API, so passing tests don't prove the app works against the real API; that still needs manual testing.

```sh
cd test
npm install
npx playwright install chromium
npm test
```

Everything for testing, including `package.json`, lives in [`test/`](test/): the app itself has no build step or npm dependencies. Tests also run in CI on every push, and a failure blocks deployment ([`ci.yml`](.github/workflows/ci.yml)).
