import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { base, client, createUser } from '../helpers/account-api.js'

test('administrator manages independent memberships from the account list', async t => {
  await createUser('group_student', 'Password123', 'student')
  const admin = client()
  await admin.login('admin', process.env.ADMIN_PASSWORD)
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  const origin = base.replace(/\/api$/, '')
  await page.context().addCookies([{ name: 'connect.sid', value: admin.cookie.slice('connect.sid='.length), url: origin }])
  await page.goto(origin + '/#/dashboard/users')
  const account = page.getByRole('row', { name: /group_student.*附加组/ })
  const open = () => account.getByRole('button', { name: '附加组' }).click()
  const dialog = page.getByRole('dialog', { name: '管理附加组' })
  const row = name => dialog.getByRole('row').filter({ hasText: name })
  await open()
  for (const name of ['一组', '二组']) {
    await dialog.getByLabel('附加组名称').fill(name)
    await dialog.getByRole('button', { name: '新建附加组' }).click()
    await row(name).getByText('加入该组').click()
    await expect(row(name)).toContainText('退出该组')
  }
  await row('一组').getByText('退出该组').click()
  await expect(row('一组')).toContainText('加入该组')
  await page.reload()
  await open()
  await expect(row('一组')).toContainText('加入该组')
  await expect(row('二组')).toContainText('退出该组')
  await row('一组').getByText('删除整个组').click()
  await page.getByRole('dialog', { name: '删除附加组' }).getByText('删除整个组').click()
  await expect(row('一组')).toHaveCount(0)
  await expect(row('二组')).toContainText('退出该组')
  await expect(account).toContainText('学生')
})
