package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.core.Hashes;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.function.Supplier;

/** Reserve before bcrypt. No database lock during authentication. */
@Component
public class AuthAttempts {
    private final JdbcTemplate db;
    private final TransactionTemplate transaction;

    AuthAttempts(JdbcTemplate db, PlatformTransactionManager manager) {
        this.db=db;
        this.transaction=new TransactionTemplate(manager);
        transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    public <T> T attempt(String remote, String name, Supplier<T> operation) {
        var id=reserve(remote,name);
        boolean release=false;
        try {
            T result=operation.get();
            release=true;
            return result;
        } catch(ApiException next) {
            // A valid first factor followed by a mandatory step is not a bad credential.
            release="otp_required".equals(next.getCode()) || "password_change_required".equals(next.getCode());
            throw next;
        } finally {
            if(release)db.update("DELETE FROM auth_attempts WHERE reservation=?",id);
        }
    }

    void consume(String ip,String account) { reserve(ip,account); }

    private String reserve(String ip,String name) {
        String client=Hashes.sha256Hex(ip.getBytes(StandardCharsets.UTF_8));
        String account=Hashes.sha256Hex(name.getBytes(StandardCharsets.UTF_8));
        String id=UUID.randomUUID().toString();
        transaction.executeWithoutResult(status->{
            db.queryForObject("SELECT gate FROM auth_gates WHERE gate='attempts' FOR UPDATE",String.class);
            db.update("DELETE FROM auth_attempts WHERE expires_at<=CURRENT_TIMESTAMP");
            if(db.queryForObject("SELECT COUNT(*) FROM auth_attempts WHERE account_id=?",Integer.class,account)>=5 ||
                db.queryForObject("SELECT COUNT(*) FROM auth_attempts WHERE client_id=?",Integer.class,client)>=60 ||
                db.queryForObject("SELECT COUNT(*) FROM auth_attempts",Integer.class)>=10000)
                throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,"auth_rate_limited","尝试次数过多，请在一分钟后重试");
            db.update("INSERT INTO auth_attempts VALUES(?,?,?,DATEADD(SECOND,60,CURRENT_TIMESTAMP))",id,client,account);
        });
        return id;
    }
}
