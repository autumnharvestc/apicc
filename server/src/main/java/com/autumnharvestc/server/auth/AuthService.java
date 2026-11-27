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

    private final UserRepo users;
    private final TokenRepo tokens;
    private final TokenService tokenService;
    private final PasswordEncoder passwordEncoder = new BCryptPasswordEncoder(BCRYPT_STRENGTH);
    private final boolean allowRegistration;
    private final Duration tokenTtl;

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
        return allowRegistration;
    }

    /** 注册：开关关闭 → 403 registration_disabled；重名 → 409 username_taken（含唯一约束竞态兜底）。 */
    public UserView register(RegisterRequest request) {
        if (!allowRegistration) {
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
        UserAccount account = users.findByUsername(request.username())
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "用户名或密码错误"));
        if (!passwordEncoder.matches(request.password(), account.passwordHash())) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "用户名或密码错误");
        }
        // Hash verification is outside the row lock; issuance is fenced against reset/disable.
        UserAccount current = users.lockById(account.id())
                .orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "用户名或密码错误"));
        if (!current.passwordHash().equals(account.passwordHash())) {
            throw new ApiException(HttpStatus.UNAUTHORIZED, "invalid_credentials", "用户名或密码错误");
        }
        account = current;
        if (account.disabled()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "account_disabled", "账号已停用");
        }
        String plainToken = tokenService.issue();
        Instant expiresAt = Instant.now().plus(tokenTtl);
        tokens.insert(new TokenRecord(tokenService.sha256Hex(plainToken), account.id(), expiresAt, false, Instant.now()));
        return new LoginResponse(plainToken, expiresAt, UserView.of(account));
    }

    /** 登出：按库存哈希幂等吊销。token 已失效时过滤器先行 401，正常到不了重复吊销。 */
    public void logout(String tokenHash) {
        tokens.revokeByHash(tokenHash);
    }
}
