(function () {
  function toast(message, type) {
    let wrap = document.querySelector('.toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' error' : '');
    el.setAttribute('data-glass', '');
    el.setAttribute('data-glass-scale', '18');
    el.setAttribute('data-glass-aberration', '9');
    el.setAttribute('data-glass-bevel', '26');
    el.setAttribute('data-glass-frost', '3');
    el.setAttribute('data-glass-tint', '0.6');
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      setTimeout(() => el.remove(), 250);
    }, 2600);
  }
  window.Toast = { show: toast, error: (m) => toast(m, 'error') };
})();
