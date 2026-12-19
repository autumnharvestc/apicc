package com.autumnharvestc.server.access;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.collaboration.policy.CollaborationPolicyRepo;
import com.autumnharvestc.server.core.*;
import com.autumnharvestc.server.store.*;
import com.autumnharvestc.server.workspace.WorkspaceGuard;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/v1/workspaces/{ws}")
public class TeamDirectory {
    private final WorkspaceGuard guard;
    private final JdbcTemplate db;
    private final AccessMutationService changes;
    private final MembershipRepo memberships;
    private final AccessRepo records;
    private final ProjectAccessService access;
    private final CollaborationPolicyRepo policyLocks;
    private final ObjectMapper json;
    public TeamDirectory(WorkspaceGuard guard,JdbcTemplate db,AccessMutationService changes,MembershipRepo memberships,AccessRepo records,
                         ProjectAccessService access,CollaborationPolicyRepo policyLocks,ObjectMapper json){
        this.guard=guard;this.db=db;this.changes=changes;this.memberships=memberships;this.records=records;
        this.access=access;this.policyLocks=policyLocks;this.json=json;
    }
    public record Person(String userId,String username,String displayName,String role,String effectiveRole,
                         boolean disabled,boolean managed,long revision) {}
    public record Page(int total,List<Person> items,String ownerId,long ownerRevision,String actorId) {}
    private static ApiException bad(){return new ApiException(HttpStatus.BAD_REQUEST,"validation_failed","请核对人员、范围及模板");}
    private void requireVisibleProject(UserAccount caller,Long ws,Long project) {
        if (db.queryForObject("SELECT COUNT(*) FROM projects WHERE workspace_id=? AND id=?",Integer.class,ws,project)!=1
                || !guard.discoverable(ws,caller,project)) throw bad();
    }

    @GetMapping("/team")
    public Page page(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,@PathVariable Long ws,
                     @RequestParam(defaultValue="") String search,@RequestParam(defaultValue="0") int offset,
                     @RequestParam(required=false) Long project){
        guard.requireAdmin(ws,caller);
        if(offset<0||search.length()>128)throw bad();
        if(project!=null)requireVisibleProject(caller,ws,project);
        String term=search.strip().toLowerCase(Locale.ROOT);
        String base="""
                 FROM memberships m JOIN users u ON u.id=m.user_id
                 LEFT JOIN access_members v ON v.workspace_id=m.workspace_id AND v.user_id=m.user_id
                 LEFT JOIN project_acl a ON a.workspace_id=m.workspace_id AND a.user_id=m.user_id AND a.project_id=?
                 WHERE m.workspace_id=? AND (?='' OR LOCATE(?,LOWER(u.username))>0
                  OR LOCATE(?,LOWER(u.display_name))>0 OR CAST(u.id AS VARCHAR)=?)
                """;
        var count=db.queryForObject("SELECT COUNT(*)"+base,Integer.class,project,ws,term,term,term,term);
        var rows=db.query("""
                SELECT m.user_id,u.username,u.display_name,m.role,u.disabled,m.directory_projects,
                    COALESCE(v.revision,1),a.role,a.state
                """+base+"""
                 ORDER BY CASE WHEN u.username=? THEN 0 WHEN LOWER(u.username)=? THEN 1 ELSE 2 END,
                          m.created_at,m.user_id LIMIT 50 OFFSET ?
                """,(rs,i)->{
            var assigned=rs.getString(6);
            var override=rs.getString(8);
            var state=rs.getString(9);
            String effective=rs.getString(4);
            if(override!=null&&!"inherited".equals(state))effective=override;
            if(rs.getBoolean(5)||"pending-confirmation".equals(state)||"NONE".equalsIgnoreCase(effective)
                    ||(project!=null&&assigned!=null&&!Arrays.asList(assigned.split(",")).contains(project.toString())))effective=null;
            return new Person(rs.getString(1),rs.getString(2),rs.getString(3),rs.getString(4),
                    effective==null?null:effective.toUpperCase(Locale.ROOT),rs.getBoolean(5),assigned!=null,rs.getLong(7));
        },project,ws,term,term,term,term,search.strip(),term,offset);
        var owners=db.query("SELECT user_id FROM memberships WHERE workspace_id=? AND role='OWNER'",(rs,i)->rs.getLong(1),ws);
        Long owner=owners.isEmpty()?null:owners.get(0);
        return new Page(count,rows,owner==null?null:owner.toString(),owner==null?0:records.memberRevision(ws,owner),caller.id().toString());
    }

    public record OverridePerson(String userId, String username, String displayName, String role,
                                 String overrideState, long revision) {}
    public record OverridePage(int total, List<OverridePerson> items) {}

    @GetMapping("/project-team")
    public OverridePage overrides(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller, @PathVariable Long ws,
                                  @RequestParam Long project, @RequestParam(defaultValue="") String search,
                                  @RequestParam(defaultValue="0") int offset) {
        guard.requireAdmin(ws,caller);
        if (offset<0 || search.length()>128) throw bad();
        requireVisibleProject(caller,ws,project);
        String term=search.strip().toLowerCase(Locale.ROOT);
        String base="""
                FROM project_acl a JOIN users u ON u.id=a.user_id
                WHERE a.workspace_id=? AND a.project_id=? AND a.state<>'inherited'
                AND (?='' OR LOCATE(?,LOWER(u.username))>0 OR LOCATE(?,LOWER(u.display_name))>0 OR CAST(u.id AS VARCHAR)=?)
                """;
        var total=db.queryForObject("SELECT COUNT(*) "+base,Integer.class,ws,project,term,term,term,term);
        var rows=db.query("SELECT a.user_id,u.username,u.display_name,a.role,a.state,a.revision "+base+
                " ORDER BY a.user_id LIMIT 50 OFFSET ?", (rs,i)->new OverridePerson(rs.getString(1),rs.getString(2),
                rs.getString(3),rs.getString(4).toUpperCase(Locale.ROOT),rs.getString(5),rs.getLong(6)),
                ws,project,term,term,term,term,offset);
        return new OverridePage(total,rows);
    }

    public record ProjectImpact(String id,String name,String state,Role role,List<String> allowed,List<String> removed) {}
    public record Preview(String id,String username,String displayName,Role role,int overrides,List<String> restrictions,
                          List<String> allowed,List<String> denied,List<String> removed,List<ProjectImpact> projects,String review) {}
    private record Project(long id,String name) {}
    private record Subject(String username,String displayName,Role role) {}
    private record ProjectRole(String state,Role role) {}
    private record Batch(String template, SortedMap<Long,Long> recipients) {
        Role role() { return template.equals("viewer") ? Role.VIEWER : Role.EDITOR; }
        Map<String,String> modes() {
            var result=new TreeMap<String,String>();
            for(var cap:Capability.values()) result.put(cap.code(),"deny");
            if(role()==Role.EDITOR) result.put("history.read","allow");
            if(template.equals("runner")) result.put("task.execute","allow");
            return result;
        }
    }
    private Batch parse(UserAccount caller,Long ws,JsonNode request) {
        guard.requireAdmin(ws,caller);
        var people=request.path("people");
        String template=request.path("template").asText("");
        if(!people.isArray() || people.isEmpty() || people.size()>50 ||
                !Set.of("viewer","editor","runner").contains(template)) throw bad();
        var targets=new TreeMap<Long,Long>();
        for(var row:people) {
            var revision=row.path("revision");
            if(!row.path("id").isTextual() || !revision.isIntegralNumber() || !revision.canConvertToLong()
                || revision.longValue()<0 || revision.longValue()>9007199254740991L) throw bad();
            Long id=EntityIds.parse(row.get("id").textValue());
            if(id.equals(caller.id()) || targets.put(id,revision.longValue())!=null) throw bad();
        }
        return new Batch(template,targets);
    }
    private static ApiException changed() {
        return new ApiException(HttpStatus.CONFLICT,"revision_conflict","成员或项目范围已变化，请重新核对");
    }
    // Load policies per workspace or subject once, then apply the runtime evaluator to each visible project.
    private Map<Long,Map<String,String>> policies(Long ws,Long user) {
        var values=new HashMap<Long,Map<String,String>>();
        String sql=user==null ? "SELECT project_id,code,mode FROM access_capability_defaults WHERE workspace_id=?"
                : "SELECT project_id,code,mode FROM access_member_capabilities WHERE workspace_id=? AND user_id=?";
        db.query(sql,rs->{
            values.computeIfAbsent(rs.getLong(1),key->new HashMap<>()).put(rs.getString(2),rs.getString(3));
        },user==null ? new Object[]{ws} : new Object[]{ws,user});
        return values;
    }
    private Map<Long,ProjectRole> roles(Long ws,Long user,boolean rejoining) {
        var values=new HashMap<Long,ProjectRole>();
        db.query("SELECT project_id,state,role FROM project_acl WHERE workspace_id=? AND user_id=? AND state<>'inherited'",rs->{
            String role=rs.getString(3);
            boolean pending="pending-confirmation".equals(rs.getString(2)) || (rejoining && !"NONE".equals(role));
            values.put(rs.getLong(1),pending ? new ProjectRole("pending-confirmation",null)
                    : "NONE".equals(role) ? new ProjectRole("explicit-none",null) : new ProjectRole("active",Role.valueOf(role)));
        },ws,user);
        return values;
    }
    private List<String> removed(List<String> before,List<String> after) {
        return before.stream().filter(code->!after.contains(code)).toList();
    }
    /** Optimistic review of the disclosed result only. Authorization is rechecked by the write path. */
    private String review(Object... data) {
        try {
            byte[] bytes=json.writeValueAsBytes(data);
            return HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch(java.security.NoSuchAlgorithmException | com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }
    private List<Preview> projectChanges(UserAccount caller,Long ws,Batch batch) {
        var projects=db.query("SELECT id,name FROM projects WHERE workspace_id=? ORDER BY id",
                (rs,i)->new Project(rs.getLong(1),rs.getString(2)),ws).stream()
                .filter(project->guard.discoverable(ws,caller,project.id())).toList();
        var defaults=policies(ws,null);
        var workspaceDefaults=defaults.getOrDefault(0L,Map.of());
        var result=new ArrayList<Preview>();
        batch.recipients().forEach((id,revision)->{
            if(records.memberRevision(ws,id)!=revision || memberships.managed(id).containsKey(ws))throw changed();
            var rows=db.query("""
                SELECT u.username,u.display_name,m.role
                FROM users u LEFT JOIN memberships m ON m.user_id=u.id AND m.workspace_id=?
                WHERE u.id=? AND u.disabled=false AND (m.role IS NULL OR m.role<>'OWNER')
                """,(rs,i)->new Subject(rs.getString(1),rs.getString(2),rs.getString(3)==null?null:Role.valueOf(rs.getString(3))),ws,id);
            if(rows.size()!=1)throw bad();
            var subject=rows.getFirst();
            var roles=roles(ws,id,subject.role()==null);
            var settings=policies(ws,id);
            var previous=settings.getOrDefault(0L,Map.of());
            var modes=batch.modes();
            var restrictions=modes.entrySet().stream().filter(entry->entry.getValue().equals("allow")
                    && "deny".equals(previous.get(entry.getKey()))).map(Map.Entry::getKey).toList();
            restrictions.forEach(code->modes.put(code,"deny"));
            var before=access.manualCapabilities(new ProjectAccessService.Inputs(previous,Map.of(),workspaceDefaults,Map.of()),null,subject.role());
            var allowed=access.manualCapabilities(new ProjectAccessService.Inputs(modes,Map.of(),workspaceDefaults,Map.of()),null,batch.role());
            var denied=Arrays.stream(Capability.values()).map(Capability::code).filter(code->!allowed.contains(code)).toList();
            var impacts=new ArrayList<ProjectImpact>();
            for(var project:projects) {
                var override=roles.get(project.id());
                var current=override==null||subject.role()==null?subject.role():override.role();
                var proposed=override==null?batch.role():override.role();
                var local=settings.getOrDefault(project.id(),Map.of());
                var policy=defaults.getOrDefault(project.id(),Map.of());
                var old=access.manualCapabilities(new ProjectAccessService.Inputs(previous,local,workspaceDefaults,policy),project.id(),current);
                var effective=access.manualCapabilities(new ProjectAccessService.Inputs(modes,local,workspaceDefaults,policy),project.id(),proposed);
                impacts.add(new ProjectImpact(Long.toString(project.id()),project.name(),override==null?"inherited":override.state(),
                        proposed,effective,removed(old,effective)));
            }
            int count=(int)impacts.stream().filter(row->!"inherited".equals(row.state())).count();
            String review=review(caller.id(),ws,batch.template(),id,revision,subject,restrictions,before,allowed,denied,impacts);
            result.add(new Preview(id.toString(),subject.username(),subject.displayName(),subject.role(),count,restrictions,
                    allowed,denied,removed(before,allowed),impacts,review));
        });
        return result;
    }
    @PostMapping("/team-preview")
    public List<Preview> preview(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
                                 @PathVariable Long ws,@RequestBody JsonNode request) {
        return projectChanges(caller,ws,parse(caller,ws,request));
    }
    @PostMapping("/team-batch")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void apply(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,@PathVariable Long ws,@RequestBody JsonNode request){
        var batch=parse(caller,ws,request);
        // Match AccessMutationService's lock order. Re-evaluate the entire batch before any grants.
        policyLocks.lockGate();
        records.lockGate();
        guard.requireAdmin(ws,caller);
        var reviews=new HashMap<String,String>();
        for(var row:request.path("people"))reviews.put(row.path("id").asText(),row.path("review").asText(""));
        var current=projectChanges(caller,ws,batch);
        for(var row:current)if(!row.review().equals(reviews.get(row.id())))throw changed();
        for(var row:current){
            var id=Long.valueOf(row.id());
            var revision=batch.recipients().get(id);
            changes.putMember(caller,ws,id,batch.role(),revision,null);
            var modes=batch.modes();
            for(var denied:row.restrictions())modes.put(denied,"deny");
            changes.updateAccessMember(caller,ws,null,id,new AccessRequests.MemberUpdate(
                    records.memberRevision(ws,id),"update",null,modes,null));
        }
    }
}
