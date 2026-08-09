(function () {
  function init() {
    Header.render();
    const form = document.getElementById('login-form');
    const errBox = document.getElementById('form-error');
    const btn = document.getElementById('submit-btn');

    const showError = (msg) => {
      errBox.textContent = msg;
      errBox.classList.add('show');
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;
      if (!username || !password) {
        showError('请输入用户名和密码');
        return;
      }
      errBox.classList.remove('show');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner-sm"></span> 登录中…';
      try {
        await API.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
        Toast.show('登录成功');
        location.href = '/upload.html';
      } catch (err) {
        showError(err.message);
        btn.disabled = false;
        btn.innerHTML = '登 录';
      }
    });

    const params = new URLSearchParams(location.search);
    if (params.get('next')) {
      form.action = params.get('next');
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
