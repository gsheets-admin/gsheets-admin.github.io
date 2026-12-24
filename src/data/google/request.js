// Authenticated `fetch` calls to Google APIs.
import { accessToken, clearToken, hasToken } from './token.js';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Authenticated JSON request. Throws `ApiError` for non-2xx responses. */
export async function request(method, url, body) {
  if (!hasToken()) throw new ApiError(401, 'Not authorized');
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken()}`,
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
