package com.autumnharvestc.server.sync;

import com.autumnharvestc.server.access.AccessRepo;
import com.autumnharvestc.server.access.Capability;
import com.autumnharvestc.server.execution.agent.AgentRepo;
import com.autumnharvestc.server.execution.agent.AgentService;
import com.autumnharvestc.server.store.UserAccount;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;

@Service
@Transactional
public class SyncBindingService {
    private final SyncRepo repo;
    private final SyncSourceService sources;
    private final SyncScheduleService schedules;
    private final SyncStorage storage;
    private final AgentService agents;
    private final AgentRepo audit;
    private final AccessRepo access;
    private final SyncDtos dtos;
    private final ObjectMapper json;
    private final JdbcTemplate jdbc;

    public SyncBindingService(SyncRepo repo, SyncSourceService sources, SyncScheduleService schedules, SyncStorage storage,
                              AgentService agents, AgentRepo audit, AccessRepo access, SyncDtos dtos, ObjectMapper json, JdbcTemplate jdbc) {
        this.repo=repo; this.sources=sources; this.schedules=schedules; this.storage=storage;
        this.agents=agents; this.audit=audit; this.access=access; this.dtos=dtos; this.json=json; this.jdbc=jdbc;
    }

    public List<JsonNode> archived(UserAccount actor,String ws,String project) {
        var scope=sources.requireRead(actor,ws,project);
        return jdbc.query("SELECT source_json FROM sync_sources WHERE workspace_id=? AND project_id=? AND deleted=TRUE ORDER BY id",
            (row,index)->{try{return json.readTree(row.getString(1));}catch(Exception error){throw new IllegalStateException(error);}},
            scope.workspaceId(),scope.id());
    }

    public ObjectNode inspect(UserAccount actor,String ws,String project,String id) {
        long w=Long.parseLong(ws),p=Long.parseLong(project);
        storage.lock(w,p); access.lockGate();
        agents.requireCapability(actor,ws,project,Capability.SYNC_MANAGE);
        sources.requireRead(actor,ws,project);
        var state=repo.sourceState(w,p,id);
        var version=repo.checkVersions(w,p,id).orElseThrow(()->SyncRepo.missing("sync_source_not_found"));
        var grant=schedules.grant(w,p,id);
        var active=jdbc.queryForList("SELECT id FROM sync_checks WHERE workspace_id=? AND project_id=? AND source_id=? AND state IN ('queued','running','waiting','cancelling') ORDER BY id",String.class,w,p,id);
        var result=json.createObjectNode().put("sourceId",id).put("sourceRevision",version.source())
            .put("scheduleEnabled",grant.path("enabled").asBoolean()).put("activeChecks",active.size())
            .put("historyCount",jdbc.queryForObject("SELECT COUNT(*) FROM sync_history WHERE workspace_id=? AND project_id=? AND source_id=?",Integer.class,w,p,id));
        var keys=result.putArray("apiKeys");
        int exclusive=0;
        if(state.mapping()!=null) for(var entry:state.mapping().path("entries")) {
            if(entry.path("ownership").asText().equals("source")) exclusive++;
            if(entry.path("entityKind").asText().equals("api")) keys.add(entry.path("externalKey").asText().replaceFirst("^/apis/([A-Z]+)/","$1 ").replace("~1","/").replace("~0","~"));
        }
        result.put("exclusiveMappings",exclusive);
        var proof=json.createArrayNode().add(result.deepCopy()).add(version.asset()).add(version.mapping()).add(version.baseline())
            .add(grant.path("generation")).add(json.valueToTree(active));
        return result.put("digest",dtos.digest("binding",id,proof));
    }

    public JsonNode change(UserAccount actor,String ws,String project,String id,JsonNode input) {
        SyncScheduleService.fields(input,"formatVersion","digest","action","moduleId");
        String action=input.path("action").asText();
        if(!Set.of("pause","resume","detach","move").contains(action) ||
           (action.equals("move") ? !input.path("moduleId").isTextual() : !input.path("moduleId").isNull()))throw SyncDtos.invalid();
        var impact=inspect(actor,ws,project,id);
        if(!impact.path("digest").equals(input.path("digest")))throw SyncDtos.conflict("SYNC_SOURCE_REVISION_CHANGED");
        long w=Long.parseLong(ws),p=Long.parseLong(project);
        var source=(ObjectNode)repo.sourceState(w,p,id).source().deepCopy();
        boolean paused=source.path("paused").asBoolean();
        if(action.equals("pause") && paused || action.equals("resume") && !paused)throw SyncDtos.conflict("SYNC_SOURCE_REVISION_CHANGED");

        // A moved binding receives a fresh identity. Neither mappings, baseline,
        // pending operations nor grants from the archived identity can follow it.
        var grant=schedules.grant(w,p,id);
        schedules.pause(w,p,id,grant.path("generation").asText(),"source-revision-changed");
        ((ObjectNode)source.path("schedule")).put("enabled",false);
        source.put("revision",SyncDtos.next(source.path("revision").asText()));
        if(action.equals("pause") || action.equals("resume")) source.put("paused",action.equals("pause"));
        repo.saveSource(w,p,source);
        audit.audit(actor.id(),"sync.source."+action,"project",p,null);
        if(action.equals("pause") || action.equals("resume"))return source;

        jdbc.update("UPDATE sync_sources SET deleted=TRUE,schedule_json=NULL,current_history_id=NULL,mapping_json=NULL,baseline_json=NULL,baseline_ref_json=NULL,baseline_bytes=0 WHERE workspace_id=? AND project_id=? AND id=?",w,p,id);
        if(action.equals("detach"))return json.nullNode();
        if(source.path("moduleId").equals(input.path("moduleId")))throw SyncDtos.invalid();
        source.put("id",UUID.randomUUID().toString()).put("revision","1").put("moduleId",input.path("moduleId").asText());
        var create=json.createObjectNode().put("formatVersion",1).put("intentId",UUID.randomUUID().toString()).put("expectedSourceRevision","0")
            .put("expectedAssetVersion",String.valueOf(jdbc.queryForObject("SELECT asset_version FROM projects WHERE workspace_id=? AND id=?",Long.class,w,p)));
        create.set("source",source);
        return sources.save(actor,ws,project,null,create);
    }
}
