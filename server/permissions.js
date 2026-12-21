import db from './db/db.js'
import { reserved, rootDefaults } from './db/access-schema.js'

export const linkQuery = `SELECT l.id,l.menu_id,l.op_id,m.name AS menu,o.name AS op,m.code AS area,o.code AS action_code
  FROM rbac_menu_ops l JOIN rbac_menus m ON m.id=l.menu_id JOIN rbac_operations o ON o.id=l.op_id`
import { keyOf, usable, classroomRight } from '../shared/rights.js'
export const permissionCode = keyOf

// Read on each request. No authority is taken from the client or cached in the session.
export async function effective(user) {
  const roles = await db.all(`SELECT r.id,r.name,r.code FROM rbac_roles r
    JOIN rbac_user_roles u ON r.id=u.role_id WHERE u.user_id=? ORDER BY r.id`,[user.id])
  const root = roles.some(r=>r.code==='admin')
  const rights = await db.all(linkQuery + (root ? '' : ` JOIN rbac_role_rights g ON g.link_id=l.id
    JOIN rbac_user_roles ur ON ur.role_id=g.role_id WHERE ur.user_id=?`),root ? [] : [user.id])
  const codes = new Set()
  for (const row of rights) {
    const code=permissionCode(row)
    if (!row.area || (root ? rootDefaults.has(code) : !reserved.has(code))) codes.add(code)
  }
  const grants=usable(codes)
  const classes=[...grants].some(classroomRight) && !root
    ? await db.all('SELECT class_id FROM rbac_class_grants WHERE user_id=? ORDER BY class_id',[user.id]) : []
  return { roles, codes:[...grants].sort(), classIds:classes.map(c=>c.class_id) }
}
export function allows(access, code) {
  return access.codes.includes(code)
}
