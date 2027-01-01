// 本地签收与 CI 必须执行身份库和业务库回归。单独运行 vitest 仍可选择无数据库测试。
for (const key of ['EVOWORK_TEST_PG', 'EVOWORK_TEST_BUSINESS_PG']) {
  if (!process.env[key]?.trim())
    throw Error('缺少 ' + key + '，请配置隔离 PostgreSQL。禁止在正式库执行回归。');
}
