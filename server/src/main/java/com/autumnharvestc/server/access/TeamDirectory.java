package com.autumnharvestc.server.access;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.core.*;
import com.autumnharvestc.server.store.*;
import com.autumnharvestc.server.workspace.WorkspaceGuard;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.*;
import com.fasterxml.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api/v1/workspaces/{ws}")
public class TeamDirectory {
    private final WorkspaceGuard guard;
    private final JdbcTemplate db;
    private final AccessMutationService changes;
    private final MembershipRepo memberships;
    private final AccessRepo records;
    public TeamDirectory(WorkspaceGuard guard,JdbcTemplate db,AccessMutationService changes,MembershipRepo memberships,AccessRepo records){
        this.guard=guard;this.db=db;this.changes=changes;this.memberships=memberships;this.records=records;
    }
    public record Person(String userId,String username,String displayName,String role,String effectiveRole,
                         boolean disabled,boolean managed,long revision) {}
    public record Page(int total,List<Person> items,String ownerId,long ownerRevision) {}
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
        return new Page(count,rows,owner==null?null:owner.toString(),owner==null?0:records.memberRevision(ws,owner));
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

    public record Preview(String id, String username, String displayName, String role,
                          int overrides, List<String> restrictions) {}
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
    private List<String> restrictions(Batch batch,Long ws,Long id) {
        var existing=records.capabilities(ws,0,id);
        return batch.modes().entrySet().stream().filter(entry->entry.getValue().equals("allow")
                && "deny".equals(existing.get(entry.getKey()))).map(Map.Entry::getKey).toList();
    }
    @PostMapping("/team-preview")
    public List<Preview> preview(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
                                 @PathVariable Long ws,@RequestBody JsonNode request) {
        var batch=parse(caller,ws,request);
        var result=new ArrayList<Preview>();
        batch.recipients().forEach((id,revision)->{
            if(records.memberRevision(ws,id)!=revision || memberships.managed(id).containsKey(ws))
                throw new ApiException(HttpStatus.CONFLICT,"revision_conflict","请刷新成员并重新选择");
            var restrictions=restrictions(batch,ws,id);
            var rows=db.query("""
                SELECT u.username,u.display_name,m.role,
                  (SELECT COUNT(*) FROM project_acl a WHERE a.workspace_id=? AND a.user_id=u.id AND a.state<>'inherited')
                FROM users u LEFT JOIN memberships m ON m.user_id=u.id AND m.workspace_id=?
                WHERE u.id=? AND u.disabled=false AND (m.role IS NULL OR m.role<>'OWNER')
                """,(rs,i)->new Preview(id.toString(),rs.getString(1),rs.getString(2),rs.getString(3),rs.getInt(4),restrictions),ws,ws,id);
            if(rows.size()!=1) throw bad();
            result.add(rows.getFirst());
        });
        return result;
    }
    @PostMapping("/team-batch")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    public void apply(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,@PathVariable Long ws,@RequestBody JsonNode request){
        var batch=parse(caller,ws,request);
        batch.recipients().forEach((id,revision)->{
            changes.putMember(caller,ws,id,batch.role(),revision,null);
            var modes=batch.modes();
            for(var denied:restrictions(batch,ws,id)) modes.put(denied,"deny");
            changes.updateAccessMember(caller,ws,null,id,new AccessRequests.MemberUpdate(
                    records.memberRevision(ws,id),"update",null,modes,null));
        });
    }
}
