/* 静态页面（404）也渲染统一顶栏 */
(function () {
  function boot() {
    if (window.Header) window.Header.render('none');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
