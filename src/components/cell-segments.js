import { html, nothing } from 'lit';
import { cellLinkHref } from '../lib/links.js';

/**
 * A cell's text as spans, those with a link (that `cellLinkHref` allows) as links opening in a new tab.
 * No whitespace between elements: values keep theirs (white-space: pre-wrap).
 */
export const cellSegments = (cell, spreadsheetId, { tabbable = true } = {}) =>
  cell.segments.map((s) => {
    const href = cellLinkHref(s.link, spreadsheetId);
    return html`<span>${href
      ? html`<a href=${href} target="_blank" rel="noopener" tabindex=${tabbable ? nothing : '-1'}>${s.text}</a>`
      : html`<span>${s.text}</span>`}</span>`;
  });
