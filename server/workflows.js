import { Router } from 'express'
import bcrypt from 'bcryptjs'
import db from './db/db.js'
import { attendanceExportClasses, canReviewNames } from './group-access.js'
import { authenticate, roles, id, string, choice, fail, audit, now } from './http.js'
import { validatePassword, revokeUserSessions } from './auth.js'
import { recordRequestReview, submitRequest } from './requests.js'
import { scheduleActions } from './scheduling.js'
import { removeEnrollment } from './enrollments.js'

export const workflows = Router()
workflows.use(authenticate)
workflows.get('/profile', async (req, res) => {
  const table = req.user.role === 'student' ? 'students' : 'teachers'
  res.json({ profile: req.user.role === 'admin' ? null : await db.get(`SELECT * FROM ${table} WHERE user_id=?`, [req.user.id]) })
})
workflows.post('/profile/name-request', roles('student', 'teacher'), async (req, res) => {
  const name = string(req.body.name, '姓名', 80)
  res.status(202).json(await submitRequest(req, 'name_change', req.user.id, { name }))
})
workflows.get('/requests', async (req, res) => {
  const filter = req.user.role === 'admin' ? '' : ' WHERE r.user_id=?'
  const rows = await db.all(`SELECT r.*,u.username,u.role FROM change_requests r JOIN users u ON u.id=r.user_id${filter} ORDER BY r.id DESC`, req.user.role === 'admin' ? [] : [req.user.id])
  res.json({ items: rows.map((r) => ({ ...r, payload: JSON.parse(r.payload) })) })
})
workflows.get('/group-access', async (req, res) => {
  const attendance = await db.all(attendanceExportClasses + ' ORDER BY teaching_class_id', [req.user.id])
  res.json({
    review_names: await canReviewNames(req.user.id),
    attendance_class_ids: attendance.map(row => row.teaching_class_id),
  })
})
workflows.get('/requests/name-review', async (req, res) => {
  if (!await canReviewNames(req.user.id)) fail(403, '没有姓名审核权限')
  const rows = await db.all(`SELECT r.*,u.username,u.role FROM change_requests r JOIN users u ON u.id=r.user_id
    WHERE r.kind='name_change' AND r.status='pending' AND r.user_id<>?
      AND u.role IN ('student','teacher') AND u.status='active' ORDER BY r.id DESC`, [req.user.id])
  res.json({ items: rows.map(row => ({ ...row, payload: JSON.parse(row.payload) })) })
})

workflows.patch('/requests/:id', async (req, res) => {
  const result = await db.transaction(async () => {
    const delegated = req.user.role !== 'admin'
    if (delegated && !await canReviewNames(req.user.id)) fail(403, '没有审核权限')
    const status = choice(req.body.status, ['approved', 'rejected'])
    const note = string(req.body.note, '审核说明', 500)
    const requestId = id(req.params.id)
    const request = await db.get('SELECT user_id FROM change_requests WHERE id=?', [requestId])
    if (!request) fail(404, '申请不存在')
    const applicant = await db.get('SELECT * FROM users WHERE id=?' + db.lock, [request.user_id])
    const row = await db.get('SELECT * FROM change_requests WHERE id=?' + db.lock, [requestId])
    if (!row) fail(404, '申请不存在')
    if (delegated && (row.kind !== 'name_change' || row.user_id === req.user.id ||
        !['student', 'teacher'].includes(applicant.role) || applicant.status !== 'active')) {
      fail(403, '仅可审核正常学生或教师的他人姓名变更申请')
    }
    if (row.status !== 'pending') fail(409, '申请已经处理')
    if (row.kind === 'password_reset' && status === 'approved') fail(409, '密码重置申请请在用户管理中重设密码并解禁')
    if (row.kind === 'teacher_registration') {
      if (applicant.role !== 'teacher' || applicant.status !== 'pending') fail(409, '教师账号已处理')
      const accountStatus = status === 'approved' ? 'active' : 'disabled'
      await db.run('UPDATE users SET status=? WHERE id=?', [accountStatus, applicant.id])
      if (accountStatus === 'disabled') await revokeUserSessions(applicant.id)
      await recordRequestReview(req, row.id, status, note)
      return {}
    }
    let applied = {}
    if (status === 'approved') {
      if (applicant.status !== 'active') fail(409, '申请人账号非正常状态，不能批准')
      const body = JSON.parse(row.payload)
      if (row.kind === 'avatar_change') {
        const imageId = id(body.imageId)
        const image = await db.get('SELECT id FROM avatar_images WHERE id=? AND user_id=?', [imageId, applicant.id])
        if (!image) fail(409, '待审核照片不存在')
        const previous = /^\/api\/avatar-images\/(\d+)$/.exec(applicant.avatar || '')
        await db.run('UPDATE users SET avatar=? WHERE id=?', [`/api/avatar-images/${imageId}`, applicant.id])
        if (previous && Number(previous[1]) !== imageId) {
          await db.run('DELETE FROM avatar_images WHERE id=? AND user_id=?', [Number(previous[1]), applicant.id])
        }
      } else if (row.kind === 'name_change') {
        const table = applicant.role === 'student' ? 'students' : 'teachers'
        await db.run(`UPDATE ${table} SET name=? WHERE user_id=?`, [string(body.name, '姓名', 80), applicant.id])
      } else {
        const handler = row.kind === 'enrollment_remove' ? removeEnrollment : scheduleActions[row.kind]
        if (!handler) fail(400, '不支持的申请类型')
        // Run the same validated mutation within this transaction; approval is never an HTTP replay.
        const response = { headersSent: false, status() { return this }, json(value) { applied = value; this.headersSent = true; return this } }
        await handler({ user: applicant, body, params: { id: row.target_id }, approved: true }, response)
      }
    }
    if (status === 'rejected' && row.kind === 'avatar_change') {
      const imageId = id(JSON.parse(row.payload).imageId)
      await db.run('DELETE FROM avatar_images WHERE id=? AND user_id=?', [imageId, applicant.id])
    }
    await recordRequestReview(req, row.id, status, note)
    return applied
  })
  res.json({ success: true, ...result })
})
workflows.post('/users/:id/reset-password', roles('admin'), async (req, res) => {
  validatePassword(req.body.password)
  const hash = await bcrypt.hash(req.body.password, 12)
  await db.transaction(async () => {
    const target = await db.get('SELECT * FROM users WHERE id=?' + db.lock, [id(req.params.id)])
    if (!target || target.status === 'deleted') fail(404, '账号不存在')
    if (!['teacher', 'student'].includes(target.role)) fail(403, '此接口仅适用于教师和学生')
    if (target.status === 'pending') fail(409, '请先审核教师注册申请')
    const request = await db.get(`SELECT id FROM change_requests
      WHERE user_id=? AND kind='password_reset' AND status='pending'` + db.lock, [target.id])
    if (!request) fail(409, '该用户没有待处理的密码重置申请')
    await db.run("UPDATE users SET password_hash=?,status='active' WHERE id=?", [hash, target.id])
    if (db.legacyPassword) await db.run('UPDATE users SET password=? WHERE id=?', [hash, target.id])
    await revokeUserSessions(target.id)
    await db.run("UPDATE change_requests SET status='approved',review_note=?,reviewer_id=?,reviewed_at=? WHERE user_id=? AND kind='password_reset' AND status='pending'", ['管理员已核实身份、重设密码并解禁', req.user.id, now(), target.id])
    await audit(req, 'password.admin-reset', 'users', target.id)
  })
  res.json({ success: true })
})
workflows.get('/student-candidates', roles('admin', 'teacher'), async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 64) : ''
  if (!q) return res.json({ items: [] })
  // Treat wildcard characters as literal input while supporting partial names/numbers.
  const pattern = `%${q.replace(/[!%_]/g, '!$&')}%`
  const items = await db.all(`SELECT s.id,s.student_no,s.name
    FROM students s JOIN users u ON u.id=s.user_id
    WHERE u.status='active'
      AND (s.student_no LIKE ? ESCAPE '!' OR s.name LIKE ? ESCAPE '!')
    ORDER BY s.student_no LIMIT 20`, [pattern, pattern])
  res.json({ items })
})
workflows.get('/notifications', roles('student'), async (req, res) => {
  res.json({ items: await db.all('SELECT * FROM notifications WHERE user_id=? AND closed_at IS NULL ORDER BY id', [req.user.id]) })
})
workflows.patch('/notifications/:id/close', roles('student'), async (req, res) => {
  const result = await db.run('UPDATE notifications SET closed_at=? WHERE id=? AND user_id=?', [now(), id(req.params.id), req.user.id])
  if (!result.affectedRows) fail(404, '通知不存在')
  res.json({ success: true })
})
