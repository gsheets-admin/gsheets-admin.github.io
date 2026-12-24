// Google Identity Services (OAuth token model): loading Google's client libraries and signing in.
import { config } from './config.js';
import { setToken } from './token.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';

let tokenClient;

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
