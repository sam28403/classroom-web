import db from './db/db.js'

export const attendanceExportClasses = `SELECT DISTINCT p.teaching_class_id
  FROM group_members m JOIN group_attendance_exports p ON p.group_id=m.group_id
  WHERE m.user_id=?`

export async function canReviewNames(userId) {
  return Boolean(await db.get(`SELECT 1 FROM group_members m JOIN additional_groups g ON g.id=m.group_id
    WHERE m.user_id=? AND g.review_names=1 LIMIT 1`, [userId]))
}
