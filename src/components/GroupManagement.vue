<script setup>
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { user } from '@/auth.js'
import api from '@/api.js'

const props = defineProps({ accounts: Array })
const emit = defineEmits(['changed'])
const groups = ref([])
const permissions = ref([])
const filter = ref('all')
const search = ref('')
const members = ref([])
const destination = ref('')
const editing = ref(null)
const editorOpen = ref(false)
const busy = ref(false)
const error = ref('')
const labels = {
  users: '用户管理', courses: '课程管理', members: '班级成员',
  attendance: '考勤管理', review: '申请审核', personal: '个人功能',
}
const categories = computed(() => Object.entries(labels).map(([key, label]) => ({
  label, options: permissions.value.filter(p => p.code.startsWith(key + '.')),
})))
const accounts = computed(() => props.accounts.filter(account => {
  const matches = filter.value === 'all' || (account.group_id ?? 'none') === filter.value
  return matches && [account.name, account.username].some(value => value?.toLowerCase().includes(search.value.trim().toLowerCase()))
}))
const required = computed(() => {
  const codes = editing.value?.permissions || []
  return new Set(permissions.value.filter(p => codes.includes(p.code)).flatMap(p => p.requires))
})

function includeDependencies() {
  const codes = new Set(editing.value.permissions)
  for (const code of codes) {
    const permission = permissions.value.find(item => item.code === code)
    for (const dependency of permission.requires) codes.add(dependency)
  }
  editing.value.permissions = [...codes]
}

async function load() {
  error.value = ''
  try {
    const [list, catalog] = await Promise.all([api('/groups'), api('/permissions')])
    groups.value = list.items
    permissions.value = catalog.items
  } catch (cause) { error.value = cause.message }
}
onMounted(load)
defineExpose({ load })

function edit(group) {
  editing.value = group ? { ...group, permissions: [...group.permissions] } : { name: '', description: '', permissions: [] }
  editorOpen.value = true
}

async function submit(path, method, body, message) {
  if (busy.value) return
  busy.value = true
  try {
    const result = await api(path, { method, body: JSON.stringify(body) })
    editorOpen.value = false
    destination.value = ''
    members.value = []
    if (method === 'DELETE') filter.value = 'none'
    await load()
    emit('changed')
    ElMessage.success(message)
    if (result.deletionPending) ElMessage.warning('原人脸资料已停用，识别服务端仍有资料待清理')
  } catch (cause) { ElMessage.error(cause.message) }
  finally { busy.value = false }
}

function save() {
  const { id, name, description, permissions } = editing.value
  if (!name.trim()) return ElMessage.warning('请输入用户组名称')
  submit(id ? '/groups/' + id : '/groups', id ? 'PATCH' : 'POST',
    { name: name.trim(), description: description.trim(), permissions }, '已保存用户组')
}

const resetNotice = '换组会清空原组权限、学号或工号、班级、头像和个人业务记录入口，退出已选课程，归档负责的教学班并结束相关签到。'
async function remove(group) {
  try {
    await ElMessageBox.confirm(
      `删除「${group.name}」后，组内 ${group.member_count} 人将变为无国籍人士（未分组）。${resetNotice}`,
      '删除用户组', { type: 'warning', confirmButtonText: '删除用户组', cancelButtonText: '取消' })
  } catch { return }
  submit('/groups/' + group.id, 'DELETE', undefined, '已删除用户组，原成员已转为未分组')
}

async function move() {
  const target = destination.value === 'none' ? null : destination.value
  const ids = members.value.filter(u => u.group_id !== target).map(u => u.id)
  if (!ids.length) return ElMessage.warning('所选成员已在目标组')
  const label = groups.value.find(group => group.id === target)?.name ?? '无国籍人士（未分组）'
  try {
    await ElMessageBox.confirm(`将 ${ids.length} 人移至「${label}」？${resetNotice}`,
      '确认换组', { type: 'warning', confirmButtonText: '确认换组', cancelButtonText: '取消' })
  } catch { return }
  submit('/users/group', 'PATCH', { user_ids: ids, group_id: target }, '已更新用户组归属')
}

function showMembers(id) {
  filter.value = id
  search.value = ''
}
</script>

<template>
  <div class="group-management">
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
    <el-card shadow="never">
      <template #header>
        <div class="toolbar">
          <h2>用户组</h2>
          <el-button type="primary" :disabled="busy || !!error" @click="edit()">新建用户组</el-button>
        </div>
      </template>
      <el-table :data="groups" row-key="id">
        <el-table-column label="用户组名称" min-width="158">
          <template #default="{ row }">
            {{ row.name }} <el-tag v-if="row.builtin" type="info" size="small">内置</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="描述" min-width="150">
          <template #default="{ row }">{{ row.builtin ? '系统预设，权限固定' : row.description || '—' }}</template>
        </el-table-column>
        <el-table-column label="成员" width="94">
          <template #default="{ row }">
            <el-button link type="primary" @click="showMembers(row.id)">{{ row.member_count }} 人</el-button>
          </template>
        </el-table-column>
        <el-table-column label="操作" min-width="196">
          <template #default="{ row }">
            <el-button link @click="showMembers(row.id)">查看成员</el-button>
            <template v-if="!row.builtin">
              <el-button link type="primary" :disabled="busy" @click="edit(row)">编辑权限</el-button>
              <el-button link type="danger" :disabled="busy" @click="remove(row)">删除</el-button>
            </template>
          </template>
        </el-table-column>
      </el-table>
    </el-card>
    <el-card shadow="never">
      <template #header><h2>成员管理</h2></template>
      <div class="tools">
        <el-select v-model="filter" aria-label="按用户组筛选">
          <el-option label="全部用户" value="all" />
          <el-option label="无国籍人士（未分组）" value="none" />
          <el-option v-for="g in groups" :key="g.id" :value="g.id" :label="g.name" />
        </el-select>
        <el-input v-model="search" clearable placeholder="搜索姓名或账号" />
        <el-select v-model="destination" placeholder="选择目标组" aria-label="选择目标组">
          <el-option v-for="g in groups" :key="g.id" :value="g.id" :label="g.name" />
          <el-option label="无国籍人士（未分组）" value="none" />
        </el-select>
        <el-button type="primary" :disabled="busy || !destination || !members.length" @click="move">
          移动成员（{{ members.length }}）
        </el-button>
      </div>
      <el-table :data="accounts" row-key="id" @selection-change="members = $event">
        <el-table-column type="selection" width="48" :selectable="row => row.id !== user.id && row.status !== 'pending'" />
        <el-table-column prop="username" label="账号" min-width="128" />
        <el-table-column prop="name" label="姓名" min-width="110" />
        <el-table-column label="当前用户组" min-width="170">
          <template #default="{ row }">
            <el-tag :type="row.group_id ? 'primary' : 'warning'">{{ row.group_name ?? '无国籍人士（未分组）' }}</el-tag>
          </template>
        </el-table-column>
      </el-table>
      <p class="hint">当前登录账号和待审核教师无法换组。</p>
    </el-card>
    <el-dialog v-model="editorOpen" :title="editing?.id ? '编辑用户组权限' : '新建用户组'" width="min(680px, 94vw)" :close-on-click-modal="false">
      <el-form v-if="editing" label-position="top" @submit.prevent="save">
        <el-form-item label="用户组名称" required>
          <el-input v-model="editing.name" maxlength="50" placeholder="例如：教务助理" />
        </el-form-item>
        <el-form-item label="描述"><el-input v-model="editing.description" maxlength="200" /></el-form-item>
        <p class="hint">管理类权限适用于全校数据。勾选操作时将自动选中必需的查看权限。</p>
        <el-checkbox-group v-model="editing.permissions" aria-label="配置权限" @change="includeDependencies">
          <section v-for="category in categories" :key="category.label">
            <h3>{{ category.label }}</h3>
            <div class="options">
              <el-checkbox v-for="option in category.options" :key="option.code" :value="option.code"
                :disabled="required.has(option.code)">{{ option.name }}</el-checkbox>
            </div>
          </section>
        </el-checkbox-group>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" :loading="busy" @click="save">保存用户组</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.group-management { display: grid; gap: 22px; grid-template-columns: minmax(0, 1fr); }
.toolbar, .tools { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; }
.toolbar { justify-content: space-between; }
.tools { margin-bottom: 16px; }
.tools .el-input, .tools .el-select { flex: 1 1 182px; }
h2 { margin: 0; font-size: 18px; }
h3 { font-size: 15px; margin: 16px 0 4px; color: var(--el-text-color-primary); }
.hint { font-size: 14px; line-height: 1.6; color: var(--el-text-color-regular); margin: 12px 0 0; }
.options { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); }
.options .el-checkbox { margin: 0; }
</style>
