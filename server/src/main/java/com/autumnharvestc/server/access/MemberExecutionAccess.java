package com.autumnharvestc.server.access;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.core.Role;
import com.autumnharvestc.server.execution.agent.AgentRepo;
import com.autumnharvestc.server.execution.agent.AgentService;
import com.autumnharvestc.server.execution.agent.ProjectExecutionView;
import com.autumnharvestc.server.execution.config.ExecutionConfigService;
import com.autumnharvestc.server.execution.policy.ScriptGrantRepo;
import com.autumnharvestc.server.execution.scheduling.ScheduleGrantService;
import com.autumnharvestc.server.store.MembershipRepo;
import com.autumnharvestc.server.store.UserAccount;
import com.autumnharvestc.server.store.UserRepo;
import com.autumnharvestc.server.workspace.WorkspaceGuard;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** Saved permissions only. No runtime credentials, script identifiers, agent sessions or other members. */
@RestController
public class MemberExecutionAccess {
    public record Node(String name, String availability, String approval) {}
    public record Summary(Role role, String reason, boolean task, boolean schedule, boolean editScripts, List<Node> agents) {}

    private final WorkspaceGuard guard;
    private final ProjectAccessService access;
    private final UserRepo users;
    private final MembershipRepo memberships;
    private final AgentService agents;
    private final AgentRepo repo;
    private final ProjectExecutionView view;
    private final ExecutionConfigService configs;
    private final ScriptGrantRepo grants;
    private final ScheduleGrantService schedules;

    public MemberExecutionAccess(WorkspaceGuard guard, ProjectAccessService access, UserRepo users, AgentService agents,
            AgentRepo repo, ProjectExecutionView view, ExecutionConfigService configs,
            ScriptGrantRepo grants, ScheduleGrantService schedules, MembershipRepo memberships) {
        this.memberships=memberships;
        this.guard=guard; this.access=access; this.users=users; this.agents=agents; this.repo=repo;
        this.view=view; this.configs=configs; this.grants=grants; this.schedules=schedules;
    }

    @Transactional
    @GetMapping("/api/v1/workspaces/{ws}/projects/{project}/execution-access/{member}")
    public Summary read(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
                        @PathVariable Long ws, @PathVariable Long project, @PathVariable Long member) {
        guard.requireAdmin(ws,caller);
        if (!guard.discoverable(ws,caller,project))
            throw new ApiException(HttpStatus.NOT_FOUND,"project_not_found","项目不存在");
        String workspaceId=ws.toString(), projectId=project.toString();
        agents.requireProject(caller,workspaceId,projectId,true);
        var subject=access.resolve(member,ws,project);
        if (!subject.member()) throw new ApiException(HttpStatus.NOT_FOUND,"not_member","该成员不在工作区");
        Role role=subject.effectiveRole().orElse(null);
        boolean script=subject.capabilities().contains(Capability.SCRIPT_EDIT);
        if (!subject.capabilities().contains(Capability.TASK_EXECUTE)) {
            String reason=role==null ? subject.reasonCode() : access.capabilityRows(member,ws,project).stream()
                .filter(row->row.code().equals(Capability.TASK_EXECUTE.code())).findFirst().orElseThrow().source();
            if (role==null && subject.accountEnabled() && memberships.directoryExcludes(ws,member,project))
                reason="directory-policy";
            return new Summary(role,reason,false,false,script,List.of());
        }

        boolean schedule=schedules.canManage(users.findById(member).orElseThrow(),workspaceId,projectId);
        var nodes=new ArrayList<Node>();
        for (String id:repo.associated(project)) {
            long agent=AgentRepo.id(id);
            if (!repo.granted(agent,ws) || !repo.allocated(agent,ws,project)) continue;
            var node=repo.require(agent,false);
            String availability=(String)view.runtimeFacts(node).get("availability");
            String approval="blocked";
            if ("trusted-core".equals(configs.agentValues(agent).get("scriptMode"))) {
                var grant=grants.find(agent,project);
                approval=grant.version()==0 ? "missing" : "project".equals(grant.scope()) ? "project"
                    : grant.scripts().isEmpty() ? "missing" : "versions";
            }
            nodes.add(new Node(node.name(),availability,approval));
        }
        return new Summary(role,"allowed",true,schedule,script,nodes);
    }
}
