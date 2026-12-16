# gsheets-admin

Automatic no-backend low-config Google-Sheets-backed [CRUD](https://en.wikipedia.org/wiki/Create,_read,_update_and_delete) UIs

<em>
<details>
  <summary><h3>AI Policy</h3></summary>

🧑🏻‍💻 The idea, overall architecture, and this readme (except in sections where otherwise noted) are solely human authored. Yes, I like emojis.

🤖 The code will likely contain significant AI contributions, though all will be scrutinized by a human before merging to `main`. The [`mvp` fork](https://github.com/gsheets-admin/mvp) may contain unreviewed AI-generated code.
  
</details>
</em>

_Status: In development_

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
