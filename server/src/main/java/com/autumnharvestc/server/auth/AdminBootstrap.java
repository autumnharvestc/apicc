package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.store.PlatformRole;
import com.autumnharvestc.server.store.UserAccount;
import com.autumnharvestc.server.store.UserRepo;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;

/**
 * 首个管理员启动引导（部署线 D6，规格 docs/superpowers/specs/2026-09-06-apicc-server-deploy-design.md）：
 * 注册默认关闭（D5）后全新部署必须保证可登录——启动时 users 表为空则创建管理员账号。
 * 幂等：非空表一律 no-op（重启不改名、不覆盖、不重打印）。
 * 凭据来源：环境变量优先（APICC_SERVER_ADMIN_USERNAME / APICC_SERVER_ADMIN_PASSWORD，
 * 未配置口令时仅生成不可取回的随机占位凭据。部署方使用独立、到期且一次性的激活码设置密码。
 * 「管理员」语义 = 第一个账号：平台角色即 SUPERADMIN（users.role，规格 2026-09-08 §2「启动引导
 * 创建的首个账号自动 SUPERADMIN」）；建工作区成 OWNER（schema.sql 工作区级角色体系）语义不变。
 */
@Component
@Order(1) // 先于 DefaultWorkspaceSeeder（@Order(2)）：种子器的 OWNER 行依赖超管账号先建
public class AdminBootstrap implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(AdminBootstrap.class);

    /** bcrypt 强度与 AuthService 注册同一约定（≥10）。 */
    private static final int BCRYPT_STRENGTH = 10;

    private final UserRepo users;
    private final String configuredUsername;
    private final String configuredPassword;
    @Value("${apicc.server.admin-activation-code:}")
    private String activationCode = "";
    private final PasswordEncoder passwordEncoder = new BCryptPasswordEncoder(BCRYPT_STRENGTH);

    public AdminBootstrap(UserRepo users,
                          @Value("${apicc.server.admin-username:}") String configuredUsername,
                          @Value("${apicc.server.admin-password:}") String configuredPassword) {
        this.users = users;
        this.configuredUsername = configuredUsername;
        this.configuredPassword = configuredPassword;
    }

    @Override
    @org.springframework.transaction.annotation.Transactional
    public void run(ApplicationArguments args) {
        if(!activationCode.isBlank() && !activationCode.matches("[A-Za-z0-9_-]{32,128}")) {
            throw new IllegalStateException("管理员激活码需使用 32 至 128 位 base64url 安全随机字符");
        }
        if(!activationCode.isBlank() && !configuredPassword.isBlank()) {
            throw new IllegalStateException("管理员激活码与初始密码不能同时配置");
        }
        if (users.existsSuperadmin()) {
            provision();
            return;
        }
        // 判据从「表空」扩为「无启用超管」（用户实测回归：计划 A 前的存量库 admin role=USER，
        // 注册关闭+无超管 → 无人能管理；重引导让系统永远可被接管）
        boolean rebootstrap = users.count() > 0;
        String username = configuredUsername.isBlank() ? "admin" : configuredUsername.trim();
        // 存量库可能已有同名账号（role=USER）：重引导换用 admin-sys 避开唯一约束
        if (rebootstrap && users.findByUsername(username).isPresent()) {
            username = username + "-sys";
        }
        if (username.length() > 32) {
            // users.username VARCHAR(32)，配置错误 fail-fast 于启动期而非落库期
            throw new IllegalStateException("apicc.server.admin-username 超过 32 字符: " + username);
        }
        boolean fromEnv = !configuredPassword.isBlank();
        String password = fromEnv ? configuredPassword : randomPassword();
        // id 待生成（null = insert 由 IDENTITY 自增/策略生成，规格 2026-09-09 BIGINT 化）；返回值无需回用
        UserAccount saved=users.insert(new UserAccount(
                null, username,
                passwordEncoder.encode(password), username,
                PlatformRole.SUPERADMIN, false, Instant.now()));
        if (fromEnv) {
            log.info("{}：已创建管理员账号 {}（凭据来自环境变量），请妥善保管",
                    rebootstrap ? "检测到无启用超管，重新引导" : "首次启动", username);
        } else {
            users.markPendingBootstrap(saved.id());
            provision();
            log.warn("管理员 {} 待激活，请由部署人员通过 APICC_SERVER_ADMIN_ACTIVATION_CODE 配置一次性激活码", username);
        }
    }

    private void provision() {
        if (!activationCode.isBlank()) users.provisionBootstrap(new TokenService().sha256Hex(activationCode));
    }

    /** 随机口令：16 字节 → base64url 22 字符，无歧义且满足登录口令长度约束。 */
    private static String randomPassword() {
        byte[] raw = new byte[16];
        new SecureRandom().nextBytes(raw);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    }
}
