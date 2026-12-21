<script setup>
import {onMounted, ref} from 'vue'
import {ElMessage} from 'element-plus'
import api from '@/api.js'
const search=ref(''), items=ref([]), loading=ref(false), more=ref(false)
const labels={'permission.denied':'权限不足','roles.assign':'分配角色','rights.assign':'配置权限','operations.assign':'分配操作','operation.run':'执行操作','user.create':'添加用户',create:'添加',update:'修改',delete:'删除'}
const resources={roles:'角色',menus:'功能菜单',operations:'操作',users:'用户',permissions:'权限',menu_ops:'菜单操作'}
let query=''
async function load(append=false){
  if(loading.value)return
  if(!append)query=search.value.trim()
  loading.value=true
  try{
    const before=append?'&before='+items.value.at(-1).id:''
    const page=await api('/audit-logs?limit=50&search='+encodeURIComponent(query)+before)
    items.value=append?[...items.value,...page.items]:page.items
    more.value=page.items.length===50
  }catch(e){ElMessage.error(e.message)}finally{loading.value=false}
}
onMounted(()=>load())
</script>
<template>
  <el-form @submit.prevent="load()">
    <el-input v-model="search" clearable placeholder="搜索账号、操作代码或资源编号" @clear="load()"/>
    <el-button type="primary" native-type="submit" :loading="loading">查询</el-button>
  </el-form>
  <el-table :data="items" row-key="id" empty-text="暂无操作记录">
    <el-table-column label="时间" min-width="165"><template #default="{row}">{{new Date(row.created_at).toLocaleString()}}</template></el-table-column>
    <el-table-column label="账号" min-width="110"><template #default="{row}">{{row.actor||'系统'}}</template></el-table-column>
    <el-table-column label="操作" min-width="132"><template #default="{row}">{{labels[row.action]||row.action}}</template></el-table-column>
    <el-table-column label="资源" min-width="152"><template #default="{row}">{{resources[row.resource_type]||row.resource_type}} {{row.resource_id}}</template></el-table-column>
    <el-table-column label="结果" min-width="96"><template #default="{row}">
      <el-tag :type="row.result==='success'?'success':row.result==='denied'?'danger':'info'">{{({success:'成功',denied:'拒绝',failed:'失败'})[row.result]||row.result}}</el-tag>
    </template></el-table-column>
  </el-table>
  <el-button v-if="more" link type="primary" :loading="loading" @click="load(true)">加载更多</el-button>
</template>
<style scoped>
.el-form{display:flex;gap:12px;margin:8px 0 16px}.el-input{max-width:320px}
</style>
