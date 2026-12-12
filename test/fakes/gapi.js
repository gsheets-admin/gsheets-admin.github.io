// Stand-in for https://apis.google.com/js/api.js, providing just the Picker. Instead of showing a
// dialog, the picker asks the test's fake Sheets API (via `window.fakePicker()`, exposed by
// test/fixtures.js) which files the user "picks".
window.google ??= {};
window.gapi = {
  load(name, callback) {
    if (name !== 'picker') throw new Error(`Fake gapi can't load ${name}`);
    window.google.picker = {
      ViewId: { SPREADSHEETS: 'spreadsheets' },
      DocsViewMode: { LIST: 'list' },
      Action: { PICKED: 'picked', CANCEL: 'cancel' },
      DocsView: class {
        setFileIds(fileIds) {
          this.fileIds = fileIds;
          return this;
        }
        setMode() {
          return this;
        }
      },
      PickerBuilder: class {
        setAppId() {
          return this;
        }
        setDeveloperKey() {
          return this;
        }
        setOAuthToken() {
          return this;
        }
        addView(view) {
          this.view = view;
          return this;
        }
        setCallback(callback) {
          this.callback = callback;
          return this;
        }
        build() {
          return { setVisible: async () => this.callback(await window.fakePicker(this.view.fileIds)) };
        }
      },
    };
    callback();
  },
};
