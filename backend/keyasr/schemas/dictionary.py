"""個人詞彙表與詞彙群組的請求 / 回應模型。"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from pydantic import BeforeValidator, Field, StringConstraints

from keyasr.db.models import DictionaryGroup, DictionaryTerm
from keyasr.schemas.common import RequestModel, ResponseModel
from keyasr.utils.serialization import iso_z

#: 長度上限與 DB 的 check constraint 一致
TERM_MAX_LENGTH = 200
DESCRIPTION_MAX_LENGTH = 500
GROUP_NAME_MAX_LENGTH = 100

Term = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=TERM_MAX_LENGTH),
]


def _blank_to_none(value: Any) -> Any:
    if isinstance(value, str) and not value.strip():
        return None
    return value


#: 空白字串視同沒有說明
Description = Annotated[
    Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=DESCRIPTION_MAX_LENGTH)
    ]
    | None,
    BeforeValidator(_blank_to_none),
]
GroupName = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=GROUP_NAME_MAX_LENGTH
    ),
]


class TermItemIn(RequestModel):
    term: Term
    description: Description = None


class TermsCreateIn(RequestModel):
    """`POST /me/dictionary/terms`。"""

    items: Annotated[list[TermItemIn], Field(min_length=1)]
    group_ids: list[uuid.UUID] = []


class TermUpdateIn(RequestModel):
    """`PATCH /me/dictionary/terms/{id}`；`description: null` 清空說明。"""

    term: Term | None = None
    description: Description = None


class TermsDeleteIn(RequestModel):
    ids: list[uuid.UUID]


class GroupNameIn(RequestModel):
    name: GroupName


class MembersIn(RequestModel):
    term_ids: list[uuid.UUID]


class TermOut(ResponseModel):
    id: str
    term: str
    description: str | None
    #: 所屬群組 id，依字串排序
    group_ids: list[str]
    created_at: str
    updated_at: str


class TermListOut(ResponseModel):
    items: list[TermOut]


class TermsCreateOut(ResponseModel):
    created: list[TermOut]
    existing: list[TermOut]


class GroupOut(ResponseModel):
    id: str
    name: str
    #: 目前的成員數
    term_count: int
    created_at: str
    updated_at: str


class GroupListOut(ResponseModel):
    items: list[GroupOut]


def term_out(row: DictionaryTerm, group_ids: list[uuid.UUID]) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "term": row.term,
        "description": row.description,
        "group_ids": [str(gid) for gid in group_ids],
        "created_at": iso_z(row.created_at),
        "updated_at": iso_z(row.updated_at),
    }


def group_out(row: DictionaryGroup, term_count: int) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "name": row.name,
        "term_count": term_count,
        "created_at": iso_z(row.created_at),
        "updated_at": iso_z(row.updated_at),
    }
