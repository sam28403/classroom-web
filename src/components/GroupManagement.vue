<script setup>
import { onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import api from '@/api.js'
import { roleNames } from '@/dashboard.js'

const props = defineProps({ account: { type: Object, required: true } })
defineEmits(['close'])
const groups = ref([])
const name = ref('')
const busy = ref(false)
const error = ref('')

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
  <el-dialog :model-value="true" title="管理附加组" width="min(650px, 94vw)" @close="$emit('close')">
    <p class="account">{{ account.username }} <el-tag>{{ roleNames[account.role] }}</el-tag></p>
    <el-alert v-if="error" type="error" :title="error" :closable="false">
      <el-button link type="primary" @click="load">重新加载</el-button>
    </el-alert>
    <template v-else>
      <el-table v-loading="busy" :data="groups" row-key="id" empty-text="暂无附加组">
        <el-table-column prop="name" label="组名" min-width="128" />
        <el-table-column prop="member_count" label="人数" width="68" />
        <el-table-column label="当前账号" width="116">
          <template #default="{ row }">
            <el-button :disabled="busy" :type="row.joined ? 'default' : 'primary'" plain @click="toggle(row)">
              {{ row.joined ? '退出该组' : '加入该组' }}
            </el-button>
          </template>
        </el-table-column>
        <el-table-column label="管理组" width="106">
          <template #default="{ row }">
            <el-button link type="danger" :disabled="busy" @click="remove(row)">删除整个组</el-button>
          </template>
        </el-table-column>
      </el-table>
      <form @submit.prevent="change('/groups', 'POST', { name: name.trim() })">
        <el-input v-model="name" placeholder="附加组名称" aria-label="附加组名称" maxlength="50" clearable />
        <el-button native-type="submit" :disabled="busy || !name.trim()">新建附加组</el-button>
      </form>
    </template>
  </el-dialog>
</template>

<style scoped>
.account, form { display: flex; align-items: center; gap: 12px; }
.account { margin: 0 0 12px; font-weight: 600; }
form { margin-top: 20px; }
</style>
