package com.autumnharvestc.server.ai;

import com.autumnharvestc.server.core.ApiException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.*;
import java.util.*;
import javax.sql.DataSource;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import static com.autumnharvestc.server.ai.AiPolicy.*;

@Component
@DependsOnDatabaseInitialization
class AiLedger {
    private final JdbcTemplate db;
    private final ObjectMapper json;
    AiLedger(JdbcTemplate db, ObjectMapper json,DataSource source) {
        this.db=db;
        this.json=json;
        new ResourceDatabasePopulator(new ClassPathResource("ai-policy.sql")).execute(source);
    }

    private Scope scope(long ws,long project) {
        return db.query("SELECT revision,document FROM ai_policy WHERE workspace_id=? AND project_id=?", (rs,i)-> {
            try { return new Scope(rs.getLong(1),json.readValue(rs.getString(2),Document.class)); }
            catch(java.io.IOException e) { throw new IllegalStateException("Invalid stored AI policy"); }
        },ws,project).stream().findFirst().orElse(new Scope(0,null));
    }
    Policies policies(long ws,Long project) {
        return new Policies(scope(ws,0),project==null?new Scope(0,null):scope(ws,project));
    }
    void save(long ws,Long project,long previous,Document document) {
        try {
            db.update("MERGE INTO ai_policy KEY(workspace_id,project_id) VALUES(?,?,?,?)",
                    ws,project==null?0:project,previous+1,json.writeValueAsString(document));
        } catch(java.io.IOException e) { throw invalid(); }
        // A tightened retention period applies to existing events. Relaxing it cannot restore them.
        db.update("""
            UPDATE ai_audit SET expires_at=LEAST(expires_at,DATEADD('DAY',?,occurred_at))
            WHERE workspace_id=? AND (?=0 OR project_id=?)
            """,document.rule().retentionDays(),ws,project==null?0:project,project);
    }

    record Usage(String period,long calls,long cents,long inputBytes) {}
    Usage usage(long ws,Long project,String period) {
        return db.queryForObject("""
            SELECT COALESCE(SUM(calls),0),COALESCE(SUM(cents),0),COALESCE(SUM(input_bytes),0)
            FROM ai_usage WHERE workspace_id=? AND period=? AND (?=0 OR project_id=?)
            """,(rs,i)->new Usage(period,rs.getLong(1),rs.getLong(2),rs.getLong(3)),ws,period,project==null?0:project,project);
    }
    String period() { return YearMonth.now(ZoneOffset.UTC).toString(); }
    void reserve(long ws,long project,Policies policies,int cents,int bytes) {
        String period=period();
        for(var scope:List.of(policies.workspace(),policies.project())) {
            var rule=scope.rule();
            if(rule==null||!rule.enabled()) continue;
            var usage=usage(ws,scope==policies.workspace()?null:project,period);
            if(usage.calls()>=rule.monthlyCalls() || usage.cents()+cents>rule.monthlyCents())
                throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,"ai_quota","本月 AI 请求次数或费用已达上限");
        }
        if(db.update("""
                UPDATE ai_usage SET calls=calls+1,cents=cents+?,input_bytes=input_bytes+?
                WHERE workspace_id=? AND period=? AND project_id=?
                """,cents,bytes,ws,period,project)==0)
            db.update("INSERT INTO ai_usage VALUES(?,?,?,1,?,?)",ws,project,period,cents,bytes);
    }
    record Audit(String actorId,String projectId,String purpose,String target,String outcome,long inputBytes,int cents,Instant occurredAt) {}
    List<Audit> audit(long ws,Long project,Long actor) {
        return db.query("""
            SELECT actor_id,project_id,purpose,target,outcome,input_bytes,cents,occurred_at
            FROM ai_audit WHERE workspace_id=? AND (?=0 OR project_id=?) AND (?=0 OR actor_id=?)
            AND expires_at>CURRENT_TIMESTAMP ORDER BY id DESC LIMIT 100
            """,(rs,i)->new Audit(rs.getString(1),rs.getString(2),rs.getString(3),rs.getString(4),rs.getString(5),
                rs.getLong(6),rs.getInt(7),rs.getObject(8,OffsetDateTime.class).toInstant()),
                ws,project==null?0:project,project,actor==null?0:actor,actor);
    }
    long record(long ws,Long project,long actor,String purpose,String target,String result,int bytes,int cents,int retention) {
        var now=OffsetDateTime.now(ZoneOffset.UTC);
        return db.queryForObject("""
            SELECT id FROM FINAL TABLE (INSERT INTO ai_audit(workspace_id,project_id,actor_id,purpose,target,outcome,
                input_bytes,cents,occurred_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?))
            """,Long.class,ws,project==null?0:project,actor,purpose,target,result,bytes,cents,now,now.plusDays(retention));
    }
    void finish(long id,String outcome) {
        db.update("UPDATE ai_audit SET outcome=? WHERE id=?",outcome,id);
    }
    @Scheduled(fixedDelay=3600000)
    void expire() {
        db.update("DELETE FROM ai_audit WHERE expires_at<=CURRENT_TIMESTAMP");
        db.update("DELETE FROM ai_usage WHERE period<?",period());
    }
}
