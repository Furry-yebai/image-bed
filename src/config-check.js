'use strict';

/* 模板里那几行中文只是提示文字，没有替换就用等于把密钥公开了。
   启动时先检查一遍，直接报错退出，比等到登录不上再排查省事。 */

const PLACEHOLDER = /换成|填入|PASTE|hashpass|随机长字符串|请填|示例/i;

function isPlaceholder(value) {
  return typeof value !== 'string' || !value.trim() || PLACEHOLDER.test(value);
}

function checkConfig(config) {
  const problems = [];

  const session = (config && config.session) || {};
  const secret = typeof session.secret === 'string' ? session.secret.trim() : '';
  if (!secret) {
    problems.push({
      field: 'session.secret',
      message: '没有设置会话密钥。',
      hint: '填一串至少 32 位的随机字符，或设置环境变量 IB_SESSION_SECRET。'
    });
  } else if (isPlaceholder(secret)) {
    problems.push({
      field: 'session.secret',
      message: '还是模板里的占位文字，必须换成真正的随机串。',
      hint: '执行 node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64url\'))" 生成后粘贴进去。'
    });
  } else if (secret.length < 32) {
    problems.push({
      field: 'session.secret',
      message: `长度只有 ${secret.length} 位，太短了。`,
      hint: '至少 32 位随机字符；用上面那条命令生成最省事。'
    });
  }

  const user = (config && config.user) || {};
  const hash = typeof user.passwordHash === 'string' ? user.passwordHash.trim() : '';
  if (!hash) {
    problems.push({
      field: 'user.passwordHash',
      message: '没有设置密码哈希。',
      hint: '执行 npm run hashpass 生成后填入。'
    });
  } else if (isPlaceholder(hash) || !/^\$2[aby]\$/.test(hash)) {
    problems.push({
      field: 'user.passwordHash',
      message: '不是有效的 bcrypt 哈希（模板提示文字没替换，或粘贴不完整）。',
      hint: '执行 npm run hashpass，把整行以 $2a$ / $2b$ 开头的字符串粘进去。'
    });
  }

  return problems;
}

/** 打印成人话，返回是否通过 */
function assertConfig(config, log = console) {
  const problems = checkConfig(config);
  if (!problems.length) return true;

  log.error('\n[config] 配置还没填完，无法启动：\n');
  for (const p of problems) {
    log.error(`  · ${p.field}：${p.message}`);
    if (p.hint) log.error(`    ${p.hint}`);
  }
  log.error('\n  配置文件：config/config.json（容器部署时挂在 /app/config/config.json）');
  log.error('  改完保存后重启：docker compose restart  /  systemctl restart image-bed\n');
  return false;
}

module.exports = { checkConfig, assertConfig, isPlaceholder };
