package com.autumnharvestc.server.workspace;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.core.EntityIds;
import com.autumnharvestc.server.core.Role;
import com.autumnharvestc.server.store.AclRepo;
import com.autumnharvestc.server.store.FileVersionRepo;
import com.autumnharvestc.server.store.GroupRecord;
import com.autumnharvestc.server.store.GroupRepo;
import com.autumnharvestc.server.store.MembershipRepo;
import com.autumnharvestc.server.store.ProjectRepo;
import com.autumnharvestc.server.store.UserAccount;
import com.autumnharvestc.server.store.UserRepo;
import com.autumnharvestc.server.store.WorkspaceRecord;
import com.autumnharvestc.server.store.WorkspaceRepo;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;

/**
 * 工作区用例（规格 m3 §3.2）：列表/创建/详情/删除。
 * 事务约定（裁定 B + 计划要求的例外）：默认不使用 @Transactional——各写步骤以单条语句自持原子；
 * 例外是 create：三次 DB 写（工作区行/OWNER 成员行/默认分组行）包裹同一事务，任一失败全部回滚，
 * 不产生「有工作区、无默认分组」的永久半状态（审查修复）。
 * F7b 删除一致性例外：OWNER 校验后按项目 ID 顺序锁定全部项目，单事务清 memberships/project_acl/file_versions
 * → projects → groups（fk_projects_group 依赖顺序：先删引用行再删被引用行）→ 删工作区行。
 * 内容随 file_versions.content 入库（规格 §5），磁盘内容树退役——建区/删区不再有任何目录操作。
 * id 口径（规格 2026-09-09 BIGINT 化）：对外路径 id 为字符串化数字，控制器接 String、
 * 服务层首行 EntityIds.parse；服务间内调直接传 long。
 */
@Service
public class WorkspaceService {

    /** 规格 2026-09-08 §4：每工作区固定一个不可删改的「默认分组」。 */
    public static final String DEFAULT_GROUP_NAME = "默认分组";

    private final WorkspaceRepo workspaces;
    private final UserRepo users;
    private final MembershipRepo memberships;
    private final AclRepo acl;
    private final FileVersionRepo fileVersions;
    private final GroupRepo groups;
    private final ProjectRepo projects;
    private final WorkspaceGuard guard;
    private final com.autumnharvestc.server.access.AccessRepo accessRecords;
    private final com.autumnharvestc.server.collaboration.artifacts.CollaborationStorage collaborationStorage;
    private final com.autumnharvestc.server.sync.SyncRepo synchronization;
    private final com.autumnharvestc.server.execution.ExecutionScopeCleanup execution;

    public WorkspaceService(WorkspaceRepo workspaces,
                            UserRepo users,
                            MembershipRepo memberships,
                            AclRepo acl,
                            FileVersionRepo fileVersions,
                            GroupRepo groups,
                            ProjectRepo projects,
                            WorkspaceGuard guard,com.autumnharvestc.server.access.AccessRepo accessRecords,com.autumnharvestc.server.collaboration.artifacts.CollaborationStorage collaborationStorage,com.autumnharvestc.server.sync.SyncRepo synchronization,
                            com.autumnharvestc.server.execution.ExecutionScopeCleanup execution) {
        this.workspaces = workspaces;
        this.users = users;
        this.memberships = memberships;
        this.acl = acl;
        this.fileVersions = fileVersions;
        this.groups = groups;
        this.projects = projects;
        this.guard = guard;
        this.accessRecords=accessRecords;
        this.collaborationStorage=collaborationStorage;
        this.synchronization=synchronization;
        this.execution=execution;
    }

    /**
     * 创建工作区（规格 §3.2：创建者自动 OWNER；规格 2026-09-08 §4：联动建「默认分组」）。
     * 三次 DB 写同事务（见类头）：任一失败全回滚。id 由数据库 IDENTITY 生成（BIGINT 化：
     * insert 返回补全 id 的记录，联动行直接用返回值 id）。
     */
    @org.springframework.beans.factory.annotation.Value("${apicc.governance.allow-workspace-creation:true}")
    private boolean selfService=true;

    public boolean canCreate(UserAccount caller){
        return selfService || caller.role()==com.autumnharvestc.server.store.PlatformRole.SUPERADMIN;
    }

    @Transactional
    public WorkspaceView create(UserAccount caller, CreateWorkspaceRequest request) {
        // A handoff or suspension can commit between authentication and entry into this transaction.
        if(!canCreate(caller) || users.lockById(caller.id()).filter(current->!current.disabled() && canCreate(current)).isEmpty())
            throw new ApiException(HttpStatus.FORBIDDEN,"workspace_creation_disabled","请联系平台管理员创建工作区");
        WorkspaceRecord workspace;
        try {
            workspace = workspaces.insert(new WorkspaceRecord(
                    null, request.name().trim(), caller.id(), Instant.now()));
        } catch (DuplicateKeyException ex) {
            // 并发同名工作区兜底：uk_workspaces_name（预检不预占，唯一约束是唯一事实源）→ 409
            throw new ApiException(HttpStatus.CONFLICT, "workspace_name_taken", "工作区名称已存在");
        }
        memberships.insert(workspace.id(), caller.id(), Role.OWNER);
        groups.insert(new GroupRecord(
                null, workspace.id(), DEFAULT_GROUP_NAME, true, Instant.now()));
        return new WorkspaceView(String.valueOf(workspace.id()), workspace.name(), Role.OWNER, workspace.createdAt());
    }

    /** 我参与的工作区列表（规格 §3.2）。 */
    public List<WorkspaceView> list(UserAccount caller) {
        return workspaces.findByMember(caller.id()).stream()
                .map(WorkspaceView::of)
                .toList();
    }

    /** 工作区详情（规格 §3.2：{id, name, myRole, memberCount}，成员可读）。 */
    public WorkspaceDetailView detail(UserAccount caller, String workspaceId) {
        long wsId = EntityIds.parse(workspaceId);
        WorkspaceGuard.Access access = guard.requireMember(wsId, caller);
        return new WorkspaceDetailView(
                String.valueOf(access.workspace().id()),
                access.workspace().name(),
                access.role(),
                memberships.countByWorkspace(wsId));
    }

    /** 删除工作区（规格 §3.2：OWNER；内容随版本行同删，无磁盘面）。 */
    @Transactional
    public void delete(UserAccount caller, String workspaceId) {
        long wsId = EntityIds.parse(workspaceId);
        collaborationStorage.beforeProjectDelete();
        accessRecords.lockGate();
        guard.requireOwner(wsId, caller);
        accessRecords.lockScope(wsId,null,null,false);
        var collaborationPolicy=collaborationStorage.workspaceDeletionPolicy();
        var collaborationScopes=collaborationStorage.lockWorkspaceAccounts(wsId,projects.listByWorkspace(wsId).stream().map(com.autumnharvestc.server.store.ProjectRecord::id).toList());
        fileVersions.lockWorkspaceProjects(wsId);
        memberships.deleteByWorkspace(wsId);
        acl.deleteByWorkspace(wsId);
        accessRecords.deleteByWorkspace(wsId);
        fileVersions.deleteByWorkspace(wsId);
        synchronization.deleteByWorkspace(wsId);
        execution.workspace(wsId);
        // groups/projects 一并清理（审查修复）：projects 先于 groups——fk_projects_group 引用顺序
        projects.deleteByWorkspace(wsId);
        groups.deleteByWorkspace(wsId);
        workspaces.delete(wsId);
        collaborationStorage.workspaceDeleted(caller.id(),wsId,collaborationScopes,collaborationPolicy);
    }
}
