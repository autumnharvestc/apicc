package com.autumnharvestc.server.auth;

/** Published synchronously while the directory transaction is revoking access. */
public record DirectoryDeparture(Long userId) {}
