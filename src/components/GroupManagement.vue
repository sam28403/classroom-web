<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import api from '@/api.js'
import { courseClassLabel, roleNames } from '@/dashboard.js'

const props = defineProps({ account: { type: Object, required: true }, classes: { type: Array, required: true } })
defineEmits(['close'])
const groups = ref([])
const name = ref('')
const busy = ref(false)
const error = ref('')
const editing = ref(null)

async function savePermissions() {
  if (busy.value) return
  const { id, review_names, attendance_class_ids } = editing.value
  busy.value = true
  try {
    await api(`/groups/${id}/permissions`, {
      method: 'PUT', body: JSON.stringify({ review_names, attendance_class_ids }),
    })
    editing.value = null
    await load()
  } catch (cause) {
    ElMessage.error(cause.message)
  } finally {
    busy.value = false
  }
}

async function load() {
  error.value = ''
  busy.value = true
  try {
    const result = await api(`/groups?user_id=${props.account.id}`)
    groups.value = result.items
  } catch (cause) {
    error.value = cause.message
  } finally {
    busy.value = false
  }
}
onMounted(load)

async function change(path, method, body) {
  if (busy.value) return
  busy.value = true
  try {
    await api(path, { method, body: JSON.stringify(body) })
    if (method === 'POST') name.value = ''
  } catch (cause) {
    ElMessage.error(cause.message)
  } finally {
    await load()
  }
}

function toggle(group) {
  change(`/groups/${group.id}/members/${props.account.id}`, group.joined ? 'DELETE' : 'PUT')
}

async function remove(group) {
  try {
    await ElMessageBox.confirm(
      `删除附加组「${group.name}」将移除该组所有成员的组关系（当前 ${group.member_count} 人）。`,
      '删除附加组', { type: 'warning', confirmButtonText: '删除整个组', cancelButtonText: '取消' },
    )
  } catch { return }
  await change('/groups/' + group.id, 'DELETE')
}
</script>

<template>
  <el-dialog :model-value="true" title="管理附加组" width="min(780px, 94vw)" @close="$emit('close')">
    <p class="account">{{ account.username }} <el-tag>{{ roleNames[account.role] }}</el-tag></p>
    <el-alert v-if="error" type="error" :title="error" :closable="false">
      <el-button link type="primary" @click="load">重新加载</el-button>
    </el-alert>
    <template v-else>
      <el-table v-loading="busy" :data="groups" row-key="id" empty-text="暂无附加组">
        <el-table-column prop="name" label="组名" min-width="128" />
        <el-table-column prop="member_count" label="人数" width="68" />
        <el-table-column label="权限" min-width="140">
          <template #default="{ row }">
            <span v-if="row.review_names">姓名审核</span>
            <div v-if="row.attendance_class_ids.length">HTML 导出（{{ row.attendance_class_ids.length }} 个班）</div>
            <span v-if="!row.review_names && !row.attendance_class_ids.length">无附加权限</span>
          </template>
        </el-table-column>
        <el-table-column label="当前账号" width="116">
          <template #default="{ row }">
            <el-button :disabled="busy" :type="row.joined ? 'default' : 'primary'" plain @click="toggle(row)">
              {{ row.joined ? '退出该组' : '加入该组' }}
            </el-button>
          </template>
        </el-table-column>
        <el-table-column label="管理组" width="172">
          <template #default="{ row }">
            <el-button link type="primary" :disabled="busy" @click="editing = { ...row, attendance_class_ids: [...row.attendance_class_ids] }">
              编辑权限
            </el-button>
            <el-button link type="danger" :disabled="busy" @click="remove(row)">删除整个组</el-button>
          </template>
        </el-table-column>
      </el-table>
      <form class="group-create-form" @submit.prevent="change('/groups', 'POST', { name: name.trim() })">
        <el-input v-model="name" placeholder="附加组名称" aria-label="附加组名称" maxlength="50" clearable />
        <el-button native-type="submit" :disabled="busy || !name.trim()">新建附加组</el-button>
      </form>
    </template>
  </el-dialog>
  <el-dialog :model-value="!!editing" title="编辑附加组权限" width="min(520px, 94vw)" append-to-body @close="editing = null">
    <el-form v-if="editing" label-position="top" @submit.prevent="savePermissions">
      <p class="permission-group-name">{{ editing.name }}</p>
      <el-form-item label="姓名变更">
        <el-checkbox v-model="editing.review_names" class="permission-checkbox">审核其他用户的姓名变更申请</el-checkbox>
      </el-form-item>
      <el-form-item label="考勤 HTML 导出">
        <el-select v-model="editing.attendance_class_ids" class="permission-class-select"
          multiple filterable clearable collapse-tags collapse-tags-tooltip fit-input-width
          aria-label="授权教学班" placeholder="选择可导出的教学班">
          <el-option v-for="item in classes" :key="item.id" :value="item.id"
            :label="`${courseClassLabel(item)}（${item.term}，#${item.id}）`" />
        </el-select>
      </el-form-item>
      <el-button type="primary" native-type="submit" :loading="busy">保存权限</el-button>
    </el-form>
  </el-dialog>
</template>

<style scoped>
.account, .group-create-form { display: flex; align-items: center; gap: 12px; }
.account { margin: 0 0 12px; font-weight: 600; }
.group-create-form { margin-top: 20px; }
.permission-group-name {
  margin: 0 0 20px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.permission-checkbox { height: auto; max-width: 100%; align-items: flex-start; }
.permission-checkbox :deep(.el-checkbox__label) { white-space: normal; }
.permission-class-select { width: 100%; min-width: 0; }
</style>
