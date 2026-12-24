// Thin wrapper around Google Identity Services (OAuth token model), the Google Picker, and
// authenticated `fetch` calls to Google APIs.

// `config.js` is generated at deploy time (or copied from config.template.js for local development),
// so it may be missing; the app then shows a "not configured" message instead of failing to load.
const config = await import('../../config.js').then((m) => m.default, () => null);

const SCOPE = 'https://www.googleapis.com/auth/drive.file';

// The access token lasts about an hour. Keep it in localStorage so reloading the page, closing the tab
// or opening another tab doesn't sign the user out before then.
const TOKEN_KEY = 'gsheets-admin:token';

let tokenClient;
let token = JSON.parse(localStorage.getItem(TOKEN_KEY)); // { value, expiresAt } or null

function setToken(newToken) {
  token = newToken;
  if (token) localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
  else localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const isConfigured = () => config !== null && !Object.values(config).some((v) => !v || v.includes('EXAMPLE'));

/**
 * Finish loading Google's client libraries (loaded by <script> tags in index.html). Must complete
 * before `authorize()` or `pickFile()` is called.
 */
export async function init() {
  if (!window.google?.accounts || !window.gapi) {
    throw new Error("Google's sign-in libraries didn't load. A browser extension or privacy setting may be blocking them.");
  }
  await new Promise((resolve) => window.gapi.load('picker', resolve));
}

export const hasToken = () => token !== null && Date.now() < token.expiresAt;
export const clearToken = () => setToken(null);

/**
 * Request an access token via a Google popup. Call this directly from a click handler, without
 * awaiting anything first, or browsers may block the popup.
 */
export function authorize() {
  return new Promise((resolve, reject) => {
    tokenClient ??= window.google.accounts.oauth2.initTokenClient({ client_id: config.GOOGLE_CLIENT_ID, scope: SCOPE });
    tokenClient.callback = (resp) => {
      if (resp.error) return reject(new Error(resp.error_description || resp.error));
      setToken({ value: resp.access_token, expiresAt: Date.now() + (resp.expires_in - 60) * 1000 });
      resolve();
    };
    tokenClient.error_callback = (err) => reject(new Error(err.message || err.type));
    tokenClient.requestAccessToken({ prompt: '' });
  });
}

/**
 * With the `drive.file` scope the app can only open files the user has explicitly picked for it,
 * so show the Picker preselected to the given file. Resolves true if the user picked it.
 */
export async function pickFile(fileId) {
  const docs = await showSpreadsheetPicker((view) => view.setFileIds(fileId));
  return docs.some((d) => d.id === fileId);
}

/** Let the user choose any of their spreadsheets in the Picker. Resolves its ID, or null if cancelled. */
export async function chooseSpreadsheet() {
  const docs = await showSpreadsheetPicker((view) => view);
  return docs[0]?.id ?? null;
}

/** Show the Picker for spreadsheets, with `customizeView` adjusting its view. Resolves the picked docs ([] if cancelled). */
function showSpreadsheetPicker(customizeView) {
  const { picker } = window.google;
  return new Promise((resolve) => {
    const view = customizeView(new picker.DocsView(picker.ViewId.SPREADSHEETS).setMode(picker.DocsViewMode.LIST));
    new picker.PickerBuilder()
      .setAppId(config.GOOGLE_APP_ID)
      .setDeveloperKey(config.GOOGLE_PICKER_API_KEY)
      .setOAuthToken(token.value)
      .addView(view)
      .setCallback((data) => {
        if (data.action === picker.Action.PICKED) resolve(data.docs);
        if (data.action === picker.Action.CANCEL) resolve([]);
      })
      .build()
      .setVisible(true);
  });
}

/** Authenticated JSON request. Throws `ApiError` for non-2xx responses. */
export async function request(method, url, body) {
  if (!hasToken()) throw new ApiError(401, 'Not authorized');
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token.value}`,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    if (res.status === 401) clearToken();
    throw new ApiError(res.status, err.error?.message ?? res.statusText);
  }
  return res.json();
}
