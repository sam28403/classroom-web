<script setup>
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import RequestPanel from '@/components/RequestPanel.vue'
import UserManagement from '@/components/UserManagement.vue'
import CourseNotifications from '@/components/CourseNotifications.vue'
import SiteHeader from '@/components/SiteHeader.vue'
import CourseEditor from '@/components/CourseEditor.vue'
import CourseCard from '@/components/CourseCard.vue'
import CourseDetails from '@/components/CourseDetails.vue'
import AttendancePanel from '@/components/AttendancePanel.vue'
import AccountSettings from '@/components/AccountSettings.vue'
import StudentEnrollmentDialog from '@/components/StudentEnrollmentDialog.vue'
import AccessPanel from '@/components/AccessPanel.vue'
import ExtraActions from '@/components/ExtraActions.vue'
import CreateAccount from '@/components/CreateAccount.vue'
import { user, can, loadUser } from '@/auth.js'
import api from '@/api.js'
import { courseClassLabel, dateKey, formatDate, formatTime, roleNames, statusNames } from '@/dashboard.js'

const route = useRoute(), router = useRouter()
const loading = ref(false), error = ref(''), saving = ref(false), search = ref('')
const classes = ref([]), sessions = ref([]), users = ref([]), logs = ref([]), records = ref([]), tasks = ref([])
const editor = ref(false), selectedCourse = ref(null), selectedSession = ref(null), details = ref(null)
const enrollment = ref(false), targetClass = ref(null)
const launch = ref(false), launchClass = ref(null), duration = ref(15), lateMinutes = ref(5)
const clock = ref(Date.now()), timer = setInterval(() => { clock.value = Date.now() }, 30000)
onUnmounted(() => { clearInterval(timer); clearInterval(attendanceTimer); version++ })
const role = computed(() => user.value?.role)
const admin = computed(() => can('access:manage'))
const teaching = computed(() => ['attendance:read','attendance:create','roster:enroll','schedule:create'].some(can))
const personal = computed(() => can('student:available') || can('student:records'))
const availableTasks = ref([])
const work = ref([]), revision = ref(0), panel = ref(null)
const menus = computed(() => [
  { id: '', label: '控制面板', symbol: '▦' },
  ...(can('users:read') || can('users:create') ? [{ id:'users', label:'用户管理', symbol:'♙' }] : []),
  ...(can('access:manage') ? [{ id:'access', label:'权限管理', symbol:'⚿' }] : []),
  ...(can('schedule:read') ? [{ id:'courses', label:admin.value?'课程管理':'课程列表', symbol:'▤' }] : []),
  ...(can('attendance:read')||can('student:records') ? [{ id:'attendance', label:'考勤记录', symbol:'◷' }] : []),
  ...(can('requests:read') ? [{ id:'requests', label:can('requests:approve')?'申请审核':'我的申请', symbol:'✓' }] : []),
  ...(can('courses:catalog')||work.value.length ? [{ id:'work', label:work.value.length?'扩展功能':'课程目录',symbol:'☷' }] : []),
  { id:'settings', label:'设置', symbol:'⚙' },
])
const section = computed(() => String(route.params.section || ''))
const pageTitle = computed(() => menus.value.find((m) => m.id === section.value)?.label)
const navigate = (id = '') => router.push('/dashboard' + (id ? `/${id}` : ''))
const activeClasses = computed(() => classes.value.filter((c) => c.status === 'active'))
const managedClasses = computed(() => activeClasses.value.filter(c=>c.managed))
const today = computed(() => sessions.value.filter((s) => activeClasses.value.some((c) => c.id === s.teaching_class_id) && dateKey(s.start_at) === dateKey(clock.value)))
const ongoing = computed(() => today.value.filter((s) => Date.parse(s.start_at) <= clock.value && Date.parse(s.end_at) > clock.value))
const requests = ref([])
const pendingRequests = computed(() => requests.value.filter((r) => r.status === 'pending'))
const pendingCount = computed(() => pendingRequests.value.length)
const courseFor = (id) => classes.value.find((c) => c.id === id)
const scheduledClassIds = computed(() => new Set(sessions.value.map((session) => session.teaching_class_id)))
const nextSession = (id) => sessions.value.find((s) => s.teaching_class_id === id && Date.parse(s.end_at) > clock.value)
const shownClasses = computed(() => activeClasses.value.filter((c) => `${c.course_name} ${c.english_name || ''} ${c.name}`.toLowerCase().includes(search.value.toLowerCase())))
const shownUsers = computed(() => users.value.filter((u) => u.username.toLowerCase().includes(search.value.toLowerCase())))
const detailSessions = computed(() => sessions.value.filter((s) => s.teaching_class_id === details.value?.id))
const liveTasks = computed(() => tasks.value.filter((t) => t.status === 'active' && Date.parse(t.end_at) > clock.value))
const stats = computed(() => {
  if (admin.value) return [['注册用户',users.value.length],['待处理审批',pendingCount.value],['有效教学班',activeClasses.value.length],['今日课次',today.value.length]]
  const values=[]
  if (can('schedule:read')) values.push(['我的课程',activeClasses.value.length],['今日课次',today.value.length])
  if (can('attendance:read')) values.push(['未结束考勤',liveTasks.value.length])
  if (can('student:available')) values.push(['可签到任务',availableTasks.value.length])
  if (can('student:records')) values.push(['考勤记录',records.value.length])
  if (can('schedule:read') && teaching.value && !personal.value) values.push(['后续课次',sessions.value.filter(s=>Date.parse(s.start_at)>clock.value).length])
  return values
})
let version = 0
let attendanceLoading = false
const attendanceTimer = setInterval(async () => {
  if (!personal.value || document.hidden || loading.value || attendanceLoading) return
  const started = version
  attendanceLoading = true
  try {
    const [available, myRecords] = await Promise.all([allowed('student:available','/attendance-tasks/available'), allowed('student:records','/attendance/me')])
    if (started === version && personal.value) { availableTasks.value = available.items; records.value = myRecords.items }
  } catch (error) { if (error.status === 401) router.replace('/login') }
  finally { attendanceLoading = false }
}, 5000)
async function allowed(code,path,empty={items:[]}) {
  if(!can(code))return empty
  try{return await api(path)}catch(e){
    if(e.status!==403)throw e
    await loadUser()
    return empty
  }
}
async function reload(){
  await loadUser()
  await refresh()
}
async function assignAccount(id){
  await navigate('access')
  await nextTick()
  await panel.value?.assignAccount(id)
}
async function refresh() {
  const request = ++version
  if (!user.value) return
  loading.value = true; error.value = ''
  try {
    const [schedule,accounts,activity,history,staffTasks,myRecords,available,extra] = await Promise.all([
      allowed('schedule:read','/schedule',{classes:[],sessions:[]}),
      allowed('users:read','/users'),allowed('audit:read','/audit-logs?limit=8'),
      can('requests:approve')?allowed('requests:read','/requests'):{items:[]},
      !admin.value?allowed('attendance:read','/attendance-tasks'):{items:[]},
      allowed('student:records','/attendance/me'),allowed('student:available','/attendance-tasks/available'),
      api('/access/work'),
    ])
    if(request!==version)return
    classes.value=schedule.classes; sessions.value=schedule.sessions
    if(details.value)details.value=courseFor(details.value.id)||null
    users.value=accounts.items;logs.value=activity.items;requests.value=history.items
    tasks.value=staffTasks.items; availableTasks.value=available.items
    records.value=myRecords.items;work.value=extra.items;revision.value++
  } catch (e) { if (request === version) { error.value = e.message; if (e.status === 401) router.replace('/login') } } finally { if (request === version) loading.value = false }
}
watch(() => JSON.stringify([user.value?.id,user.value?.access]), () => {
  version++; work.value = []; requests.value = []; classes.value = []; sessions.value = []; users.value = []; logs.value = []; records.value = []; tasks.value = []; availableTasks.value = []
  editor.value = false; details.value = null; enrollment.value = false; launch.value = false
  if (!user.value) router.replace('/login'); else refresh()
}, { immediate: true })
watch(section, () => { search.value = '' })
// Watch the decision, not the menu objects rebuilt by the router's /me check.
watch(() => Boolean(user.value && !loading.value && !pageTitle.value), invalid => {
  if (invalid) router.replace('/dashboard')
}, { immediate:true })
const accessTimer=setInterval(()=>{ if(user.value&&!document.hidden)loadUser().catch(()=>{}) },20000)
onUnmounted(()=>clearInterval(accessTimer))
async function execute(fn, message) {
  if (saving.value) return false
  saving.value = true
  try { await fn(); ElMessage.success(message); await refresh(); return true } catch (e) { ElMessage.error(e.message); return false } finally { saving.value = false }
}
async function changeAccountStatus(user, status) {
  const action = status === 'active' ? '启用' : '停用'
  try {
    await ElMessageBox.confirm(`确定${action}账号「${user.username}」？`, '确认账户操作', { type: 'warning' })
  } catch { return }
  await execute(() => api(`/users/${user.id}`, {
    method: 'PATCH', body: JSON.stringify({ status }),
  }), '账户状态已更新')
}
async function cancelCourse(c) {
  let reason
  try { reason = (await ElMessageBox.prompt('请输入取消原因', '申请取消课程', { inputValidator: v => !!v?.trim() || '请填写原因' })).value } catch { return }
  if (await execute(() => api(`/scheduled-courses/${c.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }), '取消课程申请已提交')) details.value = null
}
function edit(c = null, s = null) { selectedCourse.value = c; selectedSession.value = s; editor.value = true }
async function archive(c) {
  try { await ElMessageBox.confirm('确认归档该教学班？', '归档教学班', { type: 'warning' }) } catch { return }
  if (await execute(() => api(`/teaching-classes/${c.id}`, { method: 'DELETE' }), '已归档')) details.value = null
}
function addStudent(c = null) {
  if (!managedClasses.value.length) return ElMessage.warning('还没有可管理的教学班，请联系管理员分配班级或等待开课审批。')
  targetClass.value = c?.id || managedClasses.value[0]?.id || null
  enrollment.value = true
}
function launchTask(course = null) {
  if (!managedClasses.value.length) return ElMessage.warning('还没有可管理的教学班，请联系管理员分配班级或等待开课审批。')
  launchClass.value = course?.id || managedClasses.value[0]?.id || null; launch.value = true }
async function createTask() {
  if (!launchClass.value || !duration.value || lateMinutes.value == null || lateMinutes.value > duration.value) return ElMessage.warning('请检查课程和签到时间设置')
  const start = Date.now()
  if (await execute(() => api('/attendance-tasks', { method: 'POST', body: JSON.stringify({ teaching_class_id: launchClass.value, start_at: new Date(start).toISOString(), late_at: new Date(start + lateMinutes.value * 60000).toISOString(), end_at: new Date(start + duration.value * 60000).toISOString() }) }), '考勤已开始')) launch.value = false
}
</script>

<template>
  <el-container class="app-layout dashboard-layout" direction="vertical">
    <SiteHeader />
    <div v-if="user" class="workspace">
      <aside class="sidebar">
        <div class="profile"><el-avatar :size="80" :src="user.avatar || undefined">{{ user.username.slice(0, 1).toUpperCase() }}</el-avatar><strong>{{ user.username }}</strong><el-tag size="small" effect="plain">{{ roleNames[role] }}</el-tag></div>
        <el-menu :default-active="section || 'overview'" @select="navigate($event === 'overview' ? '' : $event)"><el-menu-item v-for="m in menus" :key="m.id" :index="m.id || 'overview'"><span class="menu-symbol" aria-hidden="true">{{ m.symbol }}</span>{{ m.label }}</el-menu-item></el-menu>
        <div class="sidebar-caption">SAM-LAB CLASSROOM<br><span>让每一堂课井然有序</span></div>
      </aside>
      <main v-loading="loading" class="dashboard-main">
        <div class="page-heading"><div><el-breadcrumb separator="/"><el-breadcrumb-item>{{ roleNames[role] }}工作台</el-breadcrumb-item><el-breadcrumb-item>{{ pageTitle }}</el-breadcrumb-item></el-breadcrumb><h1>{{ pageTitle }}</h1><p>{{ formatDate(clock) }}</p></div><div class="heading-actions"><el-button :loading="loading" @click="reload">刷新</el-button><el-button v-if="can('schedule:create')" type="primary" @click="edit()">＋ 添加课程</el-button></div></div>
        <el-alert v-if="error" :title="error" type="error" show-icon :closable="false" class="section-gap"><template #default><el-button link type="primary" @click="refresh">重新加载</el-button></template></el-alert>
        <template v-if="!section">
          <el-alert v-if="!user.access?.codes?.length" title="暂未分配功能权限，请联系管理员。" type="info" :closable="false"/>
          <template v-if="admin">
            <el-card shadow="never" class="important-card"><template #header><div class="section-heading"><h2>重要信息</h2><el-tag :type="pendingCount ? 'warning' : 'success'">{{ pendingCount ? `${pendingCount} 项待处理` : '暂无待办' }}</el-tag></div></template>
              <RequestPanel admin :requests="pendingRequests" title="待处理申请" @changed="refresh" />
              <el-button link type="primary" @click="navigate('requests')">查看全部申请与审核历史</el-button>
            </el-card>
          </template>
          <template v-else>
            <div v-if="can('schedule:read')" class="section-heading"><h2>{{ teaching && !personal ? '正在进行的课程' : '今日课程' }}</h2><el-button link type="primary" @click="navigate('courses')">全部课程 →</el-button></div>
            <div v-if="can('schedule:read') && (teaching && !personal ? ongoing : today).length" class="course-grid section-gap"><CourseCard v-for="s in (teaching && !personal ? ongoing : today)" :key="s.id" :course="courseFor(s.teaching_class_id)" :session="s" :now="clock" today @details="details = $event" /></div>
            <el-card v-else-if="can('schedule:read')" shadow="never" class="section-gap"><el-empty :description="teaching && !personal ? '当前没有正在进行的课程' : '今天暂无课程安排'" :image-size="80"><el-button v-if="can('schedule:create')" type="primary" @click="edit()">添加课程</el-button><el-button v-else @click="navigate('courses')">查看我的课程</el-button></el-empty></el-card>
            <el-card v-if="teaching" class="section-gap" shadow="never"><template #header><h2>快速开始</h2></template><div class="quick-actions"><el-button v-if="can('attendance:create') && can('schedule:read')" type="primary" plain @click="launchTask">发起人脸考勤</el-button><el-button v-if="can('attendance:manual') && can('attendance:read')" type="primary" plain @click="navigate('attendance')">人工登记 / 补签</el-button><el-button v-if="can('schedule:create')" type="primary" plain @click="edit()">添加课程</el-button><el-button v-if="can('roster:enroll') && can('schedule:read')" type="primary" plain @click="addStudent()">添加学生</el-button><el-button v-if="can('attendance:read')" @click="navigate('attendance')">{{can('attendance:review')?'考勤与异常复核':'查看考勤任务'}}</el-button></div></el-card>
            <el-card v-if="can('student:available')" class="section-gap" shadow="never"><template #header><h2>考勤提醒</h2></template><el-alert :title="availableTasks.length ? `当前有 ${availableTasks.length} 个可签到任务，请使用 Android 端签到` : '当前没有可签到任务'" type="info" :closable="false" show-icon /><el-button v-if="can('student:records')" class="section-gap" @click="navigate('attendance')">查看个人考勤记录</el-button></el-card>
          </template>
          <div v-if="stats.length" class="stats-grid section-gap"><el-card v-for="[label, value] in stats" :key="label" shadow="never"><el-statistic :title="label" :value="value" /></el-card></div>
          <el-card v-if="admin" shadow="never" class="section-gap"><template #header><h2>最近系统活动</h2></template><el-table :data="logs" empty-text="暂无操作记录"><el-table-column prop="action" label="操作" /><el-table-column prop="resource_type" label="资源" /><el-table-column prop="actor_id" label="操作人 ID" width="110" /><el-table-column label="时间"><template #default="{ row }">{{ dateKey(row.created_at) }} {{ formatTime(row.created_at) }}</template></el-table-column></el-table></el-card>
          <el-card v-if="teaching && !admin && can('schedule:read')" shadow="never" class="section-gap"><template #header><h2>今日课程安排</h2></template><el-table :data="today" empty-text="今天暂无课次"><el-table-column label="课程"><template #default="{ row }">{{ courseFor(row.teaching_class_id)?.course_name }}</template></el-table-column><el-table-column label="时间"><template #default="{ row }">{{ formatTime(row.start_at) }}–{{ formatTime(row.end_at) }}</template></el-table-column><el-table-column prop="location" label="地点" /><el-table-column label="操作"><template #default="{ row }"><el-button link type="primary" @click="details = courseFor(row.teaching_class_id)">{{can('schedule:reschedule') && courseFor(row.teaching_class_id)?.managed?'查看 / 调课':'查看'}}</el-button></template></el-table-column></el-table></el-card>
        </template>
        <el-card v-if="section === 'users' && (can('users:read') || can('users:create'))" shadow="never"><template #header><div class="section-heading"><h2>账户列表</h2><CreateAccount v-if="can('users:create')" @changed="refresh"/><el-input v-if="can('users:read')" v-model="search" class="search-input" placeholder="搜索账号"  clearable /></div></template><el-table v-if="can('users:read')" :data="shownUsers" empty-text="暂无用户"><el-table-column prop="username" label="账号" /><el-table-column label="身份"><template #default="{ row }">{{ roleNames[row.role] }}</template></el-table-column><el-table-column label="状态"><template #default="{ row }"><el-tag :type="row.status === 'active' ? 'success' : 'warning'">{{ statusNames[row.status] }}</el-tag></template></el-table-column><el-table-column v-if="can('users:assign')||can('users:status')" label="操作" min-width="160"><template #default="{ row }">
          <el-button v-if="row.role!=='admin' && can('users:assign')" link type="primary" @click="assignAccount(row.id)">分配角色</el-button>
          <el-button
          v-if="can('users:status') && row.role !== 'admin' && row.status !== 'pending'" link
          :type="row.status === 'active' ? 'danger' : 'primary'" :disabled="saving"
          @click="changeAccountStatus(row, row.status === 'active' ? 'disabled' : 'active')"
        >{{ row.status === 'active' ? '停用' : '启用' }}</el-button></template></el-table-column></el-table></el-card>
        <template v-if="section === 'courses' && can('schedule:read')">
          <div class="section-heading">
            <h2>{{ !teaching && !admin ? '我的课程' : '教学班与课程安排' }}</h2>
            <el-input v-model="search" class="search-input" placeholder="搜索课程或教学班" clearable />
          </div>
          <div class="course-grid section-gap">
            <CourseCard
              v-for="course in shownClasses" :key="course.id" :course="course"
              :session="nextSession(course.id)" :now="clock"
              :has-scheduled-sessions="scheduledClassIds.has(course.id)"
              @details="details = $event"
            />
          </div>
          <el-empty v-if="!shownClasses.length" :description="search ? '没有匹配的课程' : '暂无课程，添加课程或联系教师加入教学班'" />
        </template>
        <AccessPanel ref="panel" v-if="section==='access' && can('access:manage')" :accounts="users" :revision="revision" @changed="reload"/>
        <ExtraActions v-if="section==='work'" :key="revision" :items="work"/>
        <AttendancePanel v-if="section === 'attendance' && (can('student:records') || can('attendance:read'))" :key="JSON.stringify(user.access)" :tasks="tasks" :records="records" @refresh="refresh" />
        <RequestPanel
          v-if="section === 'requests' && can('requests:read')" :admin="can('requests:approve')" 
          :requests="can('requests:approve') ? requests : null" @changed="refresh"
        />
        <UserManagement v-if="section === 'users' && can('users:read')" :accounts="users" @changed="refresh" />
        <CourseNotifications v-if="can('notifications:read')" :key="user.id" @changed="refresh" />
        <AccountSettings v-if="section === 'settings'" />
      </main>
    </div>
    <CourseEditor v-model="editor" :course="selectedCourse" :session="selectedSession" @saved="refresh" />
    <CourseDetails
      :course="details" :sessions="detailSessions" :now="clock" :busy="saving"
      @close="details = null" @edit="edit(details, $event)" @add-student="addStudent(details)"
      @launch="launchTask(details)" @cancel="cancelCourse(details)" @archive="archive(details)" @changed="refresh"
    />
    <StudentEnrollmentDialog
      v-model="enrollment" :classes="managedClasses" :initial-class-id="targetClass" @saved="refresh"
    />
    <el-dialog v-model="launch" title="发起考勤" width="min(480px, 94vw)" :close-on-click-modal="false"><el-form label-position="top"><el-form-item label="课程 / 教学班"><el-select v-model="launchClass" placeholder="请选择课程"><el-option v-for="c in managedClasses" :key="c.id" :value="c.id" :label="courseClassLabel(c)" /></el-select></el-form-item><el-form-item label="签到时长（分钟）"><el-input-number v-model="duration" :min="1" :max="180" :precision="0" /></el-form-item><el-form-item label="开始后多少分钟记为迟到"><el-input-number v-model="lateMinutes" :min="0" :max="duration || 180" :precision="0" /></el-form-item><el-alert title="确认后立即开始考勤" type="info" :closable="false" /></el-form><template #footer><el-button :disabled="saving" @click="launch = false">取消</el-button><el-button type="primary" :loading="saving" @click="createTask">开始考勤</el-button></template></el-dialog>
  </el-container>
</template>

<style scoped>
.dashboard-layout { background: var(--el-bg-color-page); color: var(--el-text-color-primary); }
.workspace { display: flex; flex: 1; min-height: calc(100vh - 50px); }.sidebar { width: 220px; flex: 0 0 220px; background: var(--el-bg-color); border-right: 1px solid var(--el-border-color-light); display: flex; flex-direction: column; }
.profile { padding: 32px 16px 26px; display: flex; flex-direction: column; align-items: center; gap: 12px; }.profile .el-avatar { background: var(--el-color-primary-light-8); color: var(--el-color-primary); font-size: 28px; }.profile strong { overflow-wrap: anywhere; font-size: 18px; }.el-menu { border-right: 0; }.el-menu-item { margin: 4px 12px; border-radius: var(--el-border-radius-base); height: 48px; }.el-menu-item.is-active { background: var(--el-color-primary-light-9); }.menu-symbol { width: 30px; font-size: 20px; }.sidebar-caption { margin-top: auto; padding: 32px 24px; color: var(--el-text-color-secondary); font-size: 11px; line-height: 2; letter-spacing: 1px; }.sidebar-caption span { letter-spacing: 0; }
.dashboard-main { min-width: 0; flex: 1; padding: 30px 36px 48px; max-width: 1600px; }.page-heading { display: flex; align-items: center; justify-content: space-between; gap: 20px; margin-bottom: 28px; }.page-heading h1 { font-size: 26px; margin: 16px 0 8px; }.page-heading p { color: var(--el-text-color-secondary); margin: 0; font-size: 13px; }.heading-actions { display: flex; }h2 { font-size: 18px; margin: 0; font-weight: 600; }.stats-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 18px; }.stats-grid :deep(.el-statistic__content) { font-size: 30px; margin-top: 8px; }.section-gap { margin-top: 24px; }.section-heading { display: flex; justify-content: space-between; align-items: center; gap: 12px; }.course-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; }.muted { color: var(--el-text-color-secondary); font-size: 13px; line-height: 1.8; }.quick-actions { display: flex; gap: 12px; flex-wrap: wrap; }.quick-actions .el-button { margin: 0; min-height: 42px; }.search-input { max-width: 260px; }.important-card { border-top: 3px solid var(--el-color-primary); }
@media(max-width:1100px) { .dashboard-main { padding: 24px; }.sidebar { width: 185px; flex-basis: 185px; }.stats-grid { gap: 10px; }.course-grid { grid-template-columns: 1fr; } }
@media(max-width:700px) { .workspace { flex-direction: column; }.sidebar { width: 100%; flex-basis: auto; }.profile { flex-direction: row; padding: 14px 18px; }.profile :deep(.el-avatar) { width: 36px; height: 36px; font-size: 18px; }.sidebar-caption { display: none; }.el-menu { display: flex; overflow-x: auto; }.el-menu-item { margin: 0; padding: 0 14px; flex-shrink: 0; }.menu-symbol { display: none; }.dashboard-main { padding: 20px 14px; }.stats-grid { grid-template-columns: repeat(2, minmax(0,1fr)); }.page-heading { flex-wrap: wrap; }.page-heading h1 { font-size: 23px; }.section-heading { flex-wrap: wrap; }.search-input { max-width: 100%; } }
</style>
