import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { base, client, createUser } from '../helpers/account-api.js'

test('administrator can create, assign, edit, delete and reassign a group in the dashboard', async () => {
  const origin = base.replace(/\/api$/, '')
  await createUser('demo_student', 'Password123', 'student')
  const admin = client(), student = client()
  await admin.login('admin', process.env.ADMIN_PASSWORD)
  await student.login('demo_student')
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
  const errors = []
  async function dashboard(person, width) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    page.setDefaultTimeout(6000)
    page.on('pageerror', error => errors.push(error.message))
    await page.context().addCookies([{ name: 'connect.sid', value: person.cookie.slice('connect.sid='.length), url: origin }])
    await page.goto(origin + '/#/dashboard/groups')
    return page
  }
  try {
    const page = await dashboard(admin, 1366)
    const member = await dashboard(student, 375)
    await expect(member).toHaveURL(/#\/dashboard$/)
    await expect(member.getByRole('menuitem', { name: /权限管理/ })).toHaveCount(0)
    const action = name => page.getByRole('button', { name, exact: true })
    await action('新建用户组').click()
    await page.getByLabel('用户组名称', { exact: true }).fill('考勤专员')
    await page.getByText('导出单次 HTML', { exact: true }).click()
    await action('保存用户组').click()
    const group = page.getByRole('row').filter({ hasText: '考勤专员' }).first()
    await expect(group).toBeVisible()
    async function assign(name) {
      await page.getByRole('row').filter({ hasText: 'demo_student' }).locator('.el-checkbox').click()
      await page.getByRole('combobox', { name: '选择目标组' }).press('Enter')
      await page.getByRole('listbox', { name: '选择目标组' }).getByRole('option', { name, exact: true }).click()
      await action('移动成员（1）').click()
      await action('确认换组').click()
      await expect(page.getByRole('row').filter({ hasText: 'demo_student' })).toContainText(name)
    }
    await assign('考勤专员')
    await member.reload()
    await expect(member.getByRole('menuitem', { name: /考勤记录/ })).toBeVisible()
    await expect(member.getByRole('menuitem', { name: /设置/ })).toHaveCount(0)
    await group.getByText('编辑权限').click()
    await page.getByText('审核头像', { exact: true }).click()
    await action('保存用户组').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await member.getByRole('button', { name: '刷新', exact: true }).click()
    await expect(member.getByRole('menuitem', { name: /申请审核/ })).toBeVisible()
    await group.getByText('删除', { exact: true }).click()
    await action('删除用户组').click()
    await expect(page.getByRole('row').filter({ hasText: 'demo_student' })).toContainText('无国籍人士')
    await member.reload()
    await expect(member.getByText('你尚未加入用户组，请联系管理员分配')).toBeVisible()
    await expect(member.getByRole('menuitem')).toHaveCount(1)
    await page.getByRole('combobox', { name: '按用户组筛选' }).press('Enter')
    await page.getByRole('option', { name: '全部用户' }).click()
    await assign('学生')
    await member.reload()
    await expect(member.getByRole('menuitem', { name: /课程列表/ })).toBeVisible()
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
