# Approvals progress — 2026-12-11

Разрешена разработка, план принят «да». Публикация и серверные настройки требуют отдельного согласия.
Worktree: /Users/Radik_Rifatovich/.codex/worktrees/approvals/pult-upravleniya; branch feature/approvals-20261211; baseline e005657.
Исходная папка содержит незавершённые изменения app.js/fetch.py/sw.js (курсы, VERSION 18). Их не переносим и не перезаписываем. В новой версии SW будет 19, при интеграции сохраняем исходные правки.
Базовые node --check app.js/sw.js прошли. Существующих тестов в репозитории нет.
Ruling: выполнение самостоятельно, без повторного согласования метода — прямое правило Радика после согласованного плана работать до результата.
Ruling: новый узкий worker token вместо service_role в Гермесе — ограничить серверный доступ только очередью, потребуется отдельное согласие на настройку.
Pre-flight: Task 1 API обеспечивает Task 2 и Task 3, имена полей и маршруты фиксируются тестами.

Task 1: complete — API states/auth 11 tests GREEN; real PostgreSQL migration/permissions/revisions/CAS GREEN (PGlite, disposable). Production migration not applied.
Task 2: complete — server Chrome desktop and 390 px, all 3 decisions, reload, offline, conflict, logout, text injection; no page errors. Offline shell v19 works, no private queue in SW cache/localStorage. Screenshots in workspace outputs/pult-approvals-review-2026-12-11.
Task 3: complete — client/gate/install prepared; Python 9 tests GREEN. No production config read/created, no jobs changed. Live Hermes CLI syntax and wakeAgent=false handling verified read-only.
Task 4: complete for pre-publication scope — independent review by approvals_review; both Important findings reproduced RED then GREEN (session lifecycle and expired approvals). Extra test prevents revising -> needs_review -> completed. JS total 15 GREEN, Python total 9 GREEN; syntax and diff check passed.
Ruling: shared AGENTS belongs to Syncthing on server; insert the ready SHARED_RULE locally only at approved activation, installer checks it before any mutation. No ownership/permission changes.
Ruling: needs_review remains a manual stop for readback reconciliation with the same claim; prevents duplicate external actions, may delay completion until owner asks to verify. Documented in INSTRUCTIONS.
Current-work publication consent stays in Codex per latest Radik rule, no further Telegram messages sent.
Remaining: explicit approval of hosting + closed queue/worker credential/one new consumer/three prompt updates; then deploy, preserve original rates changes and verify live.

11.12.2026 continuation: Radik explicitly approved connection and hosting option 1 (GitHub Pages only). GitHub API verified legacy Pages main:/, only Pages active; rates workflow disabled. origin/main updated to 031184e; merged into feature as bd4215f, preserved live rates changes, resolved SW18/19 to 19. Original working folder untouched.
Supabase blocker: no configured API token on Mac/server, no Composio connection, server Chrome Supabase/GitHub login absent (verified UI). Created user-mediated Composio Supabase connection link; session girl; connection account supabase_abongo-peract, initiated. User must complete login; after reply call COMPOSIO_MANAGE_CONNECTIONS action=list before API operations. No production table/function/secret/cron/root-rule changes yet. Do not publish a non-working tab before backend access.

11.12.2026 14:16 ЕКБ: Supabase connection confirmed ACTIVE. Applied migration pult_approvals_20261211; function pult-approvals ACTIVE version 1, handler-auth only (verify_jwt=false). Existing pult-metrics source hash/JWT settings preserved. Closed table RLS enabled, anon read/authenticated write/publish denied. Worker credential configured through encrypted transfer (600, hermes owner), no secret values in repo/output. Worker list returns empty queue; anonymous/invalid session HTTP401, foreign origin403, no-store.
Shared root rule synced. Installer completed: consumer d2bda5b5b471 active, every minute, local delivery, next 14:17; exactly three producer instructions updated, schedules retained. Backup in private Hermes state. Original rates changes matched upstream exactly, preserved in stash and integrated main; SW19. Tests after integration: Node15/Python9 all passed, syntax/diff/secret scan passed. Publishing only existing legacy Pages main:/.
