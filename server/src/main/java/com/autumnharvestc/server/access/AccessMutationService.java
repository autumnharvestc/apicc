package com.autumnharvestc.server.access;

import com.autumnharvestc.server.core.*;
import com.autumnharvestc.server.store.*;
import com.autumnharvestc.server.admin.AccountResponsibilities;
import com.autumnharvestc.server.admin.SensitiveOperation;
import org.springframework.context.ApplicationEventPublisher;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** All access writes, irreversible invalidation and safe audit share one transaction. */
@Service
public class AccessMutationService {
    private final AclRepo acl;
    private final MembershipRepo memberships;
    private final UserRepo users;
    private final TokenRepo tokens;
    private final WorkspaceRepo workspaces;
    private final ProjectRepo projects;
    private final ProjectAccessService access;
    private final PermissionService permissions;
    private final AccessRepo records;
    private final AccountResponsibilities responsibilities;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate transactions;
    private final com.autumnharvestc.server.collaboration.policy.CollaborationPolicyRepo collaborationPolicyLocks;
    private final org.springframework.beans.factory.ObjectProvider<com.autumnharvestc.server.collaboration.grants.GrantService> grants;

    public AccessMutationService(AclRepo acl,MembershipRepo memberships,UserRepo users,TokenRepo tokens,
                                  WorkspaceRepo workspaces,ProjectRepo projects,ProjectAccessService access,
                                  PermissionService permissions,AccessRepo records,PlatformTransactionManager manager,
                                  com.autumnharvestc.server.collaboration.policy.CollaborationPolicyRepo collaborationPolicyLocks,
                                  AccountResponsibilities responsibilities,ApplicationEventPublisher events,
                                  org.springframework.beans.factory.ObjectProvider<com.autumnharvestc.server.collaboration.grants.GrantService> grants) {
        this.acl=acl;this.memberships=memberships;this.users=users;this.tokens=tokens;this.workspaces=workspaces;
        this.projects=projects;this.access=access;this.permissions=permissions;this.records=records;
        transactions=new TransactionTemplate(manager);
        this.collaborationPolicyLocks=collaborationPolicyLocks;this.grants=grants;
        this.responsibilities=responsibilities;this.events=events;
    }
    private enum Authority { WORKSPACE_ADMIN, PROJECT_ADMIN, SUPERADMIN }

    private void actor(UserAccount presented,Long ws,Long project,Authority authority) {
        UserAccount current=users.lockById(presented.id()).orElseThrow(AccessMutationService::forbidden);
        if(current.disabled())throw forbidden();
        if(authority==Authority.SUPERADMIN){
            if(current.role()!=PlatformRole.SUPERADMIN)throw new ApiException(HttpStatus.FORBIDDEN,"superadmin_required","需要平台超级管理员权限");
            return;
        }
        if(workspaces.findById(ws).isEmpty())throw new ApiException(HttpStatus.NOT_FOUND,"workspace_not_found","工作区不存在");
        Role workspaceRole=memberships.findRole(ws,current.id()).orElseThrow(AccessMutationService::forbidden);
        boolean allowed=permissions.isAdmin(workspaceRole);
        if(!allowed&&authority==Authority.PROJECT_ADMIN)
            allowed=access.resolve(current.id(),ws,project).effectiveRole().map(permissions::isAdmin).orElse(false);
        if(!allowed)throw forbidden();
    }
    private void scope(Long ws,Long project) {
        if(workspaces.findById(ws).isEmpty())throw new ApiException(HttpStatus.NOT_FOUND,"workspace_not_found","工作区不存在");
        if(project!=null&&projects.find(project).filter(p->p.workspaceId().equals(ws)).isEmpty())
            throw new ApiException(HttpStatus.NOT_FOUND,"project_not_found","项目不存在");
    }
    private record AuthoritySnapshot(Map<AccessRepo.SubjectProject,Integer> ordinary,Map<AccessRepo.SubjectProject,Boolean> sync) {}
    private AuthoritySnapshot before(Long ws,Long project,Long userId) {
        var result=new LinkedHashMap<AccessRepo.SubjectProject,Integer>();
        var sync=new LinkedHashMap<AccessRepo.SubjectProject,Boolean>();
        for(var subject:records.affected(ws,project,userId)){
            var view=access.resolve(subject.userId(),subject.workspaceId(),subject.projectId());
            result.put(subject,qualification(view));sync.put(subject,view.capabilities().contains(Capability.SYNC_CHECK));
        }
        return new AuthoritySnapshot(result,sync);
    }
    private int qualification(ProjectAccessView view) {
        int mask=view.effectiveRole().isPresent()?1:0;
        if(view.capabilities().contains(Capability.HISTORY_READ))mask|=2;
        if(view.capabilities().contains(Capability.PUBLICATION_MANAGE))mask|=4;
        if(view.capabilities().contains(Capability.MOCK_MANAGE))mask|=8;
        return mask;
    }
    private void finish(UserAccount caller,AuthoritySnapshot before,Long ws,Long project,Long userId,boolean forceInvalidation) {
        var affected=new LinkedHashSet<>(before.ordinary().keySet());affected.addAll(records.affected(ws,project,userId));
        var generations=new LinkedHashSet<List<Long>>();
        var lost=new ArrayList<AccessRepo.SubjectProject>();
        for(var subject:affected){
            var view=access.resolve(subject.userId(),subject.workspaceId(),subject.projectId());
            int old=before.ordinary().getOrDefault(subject,0),now=qualification(view);
            if(forceInvalidation||(old&~now)!=0){records.advanceResponsibilityEpoch(subject.workspaceId(),subject.projectId(),subject.userId());lost.add(subject);}
            if(forceInvalidation||(before.sync().getOrDefault(subject,false)&&!view.capabilities().contains(Capability.SYNC_CHECK)))records.advanceSyncCheckEpoch(subject.workspaceId(),subject.projectId(),subject.userId());
            generations.add(List.of(subject.workspaceId(),subject.projectId()));
        }
        for(var generation:generations)records.advanceProjectRevision(generation.get(0),generation.get(1));
        grants.getObject().responsibilityLost(caller.id(),lost);
    }
    private void transaction(Runnable body) {
        try{transactions.executeWithoutResult(tx->{collaborationPolicyLocks.lockGate();records.lockGate();body.run();});}
        catch(DuplicateKeyException ex){throw conflict();}
    }
    private void prepare(UserAccount caller,Long ws,Long project,Long userId,boolean policy,Authority authority) {
        records.lockScope(ws,project,userId,policy);
        records.lockActorMembership(ws,caller.id());
        if(userId!=null)users.lockById(userId);
        actor(caller,ws,project,authority);
        scope(ws,project);
        if(userId!=null&&users.findById(userId).isEmpty())throw new ApiException(HttpStatus.NOT_FOUND,"user_not_found","目标用户不存在");
    }
    /** Evaluate after prepare() has locked the live membership. Only directory sync or
     * offboarding can replace/remove managed positions. Project ACLs remain independent. */
    private void requireManualMembership(Long ws,Long userId) {
        if(memberships.managed(userId).containsKey(ws))
            throw new ApiException(HttpStatus.CONFLICT,"managed_membership","目录成员由身份源管理");
    }
    private void writeMemberRole(UserAccount caller,Long ws,Long userId,Role role,long expected,JsonNode expectedActor) {
        Role current=memberships.findRole(ws,userId).orElse(null);
        if(current==Role.OWNER)throw new ApiException(HttpStatus.FORBIDDEN,"owner_immutable","不能变更 OWNER 的角色");
        requireManualMembership(ws,userId);
        if(role==Role.OWNER){
            if(memberships.findRole(ws,caller.id()).orElse(null)!=Role.OWNER)
                throw new ApiException(HttpStatus.FORBIDDEN,"requires_owner","提升为 OWNER 仅工作区 OWNER 可执行");
            // prepare locked the recipient. Membership revision alone misses account deactivation.
            if(users.findById(userId).orElseThrow().disabled())
                throw new ApiException(HttpStatus.CONFLICT,"target_not_active_member","无法将所有权移交给已停用账号");
            long actorRevision=AccessRequests.actorRevision(expectedActor);
            if(records.changeMember(ws,userId,expected)==0)throw conflict();
            if(records.changeMember(ws,caller.id(),actorRevision)==0)throw conflict();
            if(current==null){acl.suspendPositiveOverrides(ws,userId);memberships.insert(ws,userId,Role.OWNER);}
            else memberships.updateRole(ws,userId,Role.OWNER);
            memberships.updateRole(ws,caller.id(),Role.ADMIN);
        }else{
            if(records.changeMember(ws,userId,expected)==0)throw conflict();
            if(current==null){acl.suspendPositiveOverrides(ws,userId);memberships.insert(ws,userId,role);}
            else memberships.updateRole(ws,userId,role);
        }
    }
    /** TeamDirectory has checked each preview. The role and capability patch are one atomic
     * change. Preserve both audited member revisions and compare authority only across the commit. */
    void putReviewedTeamMember(UserAccount caller,Long ws,Long userId,Role role,long expected,java.util.Map<String,String> modes) {
        transaction(()->{
            prepare(caller,ws,null,userId,false,Authority.WORKSPACE_ADMIN);
            if(role==Role.OWNER||users.findById(userId).orElseThrow().disabled())throw conflict();
            var before=before(ws,null,userId);
            writeMemberRole(caller,ws,userId,role,expected,null);
            var revision=records.memberRevision(ws,userId);
            records.audit(caller.id(),ws,null,userId,revision,"member-role-updated");
            if(records.changeMember(ws,userId,revision)==0)throw conflict();
            records.patchTeamCapabilities(ws,userId,modes);
            finish(caller,before,ws,null,userId,false);
            records.audit(caller.id(),ws,null,userId,records.memberRevision(ws,userId),"member-access-updated");
        });
    }
    public void putMember(UserAccount caller,Long ws,Long userId,Role role,long expected,JsonNode expectedActor) {
        transaction(()->{
            prepare(caller,ws,null,userId,false,Authority.WORKSPACE_ADMIN);
            var before=before(ws,null,role==Role.OWNER?null:userId);
            writeMemberRole(caller,ws,userId,role,expected,expectedActor);
            finish(caller,before,ws,null,role==Role.OWNER?null:userId,false);
            records.audit(caller.id(),ws,null,userId,records.memberRevision(ws,userId),role==Role.OWNER?"workspace-owner-transferred":"member-role-updated");
        });
    }
    public void removeMember(UserAccount caller,Long ws,Long userId,long expected) {
        transaction(()->{
            prepare(caller,ws,null,userId,false,Authority.WORKSPACE_ADMIN);
            Role role=memberships.findRole(ws,userId).orElseThrow(()->new ApiException(HttpStatus.NOT_FOUND,"member_not_found","目标不是工作区成员"));
            if(role==Role.OWNER)throw new ApiException(HttpStatus.FORBIDDEN,"owner_immutable","不能移除 OWNER");
            requireManualMembership(ws,userId);
            var before=before(ws,null,userId);
            records.retainDeletedMember(ws,userId,expected);records.advanceMembershipEpoch(ws,userId);
            acl.suspendPositiveOverrides(ws,userId);memberships.delete(ws,userId);
            finish(caller,before,ws,null,userId,true);
            records.audit(caller.id(),ws,null,userId,records.memberRevision(ws,userId),"member-removed");
        });
    }
    public void putAcl(UserAccount caller,Long ws,Long project,Long userId,AclRole role,long expected) {
        transaction(()->{
            prepare(caller,ws,project,userId,false,Authority.WORKSPACE_ADMIN);var before=before(ws,project,userId);
            if(acl.compareAndSet(ws,project,userId,role,expected,caller.id(),records.membershipEpoch(ws,userId))==0)throw conflict();
            finish(caller,before,ws,project,userId,false);records.audit(caller.id(),ws,project,userId,acl.revision(ws,project,userId),"project-role-confirmed");
        });
    }
    public void deleteAcl(UserAccount caller,Long ws,Long project,Long userId,long expected) {
        transaction(()->{
            prepare(caller,ws,project,userId,false,Authority.WORKSPACE_ADMIN);var before=before(ws,project,userId);
            if(acl.compareAndDelete(ws,project,userId,expected)==0)throw conflict();
            finish(caller,before,ws,project,userId,false);records.audit(caller.id(),ws,project,userId,acl.revision(ws,project,userId),"project-inheritance-confirmed");
        });
    }
    public void updatePolicy(UserAccount caller,Long ws,Long project,AccessRequests.PolicyUpdate update) {
        transaction(()->{
            prepare(caller,ws,project,null,true,project==null?Authority.WORKSPACE_ADMIN:Authority.PROJECT_ADMIN);
            var before=before(ws,project,null);long scope=project==null?0:project;
            if(records.changePolicy(ws,scope,update.expectedRevision())==0)throw conflict();records.patchDefaults(ws,scope,update.defaults());
            finish(caller,before,ws,project,null,false);records.audit(caller.id(),ws,project,null,records.policyRevision(ws,scope),"capability-defaults-updated");
        });
    }
    public void updateAccessMember(UserAccount caller,Long ws,Long project,Long userId,AccessRequests.MemberUpdate update) {
        transaction(()->{
            boolean roleMutation=update.role()!=null||!update.action().equals("update");
            prepare(caller,ws,project,userId,false,project==null||roleMutation?Authority.WORKSPACE_ADMIN:Authority.PROJECT_ADMIN);
            if(!update.capabilities().isEmpty()&&(users.findById(userId).orElseThrow().disabled()||memberships.findRole(ws,userId).isEmpty()))
                throw new ApiException(HttpStatus.CONFLICT,"target_not_active_member","目标须是当前启用的成员");
            boolean transfer=project==null&&"OWNER".equals(update.role());
            var before=before(ws,project,transfer?null:userId);
            if(project==null){
                if(update.role()!=null)writeMemberRole(caller,ws,userId,Role.valueOf(update.role()),update.expectedRevision(),update.expectedActorRevision());
                else if(records.changeMember(ws,userId,update.expectedRevision())==0)throw conflict();
            }else{
                int changed=update.action().equals("confirm-inheritance")?acl.compareAndDelete(ws,project,userId,update.expectedRevision()):
                        update.role()!=null?acl.compareAndSet(ws,project,userId,AclRole.valueOf(update.role()),update.expectedRevision(),caller.id(),records.membershipEpoch(ws,userId)):
                        acl.changeCapabilities(ws,project,userId,update.expectedRevision());
                if(changed==0)throw conflict();
            }
            records.patchCapabilities(ws,project==null?0:project,userId,update.capabilities());
            finish(caller,before,ws,project,transfer?null:userId,false);
            records.audit(caller.id(),ws,project,userId,project==null?records.memberRevision(ws,userId):acl.revision(ws,project,userId),"member-access-updated");
        });
    }
    public void setAdminWorkspaceRole(UserAccount caller,Long ws,Long userId,Role role,long expected) {
        transaction(()->{
            prepare(caller,ws,null,userId,false,Authority.SUPERADMIN);
            if(memberships.findRole(ws,userId).orElse(null)==Role.OWNER)throw new ApiException(HttpStatus.FORBIDDEN,"owner_immutable","不能变更 OWNER 的角色");
            requireManualMembership(ws,userId);
            var before=before(ws,null,userId);
            if(records.changeMember(ws,userId,expected)==0)throw conflict();
            events.publishEvent(new SensitiveOperation(caller.id(),userId,"workspace-role",ws,role.name(),expected));
            if(memberships.findRole(ws,userId).isPresent())memberships.updateRole(ws,userId,role);
            else{acl.suspendPositiveOverrides(ws,userId);memberships.insert(ws,userId,role);}
            finish(caller,before,ws,null,userId,false);records.audit(caller.id(),ws,null,userId,records.memberRevision(ws,userId),"admin-member-role-updated");
        });
    }
    public void setAccountState(UserAccount caller,Long userId,boolean disabled,long expected) {
        transaction(()->{
            UserAccount target=users.lockById(userId).orElse(null);
            for(var subject:records.affected(null,null,userId))records.lockScope(subject.workspaceId(),subject.projectId(),null,false);
            actor(caller,null,null,Authority.SUPERADMIN);
            var before=before(null,null,userId);
            if(target==null)throw new ApiException(HttpStatus.NOT_FOUND,"user_not_found","未找到账号");
            if(caller.id().equals(userId)&&disabled)throw new ApiException(HttpStatus.BAD_REQUEST,"cannot_disable_self","不能停用自己的账号");
            if(!disabled && users.directoryDeparted(userId))
                throw new ApiException(HttpStatus.CONFLICT,"directory_departed","请先由目录确认账号重入");
            if(users.compareAndSetDisabled(userId,disabled,expected)==0)throw conflict();
            if(disabled){
                if(target.disabled())users.retainManualHold(userId);
                tokens.revokeAllByUser(userId, com.autumnharvestc.server.store.TokenRepo.Revocation.ACCOUNT_DISABLED);
                if(!target.disabled())responsibilities.suspend(userId,null);
            }else if(users.departed(userId)){
                if(!memberships.workspacesOf(userId,true).isEmpty())
                    throw new ApiException(HttpStatus.CONFLICT,"succession_required","请先完成离职账号的工作区所有权交接");
                users.markDeparture(userId,false);
            }
            finish(caller,before,null,null,userId,!target.disabled()&&disabled);
            records.audit(caller.id(),null,null,userId,users.stateRevision(userId),disabled?"account-disabled":"account-enabled");
        });
    }
    /** A departure detaches ordinary positions. The OWNER stays frozen until a separate decision. */
    public void depart(UserAccount caller,Long userId,long expected) {
        transaction(()->{
            setAccountState(caller,userId,true,expected);
            users.markDeparture(userId,true);
            for(long ws:memberships.workspacesOf(userId,false)) {
                records.lockScope(ws,null,userId,false);
                var before=before(ws,null,userId);
                detach(ws,userId,records.memberRevision(ws,userId));
                finish(caller,before,ws,null,userId,true);
                records.audit(caller.id(),ws,null,userId,records.memberRevision(ws,userId),"member-departed");
            }
        });
    }
    private void detach(Long ws,Long userId,long expected) {
        records.retainDeletedMember(ws,userId,expected);
        records.advanceMembershipEpoch(ws,userId);
        acl.suspendPositiveOverrides(ws,userId);
        memberships.delete(ws,userId);
    }

    /** Only the transactionally approved handoff path may use this entry point.
     * Active owners consent themselves. Frozen owners are detached after the recipient accepts. */
    public void succeedOwner(UserAccount admin,Long ws,Long previous,Long successor,long outgoingRevision,long incomingRevision) {
        transaction(()->{
            prepare(admin,ws,null,successor,false,Authority.SUPERADMIN);
            records.lockScope(ws,null,previous,false);
            var outgoing=users.lockById(previous).orElseThrow(AccessMutationService::forbidden);
            if(memberships.findRole(ws,previous).orElse(null)!=Role.OWNER || previous.equals(successor)
                    || memberships.findRole(ws,successor).isEmpty() || memberships.managed(successor).containsKey(ws)
                    || users.findById(successor).orElseThrow().disabled())throw forbidden();
            var before=before(ws,null,null);
            if(records.changeMember(ws,successor,incomingRevision)==0)throw conflict();
            memberships.updateRole(ws,successor,Role.OWNER);
            if(outgoing.disabled())detach(ws,previous,outgoingRevision);
            else{
                if(records.changeMember(ws,previous,outgoingRevision)==0)throw conflict();
                memberships.updateRole(ws,previous,Role.ADMIN);
            }
            finish(admin,before,ws,null,null,false);
            records.audit(admin.id(),ws,null,successor,records.memberRevision(ws,successor),"workspace-owner-transferred");
        });
    }
    /** Internal only. A validated issuer or an authenticated platform sync supplies the desired scope. */
    public void directoryMemberships(UserAccount actor,Long userId,Map<Long,MembershipRepo.DirectoryScope> desired) {
        transaction(()->{
            var current=memberships.managed(userId);
            var scopes=new TreeSet<>(current.keySet());
            scopes.addAll(desired.keySet());
            for(Long ws:scopes) {
                var target=desired.get(ws);
                var existing=current.get(ws);
                if(Objects.equals(target,existing))continue;
                records.lockScope(ws,null,userId,false);
                var role=memberships.findRole(ws,userId);
                // Never replace an independently granted position or take over an OWNER.
                if(role.isPresent() && (existing==null || role.get()==Role.OWNER)) continue;
                if(target!=null) {
                    if(target.role()!=Role.VIEWER && target.role()!=Role.EDITOR)throw forbidden();
                    scope(ws,null);
                    for(long project:target.projects()) scope(ws,project);
                }
                var before=before(ws,null,userId);
                if(existing!=null)responsibilities.suspend(userId,ws);
                if(records.changeMember(ws,userId,records.memberRevision(ws,userId))==0)throw conflict();
                if(target==null) {
                    records.advanceMembershipEpoch(ws,userId);
                    acl.suspendPositiveOverrides(ws,userId);
                    memberships.delete(ws,userId);
                } else {
                    if(role.isEmpty()) {
                        acl.suspendPositiveOverrides(ws,userId);
                        memberships.insert(ws,userId,target.role());
                    } else memberships.updateRole(ws,userId,target.role());
                    memberships.restrict(ws,userId,target);
                }
                tokens.revokeAllByUser(userId, com.autumnharvestc.server.store.TokenRepo.Revocation.IDENTITY_CHANGED);
                finish(actor,before,ws,null,userId,existing!=null);
                records.audit(actor.id(),ws,null,userId,records.memberRevision(ws,userId),
                        target==null?"directory-removed":"directory-mapped");
            }
        });
    }

    public static ApiException conflict(){return new ApiException(HttpStatus.CONFLICT,"access_revision_conflict","授权修订已变化，请刷新后重试");}
    private static ApiException forbidden(){return new ApiException(HttpStatus.FORBIDDEN,"forbidden","当前账号或权限不可用");}
}
