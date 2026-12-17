import { test } from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('legacy profile IDs are mapped to user IDs once and unassigned users stay unassigned on restart', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'classroom-group-migration-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  delete process.env.DB_DRIVER
  process.env.DATABASE_PATH = join(folder, 'legacy.sqlite')
  const original = new Database(process.env.DATABASE_PATH)
  original.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username VARCHAR(24) UNIQUE NOT NULL, password_hash VARCHAR(255) NOT NULL, role VARCHAR(16) NOT NULL DEFAULT 'student', status VARCHAR(16) NOT NULL DEFAULT 'active', avatar TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE students (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE, student_no VARCHAR(64) NOT NULL UNIQUE, name VARCHAR(80) NOT NULL, class_name VARCHAR(100) NOT NULL DEFAULT '',
      FOREIGN KEY(user_id) REFERENCES users(id));
    CREATE TABLE teachers (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL UNIQUE, teacher_no VARCHAR(64) NOT NULL UNIQUE, name VARCHAR(80) NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id));
    CREATE TABLE courses (id INTEGER PRIMARY KEY AUTOINCREMENT, course_code VARCHAR(64) NOT NULL UNIQUE, course_name VARCHAR(100) NOT NULL, credit REAL NOT NULL DEFAULT 0 CHECK(credit >= 0), status VARCHAR(16) NOT NULL DEFAULT 'active');
    CREATE TABLE teaching_classes (id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL, teacher_id INTEGER NOT NULL, term VARCHAR(64) NOT NULL, name VARCHAR(100) NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'active',
      FOREIGN KEY(course_id) REFERENCES courses(id),
      FOREIGN KEY(teacher_id) REFERENCES teachers(id));
    CREATE TABLE enrollments (id INTEGER PRIMARY KEY AUTOINCREMENT, teaching_class_id INTEGER NOT NULL, student_id INTEGER NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'active', UNIQUE(teaching_class_id,student_id),
      FOREIGN KEY(teaching_class_id) REFERENCES teaching_classes(id),
      FOREIGN KEY(student_id) REFERENCES students(id));
    CREATE TABLE attendance_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, teaching_class_id INTEGER NOT NULL, start_at VARCHAR(30) NOT NULL, late_at VARCHAR(30) NOT NULL, end_at VARCHAR(30) NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'active', end_reason VARCHAR(16),
      FOREIGN KEY(teaching_class_id) REFERENCES teaching_classes(id), CHECK(start_at <= late_at AND late_at <= end_at));
    CREATE TABLE attendance_records (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, student_id INTEGER NOT NULL, status VARCHAR(16) NOT NULL, similarity REAL, source VARCHAR(16) NOT NULL, checked_at VARCHAR(30) NOT NULL, UNIQUE(task_id,student_id),
      FOREIGN KEY(task_id) REFERENCES attendance_tasks(id),
      FOREIGN KEY(student_id) REFERENCES students(id));
    CREATE TABLE consent_records (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL, policy_version VARCHAR(64) NOT NULL, consent_type VARCHAR(32) NOT NULL, decision VARCHAR(16) NOT NULL, decided_at VARCHAR(30) NOT NULL,
      FOREIGN KEY(student_id) REFERENCES students(id));
    CREATE TABLE face_profiles (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id INTEGER NOT NULL UNIQUE, subject_key VARCHAR(100) NOT NULL UNIQUE, status VARCHAR(24) NOT NULL, registered_at VARCHAR(30), deleted_at VARCHAR(30),
      FOREIGN KEY(student_id) REFERENCES students(id));
    INSERT INTO users(id,username,password_hash,role) VALUES
      (1,'admin','hash1','admin'),(5,'learner','hash2','student'),(8,'instructor','hash3','teacher');
    INSERT INTO students VALUES (1,5,'S01','小明','一班');
    INSERT INTO teachers VALUES (1,8,'T01','王老师');
    INSERT INTO courses(course_code,course_name) VALUES ('CS','软件工程');
    INSERT INTO teaching_classes(course_id,teacher_id,term,name) VALUES (1,1,'秋季','一班');
    INSERT INTO enrollments(teaching_class_id,student_id) VALUES (1,1);
    INSERT INTO attendance_tasks(teaching_class_id,start_at,late_at,end_at) VALUES (1,'01','02','03');
    INSERT INTO attendance_records(task_id,student_id,status,source,checked_at) VALUES (1,1,'present','manual','01');
    INSERT INTO consent_records(student_id,policy_version,consent_type,decision,decided_at) VALUES (1,'v1','face','agree','01');
    INSERT INTO face_profiles(student_id,subject_key,status) VALUES (1,'legacy','active');
  `)
  original.close()
  const { default: db } = await import('../server/db/db.js')
  try {
    assert.deepEqual(await db.all('PRAGMA foreign_key_check'), [])
    assert.deepEqual(await db.get('SELECT group_id,name,student_no,class_name FROM users WHERE id=5'),
      { group_id: 3, name: '小明', student_no: 'S01', class_name: '一班' })
    assert.equal((await db.get('SELECT teacher_id FROM teaching_classes')).teacher_id, 8)
    for (const table of ['enrollments', 'attendance_records', 'consent_records', 'face_profiles']) {
      assert.equal((await db.get('SELECT student_id FROM ' + table)).student_id, 5)
    }
    await db.run('UPDATE users SET group_id=NULL,student_no=NULL WHERE id=5')
  } finally { await db.close() }
  const { default: restarted } = await import('../server/db/db.js?restart')
  try {
    assert.equal((await restarted.get('SELECT role FROM users WHERE id=5')).role, 'unassigned')
    assert.equal((await restarted.get('SELECT teacher_no FROM users WHERE id=8')).teacher_no, 'T01')
    assert.equal((await restarted.get('SELECT student_id FROM attendance_records')).student_id, 5)
    assert.deepEqual(await restarted.all('PRAGMA foreign_key_check'), [])
  } finally { await restarted.close() }
})
