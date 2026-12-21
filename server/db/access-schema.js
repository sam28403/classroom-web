import { ensureProfile } from '../teaching-scope.js'
// The Classroom user id is the only account key. An empty assignment is persistent.
export function accessSchema(id) {
  return [
    ...['roles', 'menus', 'operations'].map(table => `CREATE TABLE IF NOT EXISTS rbac_${table} (
      id ${id}, code VARCHAR(48) UNIQUE, name VARCHAR(40) NOT NULL UNIQUE, note VARCHAR(140) NOT NULL DEFAULT '')`),
    `CREATE TABLE IF NOT EXISTS rbac_menu_ops (id ${id}, menu_id INTEGER NOT NULL, op_id INTEGER NOT NULL,
      UNIQUE(menu_id,op_id), FOREIGN KEY(menu_id) REFERENCES rbac_menus(id) ON DELETE CASCADE,
      FOREIGN KEY(op_id) REFERENCES rbac_operations(id) ON DELETE CASCADE)`,
    `CREATE TABLE IF NOT EXISTS rbac_role_rights (role_id INTEGER NOT NULL, link_id INTEGER NOT NULL,
      PRIMARY KEY(role_id,link_id), FOREIGN KEY(role_id) REFERENCES rbac_roles(id) ON DELETE CASCADE,
      FOREIGN KEY(link_id) REFERENCES rbac_menu_ops(id) ON DELETE CASCADE)`,
    `CREATE TABLE IF NOT EXISTS rbac_members (user_id INTEGER PRIMARY KEY,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE)`,
    `CREATE TABLE IF NOT EXISTS rbac_class_grants (user_id INTEGER NOT NULL, class_id INTEGER NOT NULL,
      PRIMARY KEY(user_id,class_id), FOREIGN KEY(user_id) REFERENCES rbac_members(user_id) ON DELETE CASCADE,
      FOREIGN KEY(class_id) REFERENCES teaching_classes(id) ON DELETE CASCADE)`,
    `CREATE TABLE IF NOT EXISTS rbac_user_roles (user_id INTEGER NOT NULL, role_id INTEGER NOT NULL,
      PRIMARY KEY(user_id,role_id), FOREIGN KEY(user_id) REFERENCES rbac_members(user_id) ON DELETE CASCADE,
      FOREIGN KEY(role_id) REFERENCES rbac_roles(id) ON DELETE CASCADE)`,
  ]
}

// Each entry defines an operation's data scope and its initial grants separately.
// A teacher profile is required to own a class. Student-only actions use a student record.
const admin = ['admin'], teacher = ['teacher'], student = ['student']
const staff = ['admin', 'teacher'], everyone = ['admin', 'teacher', 'student']
const people = ['teacher', 'student']
const catalog = {
  users: ['用户管理', { read:admin, create:admin, edit:admin, status:admin, reset:admin, remove:admin, assign:admin }],
  access: ['权限管理', { manage:admin }],
  courses: ['课程管理', { catalog:staff, create:admin, edit:admin, archive:admin }],
  classes: ['教学班', { read:everyone, create:admin, edit:admin, archive:admin }],
  schedule: ['课程安排', { read:everyone, create:teacher, edit:staff, cancel:staff, reschedule:staff }],
  roster: ['学生名单', { read:staff, enroll:staff, remove:staff, status:staff }],
  attendance: ['教学考勤', { read:staff, create:teacher, end:teacher, status:teacher, records:staff,
    export:staff, review:teacher, manual:teacher, summary:teacher }],
  student: ['我的考勤', { available:student, records:student, checkin:student, push:student }],
  profile: ['个人资料', { rename:people, avatar:student, face:student }],
  requests: ['申请管理', { read:everyone, approve:admin }],
  notifications: ['课程通知', { read:student, close:student }],
  mobile: ['移动端', { login:student }],
  audit: ['操作日志', { read:admin }],
}
const labels = {
  login:'登录安卓客户端', read:'查询', create:'添加', edit:'修改', status:'调整状态', reset:'重置密码', remove:'移除', assign:'分配角色',
  manage:'管理授权', catalog:'查看课程目录', archive:'归档', cancel:'取消课程', reschedule:'调课', enroll:'添加学生',
  end:'结束考勤', records:'查看记录', export:'导出报告', review:'复核', manual:'人工登记', summary:'导出汇总',
  available:'待签到任务', checkin:'现场签到', push:'考勤推送', rename:'申请改名', avatar:'修改头像',
  face:'登记人脸', approve:'审核', close:'关闭通知', print:'打印',
}
// Identities select only the initial role on registration. System administration
// remains confined to the non-assignable root role.
export const reserved = new Set()
export const rootDefaults = new Set()
for (const [area, [, ops]] of Object.entries(catalog)) {
  for (const [op, defaults] of Object.entries(ops)) {
    const key=area+':'+op
    if (defaults.includes('admin')) rootDefaults.add(key)
    if (defaults===admin && !['users:read','users:create'].includes(key)) reserved.add(key)
  }
}
export async function attachDefaultRole(db, userId, identity) {
  await db.run('INSERT INTO rbac_members(user_id) VALUES (?)',[userId])
  await db.run('INSERT INTO rbac_user_roles(user_id,role_id) SELECT ?,id FROM rbac_roles WHERE code=?',[userId,identity])
}
export async function initializeAccess(db) {
  const insert = db.mysql ? 'INSERT IGNORE' : 'INSERT OR IGNORE'
  await db.transaction(async () => {
    for (const [code,name] of Object.entries({ admin:'系统管理员', teacher:'任课教师', student:'在校学生' })) {
      await db.run(insert+' INTO rbac_roles(code,name,note) VALUES (?,?,?)',[code,name,'初始角色'])
    }
    for (const [code,name] of Object.entries(labels)) {
      await db.run(insert+' INTO rbac_operations(code,name) VALUES (?,?)',[code,name])
    }
    for (const [area,[name,ops]] of Object.entries(catalog)) {
      await db.run(insert+' INTO rbac_menus(code,name) VALUES (?,?)',[area,name])
      for (const [op,defaults] of Object.entries(ops)) {
        const created=await db.run(insert+` INTO rbac_menu_ops(menu_id,op_id)
          SELECT m.id,o.id FROM rbac_menus m CROSS JOIN rbac_operations o WHERE m.code=? AND o.code=?`,[area,op])
        // Seed only newly introduced links. Restarting must never restore a revoked grant.
        if (created.affectedRows) for (const identity of defaults) {
          await db.run(`INSERT INTO rbac_role_rights(role_id,link_id)
            SELECT r.id,l.id FROM rbac_roles r CROSS JOIN rbac_menu_ops l JOIN rbac_menus m ON m.id=l.menu_id
            JOIN rbac_operations o ON o.id=l.op_id WHERE r.code=? AND m.code=? AND o.code=?`,[identity,area,op])
        }
      }
    }
    const missing=await db.all(`SELECT u.id,u.role FROM users u LEFT JOIN rbac_members m ON m.user_id=u.id
      WHERE m.user_id IS NULL AND u.status<>'deleted'`+db.lock)
    for (const u of missing) await attachDefaultRole(db,u.id,u.role)
    // Older releases ignored learner grants on teaching accounts. Materialize
    // only missing records for independent learner permissions on upgrade.
    const learners=await db.all(`SELECT DISTINCT u.id FROM users u
      JOIN rbac_user_roles ur ON ur.user_id=u.id JOIN rbac_role_rights g ON g.role_id=ur.role_id
      JOIN rbac_menu_ops l ON l.id=g.link_id JOIN rbac_menus m ON m.id=l.menu_id
      JOIN rbac_operations o ON o.id=l.op_id LEFT JOIN students s ON s.user_id=u.id
      WHERE s.id IS NULL AND u.status<>'deleted' AND
        ((m.code='student' AND o.code IN ('available','records')) OR (m.code='profile' AND o.code='face'))
      ORDER BY u.id`)
    for (const user of learners) await ensureProfile(db,user.id,false)
  })
}
