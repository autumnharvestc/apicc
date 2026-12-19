package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.*;
import com.nimbusds.oauth2.sdk.id.State;
import com.nimbusds.oauth2.sdk.pkce.*;
import com.nimbusds.openid.connect.sdk.Nonce;
import jakarta.servlet.http.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.util.WebUtils;

import java.net.URI;
import java.time.Instant;
import java.util.*;

@RestController
public class IdentityController {
    private final EnterpriseIdentity config;
    private final OidcProvider provider;
    private final EnterpriseAccounts accounts;
    private final WebSessions web;
    private final TokenService secrets;
    private final TokenRepo tokens;
    private final AuthService auth;
    private final AuthAttempts attempts;
    private final ApplicationEventPublisher events;
    private static final String PREFIX="/api/v1/auth/oidc/";
    private static final String BINDING="apicc_oidc";
    private record Desktop(String challenge,String state,int port) {
        URI callback(String result) {return URI.create("http://127.0.0.1:"+port+"/callback?state="+state+"&"+result);}
    }
    private record Pending(String binding,Nonce nonce,CodeVerifier verifier,Desktop desktop,String link,Instant expires) {}
    private record Ticket(EnterpriseAccounts.Subject identity,String challenge,Instant expires) {}
    private final Map<String,Pending> pending=new HashMap<>();
    private final Map<String,Ticket> tickets=new HashMap<>();

    IdentityController(EnterpriseIdentity config,OidcProvider provider,EnterpriseAccounts accounts,WebSessions web,
                       TokenService secrets,TokenRepo tokens,AuthService auth,AuthAttempts attempts,ApplicationEventPublisher events) {
        this.config=config; this.provider=provider; this.accounts=accounts; this.web=web; this.secrets=secrets;
        this.tokens=tokens; this.auth=auth; this.attempts=attempts; this.events=events;
    }

    @GetMapping(PREFIX+"config")
    public Map<String,Boolean> config() {
        return Map.of("enabled",config.issuer()!=null,"required",config.requireOidc(),"logout",config.logoutUrl()!=null);
    }

    private static ApiException denied() {return new ApiException(HttpStatus.BAD_REQUEST,"identity_denied","身份验证未完成，请重新登录");}
    private static ResponseEntity<Void> redirect(URI uri) {
        return ResponseEntity.status(303).location(uri).cacheControl(CacheControl.noStore())
                .header("Referrer-Policy","no-referrer").build();
    }

    @PostMapping(PREFIX+"start")
    public Map<String,URI> start(HttpServletRequest req,HttpServletResponse resp) {
        web.require(req);
        return Map.of("url",begin(req,resp,null,null));
    }

    @PostMapping(PREFIX+"link")
    public Map<String,URI> link(@RequestAttribute(AuthFilter.ATTR_DEVICE)TokenRecord device,
            @RequestAttribute(AuthFilter.ATTR_USER)UserAccount user,@Valid @RequestBody LoginRequest input,
            HttpServletRequest req,HttpServletResponse resp) {
        web.require(req);
        if(!device.device().equals("web") || user.role()!=PlatformRole.USER || !user.username().equals(input.username()))throw denied();
        try {
            attempts.attempt(req.getRemoteAddr(),user.username(),()->auth.confirm(input));
        } catch(ApiException error) {
            // A failed confirmation does not invalidate the already authenticated device.
            if("invalid_credentials".equals(error.getCode()))throw denied();
            throw error;
        }
        return Map.of("url",begin(req,resp,null,device.tokenHash()));
    }

    @GetMapping(PREFIX+"desktop")
    public ResponseEntity<Void> desktop(@RequestParam int port,@RequestParam String state,@RequestParam String challenge,
                                        HttpServletRequest req,HttpServletResponse resp) {
        if(port<1024 || port>65535 || !state.matches("[A-Za-z0-9_-]{43}") || !challenge.matches("[A-Za-z0-9_-]{43}"))throw denied();
        return redirect(begin(req,resp,new Desktop(challenge,state,port),null));
    }

    private synchronized URI begin(HttpServletRequest req,HttpServletResponse resp,Desktop desktop,String link) {
        var now=Instant.now();
        pending.values().removeIf(item->!item.expires().isAfter(now));
        tickets.values().removeIf(item->!item.expires().isAfter(now));
        if(config.issuer()==null || pending.size()+tickets.size()>=1024)throw denied();
        var state=new State();
        var flow=new Pending(secrets.issue(),new Nonce(),new CodeVerifier(),desktop,link,now.plusSeconds(300));
        var url=provider.authorize(state,flow.nonce(),flow.verifier());
        pending.put(state.getValue(),flow);
        resp.setHeader("Cache-Control","no-store");
        resp.addHeader("Set-Cookie",ResponseCookie.from(BINDING,flow.binding()).httpOnly(true)
                .secure(web.secure(req)).path(PREFIX+"callback").maxAge(300).sameSite("Lax").build().toString());
        return url;
    }

    @GetMapping(PREFIX+"callback")
    public ResponseEntity<Void> callback(@RequestParam(required=false)String state,@RequestParam(required=false)String code,
            HttpServletRequest req,HttpServletResponse resp) {
        Pending flow;
        synchronized(this){ flow=pending.remove(state); }
        Cookie cookie=WebUtils.getCookie(req,BINDING);
        if(flow==null || !flow.expires().isAfter(Instant.now()) || cookie==null || !cookie.getValue().equals(flow.binding()))
            return failure(null,false);
        try {
            if(code==null || code.length()>4096 || req.getParameter("error")!=null) throw denied();
            var identity=provider.validate(code,flow.nonce(),flow.verifier());
            if(flow.desktop()!=null) {
                String ticket=secrets.issue();
                synchronized(this) {
                    tickets.put(ticket,new Ticket(identity,flow.desktop().challenge(),Instant.now().plusSeconds(60)));
                }
                return redirect(flow.desktop().callback("code="+ticket));
            }
            if(flow.link()!=null && (web.cookie(req)==null || !flow.link().equals(secrets.sha256Hex(web.cookie(req))))) throw denied();
            web.begin(accounts.login(identity,"web",flow.link()),req,resp);
            return redirect(URI.create("/login?identity=success"));
        } catch(Exception error) {
            return failure(flow.desktop(),error instanceof ApiException api && "identity_conflict".equals(api.getCode()));
        }
    }

    private ResponseEntity<Void> failure(Desktop desktop,boolean conflict) {
        events.publishEvent(new IdentityAudit(null,null,"login","oidc",conflict?"conflict":"denied"));
        return redirect(desktop!=null?desktop.callback("error=denied"):URI.create("/login?identity="+(conflict?"conflict":"denied")));
    }

    public record Exchange(@NotBlank @Pattern(regexp="[A-Za-z0-9_-]{43}")String code,
                           @NotBlank @Pattern(regexp="[A-Za-z0-9_-]{43,128}")String verifier) {}
    @PostMapping(PREFIX+"exchange")
    public LoginResponse exchange(@Valid @RequestBody Exchange request,HttpServletResponse resp) {
        Ticket ticket;
        synchronized(this){ ticket=tickets.remove(request.code()); }
        if(ticket==null || !ticket.expires().isAfter(Instant.now())
                || !ticket.challenge().equals(CodeChallenge.compute(CodeChallengeMethod.S256,new CodeVerifier(request.verifier())).getValue()))
            throw denied();
        resp.setHeader("Cache-Control","no-store");
        return accounts.login(ticket.identity(),"desktop",null);
    }

    @PostMapping(PREFIX+"logout")
    public Map<String,URI> logout(@RequestAttribute(AuthFilter.ATTR_DEVICE)TokenRecord device) {
        if(config.logoutUrl()==null || !"oidc".equals(device.method()))throw denied();
        tokens.revokeByHash(device.tokenHash());
        events.publishEvent(new IdentityAudit(device.userId(),device.userId(),"provider-logout","oidc","requested"));
        return Map.of("url",config.logoutUrl());
    }

    @PostMapping("/api/v1/admin/identity/sync")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void sync(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount user,@Valid @RequestBody EnterpriseAccounts.Sync input) {
        accounts.sync(user,input);
    }

    @GetMapping("/api/v1/admin/identity/mappings")
    public List<EnterpriseIdentity.Mapping> mappings(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount user) {
        accounts.requireAdmin(user);
        return config.mappings();
    }
}
