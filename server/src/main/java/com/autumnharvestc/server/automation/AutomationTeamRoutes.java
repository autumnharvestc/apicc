package com.autumnharvestc.server.automation;

import java.util.Set;

/** Every path here is already relative to a single authorized workspace and project. */
final class AutomationTeamRoutes {
    private AutomationTeamRoutes() {}
    private static final String ID="[1-9][0-9]{0,18}";
    private static final String REF="[a-zA-Z0-9_-]{1,128}";
    private static final String SOURCE="sync/sources/"+REF;
    private static final String COPIES="collaboration/publications";
    private static final String COPY=COPIES+"/"+ID;

    static boolean allows(String method,String path,Set<String> tools) {
        for(String tool:tools) if (allows(method,path,tool)) return true;
        return false;
    }
    private static boolean allows(String method,String path,String tool) {
        boolean get=method.equals("GET"), post=method.equals("POST"), put=method.equals("PUT"), delete=method.equals("DELETE");
        if (tool.startsWith("schedule") || tool.startsWith("notification")) {
            return switch (tool) {
                case "schedules-list" -> get && path.equals("schedules");
                case "schedule-get" -> get && path.matches("schedules/"+ID);
                case "schedule-options" -> get && path.equals("schedules/options");
                case "schedule-preview" -> post && path.equals("schedules/preview");
                case "schedule-save","schedule-update" -> get && (path.equals("execution-agents") ||
                        path.equals("schedules/material-options") || path.matches("execution-snapshots/"+ID))
                        || post && path.equals("execution-snapshots")
                        || tool.equals("schedule-save") && post && path.equals("schedules")
                        || tool.equals("schedule-update") && (get || put) && path.matches("schedules/"+ID);
                case "schedule-history" -> get && path.matches("schedules/"+ID+"/history");
                case "notification-history" -> get && path.matches("schedules/"+ID+"/notification-history");
                case "notifications-list" -> get && path.equals("notifications");
                case "notification-read" -> post && path.matches("notifications/"+ID+"/read");
                default -> false;
            };
        }
        if (tool.startsWith("revisions-")) {
            if (get && path.matches("revisions(?:/[0-9]{1,19})?")) return true;
            return post && switch (tool) {
                case "revisions-pin" -> path.matches("revisions/"+ID+"/checkpoint");
                case "revisions-unpin" -> path.matches("revisions/"+ID+"/unpin");
                case "revisions-restore" -> path.matches("revisions/"+ID+"/restore");
                default -> false;
            };
        }
        if (tool.startsWith("sync-")) {
            if (get && path.equals("sync/sources") && !Set.of("sync-policy","sync-status","sync-schedule-get").contains(tool)) return true;
            if (get && path.matches("sync/operations/"+REF) && Set.of("sync-apply","sync-rollback").contains(tool)) return true;
            return switch (tool) {
                case "sync-sources" -> get && path.matches(SOURCE+"/binding");
                case "sync-policy" -> get && path.equals("sync/policy");
                case "sync-status" -> get && path.matches("sync/checks/"+REF);
                case "sync-history" -> get && path.equals("sync/history");
                case "sync-configure" -> post && path.equals("sync/sources") || put && path.matches(SOURCE);
                case "sync-disable" -> (get || put) && path.matches(SOURCE+"/binding");
                case "sync-check" -> post && (path.matches(SOURCE+"/checks") || path.matches("sync/checks/"+REF+"/cancel"))
                        || get && path.matches("sync/checks(?:/"+REF+")?");
                case "sync-preview","sync-apply" -> (tool.equals("sync-apply") && post && path.equals("sync/applications"))
                        || get && path.matches("sync/(?:candidates/"+REF+"(?:/changes/"+REF+"/details)?|checks(?:/"+REF+")?)");
                case "sync-rollback-preview","sync-rollback" -> (tool.equals("sync-rollback") && post && path.equals("sync/rollbacks"))
                        || get && path.equals("sync/history") || post && path.equals("sync/rollbacks/preview");
                case "sync-schedule-get" -> get && path.matches(SOURCE+"/schedule");
                case "sync-schedule" -> (get||put) && path.matches(SOURCE+"/schedule") || post && path.matches(SOURCE+"/schedule/preview");
                default -> false;
            };
        }
        if (tool.startsWith("publication") || tool.startsWith("mock-")) {
            if (get && path.matches(COPY) && !tool.equals("publications-list")) return true;
            if (get && path.matches("automation/publications/"+ID+"/limits"))
                return tool.equals("publication-member") || tool.equals("publication-external");
            return switch (tool) {
                case "publications-list" -> get && path.equals(COPIES);
                case "publication-get" -> get && (path.matches(COPY+"/origin") || path.matches("execution-snapshots/"+ID));
                case "publication-preview" -> post && path.equals("collaboration/previews");
                case "publication-discard" -> delete && path.matches("collaboration/previews/"+ID);
                case "publication-confirm" -> post && path.equals(COPIES);
                case "publication-status" -> get && path.matches("collaboration/(?:grant-)?operations/"+REF);
                case "publication-grants" -> get && path.matches(COPY+"/grants");
                case "publication-member" -> get && path.equals("automation/members")
                        || post && path.matches("automation/publications/"+ID+"/members");
                case "publication-external" -> post && path.matches("automation/publications/"+ID+"/external");
                case "publication-revoke" -> get && path.matches(COPY+"/grants")
                        || delete && (path.matches(COPY) || path.matches("collaboration/grants/"+ID));
                case "mock-state" -> post && path.matches(COPY+"/(?:enable|disable)");
                case "mock-trial" -> post && path.matches("automation/publications/"+ID+"/trial");
                default -> false;
            };
        }
        return false;
    }
}
