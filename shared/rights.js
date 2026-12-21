// Direct prerequisites. The first one determines the row in the editor.
// Validating the complete selection also covers transitive requirements.
export const needs = {
  'classes:read': ['schedule:read'],
  'schedule:read': ['classes:read'],
  'schedule:create': ['schedule:read'],
  'schedule:edit': ['schedule:read'],
  'schedule:reschedule': ['schedule:read'],
  'schedule:cancel': ['schedule:read'],
  'roster:read': ['schedule:read'],
  'roster:enroll': ['schedule:read','roster:status'],
  'roster:remove': ['roster:read'],
  'roster:status': ['roster:enroll'],
  'attendance:create': ['schedule:read'],
  'attendance:end': ['attendance:read'],
  'attendance:status': ['attendance:read'],
  'attendance:records': ['attendance:read'],
  'attendance:export': ['attendance:read'],
  'attendance:review': ['attendance:records'],
  'attendance:summary': ['attendance:records'],
  'attendance:manual': ['attendance:records','roster:read'],
  'student:checkin': ['student:available','profile:face','mobile:login'],
  'student:push': ['mobile:login','student:available'],
  'profile:avatar': ['requests:read'],
  'notifications:close': ['notifications:read'],
  'users:edit':['users:read'], 'users:status':['users:read'], 'users:remove':['users:read'],
  'users:reset':['users:read'], 'users:assign':['users:read'],
  'requests:approve':['requests:read'],
  'classes:edit':['classes:read'], 'classes:archive':['classes:read'],
  'courses:archive':['courses:catalog'], 'courses:edit':['courses:catalog']
}
export const labels = {
  'schedule:read':'查看课表与教学班', 'classes:read':'查看课表与教学班',
  'schedule:create':'申请开课','schedule:edit':'修改安排','schedule:reschedule':'调整课次','schedule:cancel':'取消课程',
  'roster:read':'查看学生名单','roster:enroll':'添加学生与恢复选课','roster:remove':'移除学生','roster:status':'恢复选课',
  'attendance:create':'发起考勤','attendance:read':'查看考勤任务','attendance:records':'查看考勤记录',
  'attendance:review':'复核记录','attendance:status':'暂停与恢复','attendance:summary':'导出班级汇总',
  'student:records':'个人考勤记录','student:available':'待签到任务','profile:face':'登记人脸',
  'requests:read':'查看申请','notifications:read':'接收课程通知','mobile:login':'登录安卓客户端',
  'users:read':'查询全校人员','users:create':'添加学生账号'
}
export const bundles = [['schedule:read','classes:read'],['roster:enroll','roster:status']]
export const keyOf = row => row.area ? row.area + ':' + row.action_code : 'work:link:' + row.id
export const classroomRight = code => code.startsWith('attendance:') || code.startsWith('roster:') ||
  ['schedule:edit','schedule:cancel','schedule:reschedule'].includes(code)
export const learnerRight = code => code.startsWith('student:') || code==='profile:face'
export function missing(codes) {
  for (const code of codes) {
    for (const parent of needs[code] || []) if (!codes.has(parent)) return {code,parent}
  }
}
// Never add a missing grant, including when reading old, incomplete roles.
export function usable(codes) {
  const result = new Set(codes)
  let issue
  while ((issue=missing(result))) result.delete(issue.code)
  return result
}

export function nodes(links) {
  const map=new Map(links.map(link=>[keyOf(link),link]))
  const parts=new Map(bundles.flatMap(group=>group.map(code=>[code,group])))
  return links.flatMap(link=>{
    const code=keyOf(link), group=parts.get(code)||[code]
    if (group[0]!==code) return []
    const parents=group.flatMap(item=>needs[item]||[])
      .map(p=>parts.get(p)?.[0]||p).filter(p=>p!==code)
    return [{
      ...link, code, keys:group, ids:group.map(item=>map.get(item)?.id),
      title:labels[code]||link.op, parents:[...new Set(parents)]
    }]
  })
}
