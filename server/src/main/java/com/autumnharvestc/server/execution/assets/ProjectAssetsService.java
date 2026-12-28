package com.autumnharvestc.server.execution.assets;

import com.autumnharvestc.server.core.*;
import com.autumnharvestc.server.store.*;
import com.autumnharvestc.server.workspace.WorkspaceGuard;
import com.autumnharvestc.server.execution.ExecutionDtos.*;
import org.springframework.stereotype.Service;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;
import java.nio.charset.StandardCharsets;

@Service
@Transactional
public class ProjectAssetsService {
    private final ProjectRevisions revisions;
    ProjectRevisions revisions() { return revisions; }
    private final JdbcTemplate jdbc;
    private final WorkspaceGuard guard;
    private final PermissionService permissions;
    private final ProjectRepo projects;
    private final FileVersionRepo files;
    private final com.autumnharvestc.server.execution.config.ExecutionConfigService configs;
    private final com.autumnharvestc.server.access.AssetMutationGuard mutations;
    private final org.springframework.transaction.support.TransactionTemplate transactions;
    public ProjectAssetsService(JdbcTemplate jdbc, WorkspaceGuard guard, PermissionService permissions, ProjectRepo projects, FileVersionRepo files,com.autumnharvestc.server.execution.config.ExecutionConfigService configs,com.autumnharvestc.server.access.AssetMutationGuard mutations,org.springframework.transaction.PlatformTransactionManager transactions) {
        this.revisions = new ProjectRevisions(jdbc);
        this.jdbc = jdbc; this.guard = guard; this.permissions = permissions; this.projects = projects; this.files = files;
        this.configs=configs;
        this.mutations=mutations;this.transactions=new org.springframework.transaction.support.TransactionTemplate(transactions);
    }
    public ProjectAssets get(UserAccount caller, String ws, String project) {
        return readLocked(authorized(caller, ws, project, false));
    }
    /** Trusted publication acquisition: current authorization and the original project lock are mandatory. */
    public ProjectAssets readPublicationSource(UserAccount caller,String ws,String project,String revision,String digest,long maxBytes) {
        var entity=authorized(caller,ws,project,false);
        var metadata=jdbc.queryForMap("SELECT asset_format, contract_project_id, asset_version FROM projects WHERE id = ?",entity.id());
        String actualRevision=String.valueOf(metadata.get("asset_version"));
        if(!actualRevision.equals(revision))throw error(HttpStatus.CONFLICT,"source_revision_conflict","来源版本已变化，请重新预览");
        String prefix=entity.id()+"/";
        var budget=new com.autumnharvestc.server.collaboration.artifacts.SourceByteBudget(maxBytes);
        var entries=jdbc.query("""
            SELECT path,version,content_hash,content FROM file_versions
            WHERE workspace_id=? AND path LIKE ? ORDER BY path
            """,(row,index)->{
                String path=row.getString("path");var input=row.getCharacterStream("content");
                if(input==null)throw error(HttpStatus.CONFLICT,"asset_content_missing","文件正文缺失: "+path);
                long before=budget.used();String content;
                try{content=budget.readText(input);}catch(java.io.IOException problem){throw new java.sql.SQLException("Cannot read fixed publication source",problem);}
                String hash=Hashes.sha256HexUtf8(content);
                if(!hash.equals(row.getString("content_hash")))throw error(HttpStatus.CONFLICT,"asset_hash_mismatch","文件摘要不匹配: "+path);
                return new AssetFile(path.substring(prefix.length()),content,String.valueOf(row.getLong("version")),hash,budget.used()-before);
            },entity.workspaceId(),prefix+"%");
        String manifest=manifestHash(entries);
        if(!manifest.equals(digest))throw error(HttpStatus.CONFLICT,"source_digest_mismatch","来源清单摘要已变化，请重新预览");
        return new ProjectAssets(String.valueOf(entity.workspaceId()),String.valueOf(entity.groupId()),String.valueOf(entity.id()),
            (String)metadata.get("asset_format"),(String)metadata.get("contract_project_id"),actualRevision,manifest,entries);
    }
    @Transactional(propagation=org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public ProjectAssets put(UserAccount caller, String ws, String project, AssetDelta delta) {
        // Both the fixed read and final commit own short transactions; no project lock survives the RPC.
        var fixed=transactions.execute(tx->prepareAtomic(caller,ws,project,delta));
        var classification=classifyAtomic(caller,fixed);
        return transactions.execute(tx->commitAtomic(caller,ws,project,delta,classification));
    }
    /** Trusted composition seam: caller owns a short transaction; all existing validation is shared. */
    public AtomicAssetWrite prepareAtomic(UserAccount caller,String ws,String project,AssetDelta delta) {
        var fixed=prepare(caller,ws,project,delta);
        var current=fixed.current();
        boolean initialProject=current.version().equals("0")&&current.format()==null&&current.contractProjectId()==null&&current.files().isEmpty();
        return new AtomicAssetWrite(fixed.entity().workspaceId(),fixed.entity().id(),mutations.wireFiles(current.files()),fixed.after(),fixed.paths(),initialProject?delta.contractProjectId():null);
    }
    public record AtomicAssetWrite(long workspace,long project,com.fasterxml.jackson.databind.JsonNode before,com.fasterxml.jackson.databind.JsonNode after,List<String> paths,String initialContractProjectId) {}
    @Transactional(propagation=org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public com.autumnharvestc.server.access.AssetMutationGuard.Classification classifyAtomic(UserAccount caller,AtomicAssetWrite fixed) {
        return mutations.classify(caller,fixed.workspace(),fixed.project(),fixed.before(),fixed.after(),fixed.paths(),fixed.initialContractProjectId());
    }
    /** Joins the owning short transaction; never performs classification or any RPC. */
    public ProjectAssets commitAtomic(UserAccount caller,String ws,String project,AssetDelta delta,com.autumnharvestc.server.access.AssetMutationGuard.Classification classification) {
        String source=delta.expectedVersion().equals("0") ? "import" : !delta.deletes().isEmpty() ? "delete"
                : delta.changes().size()>1 ? "batch" : "edit";
        return commitWithRevision(caller,ws,project,delta,classification,source,null);
    }
    public ProjectAssets commitWithRevision(UserAccount caller,String ws,String project,AssetDelta delta,
            com.autumnharvestc.server.access.AssetMutationGuard.Classification classification,String source,String sourceRef) {
        var current=prepare(caller,ws,project,delta);var entity=current.entity();long expected=version(delta.expectedVersion());
        mutations.requireCommit(caller,entity.workspaceId(),entity.id(),classification);
        revisions.observe(current.current());
        if ("restore".equals(source)) revisions.checkpoint(entity.id(),current.current().version(),"恢复前 · "+expected,null,true);
        for (var change : delta.changes()) files.applyProjectAssetFile(entity.workspaceId(), entity.id()+"/"+change.path(), change.content(), Hashes.sha256HexUtf8(change.content()), caller.id());
        for (String deleted : delta.deletes()) files.deleteProjectAssetFile(entity.workspaceId(), entity.id()+"/"+deleted);
        if (expected == Long.MAX_VALUE) throw error(HttpStatus.CONFLICT, "version_exhausted", "项目版本已达到上限");
        jdbc.update("UPDATE projects SET asset_format = ?, contract_project_id = ?, asset_version = asset_version + 1 WHERE id = ?",delta.format(),delta.contractProjectId(),entity.id());
        var after=readLocked(entity);
        revisions.append(after,caller,source,sourceRef);
        mutations.audit(caller,entity.id(),Long.parseLong(after.version()),classification,current.current().manifestHash(),after.manifestHash());
        return after;
    }
    @Transactional(propagation=org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public ProjectAssets restore(UserAccount caller,String ws,String project,String revision,String expected,String expectedGroupId,AssetDelta draft) {
        var delta=transactions.execute(status->{
            var entity=authorized(caller,ws,project,true);
            requireGroup(entity, expectedGroupId);
            if (draft != null) requireGroup(entity, draft.expectedGroupId());
            var now=readLocked(entity);
            if(!now.version().equals(expected)) throw error(HttpStatus.CONFLICT,"version_conflict","项目已变化，请重新比较");
            var then=revisions.read(entity.id(),revision);
            if (expectedGroupId == null && (draft == null || draft.expectedGroupId() == null)) requireGroup(entity, then.groupId());
            if(!Objects.equals(now.contractProjectId(),then.contractProjectId())) throw error(HttpStatus.CONFLICT,"contract_identity_conflict","项目身份已变化");
            if(draft!=null) {
                if(!Objects.equals(expected,draft.expectedVersion()) || !Objects.equals(now.contractProjectId(),draft.contractProjectId())
                   || !Objects.equals(now.format(),draft.format())) throw error(HttpStatus.CONFLICT,"revision_conflict","恢复对象或版本已变化");
                return new AssetDelta(now.format(),now.contractProjectId(),expected,draft.changes(),draft.deletes(),now.groupId());
            }
            Map<String,String> hashes=new HashMap<>();
            now.files().forEach(file->hashes.put(file.path(),file.hash()));
            var changes=new ArrayList<AssetChange>();
            for(var file:then.files()) if(!file.hash().equals(hashes.remove(file.path()))) changes.add(new AssetChange(file.path(),file.content()));
            if(changes.isEmpty() && hashes.isEmpty()) throw error(HttpStatus.CONFLICT,"revision_unchanged","内容相同");
            return new AssetDelta(now.format(),now.contractProjectId(),expected,changes,hashes.keySet().stream().sorted().toList(),now.groupId());
        });
        var fixed=transactions.execute(status->prepareAtomic(caller,ws,project,delta));
        var classification=classifyAtomic(caller,fixed);
        return transactions.execute(status->commitWithRevision(caller,ws,project,delta,classification,"restore",revision));
    }
    void requireGroup(ProjectRecord entity, String expectedGroupId) {
        if (expectedGroupId != null && EntityIds.parse(expectedGroupId) != entity.groupId())
            throw error(HttpStatus.CONFLICT, "project_scope_conflict", "项目分组已变化，请重新进入项目");
    }
    private record Candidate(ProjectRecord entity,ProjectAssets current,com.fasterxml.jackson.databind.JsonNode after,List<String> paths) {}
    private Candidate prepare(UserAccount caller, String ws, String project, AssetDelta delta) {
        var entity = authorized(caller, ws, project, true);
        var current = readLocked(entity);
        if (delta == null || !"contract-files-v1".equals(delta.format()) || delta.changes() == null || delta.deletes() == null
                || delta.contractProjectId() == null || !delta.contractProjectId().matches("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}"))
            throw error(HttpStatus.BAD_REQUEST, "validation_failed", "需要有效的 contract-files-v1 项目变更");
        // Moving a project does not change its asset version. Check its group under
        // the project lock at both preparation and final commit.
        requireGroup(entity, delta.expectedGroupId());
        long expected = version(delta.expectedVersion());
        if (expected != Long.parseLong(current.version())) throw error(HttpStatus.CONFLICT, "version_conflict", "项目版本已变化");
        if ((long)delta.changes().size() + delta.deletes().size() > ((Number)configs.policyForProject(entity.workspaceId(),entity.id()).get("maxAssetChangeFiles")).longValue())
            throw error(HttpStatus.BAD_REQUEST, "asset_change_limit", "项目原子变更文件数超过配置额度");
        if (current.format() == null && !current.files().isEmpty()) throw error(HttpStatus.CONFLICT, "legacy_project_layout", "旧在线格式保留原文；请显式发布到新在线项目");
        if (current.contractProjectId() != null && !current.contractProjectId().equals(delta.contractProjectId()))
            throw error(HttpStatus.CONFLICT, "contract_identity_conflict", "不能更改已发布项目的契约 UUID");
        Set<String> paths = new HashSet<>();
        for (var change : delta.changes()) {
            if (change == null || change.content() == null) throw error(HttpStatus.BAD_REQUEST, "validation_failed", "文件内容必填");
            if (!new String(change.content().getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8).equals(change.content()))
                throw error(HttpStatus.BAD_REQUEST, "validation_failed", "文件内容必须是有效 UTF-8 文本");
            path(entity.id(), change.path());
            if (!paths.add(change.path())) throw error(HttpStatus.BAD_REQUEST, "validation_failed", "变更路径不能重复");
        }
        for (String deleted : delta.deletes()) {
            path(entity.id(), deleted);
            if (!paths.add(deleted)) throw error(HttpStatus.BAD_REQUEST, "validation_failed", "变更与删除路径不能重复");
        }
        var changes=new TreeMap<String,String>();delta.changes().forEach(change->changes.put(change.path(),change.content()));
        return new Candidate(entity,current,mutations.changedFiles(mutations.wireFiles(current.files()),changes,delta.deletes()),paths.stream().sorted().toList());
    }
    ProjectRecord authorized(UserAccount caller, String ws, String project, boolean write) {
        long workspaceId = EntityIds.parse(ws); long projectId = EntityIds.parse(project);
        guard.requireMember(workspaceId, caller);
        var entity = projects.find(projectId).filter(value -> value.workspaceId() == workspaceId)
            .orElseThrow(() -> error(HttpStatus.NOT_FOUND, "project_not_found", "项目不存在"));
        var role = permissions.effectiveRole(workspaceId, caller.id(), projectId)
            .orElseThrow(() -> error(HttpStatus.FORBIDDEN, "project_forbidden", "该项目不可见"));
        if (write && !permissions.canWrite(role)) throw error(HttpStatus.FORBIDDEN, "forbidden", "需要 EDITOR 及以上角色");
        if (jdbc.queryForList("SELECT id FROM projects WHERE id = ? AND workspace_id = ? FOR UPDATE", projectId, workspaceId).isEmpty())
            throw error(HttpStatus.NOT_FOUND, "project_not_found", "项目已删除");
        // Membership/ACL revocation does not acquire this lock. Discard pre-wait authorization.
        guard.requireMember(workspaceId, caller);
        var currentRole = permissions.effectiveRole(workspaceId, caller.id(), projectId)
            .orElseThrow(() -> error(HttpStatus.FORBIDDEN, "project_forbidden", "该项目不可见"));
        if (write && !permissions.canWrite(currentRole)) throw error(HttpStatus.FORBIDDEN, "forbidden", "需要 EDITOR 及以上角色");
        // The entity may have moved groups while waiting for the publication lock.
        return projects.find(projectId).filter(value -> value.workspaceId() == workspaceId)
            .orElseThrow(() -> error(HttpStatus.NOT_FOUND, "project_not_found", "项目不存在"));
    }
    ProjectAssets readLocked(ProjectRecord entity) {
        var metadata = jdbc.queryForMap("SELECT asset_format, contract_project_id, asset_version FROM projects WHERE id = ?", entity.id());
        String prefix = entity.id()+"/";
        var entries = files.listByProject(entity.workspaceId(), entity.id()).stream().map(row -> {
            if (row.content() == null) throw error(HttpStatus.CONFLICT, "asset_content_missing", "文件正文缺失: "+row.path());
            String hash = Hashes.sha256HexUtf8(row.content());
            if (!hash.equals(row.contentHash())) throw error(HttpStatus.CONFLICT, "asset_hash_mismatch", "文件摘要不匹配: "+row.path());
            return new AssetFile(row.path().substring(prefix.length()), row.content(), String.valueOf(row.version()), hash, row.content().getBytes(StandardCharsets.UTF_8).length);
        }).toList();
        return new ProjectAssets(String.valueOf(entity.workspaceId()), String.valueOf(entity.groupId()), String.valueOf(entity.id()),
            (String)metadata.get("asset_format"), (String)metadata.get("contract_project_id"), String.valueOf(metadata.get("asset_version")), manifestHash(entries), entries);
    }
    public static String manifestHash(List<AssetFile> entries) {
        var text = new StringBuilder();
        entries.stream().sorted(Comparator.comparing(AssetFile::path)).forEach(file -> text.append(file.path()).append('\0').append(file.version()).append('\0').append(file.hash()).append('\0').append(file.size()).append('\n'));
        return Hashes.sha256HexUtf8(text.toString());
    }
    static long version(String value) {
        try { if (value == null || !value.matches("0|[1-9][0-9]*")) throw new NumberFormatException(); return Long.parseLong(value); }
        catch (NumberFormatException e) { throw error(HttpStatus.BAD_REQUEST, "validation_failed", "expectedVersion 必须是 BIGINT 非负整数字符串"); }
    }
    private void path(long projectId, String path) {
        if (path == null || path.contains(":") || path.chars().anyMatch(c -> c < 32)) throw error(HttpStatus.BAD_REQUEST, "path_invalid", "需要规范项目相对路径");
        ContentPaths.validate(projectId+"/"+path);
    }
    static ApiException error(HttpStatus status, String code, String message) { return new ApiException(status, code, message); }
}
