import { Router } from 'express'
import db from './db/db.js'
import { reserved, rootDefaults } from './db/access-schema.js'
import { authenticate, permit, authorize, fail, string, id, choice, audit, now } from './http.js'
import { ensureProfile } from './teaching-scope.js'
import { missing, labels, learnerRight, classroomRight } from '../shared/rights.js'
import { revokeUserSessions } from './session-policy.js'
import { effective, linkQuery, permissionCode } from './permissions.js'
import { createUser, validatePassword } from './auth.js'

export const access = Router()
access.use(authenticate)
const manage = permit('access:manage')
const tables = ['roles','menus','operations']
const tableFor = (key) => 'rbac_' + choice(key,tables,'数据类型')
const load = async (key, target) => {
  const record = await db.get('SELECT * FROM '+tableFor(key)+' WHERE id=?'+db.lock,[target])
  if (!record) fail(404,'记录已删除，请刷新')
  return record
}
function validateItem(body) {
  return [string(body.name,'名称',40),body.note ? string(body.note,'说明',140) : '']
}
function ids(body) {
  if (!Array.isArray(body.ids) || body.ids.length>2000) fail(400,'请提交完整选择')
  return new Set(body.ids.map(id))
}

// Preserve the link ids of unchanged menu operations so role grants survive edits.
async function replace(table, owner, field, target, next) {
  const rows = await db.all('SELECT '+field+' AS item FROM '+table+' WHERE '+owner+'=?'+db.lock,[target])
  const previous = new Set(rows.map(row=>row.item))
  for (const k of previous) if (!next.has(k)) {
    await db.run('DELETE FROM '+table+' WHERE '+owner+'=? AND '+field+'=?',[target,k])
  }
  for (const k of next) if (!previous.has(k)) {
    await db.run('INSERT INTO '+table+'('+owner+','+field+') VALUES (?,?)',[target,k])
  }
}

access.get('/config',manage,async (_req,res)=>{
  const result = await db.transaction(async ()=>{
    const roles = await db.all('SELECT * FROM rbac_roles ORDER BY id')
    const menus = await db.all('SELECT * FROM rbac_menus ORDER BY id')
    const operations = await db.all('SELECT * FROM rbac_operations ORDER BY id')
    const links = (await db.all(linkQuery+' ORDER BY m.id,o.id')).map(p=>({
      ...p, reserved: reserved.has(permissionCode(p)),
    }))
    const rights = await db.all('SELECT * FROM rbac_role_rights')
    const assignments = await db.all('SELECT * FROM rbac_user_roles')
    for (const role of roles) role.ids = role.code==='admin' ? links.filter(l=>!l.area||rootDefaults.has(permissionCode(l))).map(l=>l.id)
      : rights.filter(g=>g.role_id===role.id).map(g=>g.link_id)
    for (const menu of menus) menu.ids=links.filter(l=>l.menu_id===menu.id).map(l=>l.op_id)
    const classes=await db.all(`SELECT c.id,c.name,c.term,k.course_name,t.name AS teacher,t.user_id AS owner
      FROM teaching_classes c JOIN courses k ON c.course_id=k.id JOIN teachers t ON t.id=c.teacher_id
      WHERE c.status='active' ORDER BY c.id DESC`)
    const classGrants=await db.all('SELECT user_id,class_id FROM rbac_class_grants')
    return { roles, menus, operations, links, assignments, classes, classGrants, onlineHelp: Boolean(process.env.DEEPSEEK_API_KEY?.trim()) }
  })
  res.set('Cache-Control','no-store').json(result)
})

access.post('/accounts',permit('users:create'),async (req,res)=>{
  const username=string(req.body.username,'账号',24)
  if (!/^[\p{L}\p{N}_-]{3,24}$/u.test(username)) fail(400,'账号须为 3–24 位文字、数字、下划线或短横线')
  const identity=choice(req.body.role,['teacher','student'],'身份')
  if (identity==='teacher' && !req.access.codes.includes('access:manage')) fail(403,'只有系统管理员能直接创建教师账号')
  const profile={ name:string(req.body.name,'姓名',80), number:string(req.body.number,'学号 / 工号',64) }
  validatePassword(req.body.password)
  const userId=await db.transaction(async ()=>{
    const userId=await createUser(username,req.body.password,identity,'active',profile)
    await audit(req,'user.create','users',userId)
    return userId
  })
  res.status(201).json({id:userId})
})

// Synchronize dependent data in the same transaction as the grant.
async function syncAccount(userId) {
  const { codes }=await effective({id:userId})
  if (codes.some(learnerRight)) await ensureProfile(db, userId,false)
  if (!codes.some(classroomRight)) await db.run('DELETE FROM rbac_class_grants WHERE user_id=?',[userId])
  if (!codes.includes('mobile:login')) await revokeUserSessions(userId,'android')
  return codes
}
async function members(roleId) {
  return db.all('SELECT user_id FROM rbac_user_roles WHERE role_id=? ORDER BY user_id',[roleId])
}

access.put('/accounts/:id/roles',permit('users:assign'),async (req,res)=>{
  const target=id(req.params.id), next=ids(req.body)
  await db.transaction(async ()=>{
    const account=await db.get("SELECT role FROM users WHERE id=? AND status<>'deleted'"+db.lock,[target])
    if (!account) fail(404,'账号不存在')
    if (account.role==='admin') fail(403,'不能变更系统管理员的授权')
    for (const k of next) {
      const role=await load('roles',k)
      if (role.code==='admin') fail(403,'系统管理员角色不可分配')
    }
    await replace('rbac_user_roles','user_id','role_id',target,next)
    const codes=await syncAccount(target)
    if (req.body.classIds!==undefined) {
      const selected=ids({ids:req.body.classIds})
      if (selected.size && !codes.some(classroomRight)) fail(400,'请先授予教学相关权限')
      for (const cid of selected) {
        const row=await db.get("SELECT id FROM teaching_classes WHERE id=? AND status='active'"+db.lock,[cid])
        if (!row) fail(409,'教学班已归档或不存在，请刷新')
      }
      await replace('rbac_class_grants','user_id','class_id',target,selected)
    }
    await audit(req,'roles.assign','users',target)
  })
  res.json({success:true})
})

access.put('/roles/:id/rights',manage,async (req,res)=>{
  const target=id(req.params.id), next=ids(req.body)
  await db.transaction(async ()=>{
    const role=await load('roles',target)
    if (role.code==='admin') fail(403,'系统管理员权限不可变更')
    const links=new Map((await db.all(linkQuery)).map(link=>[link.id,link]))
    const codes=new Set()
    for (const k of next) {
      const link=links.get(k)
      if (!link) fail(409,'菜单或操作已变化，请刷新')
      const code=permissionCode(link)
      if (reserved.has(code)) fail(403,'系统管理权限不可转授')
      codes.add(code)
    }
    const issue=missing(codes)
    if (issue) fail(400,'请先勾选「'+(labels[issue.parent]||issue.parent)+'」，再授权「'+(labels[issue.code]||issue.code)+'」','PERMISSION_DEPENDENCY')
    await replace('rbac_role_rights','role_id','link_id',target,next)
    for (const member of await members(target)) await syncAccount(member.user_id)
    await audit(req,'rights.assign','roles',target)
  })
  res.json({success:true})
})

access.put('/menus/:id/operations',manage,async (req,res)=>{
  const target=id(req.params.id), next=ids(req.body)
  await db.transaction(async ()=>{
    if ((await load('menus',target)).code) fail(403,'内置菜单与业务接口绑定，不能变更操作')
    for (const k of next) await load('operations',k)
    await replace('rbac_menu_ops','menu_id','op_id',target,next)
    await audit(req,'operations.assign','menus',target)
  })
  res.json({success:true})
})

access.get('/work', async (_req,res)=>{
  const items=await db.all(linkQuery+' WHERE m.code IS NULL ORDER BY m.id,o.id')
  res.json({items})
})
access.post('/run/:id',async (req,res)=>{
  const target=id(req.params.id)
  const result=await db.transaction(async ()=>{
    const row=await db.get(linkQuery+' WHERE m.code IS NULL AND l.id=?',[target])
    if (!row) fail(404,'菜单操作已移除')
    try {
      await authorize(req,permissionCode(row))
    } catch (error) {
      // Commit the denial audit, then surface the HTTP error after the transaction.
      if (error.code==='FORBIDDEN') return {denied:error}
      throw error
    }
    await audit(req,'operation.run','menu_ops',target)
    return { menu:row.menu, operation:row.op, actor:req.user.username, time:now(), print:row.action_code==='print' }
  })
  if (result.denied) throw result.denied
  res.json(result)
})
// Online help never sends account, session or audit data.
const topics = new Map([
  ['作者是谁？','Classroom 中用户权限模块的作者是黄民豪。'],
  ['系统有哪些功能？','权限模块支持用户、角色、菜单和操作管理，以及多角色授权、按教学范围鉴权和操作日志查询。']
])
access.post('/help',manage,async (req,res)=>{
  const question=req.body.question
  const fact=topics.get(question)
  if (!fact) fail(400,'请选择预设问题')
  if (req.body.online!==true) return res.json({source:'本地说明',answer:fact})
  const key=process.env.DEEPSEEK_API_KEY?.trim()
  if (!key) fail(400,'未配置 DeepSeek 密钥，请使用本地说明')
  try {
    const response=await fetch('https://api.deepseek.com/chat/completions',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
      body:JSON.stringify({model:process.env.DEEPSEEK_MODEL||'deepseek-flash',stream:false,
        messages:[{role:'system',content:'只根据以下资料简短回答，不添加其他信息。'+fact},{role:'user',content:question}]}),
    })
    if (!response.ok) throw new Error()
    const answer=(await response.json()).choices?.[0]?.message?.content?.trim()
    if (!answer) throw new Error()
    res.json({source:'DeepSeek',answer})
  } catch { res.status(502).json({message:'在线回答暂不可用，请改用本地说明'}) }
})
access.post('/:key',manage,async (req,res)=>{
  const key=req.params.key, table=tableFor(key)
  const result=await db.transaction(async ()=>{
    const row=await db.run('INSERT INTO '+table+'(name,note) VALUES (?,?)',validateItem(req.body))
    await audit(req,'create',key,row.insertId)
    return row.insertId
  })
  res.status(201).json({id:result})
})
for (const method of ['put','delete']) {
  access[method]('/:key/:id',manage,async (req,res)=>{
    const key=req.params.key, table=tableFor(key), target=id(req.params.id)
    await db.transaction(async ()=>{
      const item=await load(key,target)
      if (item.code) fail(403,'内置项目不可改名或删除')
      if (method==='put') await db.run('UPDATE '+table+' SET name=?,note=? WHERE id=?',[...validateItem(req.body),target])
      else {
        const affected=key==='roles' ? await members(target) : []
        await db.run('DELETE FROM '+table+' WHERE id=?',[target])
        for (const member of affected) await syncAccount(member.user_id)
      }
      await audit(req,method==='put'?'update':'delete',key,target)
    })
    res.json({success:true})
  })
}
