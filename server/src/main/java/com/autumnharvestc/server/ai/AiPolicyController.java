package com.autumnharvestc.server.ai;

import com.autumnharvestc.server.access.*;
import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.core.*;
import com.autumnharvestc.server.store.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import static com.autumnharvestc.server.ai.AiPolicy.*;

@RestController
@RequestMapping("/api/v1/workspaces/{ws}")
public class AiPolicyController {
    @ExceptionHandler(Restriction.class)
    ResponseEntity<GlobalExceptionHandler.ApiError> explain(Restriction e) {
        return ResponseEntity.status(e.getStatus()).header("X-ApiTern-AI-Restriction",e.hint)
                .body(new GlobalExceptionHandler.ApiError(e.getCode(),e.getMessage()));
    }
    private final AiLedger ledger;
    private final AiGateway gateway;
    private final AccessRepo records;
    private final AclRepo acl;
    private final TokenRepo tokens;
    private final ProjectAccessService access;
    private final AccessManagementService management;
    private final TransactionTemplate transaction;
    private final ObjectMapper json;

    AiPolicyController(AiLedger ledger,AiGateway gateway,AccessRepo records,AclRepo acl,TokenRepo tokens,
                       ProjectAccessService access,AccessManagementService management,TransactionTemplate transaction,ObjectMapper json) {
        this.ledger=ledger; this.gateway=gateway; this.records=records; this.acl=acl; this.tokens=tokens;
        this.access=access; this.management=management; this.transaction=transaction; this.json=json;
    }

    record View(long revision,long parentRevision, Rule rule,Rule parent,boolean requireGateway,
                List<AiGateway.Target> targets,AiLedger.Usage usage,List<AiLedger.Audit> audit) {}
    @GetMapping({"/ai-policy","/projects/{project}/ai-policy"})
    @Transactional
    public View view(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount user,@PathVariable Long ws,
                     @PathVariable(required=false) Long project,@RequestParam(required=false) Long actorId) {
        management.requirePolicyManagement(user,ws,project);
        var policies=ledger.policies(ws,project);
        var local=project==null?policies.workspace():policies.project();
        return new View(local.revision(),project==null?0:policies.workspace().revision(),local.rule(),
            project==null?null:policies.workspace().rule(),gateway.required,gateway.targets(),
            ledger.usage(ws,project,ledger.period()),ledger.audit(ws,project,actorId));
    }

    @PutMapping({"/ai-policy","/projects/{project}/ai-policy"})
    @Transactional
    public View save(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount user,@PathVariable Long ws,
                     @PathVariable(required=false) Long project,@RequestBody JsonNode data) {
        records.lockGate();
        management.requirePolicyManagement(user,ws,project);
        var policies=ledger.policies(ws,project);
        var update=strict(data,Update.class,json);
        if(update.expectedRevision()!=(project==null?policies.workspace():policies.project()).revision()
                || update.parentRevision()!=(project==null?0:policies.workspace().revision())) throw changed();
        var rule=update.rule();
        rule.validate(policies.workspace().rule(),project!=null);
        Map<String,String> targets=new HashMap<>();
        for(String id:rule.targets()) targets.put(id,gateway.find(id,rule).fingerprint());
        Map<String,Long> approvals=new HashMap<>();
        for(String id:rule.approved()) {
            long actor;
            try { actor=Long.parseLong(id); } catch(NumberFormatException e) { throw invalid(); }
            if(actor<=0 || !id.equals(String.valueOf(actor))) throw invalid();
            var member=access.resolve(actor,ws,project);
            if(member.effectiveRole().isEmpty()) throw invalid();
            approvals.put(id,member.membershipEpoch());
        }
        ledger.save(ws,project,update.expectedRevision(),new Document(rule,approvals,targets));
        ledger.record(ws,project,user.id(),"policy","","saved",0,0,ledger.policies(ws,project).retention());
        return view(user,ws,project,null);
    }

    record Preview(String mode,String revision,String target) {}
    record Decision(Preview preview,Policies policies,AiGateway.Target route) {}
    private Reason restriction(Scope scope, Role role, Long user, long membership, Intent intent) {
        if(!scope.enforced()) return null;
        var rule=scope.rule();
        if(!rule.enabled()) return Reason.DISABLED;
        if(role==Role.VIEWER && !rule.viewerAnalysis() || role==Role.EDITOR && !rule.allowEditors()) return Reason.MEMBER;
        if(rule.approvalRequired()&&!Objects.equals(scope.document().approvals().get(user.toString()),membership)) return Reason.APPROVAL;
        if(!rule.purposes().contains(intent.purpose())) return Reason.PURPOSE;
        if(intent.withBody()&&!rule.allowBody()) return Reason.BODY;
        return null;
    }

    private Decision check(Long user,String hash,Long ws,Long project,Intent intent) {
        var token=tokens.findActiveByHash(hash).filter(t->t.userId().equals(user)).orElseThrow(AiPolicy::denied);
        var current=access.resolve(user,ws,project);
        Role role=current.effectiveRole().orElseThrow(AiPolicy::denied);
        if(intent.history()&&!current.capabilities().contains(Capability.HISTORY_READ)) throw denied();
        var policies=ledger.policies(ws,project);
        if(role==Role.VIEWER && (policies.workspace().rule()==null || !intent.purpose().equals("report-analysis"))) throw denied();
        checkRestrictions(restriction(policies.workspace(),role,user,current.membershipEpoch(),intent),
                          restriction(policies.project(),role,user,current.membershipEpoch(),intent));
        var target=gateway.resolve(policies,intent);
        // Bind identity, session renewal, re-entry and both levels of policy. No token/hash in the response.
        String revision=Hashes.sha256HexUtf8(json.valueToTree(List.of(user,hash,token.expiresAt().toString(),ws,project,
            records.memberRevision(ws,user),current.membershipEpoch(),current.responsibilityEpoch(),acl.revision(ws,project,user),
            records.policyRevision(ws,0),records.policyRevision(ws,project),role,current.accessRevision(),
            policies.workspace().revision(),policies.project().revision(),intent,target==null?"":target.fingerprint())).toString());
        return new Decision(new Preview(target==null?"personal":target.gateway()?"gateway":"approved",revision,
                target==null?"":target.id()),policies,target);
    }

    @PostMapping("/projects/{project}/ai/preview")
    public Preview preview(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount user,@RequestAttribute(AuthFilter.ATTR_TOKEN_HASH) String hash,
                           @PathVariable Long ws,@PathVariable Long project,@RequestBody JsonNode data) {
        var intent=Intent.parse(data,json);
        return check(user.id(),hash,ws,project,intent).preview();
    }

    private record Dispatch(long audit,AiGateway.Target target,byte[] payload) {}
    @PostMapping("/projects/{project}/ai/invoke")
    public JsonNode invoke(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount user,@RequestAttribute(AuthFilter.ATTR_TOKEN_HASH) String hash,
                           @PathVariable Long ws,@PathVariable Long project,@RequestBody JsonNode data) {
        Intent intent=Intent.parse(data.path("intent"),json);
        String expected=data.path("revision").textValue();
        Dispatch dispatch;
        try {
            dispatch=transaction.execute(status->{
                // Share the access mutation gate only during authorization and atomic quota reservation.
                records.lockGate();
                Decision decision=check(user.id(),hash,ws,project,intent);
                if(!decision.preview().revision().equals(expected)) throw changed();
                var target=decision.route();
                var payload=gateway.encode(target,intent,data.get("payload"));
                ledger.reserve(ws,project,decision.policies(),target.cents(),payload.length);
                long id=ledger.record(ws,project,user.id(),intent.purpose(),target.id(),"pending",payload.length,
                        target.cents(),decision.policies().retention());
                return new Dispatch(id,target,payload);
            });
        } catch(ApiException e) {
            if(access.resolve(user.id(),ws,project).effectiveRole().isPresent())
                ledger.record(ws,project,user.id(),intent.purpose(),"",e.getCode().equals("ai_quota")?"quota":"denied",
                        0,0,ledger.policies(ws,project).retention());
            throw e;
        }
        String outcome="failed";
        try {
            var result=gateway.send(dispatch.target(),dispatch.payload());
            outcome="revoked";
            if(!check(user.id(),hash,ws,project,intent).preview().revision().equals(expected)) throw changed();
            outcome="success";
            return result;
        } finally {
            ledger.finish(dispatch.audit(),outcome);
        }
    }
}
