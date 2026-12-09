(function () {
  let overlay = null;
  let lastFocus = null;

  function ensure() {
    if (overlay && overlay.isConnected) return overlay;
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.setAttribute('hidden', '');
    overlay.innerHTML = `
      <div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="modal-title" data-glass data-glass-bevel="48" data-glass-scale="26" data-glass-aberration="12" data-glass-tint="0.55" data-glass-frost="3">
        <h3 class="modal-title" id="modal-title"></h3>
        <p class="modal-text" id="modal-text"></p>
        <div class="modal-actions">
          <button class="btn btn-ghost" data-act="cancel">取消</button>
          <button class="btn btn-danger" data-act="ok">删除</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.querySelector('[data-act="cancel"]').addEventListener('click', () => hide());
    overlay.querySelector('[data-act="ok"]').addEventListener('click', () => {
      hide();
      if (overlay._resolve) overlay._resolve(true);
    });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) hide();
    });
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') hide();
    });
    return overlay;
  }

  function hide() {
    if (!overlay) return;
    overlay.classList.add('closing');
    document.body.style.overflow = '';
    setTimeout(() => {
      if (!overlay) return;
      overlay.setAttribute('hidden', '');
      overlay.classList.remove('closing');
      if (lastFocus) lastFocus.focus();
    }, 160);
  }

  function confirm(opts) {
    const o = ensure();
    o.classList.remove('closing');
    o.querySelector('#modal-title').textContent = opts.title || '确认操作';
    o.querySelector('#modal-text').textContent = opts.message || '';
    o.querySelector('[data-act="ok"]').textContent = opts.okLabel || '删除';
    lastFocus = document.activeElement;
    o.removeAttribute('hidden');
    document.body.style.overflow = 'hidden';
    const okBtn = o.querySelector('[data-act="ok"]');
    okBtn.focus();
    return new Promise((resolve) => {
      o._resolve = resolve;
    });
  }

  window.Modal = { confirm };
})();
