<script setup>
import {ref} from 'vue'
import {ElMessage} from 'element-plus'
import api from '@/api.js'
defineProps({online:Boolean})
const useOnline=ref(false), result=ref(null), loading=ref(false)
async function ask(question){
  if(loading.value)return
  loading.value=true
  result.value=null
  try{
    result.value=await api('/access/help',{method:'POST',body:JSON.stringify({question,online:useOnline.value})})
  }catch(e){ElMessage.error(e.message)}finally{loading.value=false}
}
</script>
<template>
  <h3>如何给用户开通功能？</h3>
  <ol>
    <li>在「角色」中添加角色，点「配置权限」。先勾选「查看课表与教学班」，即可单独勾选「发起考勤」。取消上级会提示受影响的下级。</li>
    <li>在「用户授权」中找到账号，点「分配角色」。保留初始角色可继续使用原有功能。学生可以同时拥有教学角色。为助教选择「额外授权教学班」，选课本身不会带来管理权。</li>
    <li>用户刷新工作台即可查看变化。撤权时请检查其他角色是否也授予了相同权限。</li>
  </ol>
  <p>要演示新功能，可先添加操作，在「功能菜单」添加菜单并分配操作，再给角色授权。自定义操作提供执行回执和日志，具体教学业务由内置接口处理。</p>
  <h3>关于权限模块</h3>
  <el-checkbox v-if="online" v-model="useOnline">使用 DeepSeek 在线回答（仅发送预设问题和模块说明）</el-checkbox>
  <div>
    <el-button v-for="q in ['作者是谁？','系统有哪些功能？']" :key="q" :disabled="loading" @click="ask(q)">{{q}}</el-button>
  </div>
  <el-alert v-if="result" type="info" :title="result.source" :description="result.answer" :closable="false"/>
</template>
<style scoped>
li,p{line-height:1.9;color:var(--el-text-color-regular)}
h3{font-size:16px;margin:22px 0 12px}
.el-alert{margin-top:16px}
</style>
