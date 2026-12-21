package com.autumnharvestc.server.admin;

import com.autumnharvestc.server.access.*;
import com.autumnharvestc.server.auth.IdentityAudit;
import com.autumnharvestc.server.collaboration.policy.CollaborationPolicyRepo;
import com.autumnharvestc.server.core.*;
import com.autumnharvestc.server.store.*;
import jakarta.validation.constraints.*;
import java.time.OffsetDateTime;
import java.util.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Requests are immutable and bound to all relevant account and membership revisions.
 * No password, activation value or project content is ever collected here. */
@Service
@Transactional
public class AccountTransitionService {
    private final JdbcTemplate db;
    private final UserRepo users;
    private final TokenRepo tokens;
    private final MembershipRepo members;
    private final AccessMutationService mutations;
    private final AccessRepo access;
    private final AccountResponsibilities responsibilities;
    private final CollaborationPolicyRepo policy;
    private final ApplicationEventPublisher events;

    AccountTransitionService(JdbcTemplate db,UserRepo users,TokenRepo tokens,MembershipRepo members,
            AccessMutationService mutations,AccessRepo access,AccountResponsibilities responsibilities,
            CollaborationPolicyRepo policy,ApplicationEventPublisher events) {
        this.db=db;this.users=users;this.tokens=tokens;this.members=members;this.mutations=mutations;
        this.access=access;this.responsibilities=responsibilities;this.policy=policy;this.events=events;
    }

    public record Input(@NotBlank @Pattern(regexp="owner|platform|activation|mfa-reset|password-reset|workspace-role") String action,
                        @NotBlank String targetId,@NotNull @Positive Long expectedRevision,
                        String workspaceId,String role,String successorId,String approverId) {}
    public record Workspace(String id,String name,List<String> candidates) {}
    public record Preview(long revision,boolean departed,boolean approvalRequired,List<Workspace> workspaces,
                   List<AccountResponsibilities.Item> items,List<AccountResponsibilities.Item> pending) {}
    public record Notice(String id,String action,String actor,String target,String successor,
                         String approver,String workspaceId,String role,String state,String expiresAt,boolean canDecide) {}

    private static ApiException denied() {
        return new ApiException(HttpStatus.FORBIDDEN,"transition_denied","当前账号不能发起或批准此操作");
    }
    private static ApiException stale() {
        return new ApiException(HttpStatus.CONFLICT,"transition_stale","审批已失效或对象已变化，请刷新后重新申请");
    }
    private UserAccount active(long id) {
        return users.lockById(id).filter(account->!account.disabled()).orElseThrow(AccountTransitionService::denied);
    }
    private void admin(long id) {
        if(active(id).role()!=PlatformRole.SUPERADMIN)throw denied();
    }
    private void lock() { policy.lockGate();access.lockGate(); }

    private boolean dualControl(long actor) {
        // Temporarily disabling a peer must never bypass the second signature.
        return db.queryForObject("SELECT COUNT(*) FROM users WHERE role='SUPERADMIN' AND id<>?",Long.class,actor)>0;
    }
    private void audit(long actor,long target,String action,String outcome) {
        events.publishEvent(new IdentityAudit(actor,target,action,"governance",outcome));
    }

    public Preview preview(UserAccount actor,long target) {
        admin(actor.id());
        users.findById(target).orElseThrow(AccountTransitionService::denied);
        var workspaces=db.query("SELECT id,name FROM workspaces ORDER BY name,id",(r,n)->{
            long ws=r.getLong(1);
            return new Workspace(""+ws,r.getString(2),db.queryForList("""
                SELECT CAST(m.user_id AS VARCHAR) FROM memberships m JOIN users u ON m.user_id=u.id
                WHERE m.workspace_id=? AND m.directory_projects IS NULL AND u.disabled=FALSE AND m.role<>'OWNER'
                    AND EXISTS(SELECT 1 FROM memberships WHERE user_id=? AND workspace_id=? AND role='OWNER')
                ORDER BY m.user_id
                """,String.class,ws,target,ws));
        });
        return new Preview(users.stateRevision(target),users.departed(target),dualControl(actor.id()),
                workspaces,responsibilities.preview(target),responsibilities.pending(target));
    }

    public void depart(UserAccount actor,long target,long revision) {
        lock();admin(actor.id());
        if(users.findById(target).filter(user->user.role()==PlatformRole.USER).isEmpty())throw denied();
        mutations.depart(actor,target,revision);
        audit(actor.id(),target,"account-departure","success");
    }

    public String request(UserAccount actor,Input input) {
        lock();admin(actor.id());
        long target=EntityIds.parse(input.targetId());
        var subject=users.lockById(target).orElseThrow(AccountTransitionService::denied);
        if(users.stateRevision(target)!=input.expectedRevision())throw stale();
        long reviewer, successor=0, ws=0;
        String role="";
        switch(input.action()) {
            case "platform" -> {
                if(target!=actor.id())throw denied();
                successor=EntityIds.parse(input.successorId());
                if(active(successor).role()!=PlatformRole.USER)throw denied();
                reviewer=successor;
            }
            case "owner" -> {
                ws=EntityIds.parse(input.workspaceId());
                successor=EntityIds.parse(input.successorId());
                active(successor);
                if(target==successor || members.findRole(ws,target).orElse(null)!=Role.OWNER
                        || members.findRole(ws,successor).isEmpty() || members.managed(successor).containsKey(ws))throw denied();
                reviewer=subject.disabled() || target==actor.id()?successor:target;
            }
            default -> {
                if(subject.disabled())throw denied();
                reviewer=EntityIds.parse(input.approverId());
                admin(reviewer);
                if(input.action().equals("mfa-reset") && (subject.role()!=PlatformRole.USER || actor.id()==target || reviewer==target))throw denied();
                if(input.action().equals("workspace-role")) {
                    ws=EntityIds.parse(input.workspaceId());
                    role=input.role();
                    if(role==null || !Set.of("VIEWER","EDITOR","ADMIN").contains(role)
                            || members.findRole(ws,target).orElse(null)==Role.OWNER
                            || db.queryForObject("SELECT COUNT(*) FROM workspaces WHERE id=?",Long.class,ws)!=1)throw denied();
                }
            }
        }
        if(reviewer==actor.id())throw denied();
        var operation=new SensitiveOperation(actor.id(),target,input.action(),ws,role,ws==0?0:access.memberRevision(ws,target));
        long id=insert(operation,reviewer,successor,"pending");
        audit(actor.id(),target,input.action(),"requested");
        return ""+id;
    }

    private long insert(SensitiveOperation op,long reviewer,long successor,String state) {
        Object[] fields={op.action(),op.actor(),op.target(),reviewer,successor,op.workspace(),op.role(),
                users.stateRevision(op.actor()),users.stateRevision(op.target()),users.stateRevision(reviewer),
                successor==0?0:users.stateRevision(successor),op.revision(),
                successor==0 || op.workspace()==0?0:access.memberRevision(op.workspace(),successor),state};
        var key=new GeneratedKeyHolder();
        db.update(connection->{
            var statement=connection.prepareStatement("""
                    INSERT INTO governance_requests(action,actor_id,target_id,approver_id,successor_id,workspace_id,requested_role,
                      actor_revision,target_revision,approver_revision,successor_revision,member_revision,incoming_revision,state,expires_at)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,DATEADD('MINUTE',30,CURRENT_TIMESTAMP))
                    """,new String[]{"id"});
            for(int index=0;index<fields.length;index++)statement.setObject(index+1,fields[index]);
            return statement;
        },key);
        return Objects.requireNonNull(key.getKey()).longValue();
    }

    public List<Notice> inbox(UserAccount caller) {
        long user=caller.id();
        return db.query("""
                SELECT g.*,a.username AS sender,t.username AS recipient,r.username AS reviewer,s.username AS successor,
                       CASE WHEN g.state IN ('pending','approved') AND g.expires_at<=CURRENT_TIMESTAMP
                            THEN 'expired' ELSE g.state END display_state
                  FROM governance_requests g
                  JOIN users a ON g.actor_id=a.id JOIN users t ON g.target_id=t.id
                  JOIN users r ON g.approver_id=r.id LEFT JOIN users s ON g.successor_id=s.id
                  WHERE ? IN (g.actor_id,g.target_id,g.successor_id,g.approver_id) ORDER BY g.id DESC LIMIT 100
                """,(r,i)->new Notice(r.getString("id"),r.getString("action"),r.getString("sender"),r.getString("recipient"),
                        r.getString("successor"),r.getString("reviewer"),r.getString("workspace_id"),r.getString("requested_role"),
                        r.getString("display_state"),r.getObject("expires_at",OffsetDateTime.class).toInstant().toString(),
                        r.getLong("approver_id")==user && "pending".equals(r.getString("display_state"))),user);
    }

    public void decide(UserAccount caller,long id,boolean approve) {
        lock();
        var row=db.queryForList("SELECT * FROM governance_requests WHERE id=? AND state='pending' AND expires_at>CURRENT_TIMESTAMP FOR UPDATE",id)
                .stream().findFirst().orElseThrow(AccountTransitionService::stale);
        long actor=(Long)row.get("actor_id"),target=(Long)row.get("target_id"),reviewer=(Long)row.get("approver_id");
        long successor=(Long)row.get("successor_id"),ws=(Long)row.get("workspace_id");
        String action=(String)row.get("action");
        if(caller.id()!=reviewer || reviewer==actor)throw denied();
        active(reviewer);
        String state="rejected";
        if(approve) {
            admin(actor);
            check(actor,row,"actor");check(target,row,"target");check(reviewer,row,"approver");
            if(successor!=0) {
                active(successor);
                check(successor,row,"successor");
            }
            if(ws!=0 && access.memberRevision(ws,target)!=(Long)row.get("member_revision"))throw stale();
            state="applied";
            switch(action) {
                case "owner" -> mutations.succeedOwner(active(actor),ws,target,successor,
                        (Long)row.get("member_revision"),(Long)row.get("incoming_revision"));
                case "platform" -> {
                    if(actor!=target || reviewer!=successor)throw denied();
                    changeAdministrator(successor,"USER","SUPERADMIN");
                    changeAdministrator(actor,"SUPERADMIN","USER");
                }
                default -> { admin(reviewer); state="approved"; }
            }
        }
        db.update("UPDATE governance_requests SET state=? WHERE id=?",state,id);
        audit(reviewer,target,action,state);
    }

    private void check(long id,Map<String,Object> row,String subject) {
        if(users.stateRevision(id)!=(Long)row.get(subject+"_revision"))throw stale();
    }

    private void changeAdministrator(long id,String from,String to) {
        if(db.update("""
                UPDATE users SET role=?,state_revision=state_revision+1,activation_hash=NULL,activation_expires_at=NULL,activation_email=NULL,recovery_hash=NULL,recovery_factor=FALSE
                WHERE id=? AND role=? AND disabled=FALSE AND temporary_until IS NULL AND pending_bootstrap=FALSE
                """,to,id,from)!=1)throw stale();
        tokens.revokeAllByUser(id);
    }

    /** Executed in the caller's transaction, including legacy administrative endpoints. */
    @EventListener
    public void authorize(SensitiveOperation op) {
        admin(op.actor());
        if(!dualControl(op.actor())) {
            if(op.action().equals("mfa-reset"))throw new ApiException(HttpStatus.CONFLICT,"approval_required","恢复多因素需要另一名平台管理员批准");
            insert(op,op.actor(),0,"applied");
            audit(op.actor(),op.target(),op.action(),"single-admin");
            return;
        }
        var ids=db.queryForList("""
                SELECT g.id FROM governance_requests g JOIN users r ON g.approver_id=r.id
                WHERE g.actor_id=? AND g.target_id=? AND g.action=? AND g.workspace_id=? AND g.requested_role=?
                  AND g.actor_revision=? AND g.target_revision=? AND g.member_revision=?
                  AND g.approver_id<>g.actor_id AND g.approver_revision=r.state_revision AND r.role='SUPERADMIN' AND r.disabled=FALSE
                  AND g.state='approved' AND g.expires_at>CURRENT_TIMESTAMP ORDER BY g.id
                """,Long.class,op.actor(),op.target(),op.action(),op.workspace(),op.role(),
                users.stateRevision(op.actor()),users.stateRevision(op.target()),op.revision());
        if(ids.isEmpty() || db.update("UPDATE governance_requests SET state='applied' WHERE id=? AND state='approved' AND expires_at>CURRENT_TIMESTAMP",ids.getFirst())!=1)
            throw new ApiException(HttpStatus.CONFLICT,"approval_required","请先申请同一操作的独立审批，获批后重新执行");
        audit(op.actor(),op.target(),op.action(),"applied");
    }
}
