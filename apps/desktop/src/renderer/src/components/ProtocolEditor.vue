<script setup lang="ts">
import {computed,onMounted,ref} from "vue";
import {useI18n} from "vue-i18n";
import {protocolHeaders,type EnterpriseProtocol} from "@apitern/core/schema";
import type {ProtocolEntry,ProtocolMarketInput} from "../../../shared/types.js";
const props=defineProps<{target:ProtocolMarketInput["target"];value?:EnterpriseProtocol;dispatch:(input:ProtocolMarketInput)=>Promise<ProtocolEntry[]>;readOnly?:boolean}>();
const emit=defineEmits<{close:[];apply:[value?:EnterpriseProtocol]}>();
const {locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value==="zh-CN"?zh:en;
const dialog=ref<HTMLDialogElement>();
const entries=ref<ProtocolEntry[]>([]),busy=ref(false),failed=ref(false);
const pending=ref<NonNullable<ProtocolMarketInput["change"]>>();
const detach=ref(false);
const digest=ref(props.value?.digest??""),operation=ref(props.value?.operation??""),parameters=ref<Record<string,string>>({...props.value?.parameters});
const active=computed(()=>entries.value.filter(item=>item.enabled));
const selected=computed(()=>active.value.find(item=>item.digest===digest.value));
const missing=computed(()=>props.value && !active.value.some(item=>item.digest===props.value?.digest));
const draft=computed(()=>{
  const item=selected.value;
  if(!item || busy.value || failed.value || pending.value)return;
  const values=Object.fromEntries(Object.entries(parameters.value).filter(([,v])=>v!==""));
  const binding={id:item.id,version:item.version,digest:item.digest,operation:operation.value,parameters:values};
  try{protocolHeaders(binding,item);return binding;}catch{return;}
});
function select(id:string){
  digest.value=id;
  if(id===props.value?.digest){
    operation.value=props.value.operation;parameters.value={...props.value.parameters};
  }else{
    operation.value=selected.value?.operations[0]??"";parameters.value={};
  }
}
type Change=NonNullable<ProtocolMarketInput["change"]>;
function action(item:ProtocolEntry):Change["action"]|undefined {
  if(item.installed)return "uninstall";
  if(item.status!=="approved")return;
  const installed=entries.value.find(other=>other.installed && other.id===item.id);
  if(!installed)return "install";
  if(installed.issuer!==item.issuer)return;
  const old=installed.version.split(".").map(Number);
  const diff=item.version.split(".").map((part,i)=>Number(part)-old[i]!).find(d=>d!==0);
  return diff?diff>0?"upgrade":"rollback":undefined;
}
function title(a:Change["action"]){
  return {install:tr("安装","Install"),upgrade:tr("升级","Upgrade"),rollback:tr("回退","Roll back"),uninstall:tr("卸载","Uninstall")}[a];
}
async function load(change?:Change) {
  if(busy.value)return;
  busy.value=true;failed.value=false;
  try{
    const target=props.target.mode==="local"
      ? {...props.target,scope:{...props.target.scope}}
      : {...props.target,context:{...props.target.context,scope:{...props.target.context.scope}}};
    entries.value=await props.dispatch({target,...(change?{change:{...change}}:{})});
    if(change&&change.action!=="uninstall")select(change.digest);
  }catch{failed.value=true;entries.value=[];}
  finally{pending.value=undefined;busy.value=false;}
}
onMounted(()=>{dialog.value?.showModal?.();void load();});
</script>
<template>
  <dialog ref="dialog" class="rpc" aria-labelledby="protocol-dialog-title" @cancel.prevent="emit('close')">
    <header class="bar"><h2 id="protocol-dialog-title">{{tr("企业协议","Enterprise protocols")}}</h2>
      <button data-testid="cancel" :disabled="busy" @click="emit('close')">{{tr("取消","Cancel")}}</button>
    </header>
    <div class="content">
      <p>{{tr("传输由宿主管理。仅填写公开业务参数，凭据请使用认证设置。","Managed HTTP transport. Use only public values here. Configure credentials under Authentication.")}}</p>
      <section v-if="value">
        <strong>{{value.id}} · {{value.version}} · {{value.operation}}</strong>
        <p v-for="(v,key) in value.parameters" :key="key">{{key}} · {{v}}</p>
        <p v-if="missing&&!busy" role="alert">{{tr("缺少匹配的协议或已撤回。保留原定义，不能以普通 HTTP 发送。","Matching version missing or withdrawn. Definition retained. Plain HTTP fallback is disabled.")}}</p>
        <button v-if="!readOnly&&!detach" :disabled="busy||!!pending" @click="detach=true">{{tr("解除协议绑定","Remove protocol binding")}}</button>
        <template v-else-if="detach&&!readOnly">
          <p>{{tr("解除后草稿将使用普通 HTTP，并删除协议参数。","The draft will use plain HTTP and lose its protocol parameters.")}}</p>
          <div class="bar">
            <button @click="detach=false">{{tr("保留绑定","Keep binding")}}</button>
            <button @click="emit('apply')">{{tr("确认解除","Confirm removal")}}</button>
          </div>
        </template>
      </section>
      <p v-if="failed" role="alert">{{tr("无法核对许可，请检查连接和项目权限后刷新。","Unable to verify authorization. Check access and refresh.")}}</p>
      <p v-if="busy" role="status">{{tr("正在核对许可…","Verifying authorization…")}}</p>
      <template v-if="active.length&&!readOnly">
        <label>{{tr("本项目已启用","Enabled in this project")}}
          <select :value="digest" @change="select(($event.target as HTMLSelectElement).value)">
            <option value="">{{tr("选择具名协议","Choose protocol")}}</option>
            <option v-for="item in active" :key="item.digest" :value="item.digest">{{item.name}} · {{item.version}}</option>
          </select>
        </label>
        <template v-if="selected">
          <label>{{tr("操作","Operation")}}
            <select v-model="operation"><option v-for="op in selected.operations" :key="op">{{op}}</option></select>
          </label>
          <label v-for="field in selected.fields" :key="field.id">
            <span>{{field.name}} · {{field.kind==='integer'?tr("非负整数","Nonnegative integer"):field.kind==='choice'?tr("枚举","Choice"):tr("标识符","Identifier")}} {{field.required?'*':''}}</span>
            <select v-if="field.kind==='choice'" v-model="parameters[field.id]" :data-testid="'field-'+field.id">
              <option value="">{{tr("请选择","Choose")}}</option>
              <option v-for="choice in field.options" :key="choice">{{choice}}</option>
            </select>
            <input v-else v-model="parameters[field.id]" :data-testid="'field-'+field.id" maxlength="96" autocomplete="off" />
          </label>
          <p v-if="!draft&&!pending&&!busy" role="alert">{{tr("请核对操作与必填参数。只允许字母、数字或 . _ ~ -，首字符须为字母或数字。整数范围为 0 至 999999999。","Check the operation and required fields. Start with a letter or digit. Only letters, digits and . _ ~ - are allowed. Integers range from 0 to 999999999.")}}</p>
          <div class="bar"><span>{{tr("应用后仍需保存请求","Save the request after applying")}}</span>
            <button class="primary" data-testid="apply" :disabled="!draft" @click="draft&&emit('apply',draft)">{{tr("应用到草稿","Apply to draft")}}</button>
          </div>
        </template>
      </template>
      <div class="bar"><strong>{{tr("本机协议市场","Local protocol market")}}</strong>
        <button data-testid="refresh" :disabled="busy" @click="load()">{{tr("刷新","Refresh")}}</button>
      </div>
      <p>{{target.mode==='local'?tr("只列出已同步且允许离线使用的版本。请从在线项目刷新授权。","Only synchronized offline releases are listed. Refresh from the online project."):tr("本机安装与代理部署单独授权。","Local installation and agent deployment require separate approval.")}}</p>
      <p v-if="!entries.length&&!busy&&!failed">{{tr("暂无可用的协议包。","No approved packages.")}}</p>
      <article v-for="item in entries" :key="item.issuer+item.digest">
        <div class="bar">
          <strong>{{item.name}} · {{item.version}}</strong>
          <span>{{item.status==='withdrawn'?tr("已撤回","Withdrawn"):item.enabled?tr("本机已启用","Enabled locally"):tr("已批准","Approved")}}</span>
        </div>
        <p>{{item.id}} · {{item.source}} · {{item.format}}</p>
        <p v-if="target.mode==='online'">{{tr("已部署节点","Deployed agents")}} · {{item.agents.join(', ')||tr("无","None")}}</p>
        <details><summary>{{tr("包摘要","Package digest")}} · {{item.digest.slice(0,12)}}</summary><code>{{item.digest}}</code></details>
        <template v-if="pending?.digest===item.digest&&pending.issuer===item.issuer">
          <p>{{tr("仅变更当前项目的本机安装。已固定的请求不换版本，旧绑定可能停止执行。","Changes this project's local installation only. Existing requests keep their version and may stop running.")}}</p>
          <div class="bar">
            <button :disabled="busy" @click="pending=undefined">{{tr("取消操作","Cancel change")}}</button>
            <button :disabled="busy" @click="load(pending)">{{tr("确认","Confirm")}} {{title(pending.action)}}</button>
          </div>
        </template>
        <button v-else-if="action(item)" :disabled="!!pending||busy" @click="pending={action:action(item)!,digest:item.digest,issuer:item.issuer}">{{title(action(item)!)}}</button>
      </article>
    </div>
  </dialog>
</template>
<style scoped>
.rpc{color:var(--text,#182539);background:var(--surface,#fff);width:min(500px,92vw);max-height:86vh;padding:0;border:1px solid var(--divider,#c9d3dc);border-radius:12px;font:inherit;box-shadow:0 12px 45px #18253933;overflow-wrap:anywhere}
.rpc::backdrop{background:#14213155}
header{padding:12px 16px;border-bottom:1px solid var(--divider,#d8dfe6);position:sticky;top:0;background:inherit}
h2{font-size:16px;margin:0}
.content,section,article,label{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;min-width:0}
.content{padding:16px;gap:14px}
section,article{padding:12px;border:1px solid var(--divider,#d8dfe6);border-radius:8px}
.bar{display:flex;align-items:center;gap:8px;justify-content:space-between;flex-wrap:wrap}
p{line-height:1.55;margin:0}
p[role=alert]{color:var(--danger,#aa4423)}
button,input,select{font:inherit;color:inherit;background:inherit;box-sizing:border-box;max-width:100%;min-width:0;padding:6px 10px;border-radius:5px;border:1px solid var(--divider,#a9b8c9)}
button,summary{cursor:pointer}
button:disabled{opacity:.55;cursor:default}
button.primary{background:#135ac0;color:#fff;border-color:transparent}
</style>
