import { LitElement } from 'lit';

/**
 * Base class of the app's components: they render into the light DOM, so the page's CSS (Pico and
 * style.css) applies, and are blocks, since custom elements are inline by default.
 */
export class LightElement extends LitElement {
  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    this.style.display = 'block';
  }
}
