import { reservePersonnelNumber } from './db/personnel-numbers.js'
import { randomUUID } from 'node:crypto'

// These fragments always refer to the same teaching_classes c / teachers t joins.
// Enrollment grants view access only. It never grants teaching rights.
export function classFilter(req, includeEnrolled = false) {
  if (req.access?.codes.includes('access:manage')) return {sql:'1=1',params:[]}
  const params=[req.user.id]
  let sql='t.user_id=?'
  if (req.access?.classIds?.length) {
    sql+=' OR EXISTS (SELECT 1 FROM rbac_class_grants g WHERE g.class_id=c.id AND g.user_id=?)'
    params.push(req.user.id)
  }
  if (includeEnrolled) {
    sql+=` OR EXISTS (SELECT 1 FROM enrollments e JOIN students st ON st.id=e.student_id
      WHERE e.teaching_class_id=c.id AND e.status='active' AND st.user_id=?)`
    params.push(req.user.id)
  }
  return {sql:'('+sql+')',params}
}

// Keep the original login identity and personnel number. The extra record is
// a foreign-key target, never a source of permissions. Caller holds a transaction.
export async function ensureProfile(db, userId, teaching) {
  const [table,field,other]=teaching ? ['teachers','teacher_no','students'] : ['students','student_no','teachers']
  const user=await db.get('SELECT id,username FROM users WHERE id=?'+db.lock,[userId])
  const found=await db.get('SELECT id FROM '+table+' WHERE user_id=?'+db.lock,[userId])
  if (found) return found
  const source=await db.get('SELECT name FROM '+other+' WHERE user_id=?',[userId])
  const number=(teaching?'T-':'S-')+randomUUID().slice(0,13)
  await reservePersonnelNumber(db,number)
  const row=await db.run('INSERT INTO '+table+'(user_id,'+field+',name) VALUES (?,?,?)',[userId,number,source?.name||user.username])
  return {id:row.insertId}
}
