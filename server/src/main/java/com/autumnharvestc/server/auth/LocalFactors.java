package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.admin.SensitiveOperation;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.*;
import jakarta.annotation.PreDestroy;
import org.apache.commons.codec.binary.Base32;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.env.Environment;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.*;
import org.springframework.security.crypto.encrypt.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;

/** Local password factors only. An enrolled account must fail closed if a deployment key is unavailable. */
@Service
class LocalFactors {
    private final JdbcTemplate db;
    private final TokenRepo tokens;
    private final TokenService secrets;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;
    private final JavaMailSender mail;
    private final String from,key,emergency;
    private final EnterpriseIdentity identity;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    private Clock clock=Clock.systemUTC();
    private final SecureRandom random=new SecureRandom();
    private final ExecutorService delivery=new ThreadPoolExecutor(1,2,5,TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(64),Thread.ofPlatform().daemon(true).name("account-recovery-",1).factory());

    LocalFactors(JdbcTemplate db,TokenRepo tokens,TokenService secrets,ApplicationEventPublisher events,
                 TransactionTemplate tx,EnterpriseIdentity identity,ObjectProvider<JavaMailSender> mail,Environment env) {
        this.db=db;this.tokens=tokens;this.secrets=secrets;this.events=events;this.tx=tx;
        this.identity=identity;this.mail=mail.getIfAvailable();
        this.from=env.getProperty("apicc.identity.mail-from","");
        this.key=env.getProperty("apicc.identity.local-factor-key","");
        this.emergency=env.getProperty("apicc.identity.emergency-admin","");
        if(!key.isBlank() && key.length()<32)throw new IllegalStateException("多因素加密密钥长度不足");
        if(this.mail instanceof JavaMailSenderImpl smtp && !from.isBlank()) {
            var properties=smtp.getJavaMailProperties();
            String prefix="smtps".equals(smtp.getProtocol())?"mail.smtps.":"mail.smtp.";
            if(!"127.0.0.1".equals(smtp.getHost()) && "mail.smtp.".equals(prefix)
                    && !"true".equals(properties.getProperty(prefix+"ssl.enable"))) {
                properties.setProperty(prefix+"starttls.enable","true");
                properties.setProperty(prefix+"starttls.required","true");
            }
            properties.setProperty(prefix+"ssl.checkserveridentity","true");
            for(String timeout:List.of("timeout","connectiontimeout","writetimeout"))
                properties.putIfAbsent(prefix+timeout,"5000");
            properties.setProperty("mail.debug","false");
        }
    }
    @PreDestroy void stop(){delivery.shutdownNow();}
    boolean enabled(){return !identity.requireOidc() && !key.isBlank();}
    boolean mailAvailable(){return !identity.requireOidc() && mail!=null && !from.isBlank();}
    private static ApiException unavailable(){return new ApiException(HttpStatus.CONFLICT,"factor_unavailable","当前账号或认证策略不支持此操作");}
    private static ApiException invalid(){return new ApiException(HttpStatus.BAD_REQUEST,"invalid_activation","验证码无效或已过期");}
    private TextEncryptor cipher(long user) {
        if(!enabled())throw unavailable();
        return Encryptors.delux(key,String.format(Locale.ROOT,"%016x",user));
    }
    private void audit(Long actor,Long user,String action,String outcome) {
        events.publishEvent(new IdentityAudit(actor,user,action,"password",outcome));
    }
    boolean enrolled(long user) {
        return db.queryForObject("SELECT COUNT(*) FROM local_factors WHERE user_id=? AND secret IS NOT NULL",Integer.class,user)>0;
    }
    // RFC 6238, standard authenticator profile, 30-second steps, six digits.
    static String otp(byte[] secret,long step) {
        try {
            Mac mac=Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(secret,"HmacSHA1"));
            byte[] bytes=mac.doFinal(ByteBuffer.allocate(8).putLong(step).array());
            int offset=bytes[bytes.length-1]&15;
            int code=ByteBuffer.wrap(bytes,offset,4).getInt() & 0x7fffffff;
            return String.format(Locale.ROOT,"%06d",code%1_000_000);
        } catch(GeneralSecurityException unavailable) {throw unavailable();}
    }
    private long validStep(long user,String encrypted,String code,long previous) {
        if(code==null || !code.matches("[0-9]{6}"))return -1;
        var secret=new Base32().decode(cipher(user).decrypt(encrypted));
        long now=clock.instant().getEpochSecond()/30;
        for(long step=now+1;step>=now-1 && step>previous;step--) {
            if(MessageDigest.isEqual(otp(secret,step).getBytes(StandardCharsets.US_ASCII),
                    code.getBytes(StandardCharsets.US_ASCII)))return step;
        }
        return -1;
    }
    void verify(long user,String code) {
        var values=db.query("SELECT secret,last_step FROM local_factors WHERE user_id=? AND secret IS NOT NULL FOR UPDATE",
                (rs,n)->validStep(user,rs.getString(1),code,rs.getLong(2)),user);
        if(values.isEmpty())return;
        if(code==null)throw new ApiException(HttpStatus.FORBIDDEN,"otp_required","请输入验证器上的六位动态验证码");
        if(values.getFirst()<0 || db.update("UPDATE local_factors SET last_step=? WHERE user_id=? AND last_step<?",
                values.getFirst(),user,values.getFirst())!=1)
            throw new ApiException(HttpStatus.UNAUTHORIZED,"invalid_credentials","请核对密码或动态验证码");
    }
    private String attemptId(String encrypted) {
        return secrets.sha256Hex("enrollment:"+encrypted);
    }
    record Enrollment(String secret,String attemptId) {}
    Enrollment enroll(long user,String session) {
        if(!enabled())throw unavailable();
        byte[] bytes=new byte[20];
        random.nextBytes(bytes);
        String value=new Base32().encodeToString(bytes);
        String encrypted=cipher(user).encrypt(value);
        db.update("""
            MERGE INTO local_factors(user_id,pending,session_id,expires_at) KEY(user_id)
            VALUES(?,?,?,DATEADD(MINUTE,5,CURRENT_TIMESTAMP))
            """,user,encrypted,session);
        return new Enrollment(value,attemptId(encrypted));
    }
    @Transactional
    public void finish(long user,String session,String attempt,String code) {
        db.queryForObject("SELECT id FROM users WHERE id=? AND disabled=false FOR UPDATE",Long.class,user);
        var steps=db.query("""
                SELECT pending FROM local_factors WHERE user_id=? AND session_id=? AND expires_at>CURRENT_TIMESTAMP FOR UPDATE
                """,(rs,n)->attemptId(rs.getString(1)).equals(attempt) ? validStep(user,rs.getString(1),code,-1) : -1L,user,session);
        if(steps.isEmpty() || steps.getFirst()<0)throw invalid();
        db.update("UPDATE local_factors SET secret=pending,pending=NULL,last_step=?,session_id=NULL,expires_at=NULL WHERE user_id=?",
                steps.getFirst(),user);
        db.update("UPDATE users SET recovery_hash=NULL,recovery_factor=false,state_revision=state_revision+1 WHERE id=?",user);
        tokens.revokeAllByUser(user, com.autumnharvestc.server.store.TokenRepo.Revocation.IDENTITY_CHANGED);
        audit(user,user,"mfa-enroll","success");
    }
    private Optional<String> pending(long user,String session) {
        return db.queryForList("""
                SELECT pending FROM local_factors WHERE user_id=? AND session_id=?
                  AND pending IS NOT NULL AND expires_at>CURRENT_TIMESTAMP
                """,String.class,user,session).stream().findFirst();
    }
    String pendingId(long user,String session) {
        return pending(user,session).map(this::attemptId).orElse("");
    }
    void cancel(long user,String session,String attempt) {
        pending(user,session).filter(value->attemptId(value).equals(attempt)).ifPresent(value->
            db.update("""
                UPDATE local_factors SET pending=NULL,session_id=NULL,expires_at=NULL
                WHERE user_id=? AND session_id=? AND pending=?
                """,user,session,value));
    }
    void verifyAddress(long user) {
        db.update("UPDATE users SET verified_email=COALESCE(activation_email,verified_email) WHERE id=?",user);
    }
    void sendActivation(long user,String destination,String code) {
        if(!mailAvailable())throw unavailable();
        db.update("UPDATE users SET activation_email=? WHERE id=?",destination,user);
        deliver(destination,code,"激活账号 / Account activation",30);
    }
    private void deliver(String address,String code,String action,int minutes) {
        var message=new SimpleMailMessage();
        message.setFrom(from);
        message.setTo(address);
        message.setSubject("ApiTern · "+action);
        String link=identity.publicOrigin()==null?"":"\n"+identity.publicOrigin()+"/login#activate="+code;
        message.setText(action+"\n"+code+"\n"+minutes+" 分钟内有效，仅可使用一次。请勿转发。\nValid once for "+minutes+" minutes. Do not forward."+link);
        try {mail.send(message);}
        catch(RuntimeException ignored) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"mail_failed","邮件发送失败，请核对投递配置后重试");
        }
    }
    void request(String username) {
        if(!mailAvailable())return;
        try {delivery.execute(()->{
            try {
                tx.executeWithoutResult(status->{
                    var ids=db.queryForList("SELECT id FROM users WHERE username=? AND role='USER' AND disabled=false AND verified_email IS NOT NULL",
                            Long.class,username);
                    if(!ids.isEmpty())issueRecovery(null,ids.getFirst(),false);
                });
            } catch(RuntimeException ignored){audit(null,null,"recovery-mail","failed");}
        });} catch(RejectedExecutionException ignored){audit(null,null,"recovery-mail","busy");}
    }
    void issueRecovery(Long actor,long user,boolean factor) {
        if(!mailAvailable())throw unavailable();
        var addresses=db.queryForList("""
            SELECT verified_email FROM users WHERE id=? AND verified_email IS NOT NULL AND disabled=false
            AND role='USER' AND username<>? AND NOT EXISTS(SELECT 1 FROM external_identity WHERE user_id=?) FOR UPDATE
            """,String.class,user,emergency,user);
        if(addresses.isEmpty() || (factor && !enrolled(user)))throw unavailable();
        if(factor)events.publishEvent(new SensitiveOperation(actor,user,"mfa-reset",0L,"",0L));
        String code=secrets.issue();
        int updated=db.update("""
            UPDATE users SET recovery_hash=?,recovery_expires_at=DATEADD(MINUTE,15,CURRENT_TIMESTAMP),recovery_factor=?
            WHERE id=? AND (? OR NOT recovery_factor OR recovery_expires_at<=CURRENT_TIMESTAMP)
            """,secrets.sha256Hex(code),factor,user,factor);
        if(updated!=1)return;
        deliver(addresses.getFirst(),code,factor?"重置密码及验证器 / Password and MFA reset":"重置密码 / Password reset",15);
        audit(actor,user,factor?"mfa-recovery":"recovery-mail","success");
    }
    long redeem(String hash) {
        if(identity.requireOidc())throw invalid();
        var ids=db.queryForList("""
            SELECT id FROM users WHERE recovery_hash=? AND recovery_expires_at>CURRENT_TIMESTAMP AND disabled=false
            AND role='USER' AND NOT EXISTS(SELECT 1 FROM external_identity WHERE user_id=users.id) FOR UPDATE
            """,Long.class,hash);
        if(ids.isEmpty())throw invalid();
        long user=ids.getFirst();
        if(Boolean.TRUE.equals(db.queryForObject("SELECT recovery_factor FROM users WHERE id=?",Boolean.class,user))) {
            db.update("DELETE FROM local_factors WHERE user_id=?",user);
            db.update("UPDATE users SET state_revision=state_revision+1 WHERE id=?",user);
            audit(user,user,"mfa-reset","success");
        }
        return user;
    }
}
