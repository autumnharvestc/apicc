package com.autumnharvestc.server.store;

import java.time.Instant;

/**
 * tokens 表行映像（规格 m3 §2 D4；2026-09-09 BIGINT 化：userId 为 Long）。
 * tokenHash 为 SHA-256 hex——服务端不存明文 token，明文只在签发响应中出现一次。
 */
public record TokenRecord(
        String tokenHash,
        Long userId,
        Instant expiresAt,
        boolean revoked,
        Instant createdAt,
        String sessionId,
        String device,
        String method,
        Instant lastUsedAt,
        String refreshHash,
        boolean remember,
        Instant accessExpiresAt,
        Integer accessMinutes,
        Integer idleMinutes) {
    public TokenRecord(String hash,Long userId,Instant expiresAt,boolean revoked,Instant createdAt,
                       String sessionId,String device,String method) {
        this(hash,userId,expiresAt,revoked,createdAt,sessionId,device,method,createdAt,null,false,null,null,null);
    }
    @Override public String toString(){return "TokenRecord[redacted]";}
    public TokenRecord(String hash, Long userId, Instant expiresAt, boolean revoked, Instant createdAt) {
        this(hash, userId, expiresAt, revoked, createdAt, java.util.UUID.randomUUID().toString(), "desktop", "password");
    }
}
