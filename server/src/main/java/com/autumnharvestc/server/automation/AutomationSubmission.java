package com.autumnharvestc.server.automation;

import com.autumnharvestc.server.execution.jobs.JobController;
import com.autumnharvestc.server.execution.materials.ExecutionMaterialsController;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.MediaType;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;
import org.springframework.transaction.annotation.Transactional;
import java.lang.reflect.Type;
import java.util.List;
import java.util.Map;
import java.util.Set;
import static com.autumnharvestc.server.automation.AutomationAccess.*;

/** A shared POST path accepts several target kinds. Check the decoded operation before business dispatch. */
@ConditionalOnWebApplication(type=ConditionalOnWebApplication.Type.SERVLET)
@ControllerAdvice(assignableTypes={JobController.class,ExecutionMaterialsController.class})
public class AutomationSubmission extends RequestBodyAdviceAdapter implements ResponseBodyAdvice<Object> {
    private final HttpServletRequest request;
    private final AutomationAccess auth;
    public AutomationSubmission(HttpServletRequest request,AutomationAccess auth) { this.request=request; this.auth=auth; }

    @Override public boolean supports(MethodParameter method,Type target,Class<? extends HttpMessageConverter<?>> type) {
        return target==JsonNode.class;
    }
    @Override public Object afterBodyRead(Object input,HttpInputMessage message,MethodParameter method,
                                          Type target,Class<? extends HttpMessageConverter<?>> type) {
        if (!(request.getAttribute(ATTR) instanceof Principal principal)) return input;
        Grant grant=principal.grant();
        JsonNode body=(JsonNode)input;
        String path=request.getRequestURI();
        if (path.endsWith("/local-materials")) {
            // Only the trusted broker may provision service-side materials for a fixed agent-bound preparation.
            if (!grant.remote() && (!body.path("credentials").isEmpty() || !body.path("attachments").isEmpty()
                    || !body.path("attachmentPaths").isEmpty())) deny(grant);
            return input;
        }
        if (method.getContainingClass()!=JobController.class) return input;
        if (path.endsWith("/stress-batches")) {
            for (var part:body) check(principal,part,true);
        } else check(principal,body,false);
        return input;
    }

    private void check(Principal principal,JsonNode body,boolean batch) {
        Grant grant=principal.grant();
        String kind=body.at("/target/kind").asText("");
        String agent=body.path("agentId").asText("");
        String tool="stress".equals(kind)?"stress-start":"start-run";
        if (!Set.of("suite","workflow","debug","stress").contains(kind)
                || batch && !"stress".equals(kind) || !agent.matches("[1-9][0-9]{0,18}")
                || "debug".equals(kind) && !"case".equals(body.at("/target/invocation/mode").asText())
                || !principal.tools().contains(tool)) deny(grant);
        if (grant.remote()) {
            var matches=auth.db.queryForObject("""
                    SELECT COUNT(*) FROM automation_calls c JOIN automation_resources r ON c.id=r.call_id
                    WHERE c.id=? AND c.grant_id=? AND c.tool=? AND c.state='allowed'
                      AND c.expires_at>CURRENT_TIMESTAMP AND r.agent_id=?
                    """,Integer.class,request.getHeader(CALL),grant.id(),tool,agent);
            if (!Integer.valueOf(1).equals(matches)) deny(grant);
        }
        if (!auth.ownedIntent(grant,body.path("intentId").asText(""))) deny(grant);
    }

    @Override public boolean supports(MethodParameter method,Class<? extends HttpMessageConverter<?>> converter) {
        return method.getContainingClass()==JobController.class && Set.of("submit","stressBatch","verifyIntent")
                .contains(method.getMethod().getName());
    }

    // Record accepted jobs before returning the HTTP response. A lost broker receipt cannot free a live agent.
    @Override @Transactional
    public Object beforeBodyWrite(Object body,MethodParameter method,MediaType mediaType,
            Class<? extends HttpMessageConverter<?>> converter,ServerHttpRequest input,ServerHttpResponse output) {
        if (!(request.getAttribute(ATTR) instanceof Principal principal) || body==null) return body;
        Grant grant=principal.grant();
        String call=grant.remote()?request.getHeader(CALL):null;
        for (Object result:body instanceof List<?> list ? list : List.of(body)) {
            if (!(result instanceof Map<?,?> row) || !(row.get("jobId") instanceof String job)
                    || !(row.get("agentId") instanceof String agent)) continue;
            var owners=auth.db.query("SELECT grant_id FROM automation_jobs WHERE job_id=? FOR UPDATE",
                    (r,i)->r.getString(1),job);
            if (owners.isEmpty()) auth.db.update("INSERT INTO automation_jobs(job_id,grant_id,call_id) VALUES(?,?,?)",job,grant.id(),call);
            else if (!owners.contains(grant.id())) throw forbidden();
            if(call!=null) {
                if(auth.db.update("""
                        UPDATE automation_resources SET job_id=? WHERE call_id=? AND agent_id=? AND (job_id IS NULL OR job_id=?)
                        """,job,call,agent,job)!=1) throw forbidden();
                auth.db.update("UPDATE automation_calls SET job_id=COALESCE(job_id,?) WHERE id=? AND grant_id=?",job,call,grant.id());
            }
            auth.event(grant,grant.member(),call,"submit","job:"+job,owners.isEmpty()?"submitted":"recovered");
        }
        return body;
    }
    private void deny(Grant grant) {
        auth.event(grant,grant.member(),grant.remote()?request.getHeader(CALL):null,"access","project:"+grant.project(),"denied");
        throw forbidden();
    }
}
