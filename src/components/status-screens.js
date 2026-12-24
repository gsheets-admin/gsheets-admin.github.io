import { html } from 'lit';

// The screens shown instead of a page: stateless templates, given the handlers they need.

export const needsConfig = () => html`
  <article>
    <header><strong>Not configured</strong></header>
    This deployment has no Google Cloud project settings (<code>config.js</code>) yet; see the README.
  </article>
`;

export const needsSignIn = ({ onSignIn }) => html`
  <article>
    <header><strong>Authorization needed</strong></header>
    <p>Sign in with Google to let this page access the spreadsheet. You'll stay signed in on this browser for about an hour.</p>
    <button @click=${onSignIn}>Sign in with Google</button>
  </article>
`;

export const needsFileAccess = ({ onSelect }) => html`
  <article>
    <header><strong>Grant access to this spreadsheet</strong></header>
    <p>
      This app can only open spreadsheets you explicitly select for it. Choose the spreadsheet in the next dialog to
      continue. (If it doesn't appear, check that your Google account can open it.)
    </p>
    <button @click=${onSelect}>Select spreadsheet</button>
  </article>
`;

export const loading = () => html`<article aria-busy="true">Loading…</article>`;

export const failed = ({ message }) => html`
  <article class="error">
    <header><strong>Something went wrong</strong></header>
    <p>${message}</p>
    <button class="secondary" @click=${() => location.reload()}>Reload</button>
  </article>
`;
