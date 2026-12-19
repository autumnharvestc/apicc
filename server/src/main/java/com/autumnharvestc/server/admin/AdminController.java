package com.autumnharvestc.server.admin;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.store.UserAccount;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 账号管理端点（规格§2）：全部仅 SUPERADMIN（守卫在 Service）。
 * 路径 id 保持 String 接参，Service 层首行 EntityIds.parse（规格 2026-09-09 BIGINT 化口径 5，
 * 非数字 → 400 validation_failed；解析点收口在服务层，控制器不散写）。
 */
@RestController
@RequestMapping("/api/v1/admin/users")
public class AdminController {

    private final AdminService admin;

    public AdminController(AdminService admin) {
        this.admin = admin;
    }

    /** 账号安全视图：只投影 id/username/displayName/role/disabled/createdAt，password_hash 不出服务层。
     * id 保持 String：对外 JSON 字符串化数字（规格 2026-09-09 BIGINT 化，全局不变量 1）。 */
    public record AdminUserView(String id, String username, String displayName, String role, boolean disabled, String createdAt,long revision) {
        static AdminUserView of(com.autumnharvestc.server.store.UserRepo.AccountSummary row) {
            return new AdminUserView(row.id().toString(),row.username(),row.displayName(),row.role().name(),
                    row.disabled(),row.createdAt().toString(),row.revision());
        }
        public static AdminUserView of(UserAccount u,long revision) {
            return new AdminUserView(String.valueOf(u.id()), u.username(), u.displayName(), u.role().name(), u.disabled(), u.createdAt().toString(),revision);
        }
    }

    @GetMapping
    public List<AdminUserView> list(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller) {
        return admin.list(caller).stream().map(AdminUserView::of).toList();
    }

    public record UserPage(int total, int matched, int offset, int pageSize, List<AdminUserView> items) {}

    @GetMapping("/page")
    public UserPage page(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
                         @RequestParam(defaultValue="") String search, @RequestParam(defaultValue="") String role,
                         @RequestParam(defaultValue="") String status, @RequestParam(defaultValue="0") int offset) {
        var result = admin.page(caller, search, role, status, offset);
        return new UserPage(result.total(), result.matched(), result.offset(), result.pageSize(),
                result.items().stream().map(AdminUserView::of).toList());
    }

    @PostMapping
    public ResponseEntity<AdminUserView> create(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
                                                @Valid @RequestBody AdminRequests.CreateUserRequest request) {
        UserAccount created=admin.create(caller,request);
        return ResponseEntity.status(HttpStatus.CREATED).body(AdminUserView.of(created,admin.accountRevision(created.id())));
    }

    @PostMapping("/{id}/password-reset")
    public ResponseEntity<Void> resetPassword(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
                                              @PathVariable String id,
                                              @Valid @RequestBody AdminRequests.ResetPasswordRequest request) {
        admin.resetPassword(caller, id, request.newPassword());
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/disable")
    public ResponseEntity<Void> disable(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller, @PathVariable String id,
                                         @RequestBody(required=false) com.fasterxml.jackson.databind.JsonNode body) {
        admin.setDisabled(caller, id, true,body);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{id}/enable")
    public ResponseEntity<Void> enable(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller, @PathVariable String id,
                                        @RequestBody(required=false) com.fasterxml.jackson.databind.JsonNode body) {
        admin.setDisabled(caller, id, false,body);
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/{id}/workspace-role")
    public ResponseEntity<Void> setWorkspaceRole(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
                                                 @PathVariable String id,
                                                 @RequestBody com.fasterxml.jackson.databind.JsonNode request) {
        admin.setWorkspaceRole(caller, id, request);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{id}/workspace-role")
    public java.util.Map<String,Object> getWorkspaceRole(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
                                                         @PathVariable String id,
                                                         @org.springframework.web.bind.annotation.RequestParam String workspaceId) {
        return admin.workspaceRoleView(caller,id,workspaceId);
    }
}
