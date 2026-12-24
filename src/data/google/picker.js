// The Google Picker, for choosing spreadsheets.
import { config } from './config.js';
import { accessToken } from './token.js';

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
      .setOAuthToken(accessToken())
      .addView(view)
      .setCallback((data) => {
        if (data.action === picker.Action.PICKED) resolve(data.docs);
        if (data.action === picker.Action.CANCEL) resolve([]);
      })
      .build()
      .setVisible(true);
  });
}
