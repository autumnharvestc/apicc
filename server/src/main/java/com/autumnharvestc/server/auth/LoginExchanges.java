package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@Component
class LoginExchanges {
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final ObjectMapper mapper;
    private final TokenService tokens;
    LoginExchanges(JdbcTemplate db,PlatformTransactionManager manager,ObjectMapper mapper,TokenService tokens) {
        this.db=db;
        this.tx=new TransactionTemplate(manager);
        this.mapper=mapper;
        this.tokens=tokens;
    }
    void put(String kind,String code,Object value,int seconds) {
        String hash=tokens.sha256Hex(kind+":"+code);
        String payload;
        try { payload=mapper.writeValueAsString(value); }
        catch (JsonProcessingException e) { throw new IllegalStateException("Identity exchange unavailable"); }
        tx.executeWithoutResult(status->{
            db.queryForObject("SELECT gate FROM auth_gates WHERE gate='oidc' FOR UPDATE",String.class);
            db.update("DELETE FROM auth_exchanges WHERE expires_at<=CURRENT_TIMESTAMP");
            if(db.queryForObject("SELECT COUNT(*) FROM auth_exchanges",Integer.class)>=1024)
                throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,"auth_rate_limited","登录请求过多，请稍后重试");
            db.update("INSERT INTO auth_exchanges VALUES(?,?,DATEADD(SECOND,?,CURRENT_TIMESTAMP))",hash,payload,seconds);
        });
    }
    // Two callbacks may carry the same cookie jar before either response reaches the browser.
    // Serialize only the final browser claim, across instances, without storing cookie values.
    boolean claimBrowser(String binding, java.util.List<String> siblings) {
        if (siblings.size()>16 || !siblings.contains(binding)) return false;
        return Boolean.TRUE.equals(tx.execute(status->{
            db.queryForObject("SELECT gate FROM auth_gates WHERE gate='oidc' FOR UPDATE",String.class);
            db.update("DELETE FROM auth_exchanges WHERE expires_at<=CURRENT_TIMESTAMP");
            // An earlier callback can have a smaller cookie set than the one which won.
            // Fence every observed sibling, but never treat an abandoned loser as a winner
            // when the browser has since started a new flow.
            var claims=new java.util.LinkedHashMap<String,String>();
            for (String value:new java.util.LinkedHashSet<>(siblings)) {
                String key=tokens.sha256Hex("browser-claim:"+value);
                var existing=db.query("SELECT payload FROM auth_exchanges WHERE lookup_hash=?",
                        (rs,i)->rs.getString(1),key);
                if (!existing.isEmpty()) {
                    if (value.equals(binding) || !"blocked".equals(existing.getFirst())) return false;
                    continue;
                }
                claims.put(key,value.equals(binding) ? "true" : "blocked");
            }
            if (db.queryForObject("SELECT COUNT(*) FROM auth_exchanges",Integer.class)+claims.size()>1024) return false;
            claims.forEach((key,role)->db.update("INSERT INTO auth_exchanges VALUES(?,?,DATEADD(SECOND,300,CURRENT_TIMESTAMP))",
                    key,role));
            return true;
        }));
    }

    <T> T take(String kind,String code,Class<T> type) {
        if(code==null || code.length()>256) return null;
        String hash=tokens.sha256Hex(kind+":"+code);
        String payload=tx.execute(status->{
            var found=db.query("SELECT payload FROM auth_exchanges WHERE lookup_hash=? AND expires_at>CURRENT_TIMESTAMP FOR UPDATE",
                    (rs,i)->rs.getString(1),hash);
            if(found.isEmpty() || db.update("DELETE FROM auth_exchanges WHERE lookup_hash=?",hash)!=1)return null;
            return found.getFirst();
        });
        if(payload==null)return null;
        try { return mapper.readValue(payload,type); }
        catch (JsonProcessingException e) { throw new IllegalStateException("Identity exchange unavailable"); }
    }
}
