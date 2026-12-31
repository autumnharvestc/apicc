package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.core.ProtocolHeaders;
import com.autumnharvestc.server.store.TokenRecord;
import com.autumnharvestc.server.store.TokenRepo;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.Set;

@Component
class WebSessions {
    static final String COOKIE="apicc_session";
    static final String REFRESH="apicc_refresh";
    private final TokenRepo tokens;
    private final TokenService secrets;
    private final String origin;

    WebSessions(TokenRepo tokens,TokenService secrets,@Value("${apicc.identity.public-origin:}") String origin) {
        this.tokens=tokens;
        this.secrets=secrets;
        this.origin=origin;
    }

    boolean allowed(HttpServletRequest req) {
        String site=req.getHeader("Sec-Fetch-Site");
        String from=req.getHeader("Origin");
        return "1".equals(ProtocolHeaders.read(req,"Web")) && (site==null || "same-origin".equals(site))
                && (origin.isBlank() || from==null || from.equals(origin))
                && (secure(req) || Set.of("localhost","127.0.0.1","[::1]").contains(req.getServerName()));
    }

    void require(HttpServletRequest req) {
        if(!allowed(req)) throw new ApiException(HttpStatus.FORBIDDEN,"browser_request_denied","请从同源 HTTPS 管理页面重试");
    }

    boolean secure(HttpServletRequest req) { return req.isSecure() || origin.startsWith("https://"); }

    String cookie(HttpServletRequest req) {
        return ProtocolHeaders.cookie(req,COOKIE);
    }

    String refreshCookie(HttpServletRequest req) {
        return ProtocolHeaders.cookie(req,REFRESH);
    }

    String csrf(String plain) { return secrets.sha256Hex("csrf/"+plain); }

    record Session(String sessionId,String csrfToken,Instant expiresAt,UserView user,Instant accessExpiresAt,Instant serverTime) {
        @Override public String toString(){return "Session[redacted]";}
    }

    Session view(TokenRecord device,String plain,UserView user) {
        return new Session(device.sessionId(),csrf(plain),device.expiresAt(),user,device.accessExpiresAt(),tokens.now());
    }

    Session begin(LoginResponse login,HttpServletRequest req,HttpServletResponse resp) {
        var previous=cookie(req);
        if(previous!=null)tokens.revokeBrowser(secrets.sha256Hex(previous));
        return write(login,req,resp);
    }

    Session write(LoginResponse login,HttpServletRequest req,HttpServletResponse resp) {
        resp.addHeader("Set-Cookie",ResponseCookie.from(COOKIE,login.token()).path("/api/v1").httpOnly(true)
                .secure(secure(req)).sameSite("Lax").build().toString());
        resp.addHeader("Set-Cookie",ResponseCookie.from(REFRESH,login.refreshToken()).path("/api/v1/auth/web").httpOnly(true)
                .secure(secure(req)).sameSite("Strict").build().toString());
        return new Session(login.sessionId(),csrf(login.token()),login.expiresAt(),login.user(),login.accessExpiresAt(),tokens.now());
    }
}
