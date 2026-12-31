package com.autumnharvestc.server.auth;

import java.time.Instant;

/**
 * 登录响应（规格 m3 §3.1）：{ token, expiresAt, user, deviceTag }。
 * expiresAt 序列化为 ISO-8601 UTC（裁定 B：Jackson write-dates-as-timestamps=false，Instant → "…Z"）。
 */
@com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
public record LoginResponse(String token, Instant expiresAt, UserView user, String deviceTag,
                            String refreshToken, String sessionId, Instant accessExpiresAt,
                            Instant serverTime, Integer idleMinutes, Instant lastUsedAt, Boolean remember) {
    public LoginResponse(String token,Instant expiresAt,UserView user,String tag) {
        this(token,expiresAt,user,tag,null,null,null,null,null,null,null);
    }
    @Override public String toString(){return "LoginResponse[redacted]";}
}
