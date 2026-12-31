package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.PlatformRole;
import com.autumnharvestc.server.store.TokenRecord;
import com.autumnharvestc.server.store.TokenRepo;
import com.autumnharvestc.server.store.UserAccount;
import com.autumnharvestc.server.store.UserRepo;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;

/**
 * 认证用例（规格 m3 §2 D4 / §3.1）：注册（bcrypt + 开关）、登录（签发不透明 token）、登出（吊销）。
 * 错误以 ApiException 携带语义化 code，由 GlobalExceptionHandler 统一映射 {code,message}。
 */
@Service
public class AuthService {

    /** bcrypt 强度 ≥10（计划任务 3 约定）。 */
    private static final int BCRYPT_STRENGTH = 10;

    @org.springframework.beans.factory.annotation.Autowired private LocalFactors factors;
    @org.springframework.beans.factory.annotation.Autowired private SessionPolicies policies;
    private final UserRepo users;
    private final TokenRepo tokens;
    private final TokenService tokenService;
    private final PasswordEncoder passwordEncoder = new BCryptPasswordEncoder(BCRYPT_STRENGTH);
    private final boolean allowRegistration;
    private final Duration tokenTtl;
    private final String dummyHash = passwordEncoder.encode(java.util.UUID.randomUUID().toString());

    @Value("${apicc.identity.require-oidc:false}")
    private boolean requireOidc;
    @Value("${apicc.identity.emergency-admin:}")
    private String emergencyAdmin;
    @org.springframework.beans.factory.annotation.Autowired
    private org.springframework.context.ApplicationEventPublisher events;

    public AuthService(UserRepo users,
                       TokenRepo tokens,
                       TokenService tokenService,
                       @Value("${apicc.server.allow-registration:false}") boolean allowRegistration,
                       @Value("${apicc.server.token-ttl-days:30}") int tokenTtlDays) {
        this.users = users;
        this.tokens = tokens;
        this.tokenService = tokenService;
        this.allowRegistration = allowRegistration;
        this.tokenTtl = Duration.ofDays(tokenTtlDays);
    }

    /** 注册开关对外暴露（登录页按此隐藏注册入口——独立部署/非注册模式不显示不可用的功能）。 */
    public boolean registrationOpen() {
        return allowRegistration && !requireOidc;
    }

    /** 注册：开关关闭 → 403 registration_disabled；重名 → 409 username_taken（含唯一约束竞态兜底）。 */
    public UserView register(RegisterRequest request) {
        if (!registrationOpen()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "registration_disabled", "注册已关闭");
        }
        PasswordPolicy.requireValid(request.password(), "password");
        users.findByUsername(request.username()).ifPresent(existing -> {
            throw new ApiException(HttpStatus.CONFLICT, "username_taken", "用户名已存在");
        });
        // id 待生成（null = insert 后由仓储回填，规格 2026-09-09 BIGINT 化全局不变量 6）
        UserAccount account = new UserAccount(
                null,
                request.username(),
                passwordEncoder.encode(request.password()),
                request.displayName().trim(),
                PlatformRole.USER,
                false,
                Instant.now());
        UserAccount saved;
        try {
            saved = users.insert(account);
        } catch (DuplicateKeyException ex) {
            // 并发同名注册兜底：users.username 唯一约束
            throw new ApiException(HttpStatus.CONFLICT, "username_taken", "用户名已存在");
        }
        return UserView.of(saved);
    }

    /**
     * 登录：密码不符一律 401 invalid_credentials（用户不存在与密码错误同响应，不泄露存在性，
     * 也不向无凭据者泄露停用态）；凭据正确但账号已停用 → 403 account_disabled（仅持正确凭据者可见）。
     */
    @Transactional
    public LoginResponse login(LoginRequest request) {
        return login(request,"desktop");
    }

    @Transactional
    public LoginResponse login(LoginRequest request,String device) {
        var account=authenticate(request,false);
        String method=requireOidc?"emergency":"password";
        var result=issue(account,device,method,request.remember());
        events.publishEvent(new IdentityAudit(account.id(),account.id(),"login",method,"success"));
        return result;
    }

    @Transactional
    public UserView confirm(LoginRequest request) {
        return UserView.of(authenticate(request,false));
    }

    private UserAccount authenticate(LoginRequest request,boolean changing) {
        var account=users.findByUsername(request.username()).orElse(null);
        String hash=account==null?dummyHash:account.passwordHash();
        if (request.password().getBytes(java.nio.charset.StandardCharsets.UTF_8).length>72
                || !passwordEncoder.matches(request.password(),hash) || account==null) throw invalid();
        UserAccount current=users.lockById(account.id()).orElseThrow(AuthService::invalid);
        if(!current.passwordHash().equals(hash)) throw invalid();
        if(current.disabled()) throw new ApiException(HttpStatus.FORBIDDEN,"account_disabled","账号已停用");
        if(requireOidc && !(current.role()==PlatformRole.SUPERADMIN && current.username().equals(emergencyAdmin)))
            throw new ApiException(HttpStatus.FORBIDDEN,"oidc_required","请使用企业身份登录");
        users.temporaryUntil(current.id()).ifPresent(until -> {
            if(!Instant.now().isBefore(until)) throw invalid();
            if(!changing) throw new ApiException(HttpStatus.FORBIDDEN,"password_change_required","请先修改临时密码");
        });
        factors.verify(current.id(),request.otp());
        return current;
    }

    private static ApiException invalid() {
        return new ApiException(HttpStatus.UNAUTHORIZED,"invalid_credentials","用户名或密码错误");
    }

    LoginResponse issue(UserAccount account,String device,String method,Boolean remember) {
        String id=java.util.UUID.randomUUID().toString();
        boolean web="web".equals(device);
        // Existing API integrations have no refresh protocol. Never silently give them a device grant.
        if(!web && remember==null) {
            String plain=tokenService.issue();
            Instant now=tokens.now(),expires=now.plus(tokenTtl);
            tokens.insert(new TokenRecord(tokenService.sha256Hex(plain),account.id(),expires,false,now,id,device,method));
            return new LoginResponse(plain,expires,UserView.of(account),tag(id));
        }
        var policy=policies.current(true);
        boolean persistent=!web && Boolean.TRUE.equals(remember);
        if(persistent && (!policy.allowRemember() || "emergency".equals(method)))
            throw new ApiException(HttpStatus.FORBIDDEN,"remember_disabled","此账号或服务器不允许保持登录，请改用临时登录");
        var limits=web?policy.web():persistent?policy.remembered():policy.temporary();
        var now=tokens.now();
        var expires=now.plus(Duration.ofMinutes(limits.maxMinutes()));
        return issuePair(account,id,device,method,now,now,expires,now,persistent,limits.accessMinutes(),limits.idleMinutes(),null);
    }

    private static String tag(String session){return session.replace("-","").substring(0,12);}
    private static Instant earlier(Instant a,Instant b){return a.isBefore(b)?a:b;}
    static ApiException unauthorized(){
        return new ApiException(HttpStatus.UNAUTHORIZED,"unauthorized","请重新登录");
    }

    private LoginResponse issuePair(UserAccount account,String id,String device,String method,Instant created,Instant now,
                                    Instant expires,Instant lastUsed,boolean persistent,int accessMinutes,int idleMinutes,
                                    TokenRecord previous) {
        var access=earlier(now.plus(Duration.ofMinutes(accessMinutes)),expires);
        String plain=tokenService.issue(),refresh=tokenService.issue();
        var record=new TokenRecord(tokenService.sha256Hex(plain),account.id(),expires,false,created,id,device,method,
                lastUsed,tokenService.sha256Hex(refresh),persistent,access,accessMinutes,idleMinutes);
        if(previous==null)tokens.insert(record);
        else if(!tokens.rotate(previous,record,now))throw unauthorized();
        return new LoginResponse(plain,expires,UserView.of(account),tag(id),refresh,id,access,now,idleMinutes,lastUsed,persistent);
    }

    @Transactional
    public LoginResponse refresh(String refresh,boolean active,String webSession,String webAccess) {
        boolean browser=webSession!=null;
        String hash=tokenService.sha256Hex(refresh),device=browser?"web":"desktop";
        var found=tokens.renewable(hash,device);
        if(found.isEmpty()){
            tokens.recordRejection(hash,browser,true);
            throw unauthorized();
        }
        // Login, password changes and directory revocations take this same account lock first.
        var account=users.lockById(found.get().userId()).filter(u->!u.disabled()).orElseThrow(AuthService::unauthorized);
        var old=tokens.renewable(hash,device).orElseThrow(AuthService::unauthorized);
        if(browser && (!old.sessionId().equals(webSession) || !old.tokenHash().equals(webAccess)))throw unauthorized();
        var now=tokens.now();
        return issuePair(account,old.sessionId(),device,old.method(),old.createdAt(),now,old.expiresAt(),
                active?now:old.lastUsedAt(),old.remember(),old.accessMinutes(),old.idleMinutes(),old);
    }

    @Transactional(noRollbackFor=ApiException.class)
    public LoginResponse forget(TokenRecord device) {
        if(!device.remember() || !"desktop".equals(device.device()))throw unauthorized();
        var account=users.lockById(device.userId()).filter(u->!u.disabled()).orElseThrow(AuthService::unauthorized);
        var limits=policies.current(true).temporary();
        var old=tokens.findActiveByHash(device.tokenHash()).orElseThrow(AuthService::unauthorized);
        var expires=earlier(old.expiresAt(),old.createdAt().plus(Duration.ofMinutes(limits.maxMinutes())));
        var now=tokens.now();
        if(!expires.isAfter(now) || !old.lastUsedAt().plus(Duration.ofMinutes(limits.idleMinutes())).isAfter(now)){
            tokens.revokeByHash(old.tokenHash());
            throw unauthorized();
        }
        var response=issuePair(account,old.sessionId(),old.device(),old.method(),old.createdAt(),now,expires,now,false,
                limits.accessMinutes(),limits.idleMinutes(),old);
        events.publishEvent(new IdentityAudit(account.id(),account.id(),"session-forget",old.method(),"success"));
        return response;
    }

    @Transactional
    public void change(LoginRequest current,String replacement) {
        var account=authenticate(current,true);
        if(current.password().equals(replacement))
            throw new ApiException(HttpStatus.BAD_REQUEST,"password_reused","新密码应与当前密码不同");
        replace(account.id(),replacement,"password-change");
    }

    public record Activation(String code,Instant expiresAt) {}

    @Transactional
    public Activation offer(UserAccount caller,Long target) {
        if(caller.role()!=PlatformRole.SUPERADMIN || users.lockById(caller.id())
                .filter(user -> !user.disabled() && user.role()==PlatformRole.SUPERADMIN).isEmpty())
            throw new ApiException(HttpStatus.FORBIDDEN,"superadmin_required","仅平台管理员可签发激活码");
        users.lockById(target).filter(user -> !user.disabled()).orElseThrow(() ->
                new ApiException(HttpStatus.NOT_FOUND,"user_not_found","目标账号不存在或已停用"));
        events.publishEvent(new com.autumnharvestc.server.admin.SensitiveOperation(caller.id(),target,"activation",0L,"",0L));
        String code=tokenService.issue();
        Instant expiresAt=Instant.now().plusSeconds(1800);
        users.offerActivation(target,tokenService.sha256Hex(code),expiresAt);
        events.publishEvent(new IdentityAudit(caller.id(),target,"activation-issued","password","success"));
        return new Activation(code,expiresAt);
    }

    @Transactional
    public void activate(String code,String replacement) {
        String hash=tokenService.sha256Hex(code);
        var activation=users.lockActivation(hash);
        long userId=activation.orElseGet(()->factors.redeem(hash));
        if(activation.isPresent())factors.verifyAddress(userId);
        replace(userId,replacement,activation.isPresent()?"activation-used":"password-recovered");
    }

    private void replace(Long userId,String replacement,String action) {
        PasswordPolicy.requireValid(replacement,"newPassword");
        users.updatePassword(userId,passwordEncoder.encode(replacement));
        tokens.revokeAllByUser(userId, com.autumnharvestc.server.store.TokenRepo.Revocation.PASSWORD_CHANGED);
        events.publishEvent(new IdentityAudit(userId,userId,action,"password","success"));
    }

    /** 登出：按库存哈希幂等吊销。token 已失效时过滤器先行 401，正常到不了重复吊销。 */
    public void logout(String tokenHash) {
        tokens.revokeByHash(tokenHash);
    }
}
