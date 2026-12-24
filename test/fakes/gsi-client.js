// Stand-in for https://accounts.google.com/gsi/client: the token client grants a token immediately,
// with no popup. `window.fakeTokenRequested()` is exposed by test/fixtures.js.
window.google ??= {};
window.google.accounts = {
  oauth2: {
    initTokenClient(config) {
      return {
        callback: config.callback,
        async requestAccessToken() {
          const token = await window.fakeTokenRequested();
          this.callback({ access_token: token, expires_in: 3600 });
        },
      };
    },
  },
};
