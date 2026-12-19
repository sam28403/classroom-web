import { Router } from 'express'
import db from './db/db.js'
import { hasNumberConflict, reservePersonnelNumber } from './db/personnel-numbers.js'
import { revokeUserSessions } from './auth.js'
import { authenticate, roles, id, string, fail, audit, now } from './http.js'
import { notifyClass } from './requests.js'
import { archiveTeachingClass } from './classroom-lifecycle.js'

export const users = Router()
users.use(['/students', '/teachers', '/users', '/groups'], authenticate, roles('admin'))

users.get('/groups', async (req, res) => {
  const userId = req.query.user_id === undefined ? null : id(req.query.user_id)
  const items = await db.all(`SELECT g.id,g.name,COUNT(m.user_id) AS member_count,
    MAX(CASE WHEN m.user_id=? THEN 1 ELSE 0 END) AS joined
    FROM additional_groups g LEFT JOIN group_members m ON m.group_id=g.id
    GROUP BY g.id,g.name ORDER BY g.id`, [userId])
  res.json({ items: items.map(group => ({ ...group, joined: Boolean(group.joined) })) })
})

users.post('/groups', async (req, res) => {
  const name = string(req.body.name, '附加组名称', 50)
  if (Object.keys(req.body).some(key => key !== 'name')) fail(400, '创建附加组仅支持名称')
  const groupId = await db.transaction(async () => {
    const { insertId } = await db.run('INSERT INTO additional_groups(name) VALUES (?)', [name])
    await audit(req, 'group.create', 'additional_groups', insertId)
    return insertId
  })
  res.status(201).json({ id: groupId })
})

users.delete('/groups/:id', async (req, res) => {
  const groupId = id(req.params.id)
  await db.transaction(async () => {
    const result = await db.run('DELETE FROM additional_groups WHERE id=?', [groupId])
    if (!result.affectedRows) fail(404, '附加组不存在')
    await audit(req, 'group.delete', 'additional_groups', groupId)
  })
  res.json({ success: true })
})

async function changeMembership(req, res) {
  const groupId = id(req.params.id)
  const userId = id(req.params.userId)
  const adding = req.method === 'PUT'
  await db.transaction(async () => {
    const group = await db.get('SELECT id FROM additional_groups WHERE id=?' + db.lock, [groupId])
    if (!group) fail(404, '附加组不存在')
    const user = await db.get("SELECT id FROM users WHERE id=? AND status<>'deleted'" + db.lock, [userId])
    if (!user) fail(404, '账号不存在')
    const params = [groupId, userId]
    const member = await db.get('SELECT 1 FROM group_members WHERE group_id=? AND user_id=?', params)
    if (Boolean(member) === adding) return
    if (adding) await db.run('INSERT INTO group_members(group_id,user_id) VALUES (?,?)', params)
    else await db.run('DELETE FROM group_members WHERE group_id=? AND user_id=?', params)
    await audit(req, adding ? 'group.add' : 'group.remove', 'group_members', `${groupId}:${userId}`)
  })
  res.json({ success: true })
}
users.put('/groups/:id/members/:userId', changeMembership)
users.delete('/groups/:id/members/:userId', changeMembership)

for (const table of ['students', 'teachers']) {
  const field = table === 'students' ? 'student_no' : 'teacher_no'
  const otherTable = table === 'students' ? 'teachers' : 'students'
  const otherField = table === 'students' ? 'teacher_no' : 'student_no'

  users.get(`/${table}`, async (_req, res) => {
    const items = await db.all(`SELECT p.*,u.username,u.status,
      EXISTS (SELECT 1 FROM ${otherTable} o WHERE o.${otherField}=p.${field}) AS number_conflict,
      EXISTS (SELECT 1 FROM change_requests r WHERE r.user_id=p.user_id
        AND r.kind='password_reset' AND r.status='pending') AS reset_requested
      FROM ${table} p JOIN users u ON u.id=p.user_id
      WHERE u.status<>'deleted' ORDER BY p.id`)
    res.json({ items })
  })

  users.patch(`/${table}/:id`, async (req, res) => {
    await db.transaction(async () => {
      const row = await db.get(`SELECT p.*,u.status FROM ${table} p
        JOIN users u ON u.id=p.user_id WHERE p.id=?` + db.lock, [id(req.params.id)])
      if (!row || row.status === 'deleted') fail(404, '人员资料不存在')
      const number = string(req.body[field] ?? row[field], '学号 / 工号', 64)
      if (number !== row[field]) {
        if (!await hasNumberConflict(db, row[field])) {
          fail(400, '学号 / 工号注册后不可修改，仅允许修正历史重复编号')
        }
        await reservePersonnelNumber(db, number)
      }
      await db.run(`UPDATE ${table} SET ${field}=?,name=? WHERE id=?`, [
        number, string(req.body.name ?? row.name, '姓名', 80), row.id,
      ])
      if (table === 'students' && req.body.class_name !== undefined) {
        const className = req.body.class_name === '' ? '' : string(req.body.class_name, '班级')
        await db.run('UPDATE students SET class_name=? WHERE id=?', [className, row.id])
      }
      await audit(req, 'update', table, row.id)
    })
    res.json({ success: true })
  })
}

users.delete('/users/:id', async (req, res) => {
  await db.transaction(async () => {
    const target = await db.get('SELECT * FROM users WHERE id=?' + db.lock, [id(req.params.id)])
    if (!target || target.status === 'deleted') fail(404, '账号不存在')
    if (target.role === 'admin') fail(403, '不能移除管理员账号')

    // Keep referenced profiles and attendance history, but permanently remove access.
    await db.run("UPDATE users SET status='deleted',avatar=NULL WHERE id=?", [target.id])
    await db.run('DELETE FROM group_members WHERE user_id=?', [target.id])
    // Approved, pending and historical photos are removed atomically with the account.
    await db.run('DELETE FROM avatar_images WHERE user_id=?', [target.id])
    await revokeUserSessions(target.id)
    await db.run(`UPDATE change_requests SET status='rejected',review_note=?,reviewer_id=?,reviewed_at=?
      WHERE user_id=? AND status='pending'`, ['用户已移除', req.user.id, now(), target.id])

    if (target.role === 'student') {
      await db.run(`UPDATE enrollments SET status='withdrawn'
        WHERE student_id IN (SELECT id FROM students WHERE user_id=?)`, [target.id])
    } else {
      const classes = await db.all(`SELECT c.id FROM teaching_classes c
        JOIN teachers t ON t.id=c.teacher_id WHERE t.user_id=? AND c.status='active'`, [target.id])
      for (const classroom of classes) {
        await archiveTeachingClass(classroom.id)
        await notifyClass(classroom.id, '任课教师已移除，教学班已归档，请联系管理员')
      }
    }
    await audit(req, 'user.remove', 'users', target.id)
  })
  res.json({ success: true })
})
