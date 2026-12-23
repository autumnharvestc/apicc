package com.autumnharvestc.server.execution.assets;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.store.UserAccount;
import com.autumnharvestc.server.execution.ExecutionDtos.ProjectAssets;
import com.autumnharvestc.server.execution.ExecutionDtos.AssetDelta;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import java.util.List;

@RestController
@RequestMapping("/api/v1/workspaces/{ws}/projects/{project}/revisions")
public class ProjectRevisionController {
    private final ProjectAssetsService assets;
    public ProjectRevisionController(ProjectAssetsService assets) { this.assets=assets; }

    @GetMapping @Transactional
    public List<ProjectRevisions.Summary> list(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
            @PathVariable String ws,@PathVariable String project) {
        var entity=assets.authorized(caller,ws,project,false);
        assets.revisions().observe(assets.readLocked(entity));
        return assets.revisions().list(entity.id());
    }
    @GetMapping("/{revision}") @Transactional
    public ProjectAssets read(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,@PathVariable String ws,
            @PathVariable String project,@PathVariable String revision) {
        return assets.revisions().read(assets.authorized(caller,ws,project,false).id(),revision);
    }
    record Checkpoint(String name,String note) {}
    @PostMapping("/{revision}/checkpoint") @Transactional
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void checkpoint(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,@PathVariable String ws,
            @PathVariable String project,@PathVariable String revision,@RequestBody Checkpoint input) {
        assets.revisions().checkpoint(assets.authorized(caller,ws,project,true).id(),revision,input.name(),input.note(),false);
    }
    @PostMapping("/{revision}/unpin") @Transactional
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unpin(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,@PathVariable String ws,
            @PathVariable String project,@PathVariable String revision,@RequestBody Checkpoint input) {
        assets.revisions().unpin(assets.authorized(caller,ws,project,true).id(),revision,input.name());
    }
    record Restore(String expectedVersion, AssetDelta draft) {}
    @PostMapping("/{revision}/restore")
    public ProjectAssets restore(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,@PathVariable String ws,
            @PathVariable String project,@PathVariable String revision,@RequestBody Restore input) {
        return assets.restore(caller,ws,project,revision,input.expectedVersion(),input.draft());
    }
}
