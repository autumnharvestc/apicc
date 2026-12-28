package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.*;
import com.autumnharvestc.server.store.*;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.*;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1")
class LocalIdentityController {
    private final LocalFactors factors;
    private final AuthService auth;
    private final AuthAttempts attempts;
    LocalIdentityController(LocalFactors factors,AuthService auth,AuthAttempts attempts) {
        this.factors=factors;this.auth=auth;this.attempts=attempts;
    }
    record Address(@NotBlank @Email @Size(max=254)String email) {}
    record Recovery(@NotBlank @Size(max=32)String username) {}
    record Attempt(@NotBlank @Pattern(regexp="[a-f0-9]{64}")String attemptId) {}
    record Code(@NotBlank @Pattern(regexp="[a-f0-9]{64}")String attemptId,
                @NotBlank @Pattern(regexp="[0-9]{6}")String code) {}

    @PostMapping("/admin/users/{id}/activation/email")
    @Transactional
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void offer(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount caller,@PathVariable String id,
                      @RequestBody @Valid Address input) {
        long user=EntityIds.parse(id);
        factors.sendActivation(user,input.email(),auth.offer(caller,user).code());
    }
    @PostMapping("/auth/forgot")
    @ResponseStatus(HttpStatus.ACCEPTED)
    void recover(@RequestBody @Valid Recovery input,HttpServletRequest req) {
        attempts.consume(req.getRemoteAddr(),"mail:"+input.username());
        factors.request(input.username());
    }
    private void revalidate(UserAccount user,TokenRecord device,LoginRequest input,HttpServletRequest req) {
        if(!device.method().equals("password") || !user.username().equals(input.username()))throw denied();
        try {
            attempts.attempt(req.getRemoteAddr(),input.username(),()->auth.confirm(input));
        } catch(ApiException e) {
            if("invalid_credentials".equals(e.getCode()))throw denied();
            throw e;
        }
    }
    private ApiException denied(){return new ApiException(HttpStatus.FORBIDDEN,"factor_denied","请使用本地账号重新验证");}

    @PostMapping("/auth/mfa/start")
    @Transactional
    public LocalFactors.Enrollment start(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount user,
                @RequestAttribute(AuthFilter.ATTR_DEVICE)TokenRecord device,@RequestBody @Valid LoginRequest input,HttpServletRequest req) {
        revalidate(user,device,input,req);
        return factors.enroll(user.id(),device.sessionId());
    }

    @PostMapping("/auth/mfa/confirm")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void finish(@RequestAttribute(AuthFilter.ATTR_DEVICE)TokenRecord device,@RequestBody @Valid Code input,HttpServletRequest req) {
        attempts.attempt(req.getRemoteAddr(),"mfa:"+device.userId(),()->{
            factors.finish(device.userId(),device.sessionId(),input.attemptId(),input.code());
            return null;
        });
    }

    @GetMapping("/auth/mfa/pending")
    ResponseEntity<Map<String,String>> pending(@RequestAttribute(AuthFilter.ATTR_DEVICE)TokenRecord device) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(Map.of("attemptId",factors.pendingId(device.userId(),device.sessionId())));
    }

    @PostMapping("/auth/mfa/cancel")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void cancel(@RequestAttribute(AuthFilter.ATTR_DEVICE)TokenRecord device,@RequestBody @Valid Attempt input) {
        factors.cancel(device.userId(),device.sessionId(),input.attemptId());
    }

    @PostMapping("/admin/users/{id}/mfa/recover")
    @Transactional
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void reset(@RequestAttribute(AuthFilter.ATTR_USER)UserAccount caller,@RequestAttribute(AuthFilter.ATTR_DEVICE)TokenRecord device,
                      @PathVariable String id,@RequestBody @Valid LoginRequest input,HttpServletRequest req) {
        if(caller.role()!=PlatformRole.SUPERADMIN)throw denied();
        revalidate(caller,device,input,req);
        factors.issueRecovery(caller.id(),EntityIds.parse(id),true);
    }
}
