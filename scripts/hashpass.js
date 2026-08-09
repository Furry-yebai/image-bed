const path = require('path');
const bcrypt = require('bcryptjs');
const prompt = require('readline').createInterface({ input: process.stdin, output: process.stdout });

prompt.question('请输入密码: ', async (password) => {
  const hash = await bcrypt.hash(password, 10);
  console.log('\n密码哈希如下，请粘贴到 config/config.json 的 user.passwordHash 字段:\n');
  console.log(hash);
  console.log('\n(此哈希为 bcrypt 格式，无法逆推明文，请妥善保管)');
  prompt.close();
});
