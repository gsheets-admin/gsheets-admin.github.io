// index.html is assembled from partials: each `<div data-include="name"></div>` is replaced with the
// contents of `name.html` in this directory (partials may include others, even inside a `<template>`).
// Alpine only sees the page once this is done, so the partials can use its directives like the rest.

const viewUrl = (name) => new URL(`${name}.html`, import.meta.url);

async function fetchView(name) {
  const response = await fetch(viewUrl(name));
  if (!response.ok) throw new Error(`Couldn't load view "${name}" (${response.status})`);
  return response.text();
}

/** Placeholders under `root`, including inside `<template>`s, whose content isn't part of the page's DOM. */
function findPlaceholders(root) {
  return [...root.querySelectorAll('[data-include], template')].flatMap((el) =>
    el instanceof HTMLTemplateElement ? findPlaceholders(el.content) : [el],
  );
}

export async function includeViews(root = document) {
  for (let placeholders = findPlaceholders(root); placeholders.length; placeholders = findPlaceholders(root)) {
    const html = await Promise.all(placeholders.map((el) => fetchView(el.dataset.include)));
    placeholders.forEach((el, i) => el.replaceWith(document.createRange().createContextualFragment(html[i])));
  }
}
