export const groups = { admin: 1, teacher: 2, student: 3 }

export const catalog = {
  'users.read': '查看用户及资料',
  'users.edit': '修改学生与教师资料',
  'users.status': '启用和停用普通账号',
  'users.delete': '移除普通账号',
  'courses.read': '查看全部课程和课表',
  'courses.create': '创建课程',
  'courses.edit': '修改课程及课次',
  'courses.archive': '归档课程和教学班',
  'members.read': '查看教学班名单',
  'members.add': '添加学生',
  'members.remove': '移除学生',
  'attendance.read': '查看各班考勤',
  'attendance.start': '发起签到',
  'attendance.end': '暂停和结束签到',
  'attendance.review': '登记和复核考勤',
  'attendance.html': '导出单次 HTML',
  'attendance.csv': '导出教学班 CSV',
  'review.avatar': '审核头像',
  'review.teacher': '审核教师注册',
  'review.course': '审核课程及学生移除申请',
  'review.name': '审核姓名变更',
  'personal.avatar': '上传个人头像',
  'personal.checkin': '在 Android 端签到',
  'personal.records': '查看个人考勤',
  'personal.name': '申请修改姓名',
  'personal.password': '修改密码',
  'personal.requests': '查看个人申请',
}

export const prerequisites = {
  'users.edit': ['users.read'], 'users.status': ['users.read'], 'users.delete': ['users.read'],
  'courses.create': ['courses.read'], 'courses.edit': ['courses.read'], 'courses.archive': ['courses.read'],
  'members.read': ['courses.read'], 'members.add': ['members.read'], 'members.remove': ['members.read'],
  'attendance.start': ['attendance.read', 'courses.read'], 'attendance.end': ['attendance.read'],
  'attendance.review': ['attendance.read', 'members.read'],
  'attendance.html': ['attendance.read'], 'attendance.csv': ['attendance.read'],
  'personal.checkin': ['personal.avatar', 'personal.records'],
  'personal.avatar': ['personal.requests'], 'personal.name': ['personal.requests'],
}

export function withDependencies(codes) {
  const result = new Set(codes)
  for (const code of result) {
    for (const dependency of prerequisites[code] || []) result.add(dependency)
  }
  return [...result]
}

export const reviewPermissions = {
  teacher_registration: 'review.teacher', avatar_change: 'review.avatar', name_change: 'review.name',
  course_create: 'review.course', course_update: 'review.course', session_update: 'review.course',
  course_cancel: 'review.course', enrollment_remove: 'review.course',
}

export const builtinPermissions = {
  admin: Object.keys(catalog).filter(code => !['attendance.start', 'attendance.end', 'attendance.review',
    'attendance.csv', 'personal.avatar', 'personal.checkin', 'personal.records', 'personal.name',
    'personal.requests'].includes(code)),
  teacher: ['courses.read', 'courses.create', 'courses.edit', 'courses.archive', 'members.read',
    'members.add', 'members.remove', 'attendance.read', 'attendance.start', 'attendance.end',
    'attendance.review', 'attendance.html', 'attendance.csv', 'personal.password', 'personal.name', 'personal.requests'],
  student: ['courses.read', 'personal.avatar', 'personal.checkin', 'personal.records',
    'personal.name', 'personal.password', 'personal.requests'],
}

export async function accessFor(db, user) {
  const rows = await db.all(`SELECT g.name,p.code FROM user_groups g
    LEFT JOIN group_permissions p ON p.group_id=g.id WHERE g.id=? ORDER BY p.code`, [user.group_id])
  return { group_name: rows[0]?.name ?? '无国籍人士', permissions: rows.map(row => row.code).filter(Boolean) }
}
