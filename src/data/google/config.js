// `config.js` is generated at deploy time (or copied from config.template.js for local development),
// so it may be missing; the app then shows a "not configured" message instead of failing to load.
export const config = await import('../../../config.js').then((m) => m.default, () => null);

export const isConfigured = () => config !== null && !Object.values(config).some((v) => !v || v.includes('EXAMPLE'));
