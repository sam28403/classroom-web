<script setup>
import {computed,ref} from 'vue'
import {ElMessageBox} from 'element-plus'
import {Lock} from '@element-plus/icons-vue'
import {nodes,usable,keyOf} from '../../shared/rights.js'

const props=defineProps({links:Array, locked:Boolean, busy:Boolean})
const selected=defineModel({type:Array,required:true})
const pending=ref(null)
const rows=computed(()=>nodes(props.links))
const byKey=computed(()=>new Map(rows.value.map(row=>[row.code,row])))
const checked=row=>row.ids.every(id=>selected.value.includes(id))
const dependencies=row=>row.parents.map(p=>byKey.value.get(p)).filter(Boolean)
const absent=row=>dependencies(row).filter(p=>!checked(p))
const sections=computed(()=>{
  const groups=new Map()
  const title={
    'schedule:read':'课程与教学班','attendance:read':'教学考勤',
    'mobile:login':'移动端','student:available':'个人考勤','student:records':'个人考勤',
    'requests:read':'申请与资料','profile:rename':'申请与资料','profile:face':'移动端',
    'notifications:read':'课程通知','courses:catalog':'课程目录'
  }
  for(const row of rows.value){
    const root=dependencies(row)[0]
    if(root)continue
    const name=title[row.code]||row.menu
    const key=row.area?name:'custom-'+row.menu_id
    if(!groups.has(key))groups.set(key,{name,key,entries:[]})
    groups.get(key).entries.push(row)
  }
  const order=['课程与教学班','教学考勤','移动端','个人考勤','申请与资料','课程通知','课程目录','用户管理']
  return [...groups.values()].sort((a,b)=>(order.indexOf(a.name)+1||100)-(order.indexOf(b.name)+1||100))
})
function children(row){
  return rows.value.filter(child=>child.parents[0]===row.code)
}
function reason(row){
  const missing=absent(row)
  if(missing.length)return '需先选'+missing.map(r=>r.title).join('、')
  if(row.parents.length>1)return '同时需要'+dependencies(row).slice(1).map(r=>r.title).join('、')
  return ''
}
async function toggle(row,on){
  if(props.locked||pending.value||props.busy||absent(row).length)return
  const next=new Set(selected.value)
  for(const id of row.ids)on?next.add(id):next.delete(id)
  if(!on){
    const allowed=usable(props.links.filter(p=>next.has(p.id)).map(keyOf))
    const cascade=rows.value.filter(r=>r!==row && checked(r) && !allowed.has(r.code))
    if(cascade.length){
      pending.value=row.code
      try{
        await ElMessageBox.confirm('取消「'+row.title+'」也会取消'+cascade.map(r=>'「'+r.title+'」').join('、')+'。保存后生效。',
          '同时取消下级权限',{type:'warning',confirmButtonText:'一起取消',cancelButtonText:'保留原选择'})
      }catch{return}finally{pending.value=null}
      for(const child of cascade)for(const id of child.ids)next.delete(id)
    }
  }
  selected.value=[...next]
}
</script>
<template>
  <div v-for="section in sections" :key="section.key" class="module">
    <h4>{{section.name}}</h4>
    <div v-for="root in section.entries" :key="root.id" class="branch">
      <el-checkbox :model-value="pending!==root.code && checked(root)" :disabled="locked||busy||!!pending"
        @change="toggle(root,$event)">{{root.title}}</el-checkbox>
      <div v-if="children(root).length" class="leaves">
        <template v-for="node in children(root)" :key="node.id">
          <div :class="{wide:children(node).length}">
            <el-checkbox :model-value="pending!==node.code && checked(node)" :disabled="locked||busy||!!pending||!!absent(node).length"
              @change="toggle(node,$event)">{{node.title}}</el-checkbox>
            <div v-if="children(node).length" class="leaves">
              <div v-for="leaf in children(node)" :key="leaf.id">
                <el-checkbox :model-value="pending!==leaf.code && checked(leaf)" :disabled="locked||busy||!!pending||!!absent(leaf).length"
                  @change="toggle(leaf,$event)">{{leaf.title}}</el-checkbox>
                <small v-if="leaf.parents.length>1">{{reason(leaf)}}</small>
              </div>
            </div>
            <small v-if="node.parents.length>1">{{reason(node)}}</small>
          </div>
        </template>
        <small v-if="!checked(root)" class="wide"><el-icon><Lock/></el-icon> 勾选「{{root.title}}」后可选下级</small>
      </div>
    </div>
    <small v-if="section.key==='用户管理'">查询会开放全校人员资料，请谨慎授权。</small>
  </div>
</template>
<style scoped>
.module{padding:14px 6px;border-top:1px solid var(--el-border-color-lighter);font-size:14px}
h4{margin:0 0 6px;color:var(--el-text-color-primary);overflow-wrap:anywhere}
.branch+.branch{margin-top:4px}
.leaves{display:flex;align-items:flex-start;flex-wrap:wrap;gap:0 22px;margin:0 0 4px 6px;padding-left:18px;border-left:1px solid var(--el-border-color)}
.wide{flex-basis:100%}
.el-checkbox{height:auto;min-height:32px;margin:0;white-space:normal;max-width:100%}
.el-checkbox :deep(.el-checkbox__label){overflow-wrap:anywhere}
.el-checkbox.is-disabled :deep(.el-checkbox__label){color:var(--el-text-color-secondary)}
small{display:block;font-size:12px;line-height:1.6;color:var(--el-text-color-regular)}
small .el-icon{vertical-align:middle}
@media(max-width:600px){.leaves{gap:0 15px;padding-left:12px}.module{padding:10px 2px}}
</style>
