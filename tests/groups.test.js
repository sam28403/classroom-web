import { test } from 'node:test'
import assert from 'node:assert/strict'
import { client, createUser, db } from './helpers/account-api.js'

test('only administrators manage groups, assignment replaces access, deletion leaves no group', async () => {
  const admin = client(), member = client(), teacher = client()
  const studentId = await createUser('groups_student', 'Password123', 'student')
  const teacherId = await createUser('groups_teacher', 'Password123', 'teacher')
  await admin.login('admin', process.env.ADMIN_PASSWORD)
  await member.login('groups_student')
  await teacher.login('groups_teacher')
  const { items } = await admin.request('/groups')
  assert.deepEqual(items.map(g => g.name), ['管理员', '教师', '学生'])
  for (const group of items) {
    await admin.request('/groups/' + group.id, 'DELETE', undefined, 403)
    await admin.request('/groups/' + group.id, 'PATCH', { name: '变更' }, 403)
    await admin.request('/groups/' + group.id + '/permissions', 'PUT', { permissions: [] }, 403)
  }
  for (const person of [member, teacher]) {
    await person.request('/groups', 'GET', undefined, 403)
    await person.request('/users/group', 'PATCH', { group_id: 1, user_ids: [studentId] }, 403)
  }
  await admin.request('/groups', 'POST', { name: '非法', permissions: ['groups.manage'] }, 400)
  const { id } = await admin.request('/groups', 'POST', { name: '考勤员', permissions: ['attendance.html'] }, 201)
  const move = user_ids => admin.request('/users/group', 'PATCH', { group_id: id, user_ids })
  await admin.request('/users/group', 'PATCH', { group_id: id, user_ids: [studentId, 9999] }, 409)
  assert.equal((await member.request('/auth/me')).user.role, 'student')
  await move([studentId, teacherId])
  assert.equal((await admin.request('/groups/' + id + '/members')).items.length, 2)
  const { user } = await member.request('/auth/me')
  assert.equal(user.group_name, '考勤员')
  assert.deepEqual(user.permissions, ['attendance.html', 'attendance.read'])
  assert.equal((await db.get('SELECT student_no FROM users WHERE id=?', [studentId])).student_no, null)
  await member.request('/attendance-tasks')
  await member.request('/attendance/me', 'GET', undefined, 403)
  await teacher.request('/schedule', 'GET', undefined, 403)
  await member.request('/groups', 'GET', undefined, 403)
  await admin.request('/groups/' + id, 'PATCH', { name: '头像审核员', permissions: ['review.avatar'] })
  await member.request('/attendance-tasks', 'GET', undefined, 403)
  await member.request('/requests')
  await member.request('/users', 'GET', undefined, 403)
  await admin.request('/groups/' + id, 'DELETE')
  for (const person of [member, teacher]) {
    const { user } = await person.request('/auth/me')
    assert.equal(user.group_id, null)
    assert.equal(user.role, 'unassigned')
    assert.deepEqual(user.permissions, [])
    await person.request('/requests', 'GET', undefined, 403)
    await person.request('/schedule', 'GET', undefined, 403)
  }
  await admin.request('/users/group', 'PATCH', { user_ids: [studentId], group_id: 3 })
  const profile = (await member.request('/profile')).profile
  assert.ok(profile.student_no && profile.student_no !== 'groups_student')
  await member.request('/attendance/me')
  const { user: owner } = await admin.request('/auth/me')
  await admin.request('/users/group', 'PATCH', { user_ids: [owner.id], group_id: null }, 409)
})

test('registration rejects a supplied group even with a valid public role', async () => {
  const person = client()
  await person.request('/auth/register', 'POST', {
    username: 'injected', role: 'student', group_id: 1, name: '测试', student_no: '98765',
    password: 'Password123', code: await person.captcha(),
  }, 400)
  assert.equal(await db.get("SELECT id FROM users WHERE username='injected'"), undefined)
})

test('returning to a built-in group cannot restore its old classes, personal records or consent', async () => {
  const admin = client(), learner = client(), instructor = client()
  const sid = await createUser('old_student', 'Password123', 'student')
  const tid = await createUser('old_teacher', 'Password123', 'teacher')
  await admin.login('admin', process.env.ADMIN_PASSWORD)
  await learner.login('old_student')
  await instructor.login('old_teacher')
  const { insertId: course } = await db.run("INSERT INTO courses(course_code,course_name) VALUES ('C01','测试')")
  const { insertId: classroom } = await db.run(
    "INSERT INTO teaching_classes(course_id,teacher_id,term,name) VALUES (?,?,'秋季','一班')", [course, tid])
  await db.run('INSERT INTO enrollments(teaching_class_id,student_id) VALUES (?,?)', [classroom, sid])
  const { insertId: task } = await db.run(
    "INSERT INTO attendance_tasks(teaching_class_id,start_at,late_at,end_at) VALUES (?,'01','02','03')", [classroom])
  await db.run("INSERT INTO attendance_records(task_id,student_id,status,source,checked_at) VALUES (?,?,'present','manual','01')", [task, sid])
  await learner.request('/faces/consent', 'POST', { decision: 'agree', policy_version: 'v1' })
  await learner.request('/profile/name-request', 'POST', { name: '历史申请' }, 202)
  assert.equal((await learner.request('/attendance/me')).items.length, 1)
  assert.equal((await instructor.request('/schedule')).classes.length, 1)
  const move = (user_ids, group_id) => admin.request('/users/group', 'PATCH', { user_ids, group_id })
  await move([sid, tid], null)
  await move([sid], 3)
  await move([tid], 2)
  for (const person of [learner, instructor]) assert.deepEqual((await person.request('/schedule')).classes, [])
  assert.equal((await learner.request('/faces/me')).consent, false)
  assert.deepEqual((await learner.request('/requests')).items, [])
  assert.deepEqual((await learner.request('/attendance/me')).items, [])
  assert.equal((await db.get('SELECT end_reason FROM attendance_tasks WHERE id=?', [task])).end_reason, 'archived')
  assert.equal((await db.get('SELECT old_number FROM attendance_records WHERE task_id=?', [task])).old_number, 'old_student')
})
