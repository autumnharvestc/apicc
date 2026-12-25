package com.autumnharvestc.server.automation;

import org.springframework.stereotype.Service;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import java.util.List;

import static com.autumnharvestc.server.automation.AutomationAccess.*;

/** A delegated schedule remains dependent on its grant after the originating client disconnects. */
@Service
public class AutomationScheduleGuard {
    private final AutomationAccess auth;
    public AutomationScheduleGuard(AutomationAccess auth){this.auth=auth;}

    private Principal active(){
        var request=RequestContextHolder.getRequestAttributes();
        if(request!=null && request.getAttribute(ATTR,RequestAttributes.SCOPE_REQUEST) instanceof Principal subject)return subject;
        return null;
    }
    public void created(long schedule,List<String> channels){
        var actor=active();
        if(actor==null)return;
        if(!channels.isEmpty()||!actor.tools().contains("schedule-save"))throw forbidden();
        auth.db.update("INSERT INTO automation_schedules(schedule_id,grant_id) VALUES(?,?)",schedule,actor.grant().id());
    }
    public void changed(long schedule,boolean reauthorized,List<String> channels){
        var actor=active();
        if(actor!=null){
            if(reauthorized||!channels.isEmpty()||!actor.tools().contains("schedule-update")
                    || !Integer.valueOf(1).equals(auth.db.queryForObject("""
                        SELECT COUNT(*) FROM automation_schedules WHERE schedule_id=? AND grant_id=?
                        """,Integer.class,schedule,actor.grant().id())))throw forbidden();
        }else if(reauthorized){
            // Explicit member takeover is separately authorized and audited by the schedule service.
            auth.db.update("DELETE FROM automation_schedules WHERE schedule_id=?",schedule);
        }
    }
    public void trigger(long schedule,long subject,long ws,long project){
        var owner=auth.db.query("SELECT grant_id FROM automation_schedules WHERE schedule_id=?",
                (r,i)->r.getString(1),schedule);
        if(owner.isEmpty())return;
        var grant=auth.db.query("SELECT * FROM automation_grants WHERE id=? FOR UPDATE",AutomationAccess::grant,
                owner.getFirst()).stream().findFirst().orElseThrow(AutomationAccess::expired);
        if(grant.member()!=subject||grant.ws()!=ws||grant.project()!=project||
                !auth.current(grant).tools().contains("schedule-save"))throw forbidden();
    }
    /** Called inside the fenced submission transaction, before a subsequent member takeover can change the owner. */
    public void submitted(long schedule,long job){
        auth.db.update("""
                INSERT INTO automation_jobs(job_id,grant_id)
                SELECT j.id,s.grant_id FROM automation_schedules s
                JOIN execution_jobs j ON j.schedule_id=s.schedule_id
                WHERE s.schedule_id=? AND j.id=?
                """,schedule,job);
    }
}
