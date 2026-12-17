import { roleColumn } from './schema.js'
import { groups, catalog, builtinPermissions } from '../permissions.js'

const builtinNames = { admin: '管理员', teacher: '教师', student: '学生' }
const references = [
  ['teaching_classes', 'teacher_id', 'teachers'],
  ['enrollments', 'student_id', 'students'],
  ['face_profiles', 'student_id', 'students'],
  ['consent_records', 'student_id', 'students'],
  ['attendance_records', 'student_id', 'students'],
]

async function seed(db) {
  const insert = db.mysql ? 'INSERT IGNORE' : 'INSERT OR IGNORE'
  for (const [code, label] of Object.entries(catalog)) {
    await db.run(`${insert} INTO permissions(code,name) VALUES (?,?)`, [code, label])
  }
  for (const [role, groupId] of Object.entries(groups)) {
    await db.run(`${insert} INTO user_groups(id,name,builtin) VALUES (?,?,1)`, [groupId, builtinNames[role]])
    for (const code of builtinPermissions[role]) {
      await db.run(`${insert} INTO group_permissions(group_id,code) VALUES (?,?)`, [groupId, code])
    }
  }
}

// Rebuild each referencing table in the same transaction, retaining its IDs,
// unique constraints and other foreign keys. IDs in the old profile tables
// may overlap user IDs and cannot be copied verbatim.
async function migrateSqliteReference(db, table, column, profile) {
  const keys = await db.all(`PRAGMA foreign_key_list(${table})`)
  if (!keys.some(key => key.table === profile)) return
  const { sql } = await db.get("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", [table])
  const columns = await db.all(`PRAGMA table_info(${table})`)
  const temporary = 'migrating_' + table
  await db.run(sql.replace(table, temporary).replace(`REFERENCES ${profile}(`, 'REFERENCES users('))
  const values = columns.map(({ name }) => name === column
    ? `(SELECT user_id FROM ${profile} WHERE id=source.${column})`
    : 'source.' + name)
  await db.run(`INSERT INTO ${temporary} SELECT ${values.join(',')} FROM ${table} source`)
  await db.run(`DROP TABLE ${table}`)
  await db.run(`ALTER TABLE ${temporary} RENAME TO ${table}`)
}

// MySQL DDL commits independently. A shadow column retains the mapping until
// the new FK is installed, so interrupted upgrades can resume on startup.
async function migrateMysqlReference(db, table, column, profile) {
  const key = await db.get(`SELECT CONSTRAINT_NAME AS fk,REFERENCED_TABLE_NAME AS parent
    FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE()
    AND TABLE_NAME=? AND COLUMN_NAME=? AND REFERENCED_TABLE_NAME IS NOT NULL`, [table, column])
  const hasMapping = (await db.all(`SHOW COLUMNS FROM ${table}`)).some(c => c.Field === 'mapped_user')
  if (key?.parent !== 'users') {
    if (!hasMapping) await db.run(`ALTER TABLE ${table} ADD COLUMN mapped_user INTEGER`)
    if (key?.parent === profile) {
      await db.run(`UPDATE ${table} t JOIN ${profile} p ON p.id=t.${column} SET t.mapped_user=p.user_id`)
      if (await db.get(`SELECT id FROM ${table} WHERE mapped_user IS NULL LIMIT 1`)) throw Error('用户资料关联缺失')
      await db.run(`ALTER TABLE ${table} DROP FOREIGN KEY \`${key.fk}\``)
    }
    await db.transaction(async () => {
      await db.run(`UPDATE ${table} SET ${column}=-mapped_user`)
      await db.run(`UPDATE ${table} SET ${column}=mapped_user`)
    })
    await db.run(`ALTER TABLE ${table} ADD FOREIGN KEY (${column}) REFERENCES users(id)`)
  }
  if (hasMapping || key?.parent !== 'users') await db.run(`ALTER TABLE ${table} DROP COLUMN mapped_user`)
}

async function migrate(db) {
  const columns = db.mysql ? await db.all('SHOW COLUMNS FROM users') : await db.all('PRAGMA table_xinfo(users)')
  const existing = new Set(columns.map(c => c.Field || c.name))
  const legacy = new Set((await db.all(db.mysql
    ? "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_TYPE='BASE TABLE'"
    : "SELECT name FROM sqlite_master WHERE type='table'")).map(t => t.name))
  const oldRole = columns.find(c => (c.Field || c.name) === 'role')
  const generated = db.mysql ? oldRole.Extra.includes('GENERATED') : oldRole.hidden > 0
  if (!generated) {
    const additions = {
      name: 'VARCHAR(80)', student_no: 'VARCHAR(64)', teacher_no: 'VARCHAR(64)',
      class_name: "VARCHAR(100) NOT NULL DEFAULT ''", group_since: 'VARCHAR(30)',
      group_id: db.mysql ? 'INTEGER, ADD FOREIGN KEY (group_id) REFERENCES user_groups(id)' : 'INTEGER REFERENCES user_groups(id)',
    }
    for (const [field, type] of Object.entries(additions)) {
      if (!existing.has(field)) await db.run(`ALTER TABLE users ADD COLUMN ${field} ${type}`)
    }
    await db.run(`UPDATE users SET group_id=CASE role WHEN 'admin' THEN 1 WHEN 'teacher' THEN 2
      WHEN 'student' THEN 3 END, name=username`)
    for (const role of ['student', 'teacher']) {
      const table = role + 's'
      const number = role + '_no'
      if (legacy.has(table)) {
        const fields = ['name', number]
        if (role === 'student') fields.push('class_name')
        const assignments = fields.map(f => `${f}=(SELECT p.${f} FROM ${table} p WHERE p.user_id=users.id)`)
        await db.run(`UPDATE users SET ${assignments.join(',')} WHERE id IN (SELECT user_id FROM ${table})`)
      }
      await db.run(`UPDATE users SET ${number}=username WHERE role=? AND ${number} IS NULL`, [role])
      const indexes = db.mysql ? await db.all('SHOW INDEX FROM users') : await db.all('PRAGMA index_list(users)')
      if (!indexes.some(i => (i.name || i.Key_name) === 'unique_' + number)) {
        await db.run(`CREATE UNIQUE INDEX unique_${number} ON users(${number})`)
      }
    }
    if (db.mysql) await db.run(`ALTER TABLE users DROP COLUMN role, ADD COLUMN role ${roleColumn}`)
    else {
      await db.run('ALTER TABLE users DROP COLUMN role')
      await db.run(`ALTER TABLE users ADD COLUMN role ${roleColumn}`)
    }
  }
  for (const [table, column, profile] of references) {
    if (!legacy.has(profile)) continue
    if (db.mysql) await migrateMysqlReference(db, table, column, profile)
    else await migrateSqliteReference(db, table, column, profile)
  }
  for (const [table, column, definition] of [
    ['users', 'previous_record_id', 'INTEGER NOT NULL DEFAULT 0'],
    ['teaching_classes', 'detached', 'INTEGER NOT NULL DEFAULT 0'],
    ['attendance_records', 'old_number', 'VARCHAR(64)'],
  ]) {
    const fields = await db.all(db.mysql ? `SHOW COLUMNS FROM ${table}` : `PRAGMA table_info(${table})`)
    if (!fields.some(field => (field.Field || field.name) === column)) {
      await db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    }
  }
  for (const table of ['students', 'teachers']) {
    if (legacy.has(table)) await db.run(`DROP TABLE ${table}`)
  }
  // Compatibility projections keep existing profile and roster queries read-only.
  const view = db.mysql ? 'CREATE OR REPLACE VIEW' : 'CREATE VIEW IF NOT EXISTS'
  await db.run(`${view} students AS SELECT id,id AS user_id,student_no,name,class_name FROM users WHERE student_no IS NOT NULL`)
  await db.run(`${view} teachers AS SELECT id,id AS user_id,teacher_no,name FROM users WHERE teacher_no IS NOT NULL`)
  if (!db.mysql && (await db.all('PRAGMA foreign_key_check')).length) throw Error('升级后外键校验失败')
}

export async function initializeGroups(db) {
  await db.transaction(() => seed(db))
  if (db.mysql) await migrate(db)
  else await db.transaction(() => migrate(db))
}
