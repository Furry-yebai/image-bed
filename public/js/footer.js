/* ============================================================
   页脚：版权归属
   固定贴底，不随页面滚动消失；玻璃参数与顶栏镜像，保证同一套语言
   年份取当前年份，跨年自动变化，不需要每年改代码
   ============================================================ */

(function () {
  'use strict';

  var AUTHOR = '夜白';
  var AUTHOR_URL = 'https://blog.yebaiwn.top';

  var slot = document.querySelector('[data-slot="footer"]');
  if (!slot) return;

  var year = new Date().getFullYear();

  slot.innerHTML =
    '<footer class="site-footer" data-glass data-glass-bevel="22" data-glass-scale="40" data-glass-aberration="16" data-glass-tint="0.46" data-glass-frost="1">' +
      '<div class="footer-inner">' +
        '<p class="footer-copy">' +
          '<span class="footer-year">©<span id="footer-year">' + year + '</span></span>' +
          '<a class="footer-author" href="' + AUTHOR_URL + '" target="_blank" rel="noopener noreferrer">' + AUTHOR + '</a>' +
          '<span class="footer-rights">版权所有</span>' +
        '</p>' +
      '</div>' +
    '</footer>';

  /* 让页面底部留出等高的空白，最后一行内容不会被固定页脚盖住 */
  document.body.classList.add('has-footer');
})();
