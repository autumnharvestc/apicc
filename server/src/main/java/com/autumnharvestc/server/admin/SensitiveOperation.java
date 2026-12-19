package com.autumnharvestc.server.admin;

/** Synchronously checked within the transaction that applies the operation. No secrets in this request. */
public record SensitiveOperation(long actor,long target,String action,long workspace,String role,long revision) {}
