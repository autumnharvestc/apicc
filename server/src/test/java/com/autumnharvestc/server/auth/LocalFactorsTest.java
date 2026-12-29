package com.autumnharvestc.server.auth;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.apache.commons.codec.binary.Base32;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.*;
import org.mockito.ArgumentCaptor;

import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:mfa;DB_CLOSE_DELAY=-1",
        "apicc.server.admin-password=synthetic-root","apicc.server.allow-registration=true",
        "apicc.identity.local-factor-key=synthetic-non-secret-only-for-test-deployments",
        "apicc.identity.mail-from=tests@example.invalid","spring.mail.host=127.0.0.1"})
@AutoConfigureMockMvc
class LocalFactorsTest {
    static final long STEP=60_000_000;
    @org.springframework.boot.test.context.TestConfiguration
    static class Time {
        @org.springframework.context.annotation.Bean
        Clock fixedClock(){return Clock.fixed(Instant.ofEpochSecond(STEP*30),ZoneOffset.UTC);}
    }
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    @MockitoBean JavaMailSender sender;
    static final String BASE="/api/v1/auth/";
    static final String PASSWORD="synthetic-password";
    Map<String,String> credentials(String name,String password){return Map.of("username",name,"password",password);}
    JsonNode send(String url,Object body,String auth,int expected) throws Exception {
        var builder=post(url).contentType("application/json").content(json.writeValueAsBytes(body));
        if(auth!=null)builder.header("Authorization",auth);
        var response=mvc.perform(builder).andExpect(status().is(expected)).andReturn().getResponse();
        return json.readTree(response.getContentAsByteArray());
    }
    String session(String name,String password) throws Exception {
        return "Bearer "+send(BASE+"login",credentials(name,password),null,200).get("token").asText();
    }
    String register(String name) throws Exception {
        return send(BASE+"register",Map.of("username",name,"password",PASSWORD,"displayName","Candidate"),null,201).get("id").asText();
    }
    String mailCode() {
        var captor=ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(sender,timeout(4000)).send(captor.capture());
        assertThat(captor.getValue().getSubject()).startsWith("ApiTern · ");
        String content=captor.getValue().getText();
        clearInvocations(sender);
        return content.split("\n")[1];
    }
    @Test void rejectedResetAndIndependentApprovalRequireVerifiedMailBeforeReplacingFactors() throws Exception {
        String name="recover-member",user=register(name);
        String administrator=session("admin","synthetic-root");
        String approver=register("approver");
        db.update("UPDATE users SET role='SUPERADMIN' WHERE id=?",Long.parseLong(approver));
        try {
            String peer=session("approver",PASSWORD);
            db.update("UPDATE users SET verified_email='verified@example.invalid' WHERE id=?",Long.parseLong(user));
            var old=credentials(name,PASSWORD);
            String signed=session(name,PASSWORD);
            var first=send(BASE+"mfa/start",old,signed,200);
            var key=first.get("secret").asText();
            send(BASE+"mfa/confirm",Map.of("attemptId",first.get("attemptId"),"code",LocalFactors.otp(new Base32().decode(key),STEP-1)),signed,204);
            var login=new HashMap<>(old);
            login.put("otp",LocalFactors.otp(new Base32().decode(key),STEP));
            String active="Bearer "+send(BASE+"login",login,null,200).get("token").asText();
            var request=Map.of("action","mfa-reset","targetId",user,"approverId",approver,"expectedRevision",
                    db.queryForObject("SELECT state_revision FROM users WHERE id=?",Long.class,Long.parseLong(user)));
            String api="/api/v1/governance/requests",url="/api/v1/admin/users/"+user+"/mfa/recover";
            for(boolean accept:List.of(false,true)){
                var approval=send(api,request,administrator,200).path("id").asText();
                send(api+"/"+approval+"/decision",Map.of("approve",accept),peer,204);
                send(url,credentials("admin","synthetic-root"),administrator,accept?204:409);
                mvc.perform(get("/api/v1/me").header("Authorization",active)).andExpect(status().isOk());
            }
            String code=mailCode();
            send(BASE+"activate",Map.of("code",code,"newPassword","rotated-password"),null,204);
            mvc.perform(get("/api/v1/me").header("Authorization",active)).andExpect(status().isUnauthorized());
            session(name,"rotated-password");
            assertThat(db.queryForObject("SELECT COUNT(*) FROM local_factors WHERE user_id=?",Long.class,Long.parseLong(user))).isZero();
            send(BASE+"activate",Map.of("code",code,"newPassword",PASSWORD),null,400);
        } finally { db.update("UPDATE users SET role='USER' WHERE id=?",Long.parseLong(approver)); }
    }
    @Test void oneUseDeliveryFailureExpiredAndGenericRecovery() throws Exception {
        String admin=session("admin","synthetic-root"), name="mail-member", target=register(name);
        String route="/api/v1/admin/users/"+target+"/activation/email";
        var address=Map.of("email","test@example.invalid");
        send(route,address,admin,204);
        String first=mailCode();
        send(route,address,admin,204);
        String second=mailCode();
        String password="changed-password";
        send(BASE+"activate",Map.of("code",first,"newPassword",password),null,400);
        send(BASE+"activate",Map.of("code",second,"newPassword",password),null,204);
        send(BASE+"activate",Map.of("code",second,"newPassword",password),null,400);
        String old=session(name,password);
        send(BASE+"forgot",Map.of("username","no-record"),null,202);
        send(BASE+"forgot",Map.of("username",name),null,202);
        String reset=mailCode();
        db.update("UPDATE users SET recovery_expires_at=CURRENT_TIMESTAMP WHERE id=?",Long.parseLong(target));
        send(BASE+"activate",Map.of("code",reset,"newPassword",PASSWORD),null,400);
        send(BASE+"forgot",Map.of("username",name),null,202);
        String next=mailCode();
        send(BASE+"activate",Map.of("code",next,"newPassword",PASSWORD),null,204);
        mvc.perform(get("/api/v1/me").header("Authorization",old)).andExpect(status().isUnauthorized());
        session(name,PASSWORD);
        doThrow(new MailSendException("not disclosed")).when(sender).send(any(SimpleMailMessage.class));
        send(route,address,admin,503);
        send(BASE+"activate",Map.of("code",mailCode(),"newPassword",password),null,400);
    }
    @Test void otpIsConfirmedOnlyOnceAndReplacementInvalidatesTheOldDevice() throws Exception {
        String name="factor-member", id=register(name);
        String current=session(name,PASSWORD);
        var old=credentials(name,PASSWORD);
        var enrollment=send(BASE+"mfa/start",old,current,200);
        String key=enrollment.get("secret").asText();
        String code=LocalFactors.otp(new Base32().decode(key),STEP);
        assertThat(LocalFactors.otp("12345678901234567890".getBytes(),1)).isEqualTo("287082");
        var original=enrollment.get("attemptId");
        send(BASE+"mfa/cancel",Map.of(),current,400);
        send(BASE+"mfa/cancel",Map.of("attemptId",original),current,204);
        send(BASE+"mfa/confirm",Map.of("attemptId",original,"code",code),current,400);
        session(name,PASSWORD);
        var next=send(BASE+"mfa/start",old,current,200);
        key=next.get("secret").asText();
        assertThat(next.get("attemptId")).isNotEqualTo(original);
        send(BASE+"mfa/cancel",Map.of("attemptId",original),current,204);
        var check=mvc.perform(get(BASE+"mfa/pending").header("Authorization",current))
                .andExpect(status().isOk()).andReturn().getResponse();
        var state=json.readTree(check.getContentAsByteArray());
        assertThat(state.get("attemptId")).isEqualTo(next.get("attemptId"));
        assertThat(state.has("secret")).isFalse();
        long step=STEP;
        code=LocalFactors.otp(new Base32().decode(key),step-1);
        send(BASE+"mfa/confirm",Map.of("attemptId",next.get("attemptId"),"code",code),current,204);
        mvc.perform(get("/api/v1/me").header("Authorization",current)).andExpect(status().isUnauthorized());
        assertThat(send(BASE+"login",old,null,403).path("code").asText()).isEqualTo("otp_required");
        var input=new HashMap<>(old);
        input.put("otp",code);
        send(BASE+"login",input,null,401);
        input.put("otp",LocalFactors.otp(new Base32().decode(key),step));
        String active="Bearer "+send(BASE+"login",input,null,200).get("token").asText();
        send(BASE+"login",input,null,401);
        input.put("otp",LocalFactors.otp(new Base32().decode(key),step+1));
        var update=send(BASE+"mfa/start",input,active,200);
        String replacement=update.get("secret").asText();
        send(BASE+"mfa/confirm",Map.of("attemptId",update.get("attemptId"),"code",LocalFactors.otp(new Base32().decode(replacement),step)),active,204);
        mvc.perform(get("/api/v1/me").header("Authorization",active)).andExpect(status().isUnauthorized());
        send(BASE+"login",input,null,401);
        String admin=session("admin","synthetic-root");
        send("/api/v1/admin/users/"+id+"/mfa/recover",credentials("admin","synthetic-root"),admin,409);
        input.put("otp",LocalFactors.otp(new Base32().decode(replacement),step+1));
        send(BASE+"login",input,null,200);
    }
}
