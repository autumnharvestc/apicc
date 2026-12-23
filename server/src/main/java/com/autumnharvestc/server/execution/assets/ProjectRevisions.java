package com.autumnharvestc.server.execution.assets;

import com.autumnharvestc.server.execution.ExecutionDtos.*;
import com.autumnharvestc.server.store.UserAccount;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import java.time.OffsetDateTime;
import java.util.*;
import static com.autumnharvestc.server.execution.assets.ProjectAssetsService.*;

/** Always called under the owning project lock, in the same transaction as the definition. */
final class ProjectRevisions {
    private final JdbcTemplate jdbc;
    private static final ObjectMapper JSON=new ObjectMapper();
    private static final int MAX_ENTRIES=100, DAYS=90;
    private static final long MAX_BYTES=256L*1024*1024;

    ProjectRevisions(JdbcTemplate jdbc) { this.jdbc=jdbc; }

    record Summary(String version,String createdAt,String actor,String source,String sourceRef,String manifestHash,
                   String checkpoint,String note,int retentionDays) {}

    List<Summary> list(long project) {
        return jdbc.query("""
            SELECT revision,created_at,actor,source,source_ref,snapshot_hash,checkpoint,note
            FROM project_revisions WHERE project_id=? ORDER BY revision DESC
            """,(rs,i)->new Summary(rs.getString(1),rs.getObject(2,OffsetDateTime.class).toInstant().toString(),
                rs.getString(3),rs.getString(4),rs.getString(5),rs.getString(6),rs.getString(7),rs.getString(8),DAYS),project);
    }
    void observe(ProjectAssets snapshot) {
        if(snapshot.format()==null || snapshot.contractProjectId()==null) return;
        Long count=jdbc.queryForObject("SELECT COUNT(*) FROM project_revisions WHERE project_id=? AND revision=?",
                Long.class,Long.parseLong(snapshot.projectId()),version(snapshot.version()));
        if(count==null || count==0) append(snapshot,null,"observed",null);
    }
    void append(ProjectAssets snapshot,UserAccount actor,String source,String ref) {
        long project=Long.parseLong(snapshot.projectId());
        String encoded;
        try { encoded=JSON.writeValueAsString(snapshot); }
        catch(JsonProcessingException ex) { throw new IllegalStateException("revision-serialization",ex); }
        jdbc.update("""
           INSERT INTO project_revisions(project_id,revision,actor,source,source_ref,snapshot_hash,snapshot,bytes)
           VALUES(?,?,?,?,?,?,?,?)
           """,project,version(snapshot.version()),actor==null?null:actor.username(),source,ref,snapshot.manifestHash(),
                encoded,encoded.getBytes(java.nio.charset.StandardCharsets.UTF_8).length);
        // A named checkpoint cannot be silently evicted. Roll back the transaction if only protected rows remain.
        var rows=jdbc.queryForList("""
            SELECT revision,bytes,checkpoint,created_at FROM project_revisions WHERE project_id=? ORDER BY revision DESC
            """,project);
        long used=0;
        int count=0;
        var cutoff=OffsetDateTime.now().minusDays(DAYS);
        for(var row:rows) if(row.get("checkpoint")!=null) {
            used+=((Number)row.get("bytes")).longValue(); count++;
        }
        for(var row:rows) if(row.get("checkpoint")==null) {
            long size=((Number)row.get("bytes")).longValue();
            long id=((Number)row.get("revision")).longValue();
            if (count>=MAX_ENTRIES || size>MAX_BYTES-used || ((OffsetDateTime)row.get("created_at")).isBefore(cutoff)) {
                if(id==version(snapshot.version())) throw error(HttpStatus.CONFLICT,"revision_capacity","请先解除不再需要的检查点");
                jdbc.update("DELETE FROM project_revisions WHERE project_id=? AND revision=? AND checkpoint IS NULL",project,id);
            } else { count++; used+=size; }
        }
    }
    ProjectAssets read(long project,String revision) {
        var rows=jdbc.query("SELECT snapshot,snapshot_hash FROM project_revisions WHERE project_id=? AND revision=?",
            (rs,i)->{
                try {
                    var result=JSON.readValue(rs.getString(1),ProjectAssets.class);
                    if (!result.projectId().equals(Long.toString(project)) || !result.version().equals(revision)
                        || !manifestHash(result.files()).equals(rs.getString(2)) || !result.manifestHash().equals(rs.getString(2))
                        || result.files().stream().anyMatch(file->!com.autumnharvestc.server.core.Hashes.sha256HexUtf8(file.content()).equals(file.hash())))
                        throw new IllegalStateException("invalid-revision");
                    return result;
                } catch(JsonProcessingException e) { throw new IllegalStateException("invalid-revision",e); }
            },project,version(revision));
        if(rows.isEmpty()) throw error(HttpStatus.NOT_FOUND,"revision_unavailable","该修订未留存或已清理");
        return rows.getFirst();
    }
    void checkpoint(long project,String revision,String name,String note,boolean protect) {
        if (name==null || name.isBlank() || name.length()>100 || note!=null && note.length()>500)
            throw error(HttpStatus.BAD_REQUEST,"invalid_checkpoint","请检查检查点名称和说明");
        int updated=jdbc.update("UPDATE project_revisions SET checkpoint=?,note=? WHERE project_id=? AND revision=? AND checkpoint IS NULL",
                name.strip(),note,project,version(revision));
        if(updated==0 && !protect) throw error(HttpStatus.CONFLICT,"checkpoint_conflict","修订已清理或已有检查点");
    }
    void unpin(long project,String revision,String name) {
        if(jdbc.update("UPDATE project_revisions SET checkpoint=NULL,note=NULL WHERE project_id=? AND revision=? AND checkpoint=?",
                project,version(revision),name)!=1) throw error(HttpStatus.CONFLICT,"checkpoint_conflict","检查点已变化");
    }
}
