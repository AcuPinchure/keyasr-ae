"""個人詞彙表與詞彙群組（keyword biasing）。

詞彙屬於使用者本人，同一個詞只有一筆（CITEXT 不分大小寫）；詞與群組是多對多。
建立 job 時，所選群組的詞取聯集，快照進 `transcription_jobs.phrases`，群組的
id / 名稱快照進 `transcription_jobs.dictionary_groups`。詞數不設上限。
別人的 id 一律當作不存在，批次中只要有一個無效整批就不套用。
"""

from __future__ import annotations

import uuid
from collections.abc import Iterable
from dataclasses import dataclass

from sqlalchemy import delete, func, literal, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from keyasr.api.errors import ApiError
from keyasr.db.models import DictionaryGroup, DictionaryGroupTerm, DictionaryTerm


@dataclass(frozen=True)
class TermInput:
    term: str
    description: str | None = None


# ── 詞 ────────────────────────────────────────────────────────────────


def group_ids_by_term(
    db: Session, term_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, list[uuid.UUID]]:
    """每個詞所屬的群組 id，依 id 的字串排序（穩定即可）。"""
    result: dict[uuid.UUID, list[uuid.UUID]] = {}
    ids = list(term_ids)
    if not ids:
        return result
    rows = db.execute(
        select(DictionaryGroupTerm.term_id, DictionaryGroupTerm.group_id).where(
            DictionaryGroupTerm.term_id.in_(ids)
        )
    ).all()
    for term_id, group_id in rows:
        result.setdefault(term_id, []).append(group_id)
    for group_ids in result.values():
        group_ids.sort(key=str)
    return result


def with_groups(
    db: Session, rows: list[DictionaryTerm]
) -> list[tuple[DictionaryTerm, list[uuid.UUID]]]:
    mapping = group_ids_by_term(db, [row.id for row in rows])
    return [(row, mapping.get(row.id, [])) for row in rows]


def list_terms(
    db: Session, owner_id: uuid.UUID
) -> list[tuple[DictionaryTerm, list[uuid.UUID]]]:
    rows = list(
        db.scalars(
            select(DictionaryTerm)
            .where(DictionaryTerm.owner_id == owner_id)
            .order_by(DictionaryTerm.created_at, DictionaryTerm.id)
        ).all()
    )
    return with_groups(db, rows)


def _owned_term_ids(
    db: Session, owner_id: uuid.UUID, ids: Iterable[uuid.UUID]
) -> list[uuid.UUID]:
    """去重後確認全是自己的詞；有任何未知或別人的 id 就整批 404。"""
    unique = list(dict.fromkeys(ids))
    if not unique:
        return unique
    found = set(
        db.scalars(
            select(DictionaryTerm.id).where(
                DictionaryTerm.owner_id == owner_id, DictionaryTerm.id.in_(unique)
            )
        ).all()
    )
    if len(found) != len(unique):
        raise ApiError(404, "term_not_found", "找不到指定的詞彙。")
    return unique


def add_terms(
    db: Session,
    owner_id: uuid.UUID,
    items: list[TermInput],
    group_ids: list[uuid.UUID],
) -> tuple[list[DictionaryTerm], list[DictionaryTerm]]:
    """新增多個詞，回傳 `(created, existing)`。

    同批重複（不分大小寫）合併成一筆（取第一個有說明的）；已存在的詞不重建，
    但同樣加入群組；既有的詞沒有說明時才補上輸入的說明，已有則不覆寫。
    """
    groups = [get_group_or_404(db, owner_id, gid) for gid in dict.fromkeys(group_ids)]

    merged: dict[str, TermInput] = {}
    for item in items:
        key = item.term.casefold()
        prev = merged.get(key)
        if prev is None:
            merged[key] = item
        elif prev.description is None and item.description is not None:
            merged[key] = TermInput(prev.term, item.description)

    created: list[DictionaryTerm] = []
    existing: list[DictionaryTerm] = []
    # now() 在同一個交易內是定值；用 clock_timestamp() 讓 created_at 保留輸入順序
    for item in merged.values():
        new_id = db.scalar(
            insert(DictionaryTerm)
            .values(
                owner_id=owner_id,
                term=item.term,
                description=item.description,
                created_at=func.clock_timestamp(),
            )
            .on_conflict_do_nothing(constraint="dictionary_owner_term_key")
            .returning(DictionaryTerm.id)
        )
        if new_id is not None:
            created.append(db.get_one(DictionaryTerm, new_id))
            continue
        row = db.scalars(
            select(DictionaryTerm).where(
                DictionaryTerm.owner_id == owner_id, DictionaryTerm.term == item.term
            )
        ).one()
        if item.description is not None and row.description is None:
            row.description = item.description
        existing.append(row)
    db.flush()

    term_ids = [row.id for row in created + existing]
    for group in groups:
        _insert_members(db, group.id, term_ids)
    return created, existing


def get_term_or_404(
    db: Session, owner_id: uuid.UUID, term_id: uuid.UUID
) -> DictionaryTerm:
    row = db.get(DictionaryTerm, term_id)
    if row is None or row.owner_id != owner_id:
        raise ApiError(404, "term_not_found", "找不到指定的詞彙。")
    return row


def update_term(
    db: Session,
    row: DictionaryTerm,
    *,
    term: str | None,
    description: str | None,
    set_fields: set[str],
) -> DictionaryTerm:
    """`set_fields` 是請求實際帶了哪些欄位；`description: null` 代表清空。"""
    if "term" in set_fields and term is not None:
        row.term = term
    if "description" in set_fields:
        row.description = description
    try:
        with db.begin_nested():
            db.flush()
    except IntegrityError as exc:
        raise ApiError(409, "term_taken", "詞彙表裡已經有這個詞。") from exc
    db.refresh(row)
    return row


def delete_terms(db: Session, owner_id: uuid.UUID, ids: Iterable[uuid.UUID]) -> None:
    unique = _owned_term_ids(db, owner_id, ids)
    # 群組成員資料由 FK ON DELETE CASCADE 清掉
    db.execute(delete(DictionaryTerm).where(DictionaryTerm.id.in_(unique)))
    db.flush()


# ── 群組 ──────────────────────────────────────────────────────────────


def list_groups(
    db: Session, owner_id: uuid.UUID
) -> list[tuple[DictionaryGroup, int]]:
    rows = db.execute(
        select(DictionaryGroup, func.count(DictionaryGroupTerm.term_id))
        .outerjoin(DictionaryGroupTerm, DictionaryGroupTerm.group_id == DictionaryGroup.id)
        .where(DictionaryGroup.owner_id == owner_id)
        .group_by(DictionaryGroup.id)
        .order_by(func.lower(DictionaryGroup.name), DictionaryGroup.id)
    ).all()
    return [(group, count) for group, count in rows]


def term_count(db: Session, group: DictionaryGroup) -> int:
    return db.scalar(
        select(func.count()).where(DictionaryGroupTerm.group_id == group.id)
    ) or 0


def get_group_or_404(
    db: Session, owner_id: uuid.UUID, group_id: uuid.UUID
) -> DictionaryGroup:
    row = db.get(DictionaryGroup, group_id)
    if row is None or row.owner_id != owner_id:
        raise ApiError(404, "group_not_found", "找不到指定的群組。")
    return row


def _name_taken() -> ApiError:
    return ApiError(409, "group_name_taken", "已經有同名的群組。")


def create_group(db: Session, owner_id: uuid.UUID, name: str) -> DictionaryGroup:
    group = DictionaryGroup(owner_id=owner_id, name=name)
    db.add(group)
    try:
        with db.begin_nested():
            db.flush()
    except IntegrityError as exc:
        raise _name_taken() from exc
    db.refresh(group)
    return group


def rename_group(db: Session, group: DictionaryGroup, name: str) -> DictionaryGroup:
    group.name = name
    try:
        with db.begin_nested():
            db.flush()
    except IntegrityError as exc:
        raise _name_taken() from exc
    db.refresh(group)
    return group


def delete_group(db: Session, group: DictionaryGroup) -> None:
    """只刪群組（與成員關聯），詞本身保留。"""
    db.delete(group)
    db.flush()


def _insert_members(db: Session, group_id: uuid.UUID, term_ids: list[uuid.UUID]) -> None:
    if not term_ids:
        return
    db.execute(
        insert(DictionaryGroupTerm)
        .from_select(
            ["group_id", "term_id"],
            select(literal(group_id, DictionaryGroupTerm.group_id.type), DictionaryTerm.id)
            .where(DictionaryTerm.id.in_(term_ids)),
        )
        .on_conflict_do_nothing()
    )


def add_members(db: Session, group: DictionaryGroup, term_ids: list[uuid.UUID]) -> None:
    """冪等；一條 INSERT … SELECT … ON CONFLICT DO NOTHING。"""
    unique = _owned_term_ids(db, group.owner_id, term_ids)
    _insert_members(db, group.id, unique)
    db.flush()


def remove_members(
    db: Session, group: DictionaryGroup, term_ids: list[uuid.UUID]
) -> None:
    unique = _owned_term_ids(db, group.owner_id, term_ids)
    if unique:
        db.execute(
            delete(DictionaryGroupTerm).where(
                DictionaryGroupTerm.group_id == group.id,
                DictionaryGroupTerm.term_id.in_(unique),
            )
        )
    db.flush()


# ── job 快照 ──────────────────────────────────────────────────────────


def snapshot_for_job(
    db: Session, owner_id: uuid.UUID, group_ids: list[uuid.UUID]
) -> tuple[list[str], list[dict[str, str]]]:
    """建立 job 時的快照 `(phrases, groups)`。

    `phrases` 是所選群組的詞取聯集（一個詞一筆，自然不分大小寫去重），依詞的
    `created_at, id` 排序；`groups` 依名稱（不分大小寫）排序。
    未知或別人的群組 → 422 `dictionary_group_not_found`。
    """
    unique = list(dict.fromkeys(group_ids))
    if not unique:
        return [], []
    groups = list(
        db.scalars(
            select(DictionaryGroup).where(
                DictionaryGroup.owner_id == owner_id, DictionaryGroup.id.in_(unique)
            )
        ).all()
    )
    found = {g.id for g in groups}
    missing = [str(gid) for gid in unique if gid not in found]
    if missing:
        raise ApiError(
            422,
            "dictionary_group_not_found",
            "選取的詞彙群組已不存在，請重新選擇。",
            details={"ids": missing},
        )
    phrases = list(
        db.scalars(
            select(DictionaryTerm.term)
            .where(
                DictionaryTerm.id.in_(
                    select(DictionaryGroupTerm.term_id).where(
                        DictionaryGroupTerm.group_id.in_(unique)
                    )
                )
            )
            .order_by(DictionaryTerm.created_at, DictionaryTerm.id)
        ).all()
    )
    snapshot = [
        {"id": str(g.id), "name": g.name}
        for g in sorted(groups, key=lambda g: (g.name.casefold(), str(g.id)))
    ]
    return phrases, snapshot
