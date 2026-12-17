"""個人詞彙表與群組端點。每個人只看得到、改得到自己的資料，別人的 id 視同不存在。"""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import Path, Response, status

from keyasr.api.deps import CurrentUser, DbSession, protected_router
from keyasr.schemas.dictionary import (
    GroupListOut,
    GroupNameIn,
    GroupOut,
    MembersIn,
    TermListOut,
    TermOut,
    TermsCreateIn,
    TermsCreateOut,
    TermsDeleteIn,
    TermUpdateIn,
    group_out,
    term_out,
)
from keyasr.services import dictionary as dictionary_service
from keyasr.services.dictionary import TermInput

router = protected_router(prefix="/me/dictionary", tags=["dictionary"])

TermIdPath = Annotated[uuid.UUID, Path(description="詞彙 ID")]
GroupIdPath = Annotated[uuid.UUID, Path(description="群組 ID")]


def _terms(db: DbSession, rows: list) -> list[dict]:
    return [term_out(row, gids) for row, gids in dictionary_service.with_groups(db, rows)]


@router.get("/terms", response_model=TermListOut, summary="自己的全部詞彙（不分頁）")
def list_terms(user: CurrentUser, db: DbSession) -> dict:
    return {
        "items": [
            term_out(row, gids) for row, gids in dictionary_service.list_terms(db, user.id)
        ]
    }


@router.post(
    "/terms",
    response_model=TermsCreateOut,
    status_code=status.HTTP_201_CREATED,
    summary="批次新增詞彙，可同時加入群組",
)
def add_terms(payload: TermsCreateIn, user: CurrentUser, db: DbSession) -> dict:
    created, existing = dictionary_service.add_terms(
        db,
        user.id,
        [TermInput(i.term, i.description) for i in payload.items],
        payload.group_ids,
    )
    db.commit()
    for row in created + existing:
        db.refresh(row)
    return {"created": _terms(db, created), "existing": _terms(db, existing)}


@router.patch("/terms/{term_id}", response_model=TermOut, summary="修改詞彙或說明")
def update_term(
    term_id: TermIdPath, payload: TermUpdateIn, user: CurrentUser, db: DbSession
) -> dict:
    row = dictionary_service.get_term_or_404(db, user.id, term_id)
    row = dictionary_service.update_term(
        db,
        row,
        term=payload.term,
        description=payload.description,
        set_fields=set(payload.model_fields_set),
    )
    db.commit()
    db.refresh(row)
    return _terms(db, [row])[0]


@router.post(
    "/terms/bulk-delete",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="批次刪除詞彙",
)
def bulk_delete(payload: TermsDeleteIn, user: CurrentUser, db: DbSession) -> Response:
    dictionary_service.delete_terms(db, user.id, payload.ids)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/groups", response_model=GroupListOut, summary="全部群組（依名稱排序）")
def list_groups(user: CurrentUser, db: DbSession) -> dict:
    return {
        "items": [group_out(g, n) for g, n in dictionary_service.list_groups(db, user.id)]
    }


@router.post(
    "/groups",
    response_model=GroupOut,
    status_code=status.HTTP_201_CREATED,
    summary="建立群組",
)
def create_group(payload: GroupNameIn, user: CurrentUser, db: DbSession) -> dict:
    group = dictionary_service.create_group(db, user.id, payload.name)
    db.commit()
    db.refresh(group)
    return group_out(group, 0)


@router.patch("/groups/{group_id}", response_model=GroupOut, summary="群組改名")
def rename_group(
    group_id: GroupIdPath, payload: GroupNameIn, user: CurrentUser, db: DbSession
) -> dict:
    group = dictionary_service.get_group_or_404(db, user.id, group_id)
    group = dictionary_service.rename_group(db, group, payload.name)
    db.commit()
    db.refresh(group)
    return group_out(group, dictionary_service.term_count(db, group))


@router.delete(
    "/groups/{group_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="刪除群組（不刪詞）",
)
def delete_group(group_id: GroupIdPath, user: CurrentUser, db: DbSession) -> Response:
    group = dictionary_service.get_group_or_404(db, user.id, group_id)
    dictionary_service.delete_group(db, group)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/groups/{group_id}/terms", response_model=GroupOut, summary="把詞加入群組（冪等）"
)
def add_members(
    group_id: GroupIdPath, payload: MembersIn, user: CurrentUser, db: DbSession
) -> dict:
    group = dictionary_service.get_group_or_404(db, user.id, group_id)
    dictionary_service.add_members(db, group, payload.term_ids)
    db.commit()
    db.refresh(group)
    return group_out(group, dictionary_service.term_count(db, group))


@router.post(
    "/groups/{group_id}/terms/remove",
    response_model=GroupOut,
    summary="把詞移出群組（冪等）",
)
def remove_members(
    group_id: GroupIdPath, payload: MembersIn, user: CurrentUser, db: DbSession
) -> dict:
    group = dictionary_service.get_group_or_404(db, user.id, group_id)
    dictionary_service.remove_members(db, group, payload.term_ids)
    db.commit()
    db.refresh(group)
    return group_out(group, dictionary_service.term_count(db, group))
