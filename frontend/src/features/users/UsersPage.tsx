import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal, Plus, Users as UsersIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import { EmptyState } from "@/components/shared/EmptyState";
import { ListFilterBar } from "@/components/shared/ListFilterBar";
import { ListPageSkeleton } from "@/components/shared/ListPageSkeleton";
import { BlockingOverlay } from "@/components/shared/Spinner";
import { StatusPill } from "@/components/shared/StatusPill";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SearchInput } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/features/auth/useAuth";
import { queryKeys } from "@/lib/api/queryKeys";
import * as usersApi from "@/lib/api/users";
import type { ListUsersQuery, User } from "@/lib/api/users";
import { formatRelative } from "@/lib/format";
import { message } from "@/lib/message";

import { ResetPasswordFlow } from "./ResetPasswordFlow";
import { UserEditDialog } from "./UserEditDialog";

const PAGE_SIZE = 20;
const ALL = "all";
const MIN_SEARCH_LENGTH = 2;
const SEARCH_DEBOUNCE_MS = 300;

const SKELETON_COLUMNS = [
  "w-[12%]",
  "w-[16%]",
  "w-[8%]",
  "w-[75px]",
  "w-[75px]",
  "w-[12%]",
  "w-[4%]",
];

/** 使用者管理 `/admin/users`（LAYOUT §5.6）。篩選條件放在 URL 上，可分享、可重整。 */
export function UsersPage() {
  const { t } = useTranslation();
  const { user: me } = useAuth();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const q = searchParams.get("q") ?? "";
  const role = searchParams.get("role") ?? ALL;
  const status = searchParams.get("is_active") ?? ALL;
  const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);

  const [searchInput, setSearchInput] = useState(q);

  useEffect(() => {
    setSearchInput(q);
  }, [q]);

  // 搜尋 debounce；少於 2 個字元後端會回 422，所以乾脆不送（API.md §1.2）
  useEffect(() => {
    const next = searchInput.trim();
    if (next === q) return;
    if (next.length > 0 && next.length < MIN_SEARCH_LENGTH) return;

    const timer = window.setTimeout(() => {
      updateParams({ q: next || null, page: null });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput, q]);

  function updateParams(patch: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "" || value === ALL) next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace: true });
  }

  const filters: ListUsersQuery = useMemo(
    () => ({
      q: q.length >= MIN_SEARCH_LENGTH ? q : undefined,
      role: role === ALL ? undefined : (role as "admin" | "user"),
      is_active: status === ALL ? undefined : status === "true",
      page,
      page_size: PAGE_SIZE,
    }),
    [page, q, role, status],
  );

  const usersQuery = useQuery({
    queryKey: queryKeys.users.list(filters),
    queryFn: ({ signal }) => usersApi.list(filters, { signal }),
    placeholderData: keepPreviousData,
  });

  const [editing, setEditing] = useState<User | null>(null);
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<User | null>(null);
  const [deactivating, setDeactivating] = useState<User | null>(null);

  const setActive = useMutation({
    mutationFn: async ({ user, active }: { user: User; active: boolean }) => {
      // 停用走 DELETE（API.md §4.5：停用不是刪除），啟用走 PATCH
      if (active) await usersApi.update(user.id, { is_active: true });
      else await usersApi.deactivate(user.id);
    },
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.users.all });
      message.success(t(variables.active ? "users.activated" : "users.deactivated"));
      setDeactivating(null);
    },
    onError: (error) => message.fromError(error),
  });

  const data = usersQuery.data;
  const items = data?.items ?? [];
  const hasFilters = Boolean(filters.q || filters.role || filters.is_active !== undefined);
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;

  // 首次載入是形狀相符的 skeleton，不是 spinner 也不是空狀態（LAYOUT §7）。
  // 換頁 / 換篩選時 keepPreviousData 會留住舊資料，改疊 BlockingOverlay。
  if (usersQuery.isPending && !data) {
    return <ListPageSkeleton columnWidths={SKELETON_COLUMNS} />;
  }

  return (
    <article className="flex size-full flex-col" data-testid="users-list">
      <header className="mb-4 px-5 pt-8">
        <ListFilterBar
          title={t("users.title")}
          action={
            <Button data-testid="user-create-button" onClick={() => setCreating(true)}>
              <Plus className="size-4" />
              {t("users.newUser")}
            </Button>
          }
        >
          <SearchInput
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={t("users.searchPlaceholder")}
            aria-label={t("users.searchPlaceholder")}
            wrapperClassName="w-[200px]"
          />
          <Select
            value={role}
            onValueChange={(value) => updateParams({ role: value, page: null })}
          >
            <SelectTrigger className="w-[120px]" aria-label={t("users.filterRole")}>
              <SelectValue placeholder={t("users.filterRole")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("users.filterRole")}</SelectItem>
              <SelectItem value="admin">{t("users.roleAdmin")}</SelectItem>
              <SelectItem value="user">{t("users.roleUser")}</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={status}
            onValueChange={(value) => updateParams({ is_active: value, page: null })}
          >
            <SelectTrigger className="w-[120px]" aria-label={t("users.filterStatus")}>
              <SelectValue placeholder={t("users.filterStatus")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t("users.filterStatus")}</SelectItem>
              <SelectItem value="true">{t("users.statusActive")}</SelectItem>
              <SelectItem value="false">{t("users.statusInactive")}</SelectItem>
            </SelectContent>
          </Select>
        </ListFilterBar>
        {searchInput.trim().length > 0 &&
        searchInput.trim().length < MIN_SEARCH_LENGTH ? (
          <p className="mt-2 text-xs text-text-secondary">
            {t("users.searchMinLength")}
          </p>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-auto scrollbar-auto px-5 pb-6">
        {items.length === 0 ? (
          hasFilters ? (
            <EmptyState
              variant="filtered"
              title={t("users.emptySearch")}
              icon={<UsersIcon className="size-8 stroke-[1.5]" />}
              action={
                <Button
                  variant="ghost"
                  onClick={() =>
                    updateParams({ q: null, role: null, is_active: null, page: null })
                  }
                >
                  {t("users.clearFilters")}
                </Button>
              }
            />
          ) : (
            <EmptyState
              title={t("users.empty")}
              action={
                <Button variant="outline" onClick={() => setCreating(true)}>
                  <Plus className="size-4" />
                  {t("users.newUser")}
                </Button>
              }
            />
          )
        ) : (
          <div className="relative">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("users.columns.username")}</TableHead>
                  <TableHead>{t("users.columns.displayName")}</TableHead>
                  <TableHead>{t("users.columns.role")}</TableHead>
                  <TableHead>{t("users.columns.status")}</TableHead>
                  <TableHead>{t("users.columns.openrouterKey")}</TableHead>
                  <TableHead>{t("users.columns.lastLogin")}</TableHead>
                  <TableHead className="w-10 text-right">
                    <span className="sr-only">{t("common.actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((user) => {
                  const isSelf = me?.id === user.id;
                  return (
                    <TableRow key={user.id} data-testid="user-row">
                      <TableCell>{user.username}</TableCell>
                      <TableCell>{user.display_name ?? t("common.none")}</TableCell>
                      <TableCell>
                        <Badge
                          variant={user.role === "admin" ? "default" : "secondary"}
                        >
                          {t(user.role === "admin" ? "users.roleAdmin" : "users.roleUser")}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <StatusPill
                          status={user.is_active ? "done" : "unknown"}
                          label={t(
                            user.is_active ? "users.statusActive" : "users.statusInactive",
                          )}
                          fixedWidth
                        />
                      </TableCell>
                      <TableCell>
                        <StatusPill
                          status={user.openrouter_key_configured ? "done" : "unknown"}
                          label={t(
                            user.openrouter_key_configured
                              ? "users.keyConfigured"
                              : "users.keyNotConfigured",
                          )}
                          fixedWidth
                        />
                      </TableCell>
                      <TableCell className="text-text-secondary">
                        {formatRelative(user.last_login_at)}
                      </TableCell>
                      <TableCell className="text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("common.actions")}
                            >
                              <MoreHorizontal className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setEditing(user)}>
                              {t("common.edit")}
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => setResetting(user)}>
                              {t("users.resetPassword")}
                            </DropdownMenuItem>
                            {user.is_active ? (
                              <DropdownMenuItem
                                destructive
                                disabled={isSelf}
                                onSelect={() => setDeactivating(user)}
                              >
                                {t("users.deactivate")}
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem
                                onSelect={() =>
                                  setActive.mutate({ user, active: true })
                                }
                              >
                                {t("users.activate")}
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>

            {usersQuery.isFetching && !usersQuery.isPending ? (
              <BlockingOverlay label={t("common.loading")} />
            ) : null}
          </div>
        )}
      </div>

      <footer className="flex items-center justify-between gap-3 px-5 py-4">
        <span className="text-xs text-text-secondary">
          {t("users.pageInfo", {
            page,
            pages: totalPages,
            total: data?.total ?? 0,
          })}
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            disabled={page <= 1}
            onClick={() => updateParams({ page: String(page - 1) })}
          >
            {t("users.prevPage")}
          </Button>
          <Button
            variant="outline"
            disabled={page >= totalPages}
            onClick={() => updateParams({ page: String(page + 1) })}
          >
            {t("users.nextPage")}
          </Button>
        </div>
      </footer>

      <UserEditDialog
        open={creating}
        onOpenChange={setCreating}
        user={null}
        currentUserId={me?.id}
      />
      <UserEditDialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        user={editing}
        currentUserId={me?.id}
      />

      <ResetPasswordFlow user={resetting} onClose={() => setResetting(null)} />

      <AlertDialog
        open={deactivating !== null}
        onOpenChange={(open) => {
          if (!open) setDeactivating(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("users.deactivateConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("users.deactivateConfirmBody", {
                name: deactivating?.display_name ?? deactivating?.username ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                if (deactivating) {
                  setActive.mutate({ user: deactivating, active: false });
                }
              }}
            >
              {t("users.deactivate")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}

export default UsersPage;
