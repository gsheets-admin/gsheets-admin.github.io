// Google Cloud project settings. For local development, copy this file to `config.js` (gitignored)
// and fill it in. Deployments generate `config.js` from repository variables instead; see
// .github/workflows/ci.yml and the README.
//
// None of these are secrets: they're visible to anyone who loads the page, and are restricted by
// authorized origins / HTTP referrers in the Google Cloud console.
export default {
  // OAuth 2.0 Client ID (type "Web application")
  GOOGLE_CLIENT_ID: 'EXAMPLE.apps.googleusercontent.com',
  // API key (used only by the Google Picker)
  GOOGLE_PICKER_API_KEY: 'EXAMPLE',
  // Cloud project *number* (required by the Picker to grant `drive.file` access to a file)
  GOOGLE_APP_ID: 'EXAMPLE',
};
