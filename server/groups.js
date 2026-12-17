import { Router } from 'express'
import db from './db/db.js'
import { authenticate, roles, id, string, fail, audit, now } from './http.js'
import { catalog, groups, prerequisites, withDependencies } from './permissions.js'
import { removeProfile } from './faces.js'
import { archiveTeachingClass } from './classroom-lifecycle.js'
import { revokeUserSessions } from './session-policy.js'
import { reservePersonnelNumber } from './db/personnel-numbers.js'

export const groupRouter = Router()
groupRouter.use(['/groups', '/permissions', '/users/group'], authenticate, roles('admin'))

async function lockGroups(req) {
  // All membership and group mutations use the same lock order, including last-admin checks.
  const rows = await db.all('SELECT * FROM user_groups ORDER BY id' + db.lock)
  const actor = await db.get('SELECT role,status FROM users WHERE id=?' + db.lock, [req.user.id])
  if (actor?.role !== 'admin' || actor.status !== 'active') fail(403, '需要管理员权限')
  return rows
}

function findGroup(rows, groupId, editable = false) {
  const group = rows.find(row => row.id === groupId)
  if (!group) fail(404, '用户组不存在')
  if (editable && group.builtin) fail(403, '内置用户组禁止修改或删除')
  return group
}

function groupDetails(body) {
  const name = string(body.name, '用户组名称', 50)
  if (['无国籍人士', '未分组'].includes(name)) fail(400, '该名称保留给未分组用户')
  const description = body.description ? string(body.description, '描述', 200) : ''
  return [name, description]
}

function validatePermissions(input) {
  if (!Array.isArray(input) || input.some(code => typeof code !== 'string' || !Object.hasOwn(catalog, code))) {
    fail(400, '包含无效权限')
  }
  return withDependencies(input)
}

async function savePermissions(groupId, permissions) {
  await db.run('DELETE FROM group_permissions WHERE group_id=?', [groupId])
  for (const code of permissions) {
    await db.run('INSERT INTO group_permissions(group_id,code) VALUES (?,?)', [groupId, code])
  }
}

groupRouter.get('/permissions', (_req, res) => {
  res.json({ items: Object.entries(catalog).map(([code, name]) => ({ code, name, requires: prerequisites[code] || [] })) })
})

groupRouter.get('/groups', async (_req, res) => {
  const rows = await db.all(`SELECT g.*, (SELECT COUNT(*) FROM users u
    WHERE u.group_id=g.id AND u.status<>'deleted') AS member_count FROM user_groups g ORDER BY g.id`)
  const permissions = await db.all('SELECT * FROM group_permissions ORDER BY code')
  res.json({ items: rows.map(row => ({
    ...row, builtin: Boolean(row.builtin), member_count: Number(row.member_count),
    permissions: permissions.filter(p => p.group_id === row.id).map(p => p.code),
  })) })
})

groupRouter.get('/groups/:id/members', async (req, res) => {
  const groupId = id(req.params.id)
  if (!await db.get('SELECT id FROM user_groups WHERE id=?', [groupId])) fail(404, '用户组不存在')
  res.json({ items: await db.all("SELECT id,username,name,status FROM users WHERE group_id=? AND status<>'deleted' ORDER BY id", [groupId]) })
})

groupRouter.post('/groups', async (req, res) => {
  const values = groupDetails(req.body)
  const permissions = validatePermissions(req.body.permissions ?? [])
  const groupId = await db.transaction(async () => {
    await lockGroups(req)
    const { insertId } = await db.run('INSERT INTO user_groups(name,description) VALUES (?,?)', values)
    await savePermissions(insertId, permissions)
    await audit(req, 'group.create', 'user_groups', insertId)
    return insertId
  })
  res.status(201).json({ id: groupId })
})

async function editGroup(req, res) {
  const groupId = id(req.params.id)
  await db.transaction(async () => {
    const group = findGroup(await lockGroups(req), groupId, true)
    if (req.method === 'PATCH') {
      const values = groupDetails({ ...group, ...req.body })
      await db.run('UPDATE user_groups SET name=?,description=? WHERE id=?', [...values, groupId])
    }
    if (req.method === 'PUT' || req.body.permissions !== undefined) {
      const codes = validatePermissions(req.body.permissions)
      await savePermissions(groupId, codes)
      const users = await db.all("SELECT * FROM users WHERE group_id=? AND status<>'deleted' ORDER BY id" + db.lock, [groupId])
      for (const user of users) {
        await provisionProfile(user, groupId, codes)
        if (!codes.includes('personal.checkin')) await revokeUserSessions(user.id, 'android')
      }
    }
    await audit(req, 'group.update', 'user_groups', groupId)
  })
  res.json({ success: true })
}
groupRouter.patch('/groups/:id', editGroup)
groupRouter.put('/groups/:id/permissions', editGroup)

// A new group starts with a fresh profile. Reserve fresh numbers in the shared
// registry so that historical student and employee identifiers cannot collide.
async function provisionProfile(user, groupId, codes) {
  const student = groupId === groups.student || codes.includes('personal.records') || codes.includes('personal.avatar')
  const teacher = groupId === groups.teacher || codes.includes('courses.create')
  for (const [field, needed, prefix] of [['student_no', student, 'S'], ['teacher_no', teacher, 'T']]) {
    if (!needed || user[field]) continue
    const number = `${prefix}-${user.id}-${Date.now()}`
    await reservePersonnelNumber(db, number)
    await db.run(`UPDATE users SET ${field}=? WHERE id=?`, [number, user.id])
  }
}

async function moveUser(req, user, groupId, permissions) {
  if (user.group_id === groupId) return
  if (user.status === 'pending') fail(409, '请先处理教师注册申请')
  if (user.id === req.user.id) fail(409, '不能更改自己的管理员组归属')
  if (await db.get("SELECT id FROM change_requests WHERE user_id=? AND kind='password_reset' AND status='pending'", [user.id])) {
    fail(409, '请先处理该用户的密码重置申请')
  }
  await db.run("UPDATE enrollments SET status='withdrawn',revision=revision+1 WHERE student_id=? AND status='active'", [user.id])
  const owned = await db.all("SELECT id FROM teaching_classes WHERE teacher_id=? AND status='active'" + db.lock, [user.id])
  for (const classroom of owned) await archiveTeachingClass(classroom.id)
  await db.run('UPDATE teaching_classes SET detached=1 WHERE teacher_id=?', [user.id])
  await db.run('UPDATE attendance_records SET old_number=? WHERE student_id=? AND old_number IS NULL', [user.student_no, user.id])
  const changedAt = now()
  await db.run(`UPDATE change_requests SET status='rejected',review_note='用户已换组',reviewer_id=?,reviewed_at=?
    WHERE user_id=? AND status='pending'`, [req.user.id, changedAt, user.id])
  await db.run('UPDATE notifications SET closed_at=? WHERE user_id=? AND closed_at IS NULL', [changedAt, user.id])
  const faces = await db.run("UPDATE face_profiles SET status='pending_delete' WHERE student_id=? AND status<>'deleted'", [user.id])
  if (faces.affectedRows) (req.pendingFaces ??= []).push(user.id)
  await db.run('DELETE FROM avatar_images WHERE user_id=?', [user.id])
  await db.run(`UPDATE users SET group_id=?,group_since=?,
    previous_record_id=(SELECT COALESCE(MAX(id),0) FROM attendance_records),student_no=NULL,teacher_no=NULL,class_name='',avatar=NULL
    WHERE id=?`, [groupId, changedAt, user.id])
  await provisionProfile({ id: user.id }, groupId, permissions)
  await revokeUserSessions(user.id, groupId === groups.admin ? null : 'android')
  await audit(req, 'group.move', 'users', user.id)
}

// External deletion happens only after the membership transaction commits.
async function finishMove(req, res) {
  let deletionPending = false
  for (const studentId of req.pendingFaces || []) {
    if (await removeProfile(req, studentId, true)) deletionPending = true
  }
  res.json({ success: true, deletionPending })
}

groupRouter.patch('/users/group', async (req, res) => {
  const input = req.body.user_ids
  if (!Array.isArray(input) || !input.length || input.length > 500) fail(400, '请选择 1–500 个账号')
  const ids = [...new Set(input.map(id))].sort((a, b) => a - b)
  const groupId = req.body.group_id === null ? null : id(req.body.group_id)
  await db.transaction(async () => {
    const rows = await lockGroups(req)
    if (groupId !== null) findGroup(rows, groupId)
    const permissions = await db.all('SELECT code FROM group_permissions WHERE group_id=?', [groupId])
    const users = await db.all(`SELECT * FROM users WHERE status<>'deleted' AND id IN (${ids.map(() => '?')})
      ORDER BY id` + db.lock, ids)
    if (users.length !== ids.length) fail(409, '所选账号已发生变化，请刷新')
    for (const user of users) await moveUser(req, user, groupId, permissions.map(p => p.code))
  })
  await finishMove(req, res)
})

groupRouter.delete('/groups/:id', async (req, res) => {
  const groupId = id(req.params.id)
  await db.transaction(async () => {
    findGroup(await lockGroups(req), groupId, true)
    const members = await db.all('SELECT * FROM users WHERE group_id=? ORDER BY id' + db.lock, [groupId])
    for (const user of members) {
      if (user.status !== 'deleted') await moveUser(req, user, null, [])
    }
    await db.run('UPDATE users SET group_id=NULL WHERE group_id=?', [groupId])
    await db.run('DELETE FROM user_groups WHERE id=?', [groupId])
    await audit(req, 'group.delete', 'user_groups', groupId)
  })
  await finishMove(req, res)
})
