package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.GlobalExceptionHandler;
import com.autumnharvestc.server.automation.AutomationAccess;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.core.ProtocolHeaders;
import com.autumnharvestc.server.store.TokenRecord;
import com.autumnharvestc.server.store.TokenRepo;
import com.autumnharvestc.server.store.UserAccount;
import com.autumnharvestc.server.store.UserRepo;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.core.annotation.Order;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import java.util.Set;

/**
 * Bearer 认证过滤器（规格 m3 §2 D4，裁定 A）：once-per-request bean。
 * 放行清单 = /api/v1/ping、/api/v1/auth/register、/api/v1/auth/login（logout 需认证）；
 * 其余 /api/v1/** 均需有效 Bearer token——含未匹配路由（401 先于 404，不向未认证方泄露路由存在性）；
 * 非 /api/v1 面放行交给 404 映射。
 * 认证成功后以请求属性向下传递身份（{@link #ATTR_USER}）与令牌哈希（{@link #ATTR_TOKEN_HASH}，logout 用）。
 */
@Component
@Order(20)
public class AuthFilter extends OncePerRequestFilter {

    /** 当前用户（store.UserAccount）——受保护端点经 @RequestAttribute 取用。 */
    public static final String ATTR_USER = "apicc.user";
    /** 当前请求的 token 哈希（SHA-256 hex）——logout 吊销用。 */
    public static final String ATTR_TOKEN_HASH = "apicc.tokenHash";

    private static final Set<String> PUBLIC_PATHS =
            Set.of("/api/v1/ping", "/api/v1/auth/config", "/api/v1/auth/register", "/api/v1/auth/login",
                    "/api/v1/auth/refresh","/api/v1/auth/release","/api/v1/auth/web/refresh",
                    "/api/v1/auth/password", "/api/v1/auth/forgot", "/api/v1/auth/activate", "/api/v1/auth/web/login",
                    "/api/v1/auth/oidc/start","/api/v1/auth/oidc/config","/api/v1/auth/oidc/callback",
                    "/api/v1/auth/oidc/desktop","/api/v1/auth/oidc/exchange");

    private final TokenRepo tokens;
    private final UserRepo users;
    private final TokenService tokenService;
    private final ObjectMapper objectMapper;
    private final WebSessions web;
    @org.springframework.beans.factory.annotation.Autowired
    private org.springframework.core.env.Environment environment;
    @org.springframework.beans.factory.annotation.Autowired private AutomationAccess automation;
    private static final java.util.regex.Pattern SCIM=java.util.regex.Pattern.compile(
            "/api/v1/scim/v2/([a-z][a-z0-9_-]{0,31})/(Users|Groups)(?:/[0-9a-f-]{36})?");
    public static final String ATTR_DEVICE="apicc.device";

    public AuthFilter(TokenRepo tokens, UserRepo users, TokenService tokenService, ObjectMapper objectMapper,WebSessions web) {
        this.web=web;
        this.tokens = tokens;
        this.users = users;
        this.tokenService = tokenService;
        this.objectMapper = objectMapper;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        return !path.startsWith("/api/v1/") || PUBLIC_PATHS.contains(path)
                || path.matches("/api/v1/auth/oidc/callback/[a-z][a-z0-9_-]{0,31}")
                || path.equals("/api/v1/runner") || path.startsWith("/api/v1/runner/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        response.setHeader("Cache-Control","no-store");
        boolean browser=request.getHeader("Authorization")==null;
        String plainToken=browser ? web.cookie(request) : extractBearerToken(request);
        if (!browser && plainToken!=null && plainToken.startsWith(AutomationAccess.PREFIX)) {
            try {
                automation.authenticate(plainToken,request);
            } catch (ApiException ex) {
                writeJson(response,ex.getStatus().value(),ex.getCode(),ex.getMessage());
                return;
            } catch (RuntimeException ex) {
                writeJson(response,500,"internal_error","授权服务暂不可用");
                return;
            }
            chain.doFilter(request,response);
            return;
        }
        if(browser && plainToken!=null && !web.allowed(request)) {
            writeJson(response,403,"browser_request_denied","请从同源 HTTPS 管理页面重试");
            return;
        }
        var path=SCIM.matcher(request.getRequestURI());
        if(!browser && plainToken!=null && path.matches() && environment.getProperty("apicc.scim.enabled",Boolean.class,false)) {
            // This deployment credential is bound to one exact directory resource path and cannot sign into the console.
            String prefix="apicc.scim.clients."+path.group(1)+".";
            String bound=environment.getProperty(prefix+"token","");
            if(bound.length()>=40 && java.security.MessageDigest.isEqual(
                    bound.getBytes(java.nio.charset.StandardCharsets.UTF_8),plainToken.getBytes(java.nio.charset.StandardCharsets.UTF_8))) {
                var principal=users.findByUsername(environment.getProperty(prefix+"actor",""))
                        .filter(user->!user.disabled() && user.role()==com.autumnharvestc.server.store.PlatformRole.SUPERADMIN);
                if(principal.isEmpty()){writeUnauthorized(response);return;}
                request.setAttribute(ATTR_USER,principal.get());
                chain.doFilter(request,response);
                return;
            }
        }
        if (plainToken != null) {
            String tokenHash = tokenService.sha256Hex(plainToken);
            Optional<TokenRecord> token;
            Optional<UserAccount> user;
            // 裁定 C①（任务 3/4 审查留痕承接）：元数据库故障在过滤器内直写 500 {code:"internal_error"}——
            // 过滤器先于 DispatcherServlet，@RestControllerAdvice 不覆盖过滤器，放任上抛会成为容器错误页。
            // 只包 DB 查找段：chain 内控制器异常必须继续上抛给全局映射。
            try {
                token = browser ? tokens.findBrowser(tokenHash) : tokens.findActiveByHash(tokenHash);
                // Resume may obtain a CSRF proof for the same live pair. Business requests still
                // require a current access cookie. The GET never rotates or advances activity.
                boolean resume="GET".equals(request.getMethod()) && "/api/v1/auth/web/session".equals(request.getRequestURI());
                boolean release="POST".equals(request.getMethod()) && "/api/v1/auth/web/logout".equals(request.getRequestURI());
                if(token.isEmpty() && browser && (resume || release)) {
                    String refresh=web.refreshCookie(request);
                    if(refresh!=null)token=tokens.renewable(tokenService.sha256Hex(refresh),"web")
                            .filter(row->row.tokenHash().equals(tokenHash));
                }
                if(token.isPresent() && browser) {
                    String session=ProtocolHeaders.read(request,"Session");
                    if((!resume || session!=null) && !token.get().sessionId().equals(session)) {
                        writeUnauthorized(response);
                        return;
                    }
                    if(!Set.of("GET","HEAD").contains(request.getMethod())
                            && !web.csrf(plainToken).equals(ProtocolHeaders.read(request,"CSRF"))) {
                        writeJson(response,403,"csrf_failed","安全校验失效，请刷新后重试");
                        return;
                    }
                }
                if(token.isPresent() && !browser && (resume || release)) {
                    writeUnauthorized(response);
                    return;
                }
                user = token.isPresent() ? users.findById(token.get().userId()) : Optional.empty();
                if(token.isPresent() && user.isPresent() && !user.get().disabled()) {
                    // Modern clients signal trusted, coalesced foreground input explicitly. A background
                    // POST (such as a status query) is not proof of use. Preserve legacy write receipts.
                    boolean explicit="POST".equals(request.getMethod()) && "/api/v1/auth/activity".equals(request.getRequestURI());
                    boolean legacy=token.get().refreshHash()==null && !Set.of("GET","HEAD","OPTIONS").contains(request.getMethod());
                    if (explicit || legacy) {
                        var touched=tokens.touch(tokenHash);
                        if(touched!=null)ProtocolHeaders.write(response::setHeader,"Activity-At",touched.toString());
                    }
                } else {
                    tokens.recordRejection(tokenHash,browser);
                }
            } catch (RuntimeException ex) {
                writeJson(response, HttpServletResponse.SC_INTERNAL_SERVER_ERROR, "internal_error", "服务端内部错误");
                return;
            }
            if (token.isPresent() && user.isPresent() && !user.get().disabled()) {
                request.setAttribute(ATTR_USER, user.get());
                request.setAttribute(ATTR_DEVICE,token.get());
                request.setAttribute(ATTR_TOKEN_HASH, tokenHash);
                chain.doFilter(request, response);
                return;
            }
        }
        writeUnauthorized(response);
    }

    /** 解析 Authorization 头：仅接受 Bearer 方案（大小写不敏感）；缺失/格式不符返回 null。 */
    private String extractBearerToken(HttpServletRequest request) {
        String authorization = request.getHeader("Authorization");
        if (authorization == null || !authorization.regionMatches(true, 0, "Bearer ", 0, 7)) {
            return null;
        }
        String token = authorization.substring(7).trim();
        return token.isEmpty() ? null : token;
    }

    /**
     * 过滤器先于 DispatcherServlet，@RestControllerAdvice 不覆盖过滤器 → 直接写 401（裁定 A）。
     * 响应体仍为契约约定的 {code,message}，code=unauthorized。
     */
    private void writeUnauthorized(HttpServletResponse response) throws IOException {
        writeJson(response, HttpServletResponse.SC_UNAUTHORIZED, "unauthorized", "请重新登录");
    }

    /** 过滤器面统一响应形状：{code,message}（401 认证失败 / 500 元数据库故障——裁定 C①）。 */
    private void writeJson(HttpServletResponse response, int status, String code, String message) throws IOException {
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.getWriter().write(objectMapper.writeValueAsString(
                new GlobalExceptionHandler.ApiError(code, message)));
    }
}
