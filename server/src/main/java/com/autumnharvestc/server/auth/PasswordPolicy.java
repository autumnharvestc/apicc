package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import org.springframework.http.HttpStatus;
import java.nio.charset.StandardCharsets;

/** Bcrypt's upper bound is encoded bytes; passwords are neither trimmed nor truncated. */
public final class PasswordPolicy {
    private PasswordPolicy() {}
    public static void requireValid(String value, String field) {
        if (value == null || value.isBlank() || value.length() < 8 || value.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", field + " 至少 8 个字符，UTF-8 编码不得超过 72 字节");
        }
    }
}
