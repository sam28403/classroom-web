<script setup>
import { can } from '@/auth.js'
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import api, { downloadFile } from '@/api.js'
import { dateKey, formatTime, statusNames } from '@/dashboard.js'
const props = defineProps({ tasks: Array, records: Array })
const emit = defineEmits(['refresh'])
const selected = ref(null), rows = ref([]), busy = ref(false), loading = ref(false), error = ref('')
const manual = ref(false), members = ref([]), student = ref(null), status = ref('present'), reason = ref('')
const reviewRow = ref(null)
const manualTask = ref(null), refreshing = ref(false), exporting = ref(null)
const exportingCsv = ref(false)
const adminTasks = ref([]), adminLoading = ref(false), adminError = ref('')
const visibleTasks = computed(() => can('access:manage') ? adminTasks.value : props.tasks)
const search = ref(''), filter = ref(''), updatedAt = ref(null)
const filteredRows = computed(() => rows.value.filter(row => (!filter.value || row.status === filter.value || (filter.value === 'present' && row.status === 'manual'))
  && `${row.name} ${row.student_no}`.includes(search.value.trim())))
const summary = computed(() => {
  const count = state => rows.value.filter(row => state.includes(row.status)).length
  return [['应到', rows.value.length], ['已签到', count(['present', 'late', 'manual'])], ['未签到', count(['unrecorded'])], ['迟到', count(['late'])], ['待复核', count(['exception'])], ['缺勤', count(['absent'])], ['请假', count(['leave'])]]
})
const live = computed(() => {
  const task = visibleTasks.value.find(t => t.id === selected.value?.id) || selected.value
  return task && task.status !== 'ended'
})
let timer, version = 0, manualVersion = 0, disposed = false
function taskStatus(task) {
  if (task.status === 'ended') {
    if (task.end_reason === 'archived') return '归档中止'
    return task.end_reason === 'completed' ? '已结束' : '结束原因未知'
  }
  if (task.status !== 'active') return statusNames[task.status]
  return Date.parse(task.end_at) <= Date.now() ? '已过期，待结束' : '开放中'
}
async function loadAdminTasks() {
  if (adminLoading.value) return
  adminLoading.value = true
  adminError.value = ''
  try { adminTasks.value = (await api('/attendance-tasks')).items }
  catch (e) { adminError.value = e.message }
  finally { adminLoading.value = false }
}
onMounted(() => {
  if (can('access:manage')) { loadAdminTasks(); return }
  if (!can('attendance:read')) return
  timer = setInterval(() => {
    if (!document.hidden && selected.value && live.value && !busy.value && !refreshing.value && !manual.value) view(selected.value, true)
  }, 5000)
})
onUnmounted(() => { disposed = true; version++; manualVersion++; clearInterval(timer) })
async function view(task, quiet = false) {
  if (!task) return
  const changed = selected.value?.id !== task.id
  selected.value = task
  if (changed) { manualVersion++; rows.value = []; search.value = ''; filter.value = ''; updatedAt.value = null }
  error.value = ''; refreshing.value = true; if (!quiet) loading.value = true
  const request = ++version
  try {
    const data = await api(`/attendance-tasks/${task.id}/records`)
    if (!disposed && request === version) { rows.value = data.items; updatedAt.value = new Date().toLocaleTimeString('zh-CN') }
  } catch (e) { if (!disposed && request === version) error.value = e.message }
  finally { if (!disposed && request === version) { loading.value = false; refreshing.value = false } }
}
async function saveReport(path, contentType, filename) {
  const file = await downloadFile(path, contentType)
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  try { link.click() }
  finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
async function exportReport(task) {
  if (exporting.value !== null) return
  exporting.value = task.id
  try {
    await saveReport(`/attendance-tasks/${task.id}/report.html`, 'text/html', `attendance-${task.id}.html`)
  } catch (e) { ElMessage.error(`导出 HTML 失败：${e.message}`) }
  finally { exporting.value = null }
}
async function exportClassCsv() {
  const classId = selected.value?.teaching_class_id
  if (!classId || exportingCsv.value) return
  exportingCsv.value = true
  try {
    await saveReport(`/reports/teaching-classes/${classId}?format=csv`, 'text/csv', `attendance-${classId}.csv`)
  } catch (e) { ElMessage.error(`导出 CSV 失败：${e.message}`) }
  finally { exportingCsv.value = false }
}
async function changeStatus(task) {
  if (busy.value) return
  busy.value=true
  try {
    const status=task.status==='paused'?'active':'paused'
    await api('/attendance-tasks/'+task.id,{method:'PATCH',body:JSON.stringify({status})})
    ElMessage.success(status==='active'?'考勤已恢复':'考勤已暂停')
    emit('refresh')
  } catch(e){ElMessage.error(e.message)} finally {busy.value=false}
}
async function end(task) {
  try { await ElMessageBox.confirm('未签到学生将被记为缺勤；已记录的异常仍需人工复核。结束后无法重新开启。', '结束考勤', { type: 'warning' }) } catch { return }
  busy.value = true
  try { await api(`/attendance-tasks/${task.id}/end`, { method: 'POST', body: '{}' }); ElMessage.success('考勤已结束'); emit('refresh'); if (selected.value?.id === task.id) await view({ ...task, status: 'ended', end_reason: 'completed' }) } catch (e) { ElMessage.error(e.message) } finally { busy.value = false }
}
async function openManual(row = null, studentId = null) {
  const task = selected.value
  if (!task || busy.value) return
  const request = ++manualVersion
  if (!row) {
    try {
      const data = await api(`/teaching-classes/${task.teaching_class_id}/enrollments`)
      if (disposed || request !== manualVersion || selected.value?.id !== task.id || busy.value) return
      members.value = data.items.filter((m) => m.status === 'active')
    } catch (e) {
      if (!disposed && request === manualVersion) ElMessage.error(e.message)
      return
    }
  }
  manualTask.value = task.id
  reviewRow.value = row; reason.value = ''; status.value = 'present'
  student.value = studentId
  manual.value = true
}
async function save() {
  if (busy.value) return
  if ((!reviewRow.value && !student.value) || !reason.value.trim()) return ElMessage.warning('请选择学生并填写原因')
  busy.value = true
  try {
    await api(reviewRow.value ? `/attendance-records/${reviewRow.value.id}/review` : `/attendance-tasks/${manualTask.value}/manual`, { method: reviewRow.value ? 'PATCH' : 'POST', body: JSON.stringify({ student_id: student.value, status: status.value, reason: reason.value }) })
    ElMessage.success('考勤记录已保存'); manual.value = false; await view(selected.value); emit('refresh')
  } catch (e) { ElMessage.error(e.message) } finally { busy.value = false }
}
</script>
<template>
  <el-card shadow="never">
    <template #header><h2>{{ !can('attendance:read') ? '个人考勤记录' : can('access:manage') ? '已结束考勤' : '考勤任务' }}</h2></template>
    <div v-if="can('access:manage')" class="admin-attendance-actions">
      <el-button :loading="adminLoading" @click="loadAdminTasks">刷新考勤</el-button>
      <el-alert v-if="adminError" :title="`加载考勤失败：${adminError}`" type="error" :closable="false" show-icon />
    </div>
    <el-table v-if="can('attendance:read')" v-loading="adminLoading" :data="visibleTasks" :empty-text="can('access:manage') ? '暂无已结束考勤' : '尚未发起考勤'">
      <el-table-column prop="course_name" label="课程" min-width="140" />
      <el-table-column prop="class_name" label="教学班" min-width="120" />
      <el-table-column label="开始时间" min-width="160">
        <template #default="{ row }">{{ dateKey(row.start_at) }} {{ formatTime(row.start_at) }}</template>
      </el-table-column>
      <el-table-column label="状态" min-width="130">
        <template #default="{ row }">{{ taskStatus(row) }}</template>
      </el-table-column>
      <el-table-column label="操作" min-width="190">
        <template #default="{ row }">
          <el-button v-if="can('attendance:records')" link type="primary" @click="view(row)">{{ can('attendance:review') ? '记录 / 复核' : '查看记录' }}</el-button>
          <el-button v-if="can('attendance:status') && row.status!=='ended' && Date.parse(row.end_at)>Date.now()" link :disabled="busy" @click="changeStatus(row)">{{row.status==='paused'?'恢复':'暂停'}}</el-button>
          <el-button v-if="can('attendance:export') && row.status === 'ended' && row.end_reason === 'completed'" link type="primary" :disabled="exporting !== null" :loading="exporting === row.id" @click="exportReport(row)">导出 HTML</el-button>
          <el-button v-else-if="can('attendance:end') && row.status !== 'ended'" link type="danger" :disabled="busy" @click="end(row)">结束</el-button>
        </template>
      </el-table-column>
    </el-table>
    <h3 v-if="can('attendance:read') && can('student:records')">个人考勤记录</h3>
    <el-table v-if="can('student:records')"  :data="records" empty-text="暂无考勤记录">
      <el-table-column prop="name" label="教学班" />
      <el-table-column label="状态"><template #default="{ row }"><el-tag :type="row.status === 'absent' ? 'danger' : ['late','exception'].includes(row.status) ? 'warning' : ['present','manual'].includes(row.status) ? 'success' : 'info'">{{ statusNames[row.status] }}</el-tag></template></el-table-column>
      <el-table-column label="记录时间"><template #default="{ row }">{{ row.checked_at ? dateKey(row.checked_at) + ' ' + formatTime(row.checked_at) : '—' }}</template></el-table-column>
    </el-table>
    <el-dialog :model-value="can('attendance:read') && !!selected" :title="can('attendance:review') ? '考勤记录与复核' : '考勤记录'" width="min(1100px, 96vw)" :close-on-click-modal="false" @close="selected = null; manual = false; version++; manualVersion++; refreshing = false; loading = false">
    <template v-if="selected">
    <div class="record-heading">
      <h3>任务 #{{ selected.id }}，考勤记录</h3>
      <div class="record-actions">
        <el-button :disabled="loading" @click="view(selected)">刷新名单</el-button>
        <el-button v-if="can('attendance:summary')" :loading="exportingCsv" :disabled="exportingCsv" @click="exportClassCsv">
          {{ exportingCsv ? '正在导出 CSV' : '导出本班考勤 CSV' }}
        </el-button>
        <el-button v-if="can('attendance:manual') && can('roster:read')" type="primary" plain :disabled="busy" @click="openManual()">人工登记 / 请假</el-button>
      </div>
    </div>
    <template v-if="selected">
      <p class="note">{{ live ? '名单每 5 秒自动刷新。' : `${taskStatus(selected)}。` }} {{ updatedAt ? `最近更新：${updatedAt}` : '' }}</p>
      <div class="attendance-summary"><span v-for="[label, count] in summary" :key="label">{{ label }} <strong>{{ count }}</strong></span></div>
      <div class="record-filters"><el-input v-model="search" placeholder="搜索姓名或学号" clearable aria-label="搜索学生" /><el-select v-model="filter" placeholder="全部状态" clearable aria-label="筛选签到状态"><el-option v-for="state in ['unrecorded','present','late','exception','absent','leave']" :key="state" :value="state" :label="statusNames[state]" /></el-select></div>
    </template>
    <el-alert v-if="error" type="error" :title="error" :closable="false"><template #default><el-button link @click="view(selected)">重试</el-button></template></el-alert>
    <el-table  v-loading="loading" :data="filteredRows" empty-text="暂无考勤记录"><el-table-column prop="name" label="学生" min-width="130" /><el-table-column prop="student_no" label="学号" min-width="100" /><el-table-column label="状态" min-width="100"><template #default="{ row }"><el-tag :type="row.status === 'absent' ? 'danger' : ['late','exception'].includes(row.status) ? 'warning' : ['present','manual'].includes(row.status) ? 'success' : 'info'">{{ statusNames[row.status] }}</el-tag></template></el-table-column><el-table-column label="记录时间" min-width="160"><template #default="{ row }">{{ row.checked_at ? `${dateKey(row.checked_at)} ${formatTime(row.checked_at)}` : '—' }}</template></el-table-column><el-table-column v-if="can('attendance:review') || can('attendance:manual')" label="复核" width="90"><template #default="{ row }"><el-button v-if="row.id && can('attendance:review')" link type="primary"  :disabled="busy" @click="openManual(row)">复核</el-button><el-button v-else-if="!row.id && can('attendance:manual') && can('roster:read')" link type="primary" :disabled="busy" @click="openManual(null, row.student_id)">登记</el-button></template></el-table-column></el-table>
    </template>
    </el-dialog>
    <el-dialog v-model="manual" :title="reviewRow ? '复核考勤记录' : '人工登记 / 请假'" width="min(480px, 94vw)" :close-on-click-modal="false"><el-form label-position="top"><el-form-item v-if="!reviewRow" label="学生" required><el-select v-model="student" placeholder="选择学生"><el-option v-for="m in members" :key="m.student_id" :value="m.student_id" :label="`${m.name} (${m.student_no})`" /></el-select></el-form-item><p v-else>{{ reviewRow.name }}，当前：{{ statusNames[reviewRow.status] }}</p><el-form-item label="登记状态"><el-select v-model="status"><el-option v-for="s in ['present', 'late', 'leave', 'absent', 'exception']" :key="s" :value="s" :label="statusNames[s]" /></el-select></el-form-item><el-form-item label="原因" required><el-input v-model="reason" type="textarea" maxlength="500" show-word-limit /></el-form-item></el-form><template #footer><el-button :disabled="busy" @click="manual = false">取消</el-button><el-button type="primary" :loading="busy" @click="save">保存记录</el-button></template></el-dialog>
  </el-card>
</template>
<style scoped>.attendance-summary,.record-filters { display: flex; flex-wrap: wrap; gap: 16px; margin: 16px 0; }.attendance-summary span { padding: 12px; background: var(--el-fill-color-light); border-radius: 6px; }.record-filters .el-input { width: 240px; }.record-filters .el-select { width: 160px; }h2 { margin: 0; font-size: 18px; }.record-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-top: 24px; }h3 { font-size: 16px; }.note { color: var(--el-text-color-secondary); line-height: 1.7; font-size: 13px; }
.admin-attendance-actions { display: grid; justify-items: start; gap: 8px; margin-bottom: 12px; }
.record-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.record-actions .el-button { margin: 0; }
</style>
