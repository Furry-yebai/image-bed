(function () {
  let cached = null;

  async function check() {
    if (cached) return cached;
    cached = API.request('/api/auth/me')
      .then((me) => ({ authed: !!me.authed }))
      .catch(() => ({ authed: false }));
    return cached;
  }

  function clear() {
    cached = null;
  }

  window.AuthState = { check, clear };
})();
