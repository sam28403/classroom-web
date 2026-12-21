<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Search, Lock } from '@element-plus/icons-vue'
import { roleNames } from '@/dashboard.js'
import AccessHistory from './AccessHistory.vue'
import AccessHelp from './AccessHelp.vue'
import PermissionTree from './PermissionTree.vue'
import {nodes, keyOf, classroomRight, usable} from '../../shared/rights.js'
import api from '@/api.js'

const props = defineProps({ accounts: Array, revision: Number })
const emit = defineEmits(['changed'])
const sections = { roles:'角色', menus:'功能菜单', operations:'操作', accounts:'用户授权' }
const tab=ref('roles'), search=ref(''), busy=ref(false), loading=ref(false), error=ref('')
const config=reactive({roles:[],menus:[],operations:[],links:[],assignments:[],classes:[],classGrants:[]})
const form=ref({}), dialog=ref(false), action=ref(''), selected=ref([])
let version=0
async function load(){
  const request=++version
  loading.value=true
  try{
    const result=await api('/access/config')
    if(request===version){Object.assign(config,result);error.value=''}
  }catch(e){if(request===version)error.value=e.message}
  finally{if(request===version)loading.value=false}
}
watch(()=>props.revision,load,{immediate:true})
watch(tab,()=>{search.value=''})
const accounts=computed(()=>props.accounts.map(u=>({
  ...u,name:u.username,ids:config.assignments.filter(x=>x.user_id===u.id).map(x=>x.role_id)
})))
const rows=computed(()=>(tab.value==='accounts'?accounts.value:config[tab.value])
  .filter(r=>[r.name,r.note,roleNames[r.role]].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())))
const roleDialog=computed(()=>tab.value==='roles' && action.value==='assign')
const classIds=ref([]), dropped=ref(0)
const options=computed(()=>config.links.filter(p=>form.value.code==='admin' ? form.value.ids.includes(p.id) : !p.reserved))
const choices=computed(()=>tab.value==='menus'?config.operations:config.roles.filter(r=>r.code!=='admin'))
const count=ids=>nodes(config.links).filter(n=>n.ids.every(id=>ids.includes(id))).length
const teaching=computed(()=>{
  const ids=new Set(config.roles.filter(r=>selected.value.includes(r.id)).flatMap(r=>r.ids))
  return config.links.some(p=>ids.has(p.id)&&classroomRight(keyOf(p)))
})
const classes=computed(()=>config.classes.filter(c=>c.owner!==form.value.id))
const scopeFor=uid=>config.classGrants.filter(g=>g.user_id===uid && config.classes.some(c=>c.id===g.class_id)).map(g=>g.class_id)
const title=computed(()=>action.value==='edit'?(form.value.id?'编辑':'添加')+sections[tab.value]:
  ({roles:'配置权限',menus:'分配操作',accounts:'分配角色'})[tab.value])
function open(row={},kind='edit'){
  form.value={name:'',note:'',...row}
  selected.value=[...(row.ids||[])]
  action.value=kind
  dropped.value=0
  if(roleDialog.value){
    const codes=usable(options.value.filter(p=>selected.value.includes(p.id)).map(keyOf))
    const valid=options.value.filter(p=>codes.has(keyOf(p))).map(p=>p.id)
    dropped.value=selected.value.length-valid.length
    selected.value=valid
  }
  if(tab.value==='accounts')classIds.value=scopeFor(row.id)
  dialog.value=true
}
async function assignAccount(id){
  await load()
  tab.value='accounts'
  const target=accounts.value.find(a=>a.id===id)
  if(target && target.role!=='admin')open(target,'assign')
}
defineExpose({assignAccount})
async function save(remove=null){
  if(busy.value)return
  const r=remove||form.value
  let path='/access/'+tab.value+(r.id?'/'+r.id:'')
  let method=r.id?'PUT':'POST'
  let body={name:r.name.trim(),note:r.note?.trim()}
  if(remove){
    try{await ElMessageBox.confirm('删除「'+r.name+'」会同步移除相关授权，确定继续吗？','确认删除',{type:'warning'})}catch{return}
    method='DELETE';body={}
  }else if(action.value==='assign'){
    path+={roles:'/rights',menus:'/operations',accounts:'/roles'}[tab.value]
    body={ids:selected.value}
    if(tab.value==='accounts')body.classIds=teaching.value?classIds.value:[]
    if(tab.value==='accounts'&&!selected.value.length){
      try{await ElMessageBox.confirm('该账号将只保留个人账户与隐私设置，确定清空角色吗？','清空角色',{type:'warning'})}catch{return}
    }
  }
  busy.value=true
  try{
    await api(path,{method,body:JSON.stringify(body)})
    dialog.value=false
    ElMessage.success(remove?'已删除':action.value==='assign'?'授权已更新':'保存成功')
    await load()
    emit('changed')
  }catch(e){ElMessage.error(e.message)}finally{busy.value=false}
}
function names(row){
  const choices=tab.value==='menus'?config.operations:config.roles
  return choices.filter(x=>row.ids.includes(x.id)).map(x=>x.name)
}
</script>
<template>
  <el-card shadow="never" v-loading="loading" class="permissions">
    <el-tabs v-model="tab">
      <el-tab-pane v-for="(label,key) in sections" :key="key" :label="label" :name="key"/>
      <el-tab-pane name="audit" label="操作日志"/>
      <el-tab-pane name="help" label="使用帮助"/>
    </el-tabs>
    <AccessHistory v-if="tab==='audit'" :key="revision"/>
    <AccessHelp v-else-if="tab==='help'" :online="config.onlineHelp"/>
    <template v-else>
    <el-alert v-if="error" :title="error" type="error" :closable="false"/>
    <div class="toolbar">
      <el-input v-model="search" clearable :prefix-icon="Search" :placeholder="tab==='accounts'?'搜索账号或身份':'搜索名称或说明'"/>
      <el-button v-if="tab!=='accounts'" type="primary" :icon="Plus" @click="open()">添加{{sections[tab]}}</el-button>
    </div>
    <el-table :key="tab" :data="rows" row-key="id" empty-text="暂无匹配记录">
      <el-table-column :label="tab==='accounts'?'账号':'名称'" min-width="148">
        <template #default="{row}"><strong>{{row.name}}</strong> <el-tag v-if="row.code" type="info" size="small" effect="plain">内置</el-tag></template>
      </el-table-column>
      <el-table-column :label="tab==='accounts'?'身份':'说明'" min-width="135">
        <template #default="{row}">{{tab==='accounts'?roleNames[row.role]:row.note||'—'}}</template>
      </el-table-column>
      <el-table-column v-if="tab!=='operations'" :label="tab==='roles'?'已授权操作':tab==='accounts'?'已分配角色':'菜单操作'" min-width="180">
        <template #default="{row}">
          <template v-if="tab==='roles'">{{row.code==='admin'?'全部管理权限':count(row.ids)+' 项'}}</template>
          <template v-else><el-tag class="tag" v-for="n in names(row)" :key="n" effect="light">{{n}}</el-tag><span v-if="!row.ids.length">未分配</span></template>
        </template>
      </el-table-column>
      <el-table-column label="操作" min-width="186" fixed="right">
        <template #default="{row}">
          <el-button link type="primary" v-if="tab==='roles'" @click="open(row,'assign')">{{row.code==='admin'?'查看权限':'配置权限'}}</el-button>
          <el-button link type="primary" v-if="tab==='accounts' && row.role!=='admin'" @click="open(row,'assign')">分配角色</el-button>
          <el-button link type="primary" v-if="tab==='menus' && !row.code" @click="open(row,'assign')">分配操作</el-button>
          <template v-if="tab!=='accounts' && !row.code">
            <el-button link type="primary" @click="open(row)">编辑</el-button>
            <el-button link type="danger" @click="save(row)">删除</el-button>
          </template>
          <span v-if="row.role==='admin'||(row.code&&['menus','operations'].includes(tab))" class="muted"><el-icon><Lock/></el-icon> 系统保留</span>
        </template>
      </el-table-column>
    </el-table>
    <el-dialog v-model="dialog" :title="title" width="min(720px,94vw)" top="6vh" destroy-on-close :close-on-click-modal="false">
      <el-form v-if="action==='edit'" label-position="top" @submit.prevent="save()">
        <el-form-item label="名称" required><el-input v-model="form.name" maxlength="40"/></el-form-item>
        <el-form-item label="说明"><el-input v-model="form.note" type="textarea" maxlength="140" show-word-limit/></el-form-item>
      </el-form>
      <template v-else>
        <div class="toolbar"><strong>{{form.name}}</strong><span class="muted">已选 {{roleDialog?count(selected):selected.length}} 项</span></div>
        <p v-if="tab==='roles' && form.code!=='admin'" class="muted">先勾选上级，再选择需要的操作。保存后对持有此角色的所有账号生效。</p>
        <p v-if="tab==='accounts'" class="muted">角色可以跨身份分配，权限合并生效。取消初始角色会移除该角色提供的功能。</p>
        <p v-if="tab==='menus'" class="muted">取消操作会撤销所有角色对此菜单操作的授权。</p>
        <el-alert v-if="dropped" type="warning" :closable="false" :title="'旧配置中有 '+dropped+' 项缺少前置权限，已在本次编辑中取消勾选。请核对后保存。'"/>
        <el-scrollbar max-height="53vh">
          <PermissionTree v-if="roleDialog" v-model="selected" :links="options" :locked="form.code==='admin'" :busy="busy"/>
          <el-checkbox-group v-else v-model="selected">
            <div class="group" v-for="item in choices" :key="item.id">
              <el-checkbox :value="item.id">{{item.name}}</el-checkbox><span class="muted">{{item.note}}</span>
            </div>
          </el-checkbox-group>
          <div v-if="tab==='accounts' && teaching" class="scope">
            <strong>额外授权教学班</strong>
            <p class="muted">本人任教的班级已有管理范围。仅选课不会获得管理权。下列班级可使用所选角色的全部教学权限。</p>
            <el-select v-model="classIds" multiple filterable clearable aria-label="额外授权教学班" placeholder="选择要委派的教学班">
              <el-option v-for="c in classes" :key="c.id" :value="c.id" :label="c.course_name+' / '+c.name+' / '+c.term+' / '+c.teacher"/>
            </el-select>
            <p v-if="!classIds.length && !config.classes.some(c=>c.owner===form.id)" class="muted">当前没有可管理的教学班。分配班级或开课获批后即可操作。</p>
          </div>
          <p v-if="tab==='accounts' && !teaching && classIds.length" class="muted">保存后将同时移除额外授权的教学班。</p>
        </el-scrollbar>
      </template>
      <template #footer>
        <el-button @click="dialog=false">{{form.code==='admin'?'关闭':'取消'}}</el-button>
        <el-button v-if="form.code!=='admin'" type="primary" :loading="busy" @click="save()">保存</el-button>
      </template>
    </el-dialog>
    </template>
  </el-card>
</template>
<style scoped>
.scope{border-top:1px solid var(--el-border-color);padding:16px 4px 8px;font-size:14px}
.toolbar,.group{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.toolbar{justify-content:space-between;margin:6px 0 18px}
.toolbar .el-input{max-width:300px}
.group{border-top:1px solid var(--el-border-color-lighter);padding:11px 0;align-items:baseline}
.group b{font-size:14px;color:var(--el-text-color-primary);flex:0 0 94px;overflow-wrap:anywhere}
.group>div{flex:1;min-width:180px}
.group :deep(.el-checkbox){margin-right:16px;height:auto;min-height:32px;white-space:normal;max-width:100%}
.group :deep(.el-checkbox__label){overflow-wrap:anywhere}
.tag{margin:3px 5px 3px 0}
.muted,small{color:var(--el-text-color-regular);font-size:13px;overflow-wrap:anywhere}
small{font-size:12px}
@media(max-width:700px){.toolbar .el-input{max-width:100%}.group b{flex-basis:100%}.group{gap:4px}}
</style>
