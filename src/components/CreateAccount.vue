<script setup>
import { ref } from 'vue'
import { ElMessage } from 'element-plus'
import { can } from '@/auth.js'
import api from '@/api.js'
const emit=defineEmits(['changed'])
const show=ref(false), busy=ref(false), form=ref({})
function open(){form.value={role:'student',name:'',number:'',username:'',password:''};show.value=true}
async function save(){
  if(busy.value)return
  busy.value=true
  try{
    await api('/access/accounts',{method:'POST',body:JSON.stringify(form.value)})
    show.value=false
    ElMessage.success('用户已添加，已分配对应的初始角色')
    emit('changed')
  }catch(e){ElMessage.error(e.message)}finally{busy.value=false}
}
</script>
<template>
  <el-button type="primary" @click="open">添加用户</el-button>
  <el-dialog v-model="show" title="添加用户" width="min(460px,94vw)" append-to-body destroy-on-close @closed="form={}">
    <el-form label-position="top" @submit.prevent="save">
      <el-form-item label="身份"><el-radio-group v-model="form.role"><el-radio value="student">学生</el-radio><el-radio v-if="can('access:manage')" value="teacher">教师</el-radio></el-radio-group></el-form-item>
      <el-form-item label="姓名" required><el-input v-model="form.name" maxlength="80"/></el-form-item>
      <el-form-item :label="form.role==='teacher'?'工号':'学号'" required><el-input v-model="form.number" maxlength="64"/></el-form-item>
      <el-form-item label="账号" required><el-input v-model="form.username" maxlength="24" autocomplete="off"/></el-form-item>
      <el-form-item label="初始密码" required><el-input v-model="form.password" type="password" show-password autocomplete="new-password" placeholder="至少 8 位，包含数字和非数字字符"/></el-form-item>
      <el-alert type="info" :closable="false" title="此处添加的账号直接启用。教师自行注册仍需审核。"/>
    </el-form>
    <template #footer><el-button @click="show=false">取消</el-button><el-button type="primary" :loading="busy" @click="save">保存</el-button></template>
  </el-dialog>
</template>
