// The access token lasts about an hour. Keep it in localStorage so reloading the page, closing the tab
// or opening another tab doesn't sign the user out before then.
const TOKEN_KEY = 'gsheets-admin:token';

let token = JSON.parse(localStorage.getItem(TOKEN_KEY)); // { value, expiresAt } or null

export function setToken(newToken) {
  token = newToken;
  if (token) localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
  else localStorage.removeItem(TOKEN_KEY);
}

export const clearToken = () => setToken(null);
export const hasToken = () => token !== null && Date.now() < token.expiresAt;
export const accessToken = () => token.value;
