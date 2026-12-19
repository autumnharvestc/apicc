package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.TokenRecord;
import com.autumnharvestc.server.store.TokenRepo;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.stereotype.Component;
import org.springframework.web.util.WebUtils;

import java.time.Instant;
import java.util.Set;

@Component
class WebSessions {
    static final String COOKIE="apicc_session";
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
        return "1".equals(req.getHeader("X-APICC-Web")) && (site==null || "same-origin".equals(site))
                && (origin.isBlank() || from==null || from.equals(origin))
                && (secure(req) || Set.of("localhost","127.0.0.1","[::1]").contains(req.getServerName()));
    }

    void require(HttpServletRequest req) {
        if(!allowed(req)) throw new ApiException(HttpStatus.FORBIDDEN,"browser_request_denied","请从同源 HTTPS 管理页面重试");
    }

    boolean secure(HttpServletRequest req) { return req.isSecure() || origin.startsWith("https://"); }

    String cookie(HttpServletRequest req) {
        var cookie=WebUtils.getCookie(req,COOKIE);
        return cookie==null?null:cookie.getValue();
    }

    String csrf(String plain) { return secrets.sha256Hex("csrf/"+plain); }

    record Session(String sessionId,String csrfToken,Instant expiresAt,UserView user) {}

    Session view(TokenRecord device,String plain,UserView user) {
        return new Session(device.sessionId(),csrf(plain),device.expiresAt(),user);
    }

    Session begin(LoginResponse login,HttpServletRequest req,HttpServletResponse resp) {
        var device=tokens.findBrowser(secrets.sha256Hex(login.token())).orElseThrow();
        var previous=cookie(req);
        if(previous!=null) tokens.findBrowser(secrets.sha256Hex(previous)).ifPresent(old -> tokens.revokeByHash(old.tokenHash()));
        resp.addHeader("Set-Cookie",ResponseCookie.from(COOKIE,login.token()).path("/api/v1").httpOnly(true)
                .secure(secure(req)).sameSite("Lax").build().toString());
        return view(device,login.token(),login.user());
    }
}
