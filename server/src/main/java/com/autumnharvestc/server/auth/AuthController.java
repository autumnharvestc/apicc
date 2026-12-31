package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.store.UserAccount;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.core.ProtocolHeaders;
import com.autumnharvestc.server.core.EntityIds;
import com.autumnharvestc.server.store.TokenRecord;
import com.autumnharvestc.server.store.TokenRepo;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * 认证端点（规格 m3 §3.1）：config / register / login / logout / me。
 * config 与 register、login 在过滤器放行清单（裁定 A）；logout 与 me 需认证，
 * 身份与令牌哈希由 AuthFilter 以请求属性注入。
 */
@RestController
public class AuthController {

    private final AuthService auth;

    @Autowired private WebSessions web;
    @Autowired private EnterpriseIdentity identity;
    @Autowired private EnterpriseAccounts accounts;
    @Autowired private LocalFactors factors;
    @Autowired private AuthAttempts attempts;
    @Autowired private TokenRepo tokens;
    @Autowired private TokenService secrets;
    @Autowired private SessionPolicies policies;
    @Autowired private ApplicationEventPublisher events;

    public AuthController(AuthService auth) {
        this.auth = auth;
    }

    /** 认证面公开配置（无认证）：登录页按 registrationOpen 决定是否显示注册入口。 */
    @GetMapping("/api/v1/auth/config")
    public Map<String, Object> config() {
        var config=new java.util.LinkedHashMap<String,Object>(Map.of("allowRegistration", auth.registrationOpen(),"oidcEnabled",identity.issuer()!=null,
                "oidcRequired",identity.requireOidc(),"oidcLogout",identity.choices().stream().anyMatch(EnterpriseIdentity.Choice::logout),
                "oidcProviders",identity.choices(),"otpEnabled",factors.enabled(),"recoveryEnabled",factors.mailAvailable(),
                "sessionPolicy",policies.current(false)));
        if(identity.publicOrigin()!=null)config.put("adminOrigin",identity.publicOrigin().toString());
        return config;
    }

    @GetMapping("/api/v1/admin/session-policy")
    public SessionPolicies.Policy policy(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor) {
        return policies.read(actor);
    }

    @GetMapping("/api/v1/admin/session-policy/limits")
    public SessionPolicies.Constraints limits(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor) {
        policies.read(actor);
        return policies.constraints();
    }

    @PutMapping("/api/v1/admin/session-policy")
    public SessionPolicies.Policy update(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
                                         @Valid @RequestBody SessionPolicies.Policy input) {
        return policies.update(actor,input);
    }

    /** 201 {id, username, displayName}；409 username_taken；403 registration_disabled；400 校验。 */
    @PostMapping("/api/v1/auth/register")
    public ResponseEntity<UserView> register(@Valid @RequestBody RegisterRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(auth.register(request));
    }

    /** 200 {token, expiresAt, user}；401 invalid_credentials。 */
    @PostMapping("/api/v1/auth/login")
    public LoginResponse login(@Valid @RequestBody LoginRequest request,HttpServletRequest req,HttpServletResponse response) {
        response.setHeader("Cache-Control","no-store");
        requireDesktop(req);
        return login(request,req,"desktop");
    }

    static void requireDesktop(HttpServletRequest req) {
        if(ProtocolHeaders.read(req,"Web")!=null || req.getHeader("Sec-Fetch-Site")!=null || req.getHeader("Origin")!=null)
            throw new ApiException(HttpStatus.FORBIDDEN,"web_login_required","浏览器请通过管理台登录");
    }

    public record Refresh(@NotBlank @Pattern(regexp="[A-Za-z0-9_-]{43}")String refreshToken,boolean active) {
        @Override public String toString(){return "Refresh[redacted]";}
    }

    @PostMapping("/api/v1/auth/refresh")
    public LoginResponse refresh(@Valid @RequestBody Refresh request,HttpServletRequest req,HttpServletResponse resp) {
        resp.setHeader("Cache-Control","no-store");
        requireDesktop(req);
        return auth.refresh(request.refreshToken(),request.active(),null,null);
    }

    @PostMapping("/api/v1/auth/release")
    public ResponseEntity<Void> release(@Valid @RequestBody Refresh request,HttpServletRequest req) {
        requireDesktop(req);
        tokens.release(secrets.sha256Hex(request.refreshToken()));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/api/v1/auth/forget")
    public LoginResponse forget(@RequestAttribute(AuthFilter.ATTR_DEVICE) TokenRecord device,HttpServletRequest req) {
        requireDesktop(req);
        return auth.forget(device);
    }

    private LoginResponse login(LoginRequest input,HttpServletRequest req,String device) {
        try {
            return attempts.attempt(req.getRemoteAddr(),input.username(),()->auth.login(input,device));
        } catch(ApiException ex) {
            events.publishEvent(new IdentityAudit(null,null,"login","password",ex.getCode()));
            throw ex;
        }
    }

    @PostMapping("/api/v1/auth/web/login")
    public WebSessions.Session browser(@Valid @RequestBody LoginRequest request,HttpServletRequest req,HttpServletResponse resp) {
        web.require(req);
        resp.setHeader("Cache-Control","no-store");
        return web.begin(login(request,req,"web"),req,resp);
    }

    @GetMapping("/api/v1/auth/web/session")
    public WebSessions.Session current(@RequestAttribute(AuthFilter.ATTR_DEVICE) TokenRecord device,
                                       @RequestAttribute(AuthFilter.ATTR_USER) UserAccount user,HttpServletRequest req) {
        return web.view(device,web.cookie(req),UserView.of(user));
    }

    @PostMapping("/api/v1/auth/web/refresh")
    public WebSessions.Session refreshBrowser(HttpServletRequest req,HttpServletResponse resp) {
        resp.setHeader("Cache-Control","no-store");
        web.require(req);
        String access=web.cookie(req),refresh=web.refreshCookie(req),session=ProtocolHeaders.read(req,"Session");
        if(access==null || refresh==null || session==null || req.getHeader("Authorization")!=null)
            throw AuthService.unauthorized();
        if(!web.csrf(access).equals(ProtocolHeaders.read(req,"CSRF")))
            throw new ApiException(HttpStatus.FORBIDDEN,"csrf_failed","安全校验失效，请刷新后重试");
        var renewed=auth.refresh(refresh,false,session,secrets.sha256Hex(access));
        return web.write(renewed,req,resp);
    }

    public record Change(@NotBlank String username,@NotBlank String password,@NotBlank String newPassword,@Pattern(regexp="[0-9]{6}")String otp) {}
    public record Activate(@NotBlank @Pattern(regexp="[A-Za-z0-9_-]{32,128}") String code,@NotBlank String newPassword) {}

    @PostMapping("/api/v1/auth/password")
    public ResponseEntity<Void> change(@Valid @RequestBody Change input,HttpServletRequest req) {
        return attempts.attempt(req.getRemoteAddr(),input.username(),()-> {
            auth.change(new LoginRequest(input.username(),input.password(),input.otp()),input.newPassword());
            return ResponseEntity.noContent().build();
        });
    }

    @PostMapping("/api/v1/admin/users/{id}/activation")
    public AuthService.Activation offer(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,@PathVariable String id) {
        return auth.offer(caller,EntityIds.parse(id));
    }

    @PostMapping("/api/v1/auth/activate")
    public ResponseEntity<Void> activate(@Valid @RequestBody Activate input,HttpServletRequest req) {
        return attempts.attempt(req.getRemoteAddr(),"activation:"+req.getRemoteAddr(),()-> {
            auth.activate(input.code(),input.newPassword());
            return ResponseEntity.noContent().build();
        });
    }

    @PostMapping("/api/v1/auth/activity")
    public java.util.List<TokenRepo.Device> activity(@RequestAttribute(AuthFilter.ATTR_DEVICE) TokenRecord device) {
        return tokens.devices(device.userId(),device.tokenHash()).stream().filter(TokenRepo.Device::current).toList();
    }

    @GetMapping("/api/v1/auth/sessions")
    public java.util.List<TokenRepo.Device> sessions(@RequestAttribute(AuthFilter.ATTR_DEVICE) TokenRecord device) {
        var devices=tokens.devices(device.userId(),device.tokenHash());
        if(!"oidc".equals(device.method()))return devices;
        boolean logout=accounts.sourceOf(device.userId()).map(source->source.logoutUrl()!=null).orElse(false);
        return devices.stream().map(entry->entry.current()?entry.withProviderLogout(logout):entry).toList();
    }

    @PostMapping("/api/v1/auth/sessions/{id}/revoke")
    public ResponseEntity<Void> revoke(@RequestAttribute(AuthFilter.ATTR_DEVICE) TokenRecord device,@PathVariable String id) {
        if(!tokens.revokeDevice(device.userId(),id))
            throw new ApiException(HttpStatus.NOT_FOUND,"session_not_found","该会话不可用");
        return audited(device,"session-revoke");
    }

    @PostMapping("/api/v1/auth/logout-all")
    public ResponseEntity<Void> logoutAll(@RequestAttribute(AuthFilter.ATTR_DEVICE) TokenRecord device) {
        tokens.revokeAllByUser(device.userId());
        return audited(device,"logout-all");
    }

    @PostMapping("/api/v1/auth/logout-others")
    public ResponseEntity<Void> logoutOthers(@RequestAttribute(AuthFilter.ATTR_DEVICE) TokenRecord device) {
        tokens.revokeOthers(device.userId(),device.sessionId());
        return audited(device,"logout-others");
    }

    @PostMapping({"/api/v1/auth/logout","/api/v1/auth/web/logout"})
    public ResponseEntity<Void> logout(@RequestAttribute(AuthFilter.ATTR_DEVICE) TokenRecord device) {
        tokens.revokeDevice(device.userId(),device.sessionId());
        return audited(device,"logout");
    }

    private ResponseEntity<Void> audited(TokenRecord device,String action) {
        events.publishEvent(new IdentityAudit(device.userId(),device.userId(),action,device.method(),"success"));
        return ResponseEntity.noContent().build();
    }

    /** 200 {id, username, displayName, role}；401。 */
    @GetMapping("/api/v1/me")
    public UserView me(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount user) {
        return UserView.of(user);
    }
}
