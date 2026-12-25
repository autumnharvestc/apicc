package com.autumnharvestc.server.execution.protocols;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.core.Hashes;
import com.autumnharvestc.server.execution.agent.*;
import com.autumnharvestc.server.execution.materials.AssignedMaterialAuthorizer;
import com.autumnharvestc.server.store.UserAccount;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.*;
import static org.springframework.http.HttpStatus.*;
import static com.autumnharvestc.server.execution.agent.AgentRepo.*;
import static com.autumnharvestc.server.execution.ExecutionDtos.decode;

@RestController
@RequestMapping("/api/v1")
@Transactional
public class ProtocolMarketController {
    private static final String ROOT="/workspaces/{ws}/projects/{project}/protocols";
    private final JdbcTemplate jdbc;
    private final AgentService access;
    private final AgentRepo nodes;
    private final ObjectProvider<AssignedMaterialAuthorizer> assignments;
    public ProtocolMarketController(JdbcTemplate jdbc,AgentService access,AgentRepo nodes,ObjectProvider<AssignedMaterialAuthorizer> assignments) {
        this.jdbc=jdbc;this.access=access;this.nodes=nodes;this.assignments=assignments;
    }
    @ModelAttribute public void noCache(jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
    }
    private long revision(long project) {
        return Objects.requireNonNull(jdbc.queryForObject("SELECT COALESCE(MAX(id),0) FROM execution_protocol_events WHERE project_id=?",Long.class,project));
    }
    private boolean assigned(long agent,long ws,long project) {
        return nodes.granted(agent,ws) && nodes.allocated(agent,ws,project) && nodes.associated(agent,project) && !nodes.require(agent,false).revoked();
    }
    private Map<String,Object> catalogue(long ws,long project,boolean manage) {
        var installed=new HashMap<String,List<String>>();
        jdbc.query("SELECT digest,agent_id FROM execution_protocol_nodes WHERE project_id=? ORDER BY agent_id",r->{
            long agent=r.getLong("agent_id");
            if(assigned(agent,ws,project))installed.computeIfAbsent(r.getString("digest"),key->new ArrayList<>()).add(String.valueOf(agent));
        },project);
        var records=jdbc.query("SELECT * FROM execution_protocols WHERE workspace_id=? AND project_id=? "+
            (manage?"":"AND review_state<>'pending' ")+"ORDER BY protocol_id,release_version",(r,n)->{
            String digest=r.getString("digest");
            return Map.of("digest",digest,"payload",r.getString("payload"),"source",r.getString("origin"),
                "status",r.getString("review_state"),"allowOffline",r.getBoolean("allow_offline"),
                "agents",installed.getOrDefault(digest,List.of()));
        },ws,project);
        Map<String,Object> result=new LinkedHashMap<>();
        result.put("revision",revision(project));result.put("items",records);
        if(manage)result.put("events",jdbc.query("SELECT * FROM execution_protocol_events WHERE project_id=? ORDER BY id DESC LIMIT 40",
            (r,n)->Map.of("actor",r.getString("actor_id"),"agent",Objects.toString(r.getString("agent_id"),""),
                "digest",r.getString("digest"),"action",r.getString("action_name"),"at",r.getTimestamp("created_at").toInstant().toString()),project));
        return result;
    }
    @GetMapping(ROOT)
    public Map<String,Object> view(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount caller,@PathVariable String ws,@PathVariable String project) {
        access.requireExecution(caller,ws,project);
        return catalogue(id(ws),id(project),false);
    }
    @GetMapping(ROOT+"/manage")
    public Map<String,Object> manage(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount caller,@PathVariable String ws,@PathVariable String project) {
        access.requireProject(caller,ws,project,true);
        return catalogue(id(ws),id(project),true);
    }
    @GetMapping("/runner/jobs/{job}/protocols")
    public List<Map<String,String>> deployed(@RequestAttribute(AgentPrincipal.ATTRIBUTE)AgentPrincipal agent,
        @PathVariable String job,@RequestParam String executionId) {
        var auth=assignments.getIfAvailable();
        if(auth==null)throw error(FORBIDDEN,"assignment_required","需要项目执行授权");
        var assets=auth.requireAssigned(agent.agentId(),id(job),id(executionId)).snapshot().assets();
        return jdbc.query("""
            SELECT p.digest,p.payload FROM execution_protocols p
            JOIN execution_protocol_nodes n ON n.project_id=p.project_id AND n.digest=p.digest
            WHERE p.workspace_id=? AND p.project_id=? AND p.review_state='approved' AND n.agent_id=?
            ORDER BY p.digest
            """,(r,n)->Map.of("digest",r.getString("digest"),"payload",r.getString("payload")),
            id(assets.workspaceId()),id(assets.projectId()),agent.agentId());
    }
    public record Change(String action,Long revision,String payload,String source,Boolean allowOffline,String digest,String agentId) {}
    private static void valid(boolean value) {
        if(!value) throw error(BAD_REQUEST,"protocol_invalid","请核对操作、协议包、来源和节点");
    }
    private static void requireState(boolean value) {
        if(!value) throw error(CONFLICT,"protocol_conflict","协议版本或授权状态已改变，请刷新");
    }
    private String publish(long ws,long project,Change request) {
        valid(request.digest()==null && request.agentId()==null && request.allowOffline()!=null &&
              request.source()!=null && request.source().matches("[^\\x00-\\x1f\\x7f<>]{1,180}") && !request.source().isBlank());
        var definition=ProtocolDefinition.parse(request.payload());
        String digest=Hashes.sha256HexUtf8(request.payload());
        requireState(nodes.count("SELECT COUNT(*) FROM execution_protocols WHERE project_id=?",project)<128 &&
            nodes.count("SELECT COUNT(*) FROM execution_protocols WHERE project_id=? AND protocol_id=? AND release_version=?",
                project,definition.id(),definition.version())==0);
        jdbc.update("""
            INSERT INTO execution_protocols(workspace_id,project_id,protocol_id,release_version,digest,payload,origin,allow_offline,review_state)
            VALUES (?,?,?,?,?,?,?,?,'pending')
            """,ws,project,definition.id(),definition.version(),digest,request.payload(),request.source(),request.allowOffline());
        return digest;
    }
    @PostMapping(ROOT+"/manage")
    public Map<String,Object> change(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount caller,@PathVariable String ws,
        @PathVariable String project,@RequestBody JsonNode body) {
        access.requireProject(caller,ws,project,true);
        var request=decode(body,Change.class);
        long workspace=id(ws), target=id(project);
        valid(request.revision()!=null && request.action()!=null);
        requireState(request.revision()==revision(target));
        String digest=request.digest();
        Long agent=null;
        if("publish".equals(request.action()))digest=publish(workspace,target,request);
        else {
            valid(request.payload()==null && request.source()==null && request.allowOffline()==null &&
                digest!=null && digest.matches("[0-9a-f]{64}"));
            String status=jdbc.query("SELECT review_state FROM execution_protocols WHERE workspace_id=? AND project_id=? AND digest=?",
                (r,n)->r.getString(1),workspace,target,digest).stream().findFirst().orElse("");
            switch(request.action()) {
                case "approve","withdraw" -> {
                    boolean approve=request.action().equals("approve");
                    valid(request.agentId()==null);
                    requireState(status.equals("pending") || !approve && status.equals("approved"));
                    jdbc.update("UPDATE execution_protocols SET review_state=? WHERE project_id=? AND digest=?",approve?"approved":"withdrawn",target,digest);
                    if(!approve)jdbc.update("DELETE FROM execution_protocol_nodes WHERE project_id=? AND digest=?",target,digest);
                }
                case "deploy","remove" -> {
                    agent=id(request.agentId());
                    requireState(status.equals("approved"));
                    if(request.action().equals("deploy")) {
                        if(!assigned(agent,workspace,target))throw error(FORBIDDEN,"agent_not_authorized","节点尚未授权给当前项目");
                        requireState(nodes.count("SELECT COUNT(*) FROM execution_protocol_nodes WHERE project_id=? AND digest=? AND agent_id=?",target,digest,agent)==0);
                        requireState(nodes.count("SELECT COUNT(*) FROM execution_protocol_nodes WHERE project_id=? AND digest=?",target,digest)<256);
                        jdbc.update("INSERT INTO execution_protocol_nodes(project_id,digest,agent_id) VALUES (?,?,?)",target,digest,agent);
                    } else requireState(jdbc.update("DELETE FROM execution_protocol_nodes WHERE project_id=? AND digest=? AND agent_id=?",target,digest,agent)==1);
                }
                default -> valid(false);
            }
        }
        jdbc.update("INSERT INTO execution_protocol_events(project_id,actor_id,action_name,digest,agent_id) VALUES (?,?,?,?,?)",
            target,caller.id(),request.action(),digest,agent);
        return catalogue(workspace,target,true);
    }
}
