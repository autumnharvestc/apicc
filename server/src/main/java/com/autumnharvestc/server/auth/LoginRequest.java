package com.autumnharvestc.server.auth;

import jakarta.validation.constraints.NotBlank;

/** 登录载荷（规格 m3 §3.1）。校验失败 → 400 validation_failed；凭据不符 → 401 invalid_credentials。 */
public record LoginRequest(
        @NotBlank(message = "不能为空")
        String username,

        @NotBlank(message = "不能为空")
        String password, @jakarta.validation.constraints.Pattern(regexp="[0-9]{6}") String otp,
        Boolean remember) {
    public LoginRequest(String username,String password,String otp){this(username,password,otp,null);}
    public LoginRequest(String username,String password){this(username,password,null);}
    @Override public String toString(){return "LoginRequest[redacted]";}
}
