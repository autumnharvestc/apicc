package com.autumnharvestc.server.automation;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.collaboration.artifacts.RemainingArtifacts;
import com.autumnharvestc.server.collaboration.artifacts.RemainingViews;
import com.autumnharvestc.server.collaboration.grants.GrantService;
import com.autumnharvestc.server.store.UserAccount;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

import static com.autumnharvestc.server.automation.AutomationAccess.*;

/** Delivery links use an interactive login. A tool never receives a public share credential. */
@RestController
@RequestMapping("/api/v1/workspaces/{ws}/projects/{project}/automation")
public class AutomationSharingController {
    private final AutomationAccess auth;
    private final RemainingArtifacts publications;
    private final GrantService grants;
    private final ObjectMapper json;
    private final ConcurrentMap<Long,Envelope> waiting=new ConcurrentHashMap<>();
    private static final Executor expiry=CompletableFuture.delayedExecutor(5,TimeUnit.MINUTES);
    private record Envelope(long ws,long project,long actor,long generation,Instant until,String secret) {
        @Override public String toString(){return "One-time link";}
    }
    record Link(String operationIntent,long expectedRevision,long durationMs,String recipientId) {}
    record Confirm(boolean confirm) {}
    public AutomationSharingController(AutomationAccess auth,RemainingArtifacts publications,GrantService grants,ObjectMapper json) {
        this.auth=auth;this.publications=publications;this.grants=grants;this.json=json;
    }

    private ObjectNode command(Link input,String audience,String purpose) {
        if(input.durationMs()<60000 || input.operationIntent()==null) throw invalid();
        return json.createObjectNode().put("operationIntent",input.operationIntent()).put("purpose",purpose)
                .put("audience",audience).put("downloadAllowed",false)
                .put("durationMs",input.durationMs()).put("expectedRevision",input.expectedRevision());
    }
    static String root(long ws,long project) {return "/workspaces/"+ws+"/projects/"+project;}
    static Map<String,Object> receipt(Map<String,Object> grant) {
        var result=new LinkedHashMap<String,Object>();
        for(String field:List.of("id","publicationId","version","purpose","audience","expiresAt","revision","state"))
            result.put(field,grant.get(field));
        return result;
    }
    private void recipient(long ws,long project,long grant,UserAccount actor) {
        var view=auth.access.resolve(actor.id(),ws,project);
        if(!actions(view).contains("read") || !Integer.valueOf(1).equals(auth.db.queryForObject("""
                SELECT COUNT(*) FROM automation_recipients WHERE grant_id=? AND recipient_id=? AND membership_epoch=?
                """,Integer.class,grant,actor.id(),view.membershipEpoch()))) throw forbidden();
    }

    @GetMapping("/publications/{copy}/limits")
    public Object limits(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable String ws,@PathVariable String project,@PathVariable String copy) {
        // Sharing a copy does not entitle the caller to enumerate other recipients or their links.
        return grants.list(actor,ws,project,copy,Map.of("limit","1")).get("constraints");
    }

    @PostMapping("/publications/{copy}/members") @Transactional
    public Map<String,Object> members(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable long ws,@PathVariable long project,@PathVariable long copy,@RequestBody Link input) {
        if(input.recipientId()==null || !input.recipientId().matches("[1-9][0-9]{0,18}")) throw invalid();
        long id;
        try{id=Long.parseLong(input.recipientId());}catch(NumberFormatException invalidId){throw invalid();}
        var target=auth.users.findById(id).filter(u->!u.disabled()).orElseThrow(AutomationAccess::forbidden);
        var grant=grants.create(actor,""+ws,""+project,""+copy,command(input,"members","view"));
        long grantId=Long.parseLong(grant.value().get("id").toString());
        var view=auth.access.resolve(id,ws,project);
        if(!actions(view).contains("read")) throw forbidden();
        if(!grant.replay()) auth.db.update("INSERT INTO automation_recipients(grant_id,recipient_id,membership_epoch) VALUES(?,?,?)",
                grantId,id,view.membershipEpoch());
        recipient(ws,project,grantId,target);
        publications.publication(target,ws,project,copy);
        var result=receipt(grant.value());
        result.put("memberPath",root(ws,project)+"/publications/"+copy+"/links/"+grantId);
        result.put("recipientId",input.recipientId());
        return result;
    }

    @GetMapping("/publications/{copy}/links/{id}") @Transactional
    public ResponseEntity<?> read(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable long ws,@PathVariable long project,@PathVariable long copy,@PathVariable long id) {
        recipient(ws,project,id,actor);
        if(!grants.activeMemberLink(ws,project,copy,id)) throw forbidden();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(publications.publication(actor,ws,project,copy));
    }

    @PostMapping("/publications/{copy}/external") @Transactional
    public Map<String,Object> external(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable long ws,@PathVariable long project,@PathVariable long copy,@RequestBody Link input) {
        if(input.recipientId()!=null || waiting.size()>=256) throw invalid();
        boolean mock=publications.publication(actor,ws,project,copy) instanceof RemainingViews.MockPublication;
        var grant=grants.create(actor,""+ws,""+project,""+copy,command(input,"external",mock?"call":"view"));
        long grantId=Long.parseLong(grant.value().get("id").toString());
        if(!grant.replay()){
            var delivery=new Envelope(ws,project,actor.id(),((Number)grant.value().get("generation")).longValue(),
                    Instant.now().plusSeconds(300),Objects.requireNonNull((String)grant.value().get("key")));
            waiting.put(grantId,delivery);
            expiry.execute(()->waiting.remove(grantId));
        }
        var result=receipt(grant.value());
        result.put("pickupPath",root(ws,project)+"/links/"+grantId);
        return result;
    }

    @PostMapping("/links/{id}/pickup") @Transactional
    public ResponseEntity<?> pickup(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable long ws,@PathVariable long project,@PathVariable long id,@RequestBody Confirm input) {
        var delivery=waiting.get(id);
        if (!input.confirm() || delivery==null || delivery.ws()!=ws || delivery.project()!=project ||
                delivery.actor()!=actor.id() || !Instant.now().isBefore(delivery.until())) throw forbidden();
        var grant=grants.read(actor,""+ws,""+project,""+id);
        if(!"active".equals(grant.get("state")) || !"external".equals(grant.get("audience")) ||
                delivery.generation()!=((Number)grant.get("generation")).longValue() ||
                !waiting.remove(id,delivery)) throw forbidden();
        grant.put("key",delivery.secret());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(grant);
    }
}
