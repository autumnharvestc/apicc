package com.autumnharvestc.server.execution.notifications;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.execution.agent.AgentRepo;
import com.autumnharvestc.server.execution.agent.AgentService;
import com.autumnharvestc.server.execution.scheduling.ScheduleTimeSource;
import com.autumnharvestc.server.store.UserAccount;
import com.autumnharvestc.server.workspace.WorkspaceGuard;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import static com.autumnharvestc.server.execution.agent.AgentRepo.*;

/** Manual repairs only apply to definite HTTP refusals. Never accept a URL, payload or new retry budget. */
@RestController
@RequestMapping("/api/v1/workspaces/{ws}/projects/{project}/notification-deliveries")
public class DeliveryRecoveryController {
    private final NotificationEventRepo events;
    private final WorkspaceGuard guard;
    private final AgentService agents;
    private final AgentRepo audit;
    private final NotificationOutboxService outbox;
    private final NotificationChannelRepo channels;
    private final ScheduleTimeSource clock;
    private final ObjectMapper mapper;
    private final JdbcTemplate jdbc;

    public DeliveryRecoveryController(NotificationEventRepo events,WorkspaceGuard guard,AgentService agents,
            AgentRepo audit,NotificationOutboxService outbox,NotificationChannelRepo channels,ScheduleTimeSource clock,
            ObjectMapper mapper,JdbcTemplate jdbc){
        this.events=events;this.guard=guard;this.agents=agents;this.audit=audit;this.outbox=outbox;
        this.channels=channels;this.clock=clock;this.mapper=mapper;this.jdbc=jdbc;
    }

    public record Receipt(String id,String eventId,String channelId,String version,int attempts,
                          String state,Integer status,String deadline,boolean retryable){}
    public record Page(List<Receipt> items,String nextCursor){}
    public record Retry(String eventId,String channelId,String version,Integer attempts,Boolean confirmed){}

    private List<Receipt> rows(long ws,long project,String suffix,List<Long> values){
        var args=new ArrayList<>(List.of(ws,project));args.addAll(values);
        var now=clock.now();
        return jdbc.query("""
            SELECT d.id,d.event_id,d.channel_id,d.channel_version,d.attempts,d.state,d.http_status,
                   d.deadline_utc,d.limits_json,d.reason_code,d.body_json IS NOT NULL AS retained,
                   c.enabled AND NOT c.deleted AND c.version=d.channel_version AS unchanged
            FROM execution_notification_outbox d
            LEFT JOIN execution_notification_channels c ON c.workspace_id=d.workspace_id AND c.id=d.channel_id
            WHERE d.workspace_id=? AND d.project_id=? AND d.state IN ('failed','stopped','expired','rejected')
            """+suffix+" ORDER BY d.id DESC FETCH FIRST 51 ROWS ONLY",(r,index)->{
            var until=r.getObject("deadline_utc",OffsetDateTime.class).toInstant();
            var status=(Integer)r.getObject("http_status");
            boolean eligible="failed".equals(r.getString("state"))&&"http-terminal".equals(r.getString("reason_code"))
                &&status!=null&&status>=400&&status<500&&r.getBoolean("retained")&&r.getBoolean("unchanged")&&now.isBefore(until);
            if(eligible){
                try{eligible=mapper.readValue(r.getString("limits_json"),NotificationLimits.class).maxAttempts()>r.getInt("attempts");}
                catch(Exception missing){eligible=false;}
            }
            return new Receipt(r.getString("id"),r.getString("event_id"),r.getString("channel_id"),r.getString("channel_version"),
                r.getInt("attempts"),r.getString("state"),status,until.toString(),eligible);
        },args.toArray());
    }

    @GetMapping @Transactional
    public Page failures(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount caller,@PathVariable String ws,
                         @PathVariable String project,@RequestParam(required=false)String before){
        guard.requireAdmin(id(ws),caller);agents.requireProject(caller,ws,project,true);
        var list=rows(id(ws),id(project),before==null?"":" AND d.id<?",before==null?List.of():List.of(id(before)));
        return new Page(list.subList(0,Math.min(50,list.size())),list.size()>50?list.get(49).id():null);
    }

    @PostMapping("/{delivery}/retry") @Transactional @ResponseStatus(HttpStatus.ACCEPTED)
    public Map<String,String> retry(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount caller,@PathVariable String ws,
                         @PathVariable String project,@PathVariable String delivery,@RequestBody JsonNode body){
        long workspace=id(ws),p=id(project),d=id(delivery);
        guard.requireAdmin(workspace,caller);agents.requireProject(caller,ws,project,true);
        var input=com.autumnharvestc.server.execution.ExecutionDtos.decode(body,Retry.class);
        if(!Boolean.TRUE.equals(input.confirmed())||input.attempts()==null)throw error(HttpStatus.BAD_REQUEST,"validation_failed","需要确认原投递");
        events.gate();guard.requireAdmin(workspace,caller);agents.requireProject(caller,ws,project,true);
        var conflict=error(HttpStatus.CONFLICT,"delivery_changed","原投递不可重试，请刷新");
        var row=rows(workspace,p," AND d.id=?",List.of(d)).stream().findFirst().orElseThrow(()->conflict);
        if(!row.retryable()||!row.eventId().equals(input.eventId())||!row.channelId().equals(input.channelId())
                ||!row.version().equals(input.version())||row.attempts()!=input.attempts()||outbox.full(workspace,p))throw conflict;
        channels.find(workspace,id(row.channelId()),true)
            .filter(channel->!channel.deleted()&&channel.enabled()&&String.valueOf(channel.version()).equals(row.version()))
            .orElseThrow(()->conflict);
        var now=NotificationOutboxRepo.utc(clock.now());
        if(jdbc.update("""
            UPDATE execution_notification_outbox SET state='pending',reason_code='manual-retry',http_status=NULL,
            next_attempt_at=?,updated_at=? WHERE id=? AND workspace_id=? AND project_id=? AND state='failed'
            AND attempts=? AND deadline_utc>? AND body_json IS NOT NULL
            """,now,now,d,workspace,p,row.attempts(),now)!=1)throw conflict;
        audit.audit(caller.id(),"notification-delivery.retry","project",p,d);
        return Map.of("id",row.id(),"eventId",row.eventId(),"state","pending");
    }
}
