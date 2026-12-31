package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.access.AccessMutationService;
import com.autumnharvestc.server.access.AccessRepo;
import com.autumnharvestc.server.collaboration.policy.CollaborationPolicyRepo;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.*;
import jakarta.validation.constraints.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.*;

@Service
class EnterpriseAccounts {
    private final EnterpriseIdentity config;
    private final UserRepo users;
    private final TokenRepo tokens;
    private final AuthService auth;
    private final ApplicationEventPublisher events;
    private final JdbcTemplate db;
    private final AccessMutationService access;
    private final CollaborationPolicyRepo collaboration;
    private final AccessRepo locks;

    EnterpriseAccounts(EnterpriseIdentity config,UserRepo users,TokenRepo tokens,AuthService auth,
                       ApplicationEventPublisher events,JdbcTemplate db,AccessMutationService access,
                       CollaborationPolicyRepo collaboration,AccessRepo locks) {
        this.config=config; this.users=users; this.tokens=tokens; this.auth=auth; this.events=events;
        this.db=db; this.access=access; this.collaboration=collaboration; this.locks=locks;
    }

    record Subject(String id,String name,Set<String> groups) {}
    record Link(Long userId,long version,boolean departed,boolean manualHold) {}
    record Sync(@NotBlank String issuer,@NotBlank @Size(max=255) String subject,@Positive long version,
                @NotNull Boolean active,@NotNull @Size(max=1000) Set<@NotBlank @Size(max=256) String> groups,
                @Size(max=32) String displayName) {}

    private void lock() {
        // Follow the shared access lock order before taking account and membership locks.
        collaboration.lockGate();
        locks.lockGate();
    }
    private Optional<Link> find(String issuer,String subject) {
        return db.query("SELECT user_id,source_version,departed,manual_hold FROM external_identity WHERE issuer=? AND subject=? FOR UPDATE",
                (rs,i)->new Link(rs.getLong(1),rs.getLong(2),rs.getBoolean(3),rs.getBoolean(4)),
                issuer,subject).stream().findFirst();
    }
    private static ApiException invalid() {return new ApiException(HttpStatus.FORBIDDEN,"identity_denied","此企业身份不可用");}
    private static ApiException conflict() {return new ApiException(HttpStatus.CONFLICT,"identity_conflict","请联系管理员核对身份绑定");}

    @Transactional
    public LoginResponse login(String issuer,Subject identity,String device,String linkTokenHash) {
        return login(issuer,identity,device,linkTokenHash,null);
    }

    @Transactional
    public LoginResponse login(String issuer,Subject identity,String device,String linkTokenHash,Boolean remember) {
        lock();
        var settings=config.byIssuer(issuer).orElseThrow(EnterpriseAccounts::invalid);
        var bound=find(issuer,identity.id()).orElse(null);
        Long requested=linkTokenHash==null?null:tokens.findBrowser(linkTokenHash).orElseThrow(EnterpriseAccounts::invalid).userId();
        if(bound!=null && (bound.departed() || bound.manualHold()))throw invalid();
        if(bound!=null && requested!=null && !requested.equals(bound.userId()))throw conflict();
        UserAccount user;
        if(bound!=null || requested!=null) {
            user=users.lockById(bound==null?requested:bound.userId()).filter(u->!u.disabled()).orElseThrow(EnterpriseAccounts::invalid);
            // An approved successor can already have a stable binding. Never create a new
            // binding for a privileged account or elevate one from identity-provider claims.
            if(user.role()!=PlatformRole.USER && (bound==null || requested!=null)) throw invalid();
        } else {
            if(!settings.provision()) throw conflict();
            // No search by mail, name or display alias. Local password is never returned.
            String username="id-"+UUID.randomUUID().toString().replace("-","").substring(0,24);
            String display=identity.name();
            if(display==null || display.isBlank() || display.length()>32)display=username;
            user=users.insert(new UserAccount(null,username,new BCryptPasswordEncoder().encode(UUID.randomUUID().toString()),
                    display,PlatformRole.USER,false,Instant.now()));
        }
        if(bound==null) {
            if(Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM external_identity WHERE user_id=?)",Boolean.class,user.id())))
                throw conflict();
            db.update("INSERT INTO external_identity(issuer,subject,user_id) VALUES(?,?,?)",issuer,identity.id(),user.id());
            events.publishEvent(new IdentityAudit(user.id(),user.id(),"identity-linked","oidc","success"));
        }
        if(bound==null || bound.version()==0)access.directoryMemberships(user,user.id(),settings.desired(identity.groups()));
        var result=auth.issue(user,device,"oidc",remember);
        events.publishEvent(new IdentityAudit(user.id(),user.id(),"login","oidc","success"));
        return result;
    }

    @Transactional
    public void sync(UserAccount caller,Sync request) {
        lock();
        var settings=config.byIssuer(request.issuer()).orElseThrow(EnterpriseAccounts::invalid);
        requireAdmin(caller);
        var link=find(request.issuer(),request.subject()).orElseThrow(EnterpriseAccounts::invalid);
        if(link.version()>=request.version())throw conflict();
        var user=users.lockById(link.userId()).filter(u->u.role()==PlatformRole.USER).orElseThrow(EnterpriseAccounts::invalid);
        if(request.active() && user.disabled() && !link.departed())throw invalid();
        // A local suspension and a directory departure are independent restrictions. Preserve an
        // existing hold across duplicate inactive events. Re-entry removes only the directory hold.
        boolean manualHold=link.departed()?link.manualHold():user.disabled();
        if(!request.active() && (!link.departed() || !user.disabled())) {
            access.depart(caller,user.id(),users.stateRevision(user.id()));
        }
        db.update("UPDATE external_identity SET source_version=?,departed=?,manual_hold=? WHERE user_id=?",
                request.version(),!request.active(),!request.active() && manualHold,user.id());
        if(request.active() && user.disabled() && link.departed() && !manualHold) {
            access.setAccountState(caller,user.id(),false,users.stateRevision(user.id()));
        }
        if(request.displayName()!=null && !request.displayName().isBlank())
            db.update("UPDATE users SET display_name=? WHERE id=?",request.displayName(),user.id());
        access.directoryMemberships(caller,user.id(),request.active()?settings.desired(request.groups()):Map.of());
        if(!request.active()) {
            tokens.revokeAllByUser(user.id(), com.autumnharvestc.server.store.TokenRepo.Revocation.IDENTITY_CHANGED);
            if(!link.departed()) events.publishEvent(new DirectoryDeparture(user.id()));
        }
        events.publishEvent(new IdentityAudit(caller.id(),user.id(),request.active()?"directory-sync":"directory-departure","directory","success"));
    }

    void directoryLock(UserAccount caller) {
        lock();
        requireAdmin(caller);
    }

    /** SCIM externalId is the immutable OIDC subject. Never match an account by username or mail. */
    void directoryUser(UserAccount caller,String issuer,String subject,boolean active,Set<String> groups,String display) {
        var bound=find(issuer,subject).orElse(null);
        if(bound==null) {
            String username="id-"+UUID.randomUUID().toString().replace("-","").substring(0,24);
            var user=users.insert(new UserAccount(null,username,new BCryptPasswordEncoder().encode(UUID.randomUUID().toString()),
                    display,PlatformRole.USER,false,Instant.now()));
            db.update("INSERT INTO external_identity(issuer,subject,user_id) VALUES(?,?,?)",issuer,subject,user.id());
        }
        sync(caller,new Sync(issuer,subject,bound==null?1:Math.incrementExact(bound.version()),active,groups,display));
    }

    record Binding(String status,String provider,String label) {}

    Binding binding(UserAccount user) {
        return db.query("SELECT issuer,source_version,departed,manual_hold FROM external_identity WHERE user_id=?",(rs,n)->{
            String issuer=rs.getString(1);
            var source=config.choices().stream().filter(choice->config.source(choice.id())
                    .map(entry->entry.issuer().toString().equals(issuer)).orElse(false)).findFirst().orElse(null);
            String status=user.role()!=PlatformRole.USER ? "privileged" : config.requireOidc() ? "required"
                    : rs.getLong(2)>0 || rs.getBoolean(3) || rs.getBoolean(4) ? "directory"
                    : source==null ? "unavailable" : "allowed";
            return new Binding(status,source==null?"":source.id(),source==null?"":source.label());
        },user.id()).stream().findFirst().orElse(new Binding("none","",""));
    }

    @Transactional
    public void unlink(UserAccount caller,TokenRecord device,String provider,LoginRequest credentials) {
        lock();
        var current=users.lockById(caller.id()).filter(user->!user.disabled() && user.role()==PlatformRole.USER
                && user.username().equals(credentials.username())).orElseThrow(EnterpriseAccounts::invalid);
        var selected=binding(current);
        if (!"allowed".equals(selected.status()) || !provider.equals(selected.provider())
                || tokens.findBrowser(device.tokenHash()).filter(token->current.id().equals(token.userId())).isEmpty()) throw invalid();
        // This is the same password, account policy and MFA check used by a fresh local sign-in.
        auth.confirm(credentials);
        String issuer=config.source(provider).orElseThrow(EnterpriseAccounts::invalid).issuer().toString();
        if (db.update("""
                DELETE FROM external_identity WHERE user_id=? AND issuer=?
                AND source_version=0 AND departed=false AND manual_hold=false
                """,current.id(),issuer)!=1) throw conflict();
        access.directoryMemberships(current,current.id(),Map.of());
        db.update("UPDATE users SET state_revision=state_revision+1 WHERE id=?",current.id());
        tokens.revokeAllByUser(current.id(),TokenRepo.Revocation.IDENTITY_CHANGED);
        events.publishEvent(new IdentityAudit(current.id(),current.id(),"identity-unlinked","oidc","success"));
    }

    Optional<EnterpriseIdentity> sourceOf(long user) {
        return db.query("SELECT issuer FROM external_identity WHERE user_id=? AND departed=false AND manual_hold=false",
                (rs,i)->rs.getString(1),user).stream().findFirst().flatMap(config::byIssuer);
    }

    void requireAdmin(UserAccount caller) {
        if(caller.role()!=PlatformRole.SUPERADMIN || users.findById(caller.id())
                .filter(u->!u.disabled() && u.role()==PlatformRole.SUPERADMIN).isEmpty())throw invalid();
    }
}
