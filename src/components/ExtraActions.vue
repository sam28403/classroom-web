<script setup>
import { nextTick, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import api from '@/api.js'
import { can, loadUser } from '@/auth.js'
const props=defineProps({ items:Array })
const receipt=ref(null), catalogue=ref([]), busy=ref(false)
onMounted(async()=>{
  if(!can('courses:catalog'))return
  try{ catalogue.value=(await api('/courses')).items }catch(e){ElMessage.error(e.message)}
})
async function run(row){
  if(busy.value)return
  busy.value=true
  receipt.value=null
  try{
    receipt.value=await api('/access/run/'+row.id,{method:'POST',body:'{}'})
    if(receipt.value.print){await nextTick();window.print()}
  }catch(e){
    if(e.status===403) await ElMessageBox.alert('当前账号不能执行「'+row.menu+' / '+row.op+'」。','无此权限',{type:'warning'}).catch(()=>{})
    else ElMessage.error(e.message)
  }finally{busy.value=false;await loadUser()}
}
</script>
<template>
  <el-card v-if="can('courses:catalog')" shadow="never">
    <template #header><strong>课程目录</strong></template>
    <el-table :data="catalogue" empty-text="暂无课程">
      <el-table-column label="课程编号" prop="course_code"/>
      <el-table-column label="课程名称" prop="course_name"/>
      <el-table-column label="学分" prop="credit"/>
    </el-table>
  </el-card>
  <el-card v-if="props.items.length" shadow="never" class="work">
    <div class="action" v-for="name in new Set(items.map(p=>p.menu))" :key="name">
      <strong>{{name}}</strong>
      <el-button v-for="row in items.filter(p=>p.menu===name)" :key="row.id" :disabled="busy"
        :type="can('work:link:'+row.id)?'primary':'default'" @click="run(row)">{{row.op}}</el-button>
    </div>
    <el-alert v-if="receipt" type="success" :closable="false" :title="receipt.menu+' / '+receipt.operation+' 已执行'" :description="receipt.actor+'，'+new Date(receipt.time).toLocaleString()"/>
  </el-card>
</template>
<style scoped>
.work{margin-top:20px}.action{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:12px 0}.action+.action{border-top:1px solid var(--el-border-color-lighter)}.el-button{margin:0}
</style>
