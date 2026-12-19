import { MemberExecutionSchema, type MemberExecution } from "../api/memberExecution.js";
import {z} from "zod";
import {AdminRoleSchema,AdminAclRoleSchema} from "../api/contract.js";
import { CollaborationCapabilitySchema } from "@apicc/execution/client/collaboration";
const OverridePage=z.object({total:z.number().int().nonnegative(),items:z.array(z.object({
  userId:z.string(), username:z.string(), displayName:z.string(), role:AdminAclRoleSchema,
  overrideState:z.string(), revision:z.number().int().nonnegative()
}))});
const TeamCodes=z.array(CollaborationCapabilitySchema);
const TeamPreview=z.array(z.object({
  id:z.string(),username:z.string(),displayName:z.string(),role:AdminRoleSchema.nullable(),
  overrides:z.number().int().nonnegative(),restrictions:TeamCodes,review:z.string().min(1),
  allowed:TeamCodes,denied:TeamCodes,removed:TeamCodes,
  projects:z.array(z.object({
    id:z.string(),name:z.string(),role:AdminRoleSchema.nullable(),
    state:z.enum(['active','explicit-none','pending-confirmation','inherited']),allowed:TeamCodes,removed:TeamCodes
  }))
})).min(1).max(50);
const TeamPage=z.object({
  total:z.number().int().nonnegative(),ownerId:z.string().nullable(),ownerRevision:z.number(),actorId:z.string().optional(),
  items:z.array(z.object({userId:z.string(),username:z.string(),displayName:z.string(),role:AdminRoleSchema,
    effectiveRole:AdminRoleSchema.nullable(),disabled:z.boolean(),managed:z.boolean(),revision:z.number()}))
});
/**
 * 工作区 store 工厂（M4-A 任务 3/4，裁定 B/D）：清单/创建/删除 + 选中工作区上下文 + 成员管理
 * actions。错误通道按呈现面拆分（任务 3 审查次要 2 顺修）：`error`=工作区清单/选中失败（列表页
 * alert）；`actionError`=创建/删除失败（弹窗内就近呈现，取消不残留）；`membersError`=成员面
 * 失败（成员页顶部 alert）；`candidatesError`=候选搜索失败（添加行就地呈现，终审顺手⑥补记
 * 第四通道——不入 membersError 顶部通道）。语义沿用 desktop 先例：失败 error 上屏且不清旧态、创建/删除成功后
 * 自动刷新、删除 current 清选中、防重复提交。选中竞态防护（任务 3 审查次要 1 顺修）：序号
 * 校验，乱序完成的旧结果丢弃。成员 actions（任务 4，裁定 D）：清单/改角色/移除/添加（§3.2
 * PUT 对非成员即创建）+ 行级 memberBusyId；成功后刷新成员清单并重选 current（转让后自身
 * myRole 变化联动 Layout 管理入口显隐）。401 由共享 client 的会话失效钩子统一处理。
 */
import { createPinia, defineStore } from "pinia";
import { AdminApiError, type AdminClient } from "../api/client.js";
import type { AdminAclEntry, AdminAclRole, AdminMember, AdminRole, AdminTree, AdminUserCandidate, AdminWorkspaceDetail, AdminWorkspaceSummary } from "../api/contract.js";
import { createCollaborationApi, type AccessMember, type AccessScope, type ManagementProject, type CapabilityMode } from '../api/collaboration.js';

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export interface WorkspacesStoreDeps {
  client: AdminClient;
}

export function createWorkspacesStore(deps: WorkspacesStoreDeps) {
  const client = deps.client;
  const collaboration=createCollaborationApi(client);
  let accessGeneration=0;
  let directorySequence=0, listSequence=0, memberSequence=0;
  let memberScope:string|null=null, aclScope:string|null=null;
  let memberActivation=0,aclActivation=0;
  const memberCurrent=(ws:string,g:number,activation:number)=>g===accessGeneration&&activation===memberActivation&&(memberScope===null||memberScope===ws);
  const aclCurrent=(ws:string,project:string,g:number,activation:number)=>g===accessGeneration&&activation===aclActivation&&(aclScope===null||aclScope===`${ws}/${project}`);
  /** 选中请求序号：竞态防护（任务 3 审查次要 1 顺修）——仅最新请求可落地结果。 */
  let selectSeq = 0;
  /** 树请求序号（收口顺修）：工作区切换乱序完成时丢弃旧结果，与 aclSeq/selectSeq 同口径。 */
  let treeSeq = 0;
  /** ACL 清单请求序号（任务 4 审查备案 4 同口径）：项目切换乱序完成时丢弃旧结果。 */
  let aclSeq = 0;
  /** 候选搜索请求序号：乱序完成的旧结果丢弃（selectSeq 同口径）。 */
  let candidateSeq = 0;
  return defineStore("admin-workspaces", {
    state: () => ({
      /** 工作区清单（GET /workspaces）。 */
      list: [] as AdminWorkspaceSummary[],
      /** 清单拉取在途。 */
      loading: false,
      /** 创建/删除在途（按钮 loading 与防重复提交）。 */
      submitting: false,
      /** 工作区清单/选中失败文案（列表页 alert 呈现）。 */
      error: null as string | null,
      /** 选中工作区详情；null = 未选中/未拉取/拉取失败（管理入口隐藏，防闪烁）。 */
      current: null as AdminWorkspaceDetail | null,
      /** 选中详情拉取在途（成员页与骨架加载态消费）。 */
      currentLoading: false,
      /** 创建/删除失败文案（弹窗内就近呈现，任务 3 审查次要 2 顺修拆分）。 */
      actionError: null as string | null,

      // —— 成员（任务 4，裁定 D）——
      /** 成员清单（GET /workspaces/{id}/members）。 */
      members: [] as AdminMember[],
      teamPage:null as (z.infer<typeof TeamPage>&{offset:number;search:string;project?:string})|null,
      /** 成员清单拉取在途。 */
      membersLoading: false,
      /** 成员面失败文案（成员页顶部 alert 呈现）。 */
      membersError: null as string | null,
      /** 行级在途（改角色/移除的行 loading 与防重复提交）。 */
      memberBusyId: null as string | null,
      /** 添加成员提交在途。 */
      memberSubmitting: false,
      /** 成员和非成员远搜结果，独立于清单当前页。 */
      candidates: [] as AdminUserCandidate[],
      /** 候选搜索在途。 */
      candidatesLoading: false,
      /** 候选搜索失败文案（添加行就地呈现，不入成员面顶部通道）。 */
      candidatesError: null as string | null,

      // —— 项目 ACL（任务 5，裁定 A/B）——
      /** 工作区树（GET tree；项目清单与 projects[].myRole 来源）。 */
      tree: null as AdminTree | null,
      /** 树拉取在途。 */
      treeLoading: false,
      /** 当前 ACL 行所属项目 id；null = 未加载。 */
      aclProjectId: null as string | null,
      /** 当前项目 ACL 行。 */
      aclEntries: [] as AdminAclEntry[],
      overridePage:null as (z.infer<typeof OverridePage>&{search:string;offset:number})|null,
      /** ACL 清单拉取在途。 */
      aclLoading: false,
      /** ACL 面失败文案（ACL 页顶部 alert 呈现）。 */
      aclError: null as string | null,
      /** ACL 行级在途（改角色/删行的行 loading 与防重复提交）。 */
      aclBusyUserId: null as string | null,
      /** 添加 ACL 行提交在途。 */
      aclSubmitting: false,
      managementProjects: [] as ManagementProject[],
      managementWorkspaceId:null as string|null,
      accessMembers: {} as Record<string,AccessMember>,
      memberDrafts: {} as Record<string,AdminRole>,
      aclDrafts: {} as Record<string,AdminAclRole>,
    }),
    actions: {
      async canCreate():Promise<boolean>{
        try{return await client.request({method:'GET',path:'/workspace-creation',schema:z.boolean()})===true}
        catch(e){return e instanceof AdminApiError && e.status===404}
      },
      async changeCapabilities(scope:AccessScope,userId:string,capabilities:Record<string,CapabilityMode>):Promise<boolean>{
        const generation=accessGeneration,activation=scope.projectId?aclActivation:memberActivation;
        const current=()=>scope.projectId?aclCurrent(scope.workspaceId,scope.projectId,generation,activation):memberCurrent(scope.workspaceId,generation,activation);
        try{const subject=await this.readAccessMember(scope,userId);if(!current())return false;const value=await collaboration.putMember(scope,userId,{expectedRevision:subject.revision,capabilities});if(!current())return false;this.accessMembers[`${scope.workspaceId}/${scope.projectId??''}/${userId}`]=value;
          const override=scope.projectId && this.overridePage?.items.find(row=>row.userId===userId);
          if(override)override.revision=value.revision;
          const person=!scope.projectId && this.teamPage?.items.find(row=>row.userId===userId);
          if(person)person.revision=value.revision;
          if(!scope.projectId&&this.teamPage?.ownerId===userId)this.teamPage.ownerRevision=value.revision;
          return true;}
        catch(e){if(current()){if(scope.projectId)this.aclError=errorMessage(e);else this.membersError=errorMessage(e);}return false;}
      },
      async refreshAccessMember(scope:AccessScope,userId:string):Promise<void>{
        const generation=accessGeneration,activation=scope.projectId?aclActivation:memberActivation;
        const current=()=>scope.projectId?aclCurrent(scope.workspaceId,scope.projectId,generation,activation):memberCurrent(scope.workspaceId,generation,activation);
        try{
          const item=await this.readAccessMember(scope,userId,true);
          if(!current())return;
          if(scope.projectId){
            const shown=this.overridePage?.items.find(row=>row.userId===userId);
            if(shown&&shown.revision!==item.revision)await this.loadAcl(scope.workspaceId,scope.projectId);
          }else{
            const shown=this.teamPage?.items.find(row=>row.userId===userId);
            if(shown&&shown.revision!==item.revision)await this.refreshMembersAndCurrent(scope.workspaceId);
          }
        }catch(e){if(current()){if(scope.projectId)this.aclError=errorMessage(e);else this.membersError=errorMessage(e);}}
      },
      async confirmAccess(workspaceId:string,projectId:string,userId:string,action:'confirm-inheritance'|'confirm-override',role?:AdminAclRole):Promise<boolean>{
        const generation=accessGeneration,activation=aclActivation;
        const current=()=>aclCurrent(workspaceId,projectId,generation,activation);
        if(!current()||this.aclBusyUserId!==null)return false;
        this.aclBusyUserId=userId;this.aclError=null;
        try{
          const subject=this.overridePage?.items.find(entry=>entry.userId===userId)??await this.readAccessMember({workspaceId,projectId},userId);
          if(!current())return false;
          const value=await collaboration.putMember({workspaceId,projectId},userId,{expectedRevision:subject.revision,action,...(role===undefined?{}:{role})});
          if(!current())return false;this.accessMembers[`${workspaceId}/${projectId}/${userId}`]=value;
          await this.loadAcl(workspaceId,projectId);return current();
        }catch(e){if(current())this.aclError=errorMessage(e);return false;}finally{if(current())this.aclBusyUserId=null;}
      },
      async loadManagementProjects(workspaceId:string):Promise<void>{
        const generation=accessGeneration,sequence=++directorySequence;
        if(this.managementWorkspaceId!==workspaceId)this.managementProjects=[];
        this.managementWorkspaceId=workspaceId;this.aclError=null;
        try{const rows=await collaboration.directory(workspaceId);if(generation===accessGeneration&&sequence===directorySequence)this.managementProjects=rows;}catch(e){if(generation===accessGeneration&&sequence===directorySequence)this.aclError=errorMessage(e);}
      },
      async readAccessMember(scope:AccessScope,userId:string,refresh=false):Promise<AccessMember>{
        const generation=accessGeneration;
        const key=`${scope.workspaceId}/${scope.projectId??''}/${userId}`;
        if(!refresh&&this.accessMembers[key])return this.accessMembers[key]!;
        const value=await collaboration.member(scope,userId);
        if(generation!==accessGeneration)throw new AdminApiError(0,'admin_session_changed','管理会话已变化，请重新读取当前权限');
        this.accessMembers[key]=value;return value;
      },
      /** 会话销毁后的状态重置（终审 Important 2）：装配层在登出/会话失效时调用，防换账号残留上一账号的选中/成员/树/ACL 上下文。 */
      reset(): void {
        accessGeneration+=1;
        listSequence++;memberSequence++;candidateSeq++;selectSeq++;treeSeq++;aclSeq++;
        memberScope=null;aclScope=null;
        this.$reset();
      },
      /** 清单拉取：失败 → error 上屏且不清旧清单（desktop 错误语义）。 */
      async refresh(): Promise<void> {
        const generation=accessGeneration,sequence=++listSequence;
        const current=()=>generation===accessGeneration&&sequence===listSequence;
        this.loading = true;
        try {
          const list=await client.listWorkspaces();
          if(!current())return;
          this.list=list;
          this.error = null;
        } catch (e) {
          if(current())this.error = errorMessage(e);
        } finally {
          if(current())this.loading = false;
        }
      },

      /**
       * 选中工作区：详情拉取（myRole 驱动侧栏管理入口显隐，裁定 A）。失败 → current=null
       * （防闪烁隐藏入口）+ error 上屏。竞态防护：仅最新请求落地（顺修 1）。
       */
      async select(workspaceId: string): Promise<void> {
        const generation = accessGeneration;
        const seq = ++selectSeq;
        if(this.current?.id!==workspaceId)this.current=null;
        this.currentLoading = true;
        try {
          const detail = await client.getWorkspace(workspaceId);
          if (generation !== accessGeneration || seq !== selectSeq) return;
          this.current = detail;
        } catch (e) {
          if (generation !== accessGeneration || seq !== selectSeq) return;
          this.current = null;
          this.error = errorMessage(e);
        } finally {
          if (generation === accessGeneration && seq === selectSeq) this.currentLoading = false;
        }
      },

      /** 创建：成功后自动刷新清单（裁定 B）；错误走 actionError（弹窗内呈现）。 */
      async create(input: { name: string }): Promise<boolean> {
        const generation=accessGeneration;
        if (this.submitting) return false;
        this.submitting = true;
        this.actionError = null;
        try {
          await client.createWorkspace(input);
          if(generation!==accessGeneration)return false;
          await this.refresh();
          return generation===accessGeneration;
        } catch (e) {
          if(generation===accessGeneration)this.actionError = errorMessage(e);
          return false;
        } finally {
          if(generation===accessGeneration)this.submitting = false;
        }
      },

      /** 删除：成功后自动刷新清单；删除的是 current → 清选中。错误走 actionError。 */
      async remove(workspaceId: string): Promise<boolean> {
        const generation=accessGeneration;
        if (this.submitting) return false;
        this.submitting = true;
        this.actionError = null;
        try {
          await client.deleteWorkspace(workspaceId);
          if(generation!==accessGeneration)return false;
          if (this.current?.id === workspaceId) this.current = null;
          if(generation!==accessGeneration)return false;
          await this.refresh();
          return generation===accessGeneration;
        } catch (e) {
          if(generation===accessGeneration)this.actionError = errorMessage(e);
          return false;
        } finally {
          if(generation===accessGeneration)this.submitting = false;
        }
      },

      /**
       * 成员清单拉取（任务 4，裁定 D）。403（非 ADMIN 直达 URL，裁定 C）→ forbidden=true
       * 供视图弹回列表；原因入 membersError（成员面唯一错误通道——不外溢工作区列表页通道，
       * 避免与列表刷新清空 error 的时序耦合）。
       */
      async previewTeam(workspaceId:string,template:string,people:{id:string;revision:number}[]){
        const generation=accessGeneration,activation=memberActivation;
        this.membersError=null;
        try{
          const response=await client.request({method:"POST",path:"/workspaces/"+encodeURIComponent(workspaceId)+"/team-preview",body:{template,people},schema:TeamPreview});
          return memberCurrent(workspaceId,generation,activation)?TeamPreview.parse(response):null;
        }catch(e){
          if(memberCurrent(workspaceId,generation,activation))this.membersError=errorMessage(e);
          return null;
        }
      },
      async assignTeam(workspaceId:string,template:string,people:{id:string;revision:number;review:string}[]){
        if(this.memberSubmitting||memberScope!==workspaceId)return false;
        const generation=accessGeneration,activation=memberActivation;
        this.memberSubmitting=true;
        try{
          await client.request({method:"POST",path:"/workspaces/"+encodeURIComponent(workspaceId)+"/team-batch",body:{template,people}});
          if(!memberCurrent(workspaceId,generation,activation))return false;
          for(const row of people)delete this.accessMembers[workspaceId+'//'+row.id];
          await this.refreshMembersAndCurrent(workspaceId);
          return memberCurrent(workspaceId,generation,activation);
        }catch(e){
          if(memberCurrent(workspaceId,generation,activation))this.membersError=errorMessage(e);
          return false;
        }finally{if(memberCurrent(workspaceId,generation,activation))this.memberSubmitting=false}
      },
      async memberExecutionAccess(workspace:string,project:string,user:string):Promise<MemberExecution> {
        const path = `/workspaces/${encodeURIComponent(workspace)}/projects/${encodeURIComponent(project)}/execution-access/${encodeURIComponent(user)}`;
        return MemberExecutionSchema.parse(await client.request({method:"GET",path,schema:MemberExecutionSchema}));
      },
      async loadMembers(workspaceId: string, page?:{offset:number;search:string;project?:string}): Promise<{ ok: boolean; forbidden: boolean }> {
        if(memberScope!==null&&memberScope!==workspaceId)memberActivation++;
        const activation=memberActivation;
        const generation = accessGeneration, sequence=++memberSequence;
        if(memberScope!==workspaceId){this.teamPage=null;this.members=[];this.memberBusyId=null;this.memberSubmitting=false;this.clearCandidates();}
        memberScope=workspaceId;
        const current=()=>memberCurrent(workspaceId,generation,activation)&&sequence===memberSequence;
        this.membersLoading = true;
        this.membersError = null;
        try {
          if(page){
            try{
              const result=TeamPage.parse(await client.request({method:"GET",path:"/workspaces/"+encodeURIComponent(workspaceId)+"/team",
                query:{offset:String(page.offset),search:page.search,...(page.project?{project:page.project}:{})},schema:TeamPage}));
              if(!current())return {ok:false,forbidden:false};
              this.members=result.items;
              this.teamPage={...result,...page};
              return {ok:true,forbidden:false};
            }catch(e){
              if(!(e instanceof AdminApiError && e.status===404))throw e;
            }
          }
          const entries=await client.listMembers(workspaceId);
          if (!current()) return { ok: false, forbidden: false };
          await Promise.all(entries.map(entry=>this.readAccessMember({workspaceId},entry.userId,true)));
          if (!current()) return { ok: false, forbidden: false };
          this.teamPage=null;
          this.members = entries;
          return { ok: true, forbidden: false };
        } catch (e) {
          if (!current()) return { ok: false, forbidden: false };
          const forbidden = e instanceof AdminApiError && e.status === 403;
          this.membersError = errorMessage(e);
          return { ok: false, forbidden };
        } finally {
          if (current()) this.membersLoading = false;
        }
      },

      /** 成员变更成功后的统一收口：刷新清单 + 重选 current（myRole/memberCount 变化联动）。 */
      async refreshMembersAndCurrent(workspaceId: string): Promise<void> {
        const generation = accessGeneration,activation=memberActivation;
        if(!memberCurrent(workspaceId,generation,activation))return;
        await this.loadMembers(workspaceId,this.teamPage?{offset:this.teamPage.offset,search:this.teamPage.search,project:this.teamPage.project}:undefined);
        if (!memberCurrent(workspaceId,generation,activation)) return;
        if (this.current?.id === workspaceId) await this.select(workspaceId);
      },

      /** 改角色（行级 busy 防重复提交）；OWNER 行由 UI 禁用（D6 体验层，后端 403 为准）。 */
      async changeRole(workspaceId: string, userId: string, role: AdminRole): Promise<boolean> {
        const generation = accessGeneration,activation=memberActivation;
        if(!memberCurrent(workspaceId,generation,activation))return false;
        if (this.memberBusyId !== null) return false;
        this.memberBusyId = userId;
        this.membersError = null;
        this.memberDrafts[`${workspaceId}//${userId}`]=role;
        try {
          const subject=this.teamPage?.items.find(row=>row.userId===userId)??await this.readAccessMember({workspaceId},userId);
          if (!memberCurrent(workspaceId,generation,activation)) return false;
          const actor=role==='OWNER'?(this.teamPage?{revision:this.teamPage.ownerRevision}:await this.readAccessMember({workspaceId},this.members.find(m=>m.role==='OWNER')!.userId)):undefined;
          if (!memberCurrent(workspaceId,generation,activation)) return false;
          await client.setMemberRole(workspaceId, userId, role,subject.revision,actor?.revision);
          if (!memberCurrent(workspaceId,generation,activation)) return false;
          delete this.accessMembers[`${workspaceId}//${userId}`];
          delete this.memberDrafts[`${workspaceId}//${userId}`];
          await this.refreshMembersAndCurrent(workspaceId);
          return memberCurrent(workspaceId,generation,activation);
        } catch (e) {
          if (memberCurrent(workspaceId,generation,activation)) this.membersError = errorMessage(e);
          return false;
        } finally {
          if (memberCurrent(workspaceId,generation,activation)) this.memberBusyId = null;
        }
      },

      /** 添加成员（§3.2 PUT 对非成员即创建行）。 */
      async addMember(workspaceId: string, userId: string, role: AdminRole,expectedRevision?:number): Promise<boolean> {
        const generation = accessGeneration,activation=memberActivation;
        if(!memberCurrent(workspaceId,generation,activation))return false;
        if (this.memberSubmitting) return false;
        this.memberSubmitting = true;
        this.membersError = null;
        try {
          const revision=expectedRevision??(await this.readAccessMember({workspaceId},userId)).revision;
          if (!memberCurrent(workspaceId,generation,activation)) return false;
          await client.setMemberRole(workspaceId, userId, role,revision);
          if (!memberCurrent(workspaceId,generation,activation)) return false;
          delete this.accessMembers[`${workspaceId}//${userId}`];
          await this.refreshMembersAndCurrent(workspaceId);
          return memberCurrent(workspaceId,generation,activation);
        } catch (e) {
          if (memberCurrent(workspaceId,generation,activation)) this.membersError = errorMessage(e);
          return false;
        } finally {
          if (memberCurrent(workspaceId,generation,activation)) this.memberSubmitting = false;
        }
      },

      /** member-candidates 只返回非成员。目录分页或有筛选时还要搜索成员，不改变当前清单。 */
      async searchCandidates(workspaceId: string, q: string): Promise<void> {
        const keyword = q.trim();
        const generation=accessGeneration;
        const seq = ++candidateSeq;
        if (!keyword) {
          this.candidates = [];
          this.candidatesError = null;
          this.candidatesLoading = false; // 在途请求已被序号作废，此处不复位将滞留 true（任务 3 审查重要 1）
          return;
        }
        this.candidatesLoading = true;
        try {
          const page = this.teamPage;
          const needDirectory = memberScope === workspaceId &&
            (page ? page.total > page.items.length || !!page.search.trim() : this.membersLoading);
          const [outsiders, directory] = await Promise.all([
            client.searchUserCandidates(workspaceId, keyword, 10),
            needDirectory ? client.request({
              method: "GET", path: "/workspaces/" + encodeURIComponent(workspaceId) + "/team",
              query: { search: keyword, offset: "0" }, schema: TeamPage,
            }).then(result => TeamPage.parse(result).items).catch(error => {
              // 兼容旧服务端首次清单仍在转入 /members 的情形。
              if (!page && error instanceof AdminApiError && error.status === 404) return [];
              throw error;
            }) : [],
          ]);
          if (generation===accessGeneration && seq === candidateSeq) {
            this.candidates = [
              ...directory.filter(row => !row.disabled).map(({userId, username, displayName}) => ({id: userId, username, displayName})),
              ...outsiders,
            ];
            this.candidatesError = null;
          }
        } catch (e) {
          if (generation===accessGeneration && seq === candidateSeq) {
            this.candidates = [];
            this.candidatesError = errorMessage(e);
          }
        } finally {
          if (generation===accessGeneration && seq === candidateSeq) this.candidatesLoading = false;
        }
      },

      /** 添加成功后由视图调用复位候选区。 */
      clearCandidates(): void {
        candidateSeq += 1; // 在途响应作废
        this.candidates = [];
        this.candidatesError = null;
        this.candidatesLoading = false; // 同上：作废在途请求后必须亲手复位 loading（任务 3 审查重要 1）
      },

      /** 移除成员（行级 busy；OWNER 行由 UI 禁用）。 */
      async removeMember(workspaceId: string, userId: string): Promise<boolean> {
        const generation = accessGeneration,activation=memberActivation;
        if(!memberCurrent(workspaceId,generation,activation))return false;
        if (this.memberBusyId !== null) return false;
        this.memberBusyId = userId;
        this.membersError = null;
        try {
          const subject=this.teamPage?.items.find(row=>row.userId===userId)??await this.readAccessMember({workspaceId},userId);
          if (!memberCurrent(workspaceId,generation,activation)) return false;
          await client.removeMember(workspaceId, userId,subject.revision);
          if (!memberCurrent(workspaceId,generation,activation)) return false;
          delete this.accessMembers[`${workspaceId}//${userId}`];
          await this.refreshMembersAndCurrent(workspaceId);
          return memberCurrent(workspaceId,generation,activation);
        } catch (e) {
          if (memberCurrent(workspaceId,generation,activation)) this.membersError = errorMessage(e);
          return false;
        } finally {
          if (memberCurrent(workspaceId,generation,activation)) this.memberBusyId = null;
        }
      },

      /**
       * 拉取工作区树（任务 5，裁定 A/C）：项目清单与 projects[].myRole 来源；失败 → aclError
       * 上屏（ACL 页顶部 alert 单通道）。竞态防护（收口顺修）：工作区切换乱序完成时以最新
       * 请求为准，与 aclSeq/selectSeq 同口径。
       */
      async loadTree(workspaceId: string): Promise<void> {
        const generation = accessGeneration;
        const seq = ++treeSeq;
        this.treeLoading = true;
        try {
          const tree = await client.getTree(workspaceId);
          if (generation !== accessGeneration || seq !== treeSeq) return;
          this.tree = tree;
        } catch (e) {
          if (generation !== accessGeneration || seq !== treeSeq) return;
          this.aclError = errorMessage(e);
        } finally {
          if (generation === accessGeneration && seq === treeSeq) this.treeLoading = false;
        }
      },

      /**
       * 拉取项目 ACL 行（任务 5，裁定 A）。竞态防护：项目切换乱序完成时以最新请求为准
       * （select 同款序号口径，任务 4 审查备案 4）。
       */
      async loadAcl(workspaceId: string, projectId: string, page?:{search:string;offset:number}): Promise<void> {
        if(aclScope!==null&&aclScope!==`${workspaceId}/${projectId}`)aclActivation++;
        const generation = accessGeneration,activation=aclActivation;
        if(aclScope!==`${workspaceId}/${projectId}`){this.aclEntries=[];this.overridePage=null;this.aclBusyUserId=null;this.aclSubmitting=false;}
        aclScope=`${workspaceId}/${projectId}`;
        const seq = ++aclSeq;
        this.aclLoading = true;
        try {
          const query=page??{search:this.overridePage?.search??'',offset:this.overridePage?.offset??0};
          if(page||this.overridePage)try {
            const result=OverridePage.parse(await client.request({method:"GET",path:"/workspaces/"+encodeURIComponent(workspaceId)+"/project-team",
              schema:OverridePage,query:{project:projectId,search:query.search,offset:String(query.offset)}}));
            if(generation!==accessGeneration||seq!==aclSeq)return;
            this.overridePage={...result,...query};
            this.aclEntries=result.items;
            this.aclProjectId=projectId;
            return;
          }catch(e){
            if(!(e instanceof AdminApiError&&e.status===404))throw e;
          }
          const entries = await client.listAcl(workspaceId, projectId);
          if (generation !== accessGeneration || seq !== aclSeq) return;
          await Promise.all(entries.map(entry=>this.readAccessMember({workspaceId,projectId},entry.userId)));
          if (generation !== accessGeneration || seq !== aclSeq) return;
          this.overridePage=null;
          this.aclEntries = entries;
          this.aclProjectId = projectId;
        } catch (e) {
          if (generation !== accessGeneration || seq !== aclSeq) return;
          this.aclError = errorMessage(e);
        } finally {
          if (generation === accessGeneration && seq === aclSeq) this.aclLoading = false;
        }
      },

      /** ACL 变更成功后的统一收口：重载当前项目 ACL 行 + 重载树（myRole 变化联动，裁定 B/C）。
       * 树重载以 tree.workspaceId 归属判定（防跨工作区覆写），不依赖选中详情 current。 */
      async refreshAclAndTree(workspaceId: string, projectId: string): Promise<void> {
        const generation = accessGeneration,activation=aclActivation;
        if(!aclCurrent(workspaceId,projectId,generation,activation))return;
        await this.loadAcl(workspaceId, projectId);
        if (!aclCurrent(workspaceId,projectId,generation,activation)) return;
        await this.loadManagementProjects(workspaceId);
        if (!aclCurrent(workspaceId,projectId,generation,activation)) return;
        if (this.tree?.workspaceId === workspaceId) await this.loadTree(workspaceId);
      },

      /**
       * 设置 ACL 行（PUT；NONE=拒之门外，任务 5 裁定 B——行仍在显示 NONE）。行级 busy 防重复提交。
       */
      async setAclEntry(workspaceId: string, projectId: string, input: { userId: string; role: AdminAclRole }): Promise<boolean> {
        const generation = accessGeneration,activation=aclActivation;
        if(!aclCurrent(workspaceId,projectId,generation,activation))return false;
        if (this.aclBusyUserId !== null) return false;
        this.aclBusyUserId = input.userId;
        this.aclError = null;
        this.aclDrafts[`${workspaceId}/${projectId}/${input.userId}`]=input.role;
        try {
          const subject=this.overridePage?.items.find(entry=>entry.userId===input.userId)??await this.readAccessMember({workspaceId,projectId},input.userId);
          if (!aclCurrent(workspaceId,projectId,generation,activation)) return false;
          await client.setAclEntry(workspaceId, projectId, {...input,expectedRevision:subject.revision});
          if (!aclCurrent(workspaceId,projectId,generation,activation)) return false;
          delete this.accessMembers[`${workspaceId}/${projectId}/${input.userId}`];
          delete this.aclDrafts[`${workspaceId}/${projectId}/${input.userId}`];
          await this.refreshAclAndTree(workspaceId, projectId);
          return aclCurrent(workspaceId,projectId,generation,activation);
        } catch (e) {
          if (aclCurrent(workspaceId,projectId,generation,activation)) this.aclError = errorMessage(e);
          return false;
        } finally {
          if (aclCurrent(workspaceId,projectId,generation,activation)) this.aclBusyUserId = null;
        }
      },

      /**
       * 添加 ACL 行（收口顺修：对齐 members addMember 先例——aclSubmitting 在途/防重复提交，
       * 添加按钮 loading 生效；与行级 aclBusyUserId 通道分离）。
       */
      async addAclEntry(workspaceId: string, projectId: string, input: { userId: string; role: AdminAclRole;expectedRevision?:number }): Promise<boolean> {
        const generation = accessGeneration,activation=aclActivation;
        if(!aclCurrent(workspaceId,projectId,generation,activation))return false;
        if (this.aclSubmitting) return false;
        this.aclSubmitting = true;
        this.aclError = null;
        try {
          const revision=input.expectedRevision??(await this.readAccessMember({workspaceId,projectId},input.userId)).revision;
          if (!aclCurrent(workspaceId,projectId,generation,activation)) return false;
          await client.setAclEntry(workspaceId, projectId, {...input,expectedRevision:revision});
          if (!aclCurrent(workspaceId,projectId,generation,activation)) return false;
          delete this.accessMembers[`${workspaceId}/${projectId}/${input.userId}`];
          await this.refreshAclAndTree(workspaceId, projectId);
          return aclCurrent(workspaceId,projectId,generation,activation);
        } catch (e) {
          if (aclCurrent(workspaceId,projectId,generation,activation)) this.aclError = errorMessage(e);
          return false;
        } finally {
          if (aclCurrent(workspaceId,projectId,generation,activation)) this.aclSubmitting = false;
        }
      },

      /**
       * 删除 ACL 行（DELETE ?userId=，契约修订 2026-09-04：删行=恢复工作区角色继承——行消失）。
       */
      async removeAclEntry(workspaceId: string, projectId: string, userId: string): Promise<boolean> {
        const generation = accessGeneration,activation=aclActivation;
        if(!aclCurrent(workspaceId,projectId,generation,activation))return false;
        if (this.aclBusyUserId !== null) return false;
        this.aclBusyUserId = userId;
        this.aclError = null;
        try {
          const subject=this.overridePage?.items.find(entry=>entry.userId===userId)??await this.readAccessMember({workspaceId,projectId},userId);
          if (!aclCurrent(workspaceId,projectId,generation,activation)) return false;
          await client.deleteAclEntry(workspaceId, projectId, userId,subject.revision);
          if (!aclCurrent(workspaceId,projectId,generation,activation)) return false;
          delete this.accessMembers[`${workspaceId}/${projectId}/${userId}`];
          await this.refreshAclAndTree(workspaceId, projectId);
          return aclCurrent(workspaceId,projectId,generation,activation);
        } catch (e) {
          if (aclCurrent(workspaceId,projectId,generation,activation)) this.aclError = errorMessage(e);
          return false;
        } finally {
          if (aclCurrent(workspaceId,projectId,generation,activation)) this.aclBusyUserId = null;
        }
      },
    },
  })(createPinia());
}

export type WorkspacesStore = ReturnType<typeof createWorkspacesStore>;
