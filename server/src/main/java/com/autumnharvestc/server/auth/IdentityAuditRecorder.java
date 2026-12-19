package com.autumnharvestc.server.auth;

import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Write fixed labels with the action, independently of the optional reporting UI. */
@Component
public class IdentityAuditRecorder {
    private final JdbcTemplate db;

    public IdentityAuditRecorder(JdbcTemplate db) {
        this.db = db;
    }

    @EventListener
    public void record(IdentityAudit event) {
        db.update("""
                INSERT INTO identity_activity(actor_id,user_id,action,method,outcome,created_at)
                VALUES(?,?,?,?,?,CURRENT_TIMESTAMP)
                """, event.actorId(), event.userId(), label(event.action()), label(event.method()), label(event.outcome()));
    }

    public static String label(String value) {
        return value != null && value.matches("[A-Za-z0-9_.-]{1,80}") ? value : "unknown";
    }
}
