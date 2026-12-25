package com.autumnharvestc.server.automation;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.collaboration.artifacts.RemainingArtifacts;
import com.autumnharvestc.server.collaboration.artifacts.RemainingViews;
import com.autumnharvestc.server.collaboration.mock.SharedMockGateway;
import com.autumnharvestc.server.collaboration.policy.CollaborationPolicyService;
import com.autumnharvestc.server.collaboration.policy.PolicyReadView;
import com.autumnharvestc.server.store.UserAccount;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import java.util.Map;

@RestController
public class AutomationMockController {
    private final RemainingArtifacts artifacts;
    private final CollaborationPolicyService policies;
    private final SharedMockGateway gateway;
    private final TransactionTemplate tx;
    public AutomationMockController(RemainingArtifacts artifacts,CollaborationPolicyService policies,
            SharedMockGateway gateway,org.springframework.transaction.PlatformTransactionManager manager){
        this.artifacts=artifacts;this.policies=policies;this.gateway=gateway;this.tx=new TransactionTemplate(manager);
    }

    record Trial(long expectedRevision,String method,String path,Map<String,String> headers,String body){}
    private record Snapshot(RemainingViews.MockPublication copy,PolicyReadView policy){}
    @PostMapping("/api/v1/workspaces/{ws}/projects/{project}/automation/publications/{id}/trial")
    public Object trial(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,@PathVariable long ws,
            @PathVariable long project,@PathVariable long id,@RequestBody Trial input)throws Exception {
        var snapshot=tx.execute(status->{
            var policy=policies.publicationSnapshot(ws,project);
            if(policy.settings().stream().noneMatch(s->s instanceof PolicyReadView.BooleanSetting flag
                    && flag.code()==PolicyReadView.Code.SHARED_MOCK_ALLOWED && flag.effective()))throw AutomationAccess.forbidden();
            if(!(artifacts.publication(actor,ws,project,id) instanceof RemainingViews.MockPublication copy)
                    || !copy.enabled() || copy.revision()!=input.expectedRevision())throw AutomationAccess.forbidden();
            return new Snapshot(copy,policy);
        });
        return gateway.trial(ws,project,snapshot.copy(),snapshot.policy(),input.method(),input.path(),input.headers(),input.body());
    }
}
