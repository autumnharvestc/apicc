package com.autumnharvestc.server.auth;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * 注册载荷（规格 m3 §3.1）：username 3-32 且 [a-zA-Z0-9_-]；password ≥8；
 * displayName 裁定 C：必填，trim 后 1-32 字符。校验失败经 GlobalExceptionHandler → 400 validation_failed。
 */
public record RegisterRequest(
        @NotBlank(message = "不能为空")
        @Size(min = 3, max = 32, message = "须为 3-32 个字符")
        @Pattern(regexp = "[a-zA-Z0-9_-]+", message = "仅允许字母、数字、下划线与连字符")
        String username,

        /** UTF-8 字节上限另由服务端 PasswordPolicy 在编码前校验，不截断密码。 */
        @NotBlank(message = "不能为空")
        @Size(min = 8, max = 72, message = "至少 8 个字符，UTF-8 编码不得超过 72 字节")
        String password,

        @NotBlank(message = "不能为空")
        @Size(max = 32, message = "trim 后须为 1-32 个字符")
        String displayName) {
}
