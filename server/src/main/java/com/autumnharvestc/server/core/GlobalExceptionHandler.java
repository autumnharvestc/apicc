package com.autumnharvestc.server.core;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import jakarta.servlet.http.HttpServletRequest;

/**
 * 全局错误映射骨架（规格 m3 §3：错误统一 {code, message}）。
 * 各端点的语义化 code（如 username_taken/version_conflict）由服务层抛 ApiException 携带；
 * 此处仅兜底框架层异常，不向客户端泄露堆栈细节。
 */
@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    /** 错误响应体：{code, message}。 */
    public record ApiError(String code, String message) {
    }

    private final ConsoleLocator consoleLocator;

    public GlobalExceptionHandler(ConsoleLocator consoleLocator) {
        this.consoleLocator = consoleLocator;
    }

    public record EditDenial(String code, String message, String reason) {}

    @ExceptionHandler(ApiException.EditDenied.class)
    public ResponseEntity<EditDenial> handleEditDenial(ApiException.EditDenied ex) {
        return ResponseEntity.status(ex.getStatus()).body(new EditDenial(ex.getCode(), ex.getMessage(), ex.getReason()));
    }

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<ApiError> handleApiException(ApiException ex) {
        return ResponseEntity.status(ex.getStatus())
                .body(new ApiError(ex.getCode(), ex.getMessage()));
    }

    /** 乐观并发冲突 → 409 {code, message, currentVersion, currentHash}（规格 m3 §3.4 契约形状）。 */
    @ExceptionHandler(VersionConflictException.class)
    public ResponseEntity<ConflictError> handleVersionConflict(VersionConflictException ex) {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(new ConflictError(ex.getCode(), ex.getMessage(), ex.getCurrentVersion(), ex.getCurrentHash()));
    }

    /** 409 响应体：错误形状 + 服务端现状（currentHash 为 null 表示文件尚不存在）。 */
    public record ConflictError(String code, String message, long currentVersion, String currentHash) {
    }

    /** 查询/路径参数类型错（如 DELETE ?baseVersion=abc）→ 400 bad_request（否则落入 500 兜底）。 */
    @ExceptionHandler(org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ApiError> handleTypeMismatch(
            org.springframework.web.method.annotation.MethodArgumentTypeMismatchException ex) {
        return ResponseEntity.badRequest()
                .body(new ApiError("bad_request", "参数类型错误: " + ex.getName()));
    }

    /**
     * 无匹配路由 → 404 not_found（既有语义，/api 面保持不变——m4 裁定③）。
     * 非 /api 面且 console 缺失（目录不存在或无 index.html）→ 404 console_not_found + 引导文案（m4 裁定③）。
     * /api 判定须覆盖根路径 /api 本身（与解析器的 api||api/ 口径对称，审查顺修 1）。
     */
    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<ApiError> handleNoResource(NoResourceFoundException ex, HttpServletRequest request) {
        String uri = request.getRequestURI();
        if (!uri.equals("/api") && !uri.startsWith("/api/") && !consoleLocator.isAvailable()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(new ApiError("console_not_found", consoleLocator.notFoundMessage()));
        }
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(new ApiError("not_found", "资源不存在"));
    }

    /** 请求体缺失或 JSON 格式错 → 400 bad_request。 */
    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ApiError> handleUnreadable(HttpMessageNotReadableException ex) {
        return ResponseEntity.badRequest()
                .body(new ApiError("bad_request", "请求体缺失或格式错误"));
    }

    /** 必填查询参数缺失（如 DELETE acl ?userId=）→ 400 bad_request（否则落入 500 兜底）。 */
    @ExceptionHandler(MissingServletRequestParameterException.class)
    public ResponseEntity<ApiError> handleMissingParameter(MissingServletRequestParameterException ex) {
        return ResponseEntity.badRequest()
                .body(new ApiError("bad_request", "缺少必填查询参数: " + ex.getParameterName()));
    }

    /** @Valid @RequestBody 字段校验失败 → 400 validation_failed（message 取第一条字段错误，供客户端定位）。 */
    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ApiError> handleMethodArgumentNotValid(MethodArgumentNotValidException ex) {
        String message = ex.getBindingResult().getFieldErrors().stream()
                .findFirst()
                .map(error -> error.getField() + " " + error.getDefaultMessage())
                .orElse("请求载荷校验失败");
        return ResponseEntity.badRequest()
                .body(new ApiError("validation_failed", message));
    }

    /** 方法级参数校验失败（如 @PathVariable 上的约束）→ 400 validation_failed。 */
    @ExceptionHandler(HandlerMethodValidationException.class)
    public ResponseEntity<ApiError> handleHandlerMethodValidation(HandlerMethodValidationException ex) {
        return ResponseEntity.badRequest()
                .body(new ApiError("validation_failed", "请求参数校验失败"));
    }

    /** 兜底 → 500 internal_error。意外异常必须记堆栈（用户实测：登录 500 但日志无痕，无从排查）。 */
    @ExceptionHandler(Exception.class)
    public ResponseEntity<ApiError> handleUnexpected(Exception ex) {
        log.error("未处理异常：{}", ex.toString(), ex);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(new ApiError("internal_error", "服务端内部错误"));
    }
}
