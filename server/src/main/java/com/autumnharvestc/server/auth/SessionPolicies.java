package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.PlatformRole;
import com.autumnharvestc.server.store.UserAccount;
import com.autumnharvestc.server.store.UserRepo;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;

/** The policy row serializes issuance with tightening. Relaxation only benefits future sign-ins. */
class SessionPolicies {
    record Limits(@Min(1) @Max(1440) int accessMinutes, @Min(1) @Max(129600) int idleMinutes,
                  @Min(1) @Max(129600) int maxMinutes) {}
    record Policy(@NotNull @PositiveOrZero Long revision, @NotNull Boolean allowRemember,
                  @Valid @NotNull Limits remembered, @Valid @NotNull Limits temporary, @Valid @NotNull Limits web) {}
    record Constraints(boolean allowRemember,int idleMinutes,int maxMinutes) {}

    private final JdbcTemplate db;
    private final UserRepo users;
    private final ApplicationEventPublisher events;
    private final int defaultIdle;
    private final Constraints constraints;

    SessionPolicies(JdbcTemplate db, UserRepo users, ApplicationEventPublisher events,
                    @Value("${apicc.server.idle-timeout-minutes:60}") int defaultIdle,
                    @Value("${apicc.identity.allow-remember:true}") boolean allowRemember,
                    @Value("${apicc.identity.session-idle-minutes:129600}") int idleCeiling,
                    @Value("${apicc.identity.session-max-minutes:129600}") int maxCeiling) {
        this.db=db;
        this.users=users;
        this.events=events;
        if(defaultIdle<1 || idleCeiling<1 || maxCeiling<1)throw new IllegalArgumentException("登录期限必须大于零");
        this.defaultIdle=defaultIdle;
        int hard=Math.min(maxCeiling,129600);
        // Keep isolated short-timeout deployments effective, including remembered devices.
        int idle=Math.min(hard,Math.min(idleCeiling,defaultIdle<60?defaultIdle:129600));
        constraints=new Constraints(allowRemember,idle,hard);
    }

    Constraints constraints(){return constraints;}

    private Limits limits(ResultSet rs,String key,int defaultMinutes,int defaultMax) throws SQLException {
        Integer configured=rs.getObject(key+"_access",Integer.class);
        int hard=Math.min(constraints.maxMinutes,configured==null?defaultMax:rs.getInt(key+"_max"));
        int idle=Math.min(constraints.idleMinutes,configured==null?defaultMinutes:rs.getInt(key+"_idle"));
        return new Limits(Math.min(hard,configured==null?60:configured),Math.min(idle,hard),hard);
    }

    Policy current(boolean lock) {
        return db.queryForObject("SELECT * FROM session_policy WHERE id=1"+(lock?" FOR UPDATE":""),(rs,i)->
            new Policy(rs.getLong("revision"),constraints.allowRemember && rs.getBoolean("allow_remember"),
                    limits(rs,"remembered",43200,129600),limits(rs,"temporary",defaultIdle,720),limits(rs,"web",defaultIdle,720)));
    }

    Policy read(UserAccount actor){
        requireAdmin(actor,false);
        return current(false);
    }

    private void requireAdmin(UserAccount actor,boolean lock) {
        if(actor.role()!=PlatformRole.SUPERADMIN ||
                (lock?users.lockById(actor.id()):users.findById(actor.id()))
                        .filter(u->!u.disabled() && u.role()==PlatformRole.SUPERADMIN).isEmpty())
            throw new ApiException(HttpStatus.FORBIDDEN,"superadmin_required","只有平台管理员能管理登录策略");
    }

    @Transactional
    public Policy update(UserAccount actor,Policy input) {
        requireAdmin(actor,true);
        var previous=current(true);
        if(!previous.revision.equals(input.revision))
            throw new ApiException(HttpStatus.CONFLICT,"session_policy_changed","登录策略已更改，请刷新核对");
        for(var entry:java.util.List.of(input.remembered,input.temporary,input.web)){
            if(entry.idleMinutes>entry.maxMinutes || entry.accessMinutes>entry.maxMinutes
                    || entry.idleMinutes>constraints.idleMinutes || entry.maxMinutes>constraints.maxMinutes
                    || input.allowRemember && !constraints.allowRemember)
                throw new ApiException(HttpStatus.BAD_REQUEST,"invalid_session_policy","期限超出最长周期或部署限制");
        }
        var r=input.remembered;var t=input.temporary;var w=input.web;
        db.update("""
            UPDATE session_policy SET revision=revision+1,allow_remember=?,
              remembered_access=?,remembered_idle=?,remembered_max=?,
              temporary_access=?,temporary_idle=?,temporary_max=?,web_access=?,web_idle=?,web_max=? WHERE id=1
            """,input.allowRemember,r.accessMinutes,r.idleMinutes,r.maxMinutes,t.accessMinutes,t.idleMinutes,t.maxMinutes,
                w.accessMinutes,w.idleMinutes,w.maxMinutes);
        apply(input);
        events.publishEvent(new IdentityAudit(actor.id(),actor.id(),"session-policy","admin","success"));
        return current(false);
    }

    @Transactional
    public void reconcile(){apply(current(true));}

    private void apply(Policy policy) {
        if(!policy.allowRemember)db.update("""
            UPDATE tokens SET revoked=TRUE,revocation_reason='revoked' WHERE remembered AND NOT revoked
            """);
        else tighten("desktop",true,policy.remembered);
        tighten("desktop",false,policy.temporary);
        tighten("web",false,policy.web);
    }

    private void tighten(String type,boolean remember,Limits limit) {
        db.update("""
            UPDATE tokens SET
              idle_minutes=LEAST(COALESCE(idle_minutes,?),?),
              access_minutes=LEAST(COALESCE(access_minutes,?),?),
              access_expires_at=LEAST(COALESCE(access_expires_at,expires_at),
                  DATEADD(MINUTE,?,COALESCE(access_issued_at,created_at)),DATEADD(MINUTE,?,created_at)),
              expires_at=LEAST(expires_at,DATEADD(MINUTE,?,created_at))
            WHERE device_type=? AND remembered=? AND NOT revoked AND (refresh_hash IS NOT NULL OR device_type='web')
            """,defaultIdle,limit.idleMinutes,limit.accessMinutes,limit.accessMinutes,limit.accessMinutes,
                limit.maxMinutes,limit.maxMinutes,type,remember);
    }
}
