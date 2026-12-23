package com.autumnharvestc.server.execution.materials;

import com.autumnharvestc.server.access.Capability;
import com.autumnharvestc.server.execution.ExecutionDtos.*;
import com.autumnharvestc.server.execution.agent.AgentRepo;
import com.autumnharvestc.server.execution.agent.AgentService;
import com.autumnharvestc.server.store.UserAccount;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;
import static com.autumnharvestc.server.execution.agent.AgentRepo.id;
import static com.autumnharvestc.server.execution.agent.AgentRepo.error;
import static com.autumnharvestc.server.execution.materials.ProjectCredentialService.*;
import static org.springframework.http.HttpStatus.*;

/** Project defaults point to immutable selections. Replacing a file never rewrites existing selections. */
@Service
@Transactional
public class AttachmentBindingsService {
    private final JdbcTemplate jdbc;
    private final AgentService agents;
    private final AgentRepo json;
    private final AttachmentService attachments;
    public AttachmentBindingsService(JdbcTemplate jdbc, AgentService agents, AgentRepo json, AttachmentService attachments) {
        this.jdbc=jdbc; this.agents=agents; this.json=json; this.attachments=attachments;
    }
    public record Bindings(String version, Map<String,AttachmentSelection> attachmentPaths) {}
    public record Usage(String kind, String id, Map<String,AttachmentSelection> attachmentPaths) {}
    private static final TypeReference<Map<String,AttachmentSelection>> PATHS = new TypeReference<>() {};

    private Bindings current(long ws,long project) {
        return jdbc.query("SELECT version,paths_json FROM execution_attachment_bindings WHERE workspace_id=? AND project_id=?",
            (r,n) -> new Bindings(r.getString(1),json.decode(r.getString(2),PATHS)),ws,project)
            .stream().findFirst().orElse(new Bindings("0",Map.of()));
    }
    public Bindings read(UserAccount user,String ws,String project) {
        agents.requireCapability(user,ws,project,Capability.MATERIAL_READ);
        return current(id(ws),id(project));
    }
    public Bindings save(UserAccount user,String ws,String project,AttachmentBindingsWrite input) {
        // requireCapability holds the project lock through comparison, validation and the write.
        agents.requireCapability(user,ws,project,Capability.ATTACHMENT_MANAGE);
        agents.requireCapability(user,ws,project,Capability.MATERIAL_READ);
        if(input==null || input.attachmentPaths()==null) throw error(BAD_REQUEST,"validation_failed","附件路径必填");
        long w=id(ws),p=id(project),expected=version(input.expectedVersion());
        var prior=current(w,p);
        if(!prior.version().equals(input.expectedVersion())) throw error(CONFLICT,"attachment_bindings_conflict","项目默认绑定已变化，请重读");
        var available=new HashSet<AttachmentSelection>();
        for(var row:attachments.listAuthorized(w,p)) available.add(new AttachmentSelection(row.refId(),row.version(),row.hash()));
        input.attachmentPaths().forEach((path,binding) -> {
            if(path==null || path.equals("__proto__") || path.matches("(?s).*[\\\\:\\x00-\\x1f].*")
                    || Arrays.stream(path.split("/",-1)).anyMatch(part -> part.isEmpty() || part.equals(".") || part.equals("..")))
                throw error(BAD_REQUEST,"validation_failed","需要项目内相对路径");
            // An unrelated stale mapping must not prevent repairing a different path.
            if(binding==null || !binding.equals(prior.attachmentPaths().get(path)) && !available.contains(binding))
                throw error(CONFLICT,"attachment_version_conflict","附件已删除或版本、摘要已变化，请重读");
        });
        long revision=next(expected);
        jdbc.update("MERGE INTO execution_attachment_bindings(workspace_id,project_id,version,paths_json) KEY(workspace_id,project_id) VALUES (?,?,?,?)",
            w,p,revision,json.encode(input.attachmentPaths()));
        return new Bindings(String.valueOf(revision),input.attachmentPaths());
    }

    /** Only return fixed paths. Never return submission details, original request bodies or network settings. */
    public List<Usage> usage(UserAccount user,String ws,String project,String jobId) {
        agents.requireCapability(user,ws,project,Capability.MATERIAL_READ);
        agents.requireCapability(user,ws,project,Capability.HISTORY_READ);
        var result=new ArrayList<Usage>();
        String jobs="SELECT id,submission_json FROM execution_jobs WHERE workspace_id=? AND project_id=?";
        if(jobId!=null) {
            collect(result,"job",jobs+" AND id=?",id(ws),id(project),id(jobId));
            return result;
        }
        collect(result,"job",jobs+" ORDER BY id DESC LIMIT 100",id(ws),id(project));
        collect(result,"schedule","""
            SELECT s.id,r.execution_json FROM execution_schedules s JOIN execution_schedule_revisions r
              ON s.id=r.schedule_id AND r.revision=s.revision AND r.workspace_id=s.workspace_id AND r.project_id=s.project_id
            WHERE s.workspace_id=? AND s.project_id=? AND NOT s.deleted ORDER BY s.id DESC LIMIT 100
            """,id(ws),id(project));
        return result;
    }
    private void collect(List<Usage> result,String kind,String query,Object... args) {
        jdbc.query(query, r -> {
            var paths=json.decode(r.getString(2),new TypeReference<JsonNode>(){}).path("materials").path("attachmentPaths");
            if(paths.isObject() && !paths.isEmpty()) result.add(new Usage(kind,r.getString(1),json.decode(paths.toString(),PATHS)));
        },args);
    }
}
