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
import java.util.*;

@RestController
public class IdentityController {
    private final EnterpriseIdentity config;
    private final Map<String,OidcProvider> providers=new HashMap<>();
    private final EnterpriseAccounts accounts;
    private final WebSessions web;
    private final TokenService secrets;
    private final TokenRepo tokens;
    private final AuthService auth;
    private final AuthAttempts attempts;
    private final ApplicationEventPublisher events;
    private static final String PREFIX="/api/v1/auth/oidc/";
    private static final String BINDING="apicc_oidc_";
    private record Desktop(String challenge,String state,int port) {
        URI callback(String result) {return URI.create("http://127.0.0.1:"+port+"/callback?state="+state+"&"+result);}
    }
    private record Pending(String binding,String nonce,String verifier,Desktop desktop,String link,String issuer,String browser) {}
    private record Ticket(EnterpriseAccounts.Subject identity,String challenge,String issuer) {}
    private final LoginExchanges exchanges;

    IdentityController(LoginExchanges exchanges,EnterpriseIdentity config,EnterpriseAccounts accounts,WebSessions web,
                       TokenService secrets,TokenRepo tokens,AuthService auth,AuthAttempts attempts,ApplicationEventPublisher events) throws Exception {
        for(var choice:config.choices())
            providers.put(choice.id(),new OidcProvider(config.source(choice.id()).orElseThrow(),choice.id()));
        this.exchanges=exchanges; this.config=config; this.accounts=accounts; this.web=web; this.secrets=secrets;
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

    private String browserSession(HttpServletRequest req) {
        String session=web.cookie(req);
        return session==null ? null : secrets.sha256Hex(session);
    }

    private void bindingCookie(HttpServletRequest req,HttpServletResponse resp,String state,String value,int age) {
        resp.addHeader("Set-Cookie",ResponseCookie.from(BINDING+state,value).httpOnly(true)
                .secure(web.secure(req)).path(PREFIX+"callback").maxAge(age).sameSite("Lax").build().toString());
    }

    private URI begin(HttpServletRequest req,HttpServletResponse resp,Desktop desktop,String link) {
        String source=Optional.ofNullable(req.getParameter("provider")).orElse("default");
        var selected=config.source(source).orElseThrow(IdentityController::denied);
        var provider=providers.get(source);
        var state=new State();
        var nonce=new Nonce();
        var verifier=new CodeVerifier();
        var flow=new Pending(secrets.issue(),nonce.getValue(),verifier.getValue(),desktop,link,selected.issuer().toString(),desktop==null?browserSession(req):null);
        var url=provider.authorize(state,nonce,verifier);
        exchanges.put("pending",state.getValue(),flow,300);
        resp.setHeader("Cache-Control","no-store");
        bindingCookie(req,resp,state.getValue(),flow.binding(),300);
        return url;
    }

    @GetMapping({PREFIX+"callback",PREFIX+"callback/{source}"})
    public ResponseEntity<Void> callback(@PathVariable(required=false)String source,@RequestParam(required=false)String state,@RequestParam(required=false)String code,
            HttpServletRequest req,HttpServletResponse resp) {
        if (state==null || !state.matches("[A-Za-z0-9_-]{1,256}")) return failure(null,false);
        Cookie cookie=WebUtils.getCookie(req,BINDING+state);
        if (cookie==null) return failure(null,false);
        bindingCookie(req,resp,state,"",0);
        Pending flow=exchanges.take("pending",state,Pending.class);
        var selected=config.source(source);
        if(flow==null || "default".equals(source) || selected.isEmpty()
                || !flow.issuer().equals(selected.get().issuer().toString())
                || (req.getParameter("iss")!=null && !flow.issuer().equals(req.getParameter("iss"))) || !cookie.getValue().equals(flow.binding()))
            return failure(null,false);
        try {
            if(code==null || code.length()>4096 || req.getParameter("error")!=null) throw denied();
            var identity=providers.get(source==null?"default":source).validate(code,new Nonce(flow.nonce()),new CodeVerifier(flow.verifier()));
            if(flow.desktop()!=null) {
                String ticket=secrets.issue();
                exchanges.put("desktop",ticket,new Ticket(identity,flow.desktop().challenge(),flow.issuer()),60);
                return redirect(flow.desktop().callback("code="+ticket));
            }
            String browser=browserSession(req);
            if (!Objects.equals(flow.browser(),browser) || flow.link()!=null && !flow.link().equals(browser)) throw denied();
            var siblings=Arrays.stream(req.getCookies()).filter(c->c.getName().startsWith(BINDING)).map(Cookie::getValue).toList();
            if (!exchanges.claimBrowser(flow.binding(),siblings)) throw denied();
            web.begin(accounts.login(flow.issuer(),identity,"web",flow.link()),req,resp);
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
                           @NotBlank @Pattern(regexp="[A-Za-z0-9_-]{43,128}")String verifier,Boolean remember) {
        @Override public String toString(){return "Exchange[redacted]";}
    }
    @PostMapping(PREFIX+"exchange")
    public LoginResponse exchange(@Valid @RequestBody Exchange request,HttpServletRequest req,HttpServletResponse resp) {
        AuthController.requireDesktop(req);
        Ticket ticket=exchanges.take("desktop",request.code(),Ticket.class);
        if(ticket==null || config.byIssuer(ticket.issuer()).isEmpty()
                || !ticket.challenge().equals(CodeChallenge.compute(CodeChallengeMethod.S256,new CodeVerifier(request.verifier())).getValue()))
            throw denied();
        resp.setHeader("Cache-Control","no-store");
        return accounts.login(ticket.issuer(),ticket.identity(),"desktop",null,request.remember());
    }

    @GetMapping(PREFIX+"binding")
    public ResponseEntity<EnterpriseAccounts.Binding> binding(@RequestAttribute(AuthFilter.ATTR_DEVICE)TokenRecord device,
            @RequestAttribute(AuthFilter.ATTR_USER)UserAccount user,HttpServletRequest req) {
        web.require(req);
        if (!"web".equals(device.device())) throw denied();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(accounts.binding(user));
    }

    public record Unlink(@NotBlank @Size(max=32)String provider,@AssertTrue boolean confirmed,
                         @Valid @NotNull LoginRequest credentials) {}

    @PostMapping(PREFIX+"unlink")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unlink(@RequestAttribute(AuthFilter.ATTR_DEVICE)TokenRecord device,
            @RequestAttribute(AuthFilter.ATTR_USER)UserAccount user,@Valid @RequestBody Unlink input,HttpServletRequest req) {
        web.require(req);
        if (!"web".equals(device.device()) || !user.username().equals(input.credentials().username())) throw denied();
        try {
            attempts.attempt(req.getRemoteAddr(),user.username(),()->{
                accounts.unlink(user,device,input.provider(),input.credentials());
                return null;
            });
        } catch (ApiException error) {
            events.publishEvent(new IdentityAudit(user.id(),user.id(),"identity-unlinked","oidc","denied"));
            if ("invalid_credentials".equals(error.getCode())) throw denied();
            throw error;
        }
    }

    @PostMapping(PREFIX+"logout")
    public Map<String,URI> logout(@RequestAttribute(AuthFilter.ATTR_DEVICE)TokenRecord device) {
        var selected=accounts.sourceOf(device.userId()).orElseThrow(IdentityController::denied);
        if(selected.logoutUrl()==null || !"oidc".equals(device.method()))throw denied();
        tokens.revokeDevice(device.userId(),device.sessionId());
        events.publishEvent(new IdentityAudit(device.userId(),device.userId(),"provider-logout","oidc","requested"));
        return Map.of("url",selected.logoutUrl());
    }

    @PostMapping("/api/v1/admin/identity/sync")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void sync(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount user,@Valid @RequestBody EnterpriseAccounts.Sync input) {
        accounts.sync(user,input);
    }

    @GetMapping("/api/v1/admin/identity/mappings")
    public List<EnterpriseIdentity.Mapping> mappings(@RequestParam(required=false)String provider,@RequestAttribute(AuthFilter.ATTR_USER)UserAccount user) {
        accounts.requireAdmin(user);
        return config.source(provider).orElseThrow(IdentityController::denied).mappings();
    }
}
