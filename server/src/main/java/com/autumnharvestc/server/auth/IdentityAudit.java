package com.autumnharvestc.server.auth;

/** Fixed labels and internal IDs only. Never publish usernames, credentials or provider responses. */
public record IdentityAudit(Long actorId, Long userId, String action, String method, String outcome) {}
