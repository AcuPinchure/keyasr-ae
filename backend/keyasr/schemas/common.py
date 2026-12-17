"""共用的請求 / 回應型別。"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from fastapi import Query
from pydantic import BaseModel, ConfigDict

MAX_PAGE_SIZE = 100
MIN_SEARCH_LENGTH = 2


class RequestModel(BaseModel):
    """所有請求主體的基底：未知欄位一律 `422`。"""

    model_config = ConfigDict(extra="forbid")


class ResponseModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class PageOut(ResponseModel):
    items: list[Any]
    total: int
    page: int
    page_size: int


SortOrder = Literal["asc", "desc"]

PageQuery = Annotated[int, Query(ge=1, description="頁碼，從 1 起算")]
PageSizeQuery = Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE, description="每頁筆數")]
