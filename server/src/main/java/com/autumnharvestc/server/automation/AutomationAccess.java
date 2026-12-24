package com.autumnharvestc.server.automation;

import com.autumnharvestc.server.access.Capability;
import com.autumnharvestc.server.access.ProjectAccessService;
import com.autumnharvestc.server.access.ProjectAccessView;
import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.auth.TokenService;
import com.autumnharvestc.server.auth.UserView;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.core.Role;
import com.autumnharvestc.server.store.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.*;
import java.util.regex.Pattern;

import static org.springframework.http.HttpStatus.*;

/** Separate, project-scoped credentials. A grant never becomes a member login or an admin session. */
@Service
public class AutomationAccess {
    public static final String PREFIX = "apicc_automation_";
    public static final String ATTR = "apicc.automation";
    static final String CALL = "X-Apicc-Call";
    static final Map<String,String> TOOLS = Map.ofEntries(
            Map.entry("capabilities","read"), Map.entry("list-assets","read"), Map.entry("get-asset","read"),
            Map.entry("list-runs","read"), Map.entry("get-run","read"), Map.entry("get-report","read"),
            Map.entry("prepare-run","run"),Map.entry("discard-run","run"),Map.entry("start-run","run"),Map.entry("cancel-run","cancel"),
            Map.entry("changes-preview","write"),Map.entry("changes-apply","write"),Map.entry("changes-list","write"),
            Map.entry("changes-get","write"),Map.entry("changes-discard","write"),Map.entry("changes-reconcile","write"),
            Map.entry("changes-materials","write"),
            Map.entry("changes-dataset","write"),Map.entry("changes-environment","write"),
            Map.entry("stress-plans-list","read"),Map.entry("stress-plan-get","read"),
            Map.entry("stress-preview","stress"),Map.entry("stress-approve","stress"),Map.entry("stress-start","stress"),
            Map.entry("stress-status","read"),Map.entry("stress-stop","cancel"),Map.entry("stress-compare","read"));
    private static final Pattern JOB = Pattern.compile("/api/v1/jobs/([1-9][0-9]{0,18})(/report|/cancel|/stress-batch)?");
    private static final Pattern MATERIALS = Pattern.compile("/api/v1/execution-snapshots/([1-9][0-9]{0,18})/local-materials");
    final JdbcTemplate db;
    final ProjectAccessService access;
    final ProjectRepo projects;
    final TokenService tokens;
    final UserRepo users;
    private final String gateway;

    public AutomationAccess(JdbcTemplate db, ProjectAccessService access, ProjectRepo projects, TokenService tokens,
                            UserRepo users, @Value("${apicc.automation.gateway:}") String gateway) {
        this.db=db; this.access=access; this.projects=projects; this.tokens=tokens; this.users=users; this.gateway=gateway;
    }
    record Grant(String id,long ws,long group,long project,long member,long delegator,long epoch,String name,String mode,
                 Set<String> actions,Set<String> tools,int concurrency,Instant expiresAt,boolean revoked,
                 Long sourceProject,Long sourceGroup) {
        String subject() { return "automation:"+id; }
        boolean remote() { return !"cli".equals(mode); }
        boolean active() { return !revoked && Instant.now().isBefore(expiresAt); }
    }
    record Principal(Grant grant, UserAccount user, Set<String> actions, Set<String> tools) {}
    static Grant grant(ResultSet r,int i) throws SQLException {
        return new Grant(r.getString("id"),r.getLong("workspace_id"),r.getLong("group_id"),r.getLong("project_id"),
                r.getLong("member_id"),r.getLong("delegator_id"),r.getLong("membership_epoch"),r.getString("label"),
                r.getString("channel"),Set.of(r.getString("actions").split(",")),Set.of(r.getString("tools").split(",")),
                r.getInt("max_parallel"),r.getObject("expires_at",OffsetDateTime.class).toInstant(),r.getBoolean("revoked"),
                r.getObject("copy_source_project_id",Long.class),r.getObject("copy_source_group_id",Long.class));
    }
    static ApiException forbidden() { return new ApiException(FORBIDDEN,"automation_forbidden","当前身份、项目或动作未获授权"); }
    static ApiException invalid() { return new ApiException(BAD_REQUEST,"automation_invalid","请检查授权范围、期限、额度和操作确认"); }
    static ApiException expired() { return new ApiException(UNAUTHORIZED,"automation_expired","接入授权已失效，请联系项目管理员"); }

    void event(Grant grant,long actor,String call,String tool,String object,String result) {
        db.update("INSERT INTO automation_events(grant_id,actor_id,call_id,tool,object_id,outcome) VALUES(?,?,?,?,?,?)",
                grant.id(),actor,call,tool,object,result);
    }
    static Set<String> actions(ProjectAccessView view) {
        if (!view.accountEnabled() || !view.member() || view.effectiveRole().isEmpty()) return Set.of();
        var result = new HashSet<>(Set.of("read"));
        if (view.effectiveRole().get()!=Role.VIEWER) result.add("write");
        if (view.capabilities().contains(Capability.TASK_EXECUTE)) result.addAll(Set.of("run","stress","cancel"));
        if (view.capabilities().contains(Capability.PUBLICATION_MANAGE)) result.addAll(Set.of("publish","revoke"));
        return result;
    }
    static Set<String> tools(Set<String> requested, Set<String> actions, ProjectAccessView view) {
        var enabled=new TreeSet<String>();
        for (String tool:requested) {
            if (!TOOLS.containsKey(tool) || !actions.contains(TOOLS.get(tool))) continue;
            if (Set.of("list-runs","get-run","get-report","stress-status","stress-compare").contains(tool)
                    && !view.capabilities().contains(Capability.HISTORY_READ)) continue;
            enabled.add(tool);
        }
        return enabled;
    }
    Principal current(Grant grant) {
        if (!grant.active()) throw expired();
        var member=users.findById(grant.member()).filter(u -> !u.disabled()).orElseThrow(AutomationAccess::expired);
        var view=access.resolve(grant.member(),grant.ws(),grant.project());
        var actor=access.resolve(grant.delegator(),grant.ws(),grant.project());
        if (view.membershipEpoch()!=grant.epoch() || !admin(actor) ||
                projects.find(grant.project()).filter(p->p.groupId()==grant.group()).isEmpty()) throw expired();
        var actions=actions(view);
        if (actions.isEmpty()) throw expired();
        actions.retainAll(grant.actions());
        actions.retainAll(actions(actor));
        if (grant.sourceProject()!=null && (!grant.remote() || !actions.contains("write") ||
                !Objects.equals(grant.sourceGroup(),sourceGroup(grant.ws(),grant.sourceProject(),grant.member(),grant.delegator()))))
            throw expired();
        return new Principal(grant,member,Set.copyOf(actions),tools(grant.tools(),actions,view));
    }
    Long sourceGroup(long ws,long project,long member,long delegator) {
        var source=projects.find(project).filter(p->p.workspaceId()==ws);
        return source.isPresent() && actions(access.resolve(member,ws,project)).contains("read") &&
                actions(access.resolve(delegator,ws,project)).contains("read") ? source.get().groupId() : null;
    }
    static boolean admin(ProjectAccessView view) {
        return view.member() && view.accountEnabled() && view.effectiveRole()
                .filter(r->r==Role.OWNER || r==Role.ADMIN).isPresent();
    }
    private Map<String,String> projectInfo(long ws,long group,long project) {
        return Objects.requireNonNull(db.queryForObject("""
                SELECT w.name workspace_name,g.name group_name,p.name project_name FROM projects p
                  JOIN groups g ON g.id=p.group_id AND g.workspace_id=p.workspace_id
                  JOIN workspaces w ON w.id=p.workspace_id WHERE p.id=? AND g.id=? AND w.id=?
                """,(r,i)->Map.of("workspaceId",String.valueOf(ws),"workspaceName",r.getString(1),
                "groupId",String.valueOf(group),"groupName",r.getString(2),"projectId",String.valueOf(project),
                "name",r.getString(3)),project,group,ws));
    }
    Map<String,Object> identity(Principal principal) {
        Grant g=principal.grant();
        var result=new LinkedHashMap<String,Object>(Map.of("subjectId",g.subject(),"user",UserView.of(principal.user()),
                "project",projectInfo(g.ws(),g.group(),g.project()),"mode",g.mode(),"actions",principal.actions(),
                "tools",principal.tools(),"expiresAt",g.expiresAt()));
        if (g.sourceProject()!=null) result.put("copySource",projectInfo(g.ws(),g.sourceGroup(),g.sourceProject()));
        return result;
    }

    public void authenticate(String plain, HttpServletRequest request) {
        if (!plain.matches("apicc_automation_[A-Za-z0-9_-]{43}")) throw expired();
        var g=db.query("SELECT * FROM automation_grants WHERE token_hash=?", AutomationAccess::grant, tokens.sha256Hex(plain))
                .stream().findFirst().orElseThrow(AutomationAccess::expired);
        try {
            var principal=current(g);
            if (g.remote()) {
                var header=request.getHeader("X-Apicc-Gateway");
                if (gateway.length()<32 || header==null || !MessageDigest.isEqual(gateway.getBytes(StandardCharsets.UTF_8),
                        header.getBytes(StandardCharsets.UTF_8))) throw forbidden();
            }
            requireRoute(principal,request);
            request.setAttribute(ATTR,principal);
            request.setAttribute(AuthFilter.ATTR_USER,principal.user());
        } catch (ApiException denied) {
            event(g,g.member(),null,"access","project:"+g.project(),"denied");
            throw denied;
        }
    }

    private void requireRoute(Principal p,HttpServletRequest request) {
        Grant g=p.grant();
        String path=request.getRequestURI(), method=request.getMethod();
        boolean get="GET".equals(method), post="POST".equals(method);
        if (get && path.equals("/api/v1/automation/identity")) return;
        if (g.remote() && post && path.matches("/api/v1/automation/calls(?:/[0-9a-f-]{36}/finish)?")) return;
        String base="/api/v1/workspaces/"+g.ws()+"/projects/"+g.project()+"/";
        String tool=g.remote() ? activeTool(g,request.getHeader(CALL)) : null;
        if (tool!=null && !p.tools().contains(tool)) throw forbidden();
        if (get && path.equals(base+"assets") && p.actions().contains("read")) return;
        if (get && g.sourceProject()!=null && path.equals("/api/v1/workspaces/"+g.ws()+"/projects/"+g.sourceProject()+"/assets")
                && permits(p,tool,"list-assets","get-asset","changes-preview","changes-apply","changes-reconcile")) return;
        if ("PUT".equals(method) && path.equals(base+"assets") && permits(p,tool,"changes-apply")) return;
        if (get && path.equals(base+"execution-agents") &&
                permits(p,tool,"list-assets","prepare-run","stress-preview","stress-approve","stress-start")) return;
        if (post && path.equals(base+"execution-snapshots") && permits(p,tool,"prepare-run","stress-preview","stress-approve","stress-start")) return;
        var material=MATERIALS.matcher(path);
        if (post && material.matches() && permits(p,tool,"prepare-run","stress-preview","stress-approve","stress-start") &&
                matches("SELECT COUNT(*) FROM execution_snapshots WHERE workspace_id=? AND project_id=? AND id=? AND created_by=?",
                        g.ws(),g.project(),material.group(1),g.member())) return;
        if (get && path.equals(base+"jobs") && permits(p,tool,"list-runs")) return;
        if (post && path.equals(base+"stress-batches") && permits(p,tool,"stress-start")) return;
        if (post && (path.equals(base+"jobs") || path.equals(base+"jobs/by-intent/verify"))
                && permits(p,tool,"start-run","stress-start")) return;
        if (get && path.equals(base+"jobs/by-intent") && ownedIntent(g,request.getParameter("intentId"))
                && permits(p,tool,"start-run","get-run","get-report","cancel-run",
                "stress-start","stress-status","stress-compare","stress-stop")) return;
        var job=JOB.matcher(path);
        if (job.matches() && matches("SELECT COUNT(*) FROM execution_jobs WHERE workspace_id=? AND project_id=? AND id=?",
                g.ws(),g.project(),job.group(1))) {
            if (get && job.group(2)==null && permits(p,tool,"get-run","get-report","start-run","cancel-run",
                    "stress-start","stress-status","stress-compare","stress-stop")) return;
            if (get && "/report".equals(job.group(2)) && permits(p,tool,"get-report","stress-compare","stress-status")) return;
            if (get && "/stress-batch".equals(job.group(2)) && permits(p,tool,"stress-status","stress-stop","stress-compare")) return;
            if (post && "/cancel".equals(job.group(2)) && permits(p,tool,"cancel-run","stress-stop")) return;
        }
        throw forbidden();
    }
    boolean ownedIntent(Grant g,String intent) {
        if (intent==null || intent.length()>512) return false;
        // Member-level idempotency keys remain in force. They cannot be used to recover another delegation's jobs.
        return Integer.valueOf(0).equals(db.queryForObject("""
                SELECT COUNT(*) FROM execution_jobs j LEFT JOIN automation_jobs a ON a.job_id=j.id
                WHERE j.workspace_id=? AND j.project_id=? AND j.submitted_by=? AND j.intent_id=?
                  AND (a.grant_id IS NULL OR a.grant_id<>?)
                """,Integer.class,g.ws(),g.project(),g.member(),intent,g.id()));
    }
    private boolean matches(String sql,Object... args) { return Integer.valueOf(1).equals(db.queryForObject(sql,Integer.class,args)); }
    private boolean permits(Principal principal,String active,String... required) {
        return Arrays.stream(required).anyMatch(tool->principal.tools().contains(tool) && (active==null || active.equals(tool)));
    }
    private String activeTool(Grant grant,String call) {
        if (call==null) throw forbidden();
        return db.query("""
                SELECT tool FROM automation_calls WHERE grant_id=? AND id=? AND state='allowed' AND expires_at>CURRENT_TIMESTAMP
                """,(r,i)->r.getString(1),grant.id(),call).stream().findFirst().orElseThrow(AutomationAccess::forbidden);
    }
}
