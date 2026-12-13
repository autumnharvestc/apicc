package com.autumnharvestc.server.collaboration;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.concurrent.Callable;
import java.util.concurrent.TimeUnit;
import org.h2.api.Trigger;
import org.springframework.jdbc.core.JdbcTemplate;

/** Observe the actual MockMvc writer, even if scheduled cleanup also waits on this gate. */
final class PolicyGateWait implements AutoCloseable {
    private static final ThreadLocal<PolicyGateWait> activeWriter = new ThreadLocal<>();
    private final JdbcTemplate jdbc;
    private volatile long holderSession;
    private volatile long writerSession;

    PolicyGateWait(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        jdbc.execute("CREATE TRIGGER t6_policy_wait BEFORE SELECT ON collaboration_policy_gate CALL '"
            + Capture.class.getName() + "'");
    }

    void hold() {
        jdbc.queryForObject("SELECT id FROM collaboration_policy_gate WHERE id=1 FOR UPDATE", Long.class);
        holderSession = jdbc.queryForObject("SELECT SESSION_ID()", Long.class);
    }

    <T> T write(Callable<T> request) throws Exception {
        activeWriter.set(this);
        try { return request.call(); }
        finally { activeWriter.remove(); }
    }

    public static class Capture implements Trigger {
        @Override public void fire(Connection connection, Object[] oldRow, Object[] newRow) throws SQLException {
            var wait = activeWriter.get();
            if (wait == null) return;
            // A nested SELECT here would replace the gate SQL in EXECUTING_STATEMENT.
            var session = connection.unwrap(org.h2.jdbc.JdbcConnection.class).getSession();
            wait.writerSession = ((org.h2.engine.SessionLocal) session).getId();
        }
    }

    boolean awaitBlockedWriter() throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            if (writerSession != 0 && jdbc.queryForObject("""
                SELECT COUNT(*) FROM INFORMATION_SCHEMA.SESSIONS
                WHERE SESSION_ID=? AND BLOCKER_ID=? AND LOWER(EXECUTING_STATEMENT) LIKE '%collaboration_policy_gate%'
                """, Integer.class, writerSession, holderSession) == 1) return true;
            Thread.sleep(10);
        }
        return false;
    }

    @Override public void close() {
        jdbc.execute("DROP TRIGGER IF EXISTS t6_policy_wait");
    }
}
